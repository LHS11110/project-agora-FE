// Takes the pictures of the tutorial pages (src/tutorial/shots/{id}.{ko|en}.webp) from the real
// canvas UI. The server, VM and cluster are stand-ins, so only a running dev server is needed:
//   AGORA_E2E_ORIGIN=https://localhost:5191 node scripts/capture-tutorial-shots.mjs [id ...]
import { mkdir, writeFile } from 'node:fs/promises';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { desiredKube } from '../src/canvas/containers/kubeModel.js';
import { writeObjectVisibilityPatch } from '../src/canvas/styling/objectStyleModel.js';
import { encodeWaypoints } from '../src/canvas/connectors/waypoints.js';
import { setLocale } from '../src/i18n/locale.js';

const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191';
const output = new URL('../src/tutorial/shots/', import.meta.url), only = process.argv.slice(2);
const permission = ['default'], groups = ['default'];
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url') + '.tutorial';

// The picture is an 800 × 500 area in the middle of the 1600 × 1000 canvas; scenes are laid out in it.
const WIDTH = 800, HEIGHT = 500, ZOOM = .9;
const place = (x, y, width, height) => ({ x: (400 + x) / 1600, y: (250 + y) / 1000, width: width / 1600, height: height / 1000 });
const screen = (x, y) => [720 + (x - WIDTH / 2) * ZOOM, 500 + (y - HEIGHT / 2) * ZOOM];
const make = (tool, rect, patch = {}, context = {}) => ({ ...buildCreatedObject(tool, { dragged: true, ...place(...rect) }, { permission, ...context }).item, permission, rotation: 0, ...patch });
const link = (from, to, patch = {}) => ({ kind: 'connector', from, to, permission, ...patch });
const FILE_NAMES = { python: 'main.py', css: 'style.css', javascript: 'app.js' };
// Present for the objects that need it, but not in the picture.
const hidden = item => ({ ...item, ...writeObjectVisibilityPatch(item, { hidden: true }) });
const code = (rect, source, language = 'python', patch = {}) => make('code', rect, { text: source, language, filename: FILE_NAMES[language], ...patch });
const shape = (rect, shapeType, fill, patch = {}) => make('shape', rect, { fill, ...patch }, { shapeType });
const result = (codeId, text) => ({ runtimeResults: [{ runId: 'r1', codeId, createdAt: 1, output: text, error: '', exitCode: 0 }], output: text });

const PHOTO = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#8fbbe8"/><stop offset="1" stop-color="#fbe3c4"/></linearGradient></defs><path fill="url(#s)" d="M0 0h960v600H0z"/><circle cx="700" cy="190" r="54" fill="#fff4d6"/><path fill="#7c8fb8" d="m0 430 210-210 150 150 130-120 220 210 130-90 120 100v200H0z"/><path fill="#4f6b76" d="m0 500 160-90 220 90 210-110 370 130v150H0z"/><path fill="#33505a" d="M0 560q240-70 480 0t480-20v80H0z"/></svg>').toString('base64');

