import { ui } from '../i18n/locale.js';
import { useUiLocale } from '../i18n/useUiLocale.js';
import './canvas-objects-docs.css';

export const canvasObjectSections = [
  ['canvas-objects', '객체 모델 개요'],
  ['objects-basics', '만들기와 기본 조작'],
  ['objects-kinds', '객체 종류별 사용법'],
  ['objects-style', '스타일 설정'],
  ['objects-code', '코드로 객체 다루기'],
  ['objects-rules', '권한·협업 규칙'],
];

const basics = [
  ['도구 선택', 'Ctrl/⌘+1 선택 · 2 손 · 3 펜 · 4 지우개 · 5 레이저 · 6 포스트잇 · 7 도형 · 8 연결 · 9 텍스트 · 0 테이블, Ctrl/⌘+Shift+1 그래프 · Shift+2 사진 업로드. 나머지 도구는 왼쪽 도구 패널에서 고릅니다.'],
  ['만들기', '도구를 고른 뒤 캔버스를 클릭하거나 드래그합니다. 업로드 도구(사진·PDF·동영상·데이터 시트)는 파일을 선택하면 객체가 생깁니다.'],
  ['이동·크기·회전', '선택 도구로 드래그하고 모서리 핸들로 크기를 바꿉니다. 방향키로 미세 이동하며, 설정 패널에서 위치·크기·회전을 숫자로 입력할 수 있습니다.'],
  ['내용 편집', '텍스트·포스트잇·코드·표는 두 번 클릭해 편집합니다. 텍스트와 코드는 Ctrl/⌘+S로 저장하고, 포스트잇은 자동 저장합니다.'],
  ['다중 선택', 'Shift+클릭 또는 빈 곳을 드래그해 여러 객체를 고르면 설정 패널에서 공통 속성만 한 번에 바꿉니다.'],
  ['그룹·순서', 'Ctrl/⌘+G로 묶고 Ctrl/⌘+Shift+G로 풉니다. 같은 groupId의 객체는 함께 이동·회전합니다. 맨 앞/맨 뒤 버튼은 depth를 바꿉니다.'],
  ['스타일 복사', 'Ctrl+Alt+C로 선택한 객체의 스타일을 복사하고 Ctrl+Alt+V로 다른 객체에 붙여 넣습니다. 내용은 바뀌지 않습니다.'],
  ['잠금·숨김', '잠금은 이동·편집·삭제를 막는 실수 방지 기능입니다. 숨긴 객체는 발표·보기 화면에서 감추고, 애니메이션 뒤에 나타나게 할 수 있습니다. 편집 중에는 숨긴 객체도 클릭하거나 드래그로 감싸 선택할 수 있고, 선택한 동안 흐리게 보입니다. 보이는 객체 위에 겹쳐 있으면 Alt를 누른 채 클릭하세요.'],
];

