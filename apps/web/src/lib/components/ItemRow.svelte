<script lang="ts">
	import type { Snippet } from 'svelte';
	import { emoji, itemLabel, num } from '#lib/format.ts';

	let { name, count, children }: { name: string; count?: number; children?: Snippet } = $props();
</script>

<div class="item">
	<span class="emoji">{emoji(name)}</span>
	<span class="name">{itemLabel(name)}</span>
	{#if count !== undefined}<span class="count">×{num(count)}</span>{/if}
	{@render children?.()}
</div>

<style>
	.item {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		padding: 6px var(--s-4) 6px var(--s-3);
		border-radius: var(--r-sm);
		font-size: 14px;
	}
	.emoji {
		font-size: 22px;
	}
	.name {
		flex: 1;
		text-transform: capitalize;
	}
	.count {
		color: var(--c-text-2);
		font-weight: 600;
	}
</style>
