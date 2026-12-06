<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import * as maplibregl from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	// Bundle MapLibre's worker so it loads from our own origin.
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
	import { BUILD_RADIUS_M, distance, greatCircleLine, travelHeading, travelPosition } from '@package/game';
	import { game } from '#lib/game.svelte.ts';
	import { midnightStyle } from '#lib/map/midnight.ts';
	import { setPlacesMap } from '#lib/map/places.ts';
	import { clock } from '#lib/format.ts';
	import { avatarImage, buildingIcon, buildingImage, truckImage } from '#lib/images.ts';

	/** Below this zoom the view is too large to load buildings. */
	const MIN_ZOOM = 12.5;
	/** The camera tilt that shows the city as 3D blocks. */
	const PITCH = 52;
	/** The main menu's city tour: closer and more tilted, so the blocks stand up. */
	const SHOWCASE_ZOOM = 15.4;
	const SHOWCASE_PITCH = 62;

	let el: HTMLDivElement;
	let map: maplibregl.Map;
	let ready = $state(false);
	let follow = true;
	// During a flight the camera first shows the whole route; the locate button then follows the plane.
	let chase = false;
	let me: maplibregl.Marker | null = null;
	let pinMarker: maplibregl.Marker | null = null;
	let zoomedOut = false;

	maplibregl.setWorkerUrl(workerUrl);

	type Feature = { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };
	const empty = { type: 'FeatureCollection' as const, features: [] };
	const fc = (features: Feature[]) => ({ type: 'FeatureCollection' as const, features }) as unknown as maplibregl.GeoJSONSourceSpecification['data'];
	const pt = (lng: number, lat: number, properties: Record<string, unknown>): Feature => ({
		type: 'Feature',
		properties,
		geometry: { type: 'Point', coordinates: [lng, lat] }
	});

	// Images are loaded on first use; the symbol layers refer to them by name.
	const loading = new Map<string, Promise<void>>();
	function ensureImage(name: string, url: string) {
		if (map.hasImage(name)) return Promise.resolve();
		let p = loading.get(name);
		if (!p) {
			p = map
				.loadImage(url)
				.then((img) => {
					if (!map.hasImage(name)) map.addImage(name, img.data);
				})
				.catch(() => {});
			loading.set(name, p);
		}
		return p;
	}

	function circle(c: { lat: number; lng: number }, metres: number): Feature {
		const pts: [number, number][] = [];
		const dLat = metres / 111_320;
		const dLng = dLat / Math.cos((c.lat * Math.PI) / 180);
		for (let i = 0; i <= 64; i++) {
			const a = (i / 64) * Math.PI * 2;
			pts.push([c.lng + dLng * Math.cos(a), c.lat + dLat * Math.sin(a)]);
		}
		return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
	}

	const source = (id: string) => map?.getSource(id) as maplibregl.GeoJSONSource | undefined;

	function bounds() {
		const b = map.getBounds();
		return { minLat: b.getSouth(), minLng: b.getWest(), maxLat: b.getNorth(), maxLng: b.getEast() };
	}

	function onMove() {
		const c = map.getCenter();
		game.center = { lat: c.lat, lng: c.lng };
		zoomedOut = map.getZoom() < MIN_ZOOM;
		// The map API needs a player; the menu's city tour runs before sign-in too.
		if (!game.me) return;
		if (!zoomedOut) game.loadMap(bounds()).catch((e) => game.fail(e));
	}

	onMount(() => {
		map = new maplibregl.Map({
			container: el,
			style: midnightStyle,
			center: game.position ? [game.position.lng, game.position.lat] : [37.6176, 55.7558],
			zoom: game.position ? 15 : 11,
			pitch: game.position ? PITCH : 0,
			maxPitch: 65,
			minZoom: 1,
			attributionControl: { compact: true }
		});
		// The map's 'load' waits for every tile, so don't make the centre wait for it.
		const c = map.getCenter();
		game.center = { lat: c.lat, lng: c.lng };
		map.on('dragstart', () => (follow = false));
		map.on('load', () => {
			map.addSource('radius', { type: 'geojson', data: empty });
			map.addSource('routes', { type: 'geojson', data: empty });
			map.addSource('buildings', { type: 'geojson', data: empty });
			map.addSource('trucks', { type: 'geojson', data: empty });
			map.addSource('players', { type: 'geojson', data: empty });
			map.addLayer({
				id: 'radius',
				type: 'fill',
				source: 'radius',
				paint: { 'fill-color': '#ffc46b', 'fill-opacity': 0.08 }
			});
			map.addLayer({
				id: 'radius-edge',
				type: 'line',
				source: 'radius',
				paint: { 'line-color': '#ffc46b', 'line-width': 1.2, 'line-opacity': 0.5 }
			});
			map.addLayer({
				id: 'routes',
				type: 'line',
				source: 'routes',
				paint: {
					'line-color': ['case', ['get', 'mine'], '#ffc46b', '#ffffff'],
					'line-width': 7,
					'line-blur': 4,
					'line-opacity': ['case', ['get', 'mine'], 0.35, 0.1]
				}
			});
			map.addLayer({
				id: 'routes-core',
				type: 'line',
				source: 'routes',
				paint: {
					'line-color': ['case', ['get', 'mine'], '#ffd9a0', '#ffffff'],
					'line-width': 1.6,
					'line-opacity': ['case', ['get', 'mine'], 0.95, 0.4]
				}
			});
			const iconSize: maplibregl.ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 12, 0.18, 16, 0.42, 19, 0.7];
			map.addLayer({
				id: 'buildings',
				type: 'symbol',
				source: 'buildings',
				layout: {
					'icon-image': ['get', 'icon'],
					'icon-size': iconSize,
					'icon-allow-overlap': true,
					'icon-ignore-placement': true,
					'symbol-sort-key': ['get', 'sort']
				}
			});
			map.addLayer({
				id: 'players',
				type: 'symbol',
				source: 'players',
				layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize, 'icon-allow-overlap': true }
			});
			map.addLayer({
				id: 'trucks',
				type: 'symbol',
				source: 'trucks',
				layout: {
					'icon-image': ['get', 'icon'],
					'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.2, 16, 0.35, 19, 0.5],
					'icon-allow-overlap': true,
					'icon-ignore-placement': true
				}
			});
			ready = true;
			onMove();
		});
		map.on('moveend', onMove);
		map.on('click', (e) => {
			const hit = map.queryRenderedFeatures(e.point, { layers: ['buildings'] })[0];
			if (hit) {
				const { id, kind } = hit.properties as { id: number; kind: never };
				game.open({ kind: 'building', id, type: kind });
				return;
			}
			const at = { lat: e.lngLat.lat, lng: e.lngLat.lng };
			if (!game.position) return;
			game.close();
			// Inside the circle you build; anywhere else, a taxi takes you there.
			if (game.travel || distance(game.position, at) > BUILD_RADIUS_M) game.open({ kind: 'travel', to: at });
			else game.open({ kind: 'build', at });
		});
		map.on('mouseenter', 'buildings', () => (map.getCanvas().style.cursor = 'pointer'));
		map.on('mouseleave', 'buildings', () => (map.getCanvas().style.cursor = ''));

		// Trucks move along straight lines; redraw their positions a few times a second.
		const timer = setInterval(drawTrucks, 250);
		setPlacesMap(map);
		return () => {
			clearInterval(timer);
			setPlacesMap(null);
			map.remove();
		};
	});

	// ---- Data to map ----------------------------------------------------------------

	// Keep the centre (where a new player starts) in the part of the map that isn't covered.
	$effect(() => {
		const bottom = game.mapInset;
		if (!ready) return;
		map.easeTo({ padding: { top: 0, left: 0, right: 0, bottom }, duration: 200 });
	});

	// Main menu: hold the camera over a city and turn it slowly. When the menu closes,
	// fly down to the character (or out to the world for a new player).
	let showing = false;
	$effect(() => {
		const sc = game.showcase;
		if (!ready) return;
		if (sc) {
			showing = true;
			follow = false;
			map.jumpTo({ center: [sc.lng, sc.lat], zoom: SHOWCASE_ZOOM, pitch: SHOWCASE_PITCH, bearing: sc.bearing });
			if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
				map.easeTo({ bearing: sc.bearing + 30, duration: 30_000, easing: (t) => t });
			return;
		}
		if (!showing) return;
		showing = false;
		follow = true;
		const t = untrack(() => game.travel);
		const g = untrack(() => game.position);
		if (t?.flight) fitRoute(t, 1800);
		else if (g) map.flyTo({ center: [g.lng, g.lat], zoom: 15.5, pitch: PITCH, bearing: 0, duration: 1800 });
		else map.flyTo({ center: [37.6176, 55.7558], zoom: 11, pitch: 0, bearing: 0, duration: 1800 });
	});

	$effect(() => {
		const l = game.lookAt;
		if (!ready || !l) return;
		follow = false;
		map.flyTo({ center: [l.lng, l.lat], zoom: l.zoom, pitch: PITCH, duration: 1200 });
	});

	$effect(() => {
		if (!ready) return;
		const myId = game.me?.id;
		const now = Date.now();
		const list = game.buildings.map((b) => ({
			b,
			icon: 'b:' + buildingIcon({ ...b, mine: b.owner?.id === myId }, now)
		}));
		Promise.all(list.map(({ icon }) => ensureImage(icon, buildingImage(icon.slice(2))))).then(() =>
			source('buildings')?.setData(
				fc(
					list.map(({ b, icon }) =>
						pt(b.lng, b.lat, { id: b.id, kind: b.kind, icon, sort: b.kind === 'market' ? 0 : 1 })
					)
				)
			)
		);
	});

	$effect(() => {
		if (!ready) return;
		const myId = game.me?.id;
		// A taxi you're about to order: draw its route before you go, like a taxi app does.
		const p = game.panel;
		const preview =
			p?.kind === 'travel' && p.to && !game.travel && game.position
				? [{ from: game.position, to: p.to, ownerId: myId, flight: false }]
				: [];
		source('routes')?.setData(
			fc(
				[...game.trucks, ...(game.travel ? [{ ...game.travel, ownerId: myId }] : []), ...preview].map((t) => ({
					type: 'Feature' as const,
					properties: { mine: t.ownerId === myId },
					geometry: {
						type: 'LineString' as const,
						// Flights follow the curve of the earth; trucks and taxis are short enough to draw straight.
						coordinates:
							'flight' in t && t.flight
								? greatCircleLine(t.from, t.to)
								: [
										[t.from.lng, t.from.lat],
										[t.to.lng, t.to.lat]
									]
					}
				}))
			)
		);
		for (const type of new Set(game.trucks.map((t) => t.type))) ensureImage(`t:${type}`, truckImage(type));
		drawTrucks();
	});

	function drawTrucks() {
		if (!ready) return;
		const now = Date.now();
		source('trucks')?.setData(
			fc(
				game.trucks.map((t) => {
					const start = new Date(t.startedAt).getTime();
					const end = new Date(t.arrivesAt).getTime();
					const k = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
					return pt(t.from.lng + (t.to.lng - t.from.lng) * k, t.from.lat + (t.to.lat - t.from.lat) * k, {
						icon: `t:${t.type}`
					});
				})
			)
		);
	}

	$effect(() => {
		if (!ready) return;
		const list = game.players.map((p) => ({ p, icon: `a:${p.avatar}` }));
		Promise.all(list.map(({ p, icon }) => ensureImage(icon, avatarImage(p.avatar)))).then(() =>
			source('players')?.setData(fc(list.map(({ p, icon }) => pt(p.lng, p.lat, { icon }))))
		);
	});

	// My character: avatar marker and build radius. The camera follows until the map is dragged.
	// During a trip a frame loop below moves the marker, so this only handles standing still.
	$effect(() => {
		const g = game.travel ? null : game.position;
		if (!ready || !g) return;
		placeMe(g);
		source('radius')?.setData(fc([circle(g, BUILD_RADIUS_M)]));
		if (follow && !untrack(() => game.showcase)) map.easeTo({ center: [g.lng, g.lat], zoom: Math.max(map.getZoom(), 15.5), pitch: Math.max(map.getPitch(), PITCH) });
	});

	// Ordering a taxi: frame you and the pin above the sheet, like a taxi app shows the whole ride.
	$effect(() => {
		const p = game.panel;
		const from = untrack(() => game.position);
		if (!ready || p?.kind !== 'travel' || !p.to || untrack(() => game.travel) || !from) return;
		const to = p.to;
		const t = setTimeout(() => {
			const sheet = document.querySelector('.sheet')?.getBoundingClientRect().height ?? 360;
			map.fitBounds(
				[
					[Math.min(from.lng, to.lng), Math.min(from.lat, to.lat)],
					[Math.max(from.lng, to.lng), Math.max(from.lat, to.lat)]
				],
				{ padding: { top: 140, bottom: sheet + 70, left: 50, right: 50 }, maxZoom: 16.5, pitch: map.getPitch(), bearing: map.getBearing(), duration: 700 }
			);
		}, 60);
		return () => clearTimeout(t);
	});

	// Show the whole flight. The arc bulges towards the pole, so fit all of it, not just its two ends.
	function fitRoute(t: NonNullable<typeof game.travel>, duration = 1200) {
		chase = false;
		const line = greatCircleLine(t.from, t.to, 32);
		const lngs = line.map((p) => p[0]);
		const lats = line.map((p) => p[1]);
		map.fitBounds(
			[
				[Math.min(...lngs), Math.min(...lats)],
				[Math.max(...lngs), Math.max(...lats)]
			],
			{ padding: 80, pitch: 0, bearing: 0, duration, maxZoom: 9 }
		);
	}

	function placeMe(g: { lat: number; lng: number }) {
		const ll: [number, number] = [g.lng, g.lat];
		if (!me) {
			const div = document.createElement('div');
			div.className = 'me';
			const img = document.createElement('img');
			img.src = game.me ? avatarImage(game.me.avatar) : '';
			div.append(img);
			me = new maplibregl.Marker({ element: div }).setLngLat(ll).addTo(map);
		} else me.setLngLat(ll);
	}

	// A trip: move smoothly every frame. A taxi keeps the camera on you; a flight
	// zooms out once to show the whole route.
	$effect(() => {
		const t = game.travel;
		if (!ready || !t) return;
		source('radius')?.setData(empty);
		const flight = t.flight;
		chase = false;
		if (flight && follow && !untrack(() => game.showcase)) fitRoute(t);
		let frame = 0;
		const step = () => {
			const g = travelPosition(t, Date.now());
			placeMe(g);
			const el = me?.getElement();
			el?.classList.add(flight ? 'flying' : 'riding');
			// The plane emoji is turned 45deg in CSS to point north; turn it to the plane's heading on the map.
			if (flight) el?.style.setProperty('--heading', `${travelHeading(t, Date.now()) - map.getBearing()}deg`);
			if (follow && (!flight || chase) && !map.isMoving()) map.jumpTo({ center: [g.lng, g.lat] });
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => {
			cancelAnimationFrame(frame);
			me?.getElement().classList.remove('flying', 'riding');
		};
	});

	$effect(() => {
		const img = me?.getElement().querySelector('img');
		if (img && game.me) img.src = avatarImage(game.me.avatar);
	});

	$effect(() => {
		if (!ready) return;
		// A pin where you'll build, where a taxi would take you, or where you're headed.
		const p = game.panel;
		const at = p?.kind === 'build' ? p.at : p?.kind === 'travel' && p.to && !game.travel ? p.to : (game.travel?.to ?? null);
		if (!at) {
			pinMarker?.remove();
			pinMarker = null;
			return;
		}
		if (!pinMarker) {
			const div = document.createElement('div');
			div.className = 'pin';
			const label = document.createElement('span');
			label.className = 'pin-label';
			div.append(label);
			pinMarker = new maplibregl.Marker({ element: div, anchor: 'bottom' }).setLngLat([at.lng, at.lat]).addTo(map);
		} else pinMarker.setLngLat([at.lng, at.lat]);
		// The bubble over the pin: ride time while ordering, arrival time on the way.
		const label = game.travel ? `arrive at ${clock(game.travel.arrivesAt)}` : game.pinLabel;
		const el = pinMarker.getElement().querySelector<HTMLElement>('.pin-label')!;
		el.textContent = label ?? '';
		el.hidden = !label;
	});

	export function recenter() {
		follow = true;
		const t = game.travel;
		if (t?.flight) {
			// Where the plane is right now, high enough to see it move along the arc.
			const g = travelPosition(t, Date.now());
			chase = true;
			map.easeTo({ center: [g.lng, g.lat], zoom: 5, pitch: 0, bearing: 0, duration: 800 });
		} else if (t) {
			const g = travelPosition(t, Date.now());
			map.easeTo({ center: [g.lng, g.lat], zoom: 15, pitch: PITCH, duration: 800 });
		} else if (game.position) map.easeTo({ center: [game.position.lng, game.position.lat], zoom: 16, pitch: PITCH });
	}
	export function flyTo(c: { lat: number; lng: number }) {
		follow = false;
		map.easeTo({ center: [c.lng, c.lat], zoom: Math.max(map.getZoom(), 15) });
	}
</script>

<div class="map" bind:this={el}></div>

<style>
	.map {
		position: fixed;
		inset: 0;
		background: #000;
	}
	:global(.me.flying)::after,
	:global(.me.riding)::after {
		position: absolute;
		right: -10px;
		bottom: -6px;
		font-size: 20px;
		filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.6));
	}
	/* The ✈️ emoji points to the upper right on Apple, Google, Samsung and Windows, so turn it 45deg back. */
	:global(.me.flying)::after {
		content: '✈️';
		right: -14px;
		bottom: -10px;
		font-size: 24px;
		line-height: 1;
		transform: rotate(calc(var(--heading, 0deg) - 45deg));
	}
	:global(.me.riding)::after {
		content: '🚕';
	}
	:global(.me) {
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: linear-gradient(180deg, #ffe2b0, #c98a2e);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.7),
			inset 0 -3px 0 rgba(0, 0, 0, 0.25),
			0 0 0 5px rgba(255, 196, 107, 0.18),
			0 0 28px rgba(255, 196, 107, 0.55);
		display: grid;
		place-items: center;
	}
	:global(.me img) {
		width: 30px;
		height: 30px;
	}
	:global(.pin-label) {
		position: absolute;
		left: 50%;
		bottom: calc(100% + 6px);
		transform: translateX(-50%);
		white-space: nowrap;
		padding: 6px 12px;
		border-radius: 14px;
		background: linear-gradient(180deg, rgba(40, 41, 46, 0.96), rgba(10, 10, 12, 0.96));
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.14),
			0 6px 18px rgba(0, 0, 0, 0.6);
		color: #f0f0f0;
		font:
			600 14px/1.1 Inter,
			system-ui,
			sans-serif;
		font-variant-numeric: tabular-nums;
	}
	:global(.pin-label[hidden]) {
		display: none;
	}
	:global(.pin) {
		position: relative;
		width: 36px;
		height: 36px;
		background: url('/img/buildings/pin.webp') center / contain no-repeat;
		filter: drop-shadow(0 0 10px rgba(255, 255, 255, 0.5));
	}
</style>
