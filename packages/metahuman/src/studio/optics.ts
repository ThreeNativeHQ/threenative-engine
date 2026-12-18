/**
 * Derives vertical FOV and focal length from a Super-35 horizontal gate of 24.89 mm.
 * @situation match a portrait camera to a fixed horizontal filmback at any aspect ratio
 * @requires npm i @threenative/metahuman
 * @example const lens = studioLens(16 / 9, 18.001738);
 */
export function studioLens(aspect: number, horizontalFov = 18.001738) {
  if (!Number.isFinite(aspect) || aspect <= 0 || !(horizontalFov > 0 && horizontalFov < 180)) {
    throw new Error("Invalid studio camera field of view or aspect ratio");
  }
  const horizontalTangent = Math.tan((horizontalFov * Math.PI) / 360);
  return {
    focalMm: 24.89 / (2 * horizontalTangent),
    verticalFov: (360 / Math.PI) * Math.atan(horizontalTangent / aspect),
  };
}
