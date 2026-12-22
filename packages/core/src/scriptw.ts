// Static entry for the opt-in scriptw host. Browser boot, DOM and UI stay in main.ts.
import {
  type Camera,
  NoColorSpace,
  OrthographicCamera,
  PerspectiveCamera,
  SRGBColorSpace,
  Texture,
  Vector2,
  Scene as World,
  type Wrapping,
} from "three";

declare function playerDecodeImage(id: number, bytes: Uint8Array): number;
declare function playerSurfaceSize(): number;
declare function playerSurfaceHeight(): number;
declare function playerClock(): number;
declare function playerLiveKeys(captured: boolean, out: Uint8Array): number;
declare function playerInput(out: Uint8Array): number;

// One comma-separated TN_PLAYER_KEYS snapshot per tick. Hold the final snapshot.
function inputFrames(): string[] {
  const size = playerInput(new Uint8Array(0));
  if (size < 0) throw new Error("TN_PLAYER_INPUT");
  const bytes = new Uint8Array(size);
  if (size !== playerInput(bytes)) throw new Error("TN_PLAYER_INPUT");
  return new TextDecoder().decode(bytes).split(";");
}
declare function playerLoad(path: Uint8Array): bigint;
declare function playerPoll(asset: bigint): number;
declare function playerCopy(asset: bigint, out: Uint8Array): boolean;

const encoder = new TextEncoder();
export interface ITextureOptions {
  readonly data?: boolean;
  readonly wrap?: Wrapping;
  readonly repeat?: number | readonly [number, number];
  readonly anisotropy?: number;
}

