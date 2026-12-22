import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { wav } from "../helpers/audio.ts";
import { buildTiff, exifSegment, insertIntoJpeg, sampleTiff } from "../helpers/fixtures.ts";
import { recordVideo } from "../helpers/video.ts";
import { syntheticZip } from "../helpers/archives.ts";
import { VISIBLE, syntheticDocx } from "../helpers/documents.ts";
import { LEGIT_EML, PDF_BYTES } from "../helpers/emails.ts";
import { syntheticOds, xlsx } from "../helpers/sheets.ts";
import { trackedPdf } from "../helpers/tracked-docs.ts";
import { downloadFrom, expect, test } from "./guard.ts";

// 視窗式外殼（試做，src/ui/shell/）。網址帶 ?shell=app 打開，只在 60rem 以上的寬度出現，
// 窄螢幕照原本的版面。手機尺寸的 project 略過
test.skip(({ isMobile }) => isMobile, "外殼只在寬螢幕出現");
// 預設關掉動態效果，淡入途中的對比與還沒收完的分頁不會讓檢查誤判。動態另有一項測試
test.use({ contextOptions: { reducedMotion: "reduce" } });

async function photo(page: Page, tiff = sampleTiff(1)): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const c = new OffscreenCanvas(640, 480);
    const g = c.getContext("2d")!;
    g.fillStyle = "#8ec5e8";
    g.fillRect(0, 0, 640, 480);
    g.fillStyle = "#335";
    g.fillRect(300, 80, 40, 320);
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  // 帶著拍攝位置與相機型號，清除中繼資料才有東西可以清
  return Buffer.from(insertIntoJpeg(new Uint8Array(bytes), exifSegment(tiff)));
}

async function openShell(page: Page) {
  await page.goto("./?shell=app");
  await expect(page.getByRole("complementary", { name: "側邊欄" })).toBeVisible();
}

async function addPhotos(page: Page, names: string[]) {
  const data = await photo(page);
  await page.getByTestId("file-input").setInputFiles(names.map((name) => ({ name, mimeType: "image/jpeg", buffer: data })));
}

async function audit(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return result.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")})`);
}

test("開始畫面：側邊欄列出三組工具，點工具換到工具頁，分頁的標題跟著換", async ({ page }) => {
  await openShell(page);
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  await expect(sidebar.getByRole("link", { name: "遮蔽" })).toBeVisible();
  await expect(page.getByText("把檔案拖進這個視窗")).toBeVisible();
  await sidebar.getByRole("link", { name: "密語與密碼產生器" }).click();
  await expect(page).toHaveURL(/\/passphrase\/$/);
  await expect(page.locator(".sh-toolbar .sh-title-text")).toHaveText("密語與密碼產生器");
  // 只有一個分頁時不顯示分頁列，也不在無障礙樹裡
  await expect(page.locator(".sh-tabs")).toBeHidden();
  await expect(page.getByRole("navigation", { name: "分頁" })).toHaveCount(0);
});

test("側邊欄移除一個檔案：第一次按下只是確認，再按一次才移除", async ({ page }) => {
  await openShell(page);
  await addPhotos(page, ["a.jpg", "b.jpg"]);
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  const rows = sidebar.getByRole("button", { name: /^從暫存區移除：/ });
  await expect(rows).toHaveCount(2);
  const remove = sidebar.getByRole("button", { name: "從暫存區移除：b.jpg" });
  await remove.click();
  await expect(remove).toBeHidden();
  const confirm = sidebar.getByRole("button", { name: "再按一次移除：b.jpg" });
  await expect(confirm).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "從暫存區移除：a.jpg" })).toBeVisible();
  await confirm.click();
  await expect(rows).toHaveCount(1);
  await expect(sidebar.getByRole("button", { name: "從暫存區移除：a.jpg" })).toBeVisible();
});

