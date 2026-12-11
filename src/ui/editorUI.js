// @ts-check
/**
 * CYBERDRIVE 2099 — Track editor screen (GameState.TRACK_EDITOR).
 *
 * A full-screen DOM overlay around the 2D plan view:
 *  - drag control points, double-click the road to add one, slide features along the road
 *  - place features from the palette, edit the selection in the inspector
 *  - live validation list (click an issue to jump to it) and track stats
 *  - local library (save / load / delete), share codes and JSON import/export
 *  - test drive: hands a validated closed loop to the game as a Time Trial
 *
 * Everything is keyboard reachable (see SHORTCUTS); text is set via textContent only.
 * The document survives leaving the screen, and a draft is kept in storage so a
 * reload or a test drive never loses work.
 */

import './editor.css';
import { GameState } from '../core/state.js';
import { h } from './careerDom.js';
import { EditorDocument } from '../editor/editorDocument.js';
import { PlanView, drawProfile, FEATURE_COLORS } from '../editor/planView.js';
import { FEATURE_PALETTE } from '../editor/featurePalette.js';
import { FEATURE_TYPES, WEATHER_IDS, PALETTE_COUNT, LIMITS } from '../editor/trackSchema.js';
import { TrackLibrary } from '../editor/trackLibrary.js';
import { encodeTrack, decodeTrack, exportTrackJson, importTrackJson } from '../editor/trackCodec.js';
import { CONFIG } from '../config/constants.js';

/** @typedef {import('../editor/trackSchema.js').TrackDef} TrackDef */
/** @typedef {import('../editor/trackSchema.js').FeatureType} FeatureType */
/** @typedef {import('../core/lifecycle.js').Lifetime} Lifetime */
/** @typedef {{ getItem(k: string): string|null, setItem(k: string, v: string): void, removeItem?(k: string): void }} StorageLike */

export const DRAFT_KEY = 'cyberdrive_editor_draft';
const DRAFT_DELAY = 1.0; // seconds after the last edit
const VALIDATE_DELAY = 0.15;
const CONFIRM_WINDOW_MS = 3000;
const RAD2DEG = 180 / Math.PI;

export const SHORTCUTS = Object.freeze([
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
  ['Ctrl+S', 'Save to library'],
  ['Arrows', 'Move selected point 1 m (Shift: 10 m)'],
  ['PgUp / PgDn', 'Raise / lower selected point'],
  ['[ / ]', 'Previous / next point'],
  ['I', 'Insert point after selection'],
  ['Delete', 'Delete selection'],
  ['1–6', 'Place a feature'],
  ['F', 'Fit track to view'],
  ['T', 'Test drive'],
  ['Esc', 'Cancel / close / leave']
]);

/**
 * Track editor screen. Owns DOM and input; all edits go through the EditorDocument.
 */
export class TrackEditorView {
  /**
   * @param {{
   *   doc: EditorDocument,
   *   library: TrackLibrary,
   *   document?: Document,
   *   storage?: StorageLike|null,
   *   onTestDrive?: (def: TrackDef) => (void | { ok: boolean, error?: string }),
   *   onExit?: () => void,
   *   clipboard?: { writeText(text: string): Promise<void> } | null,
   *   pixelRatio?: number
   * }} opts
   */
  constructor(opts) {
    this.doc = opts.doc;
    this.library = opts.library;
    this.document = opts.document || globalThis.document;
    this.storage = opts.storage === undefined ? safeLocalStorage() : opts.storage;
    this.onTestDrive = opts.onTestDrive || (() => {});
    this.onExit = opts.onExit || (() => {});
    this.clipboard = opts.clipboard === undefined ? (globalThis.navigator?.clipboard || null) : opts.clipboard;
    this.pixelRatio = opts.pixelRatio ?? (globalThis.devicePixelRatio || 1);

    /** @type {HTMLElement|null} */
    this.root = null;
    /** @type {PlanView|null} */
    this.view = null;
    /** @type {FeatureType|null} */
    this.placing = null;
    this.hoverPoint = -1;
    /** @type {null | { kind: 'point'|'feature'|'pan', index: number, x: number, y: number, moved: boolean, grabS?: number, startS?: number, endS?: number }} */
    this.drag = null;
    this._redraw = true;
    this._validateIn = 0;
    this._draftIn = -1;
    this._issuesRevision = -1;
    this._inspectorKey = '';
    /** @type {Map<HTMLElement, number>} */
    this._armed = new Map();
    this._exitArmedAt = 0;
    /** @type {Record<string, HTMLElement>} */
    this.el = {};
    /** @type {(() => void) | null} */
    this._unsubscribe = null;
    /** @type {HTMLElement|null} element to refocus when a dialog closes */
    this._returnFocus = null;
  }

  // --- mounting ---------------------------------------------------------------

