import { expect, test } from "@playwright/test";
import {
  SHEET_COLS,
  SHEET_ROWS,
  columnIndex,
  columnName,
  elapsed,
  excelDate,
  numberStyle,
  odsActiveName,
  odsScan,
  plainNumber,
  readWorkbook,
  resolvePart,
  sharedStrings,
} from "../../src/core/sheet.ts";
import { ODS_DETAIL, SETTINGS, T, X, blankTail, cell, enc, ods, odsContent, xlsx, zip } from "../helpers/sheets.ts";

// 試算表的預覽：讀出來的每一格都要對，看起來合理、其實錯了的預覽會讓讀者用錯檔案。
// 真實的檔案另外在本機用 openpyxl 與 LibreOffice 產生，跟 LibreOffice 轉出的 CSV 逐格比對過

test("欄名與欄的編號互相換算", () => {
  expect(["A", "Z", "AA", "AZ", "BA", "XFD"].map(columnIndex)).toEqual([0, 25, 26, 51, 52, 16383]);
  expect([0, 25, 26, 51, 52, 16383].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA", "XFD"]);
});

test("關聯檔的 Target：相對路徑與從根目錄寫起的都對得上", () => {
  expect(resolvePart("xl/workbook.xml", "worksheets/sheet1.xml")).toBe("xl/worksheets/sheet1.xml");
  expect(resolvePart("xl/workbook.xml", "/xl/worksheets/sheet1.xml")).toBe("xl/worksheets/sheet1.xml");
  expect(resolvePart("xl/worksheets/sheet1.xml", "../sharedStrings.xml")).toBe("xl/sharedStrings.xml");
  expect(resolvePart("", "xl/workbook.xml")).toBe("xl/workbook.xml");
});

test("共用字串：空的也占一個位置，讀音不算，分段的格式接起來", () => {
  expect(sharedStrings(`<sst><si><t>甲</t></si><si><t/></si><si/><si><t>東京</t><rPh><t>トウキョウ</t></rPh></si><si><r><t>第</t></r><r><t>二</t></r></si></sst>`)).toEqual([
    "甲",
    "",
    "",
    "東京",
    "第二",
  ]);
});

test("數字格式：日期、時間、百分比與一般數字", () => {
  expect(numberStyle(14).kind).toBe("date");
  expect(numberStyle(22).kind).toBe("datetime");
  expect(numberStyle(21)).toEqual({ kind: "time", seconds: true });
  expect(numberStyle(32).kind).toBe("time"); // 中文的「時分」
  expect(numberStyle(31).kind).toBe("date"); // 中文的「年月日」
  expect(numberStyle(10).kind).toBe("percent");
  expect(numberStyle(0).kind).toBe("number");
  expect(numberStyle(164, "yyyy\\-mm\\-dd").kind).toBe("date");
  expect(numberStyle(164, 'yyyy"年"m"月"d"日"').kind).toBe("date");
  expect(numberStyle(164, "h:mm AM/PM")).toEqual({ kind: "time", seconds: false });
  // 累計的時數不是一天裡的時間
  expect(numberStyle(46)).toEqual({ kind: "elapsed", seconds: true });
  expect(numberStyle(164, "[h]:mm:ss")).toEqual({ kind: "elapsed", seconds: true });
  expect(numberStyle(164, "[hh]:mm")).toEqual({ kind: "elapsed", seconds: false });
  expect(numberStyle(164, "[mm]:ss").kind).toBe("number");
  expect(numberStyle(164, "mm:ss").kind).toBe("time");
  expect(numberStyle(164, "yyyy-mm-dd hh:mm").kind).toBe("datetime");
  expect(numberStyle(164, "0.00%").kind).toBe("percent");
  expect(numberStyle(164, '[$NT$-404]#,##0;[Red]-#,##0').kind).toBe("number");
  expect(numberStyle(164, '#,##0 "days"').kind).toBe("number");
  expect(numberStyle(164, "General").kind).toBe("number");
  expect(numberStyle(164, "0.00E+00").kind).toBe("number");
});

test("Excel 的日期序號：1900 年制、不存在的 2 月 29 日之前、1904 年制", () => {
  const date = numberStyle(14);
  expect(excelDate(46360, date)).toBe("2026-12-04");
  expect(excelDate(1, date)).toBe("1900-01-01");
  expect(excelDate(59, date)).toBe("1900-02-28");
  expect(excelDate(61, date)).toBe("1900-03-01");
  expect(excelDate(0, date, true)).toBe("1904-01-01");
  expect(excelDate(46053.6041666667, numberStyle(164, "yyyy-mm-dd h:mm:ss"))).toBe("2026-01-31 14:30:00");
  expect(elapsed(1.5625, false)).toBe("37:30");
  expect(elapsed(1.5625 + 5 / 86_400, true)).toBe("37:30:05");
  expect(elapsed(0.25, false)).toBe("6:00");
  expect(plainNumber(0.1 + 0.2)).toBe("0.3");
  expect(plainNumber(12)).toBe("12");
});

test("xlsx：工作表照關聯對上內容，預設是存檔時開著的那一個，隱藏的標出來", async () => {
  const book = (await readWorkbook(await xlsx(), "xlsx"))!;
  expect(book.sheets).toEqual([
    { name: "封面", hidden: false },
    { name: "明細", hidden: false },
    { name: "備註", hidden: true },
  ]);
  expect(book.active).toBe(1);
  expect(book.activeKnown).toBe(true);
  expect((await book.read(0))!.rows).toEqual([{ n: 1, cells: ["封面標題"] }]);
  expect((await book.read(2))!.rows).toEqual([{ n: 1, cells: ["不公開的備註"] }]);
  const detail = (await book.read(1))!;
  expect(detail.rows).toEqual([
    { n: 1, cells: ["品名", "", "東京", "第一 段"] },
    { n: 2, cells: ["2026-12-04", "12:00", "12.5%", "0.3"] },
    { n: 3, cells: ["TRUE", "#DIV/0!", "品名!", "=SUM(A1:A2)"] },
    { n: 4, cells: ["內嵌", "沒有位置的格"] },
    { n: 5, cells: [] },
    { n: 6, cells: [] },
    { n: 7, cells: [] },
    { n: 8, cells: [] },
    { n: 9, cells: ["1900-01-01"] },
  ]);
  expect(detail.cols).toBe(4);
  expect(detail.moreRows).toBe(false);
  expect(detail.moreCols).toBe(false);
});

test("xlsx：存檔時開著的是隱藏的工作表時，改成第一個沒有隱藏的；前綴寫成 x: 也讀得到", async () => {
  const workbook = `<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${T}"><x:workbookPr date1904="1"/><x:bookViews><x:workbookView activeTab="2"/></x:bookViews><x:sheets><x:sheet name="封面" sheetId="1" r:id="rId7"/><x:sheet name="明細" sheetId="2" r:id="rId8"/><x:sheet name="備註" sheetId="3" state="veryHidden" r:id="rId9"/></x:sheets></x:workbook>`;
  const detail = `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"><x:c r="A1" s="4"><x:v>0</x:v></x:c><x:c r="B1" t="s"><x:v>4</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
  const book = (await readWorkbook(await xlsx({ workbook, sheets: { detail } }), "xlsx"))!;
  expect(book.sheets[2]!.hidden).toBe(true);
  expect(book.active).toBe(0);
  // 改顯示第一個工作表，畫面不能說它是存檔時開著的
  expect(book.activeKnown).toBe(false);
  expect((await book.read(1))!.rows).toEqual([{ n: 1, cells: ["1904-01-01", "品名"] }]);
});

test("xlsx：超過顯示範圍時停下來，標出下面與右邊還有內容，右邊的欄畫滿顯示範圍", async () => {
  const rows = Array.from({ length: 120 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>列${i + 1}</t></is></c>${i === 2 ? `<c r="AD3"><v>9</v></c>` : ""}</row>`);
  const book = (await readWorkbook(await xlsx({ sheets: { detail: `<worksheet ${X}><sheetData>${rows.join("")}</sheetData></worksheet>` } }), "xlsx"))!;
  const grid = (await book.read(1))!;
  expect(grid.rows).toHaveLength(SHEET_ROWS);
  expect(grid.rows.at(-1)).toEqual({ n: SHEET_ROWS, cells: [`列${SHEET_ROWS}`] });
  expect(grid.moreRows).toBe(true);
  expect(grid.moreCols).toBe(true);
  expect(grid.cols).toBe(SHEET_COLS);
});

