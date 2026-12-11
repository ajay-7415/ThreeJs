/**
 * CYBERDRIVE 2099 — Phase 9 Track Editor: undo/redo command stack
 * Invariants: undo/redo symmetry, drag merging, depth cap, dirty tracking, listener isolation,
 * failure atomicity, plus a seeded random-operation fuzz against a reference model.
 */

import { describe, it, expect, vi } from 'vitest';
import { CommandStack, createSetCommand } from '../src/editor/commandStack.js';
import { makeRng } from './helpers/editorFixtures.js';

/** A document that is a log of applied ids: every distinct history gives a distinct state. */
function makeDoc() {
  const doc = { log: [] };
  let next = 0;
  const push = (label) => {
    const id = next++;
    return { label: label || `cmd ${id}`, do: () => doc.log.push(id), undo: () => doc.log.pop() };
  };
  return { doc, push };
}

/** A draggable value with merge-able set commands. */
function makeDrag(stack, initial = 0) {
  const box = { v: initial };
  const move = (v, key = 'drag:p0') => stack.execute(createSetCommand({
    label: 'Move point', mergeKey: key, get: () => box.v, set: (x) => { box.v = x; }, value: v
  }));
  return { box, move };
}

describe('Phase 9 editor — command stack basics', () => {
  it('executes, undoes and redoes symmetrically', () => {
    const stack = new CommandStack();
    const { doc, push } = makeDoc();
    expect(stack.undo()).toBe(false);
    expect(stack.redo()).toBe(false);
    stack.execute(push('a'));
    stack.execute(push('b'));
    expect(doc.log).toEqual([0, 1]);
    expect(stack.getState().undoLabel).toBe('b');
    expect(stack.undo()).toBe(true);
    expect(doc.log).toEqual([0]);
    expect(stack.getState().redoLabel).toBe('b');
    expect(stack.redo()).toBe(true);
    expect(doc.log).toEqual([0, 1]);
  });

  it('drops the redo branch on a new command', () => {
    const stack = new CommandStack();
    const { doc, push } = makeDoc();
    stack.execute(push());
    stack.execute(push());
    stack.undo();
    stack.execute(push());
    expect(stack.canRedo).toBe(false);
    expect(doc.log).toEqual([0, 2]);
  });

  it('rejects malformed commands and a bad maxDepth', () => {
    const stack = new CommandStack();
    expect(() => stack.execute({})).toThrow(TypeError);
    expect(() => new CommandStack({ maxDepth: 0 })).toThrow(RangeError);
  });
});

describe('Phase 9 editor — drag merging', () => {
  it('merges a drag into one undo step that restores the pre-drag value', () => {
    const stack = new CommandStack();
    const { box, move } = makeDrag(stack, 5);
    expect(move(6)).toBe('executed');
    for (let v = 7; v <= 15; v++) expect(move(v)).toBe('merged');
    expect(stack.getState().undoDepth).toBe(1);
    stack.undo();
    expect(box.v).toBe(5);
    stack.redo();
    expect(box.v).toBe(15);
  });

  it('stops merging after sealMerge, a different key, undo, or a non-mergeable command', () => {
    const stack = new CommandStack();
    const { box, move } = makeDrag(stack, 0);
    move(1);
    move(2);
    stack.sealMerge();
    move(3);
    expect(stack.getState().undoDepth).toBe(2);
    move(4, 'drag:p1');
    expect(stack.getState().undoDepth).toBe(3);
    stack.undo();
    move(9, 'drag:p1');
    expect(stack.getState().undoDepth).toBe(3);
    const { push } = makeDoc();
    stack.execute(push());
    move(10, 'drag:p1');
    expect(stack.getState().undoDepth).toBe(5);
    stack.undo();
    stack.undo();
    stack.undo();
    expect(box.v).toBe(3);
  });

  it('does not merge into the saved step', () => {
    const stack = new CommandStack();
    const { box, move } = makeDrag(stack, 0);
    move(1);
    stack.markSaved();
    move(2);
    expect(stack.dirty).toBe(true);
    expect(stack.getState().undoDepth).toBe(2);
    stack.undo();
    expect(box.v).toBe(1);
    expect(stack.dirty).toBe(false);
  });
});

