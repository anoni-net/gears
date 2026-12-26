import { expect, test } from "@playwright/test";
import { type Format, sniff } from "../../src/core/bytes.ts";
import { ToolError } from "../../src/core/tool.ts";
import { entryData, readZip } from "../../src/core/zip.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import {
  ARCHIVE_SECRETS,
  EPUB_BODY,
  HTML_SOURCE,
  NOTE,
  TORRENT_INFO,
  gzipWithName,
  syntheticEpub,
  syntheticTar,
  syntheticTorrent,
  syntheticZip,
} from "../helpers/archives.ts";

const enc = new TextEncoder();
const has = (data: Uint8Array, part: Uint8Array | string) => Buffer.from(data).includes(typeof part === "string" ? Buffer.from(part) : Buffer.from(part));

// 壓縮檔裡的內容要解開才看得到
async function contents(data: Uint8Array, format: Format): Promise<Uint8Array> {
  if (format === "zip" || format === "epub") {
    const parts: Uint8Array[] = [];
    for (const entry of readZip(data).entries) parts.push(await entryData(data, entry));
    return new Uint8Array(Buffer.concat(parts));
  }
  if (format === "gz") {
    const out = await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    return new Uint8Array(out);
  }
  return data;
}

const leaks = (data: Uint8Array) => ARCHIVE_SECRETS.filter((s) => has(data, s));

const cases: { name: string; file: () => Uint8Array | Promise<Uint8Array>; format: Format; expect: string[]; keep: (Uint8Array | string)[] }[] = [
  { name: "ZIP", file: syntheticZip, format: "zip", expect: ["comment", "datetime", "device", "location", "other", "system-files"], keep: [NOTE] },
  { name: "TAR", file: syntheticTar, format: "tar", expect: ["datetime", "device", "location", "other", "owner", "system-files"], keep: [NOTE] },
  { name: "TAR.GZ", file: async () => gzipWithName(syntheticTar()), format: "gz", expect: ["datetime", "location", "owner", "text"], keep: [NOTE] },
  { name: "EPUB", file: () => syntheticEpub(), format: "epub", expect: ["datetime", "device", "location", "other", "owner"], keep: [EPUB_BODY, "VISIBLE-TITLE"] },
  { name: "種子檔", file: syntheticTorrent, format: "torrent", expect: ["comment", "datetime", "owner", "software"], keep: [TORRENT_INFO] },
  { name: "HTML", file: () => enc.encode(HTML_SOURCE), format: "html", expect: ["comment", "owner", "path", "software"], keep: [EPUB_BODY, "KEEP-IN-SCRIPT", 'name="viewport"', 'charset="utf-8"'] },
];

for (const c of cases) {
  test(`${c.name}：讀得到資訊，清除後沒有秘密字串，內容還在`, async () => {
    const input = await c.file();
    expect(sniff(input)).toBe(c.format);
    const before = (await stripMetadata.inspect(input, c.format)).map((f) => f.code);
    for (const code of c.expect) expect(before, code).toContain(code);

    const { data, report } = await stripMetadata.run(input, c.format);
    expect(sniff(data)).toBe(c.format);
    expect(report.removed.length).toBeGreaterThan(0);
    const inside = await contents(data, c.format);
    expect(leaks(data)).toEqual([]);
    expect(leaks(inside)).toEqual([]);
    for (const part of c.keep) expect(has(inside, part), String(part)).toBe(true);
    expect(await stripMetadata.inspect(data, c.format)).toEqual([]);
  });
}

test("ZIP：時間統一、沒有附加欄位與註解，系統檔拿掉，資料夾還在", async () => {
  const { data } = await stripMetadata.run(syntheticZip(), "zip");
  const { entries, commentLength } = readZip(data);
  expect(entries.map((e) => e.name)).toEqual(["notes.txt", "photos/", "photos/photo.jpg"]);
  expect(entries.every((e) => e.extraLength === 0 && e.date === 0x21 && e.time === 0 && e.madeBy === 0)).toBe(true);
  expect(commentLength).toBe(0);
});

test("TAR：擁有者與時間清掉，權限保留，標頭的檢查碼正確", async () => {
  const { data } = await stripMetadata.run(syntheticTar(), "tar");
  for (let at = 0; at + 512 <= data.length; ) {
    const header = data.subarray(at, at + 512);
    if (header.every((x) => x === 0)) break;
    const sum = header.reduce((n, x, i) => n + (i >= 148 && i < 156 ? 0x20 : x), 0);
    expect(parseInt(Buffer.from(header.subarray(148, 154)).toString(), 8)).toBe(sum);
    expect(Buffer.from(header.subarray(100, 107)).toString()).toBe("0000644");
    expect(Buffer.from(header.subarray(136, 147)).toString()).toBe("00000000000");
    const size = parseInt(Buffer.from(header.subarray(124, 135)).toString(), 8);
    at += 512 + Math.ceil(size / 512) * 512;
  }
});

