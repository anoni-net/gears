import { safeName } from "../../core/filename.ts";
import { binaryToBytes, bytesToBinary } from "../../core/bytes.ts";
import { remoteResources } from "../doc-check/index.ts";
import { type TimeValue, emailTime } from "../verify/times.ts";

// 電子郵件的原始檔（.eml，或從郵件軟體「顯示原始郵件」複製的文字）。只讀，不連網：
// 寄件驗證只讀收件伺服器已經記在信裡的結果，不自己查 DNS。
//
// 結構是一段標頭、一個空行、接著內文。標頭可以折成好幾行（下一行以空白開頭），非英文的
// 文字寫成 =?UTF-8?B?…?= 這種編碼。內文是 MIME，可能一層包一層，附件用 base64 編碼。

export interface Header {
  name: string;
  value: string; // 展開折行、解開編碼之後的值
}

export interface Address {
  name?: string;
  address: string;
  domain: string; // 小寫
}

export interface Hop {
  from?: string;
  by?: string;
  with?: string;
  ip?: string;
  time?: TimeValue;
}

export interface AuthResult {
  method: string; // spf、dkim、dmarc、arc……
  result: string; // pass、fail、softfail、none……
  props: Record<string, string>; // header.from、smtp.mailfrom、header.d 這類
}

export interface AuthRecord {
  authserv?: string; // 記下結果的伺服器。微軟的郵件服務不寫這一段
  results: AuthResult[];
  hops: number; // 標頭裡這一筆的上面有幾個 Received
}

export interface Attachment {
  name: string;
  type: string;
  data: Uint8Array;
}

export interface Message {
  headers: Header[];
  from?: Address;
  otherFrom: Address[]; // 第一個以外的寄件人，正常的信只有一個
  replyTo: Address[];
  to: Address[];
  returnPath?: string;
  subject?: string;
  date?: TimeValue;
  messageId?: string;
  mailer?: string;
  received: Hop[]; // 跟標頭的順序相同：最上面是最後一站（收件的伺服器）
  auth: AuthRecord[];
  dkimDomains: string[];
  attachments: Attachment[];
  links: string[];
  // HTML 內文顯示時會載入的外部圖片與樣式。郵件軟體顯示圖片時就會去抓，常拿來確認收件人打開了信
  remote: string[];
  hasBody: boolean;
  // 內文的純文字：有 text/plain 就用它，只有 HTML 時拿掉標籤。檔案畫面的預覽用，不算繪 HTML
  text: string;
}

// 一個位元組對一個字元，轉回位元組時一個不差（TextDecoder 的 latin1 其實是 windows-1252，見 bytes.ts）
const latin1 = bytesToBinary;
const toBytes = binaryToBytes;

function decodeCharset(bytes: Uint8Array, charset = "utf-8"): string {
  try {
    return new TextDecoder(charset.trim().toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

// 標頭裡直接寫 UTF-8 的位元組（現在很常見），用 latin1 讀進來之後要轉回去
function fixRaw(value: string): string {
  if (!/[\x80-\xff]/.test(value)) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(toBytes(value));
  } catch {
    return value;
  }
}

function decodeQ(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "_") out.push(0x20);
    else if (c === "=" && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
      out.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(c.charCodeAt(0) & 0xff);
  }
  return new Uint8Array(out);
}

function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, "");
  try {
    return toBytes(atob(clean.slice(0, clean.length - (clean.length % 4)) || ""));
  } catch {
    return new Uint8Array(0);
  }
}

// =?charset?B?…?= 與 =?charset?Q?…?=，相鄰的編碼字之間的空白不算
export function decodeWords(value: string): string {
  return fixRaw(value)
    .replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([BbQq])\?([^?]*)\?=/g, (_, charset: string, enc: string, text: string) =>
      decodeCharset(enc.toUpperCase() === "B" ? decodeBase64(text) : decodeQ(text), charset),
    );
}

function parseHeaders(block: string): Header[] {
  const headers: Header[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length) {
      headers.at(-1)!.value += ` ${line.trim()}`;
      continue;
    }
    const m = /^([!-9;-~]+):\s*(.*)$/.exec(line);
    if (m) headers.push({ name: m[1]!, value: m[2]! });
  }
  return headers.map((h) => ({ name: h.name, value: decodeWords(h.value.trim()) }));
}

