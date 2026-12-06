import { itemByName, TRUCK_EMOJI, TRUCK_NAMES } from '@package/game';

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const num = (n: number) => (Math.abs(n) < 10_000 ? Math.round(n).toLocaleString('en') : compact.format(n));
export const emoji = (name: string | null | undefined) => (name ? (itemByName.get(name)?.emoji ?? '❔') : '');
export const itemLabel = (name: string) => name.replace(/_/g, ' ');
export const truckName = (type: number) => TRUCK_NAMES[type] ?? 'truck';
export const truckEmoji = (type: number) => TRUCK_EMOJI[type] ?? '🚚';

export function duration(seconds: number) {
	const s = Math.max(0, Math.round(seconds));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ${s % 60}s`;
	const h = Math.floor(m / 60);
	return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}
export const until = (iso: string, now = Date.now()) => duration((new Date(iso).getTime() - now) / 1000);
export const metres = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);
