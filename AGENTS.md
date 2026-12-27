# AGENTS.md

給參與開發的人與 AI 工具的說明。anoni.net Gears 檔案工作台是匿名網路社群 anoni.net 的產品，產品名稱是 Gears，每個語系都一樣，網頁標題與主畫面圖示寫成「Gears 檔案工作台」（简体「Gears 文件工作台」），英文版就叫 Gears。頁首的名稱寫「檔案工作台」（英文版 File Workbench，`app.title`），右上角的小標記寫 Gears（`app.badge`）。2026-10-16 從「隱私工作台」改名，三組工具裡只有「交出去之前」在保護隱私，查證檔案的記者看到「隱私」容易以為跟自己無關。「隱私」原本改寫在桌面最上面的標語，那句跟三組工具的說明、頁尾都重複，2026-10-17 拿掉，在瀏覽器裡處理改寫在暫存區的說明（`tray.hint`），讀者選檔案時就看得到。2026-11-20 起桌面最上方另有兩段定位說明，這一句改寫在那裡，2026-11-26 起暫存區不再重複（見下方「桌面」與「介面文字」）。網址是 `anoni.net/gears/`，在瀏覽器裡處理讀者要交出去的檔案，也替收到檔案的人整理可以查證的線索。文件站的小工具區（`anoni-net/docs` 的 `utils/`）是另一套，兩邊各自開發，不共用程式。

## 依工作先讀的文件

這一份只放每次都用得到的內容，各工具與各主題的說明在 `docs/`。動到下表左欄的範圍之前，先讀完對應的那一份。一次改到好幾個範圍時，每一份都要讀。

| 動到 | 先讀 | 裡面的段落 |
|---|---|---|
| `src/ui/`、`src/styles.css`、`src/i18n/`、`src/app.tsx`、`src/router.ts`，以及新增工具、改版面或改任何一句介面文字 | [docs/ui.md](./docs/ui.md) | 桌面、桌面的圖示標籤、檔案畫面的工具列表、處理完之後的接下來、介面上的限制、設計語言、視窗式外殼（試做）、無障礙、Logo、圖示與配色、介面文字 |
| 設計原則、為什麼做 Gears、協助測試、隱私說明、範例、練習這些頁面，使用統計、建議與回饋的表單 | [docs/pages.md](./docs/pages.md) | 設計原則頁、為什麼做 Gears、協助測試、使用統計、隱私說明、建議與回饋、範例、練習 |
| `.github/workflows/`、`scripts/`、`tools/`、`vite.config.ts`、`src/sw/`、`tests/onion/`、`licenses/`、升級或新增套件、測試用的檔案 | [docs/ops.md](./docs/ops.md) | CI、離線使用、部署、onion 版與 Tor Browser、版本號、網址、搜尋引擎與分享預覽、測試用的檔案、第三方資料 |
| `src/tools/redact/`、自動尋找（人臉、文字、個資）、畫面內容的檢查、從截圖讀網址 | [docs/tools/redact.md](./docs/tools/redact.md) | 遮蔽時保留拍攝資訊、遮蔽的自動尋找、檢查畫面內容、從截圖讀出網址、PDF 的遮蔽 |
| `src/tools/` 的 `strip-metadata/`、`blend/`、`print-dots/`、`pdf-pages/`、`video-frames/`、`doc-check/`，`src/core/` 的格式解析、HEIC、縮圖、列印追蹤點、PDF 頁面選取、關鍵影格、開啟前檢查 | [docs/tools/files.md](./docs/tools/files.md) | 清除中繼資料支援的格式、其他欄位的內容、文件、音訊與影片、壓縮檔與其他格式、HEIC、縮成常見尺寸、列印文件的追蹤點、選擇 PDF 的頁面、影片的關鍵影格、文件開啟前檢查 |
| `src/tools/` 的 `verify/`、`email/`、`software-verify/`：查證（相近的圖片、來源標示、PDF 簽章、內容憑證、ProofMode）、信件檢查、下載的軟體驗證 | [docs/tools/verify.md](./docs/tools/verify.md) | 查證、信件檢查與信件的查證、下載的軟體驗證 |
| `src/tools/nearby/`、`src/tools/remote/`、`src/tools/drop-off/`、`tests/send/`、`server/`、`tools/coturn/`、`tools/relay-compose.yml` | [docs/tools/transfer.md](./docs/tools/transfer.md) | 面對面傳送、遠端傳送的轉送服務、寄放檔案 |
| `src/tools/` 的 `qrcode/`、`qr-read/`、`url-check/` | [docs/tools/qr.md](./docs/tools/qr.md) | QR code 的內容格式、165 反詐騙清單 |
| `src/tools/transcribe/`、語音模型、標點建議 | [docs/tools/transcribe.md](./docs/tools/transcribe.md) | 逐字稿 |
| `src/tools/writing-style/` | [docs/tools/writing-check.md](./docs/tools/writing-check.md) | 寫作習慣檢查 |
| `src/tools/` 的 `bench/`、`llm-bench/`、`local-llm/`，裝置量測頁與量測用的模型 | [docs/tools/bench.md](./docs/tools/bench.md) | 裝置量測（實驗頁） |

