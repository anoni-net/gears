# CI、部署與 onion 版

從 `AGENTS.md` 拆出來的說明。內文的「見上方」、「見下方」可能指到另一份文件，照 [AGENTS.md](../AGENTS.md) 的「依工作先讀的文件」找段落的位置。

## CI

CI（`.github/workflows/ci.yml`）依瀏覽器拆開，每個瀏覽器再用 Playwright 的 `--shard` 分成幾片，十台機器同時執行：Chromium、Firefox 各兩片，WebKit、iPhone 各三片，單元測試、型別檢查、轉送服務與 onion 版放在 Chromium 的第一片。2026-11-25 以前一個瀏覽器一台，GitHub 的機器只有 4 核心，Playwright 只開 2 個 worker，測試本身要 5 到 10 分鐘，iPhone 與 WebKit 最慢。分片照測試的數量切、不照時間，逐字稿這類重的測試排在後面，所以 WebKit 與 iPhone 多切一片。#222 先試 WebKit 兩片，第二片的測試要 6 分鐘，成為整次 CI 最慢的一台（7.3 分鐘），iPhone 三片每片約 3 分鐘，之後 WebKit 改成三片。改成三片之後整次 CI 5.1 分鐘，每台 3 到 5 分鐘，最慢的是多做單元測試與 onion 版的 Chromium 第一片。單元測試另外執行一次 playwright，跟 Chromium 一起分片的話，第一片會分到全部的單元測試，兩片很不平均。每一片都通過才算通過，部署（`deploy.yml`）等的就是它。最後另有一個彙總的 job（`ci`），等每一片結束之後看結果，`main` 的分支保護把它設成必要的狀態檢查（2026-12-15 起），有一片失敗的 PR 不能合併。必要檢查只認這一個名稱，加片、減片不必改 GitHub 的設定。同一個 PR 推了新的 commit 時，前一次還在執行的 CI 會取消（`concurrency`）。main 的每一筆用 commit 分組，不取消也不排隊：同一組裡只能一個在執行、一個在等，用分支分組的話，接連合併時後面的要排隊，中間的還會被取消。GitHub Free 的 organization 同時最多 20 個 job，一次 CI 是 10 個，PR 與 main 的 CI 重疊時剛好 20 個，加片之前先算一下會不會超過。每台的上限是 30 分鐘：GitHub 機器的 apt 有時很慢，2026-11-19 安裝 ffmpeg 與瀏覽器的相依套件就花掉 10 分鐘以上，原本 15 分鐘的上限讓測試還沒執行完就被中止，部署跟著停住。2026-12-03 起鏡像站又慢下來，每秒只剩約 120 KB，WebKit 的系統套件約 150 MB 要 21 分鐘，四次 CI 有三次有一台被 30 分鐘的上限中止，要手動重跑。2026-12-04 起瀏覽器的系統套件與 ffmpeg 改由 `scripts/ci-apt.sh` 安裝：`.deb` 存進 GitHub 的快取，key 帶著瀏覽器、runner 映像的版本（`ImageVersion`）與 Playwright 的版本，完全命中時直接安裝快取裡的 `.deb`，不執行 `apt-get update`，不連鏡像站。本機的 Ubuntu 26.04 容器斷網實測，14 秒裝完 WebKit 的 378 個套件。沒有命中時（映像每週更新、Playwright 升級之後的第一次）照常連線，只替下載計時，更新套件清單加上下載共用 6 分鐘，沒下載完就中止重試，最多三次，下載到一半的檔案接著下載。重試只在新的連線比較快時有幫助，鏡像站一直很慢時，18 分鐘之後失敗，不必等到整台機器的上限。套件清單照 Playwright 自己的 `install-deps`，用假的 `sudo` 攔下它準備執行的指令，Playwright 升級時不必改。同一個映像版本的機器預裝的套件不一定相同：2026-12-04 的第二次 CI，十片有九片完全命中，WebKit 的一片在 AWS 的機器上（鏡像站是 `us-west-2.ec2`，其他片在 Azure），少了兩個 Azure 機器預裝的小套件，快取裡沒有，改走連線補上，仍在 41 秒裝完。看到「快取裡的 .deb 裝不起來」不代表快取壞了。快取的內容有問題時，把 `ci.yml` 裡 key 最後的 `v1` 加一。main 存的快取每個 PR 都讀得到，PR 自己存的只有那個 PR 讀得到。新增 Playwright 的 project 時，矩陣也要加上它的每一片。workflow 用到的 action 一律釘成 commit 的 SHA，後面用註解寫版本（2026-12-15 起，repo 的 Actions 設定打開了「要求釘 SHA」，只寫標籤的 workflow 不會執行）。升級時到該 action 的 repo 查新版本標籤對應的 SHA，兩個地方一起改。`codeql.yml` 用 CodeQL 分析程式與 workflow，只在合併進 `main` 之後與每週三執行，不放在 PR 上，免得超過同時 20 個 job 的上限，結果在 repo 的 Security 分頁。兩個 workflow 都設了 `ONNXRUNTIME_NODE_INSTALL=skip`：onnxruntime-node（Transformers.js 的相依套件）安裝時會從 nuget.org 另外下載 Linux 的 CUDA 檔案，GitHub 的機器連不上時 `npm ci` 整個失敗（2026-11-20 遇到兩次），網頁與單元測試都用不到。

寄放檔案跟真的 Send 互通的測試（`npm run test:send`）放在 Chromium 的第二片，用 Docker 起 Send 與 redis，見 [docs/tools/transfer.md](./tools/transfer.md) 的「寄放檔案」。

