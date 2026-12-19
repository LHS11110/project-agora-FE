use bytemuck::{Pod, Zeroable};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}};
use lyon_tessellation::{BuffersBuilder, FillOptions, FillRule, FillTessellator, FillVertex, VertexBuffers, math::point, path::Path};
use wasm_bindgen::prelude::*;
use web_sys::{HtmlCanvasElement, OffscreenCanvas, ImageBitmap};

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
struct CameraUniform {
    camera_x: f32,
    camera_y: f32,
    camera_scale: f32,
    _pad0: f32,
    viewport_width: f32,
    viewport_height: f32,
    _pad1: f32,
    _pad2: f32,
    /// Per group: world-pixel offset x, y, scale about each object's centre, opacity.
    /// Group 0 never moves.
    groups: [[f32; 4]; MOVE_GROUPS],
    /// Per group: clockwise turn about each object's centre, in radians.
    turns: [f32; MOVE_GROUPS],
}

/// Objects moving together (one drag, someone else's drag, a commit easing in, one
/// animation) share one offset: an instance names its group in bits 24..29 of its
/// tint, an ink mesh in its batch count (1 + group). Moving any number of them costs
/// one uniform write.
const MOVE_GROUPS: usize = 64;

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct SpriteInstance {
    pub center: [f32; 2],
    pub offset: [f32; 2],
    pub size: [f32; 2],
    pub uv_min: [f32; 2],
    pub uv_max: [f32; 2],
    pub rotation: f32,
    pub tint: u32,
}

struct TextureEntry {
    texture: wgpu::Texture,
    bind_group: wgpu::BindGroup,
    width: u32,
    height: u32,
}

/// A batch whose texture id carries this bit draws one ink mesh: `start` is its id.
const MESH_BATCH: u32 = 0x8000_0000;
const MSAA_SAMPLES: u32 = 4;
/// Beyond this surface size a 4x target costs more memory than its edges are worth.
const MSAA_MAX_PIXELS: u64 = 16_000_000;
const TESSELLATION_TOLERANCE: f32 = 0.03;

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
struct MeshVertex {
    position: [f32; 2],
    /// Premultiplied RGBA8.
    color: u32,
}

/// Where one stroke lives in the shared vertex and index buffers.
#[derive(Clone, Copy)]
struct MeshEntry {
    vertex_start: u32,
    vertex_count: u32,
    index_start: u32,
    index_count: u32,
}

struct PipelineSet {
    sprite: wgpu::RenderPipeline,
    mesh: wgpu::RenderPipeline,
}

/// A growable GPU buffer of fixed-size elements, appended to and compacted.
struct Arena {
    buffer: wgpu::Buffer,
    label: &'static str,
    usage: wgpu::BufferUsages,
    stride: u64,
    capacity: u32,
    used: u32,
    live: u32,
}

impl Arena {
    fn allocate(device: &wgpu::Device, label: &'static str, usage: wgpu::BufferUsages, stride: u64, capacity: u32) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label),
            size: stride * capacity as u64,
            usage: usage | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        })
    }
    fn new(device: &wgpu::Device, label: &'static str, stride: u64, usage: wgpu::BufferUsages) -> Self {
        let capacity = 1024;
        Arena { buffer: Self::allocate(device, label, usage, stride, capacity), label, usage, stride, capacity, used: 0, live: 0 }
    }
    fn fits(&self, count: u32) -> bool { self.used + count <= self.capacity }
}

#[derive(Clone, Copy)]
struct DrawBatch {
    tex_id: u32,
    start: u32,
    count: u32,
}

/// Draw state of one depth layer. Layers share a device, surface and textures;
/// only the instance buffer and batches differ between them.
struct SceneState {
    instance_buffer: wgpu::Buffer,
    instance_capacity: usize,
    cached_batches: Vec<DrawBatch>,
    cached_bundle: Option<wgpu::RenderBundle>,
    bundle_samples: u32,
}

#[wasm_bindgen]
pub struct WgpuCanvasRenderer {
    active_scene: u32,
    saved_scenes: HashMap<u32, SceneState>,
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    pipelines: PipelineSet,
    msaa_pipelines: Option<PipelineSet>,
    msaa_target: Option<(wgpu::TextureView, u32, u32)>,
    meshes: HashMap<u32, MeshEntry>,
    mesh_vertices: Arena,
    mesh_indices: Arena,
    camera_buffer: wgpu::Buffer,
    camera_bind_group: wgpu::BindGroup,
    texture_bind_group_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    instance_buffer: wgpu::Buffer,
    instance_capacity: usize,
    textures: HashMap<u32, TextureEntry>,
    cached_batches: Vec<DrawBatch>,
    cached_bundle: Option<wgpu::RenderBundle>,
    bundle_samples: u32,
    backend_name: String,
    adapter_description: String,
    width: u32,
    height: u32,
    groups: [[f32; 4]; MOVE_GROUPS],
    turns: [f32; MOVE_GROUPS],
    group_index: wgpu::Buffer,
    device_failed: Arc<AtomicBool>,
    error_message: Arc<Mutex<Option<String>>>,
}

