/**
 * Runs the studio export suite on the sitter and reads each file back, so a playtest proves the
 * bundles on the runtime that draws the scene: posed GLB (parsed back by three's GLTFLoader;
 * `studio-exports.spec.ts` covers the `ctx.assets.model` reload),
 * OBJ, Alembic, measurements CSV, UDIM PNG ZIP, voice ZIP (animated GLB + WAV) and a Humanoit v3
 * project ZIP. Everything is generated here; no file is fetched.
 */
import {
  readHumanoitProject,
  studioAlembic,
  studioGlb,
  studioMeasurements,
  studioObj,
  studioUdimZip,
  studioVoiceZip,
  writeHumanoitProject,
} from "@threenative/metahuman/studio";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { AnimationClip, Box3, Quaternion, QuaternionKeyframeTrack, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { IFigure } from "./figure.js";

export interface IStudioExports {
  done: boolean;
  error: string;
  posedGlbBytes: number;
  posedReloadVertices: number;
  objVertices: number;
  alembicOgawa: boolean;
  csvRows: number;
  udimTiles: number[];
  voiceEntries: string[];
  projectRoundTrip: boolean;
}

export const NO_EXPORTS: IStudioExports = {
  done: false,
  error: "",
  posedGlbBytes: 0,
  posedReloadVertices: 0,
  objVertices: 0,
  alembicOgawa: false,
  csvRows: 0,
  udimTiles: [],
  voiceEntries: [],
  projectRoundTrip: false,
};

/** A 0.1 s 220 Hz mono 16-bit WAV. */
function tone(): Uint8Array {
  const samples = 800;
  const wave = new Uint8Array(44 + samples * 2);
  const view = new DataView(wave.buffer);
  wave.set(strToU8("RIFF"), 0);
  view.setUint32(4, 36 + samples * 2, true);
  wave.set(strToU8("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  wave.set(strToU8("data"), 36);
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++)
    view.setInt16(44 + i * 2, Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 8000)), true);
  return wave;
}

/** A small nod on the head bone, the motion the voice ZIP carries. */
function nod(): AnimationClip {
  const down = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.12).toArray();
  return new AnimationClip("speak", 0.5, [
    new QuaternionKeyframeTrack(
      "head.quaternion",
      [0, 0.25, 0.5],
      [0, 0, 0, 1, ...down, 0, 0, 0, 1],
    ),
  ]);
}

function flatAtlas(rgb: readonly [number, number, number]) {
  const pixels = (r: number, g: number, b: number) =>
    Uint8Array.from({ length: 64 }, (_, i) => [r, g, b, 255][i % 4] as number);
  return {
    width: 4,
    height: 4,
    baseColor: pixels(...rgb),
    normal: pixels(128, 128, 255),
    roughnessMetalness: pixels(255, 158, 0),
  };
}

export async function runStudioExports(figure: IFigure): Promise<IStudioExports> {
  const result = { ...NO_EXPORTS };
  const posed = await studioGlb({ mode: "posed", root: figure.root });
  result.posedGlbBytes = posed.length;
  const model = await new GLTFLoader().parseAsync(posed.slice().buffer, "");
  model.scene.traverse((node) => {
    const geometry = (node as { geometry?: { getAttribute(name: string): { count: number } } })
      .geometry;
    if (geometry) result.posedReloadVertices += geometry.getAttribute("position").count;
  });

  const obj = studioObj(figure.root);
  result.objVertices = obj.split("\n").filter((line) => line.startsWith("v ")).length;
  result.alembicOgawa = strFromU8(studioAlembic(figure.root).subarray(0, 5)) === "Ogawa";

  const bounds = new Box3();
  for (const mesh of figure.meshes) bounds.expandByObject(mesh);
  const size = bounds.getSize(new Vector3());
  const csv = studioMeasurements([
    { group: "Body", label: "Stature", unit: "cm", value: Math.round(size.y * 1000) / 10 },
    { group: "Body", label: "Shoulder span", unit: "cm", value: Math.round(size.x * 1000) / 10 },
    { group: "Body", label: "Depth", unit: "cm", value: Math.round(size.z * 1000) / 10 },
  ]);
  result.csvRows = csv.split("\r\n").filter(Boolean).length;

  const tiles = unzipSync(
    studioUdimZip({ face: flatAtlas([201, 163, 140]), body: flatAtlas([201, 163, 140]) }),
  );
  const descriptor = JSON.parse(strFromU8(tiles["materials.json"] as Uint8Array)) as {
    tiles: { id: number }[];
  };
  result.udimTiles = descriptor.tiles.map((tile) => tile.id);

  const voice = await studioVoiceZip(
    "studio",
    { root: figure.root, animations: [nod()] },
    { extension: "wav", bytes: tone() },
  );
  result.voiceEntries = Object.keys(unzipSync(voice.bytes)).sort();

  const project = {
    project: { version: 3 as const, preset: "custom", studio: { mood: "nocturne", crop: "head" } },
    assets: new Map<string, Uint8Array>(),
  };
  const read = await readHumanoitProject(await writeHumanoitProject(project));
  result.projectRoundTrip = JSON.stringify(read.project) === JSON.stringify(project.project);
  result.done = true;
  return result;
}
