import type * as PdfLib from "pdf-lib";
import { bytesToBinary } from "../../core/bytes.ts";
import { type ReportItem, type RunResult, ToolError } from "../../core/tool.ts";

// 只留下 PDF 裡選中的頁面。pdf-lib 複製頁面時會把頁面引用到的東西一路複製過去，
// 直接複製有兩種方式會把沒選的頁面帶進新檔：
//
// - 連到其他頁的連結、註解的 /P、表單欄位的 /Parent（欄位底下掛著其他頁的元件），
//   都指向另一頁，那一頁的內容會整頁跟著過來
// - 很多產生器讓所有頁面共用一份 Resources，裡面有只在別頁用到的圖片與字型。頁面上的表單
//   XObject、註解的外觀與圖樣各有自己的 Resources，也可能指到同一份
//
// 所以複製之前先在原檔裡拿掉這些參照，頁面與每一個有自己 Resources 的物件都換成只有它的內容
// 用到的，複製之後再從新檔的文件目錄走一遍，確認沒有選中以外的頁面。文件資訊、XMP、書籤、
// 附件、表單設定這類整份文件的資料掛在文件目錄上，新檔不會帶過去。

type Lib = typeof PdfLib;

// 依名稱引用的資源類別。Resources 裡其他的鍵（ProcSet）原樣保留
const NAMED = ["Font", "XObject", "ExtGState", "Pattern", "Shading", "ColorSpace", "Properties"];

// 留下網址連結，其他會跳到別頁、開檔或執行程式的動作一律拿掉
const KEPT_ACTIONS = new Set(["URI"]);

async function load(lib: Lib, bytes: Uint8Array) {
  try {
    const doc = await lib.PDFDocument.load(bytes, { updateMetadata: false });
    // 結構壞掉的檔案 pdf-lib 照樣讀得進來，到讀頁面樹時才出錯
    doc.getPageCount();
    return doc;
  } catch (e) {
    throw new ToolError(e instanceof lib.EncryptedPDFError ? "unsupported" : "broken");
  }
}

export async function pageCount(bytes: Uint8Array): Promise<number> {
  const lib = await import("../strip-metadata/pdf-lib.ts");
  return (await load(lib, bytes)).getPageCount();
}

const unescapeName = (text: string) => text.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

// 內容串流裡出現的名稱（/Im1、/F2）。字串裡的斜線也會被當成名稱，只會多留，不會少留
function namesIn(lib: Lib, stream: PdfLib.PDFObject | undefined, names: Set<string>) {
  if (!(stream instanceof lib.PDFRawStream)) throw new ToolError("broken");
  let text: string;
  try {
    text = bytesToBinary(lib.decodePDFRawStream(stream).decode());
  } catch {
    // 解不開的內容判斷不了用到哪些資源，不交出可能帶著其他頁內容的檔案
    throw new ToolError("unsupported");
  }
  for (const m of text.matchAll(/\/([^\s\0/<>[\]()%{}]+)/g)) names.add(unescapeName(m[1]!));
}

const keyText = (key: PdfLib.PDFName) => unescapeName(key.decodeText());

// 會用到 Resources 的物件的內容串流：頁面、表單 XObject（註解的外觀也是）、圖樣，以及 Type 3 字型的字形。
// 不是這幾種時回傳 null
function contentsOf(lib: Lib, obj: PdfLib.PDFObject | undefined): PdfLib.PDFObject[] | null {
  const get = (dict: PdfLib.PDFDict, key: string) => dict.lookup(lib.PDFName.of(key));
  if (obj instanceof lib.PDFRawStream) {
    const form = get(obj.dict, "Subtype")?.toString() === "/Form" || obj.dict.has(lib.PDFName.of("BBox"));
    return form || get(obj.dict, "PatternType")?.toString() === "1" ? [obj] : null;
  }
  if (!(obj instanceof lib.PDFDict)) return null;
  if (get(obj, "Type")?.toString() === "/Page" || obj.has(lib.PDFName.of("MediaBox")) || obj.has(lib.PDFName.of("Contents"))) {
    const contents = get(obj, "Contents");
    if (contents instanceof lib.PDFArray) return Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)!);
    return contents ? [contents] : [];
  }
  const glyphs = get(obj, "CharProcs");
  return glyphs instanceof lib.PDFDict ? glyphs.keys().map((key) => glyphs.lookup(key)!) : null;
}

