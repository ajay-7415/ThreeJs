/**
 * Expansion Phase 2b — editor document (undoable edits, validation) and plan view math.
 */

import { describe, it, expect } from 'vitest';
import { EditorDocument, createStarterTrack } from '../src/editor/editorDocument.js';
import { PlanView } from '../src/editor/planView.js';
import { sanitizeTrackDef, LIMITS } from '../src/editor/trackSchema.js';
import { makeOvalTrack } from './helpers/editorFixtures.js';

describe('EditorDocument', () => {
  it('starts with a raceable starter circuit', () => {
    const doc = new EditorDocument();
    expect(sanitizeTrackDef(createStarterTrack()).ok).toBe(true);
    const errors = doc.report.issues.filter((i) => i.severity === 'error');
    expect(errors).toEqual([]);
    expect(doc.report.valid).toBe(true);
    expect(doc.length).toBeGreaterThan(1000);
    expect(doc.dirty).toBe(false);
  });

  it('drags merge into one undo step until endDrag()', () => {
    const doc = new EditorDocument();
    const p0 = { ...doc.def.controlPoints[3] };
    for (let k = 1; k <= 10; k++) doc.movePoint(3, p0.x + k, p0.z - k);
    doc.endDrag();
    doc.movePoint(3, p0.x + 50, p0.z);
    expect(doc.def.controlPoints[3].x).toBe(p0.x + 50);
    doc.undo();
    expect(doc.def.controlPoints[3]).toMatchObject({ x: p0.x + 10, z: p0.z - 10 });
    doc.undo();
    expect(doc.def.controlPoints[3]).toMatchObject({ x: p0.x, z: p0.z });
    expect(doc.dirty).toBe(false);
    doc.redo();
    expect(doc.def.controlPoints[3].x).toBe(p0.x + 10);
    expect(doc.dirty).toBe(true);
  });

  it('invalidates geometry and validation on every change', () => {
    const doc = new EditorDocument();
    const r0 = doc.report;
    const len0 = doc.length;
    const rev = doc.revision;
    doc.movePoint(0, doc.def.controlPoints[0].x + 80, doc.def.controlPoints[0].z);
    expect(doc.revision).toBeGreaterThan(rev);
    expect(doc.report).not.toBe(r0);
    expect(doc.length).not.toBe(len0);
  });

  it('inserts points on the curve and refuses to drop below the minimum', () => {
    const doc = new EditorDocument();
    const n = doc.def.controlPoints.length;
    const idx = doc.insertPointAfter(2);
    expect(idx).toBe(3);
    expect(doc.def.controlPoints).toHaveLength(n + 1);
    expect(doc.selection).toEqual({ kind: 'point', index: 3 });
    // the new point lies between its neighbours
    const [a, m, b] = doc.def.controlPoints.slice(2, 5);
    expect(Math.hypot(m.x - a.x, m.z - a.z)).toBeLessThan(Math.hypot(b.x - a.x, b.z - a.z));
    doc.undo();
    expect(doc.def.controlPoints).toHaveLength(n);

    const small = new EditorDocument({ def: { ...makeOvalTrack(), controlPoints: makeOvalTrack().controlPoints.slice(0, LIMITS.MIN_POINTS) } });
    expect(small.deletePoint(0)).toBe(false);
  });

  it('clamps point edits to the schema limits', () => {
    const doc = new EditorDocument();
    doc.setPoint(1, { y: 1e9, bank: 99 });
    expect(doc.def.controlPoints[1].y).toBe(LIMITS.COORD_MAX);
    expect(doc.def.controlPoints[1].bank).toBe(LIMITS.BANK_MAX);
    expect(doc.toTrackDef().ok).toBe(true);
  });

  it('places features with snapping, edits and deletes them undoably', () => {
    const doc = new EditorDocument();
    const res = doc.addFeature('tunnel', 400);
    expect(res.ok).toBe(true);
    expect(doc.def.featureZones).toHaveLength(1);
    expect(doc.selection).toEqual({ kind: 'feature', index: 0 });
    const z = doc.def.featureZones[0];
    expect(z.endS - z.startS).toBeGreaterThan(50);

    // an overlapping ramp is moved to a legal spot or refused, never overlapping silently
    const ramp = doc.addFeature('ramp', z.startS + 20);
    if (ramp.ok) {
      const r = doc.def.featureZones[ramp.index];
      expect(r.endS <= z.startS || r.startS >= z.endS).toBe(true);
    } else {
      expect(ramp.message).toMatch(/Cannot place/);
    }

    const t = doc.def.featureZones.findIndex((f) => f.type === 'tunnel');
    doc.setFeature(t, { endS: doc.def.featureZones[t].startS + 300 });
    expect(doc.def.featureZones[t].endS - doc.def.featureZones[t].startS).toBe(300);
    doc.deleteFeature(t);
    expect(doc.def.featureZones.find((f) => f.type === 'tunnel')).toBeUndefined();
    doc.undo();
    expect(doc.def.featureZones.find((f) => f.type === 'tunnel')).toBeDefined();
  });

  it('merges consecutive name edits into one undo step', () => {
    const doc = new EditorDocument();
    for (const name of ['N', 'NE', 'NEO', 'NEON']) doc.setMeta({ name });
    expect(doc.def.name).toBe('NEON');
    doc.undo();
    expect(doc.def.name).toBe('NEW CIRCUIT');
    doc.setMeta({ paletteId: 3, weather: 'MATRIX_CODE', bankGain: 1.234, closed: true });
    expect(doc.def).toMatchObject({ paletteId: 3, weather: 'MATRIX_CODE', bankGain: 1.23 });
    doc.setMeta({ weather: 'NOT_A_WEATHER', paletteId: 999 });
    expect(doc.def.weather).toBe('MATRIX_CODE');
    expect(doc.def.paletteId).toBeLessThan(999);
  });

  it('load() replaces the document and history; bad input is refused', () => {
    const doc = new EditorDocument();
    doc.movePoint(0, 1, 1);
    expect(doc.load({ junk: true }).ok).toBe(false);
    expect(doc.load(makeOvalTrack(), { libraryId: 'abc' }).ok).toBe(true);
    expect(doc.def.name).toBe('TEST OVAL');
    expect(doc.libraryId).toBe('abc');
    expect(doc.stack.canUndo).toBe(false);
    expect(doc.dirty).toBe(false);
  });

  it('notifies listeners and keeps the selection in range', () => {
    const doc = new EditorDocument();
    const reasons = [];
    doc.onChange((_d, r) => reasons.push(r));
    doc.select({ kind: 'point', index: doc.def.controlPoints.length - 1 });
    doc.deletePoint(doc.def.controlPoints.length - 1);
    expect(doc.selection.index).toBeLessThan(doc.def.controlPoints.length);
    expect(reasons).toContain('select');
    expect(reasons).toContain('execute');
  });
});

