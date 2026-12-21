// 條碼的讀取流程。jsQR 讀不到 QR code 時交給 zxing-wasm（src/ui/zxing-read.ts）。
//
// 暫存區的圖片與讀者選的圖片在 Worker 裡讀（src/ui/parse-client.ts 的 barcodeInWorker），相機的每一格留在頁面：
// 相機每秒要讀好幾格，每格建一個 Worker、重新編譯 WebAssembly 太慢，畫面也是讀者自己拍的，不是收到的檔案。

import { WorkerUnavailable } from "../core/tray.ts";
import { wasmAvailable } from "./wasm.ts";
import { type Barcode, type BarcodeFormats, readBarcodeHere } from "./zxing-read.ts";

export type { Barcode, BarcodeFormats };

// 鎖定模式關掉 WebAssembly、或載入失敗（例如離線又還沒存過）時回傳 null，只用 jsQR 讀 QR code。
// worker 是 true 時交給 Worker 讀，讀太久或出錯也回傳 null
export async function readBarcode(image: ImageData, formats: BarcodeFormats, worker = false): Promise<Barcode | null> {
  if (!wasmAvailable()) return null;
  if (worker) {
    const { barcodeInWorker } = await import("./parse-client.ts");
    try {
      return await barcodeInWorker(image, formats);
    } catch (error) {
      if (!(error instanceof WorkerUnavailable)) return null;
    }
  }
  try {
    return await readBarcodeHere(image, formats);
  } catch {
    return null;
  }
}
