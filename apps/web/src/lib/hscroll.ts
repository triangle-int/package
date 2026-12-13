// Desktop support for the game's horizontal strips (build picker, route targets,
// taxi classes, market tabs...). They hide their scrollbar, so with a mouse there
// was no way to scroll them: a vertical wheel did nothing and click-drag only
// works with touch. This maps the wheel to sideways scrolling and lets a mouse
// drag the strip, for every horizontal scroller in the app at once.

const DRAG_START_PX = 5;

function scrollsX(el: Element): boolean {
	if (el.scrollWidth <= el.clientWidth + 1) return false;
	const o = getComputedStyle(el).overflowX;
	return o === 'auto' || o === 'scroll';
}

function scrollsY(el: Element): boolean {
	if (el.scrollHeight <= el.clientHeight + 1) return false;
	const o = getComputedStyle(el).overflowY;
	return o === 'auto' || o === 'scroll';
}

/** The nearest ancestor that scrolls sideways, unless a vertical scroller is closer. */
function stripFor(target: EventTarget | null): HTMLElement | null {
	let el = target instanceof Element ? target : null;
	while (el && el !== document.body) {
		if (scrollsX(el)) return el as HTMLElement;
		if (scrollsY(el)) return null;
		el = el.parentElement;
	}
	return null;
}

export function initHorizontalScroll(): () => void {
	const onWheel = (e: WheelEvent) => {
		if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // trackpad sideways / pinch already work
		const strip = stripFor(e.target);
		if (!strip) return;
		const max = strip.scrollWidth - strip.clientWidth;
		const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * strip.clientWidth : e.deltaY;
		// At either end, let the wheel scroll the page or sheet as usual.
		if ((dy < 0 && strip.scrollLeft <= 0) || (dy > 0 && strip.scrollLeft >= max - 1)) return;
		e.preventDefault();
		strip.scrollLeft += dy;
	};

	let drag: { el: HTMLElement; id: number; x: number; left: number; moved: boolean; snap: string } | null = null;
	let swallowClick = false;

	const onDown = (e: PointerEvent) => {
		if (e.pointerType !== 'mouse' || e.button !== 0) return;
		if ((e.target as Element | null)?.closest('input, textarea, select, [contenteditable]')) return;
		const el = stripFor(e.target);
		if (!el) return;
		drag = { el, id: e.pointerId, x: e.clientX, left: el.scrollLeft, moved: false, snap: el.style.scrollSnapType };
	};
	const onMove = (e: PointerEvent) => {
		if (!drag || e.pointerId !== drag.id) return;
		const dx = e.clientX - drag.x;
		if (!drag.moved) {
			if (Math.abs(dx) < DRAG_START_PX) return;
			drag.moved = true;
			// Snapping fights a manual drag; put it back on release so it settles on a card.
			drag.el.style.scrollSnapType = 'none';
			drag.el.style.cursor = 'grabbing';
			document.getSelection()?.removeAllRanges();
		}
		e.preventDefault();
		e.stopPropagation(); // keep the sheet under the strip from dragging too
		drag.el.scrollLeft = drag.left - dx;
	};
	const onUp = (e: PointerEvent) => {
		if (!drag || e.pointerId !== drag.id) return;
		if (drag.moved) {
			drag.el.style.scrollSnapType = drag.snap;
			drag.el.style.cursor = '';
			// The release would otherwise "click" the card under the mouse.
			swallowClick = true;
			setTimeout(() => (swallowClick = false), 0);
		}
		drag = null;
	};
	const onClick = (e: MouseEvent) => {
		if (!swallowClick) return;
		swallowClick = false;
		e.preventDefault();
		e.stopPropagation();
	};
	const onDragStart = (e: DragEvent) => {
		if (drag) e.preventDefault(); // images in cards would start a native drag
	};

	document.addEventListener('wheel', onWheel, { passive: false });
	document.addEventListener('pointerdown', onDown, true);
	document.addEventListener('pointermove', onMove, true);
	document.addEventListener('pointerup', onUp, true);
	document.addEventListener('pointercancel', onUp, true);
	document.addEventListener('click', onClick, true);
	document.addEventListener('dragstart', onDragStart, true);
	return () => {
		document.removeEventListener('wheel', onWheel);
		document.removeEventListener('pointerdown', onDown, true);
		document.removeEventListener('pointermove', onMove, true);
		document.removeEventListener('pointerup', onUp, true);
		document.removeEventListener('pointercancel', onUp, true);
		document.removeEventListener('click', onClick, true);
		document.removeEventListener('dragstart', onDragStart, true);
	};
}