const kinds = [
  ['도형 · shape', '도형 도구에서 모양 선택', 'shapeType, fill, fillOpacity, color, strokeWidth, visualStyle', '사각형·원·삼각형·별·구름·원통 등 21종입니다. arrow는 bend·startHead·endHead로 곡선 화살표를 만듭니다.'],
  ['연결선 · connector', '연결 도구로 시작 객체 → (빈 곳 클릭으로 경유점) → 도착 객체를 클릭', 'from, to, label, labelMode, startHead, endHead, bendPoints, waypoints', '연결한 객체를 따라 움직입니다. 경유점을 지정하면 그 순서대로 지나며 꺾이는 곳은 곡선으로 이어지고, Backspace로 마지막 경유점을 취소합니다. 코드·실행 객체 사이에서는 실행 순서와 입력 전달을 정의합니다.'],
  ['내용 · text', '텍스트 도구', 'text, renderMode(plain·markdown·latex·code), language, filename', '문서·수식·코드를 하나의 객체로 다룹니다. 코드 모드는 구문 강조와 실행 프레임을 제공합니다.'],
  ['포스트잇 · note', '포스트잇 도구', 'text(Markdown), color', '빠른 메모용이며 편집 내용을 자동 저장합니다.'],
  ['HTML · CSS · JS', '글쓰기 → HTML / CSS / JavaScript', 'text, language', 'HTML 미리보기 객체에 CSS·JavaScript 객체를 연결선으로 이어 붙입니다.'],
  ['표 · table', '테이블 도구 또는 데이터 시트(CSV·XLSX) 가져오기', 'columns, rows', '최대 100행·30열입니다. 셀을 두 번 클릭해 편집합니다.'],
  ['그래프 · chart', '그래프 도구', 'chartType(bar·line·area·pie·donut·scatter), columns, rows', '표 형태 데이터로 그래프를 그립니다.'],
  ['수식 그래프', '수식 그래프 도구', 'runtimeRole: "graph", graphMode(2d·3d), graphExpressions, graphView', '수식을 2D·3D로 그립니다. 하나만 선택하면 옆에 수식 편집기가 열리고, 드래그로 좌표를 이동하고 휠로 확대·축소합니다. 3D는 Shift+드래그로 회전합니다. 객체 자체는 이동 핸들로 옮깁니다.'],
  ['이미지 · image', '사진 도구 또는 붙여넣기', 'src, filename', '모서리·테두리·필터·그림자를 스타일로 지정할 수 있습니다.'],
  ['동영상·GIF·링크 · link', '동영상·GIF 업로드 또는 링크 도구', 'url, mediaType(video·gif·youtube·link), title', '재생 상태를 참여자와 공유하고, 일반 링크는 미리보기 카드로 표시합니다.'],
  ['PDF · pdf', 'PDF 도구', 'pdfPage', '페이지 넘김을 참여자와 함께 봅니다.'],
  ['프레임 · frame', '프레임 도구', 'title, frameRoles(presentation·containers·objects·build·env)', '발표 화면 단위입니다. 선택하면 발표, 프레임 안 컨테이너의 일괄 시작·중지, 프레임 안 객체의 일괄 잠금·숨김, 프레임 안 코드의 이미지 빌드, 프레임 안 코드가 읽을 환경 변수 중 쓸 기능을 여러 개 고를 수 있습니다. 중심이 프레임 안에 있는 객체가 대상입니다. 오토 레이아웃으로 안쪽 객체를 정렬할 수 있습니다.'],
  ['값 · value', '연속 값·이산 값 도구', 'valueType(real·integer·button·select·text), valueNumber, valueMin, valueMax, valueStep', '슬라이더·버튼·선택 입력을 모든 참여자와 공유하고 코드 입력으로 연결합니다.'],
  ['문제 · question', '문제 객체 도구', 'questionType, questionPrompt, questionOptions, questionMaxScore', '객관식·주관식 문제를 내고 수동으로 채점합니다.'],
  ['타이머', '타이머 도구', 'runtimeRole: "timer", timerDuration', '모든 참여자가 같은 카운트다운을 봅니다.'],
  ['실행 환경 객체', '주피터 노트북·학습용 터미널·실행 객체·코드 객체·실행 결과 객체', 'runtimeRole(notebook·terminal·executor·output)', '캔버스 VM에서 코드를 실행하거나 보드 위에서 학습용 터미널을 배치합니다. 실행 권한이 필요합니다.'],
  ['Rust 실행 및 시각화', '코드 객체 → Rust 또는 IDE → .rs 파일', 'language(rust), filename(main.rs)', 'fn main()이 있는 단일 파일을 작성해 실행하세요. 캔버스 IDE에서는 파일을 스테이징한 뒤 Shift+Enter로 실행합니다. 사전 빌드 모드는 먼저 사전 빌드를 누르세요. 코드 객체를 코드 시각화에 연결하면 소유권과 표준 컬렉션을 단계별로 살펴볼 수 있습니다. 메모리는 코드 분석에 따른 추정치입니다. 노트북은 Rust 셀마다 별도 프로그램을 실행합니다.'],
  ['코드 빌드 프레임', '프레임 도구 → 프레임 기능에서 코드 빌드 선택', 'frameRoles(build)', '프레임 안의 코드 객체를 실제 실행 순서대로 묶어 컨테이너 이미지로 빌드합니다. 순서는 실행 객체와 연결 객체를 따르고, 연결이 없으면 위에서 아래입니다. 결과·값 객체로 이은 출력은 다음 코드의 표준 입력이 되고, 같은 언어(Python·JavaScript·Shell)의 코드는 변수를 이어 씁니다. C·C++·Rust·Java·Lean은 빌드할 때 컴파일하므로 main이 필요합니다. Rust는 mod로 연결된 여러 파일과 Cargo.toml/Cargo.lock 기반 Cargo 빌드도 지원합니다. 파일 이름이 requirements.txt·package.json·packages.txt·Cargo.toml·Cargo.lock인 코드 객체는 패키지/빌드 설정으로, 그 밖의 언어는 파일로 들어가며, Dockerfile 코드 객체를 두면 그 내용대로 빌드합니다. 프레임(또는 코드 객체 하나)을 컨테이너에 연결하고 시작하면 빌드한 이미지로 실행되고, Docker 파일로 내려받아 다른 곳에서 docker build 할 수도 있습니다. 빌드에는 공간이 필요하니 실행 환경 설정에서 디스크를 12 GiB 이상으로 늘리세요.'],
  ['환경 변수 프레임', '환경 변수 프레임 도구 또는 프레임 기능에서 환경 변수 선택', 'frameRoles(env), frameEnv', 'frameEnv에 이름=값을 한 줄에 하나씩 적으면(.env 형식, # 주석 가능) 중심이 프레임 안에 있는 코드 객체가 실행할 때 프로세스 환경 변수로 읽습니다. Python은 os.environ, JavaScript는 process.env, C·C++는 getenv, Rust는 std::env::var, Java는 System.getenv, Shell은 $이름, Lean은 IO.getEnv를 씁니다. 프레임이 겹치면 안쪽(더 작은) 프레임의 값이 우선하고, 프레임 밖의 코드는 읽을 수 없습니다. 변수는 64개·16KB까지이며 PATH·HOME·PYTHONPATH·AGORA_로 시작하는 이름은 쓸 수 없습니다. Java와 Clang C·C++는 변수가 바뀌면 이전 실행의 상태를 초기화하고 실행합니다. 값은 객체에 저장되므로 프레임을 볼 수 있는 사람은 값도 볼 수 있습니다. 노트북과 컨테이너에는 적용되지 않습니다.'],
  ['컨테이너·이미지 객체', '컨테이너 도구·컨테이너 이미지 도구', 'runtimeRole(container·container-image), containerCommand, containerEnv, imageSource, imageName, dockerfile', '이미지 객체(레지스트리 이름 또는 Dockerfile)나 코드, 코드 빌드 프레임을 빈 컨테이너에 연결하면 시작할 때 그 이미지로 환경을 구축합니다. 컨테이너는 캔버스 VM 안의 Podman(Docker 호환)으로 실행되며 실행 권한이 필요합니다. 내려받거나 빌드하는 중에는 취소할 수 있습니다. 컨테이너 객체를 캔버스에서 지우면 잠시 뒤 컨테이너도 중지됩니다. 기본 디스크(6 GiB)는 작은 이미지만 담을 수 있으니, 큰 이미지를 쓰려면 실행 환경 설정에서 디스크 용량을 늘리세요.'],
  ['Kubernetes 객체', 'Deployment·Service·Pod 도구', 'runtimeRole(kube-deployment·kube-service·kube-pod), kubeName, kubeCommand, kubeEnv, kubeReplicas, kubePort, kubeTargetPort', '이미지 객체를 Deployment에 이어 배포하면 실제 Kubernetes 클러스터에서 Pod 여러 개로 실행됩니다. +·−로 Pod 수를 바꾸고, Pod를 눌러 로그를 보거나 지우면 클러스터가 새 Pod로 채우는 것을 볼 수 있습니다. Service를 Deployment나 Pod에 이으면 준비된 Pod로 요청을 나누며, 같은 캔버스의 Pod가 서비스 이름으로 접속합니다. 설정이나 연결을 바꾼 뒤 적용을 누르면 순차적으로 교체됩니다. 객체를 지우면 잠시 뒤 클러스터에서도 지워집니다. 쓰기와 실행 권한, 서버의 클러스터 설정이 필요합니다.'],
  ['네트워크 객체 (NFV)', '스위치·라우터·로드 밸런서·네트워크 ACL 도구', 'runtimeRole(network-switch·network-router·network-lb·network-acl), networkName, networkCidr, routerNat, lbAlgorithm, lbPorts, lbHealth, aclDefault, aclRules', '연결 객체로 컨테이너·라우터·로드 밸런서를 스위치에 이으면 캔버스 VM 안에 그 네트워크가 만들어집니다. 라우터는 서브넷 사이를 라우팅하고 NAT로 인터넷에 내보내며, 로드 밸런서는 연결된 컨테이너로 요청을 나누고, 스위치와 객체 사이에 둔 ACL은 그 연결의 트래픽을 걸러냅니다. 실행 권한이 필요하며 WebGPU로 그려집니다.'],
  ['에이전트 오케스트레이션', '자동화 → 에이전트 오케스트레이션 또는 IDE의 네트워크 아이콘', 'format(agent-flow), title, text', '단계를 선택하고 연결 → 버튼을 누른 뒤 다음 단계를 선택하세요. 선행 결과가 모두 준비되면 MCP 에이전트가 canvas_flow로 작업을 가져갑니다. 승인 단계는 화면에서 직접 처리하세요.'],
  ['보관함', '자동화 → 보관함', 'runtimeRole(storage-bin), assemblyProduct', '객체를 하나씩 끌어 넣으세요. 연결 도구로 보관함 → 벨트 A → 벨트 B 순서로 이으면 보관 중인 객체도 출발합니다. 끝에 배치 객체를 연결하면 자동 정렬되고, 컨테이너를 연결하면 그 아래에 놓입니다. 컨테이너를 끌면 함께 움직이며 객체만 따로 끌어 분리할 수 있습니다.'],
  ['조립·컨베이어·배치 객체', '자동화 → 조립 객체·컨베이어 벨트·배치 객체', 'runtimeRole(assembler·conveyor·placer), assemblyLanguage, assemblyOrders, conveyorSpeed, layoutMode(grid·row·column), layoutColumns, layoutGap, layoutFit, assemblyProduct', '조립 객체에 만들 코드를 주문하면 MCP로 연결한 에이전트가 canvas_assembly 도구로 주문을 받아 코드 객체를 만들고, 결과는 조립 객체 옆에서 검증을 기다립니다. 확인한 뒤 승인하면 연결 객체로 이은 컨베이어 벨트를 따라 이동해 배치 객체의 다음 칸에 놓이고, 수정 요청을 보내면 에이전트가 같은 객체를 고칩니다. 배치 객체는 안의 객체를 격자·가로·세로로 다시 정렬합니다.'],
  ['관리 터미널 · MCP', '상단 관리 터미널 런처(Ctrl+`)', 'dock(bottom·left·right·top·floating), MCP JSON-RPC 2.0', '원하는 영역에 도킹 가능한 실제 관리용 터미널에서 MCP 서버 및 VM 관리 셸로 캔버스를 제어합니다.'],
  ['프로젝트 · project', '프로젝트 관리 도구', 'project 필드', '이슈·칸반·스크럼·스프린트·로드맵을 캔버스 안에서 관리합니다.'],
  ['사용자 그룹 · user-group', '사용자 그룹 도구', 'groupTitle, members(최대 50명)', '참여자 프로필 묶음입니다. 접근 권한 그룹과는 별개입니다.'],
  ['드로잉 · stroke', '펜 도구', 'points, brush(pen·ink·highlighter·spray), color, strokeWidth, opacity', '자유 그리기입니다. 색과 두께는 펜 설정에서 바꾸며 고급 테두리 설정은 적용되지 않습니다.'],
  ['채널 · channel', '채팅 패널의 채널 추가', 'channelType(text·voice·category), name, order, categoryId', '텍스트·음성 채널과 카테고리입니다. 캔버스 화면에는 그려지지 않습니다.'],
];

