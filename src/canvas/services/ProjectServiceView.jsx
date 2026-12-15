import ServicePanel, { useServiceWidth } from './ServicePanel.jsx';
import { useEffect, useId, useMemo, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import UserAvatar from '../../components/account/UserAvatar.jsx';
import GroupManagementControls from '../permissions/GroupManagementControls.jsx';
import GroupPermissionsControls from '../permissions/GroupPermissionsControls.jsx';
import ParticipantRoleControls from '../permissions/ParticipantRoleControls.jsx';
import { createId } from '../canvasIds.js';
import { useProjectStore } from '../projects/projectStore.js';
import {
  ISSUE_TYPES,
  PRIORITIES,
  closeSprint,
  newIssue,
  projectIssues,
  reorderIssue,
  sprintReport,
  statusPatch,
  timelineModel,
} from '../projects/projectModel.js';
import './project-service.css';

const PRIORITY_LABELS = { critical: '긴급', high: '높음', medium: '보통', low: '낮음' };
const EDITABLE_FIELDS = [
  'title', 'text', 'projectIssueType', 'projectStatus', 'projectAssignee',
  'projectPriority', 'projectStart', 'projectDue', 'projectParent',
  'projectDependencies', 'projectSprint', 'projectPoints',
];

const todayIso = () => new Date().toISOString().slice(0, 10);
const laterIso = (days = 13) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

const NAV_ITEMS = [
  { id: 'dashboard', label: '대시보드', icon: 'chart' },
  { id: 'kanban', label: '칸반 보드', icon: 'grid' },
  { id: 'schedule', label: '일정 · 로드맵', icon: 'clock' },
  { id: 'backlog', label: '이슈 · 백로그', icon: 'table' },
  { id: 'groups', label: '그룹 관리', icon: 'layers' },
  { id: 'users', label: '사용자 관리', icon: 'user' },
];

function IssueModal({ board, boardId, issue, issues, actions, onClose, readOnly = false, initialSprint = '', initialStatus = 'todo' }) {
  useUiLocale();
  const fieldId = useId();
  const initial = useMemo(
    () => issue || { ...newIssue(boardId), projectSprint: initialSprint, projectStatus: initialStatus, title: '' },
    [issue?.id, boardId, initialSprint, initialStatus],
  );
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const change = (key, value) => setDraft(cur => ({ ...cur, [key]: value }));

  const save = event => {
    event.preventDefault();
    try {
      const patch = {};
      for (const field of EDITABLE_FIELDS) {
        if (JSON.stringify(draft[field]) !== JSON.stringify(initial[field])) patch[field] = draft[field];
      }
      if (!draft.title.trim()) throw new Error('작업 제목을 입력해주세요.');
      if (draft.projectIssueType === 'Epic') patch.projectParent = '';
      if (Object.hasOwn(patch, 'projectStatus')) {
        Object.assign(patch, statusPatch(board, initial, draft.projectStatus, actions.admin()));
      }
      if (issue) {
        if (!actions.patch(issue.id, patch)) throw new Error('작업을 저장하지 못했습니다. 권한과 연결 상태를 확인해주세요.');
      } else {
        const payload = {
          ...draft,
          ...patch,
          ...(patch.projectRequestedStatus ? { projectStatus: initial.projectStatus } : {}),
        };
        if (!actions.create(boardId, payload)) throw new Error('작업을 생성하지 못했습니다.');
      }
      onClose();
    } catch (err) {
      setError(ui(err.message));
    }
  };

  return (
    <div className="jira-modal-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="jira-modal-card" onSubmit={save} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
        <header className="jira-modal-header">
          <div>
            <span className="jira-modal-kicker">{board.title}</span>
            <h3>{ui(issue ? '이슈 상세 편집' : '새 이슈 생성')}</h3>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label={ui('닫기')}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <fieldset disabled={readOnly} className="jira-modal-fields">
          <label>
            <span>{ui('제목')}</span>
            <input
              id={`${fieldId}-title`}
              name="jira-issue-title"
              required
              autoFocus
              maxLength={300}
              placeholder={ui('예: 로그인 API 성능 개선')}
              value={draft.title}
              onChange={e => change('title', e.target.value)}
            />
          </label>
          <div className="jira-form-row">
            <label>
              <span>{ui('유형')}</span>
              <select id={`${fieldId}-type`} value={draft.projectIssueType} onChange={e => change('projectIssueType', e.target.value)}>
                {ISSUE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label>
              <span>{ui('우선순위')}</span>
              <select id={`${fieldId}-priority`} value={draft.projectPriority} onChange={e => change('projectPriority', e.target.value)}>
                {PRIORITIES.map(p => <option key={p} value={p}>{ui(PRIORITY_LABELS[p])}</option>)}
              </select>
            </label>
            <label>
              <span>{ui('상태')}</span>
              <select id={`${fieldId}-status`} value={draft.projectStatus} onChange={e => change('projectStatus', e.target.value)}>
                {board.projectConfig.statuses.map(s => (
                  <option key={s.id} value={s.id}>{s.label}{s.approval ? ` · ${ui('승인 필요')}` : ''}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            <span>{ui('설명')}</span>
            <textarea
              id={`${fieldId}-desc`}
              rows={4}
              maxLength={20000}
              placeholder={ui('작업 배경, 완료 조건 등을 작성하세요.')}
              value={draft.text}
              onChange={e => change('text', e.target.value)}
            />
          </label>
          <div className="jira-form-row">
            <label>
              <span>{ui('담당자')}</span>
              <input
                id={`${fieldId}-assignee`}
                maxLength={160}
                list={`jira-people-${boardId}`}
                placeholder={ui('닉네임#태그')}
                value={draft.projectAssignee}
                onChange={e => change('projectAssignee', e.target.value)}
              />
              <datalist id={`jira-people-${boardId}`}>
                {actions.people().map(name => <option key={name} value={name} />)}
              </datalist>
            </label>
            <label>
              <span>{ui('스토리 포인트')}</span>
              <input
                id={`${fieldId}-points`}
                type="number"
                min="0"
                max="1000"
                step="1"
                value={draft.projectPoints}
                onChange={e => change('projectPoints', Number(e.target.value))}
              />
            </label>
          </div>
          <div className="jira-form-row">
            <label>
              <span>{ui('시작일')}</span>
              <input id={`${fieldId}-start`} type="date" value={draft.projectStart} onChange={e => change('projectStart', e.target.value)} />
            </label>
            <label>
              <span>{ui('마감일')}</span>
              <input id={`${fieldId}-due`} type="date" min={draft.projectStart || undefined} value={draft.projectDue} onChange={e => change('projectDue', e.target.value)} />
            </label>
          </div>
          <div className="jira-form-row">
            <label>
              <span>{ui('상위 작업')}</span>
              <select
                id={`${fieldId}-parent`}
                value={draft.projectParent}
                disabled={draft.projectIssueType === 'Epic'}
                onChange={e => change('projectParent', e.target.value)}
              >
                <option value="">{ui('없음')}</option>
                {issues.filter(i => i.id !== issue?.id && i.projectIssueType !== 'Sub-task').map(i => (
                  <option key={i.id} value={i.id}>{i.projectIssueType} · {i.title}</option>
                ))}
              </select>
            </label>
            <label>
              <span>{ui('스프린트')}</span>
              <select id={`${fieldId}-sprint`} value={draft.projectSprint} onChange={e => change('projectSprint', e.target.value)}>
                <option value="">{ui('백로그')}</option>
                {board.projectConfig.sprints.filter(s => s.state !== 'closed' || s.id === draft.projectSprint).map(s => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
            </label>
          </div>
          {issues.length > 1 && (
            <fieldset className="jira-dep-fieldset">
              <legend>{ui('선행 작업')}</legend>
              <div className="jira-dep-grid">
                {issues.filter(i => i.id !== issue?.id).map(i => (
                  <label key={i.id}>
                    <input
                      name={`dep-${i.id}`}
                      type="checkbox"
                      checked={draft.projectDependencies.includes(i.id)}
                      onChange={e => change(
                        'projectDependencies',
                        e.target.checked
                          ? [...draft.projectDependencies, i.id]
                          : draft.projectDependencies.filter(id => id !== i.id),
                      )}
                    />
                    <span>{i.title}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </fieldset>
        {error && <p className="jira-error-banner" role="alert">{error}</p>}
        <footer className="jira-modal-footer">
          {issue && !readOnly && (
            <button
              type="button"
              className="jira-btn is-danger"
              onClick={() => {
                try {
                  if (window.confirm(ui('이 작업과 하위 작업을 삭제할까요?')) && actions.remove(issue.id)) onClose();
                } catch (err) {
                  setError(ui(err.message));
                }
              }}
            >
              {ui('삭제')}
            </button>
          )}
          <div className="jira-modal-footer-right">
            <button type="button" className="jira-btn" onClick={onClose}>{ui('취소')}</button>
            {!readOnly && <button type="submit" className="jira-btn is-primary">{ui('저장')}</button>}
          </div>
        </footer>
      </form>
    </div>
  );
}

function WorkflowModal({ board, issues, save, onClose }) {
  useUiLocale();
  const [statuses, setStatuses] = useState(board.projectConfig.statuses);
  const [error, setError] = useState('');
  return (
    <div className="jira-modal-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <form
        className="jira-modal-card"
        onSubmit={e => {
          e.preventDefault();
          try {
            if (save({ ...board.projectConfig, statuses }) === false) throw new Error('설정을 저장하지 못했습니다.');
            onClose();
          } catch (err) {
            setError(ui(err.message));
          }
        }}
      >
        <header className="jira-modal-header">
          <div>
            <span className="jira-modal-kicker">{board.title}</span>
            <h3>{ui('워크플로 컬럼 관리')}</h3>
          </div>
          <button type="button" className="icon-button" onClick={onClose}><Icon name="close" size={16} /></button>
        </header>
        <div className="jira-modal-fields">
          <p className="jira-hint">{ui('승인이 필요한 상태는 관리자가 승인한 뒤 적용됩니다. To Do와 Done은 유지됩니다.')}</p>
          {statuses.map((s, idx) => (
            <div className="jira-workflow-row" key={s.id}>
              <input
                name={`workflow-label-${s.id}`}
                value={s.label}
                maxLength={80}
                required
                onChange={e => setStatuses(statuses.map(v => (v.id === s.id ? { ...v, label: e.target.value } : v)))}
              />
              <label className="jira-workflow-approval">
                <input
                  name={`workflow-approval-${s.id}`}
                  type="checkbox"
                  checked={s.approval}
                  onChange={e => setStatuses(statuses.map(v => (v.id === s.id ? { ...v, approval: e.target.checked } : v)))}
                />
                <span>{ui('승인')}</span>
              </label>
              <button
                type="button"
                className="jira-btn"
                disabled={idx === 0}
                onClick={() => {
                  const next = [...statuses];
                  [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                  setStatuses(next);
                }}
              >↑</button>
              <button
                type="button"
                className="jira-btn is-danger"
                disabled={['todo', 'done'].includes(s.id) || issues.some(i => i.projectStatus === s.id || i.projectRequestedStatus === s.id)}
                onClick={() => setStatuses(statuses.filter(v => v.id !== s.id))}
              >{ui('삭제')}</button>
            </div>
          ))}
          <button
            type="button"
            className="jira-btn"
            disabled={statuses.length >= 12}
            onClick={() => setStatuses([...statuses, { id: createId(), label: ui('새 상태'), approval: false }])}
          >
            ＋ {ui('상태 추가')}
          </button>
        </div>
        {error && <p className="jira-error-banner" role="alert">{error}</p>}
        <footer className="jira-modal-footer">
          <div className="jira-modal-footer-right">
            <button type="button" className="jira-btn" onClick={onClose}>{ui('취소')}</button>
            <button type="submit" className="jira-btn is-primary">{ui('저장')}</button>
          </div>
        </footer>
      </form>
    </div>
  );
}

function ScheduleModal({ kind, existing, save, onClose }) {
  useUiLocale();
  const [title, setTitle] = useState(existing?.title || '');
  const [start, setStart] = useState(existing?.start || existing?.date || todayIso());
  const [end, setEnd] = useState(existing?.end || laterIso());
  const [goal, setGoal] = useState(existing?.goal || '');
  const [error, setError] = useState('');
  return (
    <div className="jira-modal-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <form
        className="jira-modal-card"
        onSubmit={e => {
          e.preventDefault();
          try {
            const payload = kind === 'sprint'
              ? { id: existing?.id || createId(), title, start, end, goal, state: existing?.state || 'planned' }
              : { id: existing?.id || createId(), title, date: start };
            if (save(payload) === false) throw new Error('일정을 저장하지 못했습니다.');
            onClose();
          } catch (err) {
            setError(ui(err.message));
          }
        }}
      >
        <header className="jira-modal-header">
          <h3>{ui(existing ? '일정 편집' : kind === 'sprint' ? '스프린트 생성' : '마일스톤 생성')}</h3>
          <button type="button" className="icon-button" onClick={onClose}><Icon name="close" size={16} /></button>
        </header>
        <div className="jira-modal-fields">
          <label>
            <span>{ui('이름')}</span>
            <input name="schedule-title" required autoFocus maxLength={160} value={title} onChange={e => setTitle(e.target.value)} />
          </label>
          <div className="jira-form-row">
            <label>
              <span>{ui(kind === 'sprint' ? '시작일' : '날짜')}</span>
              <input name="schedule-start" required type="date" value={start} onChange={e => setStart(e.target.value)} />
            </label>
            {kind === 'sprint' && (
              <label>
                <span>{ui('종료일')}</span>
                <input name="schedule-end" required type="date" min={start} value={end} onChange={e => setEnd(e.target.value)} />
              </label>
            )}
          </div>
          {kind === 'sprint' && (
            <label>
              <span>{ui('스프린트 목표')}</span>
              <textarea name="schedule-goal" rows={3} maxLength={2000} value={goal} onChange={e => setGoal(e.target.value)} />
            </label>
          )}
        </div>
        {error && <p className="jira-error-banner" role="alert">{error}</p>}
        <footer className="jira-modal-footer">
          <div className="jira-modal-footer-right">
            <button type="button" className="jira-btn" onClick={onClose}>{ui('취소')}</button>
            <button type="submit" className="jira-btn is-primary">{ui(existing ? '저장' : '생성')}</button>
          </div>
        </footer>
      </form>
    </div>
  );
}

function MonthlyCalendar({ issues, milestones, onEditIssue }) {
  useUiLocale();
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const cells = useMemo(() => {
    const first = new Date(Date.UTC(cursor.year, cursor.month, 1));
    const startWeekday = first.getUTCDay();
    const gridStart = new Date(Date.UTC(cursor.year, cursor.month, 1 - startWeekday));
    const days = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getTime() + i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      days.push({
        iso,
        day: d.getUTCDate(),
        inMonth: d.getUTCMonth() === cursor.month,
        isToday: iso === todayIso(),
        milestones: milestones.filter(m => m.date === iso),
        issues: issues.filter(issue => {
          const s = issue.projectStart || issue.projectDue;
          const e = issue.projectDue || issue.projectStart;
          return s && e && iso >= s && iso <= e;
        }),
      });
    }
    return days;
  }, [cursor, issues, milestones]);

  const shiftMonth = delta => {
    setCursor(cur => {
      const next = new Date(Date.UTC(cur.year, cur.month + delta, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() };
    });
  };

  return (
    <div className="jira-calendar">
      <div className="jira-calendar-head">
        <button type="button" className="jira-btn" onClick={() => shiftMonth(-1)}>←</button>
        <strong>{cursor.year}. {String(cursor.month + 1).padStart(2, '0')}</strong>
        <button type="button" className="jira-btn" onClick={() => shiftMonth(1)}>→</button>
        <button
          type="button"
          className="jira-btn"
          onClick={() => {
            const now = new Date();
            setCursor({ year: now.getFullYear(), month: now.getMonth() });
          }}
        >{ui('오늘')}</button>
      </div>
      <div className="jira-calendar-weekdays">
        {['일', '월', '화', '수', '목', '금', '토'].map(d => <span key={d}>{ui(d)}</span>)}
      </div>
      <div className="jira-calendar-grid">
        {cells.map(cell => (
          <div key={cell.iso} className={`jira-calendar-cell${cell.inMonth ? '' : ' is-outside'}${cell.isToday ? ' is-today' : ''}`}>
            <span className="jira-calendar-day">{cell.day}</span>
            <div className="jira-calendar-events">
              {cell.milestones.map(m => (
                <div key={m.id} className="jira-cal-milestone" title={`${m.title} (${m.date})`}>◆ {m.title}</div>
              ))}
              {cell.issues.slice(0, 3).map(issue => (
                <button
                  key={issue.id}
                  type="button"
                  className={`jira-cal-issue priority-${issue.projectPriority}`}
                  title={`${issue.projectIssueType}: ${issue.title}`}
                  onClick={() => onEditIssue(issue.id)}
                >
                  {issue.title}
                </button>
              ))}
              {cell.issues.length > 3 && <small>+{cell.issues.length - 3}</small>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Jira-inspired full project management service built directly on the canvas's
 * project boards/issues (`kind: 'project'`), canvas permission groups, and
 * canvas participants — synchronized bidirectionally with the Canvas.
 */
export default function ProjectServiceView({
  initialBoardId = null,
  settings,
  settingsPending,
  participants,
  onlineParticipants,
  token,
  canWriteCanvas,
  onUpdateSettings,
  onRequestSettings,
  onAddParticipant,
  onRemoveParticipant,
  onCreateBoardOnCanvas,
  onInsertUserGroupOnCanvas,
  onFocusCanvasObject,
}) {
  useUiLocale();
  const fieldId = useId();
  const { records, actions } = useProjectStore();

  const boards = useMemo(
    () => Object.entries(records || {})
      .filter(([, item]) => item?.kind === 'project' && item.projectType === 'board')
      .map(([id, item]) => ({ id, ...item }))
      .sort((a, b) => (a.title || '').localeCompare(b.title || '') || a.id.localeCompare(b.id)),
    [records],
  );

  const [layoutRef, width] = useServiceWidth();
  const compact = width < 800;
  const [drawer, setDrawer] = useState('');
  useEffect(() => { setDrawer(''); }, [compact]);
  const [selectedBoardId, setSelectedBoardId] = useState(initialBoardId || boards[0]?.id || '');
  const [nav, setNav] = useState('dashboard');
  const [scheduleMode, setScheduleMode] = useState('timeline');
  const [search, setSearch] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sprintFilter, setSprintFilter] = useState('');
  const [editingIssue, setEditingIssue] = useState(null); // null | { mode: 'new', status } | { mode: 'edit', id }
  const [dialog, setDialog] = useState(''); // '' | 'workflow' | 'sprint' | 'milestone'
  const [scheduleDraft, setScheduleDraft] = useState(null);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [inviteNick, setInviteNick] = useState('');
  const [inviteTag, setInviteTag] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialBoardId && boards.some(b => b.id === initialBoardId)) {
      setSelectedBoardId(initialBoardId);
    }
  }, [initialBoardId, boards]);

  useEffect(() => {
    if ((!selectedBoardId || !records[selectedBoardId]) && boards.length > 0) {
      setSelectedBoardId(boards[0].id);
    }
  }, [selectedBoardId, boards, records]);

  const activeBoard = boards.find(b => b.id === selectedBoardId) || boards[0] || null;
  const activeBoardId = activeBoard?.id || '';
  const allBoardIssues = useMemo(
    () => (activeBoardId ? projectIssues(records, activeBoardId) : []),
    [records, activeBoardId],
  );

  const canManageBoard = Boolean(activeBoardId && actions?.canWrite(activeBoardId));
  const isAdmin = Boolean(actions?.admin());

  const safe = fn => {
    try {
      setError('');
      const res = fn();
      if (res === false) throw new Error('변경사항을 저장하지 못했습니다. 권한과 연결 상태를 확인해주세요.');
      return res;
    } catch (err) {
      setError(ui(err.message));
      return false;
    }
  };

  const saveConfig = nextConfig => safe(() => actions.patch(activeBoardId, { projectConfig: nextConfig }));
  const moveIssue = (issue, statusId) => safe(() => actions.patch(issue.id, statusPatch(activeBoard, issue, statusId, isAdmin)));

  const filteredIssues = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allBoardIssues.filter(issue => {
      if (q && !`${issue.title} ${issue.text} ${issue.projectIssueType} ${issue.projectAssignee}`.toLowerCase().includes(q)) return false;
      if (assigneeFilter && issue.projectAssignee !== assigneeFilter) return false;
      if (typeFilter && issue.projectIssueType !== typeFilter) return false;
      if (priorityFilter && issue.projectPriority !== priorityFilter) return false;
      if (sprintFilter && issue.projectSprint !== sprintFilter) return false;
      return true;
    });
  }, [allBoardIssues, search, assigneeFilter, typeFilter, priorityFilter, sprintFilter]);

  const metrics = useMemo(() => {
    const total = allBoardIssues.length;
    const done = allBoardIssues.filter(i => i.projectStatus === 'done').length;
    const inProgress = allBoardIssues.filter(i => i.projectStatus !== 'todo' && i.projectStatus !== 'done').length;
    const overdue = allBoardIssues.filter(i => i.projectDue && i.projectDue < todayIso() && i.projectStatus !== 'done');
    const totalPoints = allBoardIssues.reduce((sum, i) => sum + (i.projectPoints || 0), 0);
    const donePoints = allBoardIssues.filter(i => i.projectStatus === 'done').reduce((sum, i) => sum + (i.projectPoints || 0), 0);
    const byStatus = (activeBoard?.projectConfig?.statuses || []).map(status => ({
      ...status,
      count: allBoardIssues.filter(i => i.projectStatus === status.id).length,
    }));
    const byPriority = PRIORITIES.map(p => ({
      id: p,
      label: PRIORITY_LABELS[p],
      count: allBoardIssues.filter(i => i.projectPriority === p).length,
    }));
    const workloadMap = new Map();
    for (const issue of allBoardIssues) {
      const who = issue.projectAssignee || ui('미할당');
      const cur = workloadMap.get(who) || { name: who, total: 0, done: 0, points: 0 };
      cur.total += 1;
      if (issue.projectStatus === 'done') cur.done += 1;
      cur.points += issue.projectPoints || 0;
      workloadMap.set(who, cur);
    }
    const workload = [...workloadMap.values()].sort((a, b) => b.total - a.total);
    const activeSprint = activeBoard?.projectConfig?.sprints?.find(s => s.state === 'active') || null;
    const activeSprintStats = activeSprint ? sprintReport(allBoardIssues, activeSprint.id) : null;
    return { total, done, inProgress, overdue, totalPoints, donePoints, byStatus, byPriority, workload, activeSprint, activeSprintStats };
  }, [allBoardIssues, activeBoard]);

  const handleCreateBoard = event => {
    event.preventDefault();
    const title = newBoardTitle.trim() || ui('새 프로젝트');
    const createdId = onCreateBoardOnCanvas?.(title);
    if (createdId) {
      setSelectedBoardId(createdId);
      setDrawer('');
      setNav('dashboard');
      setNewBoardTitle('');
      setCreatingBoard(false);
    }
  };

  const timelineInfo = useMemo(() => {
    if (!activeBoard) return null;
    const rows = filteredIssues
      .filter(i => i.projectStart || i.projectDue)
      .sort((a, b) => (a.projectStart || a.projectDue).localeCompare(b.projectStart || b.projectDue));
    const model = timelineModel(filteredIssues, activeBoard.projectConfig.milestones || []);
    return { rows, model };
  }, [activeBoard, filteredIssues]);

  const inviteValid = inviteNick.trim() && /^\d+$/.test(inviteTag) && Number.isSafeInteger(Number(inviteTag));

  const renderIssueCard = issue => {
    const canDrag = actions.canWrite(issue.id) && !issue.locked;
    return (
      <article
        key={issue.id}
        className={`jira-card priority-${issue.projectPriority}`}
        draggable={canDrag}
        onDragStart={e => {
          e.stopPropagation();
          e.dataTransfer.setData('application/x-frelog-project', JSON.stringify({ board: activeBoardId, id: issue.id }));
          e.dataTransfer.effectAllowed = 'move';
        }}
      >
        <div className="jira-card-top">
          <span className={`jira-type-badge type-${issue.projectIssueType.toLowerCase()}`}>{issue.projectIssueType}</span>
          <span className={`jira-priority-pill priority-${issue.projectPriority}`}>{ui(PRIORITY_LABELS[issue.projectPriority])}</span>
          {issue.projectRequestedStatus && <span className="jira-approval-tag">{ui('승인 대기')}</span>}
          <button
            type="button"
            className="jira-card-canvas-btn"
            title={ui('캔버스에서 이 작업 보기')}
            onClick={() => onFocusCanvasObject?.(issue.id)}
          >
            <Icon name="grid" size={11} />
          </button>
        </div>
        <button type="button" className="jira-card-title" onClick={() => setEditingIssue({ mode: 'edit', id: issue.id })}>
          {issue.title}
        </button>
        {issue.projectParent && (
          <small className="jira-card-parent">
            ↳ {records[issue.projectParent]?.title || ui('삭제된 작업')}
          </small>
        )}
        <footer className="jira-card-foot">
          <span className="jira-card-assignee">{issue.projectAssignee || ui('미할당')}</span>
          <div className="jira-card-meta">
            {issue.projectDue && (
              <span className={issue.projectDue < todayIso() && issue.projectStatus !== 'done' ? 'is-overdue' : ''}>
                {issue.projectDue}
              </span>
            )}
            <span className="jira-sp-badge">{issue.projectPoints} SP</span>
          </div>
        </footer>
        {issue.projectRequestedStatus && canManageBoard && isAdmin && (
          <div className="jira-approval-bar">
            <small>→ {activeBoard.projectConfig.statuses.find(s => s.id === issue.projectRequestedStatus)?.label}</small>
            <button type="button" onClick={() => safe(() => actions.patch(issue.id, { projectStatus: issue.projectRequestedStatus, projectRequestedStatus: '' }))}>
              {ui('승인')}
            </button>
            <button type="button" onClick={() => safe(() => actions.patch(issue.id, { projectRequestedStatus: '' }))}>
              {ui('반려')}
            </button>
          </div>
        )}
      </article>
    );
  };

  return (
    <div ref={layoutRef} className="jira-service-layout" data-testid="project-service-view">
      {/* Left Jira-inspired Project Sidebar */}
      <ServicePanel compact={compact} open={!compact || drawer === 'projects'}
        onDismiss={() => setDrawer('')} className="jira-sidebar" label={ui('프로젝트 탐색')}>
        <div className="jira-sidebar-board-section">
          <div className="jira-sidebar-heading">
            <span>{ui('프로젝트 보드')}</span>
            {canWriteCanvas && (
              <button
                type="button"
                className="jira-sidebar-add-btn"
                title={ui('새 프로젝트 보드 생성 (캔버스에 자동 추가)')}
                onClick={() => setCreatingBoard(v => !v)}
              >
                <Icon name="plus" size={13} />
              </button>
            )}
          </div>

          {creatingBoard && (
            <form className="jira-new-board-form" onSubmit={handleCreateBoard}>
              <input
                id={`${fieldId}-new-board`}
                name="jira-new-board"
                autoFocus
                maxLength={120}
                placeholder={ui('새 프로젝트 이름')}
                value={newBoardTitle}
                onChange={e => setNewBoardTitle(e.target.value)}
              />
              <button type="submit" className="jira-btn is-primary">{ui('생성')}</button>
            </form>
          )}

          <div className="jira-board-list">
            {boards.map(board => {
              const count = projectIssues(records, board.id).length;
              const selected = board.id === activeBoardId;
              return (
                <div key={board.id} className={`jira-board-item${selected ? ' is-active' : ''}`}>
                  <button type="button" className="jira-board-select" onClick={() => {
                    setSelectedBoardId(board.id);
                    if (nav === 'groups' || nav === 'users') setNav('dashboard');
                    setDrawer('');
                  }}>
                    <span className="jira-board-avatar">{(board.title || 'P').slice(0, 1).toUpperCase()}</span>
                    <span className="jira-board-name">{board.title}</span>
                    <small>{count}</small>
                  </button>
                  <button
                    type="button"
                    className="jira-board-jump"
                    title={ui('캔버스에서 이 보드 위치로 이동')}
                    onClick={() => onFocusCanvasObject?.(board.id)}
                  >
                    <Icon name="arrow" size={12} />
                  </button>
                </div>
              );
            })}
            {!boards.length && (
              <p className="jira-sidebar-empty">{ui('캔버스에 아직 프로젝트 보드가 없습니다.')}</p>
            )}
          </div>
        </div>

        <nav className="jira-nav" aria-label={ui('프로젝트 메뉴')}>
          <div className="jira-sidebar-heading"><span>{ui('기획 · 관리')}</span></div>
          {NAV_ITEMS.map(item => (
            <button
              key={item.id}
              type="button"
              className={`jira-nav-item${nav === item.id ? ' is-active' : ''}`}
              aria-current={nav === item.id ? 'page' : undefined}
              onClick={() => { setNav(item.id); setDrawer(''); }}
            >
              <Icon name={item.icon} size={15} />
              <span>{ui(item.label)}</span>
              {item.id === 'groups' && <small>{Object.keys(settings?.groups || {}).length}</small>}
              {item.id === 'users' && <small>{(settings?.participants || participants || []).length}</small>}
            </button>
          ))}
        </nav>

        <div className="jira-sidebar-foot">
          {activeBoard && (
            <button type="button" className="jira-canvas-bridge-btn" onClick={() => onFocusCanvasObject?.(activeBoard.id)}>
              <Icon name="grid" size={14} />
              <span>{ui('캔버스에서 보드 보기')}</span>
            </button>
          )}
        </div>
      </ServicePanel>

      {/* Main Content */}
      <main className="jira-main">
        {compact && (
          <button type="button" className="jira-mobile-nav" onClick={() => setDrawer('projects')}>
            <Icon name="table" size={16} />
            <span>{activeBoard?.title || ui('프로젝트 보드')}</span>
            <strong>{ui(NAV_ITEMS.find(item => item.id === nav)?.label || '프로젝트')}</strong>
            <Icon name="chevron" size={14} />
          </button>
        )}
        {error && <div className="jira-error-banner" role="alert">{error}</div>}

        {/* Group Management View (uses existing canvas GroupManagement + GroupPermissions) */}
        {nav === 'groups' ? (
          <div className="jira-page-scroll">
            <header className="jira-page-header">
              <div>
                <span className="jira-breadcrumb">{ui('프로젝트 관리')} / {ui('그룹 관리')}</span>
                <h2>{ui('캔버스 그룹 및 권한 관리')}</h2>
                <p>{ui('여기서 설정한 그룹과 읽기·쓰기·실행·생성·삭제 권한은 캔버스 전체와 채널·IDE에 즉시 반영됩니다.')}</p>
              </div>
              {canWriteCanvas && (
                <button type="button" className="jira-btn is-primary" onClick={() => onInsertUserGroupOnCanvas?.()}>
                  <Icon name="user" size={14} />
                  <span>{ui('캔버스에 사용자 그룹 배치')}</span>
                </button>
              )}
            </header>

            <div className="jira-settings-grid">
              <div className="jira-card-panel">
                {settings?.can_manage ? (
                  <GroupManagementControls settings={settings} pending={settingsPending} onRequest={onRequestSettings} />
                ) : (
                  <div className="jira-readonly-groups">
                    <h3>{ui('등록된 그룹')} ({Object.keys(settings?.groups || {}).length})</h3>
                    <div className="jira-group-chips">
                      {Object.entries(settings?.groups || {}).map(([g, members]) => (
                        <div key={g} className="jira-group-summary-card">
                          <strong>{g}</strong>
                          <span>{(members || []).length} {ui('멤버')}</span>
                        </div>
                      ))}
                    </div>
                    <p className="jira-hint">{ui('그룹 생성·편집 및 권한 변경은 캔버스 관리자만 수행할 수 있습니다.')}</p>
                  </div>
                )}
              </div>
              <div className="jira-card-panel">
                <GroupPermissionsControls settings={settings} pending={settingsPending} onUpdate={onUpdateSettings} />
              </div>
            </div>
          </div>
        ) : nav === 'users' ? (
          <div className="jira-page-scroll">
            <header className="jira-page-header">
              <div>
                <span className="jira-breadcrumb">{ui('프로젝트 관리')} / {ui('사용자 관리')}</span>
                <h2>{ui('참여자 및 역할 관리')}</h2>
                <p>{ui('캔버스 참여자를 초대·제외하고 그룹별 역할을 관리합니다. 변경 사항은 실시간으로 동기화됩니다.')}</p>
              </div>
              {canWriteCanvas && (
                <button type="button" className="jira-btn is-primary" onClick={() => onInsertUserGroupOnCanvas?.()}>
                  <Icon name="user" size={14} />
                  <span>{ui('캔버스에 사용자 그룹 배치')}</span>
                </button>
              )}
            </header>

            <div className="jira-kpi-row">
              <div className="jira-kpi-card">
                <span>{ui('전체 참여자')}</span>
                <strong>{(settings?.participants || participants || []).length}</strong>
              </div>
              <div className="jira-kpi-card">
                <span>{ui('현재 접속 중')}</span>
                <strong>{(onlineParticipants || []).length}</strong>
              </div>
              <div className="jira-kpi-card">
                <span>{ui('권한 그룹')}</span>
                <strong>{Object.keys(settings?.groups || {}).length}</strong>
              </div>
            </div>

            {settings?.can_manage && (
              <div className="jira-card-panel">
                <h3>{ui('새 참여자 초대')}</h3>
                <form
                  className="jira-invite-form"
                  onSubmit={e => {
                    e.preventDefault();
                    if (settingsPending || !inviteValid) return;
                    onAddParticipant?.(inviteNick.trim(), Number(inviteTag));
                    setInviteNick('');
                    setInviteTag('');
                  }}
                >
                  <input
                    id={`${fieldId}-invite-nick`}
                    placeholder={ui('닉네임')}
                    value={inviteNick}
                    onChange={e => setInviteNick(e.target.value)}
                  />
                  <input
                    id={`${fieldId}-invite-tag`}
                    inputMode="numeric"
                    placeholder={ui('태그 번호')}
                    value={inviteTag}
                    onChange={e => setInviteTag(e.target.value)}
                  />
                  <button type="submit" className="jira-btn is-primary" disabled={settingsPending || !inviteValid}>
                    {ui('참여자 추가')}
                  </button>
                </form>
              </div>
            )}

            <div className="jira-card-panel">
              {settings?.can_manage ? (
                <ParticipantRoleControls
                  settings={settings}
                  pending={settingsPending}
                  onRequest={onRequestSettings}
                  onRemoveParticipant={onRemoveParticipant}
                />
              ) : (
                <div className="jira-member-table">
                  <h3>{ui('참여자 목록')}</h3>
                  <div className="jira-member-grid">
                    {(settings?.participants || participants || []).map(person => (
                      <div key={`${person.nickname}-${person.tag_number}`} className="jira-member-row-card">
                        <UserAvatar user={person} token={token} className="avatar-small" />
                        <div>
                          <strong>{person.nickname}#{person.tag_number}</strong>
                          <small>
                            {(onlineParticipants || []).some(p => p.nickname === person.nickname && p.tag_number === person.tag_number)
                              ? ui('온라인')
                              : ui('오프라인')}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : !activeBoard ? (
          <div className="jira-empty-state">
            <div className="jira-empty-icon"><Icon name="table" size={32} /></div>
            <h2>{ui('첫 프로젝트 보드를 만들어보세요')}</h2>
            <p>{ui('생성한 프로젝트 보드와 이슈는 캔버스 객체로 저장되어 캔버스와 프로젝트 화면 어디서든 함께 편집할 수 있습니다.')}</p>
            {canWriteCanvas && (
              <button
                type="button"
                className="jira-btn is-primary"
                onClick={() => {
                  const id = onCreateBoardOnCanvas?.(ui('메인 프로젝트'));
                  if (id) setSelectedBoardId(id);
                }}
              >
                ＋ {ui('프로젝트 보드 생성')}
              </button>
            )}
          </div>
        ) : (
          <div className="jira-page-scroll">
            <header className="jira-page-header">
              <div>
                <span className="jira-breadcrumb">{ui('프로젝트')} / {activeBoard.title}</span>
                <h2>{ui(NAV_ITEMS.find(n => n.id === nav)?.label || '프로젝트')}</h2>
              </div>
              <div className="jira-header-actions">
                {canManageBoard && (
                  <>
                    <button
                      type="button"
                      className="jira-btn is-primary"
                      onClick={() => setEditingIssue({ mode: 'new', status: 'todo' })}
                    >
                      ＋ {ui('이슈 생성')}
                    </button>
                    <button type="button" className="jira-btn" onClick={() => setDialog('workflow')}>
                      {ui('워크플로')}
                    </button>
                    <button
                      type="button"
                      className="jira-btn"
                      onClick={() => { setScheduleDraft(null); setDialog('sprint'); }}
                    >
                      {ui('스프린트')}
                    </button>
                    <button
                      type="button"
                      className="jira-btn"
                      onClick={() => { setScheduleDraft(null); setDialog('milestone'); }}
                    >
                      {ui('마일스톤')}
                    </button>
                  </>
                )}
              </div>
            </header>

            {/* Filter Toolbar for Kanban / Schedule / Backlog */}
            {nav !== 'dashboard' && (
              <div className="jira-filter-bar">
                <div className="jira-search-box">
                  <Icon name="search" size={14} />
                  <input
                    id={`${fieldId}-filter-q`}
                    placeholder={ui('이슈 제목·설명 검색…')}
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </div>
                <select name="jira-filter-assignee" value={assigneeFilter} onChange={e => setAssigneeFilter(e.target.value)} aria-label={ui('담당자')}>
                  <option value="">{ui('모든 담당자')}</option>
                  {[...new Set(allBoardIssues.map(i => i.projectAssignee).filter(Boolean))].map(name => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
                <select name="jira-filter-type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} aria-label={ui('유형')}>
                  <option value="">{ui('모든 유형')}</option>
                  {ISSUE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <select name="jira-filter-priority" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)} aria-label={ui('우선순위')}>
                  <option value="">{ui('모든 우선순위')}</option>
                  {PRIORITIES.map(p => <option key={p} value={p}>{ui(PRIORITY_LABELS[p])}</option>)}
                </select>
                <select name="jira-filter-sprint" value={sprintFilter} onChange={e => setSprintFilter(e.target.value)} aria-label={ui('스프린트')}>
                  <option value="">{ui('모든 스프린트')}</option>
                  {(activeBoard.projectConfig.sprints || []).map(s => (
                    <option key={s.id} value={s.id}>{s.title}</option>
                  ))}
                </select>
              </div>
            )}

            {/* DASHBOARD */}
            {nav === 'dashboard' && (
              <div className="jira-dashboard">
                <div className="jira-kpi-row">
                  <div className="jira-kpi-card">
                    <span>{ui('전체 이슈')}</span>
                    <strong>{metrics.total}</strong>
                    <small>{metrics.totalPoints} SP</small>
                  </div>
                  <div className="jira-kpi-card is-accent">
                    <span>{ui('진행 중')}</span>
                    <strong>{metrics.inProgress}</strong>
                    <small>{ui('활성 작업')}</small>
                  </div>
                  <div className="jira-kpi-card is-success">
                    <span>{ui('완료')}</span>
                    <strong>{metrics.done}</strong>
                    <small>{metrics.total ? Math.round((metrics.done / metrics.total) * 100) : 0}% ({metrics.donePoints} SP)</small>
                  </div>
                  <div className={`jira-kpi-card${metrics.overdue.length ? ' is-danger' : ''}`}>
                    <span>{ui('마감 초과')}</span>
                    <strong>{metrics.overdue.length}</strong>
                    <small>{ui('즉시 확인 필요')}</small>
                  </div>
                </div>

                {metrics.activeSprint && metrics.activeSprintStats && (
                  <div className="jira-card-panel jira-active-sprint-banner">
                    <div>
                      <span className="jira-sprint-pill">{ui('진행 중 스프린트')}</span>
                      <h3>{metrics.activeSprint.title}</h3>
                      <p>{metrics.activeSprint.start} → {metrics.activeSprint.end} · {metrics.activeSprint.goal || ui('스프린트 목표 미지정')}</p>
                    </div>
                    <div className="jira-sprint-progress-box">
                      <strong>{metrics.activeSprintStats.rate}%</strong>
                      <progress max="100" value={metrics.activeSprintStats.rate} />
                      <small>{metrics.activeSprintStats.done}/{metrics.activeSprintStats.count} {ui('완료')} · {metrics.activeSprintStats.completed}/{metrics.activeSprintStats.planned} SP</small>
                    </div>
                  </div>
                )}

                <div className="jira-dashboard-grid">
                  <section className="jira-card-panel">
                    <h3>{ui('상태별 분포')}</h3>
                    <div className="jira-bar-list">
                      {metrics.byStatus.map(st => (
                        <div key={st.id} className="jira-bar-row">
                          <span>{st.label}</span>
                          <div className="jira-bar-track">
                            <i style={{ width: `${metrics.total ? (st.count / metrics.total) * 100 : 0}%` }} />
                          </div>
                          <b>{st.count}</b>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="jira-card-panel">
                    <h3>{ui('우선순위별 분포')}</h3>
                    <div className="jira-bar-list">
                      {metrics.byPriority.map(pr => (
                        <div key={pr.id} className="jira-bar-row">
                          <span>{ui(pr.label)}</span>
                          <div className="jira-bar-track">
                            <i className={`priority-fill-${pr.id}`} style={{ width: `${metrics.total ? (pr.count / metrics.total) * 100 : 0}%` }} />
                          </div>
                          <b>{pr.count}</b>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="jira-card-panel">
                    <h3>{ui('담당자 워크로드')}</h3>
                    <div className="jira-bar-list">
                      {metrics.workload.slice(0, 8).map(row => (
                        <div key={row.name} className="jira-bar-row">
                          <span title={row.name}>{row.name}</span>
                          <div className="jira-bar-track">
                            <i style={{ width: `${metrics.total ? (row.total / metrics.total) * 100 : 0}%` }} />
                          </div>
                          <b>{row.done}/{row.total}</b>
                        </div>
                      ))}
                      {!metrics.workload.length && <p className="jira-hint">{ui('이슈를 생성하면 담당자별 진행 현황이 표시됩니다.')}</p>}
                    </div>
                  </section>

                  <section className="jira-card-panel">
                    <h3>{ui('마일스톤 · 마감 임박')}</h3>
                    <div className="jira-milestone-feed">
                      {(activeBoard.projectConfig.milestones || []).map(m => (
                        <div key={m.id} className="jira-feed-row">
                          <span className="jira-feed-diamond">◆</span>
                          <strong>{m.title}</strong>
                          <small>{m.date}</small>
                        </div>
                      ))}
                      {metrics.overdue.slice(0, 5).map(issue => (
                        <button key={issue.id} type="button" className="jira-feed-row is-overdue" onClick={() => setEditingIssue({ mode: 'edit', id: issue.id })}>
                          <span>!</span>
                          <strong>{issue.title}</strong>
                          <small>{issue.projectDue}</small>
                        </button>
                      ))}
                      {!(activeBoard.projectConfig.milestones || []).length && !metrics.overdue.length && (
                        <p className="jira-hint">{ui('예정된 마일스톤이나 마감 초과 이슈가 없습니다.')}</p>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            )}

            {/* KANBAN BOARD */}
            {nav === 'kanban' && (
              <div className="jira-kanban-board">
                {activeBoard.projectConfig.statuses.map(status => {
                  const colIssues = filteredIssues.filter(i => i.projectStatus === status.id);
                  return (
                    <section
                      key={status.id}
                      className="jira-kanban-col"
                      onDragOver={e => { if (canManageBoard) e.preventDefault(); }}
                      onDrop={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        safe(() => {
                          const data = JSON.parse(e.dataTransfer.getData('application/x-frelog-project'));
                          if (data.board !== activeBoardId) throw new Error('같은 프로젝트의 작업만 이동할 수 있습니다.');
                          const target = allBoardIssues.find(i => i.id === data.id);
                          if (target && actions.canWrite(target.id) && !target.locked) moveIssue(target, status.id);
                        });
                      }}
                    >
                      <header className="jira-kanban-col-head">
                        <h4>
                          {status.label}
                          {status.approval && <span className="jira-approval-tag">{ui('승인')}</span>}
                        </h4>
                        <span className="jira-col-count">{colIssues.length}</span>
                      </header>
                      <div className="jira-kanban-col-body">
                        {colIssues.map(renderIssueCard)}
                        {!colIssues.length && <p className="jira-col-empty">{ui('작업을 여기로 끌어놓으세요.')}</p>}
                      </div>
                      {canManageBoard && (
                        <button
                          type="button"
                          className="jira-col-add-btn"
                          onClick={() => setEditingIssue({ mode: 'new', status: status.id })}
                        >
                          ＋ {ui('작업 추가')}
                        </button>
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {/* SCHEDULE / TIMELINE / CALENDAR */}
            {nav === 'schedule' && timelineInfo && (
              <div className="jira-schedule-view">
                <div className="jira-subtabs">
                  <button type="button" className={scheduleMode === 'timeline' ? 'is-active' : ''} onClick={() => setScheduleMode('timeline')}>
                    {ui('로드맵 타임라인')}
                  </button>
                  <button type="button" className={scheduleMode === 'calendar' ? 'is-active' : ''} onClick={() => setScheduleMode('calendar')}>
                    {ui('월간 캘린더')}
                  </button>
                </div>

                {/* Sprints & Milestones strip */}
                <div className="jira-schedule-chips">
                  {(activeBoard.projectConfig.sprints || []).map(sprint => (
                    <div key={sprint.id} className={`jira-sprint-chip state-${sprint.state}`}>
                      <strong>{sprint.title}</strong>
                      <small>{sprint.start} → {sprint.end}</small>
                      {canManageBoard && sprint.state === 'planned' && (
                        <button
                          type="button"
                          disabled={activeBoard.projectConfig.sprints.some(s => s.state === 'active')}
                          onClick={() => saveConfig({
                            ...activeBoard.projectConfig,
                            sprints: activeBoard.projectConfig.sprints.map(s => (s.id === sprint.id ? { ...s, state: 'active' } : s)),
                          })}
                        >{ui('시작')}</button>
                      )}
                      {canManageBoard && sprint.state === 'active' && (
                        <button
                          type="button"
                          onClick={() => safe(() => {
                            const plan = closeSprint(activeBoard, allBoardIssues, sprint.id);
                            return actions.batch({ ...plan.changes, [activeBoardId]: plan.board });
                          })}
                        >{ui('종료')}</button>
                      )}
                    </div>
                  ))}
                  {(activeBoard.projectConfig.milestones || []).map(m => (
                    <div key={m.id} className="jira-milestone-chip">
                      <span>◆ {m.title} · {m.date}</span>
                      {canManageBoard && (
                        <>
                          <button type="button" onClick={() => { setScheduleDraft(m); setDialog('milestone'); }}>{ui('편집')}</button>
                          <button type="button" onClick={() => saveConfig({ ...activeBoard.projectConfig, milestones: activeBoard.projectConfig.milestones.filter(v => v.id !== m.id) })}>×</button>
                        </>
                      )}
                    </div>
                  ))}
                </div>

                {scheduleMode === 'calendar' ? (
                  <MonthlyCalendar
                    issues={filteredIssues}
                    milestones={activeBoard.projectConfig.milestones || []}
                    onEditIssue={id => setEditingIssue({ mode: 'edit', id })}
                  />
                ) : (
                  <div className="jira-card-panel jira-gantt-wrap">
                    {timelineInfo.rows.length > 0 ? (() => {
                      const { rows, model } = timelineInfo;
                      const width = Math.min(8000, Math.max(720, model.days * 28));
                      const gutter = 230;
                      const rowH = 42;
                      const top = 42;
                      const x = date => Math.max(0, Math.min(width - 14, (model.offset(date) / model.days) * width));
                      const ticks = Math.max(2, Math.min(14, model.days));
                      return (
                        <div className="jira-gantt" style={{ width: width + gutter, height: rows.length * rowH + top + 24 }}>
                          <div className="jira-gantt-axis">
                            {Array.from({ length: ticks }, (_, idx) => {
                              const offset = (idx * model.days) / ticks;
                              const label = new Date(Date.parse(model.start) + Math.floor(offset) * 86400000).toISOString().slice(5, 10);
                              return <span key={idx} style={{ left: gutter + (offset / model.days) * width }}>{label}</span>;
                            })}
                          </div>
                          {(activeBoard.projectConfig.milestones || []).map(m => (
                            <div key={m.id} className="jira-gantt-milestone" style={{ left: gutter + x(m.date) }} title={`${m.title} (${m.date})`}>
                              <span>◆ {m.title}</span>
                            </div>
                          ))}
                          {rows.map((issue, idx) => {
                            const left = x(issue.projectStart || issue.projectDue);
                            const right = x(issue.projectDue || issue.projectStart);
                            return (
                              <div key={issue.id} className="jira-gantt-row" style={{ top: top + idx * rowH, height: rowH }}>
                                <button type="button" className="jira-gantt-label" style={{ width: gutter - 8 }} onClick={() => setEditingIssue({ mode: 'edit', id: issue.id })}>
                                  <span className={`jira-type-badge type-${issue.projectIssueType.toLowerCase()}`}>{issue.projectIssueType}</span>
                                  <span>{issue.title}</span>
                                </button>
                                <button
                                  type="button"
                                  className={`jira-gantt-bar priority-${issue.projectPriority}`}
                                  style={{ left: gutter + left, width: Math.max(22, right - left + 16) }}
                                  title={`${issue.title} (${issue.projectStart || '—'} → ${issue.projectDue || '—'})`}
                                  onClick={() => setEditingIssue({ mode: 'edit', id: issue.id })}
                                >
                                  {issue.title}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })() : (
                      <p className="jira-hint">{ui('이슈에 시작일이나 마감일을 지정하면 로드맵 타임라인에 표시됩니다.')}</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* BACKLOG / ISSUES LIST */}
            {nav === 'backlog' && (
              <div className="jira-backlog-list">
                {filteredIssues.map((issue, idx) => {
                  const canEdit = actions.canWrite(issue.id) && !issue.locked;
                  return (
                    <div
                      key={issue.id}
                      className={`jira-backlog-row priority-${issue.projectPriority}`}
                      onDragOver={e => { if (canManageBoard) e.preventDefault(); }}
                      onDrop={e => {
                        e.preventDefault();
                        safe(() => {
                          const data = JSON.parse(e.dataTransfer.getData('application/x-frelog-project'));
                          if (data.board === activeBoardId && data.id !== issue.id) {
                            actions.patch(data.id, { projectRank: reorderIssue(allBoardIssues, data.id, issue.id) });
                          }
                        });
                      }}
                    >
                      <span className={`jira-type-badge type-${issue.projectIssueType.toLowerCase()}`}>{issue.projectIssueType}</span>
                      <button type="button" className="jira-backlog-title" onClick={() => setEditingIssue({ mode: 'edit', id: issue.id })}>
                        {issue.title}
                      </button>
                      <span className="jira-backlog-assignee">{issue.projectAssignee || ui('미할당')}</span>
                      <span className="jira-sp-badge">{issue.projectPoints} SP</span>
                      <select
                        name={`issue-status-${issue.id}`}
                        disabled={!canEdit}
                        value={issue.projectStatus}
                        aria-label={ui('상태')}
                        onChange={e => moveIssue(issue, e.target.value)}
                      >
                        {activeBoard.projectConfig.statuses.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                      </select>
                      <select
                        name={`issue-sprint-${issue.id}`}
                        disabled={!canEdit}
                        value={issue.projectSprint}
                        aria-label={ui('스프린트')}
                        onChange={e => safe(() => actions.patch(issue.id, { projectSprint: e.target.value }))}
                      >
                        <option value="">{ui('백로그')}</option>
                        {activeBoard.projectConfig.sprints.filter(s => s.state !== 'closed' || s.id === issue.projectSprint).map(s => (
                          <option key={s.id} value={s.id}>{s.title}</option>
                        ))}
                      </select>
                      <div className="jira-backlog-rank">
                        <button
                          type="button"
                          disabled={!canEdit || idx === 0}
                          onClick={() => safe(() => actions.patch(issue.id, { projectRank: reorderIssue(allBoardIssues, issue.id, filteredIssues[idx - 1]?.id) }))}
                        >↑</button>
                        <button
                          type="button"
                          disabled={!canEdit || idx === filteredIssues.length - 1}
                          onClick={() => safe(() => actions.patch(issue.id, { projectRank: reorderIssue(allBoardIssues, issue.id, filteredIssues[idx + 2]?.id) }))}
                        >↓</button>
                        <button type="button" title={ui('캔버스에서 보기')} onClick={() => onFocusCanvasObject?.(issue.id)}>
                          <Icon name="grid" size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {!filteredIssues.length && <p className="jira-hint">{ui('표시할 이슈가 없습니다. 새 이슈를 생성해보세요.')}</p>}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Modals */}
      {editingIssue && activeBoard && (
        <IssueModal
          board={activeBoard}
          boardId={activeBoardId}
          issue={editingIssue.mode === 'edit' ? allBoardIssues.find(i => i.id === editingIssue.id) : null}
          initialStatus={editingIssue.status || 'todo'}
          initialSprint={sprintFilter}
          issues={allBoardIssues}
          actions={actions}
          readOnly={editingIssue.mode === 'edit' && !actions.canWrite(editingIssue.id)}
          onClose={() => setEditingIssue(null)}
        />
      )}
      {dialog === 'workflow' && activeBoard && (
        <WorkflowModal board={activeBoard} issues={allBoardIssues} save={saveConfig} onClose={() => setDialog('')} />
      )}
      {(dialog === 'sprint' || dialog === 'milestone') && activeBoard && (
        <ScheduleModal
          kind={dialog}
          existing={scheduleDraft}
          save={val => {
            const key = dialog === 'sprint' ? 'sprints' : 'milestones';
            const list = activeBoard.projectConfig[key] || [];
            return saveConfig({
              ...activeBoard.projectConfig,
              [key]: scheduleDraft ? list.map(v => (v.id === scheduleDraft.id ? val : v)) : [...list, val],
            });
          }}
          onClose={() => { setDialog(''); setScheduleDraft(null); }}
        />
      )}
    </div>
  );
}
