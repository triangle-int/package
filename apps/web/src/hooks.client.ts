import { reportError } from '#lib/analytics.ts';

// A crash in a component or effect (SvelteKit then shows +error.svelte, "500" by default),
// reported with its stack. The rest (map callbacks, timers, promises) below.
export const handleError = ({ error, kind }: { error: unknown; kind: string }) => {
	if (kind === 'unknown') reportError(error, 'page');
};

addEventListener('error', (e) => e.error && reportError(e.error, 'window'));
addEventListener('unhandledrejection', (e) => reportError(e.reason, 'promise'));