  /**
   * @param {HTMLElement} parent
   * @param {Lifetime} lifetime
   */
  mount(parent, lifetime) {
    const d = this.document;
    const el = this.el;
    const btn = (/** @type {string} */ action, /** @type {string} */ label, /** @type {string} */ title, cls = '') =>
      h(d, 'button', { type: 'button', class: `te-btn ${cls}`.trim(), 'data-action': action, title, text: label });

    el.status = h(d, 'div', { class: 'te-status', role: 'status', 'aria-live': 'polite' });
    el.badge = h(d, 'span', { class: 'te-badge', 'aria-live': 'polite' });
    el.title = h(d, 'span', { class: 'te-title' });
    el.undo = btn('undo', 'UNDO', 'Undo (Ctrl+Z)');
    el.redo = btn('redo', 'REDO', 'Redo (Ctrl+Y)');
    el.drive = btn('test-drive', 'TEST DRIVE ▶', 'Race this track as a Time Trial (T)', 'te-primary');

    const toolbar = h(d, 'header', { class: 'te-toolbar' }, [
      h(d, 'h2', { class: 'te-heading', text: 'TRACK EDITOR' }),
      el.title,
      el.badge,
      h(d, 'div', { class: 'te-toolbar-group', role: 'toolbar', 'aria-label': 'Editor actions' }, [
        btn('new', 'NEW', 'Start a new track'),
        btn('library', 'LIBRARY', 'Saved tracks'),
        btn('save', 'SAVE', 'Save to library (Ctrl+S)'),
        btn('share', 'SHARE / IMPORT', 'Share codes and JSON'),
        el.undo,
        el.redo,
        btn('fit', 'FIT', 'Fit the track to the view (F)'),
        btn('help', '?', 'Keyboard shortcuts'),
        el.drive,
        btn('exit', 'EXIT', 'Back to the hangar (Esc)')
      ])
    ]);

    el.canvas = h(d, 'canvas', {
      class: 'te-canvas',
      tabindex: 0,
      role: 'img',
      'aria-label': 'Track plan. Drag points to shape the road; double-click the road to add a point. Use the keyboard shortcuts to edit the selection.'
    });
    el.profile = h(d, 'canvas', { class: 'te-profile', 'aria-hidden': 'true' });
    const stage = h(d, 'div', { class: 'te-stage' }, [el.canvas, el.profile]);

    el.side = h(d, 'aside', { class: 'te-side', 'aria-label': 'Track properties' }, [
      this._buildSettings(),
      this._buildPalette(),
      h(d, 'section', { class: 'te-section' }, [
        h(d, 'h3', { text: 'SELECTION' }),
        (el.inspector = h(d, 'div', { class: 'te-inspector' }))
      ]),
      h(d, 'section', { class: 'te-section' }, [
        h(d, 'h3', { text: 'CHECKS' }),
        (el.stats = h(d, 'dl', { class: 'te-stats' })),
        (el.issues = h(d, 'ul', { class: 'te-issues', 'aria-label': 'Track problems' }))
      ])
    ]);

    el.dialog = h(d, 'div', { class: 'te-dialog hidden', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'te-dialog-title' });

    this.root = h(d, 'div', { id: 'track-editor', class: 'te-root', 'aria-label': 'Track editor' }, [
      toolbar,
      h(d, 'div', { class: 'te-body' }, [stage, el.side]),
      el.status,
      el.dialog
    ]);
    parent.appendChild(this.root);
    lifetime.onDispose(() => this.unmount());

    this.view = new PlanView(/** @type {HTMLCanvasElement} */ (el.canvas));
    this._resize();
    this.view.fit(this.doc);

    this._unsubscribe = this.doc.onChange((_doc, reason) => this._onDocChange(reason));

    lifetime.listen(this.root, 'click', (e) => this._onClick(/** @type {MouseEvent} */ (e)));
    lifetime.listen(this.root, 'change', (e) => this._onFieldChange(/** @type {Event} */ (e)));
    lifetime.listen(this.root, 'input', (e) => this._onFieldInput(/** @type {Event} */ (e)));
    lifetime.listen(this.root, 'keydown', (e) => this._onKey(/** @type {KeyboardEvent} */ (e)));
    lifetime.listen(el.canvas, 'pointerdown', (e) => this._onPointerDown(/** @type {PointerEvent} */ (e)));
    lifetime.listen(el.canvas, 'pointermove', (e) => this._onPointerMove(/** @type {PointerEvent} */ (e)));
    lifetime.listen(el.canvas, 'pointerup', (e) => this._onPointerUp(/** @type {PointerEvent} */ (e)));
    lifetime.listen(el.canvas, 'pointercancel', (e) => this._onPointerUp(/** @type {PointerEvent} */ (e)));
    lifetime.listen(el.canvas, 'dblclick', (e) => this._onDoubleClick(/** @type {MouseEvent} */ (e)));
    lifetime.listen(el.canvas, 'wheel', (e) => this._onWheel(/** @type {WheelEvent} */ (e)), { passive: false });
    lifetime.listen(el.canvas, 'contextmenu', (e) => e.preventDefault());
    const win = d.defaultView;
    if (win) lifetime.listen(win, 'resize', () => this._resize());

    this._refreshAll();
    if (!this.library.status.persistent) this.setStatus('Saved tracks are kept for this session only (storage unavailable).');
    el.canvas.focus();
  }

  unmount() {
    this.flushDraft();
    if (this._unsubscribe) this._unsubscribe();
    this._unsubscribe = null;
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    this.root = null;
  }

  // --- frame update -------------------------------------------------------------

  /** @param {number} dt */
  update(dt) {
    if (!this.root || !this.view) return;
    if (this._validateIn > 0) {
      this._validateIn -= dt;
      if (this._validateIn <= 0) this._refreshChecks();
    }
    if (this._draftIn > 0) {
      this._draftIn -= dt;
      if (this._draftIn <= 0) this.flushDraft();
    }
    if (this._redraw) this.render();
  }

  render() {
    this._redraw = false;
    const view = this.view;
    if (!view) return;
    const report = this._issuesRevision === this.doc.revision ? this.doc.report : null;
    view.draw(this.doc, { hoverPoint: this.hoverPoint, placing: this.placing, issues: report ? report.issues : [] });
    const prof = /** @type {HTMLCanvasElement} */ (this.el.profile);
    let ctx = null;
    try {
      ctx = prof.getContext('2d');
    } catch {
      ctx = null;
    }
    drawProfile(ctx, this.doc, prof.width / view.pixelRatio, prof.height / view.pixelRatio, view.pixelRatio);
  }

  _resize() {
    if (!this.view) return;
    const canvas = /** @type {HTMLCanvasElement} */ (this.el.canvas);
    const rect = canvas.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 800;
    const hgt = rect.height > 0 ? rect.height : 520;
    this.view.resize(w, hgt, this.pixelRatio);
    const prof = /** @type {HTMLCanvasElement} */ (this.el.profile);
    const pr = prof.getBoundingClientRect();
    prof.width = Math.round((pr.width > 0 ? pr.width : w) * this.view.pixelRatio);
    prof.height = Math.round((pr.height > 0 ? pr.height : 90) * this.view.pixelRatio);
    this._redraw = true;
  }

  // --- document changes ------------------------------------------------------------

  /** @param {string} reason */
  _onDocChange(reason) {
    this._redraw = true;
    if (reason !== 'select') {
      this._validateIn = VALIDATE_DELAY;
      this._draftIn = DRAFT_DELAY;
      this._refreshToolbar();
      this._refreshSettings();
      if (reason === 'load') {
        this.view?.fit(this.doc);
        this._refreshChecks();
      }
    }
    this._renderInspector();
  }

  _refreshAll() {
    this._refreshToolbar();
    this._refreshSettings();
    this._renderInspector();
    this._refreshChecks();
    this._redraw = true;
  }

  _refreshToolbar() {
    const st = this.doc.stack.getState();
    setDisabled(this.el.undo, !st.canUndo);
    setDisabled(this.el.redo, !st.canRedo);
    this.el.undo.title = st.undoLabel ? `Undo: ${st.undoLabel} (Ctrl+Z)` : 'Nothing to undo';
    this.el.redo.title = st.redoLabel ? `Redo: ${st.redoLabel} (Ctrl+Y)` : 'Nothing to redo';
    this.el.title.textContent = `${this.doc.def.name || 'UNTITLED'}${this.doc.dirty ? ' •' : ''}`;
  }