function scenes(t) {
  const note = (rect, text, color) => make('note', rect, { text, ...(color ? { color } : {}) });
  const text = (rect, value, patch) => make('text', rect, { text: value, ...patch });
  const flow = {
    a: shape([70, 190, 170, 110], 'rectangle', '#eee9ff'),
    b: shape([560, 70, 170, 110], 'rectangle', '#e4f4ee'),
    c: shape([560, 320, 170, 110], 'rectangle', '#fff0dc'),
    ta: text([128, 222, 90, 46], t('**주문**', '**Order**')), tb: text([618, 102, 90, 46], t('**결제**', '**Payment**')), tc: text([618, 352, 90, 46], t('**배송**', '**Delivery**')),
  };
  const html = t('<h1>오늘의 날씨</h1>\n<p>서울 · 맑음</p>\n<button>새로 고침</button>', '<h1>Today’s weather</h1>\n<p>Seoul · Sunny</p>\n<button>Refresh</button>');
  const css = 'body { font-family: sans-serif; padding: 12px; }\nh1 { color: #7055d6; font-size: 26px; }\nbutton {\n  border: 0; border-radius: 8px;\n  padding: 10px 16px;\n  background: #7055d6; color: white;\n}';
  const js = t("const button = document.querySelector('button');\nbutton.onclick = () => {\n  button.textContent = '방금 갱신됨';\n};", "const button = document.querySelector('button');\nbutton.onclick = () => {\n  button.textContent = 'Just updated';\n};");
  const image = (rect, name) => make('container-image', rect, { imageSource: 'registry', imageName: name });
  const container = (rect, name, patch) => make('container', rect, { containerName: name, ...patch });
  const order = (id, status, task, extra = {}) => ({ id, task, status, at: 1, round: 0, language: 'python', ...extra });
  const average = t('def average(values):\n    return sum(values) / len(values)\n\nprint("평균:", average([80, 95, 88]))', 'def average(values):\n    return sum(values) / len(values)\n\nprint("average:", average([80, 95, 88]))');
  const averageOut = t('평균: 87.66666666666667\n', 'average: 87.66666666666667\n');
  const product = (rect, source) => code(rect, source, 'python');
  const draw = (brush, color, lines) => async ({ page, tool, drag }) => { await tool('pen'); for (const line of lines) await drag(line); await page.mouse.move(60, 60); };
  const wave = (y, amp) => Array.from({ length: 60 }, (_, i) => [120 + i * 9.5, y + Math.sin(i / 6) * amp]);
  const loop = (cx, cy, r) => Array.from({ length: 50 }, (_, i) => [cx + Math.cos(i / 7.8) * r, cy + Math.sin(i / 7.8) * r * .8]);

  return {
    select: { items: { a: note([25, 240, 190, 140], t('회의 안건', 'Agenda')), b: shape([265, 190, 270, 200], 'rectangle', '#eee9ff'), c: shape([600, 220, 160, 160], 'ellipse', '#e4f4ee') }, act: ({ click }) => click(400, 290) },
    hand: { items: { ...flow, n: note([290, 40, 190, 120], t('이번 주 목표', 'This week')), ab: link('a', 'b'), ac: link('a', 'c') } },
    'user-group': { items: { g: make('user-group', [130, 180, 540, 140], { groupTitle: t('디자인 팀', 'Design team'), members: [['Mina', 101, '#7558d9'], ['Jun', 204, '#439aa0'], ['Sora', 318, '#e88b63'], ['Alex', 42, '#bf6a8f']].map(([nickname, tag_number, borderColor], i) => ({ user_id: i + 1, nickname, tag_number, borderColor, nameColor: '#202124' })) }) } },
    anchor: { wide: 1000, items: { ...flow, ab: link('a', 'b'), ac: link('a', 'c') }, act: async ({ page }) => {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('canvas-open-anchors', { detail: { point: { x: 0, y: 0 } } })));
      for (const name of [t('회의 보드', 'Meeting board'), t('주문 흐름', 'Order flow')]) { await page.locator('.anchor-dialog input[name=anchor-name]').fill(name); await page.locator('.anchor-dialog').getByRole('button', { name: t('추가', 'Add') }).last().click(); }
    } },
    'media-file': { items: { v: { kind: 'link', mediaType: 'video', url: '/api/canvases/999021/media/aaaa-bbbb.webm', title: 'intro.webm', filename: 'intro.webm', mediaLoop: false, mediaState: { paused: true, time: .8, updatedAt: 1, actor: 'guide' }, ...place(130, 60, 540, 380), permission } }, act: async ({ page, click }) => { await page.waitForTimeout(800); await click(400, 70); await page.mouse.move(...screen(400, 330)); await page.waitForTimeout(700); }, now: true },
    pdf: { items: { p: { kind: 'pdf', src: '/api/canvases/999021/pdfs/00000000-0000-4000-8000-000000000000', filename: 'report.pdf', ...place(240, 20, 320, 460), permission }, n: note([590, 150, 190, 130], t('이 문단 다시 확인', 'Check this part')) }, act: ({ page }) => page.waitForTimeout(1500) },
    laser: { items: { c: make('chart', [130, 60, 540, 380], { chartType: 'line', title: t('월별 방문자', 'Visitors by month'), columns: [t('월', 'Month'), t('방문자', 'Visitors')], rows: [1, 2, 3, 4, 5, 6].map((m, i) => [t(`${m}월`, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'][i]), String([120, 180, 160, 240, 310, 420][i])]) }) }, act: async ({ tool, drag }) => { await tool('laser'); await drag(loop(590, 150, 52), { hold: true }); }, now: true },
    pen: { items: {}, act: draw('pen', '', [wave(150, 44), loop(230, 330, 70), loop(400, 330, 70), loop(570, 330, 70)]) },
    eraser: { items: {}, act: async api => { await draw('pen', '', [wave(150, 44), wave(250, 44), wave(350, 44)])(api); await api.tool('eraser'); await api.drag(Array.from({ length: 30 }, (_, i) => [400 + i * 2, 90 + i * 11])); } },
    shape: { items: { a: shape([70, 70, 170, 130], 'rectangle', '#eee9ff'), b: shape([315, 70, 170, 130], 'ellipse', '#e4f4ee'), c: shape([560, 70, 170, 130], 'diamond', '#fff0dc'), d: shape([70, 300, 170, 130], 'cloud', '#e3effb'), e: shape([315, 300, 170, 130], 'cylinder', '#fbe6ec'), f: shape([560, 300, 170, 130], 'star', '#fff5c9') } },
    connect: { items: { ...flow, ab: link('a', 'b', { waypoints: encodeWaypoints(flow.a, flow.b, [[240, 60], [420, 60]].map(([x, y]) => place(x, y))) }), ac: link('a', 'c', { label: t('완료 후', 'then') }) } },
    css: { items: { s: code([180, 100, 440, 300], css, 'css') } },
    js: { items: { s: code([180, 100, 440, 300], js, 'javascript') } },
    // A close look at its code: the object is taller than the picture.
    html: { wide: 480, items: { h: make('html', [168, 62, 520, 760], Object.fromEntries(['html', 'text'].map(field => [field, `${html}\n<h2>${t('이번 주', 'This week')}</h2>\n<ul>\n  <li>${t('월요일: 맑음, 24도', 'Monday: sunny, 24°')}</li>\n  <li>${t('화요일: 구름, 22도', 'Tuesday: cloudy, 22°')}</li>\n  <li>${t('수요일: 비, 19도', 'Wednesday: rain, 19°')}</li>\n</ul>`]))) }, act: async ({ page }) => { await page.locator('.html-object-content header button').evaluate(button => button.click()); await page.locator('.html-object-editor .view-lines').waitFor(); await page.waitForTimeout(1200); } },
    text: { items: { a: text([60, 60, 330, 380], t('# 여행 계획\n\n- 항공권 예매\n- **숙소** 정하기\n- 환전\n\n> 출발은 5월 3일', '# Trip plan\n\n- Book flights\n- Choose a **hotel**\n- Exchange money\n\n> We leave on May 3')), b: text([450, 110, 290, 240], t('두 점 사이의 거리\n\n$$d=\\sqrt{(x_2-x_1)^2+(y_2-y_1)^2}$$', 'Distance between two points\n\n$$d=\\sqrt{(x_2-x_1)^2+(y_2-y_1)^2}$$')) } },
    note: { items: { a: note([60, 70, 215, 150], t('로그인이 너무 오래 걸려요', 'Signing in takes too long'), '#f6edcf'), b: note([300, 100, 215, 150], t('검색 결과가 정확해요', 'Search finds the right things'), '#dcefe2'), c: note([540, 60, 215, 150], t('모바일에서 글씨가 작아요', 'Text is small on phones'), '#f6edcf'), d: note([170, 280, 215, 150], t('알림을 끄고 싶어요', 'Let me turn off alerts'), '#e4e0f7'), e: note([420, 290, 215, 150], t('어두운 화면이 있으면 좋겠어요', 'A dark mode would help'), '#e4e0f7') } },
    frame: { items: { f: make('frame', [60, 60, 680, 390], { title: t('1. 서비스 소개', '1. Introduction') }), a: text([100, 110, 290, 190], t('# 함께 그리는 캔버스\n\n아이디어에서 실행까지 한곳에서', '# One shared canvas\n\nFrom idea to running code')), b: shape([450, 130, 240, 190], 'ellipse', '#eee9ff'), c: note([100, 310, 210, 110], t('발표 5분', '5 minutes')) } },
    'env-frame': { items: { f: make('env-frame', [40, 50, 720, 410], { title: t('개발 환경', 'Development'), frameEnv: 'API_URL=https://dev.example.com\nTIMEOUT=30' }), a: code([70, 100, 420, 200], 'import os\n\nurl = os.environ["API_URL"]\nprint(url, os.environ["TIMEOUT"])'), b: code([70, 315, 420, 135], 'console.log(process.env.API_URL);', 'javascript'), o: make('execution-output', [530, 100, 210, 170], result('a', 'https://dev.example.com 30\n')), ao: link('a', 'o') } },
    project: { wide: 1000, items: projectItems(t) },
    timer: { items: { a: make('timer', [220, 90, 360, 320], { timerDuration: 1500, timerRemaining: 1500000 }) } },
    question: { items: { q: make('question', [190, 25, 420, 450], { questionPrompt: t('물의 화학식은 무엇일까요?', 'What is the chemical formula of water?'), questionOptions: ['CO₂', 'H₂O', 'O₂', 'NaCl'], questionAnswer: 'H₂O' }) } },
    'logic-lab': { wide: 1100, items: { l: make('logic-lab', [-125, -75, 1050, 650]) } },
    graph: { items: { g: make('graph', [90, 50, 620, 400], {}) } },
    'cad-3d': { items: { g: make('cad-3d', [90, 50, 620, 400], {}) } },
    'continuous-value': { items: { v: make('continuous-value', [60, 140, 290, 220], { title: t('온도', 'temperature'), valueNumber: 23.5, valueMin: 0, valueMax: 40, valueStep: .5 }), c: code([440, 150, 310, 190], 'celsius = float(input())\nprint(celsius * 9 / 5 + 32)'), l: link('v', 'c') } },
    'discrete-value': { items: { a: make('discrete-value', [60, 130, 310, 240], { title: t('인원', 'people'), valueNumber: 4 }), b: make('discrete-value', [430, 130, 310, 240], { title: t('크기', 'size'), valueType: 'select', valueOptions: [t('작게', 'Small'), t('보통', 'Medium'), t('크게', 'Large')], valueNumber: 1 }) } },
    table: { items: { a: make('table', [80, 90, 640, 320], { columns: t(['메뉴', '가격', '재료', '비고'], ['Dish', 'Price', 'Made with', 'Note']), rows: t([['비빔밥', '9,000', '밥, 나물, 고추장', '**인기**'], ['냉면', '10,000', '메밀면, 육수', '여름'], ['김치찌개', '8,500', '김치, 두부', ''], ['잡채', '11,000', '당면, 채소', '예약']], [['Bibimbap', '9,000', 'Rice, greens, chili paste', '**Popular**'], ['Naengmyeon', '10,000', 'Buckwheat noodles', 'Summer'], ['Kimchi stew', '8,500', 'Kimchi, tofu', ''], ['Japchae', '11,000', 'Glass noodles', 'Order ahead']]) }) } },
    chart: { items: { a: make('chart', [40, 90, 350, 320], { chartType: 'bar', title: t('분기별 판매', 'Sales by quarter'), columns: [t('분기', 'Quarter'), t('온라인', 'Online'), t('매장', 'Store')], rows: [['Q1', '42', '30'], ['Q2', '55', '34'], ['Q3', '61', '29'], ['Q4', '78', '41']] }), b: make('chart', [430, 90, 330, 320], { chartType: 'donut', title: t('방문 경로', 'Where visits come from'), columns: [t('경로', 'Source'), t('비율', 'Share')], rows: t([['검색', '48'], ['공유 링크', '32'], ['직접 방문', '20']], [['Search', '48'], ['Shared links', '32'], ['Direct', '20']]) }) } },
    ide: { wide: 1000, items: { i: make('ide', [-40, -20, 880, 540], { ideOpenPath: '/src/main.py', ideOpenTabs: ['/src/main.py'] }) }, act: async ({ page, click }) => { await click(250, -5); await page.waitForTimeout(1200); await page.getByText('src', { exact: true }).first().click().catch(() => {}); } },
    'agent-rules': {
      wide: 1000,
      items: {
        r: make('agent-rules', [-40, -20, 880, 540], {
          agentRulesTitle: t('에이전트 규칙', 'Agent Rules'),
          agentRulesActivePath: '/rules/requirements.md',
          agentRulesFiles: [
            { path: '/rules', kind: 'folder' },
            {
              path: '/rules/requirements.md',
              kind: 'file',
              mode: 'matrix',
              content: t(
                '---\ntitle: 에이전트 요구사항 정의서\nmode: matrix\ntrigger: always_on\nscope: src/**\n---\n\n# 에이전트 요구사항 정의서\n\n> CLI 및 AI 에이전트가 준수할 핵심 규칙 매트릭스\n\n| 규칙 ID | 규칙 내용 | 우선순위 | 적용 범위 |\n| --- | --- | --- | --- |\n| R-001 | 코드 변경 후 단위 테스트와 빌드를 반드시 검증한다. | P0 | all |\n| R-002 | 비밀 키와 토큰을 저장소나 로그에 기록하지 않는다. | P0 | security |\n| R-003 | UI 문자열은 다국어 번역 키를 함께 갱신한다. | P1 | frontend |\n',
                '---\ntitle: Agent Requirements Spec\nmode: matrix\ntrigger: always_on\nscope: src/**\n---\n\n# Agent Requirements Spec\n\n> Core rule matrix followed by CLI and AI agents\n\n| Rule ID | Requirement | Priority | Scope |\n| --- | --- | --- | --- |\n| R-001 | Verify unit tests and build after every change. | P0 | all |\n| R-002 | Never commit secrets or tokens to source or logs. | P0 | security |\n| R-003 | Keep UI localization keys updated across locales. | P1 | frontend |\n',
              ),
            },
            { path: '/rules/guidelines.md', kind: 'file', mode: 'prose', content: t('# 일반 가이드\n\n- 작은 단위로 검증합니다.\n', '# General Guidelines\n\n- Verify in small steps.\n') },
            { path: '/config', kind: 'folder' },
            { path: '/config/agent.json', kind: 'file', content: '{\n  "name": "cli-agent",\n  "strict": true\n}\n' },
            { path: '/config/policy.yaml', kind: 'file', content: 'name: policy\ntrigger: always_on\n' },
            { path: '/config/prompt.xml', kind: 'file', content: '<?xml version="1.0" encoding="UTF-8"?>\n<agent-rules version="1.0">\n  <rule id="R-001">Verify tests</rule>\n</agent-rules>\n' },
          ],
        }),
      },
    },
    'code-viz': {
      wide: 1000,
      items: {
        v: make('code-viz', [-40, -20, 880, 540], {
          vizTitle: t('코드·메모리·증명 시각화', 'Code, Memory & Proof Visualizer'),
          vizLanguage: 'python',
          vizPreset: 'py-stdlib',
          vizTab: 'overview',
          vizStep: 11,
        }),
      },
    },
    notebook: { wide: 900, items: { n: make('notebook', [10, -20, 780, 540], { notebookCells: [{ id: 'c1', cellType: 'markdown', source: t('## 시험 점수 살펴보기', '## A look at exam scores') }, { id: 'c2', cellType: 'code', source: 'scores = [72, 88, 95, 61, 84]\nsum(scores) / len(scores)' }, { id: 'c3', cellType: 'code', source: 'for s in sorted(scores):\n    print(s, "#" * (s // 4))' }], notebookResults: { c2: { outputs: [{ output_type: 'execute_result', data: { 'text/plain': '80.0' }, execution_count: 1, metadata: {} }], executionCount: 1, exitCode: 0 }, c3: { outputs: [{ output_type: 'stream', name: 'stdout', text: [61, 72, 84, 88, 95].map(s => `${s} ${'#'.repeat(s >> 2)}`).join('\n') + '\n' }], executionCount: 2, exitCode: 0 } } }) } },
    terminal: { items: { v: make('terminal', [60, 40, 680, 420]) }, act: async ({ page }) => { await page.locator('.canvas-terminal').getByRole('button', { name: t('연결', 'Connect'), exact: true }).click(); await page.waitForTimeout(1500); } },
    desktop: { items: { d: make('desktop', [60, 40, 680, 420], { desktopMode: 'shared', desktopSession: 'review', desktopResolution: '1280x720' }) } },
    code: { items: { c: code([90, 110, 400, 260], average), o: make('execution-output', [570, 150, 190, 180], result('c', averageOut)), l: link('c', 'o') } },
    executor: { wide: 900, items: { r: make('executor', [-25, 160, 210, 180]), c: code([260, 150, 290, 200], average), o: make('execution-output', [625, 160, 200, 180], result('c', averageOut)), a: link('r', 'c'), b: link('c', 'o') } },
    'execution-output': { items: { c: code([50, 130, 300, 230], t('for i in range(1, 6):\n    print(f"{i}단계 완료")', 'for i in range(1, 6):\n    print(f"step {i} done")')), o: make('execution-output', [440, 110, 310, 270], result('c', [1, 2, 3, 4, 5].map(i => t(`${i}단계 완료`, `step ${i} done`)).join('\n') + '\n')), l: link('c', 'o') } },
    container: { items: { i: image([40, 130, 270, 240], 'nginx:stable-alpine'), c: container([410, 100, 350, 300], 'web'), l: link('i', 'c') } },
    'paas-app': { items: { i: image([30, 130, 260, 240], 'nginx:stable-alpine'), a: make('paas-app', [370, 40, 390, 420], { paasInstances: 3 }), l: link('i', 'a') }, act: ({ click }) => click(700, 58) },
    'container-image': { items: { a: image([60, 120, 310, 260], 'python:3.12-slim'), b: make('container-image', [430, 120, 310, 260], { imageSource: 'dockerfile', dockerfile: 'FROM alpine:3.20\nRUN apk add --no-cache curl' }) } },
    'network-switch': { wide: 1000, items: network(container, image) },
    'network-router': { wide: 1000, items: { a: make('network-switch', [-80, 40, 330, 190], { networkName: 'office' }), b: make('network-switch', [550, 40, 330, 190], { networkName: 'lab' }), r: make('network-router', [265, 290, 270, 190], { networkName: 'edge', routerNat: true }), l1: link('a', 'r'), l2: link('b', 'r') } },
    'network-lb': { wide: 1000, items: { w: make('network-switch', [-80, 160, 270, 190], { networkName: 'lan' }), i: image([1000, 100, 270, 240], 'nginx:stable-alpine'), i1: hidden(link('i', 'a')), i2: hidden(link('i', 'b')), f: make('network-lb', [260, 120, 270, 270], { networkName: 'front', lbPorts: 'tcp 80 8000' }), a: container([610, -20, 270, 240], 'web-1'), b: container([610, 270, 270, 240], 'web-2'), l0: link('w', 'f'), l1: link('f', 'a'), l2: link('f', 'b') } },
    'network-acl': { wide: 1000, items: { w: make('network-switch', [-80, 150, 270, 200], { networkName: 'lan' }), f: make('network-acl', [265, 110, 270, 280], { networkName: 'guard', aclRules: 'deny in tcp any 22\nallow in tcp any 80', aclDefault: 'allow' }), i: image([1000, 120, 270, 260], 'nginx:stable-alpine'), i1: hidden(link('i', 'a')), a: container([610, 120, 270, 260], 'web'), l0: link('w', 'f'), l1: link('f', 'a') } },
    'kube-deployment': { items: { i: image([20, 130, 250, 240], 'nginxinc/nginx-unprivileged'), d: make('kube-deployment', [340, 50, 430, 400], { kubeName: 'web', kubePort: 8080, kubeReplicas: 3 }), l: link('i', 'd') } },
    'kube-service': { items: { s: make('kube-service', [30, 80, 320, 340], { kubeName: 'web', kubePort: 80, kubeTargetPort: 8080 }), d: make('kube-deployment', [430, 70, 340, 360], { kubeName: 'web', kubePort: 8080, kubeReplicas: 2 }), l: link('s', 'd'), i: image([900, 130, 250, 240], 'nginxinc/nginx-unprivileged'), i1: hidden(link('i', 'd')) } },
    'kube-pod': { items: { i: image([40, 130, 270, 240], 'busybox:1.37'), p: make('kube-pod', [410, 90, 340, 320], { kubeName: 'job', kubeCommand: 'sleep 600' }), l: link('i', 'p') } },
    assembler: { items: { a: make('assembler', [30, 20, 350, 460], { assemblyOrders: [order('o1', 'review', t('점수 목록의 평균을 구하는 함수', 'A function that averages a list of scores'), { productId: 'p', agent: 'Codex' }), order('o2', 'coding', t('CSV에서 빈 줄을 지우는 코드', 'Remove empty lines from a CSV'), { agent: 'Codex' })] }), p: product([440, 140, 320, 220], average) } },
    'agent-flow': { wide: 1000, items: { f: make('agent-flow', [-30, -10, 860, 520], {
      title: t('에이전트 워크플로', 'Agent workflow'),
      text: JSON.stringify({
        goal: '',
        run: '',
        nodes: [
          { id: 'plan', name: t('계획', 'Plan'), x: 24, y: 54, type: 'agent', task: t('목표를 분석하고 작업 계획을 작성하세요.', 'Analyze the goal and write a task plan.'), agent: '', after: [], state: 'waiting' },
          { id: 'review', name: t('검토', 'Review'), x: 230, y: 54, type: 'agent', task: t('계획에서 누락된 조건과 개선점을 정리하세요.', 'List missing requirements and improvements.'), agent: '', after: ['plan'], state: 'waiting' },
          { id: 'approve', name: t('최종 승인', 'Final approval'), x: 436, y: 54, type: 'approval', task: t('검토 결과를 확인하세요.', 'Verify the review result.'), agent: '', after: ['review'], state: 'waiting' },
        ],
      }),
    }) } },
    'storage-bin': { wide: 960, items: { s: make('storage-bin', [-20, 80, 320, 320]), v: make('conveyor', [360, 210, 220, 60]), b: make('placer', [640, 90, 220, 300], { layoutColumns: 1 }), p: product([30, 175, 220, 130], 'print("ready")'), l1: link('s', 'v'), l2: link('v', 'b') } },
    conveyor: { wide: 1000, items: { a: make('assembler', [-85, 30, 280, 440], { assemblyOrders: [order('o1', 'placed', t('평균을 구하는 함수', 'A function for the average'), { productId: 'p' })] }), v: make('conveyor', [270, 220, 280, 60]), b: make('placer', [625, 60, 260, 380], { layoutColumns: 1 }), p: product([645, 130, 220, 150], 'print(sum([1, 2, 3]))'), l1: link('a', 'v'), l2: link('v', 'b') } },
    placer: { items: { b: make('placer', [40, 30, 720, 440], { layoutColumns: 2 }), p1: product([64, 94, 324, 160], average), p2: product([412, 94, 324, 160], 'words = text.split()\nprint(len(words))'), p3: product([64, 278, 324, 160], 'for row in rows:\n    print(", ".join(row))') } },
    sheet: { items: { a: make('table', [80, 80, 640, 340], { columns: t(['날짜', '지점', '판매량', '매출'], ['Date', 'Branch', 'Units', 'Revenue']), rows: [['2026-05-01', t('강남', 'North'), '128', '1,920,000'], ['2026-05-01', t('홍대', 'West'), '96', '1,440,000'], ['2026-05-02', t('강남', 'North'), '141', '2,115,000'], ['2026-05-02', t('홍대', 'West'), '103', '1,545,000'], ['2026-05-03', t('강남', 'North'), '156', '2,340,000']] }) } },
    image: { items: { a: { kind: 'image', src: PHOTO, filename: 'mountain.svg', ...place(90, 60, 470, 294), permission }, n: note([520, 290, 210, 130], t('표지 사진 후보', 'Cover photo?')) } },
    link: { items: { a: { kind: 'link', url: 'https://developer.mozilla.org/ko/docs/Web/CSS', title: 'CSS', mediaType: 'link', ...place(160, 160, 480, 180), permission } } },
  };
}

function projectItems(t) {
  const config = buildCreatedObject('project', { point: { x: .5, y: .5 } }, { permission }).item;
  const issue = (title, projectStatus, rank, extra = {}) => ({ kind: 'project', projectType: 'issue', projectBoard: 'p', title, text: '', projectIssueType: 'Task', projectStatus, projectRequestedStatus: '', projectAssignee: '', projectPriority: 'medium', projectStart: '', projectDue: '', projectParent: '', projectDependencies: [], projectSprint: '', projectPoints: 3, projectRank: rank, projectHistory: [], permission, ...extra });
  return {
    p: { ...config, title: t('모바일 앱 출시', 'Mobile app launch'), ...place(-90, -55, 980, 612), permission },
    i1: issue(t('푸시 알림 설정 화면', 'Push alert settings'), 'todo', 1024, { projectPriority: 'high', projectDue: '2026-12-28' }),
    i2: issue(t('스토어 소개 글 쓰기', 'Write the store listing'), 'todo', 2048),
    i3: issue(t('로그인 속도 개선', 'Speed up signing in'), 'progress', 1024, { projectIssueType: 'Bug', projectPriority: 'critical' }),
    i4: issue(t('접근성 점검', 'Accessibility check'), 'progress', 2048),
    i5: issue(t('앱 아이콘 확정', 'Final app icon'), 'done', 1024, { projectIssueType: 'Story' }),
  };
}
const network = (container, image) => ({ i: image([260, 640, 280, 230], 'nginx:stable-alpine'), i1: hidden(link('i', 'a')), i2: hidden(link('i', 'b')), i3: hidden(link('i', 'c')), w: make('network-switch', [230, 20, 340, 200], { networkName: 'lan' }), a: container([-60, 260, 280, 230], 'web'), b: container([260, 260, 280, 230], 'api'), c: container([580, 260, 280, 230], 'db'), l1: link('w', 'a'), l2: link('w', 'b'), l3: link('w', 'c') });

// --- Stand-ins for the services behind the canvas ------------------------------------------
function networkSummary(topology) {
  if (!topology) return {};
  const names = topology.switches.map(entry => entry.id ?? entry), ip = (name, n) => `10.88.${names.indexOf(name) + 1}.${n}`;
  const routers = new Set((topology.routers || []).map(entry => entry.id)), addresses = {}; let next = 10;
  const at = topology.links.map(entry => { const address = routers.has(entry.node) ? ip(entry.switch, 1) : ip(entry.switch, next++); addresses[entry.node] ??= address; return { ...entry, ip: address }; });
  return {
    hash: 'h', applied: true, issues: {},
    switches: Object.fromEntries(names.map(name => [name, { subnet: ip(name, 0) + '/24', ports: at.filter(entry => entry.switch === name).map(entry => ({ node: entry.node, ip: entry.ip })) }])),
    routers: Object.fromEntries([...routers].map(id => [id, { interfaces: at.filter(entry => entry.node === id).map(entry => ({ switch: entry.switch, ip: entry.ip })), nat: true, routes: 0 }])),
    balancers: Object.fromEntries((topology.balancers || []).map(entry => [entry.id, { vips: [addresses[entry.id]], backends: entry.backends.map((id, i) => ({ id, ip: addresses[id] || `10.88.1.${40 + i}`, healthy: true })) }])),
    acls: Object.fromEntries(at.filter(entry => entry.acl).map(entry => [entry.acl, { node: entry.node, switch: entry.switch, interface: 'n1' }])),
    containers: Object.fromEntries((topology.containers || []).map(entry => [entry.id, { networks: at.filter(one => one.node === entry.id).map(one => ({ switch: one.switch, ip: one.ip })), gateway: '' }])),
  };
}
function service(body, items, state) {
  const role = items[body?.objectId]?.runtimeRole;
  if (body?.operation === 'network_apply') { state.topology = body.topology; return { ...networkSummary(state.topology), applied: true }; }
  if (body?.operation === 'network_status') return { object: body.objectId, present: true, kind: role, interfaces: [], macs: [] };
  if (body?.operation === 'paas_status') return { vm: 'running', app: { image: 'nginx:stable-alpine', port: 80, route: 8088, memory: 128, instances: 3, env: '', routed: true, processes: [1, 2, 3].map(n => ({ Name: `app.${n}`, State: 'running' })) } };
  if (body?.operation === 'status') return {
    vm: 'running', images: {}, ...(body.network ? { network: networkSummary(state.topology) } : {}),
    containers: Object.fromEntries((body.containers || []).map(id => { const from = Object.values(items).find(item => item.kind === 'connector' && item.to === id); return [id, { status: 'running', image: items[from?.from]?.imageName || 'nginx:stable-alpine', startedAt: new Date().toISOString() }]; })),
  };
  return {};
}
function kubernetes(body, items) {
  const imageOf = id => items[Object.values(items).find(entry => entry.kind === 'connector' && entry.to === id && items[entry.from].imageName)?.from]?.imageName || '';
  const pods = (id, count) => Array.from({ length: count }, (_, i) => ({ name: `${items[id].kubeName}-7c9d5f-${['x2kq', 'm8vd', 'p4ht'][i]}`, phase: 'running', ready: true, restarts: 0, ip: `10.42.0.${11 + i}`, node: 'agora', image: imageOf(id), started: new Date().toISOString(), template: 't1' }));
  const one = id => {
    const item = items[id], linked = Object.values(items).filter(entry => entry.kind === 'connector');
    const links = linked.filter(entry => entry.to === id).map(entry => ({ id: entry.from, item: items[entry.from] })).filter(entry => entry.item.runtimeRole === 'container-image');
    const targets = linked.filter(entry => entry.from === id).map(entry => ({ id: entry.to, item: items[entry.to] }));
    const base = { phase: 'ready', version: 'v1', revision: desiredKube(item, links, { targets }).revision };
    if (item.runtimeRole === 'kube-service') { const target = Object.values(items).find(entry => entry.kind === 'connector' && entry.from === id)?.to; return { ...base, service: item.kubeName, clusterIP: '10.43.0.9', port: 80, targetPort: 8080, endpoints: pods(target, items[target].kubeReplicas).map(pod => ({ pod: pod.name, ip: pod.ip, ready: true })) }; }
    const count = item.kubeReplicas || 1; return { ...base, desired: count, ready: count, updated: count, image: links[0].item.imageName, pods: pods(id, count) };
  };
  if (body?.operation === 'overview') return { configured: true, objects: Object.fromEntries(body.ids.map(id => [id, one(id)])), unlisted: [] };
  return body?.objectId && items[body.objectId] ? one(body.objectId) : {};
}
const FILES = { '/': [['src', 'directory'], ['data', 'directory'], ['README.md', 'file'], ['requirements.txt', 'file']], '/src': [['main.py', 'file'], ['report.py', 'file']] };
const MAIN = 'from report import summary\n\nscores = [72, 88, 95, 61, 84]\n\n\ndef main():\n    for name, value in summary(scores).items():\n        print(f"{name}: {value}")\n\n\nif __name__ == "__main__":\n    main()\n';

await mkdir(output, { recursive: true });
// The canvas draws resting objects on the GPU as exact copies of their DOM. Pictures must show
// that and not the fallback for computers without one, so an emulated GPU draws here.
// A sandboxed frame that is isolated would not follow the picture's scale.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-features=IsolateSandboxedIframes'] });
// Every object the GPU stands in for has its picture on screen. One that has none yet is not DOM
// either (it would be missing from ours), so the canvas's own record of its pictures is read.
async function drawnByGpu(page) {
  let left = [];
  for (let i = 0; i < 80; i++) {
    left = await page.evaluate(async () => {
      const { canUseGpuObject } = await import('/src/canvas/gpuObjects/gpuObjectStore.js');
      const store = [...document.querySelectorAll('*')].find(element => element.__agoraDiagnostics)?.__agoraDiagnostics.gpu;
      if (!store?.enabled) return ['the GPU is off'];
      const entries = store.getSnapshot();
      return Object.entries(window.__tutorialItems()).filter(([id, item]) => canUseGpuObject(item) && (!entries.get(id) || entries.get(id).stale || entries.get(id).phase !== 'gpu'))
        .map(([id]) => `${id} (${store.failed.has(id) ? 'capture failed' : store.refused.has(id) ? 'never presented' : entries.get(id)?.phase || 'not captured'})`);
    });
    if (!left.length) return;
    await page.waitForTimeout(250);
  }
  throw new Error('not drawn by the GPU: ' + left.join(', '));
}
const failed = [], documents = {};
// A two-page document and a short clip for the PDF and video pictures.
async function makeDocuments() {
  const page = await browser.newPage(), style = '<style>body{font:15px/1.8 sans-serif;margin:56px;color:#222}h1{font-size:30px}div{height:220px;margin:24px 0;border-radius:8px;background:linear-gradient(90deg,#7558d9 30%,#e4dffb 30%)}</style>';
  for (const [locale, html] of Object.entries({
    ko: '<h1>사용자 조사 보고서</h1><p>새 사용자 24명이 처음 캔버스를 쓰는 과정을 살펴봤습니다. 대부분은 5분 안에 첫 도형을 만들었습니다.</p><div></div><p>연결선과 프레임은 설명을 본 뒤에 더 자주 사용했습니다.</p>',
    en: '<h1>User research report</h1><p>We watched 24 new users open a canvas for the first time. Most of them made their first shape within five minutes.</p><div></div><p>Connectors and frames were used more often after a short introduction.</p>',
  })) { await page.setContent(style + html + '<p style="break-before:page">2</p>'); documents[locale] = await page.pdf({ format: 'A4', printBackground: true }); }
  documents.video = Buffer.from(await page.evaluate(() => new Promise(resolve => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 540 }), draw = canvas.getContext('2d'), chunks = []; let frame = 0;
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
    const timer = setInterval(() => { draw.fillStyle = '#23204a'; draw.fillRect(0, 0, 960, 540); for (let i = 0; i < 7; i++) { draw.fillStyle = `hsl(${250 + i * 14} 70% ${52 + i * 4}%)`; draw.beginPath(); draw.arc(150 + i * 110, 270 + Math.sin(frame / 8 + i * .9) * 110, 42, 0, 7); draw.fill(); } frame++; }, 33);
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.onstop = async () => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(new Blob(chunks)); };
    recorder.start(); setTimeout(() => { clearInterval(timer); recorder.stop(); }, 1500);
  })), 'base64');
  await page.close();
}
try {
  await makeDocuments();
  const jobs = [];
  for (const locale of ['ko', 'en']) {
    setLocale(locale);
    for (const [id, scene] of Object.entries(scenes((ko, en) => (locale === 'ko' ? ko : en)))) if (!only.length || only.includes(id)) jobs.push({ locale, id, scene });
  }
  await Promise.all(Array.from({ length: Number(process.env.SHOT_WORKERS) || 4 }, async () => {
    for (let job; (job = jobs.shift());) {
      const { locale, id, scene } = job, t = (ko, en) => (locale === 'ko' ? ko : en);
      const user = { email: 'guide@example.invalid', nickname: 'Mina', tag_number: 101, role: 'ROLE_USER', status: 'ACTIVE' };
      const items = structuredClone(scene.items), state = {}; let revision = 0;
      // A wide scene shows more of the canvas in the same picture.
      const wide = scene.wide || WIDTH, clipWidth = wide * ZOOM, clipHeight = clipWidth * HEIGHT / WIDTH;
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1200 / clipWidth, locale: locale === 'ko' ? 'ko-KR' : 'en-US', ignoreHTTPSErrors: true, reducedMotion: 'reduce' });
      await context.addInitScript(({ token, user, locale }) => {
        // The canvas refuses a software GPU by its name.
        for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Tutorial GPU' : read.call(this, name); }; }
        const real = window.fetch;
        window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : real.apply(this, arguments); };
        if (window.origin === 'null') return; // A sandboxed preview has no storage.
        localStorage.setItem('agora_user', JSON.stringify(user)); localStorage.setItem('frelog_locale', locale);
        for (const axis of ['x', 'y']) localStorage.setItem(`agora_canvas_${axis}_axis`, 'false');
      }, { token, user, locale });
      const account = { exists: true, username: 'mina', displayName: 'Mina', shell: '/bin/bash', startDir: 'workspace', isAdmin: true };
      const preview = { title: t('CSS: 스타일시트 언어', 'CSS: the style sheet language'), description: t('웹 문서의 모양을 정하는 언어의 안내서와 참고 자료', 'Guides and references for the language that styles web pages'), siteName: 'MDN' };
      const answer = (path, body) => (/link-preview/.test(path || '') ? preview : path?.endsWith('/terminal/account') ? account : path?.endsWith('/terminal/ticket') ? { ticket: 'fixture', path: '/api/terminal/ws' } : /kubernetes/.test(path || '') ? kubernetes(body, items) : service(body, items, state));
      await context.route(url => url.pathname.startsWith('/api/'), route => {
        const path = new URL(route.request().url()).pathname; let data = { canvas_id: 999021, canvas_name: 'Tutorial' };
        if (path === '/api/auth/me') data = user;
        else if (path === '/api/link-preview') data = preview;
        else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
        else if (path.endsWith('/runtime/terminal/ticket')) data = { ticket: 'fixture', path: '/api/terminal/ws' };
        else if (path.endsWith('/runtime/terminal/account')) data = account;
        else if (path.includes('/runtime/')) data = answer(path, route.request().postDataJSON());
        else if (path.endsWith('/settings')) data = { canvas_name: 'Tutorial', settings_revision: 0, visibility: 'private', participants: [], group_permissions: { default: { read: true, write: true, execute: true } }, can_manage: true };
        return route.fulfill({ json: data });
      });
      await context.route(/\/pdfs\//, route => route.fulfill({ contentType: 'application/pdf', body: documents[locale] }));
      await context.route(/\/media\/.*webm/, route => route.fulfill({ contentType: 'video/webm', body: documents.video }));
      await context.routeWebSocket(/\/api\/terminal\/ws$/, ws => ws.onMessage(raw => {
        const command = JSON.parse(String(raw));
        if (command.type === 'attach') ws.send(JSON.stringify({ type: 'ready', offset: 0, exited: false, data: Buffer.from('mina@canvas:~$ ls /workspace\r\n\x1b[1;34mdata\x1b[0m  README.md  requirements.txt  \x1b[1;34msrc\x1b[0m\r\nmina@canvas:~$ python3 /workspace/src/main.py\r\nmean: 80.0\r\nbest: 95\r\nmina@canvas:~$ ').toString('base64') }));
      }));
      await context.routeWebSocket(/\/wss\/port\//, ws => {
        const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id'), send = data => ws.send(JSON.stringify(data));
        setTimeout(() => send(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items, groups, write_groups: groups, execute_groups: groups, is_admin: true, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' }), 100);
        ws.onMessage(raw => {
          const data = JSON.parse(String(raw)), reply = extra => send({ type: data.type + '_result', request_id: data.request_id, ok: true, ...extra });
          if (data.type === 'rtc_join') send({ type: 'rtc_peers', self_peer_id: 'peer', peers: [] });
          if (data.type === 'runtime_execute') {
            const file = data.service?.operation === 'resource' && (/\.webm$/.test(data.service.path) ? ['video/webm', documents.video] : ['application/pdf', documents[locale]]), from = Number(data.service?.offset) || 0;
            send({ type: 'runtime_result', request_id: data.request_id, ok: true, result: file ? { offset: from, size: file[1].length, type: file[0], version: 'v1', data: file[1].subarray(from, from + 65536).toString('base64') } : answer(data.service?.path, data.service?.body) });
          }
          if (data.type === 'workspace_files') reply({ result: data.operation === 'list' ? { entries: FILES[data.path] || [] } : { content: Buffer.from(MAIN).toString('base64'), size: MAIN.length, fileId: 'f', etag: 'e', resourceId: 'r', mtime: 1 } });
          if (data.type === 'ide_stage_list') reply({ files: [] });
          if (data.type === 'ide_stage_open') reply({ path: data.path, stage_id: 'session', base_content: MAIN });
          if (data.type === 'canvas_ops') {
            const changed = {};
            for (const op of data.operations) { if (op.action === 'delete') { delete items[op.id]; changed[op.id] = null; } else if (op.id) { items[op.id] = { ...items[op.id], ...op.patch }; for (const field of op.unset || []) delete items[op.id][field]; changed[op.id] = items[op.id]; } }
            send({ type: 'canvas_commit', client_id: client, author_id: 7, request_count: data.request_count, revision: ++revision, items: changed });
          }
        });
      });
      const page = await context.newPage();
      page.on('pageerror', error => failed.push(`${id}.${locale}: ${error.message}`));
      try {
        await page.goto(origin + '/canvases/999021');
        await page.waitForFunction(() => window.frelogCanvas?.read());
        await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
        await page.evaluate(items => { window.__tutorialItems = () => items; }, items);
        await drawnByGpu(page);
        await page.waitForTimeout(1200);
        const api = {
          page,
          click: (x, y) => page.mouse.click(...screen(x, y)),
          tool: async name => { await page.keyboard.press({ pen: 'Control+3', eraser: 'Control+4', laser: 'Control+5' }[name]); await page.waitForTimeout(250); },
          drag: async (points, { hold } = {}) => { await page.mouse.move(...screen(...points[0])); await page.mouse.down(); for (const point of points) await page.mouse.move(...screen(...point)); if (!hold) { await page.mouse.up(); await page.waitForTimeout(250); } },
        };
        if (process.env.DEBUG_SHOTS) await page.screenshot({ path: `${process.env.DEBUG_SHOTS}/${id}.${locale}.full.png` });
        // Leave only the canvas: every fixed part of the page around it would cover the picture.
        await page.addStyleTag({ content: '.canvas-quick-dock,.canvas-header,.canvas-panel-slot{display:none!important}' + (id === 'select' ? '' : '.canvas-floating-context-bar{display:none!important}') });
        await scene.act?.(api);
        if (!scene.now) { await page.mouse.move(8, 500); await page.waitForTimeout(700); }
        const png = await page.screenshot({ clip: { x: 720 - clipWidth / 2, y: 500 - clipHeight / 2, width: clipWidth, height: clipHeight } });
        const webp = await page.evaluate(async data => {
          const picture = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
          const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 750 });
          canvas.getContext('2d').drawImage(picture, 0, 0, 1200, 750);
          return canvas.toDataURL('image/webp', .84).split(',')[1];
        }, png.toString('base64'));
        await writeFile(new URL(`${id}.${locale}.webp`, output), Buffer.from(webp, 'base64'));
        console.log('ok', id, locale);
      } catch (error) { failed.push(`${id}.${locale}: ${error.message.split('\n')[0]}`); }
      await context.close();
    }
  }));
} finally { await browser.close(); }
if (failed.length) { console.error([...new Set(failed)].join('\n')); process.exitCode = 1; }
