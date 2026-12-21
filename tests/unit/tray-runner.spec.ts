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

const tick = () => new Promise((r) => setTimeout(r, 5));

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
  expect(tray.get().busy).toBe(false);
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
  expect(tray.get().busy).toBe(false);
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
  expect(tray.get().busy).toBe(false);
});

test("清除途中放進新檔案：暫存區一直是忙碌的，清除照樣停得下來", async () => {
  const tray = createTray([stripMetadata], undefined, {}, undefined, hanging);
  await tray.add([jpeg("a.jpg")]);
  const pending = tray.apply(tray.get().files[0]!.id, stripMetadata);
  await tick();
  await tray.add([jpeg("b.jpg")]);
  expect(tray.get().files).toHaveLength(2);
  expect(tray.get().busy).toBe(true); // 加入做完不會把清除的 busy 拿掉
  tray.stop();
  await expect(pending).rejects.toBeInstanceOf(Stopped);
  expect(tray.get().busy).toBe(false);
});

test("清除還在進行時再按一次清除：排在後面，第一件仍然停得下來", async () => {
  let calls = 0;
  const tray = createTray([stripMetadata], undefined, {}, undefined, async (request, signal) => {
    calls++;
    return calls === 1 ? hanging(request, signal) : local(request, signal);
  });
  await tray.add([jpeg("a.jpg"), jpeg("b.jpg")]);
  const [a, b] = tray.get().files;
  const first = tray.apply(a!.id, stripMetadata);
  const second = tray.apply(b!.id, stripMetadata);
  await tick();
  expect(calls).toBe(1);
  tray.stop();
  await expect(first).rejects.toBeInstanceOf(Stopped);
  await second;
  expect(tray.get().files.map((f) => f.versions.length)).toEqual([1, 2]);
  expect(tray.get().busy).toBe(false);
});

test("一次清除全部時移除還在排隊的檔案：略過它，不算失敗", async () => {
  let calls = 0;
  let release!: () => void;
  const tray = createTray([stripMetadata], undefined, {}, undefined, async (request, signal) => {
    calls++;
    if (calls === 1) await new Promise<void>((r) => (release = r));
    return local(request, signal);
  });
  await tray.add([jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]);
  const [, b] = tray.get().files;
  const pending = tray.applyAll(stripMetadata);
  while (calls < 1) await tick();
  tray.remove(b!.id);
  release();
  const outcome = await pending;
  expect(outcome).toEqual({ done: 2, failed: [], stopped: false });
  expect(calls).toBe(2);
  expect(tray.get().files.map((f) => [f.name, f.versions.length])).toEqual([["a.jpg", 2], ["c.jpg", 2]]);
  expect(tray.get().busy).toBe(false);
});

test("清除途中清空暫存區或移除那個檔案：結束 Worker，結果不放回去", async () => {
  for (const how of ["clear", "remove"] as const) {
    let aborted = false;
    const tray = createTray([stripMetadata], undefined, {}, undefined, (request, signal) => {
      signal.addEventListener("abort", () => (aborted = true));
      return hanging(request, signal);
    });
    await tray.add([jpeg()]);
    const id = tray.get().files[0]!.id;
    const pending = tray.apply(id, stripMetadata);
    await tick();
    if (how === "clear") tray.clear();
    else tray.remove(id);
    await expect(pending).rejects.toBeInstanceOf(Stopped);
    expect(aborted).toBe(true);
    expect(tray.get().files).toHaveLength(0);
    expect(tray.get().busy).toBe(false);
  }
});

test("檢查途中清空暫存區：這一批檢查完也不放進去", async () => {
  let finish!: () => void;
  const tray = createTray([stripMetadata], undefined, {}, async () => {
    await new Promise<void>((r) => (finish = r));
    return { format: "jpeg", findings: [], large: false };
  });
  const adding = tray.add([jpeg()]);
  await tick();
  tray.clear();
  finish();
  await adding;
  expect(tray.get().files).toHaveLength(0);
  expect(tray.get().busy).toBe(false);
});

test("檢查卡住時清空暫存區：結束檢查，馬上不再忙碌，不算讀不了的檔案", async () => {
  const unreadable: number[] = [];
  let calls = 0;
  const tray = createTray([stripMetadata], undefined, { unreadable: (n) => unreadable.push(n) }, (_blob, signal) => {
    calls++;
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Stopped())));
  });
  const adding = tray.add([jpeg("a.jpg"), jpeg("b.jpg")]);
  await tick();
  expect(tray.get().busy).toBe(true);
  tray.clear();
  await adding;
  expect(tray.get().busy).toBe(false);
  expect(calls).toBe(1); // 第二個檔案不再檢查
  expect(tray.get().files).toHaveLength(0);
  expect(unreadable).toEqual([]);
});
