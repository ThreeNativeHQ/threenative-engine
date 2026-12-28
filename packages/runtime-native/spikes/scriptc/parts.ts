// Members by hand, copied from the scriptw fork (tests/link-engine/parts.ts, Apache-2.0): the hierarchy, whose edges the wrappers hold.
// (Only the classes' members are read. This file is never compiled.)

class Camera {
  // Vector3.project and unproject use these live matrix views on EngineObject.
  override viewMatrix(which: number): Matrix4["numbers"] {
    if (which === 0) return this.matrixWorldInverse.numbers;
    if (which === 1) return this.projectionMatrix.numbers;
    if (which === 2) return this.projectionMatrixInverse.numbers;
    if (which === 3) return this.matrixWorld.numbers;
    throw new Error(`TN_PLAYER_CAMERA_MATRIX ${which}`);
  }
}

class Object3D {
  __autoBatchMerged = false;
  __trackAnimationRate(id: number): void {
    pushNumber(id);
    invoke(this.handle, "__trackAnimationRate", 1);
  }
  // core MatrixWorldPass.apply: the whole walk in one call; `prune` skips hidden subtrees.
  __tnUpdateMatrixWorld(force: boolean, prune: boolean): number {
    pushBool(force);
    pushBool(prune);
    invoke(this.handle, "__tnUpdateMatrixWorld", 2);
    return resultNumber();
  }
  __bandAnimation(camera: Camera, scale: number, frame: number): number[] {
    pushObject(camera);
    pushBool(scale > 0);
    pushNumber(scale);
    pushNumber(frame);
    invoke(this.handle, "__bandAnimation", 4);
    return resultNumbers();
  }
  __tnGuardWatch(sources: readonly Object3D[], ancestors: readonly Object3D[]): number {
    pushObjects(sources);
    pushObjects(ancestors);
    invoke(this.handle, "__tnGuardWatch", 2);
    return resultNumber();
  }
  __tnGuardCheck(limit: number): number[] {
    pushNumber(limit);
    invoke(this.handle, "__tnGuardCheck", 1);
    return resultNumbers();
  }
  // Engine-internal (PRD-828): GPUParticles3D's view test in one call, as V8 takes it.
  __boundsInView(camera: Camera, bounds: Box3, padding: number): boolean {
    pushObject(camera);
    pushObject(bounds);
    pushNumber(padding);
    invoke(this.handle, "__boundsInView", 3);
    return resultBool();
  }
  __tnGuardCheckAncestors(): number[] {
    invoke(this.handle, "__tnGuardCheckAncestors", 0);
    return resultNumbers();
  }
  __tnSphereBoundsAttach(objects: readonly Object3D[], radii: readonly number[]): void {
    pushObjects(objects);
    pushNumbers(radii);
    invoke(this.handle, "__tnSphereBoundsAttach", 2);
  }
  __tnSphereBounds(): number[] {
    invoke(this.handle, "__tnSphereBounds", 0);
    return resultNumbers();
  }
  __tnSphereBoundsBuild(meshes: readonly Object3D[] | null): number {
    if (meshes === null) pushNull();
    else pushObjects(meshes);
    invoke(this.handle, "__tnSphereBoundsBuild", 1);
    return resultNumber();
  }
  __tnGroundSnapApply(
    group: Object3D,
    surfaceY: number,
    dt: number,
    maxRate: number,
    enabled: boolean,
    biasY: number,
  ): number {
    pushObject(group);
    pushNumber(surfaceY);
    pushNumber(dt);
    pushNumber(maxRate);
    pushBool(enabled);
    pushNumber(biasY);
    invoke(this.handle, "__tnGroundSnapApply", 6);
    return resultNumber();
  }
  __tnBillboardFace(camera: Object3D, lockAxis: number): this {
    pushObject(camera);
    pushNumber(lockAxis);
    invoke(this.handle, "__tnBillboardFace", 2);
    return this;
  }
  __tnStaticWatch(): void {
    invoke(this.handle, "__tnStaticWatch", 0);
  }
  __tnStaticRoots(roots: readonly Object3D[]): void {
    pushObjects(roots);
    invoke(this.handle, "__tnStaticRoots", 1);
  }
  __tnStaticChanged(): number[] {
    invoke(this.handle, "__tnStaticChanged", 0);
    return resultNumbers();
  }
  __tnPoseWatch(objects: readonly Object3D[]): number {
    pushObjects(objects);
    invoke(this.handle, "__tnPoseWatch", 1);
    return resultNumber();
  }
  __tnPoseReset(objects: readonly Object3D[]): void {
    pushObjects(objects);
    invoke(this.handle, "__tnPoseReset", 1);
  }
  __tnPoseTick(phase: number): void {
    pushNumber(phase);
    invoke(this.handle, "__tnPoseTick", 1);
  }
  __tnPoseBlend(alpha: number): void {
    pushNumber(alpha);
    invoke(this.handle, "__tnPoseBlend", 1);
  }
  __tnPoseRestore(): void {
    invoke(this.handle, "__tnPoseRestore", 0);
  }
  set __tnBatchHidden(enabled: boolean) {
    pushBool(enabled);
    set(this.handle, "__tnBatchHidden");
  }
  get __hasRenderHook(): boolean {
    return (
      this._onBeforeRender !== null ||
      this._customDepthMaterial !== null ||
      this._customDistanceMaterial !== null
    );
  }
  set __alwaysRender(enabled: boolean) {
    pushBool(enabled);
    set(this.handle, "__alwaysRender");
  }
  get isOrthographicCamera(): boolean {
    return this instanceof OrthographicCamera;
  }
  get isPerspectiveCamera(): boolean {
    return this instanceof PerspectiveCamera;
  }
  get isPointLight(): boolean {
    return this instanceof PointLight;
  }
  get isBone(): boolean {
    return this instanceof Bone;
  }
  get isSkinnedMesh(): boolean {
    return this instanceof SkinnedMesh;
  }
  get isInstancedMesh(): boolean {
    return this instanceof InstancedMesh;
  }
  private _normalMatrix: Matrix3 | null = null;
  get normalMatrix(): Matrix3 {
    if (this._normalMatrix === null) this._normalMatrix = new Matrix3();
    return this._normalMatrix;
  }
  private _customDepthMaterial: Material | null = null;
  get customDepthMaterial(): Material | undefined {
    return this._customDepthMaterial ?? undefined;
  }
  set customDepthMaterial(value: Material | null | undefined) {
    this._customDepthMaterial = value ?? null;
  }
  private _customDistanceMaterial: Material | null = null;
  get customDistanceMaterial(): Material | undefined {
    return this._customDistanceMaterial ?? undefined;
  }
  set customDistanceMaterial(value: Material | null | undefined) {
    this._customDistanceMaterial = value ?? null;
  }
  getObjectsByProperty(
    name: string,
    value: boolean | number | string,
    optionalTarget: Object3D[] = [],
  ): Object3D[] {
    pushText(name);
    if (typeof value === "boolean") pushBool(value);
    else if (typeof value === "number") pushNumber(value);
    else pushText(value);
    invoke(this.handle, "getObjectsByProperty", 2);
    for (const id of resultObjects()) {
      const obj = adoptObject3D(id);
      if (obj !== null) optionalTarget.push(obj);
    }
    return optionalTarget;
  }
  userData: {
    [key: string]:
      | boolean
      | number
      | string
      | Color
      | Vector3
      | Texture
      | Object3D
      | Object3D[]
      | string[]
      | number[]
      | {
          [key: string]:
            | boolean
            | number
            | string
            | Color
            | Vector3
            | Texture
            | Object3D
            | Object3D[]
            | string[]
            | number[]
            | null
            | undefined;
        }
      | { color: Color; normal: number }
      | { color: Color; normal: number; roughness: number }
      | { color: Color; emissive: Color }
      | null
      | undefined;
  } = {};
  // The engine clones the subtree natively. Mirror the copy's children, or a traversal (and
  // every count or pose read through it) sees a childless copy of a built model.
  clone(recursive?: boolean): this {
    pushBool(recursive);
    invoke(this.handle, "clone", 1);
    const answer = resultObject();
    if (answer === 0) throw new Error("Object3D.clone answered nothing");
    const copy = this.around(handleOf(answer)) as this;
    if (recursive !== false) copy.readModelChildren();
    return copy;
  }
  // Native GLB objects already have parents. Mirror the edges without re-adding them.
  readModelChildren(): void {
    get(this.handle, "children");
    for (const id of resultObjects()) {
      const handle = handleOf(id);
      get(handle, "type");
      const type = resultText();
      let child: Object3D;
      if (type === "Bone") child = new Bone(handle);
      else if (type === "Group") child = new Group(handle);
      else if (type === "Mesh") child = new Mesh(undefined, undefined, handle);
      else if (type === "SkinnedMesh")
        child = new SkinnedMesh(undefined, undefined, undefined, handle);
      else child = new Object3D(handle);
      child.parent = this;
      this.children.push(child);
      child.readModelChildren();
    }
  }
  parent: Object3D | null = null;
  readonly children: Object3D[] = [];
  add(...objects: Object3D[]): this {
    for (const child of objects) {
      if (child.parent !== null) child.parent.remove(child);
      pushObject(child);
      invoke(this.handle, "add", 1);
      child.parent = this;
      this.children.push(child);
      child.dispatchEvent({ type: "added" });
      this.dispatchEvent({ type: "childadded", child });
    }
    return this;
  }
  remove(...objects: Object3D[]): this {
    for (const child of objects) {
      const at = this.children.indexOf(child);
      if (at < 0) continue;
      pushObject(child);
      invoke(this.handle, "remove", 1);
      this.children.splice(at, 1);
      child.parent = null;
      child.dispatchEvent({ type: "removed" });
      this.dispatchEvent({ type: "childremoved", child });
    }
    return this;
  }
  // As three does: the native clear alone left the mirrored children in every traversal.
  clear(): this {
    return this.remove(...this.children);
  }
  removeFromParent(): this {
    if (this.parent !== null) this.parent.remove(this);
    else invoke(this.handle, "removeFromParent", 0);
    return this;
  }
  traverseVisible(visit: (object: Object3D) => void): void {
    if (!this.visible) return;
    visit(this);
    for (const child of this.children) child.traverseVisible(visit);
  }
  traverse(visit: (object: Object3D) => void): void {
    visit(this);
    for (const child of this.children) child.traverse(visit);
  }
}

