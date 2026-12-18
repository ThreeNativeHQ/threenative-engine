// Shared geometry for entity sync (PRD-081): the SDK works in metres and
// radians (three.js conventions); the wire uses centimetres and a 1-byte yaw.

/** A position or direction in metres. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** A rendered transform: metres and radians around +y. */
export interface Transform {
  pos: Vec3;
  yaw: number;
}

/** Wire position unit (PRD-032) to metres. */
export function metres(centimetres: number): number {
  return centimetres / 100;
}

/** Wire 1-byte yaw (PRD-032) to radians. */
export function yawRadians(byte: number): number {
  return ((byte & 0xff) * Math.PI * 2) / 256;
}
