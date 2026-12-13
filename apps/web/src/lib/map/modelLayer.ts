import type { CustomLayerInterface, Map } from 'maplibre-gl';

export type Mesh = { name: string; vertices: number[]; indices: number[] };
export type ModelInstance = { x: number; y: number; model: number; scale: number; angle: number };
// Four CSS pixels per grid unit at z16.
export const WORLD = 128 * 2 ** 16;

// The models use Blender's Z-up axes. Mercator Y runs south, so flip Y after rotation.
const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 clay;
layout(location=3) in vec4 instance;
uniform mat4 projection;
uniform float size;
uniform bool marker;
out vec3 n;
out vec3 color;
void main() {
	vec2 spin = instance.zw;
	mat2 turn = mat2(spin.x, -spin.y, -spin.y, -spin.x);
	vec3 p = vec3(turn * position.xy, length(spin) * position.z);
	vec4 anchor = projection * vec4(instance.xy, 0., 1.);
	if (marker) {
		// Scale about the Blender ground origin. The base and shadow stay
		// on the same geographic point at every pitch, bearing and zoom.
		gl_Position = anchor + projection * vec4(p * (size * anchor.w), 0.);
		// Reserve the front of the depth range for gameplay above OSM roofs.
		gl_Position.z *= .35;
	} else {
		gl_Position = anchor + projection * vec4(p * size, 0.);
	}
	n = vec3(turn * normal.xy, length(spin) * normal.z);
	color = clay;
	// For the contact shadow, interpolate local coordinates across a ground quad.
	if (clay.r < 0.) n = position;
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 n;
in vec3 color;
uniform bool marker;
out vec4 pixel;
void main() {
	if (color.r < 0.) {
		float shade = .48 * (1. - smoothstep(.1, 1.4, length(n.xy)));
		pixel = vec4(vec3(.025, .045, .1) * shade, shade);
		return;
	}
	if (color.r > 1.) {
		pixel = vec4(color - vec3(2., 0., 0.), 1.);
		return;
	}
	vec3 N = normalize(n);
	vec3 light = marker ? vec3(-.32, .57, .77) : vec3(-.62, -.4, .72);
	float key = dot(N, normalize(light));
	float wrap = smoothstep(-.65, .92, key);
	float rim = max(0., dot(N, normalize(vec3(.6, -.75, .28))));
	vec3 ambient = marker ? vec3(.55,.54,.65) : vec3(.23,.37,.53);
	vec3 lit = color * mix(ambient, vec3(.95,.95,.88), wrap);
	lit += vec3(.08,.11,.13) * pow(rim, 4.) + .10 * pow(max(key, 0.), 8.);
	pixel = vec4(lit, 1.);
}`;

function createRenderer(gl: WebGL2RenderingContext, models: Mesh[], marker: boolean) {
	const program = gl.createProgram()!;
	for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
		const shader = gl.createShader(type)!;
		gl.shaderSource(shader, code);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
		gl.deleteShader(shader);
	}
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		const log = gl.getProgramInfoLog(program);
		gl.deleteProgram(program);
		throw Error('Clay shaders: ' + log);
	}
	const projection = gl.getUniformLocation(program, 'projection');
	const isMarker = gl.getUniformLocation(program, 'marker');
	const size = gl.getUniformLocation(program, 'size');
	const vao = gl.createVertexArray();
	const geometry = gl.createBuffer();
	const elements = gl.createBuffer();
	const instances = gl.createBuffer();
	gl.bindVertexArray(vao);

	// One shared indexed mesh buffer, starting with a quad for all contact shadows.
	const vertices = [[-1.4, -1.4], [1.4, -1.4], [1.4, 1.4], [-1.4, 1.4]].flatMap(
		([x, y]) => [x, y, 0, 0, 0, 1, -1, 0, 0]
	);
	const indices = [0, 1, 2, 0, 2, 3];
	const ranges = models.map(model => {
		const base = vertices.length / 9;
		const offset = indices.length * 2;
		for (const v of model.vertices) vertices.push(v);
		for (const index of model.indices) indices.push(base + index);
		return { offset, count: model.indices.length };
	});
	gl.bindBuffer(gl.ARRAY_BUFFER, geometry);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
	for (let i = 0; i < 3; i++) {
		gl.enableVertexAttribArray(i);
		gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
	}
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
	gl.enableVertexAttribArray(3);
	gl.vertexAttribDivisor(3, 1);
	gl.bindVertexArray(null);

	let previous: Float32Array | undefined;
	return {
		draw(matrix: Float32Array, scale: number, data: Float32Array, counts: number[]) {
			gl.useProgram(program);
			gl.bindVertexArray(vao);
			gl.bindBuffer(gl.ARRAY_BUFFER, instances);
			if (data !== previous) {
				gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
				previous = data;
			}
			gl.uniformMatrix4fv(projection, false, matrix);
			gl.uniform1i(isMarker, marker ? 1 : 0);
			gl.uniform1f(size, scale);
			gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 16, 0);
			gl.depthMask(false);
			gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, data.length / 4);
			gl.depthMask(true);
			let start = 0;
			for (let i = 0; i < ranges.length; i++) {
				if (!counts[i]) continue;
				gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 16, start * 16);
				gl.drawElementsInstanced(gl.TRIANGLES, ranges[i].count, gl.UNSIGNED_SHORT, ranges[i].offset, counts[i]);
				start += counts[i];
			}
			gl.bindVertexArray(null);
		},
		dispose() {
			gl.deleteVertexArray(vao);
			gl.deleteBuffer(geometry);
			gl.deleteBuffer(elements);
			gl.deleteBuffer(instances);
			gl.deleteProgram(program);
		}
	};
}

export function addModelLayer(map: Map, options: {
	id: string;
	before: string;
	models: Mesh[];
	marker: boolean;
	size: (zoom: number) => number;
}) {
	const { id, before, models, marker } = options;
	let renderer: ReturnType<typeof createRenderer> | undefined;
	let originX = 0, originY = 0;
	let data = new Float32Array(0);
	const counts = models.map(() => 0);
	const projection = new Float32Array(16);
	const layer: CustomLayerInterface = {
		id, type: 'custom', renderingMode: '3d',
		render(gl, { defaultProjectionData }) {
			const zoom = map.getZoom();
			let scale = options.size(zoom);
			if (!data.length || scale <= 0) return;
			renderer ??= createRenderer(gl, models, marker);
			// Apply the local origin in double precision before uploading to WebGL.
			// At street zoom, absolute float32 Mercator coordinates jitter by several pixels.
			const m = defaultProjectionData.mainMatrix;
			for (let i = 0; i < 12; i++) projection[i] = m[i] / WORLD;
			for (let i = 0; i < 4; i++) projection[12 + i] = m[12 + i] + (m[i] * originX + m[i + 4] * originY) / WORLD;
			if (marker) {
				// Convert the requested CSS pixels per model unit to projection units.
				scale *= 2 / (Math.max(1, map.getCanvas().clientHeight) * Math.hypot(projection[1], projection[5], projection[9]));
			}
			renderer.draw(projection, scale, data, counts);
		},
		onRemove() {
			renderer?.dispose();
			renderer = undefined;
		}
	};
	map.addLayer(layer, before);
	map.on('webglcontextrestored', () => {
		renderer = undefined;
		if (!map.getLayer(layer.id)) map.addLayer(layer, before);
	});
	return (items: ModelInstance[]) => {
		originX = items[0]?.x ?? 0;
		originY = items[0]?.y ?? 0;
		counts.fill(0);
		data = new Float32Array(items.length * 4);
		items.sort((a, b) => a.model - b.model);
		items.forEach(({ x, y, model, scale, angle }, i) => {
			counts[model]++;
			data.set([x - originX, y - originY, scale * Math.cos(angle), scale * Math.sin(angle)], i * 4);
		});
		map.triggerRepaint();
	};
}
