# Rust / wgpu 렌더링

캔버스의 깊이별 GPU 렌더링은 `rust/agora-wgpu-renderer`의 Rust 코드(wgpu 31, lyon)를 WASM으로 빌드하여 사용한다. `DepthVectorLayer` → `wgpuEngine` → `WgpuCanvasRenderer` 순서다. **WebGPU를 우선**하고, 하드웨어 WebGPU 어댑터가 없으면 WebGL2를 쓴다. 한 캔버스는 컨텍스트 종류를 바꿀 수 없으므로 `hasHardwareWebGPU()`로 먼저 확인한다. 소프트웨어 어댑터(SwiftShader 등)는 제외하며, GPU를 사용할 수 없거나 장치가 손실되면 기존 캐시와 Canvas 2D/Worker 합성 경로를 사용한다.

## 무엇을 GPU로 그리나

| 객체 | 방식 |
|---|---|
| 도형·연결선·일반 텍스트·코드·이미지 | Canvas 2D로 래스터한 텍스처를 GPU가 합성 |
| 저장된 펜 스트로크 | lyon으로 삼각형화한 메시(4x MSAA). 확대해도 다시 래스터하지 않는다. 그림자만 저해상도 텍스처 |
| 노트·표·차트·수식·마크다운·문제·값·프로젝트·PDF·노트북·실행/결과 객체 등 | DOM을 SVG로 캡처해 GPU 텍스처로 그린다(`src/canvas/gpuObjects`) |

다음은 DOM 또는 Canvas 2D에 남는다.

- 선택·편집 중이거나, 누르면 바로 반응하는 객체 위에 포인터가 있을 때의 해당 객체
- 동영상·YouTube·HTML 객체(iframe)·터미널·작동 중인 타이머, 실행 중인 객체, 이름표가 있는 연결선, 배경 블러를 쓰는 객체
- 지금 그리고 있는 선, 선택·드래그 중인 선(지연이 없어야 하므로 2D)
- 포트폴리오 보기(발표) 화면

### DOM 객체 캡처

`useGpuObjects`가 사용자가 1.2초 동안 조작하지 않으면, 0.7초 동안 바뀌지 않은 객체를 최대 32개씩 묶어 캡처한다. `domSnapshot.js`는 계산된 스타일·이미지·웹 글꼴을 넣은 SVG를 만들고, 래스터라이저가 배율에 맞는 해상도로 텍스처에 그린다. GPU 프레임이 화면에 나온 것을 확인한 뒤(`confirm`) DOM을 내리므로 빈 프레임이 없다. 내용·크기·테마·언어가 바뀌면 캡처를 버리고, 위치만 바뀌면 그대로 쓴다. 캡처할 수 없는 객체(권한 없는 외부 이미지 등)는 DOM으로 남는다.

선택하지 않은 객체의 글자는 DOM에 없으므로 브라우저 내 찾기(Ctrl+F)와 화면 낭독기로는 읽을 수 없다.

### 렌더러 층

예전에는 깊이(depth)마다 렌더러를 만들어, 객체마다 깊이가 다른 캔버스에서 수백 개가 생겼다. 지금은 `depthRenderGroups.js`가 **실제로 겹쳐서 순서가 문제 되는 객체만** 다음 층으로 올린다. 한 층의 그리기 순서는 벡터·캡처 객체(깊이 순) → 펜 선 → DOM이다. 텍스처 픽셀은 객체 수가 아니라 필요한 면적에 따라 나눈다(`rasterBudget.js`). 단색·그라데이션·무늬 채우기와 테두리만 쓰는 고급 스타일 사각형은 DOM 없이 바로 그린다(`styling/styledShapeRaster.js`).

## 구성
- 텍스처: 1,024px 아틀라스와 개별 텍스처를 Rust GPU 리소스 ID로 관리한다. 변경된 페이지만 업로드한다.
- 장면: JS에서 48바이트 인스턴스(위치·크기·UV·회전·색)를 채우고 Rust가 GPU 버퍼에 올린다. 같은 텍스처가 연속된 항목만 묶어 깊이 순서를 유지한다.
- 카메라: 캐시된 장면의 카메라 이동은 인스턴스 버퍼와 텍스처를 재업로드하지 않고 uniform만 변경한다. DOM 카메라 이벤트와 같은 프레임에서 그려 정렬을 유지한다.
- 품질: 기존 그래픽 품질별 DPR·래스터 예산·그림자 정책을 유지한다.
- 오류: surface 재구성을 시도하며, 복구할 수 없는 surface/device 오류는 Canvas 2D 경로로 전환한다.

## 빌드

Rust, `wasm32-unknown-unknown` 타깃, `wasm-bindgen-cli 0.2.130`이 필요하다. wasm-bindgen 라이브러리와 CLI 버전은 일치해야 한다.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm run build:wasm
python3 scripts/wgpu-notices.py
npm run build
```

Cargo.lock을 사용한다. 생성된 `src/canvas/wgpu/pkg`와 `public/licenses/rust`는 배포 입력이며 저장소에 포함한다. Docker의 Node 빌드는 이 생성물을 사용하므로 Rust 소스를 수정했으면 WASM을 다시 생성해야 한다. `rust/**/target`은 Git과 Docker 컨텍스트에서 제외한다.

## 검증

```sh
node --test tests/wgpuSceneBatcher.test.js
PLAYWRIGHT_MODULE_PATH=/path/to/playwright-core/index.mjs REQUIRE_GPU=1 node scripts/check-depth-rendering-browser.mjs
node tests/integration/camera-layer-alignment.mjs
```

깊이 분리·병합, GPU 컨텍스트 손실 뒤 복구, GPU/Canvas2D 카메라 정렬을 검증한다. WebGL 메서드에서 인위적으로 JavaScript 예외를 발생시키는 과거 Pixi 전용 검사는 WASM 내부 호출을 중간에 끊으므로 실제 컨텍스트 손실 검사로 대체했다. WebGPU 장치의 실제 드라이버 손실은 별도 환경에서 검증해야 한다.

20만 개 혼합 객체 테스트는 `tests/integration/mixed-graphics.mjs`이다. `REQUIRE_GPU=1`로 하드웨어 Rust 렌더러 사용을 확인할 수 있다. 테스트 수치는 해당 하드웨어·축소 배율의 결과이며, 20만 개의 영상 디코더를 동시에 재생하는 시험은 아니다.

## 2026-11-17 검증 결과

- 단위 테스트: 551개 통과(인스턴스 패킹·아틀라스 업로드/해제 포함).
- 실제 브라우저: 36개 객체의 깊이 변경 6회, GPU 컨텍스트 손실 후 Canvas2D 복구 통과.
- 카메라 이벤트 직후 좌표 일치: 하드웨어 GPU와 Canvas2D 모두 통과.
- 20만 개 혼합 객체, low 품질, 배율 약 0.04, 1,200×850 headless Chrome, 준비 완료 후 약 2.5초 이동·확대: Rust/wgpu WebGL 약 60.65fps, 최대 프레임 간격 16.8ms. 같은 조건의 Canvas2D는 약 43.79fps, 최대 266.6ms.

초기 준비 시간을 제외한 짧은 단일 측정이다. 이미지·미디어는 대량 객체 LOD 개요를 사용하며 실제 스트리밍 동시 재생 성능을 뜻하지 않는다. 프레임 수는 브라우저 rAF 간격으로 측정한다.
