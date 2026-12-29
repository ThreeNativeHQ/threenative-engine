/**
 * Texture and BufferAttribute `updateRanges` as three's live array of `{ start, count }` records, on the web facade.
 * The engine hands the getter canonical JSON and takes ranges through `addUpdateRange` and
 * `clearUpdateRanges`. Push appends validated records directly; other mutations replay the array.
 * An explicit clear supplies the next empty snapshot; other reads still observe native upload clears.
 * The V8 adapter installs the same surface (adapters/v8/adapter.cpp, rangesSource).
 */
interface IRange {
  start: number;
  count: number;
}

const MUTATORS = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
]);

const UPLOAD_RANGES = Symbol("tnUploadRanges");

const MERGE_UPDATE_RANGE = "__tnMergeUpdateRange";

interface IMergeableRange {
  start: number;
  count: number;
}

/** Adds a range, widening the last one when the two touch or overlap, as core's addRange does. */
function mergeRange(ranges: IMergeableRange[], start: number, count: number): void {
  const last = ranges[ranges.length - 1];
  if (last === undefined || start > last.start + last.count || start + count < last.start) {
    ranges.push({ start, count });
    return;
  }
  const newStart = Math.min(last.start, start);
  last.count = Math.max(last.start + last.count, start + count) - newStart;
  last.start = newStart;
}

/**
 * The `{ start, count }` element ranges the attribute's next upload sends, or none for the whole array,
 * as three's `WebGPUAttributeUtils.updateAttribute` reads `updateRanges`. Malformed engine JSON throws.
 */
export function uploadRanges(attribute: object): readonly IRange[] {
  const read = Reflect.get(attribute, UPLOAD_RANGES) as
    | (() => string | readonly IRange[])
    | undefined;
  const json = read?.call(attribute) ?? "[]";
  if (json === "[]") return [];
  if (typeof json !== "string") return json;
  const ranges = JSON.parse(json) as unknown;
  if (!Array.isArray(ranges))
    throw new TypeError(`TN_NATIVE_UNSUPPORTED updateRanges: expected a JSON array, got ${json}`);
  return ranges as IRange[];
}

// What was added since a clear, right until the next upload: the usual clear, add and `needsUpdate` of a
// frame then reads no JSON back from the engine.
const known = new WeakMap<object, { at: number; ranges: IRange[] }>();
/** Attributes cleared through the facade with nothing added since. */
const emptied = new WeakSet<object>();

/** Uploads so far. Each one makes the engine clear the ranges it sent. */
let uploads = 0;

/** Called where the engine uploads: before a draw, and in a read that runs the queued kernels. */
export function noteUpload(): void {
  uploads += 1;
}

/** An engine call changed the attribute's ranges behind the facade: the next reader asks the engine. */
export function forgetUploadRanges(attribute: object): void {
  known.delete(attribute);
  emptied.delete(attribute);
}

