import { memo } from 'react';
import { ui } from '../../i18n/locale.js';
import { filterPeerCursors } from './desktopModel.js';

/**
 * Renders simultaneous collaborator cursors over the remote desktop canvas.
 * X11 keeps a single OS pointer focus, while each collaborator's real normalized
 * position, color, nickname pill, and click ripple are synchronized over JSON frames.
 */
const DesktopCursorOverlay = memo(function DesktopCursorOverlay({
  users = [],
  selfId = '',
  rect = null,
}) {
  const peers = filterPeerCursors(users, selfId);
  if (!rect || rect.width <= 0 || rect.height <= 0 || !peers.length) return null;

  return (
    <div
      className="desktop-cursor-overlay"
      aria-hidden="true"
      data-testid="desktop-cursor-overlay"
      style={{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }}
    >
      {peers.map(peer => {
        const color = /^#[0-9a-f]{6}$/i.test(peer.color || '') ? peer.color : '#7c3aed';
        const left = `${(Number(peer.x) * 100).toFixed(3)}%`;
        const top = `${(Number(peer.y) * 100).toFixed(3)}%`;
        const nearRight = Number(peer.x) > 0.8;
        const nearBottom = Number(peer.y) > 0.88;
        return (
          <div
            key={peer.id}
            className={`desktop-peer-cursor${peer.clicking ? ' is-clicking' : ''}${nearRight ? ' is-flip-x' : ''}${nearBottom ? ' is-flip-y' : ''}`}
            data-peer-id={peer.id}
            style={{ left, top, '--peer-color': color }}
          >
            {peer.clicking && <span className="desktop-peer-ripple" />}
            <svg
              className="desktop-peer-arrow"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
            >
              <path
                d="M4.5 3L19 12.2L11.7 13.7L8.5 20.5L4.5 3Z"
                fill={color}
                stroke="#ffffff"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
            <span className="desktop-peer-pill">
              <span className="desktop-peer-name">{peer.nickname || ui('참여자')}</span>
              {peer.viewOnly && <span className="desktop-peer-ro">{ui('보기 전용')}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
});

export default DesktopCursorOverlay;
