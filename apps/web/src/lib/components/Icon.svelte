<script lang="ts" module>
	/** Stroke icons on a 24px grid. */
	const paths = {
		locate: 'M12 2v3 M12 19v3 M2 12h3 M19 12h3 M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10z M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z',
		taxi: 'M5 16h14v-4l-2-5H7l-2 5z M5 12h14 M10 4h4 M8 19a1.5 1.5 0 1 0 0.01 0z M16 19a1.5 1.5 0 1 0 0.01 0z',
		plane: 'M2 13l8-1 4-8h2l-1 8 5 1 2-3h1l-1 4 1 4h-1l-2-3-5 1 1 8h-2l-4-8-8-1z',
		cargo: 'M3 8l9-4 9 4v9l-9 4-9-4z M3 8l9 4 9-4 M12 12v9',
		truck: 'M2 7h12v9H2z M14 10h4l3 3v3h-7z M6 18a2 2 0 1 0 0.01 0z M17 18a2 2 0 1 0 0.01 0z',
		market: 'M4 10h16 M5 10l1-5h12l1 5 M5 10v9h14v-9 M10 19v-5h4v5',
		bank: 'M3 10l9-6 9 6 M5 10v8 M9.5 10v8 M14.5 10v8 M19 10v8 M3 20h18',
		bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
		trend: 'M3 18l6-6 4 4 8-9 M15 7h6v6',
		tag: 'M3 12V4h8l10 10-8 8z M8 7.2a1.8 1.8 0 1 0 0.01 0z',
		factory: 'M3 20V10l5 3v-3l5 3V5h7v15z',
		close: 'M6 6l12 12 M18 6L6 18',
		check: 'M5 12.5l4.5 4.5L19 7.5',
		updown: 'M8 9l4-4 4 4 M8 15l4 4 4-4',
		search: 'M11 4a7 7 0 1 0 0.01 0z M16 16l4.5 4.5',
		sound: 'M4 10v4h4l5 4V6L8 10z M16 9a4 4 0 0 1 0 6 M18.5 6.5a7.5 7.5 0 0 1 0 11',
		muted: 'M4 10v4h4l5 4V6L8 10z M16 10l4 4 M20 10l-4 4',
		news: 'M21 4L3 11l6 2 2 6 3-4 5 4z M9 13l8-6',
		back: 'M15 5l-7 7 7 7'
	} as const;
	export type IconName = keyof typeof paths;
	export { paths };
</script>

<script lang="ts">
	let { name, size = 20, stroke = 1.7 }: { name: IconName; size?: number; stroke?: number } = $props();
</script>

<svg
	aria-hidden="true"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width={stroke}
	stroke-linecap="round"
	stroke-linejoin="round"><path d={paths[name]} /></svg>
