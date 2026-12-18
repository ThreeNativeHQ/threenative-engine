import { normals } from "../dna/mesh.js";
import { bodyNativeView, nativeBodyHost } from "../native/body.js";
import type { IBodyTopology } from "./archive.js";
import { applyBodyRelief } from "./definition.js";
import { armSections } from "./refine.js";
import { type IBodySculptControls, sculptBodyBind } from "./sculpt.js";
import { shinGain } from "./shin.js";
import { type IBodyStance, type IBodyStanceOptions, fitBodyStance } from "./stance.js";
import {
  type IBodyNeckFit,
  type IBodySurveyCorrections,
  applySurveyCorrection,
} from "./survey/correct.js";
import { type IBodySectionShape, applyBodySections } from "./survey/sections.js";
import { type BodySurfaceControls, refineSurface } from "./survey/surface.js";
import type { BodyTape } from "./tables.js";
import { createBodyMeasurements } from "./tapes.js";

export interface IBodyBindFrame {
  readonly positions: Float32Array;
  readonly joints: Float32Array;
  readonly jointNames?: readonly string[];
  readonly channels?: ArrayLike<number>;
}

export interface IBodyShape extends IBodyBindFrame {
  readonly restPositions: Float32Array;
  readonly restJoints: Float32Array;
  readonly normals: Float32Array;
  readonly measurements: Float64Array;
  readonly shinDefinition: number;
  readonly stance?: IBodyStance<IBodyBindFrame>;
}

export interface IBodyShapeOptions {
  readonly sculpt?: IBodySculptControls;
  readonly relief?: Float32Array;
  readonly muscleDefinition?: number;
  readonly survey?: IBodySurveyCorrections;
  readonly neckFit?: IBodyNeckFit;
  readonly sections?: IBodySectionShape;
  readonly surface?: BodySurfaceControls;
  readonly tapes?: readonly BodyTape[];
  readonly blend?: (frame: IBodyBindFrame) => IBodyBindFrame;
  readonly cleanBind?: (frame: IBodyBindFrame) => void;
  readonly updateBind?: (frame: IBodyBindFrame) => void;
  readonly pose?: (rest: IBodyBindFrame, legAngle: number, armAngle: number) => IBodyBindFrame;
  readonly stance?: IBodyStanceOptions & {
    readonly thighClearance: (frame: IBodyBindFrame) => number;
    readonly armClearance: (frame: IBodyBindFrame) => number;
  };
  readonly ground?: boolean;
  readonly onStage?: (stage: BodyEvaluationStage) => void;
}

/**
 * Deterministic order for the thirteen bind, pose and measurement stages.
 * @situation Inspect the fixed bind and pose evaluation order used for body measurement and sculpting.
 * @requires npm i @threenative/metahuman
 * @example const stageCount = BODY_EVALUATION_STAGES.length;
 */
export const BODY_EVALUATION_STAGES = [
  "blend",
  "localSculpt",
  "armSections",
  "athleticRelief",
  "survey",
  "crossSections",
  "surface",
  "cleanBind",
  "updateBind",
  "poseAndStance",
  "ground",
  "normals",
  "measure",
] as const;
export type BodyEvaluationStage = (typeof BODY_EVALUATION_STAGES)[number];

function validate(topology: IBodyTopology, frame: IBodyBindFrame) {
  if (
    frame.positions.length !== topology.vertexCount * 3 ||
    frame.joints.length % 3 ||
    (frame.jointNames && frame.jointNames.length * 3 !== frame.joints.length) ||
    !frame.positions.every(Number.isFinite) ||
    !frame.joints.every(Number.isFinite)
  )
    throw new RangeError("Invalid welded body bind frame");
}

/**
 * Evaluate bind-space body shape, pose and tape measurements in a fixed 13-stage order.
 * @situation Apply survey offsets and sculpt details to an MHR or BYO body before posing it.
 * @requires npm i @threenative/metahuman
 * @override options.pose: run the caller's rig after bind-space corrections. options.tapes: override authored measurements.
 * @example const shape = evaluateBodyShape(topology, bindFrame, { sculpt: { shinDefinition: 55 } });
 */
