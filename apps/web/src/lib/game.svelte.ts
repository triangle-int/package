import { areasForView, BOOSTER, BUBBLE_MS, itemByName, inPlayArea, type QuickLine, type PlayArea, decodePath, pathStops, travelPosition } from '@package/game';
import { supabase } from './auth';
import { ApiError, get, post } from './api';
import { errorText } from './errors';
import type { Army, Building, Contract, Crew, Kind, Letter, MarketOrder, Me, OnlinePlayer, Ruin, Said, SatelliteNode, SupportMessage, Truck, UnitHit, UnitPost } from './types';
import { sfx, type Sound } from './sfx';
import { setPlayer } from './analytics';

export type Bounds = { minLat: number; minLng: number; maxLat: number; maxLng: number };

/** What the bottom sheet shows. One at a time; `back` returns to the previous one. */
export type Panel =
	| { kind: 'build'; at: { lat: number; lng: number } }
	| { kind: 'building'; id: number; type: Kind }
	| { kind: 'send'; fromId?: number; toId?: number; contractId?: number }
	| { kind: 'inventory' }
	| { kind: 'routes' }
	| { kind: 'bazaar'; tab?: 'feed' | 'shops' | 'orders' | 'mine' }
	| { kind: 'post'; tradeId?: number; id?: number }
	| { kind: 'shop'; id: string }
	| { kind: 'item'; name: string; to?: number; tab?: 'sellers' | 'bids' }
	| { kind: 'solo' }
	| { kind: 'boosters' }
	| { kind: 'travel'; to?: { lat: number; lng: number }; airport?: string; tab?: 'go' | 'plane' }
	| { kind: 'profile' }
	| { kind: 'player'; id: string }
	| { kind: 'letters'; id?: string }
	| { kind: 'orders'; tab?: 'orders' | 'board' }
	| { kind: 'army' }
	| { kind: 'crew'; targetId: number; fromId?: number; mission: 'attack' | 'move' }
	| { kind: 'raid'; id: number }
	| { kind: 'units'; post?: number; group?: number }
	| { kind: 'ideas'; id?: number; tab?: 'top' | 'new' | 'planned' | 'done' | 'mine'; write?: boolean }
	| { kind: 'support' };

export type SendPoint = { id: number; lat: number; lng: number; name: string; role: 'from' | 'to' | 'option' };
/** Units tapped on the map: drawn with their defense range. */
export type UnitPick = { post?: number; group?: number };
/** Choosing where units walk: the next map tap picks a spot or one of your buildings. */
export type MovePick = { pick: (to: { buildingId: number } | { lat: number; lng: number }) => void };
export type SendPick = { points: SendPoint[]; focus: { lat: number; lng: number }[]; pick: (id: number) => void };

type Toast = { id: number; text: string; tone: 'info' | 'error' | 'good' };

