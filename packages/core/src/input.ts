import { Vector2 } from "three";
import {
  type GamepadNormalizer,
  type IStandardPad,
  createStandardPad,
  toStandardPad,
} from "./gamepad-mappings.js";
import { reportMarkerOnce } from "./report-once.js";

/**
 * One action, read either as a button through `pressed`/`justPressed`, a 2D axis through
 * `vector`, or a scalar axis through `axis`. Which one you get depends on the fields you fill in,
 * and mixing the two is what makes bindings confusing to read:
 *
 * ```ts
 * jump: { keys: ["Space"], buttons: [0] }                 // a button: key or *gamepad* button 0
 * fire: { keys: ["Space"], mouseButtons: [0] }            // a button: key or *left mouse*
 * move: { up: ["KeyW"], down: ["KeyS"], left: [...], right: [...] }  // an axis
 * ```
 *
 * **`buttons` is the gamepad, `mouseButtons` is the mouse.** They are separate devices and
 * `buttons: [0]` on a machine with no gamepad plugged in silently never fires.
 *
 * `up`/`down`/`left`/`right` are **directions of an axis**, not "the keys that press this".
 * They are named after the vector they build, so `pressed("move")` is true whenever any
 * direction is held — including `ArrowDown`. For a button, use `keys`.
 */
export interface IInputAction {
  /** **Gamepad** button indices that press this action. For the mouse, see `mouseButtons`. */
  readonly buttons?: readonly number[];
  /** **Gamepad** axis indices whose values contribute to `axis(name)`. */
  readonly gamepadAxes?: readonly number[];
  /**
   * **Mouse** button indices that press this action, numbered as `MouseEvent.button`:
   * `0` left, `1` middle, `2` right. Binding `2` also suppresses the browser context menu on
   * the pointer target, because a right-click binding is unusable while the menu eats it.
   */
  readonly mouseButtons?: readonly number[];
  /** Use only a mouse for this binding when the game handles touch separately. */
  readonly strictMouseButtons?: boolean;
  /**
   * Keyboard codes that press this action. Use this for a button — `jump`, `restart`, `fire`.
   * A key listed here never contributes to `vector`.
   */
  readonly keys?: readonly string[];
  /** The **−y** direction of `vector(name)`. Not "the keys that press this action" — see `keys`. */
  readonly down?: readonly string[];
  /** The −x direction of `vector(name)`. */
  readonly left?: readonly string[];
  /** Any active pointer or touch presses this action. */
  readonly pointer?: boolean;
  /** Add normalized browser/native wheel motion to `axis(name)`; negative DOM deltaY (toward-user) is positive. */
  readonly scroll?: boolean;
  /** Add the signed two-pointer distance change to `axis(name)`; moving apart is positive. */
  readonly pinch?: boolean;
  /**
   * Add raw mouse movement since the last input tick to `vector(name)`. A click on the pointer
   * target automatically asks for pointer capture when this binding is present; call
   * `captureMouse()` explicitly when a game needs to start capture from another named gesture.
   */
  readonly pointerRelative?: boolean;
  /** Disable the automatic click capture for a relative binding that has its own gesture. */
  readonly captureOnClick?: boolean;
  /** The +x direction of `vector(name)`. */
  readonly right?: readonly string[];
  /** The +y direction of `vector(name)`. */
  readonly up?: readonly string[];
}

/** The same binding with writable fields, for the engine's own copies. */
type WritableInputAction = { -readonly [K in keyof IInputAction]: IInputAction[K] };

export type InputBindings = Record<string, IInputAction>;

/**
 * One action's bindings as a player reads them, from `InputMap.describeBindings`. The per-field
 * lists mirror `IInputAction`; `keyboard`, `gamepad` and `touch` are the one-line labels a
 * control hint shows for that device, and `""` when the action has nothing on it.
 */
export interface IInputBindingDescription {
  readonly action: string;
  readonly keys: readonly string[];
  readonly mouseButtons: readonly string[];
  readonly buttons: readonly string[];
  readonly up: readonly string[];
  readonly down: readonly string[];
  readonly left: readonly string[];
  readonly right: readonly string[];
  /** Keys and mouse, joined with ` / `: `"Space"`, `"↑←↓→ / WASD"`, `"F / Left click"`. */
  readonly keyboard: string;
  /** Pad buttons and sticks: `"A"`, `"Left stick"`, `"Right stick ↕"`. */
  readonly gamepad: string;
  /** Touch gestures: `"Pinch"`, `"Tap"`. */
  readonly touch: string;
}

/** Which pad's button names `describeBindings` prints: Xbox `A`/`RT` or PlayStation `✕`/`R2`. */
export interface IDescribeBindingsOptions {
  readonly gamepadStyle?: "playstation" | "xbox";
}

/**
 * What the browser context menu does over the game surface. `"suppress"` is the default: a
 * right-click binding cannot work while the menu opens on the same press, and a context menu
 * over a game canvas is almost never what anyone wants. `"allow"` restores the browser default.
 */
export type ContextMenuPolicy = "allow" | "suppress";

/**
 * `MouseEvent.button` (0 left, 1 middle, 2 right) to the `PointerEvent.buttons` bit that is set
 * while it is held (1 left, 4 middle, 2 right). The two numbering schemes disagree for the
 * middle and right buttons, which is why this is a table rather than a shift.
 */
const MOUSE_BUTTON_BITS: readonly number[] = [1, 4, 2, 8, 16];

function mouseButtonMask(button: number): number {
  return MOUSE_BUTTON_BITS[button] ?? 0;
}

const HAPTICS_MARKER = "TN_HAPTICS_UNSUPPORTED";

/** The host's navigator as the haptics read it, or undefined where the runtime has none. */
function hapticsHost(): Navigator | undefined {
  return typeof navigator === "undefined" ? undefined : navigator;
}

/**
 * `navigator.vibrate`, read by key: the lib types its pattern as an iterable of durations where the
 * web API and the owned host both take one duration in milliseconds.
 */
function phoneVibrator(): ((pattern: number) => boolean) | undefined {
  if (typeof navigator === "undefined") return undefined;
  const host = navigator as { vibrate?: (pattern: number) => boolean };
  // Bound: a browser's vibrate called off its navigator throws "Illegal invocation".
  return typeof host.vibrate === "function" ? host.vibrate.bind(host) : undefined;
}

function requireHapticsDuration(durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new Error(
      `TN_HAPTICS_INVALID: durationMs must be a finite, non-negative number of milliseconds, received ${String(durationMs)}.`,
    );
  }
}

function reportHapticsUnsupported(reason: string): false {
  reportMarkerOnce(HAPTICS_MARKER, `${reason}, so this call returns false and does nothing.`);
  return false;
}

export interface IInputGamepad {
  readonly axes: ArrayLike<number>;
  readonly buttons: readonly { readonly pressed: boolean }[];
  /** The browser's device name, which carries the vendor:product an unmapped pad is looked up by. */
  readonly id?: string;
  /**
   * `"standard"` when the pad already uses the W3C standard layout, and `""` when the browser does
   * not know the device. A source with no `mapping` at all is standard by construction: the owned
   * native host builds standard pads, and so does a fixture.
   */
  readonly mapping?: string;
}

