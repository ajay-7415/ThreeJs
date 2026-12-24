import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { RenderEngine } from '../src/graphics/renderer.js';
import { listDrawables, withOnlyShown } from '../src/graphics/shaderPrewarm.js';

const UNSIGNALED = 0x9118;
const SIGNALED = 0x9119;

/** A scene with everything that hides things: a hidden group, an empty instance pool, levels of detail. */
function buildScene() {
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  group.visible = false;
  const mesh = new THREE.Mesh();
  const pool = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 4);
  pool.count = 0;
  pool.visible = false;
  const lod = new THREE.LOD();
  const near = new THREE.Mesh();
  const far = new THREE.Mesh();
  far.visible = false;
  lod.addLevel(near, 0).addLevel(far, 50);
  const light = new THREE.PointLight();
  light.visible = false;
  group.add(mesh, pool);
  scene.add(group, lod, light);
  return { scene, group, mesh, pool, lod, near, far, light };
}

const stateOf = (scene) => {
  const out = [];
  scene.traverse((o) => out.push([o.visible, o.frustumCulled, o.layers.mask, o.count, o.autoUpdate]));
  return out;
};

describe('withOnlyShown', () => {
  it('shows exactly the wanted objects, hidden ones too, and puts everything back', () => {
    const { scene, group, mesh, pool, lod, far, light } = buildScene();
    const camera = new THREE.PerspectiveCamera();
    const before = stateOf(scene);
    withOnlyShown(scene, [pool, far], camera, () => {
      expect([group.visible, pool.visible, pool.count, far.visible, lod.autoUpdate]).toEqual([true, true, 1, true, false]);
      expect([mesh, pool, far].map((o) => o.layers.test(camera.layers))).toEqual([false, true, true]);
      expect(light.visible).toBe(false); // another number of lights would mean other shaders
    });
    expect(stateOf(scene)).toEqual(before);
  });

  it('puts everything back when drawing fails', () => {
    const { scene, pool } = buildScene();
    const before = stateOf(scene);
    expect(() => withOnlyShown(scene, [pool], new THREE.PerspectiveCamera(), () => { throw new Error('lost'); })).toThrow('lost');
    expect(stateOf(scene)).toEqual(before);
  });
});

/** A renderer that only writes down what it is asked to do. */
function fakeRenderer({ lost = false } = {}) {
  let bound = null;
  /** @type {any[]} */
  const log = [];
  let asked = 0;
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117, SYNC_STATUS: 0x9114, UNSIGNALED,
    fenceSync: () => { asked = 0; return {}; },
    flush: () => {},
    getSyncParameter: () => (++asked < 3 ? UNSIGNALED : SIGNALED),
    deleteSync: () => log.push(['card done']),
    isContextLost: () => lost
  };
  const renderer = {
    getContext: () => gl,
    getRenderTarget: () => bound,
    setRenderTarget: (t) => { bound = t; },
    compileAsync: () => { log.push(['compile', bound]); return Promise.resolve(); },
    render: (scene, camera) => log.push(['draw', bound, listDrawables(scene).filter((o) => o.layers.test(camera.layers)).length, bound?.scissorTest])
  };
  return { renderer, log, isBound: () => bound };
}

describe('prewarmShaders', () => {
  function engineWith(fake) {
    const engine = new RenderEngine();
    engine.scene = buildScene().scene;
    for (let i = 0; i < 6; i++) engine.scene.add(new THREE.Mesh());
    engine.renderer = /** @type {any} */ (fake.renderer);
    return engine;
  }

  it('compiles for the buffer the scene is really drawn into, then draws everything in steps', async () => {
    const fake = fakeRenderer();
    const engine = engineWith(fake);
    const target = new THREE.WebGLRenderTarget(64, 32);
    const progress = [];
    await engine.prewarmShaders(new THREE.PerspectiveCamera(), target, (share) => progress.push(share));
    expect(fake.log).toEqual([
      ['compile', target],
      ['draw', target, 6, true], ['card done'], // the next step waits for the graphics card
      ['draw', target, 4, true], ['card done']
    ]);
    expect(progress).toEqual([0.6, 1]);
    expect(fake.isBound()).toBe(null);
    expect([target.scissorTest, target.scissor.z, target.scissor.w]).toEqual([false, 64, 32]);
  });

  it('draws nothing when the graphics context is lost', async () => {
    const fake = fakeRenderer({ lost: true });
    await engineWith(fake).prewarmShaders(new THREE.PerspectiveCamera());
    expect(fake.log).toEqual([['compile', null]]);
  });
});
