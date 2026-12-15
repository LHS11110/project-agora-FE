import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  ACL_ROLE, BALANCER_ROLE, LB_ALGORITHMS, NETWORK_KIND_LABELS, NETWORK_PHASE_LABELS, ROUTER_ROLE, SWITCH_ROLE,
  networkPhase, parseAclRules, parseLbPorts, validateSwitchCidr,
} from './networkModel.js';
import './containers.css';

const stop = event => event.stopPropagation();
const never = () => () => {}, nothing = () => '';
const ICONS = { [SWITCH_ROLE]: 'networkSwitch', [ROUTER_ROLE]: 'router', [BALANCER_ROLE]: 'balancer', [ACL_ROLE]: 'shield' };
const ALGORITHM_LABELS = { 'round-robin': '라운드 로빈', random: '무작위', 'source-hash': '출발지 해시 (세션 유지)' };
const HINTS = {
  [SWITCH_ROLE]: '컨테이너·라우터·로드 밸런서를 연결 객체로 이으면 같은 서브넷에 들어옵니다.',
  [ROUTER_ROLE]: '스위치 둘 이상을 이으면 서브넷 사이를 라우팅합니다. NAT를 켜면 연결된 네트워크가 인터넷에 나갑니다.',
  [BALANCER_ROLE]: '스위치에 이어 주소를 받고, 컨테이너를 이으면 그 컨테이너들로 요청을 나눕니다.',
  [ACL_ROLE]: '스위치와 컨테이너(또는 라우터·로드 밸런서) 사이에 두면 그 연결을 지나는 트래픽을 걸러냅니다.',
};
const FIELDS = {
  [SWITCH_ROLE]: ['networkName', 'networkCidr'],
  [ROUTER_ROLE]: ['networkName', 'routerNat'],
  [BALANCER_ROLE]: ['networkName', 'lbAlgorithm', 'lbPorts', 'lbHealth'],
  [ACL_ROLE]: ['networkName', 'aclDefault', 'aclRules'],
};

function draftOf(item) {
  const role = item.runtimeRole;
  const draft = { networkName: item.networkName || '' };
  if (role === SWITCH_ROLE) draft.networkCidr = item.networkCidr || '';
  if (role === ROUTER_ROLE) draft.routerNat = item.routerNat !== false;
  if (role === BALANCER_ROLE) Object.assign(draft, { lbAlgorithm: LB_ALGORITHMS.includes(item.lbAlgorithm) ? item.lbAlgorithm : 'round-robin', lbPorts: item.lbPorts || '', lbHealth: item.lbHealth !== false });
  if (role === ACL_ROLE) Object.assign(draft, { aclDefault: item.aclDefault === 'deny' ? 'deny' : 'allow', aclRules: item.aclRules || '' });
  return draft;
}

function validateDraft(role, draft) {
  if (role === SWITCH_ROLE) return validateSwitchCidr(draft.networkCidr);
  if (role === BALANCER_ROLE) { const { errors } = parseLbPorts(draft.lbPorts); return errors[0] || ''; }
  if (role === ACL_ROLE) { const { errors } = parseAclRules(draft.aclRules); return errors[0] || ''; }
  return '';
}

// Model messages may carry a line number ("3: ...") or a detail after a colon; translate the sentence part.
const say = text => {
  const match = /^(\d+): (.*)$/s.exec(String(text || ''));
  const body = match ? match[2] : String(text || '');
  const detail = /^(알 수 없는 항목): (.*)$/s.exec(body);
  const translated = detail ? `${ui(detail[1])}: ${detail[2]}` : ui(body);
  return match ? `${match[1]}: ${translated}` : translated;
};

const Peer = ({ peer }) => <span className="network-peer" data-role={peer.role}>{peer.name || NETWORK_KIND_LABELS[peer.role]}</span>;