class Game {
	me = $state<Me | null | undefined>(undefined);
	banned = $state(false);
	buildings = $state<Building[]>([]);
	trucks = $state<Truck[]>([]);
	/** Crews on the road in view (PvP): attack crews gearing up or driving, and units moving between buildings. */
	crews = $state<Crew[]>([]);
	/** Units stationed at buildings in view (PvP). */
	posts = $state<UnitPost[]>([]);
	/** Blows of the last fight rounds, with when they landed, for the map's flashes. */
	hits: (UnitHit & { at: number })[] = [];
	unitPick = $state<UnitPick | null>(null);
	movePick = $state<MovePick | null>(null);
	/** Raids coming at my buildings: crew id -> arrival time, for the alarm pill. */
	alarms = $state<{ crewId: number; raidId: number; targetId: number; attacker: string; size: number; arrivesAt: number }[]>([]);
	players = $state<OnlinePlayer[]>([]);
	ruins = $state<Ruin[]>([]);
	/** Bubbles over players: the latest thing each one said, until it fades. */
	said = $state<Said[]>([]);
	/** Players I blocked: their bubbles don't show. */
	blocked = $state<string[]>([]);
	/** The say bar (quick lines and a text field) is open. */
	chatOpen = $state(false);
	/** Letters in the air right now (mine going out, theirs coming in), drawn flying over the map. */
	flying = $state<Letter[]>([]);
	/** Letters that landed and haven't been opened. */
	unread = $state(0);
	/** Answers from the team in the support chat that the player hasn't opened yet. */
	supportUnread = $state(0);
	/** The newest support message that came in over the socket (the open Help sheet adds it). */
	lastSupport = $state<SupportMessage | null>(null);
	/** The newest letter that landed for me, shown as a card for a few seconds. */
	landed = $state<Letter | null>(null);
	/** Every letter as it's sent or lands, so an open conversation can add it. */
	lastLetter = $state<Letter | null>(null);
	/** A deal in a letter that was answered, so an open conversation can update it. */
	changedLetter = $state<Letter | null>(null);
	/** Zoomed out: every building in the view, merged into dots of [lng, lat, buildings, mine, markets]. */
	far = $state<FarDot[]>([]);
	/** Zoomed out: every cave in the view, one by one, with the good it digs. */
	farCaves = $state<FarCave[]>([]);
	/** Pixels at the bottom of the screen covered by UI, so the map centres above them. */
	mapInset = $state(0);
	/** The last satellite Collect, played on the map as beams to each satellite and a pulse over its area. */
	satelliteSweep = $state<{ tree: SatelliteNode; at: number } | null>(null);
	/** Centre of the map view (new players start here). */
	center = $state<{ lat: number; lng: number } | null>(null);
	/** Set to move the map somewhere (the city picker on the create-player screen). */
	lookAt = $state<{ lat: number; lng: number; zoom: number } | null>(null);
	/** A Bazaar order you tapped: its truck (or plane) is drawn on the map and the camera follows it. */
	watching = $state<MarketOrder | null>(null);
	/** The main menu is up: shown on every launch until the player taps Play. */
	menu = $state(true);
	/** While the menu is up, the camera idles over this city, turning slowly. */
	showcase = $state<{ lat: number; lng: number; bearing: number } | null>(null);
	/** Ticks every second while travelling, so the character moves along. */
	now = $state(Date.now());
	travel = $derived.by(() => {
		const t = this.me?.travel;
		if (!t) return null;
		/** The road a taxi drives, if the server routed it. */
		const path = t.route ? decodePath(t.route) : null;
		return {
			from: t.from,
			to: t.to,
			mode: t.mode,
			flight: t.mode === 'plane',
			path,
			stops: path ? pathStops(path) : undefined,
			departsAt: new Date(t.departsAt).getTime(),
			arrivesAt: new Date(t.arrivesAt).getTime()
		};
	});
	/** A taxi you ordered, driving to you (`here` true for the moment it pulls up and you get in). */
	taxi = $derived.by(() => {
		const t = this.me?.taxi;
		if (!t) return null;
		const path = t.route ? decodePath(t.route) : null;
		const arrivesAt = new Date(t.arrivesAt).getTime();
		return {
			...t,
			path,
			stops: path ? pathStops(path) : undefined,
			departsAt: new Date(t.departsAt).getTime(),
			arrivesAt,
			waitUntil: new Date(t.waitUntil).getTime(),
			here: this.now >= arrivesAt
		};
	});
	/** Where the player's character is: game state on the server, moved by taxi, plane or (opted in) GPS. */
	position = $derived(
		this.travel
			? travelPosition(this.travel, this.now)
			: this.me
				? { lat: this.me.lat, lng: this.me.lng }
				: null
	);
	/** A label on the map pin (the taxi screen puts the ride time there). */
	pinLabel = $state<string | null>(null);
	/** The road of the taxi you're about to order (encoded, from its quote), drawn before you go. */
	previewRoute = $state<string | null>(null);
	/**
	 * While the Send sheet is open: the buildings it can pick, drawn and tappable on the map,
	 * and the spots the camera should keep in view.
	 */
	sendPick = $state<SendPick | null>(null);
	panel = $state<Panel | null>(null);
	/** The camera is away from your character, so the locate button is worth showing. */
	offMe = $state(false);
	history: Panel[] = [];
	toasts = $state<Toast[]>([]);
	/** Bumped whenever something on the map changed, so open sheets can reload. */
	version = $state(0);
	connected = $state(false);
	/** Open city orders (shown on the map and in the Orders sheet). */
	contracts = $state<Contract[]>([]);
	/** Where the game can be played right now (a PostHog flag on the server); empty means everywhere. */
	areas = $state<PlayArea[]>([]);
	/** The play area has been fetched (before that, `areas` is empty, which would read as the whole world). */
	areasLoaded = $state(false);

