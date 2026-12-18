import { useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { codeLanguageLabel } from '../codeLanguages.js';
import { CANCELLABLE_JOBS, IMAGE_PHASE_LABELS, errorText, formatBytes, stripAnsi } from '../containers/containerModel.js';
import { portableBuild } from './dockerBuild.js';
import { tarFile } from './tarFile.js';

const ROLE_LABELS = {
  library: '뒤의 코드와 함께 컴파일', check: '빌드할 때 검사', file: '파일로 포함', packages: '패키지 설치', dockerfile: '이 Dockerfile로 빌드',
};

/** Builds the code in a frame, or calls that off. */
export function BuildButton({ id, view, controls, canExecute, canWrite }) {
  const { phase } = view.build, cancellable = CANCELLABLE_JOBS.has(phase);
  const run = action => { controls.build(id, action).catch(() => { /* shown in the view */ }); };
  if (cancellable) return <button type="button" data-object-action="frame" data-frame-action="build-cancel" disabled={!canExecute || !canWrite} onClick={() => run('cancel')}><Icon name="close" size={13} /><span>{ui('빌드 취소')}</span></button>;
  return <button type="button" data-object-action="frame" data-frame-action="build" disabled={!canExecute || !['missing', 'unknown', 'changed', 'error'].includes(phase)} onClick={() => run('start')}>
    <Icon name="layers" size={13} /><span>{ui(phase === 'changed' ? '다시 빌드' : '빌드')}</span></button>;
}

export const BuildStatus = ({ build }) => <span className="frame-control-count" data-build-phase={build.phase}><Icon name="code" size={13} />{ui(IMAGE_PHASE_LABELS[build.phase] || build.phase)}</span>;

function download(build, title) {
  const name = title.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || 'canvas-build';
  const url = URL.createObjectURL(tarFile(portableBuild(build.docker), name)), link = document.createElement('a');
  link.href = url; link.download = `${name}.tar`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** What the selected frame builds: the codes in the order they run, and what to do with the image. */
export function BuildSection({ id, title, view, controls, canExecute, canWrite }) {
  const [shown, setShown] = useState('');
  const { build } = view, { phase, entries, notes, problem, error, size } = build, docker = shown || phase !== 'empty' ? controls.buildOf(id) : null;
  const steps = entries.filter(entry => entry.role === 'step'), others = entries.filter(entry => entry.role !== 'step'), log = stripAnsi(controls.buildLog(id));
  const run = action => { controls.build(id, action).catch(() => { /* shown in the view */ }); };
  return <section aria-label={ui('코드 빌드')} data-build-phase={phase}>
    <strong className="inspector-label">{ui('실행 순서')} · {ui(IMAGE_PHASE_LABELS[phase] || phase)}{size ? ` · ${formatBytes(size)}` : ''}</strong>
    {steps.length > 0 && <ol className="frame-build-list">{steps.map(entry => <li key={entry.id}><b>{entry.order}</b><span title={entry.name}>{entry.name}</span><small>{codeLanguageLabel(entry.language)}</small></li>)}</ol>}
    {others.length > 0 && <ul className="frame-build-list">{others.map(entry => <li key={entry.id}><span title={entry.name}>{entry.name}</span><small>{ui(ROLE_LABELS[entry.role])}</small></li>)}</ul>}
    {!entries.length ? <small>{ui('코드 객체를 프레임 안으로 옮기면 하나의 이미지로 빌드합니다.')}</small>
      : <small>{ui('연결 객체를 따라 실행하고, 연결이 없으면 위에서 아래로 실행합니다. 결과·값 객체로 이은 출력은 다음 코드의 입력이 됩니다.')}</small>}
    {notes.map(note => <small key={note} className="frame-build-note">{note}</small>)}
    {problem && <p className="frame-build-error" role="alert">{problem}</p>}
    {error && <pre className="frame-build-error" role="alert" aria-label={ui('빌드 오류')}>{stripAnsi(errorText(error))}</pre>}
    <div className="portfolio-row-actions">
      <BuildButton id={id} view={view} controls={controls} canExecute={canExecute} canWrite={canWrite} />
      <button type="button" data-frame-action="build-container" disabled={!canWrite || !docker?.docker} onClick={() => run('container')}><Icon name="container" size={13} /><span>{ui('컨테이너 만들기')}</span></button>
      <button type="button" data-frame-action="build-remove" disabled={!canExecute || !canWrite || phase !== 'ready'} onClick={() => run('remove')}>{ui('VM에서 삭제')}</button>
    </div>
    <small>{ui('컨테이너를 이 프레임에 연결하면 빌드한 이미지로 시작합니다. 코드를 고친 뒤 시작하면 다시 빌드합니다.')}</small>
    {docker?.docker && <div className="portfolio-row-actions">
      <button type="button" aria-pressed={shown === 'dockerfile'} onClick={() => setShown(shown === 'dockerfile' ? '' : 'dockerfile')}>{ui('Dockerfile 보기')}</button>
      <button type="button" data-frame-action="build-download" title={ui('압축을 푼 폴더에서 docker build로 빌드할 수 있습니다.')} onClick={() => download(docker, title)}><Icon name="download" size={13} /><span>{ui('Docker 파일 내려받기')}</span></button>
      {log && <button type="button" aria-pressed={shown === 'log'} onClick={() => setShown(shown === 'log' ? '' : 'log')}>{ui('빌드 로그')}</button>}
    </div>}
    {shown === 'dockerfile' && docker?.docker && <pre className="frame-build-text" aria-label="Dockerfile">{portableBuild(docker.docker).Dockerfile}</pre>}
    {shown === 'log' && log && <pre className="frame-build-text" aria-label={ui('빌드 로그')}>{log}</pre>}
  </section>;
}