## 離線使用

第一次開啟之後，沒有網路也能使用。service worker 的範本在 `src/sw/sw-template.js`，建置時 `vite.config.ts` 的 `serviceWorker()` 列出 `dist/` 的檔案、算出版本（所有檔案內容的雜湊），輸出成 `/gears/sw.js`。

- 安裝時先存頁面、程式、圖示與 165 清單，約 7 MB，其中 PDF 遮蔽的 pdf.js 約 1.7 MB（壓縮後約 500 KB），條碼的 zxing-wasm 約 950 KB（壓縮後約 420 KB，暫存區的圖片都會用到，所以預先存）。人臉與文字辨識的模型與 WebAssembly、pdf.js 的 CMap 與字型、驗證內容憑證的 c2pa（`vendor/`、`models/`、`assets/ort-wasm-*`、`assets/c2pa_bg-*`）用到時才存
- 用到時才存的這些檔案放在不隨版本清掉的快取（`gears-keep`，#142）。工作台一天常部署好幾次，原本放在隨版本清掉的快取，每次換版本之後第一次找人臉或個資都要重新下載約 23 MB（換成 v6 small 的辨識之後約 28 MB）。網址不變，建置時 `vite.config.ts` 的 `serviceWorker()` 替每個檔案算內容的雜湊，寫進 `sw.js` 的 `LAZY`，service worker 存的時候在回應加上 `x-gears-hash`。讀的時候雜湊對不上就重新下載，新版本接手時刪掉內容變了或不在清單上的。存進去的內容已經解壓縮，原本的 `content-encoding` 與 `content-length` 拿掉。這份清單也算進 service worker 的版本，只換了用到時才存的檔案時一樣會換一版
- 逐字稿的 Whisper 模型存在另一個不隨版本清掉的快取（`gears-models`），換新版本時不必重新下載 80 到 250 MB。網址帶著模型的版本，清單以外的在新版本接手時刪掉。畫面上標出已下載的模型，可以刪除
- 模型檔的下載、比對 SHA-256、切段與這個快取共用 `src/core/models.ts`（#142）：`downloadVerified` 下載並比對，沒有切段的檔案超過 600 MB（`MAX_FILE`）就停下來，不等讀完，`cachedModel` 先找快取、同一個檔案同時有好幾個請求時共用一次下載、存不進去時這次照樣使用，`isCached`、`removeCached` 給畫面判斷「已下載」與刪除。逐字稿、sherpa-onnx 與裝置量測的語言模型的 Worker 都用它，量測頁只用下載與比對，快取留給 Transformers.js。分辨說話者的 `speaker-embed.ts` 只能匯入 Transformers.js 與 onnxruntime（見上方「逐字稿」），不用這裡，靠 service worker 快取
- 已下載的模型（`/gears/storage/`，畫面在 `src/ui/StoragePage.tsx`，分類在 `src/core/storage.ts`，#142）：讀 `gears-models`、`gears-keep` 與 `transformers-cache`，逐字稿的模型一個一列，其他依用途分列（分辨說話者、逐字稿的語音偵測、逐字稿的標點建議、找人臉、辨識文字、找人名與地址、比對相近圖片、執行模型的程式、pdf.js 的資料、驗證內容憑證、裝置量測的語言模型），每一列的用途下面寫模型的名稱與用在哪幾個工具（`storage.ts` 的 `modelNames`，名稱照設計原則頁的模型表 `MODEL_CATALOG`，工具照 `TOOL_MODELS`，裝置量測的語言模型依網址列出存著的那幾個，執行模型的程式這類不是模型的不寫名稱），列出大小，可以逐列刪除或全部刪除，刪除之後下次用到時再下載。工作台本身的頁面與程式（`gears-<版本>`）是離線使用要用的，不列進來。大小用快取裡每個回應的 `blob().size` 加總，快取的內容在磁碟上，不會整個讀進記憶體。不能用 Cache API 時（私密瀏覽、Tor Browser）說明每次都要重新下載。入口在桌面的使用者區，逐字稿畫面原本的「刪除模型」保留
- 這個網站的儲存空間（`src/ui/StorageQuota.tsx`，2026-11-21 起）：已下載的模型這一頁列出 `navigator.storage.estimate()` 的已用與上限、`persisted()` 的狀態，以及「申請持久儲存」的按鈕（`persist()`）。模型存在一般的快取裡，標點模型約 148 MB、個資模型約 200 MB（`PUNCT_MB`、`PII_MB`），空間不夠時瀏覽器可能自動清掉，下次要重新下載。申請之後瀏覽器比較不會自動清掉。只在讀者按下按鈕時申請，不自動申請。用量與持久儲存以整個網站（origin）計算，clearnet 版包含 anoni.net 的其他頁面與工作台本身的程式，所以比已下載的模型的合計多，畫面上寫明
- 三個 API 各自偵測：依 MDN 的相容性表，Safari 的 `persisted()` 與 `persist()` 從 15.2 就有，`estimate()` 要 17 才有（還沒在 16.4 實機確認），沒有時不顯示用量。結果分成已經是持久儲存（不放按鈕）、申請成功、瀏覽器沒有同意、等待回覆、申請出錯與瀏覽器不支援。Chrome 與 Brave 依使用情況自行決定、不會詢問，所以沒有同意不寫成讀者拒絕。Firefox 跳出詢問時請讀者在詢問裡選擇，按鈕照樣可以再按：詢問被讀者關掉時不會有回覆，停用按鈕的話只能重新整理頁面。刪除模型之後重讀用量（`STORAGE_CHANGED`）
- 寬螢幕放在左欄（見「介面上的限制」），手機放在頁面最下面，依 `useMedia(WIDE)` 只渲染一份。2026-11-21 在本機的 Playwright 實測：Chromium 與 WebKit 一按就回覆沒有同意（全新的設定檔沒有使用紀錄），Firefox 跳出詢問、沒有人回答時一直等待。瀏覽器測試（`tests/e2e/page-aside.spec.ts`）改寫 `navigator.storage` 的方法模擬每一種結果
- 只存工作台自己的檔案。讀者放進暫存區的檔案只在記憶體裡，不寫進快取，只有換版本的那一刻經過 service worker（見下一項）
- 換版本要重新載入頁面，暫存區只在記憶體裡，重新載入就沒了（`src/ui/offline.ts`）。暫存區是空的、畫面上也沒有填到一半的東西時（桌面、授權頁、還沒選檔案的工具說明，從空白開始的工具不算），不出現提示：讀者還沒在這個頁面按過或打過字，新版本裝好就直接換。已經在操作的，出現一行較輕的提示（`app.updateIdle`，不提暫存區），讀者按重新載入或分頁切到背景（`visibilitychange`）時換。換上之後一律顯示「已換上新版本」。新版本要先下載約 7 MB 才裝得好，這段時間讀者多半已經點過畫面，原本這時不出現提示、只等切到背景，桌面上永遠看不到提示，要切到從空白開始的工具或放進檔案才看得到（2026-10-22 的使用回饋）。2026-10-22 以前一律等切到背景、換上之後也不說，讀者重新整理之後看到的仍然是舊版（瀏覽器這時才下載新版本），切出去再回來才換好，不知道中間發生了什麼。暫存區有檔案時，畫面上方提示，讀者按「重新載入」才換上，避免同一個分頁混用新舊程式
- 帶著暫存區換版本：新版本接手之後，頁面把暫存區（`tray.snapshot()`，檔案的每個版本、檢查結果與選取的檔案）用 `postMessage` 交給它，service worker 只放在自己的記憶體裡，用 `waitUntil` 撐到重新載入的頁面拿走（`tray.restore()`），最多 60 秒就放掉，不寫進快取或任何儲存空間。Blob 是參照，大檔案不會多複製一份。交給的對象是重新載入之後會接手的那一個：等新版本接手完成（`activated`）再交給它，不用固定的等待時間，電腦忙的時候新版本比較晚接手，交給舊版本的話它在重新載入的途中就被換掉了。新版本被更新的一版取代，或 8 秒內沒有接手，就交給目前的版本，重新載入不會讓等著的版本接手。5 秒內沒有回應就不重新載入，提示讀者先下載需要的檔案，再按一次才清空暫存區重新載入。2026-10-17 在 Chromium、WebKit、Firefox 實測過（含 50 MB 的檔案），測試也在這三種核心與 iPhone 尺寸執行。這個流程由舊頁面的程式交出、新版本的 service worker 收下，之後的版本都要保留 `sw-template.js` 的 `hold` 與 `take`。交出時帶一個 128 位元的隨機 token，記在 `history.state`，重新載入的頁面帶同一個才拿得回來（2026-12-22 起）：service worker 以網域為界，`anoni.net` 的其他頁面也能送訊息給它，`history.state` 只有這個分頁讀得到。token 對不上時回傳空的、暫放的內容不動，每個 token 各放一份，兩個分頁同時換版本也不會互相蓋掉。`hold`、`take` 與 `skipWaiting` 另外只收網址在工作台底下的頁面。不帶 token 的是更早的頁面，`sw-template.js` 照樣相容，等那些頁面都換掉之後再拿掉
- 讀者自己重新整理（手機上常是不小心往下拉）時暫存區不會帶過去，所以暫存區有檔案時先擋：`html.has-files` 加上 `overscroll-behavior-y: none`，Android 的 Chrome、Firefox 與 iOS 16 以後的 Safari 不會觸發下拉重新整理。iOS 的 Safari 光靠 CSS 擋不住，頁面在最上面、手指往下拉時另外攔下 touchmove（兩指、往上捲、在能捲動的區塊裡捲動不攔）。重新整理或關閉分頁之前也請瀏覽器先確認（`beforeunload`，iOS 的 Safari 不支援）。讀者按重新載入換新版本時不確認（`src/app.tsx` 的 `useKeepTray`、`offline.ts` 的 `isReloading`）
- 按下「重新載入」之後按鈕改成「更新中…」，新版本沒有接手時最多等 8 秒也照樣進行，按鈕不會停在那裡。重新載入之後顯示「已換上新版本」，暫存區帶過來了、或沒能帶過來也一起說明，這些記號放在 `history.state`，不寫進 localStorage
- 轉逐字稿、自動尋找人臉、組 PDF、算雜湊值這類重新載入就會中斷的工作，進行中不出現換版本的提示，做完才出現（`src/ui/working.ts` 的 `useWorking`，新增長時間的工作時記得接上）。提示也寫明還沒套用或下載的結果會消失，例如還沒放進暫存區的逐字稿、還沒套用的遮蔽框
- 換版本的測試自己起一個靜態伺服器提供 `dist/`，瀏覽器檢查更新的請求 `page.route` 攔不到
- 比對快取時忽略 `Vary`：模組腳本的請求帶著 `Origin`，伺服器回應的 `Vary: Origin` 會讓預先存的那份對不上
- 瀏覽器只在整頁載入時檢查 `sw.js` 有沒有變，站內換頁（`navigate()`）不算。分頁切回前景時與開著的分頁每小時另外呼叫一次 `registration.update()`，停在頁面上也會發現新版本
- 部署時 `sw.js` 要設定不快取（`Cache-Control: no-cache`），瀏覽器才查得到新版本
- 瀏覽器測試預設擋掉 service worker（`playwright.config.ts`），它接手的請求 `page.route` 攔不到。離線的測試（`tests/e2e/offline.spec.ts`）自己打開，只在 Chromium 執行