test("分隔線不必拖曳：點一下在預設寬度與最寬之間切換，鍵盤用方向鍵調整", async ({ page }) => {
  await openShell(page);
  const splitter = page.getByRole("separator", { name: "側邊欄" });
  await expect(splitter).toHaveAttribute("aria-valuenow", "236");
  await splitter.click();
  await expect(splitter).toHaveAttribute("aria-valuenow", "360");
  await splitter.click();
  await expect(splitter).toHaveAttribute("aria-valuenow", "236");
  await splitter.focus();
  await page.keyboard.press("ArrowRight");
  await expect(splitter).toHaveAttribute("aria-valuenow", "252");
});

test("?shell=off 回到原本的版面，窄於 60rem 時也是原本的版面", async ({ page }) => {
  await openShell(page);
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(page.getByRole("complementary", { name: "側邊欄" })).toHaveCount(0);
  await expect(page.locator("header.site-header")).toBeVisible();
  // 窄螢幕用不了外殼，頁首不放入口
  await expect(page.getByRole("button", { name: "試用視窗版面" })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("complementary", { name: "側邊欄" })).toBeVisible();
  await page.goto("./?shell=off");
  await expect(page.getByRole("complementary", { name: "側邊欄" })).toHaveCount(0);
  await page.goto("./");
  await expect(page.getByRole("complementary", { name: "側邊欄" })).toHaveCount(0);
});

test("原本的版面從頁首的入口換到視窗版面，再從說明選單換回來，都不重新載入，暫存區的檔案留著", async ({ page }) => {
  await page.goto("./");
  await addPhotos(page, ["a.jpg"]);
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1));
  // 檔案放進來之後頁首多出「回到桌面」與「清空暫存區」，按鈕跟著移位。先等它們出現，不然按下與放開會落在不同的按鈕上
  await expect(page.getByRole("button", { name: "回到桌面" })).toBeVisible();
  await page.getByRole("button", { name: "試用視窗版面" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("gears-shell"))).toBe("1");
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  await expect(sidebar.getByRole("button", { name: /^a\.jpg/ })).toBeVisible();

  await page.getByRole("button", { name: "說明", exact: true }).click();
  await page.getByRole("menuitem", { name: "回到原本的版面" }).click();
  await expect(sidebar).toHaveCount(0);
  await expect(page.locator("header.site-header")).toBeVisible();
  await expect(page.getByText("a.jpg").first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
  // 選擇記在分頁裡，重新整理之後仍是原本的版面
  expect(await page.evaluate(() => sessionStorage.getItem("gears-shell"))).toBeNull();
});

test("打開照片：檔名在工具列，找到的資訊與工具在檢閱器；遮蔽的畫布在中間、套用在檢閱器", async ({ page }) => {
  await openShell(page);
  await addPhotos(page, ["a.jpg"]);
  await expect(page.locator(".sh-toolbar h1")).toHaveText("a.jpg");
  const inspector = page.getByRole("complementary", { name: "檢閱器" });
  await expect(inspector.getByRole("heading", { name: "工具" })).toBeVisible();

  await inspector.getByRole("button", { name: "打開遮蔽" }).click();
  await expect(page.locator(".sh-content .redact-canvas")).toBeVisible();
  await expect(inspector.getByRole("button", { name: "套用遮蔽" })).toBeVisible();
  await inspector.getByRole("button", { name: "取消" }).click();

  // 只有選項的編輯畫面放進檢閱器，中間的預覽留著
  await inspector.getByRole("button", { name: "打開加密" }).click();
  await expect(inspector.getByRole("heading", { name: "加密" })).toBeVisible();
  await expect(page.locator(".sh-content .file-main .preview")).toBeVisible();
  await inspector.getByRole("button", { name: "取消" }).click();

  // 列印追蹤點：畫布在中間，套用在檢閱器
  await inspector.getByRole("button", { name: "打開列印追蹤點" }).click();
  await expect(page.locator(".sh-stage [data-testid=print-dots-canvas]")).toBeVisible();
  await expect(inspector.getByRole("button", { name: "套用", exact: true })).toBeVisible();
});