- 程式的註解寫「AGENTS.md「某某」」，或這一份寫「見下方「某某」」，而這一份沒有那個段落時，照右欄找它現在的位置
- 新增說明時寫進對應的 `docs/`，新增段落時同步更新上表。只有每次開發都用得到的規則才寫在這一份

## 定位

Gears 結合兩件事：可以在本機使用的工具，以及用開源模型加強的功能（2026-11-20 確定）。瀏覽器分成三條線設計，見下方「支援的瀏覽器」。

- 模型是加強的那一層：每個工具不靠模型也要能完成基本的功能，模型只負責標出來，由讀者確認，不自動套用（照遮蔽的自動尋找的做法）。鎖定模式關掉 WebAssembly、Tor Browser 擋下 canvas 的讀取時，退回不用模型的路徑
- 開源模型的條件：權重公開、授權照下一項、鎖定 commit 並比對 SHA-256（`src/core/models.ts`）、優先放在自己的網域或 assets.anoni.net。要從 Hugging Face 下載時，畫面上寫明下載的來源、按下按鈕才連線，Hugging Face 可得知什麼寫在隱私說明，畫面上只連過去（照逐字稿的 large-v3-turbo，見下方「介面文字」）
- 模型的授權（2026-11-22 維護者決定）：Gears 的程式維持 MIT。模型跟程式分開，用到時才另外下載，所以模型的授權不必跟 MIT 相同。MIT、Apache-2.0、BSD、CC BY 這類寬鬆授權直接採用。CC BY-SA、LGPL 這類要求延續相同授權的也採用，跟 LGPL 套件（libheif、OpenPGP.js）與 pdf.js 內附的 GPL 字型一樣，以獨立的檔案放著、附上授權全文。GPL 的模型個別評估：模型權重適用 GPL 的方式還沒有定論，真要採用時，先在「寫信問授權人」與「Gears 改成 GPL-3.0」之間選（Gears 的相依套件都能跟 GPL-3.0 一起散布，git 只有一位作者，改授權不必徵求他人同意）。非商用、營收門檻、地區限制、競爭限制這類不是開源授權，不採用。2026-11-20 到 11-22 這一條寫成「授權能跟 MIT 一起散布」，是從 `LICENSE` 推論出來的限制，沒有被當成決定討論過，之後的模型調查因此略過了 copyleft 的候選。補充調查在社群工作區的 `research/gears-copyleft/`：值得考慮的只有 CKIP bert-tiny（GPL-3.0，手機版的個資辨識，召回率比 nym-pii 低、記憶體少約四成，等 iPhone 的量測再決定），YOLO 找人物跟 D-FINE-N 打平，CED-Tiny 的權重是 CC-BY-4.0 與 Apache-2.0，不必改授權
- 新增模型的門檻沿用 #139 的草案：主線只用 CPU 也能在幾秒內完成、下載量在 200 MB 以內，只能用顯示卡的模型當選配的一層（#159）。每個模型都要有自己的評測資料，評測放在社群工作區的 `research/`
- 需要確定結果的工具不加模型：加密、解密、加密文字、age 金鑰產生器、密語與密碼產生器、下載的軟體驗證。結果要嘛對、要嘛不對，模型的機率只會增加風險

