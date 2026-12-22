import type * as PdfLib from "pdf-lib";
import { gapIsContents, verifyPdfSignature } from "./pdf-signature.ts";
import { type PdfView, pdfView, sameEntry } from "./pdf-view.ts";

// 簽完之後的增量更新是不是只加入驗證用的資料（anoni-net/gears#128）。PAdES 長期驗證在簽章之後
// 用增量更新加上 /DSS（驗證用的憑證、OCSP 回應與撤銷清單）與文件時間戳記，簽章不會涵蓋到。
//
// 把簽章涵蓋的那個版本跟最後的版本逐一比對物件，兩個版本都照交互參照表讀（pdf-view.ts），跟閱讀器
// 看到的一致。改動的物件全部屬於下列幾種才算，有任何一個不是、或讀不出來，就列成簽章之後還有修改：
//
// - /DSS 結構裡的物件（Certs、OCSPs、CRLs、VRI），串流的內容要是 DER 編碼
// - 文件時間戳記的簽章與它的簽章欄位：欄位看不見（/Rect 的面積是零，外觀是空的），時間戳記涵蓋到
//   這次更新，雜湊值與簽章都驗得過
// - 文件目錄只改了 /DSS、/Extensions、/Version、/Metadata、/AcroForm
// - /AcroForm 的 /Fields 與頁面的 /Annots 只在原本的項目之外多了上面那些簽章欄位
// - XMP 與文件資訊（Info）：寫入的工具常順便更新修改時間與軟體名稱，不算內容，另外標出來
//
// 兩條共通的限制：新加的物件，舊版裡不能有任何地方已經指到那個編號。既有的物件，只有在頁面與
// 其他內容都用不到它的時候才能改

type Lib = typeof PdfLib;
type Obj = PdfLib.PDFObject | undefined;

export interface LaterUpdates {
  validationOnly: boolean; // 簽完之後只加入驗證用的資料
  metadata: boolean; // 同時更新了 XMP 或文件資訊
}

const MAX_STAMPS = 50;

const text = (o: Obj) => (o === undefined ? "" : o.toString());

export async function laterUpdates(lib: Lib, bytes: Uint8Array, end: number): Promise<LaterUpdates> {
  try {
    return await compare(lib, bytes, end);
  } catch {
    // 讀不出來時沒辦法確認改了什麼
    return { validationOnly: false, metadata: false };
  }
}

