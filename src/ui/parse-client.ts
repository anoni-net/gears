import { ToolError } from "../core/tool.ts";
import { InspectIncomplete, type ReadResult, type RunOutput, type RunRequest, Stopped, WorkerUnavailable } from "../core/tray.ts";
import type { ParseReply, ParseRequest, SoftwareRequest } from "./parse.worker.ts";
import type { Barcode, BarcodeFormats } from "./zxing-read.ts";
import type { Outcome } from "../tools/software-verify/index.ts";
import type { Doc, PreviewRequest } from "./preview-read.ts";
import type { Evidence } from "../tools/verify/examine.ts";
import type { VerifyRequest } from "./verify-read.ts";
import type { DocCheckRequest, DocCheckResult } from "./doc-check-read.ts";
import workerUrl from "./parse.worker.ts?worker&url";

// 暫存區的檢查與清除（src/core/tray.ts 的 Inspector、Runner）在 Worker 裡執行。
// 檢查卡住時，時間到就結束那個 Worker，檔案照樣放進暫存區、標成沒有完成檢查，其他檔案不受影響。
// 清除不設逾時（讀者按下的，大檔案本來就要一段時間），讀者可以按「停止」結束那個 Worker。
//
// Worker 擋不住記憶體用盡：Chromium 與 WebKit 在 Worker 裡用光記憶體時整個分頁一樣會當掉，
// 記憶體要靠解析時對照實際的位元組數設上限（見 AGENTS.md「文件」）。Worker 帶來的是可以結束、不占住頁面

const MB = 1024 * 1024;

// 建立 Worker 到解析的程式載入完成的上限。第一次載入、網路慢（Tor Browser）時要下載程式，這段不算進檢查的逾時，
// 超過時當成 Worker 用不了，改在頁面裡處理
const LOAD_TIMEOUT = 20_000;

// 依檔案大小放寬，最多 120 秒。大檔案只讀開頭與結構，也套同一個上限。檢查在 Worker 裡，等待時頁面不會卡住，
// 寧可多等，不讓較慢的手機把一般的大檔案標成沒有完成檢查。數字是推估的，收到手機的量測再調整
const testTimeout = () => (globalThis as { __gearsParseTimeout?: number }).__gearsParseTimeout; // 瀏覽器測試用
export const parseTimeout = (size: number) => testTimeout() ?? Math.min(120_000, 10_000 + (size / MB) * 500);

let workers = 0;
const PAGE = Date.now().toString(36);

const DONE = ["result", "ran", "previewed", "verified", "signed", "decoded", "barcode", "checked"] as const;
type Done = Extract<ParseReply, { type: (typeof DONE)[number] }>;
const isDone = (reply: ParseReply): reply is Done => (DONE as readonly string[]).includes(reply.type);

// 交給一個新的 Worker，等它回覆。解析的程式載入之前出錯或太久，丟出 WorkerUnavailable，暫存區改在頁面裡處理。
// 之後的錯誤不在頁面裡重來一次：檢查丟出 InspectIncomplete，清除丟出 ToolError 或一般的錯誤
function call(request: ParseRequest, { timeout, signal, onProgress }: { timeout?: number; signal?: AbortSignal; onProgress?: (done: number) => void }): Promise<Done> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Stopped());
      return;
    }
    let worker: Worker;
    try {
      // WebKit 第二次用同一個網址建立 Worker 時會被 Cross-Origin-Embedder-Policy 擋下，每次換一個查詢字串。
      // 重新載入頁面之後計數從頭開始，所以另外帶上頁面載入的時間，跟上一頁的網址不會相同
      worker = new Worker(`${workerUrl}?n=${PAGE}-${++workers}`, { type: "module" });
    } catch {
      reject(new WorkerUnavailable());
      return;
    }
    let loaded = false;
    const failed = (error?: ToolError["reason"]): Error =>
      !loaded ? new WorkerUnavailable() : request.kind === "inspect" ? new InspectIncomplete("error") : error ? new ToolError(error) : new ToolError("broken");
    const onAbort = () => finish(() => reject(new Stopped()));
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.terminate();
      settle();
    };
    signal?.addEventListener("abort", onAbort);
    let timer = setTimeout(() => finish(() => reject(new WorkerUnavailable())), LOAD_TIMEOUT);
    worker.onmessage = ({ data }: MessageEvent<ParseReply>) => {
      if (data.type === "ready") return;
      if (data.type === "progress") return onProgress?.(data.done);
      if (data.type === "loaded") {
        loaded = true;
        clearTimeout(timer);
        if (timeout !== undefined) timer = setTimeout(() => finish(() => reject(new InspectIncomplete())), timeout);
        return;
      }
      if (isDone(data)) finish(() => resolve(data));
      else if (data.type === "unavailable") finish(() => reject(new WorkerUnavailable()));
      else finish(() => reject(failed(data.reason)));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(() => reject(failed()));
    };
    worker.postMessage(request);
  });
}

