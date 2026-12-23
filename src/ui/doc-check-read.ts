import type { Format } from "../core/bytes.ts";
import { type DocCheck, checkDocument } from "../tools/doc-check/index.ts";

// 文件開啟前檢查讀檔案的部分，在 Worker 裡執行（src/ui/parse-client.ts 的 checkDocInWorker）。
// 打開檔案時工具列表要用的數量（shelf-signals.ts）與工具自己的畫面（DocCheckEditor.tsx）讀同一份

export interface DocCheckRequest {
  blob: Blob;
  format: Format;
}

export interface DocCheckResult {
  check: DocCheck;
  revisions?: number; // PDF 有幾個較早的版本，估計值
}

// PDF 每一次存檔結尾是一個 %%EOF，線性化的 PDF 開頭多一個。舊版本的確切數量由查證判斷
// （src/tools/verify/examine.ts 會切開每一版確認讀得出來），這裡只估一個數字當成建議的理由
export function pdfRevisionCount(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  let eofs = 0;
  for (let at = text.indexOf("%%EOF"); at >= 0; at = text.indexOf("%%EOF", at + 5)) eofs++;
  const linearized = text.slice(0, 1024).includes("/Linearized");
  return Math.max(0, eofs - (linearized ? 1 : 0) - 1);
}

export async function readDocCheck({ blob, format }: DocCheckRequest): Promise<DocCheckResult> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { check: await checkDocument(bytes, format), ...(format === "pdf" ? { revisions: pdfRevisionCount(bytes) } : {}) };
}
