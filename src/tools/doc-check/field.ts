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

// QUOTE 的結果就是它的引數，其他指令的結果要打開的軟體算
export function quoteResult(instr: string): string | undefined {
  const args = fieldArgs(instr);
  return /^QUOTE$/i.test(args[0]?.value ?? "") ? args.slice(1).filter((a) => a.quoted || !a.value.startsWith("\\")).map((a) => a.value).join(" ") : undefined;
}

// 裡層的結果接進外層時的長度上限。網址不會這麼長，沒有上限的話一層包一層會越接越長
export const MAX_RESULT = 1024;

// dynamic：指令裡有一部分要由另一個欄位算出來，看不到完整的位址
export function checkField(out: Collector, instr: string, dynamic = false) {
  const args = fieldArgs(instr);
  const head = args.find((a) => a.value.trim())?.value.trim() ?? "";
  // 關鍵字通常在開頭。包在其他指令裡時在沒加引號的地方找，引號裡的是文字
  const keyword = REMOTE.test(head) || DDE.test(head) ? head : args.find((a) => !a.quoted && /^(INCLUDEPICTURE|INCLUDETEXT|DDEAUTO|DDE)$/i.test(a.value))?.value;
  if (keyword && DDE.test(keyword)) out.add({ kind: "code", code: "dde", name: instr.trim().slice(0, 120) });
  else if (keyword) {
    const found = targets(args, instr);
    for (const target of found) out.add({ kind: "connect", code: "remote-field", ...target });
    if (!found.length && dynamic) out.add({ kind: "connect", code: "remote-field", name: instr.trim().slice(0, 120) });
  } else if (/^HYPERLINK$/i.test(head)) for (const target of targets(args, instr)) out.add({ kind: "link", code: "hyperlink", ...target });
}

interface Field {
  instr: string;
  result: string; // 存檔時留下的結果
  separated: boolean; // 過了 separate，後面是結果
  dynamic: boolean;
}

// 欄位可以一層包一層（{ IF … { INCLUDEPICTURE … } }），每一層各自判斷。裡層的結果是外層指令的一部分，
// 網址可以這樣拼出來
export class FieldStack {
  private readonly stack: Field[] = [];
  constructor(private readonly out: Collector) {}

  begin() {
    this.stack.push({ instr: "", result: "", separated: false, dynamic: false });
  }
  separate() {
    const top = this.stack.at(-1);
    if (top) top.separated = true;
  }
  // 指令沒有放在欄位裡（少了 begin）時照樣看
  instruction(text: string) {
    if (!this.stack.length) this.begin();
    this.stack.at(-1)!.instr += text;
  }
  text(text: string) {
    const top = this.stack.at(-1);
    if (top?.separated) top.result += text;
    else if (top) top.instr += text;
  }
  end() {
    const field = this.stack.pop();
    if (!field) return;
    checkField(this.out, field.instr, field.dynamic);
    const parent = this.stack.at(-1);
    if (!parent) return;
    const quoted = quoteResult(field.instr);
    this.text((quoted ?? field.result).slice(0, MAX_RESULT));
    if (!parent.separated && (quoted === undefined || field.dynamic)) parent.dynamic = true;
  }
  finish() {
    while (this.stack.length) this.end();
  }
}
