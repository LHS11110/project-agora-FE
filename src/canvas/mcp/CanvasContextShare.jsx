import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ui } from '../../i18n/locale.js';
import { IdeDialog, takeSnapshot } from '../ide/IdeTools.jsx';
import McpSetupPanel from './McpSetupPanel.jsx';
import { selectionAt } from './canvasContext.js';
import '../services/ide-service.css';

function sample({ boardRef, itemsRef, selectedItemIds, selectionRef, pointerPosition, scale, hit }, mouse) {
  const board = boardRef.current;
  if (!board) return null;
  const items = itemsRef.current;
  const { left, top, right, bottom, width, height } = board.getBoundingClientRect();
  const corner = (clientX, clientY) => pointerPosition({ clientX, clientY });
  const viewport = { width, height, scale, topLeft: corner(left, top), bottomRight: corner(right, bottom) };
  let pointer = null;
  if (mouse) {
    const { clientX, clientY } = mouse;
    const target = document.elementFromPoint(clientX, clientY);
    if (board.contains(target) || selectionRef.current) {
      const point = pointerPosition(mouse);
      const itemId = target?.closest('[data-item-id]')?.dataset.itemId ?? hit(point);
      pointer = { ...point, clientX, clientY, itemId };
    }
  }
  const selection = board.contains(document.activeElement)
    ? selectionAt(document.activeElement, items)
    : null;
  const drag = selectionRef.current;
  const ids = drag && pointer ? drag.preview(pointer) : selectedItemIds;
  const selectedIds = ids.slice(0, 4094);
  const keys = new Set([...selectedIds, pointer?.itemId, selection?.itemId]);
  const objects = Object.fromEntries(
    [...keys].filter((id) => id != null && items[id]).map((id) => [id, items[id].permission ?? []]),
  );
  return {
    viewport,
    pointer,
    selectedIds,
    objects,
    selection,
    dragging: Boolean(drag),
    truncated: ids.length > selectedIds.length,
  };
}

export default function CanvasContextShare(props) {
  const latest = useRef(props);
  latest.current = props;
  const { sendRaw, canvasId, onOpenSettings } = props;
  const [recipient, setRecipient] = useState('');
  const [open, setOpen] = useState(false);
  const [dialogTab, setDialogTab] = useState('setup');
  const [image, setImage] = useState('');
  const [notice, setNotice] = useState('');
  const close = () => {
    setOpen(false);
    setImage('');
    setNotice('');
  };
  useEffect(() => {
    if (!recipient) return;
    let mouse = null,
      previous = '',
      last = 0;
    const move = ({ clientX, clientY }) => {
      mouse = { clientX, clientY };
    };
    const leave = () => {
      mouse = null;
    };
    const publish = () => {
      const view = sample(latest.current, mouse);
      if (!view) return;
      const now = Date.now(),
        key = JSON.stringify(view);
      if (previous === key && now - last < 3000) return;
      if (sendRaw({ type: 'canvas_context_set', recipient, view })) {
        previous = key;
        last = now;
      }
    };
    publish();
    const timer = setInterval(publish, 125);
    window.addEventListener('pointermove', move, true);
    document.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
      sendRaw({ type: 'canvas_context_close' });
    };
  }, [recipient, sendRaw]);
  async function capture() {
    close();
    try {
      const shot = await takeSnapshot();
      setImage(shot);
    } catch {
      setNotice('캡처를 전송할 수 없습니다.');
    }
    setOpen(true);
  }
  return (
    <>
      <button
        type="button"
        className="canvas-monitor-trigger"
        aria-pressed={!!recipient}
        onClick={() => setOpen(true)}
      >
        MCP{recipient ? ' ●' : ''}
      </button>
      {open &&
        createPortal(
          <IdeDialog title="MCP" close={close}>
            <div className="mcp-dialog-tabs" role="tablist" aria-label={ui('MCP 작업')}>
              <button
                type="button"
                role="tab"
                aria-selected={dialogTab === 'setup'}
                className={dialogTab === 'setup' ? 'is-active' : ''}
                onClick={() => setDialogTab('setup')}
              >
                {ui('MCP 서버 등록')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dialogTab === 'share'}
                className={dialogTab === 'share' ? 'is-active' : ''}
                onClick={() => setDialogTab('share')}
              >
                {ui('컨텍스트 공유')}
              </button>
            </div>
            {notice && <p role="status">{ui(notice)}</p>}
            {dialogTab === 'setup' ? (
              <McpSetupPanel
                canvasId={canvasId}
                serverOrigin={window.location.origin}
                onOpenSettings={onOpenSettings ? () => { close(); onOpenSettings(); } : null}
              />
            ) : image ? (
              <>
                <p>
                  {ui('계정 #{id}에서 60초간 조회할 수 있습니다. 비밀 정보가 보이지 않는지 확인하세요.', {
                    id: recipient,
                  })}
                </p>
                <img
                  style={{ maxHeight: '50vh', maxWidth: '100%' }}
                  alt={ui('전송할 캡처')}
                  src={'data:image/jpeg;base64,' + image}
                />
                <button
                  className="primary"
                  onClick={() => {
                    const ok = sendRaw({ type: 'canvas_context_image', image });
                    setImage('');
                    setNotice(ok ? '캡처 전송 요청 · 60초 후 만료' : '캡처를 전송할 수 없습니다.');
                  }}
                >
                  {ui('이 화면 공유')}
                </button>
              </>
            ) : recipient ? (
              <>
                <strong>MCP #{recipient}</strong>
                <button
                  onClick={() => {
                    setRecipient('');
                    close();
                  }}
                >
                  {ui('공유 중지 및 캡처 삭제')}
                </button>
                <button onClick={capture}>{ui('화면 한 장 캡처 후 검토')}</button>
              </>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setRecipient(e.currentTarget.elements.targetId.value);
                  close();
                }}
              >
                <p>
                  {ui(
                    '내가 만든 계정에 화면 좌표, 포인터, 선택한 객체와 코드·노트북 선택 범위 및 본문 최대 2,000자를 공유합니다. 화면 캡처는 별도 확인 후 전송합니다.',
                  )}
                </p>
                <label>
                  {ui('같은 그룹의 에이전트 또는 봇 사용자 ID')}
                  <input name="targetId" required inputMode="numeric" pattern="[1-9][0-9]{0,9}" />
                </label>
                <button className="primary">{ui('공유 시작')}</button>
              </form>
            )}
          </IdeDialog>,
          document.querySelector('.canvas-app-page') || document.body,
        )}
    </>
  );
}
