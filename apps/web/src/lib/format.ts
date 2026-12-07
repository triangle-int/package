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
/** A repeat interval in minutes, short: "15m", "1h", "24h". */
export const every = (min: number) => (min < 60 ? `${min}m` : `${min / 60}h`);
/** The same, for a sentence: "15 minutes", "hour", "6 hours". */
export const everyLong = (min: number) => (min < 60 ? `${min} minutes` : min === 60 ? 'hour' : `${min / 60} hours`);
export const until = (iso: string, now = Date.now()) => duration((new Date(iso).getTime() - now) / 1000);
export const metres = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);

/** Whole minutes, the way taxi apps show time: "40 s", "12 min", "1 h 5 min". */
export function minutes(seconds: number) {
	if (seconds < 59.5) return `${Math.max(1, Math.round(seconds))} s`;
	const m = Math.round(seconds / 60);
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
/** A time of day on the player's clock, e.g. "19:32". */
export const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** "now", "5m ago", "3h ago", "2d ago". */
export function ago(iso: string, now = Date.now()) {
	const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
	if (s < 60) return 'now';
	if (s < 3600) return `${Math.floor(s / 60)}m ago`;
	if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
	return `${Math.floor(s / 86400)}d ago`;
}
