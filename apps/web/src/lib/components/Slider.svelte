<script lang="ts">
	// Both game pickers use whole units. Keep drag cost independent of inventory size.
	let { value = $bindable(1), min = 1, max = 1, label, loading = false }: {
		value?: number;
		min?: number;
		max?: number;
		label: string;
		loading?: boolean;
	} = $props();

	const disabled = $derived(loading || max <= min);
	const fraction = $derived(disabled ? 0 : (value - min) / (max - min));
	let rail: HTMLSpanElement;
	let pointer = $state<number | null>(null);

	function set(next: number) {
		value = Math.max(min, Math.min(max, Math.round(next)));
	}

	function move(event: PointerEvent) {
		if (pointer !== event.pointerId || disabled) return;
		const { left, width } = rail.getBoundingClientRect();
		if (width) set(min + (event.clientX - left) / width * (max - min));
	}

	function start(event: PointerEvent & { currentTarget: HTMLDivElement }) {
		if (disabled || event.button !== 0 || pointer !== null) return;
		event.currentTarget.focus({ preventScroll: true });
		pointer = event.pointerId;
		event.currentTarget.setPointerCapture(pointer);
		move(event);
	}

	function key(event: KeyboardEvent) {
		if (disabled) return;
		const page = Math.max(1, Math.round((max - min) / 10));
		switch (event.key) {
			case 'ArrowRight': case 'ArrowUp': set(value + 1); break;
			case 'ArrowLeft': case 'ArrowDown': set(value - 1); break;
			case 'PageUp': set(value + page); break;
			case 'PageDown': set(value - page); break;
			case 'Home': set(min); break;
			case 'End': set(max); break;
			default: return;
		}
		event.preventDefault();
		event.stopPropagation();
	}
</script>

<div
	class="slider"
	class:dragging={pointer !== null}
	role="slider"
	data-vaul-no-drag
	tabindex={disabled ? -1 : 0}
	aria-label={label}
	aria-valuemin={min}
	aria-valuemax={max}
	aria-valuenow={value}
	aria-disabled={disabled}
	aria-hidden={loading}
	onpointerdown={start}
	onpointermove={move}
	onlostpointercapture={() => (pointer = null)}
	onkeydown={key}
>
	<span class="rail" class:sk={loading} bind:this={rail} style:--fill="{fraction * 100}%">
		<span class="progress"></span>
		<span class="knob"></span>
	</span>
</div>

<style>
	.slider {
		flex: 1;
		min-width: 64px;
		min-height: 44px;
		display: flex;
		align-items: center;
		padding: 0 14px;
		touch-action: none;
		user-select: none;
		cursor: pointer;
		border-radius: var(--r-pill);
	}
	.slider[aria-disabled='true'] {
		opacity: 0.6;
		cursor: default;
	}
	.rail {
		position: relative;
		flex: 1;
		height: 10px;
		border-radius: var(--r-pill);
		background: var(--c-well);
		box-shadow: var(--well-shadow);
		pointer-events: none;
	}
	.progress {
		display: block;
		width: var(--fill);
		height: 100%;
		background: var(--mint);
		border-radius: inherit;
		box-shadow: inset 0 1px 2px #dcfff7b3;
	}
	.knob {
		position: absolute;
		top: 50%;
		left: var(--fill);
		margin: -14px;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: radial-gradient(circle at 38% 24%, #ffedb1, #ffc35c 55%, #ef872c);
		box-shadow: var(--chrome-shadow);
		transition: transform 120ms ease;
	}
	.dragging .knob { transform: scale(1.13); }
	.slider:focus-visible { outline: none; }
	.slider:focus-visible .knob {
		outline: 3px solid var(--c-good);
		outline-offset: 3px;
	}
</style>
