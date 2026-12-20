import { expect, test } from "@playwright/test";
import { createTray, Stopped, WorkerUnavailable, type Runner } from "../../src/core/tray.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import { syntheticJpeg } from "../helpers/fixtures.ts";

// 清除交給 Worker（src/ui/parse-client.ts 的 runInWorker）。這裡用假的 runner 模擬 Worker 的結果

const jpeg = (name = "photo.jpg") => new File([syntheticJpeg() as Uint8Array<ArrayBuffer>], name);

// 照頁面裡的做法清除，當成 Worker 的結果
const local: Runner = async ({ blob, format, options }) => {
  const { data, report } = await stripMetadata.run(new Uint8Array(await blob.arrayBuffer()), format, options);
  return { blob: new Blob([data as Uint8Array<ArrayBuffer>]), report };
};

// 一直不回覆，直到讀者按停止
const hanging: Runner = (_request, signal) =>
  new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Stopped())));

test("清除交給 runner，結果成為新的版本，進行中可以停止", async () => {
  const seen: string[] = [];
  const tray = createTray([stripMetadata], undefined, {}, undefined, async (request, signal) => {
    seen.push(request.tool);
    expect(signal.aborted).toBe(false);
    expect(tray.get().stoppable).toBe(true);
    return local(request, signal);
  });
  await tray.add([jpeg()]);
  await tray.apply(tray.get().files[0]!.id, stripMetadata);
  expect(seen).toEqual(["strip-metadata"]);
  expect(tray.get().files[0]!.versions).toHaveLength(2);
  expect(tray.get().stoppable).toBe(false);
});

test("按停止：不產生新版本、不算失敗，暫存區不再忙碌", async () => {
  const failed: string[] = [];
  const tray = createTray([stripMetadata], undefined, { failed: (tool) => failed.push(tool) }, undefined, hanging);
  await tray.add([jpeg()]);
  const id = tray.get().files[0]!.id;
  const pending = tray.apply(id, stripMetadata);
  await new Promise((r) => setTimeout(r, 10));
  expect(tray.get().busy).toBe(true);
  tray.stop();
  await expect(pending).rejects.toBeInstanceOf(Stopped);
  expect(tray.get().files[0]!.versions).toHaveLength(1);
  expect(tray.get().busy).toBe(false);
  expect(failed).toEqual([]);
});

test("Worker 用不了時改在頁面裡清除", async () => {
  const tray = createTray([stripMetadata], undefined, {}, undefined, async () => {
    throw new WorkerUnavailable();
  });
  await tray.add([jpeg()]);
  await tray.apply(tray.get().files[0]!.id, stripMetadata);
  expect(tray.get().files[0]!.versions).toHaveLength(2);
});

test("一次清除全部時按停止，結束整批，後面的檔案維持原樣", async () => {
  let calls = 0;
  const tray = createTray([stripMetadata], undefined, {}, undefined, async (request, signal) => {
    calls++;
    return calls === 1 ? local(request, signal) : hanging(request, signal);
  });
  await tray.add([jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]);
  const pending = tray.applyAll(stripMetadata);
  while (calls < 2) await new Promise((r) => setTimeout(r, 5));
  tray.stop();
  const outcome = await pending;
  expect(outcome).toEqual({ done: 1, failed: [], stopped: true });
  expect(calls).toBe(2);
  expect(tray.get().files.map((f) => f.versions.length)).toEqual([2, 1, 1]);
});
