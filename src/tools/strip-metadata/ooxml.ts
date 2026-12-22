import { CONTENT_TYPES, contentTypes, macroParts } from "../../core/ooxml-macro.ts";
import { type Finding, type RunResult, ToolError } from "../../core/tool.ts";
import { type XmlElement, type XmlName, type XmlRules, rewriteXml, walkXml } from "../../core/xml.ts";
import {
  type Inner,
  NEUTRAL_AUTHOR,
  NEUTRAL_TIME,
  type Part,
  authorPrefix,
  Tally,
  basename,
  inspectInner,
  isLocalPath,
  partText,
  readParts,
  setText,
  stripInner,
  writeParts,
} from "./package.ts";
import { other } from "./preview.ts";
import { bodyPiiFindings, isOoxmlBody, ooxmlText } from "./body-pii.ts";

// Office 文件（docx、xlsx、pptx，Office Open XML）。zip 裡是一組 XML，部件之間用
// .rels 檔裡的關聯互相指向，[Content_Types].xml 列出每個部件的類型。
//
// 會透露身分的地方：
// - docProps/core.xml、app.xml：作者、最後修改者、公司、主管、建立與修改時間、編輯時數、軟體版本
// - docProps/custom.xml、customXml/：自訂屬性，SharePoint 與企業的文件管理系統常寫在這裡
// - docProps/thumbnail.*：第一頁的預覽圖，可能是修改之前的樣子
// - 註解、追蹤修訂的作者與時間，people.xml、persons 裡的帳號
// - Word 的 rsid（每次編輯工作階段一個識別碼）與文件識別碼，可以用來比對同一台電腦產生的文件
// - 範本、合併列印來源與外部連結的路徑，常帶著電腦上的使用者名稱
// - 印表機設定（印表機的名稱）、Excel 記下的存檔路徑、敏感度標籤（組織的 ID）、數位簽章
// - 內嵌的圖片自己的中繼資料
//
// 這些拿掉或改寫，內文、格式與圖片的影像不動。註解與追蹤修訂是內容，保留下來，只把作者
// 改成中性的名字，檢查時另外提醒讀者。

const NS = {
  w: ["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"],
  w14: ["http://schemas.microsoft.com/office/word/2010/wordml"],
  w15: ["http://schemas.microsoft.com/office/word/2012/wordml"],
  x: ["http://schemas.openxmlformats.org/spreadsheetml/2006/main", "http://purl.oclc.org/ooxml/spreadsheetml/main"],
  x15ac: ["http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac"],
  xr: ["http://schemas.microsoft.com/office/spreadsheetml/2014/revision"],
  tc: ["http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"],
  p: ["http://schemas.openxmlformats.org/presentationml/2006/main", "http://purl.oclc.org/ooxml/presentationml/main"],
  p15: ["http://schemas.microsoft.com/office/powerpoint/2012/main"],
  p188: ["http://schemas.microsoft.com/office/powerpoint/2018/8/main"],
  r: ["http://schemas.openxmlformats.org/officeDocument/2006/relationships", "http://purl.oclc.org/ooxml/officeDocument/relationships"],
  rel: ["http://schemas.openxmlformats.org/package/2006/relationships"],
  ct: ["http://schemas.openxmlformats.org/package/2006/content-types"],
  cp: ["http://schemas.openxmlformats.org/package/2006/metadata/core-properties"],
  dc: ["http://purl.org/dc/elements/1.1/"],
  dcterms: ["http://purl.org/dc/terms/"],
};

const is = (n: XmlName, ns: keyof typeof NS, local?: string) =>
  n.ns !== null && NS[ns].includes(n.ns) && (local === undefined || n.local === local);

// 整個拿掉的部件
const REMOVED_PARTS = [
  /^docProps\/custom\.xml$/,
  /^docProps\/thumbnail\.[^/]+$/,
  /^customXml\//,
  /^_xmlsignatures\//,
  /^\[trash\]\//,
  /^(word|xl|ppt)\/printerSettings\//,
  /^word\/people\.xml$/,
  /^docMetadata\//,
];

// 讀者選擇刪除註解時，一併拿掉的部件：Word 的註解與討論串、Excel 的註解與討論串、
// PowerPoint 的註解與註解作者
const COMMENT_PARTS = [
  /^word\/comments(Extended|Ids|Extensible)?\.xml$/,
  /^xl\/comments[^/]*\.xml$/,
  /^xl\/comments\/[^/]+$/,
  /^xl\/threadedComments\//,
  /^xl\/persons\//,
  /^ppt\/comments\//,
  /^ppt\/commentAuthors\.xml$/,
  /^ppt\/authors\.xml$/,
];

