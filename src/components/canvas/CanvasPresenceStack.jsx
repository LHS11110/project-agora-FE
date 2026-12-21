import { useEffect, useId, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import UserAvatar from '../account/UserAvatar.jsx';
import Icon from '../Icon.jsx';
import './canvas-presence-stack.css';

export default function CanvasPresenceStack({ participants, token, onManage, watch }) {
  useUiLocale();
  const root = useRef(null), id = useId();
  const [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false), [pinned, setPinned] = useState(false);
  const open = hovered || focused || pinned;
  const search = useRef(null);
  const [query, setQuery] = useState('');
  useEffect(() => { if (!open) setQuery(''); }, [open]);
  const targets = new Map();
  for (const user of watch?.state.users ?? []) {
    if (!user.watching_id && user.id !== watch.state.self_id) targets.set(`${user.nickname}#${Number(user.tag_number)}`, user);
  }
  const matches = participants.filter(person =>
    `${person.nickname}#${person.tag_number}`.toLowerCase().includes(query.trim().toLowerCase())
  ).map(person => ({
    person,
    target: !person.isSelf && targets.get(`${person.nickname}#${Number(person.tag_number)}`),
  }));
  const jump = target => {
    if (target && !watch.state.watching_id && watch.locate(target.id)) close();
  };
  const close = () => { setHovered(false); setFocused(false); setPinned(false); };
  useEffect(() => {
    if (!pinned) return undefined;
    const outside = event => { if (!root.current?.contains(event.target)) close(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [pinned]);
  return <div ref={root} className="canvas-presence-stack" data-open={open}
    onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }} onPointerLeave={() => setHovered(false)}
    onFocusCapture={() => setFocused(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setFocused(false); setPinned(false); } }}
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <button type="button" className="presence-stack-trigger" aria-label={ui('현재 접속 중인 사용자 {count}', {count:participants.length})}
      aria-expanded={open} aria-controls={id} onClick={() => { if (pinned) close(); else { setPinned(true); search.current?.focus(); } }}>
      <span className="presence-overlapping-avatars" aria-hidden="true">{participants.slice(0,4).map((person,index) =>
        <span className="presence-avatar-card" style={{zIndex:4-index}} key={`${person.nickname}#${person.tag_number}`}><UserAvatar user={person} token={token} /></span>)}
        {!participants.length && <Icon name="user" size={20} />}
      </span>
      {participants.length>4 && <span className="presence-overflow">+{participants.length-4}</span>}
    </button>
    <section id={id} className="presence-fanout" aria-label={ui('현재 접속 중인 사용자')} aria-hidden={!open} inert={open ? undefined : ''}>
      <input className="presence-search" type="search" ref={search} value={query}
        placeholder={ui('닉네임 또는 #태그 검색')} aria-label={ui('닉네임 또는 #태그 검색')}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape') return;
          event.stopPropagation();
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            jump(matches.find(row => row.target)?.target);
          }
        }} />
      {!matches.length && <p role="status">{ui('검색 결과가 없습니다.')}</p>}
      <ul>{matches.map(({person,target},index) => <li className="presence-person-card" style={{'--presence-order':Math.min(index,6)}} key={`${person.nickname}#${person.tag_number}`}>
        <UserAvatar user={person} token={token} /><span className="presence-person-name"><strong>{person.nickname}{person.isSelf && <small>{ui('나')}</small>}</strong><span>#{person.tag_number}</span></span><i aria-hidden="true" />
        {target && <>
          {!watch.state.watching_id && <button type="button" className="presence-jump"
            aria-label={ui('{name} 위치로 이동', {name: person.nickname + '#' + person.tag_number})}
            onClick={() => jump(target)}>{ui('이동')}</button>}
          <button type="button" className="presence-watch-button" onClick={() => { watch.follow(target.id); close(); }}>
            {ui(watch.state.watching_id === target.id ? '관전 중' : '관전하기')}
          </button>
        </>}
      </li>)}</ul>
      {watch?.state.watching_id&&<div className="presence-watch-actions"><span>{ui('다른 사용자의 시점을 보고 있습니다.')}</span><button type="button" onClick={()=>{watch.leave();close();}}>{ui('관전 종료')}</button></div>}
      <button type="button" className="presence-manage-button" onClick={() => { close(); onManage(); }}><Icon name="user" size={14} />{ui('참여자 관리')}</button>
    </section>
  </div>;
}
