# 檔案處理與中繼資料

從 `AGENTS.md` 拆出來的說明。內文的「見上方」、「見下方」可能指到另一份文件，照 [AGENTS.md](../../AGENTS.md) 的「依工作先讀的文件」找段落的位置。

## 清除中繼資料支援的格式

格式的範圍參考 mat2（Tails 的 Metadata Cleaner 背後的工具），每種格式一個檔案，在 `src/tools/strip-metadata/index.ts` 登記。原則跟 JPEG 一樣：用白名單保留影像需要的部分，其他一律拿掉，不重新編碼。

| 格式 | 做法 |
|---|---|
| JPEG | 拿掉 APP 區段與註解，接在影像後面的資料一併拿掉，只把旋轉方向寫回去 |
| PNG | 保留影像需要的 chunk，文字、時間與 eXIf 拿掉 |
| HEIC、AVIF | 原地把 EXIF 與 XMP 換成空白的內容，顯示影像用不到的 box（動態照片的影片、C2PA 內容憑證、廠商的私有資料）改成同樣長度的 `free`、內容清成零，長度與結構不變。最後一個 box 之後的資料拿掉 |
| WebP | 拿掉 EXIF 與 XMP chunk，清掉 VP8X 的旗標，重算 RIFF 長度 |
| GIF | 拿掉註解與不認得的應用程式延伸，保留迴圈與色彩描述檔 |
| TIFF | 用白名單保留解碼需要的標籤，原地改寫 IFD，拿掉的標籤與 EXIF、GPS 子 IFD 的資料清成零 |
| SVG | 拿掉 metadata、註解與 inkscape、sodipodi 的元素與屬性（常帶著電腦上的路徑） |
| BMP | 沒有描述用的欄位，只拿掉檔尾的附加資料 |
| PNM | 拿掉 # 開頭的註解 |
| JPEG XL | 拿掉 Exif、xml、jumb、brob box |
| Word、Excel、PowerPoint（docx、xlsx、pptx） | 見下方「文件」 |
| LibreOffice（odt、ods、odp、odg） | 見下方「文件」 |
| PDF | 見下方「文件」 |
| MP3、M4A、MP4、MOV、WAV、AVI、FLAC、Ogg、Opus、MKV、WebM | 見下方「音訊與影片」 |
| ZIP、TAR、gzip、EPUB、種子檔、HTML | 見下方「壓縮檔與其他格式」 |

驗證時在本機用 Pillow 產生帶中繼資料的真實檔案，清除之後再用 Pillow 解碼，確認像素與原檔相同。

## 其他欄位的內容

檢查時找到的「其他程式自訂的欄位或識別碼」也列出名稱與內容（`src/tools/strip-metadata/preview.ts`），廠商的私有區段常藏著序號、帳號或裝置的識別碼。文字直接顯示，二進位資料抽出連續 4 個字元以上的可讀字串，抽不到就顯示開頭的 16 個位元組。同一種資訊的不同值逐行列出（`mergeFindings`），超過 8 個只列前 8 個。

## 文件

Office 與 LibreOffice 的文件都是 zip 包著一組 XML，`src/core/zip.ts` 用瀏覽器內建的 `DecompressionStream` 解壓縮，`src/core/xml.ts` 逐一讀出標籤，只改動規則指定的元素、屬性與文字，其餘照抄。重新打包時時間戳記統一成 1980-01-01，不寫附加欄位與註解，檔案的順序與壓縮方式維持原樣。

檔案放進暫存區就會解析，分頁的記憶體用完時暫存區會一起清空，所以解析時看的是實際的量，不採信檔案自己宣告的數字（2026-12-20 起）。解壓縮一律經過 `src/core/inflate.ts`，邊解邊累計，超過上限就中止：zip 的每個項目以中央目錄宣告的大小為上限、單一項目最多 256 MB、全部合計 512 MB、最多 2 萬個項目，清除時每個項目的資料不能互相重疊或跟中央目錄重疊（`checkLayout`，判斷格式與文件開啟前檢查不看這一項，重疊的 docx 仍然判斷成 docx），gzip 最多 512 MB，PNG 壓縮的文字欄位最多 4 MB。MP4 的樣本表（`sampleRanges`）要放得進自己的 box，每一格都要落在檔案裡、合計不超過檔案長度，最多 500 萬格。遮蔽保留拍攝資訊時（`rebuildExif`），複製的資料合計不超過原本的 EXIF。新增解析的格式時照同一個原則：宣告的筆數、長度先對照實際的位元組數，表格的大小不能讓配置的記憶體超過輸入的幾倍。

pdf-lib 自己解壓縮、也照檔案宣告的數字配置，沒有上限，所以讀 PDF 一律經過 `src/tools/strip-metadata/pdf-lib.ts`，不直接 `import "pdf-lib"`（2026-12-23 起）。那裡在載入時替它加上四種上限，超過時整份檔案當成壞的：每個位元組平均最多讀 32 次（正常的檔案最多約 6 次），物件串流解開之後合計最多 8 MB 加檔案長度的 20 倍，物件串流裡的物件不能互相重疊，其他串流解開之後單一個最多 128 MB。交互參照串流的內容 pdf-lib 讀完就丟掉，改成不解開。這些靠的是 pdf-lib 沒有公開的部分，升級 pdf-lib 時看 `tests/unit/pdf-limits.spec.ts`。

比對文字的正規表示式也要跟長度成正比。去掉結尾的字元寫成 `/(?<!x)x+$/`，少了前面的 `(?<!x)` 時，中間有一長串同樣的字就會從每個位置重新比對一次。`tests/unit/text-speed.spec.ts` 用重複的字各量一次，新增處理文字的功能時加進去。

文件開啟前檢查跟中繼資料的檢查一樣在 Worker 裡執行（`src/ui/doc-check-read.ts`，2026-12-23 起），卡住時結束 Worker，畫面上標成沒有完整檢查。Worker 擋得住卡住的檔案，擋不住記憶體用完，上面的上限不能省略。

