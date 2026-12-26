import {
  type Disposable,
  type DisposeEvent,
  childrenEffect,
  disposalEffect,
  layerState,
  layeredFields,
  shadowLights,
  spotLights,
} from "./sweep-effects.js";
import {
  appearanceFields,
  appearanceRead,
  customMaterialCases,
  groupFieldEffect,
  materialPlaneCases,
  methodCases,
  morphFieldEffect,
  objectOrientationEffect,
} from "./sweep-methods.js";
import {
  attributeSlotEffect,
  batchCompaction,
  batchPicks,
  batchQueries,
  batchViews,
  cameraReplacement,
  divisorCases,
  indirectCases,
  objectMatrixEffect,
  objectVectorEffect,
  retainedGeometryCases,
  retainedMaterialCase,
  skeletonCase,
} from "./sweep-objects.js";
import {
  type Ctor,
  type Fn,
  type ICase,
  type ICatalogClass,
  type IGap,
  type Measure,
  type Ns,
  type Obj,
  ObservedEffect,
  SKIP_CLASS,
  type Trace,
  catalogAncestors,
  constructorCases,
  direct,
  fieldType,
  firstOf,
  geometryParameters,
  neu,
  receiver,
  storageAttributeCases,
} from "./sweep-shapes.js";

/** Every own field upstream exposes must read back; one typed plain number or boolean must take a write. */
function fieldCases(
  classes: Map<string, ICatalogClass>,
  className: string,
  typedAs: readonly string[],
  sample: Obj,
): ICase[] {
  const cases: ICase[] = [];
  if (sample.isObject3D) cases.push(...customMaterialCases(className));
  // Write-only prototype setters are absent from the enumerable field list.
  if (
    sample.isTexture ||
    sample.isBufferAttribute ||
    sample.isBundleGroup ||
    sample.isMaterial ||
    sample.isSource ||
    sample.isTextureSource
  ) {
    for (const field of ["needsUpdate", "needsPMREMUpdate"]) {
      if (!(field in sample)) continue;
      for (const flag of [false, true, 1])
        cases.push({
          id: `${className}.${field} = ${flag}`,
          owner: className,
          run(ns, measure) {
            const target = receiver(ns, className);
            const source = sample.isTexture ? (target.source as Obj) : undefined;
            const initial = Number(target.version);
            const initialSource = Number(source?.version);
            target[field] = true;
            const before = Number(target.version);
            const shared = Number(source?.version);
            const pmrem = Number(target.pmremVersion);
            measure(
              () => {
                target[field] = flag;
              },
              Object.hasOwn(sample, field) ? undefined : target,
              "version",
            );
            return new ObservedEffect([
              Number(target[field] === undefined),
              before - initial,
              ...(source ? [shared - initialSource] : []),
              Number(target.version) - before,
              ...(source
                ? [Number(source === target.source), Number(source.version) - shared]
                : []),
              ...(sample.isTexture ? [pmrem, Number(target.pmremVersion)] : []),
            ]);
          },
        });
    }
  }
  for (const [field, value] of Object.entries(sample)) {
    if (field.startsWith("_") || field === "uuid" || field === "id") continue;
    cases.push({
      id: `${className}.${field} (read)`,
      owner: className,
      run: (ns, measure) => {
        const target = receiver(ns, className);
        if (className === "CubeRenderTarget" || className === "RenderTarget3D") {
          if (layeredFields.includes(field)) {
            const held = measure(() => target[field], target, "width");
            const changed = field === "samples" ? 4 : !value;
            target[field] = changed;
            const peer = receiver(ns, className);
            return new ObservedEffect([
              Number(held === value),
              Number(target[field] === changed),
              Number(peer[field] === value),
            ]);
          }
          if (field === "textures") {
            const held = measure(() => target[field], target, "width") as Obj[];
            const texture = held[0];
            if (!texture) throw Error("missing layered attachment");
            texture.magFilter = 1003;
            return new ObservedEffect([
              held.length,
              Number(held === target[field]),
              Number(texture === target.texture),
              Number(texture.renderTarget === target),
              Number(texture.isRenderTargetTexture === true),
              Number((target.texture as Obj).magFilter),
              Number((receiver(ns, className).texture as Obj).magFilter),
            ]);
          }
          if (field === "scissor" || field === "viewport") {
            const rect = measure(() => target[field], target, "width") as import("three").Vector4;
            const before = rect.toArray();
            rect.set(3, 4, 5, 6);
            const current = target[field] as import("three").Vector4;
            const other = target[field === "viewport" ? "scissor" : "viewport"] as typeof current;
            return new ObservedEffect([
              ...before,
              ...current.toArray(),
              ...other.toArray(),
              Number(rect === current),
            ]);
          }
        }
        if (sample.isObject3D && field === "children") {
          return childrenEffect(ns, className, target, measure);
        }
        if (className === "LightProbe" && (field === "sh" || field === "color")) {
          const light = target as unknown as import("three").LightProbe;
          const held = measure(() => target[field], target);
          const peer = receiver(ns, className);
          const values = [Number(held === target[field]), Number(held !== peer[field])];
          if (field === "sh") {
            values.push(...shValues(light.sh));
            light.sh.coefficients[4]?.set(-3, 8, 1);
            values.push(...shValues(held as Harmonics));
          } else {
            const color = held as typeof light.color;
            values.push(color.r, color.g, color.b);
            color.setRGB(0.25, 0.5, 0.75);
            values.push(light.color.r, light.color.g, light.color.b);
          }
          return new ObservedEffect(values);
        }
        if (
          (sample.isLight || sample.isMaterial || sample.isFog || sample.isFogExp2) &&
          appearanceFields.has(field)
        ) {
          return appearanceRead(ns, className, sample, target, field, measure);
        }
        if (className === "SphericalHarmonics3" && field === "coefficients") {
          const sh = target as unknown as Harmonics;
          const array = measure(
            () => sh.coefficients,
            target,
            "isSphericalHarmonics3",
          ) as Harmonics["coefficients"];
          const before = shValues(sh);
          array[2]?.set(1, -2, 3);
          return new ObservedEffect([
            Number(array === sh.coefficients),
            ...before,
            ...shValues(sh),
          ]);
        }
        if (
          sample.isObject3D &&
          (field === "customDepthMaterial" || field === "customDistanceMaterial")
        ) {
          const present = field in target;
          const initial = measure(() => target[field], target);
          return new ObservedEffect([
            Number(present),
            Number(initial === undefined),
            Number(initial === target[field]),
          ]);
        }
        if (className === "LightShadow" && /^(camera|matrix|mapSize)$/u.test(field)) {
          const held = measure(() => target[field], target, "bias");
          const peer = receiver(ns, className);
          if (field === "camera") {
            const values = [Number(held === undefined)];
            for (const next of [
              neu(ns, "PerspectiveCamera"),
              null,
              neu(ns, "OrthographicCamera"),
              undefined,
            ]) {
              target.camera = next;
              values.push(
                Number(target.camera === next),
                Number((target.getCamera as Fn).call(target) === next),
                Number(peer.camera === undefined),
              );
            }
            return new ObservedEffect(values);
          }
          const shadow = target as unknown as import("three").LightShadow;
          const other = peer as unknown as typeof shadow;
          const values = [Number(held === target[field]), Number(held !== peer[field])];
          if (field === "matrix") {
            const matrix = held as typeof shadow.matrix;
            values.push(...matrix.elements);
            matrix.makeTranslation(1, -7, 3);
            values.push(...shadow.matrix.elements);
            shadow.matrix.makeScale(2, 3, 4);
            values.push(...matrix.elements, ...other.matrix.elements);
          } else {
            const size = held as typeof shadow.mapSize;
            values.push(size.x, size.y);
            size.set(13, 17);
            values.push(shadow.mapSize.x, shadow.mapSize.y);
            shadow.mapSize.y = 29;
            values.push(size.x, size.y, other.mapSize.x, other.mapSize.y);
          }
          return new ObservedEffect([...values, Number(held === target[field])]);
        }
        if (field === "layers" && (sample.isObject3D || className === "Raycaster")) {
          const { Layers } = ns as typeof import("three");
          const held = measure(() => target.layers, target) as import("three").Layers;
          const peer = receiver(ns, className).layers as typeof held;
          const node = target as unknown as import("three").Object3D;
          const values = [
            Number(held instanceof Layers),
            Number(held !== peer),
            held.mask,
            peer.mask,
          ];
          held.set(31);
          values.push(node.layers.mask, Number(node.layers.isEnabled(31)), Number(peer.test(held)));
          node.layers.enable(0);
          values.push(held.mask, Number(held.test(peer)));
          held.toggle(33);
          node.layers.disable(-1);
          values.push(held.mask, Number(held === node.layers));
          node.layers.mask = 13.5;
          values.push(held.mask, Number(held.isEnabled(2)), peer.mask);
          if (sample.isObject3D) {
            const clone = node.clone();
            values.push(Number(clone.layers !== held), clone.layers.mask);
            clone.layers.disableAll();
            values.push(held.mask, clone.layers.mask);
          }
          held.enableAll();
          values.push(node.layers.mask, peer.mask);
          return new ObservedEffect(values);
        }
        if (sample.isObject3D && (field === "rotation" || field === "quaternion"))
          return objectOrientationEffect(ns, className, target, field, measure);
        if (spotLights.has(className) && (field === "map" || field === "iesMap")) {
          const { Texture } = ns as typeof import("three");
          const peer = receiver(ns, className);
          const first = new Texture();
          const second = new Texture();
          const other = field === "map" ? "iesMap" : "map";
          const initial = measure(() => target[field], target);
          if (className === "IESSpotLight") target[other] = second;
          target[field] = first;
          const held = target[field] as import("three").Texture;
          held.name = "retained";
          const values = [
            Number(initial === null),
            Number(held === first),
            Number(target[field] === held),
            Number(first.name === "retained"),
            Number(peer[field] === null),
            Number(target[other] === second),
          ];
          target[field] = second;
          values.push(Number(target[field] === second), Number(held === first));
          target[field] = undefined;
          values.push(Number(target[field] === undefined));
          target[field] = null;
          return new ObservedEffect([
            ...values,
            Number(target[field] === null),
            Number(target[other] === second),
            Number(peer[field] === null),
          ]);
        }
        if (className === "ClippingGroup" && field === "clippingPlanes") {
          const { Frustum, Plane } = ns as typeof import("three/webgpu");
          const group = target as unknown as import("three/webgpu").ClippingGroup;
          const held = measure(() => group.clippingPlanes, target) as typeof group.clippingPlanes;
          const initial = held.length;
          const frustum = new Frustum();
          const first = frustum.planes[0] as import("three/webgpu").Plane;
          first.constant = 7;
          const second = new Plane();
          held.push(first, second);
          const values = [
            initial,
            Number(held === group.clippingPlanes),
            group.clippingPlanes.length,
            Number(group.clippingPlanes[0] === first),
            Number(group.clippingPlanes[1] === second),
          ];
          held.length = 3;
          values.push(Number(group.clippingPlanes === held), Number(2 in group.clippingPlanes));
          held[2] = first;
          values.push(Number(group.clippingPlanes[2] === first));
          held.splice(1, 2, second);
          values.push(group.clippingPlanes.length, Number(group.clippingPlanes[1] === second));
          const next = [second];
          group.clippingPlanes = next;
          held.pop();
          const replaced = group.clippingPlanes[0] === second;
          next.push(first);
          first.constant = -11;
          const current = group.clippingPlanes;
          const stored = current[1];
          if (stored) stored.normal.x = -19;
          return new ObservedEffect([
            ...values,
            Number(replaced),
            Number(current === next),
            current.length,
            Number(current[1] === first),
            current[1]?.constant ?? Number.NaN,
            Number(stored instanceof Plane),
            Number(stored?.normal === first.normal),
            frustum.planes[0]?.normal.x ?? Number.NaN,
          ]);
        }
        if (
          sample.isMaterial &&
          /^(clipIntersection|clipShadows|dithering|precision|allowOverride|depthFunc)$/u.test(
            field,
          )
        ) {
          const initial = measure(() => target[field], target);
          const [changed, written, edited] =
            field === "precision"
              ? ["highp", "mediump", "lowp"]
              : field === "depthFunc"
                ? [0, 7, 5]
                : [!value, !value, value];
          // Bare NodeMaterial has no parameters object. Exercise the setter directly there.
          const source =
            className === "NodeMaterial"
              ? receiver(ns, className)
              : neu(ns, className, { [field]: changed });
          if (className === "NodeMaterial") source[field] = changed;
          const values = [
            Number(initial === value),
            Number(source[field] === changed),
            Number(target[field] === value),
            Number(Object.keys(source).includes(field)),
          ];
          source[field] = value;
          values.push(Number(source[field] === value));
          source[field] = written;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            Number(source[field] === written),
            Number(clone[field] === written),
            Number(target[field] === written),
          );
          source[field] = value;
          values.push(
            Number(source[field] === value),
            Number(clone[field] === written),
            Number(target[field] === written),
          );
          clone[field] = edited;
          values.push(
            Number(clone[field] === edited),
            Number(target[field] === written),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          );
          if (field === "depthFunc") {
            for (let mode = 0; mode <= 7; mode++) {
              source[field] = mode;
              values.push(Number(source[field] === mode), Number(source.version));
            }
          }
          return new ObservedEffect(values);
        }
        if (
          sample.isMaterial &&
          /^(wireframeLine(width|cap|join)|linecap|linejoin)$/u.test(field)
        ) {
          const initial = measure(() => target[field], target);
          const [override, edited] =
            field === "wireframeLinewidth"
              ? [2.5, 4.25]
              : field.endsWith("cap")
                ? ["butt", "square"]
                : ["bevel", "miter"];
          const source = neu(ns, className, { [field]: override });
          const values = [
            Number(initial === value),
            Number(source[field] === override),
            Number(target[field] === value),
          ];
          source[field] = edited;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            Number(source[field] === edited),
            Number(clone[field] === edited),
            Number(target[field] === edited),
          );
          clone[field] = override;
          source[field] = value;
          values.push(
            Number(source[field] === value),
            Number(clone[field] === override),
            Number(target[field] === edited),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          );
          return new ObservedEffect(values);
        }
        if (sample.isMaterial && field.startsWith("stencil")) {
          const initial = measure(() => target[field], target);
          const options: Record<string, boolean | number> = {
            stencilWriteMask: 0x1234,
            stencilFunc: 514,
            stencilRef: -7,
            stencilFuncMask: 0x5a,
            stencilFail: 7681,
            stencilZFail: 34055,
            stencilZPass: 5386,
            stencilWrite: true,
          };
          if (!Object.hasOwn(options, field)) throw Error(`Unhandled stencil field ${field}`);
          const source =
            className === "NodeMaterial"
              ? receiver(ns, className)
              : neu(ns, className, { ...options });
          if (className === "NodeMaterial") Object.assign(source, options);
          const written = options[field];
          const intact = (object: Obj) =>
            Number(Object.entries(options).every(([key, expected]) => object[key] === expected));
          const values = [
            Number(initial === value),
            Number(target[field] === value),
            Number(Object.keys(source).includes(field)),
            Number(source[field] === written),
            intact(source),
          ];
          source[field] = value;
          values.push(Number(source[field] === value));
          source[field] = written;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            intact(source),
            intact(clone),
            intact(target),
          );
          source[field] = value;
          values.push(Number(source[field] === value), intact(clone), intact(target));
          clone[field] = value;
          values.push(
            Number(clone[field] === value),
            intact(target),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          );
          return new ObservedEffect(values);
        }
        if (sample.isMaterial && field === "blendAlpha") {
          const initial = measure(() => target.blendAlpha, target);
          const source =
            className === "NodeMaterial"
              ? receiver(ns, className)
              : neu(ns, className, { blendAlpha: 0.375 });
          if (className === "NodeMaterial") source.blendAlpha = 0.375;
          const values = [
            Number(initial === value),
            Number(source.blendAlpha === 0.375),
            Number(target.blendAlpha === value),
          ];
          source.blendAlpha = -0.25;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            Number(source.blendAlpha === -0.25),
            Number(clone.blendAlpha === -0.25),
            Number(target.blendAlpha === -0.25),
          );
          source.blendAlpha = 1.75;
          clone.blendAlpha = 0;
          return new ObservedEffect([
            ...values,
            Number(source.blendAlpha === 1.75),
            Number(clone.blendAlpha === 0),
            Number(target.blendAlpha === -0.25),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          ]);
        }
        if (sample.isBufferGeometry && field === "attributes")
          return attributeSlotEffect(ns, target, field, [], () =>
            measure(() => target.attributes, target),
          );
        if (sample.isBufferGeometry && field === "groups")
          return groupFieldEffect(ns, className, target, measure);
        if (sample.isBufferGeometry && field === "morphAttributes")
          return morphFieldEffect(ns, className, target, measure);
        if (sample.isBufferGeometry && field === "drawRange") {
          const geometry = target as unknown as import("three").BufferGeometry;
          const { range, values } = measure(() => {
            const range = geometry.drawRange;
            return {
              range,
              values: [range.start, Number(range.count === Number.POSITIVE_INFINITY)],
            };
          }, target) as { range: typeof geometry.drawRange; values: number[] };
          const other = receiver(ns, className) as unknown as import("three").BufferGeometry;
          values.push(Number(range === geometry.drawRange), Number(range === other.drawRange));
          range.start = 3;
          values.push(
            geometry.drawRange.start,
            Number(geometry.drawRange.count === Number.POSITIVE_INFINITY),
          );
          range.count = 6;
          values.push(
            geometry.drawRange.start,
            geometry.drawRange.count,
            other.drawRange.start,
            Number(other.drawRange.count === Number.POSITIVE_INFINITY),
          );
          geometry.setDrawRange(4, 7);
          values.push(range.start, range.count, Number(range === geometry.drawRange));
          return new ObservedEffect(values);
        }
        if (className === "DataArrayTexture" && field === "layerUpdates") {
          const held = measure(() => target.layerUpdates, target, "version") as Set<number>;
          const peer = receiver(ns, className);
          const values = layerState(target, held);
          held.add(2).add(1).add(2);
          values.push(...layerState(target, held), ...layerState(peer, held));
          held.delete(2);
          values.push(...layerState(target, held));
          held.clear();
          return new ObservedEffect([...values, ...layerState(target, held)]);
        }
        if (sample.isTexture && field === "source") {
          const texture = target as unknown as import("three").Texture;
          const held = measure(() => texture.source, target) as typeof texture.source & {
            isTextureSource: boolean;
          };
          const peer = receiver(ns, className) as unknown as import("three").Texture;
          const version = texture.version;
          const initial = held.version;
          const values = [
            Number(held === texture.source),
            Number(held !== peer.source),
            Number(held.isTextureSource === true),
            Number(held.dataReady === true),
            initial,
          ];
          held.dataReady = false;
          held.needsUpdate = true;
          values.push(
            Number(!texture.source.dataReady),
            Number(peer.source.dataReady),
            texture.source.version - initial,
            texture.version - version,
          );
          texture.needsUpdate = true;
          values.push(
            Number(held === texture.source),
            held.version - initial,
            texture.version - version,
          );
          const clone = texture.clone();
          values.push(
            Number(held === clone.source),
            Number(clone.source.dataReady),
            clone.source.version,
            held.version,
          );
          held.dataReady = true;
          values.push(Number(texture.source.dataReady), Number(clone.source.dataReady));
          return new ObservedEffect(values);
        }
        if (field === "envMapRotation" && /^Mesh(Lambert|Phong)(Node)?Material$/u.test(className)) {
          const { Euler } = ns as typeof import("three");
          const mat = target as unknown as import("three").MeshPhongMaterial;
          const held = measure(() => mat.envMapRotation, target, "id") as typeof mat.envMapRotation;
          const values = [
            Number(held instanceof Euler),
            Number(held.isEuler),
            Number(held === mat.envMapRotation),
            held.x,
            held.y,
            held.z,
            Number(held.order === "XYZ"),
          ];
          held.set(0.125, -0.25, 0.5, "ZYX");
          const other = mat.clone().envMapRotation;
          values.push(
            Number(other !== held),
            other.x,
            other.y,
            other.z,
            Number(other.order === "ZYX"),
          );
          held.z = 0.875;
          return new ObservedEffect([...values, mat.envMapRotation.z, other.z]);
        }
        if (sample.isMaterial && field === "blendColor") {
          const { Color } = ns as typeof import("three");
          const material = target as unknown as import("three").Material;
          const held = measure(() => material.blendColor, target) as typeof material.blendColor;
          const values = [
            Number(held instanceof Color),
            Number(held.isColor),
            Number(held === material.blendColor),
            held.r,
            held.g,
            held.b,
          ];
          const tint = new Color().setRGB(0.25, 0.5, 0.75);
          const source = (className === "NodeMaterial"
            ? receiver(ns, className)
            : neu(ns, className, { blendColor: tint })) as unknown as typeof material;
          if (className === "NodeMaterial") source.setValues({ blendColor: tint });
          const color = source.blendColor;
          tint.r = 0;
          values.push(
            Number(color !== held && color !== tint),
            color.r,
            color.g,
            color.b,
            Number(color.setRGB(0.875, 0.625, 0.375) === color),
          );
          source.blendColor.g = 1.25;
          const clone = source.clone();
          const result = material.copy(source);
          values.push(
            Number(result === material),
            Number(material.blendColor === held),
            Number(clone !== source && clone !== material),
            Number(clone.blendColor !== color && clone.blendColor !== held),
            Number(source.blendColor === color),
            color.r,
            color.g,
            color.b,
            held.r,
            held.g,
            held.b,
            clone.blendColor.r,
            clone.blendColor.g,
            clone.blendColor.b,
          );
          color.b = -2;
          clone.blendColor.r = 3;
          material.setValues({ blendColor: 0xff00ff });
          return new ObservedEffect([
            ...values,
            Number(held === material.blendColor),
            held.r,
            held.g,
            held.b,
            color.r,
            color.b,
            clone.blendColor.r,
            clone.blendColor.b,
            material.version,
            source.version,
            clone.version,
          ]);
        }
        if (sample.isTexture && (field === "offset" || field === "repeat" || field === "center")) {
          const texture = target as unknown as import("three").Texture;
          const held = measure(() => texture[field], target) as import("three").Vector2;
          const version = texture.version;
          const values = [
            Number(held === texture[field]),
            Number(held.isVector2 === true),
            held.x,
            held.y,
          ];
          if (field === "center") texture.repeat.set(2, 3);
          const set = held.set(0.25, -0.5);
          texture.updateMatrix();
          values.push(
            Number(set === held),
            texture[field].x,
            texture[field].y,
            ...texture.matrix.elements,
            texture.version - version,
          );
          const clone = texture.clone();
          values.push(Number(held !== clone[field]), clone[field].x, clone[field].y);
          clone[field].x = 0.75;
          texture[field].y = 0.125;
          values.push(
            held.x,
            held.y,
            clone[field].x,
            clone[field].y,
            Number(held === texture[field]),
          );
          return new ObservedEffect(values);
        }
        if (
          sample.isTexture &&
          /^(channel|internalFormat|matrixAutoUpdate|normalized|mipmapsAutoUpdate|premultiplyAlpha|isArrayTexture|isPMREMTexture)$/u.test(
            field,
          )
        ) {
          const initial = measure(() => target[field], target);
          const source = target.source as Obj;
          const changed = field === "channel" ? 2 : field === "internalFormat" ? "RGBA8" : !value;
          const version = Number(target.version);
          const sourceVersion = Number(source.version);
          const values = [Number(initial === value)];
          for (const next of [changed, value, changed]) {
            target[field] = next;
            values.push(
              Number(target[field] === next),
              Number(target.version) - version,
              Number(source.version) - sourceVersion,
            );
          }
          const clone = (target.clone as Fn).call(target) as Obj;
          const clonedVersion = Number(clone.version);
          values.push(Number(clone !== target), Number(clone[field] === changed));
          target[field] = value;
          values.push(Number(target[field] === value), Number(clone[field] === changed));
          clone[field] = value;
          target[field] = changed;
          values.push(
            Number(target[field] === changed),
            Number(clone[field] === value),
            Number(target.version) - version,
            Number(clone.version) - clonedVersion,
          );
          return new ObservedEffect(values);
        }
        if (sample.isTexture && field === "unpackAlignment") {
          const texture = target as unknown as import("three").Texture;
          const initial = measure(() => texture.unpackAlignment, target);
          const original = texture.version;
          const before = texture.source.version;
          const values = [Number(initial === value)];
          for (const size of [1, 2, 4, 8]) {
            texture.unpackAlignment = size;
            values.push(
              Number(texture.unpackAlignment === size),
              texture.version - original,
              texture.source.version - before,
            );
          }
          const clone = texture.clone();
          const copiedVersion = clone.version;
          const sharedVersion = texture.source.version;
          const copySourceVersion = clone.source.version;
          values.push(Number(clone !== texture), Number(clone.unpackAlignment === 8));
          texture.unpackAlignment = 2;
          values.push(Number(texture.unpackAlignment === 2), Number(clone.unpackAlignment === 8));
          clone.unpackAlignment = 1;
          values.push(
            Number(texture.unpackAlignment === 2),
            Number(clone.unpackAlignment === 1),
            texture.version - original,
            clone.version - copiedVersion,
            texture.source.version - sharedVersion,
            clone.source.version - copySourceVersion,
          );
          return new ObservedEffect(values);
        }
        if ((className === "Matrix3" || className === "Matrix4") && field === "elements") {
          const held = measure(() => target.elements) as number[];
          const matrix = target as unknown as import("three").Matrix3 | import("three").Matrix4;
          const peer = receiver(ns, className).elements as number[];
          const values = [Number(held === matrix.elements), Number(held !== peer), ...held];
          held[1] = 7;
          matrix.elements[2] = -2;
          values.push(...held, ...matrix.elements, ...peer);
          matrix.identity();
          return new ObservedEffect([...values, Number(held === matrix.elements), ...held]);
        }
        if (sample.isObject3D && (field === "matrix" || field === "matrixWorld"))
          return objectMatrixEffect(ns, target, field, measure);
        if (sample.isObject3D && (field === "position" || field === "scale" || field === "up"))
          return objectVectorEffect(ns, className, target, field, measure);
        const result = measure(() => target[field]);
        if (sample.isBufferGeometry && field === "parameters") {
          const params = result as Obj;
          const values = geometryParameters(params);
          const other = receiver(ns, className);
          const mark = {};
          params.marker = mark;
          values.push(
            Number(target.parameters === params),
            Number(other.parameters === params),
            Number((target.parameters as Obj).marker === mark),
            Number((other.parameters as Obj).marker === undefined),
          );
          const cloned = (target.clone as Fn).call(target) as Obj;
          (other.copy as Fn).call(other, target);
          for (const copy of [cloned, other]) {
            const copied = copy.parameters as Obj;
            values.push(Number(copied !== params), Number(copied.marker === mark));
            copied.marker = undefined;
            values.push(Number(params.marker === mark));
          }
          return new ObservedEffect(values);
        }
        if (field === "type" && (className === "BatchedMesh" || className === "InstancedMesh")) {
          // Three exposes "Mesh" but lookup must still return the original specialized wrapper.
          const matches = (target.getObjectsByProperty as Fn).call(target, "type", value) as Obj[];
          return new ObservedEffect([
            Number(result === value),
            Number(target.isMesh === true),
            Number(target[`is${className}`] === true),
            matches.length,
            Number(matches[0] === target),
          ]);
        }
        if (
          (className === "BatchedMesh" && field === "geometry") ||
          (field === "material" && (className === "BatchedMesh" || className === "QuadMesh"))
        ) {
          if (!result || typeof result !== "object") return result;
          const resource = result as Obj;
          const other = receiver(ns, className);
          const material = field === "material";
          const expectedType = material ? "MeshBasicMaterial" : "BufferGeometry";
          const values = [
            Number(resource.type === expectedType),
            Number(resource[`is${expectedType}`] === true),
            Number(resource === target[field]),
            Number(resource === other[field]),
            Number(resource.name === ""),
            material ? Number(resource.opacity === 1) : Number(resource.index === null),
          ];
          resource.name = "assigned";
          values.push(
            Number((target[field] as Obj).name === "assigned"),
            Number((other[field] as Obj).name === ""),
          );
          return new ObservedEffect(values);
        }
        if (field === "morphTargetInfluences" || field === "morphTargetDictionary") {
          const values = [Number(field in target), Number(result === undefined)];
          const entry = field === "morphTargetInfluences" ? "0" : "first";
          target[field] = field === "morphTargetInfluences" ? [0.5] : { first: 1 };
          const current = target[field] as Record<string, number>;
          values.push(current[entry] ?? -1);
          current[entry] = 2;
          values.push((target[field] as Record<string, number>)[entry] ?? -1);
          return new ObservedEffect(values);
        }
        if (sample.isTexture && field === "updateRanges" && Array.isArray(result)) {
          const texture = target as unknown as import("three").Texture;
          const other = receiver(ns, className);
          const initial = result.length;
          texture.addUpdateRange(4, 9);
          const present = 0 in result;
          const record = result[0];
          texture.clearUpdateRanges();
          return new ObservedEffect([
            initial,
            Number(present),
            record?.start ?? -1,
            record?.count ?? -1,
            Number(0 in result),
            result.length,
            Number(result === texture.updateRanges),
            Number(result !== other[field]),
          ]);
        }
        if (field === "userData" && result && typeof result === "object") {
          const other = receiver(ns, className);
          const initial = Object.keys(result).length;
          const value = { amount: 7 };
          (result as Obj).entry = value;
          const held = target[field] as Obj;
          const isolated = other[field] as Obj;
          const replacement = { value };
          target[field] = replacement;
          return new ObservedEffect([
            initial,
            Number(Object.getPrototypeOf(result) === Object.prototype),
            Number(result === held),
            Number(held.entry === value),
            Number(result !== isolated),
            Number(isolated.entry === undefined),
            Number(target[field] === replacement),
          ]);
        }
        if (sample.isObject3D && field === "animations" && Array.isArray(result)) {
          const other = receiver(ns, className);
          const clip = neu(ns, "AnimationClip", "idle", 1, []);
          const initial = result.length;
          result.push(clip);
          const held = target[field] as unknown[];
          const isolated = other[field] as unknown[];
          return new ObservedEffect([
            initial,
            Number(result === held),
            held.length,
            Number(held[0] === clip),
            Number(isolated !== held),
            isolated.length,
          ]);
        }
        if (sample.isTexture && field === "matrix" && result) {
          const matrix = result as import("three").Matrix3;
          return new ObservedEffect([
            Number(matrix === target[field]),
            Number(matrix.isMatrix3),
            ...Array.from(matrix.elements),
          ]);
        }
        return result;
      },
    });
    if (sample.isMaterial && field === "blendColor")
      cases.push({
        owner: className,
        id: `${className}.blendColor = Color`,
        run(ns, measure) {
          const { Color } = ns as typeof import("three");
          const target = receiver(ns, className);
          const material = target as unknown as import("three").Material;
          const old = material.blendColor;
          const next = new Color().setRGB(0.125, 0.25, 0.5);
          measure(() => {
            material.blendColor = next;
          }, target);
          const current = material.blendColor;
          next.r = 0.75;
          current.g = 0.875;
          return new ObservedEffect([
            Number(current === next),
            Number(current !== old),
            Number(current === material.blendColor),
            old.r,
            old.g,
            old.b,
            current.r,
            current.g,
            current.b,
            next.g,
            material.version,
          ]);
        },
      });
    // An enum field takes its constants, not any number: only a plain-typed field is written.
    const kind = typeof value;
    if (
      (kind !== "number" && kind !== "boolean") ||
      firstOf(typedAs, (name) => fieldType(classes, name, field)) !== kind
    )
      continue;
    cases.push({
      id: `${className}.${field} = ${kind}`,
      owner: className,
      run: (ns, measure) => {
        const target = receiver(ns, className);
        measure(() => {
          target[field] = kind === "number" ? (value === 1 ? 2 : 1) : !value;
        });
        return target[field];
      },
    });
  }
  return cases;
}

