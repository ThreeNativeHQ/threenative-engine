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
