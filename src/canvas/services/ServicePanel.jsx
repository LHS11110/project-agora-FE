import { useLayoutEffect, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';

// Measure the service itself because the global navigation can occupy part of the viewport.
export function useServiceWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export default function ServicePanel({ compact, open, onDismiss, label, className, right, children }) {
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, [compact, open]);
  if (!open) return null;
  const panel = (
    <aside className={className} aria-label={label}>
      {children}
    </aside>
  );
  if (!compact) return panel;
  return (
    <dialog
      ref={dialog}
      className={`service-drawer${right ? ' is-right' : ''}`}
      aria-label={label}
      onCancel={onDismiss}
      onClick={(e) => {
        if (e.target === dialog.current) onDismiss();
      }}
    >
      <div className="service-drawer-heading">
        <strong>{label}</strong>
        <button type="button" aria-label={ui('닫기')} onClick={onDismiss}>
          ×
        </button>
      </div>
      {panel}
    </dialog>
  );
}
