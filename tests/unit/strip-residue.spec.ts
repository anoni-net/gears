import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { concat } from "../../src/core/bytes.ts";
import { writeZip } from "../../src/core/zip.ts";
import { exifFindings, parseExif } from "../../src/tools/strip-metadata/exif.ts";
import { rebuildExif } from "../../src/tools/redact/keep-exif.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import { readParts } from "../../src/tools/strip-metadata/package.ts";
import { HEVC_DATA, buildTiff, bytes, contains, heifBox, syntheticHeif } from "../helpers/fixtures.ts";
import { syntheticMp4 } from "../helpers/media.ts";
import { rawPdf } from "../helpers/tracked-docs.ts";

// 清除之後不能還留在檔案裡的內容。讀者自己的檔案剛好長這樣就會遇到

const codes = (items: { code: string }[]) => items.map((i) => i.code);
const u16 = (n: number) => new Uint8Array([n >> 8, n & 0xff]);
const u32 = (n: number) => new Uint8Array([n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
const full = (type: string, version: number, ...payload: Uint8Array[]) => heifBox(type, new Uint8Array([version, 0, 0, 0]), ...payload);

test("HEIC：動態照片的影片、不認得的 box 與檔尾的資料都清掉，影像不動", async () => {
  const video = heifBox("mpvd", syntheticMp4());
  const input = concat([syntheticHeif(), heifBox("free", bytes("STALE-DATA")), video, heifBox("sefd", bytes("SECRET-MCC-CODE")), heifBox("abcd", bytes("SECRET-VENDOR"))]);
  const found = await stripMetadata.inspect(input, "heic");
  expect(found.filter((f) => f.code === "trailer")).toEqual([{ code: "trailer" }]);
  expect(found.find((f) => f.code === "other")?.value).toContain("SECRET-VENDOR");

  const { data, report } = await stripMetadata.run(input, "heic");
  expect(codes(report.removed)).toEqual(expect.arrayContaining(["exif", "xmp", "trailer", "other"]));
  // 改成同樣長度的 free，位移不變
  expect(data.length).toBe(input.length);
  expect(contains(data, new TextDecoder().decode(HEVC_DATA))).toBe(true);
  for (const gone of ["mpvd", "sefd", "STALE-DATA", "SECRET-MCC-CODE", "SECRET-VENDOR", "SECRET-MODEL", "SECRET-GPS-1"]) expect(contains(data, gone), gone).toBe(false);
  expect(await stripMetadata.inspect(data, "heic")).toEqual([]);

  // 最後一個 box 之後不是 box 的資料
  const tail = concat([syntheticHeif(), bytes("SECRET-TAIL-DATA-NOT-A-BOX")]);
  expect(codes(await stripMetadata.inspect(tail, "heic"))).toContain("trailer");
  const cut = await stripMetadata.run(tail, "heic");
  expect(cut.data.length).toBe(syntheticHeif().length);
  expect(contains(cut.data, "SECRET-TAIL")).toBe(false);
});

// meta 在 mdat 後面的 HEIF，方便加 item 與屬性。items 是 [類型的寫法, 資料]
function heifWith(items: { infe: Uint8Array; data: Uint8Array }[], properties: Uint8Array[] = [], where: "mdat" | "abcd" = "mdat") {
  const ftyp = heifBox("ftyp", bytes("heic"), u32(0), bytes("mif1heic"));
  const image = { infe: full("infe", 2, u16(1), u16(0), bytes("hvc1\0")), data: HEVC_DATA };
  const all = [image, ...items];
  let at = ftyp.length + 8;
  const entries = all.map(({ data }, i) => {
    const entry = concat([u16(i + 1), u16(0), u16(1), u32(at), u32(data.length)]);
    at += data.length;
    return entry;
  });
  const meta = full(
    "meta",
    0,
    full("hdlr", 0, u32(0), bytes("pict"), new Uint8Array(13)),
    full("pitm", 0, u16(1)),
    full("iinf", 0, u16(all.length), ...all.map((i) => i.infe)),
    full("iloc", 0, u16(0x4400), u16(all.length), ...entries),
    heifBox("iprp", heifBox("ipco", ...properties)),
    heifBox("uuid", new Uint8Array(16).fill(7), bytes("SECRET-META-UUID")),
  );
  return concat([ftyp, heifBox(where, ...all.map((i) => i.data)), meta]);
}

test("HEIC：舊版寫法的 XMP、其他描述用的 item 與屬性也清掉", async () => {
  const xmp = bytes('<x:xmpmeta xmlns:x="adobe:ns:meta/">SECRET-XMP-V0 and some padding to make it long</x:xmpmeta>');
  const input = heifWith(
    [
      { infe: full("infe", 0, u16(2), u16(0), bytes("\0application/rdf+xml\0")), data: xmp },
      { infe: full("infe", 2, u16(3), u16(0), bytes("mime\0application/json\0")), data: bytes('{"owner":"SECRET-JSON"}') },
    ],
    [heifBox("ispe", new Uint8Array(12)), full("udes", 0, bytes("en\0SECRET-DESCRIPTION\0\0\0")), full("crtt", 0, new Uint8Array(8).fill(9))],
  );
  expect(codes(await stripMetadata.inspect(input, "heic"))).toEqual(expect.arrayContaining(["xmp", "other"]));
  const { data } = await stripMetadata.run(input, "heic");
  for (const gone of ["SECRET-XMP-V0", "SECRET-JSON", "SECRET-DESCRIPTION", "SECRET-META-UUID"]) expect(contains(data, gone), gone).toBe(false);
  // 影像用順序指到屬性，屬性的類型與位置不變
  for (const kept of ["udes", "ispe", new TextDecoder().decode(HEVC_DATA)]) expect(contains(data, kept), kept).toBe(true);
  expect(data.length).toBe(input.length);
  expect(await stripMetadata.inspect(data, "heic")).toEqual([]);
});

test("HEIC：影像資料放在不認得的 box 裡時停下來，不交出打不開的照片", async () => {
  await expect(stripMetadata.run(heifWith([], [], "abcd"), "heic")).rejects.toMatchObject({ reason: "unsupported" });
});

const RELS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships/metadata";
const xml = (text: string) => bytes(`<?xml version="1.0" encoding="UTF-8"?>${text}`);

test("Office：屬性、縮圖與自訂資料照關聯與類型找，不照檔名", async () => {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": xml(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="psmdcp" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/x/app.dat" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/><Override PartName="/x/more.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>',
    ),
    "_rels/.rels": xml(
      `<Relationships ${RELS}><Relationship Id="r1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="${PKG}/core-properties" Target="/package/services/metadata/core-properties/abc123.psmdcp"/><Relationship Id="r3" Type="${R}/extended-properties" Target="x/app.dat"/><Relationship Id="r4" Type="${R}/custom-properties" Target="x/more.xml"/><Relationship Id="r5" Type="${PKG}/thumbnail" Target="x/Preview.png"/></Relationships>`,
    ),
    "word/document.xml": xml('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>VISIBLE</w:t></w:r></w:p></w:body></w:document>'),
    "word/_rels/document.xml.rels": xml(`<Relationships ${RELS}><Relationship Id="r1" Type="${R}/customXml" Target="../data/one.xml"/><Relationship Id="r2" Type="http://schemas.microsoft.com/office/2011/relationships/people" Target="team.xml"/></Relationships>`),
    "data/one.xml": xml("<a>SECRET-CUSTOM-XML</a>"),
    "data/_rels/one.xml.rels": xml(`<Relationships ${RELS}><Relationship Id="r1" Type="${R}/customXmlProps" Target="props.xml"/></Relationships>`),
    "word/team.xml": xml("<people>SECRET-PEOPLE</people>"),
    "package/services/metadata/core-properties/abc123.psmdcp": xml(
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>SECRET-CREATOR</dc:creator><cp:lastModifiedBy>SECRET-EDITOR</cp:lastModifiedBy></cp:coreProperties>',
    ),
    "x/app.dat": xml('<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>SECRET-COMPANY</Company></Properties>'),
    "x/more.xml": xml("<Properties>SECRET-CUSTOM-PROP</Properties>"),
    "x/preview.png": bytes("SECRET-THUMBNAIL"),
  };
  const input = await writeZip(Object.entries(files).map(([name, data]) => ({ name, data, compress: true })));
  const found = await stripMetadata.inspect(input, "docx");
  expect(found.find((f) => f.code === "owner")?.value).toBe("SECRET-CREATOR、SECRET-EDITOR、SECRET-COMPANY");
  expect(codes(found)).toEqual(expect.arrayContaining(["thumbnail", "other"]));

  const { data, report } = await stripMetadata.run(input, "docx");
  expect(codes(report.removed)).toEqual(expect.arrayContaining(["doc-properties", "doc-custom", "doc-thumbnail", "doc-authors"]));
  const parts = await readParts(data);
  const all = parts.map((p) => `${p.name}\n${new TextDecoder().decode(p.data)}`).join("\n");
  expect(all).toContain("VISIBLE");
  expect(all).not.toContain("SECRET");
  // 指向拿掉的部件的關聯一起拿掉，大小寫不同也算
  expect(all).not.toMatch(/Preview\.png|one\.xml|team\.xml|more\.xml/i);
  expect(parts.map((p) => p.name)).toContain("package/services/metadata/core-properties/abc123.psmdcp");
  expect(await stripMetadata.inspect(data, "docx")).toEqual([]);
});

