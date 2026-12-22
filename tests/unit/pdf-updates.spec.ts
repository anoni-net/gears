import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject, PDFRef, PDFString } from "pdf-lib";
import { examine } from "../../src/tools/verify/examine.ts";
import { verifyPdfSignature } from "../../src/tools/verify/pdf-signature.ts";
import { summarize } from "../../src/tools/verify/summary.ts";
import { PADES } from "../global-setup.ts";
import { appendUpdate } from "../helpers/pdf-incremental.ts";
import { STAMP_DICT, TIME_STAMPING, fillTimestamp, makeCert, signedPdf } from "../helpers/signed-pdf.ts";

// 簽完之後的增量更新是不是只加入驗證用的資料（src/tools/verify/pdf-updates.ts）。
// 每個測試在簽好的 PDF 後面接一次增量更新，看查證會不會列「簽章之後還有修改」

const day = 86_400_000;
const now = Date.now();

async function signed() {
  const root = await makeCert({ cn: "Gears Test Root", ca: true, serial: 1, from: new Date(now - 3650 * day), to: new Date(now + 3650 * day) });
  const leaf = await makeCert({ cn: "測試簽署人", issuer: root, serial: 2, from: new Date(now - day), to: new Date(now + 365 * day) });
  const bytes = await signedPdf(leaf);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  // pdf-lib 把頁面的 /Contents 寫成陣列
  const contents = doc.getPage(0).node.get(PDFName.of("Contents"));
  const contentRef = (contents instanceof PDFArray ? contents.get(0) : contents) as PDFRef;
  return { bytes, doc, catalogRef: doc.context.trailerInfo.Root as PDFRef, pageRef: doc.getPage(0).ref, contentRef, next: doc.context.largestObjectNumber + 1 };
}

const stream = (text: string) => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
// 看起來像憑證的 DER：SEQUENCE，長度跟內容相符。只看結構，不驗證內容
const DER = "0\x0bcertificate";
const XMP = "<< /Type /Metadata /Subtype /XML /Length 23 >>\nstream\n<x:xmpmeta></x:xmpmeta>\nendstream";
const FAKE = stream("BT /F1 14 Tf 20 100 Td (Changed contract) Tj ET");

async function check(bytes: Uint8Array) {
  const ev = await examine(bytes, "pdf");
  const sig = ev.signatures[0]!;
  const warnings = summarize([{ index: 1, name: "a.pdf", format: "pdf", size: bytes.length, evidence: ev }]).warnings.map((w) => w.code);
  return { sig, warnings };
}

test("簽完之後只加上 /DSS：不列簽章之後還有修改", async () => {
  const s = await signed();
  const cert = s.next;
  const dss = s.next + 1;
  s.doc.catalog.set(PDFName.of("DSS"), PDFRef.of(dss));
  s.doc.catalog.set(PDFName.of("Extensions"), s.doc.context.obj({ ESIC: { BaseVersion: PDFName.of("1.7"), ExtensionLevel: 1 } }));
  const bytes = await appendUpdate(s.bytes, [
    [cert, stream(DER)],
    [dss, `<< /Certs [${cert} 0 R] /VRI << /ABCDEF << /Cert [${cert} 0 R] >> >> >>`],
    [s.catalogRef.objectNumber, s.doc.catalog.toString()],
  ]);
  const { sig, warnings } = await check(bytes);
  expect(sig.coversWhole).toBe(false);
  expect(sig.later).toEqual({ validationOnly: true, metadata: false });
  expect(warnings).not.toContain("signed-then-modified");
});

test("加上 /DSS 時一併更新 XMP：算驗證資料，另外標出中繼資料有更新", async () => {
  const s = await signed();
  const dss = s.next;
  const xmp = s.next + 1;
  s.doc.catalog.set(PDFName.of("DSS"), PDFRef.of(dss));
  s.doc.catalog.set(PDFName.of("Metadata"), PDFRef.of(xmp));
  const bytes = await appendUpdate(s.bytes, [
    [dss, "<< /Certs [] >>"],
    [xmp, XMP],
    [s.catalogRef.objectNumber, s.doc.catalog.toString()],
  ]);
  const { sig } = await check(bytes);
  expect(sig.later).toEqual({ validationOnly: true, metadata: true });
  const { traceLines } = await import("../../src/ui/verify-report.ts");
  const lines = traceLines({ ...(await examine(bytes, "pdf")) }).join("\n");
  expect(lines).toContain("簽完之後只加入了日後驗證簽章用的資料（長期驗證資料）與文件時間戳記，簽署的內容沒有改變（只讀出檔案裡寫的資訊，沒有驗證簽章與簽署者的身分）");
  expect(lines).toContain("簽完之後加入長期驗證資料的那次存檔，也改了文件的中繼資料");
});

