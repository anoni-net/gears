import { expect, test } from "@playwright/test";
import { sniff } from "../../src/core/bytes.ts";
import { type CheckItem, checkDocument, externalTarget, groupByHost, hostOf, isUnc, summarizeCheck, urlsIn } from "../../src/tools/doc-check/index.ts";
import { refineOoxml } from "../../src/core/ooxml-macro.ts";
import { remoteResources } from "../../src/tools/doc-check/markup.ts";
import { walkXml } from "../../src/core/xml.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import { PDF_PAGES, TRACKED_HTML, cleanPdf, docxWith, odtWith, oleWith, rawPdf, relationship, trackedDocx, trackedEmail, trackedOdt, trackedPdf, trackedXlsx, xlsxWith } from "../helpers/tracked-docs.ts";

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
  const bytes = await docxWith("", { "word/embeddings/old.doc": oleWith("_VBA_PROJECT"), "word/media/image2.dat": oleWith("Contents") });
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

const enc = new TextEncoder();
const rtf = (body: string) => enc.encode(`{\\rtf1\\ansi ${body}}`);
const hex = (text: string) => Buffer.from(text, "latin1").toString("hex");

test("檢查不完整時留著找到的部分，不丟出例外", async () => {
  // 編碼不是 UTF-8 的部件與網頁照樣檢查
  const utf16 = new Uint8Array(Buffer.from('\ufeff<Relationships><Relationship Type="x/image" Target="https://img.example.com/a.png" TargetMode="External"/></Relationships>', "utf16le"));
  const wide = await checkDocument(await docxWith("", { "word/_rels/header1.xml.rels": utf16 }), "docx");
  expect(wide).toEqual({ items: [{ kind: "connect", code: "remote-image", url: "https://img.example.com/a.png" }], partial: undefined });
  const big5 = new Uint8Array([...enc.encode('<p>'), 0xa4, 0xa4, 0xff, ...enc.encode('</p><img src="https://img.example.com/b.png">')]);
  expect(summary((await checkDocument(big5, "html")).items)).toEqual(["connect remote-image https://img.example.com/b.png"]);

  // 類型的清單與壓縮檔裡的一個檔案壞掉
  const types = await docxWith(relationship("image", "https://img.example.com/a.png"), { "[Content_Types].xml": enc.encode("<Types") });
  expect(await checkDocument(types, "docx")).toMatchObject({ items: [{ url: "https://img.example.com/a.png" }], partial: "broken" });
  const zip = await docxWith(relationship("image", "https://img.example.com/a.png"), { "zz.bin": enc.encode("x".repeat(300)) });
  const at = Buffer.from(zip).indexOf("zz.bin") + 6;
  zip.set([0xff, 0xff], at);
  expect(await checkDocument(zip, "docx")).toMatchObject({ items: [{ url: "https://img.example.com/a.png" }], partial: "broken" });
  expect(await checkDocument(enc.encode("PK not a zip"), "docx")).toEqual({ items: [], partial: "broken" });
});

test("數量的摘要：沒有完整檢查時標出來，加密的 PDF 不算", () => {
  expect(summarizeCheck({ items: [{ kind: "connect", code: "remote-image" }, { kind: "code", code: "macro" }] })).toEqual({ connect: 1, code: 1 });
  expect(summarizeCheck({ items: [], partial: "broken" })).toEqual({ connect: 0, code: 0, incomplete: true });
  expect(summarizeCheck({ items: [], partial: "encrypted" })).toEqual({ connect: 0, code: 0 });
});

test("加密的 PDF：列出打開時的動作，讀不出來的網址不顯示亂碼", async () => {
  const bytes = rawPdf(
    ["<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /URI /URI (\\001\\377garbled) >> >>", ...PDF_PAGES, `<< /Filter /Standard /V 1 /R 2 /O (${"x".repeat(32)}) /U (${"x".repeat(32)}) /P -4 >>`],
    "/Encrypt 4 0 R",
  );
  expect(await checkDocument(bytes, "pdf")).toEqual({ items: [{ kind: "connect", code: "open-uri", url: undefined }], partial: "encrypted" });
});

