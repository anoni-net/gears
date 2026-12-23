import { ascii, startsWith } from "./bytes.ts";

// 壓縮檔、種子檔與 HTML 的格式判斷。ZIP 在 bytes.ts 裡跟 Office 一起判斷。

export type ArchiveFormat = "tar" | "gz" | "torrent" | "html";

// 開頭的空白、XML 宣告與註解之後的內容。註解一個一個略過：寫成一個正規表示式時，
// 註解的結尾有很多種切法，兩百個位元組就能讓比對停住
function afterComments(head: string): string {
  let at = /^\s*(?:<\?xml[^>]*>\s*)?/i.exec(head)![0].length;
  while (head.startsWith("<!--", at)) {
    const end = /--!?>/g;
    end.lastIndex = at + 2; // <!--> 與 <!---> 是空的註解
    if (!end.exec(head)) return "";
    at = end.lastIndex;
    while (/\s/.test(head.charAt(at))) at++;
  }
  return head.slice(at);
}

export function archiveKind(bytes: Uint8Array): ArchiveFormat | null {
  if (bytes.length >= 18 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8) return "gz";
  if (bytes.length >= 512 && startsWith(bytes, 257, "ustar")) return "tar";
  // bencode 的字典：d 開頭、鍵的長度與冒號、info 一定要有
  if (bytes[0] === 0x64 && /^d\d+:/.test(ascii(bytes, 0, 8)) && ascii(bytes, 0, Math.min(bytes.length, 65536)).includes("4:info")) return "torrent";
  // HTML：略過 BOM、空白、XML 宣告與註解之後是 <!doctype html>、<html>，或瀏覽器也會當成網頁的標籤
  // （沒有 doctype 的網頁片段）
  const head = ascii(bytes, 0, 4096).replace(/^\xef\xbb\xbf/, "");
  if (/^<(!doctype\s+html|html|head|body|script|style|title|meta|link|iframe|table|div|center|font|form|h1|img|br|p|a|b)[\s>/]/i.test(afterComments(head))) return "html";
  return null;
}
