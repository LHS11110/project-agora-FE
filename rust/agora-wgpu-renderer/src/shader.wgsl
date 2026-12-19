struct CameraUniform {
    camera_x: f32,
    camera_y: f32,
    camera_scale: f32,
    _pad0: f32,
    viewport_width: f32,
    viewport_height: f32,
    _pad1: f32,
    _pad2: f32,
    // Per move group (lib.rs MOVE_GROUPS): world-pixel offset, scale, opacity.
    groups: array<vec4<f32>, 64>,
    // Per move group: clockwise turn about each object's centre, radians, four to a vector.
    turns: array<vec4<f32>, 16>,
};

@group(0) @binding(0)
var<uniform> camera: CameraUniform;

@group(1) @binding(0)
var sprite_texture: texture_2d<f32>;
@group(1) @binding(1)
var sprite_sampler: sampler;

struct InstanceInput {
    @location(0) center: vec2<f32>,
    @location(1) offset: vec2<f32>,
    @location(2) size: vec2<f32>,
    @location(3) uv_min: vec2<f32>,
    @location(4) uv_max: vec2<f32>,
    @location(5) rotation: f32,
    @location(6) tint: u32,
};

struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) tint: vec4<f32>,
    @location(2) @interpolate(flat) uv_bounds: vec4<f32>,
};

@vertex
fn vs_main(
    @builtin(vertex_index) vertex_index: u32,
    instance: InstanceInput,
) -> VertexOutput {
    let ndc_scale = vec2<f32>(
        2.0 / max(1.0, camera.viewport_width),
        2.0 / max(1.0, camera.viewport_height),
    );
    let group_id = (instance.tint >> 24u) & 0x3fu;
    let group = camera.groups[group_id];
    let angle = instance.rotation + camera.turns[group_id >> 2u][group_id & 3u];
    let world_center = instance.center + group.xy;
    let screen_center = world_center * camera.camera_scale + vec2<f32>(camera.camera_x, camera.camera_y);
    let ndc_center = vec2<f32>(
        screen_center.x * ndc_scale.x - 1.0,
        1.0 - screen_center.y * ndc_scale.y,
    );
    let box_center = instance.offset + instance.size * 0.5;
    let half_diag = (length(box_center) + length(instance.size) * 0.5) * camera.camera_scale * max(group.z, 1.0);
    let cull_margin = vec2<f32>(half_diag * ndc_scale.x, half_diag * ndc_scale.y);

    var out: VertexOutput;
    if (ndc_center.x + cull_margin.x < -1.0 || ndc_center.x - cull_margin.x > 1.0 ||
        ndc_center.y + cull_margin.y < -1.0 || ndc_center.y - cull_margin.y > 1.0) {
        out.clip_position = vec4<f32>(2.0, 2.0, 0.0, 1.0);
        out.uv = vec2<f32>(0.0, 0.0);
        out.tint = vec4<f32>(0.0, 0.0, 0.0, 0.0);
        out.uv_bounds = vec4<f32>(0.0, 0.0, 0.0, 0.0);
        return out;
    }

    var corner: vec2<f32>;
    switch vertex_index {
        case 0u: { corner = vec2<f32>(0.0, 0.0); }
        case 1u: { corner = vec2<f32>(1.0, 0.0); }
        case 2u: { corner = vec2<f32>(0.0, 1.0); }
        case 3u: { corner = vec2<f32>(0.0, 1.0); }
        case 4u: { corner = vec2<f32>(1.0, 0.0); }
        default: { corner = vec2<f32>(1.0, 1.0); }
    }

    let local = (instance.offset + corner * instance.size) * group.z;
    var rotated = local;
    if (angle != 0.0) {
        let c = cos(angle);
        let s = sin(angle);
        rotated = vec2<f32>(
            local.x * c - local.y * s,
            local.x * s + local.y * c,
        );
    }
    let screen = (world_center + rotated) * camera.camera_scale + vec2<f32>(camera.camera_x, camera.camera_y);
    let ndc = vec2<f32>(
        screen.x * ndc_scale.x - 1.0,
        1.0 - screen.y * ndc_scale.y,
    );

    let r = f32((instance.tint >> 16u) & 0xffu) / 255.0;
    let g = f32((instance.tint >> 8u) & 0xffu) / 255.0;
    let b = f32(instance.tint & 0xffu) / 255.0;

    out.clip_position = vec4<f32>(ndc, 0.0, 1.0);
    out.uv = mix(instance.uv_min, instance.uv_max, corner);
    out.tint = vec4<f32>(r, g, b, group.w);
    out.uv_bounds = vec4<f32>(min(instance.uv_min, instance.uv_max), max(instance.uv_min, instance.uv_max));
    return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    // Zoomed out, one pixel covers many texels: a single sample skips most of them, and
    // thin lines and text shimmer whenever the sampling position changes. Average a
    // grid that covers the pixel instead (each bilinear sample spans two texels).
    let dx = dpdx(in.uv);
    let dy = dpdy(in.uv);
    let dims = vec2<f32>(textureDimensions(sprite_texture));
    let texels = max(length(dx * dims), length(dy * dims));
    var tex: vec4<f32>;
    if (texels <= 1.5) {
        tex = textureSampleLevel(sprite_texture, sprite_sampler, in.uv, 0.0);
    } else {
        let n = i32(clamp(ceil(texels * 0.5), 2.0, 4.0));
        var sum = vec4<f32>(0.0);
        for (var i = 0; i < n; i++) {
            for (var j = 0; j < n; j++) {
                let offset = (vec2<f32>(f32(i), f32(j)) + 0.5) / f32(n) - 0.5;
                let uv = clamp(in.uv + dx * offset.x + dy * offset.y, in.uv_bounds.xy, in.uv_bounds.zw);
                sum += textureSampleLevel(sprite_texture, sprite_sampler, uv, 0.0);
            }
        }
        tex = sum / f32(n * n);
    }
    // Premultiplied: opacity scales every channel.
    return vec4<f32>(tex.rgb * in.tint.rgb, tex.a) * in.tint.a;
}

struct MeshOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) color: vec4<f32>,
};

// Ink strokes: world-space triangles with a premultiplied vertex color.
@vertex
fn vs_mesh(@location(0) position: vec2<f32>, @location(1) color: vec4<f32>, @location(2) group_id: u32) -> MeshOutput {
    let group = camera.groups[group_id];
    let screen = (position + group.xy) * camera.camera_scale + vec2<f32>(camera.camera_x, camera.camera_y);
    var out: MeshOutput;
    out.clip_position = vec4<f32>(
        screen.x * 2.0 / max(1.0, camera.viewport_width) - 1.0,
        1.0 - screen.y * 2.0 / max(1.0, camera.viewport_height),
        0.0,
        1.0,
    );
    out.color = color * group.w;
    return out;
}

@fragment
fn fs_mesh(in: MeshOutput) -> @location(0) vec4<f32> {
    return in.color;
}
