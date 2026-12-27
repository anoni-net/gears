import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { LOCALES, messagesOf } from "./src/i18n/index.ts";
import { NOT_FOUND, labIds, pageIds } from "./src/pages.ts";
import { toolIds } from "./src/tools/index.ts";
import benchModels from "./src/tools/llm-bench/models.json" with { type: "json" };
import whisper from "./src/tools/transcribe/models.json" with { type: "json" };
import { ASSETS_MODELS } from "./src/core/models.ts";
import speakerModel from "./src/tools/transcribe/speaker-model.json" with { type: "json" };
import { ANALYTICS_ENDPOINT } from "./src/ui/analytics-endpoint.ts";
import ogImages from "./src/og-images.json" with { type: "json" };
import { ONION_HOST } from "./src/site.ts";
import { FEEDBACK_ENDPOINT_CLEARNET, FEEDBACK_ENDPOINT_ONION } from "./src/feedback.ts";
import { calver } from "./src/core/version.ts";
import { LOCAL_SOURCES } from "./src/tools/local-llm/index.ts";
import { staticContent } from "./src/static-content.ts";

// onion 版（GEARS_TARGET=onion）：給 gears.<onion> 的建置，網站放在子網域的根目錄，輸出到 dist-onion/。
// 頁面只連自己的網域：不送使用統計，社群轉檔的模型也由同一個 onion 網站提供（src/site.ts）。
// 逐字稿的大模型仍然在讀者選擇之後從 Hugging Face 下載，經過 Tor 網路
const ONION = process.env.GEARS_TARGET === "onion";
const BASE = ONION ? "/" : "/gears/";
const OUT_DIR = ONION ? "dist-onion" : "dist";

// 頁面能連線的對象寫死在 CSP 裡，讀者也能從頁面原始碼自行確認。connect-src 只有自己的網域，
// 之後的伺服器處理與統計都要在這裡明列。它管得到 fetch、XHR、WebSocket、sendBeacon、圖片、樣式與表單，
// 管不到 WebRTC（面對面傳送與視訊通話的直接連線）與換到別的網頁（連結、location），所以相依套件
// 被植入程式時，CSP 讓檔案比較難送出去，不保證送不出去，新增與升級套件時仍要檢查內容。只在正式建置加上，開發伺服器需要的內嵌腳本會被它擋掉。
const policy = (connect: string, extra: string[] = []) => [
  "default-src 'none'",
  // WebAssembly（HEIC 的解碼器 libheif）需要 wasm-unsafe-eval，它只允許編譯 WebAssembly，
  // 不會開放 JavaScript 的 eval
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  // 音訊與影片的預覽：只播放暫存區裡的檔案（blob:），不從任何網址載入
  "media-src blob:",
  `connect-src ${connect}`,
  "worker-src 'self' blob:",
  "font-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  ...extra,
].join("; ");

// 頁面的 meta 標籤只允許自己的網域，加上使用統計的送出網址（社群自架的 Umami，見 src/ui/analytics.ts）
// 、建議與回饋的送出網址（社群自架的表單伺服器，見 src/feedback.ts，onion 版送到 onion 的表單伺服器）
const FEEDBACK_ENDPOINT = ONION ? FEEDBACK_ENDPOINT_ONION : FEEDBACK_ENDPOINT_CLEARNET;
// 寄放檔案的上傳端點（社群的 Send，見 src/ui/DropOffTool.tsx），只開這一個路徑。Node 裡沒有 __GEARS_ONION__，
// src/site.ts 的 SEND_ENDPOINT 在這裡一律是 clearnet 的，所以依建置目標另外組
const SEND_ENDPOINT = ONION ? `ws://send.${ONION_HOST}/api/ws` : "wss://send.anoni.net/api/ws";
const CSP = policy(ONION ? `'self' ${FEEDBACK_ENDPOINT} ${SEND_ENDPOINT}` : `'self' ${ANALYTICS_ENDPOINT} ${FEEDBACK_ENDPOINT} ${SEND_ENDPOINT}`);

