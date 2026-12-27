import { defineConfig, devices } from "@playwright/test";
import { ONION_HOST } from "./src/site.ts";

// 跟真的 Send 互通的測試（anoni-net/gears#272）：寄放之後用 Send 自己的頁面下載，比對每一個位元組。
// 需要 Docker，跟一般的 npm test 分開：npm run test:send
const SEND = "http://localhost:1443/";
// Gears 用 onion 版的建置：它連的是 ws://，不必準備憑證，把主機名指到本機的 Send 就能走完整個流程，CSP 也一起生效
const GEARS_PORT = 4178;

export default defineConfig({
  testDir: "tests/send",
  forbidOnly: !!process.env.CI,
  // 2026-12-27 有一次在 CI 上，Send 的下載頁停在空白，下載按鈕沒有出現。很可能是 Send 5.3.8 以前第一次打開時會等
  // service worker、沒有時間上限（anoni-net/send#194，5.3.9 修正），當時沒有留下紀錄，不能確定。
  // 跟其他瀏覽器測試一樣重試一次，並留下失敗那一次的 trace（不是重試的那一次），再發生時才查得到
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  // Send 的下載頁用 service worker 邊下載邊解密，不能擋掉
  use: {
    baseURL: SEND,
    ...devices["Desktop Chrome"],
    locale: "en-US",
    trace: process.env.CI ? "retain-on-failure" : "off",
    launchOptions: { args: [`--host-resolver-rules=MAP send.${ONION_HOST}:80 127.0.0.1:1443`] },
  },
  webServer: [
    {
      command: `GEARS_TARGET=onion npm run build && GEARS_TARGET=onion npx vite preview --port ${GEARS_PORT} --strictPort`,
      url: `http://localhost:${GEARS_PORT}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "docker compose -f tests/send/compose.yml up --quiet-pull --force-recreate",
      url: `${SEND}__heartbeat__`,
      reuseExistingServer: !process.env.CI,
      // 第一次要下載映像
      timeout: 180_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 20_000 },
    },
  ],
});
