# QR code 與網址檢查

從 `AGENTS.md` 拆出來的說明。內文的「見上方」、「見下方」可能指到另一份文件，照 [AGENTS.md](../../AGENTS.md) 的「依工作先讀的文件」找段落的位置。

## QR code 的內容格式

產生器除了文字與網址，也做手機的相機認得的幾種格式，掃到之後會直接帶出動作（`src/tools/qrcode/index.ts`，畫面在 `src/ui/QrTool.tsx`）。寫法跟著 ZXing 的慣例走，Android 與 iOS 的相機都認得：

| 格式 | 內容 | 說明 |
|---|---|---|
| Wi-Fi | `WIFI:T:WPA;S:…;P:…;;` | 反斜線、分號、逗號、冒號與雙引號要跳脫 |
| 聯絡資料 | vCard 3.0 | 姓名整串放在 `N` 的姓氏欄，中文姓名不拆成姓與名。`URL` 是網址型別，逗號不跳脫 |
| 活動 | 單獨的 `VEVENT` | 時間不帶時區，掃描的手機當成它所在地的時間，畫面上寫明 |
| 位置 | `geo:緯度,經度` | 輸入欄接受地圖 App 複製的「緯度, 經度」，也讀得出地圖網址裡的 `@緯度,經度` |
| Email | `mailto:`，主旨與內容百分比編碼 | mailto 裡的加號是字面上的加號，不能當空白 |
| 電話 | `tel:` | 去掉空白、連字號、括號與點，剩下的只能是數字與 +、*、# |
| 簡訊 | `SMSTO:號碼:內容` | `sms:` 的內容參數各家寫法不一，SMSTO 兩邊都認得 |

- 欄位都放在同一份表單，切換格式時填過的內容留著（電話與簡訊共用號碼）。欄位不夠時顯示提示，格式不對時說明原因、不畫出 QR code
- 除了文字之外，預覽下方收著「QR code 裡的文字」，讀者可以確認實際放進去的內容。聯絡資料另外提醒印在名片或海報上時拍到的人都能存下，只填願意公開的欄位
- 下載的檔名依格式命名（`contact-qrcode.png`、`event-qrcode.png` 這類）
- 讀取端（`src/tools/qr-read/index.ts`，畫面在 `src/ui/QrContentView.tsx`）認得上表的格式，另外認得 MECARD、MATMSG、vCard 2.1 的 quoted-printable、`sms:`、包在 `VCALENDAR` 裡的活動（`TZID` 與 UTC 的時間照標示顯示）、兩步驟驗證的 `otpauth://`，以及 `bitcoin:`、`monero:`、`zcash:` 的付款網址。認得的格式拆成欄位，讀者在手機帶出動作之前先看清楚
- 有風險的格式在畫面上提醒：電話與簡訊可能是付費號碼，付款的 QR code 可能被貼上假的（按鈕改成複製地址），兩步驟驗證的金鑰拍到的人都能產生同一組驗證碼。金鑰本身不拆成欄位顯示，原文照樣列出
- 跟連線有關的格式（`src/tools/qr-read/network.ts`）：
    - Tor bridge：一行一個，torrc 的 `Bridge` 寫法與 `['…', '…']` 的清單寫法都認得。沒有傳輸方式的 bridge 要有 40 碼的指紋，否則任何「IP:連接埠」都會被當成 bridge。提醒公開張貼的 bridge 很快會被封鎖，按鈕改成複製 bridge
    - passkey 的跨裝置登入（`FIDO:/` 接一串數字）：提醒只掃自己正在登入的那台電腦上的，別人傳來的掃了等於讓對方登入。這是 passkey 的新型釣魚手法
    - VPN 與代理：WireGuard 的設定檔與 Shadowsocks、VMess、VLESS、Trojan、Hysteria 2、TUIC 的分享連結，只拆出伺服器與名稱，密碼、金鑰與 UUID 不顯示成欄位。提醒取得的人都能用這個帳號連線
    - 通訊軟體的邀請連結：Signal、Matrix、LINE、Telegram、WhatsApp、SimpleX 的加好友與加入群組連結，電話號碼的連結（`signal.me/#p/`、`wa.me/`）另外列出號碼。照樣可以交給網址檢查
- 付款的格式（`src/tools/qr-read/pay.ts`）：
    - 台灣 Pay 的共通 QR code（`TWQRP://服務名稱/158/交易類別/V1?…`）：財金公司沒有公開完整的規格，欄位依社群的逆向工程整理（例如 tzing 的〈TWQR 格式解析〉），只取意思確定的幾個：交易類別 01 掃碼付款、02 轉帳、03 繳費，`D1` 金額（以分計），`D5`、`D6` 轉入的銀行代碼與帳號，`D8` 商家，`D9` 附言，`D12` 有效期限。有的銀行把整串網址百分比編碼。只列欄位，不判斷真假
    - EMVCo 的商家付款碼（`000201` 開頭，PromptPay、PayNow、QRIS、VietQR、DuitNow 這類）：拆出付款網路、商家、城市、國家與金額，算 CRC-16/CCITT-FALSE 核對最後的 `63`，對不上時標出來。國家名稱交給 `Intl.DisplayNames`
- 條碼（`src/tools/qr-read/barcode.ts`）：
    - 登機證（IATA BCBP，多半印成 PDF417 或 Aztec）：姓名、訂位代號、航班、日期與座位。日期是一年中的第幾天，條碼沒有記年份，顯示時用今年換算。提醒有了訂位代號與姓氏就能登入航空公司的網站改行程，選用欄位（常客號碼這類）只說明有、不拆
    - 商品條碼（EAN-13、EAN-8、UPC、ISBN、ISSN）：只看條碼種類是 EAN、UPC 時才認，同樣的數字放在 QR code 裡只是文字。前三碼對到 GS1 的國家代號，說明那是廠商申請條碼的國家、不一定是產地。不連線查商品
    - 電子發票的一維條碼（Code 39，期別、發票號碼與隨機碼共 19 碼）
