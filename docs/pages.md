# 工具以外的頁面、使用統計與回饋

從 `AGENTS.md` 拆出來的說明。內文的「見上方」、「見下方」可能指到另一份文件，照 [AGENTS.md](../AGENTS.md) 的「依工作先讀的文件」找段落的位置。

## 設計原則頁

`/gears/about/`（`src/ui/AboutPage.tsx`，2026-11-21 起）寫給不熟技術的讀者，說明 Gears 的兩層設計：瀏覽器裡就能完成的工具，加上開源本機模型的加強（見上方「定位」、「原則」）。桌面的兩段定位說明只有一兩句，讀者想知道檔案會不會送出、模型是什麼與從哪裡來時沒有地方可以看，隱私說明列的是連線與紀錄，不談模型。每一段用 Gears 裡實際的工具當例子，不寫口號。

- 段落與 id：開頭一段寫兩層設計與這樣設計的原因，接著是瀏覽器裡的工作台（`browser`）、開源本機模型（`models`）、由你確認的模型結果（`confirm`）、代價與取捨（`tradeoffs`）、支援的瀏覽器與裝置（`support`）、你的瀏覽器現在的狀態（`status`）、延伸閱讀（`more`），各段底下的 h3 也有固定的 id（`browser-server`、`models-list` 這類）。桌面的「了解更多」連到 `#browser`、`#models`，左欄的本頁目錄讀這些 h2、h3。改 id 時一起改 `DeskIntro.tsx` 與測試
- 入口：桌面兩段定位說明的「了解更多」、使用者區的第一個（`USER_PAGES`，圖示 `layers-outline`）、寬螢幕的左欄、頁尾。放在使用者區最前面：它說明兩層設計，後面的已下載的模型、協助測試與裝置量測都從模型那一層延伸，桌面最下面那一行由左往右讀是先理解、再試用、再回報。不是實驗頁，搜尋引擎可以收錄，建置時寫進 HTML 的內容照其他頁面只有標題與描述
- 跟隱私說明重複的部分（存取紀錄、使用統計、表單）只寫一句並連過去，同一件事不寫兩份完整版。伺服器經手的部分照「原則」寫，限定在跟檔案有關的兩件事，存取紀錄另外寫明
- 模型表從 `src/core/model-catalog.ts` 的 `MODEL_CATALOG` 產生，數字一律讀各模型的設定，不在字串裡手寫：YuNet 是 `src/tools/redact/yunet-model.json`（2026-11-21 加上，單元測試比對 `public/models/` 的檔案大小與 SHA-256），PP-OCR 是 `ppocr-models.json` 兩個模型的大小相加（`storage.ts` 的 `OCR_MB` 也改成從這裡算），個資辨識與標點模型是 `PII_MODEL.transfer`、`PUNCT_MODEL.transfer`（跟工具畫面寫的「約 200 MB」、「約 148 MB」同一個數字），查證的 DINOv2 small 是 `DINO_MODEL.transfer`（還沒放上 assets.anoni.net，先用沒有壓縮的大小），逐字稿的模型照 `models.json` 每一個都列（只用 CPU 時的大小），語音偵測與分辨說話者是 `vad-model.json`、`speaker-model.json`。模型名稱連到 `source`，授權連到授權與來源頁的 `licenses-redact-detect`、`licenses-transcribe` 或 `licenses-verify-similar`。裝置量測的語言模型是實驗頁用的，不列，表格下面寫明。執行模型的程式有兩份，大小另外寫在表格下面（`storage.ts` 的 `RUNTIME_MB`、`TRANSFORMERS_RUNTIME_MB`）。一列有兩個模型時名稱用 `list()` 接，分隔的標點跟著語系。新增模型時在 `MODEL_CATALOG` 加一筆，三個語系加上 `about.use.<id>`（`tests/unit/i18n.spec.ts` 會檢查），逐字稿的模型自動列出，`WHISPER_NAMES` 少了名稱時型別檢查會失敗。代價與取捨那一段的下載量範圍（`catalogRange`）也從同一份算
- 手機上（寬度不到 40rem）模型表每一列排成一張小卡：名稱一行、用途一行，授權與下載量並排在最後一行，表頭只留給讀螢幕軟體（2026-11-22）。原本四欄擠在一起，名稱欄被壓到在字中間斷行，`multilingual-punctuation-truecase-small` 斷成六行。CSS 改了 `display` 之後 Safari 會拿掉表格的語意，所以 `AboutPage.tsx` 每一層明寫 `role`（`table`、`rowgroup`、`row`、`columnheader`、`rowheader`、`cell`）
- 即時檢查只在畫面上顯示，不送出、不連線：離線使用讀 `src/ui/offline.ts` 的 `ready`（由 `src/app.tsx` 傳進來，不再註冊一次 service worker），分成已經可以離線使用、還沒準備好（還在存或沒有存成功，兩者分不出來，說明都寫）、不支援（沒有 `navigator.serviceWorker`，Tor Browser 與部分私密瀏覽）。已下載的模型用 `src/core/storage.ts` 的 `scanStorage` 與 `MODEL_GROUPS`（執行模型的程式、pdf.js 與 c2pa 不算模型），名稱照已下載的模型頁的 `nameOf`，不能用 Cache API 時照那一頁的說法（`storage.unavailable`）。WebAssembly 與顯示卡用 `useDeviceSupport`，跟桌面的支援狀況同一份
- 評測的數字（個資辨識模型加上規則在文字上約八成五、截圖上約七成四，標點建議在立法院公報的口語發言上逗號 0.77、句號 0.66、問號 0.74）寫「社群的評測」，不附連結：評測放在社群的工作區，還沒有公開，公開的頁面連不過去。之後考慮把評測的摘要公開（例如放到文件站或這個 repo），再補上連結。評測的數字改了時，三個語系的 `about.confirm.why` 一起改
- 支援的瀏覽器與裝置（`support`，#185，2026-11-25 起）用讀者的說法寫上方「支援的瀏覽器」的三條線：電腦與 Android 手機、iPhone 與 iPad（iOS 16.4 以前打不開、iOS 26 與 Safari 26 以前沒有顯示卡加速、逐字稿的 MP4、M4A、MOV 要整檔解碼、各機型能升級到的 iOS）、Tor Browser。原本規劃另開一頁，跟這一頁的代價與取捨、即時檢查重複，改寫在這裡。整檔解碼的上限讀 `LARGE_FILE` 與 `MAX_SECONDS`。記憶體重新載入與鎖定模式已經寫在代價與取捨、不靠模型的做法，這裡只用一句話指過去。iPhone 機型的記憶體不寫，等 #144 收到實測再補。Chrome、Firefox 與 Android 的最低版本沒有查證過，只寫更新到最新版
- 頁面最下面的更新日期（`about.updated`）在改了文字時跟著改，模型表跟著程式更新，不必改日期
- 示意圖（`src/ui/AboutFigures.tsx`，2026-11-22 起）：開頭的兩層設計與裝置的邊界、開源的條件裡模型檔的檢查、由你確認的模型結果，三張分散在頁面裡，原本整頁都是文字。圖形是放大的 MDI 圖示、外框與箭頭，標籤是一般的文字（`about.fig.*`），三個語系各自換行，深淺色跟著 CSS 變數，圖示圈跟使用方式同一種（白底、深色線條），要強調的那一格用連結色，不用完成綠與分類色（見「設計語言」的骨架）。整句的說明放在 `figcaption`，圖裡不放 `h2`、`h3`。內容要跟文字一致：伺服器只寫跟檔案有關的兩件事（存取紀錄另外寫在圖說），SHA-256 照 `about.models.open.3` 寫比對的時機，確認流程停在「套用」。圖裡不放下載量與模型數，要放就從 `MODEL_CATALOG` 取。手機上總覽圖的兩條路線維持左右並排，疊成一排會看起來像同一條流程
- 瀏覽器測試在 `tests/e2e/about.spec.ts`：「了解更多」捲到對應段落、使用者區與頁尾、左欄、模型表跟 `MODEL_CATALOG` 逐列比對、支援的瀏覽器與裝置的三小段與整檔解碼的上限、即時檢查在沒有模型、有模型、不能用 Cache API、沒有 service worker、關掉 WebAssembly 與 `?gpu=force` 時的結果，以及英文版與簡體版沒有露出字串的鍵。可以離線使用的那一種在 `offline.spec.ts`（只有它打開 service worker），onion 版的入口在 `tests/onion/`

