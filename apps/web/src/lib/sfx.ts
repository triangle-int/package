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

// Browsers keep audio suspended until the player touches the page: resume on every tap
// (cheap when already running; iOS can suspend it again after the app was in the background).
if (typeof document !== 'undefined') {
	document.addEventListener(
		'pointerdown',
		() => {
			if (ctx?.state !== 'running') context()?.resume().catch(() => {});
		},
		true
	);
}

/** Plays a sound effect, unless sound is off. */
export function play(name: Sound) {
	if (!music.on) return;
	const c = context();
	if (!c || !out) return;
	last = performance.now();
	if (c.state !== 'running') c.resume().catch(() => {});
	load(pick(name)).then((buf) => {
		if (!buf || !out || !music.on) return;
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