	private bounds: Bounds | null = null;
	private socket: WebSocket | null = null;
	private retry = 0;
	private toastId = 0;

	boosters = $derived(
		new Set((this.me?.boosters ?? []).filter((b) => new Date(b.endsAt).getTime() > Date.now()).map((b) => b.type))
	);

	constructor() {
		// While a trip is on, move the character and pick up the arrival a moment after it lands.
		// The clock ticks every second for every countdown (trips, orders on their way, timers).
		setInterval(() => {
			this.now = Date.now();
			if (this.me?.taxi) {
				// The taxi pulls up and you get in on the server: pick up the ride (or the refund if it gave up).
				if (this.now > new Date(this.me.taxi.arrivesAt).getTime() + 2000 && this.now % 5000 < 1000) this.loadMe().catch(() => {});
			}
			if (!this.travel) return;
			if (this.now > this.travel.arrivesAt + 2000 && this.now % 5000 < 1000) this.loadMe().catch(() => {});
		}, 1000);
	}

	open(p: Panel) {
		if (this.panel) this.history.push(this.panel);
		this.panel = p;
	}
	replace(p: Panel) {
		this.panel = p;
	}
	back() {
		this.panel = this.history.pop() ?? null;
	}
	close() {
		this.history = [];
		this.panel = null;
	}
	/** Closes the sheets and shows where an order is on the map. */
	watchOrder(o: MarketOrder) {
		if (!o.legs.length || !o.legs[0].from) return;
		this.close();
		this.watching = o;
	}

	private toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
	toast(text: string, tone: Toast['tone'] = 'info') {
		const ms = tone === 'error' ? 4500 : 3000;
		const hide = (id: number) => {
			clearTimeout(this.toastTimers.get(id));
			this.toastTimers.set(
				id,
				setTimeout(() => {
					this.toastTimers.delete(id);
					this.toasts = this.toasts.filter((t) => t.id !== id);
				}, ms)
			);
		};
		// The same message again (a burst of failed requests): keep the one on screen up longer instead of stacking.
		const same = this.toasts.find((t) => t.text === text && t.tone === tone);
		if (same) return hide(same.id);
		sfx.playQuiet('notification');
		const id = ++this.toastId;
		this.toasts.push({ id, text, tone });
		hide(id);
		// At most three at once; the oldest goes first.
		while (this.toasts.length > 3) {
			const old = this.toasts.shift()!;
			clearTimeout(this.toastTimers.get(old.id));
			this.toastTimers.delete(old.id);
		}
	}
	/** Shows an API error as a toast. Returns false so callers can `return game.fail(e)`. */
	fail(e: unknown) {
		if (e instanceof ApiError && e.code === 'aborted') return false;
		this.toast(e instanceof ApiError ? errorText(e.code) : String(e), 'error');
		return false;
	}