## 為什麼做 Gears

`/gears/why/`（`src/ui/WhyPage.tsx`，2026-11-25 起）寫給讀者的介紹：Gears 要處理的三種情況，以及 Gears 建立在哪些開源成果上。工作台的功能幾乎都不是從零寫起的，用的是其他人訂的規格、寫的程式、訓練的模型，清除中繼資料與文件轉換也參考了先做過的專案。設計原則頁回答 Gears 怎麼設計，這一頁讓讀者知道 Gears 整合了誰的成果、還有哪些工具可以用，對外介紹 Gears 時連到這裡。

- 寫成介紹，不寫成報告（2026-11-26 改版）。第一版有對照表、跟 Gears 的關係標記（參考、相近、互補）與「Gears 補上的部分」，讀起來像比較報告，讀者看不出 Gears 是靠這些專案才做得出來。改版拿掉對照表與標記，順序改成：三種情況（`situations`）、Gears 用到的開源成果（`built`，四段 h3：`built-specs`、`built-code`、`built-models`、`built-data`）、其他也在做的工具（`peers`，三組與台灣各一段 h3：`peers-handover`、`peers-taiwan` 這類）、Gears 自己做的部分（`own`）、一起參與（`join`）
- 入口：使用者區（`USER_PAGES`，排在設計原則後面，圖示 `compass-outline`）、寬螢幕的左欄、設計原則頁的延伸閱讀。不是實驗頁，搜尋引擎可以收錄
- 資料在 `src/ui/why-peers.ts`，名稱與連結三個語系相同，說明寫在字串，`tests/unit/i18n.spec.ts` 會檢查：
    - `BUILT_ON`：用到的規格、程式、模型與資料，誰做的寫在 `why.built.<id>.by`，用在哪裡寫在 `why.built.<id>`。程式照 `package.json` 的執行期相依套件，模型照 `src/core/model-catalog.ts`，新增、換掉套件或模型時一起改。個人維護的專案寫「開源社群」，不寫個人的名字
    - `PEERS`：其他也在做的工具，誰做的、形式與介紹寫在 `why.peer.<id>.*`。介紹寫它做什麼、什麼情況比 Gears 合適，不比高下
