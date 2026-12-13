// Shapes the Bun server returns (bigints arrive as numbers, dates as ISO strings).
export type Kind = 'business' | 'upgrader' | 'cave' | 'storage' | 'satellite' | 'market' | 'gas_station' | 'workbench' | 'wall';
export type Coords = { lat: number; lng: number };
/** The satellites one Collect reached: the tapped one, and the lower-level ones it triggered. */
export type SatelliteNode = { id: number; cell: string; level: number; children?: SatelliteNode[] };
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
	/** Signed in with Telegram: the bot can message them. */
	telegram: boolean;
	/** PvP (crews, raids, walls) is on for this player: the PostHog flag `pvp`. */
	pvp?: boolean;
	/** Game notifications as Telegram bot messages (Telegram players only). */
	telegramNotify: boolean;
	inventory: { storages: { id: number; slot: number; items: Stack[] }[]; market: MarketGoods[] };
	/** Your open buy offers. */
	bids: Bid[];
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
	/** Markets: the real place's name and its city (row in cities.json). */
	name?: string | null;
	cityId?: number | null;
	tickedAt: string;
	/** Caves: units still in the ground. */
	reserve?: number | null;
	/** Walls: hit points left (0 = breached). */
	hp?: number | null;
	/** Storages and businesses: can't be raided until then. */
	shieldUntil?: string | null;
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
	/** Racing for this city order, if any. */
	contractId?: number | null;
	startedAt: string;
	arrivesAt: string;
};

/** A city order: the first truck in with the goods before it closes wins. */
export type Contract = {
	id: number;
	marketId: number;
	market: string | null;
	lat: number;
	lng: number;
	resource: string;
	count: number;
	reward: number;
	points: number;
	exp: number;
	postedAt: string;
	endsAt: string;
	/** Players with a truck on the way. */
	racers: number;
	/** When my first truck for it gets there. */
	myEta: string | null;
};
export type WonContract = Omit<Contract, 'racers' | 'myEta'> & { winnerId: string; wonAt: string; nickname: string; avatar: string; mine: boolean };

export type BoardRow = { id: string; nickname: string; avatar: string; level: number; score: number; wins: number; place: number };
export type Leaderboard = {
	season: string;
	endsAt: string;
	board: 'orders' | 'growth' | 'raids' | 'defense';
	rows: BoardRow[];
	me: { place: number; score: number; wins: number } | null;
	prizes: number[];
	last: { id: string; nickname: string; avatar: string; place: number; score: number; gems: number }[];
};

/** Another player's trip, played back on the map from its route and times (like trucks). */
export type PlayerTrip = { mode: 'walk' | 'taxi' | 'plane'; from: Coords; to: Coords; route: string | null; departsAt: number; arrivesAt: number };
/** Another online player: where they stand, or the trip they're on. */
/** A ruin of 2021 nobody has rebuilt yet: the first business inside its cell gets `salvage`. */
export type Ruin = { id: number; cell: string; lat: number; lng: number; businesses: number; bestLevel: number; salvage: number };

export type OnlinePlayer = { id: string; nickname: string; avatar: string; lat: number; lng: number; trip: PlayerTrip | null };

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

/** Your goods sitting in one market; `price` above 0 means listed for sale. */
export type MarketGoods = { id: number; marketId: number; market: string | null; name: string; count: number; price: number };

export type Market = { id: number; name: string; lat: number; lng: number; cityId: number | null; city: string | null; metres?: number };

export type SellerStats = { sales: number; sold: number; rating: number | null; ratings: number };

export type ShopGood = { id: number; name: string; count: number; price: number; marketId: number; market: string | null; city: string | null };

export type Shop = Owner &
	SellerStats & {
		level: number;
		createdAt: string;
		city: string | null;
		goods: ShopGood[];
		listed: number;
		followers: number;
		following: boolean;
	};

export type ShopProfile = Shop & {
	vsAverage: number;
	badges: ('fairPrices' | 'ownFactory' | 'club1k')[];
	review: { rating: number; name: string; count: number; buyer: Owner; at: string } | null;
};

export type DeliveryMode = 'here' | 'truck' | 'plane';

export type Offer = {
	id: number;
	count: number;
	price: number;
	marketId: number;
	market: string | null;
	city: string | null;
	mode: DeliveryMode;
	seconds: number;
	seller: Owner & SellerStats;
};

