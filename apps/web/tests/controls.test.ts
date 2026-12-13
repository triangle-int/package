import { expect, test } from '@playwright/test';
import { openGame } from './game-page';
import { api } from './mock-api';

test.beforeEach(async ({ page }) => {
	await openGame(page);
});

test('the cargo slider follows a drag and keyboard steps without moving the drawer', async ({ page }) => {
	await page.evaluate(async () => {
		const { game } = await import('/src/lib/game.svelte.ts');
		game.open({ kind: 'send', fromId: 2, toId: 3 });
	});
	const slider = page.getByRole('slider', { name: 'Shipment quantity' });
	await expect(slider).toHaveAttribute('aria-valuemax', '92');
	await slider.tap();
	const value = Number(await slider.getAttribute('aria-valuenow'));
	expect(value).toBeGreaterThan(44);
	expect(value).toBeLessThan(49);

	const box = (await slider.boundingBox())!;
	const y = box.y + box.height / 2;
	await page.mouse.move(box.x + box.width / 2, y);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width, y + 70, { steps: 5 });
	await page.mouse.up();
	await expect(slider).toHaveAttribute('aria-valuenow', '92');
	await slider.press('Home');
	await slider.press('ArrowRight');
	await expect(slider).toHaveAttribute('aria-valuenow', '2');
	await expect(page.getByRole('button', { name: /^Send for/ })).toBeVisible();
});

test('Escape returns to the market picker and a filtered choice opens the item', async ({ page }) => {
	await page.evaluate(async () => {
		const { game } = await import('/src/lib/game.svelte.ts');
		game.open({ kind: 'bazaar', tab: 'shops' });
	});
	const trigger = page.getByRole('button', { name: 'Find a good' });
	await trigger.tap();
	await expect(page.getByRole('listbox')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(trigger).toBeFocused();
	await expect(page.getByRole('listbox')).toHaveCount(0);
	await trigger.press('Enter');
	const search = page.getByRole('combobox');
	await search.fill('wheel');
	await search.press('Enter');
	await expect(page.getByRole('button', { name: 'Deliver to' })).toBeVisible();
	await expect(page.locator('select, input[type=range]')).toHaveCount(0);
});

test('promotion hours update the quote and stay within the allowed range', async ({ page }) => {
	const { items } = api('http://localhost/api/bazaar/feed') as { items: unknown[] };
	await page.route('**/api/bazaar/posts', (r) => r.fulfill({ json: { posts: items, perDay: 3, left: 0 } }));
	await page.route('**/api/bazaar/posts/1/quote?*', (r) => {
		const hours = Number(new URL(r.request().url()).searchParams.get('hours'));
		const price = { cost: 300 * hours, running: 0 };
		return r.fulfill({ json: { hours, city: price, country: price, followers: { ...price, followers: 2 } } });
	});
	await page.evaluate(async () => {
		const { game } = await import('/src/lib/game.svelte.ts');
		game.open({ kind: 'post', id: 1 });
	});
	const slider = page.getByRole('slider', { name: 'Promotion hours' });
	await slider.press('End');
	await slider.press('ArrowRight');
	await expect(slider).toHaveAttribute('aria-valuenow', '12');
	await expect(page.getByRole('button', { name: 'Promote for $3,600' })).toBeEnabled();
	await slider.press('Home');
	await expect(page.getByRole('button', { name: 'Promote for $300' })).toBeEnabled();
});
