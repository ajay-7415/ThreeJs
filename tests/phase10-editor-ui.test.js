// @vitest-environment jsdom
import './helpers/noCanvas.js';
/**
 * Expansion Phase 2b: the track editor screen, its scene registration and the draft
 * that survives leaving the editor.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TrackEditorView, registerEditorScene, restoreDraft, DRAFT_KEY } from '../src/ui/editorUI.js';
import { EditorDocument } from '../src/editor/editorDocument.js';
import { TrackLibrary } from '../src/editor/trackLibrary.js';
import { Lifetime } from '../src/core/lifecycle.js';
import { GameState } from '../src/core/state.js';
import { makeOvalTrack } from './helpers/editorFixtures.js';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

/** @param {object} [over] */
function mountEditor(over = {}) {
  const storage = new MemoryStorage();
  const doc = new EditorDocument();
  const library = new TrackLibrary({ storage });
  const onTestDrive = vi.fn(() => ({ ok: true }));
  const onExit = vi.fn();
  const view = new TrackEditorView({ doc, library, document, storage, onTestDrive, onExit, clipboard: null, pixelRatio: 1, ...over });
  const lifetime = new Lifetime('test-editor');
  view.mount(document.body, lifetime);
  return { view, doc, library, storage, onTestDrive, onExit, lifetime };
}