  /** Validation, stats and the issue list (throttled after edits). */
  _refreshChecks() {
    this._validateIn = 0;
    const doc = this.doc;
    const report = doc.report;
    this._issuesRevision = doc.revision;
    const d = this.document;
    const errors = report.issues.filter((i) => i.severity === 'error').length;
    const warnings = report.issues.filter((i) => i.severity === 'warning').length;
    this.el.badge.textContent = errors ? `${errors} ERROR${errors > 1 ? 'S' : ''}` : warnings ? `READY · ${warnings} WARNING${warnings > 1 ? 'S' : ''}` : 'READY TO RACE';
    this.el.badge.className = `te-badge ${errors ? 'te-bad' : warnings ? 'te-warn' : 'te-ok'}`;
    setDisabled(this.el.drive, !report.valid);

    const stats = report.stats;
    const rows = /** @type {Array<[string, string]>} */ ([
      ['Length', `${(doc.length / 1000).toFixed(2)} km`],
      ['Points', `${doc.def.controlPoints.length} / ${LIMITS.MAX_POINTS}`],
      ['Features', `${doc.def.featureZones.length} / ${LIMITS.MAX_FEATURES}`]
    ]);
    if (stats) {
      rows.push(['Tightest turn', Number.isFinite(stats.minRadius) ? `${Math.round(stats.minRadius)} m radius` : 'straight']);
      rows.push(['Steepest grade', `${(stats.maxGrade * 100).toFixed(1)} %`]);
      rows.push(['Max bank', `${Math.round(stats.maxBank * RAD2DEG)}°`]);
    }
    this.el.stats.replaceChildren(...rows.flatMap(([k, v]) => [h(d, 'dt', { text: k }), h(d, 'dd', { text: v })]));

    const items = report.issues.slice(0, 40).map((issue, i) => {
      const where = issue.s === null ? '' : ` · ${Math.round(issue.s)} m`;
      const b = h(d, 'button', {
        type: 'button',
        class: `te-issue te-${issue.severity}`,
        'data-action': 'issue',
        'data-index': i
      }, [h(d, 'strong', { text: `${issue.severity.toUpperCase()}${where}` }), ` ${issue.message}`]);
      return h(d, 'li', {}, [b]);
    });
    if (!items.length) items.push(h(d, 'li', { class: 'te-empty', text: 'No problems found.' }));
    else if (report.issues.length > 40) items.push(h(d, 'li', { class: 'te-empty', text: `…and ${report.issues.length - 40} more.` }));
    this.el.issues.replaceChildren(...items);
    this._redraw = true;
  }

  // --- side panel: settings -----------------------------------------------------

  _buildSettings() {
    const d = this.document;
    const el = this.el;
    el.name = h(d, 'input', { type: 'text', id: 'te-name', maxlength: LIMITS.NAME_MAX, 'data-field': 'name', autocomplete: 'off', spellcheck: 'false' });
    el.author = h(d, 'input', { type: 'text', id: 'te-author', maxlength: LIMITS.AUTHOR_MAX, 'data-field': 'author', autocomplete: 'off', spellcheck: 'false' });
    el.palette = h(d, 'select', { id: 'te-palette', 'data-field': 'paletteId' },
      Array.from({ length: PALETTE_COUNT }, (_, i) => h(d, 'option', { value: i, text: paletteName(i) })));
    el.weather = h(d, 'select', { id: 'te-weather', 'data-field': 'weather' },
      WEATHER_IDS.map((w) => h(d, 'option', { value: w, text: w.replace(/_/g, ' ') })));
    el.bankGain = h(d, 'input', { type: 'range', id: 'te-bank-gain', min: 0, max: LIMITS.BANK_GAIN_MAX, step: 0.05, 'data-field': 'bankGain' });
    el.closed = h(d, 'input', { type: 'checkbox', id: 'te-closed', 'data-field': 'closed' });
    const row = (/** @type {string} */ id, /** @type {string} */ label, /** @type {HTMLElement} */ input) =>
      h(d, 'div', { class: 'te-row' }, [h(d, 'label', { for: id, text: label }), input]);
    return h(d, 'section', { class: 'te-section' }, [
      h(d, 'h3', { text: 'TRACK' }),
      row('te-name', 'Name', el.name),
      row('te-author', 'Author', el.author),
      row('te-palette', 'Neon palette', el.palette),
      row('te-weather', 'Weather', el.weather),
      row('te-bank-gain', 'Auto banking', el.bankGain),
      row('te-closed', 'Closed loop', el.closed)
    ]);
  }

  _refreshSettings() {
    const def = this.doc.def;
    const el = /** @type {Record<string, HTMLInputElement>} */ (/** @type {unknown} */ (this.el));
    const active = this.document.activeElement;
    if (active !== el.name) el.name.value = def.name;
    if (active !== el.author) el.author.value = def.author;
    el.palette.value = String(def.paletteId);
    el.weather.value = def.weather;
    if (active !== el.bankGain) el.bankGain.value = String(def.bankGain);
    el.bankGain.setAttribute('aria-valuetext', `${Math.round(def.bankGain * 100)} percent`);
    el.closed.checked = def.closed;
  }

  // --- side panel: palette --------------------------------------------------------

  _buildPalette() {
    const d = this.document;
    this.el.paletteButtons = h(d, 'div', { class: 'te-palette', role: 'group', 'aria-label': 'Place a feature' },
      FEATURE_TYPES.map((type, i) => {
        const entry = FEATURE_PALETTE[type];
        const b = h(d, 'button', {
          type: 'button',
          class: 'te-feature-btn',
          'data-action': 'place',
          'data-type': type,
          'aria-pressed': 'false',
          title: `${entry.description} (${i + 1})`
        }, [h(d, 'span', { class: 'te-swatch', 'aria-hidden': 'true', text: entry.icon }), entry.label]);
        b.style.setProperty('--te-color', FEATURE_COLORS[type]);
        return b;
      }));
    return h(d, 'section', { class: 'te-section' }, [h(d, 'h3', { text: 'FEATURES' }), this.el.paletteButtons]);
  }