export function withUpdateRanges(
  prototype: object,
  kind: "attribute" | "texture" = "attribute",
): void {
  const texture = kind === "texture";
  const generation = Object.getOwnPropertyDescriptor(prototype, "__tnRangeGeneration")?.get;
  const read = Object.getOwnPropertyDescriptor(prototype, "updateRanges")?.get;
  const proto = prototype as {
    addUpdateRange?: (start: number, count: number) => unknown;
    clearUpdateRanges?: () => unknown;
    [MERGE_UPDATE_RANGE]?: (start: number, count: number) => unknown;
  };
  const engineClear = proto.clearUpdateRanges;
  const engineAdd = proto.addUpdateRange;
  if (read === undefined || engineClear === undefined || engineAdd === undefined) return;
  const clear = function (this: object): unknown {
    const result = engineClear.call(this);
    known.set(this, { at: uploads, ranges: [] });
    return result;
  };
  const add = function (this: object, start: number, count: number): unknown {
    const result = engineAdd.call(this, start, count);
    const held = known.get(this);
    if (held?.at === uploads) held.ranges.push({ start, count });
    else known.delete(this);
    return result;
  };
  const proxies = new WeakMap<object, IRange[]>();
  const merged = new WeakMap<object, (start: number, count: number) => void>();
  proto.clearUpdateRanges = function (this: object) {
    if (texture) return engineClear.call(this);
    const result = clear.call(this);
    emptied.add(this);
    return result;
  };
  proto.addUpdateRange = function (this: object, start: number, count: number) {
    if (texture) return engineAdd.call(this, start, count);
    const result = add.call(this, start, count);
    emptied.delete(this);
    return result;
  };
  const engineMerge = proto[MERGE_UPDATE_RANGE];
  if (typeof engineMerge === "function") {
    proto[MERGE_UPDATE_RANGE] = function (this: object, start: number, count: number) {
      const result = engineMerge.call(this, start, count);
      emptied.delete(this);
      const held = known.get(this);
      if (held?.at === uploads) mergeRange(held.ranges, start, count);
      else known.delete(this);
      merged.get(this)?.(start, count);
      return result;
    };
  }
  // The ranges the engine's next upload sends, as one getter read: no proxy, no parse when empty.
  Object.defineProperty(prototype, UPLOAD_RANGES, {
    configurable: true,
    value(this: object): string | readonly IRange[] {
      if (emptied.has(this)) return "[]";
      const held = known.get(this);
      if (held !== undefined && held.at === uploads) return held.ranges;
      return String(read.call(this));
    },
  });
  Object.defineProperty(prototype, "updateRanges", {
    configurable: true,
    get(this: object) {
      const cached = proxies.get(this);
      if (cached !== undefined) return cached;
      const target: IRange[] = [];
      let snapshot: unknown;
      // The records as the engine last had them: a record edited in place differs from it.
      let mirror = "[]";
      const serialize = (ranges: IRange[]) =>
        texture ? JSON.stringify(ranges, ["count", "start"]) : JSON.stringify(ranges);
      let seen = generation?.call(this);
      const refresh = () => {
        const epoch = generation?.call(this);
        if (seen !== epoch) {
          seen = epoch;
          mirror = "[]";
          snapshot = undefined;
        }
        const current = emptied.delete(this) ? "[]" : (read.call(this) as unknown);
        if (current === snapshot) return;
        const next = JSON.parse(String(current)) as IRange[];
        // A texture append leaves earlier records live, including edits awaiting needsUpdate.
        if (texture) {
          const previous = JSON.parse(mirror) as IRange[];
          mirror = serialize(next);
          for (const [index, record] of next.entries()) {
            const held = target[index];
            const old = previous[index];
            if (held && old && old.start === record.start && old.count === record.count) {
              next[index] = held;
            }
          }
        } else mirror = JSON.stringify(next);
        target.splice(0, target.length, ...next);
        snapshot = current;
      };
      const validate = (ranges: readonly IRange[]) => {
        for (const range of ranges)
          if (
            !range ||
            !Number.isSafeInteger(range.start) ||
            range.start < 0 ||
            !Number.isSafeInteger(range.count) ||
            range.count < 0
          )
            throw new TypeError(
              "TN_NATIVE_UNSUPPORTED updateRanges: expected nonnegative integer start and count",
            );
      };
      const write = () => {
        validate(target);
        clear.call(this);
        seen = generation?.call(this);
        for (const range of target) add.call(this, range.start, range.count);
        snapshot = undefined;
        mirror = serialize(target);
      };
      const guarded = <T>(change: () => T): T => {
        refresh();
        const previous = target.slice();
        try {
          return change();
        } catch (error) {
          target.splice(0, target.length, ...previous);
          throw error;
        }
      };
      const owner = this;
      const proxy: IRange[] = new Proxy(target, {
        get(array, key, receiver) {
          if (key === "push")
            return (...ranges: IRange[]) => {
              validate(ranges);
              refresh();
              for (const range of ranges) add.call(owner, range.start, range.count);
              snapshot = undefined;
              const length = target.push(...ranges);
              mirror = texture
                ? serialize([...(JSON.parse(mirror) as IRange[]), ...ranges])
                : JSON.stringify(target);
              return length;
            };
          if (typeof key === "string" && MUTATORS.has(key))
            return (...args: unknown[]) =>
              guarded(() => {
                const result: unknown = Reflect.apply(
                  Reflect.get(array, key) as () => unknown,
                  array,
                  args,
                );
                write();
                return result === array ? proxy : result;
              });
          refresh();
          return Reflect.get(array, key, receiver);
        },
        set(array, key, value) {
          return guarded(() => {
            Reflect.set(array, key, value);
            write();
            return true;
          });
        },
        has(array, key) {
          refresh();
          return Reflect.has(array, key);
        },
        ownKeys(array) {
          refresh();
          return Reflect.ownKeys(array);
        },
        getOwnPropertyDescriptor(array, key) {
          refresh();
          return Reflect.getOwnPropertyDescriptor(array, key);
        },
      });
      // A record is an ordinary object, as three's is, so an edit in place (`last.count = n`, core's
      // addRange) reaches the engine when needsUpdate publishes it, as the V8 adapter does (PRD-857).
      let holder: object | null = Object.getPrototypeOf(this) as object | null;
      let publish: PropertyDescriptor | undefined;
      while (holder !== null && publish === undefined) {
        publish = Object.getOwnPropertyDescriptor(holder, "needsUpdate");
        holder = Object.getPrototypeOf(holder) as object | null;
      }
      if (publish?.set !== undefined) {
        const set = publish.set;
        const get = publish.get;
        Object.defineProperty(this, "needsUpdate", {
          configurable: true,
          ...(get === undefined ? {} : { get: () => get.call(owner) }),
          set(value: unknown) {
            if (value === true && serialize(target) !== mirror) {
              // Keep any ranges appended through the native method since the last array read.
              if (texture) refresh();
              write();
            }
            set.call(owner, value);
          },
        });
      }
      merged.set(this, (start: number, count: number) => {
        mergeRange(target, start, count);
        if (texture) return;
        const native = JSON.parse(mirror) as IRange[];
        mergeRange(native, start, count);
        mirror = serialize(native);
      });
      proxies.set(this, proxy);
      return proxy;
    },
  });
}
