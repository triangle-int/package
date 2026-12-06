// Menu music: a loop while the main menu is up, and a short ending as the game starts.
// Browsers only play sound after the player has touched the page, so start() waits
// for the first tap when autoplay is refused. The on/off choice is remembered.
//
// The menu animates to the loop's beat. Measured from the master (Pup.flac):
// 75 BPM, first downbeat at 0.743 s (the drums hit on sixteenths 0, 3, 6, 8, 12, 14
// of each 4-beat bar). Without sound the same grid runs off the clock.

const KEY = 'package:sound';
const LOOP = '/audio/menu.m4a';
const END = '/audio/menu-end.m4a';
const VOLUME = 0.6;

/** Seconds per beat (75 BPM). */
export const BEAT = 60 / 75;
/** Where the first downbeat falls in the loop, in seconds. */
const FIRST = 0.743;

class Music {
	on = $state(read() !== 'off');
	private loop: HTMLAudioElement | null = null;
	private wanted = false;
	private fade: ReturnType<typeof setInterval> | null = null;
	/** performance.now() at loop time 0: the frame clock the beat grid runs on. */
	private t0 = performance.now() - FIRST * 1000;

	/**
	 * Position in the beat grid, in beats since the first downbeat. Runs off the frame
	 * clock and only re-locks to the audio when they drift apart: iOS updates currentTime
	 * in coarse steps, and following it directly makes anything tied to it stutter.
	 */
	beats() {
		const now = performance.now();
		let t = (now - this.t0) / 1000;
		if (this.loop && !this.loop.paused) {
			const audio = this.loop.currentTime;
			if (Math.abs(audio - t) > 0.08) {
				this.t0 = now - audio * 1000;
				t = audio;
			}
		}
		return (t - FIRST) / BEAT;
	}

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

	/** Seconds until the next beat (at least `min`), so an action can land on it. */
	untilBeat(min = 0.12) {
		const b = this.beats();
		let next = Math.ceil(b) - b;
		if (next * BEAT < min) next += 1;
		return next * BEAT;
	}

	/** Leaving the menu: on the next beat the loop stops and the ending plays. */
	finish(delay: number) {
		this.wanted = false;
		const loop = this.loop;
		if (!loop) return;
		const playing = this.on && !loop.paused;
		const end = playing ? new Audio(END) : null;
		if (end) {
			end.preload = 'auto';
			end.volume = VOLUME;
		}
		setTimeout(() => {
			end?.play().catch(() => {});
			// iOS ignores volume on audio elements, so there the loop just stops.
			this.stopFade();
			this.fade = setInterval(() => {
				loop.volume = Math.max(0, loop.volume - 0.15);
				if (loop.volume <= 0.01) this.release();
			}, 30);
			setTimeout(() => this.release(), 250);
		}, delay * 1000);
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
		else if (this.wanted && this.on) this.loop.play().catch(() => this.playOnTap());
	};

	/** iOS may refuse to restart audio when the app comes back: try again on the next touch. */
	private playOnTap() {
		const retry = () => {
			document.removeEventListener('pointerdown', retry, true);
			document.removeEventListener('touchend', retry, true);
			if (this.wanted && this.on) this.loop?.play().catch(() => {});
		};
		document.addEventListener('pointerdown', retry, true);
		document.addEventListener('touchend', retry, true);
	}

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