放進暫存區時的檢查（判斷格式與找中繼資料）在 Worker 裡執行（`src/ui/parse.worker.ts`，呼叫端是 `src/ui/parse-client.ts`，2026-12-20 起），一個檔案一個 Worker。逾時從解析的程式載入之後才開始算（10 秒加上每 MB 0.5 秒，最多 120 秒，2026-12-20 維護者決定放寬：等待時頁面不會卡住，寧可多等），時間到就結束那個 Worker，檔案照樣放進暫存區，只判斷格式、標成沒有完成檢查（`Version.unchecked`）。畫面上寫「沒有完成檢查」，不寫「沒有中繼資料」。單獨按「清除」照樣可以，一次清除全部時不排進去，什麼都沒找到又可能再卡住的檔案，不讓整批停在那裡。使用統計記成 `tool-fail` 的 `tray`、`stalled`。Worker 建立不了、程式載入不了，或 20 秒內還沒載入完（第一次載入、網路慢）時，改在頁面裡檢查。檢查讀不下去時也標成沒有完成檢查：`unchecked` 是 `timeout`（逾時）、`error`（結構有問題）或 `unsupported`（加密、超過能處理的大小，`ToolError("unsupported")`），三種的說明分開寫，使用統計分別記成 `stalled`、`broken`、`unsupported`。各格式最上層的檢查遇到讀不下去的結構時丟出 `InspectFailed`（`src/core/tool.ts`），帶著出錯之前找到的部分。暫存區照樣列出這些部分，狀態寫「找到 N 項，沒有完成檢查」，清單下面說明檔案裡可能還有，清除照樣建議、一次清除全部也排進去。2026-12-20 以前這些檢查回傳空的結果，壞掉的檔案顯示「沒有中繼資料」。內嵌在文件與壓縮檔裡的檔案（`strip-metadata/index.ts` 的 `inner`）照原本的做法只取找到的部分，裡面一張壞掉的圖片不會讓整份文件標成沒有完成檢查。新增格式時，檢查讀不下去要丟出 `InspectFailed`，不要回傳空陣列。有些壞掉的檔案檢查讀得下去、清除時才失敗（例如只有開頭的 PDF），這種仍然顯示「沒有中繼資料」，按「清除」時會說明檔案有問題。

- Worker 擋不住記憶體用盡：在 Worker 裡用光記憶體時，Chromium 與 WebKit 的整個分頁一樣會當掉（超過上限的 ArrayBuffer 會丟出可以接住的錯誤，Firefox 則相反），所以上面的上限仍然要守
- 清除（`run`、`runLarge`）也在 Worker 裡執行（`runInWorker`，2026-12-20 起），交回 Blob。清除不設逾時：讀者按下的，大檔案本來就要一段時間。處理超過一秒半時，發起的那一處出現「停止」（`src/ui/StopButton.tsx`，用 `tray.stop()` 結束那個 Worker）：工具列表與「接下來」的清除、文件內容的選項、一次清除全部，視窗式外殼在狀態列。停止不算失敗：不記使用統計、不顯示錯誤，檔案維持原樣，焦點回到原本的按鈕。窄螢幕上工具卡片出現停止時，兩顆按鈕一起換到說明下面靠右（`.shelf-stop`），說明不會被擠窄。一次清除全部時按停止會結束整批，畫面寫出已經清除幾個。解析的程式載入之前出錯或太久，改在頁面裡清除，之後的錯誤不在頁面裡重來一次。視窗式外殼的預覽、查證、下載的軟體驗證、HEIC 的解碼與圖片裡的條碼也在同一個 Worker 裡執行（見「視窗式外殼」、「查證」、「下載的軟體驗證」、「HEIC」與「QR code 的內容格式」）。編輯畫面的解析還在頁面裡執行
- 清除在 Worker 裡時頁面不會卡住，讀者可以同時做別的事，`tray.ts` 照這幾條排好順序：清除一次只做一個，再按一次清除時排在後面。清除中的檔案被移除、暫存區被清空時，結束那個 Worker，結果不放回去。檢查還沒做完就清空暫存區時，結束正在檢查的 Worker，那一批檔案丟掉（`epoch`），畫面馬上不再忙碌，不必等到逾時（2026-12-21 起，原本最多要等 120 秒）。`busy` 算的是還在進行的檢查與清除的數量，全部做完才變回 false
- Worker 專用的 CSP：三種瀏覽器核心的模組 Worker 都套用 Worker 腳本回應的標頭，不是頁面的（2026-12-21 實測）。頁面的標頭多開了模型的下載來源、使用統計、表單與本機的語言模型，解析用的 Worker 都用不到，所以 nginx 對 `assets/parse.worker-*.js` 另外送一份（`vite.config.ts` 的 `WORKER_CSP`）：`default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'`，只能載入自己網域的程式、編譯 WebAssembly（libheif、zxing-wasm）與連到自己的網域，不能再建立 Worker。cross-origin isolation、nosniff 與快取的標頭跟其他檔案相同。標頭由建置產生（`deploy/nginx-worker-headers.conf`、onion 版的 `nginx-worker-headers-onion.conf`），拉取腳本換到 `/etc/nginx/snippets/gears-worker-headers.conf` 與 `gears-onion-worker-headers.conf`，`tools/nginx-gears.conf` 的兩個正規表示式 location 引用它們。預覽伺服器也對這個檔案送同一份（`workerHeaders`），瀏覽器測試在同一份限制底下執行，`tests/e2e/parse-worker.spec.ts` 檢查標頭。Worker 要連到新的地方時（例如之後把模型的 Worker 也分開），在這裡另外開，不要直接改成頁面那一份。改了 `WORKER_CSP` 或第一次上線時，舊的標頭會跟著回應存在三個地方：Cloudflare（`assets/` 照 nginx 的 `immutable` 快取）、讀者瀏覽器的快取與 service worker（預存時用不帶查詢字串的網址，打開 Worker 時 `ignoreSearch` 取用）。頁面建立 Worker 的網址帶著 `?n=`，那一條不會用到前兩者的快取，service worker 預存的那一份要等 `parse.worker-*.js` 的檔名改變才換。檔名的雜湊跟著它匯入的 chunk 變，不是每次部署都變，所以要清掉 Cloudflare 上目前那個網址的快取，再部署一個會改變 Worker 檔名的版本。2026-12-21 在 m6 上線：換上拉取腳本、加上兩個 location（備份在 `/etc/nginx/conf.d/anoninet.conf.bak-20261221-gears-worker-csp`）、清掉 Cloudflare 上 `parse.worker-D1wPMBeP.js` 的快取，接著用 libheif 釋放影像的修正換掉 Worker 的檔名2026-12-20 原本決定等 libheif、zxing 搬進 Worker 再做，兩者 2026-12-21 搬完
- Worker 的網址帶著頁面載入的時間與計數（`?n=`）：WebKit 在同一個分頁用同一個網址建立第二個 Worker 時會被 Cross-Origin-Embedder-Policy 擋下，重新載入頁面之後也算
- 測試：單元測試用 `createTray` 的第四、第五個參數注入假的檢查與清除（`tests/unit/tray-inspector.spec.ts`、`tray-runner.spec.ts`），瀏覽器測試把某個大小的檔案在 Worker 裡的結果攔下，模擬檢查或清除卡住（`tests/e2e/parse-worker.spec.ts`，逾時用 `window.__gearsParseTimeout` 縮短）

