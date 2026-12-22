# 查證、信件檢查與下載的軟體驗證

從 `AGENTS.md` 拆出來的說明。內文的「見上方」、「見下方」可能指到另一份文件，照 [AGENTS.md](../../AGENTS.md) 的「依工作先讀的文件」找段落的位置。

## 查證

記者與公民團體收到檔案時，想知道裡面有哪些資訊可以用來驗證（`src/tools/verify/`，畫面在 `src/ui/VerifyTool.tsx`）。清除中繼資料讀的是同一批欄位，清除時當成風險，查證時當成線索。暫存區裡讀者加入的檔案算成一批，一律讀原檔（第一個版本），整理成一份查證紀錄：

- 檔案與雜湊值：格式、大小、加入暫存區的時間（`TrayFile.addedAt`）、SHA-256。用 `@noble/hashes` 一次讀 8 MB 分段計算，幾 GB 的影片也不必整個讀進記憶體，HTTP 頁面上也能用（`crypto.subtle` 只在 HTTPS 才有，而且不能分段）
- 時間線：所有檔案的時間排在一起，標出是哪一種時間、來源與時區。沒有時區的不猜，依字面排序，畫面上說明（`times.ts`）
- 裝置、序號、軟體、人名，同一個值出現在哪幾個檔案。位置只列座標，不畫地圖、不換算地址
- 編輯痕跡：照片內嵌的縮圖跟主圖並排、XMP 的編輯紀錄、Office 與 LibreOffice 的修訂次數與編輯時間、PDF 的數位簽章（簽章、憑證鏈與涵蓋的範圍，見下方「PDF 數位簽章的驗證」），以及 PDF 的版本紀錄（見下方）
- 來源標示（`provenance.ts`，見下方「來源標示」）：IPTC 的數位來源類型與 AI 欄位、GB 45438 的隱式標識、生成工具寫下的參數，以及有沒有 C2PA 內容憑證
- 相近的圖片：內容相近的圖片分在同一組並排（見下方「相近的圖片」）
- 需要留意的地方（`summary.ts`）：內容相同、副檔名跟格式不符、修改早於建立、拍攝時間跟 GPS 時間對不上（有時區時差 5 分鐘以上，沒有時區時差距不接近任何真實的時區）、記錄的軟體是影像編輯軟體、簽章之後還有加入內容、PDF 有舊版本

畫面的順序照讀者想問的（2026-10-16 首次試用時回饋全部攤開不好讀）：最上面一行總覽，接著是需要留意的地方，每一項是短標題加一句可能的原因。再來是每個檔案一張卡片，只列開始與最後修改的時間、裝置、軟體、人名、位置與其他痕跡，雜湊值、序號與所有的時間收在「完整資訊」裡。兩個以上的檔案才顯示檔案之間的關聯（出現在兩個以上檔案的值），合併的時間線預設收起來。沒有資料的區塊不顯示。檔案一律用檔名稱呼，不讓讀者在編號之間對照。匯出的紀錄用同一套說法（`src/ui/verify-report.ts`），技術資訊照樣全部寫出。

PDF 的版本紀錄：每一個 `%%EOF` 是一次存檔的結尾，切到那裡讀得出來就是一個版本，線性化的 PDF 第一個 `%%EOF` 不算。版本列在原檔的卡片裡（大小、頁數、時間），可以下載，不放進暫存區，免得看起來像另一份獨立的檔案。建立時間不會隨著修改改變，很多軟體修改 PDF 時也不會更新修改時間，所以各版本的時間常常相同，畫面上說明要用比對來看。比對兩個版本（`src/tools/verify/diff.ts`、`src/ui/pdf-compare.ts`）：

- 中繼資料：建立與修改時間、軟體、人名、頁數，有變的才列
- 文字：pdf.js 擷取每一頁的文字，同一個頁碼逐行比對（最長共同子序列），列出刪掉與加入的行
- 畫面：兩個版本都畫成長邊 1000 像素，以 8×8 像素為一格比對，一格裡有 3 個像素三色差距合計超過 60 才算不同（高過 Brave 讀 canvas 時加的雜訊），有差異的格子在兩張圖上都標成紅色。換掉的圖片、移動的簽名或印章沒有文字，靠這一項才看得到。超過 80 頁只比對文字
- 頁碼一對一比對，頁面順序被調換時會有好幾頁都顯示有差異，畫面上寫明

測試用的 PDF 由 `tests/helpers/pdf-incremental.ts` 照規格做成真正的增量更新（檔尾接上改過的物件、新的交互參照表與 `/Prev`），poppler 的 `pdfinfo`、`pdftotext` 讀得出兩個版本各自的內容。

只給線索，不下真假的判決：中繼資料很容易改，有矛盾不代表造假，沒有矛盾也不代表是真的，沒有 AI 生成的標示也不代表不是 AI 產生的，畫面與匯出的紀錄開頭都寫明。誤差分析與 AI 生成偵測的分數常被誤讀成判決，不做。來源標示讀的是檔案自己宣告的產生方式，跟 EXIF 的相機型號是同一類線索，不從像素推算分數。也不提供填入假的中繼資料，假資料跟檔案的解析度、壓縮參數與內部結構對不上，比空白更顯眼。

查證紀錄可以下載成 Markdown，開頭是產生的時間（裝置的時鐘與時區）與建置的 commit，接著是雜湊值。也可以放進暫存區（來源記成 `verify`，查證只算讀者自己加入的檔案，所以不會算進這一批），接著用 age 加密。紀錄裡有從檔案讀出來的人名與位置，畫面上提醒讀者小心保管。

查證處理的是整個暫存區，在它的畫面加入檔案時留在原畫面（見「工具模組」的 `tray`）。

