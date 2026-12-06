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
		gap: 10px;
		background: var(--panel-2);
		padding: 8px 10px;
		border-radius: 12px;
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
		font-variant-numeric: tabular-nums;
		opacity: 0.85;
	}
</style>
