import { useEffect, useId, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { moveTextPosition, textSpliceBetween } from '../collaborativeText.js';
import { cursorColor } from '../../components/canvas/RemoteCursorLayer.jsx';

/**
 * Real-time collaborative Monaco editor bound directly to a lightweight Yjs
 * `IdeYjsFileSession`, with live remote collaborator cursor decorations.
 */
export default function IdeYjsMonacoEditor({
  session,
  path,
  language = 'plaintext',
  theme = 'light',
  readOnly = false,
  awareness = {},
  highlightedLine = null,
  nextLine = null,
  breakpoints = null,
  onToggleBreakpoint = null,
  onStepOver = null,
  onStepBack = null,
  onSave,
  onRun,
  onCursorChange,
}) {
  useUiLocale();
  const editorId = useId();
  const hostRef = useRef(null);
  const editorRef = useRef(null);
  const runtimeRef = useRef(null);
  const decorationsRef = useRef([]);
  const debugDecorationsRef = useRef([]);
  const applyingRemoteRef = useRef(false);
  const latestRef = useRef({
    session,
    language,
    theme,
    readOnly,
    highlightedLine,
    onToggleBreakpoint,
    onStepOver,
    onStepBack,
    onSave,
    onRun,
    onCursorChange,
  });
  latestRef.current = {
    session,
    language,
    theme,
    readOnly,
    highlightedLine,
    onToggleBreakpoint,
    onStepOver,
    onStepBack,
    onSave,
    onRun,
    onCursorChange,
  };
  const [status, setStatus] = useState('loading');
  const [fallbackValue, setFallbackValue] = useState(() => session?.getText() || '');

  useEffect(() => {
    if (!session) return undefined;
    let disposed = false;
    let editor, model, observer, widgetRoot;
    const disposables = [];
    let unsubSession = null;

    setStatus('loading');
    setFallbackValue(session.getText());

    import('../monacoRuntime.js')
      .then(async runtime => {
        if (disposed || !hostRef.current) return;
        runtimeRef.current = runtime;
        const { monaco, editorLanguage } = runtime;
        await runtime.ensureEditorLanguage(latestRef.current.language);
        if (disposed || !hostRef.current) return;

        model = monaco.editor.createModel(
          session.getText(),
          editorLanguage(latestRef.current.language),
          runtime.codeModelUri(monaco),
        );
        model.setEOL(monaco.editor.EndOfLineSequence.LF);
        disposables.push(runtime.registerModelCompletions(monaco, model, () => latestRef.current.language));

        widgetRoot = document.createElement('div');
        widgetRoot.className = `monaco-editor ${latestRef.current.theme === 'dark' ? 'vs-dark' : 'vs'} agora-code-widgets`;
        (hostRef.current.closest('.canvas-app-page') || document.body).appendChild(widgetRoot);

        editor = monaco.editor.create(hostRef.current, {
          model,
          theme: latestRef.current.theme === 'dark' ? 'frelog-night' : 'frelog-notebook',
          readOnly: latestRef.current.readOnly,
          automaticLayout: true,
          fontSize: 13.5,
          lineHeight: 21,
          fontFamily: "'DM Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          tabSize: 2,
          insertSpaces: true,
          minimap: { enabled: true, scale: 1 },
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          cursorBlinking: 'smooth',
          lineNumbersMinChars: 4,
          glyphMargin: Boolean(latestRef.current.highlightedLine || latestRef.current.onToggleBreakpoint),
          padding: { top: 12, bottom: 16 },
          bracketPairColorization: { enabled: true },
          autoClosingBrackets: 'always',
          autoClosingQuotes: 'always',
          formatOnPaste: true,
          quickSuggestions: { other: true, comments: false, strings: false },
          suggestOnTriggerCharacters: true,
          fixedOverflowWidgets: true,
          overflowWidgetsDomNode: widgetRoot,
          editContext: false,
          ariaLabel: ui('IDE 실시간 공동 편집 에디터'),
        });
        editorRef.current = editor;

        const inputArea = editor.getDomNode()?.querySelector('textarea.inputarea');
        if (inputArea) {
          inputArea.id = `${editorId}-ide-monaco`;
          inputArea.name = 'ide-code-editor';
        }

        disposables.push(editor.onDidChangeModelContent(event => {
          if (applyingRemoteRef.current || latestRef.current.readOnly) return;
          if (event.changes?.length) {
            session.applyLocalEdits(event.changes);
          } else {
            session.applyLocalText(model.getValue());
          }
        }));

        disposables.push(editor.onDidChangeCursorSelection(event => {
          const sel = event.selection;
          if (!sel) return;
          latestRef.current.onCursorChange?.({
            startLine: sel.startLineNumber,
            startCol: sel.startColumn,
            endLine: sel.endLineNumber,
            endCol: sel.endColumn,
          }, () => model.getValueInRange(sel));
        }));

        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
          latestRef.current.onSave?.();
        });
        editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => {
          latestRef.current.onRun?.();
        });
        editor.addCommand(monaco.KeyCode.F10, () => {
          latestRef.current.onStepOver?.();
        });
        editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F10, () => {
          latestRef.current.onStepBack?.();
        });
        disposables.push(editor.onMouseDown(event => {
          if (!latestRef.current.onToggleBreakpoint) return;
          const targetType = event?.target?.type;
          const lineNumber = event?.target?.position?.lineNumber;
          if (!lineNumber) return;
          const glyphType = monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN;
          const lnType = monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS;
          if (targetType === glyphType || (targetType === lnType && latestRef.current.highlightedLine != null)) {
            latestRef.current.onToggleBreakpoint(lineNumber);
          }
        }));
        disposables.push(editor.addAction({
          id: 'ide-yjs-undo',
          label: ui('실행 취소 (공동 편집)'),
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ],
          precondition: '!editorReadonly',
          contextMenuGroupId: '9_cutcopypaste',
          contextMenuOrder: 0.1,
          run: () => { if (!latestRef.current.readOnly) session.undo(); },
        }));
        disposables.push(editor.addAction({
          id: 'ide-yjs-redo',
          label: ui('다시 실행 (공동 편집)'),
          keybindings: [
            monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyZ,
            monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY,
          ],
          precondition: '!editorReadonly',
          contextMenuGroupId: '9_cutcopypaste',
          contextMenuOrder: 0.2,
          run: () => { if (!latestRef.current.readOnly) session.redo(); },
        }));

        unsubSession = session.subscribe(({ text, isRemote, origin }) => {
          if (disposed || !model || model.isDisposed?.()) return;
          setFallbackValue(text);
          if (!isRemote && origin !== session.undoManager) return;
          const previous = model.getValue();
          if (previous === text) return;
          const change = textSpliceBetween(previous, text);
          const selections = (editor.getSelections() || []).map(sel => ({
            anchor: model.getOffsetAt(sel.getSelectionStart()),
            cursor: model.getOffsetAt(sel.getPosition()),
          }));
          const start = model.getPositionAt(change.index);
          const end = model.getPositionAt(change.index + change.deleteCount);
          applyingRemoteRef.current = true;
          try {
            editor.executeEdits(
              'ide-yjs-remote',
              [{ range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: change.insertText }],
              () => selections.map(sel => {
                const a = model.getPositionAt(Math.max(0, Math.min(text.length, moveTextPosition(sel.anchor, change))));
                const c = model.getPositionAt(Math.max(0, Math.min(text.length, moveTextPosition(sel.cursor, change))));
                return new monaco.Selection(a.lineNumber, a.column, c.lineNumber, c.column);
              }),
            );
          } finally {
            applyingRemoteRef.current = false;
          }
        });

        observer = new ResizeObserver(() => editor.layout());
        observer.observe(hostRef.current);
        setStatus('ready');
        editor.focus();
      })
      .catch(() => {
        if (!disposed) setStatus('failed');
      });

    return () => {
      disposed = true;
      unsubSession?.();
      observer?.disconnect();
      disposables.forEach(d => d.dispose());
      decorationsRef.current = [];
      debugDecorationsRef.current = [];
      editor?.setModel(null);
      editor?.dispose();
      model?.dispose();
      widgetRoot?.remove();
      editorRef.current = null;
      latestRef.current.onCursorChange?.(null);
    };
  }, [session, path]);

  useEffect(() => {
    const editor = editorRef.current;
    const runtime = runtimeRef.current;
    if (!editor || !runtime) return;
    editor.updateOptions({ readOnly });
    runtime.monaco.editor.setTheme(theme === 'dark' ? 'frelog-night' : 'frelog-notebook');
  }, [readOnly, theme, status]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    const runtime = runtimeRef.current;
    if (!model || !runtime) return;
    let cancelled = false;
    runtime.ensureEditorLanguage(language).then(() => {
      if (!cancelled && !model.isDisposed?.()) {
        runtime.monaco.editor.setModelLanguage(model, runtime.editorLanguage(language));
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [language, status]);

  // Render live remote collaborator cursors & selections via Monaco decorations.
  useEffect(() => {
    const editor = editorRef.current;
    const runtime = runtimeRef.current;
    const model = editor?.getModel();
    if (!editor || !runtime || !model || model.isDisposed?.()) return;
    const maxLine = model.getLineCount();
    const nextDecorations = [];
    for (const peer of Object.values(awareness || {})) {
      if (!peer?.cursor) continue;
      const startLine = Math.max(1, Math.min(maxLine, peer.cursor.startLine || 1));
      const endLine = Math.max(1, Math.min(maxLine, peer.cursor.endLine || startLine));
      const startCol = Math.max(1, Math.min(model.getLineMaxColumn(startLine), peer.cursor.startCol || 1));
      const endCol = Math.max(1, Math.min(model.getLineMaxColumn(endLine), peer.cursor.endCol || startCol));
      const label = `${peer.nickname || '?'}#${peer.tag_number ?? ''}`;
      nextDecorations.push({
        range: new runtime.monaco.Range(startLine, startCol, endLine, endCol),
        options: {
          className: 'ide-remote-selection',
          hoverMessage: { value: `**${label}**` },
          beforeContentClassName: 'ide-remote-cursor-caret',
          after: {
            content: ` ${label}`,
            inlineClassName: 'ide-remote-cursor-tag',
          },
        },
      });
    }
    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, nextDecorations);
  }, [awareness, status]);

  // Render live step-by-step execution line highlight & breakpoint dots in Monaco.
  useEffect(() => {
    const editor = editorRef.current;
    const runtime = runtimeRef.current;
    const model = editor?.getModel();
    if (!editor || !runtime || !model || model.isDisposed?.()) return;
    const showGutter = Boolean(highlightedLine || (breakpoints && breakpoints.size > 0) || onToggleBreakpoint);
    editor.updateOptions({ glyphMargin: showGutter });
    const maxLine = model.getLineCount();
    const nextDebug = [];
    if (breakpoints && typeof breakpoints[Symbol.iterator] === 'function') {
      for (const rawLine of breakpoints) {
        const ln = Number(rawLine);
        if (!Number.isInteger(ln) || ln < 1 || ln > maxLine) continue;
        nextDebug.push({
          range: new runtime.monaco.Range(ln, 1, ln, 1),
          options: {
            glyphMarginClassName: 'ide-debug-breakpoint-glyph',
            glyphMarginHoverMessage: { value: ui('{line}번 줄 중단점', { line: ln }) },
          },
        });
      }
    }
    if (Number.isInteger(highlightedLine) && highlightedLine >= 1 && highlightedLine <= maxLine) {
      nextDebug.push({
        range: new runtime.monaco.Range(highlightedLine, 1, highlightedLine, 1),
        options: {
          isWholeLine: true,
          className: 'ide-debug-active-line',
          glyphMarginClassName: 'ide-debug-active-glyph',
          overviewRuler: { color: '#7055d6', position: 4 },
        },
      });
    }
    if (Number.isInteger(nextLine) && nextLine >= 1 && nextLine <= maxLine && nextLine !== highlightedLine) {
      nextDebug.push({
        range: new runtime.monaco.Range(nextLine, 1, nextLine, 1),
        options: {
          isWholeLine: true,
          className: 'ide-debug-next-line',
        },
      });
    }
    debugDecorationsRef.current = editor.deltaDecorations(debugDecorationsRef.current, nextDebug);
    if (Number.isInteger(highlightedLine) && highlightedLine >= 1 && highlightedLine <= maxLine) {
      editor.revealLineInCenterIfOutsideViewport(highlightedLine);
    }
  }, [highlightedLine, nextLine, breakpoints, onToggleBreakpoint, status]);

  return (
    <div
      className="ide-monaco-container"
      data-status={status}
      onKeyDown={e => {
        e.stopPropagation();
        if (status !== 'ready' && !e.nativeEvent?.isComposing && (e.ctrlKey || e.metaKey) && !e.altKey) {
          const isZ = e.code === 'KeyZ' || e.key.toLowerCase() === 'z';
          const isY = e.code === 'KeyY' || e.key.toLowerCase() === 'y';
          if (e.key.toLowerCase() === 's' || e.code === 'KeyS') {
            e.preventDefault();
            onSave?.();
          } else if (!readOnly && isZ && !e.shiftKey) {
            e.preventDefault();
            session?.undo();
          } else if (!readOnly && (isY || (e.shiftKey && isZ))) {
            e.preventDefault();
            session?.redo();
          }
        }
      }}
    >
      <div ref={hostRef} className="ide-monaco-host" />
      {status === 'loading' && (
        <div className="ide-monaco-loading" role="status">
          <span className="loader" /> {ui('에디터를 불러오고 있습니다…')}
        </div>
      )}
      {status === 'failed' && (
        <textarea
          name="ide-fallback-code"
          className="ide-monaco-fallback"
          aria-label={ui('코드 편집')}
          readOnly={readOnly}
          value={fallbackValue}
          onSelect={e=>{
            const input=e.currentTarget;
            const pos=index=>input.value.slice(0,index).split('\n');
            const a=pos(input.selectionStart), b=pos(input.selectionEnd);
            onCursorChange?.({startLine:a.length,startCol:a.at(-1).length+1,endLine:b.length,endCol:b.at(-1).length+1}, () => input.value.slice(input.selectionStart,input.selectionEnd));
          }}
          onChange={e => {
            setFallbackValue(e.target.value);
            session?.applyLocalText(e.target.value);
          }}
        />
      )}
    </div>
  );
}
