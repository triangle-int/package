/**
 * English and Russian. Most players speak Russian, so a Russian browser gets
 * Russian; everyone can switch. Text follows the game's rules: only characters
 * you can type on a keyboard, plus emoji.
 */
export type Lang = 'en' | 'ru';

const en = {
	title: 'Package: build a delivery empire on the real map',
	description:
		'A multiplayer tycoon on the real map of Moscow. Open businesses, dig caves for goods, send trucks down real roads and trade with other players. Watch the world live, right now.',
	live: 'Live',
	connecting: 'Connecting',
	h1: 'Build a delivery empire on the real map',
	lead: 'Open businesses on real streets, dig caves for goods, send trucks down real roads and trade with other players. Everything on this map is happening right now.',
	play: 'Play in browser',
	telegram: 'Play in Telegram',
	free: 'Free to play. No download.',
	stats: { players: 'players', online: 'online now', buildings: 'buildings', trucks: 'trucks on the road', flights: 'planes in the air' },
	feedTitle: 'Happening now',
	quiet: 'The world is just waking up. Be the first to build in your city.',
	feed: {
		business: 'New business',
		cave: 'Cave claimed',
		upgrader: 'New upgrader',
		storage: 'New warehouse',
		satellite: 'New satellite',
		market: 'New market',
		joined: 'New player',
		truck: 'Delivery',
		flight: 'Flight'
	},
	now: 'now',
	min: 'm',
	hour: 'h',
	day: 'd',
	featuresTitle: 'One map. Every player. In real time.',
	features: [
		['🏪', 'Businesses that earn while you sleep', 'Put a business on any street of the city. It makes money around the clock; collect it and upgrade it to earn more.'],
		['🏭', 'Factories and real roads', 'Produce resources and send trucks between your buildings. They drive real roads, and everyone sees them move.'],
		['📈', 'Markets run by players', 'Sell what you make to other players or to the state market. Prices come from the people who play.'],
		['✈️', 'Taxi across town, planes from the airport', 'No GPS needed. Ride a taxi anywhere in the city, or head to the airport and fly.'],
		['🛰️', 'Satellites', 'Collect from many businesses at once and reach further across the city.'],
		['🤝', 'A world you share', 'Every building, truck and plane belongs to a real player. Find your neighbours and outgrow them.']
	],
	stepsTitle: 'Start in a minute',
	steps: [
		['1', 'Start in Moscow', 'The first season is in Moscow, so every player is close by. More cities later.'],
		['2', 'Build your first business', 'Tap a spot on the street and it starts earning.'],
		['3', 'Grow', 'Factories, warehouses, trucks, markets and flights to other cities.']
	],
	foundersTitle: 'Founders of 2021',
	foundersLead: 'The first Package ran in 2021. These players built the biggest empires on its map. Played back then? Your city is waiting.',
	foundersStats: (businesses: string, level: number) => `${businesses} businesses, best level ${level}`,
	veteransTitle: (n: string) => `And all ${n} players of 2021`,
	ctaTitle: 'Your city is on the map. Is your name?',
	ideasTitle: 'What players asked for',
	ideasLead: 'Players suggest ideas in the game and vote for them. The most wanted ones get built first.',
	ideasDone: (n: string) => `${n} player ideas already in the game`,
	ideasVote: 'Suggest and vote in the game',
	votes: 'votes',
	news: 'News channel',
	source: 'Open source',
	tour: 'Showing',
	soon: 'Coming Saturday, 12 December',
	units: ['days', 'hours', 'min', 'sec'],
	announceLead:
		'We rebuilt the game from scratch: a new 3D map, a new interface, easy deliveries and a market between players. No GPS needed: get around the city by taxi, right in the game.',
	follow: 'Follow the news',
	watch: 'Watch the trailer',
	announceNote: 'Release on 12 December in Moscow. Free, in your browser and in Telegram.',
	trailerTitle: 'Package is back',
	ctaSoon: 'See you on Saturday'
};

