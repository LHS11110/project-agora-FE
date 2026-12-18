import { useCallback, useId, useSyncExternalStore } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { CONTAINER_PHASE_LABELS } from '../containers/containerModel.js';
import { BuildButton, BuildSection, BuildStatus } from '../build/BuildControls.jsx';
import { FRAME_ROLES, frameRoles, hasFrameControls } from './frameModel.js';
import './frame-controls.css';

const ROLE_LABELS = {
  presentation: ['발표', '이 프레임을 발표 화면으로 씁니다.'],
  containers: ['컨테이너 제어', '프레임 안의 컨테이너를 한 번에 시작하고 중지합니다.'],
  objects: ['객체 상태', '프레임 안의 객체를 한 번에 잠그거나 숨깁니다.'],
  build: ['코드 빌드', '프레임 안의 코드를 실행 순서대로 묶어 컨테이너 이미지로 빌드합니다.'],
};
const BATCH_LABELS = { start: '모두 시작', stop: '모두 중지', restart: '모두 재시작' };
const BATCH_ICONS = { start: 'play', stop: 'pause', restart: 'reset' };
const nowhere = () => () => {};

function useFrameView(controls, id) {
  return useSyncExternalStore(controls?.subscribe || nowhere, useCallback(() => controls?.getView(id) || null, [controls, id]));
}

function BatchButtons({ id, view, controls, canExecute, actions }) {
  const can = { start: view.total > view.running + view.busy, stop: view.running + view.busy > 0, restart: view.running > 0 };
  const run = action => { controls.containers(id, action).catch(() => { /* shown in the view */ }); };
  return actions.map(action => <button key={action} type="button" data-object-action="frame" data-frame-action={action} disabled={!canExecute || Boolean(view.batch) || !can[action]} onClick={() => run(action)}>
    <Icon name={BATCH_ICONS[action]} size={13} /><span>{view.batch?.action === action ? `${view.batch.done}/${view.batch.total}` : ui(BATCH_LABELS[action])}</span></button>);
}

function StateButtons({ id, view, controls, canWrite }) {
  const { total, locked, hidden } = view.objects;
  const buttons = [locked < total || !total ? ['lock', 'lock', '모두 잠금'] : ['unlock', 'unlock', '모두 잠금 해제'], hidden ? ['show', 'eye', '모두 표시'] : ['hide', 'eyeOff', '모두 숨기기']];
  return buttons.map(([action, icon, label]) => <button key={action} type="button" data-object-action="frame" data-frame-action={action} disabled={!canWrite || !total} onClick={() => controls.objects(id, action)}>
    <Icon name={icon} size={13} /><span>{ui(label)}</span></button>);
}

/** The bar a frame with controls carries along its top edge. */
export function FrameBar({ id, item, controls, canExecute, canWrite }) {
  useUiLocale();
  const view = useFrameView(controls, id), roles = frameRoles(item);
  if (!view || !hasFrameControls(item)) return null;
  return <div className="frame-control-bar" role="group" aria-label={ui('프레임 기능')}>
    {roles.includes('build') && view.build && <><BuildStatus build={view.build} /><BuildButton id={id} view={view} controls={controls} canExecute={canExecute} canWrite={canWrite} /></>}
    {roles.includes('containers') && <><span className="frame-control-count" data-running={view.running > 0}><Icon name="container" size={13} />{ui('{v0}/{v1} 실행 중', { v0: view.running, v1: view.total })}</span>
      <BatchButtons id={id} view={view} controls={controls} canExecute={canExecute} actions={['start', 'stop']} /></>}
    {roles.includes('objects') && <StateButtons id={id} view={view} controls={controls} canWrite={canWrite} />}
  </div>;
}

/** What the selected frame does, and the controls of each function that is on. */
export function FrameRoleControls({ id, item, controls, canExecute, canWrite, disabled, onRoles }) {
  useUiLocale();
  const fieldId = useId(), view = useFrameView(controls, id), roles = frameRoles(item);
  const toggle = role => onRoles(FRAME_ROLES.filter(value => (value === role ? !roles.includes(role) : roles.includes(value))));
  return <div className="frame-role-controls">
    <fieldset disabled={disabled}><legend>{ui('프레임 기능')}</legend>
      {FRAME_ROLES.map(role => <label key={role} className="portfolio-checkbox"><input id={`${fieldId}-${role}`} name={`frame-role-${role}`} type="checkbox" checked={roles.includes(role)} onChange={() => toggle(role)} />
        <span><strong>{ui(ROLE_LABELS[role][0])}</strong><small>{ui(ROLE_LABELS[role][1])}</small></span></label>)}
    </fieldset>
    {view?.build && roles.includes('build') && <BuildSection id={id} title={item.title || ''} view={view} controls={controls} canExecute={canExecute} canWrite={canWrite} />}
    {view && roles.includes('containers') && <section aria-label={ui('컨테이너 제어')}>
      <strong className="inspector-label">{ui('프레임 안의 컨테이너')} · {ui('{v0}/{v1} 실행 중', { v0: view.running, v1: view.total })}</strong>
      {view.total ? <ul className="frame-container-list">{view.containers.map(entry => <li key={entry.id}><span title={entry.name}>{entry.name}</span><small data-phase={entry.phase}>{ui(CONTAINER_PHASE_LABELS[entry.phase] || entry.phase)}</small></li>)}</ul>
        : <small>{ui('컨테이너 객체를 프레임 안으로 옮기면 여기에서 함께 제어합니다.')}</small>}
      <div className="portfolio-row-actions"><BatchButtons id={id} view={view} controls={controls} canExecute={canExecute} actions={['start', 'stop', 'restart']} /></div>
    </section>}
    {view && roles.includes('objects') && <section aria-label={ui('객체 상태')}>
      <strong className="inspector-label">{ui('프레임 안의 객체')} · {ui('{v0}개', { v0: view.objects.total })}</strong>
      <small>{ui('잠김 {v0}개 · 숨김 {v1}개', { v0: view.objects.locked, v1: view.objects.hidden })}</small>
      <div className="portfolio-row-actions"><StateButtons id={id} view={view} controls={controls} canWrite={canWrite} /></div>
    </section>}
    {view?.message && <p role="alert">{view.message}</p>}
  </div>;
}
