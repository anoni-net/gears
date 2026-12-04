import { writeZip } from "../../src/core/zip.ts";

// 試算表預覽的測試檔：xlsx 與 ods，各處放了讀錯就會對到別的內容的寫法

export const zip = (entries: { name: string; data: Uint8Array; compress?: boolean }[]) => writeZip(entries.map((e) => ({ compress: true, ...e })));

export const enc = new TextEncoder();
export const xml = (text: string) => enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`);
export const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export const RELS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
export const T = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export interface XlsxOptions {
  workbook?: string;
  sheets?: Record<string, string>;
  strings?: string;
  styles?: string;
}

// 第一個工作表放在 sheet2.xml、第二個在 sheet1.xml，Target 一個相對、一個從根目錄寫起：
// 名稱與內容要照關聯對起來，不能照檔名的編號
export async function xlsx(opts: XlsxOptions = {}): Promise<Uint8Array> {
  const sheets = opts.sheets ?? {};
  return zip([
    { name: "[Content_Types].xml", data: xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: "_rels/.rels", data: xml(`<Relationships ${RELS}><Relationship Id="rId1" Type="${T}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    {
      name: "xl/workbook.xml",
      data: xml(
        opts.workbook ??
          `<workbook ${X}><bookViews><workbookView activeTab="1"/></bookViews><sheets><sheet name="封面" sheetId="1" r:id="rId7"/><sheet name="明細" sheetId="2" r:id="rId8"/><sheet name="備註" sheetId="3" state="hidden" r:id="rId9"/></sheets></workbook>`,
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: xml(
        `<Relationships ${RELS}>` +
          `<Relationship Id="rId7" Type="${T}/worksheet" Target="worksheets/sheet2.xml"/>` +
          `<Relationship Id="rId8" Type="${T}/worksheet" Target="/xl/worksheets/sheet1.xml"/>` +
          `<Relationship Id="rId9" Type="${T}/worksheet" Target="worksheets/sheet3.xml"/>` +
          `<Relationship Id="rId1" Type="${T}/sharedStrings" Target="sharedStrings.xml"/>` +
          `<Relationship Id="rId2" Type="${T}/styles" Target="styles.xml"/>` +
          "</Relationships>",
      ),
    },
    {
      name: "xl/sharedStrings.xml",
      // 第二筆是空的，第三筆有讀音（rPh），第四筆分成兩段格式
      data: xml(
        opts.strings ??
          `<sst ${X}><si><t>封面標題</t></si><si><t/></si><si><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh><phoneticPr fontId="1"/></si><si><r><t>第一</t></r><r><rPr><b/></rPr><t xml:space="preserve"> 段</t></r></si><si><t>品名</t></si></sst>`,
      ),
    },
    {
      name: "xl/styles.xml",
      data: xml(
        opts.styles ??
          `<styleSheet ${X}><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/><numFmt numFmtId="165" formatCode="h:mm AM/PM"/></numFmts>` +
            `<cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs>` +
            `<cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="10"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
      ),
    },
    { name: "xl/worksheets/sheet2.xml", data: xml(sheets.cover ?? `<worksheet ${X}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>`) },
    {
      name: "xl/worksheets/sheet1.xml",
      data: xml(
        sheets.detail ??
          `<worksheet ${X}><dimension ref="A1:Z9"/><sheetData>` +
            `<row r="1"><c r="A1" t="s"><v>4</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>` +
            `<row r="2"><c r="A2" s="1"><v>46360</v></c><c r="B2" s="2"><v>0.5</v></c><c r="C2" s="3"><v>0.125</v></c><c r="D2"><v>0.30000000000000004</v></c></row>` +
            `<row r="3"><c r="A3" t="b"><v>1</v></c><c r="B3" t="e"><v>#DIV/0!</v></c><c r="C3" t="str"><f>A1&amp;"!"</f><v>品名!</v></c><c r="D3"><f>SUM(A1:A2)</f><v/></c></row>` +
            `<row r="4"><c r="A4" t="inlineStr"><is><t>內嵌</t><rPh><t>ナイ</t></rPh></is></c><c t="inlineStr"><is><t>沒有位置的格</t></is></c></row>` +
            `<row r="9"><c r="A9" s="4"><v>1</v></c></row>` +
            "</sheetData></worksheet>",
      ),
    },
    { name: "xl/worksheets/sheet3.xml", data: xml(`<worksheet ${X}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>不公開的備註</t></is></c></row></sheetData></worksheet>`) },
  ]);
}

// LibreOffice 存出的 content.xml 的寫法：每一列最後重複一萬多格空白、表的最後重複一百多萬列空白
export const ODS_STYLES =
  '<office:automatic-styles><style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style><style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style></office:automatic-styles>';
export const ns =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"';
export const odsContent = (tables: string) => `<office:document-content ${ns}>${ODS_STYLES}<office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`;
export const cell = (text: string, extra = "") => `<table:table-cell office:value-type="string"${extra}><text:p>${text}</text:p></table:table-cell>`;
export const blankTail = '<table:table-cell table:number-columns-repeated="16380"/>';

export const ODS_DETAIL =
  '<table:table table:name="明細" table:style-name="ta1"><table:table-column table:number-columns-repeated="16384"/>' +
  `<table:table-header-rows><table:table-row>${cell("品名")}${cell("合併", ' table:number-columns-spanned="2"')}<table:covered-table-cell/>${cell("日期")}${blankTail}</table:table-row></table:table-header-rows>` +
  `<table:table-row><table:table-cell office:value-type="string"><office:annotation><dc:creator>SECRET-REVIEWER</dc:creator><text:p>SECRET-COMMENT</text:p></office:annotation><text:p>鉛<text:span>筆</text:span></text:p></table:table-cell>` +
  `<table:table-cell office:value-type="float" office:value="12"><text:p>12</text:p></table:table-cell><table:table-cell/><table:table-cell office:value-type="date" office:date-value="2026-12-04"><text:p>2026/12/4</text:p></table:table-cell>${blankTail}</table:table-row>` +
  `<table:table-row table:number-rows-repeated="3">${cell("同樣", ' table:number-columns-repeated="2"')}${blankTail}</table:table-row>` +
  `<table:table-row>${cell("A<text:s text:c=\"2\"/>B<text:line-break/>C")}<table:table-cell office:value-type="float" office:value="7"/>${blankTail}</table:table-row>` +
  '<table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>' +
  "</table:table>";

export async function ods(content: string, settings?: string): Promise<Uint8Array> {
  return zip([
    { name: "mimetype", data: enc.encode("application/vnd.oasis.opendocument.spreadsheet"), compress: false },
    { name: "content.xml", data: xml(content) },
    ...(settings ? [{ name: "settings.xml", data: xml(settings) }] : []),
  ]);
}

export const SETTINGS = (name: string) =>
  `<office:document-settings xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry><config:config-item config:name="ViewId" config:type="string">view1</config:config-item><config:config-item config:name="ActiveTable" config:type="string">${name}</config:config-item></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>`;


// 三個工作表：封面、存檔時開著的明細、隱藏的備註
export const syntheticOds = () =>
  ods(
    odsContent(
      `<table:table table:name="封面" table:style-name="ta1"><table:table-row>${cell("標題")}${blankTail}</table:table-row></table:table>` +
        ODS_DETAIL +
        `<table:table table:name="備註" table:style-name="ta2"><table:table-row>${cell("不公開")}</table:table-row></table:table>`,
    ),
    SETTINGS("明細"),
  );