/** A buy offer: someone wants a good at their price, delivered to their market. */
export type Bid = {
	id: number;
	name: string;
	/** Still wanted. */
	count: number;
	total: number;
	price: number;
	marketId: number;
	market: string | null;
	city: string | null;
	createdAt: string;
	buyer: Owner;
	/** Your goods that would fill it soonest (null if you have none in a market, or it's yours). */
	lot: { tradeId: number; count: number; market: string | null; mode: DeliveryMode; seconds: number } | null;
};

export type ItemOffers = { name: string; to: Market; offers: Offer[]; bids: Bid[]; average: number; min: number; statePrice: number };

export type DeliveryLeg = { kind: 'truck' | 'plane'; from: Coords; to: Coords; seconds: number; airport?: string; route?: string | null };

export type MarketOrder = {
	id: number;
	name: string;
	count: number;
	price: number;
	mode: DeliveryMode;
	legs: DeliveryLeg[];
	createdAt: string;
	arrivesAt: string;
	arrived: boolean;
	rating: number | null;
	from: string | null;
	fromCityName: string | null;
	to: string | null;
	seller: Owner | null;
};

/** `bid`: the best buy offer from someone else for this good, 0 if none. */
export type Listing = ShopGood & { min: number; average: number; max: number; sellers: number; rank: number; bid: number };
export type MyShop = SellerStats & { listings: Listing[]; earnedToday: number; soldToday: number };

export type PostTemplate = 'fresh' | 'deal' | 'bulk' | 'local';
export type PromoAudience = 'city' | 'country' | 'followers';
export type FeedPost = {
	id: number;
	template: PostTemplate;
	name: string;
	price: number;
	count: number;
	tradeId: number | null;
	marketId: number | null;
	market: string | null;
	city: string | null;
	createdAt: string;
	onSale: boolean;
	livePrice: number | null;
	liveCount: number;
	slot: 'promoted' | 'newShop' | 'organic';
	promoted: boolean;
	author: Owner & SellerStats & { createdAt?: string; following: boolean };
	promoAudience?: PromoAudience | null;
	promoUntil?: string | null;
};
export type MyPosts = { left: number; perDay: number; posts: FeedPost[] };
export type PromoQuote = {
	hours: number;
	city: { cost: number; running: number; name: string | null };
	country: { cost: number; running: number; name: string | null };
	followers: { cost: number; running: number; followers: number };
};

/** Something a player said on the map (a bubble over them). */
export type Said = { id: string; nickname: string; avatar: string; text: string; quick: boolean; lat: number; lng: number; at: number };

/** Another player, as their card shows them. */
export type PlayerCard = {
	id: string;
	nickname: string;
	avatar: string;
	level: number;
	since: string;
	online: boolean;
	trip: { mode: 'walk' | 'taxi' | 'plane'; arrivesAt: number; to: { lat: number; lng: number }; city: string | null } | null;
	city: string | null;
	at: { lat: number; lng: number } | null;
	distanceM: number | null;
	buildings: number;
	trucks: number;
	shop: { rating: number | null; ratings: number; sales: number; listed: number; goods: { id: number; name: string; count: number; price: number; market: string | null; city: string | null }[] };
	followers: number;
	following: boolean;
	dealsTogether: number;
	blocked: boolean;
};

/** A private letter. It flies from `fromAt` to `toAt` and lands at `arrivesAt`. */
export type Letter = {
	id: number;
	from: { id: string; nickname: string; avatar: string };
	toId: string;
	text: string;
	fromAt: { lat: number; lng: number };
	toAt: { lat: number; lng: number };
	sentAt: number;
	arrivesAt: number;
	read: boolean;
	/** A deal: goods from the sender's stock in a market at an agreed price. */
	offer: LetterOffer | null;
};
export type LetterOffer = {
	tradeId: number;
	name: string;
	count: number;
	price: number;
	marketId: number;
	market: string | null;
	status: 'open' | 'accepted' | 'declined' | 'withdrawn';
	orderId?: number;
};
export type LetterThread = {
	player: { id: string; nickname: string; avatar: string };
	online: boolean;
	unread: number;
	last: { text: string; mine: boolean; sentAt: number };
};


// ---- PvP ----------------------------------------------------------------------------

/** Units by type, e.g. { raider: 10, breacher: 4 }. */
export type Units = Partial<Record<'raider' | 'guard' | 'breacher' | 'biker', number>>;

