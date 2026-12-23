import { deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { concat } from "../../src/core/bytes.ts";
import { ToolError } from "../../src/core/tool.ts";
import { checkDocument } from "../../src/tools/doc-check/index.ts";
import { pageCount } from "../../src/tools/pdf-pages/index.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import * as lib from "../../src/tools/strip-metadata/pdf-lib.ts";
import { examine } from "../../src/tools/verify/examine.ts";

// 內容異常的 PDF 要很快讀完或當成壞的，不能把分頁的記憶體用完（src/tools/strip-metadata/pdf-lib.ts）

const b = (text: string) => new TextEncoder().encode(text);
const HEAD = "%PDF-1.7\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>\nendobj\n";
const TAIL = "trailer\n<</Root 1 0 R/Size 9>>\nstartxref\n0\n%%EOF\n";

const stream = (num: number, dict: string, data: Uint8Array) =>
  concat([b(`${num} 0 obj\n<<${dict}/Length ${data.length}>>\nstream\n`), data, b("\nendstream\nendobj\n")]);
const pdf = (...parts: Uint8Array[]) => concat([b(HEAD), ...parts, b(TAIL)]);

const load = (bytes: Uint8Array) => lib.PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: lib.ParseSpeeds.Fastest });
const quick = async (run: () => Promise<unknown>, limit = 5000) => {
  const from = performance.now();
  await run();
  expect(performance.now() - from).toBeLessThan(limit);
};

test("物件串流與交互參照串流的 PDF 照常讀取，物件一個不少", async () => {
  const doc = await lib.PDFDocument.create();
  for (let i = 0; i < 40; i++) doc.addPage([100 + i, 100]).drawText(`page ${i}`);
  doc.setTitle("標題");
  const packed = await doc.save({ useObjectStreams: true });
  const plain = await doc.save({ useObjectStreams: false });
  const [a, c] = [await load(packed), await load(plain)];
  expect(a.getPageCount()).toBe(40);
  expect(a.getTitle()).toBe("標題");
  expect(a.getPage(39).getWidth()).toBe(139);
  expect(a.context.enumerateIndirectObjects()).toHaveLength(c.context.enumerateIndirectObjects().length);
});

test("交互參照串流宣告的筆數跟內容對不上，不照宣告的數字配置", async () => {
  const xref = stream(9, "/Type/XRef/Root 1 0 R/W[1 2 1]/Size 900000000/Index[0 900000000]", new Uint8Array(8));
  const bytes = pdf(xref);
  await quick(async () => {
    expect(await pageCount(bytes)).toBe(1);
    await stripMetadata.inspect(bytes, "pdf");
    await stripMetadata.run(bytes, "pdf");
    expect((await checkDocument(bytes, "pdf")).partial).toBeUndefined();
    await examine(bytes, "pdf");
  });
});

test("物件串流解開之後超過上限，整份檔案當成壞的，不當成少了一個物件", async () => {
  const data = deflateSync(new Uint8Array(80 * 1024 * 1024).fill(0x20));
  const bytes = pdf(stream(9, "/Type/ObjStm/N 1/First 4/Filter/FlateDecode", data));
  await quick(async () => {
    await expect(load(bytes)).rejects.toThrow(lib.PdfLimitError);
    await expect(stripMetadata.run(bytes, "pdf")).rejects.toThrow(ToolError);
    expect((await checkDocument(bytes, "pdf")).partial).toBe("broken");
  });
});

test("物件串流裡好幾個物件指到同一段，當成壞的", async () => {
  const count = 2000;
  const index = Array.from({ length: count }, (_, i) => `${10 + i} 0`).join(" ") + " ";
  const body = `[${"1 ".repeat(100_000)}]`;
  const bytes = pdf(stream(9, `/Type/ObjStm/N ${count}/First ${index.length}`, b(index + body)));
  await quick(() => expect(load(bytes)).rejects.toThrow(lib.PdfLimitError));
});

test("單一串流解開之後有上限，正常大小的照常解開", async () => {
  const doc = await load(pdf(
    stream(8, "/Filter/FlateDecode", deflateSync(new Uint8Array(20 * 1024 * 1024))),
    stream(9, "/Filter[/FlateDecode/FlateDecode]", deflateSync(deflateSync(new Uint8Array(200 * 1024 * 1024)))),
  ));
  const decode = (num: number) => lib.decodePDFRawStream(doc.context.lookup(lib.PDFRef.of(num)) as lib.PDFRawStream).decode();
  expect(decode(8)).toHaveLength(20 * 1024 * 1024);
  expect(() => decode(9)).toThrow(lib.PdfLimitError);
});

test("物件之間有很長的雜訊、串流的長度是負數，不會停住", async () => {
  const cases = {
    數字: pdf(b("7".repeat(300_000)), b("\n")),
    註解: pdf(b("1 %".repeat(100_000)), b("\n")),
    負數的長度: concat([b(`${HEAD}4 0 obj\nendstream\nendobj\n5 0 obj\n<</Length -70>>\nstream\nx\nendstream\nendobj\n`), b(TAIL)]),
  };
  for (const bytes of Object.values(cases)) await quick(() => load(bytes).catch(() => undefined));
});

test("查證只把完整的存檔結尾算成一個版本", async () => {
  const bytes = concat([b(HEAD), b(TAIL), b("%%EOF\n".repeat(3000)), b(`4 0 obj\n<<>>\nendobj\n${TAIL}`)]);
  await quick(async () => expect((await examine(bytes, "pdf")).revisions).toEqual([HEAD.length + TAIL.length]));
});
