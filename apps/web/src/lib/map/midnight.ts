import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

/**
 * Midnight 3D: our own map style on OpenFreeMap's OpenMapTiles vector tiles.
 * Near-black ground, hairline road edges, quiet labels, lit 3D blocks and a
 * warm glow on the horizon. Free, no key.
 */

const src = { source: 'omt' } as const;
const lines: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const polys: ExpressionSpecification = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
const cls = (...c: string[]): ExpressionSpecification => ['match', ['get', 'class'], c, true, false];
const notTunnel: ExpressionSpecification = ['!=', ['get', 'brunnel'], 'tunnel'];
const zoom = (...stops: number[]): ExpressionSpecification => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const name: ExpressionSpecification = ['coalesce', ['get', 'name'], ['get', 'name_en']];
const font = ['Noto Sans Regular'];
const fontBold = ['Noto Sans Bold'];

const C = {
	ground: '#050506',
	water: '#0b0d12',
	waterEdge: 'rgba(140,160,200,0.10)',
	park: '#08090a',
	road: '#0d0e11',
	edge: 'rgba(255,255,255,0.10)',
	edgeMajor: 'rgba(255,255,255,0.16)',
	label: '#6c7077',
	labelHi: '#a1a4a5',
	halo: 'rgba(0,0,0,0.9)'
};

/** A road: a dark surface and two hairlines at its edges (line-gap-width draws only the sides). */
function road(id: string, classes: string[], minzoom: number, width: ExpressionSpecification, edge: string): LayerSpecification[] {
	const filter: ExpressionSpecification = ['all', lines, cls(...classes), notTunnel];
	return [
		{
			id: `${id}-surface`,
			type: 'line',
			...src,
			'source-layer': 'transportation',
			minzoom,
			filter,
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': ['interpolate', ['linear'], ['zoom'], 8, '#22242a', 12, '#191b20', 14, C.road], 'line-width': width }
		},
		{
			id: `${id}-edge`,
			type: 'line',
			...src,
			'source-layer': 'transportation',
			minzoom: Math.max(minzoom, 13),
			filter,
			layout: { 'line-join': 'round' },
			paint: { 'line-color': edge, 'line-width': 0.6, 'line-gap-width': width }
		}
	];
}

