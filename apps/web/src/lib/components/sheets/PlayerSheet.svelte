<script lang="ts">
	import { HEAR_RADIUS_M } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, emoji, itemLabel, metres, num } from '#lib/format.ts';
	import type { PlayerCard } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Ava from './bazaar/Ava.svelte';

	let { id }: { id: string } = $props();
	let p = $state<PlayerCard | null>(null);
	$effect(() => {
		game.version;
		get<PlayerCard>(`/api/players/${id}`).then((d) => (p = d), (e) => game.fail(e));
	});

	let more = $state(false);
	let reporting = $state(false);
	const reasons = [
		{ id: 'abuse', label: '🤬 Rude or abusive' },
		{ id: 'spam', label: '📢 Spam' },
		{ id: 'name', label: '🏷️ Bad name' },
		{ id: 'cheating', label: '🎲 Cheating' },
		{ id: 'other', label: '❔ Something else' }
	] as const;

	const status = $derived.by(() => {
		if (!p) return '';
		const t = p.trip;
		if (t) {
			const left = duration(Math.max(0, (t.arrivesAt - game.now) / 1000));
			const where = t.city ? ` to ${t.city}` : '';
			if (t.mode === 'plane') return `✈️ Flying${where}, ${left}`;
			if (t.mode === 'walk') return `🚶 Walking, ${left}`;
			return `🚕 Riding${where}, ${left}`;
		}
		if (p.online) return p.distanceM != null ? `🟢 Here now, ${metres(p.distanceM)} from you` : '🟢 Online';
		return p.city ? `Offline, last seen in ${p.city}` : 'Offline';
	});
	// A wave is a bubble over you: only players within earshot see it.
	const canWave = $derived(!!p?.online && p.distanceM != null && p.distanceM <= HEAR_RADIUS_M);
	const since = $derived(p ? new Date(p.since).getFullYear() : 0);

	async function wave() {
		if (await game.say({ quick: 'hi' })) game.close();
	}
	async function follow() {
		const r = await game.act(post(`/api/bazaar/shops/${id}/follow`, { on: !p!.following }), p!.following ? 'Unfollowed' : 'Following');
		if (r && p) p.following = !p.following;
	}
	async function block() {
		if (p && (await game.setBlocked(id, !p.blocked))) p.blocked = !p.blocked;
	}
	async function report(reason: (typeof reasons)[number]['id']) {
		const r = await game.act(post(`/api/players/${id}/report`, { reason }), '🚩 Thanks. We will look at it.');
		if (r) reporting = false;
	}
</script>

