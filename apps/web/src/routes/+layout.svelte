<script lang="ts">
	import { onMount } from 'svelte';
	import { initTelegram, telegram } from '#lib/telegram.ts';
	import type { LayoutProps } from './$types';
	let { children }: LayoutProps = $props();

	onMount(() => {
		initTelegram();
	});
</script>

{@render children()}

{#if $telegram.signingIn}
	<div class="tg-signin">Signing in with Telegram…</div>
{/if}

<style>
	:global(:root) {
		--bg: #181a22;
		--panel: #232633;
		--panel-2: #2e3344;
		--text: #eceef4;
		--accent: #e6aa3c;
		--muted: #a3abc2;
	}
	:global(html, body) {
		margin: 0;
		height: 100%;
		background: var(--bg);
		color: var(--text);
		font-family: system-ui, -apple-system, sans-serif;
		overscroll-behavior: none;
		-webkit-tap-highlight-color: transparent;
	}
	:global(button) {
		font: inherit;
		font-size: 15px;
		padding: 12px 14px;
		border-radius: 12px;
		border: 0;
		background: var(--accent);
		color: #181a22;
		font-weight: 600;
		cursor: pointer;
	}
	:global(button:disabled) {
		opacity: 0.45;
		cursor: default;
	}
	:global(button.secondary) {
		background: var(--panel-2);
		color: var(--text);
	}
	:global(button.danger) {
		background: transparent;
		color: #ff8a80;
		border: 1px solid #5a3236;
	}
	:global(button.link) {
		background: none;
		color: #8fa3c8;
		padding: 4px 0;
		font-weight: 400;
	}
	:global(input, select) {
		font: inherit;
		font-size: 16px;
		padding: 11px 12px;
		border-radius: 10px;
		border: 1px solid #3a3f52;
		background: var(--bg);
		color: inherit;
		min-width: 0;
	}
	:global(input[type='range']) {
		padding: 0;
		border: 0;
		accent-color: var(--accent);
	}
	:global(p) {
		margin: 0;
		font-size: 14px;
	}
	:global(.muted) {
		color: var(--muted);
		font-size: 13px;
	}
	:global(.err) {
		color: #ff8a80;
	}
	:global(.row) {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	:global(.row > button),
	:global(.row > input) {
		flex: 1;
	}
	:global(.card) {
		display: flex;
		flex-direction: column;
		gap: 8px;
		background: rgba(255, 255, 255, 0.03);
		border: 1px solid #343a4d;
		padding: 10px;
		border-radius: 14px;
	}
	:global(.card .row > span) {
		flex: 1;
	}
	:global(.stats) {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 14px;
		font-size: 14px;
	}
	:global(.chips) {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	:global(.chip),
	:global(.tabs button) {
		background: var(--panel-2);
		color: var(--text);
		font-weight: 400;
		padding: 8px 12px;
		border: 2px solid transparent;
	}
	:global(.chip.on),
	:global(.tabs button.on) {
		border-color: var(--accent);
	}
	:global(.tabs) {
		display: flex;
		gap: 6px;
	}
	:global(.tabs button) {
		flex: 1;
	}
	.tg-signin {
		position: fixed;
		inset: 0;
		display: grid;
		place-items: center;
		background: #181a22;
		z-index: 1000;
	}
</style>