## 部署

網址是 `https://anoni.net/gears/`，做法跟新聞導讀一樣：GitHub Actions 建置、推到 `build` 分支，m6 每 5 分鐘拉一次。

- `.github/workflows/deploy.yml`：main 的 CI 通過之後執行（`workflow_run`），每週一另外重建一次更新 165 清單，也可以手動觸發。產物沒變時不推
- CI 觸發的部署建置的是那一次 CI 的 commit，只有它是 main 最新的一筆時才部署（`latest` job），比較舊的略過，等最新那一筆的 CI。好幾個 PR 接連合併時，CI 完成的順序不一定照合併的順序，2026-11-21 合併四個 PR，倒數第二個的 CI 最晚完成，它的部署把最後一個的版本蓋了回去，靠手動觸發才換回最新版。手動觸發（`gh workflow run deploy.yml --ref main`）一律部署 main 最新的一筆
- `build` 分支的 `site/` 是網站，`deploy/models.txt` 是逐字稿的模型清單（`node scripts/fetch-whisper.mjs --manifest`），`deploy/nginx-headers.conf` 是 nginx 送的標頭（`vite.config.ts` 的 `nginxHeaders`，跟預覽伺服器送的同一組 CSP、cross-origin isolation、`Permissions-Policy` 與 `Referrer-Policy`），`deploy/nginx-worker-headers.conf` 是解析用的 Worker 那一份（見「文件」的 Worker 專用的 CSP），onion 版各另有一份
- Whisper small、base 與 CAM++ 不進 `build` 分支（單一檔案超過 GitHub 的 100 MB）。m6 照清單下載到 `/srv/anoni-net-gears/models/`，比對 SHA-256，nginx 的 `/gears/models/whisper/`、`/gears/models/speaker/` 讀那裡。路徑帶著模型的版本，換版本時舊的目錄不會自動刪除
- `assets/` 的檔名帶雜湊，上一版的檔案多留一輪：已經開著舊頁面的讀者，之後才載入的工具還會要舊的檔案
- 複製到 `build` 分支時 rsync 用 `--checksum` 比對內容，推送前用 `node scripts/check-site.mjs` 確認頁面、`sw.js` 與程式參照到的檔案都在。2026-10-17 曾因 rsync 只比大小與時間，頁面只換了雜湊、大小不變，建置與 checkout 又在同一秒，新的頁面沒有複製過去，`sw.js` 清單裡的檔案也已經刪掉，service worker 裝不起來
- m6：`/srv/anoni-net-gears/build` 是 `build` 分支的 clone，ubuntu 的 crontab `*/5 * * * * /home/ubuntu/gears-pull.sh`（原始檔 `tools/m6-pull.sh`，改了要再複製一次），log 在 `/home/ubuntu/gears-pull.log`。新版本上線前先把模型下載齊、把標頭換上（`/etc/nginx/snippets/gears-headers.conf` 與解析用的 Worker 的 `gears-worker-headers.conf`，`nginx -t` 通過才 reload），service worker 預先存的檔案連當時的標頭一起存，順序反過來的話，讀者的 Worker 會一直帶著舊的 CSP
- nginx 的 location 與快取標頭的範本在 `tools/nginx-gears.conf`，實際設定在 m6 的 `/etc/nginx/conf.d/anoninet.conf`，改了要手動同步。頁面與圖片帶 `no-transform`，Cloudflare 不在頁面注入 Web Analytics 與 JS Detections 的 script，也不用 Polish 重新壓縮圖片。其他檔案不能帶：帶了 `no-transform` 的回應 Cloudflare 完全不壓縮，連 nginx 送出的 gzip 也會解開，讀者取得的是原始大小（`.wasm` 用 `application/wasm` 送出，onnxruntime 的 WebAssembly 壓縮後約小四分之三）。pdf.js 的 `.mjs` 另外指定 JavaScript 的 MIME
- Cloudflare：Cache Rule「gears respect origin」讓 `/gears/` 的邊緣與瀏覽器都照 nginx 的快取標頭，頁面、manifest 與 165 清單是 `no-cache`，每次回來確認，`sw.js` 另由「docs sw.js no-cache」整個不快取。Transform Rule `onion-anoni.net` 排除 `/gears`，`onion-gears` 對 `/gears/` 送 `Onion-Location`，指到 onion 版的同一頁（見下方「onion 版與 Tor Browser」）
- Cloudflare 的 Managed Transform「Add security headers」對整個 `anoni.net` 開著，會蓋掉原站送的 `Referrer-Policy` 與 `X-Frame-Options`，換成 `same-origin` 與 `SAMEORIGIN`（2026-12-23 比對原站與 Cloudflare 之後的標頭）。`Permissions-Policy` 不受影響。Gears 的頁面用 meta 標籤維持 `no-referrer`，不能嵌進頁框靠 CSP 的 `frame-ancestors`，兩項都不受影響
- 相機與麥克風的權限以網域為單位，讀者在 Gears 允許之後，`anoni.net` 底下的其他網站也能使用。文件站的小工具用到相機與定位，不能用 `Permissions-Policy` 關掉。只關首頁、新聞導讀與遊戲擋不住同一個網域的程式，所以沒有做，要分開只能換網域
- 轉送服務：`build` 分支的 `server/relay.mjs`，m6 在容器裡執行，見上方「遠端傳送的轉送服務」
- 自己建置時（例如本機預覽）先執行 `node scripts/fetch-165.mjs` 與 `node scripts/fetch-whisper.mjs`（含遮蔽的文字辨識模型 `ppocr`，沒有的話找個資會失敗，以及逐字稿的語音偵測 `vad`，沒有的話退回音量判斷）

