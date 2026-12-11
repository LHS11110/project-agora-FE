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
    let meterState = { level: 0, lastVoice: 0, lastTime: 0, speaking: false };

    const detach = () => {
      if (entry) {
        releaseVoiceAnalyser(entry);
        entry = null;
      }
      stream = null;
      context = null;
    };

    const tick = now => {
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
        const el = ref.current;
        if (el) {
          if (meterState.speaking !== speaking) {
            speaking = meterState.speaking;
            el.classList.toggle('is-speaking', speaking);
          }
          const formatted = meterState.level.toFixed(3);
          if (formatted !== lastRenderedLevel) {
            lastRenderedLevel = formatted;
            el.style.setProperty('--voice-level', formatted);
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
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