test("xlsx：有內容的列之間空了很多列時跳過，列號照原本的", async () => {
  const detail = `<worksheet ${X}><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="3"><c r="A3"><v>3</v></c></row><row r="500"><c r="A500"><v>500</v></c></row></sheetData></worksheet>`;
  const book = (await readWorkbook(await xlsx({ sheets: { detail } }), "xlsx"))!;
  expect((await book.read(1))!.rows.map((r) => r.n)).toEqual([1, 2, 3, 500]);
});

test("ods：存檔時開著的工作表、隱藏的工作表，註解不算儲存格的內容，重複的列與格照實展開", async () => {
  const cover = `<table:table table:name="封面" table:style-name="ta1"><table:table-row>${cell("標題")}${blankTail}</table:table-row></table:table>`;
  const hidden = `<table:table table:name="備註" table:style-name="ta2"><table:table-row>${cell("不公開")}</table:table-row></table:table>`;
  const book = (await readWorkbook(await ods(odsContent(cover + ODS_DETAIL + hidden), SETTINGS("明細")), "ods"))!;
  expect(book.sheets).toEqual([
    { name: "封面", hidden: false },
    { name: "明細", hidden: false },
    { name: "備註", hidden: true },
  ]);
  expect(book.active).toBe(1);
  expect(book.activeKnown).toBe(true);
  const grid = (await book.read(1))!;
  expect(grid.rows).toEqual([
    { n: 1, cells: ["品名", "合併", "", "日期"] },
    { n: 2, cells: ["鉛筆", "12", "", "2026/12/4"] },
    { n: 3, cells: ["同樣", "同樣"] },
    { n: 4, cells: ["同樣", "同樣"] },
    { n: 5, cells: ["同樣", "同樣"] },
    { n: 6, cells: ["A  B\nC", "7"] },
  ]);
  expect(JSON.stringify(grid)).not.toContain("SECRET");
  expect(grid.moreRows).toBe(false);
  expect(grid.moreCols).toBe(false);
  expect((await book.read(2))!.rows).toEqual([{ n: 1, cells: ["不公開"] }]);
});