const key = (target, k, extra = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const action = (view, name) => view.root.querySelector(`[data-action="${name}"]`);

describe('TrackEditorView', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('mounts with toolbar, palette, settings, checks and a status region', () => {
    const { view } = mountEditor();
    const root = document.getElementById('track-editor');
    expect(root).not.toBeNull();
    expect(root.querySelectorAll('.te-feature-btn')).toHaveLength(6);
    expect(document.getElementById('te-name').value).toBe('NEW CIRCUIT');
    expect(root.querySelector('[role="status"]')).not.toBeNull();
    expect(view.el.badge.textContent).toMatch(/READY/);
    expect(action(view, 'test-drive').getAttribute('aria-disabled')).toBe('false');
    expect(action(view, 'undo').getAttribute('aria-disabled')).toBe('true');
  });

  it('keyboard edits the selection and undo/redo work through shortcuts', () => {
    const { view, doc } = mountEditor();
    const canvas = view.el.canvas;
    key(canvas, ']');
    expect(doc.selection).toEqual({ kind: 'point', index: 0 });
    const x0 = doc.def.controlPoints[0].x;
    key(canvas, 'ArrowRight', { shiftKey: true });
    expect(doc.def.controlPoints[0].x).toBe(x0 + 10);
    expect(view.el.status.textContent).toMatch(/Point 1/);
    key(canvas, 'PageUp');
    expect(doc.def.controlPoints[0].y).toBe(1);
    key(canvas, 'z', { ctrlKey: true });
    key(canvas, 'z', { ctrlKey: true });
    expect(doc.def.controlPoints[0]).toMatchObject({ x: x0, y: 0 });
    key(canvas, 'y', { ctrlKey: true });
    expect(doc.def.controlPoints[0].x).toBe(x0 + 10);
  });

  it('inserts and deletes points from the keyboard and the inspector', () => {
    const { view, doc } = mountEditor();
    const n = doc.def.controlPoints.length;
    doc.select({ kind: 'point', index: 2 });
    key(view.el.canvas, 'i');
    expect(doc.def.controlPoints).toHaveLength(n + 1);
    expect(doc.selection.index).toBe(3);
    click(view.root.querySelector('[data-action="delete-selection"]'));
    expect(doc.def.controlPoints).toHaveLength(n);
  });

  it('inspector fields edit the selected point (bank in degrees)', () => {
    const { view, doc } = mountEditor();
    doc.select({ kind: 'point', index: 4 });
    const bank = document.getElementById('te-pt-bank');
    const height = document.getElementById('te-pt-y');
    expect(bank).not.toBeNull();
    bank.value = '10';
    bank.dispatchEvent(new Event('change', { bubbles: true }));
    expect(doc.def.controlPoints[4].bank).toBeCloseTo((10 * Math.PI) / 180, 3);
    height.value = '12.5';
    height.dispatchEvent(new Event('change', { bubbles: true }));
    expect(doc.def.controlPoints[4].y).toBe(12.5);
    expect(view.el.title.textContent).toMatch(/•$/); // dirty marker
  });

  it('places a feature via the palette and edits it in the inspector', () => {
    const { view, doc } = mountEditor();
    key(view.el.canvas, '2'); // tunnel
    expect(view.placing).toBe('tunnel');
    expect(view.root.querySelector('[data-type="tunnel"]').getAttribute('aria-pressed')).toBe('true');
    // place on the road at the 4th control point (pointer events in canvas coordinates)
    const c = doc.def.controlPoints[4];
    const o = view.view.worldToScreen(c.x, c.z, { x: 0, y: 0 });
    view.el.canvas.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: o.x, clientY: o.y, button: 0 }));
    expect(doc.def.featureZones).toHaveLength(1);
    expect(view.placing).toBeNull();
    expect(doc.selection).toEqual({ kind: 'feature', index: 0 });
    const len = document.getElementById('te-ft-length');
    len.value = '400';
    len.dispatchEvent(new Event('change', { bubbles: true }));
    const z = doc.def.featureZones[0];
    expect(z.endS - z.startS).toBe(400);
    key(view.el.canvas, 'Escape'); // nothing to cancel: arms exit instead
    key(view.el.canvas, 'Delete');
    expect(doc.def.featureZones).toHaveLength(0);
  });

  it('drags a point with the pointer as one undo step', () => {
    const { view, doc } = mountEditor();
    const c = { ...doc.def.controlPoints[6] };
    const o = view.view.worldToScreen(c.x, c.z, { x: 0, y: 0 });
    const ev = (type, dx) => view.el.canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: o.x + dx, clientY: o.y, button: 0 }));
    ev('pointerdown', 0);
    ev('pointermove', 10);
    ev('pointermove', 20);
    ev('pointerup', 20);
    expect(doc.def.controlPoints[6].x).toBeGreaterThan(c.x);
    doc.undo();
    expect(doc.def.controlPoints[6].x).toBe(c.x);
  });

  it('blocks the test drive while there are errors, then hands over a clean track', () => {
    const { view, doc, onTestDrive } = mountEditor();
    doc.setMeta({ closed: false });
    view._refreshChecks();
    expect(action(view, 'test-drive').getAttribute('aria-disabled')).toBe('true');
    click(action(view, 'test-drive'));
    expect(onTestDrive).not.toHaveBeenCalled();
    expect(view.el.status.textContent).toMatch(/Fix \d+ error/);
    doc.undo();
    view._refreshChecks();
    click(action(view, 'test-drive'));
    expect(onTestDrive).toHaveBeenCalledTimes(1);
    expect(onTestDrive.mock.calls[0][0].controlPoints.length).toBe(doc.def.controlPoints.length);
  });

  it('issue buttons jump to the problem', () => {
    const { view, doc } = mountEditor();
    doc.setMeta({ closed: false });
    view._refreshChecks();
    const first = view.el.issues.querySelector('button');
    expect(first).not.toBeNull();
    click(first);
    expect(view.el.status.textContent.length).toBeGreaterThan(5);
  });

  it('saves to the library, lists, and loads with a two-step discard confirmation', () => {
    const { view, doc, library } = mountEditor();
    doc.setMeta({ name: 'ALPHA' });
    key(view.el.canvas, 's', { ctrlKey: true });
    expect(library.count).toBe(1);
    expect(doc.dirty).toBe(false);
    expect(doc.libraryId).toBeTruthy();

    doc.load(makeOvalTrack());
    doc.movePoint(0, 1, 1); // dirty
    click(action(view, 'library'));
    expect(view.el.dialog.classList.contains('hidden')).toBe(false);
    const load = view.el.dialog.querySelector('[data-action="lib-load"]');
    click(load);
    expect(doc.def.name).not.toBe('ALPHA'); // first press only asks
    expect(load.textContent).toBe('DISCARD CHANGES?');
    click(load);
    expect(doc.def.name).toBe('ALPHA');
    expect(view.el.dialog.classList.contains('hidden')).toBe(true);
  });

  it('deletes library entries only on the second press', () => {
    const { view, library } = mountEditor();
    view.saveToLibrary();
    view.openLibrary();
    const del = () => view.el.dialog.querySelector('[data-action="lib-delete"]');
    click(del());
    expect(library.count).toBe(1);
    click(del());
    expect(library.count).toBe(0);
  });

  it('round-trips a track through the share dialog', async () => {
    const { view, doc } = mountEditor();
    doc.setMeta({ name: 'SHARED' });
    click(action(view, 'share'));
    const code = await view.exportCode();
    expect(typeof code).toBe('string');
    expect(view.el.shareOut.value).toBe(code);

    doc.newTrack();
    view.openShare();
    view.el.shareIn.value = code;
    expect(await view.importText()).toBe(true);
    expect(doc.def.name).toBe('SHARED');

    view.openShare();
    view.el.shareIn.value = 'not a code';
    expect(await view.importText()).toBe(false);
    expect(view.el.status.textContent).toMatch(/Import failed/);
  });

  it('imports JSON and refuses junk JSON', async () => {
    const { view, doc } = mountEditor();
    view.openShare();
    view.exportJson();
    const json = view.el.shareOut.value;
    expect(json.startsWith('{')).toBe(true);
    view.el.shareIn.value = json.replace('NEW CIRCUIT', 'FROM JSON');
    expect(await view.importText()).toBe(true);
    expect(doc.def.name).toBe('FROM JSON');
    view.openShare();
    view.el.shareIn.value = '{"broken": ';
    expect(await view.importText()).toBe(false);
  });

  it('Escape closes dialogs first, then asks before leaving with unsaved work', () => {
    const { view, doc, onExit } = mountEditor();
    view.openHelp();
    key(view.root, 'Escape');
    expect(view.el.dialog.classList.contains('hidden')).toBe(true);
    expect(onExit).not.toHaveBeenCalled();
    doc.movePoint(1, 5, 5);
    key(view.el.canvas, 'Escape');
    expect(onExit).not.toHaveBeenCalled();
    expect(view.el.status.textContent).toMatch(/again to leave/);
    key(view.el.canvas, 'Escape');
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('keeps a draft in storage and restores it', () => {
    const { view, doc, storage } = mountEditor();
    doc.setMeta({ name: 'DRAFTED' });
    view.update(2); // past the draft delay
    expect(JSON.parse(storage.getItem(DRAFT_KEY)).def.name).toBe('DRAFTED');
    const fresh = new EditorDocument();
    expect(restoreDraft(fresh, storage)).toBe(true);
    expect(fresh.def.name).toBe('DRAFTED');
    storage.setItem(DRAFT_KEY, '{oops');
    expect(restoreDraft(new EditorDocument(), storage)).toBe(false);
  });

  it('unmounts cleanly with its lifetime', () => {
    const { lifetime } = mountEditor();
    expect(document.getElementById('track-editor')).not.toBeNull();
    lifetime.dispose();
    expect(document.getElementById('track-editor')).toBeNull();
  });
});

