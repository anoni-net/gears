import { expect, test } from "@playwright/test";
import { assess } from "../../src/tools/email/assess.ts";
import { decodeWords, htmlToText, looksLikeEmail, parseAddress, parseAuth, parseEmail } from "../../src/tools/email/parse.ts";
import { LEGIT_EML, PDF_BYTES, PHISH_EML } from "../helpers/emails.ts";

const enc = new TextEncoder();

test("標頭的編碼字、地址與 mbox 的開頭", () => {
  expect(decodeWords("=?UTF-8?B?5Y+w5YyX?= =?UTF-8?Q?_=E5=B8=82?=")).toBe("台北 市");
  expect(decodeWords("=?big5?B?pXjGVw==?=")).toBe("台灣");
  expect(parseAddress('"Doe, Jane" <Jane@Example.ORG>')).toEqual({ name: "Doe, Jane", address: "Jane@Example.ORG", domain: "example.org" });
  expect(parseAddress("plain@example.org")).toEqual({ name: undefined, address: "plain@example.org", domain: "example.org" });
  expect(looksLikeEmail(enc.encode(LEGIT_EML))).toBe(true);
  expect(looksLikeEmail(enc.encode(`From sender@example.org Thu Oct 16 2026\n${PHISH_EML}`))).toBe(true);
  expect(looksLikeEmail(enc.encode("Hello: world\n\nnot an email"))).toBe(false);
});

test("正常的電子報：寄件驗證通過，讀出主旨、時間、路徑、連結與附件", () => {
  const msg = parseEmail(LEGIT_EML);
  expect(msg.from).toEqual({ name: "社群電子報", address: "hello@news.example.org", domain: "news.example.org" });
  expect(msg.subject).toBe("十月活動通知");
  expect(msg.date).toMatchObject({ text: "2026-10-16 17:05:00", offset: "+08:00" });
  expect(msg.received).toHaveLength(2);
  expect(msg.received[1]).toMatchObject({ from: "mail.news.example.org", by: "mx.example.net", ip: "192.0.2.10" });
  expect(msg.received[1]!.time).toMatchObject({ text: "2026-10-16 02:05:09", offset: "-07:00" });
  expect(msg.dkimDomains).toEqual(["news.example.org"]);
  expect(msg.mailer).toBe("Newsletter 2.1");
  expect(msg.links).toEqual(["https://news.example.org/events/10?utm_source=mail"]);
  expect(msg.attachments).toHaveLength(1);
  expect(msg.attachments[0]!.name).toBe("報告.pdf");
  expect(new TextDecoder().decode(msg.attachments[0]!.data)).toBe(PDF_BYTES);

  const a = assess(msg);
  expect(a.verdict).toBe("pass");
  expect(a.domain).toBe("news.example.org");
  expect(a.authserv).toBe("mx.example.net");
  expect(a.checks.map((c) => [c.method, c.result, c.aligned])).toEqual([
    ["dkim", "pass", true],
    ["spf", "pass", true],
    ["dmarc", "pass", true],
  ]);
  // 退信地址是同一個網域的子網域，不提醒
  expect(a.notes).toEqual([]);
});

test("冒用的信：只信最上面的驗證結果，提醒回覆地址、顯示名稱與危險的附件", () => {
  const msg = parseEmail(PHISH_EML);
  const a = assess(msg);
  expect(a.verdict).toBe("fail");
  expect(a.authserv).toBe("mx.example.net");
  expect(a.notes.map((n) => n.code)).toEqual(["reply-to", "display-name", "date-skew", "dangerous-attachment"]);
  expect(a.notes[0]).toMatchObject({ value: "collect@another.example", other: "alert@secure-login.example.com" });
  expect(a.notes[1]).toMatchObject({ value: "service@bank.example" });
  expect(a.notes[3]).toMatchObject({ value: "invoice.html" });
  expect(msg.links).toEqual(["https://secure-login.example.com/verify?id=1&x=2"]);
  expect(msg.received[0]!.ip).toBe("198.51.100.7");
});

test("只貼標頭、沒有驗證紀錄、沒有標頭的情況", () => {
  const head = LEGIT_EML.split("\r\n\r\n")[0]!;
  expect(assess(parseEmail(head)).notes.map((n) => n.code)).toEqual(["headers-only"]);
  const noAuth = assess(parseEmail("From: a@example.org\r\nDate: Thu, 16 Oct 2026 10:00:00 +0800\r\n\r\nhi"));
  expect(noAuth.verdict).toBe("unrecorded");
  expect(assess(parseEmail("only some body text")).notes.map((n) => n.code)).toEqual(["body-only"]);
});

