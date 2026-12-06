// Shapes the Bun server returns (bigints arrive as numbers, dates as ISO strings).
export type Kind = 'business' | 'factory' | 'storage' | 'satellite' | 'market';
export type Coords = { lat: number; lng: number };
export type Owner = { id: string; nickname: string; avatar: string };
export type Stack = { name: string; count: number };

export type Me = {
	id: string;
	nickname: string;
	avatar: string;
	lat: number;
	lng: number;
	money: number;
	gems: number;
	level: number;
	experience: number;
	tutorial: string | null;
	inventory: { storages: { id: number; slot: number; items: Stack[] }[]; market: Stack[] };
	boosters: { type: string; endsAt: string }[];
	/** A walk, taxi ride or flight in progress. A plane waits at the gate until `departsAt`. */
	travel: {
		from: Coords;
		to: Coords;
		/** Encoded polyline of the road a taxi drives; null means a straight line. */
		route?: string | null;
		departsAt: string;
		arrivesAt: string;
		mode: 'walk' | 'taxi' | 'plane';
	} | null;
	/** A taxi you ordered: it drives from `from` to you (`to`), then waits until `waitUntil` for you to get in. */
	taxi?: {
		class: string;
		cost: number;
		dest: Coords;
		from: Coords;
		to: Coords;
		route?: string | null;
		departsAt: string;
		arrivesAt: string;
		waitUntil: string;
	} | null;
};

export type Building = {
	id: number;
	kind: Kind;
	cell: string;
	lat: number;
	lng: number;
	level: number;
	enabled: boolean;
	resource: string | null;
	upgrade1: string | null;
	upgrade2?: string | null;
	upgrade3?: string | null;
	commission?: number | null;
	tickedAt: string;
	ownerId?: string | null;
	owner?: Owner | null;
};

export type Truck = {
	id: number;
	ownerId: string;
	type: number;
	resource: string;
	count: number;
	from: Coords;
	to: Coords;
	/** Encoded polyline of the road it drives; null means a straight line. */
	route: string | null;
	startedAt: string;
	arrivesAt: string;
};

export type OnlinePlayer = { id: string; avatar: string; lat: number; lng: number };

export type Schedule = {
	id: number;
	fromId: number;
	toId: number;
	type: number;
	resource: string;
	count: number;
	interval: number;
	nextAt: string;
	trucks: Truck[];
};

export type Trade = { id: number; name: string; count: number; price: number; owner: Owner };
export type MyTrade = { id: number; name: string; count: number; price: number; min: number; average: number };
