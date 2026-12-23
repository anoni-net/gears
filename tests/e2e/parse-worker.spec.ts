import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./guard.ts";

// 放進暫存區的檔案在 Worker 裡檢查（src/ui/parse-client.ts）。解析卡住時時間到就結束那個 Worker，
// 檔案照樣放進暫存區、標成沒有完成檢查，其他檔案照常

const html = (pad: string) =>
  Buffer.from(`<!DOCTYPE html><!-- saved from url=(0022)https://example.com/ --><html><head><title>t</title></head><body>${pad}</body></html>`);

test("檢查在 Worker 裡執行，找到的資訊照常列出", async ({ page }) => {
  await page.addInitScript(() => {
    const urls: string[] = [];
    (window as unknown as { __workers: string[] }).__workers = urls;
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        urls.push(String(url));
        super(url, options);
      }
    };
  });
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "page.html", mimeType: "text/html", buffer: html("a") });
  await expect(page.getByText("找到 1 項").first()).toBeVisible();
  const urls = await page.evaluate(() => (window as unknown as { __workers: string[] }).__workers);
  const url = urls.find((u) => u.includes("parse.worker"));
  expect(url).toBeTruthy();
  // 解析用的 Worker 送自己的 CSP（vite.config.ts 的 WORKER_CSP），只能連自己的網域。頁面的標頭照舊
  const csp = await page.evaluate(async (u) => {
    const worker = await fetch(u);
    const doc = await fetch(location.href);
    return { worker: worker.headers.get("content-security-policy"), page: doc.headers.get("content-security-policy"), coep: worker.headers.get("cross-origin-embedder-policy"), permissions: doc.headers.get("permissions-policy"), referrer: doc.headers.get("referrer-policy") };
  }, url!);
  expect(csp.worker).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
  expect(csp.coep).toBe("require-corp");
  expect(csp.page).toContain("https://*.hf.co");
  // 相機與麥克風只給頁面自己，其他裝置權限關掉
  expect(csp.permissions).toContain("camera=(self), microphone=(self), geolocation=()");
  expect(csp.referrer).toBe("no-referrer");
});

test("卡住的檔案標成沒有完成檢查，其他檔案照常，卡住的仍然可以清除", async ({ page }) => {
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript((size: number) => {
    (window as unknown as { __gearsParseTimeout: number }).__gearsParseTimeout = 1500;
    // 這個大小的檔案，Worker 載入解析的程式之後的結果攔下來，模擬解析卡住
    const Original = window.Worker;
    window.Worker = class extends Original {
      stuck = false;
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const blob = (message as { blob?: Blob } | null)?.blob;
        if (blob instanceof Blob && blob.size === size) this.stuck = true;
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage = handler && ((event: MessageEvent) => (this.stuck && event.data?.type === "result" ? undefined : handler.call(this, event)));
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  }, stuck.length);
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles([
    { name: "ok.html", mimeType: "text/html", buffer: html("ok") },
    { name: "stuck.html", mimeType: "text/html", buffer: stuck },
  ]);
  const items = page.locator(".tray li.item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("找到 1 項");
  await expect(items.nth(1)).toContainText("沒有完成檢查");
  // 一次清除全部時只排進檢查完的檔案
  await expect(page.getByRole("button", { name: "清除 1 個檔案的中繼資料" })).toBeVisible();

  await items.nth(1).getByRole("button").first().click();
  await expect(page.getByTestId("findings-unchecked")).toBeVisible();
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await expect(page.getByTestId("history-current").getByText("清除中繼資料", { exact: true })).toBeVisible();
});

test("結構讀不下去的檔案標成沒有完成檢查，說明跟逾時不同", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "cut.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x10, 0x00, 0x45]) });
  await expect(page.locator(".tray li.item").first()).toContainText("沒有完成檢查");
  await expect(page.getByTestId("findings-unchecked")).toContainText("檔案的結構有問題");
});

// 清除在 Worker 裡執行。這個大小的檔案，Worker 清除完的結果攔下來，模擬清除卡住
const hangRun = (size: number) => {
  const Original = window.Worker;
  window.Worker = class extends Original {
    stuck = false;
    override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
      const m = message as { kind?: string; blob?: Blob } | null;
      if (m?.kind === "run" && m.blob instanceof Blob && m.blob.size === size) this.stuck = true;
      super.postMessage(message, options as StructuredSerializeOptions);
    }
    override set onmessage(handler: ((event: MessageEvent) => void) | null) {
      super.onmessage = handler && ((event: MessageEvent) => (this.stuck && event.data?.type === "ran" ? undefined : handler.call(this, event)));
    }
    override get onmessage() {
      return super.onmessage;
    }
  };
};