	/** Runs a game action: toast on error, refresh the player after. Returns null on failure. */
	async act<T>(p: Promise<T>, ok?: string, sound?: Sound): Promise<T | null> {
		try {
			const r = await p;
			if (sound) sfx.play(sound);
			if (ok) this.toast(ok, 'good');
			this.loadMe().catch(() => {});
			this.version++;
			return r;
		} catch (e) {
			this.fail(e);
			return null;
		}
	}

	/** Stop walking where you are now. */
	stopWalk() {
		return this.act(post('/api/travel/stop', {}), 'Stopped');
	}
	cancelTaxi() {
		return this.act(post('/api/travel/cancel', {}), 'Taxi cancelled, money back');
	}

	/** Say something over your character: a quick line or your own words. */
	async say(what: { quick: QuickLine } | { text: string }) {
		try {
			const line = await post<Said>('/api/say', what);
			this.heard(line);
			return true;
		} catch (e) {
			return this.fail(e);
		}
	}
	/** Show a line over the player who said it (one bubble each; the newest wins). */
	private heard(line: Said) {
		if (this.blocked.includes(line.id)) return;
		const now = Date.now();
		const old = this.said.find((s) => s.id === line.id);
		if (old && old.at === line.at) return;
		this.said = [...this.said.filter((s) => s.id !== line.id && now - s.at < BUBBLE_MS), line];
		setTimeout(() => (this.said = this.said.filter((s) => Date.now() - s.at < BUBBLE_MS)), BUBBLE_MS + 50);
	}
	async loadUnread() {
		this.unread = (await get<{ unread: number }>('/api/letters')).unread;
	}
	async loadSupportUnread() {
		this.supportUnread = (await get<{ unread: number }>('/api/support/unread')).unread;
	}
	/** A letter took off (mine or to me): fly it, and when one to me lands, show it. */
	private letterSent(l: Letter) {
		if (this.blocked.includes(l.from.id)) return;
		const mine = l.from.id === this.me?.id;
		this.flying = [...this.flying.filter((f) => f.id !== l.id), l];
		const left = Math.max(0, l.arrivesAt - Date.now());
		if (mine) this.lastLetter = l;
		setTimeout(() => {
			this.flying = this.flying.filter((f) => f.id !== l.id);
			if (mine) return;
			this.lastLetter = l;
			sfx.playQuiet('notification');
			// Reading their letters right now: it's read on arrival.
			const open = this.panel?.kind === 'letters' && this.panel.id === l.from.id;
			if (open) return;
			this.unread++;
			this.landed = l;
			setTimeout(() => this.landed?.id === l.id && (this.landed = null), 7000);
		}, left);
	}

	async loadBlocks() {
		this.blocked = (await get<{ ids: string[] }>('/api/blocks')).ids;
	}
	async setBlocked(id: string, on: boolean) {
		const r = await this.act(post(`/api/players/${id}/block`, { on }), on ? '🚫 Blocked. You won\'t see what they say.' : 'Unblocked');
		if (!r) return false;
		this.blocked = on ? [...this.blocked.filter((b) => b !== id), id] : this.blocked.filter((b) => b !== id);
		if (on) this.said = this.said.filter((s) => s.id !== id);
		return true;
	}

	async loadAreas() {
		this.areas = (await get<{ areas: PlayArea[] }>('/api/play-area')).areas;
		this.areasLoaded = true;
	}
	/** Inside the play area (always true when the whole world is open). */
	playable(at: { lat: number; lng: number }) {
		return inPlayArea(this.areas, at);
	}

	/** Raids coming at me, for the alarm pill (PvP players only). */
	async loadAlarms() {
		if (!this.me?.pvp) return;
		const a = await get<Army>('/api/army');
		this.alarms = a.incoming.map((r) => ({ ...r, targetId: r.targetId ?? 0, arrivesAt: new Date(r.arrivesAt).getTime() }));
	}

