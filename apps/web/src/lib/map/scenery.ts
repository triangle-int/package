import { MercatorCoordinate, type Map, type MapGeoJSONFeature } from 'maplibre-gl';
import { addTreeLayer, TREE_ZOOM } from './treeLayer.ts';
import { WORLD, type ModelInstance } from './modelLayer.ts';
import { lamps } from './darkClay.ts';

function sprite(draw: (g: CanvasRenderingContext2D) => void) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 96;
	const g = canvas.getContext('2d')!;
	g.scale(2, 2);
	draw(g);
	return g.getImageData(0, 0, 96, 96);
}

// Rasterize the visible features once instead of querying the map for every tree.
function groves(map: Map): ModelInstance[] {
	const bounds = map.getBounds();
	const center = MercatorCoordinate.fromLngLat(map.getCenter());
	const nw = MercatorCoordinate.fromLngLat(bounds.getNorthWest());
	const se = MercatorCoordinate.fromLngLat(bounds.getSouthEast());
	// Limit detail towards the horizon on tilted phones and very wide monitors.
	const left = Math.floor(Math.max(nw.x * WORLD - 12, center.x * WORLD - 512));
	const top = Math.floor(Math.max(nw.y * WORLD - 12, center.y * WORLD - 512));
	const mask = document.createElement('canvas');
	mask.width = Math.max(1, Math.ceil(Math.min(se.x * WORLD + 12, center.x * WORLD + 512) - left));
	mask.height = Math.max(1, Math.ceil(Math.min(se.y * WORLD + 12, center.y * WORLD + 512) - top));
	const g = mask.getContext('2d')!;
	const parks = map.queryRenderedFeatures({ layers: ['green', 'forest', 'park'] });
	if (!parks.length) return [];

	function paint(feature: MapGeoJSONFeature) {
		const shape = feature.geometry;
		function path(points: number[][]) {
			for (let i = 0; i < points.length; i++) {
				const p = MercatorCoordinate.fromLngLat([points[i][0], points[i][1]]);
				const x = p.x * WORLD - left, y = p.y * WORLD - top;
				if (i === 0) g.moveTo(x, y);
				else g.lineTo(x, y);
			}
		}
		function polygon(rings: number[][][]) {
			g.beginPath();
			rings.forEach(path);
			g.fill('evenodd');
		}
		if (shape.type === 'Polygon') polygon(shape.coordinates);
		if (shape.type === 'MultiPolygon') shape.coordinates.forEach(polygon);
		if (shape.type === 'LineString' || shape.type === 'MultiLineString') {
			g.beginPath();
			if (shape.type === 'LineString') path(shape.coordinates);
			else shape.coordinates.forEach(path);
			g.lineWidth = feature.layer.id === 'path' ? 2 : feature.layer.id === 'road' ? 8 : 5;
			g.stroke();
		}
	}

	parks.filter(f => f.properties.class !== 'pitch').forEach(paint);
	g.globalCompositeOperation = 'destination-out';
	parks.filter(f => f.properties.class === 'pitch').forEach(paint);
	map.queryRenderedFeatures({ layers: ['road', 'path', 'water', 'river', 'building-shadow'] }).forEach(paint);
	const pixels = g.getImageData(0, 0, mask.width, mask.height).data;
	const trees = [];
	// Thin dense views uniformly to keep the number of meshes bounded.
	let greenPixels = 0;
	for (let n = 3; n < pixels.length; n += 4) if (pixels[n] >= 200) greenPixels++;
	const density = Math.min(0.76, (1200 * 25) / Math.max(1, greenPixels));
	// The same cell always gets the same jitter, tree and size when revisited.
	for (let y = Math.floor(top / 5) * 5; y < top + mask.height; y += 5) {
		for (let x = Math.floor(left / 5) * 5; x < left + mask.width; x += 5) {
			let seed = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);
			const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
			if (random() > density) continue;
			const u = x + 1 + random() * 3, v = y + 1 + random() * 3;
			const i = Math.floor(u - left), j = Math.floor(v - top);
			if (i < 0 || i >= mask.width || j < 0 || j >= mask.height || pixels[(j * mask.width + i) * 4 + 3] < 200) continue;
			// Fir, oak and cypress with an occasional coral maple.
			const species = random() < 0.09 ? 3 : Math.floor(random() * 3);
			trees.push({ x: u, y: v, model: species, angle: random() * Math.PI * 2, scale: 0.75 + random() * 0.52 });
		}
	}
	return trees;
}

export function addScenery(map: Map) {
	map.addImage('lamp', sprite(g => {
		const light = g.createRadialGradient(24, 24, 0, 24, 24, 22);
		light.addColorStop(0, '#fff7af');
		light.addColorStop(0.09, '#ffda80');
		light.addColorStop(0.11, '#ffab42a0');
		light.addColorStop(0.35, '#ff953b5c');
		light.addColorStop(1, '#ff953b00');
		g.fillStyle = light;
		g.fillRect(0, 0, 48, 48);
	}), { pixelRatio: 2 });
	map.addLayer(lamps, 'building-shadow');
	const plant = addTreeLayer(map);

	let timer: ReturnType<typeof setTimeout>;
	function schedule() {
		clearTimeout(timer);
		if (map.getZoom() <= TREE_ZOOM) return;
		timer = setTimeout(() => {
			if (map.getZoom() <= TREE_ZOOM) return;
			plant(groves(map));
		}, 150);
	}
	map.on('moveend', schedule);
	map.on('sourcedata', e => {
		// Vector tile arrivals can come after moveend and have no sourceDataType.
		if (e.sourceId === 'omt' && e.tile) schedule();
	});
	map.once('remove', () => clearTimeout(timer));
	schedule();
}