| 格式 | 拿掉或改寫 |
|---|---|
| docx、xlsx、pptx（`ooxml.ts`） | 文件摘要（作者、公司、時間、編輯時數）、自訂屬性與 `customXml`、預覽圖、印表機設定、敏感度標籤、數位簽章、Word 的 rsid 與文件識別碼、範本與合併列印來源、Excel 記下的存檔路徑、外部連結的路徑只留檔名，指向拿掉部件的關聯、`[Content_Types].xml` 與 `r:id` 一併修正。部件照關聯的類型與 `[Content_Types].xml` 找，不照檔名：.NET 的程式庫把核心屬性寫在 `package/services/metadata/core-properties/` |
| odt、ods、odp、odg（`odf.ts`） | `meta.xml` 清空、`settings.xml` 的印表機與資料庫設定、預覽圖、數位簽章、rsid，manifest 跟著更新，第一個檔案仍是不壓縮的 `mimetype` |
| PDF（`pdf.ts`） | 文件資訊、XMP、文件識別碼、PieceInfo、頁面的縮圖、數位簽章（沒有寫 `/Type` 的也算）與長期驗證的憑證（`/DSS`），重新寫出時只保留從文件目錄走得到的物件，增量更新留下的舊版本不會帶過去 |

三種格式都一樣的部分：

- 註解與追蹤修訂是讀者寫進去的內容，預設保留下來，作者改成 `Author`，時間拿掉或改成固定的值。檢查時列在「文件內容裡要留意的」，提醒讀者刪除的文字仍在檔案裡（`CONTENT_FINDINGS`，清除中繼資料的 `resolves` 不包含它們）
- 讀者可以在同一區勾選「刪除所有註解」、「接受所有追蹤修訂」，選擇透過 `RunOptions` 傳給清除工具，內嵌的文件照同樣的選擇處理。Word 接受修訂時，刪除的內容與格式修訂前的舊值整個拿掉，插入的內容拿掉標籤留下文字，刪除的表格列整列拿掉。Excel、PowerPoint 的註解連同 VML 方塊、討論串與作者清單一起拿掉。ODF 拿掉 `office:annotation` 與 `tracked-changes`。PDF 拿掉標記類的註解與彈出視窗，表單欄位不動
- 內文的個資（`body-pii`，#143，2026-11-19 起）：檢查 Office 與 ODF 文件時讀出內文的文字（`src/tools/strip-metadata/body-pii.ts`），用遮蔽與寫作習慣檢查同一套規則（`findPiiInText`）找電話、Email、身分證這類有固定格式的個資，列在「文件內容裡要留意的」，提醒讀者回到原本的軟體刪掉或換成代稱。工作台不改寫內文。OOXML 讀 `word/`、`ppt/`、`xl/` 底下 XML 的 `t` 與刪除的追蹤修訂（`delText`，仍然留在檔案裡），同一段拆成好幾個 run 時直接接起來（「0912-」、「345-678」），段落、儲存格之間斷開。ODF 讀 `content.xml` 與 `styles.xml`（頁首頁尾）裡 `text:p`、`text:h` 的文字。文件摘要、屬性值與 `customXml` 是中繼資料，另外列，不算內文。PDF 沒有做：pdf-lib 讀不出中日韓字型的文字，PDF 內文的個資用遮蔽的自動尋找（讀文字層）。人名、地址與單位名稱要等個資辨識模型（#139）
- 內嵌的圖片交給對應格式的處理程式，內嵌的 Office 文件也是，最多三層
- 加密的文件、有巨集的 Office 文件（docm 等）不處理

pdf-lib（MIT，相依的 pako、tslib 等也一起打包）壓縮後約 180 KB，打開 PDF 時才載入，授權全文在 `licenses/pdf-lib.txt`。透過 `src/tools/strip-metadata/pdf-lib.ts` 載入，建置出來的檔名才看得出用途。

單元測試用 `tests/helpers/documents.ts` 組出在各處都塞了秘密字串的文件，清除後逐一確認不在檔案裡、內文還在、套件內部的關聯前後一致。真實的檔案在本機用 python-docx、openpyxl、python-pptx 產生，再用 LibreOffice 轉成 ODF 與 PDF，清除之後用 LibreOffice 開啟並轉成 PDF，比對文字與原檔相同。

## 音訊與影片

手機錄的影片在 MP4、MOV 裡記錄拍攝位置、手機型號與系統版本，音樂與錄音的標籤記錄演出者、封面與編碼軟體。

