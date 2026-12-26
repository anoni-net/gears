import { ascii, indexOf, isHeifBrand, u16be, u32be } from "../../core/bytes.ts";
import { type Finding, type RunResult, InspectFailed, ToolError } from "../../core/tool.ts";
import { isC2paUuid } from "../verify/provenance.ts";
import { xmpAigc } from "./aigc.ts";
import { exifFindings, parseExif, tiffStart } from "./exif.ts";
import { inspectMovie, stripMovie } from "./mp4.ts";
import { Tally } from "./package.ts";
import { other } from "./preview.ts";

// HEIC（HEIF）的中繼資料。iPhone 預設拍出來的就是這個格式。
//
// HEIF 是 box 組成的容器（跟 MP4 同一個家族）。影像與中繼資料都是「item」，meta box 裡的
// iinf 列出每個 item 的類型，iloc 記錄它的資料在檔案的哪個位置。EXIF 是類型 Exif 的
// item，XMP 是 content type 為 application/rdf+xml 的 mime item。
//
// 清除時不刪掉這些 item，那樣要改寫 iloc 裡所有的位移。改成原地把資料換成空白的
// EXIF 與 XMP，長度不變，檔案結構與影像資料一個位元都不動。旋轉方向在 HEIF 裡由
// irot 與 imir 這兩個屬性記錄，跟 EXIF 無關，所以清掉 EXIF 不會讓照片轉向。
//
// 最上層與 meta 裡的 box 用白名單：不在名單上的改成同樣長度的 free、內容清成零。三星的動態照片把
// 按快門前後幾秒的影片（含聲音）放在最上層的 mpvd，較舊的機型放在 sefd，連同時間戳記與電信國碼
// （2026-12-22 用公開的三星樣本確認）。影像資料要是剛好放在要清掉的 box 裡，就停下來不處理。

export interface Box {
  type: string;
  start: number;
  header: number; // box 標頭的長度
  end: number;
}

export function readBoxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let i = start;
  while (i + 8 <= end) {
    let size = u32be(bytes, i);
    const type = ascii(bytes, i + 4, 4);
    let header = 8;
    if (size === 1) {
      if (i + 16 > end) throw new ToolError("broken");
      const high = u32be(bytes, i + 8);
      size = high * 2 ** 32 + u32be(bytes, i + 12);
      header = 16;
    } else if (size === 0) {
      size = end - i;
    }
    if (size < header || i + size > end) throw new ToolError("broken");
    boxes.push({ type, start: i, header, end: i + size });
    i += size;
  }
  return boxes;
}

export const isHeif = isHeifBrand;

type ItemKind = "exif" | "xmp" | "other";

interface MetadataItem {
  kind: ItemKind;
  start: number; // 資料在檔案裡的位置
  length: number;
}

function readUint(bytes: Uint8Array, at: number, size: number): number {
  if (size === 0) return 0;
  if (size === 2) return u16be(bytes, at);
  if (size === 4) return u32be(bytes, at);
  if (size === 8) return u32be(bytes, at) * 2 ** 32 + u32be(bytes, at + 4);
  throw new ToolError("broken");
}

function cString(bytes: Uint8Array, at: number, end: number): [string, number] {
  let i = at;
  while (i < end && bytes[i] !== 0) i++;
  return [new TextDecoder().decode(bytes.subarray(at, i)), i + 1];
}

interface Items {
  metadata: MetadataItem[]; // EXIF、XMP 與其他描述用的 item
  image: { start: number; end: number }[]; // 影像與其他 item 的資料，不能動
}

const metaBox = (bytes: Uint8Array) => topBoxes(bytes).boxes.find((b) => b.type === "meta");
const metaChildren = (bytes: Uint8Array, meta: Box) => readBoxes(bytes, meta.start + meta.header + 4, meta.end);