export type InputPlatformSource = () => readonly (IInputGamepad | null)[];

export interface IInputMapOptions {
  /**
   * Radial dead zone for both sticks, `0`..`1`. Default `0.2`, the stock Enhanced Input dead zone
   * (`UInputModifierDeadZone`, `LowerThreshold = 0.2`, `EDeadZoneType::Radial`). A stick inside it
   * reads zero, one outside it is rescaled so full tilt is still `1`. `0` publishes raw axes.
   */
  readonly gamepadDeadZone?: number;
}

export interface IRawInputPointer {
  readonly id: number;
  readonly pointerType?: string;
  buttons: number;
  readonly position: Vector2;
}

export interface IRawInputPointerEdge {
  readonly buttons: number;
  readonly pointerType?: string;
  readonly id: number;
  readonly position: Vector2;
  readonly type: "cancel" | "down" | "up";
}

export interface IRawInputState {
  readonly keys: ReadonlySet<string>;
  readonly pointer: {
    buttons: number;
    captured: boolean;
    down: boolean;
    readonly position: Vector2;
    /** Accumulated relative mouse motion since the last `tick`, in canvas pixels. */
    readonly relative: Vector2;
  };
  /** Pointer transitions captured since the previous input tick, grouped by pointer id. */
  readonly pointerEdges: ReadonlyMap<number, readonly IRawInputPointerEdge[]>;
  readonly pointers: ReadonlyMap<number, IRawInputPointer>;
  readonly gamepad: {
    axes: readonly number[];
    buttons: readonly boolean[];
  };
}

const DEFAULT_BINDINGS: InputBindings = {
  move: {
    down: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    up: ["KeyW", "ArrowUp"],
  },
};

const BINDING_KEY_FIELDS = ["down", "keys", "left", "right", "up"] as const;
const BINDING_INDEX_FIELDS = ["buttons", "gamepadAxes", "mouseButtons"] as const;
const BINDING_FLAG_FIELDS = [
  "captureOnClick",
  "pinch",
  "pointer",
  "pointerRelative",
  "scroll",
  "strictMouseButtons",
] as const;

function describeValue(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

/** A JSON-safe copy: the arrays are copied, so neither the caller nor the map aliases the other. */
function copyBinding(binding: IInputAction): IInputAction {
  const copy: WritableInputAction = { ...binding };
  if (binding.buttons !== undefined) copy.buttons = [...binding.buttons];
  if (binding.down !== undefined) copy.down = [...binding.down];
  if (binding.gamepadAxes !== undefined) copy.gamepadAxes = [...binding.gamepadAxes];
  if (binding.keys !== undefined) copy.keys = [...binding.keys];
  if (binding.left !== undefined) copy.left = [...binding.left];
  if (binding.mouseButtons !== undefined) copy.mouseButtons = [...binding.mouseButtons];
  if (binding.right !== undefined) copy.right = [...binding.right];
  if (binding.up !== undefined) copy.up = [...binding.up];
  return copy;
}

const KEY_LABELS = new Map([
  ["ArrowDown", "↓"],
  ["ArrowLeft", "←"],
  ["ArrowRight", "→"],
  ["ArrowUp", "↑"],
  ["Escape", "Esc"],
]);
const KEY_PREFIXES: readonly (readonly [RegExp, string])[] = [
  [/^Key([A-Z])$/, "$1"],
  [/^Digit(\d)$/, "$1"],
  [/^Numpad(.+)$/, "Num $1"],
  [/^(Shift|Alt|Meta)(Left|Right)$/, "$1"],
  [/^Control(Left|Right)$/, "Ctrl"],
];
const MOUSE_LABELS = ["Left click", "Middle click", "Right click"];
/** W3C standard-mapping button indices, as each pad family prints them. */
const PAD_LABELS = {
  playstation: ["✕", "○", "□", "△", "L1", "R1", "L2", "R2", "Share", "Options", "L3", "R3"],
  xbox: ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "LS", "RS"],
} as const;
const PAD_SHARED = ["D-pad ↑", "D-pad ↓", "D-pad ←", "D-pad →", "Home"];
const AXIS_LABELS = ["Left stick ↔", "Left stick ↕", "Right stick ↔", "Right stick ↕"];

function keyLabel(code: string): string {
  const named = KEY_LABELS.get(code);
  if (named !== undefined) return named;
  for (const [pattern, replacement] of KEY_PREFIXES)
    if (pattern.test(code)) return code.replace(pattern, replacement);
  return code;
}

function keyLabels(codes: readonly string[] | undefined): string[] {
  return [...new Set((codes ?? []).map(keyLabel))];
}

function describeAction(
  action: string,
  binding: IInputAction,
  style: "playstation" | "xbox",
): IInputBindingDescription {
  const keys = keyLabels(binding.keys);
  const [up, down, left, right] = [binding.up, binding.down, binding.left, binding.right].map(
    keyLabels,
  ) as [string[], string[], string[], string[]];
  // One cluster per index across the four directions: `↑←↓→`, then `WASD`.
  const clusters: string[] = [];
  for (let index = 0; index < Math.max(up.length, left.length, down.length, right.length); index++)
    clusters.push([up[index], left[index], down[index], right[index]].join(""));
  const mouseButtons = (binding.mouseButtons ?? []).map(
    (button) => MOUSE_LABELS[button] ?? `Mouse ${button}`,
  );
  const mouse = [...mouseButtons];
  if (binding.scroll === true) mouse.push("Wheel");
  if (binding.pointerRelative === true) mouse.push("Mouse");
  if (binding.pointer === true) mouse.push("Click");
  const buttons = (binding.buttons ?? []).map(
    (button) => PAD_LABELS[style][button] ?? PAD_SHARED[button - 12] ?? `Button ${button}`,
  );
  const sticks = (binding.gamepadAxes ?? []).map((axis) => AXIS_LABELS[axis] ?? `Axis ${axis}`);
  // `vector("move")` also reads the left stick, whatever the binding says.
  if (action === "move" && clusters.length > 0) sticks.unshift("Left stick");
  const touch: string[] = [];
  if (binding.pinch === true) touch.push("Pinch");
  if (binding.pointer === true) touch.push("Tap");
  return {
    action,
    buttons,
    down,
    gamepad: [...buttons, ...sticks].join(" / "),
    keyboard: [...clusters, ...keys, ...mouse].join(" / "),
    keys,
    left,
    mouseButtons,
    right,
    touch: touch.join(" / "),
    up,
  };
}

function isKeyCodes(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((code) => typeof code === "string");
}

function isDeviceIndices(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.every((index) => Number.isInteger(index) && index >= 0);
}

/**
 * The one check both the constructor and `setBinding` run: a field of the wrong shape silently
 * never fires, so it throws `TN_BINDING_INVALID` instead. Returns the map's own copy.
 */
