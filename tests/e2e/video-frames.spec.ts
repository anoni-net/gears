import type { Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { SCENES_MP4, SCENES_WEBM } from "../global-setup.ts";
import { recordVideo } from "../helpers/video.ts";
import { expect, test } from "./guard.ts";

// 圖片右上角的顏色：三個場景在那裡分別是紅、綠（圓的外面）、藍（條紋之間）
async function centerColor(page: Page, index: number) {
  return page.getByTestId("frames").locator("img").nth(index).evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const c = document.createElement("canvas");
    c.width = el.naturalWidth;
    c.height = el.naturalHeight;
    const x = c.getContext("2d")!;
    x.drawImage(el, 0, 0);
    return Array.from(x.getImageData(Math.round(c.width * 0.97), Math.round(c.height * 0.03), 1, 1).data.slice(0, 3));
  });
}

// 這個環境的瀏覽器畫得出這段影片的畫面嗎。canPlayType 不可信：Linux 版的 WebKit 少了 GStreamer 的
// 解碼外掛時照樣回報可以，有外掛時也可能跳轉正常、畫到 canvas 卻全是黑的。真的 Safari 沒有這些問題
async function canDraw(page: Page, data: Buffer, mime: string): Promise<boolean> {
  return page.evaluate(
    async ([bytes, type]) => {
      const v = document.createElement("video");
      v.muted = true;
      v.src = URL.createObjectURL(new Blob([new Uint8Array(bytes as number[])], { type: type as string }));
      const timeout = (ms: number) => new Promise<false>((r) => setTimeout(() => r(false), ms));
      const event = (name: string) => new Promise<true>((r) => v.addEventListener(name, () => r(true), { once: true }));
      try {
        if (!(await Promise.race([event("loadeddata"), timeout(10_000)]))) return false;
        const seeked = event("seeked");
        v.currentTime = 0.5;
        if (!(await Promise.race([seeked, timeout(10_000)]))) return false;
        const c = document.createElement("canvas");
        c.width = 8;
        c.height = 8;
        const x = c.getContext("2d")!;
        x.drawImage(v, 0, 0, 8, 8);
        return x.getImageData(0, 0, 8, 8).data.some((value, i) => i % 4 !== 3 && value > 30);
      } finally {
        URL.revokeObjectURL(v.src);
      }
    },
    [Array.from(data), mime] as const,
  );
}

// 打開影片，應該挑出三個場景，第一格紅、最後一格藍。取消勾選第一格，其他的加進暫存區
async function pickAndAdd(page: Page) {
  const status = page.getByTestId("frames-status");
  await expect(status).toContainText(/挑出 \d+ 格/, { timeout: 60_000 });
  const frames = page.getByTestId("frames").locator("li");
  const count = await frames.count();
  expect(count).toBeGreaterThanOrEqual(3);
  expect(count).toBeLessThanOrEqual(16);
  const first = await centerColor(page, 0);
  const last = await centerColor(page, count - 1);
  expect(first[0]).toBeGreaterThan(150);
  expect(first[2]).toBeLessThan(100);
  expect(last[2]).toBeGreaterThan(150);
  expect(last[0]).toBeLessThan(100);

  // 加進暫存區之後，暫存區切到第一張新圖片
  await frames.first().getByRole("checkbox").uncheck();
  await page.getByRole("button", { name: `放進暫存區（${count - 1} 張）` }).click();
  await expect(page.locator(".preview img")).toBeVisible();
  await expect(page.locator("section.tray li").getByText(/^frame-\d+-\d\d\.\d\.jpg$/)).toHaveCount(count - 1);
  // 挑出來的影格也是圖片，讀者已經有影片，不顯示只有截圖的說明
  await expect(page.getByTestId("screenshot-help")).toHaveCount(0);
}

test("H.264 的 MP4：挑出三個場景的畫面，勾選之後加進暫存區", async ({ page }) => {
  test.skip(!existsSync(SCENES_MP4), "沒有測試影片（需要 ffmpeg）");
  await page.goto("./video-frames/");
  const data = readFileSync(SCENES_MP4);
  test.skip(!(await canDraw(page, data, "video/mp4")), "這個環境的瀏覽器畫不出 H.264 的畫面");
  await page.getByTestId("file-input").setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: data });
  await pickAndAdd(page);
});