讀檔案的部分在 Worker 裡執行（2026-12-21 起，`src/ui/verify-read.ts`，呼叫端是 `parse-client.ts` 的 `verifyInWorker`）：EXIF、XMP、PDF（pdf-lib 的中繼資料、舊版本、數位簽章與 pkijs 的驗證）、Office、信件與 ProofMode 的證明檔（openpgp）。查證收到的檔案是別人給的，刻意做壞的檔案讓解析卡住時，時間到就結束那個 Worker，只有那個檔案顯示讀了太久、已經先停下來（`verify.timeout`，跟結構有問題的 `verify.failed` 分開寫，使用統計記成 `stalled`）。同時最多 2 個 Worker（`VERIFY_SLOTS`），其他的排隊，逾時從輪到那個檔案才開始算，時間是 `parseTimeout` 再加 30 秒（`VERIFY_LOAD`，PDF 的簽章要另外載入 pkijs）。2026-12-21 以前一次放進幾十個檔案時每個檔案各開一個 Worker，同時搶 CPU，正常的檔案也會逾時。讀不出來與逾時的結果不留在快取，離開查證再打開時重新讀。2026-12-21 用 40 張照片與 4 份簽章 PDF 量過，Chromium（頁面的 CPU 降速 6 倍）與 WebKit（每個程式檔延遲 3 秒才送到，Worker 載入的也算，整批 203 秒）都沒有檔案逾時。版本紀錄每個版本交給一個 Worker、依序讀，比對兩個版本時的中繼資料也一樣。雜湊值、內容憑證的驗證（c2pa-web 自己有 Worker）、相近的圖片與版本比對的畫面與文字（pdf.js）不在這裡。Worker 用不了時在頁面裡讀同一份。瀏覽器測試在 `tests/e2e/parse-worker.spec.ts`。

照片讀 EXIF（`extractExif` 支援的格式，`parseExif` 補上了拍攝、數位化、修改三種時間與各自的時區、GPS 的 UTC 時間、縮圖的位置與 UserComment），PDF 用 pdf-lib 讀文件資訊、XMP、簽章與舊版本，Office 讀 `docProps/core.xml` 與 `app.xml`，LibreOffice 讀 `meta.xml`，XMP 在其他格式裡用 `<x:xmpmeta` 搜尋。其他格式用加入暫存區時清除中繼資料的檢查結果，MP4、MOV、M4A 的時間是 UTC。單元測試在 `tests/unit/verify.spec.ts`。本機另外用 Pillow 寫入 EXIF 的照片、python-docx 產生的 Word 與 Chromium 列印的 PDF 驗證過。

### 相近的圖片

同一張照片轉傳幾次之後會被縮小、重新壓縮、裁切或加上文字，SHA-256 只認得完全相同的檔案。2026-11-22 起查證在需要留意的地方下面多一區「相近的圖片」（`src/ui/SimilarImages.tsx`，#129），暫存區裡讀者加入的圖片，內容相近的分在同一組並排，讀者自己判斷哪一張比較接近原檔。純邏輯在 `src/tools/verify/similar.ts` 與 `pdq.ts`，有單元測試。

