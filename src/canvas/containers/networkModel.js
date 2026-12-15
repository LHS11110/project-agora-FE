import ItemSubset from '../ItemSubset.js';
import { CONTAINER_ROLE, isContainer } from './containerModel.js';

// Network functions for container objects, drawn on the canvas and run in the
// canvas VM: a switch is an L2 segment with its own subnet, a router joins
// switches (and may give them the Internet through NAT), a load balancer
// spreads a virtual address over the containers connected to it, and an ACL
// placed on a connection filters what passes through it. Connector objects are
// the cables; this module turns them into the topology the VM applies.
export const SWITCH_ROLE = 'network-switch';
export const ROUTER_ROLE = 'network-router';
export const BALANCER_ROLE = 'network-lb';
export const ACL_ROLE = 'network-acl';
export const NETWORK_ROLES = [SWITCH_ROLE, ROUTER_ROLE, BALANCER_ROLE, ACL_ROLE];
export const LB_ALGORITHMS = ['round-robin', 'random', 'source-hash'];
const MAX_RULES = 64, MAX_PORTS = 16, MAX_BACKENDS = 32, MAX_NODES = 128, MAX_LINKS = 256;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export const isNetworkObject = item => item?.kind === 'shape' && NETWORK_ROLES.includes(item.runtimeRole);
/** Objects whose drawing depends on the network around them. */
export const isNetworkNode = item => isNetworkObject(item) || isContainer(item);

export const newNetworkSwitch = () => ({ networkName: '', networkCidr: '' });
export const newNetworkRouter = () => ({ networkName: '', routerNat: true });
export const newLoadBalancer = () => ({ networkName: '', lbAlgorithm: 'round-robin', lbPorts: 'tcp 80 80', lbHealth: true });
export const newNetworkAcl = () => ({ networkName: '', aclDefault: 'allow', aclRules: '# allow|deny in|out|both [tcp|udp|icmp|any] [CIDR] [port|from-to]\ndeny in tcp any 22\n' });

export const NETWORK_DEFAULTS = {
  [SWITCH_ROLE]: newNetworkSwitch, [ROUTER_ROLE]: newNetworkRouter, [BALANCER_ROLE]: newLoadBalancer, [ACL_ROLE]: newNetworkAcl,
};
export const NETWORK_KIND_LABELS = { [SWITCH_ROLE]: '스위치', [ROUTER_ROLE]: '라우터', [BALANCER_ROLE]: '로드 밸런서', [ACL_ROLE]: '네트워크 ACL', [CONTAINER_ROLE]: '컨테이너' };

const nameOf = (item, fallback = '') => String((item?.runtimeRole === CONTAINER_ROLE ? item.containerName : item?.networkName) || fallback).trim().slice(0, 80);

function parsePort(text) {
  if (!/^\d{1,5}$/.test(text)) return null;
  const value = Number(text);
  return value >= 1 && value <= 65535 ? value : null;
}

export function validCidr(text, { strict = false } = {}) {
  const [address, prefix, extra] = String(text || '').split('/');
  if (extra !== undefined || !IPV4.test(address || '')) return false;
  if (prefix === undefined) return !strict;
  if (!/^\d{1,2}$/.test(prefix) || Number(prefix) > 32) return false;
  if (!strict) return true;
  const value = address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
  const host = 2 ** (32 - Number(prefix));
  return value % host === 0;
}

/** A switch subnet: empty means the VM picks one. */
export function validateSwitchCidr(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  if (!validCidr(value, { strict: true }) || !value.includes('/')) return '서브넷은 192.168.10.0/24처럼 네트워크 주소와 접두사 길이로 입력하세요.';
  const prefix = Number(value.split('/')[1]);
  const [a, b] = value.split('.').map(Number);
  const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  if (prefix < 16 || prefix > 29 || !isPrivate) return '스위치 서브넷은 사설 IPv4 대역의 /16~/29여야 합니다.';
  if (a === 10 && b === 89) return '10.89.0.0/16은 라우터 외부 연결에 쓰입니다. 다른 서브넷을 고르세요.';
  return '';
}