// 這些內容用到的名稱，連同沒有自己 Resources 的表單、圖樣與字型（沿用外層的資源）裡用到的
function usedNames(lib: Lib, contents: PdfLib.PDFObject[], resources: PdfLib.PDFDict): Set<string> {
  const names = new Set<string>();
  for (const stream of contents) namesIn(lib, stream, names);
  const seen = new Set<PdfLib.PDFObject>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const category of ["XObject", "Pattern", "Font", "ExtGState"]) {
      const dict = resources.lookup(lib.PDFName.of(category));
      if (!(dict instanceof lib.PDFDict)) continue;
      for (const key of dict.keys()) {
        if (!names.has(keyText(key))) continue;
        let item = dict.lookup(key);
        // 透明度的遮罩（/SMask 的 /G）也是一個表單
        if (category === "ExtGState" && item instanceof lib.PDFDict) {
          const mask = item.lookup(lib.PDFName.of("SMask"));
          item = mask instanceof lib.PDFDict ? mask.lookup(lib.PDFName.of("G")) : undefined;
        }
        if (!item || seen.has(item)) continue;
        seen.add(item);
        const inner = contentsOf(lib, item);
        const own = item instanceof lib.PDFStream ? item.dict : item instanceof lib.PDFDict ? item : undefined;
        if (!inner || own?.has(lib.PDFName.of("Resources"))) continue;
        const before = names.size;
        for (const stream of inner) namesIn(lib, stream, names);
        if (names.size > before) grew = true;
      }
    }
  }
  return names;
}

// 一份新的 Resources，每個類別只留用到的名稱
function prunedResources(lib: Lib, doc: PdfLib.PDFDocument, resources: PdfLib.PDFDict, used: Set<string>) {
  const { context } = doc;
  const out = context.obj({});
  for (const [key, value] of resources.entries()) {
    const category = context.lookup(value);
    if (!NAMED.includes(keyText(key)) || !(category instanceof lib.PDFDict)) {
      out.set(key, value);
      continue;
    }
    const kept = context.obj({});
    for (const [name, entry] of category.entries()) if (used.has(keyText(name))) kept.set(name, entry);
    if (kept.keys().length) out.set(key, kept);
  }
  return out;
}

// 頁面與裡面的物件可能帶著別頁的內容、又不影響畫面的鍵：排版軟體的私有資料（可能是整份文件）、頁面
// 縮圖（可能是修改之前的樣子）、分色資訊（指向其他頁）
const DROPPED_KEYS = ["PieceInfo", "Thumb", "SeparationInfo"];