	async loadMe() {
		try {
			this.me = await get<Me | null>('/api/me');
			this.loadAlarms().catch(() => {});
			if (this.me) setPlayer({ nickname: this.me.nickname, avatar: this.me.avatar, level: this.me.level });
			this.banned = false;
		} catch (e) {
			if (e instanceof ApiError && e.code === 'banned') this.banned = true;
			else throw e;
		}
	}

	private mapLoad: AbortController | null = null;
	async loadMap(b: Bounds = this.bounds!) {
		if (!b) return;
		this.bounds = b;
		this.sendView();
		// Only the latest view matters: drop a load that's still on its way.
		this.mapLoad?.abort();
		this.moversLoad?.abort();
		const ctl = (this.mapLoad = new AbortController());
		try {
			const q = new URLSearchParams(Object.entries(b).map(([k, v]) => [k, v.toFixed(5)]));
			const data = await get<{ buildings: Building[]; trucks: Truck[]; players: OnlinePlayer[]; ruins?: Ruin[]; crews?: Crew[]; posts?: UnitPost[] }>(`/api/map?${q}`, ctl.signal);
			this.buildings = data.buildings;
			this.ruins = data.ruins ?? [];
			this.trucks = data.trucks;
			this.crews = data.crews ?? [];
			this.posts = data.posts ?? [];
			this.players = data.players;
			this.version++;
		} catch (e) {
			// Zoomed out too far: keep what we have.
			if (!(e instanceof ApiError && (e.code === 'viewTooLarge' || e.code === 'aborted'))) throw e;
		}
	}

	/**
	 * Zoomed out too far for `loadMap`: still every player and truck on the move, so they
	 * show at any zoom. Live updates come from the whole world then (see sendView).
	 */
	private moversLoad: AbortController | null = null;
	async loadMovers(b: Bounds) {
		this.bounds = b;
		this.sendView();
		this.mapLoad?.abort();
		this.moversLoad?.abort();
		const ctl = (this.moversLoad = new AbortController());
		try {
			const q = new URLSearchParams(Object.entries(b).map(([k, v]) => [k, v.toFixed(4)]));
			const data = await get<{ trucks: Truck[]; players: OnlinePlayer[] }>(`/api/map/movers?${q}`, ctl.signal);
			this.trucks = data.trucks;
			this.players = data.players;
		} catch (e) {
			if (!(e instanceof ApiError && e.code === 'aborted')) throw e;
		}
	}

	private farLoad: AbortController | null = null;
	async loadFar(b: Bounds, zoom: number) {
		this.farLoad?.abort();
		const ctl = (this.farLoad = new AbortController());
		try {
			const q = new URLSearchParams([...Object.entries(b).map(([k, v]) => [k, v.toFixed(4)]), ['zoom', zoom.toFixed(1)]]);
			const data = await get<{ dots: FarDot[]; caves?: FarCave[] }>(`/api/map/far?${q}`, ctl.signal);
			this.far = data.dots;
			this.farCaves = data.caves ?? [];
		} catch (e) {
			if (!(e instanceof ApiError && e.code === 'aborted')) throw e;
		}
	}

	async loadContracts() {
		const d = await get<{ open: Contract[] }>('/api/contracts');
		this.contracts = d.open;
		// Drop each order from the map when it closes.
		clearTimeout(this.contractTimer);
		const next = Math.min(...d.open.map((c) => new Date(c.endsAt).getTime()));
		if (Number.isFinite(next)) this.contractTimer = setTimeout(() => this.loadContracts().catch(() => {}), Math.max(1000, next - Date.now() + 500));
	}
	private contractTimer: ReturnType<typeof setTimeout> | undefined;
	private contractsSoon = debounce(() => this.loadContracts().catch(() => {}), 300);

	private reloadSoon = debounce(() => this.loadMap().catch(() => {}), 400);

	// ---- Live updates ------------------------------------------------------------

	/** In the background (tab hidden, Telegram Mini App minimized): the server sends Telegram messages then. */
	private away = false;
	private watchingAway = false;
	setAway(away: boolean) {
		this.away = away;
		if (this.socket?.readyState === WebSocket.OPEN && this.connected) this.socket.send(JSON.stringify({ away }));
	}

