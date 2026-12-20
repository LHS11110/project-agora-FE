import FlowEditor from './flow/FlowEditor.jsx';
import { isFlow } from './flow/model.js';
import Timer from './CanvasTimer.jsx';
import { FrameBar } from './portfolio/FrameControls.jsx';
import { hasFrameControls } from './portfolio/frameModel.js';
import { canRasterStyle } from './styling/styledShapeRaster.js';
import {hasAnimation,hasRenderedAnimation} from './portfolio/portfolioModel.js';
import {useObjectAnimation} from './portfolio/animationStore.js';
import AnimatedVector from './portfolio/AnimatedVector.jsx';
import UploadedMedia from './media/UploadedMedia.jsx';
import ProjectObject from './projects/ProjectObject.jsx';
import {objectContentPropsEqual,objectContentView} from './objectContentCache.js';
import {renderValueEqual} from './canvasRenderEquality.js';
import {selectedScrollArea} from './editorWheel.js';
import RawNotebookObject from './notebook/NotebookObject.jsx';
import RawNotebookCellObject from './notebook/NotebookCellObject.jsx';
import RawCanvasImageContent from './CanvasImageContent.jsx';
import { supportsObjectCorners, objectCornerStyle, objectCornerRadius } from './objectCorners.js';
import './object-corners.css';
import { hasAdvancedStyle, buildDomSurfaceStyle, buildStrokeDashArray, filtersEqualDefault } from './styling/objectStyleModel.js';
import { ObjectStyleBackdrop, AdvancedShapeSurface, AdvancedConnectorSvg } from './styling/ObjectStyleSurface.jsx';
import './styling/object-styling.css';
import EditingSurface from './content/EditingSurface.jsx';
import { ui } from '../i18n/locale.js';
import { useUiLocale } from '../i18n/useUiLocale.js';
import { canvasObjectPropsEqual } from './canvasRenderEquality.js';
import { objectFontStyle } from './objectSize.js';
import './object-typography.css';
import { objectShadowStyle, noteShadowFilter } from './objectShadow.js';
import { strokeSelectionGeometry } from './strokeSelection.js';
import './object-shadow.css';
import RawPdfDocumentContent from './pdf/PdfDocumentContent.jsx';
import RawUserGroupContent from './userGroups/UserGroupContent.jsx';
import ConnectorBendHandles from '../components/canvas/ConnectorBendHandles.jsx';
import RawUnifiedTextContent from './content/UnifiedTextContent.jsx';
import RawTerminalObject from './runtime/TerminalObject.jsx';
import RawDesktopObject from './runtime/DesktopObject.jsx';
import RawBlueprintNode from './runtime/BlueprintNode.jsx';
import RawContainerObject from './containers/ContainerObject.jsx';
import RawContainerImageObject from './containers/ContainerImageObject.jsx';
import RawNetworkObject from './containers/NetworkObject.jsx';
import { NETWORK_ROLES } from './containers/networkModel.js';
import { KUBE_ROLES } from './containers/kubeModel.js';
import { AssemblerObject, ConveyorObject, PlacerObject } from './assembly/AssemblyObjects.jsx';
import { CANVAS_SPACE } from './canvasSpace.js';
import LogicLab from './logic/LogicLab.jsx';
import PaasObject from './containers/PaasObject.jsx';
import RawKubeObject from './containers/KubeObject.jsx';
import RawCanvasIdeObject from './ide/CanvasIdeObject.jsx';
import RawCanvasAgentRulesObject from './agentRules/CanvasAgentRulesObject.jsx';
import { isAgentRulesObject } from './agentRules/agentRulesModel.js';
import RawCanvasCodeVizObject from './codeViz/CanvasCodeVizObject.jsx';
import { isCodeVizObject } from './codeViz/codeVizModel.js';
import RawGraphObject from './graph/GraphObject.jsx';
import RawCadObject from './cad/CadObject.jsx';
import RuntimeCodeFrame from './runtime/RuntimeCodeFrame.jsx';
import { contentMode, isHtmlContent, isTextContent } from './content/contentPresentation.js';
import RawConnectorLabel from '../components/canvas/ConnectorLabel.jsx';
import ConnectorSelectionEffect from '../components/canvas/ConnectorSelectionEffect.jsx';
import { observeConnectorObject, updateConnectorObjectObservation, unobserveConnectorObject } from './connectors/objectMetrics.js';
import { useEditingBoundary } from './useEditingBoundary.js';
import './image-object.css';
import { scaleObjectElement } from './ScalableObjectContent.jsx';
import { handleObjectDoubleClick } from './objectDoubleClick.js';
import { GpuShellContext } from './gpuObjects/GpuShellContext.js';
import { cloneElement, memo, useContext, useEffect, useId, useMemo, useLayoutEffect, useRef, useState } from 'react';
import {PresentationContext} from './portfolio/presentationContext.js';
import { getObjectRevealPhase, useVisibilityPreview } from './portfolio/animationReveal.js';
import Icon from '../components/Icon.jsx';
import MarkdownText from '../components/MarkdownText.jsx';
import RawEditableTable from '../components/EditableTable.jsx';
import RawChartView from './charts/ChartView.jsx';
import RawValueObject from './values/ValueObject.jsx';
import RawQuestionCard from './questions/QuestionCard.jsx';
import RawSharedMediaContent from '../components/SharedMediaContent.jsx';
import ResizeHandles from '../components/ResizeHandles.jsx';
import ConnectorArrowheads from '../components/canvas/ConnectorArrowheads.jsx';
import './object-interaction.css';
import './markdown-text.css';
import { shapeArrowGeometry } from '../components/shapeArrowGeometry.js';
import { updateTableValue } from '../components/tableModel.js';
import { stickyNoteColors } from './canvasConstants.js';
import { moveTextPosition, textSpliceBetween } from './collaborativeText.js';

