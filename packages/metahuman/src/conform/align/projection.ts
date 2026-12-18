export interface IPhotoCamera {
  /** Angles in radians and distance in metres from the pivot. */
  readonly pitch: number;
  readonly yaw: number;
  readonly distance: number;
  readonly focalMm: number;
  readonly pivot?: readonly [number, number, number];
  readonly offset?: readonly [number, number];
  readonly locked?: boolean;
}

export function checkCamera(camera: IPhotoCamera, aspect: number) {
  if (
    !(aspect > 0 && aspect <= 5) ||
    !Number.isFinite(camera.pitch) ||
    !Number.isFinite(camera.yaw) ||
    !(camera.distance >= 0.05 && camera.distance <= 1000) ||
    !(camera.focalMm >= 12 && camera.focalMm <= 250) ||
    (camera.pivot && !camera.pivot.every(Number.isFinite)) ||
    (camera.offset && !camera.offset.every(Number.isFinite))
  ) {
    throw new Error("Invalid photo lens, framing or aspect ratio");
  }
}

export function project(positions: Float32Array, camera: IPhotoCamera, aspect: number) {
  const { pitch, yaw, distance, focalMm, offset = [0, 0], pivot = [0, 0, 0] } = camera;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const focal = (focalMm * aspect) / 24.89;
  const xy = new Float64Array((positions.length / 3) * 2);
  for (let i = 0; i < positions.length; i += 3) {
    const x = (positions[i] as number) - pivot[0];
    const y = (positions[i + 1] as number) - pivot[1];
    const z = (positions[i + 2] as number) - pivot[2];
    const rotatedZ = sy * x + cy * z;
    const depth = distance - (sp * y + cp * rotatedZ);
    const scale = depth > 0.001 ? focal / depth : Number.NaN;
    xy[(2 * i) / 3] = offset[0] + (cy * x - sy * z) * scale;
    xy[(2 * i) / 3 + 1] = offset[1] + (cp * y - sp * rotatedZ) * scale;
  }
  return xy;
}

/**
 * Project metre-space points through a Super-35 lens into centered, Y-up image-height coordinates.
 * @requires npm i @threenative/metahuman
 * @situation generate photo landmarks for a model or silhouette fixture
 * @example const xy = projectPhoto(positions, { distance: 5, pitch: 0, yaw: 0, focalMm: 85 }, 1);
 */
export function projectPhoto(positions: Float32Array, camera: IPhotoCamera, aspect: number) {
  checkCamera(camera, aspect);
  if (positions.length % 3) throw new Error("Photo points must be packed XYZ triples");
  const xy = project(positions, camera, aspect);
  if (!xy.every(Number.isFinite)) throw new Error("Invalid point or point behind the photo camera");
  return xy;
}
