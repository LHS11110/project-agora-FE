import { createContext } from 'react';

/**
 * Shell state for scene objects drawn by the GPU:
 * - `ids`: Set of object IDs whose DOM is an invisible shell (`.gpu-shell`) over the
 *   WebGPU picture (carrying selection outline and resize/move handles).
 * - `preparingId`: ID of the single object currently pre-warming its real editor DOM
 *   behind the live WebGPU picture before switching to interactive DOM (null otherwise).
 * - `gpuStore`: GPU object store used to size auto-height lightweight handle shells.
 */
export const GpuShellContext = createContext(null);
