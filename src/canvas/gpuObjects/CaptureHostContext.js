import { createContext } from 'react';

/** True inside `.canvas-capture-host`: content mounted only to be captured (useWarmCapture.js). */
export const CaptureHostContext = createContext(false);
