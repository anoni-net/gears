import { type ZipEntry, entryData, readZip } from "./zip.ts";
import { ToolError } from "./tool.ts";
import { unescapeXml } from "./xml.ts";

// 試算表的預覽：讀出工作表的名稱與左上角的一塊，讓讀者認出是不是要用的那份檔案。
// 只求認得出來，不求跟試算表軟體一模一樣，但讀出來的每一格都要是對的：看起來合理、其實錯了的預覽，
// 正好會讓讀者用錯檔案。拿不準的地方寧可少顯示（例如不認得的數字格式照原本的數字顯示）。
//
// Excel（xlsx、xlsm）與 LibreOffice（ods）各寫一份。不重新計算公式，公式顯示存檔時留下的結果，
// 沒有結果時（程式產生、沒有用試算表軟體存過的檔案）顯示公式本身。不執行巨集，不連到外部的資料。
// 用自己的掃描器逐一讀標籤，讀夠了就停，不把整個工作表變成一棵樹。

export const SHEET_ROWS = 50; // 最多顯示幾列有內容的列
export const SHEET_COLS = 20; // 最多顯示幾欄
const CELL_CHARS = 200; // 一格最多幾個字
const GAP_ROWS = 5; // 有內容的列之間隔著幾列以內的空白列時照樣畫出來，看起來才像原本的表
const MAX_PART = 32 * 1024 * 1024; // 工作表的 XML 解壓縮之後超過這個大小就不讀，只列工作表的名稱
// 共用字串只讀到前幾列用到的那一筆就停，花的時間跟大小關係不大，上限放寬，只防記憶體不夠。
// LibreOffice 轉出的 xlsx 三萬多列就有 47 MB
const MAX_STRINGS = 64 * 1024 * 1024;
const MAX_REPEAT = 1 << 20; // ODS 的重複列數、欄數上限，整張表的最後常重複一百多萬列空白

export interface SheetInfo {
  name: string;
  hidden: boolean;
}

export interface SheetRow {
  n: number; // 原本的列號，從 1 開始
  cells: string[];
}

export interface SheetGrid {
  rows: SheetRow[];
  cols: number; // 要畫幾欄（從 A 開始）
  moreRows: boolean;
  moreCols: boolean;
}

export interface Workbook {
  sheets: SheetInfo[];
  active: number; // 存檔時開著的工作表，讀不到時是第一個沒有隱藏的
  activeKnown: boolean; // 確實讀到存檔時開著的是哪一個。沒讀到時畫面不寫「存檔時開著的」
  // 太大讀不了時回傳 null，讀不出來時拋出錯誤
  read(index: number): Promise<SheetGrid | null>;
}

// ---- 掃描器 ----

