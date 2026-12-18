import { contentMode, contentSource, isTextContent } from '../content/contentPresentation.js';

export const CODE_VIZ_ROLE = 'code-viz';
export const VIZ_LANGUAGES = Object.freeze(['python', 'cpp', 'java', 'lean4']);
export const VIZ_TABS = Object.freeze(['overview', 'structures', 'memory', 'proof']);
export const MAX_VIZ_TITLE = 120;
export const MAX_VIZ_CODE = 65_536;

export const isCodeVizObject = item => item?.kind === 'shape' && item.runtimeRole === CODE_VIZ_ROLE;

export function normalizeVizLanguage(raw) {
  const lower = String(raw || '').toLowerCase().trim();
  if (lower === 'py' || lower === 'python') return 'python';
  if (lower === 'c++' || lower === 'cpp' || lower === 'cc' || lower === 'cxx') return 'cpp';
  if (lower === 'java') return 'java';
  if (lower === 'lean' || lower === 'lean4') return 'lean4';
  return 'python';
}

export const CODE_VIZ_PRESETS = Object.freeze({
  python: [
    {
      id: 'py-stdlib',
      label: '리스트·덱·힙·딕셔너리 (Python stdlib)',
      code: `from collections import deque, Counter
import heapq

scores = [30, 10, 50]
scores.append(20)
scores.sort()

queue = deque(["A", "B"])
queue.append("C")
first = queue.popleft()

heap = []
heapq.heappush(heap, 40)
heapq.heappush(heap, 15)
heapq.heappush(heap, 25)
heapq.heappush(heap, 8)
smallest = heapq.heappop(heap)

counts = Counter(["py", "cpp", "py", "lean4"])
visited = {"A", "B"}
visited.add("C")
print("min:", smallest, "first:", first)
`,
    },
    {
      id: 'py-graph-bfs',
      label: '그래프 BFS 탐색 (dict + deque + set)',
      code: `from collections import deque

graph = {
    "S": ["A", "B"],
    "A": ["C", "D"],
    "B": ["D"],
    "C": ["T"],
    "D": ["T"],
    "T": []
}

queue = deque(["S"])
visited = {"S"}
order = []

while len(queue) > 0:
    node = queue.popleft()
    order.append(node)
    for nxt in graph[node]:
        if nxt not in visited:
            visited.add(nxt)
            queue.append(nxt)

print("BFS:", order)
`,
    },
    {
      id: 'py-linked-stack',
      label: '연결 리스트 & 재귀 콜스택',
      code: `class Node:
    def __init__(self, val):
        self.val = val
        self.next = None

head = Node(10)
second = Node(20)
third = Node(30)
head.next = second
second.next = third

def fact(n):
    if n <= 1:
        return 1
    sub = fact(n - 1)
    return n * sub

result = fact(4)
print("fact(4) =", result)
`,
    },
  ],
  cpp: [
    {
      id: 'cpp-stl',
      label: 'STL 벡터·스택·큐·우선순위큐·맵',
      code: `#include <iostream>
#include <vector>
#include <stack>
#include <queue>
#include <map>
#include <unordered_map>

int main() {
    std::vector<int> vec = {10, 20, 30};
    vec.push_back(40);
    vec[1] = 25;

    std::stack<int> st;
    st.push(1);
    st.push(2);
    st.push(3);
    int topVal = st.top();
    st.pop();

    std::priority_queue<int> pq;
    pq.push(15);
    pq.push(42);
    pq.push(9);
    pq.push(31);

    std::unordered_map<std::string, int> freq;
    freq["vec"] = 4;
    freq["pq"] = 4;
    freq["st"] = 2;

    std::cout << "top=" << topVal << std::endl;
    return 0;
}
`,
    },
    {
      id: 'cpp-memory',
      label: '스택·힙 메모리 & 포인터/스마트 포인터',
      code: `#include <iostream>
#include <memory>
#include <list>

int main() {
    int count = 10;
    int* ptr = &count;
    *ptr = 25;

    int* heapVal = new int(99);
    auto uptr = std::make_unique<int>(77);
    auto sptr1 = std::make_shared<int>(512);
    auto sptr2 = sptr1;

    std::list<int> chain = {100, 200};
    chain.push_front(50);
    chain.push_back(300);

    delete heapVal;
    std::cout << "count=" << count << std::endl;
    return 0;
}
`,
    },
  ],
  java: [
    {
      id: 'java-jcf',
      label: 'JCF 컬렉션 (ArrayList·Deque·PriorityQueue·HashMap)',
      code: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        ArrayList<Integer> list = new ArrayList<>();
        list.add(10);
        list.add(20);
        list.add(30);
        list.set(1, 25);

        ArrayDeque<String> deque = new ArrayDeque<>();
        deque.offer("Task1");
        deque.offer("Task2");
        deque.offer("Task3");
        String done = deque.poll();

        PriorityQueue<Integer> minHeap = new PriorityQueue<>();
        minHeap.offer(35);
        minHeap.offer(12);
        minHeap.offer(28);
        minHeap.offer(5);

        HashMap<String, Integer> scores = new HashMap<>();
        scores.put("Alice", 95);
        scores.put("Bob", 88);
        scores.put("Cara", 92);

        HashSet<String> tags = new HashSet<>();
        tags.add("JVM");
        tags.add("Heap");
        System.out.println("done=" + done);
    }
}
`,
    },
    {
      id: 'java-linked-tree',
      label: 'LinkedList · TreeMap · Stack 메모리 참조',
      code: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        LinkedList<String> path = new LinkedList<>();
        path.add("Start");
        path.add("Middle");
        path.addFirst("Init");
        path.addLast("End");

        Stack<Integer> callStack = new Stack<>();
        callStack.push(100);
        callStack.push(200);
        callStack.push(300);
        int popped = callStack.pop();

        TreeMap<String, Integer> rank = new TreeMap<>();
        rank.put("C++", 2);
        rank.put("Java", 3);
        rank.put("Lean4", 1);
        rank.put("Python", 4);

        System.out.println("popped=" + popped);
    }
}
`,
    },
  ],
  lean4: [
    {
      id: 'lean-nat-induction',
      label: '자연수 귀납법 증명 (add_zero)',
      code: `theorem add_zero_right (n : Nat) : n + 0 = n := by
  induction n with
  | zero =>
    rfl
  | succ k ih =>
    simp [Nat.succ_add, ih]

def double (n : Nat) : Nat := n + n
#eval double 6
`,
    },
    {
      id: 'lean-list-assoc',
      label: '리스트 결합법칙 증명 (append_assoc)',
      code: `theorem list_append_assoc (xs ys zs : List α) : (xs ++ ys) ++ zs = xs ++ (ys ++ zs) := by
  induction xs with
  | nil =>
    simp
  | cons x rest ih =>
    simp [ih]
`,
    },
    {
      id: 'lean-prop-logic',
      label: '명제 논리 분기 증명 (And / Or)',
      code: `theorem and_comm_demo (P Q : Prop) (h : P ∧ Q) : Q ∧ P := by
  cases h with
  | intro hp hq =>
    constructor
    exact hq
    exact hp
`,
    },
  ],
});