- 跟其他頁面重複的事只寫重點：工具數從 `TOOL_GROUPS` 算，每個模型的用途、授權與下載量不重寫一份，連到設計原則頁的模型表（`#models-list`），每個專案的授權連到授權與來源。改了下列 Gears 的行為時，三個語系的 `why.*` 一起看：清除中繼資料參考 mat2 的範圍、文件開啟前檢查把 PDF 畫成圖片、查證用 c2pa-rs 與讀 ProofMode、onion 版建議 OnionShare、網址檢查每週下載 165 清單、遠端傳送不保存檔案、面對面傳送不經過中繼
- 其他工具的說法只寫查得到出處的：2026-11-25 用網頁搜尋整理，每一項都對過專案自己的頁面或報導，沒有逐一安裝測試，頁面最後寫明。第一版有幾處沒有根據，發布前拿掉或改寫：PairDrop 的新版說明有比對安全碼，Whoscall 的網址資料來自數位發展部，另外有在瀏覽器裡自動遮蔽人臉的開源工具（DFACE.app），所以不寫「只有 Gears」這類說法。個人開發者寫角色（軟體藝術家、個人開發者），不寫名字
- 工具多半會變：更新、停止維護或出現新的同類工具。半年左右重新查一次，改了資料或說法時更新 `why.updated` 的日期。還沒查的寫在一起參與的最後：台灣事實查核中心與 MyGoPen 自己的工具，以及香港、中國公民團體的同類工具
- 三組不用分類色（分類色只用在桌面與工具的標題，見「Logo、圖示與配色」）
- 其他也在做的工具，名稱前面放該專案的圖示（2026-11-25 起）。Gears 用到的開源成果只列名稱：那一段多是函式庫與規格，很多沒有官方的圖示。圖示是 `public/peers/<id>.png`，`why-peers.ts` 的 `PeerName.logo` 指定，`src/ui/WhyPage.tsx` 的 `Logo` 畫出來
    - 從各專案自己的 repo（鎖定 commit）或網站下載，由 `node scripts/make-peer-logos.mjs` 用瀏覽器畫成 64 × 64 的 PNG，進版控，清單在 `scripts/peer-logos.json`。SVG 也畫成 PNG：第三方的 SVG 從自己的網域送出，直接打開時裡面的程式會執行。只有橫式「圖示加文字」的 logo 時用 `crop` 裁出圖示（Auto Archiver、Cofacts、g0v）
    - 只從自己的網域載入（CSP 的 `img-src` 只有 `'self'`），不連到各專案的網站，讀者的 IP 不會交給第三方。一共不到 100 KB，跟其他頁面資源一起預先存下，離線也看得到
    - 圖示放在固定的白底小方塊上，深色模式也看得到深色的 logo。名稱就在旁邊，`alt` 留空
    - 找不到官方圖示的（目前只有麥騙）放中性的圖示佔位（`.why-logo.none`），不自己畫一個。2026-11-25 一度以為 mat2 與 DFACE.app 沒有 logo，看了完整的檔案清單才找到，判斷之前列出 repo 全部的圖檔
    - 來源、授權與商標的說明在 `licenses/peer-logos.txt`（授權頁「圖示與資料」的同類工具的圖示）：每個檔案的來源與來源 repo 的授權，MIT 的版權聲明與 Apache-2.0、GPL-3.0、AGPL-3.0、LGPL-3.0 的全文。圖示是獨立的檔案，跟 Gears 的程式分開散布，照「模型的授權」對 copyleft 的做法。Wormhole 與 Whoscall 取自網站，沒有標示授權。也寫明只用來指出是哪個專案、不代表對方認可，對方不希望出現時寫信來就拿掉
    - 新增其他也在做的工具時：在 `scripts/peer-logos.json` 加一筆、執行一次 `make-peer-logos.mjs`，`why-peers.ts` 填上 `logo`，`licenses/peer-logos.txt` 加上來源與授權。`tests/unit/why-logos.spec.ts` 比對四邊列的是同一批、每個都是 64 × 64 且不超過 16 KB，`tests/e2e/why.spec.ts` 確認每個圖示在正式建置的 CSP 底下載得到
