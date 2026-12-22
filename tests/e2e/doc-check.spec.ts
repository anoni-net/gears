import { sniff } from "../../src/core/bytes.ts";
import { checkDocument } from "../../src/tools/doc-check/index.ts";
import { cleanPdf, docxWith, oleWith, relationship, trackedDocx, trackedEmail, trackedPdf } from "../helpers/tracked-docs.ts";
import { downloadFrom, expect, test } from "./guard.ts";

test("從任務選有巨集的 Word：列出打開時會連到的位址、網路芳鄰、巨集與連結", async ({ page }) => {
  await page.goto("./");
  // 桌面的工具連結只換到工具頁，選檔案由讀者在工具頁按下（不自動打開系統的選檔案視窗）
  await page.getByRole("link", { name: /來路不明的文件/ }).click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".intro").getByRole("button", { name: "選擇檔案" }).click()]);
  await chooser.setFiles({ name: "invite.docm", mimeType: "application/octet-stream", buffer: Buffer.from(await trackedDocx()) });

  const verdict = page.getByTestId("doc-check-verdict");
  await expect(verdict).toContainText("打開時會連到外面");
  await expect(verdict).toContainText("記錄了 4 個打開時會去連線的外部位址");
  await expect(page.getByText("tracker.example.net", { exact: true })).toBeVisible();
  await expect(page.getByText("pixel.example.com", { exact: true })).toBeVisible();
  await expect(page.getByText("網路芳鄰位址")).toBeVisible();
  await expect(page.getByRole("heading", { name: "會執行的程式" })).toBeVisible();
  await expect(page.getByText("巨集", { exact: true })).toBeVisible();
  await page.getByText("點了才會連的連結（1 個，1 個網域）").click();
  await expect(page.getByText("news.example.org", { exact: true })).toBeVisible();
  // Office 文件沒有轉成安全版本的按鈕，只有說明
  await expect(page.getByRole("button", { name: "轉成安全的 PDF" })).toHaveCount(0);
  await expect(page.getByText("不要按「啟用編輯」或「啟用內容」", { exact: false })).toBeVisible();
});

test("PDF：打開時的動作與 JavaScript，轉成安全的 PDF 之後什麼都不剩", async ({ page }) => {
  await page.goto("./doc-check/");
  await page.getByTestId("file-input").setInputFiles({ name: "notice.pdf", mimeType: "application/pdf", buffer: Buffer.from(await trackedPdf()) });
  await expect(page.getByTestId("doc-check-verdict")).toContainText("打開時會連到外面");
  await expect(page.getByText("open.example.com", { exact: true })).toBeVisible();
  await expect(page.getByText("打開時執行的 JavaScript")).toBeVisible();
  await expect(page.getByText("開啟其他程式或檔案")).toBeVisible();
  await expect(page.getByText("invoice.exe")).toBeVisible();

  await page.getByRole("button", { name: "轉成安全的 PDF" }).click();
  await expect(page.getByText("每一頁轉成圖片", { exact: false })).toBeVisible({ timeout: 20000 });
  const file = await downloadFrom(page, () => page.getByRole("button", { name: "下載", exact: true }).click());
  expect(sniff(file.data)).toBe("pdf");
  const again = await checkDocument(file.data, "pdf");
  expect(again).toEqual({ items: [], partial: undefined });
  expect(Buffer.from(file.data).includes("open.example.com")).toBe(false);
});

test("沒有問題的 PDF：說明沒有找到，也寫明檢查不到的情況", async ({ page }) => {
  await page.goto("./doc-check/");
  await page.getByTestId("file-input").setInputFiles({ name: "plain.pdf", mimeType: "application/pdf", buffer: Buffer.from(await cleanPdf()) });
  await expect(page.getByTestId("doc-check-verdict")).toContainText("沒有找到打開時會連線或執行的內容");
  await expect(page.getByText("沒有找到不等於一定安全", { exact: false })).toBeVisible();
});

test("信件檢查：內文的追蹤圖片另外列出，附件可以直接做開啟前檢查", async ({ page }) => {
  await page.goto("./email-check/");
  await page.getByTestId("email-input").fill(await trackedEmail());
  await expect(page.getByText("打開信時會載入外部圖片")).toBeVisible();
  const remote = page.locator('section[aria-labelledby="email-remote"]');
  await expect(remote.getByText("open.example.net", { exact: true })).toBeVisible();
  // 追蹤圖片不算進連結
  const links = page.locator('section[aria-labelledby="email-links"]');
  await expect(links.locator("li")).toHaveCount(1);

  await page.locator(".email-attachments li", { hasText: "invite.docm" }).getByRole("button", { name: "開啟前檢查" }).click();
  await expect(page).toHaveURL(/\/doc-check\/$/);
  await expect(page.getByTestId("doc-check-verdict")).toContainText("打開時會連到外面");
  await expect(page.locator(".tray .item", { hasText: "invite.docm" })).toHaveCount(1);
});

