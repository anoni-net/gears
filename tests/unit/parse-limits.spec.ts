import { expect, test } from "@playwright/test";
import { concat } from "../../src/core/bytes.ts";
import { InflateLimitError, inflate } from "../../src/core/inflate.ts";
import { InspectFailed, ToolError } from "../../src/core/tool.ts";
import { sniff } from "../../src/core/bytes.ts";
import { entryData, readZip, writeZip } from "../../src/core/zip.ts";
import { checkDocument } from "../../src/tools/doc-check/index.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import { rebuildExif } from "../../src/tools/redact/keep-exif.ts";
import { readBoxes } from "../../src/tools/strip-metadata/heif.ts";
import { inspectMp4, mergeRanges, sampleRanges } from "../../src/tools/strip-metadata/mp4.ts";
import { pngTexts } from "../../src/tools/verify/provenance.ts";
import { bytes, chunk, insertIntoPng, syntheticPng } from "../helpers/fixtures.ts";

// 檔案放進暫存區就會解析，宣告的數字很小、實際很大的檔案不能讓分頁的記憶體用完。

async function compress(data: Uint8Array, format: "deflate" | "deflate-raw"): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream(format))).arrayBuffer());
}

const reason = async (run: () => unknown) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ToolError ? error.reason : error;
  }
  return "ok";
};

const u32le = (data: Uint8Array, at: number, value: number) => new DataView(data.buffer, data.byteOffset).setUint32(at, value, true);
const u16le = (data: Uint8Array, at: number, value: number) => new DataView(data.buffer, data.byteOffset).setUint16(at, value, true);
const find = (data: Uint8Array, signature: number, from = 0) => {
  const view = new DataView(data.buffer, data.byteOffset);
  for (let i = from; i + 4 <= data.length; i++) if (view.getUint32(i, true) === signature) return i;
  return -1;
};

test("解壓縮超過上限就停下來", async () => {
  const packed = await compress(new Uint8Array(8 * 1024 * 1024), "deflate");
  expect(packed.length).toBeLessThan(64 * 1024);
  await expect(inflate(packed, "deflate", 1024 * 1024)).rejects.toBeInstanceOf(InflateLimitError);
  expect((await inflate(packed, "deflate", 8 * 1024 * 1024)).length).toBe(8 * 1024 * 1024);
});

test("zip：解出來比中央目錄宣告的多，當成結構有問題", async () => {
  const zip = await writeZip([{ name: "a.txt", data: new Uint8Array(1024 * 1024), compress: true }]);
  const cd = find(zip, 0x02014b50);
  u32le(zip, cd + 24, 10);
  const [entry] = readZip(zip).entries;
  expect(entry!.size).toBe(10);
  expect(await reason(() => entryData(zip, entry!))).toBe("broken");
});

test("zip：清除時，兩個項目指到同一段資料，或資料跟中央目錄重疊，就不讀", async () => {
  const zip = await writeZip([
    { name: "a.txt", data: bytes("first"), compress: false },
    { name: "b.txt", data: bytes("second"), compress: false },
  ]);
  expect(readZip(zip).entries).toHaveLength(2);
  const overlap = zip.slice();
  const second = find(overlap, 0x02014b50, find(overlap, 0x02014b50) + 4);
  u32le(overlap, second + 42, 0);
  expect(await reason(() => readZip(overlap, true))).toBe("broken");
  // 判斷格式與檢查照樣讀得出檔名
  expect(readZip(overlap).entries).toHaveLength(2);
});

