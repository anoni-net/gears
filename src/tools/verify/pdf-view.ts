import type * as PdfLib from "pdf-lib";

// 照交互參照表讀 PDF 的物件，跟閱讀器的做法相同。pdf-lib 依檔案裡的順序讀，同一個編號後面的蓋掉
// 前面的，不看交互參照表，所以只改交互參照表的更新在 pdf-lib 看來沒有任何改變。判斷簽完之後改了
// 什麼（pdf-updates.ts）要跟閱讀器顯示的一致，兩個版本都從這裡讀。
//
// 只收規格裡寫明的結構：交互參照表或交互參照串流、/Prev、混合格式的 /XRefStm。讀不出來就丟出錯誤，
// 不像閱讀器那樣掃描整個檔案重建，重建的結果每個閱讀器不一定相同

type Lib = typeof PdfLib;

export type Entry =
  | { kind: "free" }
  | { kind: "at"; offset: number; gen: number }
  | { kind: "packed"; stream: number; index: number };

export interface PdfView {
  entries: Map<number, Entry>;
  trailer: PdfLib.PDFDict; // 最新的一段
  start: number; // 最新一段的位置（startxref）
  // 從最新的排起。ambiguous：混合格式的表格與 /XRefStm 登記的不一樣，不認得 /XRefStm 的閱讀器讀出來不同
  sections: { offset: number; ambiguous: boolean }[];
  object(num: number): PdfLib.PDFObject | undefined; // 沒有這個編號、是空的或讀不出來時是 undefined
  broken(num: number): boolean; // 有登記位置，但那裡讀不出這個物件
  faithful(num: number): boolean; // 字典裡沒有重複的鍵：重複時每個閱讀器取的那一個不一定相同
}

const MAX_SECTIONS = 2000;
const MAX_ENTRIES = 3_000_000;

const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
const fail = (): never => {
  throw new Error("xref");
};

const isSpace = (b: number | undefined) => b === 0 || b === 9 || b === 10 || b === 12 || b === 13 || b === 32;
const isDigit = (b: number | undefined) => b !== undefined && b >= 48 && b <= 57;

// 交互參照表是空白隔開的整數與關鍵字，逐一取出
class Cursor {
  readonly bytes: Uint8Array;
  at: number;
  constructor(bytes: Uint8Array, at: number) {
    this.bytes = bytes;
    this.at = at;
  }
  skip() {
    while (isSpace(this.bytes[this.at])) this.at++;
  }
  int(): number | undefined {
    this.skip();
    const from = this.at;
    while (isDigit(this.bytes[this.at])) this.at++;
    if (this.at === from || this.at - from > 12) return undefined;
    return Number(latin1(this.bytes.subarray(from, this.at)));
  }
  word(text: string): boolean {
    this.skip();
    for (let i = 0; i < text.length; i++) if (this.bytes[this.at + i] !== text.charCodeAt(i)) return false;
    this.at += text.length;
    return true;
  }
}

interface Parsed {
  object: PdfLib.PDFObject;
  length: number;
}

function parseAt(lib: Lib, ctx: PdfLib.PDFContext, bytes: Uint8Array, at: number): Parsed {
  const parser = lib.PDFObjectParser.forBytes(bytes.subarray(at), ctx);
  const object = parser.parseObject();
  return { object, length: (parser as unknown as { bytes: { offset(): number } }).bytes.offset() };
}

// 「12 0 obj」之後的物件。登記的位置常常落在前面的換行，閱讀器會略過空白
function parseIndirect(lib: Lib, ctx: PdfLib.PDFContext, bytes: Uint8Array, offset: number): Parsed & { num: number; gen: number; from: number } {
  const c = new Cursor(bytes, offset);
  const num = c.int();
  const gen = c.int();
  if (num === undefined || gen === undefined || !c.word("obj")) return fail();
  return { num, gen, from: c.at, ...parseAt(lib, ctx, bytes, c.at) };
}

const get = (lib: Lib, dict: PdfLib.PDFDict, key: string) => dict.get(lib.PDFName.of(key));

