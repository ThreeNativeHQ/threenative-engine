/**
 * The picture settings of a player: levels, rows, Auto and the save. The game gives every value, and draws its own panel.
 *
 * Auto only goes down, and only from the frame reports of real play. It keeps what it learned for the next start, and a
 * level or a row of the player always wins. This file stays free of `three`, so a page can read the card before the game loads.
 */
import { type GpuClass, type IGpuClassification, classifyGpu, gpuName } from "./gpu-class.js";
import { hostDocument, isWeb } from "./platform.js";
import { type DrawWindow, createSlowdownMonitor } from "./slowdown.js";

type Value = boolean | number | string;

/** The rows that the engine applies itself. A level can leave each one out, and can add rows of its own game. */
export interface IQualityRows {
  /** The share of the screen's pixels on each axis, 0.25 to 1. */
  readonly resolution?: number;
  /** Samples of each pixel, 1 or 4. */
  readonly samples?: number;
  /** The soft shade where things touch. The game's picture reads it, so a change builds the picture again. */
  readonly contactShade?: boolean;
  /** How many texels of a far map stay, 0.125 to 1. Near maps (a gun, the hands) and pinned ones keep every texel. */
  readonly textures?: number;
}
type Rows = IQualityRows & Readonly<Record<string, Value | undefined>>;

type Widen<T> = T extends boolean
  ? boolean
  : T extends number
    ? number
    : T extends string
      ? string
      : T;
type Loose<T> = { -readonly [K in keyof T]: Widen<T[K]> };

type OwnState<Level extends string> = {
  /** What the player chose. `custom` is a row of a level that the player changed. */
  quality: "auto" | "custom" | Level;
  /** The level in use, or the last one before `custom`. */
  level: Level;
  /** The level that the graphics card suggests, or empty before one is known. */
  card: "" | Level;
  /** The lower level that Auto learned in play, or empty. */
  learned: "" | Level;
  /** A short name of the graphics card for the panel, or empty when the browser hides it. */
  gpu: string;
};
export type QualitySettingsState<Level extends string, R, V> = OwnState<Level> &
  Loose<R> &
  Loose<V>;

export interface IQualitySettingsOptions<Level extends string, R extends Rows, V> {
  /** The levels from the best to the cheapest. Each one has the same rows. */
  readonly levels: Readonly<Record<Level, R>>;
  /** The first level for a class of graphics card. A class that is not here starts on the best level. */
  readonly start?: { readonly [K in GpuClass]?: NoInfer<Level> };
  /** Other values of the player that share the save, with their defaults: volumes, mouse speed, subtitles. */
  readonly values?: V;
  /** The ends of each number. A saved or sent value outside them is dropped. */
  readonly ranges?: { readonly [K in keyof R | keyof V]?: readonly [min: number, max: number] };
  /** The only values that a row can have. */
  readonly choices?: { readonly [K in keyof R | keyof V]?: readonly Value[] };
  /** The name in `localStorage`. */
  readonly key?: string;
}

/** The part of the renderer that the engine rows use. */
export interface IQualityTarget {
  readonly gpuClass?: IGpuClassification;
  setResolutionScale(scale: number, source: "auto-pinned"): void;
  setSampleCount?(samples: number): void;
  setTextureDetail?(detail: number): void;
  surface(): { readonly resolutionScale: number };
}

const ENGINE_RANGES: Record<string, readonly [number, number]> = {
  resolution: [0.25, 1],
  textures: [0.125, 1],
};
const ENGINE_CHOICES: Record<string, readonly Value[]> = { samples: [1, 4] };
/** Both windows of a slow game under this rate: one level is not enough. */
const FAR_TOO_SLOW_FPS = 25;

/**
 * The picture settings of a player: named levels, rows, an Auto that lowers a slow game and remembers it, and the save.
 *
 * The levels, their rows and the panel are the game's. The engine applies `resolution`, `samples`, `contactShade` and
 * `textures` itself, and tells the game about every other row.
 *
 * @situation let the player choose a graphics quality level or a texture quality
 * @situation lower the picture automatically on a slow computer and keep it for the next start
 * @situation save the player's settings and restore them, also an old or broken save
 * @situation start a weak or integrated graphics card on a lower level
 * @constraint list the levels from the best to the cheapest, each with the same rows
 * @constraint call `ignore()` in each step that is not play (menu, load, film, pause), and hand each frame report to `observe`
 * @constraint a change of `samples` or `contactShade` makes new shaders, so an Auto step in play keeps them for the next start
 * @override `ranges` and `choices` limit what a row can hold, and `key` names the save
 * @example const quality = createQualitySettings({ levels: { high: { resolution: 1, samples: 4 }, low: { resolution: 0.7, samples: 1 } }, start: { integrated: "low" } });
 * quality.attach(ctx.renderer);
 * quality.onChange((part) => { if ("grass" in part) grass.density = part.grass; });
 */