- 兩層：PDQ 感知雜湊是預設，不用模型，所有檔案整理完之後自動比對。DINOv2 small 是讀者按「也比對裁切、加字之後的版本」才下載的加強，照「定位」的模型是加強的那一層。桌面上查證因此標了開源本機模型的圖示
- PDQ（`src/tools/verify/pdq.ts`）：照 meta/ThreatExchange `9f627fb1` 的 C++ 參考實作逐段改寫成 TypeScript，浮點運算用 `Math.fround` 對齊 C++ 的 float，8 個方向直接在 DCT 係數上換號與轉置。純 JavaScript，關掉 WebAssembly 時照樣可以用。單元測試（`tests/unit/pdq.spec.ts`）用整數公式產生三張圖（64 × 64、200 × 120，以及超過 512 像素、要先縮小的 600 × 400），8 個方向與品質都跟參考實作的 `pdq-photo-hasher --pdqdih-across` 完全相同。授權是 BSD，檔頭保留 Meta 的版權聲明
- 解碼與縮小（`src/ui/similar-images.ts`）：在主執行緒用 `decodeImage()`（HEIC 在不支援的瀏覽器上靠 libheif），直接畫進長邊 512 的 canvas、讓瀏覽器平滑縮小再算 PDQ，讀出來不到 1 MB。照參考實作整張讀出像素再縮小的話，4,800 萬像素的照片約要 192 MB。評測裡兩種做法在同一批裡的分組幾乎相同，只是算出的雜湊跟其他系統不一定一樣，所以雜湊不顯示、不匯出。同一次解碼另外畫一張 224 × 224 留給 DINOv2，以及長邊 320 的縮圖（只畫不讀回）。一次只解碼一張，同一個原檔只算一次
- 門檻：PDQ 8 個方向取最小的距離，31 以內算相近（PDQ README 的門檻）。品質 49 以下的雜湊不用（README 的建議，純色、幾乎全黑的圖雜湊很接近），評測的照片沒有一張低於 49，這條沒有實際量過。DINOv2 取 CLS 特徵（`pooler_output`），正規化之後 1 − cos 在 0.15 以內算相近
- 分組（`groupSimilar`）：組裡每一對都相近才併（complete linkage）。兩層的距離各自除以門檻換成同一把尺，每次合併「兩組之間最遠的一對」最近的那兩組，直到沒有可以合併的。每張圖只放進一組，也跟組外的圖相近時，在那一張下面寫「也跟 X 相近，沒有分在同一組」。SHA-256 相同的複本只比第一個，其他的寫在那一張下面，需要留意的地方照樣列「內容完全相同」
- 畫面：每組一張卡片，同一組的圖並排，每張是縮圖、檔名、解析度、檔案大小、有沒有中繼資料（加入暫存區時的檢查結果，內文的個資這類內容不算）與拍攝時間。不顯示距離、相似度或百分比，照查證「只給線索」的原則。組裡每一對都是 PDQ 判斷相近時寫「內容相近，可能是同一張圖縮小、重新壓縮、調色或翻轉之後的版本」，有一對只有 DINOv2 判斷相近時寫「畫面相近，可能是同一張圖裁切、加字或加框之後的版本，也可能是同一個場景、同一地點同一角度拍的另一張照片」（`verify.similar.layer.*`）。區塊最後用小字寫明聊天截圖找不回原圖、裁掉三成以上也可能找不回，沒有分在同一組不代表不是同一張，還沒用模型時另外寫裁切、加字要用模型比對。匯出的查證紀錄用同一套說法寫出分組與比對方式（`verify-report.ts` 的 `SimilarReport`），比對還沒完成時匯出的按鈕先停用
- 範圍：暫存區裡讀者加入的圖片（`SIMILAR_FORMATS`，大檔案除外），兩張以上才顯示。瀏覽器解不開的格式（多數瀏覽器的 TIFF、JPEG XL）列在「沒有比對」
- canvas：比對之前先讀一次 canvas（`canvasReadable`）。Tor Browser 沒有允許時只比 SHA-256，畫面說明並請讀者在網址列允許之後按「再比對一次」，在點擊的當下再讀一次，網址列才會跳出詢問，模型的按鈕跟著拿掉。Brave 的雜訊對 PDQ 沒有影響（評測裡兩次 Brave 的雜湊全部相同），DINOv2 只讓剛好在門檻邊緣的組合改變判斷，同一批圖重新整理之後可能多一張或少一張。畫面不另外說明，測試也不假設 Brave 的結果固定
- DINOv2 small：onnx-community/dinov2-small-ONNX `08c606e3` 的 `model_int8.onnx`（24,427,763 位元組，上游 facebook/dinov2-small 是 Apache-2.0，轉檔的 repo 沒有授權標籤），照原樣放在 assets.anoni.net 的 `dinov2-small-08c606e/`（附 `README.txt` 與授權全文，onion 版由 `/models/assets/` 提供），檔案與 SHA-256 在 `src/tools/verify/dino-model.ts` 的 `DINO_MODEL`。Worker（`src/ui/dino.worker.ts`）只讀 `config.json` 與模型檔。`preprocessor_config.json` 是中央裁切的前處理，門檻是用整張壓成 224 × 224 量出來的，所以前處理自己做（ImageNet 的平均與標準差），檔案照樣放在目錄裡。載入的設定跟個資辨識、標點建議共用 `assets-env.ts`，存在 `transformers-cache`，「已下載的模型」另外一列（`storage.item.dino`）。一批算完就結束 Worker。2026-11-22 在本機用評測的三張照片比對，算出的特徵跟評測在 Chromium 存下的相同（1 − cos 小於 0.0001）
- 下載量：電腦上按下之前寫出還要下載多少（`dinoDownloadMb`）。模型 24 MB，Transformers.js 的 asyncify 版 WebAssembly（26.9 MB，逐字稿、個資辨識與標點建議共用）不在 `gears-keep` 時再加 27 MB，兩者都在時不寫。DINOv2 還沒放上 assets.anoni.net，模型的大小先用沒有壓縮的位元組（`transfer`），上傳之後用 curl 量經過 Cloudflare 的傳輸量再改
- 手機與當機：手機與平板第一次按下時先展開說明（`verify.similar.model.phone`，照遮蔽的「找人名、地址與單位」）：還在測試、要下載的量、電腦上的記憶體尖峰約 750 MB（評測只有電腦的數字）、記憶體不夠時暫存區會清空，下面是「仍要使用」與「先幫忙量測」（協助測試頁的第四項）。建立 Worker 時在 sessionStorage 記下 `gears-dino`，做完、失敗、停止或離開查證時清掉。打開查證時記號還在，就說明上一次頁面重新載入了，同一個分頁不再出現按鈕。關掉 WebAssembly 時不出現按鈕，改寫說明，PDQ 照常分組
- 讀者加入新的圖片之後，只有新的那幾張要交給模型，畫面寫出還有幾張沒有用模型比對，按鈕再出現一次（特徵依原檔記在 `WeakMap`）
- 評測在社群工作區的 `research/gears-similar/01-pdq-dinov2.md`（2026-11-22，64 張 CC0 照片、1,189 個變化版本、41 組困難負例，數字是報告用的 test 那一半）。PDQ 8 個方向 31 以內：縮小、JPEG、調色全部找回，翻轉與轉 90、180 度全部找回、轉 3 度的翻拍找不回，裁切、加框與截圖 0%，全部 55%，困難負例 0 組。DINOv2 0.15 以內：全部 84%，裁切 93%、加字 96%、加框 81%、截圖 19%，構圖相近 0/10、跨家族 171,058 組 0 組，連拍 7 組有 5 組、同一地點 6 組有 3 組被判斷相近。兩層合併 89%。一批 30 張的分組，每一對都相近才併的併錯 6 組、漏掉 3 組，相連就併的併錯 29 組。速度在 Apple M5 Pro 的 Chromium：1920 像素的圖 PDQ 每張約 13 ms（解碼、讀出像素與算雜湊），DINOv2 單執行緒每張 245 ms、載入 309 ms，分頁的記憶體尖峰 749 MB
- 使用統計不記錄這一項
- 還沒確認的：iPhone 與 Safari 上 DINOv2 的時間與記憶體（750 MB 在 iPhone 上可能太高）、Safari 的 canvas 解碼。聊天截圖要先找出截圖裡照片的範圍再比，沒有做。門檻 0.15 的困難負例只有 test 那一半的連拍 7 組、同一地點 6 組，也是看過 test 的結果之後才訂的，要用更多組合確認。品質分數低的圖、HEIC 與帶 EXIF 方向的手機照片在實際流程裡的結果
- 之後：影片的關鍵影格可以共用 DINOv2，晃動的手機影片從同一個場景挑出的幾格可以認成同一格，門檻要另外量，這次不做
- 瀏覽器測試在 `tests/e2e/verify-similar.spec.ts`（縮小版與翻轉版分在一組、複本、匯出、模型下載失敗、手機的說明、當機記號），讀不到 canvas 與關掉 WebAssembly 在 `canvas-blocked.spec.ts`、`wasm-unavailable.spec.ts`，無障礙在 `a11y.spec.ts`。測試圖在頁面裡用 canvas 畫（`tests/helpers/similar.ts`），抽象的圖形對 DINOv2 來說彼此都很像，所以 CI 只測模型的下載與說明，攔下模型的請求、回內容不對的檔案。真的模型只在本機設了 `GEARS_DINO_MODEL=1` 時執行，模型檔、照片與特徵取自評測的目錄（`~/tmp/similar-exp/`，`GEARS_DINO_EXP` 可以換），模型用 route 提供（`GEARS_DINO_MODEL=1 npx playwright test tests/e2e/verify-similar.spec.ts --project=chromium`）。CI 不執行，改模型或流程時在本機執行一次

