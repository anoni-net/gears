// 本機的語言模型（src/ui/LocalLlmBench.tsx）連到 127.0.0.1 時，各瀏覽器擋下的方式不同，畫面依這裡的
// 判斷寫出讀者要做的事。2026-12-18 在正式站（https://anoni.net）實測：
// - Safari：把 HTTPS 頁面連到 http://127.0.0.1 當成混合內容擋下，不會詢問、也沒有設定可以改
//   （WebKit bug 171934）。iPhone、iPad 上的瀏覽器都是 WebKit，同樣擋下
// - Brave：另有「Localhost 存取」權限，網站預設沒有，大多數網站連詢問都不會出現，要讀者自己到網站設定打開
// - Chrome 142 起：「區域網路存取權」會跳出詢問，選了封鎖之後要到網站設定改

export type LocalBrowser = "safari" | "brave" | "chromium" | "other";

export function localBrowser(userAgent: string, brave: boolean): LocalBrowser {
  // Chromium 的 UA 也有 AppleWebKit，靠 Chrome/、Chromium/、Edg/ 分開。iOS 的 Chrome（CriOS）與 Firefox（FxiOS）是 WebKit
  if (/AppleWebKit\//.test(userAgent) && !/(Chrome|Chromium|Edg)\//.test(userAgent)) return "safari";
  if (brave) return "brave";
  if (/(Chrome|Chromium)\//.test(userAgent)) return "chromium";
  return "other";
}

// 開始之前就寫出的提示。Safari 只在 HTTPS 頁面上擋下（本機預覽的 http://localhost 連得到），
// 其他瀏覽器的提示一律顯示
export function browserHint(browser: LocalBrowser, https: boolean): LocalBrowser | null {
  if (browser === "safari") return https ? "safari" : null;
  return browser;
}
