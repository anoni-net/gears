// 工具以外的頁面，跟工具一樣有自己的網址（/gears/licenses/），建置時 vite.config.ts 替每個語系
// 產生一份 HTML，打開之後由 src/router.ts 判斷。licenses 是授權與來源（src/ui/Licenses.tsx），
// feedback 是建議與回饋（src/ui/FeedbackPage.tsx），samples 是範例（src/ui/SamplesPage.tsx），
// remote-server 是遠端傳送的伺服器說明（src/ui/RemoteServerPage.tsx），storage 是已下載的模型
// （src/ui/StoragePage.tsx），privacy 是隱私說明（src/ui/PrivacyPage.tsx），testing 是協助測試（src/ui/TestingPage.tsx），practice 是練習（src/ui/PracticePage.tsx），
// about 是設計原則（src/ui/AboutPage.tsx），why 是為什麼做 Gears（src/ui/WhyPage.tsx，Gears 要處理的情況與同類工具）。about 放在最前面，桌面寫進 HTML 的頁面清單（src/static-content.ts）照這個順序
export const pageIds = ["about", "why", "licenses", "bench", "feedback", "samples", "practice", "remote-server", "storage", "privacy", "testing"];

// 網址打錯時的頁面（src/router.ts 的 parseRoute 認不得的網址）。沒有自己的網址，建置時另外產生
// 404.html，nginx 找不到檔案時送出它（tools/nginx-gears.conf），打開之後畫面說明找不到這一頁
export const NOT_FOUND = "not-found";

// 實驗頁：不進 sitemap，也請搜尋引擎不要收錄。bench 是裝置量測（src/ui/BenchPage.tsx），入口在桌面的使用者區
export const labIds = ["bench"];
