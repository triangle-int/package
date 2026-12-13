<script lang="ts" module>
	export type SelectOption<T> = { value: T; label: string; emoji?: string; building?: string; hint?: string };
</script>

<script lang="ts" generics="T">
	import { tick } from 'svelte';
	import { sfx } from '#lib/sfx.ts';
	import Icon from './Icon.svelte';
	import BuildingIcon from './BuildingIcon.svelte';

	/**
	 * A picker with a list anchored to its trigger,
	 * with a check on the selected row. Long lists get a search field.
	 * The list is moved to <body> so sheets (overflow, backdrop-filter) can't clip it.
	 */
	let {
		value = $bindable(),
		options,
		placeholder = 'Choose...',
		label,
		searchAfter = 8,
		onchange
	}: {
		value: T;
		options: SelectOption<T>[];
		placeholder?: string;
		label: string;
		searchAfter?: number;
		onchange?: (value: T) => void;
	} = $props();

	const id = $props.id();
	let open = $state(false);
	let query = $state('');
	let active = $state(0);
	let trigger = $state<HTMLButtonElement>();
	let list = $state<HTMLUListElement>();
	let search = $state<HTMLInputElement>();
	let pos = $state({ left: 0, width: 0, top: 0 as number | null, bottom: null as number | null, maxHeight: 300 });

	const selected = $derived(options.find((o) => o.value === value));
	const searchable = $derived(options.length > searchAfter);
	const shown = $derived(
		query.trim() ? options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase())) : options
	);

	function place() {
		if (!trigger) return;
		const r = trigger.getBoundingClientRect();
		const vv = window.visualViewport;
		const vh = vv ? vv.height + vv.offsetTop : window.innerHeight;
		const below = vh - r.bottom - 12;
		const above = r.top - (vv?.offsetTop ?? 0) - 12;
		const width = Math.min(Math.max(200, r.width), window.innerWidth - 16);
		const need = Math.min(340, options.length * 44 + 10 + (searchable ? 45 : 0));
		const up = below < need && above > below;
		pos = {
			left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
			width,
			top: up ? null : r.bottom + 6,
			bottom: up ? window.innerHeight - r.top + 6 : null,
			maxHeight: Math.min(340, Math.max(90, up ? above : below))
		};
	}

	async function show() {
		place();
		query = '';
		active = Math.max(0, options.findIndex((o) => o.value === value));
		open = true;
		await tick();
		if (searchable && !matchMedia('(pointer: coarse)').matches) search?.focus();
		else list?.focus();
		scrollActive();
	}
	function hide(refocus = true) {
		open = false;
		if (refocus) trigger?.focus({ preventScroll: true });
	}
	function pick(o: SelectOption<T>) {
		const changed = o.value !== value;
		value = o.value;
		hide();
		if (changed) {
			sfx.play('click');
			onchange?.(o.value);
		}
	}
	function scrollActive() {
		list?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
	}
	function onkey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			hide();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const d = e.key === 'ArrowDown' ? 1 : -1;
			active = Math.min(shown.length - 1, Math.max(0, active + d));
			scrollActive();
		} else if (e.key === 'Home' || e.key === 'End') {
			if (e.target === search) return;
			e.preventDefault();
			active = e.key === 'Home' ? 0 : shown.length - 1;
			scrollActive();
		} else if (e.key === 'Enter' || (e.key === ' ' && e.target !== search)) {
			e.preventDefault();
			if (shown[active]) pick(shown[active]);
		} else if (e.key === 'Tab') hide();
		else if (searchable && e.target !== search && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
			e.preventDefault();
			search?.focus();
			query += e.key;
			active = 0;
		}
	}
	function onTriggerKey(e: KeyboardEvent) {
		if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
			e.preventDefault();
			show();
		}
	}

	// Close on a tap outside; follow the trigger when the page scrolls or resizes.
	$effect(() => {
		if (!open) return;
		const down = (e: PointerEvent) => {
			const t = e.target as Node;
			if (!list?.parentElement?.contains(t) && !trigger?.contains(t)) hide(false);
		};
		const move = (e: Event) => {
			if (e.target instanceof Node && list?.parentElement?.contains(e.target)) return;
			place();
		};
		document.addEventListener('pointerdown', down, true);
		window.addEventListener('scroll', move, true);
		window.addEventListener('resize', place);
		window.visualViewport?.addEventListener('resize', place);
		window.visualViewport?.addEventListener('scroll', place);
		return () => {
			document.removeEventListener('pointerdown', down, true);
			window.removeEventListener('scroll', move, true);
			window.removeEventListener('resize', place);
			window.visualViewport?.removeEventListener('resize', place);
			window.visualViewport?.removeEventListener('scroll', place);
		};
	});

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}
</script>

<button
	bind:this={trigger}
	type="button"
	class="trigger"
	data-vaul-no-drag
	class:open
	aria-haspopup="listbox"
	aria-describedby={selected ? `${id}-value` : undefined}
	aria-expanded={open}
	aria-controls={open ? `${id}-list` : undefined}
	aria-label={label}
	onclick={() => (open ? hide() : show())}
	onkeydown={onTriggerKey}
