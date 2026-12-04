import type { Page } from "@playwright/test";
import { exifSegment, insertIntoJpeg, sampleTiff } from "../helpers/fixtures.ts";
import { expect, test } from "./guard.ts";

// 處理完一步之後的「接下來」（src/ui/next-steps.ts）：清除中繼資料之後提醒畫面上的內容，加密之後提醒密語與交給對方的方式

// scrypt 在瀏覽器裡要一兩秒，加密之後還會解密一次確認
test.setTimeout(90_000);

async function photo(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const c = new OffscreenCanvas(640, 480);
    const g = c.getContext("2d")!;
    g.fillStyle = "#8ec5e8";
    g.fillRect(0, 0, 640, 480);
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  return Buffer.from(insertIntoJpeg(new Uint8Array(bytes), exifSegment(sampleTiff(1))));
}

test("照片清除中繼資料之後提醒畫面上的內容，按下去打開遮蔽", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: await photo(page) });
  // 還沒處理時沒有「接下來」
  await expect(page.getByText("檔案裡找到的資訊")).toBeVisible();
  await expect(page.getByTestId("next-steps")).toHaveCount(0);

  await page.getByRole("button", { name: "清除", exact: true }).click();
  const next = page.getByTestId("next-steps");
  await expect(next.getByRole("heading", { name: "接下來" })).toBeVisible();
  await expect(next).toContainText("剛才的處理沒有改變畫面上的內容");
  await expect(next.getByRole("button", { name: "加密這個檔案" })).toBeVisible();
  await next.getByRole("button", { name: "遮蔽畫面上的個資" }).click();
  await expect(page.getByRole("heading", { name: "遮蔽", exact: true })).toBeVisible();
});

test("加密之後提醒密語用另一個管道告訴對方，可以直接打開面對面傳送", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("第三季的數字") });
  await page.getByRole("button", { name: "打開加密" }).click();
  await page.getByRole("button", { name: "產生一組密語" }).click();
  await page.getByRole("button", { name: "加密", exact: true }).click();
  await expect(page.getByTestId("history-current").getByText("加密", { exact: true })).toBeVisible({ timeout: 60_000 });

  const next = page.getByTestId("next-steps");
  await expect(next).toContainText("密語用另一個管道告訴對方");
  await expect(next.getByRole("button", { name: "用遠端傳送" })).toBeVisible();
  // 已經加密過，不再建議加密
  await expect(next.getByRole("button", { name: "加密這個檔案" })).toHaveCount(0);
  await next.getByRole("button", { name: "用面對面傳送" }).click();
  await expect(page).toHaveURL(/\/nearby\/$/);
});

// 檢查收到的檔案時不顯示，由單元測試（tests/unit/next-steps.spec.ts）涵蓋
