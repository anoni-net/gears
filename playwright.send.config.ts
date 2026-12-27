import { defineConfig, devices } from "@playwright/test";

// 跟真的 Send 互通的測試（anoni-net/gears#272）：寄放之後用 Send 自己的頁面下載，比對每一個位元組。
// 需要 Docker，跟一般的 npm test 分開：npm run test:send
const SEND = "http://localhost:1443/";

export default defineConfig({
  testDir: "tests/send",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  // Send 的下載頁用 service worker 邊下載邊解密，不能擋掉
  use: { baseURL: SEND, ...devices["Desktop Chrome"], locale: "en-US" },
  webServer: {
    command: "docker compose -f tests/send/compose.yml up --quiet-pull --force-recreate",
    url: `${SEND}__heartbeat__`,
    reuseExistingServer: !process.env.CI,
    // 第一次要下載映像
    timeout: 180_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 20_000 },
  },
});
