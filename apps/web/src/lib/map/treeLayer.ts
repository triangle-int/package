import type { Map } from 'maplibre-gl';
import { addModelLayer } from './modelLayer.ts';
import models from './trees.json';

export const TREE_ZOOM = 14.5;

export function addTreeLayer(map: Map) {
	return addModelLayer(map, {
		id: 'trees', before: 'road-label', models, marker: false,
		size(zoom) {
			// Grow into view, then limit screen size at close range.
			const growth = Math.min(1, (zoom - TREE_ZOOM) * 2);
			return 2.55 * Math.min(1, 2 ** ((16 - zoom) * 0.65)) * growth;
		}
	});
}
