import { expect, test, type Page } from '@playwright/test';
import { openGame } from './game-page';
import { off } from './mock-api';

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
	await openGame(page, () => slow ? 400 + 300 * step++ : 0);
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
			const minFrames = 11;
			const settled = await page.evaluate(async ({ panel, minFrames }) => {
				const { game } = await import('/src/lib/game.svelte.ts');
				// What changed size, to say why it moved: each block in the sheet's body and its height.
				const describe = (s: Element) =>
					[...s.querySelectorAll('.body > *, .card > *, .card .line > *')]
						.map((e) => `${e.tagName.toLowerCase()}${e.className ? '.' + String(e.className).split(' ')[0] : ''}=${Math.round(e.getBoundingClientRect().height)}`)
						.join(' ');
				const frames: Frame[] = [];
				const t0 = performance.now();
				game.open(panel as never);
				// Cover the whole loading window even on fast machines. Slow CI renderers
				// may need longer to collect enough frames after the opening transition.
				while (performance.now() - t0 < 15_000) {
					await new Promise(requestAnimationFrame);
					const s = document.querySelector('.vsheet');
					const h = s?.querySelector('header, .float');
					// Only once its opening animation (or vaul's slide-in transition) is over.
					if (s && h && !s.getAnimations().some((a) => (a instanceof CSSAnimation || a instanceof CSSTransition) && a.playState === 'running'))
						frames.push({ t: performance.now() - t0, top: h.getBoundingClientRect().top, parts: describe(s) });
					if (performance.now() - t0 >= 3500 && frames.length >= minFrames) break;
				}
				return frames;
			}, { panel, minFrames });
			slow = false;
			expect(settled.length, 'too few settled sheet frames within 15s').toBeGreaterThanOrEqual(minFrames);
			const tops = settled.map((f) => Math.round(f.top));
			const moves = settled
				.map((f, i) => ({ f, prev: settled[i - 1] }))
				.filter(({ f, prev }) => prev && Math.abs(f.top - prev.top) > 1)
				.map(({ f, prev }) => `\n  at ${Math.round(f.t)}ms ${Math.round(prev.top)}px -> ${Math.round(f.top)}px\n    before: ${prev.parts}\n    after:  ${f.parts}`);
			// No row is squashed below its content (lines overlapping each other).
			const squashed = await page.evaluate(() =>
				[...document.querySelectorAll('.vsheet .body > *')]
					.filter((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== 'auto')
					.map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} ${e.clientHeight}px < ${e.scrollHeight}px`)
			);
			expect(squashed, 'rows squashed below their content').toEqual([]);
			expect(Math.max(...tops) - Math.min(...tops), `title bar moved (start ${tops[0]}px): ${moves.join(', ')}`).toBeLessThanOrEqual(1);
		});
	}
});
