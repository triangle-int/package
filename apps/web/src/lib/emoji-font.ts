/**
 * Emoji on canvas (map markers) can't wait for a web font the way page text does: a glyph drawn
 * before 'Package Emoji' (see styles/emoji.css) loads stays an empty box. Apple devices have every
 * emoji built in, so only other platforms fetch the font, and markers drawn early are redrawn
 * once it arrives.
 */
const apple = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

export const emojiFontStack = "'Apple Color Emoji', 'Package Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";

let ready = apple || typeof document === 'undefined';
const waiting = new Set<() => void>();

if (!ready) {
	document.fonts
		.load("16px 'Package Emoji'", '📦')
		.catch(() => {})
		.finally(() => {
			ready = true;
			for (const redraw of waiting) redraw();
			waiting.clear();
		});
}

/** Runs `draw` now, and again once the emoji font has loaded if it hadn't yet. */
export function withEmojiFont(draw: () => void) {
	draw();
	if (!ready) waiting.add(draw);
}