### 來源標示

越來越多生成服務、相機與編修軟體在檔案裡寫入來源標示，查證把它們讀出來，列在檔案卡片的「來源標示」（規劃見 #127）：

- IPTC 的數位來源類型（`Iptc4xmpExt:DigitalSourceType`）與 2025.1 加入的 `AISystemUsed`、`AISystemVersionUsed`、`AIPromptInformation`、`AIPromptWriterName`，都在 XMP 裡。數位來源類型的代碼對照 IPTC 的詞彙換成讀得懂的說法（`DIGITAL_SOURCE_TYPES`，含已停用的三個），代碼附在括號裡
- GB 45438-2025 的隱式標識，照 TC260 的圖片實踐指南（TC260-PG-20259A）讀三個位置：XMP 的 `TC260:AIGC`（命名空間 `http://www.tc260.org.cn/ns/AIGC/1.0/`）、EXIF 的 UserComment 與 PNG 關鍵字為 `AIGC` 的 `tEXt`，後兩者的 JSON 外面多包一層 `{"AIGC":{…}}`。預留欄位有內容時只寫「附有安全防護資訊，還沒有驗證」，SM2 簽章與 SM3 雜湊在第二階段評估
- 生成工具寫下的參數：Stable Diffusion WebUI 的 `parameters`（JPEG 與 WebP 寫在 EXIF 的 UserComment）、ComfyUI 的 `prompt` 與 `workflow`、NovelAI 的 `Software`、`Source`、`Description` 與 `Comment`。PNG 壓縮過的 `zTXt`、`iTXt` 用 `DecompressionStream` 解開
- C2PA 內容憑證，位置照官方的 c2pa-rs：JPEG 的 APP11（JUMBF 的 `jumd` 類型以 `c2pa` 開頭）、PNG 的 `caBX`、WebP、WAV 與 AVI 的 `C2PA` chunk、HEIF、AVIF、MP4、MOV 與 M4A 最上層的 C2PA `uuid` box、JPEG XL 的 `jumb` box、TIFF 的標籤 `0xCD41`、GIF 的 `C2PA_GIF` 延伸。JPEG XL 用 brotli 壓縮過的 `brob` 讀不到標籤，不算。找到之後接著完整驗證（見下方「內容憑證的驗證」）

除了 C2PA，這些標示都沒有簽章，誰都能寫入或修改，卡片上的說明寫明。提示詞在卡片上只列前 120 個字，完整的收在「完整資訊」，匯出的紀錄全部寫出。

GB 45438 的服務提供者編碼（TC260-PG-20252A，27 碼）拆成主體類型、綁定方式、號碼與服務擴展碼。個人的編碼以明文帶著身分證號、手機號碼、護照號碼或網號，查證照實列出，不遮起來：讀者手上可能是收到別人的檔案，也可能是自己的檔案，兩種情況都要先看到檔案裡實際有什麼，再決定要不要清除中繼資料。`Label` 的 1 由實踐指南的範例確認，2 與 3 的意思取自廠商的實作說明，標準的附錄 E 讀過之後再核對。TC260 的實踐指南聲明未經授權不得抄襲或翻譯，程式與文件只寫相容實作需要的欄位名稱與位置。

清除中繼資料的檢查與報告把這兩種標示列成單獨的一項（`c2pa`、`aigc`），讀者看得到拿掉的是什麼。內容憑證可能帶著創作者的名字與身分聲明，原本除了 HEIF 都已經清掉（見下方「HEIC」），只是報告裡歸成其他區段或其他程式自訂的區段。GB 45438 的標識照查證的原則，服務提供者編碼在檢查結果裡拆開列出（`src/ui/provider-text.ts`），個人的號碼完整顯示，讀者看過再決定要不要清除。XMP 與 EXIF 本來就整段拿掉，標識跟著拿掉，PNG 的 `tEXt` 也是。

單元測試在 `tests/unit/verify-provenance.spec.ts` 與 `tests/unit/strip-provenance.spec.ts`，服務提供者編碼與號碼都是編出來的，不沿用指南裡的範例。

### PDF 數位簽章的驗證

PDF 帶著數位簽章時，查證用 `pkijs`（3.4.2，鎖定版本，BSD-3-Clause）驗證（#128），程式在 `src/tools/verify/pdf-signature.ts`，瀏覽器端的載入在 `src/ui/pdf-signature-check.ts`。每一層的結果分開列出，不合成一個「有效」：

