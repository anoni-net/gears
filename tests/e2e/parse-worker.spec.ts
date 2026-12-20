import { expect, test } from "./guard.ts";

// 放進暫存區的檔案在 Worker 裡檢查（src/ui/parse-client.ts）。解析卡住時時間到就結束那個 Worker，
// 檔案照樣放進暫存區、標成沒有完成檢查，其他檔案照常

const html = (pad: string) =>
  Buffer.from(`<!DOCTYPE html><!-- saved from url=(0022)https://example.com/ --><html><head><title>t</title></head><body>${pad}</body></html>`);

test("檢查在 Worker 裡執行，找到的資訊照常列出", async ({ page }) => {
  await page.addInitScript(() => {
    const urls: string[] = [];
    (window as unknown as { __workers: string[] }).__workers = urls;
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        urls.push(String(url));
        super(url, options);
      }
    };
  });
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "page.html", mimeType: "text/html", buffer: html("a") });
  await expect(page.getByText("找到 1 項").first()).toBeVisible();
  const urls = await page.evaluate(() => (window as unknown as { __workers: string[] }).__workers);
  expect(urls.some((u) => u.includes("parse.worker"))).toBe(true);
});

test("卡住的檔案標成沒有完成檢查，其他檔案照常，卡住的仍然可以清除", async ({ page }) => {
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript((size: number) => {
    (window as unknown as { __gearsParseTimeout: number }).__gearsParseTimeout = 1500;
    // 這個大小的檔案，Worker 載入解析的程式之後的結果攔下來，模擬解析卡住
    const Original = window.Worker;
    window.Worker = class extends Original {
      stuck = false;
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const blob = (message as { blob?: Blob } | null)?.blob;
        if (blob instanceof Blob && blob.size === size) this.stuck = true;
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage = handler && ((event: MessageEvent) => (this.stuck && event.data?.type === "result" ? undefined : handler.call(this, event)));
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  }, stuck.length);
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles([
    { name: "ok.html", mimeType: "text/html", buffer: html("ok") },
    { name: "stuck.html", mimeType: "text/html", buffer: stuck },
  ]);
  const items = page.locator(".tray li.item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("找到 1 項");
  await expect(items.nth(1)).toContainText("沒有完成檢查");
  // 一次清除全部時只排進檢查完的檔案
  await expect(page.getByRole("button", { name: "清除 1 個檔案的中繼資料" })).toBeVisible();

  await items.nth(1).getByRole("button").first().click();
  await expect(page.getByTestId("findings-unchecked")).toBeVisible();
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await expect(page.getByTestId("history-current").getByText("清除中繼資料", { exact: true })).toBeVisible();
});

test("結構讀不下去的檔案標成沒有完成檢查，說明跟逾時不同", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "cut.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x10, 0x00, 0x45]) });
  await expect(page.locator(".tray li.item").first()).toContainText("沒有完成檢查");
  await expect(page.getByTestId("findings-unchecked")).toContainText("檔案的結構有問題");
});