/** An instance upstream builds with no modelled arguments, or null. */
function upstreamSample(upstream: Ns, className: string): Obj | null {
  if (typeof upstream[className] !== "function" || !/^[A-Z]/u.test(className)) return null;
  if (SKIP_CLASS.test(className)) return null;
  try {
    const sample = receiver(upstream, className);
    return typeof sample === "object" && sample !== null ? sample : null;
  } catch {
    return null;
  }
}

export type Harmonics = import("three").SphericalHarmonics3;

function seededSH(ns: Ns, seed: number) {
  const sh = neu(ns, "SphericalHarmonics3") as unknown as Harmonics;
  sh.coefficients.forEach((v, i) => v.set(seed + i, seed * (i + 1), i * i - seed));
  return sh;
}

export function shValues(sh: Harmonics) {
  const vectors = sh.coefficients;
  return [
    Number(sh.isSphericalHarmonics3 === true),
    Number(sh.coefficients === vectors),
    vectors.length,
    new Set(vectors).size,
    ...vectors.flatMap((v) => [Number(v.isVector3 === true), v.x, v.y, v.z]),
  ];
}

export function heldSH(sh: Harmonics) {
  const array = sh.coefficients;
  const held = [...array];
  return (after: Harmonics) => [
    Number(sh === after),
    Number(array === after.coefficients),
    ...held.map((v, i) => Number(v === after.coefficients[i])),
    ...shValues(after),
  ];
}

