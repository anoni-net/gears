import { expect, test } from "@playwright/test";
import { sniff } from "../../src/core/bytes.ts";
import { type CheckItem, checkDocument, externalTarget, groupByHost, hostOf, isUnc, remoteTarget, urlsIn } from "../../src/tools/doc-check/index.ts";
import { refineOoxml } from "../../src/core/ooxml-macro.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import { TRACKED_HTML, cleanPdf, docxWith, odtWith, relationship, trackedDocx, trackedEmail, trackedOdt, trackedPdf, trackedXlsx, xlsxWith } from "../helpers/tracked-docs.ts";

const summary = (items: CheckItem[]) => items.map((i) => `${i.kind} ${i.code}${i.url ? ` ${i.url}` : ""}${i.name ? ` [${i.name}]` : ""}`).sort();

test("Word（docm）：遠端範本、外部圖片與頁框、INCLUDEPICTURE 欄位、巨集、內嵌物件與連結", async () => {
  const bytes = await trackedDocx();
  // 帶著 vbaProject.bin，算成有巨集的 docm
  expect(sniff(bytes)).toBe("docm");
  const { items, partial } = await checkDocument(bytes, "docm");
  expect(partial).toBeUndefined();
  expect(summary(items)).toEqual(
    [
      "connect remote-template https://tracker.example.net/template.dotx",
      "connect remote-image https://img.example.com/logo.png",
      "connect remote-frame \\\\fileserver.example\\share\\frame.html",
      "connect remote-field http://pixel.example.com/open.png?id=42",
      "code macro [word/vbaProject.bin]",
      "embedded embedded-object [oleObject1.bin]",
      "link hyperlink https://news.example.org/story",
    ].sort(),
  );
});

test("Excel：網頁查詢的資料連線", async () => {
  const bytes = await trackedXlsx();
  expect(sniff(bytes)).toBe("xlsx");
  expect(summary((await checkDocument(bytes, "xlsx")).items)).toEqual(["connect remote-data https://data.example.com/feed.csv"]);
});

test("LibreOffice：外部圖片、打開時執行的巨集、連結", async () => {
  const bytes = await trackedOdt();
  expect(sniff(bytes)).toBe("odt");
  const items = summary((await checkDocument(bytes, "odt")).items);
  expect(items).toContain("connect remote-image https://beacon.example.com/i.png");
  expect(items).toContain("link hyperlink https://site.example.org/");
  expect(items).toContain("code macro [Basic/Standard]");
  expect(items.some((i) => i.startsWith("code script-event") && i.includes("dom:load"))).toBe(true);
});

test("PDF：打開時開啟網址、文件層級的 JavaScript、開啟其他程式、內嵌的檔案與連結", async () => {
  const items = summary((await checkDocument(await trackedPdf(), "pdf")).items);
  expect(items).toEqual(
    [
      "connect open-uri https://open.example.com/hello",
      "code javascript [open]",
      "connect remote-other https://collect.example.com/opened",
      "code launch [calc.exe]",
      "embedded embedded-file [invoice.exe]",
      "link hyperlink https://read.example.org/more",
    ].sort(),
  );
});

test("PDF：沒有任何會連線或執行的內容", async () => {
  expect((await checkDocument(await cleanPdf(), "pdf")).items).toEqual([]);
});

test("PDF：讀不了的檔案標成損壞", async () => {
  expect((await checkDocument(new TextEncoder().encode("%PDF-1.7 garbage"), "pdf")).partial).toBe("broken");
});

test("HTML：外部圖片、樣式、script 與 CSS 的 url()，本機的檔案與連結分開", async () => {
  const items = summary((await checkDocument(new TextEncoder().encode(TRACKED_HTML), "html")).items);
  expect(items).toEqual(
    [
      "connect remote-style https://cdn.example.com/a.css",
      "connect remote-style https://bg.example.com/x.png",
      "connect remote-image https://pixel.example.com/t.gif?u=1",
      "code javascript https://js.example.com/s.js",
      "link hyperlink https://site.example.org/page",
    ].sort(),
  );
});

