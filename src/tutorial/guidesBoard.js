// Tutorials for the tools of the board itself: navigating, drawing, writing, planning and media.
// [[…]] is a label of the canvas UI by its Korean key; it is shown in the reader's language.
export default {
  select: {
    related: ['hand', 'connect', 'shape'],
    ko: {
      intro: '객체를 고르고, 옮기고, 크기를 바꾸는 기본 도구예요. 다른 도구로 객체를 만든 뒤에는 대부분 이 도구로 돌아와요.',
      steps: ['객체를 클릭해 선택해요. 선택하면 오른쪽 설정 패널이 그 객체의 설정으로 바뀌어요.', '객체를 드래그해 옮기고, 모서리 핸들로 크기를, 위쪽 핸들로 각도를 바꿔요.', '빈 곳을 드래그하면 여러 객체를 한 번에 고를 수 있어요. Shift를 누른 채 클릭하면 하나씩 더해요.', 'Ctrl/⌘+G로 묶고 Ctrl/⌘+Shift+G로 풀어요. 묶은 객체는 함께 움직여요.'],
      tips: ['표, 문제, 값, 컨테이너처럼 조작하는 객체는 하나만 선택하면 바로 쓸 수 있어요. 글, 코드, 포스트잇은 두 번 클릭해 편집해요.', '방향키로 조금씩 옮길 수 있어요.', 'Ctrl/⌘+Z로 실수를 되돌려요.', '움직이면 안 되는 객체는 설정 패널의 [[객체 잠금]]으로 고정해요.'],
    },
    en: {
      intro: 'The basic tool for picking, moving and resizing objects. After making something with another tool, you will usually come back to this one.',
      steps: ['Click an object to select it. The settings panel on the right switches to that object.', 'Drag the object to move it, use the corner handles to resize it and the handle above it to rotate it.', 'Drag over empty space to select several objects at once. Shift-click adds them one by one.', 'Group with Ctrl/⌘+G and ungroup with Ctrl/⌘+Shift+G. Grouped objects move together.'],
      tips: ['Objects you operate, such as tables, questions, values and containers, are ready to use once selected alone. Text, code and sticky notes open for editing on a double-click.', 'Arrow keys nudge the selection.', 'Ctrl/⌘+Z undoes a mistake.', 'Fix an object in place with [[객체 잠금]] in the settings panel.'],
    },
  },
  hand: {
    related: ['select', 'anchor'],
    ko: {
      intro: '객체를 건드리지 않고 캔버스 화면만 움직이는 도구예요. 넓은 캔버스를 둘러볼 때 써요.',
      steps: ['손 도구를 고르고 화면을 잡아 드래그해요.', '마우스 휠로 확대하거나 축소해요. 오른쪽 아래의 + · − 버튼도 같은 일을 해요.', '전체를 한눈에 보려면 오른쪽 아래의 [[맞춤]]을 눌러요.'],
      tips: ['다른 도구를 쓰는 중에도 스페이스바를 누른 채 드래그하면 화면이 움직여요.'],
    },
    en: {
      intro: 'Moves the view without touching any object. Use it to look around a large canvas.',
      steps: ['Choose the hand tool, grab the canvas and drag.', 'Zoom with the mouse wheel, or with the + and − buttons at the bottom right.', 'Press [[맞춤]] at the bottom right to see everything at once.'],
      tips: ['With any other tool, hold Space and drag to move the view.'],
    },
  },
  'user-group': {
    related: ['note', 'project'],
    ko: {
      intro: '참여자의 프로필을 한 묶음으로 보여주는 객체예요. 조직도나 담당자 표시에 잘 맞아요.',
      steps: ['사용자 그룹 도구를 고르고 놓을 자리를 클릭해요.', '객체를 선택하고 설정 패널에서 [[그룹 이름]]을 적어요.', '[[캔버스 참가자 직접 추가]]에서 사람을 고르거나 닉네임#태그로 추가해요.', '사람마다 테두리와 이름 색을 바꿔 역할을 구분해요.'],
      tips: ['한 그룹에 최대 50명까지 넣을 수 있어요.', '보여주기용 객체라서 캔버스 접속 권한은 바뀌지 않아요.'],
    },
    en: {
      intro: 'Shows participants’ profiles as one set. Good for team charts and marking who owns what.',
      steps: ['Choose the user group tool and click where it should go.', 'Select the object and type a [[그룹 이름]] in the settings panel.', 'Pick people under [[캔버스 참가자 직접 추가]], or add them as nickname#tag.', 'Change each person’s border and name color to tell roles apart.'],
      tips: ['A group holds up to 50 people.', 'It is for display only and does not change who can access the canvas.'],
    },
  },
  anchor: {
    related: ['hand', 'frame'],
    ko: {
      intro: '자주 보는 위치를 저장해 두고 바로 돌아가는 책갈피예요. 나에게만 보여요.',
      steps: ['앵커 도구를 고르고 저장할 위치를 클릭해요.', '[[앵커 이름]]을 적고 저장해요. 좌표 대신 선택한 객체를 이동 대상으로 정할 수도 있어요.', '도구 막대의 [[앵커 관리]]를 열고 이름을 누르면 그 자리로 이동해요.'],
      tips: ['앵커는 최대 10개까지 저장할 수 있어요.', '객체를 대상으로 한 앵커는 객체를 옮겨도 따라가요.'],
    },
    en: {
      intro: 'A bookmark for a place you return to often. Only you can see it.',
      steps: ['Choose the anchor tool and click the place to save.', 'Type an [[앵커 이름]] and save. You can target the selected object instead of a coordinate.', 'Open [[앵커 관리]] in the tool dock and press a name to jump there.'],
      tips: ['You can keep up to 10 anchors.', 'An anchor on an object follows it when the object moves.'],
    },
  },
  laser: {
    related: ['frame', 'pen'],
    ko: {
      intro: '설명하는 곳을 가리키는 포인터예요. 흔적이 잠깐 보였다 사라지고 캔버스에는 남지 않아요.',
      steps: ['포인터 도구를 고르고 가리킬 곳을 따라 드래그해요.', '설정 패널의 [[레이저 색상]]에서 잘 보이는 색을 골라요.'],
      tips: ['흔적은 1.6초 동안 서서히 사라지고, 다른 참여자에게도 실시간으로 보여요.'],
    },
    en: {
      intro: 'A pointer for showing what you are talking about. Its trail fades and nothing stays on the canvas.',
      steps: ['Choose the pointer tool and drag along what you want to point at.', 'Pick a color that stands out under [[레이저 색상]] in the settings panel.'],
      tips: ['The trail fades over 1.6 seconds and other participants see it live.'],
    },
  },
  pen: {
    related: ['eraser', 'laser', 'shape'],
    ko: {
      intro: '손글씨와 그림을 자유롭게 그려요. 그린 선 하나하나가 옮기고 색을 바꿀 수 있는 객체가 돼요.',
      steps: ['펜 도구를 고르고 캔버스에서 드래그해 그려요.', '설정 패널의 [[드로잉 스타일]]에서 펜·붓·형광펜·스프레이 중 하나를 골라요.', '[[선 색상]], [[선 굵기]], [[투명도]]를 바꾸면 다음에 그리는 선부터 적용돼요.', '선택 도구로 그린 선을 골라 옮기거나 색을 바꿔요.'],
      tips: ['펜과 붓은 필압과 속도에 따라 굵기가 달라져요. 태블릿 펜에서 특히 자연스러워요.'],
    },
    en: {
      intro: 'Write and draw freehand. Every stroke becomes an object you can move and recolor.',
      steps: ['Choose the pen tool and drag on the canvas to draw.', 'Pick pen, brush, highlighter or spray under [[드로잉 스타일]] in the settings panel.', 'Changes to [[선 색상]], [[선 굵기]] and [[투명도]] apply from the next stroke.', 'Select a stroke with the select tool to move or recolor it.'],
      tips: ['Pen and brush vary their width with pressure and speed, which feels most natural with a tablet pen.'],
    },
  },
  eraser: {
    related: ['pen'],
    ko: {
      intro: '펜으로 그린 드로잉만 지우는 도구예요. 글이나 도형 같은 다른 객체는 지워지지 않아요.',
      steps: ['지우개 도구를 고르고 지울 선 위를 드래그해요.', '[[지우기 방식]]에서 [[부분 지우기]]와 [[선 전체 지우기]] 중 하나를 골라요.', '[[지우개 굵기]]로 지우는 범위를 조절해요.'],
      tips: ['다른 객체는 선택한 뒤 Delete 키로 지워요.'],
    },
    en: {
      intro: 'Erases pen drawings only. Text, shapes and other objects are left alone.',
      steps: ['Choose the eraser and drag over the strokes to remove.', 'Under [[지우기 방식]], pick [[부분 지우기]] or [[선 전체 지우기]].', 'Adjust how much it covers with [[지우개 굵기]].'],
      tips: ['To remove other objects, select them and press Delete.'],
    },
  },
  shape: {
    related: ['connect', 'logic-lab', 'frame'],
    ko: {
      intro: '사각형·원·화살표부터 구름·원통·논리 게이트까지, 다이어그램의 재료가 되는 객체예요.',
      steps: ['도형 도구를 고르고 설정 패널의 [[도형 종류]]에서 모양을 골라요. 이름이나 용도로 검색할 수도 있어요.', '캔버스를 클릭하거나, 원하는 크기만큼 드래그해 놓아요.', '도형을 선택하고 [[도형 내부 채우기]]를 켠 뒤 색과 투명도를 정해요.', '[[객체 모서리]]에서 각지게 또는 둥글게 바꿔요.'],
      tips: ['Shift를 누른 채 드래그하면 가로세로가 같은 도형이 돼요.', '화살표 도형은 가운데 조절점을 드래그해 휠 수 있어요.', '도형끼리 이으려면 연결 도구를 쓰세요. 도형을 옮겨도 선이 따라와요.'],
    },
    en: {
      intro: 'Rectangles, circles and arrows, through to clouds, cylinders and logic gates: the raw material of diagrams.',
      steps: ['Choose the shape tool and pick a form under [[도형 종류]] in the settings panel. You can search by name or purpose.', 'Click the canvas, or drag to the size you want.', 'Select the shape, turn on [[도형 내부 채우기]] and set its color and transparency.', 'Switch between sharp and rounded under [[객체 모서리]].'],
      tips: ['Hold Shift while dragging for equal width and height.', 'Bend an arrow shape by dragging its middle handle.', 'Use the connect tool to join shapes: the line follows when they move.'],
    },
  },
  connect: {
    related: ['shape', 'executor', 'network-switch'],
    ko: {
      intro: '두 객체를 선으로 이어요. 그림에서는 관계를 보여주고, 코드·컨테이너·네트워크 객체 사이에서는 실제로 무엇이 어디로 이어지는지를 정해요.',
      steps: ['연결 도구를 고르고 시작 객체를 클릭해요.', '원하는 길로 지나가게 하려면 빈 곳을 차례로 클릭해 경유점을 찍어요. 필요 없으면 건너뛰어요.', '도착 객체를 클릭하면 연결이 완성돼요.', '연결선을 선택하고 조절점을 드래그해 모양을 다듬어요.'],
      tips: ['경유점을 잘못 찍었으면 Backspace로 마지막 하나를 지우고, 연결을 그만두려면 Esc를 눌러요.', '[[선 경로 방식]]에서 곡선·직선·직각 중 하나를 골라요.', '화살표 방향이 실행 순서가 되는 객체도 있으니 시작과 도착을 확인하세요.'],
    },
    en: {
      intro: 'Joins two objects with a line. In a drawing it shows a relation; between code, container and network objects it decides what really feeds into what.',
      steps: ['Choose the connect tool and click the starting object.', 'To steer the line, click empty space to place waypoints in order. Skip this if you do not need it.', 'Click the target object to finish.', 'Select the connector and drag its handles to refine the path.'],
      tips: ['Backspace removes the last waypoint; Esc cancels the connection.', 'Choose curved, straight or right-angled under [[선 경로 방식]].', 'For some objects the arrow’s direction is the order of execution, so check which end is the start.'],
    },
  },
  css: {
    related: ['html', 'js'],
    ko: {
      intro: 'HTML 객체에 입히는 스타일이에요. 혼자서는 화면을 만들지 않고, HTML 객체에 연결했을 때 적용돼요.',
      steps: ['CSS 도구를 고르고 HTML 객체 옆에 놓아요.', '두 번 클릭해 스타일을 적어요. 예: h1 { color: #7055d6; }', '연결 도구로 CSS 객체를 먼저, HTML 객체를 나중에 클릭해요.', '연결하면 HTML 객체에 스타일이 바로 적용돼요.'],
      tips: ['CSS 객체 하나를 여러 HTML 객체에 이어 같은 스타일을 나눠 쓸 수 있어요.'],
    },
    en: {
      intro: 'Styling for an HTML object. It draws nothing by itself and takes effect once connected to HTML.',
      steps: ['Choose the CSS tool and place it beside an HTML object.', 'Double-click and write some styles, such as h1 { color: #7055d6; }', 'With the connect tool, click the CSS object first and the HTML object second.', 'The HTML object takes on the style as soon as it is connected.'],
      tips: ['Connect one CSS object to several HTML objects to share a style.'],
    },
  },
  js: {
    related: ['html', 'css', 'code'],
    ko: {
      intro: 'HTML 객체에 동작을 더하는 스크립트예요. 연결한 HTML 객체 안에서 브라우저가 실행해요.',
      steps: ['JavaScript 도구를 고르고 HTML 객체 옆에 놓아요.', '두 번 클릭해 버튼 클릭 같은 동작을 적어요.', '연결 도구로 JavaScript 객체를 먼저, HTML 객체를 나중에 클릭해요.', 'HTML 객체의 버튼을 눌러 동작을 확인해요.'],
      tips: ['값 객체도 같은 HTML에 연결하면 스크립트에서 canvasValues[이름]으로 읽을 수 있어요.', '페이지가 아니라 프로그램으로 실행하려면 코드 객체와 실행 객체를 쓰세요.'],
    },
    en: {
      intro: 'A script that adds behavior to an HTML object. The browser runs it inside the connected HTML object.',
      steps: ['Choose the JavaScript tool and place it beside an HTML object.', 'Double-click and write the behavior, such as a button click.', 'With the connect tool, click the JavaScript object first and the HTML object second.', 'Try it out on the HTML object.'],
      tips: ['Connect a value object to the same HTML and read it as canvasValues[name].', 'To run a program rather than a page, use a code node with an execution node.'],
    },
  },
  html: {
    related: ['css', 'js', 'continuous-value'],
    ko: {
      intro: 'HTML을 적으면 캔버스 안에서 바로 웹 화면으로 보여줘요. 작은 화면 시안이나 데모를 만들기 좋아요.',
      steps: ['HTML 도구를 고르고 화면 크기만큼 드래그해 놓아요. 예제 코드가 들어 있어요.', '[[코드 편집]]을 눌러 내용을 고쳐요.', '[[완료]]를 누르면 편집이 끝나고 고친 내용이 객체에 반영돼요.', 'CSS와 JavaScript 객체를 이 객체로 향하게 연결해 스타일과 동작을 나눠 관리해요.'],
      tips: ['값 객체를 연결하면 슬라이더나 선택 값에 반응하는 화면을 만들 수 있어요.'],
    },
    en: {
      intro: 'Write HTML and see it as a web page right on the canvas. Handy for small mockups and demos.',
      steps: ['Choose the HTML tool and drag to the size of the page. It starts with sample code.', 'Press [[코드 편집]] to change the content.', 'Press [[완료]] to finish editing and update the object.', 'Connect CSS and JavaScript objects into it to keep style and behavior separate.'],
      tips: ['Connect value objects to build a page that reacts to sliders and choices.'],
    },
  },
  text: {
    related: ['note', 'code'],
    ko: {
      intro: '글을 쓰는 가장 기본적인 객체예요. 같은 내용을 일반 텍스트, Markdown, LaTeX 수식, 코드로 바꿔 보여줄 수 있어요.',
      steps: ['내용 도구를 고르고 놓을 자리를 클릭해요. 바로 입력할 수 있어요.', 'Markdown으로 적어요. # 제목, - 목록, $수식$을 쓸 수 있어요.', 'Ctrl/⌘+S로 저장하고 Esc로 편집을 마쳐요.', '객체를 선택하고 [[표시 방식]]에서 텍스트·Markdown·LaTeX·코드 중 하나를 골라요.'],
      tips: ['다시 고치려면 두 번 클릭해요.', '편집 중에 글자를 드래그하면 그 부분만 색을 바꿀 수 있어요.', '여러 사람이 동시에 같은 글을 고쳐도 내용이 합쳐져요.'],
    },
    en: {
      intro: 'The basic object for writing. The same content can be shown as plain text, Markdown, LaTeX or code.',
      steps: ['Choose the content tool and click where it should go. You can type right away.', 'Write in Markdown: # headings, - lists and $math$ all work.', 'Save with Ctrl/⌘+S and finish with Esc.', 'Select the object and pick plain text, Markdown, LaTeX or code under [[표시 방식]].'],
      tips: ['Double-click to edit again.', 'While editing, drag over some letters to color just those.', 'When several people edit the same text, their changes are merged.'],
    },
  },
  note: {
    related: ['text', 'question'],
    ko: {
      intro: '떠오른 생각을 빠르게 붙이는 메모예요. 브레인스토밍이나 의견 모으기에 좋아요.',
      steps: ['포스트잇 도구를 고르고 설정 패널에서 색을 정해요.', '캔버스를 클릭해 붙이고 바로 적어요.', '빈 곳을 클릭하면 끝나요. 저장은 자동이에요.'],
      tips: ['Markdown을 쓸 수 있어서 목록이나 굵은 글씨도 들어가요.', '색으로 주제나 사람을 구분해 보세요.'],
    },
    en: {
      intro: 'A quick note for a passing thought. Good for brainstorming and collecting opinions.',
      steps: ['Choose the sticky note tool and pick a color in the settings panel.', 'Click the canvas to stick it there and start typing.', 'Click empty space when you are done. It saves by itself.'],
      tips: ['Markdown works, so lists and bold text are fine.', 'Use colors to separate topics or people.'],
    },
  },
  frame: {
    related: ['container', 'code', 'anchor'],
    ko: {
      intro: '객체들을 담는 구역이에요. 발표 화면으로 쓰거나, 안에 든 객체를 한꺼번에 관리할 수 있어요.',
      steps: ['프레임 도구를 고르고 담을 객체를 감싸도록 드래그해요.', '프레임을 선택하고 [[프레임 이름]]을 적어요.', '[[프레임 기능]]에서 쓸 기능을 골라요. 발표, 컨테이너 제어, 객체 상태, 코드 빌드를 함께 켤 수 있어요.', '발표를 켰다면 [[프레임 발표]]로 시작해요. 스페이스바를 누르면 다음으로 넘어가요.'],
      tips: ['중심이 프레임 안에 있는 객체가 그 프레임에 속해요.', '[[객체 상태]]를 켜면 안의 객체를 한 번에 잠그거나 숨겨요.', '[[코드 빌드]]를 켜면 안의 코드를 묶어 컨테이너 이미지로 만들어요.'],
    },
    en: {
      intro: 'An area that holds objects. Use it as a slide, or to manage everything inside it at once.',
      steps: ['Choose the frame tool and drag around the objects it should hold.', 'Select the frame and type a [[프레임 이름]].', 'Choose what it does under [[프레임 기능]]: presenting, container control, object state and code builds can be combined.', 'If presenting is on, start with [[프레임 발표]]. Space moves on.'],
      tips: ['An object belongs to the frame when its center is inside.', 'With [[객체 상태]] on, lock or hide everything inside in one go.', 'With [[코드 빌드]] on, the code inside is packed into a container image.'],
    },
  },
  project: {
    needs: 'admin', related: ['user-group', 'table'],
    ko: {
      intro: '할 일을 만들고 진행 상황을 추적하는 보드예요. 칸반, 스크럼, 로드맵을 한 객체 안에서 오가요.',
      steps: ['프로젝트 관리 도구를 고르고 놓을 자리를 클릭해요.', '[[이슈 생성]]을 눌러 제목, 담당자, 마감일을 적고 저장해요.', '[[칸반]] 탭에서 카드를 드래그해 상태를 바꿔요.', '[[스크럼]]에서 스프린트를, [[로드맵·타임라인]]에서 전체 일정을 확인해요.'],
      tips: ['[[워크플로]]에서 상태를 더하거나, 관리자의 승인이 필요한 상태를 정할 수 있어요.', '시작일이나 마감일을 정한 작업만 타임라인에 나타나요.', '[[전체 보기]]를 누르면 넓은 화면으로 열려요.'],
    },
    en: {
      intro: 'A board for creating work and tracking it. Kanban, Scrum and a roadmap live in one object.',
      steps: ['Choose the project tool and click where it should go.', 'Press [[이슈 생성]], fill in the title, assignee and due date, and save.', 'On the [[칸반]] tab, drag cards to change their status.', 'See sprints under [[스크럼]] and the whole schedule under [[로드맵·타임라인]].'],
      tips: ['Under [[워크플로]] you can add statuses or make one require an admin’s approval.', 'Only work with a start or due date shows on the timeline.', 'Press [[전체 보기]] to open it full size.'],
    },
  },
  timer: {
    related: ['question', 'frame'],
    ko: {
      intro: '모두가 같은 시간을 보는 카운트다운이에요. 회의, 시험, 워크숍에서 시간을 맞출 때 써요.',
      steps: ['타이머 도구를 고르고 놓을 자리를 클릭해요.', '빠른 시간 버튼을 누르거나 [[시간(초)]]에 값을 적고 [[적용]]을 눌러요.', '[[시작]]을 누르면 모든 참여자의 화면에서 함께 줄어들어요.', '[[일시정지]]로 멈추고 [[초기화]]로 처음으로 돌려요.'],
      tips: ['혼자 쓸 타이머가 필요하면 캔버스 환경 설정의 [[개인 타이머]]를 쓰세요.'],
    },
    en: {
      intro: 'A countdown everyone sees together. Use it to keep time in meetings, tests and workshops.',
      steps: ['Choose the timer tool and click where it should go.', 'Press a quick time, or type a value under [[시간(초)]] and press [[적용]].', 'Press [[시작]] and it counts down on every participant’s screen.', 'Pause with [[일시정지]] and start over with [[초기화]].'],
      tips: ['For a timer only you see, use [[개인 타이머]] in the canvas preferences.'],
    },
  },
  question: {
    related: ['timer', 'note'],
    ko: {
      intro: '객관식이나 주관식 문제를 내고, 함께 답을 정한 뒤 직접 채점해요.',
      steps: ['문제 객체 도구를 고르고 놓을 자리를 클릭해요.', '[[문제 수정]]에서 유형, 내용, 보기, 배점을 적고 [[문제 저장]]을 눌러요.', '참여자는 [[공동 답안]]에서 답을 고르거나 적고 [[답안 제출]]을 눌러요.', '[[직접 채점]]에서 점수와 피드백을 적고 [[채점 저장]]을 눌러요.'],
      tips: ['답안은 한 사람이 아니라 모두가 함께 쓰는 하나의 답이에요.', '문제를 고치면 답안과 채점 결과가 초기화돼요.'],
    },
    en: {
      intro: 'Ask a multiple-choice or written question, agree on an answer together, then grade it by hand.',
      steps: ['Choose the question tool and click where it should go.', 'Under [[문제 수정]], set the type, prompt, options and points, then press [[문제 저장]].', 'Participants answer under [[공동 답안]] and press [[답안 제출]].', 'Enter a score and feedback under [[직접 채점]] and press [[채점 저장]].'],
      tips: ['There is one shared answer, not one per person.', 'Editing the question clears the answer and the grade.'],
    },
  },
  'media-file': {
    related: ['link', 'image'],
    ko: {
      intro: '내 컴퓨터의 동영상이나 GIF를 캔버스에 올려 함께 봐요. 재생 위치가 참여자끼리 맞춰져요.',
      steps: ['동영상·GIF 도구를 누르고 파일을 골라요.', '업로드가 끝나면 캔버스에 플레이어가 생겨요.', '객체를 선택하고 가운데의 재생 버튼을 눌러요. 모두의 화면에서 같은 위치로 재생돼요.', '계속 돌려 보려면 [[반복 재생]]을 켜요.'],
      tips: ['MP4·WebM·OGV·GIF 파일을 쓸 수 있고, 동영상은 100 MiB까지 올릴 수 있어요.', '소리 크기는 각자 조절해요.'],
    },
    en: {
      intro: 'Upload a video or GIF from your computer and watch it together. Playback stays in step between participants.',
      steps: ['Press the video and GIF tool and choose a file.', 'A player appears on the canvas once it is uploaded.', 'Select the object and press the play button in the middle. It plays from the same point for everyone.', 'Turn on [[반복 재생]] to loop it.'],
      tips: ['MP4, WebM, OGV and GIF files work, and videos can be up to 100 MiB.', 'Everyone sets their own volume.'],
    },
  },
  sheet: {
    related: ['table', 'chart'],
    ko: {
      intro: 'CSV나 엑셀 파일을 캔버스 표로 가져와요. 가져온 뒤에는 보통 표처럼 고칠 수 있어요.',
      steps: ['데이터 시트 도구를 누르고 CSV·TSV·XLSX 파일을 골라요.', '첫 행이 열 이름이 되고 나머지가 표에 채워져요.', '셀을 두 번 클릭해 값을 고쳐요.'],
      tips: ['파일은 5 MB까지 가져올 수 있어요.', '표 하나에 다 들어가지 않으면 여러 개의 표로 나뉘어요.', '원본 파일과는 이어지지 않으니, 파일이 바뀌면 다시 가져오세요.'],
    },
    en: {
      intro: 'Brings a CSV or Excel file in as a canvas table, which you can then edit like any other.',
      steps: ['Press the data sheet tool and choose a CSV, TSV or XLSX file.', 'The first row becomes the column names and the rest fills the table.', 'Double-click a cell to change it.'],
      tips: ['Files can be up to 5 MB.', 'Data that does not fit one table is split into several.', 'It is a copy: import again if the file changes.'],
    },
  },
  pdf: {
    related: ['image', 'frame'],
    ko: {
      intro: 'PDF 문서를 캔버스에 펼쳐 놓고 함께 읽어요. 페이지를 넘기면 다른 참여자의 화면도 함께 넘어가요.',
      steps: ['PDF 도구를 누르고 파일을 골라요.', '객체 안의 화살표로 앞뒤 페이지를 넘겨요.', '문서 위에 펜으로 표시하거나 포스트잇을 붙여 의견을 남겨요.'],
      tips: ['[[원본 저장]]으로 파일을 내려받을 수 있어요.', '암호로 잠긴 PDF는 열 수 없어요.'],
    },
    en: {
      intro: 'Lay a PDF out on the canvas and read it together. Turning a page turns it for everyone.',
      steps: ['Press the PDF tool and choose a file.', 'Use the arrows in the object to change pages.', 'Draw on top with the pen or stick notes on it to comment.'],
      tips: ['Download the file with [[원본 저장]].', 'Password-protected PDFs cannot be opened.'],
    },
  },
  image: {
    related: ['media-file', 'pdf'],
    ko: {
      intro: '사진이나 그림을 캔버스에 올려요. 참고 자료나 화면 캡처를 모아 두기 좋아요.',
      steps: ['사진 도구를 누르고 파일을 골라요. 복사한 이미지를 Ctrl/⌘+V로 붙여 넣어도 돼요.', '모서리 핸들로 크기를 맞춰요.', '설정 패널에서 모서리를 둥글게 하거나 [[그림자]]를 더해요.'],
      tips: ['PNG·JPEG·WebP·BMP·AVIF를 쓸 수 있고 20 MiB까지 올릴 수 있어요. GIF는 동영상·GIF 도구로 올려요.'],
    },
    en: {
      intro: 'Puts photos and pictures on the canvas. Good for references and screenshots.',
      steps: ['Press the photo tool and choose a file, or paste a copied image with Ctrl/⌘+V.', 'Resize it with the corner handles.', 'Round its corners or add a [[그림자]] in the settings panel.'],
      tips: ['PNG, JPEG, WebP, BMP and AVIF work, up to 20 MiB. Use the video and GIF tool for GIFs.'],
    },
  },
  link: {
    related: ['media-file', 'html'],
    ko: {
      intro: '웹 주소를 캔버스에 놓아요. YouTube나 동영상 주소는 플레이어로, 다른 주소는 미리보기 카드로 보여요.',
      steps: ['링크 도구를 고르고 놓을 자리를 클릭해요.', '주소를 붙여 넣고, 원하면 [[표시 이름]]을 적어요.', '[[캔버스에 추가]]를 눌러요.', '카드를 누르면 새 탭에서 열리고, 동영상은 캔버스에서 바로 재생돼요.'],
      tips: ['나중에 주소를 바꾸려면 객체를 선택하고 설정 패널에서 [[링크 적용]]을 눌러요.'],
    },
    en: {
      intro: 'Places a web address on the canvas. YouTube and video addresses become players; others become preview cards.',
      steps: ['Choose the link tool and click where it should go.', 'Paste the address and, if you like, a [[표시 이름]].', 'Press [[캔버스에 추가]].', 'A card opens in a new tab, while videos play on the canvas.'],
      tips: ['To change the address later, select the object and press [[링크 적용]] in the settings panel.'],
    },
  },
};
