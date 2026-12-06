import { cellToLatLng, gridDisk, latLngToCell } from 'h3-js';
import { config } from './config';

export type Coords = { lat: number; lng: number };

/** Buildings sit on H3 cells (resolution 9, ~0.1 km²); one building per cell. */
export const CELL_RES = 9;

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
