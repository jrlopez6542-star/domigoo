import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  use: {
    baseURL: process.env["ADMIN_BASE_URL"] || "http://127.0.0.1:3002",
    headless: true,
    launchOptions: {
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
      ...(process.env["PLAYWRIGHT_EXECUTABLE_PATH"]
        ? { executablePath: process.env["PLAYWRIGHT_EXECUTABLE_PATH"] }
        : {}),
    },
  },
});
