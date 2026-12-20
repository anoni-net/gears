import { InspectIncomplete, type ReadResult } from "../core/tray.ts";
import type { ParseReply, ParseRequest } from "./parse.worker.ts";
import workerUrl from "./parse.worker.ts?worker&url";

// 暫存區的檢查（src/core/tray.ts 的 Inspector）在 Worker 裡執行。檔案的解析器卡住時，時間到就結束那個 Worker，
// 檔案照樣放進暫存區、標成沒有完成檢查，其他檔案不受影響。
//
// Worker 擋不住記憶體用盡：Chromium 與 WebKit 在 Worker 裡用光記憶體時整個分頁一樣會當掉，
// 記憶體要靠解析時對照實際的位元組數設上限（見 AGENTS.md「文件」）。Worker 帶來的是可以逾時、不占住頁面

const MB = 1024 * 1024;

// 建立 Worker 到解析的程式載入完成的上限。第一次載入、網路慢（Tor Browser）時要下載程式，這段不算進解析的逾時，
// 超過時當成 Worker 用不了，改在頁面裡檢查
const LOAD_TIMEOUT = 20_000;

// 依檔案大小放寬，最多 120 秒。大檔案只讀開頭與結構，也套同一個上限。檢查在 Worker 裡，等待時頁面不會卡住，
// 寧可多等，不讓較慢的手機把一般的大檔案標成沒有完成檢查。數字是推估的，收到手機的量測再調整
export const parseTimeout = (size: number) => {
  const override = (globalThis as { __gearsParseTimeout?: number }).__gearsParseTimeout; // 瀏覽器測試用
  return typeof override === "number" ? override : Math.min(120_000, 10_000 + (size / MB) * 500);
};

let workers = 0;
const PAGE = Date.now().toString(36);

export function inspectInWorker(blob: Blob): Promise<ReadResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      // WebKit 第二次用同一個網址建立 Worker 時會被 Cross-Origin-Embedder-Policy 擋下，每次換一個查詢字串。
      // 重新載入頁面之後計數從頭開始，所以另外帶上頁面載入的時間，跟上一頁的網址不會相同
      worker = new Worker(`${workerUrl}?n=${PAGE}-${++workers}`, { type: "module" });
    } catch (error) {
      reject(error);
      return;
    }
    let loaded = false;
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      worker.terminate();
      settle();
    };
    let timer = setTimeout(() => finish(() => reject(new Error("parse worker did not load"))), LOAD_TIMEOUT);
    worker.onmessage = ({ data }: MessageEvent<ParseReply>) => {
      if (data.type === "ready") return;
      if (data.type === "loaded") {
        loaded = true;
        clearTimeout(timer);
        timer = setTimeout(() => finish(() => reject(new InspectIncomplete())), parseTimeout(blob.size));
        return;
      }
      if (data.type === "result") finish(() => resolve(data.result));
      else if (data.type === "unavailable") finish(() => reject(new Error("parse worker unavailable")));
      else finish(() => reject(new InspectIncomplete("error")));
    };
    // 解析的程式載入之前出錯是 Worker 用不了，暫存區改在頁面裡檢查。之後的錯誤當成沒有完成檢查，不在頁面裡重來一次
    worker.onerror = (event) => {
      event.preventDefault();
      finish(() => reject(loaded ? new InspectIncomplete("error") : new Error("parse worker unavailable")));
    };
    worker.postMessage({ blob } satisfies ParseRequest);
  });
}
