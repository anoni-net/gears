// 把一個檔案寄放到社群的 Send（anoni-net/gears#272）。純邏輯，不碰畫面，單元測試在 Node 裡執行。
//
// 協定照 anoni-net/send 的 server/routes/ws.js：連上 WebSocket 之後先送一則 JSON（下載次數、效期、加密過的檔名、
// 驗證金鑰），伺服器回檔案的編號，接著一則訊息送一個加密區塊，最後送一個位元組的 0 代表結束，伺服器存好才回 ok。

import { type FileInfo, newSecret, sealFile, sealInfo, sealedSize, toBase64Url, verifierOf } from "./send-crypto.ts";

// connect：連不上。closed：途中斷線。busy：一分鐘內上傳太多次。too-large：超過 Send 的上限。
// rejected：伺服器不接受這次的設定。server：伺服器出錯，或回了看不懂的內容。cancelled：讀者取消
export type DropCode = "connect" | "closed" | "busy" | "too-large" | "rejected" | "server" | "cancelled";

export class DropError extends Error {
  constructor(readonly code: DropCode) {
    super(code);
    this.name = "DropError";
  }
}

export interface DropOptions {
  endpoint: string; // wss://…/api/ws
  downloads: number;
  seconds: number;
  signal?: AbortSignal;
  onProgress?(sent: number, total: number): void;
}

export interface Dropped {
  id: string;
  key: string; // 放在連結的 # 後面，不會送到伺服器
}

// 連結由這裡組，不採用伺服器回傳的網址：金鑰接在網址後面，網址被換成別的網站時，金鑰就跟著交出去
export const dropLink = (site: string, { id, key }: Dropped) => `${site}download/${id}/#${key}`;

const ID = /^[0-9a-f]{16}$/;
// 經由 Tor 建立連線要十幾秒
const CONNECT_TIMEOUT = 60_000;
// 等瀏覽器把緩衝送出去再加密下一塊，大檔案才不會整份堆在記憶體裡
const HIGH_WATER = 4 * 1024 * 1024;
const LOW_WATER = 1024 * 1024;

const STATUS: Record<string, DropCode> = { 400: "rejected", 413: "too-large", 429: "busy" };

type Reply = Record<string, unknown>;

// 伺服器的回覆照順序取。出錯或斷線之後，等著的與之後要取的都收到同一個錯誤
class Session {
  private replies: Reply[] = [];
  private waiting: { resolve(r: Reply): void; reject(e: Error): void } | null = null;
  private failure: DropError | null = null;
  private opened = false;

  constructor(private readonly ws: WebSocket) {
    ws.binaryType = "arraybuffer";
    ws.addEventListener("open", () => (this.opened = true));
    ws.addEventListener("message", (e: MessageEvent) => this.receive(e.data));
    ws.addEventListener("close", () => this.fail(this.opened ? "closed" : "connect"));
  }

  private receive(data: unknown) {
    let reply: Reply;
    try {
      reply = JSON.parse(String(data)) as Reply;
      if (!reply || typeof reply !== "object") throw new Error();
    } catch {
      return this.fail("server");
    }
    if (reply.error) return this.fail(STATUS[String(reply.error)] ?? "server");
    if (this.waiting) {
      this.waiting.resolve(reply);
      this.waiting = null;
    } else this.replies.push(reply);
  }

  // 第一個錯誤才算數：伺服器先說明原因再關掉連線，後面的 close 不能把原因蓋掉
  fail(code: DropCode) {
    this.failure ??= new DropError(code);
    this.waiting?.reject(this.failure);
    this.waiting = null;
    this.ws.close();
  }

  check() {
    if (this.failure) throw this.failure;
  }

  next(): Promise<Reply> {
    const reply = this.replies.shift();
    if (reply) return Promise.resolve(reply);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => (this.waiting = { resolve, reject }));
  }

  async open() {
    const timer = setTimeout(() => this.fail("connect"), CONNECT_TIMEOUT);
    try {
      while (!this.opened) {
        this.check();
        await new Promise((r) => setTimeout(r, 20));
      }
      this.check();
    } finally {
      clearTimeout(timer);
    }
  }

  async send(data: string | Uint8Array<ArrayBuffer>) {
    this.check();
    this.ws.send(data);
    if (this.ws.bufferedAmount <= HIGH_WATER) return;
    while (this.ws.bufferedAmount > LOW_WATER) {
      await new Promise((r) => setTimeout(r, 20));
      this.check();
    }
  }
}

export async function dropOff(file: Blob, name: string, options: DropOptions): Promise<Dropped> {
  const { endpoint, downloads, seconds, signal, onProgress } = options;
  if (signal?.aborted) throw new DropError("cancelled");

  // 每次都用新的金鑰，失敗之後重試也一樣，不接受呼叫的人給金鑰（理由見 send-crypto.ts 的 sealInfo）
  const secret = newSecret();
  const info: FileInfo = { name, size: file.size, type: file.type || "application/octet-stream" };
  const [metadata, verifier] = await Promise.all([sealInfo(secret, info), verifierOf(secret)]);
  if (signal?.aborted) throw new DropError("cancelled");

  let ws: WebSocket;
  try {
    ws = new WebSocket(endpoint);
  } catch {
    throw new DropError("connect");
  }
  const session = new Session(ws);
  const cancel = () => session.fail("cancelled");
  signal?.addEventListener("abort", cancel);
  try {
    await session.open();
    await session.send(
      JSON.stringify({ fileMetadata: toBase64Url(metadata), authorization: `send-v1 ${toBase64Url(verifier)}`, timeLimit: seconds, dlimit: downloads }),
    );
    // 回覆裡還有刪除用的 ownerToken，這一版不提供刪除，不留下來
    const { id } = await session.next();
    if (typeof id !== "string" || !ID.test(id)) throw new DropError("server");

    const total = sealedSize(file.size);
    let sent = 0;
    for await (const block of sealFile(secret, file)) {
      await session.send(block);
      sent += block.length;
      onProgress?.(sent, total);
    }
    await session.send(new Uint8Array([0]));
    if ((await session.next()).ok !== true) throw new DropError("server");
    return { id, key: toBase64Url(secret) };
  } finally {
    signal?.removeEventListener("abort", cancel);
    ws.close();
  }
}
