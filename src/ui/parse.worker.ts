/// <reference lib="webworker" />
// 放進暫存區的檔案在這裡判斷格式、檢查中繼資料，按「清除」時也在這裡處理（src/ui/parse-client.ts）。
// 一次一件事一個 Worker：檢查卡住時畫面那一側時間到就結束這個 Worker，清除時讀者可以按「停止」結束它，只影響那一個檔案。
//
// 進入點只放 onmessage 與動態匯入（見 AGENTS.md「逐字稿」的 WebKit 說明），解析的程式用到時才載入
import type { ToolError } from "../core/tool.ts";
import type { ReadResult, RunOutput, RunRequest } from "../core/tray.ts";

export type ParseRequest = { kind: "inspect"; blob: Blob } | ({ kind: "run" } & RunRequest);

export type ParseReply =
  | { type: "ready" } // 這支程式載入了。之前就出錯代表 Worker 用不了，畫面改在頁面裡處理
  | { type: "unavailable" } // 解析的程式載入不了，同上
  | { type: "loaded" } // 解析的程式載入了，畫面那一側從這時開始計算逾時
  | { type: "result"; result: ReadResult }
  | { type: "ran"; output: RunOutput }
  | { type: "error"; reason?: ToolError["reason"] }; // 出錯。reason 是 ToolError 的原因，畫面那一側照樣說明

const post = (reply: ParseReply) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(reply);

self.onmessage = async ({ data }: MessageEvent<ParseRequest>) => {
  let parse: typeof import("./parse-read.ts");
  let ToolErrorClass: typeof ToolError;
  try {
    parse = await import("./parse-read.ts");
    ({ ToolError: ToolErrorClass } = await import("../core/tool.ts"));
  } catch {
    post({ type: "unavailable" });
    return;
  }
  post({ type: "loaded" });
  try {
    if (data.kind === "inspect") post({ type: "result", result: await parse.read(data.blob) });
    else post({ type: "ran", output: await parse.run(data) });
  } catch (error) {
    post({ type: "error", ...(error instanceof ToolErrorClass ? { reason: error.reason } : {}) });
  }
};

post({ type: "ready" });
