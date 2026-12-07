import type { FeedPost, Shop } from './types.ts';

// Stand-in data for loading skeletons: real components render it inside a `.sk` box, so the
// skeleton has the exact size of what will load. Nothing here is ever shown as text.
const good = (id: number) => ({ id, name: 'wheel', count: 10, price: 100, marketId: 0, market: 'Market', city: 'Moscow' });

export const placeholderShop: Shop = {
	id: '',
	nickname: 'Shop',
	avatar: '',
	sales: 10,
	sold: 10,
	rating: 5,
	ratings: 1,
	level: 1,
	createdAt: '2020-01-01T00:00:00Z',
	city: 'Moscow',
	goods: [good(1), good(2), good(3)],
	listed: 3,
	followers: 0,
	following: true
};

export const placeholderPost: FeedPost = {
	id: 0,
	template: 'fresh',
	name: 'wheel',
	price: 100,
	count: 10,
	tradeId: null,
	marketId: null,
	market: 'Market',
	city: 'Moscow',
	createdAt: '2020-01-01T00:00:00Z',
	onSale: true,
	livePrice: 100,
	liveCount: 10,
	slot: 'organic',
	promoted: false,
	author: { id: '', nickname: 'Shop', avatar: '', sales: 10, sold: 10, rating: 5, ratings: 1, following: true }
};

// How many rows a list had last time it loaded, so its skeleton has that many next time.
const seen = new Map<string, number>();
export const lastCount = (key: string, fallback = 3) => Math.min(seen.get(key) ?? fallback, 6);
export const sawCount = (key: string, n: number) => void seen.set(key, n);