// 從一頁走遍它引用到的物件，有自己 Resources 的換成只留用到的，再往下走：換過之後才走得到的，就是
// 複製這一頁時會帶過去的。fonts 收集用到的字型，visited 讓好幾頁共用的物件只走一次。
// 走到其他頁面時停下來，那一頁會整頁跟著過去
function prunePage(lib: Lib, doc: PdfLib.PDFDocument, page: PdfLib.PDFPageLeaf, pages: Set<PdfLib.PDFObject>, done: Set<PdfLib.PDFObject>, visited: Set<PdfLib.PDFObject>, fonts: Set<unknown>) {
  const { context } = doc;
  const N = (key: string) => lib.PDFName.of(key);
  const inherited = pageResources(lib, doc, page);
  if (inherited && !done.has(page)) page.set(N("Resources"), inherited);
  const stack: PdfLib.PDFObject[] = [page];
  while (stack.length) {
    const item = stack.pop()!;
    const obj = item instanceof lib.PDFRef ? context.lookup(item) : item;
    if (!obj || visited.has(obj)) continue;
    visited.add(obj);
    if (obj instanceof lib.PDFArray) {
      stack.push(...obj.asArray());
      continue;
    }
    const dict = obj instanceof lib.PDFStream ? obj.dict : obj;
    if (!(dict instanceof lib.PDFDict)) continue;
    if (obj !== page && pages.has(obj)) throw new ToolError("broken");
    for (const key of DROPPED_KEYS) dict.delete(N(key));
    const resources = dict.lookup(N("Resources"));
    if (resources instanceof lib.PDFDict) {
      const contents = contentsOf(lib, obj);
      if (contents && !done.has(obj)) {
        dict.set(N("Resources"), prunedResources(lib, doc, resources, usedNames(lib, contents, resources)));
        done.add(obj);
      }
      const font = dict.lookup(N("Resources"), lib.PDFDict).lookup(N("Font"));
      if (font instanceof lib.PDFDict) for (const value of font.values()) fonts.add(value);
    }
    // 頁面的 /Parent 是頁面樹，複製時由新檔的取代
    for (const [key, value] of dict.entries()) if (obj !== page || key !== N("Parent")) stack.push(value);
  }
}

function pageResources(lib: Lib, doc: PdfLib.PDFDocument, page: PdfLib.PDFPageLeaf) {
  const inherited = page.getInheritableAttribute(lib.PDFName.of("Resources"));
  const resources = inherited ? doc.context.lookup(inherited) : undefined;
  return resources instanceof lib.PDFDict ? resources : undefined;
}

// 拿掉註解指向其他頁或其他物件的參照，回傳拿掉了多少個連結、有沒有表單欄位
function cleanAnnots(lib: Lib, doc: PdfLib.PDFDocument, page: PdfLib.PDFPageLeaf) {
  const { context } = doc;
  const annots = page.lookup(lib.PDFName.of("Annots"));
  let links = 0;
  let fields = false;
  if (!(annots instanceof lib.PDFArray)) return { links, fields };
  const kept: PdfLib.PDFObject[] = [];
  for (let i = 0; i < annots.size(); i++) {
    const item = annots.get(i);
    const annot = context.lookup(item);
    if (!(annot instanceof lib.PDFDict)) continue;
    const subtype = annot.lookup(lib.PDFName.of("Subtype"))?.toString();
    // 註解的彈出視窗也記著所在的頁面
    const popup = annot.lookup(lib.PDFName.of("Popup"));
    if (popup instanceof lib.PDFDict) popup.delete(lib.PDFName.of("P"));
    for (const key of ["P", "IRT", "Dest", "AA"]) annot.delete(lib.PDFName.of(key));
    if (subtype === "/Widget" && annot.has(lib.PDFName.of("Parent"))) {
      annot.delete(lib.PDFName.of("Parent"));
      fields = true;
    }
    if (subtype === "/Widget" && annot.has(lib.PDFName.of("FT"))) fields = true;
    const action = annot.lookup(lib.PDFName.of("A"));
    if (action instanceof lib.PDFDict && !KEPT_ACTIONS.has(action.lookup(lib.PDFName.of("S"))?.toString().slice(1) ?? "")) {
      annot.delete(lib.PDFName.of("A"));
    } else if (action instanceof lib.PDFDict) {
      // 網址連結的下一個動作（/Next）也可能跳到別頁
      action.delete(lib.PDFName.of("Next"));
    }
    if (subtype === "/Link" && !annot.has(lib.PDFName.of("A"))) {
      links++;
      continue;
    }
    kept.push(item);
  }
  if (kept.length) page.set(lib.PDFName.of("Annots"), context.obj(kept));
  else page.delete(lib.PDFName.of("Annots"));
  return { links, fields };
}