test("ods：沒有 settings.xml 時預設第一個工作表，存檔時開著的名稱裡有跳脫的字元也認得", async () => {
  const two = `<table:table table:name="A&amp;B"><table:table-row>${cell("x")}</table:table-row></table:table>`;
  const first = `<table:table table:name="第一"><table:table-row>${cell("y")}</table:table-row></table:table>`;
  const unknown = (await readWorkbook(await ods(odsContent(first + two)), "ods"))!;
  expect(unknown.active).toBe(0);
  expect(unknown.activeKnown).toBe(false);
  expect((await readWorkbook(await ods(odsContent(first + two), SETTINGS("A&amp;B")), "ods"))!.active).toBe(1);
  expect(odsActiveName(SETTINGS("明細"))).toBe("明細");
});

test("ods：大量重複的內容只取顯示範圍，右邊遠處的內容標出來", () => {
  const rows = `<table:table-row table:number-rows-repeated="100000">${cell("重複", ' table:number-columns-repeated="16384"')}</table:table-row>`;
  const { sheets, grid } = odsScan(odsContent(`<table:table table:name="大表">${rows}</table:table>`), 0);
  expect(sheets).toHaveLength(1);
  expect(grid!.rows).toHaveLength(SHEET_ROWS);
  expect(grid!.rows[0]!.cells).toHaveLength(SHEET_COLS);
  expect(grid!.moreRows).toBe(true);
  expect(grid!.moreCols).toBe(true);
  const far = `<table:table-row><table:table-cell table:number-columns-repeated="40"/>${cell("最右邊")}</table:table-row>`;
  const farGrid = odsScan(odsContent(`<table:table table:name="遠">${far}<table:table-row>${cell("左邊")}</table:table-row></table:table>`), 0).grid!;
  expect(farGrid.moreCols).toBe(true);
  expect(farGrid.rows).toEqual([{ n: 2, cells: ["左邊"] }]);
});

test("讀不出來的檔案回傳 null 或拋出錯誤，畫面改顯示檔案卡", async () => {
  expect(await readWorkbook(await ods("<office:document-content/>"), "ods").then((b) => b?.sheets.length ?? 0)).toBe(0);
  const noContent = await zip([{ name: "mimetype", data: enc.encode("application/vnd.oasis.opendocument.spreadsheet"), compress: false }]);
  expect(await readWorkbook(noContent, "ods")).toBeNull();
});

test("xlsx：累計時數的格式顯示總時數", async () => {
  const styles = `<styleSheet ${X}><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="46"/></cellXfs></styleSheet>`;
  const detail = `<worksheet ${X}><sheetData><row r="1"><c r="A1" s="1"><v>1.5625</v></c></row></sheetData></worksheet>`;
  const book = (await readWorkbook(await xlsx({ styles, sheets: { detail } }), "xlsx"))!;
  expect((await book.read(1))!.rows).toEqual([{ n: 1, cells: ["37:30:00"] }]);
});

test("ods：只有儲存格直屬的段落算內容，圖形、文字方塊與段落裡的圖片的文字不算", () => {
  const shapeCell =
    '<table:table-cell office:value-type="string"><draw:rect><text:p>SHAPE-TEXT</text:p></draw:rect><draw:line><text:p>LINE-TEXT</text:p></draw:line>' +
    '<text:p>值<draw:frame><draw:text-box><text:p>BOX-TEXT</text:p></draw:text-box></draw:frame>的</text:p></table:table-cell>';
  const { grid } = odsScan(odsContent(`<table:table table:name="圖"><table:table-row>${shapeCell}${cell("右")}</table:table-row></table:table>`), 0);
  expect(grid!.rows).toEqual([{ n: 1, cells: ["值的", "右"] }]);
});

test("讀不懂的 XML 不默默停下，整張表改成讀不出來", async () => {
  const detail = `<worksheet ${X}><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2" <c r="A2"><v>2</v></c></row></sheetData></worksheet>`;
  const book = (await readWorkbook(await xlsx({ sheets: { detail } }), "xlsx"))!;
  await expect(book.read(1)).rejects.toThrow();
  expect(() => odsScan(odsContent(`<table:table table:name="壞"><table:table-row>${cell("a")}</table:table-row><table:table-row <x></table:table>`), 0)).toThrow();
});