// 依逗號分開，引號與角括號裡的逗號不算
function splitList(value: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = false;
  let angle = 0;
  for (const c of value) {
    if (c === '"') quote = !quote;
    else if (!quote && c === "<") angle++;
    else if (!quote && c === ">") angle = Math.max(0, angle - 1);
    if (c === "," && !quote && !angle) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

// @ 的前後都要有字
const hasAt = (word: string) => word.slice(1, -1).includes("@");

export function parseAddress(text: string): Address | undefined {
  // 「名稱 <地址>」取最後一個角括號，否則取第一個帶著 @ 的字。不用一條正規表示式比對整段：
  // 沒有 @ 的長字串會從每個位置重新比對到底
  const value = text.trim();
  const open = value.endsWith(">") ? value.lastIndexOf("<") : -1;
  const inner = open >= 0 ? value.slice(open + 1, -1).trim() : "";
  const angle = hasAt(inner) && !/[<>\s]/.test(inner);
  const address = angle ? inner : text.split(/[\s<>"]+/).find(hasAt);
  if (!address) return undefined;
  const name = (angle ? value.slice(0, open) : undefined)?.trim().replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1").trim();
  return { name: name || undefined, address, domain: address.split("@").pop()!.toLowerCase().replace(/(?<![>.])[>.]+$/, "") };
}

const addresses = (value: string | undefined) => (value ? splitList(value).map(parseAddress).filter((a): a is Address => !!a) : []);

// 拿掉括號裡的註解
const stripComments = (text: string) => {
  let out = text;
  for (let i = 0; i < 3; i++) out = out.replace(/\([^()]*\)/g, " ");
  return out.replace(/\s+/g, " ").trim();
};

// 依分號分開，引號與括號（註解）裡的分號不算。註解裡會照錄寄件端給的字串，要先拿掉再看結果
function authSegments(value: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = false;
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === "\\" && (quote || depth)) {
      if (!depth) cur += c + (value[i + 1] ?? "");
      i++;
    } else if (c === '"' && !depth) {
      quote = !quote;
      cur += c;
    } else if (c === "(" && !quote) depth++;
    else if (c === ")" && !quote && depth) {
      depth--;
      cur += " ";
    } else if (depth) continue;
    else if (c === ";" && !quote) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.replace(/\s+/g, " ").trim());
}

const RESULT = /^([a-z0-9-]+)(?:\/\d+)?\s*=\s*([a-z]+)(?:\s+(.*))?$/i;

export function parseAuth(value: string, hops = 0): AuthRecord {
  const segments = authSegments(value);
  const authserv = RESULT.test(segments[0] ?? "") ? undefined : segments.shift()?.split(" ")[0]?.toLowerCase() || undefined;
  const results: AuthResult[] = [];
  for (const seg of segments) {
    const m = RESULT.exec(seg);
    if (!m) continue;
    const props: Record<string, string> = {};
    for (const p of (m[3] ?? "").matchAll(/(?<![a-z0-9.-])([a-z0-9.-]+)=("(?:[^"\\]|\\.)*"|[^\s"]\S*)/gi)) props[p[1]!.toLowerCase()] ??= p[2]!.replace(/^"|"$/g, "");
    results.push({ method: m[1]!.toLowerCase(), result: m[2]!.toLowerCase(), props });
  }
  return { authserv, results, hops };
}

export function parseReceived(value: string): Hop {
  const semi = value.lastIndexOf(";");
  const main = semi >= 0 ? value.slice(0, semi) : value;
  const hop: Hop = { time: semi >= 0 ? emailTime(value.slice(semi + 1)) : undefined };
  const word = (key: string) => new RegExp(`(?:^|\\s)${key}\\s+([^\\s;]+)`, "i").exec(stripComments(main))?.[1];
  hop.from = word("from");
  hop.by = word("by");
  hop.with = word("with");
  // IP 位址通常寫在 from 後面的括號裡：(mail.example.com [192.0.2.1])
  const fromPart = /(?:^|\s)from\s+([\s\S]*?)(?:\sby\s|$)/i.exec(main)?.[1] ?? "";
  hop.ip = /\[(?:IPv6:)?([0-9a-f.:]+)\]/i.exec(fromPart)?.[1];
  return hop;
}

