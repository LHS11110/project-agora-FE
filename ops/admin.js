const $ = (id) => document.getElementById(id);
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
};
const button = (text, action) => {
  const node = el('button', text);
  node.onclick = action;
  return node;
};
const bytes = (n) => {
  if (n == null) return '—';
  let unit = 0;
  while (n >= 1024 && unit < 4) {
    n /= 1024;
    unit++;
  }
  return n.toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit];
};
const when = (s) => new Date(s).toLocaleString('ko-KR');
let token = '',
  selected = 0,
  loading = false;
async function request(path, body = {}) {
  const res = await fetch('/' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const value = await res.json();
  if (!res.ok) throw Error(value.error || '요청 실패');
  return value;
}
function table(headers, rows) {
  if (!rows.length) return el('p', '표시할 데이터가 없습니다.');
  const t = el('table'),
    h = t.createTHead().insertRow(),
    body = t.createTBody();
  for (const title of headers) h.append(el('th', title));
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().append(value ?? '—');
  }
  return t;
}
function modal(title) {
  $('title').textContent = title;
  $('content').replaceChildren();
  $('detail').showModal();
  return $('content');
}
async function vm(id) {
  const body = modal('VM #' + id);
  body.append('조회 중…');
  try {
    const info = await request('vm', { id });
    body.replaceChildren(el('h3', info.vm || info.error));
    for (const [key, value] of Object.entries(info)) {
      if (key === 'vm') continue;
      body.append(el('b', key), el('pre', JSON.stringify(value, null, 2)));
    }
  } catch (e) {
    body.textContent = e.message;
  }
}
function change(op, id, name) {
  const body = modal('서비스 변경 · ' + op);
  body.append(
    el(
      'p',
      '대상 ' + name + ' · 변경 시 연결이 끊기거나 데이터가 손실될 수 있습니다. 삭제 시 볼륨은 유지됩니다.',
    ),
  );
  function field(label, type = 'text') {
    const node = el('label', label),
      input = el('input');
    input.type = type;
    node.append(input);
    body.append(node);
    return input;
  }
  let cpu, memory;
  if (op === 'update') {
    cpu = field('CPU 코어 한도', 'number');
    memory = field('메모리 한도 (MiB)', 'number');
  }
  const check = field('확인을 위해 ' + name + ' 입력');
  const error = el('p');
  const confirm = button('실행', async () => {
    confirm.disabled = true;
    try {
      await request('change', {
        op,
        id,
        confirm: check.value,
        ...(cpu ? { cpu: Number(cpu.value), memory: Number(memory.value) } : {}),
      });
      $('detail').close();
      $('error').textContent = '변경 완료 · 다음 수집 시 반영됩니다.';
    } catch (e) {
      error.textContent = e.message;
      confirm.disabled = false;
    }
  });
  body.append(confirm, error);
}
function containers(data, view) {
  const rows = Object.entries(data.rows);
  const toolbar = el('div');
  toolbar.className = 'row';
  for (const key of data.templates) {
    if (!rows.some(([, r]) => r.project + '/' + r.service === key))
      toolbar.append(button('+ ' + key, () => change('create', key, key)));
  }
  view.append(toolbar);
  view.append(
    table(
      [
        '컨테이너',
        '상태',
        'CPU',
        '메모리 / 한도',
        '수신 / 송신',
        '디스크 읽기 / 쓰기',
        'PID',
        '관리',
        '이미지',
        '포트',
      ],
      rows.map(([id, row]) => {
        const usage = row.usage || {},
          actions = el('div');
        if (data.templates.includes(row.project + '/' + row.service)) {
          const ops = row.state === 'running' ? ['restart', 'stop', 'update'] : ['start', 'delete'];
          for (const op of ops)
            actions.append(
              button(
                { restart: '재시작', stop: '중지', update: '한도 수정', start: '시작', delete: '삭제' }[op],
                () => change(op, id, row.name),
              ),
            );
        } else actions.textContent = '조회 전용';
        return [
          row.name,
          row.status,
          usage.CPUPerc,
          usage.MemUsage,
          usage.NetIO,
          usage.BlockIO,
          usage.PIDs,
          actions,
          row.image,
          row.ports,
        ];
      }),
    ),
  );
}
const pages = ['컨테이너', '가상 머신', '리소스 기록', '이벤트', '노드별 트래픽', '요청 기록'];
for (const [i, label] of pages.entries())
  $('tabs').append(
    button(label, () => {
      selected = i;
      refresh();
    }),
  );
