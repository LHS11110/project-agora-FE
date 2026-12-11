/* tslint:disable */
/* eslint-disable */

export class WgpuCanvasRenderer {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    adapter_name(): string;
    backend_kind(): string;
    clear_meshes(): void;
    static create(canvas: any, width: number, height: number, prefer_webgl: boolean): Promise<WgpuCanvasRenderer>;
    destroy(): void;
    height(): number;
    is_lost(): boolean;
    last_error(): string | undefined;
    /**
     * Destroy the GPU device, as a driver reset would (recovery tests).
     */
    lose_device(): void;
    mesh_count(): number;
    /**
     * Share of mesh storage still occupied by removed strokes (0 to 1).
     */
    mesh_waste(): number;
    remove_mesh(mesh_id: number): void;
    /**
     * Drop a layer's scene; the active scene is emptied instead.
     */
    remove_scene(scene_id: number): void;
    remove_texture(tex_id: number): void;
    render_frame(camera_x: number, camera_y: number, camera_scale: number, viewport_width: number, viewport_height: number): boolean;
    resize(width: number, height: number): void;
    /**
     * Switch the scene that update_scene and render_frame use. One renderer (one
     * WebGL context and surface) then serves every depth layer of a canvas.
     */
    select_scene(scene_id: number): void;
    set_drag_offset(dx: number, dy: number): void;
    /**
     * Tessellate one ink stroke. `coords` are x,y pairs relative to (origin_x, origin_y)
     * split into closed contours by `contour_lengths` (points each); `fills` is a
     * list of (contour count, premultiplied RGBA8, convex flag) triples. Contours of
     * a fill are merged by the nonzero rule, so translucent ink never darkens where
     * it crosses itself; convex contours are fanned without that merge.
     */
    set_mesh(mesh_id: number, origin_x: number, origin_y: number, coords: Float32Array | number[], contour_lengths: Uint32Array | number[], fills: Uint32Array | number[]): boolean;
    update_scene(instance_words: Uint32Array | number[], batch_tex_ids: Uint32Array | number[], batch_starts: Uint32Array | number[], batch_counts: Uint32Array | number[]): void;
    /**
     * Copy an image into part of a texture (an atlas slot), creating the texture
     * at `tex_width` x `tex_height` if needed. The main thread then keeps no page
     * copy: each raster is uploaded once into its slot and freed.
     */
    upload_canvas_subtexture(tex_id: number, source: any, tex_width: number, tex_height: number, x: number, y: number): boolean;
    upload_canvas_texture(tex_id: number, source: any, width: number, height: number): boolean;
    width(): number;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wgpucanvasrenderer_free: (a: number, b: number) => void;
    readonly wgpucanvasrenderer_adapter_name: (a: number) => [number, number];
    readonly wgpucanvasrenderer_backend_kind: (a: number) => [number, number];
    readonly wgpucanvasrenderer_clear_meshes: (a: number) => void;
    readonly wgpucanvasrenderer_create: (a: any, b: number, c: number, d: number) => any;
    readonly wgpucanvasrenderer_destroy: (a: number) => void;
    readonly wgpucanvasrenderer_height: (a: number) => number;
    readonly wgpucanvasrenderer_is_lost: (a: number) => number;
    readonly wgpucanvasrenderer_last_error: (a: number) => [number, number];
    readonly wgpucanvasrenderer_lose_device: (a: number) => void;
    readonly wgpucanvasrenderer_mesh_count: (a: number) => number;
    readonly wgpucanvasrenderer_mesh_waste: (a: number) => number;
    readonly wgpucanvasrenderer_remove_mesh: (a: number, b: number) => void;
    readonly wgpucanvasrenderer_remove_scene: (a: number, b: number) => void;
    readonly wgpucanvasrenderer_remove_texture: (a: number, b: number) => void;
    readonly wgpucanvasrenderer_render_frame: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly wgpucanvasrenderer_resize: (a: number, b: number, c: number) => void;
    readonly wgpucanvasrenderer_select_scene: (a: number, b: number) => void;
    readonly wgpucanvasrenderer_set_drag_offset: (a: number, b: number, c: number) => void;
    readonly wgpucanvasrenderer_set_mesh: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => number;
    readonly wgpucanvasrenderer_update_scene: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly wgpucanvasrenderer_upload_canvas_subtexture: (a: number, b: number, c: any, d: number, e: number, f: number, g: number) => number;
    readonly wgpucanvasrenderer_upload_canvas_texture: (a: number, b: number, c: any, d: number, e: number) => number;
    readonly wgpucanvasrenderer_width: (a: number) => number;
    readonly wasm_bindgen__convert__closures_____invoke__h20c71f1a90c3e0fb: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen__convert__closures_____invoke__h21e7be30f19a858b: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen__convert__closures_____invoke__h9bd615ac88c14c20: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen__convert__closures_____invoke__h9bd615ac88c14c20_28: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen__convert__closures_____invoke__h9bd615ac88c14c20_29: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen__convert__closures_____invoke__h2bb8a541ec1b0ebd: (a: number, b: number, c: any) => void;
    readonly wasm_bindgen__convert__closures_____invoke__h2bb8a541ec1b0ebd_27: (a: number, b: number, c: any) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_destroy_closure: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