  /** @param {FeatureType|null} type */
  setPlacing(type) {
    this.placing = type;
    for (const b of Array.from(this.el.paletteButtons.children)) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-type') === type));
    }
    this.el.canvas.classList.toggle('te-placing', !!type);
    if (type) this.setStatus(`Click the road to place ${FEATURE_PALETTE[type].label}. Esc cancels.`);
    this._redraw = true;
  }

  // --- side panel: inspector ------------------------------------------------------

  _renderInspector() {
    const doc = this.doc;
    const sel = doc.selection;
    const d = this.document;
    const key = sel ? `${sel.kind}:${sel.index}:${sel.kind === 'feature' ? doc.def.featureZones[sel.index]?.type : ''}:${doc.def.controlPoints.length}` : 'none';
    if (key !== this._inspectorKey) {
      this._inspectorKey = key;
      if (!sel) {
        this.el.inspector.replaceChildren(h(d, 'p', { class: 'te-hint', text: 'Click a point or a feature to edit it. Double-click the road to add a point.' }));
      } else if (sel.kind === 'point') {
        this.el.inspector.replaceChildren(...this._pointFields(sel.index));
      } else {
        this.el.inspector.replaceChildren(...this._featureFields(sel.index));
      }
    }
    this._fillInspector();
  }

  /** @param {number} i */
  _pointFields(i) {
    const d = this.document;
    const n = this.doc.def.controlPoints.length;
    const num = (/** @type {string} */ field, /** @type {string} */ label, /** @type {number} */ step) => h(d, 'div', { class: 'te-row' }, [
      h(d, 'label', { for: `te-pt-${field}`, text: label }),
      h(d, 'input', { type: 'number', id: `te-pt-${field}`, step, 'data-point-field': field })
    ]);
    return [
      h(d, 'p', { class: 'te-sel-title', text: `POINT ${i + 1} / ${n}` }),
      num('x', 'X (m)', 1),
      num('z', 'Z (m)', 1),
      num('y', 'Height (m)', 0.5),
      num('bank', 'Bank (°)', 1),
      h(d, 'div', { class: 'te-row te-actions' }, [
        h(d, 'button', { type: 'button', class: 'te-btn', 'data-action': 'insert-point', text: 'INSERT AFTER', title: 'Insert a point after this one (I)' }),
        h(d, 'button', { type: 'button', class: 'te-btn te-danger', 'data-action': 'delete-selection', text: 'DELETE', title: 'Delete this point (Delete)' })
      ])
    ];
  }

  /** @param {number} i */
  _featureFields(i) {
    const d = this.document;
    const zone = this.doc.def.featureZones[i];
    if (!zone) return [];
    const entry = FEATURE_PALETTE[zone.type];
    const fields = [
      h(d, 'p', { class: 'te-sel-title', text: entry.label }),
      h(d, 'p', { class: 'te-hint', text: entry.description }),
      numberRow(d, 'startS', 'Start (m)', 1),
      numberRow(d, 'length', `Length (m, ${entry.length.min}–${entry.length.max})`, 1)
    ];
    for (const [param, range] of Object.entries(entry.numericParams)) {
      fields.push(numberRow(d, param, `${capital(param)} (${range.min}–${range.max})`, range.step, range.min, range.max));
    }
    if (zone.type === 'ramp') {
      fields.push(h(d, 'div', { class: 'te-row' }, [
        h(d, 'label', { for: 'te-ft-mega', text: 'Mega jump' }),
        h(d, 'input', { type: 'checkbox', id: 'te-ft-mega', 'data-feature-field': 'mega' })
      ]));
    }
    if (zone.type === 'pit') {
      fields.push(h(d, 'div', { class: 'te-row' }, [
        h(d, 'label', { for: 'te-ft-side', text: 'Side' }),
        h(d, 'select', { id: 'te-ft-side', 'data-feature-field': 'side' }, [
          h(d, 'option', { value: -1, text: 'Left' }),
          h(d, 'option', { value: 1, text: 'Right' })
        ])
      ]));
    }
    fields.push(h(d, 'div', { class: 'te-row te-actions' }, [
      h(d, 'button', { type: 'button', class: 'te-btn te-danger', 'data-action': 'delete-selection', text: 'DELETE', title: 'Delete this feature (Delete)' })
    ]));
    return fields;
  }

  /** Copy the selection's values into the inspector inputs (skipping the focused one). */
  _fillInspector() {
    const sel = this.doc.selection;
    if (!sel) return;
    const active = this.document.activeElement;
    const inputs = /** @type {HTMLInputElement[]} */ (Array.from(this.el.inspector.querySelectorAll('input, select')));
    if (sel.kind === 'point') {
      const p = this.doc.def.controlPoints[sel.index];
      if (!p) return;
      for (const input of inputs) {
        if (input === active) continue;
        const f = input.getAttribute('data-point-field');
        if (f === 'bank') input.value = String(Math.round((p.bank || 0) * RAD2DEG * 10) / 10);
        else if (f === 'x' || f === 'y' || f === 'z') input.value = String(p[f]);
      }
    } else {
      const z = this.doc.def.featureZones[sel.index];
      if (!z) return;
      for (const input of inputs) {
        if (input === active) continue;
        const f = input.getAttribute('data-feature-field');
        if (!f) continue;
        if (f === 'length') input.value = String(Math.round((z.endS - z.startS) * 10) / 10);
        else if (f === 'mega') input.checked = !!z.mega;
        else if (f === 'side') input.value = String(z.side ?? 1);
        else {
          const v = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (z))[f];
          input.value = typeof v === 'number' ? String(v) : '';
        }
      }
    }
  }

  // --- DOM events -------------------------------------------------------------

  /** @param {MouseEvent} e */
  _onClick(e) {
    const target = /** @type {HTMLElement|null} */ (e.target instanceof Element ? e.target.closest('[data-action]') : null);
    if (!target || !this.root?.contains(target)) return;
    if (target.getAttribute('aria-disabled') === 'true' && target.getAttribute('data-action') !== 'test-drive') return;
    this.runAction(target.getAttribute('data-action') || '', target);
  }

  /**
   * Run a toolbar/panel action. Public so keyboard shortcuts and tests share one path.
   * @param {string} action
   * @param {HTMLElement} [target]
   */
  runAction(action, target) {
    const doc = this.doc;
    switch (action) {
      case 'undo': doc.undo(); break;
      case 'redo': doc.redo(); break;
      case 'fit': this.view?.fit(doc); this._redraw = true; break;
      case 'new':
        if (doc.dirty && target && !this._confirm(target, 'DISCARD CHANGES?')) return;
        doc.newTrack();
        this.setStatus('New track started.');
        break;
      case 'save': this.saveToLibrary(); break;
      case 'library': this.openLibrary(); break;
      case 'share': this.openShare(); break;
      case 'help': this.openHelp(); break;
      case 'test-drive': this.testDrive(); break;
      case 'exit': this.requestExit(); break;
      case 'place': {
        const type = /** @type {FeatureType} */ (target?.getAttribute('data-type'));
        this.setPlacing(this.placing === type ? null : type);
        break;
      }
      case 'insert-point': this.insertAfterSelection(); break;
      case 'delete-selection': this.deleteSelection(); break;
      case 'issue': {
        const i = Number(target?.getAttribute('data-index'));
        this.focusIssue(i);
        break;
      }
      case 'close-dialog': this.closeDialog(); break;
      case 'lib-load': this._libraryLoad(target); break;
      case 'lib-delete': this._libraryDelete(target); break;
      case 'save-new': this.saveToLibrary(true); break;
      case 'export-code': this.exportCode(); break;
      case 'copy-output': this._copyOutput(); break;
      case 'export-json': this.exportJson(); break;
      case 'import': this.importText(target); break;
      default: break;
    }
  }

  /** @param {Event} e */
  _onFieldInput(e) {
    // live preview for the slider and text fields (merged into one undo step)
    const t = /** @type {HTMLInputElement} */ (e.target);
    const field = t.getAttribute('data-field');
    if (field === 'name' || field === 'author') this.doc.setMeta({ [field]: t.value.toUpperCase() });
    else if (field === 'bankGain') this.doc.setMeta({ bankGain: Number(t.value) });
  }

  /** @param {Event} e */
  _onFieldChange(e) {
    const t = /** @type {HTMLInputElement} */ (e.target);
    const doc = this.doc;
    const field = t.getAttribute('data-field');
    if (field) {
      if (field === 'paletteId') doc.setMeta({ paletteId: Number(t.value) });
      else if (field === 'weather') doc.setMeta({ weather: t.value });
      else if (field === 'closed') doc.setMeta({ closed: t.checked });
      else if (field === 'bankGain') doc.setMeta({ bankGain: Number(t.value) });
      doc.endDrag();
      return;
    }
    const sel = doc.selection;
    const pf = t.getAttribute('data-point-field');
    if (pf && sel?.kind === 'point') {
      const v = Number(t.value);
      if (!Number.isFinite(v)) return;
      doc.setPoint(sel.index, { [pf]: pf === 'bank' ? v / RAD2DEG : v });
      doc.endDrag();
      return;
    }
    const ff = t.getAttribute('data-feature-field');
    if (ff && sel?.kind === 'feature') {
      const z = doc.def.featureZones[sel.index];
      if (!z) return;
      if (ff === 'mega') doc.setFeature(sel.index, { mega: t.checked });
      else if (ff === 'side') doc.setFeature(sel.index, { side: Number(t.value) < 0 ? -1 : 1 });
      else {
        const v = Number(t.value);
        if (!Number.isFinite(v)) return;
        if (ff === 'startS') doc.setFeature(sel.index, { startS: Math.max(0, v), endS: Math.max(0, v) + (z.endS - z.startS) });
        else if (ff === 'length') doc.setFeature(sel.index, { endS: z.startS + Math.max(1, v) });
        else doc.setFeature(sel.index, { [ff]: v });
      }
      doc.endDrag();
      this._fillInspector();
    }
  }

  /** @param {KeyboardEvent} e */
  _onKey(e) {
    const tag = /** @type {HTMLElement} */ (e.target).tagName;
    const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    const ctrl = e.ctrlKey || e.metaKey;
    const doc = this.doc;
    const sel = doc.selection;

    if (e.key === 'Escape') {
      e.preventDefault();
      if (!this.el.dialog.classList.contains('hidden')) this.closeDialog();
      else if (this.placing) {
        this.setPlacing(null);
        this.setStatus('Placement cancelled.');
      } else if (typing) /** @type {HTMLElement} */ (e.target).blur();
      else this.requestExit();
      return;
    }
    if (!this.el.dialog.classList.contains('hidden')) return; // dialog keeps its own keys
    if (ctrl && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) doc.redo();
      else doc.undo();
      return;
    }
    if (ctrl && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      doc.redo();
      return;
    }
    if (ctrl && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      this.saveToLibrary();
      return;
    }
    if (typing || ctrl || e.altKey) return;

    const step = e.shiftKey ? 10 : 1;
    if (sel?.kind === 'point' && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const p = doc.def.controlPoints[sel.index];
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dz = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      doc.movePoint(sel.index, p.x + dx, p.z + dz);
      this._announcePoint(sel.index);
      return;
    }
    if (sel?.kind === 'point' && (e.key === 'PageUp' || e.key === 'PageDown')) {
      e.preventDefault();
      const p = doc.def.controlPoints[sel.index];
      doc.setPoint(sel.index, { y: p.y + (e.key === 'PageUp' ? step : -step) });
      this._announcePoint(sel.index);
      return;
    }
    switch (e.key) {
      case '[':
      case ']': {
        const n = doc.def.controlPoints.length;
        const cur = sel?.kind === 'point' ? sel.index : -1;
        const next = e.key === ']' ? (cur + 1) % n : (cur - 1 + n) % n;
        doc.select({ kind: 'point', index: next });
        this._announcePoint(next);
        break;
      }
      case 'i':
      case 'I':
      case 'Insert':
        this.insertAfterSelection();
        break;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        this.deleteSelection();
        break;
      case 'f':
      case 'F':
        this.runAction('fit');
        break;
      case 't':
      case 'T':
        this.testDrive();
        break;
      default: {
        const k = Number(e.key);
        if (Number.isInteger(k) && k >= 1 && k <= FEATURE_TYPES.length) {
          const type = FEATURE_TYPES[k - 1];
          this.setPlacing(this.placing === type ? null : type);
        }
      }
    }
  }

  /** @param {number} i */
  _announcePoint(i) {
    const p = this.doc.def.controlPoints[i];
    if (p) this.setStatus(`Point ${i + 1}: x ${p.x}, z ${p.z}, height ${p.y} m.`);
  }

  // --- pointer --------------------------------------------------------------------

  /** @param {MouseEvent} e */
  _local(e) {
    const rect = this.el.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  /** @param {PointerEvent} e */
  _onPointerDown(e) {
    const view = this.view;
    if (!view) return;
    const doc = this.doc;
    const { x, y } = this._local(e);
    this.el.canvas.focus();
    try {
      this.el.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events have no active pointer */
    }
    if (e.button !== 0) {
      this.drag = { kind: 'pan', index: -1, x, y, moved: false };
      return;
    }
    if (this.placing) {
      const s = view.hitTrackS(doc, x, y);
      if (s === null) {
        this.setStatus('Click on the road to place the feature.');
        return;
      }
      const type = this.placing;
      const res = doc.addFeature(type, s);
      this.setStatus(res.message);
      if (res.ok && !e.shiftKey) this.setPlacing(null);
      return;
    }
    const pi = view.hitPoint(doc, x, y);
    if (pi >= 0) {
      doc.select({ kind: 'point', index: pi });
      this.drag = { kind: 'point', index: pi, x, y, moved: false };
      return;
    }
    const fi = view.hitFeature(doc, x, y);
    if (fi >= 0) {
      const z = doc.def.featureZones[fi];
      doc.select({ kind: 'feature', index: fi });
      this.drag = { kind: 'feature', index: fi, x, y, moved: false, grabS: view.hitTrackS(doc, x, y) ?? z.startS, startS: z.startS, endS: z.endS };
      return;
    }
    this.drag = { kind: 'pan', index: -1, x, y, moved: false };
  }

  /** @param {PointerEvent} e */
  _onPointerMove(e) {
    const view = this.view;
    if (!view) return;
    const { x, y } = this._local(e);
    const drag = this.drag;
    if (!drag) {
      const hover = view.hitPoint(this.doc, x, y);
      if (hover !== this.hoverPoint) {
        this.hoverPoint = hover;
        this._redraw = true;
      }
      return;
    }
    if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 3) return;
    drag.moved = true;
    if (drag.kind === 'pan') {
      view.pan(x - drag.x, y - drag.y);
      drag.x = x;
      drag.y = y;
      this._redraw = true;
    } else if (drag.kind === 'point') {
      const w = view.screenToWorld(x, y, { x: 0, y: 0 });
      const snap = e.shiftKey ? 5 : 1;
      this.doc.movePoint(drag.index, Math.round(w.x / snap) * snap, Math.round(w.y / snap) * snap);
    } else if (drag.kind === 'feature') {
      const s = view.hitTrackS(this.doc, x, y, 200);
      if (s === null) return;
      const delta = s - /** @type {number} */ (drag.grabS);
      const len = /** @type {number} */ (drag.endS) - /** @type {number} */ (drag.startS);
      const start = Math.max(0, Math.round((/** @type {number} */ (drag.startS) + delta) / 5) * 5);
      this.doc.setFeature(drag.index, { startS: start, endS: start + len });
    }
  }

  /** @param {PointerEvent} e */
  _onPointerUp(e) {
    const drag = this.drag;
    this.drag = null;
    try {
      this.el.canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
    if (!drag) return;
    this.doc.endDrag();
    if (drag.kind === 'pan' && !drag.moved && e.button === 0) this.doc.select(null);
    if (drag.kind === 'point' && drag.moved) this._announcePoint(drag.index);
  }

  /** @param {MouseEvent} e */
  _onDoubleClick(e) {
    const view = this.view;
    if (!view || this.placing) return;
    const doc = this.doc;
    const { x, y } = this._local(e);
    if (view.hitPoint(doc, x, y) >= 0) return;
    const s = view.hitTrackS(doc, x, y);
    if (s === null) return;
    const w = view.screenToWorld(x, y, { x: 0, y: 0 });
    const idx = doc.insertPointAfter(doc.segmentAt(s), { x: w.x, z: w.y });
    if (idx < 0) this.setStatus(`A track holds at most ${LIMITS.MAX_POINTS} points.`);
    else this.setStatus(`Added point ${idx + 1}.`);
  }

  /** @param {WheelEvent} e */
  _onWheel(e) {
    e.preventDefault();
    const view = this.view;
    if (!view) return;
    const { x, y } = this._local(e);
    view.zoomAt(x, y, Math.exp(-e.deltaY * 0.0015));
    this._redraw = true;
  }

  // --- editing actions --------------------------------------------------------------

  insertAfterSelection() {
    const doc = this.doc;
    const sel = doc.selection;
    const i = sel?.kind === 'point' ? sel.index : doc.def.controlPoints.length - 1;
    const idx = doc.insertPointAfter(i);
    this.setStatus(idx < 0 ? `A track holds at most ${LIMITS.MAX_POINTS} points.` : `Inserted point ${idx + 1}.`);
  }

  deleteSelection() {
    const doc = this.doc;
    const sel = doc.selection;
    if (!sel) return;
    if (sel.kind === 'point') {
      if (!doc.deletePoint(sel.index)) this.setStatus(`A track needs at least ${LIMITS.MIN_POINTS} points.`);
      else this.setStatus(`Deleted point ${sel.index + 1}.`);
    } else {
      const type = doc.def.featureZones[sel.index]?.type;
      doc.deleteFeature(sel.index);
      this.setStatus(`Deleted ${type || 'feature'}.`);
    }
    this.el.canvas.focus();
  }

  /** @param {number} i index into the current report's issues */
  focusIssue(i) {
    const issue = this.doc.report.issues[i];
    if (!issue) return;
    if (Number.isInteger(issue.featureIndex)) this.doc.select({ kind: 'feature', index: /** @type {number} */ (issue.featureIndex) });
    if (issue.s !== null && this.view) {
      const p = { x: 0, y: 0, z: 0 };
      this.doc.sampler.pointAt(issue.s, p);
      this.view.centreOn(p.x, p.z);
      this._redraw = true;
    }
    this.setStatus(issue.message);
  }

  testDrive() {
    const report = this.doc.report;
    if (!report.valid) {
      const n = report.issues.filter((x) => x.severity === 'error').length;
      this.setStatus(`Fix ${n} error${n === 1 ? '' : 's'} before the test drive (see CHECKS).`);
      const first = /** @type {HTMLElement|null} */ (this.el.issues.querySelector('button'));
      if (first) first.focus();
      return;
    }
    const res = this.doc.toTrackDef();
    if (!res.ok) {
      this.setStatus(res.error.message);
      return;
    }
    this.flushDraft();
    const out = this.onTestDrive(res.value);
    if (out && out.ok === false) this.setStatus(out.error || 'This track cannot be raced.');
  }

  requestExit() {
    const now = Date.now();
    if (this.doc.dirty && !this.doc.libraryId && now - this._exitArmedAt > CONFIRM_WINDOW_MS) {
      this._exitArmedAt = now;
      this.setStatus('This track is not in your library yet (a draft is kept). Press Esc or EXIT again to leave.');
      return;
    }
    this._exitArmedAt = 0;
    this.flushDraft();
    this.onExit();
  }

  /**
   * Two-step confirmation on a button: the first press relabels it, a second press
   * within CONFIRM_WINDOW_MS confirms.
   * @param {HTMLElement} button
   * @param {string} question
   */
  _confirm(button, question) {
    const now = Date.now();
    const armedAt = this._armed.get(button);
    if (armedAt !== undefined && now - armedAt <= CONFIRM_WINDOW_MS) {
      this._armed.delete(button);
      if (button.dataset.label) button.textContent = button.dataset.label;
      return true;
    }
    this._armed.set(button, now);
    button.dataset.label = button.textContent || '';
    button.textContent = question;
    const restore = () => {
      if (this._armed.get(button) === now) {
        this._armed.delete(button);
        button.textContent = button.dataset.label || '';
      }
    };
    setTimeout(restore, CONFIRM_WINDOW_MS);
    return false;
  }

  // --- library --------------------------------------------------------------------

  /** @param {boolean} [asNew] */
  saveToLibrary(asNew = false) {
    const doc = this.doc;
    const res = this.library.save(doc.def, asNew || !doc.libraryId ? {} : { id: doc.libraryId });
    if (!res.ok) {
      // the library may have lost this id (deleted in another tab): save as new instead
      if (res.error.code === 'NOT_FOUND' && !asNew) return this.saveToLibrary(true);
      this.setStatus(`Not saved: ${res.error.message}`);
      return false;
    }
    doc.markSaved(res.value.id);
    this._refreshToolbar();
    this.setStatus(`Saved "${res.value.name}" to the library${this.library.status.persistent ? '' : ' (this session only)'}.`);
    if (!this.el.dialog.classList.contains('hidden') && this.el.dialog.dataset.kind === 'library') this.openLibrary();
    return true;
  }

  openLibrary() {
    const d = this.document;
    const list = this.library.list();
    const rows = list.map((t) => h(d, 'li', { class: 'te-lib-row' }, [
      h(d, 'div', { class: 'te-lib-info' }, [
        h(d, 'strong', { text: t.name }),
        h(d, 'span', { text: ` by ${t.author} · ${t.pointCount} points · ${t.featureCount} features · ${new Date(t.updatedAt).toLocaleDateString()}` })
      ]),
      h(d, 'button', { type: 'button', class: 'te-btn', 'data-action': 'lib-load', 'data-id': t.id, text: 'LOAD', 'aria-label': `Load ${t.name}` }),
      h(d, 'button', { type: 'button', class: 'te-btn te-danger', 'data-action': 'lib-delete', 'data-id': t.id, text: 'DELETE', 'aria-label': `Delete ${t.name}` })
    ]));
    const status = this.library.status;
    const notes = [];
    if (!status.persistent) notes.push('Storage is unavailable: tracks are kept for this session only.');
    if (status.readOnly) notes.push('This library was written by a newer version and is read-only.');
    if (status.dropped) notes.push(`${status.dropped} damaged track(s) could not be loaded.`);
    this._showDialog('library', 'TRACK LIBRARY', [
      ...notes.map((n) => h(d, 'p', { class: 'te-hint', text: n })),
      rows.length ? h(d, 'ul', { class: 'te-lib-list' }, rows) : h(d, 'p', { class: 'te-hint', text: 'No saved tracks yet. SAVE puts the current track here.' }),
      h(d, 'div', { class: 'te-row te-actions' }, [
        h(d, 'button', { type: 'button', class: 'te-btn', 'data-action': 'save-new', text: 'SAVE CURRENT AS NEW' }),
        h(d, 'span', { class: 'te-hint', text: `${this.library.count} / ${this.library.maxTracks}` })
      ])
    ]);
  }

  /** @param {HTMLElement|undefined} target */
  _libraryLoad(target) {
    const id = target?.getAttribute('data-id');
    if (!id || !target) return;
    if (this.doc.dirty && !this._confirm(target, 'DISCARD CHANGES?')) return;
    const res = this.library.load(id);
    if (!res.ok) {
      this.setStatus(res.error.message);
      return;
    }
    const loaded = this.doc.load(res.value, { libraryId: id });
    this.setStatus(loaded.ok ? `Loaded "${res.value.name}".` : loaded.error);
    this.closeDialog();
  }

  /** @param {HTMLElement|undefined} target */
  _libraryDelete(target) {
    const id = target?.getAttribute('data-id');
    if (!id || !target) return;
    if (!this._confirm(target, 'DELETE FOREVER?')) return;
    const res = this.library.delete(id);
    if (!res.ok) {
      this.setStatus(res.error.message);
      return;
    }
    if (this.doc.libraryId === id) this.doc.libraryId = null;
    this.setStatus('Track deleted.');
    this.openLibrary();
  }

  // --- share / import ----------------------------------------------------------------

  openShare() {
    const d = this.document;
    this.el.shareOut = h(d, 'textarea', { class: 'te-code', id: 'te-share-out', readonly: true, rows: 3, 'aria-label': 'Share code output', spellcheck: 'false' });
    this.el.shareIn = h(d, 'textarea', { class: 'te-code', id: 'te-share-in', rows: 3, 'aria-label': 'Paste a share code or track JSON', placeholder: 'Paste a share code or track JSON here', spellcheck: 'false' });
    this._showDialog('share', 'SHARE / IMPORT', [
      h(d, 'p', { class: 'te-hint', text: 'Share codes hold the whole track. Anyone can paste one here to race it.' }),
      h(d, 'div', { class: 'te-row te-actions' }, [
        h(d, 'button', { type: 'button', class: 'te-btn te-primary', 'data-action': 'export-code', text: 'MAKE SHARE CODE' }),
        h(d, 'button', { type: 'button', class: 'te-btn', 'data-action': 'export-json', text: 'SHOW JSON' }),
        h(d, 'button', { type: 'button', class: 'te-btn', 'data-action': 'copy-output', text: 'COPY' })
      ]),
      this.el.shareOut,
      h(d, 'label', { for: 'te-share-in', class: 'te-label', text: 'IMPORT' }),
      this.el.shareIn,
      h(d, 'div', { class: 'te-row te-actions' }, [
        h(d, 'button', { type: 'button', class: 'te-btn te-primary', 'data-action': 'import', text: 'IMPORT TRACK' })
      ])
    ]);
  }

  async exportCode() {
    const res = await encodeTrack(this.doc.def);
    const out = /** @type {HTMLTextAreaElement|undefined} */ (this.el.shareOut);
    if (!res.ok) {
      this.setStatus(`Cannot make a share code: ${res.error.message}`);
      return null;
    }
    if (out) out.value = res.value;
    this.setStatus(`Share code ready (${res.value.length} characters).`);
    return res.value;
  }

  exportJson() {
    const res = exportTrackJson(this.doc.def);
    const out = /** @type {HTMLTextAreaElement|undefined} */ (this.el.shareOut);
    if (!res.ok) {
      this.setStatus(res.error.message);
      return;
    }
    if (out) out.value = res.value;
    this.setStatus('Track JSON ready.');
  }

  async _copyOutput() {
    const out = /** @type {HTMLTextAreaElement|undefined} */ (this.el.shareOut);
    if (!out || !out.value) {
      this.setStatus('Make a share code first.');
      return;
    }
    try {
      if (!this.clipboard) throw new Error('no clipboard');
      await this.clipboard.writeText(out.value);
      this.setStatus('Copied.');
    } catch {
      out.select();
      this.setStatus('Clipboard unavailable: the code is selected, copy it with Ctrl+C.');
    }
  }

  /**
   * Import from the paste box (share code or JSON).
   * @param {HTMLElement} [target]
   */
  async importText(target) {
    const input = /** @type {HTMLTextAreaElement|undefined} */ (this.el.shareIn);
    const text = input ? input.value.trim() : '';
    if (!text) {
      this.setStatus('Paste a share code or JSON first.');
      return false;
    }
    if (this.doc.dirty && target && !this._confirm(target, 'DISCARD CHANGES?')) return false;
    const res = text.startsWith('{') ? importTrackJson(text) : await decodeTrack(text);
    if (!res.ok) {
      this.setStatus(`Import failed: ${res.error.message}`);
      return false;
    }
    const loaded = this.doc.load(res.value);
    if (!loaded.ok) {
      this.setStatus(`Import failed: ${loaded.error}`);
      return false;
    }
    this.closeDialog();
    this.setStatus(`Imported "${res.value.name}". SAVE keeps it in your library.`);
    return true;
  }

  openHelp() {
    const d = this.document;
    this._showDialog('help', 'SHORTCUTS', [
      h(d, 'dl', { class: 'te-stats te-help' }, SHORTCUTS.flatMap(([k, v]) => [h(d, 'dt', { text: k }), h(d, 'dd', { text: v })])),
      h(d, 'p', { class: 'te-hint', text: 'Mouse: drag points, drag features along the road, drag empty space (or right-drag) to pan, wheel to zoom, double-click the road to add a point. Shift while dragging snaps to 5 m.' })
    ]);
  }

  // --- dialog ---------------------------------------------------------------------

  /**
   * @param {string} kind
   * @param {string} title
   * @param {HTMLElement[]} body
   */
  _showDialog(kind, title, body) {
    const d = this.document;
    const dlg = this.el.dialog;
    const wasOpen = !dlg.classList.contains('hidden');
    if (!wasOpen) this._returnFocus = /** @type {HTMLElement|null} */ (d.activeElement);
    dlg.dataset.kind = kind;
    dlg.replaceChildren(h(d, 'div', { class: 'te-dialog-box' }, [
      h(d, 'div', { class: 'te-dialog-head' }, [
        h(d, 'h3', { id: 'te-dialog-title', text: title }),
        h(d, 'button', { type: 'button', class: 'te-btn', 'data-action': 'close-dialog', text: 'CLOSE', 'aria-label': 'Close dialog' })
      ]),
      ...body
    ]));
    dlg.classList.remove('hidden');
    const first = /** @type {HTMLElement|null} */ (dlg.querySelector('.te-dialog-box > :not(.te-dialog-head) button, textarea, .te-dialog-head button'));
    if (first) first.focus();
  }

  closeDialog() {
    const dlg = this.el.dialog;
    if (dlg.classList.contains('hidden')) return;
    dlg.classList.add('hidden');
    dlg.replaceChildren();
    delete dlg.dataset.kind;
    const back = this._returnFocus && this.root?.contains(this._returnFocus) ? this._returnFocus : this.el.canvas;
    back.focus();
  }

  // --- misc -----------------------------------------------------------------------

  /** @param {string} text */
  setStatus(text) {
    if (this.el.status) this.el.status.textContent = text;
  }

  /** Persist the working track so a reload or a test drive never loses it. */
  flushDraft() {
    this._draftIn = -1;
    if (!this.storage) return;
    try {
      this.storage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, libraryId: this.doc.libraryId, def: this.doc.def }));
    } catch {
      /* quota or privacy mode: the in-memory document is still there */
    }
  }
}

