import type { Format } from "../../core/bytes.ts";
import { CONTENT_TYPES, contentTypes, macroParts } from "../../core/ooxml-macro.ts";
import { bytesToBinary } from "../../core/bytes.ts";
import { hasVba, isOle2 } from "../../core/ole.ts";
import { type XmlElement, decodeUtf8, tokenizeXml, walkXml } from "../../core/xml.ts";
import { entryData, readZip } from "../../core/zip.ts";
import { MAX_TOTAL, type Part } from "../strip-metadata/package.ts";
import type * as PdfLib from "../strip-metadata/pdf-lib.ts";
import { type CheckCode, type CheckItem, Collector, type DocCheck, decodeLoose, externalTarget, urlsIn } from "./common.ts";
import { FieldStack, checkField } from "./field.ts";
import { checkMarkup } from "./markup.ts";
import { checkRtf } from "./rtf.ts";

// 收到的文件打開時會不會連到外面、執行程式。有些 Word 與 PDF 被做成一打開就連到寄件人的伺服器
// （遠端範本、外部圖片、開啟時執行的動作），對方就知道誰在什麼時候、從哪個 IP 打開。
//
// 只讀檔案的結構，不打開、不執行、不連線。列出的是檔案裡寫了什麼，實際會不會連線還要看打開的
// 軟體與設定（例如 Office 的保護檢視會先擋下外部內容），畫面上寫明。

export { type CheckCode, type CheckItem, type CheckKind, type DocCheck, type HostGroup, externalTarget, groupByHost, hostOf, isUnc, urlsIn } from "./common.ts";
export { remoteResources } from "./markup.ts";

export const CHECK_FORMATS: readonly Format[] = ["docx", "xlsx", "pptx", "docm", "xlsm", "pptm", "odt", "ods", "odp", "odg", "pdf", "html", "svg", "rtf"];

type Partial = DocCheck["partial"];

// 出錯時保留出錯之前找到的，標成沒有完整檢查，不丟出例外：用的地方要是把例外當成沒有找到，
// 一個讀不下去的地方就會讓其他警告一起消失
export async function checkDocument(bytes: Uint8Array, format: Format): Promise<DocCheck> {
  const out = new Collector();
  let partial: Partial;
  try {
    if (format === "pdf") partial = await checkPdf(out, bytes);
    else if (format === "html" || format === "svg") checkMarkup(out, decodeLoose(bytes), format);
    else if (["docx", "xlsx", "pptx", "docm", "xlsm", "pptm"].includes(format)) partial = await checkOoxml(out, bytes);
    else if (["odt", "ods", "odp", "odg"].includes(format)) partial = await checkOdf(out, bytes);
    else if (format === "rtf") {
      partial = "limited";
      checkRtf(out, bytesToBinary(bytes));
    }
  } catch {
    partial = "broken";
  }
  return { items: out.items, partial };
}

// 工具列表與查證只要數量。沒有完整檢查時另外標出來，加密的 PDF 看得到有哪些動作，不算
export interface DocCheckSummary {
  connect: number;
  code: number;
  incomplete?: true;
}

export function summarizeCheck({ items, partial }: DocCheck): DocCheckSummary {
  const count = (kind: CheckItem["kind"]) => items.filter((i) => i.kind === kind).length;
  // 被蓋掉的物件裡有動作時，看不出打開的軟體會用哪一份，也算沒有完整檢查
  return { connect: count("connect"), code: count("code"), ...((partial && partial !== "encrypted") || count("replaced") ? { incomplete: true as const } : {}) };
}

// 逐個解開，解不開的略過，其他的照樣檢查
async function looseParts(bytes: Uint8Array): Promise<{ parts: Part[]; partial: Partial }> {
  const { entries } = readZip(bytes);
  const parts: Part[] = [];
  let partial: Partial;
  let total = 0;
  for (const entry of entries) {
    if (entry.name.endsWith("/")) continue;
    total += entry.size;
    if (total > MAX_TOTAL) return { parts, partial: "broken" };
    try {
      parts.push({ name: entry.name, data: await entryData(bytes, entry), compress: true });
    } catch {
      partial = "broken";
    }
  }
  return { parts, partial };
}

// ── Office（OOXML）─────────────────────────────────────────────────────────