export const midnightStyle: StyleSpecification = {
	version: 8,
	name: 'Package Midnight 3D',
	glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
	sources: {
		omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' }
	},
	sky: {
		'sky-color': '#000000',
		'horizon-color': '#2a1d0c',
		'fog-color': '#050506',
		'sky-horizon-blend': 0.55,
		'horizon-fog-blend': 0.6,
		'fog-ground-blend': 0.35,
		// The glow around the globe when zoomed out; gone by city zoom.
		'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.35, 4, 0.25, 7, 0]
	},
	// A sphere when zoomed out that blends into a flat map up close.
	projection: { type: 'globe' },
	light: { anchor: 'viewport', color: '#ffffff', intensity: 0.32, position: [1.3, 210, 35] },
	layers: [
		{ id: 'background', type: 'background', paint: { 'background-color': C.ground } },
		{
			id: 'park',
			type: 'fill',
			...src,
			'source-layer': 'landcover',
			filter: ['all', polys, cls('wood', 'grass')],
			paint: { 'fill-color': C.park }
		},
		{
			id: 'landuse-park',
			type: 'fill',
			...src,
			'source-layer': 'landuse',
			filter: ['all', polys, cls('park', 'cemetery', 'pitch')],
			paint: { 'fill-color': C.park }
		},
		{
			id: 'water',
			type: 'fill',
			...src,
			'source-layer': 'water',
			filter: ['all', polys, notTunnel],
			paint: { 'fill-color': C.water, 'fill-outline-color': C.waterEdge }
		},
		{
			id: 'waterway',
			type: 'line',
			...src,
			'source-layer': 'waterway',
			filter: lines,
			paint: { 'line-color': C.water, 'line-width': zoom(10, 0.5, 18, 6) }
		},
		{
			id: 'runway',
			type: 'line',
			...src,
			'source-layer': 'aeroway',
			minzoom: 11,
			filter: ['all', lines, cls('runway', 'taxiway')],
			paint: { 'line-color': '#0f1013', 'line-width': zoom(11, 2, 17, 40) }
		},
		...road('path', ['path', 'pedestrian'], 15, zoom(15, 0.6, 20, 6), 'rgba(255,255,255,0.05)'),
		...road('minor', ['minor', 'service', 'track'], 12, zoom(12, 0.5, 20, 22), C.edge),
		...road('major', ['primary', 'secondary', 'tertiary', 'trunk'], 8, zoom(8, 0.6, 20, 34), C.edgeMajor),
		...road('motorway', ['motorway'], 5, zoom(5, 0.8, 20, 40), C.edgeMajor),
		{
			id: 'railway',
			type: 'line',
			...src,
			'source-layer': 'transportation',
			minzoom: 12,
			filter: ['all', lines, cls('rail', 'transit'), notTunnel],
			paint: { 'line-color': 'rgba(255,255,255,0.08)', 'line-width': 1, 'line-dasharray': [3, 3] }
		},
		{
			id: 'boundary-country',
			type: 'line',
			...src,
			'source-layer': 'boundary',
			filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
			paint: { 'line-color': 'rgba(255,255,255,0.14)', 'line-width': zoom(2, 0.5, 10, 1.2) }
		},
		{
			id: 'boundary-state',
			type: 'line',
			...src,
			'source-layer': 'boundary',
			minzoom: 4,
			filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
			paint: { 'line-color': 'rgba(255,255,255,0.06)', 'line-width': 0.6, 'line-dasharray': [2, 2] }
		},
		// Flat footprints until the city stands up.
		{
			id: 'building-flat',
			type: 'fill',
			...src,
			'source-layer': 'building',
			minzoom: 13,
			maxzoom: 14.5,
			paint: { 'fill-color': '#0e0f13', 'fill-outline-color': 'rgba(255,255,255,0.06)' }
		},
		{
			id: 'building-3d',
			type: 'fill-extrusion',
			...src,
			'source-layer': 'building',
			minzoom: 13.5,
			filter: ['!=', ['get', 'hide_3d'], true],
			paint: {
				'fill-extrusion-color': [
					'interpolate',
					['linear'],
					['coalesce', ['get', 'render_height'], 8],
					0,
					'#0c0d11',
					30,
					'#14161b',
					100,
					'#1e2027'
				],
				'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, ['coalesce', ['get', 'render_height'], 8]],
				'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
				'fill-extrusion-opacity': 0.95,
				'fill-extrusion-vertical-gradient': true
			}
		},
		{
			id: 'road-label',
			type: 'symbol',
			...src,
			'source-layer': 'transportation_name',
			minzoom: 15,
			filter: lines,
			layout: {
				'symbol-placement': 'line',
				'symbol-spacing': 400,
				'text-field': name,
				'text-font': font,
				'text-size': 10,
				'text-letter-spacing': 0.04,
				'text-max-angle': 30,
				'text-pitch-alignment': 'viewport',
				'text-rotation-alignment': 'map'
			},
			paint: { 'text-color': '#4f535a', 'text-halo-color': C.halo, 'text-halo-width': 1 }
		},
		{
			id: 'water-label',
			type: 'symbol',
			...src,
			'source-layer': 'water_name',
			filter: ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
			layout: { 'text-field': name, 'text-font': font, 'text-size': 11, 'text-letter-spacing': 0.08 },
			paint: { 'text-color': '#3d4656', 'text-halo-color': C.halo, 'text-halo-width': 1 }
		},
		{
			id: 'place-minor',
			type: 'symbol',
			...src,
			'source-layer': 'place',
			minzoom: 11,
			maxzoom: 16,
			filter: cls('suburb', 'quarter', 'neighbourhood', 'village', 'hamlet'),
			layout: {
				'text-field': name,
				'text-font': font,
				'text-size': 11,
				'text-transform': 'uppercase',
				'text-letter-spacing': 0.12,
				'text-max-width': 8
			},
			paint: { 'text-color': '#55595f', 'text-halo-color': C.halo, 'text-halo-width': 1 }
		},
		{
			id: 'place-town',
			type: 'symbol',
			...src,
			'source-layer': 'place',
			minzoom: 6,
			maxzoom: 14,
			filter: cls('town'),
			layout: { 'text-field': name, 'text-font': font, 'text-size': zoom(6, 10, 12, 13), 'text-max-width': 8 },
			paint: { 'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 1.2 }
		},
		{
			id: 'place-city',
			type: 'symbol',
			...src,
			'source-layer': 'place',
			minzoom: 3,
			maxzoom: 14,
			filter: cls('city'),
			layout: {
				'text-field': name,
				'text-font': fontBold,
				'text-size': ['interpolate', ['linear'], ['zoom'], 3, ['step', ['get', 'rank'], 12, 4, 10], 10, 16],
				'text-max-width': 8,
				'symbol-sort-key': ['get', 'rank']
			},
			paint: { 'text-color': C.labelHi, 'text-halo-color': C.halo, 'text-halo-width': 1.4 }
		},
		{
			id: 'place-country',
			type: 'symbol',
			...src,
			'source-layer': 'place',
			maxzoom: 6,
			filter: cls('country'),
			layout: {
				'text-field': name,
				'text-font': font,
				'text-size': ['interpolate', ['linear'], ['zoom'], 1, 10, 5, 14],
				'text-transform': 'uppercase',
				'text-letter-spacing': 0.2,
				'text-max-width': 6
			},
			paint: { 'text-color': '#7a7e84', 'text-halo-color': C.halo, 'text-halo-width': 1.2 }
		}
	]
};
