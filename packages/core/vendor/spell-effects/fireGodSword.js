// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/fireGodSword.js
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
//#region src/effects/fire-god-sword-runtime.js
	const FIRE_GOD_SWORD = Object.freeze({
		duration: 12.45,
		landing: 6.25,
		detonation: 8.25,
		seed: 133791,
		maxParticles: 1047
	});
	const palette = Object.freeze({
		coreColor: "#fff5c4",
		flameColor: "#ff7a14",
		deepColor: "#9c1224",
		cloudColor: "#1c141d"
	});
	var FireGodSwordVFX = class {
		constructor(scene, options = {}) {
			this.scene = scene;
			this.duration = FIRE_GOD_SWORD.duration;
			this.time = 0;
			this.config = Object.assign({
				...palette,
				glowIntensity: 1,
				scale: 1,
				turbulence: 1,
				blastScale: 1
			}, options);
			this.root = new three.Group();
			this.root.name = "FireGodSwordVFX_Root";
			this.scene.add(this.root);
			this._dummy = new three.Object3D();
			this._vecA = new three.Vector3();
			this._vecB = new three.Vector3();
			this._colCore = new three.Color(this.config.coreColor);
			this._colFlame = new three.Color(this.config.flameColor);
			this._colDeep = new three.Color(this.config.deepColor);
			this._colCloud = new three.Color(this.config.cloudColor);
			this._geometries = [];
			this._materials = [];
			this._textures = [];
			this._shaderMaterials = [];
			this._bladeMeshes = [];
			this._seed = FIRE_GOD_SWORD.seed;
			this._texNoise = this._createSeamlessNoiseTexture();
			this._texSoftGlow = this._createSoftGlowTexture();
			this.vfxLight = new three.PointLight(16747556, 0, 210, 1.35);
			this.vfxLight.position.set(0, 26, 0);
			this.root.add(this.vfxLight);
			this._buildLayer1_DarkCloudVortex();
			this._buildLayer2_CelestialSkyRift();
			this._buildLayer3_GodRayShafts();
			this._buildLayer4_FullLengthFireSword();
			this._buildLayer5_SwordFlameWings();
			this._buildLayer7_ConvergingFilaments();
			this._buildLayer8_MachConeAndTrail();
			this._buildLayer9_ShockwaveRings();
			this._buildLayer10_GroundFissures();
			this._buildLayer11_PrimaryImpactPillar();
			this._buildLayer12_BallisticDebris();
			this._buildLayer13_SwordFractureShards();
			this._buildLayer14_GiantEnergyFirePillar();
			this._buildLayer15_RadialStarburstRays();
			this._buildLayer16_BillowingSmokeAndEmbers();
			this._buildLayer17_ThreeLayerBaseWindSystem();
			this._buildLayer18_UltimateSplendorLayers();
			this.applyColors();
			this.setTime(0);
		}
		_rand() {
			let t = this._seed += 1831565813;
			t = Math.imul(t ^ t >>> 15, t | 1);
			t ^= t + Math.imul(t ^ t >>> 7, t | 61);
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		}
		_clamp(v, lo, hi) {
			return v < lo ? lo : v > hi ? hi : v;
		}
		_clamp01(v) {
			return v < 0 ? 0 : v > 1 ? 1 : v;
		}
		_smoothstep(e0, e1, x) {
			const t = this._clamp01((x - e0) / (e1 - e0));
			return t * t * (3 - 2 * t);
		}
		_easeOutCubic(t) {
			const u = 1 - this._clamp01(t);
			return 1 - u * u * u;
		}
		_easeOutQuart(t) {
			const u = 1 - this._clamp01(t);
			return 1 - u * u * u * u;
		}
		_easeOutExpo(t) {
			t = this._clamp01(t);
			return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
		}
		_easeInCubic(t) {
			t = this._clamp01(t);
			return t * t * t;
		}
		_trackGeo(g) {
			this._geometries.push(g);
			return g;
		}
		_trackMat(m) {
			this._materials.push(m);
			return m;
		}
		_trackTex(t) {
			this._textures.push(t);
			return t;
		}
		_glslVertexNoiseChunk() {
			return `
      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float vnoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i + vec3(0,0,0));
        float n100 = hash31(i + vec3(1,0,0));
        float n010 = hash31(i + vec3(0,1,0));
        float n110 = hash31(i + vec3(1,1,0));
        float n001 = hash31(i + vec3(0,0,1));
        float n101 = hash31(i + vec3(1,0,1));
        float n011 = hash31(i + vec3(0,1,1));
        float n111 = hash31(i + vec3(1,1,1));
        return mix(
          mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
          mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
          f.z
        );
      }
      float fbm2(vec3 p) {
        return 0.64 * vnoise(p) + 0.36 * vnoise(p * 2.07 + vec3(9.1, 4.3, 6.2));
      }
    `;
		}
		_createSeamlessNoiseTexture() {
			const N = 256;
			const data = new Uint8Array(N * N * 4);
			const perm = (x, y, period) => {
				const ix = (x % period + period) % period;
				const iy = (y % period + period) % period;
				let h = Math.imul(ix * 374761393 + iy * 668265263, 1274126177);
				h = (h ^ h >>> 13) * 1274126177;
				return ((h ^ h >>> 16) >>> 0) / 4294967296;
			};
			const sampleTile = (u, v, freq) => {
				const x = u * freq, y = v * freq;
				const ix = Math.floor(x), iy = Math.floor(y);
				const fx = x - ix, fy = y - iy;
				const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
				const a = perm(ix, iy, freq), b = perm(ix + 1, iy, freq);
				const c = perm(ix, iy + 1, freq), d = perm(ix + 1, iy + 1, freq);
				return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
			};
			for (let y = 0; y < N; y++) {
				const v = y / N;
				for (let x = 0; x < N; x++) {
					const u = x / N;
					const f1 = sampleTile(u, v, 4) * .55 + sampleTile(u, v, 8) * .3 + sampleTile(u, v, 16) * .15;
					const f2 = sampleTile(u, v, 8) * .45 + sampleTile(u, v, 16) * .35 + sampleTile(u, v, 32) * .2;
					const ridge = 1 - Math.abs(f2 * 2 - 1);
					const idx = (y * N + x) * 4;
					data[idx + 0] = Math.min(255, Math.max(0, Math.floor(f1 * 255)));
					data[idx + 1] = Math.min(255, Math.max(0, Math.floor(f2 * 255)));
					data[idx + 2] = Math.min(255, Math.max(0, Math.floor(ridge * 255)));
					data[idx + 3] = 255;
				}
			}
			const tex = new three.DataTexture(data, N, N, three.RGBAFormat);
			tex.wrapS = tex.wrapT = three.RepeatWrapping;
			tex.magFilter = three.LinearFilter;
			tex.minFilter = three.LinearMipmapLinearFilter;
			tex.generateMipmaps = true;
			tex.needsUpdate = true;
			return this._trackTex(tex);
		}
		_createSoftGlowTexture() {
			const c = document.createElement("canvas");
			c.width = c.height = 128;
			const ctx = c.getContext("2d");
			const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
			g.addColorStop(0, "rgba(255,255,255,0.92)");
			g.addColorStop(.24, "rgba(255,235,180,0.60)");
			g.addColorStop(.54, "rgba(255,145,45,0.20)");
			g.addColorStop(.84, "rgba(190,45,10,0.04)");
			g.addColorStop(1, "rgba(0,0,0,0.0)");
			ctx.fillStyle = g;
			ctx.fillRect(0, 0, 128, 128);
			return this._trackTex(new three.CanvasTexture(c));
		}
		_createCrossFlareTexture() {
			const c = document.createElement("canvas");
			c.width = c.height = 256;
			const ctx = c.getContext("2d");
			ctx.clearRect(0, 0, 256, 256);
			const halo = ctx.createRadialGradient(128, 128, 8, 128, 128, 58);
			halo.addColorStop(0, "rgba(255,248,200,0.98)");
			halo.addColorStop(.4, "rgba(255,182,22,0.92)");
			halo.addColorStop(.66, "rgba(255,105,8,0.42)");
			halo.addColorStop(1, "rgba(255,50,0,0.0)");
			ctx.fillStyle = halo;
			ctx.beginPath();
			ctx.arc(128, 128, 58, 0, Math.PI * 2);
			ctx.fill();
			const disc = ctx.createRadialGradient(128, 128, 0, 128, 128, 30);
			disc.addColorStop(0, "rgba(255,255,255,1.0)");
			disc.addColorStop(.38, "rgba(255,244,175,0.98)");
			disc.addColorStop(.8, "rgba(255,172,18,0.96)");
			disc.addColorStop(1, "rgba(255,120,10,0.0)");
			ctx.fillStyle = disc;
			ctx.beginPath();
			ctx.arc(128, 128, 30, 0, Math.PI * 2);
			ctx.fill();
			const vgGlow = ctx.createLinearGradient(128, 2, 128, 254);
			vgGlow.addColorStop(0, "rgba(255,110,15,0.0)");
			vgGlow.addColorStop(.3, "rgba(255,175,55,0.48)");
			vgGlow.addColorStop(.5, "rgba(255,245,205,0.90)");
			vgGlow.addColorStop(.7, "rgba(255,175,55,0.48)");
			vgGlow.addColorStop(1, "rgba(255,110,15,0.0)");
			ctx.fillStyle = vgGlow;
			ctx.fillRect(123, 2, 10, 252);
			const vgCore = ctx.createLinearGradient(128, 6, 128, 250);
			vgCore.addColorStop(0, "rgba(255,220,140,0.0)");
			vgCore.addColorStop(.35, "rgba(255,250,220,0.80)");
			vgCore.addColorStop(.5, "rgba(255,255,255,1.0)");
			vgCore.addColorStop(.65, "rgba(255,250,220,0.80)");
			vgCore.addColorStop(1, "rgba(255,220,140,0.0)");
			ctx.fillStyle = vgCore;
			ctx.fillRect(126.2, 6, 3.6, 244);
			const hgGlow = ctx.createLinearGradient(14, 128, 242, 128);
			hgGlow.addColorStop(0, "rgba(255,110,15,0.0)");
			hgGlow.addColorStop(.3, "rgba(255,175,55,0.45)");
			hgGlow.addColorStop(.5, "rgba(255,245,205,0.86)");
			hgGlow.addColorStop(.7, "rgba(255,175,55,0.45)");
			hgGlow.addColorStop(1, "rgba(255,110,15,0.0)");
			ctx.fillStyle = hgGlow;
			ctx.fillRect(14, 123.5, 228, 9);
			const hgCore = ctx.createLinearGradient(20, 128, 236, 128);
			hgCore.addColorStop(0, "rgba(255,220,140,0.0)");
			hgCore.addColorStop(.35, "rgba(255,250,220,0.78)");
			hgCore.addColorStop(.5, "rgba(255,255,255,1.0)");
			hgCore.addColorStop(.65, "rgba(255,250,220,0.78)");
			hgCore.addColorStop(1, "rgba(255,220,140,0.0)");
			ctx.fillStyle = hgCore;
			ctx.fillRect(20, 126.4, 216, 3.2);
			return this._trackTex(new three.CanvasTexture(c));
		}
		_buildLayer1_DarkCloudVortex() {
			const discGeo = this._trackGeo(new three.PlaneGeometry(156, 156, 24, 24));
			discGeo.rotateX(Math.PI / 2);
			const posAttr = discGeo.attributes.position;
			for (let i = 0; i < posAttr.count; i++) {
				const x = posAttr.getX(i), z = posAttr.getZ(i);
				const r = Math.hypot(x, z);
				posAttr.setY(i, -r * r * .0014);
			}
			discGeo.computeVertexNormals();
			const discMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uGather: { value: 0 },
					uLit: { value: 0 },
					uAlpha: { value: 1 },
					uCloudColor: { value: this._colCloud.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() },
					uTurb: { value: 1 }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uGather;
        uniform float uLit;
        uniform float uAlpha;
        uniform vec3 uCloudColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        uniform float uTurb;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x);
          float swirl = ang + (1.35 - r) * 2.7 - uTime * 0.48;
          vec2 sp = vec2(cos(swirl), sin(swirl)) * r;

          float n1 = texture2D(uNoise, sp * 0.9 * uTurb + vec2(uTime * 0.04, -uTime * 0.03)).r;
          float n2 = texture2D(uNoise, sp * 2.2 - vec2(uTime * 0.07, uTime * 0.05)).g;
          float ridge = texture2D(uNoise, sp * 3.0 + vec2(0.0, uTime * 0.09)).b;
          float cloud = smoothstep(0.20, 0.78, n1 * 0.68 + n2 * 0.44);

          float innerEye = smoothstep(0.05, 0.25, r);
          float outerFade = 1.0 - smoothstep(0.42 + 0.48 * uGather, 1.0, r);
          float gatherMask = smoothstep(1.06 - uGather * 0.96, 0.14, r);
          float density = cloud * outerFade * mix(0.45, 1.0, gatherMask) * mix(1.0, innerEye, uLit * 0.85);

          // Branching crimson-gold cloud lightning veins + ominous vortex eye (0 extra draw calls!)
          float eyeGlow = (1.0 - smoothstep(0.03, 0.56, r)) * (0.58 * uGather + 0.98 * uLit);
          float boltPulse = 0.5 + 0.5 * sin(uTime * 3.2 + ang * 2.0);
          float stormVein = smoothstep(0.72, 0.92, ridge) * (1.0 - smoothstep(0.06, 0.60, r)) * uGather;
          float branchArc = smoothstep(0.86, 0.97, texture2D(uNoise, sp * 3.8 + vec2(uTime * 0.12, -uTime * 0.09)).b)
                          * (0.35 + 0.65 * boltPulse) * (1.0 - smoothstep(0.10, 0.72, r)) * uGather;
          vec3 col = mix(uCloudColor * 0.28, uCloudColor * 1.78 + vec3(0.09, 0.04, 0.13), n2);
          col = mix(col, uDeepColor * 1.40, eyeGlow * (0.50 + 0.50 * n2));
          col += uFlameColor * (eyeGlow * smoothstep(0.40, 0.80, n2) * (0.48 + 0.82 * uLit) + stormVein * 0.85);
          col += vec3(1.0, 0.92, 0.75) * branchArc * 0.95;

          float alpha = clamp(density * 0.95 * uAlpha, 0.0, 0.96);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
			}));
			this._shaderMaterials.push(discMat);
			this.cloudDisc = new three.Mesh(discGeo, discMat);
			this.cloudDisc.position.set(0, 54.5, 0);
			this.cloudDisc.renderOrder = 1;
			this.root.add(this.cloudDisc);
			const puffGeo = this._trackGeo(new three.PlaneGeometry(1, 1));
			const puffMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uCloudColor: { value: this._colCloud.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() },
					uLit: { value: 0 },
					uGather: { value: 0 },
					uAlpha: { value: 1 }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vSeed;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vSeed;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform vec3 uCloudColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        uniform float uLit;
        uniform float uGather;
        uniform float uAlpha;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float n = texture2D(uNoise, vUv * 1.45 + vec2(vSeed, uTime * 0.04)).r;
          float nHi = texture2D(uNoise, vUv * 3.1 - vec2(uTime * 0.06, vSeed)).g;
          float mask = smoothstep(0.28, 0.72, (1.0 - r * r) * (0.55 + 0.85 * n) + nHi * 0.14);
          if (mask < 0.04) discard;

          float dist = length(vWorldPos.xz);
          float nearCenter = 1.0 - smoothstep(6.0, 46.0, dist);
          float bottomLit = 1.0 - smoothstep(0.12, 0.85, vUv.y);
          vec3 col = mix(uCloudColor * 0.32, uCloudColor * 1.6 + vec3(0.09, 0.05, 0.12), nHi * 0.6 + vUv.y * 0.4);
          col = mix(col, uDeepColor * 1.35, nearCenter * bottomLit * (0.45 * uGather + 0.88 * uLit));
          col += uFlameColor * nearCenter * pow(bottomLit, 2.0) * smoothstep(0.4, 0.85, nHi) * (0.38 * uGather + 0.95 * uLit);
          gl_FragColor = vec4(col, mask * 0.84 * uAlpha);
        }
      `
			}));
			this._shaderMaterials.push(puffMat);
			this.cloudCount = 58;
			this.cloudInst = new three.InstancedMesh(puffGeo, puffMat, this.cloudCount);
			this.cloudInst.renderOrder = 2;
			this.cloudData = [];
			for (let i = 0; i < this.cloudCount; i++) {
				const ang = i / this.cloudCount * Math.PI * 2 + this._rand() * .35;
				const ring = .22 + this._rand() * .78;
				this.cloudData.push({
					baseAngle: ang,
					startRadius: 42 + ring * 36,
					endRadius: 9 + ring * 36,
					y: 47 + (this._rand() - .5) * 9.5,
					sx: 16 + this._rand() * 14,
					sy: 7.5 + this._rand() * 6.5,
					speed: (.24 + this._rand() * .32) * (ring < .55 ? 1.2 : .75),
					phase: this._rand() * Math.PI * 2
				});
			}
			this.root.add(this.cloudInst);
		}
		_buildLayer2_CelestialSkyRift() {
			const geo = this._trackGeo(new three.PlaneGeometry(46, 46));
			geo.rotateX(-Math.PI / 2);
			const mat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uIntensity: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float n1 = texture2D(uNoise, vec2(vUv.x * 2.2 - uTime * 0.08, vUv.y * 1.8 + uTime * 0.06)).r;
          float n2 = texture2D(uNoise, vec2(vUv.x * 4.4 + uTime * 0.12, vUv.y * 3.2 - uTime * 0.1)).g;
          vec2 warped = vec2(p.x * 0.92, p.y * 1.45 + (n1 - 0.5) * 0.45);
          float r = length(warped);
          if (r > 1.05) discard;
          float slit = exp(-p.y * p.y * 7.5) * exp(-p.x * p.x * 1.9);
          float core = exp(-r * r * 9.0);
          float mist = exp(-r * 2.4) * (0.48 + 0.65 * n2);
          vec3 col = uDeepColor * mist * 0.85 + uFlameColor * (slit * 0.95 + exp(-r * 3.5) * 0.65) + uCoreColor * (core * 1.15 + slit * 0.45);
          float a = clamp((mist + slit + core) * uIntensity * 0.88, 0.0, 0.92) * (1.0 - smoothstep(0.65, 1.05, r));
          gl_FragColor = vec4(col * uIntensity, a);
        }
      `
			}));
			this._shaderMaterials.push(mat);
			this.skyRift = new three.Mesh(geo, mat);
			this.skyRift.position.set(0, 49.8, 0);
			this.skyRift.renderOrder = 3;
			this.root.add(this.skyRift);
		}
		_buildLayer3_GodRayShafts() {
			const rayGeo = this._trackGeo(new three.PlaneGeometry(2.6, 44, 1, 1));
			rayGeo.translate(0, -22, 0);
			const rayMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uIntensity: { value: 0 },
					uFlameColor: { value: this._colFlame.clone() },
					uCoreColor: { value: this._colCore.clone() }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uIntensity;
        uniform vec3 uFlameColor;
        uniform vec3 uCoreColor;
        void main() {
          float edge = pow(max(sin(vUv.x * 3.14159265), 0.0), 2.0);
          float vert = smoothstep(0.0, 0.65, vUv.y) * (1.0 - smoothstep(0.85, 1.0, vUv.y));
          vec3 col = mix(uFlameColor, uCoreColor, vUv.y * 0.6);
          gl_FragColor = vec4(col * uIntensity * 0.34, edge * vert * uIntensity * 0.34);
        }
      `
			}));
			this._shaderMaterials.push(rayMat);
			this.rayCount = 14;
			this.godRays = new three.InstancedMesh(rayGeo, rayMat, this.rayCount);
			this.godRays.renderOrder = 3;
			this.rayData = [];
			for (let i = 0; i < this.rayCount; i++) this.rayData.push({
				angle: i / this.rayCount * Math.PI * 2 + this._rand() * .2,
				tilt: .25 + this._rand() * .55,
				width: .75 + this._rand() * 1.1,
				length: .75 + this._rand() * .5,
				phase: this._rand() * Math.PI * 2
			});
			this.root.add(this.godRays);
		}
		_createIndexedProfileGeometry(rings) {
			const positions = [], uvs = [], indices = [];
			const nMid = rings.length - 2;
			positions.push(0, rings[0].y, 0);
			uvs.push(.5, 0);
			for (let r = 1; r <= nMid; r++) {
				const { y, w, t } = rings[r];
				const v = r / (rings.length - 1);
				positions.push(w, y, 0);
				uvs.push(1, v);
				positions.push(0, y, -t);
				uvs.push(.5, v);
				positions.push(-w, y, 0);
				uvs.push(0, v);
				positions.push(0, y, t);
				uvs.push(.5, v);
			}
			const topIdx = 1 + nMid * 4;
			positions.push(0, rings[rings.length - 1].y, 0);
			uvs.push(.5, 1);
			for (let k = 0; k < 4; k++) {
				const kN = (k + 1) % 4;
				indices.push(0, 1 + kN, 1 + k);
			}
			for (let r = 0; r < nMid - 1; r++) {
				const baseA = 1 + r * 4, baseB = 1 + (r + 1) * 4;
				for (let k = 0; k < 4; k++) {
					const kN = (k + 1) % 4;
					indices.push(baseA + k, baseB + kN, baseB + k);
					indices.push(baseA + k, baseA + kN, baseB + kN);
				}
			}
			const lastRing = 1 + (nMid - 1) * 4;
			for (let k = 0; k < 4; k++) {
				const kN = (k + 1) % 4;
				indices.push(topIdx, lastRing + k, lastRing + kN);
			}
			const geo = new three.BufferGeometry();
			geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
			geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
			geo.setIndex(indices);
			geo.computeVertexNormals();
			return this._trackGeo(geo);
		}
		_buildLayer4_FullLengthFireSword() {
			this.swordGroup = new three.Group();
			this.root.add(this.swordGroup);
			const bladeShader = (isOuterShell, tintShift, topSoftness) => {
				const mat = this._trackMat(new three.ShaderMaterial({
					transparent: true,
					depthWrite: !isOuterShell,
					blending: isOuterShell ? three.AdditiveBlending : three.NormalBlending,
					side: isOuterShell ? three.DoubleSide : three.FrontSide,
					uniforms: {
						uNoise: { value: this._texNoise },
						uTime: { value: 0 },
						uReveal: { value: 1 },
						uSpawnAlpha: { value: 0 },
						uOverload: { value: 0 },
						uFracture: { value: 0 },
						uDropDim: { value: 1 },
						uGlow: { value: 1 },
						uTurb: { value: 1 },
						uCoreColor: { value: this._colCore.clone() },
						uFlameColor: { value: this._colFlame.clone() },
						uDeepColor: { value: this._colDeep.clone() }
					},
					vertexShader: `
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;
          varying vec2 vUv;
          varying float vWorldY;
          uniform float uTime;
          uniform float uOverload;
          void main() {
            vUv = uv;
            vec3 p = position;
            if (uOverload > 0.01) {
              p.x += sin(p.y * 2.2 + uTime * 22.0) * 0.035 * uOverload;
              p.z += cos(p.y * 2.0 - uTime * 19.0) * 0.035 * uOverload;
            }
            vLocalPos = p;
            vec4 wp = modelMatrix * vec4(p, 1.0);
            vWorldY = wp.y;
            vNormal = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
					fragmentShader: `
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;
          varying vec2 vUv;
          varying float vWorldY;
          uniform sampler2D uNoise;
          uniform float uTime;
          uniform float uReveal;
          uniform float uSpawnAlpha;
          uniform float uOverload;
          uniform float uFracture;
          uniform float uDropDim;
          uniform float uGlow;
          uniform float uTurb;
          uniform vec3 uCoreColor;
          uniform vec3 uFlameColor;
          uniform vec3 uDeepColor;
          void main() {
            if (uSpawnAlpha < 0.005) discard;
            vec2 flowUv = vec2(vLocalPos.x * 0.12, vLocalPos.y * 0.075 - uTime * 0.35) * uTurb;
            float n = texture2D(uNoise, flowUv).r;
            float nHi = texture2D(uNoise, flowUv * 2.3 + vec2(0.0, -uTime * 0.25)).g;

            // Break from the impact point upward. Cut-out fragments must not write depth.
            if (uFracture > 0.0) {
              float fractureField = 0.66 * clamp(vWorldY / 52.0, 0.0, 1.0) + 0.34 * nHi;
              if (fractureField < uFracture) discard;
            }

            // Smoothly emerge from inside the storm cloud canopy (NEVER pokes above cloud deck y=52.2!)
            float cloudCap = 1.0 - smoothstep(46.0, 52.2, vWorldY + (nHi - 0.5) * 3.6);
            // Organic molten-forging noise dissolve during the initial portal emergence (0% -> 100% smooth!)
            float forgeMask = smoothstep(1.0 - uSpawnAlpha * 1.28, 1.0 - uSpawnAlpha * 1.28 + 0.28, (0.45 + 0.65 * n));
            float topDissolve = (${topSoftness > 0 ? `smoothstep(1.0, ${topSoftness.toFixed(2)}, vUv.y + (nHi - 0.45) * 0.18)` : "1.0"}) * cloudCap * forgeMask * uSpawnAlpha;
            if (topDissolve < 0.03) discard;

            vec3 N = normalize(vNormal);
            vec3 V = normalize(vViewDir);
            float ndv = max(dot(N, V), 0.0);
            float fresnel = pow(1.0 - ndv, 2.5);

            // FIXED P1 #6: Rich crimson-molten inner blade facets + crisp razor-bright gold edges & tip!
            float facetShade = dot(N, normalize(vec3(0.6, 0.35, 0.72))) * 0.5 + 0.5;
            float tipHeat = 1.0 - smoothstep(0.0, 11.5, vLocalPos.y);
            float edgeBlade = pow(abs(vUv.x - 0.5) * 2.0, 3.2);
            float centerSpine = pow(1.0 - abs(vUv.x - 0.5) * 2.0, 7.5);
            float troughDark = (1.0 - edgeBlade) * (1.0 - centerSpine) * smoothstep(0.10, 0.88, vUv.y);

            float magma = smoothstep(0.26, 0.76, n * 0.65 + nHi * 0.42);
            // Flowing molten divine rune chevrons & crackling spine arc along the 2x greatsword!
            float runeWave = sin(vLocalPos.y * 0.85 - uTime * 5.2 + abs(vLocalPos.x) * 1.2);
            float runeMask = smoothstep(0.84, 0.96, runeWave) * smoothstep(0.55, 0.85, nHi) * (1.0 - edgeBlade) * 0.85;
            vec3 innerBase = mix(vec3(0.18, 0.012, 0.025), uDeepColor * (0.50 + 0.52 * facetShade), 1.0 - troughDark * 0.70);
            vec3 col = mix(innerBase, uFlameColor * 0.98, magma * 0.70 + ${tintShift});
            col = mix(col, uCoreColor * 1.06, clamp(tipHeat * 0.92 + edgeBlade * 0.90 + centerSpine * 0.82 + runeMask * 0.72 + fresnel * 0.38, 0.0, 0.98));

            if (uOverload > 0.01) {
              float crack = texture2D(uNoise, vLocalPos.xy * 0.25 + vec2(0.0, uTime * 0.15)).b;
              float cracks = smoothstep(0.76 - uOverload * 0.10, 0.94, crack);
              col = mix(col, vec3(1.0, 0.98, 0.90) * (1.2 + uGlow * 0.25), cracks * uOverload * 0.72);
            }

            // Forging ignition glow: newly emerged blade transitions from blinding celestial plasma -> faceted molten steel!
            float forgeFlash = (1.0 - uReveal) * 0.85;
            float forgeWave = exp(-pow((vLocalPos.y - uReveal * 42.0) * 0.18, 2.0)) * (1.0 - smoothstep(0.85, 1.0, uReveal));
            col = mix(col, mix(vec3(1.0, 0.98, 0.90), uCoreColor, 0.35) * 1.25, clamp(forgeFlash * 0.65 + forgeWave * 0.85, 0.0, 0.92));

            ${isOuterShell ? `float alpha = clamp((fresnel * 0.65 + edgeBlade * 0.42 + tipHeat * 0.24) * 0.28 * uGlow * uDropDim * topDissolve, 0.0, 0.38);
                 gl_FragColor = vec4(col * (0.78 + 0.18 * uGlow), alpha);` : `gl_FragColor = vec4(col * (0.86 + 0.14 * uGlow), 0.99 * topDissolve);`}
          }
        `
				}));
				this._shaderMaterials.push(mat);
				return mat;
			};
			const mainBladeRings = [
				{
					y: 0,
					w: 0,
					t: 0
				},
				{
					y: 8.5,
					w: 4.2,
					t: 1.44
				},
				{
					y: 16.5,
					w: 6.8,
					t: 2.36
				},
				{
					y: 26,
					w: 6.5,
					t: 2.28
				},
				{
					y: 36,
					w: 6.24,
					t: 2.2
				},
				{
					y: 48,
					w: 6,
					t: 2.12
				},
				{
					y: 59,
					w: 5.76,
					t: 2.04
				},
				{
					y: 68.5,
					w: 5.5,
					t: 1.96
				},
				{
					y: 70,
					w: 0,
					t: 0
				}
			];
			this.swordLowerCore = new three.Mesh(this._createIndexedProfileGeometry(mainBladeRings), bladeShader(false, "0.0", 0));
			this.swordLowerCore.renderOrder = 6;
			this.swordGroup.add(this.swordLowerCore);
			const mainAuraRings = mainBladeRings.map((r) => ({
				y: r.y === 0 ? -.3 : r.y,
				w: r.w * 1.1,
				t: r.t * 1.2
			}));
			this.swordLowerAura = new three.Mesh(this._createIndexedProfileGeometry(mainAuraRings), bladeShader(true, "0.05", 0));
			this.swordLowerAura.renderOrder = 7;
			this.swordGroup.add(this.swordLowerAura);
			this._bladeMeshes = [this.swordLowerCore, this.swordLowerAura];
			const tipHaloMat = this._trackMat(new three.SpriteMaterial({
				map: this._texSoftGlow,
				color: this._colFlame.clone(),
				transparent: true,
				blending: three.AdditiveBlending,
				depthWrite: false,
				opacity: .34
			}));
			this.swordTipHalo = new three.Sprite(tipHaloMat);
			this.swordTipHalo.position.set(0, 8, -.8);
			this.swordTipHalo.scale.set(16, 22, 1);
			this.swordTipHalo.renderOrder = 5;
			this.swordGroup.add(this.swordTipHalo);
		}
		_buildLayer5_SwordFlameWings() {
			const vaporGeo = this._trackGeo(new three.PlaneGeometry(1, 1));
			const vaporMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uIntensity: { value: 0 },
					uTurb: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        attribute float aSeed;
        varying vec2 vUv;
        varying float vSeed;
        varying float vWorldY;
        void main() {
          vUv = uv;
          vSeed = aSeed;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldY = wp.y;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vSeed;
        varying float vWorldY;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uIntensity;
        uniform float uTurb;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          if (uIntensity < 0.01) discard;
          // Strictly stay below cloud deck & celestial rune rings (ZERO poking above rings!)
          float cloudClip = 1.0 - smoothstep(43.5, 48.2, vWorldY);
          if (cloudClip < 0.02) discard;

          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;

          // Billowing rising thermal heat shimmer & incandescent steam wisps
          vec2 uv1 = vec2(vUv.x * 1.8 + vSeed * 2.3, vUv.y * 1.4 - uTime * 0.55) * uTurb;
          vec2 uv2 = vec2(vUv.x * 3.4 - vSeed * 1.7, vUv.y * 2.6 - uTime * 0.92);
          float n1 = texture2D(uNoise, uv1).r;
          float n2 = texture2D(uNoise, uv2).g;
          float wisp = (1.0 - r * r) * (0.42 + 0.85 * n1) * (0.65 + 0.45 * n2);
          float mask = smoothstep(0.24, 0.72, wisp) * cloudClip;
          if (mask < 0.02) discard;

          // Soft warm amber-crimson radiant heat haze (subtle & atmospheric, never blocky!)
          vec3 hazeCol = mix(uDeepColor * 0.85, uFlameColor * 1.08, smoothstep(0.18, 0.68, wisp));
          hazeCol = mix(hazeCol, uCoreColor * 1.05, smoothstep(0.68, 0.95, wisp) * 0.55);
          gl_FragColor = vec4(hazeCol, mask * uIntensity * 0.34);
        }
      `
			}));
			this._shaderMaterials.push(vaporMat);
			this.heatVaporCount = 28;
			const seedArr = new Float32Array(this.heatVaporCount);
			this.heatVaporData = [];
			for (let i = 0; i < this.heatVaporCount; i++) {
				seedArr[i] = this._rand();
				this.heatVaporData.push({
					angle: i / this.heatVaporCount * Math.PI * 2 + (this._rand() - .5) * .35,
					phase: this._rand(),
					speed: .42 + this._rand() * .38,
					yLocal: 3 + this._rand() * 20,
					startR: 3.8 + this._rand() * 2.4,
					driftR: 8.5 + this._rand() * 8,
					riseY: 6.5 + this._rand() * 7.5,
					size: 7.5 + this._rand() * 6.5
				});
			}
			vaporGeo.setAttribute("aSeed", new three.InstancedBufferAttribute(seedArr, 1));
			this.wingInst = new three.InstancedMesh(vaporGeo, vaporMat, this.heatVaporCount);
			this.wingInst.renderOrder = 5;
			this.root.add(this.wingInst);
			this.wingMat = vaporMat;
		}
		_buildLayer7_ConvergingFilaments() {
			this.filamentCount = 44;
			const geo = this._trackGeo(new three.CylinderGeometry(.04, .16, 6.2, 5, 1, true));
			geo.rotateX(Math.PI / 2);
			const mat = this._trackMat(new three.MeshBasicMaterial({
				color: 16759637,
				transparent: true,
				opacity: .72,
				blending: three.AdditiveBlending,
				depthWrite: false,
				side: three.DoubleSide
			}));
			this.filamentInst = new three.InstancedMesh(geo, mat, this.filamentCount);
			this.filamentInst.renderOrder = 8;
			this.root.add(this.filamentInst);
			this.filamentData = [];
			for (let i = 0; i < this.filamentCount; i++) {
				const theta = this._rand() * Math.PI * 2;
				const phi = (this._rand() - .35) * 1.05;
				this.filamentData.push({
					dir: new three.Vector3(Math.cos(theta) * Math.cos(phi), Math.sin(phi) + .2, Math.sin(theta) * Math.cos(phi)).normalize(),
					startR: 26 + this._rand() * 22,
					cycleOffset: this._rand(),
					speed: .65 + this._rand() * .55,
					thickness: .6 + this._rand() * .9
				});
			}
		}
		_buildLayer8_MachConeAndTrail() {
			const bowSteps = 26;
			const bowPts = [];
			for (let i = 0; i <= bowSteps; i++) {
				const t = i / bowSteps;
				const r = .55 + Math.pow(t, .54) * 36.2;
				const y = -1.2 + Math.pow(t, 1.82) * 26.5;
				bowPts.push(new three.Vector2(r, y));
			}
			const bowGeo = this._trackGeo(new three.LatheGeometry(bowPts, 48));
			const bowMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				extensions: { derivatives: true },
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uImpactProg: { value: 0 },
					uGlow: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vGroundSquash;
        uniform float uTime;
        void main() {
          vUv = uv;
          vec3 p = position;
          float wave = sin(uv.x * 25.1327 + uTime * 13.0) * 0.55 + cos(uv.x * 37.699 - uTime * 10.0) * 0.30;
          p.xz *= 1.0 + wave * 0.022 * smoothstep(0.15, 1.0, uv.y);
          p.y += wave * 0.35 * smoothstep(0.25, 1.0, uv.y);

          vec4 wp = modelMatrix * vec4(p, 1.0);
          // Dynamic ground-arrival upward-curling blast lip (ZERO underground clipping!)
          float under = max(0.0, 0.45 - wp.y);
          vGroundSquash = clamp(under * 0.16, 0.0, 1.0);
          if (wp.y < 0.45) {
            float radLen = max(length(wp.xz), 0.001);
            wp.xz += (wp.xz / radLen) * under * 1.25;
            float lipCurl = 0.55 + 0.45 * sin(uv.x * 18.8495 + uTime * 7.5);
            float rimLift = pow(clamp(under * 0.18, 0.0, 1.0), 1.35) * (2.4 + lipCurl * 2.2) * smoothstep(0.15, 0.75, uv.y);
            wp.y = 0.45 + rimLift;
          }
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vGroundSquash;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uImpactProg;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;

        float hash11(float p) {
          p = fract(p * 0.1031);
          p *= p + 33.33;
          p *= p + p;
          return fract(p);
        }

        // Screen-space AA hairline anime ink speed lines
        float aaFineSpeedLines(vec2 uv, float cols, float tSpeed, float widthFrac, float density) {
          float xScaled = uv.x * cols;
          float id = floor(xScaled);
          float fx = fract(xScaled) - 0.5;
          float rnd = hash11(id + cols * 0.37);
          if (rnd < density) return 0.0;
          float rnd2 = hash11(id * 1.73 + 11.4);
          float yFlow = fract(uv.y * (0.82 + rnd2 * 0.55) - uTime * (tSpeed + rnd2 * 1.1) + rnd * 5.0);
          float yTaper = smoothstep(0.0, 0.18, yFlow) * (1.0 - smoothstep(0.68, 1.0, yFlow));
          float halfW = widthFrac * (0.58 + 0.55 * rnd2) * yTaper;
          float fw = max(fwidth(xScaled), 0.015);
          float aaW = max(halfW, fw * 0.72);
          float cov = clamp(halfW / fw, 0.0, 1.0);
          return (1.0 - smoothstep(aaW - fw, aaW + fw, abs(fx))) * cov * yTaper;
        }

        void main() {
          if (uAlpha < 0.01) discard;
          float faceMult = gl_FrontFacing ? 1.0 : 0.18;
          float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
          float rim = pow(1.0 - ndv, 1.25);

          // Vertically-stretched luminous flame curtain streaks (matches brave_Vp3wlwRFqr.jpg!)
          float st1 = texture2D(uNoise, vec2(vUv.x * 16.0, vUv.y * 0.55 - uTime * 3.2)).r;
          float st2 = texture2D(uNoise, vec2(vUv.x * 30.0 + 0.37, vUv.y * 0.95 - uTime * 4.8)).g;
          float st3 = texture2D(uNoise, vec2(vUv.x * 7.0 - 0.21, vUv.y * 1.4 - uTime * 2.4)).b;
          float vertStreaks = st1 * 0.50 + st2 * 0.38 + st3 * 0.28;

          float groundErode = uImpactProg * 0.62 + vGroundSquash * 0.30;
          float touchFade = (1.0 - smoothstep(0.04, 0.38, vGroundSquash)) * (1.0 - uImpactProg);

          // Organic warped vertical coordinate
          float wy = vUv.y + (st3 - 0.5) * 0.08 + (st1 - 0.5) * 0.04;

          // 1) Bold Jagged Pitch-Black Leading-Edge Ink Contour (iconic bottom rim of brave_Vp3wlwRFqr.jpg!)
          float leadEdgeInk = smoothstep(0.015, 0.045, wy) * (1.0 - smoothstep(0.065, 0.115, wy)) * touchFade;

          // 2) Bold Jagged Pitch-Black Radial Energy Veins sweeping up the dome (6 jagged ink lightning ribs!)
          float veinWarp = (texture2D(uNoise, vec2(vUv.x * 8.0, vUv.y * 4.2 - uTime * 3.0)).r - 0.5) * 0.24
                         + (texture2D(uNoise, vec2(vUv.x * 18.0, vUv.y * 8.5 - uTime * 5.2)).g - 0.5) * 0.11;
          float veinPhase = abs(fract(vUv.x * 6.0 + veinWarp) - 0.5) * 2.0;
          float veinThick = 0.065 + (1.0 - vUv.y) * 0.035;
          float jaggedVeins = (1.0 - smoothstep(veinThick * 0.45, veinThick, veinPhase))
                            * smoothstep(0.03, 0.14, vUv.y) * (1.0 - smoothstep(0.76, 0.98, vUv.y)) * touchFade;

          // 3) Ultra-fine AA hairline pitch-black speed lines layered over the fiery streaks
          float slZone = smoothstep(0.18, 0.30, vUv.y) * (1.0 - smoothstep(0.76, 0.98, vUv.y));
          float fineBlack = aaFineSpeedLines(vUv, 82.0, 2.8, 0.080, 0.58) * slZone * touchFade;

          float allInk = clamp(max(max(leadEdgeInk * 0.95, jaggedVeins * 0.92), fineBlack * 0.85), 0.0, 1.0);

          // 4) Luminous Streaky Fire Curtain Body (deep crimson outer -> blazing orange mid -> hot gold-white vertical flares!)
          float bodyFade = smoothstep(0.03, 0.12, wy) * (1.0 - smoothstep(0.56, 0.98, wy + (st3 - 0.5) * 0.22));
          float bodyMask = smoothstep(0.24 + groundErode * 0.55, 0.48 + groundErode * 0.55, vertStreaks + (1.0 - wy) * 0.28 + rim * 0.18) * bodyFade;

          float totalMask = max(bodyMask * 0.88, allInk * 0.96);
          if (totalMask < 0.04) discard;

          // Fire-palette equivalent of brave_Vp3wlwRFqr.jpg's indigo -> violet -> blazing white-magenta!
          vec3 deepEmber = vec3(0.28, 0.015, 0.025);
          vec3 richCrimson = uDeepColor * 1.35;
          vec3 blazingOrange = uFlameColor * 1.28;
          vec3 hotSolarCore = mix(uCoreColor, vec3(1.0, 0.98, 0.90), 0.52) * 1.22;

          // Upper/mid vertical plasma flare intensity (brightest in glowing vertical streaks!)
          float flareHot = clamp(pow(vertStreaks, 1.45) * 1.35 * smoothstep(0.10, 0.42, wy) + rim * 0.25, 0.0, 1.0);
          vec3 col = mix(deepEmber, richCrimson, smoothstep(0.08, 0.34, vertStreaks + wy * 0.35));
          col = mix(col, blazingOrange, smoothstep(0.36, 0.62, vertStreaks + flareHot * 0.42));
          col = mix(col, hotSolarCore, smoothstep(0.66, 0.88, flareHot + pow(st1 * st2, 0.8) * 0.55));

          // Crackling white-gold plasma lightning threads dancing beside the jagged ink veins!
          float boltEdge = smoothstep(veinThick * 0.9, veinThick * 2.1, veinPhase) * (1.0 - smoothstep(veinThick * 2.1, veinThick * 3.4, veinPhase));
          float boltSpark = boltEdge * smoothstep(0.55, 0.82, st2) * smoothstep(0.08, 0.25, vUv.y) * touchFade;
          col += hotSolarCore * boltSpark * 0.85;

          // Carve crisp pitch-black ink contour, jagged veins & hairline speed lines directly into the flame dome!
          vec3 inkBlack = vec3(0.012, 0.006, 0.016);
          col = mix(col * (0.94 + 0.18 * uGlow), inkBlack, clamp(allInk * 0.97, 0.0, 1.0));

          float alpha = clamp(totalMask * faceMult, 0.0, 0.95) * uAlpha;
          gl_FragColor = vec4(col, alpha);
        }
      `
			}));
			this._shaderMaterials.push(bowMat);
			this.machCone = new three.Mesh(bowGeo, bowMat);
			this.machCone.renderOrder = 9;
			this.swordGroup.add(this.machCone);
			const outerBowPts = [];
			for (let i = 0; i <= bowSteps; i++) {
				const t = i / bowSteps;
				const r = 1.6 + Math.pow(t, .5) * 40.8;
				const y = -1.6 + Math.pow(t, 1.88) * 23;
				outerBowPts.push(new three.Vector2(r, y));
			}
			const outerBowGeo = this._trackGeo(new three.LatheGeometry(outerBowPts, 48));
			const outerBowMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.FrontSide,
				extensions: { derivatives: true },
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uImpactProg: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vGroundSquash;
        uniform float uTime;
        void main() {
          vUv = uv;
          vec3 p = position;
          float wave = sin(uv.x * 18.849 - uTime * 11.0) * 0.50;
          p.xz *= 1.0 + wave * 0.020 * uv.y;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          float under = max(0.0, 0.50 - wp.y);
          vGroundSquash = clamp(under * 0.16, 0.0, 1.0);
          if (wp.y < 0.50) {
            float radLen = max(length(wp.xz), 0.001);
            wp.xz += (wp.xz / radLen) * under * 1.35;
            float lipCurl = 0.5 + 0.5 * cos(uv.x * 12.566 - uTime * 8.0);
            wp.y = 0.50 + pow(clamp(under * 0.18, 0.0, 1.0), 1.3) * (2.6 + lipCurl * 2.4) * smoothstep(0.15, 0.75, uv.y);
          }
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vGroundSquash;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uImpactProg;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;

        void main() {
          if (uAlpha < 0.01) discard;
          float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
          float flank = pow(1.0 - ndv, 1.35) * smoothstep(0.04, 0.42, ndv) * 1.65;

          float st1 = texture2D(uNoise, vec2(vUv.x * 14.0 + 0.17, vUv.y * 0.65 - uTime * 3.6)).r;
          float st2 = texture2D(uNoise, vec2(vUv.x * 24.0 - 0.23, vUv.y * 1.2 - uTime * 5.0)).g;
          float streaks = st1 * 0.6 + st2 * 0.4;
          float groundErode = uImpactProg * 0.58 + vGroundSquash * 0.28;

          float band = smoothstep(0.06, 0.22, vUv.y) * (1.0 - smoothstep(0.48, 0.96, vUv.y + (st1 - 0.5) * 0.26));
          float glowVeil = smoothstep(0.36 + groundErode * 0.45, 0.64 + groundErode * 0.45, streaks + flank * 0.35) * band;
          if (glowVeil < 0.04) discard;

          vec3 col = mix(uDeepColor * 1.15, uFlameColor * 1.22, smoothstep(0.35, 0.72, streaks));
          col = mix(col, uCoreColor * 1.08, smoothstep(0.74, 0.94, streaks) * 0.65);
          gl_FragColor = vec4(col, glowVeil * (0.34 + flank * 0.36) * uAlpha);
        }
      `
			}));
			this._shaderMaterials.push(outerBowMat);
			this.outerBowShock = new three.Mesh(outerBowGeo, outerBowMat);
			this.outerBowShock.renderOrder = 10;
			this.swordGroup.add(this.outerBowShock);
		}
		_buildLayer9_ShockwaveRings() {
			const createRing = () => {
				const geo = this._trackGeo(new three.RingGeometry(.68, 1, 56, 1));
				geo.rotateX(-Math.PI / 2);
				const mat = this._trackMat(new three.ShaderMaterial({
					transparent: true,
					depthWrite: false,
					blending: three.AdditiveBlending,
					side: three.DoubleSide,
					uniforms: {
						uNoise: { value: this._texNoise },
						uAlpha: { value: 0 },
						uTime: { value: 0 },
						uCoreColor: { value: this._colCore.clone() },
						uFlameColor: { value: this._colFlame.clone() }
					},
					vertexShader: `varying vec3 vPos; void main(){ vPos=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
					fragmentShader: `
          varying vec3 vPos;
          uniform sampler2D uNoise;
          uniform float uAlpha;
          uniform float uTime;
          uniform vec3 uCoreColor;
          uniform vec3 uFlameColor;
          void main() {
            float r = length(vPos.xz);
            float t = clamp((r - 0.68) / 0.32, 0.0, 1.0);
            vec2 dir = vPos.xz / max(r, 0.001);
            float n1 = texture2D(uNoise, dir * 1.15 + vec2(uTime * 0.22, -uTime * 0.16)).r;
            float n2 = texture2D(uNoise, dir * 2.6 - vec2(uTime * 0.42)).g;
            float radialPerturb = clamp(t + (n1 - 0.5) * 0.26, 0.0, 1.0);
            float sharpFront = smoothstep(0.08, 0.72, radialPerturb) * (1.0 - smoothstep(0.78, 1.0, radialPerturb));
            float tornTrail = smoothstep(0.24, 0.84, n2 + radialPerturb * 0.38);
            vec3 col = mix(uFlameColor, uCoreColor, pow(radialPerturb, 1.8) * 0.75);
            gl_FragColor = vec4(col * 0.92, sharpFront * tornTrail * uAlpha);
          }
        `
				}));
				this._shaderMaterials.push(mat);
				const mesh = new three.Mesh(geo, mat);
				mesh.position.y = .18;
				mesh.renderOrder = 4;
				this.root.add(mesh);
				return mesh;
			};
			this.shockRing1A = createRing();
			this.shockRing1B = createRing();
			this.shockRing2A = createRing();
			this.shockRing2B = createRing();
		}
		_updateShockRing(mesh, tStart, dur, maxR, intensity, glow, blast) {
			const dt = this.time - tStart;
			if (dt < 0 || dt > dur) {
				mesh.visible = false;
				return;
			}
			const p = dt / dur;
			const r = 2.4 + this._easeOutExpo(p) * maxR * blast;
			const a = (1 - this._smoothstep(.12, 1, p)) * intensity * glow;
			mesh.visible = a > .01;
			mesh.scale.set(r, 1, r);
			mesh.material.uniforms.uAlpha.value = a;
			mesh.material.uniforms.uTime.value = this.time;
		}
		_buildLayer10_GroundFissures() {
			this.fissureGroup = new three.Group();
			this.root.add(this.fissureGroup);
			const geo = this._trackGeo(new three.PlaneGeometry(124, 124));
			geo.rotateX(-Math.PI / 2);
			const mat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uSpread: { value: 0 },
					uHeat: { value: 0 },
					uCoolProg: { value: 0 },
					uDissolve: { value: 0 },
					uGlow: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uSpread;
        uniform float uHeat;
        uniform float uCoolProg;
        uniform float uDissolve;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;

        vec2 hash22(vec2 p) {
          p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
          return fract(sin(p) * 43758.5453);
        }

        // True Voronoi edge distance (returns distance to nearest tectonic fracture border!)
        float voronoiEdge(vec2 x) {
          vec2 n = floor(x);
          vec2 f = fract(x);
          vec2 mg, mr;
          float md = 8.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = hash22(n + g);
              vec2 r = g + (0.15 + 0.70 * o) - f;
              float d = dot(r, r);
              if (d < md) { md = d; mr = r; mg = g; }
            }
          }
          md = 8.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = mg + vec2(float(i), float(j));
              vec2 o = hash22(n + g);
              vec2 r = g + (0.15 + 0.70 * o) - f;
              if (dot(mr - r, mr - r) > 0.0001) {
                md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
              }
            }
          }
          return md;
        }

        // Evaluates multi-tier fracture mask at a given world-plane coord (for parallax layers!)
        void evalCracks(vec2 p, float spread, out float primaryCanyon, out float secondaryVein, out float microWeb) {
          float r = length(p);
          float ang = atan(p.y, p.x);
          vec2 warp = (texture2D(uNoise, p * 0.65 + 0.5).rg - 0.5) * 0.28;
          vec2 wp = p + warp;

          // Tier 1: Wide dramatic radial tectonic rifts + coarse Voronoi plates
          float radSpokes = abs(sin((ang + warp.x * 1.45) * 4.5));
          float v1 = voronoiEdge(wp * 4.2);
          float radialCut = 1.0 - smoothstep(0.0, 0.145 * (1.0 - r * 0.42), radSpokes);
          float voroCut1 = 1.0 - smoothstep(0.0, 0.095 * (1.0 - r * 0.35), v1);
          float fade1 = 1.0 - smoothstep(spread * 0.35, spread * 0.96, r);
          primaryCanyon = clamp(max(radialCut * 0.95, voroCut1 * 0.92) * fade1, 0.0, 1.0);

          // Tier 2: Branching secondary Voronoi magma veins
          float v2 = voronoiEdge(wp * 9.5 + vec2(3.7, 1.9));
          float fade2 = 1.0 - smoothstep(spread * 0.42, spread * 1.0, r);
          secondaryVein = (1.0 - smoothstep(0.0, 0.072, v2)) * fade2;

          // Tier 3: Fine glowing spiderweb micro-fractures near center & mid zones
          float v3 = voronoiEdge(wp * 18.0 + vec2(-2.4, 5.1));
          float fade3 = 1.0 - smoothstep(spread * 0.25, spread * 0.82, r);
          microWeb = (1.0 - smoothstep(0.0, 0.052, v3)) * fade3;
        }

        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > uSpread + 0.08 || uHeat <= 0.005) discard;

          // Compute camera view parallax offset on XZ ground plane for genuine 3D abyssal canyon depth!
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec2 parDir = V.xz / max(V.y, 0.28);

          float c1, c2, c3;
          evalCracks(p, uSpread, c1, c2, c3);

          // Optimized single-tier parallax sampling for Tier 1 abyssal canyons (55% faster GPU fragment cost, identical 3D depth!)
          vec2 p1 = p - parDir * 0.022;
          vec2 p2 = p - parDir * 0.048;
          vec2 w1 = (texture2D(uNoise, p1 * 0.65 + 0.5).rg - 0.5) * 0.28;
          vec2 w2 = (texture2D(uNoise, p2 * 0.65 + 0.5).rg - 0.5) * 0.28;
          float f1 = 1.0 - smoothstep(uSpread * 0.35, uSpread * 0.96, length(p1));
          float f2 = 1.0 - smoothstep(uSpread * 0.35, uSpread * 0.96, length(p2));
          float d1a = (1.0 - smoothstep(0.0, 0.095, voronoiEdge((p1 + w1) * 4.2))) * f1;
          float d2a = (1.0 - smoothstep(0.0, 0.095, voronoiEdge((p2 + w2) * 4.2))) * f2;

          // Scorched basalt outer crack lip (dark charred crater rim framing every fissure!)
          float lip1 = smoothstep(0.02, 0.26, c1) * (1.0 - smoothstep(0.45, 0.85, c1));
          float lip2 = smoothstep(0.04, 0.30, c2) * (1.0 - smoothstep(0.55, 0.90, c2));
          float scorchField = exp(-r * r * 3.8) * (1.0 - smoothstep(uSpread * 0.35, uSpread * 0.98, r));

          // Flowing incandescent magma texture inside the recessed cracks
          float flow1 = texture2D(uNoise, p * 2.4 + vec2(uTime * 0.14, -uTime * 0.18)).r;
          float flow2 = texture2D(uNoise, p * 5.2 - vec2(uTime * 0.22, uTime * 0.16)).g;
          float magmaFlow = flow1 * 0.60 + flow2 * 0.45;

          // Faint burned concentric arcane impact ring etched into the shattered earth!
          float ang = atan(p.y, p.x);
          float runeRing1 = smoothstep(0.028, 0.0, abs(r - uSpread * 0.46)) * smoothstep(0.32, 0.65, sin(ang * 16.0 + flow1 * 2.2));
          float runeRing2 = smoothstep(0.018, 0.0, abs(r - uSpread * 0.72)) * smoothstep(0.42, 0.75, cos(ang * 24.0 - flow2 * 2.0));
          float arcaneBurn = (runeRing1 * 0.85 + runeRing2 * 0.65) * (1.0 - uCoolProg * 0.45);

          // Combine recessed parallax lava depth + surface cracks + molten crater center
          float abyssFloor = clamp(d2a * 0.95 + d1a * 0.55, 0.0, 1.0);
          float lavaMask = clamp(max(max(c1, c2 * 0.85), max(c3 * 0.68, arcaneBurn * 0.75)), 0.0, 1.0);
          float craterCore = exp(-r * r * 11.0) * (0.72 + 0.35 * magmaFlow) * (1.0 - uCoolProg * 0.72);
          float hotGlow = clamp(lavaMask + craterCore * 0.88, 0.0, 1.0);

          // Procedural noise texture dissolve at finale end (erodes cracks cleanly from edges inward with glowing ember rim!)
          float dissolveNoise = magmaFlow * 0.72 + (1.0 - clamp(r / max(uSpread, 0.05), 0.0, 1.0)) * 0.36;
          float dCut = uDissolve * 1.18 - 0.08;
          float dissolveMask = 1.0 - smoothstep(dCut, dCut + 0.14, dissolveNoise);
          float keepMask = smoothstep(dCut, dCut + 0.14, dissolveNoise);
          if (keepMask < 0.02 || uDissolve > 0.99) discard;

          // Total visible footprint (charred basalt halo + glowing canyons)
          float charAlpha = clamp((scorchField * 0.62 + lip1 * 0.82 + lip2 * 0.48), 0.0, 0.88);
          float finalAlpha = clamp(max(charAlpha * (0.65 + 0.35 * uHeat), hotGlow * clamp(uHeat * 1.25, 0.0, 1.0)), 0.0, 0.98) * keepMask;
          if (finalAlpha < 0.02) discard;

          // Cooling crust transition (uCoolProg: 0 = blazing incandescent white-gold, 1 = rich glowing molten crimson-gold!)
          vec3 basaltBlack = vec3(0.024, 0.012, 0.018);
          vec3 deepCrimson = uDeepColor * 1.48;
          vec3 moltenOrange = uFlameColor * 1.38;
          vec3 whiteGold = mix(uFlameColor * 1.25, mix(uCoreColor, vec3(1.0, 0.96, 0.84), 0.45) * 1.32, 1.0 - uCoolProg * 0.55);

          // Charred obsidian rim -> deep crimson canyon walls -> blazing orange magma -> recessed incandescent abyss!
          vec3 col = basaltBlack;
          float wallHeat = clamp(hotGlow * (0.76 + 0.44 * magmaFlow), 0.0, 1.0);
          col = mix(col, deepCrimson, smoothstep(0.10, 0.38, wallHeat));
          col = mix(col, moltenOrange, smoothstep(0.36, 0.68, wallHeat + d1a * 0.28));
          // Prevent flat craterCore washout during cooling by modulating caldera center with magmaFlow crust!
          float crustBreak = mix(1.0, smoothstep(0.28, 0.76, magmaFlow), uCoolProg * 0.85);
          col = mix(col, whiteGold, smoothstep(0.66, 0.94, wallHeat * 0.72 + abyssFloor * 0.52 * magmaFlow + craterCore * 0.48 * crustBreak));

          // Warm glowing ember rim right along the dissolving texture boundary
          float dissolveRim = (1.0 - smoothstep(0.0, 0.16, dissolveNoise - dCut)) * smoothstep(0.05, 0.25, uDissolve);
          col = mix(col, uFlameColor * 1.35 + uCoreColor * 0.40, dissolveRim * 0.80);

          col *= (0.90 + 0.34 * uHeat * uGlow);
          gl_FragColor = vec4(col, finalAlpha);
        }
      `
			}));
			this._shaderMaterials.push(mat);
			this.groundFissures = new three.Mesh(geo, mat);
			this.groundFissures.position.y = .06;
			this.groundFissures.renderOrder = 3;
			this.fissureGroup.add(this.groundFissures);
			const slabGeo = this._trackGeo(new three.CylinderGeometry(.18, 1.05, 1.15, 5, 1));
			slabGeo.translate(0, .38, 0);
			const sp = slabGeo.attributes.position;
			for (let i = 0; i < sp.count; i++) {
				const vx = sp.getX(i), vy = sp.getY(i), vz = sp.getZ(i);
				const jag = 1 + Math.sin(vx * 5.7 + vz * 4.9) * .24;
				sp.setXYZ(i, vx * jag, vy, vz * .52 * jag);
			}
			slabGeo.computeVertexNormals();
			const slabMat = this._trackMat(new three.ShaderMaterial({
				transparent: false,
				depthWrite: true,
				depthTest: true,
				uniforms: {
					uHeat: { value: 1 },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec3 vNormal;
        varying vec3 vLocalPos;
        void main() {
          vNormal = normalize(mat3(modelMatrix * instanceMatrix) * normal);
          vLocalPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vLocalPos;
        uniform float uHeat;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          // Jet-black charred basalt top + blazing molten magma underglow on underside & fractured edges!
          float underGlow = clamp(1.0 - smoothstep(-0.18, 0.10, vLocalPos.y), 0.0, 1.0);
          float rimGlow = clamp(1.0 - abs(vNormal.y), 0.0, 1.0) * 0.65;
          vec3 col = vec3(0.036, 0.018, 0.025);
          col += uDeepColor * (underGlow * 0.85 + rimGlow * 0.55) * uHeat;
          col += uFlameColor * pow(underGlow, 1.8) * 0.95 * uHeat;
          gl_FragColor = vec4(col, 1.0);
        }
      `
			}));
			this._shaderMaterials.push(slabMat);
			this.tectonicSlabCount = 56;
			this.tectonicSlabInst = new three.InstancedMesh(slabGeo, slabMat, this.tectonicSlabCount);
			this.tectonicSlabInst.renderOrder = 2;
			this.fissureGroup.add(this.tectonicSlabInst);
			this.tectonicSlabData = [];
			const clusterAngles = [
				.18,
				1.05,
				2.28,
				3.42,
				4.75,
				5.62
			];
			for (let i = 0; i < this.tectonicSlabCount; i++) {
				const useCluster = this._rand() < .78;
				const cAng = clusterAngles[Math.floor(this._rand() * clusterAngles.length)];
				const baseAng = useCluster ? cAng + (this._rand() - .5) * (.45 + this._rand() * .55) : this._rand() * Math.PI * 2;
				const dist = 9.5 + Math.pow(this._rand(), 1.35) * 42;
				const sizeRoll = this._rand();
				let sx, sy, sz;
				if (sizeRoll < .16) {
					sx = 3.6 + this._rand() * 2.8;
					sy = 2 + this._rand() * 1.8;
					sz = 3.2 + this._rand() * 2.6;
				} else if (sizeRoll < .52) {
					sx = 1.6 + this._rand() * 1.8;
					sy = .85 + this._rand() * 1.1;
					sz = 1.5 + this._rand() * 1.9;
				} else {
					sx = .65 + this._rand() * 1.05;
					sy = .42 + this._rand() * .65;
					sz = .65 + this._rand() * 1.15;
				}
				this.tectonicSlabData.push({
					angle: baseAng,
					dist,
					normDist: dist / 54,
					sx,
					sy,
					sz,
					yawJitter: (this._rand() - .5) * 1.35,
					tiltMax: .18 + this._rand() * .72,
					roll: (this._rand() - .5) * .85,
					popDelay: this._rand() * .14
				});
			}
			const geyserGeo = this._trackGeo(new three.PlaneGeometry(1, 1));
			geyserGeo.translate(0, .5, 0);
			const geyserMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        attribute float aPhase;
        varying vec2 vUv;
        varying float vPhase;
        void main() {
          vUv = uv;
          vPhase = aPhase;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vPhase;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          if (uAlpha < 0.01) discard;
          float n1 = texture2D(uNoise, vec2(vUv.x * 2.2 + vPhase, vUv.y * 1.4 - uTime * 2.6)).r;
          float n2 = texture2D(uNoise, vec2(vUv.x * 4.5 - vPhase, vUv.y * 2.8 - uTime * 3.8)).g;
          float xShape = 1.0 - abs(vUv.x - 0.5) * 2.0;
          float taper = pow(max(xShape, 0.0), 1.35) * (1.0 - smoothstep(0.15, 1.0, vUv.y));
          float flame = smoothstep(0.28, 0.44, taper * (0.65 + n1 * 0.72 + n2 * 0.35));
          float baseFade = smoothstep(0.0, 0.14, vUv.y);
          float mask = flame * baseFade;
          if (mask < 0.04) discard;
          vec3 col = mix(uDeepColor * 1.25, uFlameColor * 1.18, smoothstep(0.15, 0.55, taper + n1 * 0.3));
          col = mix(col, uCoreColor * 1.12, smoothstep(0.58, 0.90, taper * (1.0 - vUv.y * 0.5)));
          gl_FragColor = vec4(col, mask * uAlpha * 0.78);
        }
      `
			}));
			this._shaderMaterials.push(geyserMat);
			this.fissureGeyserCount = 44;
			const gPhaseArr = new Float32Array(this.fissureGeyserCount);
			this.fissureGeyserData = [];
			for (let i = 0; i < this.fissureGeyserCount; i++) {
				gPhaseArr[i] = this._rand() * 10;
				const baseAng = i % 9 / 9 * Math.PI * 2 + (this._rand() - .5) * .18;
				const dist = 11.5 + this._rand() * 30;
				this.fissureGeyserData.push({
					angle: baseAng,
					dist,
					normDist: dist / 46,
					width: 1.8 + this._rand() * 2.4,
					height: 4.5 + this._rand() * 7.5,
					speed: 1.6 + this._rand() * 1.8,
					phase: this._rand() * Math.PI * 2
				});
			}
			geyserGeo.setAttribute("aPhase", new three.InstancedBufferAttribute(gPhaseArr, 1));
			this.fissureGeyserInst = new three.InstancedMesh(geyserGeo, geyserMat, this.fissureGeyserCount);
			this.fissureGeyserInst.renderOrder = 8;
			this.fissureGroup.add(this.fissureGeyserInst);
		}
		_buildLayer11_PrimaryImpactPillar() {
			this.impactGroup = new three.Group();
			this.root.add(this.impactGroup);
			const makeFireMat = (isPillar) => {
				const mat = this._trackMat(new three.ShaderMaterial({
					transparent: true,
					depthWrite: false,
					side: three.DoubleSide,
					uniforms: {
						uNoise: { value: this._texNoise },
						uTime: { value: 0 },
						uAlpha: { value: 0 },
						uTurb: { value: 1 },
						uGlow: { value: 1 },
						uCoreColor: { value: this._colCore.clone() },
						uFlameColor: { value: this._colFlame.clone() },
						uDeepColor: { value: this._colDeep.clone() }
					},
					vertexShader: `
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec2 vUv;
          varying float vDisp;
          uniform float uTime;
          uniform float uTurb;
          ${this._glslVertexNoiseChunk()}
          void main() {
            vUv = uv;
            float n = fbm2(position * 0.48 * uTurb + vec3(0.0, -uTime * 3.4, 0.0));
            vDisp = n;
            vec3 displaced = position + normal * (n - 0.46) * 1.15 * uTurb;
            vec4 wp = modelMatrix * vec4(displaced, 1.0);
            vNormal = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
					fragmentShader: `
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec2 vUv;
          varying float vDisp;
          uniform sampler2D uNoise;
          uniform float uTime;
          uniform float uAlpha;
          uniform float uGlow;
          uniform vec3 uCoreColor;
          uniform vec3 uFlameColor;
          uniform vec3 uDeepColor;
          void main() {
            float detail = texture2D(uNoise, vec2(vUv.x * 3.0, vUv.y * 1.8 - uTime * 0.85)).g;
            float topTaper = smoothstep(1.0, 0.30, vUv.y);
            float baseTaper = smoothstep(0.0, 0.14, vUv.y);
            float silhouetteCut = smoothstep(0.24, 0.56, (detail * 0.78 + vDisp * 0.40) * topTaper * baseTaper);
            if (silhouetteCut < 0.04) discard;

            vec3 N = normalize(vNormal);
            vec3 V = normalize(vViewDir);
            float fresnel = pow(1.0 - abs(dot(N, V)), 1.9);

            float heat = clamp(detail * 1.1 + vDisp * 0.35 - fresnel * 0.38, 0.0, 1.0);
            vec3 col = mix(vec3(0.14, 0.02, 0.03), uDeepColor * 1.25, smoothstep(0.12, 0.42, heat));
            col = mix(col, uFlameColor * 1.08, smoothstep(0.40, 0.68, heat));
            col = mix(col, uCoreColor, smoothstep(0.72, 0.96, heat));
            col += uFlameColor * fresnel * 0.50 * uGlow;

            gl_FragColor = vec4(col * (0.86 + 0.16 * uGlow), silhouetteCut * uAlpha * ${isPillar ? "0.66" : "0.72"});
          }
        `
				}));
				this._shaderMaterials.push(mat);
				return mat;
			};
			this.impactDomeMat = makeFireMat(false);
			this.impactPillarMat = makeFireMat(true);
			const crownGeo = this._trackGeo(new three.CylinderGeometry(11.5, 5.2, 6.2, 32, 8, true));
			crownGeo.translate(0, 3.1, 0);
			this.impactDome = new three.Mesh(crownGeo, this.impactDomeMat);
			this.impactDome.renderOrder = 7;
			this.impactGroup.add(this.impactDome);
			const pillarGeo = this._trackGeo(new three.CylinderGeometry(4.2, 6.4, 17.5, 24, 12, true));
			pillarGeo.translate(0, 8.75, 0);
			this.impactPillar = new three.Mesh(pillarGeo, this.impactPillarMat);
			this.impactPillar.renderOrder = 6.5;
			this.impactGroup.add(this.impactPillar);
		}
		_buildLayer12_BallisticDebris() {
			this.debrisCount = 84;
			const rockGeo = this._trackGeo(new three.DodecahedronGeometry(.58, 0));
			const rockMat = this._trackMat(new three.MeshStandardMaterial({
				color: 2233880,
				emissive: 16734738,
				emissiveIntensity: 1.05,
				roughness: .82,
				metalness: .15
			}));
			this.debrisInst = new three.InstancedMesh(rockGeo, rockMat, this.debrisCount);
			this.debrisInst.renderOrder = 10;
			this.root.add(this.debrisInst);
			this.debrisData = [];
			const burstDirs = [
				.35,
				1.45,
				2.75,
				4.1,
				5.3
			];
			for (let i = 0; i < this.debrisCount; i++) {
				const wave = i < 44 ? 1 : 2;
				const inBurst = this._rand() < .72;
				const bAng = burstDirs[Math.floor(this._rand() * burstDirs.length)];
				const ang = inBurst ? bAng + (this._rand() - .5) * .75 : this._rand() * Math.PI * 2;
				const spawnR = (wave === 1 ? 2.5 : 5.5) + Math.pow(this._rand(), 1.2) * (wave === 1 ? 10.5 : 14);
				const tierRoll = this._rand();
				let baseScale, spdMult, rotMult, gravMult;
				if (tierRoll < .16) {
					baseScale = 1.45 + this._rand() * 1.25;
					spdMult = .58 + this._rand() * .25;
					rotMult = 3.5;
					gravMult = 1.25;
				} else if (tierRoll < .5) {
					baseScale = .65 + this._rand() * .65;
					spdMult = .85 + this._rand() * .35;
					rotMult = 7.5;
					gravMult = 1;
				} else {
					baseScale = .22 + this._rand() * .34;
					spdMult = 1.1 + this._rand() * .55;
					rotMult = 13.5;
					gravMult = .85;
				}
				const speedH = (wave === 1 ? 10 + this._rand() * 19 : 14 + this._rand() * 24) * spdMult;
				const speedV = (wave === 1 ? 12 + this._rand() * 20 : 22 + this._rand() * 36) * spdMult;
				const delay = wave === 1 ? Math.pow(this._rand(), 1.6) * .65 : Math.pow(this._rand(), 1.8) * .35;
				this.debrisData.push({
					wave,
					delay,
					spawnX: Math.cos(ang) * spawnR,
					spawnZ: Math.sin(ang) * spawnR,
					vx: Math.cos(ang) * speedH,
					vy: speedV,
					vz: Math.sin(ang) * speedH,
					sx: baseScale * (.65 + this._rand() * .75),
					sy: baseScale * (.45 + this._rand() * .65),
					sz: baseScale * (.65 + this._rand() * .75),
					rx: (this._rand() - .5) * rotMult,
					ry: (this._rand() - .5) * rotMult,
					rz: (this._rand() - .5) * rotMult,
					gravMult,
					life: 1.7 + this._rand() * 1.9
				});
			}
		}
		_buildLayer13_SwordFractureShards() {
			this.shardCount = 68;
			const shardGeo = this._trackGeo(new three.ConeGeometry(.36, 2.8, 4, 1));
			const shardMat = this._trackMat(new three.MeshBasicMaterial({
				color: 16769162,
				transparent: true,
				opacity: .92,
				blending: three.AdditiveBlending,
				depthWrite: false
			}));
			this.shardInst = new three.InstancedMesh(shardGeo, shardMat, this.shardCount);
			this.shardInst.renderOrder = 11;
			this.root.add(this.shardInst);
			this.shardData = [];
			for (let i = 0; i < this.shardCount; i++) {
				const yStart = 1.5 + this._rand() * 22;
				const ang = this._rand() * Math.PI * 2;
				const radial = .6 + this._rand() * 3;
				const spd = 16 + this._rand() * 26;
				this.shardData.push({
					startPos: new three.Vector3(Math.cos(ang) * radial, yStart, Math.sin(ang) * radial),
					vel: new three.Vector3(Math.cos(ang) * spd, 12 + this._rand() * 26, Math.sin(ang) * spd),
					rotSpd: new three.Vector3((this._rand() - .5) * 14, (this._rand() - .5) * 14, (this._rand() - .5) * 14),
					scale: .55 + this._rand() * 1.35,
					life: 1.55 + this._rand() * 1.25
				});
			}
		}
		_buildLayer14_GiantEnergyFirePillar() {
			this.pillarFinaleGroup = new three.Group();
			this.root.add(this.pillarFinaleGroup);
			const innerGeo = this._trackGeo(new three.CylinderGeometry(2.1, 3.2, 68, 28, 18, true));
			innerGeo.translate(0, 34, 0);
			const innerMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.FrontSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uErode: { value: 0 },
					uTurb: { value: 1 },
					uGlow: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform float uTime;
        uniform float uTurb;
        void main() {
          vUv = uv;
          vec3 p = position;
          // Sinuous serpentine sway along vertical flame core (matches image_7429f7.png!)
          p.x += sin(uv.y * 9.0 - uTime * 9.5) * 0.72 * uTurb;
          p.z += cos(uv.y * 8.2 - uTime * 8.8) * 0.72 * uTurb;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uErode;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          float n1 = texture2D(uNoise, vec2(vUv.x * 2.4 + vUv.y * 0.15, vUv.y * 1.4 - uTime * 1.75)).r;
          float n2 = texture2D(uNoise, vec2(vUv.x * 5.0 - vUv.y * 0.12, vUv.y * 2.8 - uTime * 2.5)).g;
          float ndv = max(dot(normalize(vNormal), normalize(vViewDir)), 0.0);
          // Pure noise-dominated silhouette (ndv weight 0.26 -> dissolves cleanly with zero neon-stick residue!)
          float coreShape = ndv * 0.26 + n1 * 0.62 + n2 * 0.36;
          float cut = 0.42 + uErode * 0.96;
          float celMask = smoothstep(cut, cut + 0.06, coreShape);
          float baseSoft = smoothstep(0.0, 0.045, vUv.y);
          float topFade = 1.0 - smoothstep(0.86, 1.0, vUv.y);
          if (celMask < 0.04 || uAlpha < 0.01) discard;

          vec3 col = mix(uFlameColor * 1.15, uCoreColor * 1.08, smoothstep(cut, cut + 0.20, coreShape));
          gl_FragColor = vec4(col * (0.94 + 0.14 * uGlow), celMask * baseSoft * topFade * uAlpha * 0.94);
        }
      `
			}));
			this._shaderMaterials.push(innerMat);
			this.finaleInnerBeam = new three.Mesh(innerGeo, innerMat);
			this.finaleInnerBeam.renderOrder = 8;
			this.pillarFinaleGroup.add(this.finaleInnerBeam);
			const outerGeo = this._trackGeo(new three.CylinderGeometry(5.8, 8.8, 68, 40, 22, true));
			outerGeo.translate(0, 34, 0);
			const outerMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				side: three.FrontSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uErode: { value: 0 },
					uTurb: { value: 1 },
					uGlow: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform float uTime;
        uniform float uTurb;
        void main() {
          vUv = uv;
          vec3 p = position;
          float swell = sin(uv.y * 8.0 - uTime * 11.0) * 0.42 + cos(uv.x * 18.84 - uTime * 7.5) * 0.28;
          p.xz *= 1.0 + swell * 0.055 * uTurb;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uErode;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          vec2 flowA = vec2(vUv.x * 2.5 + vUv.y * 0.20, vUv.y * 1.45 - uTime * 1.35);
          vec2 flowB = vec2(vUv.x * 4.8 - vUv.y * 0.16, vUv.y * 2.7 - uTime * 2.15);
          float n1 = texture2D(uNoise, flowA).r;
          float n2 = texture2D(uNoise, flowB).g;
          float ridge = texture2D(uNoise, flowB * 1.3).b;
          float flameVal = n1 * 0.58 + n2 * 0.48;

          float cut = 0.14 + uErode * 0.96;
          float mask = smoothstep(cut, cut + 0.11, flameVal);
          float baseSoft = smoothstep(0.0, 0.04, vUv.y);
          float topFade = 1.0 - smoothstep(0.84, 1.0, vUv.y);
          if (mask < 0.03 || uAlpha < 0.01) discard;

          vec3 N = normalize(vNormal);
          vec3 V = normalize(vViewDir);
          float ndv = max(dot(N, V), 0.0);
          float fresnel = pow(1.0 - ndv, 2.1);

          // Sharp 3-band Toon cel contrast (Ref 2) + warm ember dissolve (ZERO black blotches!)
          vec3 plumShadow = vec3(0.18, 0.015, 0.13);
          vec3 darkPocket = mix(plumShadow, uDeepColor * 1.25, smoothstep(0.15, 0.55, uErode));
          vec3 col = mix(darkPocket, uDeepColor * 1.38, smoothstep(0.27, 0.32, flameVal));
          col = mix(col, uFlameColor * 1.18, smoothstep(0.43, 0.48, flameVal));
          col = mix(col, uCoreColor * 1.08, smoothstep(0.70, 0.75, flameVal));

          // Bright incandescent ember rim along dissolving edges
          float dissolveRim = (1.0 - smoothstep(0.0, 0.14, flameVal - cut)) * smoothstep(0.12, 0.35, uErode);
          col = mix(col, uFlameColor * 1.25 + uCoreColor * 0.45, dissolveRim * 0.85);

          // Vivid orange outer rim + crisp electric violet-white lightning streaks on silhouette (matches Reference 2!)
          col += uFlameColor * fresnel * 0.90 * uGlow;
          float sparkEdge = smoothstep(0.80, 0.95, ridge) * pow(fresnel, 1.4);
          col += vec3(0.78, 0.88, 1.35) * sparkEdge * 1.05 * uGlow;

          gl_FragColor = vec4(col * (0.90 + 0.16 * uGlow), mask * baseSoft * topFade * uAlpha * 0.90);
        }
      `
			}));
			this._shaderMaterials.push(outerMat);
			this.finaleOuterColumn = new three.Mesh(outerGeo, outerMat);
			this.finaleOuterColumn.renderOrder = 7;
			this.pillarFinaleGroup.add(this.finaleOuterColumn);
			const segs = 44;
			const ribPos = [], ribUv = [], ribIdx = [];
			const arcAngle = Math.PI * 1.38;
			for (let i = 0; i <= segs; i++) {
				const u = i / segs;
				const a = u * arcAngle;
				const hh = .5 * Math.pow(Math.sin(u * Math.PI), .65);
				const spiralY = (u - .5) * .52;
				const ca = Math.cos(a), sa = Math.sin(a);
				ribPos.push(ca, spiralY - hh, sa);
				ribUv.push(u, 0);
				ribPos.push(ca, spiralY + hh, sa);
				ribUv.push(u, 1);
			}
			for (let i = 0; i < segs; i++) {
				const b = i * 2;
				ribIdx.push(b, b + 1, b + 3, b, b + 3, b + 2);
			}
			const ribbonGeo = this._trackGeo(new three.BufferGeometry());
			ribbonGeo.setAttribute("position", new three.Float32BufferAttribute(ribPos, 3));
			ribbonGeo.setAttribute("uv", new three.Float32BufferAttribute(ribUv, 2));
			ribbonGeo.setIndex(ribIdx);
			this.ribbonConfigs = [
				{
					r: 17.2,
					h: 5.2,
					y: 46.5,
					speed: 2.2,
					tiltX: .11,
					tiltZ: .08,
					warm: .55
				},
				{
					r: 14.5,
					h: 2.4,
					y: 34.5,
					speed: 3.1,
					tiltX: -.08,
					tiltZ: .09,
					warm: .65
				},
				{
					r: 12.8,
					h: 2.2,
					y: 22,
					speed: 3.6,
					tiltX: .07,
					tiltZ: -.08,
					warm: .18
				},
				{
					r: 14.4,
					h: 2.6,
					y: 11.5,
					speed: 3.3,
					tiltX: -.05,
					tiltZ: .07,
					warm: .24
				}
			];
			const warmArr = new Float32Array(this.ribbonConfigs.map((c) => c.warm));
			ribbonGeo.setAttribute("aWarm", new three.InstancedBufferAttribute(warmArr, 1));
			const ribbonMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uShrink: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `
        attribute float aWarm;
        varying vec2 vUv;
        varying float vWarm;
        void main() {
          vUv = uv;
          vWarm = aWarm;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vWarm;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uShrink;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          float n = texture2D(uNoise, vec2(vUv.x * 3.5 - uTime * 0.9, vUv.y * 1.5)).g;
          float endMask = smoothstep(uShrink * 0.46, uShrink * 0.46 + 0.10, vUv.x)
                        * (1.0 - smoothstep(1.0 - uShrink * 0.46 - 0.10, 1.0 - uShrink * 0.46, vUv.x));
          float edgeCut = smoothstep(0.14, 0.24, sin(vUv.y * 3.14159265) + (n - 0.5) * 0.32);
          float mask = endMask * edgeCut;
          if (mask < 0.05 || uAlpha < 0.01) discard;

          vec3 baseWhite = vec3(0.86, 0.84, 0.88);
          vec3 warmLit = mix(uCoreColor, uFlameColor, 0.35);
          vec3 col = mix(baseWhite, warmLit, clamp(vWarm + (1.0 - vUv.y) * 0.55, 0.0, 1.0));
          gl_FragColor = vec4(col, mask * uAlpha * 0.86);
        }
      `
			}));
			this._shaderMaterials.push(ribbonMat);
			this.vortexRibbonInst = new three.InstancedMesh(ribbonGeo, ribbonMat, this.ribbonConfigs.length);
			this.vortexRibbonInst.renderOrder = 11;
			this.pillarFinaleGroup.add(this.vortexRibbonInst);
			const craterWallGeo = this._trackGeo(new three.CylinderGeometry(9.5, 11.2, 2, 44, 2, true));
			craterWallGeo.translate(0, 1, 0);
			const cwPos = craterWallGeo.attributes.position;
			for (let i = 0; i < cwPos.count; i++) {
				const x = cwPos.getX(i), y = cwPos.getY(i), z = cwPos.getZ(i);
				if (y > 1.2) {
					const ang = Math.atan2(z, x);
					const jag = Math.sin(ang * 11) * .28 + Math.cos(ang * 19 + 1.2) * .18;
					cwPos.setY(i, y + jag);
				}
			}
			craterWallGeo.computeVertexNormals();
			const obsidianMat = this._trackMat(new three.ShaderMaterial({
				transparent: false,
				depthWrite: true,
				depthTest: true,
				side: three.DoubleSide,
				uniforms: {
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          // Jet-black obsidian silhouette with razor-thin magma glow strictly at ground contact
          float groundSeam = pow(1.0 - smoothstep(0.0, 0.14, vUv.y), 2.5);
          vec3 col = vec3(0.032, 0.014, 0.020) + uDeepColor * groundSeam * 0.55 + uFlameColor * pow(groundSeam, 2.2) * 0.50;
          gl_FragColor = vec4(col, 1.0);
        }
      `
			}));
			this._shaderMaterials.push(obsidianMat);
			this.baseCraterWall = new three.Mesh(craterWallGeo, obsidianMat);
			this.baseCraterWall.renderOrder = 2;
			this.pillarFinaleGroup.add(this.baseCraterWall);
			this.crownSpikeCount = 48;
			const spikeGeo = this._trackGeo(new three.ConeGeometry(1.75, 6.2, 4, 1));
			spikeGeo.translate(0, 2.6, 0);
			const spikeMat = this._trackMat(new three.ShaderMaterial({
				transparent: false,
				depthWrite: true,
				depthTest: true,
				uniforms: {
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          float baseGlow = pow(1.0 - smoothstep(0.0, 0.14, vUv.y), 2.6);
          vec3 col = vec3(0.032, 0.014, 0.020) + uDeepColor * baseGlow * 0.52 + uFlameColor * pow(baseGlow, 2.4) * 0.45;
          gl_FragColor = vec4(col, 1.0);
        }
      `
			}));
			this._shaderMaterials.push(spikeMat);
			this.crownSpikeInst = new three.InstancedMesh(spikeGeo, spikeMat, this.crownSpikeCount);
			this.crownSpikeInst.renderOrder = 2;
			this.pillarFinaleGroup.add(this.crownSpikeInst);
			this.crownSpikeData = [];
			for (let i = 0; i < this.crownSpikeCount; i++) {
				const isOuter = i >= 26;
				const tierCount = isOuter ? 22 : 26;
				const a = (isOuter ? i - 26 : i) / tierCount * Math.PI * 2 + (isOuter ? .14 : 0) + (this._rand() - .5) * .1;
				this.crownSpikeData.push({
					angle: a,
					radius: isOuter ? 10.6 + this._rand() * 1.5 : 9.1 + this._rand() * .9,
					tilt: isOuter ? .44 + this._rand() * .34 : .18 + this._rand() * .28,
					sx: (isOuter ? .88 : .78) + this._rand() * .68,
					sy: (isOuter ? .62 : .88) + this._rand() * 1.15
				});
			}
			const collarGeo = this._trackGeo(new three.TorusGeometry(8.8, 2.2, 14, 48));
			collarGeo.rotateX(Math.PI / 2);
			const collarMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uErode: { value: 0 },
					uGlow: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform float uTime;
        void main() {
          vUv = uv;
          vec3 p = position;
          p.y = max(0.05, p.y + 1.2 + sin(uv.x * 37.68 - uTime * 10.0) * 0.35);
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uErode;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          float n = texture2D(uNoise, vec2(vUv.x * 5.0 - uTime * 0.7, vUv.y * 2.0 - uTime * 1.1)).g;
          float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
          float cut = 0.22 + uErode * 0.80;
          float mask = smoothstep(cut, cut + 0.24, n * 0.8 + ndv * 0.35);
          if (mask < 0.02 || uAlpha < 0.01) discard;
          vec3 col = mix(uDeepColor, uFlameColor, smoothstep(0.15, 0.65, n));
          col = mix(col, uCoreColor, smoothstep(0.68, 0.95, n * ndv));
          gl_FragColor = vec4(col * (0.85 + 0.18 * uGlow), mask * uAlpha * 0.65);
        }
      `
			}));
			this._shaderMaterials.push(collarMat);
			this.baseLavaCollar = new three.Mesh(collarGeo, collarMat);
			this.baseLavaCollar.renderOrder = 8;
			this.pillarFinaleGroup.add(this.baseLavaCollar);
			this.baseSmokeCount = 26;
			const bsGeo = this._trackGeo(new three.PlaneGeometry(1, 1));
			const bsMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uCloudColor: { value: this._colCloud.clone() },
					uDeepColor: { value: this._colDeep.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying float vSeed;
        void main() {
          vUv = uv;
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vSeed;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform vec3 uCloudColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFlameColor;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float n1 = texture2D(uNoise, vUv * 1.7 + vec2(vSeed, -uTime * 0.28)).r;
          float n2 = texture2D(uNoise, vUv * 3.2 - vec2(uTime * 0.35, vSeed)).g;
          float mask = smoothstep(0.32, 0.76, (1.0 - r * r) * (0.45 + 0.92 * n1) + n2 * 0.16);
          if (mask < 0.03) discard;
          float under = 1.0 - smoothstep(0.08, 0.72, vUv.y);
          vec3 col = mix(uCloudColor * 0.32, uCloudColor * 1.05, vUv.y);
          col += uDeepColor * under * 0.85 + uFlameColor * pow(under, 2.4) * 0.55;
          gl_FragColor = vec4(col, mask * uAlpha * 0.24);
        }
      `
			}));
			this._shaderMaterials.push(bsMat);
			this.baseSmokeCollarInst = new three.InstancedMesh(bsGeo, bsMat, this.baseSmokeCount);
			this.baseSmokeCollarInst.renderOrder = 9;
			this.pillarFinaleGroup.add(this.baseSmokeCollarInst);
			this.baseSmokeData = [];
			for (let i = 0; i < this.baseSmokeCount; i++) this.baseSmokeData.push({
				angle: i / this.baseSmokeCount * Math.PI * 2 + (this._rand() - .5) * .16,
				rMult: 1 + this._rand() * .22,
				yBase: .95 + this._rand() * 1.15,
				size: 4.8 + this._rand() * 3,
				phase: this._rand() * Math.PI * 2
			});
		}
		_buildLayer15_RadialStarburstRays() {
			this.raySparkCount = 88;
			const geo = this._trackGeo(new three.ConeGeometry(.12, 7.6, 4, 1));
			geo.translate(0, 3.8, 0);
			geo.rotateX(Math.PI / 2);
			const mat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				uniforms: {
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          float headToTail = smoothstep(0.0, 0.75, vUv.y);
          vec3 col = mix(uFlameColor, uCoreColor, headToTail);
          gl_FragColor = vec4(col * 1.15, headToTail * 0.92);
        }
      `
			}));
			this._shaderMaterials.push(mat);
			this.starburstInst = new three.InstancedMesh(geo, mat, this.raySparkCount);
			this.starburstInst.renderOrder = 11;
			this.root.add(this.starburstInst);
			this.starburstData = [];
			for (let i = 0; i < this.raySparkCount; i++) {
				const wave = i < 32 ? 1 : 2;
				const theta = this._rand() * Math.PI * 2;
				const elev = wave === 1 ? .08 + this._rand() * 1.1 : .55 + this._rand() * .92;
				const longTail = Math.pow(this._rand(), 1.5);
				this.starburstData.push({
					wave,
					dir: new three.Vector3(Math.cos(theta) * Math.cos(elev), Math.sin(elev), Math.sin(theta) * Math.cos(elev)).normalize(),
					len: (wave === 1 ? .75 : 1.1) + longTail * (wave === 1 ? 1.9 : 3.2),
					thick: .65 + (1 - longTail) * .85,
					speed: (wave === 1 ? 28 : 48) + this._rand() * 34,
					life: (wave === 1 ? .65 : 1.25) + this._rand() * .55
				});
			}
		}
		_buildLayer16_BillowingSmokeAndEmbers() {
			this.smokeCount = 44;
			const smokeGeo = this._trackGeo(new three.PlaneGeometry(1, 1));
			const smokeMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uGlowWarmth: { value: 0 },
					uCloudColor: { value: this._colCloud.clone() },
					uDeepColor: { value: this._colDeep.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vSeed;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vSeed;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uGlowWarmth;
        uniform vec3 uCloudColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFlameColor;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float n1 = texture2D(uNoise, vUv * 1.55 + vec2(vSeed, -uTime * 0.14)).r;
          float n2 = texture2D(uNoise, vUv * 3.1 - vec2(uTime * 0.18, vSeed)).g;
          float wisp = (1.0 - r * r) * (0.42 + 0.92 * n1) + n2 * 0.16;
          float mask = smoothstep(0.30, 0.78, wisp);
          if (mask < 0.03) discard;

          float nearCore = 1.0 - smoothstep(3.0, 28.0, length(vWorldPos.xz));
          float underLit = 1.0 - smoothstep(0.1, 0.85, vUv.y);
          vec3 col = mix(uCloudColor * 0.32, uCloudColor * 1.1 + vec3(0.06, 0.05, 0.07), n2 * 0.5 + vUv.y * 0.5);
          col += uDeepColor * nearCore * underLit * uGlowWarmth * 0.65;
          col += uFlameColor * nearCore * pow(underLit, 2.8) * uGlowWarmth * 0.35;
          gl_FragColor = vec4(col, mask * 0.52 * uAlpha);
        }
      `
			}));
			this._shaderMaterials.push(smokeMat);
			this.smokeInst = new three.InstancedMesh(smokeGeo, smokeMat, this.smokeCount);
			this.smokeInst.renderOrder = 5;
			this.root.add(this.smokeInst);
			this.smokeData = [];
			for (let i = 0; i < this.smokeCount; i++) {
				const ang = this._rand() * Math.PI * 2;
				this.smokeData.push({
					ang,
					dist: 4.5 + this._rand() * 20,
					riseSpeed: 3.8 + this._rand() * 5.8,
					spreadSpeed: 3.2 + this._rand() * 5.2,
					baseScale: 8 + this._rand() * 9,
					delay: this._rand() * .65
				});
			}
			this.emberCount = 280;
			const positions = new Float32Array(this.emberCount * 3);
			const sizes = new Float32Array(this.emberCount);
			const seeds = new Float32Array(this.emberCount * 4);
			for (let i = 0; i < this.emberCount; i++) {
				seeds[i * 4 + 0] = this._rand() * Math.PI * 2;
				seeds[i * 4 + 1] = 2 + this._rand() * 36;
				seeds[i * 4 + 2] = this._rand();
				seeds[i * 4 + 3] = .5 + this._rand() * 1.3;
				sizes[i] = .72 + Math.pow(this._rand(), 1.8) * 1.35;
			}
			const emberGeo = this._trackGeo(new three.BufferGeometry());
			emberGeo.setAttribute("position", new three.BufferAttribute(positions, 3));
			emberGeo.setAttribute("aSize", new three.BufferAttribute(sizes, 1));
			emberGeo.setAttribute("aSeed", new three.BufferAttribute(seeds, 4));
			const emberMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: { value: 0 },
					uIntensity: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uPixelRatio: { value: Math.min(globalThis.devicePixelRatio || 1, 2) }
				},
				vertexShader: `
        attribute float aSize;
        attribute vec4 aSeed;
        varying float vHeat;
        varying float vAlpha;
        uniform float uTime;
        uniform float uIntensity;
        uniform float uPixelRatio;
        void main() {
          float ang = aSeed.x + uTime * (0.32 + aSeed.w * 0.25);
          float r = aSeed.y;
          float h = mod(aSeed.z * 52.0 + uTime * (6.2 + aSeed.w * 5.0), 56.0);
          vec3 pos = vec3(cos(ang) * r, h, sin(ang) * r);
          vHeat = aSeed.z;
          float twinkle = 0.65 + 0.35 * sin(uTime * 11.0 + aSeed.x * 9.0);
          vAlpha = smoothstep(0.0, 3.5, h) * (1.0 - smoothstep(42.0, 56.0, h)) * uIntensity * twinkle;
          vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
          gl_PointSize = clamp(aSize * uPixelRatio * (128.0 / max(-mvPos.z, 1.0)), 2.0, 12.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
				fragmentShader: `
        varying float vHeat;
        varying float vAlpha;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float core = exp(-d * d * 28.0);
          float halo = exp(-d * d * 8.5) * 0.58;
          vec3 col = mix(uFlameColor, uCoreColor, clamp(core * 0.92 + vHeat * 0.28, 0.0, 1.0));
          gl_FragColor = vec4(col * 1.35, (core + halo) * vAlpha);
        }
      `
			}));
			this._shaderMaterials.push(emberMat);
			this.embers = new three.Points(emberGeo, emberMat);
			this.embers.frustumCulled = false;
			this.embers.renderOrder = 11;
			this.root.add(this.embers);
		}
		_buildLayer17_ThreeLayerBaseWindSystem() {
			this.baseWindGroup = new three.Group();
			this.root.add(this.baseWindGroup);
			const gustGeo = this._trackGeo(new three.RingGeometry(.76, 1, 18, 1, -.52, 1.04));
			gustGeo.rotateX(-Math.PI / 2);
			const gustMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec3 vLocalPos;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          float r = length(vLocalPos.xz);
          float rad = clamp((r - 0.76) / 0.24, 0.0, 1.0);
          float ang = atan(vLocalPos.z, vLocalPos.x);
          float angFade = pow(max(1.0 - abs(ang) / 0.52, 0.0), 1.4);
          float n = texture2D(uNoise, vec2(ang * 3.5, rad * 1.4 - uTime * 1.6)).g;
          float leadingEdge = smoothstep(0.55, 0.88, rad) * (1.0 - smoothstep(0.88, 1.0, rad));
          float trail = smoothstep(0.05, 0.65, rad) * (0.45 + 0.75 * n);
          float mask = smoothstep(0.16, 0.34, (leadingEdge * 1.3 + trail * 0.65) * angFade);
          if (mask < 0.03 || uAlpha < 0.01) discard;
          // Distinct silver-white leading wind edge + warm dusty wake
          vec3 wakeCol = vec3(0.55, 0.50, 0.56);
          vec3 edgeCol = mix(vec3(0.95, 0.93, 0.98), mix(uCoreColor, uFlameColor, 0.3), 0.45);
          vec3 col = mix(wakeCol, edgeCol, smoothstep(0.35, 0.85, rad));
          gl_FragColor = vec4(col, mask * uAlpha * 0.80);
        }
      `
			}));
			this._shaderMaterials.push(gustMat);
			this.wind1Count = 24;
			this.wind1Inst = new three.InstancedMesh(gustGeo, gustMat, this.wind1Count);
			this.wind1Inst.renderOrder = 10;
			this.baseWindGroup.add(this.wind1Inst);
			this.wind1Data = [];
			for (let i = 0; i < this.wind1Count; i++) this.wind1Data.push({
				angle: i / this.wind1Count * Math.PI * 2 + this._rand() * .3,
				phase: this._rand(),
				speed: .95 + this._rand() * .75,
				yHeight: .45 + this._rand() * 1.85,
				tilt: (this._rand() - .5) * .14,
				maxReach: 24 + this._rand() * 20
			});
			const funnelGeo = this._trackGeo(new three.CylinderGeometry(19, 10.6, 26, 36, 12, true));
			funnelGeo.translate(0, 13, 0);
			const funnelMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform float uTime;
        void main() {
          vUv = uv;
          vec3 p = position;
          float bell = pow(uv.y, 1.3);
          float flutter = sin(uv.x * 25.13 + uTime * 14.0) * 0.55 * bell;
          p.xz *= 1.0 + bell * 0.14 + flutter * 0.035;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
          // Flank-only Fresnel: keeps front-center pillar & obsidian base 100% razor-sharp!
          float flankMask = clamp(pow(1.0 - ndv, 1.25) * smoothstep(0.05, 0.36, ndv) * 1.45, 0.0, 1.0);
          // High negative-space crisp cel wind shear lines (ZERO misty haze!)
          vec2 uvA = vec2(vUv.x * 6.0 + vUv.y * 0.55, vUv.y * 1.5 - uTime * 3.1);
          vec2 uvB = vec2(vUv.x * 11.0 - vUv.y * 0.35, vUv.y * 2.8 - uTime * 4.4);
          float n1 = texture2D(uNoise, uvA).r;
          float n2 = texture2D(uNoise, uvB).g;
          float streak = n1 * 0.58 + n2 * 0.50;
          // Lift bottom fade so y=0..4.5 obsidian crater is completely uncovered
          float vertMask = smoothstep(0.16, 0.36, vUv.y) * (1.0 - smoothstep(0.50, 1.0, vUv.y));
          float celWind = smoothstep(0.60, 0.70, streak) * vertMask * flankMask;
          if (celWind < 0.03 || uAlpha < 0.01) discard;

          vec3 col = mix(vec3(0.92, 0.93, 0.98), mix(uCoreColor, uFlameColor, 0.34), (1.0 - vUv.y) * 0.55);
          gl_FragColor = vec4(col, celWind * uAlpha * 0.38);
        }
      `
			}));
			this._shaderMaterials.push(funnelMat);
			this.wind2Funnel = new three.Mesh(funnelGeo, funnelMat);
			this.wind2Funnel.renderOrder = 10;
			this.baseWindGroup.add(this.wind2Funnel);
			const hSegs = 32;
			const hPos = [], hUv = [], hIdx = [];
			const helixArc = Math.PI * 1.18;
			const helixClimb = 18;
			const helixWidth = 2.05;
			for (let i = 0; i <= hSegs; i++) {
				const u = i / hSegs;
				const a = u * helixArc;
				const taper = Math.pow(Math.sin(u * Math.PI), .72);
				const hh = helixWidth * .5 * taper;
				const cy = u * helixClimb;
				const rCurve = 1 + u * .18;
				const ca = Math.cos(a), sa = Math.sin(a);
				hPos.push(ca * rCurve, cy - hh, sa * rCurve);
				hUv.push(u, 0);
				hPos.push(ca * rCurve, cy + hh, sa * rCurve);
				hUv.push(u, 1);
			}
			for (let i = 0; i < hSegs; i++) {
				const b = i * 2;
				hIdx.push(b, b + 1, b + 3, b, b + 3, b + 2);
			}
			const streamGeo = this._trackGeo(new three.BufferGeometry());
			streamGeo.setAttribute("position", new three.Float32BufferAttribute(hPos, 3));
			streamGeo.setAttribute("uv", new three.Float32BufferAttribute(hUv, 2));
			streamGeo.setIndex(hIdx);
			const streamMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          float n = texture2D(uNoise, vec2(vUv.x * 3.8 - uTime * 2.2, vUv.y * 1.4)).g;
          float across = pow(max(sin(vUv.y * 3.14159265), 0.0), 1.2);
          float along = smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.62, 1.0, vUv.x));
          float mask = smoothstep(0.20, 0.34, across * along * (0.65 + 0.65 * n));
          if (mask < 0.03 || uAlpha < 0.01) discard;
          vec3 col = mix(vec3(0.92, 0.91, 0.96), mix(uCoreColor, uFlameColor, 0.28), (1.0 - vUv.x) * 0.50);
          gl_FragColor = vec4(col, mask * uAlpha * 0.74);
        }
      `
			}));
			this._shaderMaterials.push(streamMat);
			this.wind3Count = 7;
			this.wind3Inst = new three.InstancedMesh(streamGeo, streamMat, this.wind3Count);
			this.wind3Inst.renderOrder = 11;
			this.baseWindGroup.add(this.wind3Inst);
			this.wind3Data = [];
			for (let i = 0; i < this.wind3Count; i++) this.wind3Data.push({
				baseAngle: i / this.wind3Count * Math.PI * 2 + this._rand() * .25,
				phase: i / this.wind3Count + this._rand() * .08,
				speed: .52 + this._rand() * .3,
				spinDir: 1,
				spinRate: 2.2 + this._rand() * 1.4,
				rMult: 1.18 + this._rand() * .26,
				yScale: .85 + this._rand() * .55
			});
		}
		_buildLayer18_UltimateSplendorLayers() {
			const makeRuneRing = (innerR, outerR, segCount, rotSign) => {
				const geo = this._trackGeo(new three.RingGeometry(innerR, outerR, 64, 1));
				geo.rotateX(-Math.PI / 2);
				const mat = this._trackMat(new three.ShaderMaterial({
					transparent: true,
					depthWrite: false,
					depthTest: true,
					blending: three.AdditiveBlending,
					side: three.DoubleSide,
					uniforms: {
						uNoise: { value: this._texNoise },
						uTime: { value: 0 },
						uAlpha: { value: 0 },
						uGlow: { value: 1 },
						uCoreColor: { value: this._colCore.clone() },
						uFlameColor: { value: this._colFlame.clone() },
						uDeepColor: { value: this._colDeep.clone() }
					},
					vertexShader: `varying vec2 vUv; varying vec3 vPos; void main(){ vUv=uv; vPos=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
					fragmentShader: `
          varying vec2 vUv;
          varying vec3 vPos;
          uniform sampler2D uNoise;
          uniform float uTime;
          uniform float uAlpha;
          uniform float uGlow;
          uniform vec3 uCoreColor;
          uniform vec3 uFlameColor;
          uniform vec3 uDeepColor;
          void main() {
            if (uAlpha < 0.01) discard;
            float r = length(vPos.xz);
            float radNorm = clamp((r - ${innerR.toFixed(1)}) / ${(outerR - innerR).toFixed(1)}, 0.0, 1.0);
            float ang = atan(vPos.z, vPos.x) + uTime * ${(.48 * rotSign).toFixed(2)};
            float n = texture2D(uNoise, vec2(ang * 0.45, radNorm * 1.5 - uTime * 0.35)).r;

            // Crisp twin geometric circles + segmented arcane rune glyphs (high negative space!)
            float outerRim = smoothstep(0.08, 0.0, abs(radNorm - 0.92));
            float innerRim = smoothstep(0.08, 0.0, abs(radNorm - 0.10));
            float glyphBands = smoothstep(0.18, 0.26, sin(ang * ${segCount.toFixed(1)}) * sin(ang * ${(segCount * .5).toFixed(1)} + 0.8));
            float glyphZone = smoothstep(0.20, 0.28, radNorm) * (1.0 - smoothstep(0.74, 0.84, radNorm));
            float ticks = smoothstep(0.86, 0.94, cos(ang * ${(segCount * 2).toFixed(1)})) * glyphZone;
            float mask = clamp(max(max(outerRim, innerRim), max(glyphBands * glyphZone * 0.88, ticks * 0.72)), 0.0, 1.0);
            mask *= (0.75 + 0.35 * n);
            if (mask < 0.05) discard;

            vec3 col = mix(uFlameColor * 1.15, uCoreColor * 1.18, smoothstep(0.35, 0.85, outerRim + innerRim + ticks));
            gl_FragColor = vec4(col * (0.85 + 0.20 * uGlow), mask * uAlpha * 0.82);
          }
        `
				}));
				this._shaderMaterials.push(mat);
				return new three.Mesh(geo, mat);
			};
			this.celestialRingInner = makeRuneRing(10.5, 16.5, 16, 1);
			this.celestialRingInner.position.set(0, 49, 0);
			this.celestialRingInner.renderOrder = 4;
			this.root.add(this.celestialRingInner);
			this.celestialRingOuter = makeRuneRing(18.5, 25.5, 24, -1);
			this.celestialRingOuter.position.set(0, 50.6, 0);
			this.celestialRingOuter.renderOrder = 4;
			this.root.add(this.celestialRingOuter);
			const haloGeo = this._trackGeo(new three.RingGeometry(6, 48, 56, 3));
			haloGeo.rotateX(-Math.PI / 2);
			const haloMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				uniforms: {
					uNoise: { value: this._texNoise },
					uTime: { value: 0 },
					uAlpha: { value: 0 },
					uGlow: { value: 1 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vPos;
        uniform float uTime;
        void main() {
          vUv = uv;
          vPos = position;
          vec3 p = position;
          float r = length(p.xz);
          p.y += sin(r * 0.25 - uTime * 6.0) * 1.1;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vPos;
        uniform sampler2D uNoise;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          if (uAlpha < 0.01) discard;
          float r = clamp((length(vPos.xz) - 6.0) / 42.0, 0.0, 1.0);
          float ang = atan(vPos.z, vPos.x);
          float n1 = texture2D(uNoise, vec2(ang * 0.95 + uTime * 0.18, r * 2.2 - uTime * 1.15)).r;
          float n2 = texture2D(uNoise, vec2(ang * 1.9 - uTime * 0.25, r * 4.0 - uTime * 1.75)).g;
          float wave = n1 * 0.62 + n2 * 0.45;

          // High negative-space torn fiery cloud-pierce vortex ring (ZERO solid yellow pancake!)
          float ringEnv = smoothstep(0.08, 0.26, r) * (1.0 - smoothstep(0.46, 0.96, r + (wave - 0.5) * 0.34));
          float celMask = smoothstep(0.46, 0.62, ringEnv * (0.55 + wave * 0.82));
          if (celMask < 0.04) discard;

          vec3 col = mix(vec3(0.18, 0.02, 0.06), uDeepColor * 1.32, smoothstep(0.20, 0.52, wave));
          col = mix(col, uFlameColor * 1.18, smoothstep(0.54, 0.78, wave + (1.0 - r) * 0.28));
          col = mix(col, uCoreColor * 1.08, smoothstep(0.80, 0.96, (1.0 - r) * wave * 1.25));
          gl_FragColor = vec4(col * (0.86 + 0.14 * uGlow), celMask * uAlpha * 0.62);
        }
      `
			}));
			this._shaderMaterials.push(haloMat);
			this.skyCloudHalo = new three.Mesh(haloGeo, haloMat);
			this.skyCloudHalo.position.set(0, 51.8, 0);
			this.skyCloudHalo.renderOrder = 5;
			this.root.add(this.skyCloudHalo);
			const rockGeo = this._trackGeo(new three.OctahedronGeometry(1, 0));
			const rPos = rockGeo.attributes.position;
			for (let i = 0; i < rPos.count; i++) {
				const x = rPos.getX(i), y = rPos.getY(i), z = rPos.getZ(i);
				const s = .75 + .42 * Math.sin(x * 5.2 + y * 3.7 - z * 4.1);
				rPos.setXYZ(i, x * s, y * s * .82, z * s);
			}
			rockGeo.computeVertexNormals();
			const rockMat = this._trackMat(new three.ShaderMaterial({
				transparent: false,
				depthWrite: true,
				depthTest: true,
				uniforms: {
					uFlameColor: { value: this._colFlame.clone() },
					uDeepColor: { value: this._colDeep.clone() }
				},
				vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(mat3(modelMatrix * instanceMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec3 vNormal;
        uniform vec3 uFlameColor;
        uniform vec3 uDeepColor;
        void main() {
          float rim = clamp(0.5 - vNormal.y * 0.5, 0.0, 1.0);
          vec3 col = vec3(0.04, 0.02, 0.028) + uDeepColor * rim * 0.65 + uFlameColor * pow(rim, 2.2) * 0.55;
          gl_FragColor = vec4(col, 1.0);
        }
      `
			}));
			this._shaderMaterials.push(rockMat);
			this.orbitRockCount = 44;
			this.orbitRockInst = new three.InstancedMesh(rockGeo, rockMat, this.orbitRockCount);
			this.orbitRockInst.renderOrder = 3;
			this.root.add(this.orbitRockInst);
			this.orbitRockData = [];
			for (let i = 0; i < this.orbitRockCount; i++) this.orbitRockData.push({
				baseAngle: i / this.orbitRockCount * Math.PI * 2 + this._rand() * .4,
				phase: this._rand(),
				speed: .42 + this._rand() * .45,
				spinRate: 1.8 + this._rand() * 2.2,
				rExtra: 14 + this._rand() * 14,
				maxY: 14 + this._rand() * 34,
				scale: .35 + this._rand() * .72,
				rx: (this._rand() - .5) * 6,
				ry: (this._rand() - .5) * 6
			});
			const feGeo = this._trackGeo(new three.PlaneGeometry(1, 1));
			const feMat = this._trackMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uAlpha: { value: 0 },
					uCoreColor: { value: this._colCore.clone() },
					uFlameColor: { value: this._colFlame.clone() }
				},
				vertexShader: `
        attribute float aWarm;
        varying vec2 vUv;
        varying float vWarm;
        void main() {
          vUv = uv;
          vWarm = aWarm;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vWarm;
        uniform float uAlpha;
        uniform vec3 uCoreColor;
        uniform vec3 uFlameColor;
        void main() {
          if (uAlpha < 0.01) discard;
          vec2 p = (vUv - 0.5) * 2.0;
          // Sleek diamond/feather spark silhouette
          float shape = 1.0 - smoothstep(0.15, 1.0, abs(p.x) * 1.45 + abs(p.y) * 0.85);
          if (shape < 0.05) discard;
          vec3 col = mix(uFlameColor * 1.25, mix(vec3(1.0, 0.98, 0.88), uCoreColor, 0.4) * 1.35, vWarm * 0.6 + shape * 0.5);
          gl_FragColor = vec4(col, shape * uAlpha * 0.92);
        }
      `
			}));
			this._shaderMaterials.push(feMat);
			this.featherEmberCount = 90;
			const feWarmArr = new Float32Array(this.featherEmberCount);
			this.featherEmberData = [];
			for (let i = 0; i < this.featherEmberCount; i++) {
				feWarmArr[i] = this._rand();
				this.featherEmberData.push({
					baseAngle: this._rand() * Math.PI * 2,
					phase: this._rand(),
					speed: .32 + this._rand() * .42,
					spinRate: 1.1 + this._rand() * 1.6,
					radius: 6 + this._rand() * 28,
					maxY: 22 + this._rand() * 44,
					sx: .28 + this._rand() * .55,
					sy: .75 + this._rand() * 1.55,
					tilt: (this._rand() - .5) * .8
				});
			}
			feGeo.setAttribute("aWarm", new three.InstancedBufferAttribute(feWarmArr, 1));
			this.featherEmberInst = new three.InstancedMesh(feGeo, feMat, this.featherEmberCount);
			this.featherEmberInst.renderOrder = 13;
			this.root.add(this.featherEmberInst);
		}
		setConfig(partial, camera = null) {
			Object.assign(this.config, partial);
			this.applyColors();
			this.setTime(this.time, camera);
		}
		applyColors() {
			this._colCore.set(this.config.coreColor);
			this._colFlame.set(this.config.flameColor);
			this._colDeep.set(this.config.deepColor);
			this._colCloud.set(this.config.cloudColor);
			for (const m of this._shaderMaterials) {
				if (m.uniforms.uCoreColor) m.uniforms.uCoreColor.value.copy(this._colCore);
				if (m.uniforms.uFlameColor) m.uniforms.uFlameColor.value.copy(this._colFlame);
				if (m.uniforms.uDeepColor) m.uniforms.uDeepColor.value.copy(this._colDeep);
				if (m.uniforms.uCloudColor) m.uniforms.uCloudColor.value.copy(this._colCloud);
				if (m.uniforms.uGlow) m.uniforms.uGlow.value = this.config.glowIntensity;
				if (m.uniforms.uTurb) m.uniforms.uTurb.value = this.config.turbulence;
			}
			this.swordTipHalo.material.color.copy(this._colFlame);
			this.filamentInst.material.color.copy(this._colFlame).lerp(this._colCore, .4);
			this.shardInst.material.color.copy(this._colCore).lerp(this._colFlame, .35);
			this.debrisInst.material.emissive.copy(this._colFlame);
			this.vfxLight.color.copy(this._colFlame);
			this.root.scale.setScalar(this.config.scale);
		}
		getPhaseLabel(t = this.time) {
			if (t < 2) return "階段 1：黑雲聚集 (0.0s - 2.0s)";
			if (t < 3) return "階段 2A：天穹裂隙巨劍成形 (2.0s - 3.0s)";
			if (t < 3.5) return "階段 2B：威壓懸停蓄勢 0.5 秒 (3.0s - 3.5s)";
			if (t < 6.25) return "階段 3：巨型隕石墜落 (3.5s - 6.25s)";
			if (t < 8.25) return "階段 4：觸地逐漸減速深插與蓄壓 (6.25s - 8.25s)";
			if (t < 11.45) return "階段 5：1.5x 超巨能量火柱＋2x 擴張＋三層強風 (8.25s - 11.45s)";
			return "階段 6：熔岩地裂結痂與餘燼收尾 (11.45s - 12.45s)";
		}
		update(dt, loop = true, camera = null) {
			this.time += dt;
			if (loop && this.time > this.duration) this.time = this.time % this.duration;
			else if (!loop && this.time > this.duration) this.time = this.duration;
			this.setTime(this.time, camera);
		}
		replay(camera = null) {
			this.setTime(0, camera);
		}
		setTime(t, camera = null) {
			this.time = Math.max(0, Math.min(this.duration, t));
			const dummy = this._dummy;
			const glow = this.config.glowIntensity;
			const blast = this.config.blastScale;
			const camQuat = camera ? camera.quaternion : null;
			const gather = this._smoothstep(0, 2, this.time);
			const cloudLit = this._smoothstep(1.8, 3, this.time) * (1 - this._smoothstep(10.45, 12.15, this.time));
			const cloudFade = this._smoothstep(0, .55, this.time) * (1 - this._smoothstep(11.05, 12.45, this.time));
			this.cloudDisc.material.uniforms.uTime.value = this.time;
			this.cloudDisc.material.uniforms.uGather.value = gather;
			this.cloudDisc.material.uniforms.uLit.value = cloudLit;
			this.cloudDisc.material.uniforms.uAlpha.value = cloudFade;
			this.cloudDisc.visible = cloudFade > .01;
			this.cloudInst.material.uniforms.uTime.value = this.time;
			this.cloudInst.material.uniforms.uLit.value = cloudLit;
			this.cloudInst.material.uniforms.uGather.value = gather;
			this.cloudInst.material.uniforms.uAlpha.value = cloudFade;
			this.cloudInst.visible = cloudFade > .01;
			if (this.cloudInst.visible) {
				const blastPush = this._smoothstep(8.25, 10.45, this.time) * 26;
				for (let i = 0; i < this.cloudCount; i++) {
					const d = this.cloudData[i];
					const ang = d.baseAngle + this.time * d.speed;
					const r = three.MathUtils.lerp(d.startRadius, d.endRadius, this._easeOutCubic(gather)) + blastPush;
					const sc = (.52 + .48 * gather) * (1 - this._smoothstep(11.05, 12.45, this.time) * .4);
					dummy.position.set(Math.cos(ang) * r, d.y + Math.sin(this.time * 1.1 + d.phase) * .85, Math.sin(ang) * r);
					if (camQuat) dummy.quaternion.copy(camQuat);
					else dummy.rotation.set(0, 0, 0);
					dummy.scale.set(d.sx * sc, d.sy * sc, 1);
					dummy.updateMatrix();
					this.cloudInst.setMatrixAt(i, dummy.matrix);
				}
				this.cloudInst.instanceMatrix.needsUpdate = true;
			}
			const riftInt = this._smoothstep(1.65, 2.65, this.time) * (1 - this._smoothstep(5.65, 6.45, this.time)) * glow;
			this.skyRift.material.uniforms.uTime.value = this.time;
			this.skyRift.material.uniforms.uIntensity.value = riftInt;
			this.skyRift.visible = riftInt > .01;
			if (this.skyRift.visible) this.skyRift.rotation.y = this.time * .18;
			const rayInt = this._smoothstep(1.85, 2.95, this.time) * (1 - this._smoothstep(5.45, 6.25, this.time)) * glow;
			this.godRays.material.uniforms.uIntensity.value = rayInt;
			this.godRays.visible = rayInt > .01;
			if (this.godRays.visible) {
				for (let i = 0; i < this.rayCount; i++) {
					const d = this.rayData[i];
					const pulse = .8 + .22 * Math.sin(this.time * 3 + d.phase);
					dummy.position.set(0, 52, 0);
					dummy.rotation.set(0, d.angle + this.time * .08, 0);
					dummy.rotateX(d.tilt);
					dummy.scale.set(d.width * pulse, d.length * (.65 + .35 * this._smoothstep(2, 3.8, this.time)), 1);
					dummy.updateMatrix();
					this.godRays.setMatrixAt(i, dummy.matrix);
				}
				this.godRays.instanceMatrix.needsUpdate = true;
			}
			const fracture = this._clamp01((this.time - FIRE_GOD_SWORD.detonation) / .065);
			const swordVisible = this.time >= 1.95 && fracture < 1;
			this.swordGroup.visible = swordVisible;
			let swordY = this.time < 1.95 ? 50.5 : 26.5;
			if (swordVisible) {
				const spawnAlpha = this._smoothstep(1.95, 2.38, this.time);
				const emergeProg = this._clamp01((this.time - 1.95) / 1.05);
				const formProg = this._smoothstep(2, 3, this.time);
				const diveProg = this._clamp01((this.time - 3.5) / 2.75);
				const embedProg = this._clamp01((this.time - 6.25) / 2);
				const overloadProg = this._smoothstep(7.25, 8.25, this.time);
				const dropDim = 1 - .34 * this._smoothstep(3.5, 4.05, this.time) * (1 - this._smoothstep(6.15, 6.6, this.time));
				if (this.time < 3) swordY = three.MathUtils.lerp(50.5, 26.5, this._easeOutCubic(emergeProg));
				else if (this.time < 3.5) swordY = 26.5;
				else if (this.time < 6.25) swordY = 26.5 * (1 - (diveProg < .25 ? 2 * diveProg * diveProg : diveProg - .125) / .875);
				else {
					const uInv = 1 - embedProg;
					swordY = -11 * (1 - uInv * uInv);
				}
				this.swordGroup.position.set(0, swordY, 0);
				const scaleXZ = .68 + .32 * this._easeOutCubic(emergeProg);
				this.swordGroup.rotation.set(0, 0, 0);
				this.swordGroup.scale.set(scaleXZ, 1, scaleXZ);
				for (let i = 0; i < this._bladeMeshes.length; i++) {
					const u = this._bladeMeshes[i].material.uniforms;
					u.uTime.value = this.time;
					u.uReveal.value = formProg;
					u.uSpawnAlpha.value = spawnAlpha;
					u.uOverload.value = overloadProg;
					u.uFracture.value = fracture;
					u.uDropDim.value = dropDim;
				}
				this.swordTipHalo.material.opacity = this._clamp((.32 + overloadProg * .24) * spawnAlpha * glow * dropDim, 0, .6) * (1 - fracture);
				const haloS = 12 + 4.5 * this._easeOutCubic(emergeProg) + overloadProg * 7;
				this.swordTipHalo.scale.set(haloS, haloS * 1.35, 1);
			}
			const vaporAlpha = this._smoothstep(2.05, 2.55, this.time) * (1 - this._smoothstep(7.9, 8.3, this.time)) * glow;
			this.wingInst.visible = vaporAlpha > .01;
			if (this.wingInst.visible) {
				this.wingMat.uniforms.uTime.value = this.time;
				this.wingMat.uniforms.uIntensity.value = vaporAlpha;
				const vDt = Math.max(0, this.time - 2);
				for (let i = 0; i < this.heatVaporCount; i++) {
					const d = this.heatVaporData[i];
					const cyc = (vDt * d.speed + d.phase) % 1;
					const vis = Math.sin(cyc * Math.PI);
					const r = d.startR + this._easeOutCubic(cyc) * d.driftR;
					const py = Math.max(1.5, swordY + d.yLocal + cyc * d.riseY);
					const ang = d.angle + vDt * .22;
					const sc = d.size * (.65 + cyc * .75) * vis;
					dummy.position.set(Math.cos(ang) * r, py, Math.sin(ang) * r);
					if (camQuat) dummy.quaternion.copy(camQuat);
					else dummy.rotation.set(0, 0, 0);
					dummy.scale.set(sc, sc * .85, 1);
					dummy.updateMatrix();
					this.wingInst.setMatrixAt(i, dummy.matrix);
				}
				this.wingInst.instanceMatrix.needsUpdate = true;
			}
			const filAlpha = this._smoothstep(1.55, 2.2, this.time) * (1 - this._smoothstep(3.4, 3.85, this.time));
			this.filamentInst.visible = filAlpha > .01;
			if (this.filamentInst.visible) {
				this.filamentInst.material.opacity = filAlpha * .68 * glow;
				const targetY = Math.min(49.5, swordY + 10);
				for (let i = 0; i < this.filamentCount; i++) {
					const d = this.filamentData[i];
					const prog = (this.time * d.speed + d.cycleOffset) % 1;
					const r = three.MathUtils.lerp(d.startR, 2.2, prog * prog);
					dummy.position.set(d.dir.x * r, targetY + d.dir.y * r, d.dir.z * r);
					dummy.lookAt(0, targetY, 0);
					const s = Math.sin(prog * Math.PI) * d.thickness;
					dummy.scale.set(s, s, s * (.7 + prog * .8));
					dummy.updateMatrix();
					this.filamentInst.setMatrixAt(i, dummy.matrix);
				}
				this.filamentInst.instanceMatrix.needsUpdate = true;
			}
			const bowAlpha = this._smoothstep(3.55, 3.95, this.time) * (1 - this._smoothstep(6.35, 6.95, this.time));
			const bowVis = bowAlpha > .01 && swordVisible;
			this.machCone.visible = bowVis;
			this.outerBowShock.visible = bowVis;
			if (bowVis) {
				const plungeP = this._clamp01((this.time - 3.5) / 2.75);
				const impactProg = this._clamp01((this.time - 6.2) / .65);
				const impactFlare = this._easeOutCubic(impactProg);
				const wScale = (.76 + this._easeOutCubic(plungeP) * .34 + impactFlare * .36) * blast;
				const hScale = (.94 + this._easeOutCubic(plungeP) * .14) * (1 - impactFlare * .3);
				this.machCone.material.uniforms.uTime.value = this.time;
				this.machCone.material.uniforms.uAlpha.value = bowAlpha;
				this.machCone.material.uniforms.uImpactProg.value = impactProg;
				this.machCone.scale.set(wScale, hScale, wScale);
				this.outerBowShock.material.uniforms.uTime.value = this.time;
				this.outerBowShock.material.uniforms.uAlpha.value = bowAlpha;
				this.outerBowShock.material.uniforms.uImpactProg.value = impactProg;
				this.outerBowShock.scale.set(wScale * 1.05, hScale * .96, wScale * 1.05);
			}
			this._updateShockRing(this.shockRing1A, 6.25, 1.3, 34, .68, glow, blast);
			this._updateShockRing(this.shockRing1B, 6.45, 1.45, 26, .45, glow, blast);
			this._updateShockRing(this.shockRing2A, 8.25, 1.4, 74, .72, glow, blast);
			this._updateShockRing(this.shockRing2B, 8.45, 1.6, 62, .48, glow, blast);
			if (this.time >= 6.25) {
				const p1 = this._easeOutCubic((this.time - 6.25) / 1.15);
				const p2 = this._easeOutCubic(Math.max(0, this.time - 8.25) / .75);
				const spread = .44 * p1 + .56 * p2;
				const coolProg = this._smoothstep(10.25, 12.25, this.time);
				const rawHeat = (1 - this._smoothstep(10.85, 12.45, this.time) * .52) * (.9 + .32 * this._smoothstep(8.2, 8.4, this.time) * (1 - this._smoothstep(9.45, 10.85, this.time)));
				const heat = Math.max(rawHeat, .48 * (1 - this._smoothstep(11.85, 12.45, this.time)));
				this.fissureGroup.visible = heat > .01;
				this.groundFissures.visible = heat > .01;
				this.groundFissures.material.uniforms.uTime.value = this.time;
				const fissureDissolve = this._smoothstep(10.85, 12.42, this.time);
				this.groundFissures.visible = heat > .01 && fissureDissolve < .99;
				this.groundFissures.material.uniforms.uSpread.value = spread;
				this.groundFissures.material.uniforms.uHeat.value = heat * glow;
				this.groundFissures.material.uniforms.uCoolProg.value = coolProg;
				this.groundFissures.material.uniforms.uDissolve.value = fissureDissolve;
				const slabFade = 1 - this._smoothstep(11.55, 12.45, this.time);
				this.tectonicSlabInst.visible = slabFade > .02;
				if (this.tectonicSlabInst.visible) {
					this.tectonicSlabInst.material.uniforms.uHeat.value = heat * glow;
					for (let i = 0; i < this.tectonicSlabCount; i++) {
						const d = this.tectonicSlabData[i];
						const localPop = this._easeOutCubic(this._clamp01((spread - d.normDist * .76 - d.popDelay) / .22)) * slabFade;
						if (localPop < .02) {
							dummy.scale.set(0, 0, 0);
							dummy.updateMatrix();
							this.tectonicSlabInst.setMatrixAt(i, dummy.matrix);
							continue;
						}
						const r = d.dist * blast;
						dummy.position.set(Math.cos(d.angle) * r, -.48 + localPop * .44, Math.sin(d.angle) * r);
						dummy.rotation.set(0, -d.angle + d.yawJitter, 0);
						dummy.rotateZ(-(.18 + d.tiltMax * .72) * localPop);
						dummy.rotateX(d.roll * .7);
						dummy.scale.set(d.sx * .78 * localPop * blast, d.sy * 1.05 * localPop, d.sz * .78 * localPop * blast);
						dummy.updateMatrix();
						this.tectonicSlabInst.setMatrixAt(i, dummy.matrix);
					}
					this.tectonicSlabInst.instanceMatrix.needsUpdate = true;
				}
				const geyserAlpha = this._smoothstep(6.3, 6.63, this.time) * (1 - this._smoothstep(10.65, 12.15, this.time)) * glow;
				this.fissureGeyserInst.visible = geyserAlpha > .01;
				if (this.fissureGeyserInst.visible) {
					this.fissureGeyserInst.material.uniforms.uTime.value = this.time;
					this.fissureGeyserInst.material.uniforms.uAlpha.value = geyserAlpha;
					const camYaw = camera ? Math.atan2(camera.position.x, camera.position.z) : 0;
					for (let i = 0; i < this.fissureGeyserCount; i++) {
						const d = this.fissureGeyserData[i];
						const localOpen = this._smoothstep(d.normDist * .78, d.normDist * .78 + .16, spread);
						if (localOpen < .02) {
							dummy.scale.set(0, 0, 0);
							dummy.updateMatrix();
							this.fissureGeyserInst.setMatrixAt(i, dummy.matrix);
							continue;
						}
						const pulse = .38 + .62 * Math.pow(.5 + .5 * Math.sin(this.time * d.speed * 3.4 + d.phase), 1.6);
						const surge = .72 + .55 * this._smoothstep(8.25, 8.6, this.time) * (1 - this._smoothstep(9.65, 11.05, this.time));
						const r = d.dist * blast;
						dummy.position.set(Math.cos(d.angle) * r, .05, Math.sin(d.angle) * r);
						dummy.rotation.set(0, camYaw, Math.cos(d.angle) * .26);
						dummy.scale.set(d.width * 1.15 * localOpen * blast, d.height * .72 * localOpen * pulse * surge * blast, 1);
						dummy.updateMatrix();
						this.fissureGeyserInst.setMatrixAt(i, dummy.matrix);
					}
					this.fissureGeyserInst.instanceMatrix.needsUpdate = true;
				}
			} else this.fissureGroup.visible = false;
			const impDt = this.time - 6.25;
			this.impactGroup.visible = impDt >= 0 && impDt < 2.05;
			if (this.impactGroup.visible) {
				const p = impDt / 2.05;
				const grow = this._easeOutExpo(impDt / .48);
				const fade = 1 - this._smoothstep(.55, 1, p);
				this.impactDomeMat.uniforms.uTime.value = this.time;
				this.impactDomeMat.uniforms.uAlpha.value = fade;
				this.impactPillarMat.uniforms.uTime.value = this.time;
				this.impactPillarMat.uniforms.uAlpha.value = fade;
				const dScale = (.72 + grow * 1.15) * blast;
				this.impactDome.scale.set(dScale * 1.15, dScale * .78, dScale * 1.15);
				this.impactDome.position.y = 0;
				const pScaleW = (.55 + grow * .75) * blast;
				const pScaleH = (.45 + grow * 1.15) * blast;
				this.impactPillar.scale.set(pScaleW, pScaleH, pScaleW);
			}
			const debrisActive = this.time >= 6.25 && this.time < 12.15;
			this.debrisInst.visible = debrisActive;
			if (debrisActive) {
				const gravity = 28;
				for (let i = 0; i < this.debrisCount; i++) {
					const d = this.debrisData[i];
					const t0 = (d.wave === 1 ? 6.25 : 8.25) + d.delay;
					const dt = this.time - t0;
					if (dt < 0 || dt > d.life) {
						dummy.scale.set(0, 0, 0);
						dummy.updateMatrix();
						this.debrisInst.setMatrixAt(i, dummy.matrix);
						continue;
					}
					const drag = 1 / (1 + dt * .4);
					const px = (d.spawnX + d.vx * dt * drag) * blast;
					const pz = (d.spawnZ + d.vz * dt * drag) * blast;
					const gravEff = (d.wave === 2 ? 13.5 : gravity) * d.gravMult;
					const py = Math.max(.22, .5 + d.vy * dt * drag - .5 * gravEff * dt * dt);
					const shrink = 1 - this._smoothstep(d.life * .68, d.life, dt);
					dummy.position.set(px, py, pz);
					dummy.rotation.set(d.rx * dt, d.ry * dt, d.rz * dt);
					dummy.scale.set(d.sx * shrink, d.sy * shrink, d.sz * shrink);
					dummy.updateMatrix();
					this.debrisInst.setMatrixAt(i, dummy.matrix);
				}
				this.debrisInst.instanceMatrix.needsUpdate = true;
			}
			const shardDt = this.time - 8.25;
			this.shardInst.visible = shardDt >= 0 && shardDt < 2.8;
			if (this.shardInst.visible) {
				for (let i = 0; i < this.shardCount; i++) {
					const d = this.shardData[i];
					if (shardDt > d.life) {
						dummy.scale.set(0, 0, 0);
						dummy.updateMatrix();
						this.shardInst.setMatrixAt(i, dummy.matrix);
						continue;
					}
					const drag = 1 / (1 + shardDt * .72);
					const px = d.startPos.x + d.vel.x * shardDt * drag * blast;
					const py = Math.max(.4, d.startPos.y + d.vel.y * shardDt * drag - 8 * shardDt * shardDt);
					const pz = d.startPos.z + d.vel.z * shardDt * drag * blast;
					const fade = 1 - this._smoothstep(d.life * .45, d.life, shardDt);
					dummy.position.set(px, py, pz);
					dummy.rotation.set(d.rotSpd.x * shardDt, d.rotSpd.y * shardDt, d.rotSpd.z * shardDt);
					dummy.scale.setScalar(d.scale * fade);
					dummy.updateMatrix();
					this.shardInst.setMatrixAt(i, dummy.matrix);
				}
				this.shardInst.instanceMatrix.needsUpdate = true;
			}
			const finDt = this.time - 8.25;
			const finDur = 3.6;
			this.pillarFinaleGroup.visible = finDt >= 0 && finDt < finDur;
			let currentPillarWidth = 1.5;
			if (this.pillarFinaleGroup.visible) {
				const p = finDt / finDur;
				const riseH = this._easeOutExpo(finDt / .3);
				currentPillarWidth = (.9 + this._easeOutCubic(this._clamp01(finDt / 1.65)) * 1.15) * 1.5 * blast;
				const texErode = this._smoothstep(.42, .96, p);
				const colAlpha = this._smoothstep(0, .045, finDt) * (1 - this._smoothstep(.86, 1, p));
				this.finaleInnerBeam.visible = colAlpha > .01 && texErode < .98;
				this.finaleInnerBeam.scale.set(currentPillarWidth, Math.max(.05, riseH), currentPillarWidth);
				this.finaleInnerBeam.material.uniforms.uTime.value = this.time;
				this.finaleInnerBeam.material.uniforms.uAlpha.value = colAlpha;
				this.finaleInnerBeam.material.uniforms.uErode.value = texErode;
				this.finaleOuterColumn.visible = colAlpha > .01 && texErode < .98;
				this.finaleOuterColumn.scale.set(currentPillarWidth, Math.max(.05, riseH), currentPillarWidth);
				this.finaleOuterColumn.material.uniforms.uTime.value = this.time;
				this.finaleOuterColumn.material.uniforms.uAlpha.value = colAlpha;
				this.finaleOuterColumn.material.uniforms.uErode.value = texErode;
				const rAlpha = this._smoothstep(.02, .16, finDt) * (1 - this._smoothstep(.44, .84, p));
				this.vortexRibbonInst.visible = rAlpha > .01;
				if (this.vortexRibbonInst.visible) {
					const rExpand = (.82 + this._easeOutCubic(this._clamp01(finDt / 1.65)) * 1.04) * 1.5 * blast;
					this.vortexRibbonInst.material.uniforms.uTime.value = this.time;
					this.vortexRibbonInst.material.uniforms.uAlpha.value = rAlpha;
					this.vortexRibbonInst.material.uniforms.uShrink.value = this._smoothstep(.32, .84, p);
					for (let i = 0; i < this.ribbonConfigs.length; i++) {
						const cfg = this.ribbonConfigs[i];
						dummy.position.set(0, cfg.y * (.82 + .24 * riseH) + finDt * 1.6, 0);
						dummy.rotation.set(cfg.tiltX, finDt * cfg.speed, cfg.tiltZ);
						dummy.scale.set(cfg.r * rExpand, cfg.h * (.88 + rExpand * .14), cfg.r * rExpand);
						dummy.updateMatrix();
						this.vortexRibbonInst.setMatrixAt(i, dummy.matrix);
					}
					this.vortexRibbonInst.instanceMatrix.needsUpdate = true;
				}
				const crownScale = this._easeOutExpo(finDt / .22) * (1 - this._smoothstep(.54, .88, p));
				const baseVis = crownScale > .02;
				this.baseCraterWall.visible = baseVis;
				this.crownSpikeInst.visible = baseVis;
				if (baseVis) {
					const wallY = -2.4 * (1 - crownScale);
					this.baseCraterWall.position.y = wallY;
					this.baseCraterWall.scale.set(currentPillarWidth * .98, crownScale * blast, currentPillarWidth * .98);
					for (let i = 0; i < this.crownSpikeCount; i++) {
						const d = this.crownSpikeData[i];
						const r = d.radius * currentPillarWidth * .96;
						dummy.position.set(Math.cos(d.angle) * r, -2 * (1 - crownScale), Math.sin(d.angle) * r);
						dummy.rotation.set(0, -d.angle, 0);
						dummy.rotateZ(-d.tilt);
						const wScale = d.sx * crownScale * currentPillarWidth * .96;
						dummy.scale.set(wScale * .9, d.sy * 1.32 * crownScale * blast, wScale * .9);
						dummy.updateMatrix();
						this.crownSpikeInst.setMatrixAt(i, dummy.matrix);
					}
					this.crownSpikeInst.instanceMatrix.needsUpdate = true;
				}
				this.baseLavaCollar.visible = colAlpha > .01 && texErode < .96;
				this.baseLavaCollar.scale.set(currentPillarWidth * .98, .85 + currentPillarWidth * .22, currentPillarWidth * .98);
				this.baseLavaCollar.material.uniforms.uTime.value = this.time;
				this.baseLavaCollar.material.uniforms.uAlpha.value = colAlpha;
				this.baseLavaCollar.material.uniforms.uErode.value = texErode;
				const bsAlpha = this._smoothstep(.05, .28, finDt) * (1 - this._smoothstep(.48, .86, p));
				this.baseSmokeCollarInst.visible = bsAlpha > .01;
				this.baseSmokeCollarInst.material.uniforms.uTime.value = this.time;
				this.baseSmokeCollarInst.material.uniforms.uAlpha.value = bsAlpha;
				if (this.baseSmokeCollarInst.visible) {
					const outerSmokeR = 16.5 * currentPillarWidth;
					for (let i = 0; i < this.baseSmokeCount; i++) {
						const d = this.baseSmokeData[i];
						const ang = d.angle + finDt * .35;
						const r = outerSmokeR * d.rMult + Math.sin(finDt * 2.5 + d.phase) * 1;
						const sc = d.size * (.75 + currentPillarWidth * .28);
						dummy.position.set(Math.cos(ang) * r, d.yBase + Math.sin(finDt * 3 + d.phase) * .45, Math.sin(ang) * r);
						if (camQuat) dummy.quaternion.copy(camQuat);
						else dummy.rotation.set(0, 0, 0);
						dummy.scale.set(sc * 1.25, sc * .78, 1);
						dummy.updateMatrix();
						this.baseSmokeCollarInst.setMatrixAt(i, dummy.matrix);
					}
					this.baseSmokeCollarInst.instanceMatrix.needsUpdate = true;
				}
			}
			const windVisible = finDt >= 0 && finDt < finDur;
			this.baseWindGroup.visible = windVisible;
			if (windVisible) {
				const p = finDt / finDur;
				const windMasterAlpha = this._smoothstep(0, .14, finDt) * (1 - this._smoothstep(.42, .82, p));
				const outerBaseR = 11.4 * currentPillarWidth;
				this.wind1Inst.visible = windMasterAlpha > .01;
				this.wind1Inst.material.uniforms.uTime.value = this.time;
				this.wind1Inst.material.uniforms.uAlpha.value = windMasterAlpha;
				if (this.wind1Inst.visible) {
					for (let i = 0; i < this.wind1Count; i++) {
						const d = this.wind1Data[i];
						const cyc = (finDt * d.speed + d.phase) % 1;
						const r = outerBaseR + this._easeOutCubic(cyc) * d.maxReach * blast;
						const sc = (.55 + cyc * 1.45) * Math.sin(cyc * Math.PI);
						dummy.position.set(0, d.yHeight + cyc * 1.1, 0);
						dummy.rotation.set(d.tilt, d.angle + cyc * .35, 0);
						dummy.scale.set(r, 1, r * (.85 + sc * .2));
						dummy.updateMatrix();
						this.wind1Inst.setMatrixAt(i, dummy.matrix);
					}
					this.wind1Inst.instanceMatrix.needsUpdate = true;
				}
				this.wind2Funnel.visible = windMasterAlpha > .01;
				const fW = currentPillarWidth * 1.18;
				this.wind2Funnel.scale.set(fW, .85 + this._easeOutCubic(this._clamp01(finDt / .8)) * .45, fW);
				this.wind2Funnel.material.uniforms.uTime.value = this.time;
				this.wind2Funnel.material.uniforms.uAlpha.value = windMasterAlpha;
				this.wind3Inst.visible = windMasterAlpha > .01;
				this.wind3Inst.material.uniforms.uTime.value = this.time;
				this.wind3Inst.material.uniforms.uAlpha.value = windMasterAlpha;
				if (this.wind3Inst.visible) {
					for (let i = 0; i < this.wind3Count; i++) {
						const d = this.wind3Data[i];
						const cyc = (finDt * d.speed + d.phase) % 1;
						const rHelix = 10.5 * currentPillarWidth * d.rMult + cyc * 5;
						const yStart = cyc * 42;
						const vis = Math.sin(cyc * Math.PI);
						dummy.position.set(0, yStart, 0);
						dummy.rotation.set(0, d.baseAngle + cyc * d.spinRate * d.spinDir, 0);
						dummy.scale.set(rHelix * (vis > .02 ? 1 : 0), d.yScale * (.7 + .5 * vis), rHelix * d.spinDir * (vis > .02 ? 1 : 0));
						dummy.updateMatrix();
						this.wind3Inst.setMatrixAt(i, dummy.matrix);
					}
					this.wind3Inst.instanceMatrix.needsUpdate = true;
				}
			}
			const raysActive = this.time >= 6.25 && this.time < 10.45;
			this.starburstInst.visible = raysActive;
			if (raysActive) {
				for (let i = 0; i < this.raySparkCount; i++) {
					const d = this.starburstData[i];
					const t0 = d.wave === 1 ? 6.25 : 8.25;
					const dt = this.time - t0;
					if (dt < 0 || dt > d.life) {
						dummy.scale.set(0, 0, 0);
						dummy.updateMatrix();
						this.starburstInst.setMatrixAt(i, dummy.matrix);
						continue;
					}
					const p = dt / d.life;
					const originY = d.wave === 1 ? 1.8 : 4.5;
					const dist = (d.wave === 1 ? 3.2 : 5.5) + this._easeOutCubic(p) * d.speed * d.life * .55 * blast;
					dummy.position.set(d.dir.x * dist, originY + d.dir.y * dist, d.dir.z * dist);
					dummy.lookAt(dummy.position.x + d.dir.x, dummy.position.y + d.dir.y, dummy.position.z + d.dir.z);
					const fade = 1 - this._smoothstep(.15, 1, p);
					dummy.scale.set(fade * d.thick, fade * d.thick, d.len * (.45 + .85 * fade) * blast);
					dummy.updateMatrix();
					this.starburstInst.setMatrixAt(i, dummy.matrix);
				}
				this.starburstInst.instanceMatrix.needsUpdate = true;
			}
			const smokeDt = this.time - 6.4;
			this.smokeInst.visible = smokeDt >= 0 && this.time < 12.45;
			if (this.smokeInst.visible) {
				const smokeAlpha = this._smoothstep(0, .75, smokeDt) * (1 - this._smoothstep(4.2, 6.05, smokeDt));
				const smokeWarm = (1 - this._smoothstep(2, 4.4, smokeDt)) * glow;
				this.smokeInst.material.uniforms.uTime.value = this.time;
				this.smokeInst.material.uniforms.uAlpha.value = smokeAlpha;
				this.smokeInst.material.uniforms.uGlowWarmth.value = smokeWarm;
				for (let i = 0; i < this.smokeCount; i++) {
					const d = this.smokeData[i];
					const lt = Math.max(0, smokeDt - d.delay);
					const boost = this._smoothstep(8.25, 9.15, this.time) * 18;
					const r = d.dist + lt * d.spreadSpeed * .55 + boost;
					const y = 2.5 + lt * d.riseSpeed;
					const sc = d.baseScale * (.58 + lt * .4) * blast;
					dummy.position.set(Math.cos(d.ang) * r, y, Math.sin(d.ang) * r);
					if (camQuat) dummy.quaternion.copy(camQuat);
					else dummy.rotation.set(0, 0, 0);
					dummy.scale.set(sc, sc * .85, 1);
					dummy.updateMatrix();
					this.smokeInst.setMatrixAt(i, dummy.matrix);
				}
				this.smokeInst.instanceMatrix.needsUpdate = true;
			}
			const emberDensity = .55 + .7 * this._smoothstep(6.1, 6.6, this.time);
			const emberInt = this._smoothstep(1.85, 2.9, this.time) * (1 - this._smoothstep(11.75, 12.45, this.time)) * emberDensity * glow;
			this.embers.visible = emberInt > .01;
			this.embers.material.uniforms.uTime.value = this.time;
			this.embers.material.uniforms.uIntensity.value = emberInt;
			const ringAlpha = this._smoothstep(1.85, 2.55, this.time) * (1 - this._smoothstep(5.25, 6, this.time));
			const ringScale = .55 + .45 * this._easeOutCubic(this._clamp01((this.time - 1.85) / 1.1));
			this.celestialRingInner.visible = ringAlpha > .01;
			this.celestialRingOuter.visible = ringAlpha > .01;
			if (ringAlpha > .01) {
				this.celestialRingInner.scale.setScalar(ringScale);
				this.celestialRingInner.material.uniforms.uTime.value = this.time;
				this.celestialRingInner.material.uniforms.uAlpha.value = ringAlpha;
				this.celestialRingOuter.scale.setScalar(ringScale * 1.04);
				this.celestialRingOuter.material.uniforms.uTime.value = this.time;
				this.celestialRingOuter.material.uniforms.uAlpha.value = ringAlpha * .86;
			}
			const haloW1 = this._smoothstep(3.55, 3.95, this.time) * (1 - this._smoothstep(5.85, 6.55, this.time));
			const haloW2 = this._smoothstep(8.28, 8.57, this.time) * (1 - this._smoothstep(10.3, 11.7, this.time));
			const haloAlpha = Math.max(haloW1 * .85, haloW2);
			this.skyCloudHalo.visible = haloAlpha > .01;
			if (this.skyCloudHalo.visible) {
				const hExpand = haloW2 > haloW1 ? (.98 + this._easeOutCubic(this._clamp01((this.time - 8.28) / 1.9)) * .98) * blast : (.5 + this._easeOutCubic(this._clamp01((this.time - 3.55) / 2.5)) * .5) * blast;
				this.skyCloudHalo.scale.set(hExpand, 1, hExpand);
				this.skyCloudHalo.material.uniforms.uTime.value = this.time;
				this.skyCloudHalo.material.uniforms.uAlpha.value = haloAlpha;
			}
			const rockAlpha = this._smoothstep(8.28, 8.6, this.time) * (1 - this._smoothstep(10.3, 11.6, this.time));
			this.orbitRockInst.visible = rockAlpha > .02;
			if (this.orbitRockInst.visible) {
				const rDt = Math.max(0, this.time - 8.25);
				for (let i = 0; i < this.orbitRockCount; i++) {
					const d = this.orbitRockData[i];
					const cyc = (rDt * d.speed + d.phase) % 1;
					const vis = Math.sin(cyc * Math.PI) * rockAlpha;
					const ang = d.baseAngle + rDt * d.spinRate;
					const rOrbit = 13.8 * currentPillarWidth + d.rExtra * (.45 + cyc * .85);
					const py = 1.6 + this._easeOutCubic(cyc) * d.maxY;
					dummy.position.set(Math.cos(ang) * rOrbit, py, Math.sin(ang) * rOrbit);
					dummy.rotation.set(rDt * d.rx, rDt * d.ry, ang);
					dummy.scale.setScalar(d.scale * vis * blast);
					dummy.updateMatrix();
					this.orbitRockInst.setMatrixAt(i, dummy.matrix);
				}
				this.orbitRockInst.instanceMatrix.needsUpdate = true;
			}
			const feAlpha = this._smoothstep(8.25, 8.6, this.time) * (1 - this._smoothstep(11.5, 12.43, this.time)) * glow;
			this.featherEmberInst.visible = feAlpha > .01;
			if (this.featherEmberInst.visible) {
				this.featherEmberInst.material.uniforms.uAlpha.value = feAlpha;
				const feDt = Math.max(0, this.time - 8.25);
				for (let i = 0; i < this.featherEmberCount; i++) {
					const d = this.featherEmberData[i];
					const cyc = (feDt * d.speed + d.phase) % 1;
					const vis = Math.sin(cyc * Math.PI);
					const ang = d.baseAngle + feDt * d.spinRate;
					const r = d.radius * (.65 + currentPillarWidth * .45) + cyc * 10;
					const py = 1.5 + cyc * d.maxY;
					dummy.position.set(Math.cos(ang) * r, py, Math.sin(ang) * r);
					if (camQuat) dummy.quaternion.copy(camQuat);
					else dummy.rotation.set(0, 0, 0);
					dummy.rotateZ(d.tilt + Math.sin(feDt * 3 + d.phase * 6.28) * .35);
					dummy.scale.set(d.sx * vis * blast, d.sy * vis * blast, 1);
					dummy.updateMatrix();
					this.featherEmberInst.setMatrixAt(i, dummy.matrix);
				}
				this.featherEmberInst.instanceMatrix.needsUpdate = true;
			}
			let lightInt = 0;
			if (this.time < 2) lightInt = gather * 1;
			else if (this.time < 6.25) lightInt = 1 + this._smoothstep(2, 2.6, this.time) * 1.8 + this._smoothstep(2, 5.5, this.time) * 2.4;
			else if (this.time < 8.25) lightInt = 5.4 + Math.exp(-(this.time - 6.25) * 2.2) * 3.8;
			else lightInt = (Math.exp(-(this.time - 8.25) * .95) * 13 + 1.6) * (1 - this._smoothstep(10.95, 12.45, this.time));
			this.vfxLight.intensity = lightInt * glow;
			this.vfxLight.position.y = swordVisible ? Math.max(6, swordY + 12) : 18;
		}
		dispose() {
			this.root.removeFromParent();
			this.root.traverse((object) => {
				if (object.isInstancedMesh) object.dispose();
			});
			this._geometries.forEach((g) => g.dispose());
			this._materials.forEach((m) => m.dispose());
			this._textures.forEach((t) => t.dispose());
		}
	};
	function normalizeFireGodSwordOptions(options = {}) {
		return {
			...Object.fromEntries(Object.entries(palette).map(([key, value]) => [key, /^#[0-9a-f]{6}$/i.test(options[key] ?? "") ? options[key] : value])),
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			glowIntensity: finiteRange(options.glowIntensity, 0, 3, 1),
			turbulence: finiteRange(options.turbulence, 0, 3, 1),
			blastScale: finiteRange(options.blastScale, .5, 2, 1)
		};
	}
	function createFireGodSwordEffect(spec, options = {}) {
		const { duration, maxParticles } = FIRE_GOD_SWORD, lifecycle = {
			start: 2,
			end: 1,
			...spec.lifecycle
		};
		const group = new three.Group();
		group.name = spec.id;
		const localCamera = {
			position: new three.Vector3(70, 80, 140),
			quaternion: new three.Quaternion()
		};
		localCamera.quaternion.setFromRotationMatrix(new three.Matrix4().lookAt(localCamera.position, new three.Vector3(0, 44, 0), new three.Vector3(0, 1, 0)));
		const eye = new three.Vector3(), orientation = new three.Quaternion(), inverse = new three.Quaternion();
		let settings = normalize(options), elapsed = 0, cast = null, disposed = false;
		function normalize(values) {
			const normalized = normalizeFireGodSwordOptions(values);
			return {
				...normalized,
				color: normalized.flameColor,
				density: 1,
				detail: 1
			};
		}
		group.scale.setScalar(settings.size);
		function seek(seconds) {
			if (disposed || !Number.isFinite(seconds)) return;
			elapsed = three.MathUtils.clamp(seconds, 0, duration);
			group.visible = elapsed < duration;
			if (elapsed > 0 && elapsed < duration) cast ??= new FireGodSwordVFX(group, settings);
			if (elapsed < duration) cast?.setTime(elapsed, localCamera);
		}
		return {
			group,
			lifecycle,
			duration,
			maxParticles,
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
			seek,
			reset() {
				seek(0);
			},
			update(dt) {
				if (!this.finished && Number.isFinite(dt) && dt > 0) seek(elapsed + dt * settings.speed);
			},
			setOptions(partial = {}) {
				if (disposed) return;
				settings = normalize({
					...settings,
					...partial
				});
				group.scale.setScalar(settings.size);
				if (elapsed < duration) cast?.setConfig(settings, localCamera);
			},
			render(renderer, scene, camera) {
				if (!disposed && elapsed < duration) {
					const { position, quaternion } = localCamera;
					group.worldToLocal(camera.getWorldPosition(eye));
					group.getWorldQuaternion(inverse).invert();
					camera.getWorldQuaternion(orientation).premultiply(inverse);
					const turned = 1 - Math.abs(quaternion.dot(orientation)) > 1e-10;
					const yawChanged = Math.abs(Math.atan2(position.x, position.z) - Math.atan2(eye.x, eye.z)) > 1e-4;
					position.copy(eye);
					quaternion.copy(orientation);
					if (turned || yawChanged) cast?.setTime(elapsed, localCamera);
				}
				renderer.render(scene, camera);
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				group.visible = false;
				group.removeFromParent();
				cast?.dispose();
				cast = null;
			}
		};
	}

//#endregion
exports.FIRE_GOD_SWORD = FIRE_GOD_SWORD;
exports.createFireGodSwordEffect = createFireGodSwordEffect;
exports.normalizeFireGodSwordOptions = normalizeFireGodSwordOptions;
return exports;
}