test("保留拍攝資訊：只留時間、位置、型號與曝光設定", () => {
  const t = (tag: number, value: string) => ({ tag, type: 2 as const, value });
  const tiff = buildTiff({
    ifd0: [t(0x010e, "SECRET-DESCRIPTION"), t(0x010f, "MAKER"), t(0x0110, "MODEL"), t(0x0131, "SECRET-SOFTWARE"), t(0x013b, "SECRET-ARTIST"), t(0x8298, "SECRET-COPYRIGHT"), t(0x9c9d, "SECRET-XPAUTHOR"), t(0xc4a5, "SECRET-PRIVATE")],
    exif: [t(0x9003, "2026:10:14 09:30:00"), t(0x9011, "+08:00"), t(0x9286, "SECRET-COMMENT"), t(0xa420, "SECRET-UNIQUE-ID"), t(0xa430, "SECRET-OWNER"), t(0xa431, "SECRET-BODY-SERIAL"), t(0xa434, "LENS-MODEL"), t(0xa435, "SECRET-LENS-SERIAL"), t(0xea1c, "SECRET-PADDING")],
  });
  const out = rebuildExif(tiff)!;
  const text = new TextDecoder("latin1").decode(out);
  for (const kept of ["MAKER", "MODEL", "2026:10:14 09:30:00", "+08:00", "LENS-MODEL"]) expect(text, kept).toContain(kept);
  expect(text).not.toContain("SECRET");
  expect(exifFindings(parseExif(out)).map((f) => f.code)).not.toEqual(expect.arrayContaining(["owner"]));
  // 名單上的欄位塞進很長的內容時也不留
  expect(new TextDecoder("latin1").decode(rebuildExif(buildTiff({ ifd0: [t(0x010f, "MAKER"), t(0x0110, "X".repeat(4000))], exif: [] }))!)).not.toContain("XXXX");
});

