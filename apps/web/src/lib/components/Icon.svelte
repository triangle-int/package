<script lang="ts" module>
	/** Every icon in the game is an emoji (Timur's rule, 2026-12-06). */
	const emoji = {
		locate: '📍',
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
	// `stroke` is kept so old call sites still type-check; emoji ignore it.
	let { name, size = 20 }: { name: IconName; size?: number; stroke?: number } = $props();
</script>

<span class="emoji" aria-hidden="true" style:font-size="{size}px">{emoji[name]}</span>

<style>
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