## 原則

- 檔案一律在瀏覽器裡處理，不提供上傳到伺服器處理的選項。原本規劃影片這類吃重的處理可以上傳，跟「本機使用」的定位不一致，2026-11-20 拿掉。伺服器只經手三件事：遠端傳送途中的密文、寄放在社群 Send 的密文，以及模型的下載
- 上傳端點不經過 Cloudflare。Cloudflare 在邊緣解開 TLS，經過的檔案對它是明文。兩端之間另有加密、Cloudflare 只經手密文的通道可以經過，Cloudflare 看得到 IP 與時間要寫在遠端傳送的伺服器說明頁與隱私說明（遠端傳送的 clearnet 入口，見下方「遠端傳送的轉送服務」，以及寄放檔案，見下方「寄放檔案」）
- 伺服器不保存讀者的檔案。寄放到 Send 時，只保存加密過的檔案，並且有期限（2026-12-27 維護者決定，#272，原本寫「加密過的也一樣」）。金鑰只在連結裡，伺服器打不開，最長 7 天，不新增其他保存檔案的地方。遠端傳送的轉送服務只在轉給對方的途中經手，對方不在時直接丟掉，兩端一律同時在線（見下方「遠端傳送的轉送服務」）
- 頁面能連線的對象寫死在 CSP 裡（`vite.config.ts`）。CSP 管得到抓取資料、圖片、樣式與表單，管不到 WebRTC 與換到別的網頁，對外的說明不寫成「檔案一定送不出去」。新增任何對外連線都要改那裡，並補上隱私說明的對應段落，會連到的地方在畫面上寫明（見下方「介面文字」）。伺服器送的標頭另外有 `frame-ancestors 'none'`，別的網站不能把工作台嵌進頁框（meta 標籤裡寫這一項沒有作用）。頁面的 meta 標籤只有自己的網域、使用統計的送出網址（`https://aa.anoni.net/api/send`，見下方「使用統計」）、建議與回饋的送出網址（見下方「建議與回饋」）與寄放檔案的上傳端點（只有 Send 的 `/api/ws`，見下方「寄放檔案」）。逐字稿的大模型從 Hugging Face 下載（見下方「逐字稿」），裝置量測的本機語言模型連到這台電腦的 `127.0.0.1:1234`（見下方「裝置量測」的「本機的語言模型」），兩者都只開在伺服器送的 CSP 標頭 <!-- docs-style-lint: disable-line -->
- 執行期的相依套件只有 `preact`、`qrcode-generator`（QR code 產生）、`jsqr`（QR code 讀取）、`zxing-wasm`（QR code 以外的條碼，見下方「QR code 的內容格式」）、`age-encryption`（加密，連同它相依的 noble 系列）、`libheif-js`（HEIC 解碼，LGPL-3.0，見下方「HEIC」）、`pdf-lib`（PDF 的解析與寫出，見下方「文件」）、`pdfjs-dist`（PDF 的遮蔽，見下方「PDF 的遮蔽」），以及遮蔽的自動尋找用的 `onnxruntime-web`（見下方「遮蔽的自動尋找」，人臉與文字辨識都用它）、逐字稿用的 `@huggingface/transformers` 與 `opencc-js`（見下方「逐字稿」，分辨說話者用的 onnxruntime 是 Transformers.js 帶的那一份），以及查證計算 SHA-256 用的 `@noble/hashes`（age 加密原本就相依它，鎖定同一個版本，見下方「查證」）、遠端傳送的加密用的 `@noble/curves` 與 `@noble/ciphers`（同樣是 age 加密已經帶進來的版本，見下方「遠端傳送的轉送服務」）、下載的軟體驗證用的 `openpgp`（LGPL-3.0，見下方「下載的軟體驗證」，查證的 ProofMode 證明檔也用它），以及查證驗證內容憑證用的 `@contentauth/c2pa-web`（MIT，見下方「內容憑證的驗證」）、驗證 PDF 數位簽章用的 `pkijs` 與 `asn1js`（BSD-3-Clause，見下方「PDF 數位簽章的驗證」）。新增套件前先想能不能自己寫，必要時鎖定確切的版本。工具用到的套件在打開工具時才載入
- 結構有問題的檔案就停下來，不交出一份沒處理乾淨的檔案

