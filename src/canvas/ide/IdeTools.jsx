import { ui } from '../../i18n/locale.js';
import { useState, useEffect, useRef } from 'react';
import { api } from '../../api/client.js';
import { githubCanvasClient } from '../github/githubCanvas.js';
import { isValidWorkspacePath } from './ideModel.js';

export function IdeDialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="ide-tools"
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section>
        <header>
          <strong>{title}</strong>
          <button type="button" aria-label={ui('닫기')} onClick={close}>
            ×
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}

export function OpenPath({ root, store, folder, openFolder, openFile, close }) {
  const [path, setPath] = useState(root === '/' ? '/' : root + '/');
  const [entries, setEntries] = useState([]);
  const [selected, setSelected] = useState('');
  const navigate = value => {
    setSelected('');
    setPath(value);
    setError('');
  };
  const [error, setError] = useState('');
  const dir = path.slice(0, path.lastIndexOf('/') + 1) || '/';
  useEffect(() => {
    let live = true;
    setEntries([]);
    const parent = dir.slice(0, -1) || '/';
    if (!isValidWorkspacePath(parent)) return;
    store
      .listDirectory(parent, { force: true })
      .then((items) => {
        if (live) setEntries(items);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [dir, store]);
  async function submit(value) {
    try {
      const p = value.replace(/\/$/, '') || '/';
      if (!isValidWorkspacePath(p) || (!folder && p === '/')) throw Error('워크스페이스 경로를 확인하세요.');
      if (folder) {
        await store.listDirectory(p, { force: true });
        openFolder(p);
      } else if (!(await openFile(p))) throw Error('파일을 열 수 없습니다.');
      close();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <IdeDialog title={ui(folder ? '폴더 열기' : '파일 열기')} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(selected || path);
        }}
      >
        <label>
          VM /workspace
          <input
            name="workspacePath"
            autoFocus
            value={selected || path}
            onChange={e => navigate(e.target.value)}
          />
        </label>
        <button className="primary">{ui(folder ? '폴더 선택' : '열기')}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {dir !== '/' && (
        <button onClick={() => navigate(dir.slice(0, -1).split('/').slice(0, -1).join('/') + '/')}>
          {ui('↑ 상위 폴더')}
        </button>
      )}
      {entries
        .filter((e) => e.path.startsWith(path) && (!folder || e.type === 'directory'))
        .map(entry => {
          const isDir = entry.type === 'directory';
          const enter = () => navigate(entry.path + '/');
          return (
            <div className="ide-path-entry" key={entry.path}>
              <button type="button" className="entry"
                aria-pressed={folder ? selected === entry.path : undefined}
                onClick={() => {
                  if (!isDir) return submit(entry.path);
                  if (!folder) return enter();
                  setError('');
                  setSelected(entry.path);
                }}
                onDoubleClick={folder ? enter : undefined}>
                {isDir ? '📁 ' : '📄 '}{entry.name}
              </button>
              {folder && (
                <button type="button" onClick={enter} title={ui('폴더 열기')}
                  aria-label={ui('폴더 열기') + ' ' + entry.name}>›</button>
              )}
            </div>
          );
        })}
    </IdeDialog>
  );
}

export function GithubFile({ canvasId, agoraToken, path, session, canWrite, close }) {
  const [token, setToken] = useState(''),
    [remote, setRemote] = useState(null),
    [history, setHistory] = useState([]);
  const [message, setMessage] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false);
  const [sample, setSample] = useState(null);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  const endpoint = '/api/canvases/' + canvasId + '/github';
  async function run(work) {
    if (busy) return;
    setBusy(true);
    setStatus('');
    const abort = new AbortController();
    controller.current = abort;
    try {
      await work(githubCanvasClient(token, { signal: abort.signal }), abort.signal);
    } catch (e) {
      setStatus(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function load(client) {
    setRemote(null);
    setSample(null);
    setHistory([]);
    const { project, currentBranch } = await api(endpoint, { token: agoraToken });
    if (!project?.target || !currentBranch)
      throw Error('캔버스 GitHub 설정에서 저장소와 브랜치를 먼저 연결하세요.');
    const binding = { ...project.target, branch: currentBranch };
    const target = { ...binding, path: path.slice(1) };
    if (target.path === binding.path || target.path.startsWith('.git/')) throw Error('예약된 경로입니다.');
    const [file, log] = await Promise.all([client.readRawFile(target), client.history(target)]);
    setRemote({ target, binding, file });
    setHistory(log);
    setSample(file);
  }
  async function push(client, signal) {
    const source = session.getText();
    if (
      !window.confirm(
        remote.target.owner +
          '/' +
          remote.target.repo +
          ' · ' +
          remote.target.branch +
          '\n' +
          path +
          ' 파일 하나를 커밋하고 푸시할까요?',
      )
    )
      return;
    for (const action of ['commit', 'push'])
      await api(endpoint + '/authorize', {
        method: 'POST',
        token: agoraToken,
        signal,
        body: { ...remote.binding, action },
      });
    if (signal.aborted || session.getText() !== source)
      throw Error('편집 내용이 바뀌었습니다. 다시 확인하세요.');
    const result = await client.commit(remote.target, source, message, remote.file?.sha);
    setStatus('푸시 완료 · ' + result.commit.sha.slice(0, 10));
    setMessage('');
    setRemote(null);
    await load(client);
  }
  return (
    <IdeDialog title={ui('GitHub · 파일 이력')} close={close}>
      <p>
        {path} {ui('· 현재 스테이징 내용을 같은 경로에 커밋합니다. VM 디스크 저장은 별도입니다.')}
      </p>
      <fieldset disabled={busy}>
        <label>
          {ui('GitHub 토큰 · 창을 닫으면 삭제')}
          <input
            name="githubToken"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setRemote(null);
              setSample(null);
              setHistory([]);
            }}
          />
        </label>
        <button onClick={() => run(load)}>{ui('저장소 조회')}</button>
        {remote && (
          <>
            <strong>
              {remote.target.owner}/{remote.target.repo} · {remote.target.branch}
            </strong>
            {canWrite && (
              <>
                <input
                  name="commitMessage"
                  placeholder={ui('커밋 메시지')}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
                <button
                  className="primary"
                  disabled={!message.trim() || remote.file?.source === session.getText()}
                  onClick={() => run(push)}
                >
                  {ui('커밋 및 푸시')}
                </button>
              </>
            )}
            <details open>
              <summary>{ui('파일 이력 · 최근 20개')}</summary>
              {history.map((c) => (
                <button
                  className="entry"
                  key={c.sha}
                  onClick={() =>
                    run(async (client) => setSample(await client.readRawFile(remote.target, c.sha)))
                  }
                >
                  {c.sha.slice(0, 8)} · {c.author} · {c.message}
                </button>
              ))}
            </details>
            <div className="ide-review">
              <div>
                GitHub<pre>{sample?.source ?? '파일 없음'}</pre>
              </div>
              <div>
                {ui('스테이징')}
                <pre>{session.getText()}</pre>
              </div>
            </div>
            {canWrite && sample && (
              <button
                onClick={() => {
                  if (new TextEncoder().encode(sample.source).length > 131072 || sample.source.includes('\0'))
                    return setStatus('128 KiB 이하의 텍스트만 가져올 수 있습니다.');
                  if (window.confirm('공동 편집 중인 스테이징 내용을 선택한 버전으로 교체할까요?')) {
                    session.applyLocalText(sample.source);
                    close();
                  }
                }}
              >
                {ui('선택 버전을 스테이징에 적용')}
              </button>
            )}
          </>
        )}
      </fieldset>
      <output>{busy ? 'GitHub 처리 중…' : status}</output>
    </IdeDialog>
  );
}

export async function takeSnapshot() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: false,
    preferCurrentTab: true,
  });
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / video.videoWidth, 1200 / video.videoHeight);
    canvas.width = video.videoWidth * scale;
    canvas.height = video.videoHeight * scale;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.75, 0.55, 0.35]) {
      const image = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (image && image.length <= 600000) return image;
    }
    throw Error('화면 크기를 줄여 다시 시도하세요.');
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
