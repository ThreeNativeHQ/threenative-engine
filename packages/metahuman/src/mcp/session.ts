import { randomUUID } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  linkSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { solveLinearScan } from "../conform/linear.js";
import { checkMesh } from "../conform/surface.js";

export const id = z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/u);
export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/u);
export const projectName = z.string().regex(/^[a-zA-Z0-9_-]{1,80}\.(?:tnchar|humanoit)$/u);
export const meshInput = z.strictObject({
  positions: z.array(z.number().min(-100).max(100)).min(9).max(300_000),
  triangles: z.array(z.int().min(0).max(99_999)).min(3).max(600_000),
});
export const layerInput = z.strictObject({ mesh: meshInput, color });
const recipeInput = z.strictObject({
  version: z.literal(1),
  mesh: meshInput,
  color: color.default("#b48d79"),
  controls: z
    .array(
      z.strictObject({
        id,
        value: z.number(),
        min: z.number().min(-100).max(100),
        max: z.number().min(-100).max(100),
        label: z.string().max(160).optional(),
        group: z.string().max(160).optional(),
        unit: z.string().max(32).default("weight"),
        delta: meshInput.shape.positions,
      }),
    )
    .max(128),
  hair: layerInput.optional(),
  garments: z.array(layerInput.extend({ id })).max(32).default([]),
});

export type CharacterRecipe = z.output<typeof recipeInput>;
type Mesh = z.output<typeof meshInput>;
type Change = { id: string; value: number; expected?: number | undefined };
const maxBytes = 24 * 1024 * 1024;

function conformMesh(mesh: Mesh) {
  const value = {
    positions: Float32Array.from(mesh.positions),
    triangles: Uint32Array.from(mesh.triangles),
  };
  checkMesh(value);
  return value;
}

export function readRecipe(value: unknown): CharacterRecipe {
  const recipe = recipeInput.parse(value);
  for (const layer of [recipe, ...recipe.garments, ...(recipe.hair ? [recipe.hair] : [])]) {
    conformMesh(layer.mesh);
  }
  if (
    new Set(recipe.controls.map((control) => control.id)).size !== recipe.controls.length ||
    new Set(recipe.garments.map((garment) => garment.id)).size !== recipe.garments.length ||
    recipe.controls.some(
      ({ value, min, max, delta }) =>
        min > value || value > max || delta.length !== recipe.mesh.positions.length,
    )
  )
    throw new Error("Invalid recipe control or duplicate ID");
  return recipe;
}

export class CharacterSession {
  #root: string;
  #recipe: CharacterRecipe | undefined;
  #current: { name: string; original: Buffer } | undefined;
  #fit: { fitId: string; changes: Change[]; scan: Float32Array } | undefined;
  panel = "Body";

  constructor(root: string) {
    this.#root = realpathSync(root);
  }

