import { hasVba } from "../../core/ole.ts";
import { type Collector, externalTarget, urlsIn } from "./common.ts";
import { MAX_RESULT, checkField, quoteResult } from "./field.ts";

// RTF：文字檔，控制字（\object、\field）與大括號的群組。只看打開時會連線或執行的幾種：
// 內嵌與連結的物件、欄位、遠端範本與外部圖片。RTF 的寫法很多變，這裡認得的只是一部分，
// 結果一律標成檢查不完整（見 index.ts）

interface Group {
  dest: string; // 這個群組放的是什麼（fldinst、objdata、template 這類）
  text: string;
  quote?: string; // 欄位（\field）裡 QUOTE 的結果，代替存檔時留下的結果接進外層的指令
  object?: { auto: boolean; link: boolean }; // 所在的 \object：打開時更新、連結到別的檔案，裡層的群組共用
}

const DESTINATIONS = new Set(["field", "fldinst", "template", "objdata", "sn", "sv"]);
const REMOTE_PROPS = /^(pibName|fillBlipName|lineFillBlipName)$/;

// 物件資料裡的網址：一般的文字，以及每個字後面多一個 0 的 UTF-16
function dataUrls(data: Uint8Array): string[] {
  let text = "";
  for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
  const wide = [...text.matchAll(/(?:[\x20-\x7e]\0){8,}/g)].map((m) => m[0].replace(/\0/g, ""));
  return [...new Set([text, ...wide].flatMap(urlsIn))].filter((u) => /^(https?|ftp):/i.test(u));
}

const MAX_OBJECT = 32 * 1024 * 1024;

function fromHex(text: string): Uint8Array {
  const hex = text.slice(0, MAX_OBJECT).replace(/[^0-9a-f]/gi, "");
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const WORD = /([a-z]+)(-?\d+)? ?/iy;
const PLAIN = /[^\\{}\r\n]+/y;

export function checkRtf(out: Collector, text: string) {
  const stack: Group[] = [];
  let top: Group = { dest: "", text: "" };
  let prop = ""; // 圖形屬性的名稱（\sn），下一個 \sv 是它的值
  let substitutes = 1; // \uN 後面有幾個給舊版軟體看的替代字（\ucN）
  let skip = 0;

  const close = (g: Group) => {
    if (g.dest === "fldinst") {
      checkField(out, g.text);
      const field = stack.at(-1);
      if (field) field.quote = quoteResult(g.text);
    } else if (g.dest === "template") {
      const target = externalTarget(g.text);
      if (target) out.add({ kind: "connect", code: "remote-template", ...target });
    } else if (g.dest === "sn") prop = g.text.trim();
    else if (g.dest === "sv" && REMOTE_PROPS.test(prop)) {
      const target = externalTarget(g.text);
      if (target) out.add({ kind: "connect", code: "remote-image", ...target });
    } else if (g.dest === "objdata") {
      const { object } = g;
      const data = fromHex(g.text);
      // 連結的物件、打開時就更新的物件裡的網址會連過去。單純內嵌的物件裡的網址多半是內容
      if (object?.auto || object?.link) for (const url of dataUrls(data)) out.add({ kind: "connect", code: "remote-object", url });
      // 物件資料的開頭是 OLE1 的外殼，裡面再包一份 OLE2
      const ole = data.findIndex((b, i) => b === 0xd0 && data[i + 1] === 0xcf && data[i + 2] === 0x11 && data[i + 3] === 0xe0);
      if (ole >= 0 && hasVba(data.subarray(ole))) out.add({ kind: "code", code: "macro", name: "RTF" });
    }
  };

  // 指令與資料常再包一層設定字型的群組，沒有自己用途的群組把文字交給外層
  const passUp = (g: Group) => {
    if (g.dest === "field") top.text += (g.quote ?? g.text).slice(0, MAX_RESULT);
    else if (!g.dest) top.text += g.text;
  };

  const word = (name: string) => {
    if (DESTINATIONS.has(name)) top.dest = name;
    else if (name === "object") {
      top.object = { auto: false, link: false };
      out.add({ kind: "embedded", code: "embedded-object", name: "RTF" });
    } else if (name === "objupdate" || name === "objautlink" || name === "objlink") {
      const { object } = top;
      if (object) object[name === "objupdate" ? "auto" : "link"] = true;
      if (name !== "objlink") out.add({ kind: "code", code: "auto-object" });
    } else if (name === "tab" || name === "par" || name === "line") top.text += " ";
  };

  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "{") {
      stack.push(top);
      top = { dest: "", text: "", object: top.object };
      i++;
    } else if (c === "}") {
      const done = top;
      close(done);
      top = stack.pop() ?? { dest: "", text: "" };
      passUp(done);
      i++;
    } else if (c === "\\") {
      const next = text[i + 1] ?? "";
      WORD.lastIndex = i + 1;
      const m = /[a-z]/i.test(next) ? WORD.exec(text) : null;
      if (m) {
        i = WORD.lastIndex;
        const name = m[1]!.toLowerCase();
        const n = Number(m[2] ?? 0);
        if (name === "bin") i += Math.max(0, n);
        else if (name === "u") {
          top.text += String.fromCharCode(n < 0 ? n + 65536 : n);
          skip = substitutes;
        } else if (name === "uc") substitutes = n;
        else word(name);
      } else if (next === "'") {
        if (skip) skip--;
        else top.text += String.fromCharCode(parseInt(text.slice(i + 2, i + 4), 16) || 0);
        i += 4;
      } else {
        if ("\\{}".includes(next)) top.text += next;
        i += 2;
      }
    } else if (c === "\r" || c === "\n") i++;
    else {
      PLAIN.lastIndex = i;
      const run = PLAIN.exec(text)![0];
      i += run.length;
      top.text += run.slice(skip);
      skip = 0;
    }
  }
  // 沒有寫完的群組照樣看
  while (stack.length) {
    close(top);
    const done = top;
    top = stack.pop()!;
    passUp(done);
  }
}
