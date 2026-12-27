import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    launchOptions: {
      executablePath: '/home/starnex/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome',
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: [
    {
      command: 'node packages/server/dist/index.js',
      url: 'http://127.0.0.1:2567/health',
      env: {
        PORT: '2567',
        HOST: '127.0.0.1',
        CORS_ORIGIN: 'http://127.0.0.1:4173',
        PUBLIC_CLIENT_URL: 'http://127.0.0.1:4173',
        NODE_ENV: 'production',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @waterful/client exec vite preview --port 4173 --host 127.0.0.1 --strictPort',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
