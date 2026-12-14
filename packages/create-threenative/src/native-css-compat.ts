/**
 * Compatibility check for the CSS a `ui.renderer: "native-css"` game ships.
 *
 * The native engine (Stylo + Taffy + vello_cpu) parses all of CSS but paints and lays out only the
 * Core HUD profile (docs/guides/native-css-support.md). Everything outside it that is *active* in
 * the shipped stylesheet is a build failure, not a quiet no-op: a HUD that builds and then silently
 * drops its blur, mask or keyframes is the failure the profile exists to prevent.
 *
 * The list below is the profile's "separate future profile" column, as data. It is a denylist
 * because the Core surface is "whatever the corpus proves", which the engine, not this file, owns;
 * a property absent here is not thereby supported, it is merely not known to be unsupported. A
 * `@supports` condition is never trusted: Stylo answers it by parse-ability, not by what the engine
 * paints, so a denylisted feature fails the build even inside an `@supports` branch.
 *
 * Locations are in the emitted stylesheet (line:column). The build adds the authored
 * `file:line:column` where the stylesheet's own verified map proves one; a build with no map, or
 * with a map it cannot verify, reports the emitted position only.
 */

export interface INativeCssFinding {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  /** The property, at-rule or selector construct that is outside the Core profile. */
  readonly what: string;
  readonly why: string;
  /** The authored `file:line:column` this emitted position came from, when a map proves it. */
  readonly authored?: string;
}

/** Properties whose any active value is outside Core. */
const UNSUPPORTED_PROPERTIES: Readonly<Record<string, string>> = {
  filter: "filters are not in the Core paint profile",
  "backdrop-filter": "backdrop blur is not in the Core paint profile",
  "-webkit-backdrop-filter": "backdrop blur is not in the Core paint profile",
  mask: "masks are not in the Core paint profile",
  "mask-image": "masks are not in the Core paint profile",
  "mask-size": "masks are not in the Core paint profile",
  "mask-position": "masks are not in the Core paint profile",
  "mask-repeat": "masks are not in the Core paint profile",
  "-webkit-mask": "masks are not in the Core paint profile",
  "-webkit-mask-image": "masks are not in the Core paint profile",
  "mix-blend-mode": "blend modes are not in the Core paint profile",
  "background-blend-mode": "blend modes are not in the Core paint profile",
  "clip-path": "clip-path (SVG shapes) is not in the Core paint profile",
  "shape-outside": "floats and shapes are not in the Core layout profile",
  columns: "multicolumn layout is not in the Core layout profile",
  "column-count": "multicolumn layout is not in the Core layout profile",
  "column-width": "multicolumn layout is not in the Core layout profile",
  perspective: "3D transforms are not in the Core paint profile",
  "scroll-snap-type": "scroll snapping is not in the Core interaction profile",
  "scroll-snap-align": "scroll snapping is not in the Core interaction profile",
};

