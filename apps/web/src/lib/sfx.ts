// Sound effects from the original game (static/sfx, converted from its WAV/MP3 to small AAC).
// Web Audio instead of <audio> elements: short sounds start without lag, can overlap,
// and iOS only needs the context unlocked once by a tap. Muted together with the music.

import { music } from './music.svelte';

const SOUNDS = {
	/** Tapping empty map: the pin drops. */
	pin: 'pin-placed',
	/** Opening your own building, by kind. */
	business: 'business-click',
	factory: 'factory-click',
	market: 'market-click',
	/** Built a business, storage or factory; bought something. */
	cash: 'cash-register',
	/** Built a satellite. */
	satellite: 'satellite-build',
	/** Satellite collected the businesses around it. */
	radar: 'radar',
	upgradeBusiness: 'upgrade-business',
	upgradeFactory: 'factory-upgrade',
	/** Opening the cargo list. */
	inventory: 'inventory-open',
	/** Switching tabs. */
	tab: 'inventory-category-switch',
	/** Picking from a list. */
	click: 'mouse-click',
	/** A truck set off on its route. */
	connection: 'connection',
	/** Any message that pops up. */
	notification: 'notification',
	/** Collecting a business: one of five soft beeps (C6 to C7), picked at random each time. */
	collect: ['collect-1', 'collect-2', 'collect-3', 'collect-4', 'collect-5']
} as const satisfies Record<string, string | readonly string[]>;

export type Sound = keyof typeof SOUNDS;

const VOLUME = 0.7;

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
const lastPick = new Map<Sound, string>();
let last = 0;

/** The file to play: the sound's own, or for a group a random one that isn't the last one played. */
function pick(name: Sound): string {
	const files: string | readonly string[] = SOUNDS[name];
	if (typeof files === 'string') return files;
	const others = files.filter((f) => f !== lastPick.get(name));
	const file = others[Math.floor(Math.random() * others.length)];
	lastPick.set(name, file);
	return file;
}

function context() {
	if (ctx) return ctx;
	const AC = typeof window !== 'undefined' ? (window.AudioContext ?? (window as any).webkitAudioContext) : undefined;
	if (!AC) return null;
	ctx = new AC() as AudioContext;
	out = ctx.createGain();
	out.gain.value = VOLUME;
	out.connect(ctx.destination);
	return ctx;
}

function load(file: string) {
	let p = buffers.get(file);
	if (!p) {
		const c = context();
		p = c
			? fetch(`/sfx/${file}.m4a`)
					.then((r) => r.arrayBuffer())
					.then((b) => c.decodeAudioData(b))
					.catch(() => null)
			: Promise.resolve(null);
		buffers.set(file, p);
	}
	return p;
}

// Browsers keep audio suspended until the player touches the page. iOS also stops the context
// when the PWA goes to the background and comes back "interrupted" (or "suspended"), and a plain
// resume() there can hang. So on every touch, and on coming back to the app, wake it up; if it
// still isn't running shortly after a touch, replace it with a fresh one. Decoded sounds are
// AudioBuffers, which aren't tied to a context, so they carry over.
function wake(fromTouch: boolean) {
	const c = ctx;
	if (!c || c.state === 'running') return;
	c.resume().catch(() => {});
	if (!fromTouch) return;
	// A silent one-sample sound inside the touch is what actually unlocks output on iOS.
	try {
		const src = c.createBufferSource();
		src.buffer = c.createBuffer(1, 1, c.sampleRate);
		src.connect(c.destination);
		src.start();
	} catch {
		/* closed */
	}
	setTimeout(() => {
		if (ctx !== c || c.state === 'running') return;
		c.close().catch(() => {});
		ctx = null;
		out = null;
		context()?.resume().catch(() => {});
	}, 300);
}

if (typeof document !== 'undefined') {
	for (const ev of ['touchend', 'pointerdown', 'keydown']) document.addEventListener(ev, () => wake(true), true);
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) wake(false);
	});
	window.addEventListener('pageshow', () => wake(false));
}

/** Plays a sound effect, unless sound is off. */
export function play(name: Sound) {
	if (!music.on) return;
	if (!context()) return;
	last = performance.now();
	wake(false);
	load(pick(name)).then((buf) => {
		// Use the context as it is now: it may have been replaced while the sound loaded.
		const c = ctx;
		if (!buf || !c || !out || !music.on) return;
		const src = c.createBufferSource();
		src.buffer = buf;
		src.connect(out);
		src.start();
	});
}

/** Plays a sound unless another one just started (so a toast doesn't talk over its action). */
export function playQuiet(name: Sound, within = 600) {
	if (performance.now() - last > within) play(name);
}

/** Fetches and decodes the sounds ahead of time so the first one isn't late. */
export function preload() {
	if (!context()) return;
	for (const files of Object.values(SOUNDS)) for (const file of [files].flat()) load(file);
}

export const sfx = { play, playQuiet, preload };
