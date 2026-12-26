# 裝置量測

從 `AGENTS.md` 拆出來的說明。內文的「見上方」、「見下方」可能指到另一份文件，照 [AGENTS.md](../../AGENTS.md) 的「依工作先讀的文件」找段落的位置。

## 裝置量測（實驗頁）

`/gears/bench/`（`src/ui/BenchPage.tsx`，#157）在讀者的瀏覽器裡量 Gears 用到的模型要多久，給社群收集手機、平板與舊電腦的數字（#144），模型能不能上線、預設值怎麼訂都看這些數字。目前有文字辨識、個資辨識、逐字稿與語言模型四個區塊，各自執行，結果合成一份 JSON，讀者確認過內容之後送給社群，或按「複製結果」保留。只用內建的範例，不讀暫存區的檔案。

- 實驗頁的清單是 `src/pages.ts` 的 `labIds`：不進 sitemap，頁面帶 `<meta name="robots" content="noindex">`。入口在桌面最下面的使用者區（`USER_PAGES`），名稱寫「裝置量測（實驗）」（`PAGE_META` 的 `label`），2026-10-23 以前只從頁尾連過去
- 原本只量語言模型，網址是 `/gears/llm-bench/`。實驗頁沒有對外連結過，舊網址不轉址，打開是找不到這一頁
- 裝置資訊（`src/ui/bench-env.ts`）：核心數、cross-origin isolation、顯示卡（WebGPU 的 adapter、`shader-f16`、是否為軟體模擬）、`navigator.deviceMemory`（只有 Chromium 有，最多回報 8）、讀不讀得到 canvas。`hardwareConcurrency` 在 Brave、Safari、Firefox 都不可信（見下方「逐字稿」），只當參考
- 不是安全的連線（`isSecureContext`，例如用區網或 Tailscale 的 IP 開 `vite preview`）時，瀏覽器不提供 WebGPU、cross-origin isolation 與剪貼簿，顯示卡與多執行緒的選項都是灰的。頁面上另外說明要用 HTTPS 打開（`bench.insecure`）。遠端預覽要量這兩項時，用 `tailscale serve` 開 HTTPS，`vite preview` 只接受 `localhost` 與 `anoni.net` 的主機名稱（`preview.allowedHosts`），中間要有一層把 Host 換成 `localhost` 的轉送
- 結果的 JSON 帶 `schema`（格式有變時加一）、Gears 的版本與 commit、裝置資訊、`userAgent` 與各區塊的數字，畫面上可以展開看複製的內容。讀者在語言模型區塊自己輸入的文字，連同它的改寫與從裡面取出的數字、引述，都不放進去（`llmReport`）
- 一次只執行一個區塊（`BenchPage` 的 `busy`），量測中不出現換版本的提示（`useWorking`）
- 記憶體不夠時 iOS 的 Safari 會直接重新載入分頁，量測的結果一筆都不剩（2026-10-24 在 iPhone 15 Pro、iOS 26 的 Safari 下載 Gemma 4 E2B 時遇到）。語言模型開始量測時把模型、裝置與精度記在 `history.state`（`gears-bench-running`，做法同 `src/ui/offline.ts`，不寫進 localStorage），結束、失敗或按停止時清掉。重新載入之後還讀得到，就記成一筆 `error: "reloaded"` 的結果，畫面上說明可能是記憶體不夠，讀者可以照樣送出。只記一次
- 手機與平板（`src/ui/phone.ts` 的 `onPhone`，遮蔽的「找人名、地址與單位」也用它）選了下載量超過 1 GB 的模型時，開始之前先提醒可能會重新載入（`bench.mobileHint`）
- 送給社群（`src/ui/BenchSubmit.tsx`，送出的內容在 `src/bench-submit.ts`）：讀者選裝置類型（必填），可以補上大約的年份、記憶體與備註，按下送出才送，不會自動送出。送到 Formbricks 的「Gears 裝置量測」問卷，跟建議與回饋同一個送出網址與 `sendFeedback`，CSP 不必另外開，onion 版一樣送到 onion 的表單伺服器。三個語系共用一份問卷，選擇題一律送正體中文的選項（`BENCH_DEVICES`、`BENCH_MEMORIES`），要跟社群工作區的 `formbricks/gears_bench_survey.py` 一字不差。量測結果的 JSON 放在 `report`，問卷的上限是 5 萬字（只量文字辨識約 3 KB，2026-10-23 實測 2 萬字的內容完整存進去）。同一份結果送過之後按鈕停用，換一種設定再量才能再送。整理在社群工作區（`formbricks/gears_bench.py`），不記錄提交的人是誰

