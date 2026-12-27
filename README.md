<a id="zh-tw"></a>

# gears

**正體中文** | [English](#en)

anoni.net Gears 檔案工作台結合兩件事：可以在本機使用的工具，以及用開源模型加強的功能。檔案在瀏覽器裡處理，第一次開啟之後也能離線使用。

Gears 處理要交出去的檔案：清除照片與文件的中繼資料、遮蔽畫面上的個資、加密之後再傳送。收到檔案時，也能整理出可以查證的線索。由[匿名網路社群 anoni.net](https://anoni.net/) 維護，網址是 <https://anoni.net/gears/>，用 Tor Browser 開啟 onion 版 <http://gears.anoninetru5tflukgfaehun7q6khowgmymcff3gtk5oyesqazhmfxtyd.onion/>。

第一版的工具：

- 清除照片的拍攝位置、手機型號與拍攝時間（JPEG、PNG、HEIC、WebP、GIF、TIFF 等）
- 清除 Word、Excel、PowerPoint、LibreOffice 文件與 PDF 的作者、公司、印表機與電腦上的路徑
- 清除手機影片的拍攝位置與手機型號，以及音樂與錄音的標籤與封面（MP4、MOV、MP3、WAV、FLAC、Ogg、MKV 等）
- 清除壓縮檔裡每個檔案的時間與擁有者、macOS 與 Windows 留下的系統檔，裡面的照片與文件一起清（ZIP、TAR、tar.gz），以及電子書、種子檔與另存的網頁
- 把 iPhone 的 HEIC 照片轉成 JPEG
- 遮蔽截圖與 PDF 上的名字、頭像與電話，可以自動找人臉與電話、Email 這類個資，也可以選擇保留拍攝資訊。PDF 遮蔽後每一頁轉成圖片，框起來的文字不會留在檔案裡
- 把照片縮成分享時常見的尺寸、用一般的參數重新壓縮，原始解析度與相機的壓縮設定不再透露手機機型
- 找出掃描或翻拍的紙本文件上，彩色雷射印表機印的淡黃色追蹤點，去掉淡黃色或轉成黑白
- 只交出 PDF 的其中幾頁，其他頁連同連到它們的連結、書籤與文件資訊一起拿掉
- 查證收到的檔案：雜湊值、時間線、裝置、作者與編輯痕跡，比對檔案之間的矛盾，PDF 的舊版本可以比對差異，匯出查證紀錄
- 影片的關鍵影格：從收到的影片挑出畫面明顯不同的幾格，存成圖片，拿去做反向圖片搜尋，找出影片原本的出處
- 文件開啟前檢查：打開收到的 Word、Excel、PowerPoint、PDF 之前，列出打開時會連到外面的位址、巨集與 JavaScript，PDF 可以轉成只有圖片的安全版本
- 下載的軟體驗證：用官方的簽章確認下載的 Tor Browser 與 Tails 沒有被改過，不必安裝 GnuPG
- 信件檢查：貼上原始郵件，看寄件驗證有沒有通過、實際的寄件網域、回覆地址有沒有被換掉，信裡的連結交給網址檢查
- 把錄音或影片的聲音轉成帶時間的逐字稿，支援華語、台語、粵語、英語、日語、韓語，以及東南亞與南亞的多種語言，可以分辨說話者，下載 TXT 與 SRT 字幕
- 寫作習慣檢查：找出表情符號、語助詞、中英夾雜與地區用語這類會讓人認出作者的寫作習慣
- 用密語或 age 公鑰加密任何檔案或一段文字，以及解密，也可以產生自己的 age 金鑰
- 面對面傳送：兩台裝置連上同一個 Wi-Fi 或手機熱點，互掃 QR code 配對，用 WebRTC 直接傳暫存區的檔案，不經過任何伺服器
- 遠端傳送：產生一個連結交給不在身邊的人，傳送暫存區的檔案，連上之後也能互傳文字訊息、視訊通話。內容在兩端之間加密，經過社群的中繼伺服器或 Cloudflare 的 TURN 中繼，各自經過哪裡寫在[伺服器說明](https://anoni.net/gears/remote-server/)，onion 版不提供視訊通話
- 寄放檔案：對方不會同時在線上時，把檔案加密之後寄放在社群的 [Send](https://send.anoni.net/)，產生下載連結交給對方，可以選擇下載的次數與保存的時間，最長 7 天，一次最多 255 MB
- 網址檢查：比對 165 反詐騙的停止解析清單、標出真正的網域、清除追蹤碼
- QR code 的產生與讀取：文字、Wi-Fi、聯絡資料、活動、位置、Email、電話與簡訊，讀取時拆成欄位，也讀得出登機證、商品條碼、台灣的電子發票、Tor bridge、VPN 設定與付款碼，有風險的另外提醒
- 密語與密碼產生器
- 一次清除多個檔案，下載成一個壓縮檔
- 範例：沒有檔案也能試用或展示，有帶拍攝位置的照片、手機設定的截圖、打開時會連線的 Word、釣魚信、改過金額的 PDF 與 22 種 QR code 與條碼，內容都是假的
- 練習：把清除中繼資料、遮蔽、加密與面對面傳送串成三項練習，工作坊照著帶，課後也能自己重做，附可以列印的勾選卡
- 第一次開啟之後可以離線使用
- 介面有正體中文、簡體中文與英文

已經上線的小工具在[文件站的小工具區](https://anoni.net/docs/utils/)，兩邊各自開發。

## 原則

- 檔案一律在你的瀏覽器裡處理，不上傳到伺服器處理。要傳送時先加密，經手的伺服器只取得密文
- 每個工具不靠模型也能完成基本的功能。開源模型負責加強，例如找出畫面上的人臉與個資、把錄音轉成逐字稿，找到的結果由你確認，不自動套用
- 用到的模型都是權重公開、授權可以跟 Gears 一起散布的開源模型，鎖定版本並比對檔案的雜湊值，優先從社群自己的網域下載。要從 Hugging Face 下載時，先告知對方看得到你的 IP 位址
- 加密、簽章驗證、金鑰與密語產生這類需要確定結果的工具，不加入模型
- 需要連網的功能在畫面上標示，並寫明送出了什麼
- 使用統計只記工具的使用次數，送到社群自架的 Umami，不含檔案、檔名與你輸入的內容，可以在頁尾關掉。瀏覽器的 Do Not Track 與 Global Privacy Control 一律遵守
- 以 Chrome、Brave、Firefox 的能力設計，iPhone 的 Safari 另外調整模型的參數，Tor Browser 保證一般的功能可以使用（見 [AGENTS.md](./AGENTS.md) 的「支援的瀏覽器」）

會連到哪裡、經過的服務與社群的伺服器記下什麼（包括存取紀錄裡的 IP），完整寫在[隱私說明](https://anoni.net/gears/privacy/)。

## 開發

```bash
npm install
npm run dev   # http://localhost:5173/gears/
npm test
```

開發與測試的細節見 [AGENTS.md](./AGENTS.md)。

## 授權

程式碼以 [MIT](./LICENSE) 授權。密語的字詞表來自 [asian-diceware](https://github.com/anoni-net/asian-diceware)，以 CC BY 4.0 授權。工具的圖示來自 [Material Design Icons](https://pictogrammers.com/library/mdi/)。HEIC 的解碼器來自 [libheif-js](https://github.com/catdad-experiments/libheif-js)（libheif 與 libde265，LGPL-3.0），原封不動使用。PDF 的解析與寫出用 [pdf-lib](https://github.com/Hopding/pdf-lib)（MIT），PDF 遮蔽時用 [pdf.js](https://github.com/mozilla/pdf.js)（Apache-2.0）把每一頁畫成圖片。遮蔽的自動尋找用 [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) 與 [onnxruntime-web](https://github.com/microsoft/onnxruntime)（MIT），以及 [Tesseract.js](https://github.com/naptha/tesseract.js)（Apache-2.0）。逐字稿用 [Transformers.js](https://github.com/huggingface/transformers.js)（Apache-2.0）、Whisper 模型與 [opencc-js](https://github.com/nk2028/opencc-js)（MIT）。寄放檔案的加密（`src/tools/drop-off/send-crypto.ts`）改寫自社群的 [Send](https://github.com/anoni-net/send)，這個檔案維持 MPL-2.0。授權全文在 [licenses/](./licenses/)。

---

<a id="en"></a>

# gears

[正體中文](#zh-tw) | **English**

anoni.net Gears combines two things: tools you can use on your own device, and features strengthened by open-source models. Files are processed in your browser, and Gears keeps working offline after the first visit.

Gears handles the files you are about to hand over. It strips metadata from photos and documents, redacts personal details on screen, and encrypts files before they are sent. For files you receive, it lays out leads you can verify. Maintained by the [anoni.net community](https://anoni.net/) at <https://anoni.net/gears/>. In Tor Browser, use the onion version at <http://gears.anoninetru5tflukgfaehun7q6khowgmymcff3gtk5oyesqazhmfxtyd.onion/>.

Tools in the first version:

- Strip location, device model and capture time from photos (JPEG, PNG, HEIC, WebP, GIF, TIFF and more)
- Strip authors, company, printer and local file paths from Word, Excel, PowerPoint, LibreOffice documents and PDF
- Strip location and device model from phone videos, and tags and cover art from music and recordings (MP4, MOV, MP3, WAV, FLAC, Ogg, MKV and more)
- Strip timestamps, owners and macOS/Windows system files from archives (ZIP, TAR, tar.gz), cleaning the photos and documents inside, plus e-books, torrent files and saved web pages
- Convert iPhone HEIC photos to JPEG
- Redact names, avatars and phone numbers in screenshots and PDFs, with automatic detection of faces and personal details such as phone numbers and emails, and an option to keep capture details. A redacted PDF has every page turned into an image, so the covered text does not stay in the file
- Shrink a photo to a size commonly used for sharing and recompress it with ordinary settings, so the original resolution and the camera's compression no longer point to the phone model
- Find the faint yellow tracking dots that colour laser printers leave on a scanned or photographed page, and remove the yellow or turn the page black and white
- Hand over only some pages of a PDF. Other pages are removed, along with links to them, bookmarks and document info
- Verify files you received: hashes, a timeline, devices, authors and editing traces, with contradictions between files flagged, earlier PDF versions compared, and a verification record to export
- Video keyframes: pick out the frames that clearly differ in a video you received and save them as images for a reverse image search, to trace where the video came from
- Check a document before opening it: list the external addresses, macros and JavaScript that a Word, Excel, PowerPoint file or PDF reaches for when opened, and turn a PDF into a safe image-only copy
- Verify downloaded software: check a Tor Browser or Tails download against the official signature, without installing GnuPG
- Read an email: paste the original message to see whether it passed sender authentication, the real sending domain, and whether the reply address was swapped, with links handed to the link checker
- Turn the audio of a recording or video into a timestamped transcript in Mandarin, Taiwanese Hokkien, Cantonese, English, Japanese, Korean and many Southeast and South Asian languages, telling speakers apart, downloadable as TXT or SRT subtitles
- Writing habit check: find emoji, sentence particles, mixed English, regional words and other writing habits that can reveal the author
- Encrypt any file or a piece of text with a passphrase or an age public key, decrypt, and generate your own age key
- Nearby transfer: pair two devices on the same Wi-Fi or phone hotspot by scanning each other's QR code, and send files from the tray directly over WebRTC, without going through any server
- Remote transfer: create a link for someone who isn't with you and send the files in your tray, then exchange text messages or make a video call once connected. Everything is encrypted between the two ends and passes through the community's relay server or Cloudflare's TURN relay; the [server page](https://anoni.net/gears/en/remote-server/) says what goes where. The onion version has no video calls
- Drop off files: when the other person won't be online at the same time, encrypt files, leave them with the community's [Send](https://send.anoni.net/) and share a download link. Choose how many downloads and how long to keep them, up to 7 days and 255 MB at a time
- Check a link against Taiwan's 165 anti-fraud blocklist, show the real domain, and remove tracking parameters
- Generate and read QR codes: text, Wi-Fi, contacts, events, locations, email, phone and SMS. Scanned codes are broken into fields, including boarding passes, product barcodes, Taiwan e-invoices, Tor bridges, VPN settings and payment codes, with warnings where sharing or scanning carries a risk
- Generate passphrases and passwords
- Clean many files at once and download them as one archive
- Examples to try or demo without files of your own: a photo with its location, a Word file that connects out, a phishing email, an edited PDF and 22 QR codes and barcodes, all made up
- Practice: three exercises that chain metadata removal, redaction, encryption and nearby transfer, for workshops to follow and for redoing on your own afterwards, with a printable checklist
- Works offline after the first visit
- Interface in Traditional Chinese, Simplified Chinese and English

The tools already online live in the [utilities section of the docs site](https://anoni.net/docs/en/utils/), which is developed separately.

## Principles

- Files are always processed in your browser and are never uploaded to a server for processing. Anything sent is encrypted first, so the servers along the way only receive ciphertext
- Every tool does its basic job without a model. Open-source models add to it, for example finding faces and personal details on screen or turning a recording into a transcript, and you confirm what they find before anything is applied
- The models Gears uses are open-source models with published weights and licences compatible with Gears. Each one is pinned to a version and checked against its file hashes, and is downloaded from the community's own domains where possible. Before a model is downloaded from Hugging Face, Gears tells you that Hugging Face can see your IP address
- Tools whose results must be exact, such as encryption, signature verification and key and passphrase generation, do not use models
- Features that need the network are labelled, along with what they send
- Usage statistics only count how tools are used and go to the community's self-hosted Umami, with no files, file names or anything you type. You can turn them off in the footer, and Do Not Track and Global Privacy Control are always honoured
- Gears is designed around what Chrome, Brave and Firefox can do. Safari on iPhone gets its own tuned model settings, and in Tor Browser the basic features are guaranteed to work (see "支援的瀏覽器" in [AGENTS.md](./AGENTS.md))

Where Gears connects, and what the services along the way and the community's servers record (including IP addresses in access logs), is described in full on the [privacy page](https://anoni.net/gears/en/privacy/).

## Development

```bash
npm install
npm run dev   # http://localhost:5173/gears/
npm test
```

See [AGENTS.md](./AGENTS.md) (in Chinese) for details on development and testing.

## License

The code is released under the [MIT License](./LICENSE). The passphrase wordlist comes from [asian-diceware](https://github.com/anoni-net/asian-diceware) under CC BY 4.0. Tool icons come from [Material Design Icons](https://pictogrammers.com/library/mdi/). The HEIC decoder is [libheif-js](https://github.com/catdad-experiments/libheif-js) (libheif and libde265, LGPL-3.0), used unmodified. PDF parsing and writing uses [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT), and PDF redaction renders each page with [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0). Automatic detection in redaction uses [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) and [onnxruntime-web](https://github.com/microsoft/onnxruntime) (MIT), and [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0). Transcripts use [Transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0), Whisper models and [opencc-js](https://github.com/nk2028/opencc-js) (MIT). The encryption for dropping off files (`src/tools/drop-off/send-crypto.ts`) is adapted from the community's [Send](https://github.com/anoni-net/send), and that file stays under MPL-2.0. See [licenses/](./licenses/).
