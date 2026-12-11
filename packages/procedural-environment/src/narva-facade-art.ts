import { PlaneGeometry } from "three";
import type { NarvaMesh } from "./narva-kit.js";

/** Flush artwork is independently replaceable through the civic-mural material slot. */
export function civicMural(kit: NarvaMesh, width: number, height: number, x: number, z: number) {
  const bottom = 0.42;
  const top = height - 0.42;
  const panel = new PlaneGeometry(width - 0.3, top - bottom).translate(x, (bottom + top) / 2, z);
  kit.add("civic-mural", panel, 1, 1, true);
}
