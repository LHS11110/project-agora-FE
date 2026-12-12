import { createContext } from 'react';

/**
 * Ids of scene objects whose DOM is only a shell over their GPU picture: the GPU
 * draws them, and the DOM (made transparent by `.gpu-shell`) carries the selection
 * handles and lets their controls take presses.
 */
export const GpuShellContext = createContext(null);
