import { type ICtx, Scene, type SceneFrame, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { createQualitySettings } from "@threenative/core/quality-settings";
import {
  AmbientLight,
  BoxGeometry,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  type PerspectiveCamera,
  PlaneGeometry,
} from "three";
import config from "../threenative.config.js";

/** What one frame report said about its picture. */
interface IPicture {
  [key: string]: boolean | number;
  scale: number;
  samples: number;
  width: number;
  shadow: boolean;
}
interface IQualityState extends Record<string, unknown> {
  level: string;
  high: IPicture | null;
  low: IPicture | null;
  measured: boolean;
}

// The save of the run before must not decide this one.
localStorage.removeItem("quality");
/** Two levels. The engine applies `resolution`, `samples` and `textures`. `shadow` is a row of this game. */
const quality = createQualitySettings({
  levels: {
    high: { resolution: 1, samples: 4, textures: 1, shadow: true },
    low: { resolution: 0.5, samples: 1, textures: 0.25, shadow: false },
  },
});

let report: ((picture: IPicture) => void) | undefined;

/** PRD-048 of Omaha Beach: a box with a shadow changes its picture while it runs, and the frame reports say so. */
class Quality extends Scene<IQualityState> {
  static override readonly initialState: IQualityState = {
    level: "high",
    high: null,
    low: null,
    measured: false,
  };

  override enter(ctx: ICtx<IQualityState>): SceneFrame<IQualityState> {
    const camera = ctx.camera as PerspectiveCamera;
    camera.position.set(0, 3, 6);
    camera.lookAt(0, 0, 0);
    const box = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardMaterial({ color: 0xff8030 }));
    const ground = new Mesh(
      new PlaneGeometry(12, 12),
      new MeshStandardMaterial({ color: 0xc0c0c0 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    const sun = new DirectionalLight(0xffffff, 3);
    sun.position.set(4, 6, 3);
    sun.castShadow = quality.settings.shadow;
    box.castShadow = true;
    ground.receiveShadow = true;
    ctx.scene.add(box, ground, sun, new AmbientLight(0xffffff, 0.4));

    const raw = ctx.renderer.raw as {
      info: { engine: { frameSplit: { shadowDraws: number } } };
      shadowMap: { enabled: boolean };
    };
    raw.shadowMap.enabled = true;
    quality.attach(ctx.renderer);
    quality.onChange((part) => {
      if (part.shadow !== undefined) sun.castShadow = part.shadow;
    });
    let shadows = 0;
    let windows = 0;
    report = (picture) => {
      const drawn = { ...picture, shadow: shadows > 0 };
      shadows = 0;
      windows += 1;
      // The first window has the start in it, and the third one has the change.
      if (windows === 2) {
        ctx.state.set({ high: drawn });
        quality.change({ quality: "low" });
        ctx.state.set({ level: quality.settings.level });
      } else if (windows === 4) ctx.state.set({ low: drawn, measured: true });
    };
    return (_frame, dt) => {
      box.rotation.y += dt;
      shadows += raw.info.engine.frameSplit.shadowDraws;
    };
  }
}

const game = defineGame<IQualityState>({
  plugins: [playtest()],
  display: config.display,
  renderer: config.renderer,
  frameBudget: {
    reportEvery: 120,
    onWindow: ({ surface }) => {
      if (surface !== undefined)
        report?.({
          scale: surface.resolutionScale,
          samples: surface.sampleCount,
          width: surface.drawingBufferWidth,
          shadow: false,
        });
    },
  },
  scenes: { quality: Quality },
  start: "quality",
});

const app = document.querySelector<HTMLElement>("#app");
if (app === null) throw new Error("Missing #app element.");
void game.start().then(() => {
  const canvas = game.ctx?.renderer.domElement;
  if (canvas !== undefined) app.prepend(canvas);
});
