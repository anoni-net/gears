// 檔名顯示與下載之前拿掉控制字元、改變文字方向與看不見的字元。U+202E 這類字元會讓畫面上的
// 副檔名倒過來顯示（`report\u202Efdp.exe` 看起來像 `reportexe.pdf`），檔名來自讀者選的檔案、
// 面對面與遠端傳送的對方、信件的附件與壓縮檔裡的項目，都經過這裡
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

export const safeName = (name: string, fallback = "file") => name.replace(HIDDEN, "").trim() || fallback;

// 格式判斷不出來時，下載的副檔名取自原本的檔名。打開就會執行程式或在瀏覽器裡執行腳本的副檔名
// 不沿用，改成 .bin，讀者存下之後不會被系統直接執行。只比對 1 到 5 個英數字的副檔名（output-name.ts）
export const RISKY_EXTENSIONS = new Set([
  "exe", "com", "scr", "pif", "cpl", "msi", "msp", "msc", "lnk", "url", "hta", "bat", "cmd", "ps1", "psm1",
  "vbs", "vbe", "js", "jse", "mjs", "wsf", "wsh", "wsc", "reg", "inf", "scf", "app", "sh",
  "html", "htm", "xhtml", "xht", "shtml", "mht", "mhtml", "svg", "svgz",
]);