- 瀏覽器測試在 `tests/e2e/why.spec.ts`：從使用者區打開、工具數、用到的開源成果與其他也在做的工具每一項都列出來、外部連結開新分頁、連到設計原則的模型表，以及三個語系沒有露出字串的鍵。無障礙在 `a11y.spec.ts`

## 協助測試

`/gears/testing/`（`src/ui/TestingPage.tsx`，2026-11-20 起）列出社群需要讀者用自己的裝置幫忙的測試。模型要在讀者手上的手機與電腦都能用，iPhone 線的參數只能靠真機的數字（見「支援的瀏覽器」），社群自己只有幾台裝置。原本只有裝置量測頁，讀者打開之後不知道社群想要哪些機型、要按哪幾個按鈕、送出前要補什麼，量測頁上線一個月只收到 2 筆，都是 Mac。

- 每一項測試是 `REQUESTS` 的一筆：為什麼需要、需要的裝置、測試的步驟、要打開的頁面與 anoni-net/gears 上整理結果的 issue。字串是 `testing.<id>.*`，項目與步驟的數量寫在 `REQUESTS`，瀏覽器測試（`tests/e2e/testing.spec.ts`）確認沒有露出字串的鍵
- 步驟照畫面上的按鈕名稱寫（`bench.ocr.start`、`bench.send.button` 這類），改了按鈕的字串時一起改
- 測試結束就把那一筆與字串拿掉，頁面最下面的更新日期（`testing.updated`）跟著改。頁面一律留著「使用時遇到的問題」，連到建議與回饋，請讀者不要附上真實的照片或文件
- 第一項是手機上的模型量測（#144）：個資辨識（#187 上線前要知道手機能不能載入）與文字辨識，機型照 #144 的記憶體分級。Safari 的 `userAgent` 不一定帶著真實的 iOS 版本，所以請讀者在備註寫機型與系統版本
- 第二項是逐字稿的語音偵測（#196，2026-11-21 起）：Silero VAD 上線時只在 Playwright 的模擬環境執行過，要知道真的 Safari、Android 與電腦的瀏覽器能不能載入、約 1 分鐘的錄音模型下載之後要幾秒，以及有背景音樂時有沒有漏句。逐字稿沒有量測頁，請讀者用自己的聲音錄音、用碼錶計時，從建議與回饋回報，不附錄音檔，這一項不會自動送出任何資料。步驟裡的按鈕名稱是 `transcribe.start`、`tool.transcribe.again`、`transcribe.model.base`，說明的開頭是 `transcribe.vad.fallback`
- 第三項是逐字稿的標點建議（#199，2026-11-21 起）：手機上按下「建議標點」時的確認說明連到這一頁（「先幫忙量測」）。要知道手機與平板能不能執行完（電腦上的記憶體峰值約 1.4 GB）、模型下載之後要幾秒，以及自然說話的錄音上標點放得準不準（評測用的是朗讀與立法院公報）。請讀者用自己的華語錄音、用碼錶計時，從建議與回饋回報，只貼放錯或漏掉的幾句、不附錄音檔，這一項不會自動送出任何資料。步驟裡的按鈕名稱是 `transcribe.punct.button`、`redact.model.phoneGo`、`transcribe.punct.loading`。收到手機的結果之後，再決定拿掉手機上的確認步驟或依機型調整
- 第四項是查證的相似圖片（#129，2026-11-22 起）：手機上按下「也比對裁切、加字之後的版本」時的確認說明連到這一頁。要知道手機與平板能不能執行完（電腦上的記憶體尖峰約 750 MB）、一批照片要幾秒，以及讀者自己裁切、加字的版本有沒有分對。請讀者用自己拍的照片，從建議與回饋回報，不附照片，這一項不會自動送出任何資料。步驟裡的按鈕名稱是 `verify.similar.model.button`、`common.phoneGo`、`verify.similar.model.loading`
- 第五項是照著畫面操作看看（#249，2026-11-26 起）：介面文字逐句改成白話之後（見「介面文字」），請不熟技術、第一次打開 Gears 的人用範例檔案試清除中繼資料，再挑遮蔽、加密、網址檢查其中一兩個，從建議與回饋寫下停下來的地方。按鈕打開範例頁，不必下載模型。步驟裡的按鈕名稱是 `samples.open`（帶入 `tool.strip-metadata`）、`intro.howto`、`tool.redact`、`tool.encrypt`、`tool.url-check`，這一項不會自動送出任何資料
- 入口在桌面的使用者區（`USER_PAGES`，圖示 `cellphone-check`），設計原則頁的代價與取捨也連過來。不是實驗頁，搜尋引擎可以收錄，對外徵求測試時連到這一頁，不直接連裝置量測

