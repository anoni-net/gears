import { binaryToBytes, bytesToBinary } from "../../core/bytes.ts";
import { type Finding, type RunResult } from "../../core/tool.ts";
import { Tally } from "./package.ts";
import { other } from "./preview.ts";

// HTML。另存網頁時瀏覽器會在開頭加上「saved from url=」的註解，記著原本的網址；
// 編輯器與網站產生器留下 meta 標籤（作者、產生的軟體、描述、社群分享的網址與圖片）。
//
// 註解與不影響顯示的 meta 拿掉，script、style、textarea、title 裡的內容不動。
// 一個位元組對一個字元讀進來再寫回去（`bytesToBinary`），Big5 這類編碼的網頁不會被改壞。

// 影響顯示或安全的 meta 保留
const KEEP_NAMES = new Set(["viewport", "theme-color", "color-scheme", "supported-color-schemes", "referrer", "robots", "format-detection"]);
const KEEP_HTTP_EQUIV = new Set(["content-type", "content-security-policy", "x-ua-compatible", "content-language"]);

const ATTR = /\b(name|property|http-equiv|charset|itemprop|content)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/gi;

type Token = { kind: "comment" | "raw" | "meta"; start: number; end: number };

// 從頭到尾掃一次，找出註解、內容不動的標籤與 meta。沒有寫完的標籤不會再找第二次，花的時間跟檔案的長度成正比
function* tokens(text: string): Generator<Token> {
  const open = /<!--|<(script|style|textarea|title)\b|<meta\b/gi;
  const unclosed = new Set<string>(); // 後面已經沒有結束標籤的
  const metaEnd = metaEnds(text);
  let noMore = false; // 後面已經沒有 >
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const start = m.index;
    let end = -1;
    let kind: Token["kind"] = "comment";
    if (m[0] === "<!--") {
      const close = /--!?>/g;
      close.lastIndex = start + 2; // <!--> 與 <!---> 是空的註解
      end = close.exec(text) ? close.lastIndex : text.length;
    } else if (noMore) continue;
    else if (m[1]) {
      kind = "raw";
      const name = m[1].toLowerCase();
      if (unclosed.has(name)) continue;
      const gt = text.indexOf(">", open.lastIndex);
      if (gt < 0) noMore = true;
      else {
        const close = new RegExp(`</${name}(?=[\\s/>])`, "gi");
        close.lastIndex = gt + 1;
        end = close.exec(text) ? text.indexOf(">", close.lastIndex) + 1 : 0;
        if (!end) {
          end = -1;
          unclosed.add(name);
        }
      }
    } else {
      kind = "meta";
      end = metaEnd(open.lastIndex);
    }
    if (end < 0) continue;
    yield { kind, start, end };
    open.lastIndex = end;
  }
}

// 標籤的 >，引號裡的不算，沒有找到時是 -1。from 一次比一次後面，記住下一個引號或 > 在哪裡，
// 以及從哪些引號往後找過、沒有找到，不重複找同一段
function metaEnds(text: string): (from: number) => number {
  const failed = new Set<number>();
  let first = -1;
  const next = (from: number) => {
    const stop = /["'>]/g;
    stop.lastIndex = from;
    return stop.exec(text)?.index ?? text.length;
  };
  return (from) => {
    if (first < from) first = next(from);
    const passed: number[] = [];
    for (let at = first; at < text.length && !failed.has(at); ) {
      if (text[at] === ">") return at + 1;
      passed.push(at);
      const close = text.indexOf(text[at]!, at + 1);
      if (close < 0) break;
      at = next(close + 1);
    }
    for (const at of passed) failed.add(at);
    return -1;
  };
}

const latin1 = bytesToBinary;
const toBytes = binaryToBytes;
// 註解與 meta 的內容多半是 UTF-8，顯示時試著解開
const readable = (text: string) => new TextDecoder().decode(toBytes(text)).trim().slice(0, 120);

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(ATTR)) out[m[1]!.toLowerCase()] = m[2]!.replace(/^["']|["']$/g, "");
  return out;
}

function keepMeta(tag: string): boolean {
  const a = attrs(tag);
  if ("charset" in a) return true;
  if (a["http-equiv"] && KEEP_HTTP_EQUIV.has(a["http-equiv"].toLowerCase())) return true;
  return !!a.name && KEEP_NAMES.has(a.name.toLowerCase());
}

export function stripHtml(bytes: Uint8Array): RunResult {
  const tally = new Tally();
  const text = latin1(bytes);
  const out: string[] = [];
  let at = 0;
  for (const { kind, start, end } of tokens(text)) {
    if (kind === "raw" || (kind === "meta" && keepMeta(text.slice(start, end)))) continue;
    tally.add(kind === "comment" ? "comment" : "html-meta");
    out.push(text.slice(at, start));
    at = end;
  }
  out.push(text.slice(at));
  return { data: toBytes(out.join("")), report: { removed: tally.items(), kept: [{ code: "html-content" }] } };
}

export function inspectHtml(bytes: Uint8Array): Finding[] {
  const findings: Finding[] = [];
  const source = latin1(bytes);
  for (const { kind, start, end } of tokens(source)) {
    if (kind === "raw") continue;
    const match = source.slice(start, end);
    if (kind === "comment") {
      const text = readable(match.replace(/^<!--(?:-?>)?|--!?>$/g, ""));
      const saved = /saved from url=\(\d+\)(\S+)/i.exec(text);
      findings.push(saved ? { code: "path", value: saved[1] } : { code: "comment", value: text || undefined });
      continue;
    }
    if (keepMeta(match)) continue;
    const a = attrs(match);
    const key = (a.name ?? a.property ?? a.itemprop ?? a["http-equiv"] ?? "").toLowerCase();
    const value = a.content ? readable(a.content) : undefined;
    if (key === "author" || key.endsWith(":author") || key === "dc.creator") findings.push({ code: "owner", value });
    else if (key === "generator") findings.push({ code: "software", value });
    else if (key === "description" || key === "keywords" || key.endsWith(":title") || key.endsWith(":description")) findings.push({ code: "text", value });
    else if (key.endsWith(":url")) findings.push({ code: "path", value });
    else findings.push(other(key || "meta", value));
  }
  return findings;
}