test("清除卡住時出現「停止」，按下之後檔案維持原樣、沒有錯誤訊息，焦點回到清除", async ({ page }) => {
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript(hangRun, stuck.length);
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles([
    { name: "stuck.html", mimeType: "text/html", buffer: stuck },
    { name: "ok.html", mimeType: "text/html", buffer: html("ok") },
  ]);
  await expect(page.locator(".tray li.item")).toHaveCount(2);
  await page.locator(".tray li.item").nth(0).getByRole("button").first().click();
  const clear = page.getByRole("button", { name: "清除", exact: true });
  await clear.click();
  const stop = page.getByTestId("stop");
  await expect(stop).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(clear).toBeEnabled();
  await expect(clear).toBeFocused();
  await expect(page.locator("p.error")).toHaveCount(0);
  await expect(page.getByTestId("history-current")).toHaveCount(0);
  // 另一個檔案照常可以清除
  await page.locator(".tray li.item").nth(1).getByRole("button").first().click();
  await clear.click();
  await expect(page.getByTestId("history-current").getByText("清除中繼資料", { exact: true })).toBeVisible();
});

test("一次清除全部時按「停止」，結束這一批，說明清除了幾個", async ({ page }) => {
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript(hangRun, stuck.length);
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles([
    { name: "ok.html", mimeType: "text/html", buffer: html("ok") },
    { name: "stuck.html", mimeType: "text/html", buffer: stuck },
    { name: "later.html", mimeType: "text/html", buffer: html("later-later") },
  ]);
  await page.getByRole("button", { name: "清除 3 個檔案的中繼資料" }).click();
  await page.getByTestId("stop").click();
  await expect(page.getByText("已經停止，清除了 1 個檔案，其他的維持原樣。")).toBeVisible();
  await expect(page.locator(".tray li.item").nth(1)).toContainText("找到 1 項");
  await expect(page.locator(".tray li.item").nth(2)).toContainText("找到 1 項");
});

test("清除卡住時清空暫存區：結束清除，不再忙碌，可以再放進檔案", async ({ page }) => {
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript(hangRun, stuck.length);
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "stuck.html", mimeType: "text/html", buffer: stuck });
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await expect(page.getByTestId("stop")).toBeVisible();
  const empty = page.getByRole("button", { name: "清空暫存區" });
  await empty.click();
  await page.getByRole("button", { name: "再按一次清空" }).click();
  await expect(page.locator(".tray li.item")).toHaveCount(0);
  await expect(page.getByTestId("stop")).toHaveCount(0);
  await expect(page.getByText("處理中…")).toHaveCount(0);
  await page.getByTestId("file-input").setInputFiles({ name: "ok.html", mimeType: "text/html", buffer: html("ok") });
  await expect(page.locator(".tray li.item").first()).toContainText("找到 1 項");
  await page.getByRole("button", { name: "清除", exact: true }).click();
  await expect(page.getByTestId("history-current").getByText("清除中繼資料", { exact: true })).toBeVisible();
});

test("視窗式外殼：單一檔案的停止在檢閱器，一次清除全部的停止在狀態列，都沒有無障礙問題", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript(hangRun, stuck.length);
  await page.goto("./?shell=app");
  await page.getByTestId("file-input").first().setInputFiles({ name: "stuck.html", mimeType: "text/html", buffer: stuck });
  const inspector = page.getByRole("complementary", { name: "檢閱器" });
  const clear = inspector.getByRole("button", { name: "清除", exact: true });
  await clear.click();
  const stop = inspector.getByTestId("stop");
  await expect(stop).toBeVisible();
  // 停止是列按鈕旁邊的按鈕，不包在列按鈕裡
  expect(await stop.evaluate((el) => el.parentElement!.closest("button"))).toBeNull();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(clear).toBeFocused();

  await page.getByTestId("file-input").first().setInputFiles({ name: "ok.html", mimeType: "text/html", buffer: html("ok") });
  await page.getByRole("button", { name: "檔案", exact: true }).click();
  await page.getByRole("menuitem", { name: "清除 2 個檔案的中繼資料" }).click();
  const status = page.locator(".sh-status");
  const batchStop = status.getByTestId("stop");
  await expect(batchStop).toBeVisible();
  await expect(status.getByText("處理中…", { exact: true })).toHaveCount(0); // 只寫批次的進度
  const [bar, button] = await Promise.all([status.boundingBox(), batchStop.boundingBox()]);
  expect(button!.height).toBeGreaterThanOrEqual(24);
  expect(button!.y + button!.height).toBeLessThanOrEqual(bar!.y + bar!.height + 1); // 沒有被狀態列切掉
  const axe2 = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe2.violations.map((v) => v.id)).toEqual([]);
  await batchStop.click();
  await expect(status.getByText(/已經停止，清除了 \d 個檔案/)).toBeVisible();
  await expect(status).toBeFocused();
});