// 伺服器用標頭送的 CSP 多開兩個地方，給逐字稿的 Worker 下載別的網域的模型（見
// src/core/models.ts）。Worker 只吃標頭的 CSP。頁面同時有標頭與 meta 標籤時兩者
// 都要符合，頁面本身仍然只能連自己的網域。
// - Hugging Face（讀者選擇之後才連）：huggingface.co 限定在每個模型的下載路徑，不開放上傳用的
//   API，下載會轉址到 *.hf.co 的 CDN（轉址之後 CSP 不比對路徑，只能寫主機）。2026-12-23 從台灣與 m6 查，
//   大檔案都轉到 us.aws.cdn.hf.co。主機名帶著區域，別的國家可能轉到別的主機，所以不逐一列舉。語言模型速度量測的
//   實驗頁（src/tools/llm-bench/models.json）也一樣，每個模型鎖定 commit
// - assets.anoni.net：社群轉檔的模型與個資辨識模型（src/tools/redact/pii-model.ts），限定在模型的目錄
//   （onion 版由自己的網域提供）
// - 這台電腦上的 LM Studio 這類程式（裝置量測的本機語言模型，src/tools/local-llm/）：只有 127.0.0.1 與
//   localhost 的 LOCAL_PORTS，讀者按下按鈕時才由 Worker 連線（src/ui/local-llm.worker.ts）。onion 版不開
const HEADER_CSP = policy(
  [
    "'self'",
    ...(ONION ? [] : [ANALYTICS_ENDPOINT]),
    FEEDBACK_ENDPOINT,
    SEND_ENDPOINT,
    ...Object.values(whisper)
      .filter((m) => m.host === "hf")
      .map((m) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/`),
    ...Object.values(benchModels)
      .filter((m) => m.host === "hf")
      .map((m) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/`),
    "https://*.hf.co",
    ...(ONION ? [] : [ASSETS_MODELS]),
    ...(ONION ? [] : LOCAL_SOURCES),
  ].join(" "),
  // 不讓別的網站把工作台嵌進頁框。只能用標頭送，寫在 meta 標籤裡沒有作用
  ["frame-ancestors 'none'"],
);

// 解析用的 Worker（src/ui/parse.worker.ts）讀的是收到的檔案：檢查、清除、預覽、查證、下載的軟體驗證、
// HEIC 與條碼的解碼。Worker 套用的是 Worker 腳本回應的標頭，不是頁面的，所以 nginx 對這個檔案另外送一份：
// 只能載入自己網域的程式、編譯 WebAssembly（libheif、zxing-wasm）與連到自己的網域（下載 WebAssembly），
// 不能連到模型的下載來源、使用統計與表單，也不能再建立 Worker。三種瀏覽器核心都照 Worker 腳本的標頭
// （2026-12-21 實測）。檔名帶雜湊，nginx 用 WORKER_PATH 這種寫法比對（tools/nginx-gears.conf）
const WORKER_CSP = ["default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'"].join("; ");
const WORKER_PATH = /\/assets\/parse\.worker-[A-Za-z0-9_-]+\.js$/;

// 預覽伺服器對解析用的 Worker 送 WORKER_CSP，跟 nginx 一樣，瀏覽器測試才會在同一份限制底下執行。
// preview.headers 對每個回應都送 HEADER_CSP，這裡把那一次設定換掉
function workerHeaders(): Plugin {
  return {
    name: "gears-worker-headers",
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (WORKER_PATH.test((req.url ?? "").split("?")[0]!)) {
          const set = res.setHeader.bind(res);
          res.setHeader = (name, value) => set(name, name.toLowerCase() === "content-security-policy" ? WORKER_CSP : value);
          set("Content-Security-Policy", WORKER_CSP);
        }
        next();
      });
    },
  };
}