test("網址與網路芳鄰路徑的判斷", () => {
  expect(remoteTarget("https://a.example/x")).toBe("https://a.example/x");
  expect(remoteTarget("//cdn.example/x.js")).toBe("https://cdn.example/x.js");
  expect(remoteTarget("\\\\host\\share")).toBe("\\\\host\\share");
  expect(remoteTarget("mailto:a@example.com")).toBeNull();
  expect(remoteTarget("../media/image1.png")).toBeNull();
  expect(remoteTarget("#bookmark")).toBeNull();
  // Word 欄位指令裡的反斜線是兩個
  expect(urlsIn(String.raw`INCLUDEPICTURE "\\\\evil.example\\share\\a.png" \d`)).toEqual([String.raw`\\evil.example\share\a.png`]);
  expect(urlsIn('this.submitForm("https://collect.example.com/x");')).toEqual(["https://collect.example.com/x"]);
});

test("信件：HTML 內文的外部圖片與樣式另外列出，不算進連結，加上提醒", async () => {
  const { parseEmail } = await import("../../src/tools/email/parse.ts");
  const { assess } = await import("../../src/tools/email/assess.ts");
  const msg = parseEmail(await trackedEmail());
  expect(msg.remote.sort()).toEqual(["https://open.example.net/pixel.gif?r=reader", "https://style.example.org/m.css"]);
  expect(msg.links).toEqual(["https://news.example.org/event"]);
  expect(assess(msg).notes).toContainEqual({ code: "remote-content", value: "2" });
  expect(sniff(msg.attachments[0]!.data)).toBe("docm");
});

test("查證：文件打開時會連線的列在需要留意的地方", async () => {
  const { examine } = await import("../../src/tools/verify/examine.ts");
  const { summarize } = await import("../../src/tools/verify/summary.ts");
  const ev = await examine(await trackedDocx(), "docm");
  expect(ev.docCheck).toEqual({ connect: 4, code: 1 });
  const clean = await examine(await cleanPdf(), "pdf");
  expect(clean.docCheck).toEqual({ connect: 0, code: 0 });
  const summary = summarize([
    { index: 0, name: "invite.docm", format: "docm", size: 1, hash: "a", evidence: ev },
    { index: 1, name: "plain.pdf", format: "pdf", size: 1, hash: "b", evidence: clean },
  ] as never);
  expect(summary.warnings.filter((w) => w.code.startsWith("doc-"))).toEqual([{ code: "doc-connects", files: [0], value: "4" }]);
});

test("同一個連結出現好幾次只列一次，記下次數", async () => {
  const html = `<html><body>${'<a href="https://shop.example.com/sale">買</a>'.repeat(3)}<a href="https://example.org/">首頁</a></body></html>`;
  const result = await checkDocument(new TextEncoder().encode(html), "html");
  const links = result.items.filter((i) => i.kind === "link");
  expect(links).toHaveLength(2);
  expect(links.find((i) => i.url === "https://shop.example.com/sale")?.count).toBe(3);
  expect(links.find((i) => i.url === "https://example.org/")?.count ?? 1).toBe(1);
});

test("連結依網域分組：www. 與大小寫算同一個，依次數排序", () => {
  const groups = groupByHost([
    { kind: "link", code: "hyperlink", url: "https://example.org/a", count: 2 },
    { kind: "link", code: "hyperlink", url: "https://www.Example.org/b" },
    { kind: "link", code: "hyperlink", url: "https://other.example.net/x", count: 5 },
    { kind: "link", code: "hyperlink", url: "https://a.example.com/" },
    { kind: "link", code: "hyperlink", url: "\\\\fileserver\\share\\doc.docx" },
    { kind: "link", code: "hyperlink" },
  ]);
  expect(groups.map((g) => [g.host, g.count])).toEqual([
    ["other.example.net", 5],
    ["example.org", 3],
    ["a.example.com", 1],
    ["fileserver", 1],
  ]);
  expect(groups[1]!.urls).toEqual([
    { url: "https://example.org/a", count: 2 },
    { url: "https://www.Example.org/b", count: 1 },
  ]);
});

