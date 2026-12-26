// PRD-960 parity sweep: one case for each method overload. sweep-cases.ts builds and runs the cases.
import { type Harmonics, heldSH, shValues } from "./sweep-cases.js";
import {
  CURVE_SAMPLE,
  type ObservedLayer,
  type ObservedTexture,
  curveSampleEffect,
  disposalEffect,
  eventEffect,
  graphCloneEffect,
  hierarchyEffect,
  layerState,
  layeredCloneEffect,
  levelEffect,
  lookupEffect,
  mathEffect,
  mathResult,
  pathDrawingEffect,
  primitiveMember,
  seedCurve,
  spotLights,
  textureCopyEffect,
  transitionEffect,
  vectorMutation,
} from "./sweep-effects.js";
import {
  attributeSlotEffect,
  batchBounds,
  bufferCopyEffect,
  cameraEffect,
  expandGeometry,
  geometryEffect,
  geometryTransform,
  lineCase,
  materialCopyEffect,
  objectBoundsEffect,
  objectCopyEffect,
  observedEffect,
  rayHits,
  renderableCopyEffect,
  skeletonCase,
  skeletonDisposal,
  tangentCase,
} from "./sweep-objects.js";
import {
  type Ctor,
  type Fn,
  type IArgumentList,
  type ICase,
  type ICatalogClass,
  type Measure,
  type Ns,
  type Obj,
  ObservedEffect,
  SKIP_METHOD,
  type StorageProbe,
  firstOf,
  litNodeClasses,
  litState,
  neu,
  overloadsOf,
  prototypeMethods,
  receiver,
  seededHits,
  shortView,
  storageSize,
  typedLists,
} from "./sweep-shapes.js";