function csp(): Plugin {
  return {
    name: "gears-csp",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace("<!-- csp -->", `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
    },
  };
}

// 每個語系、每個工具一份 HTML（/gears/qrcode/、/gears/en/qrcode/），標題、描述、lang 與寫在
// #app 裡的說明（src/static-content.ts）各自不同，可以被搜尋到，也不需要伺服器的轉址設定。程式跟
// 首頁相同，打開之後由 src/router.ts 判斷語系與要顯示哪個工具。
const SITE = ONION ? `http://gears.${ONION_HOST}/` : "https://anoni.net/gears/";
const COMMUNITY = ONION ? `http://${ONION_HOST}/` : "https://anoni.net/";
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

type Locale = (typeof LOCALES)[number];
const pageUrl = (locale: Locale, id: string) => `${SITE}${locale.prefix}${id ? `${id}/` : ""}`;
// Open Graph 的語系寫法
const OG_LOCALE: Record<string, string> = { "zh-TW": "zh_TW", "zh-CN": "zh_CN", en: "en_US" };

// 搜尋引擎與分享預覽用的標籤：canonical、各語系的 hreflang（x-default 指向正體中文）、Open Graph 與
// Twitter 的卡片（圖片由 scripts/make-og.mjs 產生、放在 assets.anoni.net，網址在 src/og-images.json），
// 首頁另外加上 WebApplication 的結構化資料
function seoTags(locale: Locale, id: string, title: string, description: string, meta: Record<string, string>) {
  const url = pageUrl(locale, id);
  const image = (ogImages as Record<string, string>)[locale.id]!;
  const tags = [
    `<link rel="canonical" href="${url}" />`,
    ...LOCALES.map((l) => `<link rel="alternate" hreflang="${l.lang}" href="${pageUrl(l, id)}" />`),
    `<link rel="alternate" hreflang="x-default" href="${pageUrl(LOCALES[0], id)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="anoni.net Gears" />`,
    `<meta property="og:title" content="${escape(title)}" />`,
    `<meta property="og:description" content="${escape(description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:locale" content="${OG_LOCALE[locale.id]}" />`,
    ...LOCALES.filter((l) => l.id !== locale.id).map((l) => `<meta property="og:locale:alternate" content="${OG_LOCALE[l.id]}" />`),
    // 分享卡片的圖片放在 clearnet 的 assets.anoni.net，onion 版不放
    ...(ONION
      ? []
      : [
          `<meta property="og:image" content="${image}" />`,
          `<meta property="og:image:width" content="1200" />`,
          `<meta property="og:image:height" content="630" />`,
          `<meta property="og:image:alt" content="${escape(`${meta["app.title"]} Gears`)}" />`,
          `<meta name="twitter:card" content="summary_large_image" />`,
        ]),
  ];
  if (labIds.includes(id)) tags.push(`<meta name="robots" content="noindex" />`);
  if (!id) {
    // 不是程式，瀏覽器不會執行，CSP 不必放寬。< 換成 \u003c，內容裡的 </script> 才不會提早結束標籤
    const data = {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: title,
      alternateName: "Gears",
      url,
      description,
      inLanguage: locale.lang,
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      publisher: { "@type": "Organization", name: "anoni.net", url: COMMUNITY },
    };
    tags.push(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`);
  }
  return tags.join("\n    ");
}

// sitemap 的 lastmod。每一頁搜尋引擎讀得到的文字（標題、說明與 src/static-content.ts 寫進 #app
// 的內容）算一個雜湊，跟上一版的 sitemap-state.json 比對：沒變沿用上一版的日期，變了寫建置當天。
// 不用 git 的 commit 日期，一個語系的文字都在同一個檔案（src/i18n/<語系>.ts），分不出改的是哪一頁，
// 頁面引用的程式檔名每次改程式也都會變。上一版由部署流程從 build 分支取出，路徑放在環境變數
// GEARS_SITEMAP_STATE。找不到上一版時（第一次部署、本機建置）不寫 lastmod，只記下雜湊給下一版比對，
// 上一版有、這一頁沒有的就是新頁面，寫建置當天。
type SitemapState = Record<string, { sha: string; lastmod: string }>;

function previousState(): SitemapState | null {
  const path = process.env.GEARS_SITEMAP_STATE;
  if (!path) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as SitemapState;
  } catch {
    return null;
  }
}

function pageText(locale: Locale, id: string) {
  const meta = messagesOf(locale.id) as Record<string, string>;
  const title = meta[id ? `meta.${id}.title` : "meta.home.title"]!;
  const description = meta[id ? `meta.${id}.description` : "meta.home.description"]!;
  return { meta, title, description, body: staticContent(id, { messages: meta, home: `${BASE}${locale.prefix}` }) };
}

// 每個語系、每個頁面的網址，sitemap.xml 用。回傳 sitemap 與這一版的 sitemap-state.json
function sitemap(ids: string[], previous: SitemapState | null, today: string) {
  const state: SitemapState = {};
  const entries = ids.flatMap((id) =>
    LOCALES.map((locale) => {
      const { title, description, body } = pageText(locale, id);
      const sha = createHash("sha256").update(`${title}\n${description}\n${body}`).digest("hex").slice(0, 16);
      const key = `${locale.prefix}${id}`;
      const before = previous?.[key];
      const lastmod = !previous ? "" : before && before.sha === sha ? before.lastmod : today;
      state[key] = { sha, lastmod };
      const links = [...LOCALES.map((l) => [l.lang, pageUrl(l, id)]), ["x-default", pageUrl(LOCALES[0], id)]]
        .map(([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${href}" />`)
        .join("\n");
      return `  <url>\n    <loc>${pageUrl(locale, id)}</loc>\n${lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : ""}${links}\n  </url>`;
    }),
  );
  return {
    xml: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join("\n")}\n</urlset>\n`,
    state: `${JSON.stringify(state, null, 1)}\n`,
  };
}

function localized(html: string, locale: Locale, id: string) {
  const { meta, title, description, body } = pageText(locale, id);
  return html
    .replace(/<html lang="[^"]*">/, `<html lang="${locale.lang}">`)
    // 404.html 沒有自己的網址，不寫 canonical 與分享卡片，也請搜尋引擎不要收錄
    .replace(
      /<title>[^<]*<\/title>/,
      `<title>${escape(title)}</title>\n    ${id === NOT_FOUND ? `<meta name="robots" content="noindex" />` : seoTags(locale, id, title, description, meta)}`,
    )
    .replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${escape(description)}"`)
    .replace(/<noscript>[^<]*<\/noscript>/, `<noscript>${escape(meta["app.noscript"]!)}</noscript>`)
    // 太舊的瀏覽器（iOS 16.4 以前）的提示，public/legacy-check.js 偵測到時才顯示
    .replace(/(<p id="legacy-browser"[^>]*>)[^<]*<\/p>/, `$1${escape(meta["app.legacy"]!)}</p>`)
    // public/ 的檔案 Vite 不改寫路徑，onion 版的網站在根目錄
    .replace(`<script src="/gears/legacy-check.js">`, `<script src="${BASE}legacy-check.js">`)
    // 這一頁的標題、說明與連到其他工具的連結（src/static-content.ts），打開之後換成工作台
    .replace(/<div id="app"><\/div>/, `<div id="app">${body}</div>`);
}

