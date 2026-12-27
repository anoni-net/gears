import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { type AddressInfo } from "node:net";
import { type WebSocket as ServerSocket, WebSocketServer } from "ws";
import { sealFile, sealInfo, sealedSize, toBase64Url, verifierOf } from "../../src/tools/drop-off/send-crypto.ts";
import { MAX_TOTAL, pack, uniqueNames } from "../../src/tools/drop-off/pack.ts";
import { entryData, readZip } from "../../src/core/zip.ts";
import { LARGE_FILE } from "../../src/core/tool.ts";
import { encryptChecked } from "../../src/tools/age/index.ts";
import { DropError, type DropOptions, dropLink, dropOff } from "../../src/tools/drop-off/upload.ts";

// 金鑰與 salt 是 RFC 8188 3.1 節的範例，Send 自己的測試用的也是這一組。對照值由 anoni-net/send f64df62d 的
// app/ece.js 與 app/keychain.js 產生，不是由這裡的程式產生
const bytes = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const SECRET = bytes("yqdlZ-tYemfogSmv7Ws5PQ");
const SALT = bytes("I1BsxtFttlv3u_Oo94xnmw");
const pattern = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

async function seal(data: Uint8Array<ArrayBuffer>, recordSize?: number) {
  const blocks: Uint8Array[] = [];
  for await (const b of sealFile(SECRET, new Blob([data]), SALT, recordSize)) blocks.push(b);
  return Buffer.concat(blocks);
}

test("檔案的加密跟 RFC 8188 的範例相同", async () => {
  const sealed = await seal(new TextEncoder().encode("I am the walrus"), 4096);
  expect(sealed.toString("base64url")).toBe("I1BsxtFttlv3u_Oo94xnmwAAEAAA-NAVub2qFgBEuQKRapoZu-IxkIva3MEB1PD-ly8Thjg");
});

test("檔案的加密跟 Send 的輸出相同，含剛好一塊、多一個位元組與空的檔案", async () => {
  const expected: [number, string][] = [
    [0, "9b85e36a47727b251f67aa99f6fd996289715f9d5624e66af48088e3ee957b21"],
    [1, "74bac7f54793f84a59f919d57d4a4b982cbe17ec05a3ebaeb41b479a3b8a3ec0"],
    [65518, "499091bbb51c0c9b5393ea65cc5ec380809878992ca44f3bb76c1e40563ca02a"],
    [65519, "a354a640a35b2be37fbd798fc646a51ba5d9f61489afec76fb6d664bb3fd4622"],
    [65520, "44baa5d1c0dbf089db37b0d203a940f8ccefd6fe2b169c80ec7a735eb538112f"],
    [131038, "458bd2b0a637659d21e95c6d8e53b1be28459f57d8894f4e5815a39d7a0eafb3"],
    [131039, "2a5d3aeeb13e0ca349a5944f3772ffd1d47ee28bc0c1ac183a09c1096c91fa9f"],
    [200000, "41a300a19f3e16800d2762607d71d2b03ff1775b717419f5186c35979a04a9b9"],
  ];
  for (const [size, hash] of expected) {
    const sealed = await seal(pattern(size));
    expect(createHash("sha256").update(sealed).digest("hex"), `${size}`).toBe(hash);
    expect(sealed.length).toBe(sealedSize(size));
  }
});

test("檔名的加密與交給伺服器的驗證金鑰跟 Send 的輸出相同", async () => {
  const info = await sealInfo(SECRET, { name: "gears-1.age", size: 12345, type: "application/octet-stream" });
  expect(toBase64Url(info)).toBe(
    "P4jZbL1kjXHVsq45yHO4izuvPNU4c4Avh34AuNFBZeiR1XkGP7bYYbU_2txIRXtJF-eAhZXSlHuPov6GrbHqpIvdYzTBxxoubYwUav9h-oHWdPmlmgQLwk9N2uAbnqNzxqWM6aDYHpyfRJRbbKqOUFbeI2hOb06qlBlCF8XWrdjxIwzYLYVxN78poXEDYKgTBGaHcBrjandLMh7L71Xr0-byzArsfZRrWScoJjqEtlEZWQ",
  );
  expect(toBase64Url(await verifierOf(SECRET))).toBe("-1xZTbBy3pd0gQXvDr0CiFTWLeWl4-bYYODoDDm35mDLgS4PzFQu_pH-mbgPmG4ecj8lft12z3DT0wO8WVIWmg");
});

