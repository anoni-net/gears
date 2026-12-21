// 視窗式外殼的預覽（src/ui/FilePreview.tsx）讀檔案的部分：Word、PowerPoint 與 LibreOffice 的文字、試算表、
// 信件、壓縮檔的清單、網頁與純文字。在 Worker 裡執行（src/ui/parse.worker.ts），預覽是自動執行的，
// 刻意做壞的檔案讓解析卡住時，時間到就結束那個 Worker、改顯示檔案卡，頁面不會停住。
// Worker 用不了時在頁面裡執行同一份。只用純資料，不碰畫面
import type { Format } from "../core/bytes.ts";
import { safeName } from "../core/filename.ts";
import { type SheetGrid, type SheetInfo, readWorkbook } from "../core/sheet.ts";
import { looksLikeText } from "../core/text-sniff.ts";
import { entryData, readZip } from "../core/zip.ts";

export const MAX_CHARS = 20_000; // 文字預覽最多顯示幾個字
// 交回畫面的文字多留一個字，畫面才知道後面還有、寫出只顯示前面的部分
const cut = (text: string) => (text.length > MAX_CHARS + 1 ? text.slice(0, MAX_CHARS + 1) : text);
const MAX_ENTRIES = 300; // 壓縮檔最多列幾個檔名

export interface PreviewRequest {
  blob: Blob;
  format: Format;
  sheet?: number; // 試算表要看哪一個工作表，沒有時是存檔時開著的那一個
}

export type Doc =
  | { kind: "text"; text: string; note?: "doc" | "html"; mono?: boolean }
  | { kind: "email"; subject?: string; from?: string; to: string[]; date?: string; text: string; attachments: string[] }
  | { kind: "entries"; names: { name: string; size: number }[]; total: number }
  // 試算表：工作表的清單與其中一個工作表的內容。large 是那個工作表太大讀不了，failed 是讀不出來
  | { kind: "sheet"; sheets: SheetInfo[]; activeKnown: boolean; index: number; grid: SheetGrid | "large" | "failed" }
  | { kind: "card" };

const OFFICE_TEXT: readonly Format[] = ["docx", "docm", "pptx", "pptm", "odt", "odp"];
const SHEETS = ["xlsx", "xlsm", "ods"] as const;
type SheetFormat = (typeof SHEETS)[number];
export const isSheet = (format: Format): format is SheetFormat => (SHEETS as readonly Format[]).includes(format);

// 有預覽的格式。其他格式不必讀，畫面直接顯示檔案卡、不建立 Worker
export const previewable = (format: Format) =>
  isSheet(format) || OFFICE_TEXT.includes(format) || ["eml", "zip", "epub", "html", "unknown"].includes(format);

// 投影片照編號排，slide10 排在 slide9 後面
const slideNumber = (name: string) => Number(/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0);

async function officeText(bytes: Uint8Array, format: Format): Promise<string> {
  const zip = readZip(bytes);
  const read = async (name: string) => {
    const entry = zip.entries.find((e) => e.name === name);
    return entry ? new TextDecoder().decode(await entryData(bytes, entry)) : "";
  };
  const { ooxmlText, odfText } = await import("../tools/strip-metadata/body-pii.ts");
  if (format === "docx" || format === "docm") return ooxmlText(await read("word/document.xml"), { deleted: false });
  if (format === "pptx" || format === "pptm") {
    const slides = zip.entries.filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name)).sort((a, b) => slideNumber(a.name) - slideNumber(b.name));
    const texts: string[] = [];
    for (const slide of slides) texts.push(ooxmlText(new TextDecoder().decode(await entryData(bytes, slide)), { deleted: false }).trim());
    return texts.filter(Boolean).join("\n\n");
  }
  return odfText(await read("content.xml"));
}

// 判斷不出格式的純文字：先當成 UTF-8，錯字太多時改用 Big5（台灣常見的 CSV）
function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder().decode(bytes);
  const bad = utf8.split("�").length - 1;
  if (bad > utf8.length / 100) {
    try {
      return new TextDecoder("big5").decode(bytes);
    } catch {
      // 不支援 Big5 時照 UTF-8
    }
  }
  return utf8;
}

async function sheetDoc(bytes: Uint8Array, format: SheetFormat, wanted?: number): Promise<Doc> {
  const book = await readWorkbook(bytes, format);
  if (!book || !book.sheets.length) return { kind: "card" };
  const index = wanted !== undefined && wanted >= 0 && wanted < book.sheets.length ? wanted : book.active;
  let grid: SheetGrid | "large" | "failed";
  try {
    grid = (await book.read(index)) ?? "large";
  } catch {
    grid = "failed";
  }
  return { kind: "sheet", sheets: book.sheets, activeKnown: book.activeKnown, index, grid };
}

// 讀不出來時拋出錯誤，畫面改顯示檔案卡
export async function preview({ blob, format, sheet }: PreviewRequest): Promise<Doc> {
  if (isSheet(format)) return sheetDoc(new Uint8Array(await blob.arrayBuffer()), format, sheet);
  if (OFFICE_TEXT.includes(format)) {
    return { kind: "text", text: cut((await officeText(new Uint8Array(await blob.arrayBuffer()), format)).trim()), note: "doc" };
  }
  if (format === "eml") {
    const { parseEmail } = await import("../tools/email/parse.ts");
    const message = parseEmail(new Uint8Array(await blob.arrayBuffer()));
    const who = (a?: { name?: string; address: string }) => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : undefined);
    return {
      kind: "email",
      subject: message.subject,
      from: who(message.from),
      to: message.to.map((a) => who(a)!),
      date: message.headers.find((h) => h.name.toLowerCase() === "date")?.value,
      text: cut(message.text),
      attachments: message.attachments.map((a) => a.name),
    };
  }
  if (format === "zip" || format === "epub") {
    const entries = readZip(new Uint8Array(await blob.arrayBuffer())).entries.filter((e) => !e.name.endsWith("/"));
    return { kind: "entries", names: entries.slice(0, MAX_ENTRIES).map((e) => ({ name: safeName(e.name), size: e.size })), total: entries.length };
  }
  if (format === "html" || format === "unknown") {
    const head = new Uint8Array(await blob.slice(0, MAX_CHARS * 4).arrayBuffer());
    if (format === "unknown" && !looksLikeText(head.subarray(0, 8 * 1024))) return { kind: "card" };
    return { kind: "text", text: decodeText(head), note: format === "html" ? "html" : undefined, mono: true };
  }
  return { kind: "card" };
}
