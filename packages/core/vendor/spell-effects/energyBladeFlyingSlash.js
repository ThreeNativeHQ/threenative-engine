// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/energyBladeFlyingSlash.js
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const exports = {};
const THREE = three;

Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
//#region \0rolldown/runtime.js
	var __create = Object.create;
	var __defProp = Object.defineProperty;
	var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
	var __getOwnPropNames = Object.getOwnPropertyNames;
	var __getProtoOf = Object.getPrototypeOf;
	var __hasOwnProp = Object.prototype.hasOwnProperty;
	var __copyProps = (to, from, except, desc) => {
		if (from && typeof from === "object" || typeof from === "function") {
			for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) {
					__defProp(to, key, {
						get: ((k) => from[k]).bind(null, key),
						enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
					});
				}
			}
		}
		return to;
	};
	var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
		value: mod,
		enumerable: true
	}) : target, mod));

//#endregion
three = __toESM(three, 1);

//#region src/effects/option-values.js
/** @param {unknown} value @param {number} min @param {number} max @param {number} fallback */
	function finiteRange(value, min, max, fallback) {
		return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
	}

//#endregion
//#region src/effects/energy-blade-flying-slash-runtime.js
/**
	* ============================================================================
	* EnergyBladeFlyingSlashVFX — 電影級「8 連發異形異弧能量劍刃飛斬＋逐擊連爆」模組
	* ============================================================================
	* 支援 1 ~ 16 道完全不同角度、大小與弧度的體積能量劍氣逐一高速飛出：
	*  - 每道飛斬（0..7）各自擁有獨立建構的弧度曲線（緊銳弧、寬鐮弧、深鉤月、低掃刃、昂揚巨月等）、獨立尺幅與獨立傾角，飛行中本體零變形、僅尾部粒子流動。
	*  - 每一擊命中目標皆於受擊點爆開 5 道不同造型、角度、大小與弧度的二次能量飛斬（無衝擊波環、無球體爆炸、無煙霧、無 Impact Frame），搭配刀鋒切線、動漫黑墨線與彈跳碎石收尾。
	*  - 零逐幀 GC、自訂共用頂點且驗證朝外法線之封閉碎石幾何（避開 IcosahedronGeometry 裂縫與背面裁切錯誤）。
	* ============================================================================
	*/
	var EnergyBladeFlyingSlashVFX = class EnergyBladeFlyingSlashVFX {
		static AUTHORED_SLASHES = 8;
		static MAX_SLASHES = 16;
		static GLSL_NOISE = `
    vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
    vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
    vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

    float snoise(vec2 v) {
      const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                         -0.577350269189626, 0.024390243902439);
      vec2 i  = floor(v + dot(v, C.yy));
      vec2 x0 = v - i + dot(i, C.xx);
      vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
      vec4 x12 = x0.xyxy + C.xxzz;
      x12.xy -= i1;
      i = mod289(i);
      vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
      vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
      m = m * m;
      m = m * m;
      vec3 x = 2.0 * fract(p * C.www) - 1.0;
      vec3 h = abs(x) - 0.5;
      vec3 ox = floor(x + 0.5);
      vec3 a0 = x - ox;
      m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
      vec3 g;
      g.x = a0.x * x0.x + h.x * x0.y;
      g.yz = a0.yz * x12.xz + h.yz * x12.yw;
      return 130.0 * dot(m, g);
    }

    float fbm(vec2 p) {
      float f = 0.0;
      f += 0.55 * snoise(p);
      f += 0.30 * snoise(p * 2.13 + vec2(13.7, 7.1));
      f += 0.15 * snoise(p * 4.31 + vec2(3.2, 19.4));
      return f;
    }
  `;
		static QUALITY_PROFILES = {
			high: {
				particleScale: 1,
				useAura: true,
				burstPerHit: 5,
				lights: false
			},
			medium: {
				particleScale: .65,
				useAura: false,
				burstPerHit: 5,
				lights: false
			},
			low: {
				particleScale: .4,
				useAura: false,
				burstPerHit: 3,
				lights: false
			}
		};
		/** 全域共享無縫 256×256 RGBA 程式化噪點紋理（單次生成 ~1ms，4 人同屏僅佔 256KB 顯存，取代逐像素 5 次 snoise/fbm 運算！） */
		static _getSharedNoiseTexture() {
			if (EnergyBladeFlyingSlashVFX._sharedNoiseTex) return EnergyBladeFlyingSlashVFX._sharedNoiseTex;
			const size = 256;
			const data = new Uint8Array(size * size * 4);
			const hash = (x, y, p) => {
				const xi = (x % p + p) % p;
				const yi = (y % p + p) % p;
				let n = Math.imul(xi, 374761393) + Math.imul(yi, 668265263) + Math.imul(p, 1442695041);
				n = Math.imul(n ^ n >>> 13, 1274126177);
				return ((n ^ n >>> 16) >>> 0) / 4294967295;
			};
			const vnoise = (u, v, freq) => {
				const fx = u * freq, fy = v * freq;
				const x0 = Math.floor(fx), y0 = Math.floor(fy);
				let tx = fx - x0, ty = fy - y0;
				tx = tx * tx * (3 - 2 * tx);
				ty = ty * ty * (3 - 2 * ty);
				const a = hash(x0, y0, freq), b = hash(x0 + 1, y0, freq);
				const c = hash(x0, y0 + 1, freq), d = hash(x0 + 1, y0 + 1, freq);
				return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
			};
			for (let y = 0; y < size; y++) {
				const v = y / size;
				for (let x = 0; x < size; x++) {
					const u = x / size;
					const r = vnoise(u, v, 8) * .65 + vnoise(u, v, 16) * .35;
					const g = vnoise(u, v, 16) * .55 + vnoise(u, v, 32) * .45;
					const b = vnoise(u, v, 4) * .55 + vnoise(u, v, 8) * .3 + vnoise(u, v, 16) * .15;
					const a = vnoise(u, v, 12) * .65 + vnoise(u, v, 24) * .35;
					const idx = (y * size + x) * 4;
					data[idx] = Math.max(0, Math.min(255, Math.round(r * 255)));
					data[idx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
					data[idx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
					data[idx + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
				}
			}
			const tex = new three.DataTexture(data, size, size, three.RGBAFormat);
			tex.wrapS = three.RepeatWrapping;
			tex.wrapT = three.RepeatWrapping;
			tex.minFilter = three.LinearFilter;
			tex.magFilter = three.LinearFilter;
			tex.generateMipmaps = false;
			tex.needsUpdate = true;
			EnergyBladeFlyingSlashVFX._sharedNoiseTex = tex;
			return tex;
		}
		constructor(options = {}) {
			this.duration = options.duration || 2.4;
			this.enableLights = options.enableLights !== void 0 ? !!options.enableLights : false;
			this._noiseTex = EnergyBladeFlyingSlashVFX._getSharedNoiseTexture();
			this.quality = EnergyBladeFlyingSlashVFX.QUALITY_PROFILES[options.quality] ? options.quality : "high";
			this._qProfile = EnergyBladeFlyingSlashVFX.QUALITY_PROFILES[this.quality];
			this.onComplete = typeof options.onComplete === "function" ? options.onComplete : null;
			this.active = false;
			this.elapsed = 0;
			this.origin = (options.origin || new three.Vector3(...ENERGY_BLADE_SLASH.origin)).clone();
			this.target = (options.target || new three.Vector3(...ENERGY_BLADE_SLASH.target)).clone();
			this.flightDir = new three.Vector3().subVectors(this.target, this.origin).normalize();
			this.flightDist = Math.max(.5, this.origin.distanceTo(this.target));
			this.flightYaw = Math.atan2(this.flightDir.x, this.flightDir.z);
			this.params = Object.assign({
				slashCount: 8,
				stagger: .05,
				primaryColor: "#0095ff",
				coreColor: "#e6ffff",
				wakeColor: "#0033cc",
				impactColor: "#ffa933",
				scale: 1,
				glow: 1.15,
				facetSharpness: 1.1,
				shardDensity: 1,
				wakeLength: 1,
				impactForce: 1
			}, options.params || {});
			this.root = new three.Group();
			this.root.name = "EnergyBladeFlyingSlashVFX";
			this._dummy = new three.Object3D();
			this._mat4 = new three.Matrix4();
			this._pos = new three.Vector3();
			this._scale = new three.Vector3();
			this._quat = new three.Quaternion();
			this._euler = new three.Euler();
			this._v1 = new three.Vector3();
			this._v3 = new three.Vector3();
			this._zero = new three.Vector3(0, 0, 0);
			this._mat4B = new three.Matrix4();
			this._quatB = new three.Quaternion();
			this._scaleB = new three.Vector3();
			this._cPrimary = new three.Color(this.params.primaryColor);
			this._cCore = new three.Color(this.params.coreColor);
			this._cDeep = new three.Color(this.params.wakeColor);
			this._cSpark = new three.Color(this.params.impactColor);
			this._cInk = new three.Color(527386);
			this._seed = 202607;
			this._materials = [];
			this._geometries = [];
			this._slashUnits = [];
			this._explosionUnits = [];
			this._activeSlashes = [];
			for (let i = 0; i < EnergyBladeFlyingSlashVFX.MAX_SLASHES; i++) this._activeSlashes.push({
				active: false,
				z: 0,
				fade: 0,
				flyClamped: 0,
				roll: 0,
				xOff: 0,
				yOff: 0
			});
			this._buildAllLayers();
			this.setParams(this.params);
			this.setProgress(.34);
		}
		_rand() {
			this._seed = this._seed * 16807 % 2147483647;
			return (this._seed - 1) / 2147483646;
		}
		_clamp01(x) {
			return x < 0 ? 0 : x > 1 ? 1 : x;
		}
		_smoothstep(e0, e1, x) {
			const t = this._clamp01((x - e0) / (e1 - e0));
			return t * t * (3 - 2 * t);
		}
		_easeOutCubic(t) {
			return 1 - Math.pow(1 - this._clamp01(t), 3);
		}
		_easeOutQuint(t) {
			return 1 - Math.pow(1 - this._clamp01(t), 5);
		}
		_easeInCubic(t) {
			const x = this._clamp01(t);
			return x * x * x;
		}
		getTimingInfo() {
			return slashTiming(slashQuantity(this.params.slashCount), this.params.stagger);
		}
		_unitIndex(index, count) {
			return count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES && index >= 7 ? index === count - 1 ? 7 : index + 1 : index;
		}
		_createWatertightRockGeometry(rx = .16, ry = .14, rz = .15) {
			const positions = [
				0,
				ry * 1.15,
				0,
				rx * 1.08,
				ry * .25,
				rz * .15,
				rx * .32,
				ry * .35,
				rz * 1.05,
				-rx * .92,
				ry * .18,
				rz * .72,
				-rx * 1.02,
				ry * .22,
				-rz * .58,
				rx * .28,
				ry * .3,
				-rz * 1.02,
				rx * .75,
				-ry * .45,
				rz * .58,
				-rx * .68,
				-ry * .4,
				rz * .64,
				-rx * .62,
				-ry * .48,
				-rz * .6,
				rx * .66,
				-ry * .42,
				-rz * .66,
				0,
				-ry * 1.05,
				0
			];
			const rawFaces = [
				[
					0,
					2,
					1
				],
				[
					0,
					3,
					2
				],
				[
					0,
					4,
					3
				],
				[
					0,
					5,
					4
				],
				[
					0,
					1,
					5
				],
				[
					1,
					2,
					6
				],
				[
					2,
					3,
					7
				],
				[
					2,
					7,
					6
				],
				[
					3,
					4,
					8
				],
				[
					3,
					8,
					7
				],
				[
					4,
					5,
					9
				],
				[
					4,
					9,
					8
				],
				[
					5,
					1,
					6
				],
				[
					5,
					6,
					9
				],
				[
					10,
					6,
					7
				],
				[
					10,
					7,
					8
				],
				[
					10,
					8,
					9
				],
				[
					10,
					9,
					6
				]
			];
			const indices = [];
			const a = new three.Vector3(), b = new three.Vector3(), c = new three.Vector3();
			const ab = new three.Vector3(), ac = new three.Vector3(), n = new three.Vector3(), mid = new three.Vector3();
			for (let i = 0; i < rawFaces.length; i++) {
				const f = rawFaces[i];
				a.set(positions[f[0] * 3], positions[f[0] * 3 + 1], positions[f[0] * 3 + 2]);
				b.set(positions[f[1] * 3], positions[f[1] * 3 + 1], positions[f[1] * 3 + 2]);
				c.set(positions[f[2] * 3], positions[f[2] * 3 + 1], positions[f[2] * 3 + 2]);
				ab.subVectors(b, a);
				ac.subVectors(c, a);
				n.crossVectors(ab, ac);
				mid.addVectors(a, b).add(c).multiplyScalar(1 / 3);
				if (n.dot(mid) >= 0) indices.push(f[0], f[1], f[2]);
				else indices.push(f[0], f[2], f[1]);
			}
			const geo = new three.BufferGeometry();
			geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
			geo.setIndex(indices);
			geo.computeVertexNormals();
			this._geometries.push(geo);
			return geo;
		}
		/**
		* 建構完整對稱、兩端銳利收尖的立體全月牙體積劍氣幾何（以局部 y=0 為中心）
		* 支援每道飛斬自訂張角 (arcHalf)、半高跨距 (halfSpanY)、前弓深弧 (zArch) 與尾流長度，
		* 確保任何旋轉傾角下皆呈現完整不斷裂的滿月弧形，絕不消失一半！
		*/
		_createVolumetricCrescentGeometry(uSegs = 16, vSegs = 4, opts = {}) {
			const trailScale = opts.trailScale || 1;
			const radiusScale = opts.radiusScale || 1;
			const flareWidth = opts.flareWidth || .24;
			const arcHalf = opts.arcHalf !== void 0 ? opts.arcHalf : 1.15;
			const halfSpanY = opts.halfSpanY || 2.45;
			const zArch = opts.zArch || 2.65;
			const singleShell = !!opts.singleShell;
			const positions = [];
			const uvs = [];
			const indices = [];
			const sides = singleShell ? [0] : [-1, 1];
			const vertsPerSide = (uSegs + 1) * (vSegs + 1);
			const cosEnd = Math.cos(arcHalf);
			for (let s = 0; s < sides.length; s++) {
				const side = sides[s];
				for (let iu = 0; iu <= uSegs; iu++) {
					const u = iu / uSegs;
					const theta = three.MathUtils.lerp(-arcHalf, arcHalf, u);
					const sinEnv = Math.sin(u * Math.PI);
					const yBase = Math.sin(theta) / Math.max(.35, Math.sin(arcHalf)) * halfSpanY * radiusScale;
					const zBase = (Math.cos(theta) - cosEnd) / Math.max(.18, 1 - cosEnd) * zArch * radiusScale;
					const wakeProfile = .22 + .78 * Math.pow(sinEnv, .75);
					const trailLen = 6.6 * trailScale * wakeProfile;
					for (let iv = 0; iv <= vSegs; iv++) {
						const v = iv / vSegs;
						const z = zBase - v * trailLen;
						const y = yBase * (1 - v * .14);
						const x = side * Math.pow(v, .75) * flareWidth * (.28 + .72 * sinEnv);
						positions.push(x, y, z);
						uvs.push(u, v);
					}
				}
				const baseOffset = s * vertsPerSide;
				for (let iu = 0; iu < uSegs; iu++) for (let iv = 0; iv < vSegs; iv++) {
					const a = baseOffset + iu * (vSegs + 1) + iv;
					const b = a + 1, c = a + (vSegs + 1), d = c + 1;
					if (side > 0) indices.push(a, b, d, a, d, c);
					else indices.push(a, d, b, a, c, d);
				}
			}
			const geo = new three.BufferGeometry();
			geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
			geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
			geo.setIndex(indices);
			geo.computeVertexNormals();
			this._geometries.push(geo);
			return geo;
		}
		_buildAllLayers() {
			this.laneRoot = new three.Group();
			this.laneRoot.position.copy(this.origin);
			this.laneRoot.rotation.y = this.flightYaw;
			this.root.add(this.laneRoot);
			this.anticipationGroup = new three.Group();
			this.anticipationGroup.position.set(0, 1.85, .2);
			this.laneRoot.add(this.anticipationGroup);
			this.impactGroup = new three.Group();
			this.impactGroup.position.set(0, 1.55, this.flightDist);
			this.laneRoot.add(this.impactGroup);
			this.bladeLight = this.enableLights ? new three.PointLight(this._cPrimary, 4.2, 24, 1.5) : null;
			if (this.bladeLight) {
				this.bladeLight.position.set(0, 2.2, 1.8);
				this.laneRoot.add(this.bladeLight);
			}
			this.originLight = this.enableLights ? new three.PointLight(this._cPrimary, 3, 14, 1.8) : null;
			if (this.originLight) {
				this.originLight.position.set(0, 1.2, .5);
				this.laneRoot.add(this.originLight);
			}
			this._buildAnticipationLayers();
			this._buildSequentialSlashPool();
			this._buildGroundSliceAndContact();
			this._buildTailParticlePools();
			this._buildPerHitExplosionPools();
		}
		_buildAnticipationLayers() {
			const count = 26;
			const vGeo = new three.PlaneGeometry(.08, 1.5, 1, 4);
			vGeo.rotateX(Math.PI / 2);
			this._geometries.push(vGeo);
			this.vortexMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uColorA: { value: this._cPrimary.clone() },
					uColorB: { value: this._cCore.clone() },
					uAlpha: { value: 0 }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform vec3 uColorA; uniform vec3 uColorB; uniform float uAlpha; varying vec2 vUv;
        void main() {
          float edge = sin(vUv.x * 3.14159);
          float len = smoothstep(0.0, 0.2, vUv.y) * smoothstep(1.0, 0.2, vUv.y);
          gl_FragColor = vec4(mix(uColorA, uColorB * 1.35, vUv.y) * 1.3, pow(edge, 1.9) * len * uAlpha);
        }
      `
			});
			this._materials.push(this.vortexMat);
			this.vortexMesh = new three.InstancedMesh(vGeo, this.vortexMat, count);
			this.vortexMesh.frustumCulled = false;
			this.vortexData = [];
			for (let i = 0; i < count; i++) this.vortexData.push({
				theta: i / count * Math.PI * 2 + (this._rand() - .5) * .25,
				phi: (this._rand() - .5) * Math.PI * .65,
				startR: 1.8 + this._rand() * 2,
				delay: this._rand() * .16,
				spin: (i % 2 === 0 ? 1 : -1) * (1.2 + this._rand() * .9),
				len: .75 + this._rand() * .85
			});
			this.anticipationGroup.add(this.vortexMesh);
			const ringGeo = new three.PlaneGeometry(5.2, 5.2);
			ringGeo.rotateX(-Math.PI / 2);
			this._geometries.push(ringGeo);
			this.groundRingMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uColor: { value: this._cPrimary.clone() },
					uCore: { value: this._cCore.clone() },
					uProgress: { value: 0 },
					uAlpha: { value: 0 }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform vec3 uColor; uniform vec3 uCore; uniform float uProgress; uniform float uAlpha; varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0; float r = length(p); float ang = atan(p.y, p.x);
          float ring1 = smoothstep(0.055, 0.0, abs(r - mix(0.88, 0.20, uProgress)));
          float ring2 = smoothstep(0.025, 0.0, abs(r - mix(0.96, 0.52, uProgress))) * (0.55 + 0.45 * sin(ang * 12.0 + uProgress * 8.0));
          float m = (ring1 * 1.2 + ring2 * 0.85) * smoothstep(1.0, 0.78, r);
          gl_FragColor = vec4(mix(uColor, uCore, ring1 * 0.8), m * uAlpha);
        }
      `
			});
			this._materials.push(this.groundRingMat);
			this.groundRingMesh = new three.Mesh(ringGeo, this.groundRingMat);
			this.groundRingMesh.position.set(0, .03, .3);
			this.laneRoot.add(this.groundRingMesh);
			const teleGeo = new three.PlaneGeometry(5.2, 5.2);
			this._geometries.push(teleGeo);
			this.telegraphMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uColor: { value: this._cPrimary.clone() },
					uCore: { value: this._cCore.clone() },
					uGlow: { value: 1.15 },
					uAlpha: { value: 0 },
					uPhase: { value: 0 }
				},
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mvCenter.xy += position.xy;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
				fragmentShader: `
        uniform vec3 uColor; uniform vec3 uCore; uniform float uGlow; uniform float uAlpha; uniform float uPhase; varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float c = cos(0.32 + uPhase * 0.35), s = sin(0.32 + uPhase * 0.35);
          p = mat2(c, -s, s, c) * p;
          float d = length(p);
          float hRay = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 1.6);
          float vRay = exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 2.2);
          float core = exp(-d * 6.2);
          float halo = exp(-d * 2.5) * 0.42 * uGlow;
          float intensity = (hRay * 1.3 + vRay * 1.0 + core * 1.55 + halo);
          gl_FragColor = vec4(mix(uColor, uCore, clamp(core + hRay * 0.7, 0.0, 1.0)) * intensity, clamp(intensity, 0.0, 1.0) * uAlpha);
        }
      `
			});
			this._materials.push(this.telegraphMat);
			this.telegraphMesh = new three.Mesh(teleGeo, this.telegraphMat);
			this.telegraphMesh.position.set(0, 1.9, .8);
			this.telegraphMesh.renderOrder = 6;
			this.laneRoot.add(this.telegraphMesh);
		}
		_buildSequentialSlashPool() {
			this.baseBladeMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: { value: 0 },
					uFade: { value: 1 },
					uIntensity: { value: 1.15 },
					uSharp: { value: 1.1 },
					uNoiseTex: { value: this._noiseTex },
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() },
					uColorDeep: { value: this._cDeep.clone() }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uFade; uniform float uIntensity; uniform float uSharp;
        uniform sampler2D uNoiseTex;
        uniform vec3 uColorCore; uniform vec3 uColorMid; uniform vec3 uColorDeep;
        varying vec2 vUv;
        void main() {
          float u = vUv.x, v = vUv.y;
          vec4 nA = texture2D(uNoiseTex, vec2(u * 1.65, v * 0.34 - uTime * 1.15));
          vec4 nB = texture2D(uNoiseTex, vec2(u * 3.10 + 0.37, v * 0.58 - uTime * 1.75));
          float streak1 = nA.r * 2.0 - 1.0;
          float streak2 = nB.g * 2.0 - 1.0;
          float wisps = nA.b * 2.0 - 1.0;

          float centerWeight = sin(u * 3.14159);
          float edgeThickness = mix(0.055, 0.13, centerWeight);
          float edgeDist = v + streak1 * 0.014;
          float hotCore = smoothstep(edgeThickness, 0.0, edgeDist);
          float crispRim = smoothstep(edgeThickness * 0.48, 0.0, edgeDist);
          float apexBoost = pow(centerWeight, 1.8) * smoothstep(0.45, 0.0, v) * 0.55;

          float tailFade = smoothstep(1.0, 0.08, v + wisps * 0.34);
          float lo = mix(-0.28, -0.05, clamp((uSharp - 0.4) * 0.5, 0.0, 1.0));
          float hi = mix(0.76, 0.52, clamp((uSharp - 0.4) * 0.5, 0.0, 1.0));
          float streakBands = smoothstep(lo, hi, streak1 * 0.65 + streak2 * 0.35);
          float bodyEnergy = tailFade * (0.40 + 0.75 * streakBands);
          float tipFeather = smoothstep(0.0, 0.09, u) * smoothstep(1.0, 0.91, u);

          vec3 col = mix(uColorDeep, uColorMid, clamp(bodyEnergy * 1.15 + hotCore * 0.6, 0.0, 1.0));
          col = mix(col, uColorCore * 1.55, clamp(hotCore * 0.92 + crispRim * 0.65 + apexBoost, 0.0, 1.0));
          col += uColorCore * smoothstep(0.50, 0.86, streak2) * smoothstep(0.85, 0.05, v) * 0.55;

          float alpha = clamp((hotCore * 1.15 + bodyEnergy * 0.80 + apexBoost * 0.6) * tipFeather, 0.0, 1.0) * uFade;
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(col * uIntensity, alpha);
        }
      `
			});
			this._materials.push(this.baseBladeMat);
			this.baseAuraMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: { value: 0 },
					uFade: { value: 1 },
					uIntensity: { value: 1.15 },
					uNoiseTex: { value: this._noiseTex },
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uFade; uniform float uIntensity;
        uniform sampler2D uNoiseTex;
        uniform vec3 uColorCore; uniform vec3 uColorMid; varying vec2 vUv;
        void main() {
          float u = vUv.x, v = vUv.y;
          float n = texture2D(uNoiseTex, vec2(u * 0.85, v * 0.28 - uTime * 0.75)).b * 2.0 - 1.0;
          float centerW = sin(u * 3.14159);
          float edgeGlow = exp(-v * 4.2) * (0.55 + 0.45 * centerW);
          float softBody = smoothstep(0.95, 0.0, v + n * 0.25) * 0.22;
          float tipMask = smoothstep(0.0, 0.10, u) * smoothstep(1.0, 0.90, u);
          float alpha = (edgeGlow * 0.42 + softBody) * tipMask * uFade;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(mix(uColorMid, uColorCore, exp(-v * 9.0) * 0.7) * uIntensity, alpha);
        }
      `
			});
			this._materials.push(this.baseAuraMat);
			this.baseInkMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending,
				uniforms: {
					uTime: { value: 0 },
					uFade: { value: 1 },
					uNoiseTex: { value: this._noiseTex },
					uColorInk: { value: this._cInk.clone() }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uFade; uniform sampler2D uNoiseTex; uniform vec3 uColorInk; varying vec2 vUv;
        void main() {
          float u = vUv.x, v = vUv.y;
          float bandMask = smoothstep(0.11, 0.22, v) * smoothstep(0.86, 0.32, v);
          float arcMask = smoothstep(0.08, 0.22, u) * smoothstep(0.92, 0.78, u);
          float shape = texture2D(uNoiseTex, vec2(u * 1.25, v * 0.45 - uTime * 0.95)).a;
          float alpha = smoothstep(0.56, 0.65, shape) * bandMask * arcMask * 0.72 * uFade;
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(uColorInk, alpha);
        }
      `
			});
			this._materials.push(this.baseInkMat);
			this.baseRibbonMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: { value: 0 },
					uFade: { value: 1 },
					uIntensity: { value: 1.15 },
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uFade; uniform float uIntensity;
        uniform vec3 uColorCore; uniform vec3 uColorMid; varying vec2 vUv;
        ${EnergyBladeFlyingSlashVFX.GLSL_NOISE}
        void main() {
          float t = vUv.x, w = abs(vUv.y - 0.5) * 2.0;
          float n = snoise(vec2(t * 5.0 - uTime * 8.5, vUv.y * 4.5));
          float alpha = smoothstep(1.0, 0.0, w + n * 0.38) * smoothstep(0.0, 0.12, t) * smoothstep(1.0, 0.15, t) * 0.50 * uFade;
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(mix(uColorMid, uColorCore, smoothstep(0.65, 0.0, w) * 0.55) * uIntensity, alpha);
        }
      `
			});
			this._materials.push(this.baseRibbonMat);
			const poseTable = [
				{
					roll: .04,
					pitch: 0,
					xOff: 0,
					yOff: .15,
					scaleMul: .78,
					arcHalf: .92,
					halfSpanY: 2.05,
					zArch: 1.95,
					trailScale: .85,
					boomScale: .72,
					seed: 0
				},
				{
					roll: -.68,
					pitch: -.04,
					xOff: .55,
					yOff: .35,
					scaleMul: 1.04,
					arcHalf: 1.32,
					halfSpanY: 2.45,
					zArch: 3.15,
					trailScale: 1.06,
					boomScale: .82,
					seed: 1.7
				},
				{
					roll: .56,
					pitch: .04,
					xOff: -.55,
					yOff: .45,
					scaleMul: .86,
					arcHalf: .84,
					halfSpanY: 1.9,
					zArch: 2.65,
					trailScale: .8,
					boomScale: .76,
					seed: 3.1
				},
				{
					roll: -1.28,
					pitch: .05,
					xOff: .8,
					yOff: .65,
					scaleMul: 1.14,
					arcHalf: 1.42,
					halfSpanY: 2.65,
					zArch: 3.45,
					trailScale: 1.15,
					boomScale: .88,
					seed: 4.8
				},
				{
					roll: 1.18,
					pitch: -.05,
					xOff: -.75,
					yOff: .55,
					scaleMul: .94,
					arcHalf: 1.24,
					halfSpanY: 2.55,
					zArch: 2.25,
					trailScale: .96,
					boomScale: .8,
					seed: 6.2
				},
				{
					roll: -.36,
					pitch: .03,
					xOff: .3,
					yOff: .25,
					scaleMul: .82,
					arcHalf: .76,
					halfSpanY: 1.8,
					zArch: 2.95,
					trailScale: .88,
					boomScale: .78,
					seed: 7.9
				},
				{
					roll: .38,
					pitch: -.04,
					xOff: -.35,
					yOff: .35,
					scaleMul: 1.08,
					arcHalf: 1.28,
					halfSpanY: 2.5,
					zArch: 2.85,
					trailScale: 1.08,
					boomScale: .86,
					seed: 9.4
				},
				{
					roll: -.14,
					pitch: 0,
					xOff: 0,
					yOff: .25,
					scaleMul: 1.24,
					arcHalf: 1.38,
					halfSpanY: 2.75,
					zArch: 3.55,
					trailScale: 1.22,
					boomScale: 1.22,
					seed: 11.2
				}
			];
			this._appendSlash = (i) => {
				const base = poseTable[i % poseTable.length];
				const pose = i < poseTable.length ? base : {
					...base,
					roll: -base.roll + (i % 2 ? -.16 : .18),
					pitch: -base.pitch + .025,
					xOff: -base.xOff,
					scaleMul: base.scaleMul * (i === 15 ? .82 : .94),
					arcHalf: base.arcHalf * .93,
					zArch: base.zArch * 1.08,
					seed: base.seed + 13.7
				};
				const coreGeo = this._createVolumetricCrescentGeometry(16, 4, {
					trailScale: pose.trailScale,
					radiusScale: 1,
					flareWidth: .24,
					arcHalf: pose.arcHalf,
					halfSpanY: pose.halfSpanY,
					zArch: pose.zArch
				});
				const auraGeo = this._createVolumetricCrescentGeometry(12, 3, {
					singleShell: true,
					trailScale: pose.trailScale * 1.1,
					radiusScale: 1.045,
					flareWidth: .54,
					arcHalf: pose.arcHalf,
					halfSpanY: pose.halfSpanY,
					zArch: pose.zArch
				});
				const inkGeo = this._createVolumetricCrescentGeometry(14, 3, {
					singleShell: true,
					trailScale: pose.trailScale * .88,
					radiusScale: .96,
					flareWidth: .3,
					arcHalf: pose.arcHalf,
					halfSpanY: pose.halfSpanY,
					zArch: pose.zArch
				});
				const ribbonGeo = new three.PlaneGeometry(1, 1, 20, 4);
				const rPos = ribbonGeo.attributes.position;
				for (let k = 0; k < rPos.count; k++) {
					const tx = rPos.getX(k) + .5;
					const w = rPos.getY(k);
					const z = -.35 - tx * 7.8 * pose.trailScale;
					const y = pose.halfSpanY * .88 - Math.pow(tx, 1.35) * .85 + Math.sin(tx * 4.2 + pose.seed) * .2 + w * (.95 - tx * .55);
					const x = Math.sin(tx * 3.5 + pose.seed) * .24 + w * .16;
					rPos.setXYZ(k, x, y, z);
				}
				ribbonGeo.computeVertexNormals();
				this._geometries.push(ribbonGeo);
				const group = new three.Group();
				const pivot = new three.Group();
				const verticalReach = pose.halfSpanY * 1.05 * Math.abs(Math.cos(pose.roll)) + .35;
				const safeCenterY = Math.max(1.85, verticalReach + .28) + pose.yOff;
				pivot.position.set(pose.xOff, safeCenterY, 0);
				pivot.rotation.set(pose.pitch, 0, pose.roll);
				const bladeMat = this.baseBladeMat.clone();
				const auraMat = this.baseAuraMat.clone();
				const inkMat = this.baseInkMat.clone();
				const ribMat = this.baseRibbonMat.clone();
				this._materials.push(bladeMat, auraMat, inkMat, ribMat);
				const inkM = new three.Mesh(inkGeo, inkMat);
				inkM.renderOrder = 1;
				const bladeM = new three.Mesh(coreGeo, bladeMat);
				bladeM.renderOrder = 2;
				const auraM = new three.Mesh(auraGeo, auraMat);
				auraM.renderOrder = 3;
				const ribM = new three.Mesh(ribbonGeo, ribMat);
				ribM.renderOrder = 3;
				pivot.add(inkM, bladeM, auraM, ribM);
				group.add(pivot);
				group.visible = false;
				this.laneRoot.add(group);
				const contact = new three.Vector3().fromBufferAttribute(coreGeo.attributes.position, 0).applyQuaternion(pivot.quaternion).add(pivot.position);
				this._slashUnits.push({
					group,
					pivot,
					pose,
					contact,
					auraM,
					bladeMat,
					auraMat,
					inkMat,
					ribMat
				});
			};
			for (let i = 0; i < poseTable.length; i++) this._appendSlash(i);
		}
		_buildGroundSliceAndContact() {
			const trenchLen = this.flightDist + 6;
			const trenchGeo = new three.PlaneGeometry(8.4, trenchLen, 1, 1);
			trenchGeo.rotateX(-Math.PI / 2);
			trenchGeo.translate(0, 0, this.flightDist * .5);
			this._geometries.push(trenchGeo);
			this.trenchMaterial = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				uniforms: {
					uTime: { value: 0 },
					uStartZ: { value: 0 },
					uBladeTipZ: { value: 0 },
					uContactX: { value: 0 },
					uFade: { value: 1 },
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() },
					uColorSpark: { value: this._cSpark.clone() }
				},
				vertexShader: `varying vec3 vLocal; void main() { vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uStartZ; uniform float uBladeTipZ; uniform float uContactX; uniform float uFade;
        uniform vec3 uColorCore; uniform vec3 uColorMid; uniform vec3 uColorSpark; varying vec3 vLocal;
        ${EnergyBladeFlyingSlashVFX.GLSL_NOISE}
        void main() {
          float z = vLocal.z;
          if (z > uBladeTipZ || z < uStartZ - 0.5) discard;
          float distBehind = uBladeTipZ - z;
          float x = abs(vLocal.x - uContactX * (1.0 - smoothstep(0.0, 3.5, distBehind)));
          float startCap = smoothstep(uStartZ - 0.5, uStartZ + 0.7, z);
          float frontCap = smoothstep(uBladeTipZ, uBladeTipZ - 0.55, z);
          float edgeNoise = snoise(vec2(z * 0.75, 1.7)) * 0.34 + snoise(vec2(z * 2.1, 4.2)) * 0.14;
          float width = (1.15 + edgeNoise) * (0.14 + 0.86 * frontCap);
          float trenchMask = smoothstep(width, width * 0.12, x) * startCap * smoothstep(uBladeTipZ, uBladeTipZ - 0.18, z);
          if (trenchMask < 0.02) discard;
          float cracks = smoothstep(0.14, 0.02, abs(snoise(vec2(vLocal.x * 2.4, z * 1.45))));
          float recency = exp(-distBehind * 0.08);
          float thinFissure = smoothstep(0.055, 0.0, x) * recency * frontCap;
          vec3 col = vec3(0.03, 0.035, 0.05) + mix(uColorMid, uColorSpark, 0.35) * cracks * recency * 1.35 + mix(uColorMid, uColorCore, 0.65) * thinFissure * 0.95;
          gl_FragColor = vec4(col, clamp(trenchMask * 0.88 + thinFissure * 0.3, 0.0, 1.0) * uFade);
        }
      `
			});
			this._materials.push(this.trenchMaterial);
			this.trenchMesh = new three.Mesh(trenchGeo, this.trenchMaterial);
			this.trenchMesh.position.y = .02;
			this.laneRoot.add(this.trenchMesh);
			this.groundContactGroup = new three.Group();
			this.laneRoot.add(this.groundContactGroup);
			const seamGeo = new three.PlaneGeometry(.62, 13.5, 1, 1);
			seamGeo.rotateX(-Math.PI / 2);
			seamGeo.translate(0, .055, -6.75);
			this._geometries.push(seamGeo);
			this.seamMaterial = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: { value: 0 },
					uFade: { value: 1 },
					uMaxTrailLen: { value: 13.5 },
					uIntensity: { value: 1.15 },
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() }
				},
				vertexShader: `varying vec2 vUv; varying float vLocalZ; void main() { vUv = uv; vLocalZ = position.z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uFade; uniform float uMaxTrailLen; uniform float uIntensity;
        uniform vec3 uColorCore; uniform vec3 uColorMid; varying vec2 vUv; varying float vLocalZ;
        ${EnergyBladeFlyingSlashVFX.GLSL_NOISE}
        void main() {
          float distBehind = -vLocalZ;
          if (distBehind < 0.0 || distBehind > uMaxTrailLen) discard;
          float tailToHead = clamp(1.0 - distBehind / uMaxTrailLen, 0.0, 1.0);
          float headToTail = 1.0 - tailToHead;
          float frontPinch = smoothstep(0.0, 0.035, headToTail);
          float needleProfile = pow(tailToHead, 1.85);
          float currentHalfWidth = max(0.012, needleProfile * (0.45 + 0.55 * frontPinch));
          float x = abs(vUv.x - 0.5) * 2.0;
          float flicker = snoise(vec2(distBehind * 2.2 - uTime * 16.0, 2.0)) * 0.08 * needleProfile;
          float nx = max(0.0, x - abs(flicker) * 0.2) / currentHalfWidth;
          float coreLine = smoothstep(0.40, 0.0, nx);
          float tightHalo = exp(-nx * 3.6) * 0.45;
          float tipFlare = exp(-length(vec2(x * 2.8, headToTail * 15.0)) * 2.5) * 0.9 * frontPinch;
          float frontFade = smoothstep(0.0, 0.33, distBehind);
          float alpha = clamp((coreLine + tightHalo) * smoothstep(0.0, 0.07, tailToHead) + tipFlare, 0.0, 1.0) * frontFade * uFade;
          if (alpha < 0.001) discard;
          gl_FragColor = vec4(mix(uColorMid, uColorCore * 1.55, clamp(coreLine * 0.92 + tipFlare * 0.5, 0.0, 1.0)) * uIntensity, alpha);
        }
      `
			});
			this._materials.push(this.seamMaterial);
			this.seamMesh = new three.Mesh(seamGeo, this.seamMaterial);
			this.groundContactGroup.add(this.seamMesh);
			const plowGeo = new three.PlaneGeometry(3.8, 4.8, 1, 1);
			plowGeo.rotateX(-Math.PI / 2);
			plowGeo.translate(0, .075, -.81);
			this._geometries.push(plowGeo);
			this.headPlowMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: { value: 0 },
					uFade: { value: 1 },
					uIntensity: { value: 1.15 },
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() },
					uColorSpark: { value: this._cSpark.clone() }
				},
				vertexShader: `varying vec3 vLocal; void main() { vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uFade; uniform float uIntensity;
        uniform vec3 uColorCore; uniform vec3 uColorMid; uniform vec3 uColorSpark; varying vec3 vLocal;
        ${EnergyBladeFlyingSlashVFX.GLSL_NOISE}
        void main() {
          // Fade within the blade contact plane; the outer glow ends sooner than the center.
          float behindTip = -vLocal.z, ax = abs(vLocal.x);
          float inset = 0.27 * ax * ax;
          float frontFade = smoothstep(inset, inset + 0.47, behindTip);
          if (frontFade <= 0.0) discard;
          float dz = 0.12 + behindTip;
          float n1 = snoise(vec2(vLocal.x * 2.8, dz * 2.2 - uTime * 15.0));
          float n2 = snoise(vec2(vLocal.x * 6.2 + 3.1, dz * 4.0 - uTime * 22.0));
          float noseDist = length(vec2(ax * 1.45, (behindTip - 0.36) * 0.92));
          float nosePool = exp(-noseDist * (2.65 - n1 * 0.42));
          float noseHot = exp(-noseDist * 5.2);
          float wingActive = smoothstep(-0.32, 0.18, dz) * smoothstep(3.15, 0.45, dz);
          float bowWing = exp(-abs(ax - (0.14 + pow(max(0.0, dz + 0.12), 0.74) * 0.64) + n1 * 0.11) * 5.6) * wingActive * (0.65 + 0.45 * smoothstep(-0.3, 0.7, n2));
          float crackle = smoothstep(0.58, 0.90, n2) * exp(-noseDist * 2.0) * 0.45;
          float alpha = clamp(nosePool * 0.85 + bowWing * 0.72 + crackle, 0.0, 1.0) * smoothstep(1.88, 1.15, ax) * frontFade * smoothstep(3.25, 1.8, dz) * uFade;
          if (alpha < 0.001) discard;
          vec3 col = mix(uColorMid, uColorCore * 1.55, clamp(noseHot * 0.95 + bowWing * 0.45 + nosePool * 0.35, 0.0, 1.0)) + uColorSpark * crackle * 0.55;
          gl_FragColor = vec4(col * uIntensity, alpha);
        }
      `
			});
			this._materials.push(this.headPlowMat);
			this.headPlowMesh = new three.Mesh(plowGeo, this.headPlowMat);
			this.headPlowMesh.renderOrder = 4;
			this.groundContactGroup.add(this.headPlowMesh);
		}
		_buildTailParticlePools() {
			this.maxRocks = 64;
			const rockGeo = this._createWatertightRockGeometry(.16, .14, .15);
			this.rockMat = new three.MeshStandardMaterial({
				color: 3882826,
				roughness: .86,
				metalness: .14,
				flatShading: true
			});
			this._materials.push(this.rockMat);
			this.rocksMesh = new three.InstancedMesh(rockGeo, this.rockMat, this.maxRocks);
			this.rocksMesh.frustumCulled = false;
			this.laneRoot.add(this.rocksMesh);
			this.rocksData = [];
			for (let i = 0; i < this.maxRocks; i++) {
				const side = i % 2 === 0 ? 1 : -1;
				this.rocksData.push({
					slashSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
					spawnP: this._rand() * .92,
					x0: side * (.28 + this._rand() * .65),
					y0: .1 + this._rand() * .18,
					zOffset: (this._rand() - .5) * .8,
					vx: side * (1.4 + this._rand() * 3),
					vy: 3 + this._rand() * 4.5,
					vz: -(1.2 + this._rand() * 3.5),
					rot0: new three.Vector3(this._rand() * 6, this._rand() * 6, this._rand() * 6),
					rotVel: new three.Vector3((this._rand() - .5) * 14, (this._rand() - .5) * 14, (this._rand() - .5) * 14),
					scale: .45 + this._rand() * 1.1,
					life: .46 + this._rand() * .34
				});
			}
			this.maxSparks = 88;
			const sparkGeo = new three.PlaneGeometry(.08, 1.05);
			sparkGeo.rotateX(Math.PI / 2);
			this._geometries.push(sparkGeo);
			this.sparkMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uColorSpark: { value: this._cSpark.clone() },
					uIntensity: { value: 1.15 }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform vec3 uColorSpark; uniform float uIntensity; varying vec2 vUv;
        void main() {
          float core = smoothstep(1.0, 0.0, abs(vUv.x - 0.5) * 2.0) * smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.3, vUv.y);
          if (core < 0.05) discard;
          gl_FragColor = vec4(mix(uColorSpark, vec3(1.0, 0.98, 0.88), core * 0.72) * 1.55 * uIntensity, core);
        }
      `
			});
			this._materials.push(this.sparkMat);
			this.sparksMesh = new three.InstancedMesh(sparkGeo, this.sparkMat, this.maxSparks);
			this.sparksMesh.frustumCulled = false;
			this.laneRoot.add(this.sparksMesh);
			this.sparksData = [];
			for (let i = 0; i < this.maxSparks; i++) this.sparksData.push({
				slashSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
				spawnP: this._rand() * .95,
				x0: (this._rand() - .5) * .85,
				y0: .1 + this._rand() * .55,
				vx: (this._rand() - .5) * 4.2,
				vy: 1.6 + this._rand() * 4.4,
				vz: -(7 + this._rand() * 10),
				scale: .55 + this._rand() * 1.15,
				life: .16 + this._rand() * .24
			});
			this.maxNeedles = 64;
			const needleGeo = new three.PlaneGeometry(.065, 3.6);
			needleGeo.rotateX(Math.PI / 2);
			this._geometries.push(needleGeo);
			this.needleMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() },
					uIntensity: { value: 1.15 }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform vec3 uColorCore; uniform vec3 uColorMid; uniform float uIntensity; varying vec2 vUv;
        void main() {
          float w = smoothstep(0.5, 0.0, abs(vUv.x - 0.5));
          float a = w * smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.2, vUv.y);
          if (a < 0.03) discard;
          gl_FragColor = vec4(mix(uColorMid, uColorCore * 1.5, w * 0.75) * uIntensity, a * 0.92);
        }
      `
			});
			this._materials.push(this.needleMat);
			this.needlesMesh = new three.InstancedMesh(needleGeo, this.needleMat, this.maxNeedles);
			this.needlesMesh.frustumCulled = false;
			this.laneRoot.add(this.needlesMesh);
			this.needlesData = [];
			for (let i = 0; i < this.maxNeedles; i++) this.needlesData.push({
				slashSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
				phase: this._rand(),
				x: (this._rand() - .5) * 2.6,
				y: .4 + this._rand() * 4.2,
				zLag: -(.7 + this._rand() * 7.5),
				speed: 4.5 + this._rand() * 7.5,
				lenScale: .55 + this._rand() * 1.35,
				roll: this._rand() * Math.PI
			});
			this.maxInkLines = 112;
			const inkLineGeo = new three.PlaneGeometry(.28, 6.2);
			inkLineGeo.rotateX(Math.PI / 2);
			this._geometries.push(inkLineGeo);
			this.inkLineMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				uniforms: {
					uColorInk: { value: this._cInk.clone() },
					uColorAccent: { value: this._cPrimary.clone() }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform vec3 uColorInk; uniform vec3 uColorAccent; varying vec2 vUv;
        void main() {
          // 銳利筆觸收尖的動漫墨水速度線（深墨黑核心＋亮藍青輪廓描邊，在深色舞台上極具銳利辨識度）
          float taper = mix(0.18, 1.0, smoothstep(0.0, 0.72, vUv.y));
          float x = abs((vUv.x * 2.0 - 1.0) / taper);
          float coverage = (1.0 - smoothstep(0.74, 0.96, x)) * smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));
          float rim = smoothstep(0.32, 0.78, x);
          float a = coverage * mix(0.96, 0.85, rim);
          if (a < 0.05) discard;
          vec3 inkCore = uColorInk * 0.35;
          vec3 rimGlow = mix(vec3(0.55, 0.72, 0.92), uColorAccent * 1.25, 0.65);
          gl_FragColor = vec4(mix(inkCore, rimGlow, rim), a);
        }
      `
			});
			this._materials.push(this.inkLineMat);
			this.inkLinesMesh = new three.InstancedMesh(inkLineGeo, this.inkLineMat, this.maxInkLines);
			this.inkLinesMesh.renderOrder = 4;
			this.inkLinesMesh.frustumCulled = false;
			this.laneRoot.add(this.inkLinesMesh);
			this.inkLinesData = [];
			for (let i = 0; i < this.maxInkLines; i++) {
				const slashSlot = i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES;
				const localIdx = Math.floor(i / EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES);
				const frac = localIdx / 13 * 2 - 1;
				this.inkLinesData.push({
					slashSlot,
					phase: this._rand(),
					arcPos: frac * (.75 + this._rand() * .35),
					sideOff: (localIdx % 2 === 0 ? 1 : -1) * (.28 + this._rand() * .62),
					zLag: -(.8 + this._rand() * 7.2),
					speed: 4 + this._rand() * 5.5,
					lenScale: .75 + this._rand() * 1.25,
					widthScale: .75 + this._rand() * .85
				});
			}
			this.maxStars = 48;
			const starGeo = new three.PlaneGeometry(.68, .68);
			this._geometries.push(starGeo);
			this.starMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() },
					uIntensity: { value: 1.15 }
				},
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          mat4 mv = modelViewMatrix * instanceMatrix;
          vec4 center = mv[3];
          center.xy += position.xy * vec2(length(mv[0].xyz), length(mv[1].xyz));
          gl_Position = projectionMatrix * center;
        }
      `,
				fragmentShader: `
        uniform vec3 uColorCore; uniform vec3 uColorMid; uniform float uIntensity; varying vec2 vUv;
        void main() {
          vec2 p = abs(vUv - 0.5) * 2.0;
          float rays = 0.055 / (p.x * p.y + 0.022) * smoothstep(1.0, 0.05, max(p.x, p.y));
          float core = smoothstep(0.32, 0.0, length(p));
          float alpha = clamp(rays * 0.38 + core, 0.0, 1.0);
          if (alpha < 0.04) discard;
          gl_FragColor = vec4(mix(uColorMid, uColorCore * 1.6, clamp(core + rays * 0.35, 0.0, 1.0)) * uIntensity, alpha);
        }
      `
			});
			this._materials.push(this.starMat);
			this.starsMesh = new three.InstancedMesh(starGeo, this.starMat, this.maxStars);
			this.starsMesh.renderOrder = 5;
			this.starsMesh.frustumCulled = false;
			this.laneRoot.add(this.starsMesh);
			this.starsData = [];
			for (let i = 0; i < this.maxStars; i++) this.starsData.push({
				slashSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
				x: (this._rand() - .5) * 3.2,
				y: .4 + this._rand() * 4.4,
				zLag: -(.3 + this._rand() * 9.5),
				twinkleFreq: 8 + this._rand() * 12,
				twinklePhase: this._rand() * Math.PI * 2,
				scale: .35 + this._rand() * 1
			});
			const moteCount = 320;
			const mPos = new Float32Array(moteCount * 3);
			const mSize = new Float32Array(moteCount);
			const mPhase = new Float32Array(moteCount);
			const mLife = new Float32Array(moteCount);
			this.moteBase = [];
			for (let i = 0; i < moteCount; i++) {
				this.moteBase.push({
					slashSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
					x: (this._rand() - .5) * 3,
					y: .25 + this._rand() * 4.2,
					zLag: -(.3 + this._rand() * 8.5),
					drift: .65 + this._rand() * 1.35,
					yDrift: (this._rand() - .4) * .85
				});
				mSize[i] = i % 3 === 0 ? 4.5 + this._rand() * 5 : 1.8 + this._rand() * 3;
				mPhase[i] = this._rand() * Math.PI * 2;
				mLife[i] = 0;
			}
			const mGeo = new three.BufferGeometry();
			mGeo.setAttribute("position", new three.BufferAttribute(mPos, 3));
			mGeo.setAttribute("aSize", new three.BufferAttribute(mSize, 1));
			mGeo.setAttribute("aPhase", new three.BufferAttribute(mPhase, 1));
			mGeo.setAttribute("aLife", new three.BufferAttribute(mLife, 1));
			this._geometries.push(mGeo);
			this.moteMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				uniforms: {
					uCore: { value: this._cCore.clone() },
					uPrimary: { value: this._cPrimary.clone() },
					uTime: { value: 0 },
					uAlpha: { value: 1 }
				},
				vertexShader: `
        attribute float aSize; attribute float aPhase; attribute float aLife; uniform float uTime; varying float vTwinkle;
        void main() {
          vTwinkle = (0.48 + 0.52 * sin(uTime * 16.0 + aPhase)) * aLife;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (16.5 / max(1.0, -mvPos.z)), 1.0, 48.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
				fragmentShader: `
        uniform vec3 uCore; uniform vec3 uPrimary; uniform float uAlpha; varying float vTwinkle;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d > 1.0 || vTwinkle < 0.01) discard;
          float core = exp(-d * 4.8);
          float halo = exp(-d * 2.1) * 0.45;
          gl_FragColor = vec4(mix(uPrimary * 1.15, uCore * 1.4, core), (core + halo) * vTwinkle * uAlpha);
        }
      `
			});
			this._materials.push(this.moteMat);
			this.tailMotes = new three.Points(mGeo, this.moteMat);
			this.tailMotes.renderOrder = 5;
			this.tailMotes.frustumCulled = false;
			this.laneRoot.add(this.tailMotes);
		}
		_buildPerHitExplosionPools() {
			const slashCutGeo = new three.PlaneGeometry(9.6, 1.65);
			const scarAttrArr = new Float32Array(EnergyBladeFlyingSlashVFX.MAX_SLASHES * 2);
			this._scarInstAttr = new three.InstancedBufferAttribute(scarAttrArr, 2);
			slashCutGeo.setAttribute("aInstData", this._scarInstAttr);
			this._geometries.push(slashCutGeo);
			this.instScarMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uPrimary: { value: this._cPrimary.clone() },
					uCore: { value: this._cCore.clone() },
					uGlow: { value: 1.15 }
				},
				vertexShader: `
        attribute vec2 aInstData;
        varying vec2 vUv; varying vec2 vInstData;
        void main() {
          vUv = uv; vInstData = aInstData;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform vec3 uPrimary; uniform vec3 uCore; uniform float uGlow;
        varying vec2 vUv; varying vec2 vInstData;
        ${EnergyBladeFlyingSlashVFX.GLSL_NOISE}
        void main() {
          float uPhase = vInstData.x;
          float uAlpha = vInstData.y;
          if (uAlpha < 0.005) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float spanMask = smoothstep(1.0, 0.12, abs(p.x));
          float n = snoise(vec2(p.x * 8.0, uPhase * 6.0)) * 0.05;
          float razorCore = exp(-abs(p.y + n) * mix(28.0, 14.0, uPhase)) * spanMask;
          float energyEdge = exp(-abs(p.y + n * 1.4) * mix(9.0, 5.0, uPhase)) * spanMask * 0.60;
          float centerFlash = exp(-length(vec2(p.x * 2.4, p.y * 5.2)) * 4.2) * (1.0 - uPhase * 0.78);
          float m = razorCore + energyEdge + centerFlash;
          vec3 col = mix(uPrimary * 1.15, uCore * (1.42 + 0.2 * uGlow), clamp(razorCore * 1.1 + centerFlash * 0.85, 0.0, 1.0));
          gl_FragColor = vec4(col * m, clamp(m, 0.0, 1.0) * uAlpha);
        }
      `
			});
			this._materials.push(this.instScarMat);
			this.scarInstMesh = new three.InstancedMesh(slashCutGeo, this.instScarMat, EnergyBladeFlyingSlashVFX.MAX_SLASHES);
			this.scarInstMesh.frustumCulled = false;
			this.scarInstMesh.renderOrder = 6;
			this.impactGroup.add(this.scarInstMesh);
			this.instBurstBladeMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: { value: 0 },
					uIntensity: { value: 1.15 },
					uSharp: { value: 1.1 },
					uNoiseTex: { value: this._noiseTex },
					uColorCore: { value: this._cCore.clone() },
					uColorMid: { value: this._cPrimary.clone() },
					uColorDeep: { value: this._cDeep.clone() }
				},
				vertexShader: `
        attribute vec2 aInstData;
        varying vec2 vUv; varying vec2 vInstData;
        void main() {
          vUv = uv; vInstData = aInstData;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform float uIntensity; uniform float uSharp;
        uniform sampler2D uNoiseTex;
        uniform vec3 uColorCore; uniform vec3 uColorMid; uniform vec3 uColorDeep;
        varying vec2 vUv; varying vec2 vInstData;
        void main() {
          float uFade = vInstData.x;
          if (uFade < 0.008) discard;
          float tLoc = uTime + vInstData.y;
          float u = vUv.x, v = vUv.y;
          vec4 nA = texture2D(uNoiseTex, vec2(u * 1.65, v * 0.34 - tLoc * 1.15));
          vec4 nB = texture2D(uNoiseTex, vec2(u * 3.10 + 0.37, v * 0.58 - tLoc * 1.75));
          float streak1 = nA.r * 2.0 - 1.0;
          float streak2 = nB.g * 2.0 - 1.0;
          float wisps = nA.b * 2.0 - 1.0;

          float centerWeight = sin(u * 3.14159);
          float edgeThickness = mix(0.055, 0.13, centerWeight);
          float edgeDist = v + streak1 * 0.014;
          float hotCore = smoothstep(edgeThickness, 0.0, edgeDist);
          float crispRim = smoothstep(edgeThickness * 0.48, 0.0, edgeDist);
          float apexBoost = pow(centerWeight, 1.8) * smoothstep(0.45, 0.0, v) * 0.55;

          float tailFade = smoothstep(1.0, 0.08, v + wisps * 0.34);
          float lo = mix(-0.28, -0.05, clamp((uSharp - 0.4) * 0.5, 0.0, 1.0));
          float hi = mix(0.76, 0.52, clamp((uSharp - 0.4) * 0.5, 0.0, 1.0));
          float streakBands = smoothstep(lo, hi, streak1 * 0.65 + streak2 * 0.35);
          float bodyEnergy = tailFade * (0.40 + 0.75 * streakBands);
          float tipFeather = smoothstep(0.0, 0.09, u) * smoothstep(1.0, 0.91, u);

          vec3 col = mix(uColorDeep, uColorMid, clamp(bodyEnergy * 1.15 + hotCore * 0.6, 0.0, 1.0));
          col = mix(col, uColorCore * 1.55, clamp(hotCore * 0.92 + crispRim * 0.65 + apexBoost, 0.0, 1.0));
          col += uColorCore * smoothstep(0.50, 0.86, streak2) * smoothstep(0.85, 0.05, v) * 0.55;

          float alpha = clamp((hotCore * 1.15 + bodyEnergy * 0.80 + apexBoost * 0.6) * tipFeather, 0.0, 1.0) * uFade;
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(col * uIntensity, alpha);
        }
      `
			});
			this.instBurstInkMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending,
				uniforms: {
					uTime: { value: 0 },
					uNoiseTex: { value: this._noiseTex },
					uColorInk: { value: this._cInk.clone() }
				},
				vertexShader: `
        attribute vec2 aInstData;
        varying vec2 vUv; varying vec2 vInstData;
        void main() {
          vUv = uv; vInstData = aInstData;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform sampler2D uNoiseTex; uniform vec3 uColorInk;
        varying vec2 vUv; varying vec2 vInstData;
        void main() {
          float uFade = vInstData.x;
          if (uFade < 0.01) discard;
          float tLoc = uTime + vInstData.y;
          float u = vUv.x, v = vUv.y;
          float bandMask = smoothstep(0.11, 0.22, v) * smoothstep(0.86, 0.32, v);
          float arcMask = smoothstep(0.08, 0.22, u) * smoothstep(0.92, 0.78, u);
          float shape = texture2D(uNoiseTex, vec2(u * 1.25, v * 0.45 - tLoc * 0.95)).a;
          float alpha = smoothstep(0.56, 0.65, shape) * bandMask * arcMask * 0.72 * uFade;
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(uColorInk, alpha);
        }
      `
			});
			this._materials.push(this.instBurstBladeMat, this.instBurstInkMat);
			const burstSpecs = [
				{
					trailScale: .72,
					radiusScale: .96,
					flareWidth: .2,
					arcHalf: 1.48,
					halfSpanY: 1.55,
					zArch: 1.35
				},
				{
					trailScale: .42,
					radiusScale: .92,
					flareWidth: .14,
					arcHalf: 1.15,
					halfSpanY: 1.35,
					zArch: 1.85
				},
				{
					trailScale: .62,
					radiusScale: .95,
					flareWidth: .22,
					arcHalf: 1.62,
					halfSpanY: 1.15,
					zArch: 1.65
				},
				{
					trailScale: .88,
					radiusScale: 1,
					flareWidth: .24,
					arcHalf: 1.32,
					halfSpanY: 1.75,
					zArch: 1.1
				},
				{
					trailScale: .5,
					radiusScale: .9,
					flareWidth: .16,
					arcHalf: 1.05,
					halfSpanY: .98,
					zArch: 1.45
				}
			];
			this._burstBuckets = burstSpecs.map((spec) => {
				const geoCore = this._createVolumetricCrescentGeometry(12, 3, Object.assign({ singleShell: true }, spec));
				const attrCore = new three.InstancedBufferAttribute(new Float32Array(EnergyBladeFlyingSlashVFX.MAX_SLASHES * 2), 2);
				geoCore.setAttribute("aInstData", attrCore);
				const geoInk = geoCore.clone();
				const attrInk = new three.InstancedBufferAttribute(new Float32Array(EnergyBladeFlyingSlashVFX.MAX_SLASHES * 2), 2);
				geoInk.setAttribute("aInstData", attrInk);
				this._geometries.push(geoInk);
				const coreMesh = new three.InstancedMesh(geoCore, this.instBurstBladeMat, EnergyBladeFlyingSlashVFX.MAX_SLASHES);
				coreMesh.frustumCulled = false;
				coreMesh.renderOrder = 6;
				coreMesh.visible = false;
				const inkMesh = new three.InstancedMesh(geoInk, this.instBurstInkMat, EnergyBladeFlyingSlashVFX.MAX_SLASHES);
				inkMesh.frustumCulled = false;
				inkMesh.renderOrder = 4;
				inkMesh.visible = false;
				this.impactGroup.add(inkMesh, coreMesh);
				return {
					coreMesh,
					inkMesh,
					attrCore,
					attrInk,
					activeCount: 0
				};
			});
			const fanAngles = [
				{
					yaw: -1.35,
					elev: .42,
					roll: .85,
					speed: 9.2,
					scaleMul: .88,
					delay: 0
				},
				{
					yaw: 1.28,
					elev: .56,
					roll: -.92,
					speed: 10.6,
					scaleMul: .78,
					delay: .02
				},
				{
					yaw: .12,
					elev: .88,
					roll: .22,
					speed: 11.4,
					scaleMul: 1.02,
					delay: .01
				},
				{
					yaw: -.68,
					elev: .22,
					roll: -1.38,
					speed: 8.4,
					scaleMul: .68,
					delay: .04
				},
				{
					yaw: .76,
					elev: .26,
					roll: 1.42,
					speed: 9.8,
					scaleMul: .94,
					delay: .03
				}
			];
			const tmpObj = new three.Object3D();
			const tmpRollQ = new three.Quaternion();
			const zAxis = new three.Vector3(0, 0, 1);
			this._appendExplosion = (i) => {
				const pose = this._slashUnits[i].pose;
				const hitOffset = new three.Vector3(pose.xOff * .35, pose.yOff * .3, i % 2 === 0 ? -.18 : .18);
				const scarQuat = new three.Quaternion().setFromEuler(new three.Euler(.06, .1, pose.roll + Math.PI * .5));
				const burstSlashes = [];
				const hitYawShift = (i % 4 - 1.5) * .32;
				for (let k = 0; k < 5; k++) {
					const specIdx = (i + k) % burstSpecs.length;
					const spec = burstSpecs[specIdx];
					const tpl = fanAngles[k];
					const yaw = tpl.yaw + hitYawShift + (this._rand() - .5) * .45;
					const elev = Math.max(.14, Math.min(1.08, tpl.elev + (this._rand() - .5) * .28));
					const dir = new three.Vector3(Math.sin(yaw) * Math.cos(elev), Math.sin(elev), Math.cos(yaw) * Math.cos(elev)).normalize();
					tmpObj.position.set(0, 0, 0);
					tmpObj.lookAt(dir);
					const rollAngle = tpl.roll + pose.roll * .45 + (this._rand() - .5) * .5;
					tmpRollQ.setFromAxisAngle(zAxis, rollAngle);
					const quat = tmpObj.quaternion.clone().multiply(tmpRollQ);
					burstSlashes.push({
						bucketIdx: specIdx,
						instIdx: i,
						dir,
						quat,
						speed: tpl.speed * (.85 + this._rand() * .35),
						scaleMul: tpl.scaleMul * (.82 + this._rand() * .36),
						delay: tpl.delay,
						halfSpanY: spec.halfSpanY
					});
				}
				this._explosionUnits.push({
					hitOffset,
					scarQuat,
					burstSlashes
				});
			};
			for (let i = 0; i < EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES; i++) this._appendExplosion(i);
			const cutLineGeo = new three.PlaneGeometry(.045, 2.2);
			cutLineGeo.translate(0, 1.1, 0);
			cutLineGeo.rotateX(Math.PI / 2);
			this._geometries.push(cutLineGeo);
			this.spikeMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uPrimary: { value: this._cPrimary.clone() },
					uCore: { value: this._cCore.clone() },
					uAlpha: { value: .96 }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform vec3 uPrimary; uniform vec3 uCore; uniform float uAlpha; varying vec2 vUv;
        void main() {
          float w = smoothstep(0.5, 0.0, abs(vUv.x - 0.5));
          float l = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.08, vUv.y);
          gl_FragColor = vec4(mix(uPrimary * 1.15, uCore * 1.45, w * 0.85), w * l * uAlpha);
        }
      `
			});
			this._materials.push(this.spikeMat);
			const spikeCount = 72;
			this.piercingSpikes = new three.InstancedMesh(cutLineGeo, this.spikeMat, spikeCount);
			this.piercingSpikes.frustumCulled = false;
			this.piercingSpikes.renderOrder = 5;
			this.spikeData = [];
			for (let i = 0; i < spikeCount; i++) {
				const hitSlot = i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES;
				const bursts = this._explosionUnits[hitSlot].burstSlashes;
				const dir = bursts[Math.floor(i / EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES) % bursts.length].dir.clone().add(new three.Vector3((this._rand() - .5) * .34, (this._rand() - .5) * .28, (this._rand() - .5) * .34)).normalize();
				this.spikeData.push({
					hitSlot,
					dir,
					len: .45 + this._rand() * .7,
					width: .35 + this._rand() * .48
				});
			}
			this.impactGroup.add(this.piercingSpikes);
			const impInkGeo = new three.PlaneGeometry(.14, 2.3);
			impInkGeo.translate(0, 1.15, 0);
			impInkGeo.rotateX(Math.PI / 2);
			this._geometries.push(impInkGeo);
			this.impactInkSpikes = new three.InstancedMesh(impInkGeo, this.inkLineMat, 48);
			this.impactInkSpikes.frustumCulled = false;
			this.impactInkSpikes.renderOrder = 4;
			this.impactInkData = [];
			for (let i = 0; i < 48; i++) {
				const hitSlot = i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES;
				const bursts = this._explosionUnits[hitSlot].burstSlashes;
				const dir = bursts[Math.floor(i / EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES) % bursts.length].dir.clone().add(new three.Vector3((this._rand() - .5) * .28, (this._rand() - .5) * .24, (this._rand() - .5) * .28)).normalize();
				this.impactInkData.push({
					hitSlot,
					dir,
					len: .45 + this._rand() * .65,
					width: .36 + this._rand() * .42
				});
			}
			this.impactGroup.add(this.impactInkSpikes);
			this.blastWaveGroup = new three.Group();
			this.blastWaves = [];
			this.impactGroup.add(this.blastWaveGroup);
			const blastRockGeo = this._createWatertightRockGeometry(.14, .12, .13);
			const debrisCount = 96;
			this.shatterDebris = new three.InstancedMesh(blastRockGeo, this.rockMat, debrisCount);
			this.shatterDebris.frustumCulled = false;
			this.shatterData = [];
			for (let i = 0; i < debrisCount; i++) {
				const yaw = (this._rand() - .5) * Math.PI * 1.95;
				const pitch = -.05 + this._rand() * 1.25;
				const speed = 4.2 + this._rand() * 11.2;
				this.shatterData.push({
					hitSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
					vel: new three.Vector3(Math.sin(yaw) * Math.cos(pitch) * speed, Math.sin(pitch) * speed + 2.4, Math.cos(yaw) * Math.cos(pitch) * speed * 1.15),
					scale: .4 + this._rand() * .98,
					rotX: this._rand() * 6.28,
					rotY: this._rand() * 6.28,
					spinX: (this._rand() - .5) * 16,
					spinY: (this._rand() - .5) * 16
				});
			}
			this.impactGroup.add(this.shatterDebris);
			const mistGeo = new three.PlaneGeometry(3.4, 3.4);
			this._geometries.push(mistGeo);
			this.mistMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending,
				uniforms: {
					uDeep: { value: this._cDeep.clone() },
					uPrimary: { value: this._cPrimary.clone() },
					uPhase: { value: 0 },
					uAlpha: { value: 0 }
				},
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mvPos.xy += position.xy * length(vec3(instanceMatrix[0].xyz));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
				fragmentShader: `
        uniform vec3 uDeep; uniform vec3 uPrimary; uniform float uPhase; uniform float uAlpha; varying vec2 vUv;
        ${EnergyBladeFlyingSlashVFX.GLSL_NOISE}
        void main() {
          float d = length(vUv * 2.0 - 1.0); if (d > 1.0) discard;
          float n = fbm(vUv * 4.0 + uPhase * 1.2) * 0.5 + 0.5;
          float soft = pow(1.0 - d, 1.8) * smoothstep(uPhase * 0.78, uPhase * 0.78 + 0.34, n);
          gl_FragColor = vec4(mix(uDeep * 0.8, uPrimary * 0.75, n * 0.55), soft * 0.46 * uAlpha);
        }
      `
			});
			this._materials.push(this.mistMat);
			this.frostMist = new three.InstancedMesh(mistGeo, this.mistMat, 32);
			this.frostMist.frustumCulled = false;
			this.frostMist.renderOrder = 1;
			this.mistData = [];
			for (let i = 0; i < 32; i++) {
				const ang = this._rand() * Math.PI * 2, rad = .45 + this._rand() * 3.4;
				this.mistData.push({
					hitSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
					dir: new three.Vector3(Math.cos(ang) * rad, .4 + this._rand() * 2.2, Math.sin(ang) * rad + .9),
					scale: .8 + this._rand() * 1.3
				});
			}
			this.impactGroup.add(this.frostMist);
			const emberCount = 128;
			const ePos = /* @__PURE__ */ new Float32Array(384), eSize = new Float32Array(emberCount), ePhase = new Float32Array(emberCount), eLife = new Float32Array(emberCount);
			this.emberBase = [];
			for (let i = 0; i < emberCount; i++) {
				const ang = this._rand() * Math.PI * 2, rad = .3 + this._rand() * 4.6;
				this.emberBase.push({
					hitSlot: i % EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES,
					x: Math.cos(ang) * rad,
					y: -.4 + this._rand() * 3,
					z: Math.sin(ang) * rad + .5,
					rise: .8 + this._rand() * 1.8,
					sway: (this._rand() - .5) * 1.1
				});
				eSize[i] = 2.2 + this._rand() * 5;
				ePhase[i] = this._rand() * 6.28;
				eLife[i] = 0;
			}
			const eGeo = new three.BufferGeometry();
			eGeo.setAttribute("position", new three.BufferAttribute(ePos, 3));
			eGeo.setAttribute("aSize", new three.BufferAttribute(eSize, 1));
			eGeo.setAttribute("aPhase", new three.BufferAttribute(ePhase, 1));
			eGeo.setAttribute("aLife", new three.BufferAttribute(eLife, 1));
			this._geometries.push(eGeo);
			this.postEmberMat = this.moteMat.clone();
			this._materials.push(this.postEmberMat);
			this.postEmbers = new three.Points(eGeo, this.postEmberMat);
			this.postEmbers.frustumCulled = false;
			this.postEmbers.renderOrder = 6;
			this.impactGroup.add(this.postEmbers);
		}
		setParams(next) {
			Object.assign(this.params, next);
			const count = slashQuantity(this.params.slashCount);
			if (count > this._slashUnits.length) {
				const seed = this._seed;
				this._seed = this._extraBurstSeed ?? 20261123;
				for (let i = this._slashUnits.length; i < count; i++) {
					this._appendSlash(i);
					this._appendExplosion(i);
				}
				this._extraBurstSeed = this._seed;
				this._seed = seed;
			}
			this._cPrimary.set(this.params.primaryColor);
			this._cCore.set(this.params.coreColor);
			this._cDeep.set(this.params.wakeColor);
			this._cSpark.set(this.params.impactColor);
			if (this.bladeLight) this.bladeLight.color.copy(this._cPrimary);
			if (this.originLight) this.originLight.color.copy(this._cPrimary);
			this.vortexMat.uniforms.uColorA.value.copy(this._cPrimary);
			this.vortexMat.uniforms.uColorB.value.copy(this._cCore);
			this.groundRingMat.uniforms.uColor.value.copy(this._cPrimary);
			this.groundRingMat.uniforms.uCore.value.copy(this._cCore);
			this.telegraphMat.uniforms.uColor.value.copy(this._cPrimary);
			this.telegraphMat.uniforms.uCore.value.copy(this._cCore);
			this.telegraphMat.uniforms.uGlow.value = this.params.glow;
			for (let i = 0; i < this._slashUnits.length; i++) {
				const u = this._slashUnits[i];
				u.bladeMat.uniforms.uColorCore.value.copy(this._cCore);
				u.bladeMat.uniforms.uColorMid.value.copy(this._cPrimary);
				u.bladeMat.uniforms.uColorDeep.value.copy(this._cDeep);
				u.bladeMat.uniforms.uIntensity.value = this.params.glow;
				u.bladeMat.uniforms.uSharp.value = this.params.facetSharpness;
				u.auraMat.uniforms.uColorCore.value.copy(this._cCore);
				u.auraMat.uniforms.uColorMid.value.copy(this._cPrimary);
				u.auraMat.uniforms.uIntensity.value = this.params.glow;
				u.ribMat.uniforms.uColorCore.value.copy(this._cCore);
				u.ribMat.uniforms.uColorMid.value.copy(this._cPrimary);
				u.ribMat.uniforms.uIntensity.value = this.params.glow;
			}
			this.instScarMat.uniforms.uPrimary.value.copy(this._cPrimary);
			this.instScarMat.uniforms.uCore.value.copy(this._cCore);
			this.instScarMat.uniforms.uGlow.value = this.params.glow;
			this.instBurstBladeMat.uniforms.uColorCore.value.copy(this._cCore);
			this.instBurstBladeMat.uniforms.uColorMid.value.copy(this._cPrimary);
			this.instBurstBladeMat.uniforms.uColorDeep.value.copy(this._cDeep);
			this.instBurstBladeMat.uniforms.uIntensity.value = this.params.glow;
			this.instBurstBladeMat.uniforms.uSharp.value = this.params.facetSharpness;
			for (let i = 0; i < this.blastWaves.length; i++) {
				const m = this.blastWaves[i].mat;
				m.uniforms.uColorCore.value.copy(this._cCore);
				m.uniforms.uColorMid.value.copy(this._cPrimary);
				m.uniforms.uColorDeep.value.copy(this._cDeep);
				m.uniforms.uIntensity.value = this.params.glow;
				m.uniforms.uSharp.value = this.params.facetSharpness;
			}
			this.trenchMaterial.uniforms.uColorCore.value.copy(this._cCore);
			this.trenchMaterial.uniforms.uColorMid.value.copy(this._cPrimary);
			this.trenchMaterial.uniforms.uColorSpark.value.copy(this._cSpark);
			this.seamMaterial.uniforms.uColorCore.value.copy(this._cCore);
			this.seamMaterial.uniforms.uColorMid.value.copy(this._cPrimary);
			this.seamMaterial.uniforms.uIntensity.value = this.params.glow;
			this.headPlowMat.uniforms.uColorCore.value.copy(this._cCore);
			this.headPlowMat.uniforms.uColorMid.value.copy(this._cPrimary);
			this.headPlowMat.uniforms.uColorSpark.value.copy(this._cSpark);
			this.headPlowMat.uniforms.uIntensity.value = this.params.glow;
			this.sparkMat.uniforms.uColorSpark.value.copy(this._cSpark);
			this.sparkMat.uniforms.uIntensity.value = this.params.glow;
			this.needleMat.uniforms.uColorCore.value.copy(this._cCore);
			this.needleMat.uniforms.uColorMid.value.copy(this._cPrimary);
			this.needleMat.uniforms.uIntensity.value = this.params.glow;
			this.inkLineMat.uniforms.uColorAccent.value.copy(this._cPrimary);
			this.starMat.uniforms.uColorCore.value.copy(this._cCore);
			this.starMat.uniforms.uColorMid.value.copy(this._cPrimary);
			this.starMat.uniforms.uIntensity.value = this.params.glow;
			this.moteMat.uniforms.uCore.value.copy(this._cCore);
			this.moteMat.uniforms.uPrimary.value.copy(this._cPrimary);
			this.postEmberMat.uniforms.uCore.value.copy(this._cCore);
			this.postEmberMat.uniforms.uPrimary.value.copy(this._cPrimary);
			this.spikeMat.uniforms.uPrimary.value.copy(this._cPrimary);
			this.spikeMat.uniforms.uCore.value.copy(this._cCore);
			this.mistMat.uniforms.uDeep.value.copy(this._cDeep);
			this.mistMat.uniforms.uPrimary.value.copy(this._cPrimary);
		}
		setProgress(progress) {
			const t = this._clamp01(progress);
			const timeSec = t * this.duration;
			const sc = this.params.scale;
			const force = this.params.impactForce;
			const shaderTime = timeSec * 1.45;
			const { count, launchStart, flyDur, stagger, finalHitT } = this.getTimingInfo();
			const antLocal = this._clamp01(t / launchStart);
			const antVis = (t > .001 ? 1 : 0) * (1 - this._smoothstep(launchStart - .005, launchStart + .025, t));
			this.vortexMesh.visible = antVis > .005;
			if (this.vortexMesh.visible) {
				this.vortexMat.uniforms.uAlpha.value = antVis * .95;
				for (let i = 0; i < this.vortexData.length; i++) {
					const d = this.vortexData[i];
					const lt = this._clamp01((antLocal - d.delay) / (1 - d.delay));
					const r = (.14 + d.startR * (1 - this._easeInCubic(lt))) * sc;
					const ang = d.theta + lt * d.spin;
					this._v1.set(Math.cos(ang) * Math.cos(d.phi) * r, Math.sin(d.phi) * r, Math.sin(ang) * Math.cos(d.phi) * r);
					this._dummy.position.copy(this._v1);
					this._dummy.lookAt(this._zero);
					const s = (.55 + .75 * Math.sin(lt * Math.PI)) * sc;
					this._dummy.scale.set(s, s, s * d.len);
					this._dummy.updateMatrix();
					this.vortexMesh.setMatrixAt(i, this._dummy.matrix);
				}
				this.vortexMesh.instanceMatrix.needsUpdate = true;
			}
			this.groundRingMesh.visible = antVis > .005;
			if (this.groundRingMesh.visible) {
				this.groundRingMat.uniforms.uProgress.value = antLocal;
				this.groundRingMat.uniforms.uAlpha.value = antVis * .88;
				this.groundRingMesh.scale.setScalar(sc);
			}
			let maxCutZ = -Infinity, maxCutX = 0;
			let leadBladeZ = -Infinity, leadBladeX = 0;
			let leadFade = 0;
			let launchFlashEnergy = 0;
			let activeCount = 0;
			for (let i = 0; i < this._slashUnits.length; i++) this._slashUnits[i].group.visible = false;
			for (let i = 0; i < count; i++) {
				const unit = this._slashUnits[this._unitIndex(i, count)];
				const slot = this._activeSlashes[i];
				const lStart = launchStart + i * stagger;
				const flyRaw = (t - lStart) / flyDur;
				const flyClamped = this._clamp01(flyRaw);
				if (t >= lStart - .012 && t <= lStart + .045) {
					const lf = 1 - Math.abs((t - (lStart + .006)) / .038);
					launchFlashEnergy = Math.max(launchFlashEnergy, this._clamp01(lf));
				}
				const hitT = lStart + flyDur;
				const fade = (t >= lStart ? 1 : 0) * (1 - this._smoothstep(hitT, hitT + .048, t));
				const z = (flyRaw <= 1 ? (.86 * flyClamped + .14 * this._easeOutCubic(flyClamped)) * .94 : .94 + Math.min(.1, Math.min(t - hitT, .045) / flyDur * .36)) * this.flightDist - 1;
				const uScale = sc * unit.pose.scaleMul;
				const zScale = uScale * this.params.wakeLength;
				const contactZ = z + unit.contact.z * zScale;
				const contactX = unit.contact.x * uScale;
				if (t >= lStart && contactZ > maxCutZ) {
					maxCutZ = contactZ;
					maxCutX = contactX;
				}
				if (fade > .005) {
					activeCount++;
					unit.group.visible = true;
					unit.auraM.visible = this._qProfile.useAura;
					unit.group.position.set(0, 0, z);
					unit.group.scale.set(uScale, uScale, zScale);
					const uTime = shaderTime + unit.pose.seed;
					unit.bladeMat.uniforms.uTime.value = uTime;
					unit.bladeMat.uniforms.uFade.value = fade;
					unit.auraMat.uniforms.uTime.value = uTime;
					unit.auraMat.uniforms.uFade.value = fade;
					unit.inkMat.uniforms.uTime.value = uTime;
					unit.inkMat.uniforms.uFade.value = fade;
					unit.ribMat.uniforms.uTime.value = uTime;
					unit.ribMat.uniforms.uFade.value = fade;
					slot.active = true;
					slot.z = z;
					slot.fade = fade;
					slot.flyClamped = flyClamped;
					slot.roll = unit.pose.roll;
					slot.xOff = unit.pose.xOff;
					slot.yOff = unit.pose.yOff;
					if (contactZ > leadBladeZ) {
						leadBladeZ = contactZ;
						leadBladeX = contactX;
						leadFade = fade;
					}
				} else slot.active = false;
			}
			this.telegraphMesh.visible = launchFlashEnergy > .01;
			if (this.telegraphMesh.visible) {
				this.telegraphMesh.scale.setScalar((.65 + .65 * launchFlashEnergy) * sc);
				this.telegraphMat.uniforms.uAlpha.value = launchFlashEnergy;
				this.telegraphMat.uniforms.uPhase.value = t * 22;
			}
			const lightsOn = this.enableLights && this._qProfile.lights;
			if (this.originLight) this.originLight.intensity = lightsOn ? (antVis * 2.5 + launchFlashEnergy * 3.8) * this.params.glow : 0;
			this.groundContactGroup.visible = leadFade > .005;
			if (this.groundContactGroup.visible) {
				this.groundContactGroup.position.set(leadBladeX, 0, leadBladeZ);
				this.groundContactGroup.scale.set(sc, sc, sc * this.params.wakeLength);
				if (this.bladeLight) this.bladeLight.position.set(0, 2.2, leadBladeZ + 1.5);
				if (this.bladeLight) this.bladeLight.intensity = lightsOn ? 4.6 * leadFade * this.params.glow : 0;
				this.seamMaterial.uniforms.uTime.value = shaderTime;
				this.seamMaterial.uniforms.uFade.value = leadFade;
				this.seamMaterial.uniforms.uMaxTrailLen.value = Math.max(.45, Math.min(13.5, (leadBladeZ + .2) / Math.max(.5, sc * this.params.wakeLength)));
				this.headPlowMat.uniforms.uTime.value = shaderTime;
				this.headPlowMat.uniforms.uFade.value = leadFade;
			} else if (this.bladeLight) this.bladeLight.intensity = 0;
			const trenchFade = (t >= launchStart ? 1 : 0) * (1 - this._smoothstep(finalHitT + .16, .96, t));
			this.trenchMesh.visible = trenchFade > .005 && maxCutZ > 0;
			if (this.trenchMesh.visible) {
				this.trenchMaterial.uniforms.uTime.value = shaderTime;
				this.trenchMaterial.uniforms.uBladeTipZ.value = maxCutZ;
				this.trenchMaterial.uniforms.uContactX.value = maxCutX;
				this.trenchMaterial.uniforms.uFade.value = trenchFade;
			}
			this._updateTailParticles(t, timeSec, count, launchStart, flyDur, stagger, activeCount > 0, sc);
			const firstHitT = launchStart + flyDur;
			this.impactGroup.visible = t >= firstHitT;
			if (this.impactGroup.visible) {
				const burstFloorY = -1.42;
				const maxBurstPerHit = this._qProfile.burstPerHit;
				this.instBurstBladeMat.uniforms.uTime.value = shaderTime;
				this.instBurstInkMat.uniforms.uTime.value = shaderTime;
				let scarActive = 0;
				for (let b = 0; b < this._burstBuckets.length; b++) this._burstBuckets[b].activeCount = 0;
				for (let i = 0; i < count; i++) {
					const ex = this._explosionUnits[this._unitIndex(i, count)];
					const isFinal = i === count - 1;
					const hitT = launchStart + i * stagger + flyDur;
					const burstDur = isFinal ? Math.max(.36, 1 - hitT) : .25;
					const localRaw = (t - hitT) / burstDur;
					if (localRaw < 0 || localRaw > 1) continue;
					const impT = this._clamp01(localRaw);
					const bScale = (isFinal ? 1.32 : this._slashUnits[this._unitIndex(i, count)].pose.boomScale * 1.04) * force * sc;
					const scarVis = 1 - this._smoothstep(.08, .46, impT);
					if (scarVis > .005) {
						const stretchX = (.55 + .85 * this._easeOutQuint(impT)) * bScale;
						const pinchY = (1 - .55 * impT) * bScale;
						this._pos.set(ex.hitOffset.x, ex.hitOffset.y + .12, ex.hitOffset.z - .25);
						this._scale.set(stretchX, pinchY, 1);
						this._mat4.compose(this._pos, ex.scarQuat, this._scale);
						this.scarInstMesh.setMatrixAt(scarActive, this._mat4);
						this._scarInstAttr.setXY(scarActive, impT, scarVis * (isFinal ? .95 : .82));
						scarActive++;
					}
					const burstFade = this._smoothstep(0, .05, impT) * (1 - this._smoothstep(.46, 1, impT));
					if (burstFade > .005) {
						const coreFade = burstFade * (isFinal ? 1 : .94);
						const inkFade = burstFade * (isFinal ? .95 : .88);
						const timeOff = i * 2.13;
						const lim = Math.min(maxBurstPerHit, ex.burstSlashes.length);
						for (let k = 0; k < lim; k++) {
							const bs = ex.burstSlashes[k];
							const bt = this._clamp01((impT - bs.delay) / Math.max(.15, 1 - bs.delay));
							if (bt <= .001) continue;
							const bucket = this._burstBuckets[bs.bucketIdx];
							const slotIdx = bucket.activeCount++;
							const flyE = this._easeOutCubic(bt);
							const dist = (.35 + flyE * bs.speed) * bScale;
							const s = bs.scaleMul * bScale * (.78 + .28 * flyE);
							const px = ex.hitOffset.x + bs.dir.x * dist;
							const pz = ex.hitOffset.z + bs.dir.z * dist;
							const minSafeY = burstFloorY + bs.halfSpanY * s * .55;
							const py = Math.max(minSafeY, ex.hitOffset.y + bs.dir.y * dist);
							const sz = s * (.95 + .2 * this.params.wakeLength);
							this._pos.set(px, py, pz);
							this._scale.set(s, s, sz);
							this._mat4.compose(this._pos, bs.quat, this._scale);
							bucket.coreMesh.setMatrixAt(slotIdx, this._mat4);
							bucket.attrCore.setXY(slotIdx, coreFade, timeOff);
							this._scaleB.set(s * 1.07, s * 1.07, sz * 1.15);
							this._mat4B.compose(this._pos, bs.quat, this._scaleB);
							bucket.inkMesh.setMatrixAt(slotIdx, this._mat4B);
							bucket.attrInk.setXY(slotIdx, inkFade, timeOff);
						}
					}
				}
				this.scarInstMesh.count = scarActive;
				this.scarInstMesh.visible = scarActive > 0;
				if (scarActive > 0) {
					this.scarInstMesh.instanceMatrix.needsUpdate = true;
					this._scarInstAttr.needsUpdate = true;
				}
				for (let b = 0; b < this._burstBuckets.length; b++) {
					const bucket = this._burstBuckets[b];
					const ac = bucket.activeCount;
					bucket.coreMesh.count = ac;
					bucket.inkMesh.count = ac;
					bucket.coreMesh.visible = ac > 0;
					bucket.inkMesh.visible = ac > 0;
					if (ac > 0) {
						bucket.coreMesh.instanceMatrix.needsUpdate = true;
						bucket.inkMesh.instanceMatrix.needsUpdate = true;
						bucket.attrCore.needsUpdate = true;
						bucket.attrInk.needsUpdate = true;
					}
				}
				let spikeActive = 0;
				for (let i = 0; i < this.spikeData.length; i++) {
					const d = this.spikeData[i];
					const sIdx = (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : d.hitSlot) % count;
					const isFinal = sIdx === count - 1;
					const hitT = launchStart + sIdx * stagger + flyDur;
					const dur = isFinal ? .24 : .14;
					const st = (t - hitT) / dur;
					if (st >= 0 && st <= 1) {
						const vis = 1 - this._smoothstep(.28, 1, st);
						const bScale = (isFinal ? 1.24 : this._slashUnits[this._unitIndex(sIdx, count)].pose.boomScale) * force * sc;
						const grow = this._easeOutQuint(st) * bScale;
						const off = this._explosionUnits[this._unitIndex(sIdx, count)].hitOffset;
						this._dummy.position.copy(d.dir).multiplyScalar(.2 + grow * .95).add(off);
						this._v3.copy(this._dummy.position).add(d.dir);
						this._dummy.lookAt(this._v3);
						this._dummy.scale.set(d.width * vis * sc, d.width * vis * sc, d.len * (.35 + grow * .75));
						this._dummy.updateMatrix();
						this.piercingSpikes.setMatrixAt(spikeActive++, this._dummy.matrix);
					}
				}
				this.piercingSpikes.count = spikeActive;
				this.piercingSpikes.visible = spikeActive > 0;
				if (spikeActive > 0) this.piercingSpikes.instanceMatrix.needsUpdate = true;
				const gravity = 15, floorY = -1.42;
				const activeDebris = Math.floor(this.shatterData.length * this._clamp01(this.params.shardDensity / 1.5) * this._qProfile.particleScale);
				let debrisActive = 0;
				for (let i = 0; i < activeDebris; i++) {
					const d = this.shatterData[i];
					const sIdx = (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : d.hitSlot) % count;
					const isFinal = sIdx === count - 1;
					const hitT = launchStart + sIdx * stagger + flyDur;
					const lifeT = isFinal ? Math.max(.32, 1 - hitT) : .28;
					const impT = (t - hitT) / lifeT;
					if (impT >= 0 && impT <= 1) {
						const dtSec = (t - hitT) * this.duration;
						const fade = 1 - this._smoothstep(.55, 1, impT);
						const bScale = (isFinal ? 1.15 : .85) * force;
						const drag = 1 - Math.min(.48, dtSec * .36);
						const off = this._explosionUnits[this._unitIndex(sIdx, count)].hitOffset;
						const px = off.x + d.vel.x * bScale * dtSec * drag;
						const pz = off.z + d.vel.z * bScale * dtSec * drag;
						let py = off.y + d.vel.y * bScale * dtSec - .5 * gravity * dtSec * dtSec;
						if (py < floorY) py = floorY + Math.min(.32, (floorY - py) * .26 * Math.exp(-dtSec * 2.5));
						this._dummy.position.set(px, py, pz);
						this._dummy.rotation.set(d.rotX + dtSec * d.spinX, d.rotY + dtSec * d.spinY, d.rotX * .5);
						this._dummy.scale.setScalar(d.scale * fade * sc);
						this._dummy.updateMatrix();
						this.shatterDebris.setMatrixAt(debrisActive++, this._dummy.matrix);
					}
				}
				this.shatterDebris.count = debrisActive;
				this.shatterDebris.visible = debrisActive > 0;
				if (debrisActive > 0) this.shatterDebris.instanceMatrix.needsUpdate = true;
				const overallImpT = this._clamp01((t - firstHitT) / Math.max(.25, 1 - firstHitT));
				const mistEnv = this._smoothstep(0, .06, overallImpT) * (1 - this._smoothstep(.62, 1, overallImpT));
				this.frostMist.visible = false;
				this.postEmbers.visible = mistEnv > .005;
				if (this.postEmbers.visible) {
					this.postEmberMat.uniforms.uTime.value = timeSec;
					this.postEmberMat.uniforms.uAlpha.value = .94;
					const eAttr = this.postEmbers.geometry.attributes.pointPosition;
					const elAttr = this.postEmbers.geometry.attributes.aLife;
					for (let i = 0; i < this.emberBase.length; i++) {
						const b = this.emberBase[i];
						const hitT = launchStart + (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : b.hitSlot) % count * stagger + flyDur;
						const localE = (t - hitT) / Math.max(.24, 1 - hitT);
						if (localE >= 0 && localE <= 1) {
							const sp = this._easeOutCubic(localE) * force;
							eAttr.setXYZ(i, b.x * (.35 + sp * 1.15) + Math.sin(localE * 6 + i) * b.sway * .35, b.y + localE * b.rise * 1.9, b.z * (.35 + sp * 1.15));
							elAttr.setX(i, this._smoothstep(0, .08, localE) * (1 - this._smoothstep(.55, 1, localE)));
						} else elAttr.setX(i, 0);
					}
					eAttr.needsUpdate = true;
					elAttr.needsUpdate = true;
				}
				let impInkActive = 0;
				for (let i = 0; i < this.impactInkData.length; i++) {
					const d = this.impactInkData[i];
					const sIdx = (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : d.hitSlot) % count;
					const isFinal = sIdx === count - 1;
					const hitT = launchStart + sIdx * stagger + flyDur;
					const dur = isFinal ? .24 : .14;
					const st = (t - hitT) / dur;
					if (st >= 0 && st <= 1) {
						const vis = 1 - this._smoothstep(.35, 1, st);
						const grow = this._easeOutQuint(st) * (isFinal ? 1.3 : .95) * force * sc;
						const off = this._explosionUnits[this._unitIndex(sIdx, count)].hitOffset;
						this._dummy.position.copy(d.dir).multiplyScalar(.25 + grow * 1.05).add(off);
						this._v3.copy(this._dummy.position).add(d.dir);
						this._dummy.lookAt(this._v3);
						this._dummy.scale.set(d.width * vis * sc, d.width * vis * sc, d.len * (.35 + grow * .75));
						this._dummy.updateMatrix();
						this.impactInkSpikes.setMatrixAt(impInkActive++, this._dummy.matrix);
					}
				}
				this.impactInkSpikes.count = impInkActive;
				this.impactInkSpikes.visible = impInkActive > 0;
				if (impInkActive > 0) this.impactInkSpikes.instanceMatrix.needsUpdate = true;
				for (let i = 0; i < this.blastWaves.length; i++) {
					const bw = this.blastWaves[i];
					const sIdx = (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : bw.hitSlot) % count;
					const isFinal = sIdx === count - 1;
					const hitT = launchStart + sIdx * stagger + flyDur;
					const dur = isFinal ? Math.max(.22, (1 - hitT) * .58) : .18;
					const wt = (t - hitT) / dur;
					if (wt >= 0 && wt <= 1) {
						const vis = 1 - this._smoothstep(.28, 1, wt);
						const bScale = (isFinal ? 1.25 : .85) * force * sc;
						const dist = this._easeOutQuint(wt) * 4.6 * bScale;
						const off = this._explosionUnits[this._unitIndex(sIdx, count)].hitOffset;
						bw.mesh.visible = true;
						bw.mesh.position.copy(bw.dir).multiplyScalar(dist).add(off);
						bw.mesh.rotation.set(bw.baseRot.x, bw.baseRot.y + wt * .45, bw.baseRot.z);
						bw.mesh.scale.setScalar((.68 + .58 * this._easeOutCubic(wt)) * bScale);
						bw.mat.uniforms.uTime.value = shaderTime + i;
						bw.mat.uniforms.uFade.value = vis * .96;
					} else bw.mesh.visible = false;
				}
			}
		}
		_updateTailParticles(t, tSec, count, launchStart, flyDur, stagger, anyActive, sc) {
			const density = this._clamp01(this.params.shardDensity / 1.5) * this._qProfile.particleScale;
			const g = 22;
			const activeRocks = Math.floor(this.maxRocks * density);
			for (let i = 0; i < this.maxRocks; i++) {
				const r = this.rocksData[i];
				const age = tSec - (launchStart + (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : r.slashSlot) % count * stagger + r.spawnP * flyDur) * this.duration;
				if (i < activeRocks && age > 0 && age < r.life) {
					const spawnZ = (.86 * r.spawnP + .14 * this._easeOutCubic(r.spawnP)) * .94 * this.flightDist + 1.2 + r.zOffset;
					const groundY = .09;
					const vImpact1 = Math.sqrt(r.vy * r.vy + 44 * Math.max(0, r.y0 - groundY));
					const t1 = (r.vy + vImpact1) / g;
					let x, y, z, rotTime;
					if (age <= t1) {
						x = r.x0 + r.vx * age;
						y = r.y0 + r.vy * age - .5 * g * age * age;
						z = spawnZ + r.vz * age;
						rotTime = age;
					} else {
						const dt1 = age - t1, vy1 = vImpact1 * .36, t2Dur = 2 * vy1 / g;
						if (dt1 <= t2Dur) {
							x = r.x0 + r.vx * (t1 + dt1 * .54);
							y = groundY + vy1 * dt1 - .5 * g * dt1 * dt1;
							z = spawnZ + r.vz * (t1 + dt1 * .54);
							rotTime = t1 + dt1 * .52;
						} else {
							const dt2 = dt1 - t2Dur;
							x = r.x0 + r.vx * (t1 + t2Dur * .54 + dt2 * .2);
							y = groundY;
							z = spawnZ + r.vz * (t1 + t2Dur * .54 + dt2 * .2);
							rotTime = t1 + t2Dur * .52 + dt2 * .18;
						}
					}
					const lr = age / r.life;
					const shrink = (1 - this._smoothstep(.62, 1, lr)) * this._smoothstep(0, .08, lr);
					this._pos.set(x, y, z);
					this._euler.set(r.rot0.x + r.rotVel.x * rotTime, r.rot0.y + r.rotVel.y * rotTime, r.rot0.z + r.rotVel.z * rotTime);
					this._quat.setFromEuler(this._euler);
					this._scale.setScalar(r.scale * shrink * sc);
					this._mat4.compose(this._pos, this._quat, this._scale);
				} else this._mat4.makeScale(0, 0, 0);
				this.rocksMesh.setMatrixAt(i, this._mat4);
			}
			this.rocksMesh.instanceMatrix.needsUpdate = true;
			const activeSparks = Math.floor(this.maxSparks * density);
			for (let i = 0; i < this.maxSparks; i++) {
				const sp = this.sparksData[i];
				const age = tSec - (launchStart + (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : sp.slashSlot) % count * stagger + sp.spawnP * flyDur) * this.duration;
				if (i < activeSparks && age > 0 && age < sp.life) {
					const spawnZ = (.86 * sp.spawnP + .14 * this._easeOutCubic(sp.spawnP)) * .94 * this.flightDist + 1.5;
					const lf = 1 - age / sp.life;
					this._pos.set(sp.x0 + sp.vx * age, Math.max(.06, sp.y0 + sp.vy * age - 5.5 * age * age), spawnZ + sp.vz * age);
					this._euler.set(.18, sp.vx * .08, 0);
					this._quat.setFromEuler(this._euler);
					this._scale.set(sp.scale * lf * sc, 1, sp.scale * (.45 + lf * .95) * sc);
					this._mat4.compose(this._pos, this._quat, this._scale);
				} else this._mat4.makeScale(0, 0, 0);
				this.sparksMesh.setMatrixAt(i, this._mat4);
			}
			this.sparksMesh.instanceMatrix.needsUpdate = true;
			for (let i = 0; i < this.maxNeedles; i++) {
				const nd = this.needlesData[i];
				const slot = this._activeSlashes[(count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : nd.slashSlot) % count];
				if (slot && slot.active) {
					const cycle = (nd.phase + tSec * nd.speed * .35) % 1;
					const z = slot.z + 1 + (nd.zLag - cycle * 3.8) * this.params.wakeLength;
					const fade = Math.sin(cycle * Math.PI) * slot.fade;
					this._pos.set((nd.x + slot.xOff) * sc, (nd.y + slot.yOff * .5) * sc, z);
					this._euler.set(0, 0, nd.roll + slot.roll);
					this._quat.setFromEuler(this._euler);
					this._scale.set(fade * 1.1 * sc, 1, nd.lenScale * (.6 + fade * .6) * sc);
					this._mat4.compose(this._pos, this._quat, this._scale);
				} else this._mat4.makeScale(0, 0, 0);
				this.needlesMesh.setMatrixAt(i, this._mat4);
			}
			this.needlesMesh.instanceMatrix.needsUpdate = true;
			for (let i = 0; i < this.maxInkLines; i++) {
				const il = this.inkLinesData[i];
				const sIdx = (count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : il.slashSlot) % count;
				const slot = this._activeSlashes[sIdx];
				if (slot && slot.active) {
					const unit = this._slashUnits[this._unitIndex(sIdx, count)];
					const uScale = sc * unit.pose.scaleMul;
					const cycle = (il.phase + tSec * il.speed * .34) % 1;
					const span = unit.pose.halfSpanY * il.arcPos;
					const cr = Math.cos(slot.roll), sr = Math.sin(slot.roll);
					const lx = (-span * sr + il.sideOff * cr) * uScale + unit.pivot.position.x * uScale;
					const ly = Math.max(.18, (span * cr + il.sideOff * sr) * uScale + unit.pivot.position.y * uScale);
					const lz = slot.z + (il.zLag - cycle * 4.5) * this.params.wakeLength * uScale;
					const fade = Math.sin(cycle * Math.PI) * slot.fade;
					this._pos.set(lx, ly, lz);
					this._euler.set(0, 0, slot.roll);
					this._quat.setFromEuler(this._euler);
					this._scale.set(fade * il.widthScale * uScale, 1, il.lenScale * (.75 + fade * .55) * uScale);
					this._mat4.compose(this._pos, this._quat, this._scale);
				} else this._mat4.makeScale(0, 0, 0);
				this.inkLinesMesh.setMatrixAt(i, this._mat4);
			}
			this.inkLinesMesh.instanceMatrix.needsUpdate = true;
			this._quat.identity();
			for (let i = 0; i < this.maxStars; i++) {
				const st = this.starsData[i];
				const slot = this._activeSlashes[st.slashSlot % count];
				if (slot && slot.active) {
					const twinkle = .25 + .75 * Math.pow(.5 + .5 * Math.sin(tSec * st.twinkleFreq + st.twinklePhase), 2);
					this._pos.set((st.x + slot.xOff) * sc, (st.y + slot.yOff * .5) * sc, slot.z + .9 + st.zLag * this.params.wakeLength);
					this._scale.setScalar(st.scale * twinkle * slot.fade * sc);
					this._mat4.compose(this._pos, this._quat, this._scale);
				} else this._mat4.makeScale(0, 0, 0);
				this.starsMesh.setMatrixAt(i, this._mat4);
			}
			this.starsMesh.instanceMatrix.needsUpdate = true;
			this.tailMotes.visible = anyActive;
			if (anyActive) {
				this.moteMat.uniforms.uTime.value = tSec;
				this.moteMat.uniforms.uAlpha.value = .96;
				const pAttr = this.tailMotes.geometry.attributes.pointPosition;
				const lAttr = this.tailMotes.geometry.attributes.aLife;
				for (let i = 0; i < this.moteBase.length; i++) {
					const b = this.moteBase[i];
					const slot = this._activeSlashes[(count > EnergyBladeFlyingSlashVFX.AUTHORED_SLASHES ? i : b.slashSlot) % count];
					if (slot && slot.active) {
						const stream = (slot.flyClamped * 2.5 * b.drift + i * .031) % 1;
						pAttr.setXYZ(i, (b.x + slot.xOff) * sc, Math.max(.08, (b.y + slot.yOff * .5 + stream * b.yDrift) * sc), slot.z + .5 + (b.zLag * .4 - stream * 6.5) * this.params.wakeLength);
						lAttr.setX(i, Math.sin(stream * Math.PI) * (1 - stream * .35) * slot.fade);
					} else lAttr.setX(i, 0);
				}
				pAttr.needsUpdate = true;
				lAttr.needsUpdate = true;
			}
		}
		/** 動態切換 Web 遊戲效能分級 ('high' | 'medium' | 'low') */
		setQuality(tier) {
			if (!EnergyBladeFlyingSlashVFX.QUALITY_PROFILES[tier]) return;
			this.quality = tier;
			this._qProfile = EnergyBladeFlyingSlashVFX.QUALITY_PROFILES[tier];
		}
		/** 物件池友善：從任意世界座標 origin 朝 target 立即觸發連斬，零記憶體配置 */
		trigger(origin, target) {
			if (origin) this.origin.copy(origin);
			if (target) this.target.copy(target);
			this.flightDir.subVectors(this.target, this.origin);
			this.flightDist = Math.max(.5, this.flightDir.length());
			this.flightDir.divideScalar(this.flightDist);
			this.flightYaw = Math.atan2(this.flightDir.x, this.flightDir.z);
			this.laneRoot.position.copy(this.origin);
			this.laneRoot.rotation.set(0, this.flightYaw, 0);
			this.impactGroup.position.set(0, 1.5, this.flightDist);
			this.root.visible = true;
			this.active = true;
			this.elapsed = 0;
			this.setProgress(0);
			return this;
		}
		/** 遊戲主迴圈驅動（內建 dt<=0.05s 防分頁切換跳幀保護） */
		update(deltaSeconds) {
			if (!this.active) return false;
			const dt = Math.min(Math.max(deltaSeconds || 0, 0), .05);
			this.elapsed += dt;
			const p = this.elapsed / this.duration;
			if (p >= 1) {
				this.setProgress(1);
				this.stop();
				if (this.onComplete) this.onComplete(this);
				return false;
			}
			this.setProgress(p);
			return true;
		}
		/** 立即停止並隱藏（歸還物件池前呼叫） */
		stop() {
			this.active = false;
			if (this.bladeLight) this.bladeLight.intensity = 0;
			if (this.originLight) this.originLight.intensity = 0;
			this.root.visible = false;
		}
		reset() {
			this.elapsed = 0;
			this.active = true;
			this.root.visible = true;
			this.setProgress(0);
		}
		/** 啟動前預編譯全部 WebGL 著色器，徹底消除 Web 遊戲首次施放卡頓 */
		prewarm(renderer, scene, camera) {
			if (!renderer || !scene || !camera) return;
			const prevVis = this.root.visible;
			this.root.visible = true;
			this.setProgress(.35);
			renderer.compile(scene, camera);
			this.root.visible = prevVis;
		}
		dispose() {
			this.stop();
			if (this.root.parent) this.root.parent.remove(this.root);
			this._geometries.forEach((g) => g.dispose());
			this._materials.forEach((m) => m.dispose());
			this._geometries.length = 0;
			this._materials.length = 0;
		}
	};
	const ENERGY_BLADE_SLASH = Object.freeze({
		duration: 2.4,
		quantity: 8,
		maxQuantity: EnergyBladeFlyingSlashVFX.MAX_SLASHES,
		color: "#0095ff",
		seed: 202607,
		origin: Object.freeze([
			-9.2,
			0,
			-3.2
		]),
		target: Object.freeze([
			8.8,
			0,
			3
		])
	});
	function slashQuantity(value) {
		const { quantity, maxQuantity } = ENERGY_BLADE_SLASH;
		return Math.round(finiteRange(value, 1, maxQuantity, quantity));
	}
	function slashTiming(quantity, stagger) {
		const launchStart = .07, flyDur = .145;
		const spacing = Math.min(stagger, quantity > 1 ? .365 / (quantity - 1) : 0);
		const finalLaunchT = launchStart + (quantity - 1) * spacing;
		return {
			count: quantity,
			launchStart,
			flyDur,
			stagger: spacing,
			finalLaunchT,
			finalHitT: finalLaunchT + flyDur
		};
	}
	/** @param {number} quantity */
	function bladeImpactTimes(quantity = ENERGY_BLADE_SLASH.quantity) {
		const { count, launchStart, flyDur, stagger } = slashTiming(slashQuantity(quantity), .05);
		return Array.from({ length: count }, (_, i) => (launchStart + i * stagger + flyDur) * ENERGY_BLADE_SLASH.duration);
	}
	function normalizeEnergyBladeFlyingSlashOptions(options = {}) {
		const { color } = ENERGY_BLADE_SLASH;
		return {
			color: typeof options.color === "string" && /^#[0-9a-f]{6}$/i.test(options.color) ? options.color : color,
			quantity: slashQuantity(options.quantity),
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			detail: finiteRange(options.detail, .25, 2, 1),
			density: finiteRange(options.density, .125, 1, 1)
		};
	}
	function createEnergyBladeFlyingSlashEffect(spec, options = {}) {
		const { duration } = ENERGY_BLADE_SLASH, group = new three.Group(), lifecycle = { ...spec.lifecycle };
		group.name = spec.id;
		let settings = normalizeEnergyBladeFlyingSlashOptions(options), elapsed = 0, disposed = false;
		const slash = new EnergyBladeFlyingSlashVFX({
			duration,
			params: { slashCount: settings.quantity }
		});
		group.add(slash.root);
		function applyOptions() {
			slash.root.scale.setScalar(settings.size);
			slash.setParams({
				slashCount: settings.quantity,
				primaryColor: settings.color,
				glow: 1.15 * settings.detail,
				shardDensity: settings.density
			});
		}
		function sample(time) {
			elapsed = time;
			group.visible = elapsed > 0 && elapsed < duration;
			if (group.visible) slash.setProgress(elapsed / duration);
		}
		applyOptions();
		sample(0);
		return {
			group,
			duration,
			lifecycle,
			get settings() {
				return settings;
			},
			get elapsed() {
				return elapsed;
			},
			get finished() {
				return disposed || elapsed >= duration;
			},
			get phase() {
				return this.finished ? "finished" : elapsed < lifecycle.start ? "starting" : elapsed >= duration - lifecycle.end ? "ending" : "active";
			},
			update(dt) {
				if (!this.finished && Number.isFinite(dt) && dt > 0) sample(Math.min(duration, elapsed + dt * settings.speed));
			},
			seek(seconds) {
				if (!disposed && Number.isFinite(seconds)) sample(Math.min(duration, Math.max(0, seconds)));
			},
			reset() {
				if (!disposed) sample(0);
			},
			setOptions(partial = {}) {
				if (disposed) return;
				settings = normalizeEnergyBladeFlyingSlashOptions({
					...settings,
					...partial
				});
				applyOptions();
				sample(elapsed);
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				group.visible = false;
				group.removeFromParent();
				slash.dispose();
			}
		};
	}

//#endregion
exports.ENERGY_BLADE_SLASH = ENERGY_BLADE_SLASH;
exports.EnergyBladeFlyingSlashVFX = EnergyBladeFlyingSlashVFX;
exports.bladeImpactTimes = bladeImpactTimes;
exports.createEnergyBladeFlyingSlashEffect = createEnergyBladeFlyingSlashEffect;
exports.normalizeEnergyBladeFlyingSlashOptions = normalizeEnergyBladeFlyingSlashOptions;
return exports;
}
