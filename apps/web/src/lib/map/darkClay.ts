import type { ExpressionSpecification as Expr, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { midnightStyle } from './midnight.ts';

const classes = (...names: string[]): Expr => ['match', ['get', 'class'], names, true, false];
const green = classes('grass', 'wood', 'park', 'garden', 'meadow', 'pitch', 'forest', 'recreation_ground', 'cemetery');
const major = classes('trunk', 'primary', 'secondary', 'motorway');
const street = classes('minor', 'service', 'tertiary', 'residential');
const surface: Expr = ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'brunnel'], 'tunnel']];
const transport = { source: 'omt', 'source-layer': 'transportation' };
const rounded = { 'line-join': 'round', 'line-cap': 'round' } as const;
const height: Expr = ['coalesce', ['get', 'render_height'], 8];

// Draw each pass across the whole network to keep the bevels out of intersections.
function road(id: string, color: string, width: number, minzoom: number): LayerSpecification {
	const size = (w: number): Expr => ['case', major, w * 1.75, classes('service'), w * 0.47, w];
	return {
		id, type: 'line', ...transport, minzoom, layout: rounded,
		filter: ['all', surface, ['any', major, street]],
		paint: {
			'line-color': color,
			'line-width': ['interpolate', ['exponential', 1.75], ['zoom'],
				5, 0.35, 10, size(0.075 * width), 13, size(0.2 * width), 16, size(width), 19, size(4 * width)],
			...(id === 'road-shadow' && { 'line-translate': [1, 3] as [number, number], 'line-blur': 2 }),
			'line-opacity': ['interpolate', ['linear'], ['zoom'], minzoom, 0, minzoom + 1, 1]
		}
	};
}

const labels = midnightStyle.layers.filter(l => l.type === 'symbol').map(layer => ({
	...layer,
	paint: {
		'text-color': layer.id === 'road-label' ? '#ccc7d5' : layer.id === 'water-label' ? '#a7dff5' : '#ece6f6',
		'text-halo-color': '#313958',
		'text-halo-width': 1.5
	}
}));

export const darkClayStyle: StyleSpecification = {
	...midnightStyle,
	name: 'Package Dark Clay',
	light: { anchor: 'viewport', color: '#cfdfff', intensity: 0.45, position: [1.3, 230, 46] },
	sky: { ...midnightStyle.sky, 'sky-color': '#10152f', 'horizon-color': '#625579', 'fog-color': '#32395a' },
	layers: [
		{ id: 'background', type: 'background', paint: { 'background-color': '#32395a' } },
		{ id: 'green', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: green, paint: { 'fill-color': '#1a5250' } },
		{ id: 'forest', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: green, paint: { 'fill-color': '#19504d' } },
		// The park layer also contains entire protected historic districts.
		{ id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', filter: classes('park', 'nature_reserve', 'national_park', 'garden'), paint: { 'fill-color': '#205752' } },
		{ id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': '#236a91' } },
		{
			id: 'river', type: 'line', source: 'omt', 'source-layer': 'waterway', filter: surface, layout: rounded,
			paint: { 'line-color': '#2e88a8', 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 10, 0.6, 16, 10, 19, 34] }
		},
		...midnightStyle.layers.filter(l => l.id === 'runway' || l.id === 'railway' || l.id.startsWith('boundary-')),
		road('road-shadow', '#1f243f', 16, 13),
		road('road-trim', '#747492', 14, 12),
		road('road', '#545979', 12, 5),
		{
			id: 'path', type: 'line', ...transport, minzoom: 14, layout: rounded,
			filter: ['all', surface, classes('pedestrian', 'path', 'track')],
			paint: { 'line-color': '#828294', 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 14, 0.8, 16, 3, 19, 12], 'line-opacity': 0.6 }
		},
		{
			id: 'centre-line', type: 'line', ...transport, minzoom: 14, layout: rounded, filter: ['all', surface, major],
			paint: { 'line-color': '#aaa2ad', 'line-width': 1.2, 'line-dasharray': [5, 8] }
		},
		{
			id: 'building-shadow', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 13,
			paint: {
				'fill-rounded-corner-distance': 6,
				'fill-color': ['interpolate', ['linear'], ['zoom'], 13, '#716c97', 15, '#131833'],
				'fill-translate': ['interpolate', ['linear'], ['zoom'], 14, ['literal', [0, 0]], 16, ['literal', [6, 8]]],
				'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 15, 0.68]
			}
		},
		{
			id: 'building-3d', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 13.5,
			filter: ['!=', ['get', 'hide_3d'], true],
			layout: { 'fill-extrusion-rounded-corner-distance': 6 },
			paint: {
				'fill-extrusion-color': ['interpolate', ['linear'], height, 0, '#716c97', 14, '#8680a3', 40, '#867494'],
				'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, ['min', 18, ['*', 0.8, height]]],
				'fill-extrusion-vertical-gradient': true
			}
		},
		...labels
	]
};

export const lamps: LayerSpecification = {
	id: 'lamps', type: 'symbol', ...transport, minzoom: 14.5, filter: ['all', surface, major],
	layout: {
		'symbol-placement': 'line', 'symbol-spacing': 62, 'icon-image': 'lamp', 'icon-offset': [0, 9],
		'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport'
	},
	paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 16, 1] }
};