// EventDispatcher owns the language callbacks. Dispatch on a snapshot as listeners may unsubscribe.
class EventDispatcher {
  private listeners: {
    type: string;
    run: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void;
  }[] = [];

  addEventListener(
    type: string,
    listener: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void,
  ): void {
    if (!this.hasEventListener(type, listener)) this.listeners.push({ type, run: listener });
  }
  hasEventListener(
    type: string,
    listener: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void,
  ): boolean {
    for (const entry of this.listeners)
      if (entry.type === type && entry.run === listener) return true;
    return false;
  }
  removeEventListener(
    type: string,
    listener: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void,
  ): void {
    for (let i = 0; i < this.listeners.length; i++) {
      const entry = this.listeners[i];
      if (entry.type === type && entry.run === listener) {
        this.listeners.splice(i, 1);
        return;
      }
    }
  }
  dispatchEvent(event: { type: string; target?: EventDispatcher | null; child?: Object3D }): void {
    if (this.listeners.length === 0) return;
    event.target = this;
    for (const entry of this.listeners.slice()) if (entry.type === event.type) entry.run(event);
    event.target = null;
  }
}

class BufferGeometry {
  copyAttributesFrom(source: BufferGeometry): void {
    pushObject(source);
    invoke(this.handle, "copyAttributesFrom", 1);
  }
  get groups(): { start: number; count: number; materialIndex: number }[] {
    get(this.handle, "groups");
    const text = resultText();
    const groups: { start: number; count: number; materialIndex: number }[] = [];
    let start = 0;
    let count = 0;
    let materialIndex = 0;
    let i = 0;
    while (i < text.length) {
      const ch = text.charAt(i);
      if (ch === "{") {
        start = 0;
        count = 0;
        materialIndex = 0;
      } else if (ch === "}") {
        groups.push({ start, count, materialIndex });
      } else if (ch === '"') {
        const keyEnd = text.indexOf('"', i + 1);
        const key = text.slice(i + 1, keyEnd);
        const colon = text.indexOf(":", keyEnd + 1);
        let end = colon + 1;
        while (end < text.length) {
          const digit = text.charAt(end);
          if ((digit >= "0" && digit <= "9") || digit === "-" || digit === ".") end++;
          else break;
        }
        const value = Number(text.slice(colon + 1, end));
        if (key === "start") start = value;
        else if (key === "count") count = value;
        else if (key === "materialIndex") materialIndex = value;
        i = end;
        continue;
      }
      i++;
    }
    return groups;
  }
  set groups(value: readonly {
    readonly start: number;
    readonly count: number;
    readonly materialIndex?: number;
  }[]) {
    invoke(this.handle, "clearGroups", 0);
    for (const group of value) {
      pushNumber(group.start);
      pushNumber(group.count);
      pushNumber(group.materialIndex ?? 0);
      invoke(this.handle, "addGroup", 3);
    }
  }
  userData: {
    [key: string]:
      | boolean
      | number
      | string
      | string[]
      | number[]
      | {
          [key: string]:
            | boolean
            | number
            | string
            | Color
            | Vector3
            | Texture
            | Object3D
            | Object3D[]
            | string[]
            | number[]
            | null
            | undefined;
        }
      | { color: Color; normal: number }
      | { color: Color; normal: number; roughness: number }
      | { color: Color; emissive: Color }
      | undefined;
  } = {};
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  get attributes(): { [name: string]: BufferAttribute } {
    get(this.handle, "__attributeNames");
    const attributes: { [name: string]: BufferAttribute } = {};
    for (const name of resultText().split("\n"))
      if (name !== "") attributes[name] = this.getAttribute(name);
    return attributes;
  }
  get morphAttributes(): { [name: string]: BufferAttribute[] } {
    const morphs: { [name: string]: BufferAttribute[] } = {};
    get(this.handle, "morphAttributes.position");
    // A map callback here makes scriptw box weak IDs incorrectly on WasmGC.
    const positions = resultObjects();
    if (positions.length) {
      const mapped: BufferAttribute[] = [];
      for (const id of positions) mapped.push(present(adoptBufferAttribute(id), "morph position"));
      morphs.position = mapped;
    }
    get(this.handle, "morphAttributes.normal");
    const normals = resultObjects();
    if (normals.length) {
      const mapped: BufferAttribute[] = [];
      for (const id of normals) mapped.push(present(adoptBufferAttribute(id), "morph normal"));
      morphs.normal = mapped;
    }
    return morphs;
  }
  computeTangents(): void {
    const index = this.getIndex();
    if (
      !index ||
      !this.hasAttribute("position") ||
      !this.hasAttribute("normal") ||
      !this.hasAttribute("uv")
    ) {
      return;
    }
    const pos = this.getAttribute("position");
    const norm = this.getAttribute("normal");
    const uv = this.getAttribute("uv");
    const nVerts = pos.count;
    const tan1 = new Float32Array(nVerts * 3);
    const tan2 = new Float32Array(nVerts * 3);
    const end = index.count;
    for (let i = 0; i + 2 < end; i += 3) {
      const iA = index.getX(i);
      const iB = index.getX(i + 1);
      const iC = index.getX(i + 2);
      const x1 = pos.getX(iB) - pos.getX(iA);
      const y1 = pos.getY(iB) - pos.getY(iA);
      const z1 = pos.getZ(iB) - pos.getZ(iA);
      const x2 = pos.getX(iC) - pos.getX(iA);
      const y2 = pos.getY(iC) - pos.getY(iA);
      const z2 = pos.getZ(iC) - pos.getZ(iA);
      const s1 = uv.getX(iB) - uv.getX(iA);
      const t1 = uv.getY(iB) - uv.getY(iA);
      const s2 = uv.getX(iC) - uv.getX(iA);
      const t2 = uv.getY(iC) - uv.getY(iA);
      const denom = s1 * t2 - s2 * t1;
      if (Math.abs(denom) < 1e-10) continue;
      const r = 1 / denom;
      const sx = (t2 * x1 - t1 * x2) * r;
      const sy = (t2 * y1 - t1 * y2) * r;
      const sz = (t2 * z1 - t1 * z2) * r;
      const tx = (s1 * x2 - s2 * x1) * r;
      const ty = (s1 * y2 - s2 * y1) * r;
      const tz = (s1 * z2 - s2 * z1) * r;
      for (const vi of [iA, iB, iC]) {
        const o = vi * 3;
        tan1[o] += sx;
        tan1[o + 1] += sy;
        tan1[o + 2] += sz;
        tan2[o] += tx;
        tan2[o + 1] += ty;
        tan2[o + 2] += tz;
      }
    }
    const tangents = new Float32Array(nVerts * 4);
    for (let i = 0; i < nVerts; i++) {
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      const tx = tan1[i * 3];
      const ty = tan1[i * 3 + 1];
      const tz = tan1[i * 3 + 2];
      const dot = nx * tx + ny * ty + nz * tz;
      let ox = tx - nx * dot;
      let oy = ty - ny * dot;
      let oz = tz - nz * dot;
      const len = Math.hypot(ox, oy, oz) || 1;
      ox /= len;
      oy /= len;
      oz /= len;
      const cx = ny * tz - nz * ty;
      const cy = nz * tx - nx * tz;
      const cz = nx * ty - ny * tx;
      const w = cx * tan2[i * 3] + cy * tan2[i * 3 + 1] + cz * tan2[i * 3 + 2] < 0 ? -1 : 1;
      tangents[i * 4] = ox;
      tangents[i * 4 + 1] = oy;
      tangents[i * 4 + 2] = oz;
      tangents[i * 4 + 3] = w;
    }
    this.setAttribute("tangent", new Float32BufferAttribute(tangents, 4));
  }
}

