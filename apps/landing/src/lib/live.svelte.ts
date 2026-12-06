/**
 * The public world, live: a snapshot from /api/public/world, then changes over
 * /api/public/ws. No sign-in. The server keeps players' privacy (see the
 * server's live.ts); this file only draws what it is sent.
 */
type Coords = { lat: number; lng: number };
export type Building = { id: number; kind: string; level: number; lat: number; lng: number };
export type Truck = { id: number; type: number; resource: string; count: number; from: Coords; to: Coords; route: string | null; startedAt: number; arrivesAt: number };
export type Flight = { id: number; avatar: string; from: Coords; to: Coords; departsAt: number; arrivesAt: number };
export type Spot = { avatar: string; lat: number; lng: number };
export type FeedItem =
	| { type: 'built'; at: number; kind: string; level: number; nickname: string; lat: number; lng: number; city: string | null; country: string | null }
	| { type: 'joined'; at: number; nickname: string; city: string | null; country: string | null }
	| { type: 'truck'; at: number; nickname: string; resource: string; count: number; city: string | null; country: string | null }
	| { type: 'flight'; at: number; nickname: string; from: string; to: string };
export type Stats = { players: number; online: number; buildings: number };

type World = {
	at: number;
	stats: Stats & { trucks: number; flights: number };
	telegram: string | null;
	buildings: Building[];
	trucks: Truck[];
	flights: Flight[];
	players: Spot[];
	feed: FeedItem[];
};

function wsUrl() {
	const { host, protocol } = location;
	// Vercel can't proxy websockets, so production talks to the API directly.
	if (host.endsWith('packagegame.com') || host.endsWith('.vercel.app')) return 'wss://packagegame-api.fly.dev/api/public/ws';
	return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/api/public/ws`;
}

class Live {
	/** null until the first snapshot. */
	loaded = $state(false);
	connected = $state(false);
	stats = $state<Stats>({ players: 0, online: 0, buildings: 0 });
	feed = $state<FeedItem[]>([]);
	telegram = $state<string | null>(null);
	/** Bumped on every change to the map data below (kept out of $state: it can be large). */
	rev = $state(0);
	buildings = new Map<number, Building>();
	trucks = new Map<number, Truck>();
	flights = new Map<number, Flight>();
	players: Spot[] = [];
	/** Called with things worth flying the camera to. */
	onEvent: ((item: FeedItem) => void) | null = null;

	movingTrucks = $state(0);
	movingFlights = $state(0);

	private ws: WebSocket | null = null;
	private retry = 0;
	private stopped = false;

	async load() {
		const res = await fetch('/api/public/world');
		if (!res.ok) throw new Error(`world ${res.status}`);
		const w = (await res.json()) as World;
		this.buildings = new Map(w.buildings.map((b) => [b.id, b]));
		this.trucks = new Map(w.trucks.map((t) => [t.id, t]));
		this.flights = new Map(w.flights.map((f) => [f.id, f]));
		this.players = w.players;
		this.stats = w.stats;
		this.feed = w.feed;
		this.telegram = w.telegram;
		this.loaded = true;
		this.touch();
	}

	start() {
		this.stopped = false;
		this.load().catch((e) => console.warn('[live]', e));
		this.connect();
		const tick = setInterval(() => this.prune(), 2000);
		return () => {
			this.stopped = true;
			clearInterval(tick);
			this.ws?.close();
		};
	}

	private connect() {
		const ws = new WebSocket(wsUrl());
		this.ws = ws;
		ws.onopen = () => {
			this.connected = true;
			// Anything missed while we were away comes with a fresh snapshot.
			if (this.retry > 0) this.load().catch(() => {});
			this.retry = 0;
		};
		ws.onmessage = (e) => {
			try {
				const { channel, data } = JSON.parse(e.data);
				this.apply(channel, data);
			} catch {
				/* ignore */
			}
		};
		ws.onclose = () => {
			this.connected = false;
			if (this.stopped) return;
			const wait = Math.min(30_000, 1000 * 2 ** this.retry++);
			setTimeout(() => this.connect(), wait);
		};
	}

	private apply(channel: string, data: any) {
		switch (channel) {
			case 'building':
				this.buildings.set(data.id, data);
				break;
			case 'removed':
				this.buildings.delete(data.id);
				break;
			case 'truck':
				this.trucks.set(data.id, data);
				break;
			case 'arrived':
				this.trucks.delete(data.id);
				break;
			case 'flight':
				this.flights.set(data.id, data);
				break;
			case 'pulse':
				this.players = data.players;
				this.stats = data.stats;
				break;
			case 'feed':
				this.feed = [data, ...this.feed].slice(0, 30);
				if (data.type === 'built' || data.type === 'joined') this.stats = { ...this.stats, ...(data.type === 'built' ? { buildings: this.stats.buildings + 1 } : { players: this.stats.players + 1 }) };
				this.onEvent?.(data);
				break;
			default:
				return;
		}
		this.touch();
	}

	/** Trucks and planes leave the map once they arrive. */
	private prune() {
		const now = Date.now();
		let changed = false;
		for (const [id, t] of this.trucks) if (t.arrivesAt < now) changed = this.trucks.delete(id) || changed;
		for (const [id, f] of this.flights) if (f.arrivesAt < now) changed = this.flights.delete(id) || changed;
		if (changed) this.touch();
	}

	private touch() {
		this.movingTrucks = this.trucks.size;
		this.movingFlights = this.flights.size;
		this.rev++;
	}
}

export const live = new Live();