// 視窗式外殼的預覽也在 Worker 裡讀（src/ui/preview-read.ts）。預覽是自動執行的，卡住時時間到就改顯示檔案卡
test("預覽在 Worker 裡讀，卡住時換成檔案卡，其他檔案的預覽照常", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript((size: number) => {
    const w = window as unknown as { __gearsParseTimeout: number; __replies: string[] };
    w.__gearsParseTimeout = 1500;
    w.__replies = [];
    const Original = window.Worker;
    window.Worker = class extends Original {
      stuck = false;
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const m = message as { kind?: string; blob?: Blob } | null;
        if (m?.kind === "preview" && m.blob instanceof Blob && m.blob.size === size) this.stuck = true;
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage =
          handler &&
          ((event: MessageEvent) => {
            if (event.data?.type === "previewed") w.__replies.push(this.stuck ? "held" : "previewed");
            return this.stuck && event.data?.type === "previewed" ? undefined : handler.call(this, event);
          });
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  }, stuck.length);
  await page.goto("./?shell=app");
  await page.getByTestId("file-input").first().setInputFiles({ name: "stuck.html", mimeType: "text/html", buffer: stuck });
  const preview = page.getByTestId("file-preview");
  await expect(preview.locator(".doc-card")).toBeVisible();
  await expect(preview).not.toContainText("stuck-stuck-stuck");
  await page.getByTestId("file-input").first().setInputFiles({ name: "ok.html", mimeType: "text/html", buffer: html("ok-ok") });
  await expect(preview).toContainText("ok-ok");
  const replies = await page.evaluate(() => (window as unknown as { __replies: string[] }).__replies);
  expect(replies).toContain("previewed");
});

test("檢查卡住時清空暫存區：馬上不再忙碌，不必等到逾時", async ({ page }) => {
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript((size: number) => {
    // 逾時設得很長，畫面在這之前就不再忙碌，代表是清空時結束了檢查
    (window as unknown as { __gearsParseTimeout: number }).__gearsParseTimeout = 120_000;
    const Original = window.Worker;
    window.Worker = class extends Original {
      stuck = false;
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const m = message as { kind?: string; blob?: Blob } | null;
        if (m?.kind === "inspect" && m.blob instanceof Blob && m.blob.size === size) this.stuck = true;
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage = handler && ((event: MessageEvent) => (this.stuck && event.data?.type === "result" ? undefined : handler.call(this, event)));
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  }, stuck.length);
  await page.goto("./");
  // 暫存區有檔案時才有清空的按鈕
  await page.getByTestId("file-input").setInputFiles({ name: "first.html", mimeType: "text/html", buffer: html("first") });
  await expect(page.locator(".tray li.item")).toHaveCount(1);
  await page.getByTestId("file-input").setInputFiles({ name: "stuck.html", mimeType: "text/html", buffer: stuck });
  await expect(page.getByText("處理中…").first()).toBeVisible();
  await page.getByRole("button", { name: "清空暫存區" }).click();
  await page.getByRole("button", { name: "再按一次清空" }).click();
  await expect(page.getByText("處理中…")).toHaveCount(0, { timeout: 5000 });
  await page.getByTestId("file-input").setInputFiles({ name: "ok.html", mimeType: "text/html", buffer: html("ok") });
  await expect(page.locator(".tray li.item")).toHaveCount(1);
  await expect(page.locator(".tray li.item").first()).toContainText("ok.html");
});

test("窄螢幕上出現「停止」時，兩顆按鈕換到說明下面，說明維持原本的寬度", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript(hangRun, stuck.length);
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "stuck.html", mimeType: "text/html", buffer: stuck });
  const card = page.locator(".shelf li.recommended").first();
  await card.getByRole("button", { name: "清除", exact: true }).click();
  const stop = card.getByTestId("stop");
  await expect(stop).toBeVisible();
  const [box, name, button] = await Promise.all([card.boundingBox(), card.locator(".shelf-name").boundingBox(), stop.boundingBox()]);
  expect(name!.width).toBeGreaterThan(box!.width * 0.6);
  expect(button!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 1);
  await stop.click();
  await expect(stop).toHaveCount(0);
});

