import type {
  NumberKeyframeTrack as ScriptwNumberTrack,
  QuaternionKeyframeTrack as ScriptwQuaternionTrack,
  VectorKeyframeTrack as ScriptwVectorTrack,
} from "./bindings.js";
import type { Material as ScriptwMaterial } from "./bindings.js";
import { Lent, pushAllLent } from "./runtime.js";

export function pushMaterials(materials: ScriptwMaterial[]): void {
  pushAllLent(materials.map((material) => new Lent(material.handle.id, 0, null)));
}

export function pushTracks(
  tracks: (ScriptwNumberTrack | ScriptwQuaternionTrack | ScriptwVectorTrack)[],
): void {
  pushAllLent(tracks.map((track) => new Lent(track.handle.id, 0, null)));
}
