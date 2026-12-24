/**
 * Adds a Content-Security-Policy to index.html in production builds. The dev server is left
 * alone: it needs inline scripts and a WebSocket for hot reload.
 *
 * What the game loads, and so what the policy allows:
 *   - its own scripts, styles and (through the preload fallback of older browsers) fetches
 *   - Google Fonts: the style sheet and the font files
 *   - inline styles: style attributes in index.html and in generated markup
 *   - the icon, a data: image
 *   - the leaderboard server, only when the build has one
 * Sound and textures are made by code, and there are no workers, frames, forms or blob: files.
 * A new kind of asset needs a new entry here.
 */

const CHARSET = /<meta charset="UTF-8"\s*\/?>/i;

/** @param {string|undefined} leaderboardUrl VITE_LEADERBOARD_URL at build time */
export function contentSecurityPolicy(leaderboardUrl) {
  const connect = ["'self'"];
  const address = (leaderboardUrl || '').trim();
  if (address) {
    const url = URL.canParse(address) ? new URL(address) : null;
    if (!url || !/^https?:$/.test(url.protocol)) throw new Error(`VITE_LEADERBOARD_URL must be a full http(s) address, got "${address}"`);
    connect.push(url.origin);
  }
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ');
}

/** @returns {import('vite').Plugin} */
export function cspPlugin() {
  let policy = '';
  return {
    name: 'content-security-policy',
    apply: 'build',
    configResolved(config) {
      policy = contentSecurityPolicy(config.env.VITE_LEADERBOARD_URL);
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // Right after the charset, which must stay near the top, and before anything is loaded.
        if (!CHARSET.test(html)) throw new Error('index.html has no charset tag to put the Content-Security-Policy after');
        return html.replace(CHARSET, (tag) => `${tag}\n  <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      }
    }
  };
}
