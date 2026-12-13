import type { Action } from 'svelte/action';

/**
 * Sliding tabs: a pill that glides under the selected button of a tab row (`.tabs`, the sheet hub row).
 * The selected button is the child `button.on`. The row gets the `slide` class, which moves the raised
 * look from the button onto the pill (see theme.css).
 *
 * `key`: rows that are rebuilt on every switch (the hub row lives in each sheet, so it is a new
 * element after the switch) pass a key, and the pill starts where it was last seen and slides on.
 */
const last = new Map<string, { x: number; w: number; t: number }>();

export const slidingTabs: Action<HTMLElement, string | undefined> = (row, key) => {
	let k = key;
	const pill = document.createElement('span');
	pill.className = 'tab-pill';
	pill.setAttribute('aria-hidden', 'true');
	row.classList.add('slide');
	row.prepend(pill);

	let animate = false;

	function place() {
		const on = row.querySelector<HTMLElement>(':scope > button.on');
		if (!on) {
			pill.style.opacity = '0';
			return;
		}
		const x = on.offsetLeft;
		const w = on.offsetWidth;
		pill.style.opacity = '1';
		pill.style.transform = `translateX(${x}px)`;
		pill.style.width = `${w}px`;
		if (k) last.set(k, { x, w, t: performance.now() });
	}

	// Start where this row's pill was last time (or right on the selected tab), then turn sliding on.
	// Only right after a switch: a sheet opened later starts on its tab.
	const seen = k ? last.get(k) : undefined;
	const prev = seen && performance.now() - seen.t < 1000 ? seen : undefined;
	pill.style.transition = 'none';
	if (prev) {
		pill.style.opacity = '1';
		pill.style.transform = `translateX(${prev.x}px)`;
		pill.style.width = `${prev.w}px`;
	} else {
		place();
	}
	let rowWidth = 0;
	const frame = requestAnimationFrame(() => {
		rowWidth = row.offsetWidth;
		pill.getBoundingClientRect();
		pill.style.transition = '';
		animate = true;
		place();
	});

	const mo = new MutationObserver(() => animate && place());
	mo.observe(row, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });

	// Size changes (sheet opening, fonts loading) snap the pill instead of sliding it.
	const ro = new ResizeObserver(() => {
		// The initial notification on a newly mounted hub must not cancel its slide.
		if (!animate || row.offsetWidth === rowWidth) return;
		rowWidth = row.offsetWidth;
		pill.style.transition = 'none';
		place();
		pill.getBoundingClientRect();
		pill.style.transition = '';
	});
	ro.observe(row);

	return {
		update(next) {
			k = next;
		},
		destroy() {
			// Stamp the time the row went away: the row that replaces it slides on from here.
			const seen = k ? last.get(k) : undefined;
			if (seen) seen.t = performance.now();
			cancelAnimationFrame(frame);
			mo.disconnect();
			ro.disconnect();
			pill.remove();
			row.classList.remove('slide');
		}
	};
};