// 假的 Send：只照協定回覆，內容由每個測試決定
interface Upload {
  request: Record<string, unknown>;
  blocks: Buffer[];
}

async function fakeSend(run: (options: DropOptions, uploads: Upload[]) => Promise<void>, onMessage: (ws: ServerSocket, upload: Upload, data: Buffer) => void = accept) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => server.once("listening", r));
  const uploads: Upload[] = [];
  server.on("connection", (ws) => {
    const upload: Upload = { request: {}, blocks: [] };
    uploads.push(upload);
    ws.once("message", (first: Buffer) => {
      upload.request = JSON.parse(String(first));
      ws.on("message", (data: Buffer) => onMessage(ws, upload, data));
      onMessage(ws, upload, Buffer.alloc(0));
    });
  });
  try {
    await run({ endpoint: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/ws`, downloads: 1, seconds: 86400 }, uploads);
  } finally {
    for (const ws of server.clients) ws.terminate();
    server.close();
  }
}

const ID = "0123456789abcdef";
const reply = (ws: ServerSocket, data: object) => ws.send(JSON.stringify(data));

function accept(ws: ServerSocket, upload: Upload, data: Buffer) {
  if (!data.length) return reply(ws, { url: "https://evil.example/download/x/", ownerToken: "owner", id: ID });
  if (data.length === 1 && data[0] === 0) return reply(ws, { ok: true });
  upload.blocks.push(data);
}

const codeOf = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof DropError ? e.code : String(e)));
const file = (n: number) => new Blob([pattern(n)]);

test("寄放一個檔案：送出設定、逐塊送出，進度最後等於總大小", async () => {
  await fakeSend(async (options, uploads) => {
    const progress: [number, number][] = [];
    const dropped = await dropOff(file(150_000), "gears-1.age", { ...options, downloads: 3, seconds: 3600, onProgress: (...p) => progress.push(p) });
    const { request, blocks } = uploads[0]!;
    expect(request).toMatchObject({ dlimit: 3, timeLimit: 3600 });
    expect(request.authorization).toMatch(/^send-v1 [\w-]{86}$/);
    expect(blocks.map((b) => b.length)).toEqual([21, 65536, 65536, 150_000 - 2 * 65519 + 17]);
    expect(progress.at(-1)).toEqual([sealedSize(150_000), sealedSize(150_000)]);
    expect(dropped.id).toBe(ID);
    // 金鑰與檔名都沒有送到伺服器
    const seen = JSON.stringify(request) + Buffer.concat(blocks).toString("latin1");
    expect(seen).not.toContain(dropped.key);
    expect(seen).not.toContain("gears-1.age");
  });
});

test("連結用自己的網址組，不採用伺服器回傳的網址", async () => {
  await fakeSend(async (options) => {
    const dropped = await dropOff(file(10), "a.txt", options);
    expect(Object.keys(dropped).sort()).toEqual(["id", "key"]);
    expect(dropLink("https://send.anoni.net/", dropped)).toMatch(new RegExp(`^https://send\\.anoni\\.net/download/${ID}/#[\\w-]{22}$`));
  });
});

test("每次寄放都用新的金鑰，同一個檔案寄放兩次的內容完全不同", async () => {
  await fakeSend(async (options, uploads) => {
    const [a, b] = [await dropOff(file(10), "a.txt", options), await dropOff(file(10), "a.txt", options)];
    expect(a.key).not.toBe(b.key);
    expect(uploads[0]!.request.fileMetadata).not.toBe(uploads[1]!.request.fileMetadata);
    expect(uploads[0]!.request.authorization).not.toBe(uploads[1]!.request.authorization);
  });
});