class BufferAttribute {
  _uint32 = false;
  _nonFloat32 = false;
  _array: Float32Array | Uint32Array | undefined = undefined;
  _arrayWrites = -1;
  private _syncing = false;
  private static _recordDriver: InstancedBufferAttribute | null = null;
  private static _bulkWrite(target: BufferAttribute, array: Float32Array, len: number): void {
    let driver: InstancedBufferAttribute;
    if (target instanceof InstancedBufferAttribute) {
      driver = target;
    } else {
      if (BufferAttribute._recordDriver === null) {
        BufferAttribute._recordDriver = new InstancedBufferAttribute(new Float32Array(1), 1);
      }
      driver = BufferAttribute._recordDriver;
    }
    driver.__tnRecords([target], [1, 0, 0, len, 0, 6, 0, 0, 0], array);
    target._arrayWrites = target.__arrayWrites;
  }
  override itemNumber(item: number, at: number): number {
    return this.getComponent(item, at);
  }
  get array(): Float32Array | Uint32Array {
    const writes = this.__arrayWrites;
    if (
      this._array === undefined ||
      this._arrayWrites !== writes ||
      (this._uint32 && this._array instanceof Float32Array)
    ) {
      get(this.handle, "array");
      const values = resultNumbers();
      if (this._uint32) {
        const out = new Uint32Array(values.length);
        for (let i = 0; i < values.length; i++) out[i] = values[i] ?? 0;
        this._array = out;
      } else {
        this._array = new Float32Array(values);
      }
      this._arrayWrites = writes;
    }
    return this._array;
  }
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  private uploadArray(array: ArrayLike<number>): void {
    const size = this.itemSize;
    const count = Math.min(this.count, Math.floor(array.length / size));
    if (size === 1) {
      for (let i = 0; i < count; i++) this.setX(i, array[i] ?? 0);
    } else if (size === 2) {
      for (let i = 0; i < count; i++) this.setXY(i, array[i * 2] ?? 0, array[i * 2 + 1] ?? 0);
    } else if (size === 3) {
      for (let i = 0; i < count; i++) {
        const base = i * 3;
        this.setXYZ(i, array[base] ?? 0, array[base + 1] ?? 0, array[base + 2] ?? 0);
      }
    } else if (size === 4) {
      for (let i = 0; i < count; i++) {
        const base = i * 4;
        this.setXYZW(
          i,
          array[base] ?? 0,
          array[base + 1] ?? 0,
          array[base + 2] ?? 0,
          array[base + 3] ?? 0,
        );
      }
    } else {
      for (let i = 0; i < count; i++) {
        for (let j = 0; j < size; j++) {
          this.setComponent(i, j, array[i * size + j] ?? 0);
        }
      }
    }
  }
  set needsUpdate(value: boolean) {
    if (value && !this._syncing && this._array !== undefined) {
      this._syncing = true;
      try {
        if (!this._uint32 && !this._nonFloat32 && this._array instanceof Float32Array) {
          const len = Math.min(this.count * this.itemSize, this._array.length);
          if (len > 0) {
            BufferAttribute._bulkWrite(this, this._array, len);
            return;
          }
        }
        this.uploadArray(this._array);
        this._arrayWrites = this.__arrayWrites;
      } finally {
        this._syncing = false;
      }
    }
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
  copyArray(array: ArrayLike<number>): this {
    const cached = this._array;
    if (cached !== undefined && array !== cached) {
      const limit = Math.min(cached.length, array.length);
      for (let i = 0; i < limit; i++) cached[i] = array[i] ?? 0;
    }
    if (!this._syncing && !this._uint32 && !this._nonFloat32 && array instanceof Float32Array) {
      this._syncing = true;
      try {
        const len = Math.min(this.count * this.itemSize, array.length);
        if (len > 0) {
          BufferAttribute._bulkWrite(this, array, len);
          return this;
        }
      } finally {
        this._syncing = false;
      }
    }
    this.uploadArray(array);
    this._arrayWrites = this.__arrayWrites;
    this._syncing = true;
    try {
      this.needsUpdate = true;
    } finally {
      this._syncing = false;
    }
    return this;
  }
}

class InstancedBufferAttribute {
  __tnRecords(
    attributes: readonly BufferAttribute[],
    ops: number[],
    payload: Float32Array,
  ): number[] {
    pushAttributes(attributes);
    pushNumbers(ops);
    pushTexturePixels(payload);
    invoke(this.handle, "__tnRecords", 3);
    return resultNumbers();
  }
}

class Texture {
  get isTexture(): true {
    return true;
  }
  private readonly _image: { width: number; height: number; data: TexturePixels } = {
    width: 0,
    height: 0,
    data: null,
  };
  get image():
    | HTMLCanvasElement
    | OffscreenCanvas
    | { width: number; height: number; data: TexturePixels } {
    if (this.$canvas !== null) return this.$canvas;
    return this.pixelImage();
  }
  pixelImage(): { width: number; height: number; data: TexturePixels } {
    // Keep image identity across reads, including when a render target resizes.
    this._image.width = getNumber(this.handle, "image.width");
    this._image.height = getNumber(this.handle, "image.height");
    return this._image;
  }
  canvasImage(): EngineObject | null {
    return this.$canvas;
  }
  userData: {
    [key: string]:
      | boolean
      | number
      | string
      | string[]
      | number[]
      | Vector3
      | Texture
      | {
          [key: string]:
            | boolean
            | number
            | string
            | Color
            | Vector3
            | Texture
            | Object3D
            | Object3D[]
            | string[]
            | number[]
            | null
            | undefined;
        }
      | { color: Color; normal: number }
      | { color: Color; normal: number; roughness: number }
      | { color: Color; emissive: Color }
      | undefined;
  } = {};
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  /** Read back the bytes the native texture owns for qualification. */
  uploadedPixels(): number[] {
    get(this.handle, "image.data");
    return resultNumbers();
  }
  set needsUpdate(value: boolean) {
    if (value && this.$canvas !== null) {
      pushObject(this.$canvas);
      set(this.handle, "__canvas");
    }
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
}

class Material {
  // The kit compares the inherited function to Material.prototype before converting a material.
  onBeforeCompile(): never {
    throw new Error("TN_NATIVE_UNSUPPORTED_RENDERER_PRIVATE Material.onBeforeCompile");
  }
  customProgramCacheKey(): string {
    return "";
  }
  userData: {
    [key: string]:
      | boolean
      | number
      | string
      | string[]
      | number[]
      | Vector3
      | Texture
      | {
          [key: string]:
            | boolean
            | number
            | string
            | Color
            | Vector3
            | Texture
            | Object3D
            | Object3D[]
            | string[]
            | number[]
            | null
            | undefined;
        }
      | { color: Color; normal: number }
      | { color: Color; normal: number; roughness: number }
      | { color: Color; emissive: Color }
      | undefined;
  } = {};
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  set needsUpdate(value: boolean) {
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
}

class Source {
  set needsUpdate(value: boolean) {
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
}

class CompressedTexture extends Texture {
  readonly isCompressedTexture = true;
  mipmaps: { width: number; height: number; data: Uint8Array }[] = [];
  private readonly sent: Uint8Array[] = [];