test("內文的純文字：有 text/plain 用它，只有 HTML 時拿掉標籤，script、style 與註解不出現", () => {
  expect(parseEmail(LEGIT_EML).text).toContain("https://news.example.org/events/10");
  const html = [
    "From: a@example.org",
    "To: b@example.net",
    "Subject: html only",
    "Content-Type: text/html; charset=utf-8",
    "",
    "<html><head><title>TITLE-HIDDEN</title><style>p{color:red}</style></head><body>",
    "<script>alert('SCRIPT-HIDDEN')</script><!-- COMMENT-HIDDEN -->",
    "<p>第一段&nbsp;A&amp;B</p><div>第二段<br>換行 &lt;tag&gt;</div><img src=\"https://track.example.com/p.gif\">",
    "</body></html>",
  ].join("\r\n");
  const text = parseEmail(html).text;
  expect(text).toBe("第一段 A&B\n第二段\n換行 <tag>");
  for (const hidden of ["TITLE-HIDDEN", "SCRIPT-HIDDEN", "COMMENT-HIDDEN", "color:red", "track.example.com"]) expect(text).not.toContain(hidden);
});

// 寄件驗證只看最上面那一筆，記下結果的伺服器要跟收下信的那一台對得上才寫通過
const RECEIVED = "Received: from out.example.com (out.example.com [192.0.2.9]) by mx.example.net with ESMTPS; Mon, 07 Dec 2026 10:00:00 +0800";
const PASS_ORG = "dmarc=pass header.from=bank.example; spf=pass smtp.mailfrom=bank.example";
const judge = (...lines: string[]) => assess(parseEmail([...lines, "Subject: x", "", "hello", ""].join("\r\n")));
const FROM = "From: Bank <service@bank.example>";

test("驗證結果由收下信的伺服器記下時才寫通過", () => {
  // Postfix 這類伺服器：紀錄在自己的 Received 上面，每一項檢查各一筆
  const split = judge("Authentication-Results: mx.example.net; dkim=none", "Authentication-Results: mx.example.net; dmarc=pass header.from=bank.example", RECEIVED, FROM);
  expect(split).toMatchObject({ verdict: "pass", authserv: "mx.example.net", receiver: "mx.example.net" });
  // 紀錄在 Received 下面、經過內部的另一台伺服器
  expect(judge("Received: from mx.example.net by store.example.net with LMTP; Mon, 07 Dec 2026 10:00:01 +0800", RECEIVED, `Authentication-Results: mx.example.net; ${PASS_ORG}`, FROM).verdict).toBe("pass");
  expect(judge(RECEIVED, `Authentication-Results: mx.other.example; ${PASS_ORG}`, FROM)).toMatchObject({ verdict: "unconfirmed", authserv: "mx.other.example", receiver: "mx.example.net" });
  // 沒有 Received 就沒有東西可以比對
  expect(judge(`Authentication-Results: mx.example.net; ${PASS_ORG}`, FROM)).toMatchObject({ verdict: "unconfirmed", receiver: undefined });
  // 對不上時，沒有通過的結果照樣提醒
  expect(judge(RECEIVED, "Authentication-Results: mx.other.example; dmarc=fail header.from=bank.example", FROM).verdict).toBe("fail");
});

test("Gmail 與微軟的郵件服務的寫法", () => {
  const gmail = "Received: by 2002:a05:6a10:1234:b0:1 with SMTP id a1; Mon, 07 Dec 2026 10:00:01 +0800";
  expect(judge(gmail, "Received: from out.example.com by mx.google.com with ESMTPS id x1; Mon, 07 Dec 2026 10:00:00 +0800", `Authentication-Results: mx.google.com; ${PASS_ORG}`, FROM).verdict).toBe("pass");
  expect(judge(gmail, `Authentication-Results: mx.example.net; ${PASS_ORG}`, FROM).verdict).toBe("unconfirmed");

  const outlook = "Received: from A.eurprd01.prod.outlook.com (2603:10a6::1) by B.eurprd01.prod.outlook.com with HTTPS; Mon, 07 Dec 2026 10:00:00 +0000";
  const unnamed = "Authentication-Results: spf=pass (sender IP is 192.0.2.9) smtp.mailfrom=bank.example; dkim=pass (signature was verified) header.d=bank.example;dmarc=pass action=none header.from=bank.example;compauth=pass reason=100";
  const ms = judge(outlook, unnamed, FROM);
  expect(ms).toMatchObject({ verdict: "pass", authserv: "outlook.com" });
  expect(ms.checks.map((c) => c.method)).toEqual(["spf", "dkim", "dmarc"]);
  expect(judge(RECEIVED, unnamed, FROM)).toMatchObject({ verdict: "unconfirmed", authserv: undefined });
});

test("最上面那一筆沒有結果時不往下找，ARC 不當成依據", () => {
  const lower = `Authentication-Results: mx.example.net; ${PASS_ORG}`;
  expect(judge(RECEIVED, "Authentication-Results: mx.example.net; none", lower, FROM).verdict).toBe("unrecorded");
  expect(judge(RECEIVED, "Authentication-Results: mx.example.net; dkim=none (message not signed)", lower, FROM).verdict).toBe("unclear");
  expect(judge(RECEIVED, "Authentication-Results: mx.example.net 1; spf/1=fail smtp.mailfrom=bank.example", lower, FROM).verdict).toBe("fail");
  expect(judge(RECEIVED, `ARC-Authentication-Results: i=1; mx.example.net; ${PASS_ORG}`, FROM).verdict).toBe("unrecorded");
});

