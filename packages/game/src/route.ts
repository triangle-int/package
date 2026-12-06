import { distance, type Coords } from './geo';

/**
 * Road paths for taxis and trucks. The server asks a router (Valhalla) for the
 * roads between two points and stores the result as an encoded polyline; the
 * app decodes it and moves the car along it at a constant speed. With no path
 * (router off or failed) a trip is the straight line from start to end.
 *
 * A path is a list of [lng, lat] pairs, the order MapLibre and GeoJSON use.
 */
export type Path = [lng: number, lat: number][];

/** Google's encoded polyline format, lat before lng in the encoding. */
export function encodePath(path: Path, precision = 5): string {
	const f = 10 ** precision;
	let out = '';
	let pLat = 0;
	let pLng = 0;
	const put = (v: number) => {
		let n = v < 0 ? ~(v << 1) : v << 1;
		while (n >= 0x20) {
			out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
			n >>= 5;
		}
		out += String.fromCharCode(n + 63);
	};
	for (const [lng, lat] of path) {
		const la = Math.round(lat * f);
		const ln = Math.round(lng * f);
		put(la - pLat);
		put(ln - pLng);
		pLat = la;
		pLng = ln;
	}
	return out;
}

export function decodePath(s: string, precision = 5): Path {
	const f = 10 ** precision;
	const out: Path = [];
	let i = 0;
	let lat = 0;
	let lng = 0;
	const take = () => {
		let shift = 0;
		let result = 0;
		let b: number;
		do {
			b = s.charCodeAt(i++) - 63;
			result |= (b & 0x1f) << shift;
			shift += 5;
		} while (b >= 0x20 && i < s.length);
		return result & 1 ? ~(result >> 1) : result >> 1;
	};
	while (i < s.length) {
		lat += take();
		lng += take();
		out.push([lng / f, lat / f]);
	}
	return out;
}

const at = (p: [number, number]): Coords => ({ lat: p[1], lng: p[0] });

/** Length of a path in metres. */
export function pathLength(path: Path) {
	let m = 0;
	for (let i = 1; i < path.length; i++) m += distance(at(path[i - 1]), at(path[i]));
	return m;
}

/**
 * Drops points that bend the line by less than `metres` (Douglas-Peucker), so
 * a long city route stays small enough to send for every truck in view.
 */
export function simplifyPath(path: Path, metres = 4): Path {
	if (path.length < 3) return path;
	// Flat metres around the first point: fine at city and region scale.
	const lat0 = (path[0][1] * Math.PI) / 180;
	const kx = 111_320 * Math.cos(lat0);
	const ky = 110_540;
	const xy = path.map(([lng, lat]) => [lng * kx, lat * ky]);
	const keep = new Uint8Array(path.length);
	keep[0] = keep[path.length - 1] = 1;
	const stack: [number, number][] = [[0, path.length - 1]];
	while (stack.length) {
		const [a, b] = stack.pop()!;
		const [ax, ay] = xy[a];
		const [bx, by] = xy[b];
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let worst = -1;
		let worstD = metres;
		for (let i = a + 1; i < b; i++) {
			const [px, py] = xy[i];
			let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
			t = Math.max(0, Math.min(1, t));
			const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
			if (d > worstD) {
				worstD = d;
				worst = i;
			}
		}
		if (worst > 0) {
			keep[worst] = 1;
			stack.push([a, worst], [worst, b]);
		}
	}
	return path.filter((_, i) => keep[i]);
}

/** Cumulative metres at each point of a path, for moving along it. */
export function pathStops(path: Path) {
	const stops = [0];
	for (let i = 1; i < path.length; i++) stops.push(stops[i - 1] + distance(at(path[i - 1]), at(path[i])));
	return stops;
}

/**
 * The point a fraction `k` of the way along a path, and the compass heading
 * of the road there. Pass `stops` from `pathStops` when calling every frame.
 */
export function pointAlong(path: Path, k: number, stops = pathStops(path)): Coords & { heading: number } {
	const total = stops[stops.length - 1];
	if (path.length < 2 || total === 0) return { ...at(path[0]), heading: 0 };
	const target = Math.min(1, Math.max(0, k)) * total;
	// Binary search for the segment that holds the target distance.
	let lo = 0;
	let hi = stops.length - 1;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (stops[mid] <= target) lo = mid;
		else hi = mid;
	}
	const seg = stops[hi] - stops[lo] || 1;
	const t = (target - stops[lo]) / seg;
	const [x0, y0] = path[lo];
	const [x1, y1] = path[hi];
	const dLng = ((x1 - x0) * Math.PI) / 180;
	const φ0 = (y0 * Math.PI) / 180;
	const φ1 = (y1 * Math.PI) / 180;
	const heading =
		((Math.atan2(Math.sin(dLng) * Math.cos(φ1), Math.cos(φ0) * Math.sin(φ1) - Math.sin(φ0) * Math.cos(φ1) * Math.cos(dLng)) * 180) /
			Math.PI +
			360) %
		360;
	return { lat: y0 + (y1 - y0) * t, lng: x0 + (x1 - x0) * t, heading };
}
