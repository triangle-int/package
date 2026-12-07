<script lang="ts">
	import { fighterByName } from '@package/game';
	import FighterTile from './FighterTile.svelte';

	// A fighter tile by name, with its base stats.
	let { name, size = 'md', dim = false }: { name: string; size?: 'sm' | 'md'; dim?: boolean } = $props();
	const def = $derived(fighterByName.get(name));
</script>

{#if def}
	<FighterTile emoji={def.emoji} name={def.name} title={def.title} attack={def.attack} health={def.health} effects={def.effects} {size} {dim} />
{/if}