// Excel 註解的方塊畫在 VML 裡，裡面是 ObjectType="Note"
const isCommentVml = (part: Part) => /\.vml$/i.test(part.name) && new TextDecoder().decode(part.data).includes('ObjectType="Note"');

// 指向註解的元素，關聯拿掉之後整個拿掉，留著會是缺少必填屬性的元素
const COMMENT_POINTERS = new Set(["legacyDrawing", "commentRel"]);

// 接受修訂：刪除的內容與格式修訂前的舊值整個拿掉，插入的內容拿掉標籤、留下文字
const REVISION_DROP = new Set([
  "del",
  "moveFrom",
  "moveFromRangeStart",
  "moveFromRangeEnd",
  "moveToRangeStart",
  "moveToRangeEnd",
  "rPrChange",
  "pPrChange",
  "sectPrChange",
  "tblPrChange",
  "tblPrExChange",
  "trPrChange",
  "tcPrChange",
  "tblGridChange",
  "numberingChange",
  "cellIns",
  "cellDel",
  "customXmlDelRangeStart",
  "customXmlDelRangeEnd",
  "customXmlInsRangeStart",
  "customXmlInsRangeEnd",
]);
const REVISION_UNWRAP = new Set(["ins", "moveTo"]);

// 部件的用途。Office 靠關聯的類型與 [Content_Types].xml 找部件，檔名只是慣例：.NET 的程式庫把核心屬性寫在
// package/services/metadata/core-properties/<亂數>.psmdcp，只照 docProps/core.xml 找的話，作者會留在檔案裡
type Role = "core" | "app" | "custom" | "thumbnail" | "signature" | "printer" | "people" | "comments";

// 關聯類型的最後一段。物件的外觀圖（ole 的 image）不在這裡
const REL_ROLE: Record<string, Role> = {
  "core-properties": "core",
  "extended-properties": "app",
  "custom-properties": "custom",
  customXml: "custom",
  classificationlabels: "custom",
  thumbnail: "thumbnail",
  origin: "signature",
  signature: "signature",
  certificate: "signature",
  printerSettings: "printer",
  people: "people",
  comments: "comments",
  commentsExtended: "comments",
  commentsIds: "comments",
  commentsExtensible: "comments",
  threadedComment: "comments",
  person: "comments",
  commentAuthors: "comments",
  authors: "comments",
};
const TYPE_ROLE: [RegExp, Role][] = [
  [/core-properties\+xml$/i, "core"],
  [/extended-properties\+xml$/i, "app"],
  [/custom-properties\+xml$/i, "custom"],
];

