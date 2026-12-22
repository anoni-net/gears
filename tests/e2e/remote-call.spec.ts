import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./guard.ts";
import { startSender } from "./remote-helpers.ts";

// 遠端傳送的視訊通話（src/tools/remote/call.ts）。Chromium 用假的相機與麥克風，測試的轉送服務允許
// 區網的位址（RELAY_TEST_ICE=all），同一台機器上連得起來。其他核心沒有對應的假裝置，略過
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });
test.skip(({ browserName }) => browserName !== "chromium", "假的相機與麥克風只在 Chromium 設定");

// late：對方過一陣子才加入。伺服器配對之後才發 TURN 設定，送出端要等到配對完成
async function connected(browser: Browser, baseURL: string, late = false) {
  const permissions = ["camera", "microphone"];
  const a = await browser.newContext({ baseURL, permissions });
  const b = await browser.newContext({ baseURL, permissions });
  const sender = await a.newPage();
  const receiver = await b.newPage();
  const link = await startSender(sender);
  if (late) await sender.waitForTimeout(6000);
  await receiver.goto(link);
  await receiver.getByRole("button", { name: "加入", exact: true }).click();
  await expect(receiver.getByTestId("remote-call-start")).toBeVisible({ timeout: 20_000 });
  await expect(sender.getByTestId("remote-call-start")).toBeVisible();
  return { sender, receiver, close: () => Promise.all([a.close(), b.close()]) };
}

const playing = (page: Page, testid: string) =>
  expect.poll(() => page.getByTestId(testid).evaluate((v: HTMLVideoElement) => v.videoWidth > 0 && !v.paused), { timeout: 20_000 }).toBe(true);

test("一端邀請、另一端接聽，兩端都看得到對方的畫面，關掉鏡頭之後掛斷", async ({ browser, baseURL }) => {
  const { sender, receiver, close } = await connected(browser, baseURL!);
  await sender.getByTestId("remote-call-start").click();
  await expect(sender.getByTestId("remote-call-status")).toHaveText("等對方接聽…");
  await expect(receiver.getByTestId("remote-call-status")).toHaveText("對方邀請你視訊通話。");
  await receiver.getByTestId("remote-call-accept").click();
  for (const page of [sender, receiver]) {
    await expect(page.getByTestId("remote-call-status")).toHaveAttribute("data-state", "live", { timeout: 20_000 });
    await playing(page, "remote-video-peer");
    await playing(page, "remote-video-self");
  }
  await expect(sender.getByTestId("remote-call-cam")).toHaveText("關閉鏡頭");
  await sender.getByTestId("remote-call-cam").click();
  await expect(sender.getByTestId("remote-call-cam")).toHaveText("開啟鏡頭");
  // 關掉的按鈕整顆紅底，自己的畫面上標出關掉了什麼
  await expect(sender.getByTestId("remote-call-cam")).toHaveClass("off");
  await expect(sender.getByTestId("remote-call-off")).toHaveText("鏡頭已關閉");
  await sender.getByTestId("remote-call-mic").click();
  await expect(sender.getByTestId("remote-call-mic")).toHaveText("開啟麥克風");
  await expect(sender.getByTestId("remote-call-off").locator("li")).toHaveText(["麥克風已關閉", "鏡頭已關閉"]);
  await sender.getByTestId("remote-call-cam").click();
  await expect(sender.getByTestId("remote-call-cam")).not.toHaveClass("off");
  await expect(sender.getByTestId("remote-call-off")).toHaveText("麥克風已關閉");
  // 通話中文字訊息照樣送得到
  await receiver.getByTestId("remote-chat-input").fill("聽得到嗎");
  await receiver.getByTestId("remote-chat-input").press("Enter");
  await expect(sender.getByTestId("remote-messages")).toContainText("聽得到嗎");

  await receiver.getByTestId("remote-call-hangup").click();
  await expect(receiver.getByTestId("remote-call-ended")).toHaveText("通話已經結束。");
  await expect(sender.getByTestId("remote-call-ended")).toHaveText("對方已經掛斷，通話結束。");
  // 掛斷之後相機與麥克風都停掉了，可以再打一次
  await expect(sender.getByTestId("remote-video-self")).toHaveCount(0);
  await receiver.getByTestId("remote-call-start").click();
  await expect(sender.getByTestId("remote-call-status")).toHaveText("對方邀請你視訊通話。");
  await sender.getByTestId("remote-call-decline").click();
  await expect(receiver.getByTestId("remote-call-ended")).toHaveText("對方拒絕了通話。");
  await close();
});