test("PDF：沒有寫 /Type 的簽章、長期驗證的憑證與頁面的縮圖拿掉", async () => {
  const stream = (body: string) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const input = rawPdf([
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [<< /FT /Sig /T (Outer) /Kids [4 0 R] >>] /SigFlags 3 >> /DSS << /Certs [6 0 R] >> /Perms << /DocMDP 5 0 R >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] /Thumb 7 0 R /Annots [4 0 R << /Type /Annot /Subtype /Text /Rect [0 0 1 1] /T (SECRET-INLINE-AUTHOR) /Contents (NOTE) >>] >>",
    "<< /Subtype /Widget /Rect [0 0 0 0] /V 5 0 R >>",
    "<< /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /Name (SECRET-SIGNER) /Contents <00> /ByteRange [0 0 0 0] >>",
    stream("SECRET-CERTIFICATE"),
    stream("SECRET-OLD-THUMBNAIL"),
  ]);
  const found = await stripMetadata.inspect(input, "pdf");
  expect(codes(found)).toEqual(expect.arrayContaining(["owner", "signature", "thumbnail"]));
  expect(found.find((f) => f.code === "signature")?.value).toBe("SECRET-SIGNER");
  const { data, report } = await stripMetadata.run(input, "pdf");
  expect(codes(report.removed)).toEqual(expect.arrayContaining(["doc-signature", "doc-thumbnail", "doc-authors"]));
  const text = Buffer.from(data).toString("latin1");
  expect(text).toContain("NOTE");
  for (const gone of ["SECRET", "SigFlags", "/DSS", "/Perms", "/Thumb"]) expect(text, gone).not.toContain(gone);
  expect(codes(await stripMetadata.inspect(data, "pdf")).filter((c) => c !== "doc-comments")).toEqual([]);
});

test("PDF：pyHanko 簽署的長期驗證檔案清除之後沒有憑證與簽署者", async () => {
  test.skip(!existsSync("tests/.generated/pades-lta.pdf"), "需要 uv 產生測試檔");
  const { data } = await stripMetadata.run(new Uint8Array(readFileSync("tests/.generated/pades-lta.pdf")), "pdf");
  const text = Buffer.from(data).toString("latin1");
  for (const gone of ["/DSS", "/ByteRange", "/Certs"]) expect(text).not.toContain(gone);
  expect(codes(await stripMetadata.inspect(data, "pdf"))).not.toContain("signature");
});

test("影片：有字幕、文字或時間碼的軌時提醒內容沒有檢查，影音與計時中繼資料的軌不列", async () => {
  expect(codes(await stripMetadata.inspect(syntheticMp4(), "mp4"))).not.toContain("other-track");
  // 把計時中繼資料的軌換成字幕
  const text = Buffer.from(syntheticMp4()).toString("latin1").replace(/(hdlr\0{8})meta/, "$1sbtl").replace("mebx", "tx3g");
  const input = new Uint8Array(Buffer.from(text, "latin1"));
  expect(await stripMetadata.inspect(input, "mp4")).toContainEqual({ code: "other-track", value: "tx3g" });
  expect(await stripMetadata.inspectLarge!(new Blob([input]), "mp4")).toContainEqual({ code: "other-track", value: "tx3g" });
  // 字幕是內容，清除之後仍然在、仍然提醒
  const { data } = await stripMetadata.run(input, "mp4");
  expect(await stripMetadata.inspect(data, "mp4")).toEqual([{ code: "other-track", value: "tx3g" }]);
});
