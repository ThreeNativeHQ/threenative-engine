/**
 * PRD-961: a write to a material, texture or render-target field the owned renderer does not port.
 * three keeps the value and draws with it; here the write stayed a plain value with no effect,
 * which a game could not see. It now warns once per field per process, naming the field, and keeps
 * the value readable (a throw would crash games that also run on upstream three). The fields come
 * from `api/unsupported-fields.json`, which the sweep writes from the gaps upstream three answers
 * and the engine does not; `sweep.ts --check` fails when the file drifts from the baseline. A field the engine binds, or an own property an instance defines, is untouched.
 */

/** `{ Class: [field, ...] }`: the fields a class has upstream and the renderer does not port. */
export type UnsupportedFieldTable = Readonly<Record<string, readonly string[]>>;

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
  for (const [name, fields] of Object.entries(table)) {
    const prototype = (classes[name] as { prototype?: Prototype } | undefined)?.prototype;
    if (prototype === undefined) continue;
    for (const field of fields) {
      if (field in prototype) continue;
      const values = new WeakMap<object, unknown>();
      Object.defineProperty(prototype, field, {
        configurable: true,
        enumerable: false,
        get(this: object) {
          return values.get(this);
        },
        set: function tnUnsupportedWrite(this: object, value: unknown) {
          if (!warned.has(field)) {
            warned.add(field);
            warn(
              `TN_NATIVE_FIELD_UNSUPPORTED: ${name}.${field} is not rendered by the owned engine; the value is kept and has no effect. Set engine: "threejs" to render it.`,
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