export function createQualitySettings<
  const Level extends string,
  const R extends Rows,
  const V extends Readonly<Record<string, Value>> = Record<never, never>,
>(options: IQualitySettingsOptions<Level, R, V>) {
  type State = QualitySettingsState<Level, R, V>;
  type Part = Partial<OwnState<Level>> & Record<string, unknown>;
  const { levels, key: name = "quality", start = {} } = options;
  const order = Object.keys(levels) as Level[];
  const best = order[0];
  if (best === undefined) throw new Error("createQualitySettings needs at least one level.");
  const rows = Object.keys(levels[best]).sort();
  for (const level of order)
    if (Object.keys(levels[level]).sort().join() !== rows.join())
      throw new Error(
        `createQualitySettings: every level needs the same rows (${rows.join(", ")}).`,
      );

  const defaults: Record<string, Value | undefined> = {
    ...options.values,
    ...levels[best],
    card: "",
    gpu: "",
    learned: "",
    level: best,
    quality: "auto",
  };
  const ranges: Record<string, readonly [number, number] | undefined> = {
    ...ENGINE_RANGES,
    ...options.ranges,
  };
  const choices: Record<string, readonly unknown[] | undefined> = {
    ...ENGINE_CHOICES,
    ...options.choices,
    card: ["", ...order],
    learned: ["", ...order.slice(1)],
    level: order,
    quality: ["auto", "custom", ...order],
  };
  const fits = (key: string, value: unknown): boolean => {
    if (!Object.hasOwn(defaults, key) || typeof value !== typeof defaults[key]) return false;
    const range = Object.hasOwn(ranges, key) ? ranges[key] : undefined;
    if (range !== undefined) return (value as number) >= range[0] && (value as number) <= range[1];
    return (Object.hasOwn(choices, key) ? choices[key]?.includes(value) : undefined) ?? true;
  };
  const valid = (part: object): Part =>
    Object.fromEntries(Object.entries(part).filter(([key, value]) => fits(key, value))) as Part;
  const recall = (): Part => {
    // Storage can be blocked, and a native player can have none.
    try {
      return valid(
        (JSON.parse(globalThis.localStorage.getItem(name) ?? "null") as object | null) ?? {},
      );
    } catch {
      return {};
    }
  };
  const levelled = (quality: OwnState<Level>["quality"], auto: Level): Part => {
    if (quality === "custom") return {};
    const level = quality === "auto" ? auto : quality;
    return { level, ...levels[level] } as Part;
  };

  // The rules below read the engine's own fields by name, and every other value by its key.
  const settings = { ...defaults, ...recall() } as OwnState<Level> & Record<string, unknown>;
  // Auto starts from what it learned in play, else from the card: a saved `level` alone does not count.
  Object.assign(settings, levelled(settings.quality, settings.learned || settings.card || best));

  let target: IQualityTarget | undefined;
  let picture: (() => { dispose?(): void }) | undefined;
  let chain: { dispose?(): void } | undefined;
  let shade: unknown;
  let samples: unknown;
  let detail: unknown;
  /** Brings the engine rows to the renderer. `inPlay` leaves out what needs new shaders: they would cost more than the row. */
  const apply = (inPlay = false): void => {
    if (target === undefined) return;
    const now = settings as IQualityRows;
    if (now.resolution !== undefined && now.resolution !== target.surface().resolutionScale)
      target.setResolutionScale(now.resolution, "auto-pinned");
    if (now.textures !== undefined && now.textures !== detail) {
      detail = now.textures;
      target.setTextureDetail?.(now.textures);
    }
    if (picture !== undefined && !inPlay && (chain === undefined || now.contactShade !== shade)) {
      shade = now.contactShade;
      chain?.dispose?.();
      chain = picture();
      // The new picture can bring a count of its own.
      samples = undefined;
    }
    if (now.samples !== undefined && !inPlay && now.samples !== samples) {
      samples = now.samples;
      target.setSampleCount?.(now.samples);
    }
  };
  const listeners: ((part: Partial<State>) => void)[] = [];
  const set = (part: Part, inPlay = false): void => {
    const changed = Object.fromEntries(
      Object.entries(part).filter(([key, value]) => settings[key] !== value),
    );
    const names = Object.keys(changed);
    if (names.length === 0) return;
    Object.assign(settings, changed);
    try {
      globalThis.localStorage.setItem(name, JSON.stringify(settings));
    } catch {
      // Blocked: the settings then last for this visit.
    }
    if (names.some((key) => rows.includes(key))) apply(inPlay);
    for (const listener of listeners) listener(changed as Partial<State>);
  };

  /** A choice of the player. It also brings what an Auto drop left for later, when the level or the row is the present one. */
  const choose = (part: Part): void => {
    set(part);
    if (Object.keys(part).some((key) => key === "quality" || rows.includes(key))) apply();
  };

  const setCard = (gpu: GpuClass | undefined): void => {
    // A renderer that cannot name its card says nothing about another card.
    if (gpu === undefined && settings.card) return;
    const card = (gpu === undefined ? undefined : start[gpu]) ?? best;
    if (card !== settings.card)
      set({ card, learned: "", ...(settings.quality === "auto" ? levelled("auto", card) : {}) });
  };

  const monitor = createSlowdownMonitor();
  return {
    /** The live values. Read them, and write only with `change`. */
    // quality-allow: State is the caller's generic type for this same record, which TypeScript cannot prove
    settings: settings as unknown as Readonly<State>,
    /** A change of the player. A level sets its rows, a row of a level makes the quality `custom`, and both stop Auto. */
    change(part: Partial<State>): void {
      const next = valid(part);
      if (next.quality !== undefined)
        choose({ ...next, learned: "", ...levelled(next.quality, settings.card || best) });
      else {
        const own = Object.keys(next).some(
          (key) => rows.includes(key) && next[key] !== settings[key],
        );
        choose(own ? { ...next, quality: "custom" } : next);
      }
    },
    /** Takes values over as they are, for a panel that runs apart from the game. */
    mirror: (part: Partial<State>): void => choose(valid(part)),
    /** Calls `listener` after each change, with only the changed values. */
    onChange(listener: (part: Partial<State>) => void): void {
      listeners.push(listener);
    },
    /** Records the class of the graphics card. The first start and another card take their first level from it. */
    setCard,
    /** Browser only: reads the card before the game loads, for a game that counts its things while it loads. */
    async readCard(): Promise<void> {
      try {
        const { gpu } = navigator as Navigator & {
          gpu?: { requestAdapter(): Promise<{ info: object } | null> };
        };
        const info = (await gpu?.requestAdapter())?.info;
        if (info !== undefined) setCard(classifyGpu(info).class);
      } catch {
        // The game starts on the best level, or on the class that its renderer reports.
      }
      // WebGPU gives no full name in a browser, WebGL often does.
      try {
        const gl = hostDocument()?.createElement("canvas").getContext("webgl");
        const known = gl?.getExtension("WEBGL_debug_renderer_info");
        const raw = gl?.getParameter(known?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as unknown;
        set({ gpu: gpuName(String(raw ?? "")) });
        gl?.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        // The panel then has no name.
      }
    },
    /**
     * Applies the engine rows, now and after each change. `build` makes the picture (a `WorldEnvironment`) from
     * `settings.contactShade`, and runs again when that row changes outside play.
     */
    attach(renderer: IQualityTarget, build?: () => { dispose?(): void }): void {
      target = renderer;
      picture = build;
      // A browser can class the same card in two ways, so there the renderer only fills a gap.
      if (!isWeb() || !settings.card) setCard(renderer.gpuClass?.class);
      if (!isWeb() || !settings.gpu) set({ gpu: gpuName(renderer.gpuClass?.fields.device ?? "") });
      apply();
    },
    /** The window in progress is not play: a menu, a load, a film or a pause. */
    ignore: monitor.ignore,
    /**
     * One frame report of the game. It gives the new level when Auto goes down: one level after two slow windows in a
     * row, and two levels when both are under 25 pictures per second.
     */
    observe(report: DrawWindow, screenFps = 60): Level | undefined {
      if (!monitor.observe(report, Math.min(60, screenFps)) || settings.quality !== "auto")
        return undefined;
      const at = order.indexOf(settings.level);
      const level =
        order[Math.min(order.length - 1, at + (monitor.pace() > 1000 / FAR_TOO_SLOW_FPS ? 2 : 1))];
      if (level === undefined || level === settings.level) return undefined;
      monitor.ignore();
      set({ learned: level, ...levelled("auto", level) }, true);
      return level;
    },
  };
}
