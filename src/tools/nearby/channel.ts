// 傳送檔案用的通道：有序、可靠，文字訊息是 JSON，二進位訊息是檔案的內容。純邏輯，有單元測試。
//
// 傳輸的流程（transfer.ts）只認這個介面，不管底下是什麼連線。面對面傳送接 WebRTC 的資料通道
// （src/ui/nearby.ts 的 rtcChannel），之後的遠端傳送接 WebSocket 轉送（anoni-net/gears#104）。

export type Data = string | ArrayBuffer;

export interface Channel {
  send(data: Data): void;
  // 送出端的緩衝太多時等它降下來，通道關掉就 reject
  drained(): Promise<void>;
  // 依序取出對方送來的下一則，通道關掉、佇列也取完了就 reject
  next(): Promise<Data>;
  close(): void;
}

// 還沒取走的訊息最多留這麼多，超過就是對方不照流程一直送。正常的流程一收到就取走：接收端按下「接收」之前
// 送出端不送檔案，續傳斷線接回來時一次最多補送 8 MB（remote/session.ts 的 WINDOW）
export const INBOX_BYTES = 32 * 1024 * 1024;
export const INBOX_ITEMS = 5000;

const sizeOf = (item: Data) => (typeof item === "string" ? item.length * 2 : item.byteLength);

// 對方送來的訊息排成佇列。要在拿到通道的當下就建好，對方早一步送來的訊息才不會漏掉
export class Inbox {
  private queue: Data[] = [];
  private waiting: { resolve: (v: Data) => void; reject: (e: Error) => void }[] = [];
  private closed: Error | null = null;
  private bytes = 0;

  // 排得太多時丟出 bad-message，已經排著的一起放掉。呼叫的人要跟著關掉底下的連線，不然對方還能繼續送
  push(item: Data) {
    if (this.closed) return;
    const w = this.waiting.shift();
    if (w) return w.resolve(item);
    this.queue.push(item);
    this.bytes += sizeOf(item);
    if (this.bytes > INBOX_BYTES || this.queue.length > INBOX_ITEMS) {
      this.queue = [];
      this.bytes = 0;
      const error = new Error("bad-message");
      this.end(error);
      throw error;
    }
  }

  // 通道關掉之後，已經排進來的訊息仍然取得到，取完才 reject
  end(error = new Error("closed")) {
    if (this.closed) return;
    this.closed = error;
    for (const w of this.waiting.splice(0)) w.reject(error);
  }

  next(): Promise<Data> {
    const item = this.queue.shift();
    if (item !== undefined) {
      this.bytes -= sizeOf(item);
      return Promise.resolve(item);
    }
    if (this.closed) return Promise.reject(this.closed);
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }
}
