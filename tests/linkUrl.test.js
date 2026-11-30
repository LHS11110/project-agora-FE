import test from 'node:test';
import assert from 'node:assert/strict';
import { canEditLinkUrl, retargetLink } from '../src/canvas/media/linkUrl.js';

const web = { kind: 'link', url: 'https://example.com/', mediaType: 'link', embedUrl: '', x: 1, y: 2, width: 0.3, height: 0.15 };

test('only shared-URL link objects expose URL editing', () => {
  assert.equal(canEditLinkUrl(web), true);
  assert.equal(canEditLinkUrl({ ...web, mediaType: 'youtube' }), true);
  assert.equal(canEditLinkUrl({ ...web, mediaType: 'video', filename: 'clip.mp4' }), false);
  assert.equal(canEditLinkUrl({ ...web, mediaType: 'gif' }), false);
  assert.equal(canEditLinkUrl({ kind: 'image' }), false);
});

test('retargeting keeps geometry and switches media type with the address', () => {
  const next = retargetLink(web, 'youtu.be/dQw4w9WgXcQ');
  assert.equal(next.mediaType, 'youtube');
  assert.equal(next.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.deepEqual([next.x, next.y, next.width, next.height], [1, 2, 0.3, 0.15]);
  assert.equal('defaultTitle' in next, false);
  const back = retargetLink(next, 'https://example.org/docs');
  assert.deepEqual([back.mediaType, back.url, back.embedUrl], ['link', 'https://example.org/docs', '']);
});

test('video playback state resets for a new video and is dropped for non-video addresses', () => {
  const video = { ...web, url: 'https://cdn.example.com/a.mp4', mediaType: 'video', mediaLoop: true, mediaState: { paused: false, time: 40, updatedAt: 1 } };
  const nextVideo = retargetLink(video, 'https://cdn.example.com/b.webm', 500);
  assert.deepEqual(nextVideo.mediaState, { paused: true, time: 0, updatedAt: 500, actor: 'initial' });
  assert.equal(nextVideo.mediaLoop, false);
  const page = retargetLink(video, 'https://example.com/');
  assert.equal('mediaState' in page, false);
  assert.equal('mediaLoop' in page, false);
});

test('default titles follow the new address but custom titles are kept', () => {
  assert.equal(retargetLink({ ...web, title: 'example.com' }, 'https://www.wikipedia.org/').title, 'wikipedia.org');
  assert.equal(retargetLink({ ...web, title: '팀 자료' }, 'https://www.wikipedia.org/').title, '팀 자료');
});

test('invalid or unchanged addresses do not produce a new item', () => {
  assert.equal(retargetLink(web, 'http://example.com'), null);
  assert.equal(retargetLink(web, 'javascript:alert(1)'), null);
  assert.equal(retargetLink(web, '   '), null);
  assert.equal(retargetLink(web, 'example.com'), web);
});
