"""Optional offline product photography from the validated STEP mesh, Blender 4.5 LTS."""

import math
import os
import sys
from pathlib import Path

import bpy
from mathutils import Vector

from .parts import PACKS

ROOT = Path(os.environ["MM_ART"])
METALS = {
    "45 钢": ((0.385, 0.424, 0.48, 1), 0.285),
    "H62 黄铜": ((0.90, 0.55, 0.172, 1), 0.255),
    "6061-T6": ((0.635, 0.688, 0.754, 1), 0.302),
    "304 不锈钢": ((0.525, 0.58, 0.66, 1), 0.232),
}


def look(obj, point):
    obj.rotation_euler = (point - obj.location).to_track_quat("-Z", "Y").to_euler()


def box_light(name, position, size, ratio, energy, color, target):
    light = bpy.data.lights.new(name, "AREA")
    light.shape = "RECTANGLE"
    light.size = size
    light.size_y = size * ratio
    light.energy = energy
    light.color = color
    obj = bpy.data.objects.new(name, light)
    bpy.context.collection.objects.link(obj)
    obj.location = position
    look(obj, target)


def finish(color, roughness, metal):
    m = bpy.data.materials.new("Satin")
    m.use_nodes = True
    tree = m.node_tree
    p = tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = color
    p.inputs["Roughness"].default_value = roughness
    p.inputs["Metallic"].default_value = metal
    if metal:
        # Fine tool finish, shading only. CAD dimensions remain untouched.
        grain = tree.nodes.new("ShaderNodeTexNoise")
        grain.inputs["Scale"].default_value = 235
        grain.inputs["Detail"].default_value = 2
        mapping = tree.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (0.14, 1, 1)
        coord = tree.nodes.new("ShaderNodeTexCoord")
        tree.links.new(coord.outputs["Generated"], mapping.inputs["Vector"])
        tree.links.new(mapping.outputs["Vector"], grain.inputs["Vector"])
        bump = tree.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.20
        bump.inputs["Distance"].default_value = 0.0021
        tree.links.new(grain.outputs["Fac"], bump.inputs["Height"])
        tree.links.new(bump.outputs["Normal"], p.inputs["Normal"])
        p.inputs["Anisotropic"].default_value = 0.19
    return m


def render(p, w=1350):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24 if w > 900 else 8
    scene.cycles.use_denoising = True
    scene.render.threads_mode = "FIXED"
    scene.render.threads = min(14, os.cpu_count() or 2)
    scene.render.resolution_x = w
    scene.render.resolution_y = 2 * w // 3
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.quality = 96
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    world = bpy.data.worlds.new("Studio")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.28, 0.31, 0.365, 1)
    bg.inputs["Strength"].default_value = 0.6
    folder = ROOT / p.key
    bpy.ops.wm.stl_import(
        filepath=str(folder / "render.stl"),
        global_scale=0.025,
        forward_axis="Y",
        up_axis="Z",
        use_mesh_validate=True,
    )
    part = bpy.context.object
    if p.family == "Z":
        part.rotation_euler.y = math.atan((p.diameter - p.profile[-1][1]) / 2 / (p.length - p.profile[0][0]))
    bpy.context.view_layer.update()
    pts = [part.matrix_world @ v.co for v in part.data.vertices]
    part.location.z += 0.001 - min(v.z for v in pts)
    smooth = math.radians(28)
    bpy.ops.object.shade_smooth_by_angle(angle=smooth)
    bevel = part.modifiers.new("Glints", "BEVEL")
    bevel.width = 0.007
    bevel.segments = 4
    bevel.limit_method = "ANGLE"
    bevel.angle_limit = smooth
    bevel.use_clamp_overlap = False
    bevel.harden_normals = True
    mod = part.modifiers.new("Cut faces", "WEIGHTED_NORMAL")
    mod.keep_sharp = True
    color, roughness = METALS[p.material]
    part.data.materials.append(finish(color, roughness, 0.945))
    bpy.context.view_layer.update()
    pts = [part.matrix_world @ v.co for v in part.data.vertices]
    focus = Vector((0, 0, max(v.z for v in pts) / 2))
    bpy.ops.mesh.primitive_plane_add(size=100)
    floor = bpy.context.object
    stage = finish((0.57, 0.615, 0.68, 1), 0.57, 0.035)
    floor.data.materials.append(stage)
    tree = stage.node_tree
    gloss = tree.nodes.new("ShaderNodeLightPath")
    mixer = tree.nodes.new("ShaderNodeMixRGB")
    mixer.inputs[1].default_value = (0.64, 0.68, 0.73, 1)
    mixer.inputs[2].default_value = (0.075, 0.082, 0.09, 1)
    tree.links.new(gloss.outputs["Is Glossy Ray"], mixer.inputs[0])
    tree.links.new(mixer.outputs["Color"], tree.nodes["Principled BSDF"].inputs["Base Color"])
    box_light("Key", (-3, -4, 6), 4.2, 0.72, 684, (1, 0.945, 0.87), focus)
    box_light("Side", (4, 1, 3.8), 1.6, 2.3, 300, (0.83, 0.915, 1), focus)
    box_light("Strip", (-2.4, 4, 3.55), 4, 0.16, 90, (0.88, 0.94, 1), focus)
    box_light("Card", (-4, 0.5, 1.1), 1, 3.5, 115, (1, 0.972, 0.94), focus)
    box_light("Front", (1, -4, 0.65), 1.4, 0.68, 45, (0.91, 0.94, 1), focus)
    camera = bpy.data.cameras.new("Catalogue")
    camera.type = "ORTHO"
    scene.camera = cam = bpy.data.objects.new("Catalogue", camera)
    bpy.context.collection.objects.link(cam)
    cam.location = focus + Vector((4.3, -7, 4.15 if p.family in "TZ" else 6.25))
    look(cam, focus)
    bpy.context.view_layer.update()
    projected = [cam.matrix_world.inverted() @ pt for pt in pts]
    left, bottom = [min(pt[i] for pt in projected) for i in (0, 1)]
    right, top = [max(pt[i] for pt in projected) for i in (0, 1)]
    camera.ortho_scale = max((right - left) * 1.22, (top - bottom) * 1.86)
    cam.location += cam.rotation_euler.to_matrix() @ Vector(
        ((left + right) / 2, (bottom + top) / 2 - camera.ortho_scale * 0.016, 0)
    )
    scene.render.filepath = str(folder / ((p.key if w > 900 else "proof") + ".jpg"))
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    for design in PACKS:
        if len(sys.argv) == 1 or design.key in sys.argv[1:]:
            render(design, int(os.environ.get("MM_WIDTH", "1350")))