| 格式 | 做法 |
|---|---|
| MP4、MOV、M4A（`mp4.ts`） | `udta`、`meta`、XMP 與廠商的 `uuid` 改成 `free`、內容清成零，`mvhd`、`tkhd`、`mdhd` 的時間清成零，計時的中繼資料軌（iPhone 的 `mebx`、GoPro 的 `gpmd`、Google 的 `camm`）每一格的資料清成零。字幕、文字與時間碼的軌保留，檢查時提醒內容沒有檢查（`other-track`）：空拍機與行車記錄器會把位置與時間寫成字幕 |
| MP3（`mp3.ts`） | 拿掉開頭的 ID3v2，檔尾的 ID3v1、APEv2 與 Lyrics3，只留音訊框 |
| WAV、AVI（`riff.ts`） | 用白名單保留需要的 chunk，其他的代號改成 `JUNK`、內容清成零，`JUNK` 原本的內容也清掉，RIFF 之後附加的資料拿掉 |
| FLAC（`flac.ts`） | 保留 STREAMINFO、SEEKTABLE、CUESHEET，標籤、封面、程式自訂的區塊拿掉 |
| Ogg Vorbis、Opus（`ogg.ts`） | 註解封包換成空白的，標頭重新分頁，後面每一頁重編序號、重算 CRC |
| MKV、WebM（`ebml.ts`） | `Tags`、標題、建立時間、軌道名稱換成同樣長度的 `Void`，`MuxingApp`、`WritingApp` 清成空字串，母元素的 CRC-32 重算 |

MP4、MOV、AVI、MKV 的影音資料位置記在索引裡，所以原地處理，檔案長度不變，影音資料一個位元都不動。各格式的標籤名稱不同，`media-tags.ts` 把它們對應到同一組資訊。附加檔案（MKV 的字型與封面）是內容，保留下來，檢查時另外提醒。

手機影片常有好幾 GB，超過瀏覽器一次能讀進記憶體的大小。超過 256 MB 的檔案（`LARGE_FILE`）不整個讀進來，暫存區只讀開頭判斷格式，交給有 `acceptsLarge` 的工具。目前只有 MP4、MOV、M4A 支援：中繼資料都在 mdat 以外的 box，`stripMp4Blob` 只讀那幾個 box 與計時中繼資料的那幾格，改好的部分跟原檔的其他片段組成新的 Blob，影音資料不經過記憶體。其他格式的大檔案，以及遮蔽、加密這類需要整個檔案的工具，畫面上說明目前沒有辦法處理。

檔案畫面用瀏覽器內建的播放器預覽，CSP 加上 `media-src blob:`，只能播放暫存區裡的檔案。播放器自己建立與收回網址，換版本時先讓播放器放掉網址，iOS 的 Safari 才不會去讀已經收回的網址。

單元測試用 `tests/helpers/media.ts` 組出各格式的測試檔。真實的檔案在本機用 ffmpeg 產生（帶標題、演出者、位置、封面），清除之後用 ffprobe 確認標籤不見，用 `ffmpeg -f md5` 比對解碼後的聲音與影像跟原檔相同。

## 壓縮檔與其他格式

| 格式 | 做法 |
|---|---|
| ZIP（`archive.ts`） | 重新打包：時間統一、不寫附加欄位（Unix 的使用者 ID、精確的時間）與註解。`__MACOSX`、`._` 開頭的檔案、`.DS_Store`、`Thumbs.db` 拿掉（macOS 的延伸屬性常帶著下載來源的網址，`Thumbs.db` 存著圖片的縮圖），裡面的照片、文件與影音一起清除。ProofMode 的照片與證明檔保留原樣（見「查證」的「ProofMode 的證明檔」） |
| TAR（`tar.ts`） | 擁有者改成 0 與空白、時間清成零，pax 延伸標頭只留檔名、連結、大小與稀疏檔的欄位，權限保留，系統檔拿掉，裡面的檔案一起清除 |
| gzip（`gzip.ts`） | 標頭的原始檔名、時間與註解拿掉，解壓縮之後交給裡面的格式（通常是 TAR）再壓縮回去 |
| EPUB（`epub.ts`） | OPF 的 metadata 只留書名、語言與識別碼，識別碼換成隨機的 UUID（有字型混淆時不換），目錄的作者、內文的 meta 與註解、`iTunesMetadata.plist` 拿掉，有 DRM 的不處理 |
| 種子檔（`torrent.ts`） | 只留 `info`、tracker 與 web seed，建立的程式、時間、註解與發布者拿掉。`info` 一個位元組都不動，種子的識別碼不變 |
| HTML（`html.ts`） | 註解（另存網頁時的 `saved from url=`）與不影響顯示的 meta 拿掉，script、style 裡的內容不動。一個位元組對一個字元讀寫（`src/core/bytes.ts` 的 `bytesToBinary`），Big5 與 UTF-8 的網頁都不會改壞。不能用 `TextDecoder("latin1")`：它其實是 windows-1252，0x80 到 0x9F 轉不回原本的位元組，UTF-8 的中文常有這段（2026-12-04 修正，信件的解析原本也是） |

ZIP 類的格式依序判斷：Office、ODF、EPUB，都不是才當成一般的壓縮檔。有巨集的 Office 文件與 ODF 範本不當成壓縮檔，免得只清了外殼、裡面的作者沒動。下載時壓縮檔沿用原本的副檔名（cbz、jar、tar.gz）。

CSS 沒有可靠的檔頭可以判斷格式，暫時不處理。

## HEIC

iPhone 預設拍出來的是 HEIC，在網頁上選照片時交出來的也是原本的 HEIC，不會自動轉成 JPEG。

