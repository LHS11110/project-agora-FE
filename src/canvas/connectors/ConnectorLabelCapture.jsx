import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import ConnectorLabel from '../../components/canvas/ConnectorLabel.jsx';
import { objectFontStyle } from '../objectSize.js';
import { snapshotElements, snapshotObstacle } from '../gpuObjects/domSnapshot.js';
import { BUSY } from '../gpuObjects/useGpuObjects.js';
import { isConstrainedDevice } from '../deviceProfile.js';

// Room around a label for its shadow.
const PAD = 16, TRY_MS = 60, GIVE_UP_MS = 8000;
const CENTER = { curvePoints: [{ x: 0, y: 0 }] };

/** Mounts connector labels out of sight, a few at a time, and captures them (connectorLabels.js). */
export default function ConnectorLabelCapture({ store, items, resetKey, active, sceneRef, style }) {
  const version = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const host = useRef(null), connectors = useRef({ items: null, list: [] }), [epoch, setEpoch] = useState(0);
  // Before the next paint: labels in the old theme or language are not shown in the new one.
  useLayoutEffect(() => () => store.clear(), [store, resetKey]);
  useEffect(() => {
    const fonts = document.fonts, again = event => { if (event.fontfaces?.length) store.clear(); };
    fonts?.addEventListener?.('loadingdone', again);
    return () => fonts?.removeEventListener?.('loadingdone', again);
  }, [store]);
  const batch = useMemo(() => {
    if (!active) return [];
    if (connectors.current.items !== items) connectors.current = { items, list: Object.values(items || {}).filter(item => item?.kind === 'connector' && item.label) };
    return [...store.missing(connectors.current.list)].slice(0, isConstrainedDevice() ? 4 : 12);
    // `version`: what the store holds changed.
  }, [active, items, store, version, epoch]);
  const batchKey = batch.map(([content]) => content).join('\n');
  const latest = useRef(batch); latest.current = batch;
  useEffect(() => {
    if (!batchKey) return undefined;
    let disposed = false, timer = null;
    const began = performance.now(), wanted = latest.current;
    const pause = () => new Promise(resolve => setTimeout(resolve, 0));
    const run = async () => {
      const labels = [...(host.current?.querySelectorAll('.connector-name-label') || [])];
      const ready = wanted.map(([content], index) => ({ content, element: labels[index] }))
        .filter(({ element }) => element && !element.querySelector(BUSY) && [...element.querySelectorAll('.mathjax-output')].every(formula => formula.querySelector('mjx-container')) && !snapshotObstacle(element));
      const late = performance.now() - began > GIVE_UP_MS;
      if ((ready.length < wanted.length && !late) || document.fonts?.status === 'loading') { timer = setTimeout(run, TRY_MS); return; }
      const targets = ready.map(({ element }) => ({ element, pad: PAD }));
      let snapshots = await snapshotElements(targets, pause).catch(() => []);
      // One that cannot be embedded fails the whole picture: each is then tried alone.
      if (targets.length > 1 && !snapshots.some(Boolean)) { snapshots = []; for (const target of targets) snapshots.push((await snapshotElements([target], pause).catch(() => []))[0]); }
      if (disposed) return;
      const shown = new Map();
      for (const element of sceneRef.current?.querySelectorAll('.canvas-depth-layer .canvas-object-connector[data-item-id]:not(.gpu-shell)') || []) shown.set(element.dataset.itemId, element);
      const captured = new Map(ready.map(({ content }, index) => [content, snapshots[index]]));
      for (const [content] of wanted) {
        const snapshot = captured.get(content);
        if (!snapshot) { store.fail(content); continue; }
        snapshot.source = undefined;
        store.set(content, snapshot, [...shown.keys()]);
      }
      setEpoch(value => value + 1);
    };
    timer = setTimeout(run, TRY_MS);
    return () => { disposed = true; clearTimeout(timer); };
  }, [batchKey, store, sceneRef]);
  if (!batch.length) return null;
  return <div className="canvas-capture-host" ref={host} inert="" aria-hidden="true" style={style}>
    {batch.map(([content, item]) => <div key={content} className="canvas-object canvas-object-connector" style={{ position: 'absolute', left: '50%', top: '50%', ...objectFontStyle(item) }}>
      <ConnectorLabel item={item} geometry={CENTER} offsetX={0} offsetY={0} />
    </div>)}
  </div>;
}