/**
 * ACL rules, one per line, first match wins:
 *   allow|deny in|out|both [any|tcp|udp|icmp] [any|CIDR] [port|from-to]
 * "in" is traffic arriving at the object on the far side of the ACL, "out" is
 * what it sends. Blank lines and # comments are ignored.
 */
export function parseAclRules(text) {
  const rules = [], errors = [];
  String(text || '').split('\n').forEach((raw, index) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const fail = message => errors.push(`${index + 1}: ${message}`);
    const words = line.toLowerCase().split(/\s+/);
    const [action, direction, ...rest] = words;
    if (!['allow', 'deny'].includes(action)) return fail('allow 또는 deny로 시작하세요.');
    if (!['in', 'out', 'both'].includes(direction)) return fail('방향은 in, out, both 중 하나입니다.');
    let protocol = null, cidr = null, ports = null;
    for (const word of rest) {
      if (protocol === null && ['any', 'tcp', 'udp', 'icmp'].includes(word)) { protocol = word; continue; }
      if (cidr === null && (word === 'any' || validCidr(word))) { cidr = word === 'any' ? 'any' : word; continue; }
      const range = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(word);
      if (ports === null && range) {
        const low = parsePort(range[1]), high = range[2] ? parsePort(range[2]) : low;
        if (low === null || high === null || low > high) return fail('포트는 1~65535, 범위는 작은 수-큰 수로 입력하세요.');
        ports = [low, high]; continue;
      }
      return fail(`알 수 없는 항목: ${word.slice(0, 30)}`);
    }
    protocol = protocol || 'any';
    if (ports && !['tcp', 'udp'].includes(protocol)) return fail('포트는 tcp 또는 udp 규칙에만 지정할 수 있습니다.');
    rules.push({ action, direction, protocol, cidr: cidr && cidr !== 'any' ? cidr : null, ports });
  });
  if (rules.length > MAX_RULES) errors.push(`규칙은 ${MAX_RULES}개까지 쓸 수 있습니다.`);
  return { rules: rules.slice(0, MAX_RULES), errors };
}

/** Load balancer listeners, one per line: `[tcp|udp] port [target]` (target defaults to port). */
export function parseLbPorts(text) {
  const ports = [], errors = [], seen = new Set();
  String(text || '').split('\n').forEach((raw, index) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const words = line.toLowerCase().split(/[\s:→>-]+/).filter(Boolean);
    const protocol = ['tcp', 'udp'].includes(words[0]) ? words.shift() : 'tcp';
    const port = parsePort(words[0] || ''), target = words.length > 1 ? parsePort(words[1]) : port;
    if (port === null || target === null || words.length > 2) { errors.push(`${index + 1}: tcp 80 8080처럼 프로토콜, 받는 포트, 컨테이너 포트를 입력하세요.`); return; }
    if (seen.has(`${protocol}/${port}`)) { errors.push(`${index + 1}: 같은 포트를 두 번 받습니다.`); return; }
    seen.add(`${protocol}/${port}`);
    ports.push({ protocol, port, target });
  });
  if (ports.length > MAX_PORTS) errors.push(`포트는 ${MAX_PORTS}개까지 받을 수 있습니다.`);
  return { ports: ports.slice(0, MAX_PORTS), errors };
}

const ENDPOINT_ROLES = new Set([CONTAINER_ROLE, ROUTER_ROLE, BALANCER_ROLE]);
const PAIR_ISSUES = {
  [`${SWITCH_ROLE}|${SWITCH_ROLE}`]: '스위치끼리는 직접 연결할 수 없습니다. 사이에 라우터를 두세요.',
  [`${ROUTER_ROLE}|${ROUTER_ROLE}`]: '라우터끼리는 스위치를 사이에 두고 연결하세요.',
  [`${CONTAINER_ROLE}|${ROUTER_ROLE}`]: '컨테이너는 스위치를 거쳐 라우터에 연결하세요.',
  [`${BALANCER_ROLE}|${ROUTER_ROLE}`]: '로드 밸런서는 스위치를 거쳐 라우터에 연결하세요.',
  [`${BALANCER_ROLE}|${BALANCER_ROLE}`]: '로드 밸런서끼리는 연결할 수 없습니다.',
  [`${ACL_ROLE}|${ACL_ROLE}`]: 'ACL끼리는 연결할 수 없습니다.',
};