### 文字辨識

遮蔽找個資用的 PP-OCR（見上方「遮蔽的自動尋找」）在這台裝置上要多久（`src/ui/OcrBench.tsx`，Worker 是 `src/ui/ocr-bench.worker.ts`）。工具只用單執行緒的 WebAssembly，這裡另外量 4、8 個執行緒與 WebGPU，決定值不值得開（#140 量到 Safari 開多執行緒反而變慢，原因還沒查）。

- 範例是三張固定的截圖（手機、電腦、低解析度，`public/models/bench/`，進版控），取自 #140 評測用的合成截圖，內容是虛構的、不含個資，正確答案與 SHA-256 在 `src/tools/bench/ocr-samples.json`。不在瀏覽器裡畫：各裝置的字型不同，數字就不能互相比較。檔案放在 `models/` 底下，service worker 用到時才存，「已下載的模型」算在辨識文字那一列
- onnxruntime 第一次建立推論環境時就決定了執行緒數，每一種設定換一個 Worker。`loadPpocr` 的 `threads` 與 `webgpu` 只有這裡用，Worker 裡沒有 `document`，`ppocr.ts` 改畫在 `OffscreenCanvas` 上。WebGPU 的推論環境不能同時建立兩個（onnxruntime-web 1.30.0 會丟出 `another WebGPU EP inference session is being created`），所以依序建立
- 每張辨識 3 次取中位數（WebGPU 的第一次包含編譯 shader 的時間，是之後的四五倍），`recognize` 的 `timing` 分開記下偵測與辨識的時間。字錯率用第一次的結果，算法跟 #140 的評測相同（`cer`，不算空白），各種設定應該一樣，差很多時代表那個設定的結果有問題
- 讀不到 canvas 時（Brave 的防指紋、Safari 無痕、Tor Browser）不能量，畫面上說明，結果的 `env.canvas` 記成 `false`
- 2026-10-23 在 Apple M5 Pro 上的中位數（手機截圖）：Chromium 1 執行緒 1.30 秒、4 執行緒 0.49 秒、8 執行緒 0.35 秒、WebGPU 0.24 秒。Playwright 的 WebKit 是 1.27、0.50、0.33、0.28 秒，多執行緒沒有變慢，跟 #140 在 Safari 上量到的不同，要在真的 Safari 與 iPhone 上確認

### 個資辨識

找人名、地址、機構用的個資辨識模型（#139）在這台裝置上要多久、記憶體夠不夠（`src/ui/PiiBench.tsx`，Worker 是 `src/ui/pii-bench.worker.ts`，2026-11-19 起）。社群工作區的評測（`research/gears-pii/01-models.md`）選出 nym-pii 的 q4 版，跟規則合併之後找到約八成五的個資，但模型約 200 MB（經過 Cloudflare 的實際傳輸量），上線之前要先知道手機能不能用。

