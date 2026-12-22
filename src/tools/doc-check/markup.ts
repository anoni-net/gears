import type { Format } from "../../core/bytes.ts";
import { type CheckCode, Collector, remoteTarget, urlsIn } from "./common.ts";

// ── HTML 與 SVG ────────────────────────────────────────────────────────────

// HTML 顯示時會去載入的外部位址（圖片、樣式、頁框）。信件檢查用來找出內文的追蹤圖片
export function remoteResources(html: string): string[] {
  const out = new Collector();
  checkMarkup(out, html, "html");
  return out.items.flatMap((i) => (i.kind === "connect" && i.url ? [i.url] : []));
}

const MARKUP_CONNECT: Record<string, CheckCode> = {
  img: "remote-image",
  image: "remote-image",
  source: "remote-image",
  video: "remote-object",
  audio: "remote-object",
  iframe: "remote-frame",
  frame: "remote-frame",
  embed: "remote-object",
  object: "remote-object",
  link: "remote-style",
  use: "remote-image",
  feImage: "remote-image",
};

export function checkMarkup(out: Collector, text: string, format: Format) {
  // 不用完整的 HTML 解析器：抓出標籤與屬性就夠判斷，script 與 style 的內容另外看
  for (const m of text.matchAll(/<([a-zA-Z][\w:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g)) {
    const tag = m[1]!.toLowerCase();
    const local = tag.split(":").at(-1)!;
    const attrs = new Map<string, string>();
    for (const a of m[2]!.matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      attrs.set(a[1]!.toLowerCase(), a[2] ?? a[3] ?? a[4] ?? "");
    }
    const src = attrs.get("src") ?? attrs.get("href") ?? attrs.get("xlink:href") ?? attrs.get("data") ?? attrs.get("poster") ?? "";
    const url = remoteTarget(src);
    if (local === "script") {
      out.add({ kind: "code", code: "javascript", url: url ?? undefined });
      continue;
    }
    if (local === "a") {
      if (url) out.add({ kind: "link", code: "hyperlink", url });
      continue;
    }
    if (local === "form") {
      const action = remoteTarget(attrs.get("action") ?? "");
      if (action) out.add({ kind: "link", code: "submit-form", url: action });
      continue;
    }
    if (local === "meta" && /refresh/i.test(attrs.get("http-equiv") ?? "")) {
      for (const u of urlsIn(attrs.get("content") ?? "")) out.add({ kind: "connect", code: "open-uri", url: u });
      continue;
    }
    if (local === "link" && !/stylesheet|icon|preload|prefetch|manifest/i.test(attrs.get("rel") ?? "")) continue;
    if (url) out.add({ kind: "connect", code: MARKUP_CONNECT[local] ?? "remote-other", url });
    for (const s of (attrs.get("srcset") ?? "").split(",")) {
      const u = remoteTarget(s.trim().split(/\s+/)[0] ?? "");
      if (u) out.add({ kind: "connect", code: "remote-image", url: u });
    }
    // onload、onclick 這類屬性裡的程式
    if ([...attrs.keys()].some((k) => /^on[a-z]+$/.test(k))) out.add({ kind: "code", code: "javascript", name: `<${tag}>` });
  }
  // CSS 的 url() 與 @import
  for (const m of text.matchAll(/(?:url\(\s*["']?|@import\s+["'])([^"')\s]+)/gi)) {
    const url = remoteTarget(m[1]!);
    if (url) out.add({ kind: "connect", code: format === "svg" ? "remote-image" : "remote-style", url });
  }
}