## 使用統計

讀者打開哪些工具、有沒有處理完、在哪裡失敗，送到社群自架的 Umami（`aa.anoni.net`，網站 `anoni-net-gears`），程式在 `src/ui/analytics.ts`。不載入 Umami 的 script，由這裡直接送到 `/api/send`，CSP 只開這個網址，網站 id 與網址寫在 `src/ui/analytics-endpoint.ts`（`vite.config.ts` 也讀它）。 <!-- docs-style-lint: disable-line -->

| 事件 | 欄位 | 記在哪裡 |
|---|---|---|
| 頁面瀏覽 | 路徑。第一次另外帶 referrer 的網域與網址裡的 `utm_source`、`utm_medium`、`utm_campaign`、`utm_content`（每個連同名稱最多 64 個字元，`campaignQuery`），其餘查詢字串與 `#` 不送 | `src/app.tsx`，換工具或語系時 |
| `task` | `task`：桌面任務的 id | `src/app.tsx` 的 `onTask` |
| `file-add` | `kind`：image、document、pdf、media、archive、email、other | 暫存區的 `added`（`src/state.ts`），只算讀者加入的檔案 |
| `tool-done` | `tool`：工具 id | 暫存區產生新版本時，從空白開始的工具在結果第一次出現時（`useDoneOnce`），逐字稿在轉完時 |
| `tool-fail` | `tool`：工具 id 或 `tray`（加入時就讀不了），`reason`：unsupported、broken、too-large、encrypted、not-found、network、stalled、canvas-blocked（瀏覽器不讓讀取 canvas）、wasm-unavailable（瀏覽器關掉了 WebAssembly）、other | 暫存區的 `failed` 與各編輯畫面失敗的地方 |
| `save` | `how`：download、share、zip | 下載連結、`saveBlob`、系統分享、批次的壓縮檔 |
| `transcribe` | `model`、`device`（cpu、gpu）、`fallback`（顯示卡失敗退回 CPU 時是 1） | 逐字稿轉完時 |
| `qr-make` | `format`：產生器的格式（`QR_MODES`） | QR code 放進暫存區或下載時 |
| `qr-read` | `format`：讀到的格式（`QR_KINDS`） | QR code 讀取讀到時，暫存區的圖片自動讀出的不算 |

- 每個事件只能帶上表的欄位，值也要在 `EVENTS` 的清單裡，對不上整筆不送（`scrub`）。新增事件或欄位時改 `EVENTS`，`tests/unit/analytics.spec.ts` 會檢查工具、任務與模型的清單跟程式一致
- 不送檔名、檔案大小、檔案內容、讀者輸入的文字、網址檢查的網址、信件的寄件人與網域、雜湊值、查證的結果。螢幕尺寸取到百位數
- 範例檔在暫存區時，以及讀者從練習頁按下「打開…」或「改用範例…」之後，`file-add`、`tool-done`、`tool-fail`、`save` 都不記（`src/state.ts` 的 `setSampleGate`，條件是 `src/ui/practice-state.ts` 的 `statsPaused`）。頁面瀏覽照樣記，見「範例」與「練習」
- 只在 `anoni.net` 上送，本機預覽與測試都不送。瀏覽器開了 Do Not Track 或 Global Privacy Control 不送，頁尾只說明不記錄，不提 Umami 也不顯示開關。頁尾用一句話說明只記錄使用次數、存放在社群自架的 Umami（不寫主機名），讀者可以選「不要記錄」，選擇存在這個瀏覽器的 localStorage（`gears-analytics-off`）
- `tests/e2e/analytics.spec.ts` 在 Chromium 把 `anoni.net` 指到預覽伺服器（`vite.config.ts` 的 `preview.allowedHosts`），攔下送到 Umami 的請求，確認內容與頁尾的開關。其他測試都在 localhost，`tests/e2e/guard.ts` 擋下任何對外連線
- 看數字用工作區的 `python3 umami/report.py --website gears events --funnel task file-add tool-done save`