<Sheet title="Player">
	{#if !p}
		<div class="head">
			<span class="sk round" style:width="56px" style:height="56px"></span>
			<div class="grow">
				<b class="nick"><span class="sk t">Nickname</span></b>
				<small><span class="sk t">Online in Moscow</span></small>
			</div>
		</div>
		<div class="tiles">
			{#each ['buildings', 'sales', 'since'] as l (l)}<div class="tile sk"><b>10</b><small>{l}</small></div>{/each}
		</div>
		<div class="actions">
			<button class="grow sk" disabled>Letter</button>
			<button class="secondary sq sk" disabled>W</button>
			<button class="secondary sq sk" disabled>S</button>
			<button class="secondary sk" disabled>Follow</button>
		</div>
		<div class="small">
			<button class="link sk t" disabled>More about them</button>
			<button class="link sk t" disabled>Block</button>
			<button class="link sk t" disabled>Report</button>
		</div>
	{:else}
		<div class="head">
			<Ava avatar={p.avatar} size={56} />
			<div class="grow">
				<b class="nick">{p.nickname} <span class="lvl">Lvl {p.level + 1}</span></b>
				<small>{status}</small>
			</div>
		</div>

		<div class="tiles">
			<div class="tile"><b>{num(p.buildings)}</b><small>buildings</small></div>
			<div class="tile">
				<b>{p.shop.rating != null ? `⭐ ${p.shop.rating}` : num(p.shop.sales)}</b>
				<small>{p.shop.rating != null ? `${num(p.shop.sales)} sales` : 'sales'}</small>
			</div>
			<div class="tile"><b>{p.city ?? 'Somewhere'}</b><small>since {since}</small></div>
		</div>

		{#if more}
			<div class="tiles">
				<div class="tile"><b>{num(p.trucks)}</b><small>trucks</small></div>
				<div class="tile"><b>{num(p.followers)}</b><small>followers</small></div>
				<div class="tile"><b>{num(p.dealsTogether)}</b><small>deals with you</small></div>
			</div>
			{#if p.shop.goods.length}
				<small class="label">Selling now</small>
				<div class="goods">
					{#each p.shop.goods as g (g.id)}
						<button class="good secondary" onclick={() => game.open({ kind: 'shop', id })}>
							<span class="e">{emoji(g.name)}</span>
							<span>{itemLabel(g.name)} x{num(g.count)}</span>
							<b>${num(g.price)}</b>
						</button>
					{/each}
				</div>
			{/if}
		{/if}

		<div class="actions">
			<button class="grow" onclick={() => game.open({ kind: 'letters', id })}>✉️ Letter</button>
			<button
				class="secondary sq"
				onclick={wave}
				disabled={!canWave}
				aria-label={canWave ? 'Wave' : `Wave (they only see it within ${HEAR_RADIUS_M} m)`}
				title={canWave ? 'Wave' : `Get within ${HEAR_RADIUS_M} m to wave`}>👋</button
			>
			<button class="secondary sq" onclick={() => game.open({ kind: 'shop', id })} aria-label="Shop">🏪</button>
			{#if p.at}
				<button class="secondary sq" onclick={() => game.open({ kind: 'travel', to: p!.at! })} aria-label="Go there">🚕</button>
			{/if}
			<button class="secondary" onclick={follow}>{p.following ? 'Following' : 'Follow'}</button>
		</div>

		{#if reporting}
			<small class="label">What's wrong?</small>
			<div class="reasons">
				{#each reasons as r (r.id)}
					<button class="secondary" onclick={() => report(r.id)}>{r.label}</button>
				{/each}
				<button class="link" onclick={() => (reporting = false)}>Cancel</button>
			</div>
		{:else}
			<div class="small">
				<button class="link" onclick={() => (more = !more)}>{more ? 'Less' : 'More about them'}</button>
				<button class="link" onclick={block}>{p.blocked ? 'Unblock' : '🚫 Block'}</button>
				<button class="link bad" onclick={() => (reporting = true)}>🚩 Report</button>
			</div>
		{/if}
	{/if}
</Sheet>

<style>
	.head {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		margin-bottom: var(--s-4);
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.head .grow {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.nick {
		font-size: var(--t-lg);
	}
	.lvl {
		color: var(--c-text-2);
		font-weight: 500;
		font-size: var(--t-md);
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-sm);
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--s-2);
		margin-bottom: var(--s-3);
	}
	.tile {
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border-radius: var(--r-sm);
		padding: var(--s-3) var(--s-4);
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.tile b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tile small {
		font-size: var(--t-xs);
	}
	.label {
		display: block;
		font-weight: 600;
		font-size: var(--t-xs);
		margin: var(--s-2) 0 var(--s-2);
	}
	.goods {
		display: flex;
		gap: var(--s-2);
		margin-bottom: var(--s-3);
	}
	.good {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding: var(--s-3);
		font-size: var(--t-sm);
		font-weight: 500;
		text-align: left;
	}
	.good .e {
		font-size: 22px;
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		margin-top: var(--s-2);
	}
	.sq {
		width: 46px;
		padding: 0;
		font-size: 20px;
	}
	.small,
	.reasons {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--s-2) var(--s-5);
		margin-top: var(--s-3);
	}
	.reasons {
		justify-content: flex-start;
		gap: var(--s-2);
		margin-top: 0;
	}
	.small .link {
		color: var(--c-text-2);
		font-size: var(--t-sm);
	}
	.small .bad {
		color: var(--c-bad);
	}
</style>