/** Properties that are unsupported only for some values: [property, value test, reason]. */
const UNSUPPORTED_VALUES: readonly (readonly [string, RegExp, string])[] = [
  ["float", /^(?!none\b)/u, "floats are not in the Core layout profile"],
  ["position", /^sticky\b/u, "sticky positioning is not in the Core layout profile"],
  ["display", /^(table|inline-table|table-)/u, "tables are not in the Core layout profile"],
  [
    "writing-mode",
    /^(?!horizontal-tb\b)/u,
    "alternate writing modes are not in the Core layout profile",
  ],
  ["transform-style", /preserve-3d/u, "3D transforms are not in the Core paint profile"],
  [
    "transform",
    /\b(translate3d|translatez|rotate3d|rotatex|rotatey|rotatez|scale3d|scalez|matrix3d|perspective)\s*\(/u,
    "3D transforms are not in the Core paint profile",
  ],
  [
    "animation",
    /^(?!none\b)/u,
    "keyframe animations are not in the Core motion profile (transitions are)",
  ],
  [
    "animation-name",
    /^(?!none\b)/u,
    "keyframe animations are not in the Core motion profile (transitions are)",
  ],
  [
    "grid-template-columns",
    /\bsubgrid\b|\bmasonry\b/u,
    "subgrid and masonry are not in the Core layout profile",
  ],
  [
    "grid-template-rows",
    /\bsubgrid\b|\bmasonry\b/u,
    "subgrid and masonry are not in the Core layout profile",
  ],
];

const UNSUPPORTED_AT_RULES: Readonly<Record<string, string>> = {
  keyframes: "keyframe animations are not in the Core motion profile (transitions are)",
  "-webkit-keyframes": "keyframe animations are not in the Core motion profile (transitions are)",
  container: "container queries are not in the Core profile",
  page: "@page is not part of a HUD",
  namespace: "@namespace is not part of a HUD",
  "counter-style": "@counter-style is not in the Core profile",
};

const UNSUPPORTED_SELECTORS: readonly (readonly [RegExp, string, string])[] = [
  [/:has\(/u, ":has()", ":has() is not in the Core selector profile"],
];

interface IPosition {
  readonly line: number;
  readonly column: number;
}

function locate(css: string, offset: number): IPosition {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset; i++) {
    if (css.charCodeAt(i) === 10) {
      line += 1;
      last = i;
    }
  }
  return { line, column: offset - last };
}

/** Blank out comments and string contents without changing any offset, so scanning stays honest. */
function mask(css: string): string {
  return css
    .replaceAll(/\/\*[\s\S]*?\*\//gu, (m) => m.replaceAll(/[^\n]/gu, " "))
    .replaceAll(/(["'])(?:\\.|(?!\1)[^\\\n])*\1/gu, (m) => m[0] + " ".repeat(m.length - 2) + m[0]);
}

function scriptwPaint(css: string, property: string, value: string): boolean {
  if (property === "filter") return scriptwFilter(css, value);
  if (property === "backdrop-filter" || property === "-webkit-backdrop-filter")
    return scriptwBlur(css, value);
  if (property !== "clip-path") return false;
  if (value === "inset(50%)") return true;
  const vertices = /^polygon\(([^()]+)\)$/u.exec(value)?.[1]?.split(",");
  return (
    !!vertices &&
    vertices.length >= 3 &&
    vertices.every((point) => /^(?:0|\d+%)\s+(?:0|\d+%)$/u.test(point.trim()))
  );
}

// Tailwind emits every filter slot with an empty fallback. Inspect all
// assignments to each slot so a second utility cannot add an untested effect.
function scriptwFilter(css: string, value: string): boolean {
  if (/^drop-shadow\(0 0 \d+px #[a-f\d]{8}\)$/iu.test(value)) return true;
  if (
    !/^(?:var\(--tw-(?:blur|brightness|contrast|grayscale|hue-rotate|invert|saturate|sepia),\)\s+)*var\(--tw-drop-shadow,\)$/u.test(
      value,
    )
  )
    return false;
  let gray = false;
  let bright = false;
  let shadow = false;
  let size = false;
  for (const [, slot, effect] of css.matchAll(
    /--tw-(blur|brightness|contrast|grayscale|hue-rotate|invert|saturate|sepia|drop-shadow(?:-size|-color)?)\s*:\s*([^;}]+)/gu,
  )) {
    const token = effect?.trim();
    if (token === "initial") continue;
    if (slot === "brightness" && token === "brightness(110%)") bright = true;
    else if (slot === "grayscale" && token === "grayscale(100%)") gray = true;
    else if (slot === "drop-shadow" && token === "var(--tw-drop-shadow-size)") shadow = true;
    else if (
      slot === "drop-shadow-size" &&
      /^drop-shadow\((?:0|\d+px) (?:0|\d+px) (?:0|\d+px) var\(--tw-drop-shadow-color,#(?:[a-f\d]{4}|[a-f\d]{8})\)\)$/iu.test(
        token ?? "",
      )
    )
      size = true;
    else return false;
  }
  return (
    (bright && value.includes("var(--tw-brightness,)")) ||
    (shadow && size) ||
    (gray && value.includes("var(--tw-grayscale,)"))
  );
}

function scriptwBlur(css: string, value: string): boolean {
  if (/^blur\(\d+px\)$/u.test(value)) return true;
  if (!/^var\(--tw-backdrop-blur,\)(?:\s+var\(--tw-backdrop-[\w-]+,\))*$/u.test(value))
    return false;
  const sizes = new Map<string, string>();
  for (const [, name, size] of css.matchAll(/(--blur-[\w-]+)\s*:\s*([^;}]+)/gu)) {
    if (name && size) sizes.set(name, sizes.has(name) ? "" : size.trim());
  }
  let found = false;
  for (const [, slot, effect] of css.matchAll(/--tw-backdrop-([\w-]+)\s*:\s*([^;}]+)/gu)) {
    if (effect?.trim() === "initial") continue;
    const size = /^blur\(var\((--blur-[\w-]+)\)\)$/u.exec(effect?.trim() ?? "")?.[1];
    if (slot !== "blur" || !size || !/^\d+px$/u.test(sizes.get(size) ?? "")) return false;
    found = true;
  }
  return found;
}

// Keep the desktop spike separate from Core. The native pixel tests exercise
// these keyframes on the host clock, including Tailwind's --animate-* aliases.
function scriptwMotion(css: string) {
  const names = new Set<string>();
  const offsets = new Set<number>();
  for (const match of css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\}\s*)+)\}/gu)) {
    const frames = [...(match[2] ?? "").matchAll(/([^{}]*)\{([^{}]*)\}/gu)];
    if (
      frames.every(
        ([, stops, body]) =>
          stops?.split(",").every((stop) => /^(?:from|to|\d+%)$/u.test(stop.trim())) &&
          body
            ?.split(";")
            .filter((d) => d.trim())
            .every((d) =>
              /^\s*(?:opacity|stroke-dashoffset|height|transform|box-shadow)\s*:/u.test(d),
            ),
      )
    ) {
      names.add(match[1] ?? "");
      offsets.add(match.index);
    }
  }
  const aliases = new Map<string, string>();
  for (const [, name, value] of css.matchAll(/(--animate-[\w-]+)\s*:\s*([^;}]+)/gu))
    if (name && value) aliases.set(name, aliases.has(name) ? "" : value);
  return {
    offsets,
    supports(value: string) {
      const alias = /^var\((--animate-[\w-]+)\)$/u.exec(value)?.[1];
      const tokens = (alias ? (aliases.get(alias) ?? "") : value)
        .replace(/cubic-bezier\(\.4,\s*0,\s*\.6,\s*1\)/gu, "ease-in-out")
        .trim()
        .split(/\s+/u);
      const timing =
        /^(?:[\d.]+m?s|linear|ease(?:-in-out|-in|-out)?|alternate|infinite|both|forwards)$/u;
      return (
        tokens.filter((token) => names.has(token)).length === 1 &&
        tokens.every((token) => timing.test(token) || names.has(token))
      );
    },
  };
}

