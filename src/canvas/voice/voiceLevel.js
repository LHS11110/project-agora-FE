export const VOICE_NOISE_FLOOR = 0.015;
export const VOICE_PEAK_RMS = 0.3;
export const VOICE_HOLD_MS = 300;
export const VOICE_HOLD_FLOOR = 0.12;
export const VOICE_ATTACK_MS = 45;
export const VOICE_RELEASE_MS = 150;

const analyserRegistry = new WeakMap();

/** Computes normalized RMS amplitude in [0, 1] from 8-bit unsigned time-domain PCM samples. */
export function computeRms(samples) {
  if (!samples?.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = (samples[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/** Maps raw RMS amplitude above the noise floor to a perceptual 0..1 visual intensity curve. */
export function rmsToVoiceLevel(rms) {
  if (!Number.isFinite(rms) || rms <= VOICE_NOISE_FLOOR) return 0;
  const normalized = Math.min(1, (rms - VOICE_NOISE_FLOOR) / (VOICE_PEAK_RMS - VOICE_NOISE_FLOOR));
  return Math.pow(normalized, 0.55);
}

/** Advances smoothed speaking level and hold state cleanly across animation frames. */
export function stepVoiceLevel(state = {}, { rms = 0, muted = false, now = 0 } = {}) {
  const prevLevel = Number.isFinite(state?.level) ? state.level : 0;
  const prevVoice = Number.isFinite(state?.lastVoice) ? state.lastVoice : 0;
  const prevTime = Number.isFinite(state?.lastTime) ? state.lastTime : 0;

  if (muted) {
    return { level: 0, lastVoice: 0, lastTime: now, speaking: false };
  }

  const rawLevel = rmsToVoiceLevel(rms);
  const detected = rawLevel > 0;
  const lastVoice = detected ? now : prevVoice;
  const speaking = lastVoice > 0 && now - lastVoice < VOICE_HOLD_MS;
  const target = detected ? rawLevel : (speaking ? VOICE_HOLD_FLOOR : 0);

  const dt = prevTime > 0 ? Math.max(0, Math.min(100, now - prevTime)) : 33;
  const tau = target > prevLevel ? VOICE_ATTACK_MS : VOICE_RELEASE_MS;
  const alpha = 1 - Math.exp(-dt / tau);
  let nextLevel = prevLevel + (target - prevLevel) * alpha;
  if (!speaking && target === 0 && nextLevel < 0.005) {
    nextLevel = 0;
  }

  return {
    level: Math.max(0, Math.min(1, nextLevel)),
    lastVoice,
    lastTime: now,
    speaking,
  };
}

/**
 * Acquires or reuses a shared Web Audio AnalyserNode for (stream, context) so multiple UI
 * meters never call createMediaStreamSource twice on the same MediaStream or interfere with audio output.
 */
export function acquireVoiceAnalyser(context, stream, sharedSource = null) {
  if (!context || !stream || typeof context.createAnalyser !== 'function') return null;
  let byContext = analyserRegistry.get(stream);
  if (!byContext) {
    byContext = new Map();
    analyserRegistry.set(stream, byContext);
  }
  const existing = byContext.get(context);
  if (existing) {
    existing.refs += 1;
    return existing;
  }

  let source = null;
  let ownSource = false;
  let analyser = null;
  try {
    analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.2;
    const samples = new Uint8Array(analyser.fftSize);
    if (sharedSource && typeof sharedSource.connect === 'function') {
      source = sharedSource;
      ownSource = false;
      source.connect(analyser);
    } else if (typeof context.createMediaStreamSource === 'function') {
      source = context.createMediaStreamSource(stream);
      ownSource = true;
      source.connect(analyser);
    } else {
      return null;
    }
    const entry = { context, stream, source, ownSource, analyser, samples, refs: 1 };
    byContext.set(context, entry);
    return entry;
  } catch {
    try {
      if (source && analyser) {
        if (typeof source.disconnect === 'function') {
          try {
            source.disconnect(analyser);
          } catch {
            if (ownSource) source.disconnect();
          }
        }
      }
      analyser?.disconnect?.();
    } catch {
      /* Ignore cleanup errors after failed analyser attachment. */
    }
    return null;
  }
}

/** Decrements reference count and detaches a shared AnalyserNode without disturbing peer gain graphs. */
export function releaseVoiceAnalyser(entry) {
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs > 0) return;

  const byContext = analyserRegistry.get(entry.stream);
  if (byContext?.get(entry.context) === entry) {
    byContext.delete(entry.context);
    if (byContext.size === 0) analyserRegistry.delete(entry.stream);
  }

  try {
    if (entry.source && typeof entry.source.disconnect === 'function') {
      try {
        entry.source.disconnect(entry.analyser);
      } catch {
        if (entry.ownSource) entry.source.disconnect();
      }
    }
  } catch {
    /* Source node may already be torn down on hangup. */
  }
  try {
    entry.analyser?.disconnect?.();
  } catch {
    /* Analyser node may already be disconnected. */
  }
}
