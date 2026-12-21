import { expect, test } from "@playwright/test";
import { MAX_CHARS, preview } from "../../src/ui/preview-read.ts";
import { VISIBLE, syntheticDocx } from "../helpers/documents.ts";
import { LEGIT_EML } from "../helpers/emails.ts";
import { syntheticZip } from "../helpers/archives.ts";
import { xlsx } from "../helpers/sheets.ts";

// 視窗式外殼的預覽讀檔案的部分（在 Worker 裡執行）。交回的是純資料，畫面在 src/ui/FilePreview.tsx

const blob = (bytes: Uint8Array | string) => new Blob([typeof bytes === "string" ? bytes : (bytes as Uint8Array<ArrayBuffer>)]);

test("Word 只讀出現在的內文", async () => {
  const doc = await preview({ blob: blob(await syntheticDocx()), format: "docx" });
  expect(doc.kind).toBe("text");
  if (doc.kind === "text") expect(doc.text).toContain(VISIBLE);
});

test("試算表：預設是存檔時開著的工作表，可以指定其他工作表，超出範圍時回到開著的那一個", async () => {
  const bytes = await xlsx();
  const first = await preview({ blob: blob(bytes), format: "xlsx" });
  expect(first.kind).toBe("sheet");
  if (first.kind !== "sheet") return;
  const names = first.sheets.map((s) => s.name);
  expect(names[first.index]).toBe("明細");
  expect(first.grid).not.toBe("failed");
  const cover = await preview({ blob: blob(bytes), format: "xlsx", sheet: names.indexOf("封面") });
  if (cover.kind === "sheet") expect(cover.index).toBe(names.indexOf("封面"));
  const out = await preview({ blob: blob(bytes), format: "xlsx", sheet: 99 });
  if (out.kind === "sheet") expect(out.index).toBe(first.index);
});

test("信件只有標頭與純文字，壓縮檔列出檔名", async () => {
  const mail = await preview({ blob: blob(LEGIT_EML), format: "eml" });
  expect(mail.kind).toBe("email");
  if (mail.kind === "email") expect(mail.attachments).toContain("報告.pdf");
  const zip = await preview({ blob: blob(syntheticZip()), format: "zip" });
  expect(zip.kind).toBe("entries");
  if (zip.kind === "entries") expect(zip.names.map((n) => n.name)).toContain("notes.txt");
});

test("文字只交回顯示得到的長度，多一個字讓畫面知道後面還有", async () => {
  const long = await preview({ blob: blob("a".repeat(MAX_CHARS * 3)), format: "unknown" });
  if (long.kind === "text") expect(long.text.length).toBeLessThanOrEqual(MAX_CHARS * 4);
  const body = `<w:r><w:t>${"字".repeat(MAX_CHARS + 500)}</w:t></w:r>`;
  const doc = await preview({ blob: blob(await syntheticDocx(undefined, body)), format: "docx" });
  if (doc.kind === "text") expect(doc.text.length).toBe(MAX_CHARS + 1);
});

test("判斷不出格式的二進位檔案與讀不了的格式是檔案卡", async () => {
  expect(await preview({ blob: blob(new Uint8Array([0x4d, 0x5a, 0x00, 0x01])), format: "unknown" })).toEqual({ kind: "card" });
  expect(await preview({ blob: blob(new Uint8Array(16)), format: "tar" })).toEqual({ kind: "card" });
});
