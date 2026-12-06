<script lang="ts" module>
	export type Focus = { lat: number; lng: number; label: string };
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
	import { bearing, config, decodePath, greatCircleLine, greatCirclePoint, pathStops, pointAlong, type Path } from '@package/game';
	// Shared with the game, so the site's map looks exactly like the game's.
	import { midnightStyle } from '../../../web/src/lib/map/midnight.ts';
	import { live, type Building, type FeedItem } from './live.svelte.ts';

	/** The place the camera is showing, for the caption over the map. */
	/** `showcase`: tour only the showcase spots (before release, when the map holds test builds). */
	let { focus = $bindable<Focus | null>(null), showcase = false }: { focus?: Focus | null; showcase?: boolean } = $props();

	maplibregl.setWorkerUrl(workerUrl);

	let el: HTMLDivElement;
	let map: maplibregl.Map;
	let ready = $state(false);

	type Feature = { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };
	const fc = (features: Feature[]) => ({ type: 'FeatureCollection' as const, features }) as unknown as maplibregl.GeoJSONSourceSpecification['data'];
	const pt = (lng: number, lat: number, properties: Record<string, unknown> = {}): Feature => ({
		type: 'Feature',
		properties,
		geometry: { type: 'Point', coordinates: [lng, lat] }
	});
	const empty = fc([]);
	const source = (id: string) => map?.getSource(id) as maplibregl.GeoJSONSource | undefined;

	// ---- Images: building and truck art from the game, emoji for planes ----------

	function buildingIcon(b: Building) {
		switch (b.kind) {
			case 'business':
				return `business${Math.min(100, Math.floor(b.level / 5) * 5)}_stage1_enemy`;
			case 'satellite':
				return `satellite${Math.min(3, Math.max(1, b.level))}_enemy`;
			case 'market':
				return `market_${Math.min(5, Math.max(1, b.level))}`;
			default:
				return `${b.kind}_enemy`;
		}
	}
	const avatarIndex = (a: string) => Math.max(0, (config.avatars as string[]).indexOf(a));

	/** Images load the first time a layer asks for them: `b:<icon>`, `t:<type>`, `a:<avatar index>`. */
	const loading = new Set<string>();
	function loadImage(id: string) {
		if (loading.has(id)) return;
		loading.add(id);
		const [kind, name] = [id.slice(0, 2), id.slice(2)];
		const url = kind === 'b:' ? `/img/buildings/${name}.webp` : kind === 't:' ? `/img/trucks/truck${name}.webp` : kind === 'a:' ? `/img/avatars/${name}.webp` : null;
		if (!url) return;
		map
			.loadImage(url)
			.then((img) => map.hasImage(id) || map.addImage(id, img.data, { pixelRatio: 2 }))
			.catch(() => {});
	}

	function emojiImage(name: string, char: string, px = 72) {
		if (map.hasImage(name)) return;
		const c = document.createElement('canvas');
		c.width = c.height = px;
		const g = c.getContext('2d')!;
		g.font = `${px * 0.78}px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillText(char, px / 2, px / 2 + px * 0.04);
		map.addImage(name, g.getImageData(0, 0, px, px), { pixelRatio: 2 });
	}

	// ---- Static data: buildings, routes, online players ---------------------------

	const roads = new Map<string, { path: Path; stops: number[] }>();
	function road(route: string) {
		let r = roads.get(route);
		if (!r) {
			if (roads.size > 4000) roads.clear();
			const path = decodePath(route);
			r = { path, stops: pathStops(path) };
			roads.set(route, r);
		}
		return r;
	}

	$effect(() => {
		live.rev;
		if (!ready) return;
		untrack(() => {
			source('buildings')?.setData(
				fc([...live.buildings.values()].map((b) => pt(b.lng, b.lat, { icon: `b:${buildingIcon(b)}`, market: b.kind === 'market' })))
			);
			const lines: Feature[] = [];
			for (const t of live.trucks.values())
				lines.push({
					type: 'Feature',
					properties: { kind: 'road' },
					geometry: {
						type: 'LineString',
						coordinates: t.route
							? road(t.route).path
							: [
									[t.from.lng, t.from.lat],
									[t.to.lng, t.to.lat]
								]
					}
				});
			for (const f of live.flights.values())
				lines.push({ type: 'Feature', properties: { kind: 'flight' }, geometry: { type: 'LineString', coordinates: greatCircleLine(f.from, f.to) } });
			source('routes')?.setData(fc(lines));
			source('players')?.setData(fc(live.players.map((p) => pt(p.lng, p.lat, { icon: `a:${avatarIndex(p.avatar)}` }))));
		});
	});

	// ---- Movers: trucks along their roads, planes along the great circle ---------

	function drawMovers(now: number) {
		const trucks: Feature[] = [];
		for (const t of live.trucks.values()) {
			const k = Math.min(1, Math.max(0, (now - t.startedAt) / Math.max(1, t.arrivesAt - t.startedAt)));
			if (t.route) {
				const r = road(t.route);
				const g = pointAlong(r.path, k, r.stops);
				trucks.push(pt(g.lng, g.lat, { icon: `t:${t.type}` }));
			} else trucks.push(pt(t.from.lng + (t.to.lng - t.from.lng) * k, t.from.lat + (t.to.lat - t.from.lat) * k, { icon: `t:${t.type}` }));
		}
		const planes: Feature[] = [];
		for (const f of live.flights.values()) {
			const k = Math.min(1, Math.max(0, (now - f.departsAt) / Math.max(1, f.arrivesAt - f.departsAt)));
			const p = greatCirclePoint(f.from, f.to, k);
			const ahead = greatCirclePoint(f.from, f.to, Math.min(0.999, k + 0.001));
			// The emoji points up and to the right, so turn it back by 45 degrees.
			planes.push(pt(p.lng, p.lat, { rotate: bearing(p, k >= 0.999 ? f.to : ahead) - 45 }));
		}
		source('trucks')?.setData(fc(trucks));
		source('planes')?.setData(fc(planes));
	}

	// ---- A ring that grows where something just happened ---------------------------

	let pulses: { lng: number; lat: number; at: number }[] = [];
	const PULSE_MS = 2400;
	function drawPulses(now: number) {
		pulses = pulses.filter((p) => now - p.at < PULSE_MS);
		source('pulse')?.setData(fc(pulses.filter((p) => now >= p.at).map((p) => pt(p.lng, p.lat, { k: (now - p.at) / PULSE_MS }))));
	}

	// ---- Camera: a slow tour of where players are, cut short by new events --------

	/** Moscow (the first season's play area) while the world is still quiet. */
	const SHOWCASE: Focus[] = [
		{ lat: 55.7525, lng: 37.6231, label: 'Moscow' },
		{ lat: 55.7494, lng: 37.5396, label: 'Moscow City' },
		{ lat: 55.7298, lng: 37.6034, label: 'Gorky Park' },
		{ lat: 55.8263, lng: 37.6377, label: 'VDNKh' },
		{ lat: 55.7601, lng: 37.6187, label: 'Teatralnaya' },
		{ lat: 55.7766, lng: 37.6553, label: 'Three Stations' }
	];

	/** Where players have built the most: the busiest ~10 km squares. */
	function hotSpots(): Focus[] {
		const cells = new Map<string, { lat: number; lng: number; n: number }>();
		for (const b of live.buildings.values()) {
			if (b.kind === 'market') continue;
			const key = `${Math.round(b.lat * 10)}:${Math.round(b.lng * 10)}`;
			const c = cells.get(key) ?? { lat: 0, lng: 0, n: 0 };
			c.lat += b.lat;
			c.lng += b.lng;
			c.n++;
			cells.set(key, c);
		}
		const named = new Map<string, string>();
		for (const f of live.feed) if (f.type === 'built' && f.city) named.set(`${Math.round(f.lat * 10)}:${Math.round(f.lng * 10)}`, f.city);
		return [...cells.entries()]
			.sort((a, b) => b[1].n - a[1].n)
			.slice(0, 8)
			.map(([key, c]) => ({ lat: c.lat / c.n, lng: c.lng / c.n, label: named.get(key) ?? '' }));
	}

	let userBusyUntil = 0;
	let tourIndex = 0;
	let tourTimer: ReturnType<typeof setTimeout> | undefined;
	const STAY_MS = 9000;

	function show(f: Focus, zoom = 15.2) {
		focus = null;
		map.flyTo({
			center: [f.lng, f.lat],
			zoom,
			pitch: 58,
			bearing: Math.round(Math.random() * 120 - 60),
			duration: 5200,
			curve: 1.6,
			essential: true
		});
		// Drift around the spot while we stay there.
		map.once('moveend', () => {
			// Name the place once we're there, not while still flying over somewhere else.
			focus = f;
			if (Date.now() < userBusyUntil) return;
			map.easeTo({ bearing: map.getBearing() + 40, duration: STAY_MS, easing: (t) => t });
		});
	}

	function nextStop() {
		clearTimeout(tourTimer);
		tourTimer = setTimeout(nextStop, STAY_MS + 5200);
		if (Date.now() < userBusyUntil) return;
		const spots = showcase ? [] : hotSpots();
		const list = spots.length >= 3 ? spots : [...spots, ...SHOWCASE];
		show(list[tourIndex++ % list.length]);
	}

	/** A new event: go and look, unless the visitor is moving the map. */
	export function visit(item: FeedItem, force = false) {
		if (!ready || item.type !== 'built' || (showcase && !force)) return;
		if (!force && Date.now() < userBusyUntil) return;
		pulses.push({ lng: item.lng, lat: item.lat, at: Date.now() + 1500 });
		show({ lat: item.lat, lng: item.lng, label: item.city ?? '' }, 16);
		clearTimeout(tourTimer);
		tourTimer = setTimeout(nextStop, STAY_MS + 5200);
	}

	onMount(() => {
		const touch = matchMedia('(pointer: coarse)').matches;
		map = new maplibregl.Map({
			container: el,
			style: midnightStyle,
			center: [37.62, 55.75],
			zoom: touch ? 1.4 : 2.1,
			pitch: 0,
			maxPitch: 70,
			// The page scrolls past the map: no wheel zoom, and on phones one finger scrolls the page.
			scrollZoom: false,
			dragPan: !touch,
			attributionControl: { compact: true }
		});
		map.on('styleimagemissing', (e) => loadImage(e.id));
		for (const ev of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart'] as const)
			map.on(ev, (e) => {
				// Only the visitor's own moves pause the tour, not ours.
				if ((e as { originalEvent?: unknown }).originalEvent) userBusyUntil = Date.now() + 20_000;
			});
		map.on('load', () => {
			emojiImage('plane', '✈️');
			map.addSource('routes', { type: 'geojson', data: empty });
			map.addSource('buildings', { type: 'geojson', data: empty });
			map.addSource('players', { type: 'geojson', data: empty });
			map.addSource('trucks', { type: 'geojson', data: empty });
			map.addSource('planes', { type: 'geojson', data: empty });
			map.addSource('pulse', { type: 'geojson', data: empty });

			map.addLayer({
				id: 'roads',
				type: 'line',
				source: 'routes',
				filter: ['==', ['get', 'kind'], 'road'],
				paint: { 'line-color': '#ffc46b', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 16, 3], 'line-opacity': 0.5 }
			});
			map.addLayer({
				id: 'flights',
				type: 'line',
				source: 'routes',
				filter: ['==', ['get', 'kind'], 'flight'],
				paint: { 'line-color': '#ffffff', 'line-width': 1.4, 'line-dasharray': [2, 2], 'line-opacity': 0.45 }
			});
			// From far out every building is a point of light; up close it's the game's art.
			map.addLayer({
				id: 'glow',
				type: 'circle',
				source: 'buildings',
				maxzoom: 15,
				paint: {
					'circle-color': ['case', ['get', 'market'], '#7cc4ff', '#ffc46b'],
					'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 2.5, 6, 4, 12, 7, 14, 10],
					'circle-blur': 0.7,
					'circle-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.95, 13, 0.8, 14.5, 0]
				}
			});
			map.addLayer({
				id: 'pulse',
				type: 'circle',
				source: 'pulse',
				paint: {
					'circle-color': 'rgba(0,0,0,0)',
					'circle-stroke-color': '#ffc46b',
					'circle-stroke-width': 2,
					'circle-radius': ['*', ['get', 'k'], 90],
					'circle-stroke-opacity': ['-', 1, ['get', 'k']]
				}
			});
			const iconSize: maplibregl.ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 12, 0.35, 16, 0.85, 19, 1.2];
			map.addLayer({
				id: 'buildings',
				type: 'symbol',
				source: 'buildings',
				minzoom: 12.5,
				layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize, 'icon-allow-overlap': true, 'icon-ignore-placement': true }
			});
			map.addLayer({
				id: 'player-dots',
				type: 'circle',
				source: 'players',
				maxzoom: 13,
				paint: { 'circle-color': '#4ade80', 'circle-radius': 4, 'circle-blur': 0.4, 'circle-stroke-color': 'rgba(74,222,128,0.35)', 'circle-stroke-width': 4 }
			});
			map.addLayer({
				id: 'players',
				type: 'symbol',
				source: 'players',
				minzoom: 13,
				layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize, 'icon-allow-overlap': true }
			});
			map.addLayer({
				id: 'truck-dots',
				type: 'circle',
				source: 'trucks',
				maxzoom: 12,
				paint: { 'circle-color': '#ffd9a0', 'circle-radius': 2.5 }
			});
			map.addLayer({
				id: 'trucks',
				type: 'symbol',
				source: 'trucks',
				minzoom: 12,
				layout: {
					'icon-image': ['get', 'icon'],
					'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.3, 16, 0.6, 19, 0.9],
					'icon-allow-overlap': true,
					'icon-ignore-placement': true
				}
			});
			map.addLayer({
				id: 'planes',
				type: 'symbol',
				source: 'planes',
				layout: {
					'icon-image': 'plane',
					'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 8, 0.8],
					'icon-rotate': ['get', 'rotate'],
					'icon-rotation-alignment': 'map',
					'icon-allow-overlap': true
				}
			});
			ready = true;
			// A look at the whole world first, then into the cities.
			tourTimer = setTimeout(nextStop, 3500);
		});

		let frame = 0;
		let last = 0;
		const step = (now: number) => {
			frame = requestAnimationFrame(step);
			if (!ready || now - last < 33) return; // ~30 fps is plenty
			last = now;
			const t = Date.now();
			drawMovers(t);
			drawPulses(t);
		};
		frame = requestAnimationFrame(step);

		const stop = live.start();
		live.onEvent = (item) => visit(item);
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(tourTimer);
			live.onEvent = null;
			stop();
			map.remove();
		};
	});
</script>

<div class="map" bind:this={el}></div>

<style>
	.map {
		position: absolute;
		inset: 0;
		background: #000;
	}
	.map :global(.maplibregl-ctrl-attrib) {
		background: rgba(0, 0, 0, 0.5);
		color: var(--c-text-3);
	}
	.map :global(.maplibregl-ctrl-attrib a) {
		color: var(--c-text-2);
	}
</style>