const styleRows = [
  ['불투명도 · 블렌드', 'opacity 0~1 · blendMode: normal, multiply, screen, overlay, darken, lighten, color-dodge, color-burn, soft-light, hard-light, difference', '모든 객체 (블렌드는 드로잉 제외)'],
  ['모서리', 'cornerRadius: 숫자 또는 { linked, tl, tr, br, bl }, 0~240px', '사각형 계열 도형, 텍스트·코드·표·차트·이미지·링크·포스트잇 등'],
  ['채우기 레이어', 'fills[]: solid(color) · linear(angle 0~360, stops 2~6개) · radial · conic · image(url: https·/api·data:image, size: cover·contain·tile). 레이어마다 opacity·blendMode·visible', '도형(화살표 제외)·텍스트·포스트잇·프레임·코드·표·차트·링크·값·문제·프로젝트'],
  ['테두리', 'stroke: enabled, color, width 0.5~64, align(inside·center·outside), dashPattern(solid·dashed·dotted·custom), dash, gap, cap, join, sides { linked, top, right, bottom, left 0~32 }', '도형·연결선·프레임·이미지·카드형 객체 (드로잉 제외)'],
  ['효과', 'effects[]: drop-shadow · inner-shadow · layer-blur · background-blur, color, opacity, x·y ±48, blur 0~64, spread −24~32, enabled', '드로잉을 제외한 모든 객체'],
  ['필터', 'filters: brightness·contrast·saturate 0~200, grayscale·sepia·invert 0~100, hueRotate ±180', '드로잉을 제외한 모든 객체'],
  ['타이포그래피', 'typography: fontFamily, fontWeight 100~900, lineHeight 0.8~3, letterSpacing −4~24, paragraphSpacing 0~64, textAlign, overflowMode(visible·truncate·auto-fit), textColor', '텍스트·포스트잇·코드·표·값·문제·차트·프로젝트·연결선 라벨·도형 글자'],
  ['연결선', 'connector: routing(curved·straight·orthogonal), dashAnimation(none·forward·reverse), animationSpeed 0.25~4, labelStyle { background, color, borderColor, pill }', '연결선'],
  ['오토 레이아웃', 'autoLayout: enabled, direction(row·column·wrap), gap·padding 0~120, alignItems, justifyContent, widthMode·heightMode(fixed·hug·fill)', '프레임·도형 컨테이너. 적용 버튼을 누르면 안쪽 객체 위치를 계산해 저장합니다.'],
  ['사용자 CSS', 'customCss 1000자 이하. background·border·box-shadow·color·filter·transform·clip-path·padding 등 허용된 속성만 적용', '드로잉·연결선 제외'],
];