// 從文件目錄走得到的頁面物件
function reachablePages(lib: Lib, doc: PdfLib.PDFDocument): Set<PdfLib.PDFObject> {
  const { context } = doc;
  const seen = new Set<PdfLib.PDFObject>();
  const pages = new Set<PdfLib.PDFObject>();
  const stack: PdfLib.PDFObject[] = [context.trailerInfo.Root!];
  while (stack.length) {
    const obj = stack.pop()!;
    if (seen.has(obj)) continue;
    seen.add(obj);
    if (obj instanceof lib.PDFRef) {
      const target = context.lookup(obj);
      if (target) stack.push(target);
    } else if (obj instanceof lib.PDFDict) {
      if (obj.lookup(lib.PDFName.of("Type"))?.toString() === "/Page") pages.add(obj);
      stack.push(...obj.values());
    } else if (obj instanceof lib.PDFArray) {
      stack.push(...obj.asArray());
    } else if (obj instanceof lib.PDFStream) {
      stack.push(obj.dict);
    }
  }
  return pages;
}

// keep 是從 0 開始的頁碼，依原本的順序輸出
export async function keepPages(bytes: Uint8Array, keep: number[]): Promise<RunResult> {
  const lib = await import("../strip-metadata/pdf-lib.ts");
  const src = await load(lib, bytes);
  const total = src.getPageCount();
  const indices = [...new Set(keep)].sort((a, b) => a - b);
  if (!indices.length || indices.some((i) => !Number.isInteger(i) || i < 0 || i >= total)) throw new ToolError("unsupported");

  const pages = new Set<PdfLib.PDFObject>(src.getPages().map((p) => p.node));
  const done = new Set<PdfLib.PDFObject>();
  const clean = (page: PdfLib.PDFPageLeaf) => {
    // 頁面的動作（開啟時執行）與文章串連（/B 指向其他頁的段落）
    page.delete(lib.PDFName.of("AA"));
    page.delete(lib.PDFName.of("B"));
    return cleanAnnots(lib, src, page);
  };

  let links = 0;
  let fields = false;
  const keptFonts = new Set<unknown>();
  const keptObjects = new Set<PdfLib.PDFObject>();
  for (const index of indices) {
    const page = src.getPage(index).node;
    const cleaned = clean(page);
    links += cleaned.links;
    fields ||= cleaned.fields;
    prunePage(lib, src, page, pages, done, keptObjects, keptFonts);
  }

  // 拿掉的頁面用到的字型，用來判斷有沒有共用。很多產生器整份文件共用一組子集字型，字型裡的字形與字碼
  // 對照表（ToUnicode）含有每一頁用到的字，複製頁面時整組帶過去，其他頁用過哪些字（沒有順序與位置）
  // 就留在新檔裡。內容解不開時判斷不了，當成有共用
  const removedFonts = new Set<unknown>();
  const removedObjects = new Set<PdfLib.PDFObject>();
  let unknownFonts = false;
  for (let index = 0; index < total; index++) {
    if (indices.includes(index)) continue;
    const page = src.getPage(index).node;
    try {
      clean(page);
      prunePage(lib, src, page, pages, done, removedObjects, removedFonts);
    } catch {
      unknownFonts = true;
    }
  }

  const out = await lib.PDFDocument.create({ updateMetadata: false });
  for (const page of await out.copyPages(src, indices)) out.addPage(page);

  // 新檔裡的頁面只能是加進頁面樹的那幾頁
  const added = new Set<PdfLib.PDFObject>(out.getPages().map((p) => p.node));
  for (const page of reachablePages(lib, out)) if (!added.has(page)) throw new ToolError("broken");

  const data = await out.save({ useObjectStreams: false });
  if ((await load(lib, data)).getPageCount() !== indices.length) throw new ToolError("broken");

  const removed: ReportItem[] = [{ code: "pdf-pages-removed", count: total - indices.length }, { code: "pdf-document-level" }];
  if (links) removed.push({ code: "pdf-links", count: links });
  const notes: ReportItem[] = fields ? [{ code: "pdf-fields" }] : [];
  if (keptFonts.size && (unknownFonts || [...keptFonts].some((f) => removedFonts.has(f)))) notes.push({ code: "pdf-shared-fonts" });
  return { data, report: { removed, kept: [{ code: "pdf-pages-kept", count: indices.length }], notes } };
}
