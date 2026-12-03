import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const systemChromePath = "/usr/bin/google-chrome";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:3105",
    locale: "en-US",
    headless: true,
    acceptDownloads: true,
    ...(existsSync(systemChromePath) ? { channel: "chrome" } : {}),
  },
  webServer: {
    command: "pnpm exec next start -H 127.0.0.1 -p 3105",
    url: "http://127.0.0.1:3105",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