test("檢閱器的工具列在檢閱器裡：建議的理由很長時折行，列尾的按鈕不會被推出去", async ({ page }) => {
  await openShell(page);
  // 沒有拍攝位置、有相機型號與作者，清除中繼資料的理由是最長的那一種
  const tiff = buildTiff({
    ifd0: [
      { tag: 0x0110, type: 2, value: "SECRET-MODEL" },
      { tag: 0x013b, type: 2, value: "Jane Doe" },
    ],
  });
  await page.getByTestId("file-input").setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await photo(page, tiff) });
  const inspector = page.getByRole("complementary", { name: "檢閱器" });
  await expect(inspector.getByText("檔案裡有相機或手機型號、作者或擁有者的名字")).toBeVisible();
  // 2026-12-04 回報：全站的按鈕不換行，工具清單的欄又被最長的那一列撐開，「清除」、「打開」超出檢閱器
  const overflow = await page.evaluate(() => {
    const box = document.querySelector(".sh-inspector")!.getBoundingClientRect();
    const mount = document.querySelector(".sh-inspector-mount")!;
    const rows = [...document.querySelectorAll(".sh-shelf-row")].map((row) => Math.round(row.getBoundingClientRect().right - box.right));
    return { scroll: mount.scrollWidth - mount.clientWidth, past: rows.filter((d) => d > 0) };
  });
  expect(overflow).toEqual({ scroll: 0, past: [] });
});

test("中間的預覽：PDF 畫出頁面，轉成安全的 PDF、遮蔽套用之後，新版本照樣畫得出來", async ({ page }) => {
  await openShell(page);
  await page.getByTestId("file-input").setInputFiles({ name: "notice.pdf", mimeType: "application/pdf", buffer: Buffer.from(await trackedPdf()) });
  const preview = page.getByTestId("file-preview");
  await expect(preview.getByText("共 1 頁。")).toBeVisible();
  await expect(preview.locator(".doc-page.drawn")).toHaveCount(1, { timeout: 15000 });
  expect(await audit(page)).toEqual([]);

  // 預覽、文件開啟前檢查與遮蔽各開一份 pdf.js 的文件。WebKit 第二次用同一個網址建立 Worker 時會被
  // Cross-Origin-Embedder-Policy 擋下，所以每份文件換一個網址（pdf-pages.ts）
  const inspector = page.getByRole("complementary", { name: "檢閱器" });
  const steps = page.locator(".steps");
  await inspector.getByRole("button", { name: "打開文件開啟前檢查" }).click();
  await page.getByRole("button", { name: "轉成安全的 PDF" }).click();
  await expect(steps.getByRole("button", { name: /文件開啟前檢查/ })).toBeVisible({ timeout: 20000 });
  const back = page.getByRole("button", { name: "返回" });
  if (await back.isVisible()) await back.click();
  await expect(preview.locator(".doc-page.drawn")).toHaveCount(1, { timeout: 15000 });

  await inspector.getByRole("button", { name: "打開遮蔽" }).click();
  const canvas = page.getByTestId("redact-canvas");
  await expect(canvas).toHaveAttribute("aria-busy", "false", { timeout: 15000 });
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.2);
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.3);
  await page.mouse.up();
  await inspector.getByRole("button", { name: "套用遮蔽" }).click();
  await expect(steps.getByRole("button", { name: /遮蔽/ })).toBeVisible({ timeout: 20000 });
  await expect(preview.locator(".doc-page.drawn")).toHaveCount(1, { timeout: 15000 });
});

test("中間的預覽：畫不出來的 PDF 換成檔案卡，主控台沒有錯誤", async ({ page }) => {
  await openShell(page);
  await page.getByTestId("file-input").setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from(PDF_BYTES) });
  await expect(page.getByTestId("file-preview").locator(".doc-card")).toContainText("這份 PDF 畫不出預覽");
});