function validateBinding(action: string, binding: IInputAction): IInputAction {
  const candidate: unknown = binding;
  if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new TypeError(
      `TN_BINDING_INVALID: input action "${action}" binding must be an object, received ${describeValue(candidate)}.`,
    );
  }
  for (const field of BINDING_KEY_FIELDS) {
    const value = binding[field];
    if (value !== undefined && !isKeyCodes(value)) {
      throw new TypeError(
        `TN_BINDING_INVALID: input action "${action}" field "${field}" must be an array of keyboard codes, received ${describeValue(value)}.`,
      );
    }
  }
  for (const field of BINDING_INDEX_FIELDS) {
    const value = binding[field];
    if (value !== undefined && !isDeviceIndices(value)) {
      throw new TypeError(
        `TN_BINDING_INVALID: input action "${action}" field "${field}" must be an array of non-negative integer device indices, received ${describeValue(value)}.`,
      );
    }
  }
  for (const field of BINDING_FLAG_FIELDS) {
    const value = binding[field];
    if (value !== undefined && typeof value !== "boolean") {
      throw new TypeError(
        `TN_BINDING_INVALID: input action "${action}" field "${field}" must be a boolean, received ${describeValue(value)}.`,
      );
    }
  }
  return copyBinding(binding);
}

const WHEEL_LINE_PIXELS = 16;
const WHEEL_PAGE_PIXELS = 800;
const WHEEL_PIXELS_PER_AXIS = 100;
const PINCH_DEAD_ZONE = 0.01;

function eventCode(event: Event): string | undefined {
  const candidate = event as Event & { code?: string; key?: string };
  return candidate.code ?? candidate.key;
}

type PointerLockTarget = EventTarget & {
  exitPointerLock?: () => void | Promise<void>;
  requestPointerLock?: () => void | Promise<void>;
};

type PointerLockDocument = EventTarget & {
  exitPointerLock?: () => void | Promise<void>;
  pointerLockElement?: unknown;
};

function pointerLockDocument(): PointerLockDocument | undefined {
  const candidate = (globalThis as typeof globalThis & { document?: unknown }).document;
  if (candidate === null || typeof candidate !== "object") return undefined;
  if (typeof (candidate as { addEventListener?: unknown }).addEventListener !== "function") {
    return undefined;
  }
  return candidate as PointerLockDocument;
}

const POINTER_LOCK_MARKER = "TN_POINTER_LOCK_UNSUPPORTED";

/**
 * True on a page whose browser has no Pointer Lock API at all: iPhone Safari, and WebKit's mobile
 * profile. There a capture or release is a no-op reported once, not a throw: Midway's start button
 * called `releaseMouse()` and an iPhone never left the briefing. A wrong target on a browser that
 * can lock still throws.
 */
function pointerLockUnsupported(): boolean {
  const document = pointerLockDocument();
  if (document === undefined || typeof document.exitPointerLock === "function") return false;
  reportMarkerOnce(
    POINTER_LOCK_MARKER,
    "this browser has no Pointer Lock API, so captureMouse and releaseMouse do nothing here.",
  );
  return true;
}

const browserGamepads: InputPlatformSource = () =>
  (globalThis.navigator as Navigator | undefined)?.getGamepads?.() ?? [];

const DEFAULT_GAMEPAD_DEAD_ZONE = 0.2;

/**
 * How far past the dead zone a stick must travel to claim the input from another pad, on the
 * rescaled axis: half travel. A worn stick jittering around the zone rescales to about `0.01` and
 * never claims, while a deliberate move always does. A button press claims at any deflection.
 */
const GAMEPAD_CLAIM_STICK = 0.5;

/** Stable names for pads a fixture reports with no `id`, so reporting allocates nothing per tick. */
const PAD_SLOT_KEYS: readonly string[] = Array.from({ length: 16 }, (_, index) => `slot-${index}`);

/**
 * The radial dead zone, in place. A stick inside `deadZone` reads zero; one outside is rescaled by
 * `(magnitude - deadZone) / (1 - deadZone)` so the edge of the zone is still `0` and full tilt is
 * still `1`, which is what makes a 0.6 stick read 0.5 rather than 0.4.
 */
function applyStickDeadZone(axes: number[], x: number, y: number, deadZone: number): void {
  // `0` is the documented raw-axes override, so it must publish the stick untouched — the rescale
  // below would still pull a corner in to the unit circle.
  if (!(deadZone > 0)) return;
  const zone = Math.min(deadZone, 1);
  const stickX = axes[x] ?? 0;
  const stickY = axes[y] ?? 0;
  const magnitude = Math.sqrt(stickX * stickX + stickY * stickY);
  if (magnitude <= zone || zone >= 1) {
    axes[x] = 0;
    axes[y] = 0;
    return;
  }
  const scale = Math.min(1, (magnitude - zone) / (1 - zone)) / magnitude;
  axes[x] = stickX * scale;
  axes[y] = stickY * scale;
}

/**
 * Ask the browser to lock the pointer to `target`, the capture every first-person mouse look needs.
 *
 * Returns the platform's own promise when it has one, so the caller can wait for the lock the way
 * the browser reports it, and `undefined` when the platform answered synchronously. A target that
 * cannot capture at all throws rather than leaving a game with a camera that never turns.
 */
export function captureMouse(target: EventTarget): Promise<void> | undefined {
  const lockTarget = target as PointerLockTarget;
  if (typeof lockTarget.requestPointerLock !== "function") {
    throw new Error("Pointer capture is unavailable on the input target.");
  }
  const result = lockTarget.requestPointerLock();
  return result === undefined ? undefined : Promise.resolve(result);
}

export class InputMap {
  readonly raw: IRawInputState;
  #bindings: InputBindings;
  #bindingNames: string[] = [];
  #vectors = new Map<string, Vector2>();
  #target: EventTarget;
  #heldKeys = new Set<string>();
  #pointerPosition = new Vector2();
  #pointerRelative = new Vector2();
  #relativeSample = new Vector2();
  #scrollDelta = 0;
  #scrollSample = 0;
  #pointerButtons = 0;
  #mouseButtons = 0;
  #pointers = new Map<number, IRawInputPointer>();
  #pointerEdges = new Map<number, readonly IRawInputPointerEdge[]>();
  #pendingPointerEdges = new Map<number, IRawInputPointerEdge[]>();
  #pinchPair: readonly [number, number] | undefined;
  #pinchDistance = 0;
  #pinchSample = 0;
  #gamepadAxes: number[] = [];
  #gamepadButtons: boolean[] = [];
  /** The pad every read goes through: one reused buffer, filled once per read and never allocated. */
  #padScratch: IStandardPad = createStandardPad();
  /** Which source slot the player last used. It stays active until another pad reports input. */
  #activePadSlot = -1;
  #padSeen = new Set<string>();
  #padReports = new Map<string, GamepadNormalizer>();
  /** Each slot's pressed-button mask and stick travel last tick: a pad takes the slot on a claim. */
  #padButtonMask: number[] = [];
  #padStick: number[] = [];
  /** Whether the current pad took the slot by claiming it, rather than by being the only pad there. */
  #activePadClaimed = false;
  /** The `TN_GAMEPAD` key per slot, and the `id` it was built from, so a tick allocates no string. */
  #padKeys: Array<string | undefined> = [];
  #padKeyIds: Array<string | undefined> = [];
  #previousPressed = new Map<string, boolean>();
  #suppressed = new Map<string, boolean>();
  #justPressed = new Set<string>();
  #justReleased = new Set<string>();
  /**
   * Presses seen since the last `tick`, kept even if the input was already released.
   *
   * Device state alone is sampled once a frame, so a press that starts and ends between two
   * ticks is simply not there when the frame looks — and a mouse click is normally shorter than
   * a frame at 60Hz. Without this latch a quick click does nothing at all, intermittently,
   * which reads as a broken game rather than a dropped edge.
   */
  #latchedKeys = new Set<string>();
  #latchedPointerButtons = 0;
  #latchedMouseButtons = 0;
  #latchedPointer = false;
  #pointerTarget: EventTarget;
  #source: InputPlatformSource;
  #tracksPinch = false;
  #listeners: Array<[EventTarget, string, EventListener]> = [];