// 查證也在 Worker 裡讀（src/ui/verify-read.ts）。打開查證時自動執行，卡住時時間到就只把那個檔案標成讀不出來
test("查證在 Worker 裡讀，卡住的檔案標成讀不出來，其他檔案照常", async ({ page }) => {
  const stuck = html("stuck-stuck-stuck");
  await page.addInitScript((size: number) => {
    const w = window as unknown as { __gearsParseTimeout: number; __replies: string[] };
    w.__gearsParseTimeout = 1500;
    w.__replies = [];
    const Original = window.Worker;
    window.Worker = class extends Original {
      stuck = false;
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        const m = message as { kind?: string; blob?: Blob } | null;
        if (m?.kind === "verify" && m.blob instanceof Blob && m.blob.size === size) this.stuck = true;
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage =
          handler &&
          ((event: MessageEvent) => {
            if (event.data?.type === "verified") w.__replies.push(this.stuck ? "held" : "verified");
            return this.stuck && event.data?.type === "verified" ? undefined : handler.call(this, event);
          });
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  }, stuck.length);
  await page.goto("./verify/");
  await page.getByTestId("file-input").setInputFiles([
    { name: "stuck.html", mimeType: "text/html", buffer: stuck },
    { name: "ok.html", mimeType: "text/html", buffer: html("ok") },
  ]);
  // 逾時不說成檔案損壞
  await expect(page.getByText("這個檔案讀了太久，已經先停下來")).toHaveCount(1);
  await expect(page.getByText("這個檔案讀不出來，可能已經損壞")).toHaveCount(0);
  const replies = await page.evaluate(() => (window as unknown as { __replies: string[] }).__replies);
  expect(replies).toContain("verified");
});

test("查證一次最多兩個 Worker，檔案多時排隊，每個檔案都讀得完", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __active: number; __max: number; __count: number };
    w.__active = 0;
    w.__max = 0;
    w.__count = 0;
    const Original = window.Worker;
    window.Worker = class extends Original {
      verifying = false;
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        if ((message as { kind?: string } | null)?.kind === "verify") {
          this.verifying = true;
          w.__count++;
          w.__max = Math.max(w.__max, ++w.__active);
        }
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override terminate() {
        if (this.verifying) w.__active--;
        this.verifying = false;
        super.terminate();
      }
    };
  });
  await page.goto("./verify/");
  await page.getByTestId("file-input").setInputFiles(Array.from({ length: 12 }, (_, i) => ({ name: `p${i}.html`, mimeType: "text/html", buffer: html(`page-${i}`) })));
  await expect(page.getByText("12 個檔案", { exact: false }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("整理中…")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("p.error")).toHaveCount(0);
  const { max, count } = await page.evaluate(() => {
    const w = window as unknown as { __max: number; __count: number };
    return { max: w.__max, count: w.__count };
  });
  expect(count).toBe(12);
  expect(max).toBe(2);
});

test("文件開啟前檢查在 Worker 裡執行，卡住時標成沒有完整檢查，不當成沒有找到", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __gearsParseTimeout: number; __kinds: string[]; __ended: number };
    w.__gearsParseTimeout = 1500;
    w.__kinds = [];
    w.__ended = 0;
    // 開啟前檢查的結果攔下來，模擬解析卡住。放進暫存區時的檢查照常
    const Original = window.Worker;
    window.Worker = class extends Original {
      kind = "";
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        this.kind = (message as { kind?: string } | null)?.kind ?? "";
        w.__kinds.push(this.kind);
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override terminate() {
        if (this.kind === "doc-check") w.__ended++;
        super.terminate();
      }
      override set onmessage(handler: ((event: MessageEvent) => void) | null) {
        super.onmessage = handler && ((event: MessageEvent) => (event.data?.type === "checked" ? undefined : handler.call(this, event)));
      }
      override get onmessage() {
        return super.onmessage;
      }
    };
  });
  await page.goto("./");
  await page.getByTestId("file-input").setInputFiles({ name: "page.html", mimeType: "text/html", buffer: html("a") });
  // 打開檔案時工具列表自動檢查一次，時間到之後建議仔細檢查
  await expect(page.getByText(/^建議/).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ended: number }).__ended)).toBe(1);
  await page.goto("./doc-check/");
  await page.getByTestId("file-input").setInputFiles({ name: "page.html", mimeType: "text/html", buffer: html("a") });
  await expect(page.getByTestId("doc-check-verdict")).toContainText("沒有辦法完整檢查", { timeout: 15_000 });
  await expect(page.getByText("檢查太久，已經停下來。", { exact: false })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __kinds: string[] }).__kinds)).toContain("doc-check");
});
