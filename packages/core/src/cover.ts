import { hostDocument } from "./platform.js";

/** How a static screen covers the world. */
export interface ICoverOptions {
  /**
   * A person uses the screen, so load work leaves the page time to paint and to answer. Default true.
   * `false` is for a loading picture that nobody clicks: the load then runs at full speed.
   */
  readonly interactive?: boolean;
}

/** Work behind a cover that needs real world draws. */
interface IDrawRequest {
  /** Named in `TN_COVER`. */
  readonly by: string;
  /** Asked once in each covered frame. The world is drawn while one request says yes. */
  readonly wants: () => boolean;
  /** Runs after each world draw, covered or not. */
  readonly drawn?: () => void;
}

/** Draws behind the cover before `lift()` may end: the first sends new things to the GPU, the second shows them. */
const LIFT_DRAWS = 2;
/** A picture that never gets ready must not hold a player on a static screen. */
const LIFT_LIMIT_MS = 3_000;

const now = (): number => globalThis.performance?.now() ?? Date.now();

// Load helpers get no game context, so a request reaches the running game through the module.
const requests = new Set<IDrawRequest>();

/** Asks for world draws while a cover stands. Returns the release. @internal */
export function requestWorldDraws(request: IDrawRequest): () => void {
  requests.add(request);
  return () => requests.delete(request);
}

/** The scene that asked is gone: its callbacks count no draw any more. @internal */
export const dropWorldDraws = (): void => requests.clear();

/**
 * The one owner of "a static screen stands over the world" (`ctx.cover`). While a cover stands, the engine
 * draws the world only when a load step asks for it, and the canvas keeps its last picture.
 *
 * @situation a menu, briefing, pause screen or opening film covers the whole canvas
 * @situation the game draws the world behind a static screen
 * @situation the menu freezes or answers late while the game loads
 */
export class Cover {
  /** The older names on `CanvasLayer` and `ctx.startup` set these. */
  opaque = false;
  keepWorldRendering = false;
  renderWorldDuringStartup = true;
  dom = false;

  readonly #firstPictureReady: () => boolean;
  readonly #onInteractive: (interactive: boolean) => void;
  #shown: { name: string; interactive: boolean; since: number; draws: number } | undefined;
  #by: Record<string, number> = {};
  #asking: string[] = [];
  #redraws = 0;
  #lift: { promise: Promise<void>; draws: number; since: number; end: () => void } | undefined;

  constructor(
    options: {
      /** The picture behind the cover can be shown. */
      firstPictureReady?: () => boolean;
      onInteractive?: (interactive: boolean) => void;
    } = {},
  ) {
    this.#firstPictureReady = options.firstPictureReady ?? (() => true);
    this.#onInteractive = options.onInteractive ?? (() => undefined);
  }

  /** The screen that stands over the world. */
  get name(): string | undefined {
    return this.#shown?.name;
  }

  /** A cover stands, and a person uses it. */
  get interactive(): boolean {
    return this.#shown?.interactive === true;
  }