## onion 版與 Tor Browser

網址是 `http://gears.<onion>/`，跟社群其他 onion 服務一樣切成子網域，網站放在根目錄。`GEARS_TARGET=onion npm run build` 建置到 `dist-onion/`，建置目標寫在 `vite.config.ts` 與 `src/site.ts`：

- 頁面只連自己的網域，以及建議與回饋的送出網址（onion 的表單伺服器，見上方「建議與回饋」）。使用統計在建置時整段拿掉，頁尾寫明不記錄。社群轉檔的模型改由 onion 網站的 `/models/assets/` 提供，m6 的 nginx 指到 `assets.anoni.net` 的同一份檔案。分享卡片的圖片放在 clearnet，不放。逐字稿的 large-v3-turbo 仍然在讀者選擇之後從 Hugging Face 下載，經過 Tor 網路
- 頁尾連到 onion 的社群首頁
- `node scripts/check-site.mjs dist-onion / --onion` 檢查頁面、程式、樣式與 manifest 沒有連到 clearnet 的 anoni.net（授權說明的文字檔會寫到出處，不算）。`npm run test:onion` 建置之後在根目錄執行冒煙測試（`tests/onion/`），CI 在 Chromium 的第一片執行
- 部署：`deploy.yml` 建置兩份，onion 版推到 `build` 分支的 `onion/`，標頭是 `deploy/nginx-headers-onion.conf`，m6 的拉取腳本換到 `/etc/nginx/snippets/gears-onion-headers.conf`。nginx 的 server block 與快取的對照（`$gears_onion_cache_control`）在 `tools/nginx-gears.conf`

