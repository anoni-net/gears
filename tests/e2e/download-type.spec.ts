import type { Page } from "@playwright/test";
import { downloadFrom, expect, test } from "./guard.ts";

// blob: 網址的文件屬於這個網站。下載的網址留在畫面上的話，讀者按中鍵或右鍵另開分頁時，HTML 與 SVG
// 會被當成這個網站的網頁打開（WebKit 連 application/octet-stream 也會），所以下載是按鈕，按下時才建立
// 網址。SVG 的預覽與縮圖用 data: 網址

// CSP 的 connect-src 不含 blob:，fetch 讀不到，改成記下每個 blob: 網址建立時的 Blob
async function add(page: Page, name: string, mimeType: string, text: string) {
  await page.addInitScript(() => {
    const made: Blob[] = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob) made.push(obj);
      return create(obj);
    };
    (window as unknown as { __blobs: Blob[] }).__blobs = made;
  });
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name, mimeType, buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await expect(page.getByRole("button", { name: "下載", exact: true })).toBeVisible();
}

const lastBlob = (page: Page) =>
  page.evaluate(async () => {
    const blob = (window as unknown as { __blobs: Blob[] }).__blobs.at(-1)!;
    return { type: blob.type, text: await blob.text() };
  });

const blobLinks = (page: Page) => page.locator("a[href^='blob:']").count();

test("HTML：畫面上沒有 blob: 的連結，按下載時才建立，類型是 application/octet-stream", async ({ page }) => {
  const body = "<html><head><title>t</title></head><body><p>hello</p></body></html>";
  await add(page, "page.html", "text/html", `<!DOCTYPE html><!-- saved from url=(0022)https://example.com/ -->${body}`);
  expect(await blobLinks(page)).toBe(0);
  const file = await downloadFrom(page, () => page.getByRole("button", { name: "下載", exact: true }).click());
  expect(file.name).toBe("gears-1.html");
  expect(new TextDecoder().decode(file.data)).toContain("<p>hello</p>");
  const blob = await lastBlob(page);
  expect(blob.type).toBe("application/octet-stream");
  expect(blob.text).toContain("<p>hello</p>");
  expect(await blobLinks(page)).toBe(0);
});

test("SVG：預覽與暫存區的縮圖用 data: 網址，畫面上沒有 blob: 的圖片與連結", async ({ page }) => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><metadata>author</metadata><!-- note --><rect width="40" height="40" fill="#088"/></svg>';
  await add(page, "shape.svg", "image/svg+xml", svg);
  await expect(page.locator("img[src^='data:image/svg+xml']").first()).toBeVisible();
  expect(await page.locator("img[src^='blob:']").count()).toBe(0);
  expect(await blobLinks(page)).toBe(0);
  const file = await downloadFrom(page, () => page.getByRole("button", { name: "下載", exact: true }).click());
  expect(file.name).toBe("gears-1.svg");
  expect((await lastBlob(page)).type).toBe("application/octet-stream");
});