test("查證：文件打開時會連線的列在需要留意的地方，從檔案卡片打開開啟前檢查", async ({ page }) => {
  await page.goto("./verify/");
  await page.getByTestId("verify-input").setInputFiles({ name: "invite.docm", mimeType: "application/octet-stream", buffer: Buffer.from(await trackedDocx()) });
  await expect(page.locator(".verify-warnings").getByText("文件打開時會連到外面")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("invite.docm 打開時會連到 4 個外部位址", { exact: false })).toBeVisible();
  await page.locator(".verify-card").getByRole("button", { name: "開啟前檢查" }).click();
  await expect(page).toHaveURL(/\/doc-check\/$/);
  await expect(page.getByTestId("doc-check-verdict")).toContainText("打開時會連到外面");
});

test("點了才會連的連結依網域分組，標出次數，展開看完整網址", async ({ page }) => {
  // 一份新聞稿：同一個網域的連結出現好幾次，另有幾個只出現一次的網域
  const links = [
    ...Array(4).fill("https://www.news.example.org/story"),
    "https://news.example.org/about",
    "https://news.example.org/contact",
    ...Array(2).fill("https://shop.example.com/sale"),
    "https://example.net/",
  ];
  const html = `<html><body>${links.map((url, i) => `<p><a href="${url}">連結 ${i}</a></p>`).join("")}</body></html>`;
  await page.goto("./doc-check/");
  await page.getByTestId("file-input").setInputFiles({ name: "press.html", mimeType: "text/html", buffer: Buffer.from(html) });
  await page.getByText("點了才會連的連結（9 個，3 個網域）").click();
  const hosts = page.getByTestId("doc-check-hosts").locator(":scope > li");
  await expect(hosts).toHaveCount(3);
  // 依次數排序：news.example.org 6 次（www. 算同一個網域），shop.example.com 2 次，example.net 1 次
  await expect(hosts.nth(0)).toContainText("news.example.org");
  await expect(hosts.nth(0)).toContainText("3 個網址，共 6 次");
  await expect(hosts.nth(1)).toContainText("shop.example.com");
  await expect(hosts.nth(1)).toContainText("2 次");
  await expect(hosts.nth(2)).toContainText("https://example.net/");
  await hosts.nth(0).locator("summary").click();
  await expect(hosts.nth(0).getByText("https://www.news.example.org/story")).toBeVisible();
  await expect(hosts.nth(0).locator("li").first()).toContainText("4 次");
});

test("結構有問題的文件：不停在檢查中，標題寫沒有辦法完整檢查，找到的照樣列出", async ({ page }) => {
  await page.goto("./doc-check/");
  await page.getByTestId("file-input").setInputFiles({ name: "broken.docx", mimeType: "application/octet-stream", buffer: Buffer.from(await docxWith("", { "zz.xml": new TextEncoder().encode("<a b=c>") })) });
  const verdict = page.getByTestId("doc-check-verdict");
  await expect(verdict).toContainText("沒有辦法完整檢查");
  await expect(verdict).toHaveClass(/warn/);
  await expect(page.getByText("檔案的結構有問題", { exact: false })).toBeVisible();

  await page.goto("./doc-check/");
  const bytes = await docxWith(relationship("image", "https://img.example.com/a.png"), { "zz.xml": new TextEncoder().encode("<a b=c>") });
  await page.getByTestId("file-input").setInputFiles({ name: "both.docx", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await expect(page.getByTestId("doc-check-verdict")).toContainText("打開時會連到外面");
  await expect(page.getByText("檔案的結構有問題", { exact: false })).toBeVisible();
});

test("RTF 與舊版 Office：RTF 建議開啟前檢查，舊版 Office 說明檢查不了、建議改用 PDF", async ({ page }) => {
  await page.goto("./");
  const rtf = String.raw`{\rtf1\ansi {\*\template http://tmpl.example.com/a.dotm}Hello}`;
  await page.getByTestId("file-input").setInputFiles({ name: "letter.doc", mimeType: "application/msword", buffer: Buffer.from(rtf) });
  await expect(page.getByText("RTF 常被用來夾帶打開時會執行的內容", { exact: false })).toBeVisible();
  await expect(page.getByText("打開時會連到 1 個外部位址")).toBeVisible();
  await page.getByRole("button", { name: "打開文件開啟前檢查" }).click();
  await expect(page.getByTestId("doc-check-verdict")).toContainText("打開時會連到外面");
  await expect(page.getByText("tmpl.example.com", { exact: true })).toBeVisible();
  await expect(page.getByText("RTF 的寫法很多", { exact: false })).toBeVisible();

  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "report.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from(oleWith("Root Entry", "Workbook")) });
  const note = page.locator(".callout.warn", { hasText: "這是舊版 Office 的格式" });
  await expect(note).toContainText("請對方改傳 PDF");
});
