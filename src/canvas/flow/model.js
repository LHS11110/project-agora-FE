export const isFlow = item => item?.kind === 'shape' && item.format === 'agent-flow';
export const newNode = (id, name, x, y, task = '', type = 'agent') =>
  ({ id, name, x, y, type, task, agent: '', after: [], state: 'waiting' });

export function newFlow() {
  const a = newNode('plan', '계획', 24, 54, '목표를 분석하고 작업 계획을 작성하세요.');
  const b = newNode('review', '검토', 230, 54, '계획에서 누락된 조건과 개선점을 정리하세요.');
  const c = newNode('approve', '최종 승인', 436, 54, '검토 결과를 확인하세요.', 'approval');
  b.after = [a.id];
  c.after = [b.id];
  return { kind: 'shape', shapeType: 'rectangle', format: 'agent-flow', title: '에이전트 워크플로',
    text: JSON.stringify({ goal: '', run: '', nodes: [a,b,c] }) };
}

const check = (value, reason = '그래프 데이터가 올바르지 않습니다.') => { if (!value) throw Error(reason); };
const string = (value, limit) => typeof value === 'string' && value.length <= limit;
const key = value => string(value, 64) && /^[\w-]+$/.test(value);
export function validate(flow) {
  check(flow && string(flow.goal, 1500) && (!flow.run ? flow.run === '' : key(flow.run)));
  const nodes = flow.nodes;
  check(Array.isArray(nodes) && nodes.length <= 24, '최대 24단계까지 추가할 수 있습니다.');
  const index = new Map(nodes.map(n => [n.id, n]));
  check(index.size === nodes.length);
  const visiting = new Set(), done = new Set();
  function visit(n) {
    if (done.has(n)) return;
    check(!visiting.has(n), '순환 연결은 만들 수 없습니다.');
    visiting.add(n);
    check(key(n.id) && string(n.name, 48) && string(n.task, 1500) && ['agent','approval'].includes(n.type));
    check([n.x,n.y].every(v => Number.isFinite(v) && v >= 0 && v <= 5000));
    check(string(n.agent, 16) && (!n.agent || /^(agent|bot)_[1-9]\d{0,9}$/.test(n.agent) || !flow.run), '담당자는 agent_번호 또는 bot_번호로 입력하세요.');
    check(['waiting','working','done','failed'].includes(n.state) && string(n.output ?? '', 4000));
    check(n.state !== 'working' || (n.type === 'agent' && key(n.worker) && key(n.claim)));
    check(Array.isArray(n.after) && new Set(n.after).size === n.after.length);
    for (const id of n.after) {
      check(index.has(id));
      visit(index.get(id));
    }
    visiting.delete(n);
    done.add(n);
  }
  nodes.forEach(visit);
  check(new TextEncoder().encode(JSON.stringify(flow)).length <= 240000, '그래프 용량을 초과했습니다. 결과를 줄여주세요.');
  return flow;
}
export function readFlow(item) {
  check(isFlow(item));
  return validate(JSON.parse(item.text));
}
export function ready(flow, node) {
  return Boolean(flow.run && node.state === 'waiting' && node.after.every(id => flow.nodes.some(n => n.id === id && n.state === 'done')));
}
export function changeNode(flow, id, patch) {
  return { ...flow, nodes: flow.nodes.map(n => n.id === id ? { ...n, ...patch } : n) };
}
export function reset(flow, run = '') {
  if (run) check(flow.goal.trim() && flow.nodes.length && flow.nodes.every(n => n.name.trim() && (n.type === 'approval' || n.task.trim())), '목표와 각 단계의 이름, 지시를 입력하세요.');
  return validate({ ...flow, run, nodes: flow.nodes.map(n => ({ ...n, state: 'waiting', output: '', worker: '', claim: '' })) });
}
export function jobs(item, id, actor) {
  const flow = readFlow(item);
  return flow.nodes.filter(n => n.type === 'agent' && ready(flow,n) && (!n.agent || n.agent === actor)).map(n => ({
    id, run: flow.run, node: n.id, name: n.name, goal: flow.goal, task: n.task,
    inputs: n.after.map(parent => {
      const { name, output } = flow.nodes.find(p => p.id === parent);
      return { node: parent, name, output };
    }),
  }));
}
export function work(item, args, actor, claim) {
  const flow = readFlow(item), n = flow.nodes.find(node => node.id === args.node);
  check(actor && flow.run && args.run === flow.run && n?.type === 'agent', '실행 또는 작업을 찾을 수 없습니다.');
  let patch;
  if (args.operation === 'claim') {
    check(ready(flow,n) && (!n.agent || n.agent === actor), '가져올 수 없는 작업입니다.');
    patch = { state: 'working', worker: actor, claim };
  } else {
    check(['submit','fail'].includes(args.operation) && n.state === 'working' && n.worker === actor && args.claim === n.claim, '담당자 또는 작업 번호가 일치하지 않습니다.');
    check(string(args.output,4000) && args.output.trim(), '결과를 1~4000자로 입력하세요.');
    patch = { state: args.operation === 'submit' ? 'done' : 'failed', output: args.output };
  }
  return validate(changeNode(flow,n.id,patch));
}