const planCode = `const api = window.frelogCanvas;
const style = {
  cornerRadius: 16,
  fills: [{ type: 'linear', angle: 135, stops: [
    { color: '#6366f1', pos: 0 }, { color: '#ec4899', pos: 100 },
  ] }],
  effects: [{ type: 'drop-shadow', y: 6, blur: 14, opacity: 0.2 }],
};
const plan = api.plan({
  version: 1,
  mode: 'merge',
  items: {
    card: {
      kind: 'shape', shapeType: 'rectangle',
      x: 200, y: 160, width: 320, height: 180,
      fill: '#6366f1', color: '#312e81',
      brush: 'style1:' + JSON.stringify(style),
    },
    title: {
      kind: 'text', renderMode: 'markdown',
      x: 220, y: 380, width: 280, text: '## Quarterly goals',
    },
    flow: { kind: 'connector', from: 'title', to: 'card', endHead: 'triangle' },
  },
});
console.log(plan.creates, plan.updates, plan.deletes);
api.apply(plan);`;

const sdkCode = `import json

style = {
    "stroke": {"enabled": True, "color": "#0f766e", "width": 3,
               "dashPattern": "dashed"},
    "typography": {"fontWeight": 700, "textAlign": "center"},
}
item_id = canvas.create({
    "kind": "text", "renderMode": "plain", "text": "Needs review",
    "x": 0.1, "y": 0.1, "width": 0.2, "height": 0.08,
    "brush": "style1:" + json.dumps(style),
})
canvas.patch(item_id, {"opacity": 0.85})`;

