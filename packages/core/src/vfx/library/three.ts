/** The part of three that the vendored modules use. They take it as an argument, so none of them imports three. */
import {
  AddEquation,
  AdditiveBlending,
  BackSide,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  ClampToEdgeWrapping,
  Color,
  ColorManagement,
  ConeGeometry,
  CubicBezierCurve3,
  CustomBlending,
  CylinderGeometry,
  DataTexture,
  DodecahedronGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  ExtrudeGeometry,
  Float32BufferAttribute,
  FloatType,
  FrontSide,
  Frustum,
  Group,
  HalfFloatType,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  LatheGeometry,
  LinearFilter,
  LinearMipMapLinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Material,
  MathUtils,
  Matrix3,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  NoColorSpace,
  NoToneMapping,
  NormalBlending,
  Object3D,
  OctahedronGeometry,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  RGBAFormat,
  RGBFormat,
  RGFormat,
  Ray,
  RepeatWrapping,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  Shape,
  Sphere,
  SphereGeometry,
  Sprite,
  SrcAlphaFactor,
  StaticDrawUsage,
  TetrahedronGeometry,
  Texture,
  TorusGeometry,
  Triangle,
  TubeGeometry,
  Uint16BufferAttribute,
  UniformsUtils,
  UnsignedByteType,
  UnsignedInt101111Type,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  ZeroFactor,
} from "three";
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, SpriteNodeMaterial } from "three/webgpu";
import { PointQuads, ShaderMaterial, random } from "../glsl/material.js";

/** `Curve` by arc length: one effect gives `getPoint` and asks for even steps. */
class Curve {
  arcLengthDivisions = 200;
  #lengths: number[] = [];

  getPoint(_t: number, out = new Vector3()): Vector3 {
    return out;
  }
  updateArcLengths(): void {
    const n = this.arcLengthDivisions;
    const last = this.getPoint(0, new Vector3()).clone();
    const point = new Vector3();
    let sum = 0;
    this.#lengths = Array.from({ length: n + 1 }, (_, i) => {
      this.getPoint(i / n, point);
      sum += point.distanceTo(last);
      last.copy(point);
      return sum;
    });
  }
  getLength(): number {
    return this.#lengths[this.#lengths.length - 1] ?? 0;
  }
  getPointAt(u: number, out = new Vector3()): Vector3 {
    const lengths = this.#lengths;
    const target = u * this.getLength();
    let low = 0;
    let high = lengths.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if ((lengths[middle] as number) <= target) low = middle;
      else high = middle;
    }
    const from = lengths[low] as number;
    const span = (lengths[high] as number) - from;
    const part = span > 0 ? (target - from) / span : 0;
    return this.getPoint((low + part) / (lengths.length - 1), out);
  }
}

export const DONOR_THREE = {
  AddEquation,
  AdditiveBlending,
  BackSide,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  ClampToEdgeWrapping,
  Color,
  ColorManagement,
  ConeGeometry,
  CubicBezierCurve3,
  CustomBlending,
  CylinderGeometry,
  DataTexture,
  DodecahedronGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Float32BufferAttribute,
  FloatType,
  FrontSide,
  Frustum,
  Group,
  HalfFloatType,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  LatheGeometry,
  LinearFilter,
  LinearMipMapLinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  MathUtils,
  Matrix3,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  NoColorSpace,
  NoToneMapping,
  NormalBlending,
  Object3D,
  OctahedronGeometry,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  RGBAFormat,
  RGFormat,
  Ray,
  RepeatWrapping,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  Sphere,
  SphereGeometry,
  Sprite,
  SrcAlphaFactor,
  StaticDrawUsage,
  TetrahedronGeometry,
  Texture,
  TorusGeometry,
  Triangle,
  TubeGeometry,
  Uint16BufferAttribute,
  UniformsUtils,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  ZeroFactor,
  ExtrudeGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Material,
  RGBFormat,
  Shape,
  UnsignedInt101111Type,
  Curve,
  MeshBasicMaterial: MeshBasicNodeMaterial,
  MeshStandardMaterial: MeshStandardNodeMaterial,
  SpriteMaterial: SpriteNodeMaterial,
  ShaderMaterial,
  // Each of these replaces the whole program and reads only the transmission texture from it.
  MeshPhysicalMaterial: ShaderMaterial,
  Points: PointQuads,
  random,
} as const;