- 模型是 `onnx-community/nym-pii-multilingual-ONNX`（MIT）的 q4 版，照原樣放在 assets.anoni.net 的 `nym-pii-7ce7f1a/`（附 `README.txt` 與授權全文，onion 版由同一個網站的 `/models/assets/` 提供），2026-11-20 以前從 Hugging Face 下載。Hugging Face 送的是原始大小 210.7 MB，超過 #139 的 200 MB 門檻，從自己的網域經過 Cloudflare 時 tokenizer 會壓縮，實際傳輸約 200 MB（權重檔是 `application/octet-stream`，Cloudflare 不壓縮，#187）。模型、檔案清單與每個檔案的 SHA-256 在 `src/tools/redact/pii-model.ts` 的 `PII_MODEL`，遮蔽也用同一份（見上方「個資辨識模型」）。載入與辨識在 `src/ui/pii-runtime.ts`（Transformers.js 的設定在 `src/ui/assets-env.ts`，逐字稿的標點建議也用它），照語言模型的社群轉檔版：`env.remoteHost` 換成 `ASSETS_MODELS`，`env.fetch` 只下載清單上的檔案、用 `downloadVerified` 比對 SHA-256，模型目錄以外的請求一律不送，CSP 不必另外開。WebAssembly 用 `?url` 從自己的網域載入，檔案存在 `transformers-cache`，「已下載的模型」另外列成一列。2026-11-21 起每段的時間包含詞元對回原文（遮蔽實際用的流程），之前只量模型本身，兩者差幾毫秒
- 設定：CPU 1 個執行緒、4 個執行緒（要 cross-origin isolation）與顯示卡。每種設定換一個 Worker，三段虛構的範例文字（聊天訊息、通知單、中英夾雜，`PII_SAMPLES`）各辨識 3 次取中位數，另外記下載入時間與這次實際下載的位元組
- Transformers.js 4.3 的 `token-classification` 不回傳字元位置，詞元對回原文的做法照研究的 `eval/pii-model.mjs` 移植成 `align`、`groupSpans`（`src/tools/redact/pii-model.ts`，單元測試在 `tests/unit/pii-model.spec.ts`）。範例文字與 `foundCount` 留在 `src/tools/bench/pii.ts`。「找到」是範例文字裡應該找到的人名、地址、單位、電話與 Email 找到幾個（`foundCount`，一半以上的字被蓋住才算），用來確認每種設定的結果一樣，評測在社群工作區
- 手機記憶體不夠時，系統會把分頁重新載入，量測的結果跟著不見（2026-10-24 Gemma 4 E2B 在 iPhone 15 Pro 上就是這樣）。開始每一種設定之前在 `history.state` 記下設定（`gearsPiiBench`），做完或停止時清掉。打開頁面時記號還在，代表上一次量到一半被重新載入，結果多一筆 `crashed: true`，讀者照樣可以送出。`history.state` 只在這個分頁裡，不寫進 localStorage
- 結果的 JSON 多一個 `pii`（`schema` 從 1 變 2），只有設定、時間、詞元數與找到幾個，範例文字與找到的範圍不放進去
- 2026-11-19 在 Apple M5 Pro 的 Chromium（正式建置）實測：下載 210.7 MB，載入 14.8 秒，單執行緒每段 0.24 到 0.39 秒，13 處找到 12 處

### 逐字稿

Whisper base 與 small 在這台裝置的 CPU 與顯示卡上要多久、字錯率多少（`src/ui/AsrBench.tsx`，2026-11-25 起，#157）。#138 要知道顯示卡到底有沒有比較快，目前只有軟體模擬顯示卡的數字，逐字稿也是讀者最常等的工具。

- 直接用逐字稿的 Worker（`transcribe.worker.ts`），訊息格式不變，不另寫一份推論：核心數照逐字稿的預設值（`src/ui/thread-default.ts`，逐字稿也從這裡讀），顯示卡照逐字稿的判斷（`detectGpu` 與 `gpuUsable`），CPU 用 8 位元、顯示卡用 4 位元的模型。模型從工作台自己的網域下載，用過逐字稿就不必重新下載
- 範例錄音 `public/models/bench/asr-zh.wav`（進版控，約 0.9 MB）：Google FLEURS（CC BY 4.0）華語測試集的三句朗讀，男女聲各有，句子之間補 0.6 秒的靜音，共 29 秒。存成 16 kHz、單聲道、16 位元的 WAV，用 `wavLayout` 與 `pcmToFloat` 讀，不經過瀏覽器的解碼器。挑的句子不含數字與英文，數字的寫法會讓字錯率失真。正確答案、句子的 id 與 SHA-256 在 `src/tools/bench/asr-sample.json`，正確答案用逐字稿同一套 OpenCC（cn → twp）轉成正體。畫面上寫明出處與授權
- 同一個 Worker 辨識兩次：第一次包含顯示卡準備的時間，第二次才是之後每一段的速度。速度是第二次的時間除以錄音長度。字錯率只比文字（`asrCer`，標點、空白拿掉，英文小寫），用第一次的結果
- 載入時間從建立 Worker 算到模型載入完成，包含下載。從 service worker 快取讀出的模型也會回報下載進度，所以另外記開始之前模型是否已在快取（`cached`，照逐字稿判斷「已下載」的做法）與其中下載的時間（`download`），只比 `cached` 相同的數字
- 記下實際用的裝置（Worker 拿不到顯示卡時改用 CPU）、語音偵測有沒有退回音量判斷、送進模型的片段數。拿不到顯示卡的資訊（瀏覽器的實作不完整）時當成沒有顯示卡
- 記憶體不夠時的處理照個資辨識：`history.state` 的 `gearsAsrBench`，重新載入之後記成 `crashed`
- 結果的 JSON 多一個 `asr`（`schema` 從 2 變 3），辨識出來的文字不放進去
- #138 要比較的 encoder 精度（fp32、fp16）需要另外的模型檔，m6 上還沒有，這裡只量逐字稿實際用的設定
- 2026-11-25 在 Apple M5 Pro 的 Playwright WebKit（正式建置，8 個核心）實測 base：CPU 載入 1.9 秒、第二次辨識 1.8 秒（錄音長度的 0.06 倍），顯示卡載入 10.4 秒、第二次 1.5 秒（0.05 倍），字錯率約 20%

