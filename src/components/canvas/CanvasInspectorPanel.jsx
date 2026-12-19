import '../../canvas/runtimeEn.js';
import PortfolioControls from '../../canvas/portfolio/PortfolioControls.jsx';
import ObjectLockControls from '../../canvas/locks/ObjectLockControls.jsx';
import ObjectGroupControls from '../../canvas/permissions/ObjectGroupControls.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import LogicPortControls from './LogicPortControls.jsx';
import ShapeGeometryControls from '../../canvas/ShapeGeometryControls.jsx';
import ObjectCornerControls from '../../canvas/ObjectCornerControls.jsx';
import { selectionCornerState } from '../../canvas/objectCorners.js';
import ObjectNumericControls from '../../canvas/ObjectNumericControls.jsx';
import { SizeInput } from '../../canvas/ObjectSizeControls.jsx';
import ObjectShadowControls from '../../canvas/ObjectShadowControls.jsx';
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import ObjectDepthControls from '../../canvas/ObjectDepthControls.jsx';
import CanvasBackgroundControls from '../../canvas/background/CanvasBackgroundControls.jsx';
import ObjectRecoveryControls from '../../canvas/diagnostics/ObjectRecoveryControls.jsx';
import PerformanceMonitorSection from '../../canvas/diagnostics/PerformanceMonitorSection.jsx';
import VmMonitorSection from '../../canvas/diagnostics/VmMonitor.jsx';
import ObjectClipboardControls from '../../canvas/clipboard/ObjectClipboardControls.jsx';
import UserGroupControls from '../../canvas/userGroups/UserGroupControls.jsx';
import GraphInspectorControls from '../../canvas/graph/GraphInspectorControls.jsx';
import CadInspectorControls from '../../canvas/cad/CadInspectorControls.jsx';
import AgentRulesInspectorControls from '../../canvas/agentRules/AgentRulesInspectorControls.jsx';
import CodeVizInspectorControls from '../../canvas/codeViz/CodeVizInspectorControls.jsx';
import UserGroupToolSettings from '../../canvas/userGroups/UserGroupToolSettings.jsx';
import VectorStyleSelector from './styling/VectorStyleSelector.jsx';
import ShapeBorderControls from '../../canvas/ShapeBorderControls.jsx';
import ShapeFillControls from '../../canvas/ShapeFillControls.jsx';
import ConnectorPointControls from './ConnectorPointControls.jsx';
import './inspector-actions.css';
import ContentRenderControls from '../../canvas/content/ContentRenderControls.jsx';
import { isTextContent, contentMode, contentSource } from '../../canvas/content/contentPresentation.js';
import { isAgentRulesObject } from '../../canvas/agentRules/agentRulesModel.js';
import { hasCustomShapeRole } from '../../canvas/shapeRole.js';
import { isCodeVizObject, normalizeVizLanguage } from '../../canvas/codeViz/codeVizModel.js';
import ConnectorLabelControls from './ConnectorLabelControls.jsx';
import ConnectorEndpointInfo from './ConnectorEndpointInfo.jsx';
import PenStyleControls from '../../canvas/PenStyleControls.jsx';
import { hasIndependentContentSize, supportsObjectFontSize } from '../../canvas/objectSize.js';
import ObjectSizeControls from '../../canvas/ObjectSizeControls.jsx';
import ShapePicker from '../../canvas/ShapePicker.jsx';
import EraserSizeControl from '../../canvas/EraserSizeControl.jsx';
import EraserModeControl from '../../canvas/EraserModeControl.jsx';
import ChartControls from '../../canvas/charts/ChartControls.jsx';
import LinkUrlControls from '../../canvas/media/LinkUrlControls.jsx';
import { canEditLinkUrl, retargetLink } from '../../canvas/media/linkUrl.js';
import { isVolumeShape } from '../../canvas/volumeGeometry.js';
import CanvasColorPicker from '../../canvas/CanvasColorPicker.jsx';
import AdvancedStylingInspector from './styling/AdvancedStylingInspector.jsx';
import { HiddenObjectsManager, ObjectVisibilityControls } from './ObjectVisibilityControls.jsx';
import Icon from '../Icon.jsx';
import ArrowHeadControls from '../ArrowHeadControls.jsx';
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from '../tableModel.js';
import { LASER_COLOR, MAX_STROKE_WIDTH, MAX_ZOOM_SENSITIVITY, MIN_STROKE_WIDTH, MIN_ZOOM_SENSITIVITY, stickyNoteColors } from '../../canvas/canvasConstants.js';

const PERSONAL_TIMER_OPEN_KEY = 'agora_canvas_personal_timer_open';
const KIND_EDIT_LABELS = {
  image: '이미지 편집', shape: '도형 편집', text: '텍스트 편집', note: '포스트잇 편집',
  code: '코드 편집', math: '수식 편집', table: '테이블 편집', chart: '그래프 편집',
  frame: '프레임 편집', connector: '연결 편집', question: '문제 편집', project: '프로젝트 편집',
  value: '값 편집', pdf: 'PDF 편집', link: '링크 편집', 'user-group': '그룹 편집', stroke: '드로잉 편집',
};

