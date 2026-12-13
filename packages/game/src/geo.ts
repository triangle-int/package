import { cellsToMultiPolygon, cellToLatLng, cellToParent, getResolution, gridDisk, isValidCell, latLngToCell, polygonToCells } from 'h3-js';
import { config } from './config';
import type { Path } from './route';

export type Coords = { lat: number; lng: number };

/** Buildings sit on H3 cells (resolution 10, ~0.015 km², ~130 m across); one building per cell. */
export const CELL_RES = 10;
/** Other players see only the centre of the coarser cell you're in (resolution 9, ~350 m across). */
export const PUBLIC_CELL_RES = 9;
/** Where other players see you: the centre of your coarse cell, never the exact point. */
export const publicSpot = (cell: string) => cellCenter(cellToParent(cell, PUBLIC_CELL_RES));

export const cellOf = (c: Coords) => latLngToCell(c.lat, c.lng, CELL_RES);
export const cellCenter = (cell: string): Coords => {
	const [lat, lng] = cellToLatLng(cell);
	return { lat, lng };
};
export const cellsInRadius = (cell: string, k: number) => gridDisk(cell, k);

const R = config.planetRadius;
const rad = Math.PI / 180;

/** Great-circle distance in metres. */
export function distance(a: Coords, b: Coords) {
	const dLat = (b.lat - a.lat) * rad;
	const dLng = (b.lng - a.lng) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(h));
}

/** Bounding box that contains every point within `metres` of `c`. */
export function bboxAround(c: Coords, metres: number) {
	const dLat = metres / R / rad;
	const dLng = dLat / Math.max(Math.cos(c.lat * rad), 1e-6);
	return { minLat: c.lat - dLat, maxLat: c.lat + dLat, minLng: c.lng - dLng, maxLng: c.lng + dLng };
}

/** Uniform random point on the sphere within `metres` of `c` (as the original market generator did). */
export function randomPointNear(c: Coords, metres: number, random = Math.random): Coords {
	const angle = metres / R;
	const lat = c.lat * rad;
	const lng = c.lng * rad;
	const dir = [Math.cos(lng) * Math.cos(lat), Math.sin(lat), Math.sin(lng) * Math.cos(lat)];
	const helper = Math.abs(dir[0]) < 0.5 ? [1, 0, 0] : [0, 1, 0];
	const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const norm = (v: number[]) => {
		const l = Math.hypot(v[0], v[1], v[2]);
		return v.map((x) => x / l);
	};
	const x = norm(cross(dir, helper));
	const y = cross(dir, x);
	const z = random() * (1 - Math.cos(angle)) + Math.cos(angle);
	const r = Math.sqrt(1 - z * z);
	const t = random() * Math.PI * 2;
	const v = norm([0, 1, 2].map((i) => x[i] * r * Math.cos(t) + y[i] * r * Math.sin(t) + dir[i] * z));
	return { lat: Math.asin(v[1]) / rad, lng: Math.atan2(v[2], v[0]) / rad };
}

// ---- Live update areas ----------------------------------------------------------
// The map is split into coarse H3 cells (resolution 6, ~36 km², ~3.7 km edge).
// Clients subscribe to the areas covering their screen; the server publishes
// changes (trucks, buildings, and later NPCs) to the areas they touch.
export const AREA_RES = 6;
export const MAX_AREAS = 150;
export const areaOf = (c: Coords) => cellToParent(cellOf(c), AREA_RES);

/** Areas covering a map view, padded by one ring so edges aren't missed. Empty if the view is too large. */
export function areasForView(b: { minLat: number; minLng: number; maxLat: number; maxLng: number }) {
	// A rough size check first: listing the cells of a whole-world view would hang the page.
	const kmLat = (b.maxLat - b.minLat) * 111;
	const kmLng = (b.maxLng - b.minLng) * 111 * Math.cos((((b.minLat + b.maxLat) / 2) * Math.PI) / 180);
	if (kmLat * kmLng > MAX_AREAS * 36 * 2) return [];
	const ring = [
		[b.minLat, b.minLng],
		[b.minLat, b.maxLng],
		[b.maxLat, b.maxLng],
		[b.maxLat, b.minLng],
		[b.minLat, b.minLng]
	];
	const inside = polygonToCells([ring], AREA_RES);
	const corners = ring.slice(0, 4).map(([lat, lng]) => latLngToCell(lat, lng, AREA_RES));
	const all = new Set<string>();
	for (const c of [...inside, ...corners]) for (const n of gridDisk(c, 1)) all.add(n);
	return all.size > MAX_AREAS ? [] : [...all];
}
export const isArea = (s: unknown): s is string =>
	typeof s === 'string' && /^[0-9a-f]{15}$/.test(s) && isValidCell(s) && getResolution(s) === AREA_RES;

/** Closed outlines ([lng, lat] rings) around a set of cells, neighbours merged into one shape. */
export const cellOutlines = (cells: string[]): Path[] =>
	cells.length ? cellsToMultiPolygon(cells, true).map((poly) => poly[0] as Path) : [];

/** The cells a path passes through, in order, sampled every few metres so a segment can't skip one. */
export function cellsAlong(path: Path, stepM = 20): string[] {
	const out: string[] = [];
	const add = (c: string) => out[out.length - 1] !== c && out.push(c);
	for (let i = 0; i < path.length; i++) {
		const [lng, lat] = path[i];
		if (i > 0) {
			const [plng, plat] = path[i - 1];
			const n = Math.ceil(distance({ lat: plat, lng: plng }, { lat, lng }) / stepM);
			for (let k = 1; k < n; k++) add(cellOf({ lat: plat + ((lat - plat) * k) / n, lng: plng + ((lng - plng) * k) / n }));
		}
		add(cellOf({ lat, lng }));
	}
	return out;
}
