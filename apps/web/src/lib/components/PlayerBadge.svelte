<script lang="ts">
	import { config } from '@package/game';
	import type { Me } from '#lib/types.ts';
	import { avatarImage } from '#lib/images.ts';

	let { me }: { me: Me } = $props();
	const need = $derived(config.expreienceForLevel[me.level] ?? 0);
	const progress = $derived(need ? Math.min(1, Math.max(0, me.experience / need)) : 1);
</script>

<span class="avatar"><img src={avatarImage(me.avatar)} alt="" /></span>
<span class="info">
	<b>{me.nickname}</b>
	<span class="level">Lvl {me.level + 1}
		<span class="meter"><span style:width="{progress * 100}%"></span></span>
	</span>
</span>

<style>
	.avatar {
		width: var(--avatar-size, 48px);
		aspect-ratio: 1;
		flex: none;
		border-radius: 50%;
		display: grid;
		place-items: center;
		background: var(--avatar);
		box-shadow: inset 0 2px 5px #b460335c, 0 1px 1px var(--c-edge);
	}
	img { width: 84%; }
	.info {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
		text-align: left;
		line-height: 1.15;
	}
	b {
		font-size: var(--name-size, 18px);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.level {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--c-text-2);
		font-size: var(--level-size, 12px);
		font-weight: 900;
		white-space: nowrap;
	}
	.meter {
		/* Reserve space in a content-sized badge even with a short nickname. */
		width: 48px;
		flex: 1 1 auto;
		min-width: 0;
		height: 7px;
		border-radius: var(--r-pill);
		background: var(--c-well);
		box-shadow: var(--well-shadow);
		overflow: hidden;
	}
	.meter span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--mint);
	}
</style>
