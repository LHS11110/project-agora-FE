import { contentMode, contentSource, isTextContent } from '../content/contentPresentation.js';

export const CODE_VIZ_ROLE = 'code-viz';
export const VIZ_LANGUAGES = Object.freeze(['python', 'cpp', 'rust', 'java', 'lean4']);
export const VIZ_TABS = Object.freeze(['overview', 'structures', 'memory', 'proof']);
export const MAX_VIZ_TITLE = 120;
export const MAX_VIZ_CODE = 65_536;

export const isCodeVizObject = item => item?.kind === 'shape'
  && (item.format === CODE_VIZ_ROLE || item.runtimeRole === CODE_VIZ_ROLE);

function parseVizEnvelope(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  try {
    const parsed = JSON.parse(rawText);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function normalizeVizLanguage(raw) {
  const lower = String(raw || '').toLowerCase().trim();
  if (lower === 'py' || lower === 'python') return 'python';
  if (lower === 'c++' || lower === 'cpp' || lower === 'cc' || lower === 'cxx') return 'cpp';
  if (lower === 'rust' || lower === 'rs') return 'rust';
  if (lower === 'java') return 'java';
  if (lower === 'lean' || lower === 'lean4') return 'lean4';
  return 'python';
}

export const CODE_VIZ_PRESETS = Object.freeze({
  rust: [
    {
      id: 'rust-collections',
      label: 'Vec · VecDeque · HashMap · HashSet · BinaryHeap',
      code: `use std::collections::{VecDeque, HashMap, HashSet, BinaryHeap};

fn main() {
    let mut v = vec![2, 4];
    v.push(6);
    let mut queue = VecDeque::from([10, 20]);
    queue.push_front(5);
    queue.pop_back();
    let mut counts = HashMap::new();
    counts.insert("rust", 3);
    let mut seen = HashSet::new();
    seen.insert(7);
    let mut heap = BinaryHeap::from([4, 1, 9]);
    heap.push(12);
    println!("{v:?} {queue:?} {counts:?} {seen:?} {heap:?}");
}`,
    },
    {
      id: 'rust-ownership',
      label: 'String · 이동 · 대여 · 복제 · Box · Rc',
      code: `fn main() {
    let mut text = String::from("Rust");
    text.push_str("!");
    let copy = text.clone();
    let owner = text;
    let borrowed = &owner;
    let boxed = Box::new(42);
    let shared = std::rc::Rc::new(7);
    let second = std::rc::Rc::clone(&shared);
    drop(second);
    drop(shared);
    println!("{borrowed} {copy} {boxed}");
    drop(boxed);
}`,
    },
    {
      id: 'rust-control-flow',
      label: '반복문 · 조건문 · entry 카운터 · while let (Rust)',
      code: `use std::collections::{HashMap, VecDeque};

fn main() {
    let mut queue = VecDeque::from(["a", "b", "a", "c"]);
    let mut counts = HashMap::new();
    let mut total = 0;
    while let Some(item) = queue.pop_front() {
        *counts.entry(item).or_insert(0) += 1;
        if item == "a" {
            total += 10;
        } else {
            total += 1;
        }
    }
    for i in 1..=3 {
        total += i;
    }
    println!("total={total} counts={counts:?}");
}`,
    },
  ],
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

export function readCodeVizData(item) {
  const env = parseVizEnvelope(item?.text);
  const lang = normalizeVizLanguage(item?.language || item?.vizLanguage || env?.language || 'python');
  const presetList = CODE_VIZ_PRESETS[lang] || CODE_VIZ_PRESETS.python;
  const rawPreset = env?.preset ?? item?.vizPreset ?? presetList[0]?.id ?? '';
  const preset = presetList.find(p => p.id === rawPreset) || presetList[0];
  const title = typeof item?.title === 'string' && item.title.length > 0
    ? item.title
    : (typeof item?.vizTitle === 'string' ? item.vizTitle : 'Code & Proof Visualizer');
  const code = typeof item?.code === 'string'
    ? item.code
    : (typeof item?.vizCode === 'string' ? item.vizCode : preset.code);
  const rawTab = env?.tab ?? item?.vizTab ?? (lang === 'lean4' ? 'proof' : 'overview');
  const tab = VIZ_TABS.includes(rawTab) ? rawTab : (lang === 'lean4' ? 'proof' : 'overview');
  const rawStep = env?.step ?? item?.vizStep ?? 0;
  const step = Number.isSafeInteger(rawStep) && rawStep >= 0 ? Math.min(5000, rawStep) : 0;
  return {
    title: String(title).slice(0, MAX_VIZ_TITLE),
    language: lang,
    preset: preset?.id || '',
    code: String(code).slice(0, MAX_VIZ_CODE),
    tab,
    step,
  };
}

/**
 * Encodes a Code Visualizer update using ONLY BE-whitelisted shape fields
 * (`format`, `title`, `language`, `code`, `text`) so live broker validation accepts create & patch.
 */
export function buildCodeVizPatch(item, patch = {}) {
  const current = readCodeVizData(item);
  const lang = normalizeVizLanguage(patch.vizLanguage ?? patch.language ?? current.language);
  const presetList = CODE_VIZ_PRESETS[lang] || CODE_VIZ_PRESETS.python;
  const nextTitle = patch.vizTitle !== undefined
    ? String(patch.vizTitle || '').slice(0, MAX_VIZ_TITLE)
    : patch.title !== undefined
      ? String(patch.title || '').slice(0, MAX_VIZ_TITLE)
      : current.title;
  const rawPreset = patch.vizPreset ?? patch.preset ?? current.preset;
  const nextPreset = presetList.find(p => p.id === rawPreset)?.id || presetList[0]?.id || '';
  const nextCode = patch.vizCode !== undefined
    ? String(patch.vizCode || '').slice(0, MAX_VIZ_CODE)
    : patch.code !== undefined
      ? String(patch.code || '').slice(0, MAX_VIZ_CODE)
      : current.code;
  const rawTab = patch.vizTab ?? patch.tab ?? current.tab;
  const nextTab = VIZ_TABS.includes(rawTab) ? rawTab : (lang === 'lean4' ? 'proof' : 'overview');
  const rawStep = patch.vizStep ?? patch.step ?? current.step;
  const nextStep = Number.isSafeInteger(rawStep) && rawStep >= 0 ? Math.min(5000, rawStep) : 0;
  return {
    format: CODE_VIZ_ROLE,
    title: nextTitle,
    language: lang,
    code: nextCode,
    text: JSON.stringify({
      v: 1,
      preset: nextPreset,
      tab: nextTab,
      step: nextStep,
    }),
  };
}

export function newCodeVizObject(options = {}) {
  const lang = normalizeVizLanguage(options.language || options.vizLanguage || 'python');
  const presetList = CODE_VIZ_PRESETS[lang] || CODE_VIZ_PRESETS.python;
  const preset = presetList.find(p => p.id === (options.preset || options.vizPreset)) || presetList[0];
  const title = String(options.title || options.vizTitle || 'Code & Proof Visualizer').slice(0, MAX_VIZ_TITLE);
  const code = typeof options.code === 'string'
    ? options.code.slice(0, MAX_VIZ_CODE)
    : (typeof options.vizCode === 'string' ? options.vizCode.slice(0, MAX_VIZ_CODE) : preset.code);
  const tab = lang === 'lean4' ? 'proof' : (VIZ_TABS.includes(options.tab || options.vizTab) ? (options.tab || options.vizTab) : 'overview');
  const rawStep = options.step ?? options.vizStep ?? 0;
  const step = Number.isSafeInteger(rawStep) && rawStep >= 0 ? Math.min(5000, rawStep) : 0;
  return {
    format: CODE_VIZ_ROLE,
    title,
    language: lang,
    code,
    text: JSON.stringify({
      v: 1,
      preset: preset.id,
      tab,
      step,
    }),
  };
}

export function validCodeVizItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.title !== undefined && (typeof item.title !== 'string' || item.title.length > MAX_VIZ_TITLE)) return false;
  if (item.vizTitle !== undefined && (typeof item.vizTitle !== 'string' || item.vizTitle.length > MAX_VIZ_TITLE)) return false;
  if (item.language !== undefined && !VIZ_LANGUAGES.includes(item.language)) return false;
  if (item.vizLanguage !== undefined && !VIZ_LANGUAGES.includes(item.vizLanguage)) return false;
  if (item.vizPreset !== undefined && (typeof item.vizPreset !== 'string' || item.vizPreset.length > 80)) return false;
  if (item.code !== undefined && (typeof item.code !== 'string' || item.code.length > MAX_VIZ_CODE)) return false;
  if (item.vizCode !== undefined && (typeof item.vizCode !== 'string' || item.vizCode.length > MAX_VIZ_CODE)) return false;
  if (item.vizTab !== undefined && !VIZ_TABS.includes(item.vizTab)) return false;
  if (item.vizStep !== undefined && (!Number.isSafeInteger(item.vizStep) || item.vizStep < 0 || item.vizStep > 5000)) return false;
  if (item.text !== undefined && item.text !== '') {
    const env = parseVizEnvelope(item.text);
    if (!env) return false;
    if (env.preset !== undefined && (typeof env.preset !== 'string' || env.preset.length > 80)) return false;
    if (env.tab !== undefined && !VIZ_TABS.includes(env.tab)) return false;
    if (env.step !== undefined && (!Number.isSafeInteger(env.step) || env.step < 0 || env.step > 5000)) return false;
  }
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
    if (!['python', 'py', 'cpp', 'c++', 'rust', 'rs', 'java', 'lean4', 'lean'].includes(rawLang)) continue;
    return {
      id: srcId,
      language: normalizeVizLanguage(rawLang),
      filename: src.filename || src.title || srcId,
      code: contentSource(src),
    };
  }
  return null;
}
