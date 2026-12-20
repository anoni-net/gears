/// <reference lib="webworker" />
// 放進暫存區的檔案在這裡判斷格式、檢查中繼資料（src/ui/parse-client.ts）。一個檔案一個 Worker，
// 解析卡住時畫面那一側結束這個 Worker，只影響那一個檔案。
//
// 進入點只放 onmessage 與動態匯入（見 AGENTS.md「逐字稿」的 WebKit 說明），解析的程式用到時才載入
import type { ReadResult } from "../core/tray.ts";

export interface ParseRequest {
  blob: Blob;
}

export type ParseReply =
  | { type: "ready" } // 這支程式載入了。之前就出錯代表 Worker 用不了，畫面改在頁面裡檢查
  | { type: "unavailable" } // 解析的程式載入不了，同上
  | { type: "loaded" } // 解析的程式載入了，畫面那一側從這時開始計算逾時
  | { type: "result"; result: ReadResult }
  | { type: "error" }; // 解析時出錯，當成沒有完成檢查

const post = (reply: ParseReply) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(reply);

self.onmessage = async ({ data }: MessageEvent<ParseRequest>) => {
  let read: (blob: Blob) => Promise<ReadResult>;
  try {
    ({ read } = await import("./parse-read.ts"));
  } catch {
    post({ type: "unavailable" });
    return;
  }
  post({ type: "loaded" });
  try {
    post({ type: "result", result: await read(data.blob) });
  } catch {
    post({ type: "error" });
  }
};

post({ type: "ready" });
