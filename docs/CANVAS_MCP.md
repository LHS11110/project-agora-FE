# 캔버스 MCP 연결

Node.js 22 이상과 이 저장소의 npm 의존성이 필요합니다. 프런트엔드, Spring, C++ 캔버스 서비스와 Wall 브로커를 함께 업데이트하세요. 계정은 기존 사용자 테이블의 별도 인증 제공자를 사용합니다.

## 계정 만들기

1. 캔버스 설정에서 **에이전트 참여자 관리**를 열고 이름과 그룹을 선택합니다. 일반 참여자는 자신이 속한 그룹 중 읽기와 에이전트 생성이 허용된 그룹을 선택할 수 있습니다. 관리자는 읽기 가능한 일반 그룹을 선택할 수 있습니다.
2. 발급 직후 토큰을 복사해 CLI의 비밀 변수로 저장합니다. 다운로드한 자격 증명 파일도 토큰과 동일하게 보호하세요. 봇은 관리자가 별도로 생성합니다.
3. **관리 터미널의 `MCP 설정`**, 상단 **`MCP` 버튼 → `MCP 서버 등록`**, 또는 **캔버스 설정 → 에이전트/봇 토큰 발급 직후 카드**에서 클라이언트별(`Claude Code`, `Codex CLI`, `Cursor`, `VS Code`, `Claude Desktop`, `Gemini CLI`, `Antigravity`, `JSON`) CLI 명령과 설정 파일을 한 번에 복사·저장할 수 있습니다. 실행 디렉터리가 다르면 **경로 · 옵션**에서 저장소 절대 경로를 입력하세요.

계정별로 캔버스 하나에만 연결됩니다. 일반 사용자는 자신이 만든 계정만 조회·교체·폐기할 수 있고 관리자는 해당 캔버스의 모든 에이전트를 관리합니다. 일반 사용자가 위임한 계정이 생성자에게 없는 그룹으로 이동하면 접속이 거부됩니다. 관리자 권한이 필요한 서비스 계정은 관리자가 만들고 그룹 관리에서 명시적으로 역할을 부여하세요. 서비스 계정은 다른 서비스 계정을 발급할 수 없습니다.

## Stdio

저장소 루트에서 아래와 같이 실행합니다. MCP 클라이언트가 프로세스를 실행하는 경우 동일한 환경 변수를 전달하세요.

```bash
export AGORA_API_BASE_URL=https://localhost:8443
export AGORA_CANVAS_ID=42
read -rs -p 'Agent/Bot token: ' AGORA_AGENT_TOKEN
export AGORA_AGENT_TOKEN
read -rs -p 'User access token: ' AGORA_USER_TOKEN
export AGORA_USER_TOKEN
node mcp/canvas-mcp-server.mjs
```

봇 토큰은 AGORA_BOT_TOKEN으로도 전달할 수 있습니다. 모든 요청에는 `AGORA_AGENT_TOKEN`(또는 `AGORA_BOT_TOKEN`)과 함께 `AGORA_USER_TOKEN`이 필요합니다. 비밀번호가 필요한 캔버스는 AGORA_CANVAS_PASSWORD도 지정하세요. 사설 CA를 사용하는 경우 NODE_EXTRA_CA_CERTS에 CA 파일 경로를 지정하세요.

## HTTP

```bash
AGORA_API_BASE_URL=https://localhost:8443 npm run mcp:http
```

기본 주소는 http://127.0.0.1:3845/mcp 입니다. 외부 공개 시 TLS를 적용하세요. 모든 POST 요청에 다음 헤더가 필요합니다.

```http
Authorization: Bearer <canvas-agent-or-bot-token>
X-Agora-Canvas-Id: 42
X-Agora-User-Token: <user-access-token>
Content-Type: application/json
```

개발 서버(`npm run dev`)에서는 `/__agora_mcp/mcp` 경로가 자동으로 활성화됩니다. 서버 프로세스의 계정이나 브라우저 로그인 세션은 HTTP 요청에 상속되지 않습니다. 기존 브리지 토큰과 사용자 JWT는 `Authorization`에 사용할 수 없습니다. HTTP에서는 캔버스 비밀번호를 별도로 전달하지 않습니다.

## 도구와 권한