interface Tag {
  close: boolean;
  empty: boolean;
  local: string; // 去掉前綴的名稱。Office 與 ODF 的前綴是慣例，這裡用到的名稱在各自的檔案裡不會撞名
  attrs: Map<string, string>; // 同樣去掉前綴，值已經解開跳脫
}

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)(?:[^\s/>:]+:)?([^\s/>:]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gy;
const ATTR = /(?:[^\s=:]+:)?([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

// 逐一交出標籤與文字，visit 回傳 false 時停下來。
// 遇到讀不懂的地方就拋出錯誤，不默默停下：只讀到一半的表格看起來像整張表，會讓人誤以為檔案就這麼多
function scan(source: string, visit: (tag: Tag | null, text: string) => boolean | void) {
  TOKEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while (TOKEN.lastIndex < source.length) {
    m = TOKEN.exec(source);
    if (!m) throw new ToolError("broken");
    let go: boolean | void = undefined;
    if (m[3] !== undefined) {
      const attrs = new Map<string, string>();
      for (const a of m[4]!.matchAll(ATTR)) attrs.set(a[1]!, unescapeXml(a[2] ?? a[3] ?? ""));
      go = visit({ close: m[2] === "/", empty: m[5] === "/", local: m[3], attrs }, "");
    } else if (m[6] !== undefined) go = visit(null, unescapeXml(m[6]));
    else if (m[1] !== undefined) go = visit(null, m[1]);
    if (go === false) return;
  }
}

const clipCell = (text: string) => (text.length > CELL_CHARS ? `${text.slice(0, CELL_CHARS)}…` : text);

// A → 0、Z → 25、AA → 26
export function columnIndex(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

// 逐列收集，決定要畫哪些列與欄
class GridBuilder {
  rows: SheetRow[] = [];
  cols = 0;
  moreRows = false;
  moreCols = false;
  private lastShown = 0;

  // 回傳 false 代表已經收集夠了，可以停下來
  add(n: number, cells: Map<number, string>): boolean {
    let content = false;
    const row: string[] = [];
    for (const [c, value] of cells) {
      if (!value) continue;
      if (c >= SHEET_COLS) {
        this.moreCols = true;
        continue;
      }
      content = true;
      row[c] = clipCell(value);
    }
    if (!content) return true;
    if (this.rows.length >= SHEET_ROWS) {
      this.moreRows = true;
      return false;
    }
    if (this.lastShown && n - this.lastShown - 1 <= GAP_ROWS) {
      for (let k = this.lastShown + 1; k < n && this.rows.length < SHEET_ROWS; k++) this.rows.push({ n: k, cells: [] });
    }
    if (this.rows.length >= SHEET_ROWS) {
      this.moreRows = true;
      return false;
    }
    this.rows.push({ n, cells: Array.from({ length: row.length }, (_, i) => row[i] ?? "") });
    this.cols = Math.max(this.cols, row.length);
    this.lastShown = n;
    return true;
  }

  grid(): SheetGrid {
    // 右邊還有內容時畫滿顯示範圍的每一欄，說明裡寫的最後一欄才對得上畫面
    return { rows: this.rows, cols: this.moreCols ? SHEET_COLS : this.cols, moreRows: this.moreRows, moreCols: this.moreCols };
  }
}

// ---- 數字與日期（xlsx） ----

// 內建的日期與時間格式：通用的 14–22、45–47，中日韓語系的 27–36、50–58
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const TIME_IDS = new Set([18, 19, 20, 21, 32, 33, 34, 35, 45, 46, 47, 52, 53, 55, 56]);
const SECOND_IDS = new Set([19, 21, 33, 35, 45, 46, 47, 53, 56]);

interface NumberStyle {
  // elapsed 是 [h]:mm 這類累計的時數，37.5 小時顯示成 37:30，不能當成一天裡的時間
  kind: "date" | "time" | "datetime" | "elapsed" | "percent" | "number";
  seconds: boolean;
}

// 去掉引號裡的文字、跳脫的字元與 [Red] 這類標記，剩下的才是格式本身
function formatSkeleton(code: string): string {
  const section = code.split(";")[0] ?? "";
  return section
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/_./g, "")
    .replace(/AM\/PM|A\/P|上午\/下午/gi, "")
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, "");
}

export function numberStyle(id: number, code?: string): NumberStyle {
  if (code === undefined) {
    if (id === 46) return { kind: "elapsed", seconds: true }; // [h]:mm:ss
    if (DATE_IDS.has(id)) {
      const time = TIME_IDS.has(id);
      return { kind: id === 22 ? "datetime" : time ? "time" : "date", seconds: SECOND_IDS.has(id) };
    }
    if (id === 9 || id === 10) return { kind: "percent", seconds: false };
    return { kind: "number", seconds: false };
  }
  const s = formatSkeleton(code);
  if (/general/i.test(s)) return { kind: "number", seconds: false };
  if (/\[h+\]/i.test(s)) return { kind: "elapsed", seconds: /s/i.test(s) };
  // [mm]:ss、[ss] 這類以分或秒累計的格式少見，照原本的數字顯示
  if (/\[[ms]+\]/i.test(s)) return { kind: "number", seconds: false };
  const date = /[yd]/i.test(s) || /m/i.test(s.replace(/[hs][^a-z]*m+|m+[^a-z]*s/gi, ""));
  const time = /[hs]/i.test(s);
  if (date || time) return { kind: date && time ? "datetime" : date ? "date" : "time", seconds: /s/i.test(s) };
  if (s.includes("%")) return { kind: "percent", seconds: false };
  return { kind: "number", seconds: false };
}

const pad = (n: number) => String(n).padStart(2, "0");

// Excel 的日期序號。1900 年制有一個不存在的 1900-02-29（序號 60），60 以前要多算一天
export function excelDate(serial: number, style: NumberStyle, date1904 = false): string {
  const days = Math.floor(serial);
  const base = date1904 ? Date.UTC(1904, 0, 1) : days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const ms = base + Math.round(serial * 86_400) * 1000;
  const d = new Date(ms);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${style.seconds ? `:${pad(d.getUTCSeconds())}` : ""}`;
  return style.kind === "date" ? day : style.kind === "time" ? time : `${day} ${time}`;
}

// 累計的時數：1.5625 天是 37:30
export function elapsed(serial: number, seconds: boolean): string {
  const total = Math.round(serial * 86_400);
  const s = seconds ? total : Math.round(total / 60) * 60;
  const time = `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}`;
  return seconds ? `${time}:${pad(s % 60)}` : time;
}

// 浮點數只留 15 位有效數字，0.1 + 0.2 顯示成 0.3
export function plainNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)));
}

function formatNumber(raw: string, style: NumberStyle | undefined, date1904: boolean): string {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value)) return raw;
  if (!style || style.kind === "number") return plainNumber(value);
  if (style.kind === "percent") return `${plainNumber(value * 100)}%`;
  if (value < 0 || value > 2_958_465) return plainNumber(value); // 超出 Excel 的日期範圍（9999-12-31）
  if (style.kind === "elapsed") return elapsed(value, style.seconds);
  return excelDate(value, style, date1904);
}

// ---- xlsx ----

const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

// 關聯檔裡的 Target 可能是相對路徑，也可能從套件的根目錄寫起
export function resolvePart(from: string, target: string): string {
  const path = target.startsWith("/") ? target.slice(1) : dirOf(from) + target;
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

const relsOf = (part: string) => `${dirOf(part)}_rels/${part.slice(part.lastIndexOf("/") + 1)}.rels`;

function relations(source: string): Map<string, { type: string; target: string }> {
  const out = new Map<string, { type: string; target: string }>();
  scan(source, (tag) => {
    if (tag?.local === "Relationship" && !tag.close) out.set(tag.attrs.get("Id") ?? "", { type: tag.attrs.get("Type") ?? "", target: tag.attrs.get("Target") ?? "" });
  });
  return out;
}

// 共用字串：每個 si 一筆，空的也要占一個位置，否則之後每一格都會對到別的字串。
// 讀音（rPh，日文與中文的注音標示）不是顯示的文字，不算。讀到第 upto 筆就停
export function sharedStrings(source: string, upto = Infinity): string[] {
  const out: string[] = [];
  let current: string[] | null = null;
  let phonetic = 0;
  let inText = false;
  scan(source, (tag, text) => {
    if (!tag) {
      if (current && inText && !phonetic) current.push(text);
      return;
    }
    if (tag.local === "si") {
      if (tag.close) {
        out.push(current?.join("") ?? "");
        current = null;
      } else if (tag.empty) out.push("");
      else current = [];
      if (out.length > upto) return false;
    } else if (tag.local === "rPh") {
      if (!tag.empty) phonetic += tag.close ? -1 : 1;
    } else if (tag.local === "t") inText = !tag.close && !tag.empty;
  });
  return out;
}

// styles.xml：cellXfs 裡第幾個樣式用哪一種數字格式。cellStyleXfs 也有 xf，不算
function cellStyles(source: string): NumberStyle[] {
  const codes = new Map<number, string>();
  const out: NumberStyle[] = [];
  let inXfs = false;
  scan(source, (tag) => {
    if (!tag) return;
    if (tag.local === "numFmt" && !tag.close) codes.set(Number(tag.attrs.get("numFmtId")), tag.attrs.get("formatCode") ?? "");
    else if (tag.local === "cellXfs" && !tag.empty) inXfs = !tag.close;
    else if (inXfs && tag.local === "xf" && !tag.close) {
      const id = Number(tag.attrs.get("numFmtId") ?? 0);
      out.push(numberStyle(id, codes.get(id)));
    }
  });
  return out;
}

interface XlsxContext {
  strings: (index: number) => string;
  styles: NumberStyle[];
  date1904: boolean;
}

export function xlsxGrid(source: string, ctx: XlsxContext): SheetGrid {
  const grid = new GridBuilder();
  let row: Map<number, string> | null = null;
  let rowNumber = 0;
  let col = -1;
  let cell: { col: number; type: string; style: number; value: string[]; formula: string[]; inline: string[] } | null = null;
  let field: "v" | "f" | "t" | null = null;
  let phonetic = 0;
  let inData = false;
  scan(source, (tag, text) => {
    if (!tag) {
      if (!cell || !field) return;
      if (field === "v") cell.value.push(text);
      else if (field === "f") cell.formula.push(text);
      else if (!phonetic) cell.inline.push(text);
      return;
    }
    if (tag.local === "sheetData") {
      if (tag.close) return false;
      inData = !tag.empty;
      return;
    }
    if (!inData) return;
    if (tag.local === "row") {
      if (tag.close || tag.empty) {
        const r = row ?? new Map();
        row = null;
        if (tag.empty) rowNumber = Number(tag.attrs.get("r")) || rowNumber + 1;
        return grid.add(rowNumber, r);
      }
      rowNumber = Number(tag.attrs.get("r")) || rowNumber + 1;
      row = new Map();
      col = -1;
    } else if (tag.local === "c") {
      if (tag.close) {
        if (cell && row) row.set(cell.col, cellValue(cell, ctx));
        cell = null;
        return;
      }
      const ref = /^([A-Za-z]+)/.exec(tag.attrs.get("r") ?? "");
      col = ref ? columnIndex(ref[1]!) : col + 1;
      cell = { col, type: tag.attrs.get("t") ?? "n", style: Number(tag.attrs.get("s") ?? 0), value: [], formula: [], inline: [] };
      if (tag.empty) cell = null;
    } else if (tag.local === "v" || tag.local === "f") field = tag.close || tag.empty ? null : tag.local;
    else if (tag.local === "t") field = tag.close || tag.empty ? null : "t";
    else if (tag.local === "rPh" && !tag.empty) phonetic += tag.close ? -1 : 1;
  });
  return grid.grid();
}

function cellValue(cell: { type: string; style: number; value: string[]; formula: string[]; inline: string[] }, ctx: XlsxContext): string {
  const v = cell.value.join("");
  if (cell.type === "inlineStr") return cell.inline.join("");
  if (!v && cell.formula.length) return `=${cell.formula.join("")}`;
  switch (cell.type) {
    case "s":
      return ctx.strings(Number(v));
    case "b":
      return v === "1" ? "TRUE" : v === "0" ? "FALSE" : v;
    case "str":
    case "e":
      return v;
    case "d":
      return v.replace("T", " ").replace(/(:\d\d)(?:\.\d+)?Z?$/, "$1");
    default:
      return formatNumber(v, ctx.styles[cell.style], ctx.date1904);
  }
}

async function readXlsx(bytes: Uint8Array): Promise<Workbook> {
  const zip = readZip(bytes);
  const find = (name: string) => zip.entries.find((e) => e.name === name);
  const text = async (entry: ZipEntry | undefined) => (entry ? new TextDecoder().decode(await entryData(bytes, entry)) : "");
  const root = relations(await text(find("_rels/.rels")));
  const office = [...root.values()].find((r) => r.type.endsWith("/officeDocument"));
  const book = office ? resolvePart("", office.target) : "xl/workbook.xml";
  const rels = relations(await text(find(relsOf(book))));
  const sheets: (SheetInfo & { part?: string })[] = [];
  let active = 0;
  let date1904 = false;
  scan(await text(find(book)), (tag) => {
    if (!tag || tag.close) return;
    if (tag.local === "sheet") {
      const rel = rels.get(tag.attrs.get("id") ?? "");
      const state = tag.attrs.get("state");
      sheets.push({ name: tag.attrs.get("name") ?? "", hidden: state === "hidden" || state === "veryHidden", part: rel ? resolvePart(book, rel.target) : undefined });
    } else if (tag.local === "workbookView") active = Number(tag.attrs.get("activeTab") ?? 0) || 0;
    else if (tag.local === "workbookPr") date1904 = ["1", "true"].includes(tag.attrs.get("date1904") ?? "");
  });
  const part = (type: string) => {
    const rel = [...rels.values()].find((r) => r.type.endsWith(type));
    return rel ? find(resolvePart(book, rel.target)) : undefined;
  };
  const stringsEntry = part("/sharedStrings");
  let styles: Promise<NumberStyle[]> | null = null;
  let stringSource: Promise<string> | null = null;
  let strings: string[] = [];
  // 先用不查字串的版本走一次前幾列，記下用到的最大編號，共用字串只讀到那裡
  const stringsUpTo = async (max: number) => {
    if (max < strings.length) return strings;
    stringSource ??= text(stringsEntry);
    strings = sharedStrings(await stringSource, max);
    return strings;
  };
  const picked = pickActive(sheets, active);
  return {
    sheets: sheets.map(({ name, hidden }) => ({ name, hidden })),
    active: picked,
    activeKnown: picked === active, // 沒有寫 activeTab 時依規格就是第一個
    async read(index) {
      const entry = sheets[index]?.part ? find(sheets[index]!.part!) : undefined;
      if (!entry) return { rows: [], cols: 0, moreRows: false, moreCols: false };
      if (entry.size > MAX_PART || (stringsEntry?.size ?? 0) > MAX_STRINGS) return null;
      styles ??= text(part("/styles")).then(cellStyles);
      const base = { styles: await styles, date1904 };
      const source = await text(entry);
      let max = -1;
      xlsxGrid(source, { ...base, strings: (i) => ((max = Number.isInteger(i) ? Math.max(max, i) : max), "") });
      const loaded = await stringsUpTo(max);
      return xlsxGrid(source, { ...base, strings: (i) => loaded[i] ?? "" });
    },
  };
}

function pickActive(sheets: SheetInfo[], active: number): number {
  if (sheets[active] && !sheets[active]!.hidden) return active;
  const visible = sheets.findIndex((s) => !s.hidden);
  return visible >= 0 ? visible : 0;
}

// ---- ods ----

// 段落裡的圖形、文字方塊與註解，裡面的文字不是儲存格顯示的內容
const DRAWING = new Set(["annotation", "frame", "text-box", "custom-shape", "rect", "line", "polyline", "polygon", "regular-polygon", "path", "circle", "ellipse", "g", "connector", "caption", "measure", "control", "image", "object", "object-ole"]);

// content.xml 依序是自動樣式與內容：樣式記下哪些工作表設成隱藏，內容裡第 index 個工作表收集成表格
export function odsScan(source: string, index: number): { sheets: SheetInfo[]; grid: SheetGrid | null } {
  const hiddenStyles = new Set<string>();
  const sheets: SheetInfo[] = [];
  let style: string | null = null;
  let depth = 0; // 在幾層工作表裡面，儲存格裡的子表格不算
  let grid: GridBuilder | null = null;
  let rowNumber = 0;
  let rowRepeat = 1;
  let row: Map<number, string> | null = null;
  let col = 0;
  let cell: { repeat: number; parts: string[]; value: string } | null = null;
  // 儲存格裡開著的元素。只有儲存格直屬的段落是顯示的文字，註解、圖形與文字方塊裡的段落不是
  const inner: string[] = [];
  const isPara = (name: string | undefined) => name === "p" || name === "h";
  const inText = () => isPara(inner[0]) && !inner.some((name) => DRAWING.has(name));
  scan(source, (tag, text) => {
    if (!tag) {
      if (cell && inText()) cell.parts.push(text);
      return;
    }
    const { local, close, empty, attrs } = tag;
    const isCell = local === "table-cell" || local === "covered-table-cell";
    if (local === "style" && !close) style = attrs.get("family") === "table" ? (attrs.get("name") ?? null) : null;
    else if (local === "table-properties" && style && attrs.get("display") === "false") hiddenStyles.add(style);
    else if (local === "table") {
      if (close) {
        depth--;
        if (depth === 0 && grid) return false;
        return;
      }
      if (depth === 0) {
        sheets.push({ name: attrs.get("name") ?? "", hidden: hiddenStyles.has(attrs.get("style-name") ?? "") });
        if (sheets.length - 1 === index) {
          grid = new GridBuilder();
          rowNumber = 0;
        }
      }
      if (!empty) depth++;
    } else if (!grid || depth !== 1) return;
    else if (cell && !(isCell && close && inner.length === 0)) {
      if (close) {
        const top = inner.pop();
        if (inner.length === 0 && isPara(top)) cell.parts.push("\n");
      } else if (!empty) inner.push(local);
      else if (inner.length === 0 && isPara(local)) cell.parts.push("\n");
      else if (inText()) {
        if (local === "s") cell.parts.push(" ".repeat(Math.min(Number(attrs.get("c") ?? 1) || 1, 100)));
        else if (local === "tab") cell.parts.push("\t");
        else if (local === "line-break") cell.parts.push("\n");
      }
    } else if (local === "table-row") {
      if (!close) {
        rowRepeat = Math.min(Number(attrs.get("number-rows-repeated") ?? 1) || 1, MAX_REPEAT);
        row = new Map();
        col = 0;
      }
      if (close || empty) {
        const r = row ?? new Map<number, string>();
        row = null;
        const content = [...r.values()].some(Boolean);
        if (!content) {
          rowNumber += rowRepeat;
          return;
        }
        for (let k = 0; k < rowRepeat; k++) {
          rowNumber++;
          if (!grid.add(rowNumber, r)) return false;
        }
      }
    } else if (isCell) {
      if (!close) {
        const repeat = Math.min(Number(attrs.get("number-columns-repeated") ?? 1) || 1, MAX_REPEAT);
        // 沒有文字段落時退回儲存的值（少數程式只寫值，不寫顯示的文字）
        const value = attrs.get("string-value") ?? attrs.get("date-value") ?? attrs.get("time-value") ?? attrs.get("boolean-value") ?? attrs.get("value") ?? "";
        cell = { repeat, parts: [], value };
        inner.length = 0;
      }
      if ((close || empty) && cell && row) {
        const value = cell.parts.length ? cell.parts.join("").replace(/\n$/, "") : cell.value;
        // 超過顯示範圍的只記一格，用來標出右邊還有內容
        const upto = Math.min(cell.repeat, Math.max(1, SHEET_COLS + 1 - col));
        if (value) for (let k = 0; k < upto; k++) row.set(col + k, value);
        col += cell.repeat;
      }
      if (close || empty) cell = null;
    }
  });
  return { sheets, grid: grid ? (grid as GridBuilder).grid() : null };
}

// settings.xml 記著存檔時開著的工作表名稱
export function odsActiveName(settings: string): string | undefined {
  let inActive = false;
  let name: string | undefined;
  scan(settings, (tag, text) => {
    if (tag) {
      inActive = !tag.close && tag.local === "config-item" && tag.attrs.get("name") === "ActiveTable";
      return;
    }
    if (inActive) {
      name = text;
      return false;
    }
  });
  return name;
}

async function readOds(bytes: Uint8Array): Promise<Workbook | null> {
  const zip = readZip(bytes);
  const content = zip.entries.find((e) => e.name === "content.xml");
  if (!content || content.size > MAX_PART) return null;
  const source = new TextDecoder().decode(await entryData(bytes, content));
  const settingsEntry = zip.entries.find((e) => e.name === "settings.xml");
  const activeName = settingsEntry && settingsEntry.size < MAX_PART ? odsActiveName(new TextDecoder().decode(await entryData(bytes, settingsEntry))) : undefined;
  const { sheets } = odsScan(source, -1);
  const named = sheets.findIndex((s) => s.name === activeName);
  const picked = pickActive(sheets, named >= 0 ? named : 0);
  return {
    sheets,
    active: picked,
    activeKnown: named >= 0 && picked === named,
    async read(index) {
      return odsScan(source, index).grid;
    },
  };
}

// 太大或讀不出來時回傳 null，畫面改顯示檔案卡
export async function readWorkbook(bytes: Uint8Array, format: "xlsx" | "xlsm" | "ods"): Promise<Workbook | null> {
  return format === "ods" ? readOds(bytes) : readXlsx(bytes);
}