// 最上層的 box。最後一個 box 之後接著的資料不是 box 時當成附加的資料，不讓整個檔案讀不下去
function topBoxes(bytes: Uint8Array): { boxes: Box[]; trailer?: number } {
  const boxes: Box[] = [];
  let at = 0;
  while (at + 8 <= bytes.length) {
    const short = u32be(bytes, at);
    const wide = short === 1 && at + 16 <= bytes.length;
    const size = short === 0 ? bytes.length - at : wide ? u32be(bytes, at + 8) * 2 ** 32 + u32be(bytes, at + 12) : short;
    const header = wide ? 16 : 8;
    if (size < header || at + size > bytes.length) {
      if (boxes.some((b) => b.type === "meta") && boxes.some((b) => b.type === "mdat")) break;
      throw new ToolError("broken");
    }
    boxes.push({ type: ascii(bytes, at + 4, 4), start: at, header, end: at + size });
    at += size;
  }
  return at < bytes.length ? { boxes, trailer: at } : { boxes };
}

// 依 item 的資料在檔案裡的位置，分成描述用的與影像的
function readItems(bytes: Uint8Array): Items {
  const none: Items = { metadata: [], image: [] };
  const meta = metaBox(bytes);
  if (!meta) return none;
  // meta 是 full box，標頭後面有 4 個位元組的版本與旗標
  const children = metaChildren(bytes, meta);

  const kinds = new Map<number, ItemKind>();
  const iinf = children.find((b) => b.type === "iinf");
  if (iinf) {
    const version = bytes[iinf.start + iinf.header]!;
    const countSize = version === 0 ? 2 : 4;
    const entriesAt = iinf.start + iinf.header + 4 + countSize;
    for (const infe of readBoxes(bytes, entriesAt, iinf.end)) {
      if (infe.type !== "infe") continue;
      const v = bytes[infe.start + infe.header]!;
      let at = infe.start + infe.header + 4;
      const id = v <= 2 ? u16be(bytes, at) : u32be(bytes, at);
      at += (v <= 2 ? 2 : 4) + 2; // 後面 2 個位元組是 item_protection_index
      // 版本 2 起有四個字的類型，mime 再接 content type。更早的版本只有名稱與 content type
      const itemType = v >= 2 ? ascii(bytes, at, 4) : "mime";
      if (v >= 2) at += 4;
      const [name, afterName] = cString(bytes, at, infe.end);
      const contentType = itemType === "mime" ? cString(bytes, afterName, infe.end)[0] : "";
      if (itemType === "Exif" || (v < 2 && name === "Exif")) kinds.set(id, "exif");
      else if (contentType.startsWith("application/rdf+xml")) kinds.set(id, "xmp");
      // 其他用 content type 或網址描述的內容，跟顯示影像無關
      else if (itemType === "uri " || (itemType === "mime" && contentType && !contentType.startsWith("image/"))) kinds.set(id, "other");
    }
  }

  const iloc = children.find((b) => b.type === "iloc");
  const idat = children.find((b) => b.type === "idat");
  if (!iloc) {
    if (kinds.size) throw new ToolError("broken");
    return none;
  }
  const version = bytes[iloc.start + iloc.header]!;
  let at = iloc.start + iloc.header + 4;
  const sizes = u16be(bytes, at);
  at += 2;
  const offsetSize = (sizes >> 12) & 0xf;
  const lengthSize = (sizes >> 8) & 0xf;
  const baseOffsetSize = (sizes >> 4) & 0xf;
  const indexSize = version >= 1 ? sizes & 0xf : 0;
  const count = version < 2 ? u16be(bytes, at) : u32be(bytes, at);
  at += version < 2 ? 2 : 4;

  const items: Items = { metadata: [], image: [] };
  for (let n = 0; n < count; n++) {
    if (at >= iloc.end) throw new ToolError("broken");
    const id = version < 2 ? u16be(bytes, at) : u32be(bytes, at);
    at += version < 2 ? 2 : 4;
    let method = 0;
    if (version >= 1) {
      method = u16be(bytes, at) & 0xf;
      at += 2;
    }
    at += 2; // data_reference_index
    const base = readUint(bytes, at, baseOffsetSize);
    at += baseOffsetSize;
    const extents = u16be(bytes, at);
    at += 2;
    for (let e = 0; e < extents; e++) {
      at += indexSize;
      const offset = readUint(bytes, at, offsetSize);
      at += offsetSize;
      const length = readUint(bytes, at, lengthSize);
      at += lengthSize;
      const kind = kinds.get(id);
      // construction_method 0 是檔案裡的位移，1 是 idat 裡的位移
      let start: number;
      if (method === 0) start = base + offset;
      else if (method === 1 && idat) start = idat.start + idat.header + base + offset;
      else if (!kind) continue; // 由其他 item 組成的影像
      else throw new ToolError("unsupported");
      if (start + length > bytes.length) throw new ToolError("broken");
      if (kind) items.metadata.push({ kind, start, length });
      else items.image.push({ start, end: start + length });
    }
  }
  return items;
}

