// A fake game server for the browser tests: enough data for every sheet to render fully.
// List sizes match what the loading skeletons draw by default (see lib/placeholders.ts), so a
// sheet that jumps when its data arrives means the skeleton has the wrong shape.
const C = { lat: 55.7558, lng: 37.6173 };
const ME = 'u1';
const owner = { id: ME, nickname: 'Defuser', avatar: '🤔' };
const other = { id: 'u2', nickname: 'Vasya', avatar: '🤓' };
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const bidOf = (id: number, buyer: { id: string; nickname: string; avatar: string }) => ({
	id, name: 'wheel', count: 30, total: 50, price: 250, marketId: 5, market: 'Danilovsky Market', city: 'Moscow', createdAt: iso(-60e3), buyer,
	lot: buyer.id === ME ? null : { tradeId: 41, count: 12, market: 'Danilovsky Market', mode: 'here', seconds: 0 }
});
// Filled from the game rules once the page has loaded them (the test runner can't import them).
export const state = { solo: [] as { sellPrice: number }[] };
export const off = (a: number, b: number) => ({ lat: C.lat + a, lng: C.lng + b });
const B = (id: number, kind: string, d: [number, number], extra: object = {}) => ({
	id, kind, cell: '8b1181b2a8b3fff', ...off(...d), level: 1, enabled: true, resource: null, upgrade1: null, upgrade2: null, upgrade3: null,
	commission: null, tickedAt: iso(-40 * 60e3), ownerId: ME, owner, ...extra
});
const buildings = [
	B(1, 'business', [0.0012, -0.0015], { upgrade1: 'wheel' }),
	B(2, 'upgrader', [-0.001, 0.0016], { resource: 'kick_scooter', upgrade1: 'wheel', upgrade2: 'mail', upgrade3: 'wheat' }),
	B(3, 'storage', [0.0016, 0.0012]),
	B(4, 'satellite', [-0.0016, -0.0012]),
	B(5, 'market', [0.0004, 0.0028], { ownerId: null, owner: null, name: 'Danilovsky Market', cityId: 20 }),
	B(6, 'business', [-0.0024, 0.0004], { ownerId: 'u2', owner: other, level: 3 }),
	B(7, 'cave', [0.0022, 0.0022], { resource: 'wheel', reserve: 18_500 }),
	B(8, 'cave', [-0.0002, -0.0004], { resource: 'mail', reserve: 20_000, ownerId: null, owner: null })
];
const inv = [{ name: 'wheel', count: 120 }, { name: 'kick_scooter', count: 30 }, { name: 'mail', count: 45 }];
export const me = {
	id: ME, nickname: 'Defuser', avatar: '🤔', ...C, money: 4_900_000, gems: 500, level: 4, experience: 140, tutorial: 'done',
	telegram: false, telegramNotify: false,
	inventory: { storages: [{ id: 3, slot: 0, items: inv }], market: [{ id: 41, marketId: 5, market: 'Danilovsky Market', name: 'radio', count: 12, price: 0 }] },
	bids: [bidOf(9, owner)],
	boosters: [], travel: null, taxi: null
};
const stats = { sales: 12, sold: 40, rating: 4.6, ratings: 9 };
const good = (id: number, name: string) => ({ id, name, count: 20, price: 230, marketId: 5, market: 'Danilovsky Market', city: 'Moscow' });
const shop = (id: string, nickname: string) => ({
	id, nickname, avatar: '🤓', ...stats, level: 3, createdAt: iso(-30 * 86400e3), city: 'Moscow',
	goods: [good(1, 'wheel'), good(2, 'drum'), good(3, 'radio')], listed: 3, followers: 3, following: false
});
const post = (id: number) => ({
	id, template: 'fresh', name: 'wheel', price: 230, count: 20, tradeId: 21, marketId: 5, market: 'Danilovsky Market', city: 'Moscow',
	createdAt: iso(-3600e3), onSale: true, livePrice: 230, liveCount: 20, slot: 'organic', promoted: false,
	author: { ...other, ...stats, following: false }
});
// Long Russian market names, as in Moscow: rows must grow or cut them, never overlap.
const LONG = 'Рыбный торговый комплекс "Пятницкий"';
const contract = (id: number) => ({
	id, marketId: 5, market: id === 2 ? LONG : 'Danilovsky Market', ...off(0.0004, 0.0028), resource: 'wheel', count: 50, reward: 12000, points: 10, exp: 10,
	postedAt: iso(-60e3), endsAt: iso(30 * 60e3), racers: 1, myEta: null
});
const market = { id: 5, name: 'Danilovsky Market', lat: 0, lng: 0, cityId: 20, city: 'Moscow' };

