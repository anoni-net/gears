// 本機的語言模型（src/ui/LocalLlmBench.tsx）連到 127.0.0.1 時，各瀏覽器擋下的方式不同，畫面依這裡的
// 判斷寫出讀者要做的事。2026-12-18 在正式站（https://anoni.net）實測：
// - Safari：把 HTTPS 頁面連到 http://127.0.0.1 當成混合內容擋下，不會詢問、也沒有設定可以改
//   （WebKit bug 171934）。iPhone、iPad 上的瀏覽器都是 WebKit，同樣擋下
// - Chrome 142 起與 Brave（1.100，Chromium 158）：Chromium 的「區域網路」權限，還沒決定時連線會一直等
//   讀者回答網址列的詢問，選了封鎖之後要到網站設定改。Brave 舊版另有自己的「Localhost 存取」，1.100 的
//   網站設定裡已經沒有這一項，只打開它也連不上

export type LocalBrowser = "safari" | "chromium" | "other";

export function localBrowser(userAgent: string): LocalBrowser {
  // Chromium 的 UA 也有 AppleWebKit，靠 Chrome/、Chromium/、Edg/ 分開。iOS 的 Chrome（CriOS）與 Firefox（FxiOS）是 WebKit
  if (/AppleWebKit\//.test(userAgent) && !/(Chrome|Chromium|Edg)\//.test(userAgent)) return "safari";
  if (/(Chrome|Chromium)\//.test(userAgent)) return "chromium";
  return "other";
}

// 開始之前就寫出的提示。Safari 只在 HTTPS 頁面上擋下（本機預覽的 http://localhost 連得到），
// 其他瀏覽器的提示一律顯示
export function browserHint(browser: LocalBrowser, https: boolean): LocalBrowser | null {
  if (browser === "safari") return https ? "safari" : null;
  return browser;
}