test("外部關聯的位址：確定在本機的略過，其他的都列出，認不得的標出來", () => {
  for (const url of ["https://a.example/x", "http:\\\\a.example\\x", "smb://a.example/s/x", "\\\\a.example\\s", "//a.example/s", "file://a.example/s/x", "file:////a.example/s/x", "file:///\\\\a.example\\s\\x", "FILE:\\\\a.example\\s", "\\\\?\\UNC\\a.example\\s"]) {
    expect(externalTarget(url), url).toEqual({ url });
    expect(hostOf(url), url).toBe("a.example");
  }
  for (const url of ["mhtml:http://a.example/x.html!x-usc:http://a.example/x.html", "ms-msdt:/id Example", "search-ms:query=x"]) {
    expect(externalTarget(url), url).toEqual({ url, unknown: true });
  }
  expect(hostOf("mhtml:http://a.example/x.html!x")).toBe("a.example");
  // 開頭的空白與中間的換行略過
  expect(externalTarget(" ht\ntp://a.example/x")).toEqual({ url: "http://a.example/x" });
  for (const local of ["media/image1.png", "../embeddings/a.bin", "/word/document.xml", "Book2.xlsx", "#top", "C:\\Users\\a\\Normal.dotm", "file:///C:\\Users\\a\\Normal.dotm", "file:///C:/a.dotx", "file:///Users/a/x.dotx", "file://localhost/x", "\\\\?\\C:\\a", "mailto:a@example.com", "data:image/png;base64,AA", "vnd.sun.star.Package:Pictures/a.png", "vnd.sun.star.script:Standard.Module1.Main?language=Basic", ""]) {
    expect(externalTarget(local), local).toBeNull();
  }
  expect(["\\\\h\\s", "//h/s", "file:////h/s", "smb://h/s"].map(isUnc)).toEqual([true, true, true, true]);
  expect(["https://h/s", "file:///C:/a", "mhtml:http://h/s"].map(isUnc)).toEqual([false, false, false]);
});

test("Word：TargetMode 不分大小寫，認不得的連線方式照樣列出，本機的範本不列", async () => {
  const bytes = await docxWith(
    relationship("image", "https://img.example.com/a.png", "external") +
      relationship("oleObject", "mhtml:http://ole.example.com/x.html!x-usc:http://ole.example.com/x.html") +
      relationship("frame", "file:////files.example/share/f.html") +
      relationship("attachedTemplate", "file:///C:\\Users\\a\\Normal.dotm") +
      relationship("hyperlink", "mailto:a@example.com"),
  );
  const { items, partial } = await checkDocument(bytes, "docx");
  expect(partial).toBeUndefined();
  expect(summary(items)).toEqual(
    [
      "connect remote-image https://img.example.com/a.png",
      "connect remote-object mhtml:http://ole.example.com/x.html!x-usc:http://ole.example.com/x.html",
      "connect remote-frame file:////files.example/share/f.html",
    ].sort(),
  );
  expect(items.find((i) => i.code === "remote-object")?.unknown).toBe(true);
  expect(items.find((i) => i.code === "remote-image")?.unknown).toBeUndefined();
});

test("巨集照類型與關聯判斷，不看檔名，清除中繼資料不接受", async () => {
  const VBA = "application/vnd.ms-office.vbaProject";
  const REL = "http://schemas.microsoft.com/office/2006/relationships/vbaProject";
  const data = new TextEncoder().encode("VBA");
  const byType = await docxWith("", { "word/media/image1.dat": data }, `<Override PartName="/word/media/IMAGE1.dat" ContentType="${VBA}"/>`);
  const byRel = await docxWith(relationship(REL, "media/image1.dat", ""), { "word/media/image1.dat": data });
  for (const bytes of [byType, byRel]) {
    expect(sniff(bytes)).toBe("docx");
    expect(await refineOoxml(bytes, "docx")).toBe("docm");
    expect(summary((await checkDocument(bytes, "docm")).items)).toEqual(["code macro [word/media/image1.dat]"]);
    await expect(stripMetadata.run(bytes, "docx")).rejects.toMatchObject({ reason: "unsupported" });
  }
  const macrosheet = await xlsxWith({ "xl/macrosheets/sheet1.xml": "<macrosheet/>" }, '<Override PartName="/xl/macrosheets/sheet1.xml" ContentType="application/vnd.ms-excel.macrosheet+xml"/>');
  expect(await refineOoxml(macrosheet, "xlsx")).toBe("xlsm");
  expect(summary((await checkDocument(macrosheet, "xlsm")).items)).toEqual(["code macro [xl/macrosheets/sheet1.xml]"]);
  // 沒有巨集的維持原本的格式
  expect(await refineOoxml(await docxWith(""), "docx")).toBe("docx");
  expect(await refineOoxml(new Uint8Array([1, 2, 3]), "docx")).toBe("docx");
});