test("中間的預覽：試算表先顯示存檔時開著的工作表，可以換工作表，隱藏的標出來", async ({ page }) => {
  await openShell(page);
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(await xlsx()) },
    { name: "b.ods", mimeType: "application/octet-stream", buffer: Buffer.from(await syntheticOds()) },
  ]);
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  const preview = page.getByTestId("file-preview");
  const open = async (name: string) => {
    await sidebar.locator(".sh-row-main").filter({ has: page.locator(".sh-row-label", { hasText: name }) }).click();
    await expect(page.locator(".sh-toolbar h1")).toHaveText(name);
  };
  const audits = async () => {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await audit(page)).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: "light" });
  };
  const sheet = (name: string) => preview.getByRole("region", { name: `工作表「${name}」` });

  await open("a.xlsx");
  await expect(preview.getByRole("radio", { name: "明細" })).toBeChecked();
  await expect(preview.getByRole("radio", { name: "備註（隱藏）" })).toBeVisible();
  const detail = sheet("明細");
  await expect(detail.getByRole("columnheader", { name: "D" })).toBeVisible();
  await expect(detail.getByRole("rowheader", { name: "9" })).toBeVisible();
  for (const text of ["品名", "東京", "第一 段", "2026-12-04", "12.5%", "=SUM(A1:A2)"]) await expect(detail.getByRole("cell", { name: text, exact: true })).toBeVisible();
  await expect(detail).not.toContainText("トウキョウ");
  // 寬的表格用鍵盤也捲得到
  await detail.focus();
  await expect(detail).toBeFocused();
  await audits();

  await preview.locator("label", { hasText: "封面" }).click();
  await expect(sheet("封面").getByRole("cell", { name: "封面標題" })).toBeVisible();
  await preview.locator("label", { hasText: "備註" }).click();
  await expect(preview.getByRole("radio", { name: "備註（隱藏）" })).toBeChecked();
  await expect(preview).toContainText("這個工作表設為隱藏");
  await expect(sheet("備註").getByRole("cell", { name: "不公開的備註" })).toBeVisible();
  await audits();

  await open("b.ods");
  await expect(preview.getByRole("radio", { name: "明細" })).toBeChecked();
  await expect(sheet("明細").getByRole("cell", { name: "鉛筆" })).toBeVisible();
  await expect(preview).not.toContainText("SECRET");
  await audits();
});

// 外殼換檔案時預覽的元件留著。回到選過工作表的檔案、它的預覽還沒讀完時，不能顯示上一個檔案的內容
test("中間的預覽：換到別的試算表再回來，讀完之前不顯示別的檔案的內容", async ({ page }) => {
  const a = await xlsx();
  await page.addInitScript((size: number) => {
    const w = window as unknown as { __hold: boolean; __release?: () => void };
    w.__hold = false;
    const Original = window.Worker;
    window.Worker = class extends Original {
      mine = false;
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const m = message as { kind?: string; blob?: Blob } | null;
        if (m?.kind === "preview" && m.blob instanceof Blob && m.blob.size === size) this.mine = true;
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage =
          handler &&
          ((event: MessageEvent) => {
            if (this.mine && w.__hold && event.data?.type === "previewed") {
              w.__release = () => handler.call(this, event);
              return;
            }
            return handler.call(this, event);
          });
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  }, a.length);
  await openShell(page);
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(a) },
    { name: "b.ods", mimeType: "application/octet-stream", buffer: Buffer.from(await syntheticOds()) },
  ]);
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  const preview = page.getByTestId("file-preview");
  const open = async (name: string) => {
    await sidebar.locator(".sh-row-main").filter({ has: page.locator(".sh-row-label", { hasText: name }) }).click();
    await expect(page.locator(".sh-toolbar h1")).toHaveText(name);
  };
  await open("a.xlsx");
  await preview.locator("label", { hasText: "封面" }).click();
  await expect(preview.getByRole("cell", { name: "封面標題" })).toBeVisible();
  await open("b.ods");
  await expect(preview.getByRole("cell", { name: "鉛筆" })).toBeVisible();
  await page.evaluate(() => ((window as unknown as { __hold: boolean }).__hold = true));
  await open("a.xlsx");
  await page.waitForFunction(() => typeof (window as unknown as { __release?: () => void }).__release === "function");
  await expect(preview).toContainText("正在讀取預覽");
  await expect(preview).not.toContainText("鉛筆");
  await expect(preview.getByRole("radio")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
  // 讀完之後是這個檔案自己的內容
  await expect(preview.getByRole("cell", { name: "東京" })).toBeVisible();
  await expect(preview).not.toContainText("鉛筆");
});

