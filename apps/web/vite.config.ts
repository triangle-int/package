import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// `bun run dev:prod` points the dev server at the live game server instead of a local one.
// Everything you do there is real: it acts on your prod account and other players see it.
const PROD = 'https://packagegame-api.fly.dev';
const api = process.env.API === 'prod'
	? { target: PROD, changeOrigin: true }
	: { target: 'http://127.0.0.1:3000', ws: true };

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Single-page app: the Bun server serves build/ and falls back to index.html.
			adapter: adapter({ fallback: 'index.html' })
		})
	],
	worker: { format: 'es' },
	server: {
		proxy: { '/api': api }
	}
});
