type Color = readonly [number, number, number, number];

export interface IMaterialInstance {
  readonly asset: string;
  readonly parent: string;
  readonly parameters: Readonly<Record<string, number | Color>>;
  readonly textures: Readonly<Record<string, string | null>>;
}

interface ITag {
  readonly key: string;
  readonly types: readonly string[];
  readonly start: number;
  readonly end: number;
  readonly size: number;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
// Hand-decoded: the native V8 host's TextDecoder knows only UTF-8. A lone surrogate fails, as a
// fatal UTF-16 decoder would.
const utf16 = {
  decode(bytes: Uint8Array): string {
    let text = "";
    for (let i = 0; i + 1 < bytes.length; i += 2)
      text += String.fromCharCode((bytes[i] as number) | ((bytes[i + 1] as number) << 8));
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text))
      throw new Error("Invalid UTF-16 name in Unreal package");
    return text;
  },
};

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Expected an uncooked UE 5.9 material instance with tagged parameters");
}

/**
 * Reads a bounded, uncooked UE 5.9 MaterialInstanceConstant package without loading its references.
 * @situation inspect material parameters and imported texture paths from a local Unreal asset
 * @example const material = readMaterialInstance(await file.arrayBuffer());
 */
export function readMaterialInstance(input: ArrayBuffer | Uint8Array): IMaterialInstance {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  check(bytes.length > 128 && bytes.length <= 32 * 1024 * 1024);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function span(offset: number, size: number, end = bytes.length) {
    check(Number.isSafeInteger(offset) && offset >= 0 && size >= 0 && offset + size <= end);
    return offset;
  }
  const int = (offset: number) => view.getInt32(span(offset, 4), true);
  function uint64(offset: number) {
    check(int(offset + 4) === 0);
    return span(int(offset), 0);
  }
  function finiteFloat(offset: number) {
    const value = view.getFloat32(span(offset, 4), true);
    check(Number.isFinite(value) && Math.abs(value) <= 1e7);
    return value;
  }
  const version = int(4);
  check(view.getUint32(0, true) === 0x9e2a83c1 && (version === -9 || version === -8));
  const customVersions = int(version === -9 ? 0x30 : 0x18);
  check(customVersions >= 0 && customVersions < 4096);
  const summary = (version === -9 ? 0x34 : 0x20) + customVersions * 20;
  const folderSize = int(summary);
  span(summary + 4, folderSize);
  const header = summary + folderSize + 8;
  const nameCount = int(header);
  check(nameCount > 0 && nameCount <= 200_000);
  const names: string[] = [];
  let cursor = int(header + 4);
  for (let j = 0; j < nameCount; j++) {
    const count = int(cursor);
    const width = count < 0 ? 2 : 1;
    const len = Math.abs(count) * width;
    check(len > 0 && len <= 4096);
    const start = span(cursor + 4, len + 4);
    for (let i = start + len - width; i < start + len; i++) check(bytes[i] === 0);
    names.push((width === 2 ? utf16 : utf8).decode(bytes.subarray(start, start + len - width)));
    cursor += len + 8;
  }
  function name(offset: number) {
    const index = int(offset);
    const suffix = int(offset + 4);
    check(index >= 0 && index < names.length && suffix >= 0);
    return names[index] + (suffix ? `_${suffix - 1}` : "");
  }
  const localizationSize = int(header + 16);
  span(header + 20, localizationSize);
  const table = header + 28 + localizationSize;
  const exports = int(table);
  const exportStart = int(table + 4);
  const imports = int(table + 8);
  const importStart = int(table + 12);
  check(exports > 0 && exports < 32_768 && imports > 0 && imports < 65_536);
  check(importStart >= cursor && exportStart === importStart + 40 * imports);
  span(importStart, 40 * imports);
  const exportEnd = span(exportStart, 112 * exports) + 112 * exports;
  function reference(index: number) {
    if (index === 0) return null;
    check(index < 0 && index >= -imports);
    const entry = importStart + (-1 - index) * 40;
    const type = name(entry + 8);
    let path = name(entry + 20);
    const visited = new Set([index]);
    let outer = int(entry + 16);
    while (outer !== 0) {
      check(outer < 0 && outer >= -imports && !visited.has(outer) && visited.size < 32);
      visited.add(outer);
      const parent = importStart + (-1 - outer) * 40;
      path = `${name(parent + 20)}.${path}`;
      outer = int(parent + 16);
    }
    return { type, name: name(entry + 20), path };
  }

  let entry: number | undefined;
  for (let k = 0; k < exports; k++) {
    const row = exportStart + k * 112;
    const index = int(row);
    if (index >= 0) continue;
    const cls = reference(index);
    if (cls?.type === "Class" && cls.name === "MaterialInstanceConstant") {
      check(entry === undefined);
      entry = row;
    }
  }
  check(entry !== undefined);
  const start = uint64(entry + 36);
  const size = uint64(entry + 28);
  const end = span(start, size) + size;
  check(start >= exportEnd && size >= 9 && bytes[start] === 0);

  function tag(start: number, end: number): ITag {
    const key = name(span(start, 8, end));
    let offset = start + 8;
    if (key === "None") return { key, types: [], start: offset, end: offset, size: 0 };
    const types: string[] = [];
    let pending = 1;
    while (pending) {
      span(offset, 12, end);
      const fields = int(offset + 8);
      check(fields >= 0 && fields < 40 && types.length < 48);
      types.push(name(offset));
      pending += fields - 1;
      offset += 12;
    }
    const size = int(span(offset, 5, end));
    const flags = view.getUint8(offset + 4);
    check((flags & ~25) === 0);
    offset += 5 + (flags & 1 ? 4 : 0);
    return { key, types, start: span(offset, size, end), end: offset + size, size };
  }

  function fields(start: number, end: number, emit: (value: ITag) => void) {
    let offset = start;
    for (let j = 0; j < 16_384 && offset < end; j++) {
      const field = tag(offset, end);
      if (field.key === "None") return field.end;
      emit(field);
      offset = field.end;
    }
    throw new Error("Missing Unreal property terminator");
  }

  const parameters: Record<string, number | Color> = Object.create(null);
  const textures: Record<string, string | null> = Object.create(null);
  function readArray(array: ITag, kind: string) {
    check(
      array.types[0] === "ArrayProperty" &&
        array.types[1] === "StructProperty" &&
        array.types[2] === `${kind}ParameterValue`,
    );
    const count = int(span(array.start, 4, array.end));
    check(count >= 0 && count <= 2048);
    let offset = array.start + 4;
    for (let index = 0; index < count; index++) {
      let key: string | undefined;
      let value: number | Color | string | null | undefined;
      offset = fields(offset, array.end, (item) => {
        const p = item.start;
        if (item.key === "ParameterInfo") {
          check(key === undefined && item.types[0] === "StructProperty");
          fields(p, item.end, (info) => {
            if (info.key !== "Name") return;
            check(key === undefined && info.types[0] === "NameProperty" && info.size === 8);
            key = name(info.start);
          });
        } else if (item.key === "ParameterValue") {
          check(value === undefined);
          if (kind === "Scalar") {
            check(item.types[0] === "FloatProperty" && item.size === 4);
            value = finiteFloat(p);
          } else if (kind === "Vector") {
            check(
              item.types[0] === "StructProperty" &&
                item.types[1] === "LinearColor" &&
                item.size === 16,
            );
            value = [finiteFloat(p), finiteFloat(p + 4), finiteFloat(p + 8), finiteFloat(p + 12)];
          } else {
            check(item.types[0] === "ObjectProperty" && item.size === 4);
            value = reference(int(p))?.path ?? null;
          }
        }
      });
      check(key && key.length <= 512 && !["constructor", "prototype", "__proto__"].includes(key));
      check(
        value !== undefined && !Object.hasOwn(parameters, key) && !Object.hasOwn(textures, key),
      );
      if (typeof value === "string" || value === null) textures[key] = value;
      else parameters[key] = value;
    }
    check(offset === array.end);
  }

  let parent: string | undefined;
  const seen = new Set<string>();
  fields(start + 1, end, (field) => {
    if (field.key === "Parent") {
      check(parent === undefined && field.types[0] === "ObjectProperty" && field.size === 4);
      const path = reference(int(field.start))?.path;
      check(path);
      parent = path;
    }
    const kind = /^(Scalar|Vector|Texture)ParameterValues$/u.exec(field.key)?.[1];
    if (kind !== undefined) {
      check(!seen.has(kind));
      seen.add(kind);
      readArray(field, kind);
    }
  });
  const asset = name(entry + 16);
  check(asset && parent);
  return { asset, parent, parameters, textures };
}
