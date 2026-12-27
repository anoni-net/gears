import type { Page, WebSocketRoute } from "@playwright/test";
import { SEND_ENDPOINT } from "../../src/site.ts";
import { expect, test } from "./guard.ts";

// 假的 Send：照協定回覆，記下收到的內容。真的 Send 在 tests/send/（npm run test:send）
const ID = "0123456789abcdef";

interface Seen {
  request: { dlimit: number; timeLimit: number; authorization: string } | null;
  bytes: number;
  sockets: WebSocketRoute[];
}

async function fakeSend(page: Page, reply: (ws: WebSocketRoute, kind: "request" | "block" | "end") => void = accept): Promise<Seen> {
  const seen: Seen = { request: null, bytes: 0, sockets: [] };
  await page.routeWebSocket(SEND_ENDPOINT, (ws) => {
    seen.sockets.push(ws);
    ws.onMessage((data) => {
      if (typeof data === "string") {
        seen.request = JSON.parse(data);
        reply(ws, "request");
      } else if (data.length === 1 && data[0] === 0) reply(ws, "end");
      else {
        seen.bytes += data.length;
        reply(ws, "block");
      }
    });
  });
  return seen;
}

function accept(ws: WebSocketRoute, kind: "request" | "block" | "end") {
  if (kind === "request") ws.send(JSON.stringify({ url: "https://evil.example/download/x/", ownerToken: "owner", id: ID }));
  if (kind === "end") ws.send(JSON.stringify({ ok: true }));
}

const txt = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });

async function open(page: Page, files = [txt("名單.txt", "內容")]) {
  await page.goto("./drop-off/");
  await page.getByTestId("transfer-input").setInputFiles(files);
  await expect(page.getByTestId("transfer-files")).toBeVisible();
}
const start = (page: Page) => page.locator(".drop-off").getByRole("button", { name: "寄放檔案", exact: true });
const passphrase = (page: Page) => page.getByRole("textbox", { name: "密語" });

test("預設先加密，選好次數與時間之後寄放，連結用固定的網址組成", async ({ page }) => {
  const seen = await fakeSend(page);
  await open(page);
  // 還沒有密語時不能寄放，旁邊寫出還缺什麼
  await expect(start(page)).toBeDisabled();
  await expect(page.getByTestId("missing")).toContainText("密語");
  await passphrase(page).fill("correct horse battery");
  await page.getByText("3", { exact: true }).click();
  await page.getByText("7 天", { exact: true }).click();
  await start(page).click();

  const link = page.getByTestId("drop-off-link");
  await expect(link).toHaveValue(new RegExp(`^https://send\\.anoni\\.net/download/${ID}/#[\\w-]{22}$`));
  await expect(page.getByTestId("drop-off-onion-link")).toHaveValue(new RegExp(`^http://send\\.[a-z2-7]{56}\\.onion/download/${ID}/#[\\w-]{22}$`));
  await expect(page.getByTestId("drop-off-passphrase")).toHaveValue("correct horse battery");
  await expect(page.getByTestId("drop-off-done")).toContainText("可以下載 3 次");
  await expect(page.getByTestId("drop-off-done")).toContainText("密語用另一個管道告訴對方");
  expect(seen.request).toMatchObject({ dlimit: 3, timeLimit: 604800 });
  expect(seen.bytes).toBeGreaterThan(200);

  // 連結與密語不寫進任何儲存空間
  const stored = await page.evaluate(async () => {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, dbs.map((d) => d.name), location.href]);
  });
  expect(stored).not.toContain((await link.inputValue()).split("#")[1]!);
  expect(stored).not.toContain("correct horse battery");
  expect(stored).not.toContain(ID);
});