async function refresh() {
  if (loading || !token) return;
  loading = true;
  try {
    const data = await request('overview');
    $('login').hidden = true;
    $('app').hidden = false;
    $('exit').hidden = false;
    $('error').textContent = '';
    if (!data.host) {
      $('stamp').textContent = '첫 수집 중…';
      return;
    }
    const h = data.host;
    $('stamp').textContent = when(h.at) + ' · 자동 갱신';
    $('warnings').textContent = data.errors.join(' · ');
    $('cards').replaceChildren();
    for (const [name, text, percent, hint] of [
      ['호스트 CPU', h.cpu == null ? '—' : h.cpu + '%', h.cpu, '전체 코어 평균'],
      ['메모리', bytes(h.memory), (100 * h.memory) / h.memoryTotal, '전체 ' + bytes(h.memoryTotal)],
      ['스토리지 /', bytes(h.disk), (100 * h.disk) / h.diskTotal, '전체 ' + bytes(h.diskTotal)],
      ['네트워크 수신 / 송신', bytes(h.rxRate) + '/s', null, '송신 ' + bytes(h.txRate) + '/s'],
    ]) {
      const card = el('article');
      card.append(el('small', name), el('strong', text), el('small', hint));
      if (percent != null) {
        const bar = el('progress');
        bar.max = 100;
        bar.value = percent;
        card.append(bar);
      }
      $('cards').append(card);
    }
    const view = $('view');
    view.replaceChildren();
    [...$('tabs').children].forEach((tab, i) => tab.setAttribute('aria-pressed', i === selected));
    if (selected === 0) containers(data, view);
    if (selected === 1)
      view.append(
        table(
          ['런타임 ID', '상태 · CPU · 메모리 · 디스크 · 네트워크'],
          data.vms.map((id) => [id, button('상세 정보', () => vm(id))]),
        ),
      );
    if (selected === 2) {
      const samples = await request('history');
      const picker = el('select');
      for (const name of ['호스트', ...Object.values(data.rows).map((r) => r.name)])
        picker.append(el('option', name));
      const log = el('div');
      const draw = () =>
        log.replaceChildren(
          table(
            ['수집 시각', 'CPU', '메모리', '네트워크', '디스크'],
            samples.map((r) => {
              const u = r.containers[picker.value];
              return picker.selectedIndex === 0
                ? [
                    when(r.at),
                    r.cpu,
                    bytes(r.memory),
                    bytes(r.rxRate) + '/s ↓ ' + bytes(r.txRate) + '/s ↑',
                    bytes(r.disk),
                  ]
                : [when(r.at), u?.CPUPerc, u?.MemUsage, u?.NetIO, u?.BlockIO];
            }),
          ),
        );
      picker.onchange = draw;
      view.append(picker, log);
      draw();
    }
    if (selected === 3)
      view.append(
        el('h3', '관리자 작업'),
        table(
          ['시각', '작업', '대상', '결과'],
          data.audit.map(([at, ...r]) => [when(at), ...r]),
        ),
        el('h3', 'Docker 이벤트 · 최근 1시간'),
        table(
          ['시각', '이름', '이벤트'],
          data.events.reverse().map(([time, ...r]) => [when(time * 1000), ...r]),
        ),
      );
    if (selected >= 4)
      view.append(
        el(
          'p',
          '게이트웨이 최근 2,000개 로그에서 집계한 완료 요청입니다. 노드는 최종 업스트림 주소이며 대시(-)는 로컬 처리입니다.',
        ),
      );
    if (selected === 4)
      view.append(
        table(
          ['노드', '요청 수', '요청 비율', '트래픽 합계'],
          data.nodes.map((n) => [n.node, n.requests, n.share + '%', bytes(n.bytes)]),
        ),
      );
    if (selected === 5)
      view.append(
        table(
          ['시각', '메서드', '경로 유형', '상태', '초', '노드', '수신', '송신'],
          data.requests.map((r) => [
            when(r.at),
            r.method,
            r.route,
            r.status,
            r.seconds,
            r.upstream,
            bytes(r.in),
            bytes(r.out),
          ]),
        ),
      );
  } catch (e) {
    $('error').textContent = e.message;
    if (!$('login').hidden) return;
    token = '';
  } finally {
    loading = false;
  }
}
$('close').onclick = () => $('detail').close();
$('exit').onclick = () => location.reload();
$('refresh').onclick = refresh;
$('login').onsubmit = (e) => {
  e.preventDefault();
  token = $('key').value;
  $('key').value = '';
  refresh();
};
setInterval(() => {
  if (!document.hidden && !$('detail').open && selected !== 2) refresh();
}, 12000);
