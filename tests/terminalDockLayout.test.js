import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TERMINAL_DOCK_LAYOUT,
  MGMT_TERMINAL_STORAGE_KEY,
  TERMINAL_DOCK_POSITIONS,
  clampDockSize,
  clampFloatingRect,
  computeDockStyle,
  normalizeTerminalDockLayout,
  readTerminalDockLayout,
  saveTerminalDockLayout,
} from '../src/canvas/terminal/terminalDockLayout.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test('terminalDockLayout supports all 5 dock positions and computes valid bounds', () => {
  const viewport = { width: 1280, height: 800 };
  for (const dock of TERMINAL_DOCK_POSITIONS) {
    const style = computeDockStyle({ ...DEFAULT_TERMINAL_DOCK_LAYOUT, dock }, viewport);
    assert.ok(style, `expected style for ${dock}`);
    if (dock === 'bottom' || dock === 'top') assert.ok(style.height);
    else if (dock === 'left' || dock === 'right') assert.ok(style.width);
    else assert.ok(style.left && style.top && style.width && style.height);
  }
  const maximized = computeDockStyle({ ...DEFAULT_TERMINAL_DOCK_LAYOUT, maximized: true }, viewport);
  assert.equal(maximized.left, '14px');
  assert.equal(maximized.right, '14px');
  assert.equal(maximized.top, '14px');
  assert.equal(maximized.bottom, '14px');
});

test('terminalDockLayout clamps sizes and floating rect within viewport', () => {
  const viewport = { width: 1000, height: 700 };
  assert.equal(clampDockSize('bottom', 10, viewport), 180);
  assert.equal(clampDockSize('bottom', 2000, viewport), 700 - 104 - 110);
  assert.equal(clampDockSize('left', 50, viewport), 280);
  assert.equal(clampDockSize('right', 9999, viewport), 1000 - 220);

  const clampedFloat = clampFloatingRect({ x: -100, y: 5000, width: 3000, height: 20 }, viewport);
  assert.equal(clampedFloat.x, 14);
  assert.equal(clampedFloat.width, 1000 - 28);
  assert.equal(clampedFloat.height, 200);
  assert.ok(clampedFloat.y <= viewport.height - clampedFloat.height - 14);
});

test('terminalDockLayout reads, persists, and falls back safely on corrupt storage', () => {
  const broken = memoryStorage({ [MGMT_TERMINAL_STORAGE_KEY]: '{invalid-json' });
  assert.deepEqual(readTerminalDockLayout(broken), normalizeTerminalDockLayout(DEFAULT_TERMINAL_DOCK_LAYOUT));

  const storage = memoryStorage();
  const custom = {
    dock: 'right',
    bottomHeight: 310,
    topHeight: 240,
    leftWidth: 380,
    rightWidth: 460,
    floating: { x: 100, y: 140, width: 560, height: 340 },
    maximized: false,
  };
  saveTerminalDockLayout(custom, storage);
  const loaded = readTerminalDockLayout(storage);
  assert.equal(loaded.dock, 'right');
  assert.equal(loaded.rightWidth, 460);
  assert.deepEqual(loaded.floating, custom.floating);
});