export async function inspectInWorker(blob: Blob, signal: AbortSignal): Promise<ReadResult> {
  const reply = await call({ kind: "inspect", blob }, { timeout: parseTimeout(blob.size), signal });
  if (reply.type !== "result") throw new InspectIncomplete("error");
  return reply.result;
}

export async function runInWorker(request: RunRequest, signal: AbortSignal): Promise<RunOutput> {
  const reply = await call({ kind: "run", ...request }, { signal });
  if (reply.type !== "ran") throw new ToolError("broken");
  return reply.output;
}

// 視窗式外殼的預覽（src/ui/FilePreview.tsx）。預覽是自動執行的，跟檢查一樣設逾時，
// 時間到就結束 Worker、丟出錯誤，畫面改顯示檔案卡。換版本或離開時用 signal 結束還在讀的 Worker
export async function previewInWorker(request: PreviewRequest, signal: AbortSignal): Promise<Doc> {
  const reply = await call({ kind: "preview", ...request }, { timeout: parseTimeout(request.blob.size), signal });
  if (reply.type !== "previewed") throw new ToolError("broken");
  return reply.doc;
}

// 查證一次最多幾個 Worker。查證打開時暫存區的每個檔案都要讀，四十張照片同時開四十個 Worker 會讓手機吃不消，
// 每個 Worker 的逾時也會因為大家搶 CPU 而提早到。排在後面的等前面的做完才建立 Worker、才開始計時
function queue(slots: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (active < slots) active++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await job();
    } finally {
      // 有人在等就直接把位置交給它，不先放掉，新來的才不會插隊多開一個
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

const verifySlot = queue(2);

// 查證的程式（pdf-lib、pkijs、內嵌的憑證、openpgp）在讀到需要的格式時才下載，這段時間在 loaded 之後，
// 會算進逾時。第一次使用、onion 版沒有 service worker 時下載比較慢，多留這段時間
const VERIFY_LOAD = 30_000;

// 查證（src/ui/VerifyTool.tsx）。打開查證時自動執行，跟檢查一樣設逾時，時間到就結束 Worker、丟出
// InspectIncomplete，畫面說明讀了太久。Worker 用不了時在頁面裡讀同一份
export async function verifyInWorker(request: VerifyRequest, signal?: AbortSignal): Promise<Evidence> {
  try {
    const reply = await verifySlot(() => call({ kind: "verify", ...request }, { timeout: testTimeout() ?? parseTimeout(request.blob.size) + VERIFY_LOAD, signal }));
    if (reply.type !== "verified") throw new ToolError("broken");
    return reply.evidence;
  } catch (error) {
    if (!(error instanceof WorkerUnavailable)) throw error;
    const { verifyFile } = await import("./verify-read.ts");
    return verifyFile(request);
  }
}

// 文件開啟前檢查（src/ui/DocCheckEditor.tsx），打開檔案時工具列表也自動執行一次（src/ui/shelf-signals.ts）。
// 時間到（stopped）或 Worker 裡出錯（broken）時不丟出例外，回報沒有完整檢查：當成沒有找到的話，
// 刻意讓檢查卡住的檔案看起來反而沒有問題
export async function checkDocInWorker(request: DocCheckRequest, signal?: AbortSignal): Promise<DocCheckResult> {
  try {
    const reply = await call({ kind: "doc-check", ...request }, { timeout: parseTimeout(request.blob.size), signal });
    if (reply.type === "checked") return reply.result;
  } catch (error) {
    if (error instanceof Stopped) throw error;
    if (error instanceof WorkerUnavailable) {
      const { readDocCheck } = await import("./doc-check-read.ts");
      return readDocCheck(request);
    }
    if (error instanceof InspectIncomplete) return { check: { items: [], partial: "stopped" } };
  }
  return { check: { items: [], partial: "broken" } };
}

// 下載的軟體驗證（src/ui/SoftwareVerifyTool.tsx）。讀者選好兩個檔案才執行，幾 GB 的映像檔本來就要一段時間，
// 不設逾時。換檔案或離開時用 signal 結束 Worker。Worker 用不了時在頁面裡驗證同一份
export async function softwareInWorker(
  request: SoftwareRequest,
  onProgress: (done: number) => void,
  signal: AbortSignal,
): Promise<{ outcome: Outcome; sha256: string }> {
  try {
    const reply = await call({ kind: "software", ...request }, { signal, onProgress });
    if (reply.type !== "signed") throw new ToolError("broken");
    return reply.result;
  } catch (error) {
    if (!(error instanceof WorkerUnavailable)) throw error;
    const { verifyDownload } = await import("../tools/software-verify/index.ts");
    return verifyDownload(request.file, request.signature, onProgress);
  }
}

// HEIC 的解碼（src/ui/image-decode.ts）。一次只解一張：打開一張 HEIC 時預覽、條碼與檢查畫面內容可能同時要解碼，
// 48 MP 的照片解出來約 192 MB，同時解好幾份手機的記憶體吃不消。逾時從 WebAssembly 載入完成、輪到這一張才開始算，
// 不照檔案大小：同樣的像素數，壓縮得越好檔案越小，解碼的時間不會跟著變少。M5 Pro 上 48 MP 的照片約幾秒，
// 留給較慢的手機，只用來結束真的卡住的解碼。Worker 用不了時在頁面裡解碼
const HEIF_TIMEOUT = 120_000;
const heifSlot = queue(1);

export async function decodeHeifInWorker(blob: Blob): Promise<ImageData> {
  try {
    const reply = await heifSlot(() => call({ kind: "heif", blob }, { timeout: testTimeout() ?? HEIF_TIMEOUT }));
    if (reply.type !== "decoded") throw new ToolError("broken");
    return new ImageData(new Uint8ClampedArray(reply.data), reply.width, reply.height);
  } catch (error) {
    if (!(error instanceof WorkerUnavailable)) throw error;
    const { decodeHeif } = await import("./heif-wasm.ts");
    return decodeHeif(new Uint8Array(await blob.arrayBuffer()));
  }
}

// 圖片裡的條碼（src/ui/zxing.ts）。像素複製一份交給 Worker，Worker 用不了時頁面還要用同一份。
// 跟 HEIC 分開排隊，卡住的條碼不會擋住其他照片的預覽。像素最多是長邊 4096 的照片（約 64 MB）
const BARCODE_TIMEOUT = 60_000;
const barcodeSlot = queue(1);

export async function barcodeInWorker(image: ImageData, formats: BarcodeFormats): Promise<Barcode | null> {
  const reply = await barcodeSlot(() =>
    call({ kind: "barcode", width: image.width, height: image.height, data: image.data, formats }, { timeout: testTimeout() ?? BARCODE_TIMEOUT }),
  );
  if (reply.type !== "barcode") throw new ToolError("broken");
  return reply.result;
}