function methodCase(
  className: string,
  method: string,
  list: IArgumentList,
  sample: Obj,
  rotated = false,
  seedView = false,
  populated = false,
): ICase {
  const object3D = sample.isObject3D === true;
  const identity =
    className === "Frustum" && method === "containsPoint"
      ? "planes"
      : primitiveMember.get(className);
  const geometry =
    sample.isBufferGeometry === true &&
    /^(computeBoundingBox|computeBoundingSphere|computeVertexNormals|normalizeNormals)$/u.test(
      method,
    );
  return {
    id: `${className}.${method}(${rotated ? "rotated " : ""}${list.label})${seedView ? " [existing view]" : ""}${populated ? (className === "Data3DTexture" ? " [sized null]" : " [populated]") : ""}`,
    owner: className,
    run: (ns, measure) => {
      const target =
        populated && className === "Data3DTexture"
          ? neu(ns, className, null, 3, 2, 4)
          : populated && className === "SplineCurve"
            ? neu(ns, className, [
                neu(ns, "Vector2"),
                neu(ns, "Vector2", 2, 3),
                neu(ns, "Vector2", 4, 1),
              ])
            : receiver(ns, className);
      const fn = target[method];
      if (typeof fn !== "function")
        throw new Error(`TN_SWEEP_MISSING: ${className}.${method} is not a function`);
      if (method === "updateMatrixWorld" || (method === "updateMatrix" && object3D))
        (target.position as Obj).x = 3;
      if (method === "updateMatrix" && object3D) target.matrixWorldNeedsUpdate = false;
      if (method.startsWith("setRotationFrom")) (target.rotation as Obj).x = 0.7;
      if (method === "clearGroups") (target.addGroup as Fn).call(target, 1, 2, 3);
      const args = list.make(ns);
      if (className === "BatchedMesh" && (method === "addInstance" || method === "optimize")) {
        const batch = target as unknown as import("three").BatchedMesh;
        const result = measure(() => Reflect.apply(fn, target, args), target, "type");
        if (method === "optimize")
          return new ObservedEffect([Number(result === target), batch.instanceCount]);
        if (typeof result !== "number") throw Error("missing batch instance id");
        return new ObservedEffect([
          result,
          batch.instanceCount,
          Number(batch.maxInstanceCount === undefined),
          Number(batch.getVisibleAt(result)),
          batch.getGeometryIdAt(result),
        ]);
      }
      if (className === "SphericalHarmonics3" && (method === "scale" || method === "toArray")) {
        const sh = target as unknown as Harmonics;
        sh.coefficients.forEach((v, i) => v.set(i + 1, -2 * i, i + 3));
        const retained = heldSH(sh);
        const result = measure(() => Reflect.apply(fn, target, args), target, "coefficients");
        const values = [...retained(sh), Number(result === sh)];
        if (method === "toArray" && args.length) {
          const sink = args[0] as number[];
          values.push(Number(result === sink), sink.length, ...sink, ...(result as number[]));
        }
        return new ObservedEffect(values);
      }
      if (
        method === "clone" &&
        (className === "CubeRenderTarget" || className === "RenderTarget3D")
      )
        return layeredCloneEffect(target, className === "CubeRenderTarget", () =>
          measure(() => Reflect.apply(fn, target, args), target, "width"),
        );
      if (className === "LightProbe" && method === "clone") {
        const light = target as unknown as import("three").LightProbe;
        const copy = measure(() => Reflect.apply(fn, target, args), target) as typeof light;
        return new ObservedEffect([
          Number(copy !== light),
          Number(copy.constructor === light.constructor),
          Number(copy.sh !== light.sh),
          Number(copy.color !== light.color),
          copy.intensity,
          copy.color.r,
          copy.color.g,
          copy.color.b,
          ...shValues(copy.sh),
        ]);
      }
      if (className === "SphericalHarmonics3" && method === "fromArray") {
        const sh = target as unknown as Harmonics;
        const held = sh.coefficients;
        const answer = measure(
          () => Reflect.apply(fn, target, args),
          target,
          "isSphericalHarmonics3",
        );
        const snapshot = (value: Harmonics) =>
          [...value.coefficients.flatMap((v) => [v.x, v.y, v.z]), ...value.toArray()].flatMap(
            (v) => [Number(v === undefined), v === undefined ? 0 : v],
          );
        const copy = sh.clone();
        const values = [
          Number(answer === sh),
          Number(held === sh.coefficients),
          Number(copy.equals(sh)),
          ...snapshot(sh),
          ...snapshot(copy),
        ];
        held[8]?.set(11, 13, 17);
        return new ObservedEffect([...values, ...snapshot(sh), ...snapshot(copy)]);
      }
      if (className === "LightShadow" && method === "getViewport") {
        const shadow = target as unknown as import("three").LightShadow;
        const initial = shadow.getViewport(0);
        if (!initial) throw Error("Missing first viewport");
        const result = measure(() => (fn as Fn).apply(target, args), target, "bias");
        const values = [
          Number(result === undefined),
          Number(result === initial),
          initial.x,
          initial.y,
          initial.z,
          initial.w,
        ];
        initial.set(9, 7, 5, 3);
        const repeated = (fn as Fn).apply(target, args);
        const held = shadow.getViewport(0);
        if (!held) throw Error("Lost first viewport");
        return new ObservedEffect([
          ...values,
          Number(repeated === result),
          Number(repeated === undefined),
          Number(held === initial),
          held.x,
          held.y,
          held.z,
          held.w,
          shadow.getViewportCount(),
        ]);
      }
      if (className === "LightShadow" && method === "dispose") {
        const RenderTarget = ns.RenderTarget as new (
          width: number,
          height: number,
        ) => import("three").RenderTarget;
        const first = new RenderTarget(2, 3);
        const old = new RenderTarget(3, 4);
        const next = new RenderTarget(5, 6);
        const events: number[] = [];
        target.map = first;
        target.mapPass = old;
        first.addEventListener("dispose", () => {
          events.push(1);
          target.map = null;
          target.mapPass = next;
        });
        old.addEventListener("dispose", () => events.push(2));
        next.addEventListener("dispose", () => events.push(3));
        for (const rt of [first, old, next])
          rt.texture.addEventListener("dispose", () => events.push(4));
        const dispose = () => (fn as Fn).call(target);
        const answer = measure(dispose, target, "bias");
        const count = events.length;
        const repeated = dispose();
        const failed = new RenderTarget(2, 2);
        const follow = new RenderTarget(3, 3);
        const failure: number[] = [];
        const marker = new Error("shadow target listener failed");
        const nested = new RenderTarget(1, 1);
        const inner = new Error("nested listener failed");
        nested.addEventListener("dispose", () => {
          throw inner;
        });
        failed.addEventListener("dispose", () => {
          failure.push(1);
          try {
            nested.dispose();
          } catch (error) {
            failure.push(Number(error === inner));
          }
          throw marker;
        });
        follow.addEventListener("dispose", () => failure.push(2));
        failed.texture.addEventListener("dispose", () => failure.push(3));
        follow.texture.addEventListener("dispose", () => failure.push(4));
        // A failing map listener must also stop the subsequent mapPass disposal.
        const retained = [Number(target.map === null), Number(target.mapPass === next)];
        target.map = failed;
        target.mapPass = follow;
        let threw = false;
        try {
          dispose();
        } catch (error) {
          threw = error === marker && String(error).includes(marker.message);
        }
        return new ObservedEffect([
          Number(answer === undefined),
          Number(repeated === undefined),
          ...retained,
          Number(threw),
          Number(target.map === failed && target.mapPass === follow),
          failure.length,
          ...failure,
          count,
          events.length,
          ...events,
        ]);
      }
      if (className === "LightShadow" && /^(getFrustum|getFrameExtents|getCamera)$/u.test(method)) {
        const query = () => (fn as Fn).apply(target, args);
        const result = measure(query, target, "bias");
        if (method === "getCamera") {
          const camera = neu(ns, "PerspectiveCamera");
          target.camera = camera;
          return new ObservedEffect([Number(result === undefined), Number(query() === camera)]);
        }
        if (method === "getFrameExtents") {
          const size = result as import("three").Vector2;
          const values = [size.x, size.y];
          size.set(5, 7);
          const held = query() as typeof size;
          return new ObservedEffect([...values, Number(size === held), held.x, held.y]);
        }
        const frustum = result as import("three").Frustum;
        const { Matrix4, Vector3 } = ns as typeof import("three");
        const point = new Vector3(2, 0, 0);
        const before = frustum.containsPoint(point);
        frustum.setFromProjectionMatrix(new Matrix4());
        const held = query() as typeof frustum;
        return new ObservedEffect([
          Number(frustum === held),
          Number(before),
          Number(held.containsPoint(point)),
          Number(held.containsPoint(new Vector3())),
        ]);
      }
      if (
        className === "Raycaster" &&
        (method === "intersectObject" || method === "intersectObjects")
      )
        return rayHits(ns, target, args, list.label, () =>
          measure(() => (fn as Fn).apply(target, args), target, "near"),
        );
      if (method === "addEventListener" || method === "removeEventListener")
        return eventEffect(target, String(args[0]), method, measure);
      const invoke = () =>
        measure(
          () => (fn as Fn).apply(target, args),
          identity !== undefined ||
            object3D ||
            sample.isBufferGeometry ||
            (sample.isMaterial && method === "dispose")
            ? target
            : undefined,
          identity,
        );
      if (className === "Box3" && (method === "setFromObject" || method === "expandByObject"))
        return objectBoundsEffect(ns, target, args, list.label, () =>
          measure(() => (fn as Fn).apply(target, args), target, "min"),
        );
      if (
        (className === "Path" || className === "Shape") &&
        /^(moveTo|lineTo|quadraticCurveTo|bezierCurveTo|arc|absarc|ellipse|absellipse)$/u.test(
          method,
        )
      )
        return pathDrawingEffect(
          target,
          (method === "arc" || method === "ellipse") &&
            (args[0] === undefined || args[1] === undefined),
          () => measure(() => (fn as Fn).apply(target, args), target, "type"),
        );
      if (
        (sample.isBufferGeometry || sample.isBufferAttribute) &&
        (method === "copy" || method === "clone")
      )
        return bufferCopyEffect(
          ns,
          sample.isBufferGeometry === true,
          target,
          method === "copy" ? (args[0] as Obj) : target,
          () =>
            measure(
              () => (fn as Fn).apply(target, args),
              target,
              sample.isBufferGeometry ? "id" : "version",
            ),
        );
      if (sample.isBufferGeometry && /^(getAttribute|setAttribute|deleteAttribute)$/u.test(method))
        return attributeSlotEffect(ns, target, method, args, invoke);
      if (sample.isBufferGeometry && method === "toNonIndexed")
        return expandGeometry(ns, target, list.label, invoke);
      if (sample.isBufferGeometry && method === "setDrawRange") {
        const geometry = target as unknown as import("three").BufferGeometry;
        const held = geometry.drawRange;
        const answer = invoke();
        if (answer !== undefined) return answer;
        const range = geometry.drawRange;
        return new ObservedEffect([
          range.start,
          range.count,
          Number(held === range),
          held.start,
          held.count,
        ]);
      }
      if (sample.isBufferGeometry && method === "setIndex") {
        const buffer = target as unknown as import("three").BufferGeometry;
        const input = args[0] as import("three").BufferAttribute | number[] | null;
        // A bare geometry already has a null index. Prove the call replaced a real one.
        buffer.setIndex([2, 0, 1]);
        const prior = buffer.getIndex();
        const detached = prior?.array;
        const held = Array.isArray(input) ? input : input?.array;
        if (input && !Array.isArray(input) && input.itemSize === 3)
          for (let i = 0; i < input.array.length; i++) input.array[i] = i + 11;
        const result = invoke();
        const supplied = held ? Array.from(held) : [];
        const index = buffer.index;
        const values = [
          Number(result === target),
          Number(prior !== null),
          Number(prior?.array === detached),
          ...(detached ?? []),
          Number(index !== prior),
          Number(index === input),
          Number(buffer.getIndex() === index),
          Number(buffer.index === index),
          Number(index === null),
          supplied.length,
          ...supplied,
        ];
        if (index !== null) {
          const array = index.array;
          values.push(
            Number(index.isBufferAttribute === true),
            Number(index.constructor === ns.Uint16BufferAttribute),
            Number(index.constructor === ns.Uint32BufferAttribute),
            Number(array instanceof Uint16Array),
            Number(array instanceof Uint32Array),
            Number(array instanceof Float32Array),
            Number(array === held),
            Number(array === index.array),
            index.itemSize,
            index.count,
            index.version,
            Number(index.normalized),
            array.length,
            ...array,
          );
          if (Array.isArray(input)) {
            const clone = index.clone();
            const ctor = clone.constructor;
            values.push(
              Number(ctor === index.constructor),
              Number(clone.array !== array),
              ...clone.array,
            );
            buffer.setIndex(clone);
            values.push(Number(buffer.getIndex() === clone), Number(clone.constructor === ctor));
          }
        }
        return new ObservedEffect(values);
      }
      if (sample.isBufferGeometry && method === "setIndirect") {
        // Seed both fields so a missed clear or an omitted offset kept from an earlier call fails.
        const buffer = target as unknown as import("three").BufferGeometry;
        const prior = receiver(ns, "BufferAttribute") as unknown as NonNullable<
          import("three").BufferGeometry["indirect"]
        >;
        buffer.indirect = prior;
        buffer.indirectOffset = 60;
        const input = args[0] as typeof prior | null;
        const record = input ?? prior;
        const held = record.array;
        for (let i = 0; i < held.length; i++) held[i] = i + 11;
        const version = record.version;
        const result = invoke();
        const contents = Array.from(held);
        const field = buffer.indirect;
        const offsets = buffer.indirectOffset;
        return new ObservedEffect([
          Number(result === target),
          Number(field === input),
          Number(buffer.getIndirect() === input),
          Number(buffer.indirect === input),
          Number(Array.isArray(offsets)),
          Number(offsets === args[1]),
          ...(Array.isArray(offsets) ? [offsets.length, ...offsets] : [offsets]),
          Number(record.array === held),
          record.version - version,
          contents.length,
          ...contents,
        ]);
      }
      if (mathResult(className, method)) return mathEffect(target, method, args, populated, invoke);
      if (vectorMutation(className, method)) {
        const axes = "xyzw".slice(0, Number(className.at(-1))).split("");
        if (populated) {
          for (const [i, key] of axes.entries()) target[key] = [-3.25, 0.75, 4.5, -1.5][i];
          if (args[1] && typeof args[1] === "object") {
            for (const [i, key] of axes.entries()) (args[0] as Obj)[key] = [-2, -1, -3, -4][i];
          }
          if (method === "reflect" || method === "projectOnPlane")
            Object.assign(args[0] as Obj, { x: 0.6, y: 0.8, z: 0 });
        }
        const result = invoke();
        // Reading the receiver alone misses methods which also overwrite a caller's argument.
        const objects = [
          target,
          ...args.filter((arg): arg is Obj => !!arg && typeof arg === "object"),
        ];
        return new ObservedEffect([
          Number(result === target),
          ...objects.flatMap((o) => axes.map((key) => o[key] as number)),
        ]);
      }
      if (typeof sample.getLengths === "function" && CURVE_SAMPLE.test(method)) {
        if (populated) seedCurve(ns, target);
        return curveSampleEffect(target, method, args, measure);
      }
      const path = typeof sample.getCurveLengths === "function";
      if (method === "updateArcLengths" || (path && method === "getLength")) {
        // Read the cache directly. Calling getLengths after the operation would repair a no-op.
        if (!path) {
          (target.getLengths as Fn).call(target);
          if (sample.v2) (target.v2 as Obj).x = 4;
          else if (sample.xRadius !== undefined) target.xRadius = 3;
          else {
            const point = (target.points as Obj[])[1];
            if (!point) throw new Error("Missing curve control point");
            point.x = 5;
          }
        }
        if (path && populated) {
          const segment = neu(ns, "LineCurve", neu(ns, "Vector2"), neu(ns, "Vector2", 3, 4));
          (target.add as Fn).call(target, segment);
          if (method === "updateArcLengths") {
            (target.getCurveLengths as Fn).call(target);
            (segment.v2 as Obj).x = 6;
            (segment.updateArcLengths as Fn).call(segment);
          }
        }
        const result = invoke();
        if (
          path && populated && method === "getLength"
            ? typeof result !== "number"
            : result !== undefined
        )
          return result;
        const cache = (path ? target.cacheLengths : target.cacheArcLengths) as number[] | null;
        return new ObservedEffect([
          ...(typeof result === "number" ? [result] : []),
          Number(target.needsUpdate === true),
          Number(target.needsUpdate === false),
          cache?.length ?? -1,
          ...(cache ?? []),
        ]);
      }
      if (
        spotLights.has(className) &&
        (method === "clone" ||
          (method === "copy" && /^(?:(?:IES)?SpotLight|ProjectorLight)(,|$)/u.test(list.label)))
      ) {
        const { Texture, SpotLight } = ns as typeof import("three");
        type Spot = import("three").SpotLight & { iesMap?: import("three").Texture | null };
        const light = target as unknown as Spot;
        const source = method === "clone" ? light : (args[0] as Spot);
        type Animated = import("three").Object3D & { animations: import("three").AnimationClip[] };
        const map = new Texture();
        const profile = new Texture();
        const existingTarget = light.target;
        const existingShadow = light.shadow;
        if (method === "copy") {
          light.map = profile;
          if (className === "IESSpotLight") light.iesMap = map;
        }
        if (className === "ProjectorLight") Reflect.set(light, "aspect", 0.5);
        if (
          method === "clone"
            ? className === "ProjectorLight"
            : list.label.startsWith("ProjectorLight")
        )
          Reflect.set(source, "aspect", 1.75);
        source.map = map;
        if ("iesMap" in source) source.iesMap = profile;
        source.color.setRGB(0.1, 0.35, 0.7);
        source.intensity = 2.75;
        source.distance = 17;
        source.angle = 0.63;
        source.penumbra = 0.31;
        source.decay = 1.25;
        source.target.position.set(-2, 3, 5);
        source.shadow.bias = 0.125;
        let result = light;
        const { Object3D, AnimationClip } = ns as typeof import("three");
        const clip = new AnimationClip("spin", 1, []);
        for (const [i, root] of [source.target, source.shadow.camera].entries()) {
          const child = new Object3D() as Animated;
          child.position.z = 21 + i;
          child.userData = { nested: { tag: 31 + i } };
          root.userData = { nested: { tag: 41 + i } };
          child.animations = [clip];
          root.add(child);
        }

        const perform = () => {
          result = invoke() as Spot;
          return result;
        };
        const graph =
          method === "clone"
            ? graphCloneEffect(ns, target, perform)
            : objectCopyEffect(ns, target, args, perform);
        const values = [
          ...graph.values,
          Number(result instanceof SpotLight && result.constructor === ns[className]),
          Number(result.type === "SpotLight"),
          Number(result instanceof (ns[className] as Ctor)),
          Number("aspect" in result),
          Number(Reflect.get(result, "aspect") === 1.75),
          Number(Reflect.get(result, "aspect") === undefined),
          Number(result.map === map),
          Number("iesMap" in result),
          Number(result.iesMap === profile),
          Number(result.iesMap === undefined),
          Number(result.color !== source.color),
          result.color.r,
          result.color.g,
          result.color.b,
          result.intensity,
          result.power,
          result.distance,
          result.angle,
          result.penumbra,
          result.decay,
          Number(result.target !== source.target),
          Number(result.target !== existingTarget),
          result.target.position.x,
          result.target.position.y,
          result.target.position.z,
          Number(result.shadow !== source.shadow),
          Number(result.shadow !== existingShadow),
          Number(result.shadow.camera !== source.shadow.camera),
          result.shadow.bias,
        ];
        for (const [original, copied] of [
          [source.target, result.target],
          [source.shadow.camera, result.shadow.camera],
        ] as const) {
          const child = copied.children[0] as Animated | undefined;
          const before = original.children[0] as Animated | undefined;
          values.push(
            copied.children.length,
            Number(child !== before && child?.parent === copied),
            child?.position.z ?? -1,
            Number(copied.userData.nested !== original.userData.nested),
            copied.userData.nested?.tag ?? -1,
            Number(child?.userData.nested !== before?.userData.nested),
            child?.userData.nested?.tag ?? -1,
            Number(child?.animations !== before?.animations && child?.animations[0] === clip),
          );
          if (child?.userData.nested) child.userData.nested.tag = -7;
          if (copied.userData.nested) copied.userData.nested.tag = -9;
          values.push(before?.userData.nested?.tag ?? -1, original.userData.nested?.tag ?? -1);
        }
        result.target.position.x = 19;
        result.shadow.bias = -2;
        result.color.g = 0.75;
        result.map = null;
        if ("iesMap" in result) result.iesMap = null;
        return new ObservedEffect([
          ...values,
          source.target.position.x,
          source.shadow.bias,
          existingTarget.position.x,
          existingShadow.bias,
          source.color.g,
          Number(result.map === null),
          Number(source.map === map),
          Number(result.iesMap === null),
          Number(source.iesMap === profile),
        ]);
      }
      if (
        className === "RectAreaLight" &&
        (method === "clone" || (method === "copy" && list.label.startsWith("RectAreaLight")))
      ) {
        type Area = import("three").RectAreaLight;
        const light = target as unknown as Area;
        const source = method === "clone" ? light : (args[0] as Area);
        const held = light.color;
        source.color.setRGB(0.125, 0.25, 0.5);
        source.intensity = 3;
        source.width = 4.5;
        source.height = 7;
        let result = light;
        const perform = () => {
          result = invoke() as Area;
          return result;
        };
        const graph =
          method === "clone"
            ? graphCloneEffect(ns, target, perform)
            : objectCopyEffect(ns, target, args, perform);
        const values = [
          ...graph.values,
          Number(result.color === held),
          Number(result.color !== source.color),
          result.color.r,
          result.color.g,
          result.color.b,
          result.width,
          result.height,
          result.intensity,
          result.power,
        ];
        result.color.r = 0.75;
        result.width = 2;
        return new ObservedEffect([
          ...values,
          source.color.r,
          source.width,
          source.power,
          result.power,
        ]);
      }
      if (
        method === "clone" &&
        /^(Object3D|Group|BundleGroup|ClippingGroup|Bone)$/u.test(className)
      )
        return graphCloneEffect(ns, target, invoke);
      if (object3D && method === "getObjectByName")
        return lookupEffect(ns, target, list.label, args, invoke, true);
      if (method === "copy" && /^(Object3D|Group|BundleGroup|ClippingGroup|Bone)$/u.test(className))
        return objectCopyEffect(ns, target, args, invoke);
      if (
        method === "copy" &&
        /^(Mesh|Line|LineLoop|LineSegments|Points|QuadMesh|Sprite)$/u.test(className)
      )
        return renderableCopyEffect(ns, className, target, list.label, args, invoke);
      if (object3D && method === "getObjectById")
        // The fixture reads id before measurement. Probe a fresh property on the same receiver.
        return lookupEffect(ns, target, list.label, args, () =>
          measure(() => (fn as Fn).apply(target, args), target, "uuid"),
        );
      if (
        className === "LOD" &&
        (method === "update" ||
          method === "getTransitionProgress" ||
          method === "clone" ||
          (method === "copy" && (args[0] as Obj)?.isLOD === true))
      )
        return transitionEffect(ns, target, method, args, invoke);
      if (className === "LOD" && method === "addLevel")
        return levelEffect(ns, target, args, invoke, "");
      if (object3D && /^(add|remove|clear|removeFromParent|attach)$/u.test(method))
        return hierarchyEffect(ns, method, target, args, invoke);
      const worldQuery = /^getWorld(Position|Quaternion|Scale|Direction)$/u.test(method);
      if (
        object3D &&
        (worldQuery ||
          /^(rotate(OnAxis|OnWorldAxis|[XYZ])|translate(OnAxis|[XYZ])|localToWorld|worldToLocal|applyQuaternion)$/u.test(
            method,
          ))
      ) {
        const node = target as unknown as import("three").Object3D;
        const { Object3D } = ns as typeof import("three");
        const parent = new Object3D();
        parent.position.set(4, -2, 1);
        parent.add(node);
        node.position.set(3, -4, 5);
        node.rotation.set(0.3, -0.4, 0.5);
        node.scale.set(2, 1, 0.5);
        if (rotated)
          args[0] =
            method === "applyQuaternion"
              ? neu(ns, "Quaternion", 0, 0, 0.6, 0.8)
              : neu(ns, "Vector3", 0.6, 0.8, 0);
        if (worldQuery) {
          parent.quaternion.set(0, 0.6, 0, 0.8);
          parent.scale.set(3, 3, 3);
          if (method === "getWorldQuaternion")
            (args[0] as import("three").Quaternion).set(13, -17, 19, 23);
          else (args[0] as import("three").Vector3).set(13, -17, 19);
        }
        const converts = worldQuery || method === "localToWorld" || method === "worldToLocal";
        const result = invoke();
        const { position, rotation, quaternion, scale } = node;
        const argument = args[0] as import("three").Vector3;
        return new ObservedEffect([
          Number(result === (converts ? argument : node)),
          position.x,
          position.y,
          position.z,
          rotation.x,
          rotation.y,
          rotation.z,
          quaternion.x,
          quaternion.y,
          quaternion.z,
          quaternion.w,
          scale.x,
          scale.y,
          scale.z,
          ...Array.from(node.matrix.elements),
          ...Array.from(node.matrixWorld.elements),
          Number(node.matrixWorldNeedsUpdate),
          Number(parent.matrixWorldNeedsUpdate),
          ...Array.from(parent.matrixWorld.elements),
          ...(sample.isCamera
            ? Array.from((node as import("three").Camera).matrixWorldInverse.elements)
            : []),
          ...(typeof argument === "object" ? [argument.x, argument.y, argument.z] : []),
          ...(method === "applyQuaternion" || method === "getWorldQuaternion"
            ? [(args[0] as import("three").Quaternion).w]
            : []),
          ...(worldQuery ? [Number(node.parent === parent), ...parent.matrix.elements] : []),
        ]);
      }
      if (rotated) {
        if (method === "setRotationFromAxisAngle") args[0] = neu(ns, "Vector3", 0, 0, 1);
        else if (method === "setRotationFromQuaternion")
          args[0] = neu(ns, "Quaternion", 0, 0, 0.6, 0.8);
        else if (method === "setRotationFromMatrix")
          (args[0] as { makeRotationZ(angle: number): void }).makeRotationZ(0.6);
        else {
          (target.position as Obj).x = 2;
          (args[0] as { set(...values: number[]): void }).set(
            0,
            -3,
            0,
            1,
            2,
            0,
            0,
            2,
            0,
            0,
            4,
            3,
            0,
            0,
            0,
            1,
          );
        }
      } else if (method === "applyMatrix4" && object3D)
        (args[0] as { makeTranslation(x: number, y: number, z: number): unknown }).makeTranslation(
          1,
          2,
          3,
        );
      if (litNodeClasses.has(className) && method === "setValues") {
        const before = litState(ns, className, target);
        const result = measure(() => (fn as Fn).apply(target, args), target, "version");
        return new ObservedEffect([
          ...before,
          Number(result === undefined),
          ...litState(ns, className, target),
        ]);
      }
      if (sample.isMaterial && (method === "copy" || method === "clone"))
        return materialCopyEffect(
          ns,
          sample,
          target,
          method === "copy" ? (args[0] as Obj) : target,
          () => measure(() => (fn as Fn).apply(target, args), target, "version"),
        );
      if (
        className === "DataArrayTexture" &&
        (method === "addLayerUpdate" || method === "clearLayerUpdates")
      ) {
        const held = target.layerUpdates as Set<number>;
        const version = Number(target.version);
        const source = target.source as Obj;
        const before = Number(source.version);
        held.add(3).add(0);
        held.delete(3);
        const result = measure(() => Reflect.apply(fn, target, args), target, "version");
        const values = [Number(result === undefined), ...layerState(target, held)];
        // Adding the same index twice must not move it past a subsequent insertion.
        held.add(7);
        const repeat = Reflect.apply(fn, target, args);
        values.push(Number(repeat === undefined), ...layerState(target, held));
        held.clear();
        const empty = Reflect.apply(fn, target, args);
        return new ObservedEffect([
          ...values,
          Number(empty === undefined),
          ...layerState(target, held),
          Number(target.version) - version,
          Number(source.version) - before,
        ]);
      }
      if (sample.isTexture && method === "copy") {
        const source = args[0] as Obj;
        const incoming = source.source as Obj;
        const previous = target.source as Obj;
        const offset = target.offset as Obj;
        source.name = "source";
        (source.offset as Obj).x = 0.625;
        const prior = [Number(incoming.version), Number(target.version)];
        const result = measure(() => Reflect.apply(fn, target, args), target, "version") as Obj;
        const adopted = target.source as Obj;
        const values = [
          ...prior,
          Number(result === target),
          Number(result.name === source.name),
          Number(target.source === incoming),
          Number(adopted === previous),
          Number(source.source === incoming),
          Number(target.offset === offset),
          Number(target.offset === source.offset),
          Number(offset.x),
          Number(target.version),
          Number(incoming.version),
          Number(adopted.version),
          Number(target.type === source.type),
          Number(target.format === source.format),
          Number(target.flipY === source.flipY),
        ];
        if ("wrapR" in sample) values.push(Number(target.wrapR === source.wrapR));
        if ("compareFunction" in sample)
          values.push(Number(target.compareFunction === source.compareFunction));
        return new ObservedEffect(values);
      }
      if (sample.isTexture && method === "clone") {
        target.name = "storage source";
        target.needsUpdate = true;
        target.needsUpdate = true;
        (target.offset as Obj).x = 0.25;
        const source = target.source as Obj;
        if (className === "DepthTexture") {
          source.dataReady = false;
          target.compareFunction = 518;
        }
        const layers =
          className === "DataArrayTexture" ? (target.layerUpdates as Set<number>) : null;
        layers?.add(2).add(0);
        if (className === "DataArrayTexture") target.wrapR = 1002; // MirroredRepeatWrapping
        const before = source.version as number;
        const copy = measure(() => (fn as Fn).apply(target, args), target, "version") as Obj;
        const layerValues: number[] = [];
        if (layers) {
          const fresh = copy.layerUpdates as Set<number>;
          layerValues.push(Number(fresh !== layers), ...layerState(copy, fresh));
          fresh.add(1);
          layerValues.push(...layerState(target, layers), ...layerState(copy, fresh));
        }
        const comparison = [];
        if (className === "DepthTexture") {
          comparison.push(Number(copy.compareFunction === 518));
          target.compareFunction = null;
          comparison.push(
            Number(target.compareFunction === null),
            Number(copy.compareFunction === 518),
          );
        }
        const offset = copy.offset as { x: number };
        const x = offset.x;
        offset.x = 0.75;
        return new ObservedEffect([
          Number(copy !== target),
          Number(Object.getPrototypeOf(copy) === Object.getPrototypeOf(target)),
          ...(className === "Data3DTexture"
            ? [
                (copy.image as Obj).width as number,
                (copy.image as Obj).height as number,
                (copy.image as Obj).depth as number,
              ]
            : []),
          ...comparison,
          ...layerValues,
          Number(copy.isStorageTexture === true),
          Number(copy.name === target.name),
          target.version as number,
          copy.version as number,
          Number(copy.source != null && copy.source === target.source),
          Number(source === target.source),
          (source.version as number) - before,
          (copy.source as Obj).version as number,
          Number(source.dataReady === false),
          Number((copy.source as Obj).dataReady === true),
          Number(copy.offset !== target.offset),
          x,
          offset.x,
          (target.offset as Obj).x as number,
          copy.magFilter as number,
          copy.minFilter as number,
          className === "Storage3DTexture" ||
          className === "Data3DTexture" ||
          className === "DataArrayTexture"
            ? (copy.wrapR as number)
            : Number(copy.wrapR === undefined),
        ]);
      }
      if (
        sample.isBufferAttribute &&
        /^(copyArray|copyAt|getComponent|set|set(Component|[XYZW]|XY|XYZ|XYZW))$/u.test(method)
      ) {
        const attribute = target as unknown as import("three").BufferAttribute;
        const array = attribute.array;
        for (let i = 0; i < array.length; i++) array[i] = i + 7;
        const bulk =
          method === "copyArray" || method === "set" ? (args[0] as ArrayLike<number>) : undefined;
        const source =
          method === "copyAt" ? (args[1] as import("three").BufferAttribute) : undefined;
        const input = source?.array;
        if (input) for (let i = 0; i < input.length; i++) input[i] = i + 31;
        const prior = source?.version;
        const version = attribute.version;
        const result = measure(() => (fn as Fn).apply(target, args), target, "version");
        // Snapshot the held view before a getter can refresh it.
        const held = Array.from(array);
        const sourceHeld = input ? Array.from(input) : [];
        const tag = Object.prototype.toString.call(array);
        const bulkValues = bulk ? Array.from(bulk) : [];
        const current = attribute.array;
        const read = method === "getComponent";
        if (read && result !== undefined && typeof result !== "number") return result;
        return new ObservedEffect([
          ...(read
            ? [Number(result === undefined), Number(result ?? 0)]
            : [Number(result === target)]),
          Number(current === array),
          ...(bulk ? [bulkValues.length, ...bulkValues] : []),
          tag.length,
          ...Array.from(tag, (c) => c.charCodeAt(0)),
          ...(source && input
            ? [
                Number(source.array === input),
                Number(source.version === prior),
                ...sourceHeld,
                ...source.array,
              ]
            : []),
          held.length,
          ...held,
          attribute.version - version,
          current.length,
          ...current,
        ]);
      }
      if (
        (sample.isBufferAttribute || sample.isTexture) &&
        (method === "addUpdateRange" || method === "clearUpdateRanges")
      ) {
        const attribute = target as {
          version: number;
          updateRanges: { start: number; count: number }[];
          addUpdateRange(start: number, count: number): void;
        };
        const ranges = attribute.updateRanges;
        attribute.addUpdateRange(5, 2);
        const first = ranges[0];
        const version = attribute.version;
        const answer = measure(() => (fn as Fn).apply(target, args), target, "version");
        if (answer !== undefined) return answer;
        return new ObservedEffect([
          attribute.version - version,
          ranges.length,
          Number(!sample.isTexture || ranges[0] === first),
          Number(ranges === attribute.updateRanges),
          ranges.length,
          ...ranges.flatMap(({ start, count }) => [start, count]),
        ]);
      }
      if (
        (className === "PerspectiveCamera" || className === "OrthographicCamera") &&
        /^(setViewOffset|clearViewOffset|updateProjectionMatrix|setFocalLength)$/u.test(method)
      ) {
        const camera = target as unknown as import("three").PerspectiveCamera;
        if (method === "updateProjectionMatrix") camera.zoom = 1.7;
        if (seedView) camera.setViewOffset(800, 600, 37, 29, 410, 325);
        const held = target.view;
        if (seedView && method === "updateProjectionMatrix") (held as Obj).offsetX = 73;
        const answer = invoke();
        return answer === undefined ? cameraEffect(target, held) : answer;
      }
      if (sample.isTexture && method === "updateMatrix") {
        const texture = target as unknown as import("three").Texture;
        const held = texture.matrix;
        const elements = held.elements;
        texture.offset.x = 0.25;
        texture.offset.y = -0.4;
        texture.repeat.x = 2;
        texture.repeat.y = 3;
        texture.center.x = 0.2;
        texture.center.y = 0.7;
        texture.rotation = 0.65;
        const version = texture.version;
        const result = measure(() => (fn as Fn).apply(target, args), target, "version");
        if (result !== undefined) return result;
        const immediate = Array.from(elements);
        return new ObservedEffect([
          ...immediate,
          Number(held === texture.matrix),
          Number(elements === held.elements),
          texture.version - version,
          ...Array.from(elements),
          ...Array.from(texture.matrix.elements),
        ]);
      }
      if (
        method === "setSize" &&
        (className === "CubeRenderTarget" || className === "RenderTarget3D")
      ) {
        const rt = target as unknown as import("three").RenderTarget & {
          depth: number;
          viewport: import("three").Vector4;
          scissor: import("three").Vector4;
          texture: import("three").Texture & { image: unknown; isArrayTexture: boolean };
        };
        const { texture, viewport, scissor } = rt;
        const { source, version } = texture;
        const sourceVersion = source.version;
        const cube = className === "CubeRenderTarget";
        type Image = { width: number; height: number; depth: number };
        const images = cube ? (texture as unknown as { images: Image[] }).images : null;
        const image = (images ? images[0] : texture.image) as Image;
        const values: number[] = [];
        const events: { target: unknown }[] = [];
        let disposedTextures = 0;
        const observe = () => {
          values.push(
            rt.width,
            rt.height,
            rt.depth,
            Number(texture === rt.texture),
            Number(texture.source === source),
            Number(texture.image === (images ?? image)),
            Number(!images || (images.length === 6 && images.every((face) => face === image))),
            image.width,
            image.height,
            image.depth,
            Number(texture.isArrayTexture),
            texture.version - version,
            source.version - sourceVersion,
            Number(viewport === rt.viewport),
            Number(scissor === rt.scissor),
            viewport.x,
            viewport.y,
            viewport.z,
            viewport.w,
            scissor.x,
            scissor.y,
            scissor.z,
            scissor.w,
            events.length,
            disposedTextures,
          );
        };
        texture.addEventListener("dispose", () => {
          disposedTextures++;
        });
        rt.addEventListener("dispose", function (this: unknown, event) {
          events.push(event);
          values.push(Number(this === rt), Number(event.target === rt));
          observe();
        });
        const resize = () => (fn as Fn).apply(target, args);
        viewport.set(3, 4, 5, 6);
        scissor.set(7, 8, 9, 10);
        const result = measure(resize, target, "width");
        values.push(Number(result === undefined));
        observe();
        // Even an unchanged extent restores both rectangles without another disposal.
        viewport.set(3, 4, 5, 6);
        scissor.set(7, 8, 9, 10);
        values.push(Number(resize() === undefined));
        observe();
        if (args.length === 2) {
          rt.setSize(3, 3, 2);
          observe();
          resize();
          observe();
        }
        return new ObservedEffect([...values, ...events.map((e) => Number(e.target === null))]);
      }
      if (
        method === "setSize" &&
        (className === "StorageTexture" || className === "Storage3DTexture")
      ) {
        const texture = target as unknown as StorageProbe;
        const { image, source } = texture;
        // A resize retires the GPU copy but cannot reset or advance either public version.
        texture.needsUpdate = true;
        const snapshot = () => storageSize(texture, image, source);
        const values = snapshot();
        const events: { target: unknown }[] = [];
        function listener(this: unknown, event: { type: string; target: unknown }) {
          events.push(event);
          values.push(
            Number(this === texture),
            Number(event.target === texture),
            Number(event.type === "dispose"),
            ...snapshot(),
          );
        }
        texture.addEventListener("dispose", listener);
        const resize = () => (fn as Fn).apply(target, args);
        const result = measure(resize, target, "version");
        values.push(Number(result === undefined), events.length, ...snapshot());
        // Same dimensions on the next call must keep the allocation and dispatch nothing.
        const repeat = resize();
        texture.removeEventListener("dispose", listener);
        return new ObservedEffect([
          ...values,
          Number(repeat === undefined),
          events.length,
          ...events.map((event) => Number(event.target === null)),
          ...snapshot(),
        ]);
      }
      if (
        method === "dispose" &&
        (object3D ||
          sample.isBufferGeometry ||
          sample.isBufferAttribute ||
          className === "ReadbackBuffer" ||
          className === "CubeRenderTarget" ||
          className === "RenderTarget3D")
      )
        return disposalEffect(
          ns,
          className,
          sample,
          target,
          sample.isBufferAttribute
            ? () => measure(() => (fn as Fn).apply(target, args), target, "version")
            : invoke,
        );
      if ((sample.isMaterial || sample.isTexture) && method === "dispose") {
        const resource = target as unknown as import("three").Material | import("three").Texture;
        const texture = sample.isTexture ? (target as unknown as import("three").Texture) : null;
        const source = texture?.source;
        const sourceVersion = source?.version ?? 0;
        resource.name = "still usable";
        const before = resource.version;
        const events: { target: unknown }[] = [];
        const observations: number[] = [];
        const observeTexture = () => {
          if (texture && source)
            observations.push(
              Number(texture.source === source),
              source.version - sourceVersion,
              texture.version - before,
            );
        };
        function listener(this: unknown, event: { type: string; target: unknown }) {
          observeTexture();
          events.push(event);
          observations.push(
            Number(this === resource),
            Number(event.target === resource),
            Number(event.type === "dispose"),
          );
        }
        resource.addEventListener("dispose", listener);
        resource.addEventListener("dispose", listener);
        const answer = texture
          ? measure(() => (fn as Fn).apply(target, args), target, "version")
          : invoke();
        observeTexture();
        const firstCount = events.length;
        const retained = resource.hasEventListener("dispose", listener);
        const repeat = resource.dispose();
        observeTexture();
        resource.removeEventListener("dispose", listener);
        if (answer !== undefined) return answer;
        return new ObservedEffect([
          firstCount,
          Number(retained),
          Number(repeat === undefined),
          Number(events[0] !== events[1]),
          events.length,
          ...observations,
          ...events.map((event) => Number(event.target === null)),
          resource.version - before,
          Number(resource.name === "still usable"),
          Number(resource.hasEventListener("dispose", listener)),
        ]);
      }
      if (object3D && method === "updateWorldMatrix") {
        const { Object3D } = ns as typeof import("three");
        const parent = new Object3D();
        const child = new Object3D();
        const node = target as unknown as import("three").Object3D;
        parent.add(node);
        node.add(child);
        parent.position.x = 2;
        node.position.y = 3;
        child.position.z = 4;
        const result = invoke();
        if (typeof result !== "boolean") return result;
        return new ObservedEffect([
          Number(result),
          ...[parent, node, child].flatMap((o) => [
            Number(o.matrixWorldNeedsUpdate),
            ...Array.from(o.matrixWorld.elements),
          ]),
        ]);
      }
      if (
        sample.isBufferGeometry &&
        /^(rotate[XYZ]|translate|scale|center|applyMatrix4)$/u.test(method)
      ) {
        if (method === "applyMatrix4")
          (args[0] as import("three").Matrix4).makeTranslation(2, 3, 4);
        return geometryTransform(ns, target, invoke);
      }
      if (geometry) {
        const buffer = target as unknown as import("three").BufferGeometry;
        const normal = buffer.getAttribute("normal") as import("three").BufferAttribute | undefined;
        if (method === "normalizeNormals" || method === "computeVertexNormals") {
          if (normal && normal.count > 0) normal.setXYZ(0, 3, 4, 0);
        }
        const version = normal?.version ?? 0;
        const answer = invoke();
        return answer === undefined ? geometryEffect(method, buffer, normal, version) : answer;
      }
      const answer = invoke();
      return answer === undefined ? observedEffect(method, target, object3D) : answer;
    },
  };
}