const InspectorBody = memo(function CanvasInspectorPanel({
  activeTool,
  canvasId,
  updateContentSetting,
  updateChartItem,
  onOpenAgentRulesInIde,
  onOpenCodeVizInIde,
  changeSelectionGroup,
  changeStrokeWidth,
  eraserWidth,
  changeEraserWidth,
  eraserMode,
  changeEraserMode,
  changeTableCount,
  changeTableSize,
  changeTheme,
  changeZoomSensitivity,
  color,
  connectorColor,
  connectorEndHead,
  connectorStartHead, connectorHeadSize,
  connectorToEdit,
  connectorWidth,
  items,
  spatialIndex,
  onNavigateObject,
  onOpenComments,
  noteColor,
  primarySelectedItemId,
  selectItems,
  selectedArrow,
  selectedConnector,
  selectedItem,
  objectHighlighted,
  onObjectHighlight,
  objectClipboard, clipboardBlocked, canWriteItem = () => true, canExecuteItem = () => true, canWriteCanvas = true, deleteItem,
  laserColor, setLaserColor, onSaveAnchor,
  user, token, updateUserGroup, canvasParticipants = [], onInsertUserGroup, userGroupTemplate, onUserGroupTemplateChange,
  selectedObjectIds,
  selectedTable,
  selectionIsSingleGroup,
  setColor,
  favoriteColors,
  saveFavoriteColor,
  setConnectorColor,
  setConnectorWidth,
  setNoteColor,
  setShapeType,
  setShowSettings,
  showMonitoring = false,
  onCloseMonitoring,
  vmMetricsRequest,
  canMonitorVm = false,
  backgroundColor,
  setBackgroundColor,
  settings,
  capabilities,
  updateItemGroups,
  shapeArrowEndHead,
  shapeArrowStartHead, shapeArrowHeadSize,
  shapeType,
  shapeFillColor, setShapeFillColor, updateShapeFill,
  shapeFillOpacity, setShapeFillOpacity, shapeSketchFillOpacity, setShapeSketchFillOpacity, shapeVertexCount, shapeCornerStyle, updateNewShapeGeometry,
  shapeVisualStyle, setShapeVisualStyle, shapeStrokeEnabled, setShapeStrokeEnabled, shapeBorderWidth, setShapeBorderWidth, updateShapeAppearance,
  connectorVisualStyle, setConnectorVisualStyle,
  portfolioActions, portfolioViewing, portfolioFrames, frameControls,
  personalTimer, showGrid, gridSpacing=1, changeGridSpacing, snapToGrid=false, toggleSnapToGrid, alignmentGuides=false, toggleAlignmentGuides, showXAxis, showYAxis, toggleXAxis, toggleYAxis,
  strokeWidth,
  penBrush, penOpacity, changePenBrush, changePenOpacity,
  tableConfig,
  theme,
  toggleGrid,
  updateArrowHead,
  updateConnectorAppearance,
  updateItemRotation, updateItemDepth, updateItemLocked, updateItemHidden, previewHiddenObjects = false, onTogglePreviewHidden, onToggleRevealAfterAnimation, onRevealAfterAnimation, onUnhideAll, onRevealAllAfterAnimation, onSelectHiddenObject, updateItemShadow, updateImageFrame, updateObjectCornerStyle, updateObjectColor,
  updateObjectDimensions,
  updateObjectFontSize,
  hasCopiedStyle,
  onCopyStyle,
  onPasteStyle,
  onPatchStyle,
  onPatchAllItems,
  onApplyAutoLayout,
  updateNewConnectorHead,
  updateNewShapeArrowHead,
  updateShapeArrowBend,
  zoomSensitivity
}) {
  useUiLocale();
  const fieldId = useId();
  const [showEnvInSelection, setShowEnvInSelection] = useState(false);
  const [timerOpen, setTimerOpen] = useState(() => {
    try { return localStorage.getItem(PERSONAL_TIMER_OPEN_KEY) === 'true'; }
    catch { return false; }
  });
  const handleTimerToggle = event => {
    const open = event.currentTarget.open;
    setTimerOpen(open);
    try { localStorage.setItem(PERSONAL_TIMER_OPEN_KEY, String(open)); }
    catch { /* Keep the in-memory preference when storage is unavailable. */ }
  };
  const hasSelection = activeTool === 'select' && selectedObjectIds.length > 0;
  useEffect(() => { if (!hasSelection) setShowEnvInSelection(false); }, [hasSelection]);
  const selectedShapes = useMemo(() => (hasSelection ? selectedObjectIds.map(id => [id, items[id]]).filter(([, item]) => item?.kind === 'shape' && !hasCustomShapeRole(item)) : []), [hasSelection, selectedObjectIds, items]);
  const selectedShapeIds = useMemo(() => selectedShapes.map(([id]) => id), [selectedShapes]);
  const editableShape = selectedShapeIds.length > 0 ? selectedShapes[0][1] : null;
  const nonArrowShapeIds = useMemo(() => selectedShapes.filter(([, item]) => item.shapeType !== 'arrow').map(([id]) => id), [selectedShapes]);
  const primaryNonArrowShape = useMemo(() => selectedShapes.find(([, item]) => item.shapeType !== 'arrow')?.[1] || null, [selectedShapes]);
  const cornerState = useMemo(() => (hasSelection ? selectionCornerState(selectedObjectIds, items) : { targetIds: [], value: null }), [hasSelection, selectedObjectIds, items]);
  const showBatchCornerControls = cornerState.targetIds.length > 0 && !(selectedObjectIds.length === 1 && selectedShapes.length === 1);
  const selectedTextIds = useMemo(() => (hasSelection ? selectedObjectIds.filter(id => { const item = items[id]; return item?.kind === 'text' && ['plain', 'markdown'].includes(contentMode(item)); }) : []), [hasSelection, selectedObjectIds, items]);
  const primarySelectedText = selectedTextIds.length > 0 ? items[selectedTextIds[0]] : null;
  const selectedNoteIds = useMemo(() => (hasSelection ? selectedObjectIds.filter(id => items[id]?.kind === 'note') : []), [hasSelection, selectedObjectIds, items]);
  const primarySelectedNote = selectedNoteIds.length > 0 ? items[selectedNoteIds[0]] : null;
  const selectionSummary=useMemo(()=>{let grouped=false,savedText=false,groupable=0;for(const id of selectedObjectIds){const item=items[id];grouped ||= Boolean(item?.groupId);savedText ||= ['text','code'].includes(item?.kind);if(!['stroke','connector'].includes(item?.kind))groupable++;}return {grouped,savedText,groupable};},[selectedObjectIds,items]);
  const shadowItems = useMemo(() => {
    let patched = null;
    for (const id of selectedObjectIds) {
      const it = items[id];
      if (it?.kind === 'user-group' && it.shadowEnabled === undefined) {
        if (!patched) patched = { ...items };
        patched[id] = { ...it, shadowEnabled: false };
      }
    }
    return patched || items;
  }, [items, selectedObjectIds]);
  const hasLockedSelection = hasSelection && selectedObjectIds.some(id => items[id]?.locked === true || !canWriteItem(items[id]));
  const [selectionDetailStage, setSelectionDetailStage] = useState(hasSelection ? 3 : 0);
  useEffect(() => {
    if (!hasSelection) {
      setSelectionDetailStage(0);
      return undefined;
    }
    let rafId = 0;
    let stage = 0;
    const step = () => {
      stage += 1;
      setSelectionDetailStage(stage);
      if (stage < 3) {
        rafId = requestAnimationFrame(step);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [hasSelection]);
  const PropertyFieldsTag = hasLockedSelection ? 'fieldset' : 'div';
  const propertyFieldsProps = hasLockedSelection
    ? { className: 'object-property-fields', disabled: true }
    : { className: 'object-property-fields' };
  const headingTitle = activeTool !== 'select'
    ? ui('{tool} 설정', {tool:ui(({ anchor:'앵커',frame:'프레임',project:'프로젝트 관리',notebook:'주피터 노트북',terminal:'터미널','continuous-value':'연속 값','discrete-value':'이산 값','user-group': '사용자 그룹', pen: '드로잉', laser: '레이저 포인터', eraser: '지우개', connect: '연결', shape: '도형', chart: '그래프', question: '문제', text: '텍스트', note: '포스트잇', math: '수식', table: '테이블', code: '코드', link: '동영상·링크', 'agent-rules': '에이전트 규칙', 'code-viz': '코드 시각화', ide: 'IDE' })[activeTool] || ui("도구"))})
    : !hasSelection
    ? ui('환경 설정')
    : selectedObjectIds.length === 1
    ? ui(isAgentRulesObject(selectedItem) ? '에이전트 규칙 편집' : isCodeVizObject(selectedItem) ? '코드 시각화 편집' : (KIND_EDIT_LABELS[selectedItem?.kind] || '객체 편집'))
    : ui('객체 {count}개 편집', { count: selectedObjectIds.length });
  const envSections = <>
    <details className="inspector-section inspector-timer-section" open={timerOpen} onToggle={handleTimerToggle}>
      <summary className="inspector-timer-summary"><span className="inspector-label">{ui('개인 타이머')}</span></summary>
      {personalTimer}
    </details>
    <ObjectRecoveryControls items={items} spatialIndex={spatialIndex} onDelete={deleteItem} />
    <section className="inspector-section"><div className="inspector-label">{ui("화면 모드")}</div><div className="theme-switch" role="group" aria-label={ui("테마 선택")}><button className={theme === 'light' ? 'active' : ''} aria-pressed={theme === 'light'} onClick={() => changeTheme('light')}><Icon name="sun" size={16} />{ui("라이트")}</button><button className={theme === 'dark' ? 'active' : ''} aria-pressed={theme === 'dark'} onClick={() => changeTheme('dark')}><Icon name="moon" size={16} />{ui("다크")}</button></div></section>
    <section className="inspector-section coordinate-guide-controls">{[['x','가로 격자 간격'],['y','세로 격자 간격']].map(([axis,label])=><label key={axis} className="inspector-switch-row"><span><strong>{ui(label)}</strong></span><input id={`${fieldId}-grid-spacing-${axis}`} name={`grid-spacing-${axis}`} className="inspector-grid-spacing" aria-label={ui(label)} type="number" min="1" max="10000" step="1" value={typeof gridSpacing==='object'?gridSpacing[axis]:gridSpacing} onChange={event=>{if(event.target.value&&event.target.validity.valid)changeGridSpacing?.(Number(event.target.value),axis);}}/></label>)}<div className="inspector-switch-row"><span><strong>{ui("격자에 맞춰 배치")}</strong></span><button className={`toggle-switch${snapToGrid?' on':''}`} role="switch" aria-label={ui("격자에 맞춰 배치")} aria-checked={snapToGrid} onClick={toggleSnapToGrid}><i/></button></div><div className="inspector-switch-row"><span><strong>{ui("배치 어시스턴트")}</strong><small>{ui(snapToGrid ? "격자에 맞춰 배치 중에는 꺼집니다." : "드래그할 때 정렬선과 간격을 표시합니다. Alt를 누르면 잠시 끕니다.")}</small></span><button className={`toggle-switch${alignmentGuides?' on':''}`} role="switch" aria-label={ui("배치 어시스턴트")} aria-checked={alignmentGuides} onClick={toggleAlignmentGuides}><i/></button></div><div className="inspector-switch-row"><span><strong>{ui("좌표 격자")}</strong></span><button className={`toggle-switch${showGrid ? ' on' : ''}`} role="switch" aria-label={ui("좌표 격자")} aria-checked={showGrid} onClick={toggleGrid}><i /></button></div><div className="inspector-switch-row"><span><strong>{ui("X축 표시")}</strong></span><button className={`toggle-switch${showXAxis ? ' on' : ''}`} role="switch" aria-label={ui("X축 표시")} aria-checked={showXAxis} onClick={toggleXAxis}><i /></button></div><div className="inspector-switch-row"><span><strong>{ui("Y축 표시")}</strong></span><button className={`toggle-switch${showYAxis ? ' on' : ''}`} role="switch" aria-label={ui("Y축 표시")} aria-checked={showYAxis} onClick={toggleYAxis}><i /></button></div></section>
    <section className="inspector-section zoom-sensitivity-section"><div className="zoom-sensitivity-heading"><strong>{ui("줌 감도")}</strong><span>{Math.round(zoomSensitivity * 100)}%</span></div><input id={`${fieldId}-zoom-sensitivity`} name="zoom-sensitivity" type="range" min={MIN_ZOOM_SENSITIVITY} max={MAX_ZOOM_SENSITIVITY} step="0.1" value={zoomSensitivity} onChange={changeZoomSensitivity} aria-label={ui("줌 감도")} /><small>{ui("휠과 확대·축소 버튼 반응 속도")}</small></section>
    <CanvasBackgroundControls {...{ backgroundColor, setBackgroundColor, favoriteColors, saveFavoriteColor, theme }} />
  </>;
  return (
      <aside className={`canvas-sidepanel canvas-inspector${activeTool === 'select' ? (hasSelection ? ' server-settings-mode object-editing-mode' : ' server-settings-mode') : ' tool-settings-mode'}`}>
        <div className="inspector-heading">
          <div><h2>{headingTitle}</h2></div>
          {activeTool === 'select' && <div className="inspector-heading-actions">
            {hasSelection && <button type="button" className={`inspector-env-toggle${showEnvInSelection ? ' active' : ''}`} aria-pressed={showEnvInSelection} onClick={() => setShowEnvInSelection(current => !current)} title={ui(showEnvInSelection ? '캔버스 환경 설정 접기' : '캔버스 환경 설정 보기')}>{ui('환경 설정')}</button>}
            <button className="icon-button" onClick={() => setShowSettings(true)} aria-label={ui("캔버스 세부 설정")}><Icon name="settings" size={18} /></button>
          </div>}
        </div>
        {showMonitoring && <PerformanceMonitorSection items={items} onClose={onCloseMonitoring} />}
        {showMonitoring && vmMetricsRequest && <VmMonitorSection request={vmMetricsRequest} canExecute={canMonitorVm} />}
        {hasSelection && <div className="inspector-object-editor">
          {(selectedObjectIds.length > 1 || selectionSummary.grouped) && <section className="inspector-section selection-actions-section"><div className="selection-actions-heading"><strong>{selectedObjectIds.length}{ui("개 오브젝트 선택됨")}</strong><button type="button" onClick={() => selectItems([])}>{ui("선택 해제")}</button></div><small className="inspector-hint">{ui("빈 공간을 드래그해 여러 개를 선택하고, Shift를 누른 채 개별 선택을 더할 수 있어요.")}</small>{selectionSummary.savedText && <small className="inspector-hint">{ui("텍스트와 코드는 Ctrl + S로 저장하며, 포스트잇은 변경 후 자동 저장합니다.")}</small>}<div className="selection-actions-buttons"><button type="button" className="button button-dark" disabled={!selectionIsSingleGroup && selectionSummary.groupable < 2} onClick={() => changeSelectionGroup(!selectionIsSingleGroup)}>{selectionIsSingleGroup ? ui("그룹 해제") : ui("그룹화")}</button></div></section>}
          {selectionDetailStage >= 1 && <>
          <button type="button" className="inspector-secondary-action" onClick={() => onSaveAnchor(selectedObjectIds)}><Icon name="anchor" size={14} /><span>{ui('위치 저장')}</span></button>
          <ObjectLockControls ids={selectedObjectIds} items={items} disabled={selectedObjectIds.some(id => !canWriteItem(items[id]))} onChange={updateItemLocked} />
          <ObjectGroupControls ids={selectedObjectIds} items={items} settings={settings} capabilities={capabilities} disabled={hasLockedSelection} onChange={updateItemGroups} />
          <ObjectVisibilityControls
            ids={selectedObjectIds}
            items={items}
            disabled={hasLockedSelection}
            previewHidden={previewHiddenObjects}
            onTogglePreviewHidden={onTogglePreviewHidden}
            onToggleHidden={updateItemHidden}
            onToggleRevealAfterAnimation={onToggleRevealAfterAnimation}
            onRevealAfterAnimation={onRevealAfterAnimation}
          />
          {selectedObjectIds.length === 1 && selectedItem && <button type="button" className="inspector-secondary-action" disabled={!canWriteItem(selectedItem)} onClick={() => onOpenComments(primarySelectedItemId)}><Icon name="chat" size={14} /><span>{ui('객체 댓글')}</span></button>}
          {selectedItem?.runtimeRole === 'ide' && <section className="inspector-section"><strong className="inspector-label">{ui('VM IDE 객체')}</strong><p className="inspector-hint">{ui('캔버스 VM의 /workspace 디렉터리를 탐색하고 파일을 스테이징 영역에 올려 Yjs로 실시간 공동 편집할 수 있습니다.')}</p><p className="inspector-hint">{ui('비활성 상태에서는 WebGPU로 렌더링되며, 미사용 파일은 유휴 시간이 지나면 자동 저장 후 스테이징에서 내려갑니다.')}</p></section>}
          {(['network-switch', 'network-router', 'network-lb', 'network-acl'].includes(selectedItem?.runtimeRole)) && <section className="inspector-section"><strong className="inspector-label">{ui('가상 네트워크')}</strong><p className="inspector-hint">{ui('연결 도구로 컨테이너·라우터·로드 밸런서를 스위치에 이으세요. ACL은 스위치와 객체 사이에 두고 양쪽과 각각 연결합니다. 로드 밸런서와 컨테이너를 이으면 그 컨테이너가 백엔드가 됩니다.')}</p><p className="inspector-hint">{ui('스위치에 연결된 컨테이너는 다음 시작부터 자기 네트워크 네임스페이스에서 실행되고, 같은 네트워크의 다른 객체 이름으로 서로를 찾을 수 있습니다.')}</p></section>}
          {(selectedItem?.runtimeRole === "storage-bin" || activeTool === "storage-bin") && <section className="inspector-section"><strong className="inspector-label">{ui("보관함")}</strong><p className="inspector-hint">{ui("보관함에서 벨트 A → 벨트 B 순서로 연결하세요. 컨테이너에 연결하면 도착한 객체가 컨테이너와 함께 움직입니다.")}</p></section>}
          {(['assembler', 'conveyor', 'placer'].includes(selectedItem?.runtimeRole)) && <section className="inspector-section"><strong className="inspector-label">{ui('생성·배치 자동화')}</strong><p className="inspector-hint">{ui('조립 객체 → 컨베이어 벨트 → 배치 객체 순서로 연결 도구로 이으세요. 조립 객체에 주문을 넣으면 MCP 에이전트가 코드 객체를 만들고, 승인하면 벨트를 따라 배치 객체의 다음 칸으로 옮겨집니다.')}</p><p className="inspector-hint">{ui('벨트는 긴 쪽을 따라 움직입니다. 세로로 두거나 회전해도 경로에 맞춰 방향을 정합니다.')}</p></section>}
          {(['kube-deployment', 'kube-service', 'kube-pod'].includes(selectedItem?.runtimeRole)) && <section className="inspector-section"><strong className="inspector-label">{ui('Kubernetes 배포')}</strong><p className="inspector-hint">{ui('연결 도구로 이미지 객체를 Deployment나 Pod에, Service를 Deployment나 Pod에 이으세요. 배포를 누르면 실제 클러스터에서 실행되고 Pod 상태가 객체에 표시됩니다.')}</p><p className="inspector-hint">{ui('같은 캔버스의 Pod끼리는 서비스 이름으로 접속합니다. 다른 캔버스와 인터넷에는 연결되지 않습니다.')}</p></section>}
          {(['container', 'container-image'].includes(selectedItem?.runtimeRole)) && <section className="inspector-section"><strong className="inspector-label">{ui('컨테이너 환경')}</strong><p className="inspector-hint">{ui('연결 도구로 이미지 객체와 컨테이너 객체를 이으세요. 빈 컨테이너는 시작할 때 연결된 이미지로 환경을 구축합니다.')}</p><p className="inspector-hint">{ui('컨테이너는 이 캔버스의 VM 안에서만 실행되며 VM 리소스와 디스크를 함께 씁니다. 실행 중인 컨테이너가 있으면 VM은 꺼지지 않으며, 유지 시간은 실행 환경 설정에서 바꿀 수 있습니다.')}</p></section>}
          {(['executor', 'output'].includes(selectedItem?.runtimeRole) || (isTextContent(selectedItem) && contentMode(selectedItem) === 'code')) && <section className="inspector-section"><strong className="inspector-label">{ui('블루프린트 실행')}</strong><p className="inspector-hint">{ui('실행 객체 → 코드 객체 → 결과 객체 순서로 연결하세요. 실행 객체의 코드 실행 버튼을 눌러 실행합니다.')}</p><p className="inspector-hint">{ui('연결 화살표의 방향을 따릅니다. 결과 객체끼리 연결하면 같은 출력을 여러 곳에서 볼 수 있습니다.')}</p></section>}
          <ObjectClipboardControls actions={objectClipboard} selectedCount={selectedObjectIds.length} blocked={clipboardBlocked} />
          </>}
          {selectionDetailStage >= 2 && <PropertyFieldsTag {...propertyFieldsProps}>
            {selectedObjectIds.length === 1 && canEditLinkUrl(selectedItem) && <LinkUrlControls key={primarySelectedItemId} item={selectedItem} disabled={selectedItem.locked === true || !canWriteItem(selectedItem)} onSubmit={url => updateChartItem(primarySelectedItemId, previous => retargetLink(previous, url))} />}
            {selectedItem?.kind === 'chart' && <ChartControls key={primarySelectedItemId} item={selectedItem} onChange={patch => updateChartItem(primarySelectedItemId, patch)} />}
            {selectedItem?.runtimeRole === 'graph' && <GraphInspectorControls key={primarySelectedItemId} item={selectedItem} onChange={patch => updateChartItem(primarySelectedItemId, patch)} />}
            {selectedItem?.runtimeRole === 'cad-3d' && <CadInspectorControls key={primarySelectedItemId} item={selectedItem} onChange={patch => updateChartItem(primarySelectedItemId, patch)} />}
            {isAgentRulesObject(selectedItem) && <AgentRulesInspectorControls key={primarySelectedItemId} id={primarySelectedItemId} item={selectedItem} onChange={patch => updateChartItem(primarySelectedItemId, patch)} onOpenInIde={onOpenAgentRulesInIde} />}
            {isCodeVizObject(selectedItem) && <CodeVizInspectorControls key={primarySelectedItemId} item={selectedItem} onChange={patch => updateChartItem(primarySelectedItemId, patch)} onOpenInIde={onOpenCodeVizInIde} />}
            {onOpenCodeVizInIde && selectedObjectIds.length === 1 && isTextContent(selectedItem) && contentMode(selectedItem) === 'code' && ['python', 'py', 'cpp', 'c++', 'rust', 'rs', 'java', 'lean4', 'lean'].includes(String(selectedItem.language || '').toLowerCase()) && (
              <section className="inspector-section">
                <strong className="inspector-label">{ui('한 줄 실행 · 시각화')}</strong>
                <button
                  type="button"
                  className="inspector-secondary-action"
                  onClick={() => onOpenCodeVizInIde({
                    language: normalizeVizLanguage(selectedItem.language),
                    code: contentSource(selectedItem),
                    step: 0,
                  })}
                >
                  <Icon name="dockRight" size={14} />
                  <span>{ui('IDE 우측 시각화 패널에서 열기')}</span>
                </button>
              </section>
            )}
            {portfolioActions && <PortfolioControls frameControls={frameControls} canExecuteItem={canExecuteItem} items={items} selectedIds={selectedObjectIds} canWriteItem={canWriteItem} frames={portfolioFrames} actions={portfolioActions} viewing={portfolioViewing} activeTool={activeTool} />}
            {showBatchCornerControls && <ObjectCornerControls item={selectedItem || items[cornerState.targetIds[0]]} value={cornerState.value} count={cornerState.targetIds.length} onChange={value => updateObjectCornerStyle(cornerState.targetIds, value)} />}
            {selectedItem?.kind === 'user-group' && <UserGroupControls key={primarySelectedItemId} item={selectedItem} token={token} user={user} canvasParticipants={canvasParticipants} settings={settings} onChange={patch => updateUserGroup(primarySelectedItemId, patch)} />}
            {editableShape && <>
              <section className="inspector-section"><strong className="inspector-label">{ui("선택한 도형 스타일")}</strong><VectorStyleSelector value={editableShape.visualStyle} onChange={value => updateShapeAppearance(selectedShapeIds, 'visualStyle', value)} /></section>
              <ShapeBorderControls width={editableShape.strokeWidth} onWidthChange={value => updateShapeAppearance(selectedShapeIds, 'strokeWidth', value)} enabled={editableShape.strokeEnabled !== false} color={editableShape.color} onEnabledChange={value => updateShapeAppearance(selectedShapeIds, 'strokeEnabled', value)} onColorChange={value => updateShapeAppearance(selectedShapeIds, 'color', value)} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} />
            </>}
            {primaryNonArrowShape && <ShapeFillControls inkOpacity={primaryNonArrowShape.sketchFillOpacity} onInkOpacityChange={value => updateShapeAppearance(nonArrowShapeIds, 'sketchFillOpacity', value)} opacity={primaryNonArrowShape.fillOpacity} visualStyle={primaryNonArrowShape.visualStyle} onOpacityChange={value => updateShapeAppearance(nonArrowShapeIds, 'fillOpacity', value)} value={primaryNonArrowShape.fill} onChange={value => updateShapeFill(nonArrowShapeIds, value)} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} />}
            {selectedShapes.length === 1 && <ShapeGeometryControls item={selectedShapes[0][1]} onChange={(field, value) => updateShapeAppearance([selectedShapes[0][0]], field, value)} />}
            {selectedShapes.length === 1 && isVolumeShape(editableShape.shapeType) && <section className="inspector-section"><strong className="inspector-label">{ui('입체 표현')}</strong><div className="theme-switch" role="group" aria-label={ui('입체 표현')}><button type="button" className={editableShape.volumeStyle !== 'wireframe' ? 'active' : ''} aria-pressed={editableShape.volumeStyle !== 'wireframe'} onClick={() => updateShapeAppearance([selectedShapes[0][0]], 'volumeStyle', 'solid')}>{ui('면 표시')}</button><button type="button" className={editableShape.volumeStyle === 'wireframe' ? 'active' : ''} aria-pressed={editableShape.volumeStyle === 'wireframe'} onClick={() => updateShapeAppearance([selectedShapes[0][0]], 'volumeStyle', 'wireframe')}>{ui('윤곽선')}</button></div></section>}
            {selectedConnector && <LogicPortControls item={selectedConnector} items={items} onChange={(field, value) => updateConnectorAppearance(primarySelectedItemId, field, value)} />}
            {selectedConnector && <ConnectorLabelControls item={selectedConnector} onChange={(field, value) => updateConnectorAppearance(primarySelectedItemId, field, value)} />}
            {isTextContent(selectedItem) && <ContentRenderControls item={selectedItem} onChange={(field, value) => updateContentSetting(primarySelectedItemId, field, value)} />}
            {selectedTextIds.length > 0 && <section className="inspector-section">
              <strong className="inspector-label">{ui('텍스트 색상')}</strong>
              <CanvasColorPicker color={primarySelectedText?.color || '#22242a'} onChange={nextColor => updateObjectColor(selectedTextIds, nextColor)} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} label={ui('텍스트 색상')} />
              {primarySelectedText?.color && <button type="button" className="inspector-secondary-action" onClick={() => updateObjectColor(selectedTextIds, '')}><Icon name="reset" size={13} /><span>{ui('기본 색상으로 되돌리기')}</span></button>}
              <small className="inspector-hint">{ui('전체 색상을 바로 바꾸거나 텍스트를 더블 클릭해 글자별 색상을 바꿀 수 있어요.')}</small>
            </section>}
            {selectedNoteIds.length > 0 && <section className="inspector-section">
              <span className="inspector-label">{ui("포스트잇 색상")}</span>
              <div className="sticky-note-colors">{stickyNoteColors.map((swatch) => <button key={swatch} type="button" style={{ '--sticky-swatch': swatch }} className={primarySelectedNote?.color === swatch ? 'selected' : ''} onClick={() => updateObjectColor(selectedNoteIds, swatch)} aria-label={ui("포스트잇 색상 {v0}", { v0: swatch })} aria-pressed={primarySelectedNote?.color === swatch} />)}</div>
              <CanvasColorPicker color={primarySelectedNote?.color || stickyNoteColors[0]} onChange={nextColor => updateObjectColor(selectedNoteIds, nextColor)} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} label={ui("포스트잇 색상")} />
            </section>}
            {selectedConnector && <ConnectorEndpointInfo connector={selectedConnector} items={items} onNavigate={onNavigateObject} />}
            <ObjectDepthControls ids={selectedObjectIds} items={items} onChange={updateItemDepth} />
            <ObjectShadowControls ids={selectedObjectIds} items={shadowItems} onChange={updateItemShadow} />
            {selectedObjectIds.length === 1 && selectedItem && <ObjectNumericControls item={selectedItem} onChange={(field, value) => updateObjectDimensions(primarySelectedItemId, field, value)} onRotationChange={value => updateItemRotation(primarySelectedItemId, value)} />}
            {selectedObjectIds.length === 1 && supportsObjectFontSize(selectedItem) && <ObjectSizeControls item={selectedItem} fontOnly={!hasIndependentContentSize(selectedItem)} onFontSizeChange={value => updateObjectFontSize(primarySelectedItemId, value)} onDimensionChange={(field, value) => updateObjectDimensions(primarySelectedItemId, field, value)} />}
            {selectedConnector && <section className="inspector-section connector-style-section"><strong className="inspector-label">{ui("선택한 화살표 스타일")}</strong><VectorStyleSelector variant="connector" value={selectedConnector.visualStyle || 'standard'} onChange={value => updateConnectorAppearance(primarySelectedItemId, 'visualStyle', value)} /><CanvasColorPicker color={selectedConnector.color || connectorColor} onChange={value => updateConnectorAppearance(primarySelectedItemId, 'color', value)} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} label={ui("연결 화살표 색상")} /><label className="connector-width-control"><span>{"" + ui("굵기") + " "}<b>{Number(selectedConnector.strokeWidth) || connectorWidth}px</b></span><input id={`${fieldId}-connector-width`} name="connector-stroke-width" type="range" min="0.8" max="4" step="0.2" value={Number(selectedConnector.strokeWidth) || connectorWidth} onChange={(event) => updateConnectorAppearance(primarySelectedItemId, 'strokeWidth', event.target.value)} aria-label={ui("연결 화살표 굵기")} /></label><ArrowHeadControls item={selectedConnector} onChange={(field, value) => updateArrowHead(primarySelectedItemId, field, value)} /><small className="inspector-hint">{ui("가운데 조절점을 드래그해 몸통을 원하는 방향으로 휘어보세요.")}</small></section>}
            {selectedConnector?.waypoints?.length > 0 && <section className="inspector-section"><strong className="inspector-label">{ui("경유점 {v0}개", { v0: selectedConnector.waypoints.length })}</strong><small className="inspector-hint">{ui("연결선이 경유점을 차례로 지나며, 꺾이는 곳은 곡선으로 이어집니다. 조절점을 드래그해 경유점을 옮기세요.")}</small><button type="button" className="inspector-secondary-action" onClick={() => updateConnectorAppearance(primarySelectedItemId, 'waypoints', null)}><Icon name="reset" size={13} /><span>{ui("경유점 지우기")}</span></button></section>}
            {selectedConnector && <section className="inspector-section"><div className="object-size-controls"><SizeInput label={ui("연결 선 굵기")} value={Number(selectedConnector.strokeWidth) || 1.5} min={.8} max={4} step={.1} onCommit={value => updateConnectorAppearance(primarySelectedItemId, 'strokeWidth', value)} />{!selectedConnector.waypoints?.length && <SizeInput label={ui("곡률")} value={Math.round((Number(selectedConnector.bend) || 0) * 100)} min={0} max={150} unit="%" onCommit={value => updateConnectorAppearance(primarySelectedItemId, 'bend', value / 100)} />}</div>{!selectedConnector.waypoints?.length && <><ConnectorPointControls item={selectedConnector} onChange={count => updateConnectorAppearance(primarySelectedItemId, 'bendPointCount', count)} /><label className="connector-width-control"><span>{"" + ui("곡률") + " "}<b>{Math.round((Number(selectedConnector.bend) || 0) * 100)}%</b></span><input id={`${fieldId}-connector-bend`} name="connector-bend" type="range" min="0" max="1.5" step="0.01" value={Number(selectedConnector.bend) || 0} onChange={event => updateConnectorAppearance(primarySelectedItemId, 'bend', event.target.value)} aria-label={ui("선택한 연결 화살표 곡률")} /></label><button type="button" className="inspector-secondary-action" onClick={() => updateConnectorAppearance(primarySelectedItemId, 'bend', 0)}><Icon name="reset" size={13} /><span>{ui("곡률 초기화")}</span></button><small className="inspector-hint">{ui("곡률은 휘는 정도, 곡선 방향은 휘는 방향을 바꿉니다. 장애물이 있으면 해당 방향으로 우회합니다.")}</small></>}</section>}
            {selectedArrow && <section className="inspector-section"><strong className="inspector-label">{ui("화살표 곡률 및 머리 모양")}</strong><ConnectorPointControls item={selectedArrow} onChange={count => updateShapeArrowBend(primarySelectedItemId, count, 'bendPointCount')} /><small className="inspector-hint">{ui("몸통 가운데 조절점을 드래그해 원하는 방향으로 휘어보세요.")}</small><button type="button" className="inspector-secondary-action" onClick={() => updateShapeArrowBend(primarySelectedItemId, 0)}><Icon name="reset" size={13} /><span>{ui("직선으로 만들기")}</span></button><ArrowHeadControls item={selectedArrow} onChange={(field, value) => updateArrowHead(primarySelectedItemId, field, value)} /></section>}
            {selectedItem && !selectedConnector?.waypoints?.length && <section className="inspector-section rotation-section"><div className="zoom-sensitivity-heading"><strong>{selectedConnector ? ui("곡선 방향") : ui("객체 회전")}</strong><span>{Math.round(Number(selectedItem.rotation) || 0)}°</span></div>{selectedConnector && <input id={`${fieldId}-connector-rotation`} name="connector-rotation" type="range" min="-180" max="180" step="1" value={Math.round(Number(selectedItem.rotation) || 0)} onChange={(event) => updateItemRotation(primarySelectedItemId, event.target.value)} aria-label={ui("선택한 화살표 곡선 방향")} />}{!selectedConnector && <small className="inspector-hint">{ui("선택 객체 위쪽 핸들을 드래그해 마우스 방향을 따라 회전하세요.")}</small>}<button type="button" className="inspector-secondary-action" onClick={() => updateItemRotation(primarySelectedItemId, 0)}><Icon name="reset" size={13} /><span>{selectedConnector ? ui("방향 초기화") : ui("회전 초기화")}</span></button></section>}
            {!selectedItem && selectedObjectIds.length > 1 && <section className="inspector-section rotation-section"><strong className="inspector-label">{ui("객체 회전")}</strong><button type="button" className="inspector-secondary-action" onClick={() => updateItemRotation(selectedObjectIds, 0)}><Icon name="reset" size={13} /><span>{ui("회전 초기화")}</span></button></section>}
            {selectedTable && <section className="inspector-section"><strong className="inspector-label">{ui("테이블 설정")}</strong><div className="table-config-grid"><label>{ui("행 수")}<input id={`${fieldId}-selected-table-rows`} name="selected-table-rows" type="number" min="1" max={MAX_TABLE_ROWS} value={selectedTable.rows?.length || 1} onChange={(event) => changeTableCount('rows', event)} /></label><label>{ui("열 수")}<input id={`${fieldId}-selected-table-cols`} name="selected-table-columns" type="number" min="1" max={MAX_TABLE_COLUMNS} value={selectedTable.columns?.length || 1} onChange={(event) => changeTableCount('columns', event)} /></label><label>{ui("너비 %")}<input id={`${fieldId}-selected-table-width`} name="selected-table-width" type="number" min="10" max="100" value={Math.round((selectedTable.width || 0.42) * 100)} onChange={(event) => changeTableSize('width', event)} /></label><label>{ui("높이 %")}<input id={`${fieldId}-selected-table-height`} name="selected-table-height" type="number" min="10" max="100" value={Math.round((selectedTable.height || 0.32) * 100)} onChange={(event) => changeTableSize('height', event)} /></label></div><small className="inspector-hint">{ui("셀이나 컬럼 이름을 두 번 클릭해 Markdown으로 편집하세요.")}</small></section>}
            {selectionDetailStage >= 3 && <AdvancedStylingInspector
              canvasId={canvasId}
              items={items}
              selectedObjectIds={selectedObjectIds}
              hasCopiedStyle={hasCopiedStyle}
              onCopyStyle={onCopyStyle}
              onPasteStyle={onPasteStyle}
              onPatchStyle={onPatchStyle}
              onPatchAllItems={onPatchAllItems}
              onFontSizeChange={(ids, value) => ids.forEach(id => updateObjectFontSize(id, value))}
              onApplyAutoLayout={onApplyAutoLayout}
            />}
          </PropertyFieldsTag>}
            {selectionDetailStage >= 3 && selectedItem && selectedItem.kind !== 'channel' && (
              <section className="inspector-section">
                <strong className="inspector-label">{ui('객체 하이라이트')}</strong>
                <button type="button" className="inspector-secondary-action" aria-pressed={objectHighlighted}
                  onClick={() => onObjectHighlight(primarySelectedItemId, 'toggle')}>
                  {ui(objectHighlighted ? '하이라이트 해제' : '하이라이트 표시')}
                </button>
                <button type="button" className="inspector-secondary-action"
                  onClick={() => onObjectHighlight(primarySelectedItemId, 'pulse')}>
                  {ui('하이라이트 애니메이션 재생')}
                </button>
              </section>
            )}
        </div>}
        {activeTool === 'select' && (
          <HiddenObjectsManager
            items={items}
            canWriteItem={canWriteItem}
            previewHidden={previewHiddenObjects}
            onTogglePreviewHidden={onTogglePreviewHidden}
            onSelectObject={onSelectHiddenObject || onNavigateObject}
            onToggleHidden={updateItemHidden}
            onRevealAfterAnimation={onRevealAfterAnimation}
            onUnhideAll={onUnhideAll}
            onRevealAllAfterAnimation={onRevealAllAfterAnimation}
          />
        )}
        {activeTool === 'select' && (!hasSelection || showEnvInSelection) && envSections}
        {activeTool === 'select' && !hasSelection && portfolioActions && portfolioFrames.length > 0 && <PortfolioControls frameControls={frameControls} canExecuteItem={canExecuteItem} items={items} selectedIds={selectedObjectIds} canWriteItem={canWriteItem} frames={portfolioFrames} actions={portfolioActions} viewing={portfolioViewing} activeTool={activeTool} />}
        {activeTool !== 'select' && <>
          {activeTool === 'graph' && <section className="inspector-section"><strong className="inspector-label">{ui('수식 그래프 (WebGPU)')}</strong><p className="inspector-hint">{ui('캔버스를 클릭하거나 드래그해 영역 테두리 없는 2D·3D 수식 그래프를 배치하세요.')}</p><p className="inspector-hint">{ui('배열([1...5]), 조건부({x<0:-x, x^2}), 미분(f\'(x), d/dx), 적분(int(f(t),t,0,x))을 WebGPU로 렌더링합니다.')}</p></section>}
          {activeTool === 'cad-3d' && <section className="inspector-section"><strong className="inspector-label">{ui('3D 모델링 (WebGPU)')}</strong><p className="inspector-hint">{ui('캔버스를 클릭하거나 드래그해 Tinkercad 스타일의 3D 모델링 작업평면을 배치하세요.')}</p><p className="inspector-hint">{ui('12종 3D 도형, 솔리드·구멍 CSG 불리언 그룹화, 정렬·대칭·기즈모 편집, STL·OBJ 내보내기를 WebGPU로 렌더링합니다.')}</p></section>}
          {activeTool === 'ide' && <section className="inspector-section"><strong className="inspector-label">{ui('VM IDE 객체')}</strong><p className="inspector-hint">{ui('캔버스를 클릭하거나 드래그해 VM 디렉터리 탐색과 실시간 Yjs 공동 편집 IDE 객체를 배치하세요.')}</p><p className="inspector-hint">{ui('스테이징 영역에서 편집한 파일은 저장 전까지 터미널의 원본 파일과 분리되며, 유휴 시간 경과 시 자동 저장됩니다.')}</p></section>}
          {activeTool === 'agent-rules' && <section className="inspector-section"><strong className="inspector-label">{ui('에이전트 규칙 도구')}</strong><p className="inspector-hint">{ui('CLI·AI 에이전트를 위한 디렉터리·파일 구조의 규칙 문서를 캔버스와 IDE 페이지 모두에서 작성·설정할 수 있습니다.')}</p><p className="inspector-hint">{ui('마크다운 평문·요구사항 행렬 UI는 물론 JSON, YAML, XML 확장자별 전용 UI와 IDE 코드 편집, MCP 서버 조회·편집을 지원합니다.')}</p></section>}
          {activeTool === 'code-viz' && <section className="inspector-section"><strong className="inspector-label">{ui('코드·메모리·증명 시각화')}</strong><p className="inspector-hint">{ui('Python·C++·Java·Lean 4의 표준 라이브러리 자료구조(벡터·덱·힙·맵·연결 리스트·그래프), 변수 및 스택·힙 메모리 상태, Lean 4 증명 목표 트리를 교육용으로 단계별 시각화합니다.')}</p><p className="inspector-hint">{ui('객체 안에서 직접 코드를 작성하거나, 기존 코드 객체를 연결 도구로 이어 실시간 시각화할 수 있습니다.')}</p></section>}
          {(['network-switch', 'network-router', 'network-lb', 'network-acl'].includes(activeTool)) && <section className="inspector-section"><strong className="inspector-label">{ui('가상 네트워크')}</strong><p className="inspector-hint">{ui('연결 도구로 컨테이너·라우터·로드 밸런서를 스위치에 이으세요. ACL은 스위치와 객체 사이에 두고 양쪽과 각각 연결합니다. 로드 밸런서와 컨테이너를 이으면 그 컨테이너가 백엔드가 됩니다.')}</p><p className="inspector-hint">{ui('스위치에 연결된 컨테이너는 다음 시작부터 자기 네트워크 네임스페이스에서 실행되고, 같은 네트워크의 다른 객체 이름으로 서로를 찾을 수 있습니다.')}</p></section>}
          {(['assembler', 'conveyor', 'placer'].includes(activeTool)) && <section className="inspector-section"><strong className="inspector-label">{ui('생성·배치 자동화')}</strong><p className="inspector-hint">{ui('조립 객체 → 컨베이어 벨트 → 배치 객체 순서로 연결 도구로 이으세요. 조립 객체에 주문을 넣으면 MCP 에이전트가 코드 객체를 만들고, 승인하면 벨트를 따라 배치 객체의 다음 칸으로 옮겨집니다.')}</p><p className="inspector-hint">{ui('벨트는 긴 쪽을 따라 움직입니다. 세로로 두거나 회전해도 경로에 맞춰 방향을 정합니다.')}</p></section>}
          {(['kube-deployment', 'kube-service', 'kube-pod'].includes(activeTool)) && <section className="inspector-section"><strong className="inspector-label">{ui('Kubernetes 배포')}</strong><p className="inspector-hint">{ui('연결 도구로 이미지 객체를 Deployment나 Pod에, Service를 Deployment나 Pod에 이으세요. 배포를 누르면 실제 클러스터에서 실행되고 Pod 상태가 객체에 표시됩니다.')}</p><p className="inspector-hint">{ui('같은 캔버스의 Pod끼리는 서비스 이름으로 접속합니다. 다른 캔버스와 인터넷에는 연결되지 않습니다.')}</p></section>}
          {(['container', 'container-image'].includes(activeTool)) && <section className="inspector-section"><strong className="inspector-label">{ui('컨테이너 환경')}</strong><p className="inspector-hint">{ui('연결 도구로 이미지 객체와 컨테이너 객체를 이으세요. 빈 컨테이너는 시작할 때 연결된 이미지로 환경을 구축합니다.')}</p><p className="inspector-hint">{ui('컨테이너는 이 캔버스의 VM 안에서만 실행되며 VM 리소스와 디스크를 함께 씁니다. 실행 중인 컨테이너가 있으면 VM은 꺼지지 않으며, 유지 시간은 실행 환경 설정에서 바꿀 수 있습니다.')}</p></section>}
          {(['executor', 'execution-output', 'code'].includes(activeTool)) && <section className="inspector-section"><strong className="inspector-label">{ui('블루프린트 실행')}</strong><p className="inspector-hint">{ui('실행 객체 → 코드 객체 → 결과 객체 순서로 연결하세요. 실행 객체의 코드 실행 버튼을 눌러 실행합니다.')}</p><p className="inspector-hint">{ui('연결 화살표의 방향을 따릅니다. 결과 객체끼리 연결하면 같은 출력을 여러 곳에서 볼 수 있습니다.')}</p></section>}
          {activeTool === 'env-frame' && <section className="inspector-section"><strong className="inspector-label">{ui('환경 변수 프레임')}</strong><p className="inspector-hint">{ui('프레임을 놓고 선택해 변수를 적은 뒤, 코드 객체를 프레임 안으로 옮기세요. 코드는 os·process 같은 표준 모듈로 변수를 읽습니다.')}</p></section>}
          {activeTool === 'frame' && <section className="inspector-section"><strong className="inspector-label">{ui('프레임 기능')}</strong><p className="inspector-hint">{ui('프레임을 놓은 뒤 선택하면 발표, 컨테이너 일괄 제어, 객체 상태 설정 중 쓸 기능을 고를 수 있습니다.')}</p></section>}
          {activeTool === 'frame' && portfolioActions && <PortfolioControls frameControls={frameControls} canExecuteItem={canExecuteItem} items={items} selectedIds={selectedObjectIds} canWriteItem={canWriteItem} frames={portfolioFrames} actions={portfolioActions} viewing={portfolioViewing} activeTool={activeTool} />}
          {activeTool === 'shape' && <>
            <section className="inspector-section"><strong className="inspector-label">{ui("새 도형 스타일")}</strong><VectorStyleSelector value={shapeVisualStyle} onChange={setShapeVisualStyle} /></section>
            <ShapeBorderControls width={shapeBorderWidth} onWidthChange={setShapeBorderWidth} enabled={shapeStrokeEnabled} color={color} onEnabledChange={setShapeStrokeEnabled} onColorChange={setColor} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} />
            {shapeType !== 'arrow' && <ShapeFillControls inkOpacity={shapeSketchFillOpacity} onInkOpacityChange={setShapeSketchFillOpacity} opacity={shapeFillOpacity} visualStyle={shapeVisualStyle} onOpacityChange={setShapeFillOpacity} value={shapeFillColor} onChange={setShapeFillColor} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} />}
            <ShapeGeometryControls item={{ shapeType, vertexCount: shapeVertexCount, cornerStyle: shapeCornerStyle }} onChange={updateNewShapeGeometry} />
          </>}
          {activeTool === 'pen' && <><section className="inspector-section"><strong className="inspector-label">{ui("펜 스타일")}</strong><PenStyleControls brush={penBrush} opacity={penOpacity} onBrushChange={changePenBrush} onOpacityChange={changePenOpacity} /></section><section className="inspector-section"><span className="inspector-label">{ui("선 색상")}</span><CanvasColorPicker color={color} onChange={setColor} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} label={ui("드로잉 색상")} /></section><section className="inspector-section stroke-width-section"><div className="zoom-sensitivity-heading"><strong>{ui("선 굵기")}</strong><span>{strokeWidth}px</span></div><input id={`${fieldId}-pen-stroke-width`} name="pen-stroke-width" type="range" min={MIN_STROKE_WIDTH} max={MAX_STROKE_WIDTH} step="1" value={strokeWidth} onChange={changeStrokeWidth} aria-label={ui("드로잉 선 굵기")} /><small>{ui("새로 그리는 선에 적용됩니다.")}</small></section></>}
          {activeTool === 'user-group' && <UserGroupToolSettings settings={settings} canvasParticipants={canvasParticipants} user={user} token={token} onInsert={onInsertUserGroup} onTemplateChange={onUserGroupTemplateChange} />}
          {activeTool === 'question' && <section className="inspector-section"><strong className="inspector-label">{ui('문제 객체')}</strong><small className="inspector-hint">{ui('캔버스를 클릭하거나 드래그해 크기를 정해 놓으세요.')}</small><small className="inspector-hint">{ui('캔버스에 문제를 놓고 객관식 또는 주관식으로 작성하세요. 공동 답안과 수동 채점 결과는 참가자들과 공유합니다.')}</small></section>}
          {activeTool === 'chart' && <section className="inspector-section"><strong className="inspector-label">{ui('그래프 추가')}</strong><small className="inspector-hint">{ui('캔버스를 클릭하거나 드래그해 크기를 정해 놓으세요.')}</small></section>}
          {activeTool === 'laser' && <section className="inspector-section"><strong className="inspector-label">{ui("레이저 포인터")}</strong><small className="inspector-hint">{ui("드래그해 가리키면 흔적이 1.6초 동안 서서히 사라집니다. 다른 참여자에게도 실시간으로 보여요.")}</small></section>}
          {activeTool === 'laser' && setLaserColor && <section className="inspector-section"><span className="inspector-label">{ui("레이저 색상")}</span><CanvasColorPicker color={laserColor} onChange={setLaserColor} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} label={ui("레이저 색상")} /><button type="button" className="inspector-secondary-action" onClick={() => setLaserColor(LASER_COLOR)}>{ui("기본 색상으로 되돌리기")}</button></section>}
          {activeTool === 'eraser' && <section className="inspector-section"><strong className="inspector-label">{ui("드로잉 지우개")}</strong><EraserModeControl value={eraserMode} onChange={changeEraserMode} /><EraserSizeControl value={eraserWidth} onChange={changeEraserWidth} /></section>}
          {activeTool === 'shape' && <section className="inspector-section"><span className="inspector-label">{ui("도형 종류")}</span><ShapePicker value={shapeType} onChange={setShapeType} />{shapeType === 'arrow' && <><ArrowHeadControls item={{ headSize: shapeArrowHeadSize, startHead: shapeArrowStartHead, endHead: shapeArrowEndHead, visualStyle: shapeVisualStyle }} onChange={updateNewShapeArrowHead} /><small className="inspector-hint">{ui("이 모양은 새 화살표에 적용됩니다.")}</small></>}<small className="inspector-hint">{ui("캔버스를 클릭하거나 드래그해 도형을 놓으세요.")}</small></section>}
          {activeTool === 'note' && <section className="inspector-section"><span className="inspector-label">{ui("포스트잇 색상")}</span><div className="sticky-note-colors">{stickyNoteColors.map((swatch) => <button key={swatch} type="button" style={{ '--sticky-swatch': swatch }} className={noteColor === swatch ? 'selected' : ''} onClick={() => setNoteColor(swatch)} aria-label={ui("포스트잇 색상 {v0}", { v0: swatch })} aria-pressed={noteColor === swatch} />)}</div><CanvasColorPicker color={noteColor} onChange={setNoteColor} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} label={ui("포스트잇 색상")} /><small className="inspector-hint">{ui("캔버스를 클릭하거나 드래그해 Markdown 포스트잇을 놓으세요.")}</small></section>}
          {activeTool === 'link' && <section className="inspector-section"><strong className="inspector-label">{ui("동영상·링크 공유")}</strong><small className="inspector-hint">{ui("캔버스를 클릭하거나 드래그하고 YouTube, 동영상 주소 또는 웹 링크를 입력하세요.")}</small></section>}
          {activeTool === 'connect' && <section className="inspector-section connector-style-section"><strong className="inspector-label">{ui("새 연결 스타일")}</strong><VectorStyleSelector variant="connector" value={connectorVisualStyle} onChange={setConnectorVisualStyle} /><CanvasColorPicker color={connectorColor} onChange={setConnectorColor} favoriteColors={favoriteColors} onSaveFavorite={saveFavoriteColor} label={ui("연결 화살표 색상")} /><label className="connector-width-control"><span>{"" + ui("굵기") + " "}<b>{connectorWidth}px</b></span><input id={`${fieldId}-new-connector-width`} name="new-connector-stroke-width" type="range" min="0.8" max="4" step="0.2" value={connectorWidth} onChange={(event) => setConnectorWidth(Number(event.target.value))} aria-label={ui("연결 화살표 굵기")} /></label><ArrowHeadControls item={{ headSize: connectorHeadSize, startHead: connectorStartHead, endHead: connectorEndHead, visualStyle: connectorVisualStyle }} onChange={updateNewConnectorHead} /><small className="inspector-hint">{ui("화살표는 회색으로 시작하며, 연결 도구에서 새 연결의 색과 굵기를 설정할 수 있어요.")}</small></section>}
          {activeTool === 'table' && <section className="inspector-section"><strong className="inspector-label">{ui("새 테이블 설정")}</strong><div className="table-config-grid"><label>{ui("행 수")}<input id={`${fieldId}-new-table-rows`} name="new-table-rows" type="number" min="1" max={MAX_TABLE_ROWS} value={tableConfig.rows} onChange={(event) => changeTableCount('rows', event)} /></label><label>{ui("열 수")}<input id={`${fieldId}-new-table-cols`} name="new-table-columns" type="number" min="1" max={MAX_TABLE_COLUMNS} value={tableConfig.columns} onChange={(event) => changeTableCount('columns', event)} /></label><label>{ui("너비 %")}<input id={`${fieldId}-new-table-width`} name="new-table-width" type="number" min="10" max="100" value={tableConfig.width} onChange={(event) => changeTableSize('width', event)} /></label><label>{ui("높이 %")}<input id={`${fieldId}-new-table-height`} name="new-table-height" type="number" min="10" max="100" value={tableConfig.height} onChange={(event) => changeTableSize('height', event)} /></label></div><small className="inspector-hint">{ui("설정 후 캔버스를 클릭하거나 드래그해 놓으세요.")}</small></section>}
          {(activeTool === 'text' || activeTool === 'code') && <section className="inspector-section"><strong className="inspector-label">{activeTool === 'text' ? ui("내용 작성") : ui("코드 작성")}</strong><small className="inspector-hint">{ui("캔버스를 클릭하거나 드래그해 내용을 작성하고, 객체 선택 후 표시 방식을 변경하세요.")}</small></section>}
        </>}
      </aside>
  );
});

// Pressing an object selects it and usually starts a drag in the same event. The
// inspector rebuilds its editors for the new selection (text shaping and layout of
// a large panel, ~70ms), which landed on the drag's first frame. While a pointer is
// held on the canvas the panel keeps its previous props; it updates on release.
function useCanvasPointerHeld() {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const down = event => { if (event.target?.closest?.('.canvas-stage')) setHeld(true); };
    const up = () => setHeld(false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', up);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true); window.removeEventListener('blur', up); };
  }, []);
  return held;
}
function CanvasInspectorPanel(props) {
  const held = useCanvasPointerHeld();
  const latest = useRef(props);
  if (!held) latest.current = props;
  return <InspectorBody {...latest.current} />;
}

export default CanvasInspectorPanel;