## 隱私說明

`/gears/privacy/`（`src/ui/PrivacyPage.tsx`，頁尾的「隱私說明」）一頁列出 Gears 會連到哪裡、經過的服務與社群的伺服器可得知與保存什麼，以及留在讀者裝置上的資料。2026-11-26 起跟隱私有關的做法集中寫在這一頁（遠端傳送的細節在它的伺服器說明頁），工具畫面只寫操作，需要提到時放 `src/ui/PrivacyLink.tsx` 的連結（見下方「介面文字」）。

- 照實寫，包括還沒做到的部分。2026-10-24 確認 m6 的 nginx 在 anoni.net（Gears 的頁面與從自己網域下載的模型）、form.anoni.net、aa.anoni.net、assets.anoni.net 都記存取紀錄，含 IP（clearnet 的頁面另外記由 IP 推算的國家與城市），每天輪替、保留 52 份，決定維持現狀、照實寫。轉送服務的兩個 location 不記。onion 版沒有讀者的 IP，但一樣記時間、網址與瀏覽器 <!-- docs-style-lint: disable-line -->
- 建議與回饋（`feedback.privacy`）與裝置量測的送出（`bench.send.privacy`）原本寫「不記錄你的 IP 位址」。表單伺服器本身確實不存 IP，但前面的 nginx 有記，2026-10-24 改成兩者分開寫，2026-11-26 起這部分只寫在隱私說明的表單那一段（`privacy.forms.*`）
- 從工具畫面拿掉的說明要在這一頁找得到：模型檔比對 SHA-256（`privacy.models.4`）、Hugging Face 可得知的資訊（`privacy.models.2`）、輸入的文字與範例文字不送出（`privacy.local.2`）、裝置量測的結果不記錄是誰提供的（`privacy.forms.3`）。再從畫面拿掉一句說明時，先確認這一頁或伺服器說明頁有對應的內容
- 改了下面任何一項，三個語系的 `privacy.*` 跟著改，並更新 `privacy.updated` 的日期：CSP 的 `connect-src`（`vite.config.ts`）、使用統計送出的欄位（`src/ui/analytics.ts`）、表單送出的欄位、模型的下載來源（`host`）、m6 的存取紀錄或保存期限、localStorage 或 Cache API 的用法
- 每一節的項目數寫在 `PrivacyPage.tsx` 的 `SECTIONS`，瀏覽器測試（`tests/e2e/privacy.spec.ts`）確認畫面上沒有露出字串的鍵

## 建議與回饋

讀者在「建議與回饋」許願新功能、回報問題，或寫下哪裡不好用（`/gears/feedback/`，畫面在 `src/ui/FeedbackPage.tsx`，送出在 `src/feedback.ts`）。原本叫「許願區」，回報問題放在許願底下不自然，2026-10-18 改名，許願新功能改寫在說明裡。入口有兩個：桌面最下面一行的「使用者區」，以及頁尾的「建議與回饋」。頁尾的連結是社群首頁、設計原則、建議與回饋、授權與來源，隱私說明接在使用統計的說明後面。2026-11-21 加上設計原則之後，手機上這一行變成兩行，`footer-item` 讓「· 連結」整組換行。使用者區放跟 Gears 本身有關、不是工具的頁面（`src/ui/tool-meta.ts` 的 `USER_PAGES`），目前是設計原則、為什麼做 Gears、範例、練習、建議與回饋、協助測試、已下載的模型與裝置量測，之後的設定也放這裡。2026-10-19 起桌面改成清單，使用者區從一組卡片縮成一行連結，畫面上不寫「使用者區」這個標題，只留給讀螢幕軟體（`aria-label`）。2026-11-21 起，寬螢幕上工具以外的頁面在左欄也列出使用者區（見「介面上的限制」）。