function Heading({ id, children }) { return <h3 className="sdk-heading" id={id}>{children}</h3>; }
function Code({ children }) { return <pre className="sdk-code"><code>{children}</code></pre>; }

export default function CanvasObjectsDocs() {
  useUiLocale();
  return <section className="docs-section canvas-objects-docs" id="canvas-objects">
    <div className="docs-section-title"><span className="section-kicker">GUIDE / CANVAS OBJECTS</span><h2>{ui('캔버스 객체 활용 가이드')}</h2><p>{ui('캔버스의 모든 요소는 kind 필드를 가진 객체(JSON)입니다. 도구로 직접 만들거나 캔버스 코드·브라우저 API·Python SDK로 만들고 바꿀 수 있으며, 모든 변경은 같은 저장 큐와 권한 검사를 거칩니다.')}</p></div>

    <Heading id="objects-basics">{ui('만들기와 기본 조작')}</Heading>
    <p>{ui('하단 빠른 도구 막대나 왼쪽 도구 패널에서 도구를 고릅니다. 선택 도구로 객체를 클릭하면 오른쪽 설정 패널과 빠른 스타일 막대가 열립니다.')}</p>
    <div className="docs-table-scroll"><table className="docs-api-table"><thead><tr><th>{ui('조작')}</th><th>{ui('방법')}</th></tr></thead><tbody>{basics.map(([name, how]) => <tr key={name}><td><strong>{ui(name)}</strong></td><td>{ui(how)}</td></tr>)}</tbody></table></div>

    <Heading id="objects-kinds">{ui('객체 종류별 사용법')}</Heading>
    <p>{ui('표의 필드는 객체 JSON에 저장되는 주요 키입니다. 캔버스 코드와 SDK에서 같은 이름을 사용합니다.')}</p>
    <div className="docs-table-scroll"><table className="docs-api-table canvas-objects-kind-table"><thead><tr><th>{ui('객체')}</th><th>{ui('만드는 방법')}</th><th>{ui('주요 필드')}</th><th>{ui('활용')}</th></tr></thead><tbody>{kinds.map(([kind, create, fields, use]) => <tr key={kind}><td><strong>{ui(kind)}</strong></td><td>{ui(create)}</td><td><code>{ui(fields)}</code></td><td>{ui(use)}</td></tr>)}</tbody></table></div>

    <Heading id="objects-style">{ui('스타일 설정')}</Heading>
    <p>{ui('설정 패널의 ‘상세 디자인 · 스타일 편집’에서 바꿉니다. 기본 값(color, fill, fillOpacity, strokeWidth, opacity, shadow*)은 객체에 바로 저장하고, 고급 스타일은 brush 필드(드로잉은 format)에 style1: 접두사를 붙인 JSON으로 저장합니다. 범위를 벗어난 값은 허용 범위로 보정합니다.')}</p>
    <div className="docs-table-scroll"><table className="docs-api-table"><thead><tr><th>{ui('설정')}</th><th>{ui('키 · 값 범위')}</th><th>{ui('적용 대상')}</th></tr></thead><tbody>{styleRows.map(([name, keys, targets]) => <tr key={name}><td><strong>{ui(name)}</strong></td><td><code>{ui(keys)}</code></td><td>{ui(targets)}</td></tr>)}</tbody></table></div>
    <div className="docs-note"><strong>{ui('넘치는 글자 처리')}</strong><p>{ui('truncate는 상자 밖 글자를 잘라 숨기고, auto-fit은 글자가 넘칠 때만 크기를 줄여 상자에 맞춥니다. 지정한 글자 크기보다 커지지는 않습니다.')}</p></div>
    <div className="docs-note"><strong>{ui('렌더링 참고')}</strong><p>{ui('선택한 객체와 고급 스타일 객체(최대 24개)는 정밀하게 렌더링합니다. 그보다 많으면 성능을 위해 나머지는 첫 채우기 색, 테두리 색·두께, 그림자 같은 기본 값 중심의 미리보기로 표시합니다. 프리셋·스타일 토큰·선택 색상 일괄 교체는 ‘프리셋·토큰’ 탭에서 사용합니다.')}</p></div>

    <Heading id="objects-code">{ui('코드로 객체 다루기')}</Heading>
    <p>{ui('상단 ‘캔버스 코드’ 또는 캔버스 페이지 콘솔의 window.frelogCanvas로 선언형 JSON을 검토한 뒤 적용합니다. 이 방식의 좌표는 브라우저 크기와 상관없는 1600×1000 픽셀 공간입니다.')}</p>
    <Code>{planCode}</Code>
    <p>{ui('Python SDK는 0~1 정규화 좌표를 사용합니다. brush를 patch하면 고급 스타일 전체가 바뀌므로, 일부만 바꿀 때는 기존 값을 읽어 합친 뒤 저장하세요.')}</p>
    <Code>{sdkCode}</Code>

    <Heading id="objects-rules">{ui('권한·협업 규칙')}</Heading>
    <ul className="canvas-objects-rules">
      <li>{ui('객체를 만들고 바꾸려면 쓰기 권한, 코드·노트북·터미널을 실행하려면 실행 권한이 필요합니다.')}</li>
      <li>{ui('permission을 생략한 새 객체는 현재 사용자의 기본 그룹으로 공유됩니다. 객체별 그룹 권한은 서버가 다시 검사합니다.')}</li>
      <li>{ui('잠긴 객체는 먼저 잠금을 해제해야 바꿀 수 있습니다. 잠금 해제와 다른 변경을 한 번에 보내면 거부됩니다.')}</li>
      <li>{ui('변경은 서버 저장이 확인된 뒤 모든 참여자에게 반영됩니다. 여러 객체 변경은 객체별로 처리되며 자동 롤백되지 않습니다.')}</li>
    </ul>
  </section>;
}
