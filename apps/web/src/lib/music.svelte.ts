// Menu music: a loop while the main menu is up, and a short ending as the game starts.
// Browsers only play sound after the player has touched the page, so start() waits
// for the first tap when autoplay is refused. The on/off choice is remembered.

const KEY = 'package:sound';
const LOOP = '/audio/menu.m4a';
const END = '/audio/menu-end.m4a';
const VOLUME = 0.6;

class Music {
	on = $state(read() !== 'off');
	private loop: HTMLAudioElement | null = null;
	private wanted = false;
	private fade: ReturnType<typeof setInterval> | null = null;

	/** Starts the menu loop (now, or on the first tap if the browser blocks it). */
	start() {
		this.wanted = true;
		if (!this.on || typeof Audio === 'undefined') return;
		if (!this.loop) {
			this.loop = new Audio(LOOP);
			this.loop.loop = true;
			this.loop.preload = 'auto';
			document.addEventListener('visibilitychange', this.onVisibility);
		}
		this.stopFade();
		this.loop.volume = VOLUME;
		this.loop.play().catch(() => {
			const retry = () => {
				document.removeEventListener('pointerdown', retry, true);
				if (this.wanted && this.on) this.loop?.play().catch(() => {});
			};
			document.addEventListener('pointerdown', retry, true);
		});
	}

	/** Leaving the menu: fade the loop out and play the ending once. */
	finish() {
		this.wanted = false;
		const loop = this.loop;
		if (!loop) return;
		if (this.on && !loop.paused) {
			const end = new Audio(END);
			end.volume = VOLUME;
			end.play().catch(() => {});
		}
		// iOS ignores volume on audio elements, so there the loop just stops.
		this.stopFade();
		this.fade = setInterval(() => {
			loop.volume = Math.max(0, loop.volume - 0.08);
			if (loop.volume <= 0.01) this.release();
		}, 50);
		setTimeout(() => this.release(), 700);
	}

	toggle() {
		this.on = !this.on;
		write(this.on ? 'on' : 'off');
		if (this.on && this.wanted) this.start();
		else this.loop?.pause();
	}

	private onVisibility = () => {
		if (!this.loop) return;
		if (document.hidden) this.loop.pause();
		else if (this.wanted && this.on) this.loop.play().catch(() => {});
	};

	private stopFade() {
		if (this.fade) clearInterval(this.fade);
		this.fade = null;
	}

	private release() {
		this.stopFade();
		if (!this.loop) return;
		this.loop.pause();
		this.loop.removeAttribute('src');
		this.loop.load();
		this.loop = null;
		document.removeEventListener('visibilitychange', this.onVisibility);
	}
}

function read() {
	try {
		return localStorage.getItem(KEY);
	} catch {
		return null;
	}
}
function write(v: string) {
	try {
		localStorage.setItem(KEY, v);
	} catch {
		/* private mode */
	}
}

export const music = new Music();