/** The response body for a GET or POST to the game API. */
export function api(url: string): unknown {
	const u = new URL(url);
	const p = u.pathname;
	let m: RegExpMatchArray | null;
	if (p === '/api/me') return me;
	if (p.startsWith('/api/map')) return { buildings, trucks: [], players: [], ruins: [], dots: [] };
	if (p === '/api/buildings') return buildings.filter((b) => b.ownerId === ME);
	if (p === '/api/blocks') return { ids: [] };
	if (p === '/api/play-area') return { areas: [] };
	const idea = (i: number) => ({
		id: i, title: ['Trucks that carry two goods at once', 'Night mode for the map', 'Zeppelins between cities'][i % 3], body: 'Like a mixed load.',
		status: i === 3 ? 'planned' : 'open', reply: null, votes: 40 - i, comments: i, voted: i === 1, mine: false, author: other, createdAt: Date.now() - i * 3600e3
	});
	if (p === '/api/ideas') return [1, 2, 3, 4].map(idea);
	if ((m = p.match(/^\/api\/ideas\/(\d+)$/)))
		return { idea: idea(+m[1]), comments: [1, 2].map((i) => ({ id: i, text: 'Yes please', team: i === 2, author: i === 2 ? null : other, mine: false, createdAt: Date.now() - 60e3 })) };
	if (p === '/api/support') return { messages: [1, 2, 3].map((i) => ({ id: i, text: i % 2 ? 'My truck is stuck' : 'Thanks, we are looking into it', team: i % 2 === 0, createdAt: Date.now() - i * 60e3 })) };
	if (p === '/api/support/unread') return { unread: 0 };
	if (p === '/api/letters')
		return {
			threads: [1, 2, 3].map((i) => ({
				player: { ...other, id: 'u' + (i + 1) }, online: i === 1, unread: i === 1 ? 2 : 0,
				last: { text: 'Hey, want some wheels?', mine: false, sentAt: Date.now() - 60e3 }
			})),
			unread: 2
		};
	if ((m = p.match(/^\/api\/letters\/(\w+)$/)))
		return {
			player: other,
			letters: [1, 2, 3].map((i) => ({
				id: i, from: i === 2 ? owner : other, toId: i === 2 ? 'u2' : ME, text: ['Hi there', 'Hello, want some wheels?', 'Sure, how many?'][i - 1],
				fromAt: C, toAt: C, sentAt: Date.now() - 3600e3, arrivesAt: Date.now() - 3500e3, read: true, offer: null
			}))
		};
	if ((m = p.match(/^\/api\/business\/(\d+)\/collect$/))) return { money: 100 };
	if ((m = p.match(/^\/api\/business\/(\d+)$/))) {
		const b = buildings.find((x) => x.id === +m![1])!;
		return { business: b, owner: b.owner };
	}
	if ((m = p.match(/^\/api\/(cave|upgrader)\/(\d+)$/))) {
		const b = buildings.find((x) => x.id === +m![2])!;
		const inventory = b.kind === 'cave' ? (b.owner ? [{ name: 'wheel', count: 92 }] : []) : [{ name: 'wheel', count: 92 }, { name: 'kick_scooter', count: 30 }];
		return { ...b, owner: b.owner, inventory, serverNow: Date.now() };
	}
	if ((m = p.match(/^\/api\/storage\/(\d+)$/))) return { ...buildings.find((x) => x.id === +m![1]), inventory: inv };
	if ((m = p.match(/^\/api\/market\/(\d+)$/))) return { ...market, mine: [{ id: 41, name: 'radio', count: 12, price: 0 }], listings: 14 };
	if (p === '/api/trucks/schedules')
		return { schedules: [], trucks: [{ id: 11, ownerId: ME, type: 1, resource: 'wheel', count: 50, from: C, to: C, route: null, startedAt: iso(-60e3), arrivesAt: iso(5 * 60e3) }] };
	if (p === '/api/trucks/targets')
		return {
			starts: buildings.filter((b) => ['cave', 'upgrader', 'storage'].includes(b.kind) && b.ownerId === ME),
			destinations: buildings.filter((b) => ['storage', 'upgrader', 'market'].includes(b.kind) && (b.ownerId === ME || b.kind === 'market'))
		};
	if (p === '/api/bazaar/feed') return { city: 'Moscow', items: [post(1), post(2), post(3)] };
	if (p === '/api/bazaar/posts') return { left: 3, perDay: 3, posts: [] };
	if (p === '/api/bazaar/shops') return { city: 'Moscow', shops: [shop('u3', 'Masha'), shop('u4', 'Petya'), shop('u5', 'Kolya')] };
	if (p === '/api/bazaar/orders')
		return [{
			id: 1, name: 'wheel', count: 20, price: 230, mode: 'truck', legs: [{ kind: 'truck', from: C, to: C, seconds: 600 }], createdAt: iso(-60e3),
			arrivesAt: iso(9 * 60e3), arrived: false, rating: null, from: 'Danilovsky Market', fromCityName: 'Moscow', to: 'Danilovsky Market', seller: other
		}];
	if (p === '/api/bazaar/mine')
		return { ...stats, listings: [{ ...good(41, 'radio'), min: 200, average: 240, max: 300, sellers: 3, rank: 2, bid: 250 }], earnedToday: 1200, soldToday: 4 };
	if (p === '/api/bazaar/home') return [market];
	if ((m = p.match(/^\/api\/bazaar\/shops\/(\w+)$/))) return { ...shop(m[1], 'Vasya'), vsAverage: -5, badges: [], review: null };
	if (p.startsWith('/api/bazaar/items/'))
		return {
			name: 'wheel', to: market, average: 240, min: 230, statePrice: 150,
			offers: [1, 2, 3].map((i) => ({ id: i, count: 20, price: 230, marketId: 5, market: 'Danilovsky Market', city: 'Moscow', mode: 'here', seconds: 0, seller: { ...other, ...stats } })),
			bids: [bidOf(9, owner), bidOf(10, other), bidOf(11, other)]
		};
	if ((m = p.match(/^\/api\/players\/(\w+)$/)))
		return {
			...other, level: 3, since: iso(-30 * 86400e3), online: true, trip: null, city: 'Moscow', at: off(0.001, 0.001), distanceM: 300,
			buildings: 7, trucks: 2, shop: { rating: 4.6, ratings: 9, sales: 12, listed: 3, goods: [] }, followers: 3, following: false,
			dealsTogether: 1, blocked: false
		};
	if (p === '/api/contracts') return { open: [contract(1), contract(2), contract(3)], won: [1, 2, 3, 4].map((i) => ({
				id: i, winnerId: 'u2', nickname: 'Niels', avatar: '🦊', mine: i === 1, resource: 'radio', count: 400,
				market: i % 2 ? LONG : 'Кунцевский рынок', reward: 140000, wonAt: iso(-i * 3600e3)
			})),
			seasonEndsAt: iso(3 * 86400e3) };
	if (p === '/api/season')
		return {
			season: 's1', endsAt: iso(3 * 86400e3), board: u.searchParams.get('board') ?? 'orders',
			rows: [1, 2, 3, 4, 5].map((i) => ({ id: 'u' + (i + 1), nickname: 'Player' + i, avatar: '🤓', level: 3, score: 100 - i, wins: 2, place: i })),
			me: { place: 7, score: 10, wins: 1 }, prizes: [500, 200, 100], last: []
		};
	if (p === '/api/solo') return state.solo.map((c) => ({ ...c, bazaar: c.sellPrice + 10 }));
	return {};
}