function toolPages(): Plugin {
  let template = "";
  return {
    name: "gears-tool-pages",
    enforce: "post",
    apply: "build",
    transformIndexHtml(html) {
      template = html;
      return localized(html, LOCALES[0], "");
    },
    generateBundle() {
      if (!template) throw new Error("index.html not found");
      for (const locale of LOCALES) {
        for (const id of ["", ...toolIds, ...pageIds]) {
          if (!locale.prefix && !id) continue; // 正體中文的首頁就是 index.html
          this.emitFile({ type: "asset", fileName: `${locale.prefix}${id ? `${id}/` : ""}index.html`, source: localized(template, locale, id) });
        }
      }
      // nginx 找不到檔案時送出（tools/nginx-gears.conf），語系由網址決定，打開之後畫面跟著換
      this.emitFile({ type: "asset", fileName: "404.html", source: localized(template, LOCALES[0], NOT_FOUND) });
      const today = new Date().toISOString().slice(0, 10);
      const map = sitemap(["", ...toolIds, ...pageIds.filter((id) => !labIds.includes(id))], previousState(), today);
      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: map.xml });
      this.emitFile({ type: "asset", fileName: "sitemap-state.json", source: map.state });
    },
  };
}

// 離線使用：建置完成後列出輸出目錄裡的檔案，產生 /gears/sw.js（範本在 src/sw/sw-template.js）。
// vendor/、models/ 底下的辨識模型、onnxruntime 的 WebAssembly（約 14 MB）與查證驗證內容憑證的
// c2pa 的 WebAssembly（約 9 MB）很大，不預先存，用到時才存進不隨版本清掉的快取，
// 每個檔案附上內容的雜湊（src/sw/sw-template.js 的 LAZY），換版本時只重新下載內容變了的（#142）。
// 版本是所有檔案內容的雜湊，任何檔案改了（包括每月更新的 165 清單），瀏覽器就會裝新的 service worker
function serviceWorker(base: string): Plugin {
  return {
    name: "gears-service-worker",
    apply: "build",
    closeBundle() {
      const dist = join(import.meta.dirname, OUT_DIR);
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const path = join(dir, name);
          if (statSync(path).isDirectory()) walk(path);
          else files.push(relative(dist, path).split("\\").join("/"));
        }
      };
      walk(dist);
      const lazy = (f: string) => f.startsWith("vendor/") || f.startsWith("models/") || /^assets\/(ort-wasm-|c2pa_bg-)/.test(f);
      const precache = files.filter((f) => !lazy(f) && f !== "sw.js" && f !== "sitemap-state.json" && !f.endsWith(".map")).sort();
      // 逐字稿的模型另外存（MODEL_DIRS），不列進來。本機建置時 public/models/whisper/ 會在 dist 裡
      const modelDirs = [...Object.values(whisper).map((m) => `models/whisper/${m.dir}/`), `models/speaker/${speakerModel.dir}/`];
      const sha = (f: string) => createHash("sha256").update(readFileSync(join(dist, f))).digest("hex").slice(0, 16);
      const lazyFiles = Object.fromEntries(
        files
          .filter((f) => lazy(f) && !f.endsWith(".map") && !f.startsWith("models/whisper/") && !f.startsWith("models/speaker/"))
          .sort()
          .map((f) => [f, sha(f)]),
      );
      const hash = createHash("sha256");
      for (const f of precache) hash.update(f).update(readFileSync(join(dist, f)));
      // 用到時才存的檔案換了內容，也要換一版 service worker，清單才會更新
      hash.update(JSON.stringify(lazyFiles));
      const template = readFileSync(join(import.meta.dirname, "src/sw/sw-template.js"), "utf8");
      writeFileSync(
        join(dist, "sw.js"),
        template
          .replace("__VERSION__", hash.digest("hex").slice(0, 16))
          .replace("__FILES__", JSON.stringify(precache))
          .replace("__MODEL_DIRS__", JSON.stringify(modelDirs))
          .replace("__LAZY__", JSON.stringify(lazyFiles))
          .replace("__BASE__", base),
      );
    },
  };
}