### 語言模型

`src/ui/LlmBench.tsx`（Worker 是 `src/ui/llm-bench.worker.ts`）執行小型語言模型，改寫範例文字，量測載入時間、第一個字出現的時間與每秒的詞元數，也用寫作習慣檢查的規則看改寫有沒有少了數字或引述。給社群評估寫作風格的第二層（用語言模型改寫，研究在社群工作區的 `research/gears-llm/`）用，結論是還不能上線。

- 模型在 `src/tools/llm-bench/models.json`，從 Hugging Face 下載，鎖定 commit，伺服器送的 CSP 只開這幾個下載路徑（跟 large-v3-turbo 一樣）。Transformers.js 有幾處讀檔沒有把 `revision` 傳下去，Worker 直接把 `env.remotePathTemplate` 鎖在這個 commit。畫面上寫明從 Hugging Face 下載，可得知的資訊連到隱私說明
- Qwen3 1.7B 改用社群轉檔的版本（`host` 是 `assets`），從 assets.anoni.net 的 `qwen3-1.7b-3231b52/` 下載。onnx-community 的顯示卡版把權重包在單一個 1.43 GB 的 `.onnx` 檔，瀏覽器裡建立推論環境時記憶體不夠（`std::bad_alloc`，2026-10-18 在 Apple M5 Pro 的 Chromium 實測），其他模型都把權重放在另外的 `.onnx_data` 檔。轉檔只把權重改存成外部檔案，權重與計算都沒有修改，外部權重檔再用 `scripts/split-model.mjs` 切成 400 MB 一段，轉檔的做法與實測數字見社群工作區的 `research/gears-llm/02-browser-gpu.md`。Worker 的 `env.fetch` 只下載 `files` 清單上的檔案、比對 SHA-256，切段的檔案沿用逐字稿的 `joinParts`，CSP 不必另外開（assets.anoni.net 的模型目錄已經開了），也不再開這個模型在 Hugging Face 的路徑
- 下載的檔案存在 Transformers.js 自己的快取（`transformers-cache`），頁面上可以刪掉。`useWasmCache` 關掉：存了之後 onnxruntime 的載入程式改用 `blob:` 網址載入，CSP 不允許
- 下載進度由 `env.fetch` 自己計算，不傳 `progress_callback`（理由同逐字稿）
- 瀏覽器裡用 CPU 只有 Qwen3 0.6B 能用（改寫品質不夠，只當 CPU 速度的參考，沒有顯示卡時預設選它）。Qwen3 1.7B 的 4 位元版是單一個 2.15 GB 的檔案，超過瀏覽器能建立的 ArrayBuffer 上限，8 位元版建立推論環境時記憶體不夠（`std::bad_alloc`，WebAssembly 最多 4 GB，還要複製一份模型）。Qwen3.5 的每一種量化版本都用到 WebAssembly 沒有實作的 `GatherBlockQuantized`（Node 的 onnxruntime 有）。Qwen3 4B 只有顯示卡版。顯示卡版的 Qwen3.5 0.8B 在 Chromium 的軟體模擬顯示卡上可以建立並完成改寫
- 有顯示卡時預設選 Qwen3 1.7B（社群轉檔的版本，見上方）。2026-10-18 在 Apple M5 Pro 實測，每秒的詞元數 Chromium 約 93、Safari 約 67，Qwen3 4B 是 50 與 37，下載量也是 1.7B 小一半。社群轉檔上線之前曾暫時預設選 4B（#93）。實測數字見社群工作區的 `research/gears-llm/02-browser-gpu.md`
- 提示（`prompt.ts`）只給 Worker 用，範例文字（`samples.ts`）只給頁面用，兩邊不共用模組。提示與研究的 `eval/run.mjs` 相同，數字可以跟研究報告對照：Qwen 在使用者的訊息後面加 `/no_think`，Gemma 不用 system，規則併進使用者的訊息（`messages` 依模型的 repo 切換）
- Gemma 4 E2B（Google，Apache-2.0，#158）只有顯示卡版，從 Hugging Face 下載，文字的部分（decoder 與詞嵌入表）約 3.1 GB，`text-generation` 的 pipeline 不會下載影像與聲音的編碼器。2026-10-23 在 Apple M5 Pro 實測，已在快取時 Chromium 3.6 秒載入、每秒約 65 個詞元，Safari 4.2 秒、約 33 個。研究的評測裡它是第一個品質達到門檻的模型，放進量測頁收集手機與記憶體小的裝置能不能執行。2026-10-24 在 iPhone 15 Pro（8 GB）的 Safari 下載到一半頁面就重新載入，記憶體不夠：Transformers.js 把每個檔案整個讀進記憶體，存快取時再複製一份，單一檔案約 1.5 GB
- 「數字與引述的變化」一欄列出改寫後少掉（`missingFacts`）與多出（`addedNumbers`）的數字與引述
- 「複製結果」放進每一段的時間與改寫結果，讀者自己輸入的文字只放時間（見上方）

