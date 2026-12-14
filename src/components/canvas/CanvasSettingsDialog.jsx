import GroupManagementControls from '../../canvas/permissions/GroupManagementControls.jsx';
import CanvasBotControls from './CanvasBotControls.jsx';
import GroupPermissionsControls from '../../canvas/permissions/GroupPermissionsControls.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { Link } from '../../routing.jsx';
import './canvas-delete.css';
import CanvasCoverEditor from './CanvasCoverEditor.jsx';
import { useEffect, useId, useState } from 'react';
import Icon from '../Icon.jsx';
import CanvasManagementDialog from './CanvasManagementDialog.jsx';

export default function SettingsDialog({ settings, pending, onClose, onUpdate, onRequest, canvasId, image, token, onImageSaved, backgroundColor, setBackgroundColor, favoriteColors, saveFavoriteColor, theme }) {
  useUiLocale();
  const fieldId = useId();
  const [name, setName] = useState(settings?.canvas_name || '');
  const [description, setDescription] = useState(settings?.description || '');
  const [password, setPassword] = useState('');
  const [visibility, setVisibility] = useState(settings?.visibility || 'private');
  useEffect(() => { setName(settings?.canvas_name || ''); setDescription(settings?.description || ''); setVisibility(settings?.visibility || 'private'); setPassword(''); }, [settings]);
  return <CanvasManagementDialog titleId="settings-title" onClose={onClose} theme={theme}><button className="icon-button modal-close" onClick={onClose} aria-label={ui("닫기")}><Icon name="close" /></button><h2 id="settings-title">{ui("캔버스 설정")}</h2><p>{ui("변경 사항은 접속 중인 멤버에게 바로 전달돼요.")}</p>
    <div className="settings-dialog-content"><CanvasCoverEditor canvasId={canvasId} image={image} token={token} onSaved={onImageSaved} /><label className="form-field"><span>{ui("캔버스 이름")}</span><div className="setting-row"><input id={`${fieldId}-name`} name="canvas-name" className="plain-input" value={name} maxLength={255} onChange={(e) => setName(e.target.value)} /><button className="button button-outline" disabled={pending || name === settings?.canvas_name} onClick={() => onUpdate('name', name)}>{ui("저장")}</button></div></label><label className="form-field"><span>{ui("설명")}</span><div className="setting-row"><textarea id={`${fieldId}-description`} name="canvas-description" className="plain-input" rows="2" value={description} onChange={(e) => setDescription(e.target.value)} /><button className="button button-outline" disabled={pending || description === (settings?.description || '')} onClick={() => onUpdate('description', description)}>{ui("저장")}</button></div></label><label className="form-field"><span>{ui("공개 범위")}</span><div className="setting-row"><select id={`${fieldId}-visibility`} name="canvas-visibility" className="plain-input" aria-label={ui("공개 범위")} value={visibility} onChange={e => setVisibility(e.target.value)}><option value="private">{ui("비공개")}</option><option value="public">{ui("공개")}</option></select><button className="button button-outline" disabled={pending || visibility === (settings?.visibility || "private")} onClick={() => onUpdate("visibility", visibility)}>{ui("저장")}</button></div><small>{ui(visibility === "public" ? "로그인한 사용자가 검색하고 참여할 수 있습니다." : "소유자와 초대된 참가자만 검색하고 참여할 수 있습니다.")}</small></label>{settings?.visibility === "public" && <label className="form-field"><span>{"" + ui("비밀번호") + " "}<small>{settings?.password_protected ? ui("현재 보호 중") : ui("현재 비밀번호 없음")}</small></span><div className="setting-row"><input id={`${fieldId}-password`} name="canvas-password" className="plain-input" type="password" placeholder={ui("새 비밀번호 입력")} value={password} onChange={(e) => setPassword(e.target.value)} /><button className="button button-outline" disabled={pending || !password} onClick={() => { onUpdate('password', password); setPassword(''); }}>{ui("적용")}</button>{settings?.password_protected && <button className="button button-outline" disabled={pending} onClick={() => onUpdate('password', '')}>{ui("비밀번호 해제")}</button>}</div></label>}
      <GroupManagementControls settings={settings} pending={pending} onRequest={onRequest}/>
      <GroupPermissionsControls settings={settings} pending={pending} onUpdate={onUpdate}/>
      <CanvasBotControls agent key={canvasId} canvasId={canvasId} token={token} settings={settings} pending={pending} onRequest={onRequest}/>
      <CanvasBotControls canvasId={canvasId} token={token} settings={settings} pending={pending} onRequest={onRequest}/>
      <section className="canvas-delete-settings"><strong>{ui("캔버스 삭제")}</strong><p>{ui("접속을 종료한 뒤 캔버스 목록의 삭제 버튼에서 진행할 수 있습니다.")}</p><Link to="/search">{ui("캔버스 목록에서 삭제 관리")}</Link></section>
    </div>{pending && <div className="settings-pending"><span className="loader" />{" " + ui("변경 내용을 확인하고 있어요.") + ""}</div>}<div className="settings-dialog-footer"><button className="button button-dark" onClick={onClose}>{ui("완료")}</button></div>
  </CanvasManagementDialog>;
}

