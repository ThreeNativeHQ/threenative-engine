// Static entry for the opt-in scriptw host. Browser boot, DOM and UI stay in main.ts.
import { PerspectiveCamera, Scene as World } from "three";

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
class Input {
  pressed(key: string): boolean {
    return playerInput(encoder.encode(key));
  }
}
export class ICtx {
  readonly assets = new Assets();
  readonly input = new Input();
  scene = new World();
  camera = new PerspectiveCamera(60, 1, 0.1, 100);
  time = 0;
  tick(): void {
    this.time = playerClock();
  }
  next = "";
  goto(name: string): void {
    this.next = name;
  }
}
export class Scene {
  constructor(readonly name: string) {}
  async load(_ctx: ICtx): Promise<void> {}
  enter(_ctx: ICtx): void {}
  exit(_ctx: ICtx): void {}
  update(_ctx: ICtx, _dt: number): void {}
}
export function playtest(event: string): void {
  console.log(`event ${event}`);
}