/**
 * The topology the VM applies, from the objects and the connectors between them.
 * - container, router or load balancer — switch: a port on that switch
 * - load balancer — container: the container is one of its backends
 * - switch — ACL — endpoint: the connection between them, filtered by the ACL
 * Returns the topology, a stable key for it and, per object, what was drawn
 * around it and what is wrong with it.
 */
export function buildTopology(entries) {
  const nodes = new Map(), edges = [];
  for (const [id, item] of entries) {
    if (item?.kind === 'connector') edges.push(item);
    else if (isNetworkNode(item)) nodes.set(String(id), item);
  }
  const issues = new Map(), neighbours = new Map();
  const note = (id, message) => { if (!issues.has(id)) issues.set(id, []); if (!issues.get(id).includes(message)) issues.get(id).push(message); };
  const touch = (a, b) => { if (!neighbours.has(a)) neighbours.set(a, new Set()); neighbours.get(a).add(b); };
  for (const edge of edges) {
    const a = String(edge?.from ?? ''), b = String(edge?.to ?? '');
    if (a === b || !nodes.has(a) || !nodes.has(b)) continue;
    const ra = nodes.get(a).runtimeRole, rb = nodes.get(b).runtimeRole;
    if (ra === CONTAINER_ROLE && rb === CONTAINER_ROLE) continue;
    touch(a, b); touch(b, a);
  }
  const roleOf = id => nodes.get(id)?.runtimeRole;
  const near = (id, role) => [...(neighbours.get(id) || [])].filter(other => roleOf(other) === role).sort();

  const links = new Map(), backends = new Map(), aclLinks = new Map();
  const addLink = (node, sw, acl = null) => {
    const key = `${node}|${sw}`, current = links.get(key);
    if (current?.acl && acl && current.acl !== acl) { note(acl, '같은 연결에는 ACL 하나만 둘 수 있습니다.'); return; }
    links.set(key, { node, switch: sw, acl: acl || current?.acl || null });
  };
  for (const [id, item] of nodes) {
    const role = item.runtimeRole;
    for (const other of neighbours.get(id) || []) {
      const otherRole = roleOf(other);
      if (id > other) continue; // each pair once
      const pair = [role, otherRole].sort().join('|');
      if (PAIR_ISSUES[pair]) { note(id, PAIR_ISSUES[pair]); note(other, PAIR_ISSUES[pair]); }
    }
    if (ENDPOINT_ROLES.has(role)) for (const sw of near(id, SWITCH_ROLE)) addLink(id, sw);
    if (role === BALANCER_ROLE) backends.set(id, near(id, CONTAINER_ROLE).slice(0, MAX_BACKENDS));
  }
  for (const [id, item] of nodes) {
    if (item.runtimeRole !== ACL_ROLE) continue;
    const switches = near(id, SWITCH_ROLE), endpoints = [...(neighbours.get(id) || [])].filter(other => ENDPOINT_ROLES.has(roleOf(other))).sort();
    if (switches.length !== 1 || endpoints.length !== 1) { note(id, 'ACL은 스위치 하나와 컨테이너·라우터·로드 밸런서 하나 사이에 연결하세요.'); continue; }
    addLink(endpoints[0], switches[0], id);
    aclLinks.set(id, { switch: switches[0], node: endpoints[0] });
  }

  const containers = new Set();
  for (const link of links.values()) if (roleOf(link.node) === CONTAINER_ROLE) containers.add(link.node);
  for (const [id, list] of backends) {
    list.forEach(container => containers.add(container));
    if (list.length && ![...links.values()].some(link => link.node === id)) note(id, '로드 밸런서를 스위치에 연결해야 주소를 받습니다.');
    if (!list.length) note(id, '컨테이너를 연결하면 백엔드가 됩니다.');
  }
  const ids = role => [...nodes].filter(([, item]) => item.runtimeRole === role).map(([id]) => id).sort();
  const topology = { switches: [], routers: [], balancers: [], acls: [], containers: [], links: [] };
  for (const id of ids(SWITCH_ROLE)) {
    const item = nodes.get(id), problem = validateSwitchCidr(item.networkCidr);
    if (problem) note(id, problem);
    topology.switches.push({ id, name: nameOf(item), cidr: problem ? '' : String(item.networkCidr || '').trim() });
  }
  for (const id of ids(ROUTER_ROLE)) topology.routers.push({ id, name: nameOf(nodes.get(id)), nat: nodes.get(id).routerNat !== false });
  for (const id of ids(BALANCER_ROLE)) {
    const item = nodes.get(id), parsed = parseLbPorts(item.lbPorts);
    parsed.errors.forEach(message => note(id, message));
    if (!parsed.ports.length) note(id, '받을 포트를 하나 이상 입력하세요.');
    const algorithm = LB_ALGORITHMS.includes(item.lbAlgorithm) ? item.lbAlgorithm : 'round-robin';
    topology.balancers.push({ id, name: nameOf(item), algorithm, health: item.lbHealth !== false, ports: parsed.ports, backends: backends.get(id) || [] });
  }
  for (const id of ids(ACL_ROLE)) {
    const item = nodes.get(id), parsed = parseAclRules(item.aclRules);
    parsed.errors.forEach(message => note(id, message));
    topology.acls.push({ id, name: nameOf(item), default: item.aclDefault === 'deny' ? 'deny' : 'allow', rules: parsed.rules });
  }
  for (const id of [...containers].sort()) topology.containers.push({ id, name: nameOf(nodes.get(id)) });
  topology.links = [...links.values()].sort((a, b) => a.node < b.node ? -1 : a.node > b.node ? 1 : a.switch < b.switch ? -1 : a.switch > b.switch ? 1 : 0);
  for (const key of ['switches', 'routers', 'balancers', 'acls']) {
    if (topology[key].length > MAX_NODES) { topology[key].length = MAX_NODES; issues.set('*', ['네트워크 객체가 너무 많습니다.']); }
  }
  if (topology.containers.length > MAX_NODES) { topology.containers.length = MAX_NODES; issues.set('*', ['네트워크 객체가 너무 많습니다.']); }
  // The VM refuses a drawing that refers to something left out of it.
  if (issues.has('*')) {
    const kept = key => new Set(topology[key].map(node => node.id));
    const switches = kept('switches'), acls = kept('acls'), members = kept('containers'), ends = new Set([...members, ...kept('routers'), ...kept('balancers')]);
    // A link without its ACL would be open: it is left out as well.
    topology.links = topology.links.filter(link => ends.has(link.node) && switches.has(link.switch) && (!link.acl || acls.has(link.acl)));
    for (const balancer of topology.balancers) balancer.backends = balancer.backends.filter(id => members.has(id));
  }
  if (topology.links.length > MAX_LINKS) { topology.links.length = MAX_LINKS; issues.set('*', ['네트워크 연결이 너무 많습니다.']); }

  const views = new Map();
  for (const [id, item] of nodes) {
    const role = item.runtimeRole;
    const attached = topology.links.filter(link => link.node === id || link.switch === id);
    if (role === CONTAINER_ROLE && !attached.length && !containers.has(id)) continue;
    const peer = other => ({ id: other, role: roleOf(other), name: nameOf(nodes.get(other), NETWORK_KIND_LABELS[roleOf(other)]) });
    const view = { role, issues: issues.get(id) || [] };
    if (role === SWITCH_ROLE) view.ports = attached.map(link => ({ ...peer(link.node), acl: link.acl }));
    else if (role === ACL_ROLE) view.between = aclLinks.has(id) ? [peer(aclLinks.get(id).switch), peer(aclLinks.get(id).node)] : [];
    else view.switches = attached.map(link => ({ ...peer(link.switch), acl: link.acl }));
    if (role === BALANCER_ROLE) view.backends = (backends.get(id) || []).map(peer);
    if (role === CONTAINER_ROLE) view.balancers = [...backends].filter(([, list]) => list.includes(id)).map(([lb]) => peer(lb));
    views.set(id, view);
  }
  const key = JSON.stringify(topology);
  return { topology, key, views, issues };
}

