// 判斷不出格式的檔案，開頭看起來是不是純文字（TXT、CSV、程式碼這類）。安裝檔、映像檔與壓縮過的資料
// 開頭幾 KB 一定有 0 這個位元組，文字沒有。UTF-16 的文字每個英數字都帶著 0，靠開頭的 BOM 認出來。
// 不限定 UTF-8，Big5 的 CSV 也算文字：只看 0 與換行、Tab 以外的控制字元，超過 1% 就當成二進位的資料。
// 工具列表（src/ui/shelf-signals.ts）與預覽（src/ui/preview-read.ts，在 Worker 裡）共用，所以放在不碰畫面的模組
export const TEXT_SAMPLE = 8 * 1024;
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return true;
  let control = 0;
  for (const b of bytes) {
    if (b === 0) return false;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0c && b !== 0x0d && b !== 0x1b) control++;
  }
  return control <= bytes.length / 100;
}
