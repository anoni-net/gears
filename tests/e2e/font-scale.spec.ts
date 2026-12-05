import type { Page } from "@playwright/test";
import { expect, test } from "./guard.ts";

// 寬螢幕分段放大根字級（styles.css 與 shell.css 的 @media (min-width: 112rem)、140rem）。
// 視窗式外殼的根字級原本寫死 13px，不跟瀏覽器的預設字型走，螢幕再寬也不變
test.skip(({ isMobile }) => isMobile, "手機的畫面寬度固定");

const root = (page: Page) => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));

for (const [layout, path, sizes] of [
  ["原本的版面", "./", [16, 17, 18]],
  ["視窗式外殼", "./?shell=app", [14, 14.875, 15.75]],
] as const) {
  test(`${layout}：1728 寬維持原本的字級，1920 與 2560 分段放大`, async ({ page }) => {
    await page.setViewportSize({ width: 1728, height: 1000 });
    await page.goto(path);
    await expect.poll(() => root(page)).toBeCloseTo(sizes[0], 1);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect.poll(() => root(page)).toBeCloseTo(sizes[1], 1);
    await page.setViewportSize({ width: 2560, height: 1440 });
    await expect.poll(() => root(page)).toBeCloseTo(sizes[2], 1);
  });
}

test("視窗式外殼：欄寬跟著字級放大，拖曳分隔線時照滑鼠移動的距離", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto("./?shell=app");
  const sidebar = page.locator(".sh-sidebar");
  const width = async () => (await sidebar.boundingBox())!.width;
  // 236 是設計稿 13px 時的寬度，2560 寬時根字級 15.75px。欄寬有 0.2 秒的過渡，等它停下來
  await expect.poll(width).toBeCloseTo((236 / 13) * 15.75, 0);
  const before = await width();
  const splitter = page.getByRole("separator", { name: "側邊欄" });
  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await width()) - before - 40)).toBeLessThan(3);
});
