import type { Panel } from './game.svelte.ts';

/**
 * The map dock has four tabs. Three of them are hubs: one dock button that opens a sheet with a
 * row of tabs on top, so related sheets share a button instead of each having their own.
 * `talk` is not a sheet: it closes the sheets and opens the chat bar on the map.
 */
export type HubTab = { kind: Panel['kind'] | 'talk'; label: string };
export type Hub = 'cargo' | 'market' | 'social';

export const hubs: Record<Hub, HubTab[]> = {
	cargo: [
		{ kind: 'inventory', label: 'Cargo' },
		{ kind: 'routes', label: 'Trucks' }
	],
	market: [
		{ kind: 'bazaar', label: 'Bazaar' },
		{ kind: 'solo', label: 'State' },
		{ kind: 'orders', label: 'City orders' }
	],
	social: [
		{ kind: 'letters', label: 'Letters' },
		{ kind: 'talk', label: 'Talk' },
		{ kind: 'ideas', label: 'Ideas' },
		{ kind: 'support', label: 'Help' }
	]
};

export function hubOf(kind: string | undefined): Hub | null {
	if (!kind) return null;
	for (const [hub, tabs] of Object.entries(hubs)) if (tabs.some((t) => t.kind === kind)) return hub as Hub;
	return null;
}

/** The hub whose tabs show in this sheet's title bar: only for the hub's own top-level sheets. */
export function hubTabsFor(p: Panel | null, nested: boolean): Hub | null {
	if (!p || nested) return null;
	if (p.kind === 'letters' && p.id) return null;
	if (p.kind === 'ideas' && (p.id || p.write)) return null;
	return hubOf(p.kind);
}