- 中繼資料：`src/tools/strip-metadata/heif.ts` 解析 HEIF 的 box 結構，原地把 EXIF 與 XMP 換成空白的內容，長度與結構不變，所有瀏覽器都能用。最上層與 `meta` 裡的 box 用白名單（`KEPT_TOP`、`KEPT_META`，2026-12-22 起），不在名單上的改成同樣長度的 `free` box、內容清成零，C2PA 內容憑證（最上層的 `uuid`）也是這樣拿掉。原本用黑名單，動態照片按快門前後幾秒的影片會留在檔案裡，畫面還寫沒有中繼資料。`mime`、`uri` 這類描述用的 item，以及 `udes`、`crtt` 這類描述用的屬性也清掉。影像資料放在要清掉的範圍裡時停下來。`moov`（動態的 AVIF）照影片的做法清
- 動態照片的結構用公開的三星樣本確認過（ente/motion_photos 與 g0ddest/sm_motion_photo 的測試檔，2026-12-22）：Galaxy S22 系列放在 `mpvd`，S20 放在 `sefd`，後者另外有時間戳記與電信國碼。清除之後影像逐像素相同，exiftool 找不到影片。沒有找到 Pixel 的 HEIC 樣本
- 解碼：Safari 能直接顯示。Brave、Chrome、Firefox 不能，`decodeImage()` 在內建解碼失敗、而且檔案是 HEIC 時，才下載 libheif（`src/ui/heif-wasm.ts`，WASM 壓縮後約 490 KB）。預覽、遮蔽、讀取 QR code 與轉成 JPEG 都靠它
- 解碼在 Worker 裡執行（2026-12-21 起，`parse-client.ts` 的 `decodeHeifInWorker`）：解出的像素用 transfer 交回頁面，不多複製一份。一次只解一張（打開一張照片時預覽與自動讀條碼會同時要解碼，48 MP 解出來約 192 MB）。WebAssembly 載入完成、輪到那一張才開始計時，120 秒還沒解完就結束那個 Worker、當成解不開，逾時不照檔案大小算，壓縮得越好檔案越小，解碼的時間不會跟著變少。WebAssembly 有沒有被關掉仍在頁面先檢查，Worker 用不了時在頁面裡解碼。每次解碼換一個 Worker、重新編譯 libheif，2026-12-21 在 Apple M5 Pro 的 Chromium 量查證 20 張 4032 × 3024 的 HEIC，從 5.5 秒變成 6.4 秒，一張 8064 × 6048（48 MP）的照片從選檔案到預覽出現約 8 秒。libheif 在頁面與 Worker 各打包成一個獨立的檔案
- 授權：libheif 與 HEVC 解碼器 libde265 都是 LGPL-3.0。原封不動使用，打包成獨立的檔案，跟工作台的程式分開，授權與原始碼來源寫在 `licenses/libheif.txt`
- CSP：編譯 WebAssembly 需要 `script-src` 加上 `'wasm-unsafe-eval'`，它不會開放 JavaScript 的 `eval`
- 遮蔽與轉檔的輸出是 JPEG，瀏覽器裡沒有辦法編碼 HEIC

## 縮成常見尺寸

清掉中繼資料之後，照片的原始解析度（例如 4032×3024）與相機的壓縮設定（量化表、色度取樣）仍然跟手機的機型有關（`src/tools/blend/`，畫面在 `src/ui/BlendEditor.tsx`）。讀者選長邊 2048、1600 或 1280 像素，等比縮小、用固定的 JPEG 品質 85 重新壓縮，這兩項就跟大多數人分享的照片一樣。另外做成一個工具、不併進清除中繼資料：縮小會降低畫質，要由讀者決定。

- 接受 JPEG、HEIC、AVIF、WebP。截圖（PNG）轉成 JPEG 會讓文字糊掉，不接受
- 每次最多縮一半，最後一步再縮到目標尺寸（`downscaleSteps`），一次縮小太多會產生鋸齒。比目標小的不放大，只重新壓縮
- 輸出一律是 JPEG，旋轉方向由解碼器套用在像素上，中繼資料不會帶過去
- 畫面上寫明限制：縮小能減少、不能消除感光元件的雜訊特徵（同一台相機的照片仍然可能被比對出來），畫面內容不會改變，Brave 會在輸出的像素加入防指紋的細微變化
- 讀不到 canvas（Tor Browser）時不輸出，接上 `canvas-access.ts`

## 列印文件的追蹤點

很多彩色雷射印表機在每一頁印上肉眼幾乎看不到的淡黃色小點，編著印表機的序號與列印的時間，紙本掃描或翻拍交出去時會跟著過去（`src/tools/print-dots/`，畫面在 `src/ui/PrintDotsEditor.tsx`）。接受照片與 PDF。

- 只看黃色：用「紅綠兩色比藍色亮多少」畫成灰階，黑色的字變成白色，淡黃色的小點變成看得到的深色圖案，讀者放大看是不是規則排列的小點。紙張本身常帶一點點黃，差距在 4 以內的當成白色
- 淡黃色的判斷（`isFaintYellow`）：紅綠都在 190 以上、藍色在 140 以上、紅綠比藍色亮 12 以上、紅綠相差不超過 40。螢光筆那種飽和的黃色藍色很暗，不算。淡黃色超過畫面的 15% 時比較可能是光線讓整張紙偏黃，畫面上改成建議轉黑白（`judge`）
- 去掉淡黃色：淡黃色的像素改成白色，其他顏色不動。轉成黑白：Otsu 法找門檻（限制在 100 到 200），淡黃色比門檻亮，一起變成白色。照片與彩色的圖會變成黑白，畫面上寫明
- 圖片轉黑白一律輸出 PNG，PNG、GIF、BMP 輸出 PNG，其他輸出 JPEG。重新編碼之後原檔的中繼資料一併拿掉
- PDF 沿用遮蔽的 `buildRedactedPdf`，`transform` 在每一頁畫成圖片之後處理像素，輸出只有圖片
- 不解碼點陣代表的序號與時間，那是追查文件來源用的。只處理黃色的點，黑白印表機與部分新型號用的是其他方式，畫面上寫明沒看到不代表沒有追蹤
- 讀不到 canvas（Tor Browser）時原圖照樣顯示，不判斷也不輸出，讀者允許之後按「只看黃色」或「套用」再讀一次
- 測試用 canvas 畫一張有黑字、螢光筆與每 16 像素一個淡黃點的頁面（`tests/e2e/print-dots.spec.ts`）

## 選擇 PDF 的頁面

只留下讀者勾選的頁面（`src/tools/pdf-pages/`，畫面在 `src/ui/PdfPagesEditor.tsx`）。用 pdf-lib 把選中的頁面複製到一份新的 PDF，頁面上的文字、圖片與註解保留原樣，文件資訊、XMP、書籤、附件、表單設定與結構標記掛在文件目錄上，不會帶過去。