describe('Phase 9 editor — depth and dirty tracking', () => {
  it('caps history at maxDepth, dropping the oldest steps', () => {
    const stack = new CommandStack({ maxDepth: 3 });
    const { doc, push } = makeDoc();
    for (let i = 0; i < 5; i++) stack.execute(push());
    expect(stack.getState().undoDepth).toBe(3);
    while (stack.undo());
    expect(doc.log).toEqual([0, 1]);
  });

  it('is clean at start, dirty after edits, and clean again when undone to the save point', () => {
    const stack = new CommandStack();
    const { push } = makeDoc();
    expect(stack.dirty).toBe(false);
    stack.execute(push());
    expect(stack.dirty).toBe(true);
    stack.markSaved();
    expect(stack.dirty).toBe(false);
    stack.execute(push());
    stack.undo();
    expect(stack.dirty).toBe(false);
    stack.undo();
    expect(stack.dirty).toBe(true);
    stack.redo();
    expect(stack.dirty).toBe(false);
  });

  it('stays dirty when the saved state is branched off or trimmed away', () => {
    const stack = new CommandStack({ maxDepth: 2 });
    const { push } = makeDoc();
    stack.execute(push());
    stack.execute(push());
    stack.markSaved();
    stack.undo();
    stack.execute(push()); // saved state lived on the discarded redo branch
    expect(stack.dirty).toBe(true);
    while (stack.undo());
    expect(stack.dirty).toBe(true);

    const trim = new CommandStack({ maxDepth: 2 });
    trim.markSaved(); // saved = initial document
    trim.execute(push());
    trim.execute(push());
    trim.execute(push()); // initial document is no longer reachable
    while (trim.undo());
    expect(trim.dirty).toBe(true);
  });

  it('clear() resets history and baseline', () => {
    const stack = new CommandStack();
    const { push } = makeDoc();
    stack.execute(push());
    stack.clear();
    expect(stack.getState()).toMatchObject({ canUndo: false, canRedo: false, dirty: false });
    stack.execute(push());
    stack.clear({ keepDirty: true });
    expect(stack.dirty).toBe(true);
  });
});

describe('Phase 9 editor — listeners and failures', () => {
  it('notifies listeners with state and reason, and unsubscribes', () => {
    const stack = new CommandStack();
    const { push } = makeDoc();
    const seen = [];
    const off = stack.onChange((state, reason) => seen.push([reason, state.undoDepth, state.dirty]));
    stack.execute(push());
    stack.undo();
    stack.redo();
    stack.markSaved();
    off();
    stack.execute(push());
    expect(seen).toEqual([['execute', 1, true], ['undo', 0, false], ['redo', 1, true], ['save', 1, false]]);
  });

  it('isolates a throwing listener', () => {
    const onError = vi.fn();
    const stack = new CommandStack({ onError });
    const { doc, push } = makeDoc();
    const good = vi.fn();
    stack.onChange(() => { throw new Error('ui exploded'); });
    stack.onChange(good);
    stack.execute(push());
    expect(doc.log).toEqual([0]);
    expect(good).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('leaves the stack unchanged when do/undo throws', () => {
    const stack = new CommandStack();
    const { push } = makeDoc();
    stack.execute(push());
    expect(() => stack.execute({ do: () => { throw new Error('nope'); }, undo: () => {} })).toThrow('nope');
    expect(stack.getState().undoDepth).toBe(1);
    stack.execute({ label: 'fragile', do: () => {}, undo: () => { throw new Error('stuck'); } });
    expect(() => stack.undo()).toThrow('stuck');
    expect(stack.getState()).toMatchObject({ undoDepth: 2, redoDepth: 0, undoLabel: 'fragile' });
  });

  it('refuses re-entrant execution from inside a command', () => {
    const stack = new CommandStack();
    const { push } = makeDoc();
    expect(() => stack.execute({ do: () => stack.execute(push()), undo: () => {} })).toThrow(/re-entrant/);
    expect(stack.getState().undoDepth).toBe(0);
  });
});

describe('Phase 9 editor — command stack fuzz', () => {
  it('matches a reference model over random operation sequences', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const rng = makeRng(seed);
      const depth = 3 + Math.floor(rng() * 8);
      const stack = new CommandStack({ maxDepth: depth });
      const { doc, push } = makeDoc();
      let saved = JSON.stringify(doc.log);
      for (let step = 0; step < 200; step++) {
        const r = rng();
        if (r < 0.45) stack.execute(push());
        else if (r < 0.7) stack.undo();
        else if (r < 0.9) stack.redo();
        else {
          stack.markSaved();
          saved = JSON.stringify(doc.log);
        }
        const st = stack.getState();
        expect(st.undoDepth).toBeLessThanOrEqual(depth);
        expect(st.dirty).toBe(JSON.stringify(doc.log) !== saved);
      }
      // Undo-all then redo-all is the identity.
      const now = JSON.stringify(doc.log);
      const redoBefore = stack.getState().redoDepth;
      const undone = [];
      while (stack.undo()) undone.push(1);
      for (let i = 0; i < undone.length; i++) stack.redo();
      expect(JSON.stringify(doc.log)).toBe(now);
      expect(stack.getState().redoDepth).toBe(redoBefore);
    }
  });
});