  get recipe() {
    if (!this.#recipe) throw new Error("Open a .tnchar or .humanoit recipe first");
    return this.#recipe;
  }

  get current() {
    return this.#current?.name ?? null;
  }

  get positions() {
    return this.#posed(this.recipe.controls.map(({ value }) => value));
  }

  /** The pending fit preview's posed mesh and its scan, for the calibrator's landmarks. */
  get fitPreview() {
    if (!this.#fit) return undefined;
    return {
      positions: this.#posed(this.#fit.changes.map(({ value }) => value)),
      scan: this.#fit.scan,
    };
  }

  #posed(values: readonly number[]) {
    const { mesh, controls } = this.recipe;
    return Float32Array.from(mesh.positions, (base, i) =>
      controls.reduce(
        (value, control, c) => value + (values[c] as number) * (control.delta[i] as number),
        base,
      ),
    );
  }

  list(offset: number) {
    const names = readdirSync(this.#root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && projectName.safeParse(entry.name).success)
      .map((entry) => entry.name)
      .sort();
    return {
      files: names.slice(offset, offset + 100),
      current: this.current,
      nextOffset: offset + 100 < names.length ? offset + 100 : null,
    };
  }

  #read(name: string) {
    const fd = openSync(
      join(this.#root, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > maxBytes)
        throw new Error("Expected a bounded regular recipe file");
      const bytes = Buffer.alloc(stat.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const length = readSync(fd, bytes, offset, bytes.length - offset, null);
        if (length === 0) break;
        offset += length;
      }
      if (offset !== stat.size) throw new Error("Recipe changed while reading");
      return bytes.subarray(0, offset);
    } finally {
      closeSync(fd);
    }
  }

  open(name: string) {
    const original = this.#read(name);
    this.#recipe = readRecipe(JSON.parse(original.toString("utf8")));
    this.#current = { name, original };
    this.#fit = undefined;
    return { file: name };
  }

  save(name?: string) {
    const bytes = Buffer.from(`${JSON.stringify(this.recipe)}\n`);
    if (bytes.length > maxBytes) throw new Error("Recipe exceeds size limit");
    const file = name ?? this.current;
    if (!file) throw new Error("Save requires a recipe name");
    const previous = name === undefined ? this.#current : undefined;
    if (previous) {
      const lockPath = join(this.#root, `.character-${file}.lock`);
      const lock = openSync(lockPath, "wx", 0o600);
      try {
        if (!this.#read(file).equals(previous.original)) throw new Error("Recipe changed on disk");
        this.write(file, bytes, true);
      } finally {
        closeSync(lock);
        rmSync(lockPath, { force: true });
      }
    } else {
      this.write(file, bytes);
    }
    this.#current = { name: file, original: bytes };
    return { file };
  }

  write(name: string, bytes: Uint8Array, replace = false) {
    const temp = join(this.#root, `.character-${randomUUID()}.tmp`);
    const output = openSync(temp, "wx", 0o600);
    try {
      try {
        writeFileSync(output, bytes);
      } finally {
        closeSync(output);
      }
      const file = join(this.#root, name);
      if (replace) renameSync(temp, file);
      else linkSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  change(changes: Change[]) {
    const controls = new Map(this.recipe.controls.map((control) => [control.id, control]));
    if (new Set(changes.map((change) => change.id)).size !== changes.length)
      throw new Error("Duplicate control in batch");
    const applied = changes.map(({ id, value, expected }) => {
      const control = controls.get(id);
      if (!control || value < control.min || value > control.max)
        throw new Error(`Invalid control value for ${id}`);
      if (expected !== undefined && expected !== control.value)
        throw new Error(`Stale expected value for ${id}`);
      return { control, value };
    });
    for (const { control, value } of applied) control.value = value;
    this.#fit = undefined;
    return { applied: applied.map(({ control, value }) => ({ id: control.id, value })) };
  }

  fit(scan: Mesh) {
    this.#fit = undefined;
    const { controls, mesh } = this.recipe;
    if (mesh.positions.length * controls.length ** 2 > 100_000_000)
      throw new Error("The scan fit exceeds the headless solver budget");
    const target = conformMesh(scan);
    const fit = solveLinearScan({
      mode: "template",
      template: conformMesh(mesh),
      scan: target,
      basis: controls.map(({ delta }) => Float64Array.from(delta)),
      initial: Float64Array.from(controls, ({ value }) => value),
    });
    const changes = controls.map(({ id, value, min, max }, i) => {
      const next = fit.controls[i] as number;
      if (next < min || next > max) throw new Error(`Fit exceeds the range for ${id}`);
      return { id, expected: value, value: next };
    });
    const fitId = randomUUID();
    this.#fit = { fitId, changes, scan: target.positions };
    return { fitId, rmsMetres: fit.rmsMetres };
  }

  applyFit(fitId: string) {
    if (this.#fit?.fitId !== fitId) throw new Error("Fit preview is missing or stale");
    return { fitId, ...this.change(this.#fit.changes) };
  }
}