  /**
   * Radial dead zone for both sticks; `0` publishes the raw axes. Read on every tick, so a game may
   * change it while running, and a value that is not a finite number from 0 through 1 reads as raw
   * axes. `defineGame({ gamepadDeadZone })` sets the starting value and refuses one it cannot honour.
   */
  gamepadDeadZone: number;

  constructor(
    bindings: InputBindings = DEFAULT_BINDINGS,
    target: EventTarget = globalThis,
    pointerTarget: EventTarget = target,
    source: InputPlatformSource = browserGamepads,
    contextMenu: ContextMenuPolicy = "suppress",
    options: IInputMapOptions = {},
  ) {
    const deadZone = options.gamepadDeadZone ?? DEFAULT_GAMEPAD_DEAD_ZONE;
    if (!Number.isFinite(deadZone) || deadZone < 0 || deadZone > 1) {
      throw new RangeError(
        `gamepadDeadZone must be a number from 0 through 1, received ${deadZone}.`,
      );
    }
    this.gamepadDeadZone = deadZone;
    this.#bindings = { ...DEFAULT_BINDINGS };
    for (const [action, binding] of Object.entries(bindings)) {
      this.#bindings[action] = validateBinding(action, binding);
    }
    // The action names never change: `setBinding` only replaces a declared one. Freezing the key
    // list keeps tick() from calling Object.keys every step.
    this.#bindingNames = Object.keys(this.#bindings);
    this.#target = target;
    this.#pointerTarget = pointerTarget;
    this.#source = source;
    this.#refreshDerivedBindings();
    this.raw = {
      gamepad: { axes: this.#gamepadAxes, buttons: this.#gamepadButtons },
      keys: this.#heldKeys,
      pointer: {
        buttons: this.#pointerButtons,
        captured: false,
        down: false,
        position: this.#pointerPosition,
        relative: this.#pointerRelative,
      },
      pointerEdges: this.#pointerEdges,
      pointers: this.#pointers,
    };
    this.#listen(this.#target, "keydown", (event) => {
      const code = eventCode(event);
      if (code !== undefined) {
        this.#heldKeys.add(code);
        this.#latchedKeys.add(code);
        this.#refreshSuppressed();
      }
    });
    this.#listen(this.#target, "keyup", (event) => {
      const code = eventCode(event);
      if (code !== undefined) this.#heldKeys.delete(code);
      this.#refreshSuppressed();
    });
    this.#listen(this.#target, "mousemove", (event) => this.#mouseEvent(event));
    this.#listen(this.#pointerTarget, "click", (event) => {
      // Read per click, not at construction: `setBinding` can add a relative binding later.
      if (!this.#wantsCaptureOnClick()) return;
      // Touch and pen gestures must not enter desktop relative-mouse mode.
      const pointerType = (event as PointerEvent).pointerType;
      if (pointerType && pointerType !== "mouse") return;
      this.#captureFromClick();
    });
    this.#listen(this.#pointerTarget, "pointerdown", (event) => this.#pointerEvent(event, "down"));
    // Always attached for the same reason: the wheel delta is only read by a scroll binding.
    this.#listen(this.#target, "wheel", (event) => this.#wheelEvent(event));
    this.#listen(this.#pointerTarget, "pointermove", (event) => this.#pointerEvent(event));
    this.#listen(this.#pointerTarget, "pointerup", (event) => this.#pointerEvent(event, "up"));
    this.#listen(this.#pointerTarget, "pointercancel", (event) =>
      this.#pointerEvent(event, "cancel"),
    );
    this.#listen(this.#target, "blur", () => this.clear());
    // The browser context menu is suppressed on the game surface by default. A right-click
    // binding is simply unusable while the menu eats the press, and no game yet built here has
    // wanted the menu over its own canvas. `contextMenu: "allow"` restores the browser default
    // for the rare case that does.
    if (contextMenu !== "allow") {
      this.#listen(this.#pointerTarget, "contextmenu", (event) => event.preventDefault());
    }
    const lockDocument = pointerLockDocument();
    const lockTargets = new Set<EventTarget>([this.#target, this.#pointerTarget]);
    if (lockDocument !== undefined) lockTargets.add(lockDocument);
    for (const target of lockTargets) {
      // A worker has no document to ask; its host forwards the page's verdict as `captured`.
      this.#listen(target, "pointerlockchange", (event) =>
        this.#syncCaptured((event as Event & { captured?: boolean }).captured),
      );
    }
  }

  /**
   * Replaces one declared action's binding — the Godot `InputMap.action_erase_events` +
   * `action_add_event` pair. `pressed`, `axis` and `vector` read the new binding on the next
   * `tick`. An action the game never declared in `defineGame({ input })` throws
   * `TN_BINDING_UNKNOWN`: there is nothing to replace.
   *
   * ```ts
   * onRebind: (action, binding) => map.setBinding(action, binding) // an options menu's key picker
   * ```
   */
  setBinding(action: string, binding: IInputAction): void {
    if (!Object.hasOwn(this.#bindings, action)) {
      throw new RangeError(
        `TN_BINDING_UNKNOWN: input action "${action}" is not declared in this game's bindings; declare it in defineGame({ input: { ... } }) before rebinding it.`,
      );
    }
    this.#bindings[action] = validateBinding(action, binding);
    this.#refreshDerivedBindings();
  }

  /**
   * A JSON-safe copy of every binding, so a game can save it and later feed each entry back to
   * `setBinding`. Mutating the copy changes nothing; the returned arrays are copies too.
   *
   * ```ts
   * localStorage.setItem("keys", JSON.stringify(map.bindings())) // an options menu saves here
   * ```
   */
  bindings(): InputBindings {
    const copy: InputBindings = {};
    for (const name of this.#bindingNames) {
      const binding = this.#bindings[name];
      if (binding !== undefined) copy[name] = copyBinding(binding);
    }
    return copy;
  }

  /**
   * The live bindings as a player reads them, so a control hint follows `setBinding` instead of
   * a hardcoded string. `actions` picks and orders the entries; omitted, every action is described.
   * An action the game never declared throws `TN_BINDING_UNKNOWN`. The result is plain JSON: publish
   * it in game state and render it with `<ControlsHint>` from `@threenative/ui`.
   *
   * ```ts
   * ctx.state.set({ controls: ctx.input.describeBindings(["move", "jump"]) }) // "WASD", "Space"
   * ```
   */
  describeBindings(
    actions: readonly string[] = this.#bindingNames,
    options: IDescribeBindingsOptions = {},
  ): IInputBindingDescription[] {
    const style = options.gamepadStyle ?? "xbox";
    return actions.map((action) => {
      const binding = Object.hasOwn(this.#bindings, action) ? this.#bindings[action] : undefined;
      if (binding === undefined) {
        throw new RangeError(
          `TN_BINDING_UNKNOWN: input action "${action}" is not declared in this game's bindings; declare it in defineGame({ input: { ... } }) before describing it.`,
        );
      }
      return describeAction(action, binding, style);
    });
  }

  /**
   * Returns a 2D action vector where +y is up. On a conventional XZ ground plane whose
   * forward direction is -z, map `vector.y` to `-z`. This differs from Godot's
   * `Input.get_vector`, where up is -y.
   */
  vector(name: string): Vector2 {
    let vector = this.#vectors.get(name);
    if (vector === undefined) {
      vector = new Vector2();
      this.#vectors.set(name, vector);
    }
    const binding = this.#bindings[name];
    if (binding === undefined) return vector.set(0, 0);
    vector.set(this.#isHeld(binding.left) ? -1 : 0, this.#isHeld(binding.down) ? -1 : 0);
    if (this.#isHeld(binding.right)) vector.x += 1;
    if (this.#isHeld(binding.up)) vector.y += 1;
    if (name === "move" && this.#gamepadAxes.length >= 2) {
      vector.x += this.#gamepadAxes[0] ?? 0;
      vector.y += -(this.#gamepadAxes[1] ?? 0);
    }
    if (binding.pointerRelative === true) vector.add(this.#relativeSample);
    return binding.pointerRelative === true ? vector : vector.clampLength(0, 1);
  }

  /**
   * Returns a scalar action for this fixed-step tick, clamped to `[-1, 1]`.
   *
   * `scroll: true` normalizes wheel deltas to pixels before scaling them: one line is 16 pixels,
   * one page is 800 pixels, and 100 pixels is one axis unit. Browser and native wheel events use
   * the same DOM sign convention, so scrolling the wheel toward the user (negative DOM `deltaY`) is
   * positive and scrolling away (positive DOM `deltaY`) is negative. `pinch: true` reports the relative distance change of the first two active pointers;
   * a third pointer is ignored and a changing pair starts a new gesture without a jump.
   */
  axis(name: string): number {
    const binding = this.#bindings[name];
    if (binding === undefined) return 0;
    let value = 0;
    if (binding.scroll === true) value += this.#scrollSample;
    if (binding.pinch === true) value += this.#pinchSample;
    const axes = binding.gamepadAxes;
    if (axes !== undefined) {
      for (let index = 0; index < axes.length; index += 1) {
        const axisIndex = axes[index] as number;
        const axis = this.#gamepadAxes[axisIndex];
        if (axis !== undefined && Number.isFinite(axis)) value += axis;
      }
    }
    return Math.max(-1, Math.min(1, value));
  }

  /**
   * Request pointer capture explicitly from a named game gesture. Relative bindings request it on
   * canvas click by default. A refused lock — an unfocused window, an untrusted gesture — leaves
   * `raw.pointer.captured` false and warns once as `TN_POINTER_LOCK_REFUSED:`, never a rejection.
   */
  captureMouse(): void {
    if (this.raw.pointer.captured || pointerLockUnsupported()) return;
    const result = captureMouse(this.#pointerTarget);
    if (result === undefined) {
      this.#syncCaptured(true);
      return;
    }
    void result.then(
      () => this.#syncCaptured(true),
      (error: unknown) => {
        this.raw.pointer.captured = false;
        console.warn(
          `TN_POINTER_LOCK_REFUSED: ${error instanceof Error ? error.message : String(error)}`,
        );
      },
    );
  }

  /** Release pointer capture. A browser refusal remains an unhandled rejection. */
  releaseMouse(): void {
    const document = pointerLockDocument();
    const target = (document ?? this.#pointerTarget) as PointerLockTarget;
    const exit = target.exitPointerLock;
    if (typeof exit !== "function") {
      if (pointerLockUnsupported()) {
        this.#syncCaptured(false);
        return;
      }
      throw new Error("Pointer capture release is unavailable on the input target.");
    }
    const result = exit.call(target);
    if (result === undefined) {
      this.#syncCaptured(false);
      return;
    }
    void result.then(
      () => this.#syncCaptured(false),
      (error: unknown) => {
        throw error;
      },
    );
  }

  /**
   * Godot's `Input.vibrate_handheld`: shake the phone for `durationMs`, through `navigator.vibrate`.
   *
   * Returns whether the platform took the request. A browser without the API, or a device with no
   * motor, reports `TN_HAPTICS_UNSUPPORTED` once and returns false, so a game that vibrates on every
   * hit does not fill the console. A rumble on a pad is `startJoyVibration`.
   *
   * @situation shake the phone when the player takes a hit
   * @situation vibrate on a mobile tap or a landed shot
   * @constraint the engine does not decide what vibrates: a game that never calls it never shakes
   * @constraint throws `TN_HAPTICS_INVALID` on a negative or non-finite duration
   * @example if (ctx.input.vibrateHandheld(80)) hud.flashHit();
   */
  vibrateHandheld(durationMs: number): boolean {
    requireHapticsDuration(durationMs);
    const vibrate = phoneVibrator();
    if (vibrate === undefined)
      return reportHapticsUnsupported("this runtime has no navigator.vibrate");
    if (vibrate(durationMs) === false)
      return reportHapticsUnsupported("navigator.vibrate found no vibration motor here");
    return true;
  }

  /**
   * Godot's `Input.start_joy_vibration`: rumble pad `device` through its
   * `vibrationActuator.playEffect("dual-rumble")`, with `weak` and `strong` motor magnitudes.
   *
   * Returns whether the request was dispatched. A pad, browser or host with no actuator reports
   * `TN_HAPTICS_UNSUPPORTED` once and returns false; a browser answers with a promise, whose refusal
   * is reported there rather than thrown. `durationMs` is milliseconds and magnitudes are `0`..`1`.
   *
   * @situation rumble the controller when the player fires or crashes
   * @situation start a joypad vibration on one pad
   * @constraint throws `TN_HAPTICS_INVALID` on a negative or non-finite duration
   * @example ctx.input.startJoyVibration(0.4, 0.8, 250);
   */
  startJoyVibration(weak: number, strong: number, durationMs: number, device = 0): boolean {
    requireHapticsDuration(durationMs);
    const actuator = hapticsHost()?.getGamepads?.()[device]?.vibrationActuator;
    const playEffect = actuator?.playEffect;
    if (playEffect === undefined)
      return reportHapticsUnsupported(`gamepad ${device} has no vibration actuator`);
    const effect: GamepadEffectParameters = {
      duration: durationMs,
      strongMagnitude: strong,
      weakMagnitude: weak,
    };
    const result: unknown = playEffect.call(actuator, "dual-rumble", effect);
    // The native host answers with the web result string; a browser answers with a promise, whose
    // refusal lands after this returns and must not escape as an unhandled rejection.
    if (typeof result === "string") {
      if (result === "not-supported")
        return reportHapticsUnsupported(`gamepad ${device} cannot rumble`);
      return true;
    }
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === "function") {
      void (result as PromiseLike<unknown>).then(
        (outcome) => {
          if (outcome === "not-supported")
            reportHapticsUnsupported(`gamepad ${device} cannot rumble`);
        },
        () => reportHapticsUnsupported(`gamepad ${device} cannot rumble`),
      );
    }
    return true;
  }

  /** Consume the current action across a menu or camera cut, including latched taps. */
  suppressUntilRelease(name: string): void {
    if (this.#bindings[name] === undefined) return;
    this.#justPressed.delete(name);
    this.#justReleased.delete(name);
    this.#previousPressed.delete(name);
    const held = this.#held(name);
    if (held || this.#latchedPressed(name)) this.#suppressed.set(name, held);
  }

  // A release and another press can both arrive before tick. Keep the old latch
  // consumed until tick, but let a new press through as soon as it happens.
  #refreshSuppressed(): void {
    if (this.#suppressed.size === 0) return;
    for (const [name, wasHeld] of this.#suppressed) {
      if (!this.#held(name)) this.#suppressed.set(name, false);
      else if (!wasHeld) this.#suppressed.delete(name);
    }
  }

  pressed(name: string): boolean {
    return !this.#suppressed.has(name) && this.#held(name);
  }

  #held(name: string): boolean {
    const binding = this.#bindings[name];
    if (binding === undefined) return false;
    if (
      this.#isHeld(binding.keys) ||
      this.#isHeld(binding.down) ||
      this.#isHeld(binding.left) ||
      this.#isHeld(binding.right) ||
      this.#isHeld(binding.up) ||
      (binding.pointer === true && this.#pointers.size > 0)
    )
      return true;
    const mouseButtons = binding.mouseButtons;
    if (mouseButtons !== undefined) {
      const held = binding.strictMouseButtons === true ? this.#mouseButtons : this.#pointerButtons;
      for (let index = 0; index < mouseButtons.length; index += 1) {
        if ((held & mouseButtonMask(mouseButtons[index] as number)) !== 0) return true;
      }
    }
    const gamepadButtons = binding.buttons;
    if (gamepadButtons !== undefined) {
      for (let index = 0; index < gamepadButtons.length; index += 1) {
        if (this.#gamepadButtons[gamepadButtons[index] as number] === true) return true;
      }
    }
    return false;
  }

  justPressed(name: string): boolean {
    return this.#justPressed.has(name);
  }

  justReleased(name: string): boolean {
    return this.#justReleased.has(name);
  }

  tick(): void {
    this.#publishPointerEdges();
    this.#relativeSample.copy(this.#pointerRelative);
    this.#pointerRelative.set(0, 0);
    this.#scrollSample = this.#clampAxis(this.#scrollDelta);
    this.#scrollDelta = 0;
    this.#samplePinch();
    this.#sampleGamepad();
    this.#justPressed.clear();
    this.#justReleased.clear();
    for (let index = 0; index < this.#bindingNames.length; index += 1) {
      const name = this.#bindingNames[index] as string;
      // A press that came and went inside this frame still counts as a press. `pressed()` stays
      // instantaneous — it answers "is it down right now" — while the edge is latched, so a tap
      // reports justPressed on this frame and justReleased on the next one.
      const held = this.#held(name);
      const current = held || this.#latchedPressed(name);
      if (this.#suppressed.has(name)) {
        if (!held) this.#suppressed.delete(name);
        continue;
      }
      const previous = this.#previousPressed.get(name) ?? false;
      if (current && !previous) this.#justPressed.add(name);
      if (!current && previous) this.#justReleased.add(name);
      this.#previousPressed.set(name, current);
    }
    this.#latchedKeys.clear();
    this.#latchedPointerButtons = 0;
    this.#latchedMouseButtons = 0;
    this.#latchedPointer = false;
  }

  clear(): void {
    this.#heldKeys.clear();
    this.#latchedKeys.clear();
    this.#latchedPointerButtons = 0;
    this.#latchedMouseButtons = 0;
    this.#latchedPointer = false;
    this.#pointerEdges.clear();
    this.#pendingPointerEdges.clear();
    this.#pointers.clear();
    this.#pointerButtons = 0;
    this.#mouseButtons = 0;
    this.#pointerPosition.set(0, 0);
    this.#pointerRelative.set(0, 0);
    this.#relativeSample.set(0, 0);
    this.#scrollDelta = 0;
    this.#scrollSample = 0;
    this.raw.pointer.buttons = 0;
    this.raw.pointer.down = false;
    this.#pinchPair = undefined;
    this.#pinchDistance = 0;
    this.#pinchSample = 0;
    this.#activePadSlot = -1;
    this.#previousPressed.clear();
    this.#suppressed.clear();
    this.#justPressed.clear();
    this.#justReleased.clear();
  }

  dispose(): void {
    if (this.raw.pointer.captured) {
      try {
        this.releaseMouse();
      } catch {
        this.raw.pointer.captured = false;
      }
    }
    for (const [target, type, listener] of this.#listeners)
      target.removeEventListener(type, listener);
    this.#listeners = [];
    this.clear();
  }

  /**
   * Reads every pad once, normalizes each to the standard mapping, and publishes the one pad the
   * player is holding. Reading the first non-null slot instead let a wheel or a paired-but-idle
   * dongle at slot 0 swallow the pad in the player's hands.
   */
  #sampleGamepad(): void {
    const sources = this.#source();
    this.#padSeen.clear();
    let claimSlot = -1;
    let inputSlot = -1;
    let firstMapped = -1;
    let activeStillMapped = false;
    for (let index = 0; index < sources.length; index += 1) {
      const pad = sources[index];
      if (pad === null || pad === undefined) {
        this.#forgetPad(index);
        continue;
      }
      if (this.#readPad(pad, index) === "unmapped") {
        this.#forgetPad(index);
        continue;
      }
      if (firstMapped < 0) firstMapped = index;
      // A claim, not a level and not a pad-wide edge: a worn stick resting past the dead zone reports
      // input on every tick, and one jittering across the zone produces an edge every few ticks, so
      // either test would let a phantom pad take the slot in the middle of a real move — the bug this
      // PRD exists to remove. A wedge either presses a button that was up, or travels past half a
      // stick; a resting stick does neither, and a button press reclaims even while the player is
      // already holding their stick still.
      const mask = this.#padButtonMaskNow();
      const stick = this.#padStickNow();
      const pressedNewButton = (mask & ~(this.#padButtonMask[index] ?? 0)) !== 0;
      const travelled =
        stick >= GAMEPAD_CLAIM_STICK && (this.#padStick[index] ?? 0) < GAMEPAD_CLAIM_STICK;
      if ((pressedNewButton || travelled) && claimSlot < 0) claimSlot = index;
      this.#padButtonMask[index] = mask;
      this.#padStick[index] = stick;
      if (this.#padHasInput() && inputSlot < 0) inputSlot = index;
      if (index === this.#activePadSlot) activeStillMapped = true;
    }
    // A source that shrinks never visits its old slots again, so they are forgotten here; otherwise a
    // pad that later connects into one of them would inherit the previous pad's claim history.
    for (let index = sources.length; index < this.#padButtonMask.length; index += 1)
      this.#forgetPad(index);
    for (const key of this.#padReports.keys())
      if (!this.#padSeen.has(key)) this.#padReports.delete(key);
    // The pad the player last claimed owns the input, and keeps it while idle so its releases are
    // read. A pad that disappeared, or one the browser now reports unmapped, hands over to whichever
    // pad is being held, then to the first pad there is. A slot nobody claimed — it merely held the
    // input when nothing else did — is not owned, so a gentle tilt of the pad in the player's hands
    // outranks it; that is what stops an idle dongle in slot 0 from needing a claim to get past.
    let active: number;
    let owned = false;
    if (claimSlot >= 0) {
      active = claimSlot;
      owned = true;
    } else if (activeStillMapped && this.#activePadClaimed && this.#activePadSlot >= 0) {
      active = this.#activePadSlot;
      owned = true;
    } else if (inputSlot >= 0) {
      active = inputSlot;
    } else {
      active = firstMapped;
    }
    this.#activePadSlot = active;
    this.#activePadClaimed = owned;
    // Reused buffers: fresh arrays here were four allocations per update step, device or not.
    this.#gamepadAxes.length = 0;
    this.#gamepadButtons.length = 0;
    const pad = active < 0 ? undefined : sources[active];
    if (pad === null || pad === undefined || this.#readPad(pad, active) === "unmapped") {
      this.raw.gamepad.axes = this.#gamepadAxes;
      this.raw.gamepad.buttons = this.#gamepadButtons;
      return;
    }
    for (const axis of this.#padScratch.axes) this.#gamepadAxes.push(axis);
    for (const button of this.#padScratch.buttons) this.#gamepadButtons.push(button.pressed);
    this.raw.gamepad.axes = this.#gamepadAxes;
    this.raw.gamepad.buttons = this.#gamepadButtons;
  }

  /** Normalizes one pad into the scratch buffer and reports it once per connect. */
  #readPad(pad: IInputGamepad, index: number): GamepadNormalizer {
    const normalizer = toStandardPad(pad, this.#padScratch);
    // `index:id`: two identical pads are two pads, and a hotplug that moves a pad to another slot
    // is a new reading of where it is rather than a silent re-use of the old line. Built once per
    // slot:id, because a template literal allocates and this runs twice a tick for the active pad.
    const id = pad.id;
    let key = this.#padKeys[index];
    if (key === undefined || this.#padKeyIds[index] !== id) {
      key = `${index}:${id ?? (PAD_SLOT_KEYS[index] as string)}`;
      this.#padKeys[index] = key;
      this.#padKeyIds[index] = id;
    }
    this.#padSeen.add(key);
    if (this.#padReports.get(key) !== normalizer) {
      this.#padReports.set(key, normalizer);
      console.info(
        `TN_GAMEPAD ${JSON.stringify({
          deadZone: this.gamepadDeadZone,
          id: pad.id ?? (PAD_SLOT_KEYS[index] as string),
          mapping: normalizer,
        })}`,
      );
    }
    applyStickDeadZone(this.#padScratch.axes, 0, 1, this.gamepadDeadZone);
    applyStickDeadZone(this.#padScratch.axes, 2, 3, this.gamepadDeadZone);
    return normalizer;
  }

  /** Clears one slot's claim history, so a pad that returns to it starts from rest. */
  #forgetPad(index: number): void {
    this.#padButtonMask[index] = 0;
    this.#padStick[index] = 0;
  }

  /** The scratch pad's pressed buttons as a mask, so a new press is one integer compare. */
  #padButtonMaskNow(): number {
    let mask = 0;
    const buttons = this.#padScratch.buttons;
    for (let index = 0; index < buttons.length; index += 1)
      if (buttons[index]?.pressed === true) mask |= 1 << index;
    return mask;
  }

  /** The scratch pad's larger stick travel on the rescaled axes, which is what a claim compares. */
  #padStickNow(): number {
    const axes = this.#padScratch.axes;
    const left = Math.sqrt((axes[0] ?? 0) ** 2 + (axes[1] ?? 0) ** 2);
    const right = Math.sqrt((axes[2] ?? 0) ** 2 + (axes[3] ?? 0) ** 2);
    return Math.max(left, right);
  }

  /** Whether the normalized pad in the scratch buffer has moved past its dead zone or pressed anything. */
  #padHasInput(): boolean {
    for (const axis of this.#padScratch.axes) if (axis !== 0) return true;
    for (const button of this.#padScratch.buttons) if (button.pressed) return true;
    return false;
  }

  /** Was this action pressed at any point since the last tick, even if already released? */
  #latchedPressed(name: string): boolean {
    const binding = this.#bindings[name];
    if (binding === undefined) return false;
    if (
      this.#isLatched(binding.keys) ||
      this.#isLatched(binding.down) ||
      this.#isLatched(binding.left) ||
      this.#isLatched(binding.right) ||
      this.#isLatched(binding.up) ||
      (binding.pointer === true && this.#latchedPointer)
    )
      return true;
    const mouseButtons = binding.mouseButtons;
    if (mouseButtons !== undefined) {
      const latched =
        binding.strictMouseButtons === true
          ? this.#latchedMouseButtons
          : this.#latchedPointerButtons;
      for (let index = 0; index < mouseButtons.length; index += 1) {
        if ((latched & mouseButtonMask(mouseButtons[index] as number)) !== 0) return true;
      }
    }
    return false;
  }

  /** Recomputes what the constructor cached from the bindings, after `setBinding` replaced one. */
  #refreshDerivedBindings(): void {
    this.#tracksPinch = this.#bindingNames.some((name) => this.#bindings[name]?.pinch === true);
  }

  /** Whether any binding asks for automatic click capture, read per click so a rebind takes hold. */
  #wantsCaptureOnClick(): boolean {
    for (const name of this.#bindingNames) {
      const binding = this.#bindings[name];
      if (binding?.pointerRelative === true && binding.captureOnClick !== false) return true;
    }
    return false;
  }

  #isHeld(codes: readonly string[] | undefined): boolean {
    if (codes === undefined) return false;
    for (let index = 0; index < codes.length; index += 1) {
      if (this.#heldKeys.has(codes[index] as string)) return true;
    }
    return false;
  }

  #isLatched(codes: readonly string[] | undefined): boolean {
    if (codes === undefined) return false;
    for (let index = 0; index < codes.length; index += 1) {
      if (this.#latchedKeys.has(codes[index] as string)) return true;
    }
    return false;
  }

  #listen(target: EventTarget, type: string, listener: EventListener): void {
    target.addEventListener(type, listener);
    this.#listeners.push([target, type, listener]);
  }

  #publishPointerEdges(): void {
    this.#pointerEdges.clear();
    for (const [id, edges] of this.#pendingPointerEdges) this.#pointerEdges.set(id, edges);
    this.#pendingPointerEdges.clear();
  }

  #mouseEvent(event: Event): void {
    const mouse = event as MouseEvent;
    if (Number.isFinite(mouse.movementX)) this.#pointerRelative.x += mouse.movementX;
    if (Number.isFinite(mouse.movementY)) this.#pointerRelative.y += mouse.movementY;
  }

  #wheelEvent(event: Event): void {
    // The game's wheel listener lives on the window so a game with no HUD still zooms anywhere.
    // A wheel that landed on a DOM overlay (a scrollable settings list, say) belongs to that
    // overlay: bubbling it into the game would zoom the camera while the player scrolls the HUD.
    const eventTarget = event.target;
    if (
      eventTarget !== null &&
      eventTarget !== undefined &&
      eventTarget !== this.#target &&
      eventTarget !== this.#pointerTarget
    )
      return;
    const wheel = event as Event & { deltaMode?: number; deltaY?: number };
    const deltaY = wheel.deltaY;
    if (deltaY === undefined || !Number.isFinite(deltaY)) return;
    const deltaMode = wheel.deltaMode;
    const pixelsPerDelta =
      deltaMode === 1 ? WHEEL_LINE_PIXELS : deltaMode === 2 ? WHEEL_PAGE_PIXELS : 1;
    this.#scrollDelta += (-deltaY * pixelsPerDelta) / WHEEL_PIXELS_PER_AXIS;
  }

  #samplePinch(): void {
    if (!this.#tracksPinch) return;
    const pointers = this.#pointers.values();
    const first = pointers.next().value as IRawInputPointer | undefined;
    const second = pointers.next().value as IRawInputPointer | undefined;
    if (first === undefined || second === undefined) {
      this.#pinchPair = undefined;
      this.#pinchDistance = 0;
      this.#pinchSample = 0;
      return;
    }

    const distance = first.position.distanceTo(second.position);
    const pair = this.#pinchPair;
    if (
      pair === undefined ||
      pair[0] !== first.id ||
      pair[1] !== second.id ||
      !Number.isFinite(distance)
    ) {
      this.#pinchPair = [first.id, second.id];
      this.#pinchDistance = distance;
      this.#pinchSample = 0;
      return;
    }

    const previousDistance = this.#pinchDistance;
    this.#pinchDistance = distance;
    if (previousDistance <= 0 || !Number.isFinite(previousDistance)) {
      this.#pinchSample = 0;
      return;
    }
    const delta = distance / previousDistance - 1;
    this.#pinchSample = Math.abs(delta) <= PINCH_DEAD_ZONE ? 0 : this.#clampAxis(delta);
  }

  #clampAxis(value: number): number {
    return Math.max(-1, Math.min(1, value));
  }

  #syncCaptured(fallback?: boolean): void {
    const document = pointerLockDocument();
    if (document?.pointerLockElement !== undefined) {
      this.raw.pointer.captured = document.pointerLockElement === this.#pointerTarget;
    } else if (fallback !== undefined) {
      this.raw.pointer.captured = fallback;
    }
  }

  #captureFromClick(): void {
    this.captureMouse();
  }

  #pointerEvent(event: Event, edgeType?: IRawInputPointerEdge["type"]): void {
    const pointer = event as PointerEvent;
    const id = pointer.pointerId ?? 0;
    const buttons = pointer.buttons ?? 0;
    const x = pointer.clientX ?? 0;
    const y = pointer.clientY ?? 0;
    this.#recordPointerEdge(id, buttons, x, y, edgeType, pointer.pointerType);
    const phantomRelease =
      edgeType === undefined && this.raw.pointer.captured && buttons === 0 && pointer.button === -1;
    this.#latchedPointerButtons |= buttons;
    if (!pointer.pointerType || pointer.pointerType === "mouse") {
      if (!phantomRelease) this.#mouseButtons = buttons;
      this.#latchedMouseButtons |= buttons;
    }
    if (edgeType === "down") this.#latchedPointer = true;
    const tracked = this.#pointers.get(id);
    if (edgeType === "down") {
      if (tracked === undefined) {
        this.#pointers.set(id, {
          buttons,
          id,
          pointerType: pointer.pointerType,
          position: new Vector2(x, y),
        });
      } else {
        tracked.buttons = buttons;
        tracked.position.set(x, y);
      }
    } else if (edgeType === "up" || edgeType === "cancel") {
      this.#pointers.delete(id);
    } else if (tracked !== undefined) {
      // Under pointer lock Chromium sends a move that presses or releases nothing (`button` -1)
      // with `buttons` 0 while a button is held, about every fifth frame: it released a held block
      // or lock button. Locked, the pointer cannot leave the page, so its pointerup still arrives.
      // Unlocked, the same move is what clears a button released outside the window.
      if (!phantomRelease) tracked.buttons = buttons;
      tracked.position.set(x, y);
    }
    const primary = this.#pointers.values().next().value as IRawInputPointer | undefined;
    if (primary !== undefined) {
      this.#pointerButtons = primary.buttons;
      this.#pointerPosition.copy(primary.position);
    } else if (edgeType === undefined || tracked !== undefined) {
      this.#pointerButtons = buttons;
      this.#pointerPosition.set(x, y);
    }
    this.#refreshSuppressed();
    this.raw.pointer.buttons = this.#pointerButtons;
    this.raw.pointer.down = primary !== undefined;
    const capture = this.#pointerTarget as EventTarget & {
      releasePointerCapture?: (id: number) => void;
      setPointerCapture?: (id: number) => void;
    };
    // Browser conformance injects untrusted PointerEvents with dispatchEvent(). Chromium
    // rejects pointer capture for those events because no physical pointer is active.
    // Real browser input remains captured; native hosts may omit isTrusted and keep their stub.
    if (pointer.isTrusted !== false) {
      try {
        if (edgeType === "down") capture.setPointerCapture?.(id);
        if (edgeType === "up" || edgeType === "cancel") capture.releasePointerCapture?.(id);
      } catch (error) {
        // A pointer-lock transition can make a trusted event temporarily uncapturable.
        if (!(error instanceof Error && error.name === "InvalidStateError")) throw error;
      }
    }
  }

  #recordPointerEdge(
    id: number,
    buttons: number,
    x: number,
    y: number,
    edgeType: IRawInputPointerEdge["type"] | undefined,
    pointerType: string | undefined,
  ): void {
    if (edgeType === undefined) return;
    let edges = this.#pendingPointerEdges.get(id);
    if (edges === undefined) {
      edges = [];
      this.#pendingPointerEdges.set(id, edges);
    }
    edges.push({ buttons, id, pointerType, position: new Vector2(x, y), type: edgeType });
  }
}
