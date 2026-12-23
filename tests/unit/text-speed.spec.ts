import { expect, test } from "@playwright/test";
import { findPiiInLineTexts, findPiiInText } from "../../src/tools/redact/pii.ts";
import { htmlToText, parseAddress, parseAuth, parseEmail } from "../../src/tools/email/parse.ts";
import { inspectHtml, stripHtml } from "../../src/tools/strip-metadata/html.ts";
import { assess } from "../../src/tools/email/assess.ts";
import { checkDocument } from "../../src/tools/doc-check/index.ts";
import { factsOf } from "../../src/tools/writing-style/facts.ts";
import { findHabits, fixHabits, replaceTerm } from "../../src/tools/writing-style/index.ts";

// 處理文字花的時間要跟長度成正比。沒有上限的重複，或每找到一處就跟找到的逐一比對，長度變四倍時間會變十六倍，
// 一份二十萬字的檔案就能讓頁面停住幾十秒。這裡用重複的字各量一次：線性的程式都在一百毫秒上下，
// 平方的要好幾秒到幾十秒，上限放得很寬，CI 的機器慢一點也不會誤報

const LENGTH = 100_000;
const LIMIT = 2500;

const REPEAT = [
  ".", "a", "1", "1 ", "-", "@", "a@b.", "a@b.c ", "www.", "www.a ", "0912", "0912 ", "0966***", "12345678 ", "1.1.1.", "AB-123 ",
  "<", "<a ", "<a>", "<script ", "<script>", "<!--", "</p", "&#", "&amp;",
  "<meta ", "<meta \"", "<meta '\"", "<meta name=a ", "<meta content=\"", "</script ", "<script></script ",
  "(", "\"", "\"a", "\"字", "「", "「字", "“字", " ", "\n", " \n", "　", "字 ", "字", ",", "a=", "a=b ",
  "!", "!?", "…", "~", "一", "一年", "其實", "啦", "嘅", "視頻", "😀 ", "哈 ", "XD ", "a.\n",
];

const TARGETS: Record<string, (text: string) => unknown> = {
  "個資比對": findPiiInText,
  "個資比對（一行一行的字框）": (text) =>
    findPiiInLineTexts((text.match(/[^\n]{1,40}/g) ?? []).map((line, i) => ({ text: line, boxes: Array.from(line, (_, k) => ({ x: k * 10, y: i * 12, w: 10, h: 10 })) }))),
  "寫作習慣檢查": (text) => findHabits(`字${text}字`),
  "寫作習慣的修正": (text) => fixHabits(text),
  "換成代稱": (text) => replaceTerm(text, text.trim().slice(0, 1) || "a", "〔人名 A〕", ["〔Email〕"]),
  "改寫前後的事實": factsOf,
  "信件的地址": parseAddress,
  "信件的驗證結果": (text) => parseAuth(`mx; spf=pass ${text}`),
  "HTML 的清除": (text) => stripHtml(new TextEncoder().encode(`<html>${text}`)),
  "HTML 的檢查": (text) => inspectHtml(new TextEncoder().encode(`<html>${text}">`)),
  "寄件人的名稱": (text) => assess(parseEmail(`From: "${text.replace(/["\n]/g, " ")}!" <a@example.com>\n\n`)),
  "HTML 的開啟前檢查": (text) => checkDocument(new TextEncoder().encode(`<a href="${text.replace(/"/g, "'")}!">${text}`), "html"),
  "SVG 的開啟前檢查": (text) => checkDocument(new TextEncoder().encode(`<svg><image href="${text.replace(/"/g, "'")}!"/>${text}</svg>`), "svg"),
  "HTML 內文": htmlToText,
  "整封信": (text) => parseEmail(`From: ${text.replace(/\n/g, " ")}\nContent-Type: text/html\n\n${text}`),
};

for (const [name, run] of Object.entries(TARGETS)) {
  test(`${name}：長的重複文字不會愈跑愈慢`, async () => {
    test.setTimeout(240_000);
    for (const unit of REPEAT) {
      const text = unit.repeat(Math.ceil(LENGTH / unit.length));
      const from = performance.now();
      await run(text);
      expect(performance.now() - from, JSON.stringify(unit)).toBeLessThan(LIMIT);
    }
  });
}
