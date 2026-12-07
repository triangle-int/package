import { defineConfig, devices } from '@playwright/test';

// Browser tests against the real app with a faked server (tests/mock-api.ts). Run: bun run test:e2e
export default defineConfig({
	testDir: 'tests',
	timeout: 120_000,
	fullyParallel: false,
	workers: 1,
	reporter: process.env.CI ? [['github'], ['list']] : 'list',
	use: {
		...devices['iPhone 13'],
		browserName: 'chromium',
		baseURL: 'http://127.0.0.1:5174',
		trace: 'off'
	},
	webServer: {
		command: 'bunx vite dev --host 127.0.0.1 --port 5174 --strictPort',
		url: 'http://127.0.0.1:5174',
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
		// Sign-in is faked too: the test stores a session for this local Supabase URL.
		env: { VITE_SUPABASE_URL: 'http://localhost:54321', VITE_SUPABASE_PUBLISHABLE_KEY: 'test' }
	}
});
