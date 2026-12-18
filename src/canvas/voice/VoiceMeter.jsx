import { useEffect, useRef } from 'react';
import {
  acquireVoiceAnalyser,
  computeRms,
  releaseVoiceAnalyser,
  stepVoiceLevel,
} from './voiceLevel.js';

/** Renders a participant avatar whose ring and halo scale dynamically with live audio volume. */
export default function VoiceMeter({
  call,
  peerId = null,
  muted = false,
  self = false,
  compact = false,
  className = '',
  title,
  children,
}) {
  const ref = useRef(null);

  useEffect(() => {
    let entry = null;
    let stream = null;
    let context = null;
    let frame = 0;
    let lastSample = 0;
    let lastRenderedLevel = '';
    let speaking = false;
    let visible = true;
    let disposed = false;
    let meterState = { level: 0, lastVoice: 0, lastTime: 0, speaking: false };

    const detach = () => {
      if (entry) {
        releaseVoiceAnalyser(entry);
        entry = null;
      }
      stream = null;
      context = null;
    };

    const stopLoop = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };

    const applyVisual = state => {
      const el = ref.current;
      if (!el) return;
      if (state.speaking !== speaking) {
        speaking = state.speaking;
        el.classList.toggle('is-speaking', speaking);
      }
      const formatted = state.level.toFixed(3);
      if (formatted !== lastRenderedLevel) {
        lastRenderedLevel = formatted;
        el.style.setProperty('--voice-level', formatted);
      }
    };

    const canRun = () => !disposed && visible && !document.hidden && !muted;

    const tick = now => {
      frame = 0;
      if (!canRun()) return;
      if (now - lastSample >= 32) {
        lastSample = now;
        const nextContext = call?.audioContext || null;
        const link = peerId ? call?.links?.get(peerId) : null;
        const nextStream = peerId ? link?.audio?.srcObject || null : call?.stream || null;
        const nextSharedSource = peerId ? link?.source || null : null;

        if (nextContext !== context || nextStream !== stream) {
          detach();
          if (nextContext && nextStream) {
            entry = acquireVoiceAnalyser(nextContext, nextStream, nextSharedSource);
            if (entry) {
              context = nextContext;
              stream = nextStream;
            }
          }
        }

        let rms = 0;
        if (!muted && entry && context?.state === 'running') {
          try {
            entry.analyser.getByteTimeDomainData(entry.samples);
            rms = computeRms(entry.samples);
          } catch {
            rms = 0;
          }
        }

        meterState = stepVoiceLevel(meterState, { rms, muted, now });
        applyVisual(meterState);
      }
      if (canRun()) frame = requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      if (muted) {
        stopLoop();
        detach();
        meterState = { level: 0, lastVoice: 0, lastTime: 0, speaking: false };
        applyVisual(meterState);
        return;
      }
      if (canRun()) {
        if (!frame) frame = requestAnimationFrame(tick);
      } else {
        stopLoop();
      }
    };

    const el = ref.current;
    let observer = null;
    if (el && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(([entryInfo]) => {
        visible = Boolean(entryInfo?.isIntersecting);
        syncLoop();
      });
      observer.observe(el);
    }
    document.addEventListener('visibilitychange', syncLoop);
    syncLoop();
    return () => {
      disposed = true;
      stopLoop();
      observer?.disconnect();
      document.removeEventListener('visibilitychange', syncLoop);
      detach();
      ref.current?.classList.remove('is-speaking');
      ref.current?.style.removeProperty('--voice-level');
    };
  }, [call, peerId, muted]);

  return (
    <span
      ref={ref}
      className={`voice-avatar voice-meter${self ? ' is-self' : ''}${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      title={title}
    >
      <span className="voice-avatar-core">{children}</span>
    </span>
  );
}