- 表單由 Gears 自己畫，送到社群自架的 Formbricks（`form.anoni.net`），用它給網頁用的公開 API（`/api/v1/client/<環境>/responses`），不需要金鑰。不嵌入 Formbricks 的頁面：整個網站送了 `Cross-Origin-Embedder-Policy: require-corp`，別的網站的頁面嵌不進來，讀者也不必認識另一個服務。畫面上不提 Formbricks
- CSP 的 `connect-src` 只開送出的那一個路徑（`FEEDBACK_ENDPOINT_CLEARNET`，meta 標籤與標頭都有）。onion 版送到 `form.<onion>` 的同一個路徑（`FEEDBACK_ENDPOINT_ONION`），兩個網址分成兩個常數，建置時沒用到的會被拿掉，onion 版的產物裡沒有 clearnet 的網址
- 送出前畫面寫明送到哪裡、一併送出哪些資訊（`feedback.privacy`），伺服器記下什麼與保存多久連到隱私說明。請求不帶 cookie 與 Referer
- 裝置量測的結果也送到同一個網址，送出的內容與問卷見上方「裝置量測（實驗頁）」
- 一併送出的是讀者從哪個工具過來（`tool`，桌面是 `home`，在 `src/app.tsx` 記下）、介面的語系（`locale`）與版本（`version`），對應問卷的三個 hidden fields
- Formbricks 每個語系一份問卷，id 寫在 `FEEDBACK_SURVEYS`。題目 id 與選項照社群工作區的 `formbricks/gears_survey.py`，選擇題存的是選項的文字，`feedback.kind.*` 與 `feedback.frequency.*` 的字串要跟那份檔案一字不差，改字時兩邊一起改
- 問卷是草稿或已關閉時伺服器回 403，畫面說明建議與回饋暫時沒有開放。送不出去時填好的內容留著，讀者可以再按一次
- 收到的需求在社群的工作區整理（`formbricks/`），決定要做的改寫成這個 repo 的 issue，掛 `request` 標籤，不公開讀者寫的原文與聯絡方式。送出之後的畫面連到 `request` 標籤的 issue 列表
- 瀏覽器測試（`tests/e2e/feedback.spec.ts`）攔下送出的請求，確認內容、成功與 403 的畫面，以及暫存區的檔案留著

## 範例

手邊沒有檔案時試用，對外展示時也用得到（`/gears/samples/`，畫面在 `src/ui/SamplesPage.tsx`）。入口在桌面的使用者區，有範例的工具在工具畫面放一行「沒有檔案？用範例試試」（`SampleLink`，`SAMPLE_TOOLS`），打開範例頁時那個工具的範例排在最前面，不捲動頁面。

| 工具 | 範例 | 工具找得到的東西 |
|---|---|---|
| 清除中繼資料 | 帶拍攝位置的手機照片 | 台北 101 附近的 GPS、手機型號、拍攝時間與時區 |
| 遮蔽 | 手機「關於本機」的截圖 | 名稱、電話號碼、序號與 IMEI，手動框選或自動找電話 |
| 文件開啟前檢查 | 打開時會連線的 Word | 遠端範本、外部圖片、INCLUDEPICTURE 的追蹤圖片 |
| 信件檢查 | 冒充銀行的釣魚信 | SPF 與 DMARC 沒有通過、顯示名稱裡的另一個信箱、回覆地址換成別的網域、連結文字跟網址不同、HTML 附件 |
| 查證 | 改過金額的報價單 | 增量更新留下的舊版本，可以比對兩版的差異 |
| QR code 與條碼讀取 | 22 張 QR code 與條碼 | 見上方「QR code 的內容格式」 |

- 內容都是假的：人名與帳號是虛構的，網域用 `example.*`，IP 用保留給文件的位址，照片的位置用公開的地標。頁面開頭寫明
- 檔案按下按鈕時才在瀏覽器裡產生，不放進 repo（`src/ui/samples.ts`，位元組由 `src/tools/samples/files.ts` 寫出，pdf-lib 用到時才載入）。照片用 canvas 畫一張圖再插進 EXIF（`src/tools/samples/exif.ts`，測試的 `tests/helpers/fixtures.ts` 也用它），Tor Browser 沒有允許讀取 canvas 時畫出來的是雜訊，照樣帶著 EXIF。「關於本機」的截圖也用 canvas 畫成 PNG（`aboutPhonePng`，2026-12-03 起，練習頁的第二項也用它），標籤與名稱跟著介面的語系（`samples.screenshot.screen.*`），電話、序號與 IMEI 各語系相同
- 範例檔放進暫存區時標成 `sample`（`TrayFile.sample`），檔案畫面標出「範例檔案」。暫存區有範例時，`file-add`、`tool-done`、`tool-fail`、`save` 都不記（`src/ui/analytics.ts` 的 `setSampleGate`），同時有讀者自己的檔案時也一起不記，判斷不了是哪一個檔案的。這是維護者要知道的事，畫面上不寫。範例頁的頁面瀏覽照樣記
- 打開的方式依工具不同（`src/app.tsx` 的 `openSample`）：處理檔案的工具先換到它的網址再加入檔案，編輯畫面直接打開。查證讀整個暫存區，加入之後換到查證。信件檢查用預設值 `tray:<檔案 id>`。第二個參數可以換成別的工具，練習頁的第三項用範例照片打開加密
- 瀏覽器測試（`tests/e2e/samples.spec.ts`）逐一打開每份範例，確認工具找到上表的東西
- 新增範例：在 `FILE_SAMPLES` 加一筆、`files.ts` 寫產生的程式，三個語系加上 `samples.<id>.title` 與 `samples.<id>.desc`，`samples.spec.ts` 加一個測試