/** Units on the road: an attack crew (gearing up until `startedAt`) or a move to another of your buildings. */
export type Crew = {
	id: number;
	ownerId: string | null;
	nickname?: string | null;
	mission: 'attack' | 'move';
	/** idle: a group standing in the open at `from`. */
	phase: 'outbound' | 'returning' | 'idle';
	targetId: number | null;
	from: Coords;
	to: Coords;
	route: string | null;
	startedAt: string | null;
	arrivesAt: string | null;
	size: number;
	units: Units;
	/** Health left, all units together. */
	hp?: number;
	mine?: boolean;
	loot: boolean;
};

/** Units stationed at a building, standing around it on the map. */
export type UnitPost = { buildingId: number; ownerId: string; lat: number; lng: number; units: Units; /** Health left, all units together. */ hp?: number };
/** One group hitting another in a round of a fight (drawn as a flash between them). */
export type UnitHit = { from: Coords; to: Coords };

export type RaidStatus = 'coming' | 'won' | 'lost' | 'retreat' | 'held' | 'recalled' | 'gone';
export type RaidRow = {
	id: number;
	side: 'attacker' | 'defender';
	attacker: Owner | null;
	defender: Owner | null;
	targetId: number | null;
	targetKind: string;
	status: RaidStatus;
	crew: Units;
	launchedAt: string;
	arrivesAt: string;
	stolen: number;
};

export type Army = {
	pvp: boolean;
	workbenchId: number | null;
	posts: { id: number; kind: Kind; level: number; lat: number; lng: number; units: Units }[];
	crews: Crew[];
	raids: RaidRow[];
	raidsLeft: number;
	protectedUntil: string | null;
	incoming: { raidId: number; crewId: number; targetId: number | null; attacker: string; size: number; arrivesAt: string }[];
};

export type Defense = {
	id: number;
	kind: 'storage' | 'business';
	mine: boolean;
	/** Both you and the owner have PvP on. */
	pvp: boolean;
	enclosed: boolean;
	ring: { id: number; level: number; hp: number; maxHp: number }[];
	weakest: { id: number; hp: number; level: number } | null;
	garrison: Units | null;
	defenders: number;
	here: Units | null;
	shieldUntil: string | null;
	protectedUntil: string | null;
	incoming: { id: number; mine: boolean; departsAt: string; arrivesAt: string }[];
};

export type Workbench = Building & {
	/** False for another player's: then only `owner` and the level come with it. */
	mine: boolean;
	owner?: Owner | null;
	stock: Stack[];
	/** In queue order. The server tick makes units one by one; `nextAt` is the next one, `doneAt` the batch's last. */
	queue: { id: number; type: string; count: number; nextAt: string; doneAt: string }[];
	/** Above 1 while the factory production booster speeds up the queue. */
	craftSpeed: number;
	units: Units;
	upgradeCost: number | null;
};

export type Round = { attack: number; defense: number; attackers: Units; defenders: Units };
export type RaidReplay = {
	id: number;
	attackerId: string;
	defenderId: string;
	attacker: Owner | null;
	defender: Owner | null;
	targetKind: string;
	status: RaidStatus;
	crew: Units;
	launchedAt: string;
	arrivesAt: string;
	result: {
		fight: { outcome: 'won' | 'lost' | 'retreat'; rounds: Round[]; attackers: Units; defenders: Units; attackersLost: Units; defendersLost: Units };
		garrison: Units;
		enclosed: boolean;
		wall: { id: number; before: number; after: number; breached: boolean } | null;
		taken: Stack[];
		home: Stack[];
		cash: { taken: number; home: number };
		stolen: number;
	} | null;
};

/** The ideas board (server: game/feedback.ts). */
export type Idea = {
	id: number;
	title: string;
	body: string;
	status: import('@package/game').IdeaStatus;
	/** The team's latest answer. */
	reply: string | null;
	votes: number;
	comments: number;
	voted: boolean;
	mine: boolean;
	author: { id: string; nickname: string; avatar: string };
	createdAt: number;
};
export type IdeaComment = { id: number; text: string; team: boolean; author: { id: string; nickname: string; avatar: string } | null; mine: boolean; createdAt: number };
export type SupportMessage = { id: number; text: string; team: boolean; createdAt: number };