## 支援的瀏覽器

分成三條線（2026-11-20 確定，原本是 Brave、Safari、Firefox 三個並列）：

| 線 | 瀏覽器 | 設計方式 |
|---|---|---|
| 主線 | Chrome、Brave、Firefox，桌面與 Android | 以這些瀏覽器的能力設計，模型的預設值照它們調整 |
| iPhone 線 | Safari，以及 iOS 上的所有瀏覽器（都是 WebKit 核心，行為與 Safari 相同） | 功能跟主線相同，模型另外調教參數：選哪個模型、量化的位元數、執行緒與顯示卡的設定 |
| 基本線 | Tor Browser（onion 版） | 一般的 JavaScript 功能保證可以使用，模型與需要 WebAssembly、canvas、service worker 的功能不保證，受限的部分見下方「onion 版與 Tor Browser」 |

- iPhone 的運算力足夠，限制在分頁的記憶體：2026-10-24 在 iPhone 15 Pro 上執行 Gemma 4 E2B，分頁被系統重新載入（見「裝置量測」）。調教的重點放在記憶體，例如選小一號的模型、分段載入
- iPhone 線的參數只能靠真機量測。Playwright 的 WebKit 在電腦上執行，模擬不出 iPhone 分頁的記憶體上限，CI 的 iPhone 那一台只是畫面尺寸。依據是裝置量測頁收到的 iPhone 結果，需要有 iPhone 的社群成員定期量測（#144）
- Android 手機的記憶體差距大，低階機可能比 iPhone 更吃力。主線的模型要有記憶體不夠時的退回方式，例如自動改用小一號的模型

### 最低需求

Safari 16.4（iOS 16.4，2023-03）以前打不開 Gears。主程式的正規表示式用到 lookbehind（`pii.ts`、寫作習慣檢查、逐字稿的段落整理、QR code 讀取），舊版讀到時整支程式出錯，不是只有某個工具不能用。WebAssembly SIMD（onnxruntime-web 與 Transformers.js 的 WebAssembly）、壓縮串流（`DecompressionStream`，Office 文件與 PNG 的文字欄位）與 `OffscreenCanvas` 的 2D 也是 16.4 才有。建置目標是 `es2022`（`vite.config.ts`），不另外轉譯成舊的語法。

- 舊版的提示（`public/legacy-check.js`，2026-11-20 起）：在主程式之前執行，只用舊瀏覽器也認得的寫法，`new RegExp("(?<=a)b")` 丟出錯誤時顯示 HTML 裡依語系寫好的提示（`#legacy-browser`，字串是 `app.legacy`，`vite.config.ts` 的 `localized` 寫進每一頁）。原本舊版只看得到建置時寫進 HTML 的說明，按了沒反應，讀者不知道原因。不轉址、不送出任何資料。瀏覽器測試（`tests/e2e/legacy-browser.spec.ts`）把 `RegExp` 換成遇到 lookbehind 就出錯的版本來模擬
- 主程式之後再用到更新的語法或 API 時，先確認 Safari 16.4 有沒有，沒有的話要另外偵測、退回，或把這裡的最低需求跟著提高，並更新 `legacy-check.js` 的偵測，三個語系的 `app.legacy` 與設計原則頁的支援的瀏覽器與裝置（`about.support.*`）一起改
- Safari 26（iOS 26，2025-09）才有的：WebGPU（沒有時模型只用 CPU）、WebCodecs 的 `AudioDecoder`（沒有時逐字稿把 MP4、M4A 整個檔案一次解碼，上限 256 MB 與 2 小時）

iPhone 能升級到的 iOS 與記憶體（Apple 不公布記憶體，數字來自拆解與供應鏈的報導，2026-11-20 整理）：

