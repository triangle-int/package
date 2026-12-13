import { config } from '@package/game';
import type { Building } from './types';

export function businessStage(tickedAt: string, now: number) {
	const hours = (now - new Date(tickedAt).getTime()) / 3600_000;
	return hours >= 12 ? 4 : hours >= 6 ? 3 : hours >= 1 ? 2 : 1;
}

// Map icons from the original game's art (static/img), picked the same way the Flutter app did.
export function buildingIcon(b: Pick<Building, 'kind' | 'level' | 'tickedAt'> & { mine: boolean }, now = Date.now()) {
	const side = b.mine ? 'friend' : 'enemy';
	switch (b.kind) {
		case 'business': {
			const level = Math.min(100, Math.floor(b.level / 5) * 5);
			const stage = businessStage(b.tickedAt, now);
			return `business${level}_stage${stage}_${side}`;
		}
		case 'satellite':
			return `satellite${b.level}_${side}`;
		case 'market':
			return `market_${b.level}`;
		// The upgrader took the factory's place, and its art.
		case 'upgrader':
			return `factory_${side}`;
		default:
			return `${b.kind}_${side}`;
	}
}
export const buildingImage = (icon: string) => `/img/buildings/${icon}.webp`;
export const avatarImage = (avatar: string) => `/img/avatars/${Math.max(0, config.avatars.indexOf(avatar))}.webp`;
export const truckImage = (type: number) => `/img/trucks/truck${type}.webp`;