Tor Browser 15.0（Firefox 140 ESR）一般安全等級的實測結果：

- canvas：讀者允許之前，`getImageData` 與 `toBlob` 一律得到亂數，不會報錯。讀者點擊之後的第一次讀取，會在網址列的 canvas 圖示跳出詢問（Allow、Block），允許之後同一個分頁就正常。`src/ui/canvas-access.ts` 讀取之前先畫四個點讀回來比對，讀不到時丟出 `CanvasBlockedError`。QR code 讀取、HEIC 轉 JPEG 與預覽、遮蔽的套用與自動尋找、PDF 轉成圖片、查證的畫面比對、列印追蹤點的判斷與套用、縮成常見尺寸都接上，畫面上請讀者允許之後再按一次。不檢查的話 HEIC 與 PDF 會輸出一張雜訊圖。瀏覽器測試（`tests/e2e/canvas-blocked.spec.ts`）把 `getImageData` 換成亂數來模擬
- 沒有 service worker，不能離線使用，畫面上也不會出現可以離線使用的提示
- 沒有 cross-origin isolation，逐字稿只能用 1 個核心（實測 15 秒的華語錄音，base 模型 7.5 秒轉完）。沒有 WebGPU 與 `AudioDecoder`，MP4、M4A 整檔解碼（上限 256 MB）
- 不能用相機，QR code 讀取改選照片
- 「較安全」等級關掉 JIT，WebAssembly 照樣可以用，只是比較慢。「最安全」等級關掉 JavaScript，看得到建置時寫進 HTML 的說明（見「搜尋引擎與分享預覽」）與 `noscript` 的一行

在本機用無頭的 Tor Browser 測試：用 `TOR_PROVIDER=none` 啟動、不連 Tor，profile 的 `user.js` 讓本機網址不走代理（`network.proxy.allow_hijacking_localhost` 與 `no_proxies_on`），加上 `--marionette -remote-allow-system-access` 就能用 Marionette 操作頁面與瀏覽器本身。Tor Browser 一直是私密瀏覽、又有 first-party 隔離，允許 canvas 的權限要用分頁的 `contentPrincipal` 加（`Services.perms.addFromPrincipal(p, "canvas", ALLOW_ACTION)`），不能預先寫進 profile。Marionette 與 WebDriver BiDi 不能同時開 session，安全等級改過之後會留在 profile（NoScript 自己也存了一份），換回來要重建 profile。

## 版本號

版本號是 commit 的時間（台灣時間），寫成「年.月.日 時:分」，例如 `2026.10.17 21:44`，旁邊附上 commit（`src/core/version.ts`，有單元測試）。不必手動調整，同一個 commit 每次建置都得到同一個版本號，每週一重建 165 清單時也不會變。原本只寫到日期，開發頻繁的日子裡，換版本的提示一直顯示同一個日期，讀者分不出差別，2026-10-17 起寫到分鐘。

