// 文件開啟前檢查各格式共用的部分：找到的項目、位址的判斷，以及從文字裡找網址

export type CheckKind =
  | "connect" // 打開時就會連線（或要讀者確認之後連線）
  | "code" // 會執行的程式：巨集、JavaScript、DDE、ActiveX、開啟其他程式
  | "link" // 點了才會連的連結
  | "embedded"; // 內嵌的檔案與物件

export type CheckCode =
  | "remote-template"
  | "remote-image"
  | "remote-frame"
  | "remote-object"
  | "remote-data"
  | "remote-field"
  | "remote-formula"
  | "remote-style"
  | "auto-object"
  | "remote-other"
  | "open-uri"
  | "macro"
  | "activex"
  | "dde"
  | "script-event"
  | "javascript"
  | "launch"
  | "xfa"
  | "hyperlink"
  | "submit-form"
  | "embedded-file"
  | "embedded-object"
  | "ole-link";

export interface CheckItem {
  kind: CheckKind;
  code: CheckCode;
  url?: string; // 連到哪裡，從 JavaScript 裡找到的網址也放這裡
  name?: string; // 內嵌檔案的名稱、巨集的位置
  unknown?: boolean; // 認不得的連線方式，網址原樣列出
  count?: number; // 同一項在文件裡出現幾次，沒有寫就是 1
}

export interface DocCheck {
  items: CheckItem[];
  // 有部分內容讀不到：encrypted 是加密，broken 是結構有問題，limited 是這種格式只檢查得到一部分（RTF）
  partial?: "encrypted" | "broken" | "limited";
}

