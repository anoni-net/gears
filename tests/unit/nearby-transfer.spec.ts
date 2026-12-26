import { expect, test } from "@playwright/test";
import { type Data, INBOX_ITEMS, Inbox } from "../../src/tools/nearby/channel.ts";
import { CHUNK, MAX_TOTAL, parseMessage } from "../../src/tools/nearby/protocol.ts";
import { TooLargeError, receiveFiles, sendFiles } from "../../src/tools/nearby/transfer.ts";
import { pair } from "../helpers/channel-pair.ts";

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);

test("檔案依序傳完，名稱、類型與內容都相同", async () => {
  const [a, b] = pair();
  const big = bytes(CHUNK * 2 + 5);
  const files = [
    { name: "gears-1.jpg", blob: new Blob([big], { type: "image/jpeg" }) },
    { name: "gears-2.txt", blob: new Blob([], { type: "text/plain" }) },
  ];
  const sentProgress: number[] = [];
  const sending = sendFiles(a, files, (sent) => sentProgress.push(sent));
  const incoming = await receiveFiles(b);
  expect(incoming.files.map((f) => [f.name, f.size, f.type])).toEqual([
    ["gears-1.jpg", big.length, "image/jpeg"],
    ["gears-2.txt", 0, "text/plain"],
  ]);
  const received = await incoming.accept(() => {});
  expect(await sending).toEqual({ declined: false, ok: [true, true] });
  expect(received.ok).toEqual([true, true]);
  expect(received.files.map((f) => f.name)).toEqual(["gears-1.jpg", "gears-2.txt"]);
  // 類型不採信對方宣告的，放進暫存區時依內容判斷
  expect(received.files.map((f) => f.type)).toEqual(["", ""]);
  expect(new Uint8Array(await received.files[0]!.arrayBuffer())).toEqual(big);
  expect(received.files[1]!.size).toBe(0);
  expect(sentProgress).toEqual([CHUNK, CHUNK * 2, big.length]);
});

test("接收端拒絕時不傳任何內容", async () => {
  const [a, b] = pair();
  const sending = sendFiles(a, [{ name: "gears-1.pdf", blob: new Blob([bytes(10)]) }], () => {});
  (await receiveFiles(b)).decline();
  expect(await sending).toEqual({ declined: true });
});

test("內容在途中被改掉時，SHA-256 對不上的檔案不交出去", async () => {
  const [a, b] = pair((d) => {
    if (typeof d === "string") return d;
    const copy = new Uint8Array(d);
    copy[0]! ^= 1;
    return copy.buffer;
  });
  const sending = sendFiles(a, [{ name: "gears-1.bin", blob: new Blob([bytes(100)]) }], () => {});
  const received = await (await receiveFiles(b)).accept(() => {});
  expect(received).toEqual({ files: [], ok: [false] });
  expect(await sending).toEqual({ declined: false, ok: [false] });
});

test("合計超過上限時回絕，不配置記憶體", async () => {
  const [a, b] = pair();
  a.send(JSON.stringify({ t: "files", files: [{ name: "big.bin", size: MAX_TOTAL + 1, type: "", sha256: "0".repeat(64) }] }));
  const incoming = await receiveFiles(b);
  await expect(incoming.accept(() => {})).rejects.toBeInstanceOf(TooLargeError);
  expect(parseMessage((await a.next()) as string)).toEqual({ t: "decline" });
});

test("對方送來不合格的訊息時停下來", async () => {
  const [a, b] = pair();
  a.send(new ArrayBuffer(4));
  await expect(receiveFiles(b)).rejects.toThrow("bad-message");
  a.send('{"t":"accept"}');
  await expect(receiveFiles(b)).rejects.toThrow("bad-message");
});

test("通道中途關掉時不會一直等下去", async () => {
  const [a, b] = pair();
  a.send(JSON.stringify({ t: "files", files: [{ name: "a.bin", size: 10, type: "", sha256: "0".repeat(64) }] }));
  const incoming = await receiveFiles(b);
  const accepting = incoming.accept(() => {});
  a.close();
  await expect(accepting).rejects.toThrow("closed");
});

test("佇列：先到的訊息留著，關掉之後已經排進來的仍取得到，取完才失敗", async () => {
  const box = new Inbox();
  box.push("one");
  const waiting = box.next();
  const second = box.next();
  box.push("two");
  box.push("three");
  box.end();
  expect(await waiting).toBe("one");
  expect(await second).toBe("two");
  expect(await box.next()).toBe("three");
  await expect(box.next()).rejects.toThrow("closed");
});

test("佇列：排得太多時停下來，放掉已經排著的，取走的不算在內", async () => {
  const big = () => new ArrayBuffer(1024 * 1024);
  const box = new Inbox();
  // 一邊收一邊取走，總量再多也沒關係
  for (let i = 0; i < 200; i++) {
    box.push(big());
    await box.next();
  }
  expect(() => {
    for (let i = 0; i < 200; i++) box.push(big());
  }).toThrow("bad-message");
  await expect(box.next()).rejects.toThrow("bad-message");
  // 停下來之後再送的都丟掉
  box.push("late");
  await expect(box.next()).rejects.toThrow("bad-message");
  const many = new Inbox();
  expect(() => {
    for (let i = 0; i <= INBOX_ITEMS; i++) many.push("x");
  }).toThrow("bad-message");
});

test("讀者按下接收之前對方就送檔案：關掉連線，按下時當成出錯", async () => {
  const meta = { name: "a.bin", size: 10, type: "", sha256: "0".repeat(64) };
  for (const early of [new ArrayBuffer(10), JSON.stringify({ t: "file", i: 0 })]) {
    const [a, b] = pair();
    a.send(JSON.stringify({ t: "files", files: [meta] }));
    const incoming = await receiveFiles(b);
    a.send(early);
    await expect(a.next()).rejects.toThrow("closed");
    await expect(incoming.accept(() => {})).rejects.toThrow("bad-message");
  }
});