test("zip：項目重疊的 docx 仍然判斷成 docx，文件開啟前檢查照樣找得到外部連結，清除時停下來", async () => {
  const rels =
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="https://example.com/t.dotm" TargetMode="External"/></Relationships>';
  const zip = await writeZip([
    { name: "[Content_Types].xml", data: bytes('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), compress: true },
    { name: "word/document.xml", data: bytes('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'), compress: true },
    { name: "word/_rels/settings.xml.rels", data: bytes(rels), compress: true },
    { name: "copy.xml", data: bytes("x"), compress: false },
  ]);
  // 最後一項改成指到第一項的資料，大小與 CRC 也照抄，每一項都解得開
  const records: number[] = [];
  for (let at = find(zip, 0x02014b50); at >= 0; at = find(zip, 0x02014b50, at + 4)) records.push(at);
  const [first, , , last] = records;
  zip.copyWithin(last! + 10, first! + 10, first! + 28);
  u32le(zip, last! + 42, 0);
  expect(sniff(zip)).toBe("docx");
  const check = await checkDocument(zip, "docx");
  expect(check.partial).toBeUndefined();
  expect(check.items.map((i) => i.code)).toContain("remote-template");
  expect(await reason(() => stripMetadata.run(zip, "docx"))).toBe("broken");
});

test("zip：項目的數量有上限", async () => {
  const zip = await writeZip([{ name: "a.txt", data: bytes("a"), compress: false }]);
  const end = find(zip, 0x06054b50);
  u16le(zip, end + 8, 20001);
  u16le(zip, end + 10, 20001);
  expect(await reason(() => readZip(zip))).toBe("unsupported");
});

test("PNG：壓縮的文字欄位解出來超過 4 MB 就略過", async () => {
  const huge = await compress(new Uint8Array(5 * 1024 * 1024).fill(0x61), "deflate");
  const small = await compress(bytes("a garden"), "deflate");
  const png = insertIntoPng(
    syntheticPng(),
    chunk("zTXt", concat([bytes("prompt\0\0"), huge])),
    chunk("zTXt", concat([bytes("parameters\0\0"), small])),
  );
  const keywords = (await pngTexts(png)).map((t) => t.keyword);
  expect(keywords).toContain("parameters");
  expect(keywords).not.toContain("prompt");
});

// MP4 的 box
const u32 = (n: number) => new Uint8Array([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
const box = (type: string, ...payload: Uint8Array[]) => {
  const body = concat(payload);
  return concat([u32(8 + body.length), bytes(type), body]);
};
const full = (type: string, ...payload: Uint8Array[]) => box(type, new Uint8Array(4), ...payload);
const stbl = (stsz: Uint8Array, perChunk = 0xffffffff) =>
  box("stbl", full("stsc", u32(1), u32(1), u32(perChunk), u32(1)), full("stco", u32(1), u32(0)), stsz);
const ranges = (table: Uint8Array, fileSize?: number) => sampleRanges(table, readBoxes(table, 0, table.length)[0]!, fileSize);

test("MP4：樣本數乘上每格的大小不能超過檔案，表格要放得進自己的 box", async () => {
  // 每格 1 位元組、宣告 400 萬格，檔案只有幾十位元組
  expect(await reason(() => ranges(stbl(full("stsz", u32(1), u32(4_000_000)))))).toBe("broken");
  // 超過樣本數的上限
  expect(await reason(() => ranges(stbl(full("stsz", u32(1), u32(6_000_000))), 2 ** 40))).toBe("unsupported");
  // 每格的大小要逐筆列出，表格卻是空的
  expect(await reason(() => ranges(stbl(full("stsz", u32(0), u32(1000)))))).toBe("broken");
  // 正常的表格
  const ok = stbl(full("stsz", u32(0), u32(2), u32(3), u32(4)), 2);
  expect(ranges(ok, 100)).toEqual([[0, 3], [3, 4]]);
  // 樣本落在檔案之外
  expect(await reason(() => ranges(ok, 5))).toBe("broken");
});

test("MP4：宣告大量樣本的檔案，檢查時不會配置大陣列", () => {
  const timed = (stsz: Uint8Array) => {
    const hdlr = full("hdlr", u32(0), bytes("meta"), new Uint8Array(12));
    return concat([box("ftyp", bytes("isom"), u32(0)), box("moov", box("trak", box("mdia", hdlr, box("minf", stbl(stsz)))))]);
  };
  const started = Date.now();
  // 讀不下去，丟出 InspectFailed，暫存區標成沒有完成檢查
  let error: unknown;
  try {
    inspectMp4(timed(full("stsz", u32(1), u32(4_000_000))));
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(InspectFailed);
  expect((error as InspectFailed).findings).toEqual([]);
  expect(Date.now() - started).toBeLessThan(1000);
});

test("MP4：同一個 chunk 裡相接的樣本合成一段", () => {
  expect(mergeRanges([[0, 3], [3, 4], [10, 1], [11, 1], [20, 2]])).toEqual([[0, 7], [10, 2], [20, 2]]);
});

// TIFF：小端序，一個 IFD
function tiff(entries: [tag: number, type: number, count: number, value: number][], tail: Uint8Array) {
  const ifd = 8;
  const dataAt = ifd + 2 + entries.length * 12 + 4;
  const out = new Uint8Array(dataAt + tail.length);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  v.setUint32(4, ifd, true);
  v.setUint16(ifd, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const at = ifd + 2 + i * 12;
    v.setUint16(at, tag, true);
    v.setUint16(at + 2, type, true);
    v.setUint32(at + 4, count, true);
    v.setUint32(at + 8, value === -1 ? dataAt : value, true);
  });
  out.set(tail, dataAt);
  return out;
}

test("保留拍攝資訊：好幾項指到同一段資料時不會越複製越大", () => {
  const tail = new Uint8Array(2000).fill(0x41);
  // 名單上的欄位都很短，2000 個位元組的不留
  expect(rebuildExif(tiff([[0x010f, 7, 2000, -1]], tail))!.length).toBeLessThan(100);
  // 名單上的同一個欄位重複 500 次，各自指到同一段 500 個位元組，超過原檔的長度就放棄
  const repeated = tiff(Array.from({ length: 500 }, () => [0x010f, 7, 500, -1] as [number, number, number, number]), tail);
  expect(rebuildExif(repeated)).toBeNull();
  // 不在名單上的欄位不複製
  const many = tiff(
    Array.from({ length: 500 }, (_, i) => [0x1000 + i, 7, 2000, -1] as [number, number, number, number]),
    tail,
  );
  expect(rebuildExif(many)!.length).toBeLessThan(100);
});