// 部署時 nginx 送的標頭（tools/nginx-gears.conf 引用），跟預覽伺服器送的是同一組。CSP 會跟著
// 大模型的 commit 變，所以每次建置都產生一份，m6 的拉取腳本（tools/m6-pull.sh）比對有變才換上、
// 檢查設定之後 reload。快取標頭的對照在 tools/nginx-gears.conf 的 map $gears_cache_control
// onion 版另外一份（nginx-headers-onion.conf），快取的對照是 $gears_onion_cache_control。
// 解析用的 Worker 各另外一份（nginx-worker-headers.conf、nginx-worker-headers-onion.conf），見 WORKER_CSP
function nginxHeaders(): Plugin {
  return {
    name: "gears-nginx-headers",
    apply: "build",
    closeBundle() {
      const lines = [
        "# 由 anoni-net/gears 的建置產生（vite.config.ts 的 nginxHeaders），不要手改",
        `add_header Content-Security-Policy "${HEADER_CSP}" always;`,
        ...Object.entries(headers).map(([name, value]) => `add_header ${name} "${value}" always;`),
        'add_header X-Content-Type-Options "nosniff" always;',
        `add_header Cache-Control ${ONION ? "$gears_onion_cache_control" : "$gears_cache_control"} always;`,
      ];
      // 解析用的 Worker 另外一份，只換掉 CSP，其他標頭相同（見 WORKER_CSP）
      const worker = lines.map((line) => (line.startsWith("add_header Content-Security-Policy ") ? `add_header Content-Security-Policy "${WORKER_CSP}" always;` : line));
      mkdirSync(join(import.meta.dirname, "deploy"), { recursive: true });
      const suffix = ONION ? "-onion" : "";
      writeFileSync(join(import.meta.dirname, `deploy/nginx-headers${suffix}.conf`), `${lines.join("\n")}\n`);
      writeFileSync(join(import.meta.dirname, `deploy/nginx-worker-headers${suffix}.conf`), `${worker.join("\n")}\n`);
    },
  };
}

