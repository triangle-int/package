// The road truck retains the supplied Blender artwork.
export function clayMarker(name: string) {
	if (name !== 't:1') return null;
	return {
		url: '/img/clay/truck.webp',
		draw(image: CanvasImageSource) {
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 128;
			const g = canvas.getContext('2d')!;
			g.shadowColor = '#090d25bf';
			g.shadowBlur = 9;
			g.shadowOffsetY = 8;
			g.imageSmoothingQuality = 'high';
			g.drawImage(image, 13, 4, 102, 102);
			return g.getImageData(0, 0, 128, 128);
		}
	};
}

// A stretchable background keeps each caption as narrow as its text allows.
export function addBuildingLabels(map: import('maplibre-gl').Map) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 64;
	const g = canvas.getContext('2d')!;
	g.fillStyle = '#141831';
	g.beginPath();
	g.roundRect(2, 8, 60, 54, 26);
	g.fill();
	const face = g.createLinearGradient(0, 2, 0, 56);
	face.addColorStop(0, '#626984');
	face.addColorStop(0.16, '#383d60');
	face.addColorStop(0.85, '#2b304f');
	face.addColorStop(1, '#20243e');
	g.fillStyle = face;
	g.beginPath();
	g.roundRect(2, 2, 60, 54, 26);
	g.fill();
	map.addImage('caption', g.getImageData(0, 0, 64, 64), { pixelRatio: 2, stretchX: [[30, 34]], stretchY: [[28, 32]] });
	map.addLayer({
		id: 'building-labels', type: 'symbol', source: 'buildings', minzoom: 15.7,
		filter: ['has', 'caption'],
		layout: {
			'text-field': ['get', 'caption'], 'text-font': ['Noto Sans Bold'], 'text-size': 12,
			'text-max-width': 12, 'text-anchor': 'top',
			'text-offset': ['interpolate', ['linear'], ['zoom'], 15, ['literal', [0, 2.8]], 16, ['literal', [0, 3.7]], 19, ['literal', [0, 5.1]]],
			'icon-padding': 0, 'text-padding': 0,
			'icon-image': 'caption', 'icon-text-fit': 'both', 'icon-text-fit-padding': [8, 11, 7, 11],
			'symbol-sort-key': ['get', 'sort']
		},
		paint: { 'text-color': '#fff6e6' }
	});
}