const nameRole = (name: string): Role | undefined => {
  if (name === "docProps/core.xml") return "core";
  if (name === "docProps/app.xml") return "app";
  if (/^docProps\/thumbnail/.test(name)) return "thumbnail";
  if (/^_xmlsignatures\//.test(name)) return "signature";
  if (/printerSettings/.test(name) && isRemoved(name)) return "printer";
  if (/^word\/people\.xml$/.test(name)) return "people";
  if (isRemoved(name)) return "custom";
  return COMMENT_PARTS.some((re) => re.test(name)) ? "comments" : undefined;
};

interface PartInfo {
  role(name: string): Role | undefined;
  isXml(name: string): boolean; // 副檔名不是 .xml，類型是 XML 的也算
}

function partInfo(parts: Part[]): PartInfo {
  const names = new Map(parts.map((p) => [p.name.toLowerCase(), p.name]));
  const types = parts.find((p) => p.name.toLowerCase() === CONTENT_TYPES.toLowerCase());
  const typeOf = contentTypes(types ? partText(types) : "");
  const roles = new Map<string, Role>();
  for (const part of parts) {
    const source = relsSource(part.name);
    if (source !== null) {
      walkXml(partText(part), (el, text) => {
        if (text !== null || !is(el, "rel", "Relationship")) return;
        const get = (name: string) => el.attrs.find((a) => a.name === name)?.value ?? "";
        const role = REL_ROLE[get("Type").split("/").at(-1) ?? ""];
        if (!role || get("TargetMode") === "External") return;
        const target = names.get(resolveTarget(source, get("Target")).toLowerCase());
        if (target) roles.set(target, role);
      });
    }
    const byType = TYPE_ROLE.find(([re]) => re.test(typeOf(part.name)))?.[1];
    if (byType) roles.set(part.name, byType);
  }
  return {
    role: (name) => roles.get(name) ?? nameRole(name),
    isXml: (name) => isXml(name) || /[+/]xml$/i.test(typeOf(name).split(";")[0]!.trim()),
  };
}

const REMOVED_ROLES = new Set<Role | undefined>(["custom", "thumbnail", "signature", "printer", "people"]);
const SEGMENT: Partial<Record<Role, "doc-thumbnail" | "doc-signature" | "doc-printer" | "doc-authors">> = {
  thumbnail: "doc-thumbnail",
  signature: "doc-signature",
  printer: "doc-printer",
  people: "doc-authors",
};

const CORE_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>';
const APP_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"/>';

// .rels 檔屬於哪個部件：word/_rels/document.xml.rels 屬於 word/document.xml，_rels/.rels 屬於整個檔案
function relsSource(name: string): string | null {
  const m = /^(.*?)_rels\/([^/]*)\.rels$/.exec(name);
  return m ? m[1]! + m[2]! : null;
}

function resolveTarget(source: string, target: string): string {
  const path = target.startsWith("/") ? target.slice(1) : source.slice(0, source.lastIndexOf("/") + 1) + target;
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "..") out.pop();
    else if (seg !== "." && seg !== "") out.push(seg);
  }
  let resolved = out.join("/");
  try {
    resolved = decodeURIComponent(resolved);
  } catch {
    // 照原樣
  }
  return resolved;
}

const isXml = (name: string) => /\.(xml|rels)$/i.test(name);
const isRemoved = (name: string) => REMOVED_PARTS.some((re) => re.test(name));