const ru: typeof en = {
	title: 'Package: построй империю доставки на настоящей карте',
	description:
		'Многопользовательский тайкун на настоящей карте Москвы. Открывай бизнесы, добывай товары в пещерах, отправляй грузовики по настоящим дорогам и торгуй с другими игроками. Смотри, что происходит прямо сейчас.',
	live: 'В эфире',
	connecting: 'Подключение',
	h1: 'Построй империю доставки на настоящей карте',
	lead: 'Открывай бизнесы на реальных улицах, добывай товары в пещерах, отправляй грузовики по настоящим дорогам и торгуй с другими игроками. Все, что на этой карте, происходит прямо сейчас.',
	play: 'Играть в браузере',
	telegram: 'Играть в Telegram',
	free: 'Бесплатно. Без скачивания.',
	stats: { players: 'игроков', online: 'сейчас в игре', buildings: 'зданий', trucks: 'грузовиков в пути', flights: 'самолетов в небе' },
	feedTitle: 'Прямо сейчас',
	quiet: 'Мир только просыпается. Построй первый бизнес в своем городе.',
	feed: {
		business: 'Новый бизнес',
		cave: 'Пещера занята',
		upgrader: 'Новый апгрейдер',
		storage: 'Новый склад',
		satellite: 'Новый спутник',
		market: 'Новый рынок',
		joined: 'Новый игрок',
		truck: 'Доставка',
		flight: 'Рейс'
	},
	now: 'сейчас',
	min: ' мин',
	hour: ' ч',
	day: ' д',
	featuresTitle: 'Одна карта. Все игроки. В реальном времени.',
	features: [
		['🏪', 'Бизнес, который зарабатывает, пока ты спишь', 'Поставь бизнес на любой улице города. Он приносит деньги круглые сутки: собирай их и улучшай его, чтобы зарабатывать больше.'],
		['🏭', 'Заводы и настоящие дороги', 'Производи ресурсы и отправляй грузовики между своими зданиями. Они едут по реальным дорогам, и все видят, как они движутся.'],
		['📈', 'Рынки, где цены задают игроки', 'Продавай то, что производишь, другим игрокам или государственному рынку. Цены задают сами игроки.'],
		['✈️', 'Такси по городу, самолеты из аэропорта', 'GPS не нужен. Езжай на такси в любую точку города или отправляйся в аэропорт и лети.'],
		['🛰️', 'Спутники', 'Собирай деньги сразу со многих бизнесов и дотягивайся дальше по городу.'],
		['🤝', 'Общий мир', 'Каждое здание, грузовик и самолет принадлежат живому игроку. Найди соседей и обгони их.']
	],
	stepsTitle: 'Начни за минуту',
	steps: [
		['1', 'Начни в Москве', 'Первый сезон проходит в Москве, так что все игроки рядом. Другие города позже.'],
		['2', 'Построй первый бизнес', 'Нажми на место на улице, и он начнет зарабатывать.'],
		['3', 'Расти', 'Заводы, склады, грузовики, рынки и перелеты в другие города.']
	],
	foundersTitle: 'Основатели 2021',
	foundersLead: 'Первый Package работал в 2021 году. Эти игроки построили на его карте самые большие империи. Играл тогда? Твой город ждет.',
	foundersStats: (businesses: string, level: number) => `${businesses} бизнесов, лучший уровень ${level}`,
	veteransTitle: (n: string) => `И все ${n} игроков 2021 года`,
	ctaTitle: 'Твой город уже на карте. А ты?',
	ideasTitle: 'Чего просят игроки',
	ideasLead: 'Игроки предлагают идеи прямо в игре и голосуют за них. Самые нужные мы делаем первыми.',
	ideasDone: (n: string) => `Идей игроков уже в игре: ${n}`,
	ideasVote: 'Предложить и проголосовать в игре',
	votes: 'голосов',
	news: 'Канал новостей',
	source: 'Открытый код',
	tour: 'Сейчас',
	soon: 'Выходит в субботу, 12 декабря',
	units: ['дней', 'часов', 'мин', 'сек'],
	announceLead:
		'Мы переписали игру с нуля: новая 3D карта, новый интерфейс, удобные доставки и рынок между игроками. И больше никакого GPS: по городу ездишь на такси прямо в игре.',
	follow: 'Следить за новостями',
	watch: 'Смотреть трейлер',
	announceNote: 'Релиз 12 декабря в Москве. Бесплатно, в браузере и в Telegram.',
	trailerTitle: 'Package возвращается',
	ctaSoon: 'До встречи в субботу'
};

export const strings = { en, ru };

class I18n {
	lang = $state<Lang>('en');
	t = $derived(strings[this.lang]);
	/** Russian (and nearby languages) get Russian unless the visitor picked otherwise. */
	detect() {
		const saved = localStorage.getItem('lang');
		const q = new URLSearchParams(location.search).get('lang');
		const pick = q ?? saved;
		if (pick === 'en' || pick === 'ru') this.set(pick, false);
		else if (navigator.languages.some((l) => /^(ru|uk|be|kk|ky|uz|tg|hy|az)\b/i.test(l))) this.set('ru', false);
	}
	set(lang: Lang, remember = true) {
		this.lang = lang;
		document.documentElement.lang = lang;
		if (remember) localStorage.setItem('lang', lang);
	}
}
export const i18n = new I18n();
