import type { Format } from "./bytes.ts";
import { decodeUtf8, walkXml } from "./xml.ts";
import { entryData, readZip } from "./zip.ts";

// Office（OOXML）的巨集放在哪些部件。Office 靠 [Content_Types].xml 的類型與關聯找部件，檔名可以是任何
// 名字，所以三種都看：類型、關聯的種類，以及慣用的檔名。判斷格式（docx 還是 docm）、清除中繼資料與
// 文件開啟前檢查用同一份依據。

// vbaProject 是 VBA，macrosheet 與 intlMacrosheet 是 Excel 4.0 的巨集表
const MACRO_TYPE = /vbaproject|vbadata|macrosheet/i;
const MACRO_REL = /^(vbaProject|wordVbaData|xlMacrosheet|xlIntlMacrosheet)$/i;
const MACRO_NAME = /(^|\/)(vbaProject\.bin|vbaData\.xml)$/i;

export const CONTENT_TYPES = "[Content_Types].xml";

// 部件的類型：Override 指定單一部件，Default 依副檔名。名稱不分大小寫
export function contentTypes(xml: string): (name: string) => string {
  const overrides = new Map<string, string>();
  const defaults = new Map<string, string>();
  walkXml(xml, (el, text) => {
    if (text !== null) return;
    const get = (n: string) => el.attrs.find((a) => a.local === n)?.value ?? "";
    if (el.local === "Override") overrides.set(get("PartName").replace(/^\//, "").toLowerCase(), get("ContentType"));
    else if (el.local === "Default") defaults.set(get("Extension").toLowerCase(), get("ContentType"));
  });
  return (name) => {
    const key = name.toLowerCase();
    return overrides.get(key) ?? defaults.get(key.split(".").at(-1)!) ?? "";
  };
}

// 關聯指到的部件，路徑從放著關聯的那個部件的資料夾算起
function targetName(rels: string, target: string): string {
  const parts = target.startsWith("/") ? [] : rels.replace(/_rels\/[^/]*$/i, "").split("/").filter(Boolean);
  for (const p of target.split("/")) {
    if (p === "..") parts.pop();
    else if (p && p !== ".") parts.push(p);
  }
  return parts.join("/");
}

// names 是壓縮檔裡全部的檔名，text 取出某個部件的內容，沒有讀的回傳 undefined
export function macroParts(names: string[], text: (name: string) => string | undefined): string[] {
  const types = names.find((n) => n.toLowerCase() === CONTENT_TYPES.toLowerCase());
  const typeOf = contentTypes((types && text(types)) ?? "");
  const found = new Set(names.filter((n) => MACRO_NAME.test(n) || MACRO_TYPE.test(typeOf(n))));
  for (const rels of names) {
    if (!/\.rels$/i.test(rels)) continue;
    walkXml(text(rels) ?? "", (el, value) => {
      if (value !== null || el.local !== "Relationship") return;
      const get = (n: string) => el.attrs.find((a) => a.local === n)?.value ?? "";
      if (!MACRO_REL.test(get("Type").split("/").at(-1) ?? "")) return;
      const target = targetName(rels, get("Target"));
      found.add(names.find((n) => n.toLowerCase() === target.toLowerCase()) ?? target);
    });
  }
  return [...found];
}

const MAX_READ = 32 * 1024 * 1024;
const WITH_MACRO: Partial<Record<Format, Format>> = { docx: "docm", xlsx: "xlsm", pptx: "pptm" };

// sniff 只看得到檔名，這裡再讀類型與主要文件的關聯，有巨集的改判成 docm、xlsm、pptm。
// 讀不出來時維持原本的判斷，之後的檢查會標成結構有問題
export async function refineOoxml(bytes: Uint8Array, format: Format): Promise<Format> {
  const macro = WITH_MACRO[format];
  if (!macro) return format;
  try {
    const { entries } = readZip(bytes);
    const wanted = entries.filter((e) => e.name.toLowerCase() === CONTENT_TYPES.toLowerCase() || /^[^/]+\/_rels\/[^/]+\.rels$/i.test(e.name));
    // 正常的文件加起來不到 1 MB，遠超過的不讀，清除時會再確認一次
    if (wanted.reduce((n, e) => n + e.size, 0) > MAX_READ) return format;
    const texts = new Map<string, string>();
    for (const e of wanted) texts.set(e.name, decodeUtf8(await entryData(bytes, e)));
    return macroParts(entries.map((e) => e.name), (n) => texts.get(n)).length ? macro : format;
  } catch {
    return format;
  }
}