function harmonicSetCases(): ICase[] {
  const owner = "SphericalHarmonics3";
  return (["foreign", "self", "valid", 0, 2, 8] as const).map((kind) => ({
    owner,
    id: `${owner}.set(Vector3[${typeof kind === "number" ? kind : 9}]) [${kind} coefficients]`,
    run(ns, measure) {
      const dest = seededSH(ns, -3);
      const source = kind === "self" ? dest : seededSH(ns, 7);
      if (kind === "self" || kind === "foreign") source.fromArray([1, Number.NaN, 3, 4]);
      if (kind === "valid" || kind === 2) dest.fromArray([11, 13, 17, 19]);
      const input =
        typeof kind === "number" ? source.coefficients.slice(0, kind) : source.coefficients;
      const held = heldSH(dest);
      const original = heldSH(source);
      const snapshot = () =>
        [...held(dest), ...dest.toArray(), ...original(source), ...source.toArray()].flatMap(
          (n) => [Number(n === undefined), Number(Number.isNaN(n)), Number.isFinite(n) ? n : 0],
        );
      let result: unknown;
      let failed = false;
      try {
        result = measure(() => dest.set(input), dest as unknown as Obj, "isSphericalHarmonics3");
      } catch (error) {
        // r188 copies the available prefix before it reads the first absent vector.
        if (typeof kind !== "number" || !(error instanceof TypeError)) throw error;
        failed = true;
      }
      const values = [Number(failed), Number(result === dest), ...snapshot()];
      source.coefficients[0]?.set(41, 43, 47);
      return new ObservedEffect([...values, ...snapshot()]);
    },
  }));
}