### 本機的語言模型

瀏覽器裡的語言模型受分頁的記憶體限制，品質夠的 Gemma 4 E2B 在 iPhone 上分頁被重新載入（見上一節）。讀者電腦上的 LM Studio、Ollama 或 llama.cpp 的 `llama-server` 直接用顯示卡執行，也提供跟 OpenAI 相同格式的 API，網頁可以連過去用讀者自己載入的模型。2026-12-18 起裝置量測頁有一個實驗的區塊（`src/ui/LocalLlmBench.tsx`，Worker 是 `src/ui/local-llm.worker.ts`，純邏輯在 `src/tools/local-llm/`），先確認這條路可不可行，再決定要不要接到寫作習慣檢查的改寫。

- 讀者輸入端點（預設 `http://127.0.0.1:1234`），按「連線並列出模型」讀 `/v1/models`，名稱有 `embed` 的嵌入模型不列。選一個模型按「開始改寫」，三段範例文字或讀者自己的文字依序送到 `/v1/chat/completions`（串流、`temperature: 0`、`reasoning_effort: "none"`，伺服器回 400 時拿掉 `reasoning_effort` 與 `stream_options` 再送一次），提示跟瀏覽器裡的語言模型相同（`src/tools/llm-bench/prompt.ts`），結果可以互相對照。表格列出第一個字出現的時間、每秒的詞元數、總時間，以及 `missingFacts`、`addedNumbers` 找到的數字與引述的變化
- 端點只收 `127.0.0.1` 與 `localhost`、只收 `LOCAL_PORTS`（目前只有 LM Studio 的 1234），其他主機、區網的位址與 https 一律拒絕（`parseEndpoint`）。不能拿來把文字送到別台電腦，跟「檔案一律在瀏覽器裡處理」一致。Ollama（11434）與 `llama-server`（8080）要不要開放還沒決定
- 連線只在 Worker 裡，本機的來源（`LOCAL_SOURCES`）只加在伺服器送的 CSP 標頭，頁面的 meta 標籤沒有，頁面本身仍然只能連自己的網域。請求不帶 cookie 與 Referer。onion 版不顯示這個區塊，CSP 也不開
- 詞元數取自伺服器最後回報的 `usage`（`stream_options.include_usage`），沒有回報時用串流的則數估算，畫面上標明。伺服器一次送完整段時量不到產生的速度，寫成「—」。會思考的模型另外送的思考過程（LM Studio 的 `reasoning_content`、Ollama 的 `reasoning`）與包在 `<think>` 裡的不算進改寫，畫面上寫出思考了多少字，時間包含思考 <!-- docs-style-lint: disable-line -->
- 讀者要先在 LM Studio 啟動本機伺服器、打開 CORS、載入模型（命令列是 `lms server start --cors`）。LM Studio 的說明寫明打開 CORS 之後，讀者瀏覽的任何網站都能使用這個伺服器，畫面上請讀者用完關掉。連線失敗時瀏覽器只給 `TypeError`，分不出伺服器沒開、沒打開 CORS 或瀏覽器擋下，說明先寫前兩種，再依瀏覽器寫出它擋下的方式（見下一項）
- 瀏覽器擋下的方式各不相同（2026-12-18 在正式站實測，判斷在 `src/tools/local-llm/browser.ts`，有單元測試）。畫面在設定說明下面先寫出這個瀏覽器要做的事（`bench.local.browser.*`），連線失敗時接在錯誤訊息後面再寫一次：
    - Safari：把 HTTPS 頁面連到 `http://127.0.0.1` 當成混合內容擋下，不會詢問，也沒有設定可以改（WebKit bug 171934，規格寫明本機的位址不算混合內容，Chrome 與 Firefox 照規格放行）。iPhone、iPad 上的瀏覽器都是 WebKit，一樣擋下。畫面用「留意」的提示框請讀者改用其他瀏覽器，按鈕不停用，之後的版本放行時不必改程式。本機預覽是 `http://localhost`，不算混合內容，所以只在 HTTPS 頁面上顯示。這代表之後接到寫作習慣檢查時，Safari 的讀者一樣用不了，除非 LM Studio 改用 HTTPS
    - Chrome 142 起與 Brave：Chromium 的「區域網路」（Local network，Chrome 的公告稱為 Local Network Access）權限。還沒決定時連線會一直等讀者回答網址列的詢問，不會失敗，所以連線超過 5 秒還沒回覆時，畫面提醒看網址列（`bench.local.waiting`）。選了封鎖之後要到網站設定把「區域網路」改成允許。連線失敗時用 `navigator.permissions` 查權限（名稱在版本之間有變動，`local-network-access`、`loopback-network`、`local-network` 逐一查），被封鎖就直接說是瀏覽器擋下的
    - Brave 的實測（1.100.62，Chromium 158，用 Playwright 開全新的設定檔）：沒有權限時連線一直等，只在設定檔打開 Brave 自己的 `brave_localhost_access` 也一樣，打開 Chromium 的 `local_network_access` 之後連上 LM Studio 並完成改寫（Qwen3 1.7B 每秒約 246 個詞元）。Brave 舊版的「Localhost 存取」在 1.100 的網站設定裡已經沒有，介面上的名稱是「區域網路」（简体「本地网络」，英文 Local network），#280 原本依舊版寫成 Localhost 存取，2026-12-18 改正。Brave 的 UA 跟 Chrome 相同，說明合在一起寫，不另外判斷
