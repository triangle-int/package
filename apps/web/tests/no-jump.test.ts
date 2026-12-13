import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { api, off, state } from './mock-api';

// Opens every sheet with a slow server (answers arrive one by one, well after the sheet has
// appeared) and watches the sheet's title bar every frame. Loading skeletons must have the loaded
// shape, so the sheet may not move by more than 1px while its data comes in.

const panels: [string, object][] = [
	['business', { kind: 'building', id: 1, type: 'business' }],
	["rival's business", { kind: 'building', id: 6, type: 'business' }],
	['upgrader', { kind: 'building', id: 2, type: 'upgrader' }],
	['my cave', { kind: 'building', id: 7, type: 'cave' }],
	['free cave', { kind: 'building', id: 8, type: 'cave' }],
	['storage', { kind: 'building', id: 3, type: 'storage' }],
	['satellite', { kind: 'building', id: 4, type: 'satellite' }],
	['market', { kind: 'building', id: 5, type: 'market' }],
	['build', { kind: 'build', at: off(-0.0003, 0.0002) }],
	['send, both ends set', { kind: 'send', fromId: 2, toId: 3 }],
	['send, picking', { kind: 'send' }],
	['deliveries', { kind: 'routes' }],
	['bazaar feed', { kind: 'bazaar', tab: 'feed' }],
	['bazaar shops', { kind: 'bazaar', tab: 'shops' }],
	['bazaar orders', { kind: 'bazaar', tab: 'orders' }],
	['my shop', { kind: 'bazaar', tab: 'mine' }],
	['shop', { kind: 'shop', id: 'u2' }],
	['item', { kind: 'item', name: 'wheel' }],
	['item buy offers', { kind: 'item', name: 'wheel', tab: 'bids' }],
	['player', { kind: 'player', id: 'u2' }],
	['letters', { kind: 'letters' }],
	['letters with a player', { kind: 'letters', id: 'u2' }],
	['ideas', { kind: 'ideas' }],
	['ideas planned', { kind: 'ideas', tab: 'planned' }],
	['one idea', { kind: 'ideas', id: 2 }],
	['help', { kind: 'support' }],
	['city orders', { kind: 'orders' }],
	['leaderboard', { kind: 'orders', tab: 'board' }],
	['new post', { kind: 'post', tradeId: 41 }],
	['state market', { kind: 'solo' }],
	['inventory', { kind: 'inventory' }],
	['profile', { kind: 'profile' }]
];

// While `slow`, sheet data arrives in steps: 400 ms, 700 ms, 1000 ms... after the request.
type Frame = { t: number; top: number; parts: string };
let slow = false;
let step = 0;

async function setUp(page: Page) {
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
		const ms = slow ? 400 + 300 * step++ : 0;
		if (ms) await new Promise((done) => setTimeout(done, ms));
		await r.fulfill({ status: 200, contentType: 'application/json', body }).catch(() => {});
	});
	await page.goto('/');
	await page.waitForFunction(async () => {
		const { game } = await import('/src/lib/game.svelte.ts');
		return !!game.me;
	}, null, { timeout: 60_000 });
	await page.evaluate(async () => {
		const { game } = await import('/src/lib/game.svelte.ts');
		game.menu = false;
	});
	const rules = '/@fs' + fileURLToPath(new URL('../../../packages/game/src/index.ts', import.meta.url));
	state.solo = await page.evaluate(async (rules) => (await import(rules)).soloCatalog(), rules);
	// Warm up: the first sheet opened after a cold start waits on the dev server compiling it.
	for (const [, panel] of panels) {
		await page.evaluate(async (panel) => {
			const { game } = await import('/src/lib/game.svelte.ts');
			game.open(panel as never);
		}, panel);
		await page.waitForTimeout(150);
	}
	await page.waitForTimeout(1000);
}

test.describe('sheets keep still while their data loads', () => {
	let page: Page;
	test.beforeAll(async ({ browser }) => {
		page = await browser.newPage();
		await setUp(page);
	});
	test.afterAll(() => page.close());

	for (const [name, panel] of panels) {
		test(name, async () => {
			await page.evaluate(async () => {
				const { game } = await import('/src/lib/game.svelte.ts');
				game.close();
			});
			await page.waitForTimeout(300);
			slow = true;
			step = 0;
			// Every frame from the first one the sheet shows in: where its title bar is.
			await page.evaluate(async (panel) => {
				const w = window as unknown as { frames_: Frame[] };
				// What changed size, to say why it moved: each block in the sheet's body and its height.
				const describe = (s: Element) =>
					[...s.querySelectorAll('.body > *, .card > *, .card .line > *')]
						.map((e) => `${e.tagName.toLowerCase()}${e.className ? '.' + String(e.className).split(' ')[0] : ''}=${Math.round(e.getBoundingClientRect().height)}`)
						.join(' ');
				w.frames_ = [];
				const t0 = performance.now();
				const tick = () => {
					const s = document.querySelector('section.sheet, .vsheet');
					const h = s?.querySelector('header, .float');
					// Only once its opening animation (or vaul's slide-in transition) is over.
					if (s && h && !s.getAnimations().some((a) => (a instanceof CSSAnimation || a instanceof CSSTransition) && a.playState === 'running'))
						w.frames_.push({ t: performance.now() - t0, top: h.getBoundingClientRect().top, parts: describe(s) });
					if (performance.now() - t0 < 3500) requestAnimationFrame(tick);
				};
				requestAnimationFrame(tick);
				const { game } = await import('/src/lib/game.svelte.ts');
				game.open(panel as never);
			}, panel);
			await page.waitForTimeout(3700);
			slow = false;
			const frames = await page.evaluate(() => (window as unknown as { frames_: Frame[] }).frames_);
			const settled = frames;
			expect(settled.length, 'the sheet never showed').toBeGreaterThan(10);
			const tops = settled.map((f) => Math.round(f.top));
			const moves = settled
				.map((f, i) => ({ f, prev: settled[i - 1] }))
				.filter(({ f, prev }) => prev && Math.abs(f.top - prev.top) > 1)
				.map(({ f, prev }) => `\n  at ${Math.round(f.t)}ms ${Math.round(prev.top)}px -> ${Math.round(f.top)}px\n    before: ${prev.parts}\n    after:  ${f.parts}`);
			// No row is squashed below its content (lines overlapping each other).
			const squashed = await page.evaluate(() =>
				[...document.querySelectorAll('section.sheet .body > *, .vsheet .body > *')]
					.filter((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== 'auto')
					.map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} ${e.clientHeight}px < ${e.scrollHeight}px`)
			);
			expect(squashed, 'rows squashed below their content').toEqual([]);
			expect(Math.max(...tops) - Math.min(...tops), `title bar moved (start ${tops[0]}px): ${moves.join(', ')}`).toBeLessThanOrEqual(1);
		});
	}
});
