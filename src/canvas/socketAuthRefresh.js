// The broker caps every socket at five minutes and then re-checks access with a fresh token.
// Renewing that token in place keeps the canvas and the call connected through the check;
// if renewal is impossible or rejected, the broker's expiry still forces a normal reconnect.
export const AUTH_REFRESH_FIRST_MS = 240000;
export const AUTH_REFRESH_LEAD_MS = 60000;
export const AUTH_REFRESH_RETRY_MS = 20000;
const AUTH_REFRESH_MIN_MS = 30000;

export function createSocketAuthRefresh({ fetchToken, sendAll, isCurrent, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id) }) {
  let timer = null;
  let stopped = false;
  const schedule = delay => {
    if (stopped) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(run, delay);
  };
  async function run() {
    timer = null;
    if (stopped || !isCurrent()) return;
    let token;
    try {
      token = await fetchToken();
    } catch {
      if (!stopped && isCurrent()) schedule(AUTH_REFRESH_RETRY_MS);
      return;
    }
    // No token (e.g. a password grant is missing): let the expiry reconnect and ask again.
    if (stopped || !isCurrent() || !token) return;
    sendAll({ type: 'auth_refresh', token });
  }
  return {
    start() { schedule(AUTH_REFRESH_FIRST_MS); },
    /** Consumes the broker's reply to a refresh; returns true when `data` was one. */
    handle(data) {
      if (data?.type === 'auth_refreshed') {
        const remaining = Number(data.expires_in_ms);
        const lifetime = Number.isFinite(remaining) ? remaining : AUTH_REFRESH_FIRST_MS + AUTH_REFRESH_LEAD_MS;
        schedule(Math.max(AUTH_REFRESH_MIN_MS, lifetime - AUTH_REFRESH_LEAD_MS));
        return true;
      }
      return data?.type === 'auth_refresh_rejected';
    },
    stop() {
      stopped = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}
