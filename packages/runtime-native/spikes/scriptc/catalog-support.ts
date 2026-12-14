import type {
  Bone as ScriptwBone,
  NumberKeyframeTrack as ScriptwNumberTrack,
  Object3D as ScriptwObject,
  QuaternionKeyframeTrack as ScriptwQuaternionTrack,
  VectorKeyframeTrack as ScriptwVectorTrack,
} from "./bindings.js";
import type { Material as ScriptwMaterial } from "./bindings.js";
import { Lent, pushAllLent } from "./runtime.js";

export function pushBones(bones: ScriptwBone[]): void {
  pushAllLent(bones.map((bone) => new Lent(bone.handle.id, 0, null)));
}

export function pushObjects(objects: readonly ScriptwObject[]): void {
  pushAllLent(objects.map((object) => new Lent(object.handle.id, 0, null)));
}

export function pushMaterials(materials: ScriptwMaterial[]): void {
  pushAllLent(materials.map((material) => new Lent(material.handle.id, 0, null)));
}

export function pushTracks(
  tracks: (ScriptwNumberTrack | ScriptwQuaternionTrack | ScriptwVectorTrack)[],
): void {
  pushAllLent(tracks.map((track) => new Lent(track.handle.id, 0, null)));
}

export class ScriptGradient {
  constructor(
    readonly owner: number,
    readonly index: number,
    private readonly stop: (offset: number, color: string) => void,
  ) {}
  addColorStop(offset: number, color: string): void {
    if (!(offset >= 0 && offset <= 1)) throw new RangeError("TN_CANVAS_GRADIENT_OFFSET");
    this.stop(offset, color);
  }
}
export class ScriptImageData {
  readonly data: Uint8ClampedArray;
  constructor(
    readonly width: number,
    readonly height: number,
    pixels?: number[],
  ) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 8192 ||
      height > 8192
    )
      throw new RangeError("TN_CANVAS_IMAGE_SIZE");
    this.data =
      pixels === undefined
        ? new Uint8ClampedArray(width * height * 4)
        : new Uint8ClampedArray(pixels);
    if (this.data.length !== width * height * 4) throw new Error("TN_CANVAS_IMAGE_LENGTH");
  }
}