- 影像解碼（`src/ui/qr-scan.ts`）：先用 jsQR 讀 QR code，讀不到再交給 zxing-wasm 找其他條碼（`src/ui/zxing.ts`）。QR code 留給 jsQR，不需要 WebAssembly，鎖定模式照樣能讀。zxing-wasm 預設從 jsDelivr 下載 WebAssembly，`locateFile` 換成自己網域的 `assets/zxing_reader-*.wasm`（約 950 KB，壓縮後約 420 KB），升級前一樣在套件裡搜尋對外的網址。相機的畫面給 zxing 的是長邊 1600 像素，一維條碼要比較高的解析度
- 圖片裡的條碼在 Worker 裡讀（2026-12-21 起，`parse-client.ts` 的 `barcodeInWorker`，Worker 與頁面共用 `src/ui/zxing-read.ts`）：暫存區的圖片與讀取工具選的圖片是收到的檔案，jsQR 讀不到時把像素複製一份交給 Worker，一次一張，60 秒還沒讀完就結束那個 Worker、當成沒有找到。解碼圖片、讀 canvas 與 jsQR 仍在頁面裡（讀不讀得到 canvas 要在頁面判斷）。相機的每一格留在頁面讀：每秒要讀好幾格，每格建一個 Worker、重新編譯 WebAssembly 太慢，畫面也是讀者自己拍的
- 暫存區的圖片自動讀取時只找 QR code、PDF417、Aztec、Data Matrix、Code 128 與 Code 39（`PRIVATE_FORMATS`），登機證、票券與發票這類帶有個資的才列出來。商品條碼不找，照片裡常拍到包裝，列出一串商品編號沒有幫助
- WebAssembly 被關掉時（`wasmAvailable()`），讀取工具說明只能讀 QR code
- 範例：22 張 QR code 與條碼放在範例頁（見下方「範例」），依「分享前要遮住」、「打開之前先看清楚」、「不該外流的連線設定」、「日常」分組，點一下就用讀取工具打開（預設值 `sample:<id>`），走一般的解碼流程、不記使用統計，圖片也可以讓另一支手機的相機掃。內容與預期的格式寫在 `src/tools/qr-read/samples.json`，圖片由 `scripts/make-qr-samples.mjs` 在建置前（`prebuild`、`predev`）用 zxing-wasm 的完整版產生到 `public/samples/qr/`，不進版控。新增時三個語系要加 `qrread.sample.<id>`，`tests/unit/qr-formats.spec.ts` 檢查每張拆得出標示的格式，瀏覽器測試逐張打開一次
- 台灣的電子發票證明聯（`parseInvoice`）：照財政部《電子發票證明聯一維及二維條碼規格說明》Ver 1.9（2022-05-10）。左邊的 QR code 前 77 碼是字軌號碼、民國年月日、隨機碼、未稅與含稅金額（十六進位）、買方與賣方的統一編號與加密驗證，之後以冒號接著品目筆數、中文編碼參數（0 Big5、1 UTF-8、2 Base64、3 境外電商）與「品名:數量:單價」，放不下的接在右邊以 `**` 開頭的 QR code。兩個 QR code 各自讀，左邊列出發票的欄位與讀得到的品項，品項沒讀完時說明其他的在右邊。境外電商的金額是 8 碼整數加 2 碼小數，可能是外幣，不加單位。畫面上提醒發票的 QR code 帶著金額、店家與買了什麼，打了統編時還有買方的統一編號，分享收據的照片前可以先遮蔽
- Big5 的內容：jsQR 用 `decodeURIComponent` 解開位元組，不是 UTF-8 的那一段會變成空字串，Big5 的電子發票整個讀成空的。`qrText` 發現有位元組沒解出文字時，先用 UTF-8 解整串位元組，不是的話當成 Big5（`TextDecoder("big5")`，三種瀏覽器核心都支援）
- 格式清單在 `src/tools/qrcode/formats.ts`，產生器、讀取與使用統計共用。跟 `QrContent` 的 `kind` 對不上時型別檢查會失敗
- 單元測試（`tests/unit/qrcode.spec.ts`、`tests/unit/qr-read.spec.ts`、`tests/unit/qr-formats.spec.ts`）把每一種格式產生的 QR code 解碼回文字比對，再交給讀取端拆回欄位。電子發票用規格說明的範例，Big5 的那一份由 `tests/helpers/qr-decode.ts` 的 `encodeBytes` 直接把位元組放進 QR code。條碼的測試圖片由 `tests/helpers/barcodes.ts` 用 zxing-wasm 的完整版（含產生條碼）在 Node 裡產生，網頁只載入讀取的那一半

## 165 反詐騙清單

網址檢查比對 165 反詐騙諮詢專線公開的「遭停止解析涉詐網站」清單（政府資料開放平台資料集 176455，內政部警政署，政府資料開放授權條款第 1 版），每月更新。

```bash
node scripts/fetch-165.mjs   # 下載並整理成 public/data/165.txt
```

檔案約 1.5 MB，不進版控，部署時先執行一次再建置。沒有這個檔案時建置照樣成功，網址檢查顯示清單無法載入，其他檢查不受影響。瀏覽器測試攔截這個請求，改給固定的測試清單，結果不隨每月的資料變動。