/**
 * Restore the editor draft from storage, if any.
 * @param {EditorDocument} doc
 * @param {StorageLike|null} storage
 * @returns {boolean} true when a draft was restored
 */
export function restoreDraft(doc, storage) {
  if (!storage) return false;
  try {
    const raw = storage.getItem(DRAFT_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || data.v !== 1) return false;
    const res = doc.load(data.def, { libraryId: typeof data.libraryId === 'string' ? data.libraryId : null });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Register the editor as the GameState.TRACK_EDITOR scene. The document (and its undo
 * history) lives as long as the game, so leaving for a test drive and coming back
 * keeps everything.
 * @param {{ register: (state: string, scene: import('../core/sceneRouter.js').SceneDefinition) => unknown }} router
 * @param {{
 *   onTestDrive: (def: TrackDef) => (void | { ok: boolean, error?: string }),
 *   onExit: () => void,
 *   document?: Document,
 *   parent?: HTMLElement,
 *   storage?: StorageLike | null,
 *   library?: TrackLibrary
 * }} options
 */
export function registerEditorScene(router, options) {
  const storage = options.storage === undefined ? safeLocalStorage() : options.storage;
  const doc = new EditorDocument();
  restoreDraft(doc, storage);
  const library = options.library || new TrackLibrary({ storage });
  /** @type {TrackEditorView|null} */
  let active = null;

  router.register(GameState.TRACK_EDITOR, {
    enter(ctx) {
      const d = options.document || globalThis.document;
      const view = new TrackEditorView({ doc, library, document: d, storage, onTestDrive: options.onTestDrive, onExit: options.onExit });
      view.mount(options.parent || d.body, ctx.lifetime);
      active = view;
      ctx.lifetime.onDispose(() => {
        if (active === view) active = null;
      });
      if (ctx.payload && typeof ctx.payload.status === 'string') view.setStatus(ctx.payload.status);
    },
    update(dt) {
      if (active) active.update(dt);
    }
  });

  return {
    doc,
    library,
    get view() {
      return active;
    }
  };
}

// --- helpers ---------------------------------------------------------------------

/** @returns {StorageLike|null} */
function safeLocalStorage() {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const k = '__cyberdrive_probe__';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

/** @param {HTMLElement} el @param {boolean} disabled */
function setDisabled(el, disabled) {
  // aria-disabled keeps the control focusable so its title explains why
  el.setAttribute('aria-disabled', String(disabled));
  el.classList.toggle('te-disabled', disabled);
}

/**
 * @param {Document} d
 * @param {string} field
 * @param {string} label
 * @param {number} step
 * @param {number} [min]
 * @param {number} [max]
 */
function numberRow(d, field, label, step, min, max) {
  return h(d, 'div', { class: 'te-row' }, [
    h(d, 'label', { for: `te-ft-${field}`, text: label }),
    h(d, 'input', { type: 'number', id: `te-ft-${field}`, step, min, max, 'data-feature-field': field })
  ]);
}

/** @param {string} s */
function capital(s) {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase();
}

/** @param {number} i */
function paletteName(i) {
  const pal = /** @type {any} */ (CONFIG.PROGRESSION.SECTOR_PALETTES[i]);
  return pal && typeof pal.name === 'string' ? pal.name : `Palette ${i + 1}`;
}
