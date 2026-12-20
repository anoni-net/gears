import { expect, test } from "./guard.ts";

// 練習（src/ui/PracticePage.tsx，#259）：桌面的使用者區連得到，三項練習各有步驟、「打開…」與「改用範例…」，
// 步驟引用的按鈕在工具畫面上都找得到，勾選的進度留在這個分頁，紙本的勾選卡只在列印時出現

test("從桌面打開練習頁，三項練習各有步驟，字串的鍵沒有露出來", async ({ page }) => {
  await page.goto("./");
  await page.locator(".desktop").getByRole("link", { name: /^練習/ }).click();
  await expect(page).toHaveURL(/\/gears\/practice\/$/);
  await expect(page).toHaveTitle("工作坊與自學的練習 | Gears 檔案工作台");
  await expect(page.getByRole("heading", { level: 1, name: "練習" })).toBeVisible();
  for (const id of ["photo", "screenshot", "handover"]) {
    await expect(page.getByTestId(`practice-${id}`).locator("ol li")).toHaveCount(5);
  }
  await expect(page.getByTestId("practice-progress")).toHaveText("已完成 0 項，共 3 項。");
  await expect(page.getByTestId("practice")).not.toContainText("practice.");
});

test("勾選的進度：換到工具頁再回來還在，重新載入也還在", async ({ page }) => {
  await page.goto("./practice/");
  const photo = page.getByTestId("practice-photo");
  await photo.getByRole("checkbox", { name: "做完「清除照片資訊」了" }).check();
  await expect(page.getByTestId("practice-progress")).toHaveText("已完成 1 項，共 3 項。");
  // 「打開…」只換到工具頁，不打開選檔案的視窗
  await photo.getByRole("link", { name: "打開清除中繼資料" }).click();
  await expect(page).toHaveURL(/\/gears\/strip-metadata\/$/);
  await expect(page.locator(".intro").getByRole("button", { name: "選擇檔案" })).toBeVisible();
  await page.goBack();
  await expect(photo.getByRole("checkbox", { name: "做完「清除照片資訊」了" })).toBeChecked();
  await page.reload();
  await expect(page.getByTestId("practice-progress")).toHaveText("已完成 1 項，共 3 項。");
  await photo.getByRole("checkbox", { name: "做完「清除照片資訊」了" }).uncheck();
  await expect(page.getByTestId("practice-progress")).toHaveText("已完成 0 項，共 3 項。");
});

test("第一項：改用範例照片，步驟提到的「檔案裡找到的資訊」、「清除」、「處理紀錄」、「原檔」與「下載」都找得到", async ({ page }) => {
  await page.goto("./practice/");
  await page.getByTestId("practice-photo").getByRole("button", { name: "改用範例照片" }).click();
  await expect(page).toHaveURL(/\/gears\/strip-metadata\/$/);
  await expect(page.getByRole("heading", { name: "檔案裡找到的資訊" })).toBeVisible();
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await expect(page.getByText("沒有找到可能透露身分的中繼資料。")).toBeVisible();
  await expect(page.getByRole("heading", { name: "處理紀錄" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^原檔/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "下載", exact: true })).toBeVisible();
});

test("第二項：改用範例截圖，用遮蔽打開，步驟提到的按鈕都找得到", async ({ page }) => {
  await page.goto("./practice/");
  await page.getByTestId("practice-screenshot").getByRole("button", { name: "改用範例截圖" }).click();
  await expect(page).toHaveURL(/\/gears\/redact\/$/);
  await expect(page.getByRole("button", { name: "套用遮蔽" })).toBeVisible();
  await expect(page.getByRole("button", { name: "找電話、Email 等個資" })).toBeVisible();
  await page.goto("./practice/");
  await page.getByTestId("practice-screenshot").getByRole("link", { name: "打開遮蔽" }).click();
  await expect(page.locator(".intro").getByRole("button", { name: "選擇檔案" })).toBeVisible();
});

