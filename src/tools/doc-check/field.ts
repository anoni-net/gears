import { type CheckItem, type Collector, externalTarget, urlsIn } from "./common.ts";

// Word 的欄位指令（Word 文件與 RTF 共用）。INCLUDEPICTURE、INCLUDETEXT、LINK、IMPORT 指到外面時，
// 打開或更新欄位就會去抓，DDE、DDEAUTO 可以啟動其他程式
const REMOTE = /^(INCLUDEPICTURE|INCLUDETEXT|LINK|IMPORT)$/i;
const DDE = /^(DDEAUTO|DDE)$/i;

// 引號（直的與彎的）裡的一段，或不含空白的一段
const ARGS = /["\u201c\u201d]([^"\u201c\u201d]*)["\u201c\u201d]?|([^\s"\u201c\u201d]+)/g;

export function fieldArgs(instr: string): { value: string; quoted: boolean }[] {
  return [...instr.matchAll(ARGS)].map((m) => ({ value: m[1] ?? m[2]!, quoted: m[1] !== undefined }));
}

// 指令裡指到外面的位址。反斜線寫成兩個，收成一個之後再判斷，原本就寫成兩個開頭的也看一次
function targets(args: { value: string }[], instr: string): Pick<CheckItem, "url" | "unknown">[] {
  const found = new Map<string, { url: string; unknown?: true }>();
  for (const { value } of args) {
    const target = externalTarget(value.replace(/\\\\/g, "\\")) ?? externalTarget(value);
    if (target) found.set(target.url, target);
  }
  if (!found.size) for (const url of urlsIn(instr)) found.set(url, { url });
  return [...found.values()];
}

export function checkField(out: Collector, instr: string) {
  const args = fieldArgs(instr);
  const head = args.find((a) => a.value.trim())?.value.trim() ?? "";
  // 關鍵字通常在開頭。包在其他指令裡時在沒加引號的地方找，引號裡的是文字
  const keyword = REMOTE.test(head) || DDE.test(head) ? head : args.find((a) => !a.quoted && /^(INCLUDEPICTURE|INCLUDETEXT|DDEAUTO|DDE)$/i.test(a.value))?.value;
  if (keyword && DDE.test(keyword)) out.add({ kind: "code", code: "dde", name: instr.trim().slice(0, 120) });
  else if (keyword) for (const target of targets(args, instr)) out.add({ kind: "connect", code: "remote-field", ...target });
  else if (/^HYPERLINK$/i.test(head)) for (const target of targets(args, instr)) out.add({ kind: "link", code: "hyperlink", ...target });
}
