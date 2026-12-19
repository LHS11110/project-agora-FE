import { dockerfileReference } from '../containers/containerModel.js';
import { isCompiled, javaClass } from './buildPlan.js';
import { BASH_WORKER, JAVASCRIPT_CHECK, JAVASCRIPT_WORKER, PYTHON_CHECK, PYTHON_WORKER, RUN, RUNNER_DIRECTORY } from './runnerFiles.js';

// Turns a build plan (buildPlan.js) into a Dockerfile and the files it copies. Engines and
// options are those the canvas runs the code with (the VM's runtime_options.py).
const DEFAULTS = {
  python: { engine: 'py312', optimize: '0', warnings: 'default' },
  javascript: { engine: 'node20', strict: false, warnings: true },
  java: { engine: 'jdk21', release: '21', heapMiB: '256', assertions: false, preview: false, dependencies: [] },
  c: { standard: 'c17', optimization: '0', warnings: false, warningsAsErrors: false },
  rust: { edition: '2021', optimization: '0', warningsAsErrors: false },
  cpp: { standard: 'c++17', optimization: '0', warnings: false, warningsAsErrors: false, exceptions: true, rtti: true },
  bash: { errexit: false, nounset: false, pipefail: false },
  lean4: { maxHeartbeats: '200000' },
};
const SLIM = 'debian:trixie-slim';
const LEAN = '/home/lean/.elan/toolchains/stable/bin';
const BINARIES = `${RUNNER_DIRECTORY}/bin`, CLASSES = `${RUNNER_DIRECTORY}/classes`;

// Packages that notebooks and code of the canvas VM commonly use, by the name they are imported
// under. Only these are installed without being asked for: a name guessed from an import could
// belong to someone else's package. Others go into a code object named requirements.txt.
const PYTHON_PACKAGES = {
  numpy: 'numpy', pandas: 'pandas==2.3.3', matplotlib: 'matplotlib==3.10.7', scipy: 'scipy', sklearn: 'scikit-learn', PIL: 'pillow', requests: 'requests',
  flask: 'flask', fastapi: 'fastapi', uvicorn: 'uvicorn', yaml: 'pyyaml', bs4: 'beautifulsoup4', httpx: 'httpx', aiohttp: 'aiohttp', sympy: 'sympy', networkx: 'networkx',
};

const quote = text => `'${String(text).replaceAll("'", `'\\''`)}'`;
const words = list => list.map(word => (/^[\w./:=+@%-]+$/.test(word) ? word : quote(word))).join(' ');

/** Python packages the plan needs without a requirements.txt: those of the list above that it imports. */
export function impliedPackages(plan) {
  const found = new Set();
  for (const { language, code } of plan.entries) if (language === 'python') {
    for (const [, names] of code.matchAll(/^[ \t]*import[ \t]+([^\n#;]+)/gm)) for (const name of names.split(',')) found.add(name.trim().split(/[\s.]/)[0]);
    for (const [, name] of code.matchAll(/^[ \t]*from[ \t]+(\w+)[\w.]*[ \t]+import\b/gm)) found.add(name);
  }
  return [...found].filter(name => Object.hasOwn(PYTHON_PACKAGES, name)).map(name => PYTHON_PACKAGES[name]).sort();
}

function nativeFlags(language, config) {
  return [`-std=${config.standard}`, `-O${config.optimization}`, ...(config.warnings ? ['-Wall', '-Wextra'] : []), ...(config.warningsAsErrors ? ['-Werror'] : []),
    ...(language === 'cpp' && !config.exceptions ? ['-fno-exceptions'] : []), ...(language === 'cpp' && !config.rtti ? ['-fno-rtti'] : [])];
}

const pomFile = dependencies => `<project><modelVersion>4.0.0</modelVersion><groupId>canvas</groupId><artifactId>build</artifactId><version>1</version><dependencies>
${dependencies.map(entry => { const [group, artifact, version] = entry.split(':'); return `<dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId><version>${version}</version></dependency>`; }).join('\n')}
</dependencies></project>
`;

const rustCrateName = filename => {
  const stem = String(filename || 'main').replace(/\.[^.]+$/, '').replace(/[^\w]/g, '_');
  return /^[A-Za-z_]/.test(stem) ? stem : `bin_${stem || 'main'}`;
};

const parseCargoPackageName = toml => {
  const section = /\[package\]([\s\S]*?)(?:\n\[|$)/.exec(String(toml || ''))?.[1] || '';
  const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(section)?.[1] || '';
  return /^[\w-]+$/.test(name) ? name : 'app';
};

const hasCargoBinTarget = (toml, name) => {
  const raw = String(toml || '');
  return new RegExp(`\\[\\[bin\\]\\][\\s\\S]*?\\bname\\s*=\\s*"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(raw);
};