function number(lib: Lib, dict: PdfLib.PDFDict, key: string): number | undefined {
  const v = get(lib, dict, key);
  const n = v instanceof lib.PDFNumber ? v.asNumber() : undefined;
  return n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

// 交互參照串流多半用 PNG 的預測編碼（/Predictor 10 以上），pdf-lib 解壓縮之後沒有還原
function unpredict(lib: Lib, stream: PdfLib.PDFRawStream): Uint8Array {
  const data = lib.decodePDFRawStream(stream).decode();
  let parms = get(lib, stream.dict, "DecodeParms");
  if (parms instanceof lib.PDFArray) {
    if (parms.size() !== 1) return fail();
    parms = parms.get(0);
  }
  if (!(parms instanceof lib.PDFDict)) return data;
  const predictor = number(lib, parms, "Predictor") ?? 1;
  if (predictor === 1) return data;
  if (predictor < 10 || (number(lib, parms, "Colors") ?? 1) !== 1 || (number(lib, parms, "BitsPerComponent") ?? 8) !== 8) return fail();
  const columns = number(lib, parms, "Columns") ?? 1;
  if (columns < 1 || columns > 64) return fail();
  const rows = Math.floor(data.length / (columns + 1));
  const out = new Uint8Array(rows * columns);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (columns + 1)]!;
    for (let i = 0; i < columns; i++) {
      const raw = data[r * (columns + 1) + 1 + i]!;
      const left = i ? out[r * columns + i - 1]! : 0;
      const up = r ? out[(r - 1) * columns + i]! : 0;
      const corner = r && i ? out[(r - 1) * columns + i - 1]! : 0;
      let add = 0;
      if (type === 1) add = left;
      else if (type === 2) add = up;
      else if (type === 3) add = (left + up) >> 1;
      else if (type === 4) {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      } else if (type !== 0) return fail();
      out[r * columns + i] = raw + add;
    }
  }
  return out;
}

interface Section {
  entries: Map<number, Entry>;
  trailer: PdfLib.PDFDict;
}

// 同一段裡同一個編號登記了兩個不同的位置時，每個閱讀器取的那一個不一定相同
function put(entries: Map<number, Entry>, num: number, entry: Entry) {
  const old = entries.get(num);
  if (old && !sameEntry(old, entry)) fail();
  entries.set(num, entry);
}

function readTable(lib: Lib, ctx: PdfLib.PDFContext, bytes: Uint8Array, c: Cursor): Section {
  const entries = new Map<number, Entry>();
  while (!c.word("trailer")) {
    const first = c.int();
    const count = c.int();
    if (first === undefined || count === undefined || count > MAX_ENTRIES) return fail();
    for (let i = 0; i < count; i++) {
      const offset = c.int();
      const gen = c.int();
      if (offset === undefined || gen === undefined) return fail();
      if (c.word("n")) put(entries, first + i, { kind: "at", offset, gen });
      else if (c.word("f")) put(entries, first + i, { kind: "free" });
      else return fail();
    }
  }
  const trailer = parseAt(lib, ctx, bytes, c.at).object;
  return trailer instanceof lib.PDFDict ? { entries, trailer } : fail();
}

function readStream(lib: Lib, ctx: PdfLib.PDFContext, bytes: Uint8Array, offset: number): Section {
  const { object } = parseIndirect(lib, ctx, bytes, offset);
  if (!(object instanceof lib.PDFRawStream) || get(lib, object.dict, "Type")?.toString() !== "/XRef") return fail();
  const widths = get(lib, object.dict, "W");
  const ints = (v: PdfLib.PDFObject | undefined) => (v instanceof lib.PDFArray ? v.asArray().map((n) => (n instanceof lib.PDFNumber ? n.asNumber() : -1)) : undefined);
  const w = ints(widths);
  const size = number(lib, object.dict, "Size");
  const index = ints(get(lib, object.dict, "Index")) ?? [0, size ?? -1];
  if (!w || w.length < 3 || w.some((n) => n < 0 || n > 8) || index.length % 2 || index.some((n) => n < 0)) return fail();
  const [a, b, d] = w as [number, number, number];
  const step = w.reduce((x, y) => x + y, 0);
  if (!step) return fail();
  const data = unpredict(lib, object);
  const entries = new Map<number, Entry>();
  let at = 0;
  const field = (n: number, fallback: number) => {
    if (!n) return fallback;
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + data[at++]!;
    return v;
  };
  for (let i = 0; i < index.length; i += 2) {
    for (let k = 0; k < index[i + 1]!; k++) {
      if (at + step > data.length) return fail();
      const next = at + step;
      const type = field(a, 1);
      const x = field(b, 0);
      const y = field(d, 0);
      at = next;
      if (type === 1) put(entries, index[i]! + k, { kind: "at", offset: x, gen: y });
      else if (type === 2) put(entries, index[i]! + k, { kind: "packed", stream: x, index: y });
      else put(entries, index[i]! + k, { kind: "free" });
    }
  }
  return { entries, trailer: object.dict };
}