export function evaluateBodyShape(
  topology: IBodyTopology,
  input: IBodyBindFrame,
  options: IBodyShapeOptions = {},
): IBodyShape {
  const stage = options.onStage;
  const host = nativeBodyHost();
  validate(topology, input);
  stage?.("blend");
  const mixed =
    options.blend?.({
      ...input,
      positions: input.positions.slice(),
      joints: input.joints.slice(),
    }) ?? input;
  validate(topology, mixed);
  const rest = { ...mixed, positions: mixed.positions.slice(), joints: mixed.joints.slice() };
  stage?.("localSculpt");
  if (options.sculpt) sculptBodyBind(topology, rest, options.sculpt);
  stage?.("armSections");
  if (options.sculpt)
    armSections(
      topology,
      { ...rest, joints: rest.joints.slice() },
      options.sculpt,
      rest.positions,
      rest.joints,
    );
  stage?.("athleticRelief");
  if (options.muscleDefinition && !options.relief)
    throw new RangeError("Athletic relief requires a body donor field");
  if (options.relief)
    applyBodyRelief(topology, rest.positions, options.relief, options.muscleDefinition ?? 0);
  stage?.("survey");
  if (options.survey || options.neckFit)
    applySurveyCorrection(topology, rest, options.survey ?? {}, options.neckFit);
  stage?.("crossSections");
  if (options.sections)
    applyBodySections(
      topology.neutral,
      rest.positions,
      rest.joints,
      options.sections,
      rest.jointNames ?? [],
    );
  stage?.("surface");
  if (options.surface) refineSurface(topology, rest.positions, options.surface);
  stage?.("cleanBind");
  options.cleanBind?.(rest);
  stage?.("updateBind");
  options.updateBind?.(rest);
  validate(topology, rest);
  stage?.("poseAndStance");
  const pose = (legs: number, arms: number) => {
    const source = { ...rest, positions: rest.positions.slice(), joints: rest.joints.slice() };
    const frame = options.pose?.(source, legs, arms) ?? source;
    validate(topology, frame);
    return frame;
  };
  const { stance } = options;
  if (stance && !options.pose) throw new RangeError("Body stance requires a pose evaluator");
  const clearance = stance
    ? fitBodyStance(pose, stance.thighClearance, stance.armClearance, stance)
    : undefined;
  const posed = clearance?.frame ?? pose(0, 0);
  let positions: Float32Array;
  let joints: Float32Array;
  let normal: Float32Array;
  stage?.("ground");
  if (host) {
    stage?.("normals");
    const result = host.evaluate(
      bodyNativeView(host, posed.positions),
      bodyNativeView(host, posed.joints),
      bodyNativeView(host, topology.triangles),
      options.ground === true,
    );
    positions = result.positions;
    joints = result.joints;
    normal = result.normals;
  } else {
    positions = posed.positions.slice();
    joints = posed.joints.slice();
    if (options.ground) {
      let floor = Number.POSITIVE_INFINITY;
      for (let i = 1; i < positions.length; i += 3) floor = Math.min(floor, positions[i] as number);
      for (const array of [positions, joints])
        for (let i = 1; i < array.length; i += 3) array[i] = (array[i] as number) - floor;
    }
    stage?.("normals");
    normal = normals(positions, topology.triangles);
  }
  stage?.("measure");
  const tapes = createBodyMeasurements(topology, options.tapes);
  const samples = tapes.sample(positions, normal);
  return {
    ...posed,
    positions,
    joints,
    restPositions: rest.positions,
    restJoints: rest.joints,
    normals: normal,
    measurements: tapes.read(positions, posed.channels, samples),
    shinDefinition: shinGain(options.sculpt ?? {}),
    stance: clearance,
  };
}