async fn try_init_backend(
    canvas: &JsValue,
    backends: wgpu::Backends,
) -> Result<(wgpu::Surface<'static>, wgpu::Adapter, wgpu::Device, wgpu::Queue), String> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
        backends,
        ..wgpu::InstanceDescriptor::new_without_display_handle()
    });
    let target = if let Some(html) = canvas.dyn_ref::<HtmlCanvasElement>() {
        wgpu::SurfaceTarget::Canvas(html.clone())
    } else if let Some(offscreen) = canvas.dyn_ref::<OffscreenCanvas>() {
        wgpu::SurfaceTarget::OffscreenCanvas(offscreen.clone())
    } else { return Err("unsupported canvas".to_string()); };
    let surface = instance
        .create_surface(target)
        .map_err(|e| format!("surface error: {e}"))?;
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: Some(&surface),
            force_fallback_adapter: false,
            apply_limit_buckets: false,
        })
        .await
        .map_err(|e| format!("no suitable GPU adapter: {e}"))?;

    let info = adapter.get_info();
    let lower_name = format!("{} {} {:?}", info.name, info.driver, info.device_type).to_lowercase();
    if info.device_type == wgpu::DeviceType::Cpu
        || lower_name.contains("swiftshader")
        || lower_name.contains("llvmpipe")
        || lower_name.contains("softpipe")
        || lower_name.contains("software")
    {
        return Err("software adapter rejected".to_string());
    }

    let required_limits = wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());
    let (device, queue) = adapter
        .request_device(
            &wgpu::DeviceDescriptor {
                label: Some("agora-wgpu-device"),
                required_features: wgpu::Features::empty(),
                required_limits,
                memory_hints: wgpu::MemoryHints::Performance,
                ..Default::default()
            },
        )
        .await
        .map_err(|e| format!("device error: {e}"))?;

    Ok((surface, adapter, device, queue))
}

