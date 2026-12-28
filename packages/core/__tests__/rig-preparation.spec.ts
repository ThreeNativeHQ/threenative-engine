import { AnimationClip, Bone, Matrix4, Object3D, QuaternionKeyframeTrack } from "three";
import { describe, expect, it } from "vitest";
import { RigPreparation, uniformYawScale } from "../src/rig-preparation.js";

describe("uniformYawScale", () => {
  it("returns the scale for a uniform, yaw-only, untilted matrix", () => {
    const yaw = new Matrix4().makeRotationY(Math.PI / 6);
    const matrix = new Matrix4().makeScale(2, 2, 2).multiply(yaw);
    expect(uniformYawScale(matrix)).toBeCloseTo(2, 6);
  });

  it("gives undefined for a non-uniform or pitched matrix", () => {
    const nonUniform = new Matrix4().makeScale(1, 1.2, 1);
    expect(uniformYawScale(nonUniform)).toBeUndefined();

    const pitched = new Matrix4().makeRotationX(Math.PI / 5);
    expect(uniformYawScale(pitched)).toBeUndefined();

    const rolled = new Matrix4().makeRotationZ(Math.PI / 5);
    expect(uniformYawScale(rolled)).toBeUndefined();

    const mirrored = new Matrix4().makeScale(-1, 1, 1);
    expect(uniformYawScale(mirrored)).toBeUndefined();
  });
});

describe("RigPreparation with a compressed clip", () => {
  it("names the clip by its packed key, reads no values, and drops the stride when the key goes", () => {
    const source = new Object3D();
    const bone = new Bone();
    bone.name = "hip";
    source.add(bone);
    const track = new QuaternionKeyframeTrack("hip.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);
    const values = track.values;
    let reads = 0;
    let packedKey: string | undefined = "acl:1:0";
    Object.defineProperties(track, {
      __packedKey: { get: () => packedKey },
      values: {
        get: () => {
          reads += 1;
          return values;
        },
      },
    });
    const clip = new AnimationClip("walk", 1, [track]);
    const preparation = new RigPreparation();
    const stride = { groundSpeed: 1.5, inPlace: true };
    reads = 0; // the clip's constructor may read
    preparation.rememberStride(source, clip, stride);
    expect(preparation.stride(source, clip)).toEqual(stride);
    expect(reads).toBe(0);

    packedKey = "acl:2:0";
    expect(preparation.stride(source, clip)).toBeUndefined();
    packedKey = undefined; // an edit unpacks the track
    expect(preparation.stride(source, clip)).toBeUndefined();
    expect(reads).toBeGreaterThan(0);
  });
});
