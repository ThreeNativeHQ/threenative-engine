/**
 * PRD-961: a write to a material, texture or render-target field the owned renderer does not port.
 * three keeps the value and draws with it; here the write stayed a plain value with no effect,
 * which a game could not see. It now warns once per field per process, naming the field, and keeps
 * the value readable (a throw would crash games that also run on upstream three). The fields come
 * from `src/unsupported-field-table.ts`, which the sweep writes from the gaps upstream three answers
 * and the engine does not, keeping only fields three/webgpu reads (`unpackAlignment` and the line
 * widths are ignored there too); `sweep.ts --check` fails when the file drifts from the baseline.
 * A prototype accessor makes `"field" in object` true, so a write of undefined or of upstream's own
 * default stays silent (`if ("wireframe" in material) material.wireframe = false` is not a use). A field the engine binds, or an own property an instance defines, is untouched.
 */

/**
 * `[[Class, { field: default }], ...]`: the fields a class has upstream, that three/webgpu reads, and the
 * renderer does not port. `default` is upstream's value (`null` when it is an object or unknown): a
 * write of it, or of undefined, changes nothing upstream either, so it stays silent.
 */
export type UnsupportedFieldTable = readonly (readonly [
  string,
  Readonly<Record<string, boolean | number | string | null>>,
])[];

type Prototype = Record<string, unknown> & object;

/** Process-wide, so a second engine instance does not repeat a warning. */
const warned = new Set<string>();

/** Testing only: forget which fields already warned. */
export function resetUnsupportedFieldWarnings(): void {
  warned.clear();
}

/**
 * Defines a warn-once accessor for each listed field its engine class does not bind. Reads answer
 * the last written value (undefined before a write), as a plain property did. Returns the
 * `Class.field` names it covered.
 */
export function defineUnsupportedFieldWarnings(
  table: UnsupportedFieldTable,
  classes: Readonly<Record<string, unknown>>,
  warn: (message: string) => void = (message) => console.warn(message),
): string[] {
  const defined: string[] = [];
  for (const [name, fields] of table) {
    const prototype = (classes[name] as { prototype?: Prototype } | undefined)?.prototype;
    if (prototype === undefined) continue;
    for (const [field, fallback] of Object.entries(fields)) {
      if (field in prototype) continue;
      const values = new WeakMap<object, unknown>();
      Object.defineProperty(prototype, field, {
        configurable: true,
        enumerable: false,
        get(this: object) {
          return values.get(this);
        },
        set: function tnUnsupportedWrite(this: object, value: unknown) {
          if (value !== undefined && value !== fallback && !warned.has(field)) {
            warned.add(field);
            warn(
              `TN_NATIVE_FIELD_UNSUPPORTED: ${this.constructor?.name || name}.${field} is not rendered by the owned engine; the value is kept and has no effect. Set engine: "threejs" to render it.`,
            );
          }
          values.set(this, value);
        },
      });
      defined.push(`${name}.${field}`);
    }
  }
  return defined;
}

/** The lit node materials whose lighting model three builds in JS and the owned engine builds in C++. */
const LIT_NODE_MATERIALS = [
  "MeshStandardNodeMaterial",
  "MeshPhysicalNodeMaterial",
  "MeshLambertNodeMaterial",
  "MeshPhongNodeMaterial",
] as const;

/** A TSL node as the capture composes it: a sum grows by `add`. */
interface ICapturedNode {
  add(other: unknown): ICapturedNode;
  mul(other: unknown): ICapturedNode;
}

/** The flags of core's prototype hooks (rough diffuse, Two Sided Foliage), whose terms the engine shades in C++. */
const ENGINE_SHADED_FLAGS = ["roughDiffuse", "twoSidedFoliage"] as const;

/**
 * PRD-1011, PRD-1008: three's `NodeMaterial.setupLightingModel(builder)`, which a game replaces to add its own light
 * terms (the portrait skin's d'Eon diffusion, the teeth's mouth aperture, the nails' palm bounce). The owned engine builds
 * the lighting in C++. A replacement on an instance runs once here with a recording base model and the engine's
 * `tnLightDirection` and `tnLightColor` placeholders: the light colour its base `direct` receives and the terms it adds to
 * `reflectedLight` become the material's `__tnDirectLightColorNode`, `__tnDirectDiffuseNode` and `__tnDirectSpecularNode`, which
 * standard.cpp lowers once per light, as three calls `model.direct` per light. Other model members are not captured and
 * warn by name. A replacement that cannot be captured (no such slots, a throw) warns once, by name, and the engine's own
 * lighting draws. The base answered for `bind` throws if called outside a capture. A class-wide write stays silent: core's
 * rough diffuse and Two Sided Foliage hooks patch the prototype for layers the engine shades in C++, so a capture reads
 * their flags as off. Returns the `Class.setupLightingModel` names it covered; a class that binds the method is left alone.
 */
