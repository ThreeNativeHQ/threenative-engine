import type { BufferGeometry } from "./bindings.js";

// Resolve each read through getAttribute so replacing an attribute also updates held maps.
export class GeometryAttributes {
  constructor(private readonly geometry: BufferGeometry) {}
  get position() {
    return this.geometry.getAttribute("position") ?? undefined;
  }
  get normal() {
    return this.geometry.getAttribute("normal") ?? undefined;
  }
  get uv() {
    return this.geometry.getAttribute("uv") ?? undefined;
  }
  get color() {
    return this.geometry.getAttribute("color") ?? undefined;
  }
}