function harmonicCases(): ICase[] {
  const owner = "SphericalHarmonics3";
  const cases: ICase[] = [
    ...harmonicSetCases(),
    {
      id: "new SphericalHarmonics3()",
      owner,
      run(ns, measure) {
        const sh = measure(() => neu(ns, owner)) as Harmonics;
        const peer = neu(ns, owner) as unknown as Harmonics;
        const before = shValues(sh);
        sh.coefficients[4]?.set(-10, 20, 5);
        return new ObservedEffect([
          Number(sh.constructor === ns[owner]),
          ...before,
          ...shValues(sh),
          ...shValues(peer),
        ]);
      },
    },
    {
      id: "SphericalHarmonics3.getBasisAt(Vector3, number[])",
      owner,
      run(ns, measure) {
        const { Vector3, SphericalHarmonics3 } = ns as typeof import("three");
        const normal = new Vector3(2 / 7, -3 / 7, 6 / 7);
        const basis = Array<number>(10).fill(51);
        const result = measure(() => SphericalHarmonics3.getBasisAt(normal, basis));
        return new ObservedEffect([
          Number(result === undefined),
          normal.x,
          normal.y,
          normal.z,
          ...basis,
        ]);
      },
    },
  ];
  for (const [method, label] of [
    ["set", "Vector3[9]"],
    ["zero", ""],
    ["add", owner],
    ["addScaledSH", `${owner}, -0.5`],
    ["scale", "-0.25"],
    ["lerp", `${owner}, 0.375`],
    ["equals", owner],
    ["equals", `equal ${owner}`],
    ["copy", owner],
    ["clone", ""],
    ["getAt", "Vector3, Vector3"],
    ["getIrradianceAt", "Vector3, Vector3"],
    ["fromArray", "number[]"],
    ["fromArray", "number[], 2"],
    ["fromArray", "Float32Array, 2"],
    ["toArray", ""],
    ["toArray", "number[]"],
    ["toArray", "number[], 2"],
    ["toArray", "Float32Array, 2"],
  ] as const) {
    cases.push({
      id: `${owner}.${method}(${label})`,
      owner,
      run(ns, measure) {
        const sh = seededSH(ns, 3);
        const retained = heldSH(sh);
        const other = seededSH(ns, label.startsWith("equal ") ? 3 : -5);
        const { Vector3 } = ns as typeof import("three");
        const normal = new Vector3(2 / 7, -3 / 7, 6 / 7);
        const target = new Vector3(11, 14, 18);
        const numbers = Array.from({ length: 31 }, (_, i) => i * 2 - 19);
        const buffer = label.startsWith("Float") ? new Float32Array(numbers) : numbers;
        const args: Record<string, unknown[]> = {
          set: [other.coefficients],
          zero: [],
          add: [other],
          addScaledSH: [other, -0.5],
          scale: [-0.25],
          lerp: [other, 0.375],
          equals: [other],
          copy: [other],
          clone: [],
          getAt: [normal, target],
          getIrradianceAt: [normal, target],
          fromArray: label.endsWith(", 2") ? [buffer, 2] : [buffer],
          toArray: label.endsWith(", 2") ? [buffer, 2] : label ? [buffer] : [],
        };
        const result = measure(
          () => Reflect.apply(sh[method] as Fn, sh, args[method] ?? []),
          sh as unknown as Obj,
          "coefficients",
        );
        const values = [...retained(sh), ...shValues(other)];
        if (method === "clone") {
          const copy = result as Harmonics;
          values.push(Number(copy.constructor === ns[owner]), ...retained(copy));
          copy.coefficients[8]?.set(11, 13, 15);
          values.push(...shValues(sh), ...shValues(copy));
        } else if (method === "equals")
          values.push(Number(result === true), Number(result === false));
        else if (method === "getAt" || method === "getIrradianceAt")
          values.push(
            Number(result === target),
            target.x,
            target.y,
            target.z,
            normal.x,
            normal.y,
            normal.z,
          );
        else if (method === "toArray")
          values.push(
            Number(result === buffer),
            Number(Array.isArray(result)),
            ...Array.from(result as ArrayLike<number>),
            ...buffer,
          );
        else {
          values.push(Number(result === sh));
          if (method === "fromArray") values.push(...buffer);
          other.coefficients[5]?.set(100, 101, 102);
          values.push(...shValues(sh));
        }
        return new ObservedEffect(values);
      },
    });
  }
  return cases;
}

function lightProbeCases(): ICase[] {
  const owner = "LightProbe";
  const cases: ICase[] = [];
  for (const label of ["", "undefined, 0", "SphericalHarmonics3", "SphericalHarmonics3, -2"])
    cases.push({
      id: `new LightProbe(${label})`,
      owner,
      run(ns, measure) {
        const { LightProbe } = ns as typeof import("three");
        const sh = seededSH(ns, 4);
        const args: ConstructorParameters<typeof LightProbe> = !label
          ? []
          : label.startsWith("undefined")
            ? [undefined, 0]
            : label.endsWith("-2")
              ? [sh, -2]
              : [sh];
        const light = measure(() => new LightProbe(...args)) as import("three").LightProbe;
        const peer = new LightProbe();
        const held = light.sh;
        const before = shValues(held);
        held.coefficients[3]?.set(40, -1, 2);
        return new ObservedEffect([
          Number(light.constructor === LightProbe),
          Number(light.isLightProbe === true),
          Number(light.isLight === true),
          Number(light.type === owner),
          light.intensity,
          light.color.r,
          light.color.g,
          light.color.b,
          Number(held === light.sh),
          Number(held === sh),
          Number(held !== peer.sh),
          ...before,
          ...shValues(light.sh),
          ...shValues(sh),
          ...shValues(peer.sh),
        ]);
      },
    });
  cases.push({
    id: "LightProbe.sh = SphericalHarmonics3",
    owner,
    run(ns, measure) {
      const { LightProbe } = ns as typeof import("three");
      const light = new LightProbe(seededSH(ns, 3));
      const held = light.sh;
      const replacement = seededSH(ns, 8);
      const ok = measure(() => Reflect.set(light, "sh", replacement), light as unknown as Obj);
      replacement.coefficients[6]?.set(51, 52, 53);
      return new ObservedEffect([
        Number(ok === true),
        Number(light.sh === replacement),
        ...shValues(light.sh),
        ...shValues(held),
      ]);
    },
  });
  for (const copy of [true, false])
    for (const recursive of [undefined, false, true]) {
      const args = [
        copy ? "LightProbe" : "",
        recursive === undefined ? "" : String(recursive),
      ].filter(Boolean);
      cases.push({
        id: `LightProbe.${copy ? "copy" : "clone"}(${args.join(", ")}) [harmonics]`,
        owner,
        run(ns, measure) {
          const { LightProbe, Object3D } = ns as typeof import("three");
          const source = new LightProbe(seededSH(ns, 4), 2.5);
          source.color.setRGB(0.125, 0.25, 0.75);
          source.add(new Object3D());
          const dst = new LightProbe(seededSH(ns, -3));
          const retained = heldSH(copy ? dst.sh : source.sh);
          const flags: [boolean?] = recursive === undefined ? [] : [recursive];
          const result = measure(
            () => (copy ? dst.copy(source, ...flags) : source.clone(...flags)),
            (copy ? dst : source) as unknown as Obj,
          ) as typeof source;
          const values = [
            Number(result === dst),
            Number(result !== source),
            Number(result.constructor === LightProbe),
            Number(result.type === owner),
            result.intensity,
            result.color.r,
            result.color.g,
            result.color.b,
            result.children.length,
            Number(result.children[0] === source.children[0]),
            Number(result.children[0]?.parent === result),
            Number(result.sh !== source.sh),
            ...retained(result.sh),
          ];
          result.sh.coefficients[0]?.set(-11, 5, 0);
          return new ObservedEffect([...values, ...shValues(source.sh), ...shValues(result.sh)]);
        },
      });
    }
  return cases;
}

