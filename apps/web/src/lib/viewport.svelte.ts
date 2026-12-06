/**
 * The part of the screen the player can actually see, in layout-viewport pixels.
 *
 * With the on-screen keyboard open, iOS (and Telegram's webview) keeps the layout
 * viewport full height and may scroll it, so `bottom: 0` lands behind the keyboard.
 * The visual viewport says where the visible area is; anchor to it instead.
 */
class Viewport {
	/** Top of the visible area. */
	top = $state(0);
	/** Height of the visible area. */
	height = $state(typeof window === 'undefined' ? 0 : window.innerHeight);
	/** True while the keyboard (or anything else) covers part of the screen. */
	keyboard = $state(false);

	private started = false;

	start() {
		if (this.started || typeof window === 'undefined') return;
		this.started = true;
		const vv = window.visualViewport;
		const update = () => {
			const h = vv?.height ?? window.innerHeight;
			this.top = vv?.offsetTop ?? 0;
			this.height = h;
			this.keyboard = window.innerHeight - h > 120;
		};
		vv?.addEventListener('resize', update);
		vv?.addEventListener('scroll', update);
		window.addEventListener('resize', update);
		update();
	}
}

export const viewport = new Viewport();
