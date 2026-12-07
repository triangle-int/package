<script lang="ts">
	import { BOOSTER, boosterItems, config } from '@package/game';
	import { sfx } from '#lib/sfx.ts';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration } from '#lib/format.ts';
	import Sheet from '../Sheet.svelte';
	import Gem from '../Gem.svelte';
	import Star from '../Star.svelte';
	import Icon, { type IconName } from '../Icon.svelte';
	import { track } from '#lib/analytics.ts';
	import { buyGems, haptic, telegram, telegramInfo, type GemPack } from '#lib/telegram.ts';

	// Gem packs for Telegram Stars, only inside the Telegram Mini App.
	let packs = $state<GemPack[]>([]);
	$effect(() => {
		if ($telegram.active) telegramInfo().then((i) => (packs = i.payments ? [...i.packs].sort((a, b) => a.gems - b.gems) : []));
	});
	async function buy(p: GemPack) {
		try {
			const status = await buyGems(p.id);
			track('gems_checkout', { pack: p.id, gems: p.gems, stars: p.stars, status });
			if (status === 'paid') {
				haptic('success');
				game.toast(`+${p.gems} gems`, 'good');
				setTimeout(() => game.loadMe().catch(() => {}), 1500);
			} else if (status === 'failed') game.toast('Payment failed', 'error');
		} catch (e) {
			game.fail(e);
		}
	}

	// The smallest pack sets the base rate; bigger packs show what they save against it.
	const rate = $derived(packs.length ? packs[0].stars / packs[0].gems : 0);
	const full = (p: GemPack) => Math.round(p.gems * rate);
	const saving = (p: GemPack) => Math.round((1 - p.stars / full(p)) * 100);
	const hero = $derived(packs.length > 1 ? packs[packs.length - 1] : null);
	const rest = $derived(hero ? packs.slice(0, -1) : packs);
	const popular = $derived(packs.length >= 3 ? packs[Math.floor(packs.length / 2)] : null);
	const boosterPrice = boosterItems[0]?.price ?? 15;
	const boostersFor = (gems: number) => Math.floor(gems / boosterPrice);
	const stars = (n: number) => n.toLocaleString('en');

	// What each booster does, led by its number.
	const look: Record<string, { stat: string; title: string; text: string; color: string; icon: IconName }> = {
		[BOOSTER.businessIncome]: {
			stat: `x${config.boosterIncomeFactor}`,
			title: 'Business income',
			text: 'Your businesses earn more',
			color: '#ffc46b',
			icon: 'trend'
		},
		[BOOSTER.priceDecrease]: {
			stat: `-${Math.round((1 - config.boosterPriceDecreaseFactor) * 100)}%`,
			title: 'Costs',
			text: 'Shipping, building and upgrades',
			color: '#4ade80',
			icon: 'tag'
		},
		[BOOSTER.deliverySpeed]: {
			stat: `x${Math.round(1 / config.boosterTruckFactor)}`,
			title: 'Delivery speed',
			text: 'Trucks arrive faster',
			color: '#7cc8ff',
			icon: 'bolt'
		},
		[BOOSTER.factoryProduction]: {
			stat: `x${config.boosterFactoryFactor}`,
			title: 'Caves and upgraders',
			text: 'Caves dig and upgraders work faster',
			color: '#ff8fb1',
			icon: 'factory'
		}
	};

	let now = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const owned = (name: string) =>
		(game.me?.inventory.storages ?? []).reduce((s, st) => s + (st.items.find((i) => i.name === name)?.count ?? 0), 0);
	const endsAt = (name: string) => {
		const b = game.me?.boosters.find((b) => b.type === name);
		const t = b ? new Date(b.endsAt).getTime() : 0;
		return t > now ? t : 0;
	};
	const running = $derived(boosterItems.filter((b) => endsAt(b.name)));
	const full24 = config.boosterDuration * 3600_000;
</script>