// 會連到別台電腦的位址。mailto、站內的 # 錨點與相對路徑不算
export function remoteTarget(target: string): string | null {
  const t = target.trim();
  if (/^(https?|ftp|ftps|wss?):\/\//i.test(t) || t.startsWith("\\\\") || /^file:\/\/[^/]/i.test(t)) return t;
  if (/^\/\/[^/]/.test(t)) return `https:${t}`; // 協定相對的網址
  return null;
}

// file: 後面的路徑指到本機還是別台電腦。斜線的寫法各家不一（file:////主機/分享、file:///\\主機\分享），
// 反斜線一律當成斜線，再看開頭有幾個。磁碟機代號與單一根目錄的路徑是本機的
function fileHost(target: string): string | null {
  const path = target.replace(/^file:/i, "").replace(/\\/g, "/");
  const slashes = /^\/*/.exec(path)![0].length;
  const rest = path.slice(slashes);
  if (/^[a-z][:|]/i.test(rest) || slashes < 2 || slashes === 3) return null;
  const host = rest.split("/")[0]!;
  return host && host.toLowerCase() !== "localhost" ? host : null;
}

// 兩個以上的斜線或反斜線開頭的路徑：\\主機\分享、//主機/分享、\\?\UNC\主機\分享
function uncHost(target: string): string | null {
  if (!/^[\\/]{2}/.test(target)) return null;
  const parts = target.split(/[\\/]+/).filter(Boolean);
  if (parts[0] === "?" || parts[0] === ".") return parts[1]?.toUpperCase() === "UNC" ? (parts[2] ?? null) : null;
  return parts[0] ?? null;
}

// Office 與 LibreOffice 文件的外部關聯指到哪裡。會連線的寫法很多（mhtml:、ms-msdt:、search-ms: 這類），
// 所以反過來判斷：確定留在本機或文件裡的才略過，其他的都列出，認不得的標成 unknown
export function externalTarget(target: string): { url: string; unknown?: true } | null {
  // 開頭的空白與控制字元、網址中間的換行與 Tab，打開的軟體多半會略過
  const url = target.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "").replace(/[\t\r\n]/g, "");
  if (/^[\\/]{2}/.test(url)) return uncHost(url) ? { url } : null;
  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(url)?.[1]?.toLowerCase();
  if (!scheme) return null; // 相對路徑、# 錨點與磁碟機代號
  if (scheme === "file") return fileHost(url) ? { url } : null;
  if (["mailto", "tel", "data", "about", "cid"].includes(scheme)) return null;
  // LibreOffice 指到文件裡的圖片、物件與巨集的寫法，巨集另外列
  if (scheme.startsWith("vnd.sun.star.") && scheme !== "vnd.sun.star.webdav") return null;
  if (["http", "https", "ftp", "ftps", "ws", "wss", "smb"].includes(scheme)) return { url };
  return { url, unknown: true };
}

// Windows 的網路芳鄰路徑（\\主機\分享），打開時 Windows 會自動送出帳號的驗證資訊
export const isUnc = (url: string) => /^smb:/i.test(url) || (/^file:/i.test(url) ? fileHost(url) !== null : uncHost(url) !== null);

// 網址的主機，網路芳鄰路徑取伺服器的名稱，認不得的寫法取裡面包著的網址
export function hostOf(url: string): string {
  const unc = /^file:/i.test(url) ? fileHost(url) : uncHost(url);
  if (unc) return unc;
  try {
    const { host } = new URL(url);
    if (host) return host;
  } catch {
    // 不是完整的網址
  }
  const inside = urlsIn(url)[0];
  return inside && inside !== url ? hostOf(inside) : url;
}

export interface HostGroup {
  host: string; // 小寫、拿掉開頭的 www.
  count: number; // 這個網域的連結在文件裡一共出現幾次
  urls: { url: string; count: number }[]; // 依出現次數排序
}

// 連結依網域分組：一份文件常有幾十個連結，多半連到同一兩個網域，逐一列出看不出重點。
// 網域依連結的出現次數排序，次數相同依網域名稱
export function groupByHost(items: CheckItem[]): HostGroup[] {
  const groups = new Map<string, HostGroup>();
  for (const item of items) {
    if (!item.url) continue;
    const host = hostOf(item.url).toLowerCase().replace(/^www\./, "");
    const count = item.count ?? 1;
    const group = groups.get(host) ?? { host, count: 0, urls: [] };
    group.count += count;
    const same = group.urls.find((u) => u.url === item.url);
    if (same) same.count += count;
    else group.urls.push({ url: item.url, count });
    groups.set(host, group);
  }
  for (const g of groups.values()) g.urls.sort((a, b) => b.count - a.count);
  return [...groups.values()].sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}

// 從程式碼與欄位指令裡找出網址與網路芳鄰路徑。Word 的欄位指令裡反斜線寫成兩個
// （\\\\主機\\分享），開頭是四個反斜線的就把每兩個收成一個
export function urlsIn(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/(?:https?|ftp):\/\/[^\s\0-\x1f"'<>()\\]+|\\{2,4}[A-Za-z0-9._-]+(?:\\{1,2}[^\s\0-\x1f"'<>\\]+)*/gi)) {
    let url = m[0];
    if (url.startsWith("\\\\\\\\")) url = url.replace(/\\\\/g, "\\");
    found.add(url.replace(/[.,;]+$/, ""));
  }
  return [...found];
}

export class Collector {
  readonly items: CheckItem[] = [];
  private byKey = new Map<string, CheckItem>();
  // 同一項只列一次，記下出現幾次（同一個連結在文件裡常出現好幾次）
  add(item: CheckItem) {
    const key = `${item.kind}|${item.code}|${item.url ?? ""}|${item.name ?? ""}`;
    const existing = this.byKey.get(key);
    if (existing) {
      existing.count = (existing.count ?? 1) + 1;
      return;
    }
    this.byKey.set(key, item);
    this.items.push(item);
  }
}

// 解碼文字，不因為編碼不對就放棄檢查：先看 UTF-16，再試 UTF-8，再看檔案自己寫的編碼。都不是時照
// windows-1252 讀，網址與標籤都是英數字，仍然認得出來
export function decodeLoose(bytes: Uint8Array): string {
  const [a, b] = bytes;
  if ((a === 0xff && b === 0xfe) || (a === 0x3c && b === 0)) return new TextDecoder("utf-16le").decode(bytes);
  if ((a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c)) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const fallback = new TextDecoder("windows-1252");
    const label = /(?:encoding|charset)\s*=\s*["']?([\w-]+)/i.exec(fallback.decode(bytes.subarray(0, 2048)))?.[1];
    try {
      if (label && !/^utf-?(8|16)/i.test(label)) return new TextDecoder(label).decode(bytes);
    } catch {
      // 認不得的編碼
    }
    return fallback.decode(bytes);
  }
}