test("VP8 的 WebM：挑出三個場景的畫面，勾選之後加進暫存區", async ({ page }) => {
  test.skip(!existsSync(SCENES_WEBM), "沒有測試影片（需要 ffmpeg）");
  await page.goto("./video-frames/");
  const data = readFileSync(SCENES_WEBM);
  test.skip(!(await canDraw(page, data, "video/webm")), "這個環境的瀏覽器畫不出 VP8 的畫面");
  await page.getByTestId("file-input").setInputFiles({ name: "clip.webm", mimeType: "video/webm", buffer: data });
  await pickAndAdd(page);
});

test("MediaRecorder 錄的 WebM（沒有索引，Firefox 跳轉不準，改成播放取樣）", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("./video-frames/");
  const video = await recordVideo(page);
  test.skip(!video, "這個瀏覽器沒有 MediaRecorder，錄不了測試影片");
  const ext = video!.mime === "video/mp4" ? "mp4" : "webm";
  await page.getByTestId("file-input").setInputFiles({ name: `clip.${ext}`, mimeType: video!.mime, buffer: video!.data });
  await pickAndAdd(page);
});

test("瀏覽器播放不了的檔案說明原因", async ({ page }) => {
  // WebKit 偶爾不回報錯誤，openVideo 等滿 30 秒才說明，測試的上限要比它長（預設也是 30 秒）
  test.setTimeout(60_000);
  await page.goto("./video-frames/");
  // 檔頭是 MP4、內容是亂碼
  const broken = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]), Buffer.alloc(4096, 7)]);
  await page.getByTestId("file-input").setInputFiles({ name: "broken.mp4", mimeType: "video/mp4", buffer: broken });
  await expect(page.getByTestId("frames-status")).toContainText("沒有辦法播放這部影片", { timeout: 40_000 });
});

test("還沒選影片時說明只有截圖怎麼找出處，按鈕打開遮蔽，選了影片之後不顯示", async ({ page }) => {
  await page.goto("./zh-cn/video-frames/");
  const help = page.getByTestId("screenshot-help");
  await expect(help.getByRole("heading", { name: "只有截图，没有视频文件？" })).toBeVisible();
  await expect(help.getByRole("listitem")).toHaveCount(3);
  // 只寫做法，不連到任何搜尋服務
  await expect(help.getByRole("link")).toHaveCount(0);
  // 其他工具沒有這一段
  await help.getByRole("button", { name: "遮蔽这张截图" }).click();
  await expect(page).toHaveURL(/\/zh-cn\/redact\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("遮蔽");
  await expect(help).toHaveCount(0);
});

test("選了圖片時說明留在檔案畫面上，按鈕用那張圖打開遮蔽", async ({ page }) => {
  await page.goto("./video-frames/");
  const data = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 390;
    c.height = 844;
    const x = c.getContext("2d")!;
    x.fillStyle = "#369";
    x.fillRect(0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await page.getByTestId("file-input").setInputFiles({ name: "screenshot.png", mimeType: "image/png", buffer: Buffer.from(data) });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("screenshot.png");
  const help = page.getByTestId("screenshot-help");
  await expect(help.getByRole("heading", { name: "這是圖片，影片的關鍵影格要有影片檔" })).toBeVisible();
  await expect(help.getByRole("listitem")).toHaveCount(3);
  await expect(help.getByRole("link")).toHaveCount(0);
  await help.getByRole("button", { name: "遮蔽這張截圖" }).click();
  // 留在同一個檔案，直接打開遮蔽的編輯畫面
  await expect(page.getByRole("heading", { level: 2, name: "遮蔽", exact: true })).toBeVisible();
  await expect(help).toHaveCount(0);
});

test("從其他工具選圖片時沒有截圖的說明", async ({ page }) => {
  await page.goto("./strip-metadata/");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.getByTestId("file-input").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("photo.png");
  await expect(page.getByTestId("screenshot-help")).toHaveCount(0);
});
