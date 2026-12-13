import { expect, test, type Page } from '@playwright/test';
import { openGame } from './game-page';

// A hub switch rebuilds its drawer, so sample the live row each frame, even during transitions.
async function switchTab(page: Page, row: string, label: string, role: 'button' | 'radio' = 'button') {
	const button = page.locator(row).getByRole(role, { name: label, exact: role === 'radio' });
	await button.click({ trial: true });
	const positions = await button.evaluate(async (button, row) => {
		const measure = () => [document.querySelector('.vsheet'), document.querySelector(row)]
			.map((el) => Math.round(el?.getBoundingClientRect().top ?? -1)).join('/');
		const positions = new Set([measure()]);
		(button as HTMLButtonElement).click();
		const start = performance.now();
		do {
			await new Promise(requestAnimationFrame);
			positions.add(measure());
		} while (performance.now() - start < 650);
		return [...positions];
	}, row);
	expect(positions, label).toHaveLength(1);
	await expect(button).toHaveClass(/\bon\b/);
}

for (const [width, height] of [[390, 844], [1280, 900]]) {
	test(`tab rows stay anchored while content changes at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height });
		await openGame(page, () => 120);
		const hub = '.vsheet .hub';
		const tabs = '.vsheet .sheet > .tabs';
		const menu = page.getByRole('navigation', { name: 'Game menu' });
		await menu.getByRole('button', { name: 'Market' }).click();
		await switchTab(page, tabs, 'Shops');
		const body = page.locator('.vsheet .sheet > .body');
		await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
		expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		await switchTab(page, tabs, 'Orders');
		await expect(body).toHaveJSProperty('scrollTop', 0);
		await switchTab(page, tabs, 'My shop');
		await switchTab(page, hub, 'State');
		await switchTab(page, hub, 'City orders');
		await switchTab(page, tabs, 'This week');
		await switchTab(page, hub, 'Bazaar');

		for (const [name, row, label] of [
			['Cargo', hub, 'Trucks'],
			['Social', hub, 'Ideas'],
			['Travel', tabs, 'Walk or taxi']
		]) {
			await page.getByRole('button', { name: 'Close', exact: true }).click();
			await expect(page.locator('.vsheet')).toHaveCount(0);
			await menu.getByRole('button', { name }).click();
			await switchTab(page, row, label);
		}
		await switchTab(page, tabs, 'Plane');

		await page.evaluate(async () => {
			const { game } = await import('/src/lib/game.svelte.ts');
			game.replace({ kind: 'item', name: 'wheel' });
		});
		await switchTab(page, tabs, 'Buy offers');
		await switchTab(page, tabs, 'Sellers');

		await page.evaluate(async () => {
			const { game } = await import('/src/lib/game.svelte.ts');
			game.replace({ kind: 'send', fromId: 2, toId: 3 });
		});
		await switchTab(page, '.repeat .every', '15m', 'radio');
		await switchTab(page, '.repeat .every', 'Once', 'radio');
	});
}
