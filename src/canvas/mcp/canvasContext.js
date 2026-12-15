// Look up only the focused canvas editor while sharing is enabled.
export const canvasEditors = new WeakMap();

export function selectionAt(node, items) {
  const itemId = node?.closest('[data-item-id]')?.dataset.itemId;
  if (!itemId || !items[itemId]) return null;
  const cell = node.closest('[data-cell-id]')?.dataset;
  const identity = {
    itemId,
    notebookId: items[itemId].notebookId ?? (cell ? itemId : null),
    cellId: cell?.cellId,
    cellIndex: cell?.cellIndex,
  };
  const editor = canvasEditors.get(node.closest('.canvas-code-editor-host'));
  const model = editor?.getModel();
  const range = editor?.getSelection();
  if (range && model) {
    const start = model.getOffsetAt(range.getStartPosition());
    const end = model.getOffsetAt(range.getEndPosition());
    return {
      ...identity,
      start,
      end,
      startLine: range.startLineNumber,
      startCol: range.startColumn,
      endLine: range.endLineNumber,
      endCol: range.endColumn,
      backward: range.getDirection() === 1,
      text: model.getValueInRange({ ...range, ...endPosition(model, Math.min(start + 2000, end)) }),
      truncated: end - start > 2000,
    };
  }
  if (!node.matches('textarea[data-cell-id],textarea[name="code-editor-fallback"]')) return null;
  return { ...identity, ...textareaRange(node) };
}

function endPosition(model, offset) {
  const { lineNumber, column } = model.getPositionAt(offset);
  return { endLineNumber: lineNumber, endColumn: column };
}

export function textareaRange({ value, selectionStart: start, selectionEnd: end, selectionDirection }) {
  const position = (offset) => {
    const prefix = value.slice(0, offset);
    return [prefix.split('\n').length, offset - prefix.lastIndexOf('\n')];
  };
  const [startLine, startCol] = position(start);
  const [endLine, endCol] = position(end);
  return {
    start,
    end,
    startLine,
    startCol,
    endLine,
    endCol,
    backward: selectionDirection === 'backward',
    text: value.slice(start, Math.min(start + 2000, end)),
    truncated: end - start > 2000,
  };
}