test("舊版 Office 格式的部件：裡面有 VBA 的列成巨集，其他的列成內嵌的物件", async () => {
  const ole = (stream: string) => {
    const data = new Uint8Array(1024);
    data.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    data.set([...stream].flatMap((c) => [c.charCodeAt(0), 0]), 600);
    return data;
  };
  const bytes = await docxWith("", { "word/embeddings/old.doc": ole("_VBA_PROJECT"), "word/media/image2.dat": ole("Contents") });
  expect(summary((await checkDocument(bytes, "docx")).items)).toEqual(["code macro [word/embeddings/old.doc]", "embedded embedded-object [old.doc]", "embedded embedded-object [word/media/image2.dat]"]);
});

test("Excel：DDE 與 OLE 連結、會抓網路內容的公式", async () => {
  const bytes = await xlsxWith({
    "xl/externalLinks/externalLink1.xml": '<externalLink><ddeLink ddeService="app" ddeTopic="topic"/></externalLink>',
    "xl/externalLinks/externalLink2.xml": '<externalLink><oleLink progId="Word.Document.12"/></externalLink>',
    "xl/worksheets/sheet1.xml":
      '<worksheet><sheetData><row><c><f>_xlfn.WEBSERVICE("https://w.example.com/a?x="&amp;A1)</f></c><c><f>_xlfn.WEBSERVICE(A1&amp;A2)</f></c><c><f>SUM(A1:A9)</f></c><c><v>WEBSERVICE(</v></c></row></sheetData></worksheet>',
  });
  expect(summary((await checkDocument(bytes, "xlsx")).items)).toEqual(
    ["code dde [app topic]", "embedded ole-link [Word.Document.12]", "connect remote-formula https://w.example.com/a?x=", "connect remote-formula [_xlfn.WEBSERVICE(A1&A2)]"].sort(),
  );
});

test("Office：類型是 XML 的部件都檢查，不看副檔名，一個部件壞掉時其他的照樣列出", async () => {
  const field = '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:fldSimple w:instr=\' INCLUDEPICTURE "http://pixel.example.com/a.png" \'/></w:p>';
  const enc = new TextEncoder();
  const bytes = await docxWith(relationship("image", "https://img.example.com/a.png"), { "word/part.dat": enc.encode(field), "zz.xml": enc.encode("<a><!-- ") }, '<Override PartName="/word/part.dat" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>');
  const { items, partial } = await checkDocument(bytes, "docx");
  expect(partial).toBe("broken");
  expect(summary(items)).toEqual(["connect remote-field http://pixel.example.com/a.png", "connect remote-image https://img.example.com/a.png"]);
});

test("LibreOffice：網路芳鄰與認不得的位址、公式裡的網址", async () => {
  const bytes = await odtWith(
    '<text:p><draw:image xlink:href="smb://files.example/s/p.png"/><draw:image xlink:href="file:////files.example/s/q.png"/><draw:image xlink:href="Pictures/a.png"/><draw:object xlink:href="./Object 1"/><draw:object xlink:href="example-app:open"/></text:p>' +
      '<table:table-cell table:formula="of:=COM.MICROSOFT.WEBSERVICE(&quot;https://w.example.com/a&quot;)"/><table:table-cell table:formula="of:=DDE(&quot;app&quot;;&quot;t&quot;;&quot;i&quot;)"/>',
  );
  const { items } = await checkDocument(bytes, "odt");
  expect(summary(items)).toEqual(
    [
      "connect remote-image smb://files.example/s/p.png",
      "connect remote-image file:////files.example/s/q.png",
      "connect remote-object example-app:open",
      "connect remote-formula https://w.example.com/a",
      'code dde [of:=DDE("app";"t";"i")]',
    ].sort(),
  );
});
