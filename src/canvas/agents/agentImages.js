import { isAgentInputItem, readAgentEdgeConfig, readAgentInputConfig } from './agentCanvasModel.js';

// The broker rejects runtime requests over 800 KB, so every image a turn carries
// shares one base64 budget that leaves room for the prompt text.
export const MAX_AGENT_IMAGES = 4;
export const AGENT_IMAGE_BASE64_BUDGET = 560_000;
export const AGENT_IMAGE_MAX_EDGE = 1280;
export const AGENT_IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const MIN_IMAGE_EDGE = 320;

function imageAttachmentUrl(att) {
  if (att?.formatType !== 'image') return '';
  return typeof att.url === 'string' ? att.url.trim() : '';
}

function canvasImageUrl(item) {
  if (item?.kind !== 'image') return '';
  return String(item.src || item.url || '').trim();
}

function incomingSourceIds(items, targetId) {
  const ids = [];
  for (const edge of Object.values(items || {})) {
    if (edge?.kind !== 'connector' || String(edge.to) !== targetId) continue;
    if (!readAgentEdgeConfig(edge).enabled) continue;
    const from = String(edge.from);
    if (items[from]) ids.push(from);
  }
  return ids;
}

/**
 * Images an agent turn should see: image attachments of connected input objects,
 * image objects connected to those inputs, and image objects connected directly.
 * Returns references only; the page turns them into bytes just before sending.
 */
export function collectAgentImageRefs(items = {}, sourceIds = []) {
  const refs = [];
  const seenUrls = new Set();
  const visited = new Set();
  const push = (key, name, url) => {
    if (!url || seenUrls.has(url) || refs.length >= MAX_AGENT_IMAGES) return;
    seenUrls.add(url);
    refs.push({ key, name: String(name || '이미지').slice(0, 160), url });
  };
  const visit = (rawId, depth) => {
    const id = String(rawId || '');
    const item = items[id];
    if (!id || !item || visited.has(id)) return;
    visited.add(id);
    const directUrl = canvasImageUrl(item);
    if (directUrl) {
      push(id, item.title || item.filename || '이미지', directUrl);
      return;
    }
    if (!isAgentInputItem(item)) return;
    for (const att of readAgentInputConfig(item).attachments) {
      push(`${id}:${att.id}`, att.name, imageAttachmentUrl(att));
    }
    if (depth < 1) {
      for (const from of incomingSourceIds(items, id)) visit(from, depth + 1);
    }
  };
  for (const id of sourceIds) visit(id, 0);
  return refs;
}

export function imageSourceIds(...entryLists) {
  const ids = [];
  for (const list of entryLists) {
    for (const entry of list || []) {
      const id = String(entry?.sourceId || entry?.otherId || '');
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error || new Error('이미지를 읽지 못했습니다.'));
    reader.readAsDataURL(blob);
  });
}

function drawToJpeg(bitmap, edge, quality) {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  // JPEG has no alpha; transparent pixels would otherwise turn black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('이미지를 변환하지 못했습니다.'))), 'image/jpeg', quality);
  });
}

/** Re-encodes an image blob as JPEG whose base64 form fits `budget` characters. */
export async function encodeAgentImage(blob, budget) {
  const bitmap = await createImageBitmap(blob);
  try {
    let edge = Math.min(AGENT_IMAGE_MAX_EDGE, Math.max(bitmap.width, bitmap.height));
    let quality = 0.86;
    for (;;) {
      const encoded = await drawToJpeg(bitmap, edge, quality);
      if (Math.ceil(encoded.size / 3) * 4 <= budget) {
        return { media_type: 'image/jpeg', data: await blobToBase64(encoded), preview: URL.createObjectURL(encoded) };
      }
      if (quality > 0.5) quality -= 0.14;
      else if (edge > MIN_IMAGE_EDGE) {
        edge = Math.max(MIN_IMAGE_EDGE, Math.round(edge * 0.72));
        quality = 0.8;
      } else {
        throw new Error('이미지를 전송 가능한 크기로 줄이지 못했습니다.');
      }
    }
  } finally {
    bitmap.close?.();
  }
}

/**
 * Loads and encodes image references for one agent request. Images that cannot
 * be read are reported instead of failing the whole turn.
 */
export async function prepareAgentImages(refs = [], loadBlob) {
  const list = refs.slice(0, MAX_AGENT_IMAGES);
  if (!list.length) return { images: [], previews: [], failed: [] };
  const budget = Math.floor(AGENT_IMAGE_BASE64_BUDGET / list.length);
  const images = [];
  const previews = [];
  const failed = [];
  for (const ref of list) {
    try {
      const blob = await loadBlob(ref.url);
      if (!blob || !String(blob.type || '').startsWith('image/')) throw new Error('이미지 형식이 아닙니다.');
      const { preview, ...image } = await encodeAgentImage(blob, budget);
      images.push({ name: ref.name, ...image });
      previews.push({ name: ref.name, url: preview });
    } catch {
      failed.push(ref.name);
    }
  }
  return { images, previews, failed };
}

/** Prompt lines that tell the model which images come with the turn. */
export function describeAgentImages(images = [], failed = []) {
  const lines = [];
  if (images.length) {
    lines.push(`## [첨부 이미지]\n이 요청에는 이미지 ${images.length}개가 함께 제공됩니다. 순서대로: ${images.map((img, idx) => `${idx + 1}. ${img.name}`).join(', ')}`);
  }
  if (failed.length) {
    lines.push(`(다음 이미지는 불러오지 못해 전달되지 않았습니다: ${failed.join(', ')})`);
  }
  return lines.join('\n');
}

// Broker and C++ both cap an agent message at 24,000 UTF-8 bytes.
const MAX_MESSAGE_BYTES = 23_800;

/** Puts the image note ahead of the prompt, trimming the prompt if needed. */
export function withImageNote(message, note) {
  const text = String(message || '');
  if (!note) return text;
  const encoder = new TextEncoder();
  const head = `${note}\n\n`;
  const room = MAX_MESSAGE_BYTES - encoder.encode(head).length;
  let body = text;
  while (body && encoder.encode(body).length > room) {
    body = body.slice(0, Math.max(0, body.length - Math.max(16, Math.ceil((encoder.encode(body).length - room) / 3))));
  }
  return head + body;
}
