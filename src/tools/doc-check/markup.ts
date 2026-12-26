import type { Format } from "../../core/bytes.ts";
import { type CheckCode, Collector, isUnc } from "./common.ts";
import { type HtmlTag, OwnEntities, decodeEntities, scanHtml } from "./html-scan.ts";

// ── HTML 與 SVG ────────────────────────────────────────────────────────────

// HTML 顯示時會去載入的外部位址（圖片、樣式、頁框）。信件檢查用來找出內文的追蹤圖片
export function remoteResources(html: string): string[] {
  const out = new Collector();
  checkMarkup(out, html, "html");
  return [...new Set(out.items.flatMap((i) => (i.kind === "connect" && i.url ? [i.url] : [])))];
}

// 標籤的 src、href 指到外面時算哪一種，沒有列的是 remote-other
const MARKUP_CONNECT: Record<string, CheckCode> = {
  img: "remote-image",
  image: "remote-image",
  input: "remote-image",
  source: "remote-image",
  video: "remote-object",
  audio: "remote-object",
  track: "remote-object",
  iframe: "remote-frame",
  frame: "remote-frame",
  embed: "remote-object",
  object: "remote-object",
  applet: "remote-object",
  link: "remote-style",
  use: "remote-image",
  feimage: "remote-image",
  // Outlook 的 VML
  imagedata: "remote-image",
  fill: "remote-image",
};

// 會去連線的 link，其他的（canonical、alternate）只是說明
const LINK_LOADS = /stylesheet|icon|preload|prefetch|preconnect|prerender|manifest/i;

// 照瀏覽器的規則整理網址：前後的空白與中間的 Tab、換行拿掉，反斜線當成斜線，https:/主機 也連得到主機。
// base 是 <base href> 指到外面時的位址，相對路徑接在它後面
function webTarget(value: string, base?: string): string | null {
  const v = value.replace(/^[\u0000-\u0020]+|(?<![\u0000-\u0020])[\u0000-\u0020]+$/g, "").replace(/[\t\r\n]/g, "");
  if (!v) return null;
  const scheme = /^(https?|ftp|wss?):[\\/]*/i.exec(v);
  if (scheme) return v.length > scheme[0].length ? `${scheme[1]!.toLowerCase()}://${v.slice(scheme[0].length)}` : null;
  if (/^(file|smb):/i.test(v) || v.startsWith("\\\\")) return isUnc(v) ? v : null;
  if (/^[\\/]{2}/.test(v)) return /^[\\/]+[^\\/]/.test(v) ? `https://${v.replace(/^[\\/]+/, "")}` : null;
  if (!base || /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith("#")) return null;
  try {
    return new URL(v, base).href;
  } catch {
    return null;
  }
}

// CSS 的跳脫（\68 ttp）先解開。解出來是引號、括號與空白時換成 %xx，不影響後面找字串的結尾
const cssUnescape = (css: string) =>
  css.includes("\\")
    ? css.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\s\S]))/gi, (_, hex: string | undefined, char: string | undefined) => {
        if (!hex && /[\r\n\f]/.test(char!)) return "";
        const code = hex ? parseInt(hex, 16) : char!.codePointAt(0)!;
        const text = code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
        return /["'()\\\s]/.test(text) ? `%${code.toString(16).padStart(2, "0")}` : text;
      })
    : css;

// url()、@import 與 image-set() 裡的網址
function cssUrls(css: string): string[] {
  const plain = cssUnescape(css);
  const found = new Set<string>();
  const take = (re: RegExp, text: string) => {
    for (const m of text.matchAll(re)) found.add(m[1] ?? m[2] ?? m[3] ?? "");
  };
  // 註解拿掉之後再看一次：@import/**/"…" 要拿掉才認得，網址裡剛好有 /* 時又不能拿掉
  for (const text of new Set([plain, plain.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, " ")])) {
    take(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']*))/gi, text);
    take(/@import\s*(?:"([^"]*)"|'([^']*)')/gi, text);
    for (const set of text.matchAll(/image-set\(([^;{}]*)/gi)) take(/"([^"]*)"|'([^']*)'/g, set[1]!);
  }
  return [...found];
}

// srcset：網址與寬度用逗號隔開，網址裡也可能有逗號，後面沒有空白的不算分隔
const srcsetUrls = (value: string) => value.split(/,(?=\s)|\s,/).map((s) => s.trim().split(/\s+/)[0] ?? "");

