// Product analytics for the landing (PostHog project "Package", same as the game).
// Pageviews and clicks are captured on their own; the Play and news-channel links
// also send named events, so "landing -> play" is an easy funnel. The cookie is
// shared with play.packagegame.com, so a visitor keeps one id across both.
// The token is public; VITE_POSTHOG_KEY overrides it, and an empty value turns this off.
const KEY = (import.meta.env.VITE_POSTHOG_KEY as string | undefined) ?? 'phc_A7w6YdpgusfpSVE4REDrJ9c3yeoansz5yyJ3kTjxPB5i';
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? '/ingest';

let started = false;

export async function initAnalytics(lang: string) {
	if (!KEY || started || import.meta.env.DEV) return;
	started = true;
	const { default: posthog } = await import('posthog-js');
	posthog.init(KEY, {
		api_host: HOST,
		ui_host: 'https://us.posthog.com',
		defaults: '2026-08-30',
		person_profiles: 'identified_only',
		disable_session_recording: true
	});
	posthog.register({ site: 'landing', lang });
	document.addEventListener('click', (e) => {
		const href = (e.target as Element | null)?.closest?.('a')?.getAttribute('href') ?? '';
		if (href.includes('play.packagegame.com')) posthog.capture('landing_play_clicked');
		else if (href.includes('t.me/')) posthog.capture('landing_news_clicked');
		else if (href.includes('github.com/')) posthog.capture('landing_source_clicked');
	});
}
