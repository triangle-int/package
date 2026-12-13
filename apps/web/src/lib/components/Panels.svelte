<script lang="ts">
	import { game } from '#lib/game.svelte.ts';
	import BuildSheet from './sheets/BuildSheet.svelte';
	import BusinessSheet from './sheets/BusinessSheet.svelte';
	import UpgraderSheet from './sheets/UpgraderSheet.svelte';
	import CaveSheet from './sheets/CaveSheet.svelte';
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
	import GasStationSheet from './sheets/GasStationSheet.svelte';
	import OrdersSheet from './sheets/OrdersSheet.svelte';
	import WorkbenchSheet from './sheets/WorkbenchSheet.svelte';
	import WallSheet from './sheets/WallSheet.svelte';
	import ArmySheet from './sheets/ArmySheet.svelte';
	import CrewSheet from './sheets/CrewSheet.svelte';
	import RaidSheet from './sheets/RaidSheet.svelte';
	import UnitsSheet from './sheets/UnitsSheet.svelte';
	import IdeasSheet from './sheets/IdeasSheet.svelte';
	import SupportSheet from './sheets/SupportSheet.svelte';

	const p = $derived(game.panel);
</script>

{#if p}
	{#key p}
		{#if p.kind === 'build'}
			<BuildSheet at={p.at} />
		{:else if p.kind === 'building'}
			{#if p.type === 'business'}<BusinessSheet id={p.id} />
			{:else if p.type === 'upgrader'}<UpgraderSheet id={p.id} />
			{:else if p.type === 'cave'}<CaveSheet id={p.id} />
			{:else if p.type === 'storage'}<StorageSheet id={p.id} />
			{:else if p.type === 'satellite'}<SatelliteSheet id={p.id} />
			{:else if p.type === 'gas_station'}<GasStationSheet id={p.id} />
			{:else if p.type === 'workbench'}<WorkbenchSheet id={p.id} />
			{:else if p.type === 'wall'}<WallSheet id={p.id} />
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
			<ItemSheet name={p.name} to={p.to} tab={p.tab} />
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
		{:else if p.kind === 'orders'}
			<OrdersSheet tab={p.tab} />
		{:else if p.kind === 'army'}
			<ArmySheet />
		{:else if p.kind === 'crew'}
			<CrewSheet targetId={p.targetId} fromId={p.fromId} mission={p.mission} />
		{:else if p.kind === 'raid'}
			<RaidSheet id={p.id} />
		{:else if p.kind === 'units'}
			<UnitsSheet post={p.post} group={p.group} />
		{:else if p.kind === 'ideas'}
			<IdeasSheet id={p.id} tab={p.tab} write={p.write} />
		{:else if p.kind === 'support'}
			<SupportSheet />
		{/if}
	{/key}
{/if}