describe('PlanView', () => {
  it('round-trips world and screen coordinates and zooms about the cursor', () => {
    const view = new PlanView(null);
    view.resize(800, 600);
    const doc = new EditorDocument();
    view.fit(doc);
    const s = view.worldToScreen(123, -456, { x: 0, y: 0 });
    const w = view.screenToWorld(s.x, s.y, { x: 0, y: 0 });
    expect(w.x).toBeCloseTo(123, 9);
    expect(w.y).toBeCloseTo(-456, 9);

    const before = view.screenToWorld(300, 200, { x: 0, y: 0 });
    view.zoomAt(300, 200, 2);
    const after = view.screenToWorld(300, 200, { x: 0, y: 0 });
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('fits the whole track inside the view', () => {
    const view = new PlanView(null);
    view.resize(640, 480);
    const doc = new EditorDocument();
    view.fit(doc, 20);
    for (const c of doc.def.controlPoints) {
      const o = view.worldToScreen(c.x, c.z, { x: 0, y: 0 });
      expect(o.x).toBeGreaterThanOrEqual(19);
      expect(o.x).toBeLessThanOrEqual(621);
      expect(o.y).toBeGreaterThanOrEqual(19);
      expect(o.y).toBeLessThanOrEqual(461);
    }
  });

  it('hit-tests control points, the road and features', () => {
    const view = new PlanView(null);
    view.resize(800, 600);
    const doc = new EditorDocument();
    view.fit(doc);
    const c = doc.def.controlPoints[5];
    const o = view.worldToScreen(c.x, c.z, { x: 0, y: 0 });
    expect(view.hitPoint(doc, o.x + 3, o.y - 2)).toBe(5);
    expect(view.hitPoint(doc, 5, 5)).toBe(-1);

    const s = view.hitTrackS(doc, o.x, o.y);
    expect(Math.abs(s - doc.sampler.sAtControlPoint(5))).toBeLessThan(15);
    expect(view.hitTrackS(doc, 400, 300, 5)).toBeNull(); // the infield is not road

    doc.addFeature('tunnel', s);
    const f = doc.def.featureZones[0];
    const mid = { x: 0, y: 0, z: 0 };
    doc.sampler.pointAt((f.startS + f.endS) / 2, mid);
    const m = view.worldToScreen(mid.x, mid.z, { x: 0, y: 0 });
    expect(view.hitFeature(doc, m.x, m.y)).toBe(0);
  });

  it('draw() is a safe no-op without a 2D context', () => {
    const view = new PlanView(null);
    expect(() => view.draw(new EditorDocument(), { placing: 'ramp' })).not.toThrow();
  });
});