test("中間的預覽：Word 只顯示現在的內文，信件只顯示文字，壓縮檔列出檔名，認不得的格式是檔案卡", async ({ page }) => {
  await openShell(page);
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.docx", mimeType: "application/octet-stream", buffer: Buffer.from(await syntheticDocx()) },
    { name: "b.eml", mimeType: "message/rfc822", buffer: Buffer.from(LEGIT_EML) },
    { name: "c.zip", mimeType: "application/zip", buffer: Buffer.from(syntheticZip()) },
    { name: "d.csv", mimeType: "text/csv", buffer: Buffer.from("姓名,電話\n王小明,0912-345-678\n") },
    { name: "e.bin", mimeType: "application/octet-stream", buffer: Buffer.from([0, 1, 2, 3, 0, 0, 9]) },
  ]);
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  const preview = page.getByTestId("file-preview");
  const open = async (name: string) => {
    await sidebar.locator(".sh-row-main").filter({ has: page.locator(".sh-row-label", { hasText: name }) }).click();
    await expect(page.locator(".sh-toolbar h1")).toHaveText(name);
  };
  // 每一種預覽在淺色與深色模式都檢查一次
  const audits = async () => {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await audit(page)).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: "light" });
  };

  await open("a.docx");
  await expect(preview).toContainText(VISIBLE);
  // 刪除的追蹤修訂還在檔案裡，但不是現在的內文
  await expect(preview).not.toContainText("removed");
  await audits();

  await open("b.eml");
  await expect(preview).toContainText("十月活動通知");
  await expect(preview).toContainText("https://news.example.org/events/10");
  await expect(preview).toContainText("報告.pdf");
  await audits();

  await open("c.zip");
  await expect(preview).toContainText("notes.txt");
  await expect(preview).toContainText("photos/photo.jpg");
  await audits();

  await open("d.csv");
  await expect(preview.locator(".doc-text")).toHaveText("姓名,電話\n王小明,0912-345-678\n");
  await audits();

  await open("e.bin");
  await expect(preview.locator(".doc-card")).toContainText("無法辨識的格式");
  await audits();
});

test("檢閱器關掉時，編輯畫面排在中間的下方，輸入到一半的內容留著", async ({ page }) => {
  await openShell(page);
  await addPhotos(page, ["a.jpg"]);
  const inspector = page.getByRole("complementary", { name: "檢閱器" });
  const toggle = page.getByRole("button", { name: "顯示或隱藏檢閱器" });
  await inspector.getByRole("button", { name: "打開遮蔽" }).click();
  await toggle.click();
  await expect(inspector).toBeHidden();
  await expect(page.locator(".sh-dock").getByRole("button", { name: "套用遮蔽" })).toBeVisible();
  await toggle.click();
  await inspector.getByRole("button", { name: "取消" }).click();

  // 沒有編輯畫面時，關掉檢閱器就是藏起來
  await toggle.click();
  await expect(page.locator(".sh-dock")).toHaveCount(0);
  await toggle.click();

  await inspector.getByRole("button", { name: "打開加密" }).click();
  await inspector.getByLabel("加密用的密語").fill("correct horse battery");
  await toggle.click();
  await expect(page.locator(".sh-dock").getByLabel("加密用的密語")).toHaveValue("correct horse battery");
  await toggle.click();
  await expect(inspector.getByLabel("加密用的密語")).toHaveValue("correct horse battery");
});