test("兩端同時按下視訊通話，只接通一通", async ({ browser, baseURL }) => {
  // 對方超過 5 秒才加入，送出端一樣可以視訊
  const { sender, receiver, close } = await connected(browser, baseURL!, true);
  await Promise.all([sender.getByTestId("remote-call-start").click(), receiver.getByTestId("remote-call-start").click()]);
  for (const page of [sender, receiver]) {
    await expect(page.getByTestId("remote-call-status")).toHaveAttribute("data-state", "live", { timeout: 20_000 });
    await playing(page, "remote-video-peer");
  }
  await sender.getByTestId("remote-call-hangup").click();
  await expect(receiver.getByTestId("remote-call-ended")).toHaveText("對方已經掛斷，通話結束。");
  await close();
});

test("通話中換 TURN 的帳密：兩端重新接上線路，畫面不中斷", async ({ browser, baseURL }) => {
  const { sender, receiver, close } = await connected(browser, baseURL!);
  for (const page of [sender, receiver])
    await page.evaluate(() => {
      const w = window as unknown as { __gearsCallRenew: number; configured: number; restarts: number; states: string[] };
      Object.assign(w, { __gearsCallRenew: 1500, configured: 0, restarts: 0, states: [] });
      const proto = RTCPeerConnection.prototype;
      const { setConfiguration, setRemoteDescription } = proto;
      proto.setConfiguration = function (c) {
        w.configured++;
        return setConfiguration.call(this, c);
      };
      proto.setRemoteDescription = function (this: RTCPeerConnection, d: RTCSessionDescriptionInit) {
        w.restarts++;
        if (w.restarts === 1) this.addEventListener("connectionstatechange", () => w.states.push(this.connectionState));
        return (setRemoteDescription as (d: RTCSessionDescriptionInit) => Promise<void>).call(this, d);
      } as typeof setRemoteDescription;
    });
  await sender.getByTestId("remote-call-start").click();
  await receiver.getByTestId("remote-call-accept").click();
  const counts = (page: Page) => page.evaluate(() => (({ configured, restarts, states }) => ({ configured, restarts, states }))(window as unknown as { configured: number; restarts: number; states: string[] }));
  for (const page of [sender, receiver]) {
    await expect.poll(async () => (await counts(page)).configured, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    // 換過之後又套上新的一份描述，連線沒有斷過，畫面繼續往前
    await expect.poll(async () => (await counts(page)).restarts).toBeGreaterThanOrEqual(3);
    expect((await counts(page)).states).not.toContain("failed");
    await expect(page.getByTestId("remote-call-status")).toHaveAttribute("data-state", "live");
    const at = () => page.getByTestId("remote-video-peer").evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
    const before = await at();
    await expect.poll(at).toBeGreaterThan(before + 10);
  }
  await sender.getByTestId("remote-call-hangup").click();
  await expect(receiver.getByTestId("remote-call-ended")).toHaveText("對方已經掛斷，通話結束。");
  await close();
});

test("通話中線路斷掉：顯示正在重新接上，恢復之後畫面繼續，通話不結束", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const { sender, receiver, close } = await connected(browser, baseURL!);
  // 影音的封包全部丟掉，轉送服務的連線不受影響。網路的模擬要在建立連線之前打開，之後才改得動
  const sessions = await Promise.all([sender, receiver].map((page) => page.context().newCDPSession(page)));
  const cut = async (packetLoss: number) => {
    for (const cdp of sessions) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 1, downloadThroughput: -1, uploadThroughput: -1, packetLoss });
  };
  for (const cdp of sessions) await cdp.send("Network.enable");
  await cut(0);
  await sender.getByTestId("remote-call-start").click();
  await receiver.getByTestId("remote-call-accept").click();
  const status = (page: Page) => page.getByTestId("remote-call-status");
  for (const page of [sender, receiver]) await expect(status(page)).toHaveAttribute("data-state", "live", { timeout: 20_000 });
  await playing(sender, "remote-video-peer");
  await cut(100);
  for (const page of [sender, receiver]) await expect(status(page)).toHaveText("連線中斷，正在重新接上…", { timeout: 20_000 });
  // 比瀏覽器判定線路失敗的時間久，原本這時通話已經結束
  await sender.waitForTimeout(14_000);
  await cut(0);
  for (const page of [sender, receiver]) {
    await expect(status(page)).toHaveText("通話中", { timeout: 30_000 });
    const at = () => page.getByTestId("remote-video-peer").evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
    const before = await at();
    await expect.poll(at).toBeGreaterThan(before + 10);
  }
  await close();
});
