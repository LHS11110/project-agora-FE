import { getLocale, intlLocale, ui } from '../i18n/locale.js';
import { useUiLocale } from '../i18n/useUiLocale.js';
import CanvasDeleteDialog from '../components/canvas/CanvasDeleteDialog.jsx';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from '../routing.jsx';
import Icon from '../components/Icon.jsx';
import CanvasPreview from '../components/search/CanvasPreview.jsx';
import { api } from '../api/client.js';
import { useAuth } from '../state/AuthContext.jsx';
import { useCanvasShortcuts } from '../state/canvasShortcuts.js';
import '../components/search/canvas-shortcuts.css';

function CreateCanvasDialog({ onClose, onCreated }) {
  useUiLocale();
  const fieldId = useId();
  const { token } = useAuth();
  const [form, setForm] = useState({ canvasName: '', description: '', canvasPassword: '', visibility: 'private' });
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!imageFile) { setImagePreview(''); return undefined; }
    const objectUrl = URL.createObjectURL(imageFile);
    setImagePreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [imageFile]);
  const selectImage = async (event) => {
    const file = event.target.files?.[0];
    if (!file) { setImageFile(null); return; }
    setError('');
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setImageFile(null);
      setError('대표 이미지는 PNG 또는 JPEG 파일만 사용할 수 있어요.');
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setImageFile(null);
      setError('대표 이미지는 5MB 이하로 선택해주세요.');
      event.target.value = '';
      return;
    }
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        const tooLarge = bitmap.width > 2048 || bitmap.height > 2048;
        bitmap.close();
        if (tooLarge) {
          setImageFile(null);
          setError('대표 이미지의 가로와 세로는 각각 2048px 이하여야 해요.');
          event.target.value = '';
          return;
        }
      } catch {
        setImageFile(null);
        setError('이미지 파일을 읽을 수 없어요. PNG 또는 JPEG를 다시 선택해주세요.');
        event.target.value = '';
        return;
      }
    }
    setImageFile(file);
  };
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      let body = form;
      if (imageFile) {
        body = new FormData();
        body.append('canvasName', form.canvasName);
        if (form.description) body.append('description', form.description);
        if (form.canvasPassword) body.append('canvasPassword', form.canvasPassword);
        body.append('visibility', form.visibility);
        body.append('image', imageFile);
      }
      const created = await api('/api/canvases', { method: 'POST', token, body });
      onCreated(created);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="modal-card create-modal" role="dialog" aria-modal="true" aria-labelledby="create-title"><button className="icon-button modal-close" onClick={onClose} aria-label={ui("닫기")}><Icon name="close" /></button><span className="section-kicker">A FRESH SPACE</span><h2 id="create-title">{ui("새 캔버스를 열어요.")}</h2><p>{ui("함께 나눌 생각의 이름을 붙여주세요.")}</p><form className="modal-form" onSubmit={submit}><label className="form-field"><span>{ui("캔버스 이름")}</span><input id={`${fieldId}-name`} name="canvas-name" className="plain-input" maxLength={255} placeholder={ui("예: 봄 캠페인 아이디어")} value={form.canvasName} onChange={(e) => setForm({ ...form, canvasName: e.target.value })} required /></label><label className="form-field"><span>{"" + ui("한 줄 설명") + " "}<small>{ui("선택 사항")}</small></span><textarea id={`${fieldId}-description`} name="canvas-description" className="plain-input" rows="3" maxLength={4000} placeholder={ui("어떤 이야기를 나눌까요?")} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label><label className="form-field"><span>{"" + ui("대표 이미지") + " "}<small>{ui("선택 · PNG/JPEG, 5MB 이하, 최대 2048px")}</small></span><input id={`${fieldId}-image`} name="canvas-image" className="plain-input canvas-image-file" type="file" accept="image/png,image/jpeg" onChange={selectImage} />{imagePreview && <div className="canvas-image-upload-preview"><img src={imagePreview} alt={ui("선택한 대표 이미지 미리보기")} /><button className="button button-outline" type="button" onClick={() => { setImageFile(null); setError(''); }}>{ui("이미지 제거")}</button></div>}</label><label className="form-field"><span>{ui("공개 범위")}</span><select id={`${fieldId}-visibility`} name="canvas-visibility" className="plain-input" aria-label={ui("공개 범위")} value={form.visibility} onChange={e => setForm({ ...form, visibility: e.target.value, canvasPassword: e.target.value === "private" ? "" : form.canvasPassword })}><option value="private">{ui("비공개")}</option><option value="public">{ui("공개")}</option></select><small>{ui(form.visibility === "public" ? "로그인한 사용자가 검색하고 참여할 수 있습니다." : "소유자와 초대된 참가자만 검색하고 참여할 수 있습니다.")}</small></label>{form.visibility === "public" && <label className="form-field"><span>{"" + ui("캔버스 비밀번호") + " "}<small>{ui("선택 사항")}</small></span><input id={`${fieldId}-password`} name="canvas-password" className="plain-input" type="password" placeholder={ui("선택 사항 · 캔버스를 한 번 더 보호해요")} value={form.canvasPassword} onChange={(e) => setForm({ ...form, canvasPassword: e.target.value })} /></label>}{error && <div className="form-error">{ui(error)}</div>}<button className="button button-dark button-submit" disabled={busy}>{busy ? ui("캔버스를 만드는 중…") : ui("캔버스 만들기")} <Icon name="arrow" size={17} /></button></form></section></div>;
}

