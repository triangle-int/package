import type { Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { api, state } from './mock-api';

export async function openGame(page: Page, delay = () => 0) {
	await page.addInitScript(() => {
		const session = {
			access_token: 'x.eyJzdWIiOiJ1MSJ9.x', token_type: 'bearer', expires_in: 360000,
			expires_at: Math.floor(Date.now() / 1000) + 360000, refresh_token: 'r',
			user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'test@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' }
		};
		localStorage.setItem('sb-localhost-auth-token', JSON.stringify(session));
	});
	await page.routeWebSocket(/\/api\/ws/, (ws) => {
		ws.onMessage(() => {});
		setTimeout(() => ws.send(JSON.stringify({ channel: 'ready', data: {} })), 200);
	});
	await page.route('http://localhost:54321/**', (r) => r.fulfill({ json: {} }));
	// No map tiles or fonts from the internet: the sheets are what's under test.
	await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
	await page.route(/\/api\//, async (r) => {
		const body = JSON.stringify(api(r.request().url()));
		const ms = delay();
		if (ms) await new Promise((done) => setTimeout(done, ms));
		await r.fulfill({ status: 200, contentType: 'application/json', body }).catch(() => {});
	});
	await page.goto('/');
	await page.getByRole('button', { name: 'Continue' }).waitFor({ timeout: 60_000 });
	await page.evaluate(async () => {
		const { game } = await import('/src/lib/game.svelte.ts');
		game.menu = false;
	});
	const rules = '/@fs' + fileURLToPath(new URL('../../../packages/game/src/index.ts', import.meta.url));
	state.solo = await page.evaluate(async (rules) => (await import(rules)).soloCatalog(), rules);
}
