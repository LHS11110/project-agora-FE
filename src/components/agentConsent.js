import { ui } from '../i18n/locale.js';

import { api } from '../api/client.js';

const endpoint = '/api/users/agent-terms';

function validateTerms(terms) {
  if (!terms || typeof terms.version !== 'string' || !terms.version.trim()
      || typeof terms.body !== 'string' || !terms.body.trim() || typeof terms.accepted !== 'boolean') {
    throw new Error(ui('에이전트 약관 상태를 확인하지 못했습니다.'));
  }
  return terms;
}

export async function loadAgentTerms(token) {
  return validateTerms(await api(endpoint, { token }));
}

export async function saveAgentDecision(token, version, accepted) {
  const terms = validateTerms(await api(endpoint, {
    method: 'PUT', token,
    body: { version, accepted },
  }));
  if (terms.version !== version) throw new Error(ui('에이전트 약관 상태를 확인하지 못했습니다.'));
  return terms;
}

export async function requireAgentConsent(token, operation) {
  if (operation !== 'run') return;
  const terms = await loadAgentTerms(token);
  if (terms.accepted) return terms.version;
  const error = new Error(ui('Agora AI 에이전트 이용약관에 동의한 뒤 사용해주세요.'));
  error.code = 'AGENT_CONSENT_REQUIRED';
  throw error;
}

// Graph prompts may include data from connected canvas objects. Review exactly
// what will be sent before each model request, including subsequent graph steps.
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function reviewTheme() {
  return document.querySelector('.canvas-app-page[data-theme="dark"]') ? 'dark' : 'light';
}

function buildReviewDialog(message, { images = [], failed = [] }) {
  const dialog = element('dialog', 'agent-review-dialog');
  dialog.dataset.theme = reviewTheme();
  const form = element('form', 'agent-review-card');
  form.method = 'dialog';

  const header = element('header', 'agent-review-header');
  const mark = element('span', 'agent-review-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5c0 4.4 3 8.4 7 10 4-1.6 7-5.6 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>';
  const heading = element('div', 'agent-review-heading');
  const title = element('h2', '', ui('AI 에이전트에 보낼 내용 확인'));
  title.id = `agent-review-title-${Math.random().toString(36).slice(2, 8)}`;
  dialog.setAttribute('aria-labelledby', title.id);
  const meta = element('p', 'agent-review-meta', images.length
    ? ui('프롬프트 {count}자 · 이미지 {index}개', { count: message.length.toLocaleString(), index: images.length })
    : ui('프롬프트 {count}자', { count: message.length.toLocaleString() }));
  heading.append(title, meta);
  header.append(mark, heading);

  const notice = element('p', 'agent-review-notice', ui('전송할 권한이 있는 내용만 보내세요. 개인정보나 기밀정보가 포함된 경우 취소하세요.'));
  const body = element('div', 'agent-review-body');

  if (images.length || failed.length) {
    const section = element('section', 'agent-review-section');
    section.append(element('h3', '', ui('첨부 이미지')));
    const grid = element('div', 'agent-review-images');
    for (const image of images) {
      const figure = element('figure');
      const img = element('img');
      img.src = image.url;
      img.alt = image.name;
      figure.append(img, element('figcaption', '', image.name));
      grid.append(figure);
    }
    if (images.length) section.append(grid);
    if (failed.length) {
      section.append(element('p', 'agent-review-warning', ui('불러오지 못해 제외된 이미지: {label}', { label: failed.join(', ') })));
    }
    body.append(section);
  }

  const promptSection = element('section', 'agent-review-section');
  promptSection.append(element('h3', '', ui('프롬프트')));
  const preview = element('pre', 'agent-review-prompt', message);
  preview.tabIndex = 0;
  preview.setAttribute('aria-label', ui('프롬프트'));
  promptSection.append(preview);
  body.append(promptSection);

  const actions = element('footer', 'agent-review-actions');
  const cancel = element('button', 'agent-review-cancel', ui('취소'));
  cancel.value = 'cancel';
  cancel.autofocus = true;
  const send = element('button', 'agent-review-send', ui('전송'));
  send.value = 'send';
  actions.append(cancel, send);

  form.append(header, notice, body, actions);
  dialog.append(form);
  return dialog;
}

let pendingReview = Promise.resolve();
export function reviewAgentPrompt(message, signal, attachments = {}) {
  const review = pendingReview.then(() => new Promise(resolve => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const dialog = buildReviewDialog(String(message || ''), attachments);
    document.body.append(dialog);
    const abort = () => dialog.close();
    signal?.addEventListener('abort', abort, { once: true });
    // Clicking the dimmed backdrop cancels, like the Escape key.
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close('cancel'); });
    dialog.addEventListener('close', () => {
      signal?.removeEventListener('abort', abort);
      const approved = dialog.returnValue === 'send';
      dialog.remove();
      resolve(approved);
    }, { once: true });
    dialog.showModal();
  }));
  pendingReview = review.catch(() => false);
  return review;
}
