import ServicePanel, { useServiceWidth } from './ServicePanel.jsx';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ui, intlLocale } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import MarkdownText from '../../components/MarkdownText.jsx';
import { MessageLinkPreviews } from '../../components/LinkPreview.jsx';
import MentionComposer from '../comments/MentionComposer.jsx';
import ChannelList from '../../components/canvas/ChannelList.jsx';
import ChatMediaAttachments from '../../components/canvas/ChatMediaAttachments.jsx';
import VoiceMeter from '../voice/VoiceMeter.jsx';
import UserAvatar from '../../components/account/UserAvatar.jsx';
import {
  CHAT_MEDIA_ACCEPT,
  MAX_CHAT_MEDIA,
  chatMediaFileType,
  composeChatMessageWithMedia,
  parseChatMessageMedia,
  validateChatMediaFile,
} from '../chat/chatMedia.js';
import { useLatestMessages } from '../comments/useLatestMessages.js';
import './channel-service.css';

const VOICE_ERRORS = {
  VOICE_MIC_DENIED: '마이크 접근을 허용해 주세요.',
  VOICE_MIC_FAILED: '마이크를 사용할 수 없습니다.',
  VOICE_RELAY_UNAVAILABLE: '미디어 중계 서버에 연결할 수 없습니다. 잠시 후 다시 시도해주세요.',
  VOICE_CONNECTION_FAILED: '음성 연결을 복구하지 못했습니다. 다시 시도해 주세요.',
  VOICE_RECONNECT_TIMEOUT: '연결 복구 시간이 초과되어 통화를 종료했습니다. 다시 참여해 주세요.',
  VOICE_PLAY_BLOCKED: '소리를 재생하려면 클릭해 주세요.',
  VOICE_SCREEN_AUDIO_FAILED: '화면 공유 오디오를 전송하지 못했습니다. 화면 공유를 다시 시작해주세요.',
  VOICE_SCREEN_FAILED: '화면 공유를 시작할 수 없습니다.',
};

async function copyPlainText(text) {
  const value = String(text ?? '');
  if (!value) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* fallback */ }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function revokePreviews(list) {
  for (const item of list || []) {
    if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
  }
}

/**
 * Discord-inspired full-screen communication service powered directly by the
 * canvas's real text/voice channels, SFU voice/screen-share engine, and ACL groups.
 */