test("伺服器回傳的編號格式不對時停下來", async () => {
  for (const id of ["../../evil", "", 5, undefined]) {
    await fakeSend(
      async (options) => expect(await codeOf(dropOff(file(10), "a.txt", options))).toBe("server"),
      (ws, _, data) => void (data.length || reply(ws, { id })),
    );
  }
});

test("伺服器拒絕時分辨原因，後面的斷線不會把原因蓋掉", async () => {
  for (const [status, code] of [[400, "rejected"], [413, "too-large"], [429, "busy"], [500, "server"]] as const) {
    await fakeSend(
      async (options) => expect(await codeOf(dropOff(file(10), "a.txt", options))).toBe(code),
      (ws) => {
        reply(ws, { error: status });
        ws.close();
      },
    );
  }
});

test("上傳途中被拒絕、斷線，或最後沒有收到 ok，都不算寄放成功", async () => {
  const during = (act: (ws: ServerSocket) => void) => (ws: ServerSocket, _: Upload, data: Buffer) => (data.length ? act(ws) : reply(ws, { id: ID }));
  await fakeSend(async (o) => expect(await codeOf(dropOff(file(300_000), "a", o))).toBe("too-large"), during((ws) => (reply(ws, { error: 413 }), ws.close())));
  await fakeSend(async (o) => expect(await codeOf(dropOff(file(300_000), "a", o))).toBe("closed"), during((ws) => ws.terminate()));
  await fakeSend(async (o) => expect(await codeOf(dropOff(file(10), "a", o))).toBe("server"), (ws, _, d) => {
    if (!d.length) reply(ws, { id: ID });
    else if (d.length === 1) reply(ws, { ok: false });
  });
  await fakeSend(async (o) => expect(await codeOf(dropOff(file(10), "a", o))).toBe("server"), (ws) => ws.send("不是 JSON"));
});

test("取消時關掉連線，還沒開始就取消時不連線", async () => {
  await fakeSend(async (options, uploads) => {
    const early = new AbortController();
    early.abort();
    expect(await codeOf(dropOff(file(10), "a", { ...options, signal: early.signal }))).toBe("cancelled");
    expect(uploads).toHaveLength(0);
    const during = new AbortController();
    expect(await codeOf(dropOff(file(500_000), "a", { ...options, signal: during.signal, onProgress: () => during.abort() }))).toBe("cancelled");
    expect(uploads[0]!.blocks.length).toBeLessThan(9);
  });
});

test("連不上時說明是連線的問題", async () => {
  expect(await codeOf(dropOff(file(10), "a", { endpoint: "ws://127.0.0.1:1/api/ws", downloads: 1, seconds: 60 }))).toBe("connect");
});

test("一個檔案直接交出去，兩個以上包成一個 zip，內容不變、同名的檔案不會互相蓋掉", async () => {
  const one = { name: "gears-1.jpg", blob: file(10) };
  expect(await pack([one])).toBe(one);
  const packed = await pack([{ name: "筆記.txt", blob: file(10) }, { name: "筆記.txt", blob: file(20) }, { name: "README", blob: file(5) }]);
  expect(packed.name).toBe("gears.zip");
  const zip = new Uint8Array(await packed.blob.arrayBuffer());
  const { entries } = readZip(zip);
  expect(entries.map((e) => e.name)).toEqual(["筆記.txt", "筆記-2.txt", "README"]);
  expect(await entryData(zip, entries[1]!)).toEqual(pattern(20));
  expect(uniqueNames(["a.txt", "A.txt", "a-2.txt", ".env", ".env"])).toEqual(["a.txt", "A-2.txt", "a-2-2.txt", ".env", ".env-2"]);
});

test("合計的上限留了空間，加密之後仍然是 Gears 可以解密的大小", async () => {
  // 額外的大小：每 64 KB 多 16 個位元組，加上檔頭
  const sealed = await encryptChecked(pattern(300_000), { passphrase: "correct horse battery", armored: false, scryptLogN: 10 });
  const perBlock = 16;
  const header = sealed.length - 300_000 - Math.ceil(300_000 / 65536) * perBlock;
  expect(MAX_TOTAL + Math.ceil(MAX_TOTAL / 65536) * perBlock + header + 64 * 1024).toBeLessThan(LARGE_FILE);
});