- 簽章本身：依 `/ByteRange` 取出簽署的範圍算摘要，比對 CMS 裡的 `messageDigest`，再用簽署者憑證的公鑰驗簽章值。簽署的範圍要從檔案的開頭算起，中間空出來的那一段只能是 `/Contents` 本身（`gapIsContents`，只接受十六進位字串，PDF 的規格這樣規定），空隙裡多了別的內容算成對不上。驗證之前先照 `/SubFilter` 確認 CMS 簽的是這份 PDF（`contentBinding`，2026-12-22 起）：`adbe.pkcs7.detached` 與 `ETSI.CAdES.detached` 的 CMS 不能帶著內容，`adbe.pkcs7.sha1` 帶著的內容要等於簽署範圍的 SHA-1，`ETSI.RFC3161` 的內容要是時間戳記，不符合時結果是 `other-content`（簽的不是這份 PDF）、不列簽署者。認不得或沒有寫 `/SubFilter` 的不驗證，寫成不支援。對不上的列在需要留意的地方（`pdf-signature-invalid`），簽完之後又改了內容的列 `signed-then-modified`（見下方「簽完之後加上的驗證資料」）
- 簽署者：用簽章附的憑證與內建的中繼憑證建憑證鏈，接到內建的根憑證才算確認身分。現在驗不過時，先用時間戳記證明的時間再驗一次，沒有可信的時間戳記才用簽章裡簽署端自己填的時間，過了就寫明「以簽章裡寫的時間來看當時有效，但這個時間由簽署端自己填寫」
- 時間戳記（RFC 3161）有兩種：附在簽章上的（簽章的 unsigned attribute `1.2.840.113549.1.9.16.2.14`，證明簽章值在那個時間已經存在），以及整份文件的時間戳記（`/SubFilter` 為 `ETSI.RFC3161`，CMS 的內容是 TSTInfo，直接證明簽署的範圍）。驗時間戳記裡的雜湊值、時間戳記服務的簽章與憑證鏈，接到內建的根憑證才採信它的時間。簽時間戳記的憑證只能有時間戳記這一個用途（`id-kp-timeStamping`，RFC 3161 的 2.3 節），不是的話不採信、也不檢查憑證鏈（`TimestampCheck.purpose`，2026-12-22 起）。GRCA 底下簽發過哪些時間戳記服務的憑證，官方沒有公布清單，所以照用途判斷：數位發展部的《GPKI 憑證及憑證廢止清冊格式剖繪》第 2.4 版規定時戳伺服器的憑證只包含這一個用途，其他種類的憑證都沒有。附在簽章上的時間戳記對不上或驗不過時，列在需要留意的地方（`pdf-timestamp-invalid`），整份文件的時間戳記對不上就是簽章驗不過（`pdf-signature-invalid`）
- 撤銷狀態只讀檔案裡已經存好的資料：簽章裡附的（Adobe 的 adbe-revocationInfoArchival 與 CMS 的 crls）、時間戳記裡附的，以及 PAdES 長期驗證存在文件目錄 `/DSS` 的 OCSP 回應與憑證撤銷清單，不連線查詢。`/DSS` 裡的憑證也拿來建憑證鏈。檢查簽署者、憑證鏈上的中繼憑證（`chainRevocation`，簽發者是鏈上的下一張，GRCA 的下屬憑證機構由根憑證的撤銷清單檢查）與時間戳記服務的憑證（`TimestampCheck.revocation`，2026-11-25 起，原本只檢查簽署者），時間戳記服務憑證鏈上的中繼憑證也檢查（`TimestampCheck.chainRevocation`，2026-11-26 起，#229），根憑證沒有簽發者可以撤銷它，不檢查。憑證鏈接到內建的根憑證才檢查，接不到的話分不出撤銷資料是誰簽的。OCSP 回應要由簽發者或它授權的回應者簽（回應者的憑證由簽發者簽發、有 OCSP 簽署的用途、回應產生時在效期內），撤銷清單要由簽發者簽。pkijs 的 `BasicOCSPResponse.verify` 用現在的時間驗回應者的憑證鏈，回應者的憑證效期通常只有幾天，存在檔案裡的舊回應都會失敗，所以這一段自己判斷。撤銷的時間晚於可信的時間戳記時，寫明簽章在撤銷之前就已經存在，其他被撤銷的列在需要留意的地方（簽署者是 `pdf-signature-revoked`，中繼憑證與時間戳記服務是 `pdf-chain-revoked`）。時間戳記服務的憑證或它的中繼憑證被撤銷時，不分撤銷的時間，它證明的時間一律不採信：不用來判斷憑證鏈當時有效，也不算成撤銷之前就已經存在
- 簽署者憑證的主體、簽發者與效期照實列出。自然人憑證的主體有姓名，跟服務提供者編碼裡的個人號碼同一個原則

pkijs 的憑證鏈引擎先拿掉重複的憑證（留前面那一張），再把清單的最後一張當成要驗證的憑證。簽署者的憑證也附在簽章裡，直接把它跟中繼憑證一起放進去，最後一張會變成某張中繼憑證，自己做的憑證會被當成接到 GRCA（2026-10-21 發現，有回歸測試）。所以中繼憑證只放 CA、拿掉簽署者本身，驗完再確認路徑的第一張就是簽署者。

信任清單第一版只有台灣政府憑證總管理中心（GRCA）的三代根憑證與下屬憑證機構（內政部、工商、政府、組織及團體憑證管理中心，含已過期的第一代，留著驗證過期之前簽的文件），建置時內嵌在 `src/tools/verify/pdf-trust/`，由 `node scripts/pdf-trust.mjs` 從 grca.nat.gov.tw 下載。根憑證的 SHA-256 指紋寫死在腳本裡：GRCA1、GRCA2 跟 CCADB 上 Microsoft 的根憑證清單相同，GRCA3 比對的是數位發展部說明文件列的 SHA-1 末碼。下屬憑證機構的憑證不鎖指紋，腳本確認它是由根憑證簽的，查證時也照樣驗。每月跟 C2PA 的信任清單一起核對（`--check`）。時間戳記服務除了 GRCA，另外採信 C2PA 正式清單裡的時間戳記服務清單（`src/tools/verify/c2pa-trust/official-tsa.pem`，見「內容憑證的驗證」），簽署者的憑證鏈不用這份。歐盟的 LOTL 之後另外評估。

密碼運算用瀏覽器的 `crypto.subtle`，只在 HTTPS 這類安全的頁面才有，沒有時卡片上寫明沒有驗證。驗證在查證的 Worker 裡執行，安全的頁面建立的 Worker 一樣有 `crypto.subtle`。onion 版在 Tor Browser 上能不能用還沒有實測。pkijs 在 PDF 帶著簽章時才下載，打包後約 330 KB（壓縮後約 68 KB），沒有對外的網址。授權與相依套件寫在 `licenses/pkijs.txt`，`@noble/hashes` 是 1.8.0，跟工作台其他地方的 2.4.0 是不同的一份。

