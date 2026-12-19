import { useEffect, useId, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  ALLOWED_PROMPT_MODES,
  ALLOWED_SHELLS,
  ALLOWED_START_DIRS,
  suggestLinuxUsername,
  validateTerminalAccountForm,
} from './terminalAccountModel.js';

export default function TerminalAccountDialog({
  open,
  mode = 'create',
  accountInfo,
  user,
  isConnected = false,
  onSubmit,
  onClose,
}) {
  useUiLocale();
  const titleId = useId();
  const usernameInputId = useId();
  const passwordInputId = useId();
  const confirmInputId = useId();
  const displayNameInputId = useId();
  const shellSelectId = useId();
  const startDirSelectId = useId();
  const promptModeSelectId = useId();
  const usernameRef = useRef(null);

  const isNew = mode === 'create' || !accountInfo?.exists;
  const isAdmin = Boolean(accountInfo?.isAdmin);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [shell, setShell] = useState('/bin/bash');
  const [startDir, setStartDir] = useState('workspace');
  const [promptMode, setPromptMode] = useState('username');
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');

  useEffect(() => {
    if (!open) return;
    const defaultUsername = accountInfo?.username
      || accountInfo?.suggestedUsername
      || suggestLinuxUsername(user?.nickname, user?.userId);
    setUsername(defaultUsername);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setDisplayName(accountInfo?.displayName ?? user?.nickname ?? '');
    setShell(ALLOWED_SHELLS.includes(accountInfo?.shell) ? accountInfo.shell : '/bin/bash');
    setStartDir(ALLOWED_START_DIRS.includes(accountInfo?.startDir) ? accountInfo.startDir : 'workspace');
    setPromptMode(ALLOWED_PROMPT_MODES.includes(accountInfo?.promptMode) ? accountInfo.promptMode : 'username');
    setSubmitting(false);
    setErrors({});
    setServerError('');
    requestAnimationFrame(() => usernameRef.current?.focus());
  }, [open, accountInfo, user]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    const result = validateTerminalAccountForm(
      { username, password, confirmPassword, displayName, shell, startDir, promptMode },
      { isNew },
    );
    setErrors(result.errors);
    setServerError('');
    if (!result.valid) return;
    setSubmitting(true);
    try {
      await onSubmit?.(result.payload);
    } catch (error) {
      setServerError(error?.message || ui('터미널 계정을 저장하지 못했습니다.'));
      setSubmitting(false);
    }
  };

  return (
    <div
      className="canvas-terminal-account-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget && !submitting) onClose?.();
      }}
    >
      <div
        className="canvas-terminal-account-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header className="canvas-terminal-account-header">
          <div className="canvas-terminal-account-heading">
            <Icon name="terminal" size={18} />
            <div>
              <h2 id={titleId}>
                {ui(isNew ? '터미널 리눅스 계정 생성' : '터미널 계정 설정')}
              </h2>
              <p>
                {ui(isNew
                  ? '이 캔버스 VM에서 사용할 본인 전용 리눅스 계정과 비밀번호를 설정합니다.'
                  : '계정 정보, 셸 및 비밀번호를 변경합니다.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="canvas-terminal-account-close"
            disabled={submitting}
            aria-label={ui('닫기')}
            onClick={onClose}
          >
            <Icon name="close" size={15} />
          </button>
        </header>

        <div className={`canvas-terminal-account-role ${isAdmin ? 'is-admin' : 'is-member'}`}>
          <strong>{ui(isAdmin ? '관리자 권한 (sudo / apt 허용)' : '일반 사용자 권한 (개인 계정 격리 · sudo 불가)')}</strong>
          <span>
            {ui(isAdmin
              ? '캔버스 관리자는 sudo 및 패키지 관리 명령을 실행할 수 있습니다.'
              : '개인 계정으로 격리되며 /workspace 협업 폴더를 제외한 관리자 권한은 제한됩니다.')}
          </span>
        </div>

        <form className="canvas-terminal-account-form" onSubmit={handleSubmit}>
          <div className="canvas-terminal-account-field">
            <label htmlFor={usernameInputId}>{ui('계정명 (Linux 닉네임)')}</label>
            <input
              id={usernameInputId}
              ref={usernameRef}
              type="text"
              value={username}
              disabled={submitting || (!isNew && isConnected)}
              autoComplete="username"
              spellCheck={false}
              onChange={(event) => setUsername(event.target.value)}
            />
            <small>
              {!isNew && isConnected
                ? ui('연결된 터미널을 종료한 뒤 계정명을 변경할 수 있습니다.')
                : ui('영문 소문자·숫자·밑줄·하이픈(2~32자), 로그인 닉네임을 기본값으로 추천합니다.')}
            </small>
            {errors.username && <span className="canvas-terminal-account-error" role="alert">{ui(errors.username)}</span>}
          </div>

          <div className="canvas-terminal-account-row">
            <div className="canvas-terminal-account-field">
              <label htmlFor={passwordInputId}>
                {ui(isNew ? '계정 비밀번호' : '새 비밀번호 (선택)')}
              </label>
              <div className="canvas-terminal-account-password">
                <input
                  id={passwordInputId}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  disabled={submitting}
                  autoComplete="new-password"
                  placeholder={isNew ? ui('4자 이상 입력') : ui('변경하지 않으려면 비워두세요')}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={ui(showPassword ? '비밀번호 숨기기' : '비밀번호 보기')}
                >
                  {ui(showPassword ? '숨기기' : '표시')}
                </button>
              </div>
              {errors.password && <span className="canvas-terminal-account-error" role="alert">{ui(errors.password)}</span>}
            </div>

            <div className="canvas-terminal-account-field">
              <label htmlFor={confirmInputId}>{ui('비밀번호 확인')}</label>
              <input
                id={confirmInputId}
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                disabled={submitting}
                autoComplete="new-password"
                placeholder={isNew ? ui('비밀번호 다시 입력') : ui('새 비밀번호 확인')}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
              {errors.confirmPassword && <span className="canvas-terminal-account-error" role="alert">{ui(errors.confirmPassword)}</span>}
            </div>
          </div>

          <fieldset className="canvas-terminal-account-extras">
            <legend>{ui('추가 계정 설정')}</legend>

            <div className="canvas-terminal-account-row">
              <div className="canvas-terminal-account-field">
                <label htmlFor={displayNameInputId}>{ui('표시 이름 (GECOS / 닉네임)')}</label>
                <input
                  id={displayNameInputId}
                  type="text"
                  value={displayName}
                  disabled={submitting}
                  maxLength={64}
                  onChange={(event) => setDisplayName(event.target.value)}
                />
                {errors.displayName && <span className="canvas-terminal-account-error" role="alert">{ui(errors.displayName)}</span>}
              </div>

              <div className="canvas-terminal-account-field">
                <label htmlFor={shellSelectId}>{ui('기본 셸')}</label>
                <select
                  id={shellSelectId}
                  value={shell}
                  disabled={submitting}
                  onChange={(event) => setShell(event.target.value)}
                >
                  <option value="/bin/bash">Bash (/bin/bash)</option>
                  <option value="/bin/sh">POSIX sh (/bin/sh)</option>
                </select>
              </div>
            </div>

            <div className="canvas-terminal-account-row">
              <div className="canvas-terminal-account-field">
                <label htmlFor={startDirSelectId}>{ui('시작 디렉터리')}</label>
                <select
                  id={startDirSelectId}
                  value={startDir}
                  disabled={submitting}
                  onChange={(event) => setStartDir(event.target.value)}
                >
                  <option value="workspace">{ui('/workspace (공유 작업공간)')}</option>
                  <option value="home">{ui('/home (개인 홈 디렉터리)')}</option>
                </select>
              </div>

              <div className="canvas-terminal-account-field">
                <label htmlFor={promptModeSelectId}>{ui('프롬프트 표시')}</label>
                <select
                  id={promptModeSelectId}
                  value={promptMode}
                  disabled={submitting}
                  onChange={(event) => setPromptMode(event.target.value)}
                >
                  <option value="username">{ui('계정명 (username@canvas)')}</option>
                  <option value="displayName">{ui('표시 이름 (닉네임@canvas)')}</option>
                </select>
              </div>
            </div>
          </fieldset>

          {serverError && (
            <div className="canvas-terminal-account-banner" role="alert">
              {serverError}
            </div>
          )}

          <footer className="canvas-terminal-account-footer">
            <button type="button" className="is-secondary" disabled={submitting} onClick={onClose}>
              {ui('취소')}
            </button>
            <button type="submit" className="is-primary" disabled={submitting}>
              {submitting ? ui('처리 중…') : ui(isNew ? '계정 생성 및 연결' : '계정 설정 저장')}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