test("格式判斷：RTF、舊版與加密的 Office、前面有其他內容的 PDF、沒有 doctype 的網頁", () => {
  expect(sniff(rtf("text"))).toBe("rtf");
  for (const name of ["WordDocument", "Workbook", "Book", "PowerPoint Document", "EncryptedPackage"]) expect(sniff(oleWith("Root Entry", name)), name).toBe("ole");
  // .msi、.msg 也是同一種容器，不當成 Office
  expect(sniff(oleWith("Root Entry", "__properties_version1.0"))).toBe("unknown");
  expect(sniff(rawPdf(["<< /Type /Catalog /Pages 2 0 R >>", ...PDF_PAGES], "", "\n\nlead "))).toBe("pdf");
  for (const html of ['<body><img src="a">', "<script>1</script>", '<?xml version="1.0"?><html xmlns="x">', "<!-- c --><p>x</p>"]) expect(sniff(enc.encode(html)), html).toBe("html");
  for (const other of ["<note>x</note>", "<abc>", "plain < b", "{\\r"]) expect(sniff(enc.encode(other)), other).toBe("unknown");
});

test("RTF：連結與自動更新的物件、欄位、遠端範本與外部圖片", async () => {
  const check = async (body: string) => {
    const { items, partial } = await checkDocument(rtf(body), "rtf");
    expect(partial).toBe("limited");
    return summary(items);
  };
  expect(await check("Hello \\b world\\par")).toEqual([]);
  expect(await check(String.raw`{\object\objautlink\objupdate{\*\objclass Word.Document.8}{\*\objdata ${hex("\x01\x05http://ole.example.com/a.hta\0")}}}`)).toEqual([
    "code auto-object",
    "connect remote-object http://ole.example.com/a.hta",
    "embedded embedded-object [RTF]",
  ]);
  // UTF-16 的網址，資料中間換行，控制字拆開
  const wide = hex([..."http://ole.example.com/w"].map((c) => `${c}\0`).join(""));
  expect(await check(`{\\object\\objemb\\objupdate{\\*\\objdata ${wide.slice(0, 20)}\n${wide.slice(20)}}}`)).toContain("connect remote-object http://ole.example.com/w");
  // 單純內嵌的物件，裡面的網址是內容
  expect(await check(String.raw`{\object\objemb{\*\objdata ${hex("http://text.example.com/")}}}`)).toEqual(["embedded embedded-object [RTF]"]);
  expect(await check(`{\\object\\objemb{\\*\\objdata 0105${Buffer.from(oleWith("_VBA_PROJECT")).toString("hex")}}}`)).toContain("code macro [RTF]");
  expect(await check(String.raw`{\field{\*\fldinst {\rtlch INCLUDEPICTURE "http://pixel.example.com/a.png" \\d}}{\fldrslt x}}`)).toEqual(["connect remote-field http://pixel.example.com/a.png"]);
  expect(await check(String.raw`{\field{\*\fldinst DDEAUTO app "topic"}}{\field{\*\fldinst HYPERLINK "https://site.example.org/"}}`)).toEqual(['code dde [DDEAUTO app "topic"]', "link hyperlink https://site.example.org/"]);
  expect(await check(String.raw`{\*\template http://tmpl.example.com/a.dotm}`)).toEqual(["connect remote-template http://tmpl.example.com/a.dotm"]);
  // 用 \u 與 \' 寫的字
  expect(await check(String.raw`{\*\template \u104?ttp://tmpl.example.com/\'61}`)).toEqual(["connect remote-template http://tmpl.example.com/a"]);
  expect(await check(String.raw`{\*\template\uc0 \u104ttp://tmpl.example.com/b}`)).toEqual(["connect remote-template http://tmpl.example.com/b"]);
  expect(await check(String.raw`{\shp{\*\shpinst{\sp{\sn pibName}{\sv http://img.example.com/s.png}}{\sp{\sn posh}{\sv 1}}}}`)).toEqual(["connect remote-image http://img.example.com/s.png"]);
  // 沒有寫完的檔案
  expect(await check(String.raw`{\field{\*\fldinst INCLUDEPICTURE "http://pixel.example.com/cut.png"`)).toEqual(["connect remote-field http://pixel.example.com/cut.png"]);
});