// 印表機設定是 Windows 的 DEVMODE 結構，開頭是 32 個 UTF-16 字元的印表機名稱
function printerName(data: Uint8Array): string | undefined {
  if (data.length < 64) return undefined;
  const name = new TextDecoder("utf-16le").decode(data.subarray(0, 64)).replace(/\0.*$/s, "").trim();
  // 不是 DEVMODE 的話讀出來是亂碼，不顯示
  return /^[\p{L}\p{N}][\p{L}\p{N} _\-.,()#@\\/]+$/u.test(name) ? name : undefined;
}

// XML 裡的文字與屬性值，給「其他欄位」顯示內容用
function xmlValues(text: string): string {
  const values: string[] = [];
  walkXml(text, (el, value) => {
    if (value !== null) values.push(value);
    else for (const a of el.attrs) if (!a.name.startsWith("xmlns") && a.local !== "fmtid" && a.local !== "pid") values.push(`${a.local}=${a.value}`);
  });
  return values.join(" ");
}

// 各部件的改寫規則。authors 是 Excel 註解的作者，舊版的 Excel 會把作者名字寫進註解內文的開頭
interface Choices {
  removeComments: boolean;
  acceptRevisions: boolean;
  deletedRows: Set<number>; // 刪除的表格列（w:trPr 裡有 w:del），接受修訂時整列拿掉
}

// 刪除的表格列：先掃描一次，記下那些 w:tr 的位置
function deletedRows(text: string): Set<number> {
  const rows = new Set<number>();
  walkXml(text, (el, value) => {
    if (value !== null || !is(el, "w", "del")) return;
    const parents = el.parents as XmlElement[];
    if (parents.at(-1) && is(parents.at(-1)!, "w", "trPr") && parents.at(-2) && is(parents.at(-2)!, "w", "tr")) rows.add(parents.at(-2)!.index);
  });
  return rows;
}

function rules(tally: Tally, removedIds: Set<string>, authors: Set<string>, choices: Choices): XmlRules {
  const drop = (el: XmlElement) => {
    if (choices.removeComments) {
      if (is(el, "w", "commentRangeStart") || is(el, "w", "commentRangeEnd") || is(el, "w", "commentReference")) {
        tally.add("doc-comments-removed");
        return true;
      }
      if (COMMENT_POINTERS.has(el.local) && el.attrs.some((a) => is(a, "r") && removedIds.has(a.value))) return true;
    }
    if (choices.acceptRevisions && is(el, "w")) {
      if (REVISION_DROP.has(el.local) || (el.local === "tr" && choices.deletedRows.has(el.index))) {
        tally.add("doc-revisions-accepted");
        return true;
      }
    }
    if (is(el, "w", "rsids") || is(el, "w", "rsid") || is(el, "w14", "docId") || is(el, "w15", "docId") || is(el, "xr", "revisionPtr")) {
      tally.add("doc-ids");
      return true;
    }
    if (is(el, "w", "attachedTemplate") || is(el, "w", "mailMerge")) {
      tally.add("doc-template");
      return true;
    }
    if (is(el, "w", "docVars")) {
      tally.add("doc-custom");
      return true;
    }
    if (is(el, "x15ac", "absPath")) {
      tally.add("doc-paths");
      return true;
    }
    if (is(el, "w15", "presenceInfo") || is(el, "p15", "presenceInfo")) {
      tally.add("doc-authors");
      return true;
    }
    return false;
  };

  const set = (value: string, next: string) => {
    if (value !== next) tally.add("doc-authors");
    return next;
  };
  const author = (value: string) => set(value, NEUTRAL_AUTHOR);
  const remove = () => {
    tally.add("doc-authors");
    return null;
  };

  return {
    keepComments: true,
    dropElement: drop,
    unwrapElement(el) {
      if (!choices.acceptRevisions || !is(el, "w") || !REVISION_UNWRAP.has(el.local)) return false;
      tally.add("doc-revisions-accepted");
      return true;
    },
    attr(a, el) {
      // 被拿掉的部件，指向它的 r:id 一併拿掉
      if (is(a, "r") && removedIds.has(a.value)) return null;
      if (is(a, "w") && a.local.startsWith("rsid")) {
        tally.add("doc-ids");
        return null;
      }
      if (a.local === "dateUtc") return remove();
      if (is(a, "w", "author") || is(a, "w15", "author")) return author(a.value);
      if (is(a, "w", "date") || is(a, "w", "initials")) return remove();
      if (a.ns !== null) return undefined;
      // 以下是沒有前綴的屬性，看它所屬的元素
      // 共用活頁簿的使用者、修訂紀錄與樞紐分析表最後重新整理的人
      if (is(el, "x") && (a.local === "userName" || a.local === "refreshedBy" || (el.local === "userInfo" && a.local === "name")))
        return author(a.value);
      if (is(el, "x") && a.local === "dateTime") return set(a.value, NEUTRAL_TIME);
      if (is(el, "x", "pivotCacheDefinition") && a.local.startsWith("refreshedDate")) return remove();
      if (is(el, "x") && (a.local === "odcFile" || a.local === "sourceFile") && isLocalPath(a.value)) {
        tally.add("doc-paths");
        return basename(a.value);
      }
      if (is(el, "tc", "threadedComment") && a.local === "dT") return remove();
      if (is(el, "tc", "person")) {
        if (a.local === "displayName" || a.local === "userId") return author(a.value);
        if (a.local === "providerId") return set(a.value, "None");
      }
      if (is(el, "p", "cmAuthor") || is(el, "p188", "author")) {
        if (a.local === "name" || a.local === "userId") return author(a.value);
        if (a.local === "initials") return set(a.value, "A");
        if (a.local === "providerId") return set(a.value, "None");
      }
      if (is(el, "p", "cm") && a.local === "dt") return remove();
      if (is(el, "p188") && a.local === "created") return set(a.value, NEUTRAL_TIME);
      return undefined;
    },
    text(text, el) {
      if (is(el, "x", "author") && el.parents.at(-1)?.local === "authors") return author(text);
      if (is(el, "x", "t")) return authorPrefix(text, authors, () => tally.add("doc-authors"));
      return undefined;
    },
  };
}

function excelAuthors(parts: Part[], info: PartInfo): Set<string> {
  const authors = new Set<string>();
  for (const part of parts) {
    if (info.role(part.name) !== "comments" || !info.isXml(part.name)) continue;
    walkXml(partText(part), (el, text) => {
      if (text && is(el, "x", "author")) authors.add(text);
    });
  }
  return authors;
}

// 圖片與內嵌的文件，交給對應格式的處理程式
const isMediaPart = (part: Part, info: PartInfo) => !info.isXml(part.name) && info.role(part.name) !== "core";

export async function stripOoxml(bytes: Uint8Array, inner: Inner): Promise<RunResult> {
  const all = await readParts(bytes, true);
  // 有巨集的不處理，只清外殼、巨集原樣留著不妥。格式判斷時已經分出來，這裡再確認一次
  const byName = new Map(all.map((p) => [p.name, p]));
  if (macroParts([...byName.keys()], (n) => partText(byName.get(n)!)).length) throw new ToolError("unsupported");
  const tally = new Tally();
  const removed = new Set<string>();
  const info = partInfo(all);
  const { removeComments = false, acceptRevisions = false } = inner.options;
  for (const part of all) {
    const role = info.role(part.name);
    // 簽章自己的關聯檔（_xmlsignatures/_rels/）跟著一起拿掉
    if (REMOVED_ROLES.has(role) || isRemoved(part.name)) {
      removed.add(part.name);
      tally.add((role && SEGMENT[role]) ?? "doc-custom");
    } else if (removeComments && (role === "comments" || isCommentVml(part))) {
      removed.add(part.name);
      tally.add("doc-comments-removed");
    }
  }
  // 拿掉的部件自己的關聯檔也拿掉
  for (const part of all) {
    const source = relsSource(part.name);
    if (source && removed.has(source)) removed.add(part.name);
  }
  const removedLower = new Set([...removed].map((n) => n.toLowerCase()));
  const parts = all.filter((p) => !removed.has(p.name));

  // 關聯：指向拿掉的部件的拿掉，外部連結的路徑只留檔名，範本與合併列印來源整個拿掉
  const removedIds = new Map<string, Set<string>>();
  for (const part of parts) {
    const source = relsSource(part.name);
    if (source === null) continue;
    const ids = new Set<string>();
    const result = rewriteXml(partText(part), {
      keepComments: true,
      dropElement(el) {
        if (!is(el, "rel", "Relationship")) return false;
        const get = (name: string) => el.attrs.find((a) => a.name === name)?.value ?? "";
        const external = get("TargetMode") === "External";
        const type = get("Type");
        const gone =
          (external && /\/(attachedTemplate|mailMergeSource|mailMergeHeaderSource|recipientData)$/.test(type)) ||
          (!external && removedLower.has(resolveTarget(source, get("Target")).toLowerCase()));
        if (gone) {
          ids.add(get("Id"));
          if (external) tally.add("doc-template");
        }
        return gone;
      },
      attr(a, el) {
        if (a.name !== "Target" || el.attrs.find((x) => x.name === "TargetMode")?.value !== "External") return undefined;
        if (!isLocalPath(a.value)) return undefined;
        tally.add("doc-paths");
        return basename(a.value);
      },
    });
    setText(part, result.text);
    if (ids.size) removedIds.set(source, ids);
  }

  // [Content_Types].xml 裡拿掉的部件
  const types = parts.find((p) => p.name === "[Content_Types].xml");
  if (types) {
    setText(
      types,
      rewriteXml(partText(types), {
        keepComments: true,
        dropElement: (el) =>
          is(el, "ct", "Override") && removedLower.has(resolveTarget("", el.attrs.find((a) => a.name === "PartName")?.value ?? "").toLowerCase()),
      }).text,
    );
  }

  const authors = excelAuthors(parts, info);
  for (const part of parts) {
    if (info.role(part.name) === "core") {
      setText(part, CORE_XML);
      tally.add("doc-properties");
    } else if (info.role(part.name) === "app") {
      setText(part, APP_XML);
      tally.add("doc-properties");
    } else if (info.isXml(part.name) && relsSource(part.name) === null && part.name !== "[Content_Types].xml") {
      const text = partText(part);
      const choices = { removeComments, acceptRevisions, deletedRows: acceptRevisions ? deletedRows(text) : new Set<number>() };
      setText(part, rewriteXml(text, rules(tally, removedIds.get(part.name) ?? new Set(), authors, choices)).text);
    }
  }

  const images = await stripInner(parts, inner, (p) => !isMediaPart(p, info));
  if (images) tally.add("doc-images");

  return {
    data: await writeParts(parts),
    report: { removed: tally.items(), kept: [{ code: "doc-content" }] },
  };
}

export async function inspectOoxml(bytes: Uint8Array, inner: Inner): Promise<Finding[]> {
  const parts = await readParts(bytes);
  const findings: Finding[] = [];
  const names = new Set<string>();
  let comments = 0;
  let revisions = 0;
  const attachments: string[] = [];
  const info = partInfo(parts);

  for (const part of parts) {
    const { name } = part;
    const role = info.role(name);
    const rels = relsSource(name) !== null;
    if (role === "thumbnail") findings.push({ code: "thumbnail" });
    else if (role === "signature" && info.isXml(name) && !rels) findings.push({ code: "signature" });
    else if (role === "printer" && !info.isXml(name)) findings.push({ code: "printer", value: printerName(part.data) });
    else if (role === "custom" && info.isXml(name) && !rels && !/^customXml\/itemProps/.test(name))
      // 自訂屬性與敏感度標籤（裡面有組織的 ID）：只顯示文字與屬性值，不顯示 XML 標籤
      findings.push(other(name.split("/").at(-1)!, xmlValues(partText(part))));
    else if (/\/embeddings\//.test(name)) {
      // 內嵌的 Office 文件一起檢查，其他內嵌物件（OLE）沒有辦法檢查，列出來提醒讀者
      const inside = await inner.inspect(part.data);
      if (inside) findings.push(...inside);
      else attachments.push(name.split("/").at(-1)!);
    }
  }

  for (const part of parts) {
    const role = info.role(part.name);
    if (!info.isXml(part.name) && role !== "core") continue;
    const source = relsSource(part.name);
    walkXml(partText(part), (el, text) => {
      if (text !== null) {
        if (role === "core") {
          if (is(el, "dc", "creator") || is(el, "cp", "lastModifiedBy")) names.add(text);
          else if (is(el, "dcterms", "created") || is(el, "dcterms", "modified") || is(el, "cp", "lastPrinted"))
            findings.push({ code: "datetime", value: text });
          else if (is(el, "dc", "title") || is(el, "dc", "subject") || is(el, "dc", "description") || is(el, "cp", "keywords"))
            findings.push({ code: "text", value: text.slice(0, 80) });
        } else if (role === "app") {
          if (el.local === "Application") findings.push({ code: "software", value: text });
          else if (el.local === "Company" || el.local === "Manager") names.add(text);
          else if (el.local === "TotalTime" && text !== "0") findings.push(other("TotalTime", text));
        } else if (is(el, "x", "author")) names.add(text);
        return;
      }
      if (source !== null) {
        if (is(el, "rel", "Relationship")) {
          const target = el.attrs.find((a) => a.name === "Target")?.value ?? "";
          if (el.attrs.some((a) => a.name === "TargetMode" && a.value === "External") && isLocalPath(target))
            findings.push({ code: "path", value: target.slice(0, 120) });
        }
        return;
      }
      if (is(el, "w", "comment") || is(el, "p", "cm") || is(el, "p188", "cm") || is(el, "x", "comment")) comments++;
      if (is(el, "w", "ins") || is(el, "w", "del") || is(el, "w", "moveFrom") || is(el, "w", "moveTo")) revisions++;
      if (is(el, "w", "rsidRoot") || is(el, "w14", "docId") || is(el, "w15", "docId") || is(el, "xr", "revisionPtr"))
        findings.push(other(el.local, el.attrs.filter((a) => a.ns !== "http://www.w3.org/2000/xmlns/").map((a) => a.value).join(" ")));
      if (is(el, "x15ac", "absPath")) {
        const url = el.attrs.find((a) => a.local === "url")?.value;
        if (url) findings.push({ code: "path", value: url });
      }
      for (const a of el.attrs) {
        if (is(a, "w", "author") || is(a, "w15", "author")) names.add(a.value);
        else if ((is(el, "p", "cmAuthor") || is(el, "p188", "author")) && a.local === "name") names.add(a.value);
        else if (is(el, "tc", "person") && a.local === "displayName") names.add(a.value);
        else if (is(el, "x", "fileSharing") && a.local === "userName") names.add(a.value);
      }
    });
  }

  names.delete(NEUTRAL_AUTHOR);
  if (names.size) findings.unshift({ code: "owner", value: [...names].slice(0, 5).join("、") });
  findings.push(...(await inspectInner(parts, inner, (p) => !isMediaPart(p, info) || /\/embeddings\//.test(p.name))));
  findings.push(...bodyPiiFindings(parts.filter((p) => isOoxmlBody(p.name)).map((p) => ooxmlText(partText(p))).join("\n")));
  if (comments) findings.push({ code: "doc-comments" });
  if (revisions) findings.push({ code: "revisions" });
  if (attachments.length) findings.push({ code: "attachments", value: attachments.slice(0, 5).join("、") });
  return findings;
}
