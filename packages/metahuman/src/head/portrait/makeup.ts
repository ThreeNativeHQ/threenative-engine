import { eyeMask } from "./paint-eyes.js";
import { lipMask } from "./paint-lips.js";
import { skinMask } from "./paint-skin.js";

export type PortraitMakeup =
  | "Foundation"
  | "Angled"
  | "Apple"
  | "LowSweep"
  | "HighCurve"
  | "ThinLiner"
  | "FullThinLiner"
  | "SoftSmokey"
  | "PandaSmudge"
  | "CatEye"
  | "ClassicBar"
  | "DoubleMod"
  | "DramaticSmudge"
  | "Natural"
  | "Cupid"
  | "Hollywood";

/**
 * Paint a foundation/concealer, blush, eye makeup or lipstick mask in the face UV chart.
 * @requires npm i @threenative/metahuman
 * @situation bake editable makeup layers without external artwork
 * @example const lipstick = await paintMakeup("Cupid");
 */
export function paintMakeup(
  id: PortraitMakeup,
): Promise<{ size: number; channels: number; data: Uint8Array }> {
  switch (id) {
    case "Foundation":
    case "Angled":
    case "Apple":
    case "LowSweep":
    case "HighCurve":
      return skinMask(id);
    case "Natural":
    case "Cupid":
    case "Hollywood":
      return lipMask(id);
    default:
      return eyeMask(id);
  }
}