單元測試在 `tests/unit/pdf-signature.spec.ts`，測試用的 PDF 由 `tests/helpers/signed-pdf.ts` 在測試裡產生根憑證、中繼憑證、簽署者與時間戳記服務的憑證並簽署（ECDSA P-256，adbe.pkcs7.detached 與 ETSI.RFC3161），也確認內建的 GRCA 憑證鏈 pkijs 驗得過。簽完之後的增量更新在 `tests/unit/pdf-updates.spec.ts`，用 `tests/helpers/pdf-incremental.ts` 的 `appendUpdate` 在簽好的 PDF 後面接上各種更新。另外用 pyHanko（MIT）簽出 B-LT 與 B-LTA 的檔案（RSA 的時間戳記服務、`/DSS` 裡的撤銷清單），確認四層驗證都通過、簽完之後的更新只算驗證資料：`tests/global-setup.ts` 用 `uv run --with pyhanko==0.29.0` 執行 `scripts/make-test-pades.py` 產生到 `tests/.generated/`，不進版控，產生不了時略過。真實的自然人憑證簽出來的檔案沒有放進測試，憑證裡有本人的姓名。

#### 簽完之後加上的驗證資料

PAdES 長期驗證在簽完之後用增量更新加上 `/DSS` 與文件時間戳記，簽章涵蓋不到。原本這種檔案一律列成「簽章之後還有修改」，正常的長期驗證檔案看起來像被改過。`src/tools/verify/pdf-updates.ts` 把簽章涵蓋的那個版本跟最後的版本逐一比對物件，改動的物件都屬於下列幾種，才算只加入驗證資料，不列 `signed-then-modified`，卡片上寫明簽完之後只加入了長期驗證的資料與文件時間戳記。有任何一個不屬於、或讀不出來，就列成簽章之後還有修改（2026-12-22 起收緊）：

- `/DSS` 結構裡的物件：只認 `Certs`、`OCSPs`、`CRLs`、`VRI` 與它們的清單，串流的內容要是 DER 編碼
- 文件時間戳記的簽章字典與它的簽章欄位：都要是新加的，欄位看不見（`/Rect` 的面積是零，外觀沒有內容），時間戳記涵蓋到這次更新，雜湊值與簽章都驗得過。時間戳記服務是否可信由簽章的驗證另外列出
- 文件目錄只改了 `/DSS`、`/Extensions`、`/Version`、`/Metadata`、`/AcroForm`，`/AcroForm` 的 `/Fields` 與頁面的 `/Annots` 在原本的項目之外只多了上面那些簽章欄位。表單原本沒有預設字型時可以補上標準字型（PDFBox 會這樣做）
- XMP 與文件資訊：沿用原本的物件，或換成新加的。寫入的工具常順便更新修改時間與軟體名稱，pyHanko 每次增量更新都會重寫 XMP。不算內容，卡片上另外寫明中繼資料有更新，請讀者在版本紀錄裡比對

新加的物件，簽署時的版本裡不能有任何地方已經指到那個編號。既有的物件，頁面與其他內容用得到的都不能改。從檔案的任何地方都走不到的新物件不會顯示出來，不影響判斷（iText 會留下這種物件）。

兩個版本的物件都照交互參照表讀（`src/tools/verify/pdf-view.ts`），跟閱讀器的做法相同。pdf-lib 依檔案裡的順序讀、不看交互參照表，讀出來可能跟閱讀器顯示的不同。更新把既有的物件標成空的、指到檔案前段的位置、字典裡有重複的鍵、交互參照的位置錯誤，都不算驗證資料。

整份文件的時間戳記涵蓋到檔案結尾時，只證明檔案在那個時間的樣子，所以 `signed-then-modified` 只看時間戳記以外的簽章（`summary.ts`）。

2026-12-22 用歐盟 DSS 函式庫公開的測試檔（`esig/dss`，265 份 PDF、簽完之後還有更新的 216 處）核對過：判斷為只加入驗證資料的 61 處，前後兩個版本用 poppler 畫出來都相同，刻意改過內容的樣本都列成有修改。改動這裡的判斷時重做一次，DSS、PDFBox、iText、OpenPDF 寫出來的結構各有不同，只用 pyHanko 的檔案測不出誤判。

其他的改動（頁面內容、一般的註解、表單的值、文件目錄的其他鍵）照樣列 `signed-then-modified`。

### 內容憑證的驗證

找到 C2PA 內容憑證時，查證用官方的 `@contentauth/c2pa-web`（0.15.4，鎖定版本，c2pa-rs 編成的 WebAssembly）完整驗證（`src/ui/c2pa-check.ts`），結果由 `src/tools/verify/c2pa.ts` 整理成卡片上的幾行，同一套說法用在匯出的紀錄：

- 簽章有效或無效、內容在簽署之後有沒有被改過。被改過、簽章無效、簽署者的憑證已被撤銷，列在需要留意的地方（`c2pa-changed`、`c2pa-invalid`、`c2pa-revoked`）
- 簽署者在不在信任清單裡：先用 C2PA 的正式清單，簽署者不受信任時改用過渡清單（Interim Trust List）再驗一次，跟官方的一致性工具相同。用過渡清單通過的另外標明，過渡清單 2026-01-01 起凍結，不再新增簽署者，舊的照樣有效。Leica、Canon、Nikon、Sony 等相機廠商與法新社、歐洲廣播聯盟這類媒體只在過渡清單裡，只用正式清單的話，這些照片都會列為簽署者不受信任，撤銷狀態也不會檢查（c2pa-rs 只在簽署者受信任時讀內附的 OCSP 回應）
- 簽署者的名稱與組織、簽署時間（標明是受信任的時間戳記服務證明，還是簽署端自己填的）
- 撤銷狀態只讀簽署時附在檔案裡的 OCSP 回應。沒有附的寫明「沒有檢查」：2025-09 Nikon 撤銷過相機的憑證，那些照片的簽章在密碼學上仍然驗得過
- 產生的軟體、動作紀錄（動作與數位來源類型換成讀得懂的說法，`C2PA_ACTIONS`）、素材的數量
- CAWG 的身分聲明（`cawg.identity`）：用 X.509 憑證簽的列出簽署者，Identity Claims Aggregation 列出簽發者（`did:web:…`）與創作者驗證過的帳號（平台、帳號、網址與驗證時間）。帳號照實列出，跟服務提供者編碼裡的個人號碼同一個原則，讀者看過再決定怎麼保管
- 創作者對 AI 使用的標示（`cawg.training-mining`）：允不允許用於生成式 AI 訓練、AI 訓練、推論與資料探勘

