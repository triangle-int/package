import { MercatorCoordinate, type Map as GameMap, type ExpressionSpecification } from 'maplibre-gl';
import type { AirportRow } from '@package/game';
import type { Building, Ruin } from '#lib/types.ts';
import { businessStage } from '#lib/images.ts';
import { addModelLayer, WORLD, type Mesh, type ModelInstance } from './modelLayer.ts';
import atlasUrl from './buildings.webp?url';
import meshUrl from './buildings.json?url';
import names from './buildingNames.json';

const modelZoom = 14;
function modelSize(zoom: number) {
	if (zoom < modelZoom) return 0;
	if (zoom < 15) return 13 + (zoom - 15) * 2;
	if (zoom < 16) return 13 + (zoom - 15) * 8;
	return 21 + Math.min(3, zoom - 16) * 3;
}

const ids = new Map(names.map((name, i) => [name, i]));
type Model = Building['kind'] | 'shop' | 'tower' | 'breach' | 'airport' | 'ruin';
type Side = 'mine' | 'theirs' | 'free' | 'market';
const colors = { mine: '#97d646', theirs: '#ff6047', market: '#ffda81', free: '' };

function modelOf(b: Building): Model {
	if (b.kind === 'wall' && !b.hp) return 'breach';
	if (b.kind === 'business' && b.level >= 5) return b.level >= 25 ? 'tower' : 'shop';
	return b.kind;
}

function scaleOf(name: Model) {
	switch (name) {
		case 'wall':
		case 'breach': return 0.67;
		case 'ruin': return 0.69;
		case 'tower': return 0.89;
		default: return 1;
	}
}

// At overview zoom the same Blender models are pre-rendered into one small atlas.
// At street zoom only the ownership bar remains in the symbol layer. The transparent
// space above it preserves MapLibre picking, label collision and send-mode selection.
function modelIcon(status: string | ExpressionSpecification = 'model-hit'): ExpressionSpecification {
	return ['step', ['zoom'], ['get', 'icon'], modelZoom, status];
}

export async function loadBuildingArt(map: GameMap) {
	const controller = new AbortController();
	map.once('remove', () => controller.abort());
	const { data: atlas } = await map.loadImage(atlasUrl);
	if (controller.signal.aborted) return;
	map.addImage('model-hit', new ImageData(128, 128));

	function draw(g: CanvasRenderingContext2D, model: Model | null, side: Side, count: number, compact = false) {
		g.shadowColor = '#090d25bf';
		if (model) {
			const index = ids.get(model)!;
			const size = 128 * scaleOf(model);
			g.shadowBlur = 8;
			g.shadowOffsetY = 6;
			g.drawImage(atlas, index % 4 * 128, Math.floor(index / 4) * 128, 128, 128, 64 - size / 2, 61 - size / 2, size, size);
		}
		if (side === 'free') return;
		if (compact) {
			g.translate(64, 70);
			g.scale(0.67, 0.67);
			g.translate(-64, -64);
		}
		g.shadowBlur = 4;
		g.shadowOffsetY = 2;
		g.fillStyle = colors[side];
		const step = 72 / count;
		for (let i = 0; i < count; i++) {
			g.beginPath();
			g.roundRect(30 + i * step, 115, step - 4, 8, 4);
			g.fill();
		}
	}

	function image(model: Model | null, side: Side = 'free', count = 1, compact = false) {
		const name = 'clay:' + (model ?? 'status') + ':' + side + ':' + count + ':' + compact;
		if (!map.hasImage(name)) {
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 128;
			const g = canvas.getContext('2d')!;
			draw(g, model, side, count, compact);
			map.addImage(name, g.getImageData(0, 0, 128, 128));
		}
		return name;
	}

	let upload: ReturnType<typeof addModelLayer> | undefined;
	// Leave the Blender previews visible while the geometry loads or if it fails.
	async function loadMeshes() {
		const response = await fetch(meshUrl, { signal: controller.signal });
		if (!response.ok) throw Error('Building meshes unavailable');
		const meshes: Mesh[] = await response.json();
		if (controller.signal.aborted) return;
		if (meshes.length !== names.length || meshes.some((mesh, i) => mesh.name !== names[i])) {
			throw Error('Building mesh order does not match the atlas');
		}
		upload = addModelLayer(map, {
			id: 'clay-buildings', before: 'building-labels', models: meshes, marker: true,
			size: modelSize
		});
		refresh();
		map.setLayoutProperty('buildings', 'icon-image', modelIcon(['get', 'status']));
		for (const layer of ['ruins', 'airports']) map.setLayoutProperty(layer, 'icon-image', modelIcon());
	}

	function place(model: Model, lng: number, lat: number): ModelInstance {
		const p = MercatorCoordinate.fromLngLat([lng, lat]);
		return { x: p.x * WORLD, y: p.y * WORLD, model: ids.get(model)!, scale: scaleOf(model), angle: -0.53 };
	}

	let structures: ModelInstance[] = [];
	let airports: AirportRow[] = [];
	function refresh() {
		if (!upload || map.getZoom() < modelZoom) return;
		const bounds = map.getBounds();
		// Only the local terminals join the instanced draw, never the global airport list.
		const local = airports.filter(r => bounds.contains([r[5], r[4]])).map(r => place('airport', r[5], r[4]));
		upload([...structures, ...local]);
	}
	map.on('moveend', refresh);
	loadMeshes().catch(error => {
		if (!controller.signal.aborted) console.warn('Using building previews', error);
	});
	return {
		// Project the visible body above the ground point when ranking nearby taps.
		hitOffset(kind: string) {
			const z = map.getZoom();
			if (!upload || z < modelZoom) return 0;
			const scale = kind === 'wall' || kind === 'ruins' ? 0.67 : 1;
			return modelSize(z) * scale * Math.sin(map.getPitch() * Math.PI / 180);
		},
		airport: image('airport'),
		ruin: image('ruin'),
		setAirports(rows: AirportRow[]) {
			airports = rows;
			refresh();
		},
		update(buildings: Building[], ruins: Ruin[]) {
			structures = buildings.map(b => place(modelOf(b), b.lng, b.lat));
			for (const r of ruins) structures.push(place('ruin', r.lng, r.lat));
			refresh();
		},
		symbol(b: Building, myId: string | undefined, now: number) {
			const side = b.kind === 'market' ? 'market' : !b.owner ? 'free' : b.owner.id === myId ? 'mine' : 'theirs';
			const count = b.kind === 'business' ? businessStage(b.tickedAt, now)
				: b.kind === 'market' || b.kind === 'satellite' ? Math.max(1, Math.min(5, b.level)) : 1;
			const compact = b.kind === 'wall';
			return { icon: image(modelOf(b), side, count, compact), status: image(null, side, count, compact) };
		},
		drawCave(g: CanvasRenderingContext2D, side: Side) {
			draw(g, 'cave', side, 1);
		}
	};
}
