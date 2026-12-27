import { type Page, expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { decrypt, encrypt } from "../../src/tools/age/index.ts";
import { readZip } from "../../src/core/zip.ts";
import { DropError, dropLink, dropOff } from "../../src/tools/drop-off/upload.ts";

const SITE = "http://localhost:1443/";
const options = { endpoint: "ws://localhost:1443/api/ws", downloads: 1, seconds: 3600 };
const pattern = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

// 用 Send 的下載頁取回檔案，跟收到連結的人操作相同
async function download(page: Page, link: string) {
  await page.goto(link);
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#download-btn").click()]);
  return { name: file.suggestedFilename(), data: new Uint8Array(await readFile((await file.path())!)) };
}

test("沒有另外加密的檔案：Send 下載回來的檔名與內容相同，下載次數用完就刪除", async ({ page }) => {
  // 跨過好幾個區塊，最後一塊沒有滿
  const data = pattern(200_000);
  const link = dropLink(SITE, await dropOff(new Blob([data]), "會議紀錄.bin", options));
  const status = async () => (await page.request.get(link.split("#")[0]!)).status();
  expect(await status()).toBe(200);
  const got = await download(page, link);
  expect(got.name).toBe("會議紀錄.bin");
  expect(Buffer.from(got.data).equals(data)).toBe(true);
  await expect.poll(status).toBe(404);
});

test("剛好一個區塊的檔案", async ({ page }) => {
  const data = pattern(65519);
  const got = await download(page, dropLink(SITE, await dropOff(new Blob([data]), "one.bin", options)));
  expect(Buffer.from(got.data).equals(data)).toBe(true);
});

test("先用 age 加密：Send 交出來的是 .age 檔，用密語解得回來", async ({ page }) => {
  const data = pattern(100_000);
  const sealed = await encrypt(data, { passphrase: "correct horse battery", armored: false, scryptLogN: 10 });
  const got = await download(page, dropLink(SITE, await dropOff(new Blob([sealed as Uint8Array<ArrayBuffer>]), "gears-1.age", options)));
  expect(got.name).toBe("gears-1.age");
  expect(Buffer.from(await decrypt(got.data, "correct horse battery")).equals(data)).toBe(true);
});

test("超過 Send 的上限時說明太大，效期超過上限時說明被拒絕", async () => {
  const code = (p: Promise<unknown>) => p.then(() => "ok", (e: DropError) => e.code);
  expect(await code(dropOff(new Blob([pattern(1_200_000)]), "big.bin", options))).toBe("too-large");
  expect(await code(dropOff(new Blob([pattern(10)]), "a.bin", { ...options, seconds: 30 * 86400 }))).toBe("rejected");
});

test("從 Gears 的畫面寄放兩個檔案，在 Send 下載之後用密語解密，是裝著兩個檔案的 zip", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("http://localhost:4178/drop-off/");
  await page.getByTestId("transfer-input").setInputFiles([
    { name: "名單.csv", mimeType: "text/csv", buffer: Buffer.from("姓名,電話") },
    { name: "筆記.txt", mimeType: "text/plain", buffer: Buffer.from("筆記的內容") },
  ]);
  await page.getByRole("textbox", { name: "密語" }).fill("correct horse battery");
  await page.locator(".drop-off").getByRole("button", { name: "寄放檔案", exact: true }).click();
  const link = await page.getByTestId("drop-off-link").inputValue();
  // CSP 擋下連線時會在主控台留下錯誤
  expect(errors).toEqual([]);

  const got = await download(page, link.replace(/^http:\/\/send\.[a-z2-7]{56}\.onion\//, SITE));
  expect(got.name).toBe("gears.zip.age");
  const zip = readZip(await decrypt(got.data, "correct horse battery"));
  expect(zip.entries.map((e) => e.name)).toEqual(["gears-1.csv", "gears-2.txt"]);
});