- `vite.config.ts` 在建置時用 `git log -1 --format=%ct` 算好，透過 `define` 寫進 `__GEARS_VERSION__`，頁面上從 `src/version.ts` 讀。本機預覽有還沒 commit 的修改時（`git status --porcelain` 不是空的），改用建置當下的時間，沒有 git 時也是。建置產物都在 `.gitignore` 裡，CI 上的工作目錄是乾淨的，版本號照樣是 commit 的時間
- 顯示在頁尾的最後一行，commit 連到 GitHub 上的那一次修改，讀者回報問題時照這裡抄
- 換上新版本之後的提示（「已換上新版本（2026.10.17 21:44）」）與查證紀錄也記下版本號

## 網址

每個工具有自己的網址，例如 `/gears/qrcode/`，簡體中文與英文在前面加上 `zh-cn/`、`en/`（`/gears/en/qrcode/`）。建置時 `vite.config.ts` 替每個語系、每個工具產生一份 HTML，`lang`、標題、描述與 `noscript` 取自該語系的字串，並列出其他語系的 `hreflang`。程式跟首頁相同，打開之後由 `src/router.ts` 判斷語系與要顯示哪個工具，HTML 裡另外寫著這一頁的說明（見下方「搜尋引擎與分享預覽」）。主機不需要轉址設定。

認不得的網址（`src/pages.ts` 的 `NOT_FOUND`）顯示「找不到這一頁」與回到桌面的按鈕（`src/ui/NotFoundPage.tsx`），不當成桌面，讀者才知道網址打錯了。建置時另外產生 `404.html`（不寫 canonical 與分享卡片，帶 `noindex`），nginx 找不到檔案時送出它，狀態碼仍是 404（`tools/nginx-gears.conf` 的 `error_page`）。原本落到 nginx 預設的英文 404 頁。

## 搜尋引擎與分享預覽

每一頁由 `vite.config.ts` 的 `localized` 產生（見上方「網址」），`seoTags` 加上：

- `canonical` 與三個語系的 `hreflang`，`x-default` 指向正體中文
- Open Graph 與 Twitter 的卡片：標題與描述跟 `meta.<id>.title`、`meta.<id>.description` 相同，圖片每個語系一張
- 首頁另外有 WebApplication 的結構化資料（`application/ld+json`，瀏覽器不執行，CSP 不必放寬）

建置時也產生 `sitemap.xml`，列出每個語系的每一頁與彼此的 `hreflang`。社群首頁的 `robots.txt`（`anoni-net/www` 的 `templates/robots.txt.j2`）指到這裡。

每一頁的程式都一樣，`lastmod` 不能用建置的 commit 日期，一天部署好幾次，每一頁的日期一直跟著變，搜尋引擎會判斷它不可信。git 的檔案日期也分不出來，一個語系的文字都在同一個 `src/i18n/<語系>.ts`。2026-11-17 起改成比對內容：`sitemap()` 把每一頁搜尋引擎讀得到的文字（標題、描述與 `staticContent` 的輸出）算成雜湊，跟上一版的 `sitemap-state.json` 比，沒變就沿用上一版的日期，變了或新出現的頁面寫建置當天。上一版由 `deploy.yml` 從 build 分支取出，路徑放在 `GEARS_SITEMAP_STATE`。沒有上一版時（本機建置、build 分支取不到）不寫 `lastmod`，只記下雜湊給下一版比對，所以改版前就存在、之後內容沒動過的頁面一直不會有 `lastmod`。`sitemap-state.json` 不進離線預存的清單。

工作台的畫面全靠 JavaScript 畫出來。2026-10-26 以前每一頁的 HTML 只有 `noscript` 的一行，Google 執行 JavaScript 之後看得到內容，Bing 與 DuckDuckGo 的處理不完整，AI 的爬蟲完全不執行 JavaScript，它們看到的 90 頁內文都一樣（#164）。現在 `localized` 另外把 `src/static-content.ts` 的 `staticContent` 寫進 `<div id="app">`：

- 桌面：網站名稱、首頁描述、三組工具（每個工具連到自己的網址，下面一行是 `desk.when.*`），以及工具以外的頁面，實驗頁除外
- 工具頁：工具名稱（`<h1>`）、說明、處理檔案的工具另有三步的使用方式、同一組的其他工具、回到桌面
- 工具以外的頁面：標題、`meta.<id>.description`、回到桌面。找不到的頁面（`404.html`）不寫

打開之後 `src/main.tsx` 清空 `#app`、換成工作台，JavaScript 載入之前與 Tor Browser 最安全的等級看得到這一份。只用字串組成，網址跟著語系與建置目標（onion 版在根目錄），單元測試在 `tests/unit/static-content.spec.ts`，瀏覽器測試在 `tests/e2e/seo.spec.ts`。

每一頁只有一個 `<h1>`：工具與工具以外的頁面是自己的標題（`.tool-title`），檔案畫面是檔名（2026-11-22 起，見「設計語言」的標題層級），頁首的網站名稱改用 `<p>`。桌面沒有自己的標題，`<h1>` 是頁首的網站名稱（`src/app.tsx` 的 `titled`）。找不到的頁面不收錄，也用網站名稱，讀者看得出還在 Gears 裡。

英文的 `meta.<id>.description` 不超過 160 個字元，搜尋結果的摘要超過就截斷，`tests/unit/static-content.spec.ts` 會檢查。