function params(value: string): { main: string; params: Record<string, string> } {
  const parts: string[] = [];
  let cur = "";
  let quote = false;
  for (const c of value) {
    if (c === '"') quote = !quote;
    if (c === ";" && !quote) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  const out: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const m = /^\s*([^=\s]+)\s*=\s*(.*)$/.exec(p);
    if (m) out[m[1]!.toLowerCase()] = m[2]!.trim().replace(/^"(.*)"$/, "$1");
  }
  return { main: (parts[0] ?? "").trim().toLowerCase(), params: out };
}

// RFC 2231：filename*=UTF-8''%E6%AA%94.pdf，也可能拆成 filename*0*=、filename*1*=
function paramText(p: Record<string, string>, key: string): string | undefined {
  if (p[key]) return decodeWords(p[key]!);
  const pieces = Object.keys(p)
    .filter((k) => k.startsWith(`${key}*`))
    .sort((a, b) => (Number(/\*(\d+)/.exec(a)?.[1] ?? 0) - Number(/\*(\d+)/.exec(b)?.[1] ?? 0)));
  if (!pieces.length) return undefined;
  const encoded = pieces.some((k) => k.endsWith("*"));
  let joined = pieces.map((k) => p[k]!).join("");
  let charset = "utf-8";
  if (encoded) {
    const m = /^([^']*)'[^']*'(.*)$/.exec(joined);
    if (m) {
      charset = m[1] || "utf-8";
      joined = m[2]!;
    }
    return decodeCharset(toBytes(decodeURIComponentBytes(joined)), charset);
  }
  return joined;
}

function decodeURIComponentBytes(text: string): string {
  return text.replace(/%([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function decodeBody(body: string, encoding: string): Uint8Array {
  const enc = encoding.trim().toLowerCase();
  if (enc === "base64") return decodeBase64(body);
  if (enc === "quoted-printable") return decodeQ(body.replace(/=\r?\n/g, "").replace(/_/g, "=5F"));
  return toBytes(body);
}

const LINK = /https?:\/\/[^\s"'<>()[\]{}]+/gi;

interface Collected {
  attachments: Attachment[];
  texts: string[];
  plain: string[];
  html: string[];
}

function walk(raw: string, collected: Collected, depth = 0) {
  const split = /\r?\n\r?\n/.exec(raw);
  const headers = parseHeaders(split ? raw.slice(0, split.index) : raw);
  const body = split ? raw.slice(split.index + split[0].length) : "";
  const get = (name: string) => headers.find((h) => h.name.toLowerCase() === name)?.value;
  const type = params(get("content-type") ?? "text/plain");
  const disposition = params(get("content-disposition") ?? "");
  if (type.main.startsWith("multipart/") && type.params.boundary && depth < 8) {
    const boundary = `--${type.params.boundary}`;
    const parts = body.split(new RegExp(`\\r?\\n?${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?[ \\t]*\\r?\\n?`));
    for (const part of parts.slice(1)) if (part.trim()) walk(part, collected, depth + 1);
    return;
  }
  if (type.main === "message/rfc822" && depth < 8) {
    // 轉寄的信當成附件，原樣交出來
    collected.attachments.push({ name: safeName(paramText(disposition.params, "filename") ?? "", "message.eml"), type: type.main, data: toBytes(body) });
    return;
  }
  const name = paramText(disposition.params, "filename") ?? paramText(type.params, "name");
  const data = decodeBody(body, get("content-transfer-encoding") ?? "7bit");
  if (name || disposition.main === "attachment" || !type.main.startsWith("text/")) {
    collected.attachments.push({ name: safeName(name ?? "", `attachment-${collected.attachments.length + 1}`), type: type.main, data });
  } else {
    const text = decodeCharset(data, type.params.charset);
    collected.texts.push(text);
    if (type.main === "text/html") collected.html.push(text);
    else collected.plain.push(text);
  }
}

// 超出 Unicode 範圍的編號照瀏覽器的做法換成 U+FFFD
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "\ufffd");
const unescapeHtml = (s: string) => s.replace(/&amp;/g, "&").replace(/&#x([0-9a-f]+);/gi, (_, h: string) => codePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d: string) => codePoint(+d));

// 拿掉標籤，從頭到尾只掃一次。沒有結尾的 script 與註解只拿掉開頭那個標籤，後面的字留著
function stripTags(html: string): string {
  const out: string[] = [];
  // 後面已經沒有結尾時記下來，不必每遇到一個開頭就再找到底
  const missing = new Set<string>();
  const after = (key: string, find: () => number) => {
    if (missing.has(key)) return -1;
    const end = find();
    if (end < 0) missing.add(key);
    return end;
  };
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) break;
    out.push(html.slice(at, open));
    let end = -1;
    const raw = /^<(script|style|head|title)\b/i.exec(html.slice(open, open + 8))?.[1]?.toLowerCase();
    if (raw) {
      end = after(raw, () => {
        const close = new RegExp(`</${raw}\\s*>`, "gi");
        close.lastIndex = open;
        return close.exec(html) ? close.lastIndex : -1;
      });
    } else if (html.startsWith("<!--", open)) {
      end = after("-->", () => {
        const i = html.indexOf("-->", open + 4);
        return i < 0 ? -1 : i + 3;
      });
    }
    if (end < 0) {
      const close = html.indexOf(">", open);
      // 後面沒有標籤了，剩下的都是文字
      if (close < 0) {
        at = open;
        break;
      }
      end = close + 1;
      if (/^<(?:br\b|\/(?:p|div|tr|li|h[1-6]|table|blockquote)\s*>)/i.test(html.slice(open, Math.min(end, open + 64)))) out.push("\n");
    }
    at = end;
  }
  out.push(html.slice(at));
  return out.join("");
}

// HTML 內文換成純文字：script 與 style 整段拿掉，換段的標籤換成換行，其他標籤拿掉。只當文字顯示，
// 不交給瀏覽器算繪，信裡的圖片與追蹤用的資源不會被載入
export function htmlToText(html: string): string {
  return unescapeHtml(
    stripTags(html)
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'"),
  )
    .replace(/(?<![ \t])[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseEmail(input: Uint8Array | string): Message {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  // mbox 匯出的信開頭多一行「From 寄件人 時間」，沒有冒號
  const raw = latin1(bytes).replace(/^[\s﻿]+/, "").replace(/^From [^\r\n]*\r?\n/, "");
  const split = /\r?\n\r?\n/.exec(raw);
  const head = split ? raw.slice(0, split.index) : raw;
  const headers = parseHeaders(head);
  const get = (name: string) => headers.find((h) => h.name.toLowerCase() === name)?.value;
  const all = (name: string) => headers.filter((h) => h.name.toLowerCase() === name).map((h) => h.value);

  const collected: Collected = { attachments: [], texts: [], plain: [], html: [] };
  const hasBody = !!split && raw.slice(split.index + split[0].length).trim().length > 0;
  if (hasBody) {
    try {
      walk(raw, collected);
    } catch {
      // 內文結構壞掉時只看標頭
    }
  }
  // 內文顯示時就會載入的外部資源另外列，不算進連結
  const remote = [...new Set(collected.html.flatMap(remoteResources))].slice(0, 50);
  const links = new Set<string>();
  for (const text of collected.texts) {
    for (const m of unescapeHtml(text).matchAll(LINK)) {
      if (links.size >= 50) break;
      const url = m[0].replace(/(?<![.,;:!?])[.,;:!?]+$/, "");
      if (!remote.includes(url)) links.add(url);
    }
  }

  const dkimDomains = all("dkim-signature")
    .map((v) => /(?:^|;)\s*d=([^;\s]+)/i.exec(v)?.[1]?.toLowerCase())
    .filter((d): d is string => !!d);

  const auth: AuthRecord[] = [];
  let hops = 0;
  for (const h of headers) {
    const name = h.name.toLowerCase();
    if (name === "received") hops++;
    else if (name === "authentication-results") auth.push(parseAuth(h.value, hops));
  }
  const senders = all("from").flatMap(addresses);

  return {
    headers,
    from: senders[0],
    otherFrom: senders.slice(1),
    replyTo: addresses(get("reply-to")),
    to: addresses(get("to")),
    returnPath: /<([^<>]*)>/.exec(get("return-path") ?? "")?.[1] ?? get("return-path"),
    subject: get("subject"),
    date: emailTime(get("date")),
    messageId: get("message-id"),
    mailer: get("x-mailer") ?? get("user-agent"),
    received: all("received").map(parseReceived),
    auth,
    dkimDomains: [...new Set(dkimDomains)],
    attachments: collected.attachments,
    links: [...links],
    remote,
    hasBody,
    text: (collected.plain.length ? collected.plain.join("\n\n") : htmlToText(collected.html.join("\n"))).trim(),
  };
}

export { looksLikeEmail } from "../../core/email-sniff.ts";
