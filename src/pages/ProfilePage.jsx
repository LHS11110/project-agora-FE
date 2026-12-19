import PasskeySettings from '../components/account/PasskeySettings.jsx';
import MfaSettings from '../components/account/MfaSettings.jsx';
import SessionSettings from '../components/account/SessionSettings.jsx';
import { intlLocale, ui } from '../i18n/locale.js';
import { useUiLocale } from '../i18n/useUiLocale.js';
import ProfileImageControls from '../components/account/ProfileImageControls.jsx';
import { useId, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api } from '../api/client.js';
import { useAuth } from '../state/AuthContext.jsx';
import { useNavigate } from '../routing.jsx';
import AccountDeleteDialog from '../components/account/AccountDeleteDialog.jsx';
import ProfileProgress from '../components/account/ProfileProgress.jsx';

export default function ProfilePage() {
  const locale = useUiLocale();
  const fieldId = useId();
  const { token, user, updateUser, logout } = useAuth();
  const navigate = useNavigate();
  const [imageBusy, setImageBusy] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [nickname, setNickname] = useState(user?.nickname || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const save = async (event) => {
    event.preventDefault(); if (imageBusy || busy) return; setBusy(true); setNotice(null);
    const changes = {};
    if (nickname.trim() && nickname.trim() !== user?.nickname) changes.nickname = nickname.trim();
    if (password) changes.password = password;
    if (!Object.keys(changes).length) { setNotice({ kind: 'info', text: '변경된 내용이 없습니다.' }); setBusy(false); return; }
    try {
      const updated = await api(`/api/users/${encodeURIComponent(user.nickname)}/${user.tag_number}`, { method: 'PATCH', token, body: changes });
      updateUser(updated); setNickname(updated.nickname || nickname); setPassword('');
      setNotice({ kind: 'success', text: '프로필이 업데이트되었습니다.' });
    } catch (error) { setNotice({ kind: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  return <main className="content-page profile-page">
    <div className="page-topline"><span className="section-kicker">YOUR ACCOUNT</span><span className="breadcrumbs">{"" + ui("워크스페이스") + " "}<b>/</b>{" " + ui("프로필") + ""}</span></div>
    <div className="page-title-row"><div><h1>{ui("내 프로필")}</h1><p>{ui("FreLog에서 사용할 계정 정보를 관리해요.")}</p></div><span className="profile-status"><i />{" " + ui("계정 활성") + ""}</span></div>
    <div className="profile-layout">
      <section className="profile-card profile-identity-card"><div className="profile-card-cover"><div className="cover-orbit orbit-a" /><div className="cover-orbit orbit-b" /><span className="cover-spark" aria-hidden="true">✳</span></div><div className="identity-body"><ProfileImageControls user={user} token={token} onChange={updateUser} disabled={busy} onBusyChange={setImageBusy} /><span className="profile-role">{user?.role === 'ROLE_ADMIN' ? 'WORKSPACE ADMIN' : 'FRELOG MEMBER'}</span><h2>{user?.nickname || ui("FreLog 사용자")}</h2><span className="user-tag">#{user?.tag_number ?? '—'}</span><p>{ui("생각을 모으고, 함께 만드는 FreLog 멤버")}</p><div className="identity-divider" /><div className="identity-detail"><span>{ui("가입한 이메일")}</span><strong>{user?.email || '—'}</strong></div><div className="identity-detail"><span>{ui("계정 상태")}</span><strong className="green-value">{user?.status || 'ACTIVE'}</strong></div><div className="identity-detail"><span>{ui("가입일")}</span><strong>{user?.created_at ? new Date(user.created_at).toLocaleDateString(intlLocale(locale)) : ui("FreLog와 함께하는 중")}</strong></div></div></section>
      <section className="profile-card profile-edit-card"><div className="card-heading"><span className="settings-badge"><Icon name="settings" size={18} /></span><div><h2>{ui("기본 정보")}</h2><p>{ui("다른 멤버에게 보여지는 정보를 수정할 수 있어요.")}</p></div></div><form className="profile-form" onSubmit={save}>
        <label className="form-field"><span>{"" + ui("이메일 주소") + " "}<small>{ui("변경할 수 없음")}</small></span><div className="input-wrap disabled-input"><Icon name="mail" size={18} /><input id={`${fieldId}-email`} name="profile-email" aria-label={ui("이메일 주소")} value={user?.email || ''} readOnly /></div></label>
        <label className="form-field"><span>{ui("닉네임")}</span><div className="input-wrap"><Icon name="user" size={18} /><input id={`${fieldId}-nickname`} name="profile-nickname" aria-label={ui("닉네임")} value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={100} required /></div><small className="field-hint">{ui("최대 100자 · 태그 번호는 계정 식별을 위해 고정되어 있어요.")}</small></label>
        <label className="form-field"><span>{"" + ui("새 비밀번호") + " "}<small>{ui("변경할 때만 입력")}</small></span><div className="input-wrap"><Icon name="lock" size={18} /><input id={`${fieldId}-password`} name="profile-new-password" aria-label={ui("새 비밀번호")} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" minLength={12} placeholder={ui("새 비밀번호를 입력해주세요")} /></div><small className="field-hint">{ui("12자 이상 · 문자, 숫자, 특수문자 포함 · 공백 제외 · 최대 72바이트. 변경하지 않으려면 비워두세요.")}</small></label>
        {notice && <div className={`inline-notice ${notice.kind}`} role="status">{ui(notice.text)}</div>}<div className="form-actions"><button className="button button-dark" type="submit" disabled={busy || imageBusy}>{busy ? ui("저장 중…") : ui("변경사항 저장")} <Icon name="check" size={17} /></button></div>
      </form></section>
    </div>
    <ProfileProgress key={user?.user_id ?? user?.email ?? `${user?.nickname}#${user?.tag_number}`} />
    <MfaSettings />
    <PasskeySettings />
    <SessionSettings />
    <div className="profile-security-note"><span className="security-icon"><Icon name="lock" size={17} /></span><p><strong>{ui("계정은 안전하게 보호돼요.")}</strong><br />{ui("비밀번호는 암호화되어 저장되며, 사용자 태그는 공개 식별자로 사용됩니다.")}</p></div>
    <section className="account-delete-section"><div><h2>{ui("계정 삭제")}</h2><p>{ui("FreLog에서 탈퇴하고 계정을 비활성화합니다.")}<br />{ui("캔버스를 정리하려면 탈퇴 전에 삭제해주세요.")}</p></div><button type="button" className="button account-delete-button" disabled={busy || imageBusy || !user} onClick={() => setShowDelete(true)}><Icon name="trash" size={16} />{ui("계정 삭제")}</button></section>
    {showDelete && user && <AccountDeleteDialog user={user} token={token} onClose={() => setShowDelete(false)} onDeleted={() => { logout(); navigate('/', { replace: true }); }} />}
  </main>;
}