age 金鑰產生器的英文頁是 Gears 搜尋流量最多的一頁，帶進來的查詢詞卻幾乎都是 k-ID 的 AgeKey（遊戲與社群平台年齡驗證用的憑證，「age key generator」、「fake agekey」這類）：2026-10-28 到 11-24 的 Search Console 報表裡，這一頁 151 次點擊，真的在找 age 加密的查詢只有一兩次。2026-11-27 起三個語系的說明與搜尋結果的描述寫明跟 AgeKey 無關，英文的網頁標題改成 `age encryption key generator`，搜錯的讀者在搜尋結果就分得出來。這一頁的點擊與 `tool-done` 不能拿來代表 Gears 的讀者，分析時分開看。

`assets/` 底下的授權文字檔（`licenses/` 用 `?url` 匯入的那幾份）也被收錄過，nginx 對 `/gears/assets/*.txt` 送 `X-Robots-Tag: noindex`（`tools/nginx-gears.conf` 的 `$gears_robots`）。這個標頭寫在 location 裡，不放進建置產生的 `deploy/nginx-headers.conf`：那份由拉取腳本自動換上，用到 m6 上還沒定義的 map 時 `nginx -t` 會失敗。

分享卡片（`og:image`）由 `node scripts/make-og.mjs <輸出目錄>` 產生，不進 repo，上傳到 m6 的 `/srv/images-anoni-net/gears/og/`，網址填進 `src/og-images.json`。檔名帶內容雜湊，改了卡片上的文字或樣式就重新產生一次。

首頁描述（`meta.home.description`）要涵蓋三組工具，新增或改名工具時一起看一次。網頁標題用名詞片語寫出這一頁能做什麼，不必跟桌面上的工具名稱一字不差。

網頁標題（`meta.<id>.title`）先寫讀者搜尋時會用的說法，再寫工具名稱（2026-11-27 起，#255）。Search Console 的資料顯示 Gears 正體中文的工具頁都已經收錄，28 天裡卻幾乎沒有曝光，讀者搜尋的是「HEIC 轉 JPG」、「錄音轉文字」、「打碼」、「PDF 刪除頁面」這類動作與格式，問 metadata 的人打的是英文的 metadata，前 1,000 個查詢詞裡沒有「中繼資料」。所以清除中繼資料的標題寫「移除照片的拍攝位置與 metadata（中繼資料）」，HEIC 寫 JPG，網址檢查留著「網址檢查」（唯一照工具名稱對上的查詢詞）再加上「詐騙網址查詢」。工具頁的 `h1` 與桌面仍然用工具名稱。這些說法多半還沒有搜尋量，改過之後用工作區的 `gsc/report.py queries --page-contains /gears/` 比對，留下有效的、換掉沒效的。

頁面描述（`meta.<id>.description`）照同一個做法，開頭接上標題裡讀者的說法（打碼、PDF 拆頁、以圖搜圖、釣魚信），首頁與處理檔案的工具在前半段寫「檔案不用上傳」（見「介面文字」）。逐字稿與寫作習慣檢查的描述寫出可以把人名換成代稱（去識別化），接上做訪談的研究者與記者會用的說法，三個語系的介面原本都沒有這個詞。

## 測試用的檔案

照片與圖檔不進 repo，品牌圖示（`public/icons/`）與「為什麼做 Gears」的同類工具圖示（`public/peers/`，見「為什麼做 Gears」）例外。單元測試用 `tests/helpers/fixtures.ts` 組出結構完整的檔案。瀏覽器測試先用 canvas 產生一張可以解碼的圖，再塞進中繼資料。影片的測試檔見上方「影片的關鍵影格」。

HEIC 有兩種測試檔。單元測試在測試裡組出結構完整、不能解碼的檔案。能解碼的真 HEIC 由 `tests/global-setup.ts` 在瀏覽器測試開始前呼叫 `scripts/make-test-images.py`，用 pillow-heif 產生到 `tests/.generated/`（不進版控）。有 `uv` 就用 `uv run --with pillow-heif==1.8.1`，CI 用 `astral-sh/setup-uv` 安裝。產生不了時，用到真 HEIC 的測試會略過。

QR code 的測試把產生的 PNG 解碼回像素，用 `jsQR` 讀出文字，跟輸入比對，中文與 Wi-Fi、vCard、活動的特殊字元都要測。編碼寫錯的典型後果是掃得出來、內容卻錯。

QR code 讀取（`src/ui/qr-scan.ts`）要能讀翻拍螢幕的照片。白底上拍到的子像素直紋會讓 jsQR 讀不出來，所以讀不到時逐級減半再讀，縮小由程式自己平均像素：WebKit 用 canvas 縮圖時只取樣部分像素，紋路一直留著，iPhone 上讀不出來的就是這種照片。瀏覽器測試用 canvas 畫一張帶直紋的 QR code 重現。

## 第三方資料

讀者從頁尾的「授權與來源」打開授權頁（`/gears/licenses/`，`src/ui/Licenses.tsx`，頁面清單在 `src/pages.ts`）。頁面依用途分成五組，每組一個 `<h2>`、每一項一個 `<h3>`，左欄的本頁目錄照這些小標題產生（2026-11-21 起，原本十三項排成一張清單，沒有小標題）：工作台本身、模型與執行環境（逐字稿、遮蔽的自動尋找、查證的相似圖片）、讀寫檔案的程式（pdf.js、pdf-lib、libheif、zxing-wasm）、驗證簽章與憑證（OpenPGP.js、c2pa-web、pkijs）、圖示與資料（Material Design Icons、同類工具的圖示、165 反詐騙清單、密語的字詞表）。`licenses/` 底下的授權全文用 `?url` 匯入，跟著建置一起輸出（檔名帶雜湊），service worker 也會存起來，離線也能看。工作台自己的 `LICENSE` 沒有副檔名，伺服器會當成二進位檔，所以直接展開在頁面上。新增 `licenses/` 的檔案時，在 `Licenses.tsx` 的 `GROUPS` 對應的那一組加一筆，三個語系加上 `licenses.<id>` 與 `licenses.<id>.desc`，`tests/e2e/licenses.spec.ts` 會比對每份授權全文。