function Details({ details }) {
  if (!details) return null;
  if (!details.present) return <p className="container-hint">{ui('VM에 아직 적용되지 않았습니다.')}</p>;
  const rows = [];
  if (details.interfaces?.length) rows.push(<section key="if"><h4>{ui('인터페이스')}</h4><table><tbody>{details.interfaces.map(face => <tr key={face.name}><td><code>{face.name}</code></td><td>{face.state}</td><td><code>{face.mac}</code></td><td>RX {face.rx} · TX {face.tx}</td></tr>)}</tbody></table></section>);
  if (details.macs) rows.push(<section key="mac"><h4>{ui('MAC 주소 표')}</h4>{details.macs.length ? <table><tbody>{details.macs.map(entry => <tr key={`${entry.mac}-${entry.port}`}><td><code>{entry.mac}</code></td><td><code>{entry.port}</code></td></tr>)}</tbody></table> : <p className="container-hint">{ui('아직 배운 주소가 없습니다.')}</p>}</section>);
  if (details.routes) rows.push(<section key="rt"><h4>{ui('라우팅 표')}</h4><table><tbody>{details.routes.map(route => <tr key={`${route.dst}-${route.via}`}><td><code>{route.dst}</code></td><td>{route.via ? <code>via {route.via}</code> : ui('직접 연결')}</td><td><code>{route.dev}</code></td></tr>)}</tbody></table></section>);
  if (details.connections) rows.push(<section key="lb"><h4>{ui('백엔드별 새 연결 수')}</h4><table><tbody>{Object.entries(details.connections).map(([backend, count]) => <tr key={backend}><td>{backend}</td><td>{count}</td><td>{details.health?.[backend] === false ? ui('응답 없음') : details.health?.[backend] ? ui('정상') : ''}</td></tr>)}</tbody></table></section>);
  if (details.hits) rows.push(<section key="acl"><h4>{ui('규칙별 일치 패킷 수')}</h4><table><tbody>{Object.entries(details.hits).map(([rule, count]) => <tr key={rule}><td><code>{rule.replace(/:r(\d+)$/, (_, n) => `:#${Number(n) + 1}`)}</code></td><td>{count}</td></tr>)}</tbody></table></section>);
  return <div className="network-details">{rows.length ? rows : <p className="container-hint">{ui('표시할 정보가 없습니다.')}</p>}</div>;
}