<Sheet title="Shop">
	{#if hero}
		<div class="hero">
			<span class="badge amber">Best value</span>
			<span class="pile" aria-hidden="true">
				<span style="left:34px;top:34px"><Gem size={52} /></span>
				<span style="left:2px;top:50px"><Gem size={38} /></span>
				<span style="left:82px;top:48px"><Gem size={38} /></span>
				<span style="left:46px;top:4px;opacity:.9"><Gem size={30} /></span>
			</span>
			<div class="big"><Gem size={28} />{hero.gems}</div>
			<div class="sub">Enough for {boostersFor(hero.gems)} boosters</div>
			<div class="price">
				<button class="gold" onclick={() => buy(hero)}><Star size={17} />{stars(hero.stars)}</button>
				{#if saving(hero) > 0}<s>{stars(full(hero))}</s><span class="save">-{saving(hero)}%</span>{/if}
			</div>
		</div>
	{/if}

	{#if rest.length}
		<div class="packs">
			{#each rest as p (p.id)}
				{@const off = saving(p)}
				{@const pop = p === popular}
				<div class="pack" class:pop>
					<span class="art" aria-hidden="true">
						{#if p.gems >= 100}
							<span style="left:0;top:12px"><Gem size={24} /></span><span style="left:16px;top:2px"><Gem size={26} /></span>
						{:else}
							<span style="left:10px;top:6px"><Gem size={26} /></span>
						{/if}
					</span>
					<div class="tags">
						{#if pop}<span class="badge ice">Popular</span>
						{:else if off > 0}<span class="badge dim">-{off}%</span>
						{:else}<span class="badge dim">Starter</span>{/if}
					</div>
					<div class="g"><Gem size={20} />{p.gems}</div>
					<div class="eq">
						{boostersFor(p.gems)} booster{boostersFor(p.gems) === 1 ? '' : 's'}{#if pop && off > 0}<span class="save">Save {off}%</span>{/if}
					</div>
					<button class={pop ? '' : 'secondary'} onclick={() => buy(p)}>
						<Star size={15} />{stars(p.stars)}{#if off > 0}<s>{stars(full(p))}</s>{/if}
					</button>
				</div>
			{/each}
		</div>
	{/if}

	{#if !packs.length && !$telegram.active}
		<div class="note">
			<Star size={20} />
			<p>Gems are sold for Telegram Stars. Open Package in Telegram to buy them.</p>
		</div>
	{/if}

	<div class="label"><span>Boosters</span><span>{config.boosterDuration}h each, another adds time</span></div>

	{#each running as b (b.name)}
		{@const l = look[b.name]}
		{@const left = endsAt(b.name) - now}
		<div class="running" style:--c={l?.color}>
			<b>{l?.title ?? b.name} {l?.stat} is on</b>
			<span>{duration(left / 1000)} left</span>
			<i><i style:width="{Math.min(100, (left / full24) * 100)}%"></i></i>
		</div>
	{/each}

	<div class="boosters">
		{#each boosterItems as b (b.name)}
			{@const l = look[b.name]}
			{@const have = owned(b.name)}
			{@const end = endsAt(b.name)}
			<div class="booster" class:on={end} style:--c={l?.color ?? 'var(--c-text)'}>
				{#if l}<span class="ic"><Icon name={l.icon} size={22} stroke={2} /></span>{/if}
				<div class="stat">{l?.stat ?? b.emoji}</div>
				<div class="name">{l?.title ?? b.name}</div>
				<div class="text">{l?.text ?? (b.description ?? '').replace('{duration}', `${config.boosterDuration}h`)}</div>
				{#if end}<div class="left">{duration((end - now) / 1000)} left</div>{/if}
				<div class="acts">
					<button class="secondary" onclick={() => game.act(post('/api/boosters/buy', { name: b.name }), "Bought: it's in your storage", 'cash')}>
						<Gem size={14} />{b.price}
					</button>
					<button disabled={have < 1} onclick={() => game.act(post('/api/boosters/activate', { name: b.name }), 'Activated')}>
						Use <span class="have">{have}</span>
					</button>
				</div>
			</div>
		{/each}
	</div>

	{#if packs.length}
		<p class="foot">Paid with <Star size={12} /> Telegram Stars</p>
	{/if}
</Sheet>

<style>
	.save {
		margin-left: 6px;
		color: var(--c-amber);
	}
	.have {
		margin-left: 4px;
		opacity: 0.6;
		font-variant-numeric: tabular-nums;
	}
	.badge {
		display: inline-flex;
		align-items: center;
		padding: 3px 8px;
		border-radius: var(--r-pill);
		font-size: var(--t-xs);
		font-weight: 700;
	}
	.badge.amber {
		background: var(--c-amber);
		color: #2a1a00;
	}
	.badge.ice {
		background: rgba(159, 227, 255, 0.15);
		color: #9fe3ff;
	}
	.badge.dim {
		background: rgba(255, 255, 255, 0.08);
		color: var(--c-text-2);
	}
	s {
		color: var(--c-text-3);
		font-size: var(--t-sm);
		font-weight: 600;
	}

	/* The best-value pack, lit like a display case. */
	.hero,
	.packs,
	.boosters,
	.running,
	.note {
		flex: none;
	}
	.hero {
		position: relative;
		overflow: hidden;
		border-radius: var(--r-lg);
		padding: var(--s-5);
		background:
			radial-gradient(260px 160px at 85% 30%, rgba(255, 196, 107, 0.35), transparent 70%),
			linear-gradient(160deg, #3a2a0e, #120d05 60%, #0a0805);
		box-shadow:
			inset 0 1px 0 rgba(255, 220, 160, 0.35),
			inset 0 0 0 1px rgba(255, 196, 107, 0.25),
			0 10px 40px rgba(255, 170, 60, 0.12);
	}
	.hero::after {
		content: '';
		position: absolute;
		inset: -40% -10% auto;
		height: 90%;
		pointer-events: none;
		background: linear-gradient(100deg, transparent 40%, rgba(255, 255, 255, 0.08) 50%, transparent 60%);
		animation: sheen 4.5s ease-in-out infinite;
	}
	@keyframes sheen {
		0%,
		60% {
			transform: translateX(-80%);
		}
		100% {
			transform: translateX(80%);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.hero::after {
			display: none;
		}
	}
	.pile,
	.art {
		position: absolute;
		pointer-events: none;
	}
	.pile {
		right: 10px;
		top: 18px;
		width: 124px;
		height: 100px;
	}
	.art {
		right: 8px;
		top: 8px;
		width: 44px;
		height: 40px;
	}
	.pile > span,
	.art > span {
		position: absolute;
		line-height: 0;
	}
	.big {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		margin: 10px 0 2px;
		font-size: 44px;
		font-weight: 800;
		letter-spacing: -0.04em;
		line-height: 1;
	}
	.sub {
		color: #e6cfa5;
		font-size: var(--t-sm);
	}
	.price {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		margin-top: 14px;
	}
	.price button {
		flex: 1;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
	}
	button.gold {
		background: linear-gradient(180deg, #ffe2b0, #ffb547);
		box-shadow:
			inset 0 1px 0 #fff3dc,
			inset 0 -3px 0 rgba(120, 60, 0, 0.3),
			0 8px 26px rgba(255, 180, 70, 0.35);
	}
	.save {
		padding: 3px 7px;
		border-radius: var(--r-pill);
		background: var(--c-good);
		color: #032b12;
		font-size: var(--t-xs);
		font-weight: 800;
	}

	/* The other packs. */
	.packs,
	.boosters {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-3);
	}
	.pack,
	.booster {
		position: relative;
		overflow: hidden;
		border-radius: 18px;
		padding: var(--s-4) var(--s-4) 10px;
		background: var(--tile);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1);
	}
	.pack.pop {
		background:
			radial-gradient(140px 90px at 80% 0%, rgba(159, 227, 255, 0.22), transparent 70%),
			linear-gradient(180deg, rgba(159, 227, 255, 0.1), rgba(255, 255, 255, 0.015));
		box-shadow:
			inset 0 1px 0 rgba(200, 240, 255, 0.35),
			inset 0 0 0 1px rgba(159, 227, 255, 0.25);
	}
	.tags {
		min-height: 20px;
	}
	.g {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: var(--s-3);
		font-size: 26px;
		font-weight: 800;
		letter-spacing: -0.03em;
	}
	.eq {
		margin-bottom: 10px;
		color: var(--c-text-2);
		font-size: 12px;
	}
	.pack button {
		width: 100%;
		min-height: 38px;
		font-size: 14px;
		padding: 0 var(--s-3);
	}
	.pack button s {
		margin-left: 2px;
	}

	.note {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		padding: var(--s-4);
		border-radius: var(--r-md);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
	}
	.note p {
		color: var(--c-text-2);
	}

	.label {
		flex: none;
		display: flex;
		justify-content: space-between;
		gap: var(--s-3);
		margin: var(--s-2) 2px -4px;
		color: var(--c-text-2);
		font-size: var(--t-sm);
		font-weight: 600;
	}
	.label span + span {
		font-weight: 500;
		color: var(--c-text-3);
		text-align: right;
	}

	/* A booster that is running. */
	.running {
		display: grid;
		gap: 2px;
		padding: 10px var(--s-4);
		border-radius: var(--r-md);
		background: linear-gradient(90deg, color-mix(in srgb, var(--c) 16%, transparent), color-mix(in srgb, var(--c) 3%, transparent));
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 28%, transparent);
		font-size: var(--t-sm);
	}
	.running b {
		font-size: 14px;
	}
	.running > i {
		height: 4px;
		margin-top: 4px;
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.1);
		overflow: hidden;
	}
	.running > i > i {
		display: block;
		height: 100%;
		border-radius: 4px;
		background: var(--c);
	}

	/* Booster cards: the number first. */
	.booster {
		background:
			radial-gradient(120px 80px at 0% 0%, color-mix(in srgb, var(--c) 20%, transparent), transparent 70%),
			var(--tile);
		display: flex;
		flex-direction: column;
	}
	.booster.on {
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.14),
			inset 0 0 0 1px var(--c);
	}
	.ic {
		position: absolute;
		right: 10px;
		top: 10px;
		color: var(--c);
		opacity: 0.9;
		line-height: 0;
	}
	.stat {
		color: var(--c);
		font-size: 30px;
		font-weight: 800;
		letter-spacing: -0.04em;
		line-height: 1;
	}
	.name {
		margin-top: var(--s-1);
		font-size: 14px;
		font-weight: 600;
	}
	.text {
		flex: 1;
		margin: 2px 0 10px;
		color: var(--c-text-2);
		font-size: 12px;
		line-height: 1.35;
	}
	.left {
		margin: -6px 0 var(--s-3);
		color: var(--c);
		font-size: 12px;
		font-weight: 700;
	}
	.acts {
		display: flex;
		gap: var(--s-2);
	}
	.acts button {
		flex: 1;
		min-height: 36px;
		padding: 0 var(--s-2);
		font-size: var(--t-sm);
		gap: 4px;
	}

	.foot {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		margin-top: var(--s-5);
		color: var(--c-text-3);
		font-size: 12px;
	}
</style>