驗證 Identity Claims Aggregation 的簽發者時，c2pa-rs 會連線到簽發者的網站取得 `did:web` 的金鑰（例如 `https://<簽發者>/.well-known/did.json`），這個連線不受 `allowed_network_hosts` 限制（c2pa-rs issue #1645），設定關不掉。頁面的 CSP 只允許連自己的網域，連線在瀏覽器裡一律被擋下，不會送出去。擋下之後 c2pa-rs 回報 `cawg.ica.did_unavailable`，並把整份內容憑證算成 Invalid，`summarizeStore` 不把它當成驗證失敗：卡片寫「要連線才能確認簽發者，這裡不連線」，內容憑證本身照簽章的結果判斷。單元測試在 Node 裡一樣攔下連線

不連線：遠端的資訊清單（`remoteManifestFetch`）與線上的撤銷查詢（`ocspFetch`）都關掉，信任清單直接給內容，不給網址。c2pa-web 在遇到內容憑證時才下載，Worker 從 `blob:` 網址建立（CSP 的 `worker-src` 本來就允許），WebAssembly 約 9 MB（壓縮後約 3.4 MB），service worker 用到時才存（`assets/c2pa_bg-*`）。升級前一樣在套件裡搜尋對外的網址，0.15.4 沒有。WebAssembly 被關掉時（鎖定模式、Tor Browser 的部分設定），卡片上說明沒有辦法驗證。

信任清單建置時內嵌在 `src/tools/verify/c2pa-trust/`，由 `node scripts/c2pa-trust.mjs` 從官方的 repo 下載，來源的 commit 記在 `sources.json`：正式清單取自 c2pa-org/conformance-public（CC BY 4.0），過渡清單取自 contentauth/verify-site（Apache-2.0），授權與出處寫在 `licenses/c2pa.txt`。每月跟下載的軟體驗證的公鑰一起核對一次（`node scripts/c2pa-trust.mjs --check`），有變就更新、開 PR。

單元測試在 `tests/unit/verify-c2pa.spec.ts`，用 c2pa-web 裡同一份 WebAssembly 在 Node 裡驗證。測試圖取自 c2pa-rs 的測試資料（MIT 或 Apache-2.0，含兩種身分聲明與一部 MP4），照片不進 repo，`tests/global-setup.ts` 在測試開始前下載到 `tests/.generated/`，鎖定 commit 並比對 SHA-256（`tests/helpers/c2pa-fixtures.ts`），下載不了時略過。瀏覽器測試（`tests/e2e/verify.spec.ts`）確認 c2pa-web 在正式建置的 CSP 底下載入、驗證並列出結果。

### ProofMode 的證明檔

ProofMode（Guardian Project 給人權紀錄者的 Android App）拍照時不改動原檔，另外產生用 App 自動產生的 OpenPGP 金鑰簽好的證明檔，讀者用「分享證明」送出一個壓縮檔（`src/tools/verify/proofmode.ts`，格式照 guardianproject/proofmode-android 的原始碼與驗證說明）：

- `pubkey.asc`：簽署用的公鑰
- `<SHA-256>.asc`：照片的分離式簽章，檔名是照片的 SHA-256。照片用原本的檔名放在壓縮檔裡，用 SHA-256 對到證明檔
- `<SHA-256>.proof.csv`、`.proof.json`：拍攝當下的感測器資料（時間、位置、Wi-Fi 與行動網路、裝置），各自帶著 `.asc` 簽章。JSON 有就驗它，沒有才驗 CSV。CSV 每次補寫加一列，取最後一列
- 選用的 `.ots`（OpenTimestamps）與 `.gst`（Google 的裝置完整性證明）：前者要讀 Bitcoin 的區塊資料、需要連線，後者要用 Google 的金鑰，兩者只列出有沒有附上

查證讀到壓縮檔裡有 `pubkey.asc` 與 `<SHA-256>.proof.*` 時，用 `openpgp` 驗照片與感測器資料的簽章，列出公鑰的指紋。金鑰沒有對應到身分，畫面上請讀者跟對方之前給的指紋比對。感測器資料的時間、位置與裝置併進時間線與檔案卡片，其他欄位收在可以展開的區塊裡完整列出。照片可以「一起查證」，加進這一批讀 EXIF 與內容憑證。簽章對不上，或壓縮檔裡有照片卻對不到任何證明檔（照片可能被換過），列在需要留意的地方（`proofmode-mismatch`）。只附證明檔、沒有附照片是正常的用法，不列。

清除中繼資料不改動 ProofMode 的照片與證明檔，清掉就失去證明的作用，只統一壓縮檔本身的時間與附加欄位。檢查結果列出感測器資料裡有哪些位置與網路的欄位（`proofmode`），交不交出去由讀者決定。單元測試在 `tests/unit/verify-proofmode.spec.ts`，證明檔由 `tests/helpers/proofmode.ts` 在測試裡產生金鑰並簽署，跟 App 的結構相同。

## 信件檢查與信件的查證

收到可疑的信時，讀者貼上原始郵件（Gmail 的「顯示原始郵件」、Outlook 的「檢視郵件來源」）或開啟 .eml 檔，看這封信實際上從哪裡寄來（`src/ui/EmailTool.tsx`）。查證也讀 .eml，兩邊共用 `src/tools/email/` 的解析與判斷。一般讀者只想知道這封信是不是真的，查證要的是時間線、附件與紀錄，所以做成兩個入口。