逐字稿畫面最下面另有收起來的「使用的模型與授權」，每個模型分三行：原始模型與授權（`source`、`license`）、誰轉成 ONNX 檔（`repo`）、從哪裡下載（`host`）。`repo` 跟原始模型是同一個時當成社群自己轉檔，連到 assets.anoni.net 那個目錄的 `README.txt`，不同時連到轉檔者的 repo。新增模型時填好這幾欄就會出現。

- 密語的字詞表來自 [asian-diceware](https://github.com/anoni-net/asian-diceware) `v0.4.0`，CC BY 4.0，畫面上標示出處
- 工具的圖示來自 [Material Design Icons](https://pictogrammers.com/library/mdi/)，Pictogrammers Free License
- 「為什麼做 Gears」的同類工具圖示取自各專案的 repo 或網站，屬於各專案或組織，只用來指出提到的是哪個專案，來源與授權見 `licenses/peer-logos.txt`
- HEIC 解碼器來自 [libheif-js](https://github.com/catdad-experiments/libheif-js) 1.23.5（libheif 與 libde265，LGPL-3.0），見 `licenses/libheif.txt`
- PDF 的解析與寫出用 [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1（MIT），見 `licenses/pdf-lib.txt`
- PDF 的遮蔽用 [pdf.js](https://github.com/mozilla/pdf.js)（pdfjs-dist 6.4.299，Apache-2.0）與它附帶的 CMap、標準字型與解碼器，見 `licenses/pdfjs.txt`
- 遮蔽的自動尋找用 [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) 模型（MIT）、PaddleOCR 的 [PP-OCR](https://github.com/PaddlePaddle/PaddleOCR) 模型（v5 mobile 的偵測與 v6 small 的辨識，Apache-2.0）與 [onnxruntime-web](https://github.com/microsoft/onnxruntime) 1.30.0（MIT），見 `licenses/redact-detect.txt`
- 逐字稿用 [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2（Apache-2.0）、Whisper small 與 base 的 ONNX 檔（onnx-community，原始模型的模型卡標示 Apache-2.0）、讀者選擇之後從 Hugging Face 下載的 large-v3-turbo（模型卡標示 MIT）、分辨說話者用的 3D-Speaker CAM++（Apache-2.0，ONNX 檔取自 sherpa-onnx）、語音偵測用的 [Silero VAD](https://github.com/snakers4/silero-vad) v6.2.3（MIT）、標點建議用的 [Horizon-Labs multilingual-punctuation-truecase-small](https://huggingface.co/Horizon-Labs/multilingual-punctuation-truecase-small)（Apache-2.0，社群重新量化，底層模型 mmBERT-small 是 MIT）、[opencc-js](https://github.com/nk2028/opencc-js) 1.4.2（MIT，字典 Apache-2.0），見 `licenses/transcribe.txt`
- 寄放檔案的加密改寫自社群的 [Send](https://github.com/anoni-net/send) `f64df62d`（MPL-2.0），只有 `src/tools/drop-off/send-crypto.ts` 一個檔案，維持 MPL-2.0，見 `licenses/send.txt`。從 Send 再搬程式過來時放進同一個檔案，不要散到其他檔案
- 查證的相似圖片用 [PDQ](https://github.com/facebook/ThreatExchange/tree/main/pdq)（meta/ThreatExchange `9f627fb1`，BSD，改寫成 TypeScript）與讀者選擇之後下載的 [DINOv2 small](https://huggingface.co/facebook/dinov2-small)（Apache-2.0，onnx-community 的 ONNX 轉檔版），見 `licenses/verify-similar.txt`
- 下載的軟體驗證用 [OpenPGP.js](https://github.com/openpgpjs/openpgpjs) 6.3.2（LGPL-3.0），內建 Tor Project 與 Tails 公開的簽章公鑰，見 `licenses/openpgp.txt`
- 查證驗證 PDF 數位簽章用 [pkijs](https://github.com/PeculiarVentures/PKI.js) 3.4.2（BSD-3-Clause）與它相依的 asn1js 等套件，內建台灣政府憑證總管理中心公開的根憑證與下屬憑證機構的憑證，見 `licenses/pkijs.txt`
- 查證驗證內容憑證用 [c2pa-web](https://github.com/contentauth/c2pa-js) 0.15.4（MIT，裡面是 [c2pa-rs](https://github.com/contentauth/c2pa-rs) 編成的 WebAssembly），內建 C2PA 的正式信任清單（CC BY 4.0）與過渡信任清單（Apache-2.0），見 `licenses/c2pa.txt`
- QR code 以外的條碼用 [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) 3.1.4（MIT），它是 [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp)（Apache-2.0）編譯成的 WebAssembly，見 `licenses/zxing.txt`
- 裝置量測的範例錄音（`public/models/bench/asr-zh.wav`）取自 Google 的 [FLEURS](https://huggingface.co/datasets/google/fleurs) 資料集（CC BY 4.0），華語測試集的三句朗讀接成一段、補上靜音、轉成 16 位元，授權頁與量測頁都寫明出處與修改
- 165 反詐騙清單見上方，部署時下載，不進版控
