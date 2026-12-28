// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/rainbowBlackHole.js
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
	/** @param {unknown} value @param {string} fallback */
	function hexColor(value, fallback) {
		return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
	}

//#endregion
//#region src/effects/rainbow-black-hole-runtime.js
/**
	* RainbowBlackHoleVFX — Pure Standalone Three.js ES Module (Direction A: Cosmic Ultimate)
	* 18 distinct VFX layer types, shared procedural noise texture, Uint16 WebGL1-safe buffers:
	*  1. Event Horizon Core (pitch-black depth-occluding sphere with obsidian fresnel rim)
	*  2. Void Absorption Dark Aura (background-darkening gravity well veil)
	*  3. White-Hot Photon Ring & Level-2 Soft Outer Glow (Doppler-beamed rim + 3-tier soft falloff)
	*  4. Horizon Plasma Prominences (living magnetic plasma loops erupting off the horizon rim)
	*  5. Primary 3D Sculpted Accretion Disk (double-layered pitched 3D vortex with dark ink shear slits)
	*  6. Relativistic Einstein Bent Arches (3D upper & lower gravitationally bent light arches)
	*  7. Relativistic Polar Jet Cores (crossed 3-fin tapered beams firing along north/south poles)
	*  8. Polar Jet Helical Plasma Braids (6 counter-twisting 3D rainbow corkscrew strands)
	*  9. Polar Jet Mach Shock Discs (instanced supersonic energy collar rings racing outward)
	* 10. Inward-Spiraling Tidal Accretion Ribbons (42 3D logarithmic inward-pull brushstrokes heating toward core)
	* 11. Shattered Spacetime Crack Network (3D jagged dimensional fracture lines)
	* 12. Tidal-Torn Prismatic Crystal Shards (instanced tumbling & spaghettifying 3D crystals)
	* 13. Infalling Meteoric Light Filaments (instanced high-speed logarithmic spiral needles)
	* 14. Instant White-Hot Singularity Flash & Radiance Blades (zero-ramp Act 1B & Act 4 peak bursts)
	* 15. High-Speed Rotating Broken Energy Arcs (3D tilted incomplete arcs rotating & eroding outward)
	* 16. Prismatic Dispersion Caustic Fans (rainbow diffraction ray fans behind accretion wings)
	* 17. Jewel Diamond Star Flares (hierarchical L/M/S chromatic anamorphic 4/8-point flares)
	* 18. Singularity Rift Implosion & Supernova Stardust Aftermath (Act 1A pinch + Act 4 decelerating embers)
	* Plus LocalGravitationalLensingShader (dynamic 4-act spacetime bending & chromatic shockwave pass).
	*/
	const RAINBOW_BLACK_HOLE = Object.freeze({
		duration: 10,
		start: .56,
		end: 1.26,
		finale: 8.74,
		color: "#ffca28",
		seed: 91211
	});
	/**
	* LocalGravitationalLensingShader — Dynamic 4-Act Relativistic Spacetime Distortion
	* - Act 1A: inward suction pinch around the forming dimensional rift
	* - Act 1B / Tidal Pulses / Act 4: expanding prismatic relativistic shockwave ripple
	* - Act 2–3: smooth Einstein radial bending + frame-dragging swirl + crisp RGB dispersion
	*/
	const LocalGravitationalLensingShader = {
		uniforms: {
			tDiffuse: { value: null },
			uCenter: { value: new three.Vector2(.5, .5) },
			uAspect: { value: 16 / 9 },
			uHorizonRadius: { value: .075 },
			uWarpRadius: { value: 2.65 },
			uTime: { value: 0 },
			uWarpStrength: { value: .95 },
			uChromaticStrength: { value: .45 },
			uOverdrive: { value: 0 },
			uIgnite: { value: 1 },
			uPinch: { value: 0 },
			uShockWave: { value: 0 },
			uShockRadius: { value: 0 },
			uColorCyan: { value: new three.Color("#00e5ff") },
			uColorMagenta: { value: new three.Color("#ff0099") },
			uColorGold: { value: new three.Color("#ffca28") }
		},
		vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
		fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform float uAspect;
    uniform float uHorizonRadius;
    uniform float uWarpRadius;
    uniform float uTime;
    uniform float uWarpStrength;
    uniform float uChromaticStrength;
    uniform float uOverdrive;
    uniform float uIgnite;
    uniform float uPinch;
    uniform float uShockWave;
    uniform float uShockRadius;
    uniform vec3 uColorCyan;
    uniform vec3 uColorMagenta;
    uniform vec3 uColorGold;
    varying vec2 vUv;

    void main() {
      vec2 delta = vUv - uCenter;
      vec2 aspectDelta = vec2(delta.x * uAspect, delta.y);
      float dist = length(aspectDelta);
      float R = max(uHorizonRadius, 0.022);
      float wellMaxR = R * max(uWarpRadius, 1.25);
      float shockOuterR = max(wellMaxR, R * (uShockRadius + 1.15));

      bool hasWell = ((uIgnite > 0.001 && dist > R * 0.92) || (uPinch > 0.001 && dist > R * 0.16)) && dist < wellMaxR;
      bool hasShock = uShockWave > 0.002 && dist < shockOuterR && dist > R * 0.18;

      if (uWarpStrength <= 0.001 || (!hasWell && !hasShock)) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

      vec2 dir = dist > 1e-5 ? (aspectDelta / dist) : vec2(1.0, 0.0);
      vec2 warpedAspect = aspectDelta;
      float dispMask = 0.0;
      float rimGlint = 0.0;

      // 1. Steady + Collapse Gravitational Well (Einstein radial bend + Kerr frame dragging)
      if (hasWell) {
        float innerEnv = smoothstep(R * 0.96, R * 1.28, dist);
        float outerEnv = 1.0 - smoothstep(R * 1.32, wellMaxR, dist);
        float localMask = innerEnv * outerEnv * outerEnv * uIgnite;
        float normR = clamp((dist - R) / max(wellMaxR - R, 0.01), 0.0, 1.0);

        float pull = uWarpStrength * (1.0 + 0.52 * uOverdrive) * 0.088 * pow(1.0 - normR, 1.55) * localMask;
        float swirlAng = uWarpStrength * (0.14 + 0.12 * uOverdrive) * pow(1.0 - normR, 1.75) * localMask;
        float cs = cos(swirlAng);
        float sn = sin(swirlAng);
        vec2 twisted = vec2(
          aspectDelta.x * cs - aspectDelta.y * sn,
          aspectDelta.x * sn + aspectDelta.y * cs
        );

        // Act 1A inward vacuum compression pinch
        float pinchEnv = smoothstep(R * 0.18, R * 0.95, dist) * (1.0 - smoothstep(R * 0.95, wellMaxR * 0.95, dist));
        float pinchPull = -uPinch * uWarpStrength * 0.075 * pinchEnv;

        warpedAspect = twisted + dir * (pull + pinchPull);
        dispMask = max(dispMask, localMask * (1.0 + 0.65 * uOverdrive) + pinchEnv * uPinch * 0.85);
      }

      // 2. Dynamic Expanding Relativistic Shockwave Ripple (Act 1B rupture, tidal pulses, Act 4 supernova)
      if (hasShock) {
        float sRad = R * uShockRadius;
        float bandW = max(R * 0.78, 0.052);
        float dShock = (dist - sRad) / bandW;
        float ring = exp(-dShock * dShock * 1.45) * uShockWave;
        float wavePush = ring * uWarpStrength * 0.048;
        warpedAspect += dir * wavePush;
        dispMask = max(dispMask, ring * 1.85);
        rimGlint = ring;
      }

      vec2 baseUv = uCenter + vec2(warpedAspect.x / uAspect, warpedAspect.y);
      float caMag = uChromaticStrength * 0.0052 * dispMask;
      vec2 caOff = vec2(dir.x / uAspect, dir.y) * caMag;

      float rCh = texture2D(tDiffuse, clamp(baseUv + caOff, 0.001, 0.999)).r;
      float gCh = texture2D(tDiffuse, clamp(baseUv, 0.001, 0.999)).g;
      float bCh = texture2D(tDiffuse, clamp(baseUv - caOff, 0.001, 0.999)).b;
      vec3 col = vec3(rCh, gCh, bCh);

      if (rimGlint > 0.004) {
        float angle = atan(aspectDelta.y, aspectDelta.x);
        vec3 prism = mix(uColorCyan, uColorMagenta, 0.5 + 0.5 * sin(angle * 3.0 + uTime * 5.2));
        prism = mix(prism, uColorGold, 0.32 * (0.5 + 0.5 * cos(angle * 5.0 - uTime * 3.8)));
        col += prism * rimGlint * 0.24 * uWarpStrength;
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `
	};
	/**
	* RainbowBlackHoleVFX — 18-Layer Cosmic Ultimate Rainbow Black Hole (Direction A)
	*/
	var RainbowBlackHoleVFX = class RainbowBlackHoleVFX {
		constructor(options = {}) {
			this.group = new three.Group();
			this.group.name = "RainbowBlackHoleVFX";
			this.duration = options.duration ?? 10;
			this.time = 3.5;
			this.quality = options.quality ?? "high";
			this.params = {
				speed: options.speed ?? 1,
				tiltDeg: options.tiltDeg ?? 32,
				coreScale: options.coreScale ?? 1,
				jetIntensity: options.jetIntensity ?? 1,
				ribbonIntensity: options.ribbonIntensity ?? 1.1,
				splashIntensity: options.splashIntensity ?? 1.1,
				flareIntensity: options.flareIntensity ?? 1.2,
				finaleIntensity: options.finaleIntensity ?? 1,
				warpStrength: options.warpStrength ?? .95,
				warpRadius: options.warpRadius ?? 2.25,
				chromaticStrength: options.chromaticStrength ?? .45,
				colors: {
					gold: new three.Color(options.colors?.gold ?? "#ffca28"),
					magenta: new three.Color(options.colors?.magenta ?? "#ff0099"),
					cyan: new three.Color(options.colors?.cyan ?? "#00e5ff"),
					lime: new three.Color(options.colors?.lime ?? "#a2ff00"),
					violet: new three.Color(options.colors?.violet ?? "#5c12ff"),
					orange: new three.Color(options.colors?.orange ?? "#ff5500")
				}
			};
			this._disposables = [];
			this._shaderMaterials = [];
			this._tmpVec3 = new three.Vector3();
			this._tmpVec3B = new three.Vector3();
			this._tmpScale = new three.Vector3(1, 1, 1);
			this._tmpCamDir = new three.Vector3();
			this._tmpLocalCam = new three.Vector3();
			this._tmpQuat = new three.Quaternion();
			this._tmpInvQuat = new three.Quaternion();
			this._tmpTiltedInvQuat = new three.Quaternion();
			this._lastEinsteinAzimuth = 0;
			this._brushTex = RainbowBlackHoleVFX._acquireSharedBrushTexture();
			this.tiltedGroup = new three.Group();
			this.tiltedGroup.rotation.order = "ZYX";
			this.tiltedGroup.rotation.x = .27;
			this.tiltedGroup.rotation.z = three.MathUtils.degToRad(this.params.tiltDeg);
			this.group.add(this.tiltedGroup);
			this.einsteinGroup = new three.Group();
			this.tiltedGroup.add(this.einsteinGroup);
			this.coreGroup = new three.Group();
			this.group.add(this.coreGroup);
			this._buildEventHorizonCore();
			this._buildVoidAbsorptionAura();
			this._buildPhotonRingAndGlow();
			this._buildHorizonProminences();
			this._buildPrimary3DAccretionDisk();
			this._buildRelativisticEinsteinArches();
			this._buildPolarJetCores();
			this._buildPolarJetHelices();
			this._buildPolarJetMachRings();
			this._buildInwardTidalRibbons();
			this._buildSpacetimeCracks();
			this._buildPrismaticCrystalShards();
			this._buildInfallingFilaments();
			this._buildInstantWhiteHotFlash();
			this._buildRotatingBrokenArcs();
			this._buildRainbowPrismFan();
			this._buildJewelStarFlares();
			this._buildSingularityRiftAndNova();
			this._buildSupernovaStardust();
		}
		_track(res) {
			this._disposables.push(res);
			return res;
		}
		_regMat(mat) {
			this._track(mat);
			if (mat.uniforms) this._shaderMaterials.push(mat);
			return mat;
		}
		static _acquireSharedBrushTexture() {
			if (!RainbowBlackHoleVFX._sharedBrushTex) {
				RainbowBlackHoleVFX._sharedBrushTex = RainbowBlackHoleVFX._createPainterlyNoiseTexture(256, 256);
				RainbowBlackHoleVFX._sharedBrushRefCount = 0;
			}
			RainbowBlackHoleVFX._sharedBrushRefCount++;
			return RainbowBlackHoleVFX._sharedBrushTex;
		}
		static _releaseSharedBrushTexture() {
			if (RainbowBlackHoleVFX._sharedBrushRefCount > 0) {
				RainbowBlackHoleVFX._sharedBrushRefCount--;
				if (RainbowBlackHoleVFX._sharedBrushRefCount === 0 && RainbowBlackHoleVFX._sharedBrushTex) {
					RainbowBlackHoleVFX._sharedBrushTex.dispose();
					RainbowBlackHoleVFX._sharedBrushTex = null;
				}
			}
		}
		static _createPainterlyNoiseTexture(w, h) {
			const data = new Uint8Array(w * h * 4);
			const hash2 = (ix, iy, px, py, seed) => {
				const x = (ix % px + px) % px;
				const y = (iy % py + py) % py;
				let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
				n = (n ^ n >>> 13) >>> 0;
				n = Math.imul(n, 1274126177) >>> 0;
				return ((n ^ n >>> 16) >>> 0) * 23283064365386963e-26;
			};
			const vnoise = (u, v, px, py, seed) => {
				const gx = u * px, gy = v * py;
				const ix = gx | 0, iy = gy | 0;
				const fx = gx - ix, fy = gy - iy;
				const ux = fx * fx * (3 - 2 * fx);
				const uy = fy * fy * (3 - 2 * fy);
				const a = hash2(ix, iy, px, py, seed);
				const b = hash2(ix + 1, iy, px, py, seed);
				const c = hash2(ix, iy + 1, px, py, seed);
				const d = hash2(ix + 1, iy + 1, px, py, seed);
				return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
			};
			const fbm = (u, v, px, py, seed) => {
				let val = 0, amp = .52, m = 1;
				for (let o = 0; o < 4; o++) {
					val += amp * vnoise(u, v, px * m, py * m, seed + o * 17);
					m <<= 1;
					amp *= .5;
				}
				return val;
			};
			for (let y = 0; y < h; y++) {
				const v = y / h;
				for (let x = 0; x < w; x++) {
					const u = x / w;
					const r = fbm(u, v, 4, 24, 13);
					const g = fbm(u, v, 10, 40, 79);
					const b = fbm(u, v, 8, 8, 194);
					const aRaw = Math.abs(fbm(u, v, 6, 18, 311) * 2 - 1);
					const a = Math.pow(1 - aRaw, 1.55);
					const idx = (y * w + x) * 4;
					data[idx] = r >= 1 ? 255 : r <= 0 ? 0 : r * 255 | 0;
					data[idx + 1] = g >= 1 ? 255 : g <= 0 ? 0 : g * 255 | 0;
					data[idx + 2] = b >= 1 ? 255 : b <= 0 ? 0 : b * 255 | 0;
					data[idx + 3] = a >= 1 ? 255 : a <= 0 ? 0 : a * 255 | 0;
				}
			}
			const tex = new three.DataTexture(data, w, h, three.RGBAFormat);
			tex.wrapS = three.RepeatWrapping;
			tex.wrapT = three.RepeatWrapping;
			tex.minFilter = three.LinearMipmapLinearFilter;
			tex.magFilter = three.LinearFilter;
			tex.generateMipmaps = true;
			tex.needsUpdate = true;
			return tex;
		}
		_buildEventHorizonCore() {
			const geo = this._track(new three.SphereGeometry(1.36, 44, 30));
			const mat = this._regMat(new three.ShaderMaterial({
				side: three.FrontSide,
				depthWrite: true,
				depthTest: true,
				uniforms: {
					uOverdrive: { value: 0 },
					uColViolet: { value: this.params.colors.violet },
					uColGold: { value: this.params.colors.gold }
				},
				vertexShader: `
        varying vec3 vViewNormal;
        varying vec3 vViewPos;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vViewNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform float uOverdrive;
        uniform vec3 uColViolet;
        uniform vec3 uColGold;
        varying vec3 vViewNormal;
        varying vec3 vViewPos;
        void main() {
          float ndv = clamp(dot(normalize(vViewNormal), normalize(vViewPos)), 0.0, 1.0);
          float rim = pow(1.0 - ndv, 7.5);
          // Pitch-black center with razor gravitational horizon edge sheen
          vec3 edgeCol = mix(uColViolet * 0.25, uColGold * 0.55, smoothstep(0.55, 0.98, rim));
          gl_FragColor = vec4(edgeCol * rim * (0.35 + 0.55 * uOverdrive), 1.0);
        }
      `
			}));
			this.coreMesh = new three.Mesh(geo, mat);
			this.coreMesh.renderOrder = 10;
			this.coreGroup.add(this.coreMesh);
		}
		_buildVoidAbsorptionAura() {
			const geo = this._track(new three.PlaneGeometry(13, 13, 1, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uIgnite: { value: 1 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uBrush: { value: this._brushTex },
					uColViolet: { value: this.params.colors.violet }
				},
				vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uIgnite;
        uniform float uCollapse;
        uniform float uPulse;
        uniform sampler2D uBrush;
        uniform vec3 uColViolet;
        varying vec2 vLocal;
        void main() {
          float r = length(vLocal);
          if (r > 6.4 || uIgnite < 0.01) discard;
          float ang = atan(vLocal.y, vLocal.x);
          float u = fract(ang / 6.2831853 + 0.5);
          float logR = log(max(r, 0.4));
          float swirl = texture2D(uBrush, vec2(fract(u * 2.0 + logR * 0.45 - uTime * 0.42), fract(r * 0.14 + uTime * 0.25))).r;
          float outerR = (5.4 + 0.65 * swirl + 0.45 * uPulse) * (1.0 - 0.55 * uCollapse);
          float halo = (1.0 - smoothstep(1.36, outerR, r)) * smoothstep(1.05, 1.42, r);
          float tendril = smoothstep(0.28, 0.85, swirl) * (1.0 - smoothstep(2.2, outerR, r));
          float alpha = clamp((halo * 0.72 + tendril * 0.28) * uIgnite * (1.0 - smoothstep(0.75, 0.99, uCollapse)), 0.0, 0.82);
          if (alpha < 0.01) discard;
          vec3 voidCol = mix(vec3(0.010, 0.003, 0.028), uColViolet * 0.08, smoothstep(1.6, 4.4, r));
          gl_FragColor = vec4(voidCol, alpha);
        }
      `
			}));
			this.voidAuraMesh = new three.Mesh(geo, mat);
			this.voidAuraMesh.renderOrder = 4;
			this.coreGroup.add(this.voidAuraMesh);
		}
		_buildPhotonRingAndGlow() {
			const geo = this._track(new three.PlaneGeometry(11.6, 11.6, 1, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uIgnite: { value: 1 },
					uOverdrive: { value: 0 },
					uPulse: { value: 0 },
					uFlareIntensity: { value: this.params.flareIntensity },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColOrange: { value: this.params.colors.orange },
					uColMagenta: { value: this.params.colors.magenta },
					uColCyan: { value: this.params.colors.cyan }
				},
				vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uIgnite;
        uniform float uOverdrive;
        uniform float uPulse;
        uniform float uFlareIntensity;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColOrange;
        uniform vec3 uColMagenta;
        uniform vec3 uColCyan;
        varying vec2 vLocal;
        void main() {
          float r = length(vLocal);
          if (r < 1.30 || r > 5.75 || uIgnite < 0.01) discard;
          float ang = atan(vLocal.y, vLocal.x);
          float u = fract(ang / 6.2831853 + 0.5);

          // Kerr Doppler relativistic beaming: brighter on approaching lower-left quadrant
          float doppler = 0.86 + 0.34 * cos(ang + 2.35);
          float shimmer = 0.88 + 0.16 * sin(ang * 3.0 + uTime * 7.2) + 0.10 * cos(ang * 7.0 - uTime * 11.4);
          float nSoft = texture2D(uBrush, vec2(fract(u * 2.0 - uTime * 0.45), clamp((r - 1.36) * 0.22, 0.0, 1.0))).b;

          float innerCut = smoothstep(1.315, 1.365, r);
          float outerCut = 1.0 - smoothstep(4.2, 5.72, r);
          float dr = max(r - 1.385, 0.0);

          // Tier 1: Razor incandescent white-hot event-horizon photon hairline
          float hairline = exp(-pow((r - 1.395) / 0.032, 2.0)) * 1.55 * shimmer;
          // Tier 2: Warm-gold inner molten corona
          float tightGlow = exp(-dr * 3.6) * (0.78 + 0.22 * nSoft) * innerCut;
          // Tier 3: Level-2 calibrated wide smooth outer prismatic bloom
          float midGlow = exp(-dr * 1.38) * 0.38 * innerCut;
          float wideGlow = exp(-dr * 0.62) * 0.165 * innerCut * outerCut;

          vec3 whiteHot = vec3(1.0, 0.97, 0.89);
          vec3 warmMid = mix(uColGold, uColOrange, smoothstep(0.08, 0.82, dr));
          vec3 prismOuter = mix(uColMagenta, uColCyan, 0.5 + 0.5 * sin(ang * 2.0 - uTime * 1.4 + dr * 0.65));
          prismOuter = mix(warmMid, prismOuter, smoothstep(0.40, 2.10, dr));

          vec3 col = whiteHot * hairline
                   + mix(whiteHot, warmMid, 0.50) * tightGlow
                   + prismOuter * (midGlow + wideGlow);

          float energy = doppler * (1.0 + 0.38 * uOverdrive + 0.42 * uPulse) * clamp(uFlareIntensity * 0.90, 0.0, 2.0) * uIgnite;
          float alpha = clamp((hairline + tightGlow + midGlow + wideGlow) * energy, 0.0, 1.0);
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(col * energy, alpha);
        }
      `
			}));
			this.photonRing = new three.Mesh(geo, mat);
			this.photonRing.renderOrder = 12;
			this.coreGroup.add(this.photonRing);
		}
		_buildHorizonProminences() {
			const geo = this._track(new three.RingGeometry(1.34, 2.75, 72, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteHalo: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColOrange: { value: this.params.colors.orange },
					uColMagenta: { value: this.params.colors.magenta },
					uColCyan: { value: this.params.colors.cyan }
				},
				vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteHalo;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColOrange;
        uniform vec3 uColMagenta;
        uniform vec3 uColCyan;
        varying vec2 vLocal;
        void main() {
          if (uIgniteHalo < 0.01) discard;
          float r = length(vLocal);
          float ang = atan(vLocal.y, vLocal.x);
          float u = fract(ang / 6.2831853 + 0.5);
          float dr = r - 1.36;
          if (dr < 0.0) discard;

          float pt = uPhaseTime;
          float swirl = dr * 0.42;
          float n1 = texture2D(uBrush, vec2(fract(u * 3.0 - pt * 0.92 + swirl), clamp(dr * 0.72, 0.0, 1.0))).r;
          float ridge = texture2D(uBrush, vec2(fract(u * 5.0 + pt * 1.25 - swirl * 1.4), clamp(dr * 0.95 - pt * 0.4, 0.0, 1.0))).a;

          float reach = (0.48 + 0.52 * ridge + 0.28 * sin(ang * 4.0 + pt * 5.0) * 0.5)
                      * (1.0 + 0.45 * uOverdrive + 0.35 * uPulse) * (1.0 - 0.62 * uCollapse);
          float t = clamp(dr / max(reach, 0.16), 0.0, 1.0);
          float tongue = smoothstep(0.32 + t * 0.48, 0.72 + t * 0.20, ridge * 0.68 + n1 * 0.52);
          float env = smoothstep(0.0, 0.08, dr) * (1.0 - smoothstep(0.55, 1.0, t));

          vec3 col = mix(vec3(1.0, 0.96, 0.78), uColGold * 1.15, smoothstep(0.05, 0.30, t));
          col = mix(col, uColOrange * 1.15, smoothstep(0.28, 0.58, t));
          col = mix(col, mix(uColMagenta, uColCyan, smoothstep(0.45, 0.92, ridge)), smoothstep(0.54, 0.92, t));

          float alpha = tongue * env * 0.88 * uIgniteHalo * (1.0 - smoothstep(0.84, 1.0, uCollapse));
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(col * (1.05 + 0.45 * uOverdrive + 0.35 * uPulse + 0.30 * uCollapse), clamp(alpha, 0.0, 0.95));
        }
      `
			}));
			this.prominencesMesh = new three.Mesh(geo, mat);
			this.prominencesMesh.renderOrder = 13;
			this.coreGroup.add(this.prominencesMesh);
		}
		_buildPrimary3DAccretionDisk() {
			const segs = this.quality === "low" ? 60 : 96;
			const rings = 28, rIn = 1.54;
			const pos = [], uvs = [], idx = [];
			for (let r = 0; r <= rings; r++) {
				const v = r / rings;
				const rad = rIn + Math.pow(v, 1.16) * 5.41;
				const funnelY = -Math.exp(-v * 5.2) * .06;
				for (let s = 0; s <= segs; s++) {
					const u = s / segs;
					const ang = u * Math.PI * 2;
					const warp = (Math.sin(ang * 2 + v * 3.6) * .08 + Math.cos(ang * 3 - v * 3) * .04) * three.MathUtils.smoothstep(v, .22, .72);
					pos.push(Math.cos(ang) * rad, funnelY + warp, Math.sin(ang) * rad);
					uvs.push(u, v);
				}
			}
			const stride = segs + 1;
			for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
				const a = r * stride + s, b = a + 1, c = a + stride, d = c + 1;
				idx.push(a, c, b, b, c, d);
			}
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
			geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
			geo.setIndex(new three.BufferAttribute(new Uint16Array(idx), 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteDisk: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uRibbonIntensity: { value: this.params.ribbonIntensity },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColOrange: { value: this.params.colors.orange },
					uColMagenta: { value: this.params.colors.magenta },
					uColViolet: { value: this.params.colors.violet },
					uColCyan: { value: this.params.colors.cyan },
					uColLime: { value: this.params.colors.lime }
				},
				vertexShader: `
        uniform float uTime;
        uniform float uCollapse;
        varying vec2 vUv;
        varying float vFrontness;
        void main() {
          vUv = uv;
          vec3 p = position;
          float shrink = 1.0 - 0.78 * uCollapse;
          p.xz *= shrink;
          p.y *= (1.0 - 0.55 * uCollapse);
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          vec3 mvOrigin = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vFrontness = clamp((mvPos.z - mvOrigin.z) * 0.42, -1.0, 1.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteDisk;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform float uRibbonIntensity;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColOrange;
        uniform vec3 uColMagenta;
        uniform vec3 uColViolet;
        uniform vec3 uColCyan;
        uniform vec3 uColLime;
        varying vec2 vUv;
        varying float vFrontness;

        void main() {
          if (uIgniteDisk < 0.01 || uCollapse > 0.995) discard;
          float v = vUv.y;
          float maxReach = mix(0.08, 1.0, smoothstep(0.0, 0.95, uIgniteDisk)) * (1.0 - 0.42 * uCollapse);
          if (v > maxReach) discard;

          // Monotonic integrated phase time: accelerates smoothly into collapse with zero jitter or reversal!
          float logV = log(v + 0.14);
          float pt = uPhaseTime;
          float inwardAdv = pt * 0.28;
          float sp1 = fract(vUv.x * 2.0 - logV * 0.62 - pt * 0.78);
          float sp2 = fract(vUv.x * 4.0 - logV * 1.05 - pt * 1.04);
          float sp3 = fract(vUv.x * 3.0 - logV * 0.82 - pt * 0.72);

          float f1 = texture2D(uBrush, vec2(sp1, fract(v * 1.25 + inwardAdv))).r;
          float f2 = texture2D(uBrush, vec2(sp2, fract(v * 1.95 + inwardAdv * 1.35))).g;
          float ridge = texture2D(uBrush, vec2(sp3, fract(v * 1.65 + inwardAdv * 1.1))).a;

          float arms = 0.56 + 0.44 * sin((vUv.x * 3.0 - logV * 0.85) * 6.2831853 - pt * 2.5);
          float plasmaField = f1 * 0.48 + f2 * 0.28 + ridge * 0.46;
          float cutout = smoothstep(0.20 + v * 0.38, 0.56 + v * 0.22, plasmaField);
          float innerCoreBand = smoothstep(0.02, 0.14, v) * (1.0 - smoothstep(0.14, 0.30, v));
          float innerFade = smoothstep(0.0, 0.18, v);
          float outerFade = 1.0 - smoothstep(maxReach * 0.44, maxReach, v);

          // Crisp temperature-ordered rainbow accretion spectrum
          vec3 whiteHot = vec3(1.0, 0.97, 0.85);
          vec3 col = mix(whiteHot, uColGold * 1.22, smoothstep(0.02, 0.16, v));
          col = mix(col, uColOrange * 1.18, smoothstep(0.14, 0.34, v));
          col = mix(col, uColMagenta * 1.18, smoothstep(0.32, 0.54, v));
          col = mix(col, uColViolet * 1.15, smoothstep(0.50, 0.72, v));
          col = mix(col, uColCyan * 1.24, smoothstep(0.66, 0.88, v));
          float limeTip = smoothstep(0.70, 0.96, v) * smoothstep(0.54, 0.84, ridge);
          col = mix(col, uColLime * 1.18, limeTip * 0.75);

          float hotVein = smoothstep(0.64, 0.86, ridge) * (1.0 - smoothstep(0.20, 0.72, v));
          col = mix(col, whiteHot, hotVein * 0.82);

          // Sculpted cosmic ink grooves for crisp anime material layering
          float inkSlit = smoothstep(0.70, 0.90, 1.0 - f2) * smoothstep(0.14, 0.32, v) * (1.0 - smoothstep(0.78, 0.96, v));
          col = mix(col, vec3(0.018, 0.006, 0.048), inkSlit * 0.88);

          float pulseWave = exp(-pow(fract(v - pt * 0.55) - 0.5, 2.0) * 18.0) * uPulse;
          float evapFront = smoothstep(maxReach - 0.22, maxReach, v) * uCollapse;
          col += whiteHot * (pulseWave * 0.58 + evapFront * 0.95 + uCollapse * 0.35);

          float doppler = 0.86 + 0.30 * sin(vUv.x * 6.2831853 + 0.9);
          float bridgeBoost = mix(0.86, 1.32, smoothstep(-0.15, 0.55, vFrontness));

          float ribNorm = uRibbonIntensity / 1.1;
          float alpha = innerFade * outerFade * max(cutout * (0.50 + 0.50 * arms), innerCoreBand * 0.96)
                      * uIgniteDisk * (1.0 - smoothstep(0.88, 1.0, uCollapse))
                      * clamp(ribNorm * 0.99, 0.0, 1.15);
          alpha *= (1.0 - inkSlit * 0.26);
          if (alpha < 0.02) discard;

          float ribLum = mix(0.45, 1.55, clamp(ribNorm * 0.5, 0.0, 1.0));
          float lum = doppler * bridgeBoost * (1.10 + 0.38 * uOverdrive + 0.32 * uPulse + 0.45 * uCollapse) * ribLum * (1.0 - inkSlit * 0.55);
          gl_FragColor = vec4(col * lum, clamp(alpha, 0.0, 0.97));
        }
      `
			}));
			this.accretionDisk = new three.Mesh(geo, mat);
			this.accretionDisk.renderOrder = 16;
			this.tiltedGroup.add(this.accretionDisk);
		}
		_buildRelativisticEinsteinArches() {
			const buildArch = (signY, rInner, widthScale, zCurve) => {
				const segsU = 40, segsV = 6;
				const pos = [], uvs = [], signs = [], idx = [];
				for (let i = 0; i <= segsU; i++) {
					const u = i / segsU;
					const ang = (u - .5) * Math.PI * 1.18;
					const crestFactor = Math.cos(ang * .82);
					for (let j = 0; j <= segsV; j++) {
						const v = j / segsV;
						const r = rInner + Math.pow(v, 1.15) * widthScale * (.58 + .42 * crestFactor);
						const x = Math.sin(ang) * r * 1.08;
						const y = Math.cos(ang * .9) * r * signY;
						const z = -Math.cos(ang) * (zCurve + v * .65);
						pos.push(x, y, z);
						uvs.push(u, v);
						signs.push(signY);
					}
				}
				const stride = 7;
				for (let i = 0; i < segsU; i++) for (let j = 0; j < segsV; j++) {
					const a = i * stride + j, b = a + 1, c = a + stride, d = c + 1;
					idx.push(a, b, c, b, d, c);
				}
				return {
					pos,
					uvs,
					signs,
					idx
				};
			};
			const parts = [buildArch(1, 1.4, 2.65, .62), buildArch(-1, 1.38, 1.92, .5)];
			const totalV = parts.reduce((n, p) => n + p.pos.length / 3, 0);
			const totalI = parts.reduce((n, p) => n + p.idx.length, 0);
			const pos = new Float32Array(totalV * 3);
			const uv = new Float32Array(totalV * 2);
			const aSign = new Float32Array(totalV);
			const idx = new Uint16Array(totalI);
			let vOff = 0, iOff = 0;
			for (const p of parts) {
				pos.set(p.pos, vOff * 3);
				uv.set(p.uvs, vOff * 2);
				aSign.set(p.signs, vOff);
				for (let k = 0; k < p.idx.length; k++) idx[iOff + k] = p.idx[k] + vOff;
				vOff += p.pos.length / 3;
				iOff += p.idx.length;
			}
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.BufferAttribute(pos, 3));
			geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
			geo.setAttribute("aSign", new three.BufferAttribute(aSign, 1));
			geo.setIndex(new three.BufferAttribute(idx, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteHalo: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uPoleFade: { value: 1 },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColOrange: { value: this.params.colors.orange },
					uColMagenta: { value: this.params.colors.magenta },
					uColCyan: { value: this.params.colors.cyan },
					uColViolet: { value: this.params.colors.violet }
				},
				vertexShader: `
        attribute float aSign;
        uniform float uCollapse;
        varying vec2 vUv;
        varying float vSign;
        void main() {
          vUv = uv;
          vSign = aSign;
          vec3 p = position * (1.0 - 0.72 * uCollapse);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteHalo;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform float uPoleFade;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColOrange;
        uniform vec3 uColMagenta;
        uniform vec3 uColCyan;
        uniform vec3 uColViolet;
        varying vec2 vUv;
        varying float vSign;
        void main() {
          if (uIgniteHalo < 0.01 || uPoleFade < 0.02) discard;
          float endFade = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
          float innerCore = exp(-vUv.y * 8.5);
          float radFade = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.32, 1.0, vUv.y));

          float flow1 = texture2D(uBrush, vec2(fract(vUv.x * 2.5 - uPhaseTime * 1.25 * vSign), vUv.y * 1.4)).r;
          float flow2 = texture2D(uBrush, vec2(fract(vUv.x * 5.0 - uPhaseTime * 1.85 * vSign), vUv.y * 2.2)).a;

          vec3 col = mix(vec3(1.0, 0.97, 0.85), uColGold * 1.15, smoothstep(0.04, 0.24, vUv.y));
          col = mix(col, uColOrange * 1.15, smoothstep(0.20, 0.48, vUv.y));
          col = mix(col, uColMagenta * 1.18, smoothstep(0.42, 0.72, vUv.y));
          col = mix(col, mix(uColViolet, uColCyan, flow2), smoothstep(0.68, 0.98, vUv.y));

          float archWeight = vSign > 0.0 ? 1.08 : 0.88;
          float body = (innerCore * 1.15 + radFade * (0.34 + 0.72 * flow1) * (0.50 + 0.55 * flow2));
          float alpha = endFade * body * archWeight * (0.86 + 0.38 * uOverdrive + 0.42 * uPulse)
                      * uIgniteHalo * uPoleFade * (1.0 - smoothstep(0.84, 1.0, uCollapse));
          if (alpha < 0.012) discard;
          gl_FragColor = vec4(col * (1.24 + 0.35 * uOverdrive + 0.38 * uPulse + 0.35 * uCollapse), clamp(alpha, 0.0, 0.96));
        }
      `
			}));
			this.bentArchesMesh = new three.Mesh(geo, mat);
			this.bentArchesMesh.renderOrder = 15;
			this.einsteinGroup.add(this.bentArchesMesh);
		}
		_buildPolarJetCores() {
			const buildFin = (signY, angleY) => {
				const segsY = 20, segsX = 2;
				const pos = [], uvs = [], signs = [], idx = [];
				const c = Math.cos(angleY), s = Math.sin(angleY), yMin = 1.32;
				for (let i = 0; i <= segsY; i++) {
					const v = i / segsY;
					const y = (yMin + Math.pow(v, 1.06) * 8.129999999999999) * signY;
					const halfW = .14 + .62 * Math.sin(Math.pow(v, .55) * Math.PI) * (1 - .34 * v);
					for (let j = 0; j <= segsX; j++) {
						const u = j / segsX;
						const x0 = (u - .5) * 2 * halfW;
						pos.push(x0 * c, y, x0 * s);
						uvs.push(u, v);
						signs.push(signY);
					}
				}
				const stride = 3;
				for (let i = 0; i < segsY; i++) for (let j = 0; j < segsX; j++) {
					const a = i * stride + j, b = a + 1, c0 = a + stride, d = c0 + 1;
					idx.push(a, b, c0, b, d, c0);
				}
				return {
					pos,
					uvs,
					signs,
					idx
				};
			};
			const parts = [];
			for (const signY of [1, -1]) for (let k = 0; k < 3; k++) parts.push(buildFin(signY, k * Math.PI / 3));
			const totalV = parts.reduce((n, p) => n + p.pos.length / 3, 0);
			const totalI = parts.reduce((n, p) => n + p.idx.length, 0);
			const pos = new Float32Array(totalV * 3);
			const uv = new Float32Array(totalV * 2);
			const aSign = new Float32Array(totalV);
			const idx = new Uint16Array(totalI);
			let vOff = 0, iOff = 0;
			for (const p of parts) {
				pos.set(p.pos, vOff * 3);
				uv.set(p.uvs, vOff * 2);
				aSign.set(p.signs, vOff);
				for (let k = 0; k < p.idx.length; k++) idx[iOff + k] = p.idx[k] + vOff;
				vOff += p.pos.length / 3;
				iOff += p.idx.length;
			}
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.BufferAttribute(pos, 3));
			geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
			geo.setAttribute("aSign", new three.BufferAttribute(aSign, 1));
			geo.setIndex(new three.BufferAttribute(idx, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteJet: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uJetIntensity: { value: this.params.jetIntensity },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColViolet: { value: this.params.colors.violet }
				},
				vertexShader: `
        attribute float aSign;
        uniform float uIgniteJet;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        varying vec2 vUv;
        varying float vSign;
        void main() {
          vUv = uv;
          vSign = aSign;
          vec3 p = position;
          // Rapid lance-like extension on Act 1B rupture & accelerating inward retraction in Act 3
          float extend = smoothstep(0.0, 1.0, uIgniteJet) * (1.0 - 0.88 * uCollapse);
          float nozzle = 1.32 * aSign * (1.0 - 0.65 * uCollapse);
          p.y = nozzle + (p.y - 1.32 * aSign) * extend;
          float radialScale = (0.85 + 0.35 * uOverdrive + 0.28 * uPulse) * (1.0 - 0.55 * uCollapse);
          p.xz *= radialScale;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteJet;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform float uJetIntensity;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColViolet;
        varying vec2 vUv;
        varying float vSign;
        void main() {
          if (uIgniteJet < 0.01 || uCollapse > 0.995 || uJetIntensity < 0.005) discard;
          float across = abs(vUv.x - 0.5) * 2.0;
          float along = vUv.y;

          // High-speed outward-shooting relativistic plasma knots
          float flow1 = texture2D(uBrush, vec2(vUv.x * 1.4, fract(along * 1.85 - uPhaseTime * 2.95))).r;
          float flow2 = texture2D(uBrush, vec2(vUv.x * 2.2 + 0.3, fract(along * 3.4 - uPhaseTime * 4.4))).a;

          float spine = exp(-across * across * 28.0);
          float sheath = exp(-across * across * 3.8) * (0.42 + 0.58 * flow1);
          float baseHot = exp(-along * 8.0);
          float lengthEnv = smoothstep(0.0, 0.045, along) * (1.0 - smoothstep(0.45, 1.0, along));

          vec3 whiteHot = vec3(1.0, 0.98, 0.92);
          vec3 edgePrism = mix(uColCyan, uColMagenta, smoothstep(0.12, 0.74, along + (flow2 - 0.5) * 0.28));
          edgePrism = mix(edgePrism, uColViolet, smoothstep(0.60, 1.0, along));
          vec3 nozzleCol = mix(whiteHot, uColGold, 0.45);

          vec3 col = whiteHot * spine * (1.25 + 0.50 * flow2)
                   + mix(nozzleCol, edgePrism * 1.15, smoothstep(0.04, 0.28, along)) * sheath * 1.05
                   + nozzleCol * baseHot * exp(-across * across * 5.5) * 1.35;

          float jetLum = mix(0.65, 1.35, clamp(uJetIntensity * 0.5, 0.0, 1.0));
          float alpha = (spine * 0.96 + sheath * 0.68 + baseHot * 0.65) * lengthEnv
                      * uIgniteJet * (1.0 - smoothstep(0.84, 1.0, uCollapse))
                      * clamp(uJetIntensity * 1.02, 0.0, 1.85);
          if (alpha < 0.012) discard;
          gl_FragColor = vec4(col * (0.78 + 0.35 * uOverdrive + 0.32 * uPulse + 0.35 * uCollapse) * jetLum, clamp(alpha, 0.0, 0.96));
        }
      `
			}));
			this.polarJetsMesh = new three.Mesh(geo, mat);
			this.polarJetsMesh.renderOrder = 14;
			this.tiltedGroup.add(this.polarJetsMesh);
		}
		_buildPolarJetHelices() {
			const segsU = this.quality === "low" ? 24 : 38;
			const strandCount = 6;
			const vertsPerStrand = (segsU + 1) * 2;
			const trisPerStrand = segsU * 2;
			const pos = new Float32Array(strandCount * vertsPerStrand * 3);
			const aTan = new Float32Array(strandCount * vertsPerStrand * 3);
			const aWidth = new Float32Array(strandCount * vertsPerStrand);
			const uv = new Float32Array(strandCount * vertsPerStrand * 2);
			const aMeta = new Float32Array(strandCount * vertsPerStrand * 3);
			const idx = new Uint16Array(strandCount * trisPerStrand * 3);
			let vPtr = 0, iPtr = 0;
			for (let s = 0; s < strandCount; s++) {
				const signY = s < 3 ? 1 : -1;
				const localIdx = s % 3;
				const basePhase = localIdx / 3 * Math.PI * 2 + (signY > 0 ? 0 : 1.05);
				const twistDir = localIdx === 1 ? -1 : 1;
				const baseV = vPtr;
				const pts = new Array(segsU + 1);
				for (let i = 0; i <= segsU; i++) {
					const u = i / segsU;
					const y = (1.42 + Math.pow(u, 1.04) * 6.9) * signY;
					const rad = (.2 + .52 * Math.pow(u, .78)) * (1 - .48 * Math.pow(u, 1.8));
					const ang = basePhase + u * Math.PI * 5 * twistDir;
					pts[i] = [
						Math.cos(ang) * rad,
						y,
						Math.sin(ang) * rad
					];
				}
				for (let i = 0; i <= segsU; i++) {
					const u = i / segsU;
					const pPrev = pts[Math.max(0, i - 1)];
					const pNext = pts[Math.min(segsU, i + 1)];
					let tx = pNext[0] - pPrev[0], ty = pNext[1] - pPrev[1], tz = pNext[2] - pPrev[2];
					const tl = Math.hypot(tx, ty, tz) || 1;
					tx /= tl;
					ty /= tl;
					tz /= tl;
					const halfW = (.022 + .048 * Math.sin(Math.pow(u, .68) * Math.PI)) * (localIdx === 0 ? 1.15 : .85);
					for (let j = 0; j < 2; j++) {
						const v = j;
						pos[vPtr * 3] = pts[i][0];
						pos[vPtr * 3 + 1] = pts[i][1];
						pos[vPtr * 3 + 2] = pts[i][2];
						aTan[vPtr * 3] = tx;
						aTan[vPtr * 3 + 1] = ty;
						aTan[vPtr * 3 + 2] = tz;
						aWidth[vPtr] = (v - .5) * 2 * halfW;
						uv[vPtr * 2] = u;
						uv[vPtr * 2 + 1] = v;
						aMeta[vPtr * 3] = localIdx;
						aMeta[vPtr * 3 + 1] = signY;
						aMeta[vPtr * 3 + 2] = twistDir;
						vPtr++;
					}
				}
				for (let i = 0; i < segsU; i++) {
					const a = baseV + i * 2, b = a + 1, c = a + 2, d = a + 3;
					idx[iPtr++] = a;
					idx[iPtr++] = b;
					idx[iPtr++] = c;
					idx[iPtr++] = b;
					idx[iPtr++] = d;
					idx[iPtr++] = c;
				}
			}
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.BufferAttribute(pos, 3));
			geo.setAttribute("aTangent", new three.BufferAttribute(aTan, 3));
			geo.setAttribute("aWidthOff", new three.BufferAttribute(aWidth, 1));
			geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
			geo.setAttribute("aMeta", new three.BufferAttribute(aMeta, 3));
			geo.setIndex(new three.BufferAttribute(idx, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteJet: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uJetIntensity: { value: this.params.jetIntensity },
					uRibbonIntensity: { value: this.params.ribbonIntensity },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColLime: { value: this.params.colors.lime }
				},
				vertexShader: `
        attribute vec3 aTangent;
        attribute float aWidthOff;
        attribute vec3 aMeta;
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteJet;
        uniform float uOverdrive;
        uniform float uCollapse;
        varying vec2 vUv;
        varying vec3 vMeta;
        void main() {
          vUv = uv;
          vMeta = aMeta;
          float spin = uPhaseTime * 2.6 * aMeta.z;
          float cs = cos(spin), sn = sin(spin);
          vec3 p = position;
          p.xz = mat2(cs, -sn, sn, cs) * p.xz;
          vec3 tLocal = aTangent;
          tLocal.xz = mat2(cs, -sn, sn, cs) * tLocal.xz;

          float extend = smoothstep(0.0, 1.0, uIgniteJet) * (1.0 - 0.88 * uCollapse);
          float nozzle = 1.24 * aMeta.y;
          p.y = nozzle + (p.y - nozzle) * extend;
          p.xz *= (1.0 - 0.55 * uCollapse);

          float modelScale = max(length(modelMatrix[0].xyz), 0.0001);
          vec3 worldCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 worldTan = normalize((modelMatrix * vec4(tLocal, 0.0)).xyz);
          vec3 viewDir = normalize(cameraPosition - worldCenter);
          vec3 sideDir = cross(worldTan, viewDir);
          float sl = length(sideDir);
          sideDir = sl > 0.002 ? (sideDir / sl) : normalize(cross(worldTan, vec3(1.0, 0.0, 0.0)));

          vec3 worldPos = worldCenter + sideDir * (aWidthOff * modelScale);
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteJet;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform float uJetIntensity;
        uniform float uRibbonIntensity;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColLime;
        varying vec2 vUv;
        varying vec3 vMeta;
        void main() {
          if (uIgniteJet < 0.01 || uCollapse > 0.995 || uJetIntensity < 0.005) discard;
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          float core = smoothstep(0.0, 0.65, edge);
          float tipFade = smoothstep(0.0, 0.10, vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x));
          float n = texture2D(uBrush, vec2(fract(vUv.x * 3.0 - uPhaseTime * 2.8), vUv.y)).r;
          float surge = exp(-pow(fract(vUv.x - uPhaseTime * 1.45 + vMeta.x * 0.33) - 0.5, 2.0) * 18.0);

          vec3 col = uColCyan * 1.15;
          if (vMeta.x > 1.5) col = uColMagenta * 1.18;
          else if (vMeta.x > 0.5) col = mix(uColGold, uColLime, smoothstep(0.25, 0.85, vUv.x)) * 1.12;
          col = mix(col, vec3(1.0, 0.97, 0.88), clamp(surge * 0.52 + pow(edge, 3.2) * 0.32, 0.0, 0.78));

          float jetLum = mix(0.70, 1.30, clamp(uJetIntensity * 0.5, 0.0, 1.0));
          float alpha = core * tipFade * (0.36 + 0.62 * n + 0.38 * surge) * 0.72
                      * uIgniteJet * (1.0 - smoothstep(0.82, 1.0, uCollapse))
                      * clamp(uRibbonIntensity * 0.80, 0.25, 1.20) * clamp(uJetIntensity, 0.0, 1.65);
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(col * (0.85 + 0.30 * uOverdrive + 0.30 * uPulse + 0.30 * uCollapse) * jetLum, clamp(alpha, 0.0, 0.92));
        }
      `
			}));
			this.jetHelicesMesh = new three.Mesh(geo, mat);
			this.jetHelicesMesh.renderOrder = 17;
			this.tiltedGroup.add(this.jetHelicesMesh);
		}
		_buildPolarJetMachRings() {
			const geo = this._track(new three.RingGeometry(.68, 1, 44, 1));
			geo.rotateX(Math.PI / 2);
			const count = 10;
			const aRing = /* @__PURE__ */ new Float32Array(40);
			for (let i = 0; i < count; i++) {
				const signY = i < 5 ? 1 : -1;
				const slot = i % 5;
				aRing[i * 4] = signY;
				aRing[i * 4 + 1] = slot / 5;
				aRing[i * 4 + 2] = .52 + slot % 3 * .16;
				aRing[i * 4 + 3] = i % 3;
			}
			geo.setAttribute("aRing", new three.InstancedBufferAttribute(aRing, 4));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteJet: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uJetIntensity: { value: this.params.jetIntensity },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta }
				},
				vertexShader: `
        attribute vec4 aRing;
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteJet;
        uniform float uOverdrive;
        uniform float uCollapse;
        varying vec2 vLocal;
        varying float vLife;
        varying float vPal;
        void main() {
          vLocal = position.xz;
          vPal = aRing.w;
          float life = fract(aRing.y + uPhaseTime * 0.68);
          vLife = life;
          float yDist = mix(1.68, 6.60, pow(life, 0.85)) * uIgniteJet * (1.0 - 0.82 * uCollapse);
          float radScale = aRing.z * mix(0.46, 1.25, pow(life, 0.65)) * (1.0 + 0.22 * uOverdrive);
          vec3 p = position * radScale;
          p.y += yDist * aRing.x;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uIgniteJet;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform float uJetIntensity;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        varying vec2 vLocal;
        varying float vLife;
        varying float vPal;
        void main() {
          if (uIgniteJet < 0.02 || uCollapse > 0.99 || uJetIntensity < 0.005) discard;
          float r = length(vLocal);
          float ang = atan(vLocal.y, vLocal.x);
          float u = fract(ang / 6.2831853 + 0.5);
          float n = texture2D(uBrush, vec2(fract(u * 3.0 + vLife * 0.8), vLife)).g;
          float ringLine = exp(-pow((r - 0.86) / 0.085, 2.0));
          float crispEdge = exp(-pow((r - 0.84) / 0.028, 2.0));
          float env = smoothstep(0.0, 0.12, vLife) * (1.0 - smoothstep(0.50, 1.0, vLife));

          vec3 base = vPal < 0.5 ? uColCyan : (vPal < 1.5 ? uColMagenta : uColGold);
          vec3 col = mix(base, vec3(1.0, 0.98, 0.90), crispEdge * 0.82);
          float jetLum = mix(0.70, 1.30, clamp(uJetIntensity * 0.5, 0.0, 1.0));
          float alpha = (ringLine * (0.38 + 0.55 * n) + crispEdge * 0.78) * env * 0.82
                      * uIgniteJet * (1.0 - smoothstep(0.78, 0.99, uCollapse)) * clamp(uJetIntensity, 0.0, 1.65);
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(col * (1.0 + 0.35 * uOverdrive + 0.35 * uPulse) * jetLum, clamp(alpha, 0.0, 0.95));
        }
      `
			}));
			const mesh = new three.InstancedMesh(geo, mat, count);
			const dummy = new three.Matrix4();
			for (let i = 0; i < count; i++) mesh.setMatrixAt(i, dummy);
			mesh.frustumCulled = false;
			mesh.renderOrder = 18;
			this.jetMachRingsMesh = mesh;
			this.tiltedGroup.add(mesh);
		}
		_buildInwardTidalRibbons() {
			const configs = [];
			const totalArms = this.quality === "low" ? 22 : this.quality === "medium" ? 32 : 42;
			let seed = 202611;
			const rand = () => {
				seed = seed * 16807 % 2147483647;
				return (seed - 1) / 2147483646;
			};
			for (let i = 0; i < totalArms; i++) {
				const hero = i < 18;
				const tier = i % 3;
				const startAng = i % 3 * 2.0943951 + (hero ? .25 : 1.15) + (rand() - .5) * .95;
				const arcLen = -(2.25 + rand() * 1.45);
				const rStart = hero ? 5.9 + rand() * 2.2 : 4.9 + rand() * 2.3;
				const rEnd = 2.45 + rand() * .95;
				const width = hero ? .105 + rand() * .085 : .058 + rand() * .058;
				const planeTiltX = (rand() - .5) * (hero ? .14 : .24);
				const planeTiltZ = (rand() - .5) * (hero ? .14 : .22);
				const yLift = (rand() - .5) * (hero ? .42 : .72);
				configs.push({
					startAng,
					arcLen,
					rStart,
					rEnd,
					width,
					planeTiltX,
					planeTiltZ,
					yLift,
					pal: tier + i % 2 * 3,
					seed: rand(),
					spd: .75 + rand() * .65
				});
			}
			const segsU = this.quality === "low" ? 20 : 28;
			const vertsPerRibbon = (segsU + 1) * 2;
			const trisPerRibbon = segsU * 2;
			const totalV = configs.length * vertsPerRibbon;
			const totalI = configs.length * trisPerRibbon * 3;
			const positions = new Float32Array(totalV * 3);
			const aTangent = new Float32Array(totalV * 3);
			const aWidthOff = new Float32Array(totalV);
			const uvs = new Float32Array(totalV * 2);
			const aPalette = new Float32Array(totalV * 3);
			const indices = new Uint16Array(totalI);
			let vPtr = 0, iPtr = 0;
			for (let rIdx = 0; rIdx < configs.length; rIdx++) {
				const cfg = configs[rIdx];
				const baseV = vPtr;
				const cx = Math.cos(cfg.planeTiltX), sx = Math.sin(cfg.planeTiltX);
				const cz = Math.cos(cfg.planeTiltZ), sz = Math.sin(cfg.planeTiltZ);
				const centers = new Array(segsU + 1);
				for (let i = 0; i <= segsU; i++) {
					const u = i / segsU;
					const ang = cfg.startAng + Math.pow(u, 1.15) * cfg.arcLen;
					const rad = three.MathUtils.lerp(cfg.rStart, cfg.rEnd, Math.pow(u, .82));
					const x0 = Math.cos(ang) * rad;
					const z0 = Math.sin(ang) * rad;
					const y0 = cfg.yLift * Math.pow(1 - u, 1.35) + Math.sin(u * Math.PI * 2) * .25 * (1 - u);
					const y1 = y0 * cx - z0 * sx;
					const z1 = y0 * sx + z0 * cx;
					const x2 = x0 * cz - y1 * sz;
					const y2 = x0 * sz + y1 * cz;
					centers[i] = [
						x2,
						y2,
						z1
					];
				}
				for (let i = 0; i <= segsU; i++) {
					const u = i / segsU;
					const taper = Math.sin(Math.pow(u, .68) * Math.PI) * (1 - .38 * u);
					const halfW = cfg.width * (.1 + .9 * taper);
					const pPrev = centers[Math.max(0, i - 1)];
					const pNext = centers[Math.min(segsU, i + 1)];
					let tx = pNext[0] - pPrev[0], ty = pNext[1] - pPrev[1], tz = pNext[2] - pPrev[2];
					const tl = Math.hypot(tx, ty, tz) || 1;
					tx /= tl;
					ty /= tl;
					tz /= tl;
					for (let j = 0; j < 2; j++) {
						positions[vPtr * 3] = centers[i][0];
						positions[vPtr * 3 + 1] = centers[i][1];
						positions[vPtr * 3 + 2] = centers[i][2];
						aTangent[vPtr * 3] = tx;
						aTangent[vPtr * 3 + 1] = ty;
						aTangent[vPtr * 3 + 2] = tz;
						aWidthOff[vPtr] = (j - .5) * 2 * halfW;
						uvs[vPtr * 2] = u;
						uvs[vPtr * 2 + 1] = j;
						aPalette[vPtr * 3] = cfg.pal;
						aPalette[vPtr * 3 + 1] = cfg.seed;
						aPalette[vPtr * 3 + 2] = cfg.spd;
						vPtr++;
					}
				}
				for (let i = 0; i < segsU; i++) {
					const a = baseV + i * 2, b = a + 1, c = a + 2, d = a + 3;
					indices[iPtr++] = a;
					indices[iPtr++] = b;
					indices[iPtr++] = c;
					indices[iPtr++] = b;
					indices[iPtr++] = d;
					indices[iPtr++] = c;
				}
			}
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.BufferAttribute(positions, 3));
			geo.setAttribute("aTangent", new three.BufferAttribute(aTangent, 3));
			geo.setAttribute("aWidthOff", new three.BufferAttribute(aWidthOff, 1));
			geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
			geo.setAttribute("aPalette", new three.BufferAttribute(aPalette, 3));
			geo.setIndex(new three.BufferAttribute(indices, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteArc: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uRibbonIntensity: { value: this.params.ribbonIntensity },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColMagenta: { value: this.params.colors.magenta },
					uColCyan: { value: this.params.colors.cyan },
					uColLime: { value: this.params.colors.lime },
					uColViolet: { value: this.params.colors.violet },
					uColOrange: { value: this.params.colors.orange }
				},
				vertexShader: `
        attribute vec3 aPalette;
        attribute vec3 aTangent;
        attribute float aWidthOff;
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteArc;
        uniform float uOverdrive;
        uniform float uCollapse;
        varying vec2 vUv;
        varying vec3 vPal;
        void main() {
          vUv = uv;
          vPal = aPalette;

          // Strictly monotonic orbital spin + whipping tidal turbulence (zero phase reversal!)
          float spin = -uPhaseTime * (0.48 + 0.36 * aPalette.z);
          float c = cos(spin), s = sin(spin);
          mat2 rotY = mat2(c, -s, s, c);

          vec3 p = position;
          float waveEnv = sin(uv.x * 3.1415926);
          float whip = sin(uv.x * 6.5 - uPhaseTime * 4.5 + aPalette.y * 6.283) * 0.22 * waveEnv;
          p.y += whip;
          p.xz = rotY * p.xz;

          vec3 tLocal = aTangent;
          tLocal.xz = rotY * tLocal.xz;

          // Pull violently inward into the collapsing singularity in Act 3
          float introScale = mix(1.22, 1.0, smoothstep(0.0, 1.0, uIgniteArc));
          float collapsePull = mix(1.0, 0.10, uCollapse);
          float scaleAll = introScale * collapsePull;
          p *= scaleAll;

          float modelScale = max(length(modelMatrix[0].xyz), 0.0001);
          vec3 worldCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 worldTan = normalize((modelMatrix * vec4(tLocal, 0.0)).xyz);
          vec3 viewDir = normalize(cameraPosition - worldCenter);
          vec3 sideDir = cross(worldTan, viewDir);
          float sl = length(sideDir);
          sideDir = sl > 0.002 ? (sideDir / sl) : normalize(cross(worldTan, vec3(0.0, 1.0, 0.0)));

          vec3 worldPos = worldCenter + sideDir * (aWidthOff * scaleAll * modelScale);
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIgniteArc;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform float uRibbonIntensity;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColMagenta;
        uniform vec3 uColCyan;
        uniform vec3 uColLime;
        uniform vec3 uColViolet;
        uniform vec3 uColOrange;
        varying vec2 vUv;
        varying vec3 vPal;

        void main() {
          if (uIgniteArc < 0.01 || uCollapse > 0.995) discard;

          // Act 1B whips ribbons INWARD (0 -> 1); Act 3 swallows them from outer tail (0 -> 1) into the core!
          float wipeCut = clamp(uIgniteArc * 1.25 - vPal.y * 0.22, 0.0, 1.0);
          float wipeMask = 1.0 - smoothstep(max(wipeCut - 0.16, 0.0), max(wipeCut, 0.01), vUv.x);
          if (wipeMask < 0.02) discard;

          float swallowCut = clamp(uCollapse * 1.12 - vPal.y * 0.16, 0.0, 1.0);
          float swallowMask = smoothstep(swallowCut - 0.14, swallowCut + 0.04, vUv.x);
          if (swallowMask < 0.02) discard;
          float swallowFlash = exp(-pow((vUv.x - swallowCut) / 0.07, 2.0)) * smoothstep(0.04, 0.24, uCollapse);

          // INWARD plasma flow strictly from outer space (u=0) -> horizon plunge (u=1)
          float flow = uPhaseTime * (1.45 + 0.85 * vPal.z);
          float n1 = texture2D(uBrush, vec2(fract(vUv.x * 2.2 - flow + vPal.y), vUv.y)).r;
          float n2 = texture2D(uBrush, vec2(fract(vUv.x * 4.5 - flow * 1.55 + vPal.y * 1.9), vUv.y * 1.7)).g;
          float ridge = texture2D(uBrush, vec2(fract(vUv.x * 3.0 - flow * 1.2 + vPal.y), vUv.y)).a;

          float edgeDist = abs(vUv.y - 0.5) * 2.0;
          float bristle = smoothstep(0.94 - n2 * 0.52, 0.28, edgeDist);
          float tipFade = smoothstep(0.0, 0.12, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
          float dryBrush = smoothstep(0.22, 0.66, n1 * 0.52 + n2 * 0.48 + ridge * 0.22);

          // Cool outer rainbow spectrum heating into molten magenta/gold/white-hot as it plunges inward!
          int pIdx = int(floor(vPal.x + 0.5));
          vec3 outerCol = uColCyan;
          vec3 midCol = uColViolet;
          if (pIdx == 1) { outerCol = vec3(0.08, 0.34, 1.0); midCol = uColMagenta; }
          else if (pIdx == 2) { outerCol = uColLime; midCol = uColCyan; }
          else if (pIdx == 3) { outerCol = uColViolet; midCol = uColMagenta; }
          else if (pIdx == 4) { outerCol = uColCyan; midCol = uColOrange; }
          else if (pIdx == 5) { outerCol = uColMagenta; midCol = uColGold; }

          vec3 col = mix(outerCol, midCol, smoothstep(0.18, 0.64, vUv.x + (n1 - 0.5) * 0.18));
          // Gravitational tidal heating right before entering the event horizon!
          col = mix(col, mix(uColOrange, uColGold, smoothstep(0.68, 0.92, vUv.x)), smoothstep(0.55, 0.88, vUv.x));
          col = mix(col, vec3(1.0, 0.97, 0.85), smoothstep(0.80, 0.98, vUv.x) * 0.72);

          // Crisp anime ink-crevice borders along ribbon margins
          float inkCrevice = smoothstep(0.72, 0.90, 1.0 - n2) * smoothstep(0.36, 0.90, edgeDist) * (1.0 - smoothstep(0.72, 0.94, vUv.x));
          col = mix(col, vec3(0.018, 0.008, 0.045), inkCrevice * 0.85);

          // Inward-racing energy pulses
          float surge = exp(-pow(fract(vUv.x - uPhaseTime * 0.95 + vPal.y) - 0.5, 2.0) * 26.0);
          col = mix(col, vec3(1.0, 0.97, 0.86), clamp(surge * (0.36 + 0.45 * uPulse + 0.45 * uOverdrive) + swallowFlash * 0.85, 0.0, 0.92));

          float ribNorm = uRibbonIntensity / 1.1;
          float ribLum = mix(0.45, 1.55, clamp(ribNorm * 0.5, 0.0, 1.0));
          float lum = (0.98 + 0.28 * uOverdrive + 0.32 * uPulse + 0.48 * swallowFlash + 0.30 * uCollapse) * ribLum * (1.0 - inkCrevice * 0.55);
          float alpha = bristle * tipFade * (0.30 + 0.82 * dryBrush) * wipeMask * swallowMask
                      * clamp(ribNorm * 0.946, 0.0, 1.15);
          if (alpha < 0.025) discard;
          gl_FragColor = vec4(col * lum, clamp(alpha, 0.0, 0.95));
        }
      `
			}));
			this.allRibbonsMesh = new three.Mesh(geo, mat);
			this.allRibbonsMesh.renderOrder = 15;
			this.tiltedGroup.add(this.allRibbonsMesh);
		}
		_buildSpacetimeCracks() {
			const crackCount = 18;
			const segs = 12;
			const pos = /* @__PURE__ */ new Float32Array(1404);
			const aTan = /* @__PURE__ */ new Float32Array(1404);
			const aWidth = /* @__PURE__ */ new Float32Array(468);
			const uv = /* @__PURE__ */ new Float32Array(936);
			const aMeta = /* @__PURE__ */ new Float32Array(1404);
			const idx = /* @__PURE__ */ new Uint16Array(1296);
			let seed = 88421;
			const rand = () => {
				seed = seed * 16807 % 2147483647;
				return (seed - 1) / 2147483646;
			};
			let vPtr = 0, iPtr = 0;
			for (let c = 0; c < crackCount; c++) {
				const baseV = vPtr;
				const ang0 = c / crackCount * Math.PI * 2 + (rand() - .5) * .28;
				const rIn = 1.48 + rand() * .65;
				const rOut = 3.8 + rand() * 3.1;
				const zSlope = (rand() - .5) * 2.2;
				const maxW = .045 + rand() * .045;
				const crackSeed = rand();
				const crackPal = c % 3;
				const pts = new Array(13);
				let perpJitter = 0;
				for (let i = 0; i <= segs; i++) {
					const u = i / segs;
					const r = three.MathUtils.lerp(rIn, rOut, u);
					if (i > 0 && i < segs) perpJitter += (rand() - .5) * .55;
					perpJitter *= .72;
					const a = ang0 + perpJitter * .16;
					const x = Math.cos(a) * r;
					const y = Math.sin(a) * r;
					const z = zSlope * u + (rand() - .5) * .25 * u;
					pts[i] = [
						x,
						y,
						z
					];
				}
				for (let i = 0; i <= segs; i++) {
					const u = i / segs;
					const pPrev = pts[Math.max(0, i - 1)];
					const pNext = pts[Math.min(segs, i + 1)];
					let tx = pNext[0] - pPrev[0], ty = pNext[1] - pPrev[1], tz = pNext[2] - pPrev[2];
					const tl = Math.hypot(tx, ty, tz) || 1;
					tx /= tl;
					ty /= tl;
					tz /= tl;
					const halfW = maxW * (1 - Math.pow(u, 1.35)) * (.35 + .65 * Math.sin(u * Math.PI));
					for (let j = 0; j < 2; j++) {
						pos[vPtr * 3] = pts[i][0];
						pos[vPtr * 3 + 1] = pts[i][1];
						pos[vPtr * 3 + 2] = pts[i][2];
						aTan[vPtr * 3] = tx;
						aTan[vPtr * 3 + 1] = ty;
						aTan[vPtr * 3 + 2] = tz;
						aWidth[vPtr] = (j - .5) * 2 * halfW;
						uv[vPtr * 2] = u;
						uv[vPtr * 2 + 1] = j;
						aMeta[vPtr * 3] = crackSeed;
						aMeta[vPtr * 3 + 1] = crackPal;
						aMeta[vPtr * 3 + 2] = c < 6 ? 1 : 0;
						vPtr++;
					}
				}
				for (let i = 0; i < segs; i++) {
					const a = baseV + i * 2, b = a + 1, c0 = a + 2, d = a + 3;
					idx[iPtr++] = a;
					idx[iPtr++] = b;
					idx[iPtr++] = c0;
					idx[iPtr++] = b;
					idx[iPtr++] = d;
					idx[iPtr++] = c0;
				}
			}
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.BufferAttribute(pos, 3));
			geo.setAttribute("aTangent", new three.BufferAttribute(aTan, 3));
			geo.setAttribute("aWidthOff", new three.BufferAttribute(aWidth, 1));
			geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
			geo.setAttribute("aMeta", new three.BufferAttribute(aMeta, 3));
			geo.setIndex(new three.BufferAttribute(idx, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uIntroRift: { value: 0 },
					uIgnite: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColGold: { value: this.params.colors.gold }
				},
				vertexShader: `
        attribute vec3 aTangent;
        attribute float aWidthOff;
        attribute vec3 aMeta;
        uniform float uTime;
        uniform float uOverdrive;
        uniform float uCollapse;
        varying vec2 vUv;
        varying vec3 vMeta;
        void main() {
          vUv = uv;
          vMeta = aMeta;
          // Subtle dimensional tremor during overdrive & collapse
          float jitter = (uOverdrive * 0.08 + uCollapse * 0.14) * sin(uTime * 38.0 + aMeta.x * 45.0 + uv.x * 12.0);
          vec3 p = position * (1.0 - 0.52 * uCollapse);
          p.xy += vec2(jitter, -jitter * 0.7);

          float modelScale = max(length(modelMatrix[0].xyz), 0.0001);
          vec3 worldCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 worldTan = normalize((modelMatrix * vec4(aTangent, 0.0)).xyz);
          vec3 viewDir = normalize(cameraPosition - worldCenter);
          vec3 sideDir = cross(worldTan, viewDir);
          float sl = length(sideDir);
          sideDir = sl > 0.002 ? (sideDir / sl) : vec3(0.0, 1.0, 0.0);

          vec3 worldPos = worldCenter + sideDir * (aWidthOff * (1.0 + 0.55 * uOverdrive) * modelScale);
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uIntroRift;
        uniform float uIgnite;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColGold;
        varying vec2 vUv;
        varying vec3 vMeta;
        void main() {
          float crackVis = max(uIntroRift * vMeta.z, uIgnite * (0.58 + 0.42 * uPulse + 0.65 * uOverdrive + 0.55 * uCollapse));
          if (crackVis < 0.02) discard;

          float grow = clamp(crackVis * 1.45 - vMeta.x * 0.35, 0.0, 1.0);
          if (vUv.x > grow) discard;

          float across = abs(vUv.y - 0.5) * 2.0;
          float razorCore = exp(-across * across * 24.0);
          float glowEdge = exp(-across * across * 3.5);
          float flicker = 0.68 + 0.32 * sin(uTime * 19.0 + vMeta.x * 40.0 + vUv.x * 14.0);

          vec3 edgeCol = vMeta.y < 0.5 ? uColCyan : (vMeta.y < 1.5 ? uColMagenta : uColGold);
          vec3 col = vec3(1.0, 0.99, 0.95) * razorCore * 1.35 + edgeCol * glowEdge * 1.10;
          float tip = (1.0 - smoothstep(max(grow - 0.14, 0.0), grow, vUv.x)) * smoothstep(0.0, 0.06, vUv.x);
          float alpha = (razorCore + glowEdge * 0.65) * tip * flicker * crackVis * (1.0 - smoothstep(0.88, 1.0, uCollapse));
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
        }
      `
			}));
			this.spacetimeCracksMesh = new three.Mesh(geo, mat);
			this.spacetimeCracksMesh.renderOrder = 13;
			this.group.add(this.spacetimeCracksMesh);
		}
		_buildPrismaticCrystalShards() {
			const geo = this._track(new three.OctahedronGeometry(.16, 0));
			geo.scale(.42, 2.25, .42);
			geo.computeVertexNormals();
			const count = this.quality === "low" ? 36 : this.quality === "medium" ? 54 : 72;
			const aOrbit = new Float32Array(count * 4);
			const aMeta = new Float32Array(count * 4);
			let seed = 41927;
			const rand = () => {
				seed = seed * 16807 % 2147483647;
				return (seed - 1) / 2147483646;
			};
			for (let i = 0; i < count; i++) {
				aOrbit[i * 4] = 4.8 + rand() * 3;
				aOrbit[i * 4 + 1] = rand() * Math.PI * 2;
				aOrbit[i * 4 + 2] = .24 + rand() * .36;
				aOrbit[i * 4 + 3] = (rand() - .5) * 2.6;
				aMeta[i * 4] = .65 + rand() * 1.1;
				aMeta[i * 4 + 1] = i % 6;
				aMeta[i * 4 + 2] = rand();
				aMeta[i * 4 + 3] = 2 + rand() * 4.5;
			}
			geo.setAttribute("aOrbit", new three.InstancedBufferAttribute(aOrbit, 4));
			geo.setAttribute("aMeta", new three.InstancedBufferAttribute(aMeta, 4));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.NormalBlending,
				side: three.FrontSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteArc: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColGold: { value: this.params.colors.gold },
					uColLime: { value: this.params.colors.lime },
					uColViolet: { value: this.params.colors.violet },
					uColOrange: { value: this.params.colors.orange }
				},
				vertexShader: `
        attribute vec4 aOrbit;
        attribute vec4 aMeta;
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uOverdrive;
        uniform float uCollapse;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vHeat;
        varying float vFade;
        varying float vPal;

        void main() {
          vPal = aMeta.y;
          float cycle = fract(aMeta.z + uPhaseTime * aOrbit.z);
          float r = mix(aOrbit.x, 1.25, pow(cycle, 1.28)) * (1.0 - 0.62 * uCollapse);
          float ang = aOrbit.y - cycle * 3.85 - uPhaseTime * 0.42;
          float yPos = aOrbit.w * pow(1.0 - cycle, 1.25);

          vec3 center = vec3(cos(ang) * r, yPos, sin(ang) * r);
          // Tangent velocity vector pointing inward along the spiral plunge
          vec3 vel = normalize(vec3(sin(ang) * 0.88 - cos(ang) * 0.48, -aOrbit.w * 0.25, -cos(ang) * 0.88 - sin(ang) * 0.48));
          vec3 upRef = abs(vel.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 right = normalize(cross(upRef, vel));
          vec3 fwd = cross(vel, right);

          // 3D tumbling spin around velocity axis + tidal spaghettification stretch near horizon!
          float spin = uPhaseTime * aMeta.w + aMeta.z * 6.283;
          float cs = cos(spin), sn = sin(spin);
          float stretch = 1.0 + 1.85 * pow(cycle, 2.2) + 0.55 * uOverdrive + 0.45 * uCollapse;
          float pinch = mix(1.0, 0.45, pow(cycle, 2.0));

          vec3 p = position * aMeta.x;
          p.xz = mat2(cs, -sn, sn, cs) * p.xz * pinch;
          p.y *= stretch;

          vec3 nLocal = normal;
          nLocal.xz = mat2(cs, -sn, sn, cs) * nLocal.xz;

          vec3 worldOff = right * p.x + vel * p.y + fwd * p.z;
          vec3 nRot = normalize(right * nLocal.x + vel * nLocal.y + fwd * nLocal.z);

          vHeat = smoothstep(0.58, 0.96, cycle);
          vFade = smoothstep(0.0, 0.14, cycle) * (1.0 - smoothstep(0.86, 1.0, cycle));

          vec4 mvPos = modelViewMatrix * vec4(center + worldOff, 1.0);
          vNormalView = normalize(normalMatrix * nRot);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
				fragmentShader: `
        uniform float uIgniteArc;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColGold;
        uniform vec3 uColLime;
        uniform vec3 uColViolet;
        uniform vec3 uColOrange;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vHeat;
        varying float vFade;
        varying float vPal;

        void main() {
          if (uIgniteArc < 0.02 || vFade < 0.02) discard;
          vec3 N = normalize(vNormalView);
          vec3 V = normalize(vViewDir);
          float ndv = abs(dot(N, V));
          float fresnel = pow(1.0 - ndv, 2.2);
          float facetLight = 0.45 + 0.55 * max(dot(N, normalize(vec3(0.4, 0.7, 0.6))), 0.0);

          int idx = int(floor(vPal + 0.5));
          vec3 base = uColCyan;
          if (idx == 1) base = uColMagenta;
          else if (idx == 2) base = uColViolet;
          else if (idx == 3) base = uColLime;
          else if (idx == 4) base = uColGold;
          else if (idx == 5) base = uColOrange;

          // Deep space-obsidian glass interior with razor blazing prismatic fresnel edges
          vec3 col = mix(vec3(0.025, 0.012, 0.065), base * 1.35, pow(fresnel, 1.35) * 0.92 + facetLight * 0.28);
          col += vec3(1.0, 0.98, 0.92) * pow(fresnel, 2.8) * 1.15;
          col = mix(col, vec3(1.0, 0.95, 0.78) * 1.55, vHeat * 0.88);

          float alpha = vFade * uIgniteArc * (1.0 - smoothstep(0.84, 1.0, uCollapse));
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(col * (1.0 + 0.35 * uOverdrive + 0.30 * uCollapse), clamp(alpha, 0.0, 0.96));
        }
      `
			}));
			const mesh = new three.InstancedMesh(geo, mat, count);
			const dummy = new three.Matrix4();
			for (let i = 0; i < count; i++) mesh.setMatrixAt(i, dummy);
			mesh.frustumCulled = false;
			mesh.renderOrder = 19;
			this.crystalShardsMesh = mesh;
			this.tiltedGroup.add(mesh);
		}
		_buildInfallingFilaments() {
			const p1 = new three.PlaneGeometry(.032, .92);
			const p2 = new three.PlaneGeometry(.032, .92);
			p2.rotateY(Math.PI / 2);
			const pos = new Float32Array(p1.attributes.position.array.length * 2);
			const uv = new Float32Array(p1.attributes.uv.array.length * 2);
			const idx = new Uint16Array(p1.index.array.length * 2);
			pos.set(p1.attributes.position.array, 0);
			pos.set(p2.attributes.position.array, p1.attributes.position.array.length);
			uv.set(p1.attributes.uv.array, 0);
			uv.set(p2.attributes.uv.array, p1.attributes.uv.array.length);
			idx.set(p1.index.array, 0);
			const off = p1.attributes.position.count;
			for (let i = 0; i < p2.index.count; i++) idx[p1.index.count + i] = p2.index.array[i] + off;
			p1.dispose();
			p2.dispose();
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.BufferAttribute(pos, 3));
			geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
			geo.setIndex(new three.BufferAttribute(idx, 1));
			const count = this.quality === "low" ? 120 : this.quality === "medium" ? 180 : 240;
			const aStreak = new Float32Array(count * 4);
			const aMeta = new Float32Array(count * 3);
			let seed = 5519;
			const rand = () => {
				seed = seed * 16807 % 2147483647;
				return (seed - 1) / 2147483646;
			};
			for (let i = 0; i < count; i++) {
				aStreak[i * 4] = 4.6 + rand() * 5.2;
				aStreak[i * 4 + 1] = rand() * Math.PI * 2;
				aStreak[i * 4 + 2] = .42 + rand() * .72;
				aStreak[i * 4 + 3] = (rand() - .5) * 4.2;
				aMeta[i * 3] = .55 + rand() * 1.15;
				aMeta[i * 3 + 1] = i % 6;
				aMeta[i * 3 + 2] = rand();
			}
			geo.setAttribute("aStreak", new three.InstancedBufferAttribute(aStreak, 4));
			geo.setAttribute("aMeta", new three.InstancedBufferAttribute(aMeta, 3));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIntroRift: { value: 0 },
					uIgniteArc: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColLime: { value: this.params.colors.lime },
					uColGold: { value: this.params.colors.gold },
					uColOrange: { value: this.params.colors.orange },
					uColViolet: { value: this.params.colors.violet }
				},
				vertexShader: `
        attribute vec4 aStreak;
        attribute vec3 aMeta;
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uIntroRift;
        uniform float uOverdrive;
        uniform float uCollapse;
        varying vec2 vUv;
        varying float vColIdx;
        varying float vFade;
        void main() {
          vUv = uv;
          vColIdx = aMeta.y;
          float cycle = fract(aMeta.z + uPhaseTime * (0.52 + 0.48 * aStreak.z));
          float targetR = mix(1.38, 0.16, max(uIntroRift, uCollapse));
          float r = mix(aStreak.x * (1.0 - 0.35 * uCollapse), targetR, pow(cycle, 1.32));
          float ang = aStreak.y - cycle * 2.8 - uPhaseTime * 0.58;
          vFade = smoothstep(0.0, 0.16, cycle) * (1.0 - smoothstep(0.80, 1.0, cycle));

          vec3 center = vec3(cos(ang) * r, aStreak.w * pow(1.0 - cycle, 1.15) * (1.0 - 0.40 * uCollapse), sin(ang) * r);
          vec3 vel = normalize(vec3(sin(ang) * 0.78 - cos(ang) * 0.62, -aStreak.w * 0.22, -cos(ang) * 0.78 - sin(ang) * 0.62));
          vec3 up = abs(vel.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 right = normalize(cross(up, vel));
          vec3 fwd = cross(vel, right);

          float lenStretch = aMeta.x * (0.85 + 1.15 * cycle + 0.45 * uOverdrive + 0.65 * uCollapse + 0.60 * uIntroRift);
          vec3 local = right * position.x + vel * (position.y * lenStretch) + fwd * position.z;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(center + local, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uIntroRift;
        uniform float uIgniteArc;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColLime;
        uniform vec3 uColGold;
        uniform vec3 uColOrange;
        uniform vec3 uColViolet;
        varying vec2 vUv;
        varying float vColIdx;
        varying float vFade;
        void main() {
          float vis = max(uIgniteArc, max(uIntroRift * 0.95, uCollapse * 0.85));
          if (vis < 0.01) discard;
          // Bright head at vUv.y -> 1 (inward), smooth tapering tail at vUv.y -> 0
          float head = smoothstep(0.55, 0.96, vUv.y) * (1.0 - smoothstep(0.95, 1.0, vUv.y));
          float tail = smoothstep(0.0, 0.82, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
          int idx = int(floor(vColIdx + 0.5));
          vec3 c = uColCyan;
          if (idx == 1) c = uColMagenta;
          else if (idx == 2) c = uColLime;
          else if (idx == 3) c = uColGold;
          else if (idx == 4) c = uColOrange;
          else if (idx == 5) c = uColViolet;
          vec3 col = mix(c, vec3(1.0, 0.98, 0.90), head * 0.78);
          float alpha = (tail * 0.78 + head * 0.65) * vFade * (0.72 + 0.42 * uOverdrive + 0.35 * uCollapse) * vis * (1.0 - smoothstep(0.86, 1.0, uCollapse));
          if (alpha < 0.012) discard;
          gl_FragColor = vec4(col * 1.08, clamp(alpha, 0.0, 0.95));
        }
      `
			}));
			const mesh = new three.InstancedMesh(geo, mat, count);
			const dummy = new three.Matrix4();
			for (let i = 0; i < count; i++) mesh.setMatrixAt(i, dummy);
			mesh.frustumCulled = false;
			mesh.renderOrder = 21;
			this.microStreaksMesh = mesh;
			this.tiltedGroup.add(mesh);
		}
		_buildInstantWhiteHotFlash() {
			const geo = this._track(new three.PlaneGeometry(21, 21, 1, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uFlashT: { value: -1 },
					uFlashStrength: { value: 0 },
					uTiltRad: { value: three.MathUtils.degToRad(this.params.tiltDeg) },
					uFlareIntensity: { value: this.params.flareIntensity },
					uColGold: { value: this.params.colors.gold },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta }
				},
				vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uFlashT;
        uniform float uFlashStrength;
        uniform float uTiltRad;
        uniform float uFlareIntensity;
        uniform vec3 uColGold;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        varying vec2 vLocal;

        void main() {
          if (uFlashT < 0.0 || uFlashT >= 1.0 || uFlashStrength < 0.005) discard;
          float t = clamp(uFlashT, 0.0, 1.0);
          float r = length(vLocal);
          float ang = atan(vLocal.y, vLocal.x);

          // Rotate aligned to black hole's diagonal tilt axis
          float ca = cos(uTiltRad), sa = sin(uTiltRad);
          vec2 rp = vec2(vLocal.x * ca + vLocal.y * sa, -vLocal.x * sa + vLocal.y * ca);

          // Soft radial boundary so quad edges are 100% invisible at any aspect ratio
          float quadEnv = 1.0 - smoothstep(5.4, 9.8, r);
          if (quadEnv < 0.004) discard;

          // Instant peak at t=0 (zero ramp!), smooth cubic ease-out growth & punchy decay
          float easeOut = 1.0 - pow(1.0 - t, 2.3);
          float coreEnv = exp(-t * 8.8);
          float rayEnv = exp(-t * 4.9) * (1.0 - smoothstep(0.66, 1.0, t));
          float bloomEnv = exp(-t * 4.1) * (1.0 - smoothstep(0.74, 1.0, t));

          // Expanding white-hot core + soft Level-2 prismatic outer bloom
          float coreR = mix(1.72, 0.30, easeOut);
          float hotCore = exp(-(r * r) / max(coreR * coreR, 0.04)) * 2.15 * coreEnv;
          float outerBloom = exp(-r * mix(0.42, 0.68, t)) * 0.76 * bloomEnv * quadEnv;

          // Razor-sharp asymmetric starlight needle spikes with prismatic rainbow shoulders!
          float rayGrowth = mix(0.72, 1.50, easeOut);
          float aRel = ang - uTiltRad;
          float s1 = pow(abs(cos(aRel * 4.0)), 38.0);
          float s2 = pow(abs(cos(aRel * 7.0 + 0.65)), 48.0) * 0.88;
          float s3 = pow(abs(cos(aRel * 11.0 - 0.90)), 58.0) * 0.72;
          float s4 = pow(abs(cos(aRel * 15.0 + 0.32)), 64.0) * 0.52;
          float rayMask = s1 * exp(-r / (6.8 * rayGrowth))
                        + s2 * exp(-r / (5.2 * rayGrowth))
                        + s3 * exp(-r / (3.9 * rayGrowth))
                        + s4 * exp(-r / (3.1 * rayGrowth));
          float rays = rayMask * smoothstep(0.16, 0.72, r) * 2.05 * rayEnv * quadEnv;

          // Crisp anamorphic cosmic cross-spears (diagonal disk slash + polar flare)
          float spearH = exp(-abs(rp.y) * mix(10.5, 38.0, t)) * exp(-abs(rp.x) / (7.8 * rayGrowth)) * 1.95 * rayEnv * quadEnv;
          float spearV = exp(-abs(rp.x) * mix(12.0, 42.0, t)) * exp(-abs(rp.y) / (6.5 * rayGrowth)) * 1.50 * rayEnv * quadEnv;

          vec3 whiteHot = vec3(1.0, 0.99, 0.96);
          vec3 rayPrism = mix(uColCyan, uColMagenta, 0.5 + 0.5 * sin(aRel * 3.0 + 0.8));
          rayPrism = mix(rayPrism, uColGold, 0.35 * (0.5 + 0.5 * cos(aRel * 5.0)));
          vec3 col = whiteHot * (hotCore + (spearH + spearV) * 0.92 + rays * 0.82);
          col += mix(uColGold, mix(uColMagenta, uColCyan, 0.5 + 0.5 * sin(aRel * 2.0)), smoothstep(1.0, 4.8, r)) * outerBloom * 1.05;
          col += rayPrism * rays * smoothstep(0.8, 4.2, r) * 0.95;
          col += uColCyan * exp(-abs(rp.y) * mix(6.5, 24.0, t)) * exp(-abs(rp.x - 1.8 * rayGrowth) * 0.45) * 1.45 * rayEnv * quadEnv;
          col += uColMagenta * exp(-abs(rp.y) * mix(6.5, 24.0, t)) * exp(-abs(rp.x + 1.8 * rayGrowth) * 0.45) * 1.45 * rayEnv * quadEnv;

          float alpha = clamp((hotCore + outerBloom + rays + spearH + spearV) * uFlashStrength * clamp(uFlareIntensity * 0.92, 0.0, 2.0), 0.0, 1.0);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col * uFlashStrength * mix(0.55, 1.45, clamp((uFlareIntensity / 1.2) * 0.5, 0.0, 1.0)), alpha);
        }
      `
			}));
			this.instantFlashMesh = new three.Mesh(geo, mat);
			this.instantFlashMesh.renderOrder = 36;
			this.group.add(this.instantFlashMesh);
		}
		_buildRotatingBrokenArcs() {
			const arcCount = 14;
			const segsU = 24;
			const pos = /* @__PURE__ */ new Float32Array(2100);
			const uv = /* @__PURE__ */ new Float32Array(1400);
			const aMeta = /* @__PURE__ */ new Float32Array(2800);
			const idx = /* @__PURE__ */ new Uint16Array(2016);
			let seed = 73319;
			const rand = () => {
				seed = seed * 16807 % 2147483647;
				return (seed - 1) / 2147483646;
			};
			let vPtr = 0, iPtr = 0;
			for (let k = 0; k < arcCount; k++) {
				const baseV = vPtr;
				const startAng = rand() * Math.PI * 2;
				const arcSpan = .95 + rand() * 1.45;
				const baseR = 2.1 + rand() * 2.6;
				const halfW = .075 + rand() * .125;
				const tiltX = (rand() - .5) * 1.65;
				const tiltY = (rand() - .5) * 1.65;
				const cx = Math.cos(tiltX), sx = Math.sin(tiltX);
				const cy = Math.cos(tiltY), sy = Math.sin(tiltY);
				const rotSpeed = (k % 2 === 0 ? 1 : -1) * (2.8 + rand() * 2.2);
				const expandScale = 1.45 + rand() * 1.25;
				const delay = rand() * .18;
				const pal = k % 4;
				for (let i = 0; i <= segsU; i++) {
					const u = i / segsU;
					const ang = startAng + u * arcSpan;
					const taper = Math.sin(Math.pow(u, .72) * Math.PI);
					for (let j = 0; j < 2; j++) {
						const v = j;
						const r = baseR + (v - .5) * 2 * halfW * (.15 + .85 * taper);
						const x0 = Math.cos(ang) * r;
						const y0 = Math.sin(ang) * r;
						const z0 = 0;
						const y1 = y0 * cx - z0 * sx;
						const z1 = y0 * sx + z0 * cx;
						const x2 = x0 * cy + z1 * sy;
						const z2 = -x0 * sy + z1 * cy;
						pos[vPtr * 3] = x2;
						pos[vPtr * 3 + 1] = y1;
						pos[vPtr * 3 + 2] = z2;
						uv[vPtr * 2] = u;
						uv[vPtr * 2 + 1] = v;
						aMeta[vPtr * 4] = rotSpeed;
						aMeta[vPtr * 4 + 1] = expandScale;
						aMeta[vPtr * 4 + 2] = delay;
						aMeta[vPtr * 4 + 3] = pal;
						vPtr++;
					}
				}
				for (let i = 0; i < segsU; i++) {
					const a = baseV + i * 2, b = a + 1, c = a + 2, d = a + 3;
					idx[iPtr++] = a;
					idx[iPtr++] = b;
					idx[iPtr++] = c;
					idx[iPtr++] = b;
					idx[iPtr++] = d;
					idx[iPtr++] = c;
				}
			}
			const geo = this._track(new three.BufferGeometry());
			geo.setAttribute("position", new three.BufferAttribute(pos, 3));
			geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
			geo.setAttribute("aMeta", new three.BufferAttribute(aMeta, 4));
			geo.setIndex(new three.BufferAttribute(idx, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uArcT: { value: -1 },
					uArcIntensity: { value: 0 },
					uArcExpand: { value: 1 },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColLime: { value: this.params.colors.lime }
				},
				vertexShader: `
        attribute vec4 aMeta;
        uniform float uArcT;
        uniform float uArcExpand;
        varying vec2 vUv;
        varying float vLocalT;
        varying float vPal;
        void main() {
          vUv = uv;
          vPal = aMeta.w;
          float lt = clamp((uArcT - aMeta.z) / max(1.0 - aMeta.z, 0.1), 0.0, 1.0);
          vLocalT = lt;
          // Smooth cubic ease-out burst: explosive launch velocity + silky continuous deceleration!
          float easeOut = 1.0 - pow(1.0 - lt, 2.6);
          float spin = easeOut * aMeta.x * (1.0 + 0.38 * max(uArcExpand - 1.0, 0.0));
          float cs = cos(spin), sn = sin(spin);
          float expand = mix(0.46, aMeta.y * uArcExpand, easeOut);
          vec3 p = position * expand;
          p.xy = mat2(cs, -sn, sn, cs) * p.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uArcT;
        uniform float uArcIntensity;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColLime;
        varying vec2 vUv;
        varying float vLocalT;
        varying float vPal;
        void main() {
          if (uArcT < 0.0 || uArcT >= 1.0 || uArcIntensity < 0.01 || vLocalT <= 0.001 || vLocalT >= 0.99) discard;
          // Trailing tail visibly shortens & erodes forward toward the leading edge (u -> 1)
          float tailCut = smoothstep(0.14, 0.95, vLocalT) * 0.92;
          if (vUv.x < tailCut) discard;
          float tailMask = smoothstep(tailCut, min(tailCut + 0.20, 0.99), vUv.x);
          float headMask = 1.0 - smoothstep(0.88, 1.0, vUv.x);
          float n = texture2D(uBrush, vec2(fract(vUv.x * 3.0 - vLocalT * 2.2), vUv.y * 1.4)).g;
          float ridge = texture2D(uBrush, vec2(fract(vUv.x * 4.0 - vLocalT * 2.8), vUv.y)).a;

          // Asymmetric razor-sharp anime slash profile (blazing leading edge + fibrous trailing plasma)
          float bladeCore = exp(-pow((vUv.y - 0.32) / 0.14, 2.0));
          float bladeTrail = smoothstep(0.05, 0.32, vUv.y) * (1.0 - smoothstep(0.32, 0.98, vUv.y)) * (0.28 + 0.85 * ridge);
          float erode = smoothstep(0.15 + vLocalT * 0.55, 0.68 + vLocalT * 0.25, n * 0.55 + ridge * 0.65);

          vec3 base = uColCyan;
          if (vPal > 2.5) base = uColLime;
          else if (vPal > 1.5) base = uColGold;
          else if (vPal > 0.5) base = uColMagenta;

          float headHot = smoothstep(0.58, 0.96, vUv.x);
          vec3 col = mix(base * 1.25, vec3(1.0, 0.99, 0.92), clamp(bladeCore * 0.82 + headHot * 0.55, 0.0, 0.95));

          float env = smoothstep(0.0, 0.025, vLocalT) * (1.0 - smoothstep(0.55, 1.0, vLocalT));
          float alpha = (bladeCore * 0.95 + bladeTrail * erode * 0.85) * tailMask * headMask * env * uArcIntensity;
          if (alpha < 0.015) discard;
          gl_FragColor = vec4(col * 1.42, clamp(alpha, 0.0, 0.98));
        }
      `
			}));
			this.brokenArcsMesh = new three.Mesh(geo, mat);
			this.brokenArcsMesh.renderOrder = 26;
			this.tiltedGroup.add(this.brokenArcsMesh);
		}
		_buildRainbowPrismFan() {
			const geo = this._track(new three.RingGeometry(1.55, 5.85, 72, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uIgniteArc: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uTiltRad: { value: three.MathUtils.degToRad(this.params.tiltDeg) },
					uFlareIntensity: { value: this.params.flareIntensity },
					uColGold: { value: this.params.colors.gold },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColLime: { value: this.params.colors.lime },
					uColViolet: { value: this.params.colors.violet },
					uColOrange: { value: this.params.colors.orange }
				},
				vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uIgniteArc;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        uniform float uTiltRad;
        uniform float uFlareIntensity;
        uniform vec3 uColGold;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColLime;
        uniform vec3 uColViolet;
        uniform vec3 uColOrange;
        varying vec2 vLocal;
        void main() {
          if (uIgniteArc < 0.02) discard;
          float r = length(vLocal);
          float ang = atan(vLocal.y, vLocal.x) - uTiltRad;

          // Silky organic prismatic optical diffraction rays (zero cogwheel sawtooth!)
          float fan1 = exp(-pow(sin((ang - 0.12) * 0.5), 2.0) * 6.5);
          float fan2 = exp(-pow(sin((ang - 3.26) * 0.5), 2.0) * 6.5);
          float fans = fan1 + fan2 * 0.92;
          float rayA = pow(0.5 + 0.5 * sin(ang * 13.0 + uTime * 1.1), 2.2);
          float rayB = pow(0.5 + 0.5 * sin(ang * 23.0 - uTime * 1.7 + 1.4), 2.6);
          float rayC = pow(0.5 + 0.5 * cos(ang * 7.0 + uTime * 0.6), 1.6);
          float fineRays = 0.18 + 0.52 * rayA + 0.42 * rayB;
          float rMax = 3.45 + 1.65 * rayC + 0.75 * rayA;
          float radialEnv = smoothstep(1.60, 2.35, r) * (1.0 - smoothstep(2.45, rMax, r));

          float spec = fract(ang * 0.65 + (r - 1.55) * 0.10 + uTime * 0.18);
          vec3 rainbow = mix(uColOrange, uColGold, smoothstep(0.0, 0.18, spec));
          rainbow = mix(rainbow, uColLime, smoothstep(0.18, 0.36, spec));
          rainbow = mix(rainbow, uColCyan, smoothstep(0.36, 0.58, spec));
          rainbow = mix(rainbow, uColViolet, smoothstep(0.58, 0.78, spec));
          rainbow = mix(rainbow, uColMagenta, smoothstep(0.78, 1.0, spec));

          float alpha = fans * fineRays * radialEnv * 0.36 * clamp(uFlareIntensity * 0.85, 0.0, 2.0)
                      * (1.0 + 0.65 * uOverdrive + 0.50 * uPulse) * uIgniteArc * (1.0 - smoothstep(0.72, 0.99, uCollapse));
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(rainbow * 1.15, clamp(alpha, 0.0, 0.88));
        }
      `
			}));
			this.prismFanMesh = new three.Mesh(geo, mat);
			this.prismFanMesh.renderOrder = 9;
			this.coreGroup.add(this.prismFanMesh);
		}
		_buildJewelStarFlares() {
			const geo = this._track(new three.PlaneGeometry(1, 1));
			const count = 32;
			const aFlare = /* @__PURE__ */ new Float32Array(128);
			const aMeta = /* @__PURE__ */ new Float32Array(96);
			const anchors = [
				[
					2.55,
					1.65,
					.55,
					3.65
				],
				[
					-2.65,
					-1.68,
					.55,
					3.1
				],
				[
					3.85,
					2.45,
					.42,
					2.45
				],
				[
					-1.75,
					4.35,
					.6,
					2.85
				],
				[
					1.85,
					-4.15,
					.6,
					2.35
				],
				[
					-4.1,
					.45,
					.48,
					2.15
				]
			];
			let seed = 9103;
			const rand = () => {
				seed = seed * 16807 % 2147483647;
				return (seed - 1) / 2147483646;
			};
			for (let i = 0; i < count; i++) {
				if (i < anchors.length) {
					aFlare[i * 4] = anchors[i][0];
					aFlare[i * 4 + 1] = anchors[i][1];
					aFlare[i * 4 + 2] = anchors[i][2];
					aFlare[i * 4 + 3] = anchors[i][3];
				} else {
					const ang = rand() * Math.PI * 2;
					const r = 2.6 + rand() * 5.2;
					aFlare[i * 4] = Math.cos(ang) * r;
					aFlare[i * 4 + 1] = Math.sin(ang) * r;
					aFlare[i * 4 + 2] = (rand() - .5) * 2.2;
					aFlare[i * 4 + 3] = i < 16 ? 1.15 + rand() * .85 : .55 + rand() * .65;
				}
				aMeta[i * 3] = rand() * Math.PI * 2;
				aMeta[i * 3 + 1] = i < 6 ? .558 : (rand() - .5) * .7;
				aMeta[i * 3 + 2] = i % 4;
			}
			geo.setAttribute("aFlare", new three.InstancedBufferAttribute(aFlare, 4));
			geo.setAttribute("aMeta", new three.InstancedBufferAttribute(aMeta, 3));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uPhaseTime: { value: 0 },
					uIgniteDisk: { value: 1 },
					uOverdrive: { value: 0 },
					uCollapse: { value: 0 },
					uPulse: { value: 0 },
					uFlareIntensity: { value: this.params.flareIntensity },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColGold: { value: this.params.colors.gold }
				},
				vertexShader: `
        attribute vec4 aFlare;
        attribute vec3 aMeta;
        uniform float uTime;
        uniform float uPhaseTime;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uPulse;
        varying vec2 vUv;
        varying float vTwinkle;
        varying float vRot;
        void main() {
          vUv = uv;
          float fAng = -uPhaseTime * (0.14 + 0.20 * fract(aMeta.x * 1.7));
          float fc = cos(fAng), fs = sin(fAng);
          vec3 fPos = aFlare.xyz * (1.0 - 0.52 * uCollapse);
          fPos.xy = mat2(fc, -fs, fs, fc) * fPos.xy;
          fPos.z += sin(uTime * 2.4 + aMeta.x) * 0.28;

          vRot = aMeta.y + sin(uTime * 2.6 + aMeta.x) * 0.18;
          vTwinkle = 0.64 + 0.46 * sin(uTime * 6.5 + aMeta.x);
          vec4 mvCenter = modelViewMatrix * vec4(fPos, 1.0);
          float modelScale = max(length(modelMatrix[0].xyz), 0.0001);
          float sc = aFlare.w * (1.0 + 0.55 * uOverdrive + 0.35 * uPulse) * (0.86 + 0.22 * sin(uTime * 4.8 + aMeta.x)) * modelScale;
          vec3 mvFO = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vTwinkle *= smoothstep(1.18, 1.52, length(mvCenter.xy - mvFO.xy) / modelScale);
          mvCenter.xy += position.xy * sc;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
				fragmentShader: `
        uniform float uIgniteDisk;
        uniform float uOverdrive;
        uniform float uCollapse;
        uniform float uFlareIntensity;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColGold;
        varying vec2 vUv;
        varying float vTwinkle;
        varying float vRot;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float c = cos(vRot), s = sin(vRot);
          vec2 rp = mat2(c, -s, s, c) * p;
          float d = length(p);
          if (d > 1.0) discard;

          float edgeEnv = 1.0 - smoothstep(0.62, 0.96, d);
          float spikeH = exp(-abs(rp.y) * 40.0) * exp(-abs(rp.x) * 1.45) * edgeEnv;
          float spikeV = exp(-abs(rp.x) * 38.0) * exp(-abs(rp.y) * 2.85) * edgeEnv;
          float diag1 = exp(-abs(rp.x + rp.y) * 34.0) * exp(-abs(rp.x - rp.y) * 5.2) * 0.48 * edgeEnv;
          float diag2 = exp(-abs(rp.x - rp.y) * 34.0) * exp(-abs(rp.x + rp.y) * 5.2) * 0.48 * edgeEnv;
          float core = exp(-d * d * 38.0) * 1.05;

          vec3 col = vec3(1.0, 0.99, 0.95) * (core + (spikeH + spikeV) * 0.78);
          col += uColCyan * exp(-abs(rp.y) * 24.0) * exp(-abs(rp.x - 0.28) * 3.0) * 1.08 * edgeEnv;
          col += uColMagenta * exp(-abs(rp.y) * 24.0) * exp(-abs(rp.x + 0.28) * 3.0) * 1.08 * edgeEnv;
          col += uColGold * (diag1 + diag2) * 0.95;

          float mask = clamp(core + spikeH + spikeV + diag1 + diag2, 0.0, 1.0);
          float alpha = mask * vTwinkle * clamp(uFlareIntensity * 0.90, 0.0, 2.0)
                      * (0.95 + 0.50 * uOverdrive) * uIgniteDisk * (1.0 - smoothstep(0.80, 1.0, uCollapse));
          if (alpha < 0.012) discard;
          gl_FragColor = vec4(col * min(alpha, 1.3), clamp(alpha, 0.0, 0.98));
        }
      `
			}));
			const mesh = new three.InstancedMesh(geo, mat, count);
			const dummy = new three.Matrix4();
			for (let i = 0; i < count; i++) mesh.setMatrixAt(i, dummy);
			mesh.frustumCulled = false;
			mesh.renderOrder = 30;
			this.starFlaresMesh = mesh;
			this.group.add(mesh);
		}
		_buildSingularityRiftAndNova() {
			const geo = this._track(new three.PlaneGeometry(23, 23, 1, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uIntroRift: { value: 0 },
					uPinch: { value: 0 },
					uIntroBurst: { value: 0 },
					uCollapse: { value: 0 },
					uFinale: { value: 0 },
					uFinaleIntensity: { value: this.params.finaleIntensity },
					uTiltRad: { value: three.MathUtils.degToRad(this.params.tiltDeg) },
					uBrush: { value: this._brushTex },
					uColGold: { value: this.params.colors.gold },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColLime: { value: this.params.colors.lime },
					uColViolet: { value: this.params.colors.violet }
				},
				vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uIntroRift;
        uniform float uPinch;
        uniform float uIntroBurst;
        uniform float uCollapse;
        uniform float uFinale;
        uniform float uFinaleIntensity;
        uniform float uTiltRad;
        uniform sampler2D uBrush;
        uniform vec3 uColGold;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColLime;
        uniform vec3 uColViolet;
        varying vec2 vLocal;

        void main() {
          if (uIntroRift < 0.005 && uIntroBurst < 0.005 && uCollapse < 0.15 && uFinale < 0.005) discard;

          vec2 p = vLocal;
          float r = length(p);
          float ang = atan(p.y, p.x);
          float u = fract(ang / 6.2831853 + 0.5);

          float ca = cos(uTiltRad), sa = sin(uTiltRad);
          vec2 rp = vec2(p.x * ca + p.y * sa, -p.x * sa + p.y * ca);

          float logR = log(max(r, 0.06));
          float spiralU = fract(u * 2.0 + logR * 0.48 - uTime * 0.65);
          float b1 = texture2D(uBrush, vec2(fract(u * 3.0 - uTime * 0.65), fract(r * 0.22))).r;
          float b2 = texture2D(uBrush, vec2(spiralU, fract(r * 0.34))).g;
          float ridge = texture2D(uBrush, vec2(fract(u * 4.0 + logR * 0.58 - uTime * 0.85), fract(r * 0.26))).a;
          float dryArc = smoothstep(0.20, 0.72, b1 * 0.48 + b2 * 0.56);

          vec3 col = vec3(0.0);
          float totalA = 0.0;

          // Act 1A: Dimensional Rift Tear + Violent Inward Suction + 0.12s Vacuum Compression Pinch!
          if (uIntroRift > 0.005) {
            float env = smoothstep(0.0, 0.10, uIntroRift) * (1.0 - smoothstep(0.96, 1.0, uIntroRift));
            float compress = mix(1.0, 0.22, uPinch);
            float riftLen = mix(0.65, 6.2, smoothstep(0.04, 0.72, uIntroRift)) * compress;
            float riftMain = exp(-abs(rp.y) * mix(22.0, 42.0, uPinch)) * exp(-abs(rp.x) / max(riftLen, 0.15));
            float riftCross = exp(-abs(rp.x) * mix(24.0, 42.0, uPinch)) * exp(-abs(rp.y) / (riftLen * 0.42)) * 0.65;
            // Blinding compressed singularity speck during vacuum hit-stop!
            float pinpoint = exp(-r * r * mix(14.0, 1.8, uIntroRift)) * (1.25 + 1.15 * uPinch);

            float inR = mix(7.2, 0.18, pow(uIntroRift, 1.35));
            float inRing = exp(-pow((r - inR) / 0.22, 2.0)) * (0.28 + 0.95 * dryArc);
            float spiralStreams = smoothstep(0.45, 0.85, ridge) * pow(0.5 + 0.5 * sin((ang + logR * 2.8) * 6.0 - uTime * 8.5), 2.2);
            float streamEnv = smoothstep(inR + 3.0, inR * 0.55, r) * smoothstep(0.14, 0.85, r) * (1.0 - 0.65 * uPinch);

            vec3 riftCol = mix(uColGold, vec3(1.0, 0.99, 0.92), smoothstep(0.0, 0.45, riftMain + pinpoint));
            riftCol += uColCyan * exp(-abs(rp.y) * 16.0) * exp(-abs(rp.x - 1.4 * compress) * 0.55) * 0.95;
            riftCol += uColMagenta * exp(-abs(rp.y) * 16.0) * exp(-abs(rp.x + 1.4 * compress) * 0.55) * 0.95;

            vec3 swirlCol = mix(uColCyan, uColMagenta, 0.5 + 0.5 * sin(ang * 2.0 + logR * 3.0 - uTime * 5.5));
            swirlCol = mix(swirlCol, uColGold, 0.35 * smoothstep(0.55, 0.90, b2));

            col += riftCol * (riftMain + riftCross + pinpoint) * env * 1.25;
            col += swirlCol * (inRing * 1.05 + spiralStreams * streamEnv * 0.95) * env;
            totalA += (riftMain + riftCross + pinpoint + inRing + spiralStreams * streamEnv * 0.78) * env;
          }

          // Act 1B: Sweeping Relativistic Rupture Shockwave
          if (uIntroBurst > 0.005) {
            float tB = clamp(uIntroBurst, 0.0, 1.0);
            float fadeB = (1.0 - smoothstep(0.48, 1.0, tB));
            float burstR = mix(1.20, 8.6, pow(tB, 0.62)) + (b1 - 0.5) * 0.48;
            float dB = r - burstR;
            float sweepArc = smoothstep(0.16, 0.68, b1 * 0.48 + ridge * 0.62);
            float shock = exp(-pow(dB / (dB > 0.0 ? 0.10 : 0.56), 2.0)) * sweepArc * smoothstep(1.18, 1.40, r);

            float specB = fract(u * 2.0 + tB * 0.6);
            vec3 burstCol = mix(uColGold * 1.18, uColCyan * 1.20, smoothstep(0.0, 0.42, specB));
            burstCol = mix(burstCol, uColMagenta * 1.22, smoothstep(0.42, 0.80, specB));
            burstCol = mix(burstCol, uColLime * 1.10, smoothstep(0.80, 1.0, specB));

            col += burstCol * shock * fadeB * 1.45;
            totalA += shock * fadeB;
          }

          // Act 3: Accelerating Implosion Ring + Razor Diamond Singularity Pinch right into detonation
          if (uCollapse > 0.14 && uFinale < 0.015) {
            float cEnv = smoothstep(0.14, 0.82, uCollapse) * (1.0 - smoothstep(0.0, 0.015, uFinale));
            float inR = mix(3.9, 0.14, uCollapse);
            float inRing = exp(-pow((r - inR) / mix(0.46, 0.18, uCollapse), 2.0)) * (0.52 + 0.58 * dryArc);
            // Razor-tight blinding diamond pinpoint (never a flat marshmallow circle!)
            float pinchCore = exp(-r * r * mix(6.5, 16.0, uPinch)) * (smoothstep(0.50, 1.0, uCollapse) * 1.45 + uPinch * 1.85);
            float pinchHalo = exp(-r * 1.85) * (smoothstep(0.55, 1.0, uCollapse) * 0.65 + uPinch * 0.85);
            float pinchBladeH = exp(-abs(rp.y) * 26.0) * exp(-abs(rp.x) / (1.8 + 3.4 * uPinch)) * uPinch;
            float pinchBladeV = exp(-abs(rp.x) * 28.0) * exp(-abs(rp.y) / (1.2 + 2.4 * uPinch)) * uPinch;
            vec3 hawkingCol = mix(uColGold, mix(uColCyan, uColMagenta, 0.5 + 0.5 * sin(ang * 3.0 + uTime * 8.0)), 0.55);
            col += hawkingCol * (inRing * cEnv * 1.40 + pinchHalo * 1.35)
                 + vec3(1.0, 0.99, 0.94) * (pinchCore + (pinchBladeH + pinchBladeV) * 1.45)
                 + uColCyan * exp(-abs(rp.y) * 14.0) * exp(-abs(rp.x - 1.2) * 0.6) * uPinch * 1.10
                 + uColMagenta * exp(-abs(rp.y) * 14.0) * exp(-abs(rp.x + 1.2) * 0.6) * uPinch * 1.10;
            totalA += inRing * cEnv * 0.92 + pinchCore + pinchHalo * 0.72 + (pinchBladeH + pinchBladeV) * 0.90;
          }

          // Act 4: Dual Staggered Supernova Shockwaves + Radial Blast Speedlines (smooth cubic ease-out, spotless by 9.95s)
          if (uFinale > 0.002 && uFinale < 0.96 && uFinaleIntensity > 0.005) {
            float finScale = clamp(uFinaleIntensity, 0.0, 2.0);
            float quadEnv = 1.0 - smoothstep(8.4, 11.2, r);
            float organicWobble1 = sin(ang * 5.0 + uFinale * 4.0) * 0.14 + cos(ang * 9.0 - uFinale * 3.0) * 0.07;
            float organicWobble2 = cos(ang * 6.0 - uFinale * 5.0) * 0.12 + sin(ang * 10.0 + uFinale * 2.5) * 0.06;

            // Primary blazing white-gold -> rainbow supernova shockwave (alias-free smooth crest!)
            float t1 = clamp(uFinale / 0.72, 0.0, 1.0);
            float e1 = 1.0 - pow(1.0 - t1, 2.6);
            float fade1 = (1.0 - smoothstep(0.46, 0.98, t1)) * quadEnv * finScale;
            float r1 = mix(0.35, 10.2, e1) + organicWobble1;
            float d1 = r - r1;
            float wave1 = exp(-pow(d1 / (d1 > 0.0 ? 0.20 : 0.84), 2.0)) * (0.48 + 0.78 * dryArc);
            float crest1 = exp(-pow(d1 / 0.14, 2.0)) * 1.15;

            float spec1 = fract(u * 2.0 + r * 0.12 - t1 * 0.85);
            vec3 col1 = mix(uColGold * 1.25, uColCyan * 1.28, smoothstep(0.0, 0.34, spec1));
            col1 = mix(col1, uColMagenta * 1.28, smoothstep(0.34, 0.68, spec1));
            col1 = mix(col1, uColLime * 1.18, smoothstep(0.68, 1.0, spec1));
            col1 = mix(col1, vec3(1.0, 0.99, 0.94), clamp(crest1 * 0.78, 0.0, 0.92));

            col += col1 * (wave1 * 1.55 + crest1 * 0.85) * fade1;
            totalA += (wave1 + crest1 * 0.65) * fade1;

            // Secondary harmonic aftershock ring (0.085s behind primary for double-punch anime weight!)
            if (uFinale > 0.065) {
              float t2 = clamp((uFinale - 0.065) / 0.78, 0.0, 1.0);
              float e2 = 1.0 - pow(1.0 - t2, 2.4);
              float fade2 = smoothstep(0.0, 0.05, t2) * (1.0 - smoothstep(0.44, 0.96, t2)) * quadEnv * finScale;
              float r2 = mix(0.24, 8.6, e2) + organicWobble2;
              float d2 = r - r2;
              float wave2 = exp(-pow(d2 / (d2 > 0.0 ? 0.17 : 0.66), 2.0)) * (0.44 + 0.72 * ridge);
              vec3 col2 = mix(uColViolet * 1.25, uColCyan * 1.25, 0.5 + 0.5 * sin(ang * 3.0 - t2 * 5.0));
              col2 = mix(col2, uColGold * 1.22, smoothstep(0.55, 0.92, ridge));
              col += col2 * wave2 * fade2 * 1.38;
              totalA += wave2 * fade2 * 0.85;
            }

            // Blazing 360-degree radial impact burst rays at initial detonation (0..0.44s)
            if (uFinale < 0.38) {
              float tR = clamp(uFinale / 0.38, 0.0, 1.0);
              float eR = 1.0 - pow(1.0 - tR, 2.4);
              float raySpan = mix(1.4, 9.6, eR);
              float rayInner = mix(0.15, 3.8, tR);
              float rayRadEnv = smoothstep(rayInner, rayInner + 1.4, r) * (1.0 - smoothstep(raySpan * 0.55, raySpan, r)) * quadEnv;
              float burstPattern = pow(0.5 + 0.5 * sin(ang * 24.0 + 0.7), 6.0) * 0.75
                                 + pow(0.5 + 0.5 * sin(ang * 37.0 - 1.3), 8.0) * 0.65;
              float rayFade = (1.0 - smoothstep(0.18, 1.0, tR)) * finScale;
              vec3 rayCol = mix(vec3(1.0, 0.99, 0.92), mix(uColCyan, uColMagenta, 0.5 + 0.5 * sin(ang * 4.0)), smoothstep(1.5, 6.5, r));
              float rayVal = burstPattern * rayRadEnv * rayFade * 1.45;
              col += rayCol * rayVal;
              totalA += rayVal * 0.78;
            }

            // Smooth central white-hot afterglow dissolving cleanly
            float tailStar = exp(-r * r * mix(1.4, 12.0, clamp(uFinale / 0.45, 0.0, 1.0)))
                           * (1.0 - smoothstep(0.04, 0.42, uFinale)) * 1.15 * finScale;
            col += vec3(1.0, 0.98, 0.92) * tailStar;
            totalA += tailStar;
          }

          if (totalA < 0.01) discard;
          gl_FragColor = vec4(min(col, vec3(2.2)), clamp(totalA, 0.0, 0.98));
        }
      `
			}));
			this.eventRingMesh = new three.Mesh(geo, mat);
			this.eventRingMesh.renderOrder = 32;
			this.group.add(this.eventRingMesh);
		}
		_buildSupernovaStardust() {
			const geo = this._track(new three.PlaneGeometry(1, 1));
			const count = this.quality === "low" ? 120 : this.quality === "medium" ? 180 : 240;
			const lanceCount = Math.floor(count * .42);
			const aDir = new Float32Array(count * 4);
			const aMeta = new Float32Array(count * 4);
			const aKind = new Float32Array(count);
			let seed = 61209;
			const rand = () => {
				seed = seed * 16807 % 2147483647;
				return (seed - 1) / 2147483646;
			};
			for (let i = 0; i < count; i++) {
				const isLance = i < lanceCount;
				const theta = rand() * Math.PI * 2;
				const phi = Math.acos(2 * rand() - 1);
				const dx = Math.sin(phi) * Math.cos(theta);
				const dy = Math.cos(phi) * (isLance ? .78 : .85);
				const dz = Math.sin(phi) * Math.sin(theta);
				const len = Math.hypot(dx, dy, dz) || 1;
				aDir[i * 4] = dx / len;
				aDir[i * 4 + 1] = dy / len;
				aDir[i * 4 + 2] = dz / len;
				aDir[i * 4 + 3] = isLance ? 4.8 + rand() * 6.8 : 2.8 + rand() * 7.6;
				aMeta[i * 4] = isLance ? .34 + rand() * .46 : .24 + rand() * .74;
				aMeta[i * 4 + 1] = i % 6;
				aMeta[i * 4 + 2] = rand() * Math.PI * 2;
				aMeta[i * 4 + 3] = isLance ? .48 + rand() * .26 : .72 + rand() * .24;
				aKind[i] = isLance ? 1 : 0;
			}
			geo.setAttribute("aDir", new three.InstancedBufferAttribute(aDir, 4));
			geo.setAttribute("aMeta", new three.InstancedBufferAttribute(aMeta, 4));
			geo.setAttribute("aKind", new three.InstancedBufferAttribute(aKind, 1));
			const mat = this._regMat(new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				depthTest: true,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				uniforms: {
					uTime: { value: 0 },
					uFinale: { value: 0 },
					uFinaleIntensity: { value: this.params.finaleIntensity },
					uColCyan: { value: this.params.colors.cyan },
					uColMagenta: { value: this.params.colors.magenta },
					uColGold: { value: this.params.colors.gold },
					uColLime: { value: this.params.colors.lime },
					uColViolet: { value: this.params.colors.violet },
					uColOrange: { value: this.params.colors.orange }
				},
				vertexShader: `
        attribute vec4 aDir;
        attribute vec4 aMeta;
        attribute float aKind;
        uniform float uTime;
        uniform float uFinale;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vPal;
        varying float vKind;
        void main() {
          vUv = uv;
          vPal = aMeta.y;
          vKind = aKind;
          float lt = clamp(uFinale / max(aMeta.w, 0.2), 0.0, 1.0);
          float modelScale = max(length(modelMatrix[0].xyz), 0.0001);

          if (aKind > 0.5) {
            // High-velocity radial blast lances with smooth exponential cosmic drag (zero stall!)
            float dragCurve = (1.0 - exp(-4.2 * lt)) / 0.985004;
            float dist = aDir.w * dragCurve;
            vec3 center = aDir.xyz * dist;
            float speedFactor = exp(-3.2 * lt);
            vAlpha = smoothstep(0.0, 0.03, lt) * (1.0 - smoothstep(0.42, 0.96, lt));

            vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
            vec3 mvDir = (modelViewMatrix * vec4(aDir.xyz, 0.0)).xyz;
            float xyLen = length(mvDir.xy);
            vec2 rad2D = xyLen > 0.001 ? (mvDir.xy / xyLen) : vec2(1.0, 0.0);
            vec2 perp2D = vec2(-rad2D.y, rad2D.x);
            float foreshorten = clamp(xyLen, 0.25, 1.0);

            float lenSc = aMeta.x * (1.2 + 5.2 * speedFactor * foreshorten) * mix(1.0, 0.32, lt) * modelScale;
            float widSc = aMeta.x * (0.28 + 0.16 * speedFactor) * mix(1.0, 0.45, lt) * modelScale;
            mvCenter.xy += rad2D * (position.x * lenSc) + perp2D * (position.y * widSc);
            gl_Position = projectionMatrix * mvCenter;
          } else {
            // Twinkling 3D diamond stardust embers with silky cubic ease-out deceleration
            float easeOut = 1.0 - pow(1.0 - lt, 2.4);
            float dist = aDir.w * easeOut;
            vec3 center = aDir.xyz * dist;
            float drift = 0.48 * (1.0 - pow(1.0 - lt, 1.8));
            center.xy += vec2(-aDir.y, aDir.x) * drift;

            float twinkle = 0.58 + 0.42 * sin(uTime * 12.0 + aMeta.z);
            vAlpha = smoothstep(0.0, 0.05, lt) * (1.0 - smoothstep(0.48, 0.96, lt)) * twinkle;

            vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
            float sc = aMeta.x * mix(1.25, 0.34, lt) * modelScale;
            mvCenter.xy += position.xy * sc;
            gl_Position = projectionMatrix * mvCenter;
          }
        }
      `,
				fragmentShader: `
        uniform float uFinaleIntensity;
        uniform vec3 uColCyan;
        uniform vec3 uColMagenta;
        uniform vec3 uColGold;
        uniform vec3 uColLime;
        uniform vec3 uColViolet;
        uniform vec3 uColOrange;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vPal;
        varying float vKind;
        void main() {
          if (vAlpha < 0.015 || uFinaleIntensity < 0.005) discard;
          float finScale = clamp(uFinaleIntensity, 0.0, 2.0);
          float finLum = mix(0.65, 1.35, clamp(finScale * 0.5, 0.0, 1.0));
          int idx = int(floor(vPal + 0.5));
          vec3 c = uColCyan;
          if (idx == 1) c = uColMagenta;
          else if (idx == 2) c = uColGold;
          else if (idx == 3) c = uColLime;
          else if (idx == 4) c = uColViolet;
          else if (idx == 5) c = uColOrange;

          if (vKind > 0.5) {
            float across = abs(vUv.y - 0.5) * 2.0;
            float spine = exp(-across * across * 16.0);
            float glow = exp(-across * across * 3.8) * 0.65;
            float along = smoothstep(0.0, 0.72, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
            float headHot = smoothstep(0.58, 0.92, vUv.x) * exp(-across * across * 10.0);
            vec3 col = mix(c * 1.35, vec3(1.0, 0.99, 0.93) * 1.65, clamp(headHot * 0.92 + spine * 0.45, 0.0, 1.0));
            float alpha = clamp((spine + glow) * along * vAlpha * finScale, 0.0, 0.98);
            if (alpha < 0.012) discard;
            gl_FragColor = vec4(col * finLum, alpha);
            return;
          }

          vec2 p = (vUv - 0.5) * 2.0;
          float d = length(p);
          if (d > 1.0) discard;

          float core = exp(-d * d * 18.0);
          float crossSpark = exp(-abs(p.y) * 22.0) * exp(-abs(p.x) * 2.4) + exp(-abs(p.x) * 22.0) * exp(-abs(p.y) * 2.4);
          float softBokeh = exp(-d * d * 3.8) * 0.45;

          vec3 col = vec3(1.0, 0.99, 0.95) * (core + crossSpark * 0.55) + c * (softBokeh + crossSpark * 0.55);
          float alpha = clamp((core + crossSpark * 0.55 + softBokeh) * vAlpha * finScale, 0.0, 0.96);
          if (alpha < 0.012) discard;
          gl_FragColor = vec4(col * 1.28 * finLum, alpha);
        }
      `
			}));
			const mesh = new three.InstancedMesh(geo, mat, count);
			const dummy = new three.Matrix4();
			for (let i = 0; i < count; i++) mesh.setMatrixAt(i, dummy);
			mesh.frustumCulled = false;
			mesh.renderOrder = 34;
			this.stardustMesh = mesh;
			this.group.add(mesh);
		}
		getPhaseInfo(t = this.time) {
			const cyc = (t % this.duration + this.duration) % this.duration;
			if (cyc < .56) return {
				phase: 1,
				label: "Act 1A · 次元裂縫與真空壓縮"
			};
			if (cyc < 1.85) return {
				phase: 1,
				label: "Act 1B · 奇點白熱爆開與雙極噴流"
			};
			if (cyc < 7.2) return {
				phase: 2,
				label: "Act 2 · 3D七彩吸積盤與潮汐脈動"
			};
			if (cyc < 8.74) return {
				phase: 3,
				label: "Act 3 · 空間裂解過載與終極坍縮"
			};
			return {
				phase: 4,
				label: "Act 4 · 反向超新星與星塵餘韻"
			};
		}
		setParam(key, value) {
			if (key in this.params) {
				this.params[key] = value;
				if (key === "tiltDeg") {
					const rad = three.MathUtils.degToRad(value);
					this.tiltedGroup.rotation.z = rad;
					for (const m of this._shaderMaterials) if (m.uniforms.uTiltRad) m.uniforms.uTiltRad.value = rad;
				} else if (key === "coreScale") this.coreGroup.scale.setScalar(value);
				else if (key === "ribbonIntensity") {
					for (const m of this._shaderMaterials) if (m.uniforms.uRibbonIntensity) m.uniforms.uRibbonIntensity.value = value;
				} else if (key === "splashIntensity") {
					for (const m of this._shaderMaterials) if (m.uniforms.uSplashIntensity) m.uniforms.uSplashIntensity.value = value;
				} else if (key === "flareIntensity") {
					for (const m of this._shaderMaterials) if (m.uniforms.uFlareIntensity) m.uniforms.uFlareIntensity.value = value;
				} else if (key === "jetIntensity") {
					for (const m of this._shaderMaterials) if (m.uniforms.uJetIntensity) m.uniforms.uJetIntensity.value = value;
				} else if (key === "finaleIntensity") {
					for (const m of this._shaderMaterials) if (m.uniforms.uFinaleIntensity) m.uniforms.uFinaleIntensity.value = value;
				}
			}
		}
		setColor(slot, hex) {
			if (this.params.colors[slot]) this.params.colors[slot].set(hex);
		}
		_computeTimelineState(cyc) {
			const W = 1.54;
			let phaseTime = cyc;
			if (cyc > 7.2 && cyc <= 8.74) {
				const s = (cyc - 7.2) / W;
				phaseTime = cyc + 2.6 * W / 3 * s * s * s;
			} else if (cyc > 8.74) phaseTime = cyc + 2.6 * W / 3 + 2.6 * (cyc - 8.74);
			const introRift = cyc < .58 ? three.MathUtils.clamp(cyc / .56, 0, 1) : 0;
			const introPinch = cyc >= .4 && cyc < .57 ? Math.sin(three.MathUtils.clamp((cyc - .4) / .16, 0, 1) * Math.PI * .85) : 0;
			const introBurst = cyc >= .56 && cyc < 1.48 ? three.MathUtils.clamp((cyc - .56) / .92, 0, 1) : 0;
			let tidalPulse = 0;
			let tidalArcT = -1;
			if (cyc >= 2.25 && cyc < 7.2) {
				const beatCycle = (cyc - 2.25) % 1.8;
				const beatNorm = beatCycle / 1.8;
				if (beatCycle < .85) {
					const b = beatCycle / .85;
					tidalPulse = Math.exp(-b * 4.2) * three.MathUtils.smoothstep(b, 0, .08);
					tidalArcT = b;
				}
				tidalPulse = Math.max(tidalPulse, .22 * Math.sin(beatNorm * Math.PI));
			}
			const overdrive = cyc > 7.2 && cyc < 8.74 ? three.MathUtils.smoothstep(cyc, 7.2, 8.1) : 0;
			const cp = three.MathUtils.clamp((cyc - 8.12) / .618, 0, 1);
			const collapse = cyc < 8.74 ? cp * cp : 1;
			const endPinch = cyc >= 8.54 && cyc < 8.74 ? Math.pow(three.MathUtils.clamp((cyc - 8.54) / .195, 0, 1), 2) : 0;
			const pinch = Math.max(introPinch, endPinch);
			const finale = cyc >= 8.74 ? three.MathUtils.clamp((cyc - 8.74) / 1.22, 0, 1) : 0;
			const finGain = this.params.finaleIntensity;
			let flashT = -1, flashStrength = 0;
			if (cyc >= .56 && cyc < .96) {
				flashT = (cyc - .56) / .4;
				flashStrength = 1.08;
			} else if (cyc >= 8.74 && cyc < 9.2) {
				flashT = (cyc - 8.74) / .46;
				flashStrength = 1.68 * finGain;
			}
			let arcT = -1, arcIntensity = 0, arcExpand = 1;
			if (cyc >= .56 && cyc < 1.46) {
				arcT = (cyc - .56) / .9;
				arcIntensity = 1;
				arcExpand = 1;
			} else if (cyc >= 8.74 && cyc < 9.58) {
				arcT = (cyc - 8.74) / .84;
				arcIntensity = 1.48 * finGain;
				arcExpand = 1.38;
			} else if (tidalArcT >= 0 && tidalArcT < 1) {
				arcT = tidalArcT;
				arcIntensity = .45;
				arcExpand = 1;
			}
			let coreScaleMult = .001;
			if (cyc < .56) coreScaleMult = .001;
			else if (cyc < .72) {
				const p = (cyc - .56) / .16;
				coreScaleMult = 1.22 * (1 - Math.pow(1 - p, 3));
			} else if (cyc < 1.14) {
				const p = (cyc - .72) / .42;
				coreScaleMult = 1.22 - .22 * three.MathUtils.smoothstep(p, 0, 1);
			} else if (cyc < 7.2) coreScaleMult = 1;
			else if (cyc < 8.12) coreScaleMult = 1 + .08 * three.MathUtils.smoothstep(cyc, 7.2, 8.12);
			else if (cyc < 8.74) coreScaleMult = Math.max(.001, 1.08 * (1 - cp * cp));
			const igniteCore = three.MathUtils.smoothstep(cyc, .55, .76);
			const igniteJet = three.MathUtils.smoothstep(cyc, .56, .82);
			const igniteDisk = three.MathUtils.smoothstep(cyc, .57, 1.08);
			const igniteHalo = three.MathUtils.smoothstep(cyc, .62, 1.28);
			const igniteArc = three.MathUtils.smoothstep(cyc, .64, 1.58);
			return {
				phaseTime,
				introRift,
				pinch,
				introBurst,
				tidalPulse,
				overdrive,
				collapse,
				finale,
				flashT,
				flashStrength,
				arcT,
				arcIntensity,
				arcExpand,
				coreScaleMult,
				igniteCore,
				igniteJet,
				igniteDisk,
				igniteHalo,
				igniteArc
			};
		}
		syncLensingPass(lensingPass, camera, aspect) {
			if (!lensingPass || !camera) return;
			const u = lensingPass.uniforms;
			this.group.updateWorldMatrix(true, false);
			this.group.getWorldPosition(this._tmpVec3);
			const camDist = Math.max(camera.position.distanceTo(this._tmpVec3), 2.5);
			this._tmpVec3B.copy(this._tmpVec3).project(camera);
			u.uCenter.value.set(this._tmpVec3B.x * .5 + .5, this._tmpVec3B.y * .5 + .5);
			u.uAspect.value = aspect;
			this.group.getWorldScale(this._tmpScale);
			const fovRad = three.MathUtils.degToRad(camera.fov || 44);
			const halfH = Math.tan(fovRad * .5) * camDist;
			const worldRadius = 1.36 * this.params.coreScale * Math.max(this._tmpScale.x, .001);
			u.uHorizonRadius.value = three.MathUtils.clamp(worldRadius / halfH * .5, .022, .35);
			const cyc = (this.time % this.duration + this.duration) % this.duration;
			const st = this._computeTimelineState(cyc);
			const wellFade = 1 - three.MathUtils.smoothstep(cyc, 8.7, 8.75);
			const shockFade = 1 - three.MathUtils.smoothstep(cyc, 8.95, 9.72);
			let shockWave = 0, shockRadius = 1.2;
			if (st.introBurst > .005) {
				const eB = 1 - Math.pow(1 - st.introBurst, 2.2);
				shockWave = Math.sin(st.introBurst * Math.PI) * (1 - st.introBurst * .35);
				shockRadius = three.MathUtils.lerp(1.15, 4.4, eB);
			} else if (cyc >= 8.74 && cyc < 9.66) {
				const f = three.MathUtils.clamp((cyc - 8.74) / .92, 0, 1);
				const eF = 1 - Math.pow(1 - f, 2.5);
				shockWave = Math.sin(Math.min(f * 5, 1) * Math.PI * .5) * Math.pow(1 - f, 1.25) * 1.55 * this.params.finaleIntensity;
				shockRadius = three.MathUtils.lerp(.85, 5.8, eF);
			} else if (st.tidalPulse > .08) {
				const beatCycle = (cyc - 2.25) % 1.8;
				const b = three.MathUtils.clamp(beatCycle / .85, 0, 1);
				shockWave = (1 - b) * .55;
				shockRadius = three.MathUtils.lerp(1.25, 3.6, 1 - Math.pow(1 - b, 2));
			}
			u.uTime.value = this.time * this.params.speed;
			u.uWarpStrength.value = this.params.warpStrength * (1 + .55 * st.collapse * wellFade) * shockFade;
			u.uWarpRadius.value = this.params.warpRadius * (1.18 - .25 * st.collapse);
			u.uChromaticStrength.value = this.params.chromaticStrength * (1.15 + .72 * st.collapse * wellFade + .35 * st.tidalPulse + .55 * shockWave);
			u.uIgnite.value = st.igniteCore * wellFade;
			u.uOverdrive.value = Math.max(st.overdrive, st.collapse * .95, st.tidalPulse * .45) * wellFade;
			if (u.uPinch) u.uPinch.value = cyc > 8 ? st.pinch * .35 : st.pinch;
			if (u.uShockWave) u.uShockWave.value = shockWave * shockFade;
			if (u.uShockRadius) u.uShockRadius.value = shockRadius;
			u.uColorCyan.value.copy(this.params.colors.cyan);
			u.uColorMagenta.value.copy(this.params.colors.magenta);
			u.uColorGold.value.copy(this.params.colors.gold);
		}
		setTime(t, camera) {
			this.time = (t % this.duration + this.duration) % this.duration;
			const cyc = this.time;
			const st = this._computeTimelineState(cyc);
			const scaledT = cyc * this.params.speed;
			const scaledPhaseT = st.phaseTime * this.params.speed;
			const coreAlive = st.igniteCore * (1 - three.MathUtils.smoothstep(cyc, 8.7, 8.75));
			for (let i = 0; i < this._shaderMaterials.length; i++) {
				const u = this._shaderMaterials[i].uniforms;
				if (u.uTime) u.uTime.value = scaledT;
				if (u.uPhaseTime) u.uPhaseTime.value = scaledPhaseT;
				if (u.uIgnite) u.uIgnite.value = coreAlive;
				if (u.uIgniteJet) u.uIgniteJet.value = st.igniteJet;
				if (u.uIgniteDisk) u.uIgniteDisk.value = st.igniteDisk;
				if (u.uIgniteHalo) u.uIgniteHalo.value = st.igniteHalo;
				if (u.uIgniteArc) u.uIgniteArc.value = st.igniteArc;
				if (u.uOverdrive) u.uOverdrive.value = st.overdrive;
				if (u.uCollapse) u.uCollapse.value = st.collapse;
				if (u.uPulse) u.uPulse.value = st.tidalPulse;
				if (u.uIntroRift) u.uIntroRift.value = st.introRift;
				if (u.uPinch) u.uPinch.value = st.pinch;
				if (u.uIntroBurst) u.uIntroBurst.value = st.introBurst;
				if (u.uFinale) u.uFinale.value = st.finale;
				if (u.uFlashT) u.uFlashT.value = st.flashT;
				if (u.uFlashStrength) u.uFlashStrength.value = st.flashStrength;
				if (u.uArcT) u.uArcT.value = st.arcT;
				if (u.uArcIntensity) u.uArcIntensity.value = st.arcIntensity;
				if (u.uArcExpand) u.uArcExpand.value = st.arcExpand;
			}
			const pulseScale = this.params.coreScale * st.coreScaleMult * (1 + .032 * st.overdrive * (1 - st.collapse) * Math.sin(scaledPhaseT * 7.5) + .035 * st.tidalPulse);
			this.coreGroup.scale.setScalar(pulseScale);
			const coreVis = st.coreScaleMult > .005;
			this.coreGroup.visible = coreVis;
			const notVoid = st.finale < .005;
			const jetActive = this.params.jetIntensity > .005;
			const ribActive = this.params.ribbonIntensity > .005;
			const flareActive = this.params.flareIntensity > .005;
			const finaleActive = this.params.finaleIntensity > .005;
			this.voidAuraMesh.visible = coreVis && notVoid;
			this.photonRing.visible = coreVis && notVoid && flareActive;
			this.prominencesMesh.visible = coreVis && st.igniteHalo > .005 && st.collapse < .995 && notVoid;
			this.accretionDisk.visible = st.igniteDisk > .005 && st.collapse < .995 && notVoid && ribActive;
			this.bentArchesMesh.visible = st.igniteHalo > .005 && st.collapse < .995 && notVoid;
			this.polarJetsMesh.visible = st.igniteJet > .005 && st.collapse < .995 && notVoid && jetActive;
			this.jetHelicesMesh.visible = st.igniteJet > .005 && st.collapse < .995 && notVoid && jetActive;
			this.jetMachRingsMesh.visible = st.igniteJet > .02 && st.collapse < .99 && notVoid && jetActive;
			this.allRibbonsMesh.visible = st.igniteArc > .005 && st.collapse < .995 && notVoid && ribActive;
			this.spacetimeCracksMesh.visible = (st.introRift > .005 || coreVis && st.collapse < .995) && notVoid;
			this.crystalShardsMesh.visible = st.igniteArc > .015 && st.collapse < .995 && notVoid;
			this.microStreaksMesh.visible = (st.introRift > .005 || st.igniteArc > .005 || st.collapse > .01) && st.collapse < .995 && notVoid;
			this.instantFlashMesh.visible = st.flashT >= 0 && st.flashT < 1 && st.flashStrength > .005 && flareActive;
			this.brokenArcsMesh.visible = st.arcT >= 0 && st.arcT < 1 && st.arcIntensity > .01;
			this.prismFanMesh.visible = coreVis && st.igniteArc > .015 && st.collapse < .99 && notVoid && flareActive;
			this.starFlaresMesh.visible = st.igniteDisk > .005 && st.collapse < .995 && notVoid && flareActive;
			this.eventRingMesh.visible = st.introRift > .005 || st.introBurst > .005 || st.collapse > .14 && st.finale < .015 || st.finale > .002 && st.finale < .96 && finaleActive;
			this.stardustMesh.visible = st.finale > .001 && st.finale < .97 && finaleActive;
			if (camera) {
				this.group.updateWorldMatrix(true, false);
				this.group.getWorldQuaternion(this._tmpInvQuat).invert();
				this._tmpQuat.copy(camera.quaternion).premultiply(this._tmpInvQuat);
				this.voidAuraMesh.quaternion.copy(this._tmpQuat);
				this.photonRing.quaternion.copy(this._tmpQuat);
				this.prominencesMesh.quaternion.copy(this._tmpQuat);
				this.prismFanMesh.quaternion.copy(this._tmpQuat);
				this.eventRingMesh.quaternion.copy(this._tmpQuat);
				this.instantFlashMesh.quaternion.copy(this._tmpQuat);
				this.group.getWorldPosition(this._tmpVec3);
				this._tmpCamDir.subVectors(camera.position, this._tmpVec3).applyQuaternion(this._tmpInvQuat).normalize();
				this.voidAuraMesh.position.copy(this._tmpCamDir).multiplyScalar(-.65);
				this.prismFanMesh.position.copy(this._tmpCamDir).multiplyScalar(-.48);
				this.photonRing.position.copy(this._tmpCamDir).multiplyScalar(.02);
				this.prominencesMesh.position.copy(this._tmpCamDir).multiplyScalar(.04);
				this.eventRingMesh.position.copy(this._tmpCamDir).multiplyScalar(.18);
				this.instantFlashMesh.position.copy(this._tmpCamDir).multiplyScalar(.3);
				this.tiltedGroup.updateWorldMatrix(true, false);
				this.tiltedGroup.getWorldQuaternion(this._tmpTiltedInvQuat).invert();
				this._tmpLocalCam.subVectors(camera.position, this._tmpVec3).applyQuaternion(this._tmpTiltedInvQuat).normalize();
				const horiz = Math.hypot(this._tmpLocalCam.x, this._tmpLocalCam.z);
				if (horiz > .06) this._lastEinsteinAzimuth = Math.atan2(this._tmpLocalCam.x, this._tmpLocalCam.z);
				this.einsteinGroup.rotation.y = this._lastEinsteinAzimuth;
				const poleFade = three.MathUtils.smoothstep(horiz, .14, .48);
				if (this.bentArchesMesh.material.uniforms.uPoleFade) this.bentArchesMesh.material.uniforms.uPoleFade.value = poleFade;
			}
		}
		reset(camera) {
			this.setTime(0, camera);
		}
		update(dt, camera) {
			const safeDt = dt > .05 ? .05 : dt < 0 ? 0 : dt;
			this.setTime(this.time + safeDt, camera);
		}
		dispose() {
			for (const r of this._disposables) if (r && typeof r.dispose === "function") r.dispose();
			this._disposables.length = 0;
			this._shaderMaterials.length = 0;
			if (this._brushTex) {
				RainbowBlackHoleVFX._releaseSharedBrushTexture();
				this._brushTex = null;
			}
		}
	};
	var LensingRenderPipeline = class {
		constructor(renderer, width, height) {
			this.renderer = renderer;
			this.postScene = new three.Scene();
			this.postCam = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
			this.quadGeo = new three.PlaneGeometry(2, 2);
			const sceneRtOpts = {
				minFilter: three.LinearFilter,
				magFilter: three.LinearFilter,
				format: three.RGBAFormat,
				type: renderer.extensions.has("EXT_color_buffer_float") ? three.HalfFloatType : three.UnsignedByteType,
				depthBuffer: true,
				stencilBuffer: false
			};
			this.rtScene = new three.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), sceneRtOpts);
			const frag = LocalGravitationalLensingShader.fragmentShader.replace("gl_FragColor = texture2D(tDiffuse, vUv);\n        return;", "gl_FragColor = texture2D(tDiffuse, vUv);\n        #include <colorspace_fragment>\n        return;").replace("gl_FragColor = vec4(col, 1.0);", "gl_FragColor = vec4(col, 1.0);\n      #include <colorspace_fragment>");
			this.lensingMat = new three.ShaderMaterial({
				depthTest: false,
				depthWrite: false,
				toneMapped: false,
				uniforms: three.UniformsUtils.clone(LocalGravitationalLensingShader.uniforms),
				vertexShader: LocalGravitationalLensingShader.vertexShader,
				fragmentShader: frag
			});
			this.quad = new three.Mesh(this.quadGeo, this.lensingMat);
			this.quad.frustumCulled = false;
			this.postScene.add(this.quad);
		}
		setSize(width, height) {
			this.rtScene.setSize(Math.max(1, width), Math.max(1, height));
		}
		render(scene, camera, vfx, width, height, target, face, mipLevel) {
			const r = this.renderer;
			r.setRenderTarget(this.rtScene);
			r.clear();
			r.render(scene, camera);
			this.lensingMat.uniforms.tDiffuse.value = this.rtScene.texture;
			vfx.syncLensingPass(this.lensingMat, camera, width / Math.max(1, height));
			r.setRenderTarget(target, face, mipLevel);
			r.render(this.postScene, this.postCam);
		}
		dispose() {
			this.rtScene.dispose();
			this.quadGeo.dispose();
			this.lensingMat.dispose();
		}
	};
	function normalizeRainbowBlackHoleOptions(options = {}) {
		const quality = options.quality === "low" || options.quality === "medium" ? options.quality : "high";
		return {
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			tiltDeg: finiteRange(options.tiltDeg, -90, 90, 32),
			coreScale: finiteRange(options.coreScale, .5, 1.8, 1),
			jetIntensity: finiteRange(options.jetIntensity, 0, 2, 1),
			ribbonIntensity: finiteRange(options.ribbonIntensity, 0, 2, 1.1),
			flareIntensity: finiteRange(options.flareIntensity, 0, 2, 1.2),
			finaleIntensity: finiteRange(options.finaleIntensity, 0, 2, 1),
			warpStrength: finiteRange(options.warpStrength, 0, 2, .95),
			warpRadius: finiteRange(options.warpRadius, 1.35, 3.5, 2.25),
			chromaticStrength: finiteRange(options.chromaticStrength, 0, 1.5, .45),
			gold: hexColor(options.gold, "#ffca28"),
			magenta: hexColor(options.magenta, "#ff0099"),
			cyan: hexColor(options.cyan, "#00e5ff"),
			lime: hexColor(options.lime, "#a2ff00"),
			violet: hexColor(options.violet, "#5c12ff"),
			orange: hexColor(options.orange, "#ff5500"),
			quality
		};
	}
	function createRainbowBlackHoleEffect(spec, options = {}) {
		const { duration, start, end } = RAINBOW_BLACK_HOLE;
		const lifecycle = {
			start,
			end,
			...spec.lifecycle
		};
		const group = new three.Group();
		group.name = spec.id;
		let settings = normalizeRainbowBlackHoleOptions(options);
		let elapsed = 0;
		let disposed = false;
		let viewCamera = null;
		let rendererOwner = null;
		let pipeline = null;
		const drawSize = new three.Vector2();
		const viewport = new three.Vector4();
		const scissor = new three.Vector4();
		let vfx = null;
		const buildVfx = (opts) => {
			if (vfx) {
				group.remove(vfx.group);
				vfx.dispose();
			}
			vfx = new RainbowBlackHoleVFX({
				duration,
				quality: opts.quality,
				speed: 1,
				tiltDeg: opts.tiltDeg,
				coreScale: opts.coreScale,
				jetIntensity: opts.jetIntensity,
				ribbonIntensity: opts.ribbonIntensity,
				flareIntensity: opts.flareIntensity,
				finaleIntensity: opts.finaleIntensity,
				warpStrength: opts.warpStrength,
				warpRadius: opts.warpRadius,
				chromaticStrength: opts.chromaticStrength,
				colors: {
					gold: opts.gold,
					magenta: opts.magenta,
					cyan: opts.cyan,
					lime: opts.lime,
					violet: opts.violet,
					orange: opts.orange
				}
			});
			group.add(vfx.group);
			group.scale.setScalar(opts.size);
		};
		buildVfx(settings);
		const syncPhase = () => {
			const t = Math.min(elapsed, duration);
			effect.elapsed = t;
			effect.finished = elapsed >= duration;
			effect.phase = effect.finished ? "finished" : t < lifecycle.start ? "starting" : t >= duration - lifecycle.end ? "ending" : "active";
			const active = !effect.finished;
			group.visible = active;
			if (active && vfx) vfx.setTime(t, viewCamera);
		};
		const effect = {
			group,
			settings,
			lifecycle,
			duration,
			elapsed: 0,
			phase: "starting",
			finished: false,
			update(dt, camera) {
				if (disposed) return;
				if (camera) viewCamera = camera;
				if (!(dt > 0) || !Number.isFinite(dt)) return;
				elapsed = Math.min(duration, elapsed + dt * settings.speed);
				syncPhase();
			},
			seek(time, camera) {
				if (disposed) return;
				if (camera) viewCamera = camera;
				elapsed = Math.max(0, Math.min(duration, Number.isFinite(time) ? time : 0));
				syncPhase();
			},
			reset() {
				if (disposed) return;
				elapsed = 0;
				syncPhase();
			},
			setOptions(next = {}) {
				if (disposed) return;
				const merged = normalizeRainbowBlackHoleOptions({
					...settings,
					...next
				});
				const qualityChanged = merged.quality !== settings.quality;
				settings = merged;
				effect.settings = settings;
				group.scale.setScalar(settings.size);
				if (qualityChanged) buildVfx(settings);
				else if (vfx) {
					vfx.setParam("tiltDeg", settings.tiltDeg);
					vfx.setParam("coreScale", settings.coreScale);
					vfx.setParam("jetIntensity", settings.jetIntensity);
					vfx.setParam("ribbonIntensity", settings.ribbonIntensity);
					vfx.setParam("flareIntensity", settings.flareIntensity);
					vfx.setParam("finaleIntensity", settings.finaleIntensity);
					vfx.setParam("warpStrength", settings.warpStrength);
					vfx.setParam("warpRadius", settings.warpRadius);
					vfx.setParam("chromaticStrength", settings.chromaticStrength);
					vfx.setColor("gold", settings.gold);
					vfx.setColor("magenta", settings.magenta);
					vfx.setColor("cyan", settings.cyan);
					vfx.setColor("lime", settings.lime);
					vfx.setColor("violet", settings.violet);
					vfx.setColor("orange", settings.orange);
				}
				syncPhase();
			},
			render(renderer, scene, camera) {
				viewCamera = camera;
				if (disposed || !vfx || !group.visible || effect.finished || settings.warpStrength <= .001) {
					if (!disposed && vfx && group.visible && !effect.finished) vfx.setTime(Math.min(elapsed, duration), camera);
					renderer.render(scene, camera);
					return false;
				}
				vfx.setTime(Math.min(elapsed, duration), camera);
				const target = renderer.getRenderTarget();
				const face = renderer.getActiveCubeFace();
				const mipLevel = renderer.getActiveMipmapLevel();
				const prevScissorTest = renderer.getScissorTest();
				renderer.getViewport(viewport);
				renderer.getScissor(scissor);
				let width, height;
				if (target) {
					width = target.width;
					height = target.height;
				} else {
					renderer.getDrawingBufferSize(drawSize);
					width = drawSize.x;
					height = drawSize.y;
				}
				if (!pipeline || rendererOwner !== renderer) {
					pipeline?.dispose();
					pipeline = new LensingRenderPipeline(renderer, width, height);
					rendererOwner = renderer;
				} else if (pipeline.rtScene.width !== width || pipeline.rtScene.height !== height) pipeline.setSize(width, height);
				renderer.setScissorTest(false);
				try {
					pipeline.render(scene, camera, vfx, width, height, target, face, mipLevel);
				} finally {
					renderer.setRenderTarget(target, face, mipLevel);
					renderer.setViewport(viewport);
					renderer.setScissor(scissor);
					renderer.setScissorTest(prevScissorTest);
				}
				return true;
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				effect.finished = true;
				effect.phase = "finished";
				group.visible = false;
				group.removeFromParent();
				pipeline?.dispose();
				pipeline = null;
				rendererOwner = null;
				if (vfx) {
					group.remove(vfx.group);
					vfx.dispose();
					vfx = null;
				}
			}
		};
		syncPhase();
		return effect;
	}

//#endregion
exports.LocalGravitationalLensingShader = LocalGravitationalLensingShader;
exports.RAINBOW_BLACK_HOLE = RAINBOW_BLACK_HOLE;
exports.RainbowBlackHoleVFX = RainbowBlackHoleVFX;
exports.createRainbowBlackHoleEffect = createRainbowBlackHoleEffect;
exports.normalizeRainbowBlackHoleOptions = normalizeRainbowBlackHoleOptions;
return exports;
}