- 解析（`parse.ts`）：標頭展開折行、解開 `=?UTF-8?B?…?=` 與直接寫 UTF-8 的標頭、地址、Date 與每一站 Received 的時間與 IP、Authentication-Results 的結果、DKIM 簽章的網域，內文的 MIME 一層一層拆開，取出附件（RFC 2231 的檔名）與連結。mbox 開頭的 `From ` 行略過。暫存區用 `src/core/email-sniff.ts` 從開頭的標頭判斷格式（`eml`）
- 寄件驗證（`assess.ts`）只看收件伺服器記在信裡的 SPF、DKIM、DMARC，不自己查 DNS，頁面不連網。只看最上面那一筆 Authentication-Results，它沒有結果就是沒有紀錄，不往下找，也不看轉寄時保留的 ARC。每一項檢查各寫一筆的服務（Proton Mail），在最上面的 Received 以上、由同一台伺服器記下的合在一起看。DMARC 有結果就照它，通過的網域（`header.from`）要跟寄件網域一致，沒有時看 SPF 或 DKIM 有沒有跟寄件網域對齊地通過。對齊用 `url-check/host.ts` 的 `sameSite`：同一個註冊網域，國碼網域的後綴不在表裡時只有子網域才算
- 寄件的人也可以自己寫這種標頭，所以記下結果的伺服器要跟收下信的那一台（最上面的 Received）是同一個機構才寫通過（2026-12-22 起），對不上時是 `unconfirmed`，用留意的提示框列出兩個名稱。通過時也寫出伺服器的名稱，請讀者確認是自己的信箱服務。Gmail 最上面的 Received 是內部位址（`2002:a05:` 開頭），微軟的郵件服務不寫記下結果的伺服器名稱，兩種在 `recorder` 另外處理。內部主機名稱看不出機構的服務（Fastmail 可能是）與部分自架的服務會列成 `unconfirmed`，最上面那一筆沒有 SPF、DKIM、DMARC 的服務（iCloud 可能是）會寫成看不到結果。各家的寫法還沒有逐一用真的信確認
- 驗證通過只代表信確實來自那個網域，畫面上提醒看看網域是不是預期的那一個，並沿用網址檢查的相似品牌判斷與 165 清單（`src/ui/scam-list-loader.ts`，兩個工具共用）
- 需要留意的地方：寄件人的欄位寫了不只一個、回覆地址換成別的網域、顯示名稱裡藏著另一個信箱、寄出時間跟第一站收到的時間差一天以上、會執行程式或常拿來釣魚的附件（.exe、.html、.docm，以及舊版 Office 的 .doc、.xls 這類，清單在 `assess.ts` 的 `DANGEROUS`）。退信地址是別的網域只當成說明，電子報常這樣做
- 信裡的連結列出實際的網址，按「檢查這個網址」用預設值打開網址檢查。附件可以加入暫存區（當成讀者的原檔，查證時算進同一批），只讀取，不開啟、不執行
- 時區寫成 `CST` 的不當成美國中部時間：台灣與中國的伺服器常用它表示 +08:00，有歧義，當成沒有時區
- 查證裡的 .eml：寄出與每一站收到的時間進時間線，寄件人、回覆地址、收件人進人名，寄件驗證沒有通過與上面的提醒併進需要留意的地方，附件可以「一起查證」

測試用的信在 `tests/helpers/emails.ts`，網域用 `example.*`、IP 用保留給文件的位址。本機另外用 Python 的 `email` 套件產生的信驗證過折行的中文主旨、兩層 multipart、直接寫 UTF-8 的內文與中文附件檔名。

## 下載的軟體驗證

讀者選下載的檔案與旁邊的簽章檔（`.asc`、`.sig`），用內建的官方公鑰驗證 OpenPGP 的分離式簽章，確認檔案是官方簽署、下載之後沒有被改過的（`src/tools/software-verify/`，畫面在 `src/ui/SoftwareVerifyTool.tsx`）。不必安裝 GnuPG、不必輸入指令。第一版只有 Tor Browser 與 Tails。

- 檔案用串流讀（`Blob.stream()` 交給 openpgp.js），幾 GB 的 Tails 映像檔也不必整個讀進記憶體，同時算出 SHA-256。檔案不放進暫存區，安裝檔只需要讀一次
- 驗證在 Worker 裡執行（2026-12-21 起，`parse-client.ts` 的 `softwareInWorker`，跟檢查共用 `parse.worker.ts`）：讀了多少用 `progress` 訊息回報，最多每 100 毫秒一則。讀者選好兩個檔案才執行，幾 GB 的檔案本來就要一段時間，不設逾時，換檔案或離開時結束那個 Worker。Worker 用不了時在頁面裡驗證同一份。2026-12-21 用 500 MB 的檔案在 Apple M5 Pro 量測，Chromium 約 8 秒、WebKit 約 6 秒、Firefox 約 23 秒，驗證中頁面照常回應
- 結果分四種：簽章正確、檔案跟簽章對不上（不要安裝）、不是內建的金鑰簽的、讀不出簽章。簽章檔的名稱不是檔名加上 `.asc` 或 `.sig` 時另外提醒可能選錯了。一次選兩個檔案時，依開頭判斷哪一個是簽章檔
- openpgp.js 依簽章的建立時間檢查金鑰，子金鑰之後到期，到期前簽的檔案照樣驗得過，撤銷的子金鑰驗不過
- openpgp.js 透過 `src/tools/software-verify/openpgp.ts` 動態載入，打包成獨立的 `openpgp-*.js`（LGPL 要求可以換成自行編譯的版本），授權全文在 `licenses/openpgp.txt`。6.3.2 裡只有預設的 armor 註解有 `openpgpjs.org` 的網址，沒有對外連線
- 公鑰在 `src/tools/software-verify/keys.ts`，由 `node scripts/signing-keys.mjs` 從官方的來源下載，比對主金鑰的指紋（寫在 `SIGNERS`，取自官方說明頁），拿掉其他人的認證簽章再寫回，同時列出每把子金鑰的效期。`--check` 只比對，跟 `keys.ts` 不同時以非零值結束
- 每月跟著文件站的例行查證核對一次：執行 `node scripts/signing-keys.mjs --check`，有變就更新、開 PR，並看一下有沒有快到期的子金鑰。查證的 C2PA 信任清單與 PDF 簽章的 GRCA 憑證同時核對（`node scripts/c2pa-trust.mjs --check`、`node scripts/pdf-trust.mjs --check`，見「內容憑證的驗證」與「PDF 數位簽章的驗證」）。官方換主金鑰時腳本會停下來，要先讀過公告再手動改 `SIGNERS` 的指紋
- 測試用官方真正的簽章（`tests/helpers/signed/`）：Tor Browser 15.0.25 的 `sha256sums-signed-build.txt` 與簽章，以及 Tails 7.14 映像檔的簽章（只確認簽署的子金鑰在內建的公鑰裡）