export function buildCases(upstream: Ns, classes: Map<string, ICatalogClass>) {
  const cases: ICase[] = [];
  const untyped: string[] = [];
  const ungenerated: string[] = [];
  for (const className of Object.keys(upstream).sort()) {
    // CPU-only disposal is safe independently of renderer-dependent target methods.
    if (className === "RenderTarget")
      cases.push({
        id: "RenderTarget.dispose() [two attachments]",
        owner: className,
        run(ns, measure) {
          type Target = import("three").RenderTarget;
          const rt = neu(ns, "RenderTarget", 2, 3, { count: 2 }) as unknown as Target;
          const first = rt.texture;
          const second = rt.textures[1];
          if (!second) throw Error("Missing second attachment");
          const events: number[] = [];
          rt.addEventListener("dispose", function (this: unknown, event) {
            events.push(this === rt && event.target === rt ? 1 : -1);
          });
          first.addEventListener("dispose", () => events.push(2));
          second.addEventListener("dispose", () => events.push(3));
          const result = measure(() => rt.dispose(), rt as unknown as Obj, "width");
          const count = events.length;
          const repeat = rt.dispose();
          const again = events.length;
          first.dispose();
          second.dispose();
          return new ObservedEffect([
            Number(result === undefined),
            Number(repeat === undefined),
            Number(first !== second),
            Number(rt.texture === first),
            Number(rt.textures[0] === first),
            Number(rt.textures[1] === second),
            count,
            again,
            events.length,
            ...events,
          ]);
        },
      });
    const sample = upstreamSample(upstream, className);
    if (sample === null) {
      if (typeof upstream[className] === "function" && /^[A-Z]/u.test(className))
        ungenerated.push(`class ${className}`);
      continue;
    }
    if (["BatchedMesh", "ReadbackBuffer", "InstancedMesh"].includes(className)) {
      const label =
        className === "BatchedMesh"
          ? "2, 24, 36"
          : className === "ReadbackBuffer"
            ? "8 bytes"
            : "instanceColor";
      cases.push({
        id: `${className}.dispose() [${label}]`,
        owner: className,
        run(ns, measure) {
          const target =
            className === "BatchedMesh"
              ? neu(ns, className, 2, 24, 36)
              : className === "ReadbackBuffer"
                ? neu(ns, className, 8)
                : receiver(ns, className);
          if (className === "InstancedMesh")
            (target.setColorAt as Fn).call(target, 0, neu(ns, "Color", 0.25, 0.5, 0.75));
          return disposalEffect(ns, className, sample, target, () =>
            measure(
              () => (target.dispose as Fn).call(target),
              target,
              className === "ReadbackBuffer" ? "maxByteLength" : "id",
            ),
          );
        },
      });
    }
    if (shadowLights.has(className))
      for (const stage of ["light", "map"])
        cases.push({
          id: `${className}.dispose() [${stage} listener exception]`,
          owner: className,
          run(ns, measure) {
            const target = receiver(ns, className);
            const light = target as unknown as Disposable;
            const shadow = target.shadow as Obj;
            const map = neu(ns, "RenderTarget", 2, 3);
            const pass = neu(ns, "RenderTarget", 4, 5);
            shadow.map = map;
            shadow.mapPass = pass;
            const owner = stage === "light" ? light : (map as unknown as Disposable);
            const marker = new Error("shadow listener failed");
            const log: number[] = [];
            const thrown: DisposeEvent[] = [];
            const fail = (event: DisposeEvent) => {
              thrown.push(event);
              log.push(1, Number(event.target === owner));
              throw marker;
            };
            owner.addEventListener("dispose", fail);
            for (const [i, value] of [light, map, pass, map.texture, pass.texture].entries()) {
              (value as Disposable).addEventListener("dispose", function (this: unknown, event) {
                log.push(i + 2, Number(this === value && event.target === value));
              });
            }
            const retained = () =>
              log.push(
                Number(thrown[0]?.target === owner),
                Number(target.shadow === shadow),
                Number(shadow.map === map),
                Number(shadow.mapPass === pass),
              );
            try {
              measure(() => light.dispose(), target);
            } catch (error) {
              if (!String(error).includes(marker.message)) throw error;
              log.push(7, Number(error === marker));
            }
            retained();
            owner.removeEventListener("dispose", fail);
            log.push(8, Number(light.dispose() === undefined));
            retained();
            return new ObservedEffect(log);
          },
        });
    if (["BufferGeometry", "BufferAttribute", "Object3D"].includes(className))
      cases.push({
        id: `${className}.dispose() [listener exception]`,
        owner: className,
        run(ns, measure) {
          const target = receiver(ns, className) as unknown as Disposable;
          const marker = new Error("dispose listener failed");
          const log: number[] = [];
          const thrown: DisposeEvent[] = [];
          const fail = (event: DisposeEvent) => {
            thrown.push(event);
            log.push(1, Number(event.target === target));
            throw marker;
          };
          target.addEventListener("dispose", fail);
          target.addEventListener("dispose", () => log.push(2));
          try {
            measure(() => target.dispose());
          } catch (error) {
            if (!String(error).includes(marker.message)) throw error;
            log.push(3, Number(error === marker));
          }
          target.removeEventListener("dispose", fail);
          log.push(
            4,
            Number(thrown[0]?.target === target),
            Number(target.dispose() === undefined),
            Number(thrown[0]?.target === target),
          );
          return new ObservedEffect(log);
        },
      });
    if (className === "LightShadow") {
      for (const copy of [false, true])
        cases.push({
          id: copy ? "LightShadow.copy(LightShadow) [camera]" : "LightShadow.clone() [camera]",
          owner: className,
          run(ns, measure) {
            const { PerspectiveCamera } = ns as typeof import("three");
            const RenderTarget = ns.RenderTarget as new (
              width: number,
              height: number,
            ) => import("three").RenderTarget;
            const camera = new PerspectiveCamera(63, 2, 0.25, 23);
            camera.position.x = 5;
            camera.userData.tag = { value: 7 };
            const child = new PerspectiveCamera();
            child.userData.tag = 13;
            camera.add(child);
            const raw = neu(ns, className, camera);
            const source = raw as unknown as import("three").LightShadow;
            source.map = new RenderTarget(3, 4);
            source.mapPass = new RenderTarget(4, 5);
            source.mapSize.set(17, 19);
            source.mapType = 1016;
            source.intensity = 0.75;
            source.bias = -0.125;
            source.normalBias = 0.25;
            source.radius = 3;
            source.blurSamples = 11;
            source.autoUpdate = false;
            source.needsUpdate = true;
            source.matrix.makeTranslation(1, 2, 3);
            const old = new PerspectiveCamera(37);
            const receiver = copy ? neu(ns, className, old) : raw;
            const target = receiver as unknown as typeof source;
            const before = target.mapSize;
            const retained = new RenderTarget(7, 2);
            if (copy) target.mapPass = retained;
            const slots = raw as Record<string, unknown>;
            const bias = { isNode: true };
            const filter = () => bias;
            const bound = { isNode: true };
            slots.biasNode = bias;
            slots.filterNode = filter;
            slots.shadowNode = { isNode: true };
            if (copy) (receiver as Record<string, unknown>).shadowNode = bound;
            const answer = measure(
              () => (copy ? target.copy(source) : source.clone()),
              receiver,
              "bias",
            ) as typeof source;
            const resultSlots = answer as unknown as Record<string, unknown>;
            slots.biasNode = null;
            slots.filterNode = null;
            const view = answer.camera as import("three").PerspectiveCamera;
            const values = [
              Number(answer !== source),
              Number(answer === target),
              Number(resultSlots.biasNode === bias),
              Number(resultSlots.filterNode === filter),
              Number(resultSlots.shadowNode === (copy ? bound : null)),
              Number(slots.biasNode === null && slots.filterNode === null),
              Number(view !== camera && view !== old && answer.getCamera() === view),
              Number(view instanceof PerspectiveCamera),
              old.fov,
              view.children.length,
              Number(view.children[0] !== child),
              Number(view.children[0]?.userData.tag === 13),
              answer.mapType,
              view.fov,
              view.far,
              view.position.x,
              Number(view.userData.tag !== camera.userData.tag),
              Number((view.userData.tag as { value?: number } | undefined)?.value),
              Number(answer.map === null),
              Number(answer.mapPass === (copy ? retained : null)),
              Number(answer.mapSize === before),
              Number(answer.mapSize !== source.mapSize),
              answer.mapSize.x,
              answer.mapSize.y,
              answer.intensity,
              answer.bias,
              answer.normalBias,
              answer.radius,
              answer.blurSamples,
              Number(answer.autoUpdate),
              Number(answer.needsUpdate),
              ...answer.matrix.elements,
            ];
            view.position.x = 31;
            answer.mapSize.x = 97;
            return new ObservedEffect([...values, camera.position.x, source.mapSize.x]);
          },
        });
      cases.push({
        id: "LightShadow.clone() [orthographic camera]",
        owner: className,
        run(ns, measure) {
          const { OrthographicCamera } = ns as typeof import("three");
          const camera = new OrthographicCamera(-4, 6, 3, -7, 0.5, 37);
          camera.position.set(1, 2, 3);
          const raw = neu(ns, className, camera);
          const shadow = raw as unknown as import("three").LightShadow;
          shadow.mapSize.set(19, 31);
          const copy = measure(() => shadow.clone(), raw, "bias") as typeof shadow;
          const view = copy.camera as import("three").OrthographicCamera;
          if (!shadow.camera) throw Error("LightShadow lost the source camera");
          const values = [
            Number(copy !== shadow),
            Number(copy.constructor === shadow.constructor),
            Number(view !== camera),
            Number(camera === shadow.camera),
            Number(view !== shadow.camera),
            Number(view === copy.getCamera()),
            Number(view instanceof OrthographicCamera),
            view.left,
            view.right,
            view.top,
            view.bottom,
            view.near,
            view.far,
            view.position.x,
            view.position.y,
            view.position.z,
            ...view.projectionMatrix.elements,
            Number(copy.mapSize !== shadow.mapSize),
            copy.mapSize.x,
            copy.mapSize.y,
          ];
          view.position.x = 71;
          copy.mapSize.x = 67;
          return new ObservedEffect([
            ...values,
            camera.position.x,
            shadow.camera.position.x,
            shadow.mapSize.x,
          ]);
        },
      });
      for (const child of [false, true])
        cases.push({
          id: `LightShadow.copy(LightShadow) [circular ${child ? "child" : "camera"} data]`,
          owner: className,
          run(ns, measure) {
            const { PerspectiveCamera } = ns as typeof import("three");
            const camera = new PerspectiveCamera(63);
            const nested = new PerspectiveCamera(41);
            camera.add(nested);
            const raw = (child ? nested : camera).userData;
            raw.self = raw;
            const old = new PerspectiveCamera(37);
            const source = neu(ns, className, camera) as unknown as import("three").LightShadow;
            const target = neu(ns, className, old) as unknown as typeof source;
            source.bias = 0.25;
            source.mapSize.set(7, 9);
            target.bias = 0.75;
            target.mapSize.set(17, 19);
            const held = target.mapSize;
            let circular = false;
            try {
              // The game metadata may reject the copy before the engine runs.
              measure(() => target.copy(source));
            } catch (error) {
              if (!(error instanceof TypeError) || !/circular|cyclic/iu.test(error.message))
                throw error;
              circular = true;
            }
            return new ObservedEffect([
              Number(circular),
              Number(target.camera === old),
              Number(target.getCamera() === old),
              Number(target.mapSize === held),
              target.mapSize.x,
              target.mapSize.y,
              target.bias,
              Number(source.camera === camera),
              Number(camera.children[0] === nested),
              Number(raw.self === raw),
              source.bias,
            ]);
          },
        });
      cases.push({
        id: "new LightShadow(PerspectiveCamera) [state]",
        run(ns, measure) {
          const camera = neu(ns, "PerspectiveCamera");
          const shadow = measure(() => neu(ns, className, camera)) as Obj;
          const other = neu(ns, className);
          const values = [
            Number(shadow.camera === camera),
            Number("userData" in shadow),
            Number((shadow.getCamera as Fn).call(shadow, 7) === camera),
            Number(other.camera === undefined),
            Number((other.getCamera as Fn).call(other) === undefined),
            Number(shadow.mapSize !== other.mapSize),
            Number(shadow.matrix !== other.matrix),
          ];
          shadow.camera = null;
          values.push(Number((shadow.getCamera as Fn).call(shadow) === null));
          shadow.camera = undefined;
          values.push(
            Number(shadow.camera === undefined),
            Number((shadow.getCamera as Fn).call(shadow) === undefined),
          );
          const next = neu(ns, "OrthographicCamera");
          shadow.camera = next;
          shadow.blurSamples = 19;
          shadow.mapType = 1016;
          const size = shadow.mapSize as import("three").Vector2;
          size.set(64, 128);
          return new ObservedEffect([
            ...values,
            Number((shadow.getCamera as Fn).call(shadow) === next),
            Number(shadow.camera === next),
            Number(shadow.mapSize === size),
            size.x,
            size.y,
            (other.mapSize as import("three").Vector2).x,
            Number(shadow.blurSamples),
            Number(other.blurSamples),
            Number(shadow.mapType),
            Number(other.mapType),
          ]);
        },
      });
      cases.push({
        id: "LightShadow.getViewport(0) [live]",
        owner: className,
        run(ns, measure) {
          const raw = neu(ns, className);
          const shadow = raw as unknown as import("three").LightShadow;
          const viewport = measure(() => shadow.getViewport(0), raw, "bias") as NonNullable<
            ReturnType<typeof shadow.getViewport>
          >;
          const values = [viewport.x, viewport.y, viewport.z, viewport.w];
          viewport.set(2, 3, 5, 7);
          const held = shadow.getViewport(0);
          if (!held) throw Error("Missing retained LightShadow viewport");
          return new ObservedEffect([
            ...values,
            Number(held === viewport),
            held.x,
            held.y,
            held.z,
            held.w,
            shadow.getViewportCount(),
            Number(shadow.getViewport(1) === undefined),
          ]);
        },
      });
    }
    if (className === "BundleGroup" || className === "ClippingGroup") {
      cases.push({
        id: `new ${className}()`,
        owner: className,
        run(ns, measure) {
          const { Group, BundleGroup, ClippingGroup } = ns as typeof import("three/webgpu");
          const Type = className === "BundleGroup" ? BundleGroup : ClippingGroup;
          const group = measure(() => new Type()) as InstanceType<typeof Type>;
          const other = new Type();
          const values = [
            Number(group !== other && group.id !== other.id),
            Number(group instanceof Group && group.constructor === Type),
            Number(group.isObject3D && group.isGroup),
            Number(group.type === (className === "BundleGroup" ? "BundleGroup" : "Group")),
            Number(group.parent === null),
            Number(group.children !== other.children),
            group.children.length,
            Number(group.position !== other.position),
            ...group.matrixWorld.elements,
          ];
          if ("isClippingGroup" in group && "isClippingGroup" in other) {
            values.push(
              Number(group.isClippingGroup),
              Number(group.enabled),
              Number(group.clipIntersection),
              Number(group.clipShadows),
              group.clippingPlanes.length,
              Number(group.clippingPlanes !== other.clippingPlanes),
            );
            group.enabled = false;
            values.push(Number(other.enabled));
          } else if ("isBundleGroup" in group && "isBundleGroup" in other) {
            values.push(Number(group.isBundleGroup), Number(group.static), group.version);
            group.needsUpdate = true;
            values.push(group.version, other.version);
          }
          return new ObservedEffect(values);
        },
      });
    }
    if (className === "BundleGroup") {
      cases.push({
        id: "new BundleGroup() [graph]",
        run(ns, measure) {
          const { BundleGroup, Group } = ns as typeof import("three/webgpu");
          const group = measure(() => new BundleGroup()) as InstanceType<typeof BundleGroup>;
          const parent = new Group();
          parent.add(group);
          return new ObservedEffect([
            Number(group.constructor === BundleGroup),
            Number(group instanceof Group),
            Number(
              group.isObject3D === true && group.isGroup === true && group.isBundleGroup === true,
            ),
            Number(group.type === "BundleGroup"),
            Number(group.static === true),
            group.version,
            Number(group.parent === parent && parent.children[0] === group),
            Number(parent.getObjectById(group.id) === group),
            Number("needsUpdate" in group),
            Number("needsUpdate" in parent),
          ]);
        },
      });
      for (const copy of [false, true])
        cases.push({
          id: copy ? "BundleGroup.copy(BundleGroup) [revision]" : "BundleGroup.clone() [revision]",
          owner: className,
          run(ns, measure) {
            const { BundleGroup } = ns as typeof import("three/webgpu");
            const source = new BundleGroup();
            source.static = false;
            source.needsUpdate = true;
            source.needsUpdate = true;
            const child = new BundleGroup();
            child.userData.marker = 19;
            source.add(child);
            const target = copy ? new BundleGroup() : source;
            if (copy) target.needsUpdate = true;
            const before = target.static;
            const result = measure(
              () => (copy ? target.copy(source) : target.clone()),
              target as unknown as Obj,
            ) as typeof source;
            const nested = result.children[0];
            const visited: number[] = [];
            result.traverse((node) => visited.push(node === result ? 1 : node === nested ? 2 : 0));
            child.userData.marker = 31;
            const values = [
              Number(before),
              Number(result === target),
              Number(result !== source),
              Number(result instanceof BundleGroup),
              Number(result.static === false),
              result.version,
              source.version,
              result.children.length,
              Number(nested instanceof BundleGroup && nested !== child),
              Number(nested?.parent === result),
              Number(nested?.userData.marker === 19),
              ...visited,
            ];
            result.needsUpdate = true;
            return new ObservedEffect([...values, result.version, source.version]);
          },
        });
    }
    if (sample.isMaterial && typeof upstream.Plane === "function")
      cases.push(...materialPlaneCases(className));
    if (className === "ClippingGroup") {
      cases.push({
        owner: className,
        id: "ClippingGroup.clippingPlanes = Array<Plane> [sparse]",
        run(ns, measure) {
          const { ClippingGroup, Plane } = ns as typeof import("three/webgpu");
          const group = new ClippingGroup();
          const initial = group.clippingPlanes;
          const first = new Plane();
          const last = new Plane();
          initial.push(first);
          const sparse = new Array<InstanceType<typeof Plane>>(3);
          sparse[2] = last;
          measure(
            () => {
              group.clippingPlanes = sparse;
            },
            group as unknown as Obj,
          );
          initial.pop();
          const held = group.clippingPlanes;
          const values = [
            Number(held === sparse),
            held.length,
            Number(0 in held),
            Number(1 in held),
            Number(held[2] === last),
          ];
          sparse[1] = last;
          values.push(
            Number(group.clippingPlanes === held),
            Number(group.clippingPlanes[1] === last),
            Number(0 in held),
          );
          held[0] = first;
          const filled = group.clippingPlanes;
          last.constant = -13;
          values.push(
            Number(filled === sparse),
            filled.length,
            Number(filled[0] === first),
            Number(filled[1] === last),
            Number(filled[2] === last),
            filled[1]?.constant ?? Number.NaN,
          );
          const empty = new Array<InstanceType<typeof Plane>>(2);
          group.clippingPlanes = empty;
          sparse.pop();
          const current = group.clippingPlanes;
          values.push(
            Number(current === empty),
            current.length,
            Number(0 in current),
            Number(1 in current),
          );
          empty[1] = first;
          empty[0] = last;
          const restored = group.clippingPlanes;
          values.push(
            Number(restored === empty),
            Number(restored[0] === last),
            Number(restored[1] === first),
          );
          return new ObservedEffect(values);
        },
      });
      for (const copy of [false, true])
        cases.push({
          owner: className,
          id: copy
            ? "ClippingGroup.copy(ClippingGroup) [planes]"
            : "ClippingGroup.clone() [planes]",
          run(ns, measure) {
            const { ClippingGroup, Group, Plane } = ns as typeof import("three/webgpu");
            const source = new ClippingGroup();
            const child = new ClippingGroup();
            source.add(child);
            source.enabled = false;
            source.clipIntersection = true;
            source.clipShadows = true;
            const original = new Plane();
            source.clippingPlanes.push(original);
            child.clipShadows = true;
            const receiver = copy ? new ClippingGroup() : source;
            const prior = receiver.clippingPlanes;
            const left = new Plane();
            const right = new Plane();
            if (copy) prior.push(left, right);
            const result = measure(
              () => (copy ? receiver.copy(source) : source.clone()),
              receiver as unknown as Obj,
            ) as typeof source;
            const nested = result.children[0] as typeof child;
            return new ObservedEffect([
              Number(result !== source),
              Number(result === receiver),
              Number(result instanceof Group && result instanceof ClippingGroup),
              Number(result.type === "Group"),
              Number(result.isGroup && result.isClippingGroup),
              Number(result.enabled),
              Number(result.clipIntersection),
              Number(result.clipShadows),
              result.clippingPlanes.length,
              Number(result.clippingPlanes === prior),
              Number(result.clippingPlanes[0] === left),
              Number(result.clippingPlanes[1] === right),
              Number(source.clippingPlanes[0] === original),
              Number(result.clippingPlanes !== source.clippingPlanes),
              Number(
                nested instanceof ClippingGroup && nested !== child && nested.parent === result,
              ),
              Number(nested.clipShadows),
              Number(child.clipShadows),
              Number(source.enabled),
              Number(source.clipIntersection),
              Number(source.clipShadows),
              source.clippingPlanes.length,
            ]);
          },
        });
    }
    if (className === "ProjectorLight")
      for (const aspect of [0, -2, 1.75, null])
        cases.push({
          owner: className,
          id: `${className}.aspect = ${aspect}`,
          run(ns, measure) {
            const light = receiver(ns, className);
            const peer = receiver(ns, className);
            light.aspect = 3;
            measure(() => {
              light.aspect = aspect;
            }, light);
            return new ObservedEffect([
              Number(light.aspect === aspect),
              Number(peer.aspect === null),
            ]);
          },
        });
    if (spotLights.has(className)) {
      cases.push({
        owner: className,
        id: `${className}.copy(self, false) [metadata]`,
        run(ns, measure) {
          const { AnimationClip, Object3D, Texture } = ns as typeof import("three");
          const light = receiver(ns, className) as unknown as import("three").SpotLight;
          const child = new Object3D();
          light.add(child);
          const { target, shadow } = light;
          const map = new Texture();
          const profile = new Texture();
          light.map = map;
          if (className === "IESSpotLight") Reflect.set(light, "iesMap", profile);
          if (className === "ProjectorLight") Reflect.set(light, "aspect", 2.25);
          const clip = new AnimationClip("retained", 1, []);
          type Animated = import("three").Object3D & {
            animations: import("three").AnimationClip[];
          };
          const original = ([light, target, shadow.camera] as Animated[]).map((node, index) => {
            const nested = { tag: 17 + index };
            node.userData = { nested };
            node.animations = [clip];
            return { data: node.userData, nested, clips: node.animations };
          });
          const copied = measure(() => light.copy(light, false), light as unknown as Obj);
          const values = [
            Number(copied === light),
            Number(light.target !== target),
            Number(light.shadow !== shadow),
            Number(light.shadow.camera !== shadow.camera),
            Number(light.map === map),
            Number(Reflect.get(light, "iesMap") === profile),
            Number(Reflect.get(light, "aspect") === 2.25),
            light.children.length,
            Number(light.children[0] === child && child.parent === light),
          ];
          for (const [index, node] of (
            [light, light.target, light.shadow.camera] as Animated[]
          ).entries()) {
            const old = original[index];
            if (!old) throw Error("Missing original light metadata");
            values.push(
              Number(node.userData !== old.data),
              Number(node.userData.nested !== old.nested),
              node.userData.nested?.tag ?? -1,
              Number(node.animations !== old.clips),
              node.animations.length,
              Number(node.animations[0] === clip),
            );
            if (node.userData.nested) node.userData.nested.tag = -9;
            node.animations.length = 0;
            values.push(old.nested.tag, old.clips.length);
          }
          return new ObservedEffect(values);
        },
      });
      for (const part of ["target", "shadow camera"])
        cases.push({
          owner: className,
          id: `${className}.copy(${className}, false) [circular ${part} data]`,
          run(ns, measure) {
            const { Texture } = ns as typeof import("three");
            const source = receiver(ns, className) as unknown as import("three").SpotLight;
            const light = receiver(ns, className) as unknown as typeof source;
            const { target, shadow } = light;
            const camera = shadow.camera;
            const map = new Texture();
            const old = new Texture();
            source.map = map;
            light.map = old;
            if (className === "IESSpotLight") {
              Reflect.set(source, "iesMap", old);
              Reflect.set(light, "iesMap", map);
            }
            if (className === "ProjectorLight") {
              Reflect.set(light, "aspect", 0.5);
              Reflect.set(source, "aspect", 1.75);
            }
            source.position.z = 23;
            source.userData = { nested: { tag: 31 } };
            source.intensity = 7;
            source.decay = 5;
            source.target.position.y = 29;
            source.target.userData = { marker: 41 };
            source.shadow.bias = 0.25;
            target.position.y = -11;
            shadow.bias = 0.75;
            const bad = (part === "target" ? source.target : source.shadow.camera).userData;
            bad.self = bad;
            let circular = false;
            try {
              // The metadata copy can fail after earlier assignments but before later slots.
              measure(() => light.copy(source, false));
            } catch (error) {
              if (!(error instanceof TypeError) || !/circular|cyclic/iu.test(error.message))
                throw error;
              circular = true;
            }
            return new ObservedEffect([
              Number(circular),
              light.position.z,
              light.intensity,
              light.decay,
              light.userData.nested?.tag ?? -1,
              Number(light.userData.nested !== source.userData.nested),
              Number(light.target === target),
              Number(light.target !== source.target),
              light.target.position.y,
              light.target.userData.marker ?? -1,
              Number(light.map === map),
              Number(light.map === old),
              Number(light.shadow === shadow),
              Number(light.shadow.camera === camera),
              Number(shadow.camera === camera),
              light.shadow.bias,
              Number(Reflect.get(light, "iesMap") === map),
              Number(Reflect.get(light, "aspect") === 0.5),
              target.position.y,
              shadow.bias,
              Number(bad.self === bad),
              Number(source.map === map),
              Number(Reflect.get(source, "iesMap") === old),
              source.target.position.y,
              source.shadow.bias,
            ]);
          },
        });
    }
    if (className === "PointLight" || spotLights.has(className) || className === "RectAreaLight")
      for (const power of [0, -2, 11.5])
        cases.push({
          id: `${className}.power = ${power}`,
          owner: className,
          run(ns, measure) {
            const light = receiver(ns, className);
            light.intensity = 2;
            if (className === "RectAreaLight") {
              light.width = 2.5;
              light.height = 7;
            }
            const initial = Number(light.power);
            measure(() => {
              light.power = power;
            }, light);
            const values = [initial, Number(light.power), Number(light.intensity)];
            light.intensity = 3;
            values.push(Number(light.power));
            if (className === "RectAreaLight") {
              light.width = 0;
              light.power = power;
              values.push(
                Number(Number.isNaN(light.power)),
                Number(Number.isNaN(light.intensity)),
                Number(light.intensity === Number.POSITIVE_INFINITY),
                Number(light.intensity === Number.NEGATIVE_INFINITY),
              );
            }
            return new ObservedEffect(values);
          },
        });
    if (/^(?:IndirectStorage|Storage|StorageInstanced)BufferAttribute$/u.test(className))
      cases.push(...storageAttributeCases(className));
    if (className === "InstancedBufferAttribute" || className === "StorageInstancedBufferAttribute")
      cases.push(...divisorCases(className));
    if (sample.isBufferGeometry && typeof upstream.IndirectStorageBufferAttribute === "function")
      cases.push(...indirectCases(className));
    if (className === "DataArrayTexture")
      cases.push({
        owner: className,
        id: "DataArrayTexture.layerUpdates = Set",
        run(ns, measure) {
          const target = receiver(ns, className);
          const prior = target.layerUpdates as Set<number>;
          prior.add(3);
          const external = new Set([2, 0]);
          measure(
            () => {
              target.layerUpdates = external;
            },
            target,
            "version",
          );
          const values = layerState(target, external);
          external.delete(0);
          (target.addLayerUpdate as Fn).call(target, 1);
          values.push(...layerState(target, external), external.size, ...external);
          (target.clearLayerUpdates as Fn).call(target);
          return new ObservedEffect([
            ...values,
            ...layerState(target, external),
            external.size,
            prior.size,
            ...prior,
          ]);
        },
      });
    if (className === "Texture" || className === "DataArrayTexture")
      for (const depth of [1, 3]) {
        const args =
          className === "Texture"
            ? `{ width: 1, height: 1, depth: ${depth} }`
            : `Uint8Array, 1, 1, ${depth}`;
        cases.push({
          owner: className,
          id: `new ${className}(${args}) [array flag]`,
          run(ns, measure) {
            const input =
              className === "Texture"
                ? [{ width: 1, height: 1, depth }]
                : [new Uint8Array(4 * depth), 1, 1, depth];
            const target = measure(() => neu(ns, className, ...input)) as Obj;
            const image = target.image as Obj;
            const flags = () => [
              Number(target.isArrayTexture === true),
              Number(target.isArrayTexture === false),
              Number(target.isPMREMTexture === false),
            ];
            const values = [Number(image.depth), ...flags()];
            image.depth = depth === 1 ? 3 : 1;
            return new ObservedEffect([...values, ...flags()]);
          },
        });
      }
    if (
      (className === "Mesh" || className === "Raycaster") &&
      typeof upstream.BufferGeometry === "function" &&
      typeof upstream.BufferAttribute === "function" &&
      typeof upstream.Mesh === "function" &&
      typeof upstream.MeshBasicMaterial === "function" &&
      typeof upstream.Vector3 === "function"
    )
      cases.push(...retainedGeometryCases(className));
    if (
      (className === "Mesh" || className === "InstancedMesh" || className === "SkinnedMesh") &&
      typeof upstream.BufferGeometry === "function" &&
      typeof upstream.BufferAttribute === "function" &&
      typeof upstream.MeshBasicMaterial === "function" &&
      typeof upstream.Vector3 === "function" &&
      typeof upstream.Raycaster === "function" &&
      (className !== "SkinnedMesh" ||
        (typeof upstream.Bone === "function" && typeof upstream.Skeleton === "function"))
    )
      cases.push(retainedMaterialCase(className));
    if (className === "AnimationClip") {
      for (const mode of [2500, 2501, 0, 2.5, -1]) {
        for (const construct of [false, true])
          cases.push({
            id: construct
              ? `new AnimationClip('mode', 1, [], ${mode})`
              : `AnimationClip.blendMode = ${mode}`,
            owner: className,
            run(ns, measure) {
              const clip = construct
                ? (measure(() => neu(ns, className, "mode", 1, [], mode)) as Obj)
                : neu(ns, className, "mode", 1, []);
              if (!construct)
                measure(
                  () => {
                    clip.blendMode = mode;
                  },
                  clip,
                  "name",
                );
              const clone = (clip.clone as Fn).call(clip) as Obj;
              const saved = (clip.toJSON as Fn).call(clip) as Obj;
              const before = clip.blendMode;
              clip.blendMode = mode === 2500 ? 2501 : 2500;
              return new ObservedEffect([
                Number(Object.is(before, mode)),
                Number(clone !== clip),
                Number(Object.is(clone.blendMode, mode)),
                Number(Object.is(saved.blendMode, mode)),
                Number(Object.is(clip.blendMode, mode === 2500 ? 2501 : 2500)),
              ]);
            },
          });
      }
    }
    if (className === "BatchedMesh")
      cases.push(...batchQueries(), batchCompaction(), batchViews(), batchPicks());
    if (className === "Skeleton") cases.push(skeletonCase("boneMatrices", true));
    if (className === "PerspectiveCamera" || className === "OrthographicCamera")
      for (const copy of [false, true])
        for (const clear of [false, true]) cases.push(cameraReplacement(className, copy, clear));
    const start = cases.length;
    const typedAs = catalogAncestors(classes, upstream[className] as Ctor);
    cases.push(
      ...constructorCases(
        className,
        classes.get(className) ??
          (className === "ProjectorLight" ? classes.get("SpotLight") : undefined),
        ungenerated,
      ),
      ...methodCases(classes, className, typedAs, sample, untyped, ungenerated),
      ...fieldCases(classes, className, typedAs, sample),
    );
    if (className === "LightProbe" || className === "SphericalHarmonics3") {
      // Strengthen matching generic calls in place and retain all other signatures.
      for (const probe of className === "LightProbe" ? lightProbeCases() : harmonicCases()) {
        const index = cases.slice(start).findIndex(({ id }) => id === probe.id);
        if (index === -1) cases.push(probe);
        else cases[start + index] = probe;
      }
    }
  }
  return { cases, untyped, ungenerated };
}

