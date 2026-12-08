import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  outputDir: 'test-results',
  workers: process.env.CI ? 2 : undefined,
  use: {
    baseURL: process.env.TEST_URL ?? 'https://localhost:8443',
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: ['team.spec.ts', 'statistics.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
      }
    },
    {
      name: 'iphone',
      testMatch: 'browser.spec.ts',
      use: {
        ...devices['iPhone 13'],
        ...(process.env.IPHONE_CHROMIUM === '1' ? {
          browserName: 'chromium' as const,
          defaultBrowserType: 'chromium' as const,
          launchOptions: { executablePath: process.env.CHROMIUM_PATH }
        } : {})
      }
    },
    {
      name: 'statistics',
      testMatch: 'statistics.spec.ts',
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath: process.env.CHROMIUM_PATH } }
    },
    {
      name: 'team',
      testMatch: 'team.spec.ts',
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath: process.env.CHROMIUM_PATH } }
    },
    {
      name: 'android',
      testMatch: 'browser.spec.ts',
      use: {
        ...devices['Pixel 7'],
        launchOptions: { executablePath: process.env.CHROMIUM_PATH }
      }
    }
  ]
})