export function defaultPresetForLanguage(language = 'python') {
  const lang = normalizeVizLanguage(language);
  return CODE_VIZ_PRESETS[lang]?.[0] || CODE_VIZ_PRESETS.python[0];
}

export function newCodeVizObject(options = {}) {
  const lang = normalizeVizLanguage(options.language || 'python');
  const presetList = CODE_VIZ_PRESETS[lang] || CODE_VIZ_PRESETS.python;
  const preset = presetList.find(p => p.id === options.preset) || presetList[0];
  return {
    vizTitle: String(options.title || 'Code & Proof Visualizer').slice(0, MAX_VIZ_TITLE),
    vizLanguage: lang,
    vizPreset: preset.id,
    vizCode: typeof options.code === 'string' ? options.code.slice(0, MAX_VIZ_CODE) : preset.code,
    vizTab: lang === 'lean4' ? 'proof' : (VIZ_TABS.includes(options.tab) ? options.tab : 'overview'),
    vizStep: Number.isInteger(options.step) && options.step >= 0 ? options.step : 0,
  };
}

export function validCodeVizItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.vizTitle !== undefined && (typeof item.vizTitle !== 'string' || item.vizTitle.length > MAX_VIZ_TITLE)) return false;
  if (item.vizLanguage !== undefined && !VIZ_LANGUAGES.includes(item.vizLanguage)) return false;
  if (item.vizPreset !== undefined && (typeof item.vizPreset !== 'string' || item.vizPreset.length > 80)) return false;
  if (item.vizCode !== undefined && (typeof item.vizCode !== 'string' || item.vizCode.length > MAX_VIZ_CODE)) return false;
  if (item.vizTab !== undefined && !VIZ_TABS.includes(item.vizTab)) return false;
  if (item.vizStep !== undefined && (!Number.isSafeInteger(item.vizStep) || item.vizStep < 0 || item.vizStep > 5000)) return false;
  return true;
}

/**
 * Finds the first supported Code object connected INTO this visualizer via a connector.
 */
export function findConnectedCodeSource(items, vizId) {
  if (!items || !vizId) return null;
  const targetId = String(vizId);
  const edges = Object.entries(items)
    .filter(([, item]) => item?.kind === 'connector' && String(item.to) === targetId)
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [, edge] of edges) {
    const srcId = String(edge.from || '');
    const src = items[srcId];
    if (!src || !(isTextContent(src) && contentMode(src) === 'code')) continue;
    const rawLang = String(src.language || '').toLowerCase();
    if (!['python', 'py', 'cpp', 'c++', 'java', 'lean4', 'lean'].includes(rawLang)) continue;
    return {
      id: srcId,
      language: normalizeVizLanguage(rawLang),
      filename: src.filename || src.title || srcId,
      code: contentSource(src),
    };
  }
  return null;
}