/**
 * Every Core-profile violation in one stylesheet, in source order.
 *
 * A small block scanner, not a CSS parser: it tracks `{`/`}` nesting, reads a prelude (selector or
 * at-rule) before each block, and a declaration before each `;` or `}` inside it.
 */
export function findNativeCssViolations(
  file: string,
  css: string,
  profile?: "scriptw",
): INativeCssFinding[] {
  const source = mask(css);
  const motion = profile === "scriptw" ? scriptwMotion(source) : undefined;
  const findings: INativeCssFinding[] = [];
  const add = (offset: number, what: string, why: string): void => {
    findings.push({ file, ...locate(css, offset), what, why });
  };
  // Each open block remembers whether it holds declarations (a style rule) or more rules (a group).
  const stack: { declarations: boolean }[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") {
      const prelude = source.slice(start, i).trim();
      const at = /^@([-\w]+)/u.exec(prelude);
      const offset =
        start + (source.slice(start, i).length - source.slice(start, i).trimStart().length);
      if (at) {
        const reason = UNSUPPORTED_AT_RULES[at[1]?.toLowerCase() ?? ""];
        if (reason !== undefined && !motion?.offsets.has(offset)) add(offset, `@${at[1]}`, reason);
        stack.push({ declarations: /^@(font-face|page|property|counter-style)\b/u.test(prelude) });
      } else {
        for (const [pattern, what, why] of UNSUPPORTED_SELECTORS) {
          if (pattern.test(prelude)) add(offset, what, why);
        }
        stack.push({ declarations: true });
      }
      start = i + 1;
    } else if (ch === ";" || ch === "}") {
      const top = stack[stack.length - 1];
      if (top?.declarations) {
        const declaration = source.slice(start, i);
        const colon = declaration.indexOf(":");
        if (colon > 0) {
          const property = declaration.slice(0, colon).trim().toLowerCase();
          const value = declaration
            .slice(colon + 1)
            .trim()
            .toLowerCase()
            .replace(/\s*!important$/u, "");
          const offset = start + (declaration.length - declaration.trimStart().length);
          if (!property.startsWith("--")) {
            const reason = UNSUPPORTED_PROPERTIES[property];
            if (
              reason !== undefined &&
              !(profile === "scriptw" && scriptwPaint(source, property, value))
            )
              add(offset, property, reason);
            for (const [name, test, why] of UNSUPPORTED_VALUES) {
              if (
                name === property &&
                test.test(value) &&
                !(name === "animation" && motion?.supports(value)) &&
                !(profile === "scriptw" && name === "float" && value === "right")
              )
                add(offset, `${property}: ${value}`, why);
            }
          }
        }
      }
      if (ch === "}") stack.pop();
      start = i + 1;
    }
  }
  return findings;
}

/** The build-failure text for a set of findings; one line each, with both locations. */
export function describeNativeCssFindings(findings: readonly INativeCssFinding[]): string {
  return findings
    .map(
      (f) =>
        `  ${f.file}:${f.line}:${f.column}${f.authored === undefined ? "" : `  authored ${f.authored}`}  ${f.what} — ${f.why}`,
    )
    .join("\n");
}