## 練習

`/gears/practice/`（`src/ui/PracticePage.tsx`，#259，2026-12-03 起）把幾個工具串成三項練習，工作坊照著帶，課後也能自己重做。工具頁各自有三步的使用方式，範例頁有假的檔案，原本沒有一頁讓第一次使用的人從頭做到尾，講師要自己準備講義。

| 練習 | 工具 | 預估時間 | 改用的範例 |
|---|---|---|---|
| 清除照片資訊：拍一張眼前的桌面，看照片記了什麼，清除之後再看一次 | 清除中繼資料 | 約 8 分鐘 | 帶拍攝位置的手機照片 |
| 遮住截圖上的個資：截一張手機的「關於本機」，遮住名字、電話、序號與 IMEI 再下載 | 遮蔽 | 約 8 分鐘 | 「關於本機」的截圖 |
| 加密之後交給旁邊的人（選做）：用密語加密照片，用面對面傳送交給旁邊的人解密 | 加密、面對面傳送、解密 | 約 10 分鐘 | 帶拍攝位置的手機照片，用加密打開 |

- 清單在 `src/ui/practice-tasks.ts` 的 `TASKS`，字串是 `practice.<id>.*`（`tests/unit/i18n.spec.ts` 會檢查）。步驟照畫面上的按鈕名稱寫，`tests/e2e/practice.spec.ts` 逐一確認按鈕在工具畫面上找得到，改了按鈕的字串時一起改
- 一小時的工作坊約排得下前兩項。前兩項不必下載模型，沒有網路也能完成。第三項要兩台裝置在同一個網路上配對、開相機權限，時間不夠時容易受阻，列為選做。步驟寫明在「要送出的檔案」只勾加密過的照片，暫存區裡遮好的截圖不會一起送出去
- 請讀者當場拍照片、截圖，不用相簿裡的舊照片或對話截圖，練習時旁邊的人或投影都看得到螢幕，頁面開頭用「留意」的提示框寫明。剛拍的照片帶著真的 EXIF，裡面沒有私人內容。相機的定位關著，或手機在網頁上選照片時已經拿掉位置，都找不到拍攝位置，第一項的說明寫成好消息，不讓讀者以為操作錯了。iPhone 的 Safari 選照片時會不會拿掉 GPS 還沒實機確認，說明寫成兩種情況都成立
- 每一項的實心按鈕是「打開…」，只換到工具頁（`navigate()`），不打開選檔案的視窗，也不記 `task` 事件。旁邊是「改用範例…」（`openSample` 的第二個參數指定工具），給沒有手機或不想用自己裝置的人
- 進度與練習中的記號在 `src/ui/practice-state.ts`：按「打開…」會換到工具頁，練習頁的元件跟著卸載，所以放在模組裡，同步一份到 sessionStorage（`gears-practice`）。換版本時頁面會重新載入、暫存區會帶過去，只放在記憶體的話記號會不見，之後處理、下載練習用的檔案又會被記進使用統計。不用 localStorage：裝置上留著一份完成紀錄，裝置被檢查時本身就需要解釋。隱私說明的「留在你裝置上的資料」寫明這一項（`privacy.device.4`）
- 使用統計：從練習頁按下「打開…」或「改用範例…」之後，到關掉分頁都不記 `file-add`、`tool-done`、`tool-fail`、`save`（`statsPaused`），練習用的是讀者自己的照片，檔案沒有標成範例。頁面瀏覽照樣記。第三項的接收端用相機掃 QR code 打開面對面傳送，沒經過練習頁的話照樣會記，量很小，不另外處理。任務名稱用中性的說法，不寫成技能或關卡
- 紙本的勾選卡：想留下完成感的話印出來在紙上打勾，裝置上不必留紀錄。卡片畫在 `<body>` 底下自己的容器（`.practice-card`），螢幕上不顯示，`@media print` 時只印它，頁首、暫存區、左欄與頁尾都不印。卡片只有練習的名稱、預估時間、步驟與空白的方框，不印網址，onion 版也一樣。瀏覽器測試用 `emulateMedia({ media: "print" })` 確認
- 頁面跟其他頁一起由 service worker 存進裝置，第一次打開之後沒有網路也看得到
- 還沒做的（#259）：iPhone 選照片時 GPS 會不會被拿掉（Safari 的照片選擇視窗與「檔案」兩條路）、iPhone 與中低階 Android 的實機測試、斷網的狀態、沒有對外連線的手機熱點上的面對面傳送，以及文件站〈工作坊現場要發東西給大家〉的連結。協助測試的「照著畫面操作看看」（#249）之後可以改成請讀者走一次練習頁