/**
 * The build of a plan: `{ dockerfile, files, stages }`. `stages` are images the Dockerfile
 * starts from under their names (compilers, installed packages): the VM builds each once and
 * keeps it, so that an edited code does not install everything again.
 */
export function dockerBuild(plan, runtime = {}) {
  const custom = plan.entries.find(({ role }) => role === 'dockerfile');
  if (custom) return { dockerfile: custom.code, files: Object.fromEntries(plan.entries.filter(entry => entry !== custom).map(entry => [entry.name, entry.code])), stages: [] };
  const config = language => ({ ...DEFAULTS[language], ...(runtime?.[language] || {}) });
  const languages = new Set(plan.entries.filter(({ role }) => ['step', 'library', 'check'].includes(role)).map(({ language }) => language));
  const files = {}, stages = [], build = [], final = [];
  const packages = Object.fromEntries(plan.entries.filter(({ role }) => role === 'packages').map(entry => [entry.name, entry.code]));
  const requirements = packages['requirements.txt'] ?? impliedPackages(plan).map(name => `${name}\n`).join('');
  // Run the codes of one interpreter need the same image as the files it may open.
  const python = languages.has('python') || Boolean(packages['requirements.txt']), node = languages.has('javascript') || Boolean(packages['package.json']), java = languages.has('java');
  const stage = (name, dockerfile, extra = {}) => { stages.push({ name, dockerfile, files: extra }); return name; };

  // --- What the finished image starts from ---
  const nodeImage = `node:${config('javascript').engine.replace('node', '')}-trixie-slim`, pythonImage = `python:3.${config('python').engine.slice(3)}-slim-trixie`;
  const plain = python ? pythonImage : node ? nodeImage : SLIM;
  const apt = String(packages['packages.txt'] || '').split('\n').map(line => line.replace(/#.*/, '').trim()).filter(Boolean).flatMap(line => line.split(/\s+/));
  let base = plain, addNode = python && node;
  if (requirements.trim() || packages['package.json'] || apt.length) {
    const lines = [`FROM ${plain}`, 'WORKDIR /app'], extra = {};
    if (apt.length) lines.push(`RUN apt-get update && apt-get install -y --no-install-recommends ${words(apt)} && rm -rf /var/lib/apt/lists/*`);
    if (requirements.trim()) { extra['requirements.txt'] = requirements; lines.push('COPY requirements.txt ./', 'RUN pip install --no-cache-dir --root-user-action=ignore -r requirements.txt'); }
    if (packages['package.json']) {
      if (python) lines.push(`COPY --from=${nodeImage} /usr/local/ /usr/local/`);
      extra['package.json'] = packages['package.json'];
      lines.push('COPY package.json ./', 'RUN npm install --omit=dev --no-audit --no-fund && rm -rf /root/.npm');
      addNode = false;
    }
    base = stage('packages', `${lines.join('\n')}\n`, extra);
  }

  // --- Programs: compiled while building, so that the image only runs them ---
  const compiled = plan.entries.filter(({ role, language }) => ['step', 'library', 'check'].includes(role) && isCompiled(language));
  const numberOf = entry => plan.steps.findIndex(step => step.id === entry.id) + 1;
  const native = compiled.filter(({ language }) => language === 'c' || language === 'cpp'), lean = compiled.filter(({ language }) => language === 'lean4'), javaCodes = compiled.filter(({ language }) => language === 'java');
  if (languages.has('rust')) {
    const { edition, optimization, warningsAsErrors } = config('rust');
    const cargoToml = packages['Cargo.toml'];
    if (cargoToml) {
      const profileDir = optimization !== '0' ? 'release' : 'debug';
      const pkgName = parseCargoPackageName(cargoToml);
      const rustEntries = plan.entries.filter(e => e.language === 'rust');
      const rustSteps = rustEntries.filter(e => e.role === 'step');
      const cargoBase = stage('rustcargo', `FROM ${SLIM}\nRUN apt-get update && apt-get install -y --no-install-recommends cargo rustc gcc libc6-dev ca-certificates && rm -rf /var/lib/apt/lists/*\n`);
      files['rust/Cargo.toml'] = cargoToml;
      if (packages['Cargo.lock']) files['rust/Cargo.lock'] = packages['Cargo.lock'];
      for (const entry of rustEntries) {
        const stem = entry.name.replace(/\.[^.]+$/, '');
        const hasExplicitPath = /\bpath\s*=\s*"/.test(cargoToml);
        // Ensure Cargo finds single entrypoints even if named e.g. app.rs, and place extra steps in src/bin/.
        const dest = rustSteps.length === 1 && entry.role === 'step' && entry.name !== 'main.rs' && !hasCargoBinTarget(cargoToml, stem) && !hasExplicitPath
          ? 'rust/src/main.rs'
          : rustSteps.length > 1 && entry.role === 'step' && entry.name !== 'main.rs' && !hasCargoBinTarget(cargoToml, stem)
            ? `rust/src/bin/${entry.name}`
            : `rust/src/${entry.name}`;
        files[dest] = entry.code;
      }
      build.push(`FROM ${cargoBase} AS rustbuild`, 'WORKDIR /src', 'COPY rust/ ./');
      const cargoFlags = [...(optimization !== '0' ? ['--release'] : []), ...(rustSteps.length > 1 ? ['--bins'] : [])];
      const rustEnv = warningsAsErrors ? 'RUSTFLAGS="-D warnings" ' : '';
      build.push(`RUN ${rustEnv}${words(['cargo', 'build', ...cargoFlags])}`);
      for (const entry of rustSteps) {
        const number = numberOf(entry);
        const stem = entry.name.replace(/\.[^.]+$/, '');
        const binName = entry.name === 'main.rs' || rustSteps.length === 1 ? pkgName : stem;
        final.push(`COPY --from=rustbuild /src/target/${profileDir}/${binName} ${BINARIES}/${number}`);
      }
    } else {
      build.push(`FROM ${stage('rustcompiler', `FROM ${SLIM}\nRUN apt-get update && apt-get install -y --no-install-recommends rustc gcc libc6-dev && rm -rf /var/lib/apt/lists/*\n`)} AS rustbuild`, 'WORKDIR /src', 'COPY rust/ ./');
      const rustSteps = plan.entries.filter(e => e.language === 'rust' && e.role === 'step');
      for (const entry of plan.entries.filter(e => e.language === 'rust')) {
        files[`rust/${entry.name}`] = entry.code;
        if (entry.role !== 'step') continue;
        const number = numberOf(entry);
        const crateName = rustSteps.length > 1 ? rustCrateName(entry.name) : 'main';
        build.push(`RUN ${words(['rustc', '--crate-name', crateName, '--edition=' + edition, '-C', 'opt-level=' + optimization, ...(warningsAsErrors ? ['-D', 'warnings'] : []), './' + entry.name, '-o', '/out-' + number])}`);
        final.push(`COPY --from=rustbuild /out-${number} ${BINARIES}/${number}`);
      }
    }
  }
  if (native.length) {
    build.push(`FROM ${stage('compiler', `FROM ${SLIM}\nRUN apt-get update && apt-get install -y --no-install-recommends gcc g++ libc6-dev && rm -rf /var/lib/apt/lists/*\n`)} AS native`, 'WORKDIR /src', 'COPY native/ ./');
    for (const entry of [...native, ...plan.entries.filter(({ role, language }) => role === 'file' && (language === 'c' || language === 'cpp'))]) files[`native/${entry.name}`] = entry.code;
    const everything = native.map(({ code }) => code).join('\n');
    for (const entry of native) {
      if (entry.role !== 'step') continue;
      // Declarations of earlier codes without a main are known to later ones, as on the canvas.
      const before = native.slice(0, native.indexOf(entry)).filter(other => other.role === 'library' && other.language === entry.language && !everything.includes(`"${other.name}"`));
      build.push(`RUN ${words([entry.language === 'c' ? 'gcc' : 'g++', ...nativeFlags(entry.language, config(entry.language)), '-static-libgcc', ...(entry.language === 'cpp' ? ['-static-libstdc++'] : []),
        ...before.flatMap(other => ['-include', `./${other.name}`]), `./${entry.name}`, '-o', `/out-${numberOf(entry)}`, '-pthread', '-lm'])}`);
      final.push(`COPY --from=native /out-${numberOf(entry)} ${BINARIES}/${numberOf(entry)}`);
    }
  }
  if (javaCodes.length) {
    const { engine, release, preview, dependencies } = config('java'), version = engine.slice(3), options = ['--release', release, ...(preview ? ['--enable-preview'] : [])];
    if (dependencies.length) stage('libraries', `FROM maven:3-eclipse-temurin-21\nWORKDIR /build\nCOPY pom.xml ./\nRUN mvn -B -q dependency:copy-dependencies -DincludeScope=runtime -DoutputDirectory=/libraries\n`, { 'pom.xml': pomFile(dependencies) });
    build.push(`FROM eclipse-temurin:${version}-jdk-noble AS java`, 'WORKDIR /src', 'COPY java/ ./', ...(dependencies.length ? ['COPY --from=libraries /libraries /libraries'] : []));
    const classpath = dependencies.length ? ':/libraries/*' : '';
    for (const [index, entry] of javaCodes.entries()) {
      // A folder each: two codes may both be called Main.
      const file = `${index + 1}/${javaClass(entry.code)?.name || 'Main'}.java`, target = entry.role === 'step' ? `/classes/${numberOf(entry)}` : '/classes/shared';
      files[`java/${file}`] = entry.code;
      build.push(`RUN ${words(['javac', '-J-Xmx256m', '-encoding', 'UTF-8', ...options, '-cp', `/classes/shared${classpath}`, '-d', target, file])}`);
    }
    final.push(`COPY --from=eclipse-temurin:${version}-jre-noble /opt/java/openjdk /opt/java/openjdk`, 'ENV JAVA_HOME=/opt/java/openjdk PATH=/opt/java/openjdk/bin:$PATH', `COPY --from=java /classes ${CLASSES}`,
      ...(dependencies.length ? [`COPY --from=libraries /libraries ${RUNNER_DIRECTORY}/libraries`] : []));
  }
  if (lean.length) {
    build.push('FROM leanprovercommunity/lean4:2024-08-20 AS lean', 'USER root', `ENV PATH=${LEAN}:$PATH`, 'WORKDIR /src', 'COPY lean/ ./');
    for (const [index, entry] of lean.entries()) {
      const folder = `${index + 1}`, heartbeats = ['-D', `maxHeartbeats=${config('lean4').maxHeartbeats}`];
      files[`lean/${folder}/Main.lean`] = entry.code;
      if (entry.role === 'check') build.push(`RUN ${words(['lean', ...heartbeats, `${folder}/Main.lean`])}`);
      else {
        build.push(`RUN cd ${folder} && ${words(['lean', ...heartbeats, '-c', 'program.c', 'Main.lean'])} && leanc -O2 program.c -o /out-${numberOf(entry)}`);
        final.push(`COPY --from=lean /out-${numberOf(entry)} ${BINARIES}/${numberOf(entry)}`);
      }
    }
    // A proof that only has to hold takes part in the build through a file it leaves.
    if (lean.every(({ role }) => role === 'check')) { build.push('RUN touch /checked'); final.push(`COPY --from=lean /checked ${RUNNER_DIRECTORY}/checked`); }
  }

  // --- Everything else lies in the directory the codes run in ---
  for (const entry of plan.entries) {
    if (isCompiled(entry.language) && entry.role !== 'file') continue;
    if (languages.has('rust') && packages['Cargo.toml'] && (entry.name === 'Cargo.toml' || entry.name === 'Cargo.lock')) continue;
    files[`app/${entry.name}`] = entry.code;
  }
  const nameOf = step => (step.language === 'javascript' && /^\s*(?:import\s*[\w*{'"]|export\s)/m.test(step.code) ? step.name.replace(/\.(?:js|cjs)$/, '.mjs') : step.name);
  for (const step of plan.steps) if (nameOf(step) !== step.name) { files[`app/${nameOf(step)}`] = step.code; delete files[`app/${step.name}`]; }
  const pythonFlags = ['-u', ...(config('python').optimize === '1' ? ['-O'] : config('python').optimize === '2' ? ['-OO'] : []), ...(config('python').warnings !== 'default' ? ['-W', config('python').warnings] : [])];
  const nodeFlags = [...(config('javascript').strict ? ['--use-strict'] : []), ...(config('javascript').warnings ? [] : ['--no-warnings'])];
  const bashFlags = ['--noprofile', '--norc', ...(config('bash').errexit ? ['-e'] : []), ...(config('bash').nounset ? ['-u'] : []), ...(config('bash').pipefail ? ['-o', 'pipefail'] : [])];
  const commandOf = step => {
    const number = numberOf(step), name = nameOf(step);
    switch (step.language) {
      case 'python': return ['python', ...pythonFlags, name];
      case 'javascript': return ['node', ...nodeFlags, name];
      case 'bash': return ['bash', ...bashFlags, name];
      case 'java': {
        const { heapMiB, assertions, preview, dependencies } = config('java');
        return ['java', `-Xmx${heapMiB}m`, '-XX:+UseSerialGC', ...(preview ? ['--enable-preview'] : []), ...(assertions ? ['-ea'] : []), '-cp', `${CLASSES}/${number}:${CLASSES}/shared${dependencies.length ? `:${RUNNER_DIRECTORY}/libraries/*` : ''}`, javaClass(step.code)?.main || 'Main'];
      }
      default: return [`${BINARIES}/${number}`];
    }
  };
  const alone = plan.steps.length === 1 && !plan.steps[0].given;
  if (!alone) {
    const kindOf = step => (['python', 'bash'].includes(step.language) || (step.language === 'javascript' && !nameOf(step).endsWith('.mjs')) ? step.language : 'program'), kinds = plan.steps.map(kindOf);
    const lines = [`NAME=(${plan.steps.map(step => quote(step.name)).join(' ')})`, `KIND=(${kinds.join(' ')})`, `SOURCE=(${plan.steps.map(step => quote(`/app/${nameOf(step)}`)).join(' ')})`,
      `INPUT=(${plan.steps.map(step => (step.given ? 1 : 0)).join(' ')})`, `CAPTURE=(${plan.steps.map(step => (step.captured ? 1 : 0)).join(' ')})`];
    for (const [index, step] of plan.steps.entries()) {
      if (step.given) lines.push(`input_${index}() {`, ...step.inputs.map(input => `  ${input.text !== undefined ? `constant ${quote(input.text)}`
        : input.value ? words(['from_value', `${input.from}`, input.value.type, `${input.value.min ?? 0}`, `${input.value.max ?? 0}`, ...input.value.options]) : `from_step ${input.from}`} || return 1`), '  return 0', '}');
      if (kinds[index] === 'program') lines.push(`program_${index}() { exec ${words(commandOf(step))}; }`);
    }
    const workers = { python: ['python', ...pythonFlags, `${RUNNER_DIRECTORY}/worker.py`], javascript: ['node', ...nodeFlags, `${RUNNER_DIRECTORY}/worker.cjs`], bash: ['bash', ...bashFlags, `${RUNNER_DIRECTORY}/worker.sh`] };
    const sources = { python: ['worker.py', PYTHON_WORKER], javascript: ['worker.cjs', JAVASCRIPT_WORKER], bash: ['worker.sh', BASH_WORKER] };
    for (const kind of new Set(kinds)) if (kind !== 'program') { lines.push(`worker_${kind}() { exec ${words(workers[kind])} "$@"; }`); files[`agora/${sources[kind][0]}`] = sources[kind][1]; }
    files['agora/plan.sh'] = `${lines.join('\n')}\n`;
    files['agora/run'] = RUN;
  }

  // --- The image itself ---
  const checks = [];
  const scripts = language => plan.entries.filter(entry => entry.language === language && ['step', 'file'].includes(entry.role)).map(entry => (entry.role === 'step' ? nameOf(entry) : entry.name));
  if (languages.has('python')) { files['check/check.py'] = PYTHON_CHECK; checks.push(words(['python', '/tmp/check/check.py', ...scripts('python')])); }
  if (languages.has('javascript')) { files['check/check.cjs'] = JAVASCRIPT_CHECK; checks.push(words(['node', '/tmp/check/check.cjs', ...scripts('javascript')])); }
  for (const name of languages.has('bash') ? scripts('bash') : []) checks.push(words(['bash', '-n', name]));
  const copied = folder => Object.keys(files).some(path => path.startsWith(`${folder}/`));
  const lines = [
    `# ${plan.steps.map((step, index) => `${index + 1}. ${step.name}`).join('  ')}`,
    ...stages.map(({ name }) => `#${name}#`), ...build,
    `FROM ${base}`, 'WORKDIR /app', `ENV LANG=C.UTF-8${python ? ' PYTHONUNBUFFERED=1' : ''}`,
    ...(addNode ? [`COPY --from=${nodeImage} /usr/local/bin/node /usr/local/bin/node`] : []), ...final,
    ...(copied('app') ? ['COPY app/ ./'] : []), ...(copied('agora') ? [`COPY agora/ ${RUNNER_DIRECTORY}/`] : []),
    ...(checks.length ? [...(copied('check') ? ['COPY check/ /tmp/check/'] : []), `RUN ${[...checks, ...(copied('check') ? ['rm -rf /tmp/check'] : [])].join(' && ')}`] : []),
    `CMD ${JSON.stringify(alone ? commandOf(plan.steps[0]) : ['bash', `${RUNNER_DIRECTORY}/run`])}`,
  ];
  return { dockerfile: `${lines.join('\n')}\n`, files, stages };
}

/** What the VM is asked for: each stage is an image of its own, named after its contents. */
export async function buildSpec({ dockerfile, files, stages }) {
  const requires = [];
  let text = dockerfile;
  for (const stage of stages) {
    requires.push({ dockerfile: stage.dockerfile, ...(Object.keys(stage.files).length ? { files: stage.files } : {}) });
    text = text.replace(`#${stage.name}#`, `FROM ${await dockerfileReference(stage)} AS ${stage.name}`);
  }
  return { source: 'dockerfile', dockerfile: text, files, ...(requires.length ? { requires } : {}) };
}

/** The same build in one Dockerfile and one folder, for `docker build` anywhere. */
export function portableBuild({ dockerfile, files, stages }) {
  const all = { ...files };
  let text = dockerfile;
  for (const stage of stages) {
    Object.assign(all, Object.fromEntries(Object.entries(stage.files).map(([path, code]) => [`${stage.name}/${path}`, code])));
    const own = stage.dockerfile.trimEnd().replace(/^FROM (\S+)/, `FROM $1 AS ${stage.name}`).replace(/^COPY (?!--from)(\S+) /gm, `COPY ${stage.name}/$1 `);
    text = text.replace(`#${stage.name}#`, () => own);
  }
  return { Dockerfile: text, ...all };
}
