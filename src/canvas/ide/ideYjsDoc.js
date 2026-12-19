import * as Y from 'yjs';
import { textSpliceBetween } from '../collaborativeText.js';

export function bytesToBase64(bytes) {
  if (!bytes || !bytes.length) return '';
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(encoded) {
  if (!encoded) return new Uint8Array(0);
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function utf8ToBase64(text) {
  return bytesToBase64(new TextEncoder().encode(String(text ?? '')));
}

export function base64ToUtf8(encoded) {
  if (!encoded) return '';
  return new TextDecoder().decode(base64ToBytes(encoded));
}

/**
 * Generates a deterministic Yjs initial state for `baseContent` using fixed
 * `clientID = 0`. Because every peer generates identical `(0, clock)` items
 * before applying peer deltas, concurrent initial edits merge cleanly without
 * duplicating the file's original contents.
 */
export function createDeterministicSeedUpdate(baseContent) {
  const seed = new Y.Doc();
  seed.clientID = 0;
  const text = seed.getText('content');
  const normalized = String(baseContent ?? '');
  if (normalized.length > 0) {
    text.insert(0, normalized);
  }
  const update = Y.encodeStateAsUpdate(seed);
  seed.destroy();
  return update;
}

/**
 * Lightweight per-file Yjs collaborative editing document with UndoManager
 * and incremental binary delta callbacks.
 */
export class IdeYjsFileSession {
  constructor({ path, stageId, baseContent = '', yjsSnapshot = null, yjsUpdates = [], onLocalUpdate, onTextChange }) {
    this.path = path;
    this.stageId = stageId;
    this.doc = new Y.Doc();
    this.ytext = this.doc.getText('content');
    this.onLocalUpdate = onLocalUpdate || null;
    this.onTextChange = onTextChange || null;
    this.disposed = false;
    this.listeners = new Set();

    // Hydrate deterministic seed or compacted snapshot, then replay ordered deltas.
    if (yjsSnapshot) {
      Y.applyUpdate(this.doc, base64ToBytes(yjsSnapshot), 'init');
    } else {
      Y.applyUpdate(this.doc, createDeterministicSeedUpdate(baseContent), 'init');
    }
    for (const deltaB64 of yjsUpdates || []) {
      if (deltaB64) {
        Y.applyUpdate(this.doc, base64ToBytes(deltaB64), 'init');
      }
    }

    this.undoManager = new Y.UndoManager(this.ytext, {
      trackedOrigins: new Set(['local']),
      captureTimeout: 400,
    });

    this._handleDocUpdate = (update, origin) => {
      if (this.disposed) return;
      if (origin === 'local' || origin === this.undoManager) {
        const b64 = bytesToBase64(update);
        this.onLocalUpdate?.(b64, this.getText());
      }
    };

    this._handleTextObserve = (event, transaction) => {
      if (this.disposed) return;
      const isRemote = transaction.origin === 'remote';
      const value = this.getText();
      this.onTextChange?.(value, { isRemote, delta: event.delta, origin: transaction.origin });
      for (const listener of this.listeners) {
        listener({ text: value, isRemote, delta: event.delta, origin: transaction.origin });
      }
    };

    this.doc.on('update', this._handleDocUpdate);
    this.ytext.observe(this._handleTextObserve);
  }

  getText() {
    return this.ytext.toString();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  applyLocalSplice(index, deleteCount, insertText) {
    if (this.disposed) return;
    const len = this.ytext.length;
    const safeIndex = Math.max(0, Math.min(len, index));
    const safeDelete = Math.max(0, Math.min(len - safeIndex, deleteCount));
    const text = String(insertText ?? '');
    if (safeDelete === 0 && text.length === 0) return;
    this.doc.transact(() => {
      if (safeDelete > 0) this.ytext.delete(safeIndex, safeDelete);
      if (text.length > 0) this.ytext.insert(safeIndex, text);
    }, 'local');
  }

  applyLocalEdits(edits) {
    if (this.disposed || !Array.isArray(edits) || !edits.length) return;
    // Apply edits from highest offset to lowest so earlier offsets stay valid.
    const ordered = [...edits].sort((a, b) => b.rangeOffset - a.rangeOffset);
    this.doc.transact(() => {
      for (const edit of ordered) {
        const len = this.ytext.length;
        const start = Math.max(0, Math.min(len, edit.rangeOffset));
        const del = Math.max(0, Math.min(len - start, edit.rangeLength));
        if (del > 0) this.ytext.delete(start, del);
        if (edit.text) this.ytext.insert(start, edit.text);
      }
    }, 'local');
  }

  applyLocalText(nextText) {
    if (this.disposed) return;
    const current = this.getText();
    const next = String(nextText ?? '');
    if (current === next) return;
    const splice = textSpliceBetween(current, next);
    this.applyLocalSplice(splice.index, splice.deleteCount, splice.insertText);
  }

  applyRemoteUpdate(updateBase64) {
    if (this.disposed || !updateBase64) return;
    Y.applyUpdate(this.doc, base64ToBytes(updateBase64), 'remote');
  }

  encodeSnapshot() {
    return bytesToBase64(Y.encodeStateAsUpdate(this.doc));
  }

  canUndo() {
    return !this.disposed && this.undoManager.canUndo();
  }

  canRedo() {
    return !this.disposed && this.undoManager.canRedo();
  }

  undo() {
    if (!this.disposed && this.undoManager.canUndo()) {
      this.undoManager.undo();
      return true;
    }
    return false;
  }

  redo() {
    if (!this.disposed && this.undoManager.canRedo()) {
      this.undoManager.redo();
      return true;
    }
    return false;
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this.ytext.unobserve(this._handleTextObserve);
    this.doc.off('update', this._handleDocUpdate);
    this.undoManager.destroy();
    this.doc.destroy();
    this.listeners.clear();
  }
}
