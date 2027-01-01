import { defineConfig, devices } from "@playwright/test";

const origin = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30000,
  expect: { timeout: 8000 },
  reporter: "list",
  fullyParallel: true,
  workers: 2,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: origin,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3100",
    url: origin,
    timeout: 60000,
    env: { GEMINI_API_KEY: "" },
    reuseExistingServer: false,
  },
});
