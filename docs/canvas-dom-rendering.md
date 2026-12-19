# 캔버스 객체: WebGPU와 DOM

캔버스에 놓인 객체는 WebGPU로 그리는 것이 기본이고, 아래 "DOM으로 남는 것"만 DOM입니다.

## 확인 방법

`tests/integration/canvas-dom-audit.mjs`가 객체를 놓고, 무엇으로 그려지는지와 그림이 자기 DOM과
같은지를 객체별 픽셀로 비교합니다(차이 1% 이하).

| 환경 변수 | 뜻 |
|---|---|
| `AGORA_E2E_SET=kinds` | 손으로 고른 객체. 터미널 연결, YouTube 재생, 벨트 운반, 연결된 CSS, GPU 상실도 실제로 해 봄 |
| `AGORA_E2E_SET=tools:0` ~ `tools:3` | 캔버스 도구가 만드는 모든 객체. 새 도구는 자동으로 포함 |
| `AGORA_E2E_BACKEND=webgl`, `webgpu` | 렌더러 백엔드. 실제로 그 백엔드인지도 검사 |
| `AGORA_E2E_NO_UPLOAD=1` | WebGPU가 이미지를 거부하는 경우. WebGL로 넘어가야 함 |
| `AGORA_E2E_REPORT=1` | 검사 없이 표만 출력 |

둘 다 소프트웨어 렌더링이므로 속도는 재지 않습니다. 일반 텍스트와 코드는 GPU가 없을 때도 2D로
그려져 비교할 DOM이 없고, 움직이는 객체도 픽셀 비교에서 빠집니다.

## 백엔드 선택

WebGPU → WebGL2 → DOM과 2D 캔버스 순서입니다. 캔버스는 처음 정한 컨텍스트를 바꿀 수 없고, Rust는
업로드 예외에서 복구하지 못합니다. 그래서 시작할 때 다른 캔버스에서 그리기와 이미지 업로드를
시험하고(`probeWebGpuUpload`), 실패하면 WebGL로 시작합니다. 그린 뒤에 실패하면 바로 DOM으로 돌아갑니다.

## 이번에 GPU로 옮긴 것

| 객체 | 방법 | 코드 |
|---|---|---|
| 커넥터 라벨 | 라벨 내용마다 한 번 캡처한 그림을 경로 가운데에 스프라이트로 놓음. 움직여도 다시 캡처하지 않음 | `connectors/connectorLabels.js`, `ConnectorLabelCapture.jsx` |
| 회전 애니메이션(spin) | 이동 그룹의 회전 유니폼 | `wgpu/moveGroups.js`, `rust/agora-wgpu-renderer` |
| 큰 표 | 보이는 부분만 캡처(보이는 요소 1500개까지) | `gpuObjects/domSnapshot.js` |
| 정적 HTML | 스크립트 없는 읽기 가능한 프레임에서 캡처 | `content/staticHtml.js`, `HtmlObject.jsx` |
| YouTube 썸네일, 연결 전 터미널, 쉬는 컨베이어 | 일반 캡처 | `gpuObjects/gpuObjectStore.js` |

## DOM으로 남는 것과 대안

| 대상 | GPU로 못 그리는 이유 | 대안 |
|---|---|---|
| 스크립트·링크·입력·외부 자원이 있거나, CSS/JS/값 객체가 연결되었거나, 스크롤되는 HTML | 샌드박스 프레임은 바깥에서 읽을 수 없고, 읽게 하면 격리가 깨짐 | 실제 iframe. 정적인 페이지만 GPU |
| 연결된 터미널 | xterm이 계속 바뀌고 입력을 받음 | 연결된 동안만 DOM, 끊으면 GPU |
| 재생 중인 YouTube | 다른 출처의 플레이어 | 재생하는 동안만 DOM, 닫으면 썸네일을 GPU로 |
| 물건이 지나가는 컨베이어 | CSS로 움직이는 벨트 | 지나가는 동안만 DOM |
| 실행 중인 타이머·코드 | 매초 캡처하는 비용이 DOM보다 큼 | 실행하는 동안만 DOM |
| 업로드한 동영상·GIF | 재생 위치와 컨트롤이 요소 안에 있음 | DOM 유지 |
| 회전·확대하는 펜 선 | 선은 그룹 회전을 쓰지 않는 잉크 메시 | 애니메이션 동안만 DOM |
| 편집 중이거나 단독 선택된 객체 | 커서·선택·입력이 필요 | 그 객체 하나만 DOM |
| 캡처 실패(삽입할 수 없는 글꼴·이미지, 배경 흐림, 보이는 요소 1500개 초과) | 똑같이 그릴 수 없음 | DOM 유지, 내용이 바뀌면 다시 시도 |
| 하드웨어 GPU가 없거나 GPU를 잃음 | — | 전체가 DOM과 2D 캔버스로 전환 |

## 지켜야 할 것

- 객체 데이터는 그대로인데 **연결된 다른 것** 때문에 모습이 바뀌면 `gpuStore.invalidate(id)`를 부릅니다.
  그러면 `outdated`에 올라가 다시 캡처됩니다.
- 새 역할은 `gpuObjectStore.js`의 `STILL_ROLES`에 넣어야 GPU로 그려집니다. `runtimeRole` 대신 `format`으로
  구분하는 역할은 `shapeRole.js`에도 넣습니다. 빠지면 빈 사각형이 겹쳐 그려집니다.
- GPU를 잃으면 `SceneViewModel`이 표현을 처음부터 다시 정합니다. 캡처를 기다리던 객체가 빈칸으로
  남지 않게 하기 위해서입니다.