// 建置時的 commit，偵錯輸出用來確認讀者跑的是哪一版。不在 git 裡建置時是 unknown
function git(args: string): string | null {
  try {
    return execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return null;
  }
}

const commit = () => git("rev-parse --short HEAD") ?? "unknown";

// 版本號是 commit 的時間（src/core/version.ts）。本機預覽有還沒 commit 的修改時，每次建置都是同一個
// commit，改用建置當下的時間，換版本的提示才分得出來。沒有 git 時也用建置當下的時間
const version = () => {
  const dirty = !!git("status --porcelain");
  const committed = dirty ? null : git("log -1 --format=%ct");
  return calver(Number(committed ?? Date.now() / 1000));
};

// cross-origin isolation：逐字稿的 WebAssembly 要用多執行緒，頁面要在這兩個標頭底下。
// 工作台所有的資源都來自自己的網域，加上之後不影響其他功能。部署時 nginx 也要送一樣的標頭
const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

// 用不到的裝置權限一律關掉，相機與麥克風只給頁面自己（QR code、面對面傳送、視訊通話）。只有 Chromium
// 認得這個標頭。沒有列的照瀏覽器的預設值：剪貼簿、分享、螢幕喚醒都是自己的頁面可以用。新功能要用到
// 清單裡的權限時先改這裡，寫了 Chromium 不認得的名稱會在主控台留下警告
const permissions = [
  "camera=(self)",
  "microphone=(self)",
  ...["geolocation", "payment", "usb", "serial", "bluetooth", "hid", "midi", "display-capture", "browsing-topics"].map((name) => `${name}=()`),
].join(", ");

// 每個回應都送的標頭，CSP 另外加。值只能是一段沒有雙引號、反斜線與 $ 的字串，m6 的拉取腳本才會裝
// （tools/m6-pull.sh 的 HEADER_LINE）。
// Referrer-Policy 在 clearnet 會被 Cloudflare 的 Add security headers 換成 same-origin，頁面靠 index.html
// 的 meta 標籤維持 no-referrer，onion 版照這裡的
const headers = { ...isolation, "Permissions-Policy": permissions, "Referrer-Policy": "no-referrer" };

export default defineConfig({
  base: BASE,
  server: { headers },
  // 預覽伺服器另外用標頭送 CSP：Web Worker 不受頁面 meta 標籤的 CSP 約束，要靠標頭。
  // 部署時 nginx 也要送一樣的 CSP 標頭（開發伺服器需要內嵌腳本，不加）
  // anoni.net：使用統計的測試把這個主機名指到預覽伺服器（tests/e2e/analytics.spec.ts）
  preview: {
    headers: { ...headers, "Content-Security-Policy": HEADER_CSP },
    allowedHosts: ["anoni.net"],
    // 遠端傳送的轉送服務（server/）。正式環境由 nginx 轉過去，瀏覽器測試由 playwright.config.ts
    // 另外起一個轉送服務，網址跟正式環境一樣在網站底下，CSP 的 'self' 就涵蓋
    proxy: { [`${BASE}relay/`]: { target: `http://127.0.0.1:${process.env.RELAY_PORT ?? 8791}`, ws: true } },
  },
  // Worker 裡用 import() 延後載入 Transformers.js 與 OpenCC，要輸出成 ES 模組
  worker: { format: "es" },
  define: { __GEARS_COMMIT__: JSON.stringify(commit()), __GEARS_VERSION__: JSON.stringify(version()), __GEARS_ONION__: JSON.stringify(ONION) },
  plugins: [csp(), toolPages(), serviceWorker(BASE), nginxHeaders(), workerHeaders()],
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },
  build: {
    target: "es2022",
    outDir: OUT_DIR,
    // 小檔案也輸出成獨立檔案，不內嵌成 data: 網址，CSP 才看得到每一個資源
    assetsInlineLimit: 0,
  },
});