test("做完第一項按上一頁回來，再按「打開遮蔽」看到的是工具頁，不是第一項的照片", async ({ page }) => {
  await page.goto("./practice/");
  await page.getByTestId("practice-photo").getByRole("button", { name: "改用範例照片" }).click();
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await expect(page.getByText("沒有找到可能透露身分的中繼資料。")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/gears\/practice\/$/);
  await page.getByTestId("practice-screenshot").getByRole("link", { name: "打開遮蔽" }).click();
  await expect(page).toHaveURL(/\/gears\/redact\/$/);
  await expect(page.locator(".intro").getByRole("button", { name: "選擇檔案" })).toBeVisible();
  await expect(page.locator(".tray .item")).toHaveCount(1);
});

test("第三項：照著步驟加密範例照片，面對面傳送與解密的按鈕都找得到", async ({ page }) => {
  await page.goto("./practice/");
  await page.getByTestId("practice-handover").getByRole("button", { name: "改用範例照片" }).click();
  await expect(page).toHaveURL(/\/gears\/encrypt\/$/);
  await expect(page.getByRole("group", { name: "加密方式" })).toBeVisible();
  await page.getByLabel("密語", { exact: true }).check();
  await page.getByLabel("加密用的密語").fill("correct horse battery staple");
  await page.getByRole("button", { name: "加密", exact: true }).click();
  await expect(page.getByTestId("history-current").getByText("加密", { exact: true })).toBeVisible({ timeout: 60_000 });
  // 第五步：接收的一端在暫存區點開收到的檔案，解密那一列按「打開」
  await expect(page.locator(".shelf li").filter({ hasText: "解密" }).getByRole("button", { name: "打開解密" })).toBeVisible();

  // 第三步：按「送出暫存區的檔案」之後才出現「要送出的檔案」與「開始配對」
  await page.getByRole("button", { name: "回到桌面" }).click();
  await page.locator(".desktop").getByRole("link", { name: /^面對面傳送/ }).click();
  await expect(page.getByRole("button", { name: "接收檔案" })).toBeVisible();
  await page.getByRole("button", { name: "送出暫存區的檔案" }).click();
  await expect(page.getByRole("group", { name: "要送出的檔案" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^開始配對/ })).toBeVisible();
});

test("紙本的勾選卡只在列印時出現，列印時頁首與左欄都不印", async ({ page }) => {
  await page.goto("./practice/");
  const card = page.getByTestId("practice-card");
  await expect(card).toBeHidden();
  await expect(page.getByTestId("practice-print-button")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Gears 練習勾選卡");
  for (const title of ["清除照片資訊", "遮住截圖上的個資", "加密之後交給旁邊的人（選做）"]) await expect(card).toContainText(title);
  await expect(card.locator("ol li")).toHaveCount(15);
  await expect(page.locator("#app")).toBeHidden();
  // 離開練習頁之後卡片跟著拿掉
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => {
    history.pushState(null, "", "/gears/samples/");
    dispatchEvent(new Event("gears:navigate"));
  });
  await expect(page.getByRole("heading", { level: 1, name: "範例" })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("在頁尾換語系之後，列印的勾選卡也換成那個語系", async ({ page }) => {
  await page.goto("./practice/");
  await page.locator(".languages").getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Practice" })).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("practice-card")).toContainText("Gears practice checklist");
  await expect(page.getByTestId("practice-card")).not.toContainText("練習勾選卡");
});

test("練習頁的英文版與簡體版沒有露出字串的鍵", async ({ page }) => {
  await page.goto("./en/practice/");
  await expect(page.getByRole("heading", { level: 1, name: "Practice" })).toBeVisible();
  await expect(page.getByTestId("practice")).not.toContainText("practice.");
  await page.goto("./zh-cn/practice/");
  await expect(page.getByRole("heading", { level: 1, name: "练习" })).toBeVisible();
  await expect(page.getByTestId("practice")).not.toContainText("practice.");
});