  /** A static screen stands over the world. A second call names the next screen of the same cover. */
  show(name: string, { interactive = true }: ICoverOptions = {}): void {
    const before = this.interactive;
    if (this.#shown === undefined) {
      this.#by = {};
      this.#shown = { name, interactive, since: now(), draws: 0 };
    } else Object.assign(this.#shown, { name, interactive });
    // The new screen stands on, so whoever waited for the world has nothing to wait for.
    this.#lift?.end();
    this.#lift = undefined;
    if (before !== interactive) this.#onInteractive(interactive);
  }

  /**
   * Draws the first pictures behind the cover, then ends it. Remove your screen after it resolves.
   *
   * @example
   * ctx.cover.show("menu");
   * await ctx.cover.lift();
   * menu.hidden = true;
   */
  lift(): Promise<void> {
    if (this.#shown === undefined) return Promise.resolve();
    if (this.#lift === undefined) {
      let end: () => void = () => undefined;
      const promise = new Promise<void>((resolve) => {
        end = resolve;
      });
      this.#lift = { promise, draws: 0, since: now(), end };
    }
    return this.#lift.promise;
  }

  /** Draws the world once behind the cover: a see-through screen shows a change, such as a new setting. */
  redraw(): void {
    if (this.#shown !== undefined) this.#redraws = 1;
  }

  /** The start of the game is hidden: first-use work may run behind it. @internal */
  get coversStartup(): boolean {
    return this.#shown !== undefined || this.opaque || this.dom;
  }

  /** The game asked for a start without world draws, so no first picture will come. @internal */
  get startsUndrawn(): boolean {
    return (
      this.#shown === undefined &&
      this.opaque &&
      !this.renderWorldDuringStartup &&
      !this.keepWorldRendering
    );
  }

  /** Whether this frame draws the world. `starting` asks for the draws that startup itself needs. @internal */
  admits(starting: boolean): boolean {
    if (this.#shown === undefined)
      return !this.opaque || (starting && this.renderWorldDuringStartup) || this.keepWorldRendering;
    const asking = this.#asking;
    asking.length = 0;
    if (starting) asking.push("startup");
    if (this.#lift !== undefined) asking.push("lift");
    if (this.keepWorldRendering) asking.push("keepWorldRendering");
    if (this.#redraws > 0) asking.push("redraw");
    for (const request of requests) if (request.wants()) asking.push(request.by);
    return asking.length > 0;
  }

  /** The loop drew the world. @internal */
  drew(): void {
    for (const request of [...requests]) request.drawn?.();
    const shown = this.#shown;
    if (shown === undefined) return;
    shown.draws += 1;
    this.#redraws = 0;
    for (const by of this.#asking) this.#by[by] = (this.#by[by] ?? 0) + 1;
    const lift = this.#lift;
    if (lift === undefined) return;
    lift.draws += 1;
    if (lift.draws < LIFT_DRAWS) return;
    const late = !this.#firstPictureReady();
    if (late && now() - lift.since < LIFT_LIMIT_MS) return;
    this.#shown = this.#lift = undefined;
    this.#redraws = 0;
    if (shown.interactive) this.#onInteractive(false);
    console.info(
      `TN_COVER:${JSON.stringify({
        name: shown.name,
        ms: Math.round(now() - shown.since),
        draws: shown.draws,
        by: this.#by,
        ...(late ? { late } : {}),
      })}`,
    );
    lift.end();
  }

  dispose(): void {
    dropWorldDraws();
    this.#lift?.end();
    if (this.interactive) this.#onInteractive(false);
    this.#shown = this.#lift = undefined;
  }
}

const OPAQUE_COLOR = /^rgb\(|^color\([^/]*\)$/u;

/**
 * The page element that hides the whole canvas, if there is one.
 * ponytail: it asks at the middle of the canvas and finds one element that hides all of it. Two halves, or an
 * element without pointer events, stay unseen.
 *
 * @internal
 */
export function hidingElement(canvas: HTMLCanvasElement): Element | undefined {
  const page = hostDocument();
  const styleOf = page?.defaultView?.getComputedStyle.bind(page.defaultView);
  if (page?.elementsFromPoint === undefined || styleOf === undefined) return undefined;
  const box = canvas.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return undefined;
  for (const element of page.elementsFromPoint(
    box.left + box.width / 2,
    box.top + box.height / 2,
  )) {
    if (element === canvas) return undefined;
    const over = element.getBoundingClientRect();
    if (
      over.left > box.left ||
      over.top > box.top ||
      over.right < box.right ||
      over.bottom < box.bottom
    )
      continue;
    const solid = /^(?:IMG|VIDEO)$/u.test(element.tagName);
    if (!solid && !OPAQUE_COLOR.test(styleOf(element).backgroundColor)) continue;
    let seen = 1;
    for (let part: Element | null = element; part !== null; part = part.parentElement)
      seen *= Number(styleOf(part).opacity);
    if (seen === 1) return element;
  }
  return undefined;
}
