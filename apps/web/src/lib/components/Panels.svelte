<script lang="ts">
	import { game } from '#lib/game.svelte.ts';
	import BuildSheet from './sheets/BuildSheet.svelte';
	import BusinessSheet from './sheets/BusinessSheet.svelte';
	import FactorySheet from './sheets/FactorySheet.svelte';
	import StorageSheet from './sheets/StorageSheet.svelte';
	import SatelliteSheet from './sheets/SatelliteSheet.svelte';
	import MarketSheet from './sheets/MarketSheet.svelte';
	import SendSheet from './sheets/SendSheet.svelte';
	import InventorySheet from './sheets/InventorySheet.svelte';
	import RoutesSheet from './sheets/RoutesSheet.svelte';
	import BazaarSheet from './sheets/BazaarSheet.svelte';
	import ShopSheet from './sheets/ShopSheet.svelte';
	import ItemSheet from './sheets/ItemSheet.svelte';
	import PostSheet from './sheets/PostSheet.svelte';
	import SoloSheet from './sheets/SoloSheet.svelte';
	import BoostersSheet from './sheets/BoostersSheet.svelte';
	import ProfileSheet from './sheets/ProfileSheet.svelte';
	import TravelSheet from './sheets/TravelSheet.svelte';
	import PlayerSheet from './sheets/PlayerSheet.svelte';
	import LettersSheet from './sheets/LettersSheet.svelte';
	import WorkshopSheet from './sheets/WorkshopSheet.svelte';
	import FightersSheet from './sheets/FightersSheet.svelte';
	import SquadSheet from './sheets/SquadSheet.svelte';
	import FightSheet from './sheets/FightSheet.svelte';
	import OrdersSheet from './sheets/OrdersSheet.svelte';
	import LockedSheet from './sheets/LockedSheet.svelte';
	import { featureOf, isOpen } from '#lib/unlocks.ts';

	const p = $derived(game.panel);
	// Sheets of features you haven't reached yet say when they open instead.
	const locked = $derived(p ? featureOf(p.kind) : null);
</script>

{#if p}
	{#key p}
		{#if locked && !isOpen(locked)}
			<LockedSheet feature={locked} />
		{:else if p.kind === 'build'}
			<BuildSheet at={p.at} />
		{:else if p.kind === 'building'}
			{#if p.type === 'business'}<BusinessSheet id={p.id} />
			{:else if p.type === 'factory'}<FactorySheet id={p.id} />
			{:else if p.type === 'storage'}<StorageSheet id={p.id} />
			{:else if p.type === 'satellite'}<SatelliteSheet id={p.id} />
			{:else if p.type === 'workshop'}<WorkshopSheet id={p.id} />
			{:else}<MarketSheet id={p.id} />{/if}
		{:else if p.kind === 'send'}
			<SendSheet fromId={p.fromId} toId={p.toId} contractId={p.contractId} />
		{:else if p.kind === 'inventory'}
			<InventorySheet />
		{:else if p.kind === 'routes'}
			<RoutesSheet />
		{:else if p.kind === 'bazaar'}
			<BazaarSheet tab={p.tab} />
		{:else if p.kind === 'shop'}
			<ShopSheet id={p.id} />
		{:else if p.kind === 'item'}
			<ItemSheet name={p.name} to={p.to} />
		{:else if p.kind === 'post'}
			<PostSheet tradeId={p.tradeId} id={p.id} />
		{:else if p.kind === 'solo'}
			<SoloSheet />
		{:else if p.kind === 'boosters'}
			<BoostersSheet />
		{:else if p.kind === 'travel'}
			<TravelSheet to={p.to} airport={p.airport} tab={p.tab} />
		{:else if p.kind === 'profile'}
			<ProfileSheet />
		{:else if p.kind === 'player'}
			<PlayerSheet id={p.id} />
		{:else if p.kind === 'letters'}
			<LettersSheet id={p.id} />
		{:else if p.kind === 'fighters'}
			<FightersSheet tab={p.tab} />
		{:else if p.kind === 'squad'}
			<SquadSheet targetId={p.targetId} />
		{:else if p.kind === 'fight'}
			<FightSheet id={p.id} />
		{:else if p.kind === 'orders'}
			<OrdersSheet tab={p.tab} />
		{/if}
	{/key}
{/if}