/** The topology, kept from snapshot deltas: the same result object until a connector or network node changes. */
export function createNetworkIndex() {
  const subset = new ItemSubset(item => item?.kind === 'connector' || isNetworkNode(item));
  let entries = null, result = buildTopology([]), views = new Map();
  return {
    update(items) {
      const next = subset.update(items);
      if (next === entries) return result;
      entries = next;
      const built = buildTopology(next);
      // Keep each object's view identical while it did not change, so its drawing is reused.
      const stable = new Map();
      for (const [id, view] of built.views) {
        const previous = views.get(id);
        stable.set(id, previous && JSON.stringify(previous) === JSON.stringify(view) ? previous : view);
      }
      views = stable;
      result = built.key === result.key && stable.size === result.views.size && [...stable].every(([id, view]) => result.views.get(id) === view)
        ? result : { ...built, views: stable };
      return result;
    },
  };
}

/** Whether a topology connects anything at all: only then is it worth sending. */
export const hasNetwork = topology => Boolean(topology && (topology.switches.length || topology.routers.length || topology.balancers.length || topology.acls.length));

/** The VM's applied view of one object, mirrored into the object for every participant. */
export function sharedNetworkState(summary, id, role, vm) {
  if (vm === 'stopped') return { vm: 'stopped' };
  if (!summary || typeof summary !== 'object') return null;
  const issues = (summary.issues?.[id] || []).slice(0, 8).map(text => String(text).slice(0, 200));
  const base = { applied: Boolean(summary.applied), ...(issues.length ? { issues } : {}) };
  const ip = value => String(value || '').slice(0, 64);
  switch (role) {
    case SWITCH_ROLE: {
      const entry = summary.switches?.[id];
      if (!entry) return { ...base, present: false };
      return { ...base, subnet: entry.subnet ? ip(entry.subnet) : null, ports: (entry.ports || []).slice(0, 64).map(port => ({ node: String(port.node).slice(0, 128), ip: ip(port.ip) })) };
    }
    case ROUTER_ROLE: {
      const entry = summary.routers?.[id];
      if (!entry) return { ...base, present: false };
      return { ...base, nat: Boolean(entry.nat), routes: Number(entry.routes) || 0, interfaces: (entry.interfaces || []).slice(0, 64).map(face => ({ switch: String(face.switch).slice(0, 128), ip: ip(face.ip) })) };
    }
    case BALANCER_ROLE: {
      const entry = summary.balancers?.[id];
      if (!entry) return { ...base, present: false };
      return { ...base, vips: (entry.vips || []).slice(0, 16).map(ip), backends: (entry.backends || []).slice(0, MAX_BACKENDS).map(member => ({ id: String(member.id).slice(0, 128), ip: ip(member.ip), ...(typeof member.healthy === 'boolean' ? { healthy: member.healthy } : {}) })) };
    }
    case ACL_ROLE: {
      const entry = summary.acls?.[id];
      if (!entry?.node) return { ...base, present: false };
      return { ...base, node: String(entry.node).slice(0, 128), switch: String(entry.switch).slice(0, 128) };
    }
    case CONTAINER_ROLE: {
      const entry = summary.containers?.[id];
      if (!entry) return null;
      return { ...base, networks: (entry.networks || []).slice(0, 16).map(net => ({ switch: String(net.switch).slice(0, 128), ip: ip(net.ip) })), ...(entry.gateway ? { gateway: ip(entry.gateway) } : {}) };
    }
    default: return null;
  }
}

/** One word for a network object's state. */
export function networkPhase(state, view) {
  if (view?.issues?.length || state?.issues?.length) return 'issue';
  if (state?.vm === 'stopped') return 'vm-stopped';
  if (!state) return 'pending';
  if (state.present === false) return 'pending';
  return state.applied ? 'active' : 'pending';
}

export const NETWORK_PHASE_LABELS = { pending: '적용 대기', active: '동작 중', issue: '확인 필요', 'vm-stopped': 'VM 중지됨' };