const NotebookObject=memo(RawNotebookObject,objectContentPropsEqual);
const NotebookCellObject=memo(RawNotebookCellObject,objectContentPropsEqual);
const CanvasImageContent=memo(RawCanvasImageContent,objectContentPropsEqual);
const PdfDocumentContent=memo(RawPdfDocumentContent,objectContentPropsEqual);
const UserGroupContent=memo(RawUserGroupContent,objectContentPropsEqual);
const TerminalObject=memo(RawTerminalObject,objectContentPropsEqual);
const DesktopObject=memo(RawDesktopObject,objectContentPropsEqual);
const BlueprintNode=memo(RawBlueprintNode,objectContentPropsEqual);
const ContainerObject=memo(RawContainerObject,objectContentPropsEqual);
const ContainerImageObject=memo(RawContainerImageObject,objectContentPropsEqual);
const NetworkObject=memo(RawNetworkObject,objectContentPropsEqual);
const KubeObject=memo(RawKubeObject,objectContentPropsEqual);
const CanvasIdeObject=memo(RawCanvasIdeObject,objectContentPropsEqual);
const CanvasAgentRulesObject=memo(RawCanvasAgentRulesObject,objectContentPropsEqual);
const CanvasCodeVizObject=memo(RawCanvasCodeVizObject,objectContentPropsEqual);
const GraphObject=memo(RawGraphObject,objectContentPropsEqual);
const CadObject=memo(RawCadObject,objectContentPropsEqual);
const UnifiedTextContent=memo(RawUnifiedTextContent,objectContentPropsEqual);
const EditableTable=memo(RawEditableTable,objectContentPropsEqual);
const ChartView=memo(RawChartView,objectContentPropsEqual);
const ValueObject=memo(RawValueObject,objectContentPropsEqual);
const QuestionCard=memo(RawQuestionCard,objectContentPropsEqual);
const SharedMediaContent=memo(RawSharedMediaContent,objectContentPropsEqual);
const ConnectorLabel=memo(RawConnectorLabel,objectContentPropsEqual);