>
	{#if selected}
		{#if selected.building}<BuildingIcon kind={selected.building} size={26} />{:else if selected.emoji}<span class="em">{selected.emoji}</span>{/if}
		<span id="{id}-value" class="txt">{selected.label}</span>
		{#if selected.hint}<span class="hint">{selected.hint}</span>{/if}
	{:else}
		<span class="txt ph">{placeholder}</span>
	{/if}
	<span class="chev"><Icon name="updown" size={16} stroke={2} /></span>
</button>

{#if open}
	<div
		use:portal
		class="pop glass"
		data-vaul-no-drag
		style:left="{pos.left}px"
		style:width="{pos.width}px"
		style:top={pos.top === null ? null : `${pos.top}px`}
		style:bottom={pos.bottom === null ? null : `${pos.bottom}px`}
		style:max-height="{pos.maxHeight}px"
		class:up={pos.bottom !== null}
	>
		{#if searchable}
			<div class="search">
				<Icon name="search" size={16} />
				<input
					bind:this={search}
					bind:value={query}
					oninput={() => { active = 0; list?.scrollTo(0, 0); }}
					placeholder="Search..."
					role="combobox"
					autocomplete="off"
					aria-label={label}
					aria-autocomplete="list"
					aria-expanded="true"
					aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
					onkeydown={onkey}
					aria-controls="{id}-list"
				/>
			</div>
		{/if}
		<ul
			bind:this={list}
			id="{id}-list"
			role="listbox"
			tabindex="-1"
			aria-label={label}
			aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
			onkeydown={onkey}
		>
			{#each shown as o, i (i)}
				{@const on = o.value === value}
				<li
					id="{id}-{i}"
					data-i={i}
					role="option"
					aria-selected={on}
					class:active={i === active}
					onpointermove={(e) => { if (e.pointerType === 'mouse') active = i; }}
					onclick={() => pick(o)}
					onkeydown={() => {}}
				>
					<span class="check">{#if on}<Icon name="check" size={16} stroke={2.2} />{/if}</span>
					{#if o.building}<BuildingIcon kind={o.building} size={26} />{:else if o.emoji}<span class="em">{o.emoji}</span>{/if}
					<span class="txt">{o.label}</span>
					{#if o.hint}<span class="hint">{o.hint}</span>{/if}
				</li>
			{:else}
				<li class="empty" role="presentation">Nothing found</li>
			{/each}
		</ul>
	</div>
{/if}

<style>
	.trigger {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		width: 100%;
		min-height: 44px;
		padding: 0 var(--s-3) 0 var(--s-4);
		border-radius: var(--r-sm);
		border: 1px solid var(--c-line);
		background: var(--c-well);
		box-shadow: var(--well-shadow);
		color: var(--c-text);
		font-weight: 800;
		text-align: left;
	}
	.trigger:focus-visible,
	.trigger.open {
		outline: none;
		border-color: var(--c-good);
		box-shadow: var(--well-shadow), 0 0 0 3px #7be4c424;
	}
	.trigger:active:not(:disabled) {
		transform: none;
	}
	.txt {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ph {
		color: var(--c-text-3);
	}
	.em {
		flex: none;
		width: 22px;
		text-align: center;
		font-size: 18px;
		line-height: 1;
	}
	.hint {
		flex: none;
		color: var(--c-text-2);
		font-size: var(--t-sm);
		font-weight: 800;
	}
	.chev {
		flex: none;
		display: grid;
		place-items: center;
		color: var(--c-text);
		background: var(--raised);
		box-shadow: var(--raised-shadow);
		border-radius: 50%;
		width: 28px;
		height: 28px;
	}
	.open .chev {
		color: var(--c-good);
	}

	.pop {
		position: fixed;
		z-index: 100;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		border-radius: var(--r-md);
		overflow: hidden;
		animation: drop 0.12s ease-out;
		transform-origin: top center;
		font-family: var(--font);
		font-size: var(--t-md);
		color: var(--c-text);
	}
	.pop.up {
		transform-origin: bottom center;
	}
	@keyframes drop {
		from {
			opacity: 0;
			transform: scale(0.97) translateY(-4px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pop {
			animation: none;
		}
	}
	.search {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: 0 var(--s-4);
		border-bottom: 1px solid var(--c-line);
		color: var(--c-text-2);
		background: var(--c-well);
	}
	.search input {
		flex: 1;
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		box-shadow: none;
		color: var(--c-text);
	}
	.search input:focus {
		box-shadow: none;
	}
	ul {
		flex: 1;
		min-height: 0;
		margin: 0;
		padding: var(--s-1);
		list-style: none;
		overflow-y: auto;
		overscroll-behavior: contain;
		outline: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		min-height: 44px;
		padding: 0 var(--s-3) 0 var(--s-2);
		border-radius: var(--r-xs);
		cursor: pointer;
		user-select: none;
	}
	li.active {
		background: var(--raised);
		box-shadow: var(--tile-shadow);
	}
	li[aria-selected='true'] {
		font-weight: 900;
		color: var(--c-amber);
	}
	.check {
		flex: none;
		width: 16px;
		display: grid;
		color: var(--c-amber);
	}
	.empty {
		justify-content: center;
		color: var(--c-text-3);
		cursor: default;
	}
</style>