// 檔案開頭到 end 為止的那個版本。base 給了就沿用它讀過的物件：位置沒有改變的物件，內容一定相同
export function pdfView(lib: Lib, bytes: Uint8Array, end: number, base?: PdfView): PdfView {
  const file = bytes.subarray(0, end);
  const ctx = base ? base.trailer.context : lib.PDFContext.create();
  // startxref 在檔尾，後面只有 %%EOF 與空白
  const tail = latin1(file.subarray(Math.max(0, file.length - 2048)));
  const m = /^startxref\s+(\d{1,12})\s+%%EOF\s*$/.exec(tail.slice(Math.max(0, tail.lastIndexOf("startxref"))));
  if (!m) return fail();
  const start = Number(m[1]);

  const entries = new Map<number, Entry>();
  const sections: PdfView["sections"] = [];
  let trailer: PdfLib.PDFDict | undefined;
  const seen = new Set<number>();
  for (let offset: number | undefined = start; offset !== undefined; ) {
    if (seen.has(offset) || offset >= file.length || sections.length >= MAX_SECTIONS) return fail();
    seen.add(offset);
    const c = new Cursor(file, offset);
    const section = c.word("xref") ? readTable(lib, ctx, file, c) : readStream(lib, ctx, file, offset);
    const extra = number(lib, section.trailer, "XRefStm");
    let ambiguous = false;
    // 混合格式：同一段的表格把壓縮過的物件寫成空的，真正的位置在 /XRefStm
    if (extra !== undefined) {
      for (const [num, e] of readStream(lib, ctx, file, extra).entries) {
        const own = section.entries.get(num);
        if (!sameEntry(own, e)) ambiguous = true;
        if (!own || own.kind === "free") section.entries.set(num, e);
      }
    }
    for (const [num, e] of section.entries) if (!entries.has(num)) entries.set(num, e);
    if (entries.size > MAX_ENTRIES) return fail();
    trailer ??= section.trailer;
    sections.push({ offset, ambiguous });
    if (section.trailer.has(lib.PDFName.of("Prev"))) {
      offset = number(lib, section.trailer, "Prev");
      if (offset === undefined) return fail();
    } else offset = undefined;
  }

  const cache = new Map<number, { object?: PdfLib.PDFObject; faithful: boolean }>();
  const packs = new Map<number, { data: Uint8Array; first: number; items: [number, number][] } | undefined>();

  const pack = (num: number) => {
    if (packs.has(num)) return packs.get(num);
    packs.set(num, undefined);
    const e = entries.get(num);
    if (e?.kind !== "at") return undefined;
    try {
      const { object, num: found } = parseIndirect(lib, ctx, file, e.offset);
      if (found !== num || !(object instanceof lib.PDFRawStream)) return undefined;
      const n = number(lib, object.dict, "N");
      const first = number(lib, object.dict, "First");
      if (n === undefined || first === undefined) return undefined;
      const data = unpredict(lib, object);
      const c = new Cursor(data, 0);
      const items: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const id = c.int();
        const at = c.int();
        if (id === undefined || at === undefined) return undefined;
        items.push([id, at]);
      }
      const value = { data, first, items };
      packs.set(num, value);
      return value;
    } catch {
      return undefined;
    }
  };

  const slashes = (text: string) => text.split("/").length;
  const read = (num: number) => {
    const known = cache.get(num);
    if (known) return known;
    const e = entries.get(num);
    let result: { object?: PdfLib.PDFObject; faithful: boolean } = { faithful: false };
    if (e && e.kind !== "free") {
      try {
        let parsed: Parsed;
        let from: number;
        let source = file;
        if (e.kind === "at") {
          const r = parseIndirect(lib, ctx, file, e.offset);
          if (r.num !== num || r.gen !== e.gen) fail();
          parsed = r;
          from = r.from;
        } else {
          const p = pack(e.stream);
          const item = p?.items[e.index];
          if (!p || item?.[0] !== num) return fail();
          source = p.data;
          from = p.first + item[1];
          parsed = parseAt(lib, ctx, source, from);
        }
        const { object } = parsed;
        // 重複的鍵只會留下一個，斜線的數量會比原本少
        const plain = object instanceof lib.PDFStream || slashes(latin1(source.subarray(from, from + parsed.length))) === slashes(object.toString());
        result = { object, faithful: plain };
      } catch {
        // 這個位置讀不出物件
      }
    }
    cache.set(num, result);
    return result;
  };

  const shared = (num: number) => {
    const a = entries.get(num);
    const b = base?.entries.get(num);
    return !!base && !!a && !!b && sameEntry(a, b) && (a.kind !== "packed" || sameEntry(entries.get(a.stream), base.entries.get(a.stream)));
  };
  const view: PdfView = {
    entries,
    trailer: trailer!,
    start,
    sections,
    object: (num) => (shared(num) ? base!.object(num) : read(num).object),
    broken: (num) => {
      const e = entries.get(num);
      return !!e && e.kind !== "free" && view.object(num) === undefined;
    },
    faithful: (num) => (shared(num) ? base!.faithful(num) : read(num).faithful),
  };
  return view;
}

export function sameEntry(a: Entry | undefined, b: Entry | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return a === b;
  if (a.kind === "at" && b.kind === "at") return a.offset === b.offset && a.gen === b.gen;
  if (a.kind === "packed" && b.kind === "packed") return a.stream === b.stream && a.index === b.index;
  return a.kind === "free";
}