	connect() {
		if (!this.watchingAway && typeof document !== 'undefined') {
			this.watchingAway = true;
			document.addEventListener('visibilitychange', () => this.setAway(document.hidden));
			window.addEventListener('package:away', (e) => this.setAway((e as CustomEvent<boolean>).detail));
		}
		if (this.socket) return;
		const ws = new WebSocket(socketUrl());
		this.socket = ws;
		ws.onopen = async () => {
			const { data } = await supabase.auth.getSession();
			ws.send(JSON.stringify({ token: data.session?.access_token }));
		};
		ws.onmessage = (ev) => {
			const { channel, data } = JSON.parse(ev.data);
			this.onEvent(channel, data);
		};
		ws.onclose = () => {
			this.connected = false;
			this.socket = null;
			// Reconnect with backoff, up to 30 s.
			setTimeout(() => this.connect(), Math.min(30_000, 1000 * 2 ** this.retry++));
		};
	}

	private sendView() {
		if (!this.bounds || this.socket?.readyState !== WebSocket.OPEN || !this.connected) return;
		// Too many areas to watch one by one (zoomed far out): hear moves from the whole world.
		const areas = areasForView(this.bounds);
		this.socket.send(JSON.stringify({ view: areas.length ? areas : 'world' }));
	}

	private onEvent(channel: string, data: any) {
		switch (channel) {
			case 'ready':
				this.connected = true;
				this.retry = 0;
				this.sendView();
				if (this.away || document.hidden) this.setAway(true);
				// Catch up on anything missed while disconnected.
				this.loadMe().catch(() => {});
				this.loadBlocks().catch(() => {});
				this.loadUnread().catch(() => {});
				this.loadSupportUnread().catch(() => {});
				this.loadContracts().catch(() => {});
				this.reloadSoon();
				break;
			case 'contractsChanged':
				this.contractsSoon();
				this.version++;
				break;
			case 'contractWon':
				this.contracts = this.contracts.filter((c) => c.id !== data.id);
				if (data.winnerId === this.me?.id) this.toast(`🏁 You won the city order! ${data.count} ${itemByName.get(data.resource)?.emoji ?? ''}`, 'good');
				else this.toast(`🏁 ${data.winner} won the order for ${data.count} ${itemByName.get(data.resource)?.emoji ?? ''}`);
				this.version++;
				break;
			case 'seasonEnded':
				this.toast('🏆 The week is over. See who won in Orders.', 'good');
				this.version++;
				break;
			case 'update':
				this.me = data;
				break;
			case 'levelUp':
				this.toast(`🎉 Level ${data.level + 1}!`, 'good');
				break;
			case 'truckCreated':
				if (!this.trucks.some((t) => t.id === data.id)) this.trucks.push(data);
				break;
			case 'truckArrived':
				this.trucks = this.trucks.filter((t) => t.id !== data.id);
				this.version++;
				break;
			case 'crewChanged': {
				const i = this.crews.findIndex((c) => c.id === data.id);
				if (i >= 0) this.crews[i] = data;
				else this.crews.push(data);
				break;
			}
			case 'unitsHit': {
				// A round of a fight: flash the blows, and update the buildings' units.
				const now = Date.now();
				this.hits = [...this.hits.filter((h) => now - h.at < 2000), ...(data.hits as UnitHit[]).map((h) => ({ ...h, at: now }))];
				for (const p of data.posts as UnitPost[]) {
					const i = this.posts.findIndex((x) => x.buildingId === p.buildingId);
					const empty = !Object.values(p.units).some((n) => (n ?? 0) > 0);
					if (empty) this.posts = this.posts.filter((x) => x.buildingId !== p.buildingId);
					else if (i >= 0) this.posts[i] = p;
					else this.posts.push(p);
				}
				break;
			}
			case 'crewGone':
				this.crews = this.crews.filter((c) => c.id !== data.id);
				this.version++;
				break;
			case 'raidAlarm':
				this.alarms = [...this.alarms.filter((a) => a.crewId !== data.crewId), { ...data, arrivesAt: new Date(data.arrivesAt).getTime() }];
				this.toast(`🚨 ${data.attacker} is sending a crew of ${data.size}. Get your defense ready.`, 'error');
				this.version++;
				break;
			case 'raidDone': {
				this.alarms = this.alarms.filter((a) => a.raidId !== data.raidId);
				const won = data.outcome === 'won';
				const text =
					data.side === 'attacker'
						? won ? '💰 Raid won. Your crew is bringing the loot home.' : data.outcome === 'held' ? '🧱 The wall held.' : data.outcome === 'lost' ? '💀 Your crew was wiped out.' : '🏃 Your crew retreated.'
						: won ? '🚨 You were raided.' : '🛡️ You held off the raid.';
				this.toast(text, (data.side === 'attacker') === won ? 'good' : 'error');
				this.version++;
				break;
			}
			case 'raidCalledOff':
				this.alarms = this.alarms.filter((a) => a.raidId !== data.raidId);
				this.toast('🏳️ The raid was called off.', 'good');
				break;
			case 'unitsReady':
				// Units land one by one; the toast waits for the batch's last.
				if (!data.left) this.toast(`Units ready at your workbench: ${data.count}`, 'good');
				this.version++;
				break;
			case 'buildingsChanged':
			case 'buildingRemoved':
				this.reloadSoon();
				break;
			case 'playerMoved': {
				// Another player started a walk, ride or flight, arrived, or came online.
				if (data.id === this.me?.id) break;
				const i = this.players.findIndex((p) => p.id === data.id);
				if (i >= 0) this.players[i] = data;
				else this.players.push(data);
				break;
			}
			case 'said':
				this.heard(data);
				break;
			case 'letter':
				this.letterSent(data);
				break;
			case 'support': {
				this.lastSupport = data as SupportMessage;
				if (this.panel?.kind === 'support') break;
				this.supportUnread++;
				this.toast('📦 Support answered you. Open Social, then Help.', 'good');
				break;
			}
			case 'letterChanged': {
				const l = data as Letter;
				this.changedLetter = l;
				// Someone answered my offer.
				if (l.from.id === this.me?.id && l.offer?.status === 'accepted') this.toast(`🤝 Deal! ${l.offer.count} ${itemByName.get(l.offer.name)?.emoji ?? l.offer.name} sold`, 'good');
				if (l.from.id === this.me?.id && l.offer?.status === 'declined') this.toast('Your offer was declined');
				break;
			}
			case 'playerLeft':
				this.players = this.players.filter((p) => p.id !== data.id);
				break;
		}
	}

	hasBooster = (type: keyof typeof BOOSTER) => this.boosters.has(BOOSTER[type]);
}

function socketUrl() {
	const configured = import.meta.env.VITE_WS_URL as string | undefined;
	if (configured) return configured;
	// Vercel can't proxy websockets, so the hosted app talks to the Fly server directly.
	const { host, protocol } = location;
	if (host.endsWith('packagegame.com') || host.endsWith('.vercel.app')) return 'wss://packagegame-api.fly.dev/api/ws';
	return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/api/ws`;
}

/** [lng, lat, buildings, mine, markets] */
type FarDot = [number, number, number, number, number];
/** [id, lng, lat, resource, 0 free / 1 mine / 2 someone else's] */
export type FarCave = [number, number, number, string, 0 | 1 | 2];

function debounce(fn: () => void, ms: number) {
	let t: ReturnType<typeof setTimeout> | undefined;
	return () => {
		clearTimeout(t);
		t = setTimeout(fn, ms);
	};
}

export const game = new Game();
