// Tutorials for objects that compute, run and deploy: data, code, containers, networks, automation.
// [[…]] is a label of the canvas UI by its Korean key; it is shown in the reader's language.
export default {
  'logic-lab': {
    related: ['shape', 'discrete-value'],
    ko: {
      intro: '논리 게이트를 배선하고 신호가 흐르는 모습을 보는 실험실이에요. 처음에는 반가산기 예제가 들어 있어요.',
      steps: ['논리 회로 도구를 고르고 놓은 뒤, 객체를 클릭해 선택해요.', '[[소자 종류]]에서 게이트를 골라 [[+ 추가]]를 눌러요.', '출력 핀을 누르고 이어질 입력 핀을 눌러 배선해요. 연결된 입력 핀을 다시 누르면 풀려요.', '입력 값을 바꾸고 [[한 스텝]]이나 [[▶ 연속]]으로 돌려요.', '[[파형]]과 [[진리표]] 탭에서 결과를 확인해요.'],
      tips: ['[[회로 불러오기]]에서 8비트 가산기나 D 레지스터 예제를 열어 보세요.', '캔버스에 게이트 도형으로 그려 둔 회로도 [[캔버스 도형 가져오기]]로 불러올 수 있어요.'],
    },
    en: {
      intro: 'A bench for wiring logic gates and watching signals flow. It starts with a half adder.',
      steps: ['Choose the logic circuit tool, place it, then click the object to select it.', 'Pick a gate under [[소자 종류]] and press [[+ 추가]].', 'Press an output pin and then an input pin to wire them. Press a connected input pin to release it.', 'Change the inputs and run with [[한 스텝]] or [[▶ 연속]].', 'Check the result on the [[파형]] and [[진리표]] tabs.'],
      tips: ['Open the 8-bit adder or D register example under [[회로 불러오기]].', 'A circuit drawn with gate shapes on the canvas can be brought in with [[캔버스 도형 가져오기]].'],
    },
  },
  graph: {
    related: ['chart', 'cad-3d'],
    ko: {
      intro: '수식을 적으면 2D나 3D 그래프로 그려요. 미분, 적분, 조건부 함수도 그릴 수 있어요.',
      steps: ['수식 그래프 도구를 고르고 크기만큼 드래그해 놓아요.', '객체 하나만 선택하면 옆에 수식 편집기가 열려요.', '수식을 적어요. 예: y = x^2, 또는 f(x) = sin(x)', '그래프를 드래그해 좌표를 옮기고 휠로 확대해요.', '[[그래프 차원]]에서 3D로 바꾸면 곡면을 그려요.'],
      tips: ['[[예제 수식 불러오기]]에서 표기법을 익힐 수 있어요.', '3D에서는 Shift+드래그로 돌려 봐요.', '그래프 안을 드래그하면 좌표가 움직여요. 객체를 옮기려면 이동 핸들을 잡으세요.'],
    },
    en: {
      intro: 'Type a formula and it is drawn in 2D or 3D. Derivatives, integrals and piecewise functions work too.',
      steps: ['Choose the math graph tool and drag to the size you want.', 'Select just this object and an expression editor opens beside it.', 'Type an expression such as y = x^2 or f(x) = sin(x).', 'Drag the plot to move the axes and use the wheel to zoom.', 'Switch to 3D under [[그래프 차원]] to draw surfaces.'],
      tips: ['Learn the notation from the examples under [[예제 수식 불러오기]].', 'In 3D, rotate with Shift+drag.', 'Dragging inside moves the axes. To move the object, use its move handle.'],
    },
  },
  'cad-3d': {
    related: ['graph'],
    ko: {
      intro: '기본 도형을 쌓고 뚫어 3D 모델을 만들어요. 완성한 모델은 3D 프린팅용 파일로 내보낼 수 있어요.',
      steps: ['3D 모델링 도구를 고르고 크기만큼 드래그해 놓아요. 예제 모델이 들어 있어요.', '객체를 선택하고 [[기본 도형]]에서 도형을 골라 작업평면에 더해요.', '도형을 클릭해 [[크기 (mm)]]와 [[위치 (mm)]], [[회전 (°)]]을 맞춰요.', '구멍을 내려면 도형을 [[구멍]]으로 바꾸고, 본체와 함께 골라 [[그룹]]을 눌러요.', '[[내보내기]]에서 STL이나 OBJ 파일로 저장해요.'],
      tips: ['우클릭 드래그로 시점을 돌리고 휠로 확대해요.', '[[바닥]]을 누르면 떠 있는 도형이 작업평면에 붙어요.'],
    },
    en: {
      intro: 'Build 3D models by stacking basic shapes and cutting holes in them, then export for 3D printing.',
      steps: ['Choose the 3D modeling tool and drag to the size you want. A sample model is included.', 'Select the object and add a shape from [[기본 도형]] to the workplane.', 'Click a shape and set its [[크기 (mm)]], [[위치 (mm)]] and [[회전 (°)]].', 'To cut a hole, set a shape to [[구멍]], select it with the body and press [[그룹]].', 'Save an STL or OBJ file under [[내보내기]].'],
      tips: ['Right-drag to orbit and use the wheel to zoom.', 'Press [[바닥]] to drop a floating shape onto the workplane.'],
    },
  },
  'continuous-value': {
    related: ['discrete-value', 'html', 'code'],
    ko: {
      intro: '슬라이더로 실수 값을 정하는 객체예요. 값은 모두와 공유되고, 코드나 HTML의 입력으로 쓸 수 있어요.',
      steps: ['연속 값 도구를 고르고 놓을 자리를 클릭해요.', '[[값 객체 설정]]을 열어 이름과 최솟값, 최댓값, 증감 단위를 정하고 [[설정 저장]]을 눌러요.', '슬라이더를 움직이거나 숫자를 직접 적어요.', '연결 도구로 값 객체를 먼저, 코드나 HTML 객체를 나중에 클릭해 이어요.'],
      tips: ['코드 객체에는 표준 입력으로 전달돼요. Python이라면 input()으로 읽어요.', 'HTML 객체에서는 canvasValues[이름]으로 읽어요.'],
    },
    en: {
      intro: 'A slider for a real number. The value is shared with everyone and can feed code or HTML.',
      steps: ['Choose the continuous value tool and click where it should go.', 'Open [[값 객체 설정]], set the name, minimum, maximum and step, and press [[설정 저장]].', 'Move the slider or type a number.', 'With the connect tool, click the value first and a code node or HTML object second.'],
      tips: ['Code receives it on standard input; in Python, read it with input().', 'HTML reads it as canvasValues[name].'],
    },
  },
  'discrete-value': {
    related: ['continuous-value', 'html', 'code'],
    ko: {
      intro: '정수, 켜고 끄는 버튼, 선택 항목, 글자처럼 딱 떨어지는 값을 담아요.',
      steps: ['이산 값 도구를 고르고 놓을 자리를 클릭해요.', '[[값 객체 설정]]을 열고 [[입력 유형]]에서 정수·버튼·선택·입력 중 하나를 골라요.', '선택 유형이라면 항목을 한 줄에 하나씩 적고 [[설정 저장]]을 눌러요.', '연결 도구로 값 객체에서 코드나 HTML 객체로 이어요.'],
      tips: ['버튼 값은 켜짐이 1, 꺼짐이 0으로 전달돼요.', '누가 값을 바꾸든 모든 참여자에게 바로 보여요.'],
    },
    en: {
      intro: 'Holds values with distinct steps: integers, an on/off button, a choice or some text.',
      steps: ['Choose the discrete value tool and click where it should go.', 'Open [[값 객체 설정]] and pick integer, button, choice or text under [[입력 유형]].', 'For a choice, write one option per line, then press [[설정 저장]].', 'Use the connect tool from the value to a code node or HTML object.'],
      tips: ['A button is passed as 1 when on and 0 when off.', 'Whoever changes it, everyone sees the new value at once.'],
    },
  },
  table: {
    related: ['sheet', 'chart'],
    ko: {
      intro: '행과 열로 내용을 정리해요. 셀마다 Markdown을 쓸 수 있어요.',
      steps: ['테이블 도구를 고르고 설정 패널에서 행과 열 수를 정해요.', '캔버스를 클릭하거나 드래그해 놓아요.', '셀이나 열 이름을 두 번 클릭해 내용을 적어요.', '행이나 열이 더 필요하면 표를 선택하고 [[테이블 설정]]에서 수를 바꿔요.'],
      tips: ['최대 100행, 30열까지 만들 수 있어요.', '이미 있는 데이터는 데이터 시트 도구로 가져오는 편이 빨라요.'],
    },
    en: {
      intro: 'Arranges content in rows and columns. Every cell accepts Markdown.',
      steps: ['Choose the table tool and set the rows and columns in the settings panel.', 'Click or drag on the canvas to place it.', 'Double-click a cell or a column name to write in it.', 'For more rows or columns, select the table and change the numbers under [[테이블 설정]].'],
      tips: ['A table holds up to 100 rows and 30 columns.', 'For data you already have, the data sheet tool is faster.'],
    },
  },
  chart: {
    related: ['table', 'graph'],
    ko: {
      intro: '숫자 데이터를 막대·선·영역·원·도넛 그래프나 산점도로 보여줘요.',
      steps: ['그래프 도구를 고르고 놓을 자리를 클릭해요.', '객체를 선택하고 설정 패널에서 [[그래프 종류]]를 골라요.', '[[데이터 (CSV 또는 탭으로 구분)]]에 값을 붙여 넣어요. 첫 행은 열 이름, 첫 열은 항목이에요.', '[[데이터 적용]]을 누르면 그래프가 그려져요.'],
      tips: ['스프레드시트에서 범위를 복사해 그대로 붙여 넣을 수 있어요.', '원형 그래프는 첫 번째 숫자 열의 양수만 보여줘요.', '수식을 그리려면 수식 그래프 객체를 쓰세요.'],
    },
    en: {
      intro: 'Shows numbers as a bar, line, area, pie, donut or scatter chart.',
      steps: ['Choose the chart tool and click where it should go.', 'Select the object and pick a [[그래프 종류]] in the settings panel.', 'Paste values into [[데이터 (CSV 또는 탭으로 구분)]]. The first row holds column names and the first column holds items.', 'Press [[데이터 적용]] to draw it.'],
      tips: ['You can paste a range copied from a spreadsheet as is.', 'Pie charts show only the positive values of the first number column.', 'To plot a formula, use the math graph object.'],
    },
  },
  ide: {
    needs: 'execute', related: ['terminal', 'code'],
    ko: {
      intro: '캔버스 VM의 파일을 열어 함께 고치는 편집기예요. 여러 파일로 된 작업을 할 때 써요.',
      steps: ['IDE 도구를 고르고 크기만큼 드래그해 놓아요.', '왼쪽 [[탐색기]]에서 파일을 열거나 [[새 파일]]을 만들어요.', '파일을 열면 스테이징 영역에 올라가 다른 참여자와 동시에 고칠 수 있어요.', 'Ctrl+S나 [[저장]]을 눌러 VM 디스크에 저장해요.'],
      tips: ['저장하기 전의 내용은 터미널에서 보이지 않아요.', '[[전체 IDE]]를 누르면 넓은 화면으로 열려요.'],
    },
    en: {
      intro: 'An editor for the files in the canvas VM, shared with everyone. Use it for work that spans several files.',
      steps: ['Choose the IDE tool and drag to the size you want.', 'Open a file in the [[탐색기]] on the left, or create a [[새 파일]].', 'An open file goes to the staging area, where others can edit it with you.', 'Press Ctrl+S or [[저장]] to write it to the VM disk.'],
      tips: ['Until you save, the terminal does not see your changes.', 'Press [[전체 IDE]] to open it full size.'],
    },
  },
  'agent-rules': {
    needs: 'write', related: ['ide', 'code', 'table'],
    ko: {
      intro: 'CLI와 AI 에이전트가 참조할 규칙을 디렉터리·파일 구조로 문서화하고 MCP로 제공하는 도구예요.',
      steps: [
        '에이전트 규칙 도구를 고르고 크기만큼 드래그해 놓아요.',
        '왼쪽 [[규칙 탐색기]]에서 폴더와 규칙 파일(.md, .json, .yaml, .xml)을 만들거나 선택해요.',
        '마크다운 파일은 [[행렬]] 모드에서 원하는 열을 자유롭게 추가·편집하거나 [[평문]]·[[IDE 코드]] 모드로 전환해 작성해요.',
        'JSON·YAML·XML 파일은 확장자에 맞는 전용 구조 편집 UI와 [[IDE 코드]] 편집기를 오가며 관리해요.',
        '[[전체 IDE]]를 누르면 IDE 페이지의 에이전트 규칙 패널에서도 똑같이 설정하고 편집할 수 있어요.',
      ],
      tips: [
        '작성한 규칙은 MCP 서버의 canvas://agent-rules 리소스와 canvas_agent_rules 도구로 CLI 에이전트가 바로 읽고 수정할 수 있어요.',
        'VM이 연결되어 있다면 [[VM 동기화]] 버튼으로 지정한 루트 경로에 파일들을 한 번에 내보낼 수 있어요.',
      ],
    },
    en: {
      intro: 'Organizes rules for CLI and AI agents in a directory tree and exposes them through the MCP server.',
      steps: [
        'Choose the agent rules tool and drag to the size you want.',
        'Create or open folders and rule files (.md, .json, .yaml, .xml) in the [[규칙 탐색기]] on the left.',
        'For Markdown files, customize columns and rows in [[행렬]] mode, or switch to [[평문]] and [[IDE 코드]] modes.',
        'Edit JSON, YAML and XML files with their extension-specific visual editors or toggle to [[IDE 코드]].',
        'Press [[전체 IDE]] to configure and edit the same rules inside the IDE page.',
      ],
      tips: [
        'CLI agents can read, search and update these rules through the MCP canvas://agent-rules resource and canvas_agent_rules tool.',
        'When a VM is connected, press [[VM 동기화]] to write the rule directory into the workspace root path.',
      ],
    },
  },
  'code-viz': {
    needs: 'write', related: ['code', 'ide', 'connect'],
    ko: {
      intro: 'Python·C++·Rust·Java·Lean 4 코드의 표준 라이브러리 자료구조, 변수와 스택·힙 메모리, Lean 4 증명 목표 트리를 교육용으로 단계별 시각화하는 도구예요.',
      steps: [
        '코드 시각화 도구를 고르고 크기만큼 드래그해 캔버스에 놓아요.',
        '상단에서 [[시각화 언어]](Python, C++, Rust, Java, Lean 4)와 교육용 예제를 고르거나 [[코드 편집]]을 눌러 직접 코드를 작성해요.',
        '재생 버튼이나 [[실행 단계 슬라이더]]를 움직이며 각 줄의 자료구조(벡터·덱·힙·맵·연결 리스트·그래프)와 [[변수·메모리]] 변화를 확인해요.',
        'Lean 4 모드에서는 [[증명·목표 트리]]에서 전술(induction, cases, rw, simp 등)에 따라 가정과 목표가 어떻게 증명되는지 단계별로 살펴봐요.',
        '기존 코드 객체를 연결 도구로 코드 시각화 객체에 이으면 연결된 코드가 실시간으로 시각화돼요.',
      ],
      tips: [
        'C++에서는 포인터·스마트 포인터의 스택/힙 주소와 delete 해제 상태까지, Rust에서는 이동·대여·복제·Box/Rc/Arc 참조 수와 drop 해제 상태를 한눈에 비교할 수 있어요.',
        '실행 권한이 있다면 [[VM 실행]]으로 실제 캔버스 VM의 실행 결과와 추적을 바로 반영할 수 있어요.',
      ],
    },
    en: {
      intro: 'Visualizes Python, C++, Rust, Java and Lean 4 standard-library data structures, variables, stack/heap memory and Lean 4 proof trees step by step for teaching.',
      steps: [
        'Choose the code visualizer tool and drag on the canvas to place it.',
        'Pick a [[시각화 언어]] (Python, C++, Rust, Java, Lean 4) and an educational example, or press [[코드 편집]] to write your own code.',
        'Use the playback controls or [[실행 단계 슬라이더]] to inspect standard data structures (vectors, deques, heaps, maps, linked lists, graphs) and [[변수·메모리]] changes at every line.',
        'In Lean 4 mode, follow how tactics (induction, cases, rw, simp) transform hypotheses and goals in [[증명·목표 트리]].',
        'Connect an existing code object to the visualizer with the connect tool to visualize it live.',
      ],
      tips: [
        'In C++ you can see stack/heap addresses and freed blocks after delete; in Rust you can compare moves, borrows, clones, Box/Rc/Arc ref counts and drops.',
        'With execute permission, press [[VM 실행]] to run and trace directly on the live canvas VM.',
      ],
    },
  },
  notebook: {
    needs: 'execute', related: ['code', 'terminal'],
    ko: {
      intro: '코드와 설명을 셀로 나눠 적고 결과를 바로 아래에서 보는 주피터 노트북이에요.',
      steps: ['주피터 노트북 도구를 고르고 크기만큼 드래그해 놓아요.', '처음 쓸 때는 [[환경 준비]]를 눌러 주피터 환경을 만들어요.', '셀에 코드를 적고 Shift+Enter로 실행해요. 표·그래프·이미지도 셀 아래에 나와요.', '[[셀 추가]]로 셀을 늘리고, 설명은 셀 유형을 Markdown으로 바꿔 적어요.'],
      tips: ['변수가 꼬였다면 [[커널 초기화]]를 누르고 [[모두 실행]]으로 처음부터 돌려요.', '[[ipynb 가져오기]]와 [[ipynb 내보내기]]로 다른 주피터와 파일을 주고받아요.'],
    },
    en: {
      intro: 'A Jupyter notebook: code and notes in cells, with results right below them.',
      steps: ['Choose the Jupyter notebook tool and drag to the size you want.', 'The first time, press [[환경 준비]] to set up Jupyter.', 'Write code in a cell and run it with Shift+Enter. Tables, charts and images appear below the cell.', 'Add cells with [[셀 추가]], and switch a cell to Markdown for notes.'],
      tips: ['If variables get tangled, press [[커널 초기화]] and then [[모두 실행]].', 'Exchange files with other Jupyter tools through [[ipynb 가져오기]] and [[ipynb 내보내기]].'],
    },
  },
  terminal: {
    needs: 'execute', related: ['ide', 'container'],
    ko: {
      intro: '캔버스 VM의 리눅스 셸이에요. 명령을 연습하거나 파일과 패키지를 다룰 때 써요.',
      steps: ['터미널 도구를 고르고 크기만큼 드래그해 놓아요.', '[[연결]]을 눌러요. 처음이면 VM에서 쓸 본인 계정 이름과 비밀번호를 정해요.', '명령을 입력해요. 예: ls /workspace', '다 썼으면 [[연결 종료]]를 눌러요.'],
      tips: ['셸은 각자 따로 쓰지만 /workspace 폴더는 모두가 함께 써요.', '멈추지 않는 명령은 Ctrl+C로 중단해요.', 'sudo는 캔버스 관리자만 쓸 수 있어요.'],
    },
    en: {
      intro: 'A Linux shell in the canvas VM, for practicing commands and managing files and packages.',
      steps: ['Choose the terminal tool and drag to the size you want.', 'Press [[연결]]. The first time, set a user name and password for your own account in the VM.', 'Type a command, such as ls /workspace', 'Press [[연결 종료]] when you are done.'],
      tips: ['Everyone has their own shell, but the /workspace folder is shared.', 'Stop a running command with Ctrl+C.', 'Only canvas admins can use sudo.'],
    },
  },
  desktop: {
    needs: 'execute', related: ['terminal', 'ide'],
    ko: {
      intro: '초경량 X11 원격 데스크톱(Openbox + xterm)을 캔버스와 전용 상단 탭에서 써요. 기본은 개인별 독립 세션이고, 공유 모드에서 다중 커서를 함께 볼 수 있어요.',
      steps: ['원격 데스크톱 도구를 고르거나 상단 [[데스크톱]] 탭을 열어요.', '[[개인]] 또는 [[공유]] 모드를 고르고 해상도를 정한 뒤 [[연결]]을 눌러요.', '필요하면 상단 도구 모음에서 xterm이나 옵션 [[브라우저 설치]]로 Chromium을 열어요.', '다 썼으면 [[연결 종료]]를 눌러 0-DOM WebGPU 상태로 돌려놓아요.'],
      tips: ['공유 모드에서는 참여자마다 커서와 이름이 실시간으로 표시되고, X11 OS 입력 포커스는 하나로 공유돼요.', '연결하지 않은 상태에서는 WebGPU로만 그려져 화면이 가벼워요.'],
    },
    en: {
      intro: 'Use a lightweight X11 remote desktop (Openbox + xterm) inside the canvas or in the dedicated top tab. Sessions default to private per user, with shared multi-cursor collaboration available.',
      steps: ['Choose the remote desktop tool or open the top [[데스크톱]] tab.', 'Pick [[개인]] or [[공유]] mode, choose a resolution, and press [[연결]].', 'Launch xterm from the toolbar, or use optional [[브라우저 설치]] for Chromium when needed.', 'Press [[연결 종료]] when done to return the canvas object to 0-DOM WebGPU.'],
      tips: ['In shared mode, each collaborator cursor and name is shown live while X11 OS input focus remains shared.', 'At rest, the object renders on WebGPU with zero visible DOM.'],
    },
  },
  code: {
    needs: 'execute', related: ['executor', 'execution-output', 'notebook'],
    ko: {
      intro: '캔버스 위에서 고치고 실행하는 코드 조각이에요. 실행 객체, 결과 객체와 이어 흐름을 만들 수 있어요.',
      steps: ['코드 객체 도구를 고르고 놓을 자리를 클릭해요.', '코드를 적고 Ctrl/⌘+S로 저장해요.', '객체를 선택하고 설정 패널에서 [[프로그래밍 언어]]와 [[파일 이름]]을 정해요.', '객체를 선택한 채 Shift+Enter를 눌러 실행해요. 결과를 계속 보려면 실행 결과 객체를 이어 두세요.'],
      tips: ['Python·JavaScript·C·C++·Rust·Java·Shell·Lean을 실행할 수 있어요. 다른 언어는 구문 강조만 돼요.', '같은 언어의 코드 객체는 변수와 함수를 함께 써요. C·C++·Rust·Java는 main이 필요해요.', '보거나 적기만 할 때는 실행 권한이 없어도 돼요.'],
    },
    en: {
      intro: 'A piece of code you edit and run on the canvas. Join it to an execution node and a result node to build a flow.',
      steps: ['Choose the code tool and click where it should go.', 'Write the code and save with Ctrl/⌘+S.', 'Select the object and set the [[프로그래밍 언어]] and [[파일 이름]] in the settings panel.', 'With the object selected, press Shift+Enter to run it. Connect a result node to keep the output in view.'],
      tips: ['Python, JavaScript, C, C++, Rust, Java, Shell and Lean can run. Other languages only get highlighting.', 'Code nodes in the same language share variables and functions. C, C++, Rust and Java need a main.', 'You can read and write code without permission to run it.'],
    },
  },
  executor: {
    needs: 'execute', related: ['code', 'execution-output', 'connect'],
    ko: {
      intro: '연결된 코드 객체들을 화살표 순서대로 실행하는 버튼이에요.',
      steps: ['실행 객체를 코드 객체 왼쪽에 놓아요.', '연결 도구로 실행 객체 → 코드 객체 → 실행 결과 객체 순서로 이어요.', '[[코드 실행]]을 눌러요. 코드가 차례로 돌고 결과가 결과 객체에 나타나요.'],
      tips: ['결과 객체에서 다음 코드 객체로 이으면, 앞의 출력이 다음 코드의 입력이 돼요.', '연결이 한 바퀴 돌아 자기 자신으로 오면 실행할 수 없어요.', '변수를 비우고 다시 시작하려면 [[실행 환경 초기화]]를 눌러요. 파일은 남아요.'],
    },
    en: {
      intro: 'A button that runs the connected code nodes in the order of the arrows.',
      steps: ['Place the execution node to the left of a code node.', 'Use the connect tool to join execution node → code node → result node.', 'Press [[코드 실행]]. The code runs in turn and results show in the result node.'],
      tips: ['Connect a result node to another code node and the first output becomes its input.', 'Connections that loop back on themselves cannot run.', 'Press [[실행 환경 초기화]] to clear variables and start over. Files are kept.'],
    },
  },
  'env-frame': {
    needs: 'execute', related: ['code', 'executor', 'frame'],
    ko: {
      intro: '안에 놓은 코드 객체들이 함께 읽는 환경 변수를 정하는 프레임이에요. 주소나 설정값을 코드마다 적지 않아도 돼요.',
      steps: ['환경 변수 프레임 도구를 고르고 코드 객체를 감싸도록 드래그해요.', '프레임을 선택하고 설정 패널에서 [[변수 편집]]을 눌러요.', '한 줄에 하나씩 API_URL=https://example.com처럼 적어요. .env 파일 내용을 붙여넣어도 돼요.', '프레임 안의 코드에서 표준 모듈로 읽어요. Python은 os.environ["API_URL"], JavaScript는 process.env.API_URL이에요.', '코드를 실행하면 적어 둔 값이 쓰여요.'],
      tips: ['중심이 프레임 안에 있는 코드 객체만 변수를 읽어요.', '프레임을 겹치면 안쪽 프레임의 값이 우선이에요.', '이 프레임을 볼 수 있는 사람은 값도 볼 수 있어요. 비밀 값을 적기 전에 프레임 권한을 확인하세요.'],
    },
    en: {
      intro: 'A frame that sets environment variables for the code nodes inside it, so addresses and settings need not be repeated in every piece of code.',
      steps: ['Choose the environment variable frame tool and drag around the code nodes.', 'Select the frame and press [[변수 편집]] in the settings panel.', 'Write one per line, such as API_URL=https://example.com. Pasting a .env file works too.', 'Read them in the code with a standard module: os.environ["API_URL"] in Python, process.env.API_URL in JavaScript.', 'Run the code and it uses the values you wrote.'],
      tips: ['Only code nodes whose center is inside the frame read the variables.', 'When frames overlap, the inner one wins.', 'Anyone who can see the frame can see the values. Check its permission before writing secrets.'],
    },
  },
  'execution-output': {
    needs: 'execute', related: ['code', 'executor'],
    ko: {
      intro: '코드가 출력한 내용과 오류를 보여주는 화면이에요.',
      steps: ['실행 결과 객체를 코드 객체 오른쪽에 놓아요.', '연결 도구로 코드 객체를 먼저, 결과 객체를 나중에 클릭해요.', '코드를 실행하면 출력과 종료 코드가 나타나요.'],
      tips: ['결과 객체끼리 이으면 같은 출력을 여러 곳에서 볼 수 있어요.', '결과 → 코드로 이으면 출력이 다음 코드의 표준 입력으로 전달돼요.'],
    },
    en: {
      intro: 'A screen for what code prints, including errors.',
      steps: ['Place the result node to the right of a code node.', 'With the connect tool, click the code node first and the result node second.', 'Run the code and its output and exit code appear.'],
      tips: ['Connect result nodes together to show the same result in several places.', 'Connect result → code to pass the text to the next code’s standard input.'],
    },
  },
  container: {
    needs: 'execute', related: ['container-image', 'network-switch', 'paas-app'],
    ko: {
      intro: '캔버스 VM 안에서 컨테이너 하나를 실행해요. 어떤 환경으로 시작할지는 연결한 이미지가 정해요.',
      steps: ['컨테이너 객체와 컨테이너 이미지 객체를 나란히 놓아요.', '연결 도구로 두 객체를 이어요.', '[[설정]]에서 이름, 시작 명령, 환경 변수를 정해요. 비워 두면 이미지의 기본값을 써요.', '[[시작]]을 누르면 이미지를 내려받아 실행해요.', '[[로그]]로 출력을 보고 [[명령 실행]]으로 안에서 명령을 돌려요.'],
      tips: ['명령이 끝나면 컨테이너도 끝나요. 계속 켜 두려면 서버처럼 멈추지 않는 명령이 필요해요.', '기본 디스크는 작은 이미지만 담을 수 있어요. 큰 이미지를 쓰려면 실행 환경 설정에서 디스크를 늘리세요.', '이미지 대신 코드 객체나 코드 빌드 프레임을 이어도 돼요.'],
    },
    en: {
      intro: 'Runs one container inside the canvas VM. The connected image decides the environment it starts from.',
      steps: ['Place a container and a container image side by side.', 'Join them with the connect tool.', 'Set the name, start command and environment variables under [[설정]]. Leave them empty to use the image’s defaults.', 'Press [[시작]] to download the image and run it.', 'Read its output with [[로그]] and run commands inside it with [[명령 실행]].'],
      tips: ['A container ends when its command ends. To keep it up, run something that does not stop, like a server.', 'The default disk fits only small images. Enlarge it in the runtime settings for bigger ones.', 'A code node or a code build frame can take the place of the image.'],
    },
  },
  'paas-app': {
    needs: 'execute', related: ['container-image', 'container', 'kube-deployment'],
    ko: {
      intro: '이미지 하나를 웹 앱으로 배포하고 인스턴스 수를 조절해요. 요청은 여러 인스턴스에 나뉘어 전달돼요.',
      steps: ['컨테이너 이미지 객체를 놓고 레지스트리 이미지를 정해요.', 'Docker PaaS 앱 객체를 놓고 연결 도구로 이미지와 이어요.', '[[설정]]에서 [[앱 포트]], 메모리, [[인스턴스]] 수를 정해요.', '[[배포]]를 누르고 내용을 확인해요.', '[[GET / 응답 보기]]로 앱이 답하는지 확인해요.'],
      tips: ['환경 변수는 캔버스 참여자 모두에게 보여요. 비밀번호는 적지 마세요.', '주소는 VM 안에서만 열려요. 인터넷에 공개되지 않아요.'],
    },
    en: {
      intro: 'Deploys one image as a web app and lets you set how many instances run. Requests are spread across them.',
      steps: ['Place a container image object and choose a registry image.', 'Place a Docker PaaS app and join it to the image with the connect tool.', 'Under [[설정]], set the [[앱 포트]], memory and number of [[인스턴스]].', 'Press [[배포]] and confirm the details.', 'Check that the app answers with [[GET / 응답 보기]].'],
      tips: ['Everyone on the canvas can see the environment variables, so do not put passwords there.', 'The address works only inside the VM; it is not open to the internet.'],
    },
  },
  'container-image': {
    needs: 'execute', related: ['container', 'paas-app', 'kube-deployment'],
    ko: {
      intro: '컨테이너가 시작할 환경을 담은 이미지예요. 레지스트리에서 내려받거나 Dockerfile로 직접 만들어요.',
      steps: ['컨테이너 이미지 도구를 고르고 놓을 자리를 클릭해요.', '[[설정]]을 열고 [[이미지 방식]]을 골라요.', '레지스트리라면 python:3.12-slim 같은 이미지 이름을, Dockerfile이라면 내용을 적고 [[저장]]을 눌러요.', '연결 도구로 컨테이너·PaaS 앱·Deployment·Pod에 이어요.'],
      tips: ['[[내려받기]]나 [[빌드]]를 미리 눌러 두면 컨테이너가 더 빨리 시작해요.', '이미지 하나를 여러 컨테이너에 이을 수 있어요.', '여기서 쓰는 Dockerfile은 내 파일을 COPY할 수 없어요. 코드를 넣으려면 프레임의 코드 빌드를 쓰세요.'],
    },
    en: {
      intro: 'The environment a container starts from. Download one from a registry or build it from a Dockerfile.',
      steps: ['Choose the container image tool and click where it should go.', 'Open [[설정]] and choose the [[이미지 방식]].', 'For a registry, type an image name such as python:3.12-slim; for a Dockerfile, write its contents. Then press [[저장]].', 'Use the connect tool to join it to a container, PaaS app, Deployment or Pod.'],
      tips: ['Press [[내려받기]] or [[빌드]] ahead of time and containers start sooner.', 'One image can serve several containers.', 'A Dockerfile here cannot COPY your own files. To include code, use a frame’s code build.'],
    },
  },
  'network-switch': {
    needs: 'execute', related: ['container', 'network-router', 'network-acl'],
    ko: {
      intro: '컨테이너들을 같은 네트워크로 묶는 스위치예요. 이어진 컨테이너는 이름으로 서로를 찾아요.',
      steps: ['스위치 객체를 놓고 [[설정]]에서 이름과 서브넷을 정해요. 서브넷을 비우면 자동으로 정해져요.', '연결 도구로 컨테이너를 스위치에 하나씩 이어요.', '컨테이너를 시작해요. 이미 켜져 있었다면 다시 시작해야 네트워크에 들어와요.', '한 컨테이너의 [[명령 실행]]에서 다른 컨테이너 이름으로 접속해 확인해요.'],
      tips: ['[[세부 정보]]에서 MAC 주소 표를 볼 수 있어요.', '서로 다른 스위치의 컨테이너를 이으려면 라우터가 필요해요.'],
    },
    en: {
      intro: 'Puts containers on the same network. Containers joined to it find each other by name.',
      steps: ['Place a switch and set its name and subnet under [[설정]]. Leave the subnet empty to have one assigned.', 'Join each container to the switch with the connect tool.', 'Start the containers. Ones already running must restart to join the network.', 'Use [[명령 실행]] in one container to reach another by name.'],
      tips: ['[[세부 정보]] shows the MAC address table.', 'Containers on different switches need a router between them.'],
    },
  },
  'network-router': {
    needs: 'execute', related: ['network-switch', 'network-acl'],
    ko: {
      intro: '서로 다른 네트워크를 이어 주는 라우터예요. NAT를 켜면 안쪽 컨테이너가 인터넷으로 나갈 수 있어요.',
      steps: ['라우터 객체를 놓아요.', '연결 도구로 스위치 두 개 이상을 라우터에 이어요.', '인터넷이 필요하면 [[설정]]에서 [[NAT로 인터넷 연결]]을 켜고 [[저장]]을 눌러요.', '한쪽 컨테이너에서 다른 쪽 컨테이너로 접속해 확인해요.'],
      tips: ['[[세부 정보]]의 라우팅 표에서 트래픽이 지나는 길을 볼 수 있어요.'],
    },
    en: {
      intro: 'Joins separate networks. With NAT on, the containers behind it can reach the internet.',
      steps: ['Place a router.', 'Join two or more switches to it with the connect tool.', 'If they need the internet, turn on [[NAT로 인터넷 연결]] under [[설정]] and press [[저장]].', 'Reach a container on one side from the other to check.'],
      tips: ['The routing table under [[세부 정보]] shows the paths traffic takes.'],
    },
  },
  'network-lb': {
    needs: 'execute', related: ['network-switch', 'container', 'kube-service'],
    ko: {
      intro: '주소 하나로 요청을 받아 여러 컨테이너에 나눠 주는 로드 밸런서예요.',
      steps: ['로드 밸런서를 스위치에 이어 주소를 받게 해요.', '요청을 처리할 컨테이너들을 로드 밸런서에 이어요.', '[[설정]]에서 포트를 정해요. 예: tcp 80 8000은 80번으로 받아 컨테이너의 8000번으로 보내요.', '[[분산 방식]]을 고르고 [[저장]]을 눌러요.', '[[세부 정보]]에서 컨테이너별로 요청이 나뉘는지 확인해요.'],
      tips: ['상태 검사를 켜 두면 응답이 없는 컨테이너로는 보내지 않아요.', '같은 사용자가 늘 같은 컨테이너로 가야 하면 출발지 해시를 고르세요.'],
    },
    en: {
      intro: 'Takes requests at one address and spreads them over several containers.',
      steps: ['Join the load balancer to a switch so that it gets an address.', 'Join the containers that should handle requests to the load balancer.', 'Set the ports under [[설정]]. For example, tcp 80 8000 takes port 80 and sends to port 8000 of the container.', 'Choose a [[분산 방식]] and press [[저장]].', 'See how requests are divided under [[세부 정보]].'],
      tips: ['With health checks on, containers that do not answer are skipped.', 'Choose source hash when the same client must always reach the same container.'],
    },
  },
  'network-acl': {
    needs: 'execute', related: ['network-switch', 'network-router'],
    ko: {
      intro: '지나가는 트래픽을 규칙에 따라 허용하거나 막는 필터예요.',
      steps: ['ACL 객체를 스위치와 컨테이너 사이에 놓아요.', '연결 도구로 스위치와 ACL, ACL과 컨테이너를 각각 이어요.', '[[설정]]에서 규칙을 한 줄에 하나씩 적어요. 예: deny in tcp any 22는 들어오는 SSH를 막아요.', '규칙에 맞지 않는 트래픽을 허용할지 차단할지 정하고 [[저장]]을 눌러요.'],
      tips: ['규칙은 위에서부터 처음 맞는 것 하나만 적용돼요. 좁은 규칙을 위에 두세요.', '[[세부 정보]]에서 규칙마다 걸린 패킷 수를 볼 수 있어요.', '스위치와 컨테이너를 직접 이은 선이 남아 있으면 필터를 거치지 않으니 지우세요.'],
    },
    en: {
      intro: 'A filter that allows or blocks passing traffic by rule.',
      steps: ['Place the ACL between a switch and a container.', 'Use the connect tool to join switch to ACL, and ACL to container.', 'Write one rule per line under [[설정]]. For example, deny in tcp any 22 blocks incoming SSH.', 'Decide whether other traffic is allowed or blocked and press [[저장]].'],
      tips: ['Only the first matching rule applies, from the top, so put narrow rules first.', '[[세부 정보]] shows how many packets each rule has caught.', 'Remove any line joining the switch and container directly, since it bypasses the filter.'],
    },
  },
  'kube-deployment': {
    needs: 'cluster', related: ['container-image', 'kube-service', 'kube-pod'],
    ko: {
      intro: '같은 Pod를 여러 개 띄우고 그 수를 유지하는 Kubernetes 객체예요. Pod가 사라지면 클러스터가 다시 만들어요.',
      steps: ['컨테이너 이미지 객체와 Deployment 객체를 놓고 연결 도구로 이어요.', '[[설정]]에서 이름과 앱 포트를 정해요.', '[[배포]]를 누르면 Pod가 하나씩 준비돼요.', '+ · − 버튼으로 복제본 수를 바꿔요.', 'Pod 하나를 눌러 지워 보세요. 새 Pod가 자리를 채워요.'],
      tips: ['이미지나 설정을 바꾼 뒤 [[적용]]을 누르면 새 버전으로 차례차례 바뀌어요.', '이미지는 root가 아닌 사용자로 실행돼요. 권한 오류가 나면 nginxinc/nginx-unprivileged 같은 이미지를 쓰세요.'],
    },
    en: {
      intro: 'A Kubernetes object that runs several copies of a Pod and keeps that number. If one disappears, the cluster makes another.',
      steps: ['Place a container image and a Deployment and join them with the connect tool.', 'Set the name and app port under [[설정]].', 'Press [[배포]] and the Pods become ready one by one.', 'Change the number of replicas with the + and − buttons.', 'Press a Pod and delete it: a new one takes its place.'],
      tips: ['After changing the image or settings, press [[적용]] to roll over to the new version step by step.', 'Images run as a non-root user. On permission errors, use an image such as nginxinc/nginx-unprivileged.'],
    },
  },
  'kube-service': {
    needs: 'cluster', related: ['kube-deployment', 'kube-pod', 'network-lb'],
    ko: {
      intro: 'Pod들 앞에 놓는 고정 주소예요. Pod가 바뀌어도 같은 이름으로 접속할 수 있어요.',
      steps: ['Service 객체를 놓고 연결 도구로 Deployment나 Pod에 이어요.', '[[설정]]에서 서비스 이름, 받는 포트, Pod의 앱 포트를 정해요.', '[[서비스 만들기]]를 눌러요.', '[[요청 경로]]를 적고 [[GET 요청]]을 눌러 응답을 확인해요.'],
      tips: ['같은 캔버스의 다른 Pod는 서비스 이름으로 접속해요.', '준비되지 않은 Pod로는 요청을 보내지 않아요.'],
    },
    en: {
      intro: 'A fixed address in front of Pods. Pods may come and go, but the name stays the same.',
      steps: ['Place a Service and join it to a Deployment or Pod with the connect tool.', 'Set the service name, its port and the Pods’ app port under [[설정]].', 'Press [[서비스 만들기]].', 'Type a [[요청 경로]] and press [[GET 요청]] to see the response.'],
      tips: ['Other Pods on the same canvas reach it by its service name.', 'Pods that are not ready receive no requests.'],
    },
  },
  'kube-pod': {
    needs: 'cluster', related: ['kube-deployment', 'kube-service'],
    ko: {
      intro: 'Kubernetes에서 실행되는 가장 작은 단위예요. 한 번 돌리고 끝나는 작업이나 실험에 맞아요.',
      steps: ['컨테이너 이미지 객체와 Pod 객체를 놓고 연결 도구로 이어요.', '[[설정]]에서 시작 명령과 환경 변수를 정해요.', '[[실행]]을 눌러요.', 'Pod를 눌러 상태와 [[로그]]를 확인해요.'],
      tips: ['Pod는 지워지면 다시 만들어지지 않아요. 계속 켜 둘 앱은 Deployment로 띄우세요.'],
    },
    en: {
      intro: 'The smallest unit Kubernetes runs. Right for one-off jobs and experiments.',
      steps: ['Place a container image and a Pod and join them with the connect tool.', 'Set the start command and environment variables under [[설정]].', 'Press [[실행]].', 'Press the Pod to see its state and [[로그]].'],
      tips: ['A deleted Pod is not made again. For something that should stay up, use a Deployment.'],
    },
  },
  assembler: {
    related: ['conveyor', 'placer', 'code'],
    ko: {
      intro: '만들고 싶은 코드를 주문하면 에이전트가 코드 객체로 만들어 오는 곳이에요. 결과는 사용자가 승인해야 다음으로 넘어가요.',
      steps: ['조립 객체를 놓고 컨베이어 벨트, 배치 객체를 차례로 이어요.', '만들 코드를 설명하고 언어를 고른 뒤 [[주문]]을 눌러요.', 'MCP로 연결한 에이전트가 주문을 받아 코드 객체를 만들어요.', '[[보기]]로 결과를 확인하고 [[승인 후 배치]]를 눌러요.', '고칠 점이 있으면 [[수정 요청]]에 적어 보내요. 에이전트가 같은 객체를 다시 고쳐요.'],
      tips: ['에이전트가 MCP로 연결되어 있어야 주문이 처리돼요. 상단의 MCP 버튼에서 연결 방법을 확인하세요.', '입력과 출력의 예를 함께 적으면 원하는 결과에 더 가까워져요.'],
    },
    en: {
      intro: 'Order the code you want and an agent delivers it as a code node. Nothing moves on until you approve it.',
      steps: ['Place an assembler and connect it to a conveyor, then to a placer.', 'Describe the code, choose a language and press [[주문]].', 'An agent connected through MCP takes the order and makes a code node.', 'Look at the result with [[보기]] and press [[승인 후 배치]].', 'If something needs fixing, send it under [[수정 요청]]. The agent revises the same object.'],
      tips: ['Orders are handled only while an agent is connected through MCP. The MCP button at the top shows how.', 'Give an example of the input and output to get closer to what you want.'],
    },
  },
  'agent-flow': {
    related: ['assembler', 'agent-rules', 'ide'],
    ko: {
      intro: '여러 에이전트 작업과 사람 승인 단계를 그래프로 연결해 순서대로 실행하는 오케스트레이션 도구예요.',
      steps: [
        '에이전트 오케스트레이션 도구를 골라 캔버스에 놓아요.',
        '[[＋ 작업]]과 [[＋ 승인]]으로 단계를 추가하고 [[연결 →]]로 선행·후행 순서를 이어 주세요.',
        '[[실행 목표]]와 각 단계의 [[작업 지시]], [[담당자]]를 입력해요. 담당자를 비우면 쓰기 권한이 있는 MCP 에이전트가 맡을 수 있어요.',
        '[[▶ 실행]]을 누르면 MCP 클라이언트가 canvas_flow로 작업을 가져가고, 승인 단계는 직접 [[승인]]해야 다음으로 넘어가요.',
      ],
      tips: [
        '[[IDE에서 열기]]를 누르면 IDE 페이지에서도 같은 워크플로 그래프를 편집하고 관리할 수 있어요.',
        '비밀번호나 API 키 같은 비밀 정보는 목표나 지시 사항에 입력하지 마세요.',
      ],
    },
    en: {
      intro: 'Orchestrates multi-agent tasks and human approval steps as a directed graph.',
      steps: [
        'Choose the agent orchestration tool and place it on the canvas.',
        'Add steps with [[＋ 작업]] and [[＋ 승인]], then connect dependencies with [[연결 →]].',
        'Fill in [[실행 목표]], each step’s [[작업 지시]], and optional [[담당자]]. Leaving the assignee blank lets any MCP agent with write access claim it.',
        'Press [[▶ 실행]] so MCP clients pull tasks via canvas_flow; approval steps wait until you press [[승인]].',
      ],
      tips: [
        'Press [[IDE에서 열기]] to edit and manage the same workflow graph inside the IDE page.',
        'Never enter passwords, API keys, or other secrets into goals or task instructions.',
      ],
    },
  },
  'storage-bin': {
    related: ['conveyor', 'placer', 'assembler'],
    ko: {
      intro: '캔버스 객체를 끌어 넣어 보관하거나 연결된 컨베이어 벨트로 차례대로 보내는 보관함이에요.',
      steps: [
        '보관함 도구를 골라 캔버스에 놓아요.',
        '보관할 코드나 메모 객체를 보관함 위로 끌어 넣어요.',
        '연결 도구로 보관함에서 컨베이어 벨트나 배치 객체로 이으면 보관된 객체를 다음 단계로 보낼 수 있어요.',
      ],
      tips: [
        '컨테이너에 연결해 두면 도착한 객체가 컨테이너와 함께 이동해요.',
      ],
    },
    en: {
      intro: 'A storage bin where you drag canvas objects to store them or send them onto a connected conveyor belt.',
      steps: [
        'Choose the storage bin tool and place it on the canvas.',
        'Drag code, notes, or other objects into the bin to store them.',
        'Use the connect tool to link the bin to a conveyor belt or placer to forward stored objects downstream.',
      ],
      tips: [
        'Connect the bin to a container so arriving objects move along with it.',
      ],
    },
  },
  conveyor: {
    related: ['assembler', 'placer'],
    ko: {
      intro: '승인한 결과물을 다음 자리로 실어 나르는 벨트예요.',
      steps: ['컨베이어 벨트를 조립 객체와 배치 객체 사이에 놓아요.', '연결 도구로 조립 객체 → 벨트 → 배치 객체 순서로 이어요.', '벨트를 선택하고 [[속도]]를 정해요.', '조립 객체에서 결과를 승인하면 벨트를 따라 이동해요.'],
      tips: ['벨트를 여러 개 이으면 길을 꺾어 멀리 보낼 수 있어요.', '벨트는 긴 쪽을 따라 움직여요. 세로로 길게 만들거나 회전해도 돼요.'],
    },
    en: {
      intro: 'A belt that carries approved results to their next place.',
      steps: ['Place the conveyor between an assembler and a placer.', 'Use the connect tool to join assembler → belt → placer.', 'Select the belt and set its [[속도]].', 'Approve a result in the assembler and it rides along the belt.'],
      tips: ['Chain several belts to turn corners and travel further.', 'A belt runs along its longer side, so you can make it tall or rotate it.'],
    },
  },
  placer: {
    related: ['assembler', 'conveyor', 'frame'],
    ko: {
      intro: '도착한 객체를 빈칸에 차례로 놓아 정돈해 주는 구역이에요.',
      steps: ['배치 객체를 놓고 결과물을 담을 만큼 크게 늘려요.', '연결 도구로 컨베이어 벨트나 조립 객체에서 배치 객체로 이어요.', '[[배치 방식]]을 격자·가로·세로 중에서 고르고 열 수와 간격을 정해요.', '승인한 결과물이 다음 빈칸에 차례로 놓여요.'],
      tips: ['안의 객체가 흐트러졌으면 [[재정렬]]을 눌러 다시 맞춰요.', '[[칸 너비에 맞춤]]을 켜면 크기가 다른 객체도 가지런해져요.'],
    },
    en: {
      intro: 'An area that puts arriving objects into the next free slot and keeps them tidy.',
      steps: ['Place it and make it large enough for what it will hold.', 'Use the connect tool from a conveyor or assembler to the placer.', 'Choose grid, row or column under [[배치 방식]], then set the columns and gap.', 'Approved results land in the next free slot.'],
      tips: ['If things inside get messy, press [[재정렬]].', 'Turn on [[칸 너비에 맞춤]] to line up objects of different sizes.'],
    },
  },
};