test("複製給對方的說明有連結與解密的網址，沒有密語", async ({ page, browserName, context }) => {
  test.skip(browserName !== "chromium", "只有 Chromium 可以在測試裡讀剪貼簿");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await fakeSend(page);
  await open(page);
  await passphrase(page).fill("correct horse battery");
  await start(page).click();
  await page.getByRole("button", { name: "複製連結與下載說明" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(await page.getByTestId("drop-off-link").inputValue());
  expect(copied).toContain("/gears/decrypt/");
  expect(copied).not.toContain("correct horse battery");
});

test("不加密時先說明任何人拿到連結都打得開，寄放之後再提醒一次", async ({ page }) => {
  await fakeSend(page);
  await open(page);
  await page.getByTestId("drop-off-encrypt").uncheck();
  await expect(page.getByText("拿到連結的人都可以下載並打開檔案")).toBeVisible();
  await expect(passphrase(page)).toHaveCount(0);
  await start(page).click();
  await expect(page.getByTestId("drop-off-done")).toContainText("檔案沒有另外加密");
  await expect(page.getByTestId("drop-off-passphrase")).toHaveCount(0);
});

test("已經是 .age 的檔案直接寄放，不再加密一次", async ({ page }) => {
  await fakeSend(page);
  await open(page, [{ name: "a.txt.age", mimeType: "application/octet-stream", buffer: Buffer.from("age-encryption.org/v1\n-> X25519 abc\nabc\n--- abc\n") }]);
  await expect(page.getByTestId("drop-off-already")).toBeVisible();
  await expect(page.getByTestId("drop-off-encrypt")).toHaveCount(0);
  await start(page).click();
  await expect(page.getByTestId("drop-off-done")).toContainText("用你們約好的密語或私鑰解密");
});

test("合計超過上限時說明，不能寄放", async ({ page }) => {
  await open(page);
  // 不必真的產生 255 MB 的檔案：換掉暫存區檔案的大小
  await page.addInitScript(() => {
    const size = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!.get!;
    Object.defineProperty(Blob.prototype, "size", { get() { return size.call(this) === 7 ? 256 * 1024 * 1024 : size.call(this); } });
  });
  await open(page, [txt("big.txt", "1234567")]);
  await expect(page.getByRole("alert")).toContainText("一次最多寄放 255.0 MB");
  await expect(start(page)).toBeDisabled();
});

test("伺服器說太頻繁、途中斷線時各自說明，填好的設定留著，可以再按一次", async ({ page }) => {
  let mode: "busy" | "drop" | "ok" = "busy";
  await fakeSend(page, (ws, kind) => {
    if (mode === "busy") {
      ws.send(JSON.stringify({ error: 429 }));
      void ws.close();
    } else if (mode === "drop" && kind === "block") void ws.close();
    else accept(ws, kind);
  });
  await open(page);
  // 不加密，每次重試不必等密語的運算
  await page.getByTestId("drop-off-encrypt").uncheck();
  await page.getByText("7 天", { exact: true }).click();
  await start(page).click();
  await expect(page.getByRole("alert")).toContainText("請等 1 分鐘");
  mode = "drop";
  await start(page).click();
  await expect(page.getByRole("alert")).toContainText("連線中斷");
  await expect(page.getByTestId("drop-off-encrypt")).not.toBeChecked();
  await expect(page.getByRole("radio", { name: "7 天" })).toBeChecked();
  mode = "ok";
  await start(page).click();
  await expect(page.getByTestId("drop-off-done")).toBeVisible();
});

test("取消與換到別的工具時停止上傳", async ({ page }) => {
  // 收到設定之後不回覆，停在上傳中
  const seen = await fakeSend(page, () => {});
  const closed = new Set<number>();
  await open(page);
  await page.getByTestId("drop-off-encrypt").uncheck();
  await start(page).click();
  await expect(page.getByTestId("drop-off-status")).toContainText("已經送出");
  await expect.poll(() => seen.request).not.toBeNull();
  seen.sockets[0]!.onClose(() => void closed.add(0));
  await page.getByRole("button", { name: "取消" }).click();
  await expect(start(page)).toBeVisible();
  await expect.poll(() => closed.size).toBe(1);

  await start(page).click();
  await expect.poll(() => seen.sockets.length).toBe(2);
  seen.sockets[1]!.onClose(() => void closed.add(1));
  await expect(page.getByTestId("drop-off-status")).toContainText("已經送出");
  await page.getByRole("button", { name: "回到桌面" }).click();
  await expect.poll(() => closed.size).toBe(2);
});

test("遠端傳送與加密之後都可以接到寄放檔案，暫存區的檔案還在", async ({ page }) => {
  await page.goto("./remote/");
  await page.getByTestId("transfer-input").setInputFiles([txt("a.txt", "a")]);
  await page.getByRole("button", { name: "送出暫存區的檔案" }).click();
  await page.getByTestId("drop-off-hint").getByRole("link").click();
  await expect(page).toHaveURL(/\/gears\/drop-off\/$/);
  await expect(page.getByTestId("transfer-files")).toContainText("gears-1.txt");
});

test("CSP 只開 Send 的上傳路徑，隱私說明有寄放檔案的一段", async ({ page }) => {
  await page.goto("./drop-off/");
  const csp = (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content"))!;
  const connect = csp.split(";").find((d) => d.trim().startsWith("connect-src"))!;
  expect(connect.split(" ").filter((s) => s.includes("send."))).toEqual(["wss://send.anoni.net/api/ws"]);
  await expect(page.getByTestId("drop-off-notes").getByRole("link")).toHaveAttribute("href", /\/privacy\/#privacy-drop-off$/);
  await page.goto("./privacy/");
  await expect(page.locator("#privacy-drop-off")).toHaveText("寄放檔案");
});

