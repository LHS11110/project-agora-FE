import { api } from '../../api/client.js';
import { canvasPasswordGrantKey, readCanvasPasswordGrant } from '../canvasAccess.js';

const VM_BOOT_RETRY_DELAYS = [1500, 3000];
const isVmStarting = error => ['VM_002', 'RUNTIME_VM_UNAVAILABLE'].includes(error?.code) && !error?.message?.includes('컨테이너');

/** One request to the container service in this canvas's VM (see the Spring runtime API). */
export async function containerRequest({ canvasId, token, user, retry = false, ...body }) {
  const passwordGrant = readCanvasPasswordGrant(canvasPasswordGrantKey(canvasId, user));
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/containers`, {
        method: 'POST', token, body: { ...body, passwordGrant },
      });
    } catch (error) {
      // The first request may boot the VM; its agent can be briefly unreachable.
      if (!retry || !isVmStarting(error) || attempt >= VM_BOOT_RETRY_DELAYS.length) throw error;
      await new Promise(resolve => setTimeout(resolve, VM_BOOT_RETRY_DELAYS[attempt]));
    }
  }
}

export function kubernetesRequest(canvasId, token, user, request) {
  const passwordGrant = readCanvasPasswordGrant(canvasPasswordGrantKey(canvasId, user));
  return api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/kubernetes`, {
    method: 'POST', token, body: { ...request, passwordGrant },
  });
}

/** Resource use of this canvas's VM (never boots it). `since` is the newest sample time the caller has. */
export function vmMetricsRequest({ canvasId, token, user, since, detail = false }) {
  const passwordGrant = readCanvasPasswordGrant(canvasPasswordGrantKey(canvasId, user));
  return api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/metrics`, {
    method: 'POST', token, body: { ...(since != null ? { since } : {}), detail, passwordGrant },
  });
}
