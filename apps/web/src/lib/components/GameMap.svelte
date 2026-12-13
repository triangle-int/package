<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { sfx } from '#lib/sfx.ts';
	import * as maplibregl from 'maplibre-gl';
	import { areNeighborCells, cellToBoundary, cellToLatLng, directedEdgeToBoundary, getDirectedEdgeDestination, gridDisk, gridDiskDistances, originToDirectedEdges } from 'h3-js';
	import 'maplibre-gl/dist/maplibre-gl.css';
	// Bundle MapLibre's worker so it loads from our own origin.
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
	import { airportAt, itemByName, businessMaxLevel, BUILD_RADIUS_M, BUBBLE_MS, HEAR_RADIUS_M, config, cellCenter, cellOf, TAXI_CLASSES, decodePath, deliveryPosition, distance, greatCircleLine, pathStops, pointAlong, travelHeading, travelPosition, RAID, UNITS, UNIT_TYPES, type AirportRow, type Path } from '@package/game';
	import { game } from '#lib/game.svelte.ts';
	import type { Building, OnlinePlayer, SatelliteNode } from '#lib/types.ts';
	import { midnightStyle } from '#lib/map/midnight.ts';
	import { setPlacesMap } from '#lib/map/places.ts';
	import { clock, duration, emoji, itemLabel, num } from '#lib/format.ts';
	import { reportError } from '#lib/analytics.ts';
	import { emojiFontStack, withEmojiFont } from '#lib/emoji-font.ts';
	import { avatarImage, buildingIcon, buildingImage, truckImage } from '#lib/images.ts';

	/** Below this zoom the view is too large to load buildings. */
	const MIN_ZOOM = 12.5;
	/** Below this zoom every building shows as a glowing dot instead, however far out you go. */
	const FAR_ZOOM = 13;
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

	/**
	 * Adds a map image painted by `paint`, which draws an emoji. If the emoji font is still loading
	 * (phones without newer emoji), the image is repainted once it arrives.
	 */
	function emojiMapImage(name: string, paint: () => ImageData, pixelRatio = 1) {
		if (map.hasImage(name)) return;
		let first = true;
		withEmojiFont(() => {
			if (first) map.addImage(name, paint(), { pixelRatio });
			else if (map.hasImage(name)) map.updateImage(name, paint());
			first = false;
		});
	}

	const CREW_EMOJI = { gear: '🚨', attack: '⚔️', move: '🚶', home: '🎒' } as const;

	/** An emoji drawn to a map image, so symbol layers can use it. */
	function emojiImage(name: string, char: string, px = 64) {
		emojiMapImage(
			name,
			() => {
				const c = document.createElement('canvas');
				c.width = c.height = px;
				const g = c.getContext('2d')!;
				g.font = `${px * 0.78}px ${emojiFontStack}`;
				g.textAlign = 'center';
				g.textBaseline = 'middle';
				g.fillText(char, px / 2, px / 2 + px * 0.04);
				return g.getImageData(0, 0, px, px);
			},
			2
		);
	}

	/**
	 * Buildings without art drawn like the art: a big emoji standing on a coloured bar,
	 * green when it's yours, red when it's someone else's, no bar when nobody owns it (a free cave).
	 * Matches the 128 px building pictures: emoji in a 64 px box, bar at x 30-97, y 98-103.
	 */
	function buildingEmojiImage(name: string, char: string, side: 'mine' | 'theirs' | 'free', { dim = false, scale = 1 } = {}) {
		emojiMapImage(name, () => {
			const px = 128;
			const c = document.createElement('canvas');
			c.width = c.height = px;
			const g = c.getContext('2d')!;
			// `scale` shrinks the whole picture about its centre (wall segments are smaller); `dim` fades a broken wall.
			g.translate(px / 2, px / 2);
			g.scale(scale, scale);
			g.translate(-px / 2, -px / 2);
			g.globalAlpha = dim ? 0.45 : 1;
			drawBuildingEmoji(g, char, side);
			return g.getImageData(0, 0, px, px);
		});
	}

	/** Draws `buildingEmojiImage`'s 128 px picture onto `g`, `at` px in from the top-left. */
	function drawBuildingEmoji(g: CanvasRenderingContext2D, char: string, side: 'mine' | 'theirs' | 'free', at = 0) {
		g.save();
		g.translate(at, at);
		g.textAlign = 'center';
		g.textBaseline = 'alphabetic';
		// Fit the glyph into the art's 64 px box and stand it on the bar, whatever the font.
		g.font = `64px ${emojiFontStack}`;
		let m = g.measureText(char);
		const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
		const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
		const size = w > 0 && h > 0 ? Math.round((64 * 64) / Math.max(w, h)) : 64;
		g.font = `${size}px ${emojiFontStack}`;
		m = g.measureText(char);
		g.fillText(char, 64 + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, 96 - m.actualBoundingBoxDescent);
		if (side !== 'free') {
			g.fillStyle = side === 'mine' ? 'rgb(151, 214, 70)' : 'rgb(234, 65, 35)';
			g.fillRect(30, 98, 68, 6);
		}
		g.restore();
	}

	/**
	 * A cave: the ⛏️ building with the good it digs in its top-right corner, as one picture, so the
	 * two always show together (also zoomed far out, where symbols that collide are hidden).
	 * 160 px with the 128 px art in the middle, so it sits on its point like the other buildings.
	 */
	function caveImage(name: string, side: 'mine' | 'theirs' | 'free', good: string) {
		emojiMapImage(name, () => {
			const px = 160;
			const c = document.createElement('canvas');
			c.width = c.height = px;
			const g = c.getContext('2d')!;
			drawBuildingEmoji(g, '⛏️', side, 16);
			// The same 52 px badge the businesses wear, 40 px right of and above the art's centre.
			g.font = `${52 * 0.8}px ${emojiFontStack}`;
			g.textAlign = 'center';
			g.textBaseline = 'middle';
			g.fillText(good, px / 2 + 40, px / 2 - 40 + 2);
			return g.getImageData(0, 0, px, px);
		});
	}

	/** A bare emoji, no frame or background: the resource a business needs for its next level. */
	function needImage(name: string, char: string, px = 104) {
		emojiMapImage(
			name,
			() => {
				const c = document.createElement('canvas');
				c.width = c.height = px;
				const g = c.getContext('2d')!;
				g.font = `${px * 0.8}px ${emojiFontStack}`;
				g.textAlign = 'center';
				g.textBaseline = 'middle';
				g.fillText(char, px / 2, px / 2 + px * 0.04);
				return g.getImageData(0, 0, px, px);
			},
			2
		);
	}

	// Airports are where planes leave from and land. Loaded once (230 KB) after the map.
	let airportRows: AirportRow[] = [];
	async function loadAirports() {
		airportRows = (await import('@package/game/airports.json')).default as unknown as AirportRow[];
		emojiImage('airport', '🛫');
		source('airports')?.setData(
			fc(airportRows.map((r) => pt(r[5], r[4], { id: r[0], name: r[1], large: r[6] === 1, sort: r[6] === 1 ? 0 : 1 })))
		);
	}

	function hexagon(cell: string): Feature {
		const ring = cellToBoundary(cell, true);
		return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } };
	}

	const source = (id: string) => map?.getSource(id) as maplibregl.GeoJSONSource | undefined;

	// The faint grid of building cells, drawn around the centre of the view once you're close enough to build.
	const GRID_MIN_ZOOM = 14;
	let gridCell = '';
	function updateGrid() {
		if (!source('grid')) return;
		const zoom = map.getZoom();
		if (zoom < GRID_MIN_ZOOM) {
			if (gridCell) source('grid')?.setData(empty);
			gridCell = '';
			return;
		}
		const c = map.getCenter();
		const centre = cellOf({ lat: c.lat, lng: c.lng });
		// About a screen and a half around the centre; more rings when zoomed out (and pitched views see further).
		const k = Math.min(45, Math.round(22 * 2 ** (15 - zoom)));
		const key = `${centre}:${k}`;
		if (key === gridCell) return;
		gridCell = key;
		const cells = gridDisk(centre, k);
		const inGrid = new Set(cells);
		const lines: [number, number][][] = [];
		for (const cell of cells) {
			for (const e of originToDirectedEdges(cell)) {
				// Each shared edge once, so overlapping lines don't look brighter.
				const other = getDirectedEdgeDestination(e);
				if (inGrid.has(other) && other < cell) continue;
				lines.push(directedEdgeToBoundary(e, true) as [number, number][]);
			}
		}
		source('grid')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } });
	}

	function bounds() {
		const b = map.getBounds();
		return { minLat: b.getSouth(), minLng: b.getWest(), maxLat: b.getNorth(), maxLng: b.getEast() };
	}

	function onMove() {
		const c = map.getCenter();
		game.center = { lat: c.lat, lng: c.lng };
		zoomedOut = map.getZoom() < MIN_ZOOM;
		updateGrid();
		// The map API needs a player; the menu's city tour runs before sign-in too.
		if (!game.me) return;
		if (!zoomedOut) game.loadMap(bounds()).catch((e) => game.fail(e));
		// Players and trucks stay on the map however far out you go.
		else game.loadMovers(bounds()).catch(() => {});
		if (map.getZoom() < FAR_ZOOM) game.loadFar(bounds(), map.getZoom()).catch(() => {});
	}

	onMount(() => {
		map = new maplibregl.Map({
			container: el,
			style: midnightStyle,
			center: game.position ? [game.position.lng, game.position.lat] : [37.6176, 55.7558],
			zoom: game.position ? 15 : 11,
			pitch: game.position ? PITCH : 0,
			maxPitch: 65,
			// No double-tap zoom: taps collect businesses, and a quick second tap shouldn't zoom in.
			doubleClickZoom: false,
			minZoom: 1,
			// The credit is a small OSM link in the HUD instead of the round info button.
			attributionControl: false
		});
		// The map's 'load' waits for every tile, so don't make the centre wait for it.
		const c = map.getCenter();
		game.center = { lat: c.lat, lng: c.lng };
		map.on('dragstart', () => (follow = false));
		map.on('load', () => {
			map.addSource('grid', { type: 'geojson', data: empty });
			map.addLayer({
				id: 'grid',
				type: 'line',
				source: 'grid',
				minzoom: GRID_MIN_ZOOM,
				paint: {
					'line-color': '#ffffff',
					'line-width': 1,
					'line-opacity': ['interpolate', ['linear'], ['zoom'], GRID_MIN_ZOOM, 0, GRID_MIN_ZOOM + 1, 0.13, 18, 0.18]
				}
			});
			// Outside the play area the map is dimmed, with a line along its edge.
			map.addSource('area', { type: 'geojson', data: empty });
			map.addLayer({ id: 'area-mask', type: 'fill', source: 'area', paint: { 'fill-color': '#05060d', 'fill-opacity': 0.55 } });
			map.addLayer({
				id: 'area-edge',
				type: 'line',
				source: 'area',
				paint: { 'line-color': '#ffc46b', 'line-width': 2, 'line-opacity': 0.6, 'line-dasharray': [3, 2] }
			});
			map.addSource('radius', { type: 'geojson', data: empty });
			map.addSource('routes', { type: 'geojson', data: empty });
			map.addSource('buildings', { type: 'geojson', data: empty });
			map.addSource('ruins', { type: 'geojson', data: empty });
			map.addSource('trucks', { type: 'geojson', data: empty });
			map.addSource('crews', { type: 'geojson', data: empty });
			map.addSource('units', { type: 'geojson', data: empty });
			map.addSource('unit-hits', { type: 'geojson', data: empty });
			map.addSource('unit-range', { type: 'geojson', data: empty });
			map.addSource('walls', { type: 'geojson', data: empty });
			map.addSource('players', { type: 'geojson', data: empty });
			map.addSource('airports', { type: 'geojson', data: empty });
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
			// The grid cell under the last tap: where a building would go, or where the taxi stops.
			map.addSource('cell', { type: 'geojson', data: empty });
			map.addLayer({
				id: 'cell',
				type: 'fill',
				source: 'cell',
				paint: { 'fill-color': '#ffc46b', 'fill-opacity': 0.22 }
			});
			map.addLayer({
				id: 'cell-edge',
				type: 'line',
				source: 'cell',
				paint: { 'line-color': '#ffd9a0', 'line-width': 2, 'line-opacity': 0.95 }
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
			// Big airports from far out, the rest once you're looking at a region; names up close.
			map.addLayer({
				id: 'airports',
				type: 'symbol',
				source: 'airports',
				minzoom: 4,
				filter: ['any', ['get', 'large'], ['>=', ['zoom'], 7]],
				layout: {
					'icon-image': 'airport',
					'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 10, 0.9, 16, 1.2],
					'icon-allow-overlap': ['step', ['zoom'], false, 9, true],
					'symbol-sort-key': ['get', 'sort'],
					'text-field': ['step', ['zoom'], '', 9, ['get', 'name']],
					'text-font': ['Noto Sans Regular'],
					'text-size': 11,
					'text-offset': [0, 1.6],
					'text-anchor': 'top',
					'text-optional': true
				},
				paint: { 'text-color': '#ffd9a0', 'text-halo-color': 'rgba(0, 0, 0, 0.8)', 'text-halo-width': 1.2 }
			});
			// A satellite Collect: amber beams out to each satellite it triggers, then a pulse over the cells it reads.
			map.addSource('sweep', { type: 'geojson', data: empty });
			map.addLayer({
				id: 'sweep-hex',
				type: 'fill',
				source: 'sweep',
				filter: ['==', ['geometry-type'], 'Polygon'],
				paint: { 'fill-color': '#ffb800', 'fill-opacity': ['get', 'o'] }
			});
			map.addLayer({
				id: 'sweep-glow',
				type: 'line',
				source: 'sweep',
				filter: ['==', ['geometry-type'], 'LineString'],
				layout: { 'line-cap': 'round' },
				paint: { 'line-color': '#ffb800', 'line-width': 8, 'line-blur': 5, 'line-opacity': 0.45 }
			});
			map.addLayer({
				id: 'sweep-line',
				type: 'line',
				source: 'sweep',
				filter: ['==', ['geometry-type'], 'LineString'],
				layout: { 'line-cap': 'round' },
				paint: { 'line-color': '#ffd9a0', 'line-width': 2.5 }
			});
			// The far view: every building as a dot of light; nearby ones merge into a brighter, bigger dot.
			// It fades into the real icons as you zoom in.
			map.addSource('far', { type: 'geojson', data: empty });
			const n: maplibregl.ExpressionSpecification = ['ln', ['get', 'n']];
			const farColor: maplibregl.ExpressionSpecification = [
				'case',
				['>', ['get', 'mine'], 0],
				'#ffc46b',
				['==', ['get', 'markets'], ['get', 'n']],
				'#7fe0c4',
				'#cfd8ff'
			];
			const farFade = (max: number): maplibregl.ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], MIN_ZOOM - 0.1, max, FAR_ZOOM, 0];
			map.addLayer({
				id: 'far-glow',
				type: 'circle',
				source: 'far',
				maxzoom: FAR_ZOOM,
				paint: {
					'circle-color': farColor,
					'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, ['+', 4, ['*', 2.5, n]], 12, ['+', 9, ['*', 4, n]]],
					'circle-blur': 1,
					'circle-opacity': farFade(0.35)
				}
			}, 'airports');
			map.addLayer({
				id: 'far',
				type: 'circle',
				source: 'far',
				maxzoom: FAR_ZOOM,
				paint: {
					'circle-color': farColor,
					'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, ['+', 1.3, ['*', 0.7, n]], 12, ['+', 2.8, ['*', 1.2, n]]],
					'circle-opacity': farFade(0.95)
				}
			}, 'airports');
			// Caves when zoomed out: each one with its good, so you can find them from anywhere.
			// They hand over to the close-up icons as those fade in. Yours win when they collide.
			map.addSource('far-caves', { type: 'geojson', data: empty });
			map.addLayer({
				id: 'far-caves',
				type: 'symbol',
				source: 'far-caves',
				maxzoom: MIN_ZOOM + 0.2,
				paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], MIN_ZOOM - 0.4, 1, MIN_ZOOM + 0.2, 0] },
				layout: {
					'icon-image': ['get', 'icon'],
					'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.22, 11, 0.25, 12.5, 0.19],
					'icon-allow-overlap': ['step', ['zoom'], false, 11, true],
					'symbol-sort-key': ['get', 'sort']
				}
			});
			// Ruins of 2021, under the buildings and a little faded: places to rebuild.
			map.addLayer({
				id: 'ruins',
				type: 'symbol',
				source: 'ruins',
				minzoom: MIN_ZOOM - 0.4,
				paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], MIN_ZOOM - 0.4, 0, MIN_ZOOM + 0.2, 0.85] },
				layout: {
					'icon-image': 'ruin',
					'icon-size': iconSize,
					'icon-allow-overlap': true,
					'icon-ignore-placement': true
				}
			});
			// Links between touching wall segments of one owner, coloured like the bars under them: green yours, red a rival's.
			map.addLayer({
				id: 'walls',
				type: 'line',
				source: 'walls',
				minzoom: MIN_ZOOM - 0.4,
				layout: { 'line-cap': 'round' },
				paint: {
					'line-color': ['case', ['get', 'mine'], 'rgb(151, 214, 70)', 'rgb(234, 65, 35)'],
					'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 18, 8],
					'line-opacity': ['interpolate', ['linear'], ['zoom'], MIN_ZOOM - 0.4, 0, MIN_ZOOM + 0.2, 0.75]
				}
			});
			map.addLayer({
				id: 'buildings',
				type: 'symbol',
				source: 'buildings',
				minzoom: MIN_ZOOM - 0.4,
				paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], MIN_ZOOM - 0.4, 0, MIN_ZOOM + 0.2, 1] },
				layout: {
					'icon-image': ['get', 'icon'],
					'icon-size': iconSize,
					'icon-allow-overlap': true,
					'icon-ignore-placement': true,
					'symbol-sort-key': ['get', 'sort']
				}
			});
			// Your businesses wear a small badge with the resource their next level needs; caves, the good they dig.
			map.addLayer({
				id: 'business-needs',
				type: 'symbol',
				source: 'buildings',
				minzoom: 14,
				filter: ['has', 'need'],
				paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.5, 1] },
				layout: {
					'icon-image': ['concat', 'need:', ['get', 'need']],
					'icon-size': iconSize,
					// Top-right corner of the 128 px building picture.
					'icon-offset': [40, -40],
					'icon-allow-overlap': true,
					'icon-ignore-placement': true,
					'symbol-sort-key': ['get', 'sort']
				}
			});
			map.addLayer({
				id: 'players',
				type: 'symbol',
				source: 'players',
				layout: {
					'icon-image': ['get', 'icon'],
					'icon-size': iconSize,
					'icon-allow-overlap': true,
					// Names up close, under the avatar.
					'text-field': ['step', ['zoom'], '', 15, ['get', 'name']],
					'text-font': ['Noto Sans Bold'],
					'text-size': 11,
					'text-offset': [0, 1.9],
					'text-anchor': 'top',
					'text-optional': true
				},
				paint: { 'text-color': '#f0f0f0', 'text-halo-color': 'rgba(0, 0, 0, 0.85)', 'text-halo-width': 1.4 }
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
			// PvP crews: an emoji for what they're doing and how many they are.
			for (const [k, c] of Object.entries(CREW_EMOJI)) emojiImage(`crew:${k}`, c);
			map.addLayer({
				id: 'crews',
				type: 'symbol',
				source: 'crews',
				layout: {
					'icon-image': ['concat', 'crew:', ['get', 'state']],
					'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.4, 16, 0.6, 19, 0.8],
					'icon-allow-overlap': true,
					'icon-ignore-placement': true,
					'text-field': ['to-string', ['get', 'size']],
					'text-font': ['Noto Sans Bold'],
					'text-size': 11,
					'text-offset': [0, 1.4],
					'text-allow-overlap': true
				},
				paint: { 'text-color': '#f0f0f0', 'text-halo-color': 'rgba(0, 0, 0, 0.85)', 'text-halo-width': 1.4 }
			});
			// Units: every one a figure on the map, standing at its building or out in the open.
			for (const t of UNIT_TYPES) emojiImage(`u:${t}`, UNITS[t].emoji, 96);
			map.addLayer({ id: 'unit-range-fill', type: 'fill', source: 'unit-range', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.12 } });
			map.addLayer({ id: 'unit-range-line', type: 'line', source: 'unit-range', paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [2, 1.5] } });
			// Blows in a fight: a quick streak from each group to the one it hits.
			map.addLayer({
				id: 'unit-hits',
				type: 'line',
				source: 'unit-hits',
				minzoom: 12,
				layout: { 'line-cap': 'round' },
				paint: { 'line-color': '#ff7a45', 'line-width': 3, 'line-opacity': ['get', 'o'] }
			});
			map.addLayer({
				id: 'units',
				type: 'symbol',
				source: 'units',
				minzoom: 13,
				layout: {
					'icon-image': ['concat', 'u:', ['get', 'type']],
					'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.3, 16, 0.45, 19, 0.65],
					'icon-allow-overlap': true,
					'icon-ignore-placement': true,
					'text-field': ['get', 'more'],
					'text-font': ['Noto Sans Bold'],
					'text-size': 11,
					'text-offset': [0, 1.2],
					'text-allow-overlap': true
				},
				paint: { 'text-color': '#f0f0f0', 'text-halo-color': 'rgba(0, 0, 0, 0.85)', 'text-halo-width': 1.4 }
			});
			// The Send sheet's choices: a ring under every building it can pick, and the chosen
			// start and end in amber with a dashed line between them.
			map.addSource('send', { type: 'geojson', data: empty });
			const option: maplibregl.ExpressionSpecification = ['==', ['get', 'role'], 'option'];
			const isPoint: maplibregl.FilterSpecification = ['==', ['geometry-type'], 'Point'];
			map.addLayer(
				{
					id: 'send-line',
					type: 'line',
					source: 'send',
					filter: ['==', ['geometry-type'], 'LineString'],
					paint: { 'line-color': '#ffc46b', 'line-width': 2, 'line-dasharray': [2, 1.5], 'line-opacity': 0.9 }
				},
				'buildings'
			);
			map.addLayer(
				{
					id: 'send-dots',
					type: 'circle',
					source: 'send',
					filter: isPoint,
					paint: {
						'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, ['case', option, 7, 9], 16, ['case', option, 22, 28]],
						'circle-color': ['case', option, '#ffffff', '#ffc46b'],
						'circle-opacity': ['case', option, 0.12, 0.3],
						'circle-stroke-color': ['case', option, '#f4f4f5', '#ffc46b'],
						'circle-stroke-width': ['case', option, 1.5, 2.5],
						'circle-stroke-opacity': ['case', option, 0.8, 1]
					}
				},
				'buildings'
			);
			const label = (id: string, filter: maplibregl.FilterSpecification, chosen: boolean) =>
				map.addLayer({
					id,
					type: 'symbol',
					source: 'send',
					filter,
					layout: {
						'text-field': ['get', 'label'],
						'text-font': ['Noto Sans Bold'],
						'text-size': chosen ? 13 : 11,
						'text-offset': [0, 1.6],
						'text-anchor': 'top',
						'text-allow-overlap': chosen,
						'text-ignore-placement': chosen
					},
					paint: {
						'text-color': chosen ? '#ffc46b' : '#e4e4e7',
						'text-halo-color': '#000000',
						'text-halo-width': 1.5
					}
				});
			label('send-labels', ['all', isPoint, option], false);
			label('send-labels-chosen', ['all', isPoint, ['!', option]], true);
			ready = true;
			onMove();
			loadAirports().catch(() => {});
		});
		map.on('moveend', onMove);
		map.on('moveend', () => {
			const t = game.travel;
			const g = t ? travelPosition(t, Date.now()) : game.position;
			if (!g) return void (game.offMe = false);
			const me = map.project([g.lng, g.lat]);
			const c = map.project(map.getCenter());
			game.offMe = Math.hypot(me.x - c.x, me.y - c.y) > 120;
		});
		// The marker closest to a tap within TAP_RADIUS px (measured to its point on the map),
		// so a tap just next to a small icon still opens it.
		const TAP_RADIUS = 24;
		const nearestAt = (p: maplibregl.Point, layers: string[], ok?: (f: maplibregl.MapGeoJSONFeature) => boolean) => {
			const found = map.queryRenderedFeatures(
				[
					[p.x - TAP_RADIUS, p.y - TAP_RADIUS],
					[p.x + TAP_RADIUS, p.y + TAP_RADIUS]
				],
				{ layers: layers.filter((l) => map.getLayer(l)) }
			);
			let best: maplibregl.MapGeoJSONFeature | null = null;
			let bestD = Infinity;
			for (const f of found) {
				if (f.geometry.type !== 'Point' || (ok && !ok(f))) continue;
				const at = map.project(f.geometry.coordinates as [number, number]);
				// Symbols sit centred on their point, so the icon's middle is the target.
				const d = Math.hypot(at.x - p.x, at.y - p.y);
				if (d < bestD) [best, bestD] = [f, d];
			}
			return best;
		};
		let lastTap = -Infinity;
		map.on('click', (e) => {
			// Choosing a delivery: taps pick from the highlighted buildings and do nothing else.
			const send = game.sendPick;
			if (send) {
				const pick = nearestAt(e.point, ['send-dots', 'buildings'], (f) => send.points.some((p) => p.id === f.properties?.id));
				if (pick) send.pick(pick.properties.id as number);
				return;
			}
			// Choosing where units walk: one of your buildings they can stand in, or the spot tapped.
			const move = game.movePick;
			if (move) {
				const b = nearestAt(e.point, ['buildings'], (f) => {
					const x = game.buildings.find((y) => y.id === f.properties?.id);
					return !!x && x.ownerId === game.me?.id && ['workbench', 'storage', 'business'].includes(x.kind);
				});
				move.pick(b ? { buildingId: b.properties.id as number } : { lat: e.lngLat.lat, lng: e.lngLat.lng });
				return;
			}
			// Units: their card, with how far they defend.
			const unitHit = nearestAt(e.point, ['units']);
			if (unitHit) {
				const { post, group } = unitHit.properties as { post?: number; group?: number };
				sfx.play('click');
				game.close();
				game.open(post ? { kind: 'units', post } : { kind: 'units', group });
				return;
			}
			// A finger is wide and the icons are small, so take the closest marker around the tap,
			// not only the one right under it.
			const crewHit = map.queryRenderedFeatures(e.point, { layers: ['crews'] })[0];
			if (crewHit?.properties?.mine) {
				game.open({ kind: 'army' });
				return;
			}
			// Zoomed out, a tap on a cave flies down to it.
			const farCave = zoomedOut ? nearestAt(e.point, ['far-caves']) : null;
			if (farCave) {
				const [lng, lat] = (farCave.geometry as unknown as { coordinates: [number, number] }).coordinates;
				follow = false;
				map.flyTo({ center: [lng, lat], zoom: 15.5, pitch: PITCH, duration: 1200 });
				return;
			}
			const near = nearestAt(e.point, ['players', 'buildings', 'airports']);
			if (near?.layer.id === 'players') {
				sfx.play('click');
				game.close();
				game.open({ kind: 'player', id: near.properties.id as string });
				return;
			}
			if (near?.layer.id === 'buildings') {
				const { id, kind } = near.properties as { id: number; kind: never };
				sfx.play(kind === 'business' || kind === 'upgrader' || kind === 'market' ? kind : 'click');
				game.open({ kind: 'building', id, type: kind });
				return;
			}
			const port = near?.layer.id === 'airports' ? near : null;
			if (port && game.position) {
				const p = port.properties as { id: string };
				const [lng, lat] = (port.geometry as unknown as { coordinates: [number, number] }).coordinates;
				const here = !game.travel && airportAt(airportRows, game.position)?.id === p.id;
				game.close();
				game.open({ kind: 'travel', to: { lat, lng }, airport: p.id, tab: here ? 'plane' : 'go' });
				return;
			}
			if (!game.position) return;
			// A tap on a ruin is a tap on the ruin itself, not on the ground next to it: build or travel
			// right on it, so the build sheet shows its salvage (a tap a few px off could land in the next cell).
			const ruin = nearestAt(e.point, ['ruins']);
			const [lng, lat] = ruin ? (ruin.geometry as unknown as { coordinates: [number, number] }).coordinates : [e.lngLat.lng, e.lngLat.lat];
			const at = { lat, lng };
			// Rapid taps: ignore a tap on the cell that's already open, and taps closer than 250 ms apart,
			// so a burst doesn't open (and load) a sheet per click.
			const now = performance.now();
			const open = game.panel;
			const openAt = open?.kind === 'build' ? open.at : open?.kind === 'travel' && !open.airport ? open.to : null;
			if (now - lastTap < 250 || (openAt && cellOf(openAt) === cellOf(at))) return;
			lastTap = now;
			game.close();
			sfx.play('pin');
			// Inside the circle you build; anywhere else, a taxi takes you there.
			// On foot or in a taxi the circle moves with you, so you can build on the way; not from a plane.
			if (game.travel?.flight || distance(game.position, at) > BUILD_RADIUS_M) {
				game.open({ kind: 'travel', to: at });
				// Out of reach the taxi sheet opens, so say what's there.
				if (ruin) game.toast(`🏚️ Ruins of 2021. The first business built here salvages $${num(ruin.properties.salvage as number)}`);
			} else game.open({ kind: 'build', at });
		});
		for (const layer of ['buildings', 'far-caves', 'airports', 'send-dots', 'players', 'ruins']) {
			map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
			map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
		}

		// One frame loop moves everything that moves: trucks, other players, and my own trip.
		let frame = 0;
		const tick = () => {
			const now = Date.now();
			// One broken mover must not stop the others (or the loop).
			for (const f of movers)
				try {
					f(now);
				} catch (e) {
					reportError(e, 'map_frame');
				}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		movers.add(drawTrucks);
		movers.add(drawCrews);
		movers.add(drawUnits);
		movers.add(drawPlayers);
		movers.add(drawBubbles);
		movers.add(drawLetters);
		setPlacesMap(map);
		return () => {
			cancelAnimationFrame(frame);
			movers.clear();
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
		// Caves are a ⛏️ on a bar like the building art: green yours, red someone else's, no bar when free.
		const caveState = (b: Building) => (!b.owner ? 'free' : b.owner.id === myId ? 'mine' : 'theirs');
		const list = game.buildings.map((b) => ({
			b,
			icon:
				b.kind === 'cave'
					? `c:${caveState(b)}:${b.resource}`
					: b.kind === 'wall'
						? `w:${b.owner?.id === myId ? 'mine' : 'theirs'}:${(b.hp ?? 0) > 0 ? 'up' : 'down'}`
						: b.kind === 'workbench'
							? `wb:${b.owner?.id === myId ? 'mine' : 'theirs'}`
							: 'b:' + buildingIcon({ ...b, mine: b.owner?.id === myId }, now)
		}));
		// Touching wall segments of the same owner link up into a line (both standing).
		const walls = game.buildings.filter((b) => b.kind === 'wall' && (b.hp ?? 0) > 0);
		const links: Feature[] = [];
		for (let i = 0; i < walls.length; i++)
			for (let j = i + 1; j < walls.length; j++) {
				const a = walls[i],
					c = walls[j];
				if (a.owner?.id !== c.owner?.id || !areNeighborCells(a.cell, c.cell)) continue;
				links.push({
					type: 'Feature',
					properties: { mine: a.owner?.id === myId },
					geometry: { type: 'LineString', coordinates: [[a.lng, a.lat], [c.lng, c.lat]] }
				});
			}
		source('walls')?.setData(fc(links));
		// What each of your businesses needs right now to reach its next level.
		// (A cave's good is part of its picture, so it shows at every zoom.)
		const needOf = (b: Building) => (b.kind === 'business' && b.owner?.id === myId && b.upgrade1 && b.level < businessMaxLevel ? b.upgrade1 : null);
		for (const b of game.buildings) {
			const n = needOf(b);
			if (n) needImage('need:' + n, emoji(n));
		}
		// Gas stations and caves have no art: they're drawn from emoji.
		const drawn = (b: Building) => b.kind === 'gas_station' || b.kind === 'cave' || b.kind === 'wall' || b.kind === 'workbench';
		for (const { b, icon } of list) {
			if (b.kind === 'wall')
				buildingEmojiImage(icon, '🧱', b.owner?.id === myId ? 'mine' : 'theirs', { dim: (b.hp ?? 0) <= 0, scale: 0.75 });
			if (b.kind === 'workbench') buildingEmojiImage(icon, '🛠️', b.owner?.id === myId ? 'mine' : 'theirs');
			if (b.kind === 'gas_station') buildingEmojiImage(icon, '⛽', b.owner?.id === myId ? 'mine' : 'theirs');
			if (b.kind === 'cave') caveImage(icon, caveState(b), emoji(b.resource ?? ''));
		}
		Promise.all(list.map(({ b, icon }) => (drawn(b) ? null : ensureImage(icon, buildingImage(icon.slice(2)))))).then(() =>
			source('buildings')?.setData(
				fc(
					list.map(({ b, icon }) => {
						const need = needOf(b);
						return pt(b.lng, b.lat, {
							id: b.id,
							kind: b.kind,
							icon,
							sort: b.kind === 'market' ? 0 : 1,
							...(need ? { need } : {})
						});
					})
				)
			)
		);
	});

	// Zoomed out, caves stay as their own icons with their good (there are only a few hundred).
	$effect(() => {
		if (!ready) return;
		const sides = ['free', 'mine', 'theirs'] as const;
		source('far-caves')?.setData(
			fc(
				game.farCaves.map(([id, lng, lat, resource, side]) => {
					const icon = `c:${sides[side]}:${resource}`;
					caveImage(icon, sides[side], emoji(resource));
					return pt(lng, lat, { id, icon, sort: side === 1 ? 0 : 1 });
				})
			)
		);
	});

	$effect(() => {
		if (!ready) return;
		source('far')?.setData(fc(game.far.map(([lng, lat, n, mine, markets]) => pt(lng, lat, { n, mine, markets }))));
	});

	$effect(() => {
		if (!ready) return;
		const list = game.ruins;
		ensureImage('ruin', buildingImage('ruin')).then(() =>
			source('ruins')?.setData(fc(list.map((r) => pt(r.lng, r.lat, { id: r.id, salvage: r.salvage }))))
		);
	});

	// The Send sheet: draw its choices, and keep the chosen ones (or all options) in view above the sheet.
	$effect(() => {
		if (!ready) return;
		const s = game.sendPick;
		const from = s?.points.find((p) => p.role === 'from');
		const to = s?.points.find((p) => p.role === 'to');
		source('send')?.setData(
			fc([
				...(from && to
					? [
							{
								type: 'Feature' as const,
								properties: {},
								geometry: {
									type: 'LineString' as const,
									coordinates: [
										[from.lng, from.lat],
										[to.lng, to.lat]
									]
								}
							}
						]
					: []),
				...(s?.points ?? []).map((p) =>
					pt(p.lng, p.lat, { id: p.id, role: p.role, label: p.role === 'option' ? p.name : `${p.role === 'from' ? 'From' : 'To'}: ${p.name}` })
				)
			])
		);
	});
	let sendView = '';
	$effect(() => {
		if (!ready) return;
		const focus = game.sendPick?.focus ?? [];
		const bottom = game.mapInset;
		const key = JSON.stringify(focus) + bottom;
		if (!focus.length || key === sendView) {
			if (!focus.length) sendView = '';
			return;
		}
		sendView = key;
		follow = false;
		const lngs = focus.map((p) => p.lng);
		const lats = focus.map((p) => p.lat);
		map.fitBounds(
			[
				[Math.min(...lngs), Math.min(...lats)],
				[Math.max(...lngs), Math.max(...lats)]
			],
			{
				padding: { top: 150, bottom: bottom + 60, left: 90, right: 90 },
				absolutePadding: true,
				maxZoom: 15.5,
				pitch: 30,
				bearing: 0,
				duration: 900
			} as maplibregl.FitBoundsOptions
		);
	});

	$effect(() => {
		if (!ready) return;
		const myId = game.me?.id;
		// A taxi you're about to order: draw its route before you go, like a taxi app does.
		const p = game.panel;
		// The taxi you ordered, on its way to you.
		const pickupLine = pickup && !pickupHere ? [{ from: pickup.from, to: pickup.to, ownerId: myId, flight: false, route: pickup.route ?? null }] : [];
		const preview =
			p?.kind === 'travel' && p.to && !game.travel && !game.me?.taxi && game.position
				? [{ from: game.position, to: p.to, ownerId: myId, flight: false, route: game.previewRoute }]
				: [];
		source('routes')?.setData(
			fc(
				[...game.trucks, ...(game.travel ? [{ ...game.travel, ownerId: myId }] : []), ...preview, ...pickupLine].map((t) => ({
					type: 'Feature' as const,
					properties: { mine: t.ownerId === myId },
					geometry: {
						type: 'LineString' as const,
						// Flights follow the curve of the earth; trucks and taxis follow the roads
						// (or a straight line when the server had no road for them).
						coordinates:
							'flight' in t && t.flight
								? greatCircleLine(t.from, t.to)
								: (('path' in t ? t.path : 'route' in t && t.route ? road(t.route).path : null) ?? [
										[t.from.lng, t.from.lat],
										[t.to.lng, t.to.lat]
									])
					}
				}))
			)
		);
		for (const type of new Set(game.trucks.map((t) => t.type))) ensureImage(`t:${type}`, truckImage(type));
	});

	// A Bazaar order you tapped: its truck (or cargo plane) on its legs, with the route dashed,
	// and the camera following it until you drag the map or it arrives.
	$effect(() => {
		const o = game.watching;
		if (!ready || !o) return;
		const start = new Date(o.createdAt).getTime();
		const end = new Date(o.arrivesAt).getTime();
		if (!map.getSource('delivery')) {
			map.addSource('delivery', { type: 'geojson', data: empty });
			map.addLayer({
				id: 'delivery',
				type: 'line',
				source: 'delivery',
				paint: { 'line-color': '#ffc46b', 'line-width': 2.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.9 }
			});
		}
		source('delivery')?.setData(
			fc(
				o.legs.map((l) => ({
					type: 'Feature' as const,
					properties: {},
					geometry: {
						type: 'LineString' as const,
						coordinates:
							l.kind === 'plane'
								? greatCircleLine(l.from, l.to)
								: l.route
									? road(l.route).path
									: [
											[l.from.lng, l.from.lat],
											[l.to.lng, l.to.lat]
										]
					}
				}))
			)
		);
		const div = document.createElement('div');
		div.className = 'watch-truck';
		const icon = document.createElement('span');
		const label = document.createElement('span');
		label.className = 'pin-label';
		div.append(label, icon);
		// On a truck leg with a road, the truck drives along it; else the straight line.
		const where = (now: number) => {
			const at = deliveryPosition(o.legs, start, now)!;
			const r = o.legs[at.leg].route;
			if (at.kind !== 'truck' || !r) return at;
			const rd = road(r);
			return { ...at, ...pointAlong(rd.path, at.k, rd.stops) };
		};
		const first = where(Date.now());
		const marker = new maplibregl.Marker({ element: div }).setLngLat([first.lng, first.lat]).addTo(map);
		const zoomFor = (kind: string) => (kind === 'plane' ? 5 : 15);
		follow = false;
		let chasing = true;
		let leg = first.leg;
		const stopChase = () => (chasing = false);
		map.on('dragstart', stopChase);
		map.flyTo({ center: [first.lng, first.lat], zoom: zoomFor(first.kind), pitch: first.kind === 'plane' ? 0 : PITCH, bearing: 0, duration: 1200 });
		let frame = 0;
		let lastText = '';
		const step = () => {
			const now = Date.now();
			if (now > end + 1500) {
				game.watching = null;
				game.toast(`📦 ${num(o.count)} ${itemLabel(o.name)} arrived`, 'good');
				return;
			}
			const at = where(now);
			marker.setLngLat([at.lng, at.lat]);
			icon.textContent = at.kind === 'plane' ? '✈️' : '🚚';
			const text = at.loading ? 'Loading' : duration(Math.max(0, (end - now) / 1000));
			if (text !== lastText) label.textContent = lastText = text;
			if (at.leg !== leg) {
				leg = at.leg;
				if (chasing) map.easeTo({ center: [at.lng, at.lat], zoom: zoomFor(at.kind), pitch: at.kind === 'plane' ? 0 : PITCH, duration: 900 });
			} else if (chasing && !map.isMoving()) map.jumpTo({ center: [at.lng, at.lat] });
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => {
			cancelAnimationFrame(frame);
			map.off('dragstart', stopChase);
			marker.remove();
			source('delivery')?.setData(empty);
		};
	});

	// The taxi you ordered: a car emoji that drives to you along its road, then waits beside you.
	const PULL_OVER_MS = 1000;
	const pickup = $derived(game.me?.taxi ?? null);
	const pickupHere = $derived(!!game.taxi?.here);
	$effect(() => {
		const t = pickup;
		if (!ready || !t) return;
		const div = document.createElement('div');
		div.className = 'taxi-car';
		div.textContent = TAXI_CLASSES.find((c) => c.id === t.class)?.emoji ?? '🚕';
		// Centred on its road while it drives; in the last second it pulls over to the side of your avatar.
		const marker = new maplibregl.Marker({ element: div }).setLngLat([t.from.lng, t.from.lat]).addTo(map);
		// Show where it's coming from and you, like a taxi app does after you order.
		if (!untrack(() => game.taxi?.here)) {
			const sheet = document.querySelector('.sheet')?.getBoundingClientRect().height ?? 200;
			map.fitBounds(
				[
					[Math.min(t.from.lng, t.to.lng), Math.min(t.from.lat, t.to.lat)],
					[Math.max(t.from.lng, t.to.lng), Math.max(t.from.lat, t.to.lat)]
				],
				{ padding: { top: 170, bottom: sheet + 60, left: 60, right: 60 }, maxZoom: 16.5, pitch: map.getPitch(), bearing: map.getBearing(), duration: 700 }
			);
		}
		let frame = 0;
		const step = () => {
			const g = untrack(() => game.taxi);
			if (g) {
				const now = Date.now();
				const at = travelPosition(g, now);
				marker.setLngLat([at.lng, at.lat]);
				const k = Math.min(1, Math.max(0, (now - g.arrivesAt + PULL_OVER_MS) / PULL_OVER_MS));
				marker.setOffset([24 * k, -4 * k]);
			}
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => {
			cancelAnimationFrame(frame);
			marker.remove();
		};
	});

	// Decoded truck roads, kept while trucks are on the map so frames don't decode again.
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

	// The satellite Collect animation, as in the original game: over SWEEP_MS each beam shoots from a
	// satellite to the one it triggers (first half), then its tail follows it in (second half). As the
	// beams land, the cells around every level 1 satellite light up and fade, ring by ring outwards.
	const SWEEP_MS = 2200;
	const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
	const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
	$effect(() => {
		const sweep = game.satelliteSweep;
		if (!ready || !sweep) return;
		// The animation is decoration: if it fails, report it and carry on rather than take the page down.
		try {
			return playSweep(sweep);
		} catch (e) {
			reportError(e, 'satellite_sweep');
			source('sweep')?.setData(empty);
		}
	});
	function playSweep(sweep: NonNullable<typeof game.satelliteSweep>) {
		const beams: { from: [number, number]; to: [number, number] }[] = [];
		// Cell -> its ring around the nearest level 1 satellite (1 = next to it).
		const rings = new Map<string, number>();
		const at = (cell: string): [number, number] => {
			const [lat, lng] = cellToLatLng(cell);
			return [lng, lat];
		};
		const reach = config.satelliteRadius[0];
		const walk = (n: SatelliteNode) => {
			if (n.level === 1) {
				const disks = gridDiskDistances(n.cell, reach);
				disks.forEach((ring, k) => {
					if (k === 0) return;
					for (const c of ring) if (!((rings.get(c) ?? Infinity) <= k)) rings.set(c, k);
				});
			}
			for (const c of n.children ?? []) {
				beams.push({ from: at(n.cell), to: at(c.cell) });
				walk(c);
			}
		};
		walk(sweep.tree);
		const hexes = [...rings].map(([cell, ring]) => ({ shape: hexagon(cell), ring }));

		// Bring the whole sweep into view if part of it is off screen.
		const lngs = beams.flatMap((b) => [b.from[0], b.to[0]]).concat(at(sweep.tree.cell)[0]);
		const lats = beams.flatMap((b) => [b.from[1], b.to[1]]).concat(at(sweep.tree.cell)[1]);
		for (const h of hexes) {
			const [lng, lat] = (h.shape.geometry.coordinates as [number, number][][])[0][0];
			lngs.push(lng);
			lats.push(lat);
		}
		const box = new maplibregl.LngLatBounds([Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]);
		const view = map.getBounds();
		if (!view.contains(box.getSouthWest()) || !view.contains(box.getNorthEast())) {
			follow = false;
			const inset = untrack(() => game.mapInset);
			map.fitBounds(box, { padding: { top: 60, left: 30, right: 30, bottom: inset + 30 }, maxZoom: 16, duration: 600 });
		}

		const lerp = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
		// A lone level 1 satellite has no beams to wait for, so its pulse starts at once.
		const delay = beams.length ? 0.5 : 0;
		const step = (now: number) => {
			try {
				drawSweep(now);
			} catch (e) {
				reportError(e, 'satellite_sweep');
				source('sweep')?.setData(empty);
				movers.delete(step);
			}
		};
		const drawSweep = (now: number) => {
			const p = (now - sweep.at) / SWEEP_MS;
			if (p >= delay + 0.5) {
				source('sweep')?.setData(empty);
				movers.delete(step);
				return;
			}
			const head = ease(clamp01(p / 0.5));
			const tail = ease(clamp01((p - 0.5) / 0.5));
			const features: Feature[] = [];
			if (head > tail)
				for (const b of beams)
					features.push({
						type: 'Feature',
						properties: {},
						geometry: { type: 'LineString', coordinates: [lerp(b.from, b.to, tail), lerp(b.from, b.to, head)] }
					});
			// Each ring flashes up and back down over 20% of the sweep, the next one starting a little later.
			for (const h of hexes) {
				const start = delay + (0.25 * (h.ring - 1)) / Math.max(1, reach - 1);
				const t = (p - start) / 0.2;
				if (t <= 0 || t >= 1) continue;
				const o = (t < 0.5 ? t * 2 : (1 - t) * 2) ** 2 * 0.55;
				features.push({ ...h.shape, properties: { o } });
			}
			source('sweep')?.setData(fc(features));
		};
		movers.add(step);
		return () => {
			movers.delete(step);
			source('sweep')?.setData(empty);
		};
	}

	// Everything that moves registers here and is called once per animation frame.
	const movers = new Set<(now: number) => void>();

	let hadCrews = false;
	function drawCrews(now: number) {
		if (!ready) return;
		if (!game.crews.length && !hadCrews) return;
		hadCrews = game.crews.length > 0;
		const myId = game.me?.id;
		source('crews')?.setData(
			fc(
				game.crews.filter((c) => c.phase !== 'idle').map((c) => {
					const start = new Date(c.startedAt ?? 0).getTime();
					const end = new Date(c.arrivesAt ?? 0).getTime();
					const k = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
					const state = c.phase === 'returning' ? 'home' : c.mission === 'move' ? 'move' : now < start ? 'gear' : 'attack';
					const props = { state, size: c.size, mine: c.ownerId === myId };
					if (c.route) {
						const r = road(c.route);
						const g = pointAlong(r.path, k, r.stops);
						return pt(g.lng, g.lat, props);
					}
					return pt(c.from.lng + (c.to.lng - c.from.lng) * k, c.from.lat + (c.to.lat - c.from.lat) * k, props);
				})
			)
		);
	}

	/** Where a crew is now (the start while it gears up or stands still). */
	function crewAt(c: (typeof game.crews)[number], now: number) {
		if (c.phase === 'idle' || !c.startedAt || !c.arrivesAt) return c.from;
		const start = new Date(c.startedAt).getTime();
		const end = new Date(c.arrivesAt).getTime();
		const k = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
		if (c.route) {
			const r = road(c.route);
			return pointAlong(r.path, k, r.stops);
		}
		return { lng: c.from.lng + (c.to.lng - c.from.lng) * k, lat: c.from.lat + (c.to.lat - c.from.lat) * k };
	}

	/** Most figures drawn per group; the rest show as a +N under the last one. */
	const FIGURES = 16;
	/** A slow random walk around a spot, the same on every phone for the same unit. */
	function wander(seed: number, now: number, radius: number) {
		const t = now / 1000;
		const a = Math.sin(seed * 12.9898) * 43758.5453;
		const r1 = a - Math.floor(a);
		const r2 = (a * 7.13) % 1;
		const x = Math.sin(t * (0.05 + r1 * 0.07) + r1 * 6.28) * 0.6 + Math.sin(t * (0.11 + r2 * 0.05) + r2 * 6.28) * 0.4;
		const y = Math.cos(t * (0.06 + r2 * 0.06) + r2 * 6.28) * 0.6 + Math.cos(t * (0.09 + r1 * 0.04) + r1 * 6.28) * 0.4;
		return { x: x * radius, y: y * radius };
	}

	/** A blow flies for this long, then fades. */
	const HIT_MS = 500;
	let hadHits = false;
	function drawHits(now: number) {
		const live = game.hits.filter((h) => now - h.at < HIT_MS * 2);
		if (!live.length && !hadHits) return;
		hadHits = live.length > 0;
		source('unit-hits')?.setData(
			fc(
				live.map((h) => {
					const k = Math.min(1, (now - h.at) / HIT_MS);
					const a = Math.max(0, k - 0.35);
					const at = (t: number) => [h.from.lng + (h.to.lng - h.from.lng) * t, h.from.lat + (h.to.lat - h.from.lat) * t];
					const fade = now - h.at < HIT_MS ? 1 : 1 - (now - h.at - HIT_MS) / HIT_MS;
					return { type: 'Feature', properties: { o: Math.max(0, fade) }, geometry: { type: 'LineString', coordinates: [at(a), at(k)] } };
				})
			)
		);
	}

	let hadUnits = false;
	function drawUnits(now: number) {
		if (!ready) return;
		drawHits(now);
		const any = game.posts.length > 0 || game.crews.length > 0;
		if (!any && !hadUnits) return;
		hadUnits = any;
		const out: Feature[] = [];
		const place = (at: { lat: number; lng: number }, units: Partial<Record<string, number>>, props: Record<string, unknown>, id: number, ring: number, roam: number) => {
			const list = UNIT_TYPES.flatMap((t) => Array.from({ length: units[t] ?? 0 }, () => t));
			const shown = list.slice(0, FIGURES);
			const cosLat = Math.cos((at.lat * Math.PI) / 180);
			shown.forEach((type, i) => {
				const seed = id * 31 + i;
				const angle = (i / Math.max(1, shown.length)) * Math.PI * 2 + id;
				const w = wander(seed, now, roam);
				const dx = Math.cos(angle) * ring + w.x;
				const dy = Math.sin(angle) * ring + w.y;
				const more = i === shown.length - 1 && list.length > shown.length ? `+${list.length - shown.length}` : '';
				out.push(pt(at.lng + dx / (111_320 * cosLat), at.lat + dy / 111_320, { ...props, type, more }));
			});
		};
		// Around a building: on a ring just outside it, wandering a little.
		for (const p of game.posts) place(p, p.units, { post: p.buildingId }, p.buildingId, 40, 10);
		// In the open: wandering up to 30 m around their spot. On the move: bunched up.
		for (const c of game.crews) place(crewAt(c, now), c.units, { group: c.id }, c.id, c.phase === 'idle' ? 8 : 4, c.phase === 'idle' ? 22 : 2);
		source('units')?.setData(fc(out));
	}

	// The defense range of the units tapped: around their building, or around them in the open.
	$effect(() => {
		const pick = game.unitPick;
		if (!ready) return;
		const p = pick?.post != null ? game.posts.find((x) => x.buildingId === pick.post) : null;
		const c = pick?.group != null ? game.crews.find((x) => x.id === pick.group) : null;
		const mine = (p ? p.ownerId : c?.ownerId) === game.me?.id;
		const color = mine ? '#4cc38a' : '#e5484d';
		const at = p ?? (c ? crewAt(c, Date.now()) : null);
		const f = at ? circle(at, p ? RAID.guardRadiusM : RAID.openRangeM) : null;
		if (f) f.properties = { color };
		source('unit-range')?.setData(fc(f ? [f] : []));
	});

	let hadTrucks = false;
	function drawTrucks(now: number) {
		if (!ready) return;
		// Nothing to move: skip the GeoJSON upload, but clear the last frame once.
		if (!game.trucks.length && !hadTrucks) return;
		hadTrucks = game.trucks.length > 0;
		source('trucks')?.setData(
			fc(
				game.trucks.map((t) => {
					const icon = `t:${t.type}`;
					const start = new Date(t.startedAt).getTime();
					const end = new Date(t.arrivesAt).getTime();
					const k = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
					if (t.route) {
						const r = road(t.route);
						const g = pointAlong(r.path, k, r.stops);
						return pt(g.lng, g.lat, { icon });
					}
					return pt(t.from.lng + (t.to.lng - t.from.lng) * k, t.from.lat + (t.to.lat - t.from.lat) * k, { icon });
				})
			)
		);
	}

	// Other players: standing on their spot, or moving along their walk, taxi ride or
	// flight (played back from its route and times, like trucks). When a spot or trip
	// changes, glide from where we drew them last instead of jumping.
	const GLIDE_MS = 1000;
	type Coords = { lat: number; lng: number };
	type Shown = { p: OnlinePlayer; from: Coords; at: number; icon: string };
	const shown = new Map<string, Shown>();
	let playersDirty = false;
	function playerAt(p: OnlinePlayer, now: number): Coords {
		const t = p.trip;
		if (!t) return { lat: p.lat, lng: p.lng };
		if (now >= t.arrivesAt) return t.to;
		const r = t.route ? road(t.route) : null;
		return travelPosition({ ...t, path: r?.path, stops: r?.stops }, now);
	}
	function drawnAt(s: Shown, now: number): Coords {
		const to = playerAt(s.p, now);
		const k = Math.min(1, (now - s.at) / GLIDE_MS);
		if (k >= 1) return to;
		const e = k * (2 - k); // ease out
		return { lat: s.from.lat + (to.lat - s.from.lat) * e, lng: s.from.lng + (to.lng - s.from.lng) * e };
	}
	$effect(() => {
		if (!ready) return;
		const list = game.players.map((p) => $state.snapshot(p) as OnlinePlayer);
		const now = Date.now();
		Promise.all(list.map((p) => ensureImage(`a:${p.avatar}`, avatarImage(p.avatar)))).then(() => {
			const seen = new Set<string>();
			for (const p of list) {
				seen.add(p.id);
				const old = shown.get(p.id);
				const icon = `a:${p.avatar}`;
				if (!old) shown.set(p.id, { p, from: playerAt(p, now), at: now - GLIDE_MS, icon });
				else {
					const was = drawnAt(old, now);
					const jump = distance(was, playerAt(p, now)) > 1;
					shown.set(p.id, { p, from: was, at: jump ? now : old.at, icon });
				}
			}
			for (const id of shown.keys()) if (!seen.has(id)) shown.delete(id);
			playersDirty = true;
		});
	});
	function drawPlayers(now: number) {
		if (!ready) return;
		let moving = false;
		for (const s of shown.values()) if (now - s.at < GLIDE_MS || (s.p.trip && now < s.p.trip.arrivesAt + 1000)) moving = true;
		if (!moving && !playersDirty) return;
		playersDirty = moving;
		source('players')?.setData(
			fc(
				[...shown.values()].map((s) => {
					const g = drawnAt(s, now);
					return pt(g.lng, g.lat, { icon: s.icon, id: s.p.id, name: s.p.nickname ?? '' });
				})
			)
		);
	}

	// Speech bubbles over whoever said something (me included). Players within
	// HEAR_RADIUS_M of my character read the words; from farther away it's just "...".
	type Bubble = { key: number; marker: maplibregl.Marker; el: HTMLDivElement };
	const bubbles = new Map<string, Bubble>();
	$effect(() => {
		const lines = game.said;
		if (!ready) return;
		const live = new Set(lines.map((l) => l.id));
		for (const [id, b] of bubbles)
			if (!live.has(id)) {
				b.marker.remove();
				bubbles.delete(id);
			}
		for (const l of lines) {
			const old = bubbles.get(l.id);
			if (old?.key === l.at) continue;
			old?.marker.remove();
			const el = document.createElement('div');
			el.className = 'bubble';
			el.classList.toggle('mine', l.id === game.me?.id);
			el.style.setProperty('--life', `${BUBBLE_MS}ms`);
			const text = document.createElement('span');
			el.append(text);
			el.dataset.text = l.text;
			const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -30] }).setLngLat([l.lng, l.lat]).addTo(map);
			bubbles.set(l.id, { key: l.at, marker, el });
			bubbleCheck = 0; // fill in the words (or dots) on the next frame
		}
	});
	let bubbleCheck = 0;
	function drawBubbles(now: number) {
		if (!bubbles.size) return;
		const mine = game.me?.id;
		const here = me?.getLngLat();
		const check = now - bubbleCheck > 250;
		if (check) bubbleCheck = now;
		for (const [id, b] of bubbles) {
			const s = shown.get(id);
			const at = id === mine ? (here ? { lat: here.lat, lng: here.lng } : null) : s ? drawnAt(s, now) : null;
			if (at) b.marker.setLngLat([at.lng, at.lat]);
			// Walk in or out of earshot: words appear or turn into dots.
			if (!check) continue;
			const pos = at ?? b.marker.getLngLat();
			const heard = id === mine || (game.position != null && distance(game.position, pos) <= HEAR_RADIUS_M);
			const span = b.el.firstChild as HTMLSpanElement;
			const want = heard ? b.el.dataset.text! : '...';
			if (span.textContent !== want) span.textContent = want;
			b.el.classList.toggle('far', !heard);
		}
	}

	// Open city orders: a flag over each market that wants goods, with what it wants.
	// Tapping it opens the race for that order.
	const orderPins = new Map<number, maplibregl.Marker>();
	$effect(() => {
		const list = game.contracts;
		if (!ready) return;
		const ids = new Set(list.map((c) => c.id));
		for (const [id, m] of orderPins)
			if (!ids.has(id)) {
				m.remove();
				orderPins.delete(id);
			}
		for (const c of list) {
			if (orderPins.has(c.id)) continue;
			// A div, not a button: the theme's button transform and transition would fight
			// MapLibre's transform, which is what places the marker.
			const el = document.createElement('div');
			el.className = 'order-pin';
			el.setAttribute('role', 'button');
			el.setAttribute('aria-label', 'City order');
			const span = document.createElement('span');
			span.textContent = `🏁 ${c.count} ${itemByName.get(c.resource)?.emoji ?? ''}`;
			el.append(span);
			el.addEventListener('click', (e) => {
				e.stopPropagation();
				game.open({ kind: 'send', toId: c.marketId, contractId: c.id });
			});
			const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -26] }).setLngLat([c.lng, c.lat]).addTo(map);
			orderPins.set(c.id, marker);
		}
	});

	// Letters in flight: an envelope hops across the map from the sender to the receiver
	// (a letter to me lands on my character wherever I am now).
	const envelopes = new Map<number, { marker: maplibregl.Marker; el: HTMLDivElement }>();
	$effect(() => {
		const list = game.flying;
		if (!ready) return;
		const ids = new Set(list.map((l) => l.id));
		for (const [id, e] of envelopes)
			if (!ids.has(id)) {
				e.marker.remove();
				envelopes.delete(id);
			}
		for (const l of list) {
			if (envelopes.has(l.id)) continue;
			const el = document.createElement('div');
			el.className = 'envelope';
			const span = document.createElement('span');
			span.textContent = '✉️';
			el.append(span);
			const marker = new maplibregl.Marker({ element: el }).setLngLat([l.fromAt.lng, l.fromAt.lat]).addTo(map);
			envelopes.set(l.id, { marker, el });
		}
	});
	function drawLetters(now: number) {
		if (!envelopes.size) return;
		const myId = game.me?.id;
		for (const l of game.flying) {
			const e = envelopes.get(l.id);
			if (!e) continue;
			const to = l.toId === myId && game.position ? game.position : l.toAt;
			const k = Math.min(1, Math.max(0, (now - l.sentAt) / Math.max(1, l.arrivesAt - l.sentAt)));
			const s = k * k * (3 - 2 * k); // ease in and out
			e.marker.setLngLat([l.fromAt.lng + (to.lng - l.fromAt.lng) * s, l.fromAt.lat + (to.lat - l.fromAt.lat) * s]);
			// A hop: up in the middle of the flight, down onto the receiver.
			(e.el.firstChild as HTMLSpanElement).style.transform = `translateY(${-Math.sin(Math.PI * k) * 70}px) rotate(${(0.5 - k) * 30}deg)`;
		}
	}

	// The play area: the whole world with a hole for each open area.
	$effect(() => {
		const areas = game.areas;
		if (!ready) return;
		if (!areas.length) {
			source('area')?.setData(empty);
			return;
		}
		const world: [number, number][] = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
		const holes = areas.map((a) => (circle(a, a.radiusM).geometry as { coordinates: [number, number][][] }).coordinates[0]);
		source('area')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [world, ...holes] } });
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
		if (!ready || p?.kind !== 'travel' || !p.to || untrack(() => game.travel || game.me?.taxi) || !from) return;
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
			div.addEventListener('click', (e) => {
				e.stopPropagation();
				game.close();
				game.open({ kind: 'profile' });
			});
			me = new maplibregl.Marker({ element: div }).setLngLat(ll).addTo(map);
		} else me.setLngLat(ll);
	}

	// A trip: move smoothly every frame. A taxi keeps the camera on you; a flight
	// zooms out once to show the whole route.
	$effect(() => {
		const t = game.travel;
		if (!ready || !t) return;
		const flight = t.flight;
		if (flight) source('radius')?.setData(empty);
		let drawn = 0;
		chase = false;
		if (flight && follow && !untrack(() => game.showcase)) fitRoute(t);
		const step = (now: number) => {
			const g = travelPosition(t, now);
			placeMe(g);
			// The build circle comes along on foot and by taxi, redrawn a few times a second.
			if (!flight && performance.now() - drawn > 200) {
				drawn = performance.now();
				source('radius')?.setData(fc([circle(g, BUILD_RADIUS_M)]));
			}
			const el = me?.getElement();
			el?.classList.add(flight ? 'flying' : t.mode === 'walk' ? 'walking' : 'riding');
			// The plane emoji is turned 45deg in CSS to point north; turn it to the plane's heading on the map.
			if (flight) el?.style.setProperty('--heading', `${travelHeading(t, now) - map.getBearing()}deg`);
			if (follow && (!flight || chase) && !map.isMoving()) map.jumpTo({ center: [g.lng, g.lat] });
		};
		movers.add(step);
		return () => {
			movers.delete(step);
			me?.getElement().classList.remove('flying', 'riding', 'walking');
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
		const tapped = p?.kind === 'build' ? p.at : p?.kind === 'travel' && p.to && !game.travel ? p.to : null;
		// Outline the cell that was tapped. Buildings sit in the middle of their cell, so the build pin goes there.
		const cell = tapped ? cellOf(tapped) : null;
		source('cell')?.setData(cell ? fc([hexagon(cell)]) : empty);
		const at = p?.kind === 'build' && cell ? cellCenter(cell) : (tapped ?? game.travel?.to ?? null);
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
		// A build pin has no bubble, even on the way somewhere.
		const label = p?.kind === 'build' ? null : game.travel ? `arrive at ${clock(game.travel.arrivesAt)}` : game.pinLabel;
		const el = pinMarker.getElement().querySelector<HTMLElement>('.pin-label')!;
		el.textContent = label ?? '';
		el.hidden = !label;
	});

	export function recenter() {
		game.watching = null;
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
	/** Where a place is on the screen (page pixels), or null before the map is ready. */
	export function project(c: { lat: number; lng: number }) {
		if (!ready) return null;
		const p = map.project([c.lng, c.lat]);
		const r = el.getBoundingClientRect();
		return { x: p.x + r.left, y: p.y + r.top };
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
	:global(.me.riding)::after,
	:global(.me.walking)::after {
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
	:global(.me.walking)::after {
		content: '🚶';
	}
	/* Just the avatar emoji, no disc behind it (Timur, 2026-12-06). */
	:global(.me) {
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
	}
	:global(.me img) {
		width: 44px;
		height: 44px;
		filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.7));
	}
	/* No `all: unset` or `position` here: that would undo MapLibre's `position: absolute`
	   on markers, and a marker in the normal flow drifts away from its point (Telegram iOS). */
	:global(.order-pin) {
		cursor: pointer;
		z-index: 2;
	}
	/* An invisible margin around the pin so a near miss still counts as a tap. */
	:global(.order-pin)::before {
		content: '';
		position: absolute;
		inset: -12px;
	}
	:global(.order-pin > span) {
		display: block;
		padding: 4px 9px;
		border-radius: 14px;
		background: linear-gradient(180deg, rgba(40, 41, 46, 0.96), rgba(10, 10, 12, 0.96));
		border: 1.5px solid var(--c-amber);
		color: #fff;
		font: 700 13px/1.2 var(--font);
		white-space: nowrap;
		box-shadow: 0 0 12px rgba(255, 196, 107, 0.45), 0 4px 8px rgba(0, 0, 0, 0.6);
		animation: order-bob 2.4s ease-in-out infinite;
	}
	@keyframes -global-order-bob {
		50% {
			transform: translateY(-4px);
		}
	}
	:global(.envelope) {
		pointer-events: none;
		z-index: 3;
	}
	:global(.envelope > span) {
		display: block;
		font-size: 30px;
		line-height: 1;
		filter: drop-shadow(0 0 10px rgba(255, 196, 107, 0.8)) drop-shadow(0 4px 6px rgba(0, 0, 0, 0.6));
	}
	/* Speech bubbles over players. Pop in, fade out at the end of their life. */
	/* The marker element itself is moved by MapLibre with transform, so the look and
	   animation live on the span inside. */
	:global(.bubble) {
		pointer-events: none;
	}
	:global(.bubble > span) {
		display: block;
		max-width: 200px;
		padding: 7px 11px;
		border-radius: 16px 16px 16px 4px;
		background: linear-gradient(180deg, rgba(40, 41, 46, 0.96), rgba(10, 10, 12, 0.96));
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.16),
			0 6px 18px rgba(0, 0, 0, 0.6);
		color: var(--c-text);
		font: 500 14px/1.3 var(--font);
		overflow-wrap: anywhere;
		animation:
			bubble-in 0.18s ease-out,
			bubble-out 0.6s ease-in calc(var(--life) - 0.6s) forwards;
	}
	:global(.bubble.mine > span) {
		border-radius: 16px 16px 4px 16px;
		color: var(--c-amber-soft);
	}
	:global(.bubble.far > span) {
		font-weight: 700;
		letter-spacing: 1px;
		opacity: 0.6;
	}
	@keyframes -global-bubble-in {
		from {
			transform: scale(0.6);
			opacity: 0;
		}
	}
	@keyframes -global-bubble-out {
		to {
			opacity: 0;
		}
	}
	:global(.watch-truck) {
		font-size: 30px;
		line-height: 1;
		filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.7));
	}
	:global(.taxi-car) {
		font-size: 30px;
		line-height: 1;
		filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.7));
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
		/* The picture is cropped so the needle tip is its bottom centre: the marker's anchor. */
		width: 19px;
		height: 36px;
		background: url('/img/buildings/pin.webp') center bottom / 100% 100% no-repeat;
		filter: drop-shadow(0 0 10px rgba(255, 255, 255, 0.5));
	}
</style>