/** The comparable part of an answer: scalars as they are, an object as its kind, nothing else. */
function scalar(value: unknown): unknown {
  if (value === null || value === undefined) return value === null ? "null" : "undefined";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string")
    return value;
  if (typeof value === "function") return "function";
  return "object";
}

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number")
    return (
      Object.is(a, b) ||
      (Number.isFinite(a) &&
        Number.isFinite(b) &&
        !(a === 0 && b === 0) &&
        Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a)))
    );
  return a === b;
}

/** The engine-side message with the per-call noise cut, so one root cause is one group. */
export function groupKey(detail: string): string {
  return detail
    .replace(/^Error: /u, "")
    .replace(/\b\d+(\.\d+)?\b/gu, "#")
    .slice(0, 160);
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0] ?? text;
}

/** The engine's refusal of a class upstream builds, as one gap; null when the engine builds it too. */
function classGap(upstream: Ns, ns: Ns, owner: string): IGap | "upstream-refused" | null {
  try {
    receiver(upstream, owner);
  } catch {
    return "upstream-refused";
  }
  try {
    receiver(ns, owner);
    return null;
  } catch (error) {
    return { id: `new ${owner}()`, kind: "class", detail: firstLine(error) };
  }
}

const MISSING = /TN_SWEEP_MISSING|is not a function|TN_NATIVE_UNBOUND|TN_NATIVE_UNCATALOGUED/u;