export function methodCases(
  classes: Map<string, ICatalogClass>,
  className: string,
  typedAs: readonly string[],
  sample: Obj,
  untyped: string[],
  ungenerated: string[],
): ICase[] {
  const cases = new Map<string, ICase>();
  for (const method of prototypeMethods(sample)) {
    if (method === "updateMorphTargets" && (sample.isMesh || sample.isPoints || sample.isLine)) {
      const id = `${className}.updateMorphTargets()`;
      cases.set(id, {
        id,
        owner: className,
        run(ns, measure) {
          const target = receiver(ns, className);
          const mesh = target as unknown as import("three").Mesh;
          const { Float32BufferAttribute, BufferGeometry } = ns as typeof import("three");
          mesh.geometry = new BufferGeometry();
          mesh.geometry.morphAttributes.position = [
            new Float32BufferAttribute(new Float32Array([0, 1, 2]), 3),
            new Float32BufferAttribute(new Float32Array([1, 0, 3]), 3),
          ];
          const initial: number[] = [];
          if (className === "InstancedMesh") {
            const { MeshBasicMaterial } = ns as typeof import("three");
            const instance = neu(ns, "InstancedMesh", mesh.geometry, new MeshBasicMaterial(), 1);
            initial.push(
              Number(instance.morphTargetInfluences === undefined),
              Number(instance.morphTargetDictionary === undefined),
            );
            (instance.updateMorphTargets as Fn).call(instance);
            initial.push(
              Number(instance.morphTargetInfluences === undefined),
              Number(instance.morphTargetDictionary === undefined),
            );
          }
          mesh.morphTargetInfluences = [0.5];
          mesh.morphTargetDictionary = { prior: 0 };
          const weights = mesh.morphTargetInfluences;
          const names = mesh.morphTargetDictionary;
          const result = measure(() => mesh.updateMorphTargets(), target, "type");
          weights[0] = 0.25;
          names.prior = 7;
          const current = mesh.morphTargetDictionary;
          return new ObservedEffect([
            Number(result === undefined),
            ...initial,
            mesh.morphTargetInfluences.length,
            ...mesh.morphTargetInfluences,
            Number(current === names),
            current.prior ?? -1,
            current["0"] ?? -1,
            current["1"] ?? -1,
          ]);
        },
      });
      continue;
    }
    if (className === "Sprite" && method === "raycast") {
      for (const hit of [true, false]) {
        const id = `Sprite.raycast(Raycaster, hits) [modelView ${hit ? "hit" : "miss"}]`;
        cases.set(id, {
          id,
          owner: className,
          run(ns, measure) {
            const { Raycaster, PerspectiveCamera, Vector3 } = ns as typeof import("three");
            const camera = new PerspectiveCamera();
            camera.position.set(1, 2, 7);
            camera.updateMatrixWorld(true);
            const sprite = receiver(ns, className) as unknown as import("three").Sprite & {
              raycast(ray: import("three").Raycaster, hits: import("three").Intersection[]): void;
            };
            sprite.position.set(hit ? 1 : 10, 2, -3);
            sprite.scale.set(2, 3, 1);
            sprite.updateMatrixWorld(true);
            const held = sprite.modelViewMatrix;
            const initial = Array.from(held.elements);
            held.makeTranslation(31, -2, 11);
            const ray = new Raycaster(new Vector3(1, 2, 7), new Vector3(0, 0, -1));
            ray.camera = camera;
            const hits: import("three").Intersection[] = [];
            const result = measure(() => sprite.raycast(ray, hits), sprite as unknown as Obj);
            return new ObservedEffect([
              ...initial,
              ...held.elements,
              Number(held === sprite.modelViewMatrix),
              Number(held !== sprite.matrixWorld),
              Number(result === undefined),
              hits.length,
              Number(hits[0]?.object === sprite),
              hits[0]?.distance ?? -1,
              ...sprite.matrixWorld.elements,
              ...camera.matrixWorldInverse.elements,
            ]);
          },
        });
      }
      continue;
    }
    if (SKIP_METHOD.test(method) && !(className === "Skeleton" && method === "init")) {
      ungenerated.push(`method ${className}.${method}`);
      continue;
    }
    if (className === "Skeleton" && method === "dispose") {
      for (const textured of [false, true]) {
        const test = skeletonDisposal(textured);
        cases.set(test.id, test);
      }
      continue;
    }
    if (method === "dispatchEvent") {
      const id = `${className}.dispatchEvent({ type: 'a' })`;
      cases.set(id, {
        id,
        owner: className,
        run: (ns, measure) => eventEffect(receiver(ns, className), "a", method, measure),
      });
      continue;
    }
    if (className === "Raycaster" && method === "intersectObjects") {
      const live = methodCase(
        className,
        method,
        {
          label: "root.children, true",
          make(ns) {
            const { Object3D, Mesh, BoxGeometry, MeshBasicMaterial } = ns as typeof import("three");
            const root = new Object3D();
            const held = root.children;
            root.add(new Object3D());
            root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
            return [held, true];
          },
        },
        sample,
      );
      cases.set(live.id, live);
      for (const recursive of [true, false]) {
        const test = methodCase(
          className,
          method,
          {
            label: `[Object3D, Mesh], ${recursive}, seeded target`,
            make(ns) {
              const three = ns as typeof import("three");
              const { Object3D, Mesh, BoxGeometry, MeshBasicMaterial } = three;
              return [
                [new Object3D(), new Mesh(new BoxGeometry(), new MeshBasicMaterial())],
                recursive,
                seededHits.make(ns),
              ];
            },
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (spotLights.has(className) && method === "copy") {
      for (const kind of spotLights) {
        if (!classes.has(kind)) continue;
        for (const recursive of [undefined, true, false]) {
          const test = methodCase(
            className,
            method,
            {
              label: recursive === undefined ? kind : `${kind}, ${recursive}`,
              make(ns) {
                const source = receiver(ns, kind);
                return recursive === undefined ? [source] : [source, recursive];
              },
            },
            sample,
          );
          cases.set(test.id, test);
        }
      }
    }
    if (className === "RectAreaLight" && method === "copy") {
      // Keep the inherited Object3D variants and add the concrete light signature.
      for (const recursive of [undefined, true, false]) {
        const test = methodCase(
          className,
          method,
          {
            label: recursive === undefined ? "RectAreaLight" : `RectAreaLight, ${recursive}`,
            make(ns) {
              const source = receiver(ns, className);
              return recursive === undefined ? [source] : [source, recursive];
            },
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (sample.isObject3D && method === "getObjectById") {
      for (const label of ["self.id", "child.id", "hiddenLeaf.id", "detached.id", "parent.id"]) {
        const test = methodCase(className, method, { label, make: () => [] }, sample);
        cases.set(test.id, test);
      }
    }
    if (className === "LOD" && (method === "removeLevel" || method === "getObjectForDistance")) {
      const id =
        method === "removeLevel"
          ? "LOD.removeLevel(4) [listener]"
          : "LOD.getObjectForDistance(6) [edited level]";
      cases.set(id, {
        id,
        owner: className,
        run(ns, measure) {
          const { Object3D, LOD } = ns as typeof import("three");
          const lod = new LOD();
          const near = new Object3D();
          const far = new Object3D();
          lod.addLevel(near, 0);
          lod.addLevel(far, 4);
          const held = lod.levels;
          const entry = held[1];
          if (!entry) throw Error("missing level");
          if (method === "removeLevel") {
            const events: number[] = [];
            lod.addEventListener("childremoved", () => {
              events.push(held.length, Number(lod.getObjectForDistance(9) === near));
            });
            const ok = measure(() => lod.removeLevel(4), lod as unknown as Obj);
            return new ObservedEffect([
              Number(ok === true),
              ...events,
              held.length,
              Number(far.parent === null),
            ]);
          }
          entry.distance = 8;
          const selected = measure(() => lod.getObjectForDistance(6), lod as unknown as Obj);
          entry.hysteresis = 0.5;
          const after = lod.getObjectForDistance(6);
          const replacement = new Object3D();
          entry.object = replacement;
          return new ObservedEffect([
            Number(selected === near),
            Number(after === far),
            Number(lod.getObjectForDistance(6) === replacement),
            Number(lod.levels[1] === entry),
            entry.distance,
            entry.hysteresis,
          ]);
        },
      });
    }
    if (className === "LOD" && method === "addLevel") {
      for (const [label, values, scenario] of [
        ["-1, 0.25", [-1, 0.25], ""],
        ["undefined, 0.25", [undefined, 0.25], ""],
        ["1, undefined", [1, undefined], ""],
        ["1, 0.25", [1, 0.25], "repeated object"],
        ["0, 0.25", [0, 0.25], "retained levels"],
      ] as const) {
        const id = `LOD.addLevel(Object3D, ${label})${scenario ? ` [${scenario}]` : ""}`;
        cases.set(id, {
          id,
          owner: className,
          run(ns, measure) {
            const target = receiver(ns, className);
            const args = [receiver(ns, "Object3D"), ...values];
            return levelEffect(
              ns,
              target,
              args,
              () => measure(() => (target.addLevel as Fn).apply(target, args), target),
              scenario,
            );
          },
        });
      }
    }
    if (className === "Uint8ClampedBufferAttribute") {
      // setComponent crosses the ABI. setX and setXYZ can also write a retained view directly.
      for (const value of [-1, 3.5, 258, Number.NaN, Number.POSITIVE_INFINITY]) {
        const args =
          method === "setX"
            ? [1, value]
            : method === "setComponent"
              ? [1, 0, value]
              : method === "setXYZ"
                ? [1, value, 2.5, 3.5]
                : null;
        if (!args) break;
        const test = methodCase(
          className,
          method,
          { label: args.join(", "), make: () => [...args] },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (className === "Data3DTexture" && method === "clone") {
      const sized = methodCase(
        className,
        method,
        { label: "", make: () => [] },
        sample,
        false,
        false,
        true,
      );
      cases.set(sized.id, sized);
    }
    // Include a nontrivial range even when the previous catalog lacks the typed method.
    if (sample.isBufferGeometry && method === "toNonIndexed") {
      for (const label of ["relative", "flat"]) {
        const test = methodCase(className, method, { label, make: () => [] }, sample);
        const id = `${className}.toNonIndexed() [${label}]`;
        cases.set(id, { ...test, id });
      }
    }
    if (
      className === "Matrix4" &&
      (method === "makePerspective" || method === "makeOrthographic")
    ) {
      // All one-argument variations of six ones leave at least one zero denominator.
      const args = [-3, 4, 2, -5, 0.25, 100];
      const test = methodCase(
        className,
        method,
        { label: args.join(", "), make: () => args.slice() },
        sample,
      );
      cases.set(test.id, test);
    }
    if (className === "DataArrayTexture" && method === "addLayerUpdate") {
      for (const index of [2, -1, 1.5]) {
        const test = methodCase(
          className,
          method,
          { label: String(index), make: () => [index] },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (sample.isTexture && method === "addUpdateRange") {
      const test = methodCase(className, method, { label: "3, 7", make: () => [3, 7] }, sample);
      cases.set(test.id, test);
    }
    if (sample.isBufferGeometry && method === "setIndex") {
      // The fixed primitive restart index 65535 requires a wider attribute in r188.
      for (const values of [[], [1, 65534, 2], [1, 65535, 2]]) {
        const list = { label: `[${values.join(", ")}]`, make: () => [values.slice()] };
        const test = methodCase(className, method, list, sample);
        cases.set(test.id, test);
      }
      // Typed views are valid through BufferAttribute. Bare typed arrays are outside the signature.
      for (const Type of [Uint16Array, Uint32Array]) {
        const test = methodCase(
          className,
          method,
          {
            label: `BufferAttribute(${Type.name}.subarray)`,
            make(ns) {
              const view = new Type([99, 0, 2, 1, 88]).subarray(1, 4);
              return [neu(ns, "BufferAttribute", view, 1)];
            },
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    // No typed overload: a method upstream declares with no parameters is still called bare.
    const overloads =
      firstOf(typedAs, (name) => overloadsOf(classes, name, method)) ??
      ((sample[method] as Fn).length === 0 ? [[]] : null);
    if (overloads === null) {
      untyped.push(`${className}.${method}`);
      continue;
    }
    let signatures = overloads;
    if ((className === "Path" || className === "Shape") && /^(abs)?(arc|ellipse)$/u.test(method)) {
      // r188 Path.d.ts allows shorter calls than the catalog. Relative centers are added
      // to currentPoint before EllipseCurve applies defaults, so missing coordinates are NaN.
      const absolute = method.startsWith("abs");
      signatures = overloads.map((parameters) =>
        parameters.map((parameter) => ({ ...parameter, optional: true })),
      );
      // Starting exactly at (4,-2) must not insert a zero-length join.
      const center = absolute ? [3, -2] : [-1, 0];
      const radii = method.endsWith("arc") ? [1] : [1, 2];
      const args = [...center, ...radii, 0, 2.2, true];
      const joined = methodCase(
        className,
        method,
        {
          label: args.join(", "),
          make: () => [...args],
        },
        sample,
      );
      cases.set(joined.id, joined);
      const full = method.endsWith("arc") ? args : [...args, 0.25];
      for (const index of full.keys()) {
        const skipped = full.map((value, i) => (index === i ? undefined : value));
        const test = methodCase(
          className,
          method,
          {
            label: skipped.map(String).join(", "),
            make: () => [...skipped],
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (
      (className === "Float16BufferAttribute" || className === "BufferAttribute") &&
      method === "copy"
    ) {
      const half = methodCase(
        className,
        method,
        {
          label: "Float16BufferAttribute",
          make: (ns) => [receiver(ns, "Float16BufferAttribute")],
        },
        sample,
      );
      cases.set(half.id, half);
    }
    for (const parameters of signatures)
      for (const list of typedLists(`${className}.${method}`, parameters, ungenerated)) {
        if (
          typeof sample.getLengths === "function" &&
          CURVE_SAMPLE.test(method) &&
          /^1(, Vector[23])?$/u.test(list.label)
        ) {
          const input = /s$/u.test(method) ? 4 : 0.375;
          const seeded = methodCase(
            className,
            method,
            {
              label: String(input) + list.label.slice(1),
              make: (ns) => [input, ...list.make(ns).slice(1)],
            },
            sample,
            false,
            false,
            true,
          );
          cases.set(seeded.id, seeded);
        }
        if (sample.isBufferGeometry && method === "computeTangents" && !list.label) {
          for (const shape of ["default", "grouped", "resize", "unindexed"] as const) {
            if (className !== "BufferGeometry" && (shape === "resize" || shape === "unindexed"))
              continue;
            const test = tangentCase(className, shape);
            cases.set(test.id, test);
          }
          continue;
        }
        if (
          method === "computeLineDistances" &&
          !list.label &&
          /^(Line|LineSegments|LineLoop)$/u.test(className)
        ) {
          for (const shape of ["default", "strip", "empty", "odd"] as const) {
            const test = lineCase(className, shape);
            cases.set(test.id, test);
          }
          continue;
        }
        if (
          className === "BatchedMesh" &&
          (method === "computeBoundingBox" || method === "computeBoundingSphere") &&
          !list.label
        ) {
          for (const populated of [false, true]) {
            const bounds = batchBounds(method, populated);
            cases.set(bounds.id, bounds);
          }
          continue;
        }
        if (className === "BufferGeometry" && method === "computeBoundingSphere" && !list.label) {
          for (const relative of [false, true]) {
            const id = `BufferGeometry.computeBoundingSphere() [${relative ? "relative" : "absolute"} morph]`;
            cases.set(id, {
              id,
              owner: className,
              run: (ns, measure) => {
                const { BufferGeometry, Float32BufferAttribute } = ns as typeof import("three");
                const buffer = new BufferGeometry();
                buffer.setAttribute(
                  "position",
                  new Float32BufferAttribute(new Float32Array([0, 2, 0, 2, 0, 0]), 3),
                );
                buffer.morphAttributes.position = [
                  new Float32BufferAttribute(new Float32Array([0, 1, 0, 10, 4, 0]), 3),
                ];
                buffer.morphTargetsRelative = relative;
                const result = measure(() => buffer.computeBoundingSphere());
                return result === undefined ? geometryEffect(method, buffer) : result;
              },
            });
          }
        }
        if (
          (className === "PerspectiveCamera" || className === "OrthographicCamera") &&
          (method === "setViewOffset" ||
            method === "clearViewOffset" ||
            method === "updateProjectionMatrix")
        ) {
          const seeded = methodCase(className, method, list, sample, false, true);
          cases.set(seeded.id, seeded);
        }
        if (
          className === "Skeleton" &&
          /^(init|pose|calculateInverses|update)$/u.test(method) &&
          !list.label
        ) {
          for (const populated of [false, true]) {
            const test = skeletonCase(method, populated);
            cases.set(test.id, test);
          }
          continue;
        }
        if (
          (mathResult(className, method) &&
            (!list.label ||
              className === "Spherical" ||
              className === "Cylindrical" ||
              /^(Matrix|Vector|Quaternion|Euler|\{x|PerspectiveCamera|OrthographicCamera)/u.test(
                list.label,
              ) ||
              /^(divideScalar|fromBufferAttribute|setComponent|scale|rotate|translate|multiplyScalar|toArray|transposeIntoArray)$/u.test(
                method,
              ))) ||
          vectorMutation(className, method) ||
          (className === "SplineCurve" && method === "updateArcLengths") ||
          (typeof sample.getCurveLengths === "function" &&
            (method === "getLength" || method === "updateArcLengths"))
        ) {
          const seeded = methodCase(className, method, list, sample, false, false, true);
          if (
            vectorMutation(className, method) &&
            (method === "lerpVectors" || method === "lerp") &&
            list.label.endsWith(", 1")
          ) {
            const interior = methodCase(
              className,
              method,
              {
                label: `${list.label.slice(0, -1)}0.25`,
                make: (ns) => [...list.make(ns).slice(0, -1), 0.25],
              },
              sample,
              false,
              false,
              true,
            );
            cases.set(interior.id, interior);
          }
          cases.set(seeded.id, seeded);
        }
        if (
          sample.isBufferAttribute &&
          (method === "copyArray" || method === "set") &&
          list.label.startsWith("number[16]")
        ) {
          if (list.label === "number[16]") {
            const view = methodCase(
              className,
              method,
              {
                label: "DataView",
                make: () => [new DataView(new ArrayBuffer(8))],
              },
              sample,
            );
            cases.set(view.id, view);
            // Keep the original refused inputs. Separately compare failure type and atomicity.
            const id = `${className}.${method}(oversized) [RangeError]`;
            cases.set(id, {
              id,
              owner: className,
              run(ns, measure) {
                const dest = receiver(ns, className) as unknown as import("three").BufferAttribute;
                const held = dest.array;
                held.fill(23);
                const version = dest.version;
                const large = new Float32Array(held.length + 1).fill(88);
                let range = false;
                try {
                  measure(
                    () => (method === "set" ? dest.set(large) : dest.copyArray(large)),
                    dest as unknown as Obj,
                    "version",
                  );
                } catch (error) {
                  if (!(error instanceof RangeError)) throw error;
                  range = true;
                }
                const beforeRead = Array.from(held);
                return new ObservedEffect([
                  Number(range),
                  ...beforeRead,
                  Number(held === dest.array),
                  dest.version - version,
                  ...dest.array,
                ]);
              },
            });
          }
          const short = methodCase(
            className,
            method,
            {
              label: list.label.replace("number[16]", "number[3]"),
              make: (ns) => [[1.5, -2, 260], ...list.make(ns).slice(1)],
            },
            sample,
          );
          cases.set(short.id, short);
          const record = methodCase(
            className,
            method,
            {
              label: list.label.replace("number[16]", "ArrayLike"),
              make: (ns) => [{ 0: 7, 1: 8, length: 2 }, ...list.make(ns).slice(1)],
            },
            sample,
          );
          cases.set(record.id, record);
          if (method === "set" && list.label === "number[16]") {
            const omitted = methodCase(
              className,
              method,
              {
                label: "number[3], undefined",
                make: () => [[1.5, -2, 260], undefined],
              },
              sample,
            );
            cases.set(omitted.id, omitted);
          }
          if (className === "Float16BufferAttribute" && list.label === "number[16]") {
            const midpoint = methodCase(
              className,
              method,
              {
                label: "number[1] near half midpoint",
                make: () => [[1 + 2 ** -11 + 2 ** -25]],
              },
              sample,
            );
            cases.set(midpoint.id, midpoint);
          }
          if (method === "copyArray") {
            const typed = methodCase(
              className,
              method,
              {
                label: shortView.label,
                make: (ns) => [shortView.make(ns)],
              },
              sample,
            );
            cases.set(typed.id, typed);
          }
        }
        const one = methodCase(className, method, list, sample);
        if (!cases.has(one.id)) cases.set(one.id, one);
        if (one.id === "RenderTarget3D.clone()" || one.id === "CubeRenderTarget.clone()") {
          const id = `${one.id} [two attachments]`;
          cases.set(id, {
            id,
            owner: className,
            run(ns, measure) {
              const cube = className === "CubeRenderTarget";
              const options = { count: 2 };
              const target = cube
                ? neu(ns, className, 4, options)
                : neu(ns, className, 4, 3, 2, options);
              type Target = ObservedLayer;
              const src = target as unknown as Target;
              const extra = src.textures[1];
              if (!extra) return new ObservedEffect([src.textures.length]);
              extra.magFilter = 1003;
              const version = extra.source.version;
              const copy = measure(() => src.clone(), target, "width") as Target;
              const next = copy.textures[1];
              if (!next) return new ObservedEffect([src.textures.length, copy.textures.length]);
              type Image = { width: number; height: number; depth: number; data?: unknown };
              const original = extra.image as Image;
              const image = next.image as Image;
              const values = [
                src.textures.length,
                copy.textures.length,
                Number(extra !== src.texture),
                Number(next !== copy.texture),
                Number(extra !== next),
                Number(extra.constructor === next.constructor),
                Number(extra.constructor === src.texture.constructor),
                Number(Reflect.get(extra, "isData3DTexture") === true),
                Number(Reflect.get(next, "isData3DTexture") === true),
                Number(Reflect.get(extra, "isRenderTargetTexture") === true),
                Number(Reflect.get(next, "isRenderTargetTexture") === true),
                Number(Reflect.get(extra, "renderTarget") === src),
                Number(Reflect.get(next, "renderTarget") === copy),
                Number(extra.source !== next.source),
                Number(image !== original),
                Number(extra.source.data === original),
                Number(next.source.data === image),
                Number(image.data === null),
                image.width,
                image.height,
                image.depth,
                extra.source.version - version,
                next.source.version,
                next.version,
                next.magFilter,
              ];
              next.magFilter = 1006;
              copy.setSize(7, 5, 3);
              return new ObservedEffect([
                ...values,
                extra.magFilter,
                next.magFilter,
                Number(next === copy.textures[1]),
                Number(image === next.image),
                image.width,
                image.height,
                image.depth,
                original.width,
                original.height,
                original.depth,
                Number(Reflect.get(next, "isArrayTexture") === true),
              ]);
            },
          });
        }
        if (one.id === "Object3D.copy(Object3D, true)") {
          const id = `${one.id} [metadata]`;
          cases.set(id, {
            id,
            owner: className,
            run(ns, measure) {
              const { Object3D, AnimationClip } = ns as typeof import("three");
              type Animated = import("three").Object3D & {
                animations: import("three").AnimationClip[];
              };
              const source = new Object3D() as Animated;
              const target = new Object3D() as Animated;
              const child = new Object3D();
              const existing = new Object3D();
              const clip = new AnimationClip("idle", 1, []);
              source.add(child);
              target.add(existing);
              existing.userData = { keep: true };
              child.userData = { amount: 9 };
              source.userData = { nested: { amount: 7 } };
              source.animations = [clip];
              const extra = new Object3D();
              extra.userData.amount = 31;
              const second = new Object3D();
              second.userData.amount = 24;
              source.add(second);
              const pre = source.userData.nested as { amount: number };
              let inserted = false;
              const during: number[] = [];
              target.addEventListener("childadded", (event: unknown) => {
                const added = (event as { child: Animated }).child;
                if (added === extra) return;
                pre.amount = 99;
                during.push(
                  Number(added.userData.amount === (inserted ? 24 : 9)),
                  Number(target.animations?.[0] === clip),
                );
                added.userData.retained = true;
                target.userData.retained = true;
                if (!inserted) {
                  inserted = true;
                  target.add(extra);
                }
              });
              // The wrappers carry these game values. Keep the trace but do not claim a C++ receiver proof.
              const result = measure(() => target.copy(source, true));
              const nested = target.userData.nested as { amount?: number } | undefined;
              const original = source.userData.nested as { amount: number };
              const bad = new Object3D();
              const circular = new Object3D();
              circular.userData.self = circular.userData;
              bad.add(circular);
              bad.add(new Object3D());
              const dest = new Object3D();
              let events = 0;
              dest.addEventListener("childadded", () => {
                events++;
              });
              let rejected = false;
              try {
                dest.copy(bad);
              } catch {
                rejected = true;
              }
              original.amount = 22;
              child.userData.amount = 44;
              return new ObservedEffect([
                Number(result === target),
                Number(target.userData !== source.userData),
                Number(nested !== original),
                nested?.amount ?? -1,
                Number(target.animations !== source.animations),
                target.animations?.length ?? -1,
                Number(target.animations?.[0] === clip),
                Number(target.children[0] === existing),
                Number(existing.userData.keep === true),
                target.children.length,
                Number(target.children[1]?.userData.amount === 9),
                Number(target.children[2] === extra && extra.userData.amount === 31),
                Number(target.children[3]?.userData.amount === 24),
                ...during,
                Number(target.userData.retained === true),
                Number(target.children[1]?.userData.retained === true),
                Number(rejected),
                dest.children.length,
                events,
              ]);
            },
          });
        }
        if (
          sample.isObject3D &&
          /^(applyMatrix4|applyQuaternion|rotateOn(World)?Axis|translateOnAxis|setRotationFrom(AxisAngle|Matrix|Quaternion))$/u.test(
            method,
          )
        ) {
          const rotated = methodCase(className, method, list, sample, true);
          cases.set(rotated.id, rotated);
        }
      }
  }
  if (
    ["Texture", "DataTexture", "DataArrayTexture"].includes(className) &&
    typeof sample.copy === "function"
  ) {
    for (const cyclic of [false, true]) {
      const id = `${className}.copy(${className}) [${cyclic ? "circular" : "nested"} metadata]`;
      cases.set(id, {
        id,
        owner: className,
        run(ns, measure) {
          const make = () => neu(ns, className) as unknown as ObservedTexture;
          const target = make();
          const source = make();
          const held = target.userData;
          const meta = { tone: 3 };
          source.userData.meta = meta;
          if (cyclic) source.userData.self = source.userData;
          source.name = "input";
          source.offset.set(5, 6);
          const incoming = source.source;
          const before = [target.version, incoming.version];
          let threw = false;
          try {
            measure(() => target.copy(source));
          } catch (error) {
            if (!(error instanceof TypeError) || !/circular|cyclic/iu.test(error.message))
              throw error;
            threw = true;
          }
          meta.tone = 8;
          return new ObservedEffect([
            ...before,
            Number(threw),
            Number(target.name === "input"),
            target.offset.x,
            Number(target.source === incoming),
            Number(target.userData === held),
            Number(target.userData === source.userData),
            Number(target.userData.meta === meta),
            Number((target.userData.meta as typeof meta | undefined)?.tone ?? -1),
            target.version,
            incoming.version,
          ]);
        },
      });
    }
    for (const self of [false, true]) {
      const id = `${className}.copy(${self ? "self" : className})`;
      cases.set(id, {
        id,
        owner: className,
        run: (ns, measure) => textureCopyEffect(ns, className, self, measure),
      });
    }
  }
  return [...cases.values()];
}

// Three maintains one live Euler and Quaternion per node, synchronized in both directions.
export function objectOrientationEffect(
  ns: Ns,
  className: string,
  target: Obj,
  field: "rotation" | "quaternion",
  measure: Measure,
) {
  const { Euler, Quaternion } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const held = measure(() => node[field], target);
  const e = field === "rotation" ? (held as typeof node.rotation) : node.rotation;
  const q = field === "quaternion" ? (held as typeof node.quaternion) : node.quaternion;
  const peer = receiver(ns, className) as unknown as typeof node;
  const orders = ["XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"] as const;
  const lanes = (rotation: typeof e, quaternion: typeof q) => [
    rotation.x,
    rotation.y,
    rotation.z,
    orders.indexOf(rotation.order),
    quaternion.x,
    quaternion.y,
    quaternion.z,
    quaternion.w,
  ];
  const values = [
    Number(e instanceof Euler && e.isEuler === true),
    Number(q instanceof Quaternion && q.isQuaternion === true),
    Number(peer.rotation !== e && peer.quaternion !== q),
    ...lanes(peer.rotation, peer.quaternion),
  ];
  const observe = () =>
    values.push(Number(e === node.rotation), Number(q === node.quaternion), ...lanes(e, q));
  observe();
  for (const order of orders) {
    values.push(Number(e.set(0.37, -0.41, 0.29, order) === e));
    observe();
    values.push(Number(q.set(0.2, -0.4, 0.4, 0.8) === q));
    observe();
  }
  node.rotation.y = -0.62;
  observe();
  e.order = "ZYX";
  observe();
  node.quaternion.w = -q.w;
  observe();
  const clone = node.clone();
  const copyE = clone.rotation;
  const copyQ = clone.quaternion;
  values.push(Number(clone !== node && copyE !== e && copyQ !== q), ...lanes(copyE, copyQ));
  copyE.x = -0.73;
  observe();
  q.x = -q.x;
  observe();
  return new ObservedEffect([
    ...values,
    Number(copyE === clone.rotation && copyQ === clone.quaternion),
    ...lanes(copyE, copyQ),
    ...lanes(peer.rotation, peer.quaternion),
  ]);
}

export function customMaterialCases(owner: string): ICase[] {
  const cases: ICase[] = [];
  for (const field of ["customDepthMaterial", "customDistanceMaterial"] as const) {
    const sibling =
      field === "customDepthMaterial" ? "customDistanceMaterial" : "customDepthMaterial";
    for (const op of ["read", "MeshBasicMaterial", "null", "undefined"] as const) {
      cases.push({
        id: `${owner}.${field}${op === "read" ? " (read) [assigned]" : ` = ${op}`}`,
        owner,
        run(ns, measure) {
          const target = receiver(ns, owner);
          const peer = receiver(ns, owner);
          const { MeshStandardMaterial, MeshBasicMaterial } = ns as typeof import("three");
          const old = new MeshStandardMaterial();
          const other = new MeshStandardMaterial();
          const material = new MeshBasicMaterial();
          old.opacity = 0.25;
          other.opacity = 0.5;
          const present = field in target;
          target[sibling] = other;
          target[field] = op === "read" ? material : old;
          const held = target[field];
          const next = op === "null" ? null : op === "undefined" ? undefined : material;
          const answer =
            op === "read"
              ? measure(() => target[field], target)
              : measure(() => Reflect.set(target, field, next), target);
          material.opacity = 0.75;
          const after = target[field];
          return new ObservedEffect([
            Number(present),
            Number(held === (op === "read" ? material : old)),
            Number(answer === (op === "read" ? material : true)),
            Number(after === next),
            Number(target[field] === after),
            Number(after === undefined),
            Number(after === null),
            after === null || after === undefined ? -1 : (after as typeof material).opacity,
            (held as typeof old).opacity,
            Number(target[sibling] === other),
            other.opacity,
            Number(peer[field] === undefined),
            Number(peer[sibling] === undefined),
          ]);
        },
      });
    }
  }
  // r188 copy leaves the destination's overrides in place. clone copies onto a fresh receiver.
  for (const copy of [true, false])
    cases.push({
      id: `${owner + (copy ? `.copy(${owner})` : ".clone()")} [custom shadow materials]`,
      owner,
      run(ns, measure) {
        const { MeshStandardMaterial, MeshBasicMaterial } = ns as typeof import("three");
        const raw = receiver(ns, owner);
        const dst = receiver(ns, owner);
        const source = raw as unknown as import("three").Object3D;
        const target = dst as unknown as typeof source;
        source.name = "shadow caster";
        const depth = new MeshStandardMaterial();
        const distance = new MeshBasicMaterial();
        source.customDepthMaterial = depth;
        source.customDistanceMaterial = distance;
        const first = new MeshBasicMaterial();
        const second = new MeshStandardMaterial();
        target.customDepthMaterial = first;
        target.customDistanceMaterial = second;
        const result = measure(
          () => (copy ? target.copy(source) : source.clone()),
          copy ? dst : raw,
        ) as typeof source;
        const values = [
          Number(result !== source),
          Number(result === target),
          Number(result.constructor === source.constructor),
          Number(result.name === "shadow caster"),
          Number("customDepthMaterial" in result),
          Number("customDistanceMaterial" in result),
          Number(result.customDepthMaterial === (copy ? first : undefined)),
          Number(result.customDistanceMaterial === (copy ? second : undefined)),
        ];
        if (owner === "QuadMesh") {
          const quad = result as unknown as Obj;
          values.push(
            Number(quad.isQuadMesh === true),
            Number(quad.camera === raw.camera && !!raw.camera),
            Number(quad.geometry === raw.geometry),
            Number(quad.material === raw.material),
          );
        }
        result.customDepthMaterial = second;
        result.customDistanceMaterial = first;
        return new ObservedEffect([
          ...values,
          Number(source.customDepthMaterial === depth),
          Number(source.customDistanceMaterial === distance),
        ]);
      },
    });
  return cases;
}

export function materialPlaneCases(owner: string): ICase[] {
  type Surface = import("three").Material;
  return ["array", "null", "clone", "copy"].map((shape) => ({
    owner,
    id:
      shape === "array" || shape === "null"
        ? `${owner}.clippingPlanes = ${shape === "array" ? "Plane[]" : "null"}`
        : `${owner}.${shape}(${shape === "copy" ? owner : ""}) [retained clipping planes]`,
    run(ns, measure) {
      const { Plane } = ns as typeof import("three");
      const raw = receiver(ns, owner);
      const source = raw as unknown as Surface;
      const first = new Plane();
      first.constant = -7;
      const supplied = [first];
      const values = [
        Number(source.clippingPlanes === null),
        Number(Object.prototype.propertyIsEnumerable.call(source, "clippingPlanes")),
      ];
      if (shape === "array") {
        measure(
          () => {
            source.clippingPlanes = supplied;
          },
          raw,
          "version",
        );
        values.push(
          Number(source.clippingPlanes === supplied),
          Number(source.clippingPlanes?.[0] === first),
        );
        const second = new Plane();
        second.constant = 6;
        supplied.push(second);
        const held = source.clippingPlanes;
        values.push(Number(held === supplied), Number(held?.[1] === second), held?.length ?? -1);
        const empty: import("three").Plane[] = [];
        source.clippingPlanes = empty;
        supplied.reverse();
        values.push(Number(source.clippingPlanes === empty), source.clippingPlanes?.length ?? -1);
        const clone = source.clone();
        values.push(Number(clone.clippingPlanes !== empty), clone.clippingPlanes?.length ?? -1);
      } else if (shape === "null") {
        source.clippingPlanes = supplied;
        measure(
          () => {
            source.clippingPlanes = null;
          },
          raw,
          "version",
        );
        supplied.push(first);
        values.push(
          Number(source.clippingPlanes === null),
          Number(source.clone().clippingPlanes === null),
        );
      } else {
        const peer = receiver(ns, owner);
        const target = peer as unknown as Surface;
        const prior = [new Plane()];
        target.clippingPlanes = prior;
        source.clippingPlanes = supplied;
        // The caller mutates its array without invoking the getter before the operation.
        supplied.push(first);
        first.normal.y = 3;
        const copying = shape === "copy";
        const result = measure(
          () => (copying ? target.copy(source) : source.clone()),
          copying ? peer : raw,
          "version",
        ) as Surface;
        const planes = result.clippingPlanes;
        const a = planes?.[0];
        const b = planes?.[1];
        values.push(
          Number(result !== source),
          Number(result === target),
          Number(planes === result.clippingPlanes),
          Number(planes !== supplied),
          Number(planes !== prior),
          Number(source.clippingPlanes === supplied),
          planes?.length ?? -1,
          Number(a instanceof Plane),
          Number(a !== first),
          Number(a !== b),
          Number(a?.normal !== first.normal),
          a?.constant ?? 0,
          b?.constant ?? 0,
          a?.normal.y ?? 0,
          b?.normal.y ?? 0,
        );
        if (a) {
          a.constant = 11;
          a.normal.y = -4;
        }
        prior.push(first);
        supplied.pop();
        values.push(
          first.constant,
          first.normal.y,
          b?.constant ?? 0,
          b?.normal.y ?? 0,
          result.clippingPlanes?.length ?? -1,
        );
        result.copy(result);
        values.push(
          Number(result.clippingPlanes !== planes),
          Number(result.clippingPlanes?.[0] !== a),
          result.clippingPlanes?.[0]?.constant ?? 0,
          result.clippingPlanes?.[0]?.normal.y ?? 0,
        );
      }
      return new ObservedEffect(values);
    },
  }));
}

export function groupFieldEffect(ns: Ns, className: string, target: Obj, measure: Measure) {
  type Geometry = import("three").BufferGeometry;
  const geometry = target as unknown as Geometry;
  const groups = measure(() => geometry.groups, target) as Geometry["groups"];
  const peer = receiver(ns, className) as unknown as Geometry;
  const snapshot = (list: Geometry["groups"]) => [
    Number(Array.isArray(list)),
    list.length,
    ...list.flatMap((g) => [g.start, g.count, g.materialIndex ?? Number.NaN]),
  ];
  const values = [
    Number(groups === geometry.groups),
    Number(groups !== peer.groups),
    ...snapshot(groups),
  ];
  const start = groups.reduce((n, g) => Math.max(n, g.start + g.count), 0);
  const index = groups.length;
  const added = geometry.addGroup(start, 3, 7);
  const first = geometry.groups[index];
  const second = geometry.addGroup(start + 3, 6);
  values.push(
    Number(added === undefined && second === undefined),
    Number(groups === geometry.groups),
    Number(first !== undefined && first === geometry.groups[index]),
    ...snapshot(groups),
    ...snapshot(geometry.groups),
  );
  // r188 clearGroups replaces the array. Existing references still see the old draws.
  const result = geometry.clearGroups();
  const fresh = geometry.groups;
  values.push(Number(result === undefined), Number(fresh !== groups), ...snapshot(fresh));
  geometry.addGroup(0, 3, 2);
  return new ObservedEffect([
    ...values,
    Number(fresh === geometry.groups),
    ...snapshot(fresh),
    ...snapshot(groups),
    ...snapshot(peer.groups),
  ]);
}

export function morphFieldEffect(ns: Ns, className: string, target: Obj, measure: Measure) {
  const { BufferAttribute } = ns as typeof import("three");
  type Geometry = import("three").BufferGeometry;
  const geometry = target as unknown as Geometry;
  const held = measure(() => geometry.morphAttributes, target) as Geometry["morphAttributes"];
  const peer = receiver(ns, className) as unknown as Geometry;
  const values = [
    Number(held === geometry.morphAttributes),
    Number(held !== peer.morphAttributes),
    Object.keys(held).length,
    Number(held.position === undefined),
    Number(held.normal === undefined),
  ];
  const first = new BufferAttribute(new Float32Array([1, 2, 3]), 3);
  const second = new BufferAttribute(new Float32Array([4, 5, 6]), 3);
  const normals = [new BufferAttribute(new Float32Array([0, 1, 0]), 3)];
  const positions = [first];
  held.normal = normals;
  held.position = positions;
  const assigned = geometry.morphAttributes;
  values.push(
    Number(assigned === held),
    Number(assigned.position === positions),
    Number(assigned.normal === normals),
    Number(assigned.position?.[0] === first),
    Number(assigned.normal?.[0] === normals[0]),
    Number(Object.keys(assigned).join(",") === "normal,position"),
  );
  positions.push(second);
  values.push(
    Number(geometry.morphAttributes.position?.length === 2),
    Number(geometry.morphAttributes.position?.[1] === second),
  );
  const next = { position: [second] };
  geometry.morphAttributes = next;
  values.push(
    Number(geometry.morphAttributes === next),
    Number(geometry.morphAttributes.position === next.position),
    Number(geometry.morphAttributes.normal === undefined),
    Number(held.normal === normals),
    Number(held.position === positions),
  );
  positions.length = 0;
  next.position.push(first);
  values.push(
    Number(geometry.morphAttributes.position?.[0] === second),
    Number(geometry.morphAttributes.position?.[1] === first),
  );
  geometry.morphAttributes = {};
  return new ObservedEffect([
    ...values,
    Object.keys(geometry.morphAttributes).length,
    next.position.length,
    Number(next.position[0] === second && next.position[1] === first),
    Object.keys(peer.morphAttributes).length,
  ]);
}

export const appearanceFields = new Set([
  "color",
  "emissive",
  "groundColor",
  "specular",
  "specularColor",
  "normalScale",
  "clearcoatNormalScale",
]);

export function appearanceRead(
  ns: Ns,
  className: string,
  sample: Obj,
  target: Obj,
  field: string,
  measure: Measure,
) {
  const { Color, Vector2 } = ns as typeof import("three");
  const held = measure(
    () => target[field],
    target,
    sample.isFog || sample.isFogExp2 ? "name" : "id",
  );
  const peer = receiver(ns, className);
  const values = [Number(held === target[field]), Number(held !== peer[field])];
  const vector = field === "normalScale" || field === "clearcoatNormalScale";
  const record = (value: unknown) => {
    if (vector) {
      const scale = value as import("three").Vector2;
      values.push(
        Number(scale instanceof Vector2),
        Number(scale.isVector2 === true),
        scale.x,
        scale.y,
      );
    } else {
      const color = value as import("three").Color;
      values.push(
        Number(color instanceof Color),
        Number(color.isColor === true),
        color.r,
        color.g,
        color.b,
      );
    }
  };
  const siblings = Object.keys(sample).filter(
    (key) =>
      key !== field &&
      appearanceFields.has(key) &&
      (key === "normalScale" || key === "clearcoatNormalScale") === vector,
  );
  record(held);
  for (const key of siblings) {
    values.push(Number(target[key] !== held));
    record(target[key]);
  }
  if (vector) {
    const scale = held as import("three").Vector2;
    values.push(Number(scale.set(-2.5, 3.25) === scale));
    record(target[field]);
    (target[field] as typeof scale).y = -0.75;
  } else {
    const color = held as import("three").Color;
    values.push(Number(color.setRGB(0.125, 0.375, 0.625) === color));
    record(target[field]);
    (target[field] as typeof color).b = 0.875;
  }
  record(held);
  for (const key of siblings) record(target[key]);
  // Cloning reads engine state, so a detached JS object cannot pass on its own writes.
  const clone = (target.clone as Fn).call(target) as Obj;
  const copied = clone[field];
  values.push(Number(copied !== held), Number(copied === clone[field]));
  record(copied);
  if (vector) (copied as import("three").Vector2).x = 13;
  else (copied as import("three").Color).r = 0.75;
  record(clone[field]);
  record(target[field]);
  record(peer[field]);
  return new ObservedEffect([...values, Number(held === target[field])]);
}
