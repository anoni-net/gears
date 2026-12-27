import { ONION_HOST } from "../../src/site.ts";
import { expect, test } from "../e2e/guard.ts";
import { wav } from "../helpers/audio.ts";

// guard 檢查每個測試都沒有連到網站以外的主機，主控台也沒有錯誤（CSP 擋下東西時會留下錯誤）

test("首頁在根目錄，頁尾連到 onion 的社群首頁，不記錄使用統計", async ({ page }) => {
  await page.goto("./");
  // 桌面的工具是連結，網址在根目錄（#164）
  await expect(page.getByRole("link", { name: /QR code 與條碼讀取/ })).toHaveAttribute("href", "/qr-read/");
  await expect(page.getByRole("link", { name: "匿名網路社群 anoni.net" })).toHaveAttribute("href", `http://${ONION_HOST}/`);
  await expect(page.getByTestId("analytics")).toHaveText("onion 版不記錄使用統計。");
  // 建議與回饋送到 onion 的表單伺服器，CSP 只開那一個網址
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toContain(`connect-src 'self' http://form.${ONION_HOST}/api/v1/client/`);
  expect(csp).not.toContain("form.anoni.net");
});

test("工具的網址在根目錄底下，打開之後可以換工具", async ({ page }) => {
  await page.goto("./qr-read/");
  await expect(page).toHaveURL(/\/qr-read\/$/);
  await expect(page.getByTestId("qr-input")).toBeAttached();
  await page.goto("./en/url-check/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("社群轉檔的模型由同一個 onion 網站提供，轉檔紀錄也連到這裡", async ({ page }) => {
  await page.goto("./transcribe/");
  await page.getByTestId("file-input").setInputFiles({ name: "talk.wav", mimeType: "application/octet-stream", buffer: Buffer.from(wav(2)) });
  const details = page.getByTestId("transcribe-models");
  await details.getByText("使用的模型與授權").click();
  await expect(details.locator('a[href="/models/assets/breeze-asr-25-cffe7cc/README.txt"]')).toHaveCount(1);
  await expect(details.locator('a[href*="assets.anoni.net"]')).toHaveCount(0);
  await expect(details).not.toContainText("assets.anoni.net");
  await expect(details).toContainText("下載：Hugging Face，選了這個模型才直接下載");
});

test("遠端傳送的伺服器說明：對照表不放 Cloudflare 那一欄，中繼伺服器無法得知你的 IP", async ({ page }) => {
  await page.goto("./remote/");
  await page.getByRole("button", { name: "只傳文字訊息或視訊通話" }).click();
  await expect(page.getByTestId("remote-server-link")).toHaveAttribute("href", "/remote-server/");
  await page.goto("./remote-server/");
  await expect(page.getByTestId("remote-route").locator(".node")).toHaveText(["你", "Tor", "中繼伺服器", "對方"]);
  const who = page.getByTestId("remote-who");
  await expect(who.locator("thead th")).toHaveText(["中繼伺服器", "對方"]);
  await expect(who.locator("tbody tr").nth(0).locator("td")).toHaveText(["無法得知", "無法得知"]);
  await expect(page.getByTestId("remote-server")).toContainText("你經由 onion 連線，不經過 Cloudflare。");
});

test("寄放檔案連到 Send 的 onion 版，寫明對方要用 Tor Browser，不給一般版的連結", async ({ page }) => {
  await page.routeWebSocket(`ws://send.${ONION_HOST}/api/ws`, (ws) =>
    ws.onMessage((data) => {
      if (typeof data === "string") ws.send(JSON.stringify({ id: "0123456789abcdef" }));
      else if (data.length === 1) ws.send(JSON.stringify({ ok: true }));
    }),
  );
  await page.goto("./drop-off/");
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toContain(` ws://send.${ONION_HOST}/api/ws`);
  await page.getByTestId("transfer-input").setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Send") }]);
  await expect(page.getByTestId("drop-off-notes")).toContainText("對方也要用 Tor Browser 才能打開下載連結");
  await page.getByTestId("drop-off-encrypt").uncheck();
  await page.locator(".drop-off").getByRole("button", { name: "寄放檔案", exact: true }).click();
  await expect(page.getByTestId("drop-off-link")).toHaveValue(new RegExp(`^http://send\\.${ONION_HOST.replace(".", "\\.")}/download/0123456789abcdef/#[\\w-]{22}$`));
  await expect(page.getByTestId("drop-off-onion-link")).toHaveCount(0);
  // Tor Browser 關掉 WebRTC，面對面傳送在建議 OnionShare 的地方並列寄放檔案
  await page.addInitScript(() => Object.defineProperty(globalThis, "RTCPeerConnection", { value: undefined, configurable: true }));
  await page.goto("./nearby/");
  await expect(page.getByRole("alert")).toContainText("OnionShare");
  await expect(page.getByTestId("drop-off-hint").getByRole("link")).toHaveAttribute("href", "/drop-off/");
});

test("設計原則在根目錄，桌面的了解更多、頁尾與使用者區都連到 onion 版的網址，沒有 clearnet 的 anoni.net", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("link", { name: "了解更多：瀏覽器裡就能完成" })).toHaveAttribute("href", "/about/#browser");
  await expect(page.getByTestId("about-link")).toHaveAttribute("href", "/about/");
  await expect(page.locator(".desk-user").getByRole("link", { name: "設計原則" })).toHaveAttribute("href", "/about/");
  await page.getByRole("link", { name: "了解更多：用開源本機模型加強" }).click();
  await expect(page).toHaveURL(/\/about\/#models$/);
  const about = page.getByTestId("about");
  await expect(about.getByTestId("about-models").locator("tbody tr").first()).toBeVisible();
  const hrefs = await about.locator("a").evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs.filter((h) => h.includes("anoni.net"))).toEqual([]);
  expect(hrefs.filter((h) => h.startsWith("/gears/"))).toEqual([]);
  await expect(about).not.toContainText("assets.anoni.net");
});
