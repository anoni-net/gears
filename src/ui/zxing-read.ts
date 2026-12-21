// 條碼的解碼器 zxing-wasm（zxing-cpp 編譯成 WebAssembly，約 950 KB）。用到時才載入。
//
// zxing-wasm 預設從 jsDelivr 下載 WebAssembly，這裡把 locateFile 換成自己網域的檔案
// （Vite 打包到 assets/，service worker 預先存起來），頁面不連到其他網站。
// 升級前在套件裡搜尋對外的網址，3.1.4 只有預設的 jsDelivr 這一個。

// 這個檔案在頁面與 Worker 都會載入，只匯入 zxing-wasm，頁面那一側的流程在 zxing.ts。

import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import type { ReaderOptions } from "zxing-wasm/reader";

type Reader = typeof import("zxing-wasm/reader");

let loading: Promise<Reader> | null = null;

// 下載並編譯 WebAssembly。Worker 裡先做完這一步才開始計算逾時
export function loadZXing(): Promise<Reader> {
  return (loading ??= import("zxing-wasm/reader").then(async (m) => {
    await m.prepareZXingModule({
      overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) },
      fireImmediately: true,
    });
    return m;
  }));
}

export type BarcodeFormats = NonNullable<ReaderOptions["formats"]>;

// 讀到的條碼。只留畫面用得到的欄位，從 Worker 傳回來時不必複製整個 zxing 的結果
export interface Barcode {
  text: string;
  bytes: Uint8Array;
  format: string;
}

// 在這裡讀，Worker 與相機都用它。載入失敗時丟出錯誤
export async function readBarcodeHere(image: ImageData, formats: BarcodeFormats): Promise<Barcode | null> {
  let reader: Reader;
  try {
    reader = await loadZXing();
  } catch (error) {
    loading = null; // 下次再試一次（例如離線又還沒存過）
    throw error;
  }
  const results = await reader.readBarcodes(image, { formats, tryHarder: true, maxNumberOfSymbols: 1 });
  const found = results.find((r) => r.isValid);
  return found ? { text: found.text, bytes: found.bytes, format: found.format } : null;
}
