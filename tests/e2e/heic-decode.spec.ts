import type { Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { sniff } from "../../src/core/bytes.ts";
import { stripMetadata } from "../../src/tools/strip-metadata/index.ts";
import { GENERATED, QR_TEXT } from "../global-setup.ts";
import { downloadFrom, expect, test } from "./guard.ts";

// 真的 HEIC 由 tests/global-setup.ts 用 pillow-heif 產生：紅底、左上角一塊綠色，帶拍攝位置。
// 瀏覽器不能直接顯示時，工作台載入 libheif 解碼。
const PHOTO = `${GENERATED}/photo.heic`;
const QR = `${GENERATED}/qr.heic`;
test.skip(!existsSync(PHOTO), "沒有 HEIC 測試檔（需要 pillow-heif）");
test.setTimeout(60_000);

const heic = (path: string) => ({ name: "IMG_0001.HEIC", mimeType: "image/heic", buffer: readFileSync(path) });

// 預覽圖上某個相對位置的顏色
async function pixel(page: Page, x: number, y: number) {
  const img = page.locator(".preview img");
  await expect(img).toBeVisible({ timeout: 30_000 });
  return img.evaluate(
    async (el: HTMLImageElement, [px, py]) => {
      await el.decode();
      const c = document.createElement("canvas");
      c.width = el.naturalWidth;
      c.height = el.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(el, 0, 0);
      return Array.from(ctx.getImageData(Math.floor(px * c.width), Math.floor(py * c.height), 1, 1).data.slice(0, 3));
    },
    [x, y] as [number, number],
  );
}

const isGreen = ([r, g, b]: number[]) => g! > 130 && r! < 90 && b! < 110;
const isRed = ([r, g, b]: number[]) => r! > 170 && g! < 90 && b! < 90;

test("HEIC 的預覽：瀏覽器不能顯示時用 libheif 解碼，顏色與位置正確", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles(heic(PHOTO));
  await expect(page.getByText("25.03300, 121.56540")).toBeVisible();
  expect(isGreen(await pixel(page, 0.2, 0.2))).toBe(true);
  expect(isRed(await pixel(page, 0.8, 0.8))).toBe(true);
});

test("從任務把 HEIC 轉成 JPEG，下載的 JPEG 沒有中繼資料", async ({ page }) => {
  await page.goto("./");
  // 桌面的工具連結只換到工具頁，選檔案由讀者在工具頁按下（不自動打開系統的選檔案視窗）
  await page.getByRole("link", { name: /打不開的 iPhone 照片/ }).click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".intro").getByRole("button", { name: "選擇檔案" }).click()]);
  await chooser.setFiles(heic(PHOTO));
  await page.getByRole("button", { name: "轉成 JPEG", exact: true }).click();
  await expect(page.getByTestId("history-current").getByText("HEIC 轉 JPEG", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("沒有找到可能透露身分的中繼資料。")).toBeVisible();
  expect(isGreen(await pixel(page, 0.2, 0.2))).toBe(true);

  const file = await downloadFrom(page, () => page.getByRole("button", { name: "下載", exact: true }).click());
  expect(file.name).toBe("gears-1.jpg");
  expect(sniff(file.data)).toBe("jpeg");
  expect((await stripMetadata.inspect(file.data, "jpeg"))).toEqual([]);
});

test("遮蔽 HEIC：解碼之後框選塗黑，輸出 JPEG", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles(heic(PHOTO));
  await page.getByRole("button", { name: "打開遮蔽" }).click();
  const canvas = page.getByTestId("redact-canvas");
  await expect(canvas).toHaveAttribute("aria-busy", "false");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await canvas.scrollIntoViewIfNeeded();
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.05, b.y + b.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * 0.3);
  await page.mouse.move(b.x + b.width * 0.45, b.y + b.height * 0.45);
  await page.mouse.up();
  await page.getByRole("button", { name: "套用遮蔽" }).click();
  await expect(page.getByTestId("history-current").getByText("遮蔽", { exact: true })).toBeVisible();
  expect(Math.max(...(await pixel(page, 0.2, 0.2)))).toBeLessThanOrEqual(24);
  expect(isRed(await pixel(page, 0.8, 0.8))).toBe(true);
});

// 兩個畫面各一個測試：同一個測試裡換頁時，前一頁還在載入的檔案會被中斷，WebKit 把它當成錯誤印在主控台
test("HEIC 裡的 QR code：檔案畫面讀得出來", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles(heic(QR));
  await expect(page.getByTestId("qr-text")).toHaveText(QR_TEXT, { timeout: 30_000 });
});

test("HEIC 裡的 QR code：QR code 讀取讀得出來", async ({ page }) => {
  await page.goto("./qr-read/");
  await page.getByTestId("qr-input").setInputFiles(heic(QR));
  await expect(page.getByTestId("qr-text")).toHaveText(QR_TEXT, { timeout: 30_000 });
});

// 解碼在 Worker 裡執行（src/ui/parse-client.ts 的 decodeHeifInWorker），一次只解一張
async function watchWorkers(page: Page, options: { swallow?: string } = {}) {
  await page.addInitScript((swallow: string | undefined) => {
    const w = window as unknown as { __kinds: string[]; __active: number; __max: number; __gearsParseTimeout?: number };
    w.__kinds = [];
    w.__active = 0;
    w.__max = 0;
    if (swallow) w.__gearsParseTimeout = 1500;
    const Original = window.Worker;
    window.Worker = class extends Original {
      kind = "";
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const kind = (message as { kind?: string } | null)?.kind ?? "";
        if (kind === "heif" || kind === "barcode") {
          this.kind = kind;
          w.__kinds.push(kind);
          w.__max = Math.max(w.__max, ++w.__active);
        }
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override terminate() {
        if (this.kind) w.__active--;
        this.kind = "";
        super.terminate();
      }
      // swallow 指定的回覆攔下來，模擬解碼卡住
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage = handler && ((event: MessageEvent) => (swallow && event.data?.type === swallow ? undefined : handler.call(this, event)));
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  }, options.swallow);
}

const workerStats = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __kinds: string[]; __max: number };
    return { kinds: w.__kinds, max: w.__max };
  });

test("瀏覽器不能顯示 HEIC 時在 Worker 裡解碼，一次只解一張", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit 能直接顯示 HEIC，不必載入 libheif");
  await watchWorkers(page);
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles(heic(PHOTO));
  expect(isGreen(await pixel(page, 0.2, 0.2))).toBe(true);
  // 預覽與自動讀條碼同時要解碼同一張，排隊一次一個
  await expect.poll(async () => (await workerStats(page)).kinds.filter((k) => k === "heif").length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  expect((await workerStats(page)).max).toBe(1);
});

test("HEIC 解碼卡住時，時間到就結束 Worker，預覽說明打不開", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit 能直接顯示 HEIC，不必載入 libheif");
  await watchWorkers(page, { swallow: "decoded" });
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles(heic(PHOTO));
  await expect(page.getByText("沒有辦法顯示這張圖片，中繼資料照樣能檢查與清除。")).toBeVisible({ timeout: 30_000 });
  expect((await workerStats(page)).kinds).toContain("heif");
});
