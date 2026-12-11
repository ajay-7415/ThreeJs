// @ts-check
/**
 * CYBERDRIVE 2099 — Tiny DOM builder for the career UI.
 * Text goes through textContent (never innerHTML), so names and comm lines
 * can never inject markup.
 */

/**
 * @typedef {Record<string, string|number|boolean|null|undefined>} Attrs
 * Keys are attribute names; `class` and `text` are shortcuts; false/null/undefined skip the attribute.
 */

/**
 * Create an element.
 * @param {Document} doc
 * @param {string} tag
 * @param {Attrs} [attrs]
 * @param {Array<Node|string|null|undefined|false>} [children]
 * @returns {HTMLElement}
 */
export function h(doc, tag, attrs = {}, children = []) {
  const el = doc.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'text') el.textContent = String(value);
    else if (key === 'class') el.className = String(value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
  }
  return el;
}

/**
 * A focusable button for the hub. Disabled actions stay focusable
 * (aria-disabled) so keyboard and screen-reader users can still read why.
 * @param {Document} doc
 * @param {string} label
 * @param {{ action: string, id?: string, focusKey: string, disabled?: boolean, variant?: string, describedBy?: string, ariaLabel?: string }} opts
 * @returns {HTMLElement}
 */
export function actionButton(doc, label, opts) {
  return h(doc, 'button', {
    type: 'button',
    class: `cyber-btn career-btn ${opts.variant || ''}`.trim(),
    'data-action': opts.action,
    'data-id': opts.id,
    'data-focus-key': opts.focusKey,
    'data-nav': true,
    'aria-disabled': opts.disabled ? 'true' : null,
    'aria-describedby': opts.describedBy,
    'aria-label': opts.ariaLabel,
    text: label
  });
}

/**
 * A labelled region of the hub.
 * @param {Document} doc
 * @param {string} id
 * @param {string} title
 * @param {Array<Node|string|null|undefined|false>} children
 * @returns {HTMLElement}
 */
export function panel(doc, id, title, children) {
  return h(doc, 'section', { class: 'glass-card career-panel', id: `career-${id}`, 'aria-labelledby': `career-${id}-title`, 'data-section': id }, [
    h(doc, 'h2', { class: 'career-panel-title', id: `career-${id}-title`, text: title }),
    ...children
  ]);
}

/**
 * Accessible progress bar.
 * @param {Document} doc
 * @param {number} value
 * @param {number} max
 * @param {string} label
 * @returns {HTMLElement}
 */
export function progressBar(doc, value, max, label) {
  const pct = max > 0 ? Math.round((Math.min(value, max) / max) * 100) : 0;
  const fill = h(doc, 'div', { class: 'career-progress-fill' });
  fill.style.width = `${pct}%`;
  return h(doc, 'div', {
    class: 'career-progress',
    role: 'progressbar',
    'aria-valuemin': 0,
    'aria-valuemax': max,
    'aria-valuenow': Math.min(value, max),
    'aria-label': label
  }, [fill]);
}