const EMPTY_LINKS=[];
function CanvasObjectView({ presentationHidden=false, mediaWritable, readOnly=false, canExecute=true, id, item, notebookCells=[],notebookSiblingCells=[],notebookParent=null,notebookOrder=0,notebookCellCount=0,containerImages=EMPTY_LINKS, connectedCode=null, networkView=null,bounds, selected, allowSingleSelectionControls, activeTool, connectionStartId, editing, dirty, remoteEditors = [], connectorCurve, viewSize, token, runtimeStore, onUndo, onStartEditing, onTextChange, onTextColorChange, onMetadataChange, onFormulaChange, onTableChange, onQuestionChange, onStopEditing, onSave, onPointerDown, onResizeStart, onArrowBendStart, onPointerMove, onPointerUp, onCopy, onConnectorDoubleClick }) {
  useUiLocale();
  const fieldId = useId();
  const presentation=useContext(PresentationContext);
  const shellCtx = useContext(GpuShellContext);
  const idKey = String(id);
  const gpuShell = shellCtx?.ids ? shellCtx.ids.has(idKey) : shellCtx?.has?.(idKey) === true;
  const gpuPreparing = gpuShell && shellCtx?.preparingId === idKey;
  const isCustomRoleShape = Boolean(item.runtimeRole) || isFlow(item) || isAgentRulesObject(item) || isCodeVizObject(item);
  const gpuLightShell = gpuShell && !gpuPreparing && !editing
    && !['stroke', 'connector', 'frame'].includes(item.kind)
    && !(item.kind === 'shape' && !isCustomRoleShape);
  const contentLatest=useRef(null);contentLatest.current={id,onTableChange,onQuestionChange,onStartEditing,onStopEditing};
  const contentActions=useMemo(()=>({
    change:patch=>{const c=contentLatest.current;return c.onQuestionChange(c.id,patch);},
    page:pdfPage=>{const c=contentLatest.current;return c.onQuestionChange(c.id,{pdfPage});},
    table:(location,value)=>{const c=contentLatest.current;return c.onTableChange(c.id,current=>updateTableValue(current,location,value));},
    start:()=>{const c=contentLatest.current;return c.onStartEditing(c.id);},
    stop:()=>{const c=contentLatest.current;return c.onStopEditing(c.id);},
  }),[]);
  const collaborativeValue = String(item.kind === 'code' ? item.code || '' : item.text || '');
  const geometryElementRef = useRef(null);
  const observedMetricsElRef = useRef(null);
  const measuredItemRef = useRef(null);
  useLayoutEffect(() => {
    const element = geometryElementRef.current;
    if (!element || gpuLightShell || ['stroke', 'connector'].includes(item.kind)) {
      if (observedMetricsElRef.current) {
        unobserveConnectorObject(observedMetricsElRef.current);
        observedMetricsElRef.current = null;
      }
      measuredItemRef.current = item;
      return undefined;
    }
    if (observedMetricsElRef.current !== element) {
      if (observedMetricsElRef.current) unobserveConnectorObject(observedMetricsElRef.current);
      observedMetricsElRef.current = element;
      observeConnectorObject(element, item);
    } else {
      updateConnectorObjectObservation(element, measuredItemRef.current, item);
    }
    measuredItemRef.current = item;
    return undefined;
  }, [item, gpuLightShell]);
  useEffect(() => () => {
    if (observedMetricsElRef.current) {
      unobserveConnectorObject(observedMetricsElRef.current);
      observedMetricsElRef.current = null;
    }
  }, []);
  const collaborativeEditorRef = useRef(null);
  const selectingPointerRef = useRef(false);
  const collaborativeSelectionRef = useRef(null);
  const displayedCollaborativeValueRef = useRef(collaborativeValue);
  const remoteEditorLabel = remoteEditors.length
    ? ui("함께 편집 중 · {v0}{v1}", {
  v0: remoteEditors.slice(0, 2).map(editor => `${editor.nickname}#${editor.tag_number}`).join(', '),
  v1: remoteEditors.length > 2 ? ui(" 외 {v0}명", {
    v0: remoteEditors.length - 2
  }) : ''
})
    : '';
  const rememberCollaborativeSelection = (event) => {
    const editor = event.currentTarget;
    displayedCollaborativeValueRef.current = editor.value;
    collaborativeSelectionRef.current = {
      start: editor.selectionStart,
      end: editor.selectionEnd,
      direction: editor.selectionDirection || 'none',
    };
  };
  const handleCollaborativeInput = (event) => {
    const editor = event.currentTarget;
    displayedCollaborativeValueRef.current = editor.value;
    collaborativeSelectionRef.current = {
      start: editor.selectionStart,
      end: editor.selectionEnd,
      direction: editor.selectionDirection || 'none',
    };
    onTextChange(id, editor.value);
  };
  useLayoutEffect(() => {
    const editor = collaborativeEditorRef.current;
    const previousValue = displayedCollaborativeValueRef.current;
    if (editor && document.activeElement === editor && previousValue !== collaborativeValue) {
      const change = textSpliceBetween(previousValue, collaborativeValue);
      const selection = collaborativeSelectionRef.current;
      if (selection) {
        const start = Math.max(0, Math.min(collaborativeValue.length, moveTextPosition(selection.start, change)));
        const end = Math.max(0, Math.min(collaborativeValue.length, moveTextPosition(selection.end, change)));
        editor.setSelectionRange(start, end, selection.direction);
        collaborativeSelectionRef.current = { start, end, direction: selection.direction };
      }
    }
    displayedCollaborativeValueRef.current = collaborativeValue;
  }, [collaborativeValue]);
  const editingBoundary = useEditingBoundary(editing && item.kind === 'note', () => {
    onStopEditing(id);
    if (item.kind === 'note' && dirty) onSave(id, { silent: true });
  });
  const width = Number(item.width) || ({ image: 0.3, code: 0.32, shape: 0.14, math: 0.2, text: 0.22, note: 0.22, table: 0.42, link: 0.3 }[item.kind] || 0.2);
  const height = Number(item.height) || ({ shape: 0.12, math: 0.09, text: 0.12, note: 0.15, table: 0.32, link: 0.15 }[item.kind] || 0.2);
  const shadowStyle = (item?.kind === 'user-group' || item?.runtimeRole === 'graph' || item?.runtimeRole === 'cad-3d') && item.shadowEnabled !== true
    ? { '--object-shadow-box': 'none', '--object-shadow-filter': 'none' }
    : objectShadowStyle(item);
  const isVectorShape = item.kind === 'shape' && !isCustomRoleShape;
  const isDomStylable = !['connector', 'stroke'].includes(item.kind) && !isVectorShape;
  const { parsed: parsedStyle, inline: domSurfaceStyle } = buildDomSurfaceStyle(item);
  const advancedStyled = hasAdvancedStyle(item);
  const hasStyledFilter = Boolean(domSurfaceStyle['--styled-filter']) && isDomStylable;
  const hasCustomFillOrCorner = parsedStyle.explicitFills || parsedStyle.cornerRadius?.explicit;
  const style = {
    ...objectFontStyle(item),
    ...shadowStyle,
    ...(!['connector', 'stroke'].includes(item.kind) ? domSurfaceStyle : {}),
    left: `${(Number(item.x) || 0) * 100}%`,
    top: `${(Number(item.y) || 0) * 100}%`,
    width: `${width * 100}%`,
    '--object-color': item.color || '#617d68',
    '--object-rotation': `${Number(item.rotation) || 0}deg`,
  };
  if (item.kind === 'connector' && domSurfaceStyle.opacity != null) style.opacity = domSurfaceStyle.opacity;
  if (item.height) style.height = `${height * 100}%`;
  if (item.kind === 'note') { const filter = noteShadowFilter(item); if (filter) style['--note-shadow-filter'] = filter; }
  const movable = activeTool === 'select' && selected && !item.locked && !readOnly;
  const { previewHidden, previewSelected } = useVisibilityPreview();
  const [, setRevealClockTick] = useState(0);
  const reveal = getObjectRevealPhase(item);
  useEffect(() => {
    if (!reveal.hiddenFlag || !reveal.revealAfterAnimation) return undefined;
    const now = Date.now();
    let nextTarget = 0;
    if (reveal.phase === 'delayed' && reveal.revealAt > now) nextTarget = reveal.revealAt;
    else if (reveal.phase === 'animating' && reveal.completeAt > now) nextTarget = reveal.completeAt;
    if (!nextTarget) return undefined;
    const timer = setTimeout(() => setRevealClockTick((n) => n + 1), Math.max(16, nextTarget - now + 12));
    return () => clearTimeout(timer);
  }, [reveal.hiddenFlag, reveal.revealAfterAnimation, reveal.phase, reveal.revealAt, reveal.completeAt]);
  const hiddenNow = reveal.phase === 'hidden' || reveal.phase === 'delayed';
  const showHiddenPreview = hiddenNow && (previewHidden || Boolean(previewSelected && selected && reveal.phase === 'hidden')) && !presentation;
  const domVisiblyHidden = hiddenNow && !showHiddenPreview;
  const styleClasses = [
    advancedStyled && isDomStylable ? 'canvas-object-styled' : '',
    advancedStyled && isDomStylable && parsedStyle.explicitFills ? 'has-styled-fills' : '',
    advancedStyled && isDomStylable && parsedStyle.stroke?.explicit ? 'has-styled-stroke' : '',
    advancedStyled && isDomStylable && parsedStyle.cornerRadius?.explicit ? 'has-styled-radius' : '',
    isDomStylable && domSurfaceStyle.backdropFilter ? 'has-backdrop-blur' : '',
    parsedStyle.typography?.explicit ? 'has-custom-typography' : '',
    parsedStyle.typography?.explicit && parsedStyle.typography.textColor ? 'has-typo-color' : '',
    parsedStyle.typography?.explicit && parsedStyle.typography.overflowMode === 'truncate' ? 'has-typo-truncate' : '',
    parsedStyle.autoLayout?.enabled ? 'has-auto-layout' : '',
    parsedStyle.autoLayout?.widthMode === 'hug' ? 'has-auto-layout-hug-w' : '',
    parsedStyle.autoLayout?.heightMode === 'hug' ? 'has-auto-layout-hug-h' : '',
    hasStyledFilter ? 'has-styled-filter' : '',
    item.kind === 'note' && hasCustomFillOrCorner ? 'has-custom-note-style' : '',
  ].filter(Boolean).join(' ');
  const classes = `canvas-object${presentationHidden?' presentation-entrance-pending':''}${domVisiblyHidden ? ' canvas-object-hidden' : ''}${showHiddenPreview ? ' canvas-object-hidden-preview' : ''} canvas-object-${item.kind}${movable ? ' movable' : ''}${selected ? ' selected' : ''}${connectionStartId === id ? ' connection-source' : ''}${item.height ? ' has-custom-height' : ''}${styleClasses ? ` ${styleClasses}` : ''}${gpuShell ? ' gpu-shell' : ''}`;
  const handlers = {
    ...(supportsObjectCorners(item) ? { 'data-corner-style': objectCornerStyle(item) } : {}),
    ...(item?.kind === 'user-group' ? { 'data-shadow': item.shadowEnabled === true ? 'true' : 'false' } : {}),
    ref: editingBoundary.ref,
    'data-item-id': id,
    onDoubleClickCapture: (event) => handleObjectDoubleClick(event, { id, item, activeTool, editing, onStartEditing, onConnectorDoubleClick }),
    onPointerDownCapture: (event) => {
      if (activeTool === 'connect' && event.button === 0 && !['connector', 'stroke'].includes(item.kind)) {
        selectingPointerRef.current = false;
        event.preventDefault(); event.stopPropagation();
        onPointerDown(event, id, item);
        return;
      }
      if (event.target.closest?.('[data-object-action]')) { selectingPointerRef.current = false; return; }
      if (editing || event.target.closest?.('.canvas-code-editor')) { selectingPointerRef.current = false; return; }
      selectingPointerRef.current = activeTool === 'select' && !selected && event.button === 0
        && !event.shiftKey;
      if (!selectingPointerRef.current) return;
      event.preventDefault(); event.stopPropagation();
      onPointerDown(event, id, item);
    },
    onClickCapture: (event) => {
      if (activeTool === 'connect') {
        selectingPointerRef.current = false;
        event.preventDefault(); event.stopPropagation();
        return;
      }
      if (event.target.closest?.('[data-object-action]')) { selectingPointerRef.current = false; return; }
      if (editing || event.target.closest?.('.canvas-code-editor')) { selectingPointerRef.current = false; return; }
      if (!selectingPointerRef.current && (editing || !event.target.closest?.('a'))) return;
      selectingPointerRef.current = false;
      event.preventDefault(); event.stopPropagation();
    },
    onPointerDown: (event) => { if (editing || (selected && selectedScrollArea(event.target))) { event.stopPropagation(); return; } onPointerDown(event, id, item); },
    onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onLostPointerCapture: onPointerUp,
  };
  useObjectAnimation(id, geometryElementRef, editing, Boolean(reveal.hiddenFlag && reveal.revealAfterAnimation));
  const resizeHandles = selected && !item.locked && !readOnly && allowSingleSelectionControls && movable && !editing && item.kind !== 'connector'
    ? <ResizeHandles onPointerDown={(event, handle) => onResizeStart(event, id, item, handle)} />
    : null;
  // Keep content mounted when selection adds controls, preserving double-click targets.
  const styleBackdrop = advancedStyled && isDomStylable
    ? <ObjectStyleBackdrop key="canvas-object-style-backdrop" id={id} item={item} />
    : null;
  const withResizeHandles = (element) => { const framed=scaleObjectElement(cloneElement(element,
    { ref: node => { geometryElementRef.current = node; editingBoundary.ref.current = node; }, className: `${element.props.className}${item.locked ? ' object-locked' : ''}${resizeHandles ? ' resizeable' : ''}` },
    <>{styleBackdrop}{element.props.children}{showHiddenPreview && <span className="object-hidden-badge" title={ui("숨겨진 객체")}><Icon name="eyeOff" size={11} /></span>}{item.aiGenerated === true && <span className="object-hidden-badge object-ai-generated-badge" title={ui('AI 에이전트 생성')}>{ui('AI 생성')}</span>}{selected && item.locked && <span className="object-lock-badge" title={ui("잠긴 객체")}><Icon name="lock" size={12}/></span>}{resizeHandles && <button type="button" className="object-move-handle" aria-label={ui("선택한 객체 이동")} title={ui("잡고 끌어 객체 이동")} onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); onPointerDown(event, id, item); }}><Icon name="move" size={16} /></button>}{resizeHandles}</>), item);
    return isTextContent(item)&&contentMode(item)==='code'?<RuntimeCodeFrame id={id} item={item} store={runtimeStore}>{framed}</RuntimeCodeFrame>:framed;
  };


  // GPU-only non-editing shell: render only a lightweight empty handle/hit box over
  // the exact WebGPU picture (zero heavy content DOM, effects, or observers).
  if (gpuLightShell) {
    const drawn = shellCtx?.gpuStore?.drawn?.(id, item);
    const shellWidthPct = drawn?.width > 0 && viewSize.width > 0 ? drawn.width / viewSize.width * 100 : width * 100;
    const shellHeightPct = item.height
      ? height * 100
      : drawn?.height > 0 && viewSize.height > 0
        ? drawn.height / viewSize.height * 100
        : bounds
          ? Math.max(0.005, bounds.maxY - bounds.minY) * 100
          : height * 100;
    const shellStyle = {
      ...style,
      width: `${shellWidthPct}%`,
      height: `${shellHeightPct}%`,
      ...(item.kind === 'note' ? { '--sticky-note-rotation': `${Number(item.rotation) || -1}deg` } : {}),
    };
    const kindClass = item.kind === 'note' ? ' sticky-note-object'
      : item.kind === 'user-group' ? ' user-group-object'
      : isTextContent(item) ? ` unified-content-object ${contentMode(item) === 'code' ? 'code-object' : 'text-object'}`
      : '';
    return <div
      key={id}
      className={`${classes}${kindClass}${item.locked ? ' object-locked' : ''}${resizeHandles ? ' resizeable' : ''}`}
      style={shellStyle}
      {...handlers}
      ref={node => { geometryElementRef.current = node; editingBoundary.ref.current = node; }}
    >
      {showHiddenPreview && <span className="object-hidden-badge" title={ui("숨겨진 객체")}><Icon name="eyeOff" size={11} /></span>}
      {selected && item.locked && <span className="object-lock-badge" title={ui("잠긴 객체")}><Icon name="lock" size={12} /></span>}
      {resizeHandles && <button type="button" className="object-move-handle" aria-label={ui("선택한 객체 이동")} title={ui("잡고 끌어 객체 이동")} onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); onPointerDown(event, id, item); }}><Icon name="move" size={16} /></button>}
      {resizeHandles}
    </div>;
  }

  if(item.kind==='frame'){const frameRadius=objectCornerRadius(item, width * viewSize.width, height * viewSize.height);const frameStroke=parsedStyle.stroke;const frameDash=frameStroke.explicit?buildStrokeDashArray(frameStroke):undefined;return withResizeHandles(<div className={`${classes} portfolio-frame-object`} style={{...style,pointerEvents:'none'}} {...handlers}>
    <svg className="portfolio-frame-outline" width="100%" height="100%"><rect x="1" y="1" width="calc(100% - 2px)" height="calc(100% - 2px)" rx={frameRadius} ry={frameRadius} fill="none" style={frameStroke.explicit?{stroke:frameStroke.enabled?frameStroke.color:'none',strokeWidth:frameStroke.width,strokeDasharray:frameDash}:undefined}/><rect className="portfolio-frame-hit" x="1" y="1" width="calc(100% - 2px)" height="calc(100% - 2px)" rx={frameRadius} ry={frameRadius}/></svg>
    <span className="portfolio-frame-caption">{item.title||ui('프레임')}</span>
    {hasFrameControls(item)&&<FrameBar id={id} item={item} controls={runtimeStore?.frames} canExecute={canExecute} canWrite={!readOnly}/>}
  </div>);}
  if (item.kind === 'shape' && item.runtimeRole==='timer') return withResizeHandles(<div className={classes} style={style} {...handlers}><Timer state={item} onChange={readOnly||item.locked?undefined:contentActions.change}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='notebook') return withResizeHandles(<div className={`${classes} notebook-object`} style={style} {...handlers}><NotebookObject id={id} item={item} cellItems={notebookCells} store={runtimeStore} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='notebook-cell') return withResizeHandles(<div className={`${classes} notebook-cell-object`} style={style} {...handlers}><NotebookCellObject id={id} item={item} notebook={notebookParent} notebookSiblings={notebookSiblingCells} notebookOrder={notebookOrder} notebookCellCount={notebookCellCount} store={runtimeStore} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='terminal') return withResizeHandles(<div className={`${classes} terminal-object`} style={style} {...handlers}><TerminalObject id={id} item={item} onTitleChange={readOnly || item.locked ? undefined : contentActions.change} store={runtimeStore} selected={selected && activeTool==='select'} canExecute={canExecute}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='desktop') return withResizeHandles(<div className={`${classes} desktop-object`} style={style} {...handlers}><DesktopObject id={id} item={item} store={runtimeStore} selected={selected && allowSingleSelectionControls && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='container') return withResizeHandles(<div className={`${classes} container-object`} style={style} {...handlers}><ContainerObject id={id} item={item} store={runtimeStore} links={containerImages} networkView={networkView} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='container-image') return withResizeHandles(<div className={`${classes} container-object container-image-object`} style={style} {...handlers}><ContainerImageObject id={id} item={item} store={runtimeStore} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && NETWORK_ROLES.includes(item.runtimeRole)) return withResizeHandles(<div className={`${classes} container-object network-object`} data-network-role={item.runtimeRole} style={style} {...handlers}><NetworkObject id={id} item={item} store={runtimeStore} view={networkView} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole === 'logic-lab') return withResizeHandles(
    <div className={`${classes} logic-lab-object`} style={style} {...handlers}>
      <LogicLab id={id} circuit={item.circuit} getItems={runtimeStore.logicItems} selected={selected && activeTool==='select'}
        readOnly={readOnly||item.locked} onChange={onQuestionChange}/>
    </div>);
  if (item.kind === 'shape' && item.runtimeRole === 'paas-app') return withResizeHandles(
    <div className={`${classes} container-object paas-object`} style={style} {...handlers}>
      <PaasObject key={runtimeStore.canvasId} request={runtimeStore.paas} id={id} item={item} links={containerImages}
        selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/>
    </div>);
  if (item.kind === 'shape' && KUBE_ROLES.includes(item.runtimeRole)) return withResizeHandles(<div className={`${classes} container-object kube-object`} data-kube-role={item.runtimeRole} style={style} {...handlers}><KubeObject id={id} item={item} store={runtimeStore} links={containerImages} view={networkView} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='assembler') return withResizeHandles(<div className={`${classes} container-object assembly-object-frame`} style={style} {...handlers}><AssemblerObject id={id} item={item} store={runtimeStore} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} /></div>);
  if (item.kind === 'shape' && item.runtimeRole==='conveyor') return withResizeHandles(<div className={`${classes} conveyor-object`} style={style} {...handlers}><ConveyorObject id={id} item={item} store={runtimeStore} selected={selected && allowSingleSelectionControls && activeTool==='select'} readOnly={readOnly||item.locked} vertical={height * CANVAS_SPACE.height > width * CANVAS_SPACE.width} /></div>);
  if (item.kind === 'shape' && item.runtimeRole==='storage-bin') return withResizeHandles(<div className={classes + ' placer-object'} style={style} {...handlers}><div className="assembly-placer storage-bin"><header><Icon name="archive" size={18}/><strong>{ui('보관함')}</strong><small>{ui('{count}개', { count: networkView?.count || 0 })} · {ui('객체를 끌어 넣으세요')}</small></header></div></div>);
  if (item.kind === 'shape' && item.runtimeRole==='placer') return withResizeHandles(<div className={`${classes} placer-object`} style={style} {...handlers}><PlacerObject id={id} item={item} store={runtimeStore} selected={selected && allowSingleSelectionControls && activeTool==='select'} readOnly={readOnly||item.locked} count={networkView?.count || 0} /></div>);
  if (item.kind === 'shape' && item.runtimeRole==='ide') return withResizeHandles(<div className={`${classes} ide-object`} style={style} {...handlers}><CanvasIdeObject id={id} item={item} store={runtimeStore} selected={selected && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (isFlow(item)) return withResizeHandles(<div className={classes} style={style} {...handlers}>
    <FlowEditor view={runtimeStore.flowView("canvas:"+id)} invalidate={runtimeStore.invalidateFlow} canRun={canExecute} openIde={() => runtimeStore.openIdeService('', { ideTab: 'flow', flowId: id })} id={id} item={item} onChange={onQuestionChange} readOnly={readOnly || item.locked} interactive={selected && allowSingleSelectionControls && activeTool === 'select'}/>
  </div>);
  if (isAgentRulesObject(item)) return withResizeHandles(<div className={`${classes} agent-rules-object`} style={style} {...handlers}><CanvasAgentRulesObject id={id} item={item} store={runtimeStore} selected={selected && allowSingleSelectionControls && activeTool==='select'} readOnly={readOnly||item.locked} onChange={onQuestionChange}/></div>);
  if (isCodeVizObject(item)) return withResizeHandles(<div className={`${classes} code-viz-object`} style={style} {...handlers}><CanvasCodeVizObject id={id} item={item} store={runtimeStore} connectedCode={connectedCode} selected={selected && allowSingleSelectionControls && activeTool==='select'} readOnly={readOnly||item.locked} canExecute={canExecute} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='graph') return withResizeHandles(<div className={`${classes} graph-object frameless-graph-object`} style={style} {...handlers}><GraphObject id={id} item={item} selected={selected && allowSingleSelectionControls && activeTool==='select'} readOnly={readOnly||item.locked} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && item.runtimeRole==='cad-3d') return withResizeHandles(<div className={`${classes} cad-object frameless-cad-object`} style={style} {...handlers}><CadObject id={id} item={item} selected={selected && allowSingleSelectionControls && activeTool==='select'} readOnly={readOnly||item.locked} onChange={onQuestionChange}/></div>);
  if (item.kind === 'shape' && ['executor', 'output'].includes(item.runtimeRole)) return withResizeHandles(<div className={`${classes} blueprint-object${item.runtimeRole==='executor'?' blueprint-executor-object':''}`} style={style} {...handlers}><BlueprintNode id={id} item={item} store={runtimeStore} selected={selected} canExecute={canExecute} canReset={canExecute&&!readOnly} /></div>);
  if (item.kind === 'pdf') return withResizeHandles(<div className={`${classes} pdf-object`} style={style} {...handlers}><PdfDocumentContent item={item} token={token} interactive={selected && activeTool === 'select'} canChangePage={mediaWritable??(!readOnly&&!item.locked)} onPageChange={contentActions.page}/></div>);
  if (item.kind === 'user-group') return withResizeHandles(<div className={`${classes} user-group-object`} style={style} {...handlers}><UserGroupContent item={item} token={token} /></div>);
  if (item.kind === 'stroke') {
    const geometry = strokeSelectionGeometry(item, viewSize);
    if (!geometry) return null;
    const strokeStyle = { ...style, left: `${geometry.x / viewSize.width * 100}%`, top: `${geometry.y / viewSize.height * 100}%`, width: `${geometry.width / viewSize.width * 100}%`, height: `${geometry.height / viewSize.height * 100}%` };
    const point = geometry.points[0];
    return withResizeHandles(<div className={classes} style={strokeStyle} {...handlers} aria-label={ui("드로잉 객체")}>
      {(hasAnimation(item) || showHiddenPreview)&&<AnimatedVector id={id} item={item} world={viewSize} origin={{x:geometry.x,y:geometry.y}}/>}
      <svg className="stroke-selection-path" fill="none" stroke="transparent" viewBox={`0 0 ${geometry.width} ${geometry.height}`} preserveAspectRatio="none" aria-hidden="true">
        {geometry.points.length === 1 ? <circle cx={point.x} cy={point.y} r=".1" strokeWidth={geometry.hitWidth} />
          : <polyline points={geometry.points.map(p => `${p.x},${p.y}`).join(' ')} strokeWidth={geometry.hitWidth} />}
      </svg>
    </div>);
  }
  if (item.kind === 'connector') {
    const vectorStyle = { ...style, left: `${(bounds?.minX ?? 0) * 100}%`, top: `${(bounds?.minY ?? 0) * 100}%`, width: `${Math.max(0.01, (bounds?.maxX ?? 0.2) - (bounds?.minX ?? 0)) * 100}%`, height: `${Math.max(0.01, (bounds?.maxY ?? 0.12) - (bounds?.minY ?? 0)) * 100}%` };
    const geometryWidth = Math.max(1, (bounds.maxX - bounds.minX) * viewSize.width);
    const geometryHeight = Math.max(1, (bounds.maxY - bounds.minY) * viewSize.height);
    const offsetX = bounds.minX * viewSize.width;
    const offsetY = bounds.minY * viewSize.height;
    if (!connectorCurve?.points?.length) return <div className={`${classes} broken-connector-object`} style={vectorStyle} {...handlers}>{ui("연결 경로를 표시할 수 없습니다")}</div>;
    const curvePath = connectorCurve?.points.map((point, index) => `${index ? 'L' : 'M'}${point.x - offsetX} ${point.y - offsetY}`).join(' ');
    const connectorEnds = [connectorCurve?.start, connectorCurve?.end].filter(Boolean);
    const bendHandle = selected && !item.locked && !readOnly && allowSingleSelectionControls && movable && !editing
      ? <ConnectorBendHandles geometry={connectorCurve} offsetX={offsetX} offsetY={offsetY} width={geometryWidth} height={geometryHeight} onStart={(event, index) => onArrowBendStart(event, id, item, index)} />
      : null;
    return withResizeHandles(<div key={id} className={`${classes} vector-object-hit`} style={vectorStyle} data-item-id={id} {...handlers} title={ui("한 번 클릭해 선택 · 두 번 클릭해 연결된 객체로 이동")}>{(advancedStyled || showHiddenPreview || (reveal.hiddenFlag && reveal.revealAfterAnimation && (reveal.phase === 'delayed' || reveal.phase === 'animating')))
      ? <AdvancedConnectorSvg id={id} item={item} geometry={connectorCurve} offsetX={offsetX} offsetY={offsetY} width={geometryWidth} height={geometryHeight} />
      : (curvePath && <svg className="connector-hit-path" viewBox={`0 0 ${geometryWidth} ${geometryHeight}`} preserveAspectRatio="none" aria-hidden="true"><path d={curvePath} />{connectorEnds.map((point, index) => <circle key={index} cx={point.x - offsetX} cy={point.y - offsetY} r="9" />)}<ConnectorArrowheads visualStyle={item.visualStyle} seed={id} geometry={connectorCurve} offsetX={offsetX} offsetY={offsetY} strokeWidth={Number(item.strokeWidth) || 1.5} /></svg>)}{selected && <ConnectorSelectionEffect geometry={connectorCurve} offsetX={offsetX} offsetY={offsetY} width={geometryWidth} height={geometryHeight} color={item.color} strokeWidth={item.strokeWidth} />}<ConnectorLabel item={item} geometry={connectorCurve} offsetX={offsetX} offsetY={offsetY} />{bendHandle}</div>);
  }
  if (item.kind === 'image') return withResizeHandles(<div key={id} className={`${classes} image-object image-frame-hidden frameless-media-object`} style={style} {...handlers}><CanvasImageContent item={item} token={token} /></div>);
  if (item.kind === 'link') return withResizeHandles(<div key={id} className={`${classes} media-link-object${item.mediaType === 'link' ? ' external-link-object' : ' video-link-object frameless-media-object'}`} style={style} data-item-id={id} {...handlers}>
    {['video','gif'].includes(item.mediaType)?<UploadedMedia item={item} token={token} selected={selected} interactive={activeTool==='select'} writable={mediaWritable??(!readOnly&&!item.locked)} onChange={contentActions.change}/>:<SharedMediaContent playbackKey={id} token={token} item={item} interactive={selected && (editing || (item.mediaType === 'youtube' && activeTool === 'select'))} writable={mediaWritable??(!readOnly&&!item.locked)} onChange={contentActions.change} />}
  </div>);
  if (isTextContent(item)) {
    const mode = contentMode(item);
    const hasExplicitTypoColor = Boolean(parsedStyle.typography?.explicit && parsedStyle.typography?.textColor);
    const textColor = !hasExplicitTypoColor && item.kind === 'text' && mode !== 'code' && /^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : undefined;
    return withResizeHandles(<div key={id} className={`${classes} unified-content-object ${mode === 'code' ? 'code-object' : 'text-object'}${mode === 'markdown' ? ' markdown-text-object' : ''}`} style={{ ...style, ...(textColor ? { color: textColor, '--text-color': textColor } : {}) }} {...handlers}>
      <UnifiedTextContent onStartEditing={readOnly?undefined:contentActions.start} selected={isHtmlContent(item)&&selected} {...{ id, item, editing, dirty, remoteEditorLabel, onUndo, onTextChange, onTextColorChange, onFormulaChange, onMetadataChange, onSave, onStopEditing, runtimeStore, canExecute }} />
    </div>);
  }
  if (item.kind === 'note') return withResizeHandles(<div key={id} className={`${classes} sticky-note-object`} style={{ ...style, '--sticky-note-color': item.color || stickyNoteColors[0], '--sticky-note-rotation': `${Number(item.rotation) || -1}deg` }} data-item-id={id} {...handlers} onBlur={editingBoundary.onBlur} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); onSave(id); } }}>
    <div className="sticky-note-head"><span title={ui("끌어서 포스트잇 이동")}><Icon name="sticky" size={13} />{" " + ui("포스트잇") + ""}</span><input id={`${fieldId}-note-color`} name="sticky-note-color" type="color" aria-label={ui("포스트잇 색상")} title={ui("포스트잇 색상 변경")} value={item.color || stickyNoteColors[0]} disabled={item.locked === true || readOnly} onPointerDown={(event) => event.stopPropagation()} onChange={(event) => onMetadataChange(id, 'color', event.target.value)} /></div>
    <EditingSurface editing={editing} renderPreview={() => <div className="sticky-note-content" title={ui("두 번 클릭해 Markdown 편집")}>{item.text ? <MarkdownText source={item.text} /> : <p className="sticky-note-empty">{ui("두 번 클릭해 메모를 작성하세요.")}</p>}</div>}>
      <textarea id={`${fieldId}-note-text`} name="sticky-note-text" className="sticky-note-input" ref={collaborativeEditorRef} autoFocus aria-label={ui("포스트잇 Markdown 편집")} value={item.text || ''} placeholder={ui("# 메모 제목\n- 할 일\n**중요한 내용**")} onPointerDown={(event) => event.stopPropagation()} onSelect={rememberCollaborativeSelection} onKeyUp={rememberCollaborativeSelection} onClick={rememberCollaborativeSelection} onChange={handleCollaborativeInput} />
    </EditingSurface>
  </div>);
  if (item.kind === 'table') return withResizeHandles(<div key={id} className={`${classes} canvas-table-object`} style={style} data-item-id={id} {...handlers}><EditableTable item={item} editingActive={editing} enabled={activeTool === 'select' && selected && !item.locked && !readOnly} onStartEditing={contentActions.start} onStopEditing={contentActions.stop} onChange={contentActions.table} /></div>);
  if (item.kind === 'project') return withResizeHandles(<div className={`${classes} canvas-project-frame`} style={style} {...handlers}><ProjectObject id={id} item={item} readOnly={readOnly||item.locked||activeTool!=='select'}/></div>);
  if (item.kind === 'value') return withResizeHandles(<div className={`${classes} canvas-value-frame`} style={style} {...handlers}><ValueObject id={id} item={item} readOnly={(readOnly&&!presentation)||item.locked||activeTool!=='select'} onChange={onQuestionChange}/></div>);
  if (item.kind === 'question') return withResizeHandles(<div className={`${classes} canvas-question-object`} style={style} {...handlers}><QuestionCard id={id} item={item} readOnly={readOnly||item.locked||activeTool!=='select'} onChange={onQuestionChange} /></div>);
  if (item.kind === 'chart') return withResizeHandles(<div key={id} className={`${classes} canvas-chart-object`} style={style} data-item-id={id} {...handlers}><ChartView item={item} /></div>);
  if (item.kind === 'shape') {
    // Its vector paints it; here it only takes the pointer and shows handles.
    const drawnByGpu = advancedStyled && !presentation && !presentationHidden && !showHiddenPreview && !reveal.hiddenFlag && !hasRenderedAnimation(item) && canRasterStyle(item);
    const arrowGeometry = item.shapeType === 'arrow' ? shapeArrowGeometry(width * viewSize.width, height * viewSize.height, item.bend, item.startHead, item.endHead, item) : null;
    const bendHandle = arrowGeometry && selected && !item.locked && !readOnly && allowSingleSelectionControls && movable && !editing
      ? arrowGeometry.controlHandles.map((point, index) => <button key={index} type="button" className="shape-arrow-bend-handle" style={{ left: `${point.x / arrowGeometry.width * 100}%`, top: `${point.y / arrowGeometry.height * 100}%` }} title={ui("드래그해 곡선 조절")} aria-label={ui("화살표 곡선 조절점 {v0}", {
  v0: index + 1
})} onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); onArrowBendStart(event, id, item, index); }} />)
      : null;
    return withResizeHandles(<div key={id} className={`${classes} shape-object shape-vector-hit${advancedStyled ? ' canvas-object-vector-dom' : ''} shape-${item.shapeType || 'rectangle'}`} style={style} {...handlers}>{advancedStyled && !drawnByGpu && <AdvancedShapeSurface id={id} item={item} widthPx={width * viewSize.width} heightPx={height * viewSize.height} />}{(!advancedStyled && (hasAnimation(item) || showHiddenPreview))&&<AnimatedVector id={id} item={item} world={viewSize} origin={{x:(Number(item.x)||0)*viewSize.width,y:(Number(item.y)||0)*viewSize.height}}/>}{bendHandle}</div>);
  }
  return null;
}

export default memo(CanvasObjectView, canvasObjectPropsEqual);