/** One case on the engine against upstream's answer: a gap, or null when they agree. */
function compareCase(one: ICase, expected: unknown, ns: Ns, measure: Measure): IGap | null {
  try {
    const actual = one.run(ns, measure);
    if (expected instanceof ObservedEffect || actual instanceof ObservedEffect) {
      if (
        expected instanceof ObservedEffect &&
        actual instanceof ObservedEffect &&
        expected.values.length > 0 &&
        expected.values.length === actual.values.length &&
        expected.values.every((v, i) => Number.isFinite(v) && same(v, actual.values[i]))
      )
        return null;
      return { id: one.id, kind: "mismatch", detail: "void return or receiver state differs" };
    }
    if (
      same(scalar(expected), scalar(actual)) &&
      typeof expected === typeof actual &&
      (expected === null) === (actual === null)
    )
      return null;
    return {
      id: one.id,
      kind: "mismatch",
      detail: `three ${String(scalar(expected))}, engine ${String(scalar(actual))}`,
    };
  } catch (error) {
    const detail = firstLine(error);
    return { id: one.id, kind: MISSING.test(detail) ? "missing" : "throws", detail };
  }
}

type Verdict = IGap["kind"] | "pass" | "class-blocked" | "upstream-refused" | "unsupported";
type Outcomes = Record<string, Verdict>;

