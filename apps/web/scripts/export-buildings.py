"""Run from the repo root with blender -b 'art/Clay Buildings.blend' -P apps/web/scripts/export-buildings.py.

The named root empties group editable parts. Their local origin is the ground
anchor. Export one mesh per building plus an overview atlas in the same order.
"""
import json
from pathlib import Path
import bpy
from mathutils import Vector

target = Path(__file__).resolve().parent.parent / 'src/lib/map'
scene = bpy.context.scene
names = json.loads(target.joinpath('buildingNames.json').read_text())
roots = [bpy.data.objects[name] for name in names]


def export(root, graph):
    vertices, indices, seen = [], [], {}
    for obj in root.children:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.data
        transform = root.matrix_world.inverted() @ obj.matrix_world
        normal_matrix = transform.to_3x3().inverted().transposed()
        material = obj.active_material
        color = material.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value
        rgb = [1.055*c**(1/2.4)-.055 if c > .0031308 else 12.92*c for c in color[:3]]
        # Values above 1 distinguish self-lit glass and lamps in the shared shader.
        if material.get('glow'):
            rgb[0] += 2
        normals = mesh.corner_normals
        for tri in mesh.loop_triangles:
            for i in tri.loops:
                p = transform @ mesh.vertices[mesh.loops[i].vertex_index].co
                n = (normal_matrix @ normals[i].vector).normalized()
                v = tuple(round(x, 3) for x in (*p, *n, *rgb))
                if v not in seen:
                    seen[v] = len(seen)
                    vertices.extend(v)
                indices.append(seen[v])
    # A map location is the ground contact point. Enforce this for edited meshes too.
    floor = min(vertices[2::9])
    for i in range(2, len(vertices), 9):
        vertices[i] = round(vertices[i] - floor, 3)
    print(root.name, len(seen), 'vertices', len(indices)//3, 'triangles')
    return dict(name=root.name, vertices=vertices, indices=indices)


# Reduce bevel tessellation for the map. Studio and thumbnail renders keep full detail.
bevels = [m for root in roots for o in root.children for m in o.modifiers if m.type == 'BEVEL']
segments = [m.segments for m in bevels]
for modifier in bevels:
    modifier.segments = 1
graph = bpy.context.evaluated_depsgraph_get()
models = [export(root, graph) for root in roots]
target.joinpath('buildings.json').write_text(json.dumps(models, separators=(',', ':')) + '\n')

# One transparent atlas, 4 columns of 128px tiles. Move rows along the camera's up axis.
for modifier, original in zip(bevels, segments):
    modifier.segments = original
camera = scene.camera
cell = 4.25
up = camera.rotation_euler.to_matrix() @ Vector((0, 1, 0))
for i, root in enumerate(roots):
    root.location = Vector(((i%4 - 1.5)*cell, 0, 0)) + (1.5 - i//4)*cell*up
for obj in scene.objects:
    if obj.type == 'MESH' and obj.parent is None:
        obj.hide_render = True
camera.data.ortho_scale = 4*cell
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = 512
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.quality = 94
scene.render.image_settings.color_mode = 'RGBA'
scene.render.filepath = str(target / 'buildings.webp')
bpy.ops.render.render(write_still=True)