test("查證：沒有辦法完整檢查的文件列在需要留意的地方", async () => {
  const { examine } = await import("../../src/tools/verify/examine.ts");
  const { summarize } = await import("../../src/tools/verify/summary.ts");
  const broken = await examine(enc.encode("%PDF-1.7 garbage"), "pdf");
  expect(broken.docCheck).toEqual({ connect: 0, code: 0, incomplete: true });
  const warnings = summarize([
    { index: 0, name: "a.pdf", format: "pdf", size: 1, hash: "a", evidence: broken },
    { index: 1, name: "b.xls", format: "ole", size: 1, hash: "b", evidence: await examine(oleWith("Workbook"), "ole") },
  ] as never).warnings;
  expect(warnings).toEqual([{ code: "doc-unchecked", files: [0] }, { code: "doc-unchecked", files: [1] }]);
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const wordFields = async (runs: string) => summary((await checkDocument(await docxWith("", { "word/document.xml": enc.encode(`<w:document ${W}><w:body>${runs}</w:body></w:document>`) }), "docx")).items);
const mark = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const instr = (text: string) => `<w:r><w:instrText xml:space="preserve">${text}</w:instrText></w:r>`;
const field = (inner: string, result = "") => mark("begin") + inner + (result ? mark("separate") + `<w:r><w:t>${result}</w:t></w:r>` : "") + mark("end");

test("Word 的欄位：包在其他欄位裡、拆成好幾段、寫成 CDATA 都照樣判斷", async () => {
  const PIXEL = "connect remote-field http://pixel.example.com/a.png";
  expect(await wordFields(field(instr(" IF 1 = 1 ") + field(instr(' INCLUDEPICTURE "http://pixel.example.com/a.png" \\d '))))).toEqual([PIXEL]);
  expect(await wordFields(field(instr(" QUOTE ") + field(instr(" DDEAUTO app topic "))))).toEqual(["code dde [DDEAUTO app topic]"]);
  // 沒有引號，中間的空白在前一段的結尾，或自己一段
  expect(await wordFields(field(instr(" INCLUDEPICTURE ") + instr("http://pixel.example.com/a.png \\d")))).toEqual([PIXEL]);
  expect(await wordFields(field(instr("INCLUDEPICTURE") + instr(" ") + instr("http://pixel.example.com/a.png")))).toEqual([PIXEL]);
  expect(await wordFields(field(instr('<![CDATA[ INCLUDEPICTURE "http://pixel.example.com/a.png" ]]>')))).toEqual([PIXEL]);
  // 網址由裡層的欄位拼出來：QUOTE 的引數、存檔時留下的結果，都沒有時列出指令
  const joined = (inner: string) => field(instr(' INCLUDEPICTURE "') + inner + instr('://pixel.example.com/a.png" '));
  expect(await wordFields(joined(field(instr(' QUOTE "http" '))))).toEqual([PIXEL]);
  expect(await wordFields(joined(field(instr(" DOCVARIABLE x "), "http")))).toEqual([PIXEL]);
  expect(await wordFields(joined(field(instr(" DOCVARIABLE x "))))).toEqual(['connect remote-field [INCLUDEPICTURE "://pixel.example.com/a.png"]']);
  expect(await wordFields(field(instr(' INCLUDEPICTURE "file://files.example/share/p.png" ')))).toEqual(["connect remote-field file://files.example/share/p.png"]);
  // 少了結尾的欄位、放在欄位外面的指令
  expect(await wordFields(mark("begin") + instr(' INCLUDETEXT "http://pixel.example.com/a.png" '))).toEqual([PIXEL]);
  expect(await wordFields(instr(' INCLUDEPICTURE "http://pixel.example.com/a.png" '))).toEqual([PIXEL]);
  // 本機的圖片、目錄與頁碼不列，連結列在連結
  expect(await wordFields(field(instr(' INCLUDEPICTURE "logo.png" \\d ')) + field(instr(' TOC \\o "1-3" '), "x") + field(instr(" PAGE "), "1") + field(instr(' HYPERLINK \\l "_Toc1" ')))).toEqual([]);
  expect(await wordFields(field(instr(' HYPERLINK "https://site.example.org/link" '), "x"))).toEqual(["link hyperlink https://site.example.org/link"]);
});

test("RTF：欄位包在其他欄位裡，網址由裡層的欄位拼出來", async () => {
  const items = async (body: string) => summary((await checkDocument(rtf(body), "rtf")).items);
  const quote = String.raw`{\field{\*\fldinst QUOTE "http"}{\fldrslt http}}`;
  expect(await items(String.raw`{\field{\*\fldinst INCLUDEPICTURE "${quote}://pixel.example.com/a.png"}}`)).toEqual(["connect remote-field http://pixel.example.com/a.png"]);
  expect(await items(String.raw`{\field{\*\fldinst IF 1=1 {\field{\*\fldinst DDEAUTO app topic}}}}`)).toEqual(["code dde [DDEAUTO app topic]"]);
});

test("PDF：名稱寫成 #xx（大小寫都算）的動作", async () => {
  const check = async (catalog: string, ...more: string[]) => summary((await checkDocument(rawPdf([`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, ...PDF_PAGES, ...more]), "pdf")).items);
  const URI = ["connect open-uri http://open.example.com/a"];
  expect(await check("/#4fpenAction << /S /URI /URI (http://open.example.com/a) >>")).toEqual(URI);
  expect(await check("/#4F#70enAction << /#53 /#55r#49 /URI (http://open.example.com/a) >>")).toEqual([]); // 名稱分大小寫：UrI 不是動作
  expect(await check("/#4F#70enAction << /#53 /#55R#49 /URI (http://open.example.com/a) >>")).toEqual(URI);
  expect(await check('/OpenAction << /S /#4aavaScript /#4aS (app.launchURL\\("http://js.example.com/a"\\)) >>')).toEqual(["code javascript [open]", "connect remote-other http://js.example.com/a"]);
});

test("PDF：不在頁面上的表單欄位、沒有被引用的動作、內容放在外面的串流", async () => {
  const js = '<< /S /JavaScript /JS (app.launchURL\\("http://js.example.com/a"\\)) >>';
  const field = rawPdf(["<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>", ...PDF_PAGES, `<< /FT /Tx /T (a) /Kids [<< /AA << /C ${js} >> >>] >>`]);
  expect(summary((await checkDocument(field, "pdf")).items)).toEqual(["code javascript [click]", "link hyperlink http://js.example.com/a"]);
  const image = rawPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    ...PDF_PAGES,
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /F << /FS /URL /F (http://img.example.com/i.jpg) >> /Length 0 >>\nstream\n\nendstream",
    "<< /Extra << /S /Launch /F (tool.exe) >> >>",
  ]);
  expect(summary((await checkDocument(image, "pdf")).items)).toEqual(["code launch [tool.exe]", "connect remote-image http://img.example.com/i.jpg"]);
});

test("HTML：照瀏覽器的規則讀標籤、屬性與網址", () => {
  const P = "https://p.example.com/a.gif";
  const one: [string, string][] = [
    [`<img/src="${P}">`, P],
    [`<img alt="x"src="${P}">`, P],
    [`<img src=${P}?a="b">`, `${P}?a="b"`],
    [`<img title="a>b" src="${P}">`, P],
    [`<IMG\nSRC =\n'${P}'\n>`, P],
    ['<img src="&#104;ttps://p.example.com/a.gif">', P],
    ['<img src="&#x68;ttps&colon;&sol;/p.example.com/a.gif">', P],
    ['<img src=" ht\ttps://p.exa\nmple.com/a.gif ">', P],
    ['<img src="https:/p.example.com/a.gif">', P],
    ['<img src="/\\p.example.com/a.gif">', P],
    ['<img src="https:\\\\p.example.com/a.gif">', P],
    [`<td background="${P}">`, P],
    [`<body background="${P}">`, P],
    [`<video src="a.mp4" poster="${P}">`, P],
    [`<object src="a" data="${P}">`, P],
    [`<img srcset="a.png 1x, ${P} 2x">`, P],
    [`<input type="image" src="${P}">`, P],
    ['<link rel="preconnect" href="https://p.example.com">', "https://p.example.com"],
    ['<meta http-equiv="refresh" content="0;url=//p.example.com/a.gif">', P],
    [`<meta http-equiv=refresh content="3; ${P}">`, P],
    [`<iframe srcdoc="&lt;img src=${P}&gt;">`, P],
    ['<base href="https://p.example.com/x/"><img src="../a.gif">', P],
    [`<!--[if mso]><v:fill src="${P}"/><![endif]-->`, P],
    [`<div style="background:url(${P})">`, P],
    [`<div style="background:url(&quot;${P}&quot;)">`, P],
    ['<div style="background:url(\\68ttps://p.example.com/a.gif)">', P],
    [`<div style='background:u\\72l("${P}")'>`, P],
    [`<style>div{background:image-set("${P}" 1x)}</style>`, P],
    [`<style>@import/**/"${P}";</style>`, P],
    [`<style>@import url(${P});</style>`, P],
    [`<svg><title/><image href="${P}"/></svg>`, P],
    [`<!--> <img src="${P}">`, P],
  ];
  for (const [html, url] of one) expect(remoteResources(html), html).toEqual([url]);
  // 不會載入的：註解、script 與 textarea 裡的文字、一般的連結、本機與內嵌的圖片
  for (const html of [`<!-- <img src="${P}"> -->`, `<script>var a = '<img src="${P}">';</script>`, `<textarea><img src="${P}"></textarea>`, `<a href="${P}">x</a>`, `<link rel="canonical" href="${P}">`, '<img src="a.gif">', '<img src="cid:1">', '<img src="data:image/gif;base64,AA">', `<style>/* url(x) */ a{content:"${P}"}</style>`, `text ${P} <`]) {
    expect(remoteResources(html), html).toEqual([]);
  }
  // script 之後的標籤照樣讀得到
  expect(remoteResources(`<script>if (a<b) x = "</scr";</script><img src="${P}">`)).toEqual([P]);
});

test("HTML 與 SVG：送出表單的按鈕、javascript: 連結、SVG 自己的實體與樣式表", async () => {
  const items = async (text: string, format: "html" | "svg") => summary((await checkDocument(enc.encode(text), format)).items);
  expect(await items('<form action="https://a.example.com/f"><button formaction="https://b.example.com/s" onclick="x()">', "html")).toEqual(["code javascript [<button>]", "link submit-form https://a.example.com/f", "link submit-form https://b.example.com/s"]);
  expect(await items('<a href="javascript:x()">a</a><iframe src="java\nscript:x()">', "html")).toEqual(["code javascript [<a>]", "code javascript [<iframe>]"]);
  expect(await items('<?xml-stylesheet type="text/css" href="https://s.example.com/a.css"?><svg><image href="&#x68;ttps://i.example.com/a.png"/><rect fill="url(https://f.example.com/a.svg#x)"/></svg>', "svg")).toEqual([
    "connect remote-image https://f.example.com/a.svg#x",
    "connect remote-image https://i.example.com/a.png",
    "connect remote-style https://s.example.com/a.css",
  ]);
  expect(await items('<!DOCTYPE svg [<!ENTITY h "https:"><!ENTITY u "&h;//i.example.com/a.png">]><svg><image xlink:href="&u;"/><set attributeName="href" to="https://t.example.com/b.png"/></svg>', "svg")).toEqual(["connect remote-image https://i.example.com/a.png", "connect remote-image https://t.example.com/b.png"]);
  // 開頭有內嵌 svg 的網頁仍然是網頁
  expect(sniff(enc.encode("<!DOCTYPE html><html><body><svg></svg></body></html>"))).toBe("html");
});

test("重複的內容不會讓掃描的時間成平方增加", async () => {
  const N = 400_000;
  const start = performance.now();
  for (const s of ["<a x", "<", "<title>", "<svg><title>", "<style>", "url(", "<a style='url(' ", "<!DOCTYPE", "<img srcset='a, b'>"]) remoteResources(`<svg>${s.repeat(N / s.length)}`);
  await checkDocument(enc.encode(`<svg>${"<!DOCTYPE".repeat(N / 9)}`), "svg");
  walkXml(`<r>${"<!a>".repeat(N / 4)}</r>`, () => {});
  walkXml("<a>".repeat(N / 7) + "</a>".repeat(N / 7), () => {});
  await checkDocument(rtf("{\\field{\\*\\fldinst QUOTE a".repeat(N / 40)), "rtf");
  // 成平方增加時單獨一項就要好幾十秒
  expect(performance.now() - start).toBeLessThan(8000);
});

test("清除中繼資料：寫成 CDATA 的作者一樣換掉", async () => {
  const bytes = await xlsxWith({ "xl/comments1.xml": '<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author><![CDATA[SECRET]]></author></authors></comments>' });
  const { readParts } = await import("../../src/tools/strip-metadata/package.ts");
  const parts = await readParts((await stripMetadata.run(bytes, "xlsx")).data);
  const comments = new TextDecoder().decode(parts.find((p) => p.name === "xl/comments1.xml")!.data);
  expect(comments).toContain("<author>Author</author>");
  expect(comments).not.toContain("SECRET");
});

test("PDF：被後面同號的物件蓋掉的動作另外列出，跟現在這一版相同的與舊的連結不列", async () => {
  const clean = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
  // 後面再放一份同號的目錄，交互參照表指到前面那一份
  const shadow = (catalog: string, ...more: string[]) => {
    const text = new TextDecoder("latin1").decode(rawPdf([`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, ...PDF_PAGES, ...more]));
    return enc.encode(text.replace("xref\n0", `${clean}xref\n0`));
  };
  const check = async (bytes: Uint8Array) => await checkDocument(bytes, "pdf");
  const uri = await check(shadow("/OpenAction << /S /URI /URI (http://open.example.com/a) >>"));
  expect(uri.items).toEqual([{ kind: "replaced", code: "open-uri", url: "http://open.example.com/a" }]);
  expect(summarizeCheck(uri)).toEqual({ connect: 0, code: 0, incomplete: true });
  expect(summary((await check(shadow('/OpenAction 4 0 R', '<< /S /JavaScript /JS (app.launchURL\\("http://js.example.com/a"\\)) >>'))).items)).toEqual(["code javascript [click]", "link hyperlink http://js.example.com/a", "replaced remote-other http://js.example.com/a"]);
  // 動作沒有變的不重複列，舊的連結不列
  const same = "/OpenAction << /S /URI /URI (http://open.example.com/a) >>";
  const text = new TextDecoder("latin1").decode(rawPdf([`<< /Type /Catalog /Pages 2 0 R ${same} >>`, ...PDF_PAGES])).replace("xref\n0", `1 0 obj\n<< /Type /Catalog /Pages 2 0 R ${same} >>\nendobj\nxref\n0`);
  expect(summary((await check(enc.encode(text))).items)).toEqual(["connect open-uri http://open.example.com/a"]);
  expect((await check(shadow("/Extra << /S /URI /URI (http://old.example.com/) >>"))).items).toEqual([]);
});

test("SVG 自己定義的實體展開之後太長，標成沒有完整檢查", async () => {
  const entity = "x".repeat(4000);
  const svg = `<svg><image href="https://a.example/1.png"/><text a="${"&e;".repeat(3000)}"/></svg>`;
  const check = await checkDocument(new TextEncoder().encode(`<!DOCTYPE svg [<!ENTITY e "${entity}">]>${svg}`), "svg");
  expect(check.partial).toBe("broken");
  expect(check.items.map((i) => i.url)).toEqual(["https://a.example/1.png"]);
});

test("很長的 <base href> 只留主機，相對路徑仍然列得出連到哪裡", async () => {
  const html = `<base href="https://track.example/${"a".repeat(5000)}/"><img src="p.png">`;
  const { items } = await checkDocument(new TextEncoder().encode(html), "html");
  expect(items.map((i) => i.url)).toEqual(["https://track.example/p.png"]);
});
