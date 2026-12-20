import { expect, test } from "@playwright/test";
import { InspectFailed, type Tool, ToolError } from "../../src/core/tool.ts";
import { InspectIncomplete, createTray } from "../../src/core/tray.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import { writeZip } from "../../src/core/zip.ts";
import { syntheticJpeg } from "../helpers/fixtures.ts";

// 暫存區的檢查可以交給 Worker（src/ui/parse-client.ts）。這裡用假的 inspector 模擬 Worker 的三種結果

const jpeg = () => new File([syntheticJpeg() as Uint8Array<ArrayBuffer>], "photo.jpg");

test("檢查沒有完成：檔案照樣放進暫存區，只判斷格式，標成沒有完成檢查", async () => {
  let unchecked = 0;
  const tray = createTray([stripMetadata], undefined, { unchecked: () => unchecked++ }, async () => {
    throw new InspectIncomplete();
  });
  await tray.add([jpeg()]);
  const version = tray.get().files[0]!.versions[0]!;
  expect(version.format).toBe("jpeg");
  expect(version.findings).toEqual([]);
  expect(version.unchecked).toBe("timeout");
  expect(unchecked).toBe(1);
  // 一次清除全部時不排進去（清除還在頁面裡執行，沒有逾時），單獨按清除照樣可以
  expect(tray.needs(stripMetadata, version)).toBe(false);
  // 清除照樣可以用，清除之後的版本由 inspector 再檢查一次
  await tray.apply(tray.get().files[0]!.id, stripMetadata);
  expect(tray.get().files[0]!.versions.at(-1)!.unchecked).toBe("timeout");
});

test("只有卡住的那個檔案沒有完成檢查，其他檔案照常", async () => {
  const local = createTray([stripMetadata]);
  await local.add([jpeg()]);
  const expected = local.get().files[0]!.versions[0]!.findings;
  expect(expected.length).toBeGreaterThan(0);

  const tray = createTray([stripMetadata], undefined, {}, async (blob) => {
    if (blob.size === 3) throw new InspectIncomplete();
    return { format: "jpeg", findings: expected, large: false };
  });
  await tray.add([new File(["abc"], "stuck.bin"), jpeg()]);
  const [stuck, photo] = tray.get().files;
  expect(stuck!.versions[0]!.unchecked).toBe("timeout");
  expect(photo!.versions[0]!.unchecked).toBeUndefined();
  expect(photo!.versions[0]!.findings).toEqual(expected);
});

test("Worker 用不了（其他錯誤）時改在頁面裡檢查", async () => {
  const tray = createTray([stripMetadata], undefined, {}, async () => {
    throw new Error("parse worker unavailable");
  });
  await tray.add([jpeg()]);
  const version = tray.get().files[0]!.versions[0]!;
  expect(version.unchecked).toBeUndefined();
  expect(version.findings.length).toBeGreaterThan(0);
});

// 樣本表宣告的格數超過上限的 MP4（src/tools/strip-metadata/mp4.ts 的 MAX_SAMPLES），檢查時丟出錯誤
function brokenMp4(): Uint8Array<ArrayBuffer> {
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const box = (type: string, ...parts: number[][]): number[] => {
    const body = parts.flat();
    return [...u32(8 + body.length), ...[...type].map((c) => c.charCodeAt(0)), ...body];
  };
  const zeros = (n: number) => new Array<number>(n).fill(0);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const stbl = box(
    "stbl",
    box("stsd", zeros(8), u32(16), ascii("mebx"), zeros(8)),
    box("stsc", zeros(4), u32(1), u32(1), u32(0xffffffff), u32(1)),
    box("stco", zeros(4), u32(1), u32(0)),
    box("stsz", zeros(4), u32(1), u32(0xffffffff)),
  );
  const trak = box("trak", box("mdia", box("hdlr", zeros(8), ascii("meta"), zeros(13)), box("minf", stbl)));
  return new Uint8Array([...box("ftyp", ascii("isom"), zeros(4), ascii("isom")), ...box("moov", trak)]);
}

test("檢查出錯：標成沒有完成檢查（error），不顯示成沒有中繼資料，Worker 與頁面裡都一樣", async () => {
  const reasons: string[] = [];
  const tray = createTray([stripMetadata], undefined, { unchecked: (why) => reasons.push(why) });
  await tray.add([new File([brokenMp4()], "clip.mp4")]);
  const version = tray.get().files[0]!.versions[0]!;
  expect(version.format).toBe("mp4");
  expect(version.unchecked).toBe("error");
  expect(reasons).toEqual(["error"]);

  // Worker 裡出錯（例如記憶體不夠）也是 error
  const worker = createTray([stripMetadata], undefined, {}, async () => {
    throw new InspectIncomplete("error");
  });
  await worker.add([jpeg()]);
  expect(worker.get().files[0]!.versions[0]!.unchecked).toBe("error");
});

test("結構讀不下去的圖片標成沒有完成檢查，壓縮檔裡內嵌的壞圖片不影響壓縮檔本身", async () => {
  const tray = createTray([stripMetadata]);
  const truncated = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x10, 0x00, 0x45]);
  await tray.add([new File([truncated], "cut.jpg")]);
  expect(tray.get().files[0]!.versions[0]!.unchecked).toBe("error");

  const zip = await writeZip([
    { name: "cut.jpg", data: truncated, compress: false },
    { name: "note.txt", data: new TextEncoder().encode("hello"), compress: true },
  ]);
  await tray.add([new File([zip as Uint8Array<ArrayBuffer>], "photos.zip")]);
  const version = tray.get().files[1]!.versions[0]!;
  expect(version.format).toBe("zip");
  expect(version.unchecked).toBeUndefined();
});

test("不支援的寫法（加密、超過大小）跟結構有問題分開記", async () => {
  const reasons: string[] = [];
  const locked: Tool = { ...stripMetadata, inspect: async () => Promise.reject(new ToolError("unsupported")) };
  const tray = createTray([locked], undefined, { unchecked: (why) => reasons.push(why) });
  await tray.add([jpeg()]);
  expect(tray.get().files[0]!.versions[0]!.unchecked).toBe("unsupported");
  expect(reasons).toEqual(["unsupported"]);
});

test("讀到一半停下來時，留下停下來之前找到的部分，一次清除全部照樣排進去", async () => {
  const partial: Tool = { ...stripMetadata, inspect: async () => Promise.reject(new InspectFailed([{ code: "software", value: "Camera 1.0" }])) };
  const tray = createTray([partial]);
  await tray.add([jpeg()]);
  const version = tray.get().files[0]!.versions[0]!;
  expect(version.unchecked).toBe("error");
  expect(version.findings).toEqual([{ code: "software", value: "Camera 1.0" }]);
  expect(tray.needs(partial, version)).toBe(true);
});
