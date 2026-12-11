// Static entry for the opt-in scriptw host. Browser boot, DOM and UI stay in main.ts.
import { PerspectiveCamera, Vector2, Scene as World } from "three";

declare function playerClock(): number;
declare function playerInput(key: Uint8Array): boolean;
declare function playerLoad(path: Uint8Array): bigint;
declare function playerPoll(asset: bigint): number;
declare function playerCopy(asset: bigint, out: Uint8Array): boolean;

const encoder = new TextEncoder();
class Assets {
  async load(path: string): Promise<Uint8Array> {
    const asset = playerLoad(encoder.encode(path));
    if (asset === 0n) throw new Error(`TN_PLAYER_LOAD ${path}`);
    for (;;) {
      const size = playerPoll(asset);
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
    left?: string[];
    right?: string[];
    up?: string[];
    down?: string[];
    pointerRelative?: boolean;
  };
}
class Input {
  // This headless player accepts keys only.
  readonly raw = { pointers: new Map<number, { position: Vector2 }>() };
  private actions: IAction[] = [];
  private encoded = new Map<string, Uint8Array>();
  private held = new Set<string>();
  private edges = new Set<string>();
  private vectors = new Map<string, Vector2>();
  bind(actions: IAction[]): void {
    this.vectors.clear();
    this.held.clear();
    this.edges.clear();
    this.actions = actions;
    for (const { name, binding } of actions) {
      if (binding.left || binding.right || binding.up || binding.down)
        this.vectors.set(name, new Vector2());
    }
  }
  private key(key: string): boolean {
    let bytes = this.encoded.get(key);
    if (!bytes) {
      bytes = encoder.encode(key);
      this.encoded.set(key, bytes);
    }
    return playerInput(bytes);
  }
  private axis(positive: string[] | undefined, negative: string[] | undefined): number {
    return (this.down(positive) ? 1 : 0) - (this.down(negative) ? 1 : 0);
  }
  private down(keys: string[] | undefined): boolean {
    if (keys) for (const key of keys) if (this.key(key)) return true;
    return false;
  }
  tick(): void {
    this.edges.clear();
    for (const action of this.actions) {
      const b = action.binding;
      const name = action.name;
      if (this.down(b.keys)) {
        if (!this.held.has(name)) this.edges.add(name);
        this.held.add(name);
      } else this.held.delete(name);
      const v = this.vectors.get(name);
      if (v) v.set(this.axis(b.right, b.left), this.axis(b.up, b.down)).clampLength(0, 1);
    }
  }
  vector(name: string): Vector2 {
    return this.vectors.get(name) ?? new Vector2();
  }
  justPressed(name: string): boolean {
    return this.edges.has(name);
  }
  pressed(key: string): boolean {
    return this.actions.length ? this.held.has(key) : this.key(key);
  }
}
export type SceneFrame = (ctx: ICtx, dt: number) => void;
export class ICtx {
  constructor(readonly afterPhysics: (callback: (dt: number) => void) => () => void) {}
  readonly assets = new Assets();
  readonly input = new Input();
  scene = new World();
  camera = new PerspectiveCamera(60, 1, 0.1, 100);
  time = 0;
  tick(): void {
    this.time = playerClock();
    this.input.tick();
  }
  next = "";
  goto(name: string): void {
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
}
export function playtest(event: string): void {
  console.log(`event ${event}`);
}