test("在檔案分頁點另一個檔案開新分頁，關掉分頁回到前一個", async ({ page }) => {
  await openShell(page);
  await addPhotos(page, ["a.jpg", "b.jpg"]);
  const tabs = page.getByRole("navigation", { name: "分頁" });
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  await sidebar.getByRole("button", { name: /^a\.jpg/ }).click();
  await expect(page.locator(".sh-toolbar h1")).toHaveText("a.jpg");
  await sidebar.getByRole("button", { name: /^b\.jpg/ }).click();
  await expect(page.locator(".sh-toolbar h1")).toHaveText("b.jpg");
  await expect(tabs.locator(".sh-tab")).toHaveCount(2);
  await expect(tabs).toBeVisible();
  await tabs.getByRole("button", { name: "關閉分頁：b.jpg" }).click();
  await expect(page.locator(".sh-tabs .sh-tab")).toHaveCount(1);
  await expect(page.locator(".sh-toolbar h1")).toHaveText("a.jpg");
  await expect(page.locator(".sh-tabs")).toBeHidden();
});

test("用鍵盤關掉分頁之後焦點留在視窗裡，只有一個分頁時從檔案選單開新分頁", async ({ page }) => {
  await openShell(page);
  await addPhotos(page, ["a.jpg", "b.jpg", "c.jpg"]);
  const sidebar = page.getByRole("complementary", { name: "側邊欄" });
  await sidebar.getByRole("button", { name: /^a\.jpg/ }).click();
  await sidebar.getByRole("button", { name: /^b\.jpg/ }).click();
  await sidebar.getByRole("button", { name: /^c\.jpg/ }).click();
  await expect(page.locator(".sh-tabs .sh-tab")).toHaveCount(3);
  await page.getByRole("button", { name: "關閉分頁：c.jpg" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sh-tabs .sh-tab")).toHaveCount(2);
  await expect(page.locator(".sh-tab.active .sh-tab-main")).toBeFocused();
  await page.getByRole("button", { name: "關閉分頁：b.jpg" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sh-tabs")).toBeHidden();
  await expect(page.locator("#sh-content")).toBeFocused();

  await page.getByRole("button", { name: "檔案", exact: true }).click();
  await page.getByRole("menuitem", { name: "新分頁" }).click();
  await expect(page.locator(".sh-tabs")).toBeVisible();
  await expect(page.locator(".sh-tabs .sh-tab")).toHaveCount(2);
});

test.describe("開著動態效果", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  test("關閉的分頁播完收起來的動畫之後真的拿掉，側邊欄收起來之後鍵盤到不了", async ({ page }) => {
    await openShell(page);
    await addPhotos(page, ["a.jpg", "b.jpg"]);
    const sidebar = page.getByRole("complementary", { name: "側邊欄" });
    await sidebar.getByRole("button", { name: /^a\.jpg/ }).click();
    await sidebar.getByRole("button", { name: /^b\.jpg/ }).click();
    const tabs = page.getByRole("navigation", { name: "分頁" });
    await expect(tabs.locator(".sh-tab")).toHaveCount(2);
    await tabs.getByRole("button", { name: "關閉分頁：a.jpg" }).click();
    await expect(page.locator(".sh-tabs .sh-tab.closing")).toHaveCount(1);
    await expect(page.locator(".sh-tabs .sh-tab")).toHaveCount(1);
    await expect(page.locator(".sh-toolbar h1")).toHaveText("b.jpg");

    await page.getByRole("button", { name: "顯示或隱藏側邊欄" }).click();
    await expect(page.locator(".sh-sidebar")).toBeHidden();
    await expect(page.locator(".sh-sidebar")).toHaveJSProperty("inert", true);
    await page.getByRole("button", { name: "顯示或隱藏側邊欄" }).click();
    await expect(sidebar.getByRole("link", { name: "遮蔽" })).toBeVisible();
  });
});

test("檔案選單：一次清除全部的中繼資料、下載成一個壓縮檔，結果寫在狀態列", async ({ page }) => {
  await openShell(page);
  await addPhotos(page, ["a.jpg", "b.jpg"]);
  const fileMenu = page.getByRole("button", { name: "檔案", exact: true });
  await fileMenu.click();
  await page.getByRole("menuitem", { name: "清除 2 個檔案的中繼資料" }).click();
  await expect(page.locator(".sh-status")).toContainText("清除了 2 個檔案。");
  await fileMenu.click();
  await expect(page.getByRole("menuitem", { name: "沒有需要清除的檔案" })).toHaveAttribute("aria-disabled", "true");
  const zip = await downloadFrom(page, () => page.getByRole("menuitem", { name: "全部下載成一個壓縮檔" }).click());
  expect(zip.name).toBe("gears.zip");
  expect([...zip.data.subarray(0, 2)]).toEqual([0x50, 0x4b]);
});

// 辨識的 Worker 換成固定回覆兩段的假 Worker（同 transcribe-punct.spec.ts），其他照常建立
async function fakeTranscribe(page: Page) {
  await page.addInitScript(() => {
    const Real = globalThis.Worker;
    class Fake {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      postMessage(data: { type?: string }) {
        setTimeout(() => {
          if (data.type === "start") return this.onmessage?.({ data: { type: "ready" } });
          this.onmessage?.({ data: { type: "segments", segments: [{ start: 0, end: 2, text: "今天天氣很好" }, { start: 2, end: 4, text: "我們去公園" }], pieces: 2 } });
          this.onmessage?.({ data: { type: "done" } });
        }, 20);
      }
      terminate() {}
      addEventListener() {}
      removeEventListener() {}
    }
    globalThis.Worker = function (url: string | URL, options?: WorkerOptions) {
      return String(url).includes("transcribe.worker") ? new Fake() : new Real(url, options);
    } as unknown as typeof Worker;
  });
}

test("逐字稿：播放器在中間上方，逐字稿在中間，選項、開始與下載在檢閱器", async ({ page }) => {
  await fakeTranscribe(page);
  await openShell(page);
  await page.goto("./transcribe/");
  await page.getByTestId("file-input").setInputFiles({ name: "talk.wav", mimeType: "application/octet-stream", buffer: Buffer.from(wav(2)) });
  const inspector = page.getByRole("complementary", { name: "檢閱器" });
  await expect(page.locator(".sh-player audio")).toBeVisible();
  await expect(page.locator(".sh-stage .sh-stage-empty")).toBeVisible();
  await inspector.getByRole("button", { name: "開始轉逐字稿" }).click();
  await expect(page.locator(".sh-stage [data-testid=transcript]")).toContainText("我們去公園");
  await expect(page.locator(".sh-stage-empty")).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "下載 TXT" })).toBeVisible();
});

