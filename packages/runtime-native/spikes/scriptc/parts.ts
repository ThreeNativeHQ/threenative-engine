// Members by hand, copied from the scriptw fork (tests/link-engine/parts.ts, Apache-2.0): the hierarchy, whose edges the wrappers hold.
// (Only the classes' members are read. This file is never compiled.)
class BufferGeometry {
  copyAttributesFrom(source: BufferGeometry): void {
    pushObject(source);
    invoke(this.handle, "copyAttributesFrom", 1);
  }
  get groups(): { start: number; count: number; materialIndex: number }[] {
    get(this.handle, "groups");
    const text = resultText();
    const groups: { start: number; count: number; materialIndex: number }[] = [];
    let start = 0, count = 0, materialIndex = 0, i = 0;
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
          if (digit >= "0" && digit <= "9" || digit === "-" || digit === ".") end++;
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
}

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
      | { [key: string]: boolean | number | string | Color | Vector3 | Texture | Object3D | Object3D[] | string[] | number[] | null | undefined } | { color: Color; normal: number } | { color: Color; normal: number; roughness: number } | { color: Color; emissive: Color }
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
      else if (type === "Object3D") child = new Object3D(handle);
      else throw new Error(`TN_NATIVE_GLTF_NODE ${type}`);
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
  getObjectsByProperty(name: string, value: boolean | string | number, optionalTarget?: Object3D[]): Object3D[] {
    const found: Object3D[] = optionalTarget ?? [];
    this.traverse((object) => {
      let match = false;
      if (name === "name") match = typeof value === "string" && object.name === value;
      else if (name === "type") match = typeof value === "string" && object.type === value;
      else if (name === "visible") match = typeof value === "boolean" && object.visible === value;
      else if (name === "isSkinnedMesh") match = typeof value === "boolean" && (object.type === "SkinnedMesh") === value;
      else if (name === "isMesh") match = typeof value === "boolean" && (object.type === "Mesh" || object.type === "SkinnedMesh") === value;
      else if (name === "isBone") match = typeof value === "boolean" && (object.type === "Bone") === value;
      else if (name === "isGroup") match = typeof value === "boolean" && (object.type === "Group") === value;
      else if (name === "isObject3D") match = typeof value === "boolean" && value === true;
      if (match) found.push(object);
    });
    return found;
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
  userData: {
    [key: string]:
      | boolean
      | number
      | string
      | string[]
      | number[]
      | { [key: string]: boolean | number | string | Color | Vector3 | Texture | Object3D | Object3D[] | string[] | number[] | null | undefined } | { color: Color; normal: number } | { color: Color; normal: number; roughness: number } | { color: Color; emissive: Color }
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
}

class BufferAttribute {
  override itemNumber(item: number, at: number): number {
    return this.getComponent(item, at);
  }
  get array(): Float32Array | Uint32Array {
    get(this.handle, "array");
    return new Float32Array(resultNumbers());
  }
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  set needsUpdate(value: boolean) {
    pushBool(value);
    set(this.handle, "needsUpdate");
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
  protected pixelImage(): { width: number; height: number; data: TexturePixels } {
    // Keep image identity across reads, including when a render target resizes.
    this._image.width = getNumber(this.handle, "image.width");
    this._image.height = getNumber(this.handle, "image.height");
    return this._image;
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
      | { [key: string]: boolean | number | string | Color | Vector3 | Texture | Object3D | Object3D[] | string[] | number[] | null | undefined } | { color: Color; normal: number } | { color: Color; normal: number; roughness: number } | { color: Color; emissive: Color }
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
  userData: {
    [key: string]:
      | boolean
      | number
      | string
      | string[]
      | number[]
      | Vector3
      | Texture
      | { [key: string]: boolean | number | string | Color | Vector3 | Texture | Object3D | Object3D[] | string[] | number[] | null | undefined } | { color: Color; normal: number } | { color: Color; normal: number; roughness: number } | { color: Color; emissive: Color }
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
    if (this.mipmaps.length > 16) throw new RangeError("TN_NATIVE_TEXTURE_INVALID mip count");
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
  static findByName(clips: AnimationClip[], name: string): AnimationClip | null {
    for (const clip of clips) if (clip.name === name) return clip;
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
    for (const bone of this.bones) if (bone.name === name) return bone;
    return undefined;
  }
  get boneInverses(): Matrix4[] {
    get(this.handle, "__boneInverses");
    const values = resultNumbers();
    const inverses: Matrix4[] = [];
    for (let i = 0; i + 16 <= values.length; i += 16) {
      const matrix = new Matrix4();
      matrix.fromArray(values, i);
      inverses.push(matrix);
    }
    return inverses;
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
  classList = { add(_name: string): void {}, remove(_name: string): void {}, toggle(_name: string, _force?: boolean): boolean { return _force ?? true; }, contains(_name: string): boolean { return false; } };
  offsetWidth = 0;
  offsetHeight = 0;
  clientWidth = 0;
  clientHeight = 0;
  lastChild: HTMLCanvasElement | null = null;
  children: HTMLCanvasElement[] = [];
  onclick: (() => void) | undefined = undefined;
  onchange: ((event: Event) => void) | undefined = undefined;
  append(..._nodes: (HTMLCanvasElement | string)[]): void {}
  before(..._nodes: (HTMLCanvasElement | string)[]): void {}
  after(..._nodes: (HTMLCanvasElement | string)[]): void {}
  replaceChildren(..._nodes: (HTMLCanvasElement | string)[]): void {}
  animate(_frames: { readonly [key: string]: number }[], _options?: { readonly [key: string]: number }): void {}
  scrollIntoView(_options?: boolean): void {}
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } { return { left: 0, top: 0, width: 0, height: 0 }; }
  setAttribute(_name: string, _value: string): void {}
  getAttribute(_name: string): string | null { return null; }
  removeAttribute(_name: string): void {}
  focus(): void {}
  blur(): void {}
  click(): void {}
  querySelector(_selector: string): HTMLCanvasElement | null { return new HTMLCanvasElement(); }
  querySelectorAll(_selector: string): HTMLCanvasElement[] { return []; }
  addEventListener(_type: string, _listener: EventListener): void {}
  removeEventListener(_type: string, _listener: EventListener): void {}
  dispatchEvent(_event: Event): boolean { return true; }
  requestPointerLock(): Promise<void> | void {}
}

class PositionalAudio {
  setVolume(_volume: number, _tau?: number): this { return this; }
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