export class Assets {
  async resolve(path: string): Promise<readonly string[]> {
    return [path];
  }
  // Like core's native cache-disabled path, these files are installed already.
  // No download or manifest byte count contributes to the loading bar.
  async prefetch(paths: readonly string[]) {
    return { requested: paths.length, requestedBytes: 0, settled: paths.length, settledBytes: 0 };
  }
  private requested = 0;
  private readonly pending: string[] = [];
  get progress() {
    return {
      pending: [...new Set(this.pending)],
      requested: this.requested,
      requestedBytes: 0,
      settled: this.requested - this.pending.length,
      settledBytes: 0,
    };
  }
  async texture(path: string, options?: ITextureOptions): Promise<Texture> {
    const bytes = await this.load(path);
    const texture = new Texture();
    const native = texture as Texture & { handle: { id: number } };
    if (!playerDecodeImage(native.handle.id, bytes)) {
      texture.dispose();
      throw new Error(`TN_NATIVE_IMAGE_DECODE ${path}`);
    }
    if (options !== undefined) {
      texture.colorSpace = options.data === true ? NoColorSpace : SRGBColorSpace;
      if (options.wrap !== undefined) texture.wrapS = texture.wrapT = options.wrap;
      const repeat = options.repeat;
      if (typeof repeat === "number") texture.repeat.set(repeat, repeat);
      else if (repeat !== undefined) texture.repeat.set(repeat[0], repeat[1]);
      if (options.anisotropy !== undefined) texture.anisotropy = options.anisotropy;
    }
    return texture;
  }
  async load(path: string): Promise<Uint8Array> {
    this.requested++;
    const assetPath = path.startsWith("/") ? path.slice(1) : path;
    let asset = playerLoad(encoder.encode(assetPath));
    if (asset === 0n) asset = playerLoad(encoder.encode(`public/${assetPath}`));
    if (asset === 0n) throw new Error(`TN_PLAYER_LOAD ${path}`);
    this.pending.push(path);
    for (;;) {
      const size = playerPoll(asset);
      if (size !== 0) this.pending.splice(this.pending.indexOf(path), 1);
      if (size < 0) throw new Error(`TN_PLAYER_ASSET ${path}`);
      if (size > 0) {
        const out = new Uint8Array(size);
        if (!playerCopy(asset, out)) throw new Error(`TN_PLAYER_COPY ${path}`);
        return out;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  }
}
export interface IAction {
  name: string;
  binding: {
    keys?: string[];
    buttons?: number[];
    mouseButtons?: number[];
    // Headless MouseN replay codes originate only from a mouse, even for non-strict bindings.
    strictMouseButtons?: boolean;
    left?: string[];
    right?: string[];
    up?: string[];
    down?: string[];
    pointerRelative?: boolean;
    captureOnClick?: boolean;
    gamepadAxes?: number[];
    pinch?: boolean;
    scroll?: boolean;
  };
}
export interface IRawInputPointerEdge {
  id: number;
  buttons: number;
  pointerType?: string;
  type: "down" | "up" | "cancel";
  position: Vector2;
}
class Input {
  // The replay stream keeps keyboard, mouse and pad codes distinct.
  readonly raw = {
    keys: new Set<string>(),
    pointer: { captured: false, down: false, buttons: 0, position: new Vector2() },
    pointers: new Map<number, { position: Vector2; pointerType?: string }>(),
    pointerEdges: new Map<number, IRawInputPointerEdge[]>(),
  };
  private actions: IAction[] = [];
  private live = new Uint8Array(8192);
  private frames = inputFrames();
  private frame = 0;
  private codes = new Set<string>();
  private samples = new Map<string, number>();
  private held = new Set<string>();
  private edges = new Set<string>();
  private released = new Set<string>();
  private readonly relative = new Vector2();
  private positioned = false;
  private vectors = new Map<string, Vector2>();
  bind(actions: IAction[]): void {
    this.vectors.clear();
    this.held.clear();
    this.edges.clear();
    this.released.clear();
    this.actions = actions.map(({ name, binding }) => ({
      name,
      binding: {
        ...binding,
        keys: [
          ...(binding.keys ?? []),
          ...(binding.mouseButtons ?? []).map((button) => `Mouse${button}`),
          ...(binding.buttons ?? []).map((button) => `Gamepad${button}`),
        ],
      },
    }));
    for (const { name, binding } of actions) {
      if (binding.pointerRelative || binding.left || binding.right || binding.up || binding.down)
        this.vectors.set(name, new Vector2());
    }
  }
  // A lockstep harness sets the held keys for this tick; unset, the launch's own input applies.
  driverLine: string | undefined = undefined;
  private sample(): void {
    let line: string;
    if (this.driverLine !== undefined) line = this.driverLine;
    else {
      const count = playerLiveKeys(this.raw.pointer.captured, this.live);
      if (count < 0) throw new Error("TN_PLAYER_INPUT");
      line = count
        ? new TextDecoder().decode(this.live.subarray(0, count))
        : (this.frames[this.frame] ?? "");
      if (this.frame + 1 < this.frames.length) this.frame++;
    }
    this.codes.clear();
    this.raw.keys.clear();
    this.samples.clear();
    for (const code of line.split(",")) {
      if (!code) continue;
      this.readCode(code);
    }
    const position = this.raw.pointer.position;
    this.relative.copy(position);
    position.set(
      this.samples.get("MouseX") ?? position.x,
      this.samples.get("MouseY") ?? position.y,
    );
    if (this.samples.has("MouseDX") || this.samples.has("MouseDY"))
      this.relative.set(this.samples.get("MouseDX") ?? 0, this.samples.get("MouseDY") ?? 0);
    else if (this.positioned) this.relative.subVectors(position, this.relative);
    else {
      this.relative.set(0, 0);
      this.positioned = this.samples.has("MouseX") || this.samples.has("MouseY");
    }
  }
  private readCode(code: string): void {
    const at = code.indexOf("=");
    if (at >= 0) {
      const name = code.slice(0, at);
      const value = Number(code.slice(at + 1));
      if (!name || at + 1 === code.length || !Number.isFinite(value))
        throw new Error(`TN_PLAYER_INPUT ${code}`);
      this.samples.set(name, value);
    } else {
      this.codes.add(code);
      if (!code.startsWith("Mouse") && !code.startsWith("Gamepad")) this.raw.keys.add(code);
    }
  }
  private key(key: string): boolean {
    return this.codes.has(key);
  }
  axis(name: string): number {
    for (const action of this.actions) {
      if (name !== action.name) continue;
      const b = action.binding;
      let value = b.scroll ? (this.samples.get("Scroll") ?? 0) : 0;
      if (b.pinch) value += this.samples.get("Pinch") ?? 0;
      if (b.gamepadAxes)
        for (const index of b.gamepadAxes) value += this.samples.get(`GamepadAxis${index}`) ?? 0;
      return Math.max(-1, Math.min(1, value));
    }
    return 0;
  }
  private direction(positive: string[] | undefined, negative: string[] | undefined): number {
    return (this.down(positive) ? 1 : 0) - (this.down(negative) ? 1 : 0);
  }
  private down(keys: string[] | undefined): boolean {
    if (keys) for (const key of keys) if (this.key(key)) return true;
    return false;
  }
  captureMouse(): void {
    this.raw.pointer.captured = true;
  }
  releaseMouse(): void {
    this.raw.pointer.captured = false;
  }
  private tickPointer(): void {
    const pointer = this.raw.pointer;
    pointer.buttons =
      (this.key("Mouse0") ? 1 : 0) |
      (this.key("Mouse2") ? 2 : 0) |
      (this.key("Mouse1") ? 4 : 0) |
      (this.key("Mouse3") ? 8 : 0) |
      (this.key("Mouse4") ? 16 : 0);
    const down = pointer.buttons !== 0;
    this.raw.pointerEdges.clear();
    if (down !== pointer.down) {
      pointer.down = down;
      if (
        down &&
        this.actions.some(
          ({ binding }) => binding.pointerRelative === true && binding.captureOnClick !== false,
        )
      )
        this.captureMouse();
      if (down) this.raw.pointers.set(1, { position: pointer.position, pointerType: "mouse" });
      else this.raw.pointers.delete(1);
      this.raw.pointerEdges.set(1, [
        {
          id: 1,
          buttons: pointer.buttons,
          type: down ? "down" : "up",
          position: pointer.position.clone(),
          pointerType: "mouse",
        },
      ]);
    }
  }
  // A leading resource wait advances the game with neutral input, before the first replay key.
  waitingForState = false;
  tick(): void {
    if (this.waitingForState) return;
    this.sample();
    this.tickPointer();
    this.edges.clear();
    this.released.clear();
    for (const action of this.actions) {
      const b = action.binding;
      const name = action.name;
      if (this.down(b.keys)) {
        if (!this.held.has(name)) this.edges.add(name);
        this.held.add(name);
      } else if (this.held.delete(name)) this.released.add(name);
      const v = this.vectors.get(name);
      if (v) {
        v.set(this.direction(b.right, b.left), this.direction(b.up, b.down));
        if (b.pointerRelative) v.add(this.relative);
        else v.clampLength(0, 1);
      }
    }
  }
  vector(name: string): Vector2 {
    return this.vectors.get(name) ?? new Vector2();
  }
  justReleased(name: string): boolean {
    return this.released.has(name);
  }
  justPressed(name: string): boolean {
    return this.edges.has(name);
  }
  pressed(key: string): boolean {
    return this.actions.length ? this.held.has(key) : this.key(key);
  }
}
export type SceneFrame = (ctx: ICtx, dt: number) => void;
class Startup {
  compileSettled = false;
  readonly warmup?: { status: "complete" | "incomplete" | "unavailable" };
  useDomCover(): boolean {
    return false;
  }
  progress = 0;
  private readonly holds = new Map<string, { seconds: number }>();
  private charged = 0;
  private frameworkDone = false;
  private finishFramework?: () => void;
  private framework = new Promise<void>((resolve) => {
    this.finishFramework = resolve;
  });
  private complete?: () => void;
  private ready = new Promise<void>((resolve) => {
    this.complete = resolve;
  });
  get phase(): string {
    return this.progress === 1 ? "ready" : "loading";
  }
  whenFrameworkReady(): Promise<void> {
    return this.framework;
  }
  hold(label: string, work: Promise<void>, budgetMs = 45_000): void {
    if (!label.trim()) throw new Error("TN_STARTUP_HOLD_LABEL_INVALID");
    if (this.holds.has(label)) throw new Error(`TN_STARTUP_HOLD_DUPLICATE ${label}`);
    if (this.progress === 1) throw new Error(`TN_STARTUP_HOLD_TOO_LATE ${label}`);
    if (!(budgetMs > 0 && Number.isFinite(budgetMs))) throw new Error("TN_STARTUP_HOLD_BUDGET");
    if (this.holds.size === 0) this.charged = playerClock();
    this.holds.set(label, { seconds: budgetMs / 1000 });
    const release = (): void => {
      this.holds.delete(label);
      this.checkReady();
    };
    void work.then(release, release);
  }
  private checkReady(): void {
    if (!this.frameworkDone || this.holds.size || this.progress === 1) return;
    this.progress = 1;
    this.complete?.();
  }
  whenReady(): Promise<void> {
    return this.ready;
  }
  presented(): void {
    this.compileSettled = true;
    if (this.progress === 1) return;
    if (!this.frameworkDone) {
      this.frameworkDone = true;
      this.finishFramework?.();
    }
    // A held task advances one turn per frame. The first world frame can block for a minute on a CPU
    // driver, so a frame charges at most one second: it cannot spend a budget its work never had.
    const now = playerClock();
    const spent = Math.min(now - this.charged, 1);
    this.charged = now;
    for (const [label, budget] of this.holds) {
      budget.seconds -= spent;
      if (budget.seconds > 0) continue;
      console.warn(`TN_STARTUP_HOLD_EXPIRED ${label}`);
      this.holds.delete(label);
    }
    this.checkReady();
  }
}

// Fixed-size surface, using the pixel coordinates of CanvasLayer.
function canvasLayer(size: number) {
  const half = size / 2;
  const top = playerSurfaceHeight() / 2;
  const camera = new OrthographicCamera(-half, half, top, -top, 0, 2);
  camera.position.z = 1;
  return { camera, scene: new World(), opaque: false };
}

export class ICtx {
  readonly sceneLoad = { progress: 0 };
  readonly startup = new Startup();
  readonly canvasLayer = canvasLayer(playerSurfaceSize());
  constructor(readonly afterPhysics: (callback: (dt: number) => void) => () => void) {}
  readonly assets = new Assets();
  readonly input = new Input();
  scene = new World();
  camera: Camera = new PerspectiveCamera(60, 1, 0.1, 100);
  time = 0;
  simulatedTime = 0;
  alpha = 1;
  fps = 0;
  beginDraw(): void {
    const previous = this.time;
    this.time = playerClock();
    if (previous > 0 && this.time > previous)
      this.fps += (1 / (this.time - previous) - this.fps) * 0.1;
  }
  tick(): void {
    this.input.tick();
  }
  next = "";
  goto(name: string): void {
    this.sceneLoad.progress = 0;
    this.next = name;
  }
}
export class Scene {
  frame: SceneFrame | undefined;
  constructor(readonly name: string) {}
  async load(_ctx: ICtx): Promise<void> {}
  // Scriptw 0.5.1 requires overrides to spell the same return type, including undefined.
  enter(_ctx: ICtx): SceneFrame | undefined {
    return undefined;
  }
  exit(_ctx: ICtx): void {}
  update(_ctx: ICtx, _dt: number): void {}
  render(_ctx: ICtx): void {}
}
export function playtest(event: string): void {
  console.log(`event ${event}`);
}