- 模型名稱是讀者自己的設定，結果不放進複製與送出的 JSON（`schema` 不變）。隱私說明的 `privacy.local.5` 寫明文字不經過網路，Gears 無法確認那個程式與模型如何處理文字
- 瀏覽器測試在 `tests/e2e/bench-local.spec.ts`，攔下 `127.0.0.1:1234` 照 OpenAI 相容的格式回覆，確認 CSP 只在標頭、改寫與事實比對、拒絕別台電腦與其他連接埠、連線失敗時的說明。本機的 `vite preview` 是 localhost 連 localhost，測不到公開的 HTTPS 頁面連到本機時的情況，要另外用 HTTPS 的預覽實測
- 2026-12-18 在 Apple M5 Pro 上用 LM Studio 實測：CORS 的預檢回 `Access-Control-Allow-Headers: *`，串流最後一則有 `usage`，思考過程在 `reasoning_content`。Qwen3.5 9B 不理會提示裡的 `/no_think`，也不理會 `chat_template_kwargs` 的 `enable_thinking`，一段短文 300 個詞元全花在思考上，加上 `reasoning_effort: "none"` 之後不思考
- 同一天用三段範例文字量 LM Studio 的 MLX 版（Chromium，暖機一輪之後的兩輪）：Qwen3 1.7B 4 位元每秒約 240–263 個詞元、8 位元約 145–161 個，Qwen3.5 9B 4 位元約 62–68 個。瀏覽器裡的 Qwen3 1.7B（q4f16，WebGPU）在同一台電腦約 93 個（見上一節），同一個模型在 LM Studio 約快 2.8 倍。改寫的品質 1.7B 不夠：語助詞拿掉幾個，英文詞與口語幾乎沒改，9B 會改寫，但第一段把「私訊我」改成「私訊他們」、第三段改成第三人稱
- 還沒確認的：網址列的區域網路詢問在畫面上長什麼樣子（Playwright 截不到瀏覽器的工具列）、Firefox 會不會擋下。Ollama 與 `llama-server` 認不認得 `reasoning_effort`。要不要接到寫作習慣檢查
