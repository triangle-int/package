"""From the repo root, run blender -b 'art/Clay Trees.blend' -P apps/web/scripts/export-trees.py.

Each tree is an empty with smooth mesh children and one clay material per part.
Keep the root at ground level. Export the control cages without studio subdivisions.
"""
import json
from math import cos, sin, sqrt
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def occlusion(tree, p, normal):
    """Bake soft creases between overlapping clay shapes into the vertex color."""
    blocked = 0
    for i in range(64):
        z = (i + .5) / 32 - 1
        r = sqrt(1 - z*z)
        ray = Vector((r*cos(i*2.4), r*sin(i*2.4), z))
        weight = normal.dot(ray)
        if weight <= 0:
            continue
        distance = tree.ray_cast(p + normal*.02, ray, .72)[3]
        if distance is not None:
            blocked += weight * (1 - distance/.72)
    return 1 - min(.43, blocked/26)


def export(root):
    positions, normals, colors, triangles = [], [], [], []
    for obj in root.children:
        mesh = obj.data
        transform = root.matrix_world.inverted() @ obj.matrix_world
        normal_matrix = transform.to_3x3().inverted().transposed()
        color = obj.active_material.diffuse_color
        srgb = [1.055*c**(1/2.4)-.055 if c > .0031308 else 12.92*c for c in color[:3]]
        offset = len(positions)
        for vertex in mesh.vertices:
            positions.append(transform @ vertex.co)
            normals.append((normal_matrix @ vertex.normal).normalized())
            colors.append(srgb)
        for tri in mesh.loop_triangles:
            triangles.append([offset + i for i in tri.vertices])
    bvh = BVHTree.FromPolygons(positions, triangles, all_triangles=True)
    vertices = []
    for p, n, rgb in zip(positions, normals, colors):
        ao = occlusion(bvh, p, n)
        vertices.extend(round(v, 3) for v in (*p, *n, *(v * ao for v in rgb)))
    print(root.name, len(positions), 'vertices,', len(triangles), 'triangles')
    return dict(name=root.name, vertices=vertices, indices=[i for tri in triangles for i in tri])


models = [export(bpy.data.objects[name]) for name in ('Fir', 'Oak', 'Cypress', 'Maple')]
target = Path(__file__).resolve().parent.parent / 'src/lib/map/trees.json'
target.write_text(json.dumps(models, separators=(',', ':')) + '\n')
