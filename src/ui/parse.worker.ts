/// <reference lib="webworker" />
// 放進暫存區的檔案在這裡判斷格式、檢查中繼資料，按「清除」時也在這裡處理（src/ui/parse-client.ts）。
// 視窗式外殼的預覽（src/ui/preview-read.ts）、查證（src/ui/verify-read.ts）、文件開啟前檢查（src/ui/doc-check-read.ts）、下載的軟體驗證（openpgp）、
// HEIC 的解碼（libheif）與圖片裡的條碼（zxing-wasm）也在這裡執行。
// 一次一件事一個 Worker：檢查卡住時畫面那一側時間到就結束這個 Worker，清除時讀者可以按「停止」結束它，只影響那一個檔案。
//
// 進入點只放 onmessage 與動態匯入（見 AGENTS.md「逐字稿」的 WebKit 說明），解析的程式用到時才載入
import type { ToolError } from "../core/tool.ts";
import type { ReadResult, RunOutput, RunRequest } from "../core/tray.ts";
import type { Doc, PreviewRequest } from "./preview-read.ts";
import type { Evidence } from "../tools/verify/examine.ts";
import type { VerifyRequest } from "./verify-read.ts";
import type { DocCheckRequest, DocCheckResult } from "./doc-check-read.ts";
import type { Outcome } from "../tools/software-verify/index.ts";
import type { Barcode, BarcodeFormats } from "./zxing-read.ts";

// 下載的軟體驗證：讀者選的檔案與簽章檔，進度用 progress 回報讀了多少位元組
export interface SoftwareRequest {
  file: Blob;
  signature: Uint8Array;
}

// 條碼：頁面讀出的像素（jsQR 讀不到 QR code 之後），交給 zxing-wasm
export interface BarcodeRequest {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  formats: BarcodeFormats;
}

export type ParseRequest =
  | { kind: "inspect"; blob: Blob }
  | ({ kind: "run" } & RunRequest)
  | ({ kind: "preview" } & PreviewRequest)
  | ({ kind: "verify" } & VerifyRequest)
  | ({ kind: "doc-check" } & DocCheckRequest)
  | ({ kind: "software" } & SoftwareRequest)
  | { kind: "heif"; blob: Blob }
  | ({ kind: "barcode" } & BarcodeRequest);

export type ParseReply =
  | { type: "ready" } // 這支程式載入了。之前就出錯代表 Worker 用不了，畫面改在頁面裡處理
  | { type: "unavailable" } // 解析的程式載入不了，同上
  | { type: "loaded" } // 解析的程式載入了，畫面那一側從這時開始計算逾時
  | { type: "result"; result: ReadResult }
  | { type: "ran"; output: RunOutput }
  | { type: "previewed"; doc: Doc }
  | { type: "verified"; evidence: Evidence }
  | { type: "checked"; result: DocCheckResult }
  | { type: "signed"; result: { outcome: Outcome; sha256: string } }
  | { type: "decoded"; width: number; height: number; data: ArrayBuffer } // HEIC 解碼出來的 RGBA，用 transfer 交回，不複製
  | { type: "barcode"; result: Barcode | null }
  | { type: "progress"; done: number } // 處理到哪裡，結果出來之前可能有很多則
  | { type: "error"; reason?: ToolError["reason"] }; // 出錯。reason 是 ToolError 的原因，畫面那一側照樣說明

const post = (reply: ParseReply, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(reply, transfer);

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
    } else if (data.kind === "heif") {
      // WebAssembly 下載、編譯完才送出 loaded，逾時只算解碼的時間
      const { decodeHeif, loadHeif } = await import("./heif-wasm.ts");
      await loadHeif();
      const blob = data.blob;
      work = async () => {
        const image = await decodeHeif(new Uint8Array(await blob.arrayBuffer()));
        return { type: "decoded", width: image.width, height: image.height, data: image.data.buffer as ArrayBuffer };
      };
    } else if (data.kind === "barcode") {
      const { loadZXing, readBarcodeHere } = await import("./zxing-read.ts");
      await loadZXing();
      const image = new ImageData(data.data as Uint8ClampedArray<ArrayBuffer>, data.width, data.height);
      work = async () => ({ type: "barcode", result: await readBarcodeHere(image, data.formats) });
    } else if (data.kind === "verify") {
      const { verifyFile } = await import("./verify-read.ts");
      work = async () => ({ type: "verified", evidence: await verifyFile(data) });
    } else if (data.kind === "doc-check") {
      const { readDocCheck } = await import("./doc-check-read.ts");
      work = async () => ({ type: "checked", result: await readDocCheck(data) });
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
    const reply = await work();
    post(reply, reply.type === "decoded" ? [reply.data] : []);
  } catch (error) {
    post({ type: "error", ...(error instanceof ToolErrorClass ? { reason: error.reason } : {}) });
  }
};

post({ type: "ready" });
