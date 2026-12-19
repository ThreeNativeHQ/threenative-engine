// The Cloth Lab's model-free logic (Dev Dashboard): which bones start ticked, the option table with
// the engine's defaults, the export an agent reads, and the Blender script that stores it on a mesh.
// Plain data and strings, so the shell, the frame and the tests share it.

/** Bones whose name says cloth start ticked. */
export const CLOTH_BONE_PATTERN = /cape|cloak|skirt|coat|hem|tail|scarf|robe/i;

export type ClothValue = number | boolean | readonly [number, number, number];

export interface IClothOption {
  readonly key: string;
  readonly label: string;
  readonly kind: "number" | "boolean" | "vec3";
  readonly default: ClothValue;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly hint?: string;
}

/**
 * Every `ISkinnedSoftBody3DOptions` field that changes how the cloth looks and moves, with the
 * engine's own default (`createSkinnedCloth`). `wind` defaults to zero here: with no `wind` option
 * the engine reads the scene's WindField3Ds, and the lab has none.
 */
export const CLOTH_OPTIONS: readonly IClothOption[] = [
  { key: "substeps", label: "Substeps", kind: "number", default: 6, min: 1, max: 32, step: 1 },
  { key: "iterations", label: "Iterations", kind: "number", default: 2, min: 1, max: 16, step: 1 },
  {
    key: "stretchStiffness",
    label: "Stretch stiffness",
    kind: "number",
    default: 1,
    min: 0,
    max: 1,
    step: 0.01,
  },
  {
    key: "bendStiffness",
    label: "Bend stiffness",
    kind: "number",
    default: 0.25,
    min: 0,
    max: 1,
    step: 0.01,
  },
  {
    key: "damping",
    label: "Damping (1/s)",
    kind: "number",
    default: 0.603,
    min: 0,
    max: 5,
    step: 0.01,
  },
  {
    key: "gravity",
    label: "Gravity (m/s²)",
    kind: "vec3",
    default: [0, -9.81, 0],
    min: -30,
    max: 30,
    step: 0.1,
  },
  {
    key: "wind",
    label: "Wind (m/s)",
    kind: "vec3",
    default: [0, 0, 0],
    min: -30,
    max: 30,
    step: 0.1,
  },
  { key: "drag", label: "Drag", kind: "number", default: 0.035, min: 0, max: 1, step: 0.005 },
  { key: "lift", label: "Lift", kind: "number", default: 0.035, min: 0, max: 1, step: 0.005 },
  {
    key: "fluidDensity",
    label: "Air density (kg/m³)",
    kind: "number",
    default: 1.225,
    min: 0,
    max: 5,
    step: 0.005,
  },
  {
    key: "density",
    label: "Cloth density (kg/m²)",
    kind: "number",
    default: 0.35,
    min: 0.05,
    max: 3,
    step: 0.01,
  },
  {
    key: "velocityScale",
    label: "Velocity scale",
    kind: "number",
    default: 0.75,
    min: 0,
    max: 1,
    step: 0.01,
  },
  {
    key: "angularVelocityScale",
    label: "Angular velocity scale",
    kind: "number",
    default: 0.75,
    min: 0,
    max: 1,
    step: 0.01,
  },
  {
    key: "colliderThickness",
    label: "Collider thickness (m)",
    kind: "number",
    default: 0.01,
    min: 0,
    max: 0.1,
    step: 0.001,
  },
  {
    key: "friction",
    label: "Friction",
    kind: "number",
    default: 0.8,
    min: 0,
    max: 1.5,
    step: 0.01,
  },
  { key: "tethers", label: "Tethers", kind: "boolean", default: true },
  {
    key: "tetherSlack",
    label: "Tether slack",
    kind: "number",
    default: 0,
    min: 0,
    max: 1,
    step: 0.01,
  },
];

/** Named starting points; values are overrides of the defaults. */
export const CLOTH_PRESETS: Readonly<Record<string, Readonly<Record<string, ClothValue>>>> = {
  "Engine default": {},
  // quality-allow: the preset key is the name the dashboard shell lists verbatim.
  // biome-ignore lint/style/useNamingConvention: the key is the preset name the shell lists.
  Cape: { bendStiffness: 0.4, density: 0.5, friction: 0.5 },
};

export type ClothOptions = Record<string, ClothValue>;

const same = (a: ClothValue, b: ClothValue): boolean =>
  typeof a === "object" && typeof b === "object"
    ? a.every((v, i) => Math.abs(v - (b[i] as number)) < 1e-9)
    : typeof a === "number" && typeof b === "number"
      ? Math.abs(a - b) < 1e-9
      : a === b;

/** The options whose value differs from the engine default; an unknown key is dropped. */
export function nonDefaultOptions(values: Readonly<ClothOptions>): ClothOptions {
  const out: ClothOptions = {};
  for (const option of CLOTH_OPTIONS) {
    const value = values[option.key];
    if (value !== undefined && !same(value, option.default)) out[option.key] = value;
  }
  return out;
}

/** The bones that start ticked: those whose name matches {@link CLOTH_BONE_PATTERN}. */
export const defaultClothBones = (boneNames: readonly string[]): string[] =>
  boneNames.filter((name) => CLOTH_BONE_PATTERN.test(name));

export interface IClothLabState {
  readonly model: string;
  readonly mesh: string;
  readonly clothBones: readonly string[];
  readonly clip: string;
  readonly moveSpeed: number;
  readonly options: Readonly<ClothOptions>;
}

/** What "Copy settings" puts on the clipboard, and what core reads back from `userData.tn_cloth`. */
export interface IClothExport {
  readonly model: string;
  readonly mesh: string;
  readonly clothBones: readonly string[];
  readonly clip: string;
  readonly moveSpeed: number;
  readonly options: ClothOptions;
}

export function clothExport(state: IClothLabState): IClothExport {
  return {
    model: state.model,
    mesh: state.mesh,
    clothBones: [...state.clothBones],
    clip: state.clip,
    moveSpeed: state.moveSpeed,
    options: nonDefaultOptions(state.options),
  };
}

export const clothExportJson = (state: IClothLabState): string =>
  JSON.stringify(clothExport(state), null, 2);

/**
 * A Blender Python snippet that stores the export as the custom property `tn_cloth` on the mesh
 * object. glTF export with "Custom Properties" (`export_extras=True`) writes it to the node's
 * `extras`, and three.js loads that as `mesh.userData.tn_cloth`. `new SoftBody3D(mesh)` reads it.
 */
export function blenderScript(state: IClothLabState): string {
  // A JSON string is also a valid Python string literal, so the export pastes in whole.
  const literal = JSON.stringify(clothExportJson(state));
  return [
    "# ThreeNative Cloth Lab: store the cloth settings on the mesh, then export glTF with",
    "# Include > Data > Custom Properties ticked (export_extras=True).",
    "import bpy",
    "",
    `TN_CLOTH = ${literal}`,
    `NAME = ${JSON.stringify(state.mesh)}`,
    "",
    "# three.js turns a space in a node name into an underscore; Blender keeps the space.",
    'obj = bpy.data.objects.get(NAME) or bpy.data.objects.get(NAME.replace("_", " "))',
    "if obj is None:",
    '    raise RuntimeError(f"No object named {NAME!r}")',
    'obj["tn_cloth"] = TN_CLOTH  # a JSON string: SoftBody3D parses it',
    'print("tn_cloth set on", obj.name)',
    "",
  ].join("\n");
}
