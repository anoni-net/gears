import { expect, test } from "@playwright/test";
import { InspectIncomplete, createTray } from "../../src/core/tray.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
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
  expect(version.unchecked).toBe(true);
  expect(unchecked).toBe(1);
  // 一次清除全部時不排進去（清除還在頁面裡執行，沒有逾時），單獨按清除照樣可以
  expect(tray.needs(stripMetadata, version)).toBe(false);
  // 清除照樣可以用，清除之後的版本由 inspector 再檢查一次
  await tray.apply(tray.get().files[0]!.id, stripMetadata);
  expect(tray.get().files[0]!.versions.at(-1)!.unchecked).toBe(true);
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
  expect(stuck!.versions[0]!.unchecked).toBe(true);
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