const RELATIVE_UNITS = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
function visitedLabel(at, now = Date.now()) {
  const seconds = Math.round((at - now) / 1000);
  if (Math.abs(seconds) < 60) return ui('방금 전');
  const [unit, size] = RELATIVE_UNITS.find(([, length]) => Math.abs(seconds) >= length);
  try { return new Intl.RelativeTimeFormat(intlLocale(getLocale()), { numeric: 'auto' }).format(Math.round(seconds / size), unit); }
  catch { return new Date(at).toLocaleDateString(); }
}

const LIBRARY_TABS = [
  { id: 'all', label: '전체', title: '함께하는 캔버스', icon: 'grid' },
  { id: 'favorites', label: '즐겨찾기', title: '즐겨찾기', icon: 'star' },
  { id: 'recent', label: '최근 이용', title: '최근 이용한 캔버스', icon: 'clock' },
];
const RECENT_STRIP_LIMIT = 4;

function FavoriteButton({ canvas, active, onToggle }) {
  const name = canvas.canvas_name || ui('이름 없는 캔버스');
  const label = active ? ui('{v0} 즐겨찾기 해제', { v0: name }) : ui('{v0} 즐겨찾기에 추가', { v0: name });
  return <button type="button" className={`canvas-favorite-toggle${active ? ' is-favorite' : ''}`} aria-pressed={active} aria-label={label} title={label} onClick={() => onToggle(canvas.canvas_id)}><Icon name="star" size={15} /></button>;
}

