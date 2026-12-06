<script lang="ts">
	import { boostedCost, businessBuildCost, canBuildSatellite, config, maxFactories, maxStorages } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { buildingImage } from '#lib/images.ts';
	import { num } from '#lib/format.ts';
	import type { Building } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';

	let { at }: { at: { lat: number; lng: number } } = $props();
	let mine = $state<Building[] | null>(null);
	let busy = $state(false);

	$effect(() => {
		game.version;
		get<Building[]>('/api/buildings').then((b) => (mine = b), (e) => game.fail(e));
	});

	const count = (kind: string) => mine?.filter((b) => b.kind === kind).length ?? 0;
	const level = $derived(game.me?.level ?? 0);
	const cost = (n: number) => boostedCost(game.boosters, n);

	type Option = { path: string; body?: object; title: string; icon: string; price: number; note: string; ok: boolean };
	const options = $derived<Option[]>([
		{
			path: 'business',
			title: 'Business',
			icon: 'business0_stage1_friend',
			price: cost(businessBuildCost()),
			note: 'Earns money every minute. Upgrade it with resources.',
			ok: true
		},
		{
			path: 'storage',
			title: 'Storage',
			icon: 'storage_friend',
			price: cost(config.storageCost),
			note: `Holds your goods. ${count('storage')} of ${maxStorages(level)} built.`,
			ok: count('storage') < maxStorages(level)
		},
		{
			path: 'factory',
			title: 'Factory',
			icon: 'factory_friend',
			price: cost(config.factoryCost),
			note: `Makes a resource. Markets appear nearby. ${count('factory')} of ${maxFactories(level)} built.`,
			ok: count('factory') < maxFactories(level)
		},
		...[1, 2, 3].map((l) => ({
			path: 'satellite',
			body: { level: l },
			title: `Satellite ${'I'.repeat(l)}`,
			icon: `satellite${l}_friend`,
			price: cost(config.satelliteCosts[l - 1]),
			note:
				l === 1
					? `Collects every business within ${config.satelliteRadius[0]} rings. Needs ${config.minBusinessPerSattelite} businesses per satellite.`
					: `Collects through level ${l - 1} satellites around it.`,
			ok: canBuildSatellite(count('business'), count('satellite'))
		}))
	]);

	async function build(o: Option) {
		busy = true;
		const b = await game.act(post<Building>(`/api/buildings/${o.path}`, { ...at, ...o.body }), `${o.title} built`);
		busy = false;
		if (b) {
			game.close();
			game.loadMap().catch(() => {});
			if (b.kind === 'factory') game.open({ kind: 'building', id: b.id, type: 'factory' });
		}
	}
</script>

<Sheet title="Build here">
	{#if !mine}
		<p class="muted">Loading…</p>
	{:else}
		{#each options as o (o.title)}
			<button class="option" disabled={busy || !o.ok || (game.me?.money ?? 0) < o.price} onclick={() => build(o)}>
				<img src={buildingImage(o.icon)} alt="" />
				<span class="text">
					<b>{o.title}</b>
					<small>{o.note}</small>
				</span>
				<span class="price">${num(o.price)}</span>
			</button>
		{/each}
	{/if}
</Sheet>

<style>
	.option {
		border-radius: var(--r-md);
		padding: 8px 12px;
		display: flex;
		align-items: center;
		gap: 10px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-text);
		text-align: left;
		font-weight: 400;
	}
	.option img {
		width: 48px;
		height: 48px;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	small {
		opacity: 0.7;
		font-size: 12px;
	}
	.price {
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
</style>
