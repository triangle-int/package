<script lang="ts" module>
	const emoji = {
		locate: '📍',
		coin: '💰',
		taxi: '🚕',
		plane: '✈️',
		walk: '🚶',
		airport: '🛫',
		cargo: '📦',
		truck: '🚚',
		market: '🏪',
		bank: '🏛️',
		bolt: '⚡',
		trend: '📈',
		tag: '🏷️',
		factory: '🏭',
		cave: '⛏️',
		close: '✖️',
		check: '✔️',
		updown: '↕️',
		search: '🔍',
		sound: '🔊',
		muted: '🔇',
		news: '📣',
		back: '⬅️',
		chat: '💬',
		letter: '✉️',
		flag: '🏁',
		trophy: '🏆'
	} as const;
	export type IconName = keyof typeof emoji;
	export { emoji };
</script>

<script lang="ts">
	const images: Partial<Record<IconName, string>> = {
		taxi: '/img/clay/taxi.svg',
		coin: '/img/clay/coin.svg',
		cargo: '/logo.png',
		market: '/img/clay/market.webp',
		truck: '/img/clay/truck.webp',
		chat: '/img/clay/chat.svg'
	};
	const lines: Partial<Record<IconName, string>> = {
		close: 'M5 5l14 14M19 5 5 19',
		check: 'M3 12l6 6L21 6',
		updown: 'm7 9 5-5 5 5M7 15l5 5 5-5',
		search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
		back: 'm14 5-7 7 7 7',
		locate: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 2v3m0 14v3M2 12h3m14 0h3m-9 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
		sound: 'M3 9h4l5-5v16l-5-5H3Zm13-1q3 4 0 8m3-11q6 7 0 14',
		muted: 'M3 9h4l5-5v16l-5-5H3Zm13 1 5 5m0-5-5 5',
		news: 'M3 9h5l10-5v16L8 15H3ZM6 15l2 5m13-9v2'
	};
	let { name, size = 20, stroke = 2.6 }: { name: IconName; size?: number; stroke?: number } = $props();
</script>

{#if images[name]}
	<img src={images[name]} width={size} height={size} alt="" draggable="false" />
{:else if lines[name]}
	<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round">
		<path d={lines[name]} />
	</svg>
{:else}
	<span class="emoji" aria-hidden="true" style:font-size="{size}px">{emoji[name]}</span>
{/if}

<style>
	img, svg {
		flex: none;
		vertical-align: middle;
	}
	img {
		object-fit: contain;
		filter: drop-shadow(0 2px 2px #0e102c70);
	}
	.emoji {
		flex: none;
		display: inline-block;
		line-height: 1;
		font-family: 'Apple Color Emoji', 'Package Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
		font-weight: 400;
		font-style: normal;
		letter-spacing: 0;
		vertical-align: -0.12em;
	}
</style>