pdf-lib 複製頁面時，頁面引用到的東西會一路複製過去，直接複製會把沒選的頁面帶進新檔：

- 連到其他頁的連結、跳頁動作、註解的 `/P` 與 `/IRT`、表單元件的 `/Parent`（欄位底下掛著其他頁的元件，外觀裡有填好的值），都會把另一頁整頁帶過來。複製之前在原檔裡拿掉這些參照：連結只留網址（`URI`），其他動作與頁面的 `/AA`、`/B` 一律拿掉，表單元件跟欄位脫鉤，不能再填寫，畫面上的內容照樣顯示
- 很多產生器讓所有頁面共用一份 `Resources`，裡面有只在別頁用到的圖片與字型。每一頁換成一份新的 `Resources`，只留這一頁的內容串流用到的名稱，沿用頁面資源的表單 XObject、圖樣與 Type 3 字型裡用到的也算。表單 XObject、註解的外觀、圖樣、透明度的遮罩與 Type 3 字型可以有自己的 `Resources`，也可能指到整份文件共用的那一份，`prunePage` 從頁面往下走，遇到就照它自己的內容換成只留用到的（2026-12-22 起，原本只處理頁面那一層）。內容串流解不開時停下來（`ToolError("unsupported")`），判斷不了用到哪些資源，就不交出可能帶著其他頁內容的檔案

複製之後從新檔的文件目錄走一遍，出現頁面樹以外的頁面就放棄這次的結果。還有一種擋不掉：Chromium、LibreOffice 這類產生器讓整份文件共用一組子集字型，字型裡的字形與字碼對照表（ToUnicode）含有每一頁用到的字，複製頁面時整組帶過去，其他頁用過哪些字（沒有順序與位置）就留在新檔裡。重新產生子集字型需要另外的函式庫，所以只偵測選中與拿掉的頁面有沒有共用字型，有的話在處理報告裡提醒，並提供「轉成圖片」的選項：沿用 PDF 遮蔽的 `buildRedactedPdf`，只畫選中的頁面，字型與文字層都不帶過去。

- 縮圖用 pdf.js 畫（長邊 240 像素），捲進畫面才畫，長的文件不會一打開就把每一頁都畫一次
- 縮圖太小看不清內容，每張縮圖有「放大」按鈕，用 `<dialog>` 顯示那一頁的大圖（長邊 2400 像素，預設依對話框寬度縮放），在對話框裡可以換頁、勾選，方向鍵也能換頁。手機的對話框只有三百多像素寬，另有「再放大」切換成兩倍寬（不超過畫出來的像素，也不比符合寬度小），左右捲動
- 處理報告的字串裡有 `{n}` 時（例如「沒有選的 {n} 頁」），`ReportView` 直接帶入數量，不另外附上「N 個範圍」
- 頁面上的作者這類中繼資料（頁面的 XMP）跟著頁面過去，處理完再用清除中繼資料，畫面上寫明。排版軟體的私有資料（`PieceInfo`，可能放著整份文件）、頁面縮圖（`Thumb`，可能是修改之前的樣子）與分色資訊直接拿掉
- 2026-12-22 用 macOS 與應用程式內附的 207 份多頁 PDF 確認：都能選頁，抽 160 份比對選頁前後那一頁的畫面（poppler，40 DPI），全部相同。裡面沒有一份讓好幾個表單共用同一份 `Resources`，這些多半是說明與授權文件，排版軟體匯出的檔案還沒有量過

單元測試（`tests/unit/pdf-pages.spec.ts`）組出三頁共用 `Resources`、各頁有自己的圖片、第一頁有各種連到第二頁的參照的 PDF，確認只留一頁時其他頁的字、圖片、表單的值、作者與書籤都不在新檔裡，也確認有其他沒清掉的參照時檢查會擋下。本機另外用 Chromium 列印的 PDF（頁內連結、書籤、結構標記、只在第二頁的圖片）驗證過，圖片沒有跟過去，共用字型的提醒也正確出現。

## 影片的關鍵影格

收到影片要查證時，常見的做法是擷取幾個畫面做反向圖片搜尋，找出影片原本的出處，現有的線上工具多半要先上傳影片。這裡在瀏覽器裡挑出畫面明顯不同的幾格，讀者勾選之後加進暫存區（檔名 `frame-1-05.3.jpg`，不沿用影片的檔名），用哪個搜尋服務由讀者決定，工作台不連到任何服務。畫面上提醒反向圖片搜尋要把圖片上傳給該服務，有人臉或個資時先遮蔽。純邏輯在 `src/tools/video-frames/`（有單元測試），擷取在 `src/ui/video-frames.ts`，畫面在 `src/ui/VideoFramesEditor.tsx`。