test("gzip：標頭沒有檔名與時間", async () => {
  const { data } = await stripMetadata.run(await gzipWithName(syntheticTar()), "gz");
  expect(data[3]! & 0x1e).toBe(0);
  expect([...data.subarray(4, 8)]).toEqual([0, 0, 0, 0]);
});

test("種子檔：info 一個位元組都不變，種子的識別碼相同", async () => {
  const { data } = await stripMetadata.run(syntheticTorrent(), "torrent");
  expect(Buffer.from(data).toString("latin1")).toBe(`d8:announce28:udp://tracker.example.org:804:info${Buffer.from(TORRENT_INFO).toString("latin1")}e`);
});

test("EPUB：mimetype 仍在第一個，識別碼換成新的", async () => {
  const { data } = await stripMetadata.run(await syntheticEpub(), "epub");
  const { entries } = readZip(data);
  expect(entries[0]).toMatchObject({ name: "mimetype", method: 0 });
  const opf = new TextDecoder().decode(await entryData(data, entries.find((e) => e.name === "OEBPS/content.opf")!));
  expect(opf).toMatch(/<dc:identifier id="id">urn:uuid:[0-9a-f-]{36}<\/dc:identifier>/);
  expect(opf).not.toContain("00000000-0000-4000-8000-000000000000");
  expect(opf).toContain('<meta name="cover" content="cover"/>');
  expect(opf).toContain("<dc:language>zh-TW</dc:language>");
});

test("有 DRM 的 EPUB 不處理", async () => {
  await expect(stripMetadata.run(await syntheticEpub({ drm: true }), "epub")).rejects.toThrow(ToolError);
});

test("HTML：清除之後 UTF-8 與 Big5 的中文一個位元組都不變（0x80 到 0x9F 的位元組不能經過 windows-1252）", async () => {
  // 「一」是 E4 B8 80，「二」是 E4 BA 8C，瀏覽器的 TextDecoder("latin1") 其實是 windows-1252，會把 0x80 換成 €
  const utf8 = enc.encode(`<!DOCTYPE html><html><head><meta name="generator" content="SECRET-APP"></head><body><p>第一段、第二段</p></body></html>`);
  const big5 = Uint8Array.from([...enc.encode("<!-- SECRET-COMMENT --><p>"), 0xa4, 0x40, 0xa4, 0x47, ...enc.encode("</p>")]);
  for (const [bytes, body] of [[utf8, enc.encode("<p>第一段、第二段</p>")], [big5, Uint8Array.from([0xa4, 0x40, 0xa4, 0x47])]] as const) {
    const out = (await stripMetadata.run(bytes, "html")).data;
    expect(Buffer.from(out).includes(Buffer.from(body))).toBe(true);
    expect(Buffer.from(out).toString("latin1")).not.toContain("SECRET");
  }
});

test("HTML：照瀏覽器的規則認註解的結尾，後面看得到的內容不會一起拿掉", async () => {
  const clean = async (html: string) => new TextDecoder().decode((await stripMetadata.run(enc.encode(html), "html")).data);
  expect(await clean("<p>一</p><!-- a --!><p>二</p><!-- b --><p>三</p>")).toBe("<p>一</p><p>二</p><p>三</p>");
  expect(await clean("<!--><p>一</p><!---><p>二</p><!-- c -->")).toBe("<p>一</p><p>二</p>");
  expect(await clean("<p>一</p><!-- 沒有結尾")).toBe("<p>一</p>");
  // script 這類裡面的不動，結束標籤可以有空白。引號裡的 > 不是標籤的結尾
  expect(await clean("<script>'<!-- x -->'</script ><meta name=author content=\"a>b\"><title><!-- t --></title>")).toBe("<script>'<!-- x -->'</script ><title><!-- t --></title>");
  // 沒有寫完的標籤留著，後面的照樣處理
  expect(await clean("<script>1<meta name=author content=x><p>一</p>")).toBe("<script>1<p>一</p>");
  expect(await clean("<p title=\"<meta 'x\">一</p><meta name=author content=x>")).toBe("<p title=\"<meta 'x\">一</p>");
});

test("開頭有很多註解的檔案很快判斷完", () => {
  const from = performance.now();
  expect(sniff(enc.encode(`<!--${"--><!--".repeat(500)}x`))).not.toBe("html");
  expect(sniff(enc.encode(`${"<!-- a -->\n".repeat(200)}<p>x</p>`))).toBe("html");
  expect(sniff(enc.encode("<!--> <!-- b --!> <html>"))).toBe("html");
  expect(performance.now() - from).toBeLessThan(500);
});