| 機型 | 能升級到的 iOS | 記憶體 | Gears |
|---|---|---|---|
| iPhone 7 以前 | iOS 15 | 3 GB 以下 | 打不開，顯示舊版的提示 |
| iPhone 8、8 Plus、X | iOS 16 | 約 2–3 GB | 更新到 16.4 以上才打得開，模型功能不保證 |
| iPhone XS、XS Max、XR | iOS 18 | 約 3–4 GB | 沒有 WebGPU 與 `AudioDecoder` |
| iPhone 11、SE（第 2、3 代） | iOS 26 | 3–4 GB | 所有功能都打得開，大模型受記憶體限制 |
| iPhone 12、13（非 Pro） | iOS 26 | 4 GB | 同上 |
| iPhone 12 Pro、13 Pro、14、15 | iOS 26 | 6 GB | 同上 |
| iPhone 15 Pro、16、16e | iOS 26 | 8 GB | Gemma 4 E2B 在 iPhone 15 Pro 上分頁被重新載入 |
| iPhone 17、Air | iOS 26 | 8–12 GB（各來源不一） | |

各功能在 iPhone 上要多少記憶體還沒有實測，要靠裝置量測頁收到的結果補上（#144）。iOS 上的 Chrome、Brave、Firefox 都是 WebKit 核心，看的是 iOS 的版本。鎖定模式不分機型都會關掉 WebAssembly，模型功能全部不能用（見「介面上的限制」）。

## 開發

需要 Node.js 22.12 以上。

```bash
npm install
npm run dev          # 開發伺服器，網址是 http://localhost:5173/gears/
npm run build        # 建置到 dist/
npm run typecheck    # TypeScript 型別檢查
npm test             # 單元測試與三種瀏覽器核心的測試
npm run test:unit    # 只執行單元測試，不需要瀏覽器
npm run test:send    # 寄放檔案跟真的 Send 互通，需要 Docker
npm run build:server # 轉送服務打包成 dist-server/relay.mjs，node scripts/check-relay.mjs 確認跑得起來
```

第一次執行瀏覽器測試前要下載核心：`npx playwright install chromium webkit firefox`。Linux 上的 WebKit 另外需要系統函式庫，有 sudo 權限時用 `npx playwright install-deps webkit` 安裝，CI 用 `scripts/ci-apt.sh`（見 `docs/ops.md` 的「CI」）。

開發伺服器沒有 CSP，瀏覽器測試用的是 `vite preview` 提供的正式建置，CSP 會一起生效。

每個瀏覽器測試都經過 `tests/e2e/guard.ts`：頁面不能有對外連線，主控台不能有錯誤。已知、跟工作台的程式無關的錯誤列在 `BENIGN`。WebKit 內建的媒體控制列（`<audio>`、`<video>` 的影子樹）會印出按鈕圖示載入失敗（`airplay-placard`、`pip-placard` 這類）與控制列樣式被 `style-src` 擋下兩種錯誤，只在 WebKit 放過（`WEBKIT_MEDIA`，2026-11-22 起）。它們原本讓開錄音、影片的測試在 WebKit 與 iPhone 偶爾失敗，兩次擋下部署。工作台自己的樣式都是外部檔案，同樣的問題 Chromium 與 Firefox 會用各自的訊息報出來，那兩個核心照樣嚴格檢查。

## 目錄

| 位置 | 內容 |
|---|---|
| `src/core/` | 位元組工具、工具模組的介面（`tool.ts`）、檔案暫存區（`tray.ts`）、不經過 canvas 的 PNG 編碼（`png-encode.ts`）、zip 的讀寫（`zip.ts`）、XML 的掃描與改寫（`xml.ts`）、模型檔的下載與快取（`models.ts`） |
| `src/tools/` | 各個工具的純邏輯，一個工具一個目錄，在 `src/tools/index.ts` 登記 |
| `src/ui/`、`src/app.tsx` | 介面元件。`src/ui/registry.tsx` 登記從空白開始的工具用的元件，`src/ui/tool-meta.ts` 是每個工具的圖示與類別 |
| `src/router.ts` | 每個工具的網址 |
| `server/` | 遠端傳送的轉送服務，在主機的容器裡執行（見下方「遠端傳送的轉送服務」） |
| `src/i18n/` | 介面字串：正體中文、簡體中文、英文 |
| `tests/unit/` | 在 Node 裡測純邏輯 |
| `tests/e2e/` | 在 Chromium、WebKit、Firefox 與 iPhone 尺寸上測整個流程 |
| `tests/helpers/` | 產生測試檔案的程式 |
| `public/` | 網站圖示、主畫面圖示、manifest，以及偵測太舊的瀏覽器的 `legacy-check.js`（見「支援的瀏覽器」的「最低需求」） |
| `licenses/` | 第三方圖示、HEIC 解碼器、pdf-lib、pdf.js、自動尋找與逐字稿的授權全文，也會跟著網站部署（見下方「第三方資料」） |