export function defineLightingModelOverrides(
  classes: Readonly<Record<string, unknown>>,
  warn: (message: string) => void = (message) => console.warn(message),
): string[] {
  const defined: string[] = [];
  let recording = false;
  let baseColor: unknown;
  const base = function setupLightingModel() {
    if (!recording)
      throw new Error(
        "TN_NATIVE_LIGHTING_MODEL: the owned engine builds the lighting model in C++; setupLightingModel is never called there",
      );
    return {
      direct(input: { readonly lightColor: unknown }) {
        baseColor = input.lightColor;
      },
    };
  };
  const tsl = () =>
    ((classes as { tsl?: Record<string, unknown> }).tsl ?? classes) as Record<string, unknown>;
  const sum = () => {
    let total: ICapturedNode | null = null;
    return {
      addAssign(value: ICapturedNode) {
        total = total === null ? value : total.add(value);
      },
      get total() {
        return total;
      },
    };
  };
  // Runs the replacement once over placeholders; false when it cannot be captured.
  const capture = (material: Record<string, unknown>, setup: unknown, key: string): boolean => {
    const direction = tsl().tnLightDirection as ICapturedNode | undefined;
    const color = tsl().tnLightColor as ICapturedNode | undefined;
    if (direction === undefined || color === undefined || typeof setup !== "function") return false;
    if (!("__tnDirectLightColorNode" in material)) return false;
    const diffuse = sum();
    const specular = sum();
    // The flags read as off for the capture, own values and accessors alike, then come back as they were.
    const shadowed = ENGINE_SHADED_FLAGS.map(
      (flag) => [flag, Object.getOwnPropertyDescriptor(material, flag)] as const,
    ).filter(([, own]) => own?.configurable !== false);
    for (const [flag] of shadowed)
      Object.defineProperty(material, flag, { configurable: true, writable: true, value: false });
    recording = true;
    baseColor = undefined;
    try {
      const model = (setup as (builder: unknown) => Record<string, unknown>).call(material, {});
      const direct = model.direct as (input: unknown, builder: unknown) => void;
      direct.call(
        model,
        {
          lightDirection: direction,
          lightColor: color,
          reflectedLight: { directDiffuse: diffuse, directSpecular: specular },
        },
        {},
      );
      const ignored = Object.keys(model).filter((member) => member !== "direct");
      if (ignored.length > 0)
        warn(
          `TN_NATIVE_FIELD_UNSUPPORTED: ${key} replaces ${ignored.join(", ")}; the owned engine renders only its direct term.`,
        );
    } catch {
      return false;
    } finally {
      recording = false;
      for (const [flag, own] of shadowed) {
        delete material[flag];
        if (own !== undefined) Object.defineProperty(material, flag, own);
      }
    }
    // A replacement that never calls the base direct term drops it: the light colour it receives is zero. A term the
    // engine refuses (a node it does not own) clears all three, and the engine's own lighting draws.
    const terms: [string, unknown][] = [
      [
        "__tnDirectLightColorNode",
        baseColor === color ? null : ((baseColor as ICapturedNode | undefined) ?? color.mul(0)),
      ],
      ["__tnDirectDiffuseNode", diffuse.total],
      ["__tnDirectSpecularNode", specular.total],
    ];
    try {
      for (const [slot, term] of terms) material[slot] = term;
    } catch {
      for (const [slot] of terms) material[slot] = null;
      return false;
    }
    return true;
  };
  // Each lit class gets its own accessor, so a write on a subclass prototype stays that class's (core's foliage patch).
  const accessors = new WeakSet<object>();
  const bindsOwn = (prototype: object): boolean => {
    for (let at: object | null = prototype; at !== null; at = Object.getPrototypeOf(at))
      if (Object.hasOwn(at, "setupLightingModel")) return !accessors.has(at);
    return false;
  };
  for (const name of LIT_NODE_MATERIALS) {
    const prototype = (classes[name] as { prototype?: Prototype } | undefined)?.prototype;
    if (prototype === undefined || bindsOwn(prototype)) continue;
    accessors.add(prototype);
    const replaced = new WeakMap<object, unknown>();
    let classWide: unknown = base;
    Object.defineProperty(prototype, "setupLightingModel", {
      configurable: true,
      enumerable: false,
      get(this: object) {
        return replaced.get(this) ?? classWide;
      },
      set: function tnUnsupportedWrite(this: object, value: unknown) {
        if (this === prototype) {
          classWide = value;
          return;
        }
        const key = `${name}.setupLightingModel`;
        replaced.set(this, value);
        if (value === classWide || capture(this as Record<string, unknown>, value, key)) return;
        if (!warned.has(key)) {
          warned.add(key);
          warn(
            `TN_NATIVE_FIELD_UNSUPPORTED: ${key} is not rendered by the owned engine; its own physical lighting draws without the replacement's terms. Set engine: "threejs" to render it.`,
          );
        }
      },
    });
    defined.push(`${name}.setupLightingModel`);
  }
  return defined;
}