test("DMARC 通過的是別的網域時不算這個寄件人通過", () => {
  const other = "Authentication-Results: mx.example.net; dmarc=pass header.from=other.example; dkim=pass header.d=other.example";
  expect(judge(RECEIVED, other, FROM).verdict).toBe("unclear");
  expect(judge(RECEIVED, "Authentication-Results: mx.example.net; dmarc=pass", FROM).verdict).toBe("unclear");
  expect(judge(RECEIVED, "Authentication-Results: mx.example.net; dmarc=pass header.from=one.co.il", "From: a@two.co.il").verdict).toBe("unclear");
});

test("不只一個寄件人時提醒", () => {
  const two = judge(RECEIVED, "Authentication-Results: mx.example.net; dmarc=pass header.from=other.example", "From: a@other.example", FROM);
  expect(two.notes).toContainEqual({ code: "multiple-from", value: "service@bank.example", other: "a@other.example" });
  expect(judge(RECEIVED, "From: a@other.example, b@bank.example").notes.map((n) => n.code)).toContain("multiple-from");
});

test("驗證結果的註解與引號裡的分號不會被當成另一項結果", () => {
  const r = parseAuth('mx.example.net; spf=fail (domain of "a; dmarc=pass header.from=bank.example (x)" b) smtp.mailfrom="c; dmarc=pass header.from=bank.example"; dkim=none');
  expect(r.authserv).toBe("mx.example.net");
  expect(r.results.map((x) => [x.method, x.result])).toEqual([["spf", "fail"], ["dkim", "none"]]);
  // 沒有結束的括號：後面的都不看
  expect(parseAuth("mx.example.net; spf=fail (oops; dmarc=pass").results.map((x) => x.method)).toEqual(["spf"]);
});

test("常拿來夾帶程式的附件類型", () => {
  const attach = (name: string) => assess(parseEmail(["From: a@example.org", 'Content-Type: application/octet-stream; name="x"', `Content-Disposition: attachment; filename="${name}"`, "", "x"].join("\r\n"))).notes.some((n) => n.code === "dangerous-attachment");
  for (const name of ["a.exe", "a.doc", "a.XLS", "a.ppt", "a.rtf", "a.xlsb", "a.dotm", "a.xlam", "a.ppam", "a.chm", "a.url", "a.rdp", "a.ps1", "a.xll", "a.mht", "a.htm", "a.docm", "a.exe. "]) expect(attach(name), name).toBe(true);
  for (const name of ["a.docx", "a.xlsx", "a.pdf", "a.jpg", "a.txt", "document"]) expect(attach(name), name).toBe(false);
});

test("地址：角括號裡沒有完整的地址時，改取第一個帶著 @ 的字", () => {
  expect(parseAddress('"王小明" <ming@example.org>')).toEqual({ name: "王小明", address: "ming@example.org", domain: "example.org" });
  expect(parseAddress("a@example.org <not an address>")).toMatchObject({ address: "a@example.org", name: undefined });
  expect(parseAddress("ming@example.org")).toMatchObject({ address: "ming@example.org" });
  for (const none of ["", "王小明", "@", "a@", "@b", "<>", "< @ >"]) expect(parseAddress(none), none).toBeUndefined();
});

test("HTML 內文：script、樣式與註解拿掉，沒有結尾時後面的字留著，超出範圍的字元編號不會出錯", () => {
  expect(htmlToText("<style>p{}</style><p>一</p><!-- x --><script>evil()</script>二<br>三")).toBe("一\n二\n三");
  expect(htmlToText("一<script>二")).toBe("一二");
  expect(htmlToText("一<!-- 二")).toBe("一<!-- 二");
  expect(htmlToText("1 &lt; 2 &#65;&#x42;")).toBe("1 < 2 AB");
  expect(htmlToText("a&#99999999;b&#xFFFFFFFF;c&#0;")).toBe("a\ufffdb\ufffdc\ufffd");
  expect(parseEmail("From: a@example.org\n\nhttps://example.org/&#99999999;").links).toHaveLength(1);
});

test("名稱裡看起來像 email 的字：前後有別的字、好幾個小老鼠都找得到，不完整的不算", () => {
  const shown = (name: string) => assess(parseEmail(`From: "${name}" <a@example.com>\n\nx`)).notes.find((n) => n.code === "display-name")?.value;
  expect(shown("Bank service@bank.example (support)")).toBe("service@bank.example");
  expect(shown("x@y z@mail.bank.example.")).toBe("z@mail.bank.example");
  expect(shown("a@b@bank.example")).toBe("a@b@bank.example");
  for (const name of ["Alice", "@bank.example", "a@.example", "a@bank", "a@example.com"]) expect(shown(name)).toBeUndefined();
});