## 工具模組

工具分三種，都在 `src/tools/index.ts` 登記：

| | 處理檔案的工具（`fileTools`） | 需要編輯畫面的工具（`editorTools`） | 從空白開始的工具（`createTools`） |
|---|---|---|---|
| 例子 | 清除中繼資料 | 遮蔽、縮成常見尺寸、列印追蹤點、HEIC 轉 JPEG、PDF 頁面選取、加密、解密、逐字稿、影片的關鍵影格、文件開啟前檢查 | QR code 產生器與讀取、網址檢查、密語與密碼產生器、age 金鑰產生器、加密文字、查證、信件檢查、寫作習慣檢查、下載的軟體驗證、面對面傳送、遠端傳送、寄放檔案 |
| 介面 | `src/core/tool.ts` 的 `Tool` | `EditorTool`，編輯畫面登記在 `src/ui/registry.tsx` | `CreateTool`，元件登記在 `src/ui/registry.tsx` |
| 結果 | 暫存區裡那個檔案的新版本 | 同左，由 `tray.addVersion` 加入 | 產出檔案的放進暫存區，產出文字的只顯示在畫面上 |

`Tool` 宣告可處理的格式與 `resolves`（能處理哪幾種找到的資訊），`inspect` 列出檔案裡找到的資訊，`run` 輸入位元組、輸出新的位元組與處理報告。工具只用 `Uint8Array` 與純資料，不碰 DOM，網頁版、Web Worker 與之後的瀏覽器擴充套件都能直接呼叫。

需要編輯畫面的工具，讀者在畫面上操作，結果交給 `tray.addVersion`，一樣先解碼檢查再加成新版本。純邏輯（座標換算、加解密）仍然放在 `src/tools/<工具>/`，有單元測試。從工具的網址或任務進來時，選好檔案就直接打開編輯畫面。

從空白開始的工具，元件與它用到的函式庫在打開工具時才下載（`import()`），桌面維持輕量。產出的檔案用 `tray.add(files, 工具 id)` 放進暫存區，版本列會標出是哪個工具建立的。要打開另一個工具並帶入內容（例如把讀到的網址交給網址檢查）用 `onOpenTool`。

處理整個暫存區的工具（查證、面對面傳送、遠端傳送、寄放檔案）在 `src/tools/index.ts` 設 `tray: true`，在它的畫面加入檔案時留在原畫面，其他從空白開始的工具會回到桌面、打開加入的檔案（`src/app.tsx` 的 `addFiles`）。

## 規劃

產品規劃記錄在社群的工作區，還沒有公開。目前完成第一階段：桌面、檔案暫存區，以及清除中繼資料（JPEG、PNG、HEIC、AVIF、WebP、GIF、TIFF、SVG、BMP、PNM、JPEG XL，Word、Excel、PowerPoint、LibreOffice 文件與 PDF，MP3、M4A、MP4、MOV、WAV、AVI、FLAC、Ogg、Opus、MKV、WebM，ZIP、TAR、gzip、EPUB、種子檔、HTML）、遮蔽（圖片與 PDF，可以自動找人臉與個資）、縮成常見尺寸、列印追蹤點、PDF 頁面選取、查證收到的檔案、影片的關鍵影格、文件開啟前檢查、信件檢查、下載的軟體驗證、寫作習慣檢查、逐字稿、加密與解密（檔案與一段文字）、面對面傳送、遠端傳送、寄放檔案、age 金鑰產生器、QR code 產生器與讀取、網址檢查、密語與密碼產生器，可以下載與系統分享，一次處理多個檔案，也可以離線使用。2026-10 起部署在 `anoni.net/gears/`（見上方「部署」）。
