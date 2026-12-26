// 照 HTML 標準的規則掃描標籤與屬性，只掃一次、不回頭（以長度計是線性的）。不建立文件樹，也不執行任何東西。
// 屬性之間可以沒有空白、用斜線隔開，值可以沒有引號，屬性值裡的實體（&#104;）解開之後再交出去。

export interface HtmlTag {
  name: string; // 小寫
  attrs: Map<string, string>; // 名稱小寫，同名的只留第一個
  selfClosing: boolean;
}

export interface HtmlHandlers {
  tag(tag: HtmlTag): void;
  // script、style 與 title 這類，裡面的內容不當成標籤
  raw(tag: HtmlTag, content: string): void;
  // <?xml-stylesheet … ?> 這類處理指令的內容
  instruction(text: string): void;
}

const RAW = new Set(["script", "style", "title", "textarea", "xmp", "iframe", "noembed", "noframes"]);

// 網址用得到的只有 ASCII 的符號，其他的實體照原樣
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":", sol: "/", bsol: "\\", period: ".", comma: ",", semi: ";", num: "#",
  quest: "?", equals: "=", excl: "!", percnt: "%", dollar: "$", plus: "+", ast: "*", midast: "*", commat: "@", lowbar: "_", UnderBar: "_",
  lpar: "(", rpar: ")", lsqb: "[", lbrack: "[", rsqb: "]", rbrack: "]", lcub: "{", lbrace: "{", rcub: "}", rbrace: "}", vert: "|", verbar: "|",
  grave: "`", Hat: "^", Tab: "\t", NewLine: "\n", nbsp: "\u00a0", AMP: "&", LT: "<", GT: ">", QUOT: '"',
};

// SVG 的 DOCTYPE 裡自己定義的實體。幾個字的實體可以展開成幾千個字，整份檔案展開的合計有上限，
// 超過時出錯，由 checkDocument 標成沒有完整檢查
export class OwnEntities extends Map<string, string> {
  left = 4 * 1024 * 1024;
}

export function decodeEntities(text: string, extra?: OwnEntities): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#x([0-9a-f]{1,8});?|#(\d{1,10});?|([a-z][a-z0-9]*)(;?))/gi, (all, hex: string, dec: string, name: string, semi: string) => {
    if (name) {
      if (semi && extra?.has(name)) {
        const value = extra.get(name)!;
        extra.left -= value.length;
        if (extra.left < 0) throw new Error("entities");
        return value;
      }
      // 沒有分號也認得的只有這幾個
      if (!semi && !/^(amp|lt|gt|quot|nbsp)$/i.test(name)) return all;
      return NAMED[name] ?? all;
    }
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
  });
}

const SPACE = /[\t\n\f\r ]/;

export function scanHtml(text: string, on: HtmlHandlers, entities?: OwnEntities) {
  const missing = new Set<string>(); // 後面已經沒有結束標籤的，不再找
  const n = text.length;
  let i = 0;
  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt < 0) return;
    const next = text[lt + 1] ?? "";
    if (next === "!" || next === "?") {
      if (text.startsWith("<!--", lt)) {
        // Outlook 的條件註解（<!--[if mso]>）裡的內容在 Outlook 會顯示，照樣掃描
        const conditional = /^<!--\s*\[if[^\]>]{0,200}\]>/i.exec(text.slice(lt, lt + 240));
        if (conditional) {
          i = lt + conditional[0].length;
          continue;
        }
        // <!--> 與 <!---> 是空的註解
        const empty = text.startsWith(">", lt + 4) ? 5 : text.startsWith("->", lt + 4) ? 6 : 0;
        if (empty) {
          i = lt + empty;
          continue;
        }
        COMMENT_END.lastIndex = lt + 4;
        if (!COMMENT_END.exec(text)) return;
        i = COMMENT_END.lastIndex;
        continue;
      }
      const gt = text.indexOf(">", lt);
      if (gt < 0) return;
      if (next === "?") on.instruction(text.slice(lt + 2, gt));
      i = gt + 1;
      continue;
    }
    const closing = next === "/";
    const start = lt + (closing ? 2 : 1);
    if (!/[a-z]/i.test(text[start] ?? "")) {
      i = lt + 1;
      continue;
    }
    const parsed = readTag(text, start, entities);
    if (!parsed) return; // 標籤沒有寫完，瀏覽器也不會處理
    i = parsed.end;
    if (closing) continue;
    const { tag } = parsed;
    on.tag(tag);
    if (!RAW.has(tag.name) || missing.has(tag.name)) continue;
    const close = new RegExp(`</${tag.name}(?=[\\t\\n\\f\\r />])`, "gi");
    close.lastIndex = i;
    const found = close.exec(text);
    if (!found) {
      missing.add(tag.name);
      continue;
    }
    on.raw(tag, text.slice(i, found.index));
    i = found.index;
  }
}

const COMMENT_END = /--!?>/g;

function readTag(text: string, start: number, entities?: OwnEntities): { tag: HtmlTag; end: number } | null {
  const n = text.length;
  let i = start;
  while (i < n && !SPACE.test(text[i]!) && text[i] !== "/" && text[i] !== ">") i++;
  const tag: HtmlTag = { name: text.slice(start, i).toLowerCase(), attrs: new Map(), selfClosing: false };
  for (;;) {
    let slash = false;
    while (i < n && (SPACE.test(text[i]!) || text[i] === "/")) {
      slash = text[i] === "/";
      i++;
    }
    if (i >= n) return null;
    if (text[i] === ">") {
      tag.selfClosing = slash;
      return { tag, end: i + 1 };
    }
    const from = i;
    i++; // 名稱的第一個字可以是等號
    while (i < n && !SPACE.test(text[i]!) && text[i] !== "/" && text[i] !== ">" && text[i] !== "=") i++;
    const name = text.slice(from, i).toLowerCase();
    let j = i;
    while (j < n && SPACE.test(text[j]!)) j++;
    let value = "";
    if (text[j] === "=") {
      i = j + 1;
      while (i < n && SPACE.test(text[i]!)) i++;
      const quote = text[i];
      if (quote === '"' || quote === "'") {
        const end = text.indexOf(quote, i + 1);
        if (end < 0) return null;
        value = text.slice(i + 1, end);
        i = end + 1;
      } else {
        const at = i;
        while (i < n && !SPACE.test(text[i]!) && text[i] !== ">") i++;
        value = text.slice(at, i);
      }
    }
    if (!tag.attrs.has(name)) tag.attrs.set(name, decodeEntities(value, entities));
  }
}