// 簽完之後加上文件時間戳記。field 是簽章欄位多寫的內容，extra 是同一次更新裡另外的物件
async function stamped(opts: { rect?: string; field?: string; extra?: (next: number) => [number, string][]; form?: (next: number) => Record<string, PDFObject>; dict?: string; eku?: string[]; wrong?: boolean } = {}) {
  const s = await signed();
  const tsa = await makeCert({ cn: "Gears Test TSA", serial: 9, eku: opts.eku ?? [TIME_STAMPING], from: new Date(now - day), to: new Date(now + day) });
  const [sigDict, widget] = [s.next, s.next + 1];
  s.doc.catalog.set(PDFName.of("AcroForm"), s.doc.context.obj({ Fields: [PDFRef.of(widget)], SigFlags: 3 }));
  const form = s.doc.catalog.lookup(PDFName.of("AcroForm"), PDFDict);
  for (const [k, v] of Object.entries(opts.form?.(s.next + 2) ?? {})) form.set(PDFName.of(k), v);
  const page = s.doc.getPage(0).node;
  page.set(PDFName.of("Annots"), s.doc.context.obj([PDFRef.of(widget)]));
  const bytes = await appendUpdate(s.bytes, [
    ...(opts.extra?.(s.next + 2) ?? []),
    [widget, `<< /Type /Annot /Subtype /Widget /FT /Sig /T (Timestamp) /V ${sigDict} 0 R /Rect ${opts.rect ?? "[0 0 0 0]"} /P ${s.pageRef.toString()} ${opts.field ?? ""} >>`],
    [s.catalogRef.objectNumber, s.doc.catalog.toString()],
    [s.pageRef.objectNumber, page.toString()],
    [sigDict, opts.dict ?? STAMP_DICT],
  ]);
  const filled = opts.dict ? bytes : await fillTimestamp(bytes, tsa, { wrong: opts.wrong });
  const ev = await examine(filled, "pdf");
  const warnings = summarize([{ index: 1, name: "a.pdf", format: "pdf", size: filled.length, evidence: ev }]).warnings.map((w) => w.code);
  return { later: ev.signatures.find((x) => x.subFilter !== "ETSI.RFC3161")!.later, warnings };
}

test("文件時間戳記：簽章欄位加進 /AcroForm 與頁面的 /Annots", async () => {
  const { later, warnings } = await stamped();
  expect(later).toEqual({ validationOnly: true, metadata: false });
  expect(warnings).not.toContain("signed-then-modified");
});

test("文件時間戳記的欄位帶著空的外觀：照樣只算驗證資料", async () => {
  const form = "<< /Type /XObject /Subtype /Form /BBox [0 0 0 0] /Length 9 >>\nstream\n% DSBlank\nendstream";
  const { later } = await stamped({ field: `/AP << /N ${(await signed()).next + 2} 0 R >>`, extra: (n) => [[n, form]] });
  expect(later?.validationOnly).toBe(true);
});