#[wasm_bindgen]
impl WgpuCanvasRenderer {
    pub async fn create(
        canvas: JsValue,
        width: u32,
        height: u32,
        prefer_webgl: bool,
    ) -> Result<WgpuCanvasRenderer, JsValue> {
        let width = width.max(1);
        let height = height.max(1);
        if let Some(html) = canvas.dyn_ref::<HtmlCanvasElement>() {
            html.set_width(width); html.set_height(height);
        } else if let Some(offscreen) = canvas.dyn_ref::<OffscreenCanvas>() {
            offscreen.set_width(width); offscreen.set_height(height);
        } else { return Err(JsValue::from_str("unsupported canvas")); }

        let order = if prefer_webgl {
            [wgpu::Backends::GL, wgpu::Backends::BROWSER_WEBGPU]
        } else {
            [wgpu::Backends::BROWSER_WEBGPU, wgpu::Backends::GL]
        };

        let mut init_result = None;
        let mut last_err = String::new();
        for backend in order {
            match try_init_backend(&canvas, backend).await {
                Ok(ok) => {
                    init_result = Some(ok);
                    break;
                }
                Err(err) => {
                    last_err = err;
                }
            }
        }

        let (surface, adapter, device, queue) =
            init_result.ok_or_else(|| JsValue::from_str(&last_err))?;

        let info = adapter.get_info();
        let backend_name = match info.backend {
            wgpu::Backend::BrowserWebGpu => "webgpu".to_string(),
            _ => "webgl".to_string(),
        };
        let adapter_description = if info.name.is_empty() {
            format!("{:?}", info.backend)
        } else {
            info.name.clone()
        };

        let caps = surface.get_capabilities(&adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.remove_srgb_suffix() == *f)
            .or_else(|| caps.formats.first().copied())
            .ok_or_else(|| JsValue::from_str("no surface format"))?;

        let alpha_mode = if caps
            .alpha_modes
            .contains(&wgpu::CompositeAlphaMode::PreMultiplied)
        {
            wgpu::CompositeAlphaMode::PreMultiplied
        } else {
            caps.alpha_modes
                .first()
                .copied()
                .unwrap_or(wgpu::CompositeAlphaMode::Auto)
        };

        let max_dim = device.limits().max_texture_dimension_2d.max(1);
        let clamped_w = width.min(max_dim);
        let clamped_h = height.min(max_dim);

        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            color_space: wgpu::SurfaceColorSpace::Auto,
            width: clamped_w,
            height: clamped_h,
            present_mode: wgpu::PresentMode::AutoNoVsync,
            alpha_mode,
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &config);

        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("agora-wgpu-sprite-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader.wgsl").into()),
        });

        let camera_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("agora-camera-buffer"),
            size: std::mem::size_of::<CameraUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let camera_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("agora-camera-bgl"),
                entries: &[wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                }],
            });

        let camera_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("agora-camera-bg"),
            layout: &camera_bind_group_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: camera_buffer.as_entire_binding(),
            }],
        });

        let texture_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("agora-texture-bgl"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            multisampled: false,
                            view_dimension: wgpu::TextureViewDimension::D2,
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("agora-sprite-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Nearest,
            ..Default::default()
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("agora-pipeline-layout"),
            bind_group_layouts: &[Some(&camera_bind_group_layout), Some(&texture_bind_group_layout)],
            immediate_size: 0,
        });

        let instance_layout = wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<SpriteInstance>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &[
                wgpu::VertexAttribute {
                    offset: 0,
                    shader_location: 0,
                    format: wgpu::VertexFormat::Float32x2,
                },
                wgpu::VertexAttribute {
                    offset: 8,
                    shader_location: 1,
                    format: wgpu::VertexFormat::Float32x2,
                },
                wgpu::VertexAttribute {
                    offset: 16,
                    shader_location: 2,
                    format: wgpu::VertexFormat::Float32x2,
                },
                wgpu::VertexAttribute {
                    offset: 24,
                    shader_location: 3,
                    format: wgpu::VertexFormat::Float32x2,
                },
                wgpu::VertexAttribute {
                    offset: 32,
                    shader_location: 4,
                    format: wgpu::VertexFormat::Float32x2,
                },
                wgpu::VertexAttribute {
                    offset: 40,
                    shader_location: 5,
                    format: wgpu::VertexFormat::Float32,
                },
                wgpu::VertexAttribute {
                    offset: 44,
                    shader_location: 6,
                    format: wgpu::VertexFormat::Uint32,
                },
            ],
        };

        let mesh_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("agora-mesh-layout"),
            bind_group_layouts: &[Some(&camera_bind_group_layout)],
            immediate_size: 0,
        });
        let mesh_vertex_layout = wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<MeshVertex>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &[
                wgpu::VertexAttribute { offset: 0, shader_location: 0, format: wgpu::VertexFormat::Float32x2 },
                wgpu::VertexAttribute { offset: 8, shader_location: 1, format: wgpu::VertexFormat::Unorm8x4 },
            ],
        };
        // One u32 per group, 0..MOVE_GROUPS: a mesh draw binds the one for its group.
        let mesh_group_layout = wgpu::VertexBufferLayout {
            array_stride: 4,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &[wgpu::VertexAttribute { offset: 0, shader_location: 2, format: wgpu::VertexFormat::Uint32 }],
        };
        let group_index = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("agora-move-groups"),
            size: (MOVE_GROUPS * 4) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(&group_index, 0, bytemuck::cast_slice(&std::array::from_fn::<u32, MOVE_GROUPS, _>(|i| i as u32)));
        // Sprites have their own antialiased edges; tessellated ink does not. A layer
        // holding ink is rendered multisampled when the surface format allows it.
        let msaa_supported = adapter
            .get_texture_format_features(format)
            .flags
            .contains(wgpu::TextureFormatFeatureFlags::MULTISAMPLE_X4 | wgpu::TextureFormatFeatureFlags::MULTISAMPLE_RESOLVE);
        let build_pipeline = |label, layout, vs, fs, buffers: &[Option<wgpu::VertexBufferLayout<'static>>], samples: u32| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some(vs),
                    buffers,
                    compilation_options: wgpu::PipelineCompilationOptions::default(),
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some(fs),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                    compilation_options: wgpu::PipelineCompilationOptions::default(),
                }),
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState { count: samples, ..Default::default() },
                multiview_mask: None,
                cache: None,
            })
        };
        let build_set = |samples: u32| PipelineSet {
            sprite: build_pipeline("agora-sprite-pipeline", &pipeline_layout, "vs_main", "fs_main", &[Some(instance_layout.clone())], samples),
            mesh: build_pipeline("agora-mesh-pipeline", &mesh_layout, "vs_mesh", "fs_mesh", &[Some(mesh_vertex_layout.clone()), Some(mesh_group_layout.clone())], samples),
        };
        let pipelines = build_set(1);
        let msaa_pipelines = if msaa_supported { Some(build_set(MSAA_SAMPLES)) } else { None };

        let initial_capacity = 256usize;
        let instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("agora-instance-buffer"),
            size: (initial_capacity * std::mem::size_of::<SpriteInstance>()) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let mesh_vertices = Arena::new(&device, "agora-mesh-vertices", std::mem::size_of::<MeshVertex>() as u64, wgpu::BufferUsages::VERTEX);
        let mesh_indices = Arena::new(&device, "agora-mesh-indices", 4, wgpu::BufferUsages::INDEX);

        // Surface/context loss must return control to the cached Canvas2D path,
        // rather than letting wgpu's default uncaptured-error handler panic.
        let device_failed = Arc::new(AtomicBool::new(false));
        let error_message = Arc::new(Mutex::new(None));
        let lost_message=error_message.clone();
        let lost = device_failed.clone();
        device.set_device_lost_callback(move |reason, message| { *lost_message.lock().unwrap()=Some(format!("GPU device lost: {reason:?}: {message}"));lost.store(true, Ordering::Relaxed); });
        let failed = device_failed.clone();
        let failed_message=error_message.clone();
        device.on_uncaptured_error(Arc::new(move |error: wgpu::Error| { *failed_message.lock().unwrap()=Some(error.to_string());failed.store(true, Ordering::Relaxed); }));

        Ok(WgpuCanvasRenderer {
            active_scene: 0,
            saved_scenes: HashMap::new(),
            surface,
            device,
            queue,
            config,
            pipelines,
            msaa_pipelines,
            msaa_target: None,
            meshes: HashMap::new(),
            mesh_vertices,
            mesh_indices,
            camera_buffer,
            camera_bind_group,
            texture_bind_group_layout,
            sampler,
            instance_buffer,
            instance_capacity: initial_capacity,
            textures: HashMap::new(),
            cached_batches: Vec::new(),
            cached_bundle: None,
            bundle_samples: 1,
            backend_name,
            adapter_description,
            width: clamped_w,
            height: clamped_h,
            groups: [[0.0, 0.0, 1.0, 1.0]; MOVE_GROUPS],
            turns: [0.0; MOVE_GROUPS],
            group_index,
            device_failed,
            error_message,
        })
    }

    /// Destroy the GPU device, as a driver reset would (recovery tests).
    pub fn lose_device(&self) { self.device.destroy(); self.device_failed.store(true, Ordering::Relaxed); }

    pub fn is_lost(&self) -> bool { self.device_failed.load(Ordering::Relaxed) }

    pub fn last_error(&self) -> Option<String> { self.error_message.lock().unwrap().clone() }

    pub fn backend_kind(&self) -> String {
        self.backend_name.clone()
    }

    pub fn adapter_name(&self) -> String {
        self.adapter_description.clone()
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn resize(&mut self, width: u32, height: u32) {
        let max_dim = self.device.limits().max_texture_dimension_2d.max(1);
        let w = width.max(1).min(max_dim);
        let h = height.max(1).min(max_dim);
        if w == self.width && h == self.height {
            return;
        }
        self.width = w;
        self.height = h;
        self.config.width = w;
        self.config.height = h;
        self.msaa_target = None;
        self.surface.configure(&self.device, &self.config);
    }

    pub fn upload_canvas_texture(
        &mut self,
        tex_id: u32,
        source: &JsValue,
        width: u32,
        height: u32,
    ) -> bool {
        let max_dim = self.device.limits().max_texture_dimension_2d.max(1);
        let w = width.max(1).min(max_dim);
        let h = height.max(1).min(max_dim);
        let image = if let Some(bitmap) = source.dyn_ref::<ImageBitmap>() {
            wgpu::ExternalImageSource::ImageBitmap(bitmap.clone())
        } else if let Some(html) = source.dyn_ref::<HtmlCanvasElement>() {
            wgpu::ExternalImageSource::HTMLCanvasElement(html.clone())
        } else if let Some(offscreen) = source.dyn_ref::<OffscreenCanvas>() {
            wgpu::ExternalImageSource::OffscreenCanvas(offscreen.clone())
        } else { return false; };
        if image.width() == 0 || image.height() == 0 { return false; }

        let recreate = match self.textures.get(&tex_id) {
            Some(existing) => existing.width != w || existing.height != h,
            None => true,
        };

        if recreate { self.create_texture_entry(tex_id, w, h); }

        if let Some(entry) = self.textures.get(&tex_id) {
            let premultiplied = self.backend_name != "webgl" || !matches!(&image, wgpu::ExternalImageSource::ImageBitmap(_));
            let copy_w = w.min(image.width());
            let copy_h = h.min(image.height());
            self.queue.copy_external_image_to_texture(
                &wgpu::CopyExternalImageSourceInfo {
                    source: image,
                    origin: wgpu::Origin2d::ZERO,
                    flip_y: false,
                },
                wgpu::CopyExternalImageDestInfo {
                    texture: &entry.texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                    color_space: wgpu::PredefinedColorSpace::Srgb,
                    premultiplied_alpha: premultiplied,
                },
                wgpu::Extent3d {
                    width: copy_w,
                    height: copy_h,
                    depth_or_array_layers: 1,
                },
            );
            true
        } else {
            false
        }
    }

    /// Switch the scene that update_scene and render_frame use. One renderer (one
    /// WebGL context and surface) then serves every depth layer of a canvas.
    pub fn select_scene(&mut self, scene_id: u32) {
        if scene_id == self.active_scene { return; }
        let next = self.saved_scenes.remove(&scene_id).unwrap_or_else(|| SceneState {
            instance_buffer: self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("agora-instance-buffer"),
                size: (256 * std::mem::size_of::<SpriteInstance>()) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
            instance_capacity: 256,
            cached_batches: Vec::new(),
            cached_bundle: None,
            bundle_samples: 1,
        });
        let previous = SceneState {
            instance_buffer: std::mem::replace(&mut self.instance_buffer, next.instance_buffer),
            instance_capacity: std::mem::replace(&mut self.instance_capacity, next.instance_capacity),
            cached_batches: std::mem::replace(&mut self.cached_batches, next.cached_batches),
            cached_bundle: std::mem::replace(&mut self.cached_bundle, next.cached_bundle),
            bundle_samples: std::mem::replace(&mut self.bundle_samples, next.bundle_samples),
        };
        self.saved_scenes.insert(self.active_scene, previous);
        self.active_scene = scene_id;
    }

    /// Drop a layer's scene; the active scene is emptied instead.
    pub fn remove_scene(&mut self, scene_id: u32) {
        if scene_id == self.active_scene {
            self.cached_batches.clear();
            self.cached_bundle = None;
        } else if let Some(scene) = self.saved_scenes.remove(&scene_id) {
            scene.instance_buffer.destroy();
        }
    }

    // Recorded bundles hold texture bind groups; only invalidate scenes whose
    // draw batches actually reference the replaced or removed texture id.
    fn invalidate_bundles_using(&mut self, tex_id: u32) {
        if self.cached_batches.iter().any(|batch| batch.tex_id == tex_id) {
            self.cached_bundle = None;
        }
        for scene in self.saved_scenes.values_mut() {
            if scene.cached_batches.iter().any(|batch| batch.tex_id == tex_id) {
                scene.cached_bundle = None;
            }
        }
    }

    /// This user's drag: group 1.
    pub fn set_drag_offset(&mut self, dx: f32, dy: f32) { self.set_group_offset(1, dx, dy); }

    pub fn set_group_offset(&mut self, group: u32, dx: f32, dy: f32) {
        let g = group as usize;
        if g == 0 || g >= MOVE_GROUPS { return; }
        self.groups[g][0] = if dx.is_finite() { dx } else { 0.0 };
        self.groups[g][1] = if dy.is_finite() { dy } else { 0.0 };
    }

    /// Scale (about each object's centre; ink keeps its size) and opacity of a group.
    pub fn set_group_style(&mut self, group: u32, scale: f32, alpha: f32) {
        let g = group as usize;
        if g == 0 || g >= MOVE_GROUPS { return; }
        self.groups[g][2] = if scale.is_finite() { scale.max(0.0) } else { 1.0 };
        self.groups[g][3] = if alpha.is_finite() { alpha.clamp(0.0, 1.0) } else { 1.0 };
    }

    /// Clockwise turn (radians) of a group's objects, each about its own centre; ink does not turn.
    pub fn set_group_turn(&mut self, group: u32, radians: f32) {
        let g = group as usize;
        if g == 0 || g >= MOVE_GROUPS { return; }
        self.turns[g] = if radians.is_finite() { radians } else { 0.0 };
    }

    /// Every group at once, four values each (as set_group_offset, set_group_style):
    /// `values[4 * g..4 * g + 4]` for group g, then one turn each (set_group_turn).
    /// Group 0 is left alone.
    pub fn set_groups(&mut self, values: &[f32]) {
        for g in 1..MOVE_GROUPS.min(values.len() / 4) {
            let at = g * 4;
            self.set_group_offset(g as u32, values[at], values[at + 1]);
            self.set_group_style(g as u32, values[at + 2], values[at + 3]);
            if let Some(turn) = values.get(MOVE_GROUPS * 4 + g) { self.set_group_turn(g as u32, *turn); }
        }
    }

    pub fn move_groups(&self) -> u32 { MOVE_GROUPS as u32 }

    fn create_texture_entry(&mut self, tex_id: u32, w: u32, h: u32) {
            if self.textures.contains_key(&tex_id) {
                self.invalidate_bundles_using(tex_id);
            }
            let texture = self.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("agora-atlas-texture"),
                size: wgpu::Extent3d {
                    width: w,
                    height: h,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING
                    | wgpu::TextureUsages::COPY_DST
                    | wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
                texture_binding_view_dimension: None,
            });
            let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
            let bind_group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("agora-atlas-bg"),
                layout: &self.texture_bind_group_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                ],
            });
            self.textures.insert(
                tex_id,
                TextureEntry {
                    texture,
                    bind_group,
                    width: w,
                    height: h,
                },
            );
    }

    /// Copy an image into part of a texture (an atlas slot), creating the texture
    /// at `tex_width` x `tex_height` if needed. The main thread then keeps no page
    /// copy: each raster is uploaded once into its slot and freed.
    pub fn upload_canvas_subtexture(
        &mut self,
        tex_id: u32,
        source: &JsValue,
        tex_width: u32,
        tex_height: u32,
        x: u32,
        y: u32,
    ) -> bool {
        let max_dim = self.device.limits().max_texture_dimension_2d.max(1);
        let w = tex_width.max(1).min(max_dim);
        let h = tex_height.max(1).min(max_dim);
        let image = if let Some(bitmap) = source.dyn_ref::<ImageBitmap>() {
            wgpu::ExternalImageSource::ImageBitmap(bitmap.clone())
        } else if let Some(html) = source.dyn_ref::<HtmlCanvasElement>() {
            wgpu::ExternalImageSource::HTMLCanvasElement(html.clone())
        } else if let Some(offscreen) = source.dyn_ref::<OffscreenCanvas>() {
            wgpu::ExternalImageSource::OffscreenCanvas(offscreen.clone())
        } else { return false; };
        if image.width() == 0 || image.height() == 0 || x >= w || y >= h { return false; }
        let recreate = match self.textures.get(&tex_id) {
            Some(existing) => existing.width != w || existing.height != h,
            None => true,
        };
        if recreate { self.create_texture_entry(tex_id, w, h); }
        let Some(entry) = self.textures.get(&tex_id) else { return false; };
        let premultiplied = self.backend_name != "webgl" || !matches!(&image, wgpu::ExternalImageSource::ImageBitmap(_));
        let copy_w = (w - x).min(image.width());
        let copy_h = (h - y).min(image.height());
        self.queue.copy_external_image_to_texture(
            &wgpu::CopyExternalImageSourceInfo { source: image, origin: wgpu::Origin2d::ZERO, flip_y: false },
            wgpu::CopyExternalImageDestInfo {
                texture: &entry.texture,
                mip_level: 0,
                origin: wgpu::Origin3d { x, y, z: 0 },
                aspect: wgpu::TextureAspect::All,
                color_space: wgpu::PredefinedColorSpace::Srgb,
                premultiplied_alpha: premultiplied,
            },
            wgpu::Extent3d { width: copy_w, height: copy_h, depth_or_array_layers: 1 },
        );
        true
    }

    /// Tessellate one ink stroke. `coords` are x,y pairs relative to (origin_x, origin_y)
    /// split into closed contours by `contour_lengths` (points each); `fills` is a
    /// list of (contour count, premultiplied RGBA8, convex flag) triples. Contours of
    /// a fill are merged by the nonzero rule, so translucent ink never darkens where
    /// it crosses itself; convex contours are fanned without that merge.
    pub fn set_mesh(&mut self, mesh_id: u32, origin_x: f32, origin_y: f32, coords: &[f32], contour_lengths: &[u32], fills: &[u32]) -> bool {
        let mut vertices: Vec<MeshVertex> = Vec::new();
        let mut indices: Vec<u32> = Vec::new();
        let (mut contour, mut cursor) = (0usize, 0usize);
        for fill in fills.chunks_exact(3) {
            let end = (contour + fill[0] as usize).min(contour_lengths.len());
            let color = fill[1];
            if fill[2] != 0 {
                for length in &contour_lengths[contour..end] {
                    let length = *length as usize;
                    let Some(points) = coords.get(cursor..cursor + length * 2) else { return false };
                    cursor += length * 2;
                    if length < 3 { continue; }
                    let base = vertices.len() as u32;
                    vertices.extend(points.chunks_exact(2).map(|p| MeshVertex { position: [p[0] + origin_x, p[1] + origin_y], color }));
                    for i in 1..length as u32 - 1 { indices.extend([base, base + i, base + i + 1]); }
                }
            } else {
                let mut builder = Path::builder();
                for length in &contour_lengths[contour..end] {
                    let length = *length as usize;
                    let Some(points) = coords.get(cursor..cursor + length * 2) else { return false };
                    cursor += length * 2;
                    if length < 3 { continue; }
                    builder.begin(point(points[0], points[1]));
                    for p in points[2..].chunks_exact(2) { builder.line_to(point(p[0], p[1])); }
                    builder.end(true);
                }
                let path = builder.build();
                let mut geometry: VertexBuffers<MeshVertex, u32> = VertexBuffers::new();
                let options = FillOptions::default().with_fill_rule(FillRule::NonZero).with_tolerance(TESSELLATION_TOLERANCE);
                let result = FillTessellator::new().tessellate_path(&path, &options, &mut BuffersBuilder::new(&mut geometry, |v: FillVertex| {
                    let p = v.position();
                    MeshVertex { position: [p.x + origin_x, p.y + origin_y], color }
                }));
                if result.is_err() { return false; }
                let base = vertices.len() as u32;
                vertices.extend(geometry.vertices);
                indices.extend(geometry.indices.into_iter().map(|i| i + base));
            }
            contour = end;
        }
        if vertices.iter().any(|v| !v.position[0].is_finite() || !v.position[1].is_finite()) { return false; }
        self.remove_mesh(mesh_id);
        let (vertex_count, index_count) = (vertices.len() as u32, indices.len() as u32);
        self.reserve_meshes(vertex_count, index_count);
        let entry = MeshEntry { vertex_start: self.mesh_vertices.used, vertex_count, index_start: self.mesh_indices.used, index_count };
        if index_count > 0 {
            self.queue.write_buffer(&self.mesh_vertices.buffer, entry.vertex_start as u64 * self.mesh_vertices.stride, bytemuck::cast_slice(&vertices));
            // Indices are absolute, so neighbouring strokes can share one draw call.
            for index in &mut indices { *index += entry.vertex_start; }
            self.queue.write_buffer(&self.mesh_indices.buffer, entry.index_start as u64 * 4, bytemuck::cast_slice(&indices));
        }
        for (arena, count) in [(&mut self.mesh_vertices, vertex_count), (&mut self.mesh_indices, index_count)] {
            arena.used += count;
            arena.live += count;
        }
        self.meshes.insert(mesh_id, entry);
        true
    }

    pub fn remove_mesh(&mut self, mesh_id: u32) {
        let Some(entry) = self.meshes.remove(&mesh_id) else { return };
        self.mesh_vertices.live -= entry.vertex_count;
        self.mesh_indices.live -= entry.index_count;
        self.invalidate_mesh_bundles(Some(mesh_id));
    }

    fn invalidate_mesh_bundles(&mut self, mesh_id: Option<u32>) {
        let uses = |batches: &[DrawBatch]| batches.iter().any(|b| b.tex_id & MESH_BATCH != 0 && mesh_id.is_none_or(|id| b.start == id));
        if uses(&self.cached_batches) { self.cached_bundle = None; }
        for scene in self.saved_scenes.values_mut() {
            if uses(&scene.cached_batches) { scene.cached_bundle = None; }
        }
    }

    /// Make room for a mesh. Vertex indices are absolute, so space freed by removed
    /// strokes returns only when nothing is left; growth copies the buffers as is.
    fn reserve_meshes(&mut self, vertex_count: u32, index_count: u32) {
        if self.meshes.is_empty() {
            self.mesh_vertices.used = 0;
            self.mesh_indices.used = 0;
        }
        let mut grown = false;
        let mut encoder = self.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("agora-mesh-grow") });
        for (arena, count) in [(&mut self.mesh_vertices, vertex_count), (&mut self.mesh_indices, index_count)] {
            if arena.fits(count) { continue; }
            let capacity = (arena.used + count).next_power_of_two();
            let next = Arena::allocate(&self.device, arena.label, arena.usage, arena.stride, capacity);
            if arena.used > 0 { encoder.copy_buffer_to_buffer(&arena.buffer, 0, &next, 0, Some(arena.used as u64 * arena.stride)); }
            arena.buffer = next;
            arena.capacity = capacity;
            grown = true;
        }
        if grown {
            self.queue.submit(std::iter::once(encoder.finish()));
            self.invalidate_mesh_bundles(None);
        }
    }

    /// Share of mesh storage still occupied by removed strokes (0 to 1).
    pub fn mesh_waste(&self) -> f32 {
        if self.mesh_vertices.used < 65_536 { return 0.0; }
        1.0 - self.mesh_vertices.live as f32 / self.mesh_vertices.used as f32
    }

    pub fn clear_meshes(&mut self) {
        self.meshes.clear();
        for arena in [&mut self.mesh_vertices, &mut self.mesh_indices] {
            arena.used = 0;
            arena.live = 0;
        }
        self.invalidate_mesh_bundles(None);
    }

    pub fn mesh_count(&self) -> u32 { self.meshes.len() as u32 }

    pub fn remove_texture(&mut self, tex_id: u32) {
        self.invalidate_bundles_using(tex_id);
        if let Some(entry) = self.textures.remove(&tex_id) {
            entry.texture.destroy();
        }
    }

    pub fn update_scene(
        &mut self,
        instance_words: &[u32],
        batch_tex_ids: &[u32],
        batch_starts: &[u32],
        batch_counts: &[u32],
    ) {
        let words_per_instance = std::mem::size_of::<SpriteInstance>() / 4;
        let instance_count = instance_words.len() / words_per_instance;
        if instance_count > self.instance_capacity {
            let next_cap = instance_count.next_power_of_two().max(256);
            self.instance_buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("agora-instance-buffer"),
                size: (next_cap * std::mem::size_of::<SpriteInstance>()) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            self.instance_capacity = next_cap;
        }
        if !instance_words.is_empty() {
            self.queue.write_buffer(
                &self.instance_buffer,
                0,
                bytemuck::cast_slice(instance_words),
            );
        }
        self.cached_bundle = None;
        self.cached_batches.clear();
        let n = batch_tex_ids
            .len()
            .min(batch_starts.len())
            .min(batch_counts.len());
        self.cached_batches.reserve(n);
        for i in 0..n {
            if batch_counts[i] > 0 {
                self.cached_batches.push(DrawBatch {
                    tex_id: batch_tex_ids[i],
                    start: batch_starts[i],
                    count: batch_counts[i],
                });
            }
        }
    }

    pub fn render_frame(
        &mut self,
        camera_x: f32,
        camera_y: f32,
        camera_scale: f32,
        viewport_width: f32,
        viewport_height: f32,
    ) -> bool {
        if self.device_failed.load(Ordering::Relaxed) { return false; }
        let cam = CameraUniform {
            camera_x,
            camera_y,
            camera_scale,
            _pad0: 0.0,
            viewport_width: viewport_width.max(1.0),
            viewport_height: viewport_height.max(1.0),
            _pad1: 0.0,
            _pad2: 0.0,
            groups: self.groups,
            turns: self.turns,
        };
        self.queue
            .write_buffer(&self.camera_buffer, 0, bytemuck::bytes_of(&cam));

        let multisampled = self.msaa_pipelines.is_some()
            && self.width as u64 * self.height as u64 <= MSAA_MAX_PIXELS
            && self.cached_batches.iter().any(|batch| batch.tex_id & MESH_BATCH != 0);
        let sample_count = if multisampled { MSAA_SAMPLES } else { 1 };
        if self.bundle_samples != sample_count {
            self.cached_bundle = None;
            self.bundle_samples = sample_count;
        }
        if multisampled && !matches!(&self.msaa_target, Some((_, w, h)) if *w == self.width && *h == self.height) {
            let texture = self.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("agora-msaa"),
                size: wgpu::Extent3d { width: self.width, height: self.height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: MSAA_SAMPLES,
                dimension: wgpu::TextureDimension::D2,
                format: self.config.format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
                texture_binding_view_dimension: None,
            });
            self.msaa_target = Some((texture.create_view(&wgpu::TextureViewDescriptor::default()), self.width, self.height));
        }

        // Record unchanged draw commands once. Camera motion only updates the
        // uniform buffer; texture order and instance-buffer bindings stay valid.
        if self.cached_bundle.is_none() && !self.cached_batches.is_empty() {
            let formats = [Some(self.config.format)];
            let mut bundle = self.device.create_render_bundle_encoder(&wgpu::RenderBundleEncoderDescriptor {
                label: Some("agora-cached-scene"),
                color_formats: &formats,
                depth_stencil: None,
                sample_count,
                multiview: None,
            });
            let pipelines = match &self.msaa_pipelines {
                Some(set) if sample_count > 1 => set,
                _ => &self.pipelines,
            };
            let mut mode = 0u8;
            let mut index = 0;
            while index < self.cached_batches.len() {
                let batch = self.cached_batches[index];
                index += 1;
                if batch.tex_id & MESH_BATCH == 0 {
                    let Some(tex) = self.textures.get(&batch.tex_id) else { continue };
                    if mode != 1 {
                        bundle.set_pipeline(&pipelines.sprite);
                        bundle.set_bind_group(0, &self.camera_bind_group, &[]);
                        bundle.set_vertex_buffer(0, self.instance_buffer.slice(..));
                        mode = 1;
                    }
                    bundle.set_bind_group(1, &tex.bind_group, &[]);
                    bundle.draw(0..6, batch.start..(batch.start + batch.count));
                    continue;
                }
                let Some(first) = self.meshes.get(&batch.start) else { continue };
                let (start, mut end) = (first.index_start, first.index_start + first.index_count);
                let group = (batch.count.max(1) - 1).min(MOVE_GROUPS as u32 - 1);
                // Strokes usually arrive in paint order: merge neighbouring ranges of one group.
                while let Some(next) = self.cached_batches.get(index).filter(|b| b.tex_id & MESH_BATCH != 0 && b.count == batch.count) {
                    match self.meshes.get(&next.start) {
                        Some(mesh) if mesh.index_start == end => { end += mesh.index_count; index += 1; }
                        None => index += 1,
                        _ => break,
                    }
                }
                if end == start { continue; }
                if mode != 2 {
                    bundle.set_pipeline(&pipelines.mesh);
                    bundle.set_bind_group(0, &self.camera_bind_group, &[]);
                    bundle.set_vertex_buffer(0, self.mesh_vertices.buffer.slice(..));
                    bundle.set_index_buffer(self.mesh_indices.buffer.slice(..), wgpu::IndexFormat::Uint32);
                    mode = 2;
                }
                bundle.set_vertex_buffer(1, self.group_index.slice(group as u64 * 4..group as u64 * 4 + 4));
                bundle.draw_indexed(start..end, 0, 0..1);
            }
            self.cached_bundle = Some(bundle.finish(&wgpu::RenderBundleDescriptor {
                label: Some("agora-cached-scene"),
            }));
        }

        use wgpu::CurrentSurfaceTexture::{Lost, Outdated, Success, Suboptimal};
        let output = match self.surface.get_current_texture() {
            Success(frame) | Suboptimal(frame) => frame,
            Outdated | Lost => {
                self.surface.configure(&self.device, &self.config);
                match self.surface.get_current_texture() {
                    Success(frame) | Suboptimal(frame) => frame,
                    _ => return false,
                }
            }
            _ => return false,
        };

        let view = output
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("agora-render-encoder"),
            });

        let (target, resolve_target) = match &self.msaa_target {
            Some((msaa, _, _)) if multisampled => (msaa, Some(&view)),
            _ => (&view, None),
        };
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("agora-sprite-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    depth_slice: None,
                    resolve_target,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: if multisampled { wgpu::StoreOp::Discard } else { wgpu::StoreOp::Store },
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });

            if let Some(bundle) = &self.cached_bundle {
                pass.execute_bundles(std::iter::once(bundle));
            }
        }

        self.queue.submit(std::iter::once(encoder.finish()));
        self.queue.present(output);
        true
    }

    pub fn destroy(&mut self) {
        self.cached_bundle = None;
        for (_, scene) in self.saved_scenes.drain() { scene.instance_buffer.destroy(); }
        for (_, entry) in self.textures.drain() {
            entry.texture.destroy();
        }
        self.meshes.clear();
        self.msaa_target = None;
        self.mesh_vertices.buffer.destroy();
        self.mesh_indices.buffer.destroy();
        self.instance_buffer.destroy();
        self.camera_buffer.destroy();
    }
}
