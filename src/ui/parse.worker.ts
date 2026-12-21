/// <reference lib="webworker" />
// 放進暫存區的檔案在這裡判斷格式、檢查中繼資料，按「清除」時也在這裡處理（src/ui/parse-client.ts）。
// 視窗式外殼的預覽（src/ui/preview-read.ts）、查證（src/ui/verify-read.ts）與下載的軟體驗證（openpgp）也在這裡執行。
// 一次一件事一個 Worker：檢查卡住時畫面那一側時間到就結束這個 Worker，清除時讀者可以按「停止」結束它，只影響那一個檔案。
//
// 進入點只放 onmessage 與動態匯入（見 AGENTS.md「逐字稿」的 WebKit 說明），解析的程式用到時才載入
import type { ToolError } from "../core/tool.ts";
import type { ReadResult, RunOutput, RunRequest } from "../core/tray.ts";
import type { Doc, PreviewRequest } from "./preview-read.ts";
import type { Evidence } from "../tools/verify/examine.ts";
import type { VerifyRequest } from "./verify-read.ts";
import type { Outcome } from "../tools/software-verify/index.ts";

// 下載的軟體驗證：讀者選的檔案與簽章檔，進度用 progress 回報讀了多少位元組
export interface SoftwareRequest {
  file: Blob;
  signature: Uint8Array;
}

export type ParseRequest = { kind: "inspect"; blob: Blob } | ({ kind: "run" } & RunRequest) | ({ kind: "preview" } & PreviewRequest) | ({ kind: "verify" } & VerifyRequest) | ({ kind: "software" } & SoftwareRequest);

export type ParseReply =
  | { type: "ready" } // 這支程式載入了。之前就出錯代表 Worker 用不了，畫面改在頁面裡處理
  | { type: "unavailable" } // 解析的程式載入不了，同上
  | { type: "loaded" } // 解析的程式載入了，畫面那一側從這時開始計算逾時
  | { type: "result"; result: ReadResult }
  | { type: "ran"; output: RunOutput }
  | { type: "previewed"; doc: Doc }
  | { type: "verified"; evidence: Evidence }
  | { type: "signed"; result: { outcome: Outcome; sha256: string } }
  | { type: "progress"; done: number } // 處理到哪裡，結果出來之前可能有很多則
  | { type: "error"; reason?: ToolError["reason"] }; // 出錯。reason 是 ToolError 的原因，畫面那一側照樣說明

const post = (reply: ParseReply) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(reply);

self.onmessage = async ({ data }: MessageEvent<ParseRequest>) => {
  let ToolErrorClass: typeof ToolError;
  let work: () => Promise<ParseReply>;
  try {
    ({ ToolError: ToolErrorClass } = await import("../core/tool.ts"));
    if (data.kind === "preview") {
      // 預覽只載入讀預覽的程式，不必載入每一種格式的清除工具
      const { preview } = await import("./preview-read.ts");
      work = async () => ({ type: "previewed", doc: await preview(data) });
    } else if (data.kind === "software") {
      const { verifyDownload } = await import("../tools/software-verify/index.ts");
      // 檔案每讀一段就回報一次會有上萬則訊息，最多每 100 毫秒一則
      let last = 0;
      const progress = (done: number) => {
        const now = Date.now();
        if (now - last < 100) return;
        last = now;
        post({ type: "progress", done });
      };
      work = async () => ({ type: "signed", result: await verifyDownload(data.file, data.signature, progress) });
    } else if (data.kind === "verify") {
      const { verifyFile } = await import("./verify-read.ts");
      work = async () => ({ type: "verified", evidence: await verifyFile(data) });
    } else {
      const parse = await import("./parse-read.ts");
      work = async () => (data.kind === "inspect" ? { type: "result", result: await parse.read(data.blob) } : { type: "ran", output: await parse.run(data) });
    }
  } catch {
    post({ type: "unavailable" });
    return;
  }
  post({ type: "loaded" });
  try {
    post(await work());
  } catch (error) {
    post({ type: "error", ...(error instanceof ToolErrorClass ? { reason: error.reason } : {}) });
  }
};

post({ type: "ready" });