- 還沒選檔案的畫面，在使用方式上面說明只有截圖時怎麼找出處（`src/ui/ScreenshotHelp.tsx`，`frames.shot.*`，2026-12-27 起）。這一頁從搜尋進來的人多半搜「以图搜视频」這類詞、用手機、手上只有截圖，工具卻要先有影片檔，2026-12-19 到 12-25 簡體版 69 次造訪只有 7 次完成。Google 的操作步驟與「圈得小一點，結果會更準」照 Google 的說明頁（support.google.com/websearch/answer/1325808）寫，其他服務只提名稱。建置時寫進 HTML 的內容也有這一段，改步驟時不必另外改
- 在這一頁選了圖片時，檔案畫面的檔名下面留著同一段說明，開頭改成這是圖片、挑畫面要有影片檔（`frames.shot.picked.*`，2026-12-31 起），按鈕直接用選好的那張圖打開遮蔽。原本選了圖片會換成一般的檔案畫面，說明跟著消失，也沒有交代這個工具只收影片。2026-12-03 到 12-30 簡體版加入的 165 次檔案有 134 次是圖片。從影片挑出來的影格也是圖片，不顯示這一段。不做裁切：手機與搜尋服務都能自行圈選範圍。這一段沒有另外的統計事件，讀者有沒有找到出處，統計看不出來
- 不用影片檔裡標記的 I 影格：編碼器多半每一兩秒放一格，跟畫面有沒有換沒有關係。改成比對畫面：最多取樣 240 個時間點（間隔至少 0.5 秒），每個時間點畫成 32 × 32 的灰階，跟上一格留下的畫面平均差 24 以上才留，慢慢移動的鏡頭累積夠多也會留一格。單一顏色的畫面（黑幕、淡入淡出）略過。超過 16 格時留差距最大的。只找到一格時（畫面幾乎不動）平均補到 4 格，找到兩格以上就不補，補進來的會是同一個場景的重複畫面
- 挑法是比對整張畫面的平均變化，適合剪輯過、會換鏡頭的影片。監視器這類背景不動、只有一小塊在變的影片，有動靜的那一段常常挑不到（一個人占畫面一成走過，平均差距只有 8 左右），晃動很大的手機影片則會從同一個場景挑出好幾格。畫面上收在「適合哪些影片」裡說明（`frames.when.*`），平均補格時（`pickFrames` 的 `evenly`）另外說明這幾格是平均挑的。要支援監視器畫面需要另一種判斷方式（背景比對、分區塊、密集抽樣），跟找出處的用途不同，還沒有做
- 用瀏覽器的 `<video>` 解碼，從 Blob 的網址讀，幾 GB 的影片也不必整個讀進記憶體（`acceptsLarge`）。擷取的畫面長邊最多 1920 像素，重新編碼成 JPEG，不帶任何中繼資料
- 跳轉之後用 `requestVideoFrameCallback` 等新的畫面出來才畫（最多 0.5 秒）。Firefox 偶爾在 `seeked` 之後畫出來的還是上一格，整個場景會被漏掉，擷取的畫面也跟標示的時間對不上
- MediaRecorder 錄的 WebM（瀏覽器的螢幕錄影常是這種）沒有索引，Firefox 跳轉之後畫面不會更新，取樣到的全是第一格。取樣的畫面幾乎都一樣時，改成以 16 倍速從頭播放、依序取樣，挑出來的畫面也一樣播放擷取。畫面真的不動的影片也會走到這裡，所以只在 2 秒到 30 分鐘的影片這樣做。播放 15 秒都沒有前進就當成播不了
- 瀏覽器播不了的格式（AVI、Firefox 的 HEVC）畫面上說明，建議轉成 MP4（H.264）
- 要讀 canvas 的像素，Tor Browser 讀不到時說明，讀者按「再試一次」時在點擊的當下讀一次，網址列才會跳出詢問
- 測試影片不進 repo：`tests/global-setup.ts` 有 ffmpeg 時產生紅、綠、藍三個場景的 H.264 MP4 與 VP8 WebM，另外在頁面裡用 MediaRecorder 錄一段沒有索引的 WebM。Linux 版的 WebKit 少了 GStreamer 的外掛時，跳轉正常、畫到 canvas 卻全是黑的，`canPlayType` 也照樣回報可以，所以測試先實際畫一格確認，畫不出來就略過。iPhone 與 Safari 上的擷取要在實機確認

## 文件開啟前檢查

有些 Word 與 PDF 被做成一打開就連到外面（遠端範本、外部圖片、打開時執行的動作），寄件的人就知道誰在什麼時候、從哪個 IP 打開。記者與公民團體收到不明來源的文件時最需要先確認這件事（`src/tools/doc-check/`，畫面在 `src/ui/DocCheckEditor.tsx`）。只讀檔案的結構，不打開、不執行、不連線，列出的是檔案裡寫了什麼。

| 格式 | 打開時會連線 | 會執行的程式 | 內嵌 |
|---|---|---|---|
| Word、Excel、PowerPoint（含有巨集的 docm、xlsm、pptm） | 外部關聯的遠端範本、圖片、頁框、物件、外部連結與合併列印來源，`INCLUDEPICTURE`、`INCLUDETEXT`、`LINK` 欄位裡的網址，Excel 的網頁查詢與資料庫連線，`WEBSERVICE`、`IMAGE`、`IMPORTDATA` 這類公式 | VBA 與 Excel 4.0 的巨集表、ActiveX、DDE 欄位與 `ddeLink` | `embeddings/`、OLE 連結（`oleLink`）、其他舊版 Office 格式的部件 |
| LibreOffice | 連結的圖片、物件、表格、章節來源與範本，會抓網路內容的公式 | `Basic/`、`Scripts/`、綁在文件事件上的巨集，DDE | `Object N/` |
| PDF | 打開時執行的動作（`OpenAction`、文件與頁面的 `AA`、註解在頁面打開或看得到時的觸發）裡的網址、送出表單與遠端檔案，打開時執行的 JavaScript 裡的網址，內容放在外面的圖片與串流 | JavaScript（文件層級的名稱樹、各種動作，不在頁面上的表單欄位，以及沒有被引用、但檔案裡還有的）、開啟其他程式（`Launch`）、XFA 表單 | 附件（`EmbeddedFiles`、檔案附件註解）、多媒體 |
| HTML、SVG | 外部的圖片、頁框、樣式、字型、背景、自動轉址、CSS 的 `url()`、`@import` 與 `image-set()` | `script`、`on*` 屬性、`javascript:` 網址 | |
| RTF（只檢查一部分） | 欄位（`fldinst`）、遠端範本（`\*\template`）、圖形的外部圖片，連結或自動更新的物件資料裡的網址 | DDE 欄位、打開時自動更新的物件（`\objupdate`、`\objautlink`）、物件裡的 VBA | `\object` |