export default function SearchPage() {
  useUiLocale();
  const fieldId = useId();
  const { token, user, logout } = useAuth();
  const shortcuts = useCanvasShortcuts(user?.user_id);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [tab, setTab] = useState('all');
  const [canvases, setCanvases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [notice, setNotice] = useState('');
  const deletedIds = useRef(new Set());
  const load = useCallback(async (name = '') => {
    setLoading(true); setError('');
    try {
      const path = name.trim() ? `/api/canvases/search?name=${encodeURIComponent(name.trim())}` : '/api/canvases';
      const result = await api(path, { token });
      setCanvases(Array.isArray(result) ? result.filter(canvas => !deletedIds.current.has(String(canvas.canvas_id))) : []);
      setSearchedQuery(name.trim());
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate('/login', { replace: true, state: { from: '/search', sessionExpired: true } });
        return;
      }
      setError(err.message);
    }
    finally { setLoading(false); }
  }, [logout, navigate, token]);
  useEffect(() => { load(); }, [load]);
  const search = (event) => { event.preventDefault(); load(query); };
  const created = (canvas) => { setShowCreate(false); navigate(`/canvases/${canvas.canvas_id}`); };

  const { favorites, recent } = shortcuts;
  const byId = useMemo(() => new Map(canvases.map(canvas => [String(canvas.canvas_id), canvas])), [canvases]);
  const visitedAt = useMemo(() => new Map(recent.map(entry => [entry.id, entry.at])), [recent]);
  const favoriteCanvases = useMemo(() => favorites.map(id => byId.get(id)).filter(Boolean), [byId, favorites]);
  const recentCanvases = useMemo(() => recent.map(entry => byId.get(entry.id)).filter(Boolean), [byId, recent]);
  const counts = { all: canvases.length, favorites: favoriteCanvases.length, recent: recentCanvases.length };
  const visible = tab === 'favorites' ? favoriteCanvases : tab === 'recent' ? recentCanvases : canvases;
  const activeTab = LIBRARY_TABS.find(item => item.id === tab);
  const showRecentStrip = tab === 'all' && !searchedQuery && !loading && !error && recentCanvases.length > 0;
  const emptyCopy = searchedQuery && !visible.length && tab === 'all'
    ? [ui('검색 결과가 없어요.'), ui('다른 이름으로 검색하거나 새 캔버스를 만들어보세요.')]
    : tab === 'favorites' ? [ui('즐겨찾기한 캔버스가 없어요.'), ui('카드의 별 아이콘을 눌러 자주 쓰는 캔버스를 모아두세요.')]
    : tab === 'recent' ? [ui('최근 이용한 캔버스가 없어요.'), ui('캔버스를 열면 이곳에 순서대로 모여요.')]
    : [ui('아직 캔버스가 없어요.'), ui('첫 번째 캔버스를 열고 생각을 모아보세요.')];

  return <main className="content-page search-page">
    <div className="page-topline"><span className="section-kicker">YOUR IDEAS, TOGETHER</span><span className="breadcrumbs">{"" + ui("워크스페이스") + " "}<b>/</b>{" " + ui("캔버스 탐색") + ""}</span></div>
    <section className="workspace-page-heading"><div><span className="workspace-heading-icon"><Icon name="grid" size={25}/></span><h1>{ui('캔버스 탐색')}</h1><p>{ui('팀의 생각이 모이는 캔버스를 찾아보세요.')} {ui('새로운 공간을 만들어도 좋아요.')}</p></div><button className="button button-dark" onClick={()=>setShowCreate(true)}><Icon name="plus" size={17}/>{ui('새 캔버스 만들기')}</button></section>
    {showRecentStrip && <section className="recent-canvas-strip" aria-labelledby={`${fieldId}-recent`}>
      <div className="recent-canvas-strip-heading"><h2 id={`${fieldId}-recent`}><Icon name="clock" size={15} />{ui('최근 이용한 캔버스')}</h2><span className="meta-spacer" />{recentCanvases.length > RECENT_STRIP_LIMIT && <button type="button" className="recent-strip-action" onClick={() => setTab('recent')}>{ui('모두 보기')}</button>}<button type="button" className="recent-strip-action" onClick={shortcuts.clearRecent}>{ui('기록 지우기')}</button></div>
      <div className="recent-canvas-list">{recentCanvases.slice(0, RECENT_STRIP_LIMIT).map(canvas => <Link key={canvas.canvas_id} to={`/canvases/${canvas.canvas_id}`} className="recent-canvas-item"><span className="recent-canvas-icon"><Icon name={shortcuts.isFavorite(canvas.canvas_id) ? 'star' : 'grid'} size={15} /></span><span className="recent-canvas-copy"><strong>{canvas.canvas_name || ui('이름 없는 캔버스')}</strong><small>{visitedLabel(visitedAt.get(String(canvas.canvas_id)))}</small></span><Icon name="chevron" size={14} /></Link>)}</div>
    </section>}
    <section className="canvas-library"><div className="library-heading"><div><h2>{"" + ui(activeTab.title) + " "}<span>{visible.length}</span></h2></div><div className="library-actions"><form className="search-field" onSubmit={search}><Icon name="search" size={18} /><input id={`${fieldId}-search`} name="canvas-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={ui("캔버스 이름 검색")} aria-label={ui("캔버스 이름 검색")} /><button type="submit">{ui("검색")}</button></form></div></div>
      <div className="canvas-library-tabs" role="group" aria-label={ui('캔버스 보기')}>{LIBRARY_TABS.map(item => <button key={item.id} type="button" className={`canvas-library-tab${tab === item.id ? ' active' : ''}`} aria-pressed={tab === item.id} onClick={() => setTab(item.id)}><Icon name={item.icon} size={14} />{ui(item.label)}<span>{counts[item.id]}</span></button>)}</div>
      {loading ? <div className="loading-state"><span className="loader" />{" " + ui("캔버스를 불러오고 있어요.") + ""}</div> : error ? <div className="empty-state error-state"><span className="empty-icon"><Icon name="grid" size={23} /></span><h3>{ui("캔버스를 불러오지 못했어요.")}</h3><p>{ui(error)}</p><button className="button button-outline" onClick={() => load(query)}>{ui("다시 시도")}</button></div> : visible.length ? <div className="canvas-grid">{visible.map((canvas, index) => {
        const lastVisit = visitedAt.get(String(canvas.canvas_id));
        return <article className="canvas-library-entry" key={canvas.canvas_id}><Link to={`/canvases/${canvas.canvas_id}`} className="canvas-card"><CanvasPreview index={index} canvas={canvas} token={token} /><div className="canvas-card-copy"><div><h3>{canvas.canvas_name || ui("이름 없는 캔버스")}</h3><p>{canvas.description || ui("함께 아이디어를 만들어가는 공간")}</p></div><span className="round-arrow" aria-hidden="true"><Icon name="arrow" size={17} /></span></div><div className="canvas-card-meta"><Icon name="user" size={14}/><span>{"" + ui("참여자") + " "}{canvas.user_count ?? 0}{ui("명")}</span><span className="canvas-visibility"><Icon name={canvas.visibility === "public" ? "grid" : "lock"} size={11}/>{ui(canvas.visibility === "public" ? "공개" : "비공개")}</span>{lastVisit && <span className="canvas-last-visit" title={new Date(lastVisit).toLocaleString(intlLocale(getLocale()))}><Icon name="clock" size={11} />{visitedLabel(lastVisit)}</span>}<span className="meta-spacer" /><span className="canvas-open-label">{"" + ui("열기") + " "}<Icon name="chevron" size={14} /></span></div></Link><FavoriteButton canvas={canvas} active={shortcuts.isFavorite(canvas.canvas_id)} onToggle={shortcuts.toggleFavorite} /><button type="button" className="canvas-delete-trigger" aria-label={ui("{v0} 삭제", {
  v0: canvas.canvas_name || ui("이름 없는 캔버스")
})} onClick={() => { setNotice(''); setDeleteTarget(canvas); }}><Icon name="trash" size={14} />{ui("삭제")}</button></article>;
      })}</div> : <div className="empty-state"><span className="empty-icon"><Icon name={activeTab.icon} size={23} /></span><h3>{emptyCopy[0]}</h3><p>{emptyCopy[1]}</p>{tab === 'all' ? <button className="button button-dark" onClick={() => setShowCreate(true)}><Icon name="plus" size={17} />{" " + ui("새 캔버스 만들기") + ""}</button> : <button className="button button-outline" onClick={() => setTab('all')}>{ui('전체 캔버스 보기')}</button>}</div>}
    </section>
    <section className="search-bottom-note"><span className="note-icon"><Icon name="sparkle" size={17} /></span><span><strong>{ui("생각을 함께 펼쳐보세요.")}</strong><small>{ui("초대된 멤버들과 같은 캔버스에서 실시간으로 만들 수 있어요.")}</small></span><Icon name="arrow" size={17} /></section>
    {notice && <p role="status" aria-live="polite">{ui(notice)}</p>}
    {deleteTarget && <CanvasDeleteDialog canvas={deleteTarget} token={token} onClose={() => setDeleteTarget(null)} onDeleted={id => {
      deletedIds.current.add(String(id));
      shortcuts.forget(id);
      setCanvases(current => current.filter(canvas => String(canvas.canvas_id) !== String(id)));
      setDeleteTarget(null); setNotice('캔버스를 삭제했습니다.');
    }} />}
    {showCreate && <CreateCanvasDialog onClose={() => setShowCreate(false)} onCreated={created} />}
  </main>;
}