test("各種工具加欄位的寫法：預設字型、空的 /DR、沒人指到的物件，照樣只算驗證資料", async () => {
  const { later } = await stamped({
    field: "/DR << >>",
    form: (n) => ({ DA: PDFString.of("/Helv 0 Tf 0 g"), DR: PDFRef.of(n) }),
    extra: (n) => [
      [n, `<< /Font << /Helv ${n + 1} 0 R >> >>`],
      [n + 1, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"],
      [n + 2, "<< /Type /Font >>"],
    ],
  });
  expect(later).toEqual({ validationOnly: true, metadata: false });
  // 換過字元對應的字型會影響原本的欄位
  const remapped = await stamped({
    form: (n) => ({ DR: PDFRef.of(n) }),
    extra: (n) => [[n, "<< /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Differences [49 /nine] >> >> >> >>"]],
  });
  expect(remapped.later?.validationOnly).toBe(false);
});

test("文件目錄寫成新的物件：內容相同就算驗證資料，換掉頁面就不算", async () => {
  const s = await signed();
  const [root, dss, pages] = [s.next, s.next + 1, s.next + 2];
  s.doc.catalog.set(PDFName.of("DSS"), PDFRef.of(dss));
  const same = await appendUpdate(s.bytes, [[root, s.doc.catalog.toString()], [dss, "<< /Certs [] >>"]], { root: `${root} 0 R` });
  expect((await check(same)).sig.later?.validationOnly).toBe(true);
  s.doc.catalog.set(PDFName.of("Pages"), PDFRef.of(pages));
  const other = await appendUpdate(s.bytes, [[root, s.doc.catalog.toString()], [dss, "<< /Certs [] >>"], [pages, "<< /Type /Pages /Kids [] /Count 0 >>"]], { root: `${root} 0 R` });
  expect((await check(other)).sig.later?.validationOnly).toBe(false);
});

test("文件時間戳記的欄位看得見、時間戳記是假的或對不上：列簽章之後還有修改", async () => {
  const next = (await signed()).next + 2;
  const form = "<< /Type /XObject /Subtype /Form /BBox [0 0 300 200] /Length 19 >>\nstream\n1 g 0 0 300 200 re f\nendstream";
  const cases: Parameters<typeof stamped>[0][] = [
    { rect: "[0 0 300 200]" },
    { rect: "[0 0 300 200]", field: `/AP << /N ${next} 0 R >>`, extra: (n) => [[n, form]] },
    { field: `/AP << /N ${next} 0 R >>`, extra: (n) => [[n, form]] },
    { field: "/A << /S /JavaScript /JS (app.alert\\(1\\)) >>" },
    { field: "/MK << /BG [1 1 1] /CA (Paid) >>" },
    { dict: "<< /Type /DocTimeStamp /Filter /Adobe.PPKLite /SubFilter /ETSI.RFC3161 /ByteRange [0 0 0 0] /Contents <00> >>" },
    { dict: "<< /Type /DocTimeStamp /Filter /Adobe.PPKLite /SubFilter /ETSI.RFC3161 >>" },
    { wrong: true },
  ];
  for (const c of cases) {
    const { later, warnings } = await stamped(c);
    expect(later?.validationOnly, JSON.stringify(c)).toBe(false);
    // 時間戳記涵蓋到檔案結尾，不代表簽署者簽過後來加入的內容
    expect(warnings, JSON.stringify(c)).toContain("signed-then-modified");
  }
});

test("簽完之後改了頁面的內容：列簽章之後還有修改", async () => {
  const s = await signed();
  const bytes = await appendUpdate(s.bytes, [[s.contentRef.objectNumber, stream("BT /F1 14 Tf 20 100 Td (Changed contract) Tj ET")]]);
  const { sig, warnings } = await check(bytes);
  expect(sig.later?.validationOnly).toBe(false);
  expect(warnings).toContain("signed-then-modified");
});

test("簽完之後加了一般的註解：不算驗證資料", async () => {
  const s = await signed();
  const note = s.next;
  const page = s.doc.getPage(0).node;
  page.set(PDFName.of("Annots"), s.doc.context.obj([PDFRef.of(note)]));
  const bytes = await appendUpdate(s.bytes, [
    [note, "<< /Type /Annot /Subtype /FreeText /Rect [20 20 200 60] /Contents (Paid) /DA (/Helv 12 Tf 0 g) >>"],
    [s.pageRef.objectNumber, page.toString()],
  ]);
  expect((await check(bytes)).sig.later?.validationOnly).toBe(false);
});

test("把頁面的內容掛到 /DSS 底下再改掉：不算驗證資料", async () => {
  const s = await signed();
  const dss = s.next;
  s.doc.catalog.set(PDFName.of("DSS"), PDFRef.of(dss));
  const bytes = await appendUpdate(s.bytes, [
    [dss, `<< /Certs [${s.contentRef.toString()}] >>`],
    [s.catalogRef.objectNumber, s.doc.catalog.toString()],
    [s.contentRef.objectNumber, stream("BT /F1 14 Tf 20 100 Td (Changed contract) Tj ET")],
  ]);
  expect((await check(bytes)).sig.later?.validationOnly).toBe(false);
});

test("文件目錄加上其他的鍵：不算驗證資料", async () => {
  const s = await signed();
  const dss = s.next;
  s.doc.catalog.set(PDFName.of("DSS"), PDFRef.of(dss));
  s.doc.catalog.set(PDFName.of("OpenAction"), s.doc.context.obj({ S: PDFName.of("JavaScript"), JS: "app.alert(1)" }));
  const bytes = await appendUpdate(s.bytes, [
    [dss, "<< /Certs [] >>"],
    [s.catalogRef.objectNumber, s.doc.catalog.toString()],
  ]);
  expect((await check(bytes)).sig.later?.validationOnly).toBe(false);
});

// 既有的物件換了用途：頁面用到的物件不能當成中繼資料、文件資訊或驗證資料改掉
test("把 /Metadata 或 /Info 指到頁面用到的物件再改掉：不算只更新中繼資料", async () => {
  const s = await signed();
  const num = s.contentRef.objectNumber;
  s.doc.catalog.set(PDFName.of("Metadata"), s.contentRef);
  const xml = "BT /F1 14 Tf 20 100 Td (Changed contract) Tj ET";
  for (const body of [FAKE, `<< /Type /Metadata /Subtype /XML /Length ${xml.length} >>\nstream\n${xml}\nendstream`]) {
    const bytes = await appendUpdate(s.bytes, [[num, body], [s.catalogRef.objectNumber, s.doc.catalog.toString()]]);
    expect((await check(bytes)).sig.later).toEqual({ validationOnly: false, metadata: false });
  }
  const info = await appendUpdate(s.bytes, [[num, FAKE]], { info: s.contentRef.toString() });
  expect((await check(info)).sig.later).toEqual({ validationOnly: false, metadata: false });
  // 頁面本身也一樣
  const page = await appendUpdate(s.bytes, [[s.pageRef.objectNumber, "<< /Title (Paid) >>"]], { info: s.pageRef.toString() });
  expect((await check(page)).sig.later?.validationOnly).toBe(false);
});

test("只更新文件資訊：算驗證資料，另外標出中繼資料有更新", async () => {
  const s = await signed();
  const bytes = await appendUpdate(s.bytes, [[s.next, "<< /Producer (Signer 2) /ModDate (D:20261201000000Z) >>"]], { info: `${s.next} 0 R` });
  expect((await check(bytes)).sig.later).toEqual({ validationOnly: true, metadata: true });
});

test("/DSS 底下放了不是驗證資料的東西：列簽章之後還有修改", async () => {
  const s = await signed();
  const [cert, dss] = [s.next, s.next + 1];
  s.doc.catalog.set(PDFName.of("DSS"), PDFRef.of(dss));
  const root: [number, string] = [s.catalogRef.objectNumber, s.doc.catalog.toString()];
  const cases: [string, string][] = [
    [FAKE, `<< /Certs [${cert} 0 R] >>`], // 內容不是 DER
    ["<< /Type /Page >>", `<< /Certs [${cert} 0 R] >>`],
    [stream(DER), `<< /Certs [] /Extra ${cert} 0 R >>`],
    [stream(DER), `<< /VRI << /AB << /Cert [] /Extra ${cert} 0 R >> >> >>`],
    [`<< /Length ${DER.length} /Resources ${s.pageRef.toString()} >>\nstream\n${DER}\nendstream`, `<< /Certs [${cert} 0 R] >>`],
  ];
  for (const [value, dict] of cases) {
    const bytes = await appendUpdate(s.bytes, [[cert, value], [dss, dict], root]);
    expect((await check(bytes)).sig.later?.validationOnly, dict).toBe(false);
  }
});

test("舊版已經指到還不存在的編號，簽完之後才補上那個物件：列簽章之後還有修改", async () => {
  // 頁面的 /Contents 在簽署時就多指了一個不存在的物件
  const root = await makeCert({ cn: "Gears Test Root", ca: true, serial: 1, from: new Date(now - day), to: new Date(now + day) });
  const missing = 40;
  const bytes = await signedPdf(root, { prepare: (doc) => doc.catalog.set(PDFName.of("Hidden"), PDFRef.of(missing)) });
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const dss = 41;
  doc.catalog.set(PDFName.of("DSS"), PDFRef.of(dss));
  const update = (num: number) => appendUpdate(bytes, [[num, stream(DER)], [dss, `<< /Certs [${num} 0 R] >>`], [(doc.context.trailerInfo.Root as PDFRef).objectNumber, doc.catalog.toString()]]);
  expect((await check(await update(missing))).sig.later?.validationOnly).toBe(false);
  expect((await check(await update(42))).sig.later?.validationOnly).toBe(true);
});

test("只改交互參照表：物件被標成空的、換到別的位置，列簽章之後還有修改", async () => {
  const s = await signed();
  const num = s.contentRef.objectNumber;
  // 位置指到簽署時就在檔案裡的另一個物件，或同一次更新裡先寫的那一份
  const other = new TextDecoder("latin1").decode(s.bytes).indexOf(`${s.pageRef.objectNumber} 0 obj`);
  for (const entry of [[num, 0, "f"], [num, other, "n"], [s.next + 5, other, "n"]] as [number, number, "n" | "f"][]) {
    expect((await check(await appendUpdate(s.bytes, [], { entries: [entry] }))).sig.later?.validationOnly, entry.join()).toBe(false);
  }
  // 沒有改到任何東西的更新照樣通過
  expect((await check(await appendUpdate(s.bytes, []))).sig.later).toEqual({ validationOnly: true, metadata: false });
});

test("改了內容、又把原本的內容再寫一次放在後面：照交互參照表讀，列簽章之後還有修改", async () => {
  const s = await signed();
  const num = s.contentRef.objectNumber;
  const changed = await appendUpdate(s.bytes, [[num, FAKE]]);
  const at = new TextDecoder("latin1").decode(changed).lastIndexOf(`${num} 0 obj`);
  const original = s.doc.context.lookup(s.contentRef)!.toString();
  const bytes = await appendUpdate(changed, [[num, original]], { entries: [[num, at, "n"]] });
  expect((await check(bytes)).sig.later?.validationOnly).toBe(false);
});

test("字典裡有重複的鍵：每個閱讀器取的不一定相同，列簽章之後還有修改", async () => {
  const s = await signed();
  const page = s.doc.getPage(0).node.toString();
  const bytes = await appendUpdate(s.bytes, [[s.pageRef.objectNumber, page.replace("<<", `<<\n/Contents ${s.catalogRef.toString()}`)]]);
  expect((await check(bytes)).sig.later?.validationOnly).toBe(false);
});

test("/AcroForm 換成指到既有的另一個物件再改掉：列簽章之後還有修改", async () => {
  const s = await signed();
  const font = s.doc.context.enumerateIndirectObjects().find(([, o]) => o.toString().includes("/Font") && !o.toString().includes("/Page"))![0];
  s.doc.catalog.set(PDFName.of("AcroForm"), font);
  const bytes = await appendUpdate(s.bytes, [[font.objectNumber, "<< /Fields [] /SigFlags 3 >>"], [s.catalogRef.objectNumber, s.doc.catalog.toString()]]);
  expect((await check(bytes)).sig.later?.validationOnly).toBe(false);
});

// pyHanko 簽出來的檔案（tests/global-setup.ts 產生）：四層驗證都要通過，簽完之後加上的 /DSS 與文件時間戳記不算修改
for (const kind of ["lt", "lta"] as const) {
  test(`pyHanko 的 PAdES B-${kind.toUpperCase()}`, async () => {
    test.skip(!existsSync(PADES[kind]), "沒有 pyHanko 產生的測試檔");
    const bytes = new Uint8Array(readFileSync(PADES[kind]));
    const ev = await examine(bytes, "pdf");
    expect(ev.dss?.crls).toHaveLength(1);
    const trust = { roots: [new Uint8Array(readFileSync(PADES.root))], intermediates: [] };
    const [sig, stamp] = ev.signatures;
    const result = await verifyPdfSignature(bytes, { subFilter: sig!.subFilter, byteRange: sig!.byteRange!, contents: sig!.contents!, dss: ev.dss }, trust);
    expect(result).toMatchObject({ kind: "signature", integrity: "intact", signature: "valid", chain: "trusted", revocation: { status: "good", source: "crl" } });
    expect(result.timestamp).toMatchObject({ imprint: "match", signature: "valid", chain: "trusted" });
    if (kind === "lta") {
      expect(stamp!.subFilter).toBe("ETSI.RFC3161");
      const doc = await verifyPdfSignature(bytes, { subFilter: stamp!.subFilter, byteRange: stamp!.byteRange!, contents: stamp!.contents!, dss: ev.dss }, trust);
      expect(doc).toMatchObject({ kind: "document", integrity: "intact", signature: "valid", chain: "trusted" });
    }
    for (const s of ev.signatures) expect(s.later?.validationOnly).toBe(true);
    expect(summarize([{ index: 1, name: "a.pdf", format: "pdf", size: bytes.length, evidence: ev }]).warnings.map((w) => w.code)).not.toContain("signed-then-modified");
  });
}