// SVG 的 DOCTYPE 裡可以自己定義實體，值又可以用其他實體組成
function ownEntities(text: string): OwnEntities {
  const own = new OwnEntities();
  const at = text.search(/<!DOCTYPE/i);
  const doctype = at < 0 ? undefined : /^<!DOCTYPE[^[>]*\[([\s\S]*?)\]\s*>/i.exec(text.slice(at))?.[1];
  for (const m of (doctype ?? "").matchAll(/<!ENTITY\s+([\w.-]+)\s+(?:"([^"]*)"|'([^']*)')/g)) {
    if (own.size >= 100) break;
    own.set(m[1]!, decodeEntities(m[2] ?? m[3] ?? "", own).slice(0, 4096));
  }
  return own;
}

// 每個相對路徑都會接上一次 <base href>，很長的只留主機，不然合起來是檔案的好幾千倍
function shortBase(url: string | null): string | undefined {
  if (!url || url.length <= 2048) return url ?? undefined;
  try {
    return `${new URL(url).origin}/`;
  } catch {
    return undefined;
  }
}

const MAX_SRCDOC = 3;

export function checkMarkup(out: Collector, text: string, format: Format, depth = 0) {
  const entities = format === "svg" ? ownEntities(text) : undefined;
  let base: string | undefined;
  // SVG 裡的 title、style 這類是一般的元素，可以自行結束，裡面也可以有標籤，看到 svg 之後兩種規則都看
  let foreign = format === "svg";

  const connect = (code: CheckCode, value: string | undefined, tag: string) => {
    if (value === undefined) return;
    if (/^[\u0000-\u0020]*javascript:/i.test(value.replace(/[\t\r\n]/g, ""))) out.add({ kind: "code", code: "javascript", name: `<${tag}>` });
    const url = webTarget(value, base);
    if (url) out.add({ kind: "connect", code, url });
  };
  const link = (code: CheckCode, value: string | undefined) => {
    const url = value === undefined ? null : webTarget(value);
    if (url) out.add({ kind: "link", code, url });
  };
  const css = (value: string) => {
    for (const url of cssUrls(value)) connect(format === "svg" ? "remote-image" : "remote-style", url, "style");
  };

  const visit = ({ name, attrs }: HtmlTag) => {
    const local = name.split(":").at(-1)!;
    const get = (key: string) => attrs.get(key);
    const href = get("href") ?? get("xlink:href");
    const kind = MARKUP_CONNECT[local] ?? "remote-other";

    if (local === "svg" || local === "math") foreign = true;
    if (local === "script") out.add({ kind: "code", code: "javascript", url: webTarget(get("src") ?? href ?? "", base) ?? undefined });
    else if (local === "base") {
      base ??= shortBase(webTarget(href ?? ""));
    } else if (local === "a" || local === "area") {
      link("hyperlink", href);
      if (href && /^\s*javascript:/i.test(href)) out.add({ kind: "code", code: "javascript", name: `<${name}>` });
      for (const url of (get("ping") ?? "").split(/\s+/)) link("submit-form", url);
    } else if (local === "link") {
      if (LINK_LOADS.test(get("rel") ?? "")) connect(kind, href, name);
    } else connect(kind, href, name);

    if (local === "meta" && /refresh/i.test(get("http-equiv") ?? "")) {
      const target = /^[\s\d.]*[;,\s]\s*(?:url\s*=\s*)?["']?([^"']*)/i.exec(get("content") ?? "")?.[1];
      connect("open-uri", target, name);
    }
    if (local !== "script") for (const key of ["src", "lowsrc", "dynsrc"]) connect(kind, get(key), name);
    if (local === "object" || local === "applet" || local === "embed") for (const key of ["data", "codebase"]) connect(kind, get(key), name);
    if (local === "html") connect("remote-other", get("manifest"), name);
    if (local === "form") link("submit-form", get("action"));
    link("submit-form", get("formaction"));
    connect("remote-image", get("background"), name);
    connect("remote-image", get("poster"), name);
    for (const key of ["srcset", "imagesrcset"]) for (const url of srcsetUrls(get(key) ?? "")) connect("remote-image", url, name);
    // SVG 的動畫可以在顯示時換掉網址
    if (/^(set|animate)$/.test(local) && /href$/i.test(get("attributename") ?? "")) {
      for (const key of ["to", "from", "by"]) connect("remote-image", get(key), name);
      for (const url of (get("values") ?? "").split(";")) connect("remote-image", url, name);
    }
    const srcdoc = get("srcdoc");
    if (srcdoc && depth < MAX_SRCDOC) checkMarkup(out, srcdoc, "html", depth + 1);

    let handlers = false;
    for (const [key, value] of attrs) {
      if (key === "style" || /url\s*\(/i.test(value)) css(value);
      if (/^on[a-z]+$/.test(key)) handlers = true;
    }
    // onload、onclick 這類屬性裡的程式
    if (handlers) out.add({ kind: "code", code: "javascript", name: `<${name}>` });
  };

  const scan = (html: string) =>
    scanHtml(
      html,
      {
        tag: visit,
        raw(tag, content) {
          if (tag.name === "style") css(entities ? decodeEntities(content, entities) : content);
          if (foreign && (tag.selfClosing || (tag.name !== "style" && tag.name !== "script"))) scan(content);
        },
        instruction(body) {
          const href = /^xml-stylesheet\s[\s\S]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(body);
          if (href) connect("remote-style", decodeEntities(href[1] ?? href[2]!, entities), "?xml-stylesheet");
        },
      },
      entities,
    );
  scan(text);
}