/** A switch, router, load balancer or ACL: connect it to containers and each other with connector objects. */
export default function NetworkObject({ id, item, store, view = null, selected = false, readOnly = false, canExecute = false, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const role = item.runtimeRole;
  const controller = store?.containers;
  const state = item.networkState || null;
  const phase = networkPhase(state, view);
  const [draft, setDraft] = useState(null), [message, setMessage] = useState('');
  const [details, setDetails] = useState(null), [loading, setLoading] = useState(false);
  // Why the drawing did not reach the VM.
  const unsent = useSyncExternalStore(selected && controller?.subscribe ? controller.subscribe : never, selected && controller?.subscribe ? () => controller.networkError || '' : nothing, nothing);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!selected) { setDraft(null); setDetails(null); } }, [selected]);


  const save = event => {
    event.preventDefault();
    const problem = validateDraft(role, draft);
    if (problem) { setMessage(problem); return; }
    const patch = {};
    for (const field of FIELDS[role]) patch[field] = typeof draft[field] === 'string' ? draft[field].slice(0, field === 'aclRules' || field === 'lbPorts' ? 8000 : 80) : draft[field];
    patch.networkName = patch.networkName.trim();
    if (role === SWITCH_ROLE) patch.networkCidr = patch.networkCidr.trim();
    setMessage('');
    if (onChange?.(id, patch) !== false) setDraft(null);
  };
  const showDetails = async () => {
    if (!controller || loading) return;
    if (details) { setDetails(null); return; }
    setLoading(true); setMessage('');
    try { const reply = await controller.networkDetails(id); if (mounted.current) setDetails(reply); }
    catch (error) { if (mounted.current) setMessage(error.message); }
    finally { if (mounted.current) setLoading(false); }
  };
  const field = (name, label, input) => <label>{ui(label)}{input}</label>;
  const text = (name, label, props = {}) => field(name, label, <input id={`${fieldId}-${name}`} name={name} value={draft[name]} onChange={event => setDraft({ ...draft, [name]: event.target.value })} {...props} />);

  const facts = [];
  if (role === SWITCH_ROLE) {
    facts.push(['서브넷', state?.subnet ? <code>{state.subnet}</code> : item.networkCidr ? <code>{item.networkCidr}</code> : ui('자동 할당')]);
    const ports = view?.ports || [];
    facts.push(['연결', ports.length ? <ul className="network-list">{ports.map(port => <li key={port.id}><Peer peer={port} />{port.acl && <span className="network-tag">ACL</span>}{state?.ports?.find(entry => entry.node === port.id)?.ip && <code>{state.ports.find(entry => entry.node === port.id).ip}</code>}</li>)}</ul> : null]);
  } else if (role === ROUTER_ROLE) {
    const switches = view?.switches || [];
    facts.push(['인터페이스', switches.length ? <ul className="network-list">{switches.map(sw => <li key={sw.id}><Peer peer={sw} />{state?.interfaces?.find(face => face.switch === sw.id)?.ip && <code>{state.interfaces.find(face => face.switch === sw.id).ip}</code>}</li>)}</ul> : null]);
    facts.push(['NAT', item.routerNat !== false ? (state?.applied && state.nat === false ? ui('켜짐 · 외부 연결 대기') : ui('켜짐 · 인터넷 연결')) : ui('꺼짐')]);
    if (state?.routes) facts.push(['경로', `${state.routes}`]);
  } else if (role === BALANCER_ROLE) {
    const { ports } = parseLbPorts(item.lbPorts);
    facts.push(['가상 주소', state?.vips?.length ? state.vips.map(vip => <code key={vip}>{vip}</code>) : (view?.switches || []).length ? ui('적용 대기') : null]);
    facts.push(['포트', ports.length ? ports.map(port => <code key={`${port.protocol}${port.port}`}>{port.protocol} {port.port}→{port.target}</code>) : null]);
    facts.push(['분산 방식', ui(ALGORITHM_LABELS[item.lbAlgorithm] || ALGORITHM_LABELS['round-robin']) + (item.lbHealth !== false ? ' · ' + ui('상태 검사') : '')]);
    const backends = view?.backends || [];
    facts.push(['백엔드', backends.length ? <ul className="network-list">{backends.map(backend => {
      const member = state?.backends?.find(entry => entry.id === backend.id);
      const health = member?.healthy === true ? 'up' : member?.healthy === false ? 'down' : 'unknown';
      return <li key={backend.id}><span className="network-health" data-health={health} title={ui(health === 'up' ? '정상' : health === 'down' ? '응답 없음' : '확인 전')} /><Peer peer={backend} />{member?.ip && <code>{member.ip}</code>}</li>;
    })}</ul> : null]);
  } else if (role === ACL_ROLE) {
    const { rules } = parseAclRules(item.aclRules);
    facts.push(['위치', view?.between?.length === 2 ? <span><Peer peer={view.between[0]} /> ↔ <Peer peer={view.between[1]} /></span> : null]);
    facts.push(['기본 정책', item.aclDefault === 'deny' ? ui('나머지 차단') : ui('나머지 허용')]);
    facts.push(['규칙', rules.length ? <ol className="network-rules">{rules.slice(0, 12).map((rule, index) => <li key={index} data-action={rule.action}><code>{rule.action} {rule.direction} {rule.protocol}{rule.cidr ? ` ${rule.cidr}` : ''}{rule.ports ? ` ${rule.ports[0]}${rule.ports[1] !== rule.ports[0] ? `-${rule.ports[1]}` : ''}` : ''}</code></li>)}{rules.length > 12 && <li>…</li>}</ol> : null]);
  }
  const issues = [...new Set([...(view?.issues || []), ...(state?.issues || [])])];
  const connected = Boolean(view && ((view.ports?.length) || (view.switches?.length) || (view.backends?.length) || (view.between?.length)));

  return <section className="canvas-container-object canvas-network-object" data-network-phase={phase}>
    <header>
      <span className="container-mark" aria-hidden="true"><Icon name={ICONS[role]} size={16} /></span>
      <strong>{item.networkName || ui(NETWORK_KIND_LABELS[role])}</strong>
      <span className="container-status" data-phase={phase === 'active' ? 'running' : phase === 'issue' ? 'error' : phase} role="status">{ui(NETWORK_PHASE_LABELS[phase])}</span>
    </header>
    <div className="container-body" data-object-action="network" onPointerDown={event => { if (selected || event.target.closest('button,input,textarea,select,form')) stop(event); }} onKeyDown={stop} onDoubleClick={stop} onWheel={event => { if (selected) stop(event); }}>
      {draft ? <form className="container-settings" onSubmit={save}>
        {text('networkName', '이름', { maxLength: 80, placeholder: ui(NETWORK_KIND_LABELS[role]) })}
        {role === SWITCH_ROLE && text('networkCidr', '서브넷 · 비우면 자동 (예: 192.168.10.0/24)', { maxLength: 18, placeholder: '10.88.x.0/24' })}
        {role === ROUTER_ROLE && <label className="network-check"><input type="checkbox" name="routerNat" checked={draft.routerNat} onChange={event => setDraft({ ...draft, routerNat: event.target.checked })} />{ui('NAT로 인터넷 연결')}</label>}
        {role === BALANCER_ROLE && <>
          {field('lbAlgorithm', '분산 방식', <select id={`${fieldId}-alg`} name="lbAlgorithm" value={draft.lbAlgorithm} onChange={event => setDraft({ ...draft, lbAlgorithm: event.target.value })}>{LB_ALGORITHMS.map(value => <option key={value} value={value}>{ui(ALGORITHM_LABELS[value])}</option>)}</select>)}
          {field('lbPorts', '포트 · 한 줄에 "tcp 받는포트 컨테이너포트"', <textarea id={`${fieldId}-ports`} name="lbPorts" rows={3} value={draft.lbPorts} placeholder="tcp 80 8080" onChange={event => setDraft({ ...draft, lbPorts: event.target.value })} />)}
          <label className="network-check"><input type="checkbox" name="lbHealth" checked={draft.lbHealth} onChange={event => setDraft({ ...draft, lbHealth: event.target.checked })} />{ui('TCP 상태 검사로 응답 없는 백엔드 제외')}</label>
        </>}
        {role === ACL_ROLE && <>
          <fieldset className="container-source"><legend>{ui('규칙에 맞지 않는 트래픽')}</legend>
            {['allow', 'deny'].map(value => <label key={value}><input type="radio" name={`${fieldId}-default`} checked={draft.aclDefault === value} onChange={() => setDraft({ ...draft, aclDefault: value })} />{ui(value === 'allow' ? '허용' : '차단')}</label>)}
          </fieldset>
          {field('aclRules', '규칙 · 위에서부터 처음 맞는 규칙 적용', <textarea id={`${fieldId}-rules`} name="aclRules" rows={6} value={draft.aclRules} placeholder="allow in tcp any 80" onChange={event => setDraft({ ...draft, aclRules: event.target.value })} />)}
          <p className="container-hint">{ui('형식: allow|deny in|out|both [tcp|udp|icmp|any] [CIDR] [포트|시작-끝]. in은 연결된 객체로 들어오는 방향입니다. 이미 맺어진 연결의 응답은 항상 통과합니다.')}</p>
        </>}
        <div className="container-actions"><button type="submit" data-object-action="network">{ui('저장')}</button><button type="button" className="is-quiet" data-object-action="network" onClick={() => { setDraft(null); setMessage(''); }}>{ui('취소')}</button></div>
      </form> : <>
        <dl className="container-facts">
          {facts.map(([label, value]) => <div key={label}><dt>{ui(label)}</dt><dd data-empty={value == null ? 'true' : undefined}>{value ?? ui('없음')}</dd></div>)}
        </dl>
        {!connected && <p className="container-hint">{ui(HINTS[role])}</p>}
        {issues.length > 0 && <ul className="network-issues" role="alert">{issues.map(issue => <li key={issue}>{say(issue)}</li>)}</ul>}
        {state?.vm === 'stopped' && <p className="container-hint">{ui('캔버스 VM이 멈춰 있습니다. 컨테이너를 시작하면 이 네트워크가 함께 구성됩니다.')}</p>}
        <div className="container-actions">
          <button type="button" className="is-quiet" data-object-action="network" disabled={!canExecute || !controller?.networkDetails || loading} aria-pressed={Boolean(details)} onClick={showDetails}>{ui(loading ? '읽는 중…' : details ? '세부 정보 닫기' : '세부 정보')}</button>
          {!readOnly && <button type="button" className="is-quiet" data-object-action="network" onClick={() => { setDraft(draftOf(item)); setDetails(null); }}>{ui('설정')}</button>}
        </div>
        <Details details={details} />
      </>}
      {(message || unsent) && <p className="container-error" role="alert">{say(message || unsent)}</p>}
    </div>
    <footer>{ui('캔버스 VM의 가상 네트워크 · 연결 객체로 잇기')}</footer>
  </section>;
}

