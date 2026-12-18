import { expect, test } from "./guard.ts";

// 裝置量測的本機語言模型（src/ui/LocalLlmBench.tsx）：Worker 連到這台電腦上的 LM Studio。
// 測試攔下 127.0.0.1:1234 的請求，照 OpenAI 相容 API 的格式回覆，不需要真的開 LM Studio
const LOCAL = "http://127.0.0.1:1234";

function sse(chunks: string[], usage?: number) {
  const events = chunks.map((content) => ({ choices: [{ delta: { content } }] }));
  if (usage !== undefined) events.push({ choices: [], usage: { completion_tokens: usage } } as never);
  return [...events.map((e) => `data: ${JSON.stringify(e)}\n\n`), "data: [DONE]\n\n"].join("");
}

test("裝置量測：本機的語言模型只開在伺服器送的 CSP，頁面的 meta 標籤沒有", async ({ page }) => {
  const response = await page.goto("./bench/");
  const header = response!.headers()["content-security-policy"] ?? "";
  expect(header).toContain(`connect-src`);
  expect(header).toContain(LOCAL);
  expect(header).toContain("http://localhost:1234");
  const meta = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(meta).not.toContain("127.0.0.1");
  expect(meta).not.toContain("localhost");
});

test("裝置量測：連到本機的 LM Studio，列出語言模型，改寫範例文字並比對事實", async ({ page, guard }) => {
  const bodies: Record<string, unknown>[] = [];
  await page.context().route(`${LOCAL}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/v1/models") {
      return route.fulfill({
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ object: "list", data: [{ id: "qwen/qwen3.5-9b" }, { id: "text-embedding-nomic-embed-text-v1.5" }] }),
      });
    }
    bodies.push(route.request().postDataJSON() as Record<string, unknown>);
    // 第一段故意把「8小時」改成「9小時」，第二段原樣，第三段沒有 usage
    const reply = [sse(["我們部門主管", "要求把加班時數改成9小時以內。"], 12), sse(["改寫好的第二段。"], 5), sse(["第", "三", "段"])][bodies.length - 1]!;
    return route.fulfill({ contentType: "text/event-stream", headers: { "access-control-allow-origin": "*" }, body: reply });
  });
  await page.goto("./bench/");
  const section = page.getByTestId("bench-local");
  await expect(section.getByRole("textbox", { name: "端點" })).toHaveValue(LOCAL);
  await section.getByRole("button", { name: "連線並列出模型" }).click();
  await expect(page.getByTestId("bench-local-status")).toHaveText("已經連上，找到 1 個語言模型。選一個模型，再按「開始改寫」。");
  await expect(section.getByLabel("qwen/qwen3.5-9b")).toBeChecked();
  await expect(section.getByText("text-embedding-nomic-embed-text-v1.5")).toHaveCount(0);
  await section.getByRole("button", { name: "開始改寫" }).click();
  await expect(page.getByTestId("bench-local-status")).toHaveText("改寫完成。可以換一個模型再改寫一次，結果會列在下面一起比較。");

  const rows = page.getByTestId("bench-local-table").locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("少了 8");
  await expect(rows.nth(0)).toContainText("多了 9");
  // 測試的回覆一次送完，量不到產生的速度，不寫出一個不合理的數字
  await expect(rows.nth(0).locator("td").nth(3)).toHaveText("—");

  // 請求的內容：OpenAI 相容的格式、串流、不抽樣，Qwen3 加上 /no_think
  expect(bodies).toHaveLength(3);
  expect(bodies[0]).toMatchObject({ model: "qwen/qwen3.5-9b", stream: true, temperature: 0, reasoning_effort: "none", stream_options: { include_usage: true } });
  const messages = bodies[0]!.messages as { role: string; content: string }[];
  expect(messages[0]!.role).toBe("system");
  expect(messages[1]!.content).toMatch(/\/no_think$/);

  // 結果不放進複製與送出的 JSON
  await expect(page.getByTestId("bench-report")).toHaveCount(0);
  guard.requests = guard.requests.filter((url) => !url.startsWith(LOCAL));
});

test("裝置量測：本機的語言模型只能連到這台電腦，連不上時說明要檢查的地方", async ({ page, guard }) => {
  await page.context().route(`${LOCAL}/**`, (route) => route.abort("connectionrefused"));
  await page.goto("./bench/");
  const section = page.getByTestId("bench-local");
  const field = section.getByRole("textbox", { name: "端點" });
  const connect = section.getByRole("button", { name: "連線並列出模型" });

  await field.fill("http://192.168.1.10:1234");
  await connect.click();
  await expect(page.getByTestId("bench-local-status")).toHaveText("只能連到這台電腦（127.0.0.1 或 localhost），不能把文字送到別台電腦。");
  await field.fill("http://127.0.0.1:11434");
  await connect.click();
  await expect(page.getByTestId("bench-local-status")).toHaveText("目前只開放連接埠 1234，請在 LM Studio 的伺服器設定裡改回這個連接埠。");

  await field.fill("127.0.0.1:1234");
  await connect.click();
  await expect(page.getByTestId("bench-local-status")).toContainText("無法連到 127.0.0.1:1234。確認 LM Studio 的本機伺服器已經啟動");
  await expect(section.getByRole("button", { name: "開始改寫" })).toHaveCount(0);
  await expect(connect).toBeEnabled();
  guard.requests = guard.requests.filter((url) => !url.startsWith(LOCAL));
  // 被拒絕的連線，部分瀏覽器會在主控台留下紀錄
  guard.errors = guard.errors.filter((e) => !e.includes("127.0.0.1:1234"));
});

test("裝置量測：本機的伺服器不接受額外的參數時，拿掉之後再送一次", async ({ page, guard }) => {
  const bodies: Record<string, unknown>[] = [];
  await page.context().route(`${LOCAL}/**`, async (route) => {
    const cors = { "access-control-allow-origin": "*" };
    if (new URL(route.request().url()).pathname === "/v1/models") {
      return route.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify({ data: [{ id: "other-model" }] }) });
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    bodies.push(body);
    if ("reasoning_effort" in body) return route.fulfill({ status: 400, contentType: "application/json", headers: cors, body: JSON.stringify({ error: { message: "unknown field" } }) });
    return route.fulfill({ contentType: "text/event-stream", headers: cors, body: sse(["改寫。"]) });
  });
  await page.goto("./bench/");
  const section = page.getByTestId("bench-local");
  await section.getByRole("button", { name: "連線並列出模型" }).click();
  await section.getByRole("textbox", { name: "自己的文字（選填）" }).fill("一段測試文字");
  await section.getByRole("button", { name: "開始改寫" }).click();
  await expect(page.getByTestId("bench-local-status")).toHaveText("改寫完成。可以換一個模型再改寫一次，結果會列在下面一起比較。");
  expect(bodies.map((b) => "reasoning_effort" in b)).toEqual([true, false]);
  guard.requests = guard.requests.filter((url) => !url.startsWith(LOCAL));
  guard.errors = guard.errors.filter((e) => !e.includes("status of 400"));
});

test("裝置量測：連不上本機時，依瀏覽器說明它擋下的方式", async ({ page, guard, browserName }) => {
  await page.context().route(`${LOCAL}/**`, (route) => route.abort("connectionrefused"));
  await page.goto("./bench/");
  const section = page.getByTestId("bench-local");
  const status = page.getByTestId("bench-local-status");
  const connect = section.getByRole("button", { name: "連線並列出模型" });

  if (browserName === "webkit") {
    // 本機預覽是 http://localhost，Safari 不會擋下，不先寫出 Safari 的提示
    await expect(page.getByTestId("bench-local-browser")).toHaveCount(0);
  } else if (browserName === "chromium") {
    await expect(page.getByTestId("bench-local-browser")).toContainText("把「區域網路」改成「允許」");
    await connect.click();
    await expect(status).toContainText("再按一次。Chrome、Brave 這類瀏覽器會在網址列詢問");

    // 區域網路權限被封鎖時，直接說是瀏覽器擋下的
    await page.addInitScript(() => {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d: PermissionDescriptor) =>
        (d.name as string) === "local-network-access" ? Promise.resolve({ state: "denied" } as PermissionStatus) : query(d);
    });
    await page.reload();
    await connect.click();
    await expect(status).toContainText("再按一次。瀏覽器封鎖了這個網站存取區域網路");
  } else {
    await expect(page.getByTestId("bench-local-browser")).toHaveText("瀏覽器詢問是否允許這個網站存取本機網路上的裝置時，選「允許」。");
  }
  guard.requests = guard.requests.filter((url) => !url.startsWith(LOCAL));
  guard.errors = guard.errors.filter((e) => !e.includes("127.0.0.1:1234"));
});

test("裝置量測：連線一直沒有回覆時，提醒看網址列的區域網路詢問", async ({ page, guard, browserName }) => {
  // Chrome 與 Brave 的區域網路權限還沒決定時，連線會一直等讀者回答，這裡用延遲回覆模擬
  test.skip(browserName !== "chromium", "只有 Chromium 會等區域網路的詢問");
  await page.context().route(`${LOCAL}/**`, async (route) => {
    await new Promise((r) => setTimeout(r, 6500));
    await route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ data: [{ id: "m" }] }) });
  });
  await page.goto("./bench/");
  await page.getByTestId("bench-local").getByRole("button", { name: "連線並列出模型" }).click();
  const status = page.getByTestId("bench-local-status");
  await expect(status).toHaveText("連線中…");
  await expect(status).toContainText("還在等瀏覽器回覆。網址列可能跳出了", { timeout: 6000 });
  await expect(status).toHaveText("已經連上，找到 1 個語言模型。選一個模型，再按「開始改寫」。", { timeout: 6000 });
  guard.requests = guard.requests.filter((url) => !url.startsWith(LOCAL));
});