describe('registerEditorScene', () => {
  it('registers TRACK_EDITOR and keeps the document across visits', () => {
    document.body.replaceChildren();
    /** @type {Map<string, any>} */
    const scenes = new Map();
    const router = { register: (state, scene) => scenes.set(state, scene) };
    const storage = new MemoryStorage();
    const api = registerEditorScene(router, { onTestDrive: () => {}, onExit: () => {}, document, storage });
    const scene = scenes.get(GameState.TRACK_EDITOR);
    expect(scene).toBeDefined();

    const visit = (payload) => {
      const lifetime = new Lifetime('scene');
      scene.enter({ lifetime, payload, from: GameState.MENU, router });
      return lifetime;
    };
    let lt = visit({ status: 'hello' });
    expect(api.view).not.toBeNull();
    expect(api.view.el.status.textContent).toBe('hello');
    api.doc.setMeta({ name: 'KEEP ME' });
    scene.update(0.016);
    lt.dispose();
    expect(api.view).toBeNull();
    expect(document.getElementById('track-editor')).toBeNull();

    lt = visit(undefined);
    expect(document.getElementById('te-name').value).toBe('KEEP ME');
    lt.dispose();

    // a new session restores the draft from storage
    const again = registerEditorScene({ register: () => {} }, { onTestDrive: () => {}, onExit: () => {}, document, storage });
    expect(again.doc.def.name).toBe('KEEP ME');
  });
});