// EXIF item 的資料：4 個位元組的位移再接 TIFF（中間常有 Exif\0\0），有些程式省略位移
function tiffOf(bytes: Uint8Array, item: MetadataItem): Uint8Array {
  const end = item.start + item.length;
  return bytes.subarray(item.start + tiffStart(bytes, item.start, end), end);
}

// 空白的 TIFF：大端序標頭、IFD0 沒有任何項目、沒有下一個 IFD
const EMPTY_TIFF = [0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
const EMPTY_XMP_TEXT = '<x:xmpmeta xmlns:x="adobe:ns:meta/"/>';
const EMPTY_XMP = new TextEncoder().encode(EMPTY_XMP_TEXT);

// 顯示影像用得到的 box。moov 是影像序列（動態的 HEIC、AVIF），裡面的描述照影片的做法清
const KEPT_TOP = new Set(["ftyp", "styp", "meta", "mdat", "moov", "moof", "mfra", "sidx"]);
const KEPT_META = new Set(["hdlr", "pitm", "iinf", "iloc", "iprp", "iref", "idat", "dinf", "ipro", "grpl"]);
// 影像的屬性裡描述用的：說明與標籤、建立與修改時間、替代文字、版權
const TEXT_PROPERTIES = new Set(["udes", "crtt", "mdft", "altt", "cprt"]);
// 放著動態照片的影片：三星的 mpvd 與較舊的 sefd
const MOTION = new Set(["mpvd", "sefd"]);

const FREE = [0x66, 0x72, 0x65, 0x65];
const filled = (bytes: Uint8Array, box: Box) => bytes.subarray(box.start + box.header, box.end).some((b) => b !== 0);

// 不在白名單上的 box 與描述用的屬性，內容已經是零的略過
function extraBoxes(bytes: Uint8Array): { box: Box; property?: boolean }[] {
  const out: { box: Box; property?: boolean }[] = [];
  for (const box of topBoxes(bytes).boxes) if (!KEPT_TOP.has(box.type) && filled(bytes, box)) out.push({ box });
  const meta = metaBox(bytes);
  if (!meta) return out;
  for (const box of metaChildren(bytes, meta)) {
    if (!KEPT_META.has(box.type)) {
      if (filled(bytes, box)) out.push({ box });
    } else if (box.type === "iprp") {
      for (const ipco of readBoxes(bytes, box.start + box.header, box.end).filter((b) => b.type === "ipco")) {
        // 影像用順序指到屬性，類型留著、只清內容
        for (const p of readBoxes(bytes, ipco.start + ipco.header, ipco.end)) if (TEXT_PROPERTIES.has(p.type) && filled(bytes, p)) out.push({ box: p, property: true });
      }
    }
  }
  return out;
}

// C2PA 內容憑證放在最上層、類型是 C2PA 的 uuid box，不是 item，iloc 不會指到它。可能帶著
// 創作者的名字與身分聲明
const isC2pa = (bytes: Uint8Array, box: Box) => box.type === "uuid" && isC2paUuid(bytes, box.start + box.header);

export function inspectHeif(bytes: Uint8Array): Finding[] {
  const findings: Finding[] = [];
  try {
    for (const item of readItems(bytes).metadata) {
      const data = bytes.subarray(item.start, item.start + item.length);
      if (item.kind === "exif") {
        findings.push(...exifFindings(parseExif(tiffOf(bytes, item))));
      } else if (item.kind === "other") {
        if (data.some((b) => b !== 0)) findings.push(other("mime", data));
      } else {
        // 清除之後留下的空白 xmpmeta 不算一項資訊
        if (new TextDecoder().decode(data).trim() === EMPTY_XMP_TEXT) continue;
        findings.push({ code: "xmp" });
        if (indexOf(data, "GPSLatitude") >= 0) findings.push({ code: "location" });
        findings.push(...xmpAigc(data));
      }
    }
    for (const { box } of extraBoxes(bytes)) {
      if (isC2pa(bytes, box)) findings.push({ code: "c2pa" });
      else if (MOTION.has(box.type)) findings.push({ code: "trailer" });
      else findings.push(other(box.type.trim(), bytes.subarray(box.start + box.header, box.end)));
    }
    const { boxes, trailer } = topBoxes(bytes);
    if (trailer !== undefined) findings.push({ code: "trailer" });
    for (const moov of boxes.filter((b) => b.type === "moov")) findings.push(...inspectMovie(bytes, moov));
  } catch {
    throw new InspectFailed(findings);
  }
  return findings;
}

export function stripHeif(bytes: Uint8Array): RunResult {
  if (!isHeif(bytes)) throw new ToolError("broken");
  const items = readItems(bytes);
  const { boxes, trailer } = topBoxes(bytes);
  // 最後一個 box 之後的資料直接拿掉，前面的位移不受影響
  const out = bytes.slice(0, trailer);
  // 影像資料放在要清掉的範圍裡時停下來，清了照片就打不開
  const clear = (start: number, end: number) => {
    if (items.image.some((i) => i.start < end && i.end > start)) throw new ToolError("unsupported");
  };
  const removed: RunResult["report"]["removed"] = [];
  for (const item of items.metadata) {
    clear(item.start, item.start + item.length);
    const region = out.subarray(item.start, item.start + item.length);
    if (item.kind === "exif") {
      // 保留 TIFF 之前的位移與 Exif\0\0，從 TIFF 開始換成空白的結構，其餘補零
      const tiffAt = tiffStart(bytes, item.start, item.start + item.length);
      if (tiffAt + EMPTY_TIFF.length > item.length) {
        region.fill(0);
      } else {
        region.fill(0, tiffAt);
        region.set(EMPTY_TIFF, tiffAt);
      }
      removed.push({ code: "exif", bytes: item.length });
    } else if (item.kind === "xmp") {
      // XMP 換成空的 xmpmeta，後面補空白，XML 仍然合法
      region.fill(0x20);
      if (EMPTY_XMP.length <= item.length) region.set(EMPTY_XMP, 0);
      removed.push({ code: "xmp", bytes: item.length });
    } else {
      region.fill(0);
      removed.push({ code: "other", bytes: item.length });
    }
  }
  // 改成同樣長度的 free box、內容清成零，後面的位移都不變
  for (const { box, property } of extraBoxes(bytes)) {
    clear(box.start, box.end);
    if (!property) out.set(FREE, box.start + 4);
    out.fill(0, box.start + box.header, box.end);
    removed.push({ code: isC2pa(bytes, box) ? "c2pa" : MOTION.has(box.type) ? "trailer" : "other", bytes: box.end - box.start });
  }
  if (trailer !== undefined) {
    clear(trailer, bytes.length);
    removed.push({ code: "trailer", bytes: bytes.length - trailer });
  }
  const tally = new Tally();
  for (const moov of boxes.filter((b) => b.type === "moov")) stripMovie(out, moov, tally);
  return { data: out, report: { removed: [...removed, ...tally.items()], kept: [{ code: "heif-image" }] } };
}

export function exifOfHeif(bytes: Uint8Array): Uint8Array | null {
  try {
    const item = readItems(bytes).metadata.find((i) => i.kind === "exif");
    return item ? tiffOf(bytes, item) : null;
  } catch {
    return null;
  }
}
