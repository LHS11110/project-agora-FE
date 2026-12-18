import { canvasEditors } from "./mcp/canvasContext.js";
import { ui } from '../i18n/locale.js';
import { useUiLocale } from '../i18n/useUiLocale.js';
import { useEditingBoundary } from './useEditingBoundary.js';
import { useEffect, useId, useRef, useState } from 'react';
import { moveTextPosition, textSpliceBetween } from './collaborativeText.js';
import './canvas-code-editor.css';
import './code-completions.css';

/** One model per open block; remote updates preserve selections and view state. */
export default function CanvasCodeEditor({ value = '', language = 'javascript', inline = false, onChange, onUndo, onSave, onStopEditing, onRun, notebook = false }) {
  useUiLocale();
  const editorId = useId();
  const boundary = useEditingBoundary(true, onStopEditing, { pointerOnly: true });
  const hostRef = useRef(null);
  const editorRef = useRef(null);
  const runtimeRef = useRef(null);
  const applyingRemoteRef = useRef(false);
  const latest = useRef({ value, language, onChange, onUndo, onSave, onStopEditing, onRun, notebook });
  latest.current = { value, language, onChange, onUndo, onSave, onStopEditing, onRun, notebook };
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    let disposed = false;
    let editor, model, observer, widgetRoot;
    const subscriptions = [];
    import('./monacoRuntime.js').then(async runtime => {
      if (disposed) return;
      runtimeRef.current = runtime;
      const { monaco, editorLanguage } = runtime;
      await runtime.ensureEditorLanguage(latest.current.language);
      if (disposed) return;
      model = monaco.editor.createModel(String(latest.current.value), editorLanguage(latest.current.language), runtime.codeModelUri(monaco));
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
      subscriptions.push(runtime.registerModelCompletions(monaco, model, () => latest.current.language));
      const appearance = getComputedStyle(hostRef.current);
      // A dedicated unscaled owner supplies Monaco's CSS scope outside the canvas.
      widgetRoot=document.createElement('div');
      widgetRoot.className='monaco-editor vs-dark agora-code-widgets';
      widgetRoot.dataset.codeWidgetOwner=model.uri.toString();
      (hostRef.current.closest('.canvas-app-page')||document.body).appendChild(widgetRoot);
      editor = monaco.editor.create(hostRef.current, {
        model, theme: latest.current.notebook&&hostRef.current.closest('.canvas-app-page')?.dataset.theme!=='dark'?'frelog-notebook':'frelog-night', automaticLayout: true,
        fontSize: 13, lineHeight: 20,
        ...(inline ? { fontFamily: appearance.fontFamily, fontSize: parseFloat(appearance.fontSize) || 13, lineHeight: parseFloat(appearance.lineHeight) || 21, letterSpacing: 0 } : {}),
        fontLigatures: false, tabSize: 2, insertSpaces: true,
        minimap: { enabled: false }, scrollBeyondLastLine: false,
        lineNumbersMinChars: 3, padding: { top: inline ? 12 : 10, bottom: inline ? 12 : 10 },
        wordWrap: 'off', folding: !inline, glyphMargin: false,
        ...(inline ? { lineNumbers: 'off', lineDecorationsWidth: 12, overviewRulerLanes: 0, overviewRulerBorder: false, hideCursorInOverviewRuler: true, guides: { indentation: false, bracketPairs: false }, renderWhitespace: 'none', renderValidationDecorations: 'off' } : {}),
        quickSuggestions: { other: true, comments: false, strings: false },
        suggestOnTriggerCharacters: true, snippetSuggestions: 'top',
        quickSuggestionsDelay:120,suggestFontSize:13,suggestLineHeight:32,
        suggest:{showIcons:true,showStatusBar:true,showInlineDetails:true,preview:true,previewMode:'prefix',localityBonus:false,shareSuggestSelections:false},
        acceptSuggestionOnEnter:'smart',
        wordBasedSuggestions: 'off', tabCompletion: 'on',
        renderLineHighlight: inline ? 'none' : 'line', bracketPairColorization: { enabled: !inline },
        autoClosingBrackets: 'always', autoClosingQuotes: 'always',
        formatOnPaste: true, formatOnType: true,
        fixedOverflowWidgets:true,
        overflowWidgetsDomNode:widgetRoot,
        mouseWheelZoom: false,
        // Keep browser native editing contexts from retargeting pointer/focus events.
        editContext: false,
        scrollbar: { alwaysConsumeMouseWheel: true, vertical: 'hidden', horizontal: 'hidden', useShadows: false, verticalScrollbarSize: 0, horizontalScrollbarSize: 0 },
        ariaLabel: ui('공동 편집 코드 에디터'),
      });
      editorRef.current = editor;
      canvasEditors.set(hostRef.current, editor);
      const monacoTextarea = editor.getDomNode()?.querySelector('textarea.inputarea');
      if (monacoTextarea) {
        monacoTextarea.id = `${editorId}-monaco`;
        monacoTextarea.name = 'code-editor';
      }
      subscriptions.push(editor.onDidChangeModelContent(() => {
        if (!applyingRemoteRef.current) latest.current.onChange?.(model.getValue());
      }));
      if(latest.current.onRun)editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter,()=>latest.current.onRun?.());
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => latest.current.onSave?.());
      if(latest.current.onUndo)subscriptions.push(editor.addAction({id:'undo',label:ui('실행 취소'),contextMenuGroupId:'9_cutcopypaste',contextMenuOrder:0.5,keybindings:[monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ],run:()=>latest.current.onUndo?.()}));
      // Monaco measures CSS pixels. Observing the host handles object resizing
      // without rebuilding the editor or discarding the undo stack.
      observer = new ResizeObserver(() => editor.layout());
      observer.observe(hostRef.current);
      setStatus('ready');
    }).catch(() => { if (!disposed) setStatus('failed'); });
    return () => {
      disposed = true;
      observer?.disconnect();
      subscriptions.forEach(subscription => subscription.dispose());
      editor?.setModel(null);editor?.dispose(); model?.dispose();widgetRoot?.remove();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => { if (status === 'ready') editorRef.current?.focus(); }, [status]);

  useEffect(() => {
    const editor = editorRef.current;
    const runtime = runtimeRef.current;
    if (!editor || !runtime) return;
    const model = editor.getModel();
    const next = String(value).replace(/\r\n?/g, '\n');
    const previous = model.getValue();
    if (previous === next) return;
    const change = textSpliceBetween(previous, next);
    const selections = (editor.getSelections() || []).map(selection => ({
      anchor: model.getOffsetAt(selection.getSelectionStart()),
      cursor: model.getOffsetAt(selection.getPosition()),
    }));
    const start = model.getPositionAt(change.index);
    const end = model.getPositionAt(change.index + change.deleteCount);
    applyingRemoteRef.current = true;
    try {
      editor.pushUndoStop();
      editor.executeEdits('frelog-remote', [{ range: new runtime.monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: change.insertText }], () => selections.map(selection => {
        const anchor = model.getPositionAt(Math.max(0, Math.min(next.length, moveTextPosition(selection.anchor, change))));
        const cursor = model.getPositionAt(Math.max(0, Math.min(next.length, moveTextPosition(selection.cursor, change))));
        return new runtime.monaco.Selection(anchor.lineNumber, anchor.column, cursor.lineNumber, cursor.column);
      }));
      editor.pushUndoStop();
    } finally { applyingRemoteRef.current = false; }
  }, [value, status]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    const runtime = runtimeRef.current;
    if (!model || !runtime) return;
    let cancelled = false;
    runtime.ensureEditorLanguage(language).then(() => {
      if (!cancelled && !model.isDisposed?.()) runtime.monaco.editor.setModelLanguage(model, runtime.editorLanguage(language));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [language, status]);

  // Monaco moves focus between its input, widgets and native editing context.
  // Only an explicit pointer outside the object closes the editing session.
  return <div ref={boundary.ref} className={`canvas-code-editor${inline ? ' is-inline' : ''}`} data-status={status} onBlur={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} onPointerMove={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onKeyDown={event => {
    event.stopPropagation();
    if (status !== 'ready' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); onSave?.(); }
  }}>
    <div ref={hostRef} className="canvas-code-editor-host" />
    {status === 'loading' && <div className="canvas-code-editor-loading" role="status">{ui("코드 에디터를 불러오는 중…")}</div>}
    {status === 'failed' && <><p role="status">{ui("에디터를 불러오지 못했습니다. 기본 입력창에서 계속 편집할 수 있어요.")}</p><textarea id={`${editorId}-fallback`} name="code-editor-fallback" className="canvas-code-editor-fallback" autoFocus aria-label={ui("코드 편집")} value={value} onChange={event => onChange?.(event.target.value)} /></>}
  </div>;
}
