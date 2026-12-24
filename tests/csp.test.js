/** The production page only allows what the game loads; the dev server gets no policy. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { contentSecurityPolicy, cspPlugin } from '../scripts/csp-plugin.mjs';

const directive = (policy, name) => policy.split('; ').find((d) => d.startsWith(`${name} `));

function build(html, env = {}) {
  const plugin = cspPlugin();
  plugin.configResolved({ env });
  return plugin.transformIndexHtml.handler(html);
}

describe('Content-Security-Policy', () => {
  it('allows the leaderboard only when the build has one', () => {
    expect(directive(contentSecurityPolicy(undefined), 'connect-src')).toBe("connect-src 'self'");
    expect(directive(contentSecurityPolicy(' '), 'connect-src')).toBe("connect-src 'self'");
    expect(directive(contentSecurityPolicy('https://times.test:8443/api/'), 'connect-src')).toBe("connect-src 'self' https://times.test:8443");
    expect(() => contentSecurityPolicy('times.test')).toThrow('VITE_LEADERBOARD_URL');
    expect(() => contentSecurityPolicy('javascript:alert(1)')).toThrow('VITE_LEADERBOARD_URL');
  });

  it('never allows inline or evaluated scripts', () => {
    expect(directive(contentSecurityPolicy(''), 'script-src')).toBe("script-src 'self'");
  });

  it('comes before everything the page loads, and only in a build', () => {
    expect(cspPlugin().apply).toBe('build');
    const html = build(readFileSync('index.html', 'utf8'));
    const at = html.indexOf('http-equiv="Content-Security-Policy"');
    expect(at).toBeGreaterThan(html.indexOf('charset'));
    expect(at).toBeLessThan(html.indexOf('<link'));
    expect(() => build('<head></head>')).toThrow('charset');
  });

  it('covers every address and script in index.html', () => {
    const html = readFileSync('index.html', 'utf8');
    const policy = contentSecurityPolicy('');
    for (const [, origin] of html.matchAll(/href="(https:\/\/[^/"]+)/g)) expect(policy).toContain(origin);
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
    expect(html).not.toMatch(/<[^>]+\son[a-z]+="/);
  });
});
