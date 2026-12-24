// @ts-check
/**
 * CYBERDRIVE 2099 — Gets the graphics card ready behind the loading screen.
 *
 * A shader is finished, and a model or picture sent to the graphics card, only when it is first
 * drawn. What first shows up in the middle of a race would stop the picture for that long, so
 * everything in the scene, hidden or not, is compiled and then drawn once beforehand: a few
 * objects at a time, waiting for the graphics card after each step, into a single pixel.
 */


/** Objects drawn per step. */
const STEP_SIZE = 6;
/** Longest wait for the compiler; the drawing afterwards waits for whatever is left. */
const MAX_COMPILE_MS = 8000;
/** Longest wait for the graphics card after one step. */
const MAX_STEP_MS = 2000;

/** @param {number} ms @returns {Promise<void>} */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {import('three').Object3D} root @returns {import('three').Object3D[]} everything that is drawn, hidden or not */
export function listDrawables(root) {
  /** @type {import('three').Object3D[]} */
  const list = [];
  root.traverse((object) => {
    const o = /** @type {any} */ (object);
    if (o.isMesh || o.isPoints || o.isLine || o.isSprite) list.push(object);
  });
  return list;
}

/**
 * Run `draw` while the camera sees exactly `objects`, wherever they are and even if they or
 * their parents are hidden, then put everything back. Lights stay as they are: another number
 * of lights means other shaders.
 * @param {import('three').Object3D} root
 * @param {import('three').Object3D[]} objects
 * @param {import('three').Camera} camera
 * @param {() => void} draw
 */
export function withOnlyShown(root, objects, camera, draw) {
  const wanted = new Set(objects);
  /** @type {Array<() => void>} */
  const restore = [];
  root.traverse((object) => {
    const o = /** @type {any} */ (object);
    if (o.isLight) return;
    const { visible, frustumCulled, count, autoUpdate } = o;
    const mask = o.layers.mask;
    restore.push(() => {
      o.visible = visible;
      o.frustumCulled = frustumCulled;
      o.layers.mask = mask;
      if (o.isInstancedMesh) o.count = count;
      if (o.isLOD) o.autoUpdate = autoUpdate;
    });
    o.visible = true;
    o.frustumCulled = false;
    o.layers.mask = wanted.has(object) ? camera.layers.mask : 0;
    if (o.isInstancedMesh && count === 0) o.count = 1; // no instances would mean no draw call
    if (o.isLOD) o.autoUpdate = false; // it would hide all levels but one again
  });
  try {
    draw();
  } finally {
    for (const undo of restore) undo();
  }
}

/**
 * Wait, without blocking the page, until the graphics card has done all it was given.
 * @param {WebGL2RenderingContext} gl
 */
async function gpuDone(gl) {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return; // lost context
  gl.flush();
  const until = performance.now() + MAX_STEP_MS;
  do await pause(0);
  while (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.UNSIGNALED && performance.now() < until);
  gl.deleteSync(fence);
}

/**
 * three.js builds a different shader for the screen (with tone mapping) than for a buffer, so
 * this needs the buffer the scene is really drawn into: shaders made for the other one are
 * never used, and the real ones are then built in the middle of the race.
 * @param {import('three').WebGLRenderer} renderer
 * @param {import('three').Scene} scene
 * @param {import('three').Camera} camera
 * @param {import('three').WebGLRenderTarget|null} target  null when the scene is drawn to the screen
 * @param {(share: number) => void} [onProgress]  0..1
 */
export async function prewarmScene(renderer, scene, camera, target, onProgress = () => {}) {
  const gl = /** @type {WebGL2RenderingContext} */ (renderer.getContext());
  /** @param {() => void} work */
  const intoTarget = (work) => {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    try {
      work();
    } finally {
      renderer.setRenderTarget(previous);
    }
  };

  // The shaders are chosen before the first await; only the waiting is asynchronous.
  /** @type {Promise<unknown>} */
  let compiled = Promise.resolve();
  intoTarget(() => { compiled = renderer.compileAsync(scene, camera); });
  await Promise.race([compiled, pause(MAX_COMPILE_MS)]);

  const list = listDrawables(scene);
  for (let i = 0; i < list.length && !gl.isContextLost(); i += STEP_SIZE) {
    withOnlyShown(scene, list.slice(i, i + STEP_SIZE), camera, () => {
      if (target) {
        target.scissor.set(0, 0, 1, 1);
        target.scissorTest = true;
      }
      try {
        intoTarget(() => renderer.render(scene, camera));
      } finally {
        if (target) {
          target.scissor.set(0, 0, target.width, target.height);
          target.scissorTest = false;
        }
      }
    });
    await gpuDone(gl);
    onProgress(Math.min(1, (i + STEP_SIZE) / list.length));
  }
}
