/** What a visitor, a search engine and a link preview read before the game starts. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const html = readFileSync('index.html', 'utf8');
const name = readFileSync('README.md', 'utf8').match(/^# (.+?)\r?$/m)[1];
const meta = (key) => html.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`))?.[1];

describe('page head', () => {
  it('uses the name from the README everywhere', () => {
    expect(html).toContain(`<title>${name}</title>`);
    for (const key of ['og:title', 'og:site_name', 'twitter:title']) expect(meta(key)).toBe(name);
  });

  it('describes the game once and promises no frame rate', () => {
    expect(meta('description')).toContain('racing game');
    expect(meta('description')).not.toMatch(/fps|flight/i);
    expect(meta('og:description')).toBe(meta('description'));
    expect(meta('twitter:description')).toBe(meta('description'));
  });

  it('says that JavaScript is needed', () => {
    expect(html.match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1]).toContain('Turn JavaScript on');
  });
});