- canvas_get_summary, canvas_get_settings로 현재 상태와 그룹 정책을 확인합니다.
- 객체 조회·검색·생성·수정·이동·연결·삭제, 잠금과 표시 변경, 매니페스트 내보내기·계획·적용을 지원합니다. 변경 요청은 실시간 서버의 처리 응답을 기다립니다. 응답 전에 연결이 끊기면 먼저 현재 상태를 다시 확인하세요.
- canvas_execute_code는 지정한 코드 객체의 저장된 소스를 실행합니다. canvas_chat_history와 canvas_send_chat은 room_id 또는 object_id 중 하나를 받습니다.
- canvas_update_settings는 field와 value를 받습니다. 예를 들어 이름 변경은 `{"field":"canvas_name","value":"기획 회의"}`, 그룹 생성은 `{"field":"group_create","value":{"name":"design"}}`입니다. 참여자와 그룹 관리, 공개 범위, 비밀번호 변경은 관리자 전용입니다.
- 브라우저 선택·화면 이동·강조 기능은 로컬 콘솔에서 사용합니다.

그룹 최대 64개의 소속 마스크와 그룹별 64비트 정책은 별도로 관리합니다. 객체 권한은 해당 작업을 허용한 그룹과 객체의 그룹이 겹쳐야 합니다. 그룹 정책 저장 시 전체 그룹의 group_permissions 맵을 전달하세요. 이름으로 지정하는 정책은 read, write, execute, create, delete, chat, agent_create, name, description을 사용합니다. 읽기는 모든 작업에, 쓰기는 생성·삭제·채팅에 필요합니다.

기존 값 1, 3, 5, 7과 호환하기 위해 비트 0~2는 읽기·쓰기·실행 허용, 3~6은 객체 생성·삭제·채팅·에이전트 생성 제한, 7~8은 이름·설명 변경 허용입니다. 9~63은 확장용으로 남겨 두었습니다. 전체 마스크를 직접 전달할 때는 0x로 시작하는 16자리 16진수 문자열을 사용하세요.

컨테이너 배포와 복제본 관리는 [Kubernetes 설정과 canvas_kubernetes 사용법](KUBERNETES.md)을 참고하세요.

[사용자별 IDE 선택 영역과 화면 공유](IDE_OPERATIONS.md)에서 `canvas_ide_context` 및 `canvas_ide_capture` 사용법을 확인하세요.

## 그래프 기반 에이전트 오케스트레이션

캔버스의 **자동화 → 에이전트 오케스트레이션** 또는 IDE 왼쪽의 **에이전트 오케스트레이션**에서 그래프를 만듭니다. 두 화면은 같은 객체를 편집합니다. 처음에는 계획 → 검토 → 최종 승인 세 단계가 있습니다.

1. 목표와 각 작업 지시를 작성합니다. 담당자는 아래 목록 조회로 확인한 actor 값(예: `agent_7`, `bot_2`)을 사용합니다. 공란이면 쓰기 가능한 에이전트나 봇이 작업을 맡을 수 있습니다.
2. 출발 단계를 선택하고 **연결 →**을 누른 후 대상 단계를 선택합니다. 대상 아래의 연결 표시를 눌러 해제합니다. 작업은 병렬로 진행할 수 있으며 합류 단계는 모든 직전 단계가 완료되어야 열립니다.
3. **실행**을 누르면 작업 조회가 가능해집니다. 클라이언트가 직접 MCP 도구를 호출해야 합니다. 그래프는 외부 모델을 호출하거나 셸을 실행하지 않습니다.
4. 에이전트는 다음 순서로 `canvas_flow`를 호출합니다. 아래 식별자는 예시이며 실제 응답의 값을 사용하세요.

```json
{"operation":"list"}
{"operation":"claim","id":"graph","run":"run-id","node":"plan"}
{"operation":"submit","id":"graph","run":"run-id","node":"plan","claim":"claim-id","output":"검토할 계획"}
```

조회 응답의 tasks에는 목표와 지시, 직전 단계의 결과가 포함됩니다. claim 성공 후 작업을 시작하세요. 다른 작업자가 먼저 가져갔거나 변경 충돌이 발생하면 최신 상태를 조회하세요. 실패 시 submit 대신 fail을 사용하고 output에 이유를 적습니다. 결과는 4,000자까지입니다. 화면에서 **다시 배정**하면 이전 claim은 무효가 됩니다. 승인 단계는 결과를 확인한 뒤 편집 화면에서 승인합니다. 종료·초기화는 그래프의 실행 결과를 지우며 이미 작업을 가져간 외부 프로세스를 중단하지 않습니다.

그래프와 결과는 캔버스 객체의 읽기 권한에 따라 공유됩니다. 담당자 지정과 승인 단계는 작업 순서를 위한 기능입니다. 객체 자체를 수정할 수 있는 참여자는 그래프 데이터도 변경할 수 있습니다. 자격 증명은 그래프에 저장하지 마세요.