test("影片的關鍵影格：影格在中間，加進暫存區的按鈕在檢閱器", async ({ page }) => {
  test.setTimeout(90_000);
  await openShell(page);
  await page.goto("./video-frames/");
  const video = await recordVideo(page);
  test.skip(!video, "這個瀏覽器沒有 MediaRecorder，錄不了測試影片");
  await page.getByTestId("file-input").setInputFiles({ name: `clip.${video!.mime === "video/mp4" ? "mp4" : "webm"}`, mimeType: video!.mime, buffer: video!.data });
  await expect(page.getByTestId("frames-status")).toContainText(/挑出 \d+ 格/, { timeout: 60_000 });
  await expect(page.locator(".sh-stage [data-testid=frames] li").first()).toBeVisible();
  const inspector = page.getByRole("complementary", { name: "檢閱器" });
  await inspector.getByRole("button", { name: /放進暫存區/ }).click();
  await expect(page.getByRole("complementary", { name: "側邊欄" }).getByRole("button", { name: /^frame-.*\.jpg/ }).first()).toBeVisible();
});

test("外殼的開始畫面與檔案畫面沒有無障礙問題（WCAG 2.2 AA，淺色與深色）", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "無障礙檢查只在 Chromium 執行");
  await openShell(page);
  expect(await audit(page)).toEqual([]);
  await addPhotos(page, ["a.jpg", "b.jpg"]);
  await expect(page.locator(".sh-toolbar h1")).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await audit(page)).toEqual([]);
  await page.getByRole("complementary", { name: "檢閱器" }).getByRole("button", { name: "打開遮蔽" }).click();
  await expect(page.locator(".sh-content .redact-canvas")).toBeVisible();
  expect(await audit(page)).toEqual([]);
});
