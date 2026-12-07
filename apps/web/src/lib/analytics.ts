// Product analytics (PostHog project "Package"). Pageviews, clicks and web vitals
// are captured on their own; game actions (build, trade, travel...) are captured by
// the server, under the same id (the Supabase user id), so they join up here.
//
// The project token is public (it's meant for browsers), so it has a default here;
// VITE_POSTHOG_KEY overrides it, and an empty value turns analytics off.
// Events go through /ingest on our own domain (a Vercel rewrite, see vercel.json),
// so ad blockers and blocked PostHog hosts don't drop them.
import type { PostHog } from 'posthog-js';
import type { Session } from '@supabase/supabase-js';
import { session } from '#lib/auth.ts';

const KEY = (import.meta.env.VITE_POSTHOG_KEY as string | undefined) ?? 'phc_A7w6YdpgusfpSVE4REDrJ9c3yeoansz5yyJ3kTjxPB5i';
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? '/ingest';

let ph: PostHog | null = null;
// Events from before PostHog has loaded (it's loaded lazily, off the boot path).
const early: Array<(p: PostHog) => void> = [];
const run = (f: (p: PostHog) => void) => (ph ? f(ph) : early.push(f));

/** Where the game is running, sent with every event. */
function platform() {
	if (sessionStorage.getItem('package.telegram') === '1' || location.hash.includes('tgWebAppData')) return 'telegram';
	if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return 'pwa';
	return 'browser';
}

export async function initAnalytics() {
	if (!KEY || ph || import.meta.env.DEV) return;
	const { default: posthog } = await import('posthog-js');
	posthog.init(KEY, {
		api_host: HOST,
		ui_host: 'https://us.posthog.com',
		defaults: '2026-08-30',
		person_profiles: 'identified_only',
		// The map is a canvas; recordings of it are large and say little. Turn on in PostHog if wanted.
		disable_session_recording: true
	});
	posthog.register({ platform: platform() });
	ph = posthog;
	for (const f of early.splice(0)) f(posthog);

	// Same id as the server's events.
	let current: string | null = null;
	session.subscribe((s: Session | null | undefined) => {
		if (s === undefined) return;
		const id = s?.user.id ?? null;
		if (id === current) return;
		if (id) posthog.identify(id);
		else if (current) posthog.reset();
		current = id;
	});
}

/**
 * A client crash, as a `client_error` event with its message and stack, so a player's
 * "it broke" can be traced. The same error is sent once per page load.
 */
const reported = new Set<string>();
export function reportError(error: unknown, where: string) {
	const e = error instanceof Error ? error : new Error(String(error));
	const key = `${where}:${e.message}`;
	console.error(`[${where}]`, error);
	if (reported.has(key) || reported.size > 20) return;
	reported.add(key);
	track('client_error', { where, message: e.message.slice(0, 500), stack: e.stack?.slice(0, 3000), url: location.pathname });
}

/** A product event from the client (things the server doesn't see). */
export function track(event: string, props?: Record<string, unknown>) {
	run((p) => p.capture(event, props));
}

/** Facts about the player, shown on their PostHog person. Sent only when they change. */
let lastPlayer = '';
export function setPlayer(props: Record<string, unknown>) {
	const json = JSON.stringify(props);
	if (json === lastPlayer) return;
	lastPlayer = json;
	run((p) => p.setPersonProperties(props));
}

/**
 * Whether a PostHog feature flag is on for this player. Calls back once flags
 * have loaded, and again if they change. Off in development or without PostHog: on.
 */
export function onFlag(name: string, cb: (on: boolean) => void) {
	if (!KEY || import.meta.env.DEV) return cb(true);
	run((p) => p.onFeatureFlags(() => cb(!!p.isFeatureEnabled(name))));
}