export function runCases(cases: readonly ICase[], upstream: Ns, engine: () => Ns, trace?: Trace) {
  const gaps: IGap[] = [];
  const crossings: Record<string, string[]> = {};
  const sites: Record<string, string[]> = {};
  const dispatches: Record<string, { method: string; site: string; setter?: true }> = {};
  const sameReceiver: Record<string, boolean> = {};
  const bodies: Record<string, string[]> = {};
  const probes: Outcomes = Object.create(null);
  const outcomes: Outcomes = {};
  let compared = 0;
  let refused = 0;
  let ns = engine();
  for (const one of cases) {
    if (Object.hasOwn(outcomes, one.id)) throw Error(`Duplicate sweep case ${one.id}`);
    if (one.owner !== undefined) {
      const probe = one.owner;
      if (!Object.hasOwn(probes, probe)) {
        const gap = classGap(upstream, ns, one.owner);
        probes[probe] = gap === "upstream-refused" ? gap : (gap?.kind ?? "pass");
        if (gap && gap !== "upstream-refused") gaps.push(gap);
      }
      if (probes[probe] !== "pass") {
        outcomes[one.id] = "class-blocked";
        continue;
      }
    }
    let expected: unknown;
    try {
      expected = one.run(upstream, direct);
    } catch {
      outcomes[one.id] = "upstream-refused";
      refused += 1;
      continue;
    }
    // Include only the operation. Constructors, argument setup and result reads can cross independently.
    let measured = false;
    const measure: Measure = (call, receiver, identityField = "id") => {
      if (measured) throw Error("Repeated differential measurement");
      measured = true;
      if (!trace) return call();
      trace(true);
      try {
        if (receiver) {
          void receiver[identityField];
          trace(true);
        }
        return call();
      } finally {
        const lines = trace(false).split("\n").filter(Boolean);
        crossings[one.id] = lines.filter((line) => !line.startsWith("@"));
        sameReceiver[one.id] =
          !!receiver &&
          lines
            .find((line) => line.startsWith("@body ") || line.startsWith("@self "))
            ?.startsWith("@self ") === true;
        const first = lines.findIndex((line) => line.startsWith("@self "));
        const call = lines[first - 2];
        const site = lines[first - 1];
        if (
          sameReceiver[one.id] &&
          call?.startsWith("@call ") &&
          site?.startsWith("@site ") &&
          lines.filter((line) => line === call).length === 1 &&
          lines.filter((line) => line === site).length === 1
        ) {
          dispatches[one.id] = { method: call.slice(6), site: site.slice(6) };
        }
        // A setter must be the sole binding, immediately followed by its own implementation.
        if (
          sameReceiver[one.id] &&
          first === 2 &&
          call?.startsWith("@call ") &&
          site?.startsWith("@setsite ") &&
          lines.filter((line) => /^@(call|site|setsite) /u.test(line)).length === 2
        ) {
          dispatches[one.id] = { method: call.slice(6), site: site.slice(9), setter: true };
        }
        bodies[one.id] = lines
          .filter((line) => line.startsWith("@body ") || line.startsWith("@self "))
          .map((line) => line.slice(6));
        sites[one.id] = lines
          .filter((line) => line.startsWith("@site ") || line.startsWith("@setsite "))
          .map((line) => line.slice(line.indexOf(" ") + 1));
      }
    };
    const gap = compareCase(one, expected, ns, measure);
    // Matching object kinds cannot establish state or identity.
    const opaque =
      expected === undefined ||
      (!(expected instanceof ObservedEffect) &&
        expected !== null &&
        (typeof expected === "object" || typeof expected === "function"));
    outcomes[one.id] = gap?.kind ?? (opaque ? "unsupported" : "pass");
    if (outcomes[one.id] !== "unsupported") compared += 1;
    if (gap === null) continue;
    gaps.push(gap);
    // A trap leaves the Wasm instance unusable: start the next case on a fresh one.
    if (
      gap.detail.includes("RuntimeError") ||
      /memory access out of bounds|unreachable/u.test(gap.detail)
    )
      ns = engine();
  }
  return {
    gaps,
    compared,
    refused,
    outcomes,
    probes,
    crossings,
    sites,
    bodies,
    sameReceiver,
    dispatches,
  };
}

export function runSweep(
  upstream: Ns,
  entries: readonly ICatalogClass[],
  engine: () => Ns,
  trace?: Trace,
) {
  const classes = new Map(
    entries.filter((entry) => entry.kind === "class").map((entry) => [entry.name, entry]),
  );
  const { cases, untyped, ungenerated } = buildCases(upstream, classes);
  if (!cases.length) throw Error("Empty differential sweep");
  return { ...runCases(cases, upstream, engine, trace), untyped, ungenerated };
}
export { type Ns, type ICatalogClass, type IGap, argumentLists } from "./sweep-shapes.js";
