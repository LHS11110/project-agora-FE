// Tool order and category labels are managed here, independently of the page.
export const canvasToolCategories = [
  { id: 'navigate', label: '탐색·협업', tools: [
    { id: 'select', label: '선택', description: '선택 및 이동', icon: 'select' },
    { id: 'hand', label: '손', description: '캔버스 화면 이동 · 마우스로 집어서 드래그', icon: 'hand' },
    { id: 'user-group', label: '사용자 그룹', description: '사용자 프로필을 모아 캔버스에 배치', icon: 'user' },
    { id: 'anchor', label: '앵커', description: '클릭한 위치를 개인 앵커로 저장', icon: 'anchor' },
    { id: 'laser', label: '포인터', description: '레이저 포인터', icon: 'laser' },
  ] },
  { id: 'draw', label: '그리기', tools: [
    { id: 'pen', label: '펜', description: '드로잉', icon: 'pen' },
    { id: 'eraser', label: '지우개', description: '드로잉 지우개', icon: 'eraser' },
  ] },
  { id: 'diagram', label: '도형·연결', tools: [
    { id: 'shape', label: '도형', icon: 'shape' },
    { id: 'connect', label: '연결', description: '오브젝트 연결', icon: 'connect' },
  ] },
  { id: 'write', label: '글쓰기', tools: [
    {id:'css',label:'CSS',description:'HTML에 연결할 스타일',icon:'code'},
    {id:'js',label:'JavaScript',description:'HTML에 연결할 스크립트',icon:'code'},
    {id:'html',label:'HTML',description:'HTML 코드 편집 및 미리보기',icon:'code'},
    { id: 'text', label: '내용', description: '텍스트 · Markdown · LaTeX · 코드', icon: 'text' },
    { id: 'note', label: '포스트잇', icon: 'sticky' },
  ] },
  { id: 'planning', label: '진행·발표', tools: [
    {id:'frame',label:'프레임',description:'발표 화면 프레임',icon:'grid'},
    {id:'project',label:'프로젝트 관리',description:'이슈·칸반·스크럼·스프린트·로드맵',icon:'table'},
    { id: 'timer', label: '타이머', icon: 'timer' },
    { id: 'question', label: '문제 객체', description: '객관식·주관식 문제와 수동 채점', icon: 'document' },
  ] },
  { id: 'structure', label: '데이터·시각화', tools: [
    { id: 'logic-lab', label: '논리 회로', description: '게이트 배선 · 값 입력 · 파형과 진리표 · 명령어', icon: 'networkSwitch' },
    { id: 'graph', label: '수식 그래프', description: '2D·3D 수식·배열·조건부·미적분 그래프 (WebGPU)', icon: 'math' },
    { id: 'cad-3d', label: '3D 모델링', description: 'Tinkercad 스타일 3D 도형·CSG 불리언·STL 내보내기 (WebGPU)', icon: 'cube3d' },
    { id: 'continuous-value', label: '연속 값', description: '실수 슬라이더와 수치 입력', icon: 'settings' },
    { id: 'discrete-value', label: '이산 값', description: '정수·버튼·선택·문자 입력', icon: 'table' },
    { id: 'table', label: '테이블', icon: 'table' },
    { id: 'chart', label: '그래프', description: '그래프 추가', icon: 'chart' },
  ] },
  { id: 'execution', label: '코드·실행', tools: [
    { id: 'ide', label: 'IDE', description: 'VM 디렉터리 탐색·실시간 공동 편집·스테이징 저장 (WebGPU)', icon: 'code' },
    { id: 'notebook', label: '주피터 노트북', description: '셀 편집과 표·그래프·이미지 출력', icon: 'document' },
    { id: 'terminal', label: '터미널', description: '배치·학습용 캔버스 VM 셸', icon: 'terminal' },
    { id: 'code', label: '코드 객체', description: '블루프린트 코드 편집', icon: 'code' },
    { id: 'executor', label: '실행 객체', description: '연결된 코드 실행', icon: 'code' },
    { id: 'execution-output', label: '실행 결과 객체', description: '연결된 코드의 출력 표시', icon: 'document' },
    { id: 'container', label: '컨테이너', description: '캔버스 VM의 Docker 호환 컨테이너 · 이미지를 연결해 시작', icon: 'container' },
    { id: 'paas-app', label: 'Docker PaaS 앱', description: '이미지 연결 · 캔버스 VM의 Docker 배포와 인스턴스 조절', icon: 'container' },
    { id: 'container-image', label: '컨테이너 이미지', description: '레지스트리 이미지 또는 Dockerfile', icon: 'layers' },
  ] },
  { id: 'network', label: '네트워크', tools: [
    { id: 'network-switch', label: '스위치', description: '컨테이너를 같은 서브넷으로 묶는 L2 스위치', icon: 'networkSwitch' },
    { id: 'network-router', label: '라우터', description: '서브넷 사이 라우팅 · NAT 인터넷 연결', icon: 'router' },
    { id: 'network-lb', label: '로드 밸런서', description: '가상 주소로 받아 연결된 컨테이너에 분산', icon: 'balancer' },
    { id: 'network-acl', label: '네트워크 ACL', description: '스위치와 객체 사이 연결의 트래픽 필터', icon: 'shield' },
  ] },
  { id: 'kubernetes', label: 'Kubernetes', tools: [
    { id: 'kube-deployment', label: 'Deployment', description: '이미지를 연결해 Pod 여러 개로 배포 · 복제본 조절과 롤링 업데이트', icon: 'kubeDeployment' },
    { id: 'kube-service', label: 'Service', description: '연결한 Deployment나 Pod로 요청을 나누는 고정 주소', icon: 'kubeService' },
    { id: 'kube-pod', label: 'Pod', description: '이미지를 연결해 하나만 실행하는 Pod', icon: 'kubePod' },
  ] },
  { id: 'automation', label: '자동화', tools: [
    { id: 'assembler', label: '조립 객체', description: '주문을 받아 에이전트가 코드 객체를 만들고, 검증 후 컨베이어로 내보냄', icon: 'assembler' },
    { id: 'conveyor', label: '컨베이어 벨트', description: '승인된 결과물을 연결된 다음 객체로 옮기는 벨트', icon: 'conveyor' },
    { id: 'placer', label: '배치 객체', description: '도착한 객체를 격자·가로·세로로 정렬해 배치', icon: 'placer' },
  ] },
  { id: 'media', label: '미디어', tools: [
    {id:'media-file',label:'동영상·GIF',description:'동영상·GIF 업로드',icon:'image',upload:true,accept:'.gif,.mp4,.m4v,.mov,.webm,.ogv,image/gif,video/*'},
    { id: 'sheet', label: '데이터 시트', description: 'CSV · XLSX 데이터 시트 가져오기', icon: 'table', upload: true, accept: '.csv,.tsv,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    { id: 'pdf', label: 'PDF', description: 'PDF 문서 올리기', icon: 'document', upload: true, accept: 'application/pdf,.pdf' },
    { id: 'image', label: '사진', description: '사진 올리기', icon: 'image', upload: true },
    { id: 'link', label: '링크', description: '동영상·링크 공유', icon: 'link' },
  ] },
];
