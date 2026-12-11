export const LINUX_USERNAME_RE = /^[a-z][a-z0-9_-]{1,31}$/;

export const RESERVED_USERNAMES = new Set([
  'root', 'daemon', 'bin', 'sys', 'sync', 'games', 'man', 'lp', 'mail',
  'news', 'uucp', 'proxy', 'www-data', 'backup', 'list', 'irc', 'gnats',
  'nobody', '_apt', 'systemd-network', 'systemd-resolve', 'messagebus',
  'agora', 'workspace', 'sudo', 'admin', 'administrator', 'wheel',
  'operator', 'guest', 'runner',
]);

export const ALLOWED_SHELLS = ['/bin/bash', '/bin/sh'];
export const ALLOWED_START_DIRS = ['workspace', 'home'];
export const ALLOWED_PROMPT_MODES = ['username', 'displayName'];

const INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's',
  'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];
const MEDIALS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa',
  'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
];
const FINALS = [
  '', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k',
  'm', 'p', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't',
  't', 'ng', 't', 't', 'k', 't', 'p', 't',
];

export function romanizeKorean(text) {
  let out = '';
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const offset = code - 0xac00;
      const initial = Math.floor(offset / 588);
      const medial = Math.floor((offset % 588) / 28);
      const final = offset % 28;
      out += INITIALS[initial] + MEDIALS[medial] + FINALS[final];
    } else {
      out += ch;
    }
  }
  return out;
}

export function suggestLinuxUsername(nickname, userId) {
  const roman = romanizeKorean(nickname).toLowerCase();
  let slug = roman.replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '');
  slug = slug.replace(/^[^a-z]+/, '').slice(0, 32);
  if (slug.length < 2 || RESERVED_USERNAMES.has(slug) || !LINUX_USERNAME_RE.test(slug)) {
    const num = Number(userId) > 0 ? Math.trunc(Number(userId)) : 1;
    return `user${num}`;
  }
  return slug;
}

export function validateTerminalAccountForm(form, { isNew = true } = {}) {
  const errors = {};
  const username = String(form?.username || '').trim().toLowerCase();
  if (!LINUX_USERNAME_RE.test(username) || RESERVED_USERNAMES.has(username)) {
    errors.username = '계정명은 영문 소문자로 시작하는 2~32자의 영문·숫자·밑줄·하이픈이어야 합니다.';
  }

  const password = String(form?.password ?? '');
  const confirmPassword = String(form?.confirmPassword ?? '');
  if (isNew || password.length > 0) {
    if (password.length < 4 || password.length > 128 || /[\x00\r\n]/.test(password)) {
      errors.password = '비밀번호는 4~128자이며 줄바꿈이나 제어 문자를 포함할 수 없습니다.';
    } else if (password !== confirmPassword) {
      errors.confirmPassword = '비밀번호 확인이 일치하지 않습니다.';
    }
  }

  const displayName = String(form?.displayName ?? '').replace(/[:,]/g, '').trim();
  if (displayName.length > 64) {
    errors.displayName = '표시 이름은 64자 이하여야 합니다.';
  }

  const shell = ALLOWED_SHELLS.includes(form?.shell) ? form.shell : '/bin/bash';
  const startDir = ALLOWED_START_DIRS.includes(form?.startDir) ? form.startDir : 'workspace';
  const promptMode = ALLOWED_PROMPT_MODES.includes(form?.promptMode) ? form.promptMode : 'username';

  const valid = Object.keys(errors).length === 0;
  const payload = {
    username,
    displayName,
    shell,
    startDir,
    promptMode,
  };
  if (password.length > 0) {
    payload.password = password;
  }

  return { valid, errors, payload };
}
