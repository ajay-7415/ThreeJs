/**
 * ESLint rule: no-hot-path-alloc (GEMINI.md §1.2)
 *
 * Flags allocations inside functions that run every frame or every fixed step:
 *   - `new THREE.Vector3()` / `new Vector3()` and the other math/value types
 *   - `.clone()` calls
 *   - spread into new arrays/objects (`[...a]`, `{...o}`)
 *
 * A function counts as hot when its name matches `hotNames` (update, step, tick,
 * render, poll, interpolate... by default). Nested functions inside a hot function
 * are hot too, because they are usually per-frame callbacks.
 *
 * Opt out for a one-off with `// eslint-disable-next-line local/no-hot-path-alloc`
 * and a reason, e.g. code that only runs on a level load.
 */

const DEFAULT_HOT_NAMES = [
  '^update$', '^_?update[A-Z]\\w*$', '^step$', '^_?step[A-Z]\\w*$', '^_tick$', '^tick$',
  '^render$', '^poll$', '^interpolate\\w*$', '^_?simulate\\w*$', '^fixedUpdate$'
];

const DEFAULT_ALLOC_TYPES = [
  'Vector2', 'Vector3', 'Vector4', 'Matrix3', 'Matrix4', 'Quaternion', 'Euler', 'Color',
  'Box2', 'Box3', 'Sphere', 'Ray', 'Plane', 'Line3', 'Triangle', 'Frustum', 'Spherical', 'Cylindrical'
];

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow per-frame allocation in hot-path functions (GEMINI §1.2)' },
    schema: [
      {
        type: 'object',
        properties: {
          hotNames: { type: 'array', items: { type: 'string' } },
          allocTypes: { type: 'array', items: { type: 'string' } },
          checkSpread: { type: 'boolean' }
        },
        additionalProperties: false
      }
    ],
    messages: {
      newType: "Allocation 'new {{type}}()' inside hot path '{{fn}}'. Use a module-level scratch object (e.g. _v1).",
      clone: "'.clone()' inside hot path '{{fn}}' allocates every frame. Copy into a scratch object instead.",
      spread: "Spread inside hot path '{{fn}}' allocates a new {{kind}} every frame."
    }
  },

  create(context) {
    const opts = context.options[0] || {};
    const hotRes = (opts.hotNames || DEFAULT_HOT_NAMES).map((s) => new RegExp(s));
    const allocTypes = new Set(opts.allocTypes || DEFAULT_ALLOC_TYPES);
    const checkSpread = opts.checkSpread !== false;

    /** Stack of names of the enclosing hot functions (null = not hot). */
    const stack = [];

    function functionName(node) {
      if (node.id && node.id.name) return node.id.name;
      const p = node.parent;
      if (!p) return null;
      if ((p.type === 'MethodDefinition' || p.type === 'Property' || p.type === 'PropertyDefinition') && p.key) {
        return p.key.name || (p.key.value != null ? String(p.key.value) : null);
      }
      if (p.type === 'VariableDeclarator' && p.id && p.id.type === 'Identifier') return p.id.name;
      if (p.type === 'AssignmentExpression' && p.left.type === 'MemberExpression' && p.left.property) {
        return p.left.property.name || null;
      }
      return null;
    }

    function enter(node) {
      const outerHot = stack.length ? stack[stack.length - 1] : null;
      const name = functionName(node);
      const selfHot = name && hotRes.some((re) => re.test(name)) ? name : null;
      stack.push(selfHot || outerHot);
    }
    function exit() {
      stack.pop();
    }
    function hotName() {
      return stack.length ? stack[stack.length - 1] : null;
    }

    return {
      FunctionDeclaration: enter,
      'FunctionDeclaration:exit': exit,
      FunctionExpression: enter,
      'FunctionExpression:exit': exit,
      ArrowFunctionExpression: enter,
      'ArrowFunctionExpression:exit': exit,

      NewExpression(node) {
        const fn = hotName();
        if (!fn) return;
        const c = node.callee;
        let type = null;
        if (c.type === 'Identifier') type = c.name;
        else if (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier') type = c.property.name;
        if (type && allocTypes.has(type)) {
          context.report({ node, messageId: 'newType', data: { type, fn } });
        }
      },

      CallExpression(node) {
        const fn = hotName();
        if (!fn) return;
        const c = node.callee;
        if (c.type === 'MemberExpression' && !c.computed && c.property.name === 'clone' && node.arguments.length === 0) {
          context.report({ node, messageId: 'clone', data: { fn } });
        }
      },

      SpreadElement(node) {
        if (!checkSpread) return;
        const fn = hotName();
        if (!fn) return;
        const p = node.parent;
        if (p.type === 'ArrayExpression') context.report({ node, messageId: 'spread', data: { fn, kind: 'array' } });
        else if (p.type === 'ObjectExpression') context.report({ node, messageId: 'spread', data: { fn, kind: 'object' } });
      }
    };
  }
};
