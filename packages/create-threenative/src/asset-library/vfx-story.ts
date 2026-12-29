// One `@threenative/core/vfx` effect as a code story (PRD-917): the plugin generates a story module
// per effect that core's capability manifest lists, so the library shows every stock VFX with its
// named overrides as controls. `three` and `@threenative/core` stay the game's own imports.
import type { GPUParticles3D } from "@threenative/core";
import { Group, type Object3D } from "three";
import type { IAssetControl, IAssetStory } from "./types.js";

interface IVfxProps extends Record<string, unknown> {
  readonly seed?: number;
  readonly amount?: number;
  readonly color?: string;
  readonly size?: number;
  readonly lifetime?: number;
}

type Layer = ConstructorParameters<typeof GPUParticles3D>[0];
/** A vfx factory: the layers of one effect, or the portal's ring plus its ribbon field. */
type VfxFactory = (
  overrides: Record<string, unknown>,
) => readonly Layer[] | { readonly ring: Layer; readonly ribbons: Object3D } | IVolume;

/** A volumetric effect: one object that runs its own clock (PRD-1028). */
interface IVolume extends Object3D {
  readonly reach: number;
  readonly front?: { ignite?(x: number, z: number, radius: number): unknown };
  dispose(): void;
}

/** A spell effect: a volume that names its own controls, and may play once (PRD-1049). */
interface ISpell extends IVolume {
  readonly ranges: Readonly<Record<string, unknown>>;
  readonly finished: boolean;
  process(...args: readonly unknown[]): void;
  reset(): unknown;
}
const isSpell = (made: IVolume): made is ISpell => typeof (made as ISpell).ranges === "object";

const isVolume = (made: unknown): made is IVolume =>
  (made as Object3D).isObject3D === true && typeof (made as IVolume).reach === "number";

const CONTROLS: readonly IAssetControl[] = [
  { key: "color", label: "Tint", type: "color", default: "#ffffff" },
  { key: "size", label: "Size ×", type: "range", min: 0.25, max: 4, step: 0.05, default: 1 },
  {
    key: "lifetime",
    label: "Lifetime ×",
    type: "range",
    min: 0.25,
    max: 4,
    step: 0.05,
    default: 1,
  },
  {
    key: "amount",
    label: "Particles per layer (0 = donor)",
    type: "range",
    min: 0,
    max: 2000,
    step: 10,
    default: 0,
  },
  { key: "seed", label: "Seed (0 = stock)", type: "range", min: 0, max: 999, step: 1, default: 0 },
];

/** The volumes read `amount` as a strength, and their particle count is not a control. */
const VOLUME_CONTROLS: readonly IAssetControl[] = CONTROLS.map((control) =>
  control.key === "amount"
    ? { ...control, label: "Strength", max: 2, step: 0.05, min: 0, default: 1 }
    : control,
);

/** The volumes run from a 3 cm candle to a 40 m ash flow: scale each one to the frame's stage. */
const STAGE_METRES = 2.6;

function volumeStory(title: string, factory: VfxFactory, reach: number): IAssetStory<IVfxProps> {
  return {
    title,
    category: "VFX",
    controls: VOLUME_CONTROLS,
    create(props) {
      const made = factory({
        color: props.color ?? "#ffffff",
        size: Number(props.size ?? 1),
        lifetime: Number(props.lifetime ?? 1),
        amount: Number(props.amount ?? 1),
        ...(Number(props.seed) > 0 ? { seed: Number(props.seed) } : {}),
      }) as IVolume;
      // A spreading fire waits for the game to light it.
      made.front?.ignite?.(0, 0, 2);
      const group = new Group();
      group.name = title;
      group.scale.setScalar(STAGE_METRES / reach);
      return group.add(made);
    },
  };
}

const labelOf = (key: string): string =>
  key.replace(/([A-Z])/gu, " $1").replace(/^./u, (letter) => letter.toUpperCase());

function spellControl([key, range]: readonly [string, unknown]): IAssetControl {
  const label = labelOf(key);
  if (typeof range === "boolean") return { key, label, type: "toggle", default: range };
  if (typeof range === "string") return { key, label, type: "color", default: range };
  const list = range as readonly (number | string)[];
  if (typeof list[1] !== "number")
    return { key, label, type: "select", options: list.map(String), default: String(list[0]) };
  const [stock, min, max] = list as readonly number[];
  return {
    key,
    label,
    type: "range",
    min,
    max,
    step: ((max as number) - (min as number)) / 100,
    default: stock ?? min,
  };
}

/** Each spell effect has its own controls and ranges, and a one-shot plays again in the library. */
function spellStory(title: string, factory: VfxFactory, stock: ISpell): IAssetStory<IVfxProps> {
  const { ranges, reach } = stock;
  const timing = CONTROLS.filter(({ key }) => key === "lifetime" || key === "seed");
  return {
    title,
    category: "VFX",
    controls: [...Object.entries(ranges).map(spellControl), ...timing],
    create({ seed, ...props }) {
      // Only what the user moved: a control may have no stock value.
      const changed = Object.entries(props).filter(([key, value]) => {
        const range = ranges[key];
        return key === "lifetime" || (range !== undefined && value !== [range].flat()[0]);
      });
      const made = factory({
        ...Object.fromEntries(changed),
        ...(Number(seed) > 0 ? { seed: Number(seed) } : {}),
      }) as ISpell;
      const play = made.process.bind(made);
      made.process = (...args) => {
        if (made.finished) made.reset();
        play(...args);
      };
      const group = new Group();
      group.name = title;
      group.scale.setScalar(STAGE_METRES / reach);
      return group.add(made);
    },
  };
}

/** The story for one effect: every control is the factory's override of the same name. */
export function vfxStory(
  title: string,
  factory: VfxFactory,
  Particles: typeof GPUParticles3D,
): IAssetStory<IVfxProps> {
  const stock = factory({});
  if (isVolume(stock)) {
    const { reach } = stock;
    stock.dispose();
    if (isSpell(stock)) return spellStory(title, factory, stock);
    return volumeStory(title, factory, reach);
  }
  return {
    title,
    category: "VFX",
    controls: CONTROLS,
    create(props) {
      const made = factory({
        color: props.color ?? "#ffffff",
        size: Number(props.size ?? 1),
        lifetime: Number(props.lifetime ?? 1),
        ...(Number(props.amount) > 0 ? { amount: Number(props.amount) } : {}),
        ...(Number(props.seed) > 0 ? { seed: Number(props.seed) } : {}),
      }) as Exclude<ReturnType<VfxFactory>, IVolume>;
      const group = new Group();
      group.name = title;
      const layers = "ring" in made ? [made.ring] : made;
      for (const layer of layers) group.add(new Particles(layer));
      if ("ribbons" in made) group.add(made.ribbons);
      return group;
    },
  };
}
