import { unlocked, UNLOCK, type Feature } from '@package/game';
import { game } from './game.svelte.ts';
import type { Panel } from './game.svelte.ts';

/** The feature a sheet belongs to, when it opens with a level. */
export function featureOf(kind: Panel['kind'] | 'talk'): Feature | null {
	switch (kind) {
		case 'bazaar':
		case 'shop':
		case 'item':
		case 'post':
			return 'bazaar';
		case 'orders':
			return 'orders';
		case 'fighters':
		case 'squad':
			return 'office';
		default:
			return null;
	}
}

/** You have this feature (or the sheet needs none). */
export const isOpen = (f: Feature | null) => !f || unlocked(f, game.me?.level ?? 0);

/** "Lvl 3" for a feature. */
export const unlockLevel = (f: Feature) => UNLOCK[f];