// 外部關聯的類型（Relationship 的 Type 最後一段）對應打開時的行為
const OOXML_REL: Record<string, CheckCode> = {
  attachedTemplate: "remote-template",
  image: "remote-image",
  frame: "remote-frame",
  oleObject: "remote-object",
  externalLinkPath: "remote-data",
  externalLink: "remote-data",
  mailMergeSource: "remote-data",
  mailMergeHeaderSource: "remote-data",
  recipientData: "remote-data",
  subDocument: "remote-object",
  package: "remote-object",
  video: "remote-object",
  audio: "remote-object",
};

// Excel 的公式裡會去抓網路內容的函式，後面幾個是 Google 試算表的
const FORMULA_REMOTE = /\b(?:_xlfn\.)?(WEBSERVICE|IMAGE|IMPORTDATA|IMPORTXML|IMPORTHTML|IMPORTFEED|IMPORTRANGE)\s*\(/i;

function remoteFormula(out: Collector, formula: string) {
  if (!FORMULA_REMOTE.test(formula)) return;
  const urls = urlsIn(formula);
  // 網址由好幾格組起來時找不到完整的，列出公式本身
  if (!urls.length) out.add({ kind: "connect", code: "remote-formula", name: formula.trim().slice(0, 120) });
  for (const url of urls) out.add({ kind: "connect", code: "remote-formula", url });
}

const attrOf = (el: XmlElement, local: string) => el.attrs.find((a) => a.local === local)?.value ?? "";

async function checkOoxml(out: Collector, bytes: Uint8Array): Promise<Partial> {
  const loose = await looseParts(bytes);
  const { parts } = loose;
  let { partial } = loose;
  const byName = new Map(parts.map((p) => [p.name, p]));
  // 類型與關聯讀不下去的當成空的，主要的內容照樣檢查
  const text = (name: string) => {
    try {
      const xml = decodeLoose(byName.get(name)?.data ?? new Uint8Array(0));
      tokenizeXml(xml);
      return xml;
    } catch {
      partial = "broken";
      return "";
    }
  };
  const macros = macroParts([...byName.keys()], text);
  const types = parts.find((p) => p.name.toLowerCase() === CONTENT_TYPES.toLowerCase());
  const typeOf = contentTypes(types ? text(types.name) : "");
  for (const name of macros) out.add({ kind: "code", code: "macro", name });
  for (const part of parts) {
    const name = part.name;
    const type = typeOf(name);
    const activex = /(^|\/)activeX\/activeX\d*\.(xml|bin)$/i.test(name) || /activex/i.test(type);
    if (activex) out.add({ kind: "code", code: "activex", name });
    const embedded = /(^|\/)embeddings\//i.test(name);
    if (isOle2(part.data) && !macros.includes(name)) {
      if (hasVba(part.data)) out.add({ kind: "code", code: "macro", name });
      else if (!embedded && !activex) out.add({ kind: "embedded", code: "embedded-object", name });
    }
    if (embedded) out.add({ kind: "embedded", code: "embedded-object", name: name.split("/").at(-1) });
    if (!/\.(xml|rels)$/i.test(name) && !/[+/]xml$/i.test(type.split(";")[0]!.trim())) continue;
    const fields = new FieldStack(out);
    const visit = (el: XmlElement, value: string | null) => {
      if (value !== null) {
        if (el.local === "instrText") fields.instruction(value);
        else if (el.local === "t") fields.text(value);
        // 儲存格、名稱與條件式格式的公式
        else if (el.local === "f" || el.local === "definedName" || el.local === "formula") remoteFormula(out, value);
        return;
      }
      if (el.local === "fldChar") {
        const type = attrOf(el, "fldCharType");
        if (type === "begin") fields.begin();
        else if (type === "separate") fields.separate();
        else if (type === "end") fields.end();
      }
      if (el.local === "fldSimple") checkField(out, attrOf(el, "instr"));
      // 指到外面的關聯。只看位址、不看 TargetMode 寫的是什麼：文件裡的部件一定是相對路徑，不會被當成外部位址
      if (el.local === "Relationship") {
        const target = externalTarget(attrOf(el, "Target"));
        if (!target) return;
        const rel = attrOf(el, "Type").split("/").at(-1) ?? "";
        if (rel === "hyperlink") out.add({ kind: "link", code: "hyperlink", ...target });
        else out.add({ kind: "connect", code: OOXML_REL[rel] ?? "remote-other", ...target });
      }
      // Excel 連到其他程式的資料：DDE 指定程式與主題，OLE 連結的檔案位置寫在關聯裡
      if (el.local === "ddeLink") out.add({ kind: "code", code: "dde", name: `${attrOf(el, "ddeService")} ${attrOf(el, "ddeTopic")}`.trim().slice(0, 120) });
      if (el.local === "oleLink") out.add({ kind: "embedded", code: "ole-link", name: attrOf(el, "progId").slice(0, 120) || undefined });
      // Excel 的資料連線（connections.xml）：網頁查詢與資料庫連線
      if (el.local === "webPr") {
        const target = externalTarget(attrOf(el, "url"));
        if (target) out.add({ kind: "connect", code: "remote-data", ...target });
      }
      if (el.local === "dbPr") {
        for (const url of urlsIn(attrOf(el, "connection"))) out.add({ kind: "connect", code: "remote-data", url });
      }
    };
    // 一個部件讀不下去時其他的照樣檢查，畫面說明列出的可能不完整
    try {
      walkXml(decodeLoose(part.data), visit, true);
      fields.finish();
    } catch {
      partial = "broken";
    }
  }
  return partial;
}

// ── LibreOffice（ODF）──────────────────────────────────────────────────────

const ODF_HREF: Record<string, CheckCode> = {
  image: "remote-image",
  object: "remote-object",
  "object-ole": "remote-object",
  plugin: "remote-object",
  "table-source": "remote-data",
  "section-source": "remote-data",
  template: "remote-template",
};

async function checkOdf(out: Collector, bytes: Uint8Array): Promise<Partial> {
  const loose = await looseParts(bytes);
  const { parts } = loose;
  let { partial } = loose;
  for (const part of parts) {
    const name = part.name;
    if (/^(Basic|Scripts)\//.test(name) && !/\/$/.test(name)) out.add({ kind: "code", code: "macro", name: name.split("/").slice(0, 2).join("/") });
    if (/^Object \d+\//.test(name) && name.endsWith("content.xml")) out.add({ kind: "embedded", code: "embedded-object", name: name.split("/")[0] });
    if (!/\.xml$/i.test(name)) continue;
    const visit = (el: XmlElement, value: string | null) => {
      if (value !== null) return;
      const href = el.attrs.find((a) => a.local === "href")?.value;
      const target = href ? externalTarget(href) : null;
      // 文件事件（例如打開時）綁定的巨集或程式
      if (el.local === "event-listener") {
        if (target && !target.unknown) out.add({ kind: "code", code: "script-event", url: target.url });
        else out.add({ kind: "code", code: "script-event", name: `${attrOf(el, "event-name")} ${attrOf(el, "macro-name") || (href ?? "")}`.trim().slice(0, 120) });
      } else if (target) {
        if (el.local === "a") out.add({ kind: "link", code: "hyperlink", ...target });
        else out.add({ kind: "connect", code: ODF_HREF[el.local] ?? "remote-other", ...target });
      }
      if (el.local === "dde-connection-decl" || el.local === "dde-source") {
        out.add({ kind: "code", code: "dde", name: `${attrOf(el, "dde-application")} ${attrOf(el, "dde-topic")}`.trim() });
      }
      const formula = attrOf(el, "formula");
      if (formula) {
        remoteFormula(out, formula);
        if (/(^|[=(;+&\s])DDE\s*\(/i.test(formula)) out.add({ kind: "code", code: "dde", name: formula.slice(0, 120) });
      }
    };
    try {
      walkXml(decodeLoose(part.data), visit);
    } catch {
      partial = "broken";
    }
  }
  return partial;
}

// ── PDF ────────────────────────────────────────────────────────────────────

type Lib = typeof PdfLib;
type Trigger = "open" | "click";

// 會連線或執行程式的動作。跳到同一份文件裡的位置（GoTo）與顯示、隱藏這類不算
const ACTIONS = new Set(["JavaScript", "URI", "Launch", "SubmitForm", "ImportData", "GoToR", "GoToE"]);

// 頁面與註解的觸發時機：O 是打開頁面、PO/PV 是頁面打開或看得到時，這些不需要讀者操作
const AUTO_TRIGGERS = new Set(["O", "PO", "PV", "WC", "WS", "DS", "WP", "DP"]);

// 同一個編號的物件可以出現好幾次（每次存檔接在後面的增量更新就是這樣），pdf-lib 照檔案的順序讀，只留最後
// 一份，閱讀器照交互參照表找，用的可能是前面的那一份。跟 PDFDocument.load 一樣載入，另外留下被蓋掉的
async function loadPdf(lib: Lib, bytes: Uint8Array): Promise<{ doc: PdfLib.PDFDocument; replaced: [PdfLib.PDFRef, PdfLib.PDFObject][] }> {
  const parser = lib.PDFParser.forBytesWithOptions(bytes, 100);
  const { context } = parser as unknown as { context: PdfLib.PDFContext };
  const replaced: [PdfLib.PDFRef, PdfLib.PDFObject][] = [];
  const assign = context.assign.bind(context);
  context.assign = (ref, object) => {
    const before = context.lookup(ref);
    if (before) replaced.push([ref, before]);
    assign(ref, object);
  };
  await parser.parseDocument();
  const Doc = lib.PDFDocument as unknown as new (context: PdfLib.PDFContext, ignoreEncryption: boolean, updateMetadata: boolean) => PdfLib.PDFDocument;
  return { doc: new Doc(context, true, false), replaced };
}

// 名稱裡的字可以寫成 #xx（/#4fpenAction），pdf-lib 只解開大寫的十六進位。小寫的換成解開之後的名稱，
// 後面才找得到
function normalizeNames(lib: Lib, context: PdfLib.PDFContext, replaced: [PdfLib.PDFRef, PdfLib.PDFObject][]) {
  const plain = (name: PdfLib.PDFName) => {
    if (!name.asString().includes("#")) return name;
    return lib.PDFName.of(name.decodeText().replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
  };
  const pending: PdfLib.PDFObject[] = [...context.enumerateIndirectObjects(), ...replaced].map(([, obj]) => obj);
  while (pending.length) {
    const obj = pending.pop()!;
    const dict = obj instanceof lib.PDFStream ? obj.dict : obj;
    if (dict instanceof lib.PDFArray) {
      for (let i = 0; i < dict.size(); i++) {
        const value = dict.get(i);
        if (value instanceof lib.PDFName) dict.set(i, plain(value));
        else pending.push(value);
      }
    } else if (dict instanceof lib.PDFDict) {
      for (const [key, value] of dict.entries()) {
        const name = plain(key);
        const next = value instanceof lib.PDFName ? plain(value) : value;
        if (name !== key) dict.delete(key);
        if (name !== key || next !== value) dict.set(name, next);
        if (!(value instanceof lib.PDFName)) pending.push(value);
      }
    }
  }
}

// 加密的 PDF 結構看得到，字串（網址、程式、檔名）是亂碼，只列出有哪些動作
async function checkPdf(out: Collector, bytes: Uint8Array): Promise<Partial> {
  const lib = await import("../strip-metadata/pdf-lib.ts");
  const { doc, replaced } = await loadPdf(lib, bytes);
  const encrypted = doc.isEncrypted;
  const { context } = doc;
  normalizeNames(lib, context, replaced);
  let sink = out; // 找到的動作放進哪裡
  const N = (name: string) => lib.PDFName.of(name);
  const seenActions = new Set<unknown>();

  const text = (obj: PdfLib.PDFObject | undefined): string => {
    if (!obj) return "";
    if (obj instanceof lib.PDFString || obj instanceof lib.PDFHexString) return encrypted ? "" : obj.decodeText();
    if (obj instanceof lib.PDFName) return obj.decodeText();
    if (obj instanceof lib.PDFRawStream) {
      if (encrypted) return "";
      try {
        return decodeUtf8(lib.decodePDFRawStream(obj).decode());
      } catch {
        return "";
      }
    }
    if (obj instanceof lib.PDFDict) return text(obj.lookup(N("UF")) ?? obj.lookup(N("F")));
    return "";
  };
  const dictOf = (obj: PdfLib.PDFObject | undefined) => {
    const value = obj instanceof lib.PDFRef ? context.lookup(obj) : obj;
    return value instanceof lib.PDFDict ? value : undefined;
  };

  const action = (obj: PdfLib.PDFObject | undefined, trigger: Trigger, depth = 0) => {
    const dict = dictOf(obj);
    if (!dict || depth > 20 || seenActions.has(dict)) return;
    seenActions.add(dict);
    const kind = dict.lookup(N("S"));
    const type = kind instanceof lib.PDFName ? kind.decodeText() : "";
    const auto = trigger === "open";
    if (type === "JavaScript") {
      const code = text(dict.lookup(N("JS")));
      const urls = urlsIn(code);
      sink.add({ kind: "code", code: "javascript", name: auto ? "open" : "click" });
      for (const url of urls) sink.add({ kind: auto ? "connect" : "link", code: auto ? "remote-other" : "hyperlink", url });
    } else if (type === "URI") {
      const url = text(dict.lookup(N("URI")));
      if (url || (encrypted && auto)) sink.add(auto ? { kind: "connect", code: "open-uri", url: url || undefined } : { kind: "link", code: "hyperlink", url });
    } else if (type === "Launch") {
      const win = dictOf(dict.lookup(N("Win")));
      sink.add({ kind: "code", code: "launch", name: text(dict.lookup(N("F"))) || text(win?.lookup(N("F"))) || undefined });
    } else if (type === "SubmitForm") {
      const url = text(dict.lookup(N("F")));
      sink.add(auto ? { kind: "connect", code: "remote-data", url: url || undefined } : { kind: "link", code: "submit-form", url: url || undefined });
    } else if (type === "ImportData" || type === "GoToR" || type === "GoToE") {
      const target = text(dict.lookup(N("F")));
      const remote = externalTarget(target);
      if (remote) sink.add(auto ? { kind: "connect", code: "remote-data", ...remote } : { kind: "link", code: "hyperlink", ...remote });
      else if (type === "GoToE" || target) sink.add({ kind: "embedded", code: "embedded-file", name: target || undefined });
    } else if (type === "Rendition" || type === "Movie" || type === "Sound") {
      sink.add({ kind: "embedded", code: "embedded-object", name: type });
    }
    const next = dict.lookup(N("Next"));
    if (next instanceof lib.PDFArray) for (let i = 0; i < next.size(); i++) action(next.get(i), trigger, depth + 1);
    else if (next) action(next, trigger, depth + 1);
  };

  const triggers = (aa: PdfLib.PDFObject | undefined, auto: (key: string) => boolean) => {
    const dict = dictOf(aa);
    if (!dict) return;
    for (const [key, value] of dict.entries()) action(value, auto(key.decodeText()) ? "open" : "click");
  };

  // 名稱樹（/Names 或 /Kids），回傳每一對名稱與內容
  const nameTree = (obj: PdfLib.PDFObject | undefined, visit: (name: string, value: PdfLib.PDFObject) => void, depth = 0) => {
    const dict = dictOf(obj);
    if (!dict || depth > 20) return;
    const names = dict.lookup(N("Names"));
    if (names instanceof lib.PDFArray) for (let i = 0; i + 1 < names.size(); i += 2) visit(text(names.lookup(i)), names.get(i + 1));
    const kids = dict.lookup(N("Kids"));
    if (kids instanceof lib.PDFArray) for (let i = 0; i < kids.size(); i++) nameTree(kids.get(i), visit, depth + 1);
  };

  const catalog = doc.catalog;
  const open = catalog.get(N("OpenAction"));
  if (open && !(dictOf(open) === undefined)) action(open, "open");
  triggers(catalog.get(N("AA")), () => true);
  const names = dictOf(catalog.get(N("Names")));
  nameTree(names?.get(N("JavaScript")), (_, value) => action(value, "open"));
  nameTree(names?.get(N("EmbeddedFiles")), (name, value) => out.add({ kind: "embedded", code: "embedded-file", name: text(value) || name }));
  const form = dictOf(catalog.get(N("AcroForm")));
  if (form?.has(N("XFA"))) out.add({ kind: "code", code: "xfa" });
  // 表單欄位不一定出現在頁面上，計算與格式化的程式仍然會執行
  const seenFields = new Set<unknown>();
  const fields = [form?.get(N("Fields"))];
  while (fields.length) {
    const next = fields.pop();
    const list = next instanceof lib.PDFRef ? context.lookup(next) : next;
    if (!list || seenFields.has(list)) continue;
    seenFields.add(list);
    if (list instanceof lib.PDFArray) fields.push(...list.asArray());
    else if (list instanceof lib.PDFDict) {
      triggers(list.get(N("AA")), () => false);
      action(list.get(N("A")), "click");
      fields.push(list.get(N("Kids")));
    }
  }

  for (const page of doc.getPages()) {
    triggers(page.node.get(N("AA")), (key) => AUTO_TRIGGERS.has(key));
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const annot = dictOf(annots!.get(i));
      if (!annot) continue;
      const subtype = (annot.lookup(N("Subtype")) as PdfLib.PDFName | undefined)?.decodeText?.() ?? "";
      if (subtype === "FileAttachment") out.add({ kind: "embedded", code: "embedded-file", name: text(annot.lookup(N("FS"))) || undefined });
      else if (subtype === "RichMedia" || subtype === "Screen" || subtype === "Movie" || subtype === "Sound" || subtype === "3D")
        out.add({ kind: "embedded", code: "embedded-object", name: subtype });
      action(annot.get(N("A")), "click");
      triggers(annot.get(N("AA")), (key) => AUTO_TRIGGERS.has(key));
    }
  }

  // 走遍每一個物件，補上前面的位置沒有引用到的動作（可能由其他地方觸發），以及內容放在外面的串流
  const seenObjects = new Set<unknown>();
  const pending: PdfLib.PDFObject[] = context.enumerateIndirectObjects().map(([, obj]) => obj);
  while (pending.length) {
    const obj = pending.pop()!;
    if (seenObjects.has(obj)) continue;
    seenObjects.add(obj);
    if (obj instanceof lib.PDFArray) pending.push(...obj.asArray());
    const dict = obj instanceof lib.PDFStream ? obj.dict : obj;
    if (!(dict instanceof lib.PDFDict)) continue;
    if (obj instanceof lib.PDFStream) {
      const image = dict.lookup(N("Subtype")) === N("Image");
      // 串流的 /F 是放在外面的內容，/Ref 是引用另一份 PDF 的頁面
      for (const file of [dict.lookup(N("F")), dictOf(dict.get(N("Ref")))?.lookup(N("F"))]) {
        const remote = externalTarget(text(file));
        if (remote) out.add({ kind: "connect", code: image ? "remote-image" : "remote-object", ...remote });
      }
    }
    const type = dict.lookup(N("S"));
    if (type instanceof lib.PDFName && ACTIONS.has(type.decodeText()) && !seenActions.has(dict)) action(dict, "click");
    pending.push(...dict.values());
  }

  // 被後面同號的物件蓋掉的：從這些物件裡找打開時的動作與程式，跟現在這一版不同的另外列出。連結不列，
  // 改過幾次的檔案常留著舊的連結
  sink = new Collector();
  seenActions.clear();
  const versions = (obj: PdfLib.PDFObject | undefined) => (obj instanceof lib.PDFRef ? [obj, ...replaced.filter(([ref]) => ref === obj).map(([, old]) => old)] : [obj]);
  const old = replaced.map(([, obj]) => obj);
  const seenOld = new Set<unknown>();
  while (old.length) {
    const obj = old.pop()!;
    if (seenOld.has(obj)) continue;
    seenOld.add(obj);
    if (obj instanceof lib.PDFArray) old.push(...obj.asArray());
    const dict = obj instanceof lib.PDFStream ? obj.dict : obj;
    if (!(dict instanceof lib.PDFDict)) continue;
    for (const open of versions(dict.get(N("OpenAction")))) action(open, "open");
    for (const aa of versions(dict.get(N("AA")))) triggers(aa, () => true);
    const type = dict.lookup(N("S"));
    if (type instanceof lib.PDFName && type.decodeText() !== "URI" && ACTIONS.has(type.decodeText())) action(dict, "click");
    old.push(...dict.values());
  }
  const known = new Set(out.items.map((item) => `${item.code}|${item.url ?? ""}`));
  for (const item of sink.items) {
    if ((item.kind === "connect" || item.kind === "code") && !known.has(`${item.code}|${item.url ?? ""}`)) out.add({ ...item, kind: "replaced" });
  }

  return encrypted ? "encrypted" : undefined;
}