/** The networks a container joined, shown inside the container object. */
export function ContainerNetworks({ item, view }) {
  useUiLocale();
  const state = item.networkState || null;
  const running = item.containerState?.status === 'running';
  if (!view && !state?.networks?.length) return null;
  const switches = view?.switches || [];
  const entries = switches.map(sw => ({ ...sw, ip: state?.networks?.find(net => net.switch === sw.id)?.ip }));
  return <div className="container-network">
    <dt>{ui('네트워크')}</dt>
    <dd data-empty={entries.length ? undefined : 'true'}>{entries.length ? entries.map(entry => <span key={entry.id} className="network-chip"><Peer peer={entry} />{entry.ip && <code>{entry.ip}</code>}{entry.acl && <span className="network-tag">ACL</span>}</span>) : ui('호스트 네트워크')}
      {view?.balancers?.length > 0 && <span className="network-chip">{ui('백엔드')}: {view.balancers.map(lb => lb.name).join(', ')}</span>}
      {running && item.containerState?.network && (item.containerState.network === 'isolated') !== entries.length > 0 && <span className="network-issue">{ui(entries.length ? '다시 시작하면 연결한 네트워크로 옮겨 갑니다.' : '다시 시작하면 호스트 네트워크로 돌아갑니다.')}</span>}
      {view?.issues?.map(issue => <span key={issue} className="network-issue">{say(issue)}</span>)}
    </dd>
  </div>;
}