async function compare(lib: Lib, bytes: Uint8Array, end: number): Promise<LaterUpdates> {
  const modified: LaterUpdates = { validationOnly: false, metadata: false };
  const before = pdfView(lib, bytes, end);
  const after = pdfView(lib, bytes, bytes.length, before);

  const get = (dict: PdfLib.PDFDict, key: string) => dict.get(lib.PDFName.of(key));
  const keysOf = (dict: PdfLib.PDFDict) => dict.keys().map((k) => k.decodeText());
  const refOf = (o: Obj) => (o instanceof lib.PDFRef ? o.objectNumber : undefined);
  const resolve = (view: PdfView, o: Obj): Obj => (o instanceof lib.PDFRef ? view.object(o.objectNumber) : o);
  const nameOf = (o: Obj) => (o instanceof lib.PDFName ? o.decodeText() : undefined);

  // 一個物件直接寫出的參照，不往下走
  const refsIn = (o: Obj, skip: string[] = []): number[] => {
    const out: number[] = [];
    const stack: Obj[] = [o];
    while (stack.length) {
      const v = stack.pop();
      if (v instanceof lib.PDFRef) out.push(v.objectNumber);
      else if (v instanceof lib.PDFArray) for (const x of v.asArray()) stack.push(x);
      else if (v instanceof lib.PDFDict || v instanceof lib.PDFStream) {
        const dict = v instanceof lib.PDFStream ? v.dict : v;
        for (const [k, x] of dict.entries()) if (v !== o || !skip.includes(k.decodeText())) stack.push(x);
      }
    }
    return out;
  };
  const reach = (view: PdfView, from: number[], skip: number[] = []): Set<number> => {
    const seen = new Set<number>(skip);
    const stack = [...from];
    while (stack.length) {
      const num = stack.pop()!;
      if (seen.has(num)) continue;
      seen.add(num);
      stack.push(...refsIn(view.object(num)));
    }
    for (const num of skip) seen.delete(num);
    return seen;
  };

  // 新的一段要接在簽章涵蓋的那個版本後面。混合格式兩邊登記的不同時，每個閱讀器讀出來不一定相同，不判斷
  const joint = after.sections.findIndex((s) => s.offset === before.start);
  if (joint < 0) return modified;
  const added = after.sections.slice(0, joint);
  if (added.some((s) => s.offset < end || s.ambiguous)) return modified;
  if (text(get(before.trailer, "Encrypt")) !== text(get(after.trailer, "Encrypt"))) return modified;
  const was = refOf(get(before.trailer, "Root"));
  const root = refOf(get(after.trailer, "Root"));
  if (root === undefined || was === undefined) return modified;
  const oldRoot = before.object(was);
  const newRoot = after.object(root);
  if (!(oldRoot instanceof lib.PDFDict) || !(newRoot instanceof lib.PDFDict)) return modified;
  const encrypted = after.trailer.has(lib.PDFName.of("Encrypt"));

  const inUse = (view: PdfView, num: number) => {
    const e = view.entries.get(num);
    return !!e && e.kind !== "free";
  };
  const isNew = (num: number) => !inUse(before, num) && inUse(after, num);
  // 有的工具每次都把文件目錄寫成新的物件，換成指到另一個既有的物件就不行
  if (root !== was && !isNew(root)) return modified;

  // 交互參照表改了哪些編號，每一個都要指到這次加上的內容
  const changed = new Set<number>();
  const containers = new Set<number>();
  for (const [num, e] of after.entries) {
    const old = before.entries.get(num);
    if (e.kind === "packed" && !sameEntry(after.entries.get(e.stream), before.entries.get(e.stream))) containers.add(e.stream);
    else if (sameEntry(e, old)) continue;
    if (e.kind === "free") {
      if (inUse(before, num)) return modified;
      continue;
    }
    if (e.kind === "at" && e.offset < end) return modified;
    if (e.kind === "packed" && !containers.has(e.stream)) return modified;
    // 既有的物件換了世代編號，原本的參照就指不到它
    if (old && old.kind !== "free" && (old.kind === "at" ? old.gen : 0) !== (e.kind === "at" ? e.gen : 0)) return modified;
    if (after.broken(num)) return modified;
    if (isNew(num) || before.broken(num) || text(before.object(num)) !== text(after.object(num))) changed.add(num);
  }

  // 舊版裡所有指到別的物件的參照，包括指到不存在的編號
  const oldRefs = new Set<number>();
  for (const key of ["Root", "Info", "Encrypt"]) for (const r of refsIn(get(before.trailer, key))) oldRefs.add(r);
  for (const num of before.entries.keys()) for (const r of refsIn(before.object(num))) oldRefs.add(r);
  for (const r of oldRefs) if (before.broken(r)) return modified;

  // 除了 /DSS 與 /Metadata 之外，從文件目錄走得到的物件：頁面、表單、書籤、附件等等
  const content = new Set<number>();
  for (const [view, dict] of [[before, oldRoot], [after, newRoot]] as const) {
    for (const num of reach(view, refsIn(dict, ["DSS", "Metadata"]), [root, was])) content.add(num);
  }
  content.add(root).add(was);

  // 認得出用途的物件。編號對應到用途，既有的物件要在兩個版本都是同一個用途才能改
  const roles = new Map<number, string>();
  let ok = true;
  const reject = () => {
    ok = false;
  };

  // 值裡只有一般的資料：參照到新加的物件時，那個物件也只能是一般的資料，不能是串流
  const plain = (o: Obj, role: string) => {
    const stack = refsIn(o);
    const seen = new Set<number>();
    while (stack.length) {
      const num = stack.pop()!;
      if (seen.has(num) || !isNew(num)) continue;
      seen.add(num);
      const v = after.object(num);
      if (v instanceof lib.PDFStream) return reject();
      roles.set(num, role);
      stack.push(...refsIn(v));
    }
  };

  const decode = (stream: PdfLib.PDFStream): Uint8Array | undefined => {
    if (!(stream instanceof lib.PDFRawStream)) return undefined;
    try {
      return lib.decodePDFRawStream(stream).decode();
    } catch {
      return undefined;
    }
  };

  // DER 編碼的 SEQUENCE，長度跟內容相符。憑證、OCSP 回應、撤銷清單與時間戳記都是
  const isDer = (data: Uint8Array | undefined) => {
    if (!data || data[0] !== 0x30 || data.length < 2) return false;
    const n = data[1]!;
    if (n < 0x80) return n + 2 <= data.length;
    const count = n & 0x7f;
    if (count < 1 || count > 4) return false;
    let length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + (data[2 + i] ?? 0);
    return length + 2 + count <= data.length;
  };

  // /DSS 的結構
  const readDss = (view: PdfView, dict: PdfLib.PDFDict): Map<number, string> => {
    const out = new Map<number, string>();
    const open = (o: Obj, role: string) => {
      const num = refOf(o);
      if (num !== undefined) {
        if (out.has(num) && out.get(num) !== role) reject();
        out.set(num, role);
      }
      return resolve(view, o);
    };
    const der = (o: Obj) => {
      const num = refOf(o);
      const stream = open(o, "der");
      if (num === undefined || !(stream instanceof lib.PDFStream)) return reject();
      for (const [k, v] of stream.dict.entries()) {
        const length = k.decodeText() === "Length" ? refOf(v) : undefined;
        if (length === undefined ? refsIn(v).length > 0 : !(open(v, "length") instanceof lib.PDFNumber)) return reject();
      }
      // 加密的檔案連這裡的內容也加密了，看不出是什麼，只看結構
      if (view === after && !encrypted && changed.has(num) && !isDer(decode(stream))) reject();
    };
    const list = (o: Obj) => {
      const v = open(o, "list");
      if (!(v instanceof lib.PDFArray)) return reject();
      v.asArray().forEach(der);
    };
    const top = open(get(dict, "DSS"), "dss");
    if (top === undefined) return out;
    if (!(top instanceof lib.PDFDict)) {
      reject();
      return out;
    }
    for (const [k, v] of top.entries()) {
      const key = k.decodeText();
      if (["Certs", "OCSPs", "CRLs"].includes(key)) list(v);
      else if (key === "VRI") {
        const vri = open(v, "vri");
        if (!(vri instanceof lib.PDFDict)) reject();
        else
          for (const [, item] of vri.entries()) {
            if (item instanceof lib.PDFName) continue; // /Type /VRI
            const entry = open(item, "vri-entry");
            if (!(entry instanceof lib.PDFDict)) {
              reject();
              continue;
            }
            for (const [name, value] of entry.entries()) {
              const kind = name.decodeText();
              if (["Cert", "OCSP", "CRL"].includes(kind)) list(value);
              else if (kind === "TS") der(value);
              else if (refsIn(value).length || !["TU", "Type"].includes(kind)) reject();
            }
          }
      } else if (key !== "Type" || refsIn(v).length) reject();
    }
    return out;
  };

  const oldDss = readDss(before, oldRoot);
  const oldDssOk = ok;
  const newDss = readDss(after, newRoot);
  if (!ok) {
    // 舊版的 /DSS 本來就不合規格、這次又沒有動到它時不算
    if (oldDssOk || text(get(oldRoot, "DSS")) !== text(get(newRoot, "DSS")) || [...reach(after, refsIn(get(newRoot, "DSS")))].some((n) => changed.has(n))) return modified;
    ok = true;
  } else for (const [num, role] of newDss) if (isNew(num) || oldDss.get(num) === role) roles.set(num, `dss-${role}`);

  // 看不見的外觀：每一個狀態的內容都是空的
  const invisible = (ap: Obj): boolean => {
    const dict = resolve(after, ap);
    if (!(dict instanceof lib.PDFDict)) return false;
    const stack = dict.entries().map(([, v]) => v);
    while (stack.length) {
      const v = resolve(after, stack.pop());
      if (v instanceof lib.PDFStream) {
        const data = decode(v);
        if (encrypted || !data || latin1(data).replace(/%[^\r\n]*/g, "").trim()) return false;
      } else if (v instanceof lib.PDFDict) {
        for (const [, x] of v.entries()) {
          if (!(resolve(after, x) instanceof lib.PDFStream)) return false;
          stack.push(x);
        }
      } else return false;
    }
    return true;
  };
  const zeroArea = (rect: Obj) => {
    const v = resolve(after, rect);
    if (!(v instanceof lib.PDFArray) || v.size() !== 4) return false;
    const n = v.asArray().map((x) => (x instanceof lib.PDFNumber ? x.asNumber() : NaN));
    return n[0] === n[2] || n[1] === n[3];
  };

  // 時間戳記的簽章字典：涵蓋到這次更新加上的內容，雜湊值與簽章都驗得過。時間戳記服務是否可信，
  // 由簽章的驗證另外列出（pdf-signature.ts），這裡只確認它是一個真的時間戳記
  const stampOk = async (num: number): Promise<boolean> => {
    const dict = after.object(num);
    if (!isNew(num) || !(dict instanceof lib.PDFDict) || nameOf(get(dict, "SubFilter")) !== "ETSI.RFC3161") return false;
    const range = resolve(after, get(dict, "ByteRange"));
    const contents = resolve(after, get(dict, "Contents"));
    if (!(range instanceof lib.PDFArray) || !(contents instanceof lib.PDFHexString)) return false;
    const r = range.asArray().map((n) => (n instanceof lib.PDFNumber ? n.asNumber() : -1));
    if (r.length !== 4 || r[0] !== 0 || r[1]! < end || r[2]! < r[1]! || r[2]! + r[3]! > bytes.length) return false;
    const data = contents.asBytes();
    if (!gapIsContents(bytes, r, data)) return false;
    // 沒有 crypto.subtle 的頁面（HTTP 的 onion 版）只看結構
    if (!globalThis.crypto?.subtle) return true;
    const check = await verifyPdfSignature(bytes, { subFilter: "ETSI.RFC3161", byteRange: r, contents: data }, { roots: [], intermediates: [] });
    return check.integrity === "intact" && check.signature === "valid";
  };

  const FIELD = ["Type", "Subtype", "FT", "T", "TU", "TM", "V", "Rect", "P", "F", "Ff", "AP", "DR", "DA", "Parent", "Kids", "M", "NM", "Lock"];
  const fields = new Set<number>();
  let stamps = 0;
  const widgetOk = (dict: PdfLib.PDFDict) => {
    if (keysOf(dict).some((k) => !FIELD.includes(k))) return false;
    if (!dict.has(lib.PDFName.of("Subtype"))) return !dict.has(lib.PDFName.of("AP"));
    if (nameOf(get(dict, "Subtype")) !== "Widget") return false;
    return zeroArea(get(dict, "Rect")) && (!dict.has(lib.PDFName.of("AP")) || invisible(get(dict, "AP")));
  };
  const accept = (num: number) => {
    fields.add(num);
    roles.set(num, "field");
    const dict = after.object(num) as PdfLib.PDFDict;
    // 外觀是空的，它用到的資源畫不出東西
    for (const n of reach(after, [...refsIn(get(dict, "AP")), ...refsIn(get(dict, "DR"))])) if (isNew(n)) roles.set(n, "appearance");
    for (const key of ["Rect", "Lock", "DA", "T", "TU", "TM", "M", "NM"]) plain(get(dict, key), "field-value");
  };
  for (const num of changed) {
    const dict = after.object(num);
    if (!isNew(num) || !(dict instanceof lib.PDFDict) || nameOf(get(dict, "FT")) !== "Sig" || dict.has(lib.PDFName.of("Parent"))) continue;
    const v = refOf(get(dict, "V"));
    if (v === undefined || !widgetOk(dict)) continue;
    const kids = resolve(after, get(dict, "Kids"));
    const list = kids instanceof lib.PDFArray ? kids.asArray().map(refOf) : [];
    if (kids !== undefined && !(kids instanceof lib.PDFArray)) continue;
    const kidOk = (k: number | undefined): k is number => {
      const kid = k === undefined ? undefined : after.object(k);
      return k !== undefined && isNew(k) && kid instanceof lib.PDFDict && refOf(get(kid, "Parent")) === num && !kid.has(lib.PDFName.of("Kids")) && !kid.has(lib.PDFName.of("V")) && widgetOk(kid);
    };
    if (!list.every(kidOk)) continue;
    if (++stamps > MAX_STAMPS) return modified;
    if (!(await stampOk(v))) continue;
    accept(num);
    for (const k of list) accept(k!);
    const array = refOf(get(dict, "Kids"));
    if (array !== undefined && isNew(array)) roles.set(array, "field-value");
    roles.set(v, "stamp");
    plain(after.object(v), "stamp-value");
  }

  // 清單只在原本的項目之外多了簽章欄位，原本的項目與順序都不變
  const grew = (a: Obj, b: Obj): boolean => {
    const x = resolve(before, a);
    const y = resolve(after, b);
    const array = refOf(b);
    if (array !== undefined && isNew(array)) roles.set(array, "list");
    const old = x instanceof lib.PDFArray ? x.asArray().map(text) : [];
    if (x !== undefined && !(x instanceof lib.PDFArray)) return false;
    if (!(y instanceof lib.PDFArray)) return y === undefined && old.length === 0;
    const kept = y.asArray().filter((item) => !fields.has(refOf(item) ?? -1)).map(text);
    return kept.length === old.length && kept.every((t, i) => t === old[i]);
  };

  // 兩個字典只有 allow 裡的鍵不一樣，allow 的值是檢查那個鍵的函式
  const sameExcept = (a: PdfLib.PDFDict, b: PdfLib.PDFDict, allow: Record<string, (x: Obj, y: Obj) => boolean>): boolean => {
    for (const k of new Set([...keysOf(a), ...keysOf(b)])) {
      const [x, y] = [get(a, k), get(b, k)];
      if (text(x) !== text(y) && !allow[k]?.(x, y)) return false;
    }
    return true;
  };

  // 表單原本沒有預設的字型時，有的工具（PDFBox）加欄位時會補上。只收標準字型的名稱，沒有內嵌的
  // 字型、也沒有換過字元的對應，不影響原本的欄位
  const defaultFonts = (x: Obj, y: Obj): boolean => {
    const dr = resolve(after, y);
    if (x !== undefined || !(dr instanceof lib.PDFDict) || keysOf(dr).some((k) => k !== "Font")) return false;
    const fonts = resolve(after, get(dr, "Font"));
    if (!(fonts instanceof lib.PDFDict)) return false;
    for (const [, v] of fonts.entries()) {
      const font = resolve(after, v);
      if (!(font instanceof lib.PDFDict)) return false;
      for (const [k, value] of font.entries()) if (!["Type", "Subtype", "BaseFont", "Encoding", "Name"].includes(k.decodeText()) || !(value instanceof lib.PDFName)) return false;
    }
    plain(y, "default-fonts");
    return true;
  };

  const acroOk = (): boolean => {
    const a = resolve(before, get(oldRoot, "AcroForm"));
    const b = resolve(after, get(newRoot, "AcroForm"));
    const num = refOf(get(newRoot, "AcroForm"));
    if (num !== undefined && isNew(num)) roles.set(num, "form");
    if (a !== undefined && !(a instanceof lib.PDFDict)) return false;
    if (!(b instanceof lib.PDFDict)) return a === undefined && b === undefined;
    return sameExcept(a ?? lib.PDFDict.withContext(b.context), b, { Fields: grew, SigFlags: (_, y) => y instanceof lib.PDFNumber, DR: defaultFonts, DA: (x, y) => x === undefined && y instanceof lib.PDFString });
  };

  // XMP 與文件資訊：沿用原本的物件，或換成新加的，頁面與其他內容都不能用到它
  const oldMeta = refOf(get(oldRoot, "Metadata"));
  const newMeta = refOf(get(newRoot, "Metadata"));
  const oldInfo = refOf(get(before.trailer, "Info"));
  const newInfo = refOf(get(after.trailer, "Info"));
  const own = (num: number, was: number | undefined) => (isNew(num) || num === was) && !content.has(num) && !oldDss.has(num) && !newDss.has(num);
  if (newMeta !== undefined && own(newMeta, oldMeta) && newMeta !== newInfo && newMeta !== oldInfo) {
    const stream = after.object(newMeta);
    if (stream instanceof lib.PDFStream && nameOf(get(stream.dict, "Subtype")) === "XML") {
      roles.set(newMeta, "metadata");
      plain(stream.dict, "metadata-value");
    }
  }
  if (newInfo !== undefined && own(newInfo, oldInfo) && newInfo !== newMeta && newInfo !== oldMeta) {
    const dict = after.object(newInfo);
    if (dict instanceof lib.PDFDict) {
      roles.set(newInfo, "info");
      plain(dict, "info-value");
    }
  }

  const rootOk = () =>
    sameExcept(oldRoot, newRoot, {
      DSS: (_, y) => y !== undefined,
      Extensions: (_, y) => {
        plain(y, "extensions");
        return resolve(after, y) instanceof lib.PDFDict;
      },
      Version: (_, y) => y instanceof lib.PDFName,
      Metadata: () => newMeta !== undefined && (roles.get(newMeta) === "metadata" || newMeta === oldMeta),
      AcroForm: () => true, // 下面另外檢查
    });
  if (!rootOk() || !acroOk()) return modified;

  // 獨立成一個物件的 /Fields 與 /Annots
  const lists = new Set<number | undefined>();
  const oldForm = resolve(before, get(oldRoot, "AcroForm"));
  if (oldForm instanceof lib.PDFDict) lists.add(refOf(get(oldForm, "Fields")));
  const pages: [number, PdfLib.PDFDict][] = [];
  for (const num of before.entries.keys()) {
    const dict = before.object(num);
    if (!(dict instanceof lib.PDFDict) || nameOf(get(dict, "Type")) !== "Page") continue;
    pages.push([num, dict]);
    lists.add(refOf(get(dict, "Annots")));
  }
  const pageOf = new Map(pages);
  for (const [num, dict] of pages) {
    const now = after.object(num);
    if (now !== dict && !(now instanceof lib.PDFDict && sameExcept(dict, now, { Annots: grew }))) return modified;
  }
  // /AcroForm 換成指到另一個既有的物件時，那個物件的改動不能算在表單上
  const form = refOf(get(newRoot, "AcroForm")) === refOf(get(oldRoot, "AcroForm")) ? refOf(get(newRoot, "AcroForm")) : undefined;

  // 從檔案的任何地方都走不到的物件不會顯示出來，有的工具會留下用不到的物件
  const reachable = reach(after, ["Root", "Info", "Encrypt"].flatMap((key) => refsIn(get(after.trailer, key))));

  const result: LaterUpdates = { validationOnly: true, metadata: false };
  for (const num of changed) {
    const role = roles.get(num);
    // 簽章字典不影響畫面，有的工具會重複寫 /Type
    if (role !== "stamp" && !after.faithful(num)) return modified;
    if (isNew(num)) {
      // 舊版已經有地方指到這個編號，加上它就會改變舊版的內容
      if (oldRefs.has(num)) return modified;
      const obj = after.object(num);
      const machinery = obj instanceof lib.PDFStream && ["ObjStm", "XRef"].includes(nameOf(get(obj.dict, "Type")) ?? "");
      if (!role && !machinery && num !== root && reachable.has(num)) return modified;
    } else if (role?.startsWith("dss-") || role === "metadata" || role === "info") {
      if (content.has(num)) return modified;
    } else if (num !== root && num !== form && !pageOf.has(num)) {
      if (!lists.has(num) || !grew(before.object(num), after.object(num))) return modified;
    }
    if (role?.startsWith("metadata") || role?.startsWith("info")) result.metadata = true;
  }
  return ok ? result : modified;
}

const latin1 = (data: Uint8Array) => new TextDecoder("latin1").decode(data);
