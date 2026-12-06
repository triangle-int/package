import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// The landing site (packagegame.com). It imports the game's map style and design
// tokens straight from apps/web, so both always look the same.

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
			},
			// Prerendered to plain HTML; the live map starts in the browser.
			adapter: adapter()
		})
	],
	worker: { format: 'es' },
	server: {
		fs: { allow: ['..', '../..'] },
		proxy: { '/api': { target: 'http://localhost:3000', ws: true } }
	}
});