  private sendLevels(): void {
    if (this.mipmaps.length > 16) throw new RangeError("TN_NATIVE_TEXTURE_UNSUPPORTED mip count");
    for (let level = this.mipmaps.length - 1; level >= 0; level--) {
      const data = this.mipmaps[level]?.data;
      if (!data) throw new Error("TN_NATIVE_TEXTURE_INVALID missing mip data");
      if (data !== this.sent[level]) {
        pushTexturePixels(data);
        // Each ABI path is interned by the generator before compilation.
        /* mip level setters */
      }
      this.sent[level] = data;
    }
  }
  override set needsUpdate(value: boolean) {
    if (value) {
      // Each internal mip write bumps the engine version. Three counts the public update once.
      const version = this.version;
      this.sendLevels();
      this.version = version;
    }
    super.needsUpdate = value;
  }
}

class DataTexture extends Texture {
  override set needsUpdate(value: boolean) {
    const data = value ? this.pixelImage().data : null;
    if (data !== null) {
      pushTexturePixels(data);
      set(this.handle, "image.data");
    }
    super.needsUpdate = value;
  }
}

class Data3DTexture extends Texture {
  private _unpackAlignment = 1;
  get unpackAlignment(): number {
    return this._unpackAlignment;
  }
  set unpackAlignment(value: number) {
    if (value !== 1 && value !== 2 && value !== 4 && value !== 8)
      throw new RangeError("TN_NATIVE_TEXTURE_INVALID unpackAlignment");
    this._unpackAlignment = value;
  }
  override set needsUpdate(value: boolean) {
    // Native volumes use tightly packed RGBA rows. Only odd-width RGBA8 rows
    // can require padding, and the upload path has no row-stride argument.
    if (
      value &&
      this.unpackAlignment === 8 &&
      this.type === UnsignedByteType &&
      this.pixelImage().width % 2 !== 0
    )
      throw new RangeError("TN_NATIVE_TEXTURE_UNSUPPORTED padded Data3DTexture rows");
    super.needsUpdate = value;
  }
}

class RenderTarget {
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
}

class Scene {
  private _background: Color | Texture | null = null;
  get background(): Color | Texture | null {
    return this._background;
  }
  set background(value: Color | Texture | null) {
    if (value instanceof Color) {
      const color = valuesColor.lend(value);
      pushLent(color);
      try {
        set(this.handle, "background");
      } finally {
        valuesColor.drop(color);
      }
    } else {
      if (value === null) pushNull();
      else pushObject(value);
      set(this.handle, "background");
    }
    this._background = value;
  }
  private _fog: Fog | FogExp2 | null = null;
  get fog(): Fog | FogExp2 | null {
    return this._fog;
  }
  set fog(value: Fog | FogExp2 | null) {
    if (value === null) pushNull();
    else pushObject(value);
    set(this.handle, "fog");
    this._fog = value;
  }
}

class MeshStandardNodeMaterial {
  private _subsurfaceColor: Color | undefined = undefined;
  get subsurfaceColor(): Color | undefined {
    return this._subsurfaceColor;
  }
  set subsurfaceColor(value: Color | undefined) {
    if (value === undefined) {
      pushUndefined();
      set(this.handle, "subsurfaceColor");
    } else {
      const color = valuesColor.lend(value);
      pushLent(color);
      try {
        set(this.handle, "subsurfaceColor");
      } finally {
        valuesColor.drop(color);
      }
    }
    this._subsurfaceColor = value;
  }
}

class CurvePath {
  getLength(): number | undefined {
    invoke(this.handle, "getLength", 0);
    const length = resultNumber();
    // The engine returns zero for both an empty path and a zero-length segment.
    return length === 0 && this.getCurveLengths().length === 0 ? undefined : length;
  }
}

class CanvasRenderingContext2D {
  createImageData(width: number, height: number): ScriptImageData {
    return new ScriptImageData(width, height);
  }
  getImageData(x: number, y: number, width: number, height: number): ScriptImageData {
    pushNumber(x);
    pushNumber(y);
    pushNumber(width);
    pushNumber(height);
    invoke(this.handle, "getImageData", 4);
    return new ScriptImageData(width, height, resultNumbers());
  }
  putImageData(image: ScriptImageData, x: number, y: number): void {
    pushNumber(x);
    pushNumber(y);
    pushNumber(image.width);
    pushNumber(image.height);
    pushNumbers(Array.from(image.data));
    invoke(this.handle, "putImageData", 5);
  }
  private gradient(index: number): ScriptGradient {
    return new ScriptGradient(this.handle.id, index, (offset, color) => {
      pushNumber(index);
      pushNumber(offset);
      pushText(color);
      invoke(this.handle, "addColorStop", 3);
    });
  }
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): ScriptGradient {
    pushNumber(x0);
    pushNumber(y0);
    pushNumber(x1);
    pushNumber(y1);
    invoke(this.handle, "createLinearGradient", 4);
    return this.gradient(resultNumber());
  }
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): ScriptGradient {
    pushNumber(x0);
    pushNumber(y0);
    pushNumber(r0);
    pushNumber(x1);
    pushNumber(y1);
    pushNumber(r1);
    invoke(this.handle, "createRadialGradient", 6);
    return this.gradient(resultNumber());
  }
  get fillStyle(): string {
    get(this.handle, "fillStyle");
    return resultText();
  }
  set fillStyle(value: string | ScriptGradient) {
    if (typeof value === "string") {
      pushText(value);
      set(this.handle, "fillStyle");
    } else {
      if (value.owner !== this.handle.id) throw new Error("TN_CANVAS_GRADIENT_OWNER");
      pushNumber(value.index);
      invoke(this.handle, "fillGradient", 1);
    }
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    pushNumber(x1);
    pushNumber(y1);
    pushNumber(x2);
    pushNumber(y2);
    pushNumber(radius);
    invoke(this.handle, "arcTo", 5);
  }
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise = false,
  ): void {
    pushNumber(x);
    pushNumber(y);
    pushNumber(radiusX);
    pushNumber(radiusY);
    pushNumber(rotation);
    pushNumber(startAngle);
    pushNumber(endAngle);
    pushBool(counterclockwise);
    invoke(this.handle, "ellipse", 8);
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    pushNumber(a);
    pushNumber(b);
    pushNumber(c);
    pushNumber(d);
    pushNumber(e);
    pushNumber(f);
    invoke(this.handle, "setTransform", 6);
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    pushNumber(a);
    pushNumber(b);
    pushNumber(c);
    pushNumber(d);
    pushNumber(e);
    pushNumber(f);
    invoke(this.handle, "transform", 6);
  }
  resetTransform(): void {
    invoke(this.handle, "resetTransform", 0);
  }
  roundRect(x: number, y: number, w: number, h: number, radii: number | number[] = 0): void {
    const r = Array.isArray(radii) ? (radii[0] ?? 0) : radii;
    pushNumber(x);
    pushNumber(y);
    pushNumber(w);
    pushNumber(h);
    pushNumber(r);
    invoke(this.handle, "roundRect", 5);
  }
  setLineDash(segments: number[]): void {
    pushNumbers(segments);
    invoke(this.handle, "setLineDash", 1);
  }
  getLineDash(): number[] {
    invoke(this.handle, "getLineDash", 0);
    return resultNumbers();
  }
  measureText(text: string): {
    width: number;
    actualBoundingBoxLeft: number;
    actualBoundingBoxRight: number;
    actualBoundingBoxAscent: number;
    actualBoundingBoxDescent: number;
    fontBoundingBoxAscent: number;
    fontBoundingBoxDescent: number;
  } {
    pushText(text);
    invoke(this.handle, "__measureTextMetrics", 1);
    const m = resultNumbers();
    return {
      width: m[0] ?? 0,
      actualBoundingBoxLeft: m[1] ?? 0,
      actualBoundingBoxRight: m[2] ?? 0,
      actualBoundingBoxAscent: m[3] ?? 0,
      actualBoundingBoxDescent: m[4] ?? 0,
      fontBoundingBoxAscent: m[5] ?? 0,
      fontBoundingBoxDescent: m[6] ?? 0,
    };
  }
  drawImage(
    image: HTMLCanvasElement | OffscreenCanvas,
    sx: number,
    sy: number,
    sw?: number,
    sh?: number,
    dx?: number,
    dy?: number,
    dw?: number,
    dh?: number,
  ): void {
    pushObject(image);
    pushNumber(sx);
    pushNumber(sy);
    if (
      dx !== undefined &&
      dy !== undefined &&
      sw !== undefined &&
      sh !== undefined &&
      dw !== undefined &&
      dh !== undefined
    ) {
      pushNumber(sw);
      pushNumber(sh);
      pushNumber(dx);
      pushNumber(dy);
      pushNumber(dw);
      pushNumber(dh);
      invoke(this.handle, "drawImage", 9);
    } else if (sw !== undefined && sh !== undefined) {
      pushNumber(sw);
      pushNumber(sh);
      invoke(this.handle, "drawImage", 5);
    } else {
      invoke(this.handle, "drawImage", 3);
    }
  }
}

class Raycaster {
  intersectObject(object: Object3D, recursive = true): { distance: number; point: Vector3 }[] {
    pushObject(object);
    pushBool(recursive);
    invoke(this.handle, "__tnIntersectionPoints", 2);
    const data = resultNumbers();
    if (data.length % 4 !== 0) throw new Error("TN_NATIVE_INTERSECTION_SIZE");
    const hits: { distance: number; point: Vector3 }[] = [];
    for (let i = 0; i < data.length; i += 4)
      hits.push({ distance: data[i], point: new Vector3(data[i + 1], data[i + 2], data[i + 3]) });
    return hits;
  }
}

class AnimationClip {
  static findByName(
    objectOrClipArray: AnimationClip[] | { animations: AnimationClip[] },
    name: string,
  ): AnimationClip | null {
    const list = Array.isArray(objectOrClipArray)
      ? objectOrClipArray
      : objectOrClipArray.animations;
    for (const clip of list) if (clip.name === name) return clip;
    return null;
  }
  // Native track aliases live with the clip. Keep their wrappers alive across stride samples.
  private _tracks:
    | (NumberKeyframeTrack | VectorKeyframeTrack | QuaternionKeyframeTrack)[]
    | undefined;
  get tracks(): (NumberKeyframeTrack | VectorKeyframeTrack | QuaternionKeyframeTrack)[] {
    if (this._tracks !== undefined) return this._tracks;
    get(this.handle, "tracks");
    const ids = resultObjects();
    const tracks: (NumberKeyframeTrack | VectorKeyframeTrack | QuaternionKeyframeTrack)[] = [];
    for (const id of ids) {
      const handle = handleOf(id);
      get(handle, "ValueTypeName");
      const kind = resultText();
      if (kind === "number")
        tracks.push(new NumberKeyframeTrack(undefined, undefined, undefined, undefined, handle));
      else if (kind === "vector")
        tracks.push(new VectorKeyframeTrack(undefined, undefined, undefined, undefined, handle));
      else if (kind === "quaternion")
        tracks.push(
          new QuaternionKeyframeTrack(undefined, undefined, undefined, undefined, handle),
        );
      else throw new Error(`TN_NATIVE_TRACK_TYPE ${kind}`);
    }
    this._tracks = tracks;
    return tracks;
  }
  set tracks(value: (NumberKeyframeTrack | VectorKeyframeTrack | QuaternionKeyframeTrack)[]) {
    pushTracks(value);
    set(this.handle, "tracks");
    this._tracks = undefined;
  }
}

class Skeleton {
  get bones(): Bone[] {
    get(this.handle, "bones");
    const bones: Bone[] = [];
    for (const id of resultObjects()) {
      const bone = adoptObject3D(id);
      if (!(bone instanceof Bone)) throw new Error("Skeleton contains an unbound bone");
      bones.push(bone);
    }
    return bones;
  }
  getBoneByName(name: string): Bone | undefined {
    pushText(name);
    invoke(this.handle, "getBoneByName", 1);
    const id = resultObject();
    if (id === 0) return undefined;
    const bone = adoptObject3D(id);
    return bone instanceof Bone ? bone : undefined;
  }
  get boneInverses(): Matrix4[] {
    get(this.handle, "boneInverses");
    const out: Matrix4[] = [];
    for (const id of resultObjects()) out.push(Matrix4.over(valuesMatrix4.take(id)));
    return out;
  }
  set boneInverses(value: Matrix4[]) {
    const lent = value.map((m) => valuesMatrix4.lend(m));
    pushAllLent(lent);
    try {
      set(this.handle, "boneInverses");
    } finally {
      for (const item of lent) valuesMatrix4.drop(item);
    }
  }
}

class OffscreenCanvas {
  data: Uint8Array | null = null;
}

class HTMLCanvasElement {
  className = "";
  hidden = false;
  textContent: string | null = "";
  innerHTML = "";
  type = "";
  name = "";
  value: string | number = "";
  data: Uint8Array | null = null;
  checked = false;
  disabled = false;
  style: { [key: string]: string } = {};
  dataset: { [key: string]: string } = {};
  classList = {
    add(_name: string): void {},
    remove(_name: string): void {},
    toggle(_name: string, _force?: boolean): boolean {
      return _force ?? true;
    },
    contains(_name: string): boolean {
      return false;
    },
  };
  offsetWidth = 0;
  offsetHeight = 0;
  clientWidth = 0;
  clientHeight = 0;
  // Like querySelector on the native shell, a page element's last child is present: a page shell
  // writes through it (a game's subtitles.lastChild!.textContent).
  private _lastChild: HTMLCanvasElement | null = null;
  get lastChild(): HTMLCanvasElement | null {
    if (this._lastChild === null) this._lastChild = new HTMLCanvasElement();
    return this._lastChild;
  }
  children: HTMLCanvasElement[] = [];
  onclick: (() => void) | undefined = undefined;
  onchange: ((event: Event) => void) | undefined = undefined;
  append(..._nodes: (HTMLCanvasElement | string)[]): void {}
  before(..._nodes: (HTMLCanvasElement | string)[]): void {}
  after(..._nodes: (HTMLCanvasElement | string)[]): void {}
  replaceChildren(..._nodes: (HTMLCanvasElement | string)[]): void {}
  animate(
    _frames: { readonly [key: string]: number }[],
    _options?: { readonly [key: string]: number },
  ): void {}
  scrollIntoView(_options?: boolean): void {}
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  setAttribute(_name: string, _value: string): void {}
  getAttribute(_name: string): string | null {
    return null;
  }
  removeAttribute(_name: string): void {}
  focus(): void {}
  blur(): void {}
  // As HTMLElement.click(): a disabled control dispatches nothing.
  click(): void {
    if (!this.disabled) this.onclick?.();
  }
  querySelector(_selector: string): HTMLCanvasElement | null {
    return new HTMLCanvasElement();
  }
  querySelectorAll(_selector: string): HTMLCanvasElement[] {
    return [];
  }
  addEventListener(_type: string, _listener: (event: Event) => void): void {}
  removeEventListener(_type: string, _listener: (event: Event) => void): void {}
  dispatchEvent(_event: Event): boolean {
    return true;
  }
  requestPointerLock(): Promise<void> | void {}
}

class PositionalAudio {
  setVolume(_volume: number, _tau?: number): this {
    return this;
  }
}

class DirectionalLight {
  // three's Light.dispose frees the shadow map's render target. Native shadow maps belong to the
  // engine's renderer, so V8 native's call frees nothing either; only the event remains.
  dispose(): void {
    this.dispatchEvent({ type: "dispose" });
  }
}

class DirectionalLightShadow {
  autoUpdate = true;
  needsUpdate = false;
}

class PointLightShadow {
  autoUpdate = true;
  needsUpdate = false;
}

class SpotLightShadow {
  autoUpdate = true;
  needsUpdate = false;
}