export default function ChannelServiceView({
  canvasName,
  user,
  token,
  connection,
  canWrite,
  voice,
  channels,
  messages,
  message,
  setMessage,
  submitMessage,
  chatHistoryLoading,
  hasOlderMessages,
  loadOlderMessages,
  chatMessageTotal,
  participants,
  onlineParticipants,
  settings,
  highlight,
  onHighlightVisible,
  onHighlightExpired,
  onUploadChatMedia,
  onOpenCanvas,
  onOpenParticipants,
  onOpenSettings,
}) {
  const locale = useUiLocale();
  const fieldId = useId();
  const listRef = useRef(null);
  const fileInputRef = useRef(null);
  const loadingOlderRef = useRef(false);
  const mountedRef = useRef(true);
  const pendingRef = useRef([]);
  const dragDepth = useRef(0);

  const [layoutRef, width] = useServiceWidth();
  const compact = width < 800;
  const [drawer, setDrawer] = useState('');
  useEffect(() => { setDrawer(''); }, [compact]);
  const [pane, setPane] = useState(() => (voice?.state.active ? 'voice' : 'text'));
  const [channelQuery, setChannelQuery] = useState('');
  const [messageQuery, setMessageQuery] = useState('');
  const rosterOverlay = width < 1140;
  useEffect(() => { if (!rosterOverlay) setDrawer(''); }, [rosterOverlay]);
  const [showMembers, setShowMembers] = useState(true);
  const membersVisible = rosterOverlay ? drawer === 'members' : showMembers;
  const [copiedId, setCopiedId] = useState(null);
  const [pendingMedia, setPendingMedia] = useState([]);
  const [mediaNotice, setMediaNotice] = useState('');
  const [dragActive, setDragActive] = useState(false);

  pendingRef.current = pendingMedia;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokePreviews(pendingRef.current);
    };
  }, []);

  useEffect(() => {
    setMediaNotice('');
  }, [channels?.activeText]);

  useLatestMessages(listRef, messages, 'chat', highlight, onHighlightVisible, {
    followNearBottom: true,
    totalCount: chatMessageTotal,
    onHighlightExpired,
  });

  if (!chatHistoryLoading) loadingOlderRef.current = false;

  const loadAtTop = () => {
    if (listRef.current?.clientHeight && listRef.current.scrollTop <= 1 && hasOlderMessages && !chatHistoryLoading && !loadingOlderRef.current) {
      loadingOlderRef.current = true;
      loadOlderMessages?.();
    }
  };

  const composerDisabled = !canWrite || connection !== 'connected';
  const canAttachMedia = Boolean(onUploadChatMedia && !composerDisabled);

  const enqueueMediaFiles = useCallback(async rawFiles => {
    if (!onUploadChatMedia || composerDisabled) return;
    const files = Array.from(rawFiles || []).filter(Boolean);
    if (!files.length) return;
    setMediaNotice('');
    const slots = Math.max(0, MAX_CHAT_MEDIA - pendingRef.current.length);
    if (slots <= 0) {
      setMediaNotice(ui('메시지당 미디어는 최대 6개까지 첨부할 수 있습니다.'));
      return;
    }
    for (const file of files.slice(0, slots)) {
      const check = validateChatMediaFile(file);
      if (!check.ok) {
        setMediaNotice(ui(check.error));
        continue;
      }
      const id = `discord-media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const previewUrl = check.mediaType === 'image' && typeof URL?.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';
      setPendingMedia(cur => [...cur, { id, name: file.name || check.mediaType, mediaType: check.mediaType, previewUrl, uploadedUrl: '', uploading: true }]);
      try {
        const res = await onUploadChatMedia(file);
        if (!mountedRef.current) {
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          return;
        }
        const uploadedUrl = typeof res === 'string' ? res : (res?.url || res?.src || '');
        if (!uploadedUrl) throw new Error('미디어를 업로드하지 못했습니다.');
        setPendingMedia(cur => cur.map(item => (item.id === id ? { ...item, uploadedUrl, uploading: false } : item)));
      } catch (err) {
        if (!mountedRef.current) return;
        setMediaNotice(err?.message || ui('미디어를 업로드하지 못했습니다.'));
        setPendingMedia(cur => cur.filter(item => {
          if (item.id !== id) return true;
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
          return false;
        }));
      }
    }
  }, [onUploadChatMedia, composerDisabled]);

  const uploadingMedia = pendingMedia.some(item => item.uploading);
  const readyMedia = pendingMedia.filter(item => item.uploadedUrl && !item.uploading);
  const canSubmitChat = !uploadingMedia && (Boolean(message.trim()) || readyMedia.length > 0);

  const handleSubmitChat = event => {
    if (uploadingMedia) return;
    const composed = readyMedia.length ? composeChatMessageWithMedia(message, readyMedia) : message.trim();
    if (!composed) return;
    const sent = readyMedia.length ? submitMessage(event, composed) : submitMessage(event);
    if (sent !== false && readyMedia.length) {
      revokePreviews(pendingRef.current);
      setPendingMedia([]);
      setMediaNotice('');
    }
  };

  const handlePaste = event => {
    if (!canAttachMedia) return;
    const files = [];
    if (event.clipboardData?.files?.length) files.push(...event.clipboardData.files);
    else if (event.clipboardData?.items?.length) {
      for (const item of event.clipboardData.items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    const media = files.filter(f => Boolean(chatMediaFileType(f)) || /^image\/|^video\//i.test(f?.type || ''));
    if (!media.length) return;
    event.preventDefault();
    event.stopPropagation();
    void enqueueMediaFiles(media);
  };

  const activeTextChannel = channels?.text?.find(ch => ch.id === channels.activeText) || channels?.text?.[0];
  const activeVoiceChannel = channels?.voice?.find(ch => ch.id === voice?.state.channel) || channels?.voice?.[0];

  const filteredTextChannels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase();
    if (!q) return channels?.text || [];
    return (channels?.text || []).filter(ch => ch.name.toLowerCase().includes(q));
  }, [channels?.text, channelQuery]);

  const filteredVoiceChannels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase();
    if (!q) return channels?.voice || [];
    return (channels?.voice || []).filter(ch => ch.name.toLowerCase().includes(q));
  }, [channels?.voice, channelQuery]);

  const visibleMessages = useMemo(() => {
    const q = messageQuery.trim().toLowerCase();
    if (!q) return messages || [];
    return (messages || []).filter(entry =>
      String(entry.text || '').toLowerCase().includes(q) ||
      String(entry.sender || '').toLowerCase().includes(q),
    );
  }, [messages, messageQuery]);

  const roster = useMemo(() => {
    const onlineKeys = new Set((onlineParticipants || []).map(p => `${p.nickname}#${p.tag_number}`));
    const groupsByMember = new Map();
    for (const [groupName, people] of Object.entries(settings?.groups || {})) {
      for (const person of people || []) {
        const key = `${person.nickname}#${person.tag_number}`;
        if (!groupsByMember.has(key)) groupsByMember.set(key, []);
        groupsByMember.get(key).push(groupName);
      }
    }
    const allPeople = (settings?.participants?.length ? settings.participants : participants) || [];
    const seen = new Set();
    const online = [];
    const offline = [];
    for (const person of allPeople) {
      const key = `${person.nickname}#${person.tag_number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = {
        ...person,
        key,
        online: onlineKeys.has(key),
        groups: groupsByMember.get(key) || [],
        isAdmin: (groupsByMember.get(key) || []).includes('admin-group'),
      };
      if (entry.online) online.push(entry);
      else offline.push(entry);
    }
    return { online, offline };
  }, [settings, participants, onlineParticipants]);

  const voiceState = voice?.state;
  const voiceCall = voice?.call;
  const voiceParticipantCount = (voiceState?.participants?.length || 0) + (voiceState?.active ? 1 : 0);

  return (
    <div ref={layoutRef} className="channel-service-layout" data-testid="channel-service-view">
      {/* Left Discord-style server/channel sidebar */}
      <ServicePanel compact={compact} open={!compact || drawer === 'channels'}
        onDismiss={() => setDrawer('')} className="channel-service-sidebar" label={ui('채널 목록')}>
        <div className="channel-sidebar-header">
          <div className="channel-sidebar-server">
            <span className="channel-server-badge">{(canvasName || 'A').slice(0, 1).toUpperCase()}</span>
            <div className="channel-server-meta">
              <strong>{canvasName || ui('공유 캔버스')}</strong>
              <small>{roster.online.length} {ui('온라인')} · {roster.online.length + roster.offline.length} {ui('멤버')}</small>
            </div>
          </div>
          <div className="channel-sidebar-search">
            <Icon name="search" size={13} />
            <input
              id={`${fieldId}-channel-search`}
              name="channel-service-search"
              type="search"
              placeholder={ui('채널 검색…')}
              value={channelQuery}
              onChange={e => setChannelQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="channel-sidebar-scroll">
          {channels && (
            <>
              <ChannelList
                kind="text"
                channels={filteredTextChannels}
                categories={channels.categories}
                activeId={pane === 'text' ? channels.activeText : null}
                unread={channels.unread}
                canManage={channels.canManage}
                groupAccess={channels.groupAccess}
                onSelect={id => {
                  setDrawer('');
                  channels.selectText(id);
                  setPane('text');
                }}
                onCreate={(type, name, categoryId, accessGroups) => {
                  const ok = channels.create(type, name, categoryId, accessGroups);
                  if (ok) {
                    setDrawer('');
                    setPane(type === 'voice' ? 'voice' : 'text');
                  }
                  return ok;
                }}
                onRename={channels.rename}
                onUpdateGroups={channels.updateGroups}
                onDelete={channels.remove}
                onCreateCategory={channels.createCategory}
                onRenameCategory={channels.renameCategory}
                onDeleteCategory={channels.removeCategory}
                onMoveChannel={channels.moveChannel}
                onReorderCategory={channels.reorderCategory}
              />

              <ChannelList
                kind="voice"
                channels={filteredVoiceChannels}
                categories={channels.categories}
                activeId={pane === 'voice' ? voiceState?.channel : null}
                joinedId={voiceState?.active ? voiceState.channel : null}
                members={voiceState?.channelMembers || {}}
                canManage={channels.canManage}
                groupAccess={channels.groupAccess}
                onSelect={id => {
                  setDrawer('');
                  if (voiceState?.active) voiceCall?.join(id);
                  else voiceCall?.setChannel(id);
                  setPane('voice');
                }}
                onCreate={(type, name, categoryId, accessGroups) => {
                  const ok = channels.create(type, name, categoryId, accessGroups);
                  if (ok) {
                    setDrawer('');
                    setPane(type === 'voice' ? 'voice' : 'text');
                  }
                  return ok;
                }}
                onRename={channels.rename}
                onUpdateGroups={channels.updateGroups}
                onDelete={channels.remove}
                onCreateCategory={channels.createCategory}
                onRenameCategory={channels.renameCategory}
                onDeleteCategory={channels.removeCategory}
                onMoveChannel={channels.moveChannel}
                onReorderCategory={channels.reorderCategory}
              />
            </>
          )}
        </div>

        {/* Classic Discord Bottom Voice & User Bar */}
        <div className="channel-user-dock">
          {voiceState?.active && (
            <div className="channel-voice-status-bar">
              <button type="button" className="channel-voice-status-info" onClick={() => { setDrawer(''); setPane('voice'); }}>
                <span className="channel-voice-connected-label">
                  <i aria-hidden="true" />
                  {ui(voiceState.reconnecting ? '통화 재연결 중…' : '음성 연결됨')}
                </span>
                <small>🔊 {activeVoiceChannel?.name || ui('일반 통화')}</small>
              </button>
              <div className="channel-voice-quick-actions">
                <button
                  type="button"
                  className={voiceState.screenSharing ? 'is-active' : ''}
                  title={ui(voiceState.screenSharing ? '화면 공유 중지' : '화면 공유')}
                  disabled={voiceState.screenPending}
                  onClick={() => (voiceState.screenSharing ? voiceCall?.stopScreen() : voiceCall?.startScreen())}
                >
                  <Icon name="video" size={14} />
                </button>
                <button
                  type="button"
                  className="is-danger"
                  title={ui('통화 나가기')}
                  onClick={() => voiceCall?.leave()}
                >
                  <Icon name="logout" size={14} />
                </button>
              </div>
            </div>
          )}

          <div className="channel-self-bar">
            <div className="channel-self-profile">
              <UserAvatar user={user} token={token} className="avatar-small" />
              <div className="channel-self-copy">
                <strong>{user?.nickname || ui('사용자')}</strong>
                <small>#{user?.tag_number ?? '—'}</small>
              </div>
            </div>
            <div className="channel-self-controls">
              <button
                type="button"
                className={voiceState?.active && voiceState.muted ? 'is-muted' : ''}
                title={ui(voiceState?.active ? (voiceState.muted ? '마이크 켜기' : '마이크 끄기') : '음성 통화 참여')}
                onClick={() => {
                  if (voiceState?.active) voiceCall?.mute();
                  else {
                    setDrawer('');
                    setPane('voice');
                    voiceCall?.join(voiceState?.channel || 'general');
                  }
                }}
              >
                <Icon name="microphone" size={15} />
              </button>
              <button
                type="button"
                className={voiceState?.active && voiceState.deafened ? 'is-muted' : ''}
                title={ui(voiceState?.deafened ? '소리 켜기' : '소리 끄기')}
                disabled={!voiceState?.active}
                onClick={() => voiceCall?.deafen()}
              >
                <Icon name={voiceState?.deafened ? 'volumeOff' : 'volume'} size={15} />
              </button>
              <button type="button" title={ui('캔버스 설정')} onClick={() => { setDrawer(''); onOpenSettings?.(); }}>
                <Icon name="settings" size={15} />
              </button>
            </div>
          </div>
        </div>
      </ServicePanel>

      {/* Center Main Area: Text Chat OR Voice/Screen Stage */}
      <main
        className={`channel-service-main${dragActive ? ' is-drag-over' : ''}`}
        onDragEnter={event => {
          if (pane !== 'text' || !canAttachMedia || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
          event.preventDefault();
          dragDepth.current += 1;
          setDragActive(true);
        }}
        onDragOver={event => {
          if (pane !== 'text' || !canAttachMedia || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={event => {
          if (!dragActive) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0 || !event.currentTarget.contains(event.relatedTarget)) {
            dragDepth.current = 0;
            setDragActive(false);
          }
        }}
        onDrop={event => {
          dragDepth.current = 0;
          setDragActive(false);
          if (pane !== 'text' || !canAttachMedia || !event.dataTransfer?.files?.length) return;
          event.preventDefault();
          event.stopPropagation();
          void enqueueMediaFiles(event.dataTransfer.files);
        }}
      >
        <header className="channel-main-header">
          {compact && <button type="button" className="channel-header-btn" aria-label={ui('채널 목록')}
            onClick={() => setDrawer('channels')}><Icon name="chat" size={17} /><span>{ui('채널 목록')}</span></button>}
          <div className="channel-main-title">
            <Icon name={pane === 'voice' ? 'volume' : 'hash'} size={18} />
            <h2>{pane === 'voice' ? (activeVoiceChannel?.name || ui('일반 통화')) : (activeTextChannel?.name || ui('일반 채팅'))}</h2>
            <span className="channel-main-pill">
              {pane === 'voice'
                ? `${ui('참가자')} ${voiceParticipantCount}`
                : `${messages.length} ${ui('메시지')}`}
            </span>
          </div>

          <div className="channel-main-actions">
            {pane === 'text' && (
              <div className="channel-message-search">
                <Icon name="search" size={13} />
                <input
                  id={`${fieldId}-msg-search`}
                  name="channel-message-search"
                  type="search"
                  placeholder={ui('메시지 검색')}
                  value={messageQuery}
                  onChange={e => setMessageQuery(e.target.value)}
                />
              </div>
            )}
            <button
              type="button"
              className="channel-header-btn"
              aria-label={ui(pane === 'text' ? '통화 스테이지' : '채팅으로')}
              onClick={() => setPane(pane === 'text' ? 'voice' : 'text')}
            >
              <Icon name={pane === 'text' ? 'microphone' : 'chat'} size={14} />
              <span>{ui(pane === 'text' ? '통화 스테이지' : '채팅으로')}</span>
            </button>
            <button
              type="button"
              className="channel-header-btn"
              onClick={onOpenCanvas}
              title={ui('캔버스에서 작업 계속하기 (통화 유지)')}
            >
              <Icon name="grid" size={14} />
              <span>{ui('캔버스로')}</span>
            </button>
            <button
              type="button"
              className={`channel-header-btn${membersVisible ? ' is-active' : ''}`}
              aria-pressed={membersVisible}
              onClick={() => rosterOverlay ? setDrawer('members') : setShowMembers(v => !v)}
              title={ui('멤버 목록')}
            >
              <Icon name="user" size={14} />
            </button>
          </div>
        </header>

        {pane === 'text' ? (
          <div className="channel-text-workspace">
            {hasOlderMessages && (
              <div className="channel-load-older-bar">
                <button type="button" onClick={loadOlderMessages} disabled={chatHistoryLoading}>
                  <Icon name={chatHistoryLoading ? 'reset' : 'chevron'} size={13} />
                  <span>{ui(chatHistoryLoading ? '이전 메시지 불러오는 중…' : '이전 메시지 불러오기')}</span>
                </button>
              </div>
            )}

            <div
              className="channel-message-stream"
              ref={listRef}
              onScroll={loadAtTop}
              onWheel={event => { if (event.deltaY < 0) loadAtTop(); }}
            >
              {visibleMessages.length > 0 ? (
                visibleMessages.map((entry, idx) => {
                  const prev = visibleMessages[idx - 1];
                  const grouped = prev && prev.sender === entry.sender && (entry.time - prev.time) < 5 * 60_000;
                  const parsed = parseChatMessageMedia(entry.text);
                  return (
                    <article
                      key={entry.id}
                      data-message-id={entry.id}
                      className={`discord-message${grouped ? ' is-grouped' : ''}${entry.own ? ' is-own' : ''}${highlight === entry.id ? ' is-highlighted' : ''}`}
                    >
                      {!grouped ? (
                        <div className="discord-message-avatar" aria-hidden="true">
                          {entry.sender.slice(0, 1).toUpperCase()}
                        </div>
                      ) : (
                        <div className="discord-message-gutter">
                          <time>
                            {entry.time.toLocaleTimeString(intlLocale(locale), { hour: '2-digit', minute: '2-digit' })}
                          </time>
                        </div>
                      )}
                      <div className="discord-message-body">
                        {!grouped && (
                          <div className="discord-message-meta">
                            <strong>{entry.sender}</strong>
                            <time>
                              {entry.time.toLocaleTimeString(intlLocale(locale), { hour: '2-digit', minute: '2-digit' })}
                            </time>
                          </div>
                        )}
                        <div className="discord-message-content">
                          {parsed.displayText && <MarkdownText source={parsed.displayText} />}
                          <ChatMediaAttachments attachments={parsed.attachments} token={token} />
                          <MessageLinkPreviews
                            text={entry.text}
                            token={token}
                            transportReady={connection === 'connected'}
                            excludeUrls={parsed.mediaUrls}
                          />
                        </div>
                      </div>
                      <div className="discord-message-hover-actions">
                        <button
                          type="button"
                          title={ui(copiedId === entry.id ? '복사됨' : '메시지 복사')}
                          onClick={async () => {
                            if (await copyPlainText(entry.text)) {
                              setCopiedId(entry.id);
                              setTimeout(() => setCopiedId(cur => (cur === entry.id ? null : cur)), 1500);
                            }
                          }}
                        >
                          <Icon name={copiedId === entry.id ? 'check' : 'copy'} size={13} />
                        </button>
                      </div>
                    </article>
                  );
                })
              ) : (
                <div className="channel-empty-welcome">
                  <div className="channel-empty-hash"><Icon name="hash" size={32} /></div>
                  <h3>{ui('#{name} 채널에 오신 것을 환영해요!', { name: activeTextChannel?.name || ui('일반 채팅') })}</h3>
                  <p>{ui('이 채널의 대화와 첨부 파일은 캔버스 채팅 패널과 실시간으로 동기화됩니다.')}</p>
                </div>
              )}
            </div>

            {dragActive && (
              <div className="channel-drop-overlay" aria-hidden="true">
                <Icon name="image" size={26} />
                <span>{ui('이미지 또는 동영상을 놓아 첨부하세요')}</span>
              </div>
            )}

            <div className="channel-composer-dock">
              {onUploadChatMedia && (
                <input
                  id={`${fieldId}-media-upload`}
                  name="channel-service-media"
                  ref={fileInputRef}
                  type="file"
                  accept={CHAT_MEDIA_ACCEPT}
                  multiple
                  hidden
                  onChange={e => {
                    if (e.target.files?.length) void enqueueMediaFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              )}
              <MentionComposer
                label={ui('채팅 메시지 입력')}
                placeholder={`#${activeTextChannel?.name || ui('일반 채팅')} ${ui('에 메시지 보내기 (Markdown · @멘션 지원)')}`}
                value={message}
                onChange={setMessage}
                onSubmit={handleSubmitChat}
                participants={participants}
                disabled={composerDisabled}
                canSubmit={canSubmitChat}
                onPaste={handlePaste}
                leadingAction={onUploadChatMedia ? (
                  <button
                    type="button"
                    className="chat-attach-button"
                    disabled={!canAttachMedia || pendingMedia.length >= MAX_CHAT_MEDIA}
                    onClick={() => fileInputRef.current?.click()}
                    title={ui('이미지 또는 동영상 첨부')}
                  >
                    <Icon name="paperclip" size={16} />
                  </button>
                ) : null}
                topSlot={(pendingMedia.length > 0 || mediaNotice) ? (
                  <div className="chat-pending-media-wrap">
                    {pendingMedia.length > 0 && (
                      <ul className="chat-pending-media">
                        {pendingMedia.map(item => (
                          <li key={item.id} className={`chat-pending-media-item${item.uploading ? ' is-uploading' : ''}`}>
                            {item.previewUrl ? <img src={item.previewUrl} alt={item.name} /> : <span className="chat-pending-media-icon"><Icon name={item.mediaType === 'video' ? 'video' : 'image'} size={16} /></span>}
                            <span className="chat-pending-media-name">{item.name}</span>
                            {item.uploading && <span className="chat-pending-media-status">{ui('업로드 중…')}</span>}
                            <button
                              type="button"
                              className="chat-pending-media-remove"
                              onClick={() => setPendingMedia(cur => cur.filter(entry => {
                                if (entry.id !== item.id) return true;
                                if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
                                return false;
                              }))}
                            >
                              <Icon name="close" size={11} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {mediaNotice && <p className="chat-media-notice" role="alert">{mediaNotice}</p>}
                  </div>
                ) : null}
              />
            </div>
          </div>
        ) : (
          /* Discord-style Voice & Screen Share Stage */
          <div className="channel-voice-stage">
            {voiceState?.error && (
              <div className="channel-voice-banner is-error" role="alert">
                <span>{ui(VOICE_ERRORS[voiceState.error] || '마이크를 사용할 수 없습니다.')}</span>
                {voiceState.error === 'VOICE_CONNECTION_FAILED' && (
                  <button type="button" onClick={() => voiceCall?.retry()}>{ui('연결 다시 시도')}</button>
                )}
                {voiceState.error === 'VOICE_PLAY_BLOCKED' && (
                  <button type="button" onClick={() => voiceCall?.resumeAudio()}>{ui('소리 재생')}</button>
                )}
              </div>
            )}

            {voiceState?.screenSharing && (
              <div className="channel-voice-banner">
                <span>{ui(voiceState.screenAudio ? '화면과 시스템 소리를 함께 공유하고 있습니다.' : '화면을 공유 중입니다 (오디오 미포함).')}</span>
                {voiceState.screenAudio && (
                  <label className="channel-stage-slider">
                    <span>{ui('공유 음량')}</span>
                    <input
                      id={`${fieldId}-stage-screen-vol`}
                      name="stage-screen-volume"
                      type="range"
                      min="0"
                      max="100"
                      value={voiceState.screenAudioVolume}
                      onChange={e => voiceCall?.setScreenAudioVolume(e.target.value)}
                    />
                    <output>{voiceState.screenAudioVolume}%</output>
                  </label>
                )}
              </div>
            )}

            <div className="channel-voice-grid">
              {voiceState?.active && (
                <article className="voice-stage-card is-self">
                  <div className="voice-stage-avatar-wrap">
                    <VoiceMeter call={voiceCall} self muted={voiceState.muted || voiceState.reconnecting}>
                      <span className="voice-stage-initial">{(user?.nickname || '?').slice(0, 1).toUpperCase()}</span>
                    </VoiceMeter>
                  </div>
                  <div className="voice-stage-card-foot">
                    <strong>{user?.nickname || ui('나')} <small>({ui('나')})</small></strong>
                    <span className={`voice-stage-badge${voiceState.muted ? ' is-muted' : ' is-live'}`}>
                      {ui(voiceState.muted ? '음소거' : voiceState.reconnecting ? '재연결 중' : '말하는 중 가능')}
                    </span>
                  </div>
                </article>
              )}

              {(voiceState?.participants || []).map(peer => (
                <article key={peer.peer_id} className="voice-stage-card">
                  <div className="voice-stage-avatar-wrap">
                    <VoiceMeter call={voiceCall} peerId={peer.peer_id} muted={!voiceState.active || peer.voice_muted || voiceState.reconnecting}>
                      <span className="voice-stage-initial">{(peer.nickname || '?').slice(0, 1).toUpperCase()}</span>
                    </VoiceMeter>
                  </div>
                  <div className="voice-stage-card-foot">
                    <strong>{peer.nickname}<small>#{peer.tag_number}</small></strong>
                    <span className={`voice-stage-badge${peer.voice_muted ? ' is-muted' : ' is-live'}`}>
                      {ui(peer.voice_muted ? '음소거' : !voiceState.active ? '참여 중' : peer.status === 'connected' ? '연결됨' : '연결 중')}
                    </span>
                  </div>
                  <div className="voice-stage-peer-controls">
                    <label>
                      <Icon name={peer.volume === 0 ? 'volumeOff' : 'volume'} size={12} />
                      <input
                        id={`${fieldId}-stage-vol-${peer.peer_id}`}
                        name={`stage-peer-vol-${peer.peer_id}`}
                        type="range"
                        min="0"
                        max="100"
                        value={peer.volume}
                        onChange={e => voiceCall?.setPeerVolume(peer.peer_id, Number(e.target.value))}
                      />
                      <output>{peer.volume}%</output>
                    </label>
                    {peer.screen_sharing && (
                      <button
                        type="button"
                        className="voice-stage-watch-btn"
                        disabled={!voiceState.active}
                        onClick={() => voiceCall?.watchScreen(peer.peer_id)}
                      >
                        <Icon name="video" size={13} />
                        <span>{ui('공유 화면 보기')}</span>
                      </button>
                    )}
                  </div>
                </article>
              ))}

              {voiceParticipantCount === 0 && (
                <div className="channel-voice-empty">
                  <div className="channel-empty-hash"><Icon name="microphone" size={30} /></div>
                  <h3>{activeVoiceChannel?.name || ui('일반 통화')}</h3>
                  <p>{ui('아직 통화에 참여한 멤버가 없습니다. 참여 버튼을 눌러 음성 대화나 화면 공유를 시작해보세요.')}</p>
                </div>
              )}
            </div>

            {/* Centered floating call controls */}
            <div className="channel-voice-stage-controls">
              {!voiceState?.active ? (
                <button
                  type="button"
                  className="voice-stage-primary-btn"
                  disabled={!voiceState?.ready || voiceState?.pending}
                  onClick={() => voiceCall?.join(voiceState?.channel || 'general')}
                >
                  <Icon name="microphone" size={17} />
                  <span>{ui(voiceState?.pending ? '마이크 연결 중…' : '통화 참여하기')}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className={`voice-stage-round-btn${voiceState.muted ? ' is-toggled' : ''}`}
                    onClick={() => voiceCall?.mute()}
                    title={ui(voiceState.muted ? '마이크 켜기' : '마이크 끄기')}
                  >
                    <Icon name="microphone" size={18} />
                    <span>{ui(voiceState.muted ? '마이크 켜기' : '음소거')}</span>
                  </button>
                  <button
                    type="button"
                    className={`voice-stage-round-btn${voiceState.deafened ? ' is-toggled' : ''}`}
                    onClick={() => voiceCall?.deafen()}
                    title={ui(voiceState.deafened ? '소리 켜기' : '소리 끄기')}
                  >
                    <Icon name={voiceState.deafened ? 'volumeOff' : 'volume'} size={18} />
                    <span>{ui(voiceState.deafened ? '소리 켜기' : '헤드셋 끄기')}</span>
                  </button>
                  <button
                    type="button"
                    className={`voice-stage-round-btn${voiceState.screenSharing ? ' is-accent' : ''}`}
                    disabled={voiceState.screenPending}
                    onClick={() => (voiceState.screenSharing ? voiceCall?.stopScreen() : voiceCall?.startScreen())}
                    title={ui(voiceState.screenSharing ? '화면 공유 중지' : '화면 공유')}
                  >
                    <Icon name="video" size={18} />
                    <span>{ui(voiceState.screenSharing ? '공유 중지' : '화면 공유')}</span>
                  </button>
                  <button
                    type="button"
                    className="voice-stage-round-btn is-danger"
                    onClick={() => voiceCall?.leave()}
                    title={ui('통화 나가기')}
                  >
                    <Icon name="logout" size={18} />
                    <span>{ui('나가기')}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Right Member Roster */}
        <ServicePanel compact={rosterOverlay} right open={rosterOverlay ? drawer === 'members' : showMembers}
          onDismiss={() => setDrawer('')} className="channel-service-members" label={ui('참여자 목록')}>
          <div className="channel-members-header">
            <strong>{ui('멤버')}</strong>
            {settings?.can_manage && (
              <button type="button" onClick={() => { setDrawer(''); onOpenParticipants?.(); }} title={ui('참여자 관리')}>
                <Icon name="settings" size={13} />
              </button>
            )}
          </div>
          <div className="channel-members-scroll">
            <section>
              <h4>{ui('온라인')} — {roster.online.length}</h4>
              <ul>
                {roster.online.map(person => (
                  <li key={person.key} className="channel-member-item is-online">
                    <div className="channel-member-avatar-wrap">
                      <UserAvatar user={person} token={token} className="avatar-small" />
                      <i className="channel-status-dot is-online" aria-hidden="true" />
                    </div>
                    <div className="channel-member-meta">
                      <strong>{person.nickname}<small>#{person.tag_number}</small></strong>
                      <div className="channel-member-groups">
                        {person.groups.slice(0, 2).map(g => (
                          <span key={g} className={g === 'admin-group' ? 'is-admin' : ''}>{g}</span>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {roster.offline.length > 0 && (
              <section>
                <h4>{ui('오프라인')} — {roster.offline.length}</h4>
                <ul>
                  {roster.offline.map(person => (
                    <li key={person.key} className="channel-member-item is-offline">
                      <div className="channel-member-avatar-wrap">
                        <UserAvatar user={person} token={token} className="avatar-small" />
                        <i className="channel-status-dot" aria-hidden="true" />
                      </div>
                      <div className="channel-member-meta">
                        <strong>{person.nickname}<small>#{person.tag_number}</small></strong>
                        <div className="channel-member-groups">
                          {person.groups.slice(0, 2).map(g => (
                            <span key={g} className={g === 'admin-group' ? 'is-admin' : ''}>{g}</span>
                          ))}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </ServicePanel>
    </div>
  );
}
