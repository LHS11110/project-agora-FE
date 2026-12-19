import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYoutube } from '../src/media/youtube.js';

test('YouTube links accept exact hosts, shorts, start times and reject lookalikes', () => {
  for (const url of [
    'https://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://m.youtube.com/shorts/dQw4w9WgXcQ',
  ]) {
    assert.equal(parseYoutube(url).id, 'dQw4w9WgXcQ');
  }
  assert.equal(parseYoutube('https://youtu.be/dQw4w9WgXcQ?t=1h2m3s').start, 3723);
  for (const url of [
    'javascript:alert(1)',
    'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=invalid',
    'https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf',
  ]) {
    assert.equal(parseYoutube(url), null);
  }
});
