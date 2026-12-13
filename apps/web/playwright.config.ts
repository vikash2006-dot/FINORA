import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  retries: 0,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.FINORA_TEST_WEB_URL ?? "http://localhost:3010",
    launchOptions: process.env.PLAYWRIGHT_CHROME_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
      : undefined,
  },
  webServer: process.env.FINORA_TEST_WEB_URL
    ? undefined
    : {
        command: "pnpm exec next dev --port 3010",
        url: "http://localhost:3010",
        reuseExistingServer: false,
        timeout: 120_000,
      },
});
