// Run: node --experimental-strip-types --test lib/youtube.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { youtubeEmbed } from './youtube.ts';

test('youtube links become privacy-mode embeds; anything else is rejected', () => {
  const e = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0';
  for (const l of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    ' https://m.youtube.com/watch?v=dQw4w9WgXcQ ',
  ]) assert.equal(youtubeEmbed(l), e, l);
  for (const l of [undefined, '', 'not a url', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=short'])
    assert.equal(youtubeEmbed(l), null, String(l));
});