- 連結（點了才會連）另外收在可以展開的清單，依網域分組（`groupByHost`，主機名稱小寫、拿掉開頭的 `www.`），網域依出現次數排序，展開看完整網址與各自的次數。同一個連結在文件裡出現好幾次時只列一次、記下次數（`CheckItem.count`）。網路芳鄰路徑（`\\主機\分享`）另外提醒：Windows 連過去時會自動送出帳號名稱與密碼的雜湊值
- PDF 可以轉成安全的 PDF：沿用遮蔽的 `buildRedactedPdf`，每一頁畫成圖片再組回去，做法跟 Dangerzone 相同，原檔的程式、連結、表單與內嵌的檔案都不會留下。Office 文件要轉成圖片需要 LibreOffice 的 WebAssembly 版，體積很大，先只寫說明（保護檢視、不要按啟用內容、離線打開或用 Dangerzone）
- Office 與 LibreOffice 的外部位址由 `externalTarget` 判斷（2026-12-22 起）：會連線的寫法很多，所以只略過確定留在本機或文件裡的（相對路徑、磁碟機代號、本機的 `file:`、`mailto:` 這類），其他的都列出，不看 `TargetMode` 寫的是什麼。認不得的連線方式原樣顯示、標成 `unknown`，畫面上寫明。PDF 也用這一份，HTML 用 `markup.ts` 的 `webTarget`
- `checkDocument` 不丟出例外（2026-12-22 起）：讀不下去時留著已經找到的，標成 `partial`（`encrypted` 加密、`broken` 結構有問題、`limited` 這種格式只檢查得到一部分）。壓縮檔裡的檔案逐個解開，一個部件讀不下去時其他的照樣檢查，編碼不是 UTF-8 的照 BOM 與檔案自己寫的編碼讀（`decodeLoose`）。沒有找到、又沒有完整檢查時，標題寫沒有辦法完整檢查、用留意的提示框，不寫沒有找到。工具列表（`doc-incomplete`）與查證（`doc-unchecked`）用 `summarizeCheck` 的數量，也會提醒。加密的 PDF 看得到有哪些動作，網址這類字串是亂碼、不顯示，沒有找到時工具列表與查證不提醒。物件串流也加密的 PDF（多數新的軟體這樣寫）pdf-lib 完全讀不了，結果是 `broken`
- 檢查的部件照 `[Content_Types].xml` 裡是 XML 的，不只看副檔名
- RTF（`src/tools/doc-check/rtf.ts`）的寫法很多變，認得的只是一部分，結果一律是 `limited`。舊版 Office（`ole`，`src/core/ole.ts`）與設了開啟密碼的 Office 文件是同一種容器，開啟前檢查不支援，檔案畫面用留意的提示框說明，建議請對方改傳 PDF 或用 Dangerzone，查證也列在需要留意的地方。`.msi`、`.msg` 也是同一種容器，照樣當成無法辨識的檔案
- 格式判斷另外認得：檔頭出現在前 1024 個位元組裡的 PDF，以及沒有 doctype、開頭是常見標籤的網頁
- Word 的欄位可以一層包一層，每一層各自判斷（`field.ts` 的 `FieldStack`，2026-12-22 起）。裡層的結果接進外層的指令再看一次，網址可以這樣拼出來：`QUOTE` 取引數，其他欄位取存檔時留下的結果，看不到完整的位址時列出指令本身
- PDF 的名稱可以寫成 `#xx`，pdf-lib 只解開大寫的，載入之後由 `normalizeNames` 換成解開的名稱。最後走遍每一個物件，補上沒有引用到的動作與外部的串流
- 同一個編號的物件可以出現好幾次，pdf-lib 照檔案的順序只留最後一份，閱讀器照交互參照表用的可能是前面那一份。`loadPdf` 留下被蓋掉的物件，裡面打開時的動作與程式跟現在這一版不同時，列在「檔案裡有、但目前的版本沒有用到的」（`replaced`），標題寫沒有辦法完整檢查。一般改過幾次的 PDF 也會有被蓋掉的物件，所以跟確定的發現分開，舊的連結不列
- HTML 與 SVG 照 HTML 標準的規則掃描（`html-scan.ts`，不建立文件樹，只掃一次），屬性值的實體、CSS 的跳脫先解開，網址照瀏覽器的規則整理（前後的空白與中間的換行拿掉、反斜線當成斜線、`<base href>` 指到外面時接上相對路徑）。Outlook 的條件註解、`srcdoc` 與 SVG 自己定義的實體也看。信件的內文共用同一套，電子報常用的 `background` 因此也會列出
- 掃描都是線性的，檔案重複同樣的內容不會讓時間成平方增加，單元測試有量。新增規則時不要在迴圈裡從目前的位置一路找到檔案結尾
- 程式分成 `common.ts`（找到的項目、位址的判斷）、`field.ts`（Word 欄位，RTF 共用）、`markup.ts` 與 `html-scan.ts`（HTML 與 SVG）、`rtf.ts`，Office、LibreOffice 與 PDF 在 `index.ts`
- 還沒確認的：這些寫法在 Word、Excel 與 LibreOffice 裡實際會不會連線。2026-12-22 用 LibreOffice 26.8 的命令列轉檔試過，連一般寫法的外部圖片都不會去抓，要用圖形介面或 Office 另外確認
- 有巨集的 Office 文件判斷成 `docm`、`xlsm`、`pptm`，清除中繼資料不接受，只清外殼、巨集原樣留著不妥。`src/core/documents.ts` 只看得到檔名，`src/core/ooxml-macro.ts` 接著解開 `[Content_Types].xml` 與主要文件的關聯判斷（`refineOoxml`，放進暫存區時與處理內嵌的文件時都會執行），文件開啟前檢查與清除用同一份依據（`macroParts`）。舊版 Office 格式的部件裡有 VBA 時，開啟前檢查也列成巨集
- 畫面上寫明「沒有找到不等於一定安全」：實際的行為要看打開的軟體與設定，程式也可能用認不出的方式連線
- 其他地方連過來：信件檢查與查證的附件、查證的檔案卡片遇到可以檢查的文件時，有「開啟前檢查」的按鈕（`src/ui/doc-check-link.ts`，附件先加進暫存區，再把網址換成 `/gears/doc-check/`）。查證也會執行一次檢查，打開時會連線或含有程式的文件列在需要留意的地方（`doc-connects`、`doc-code`）
- 信件 HTML 內文顯示時會載入的外部圖片與樣式（常是追蹤用的 1×1 圖片）用同一套 HTML 的判斷找出來（`remoteResources`），信件檢查另外列一區、加上提醒，不算進信裡的連結，查證也列在需要留意的地方（`email-remote-content`）
- 測試用的文件與信在 `tests/helpers/tracked-docs.ts`，網域用 `example.*`
