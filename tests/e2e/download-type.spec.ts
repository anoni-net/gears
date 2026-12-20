import type { Page } from "@playwright/test";
import { expect, test } from "./guard.ts";

// 留在畫面上的下載連結與預覽圖，讀者可能按中鍵或右鍵另開分頁。HTML 與 SVG 帶著原本的類型時，
// 會被當成這個網站的網頁打開，所以下載連結一律是 application/octet-stream，SVG 的預覽用 data: 網址

// CSP 的 connect-src 不含 blob:，fetch 讀不到下載連結，改成記下每個 blob: 網址建立時的 Blob
async function add(page: Page, name: string, mimeType: string, text: string) {
  await page.addInitScript(() => {
    const made = new Map<string, Blob>();
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = create(obj);
      if (obj instanceof Blob) made.set(url, obj);
      return url;
    };
    (window as unknown as { __blobs: Map<string, Blob> }).__blobs = made;
  });
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name, mimeType, buffer: Buffer.from(text) });
}

// 清除之後才有新的版本與下載連結
async function clean(page: Page) {
  await page.getByRole("button", { name: "清除", exact: true }).click();
  return (await page.getByRole("link", { name: "下載" }).getAttribute("href"))!;
}

const blobOf = (page: Page, url: string) =>
  page.evaluate(async (u) => {
    const blob = (window as unknown as { __blobs: Map<string, Blob> }).__blobs.get(u)!;
    return { type: blob.type, text: await blob.text() };
  }, url);
const blobType = async (page: Page, url: string) => (await blobOf(page, url)).type;

test("HTML：下載連結的類型是 application/octet-stream，內容不變", async ({ page }) => {
  const body = "<html><head><title>t</title></head><body><p>hello</p></body></html>";
  await add(page, "page.html", "text/html", `<!DOCTYPE html><!-- saved from url=(0022)https://example.com/ -->${body}`);
  const href = await clean(page);
  expect(href).toMatch(/^blob:/);
  expect(await blobType(page, href)).toBe("application/octet-stream");
  expect((await blobOf(page, href)).text).toContain("<p>hello</p>");
});

test("SVG：預覽與暫存區的縮圖用 data: 網址，下載連結一樣是 application/octet-stream", async ({ page }) => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><metadata>author</metadata><!-- note --><rect width="40" height="40" fill="#088"/></svg>';
  await add(page, "shape.svg", "image/svg+xml", svg);
  const previews = page.locator("img").filter({ has: page.locator("xpath=self::*[starts-with(@src, 'data:image/svg+xml')]") });
  await expect(previews.first()).toBeVisible();
  expect(await page.locator("img[src^='blob:']").count()).toBe(0);
  const href = await clean(page);
  expect(await blobType(page, href)).toBe("application/octet-stream");
  // 清除之後的新版本一樣用 data: 網址預覽
  await expect(previews.first()).toBeVisible();
  expect(await page.locator("img[src^='blob:']").count()).toBe(0);
});
