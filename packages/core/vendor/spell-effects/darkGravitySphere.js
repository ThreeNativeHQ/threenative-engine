// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/darkGravitySphere.js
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
//#region src/effects/dark-gravity-sphere-runtime.js
	const DARK_GRAVITY_SPHERE = Object.freeze({
		duration: 5.5,
		impact: 4.07,
		start: 1.21,
		end: .55
	});
	var DarkGravitySphereVFX = class DarkGravitySphereVFX {
		constructor(options, group) {
			this.duration = DARK_GRAVITY_SPHERE.duration;
			this.config = Object.assign({
				primaryColor: "#8828f0",
				rimColor: "#ff1fd4",
				coreColor: "#f8ecff",
				coolColor: "#5e1aff",
				warmColor: "#ff1464",
				voidColor: "#040108",
				scale: 1,
				gravityPower: 1,
				glowIntensity: 1,
				debrisDensity: 1,
				impactPower: 1,
				inkIntensity: 1,
				qualityMode: "cinema",
				enableSkyVortex: true
			}, options);
			this.group = group;
			this.sphereHeight = 8.36;
			this.baseRadius = 3.96;
			this.progress = 0;
			this._dummy = new three.Object3D();
			this._vA = new three.Vector3();
			this._vB = new three.Vector3();
			this._vTangent = new three.Vector3();
			this._vSide = new three.Vector3();
			this._vCamLocal = new three.Vector3();
			this._defaultCamPos = new three.Vector3(0, 5, 13);
			this._invMat = new three.Matrix4();
			this._cPrimary = new three.Color(this.config.primaryColor);
			this._cRim = new three.Color(this.config.rimColor);
			this._cCore = new three.Color(this.config.coreColor);
			this._cCool = new three.Color(this.config.coolColor);
			this._cWarm = new three.Color(this.config.warmColor);
			this._cVoid = new three.Color(this.config.voidColor);
			this._lodScale = 1;
			this._uniformSets = [];
			this._disposables = [];
			this._initProceduralTextures();
			this._buildAllLayers();
			this.applyConfig();
			this.setProgress(0);
		}
		_mulberry32(seed) {
			let a = seed >>> 0;
			return function() {
				a |= 0;
				a = a + 1831565813 | 0;
				let t = Math.imul(a ^ a >>> 15, 1 | a);
				t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
				return ((t ^ t >>> 14) >>> 0) / 4294967296;
			};
		}
		_smoothstep(e0, e1, x) {
			const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
			return t * t * (3 - 2 * t);
		}
		_easeOutCubic(x) {
			return 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
		}
		_easeInCubic(x) {
			const t = Math.max(0, Math.min(1, x));
			return t * t * t;
		}
		_easeOutBack(x) {
			const t = Math.max(0, Math.min(1, x));
			return 1 + 2.45 * Math.pow(t - 1, 3) + 1.45 * Math.pow(t - 1, 2);
		}
		_initProceduralTextures() {
			if (!DarkGravitySphereVFX._shared) {
				const sh = {
					disposables: [],
					geos: {}
				};
				const makeRadialTex = (stops) => {
					const c = document.createElement("canvas");
					c.width = 128;
					c.height = 128;
					const ctx = c.getContext("2d");
					const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
					stops.forEach(([o, col]) => g.addColorStop(o, col));
					ctx.fillStyle = g;
					ctx.fillRect(0, 0, 128, 128);
					const tex = new three.CanvasTexture(c);
					tex.needsUpdate = true;
					sh.disposables.push(tex);
					return tex;
				};
				sh.softGlowTex = makeRadialTex([
					[0, "rgba(255,255,255,1.0)"],
					[.2, "rgba(255,255,255,0.78)"],
					[.52, "rgba(255,255,255,0.22)"],
					[1, "rgba(255,255,255,0.0)"]
				]);
				const dc = document.createElement("canvas");
				dc.width = 128;
				dc.height = 128;
				const dctx = dc.getContext("2d");
				const rnd = this._mulberry32(90210);
				for (let i = 0; i < 16; i++) {
					const rx = 42 + rnd() * 44, ry = 42 + rnd() * 44, rr = 20 + rnd() * 24;
					const g = dctx.createRadialGradient(rx, ry, 2, rx, ry, rr);
					g.addColorStop(0, "rgba(210,198,184,0.42)");
					g.addColorStop(.55, "rgba(150,138,128,0.22)");
					g.addColorStop(1, "rgba(90,82,78,0.0)");
					dctx.fillStyle = g;
					dctx.beginPath();
					dctx.arc(rx, ry, rr, 0, Math.PI * 2);
					dctx.fill();
				}
				sh.dustTex = new three.CanvasTexture(dc);
				sh.dustTex.generateMipmaps = false;
				sh.dustTex.minFilter = three.LinearFilter;
				sh.dustTex.needsUpdate = true;
				sh.disposables.push(sh.dustTex);
				const nSize = 256;
				const nc = document.createElement("canvas");
				nc.width = nSize;
				nc.height = nSize;
				const nctx = nc.getContext("2d");
				const nImg = nctx.createImageData(nSize, nSize);
				const nOut = nImg.data;
				const gSize = 16;
				const gridR = /* @__PURE__ */ new Float32Array(256);
				const gridG = /* @__PURE__ */ new Float32Array(256);
				const nrnd = this._mulberry32(44100);
				for (let i = 0; i < 256; i++) {
					gridR[i] = nrnd();
					gridG[i] = nrnd();
				}
				const samplePeriodic = (grid, u, v, freq) => {
					const x = (u * freq % gSize + gSize) % gSize;
					const y = (v * freq % gSize + gSize) % gSize;
					const x0 = Math.floor(x), y0 = Math.floor(y);
					const x1 = (x0 + 1) % gSize, y1 = (y0 + 1) % gSize;
					const fx = x - x0, fy = y - y0;
					const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
					const a = grid[y0 * gSize + x0], b = grid[y0 * gSize + x1];
					const c = grid[y1 * gSize + x0], d = grid[y1 * gSize + x1];
					return a + (b - a) * sx + (c + (d - c) * sx - (a + (b - a) * sx)) * sy;
				};
				for (let y = 0; y < nSize; y++) {
					const v = y / nSize;
					for (let x = 0; x < nSize; x++) {
						const u = x / nSize;
						const idx = (y * nSize + x) * 4;
						const r1 = samplePeriodic(gridR, u, v, 4) * .65 + samplePeriodic(gridR, u, v, 8) * .35;
						const g1 = samplePeriodic(gridG, u, v, 8) * .6 + samplePeriodic(gridG, u, v, 16) * .4;
						const b1 = samplePeriodic(gridR, u, v, 16);
						nOut[idx] = Math.round(r1 * 255);
						nOut[idx + 1] = Math.round(g1 * 255);
						nOut[idx + 2] = Math.round(b1 * 255);
						nOut[idx + 3] = 255;
					}
				}
				nctx.putImageData(nImg, 0, 0);
				sh.noiseTex = new three.CanvasTexture(nc);
				sh.noiseTex.wrapS = sh.noiseTex.wrapT = three.RepeatWrapping;
				sh.noiseTex.generateMipmaps = false;
				sh.noiseTex.minFilter = three.LinearFilter;
				sh.noiseTex.needsUpdate = true;
				sh.disposables.push(sh.noiseTex);
				const rGeo = new three.SphereGeometry(1, 5, 3);
				const rPos = rGeo.attributes.position;
				const rv = new three.Vector3();
				for (let i = 0; i < rPos.count; i++) {
					rv.fromBufferAttribute(rPos, i);
					const nx = rv.x, ny = rv.y, nz = rv.z;
					const r = .76 + .28 * (Math.sin(nx * 3.9 + ny * 2.5) * Math.cos(nz * 4.3 - nx * 2.1));
					rPos.setXYZ(i, nx * r * 1.18, ny * r * .72, nz * r * .94);
				}
				rGeo.computeVertexNormals();
				sh.rockGeo = rGeo;
				sh.disposables.push(rGeo);
				const mGeo = new three.SphereGeometry(1, 5, 3);
				const mPos = mGeo.attributes.position;
				for (let i = 0; i < mPos.count; i++) {
					rv.fromBufferAttribute(mPos, i);
					const nx = rv.x, ny = rv.y, nz = rv.z;
					const n1 = Math.sin(nx * 4.1 + nz * 3.3) * .22;
					mPos.setXYZ(i, nx * (1.45 + n1), ny * .42, nz * (.95 + n1 * .8));
				}
				mGeo.computeVertexNormals();
				sh.monolithGeo = mGeo;
				sh.disposables.push(mGeo);
				DarkGravitySphereVFX._shared = sh;
			}
			this._softGlowTex = DarkGravitySphereVFX._shared.softGlowTex;
			this._dustTex = DarkGravitySphereVFX._shared.dustTex;
			this._noiseTex = DarkGravitySphereVFX._shared.noiseTex;
		}
		_createWeldedRockGeometry() {
			return DarkGravitySphereVFX._shared.rockGeo;
		}
		_sharedGeo(key, factory) {
			const geos = DarkGravitySphereVFX._shared.geos;
			if (!geos[key]) {
				const g = factory();
				geos[key] = g;
				DarkGravitySphereVFX._shared.disposables.push(g);
			}
			return geos[key];
		}
		_createStylizedRockMaterial(baseHex, emissiveStrength) {
			const uniforms = {
				uBase: { value: new three.Color(baseHex) },
				uEmissive: { value: this._cPrimary.clone() },
				uEmissiveStrength: { value: emissiveStrength }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				vertexShader: `
        varying vec3 vN;
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec3 vN;
        uniform vec3 uBase, uEmissive;
        uniform float uEmissiveStrength;
        void main() {
          vec3 N = normalize(vN);
          float key = clamp(dot(N, normalize(vec3(0.42, 0.86, 0.45))), 0.0, 1.0);
          float fill = clamp(dot(N, normalize(vec3(-0.55, 0.25, -0.45))), 0.0, 1.0);
          float rim = 1.0 - abs(N.y);
          vec3 col = uBase * (0.34 + 0.72 * key + 0.26 * fill) + uEmissive * (uEmissiveStrength * (0.65 + 0.55 * rim));
          gl_FragColor = vec4(col, 1.0);
        }
      `
			});
			mat.emissive = uniforms.uEmissive.value;
			return mat;
		}
		_buildAllLayers() {
			this._buildLayer01_MagicCircle();
			this._buildLayer02_ChannelingTendrils();
			this._buildLayer03_DarkVoidCore();
			this._buildLayer04_FresnelEventHorizonRim();
			this._buildLayer05_InternalPlasmaLightning();
			this._buildLayer08_InwardGravityStreaks();
			this._buildLayer09_RisingGroundVortexDust();
			this._buildLayer10_LevitatingOrbitalRocks();
			this._buildLayer13_GroundShatterFissures();
			this._buildLayer14_SpatialShockwaveRingAndDome();
			this._buildLayer15_ExplosiveRubbleDebris();
			this._buildLayer16_ShockwaveDustAndEmbers();
			this._buildLayer17_DarkAccretionVortexCanopy();
			this._buildLayer18_VoidEclipseSkyVortex();
			this._buildLayer19_FloatingArcaneRingAndPillar();
			this._buildLayer20_SpatialRiftAndAccretionDisks();
			this._buildLayer21_LevitatingMonolithSlabs();
			this._buildLayer22_ExternalGroundingLightning();
			this._buildLayer23_CataclysmSecondWave();
			this._buildLayer24_ShatteredDimensionShards();
			this._buildLayer26_CosmicStardustVortex();
			this._buildLayer28_PerimeterArcanePylons();
			this._buildLayer29_GroundPressureRipples();
			this._buildLayer30_ThreeStageCataclysmFinale();
			this._buildLayer31_MultiStageInkSpeedlines();
			const gGlowGeo = this._sharedGeo("groundGlow24", () => {
				const g = new three.PlaneGeometry(24, 24);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const gGlowMat = new three.MeshBasicMaterial({
				map: this._softGlowTex,
				color: this._cRim.clone(),
				transparent: true,
				opacity: 0,
				depthWrite: false,
				blending: three.AdditiveBlending
			});
			this._groundGlowDecal = new three.Mesh(gGlowGeo, gGlowMat);
			this._groundGlowDecal.position.y = .02;
			this._groundGlowDecal.renderOrder = 1;
			this.group.add(this._groundGlowDecal);
			this._disposables.push(gGlowGeo, gGlowMat);
		}
		_buildLayer01_MagicCircle() {
			const geo = this._sharedGeo("magicCircle19.6", () => {
				const g = new three.PlaneGeometry(19.6, 19.6, 1, 1);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const uniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uDraw: { value: 0 },
				uIntensity: { value: 1 },
				uFade: { value: 1 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide,
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uNoiseTex;
        uniform float uTime, uDraw, uIntensity, uFade, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm;

        mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

        float ringSweep(float normA, float prog) {
          if (prog <= 0.001) return 0.0;
          if (prog >= 0.999) return 1.0;
          return smoothstep(prog + 0.025, prog - 0.035, normA);
        }
        float ringTip(float normA, float prog) {
          if (prog <= 0.01 || prog >= 0.99) return 0.0;
          float d = abs(normA - prog);
          d = min(d, 1.0 - d) * 28.0;
          return exp(-(d * d));
        }

        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 0.99 || uDraw < 0.002) discard;

          vec2 p1 = rot(uTime * 0.30) * p;
          vec2 p2 = rot(-uTime * 0.46) * p;
          float a2 = atan(p2.y, p2.x);
          float cwA1 = fract((atan(p1.x, -p1.y) + 3.14159265) * 0.15915494);
          float cwA2 = fract((atan(p2.x, -p2.y) + 3.14159265) * 0.15915494);
          float ccwA2 = fract(1.0 - cwA2);

          float penBoost = 0.0;

          float pInner = clamp(uDraw * 4.1667, 0.0, 1.0);
          float innerRing = smoothstep(0.020, 0.005, abs(r - 0.31)) * ringSweep(cwA2, pInner);
          penBoost += ringTip(cwA2, pInner) * smoothstep(0.055, 0.0, abs(r - 0.31)) * 1.4;

          float pStar = clamp((uDraw - 0.16) * 3.125, 0.0, 1.0);
          float star = 0.0;
          if (pStar > 0.001 && r < 0.74) {
            float pStar6 = pStar * 6.0;
            vec2 axes[6];
            axes[0] = vec2( 1.0,  0.0);
            axes[1] = vec2( 0.5,  0.8660254);
            axes[2] = vec2(-0.5,  0.8660254);
            axes[3] = vec2(-1.0,  0.0);
            axes[4] = vec2(-0.5, -0.8660254);
            axes[5] = vec2( 0.5, -0.8660254);
            for (int i = 0; i < 6; i++) {
              float segProg = clamp(pStar6 - float(i), 0.0, 1.0);
              if (segProg > 0.001) {
                vec2 ax = axes[i];
                vec2 rp = vec2(ax.x * p2.x - ax.y * p2.y, ax.y * p2.x + ax.x * p2.y);
                float dy = abs(rp.y - 0.27);
                if (dy < 0.055) {
                  float xNorm = (rp.x + 0.48) * 1.0416667;
                  float inStroke = step(0.0, xNorm) * smoothstep(segProg + 0.04, segProg - 0.04, xNorm);
                  star = max(star, smoothstep(0.016, 0.004, dy) * inStroke);
                  if (segProg < 0.99) {
                    float td = (xNorm - segProg) * 14.0;
                    penBoost += exp(-(td * td)) * smoothstep(0.05, 0.0, dy) * 1.45;
                  }
                }
              }
            }
            star *= smoothstep(0.74, 0.68, r);
          }

          float pMid2 = clamp((uDraw - 0.38) * 5.5556, 0.0, 1.0);
          float midRing2 = smoothstep(0.018, 0.005, abs(r - 0.55)) * ringSweep(ccwA2, pMid2);
          penBoost += ringTip(ccwA2, pMid2) * smoothstep(0.05, 0.0, abs(r - 0.55)) * 1.3;

          float pMid1 = clamp((uDraw - 0.48) * 5.5556, 0.0, 1.0);
          float midRing1 = smoothstep(0.022, 0.006, abs(r - 0.74)) * ringSweep(cwA1, pMid1);
          penBoost += ringTip(cwA1, pMid1) * smoothstep(0.055, 0.0, abs(r - 0.74)) * 1.3;

          float spokes = 0.0;
          if (r > 0.53 && r < 0.76 && uDraw > 0.54) {
            float pSpoke = clamp((uDraw - 0.54) * 5.0, 0.0, 1.0);
            float spokeIdx = floor(cwA2 * 12.0);
            float thisSpokeProg = clamp(pSpoke * 12.0 - spokeIdx, 0.0, 1.0);
            float spokeRadTip = mix(0.55, 0.74, thisSpokeProg);
            spokes = smoothstep(0.075, 0.02, abs(sin(a2 * 6.0)))
              * smoothstep(0.54, 0.56, r)
              * smoothstep(spokeRadTip + 0.015, spokeRadTip - 0.015, r)
              * step(0.01, thisSpokeProg);
          }

          float glyph = 0.0;
          if (r > 0.745 && r < 0.885 && uDraw > 0.64) {
            float pRunes = clamp((uDraw - 0.64) * 4.1667, 0.0, 1.0);
            float runeBand = smoothstep(0.75, 0.77, r) * (1.0 - smoothstep(0.86, 0.88, r));
            float seg = floor(cwA1 * 24.0);
            float segU = fract(cwA1 * 24.0);
            float segV = (r - 0.75) * 7.6923;
            float glyphAppear = clamp(pRunes * 24.0 - seg, 0.0, 1.0);
            float glyphFlash = sin(glyphAppear * 3.14159) * step(0.01, glyphAppear) * step(glyphAppear, 0.99);
            vec2 rHash = texture2D(uNoiseTex, vec2(seg * 0.04167 + 0.02, 0.25)).rg;
            glyph = step(0.20, segU) * step(segU, 0.80) * (
              smoothstep(0.11, 0.04, abs(segU - 0.5)) * step(0.15, segV) * step(segV, 0.85) +
              smoothstep(0.13, 0.04, abs(segV - (0.34 + 0.32 * rHash.r))) +
              smoothstep(0.09, 0.03, abs(segU - segV * 0.65 - 0.18)) * step(0.42, rHash.g)
            );
            glyph = clamp(glyph, 0.0, 1.0) * runeBand * smoothstep(0.0, 0.55, glyphAppear);
            penBoost += glyph * glyphFlash * 1.35;
          }

          float pOuter = clamp((uDraw - 0.78) * 4.5455, 0.0, 1.0);
          float outerSweep = ringSweep(cwA1, pOuter);
          float outerRim = smoothstep(0.034, 0.008, abs(r - 0.90)) * outerSweep;
          float ogd = (r - 0.90) * 14.0;
          float outerGlow = exp(-(ogd * ogd)) * 0.62 * outerSweep;
          penBoost += ringTip(cwA1, pOuter) * smoothstep(0.08, 0.0, abs(r - 0.90)) * 1.65;

          float mistProg = smoothstep(0.70, 1.0, uDraw);
          float n = texture2D(uNoiseTex, p1 * 0.55 + vec2(uTime * 0.042, -uTime * 0.034)).r;
          float swirl = smoothstep(0.38, 0.85, n) * (1.0 - smoothstep(0.62, 0.90, r)) * 0.42 * mistProg;
          float darkBase = (1.0 - smoothstep(0.78, 0.94, r)) * mistProg * 0.44;

          float lineMask = clamp(outerRim + midRing1 * 0.9 + midRing2 * 0.78 + innerRing * 0.88 + glyph * 0.92 + star * 0.85 + spokes * 0.72, 0.0, 1.30);
          float drawn = lineMask + outerGlow + swirl;

          // Wide analogous hue gradient: cool electric indigo-blue outer aura -> royal violet runes -> hot crimson-magenta inner star!
          vec3 radialBase = mix(uWarm, uPrimary, smoothstep(0.25, 0.72, r));
          radialBase = mix(radialBase, uCool, smoothstep(0.68, 0.96, r) * 0.85);
          vec3 col = mix(radialBase, uRim, clamp(outerRim * 0.55 + glyph * 0.55 + star * 0.55, 0.0, 1.0));
          col = mix(col, uWarm, clamp(innerRing * 0.85 + star * 0.45, 0.0, 1.0));
          col = mix(col, uCore, clamp((lineMask - 0.80) * 0.92 + penBoost * 0.75, 0.0, 0.95));
          col *= (0.90 + 0.48 * uGlow) * uIntensity;

          vec3 finalCol = mix(vec3(0.03, 0.01, 0.05), col, clamp(drawn * 1.15 + penBoost, 0.0, 1.0));
          float alpha = clamp(max(darkBase, drawn * 0.95 + penBoost), 0.0, 0.96) * uFade;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(finalCol, alpha);
        }
      `
			});
			const mesh = new three.Mesh(geo, mat);
			mesh.position.y = .03;
			mesh.renderOrder = 2;
			this.group.add(mesh);
			this._magicCircle = {
				mesh,
				uniforms
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer02_ChannelingTendrils() {
			const group = new three.Group();
			const count = 6;
			const uniforms = {
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim;
        void main() {
          float flow = fract(vUv.x * 2.2 - uTime * 1.9);
          float pulse = smoothstep(0.0, 0.28, flow) * (1.0 - smoothstep(0.55, 1.0, flow));
          float edge = sin(vUv.y * 3.14159265);
          float endFade = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
          float alpha = edge * (0.24 + 0.76 * pulse) * endFade * uOpacity * (0.68 + 0.42 * uGlow);
          vec3 col = mix(uPrimary, uRim, pulse * 0.72 + vUv.x * 0.25);
          gl_FragColor = vec4(col * (1.05 + 0.45 * uGlow), alpha);
        }
      `
			});
			const mPos = [], mUv = [], mIdx = [];
			let vOff = 0;
			for (let i = 0; i < count; i++) {
				const pts = [];
				const baseAngle = i / count * Math.PI * 2;
				for (let s = 0; s <= 18; s++) {
					const f = s / 18;
					const rad = three.MathUtils.lerp(6.8, 1.1, Math.pow(f, .85));
					const ang = baseAngle + f * 2.35;
					pts.push(new three.Vector3(Math.cos(ang) * rad, .08 + f * (this.sphereHeight - .15), Math.sin(ang) * rad));
				}
				const curve = new three.CatmullRomCurve3(pts);
				const g = new three.TubeGeometry(curve, 20, .044, 5, false);
				const pAttr = g.attributes.position, uAttr = g.attributes.uv, idxAttr = g.index;
				for (let k = 0; k < pAttr.count; k++) {
					mPos.push(pAttr.getX(k), pAttr.getY(k), pAttr.getZ(k));
					mUv.push(uAttr.getX(k), uAttr.getY(k));
				}
				for (let k = 0; k < idxAttr.count; k++) mIdx.push(idxAttr.getX(k) + vOff);
				vOff += pAttr.count;
				g.dispose();
			}
			const mergedGeo = new three.BufferGeometry();
			mergedGeo.setAttribute("position", new three.Float32BufferAttribute(mPos, 3));
			mergedGeo.setAttribute("uv", new three.Float32BufferAttribute(mUv, 2));
			mergedGeo.setIndex(mIdx);
			const mergedMesh = new three.Mesh(mergedGeo, mat);
			mergedMesh.renderOrder = 4;
			group.add(mergedMesh);
			this._disposables.push(mergedGeo);
			this.group.add(group);
			this._tendrils = {
				group,
				uniforms
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(mat);
		}
		_buildLayer03_DarkVoidCore() {
			const geo = this._sharedGeo("voidCore_" + this.baseRadius, () => new three.SphereGeometry(this.baseRadius, 24, 18));
			const uniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPulse: { value: 0 },
				uVoid: { value: this._cVoid.clone() },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: true,
				blending: three.NormalBlending,
				side: three.FrontSide,
				vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        uniform float uTime, uPulse;
        void main() {
          vLocalPos = normalize(position);
          float ripple = sin(vLocalPos.x * 5.2 + uTime * 4.4) * cos(vLocalPos.y * 5.2 - uTime * 3.8) * sin(vLocalPos.z * 5.2 + uTime * 3.2);
          vec3 displaced = position * (1.0 + ripple * 0.022 * (0.45 + uPulse));
          vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
				fragmentShader: `
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        uniform float uTime, uOpacity, uGlow, uPulse;
        uniform vec3 uVoid, uPrimary, uRim, uCool, uWarm;

        uniform sampler2D uNoiseTex;

        void main() {
          float ndv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);

          // Fast dual-plane 256x256 Noise LUT sampling (replaces expensive 3D procedural noise3!)
          vec2 uvA = vLocalPos.xy * 0.55 + vec2(uTime * 0.14, -uTime * 0.11);
          vec2 uvB = vLocalPos.zy * 0.85 - vec2(uTime * 0.18, uTime * 0.12);
          float turb = texture2D(uNoiseTex, uvA).r * 0.62 + texture2D(uNoiseTex, uvB).g * 0.38;

          // Organic rim modulation so event horizon undulates like living dark plasma flames
          float warpedNdv = clamp(ndv + (turb - 0.5) * 0.18, 0.0, 1.0);
          // Thicker deep crimson-violet inner ring matching reference image's black -> deep wine-crimson -> glowing magenta gradient
          float crimsonBand = pow(1.0 - warpedNdv, 1.85) * smoothstep(0.08, 0.46, 1.0 - warpedNdv);
          float tightRim = pow(1.0 - warpedNdv, 4.2) * (0.78 + 0.52 * turb);

          float lowerTealMask = smoothstep(0.35, -0.75, vLocalPos.y);
          vec3 tealSheen = mix(vec3(0.04, 0.34, 0.48), mix(uCool, vec3(0.08, 0.75, 0.85), 0.55), 0.65);

          vec3 col = uVoid;
          col += mix(tealSheen, uPrimary, 0.35) * smoothstep(0.60, 0.92, turb) * (0.14 + 0.08 * uPulse) * smoothstep(0.18, 0.85, ndv);
          col += tealSheen * pow(1.0 - warpedNdv, 1.95) * lowerTealMask * (1.45 + 0.38 * uGlow);
          col += mix(uWarm, uRim, 0.58) * tightRim * (0.68 + 0.48 * (1.0 - lowerTealMask)) * (1.35 + 0.52 * uGlow);

          gl_FragColor = vec4(col, uOpacity);
        }
      `
			});
			const mesh = new three.Mesh(geo, mat);
			mesh.position.y = this.sphereHeight;
			mesh.renderOrder = 5;
			this.group.add(mesh);
			this._voidCore = {
				mesh,
				uniforms
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer04_FresnelEventHorizonRim() {
			const geo = this._sharedGeo("voidRim_" + this.baseRadius, () => new three.SphereGeometry(this.baseRadius * 1.17, 24, 16));
			const uniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCool: { value: this._cCool.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.FrontSide,
				vertexShader: `
        varying vec3 vN, vV, vLocal;
        void main() {
          vLocal = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        varying vec3 vN, vV, vLocal;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCool;

        uniform sampler2D uNoiseTex;

        void main() {
          float ndv = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
          float n = texture2D(uNoiseTex, vLocal.xy * 0.65 + vec2(uTime * 0.18, -uTime * 0.14)).r;
          float ring = smoothstep(0.04, 0.34, ndv) * (1.0 - smoothstep(0.34, 0.74, ndv));
          float flame = 0.65 + 0.65 * n;
          vec3 col = mix(uCool, uRim, smoothstep(0.14, 0.46, ndv) * 0.85 + n * 0.15);
          float alpha = ring * flame * 0.52 * uOpacity * (0.62 + 0.48 * uGlow);
          gl_FragColor = vec4(col * (1.05 + 0.42 * uGlow), alpha);
        }
      `
			});
			const mesh = new three.Mesh(geo, mat);
			mesh.position.y = this.sphereHeight;
			mesh.renderOrder = 7;
			this.group.add(mesh);
			this._rimHalo = {
				mesh,
				uniforms
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer05_InternalPlasmaLightning() {
			const group = new three.Group();
			group.position.y = this.sphereHeight;
			const coreMat = new three.SpriteMaterial({
				map: this._softGlowTex,
				color: this._cCore.clone(),
				transparent: true,
				depthWrite: false,
				depthTest: false,
				blending: three.AdditiveBlending,
				opacity: 0
			});
			const coreSprite = new three.Sprite(coreMat);
			coreSprite.position.set(0, 0, 0);
			coreSprite.renderOrder = 10;
			group.add(coreSprite);
			const haloMat = new three.SpriteMaterial({
				map: this._softGlowTex,
				color: this._cRim.clone(),
				transparent: true,
				depthWrite: false,
				depthTest: false,
				blending: three.AdditiveBlending,
				opacity: 0
			});
			const haloSprite = new three.Sprite(haloMat);
			haloSprite.position.set(0, 0, 0);
			haloSprite.renderOrder = 8;
			group.add(haloSprite);
			this._mulberry32(4242);
			const bolts = [];
			const mainSegs = 12;
			const forkSegs = 5;
			const veinDirs = [
				new three.Vector3(.05, -.98, .18).normalize(),
				new three.Vector3(-.62, .72, .32).normalize(),
				new three.Vector3(.58, .76, .28).normalize(),
				new three.Vector3(.78, -.18, .6).normalize()
			];
			for (let i = 0; i < veinDirs.length; i++) {
				const dir = veinDirs[i];
				const perp1 = new three.Vector3(-dir.z, dir.y * .25, dir.x).normalize();
				const perp2 = new three.Vector3().crossVectors(dir, perp1).normalize();
				bolts.push({
					isFork: false,
					parentIdx: -1,
					branchAt: 0,
					segs: mainSegs,
					dir,
					perp1,
					perp2,
					width: .56 + (i === 0 ? .14 : .08),
					len: .94,
					seed: i * 19.3 + 4.1,
					freq: 3.2 + i * .45
				});
			}
			for (let f = 0; f < 4; f++) {
				const parent = bolts[f];
				const forkDir = parent.dir.clone().addScaledVector(parent.perp1, (f % 2 === 0 ? 1 : -1) * .75).addScaledVector(parent.perp2, .35).normalize();
				const perp1 = new three.Vector3(-forkDir.z, forkDir.y * .2, forkDir.x).normalize();
				const perp2 = new three.Vector3().crossVectors(forkDir, perp1).normalize();
				bolts.push({
					isFork: true,
					parentIdx: f,
					branchAt: 5 + f % 3,
					segs: forkSegs,
					dir: forkDir,
					perp1,
					perp2,
					width: .3,
					len: .48,
					seed: f * 31.7,
					freq: 4.5
				});
			}
			let totalVerts = 0, totalIndices = 0;
			for (const b of bolts) {
				b.vertOffset = totalVerts;
				totalVerts += (b.segs + 1) * 2;
				totalIndices += b.segs * 6;
				b.pts = Array.from({ length: b.segs + 1 }, () => new three.Vector3());
			}
			const positions = new Float32Array(totalVerts * 3);
			const uvs = new Float32Array(totalVerts * 2);
			const indices = new Uint16Array(totalIndices);
			let iPtr = 0;
			for (const b of bolts) {
				for (let s = 0; s <= b.segs; s++) {
					const u = s / b.segs;
					const vi = b.vertOffset + s * 2;
					uvs[vi * 2] = u;
					uvs[vi * 2 + 1] = 0;
					uvs[(vi + 1) * 2] = u;
					uvs[(vi + 1) * 2 + 1] = 1;
				}
				for (let s = 0; s < b.segs; s++) {
					const v0 = b.vertOffset + s * 2;
					indices[iPtr++] = v0;
					indices[iPtr++] = v0 + 1;
					indices[iPtr++] = v0 + 2;
					indices[iPtr++] = v0 + 1;
					indices[iPtr++] = v0 + 3;
					indices[iPtr++] = v0 + 2;
				}
			}
			const ribbonGeo = new three.BufferGeometry();
			ribbonGeo.setAttribute("position", new three.BufferAttribute(positions, 3));
			ribbonGeo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
			ribbonGeo.setIndex(new three.BufferAttribute(indices, 1));
			const ribbonUniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const ribbonMat = new three.ShaderMaterial({
				uniforms: ribbonUniforms,
				transparent: true,
				depthWrite: false,
				depthTest: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm;
        void main() {
          float dist = abs(vUv.y - 0.5) * 2.0;
          float coreLine = smoothstep(0.42, 0.0, dist);
          float outerAura = exp(-dist * 3.4);
          float tipFade = smoothstep(1.0, 0.72, vUv.x);
          // Rich analogous lightning gradient: cool electric cyan-blue tips & outer halo -> hot crimson-magenta mid -> blazing starlight spine!
          vec3 baseHue = mix(uWarm, uCool, smoothstep(0.15, 0.88, vUv.x));
          vec3 col = mix(uPrimary, uRim, clamp(outerAura * 1.15, 0.0, 1.0));
          col = mix(col, mix(uRim, uCore, 0.72), coreLine * 0.78);
          float alpha = (outerAura * 0.78 + coreLine * 0.55) * tipFade * uOpacity * (0.72 + 0.35 * uGlow);
          gl_FragColor = vec4(col * (1.15 + 0.35 * uGlow), alpha);
        }
      `
			});
			const ribbonMesh = new three.Mesh(ribbonGeo, ribbonMat);
			ribbonMesh.frustumCulled = false;
			ribbonMesh.renderOrder = 9;
			group.add(ribbonMesh);
			this.group.add(group);
			this._lightning = {
				group,
				coreSprite,
				coreMat,
				haloSprite,
				haloMat,
				bolts,
				ribbonGeo,
				positions,
				ribbonUniforms
			};
			this._uniformSets.push(ribbonUniforms);
			this._disposables.push(coreMat, haloMat, ribbonGeo, ribbonMat);
		}
		_buildLayer08_InwardGravityStreaks() {
			const count = 80;
			const geo = this._sharedGeo("streakCone", () => new three.ConeGeometry(.026, .44, 4));
			geo.rotateX(Math.PI / 2);
			const uniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				vertexShader: `
        varying float vTip;
        void main() {
          // Cone tip is at +Z (+0.22), base at -Z (-0.22)
          vTip = clamp((position.z + 0.22) / 0.44, 0.0, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying float vTip;
        uniform float uOpacity, uGlow;
        uniform vec3 uPrimary, uRim;
        void main() {
          float fade = smoothstep(0.0, 0.72, vTip);
          vec3 col = mix(uPrimary, uRim, vTip * 0.85);
          gl_FragColor = vec4(col * (0.95 + 0.4 * uGlow), fade * uOpacity);
        }
      `
			});
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			inst.renderOrder = 6;
			const rnd = this._mulberry32(1337);
			const data = [];
			for (let i = 0; i < count; i++) {
				const theta = rnd() * Math.PI * 2;
				const phi = Math.acos(2 * rnd() - 1);
				data.push({
					theta,
					phi: .4 + phi * .72,
					phase: rnd(),
					speed: .9 + rnd() * .7,
					startR: 6.2 + rnd() * 4.2,
					lenScale: .65 + rnd() * .65
				});
			}
			this.group.add(inst);
			this._streaks = {
				inst,
				uniforms,
				data,
				count
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer09_RisingGroundVortexDust() {
			const group = new three.Group();
			const discGeo = this._sharedGeo("vortexDisc14.4", () => {
				const g = new three.PlaneGeometry(14.4, 14.4, 1, 1);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const discUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 }
			};
			const discMat = new three.ShaderMaterial({
				uniforms: discUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uTime, uOpacity;
        uniform sampler2D uNoiseTex;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 0.98) discard;
          float ang = atan(p.y, p.x);
          float swirl = texture2D(uNoiseTex, vec2(ang * 0.32 + r * 0.55 - uTime * 0.18, r * 0.65 - uTime * 0.12)).r;
          float swirl2 = texture2D(uNoiseTex, p * 0.65 + vec2(uTime * 0.08, -uTime * 0.06)).g;
          float ring = smoothstep(0.08, 0.40, r) * (1.0 - smoothstep(0.55, 0.96, r));
          float density = smoothstep(0.24, 0.78, swirl * 0.6 + swirl2 * 0.5) * ring;
          vec3 dustCol = mix(vec3(0.34, 0.30, 0.26), vec3(0.58, 0.52, 0.46), swirl2);
          gl_FragColor = vec4(dustCol, density * 0.74 * uOpacity);
        }
      `
			});
			const discMesh = new three.Mesh(discGeo, discMat);
			discMesh.position.y = .22;
			discMesh.renderOrder = 3;
			group.add(discMesh);
			const count = 56;
			const geo = this._sharedGeo("dustQuad1.95", () => new three.PlaneGeometry(1.95, 1.95));
			const mat = new three.MeshBasicMaterial({
				map: this._dustTex,
				color: new three.Color("#c2b29e"),
				transparent: true,
				opacity: 0,
				depthWrite: false,
				side: three.DoubleSide
			});
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			inst.renderOrder = 4;
			const rnd = this._mulberry32(7711);
			const data = [];
			for (let i = 0; i < count; i++) data.push({
				angle: rnd() * Math.PI * 2,
				radius: 5.2 + rnd() * 4.8,
				heightOffset: rnd(),
				speed: .5 + rnd() * .65,
				scale: .85 + rnd() * 1.15,
				spin: (rnd() - .5) * 1.8
			});
			group.add(inst);
			this.group.add(group);
			this._vortexDust = {
				group,
				discMesh,
				discUniforms,
				inst,
				mat,
				data,
				count
			};
			this._disposables.push(discGeo, discMat, geo, mat);
		}
		_buildLayer10_LevitatingOrbitalRocks() {
			const count = 72;
			const geo = this._createWeldedRockGeometry();
			const mat = this._createStylizedRockMaterial(2104612, .05);
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			const rnd = this._mulberry32(2026);
			const data = [];
			for (let i = 0; i < count; i++) data.push({
				angle: rnd() * Math.PI * 2,
				startR: .55 + rnd() * 2.8,
				orbitR: 4.8 + rnd() * 3.6,
				targetY: 1.2 + rnd() * 6.8,
				liftDelay: rnd() * .16,
				orbitSpeed: (.95 + rnd() * 1.25) * (rnd() > .2 ? 1 : -1),
				size: .075 + Math.pow(rnd(), 2.1) * .2,
				rotSpeed: new three.Vector3(rnd() * 3, rnd() * 3, rnd() * 3),
				flingDir: new three.Vector3(Math.cos(rnd() * Math.PI * 2), .28 + rnd() * .55, Math.sin(rnd() * Math.PI * 2)).normalize(),
				flingSpeed: 4.8 + rnd() * 5.2
			});
			this.group.add(inst);
			this._levitatingRocks = {
				inst,
				mat,
				data,
				count
			};
			this._disposables.push(mat);
		}
		_buildLayer13_GroundShatterFissures() {
			if (!DarkGravitySphereVFX._shared.crackTex) {
				const size = 768;
				const cx = size * .5, cy = size * .5;
				const maxR = size * .47;
				const chasmC = document.createElement("canvas");
				chasmC.width = chasmC.height = size;
				const glowC = document.createElement("canvas");
				glowC.width = glowC.height = size;
				const gChasm = chasmC.getContext("2d");
				const gGlow = glowC.getContext("2d");
				gChasm.lineCap = "round";
				gChasm.lineJoin = "miter";
				gGlow.lineCap = "round";
				gGlow.lineJoin = "miter";
				const rnd = this._mulberry32(13139);
				const crGrad = gChasm.createRadialGradient(cx, cy, 12, cx, cy, maxR * .36);
				crGrad.addColorStop(0, "rgba(255,255,255,0.98)");
				crGrad.addColorStop(.5, "rgba(255,255,255,0.82)");
				crGrad.addColorStop(.82, "rgba(255,255,255,0.28)");
				crGrad.addColorStop(1, "rgba(255,255,255,0.0)");
				gChasm.fillStyle = crGrad;
				gChasm.beginPath();
				gChasm.arc(cx, cy, maxR * .36, 0, Math.PI * 2);
				gChasm.fill();
				const coreGlow = gGlow.createRadialGradient(cx, cy, 4, cx, cy, maxR * .16);
				coreGlow.addColorStop(0, "rgba(255,255,255,0.95)");
				coreGlow.addColorStop(.55, "rgba(255,255,255,0.45)");
				coreGlow.addColorStop(1, "rgba(255,255,255,0.0)");
				gGlow.fillStyle = coreGlow;
				gGlow.beginPath();
				gGlow.arc(cx, cy, maxR * .16, 0, Math.PI * 2);
				gGlow.fill();
				const drawSegment = (x0, y0, x1, y1, wChasm, wGlow, alphaGlow) => {
					gChasm.strokeStyle = "rgba(255,255,255,0.98)";
					gChasm.lineWidth = wChasm;
					gChasm.beginPath();
					gChasm.moveTo(x0, y0);
					gChasm.lineTo(x1, y1);
					gChasm.stroke();
					if (wGlow > .5 && alphaGlow > .05) {
						gGlow.strokeStyle = `rgba(255,255,255,${(alphaGlow * .42).toFixed(3)})`;
						gGlow.lineWidth = wGlow * 2.15;
						gGlow.beginPath();
						gGlow.moveTo(x0, y0);
						gChasm.lineTo && gGlow.lineTo(x1, y1);
						gGlow.stroke();
						gGlow.strokeStyle = `rgba(255,255,255,${alphaGlow.toFixed(3)})`;
						gGlow.lineWidth = wGlow;
						gGlow.beginPath();
						gGlow.moveTo(x0, y0);
						gGlow.lineTo(x1, y1);
						gGlow.stroke();
					}
				};
				const traceCrack = (x, y, ang, length, baseWidth, depth, ringAnchors) => {
					let curX = x, curY = y, curAng = ang;
					let traveled = 0;
					const stepBase = depth === 0 ? 28 : depth === 1 ? 20 : 13;
					while (traveled < length) {
						const segLen = stepBase * (.62 + rnd() * .78);
						const f = traveled / length;
						const nx = curX + Math.cos(curAng) * segLen;
						const ny = curY + Math.sin(curAng) * segLen;
						const distNorm = Math.hypot(nx - cx, ny - cy) / maxR;
						if (distNorm > .985) break;
						const taper = Math.pow(Math.max(.05, 1 - f), 1.08);
						const wC = Math.max(1.6, baseWidth * taper);
						const wG = Math.max(.9, wC * (depth === 0 ? .5 : .42));
						const aG = (depth === 0 ? 1 : depth === 1 ? .85 : .62) * (.4 + .6 * taper);
						drawSegment(curX, curY, nx, ny, wC, wG, aG);
						if (ringAnchors && depth === 0) {
							for (const ra of ringAnchors) if (!ra.pt && distNorm >= ra.targetR) ra.pt = [nx, ny];
						}
						if (depth < 2 && f > .14 && f < .86 && rnd() < (depth === 0 ? .52 : .34)) {
							const side = rnd() > .5 ? 1 : -1;
							const forkAng = curAng + side * (.4 + rnd() * .56);
							traceCrack(nx, ny, forkAng, (length - traveled) * (.42 + rnd() * .38), wC * .72, depth + 1, null);
						}
						curAng += (rnd() - .5) * (depth === 0 ? .54 : .66);
						curX = nx;
						curY = ny;
						traveled += segLen;
					}
				};
				const rootCount = 22;
				const ring1Pts = [], ring2Pts = [], ring3Pts = [], ring4Pts = [];
				for (let i = 0; i < rootCount; i++) {
					const ang = i / rootCount * Math.PI * 2 + (rnd() - .5) * .28;
					const isHero = i % 3 === 0;
					const len = maxR * (isHero ? .84 + rnd() * .15 : .5 + rnd() * .36);
					const baseW = isHero ? 20.5 + rnd() * 5.5 : 12.5 + rnd() * 4.5;
					const anchors = [
						{
							targetR: .15 + rnd() * .04,
							pt: null
						},
						{
							targetR: .32 + rnd() * .07,
							pt: null
						},
						{
							targetR: .52 + rnd() * .08,
							pt: null
						},
						{
							targetR: .72 + rnd() * .08,
							pt: null
						}
					];
					const startR = 6 + rnd() * 14;
					traceCrack(cx + Math.cos(ang) * startR, cy + Math.sin(ang) * startR, ang, len, baseW, 0, anchors);
					if (anchors[0].pt) ring1Pts.push(anchors[0].pt);
					if (anchors[1].pt) ring2Pts.push(anchors[1].pt);
					if (anchors[2].pt) ring3Pts.push(anchors[2].pt);
					if (anchors[3].pt) ring4Pts.push(anchors[3].pt);
				}
				const stitchRing = (pts, wC, wG, prob) => {
					for (let i = 0; i < pts.length; i++) {
						if (rnd() > prob) continue;
						const pA = pts[i], pB = pts[(i + 1) % pts.length];
						const mx = (pA[0] + pB[0]) * .5 + (rnd() - .5) * 30;
						const my = (pA[1] + pB[1]) * .5 + (rnd() - .5) * 30;
						drawSegment(pA[0], pA[1], mx, my, wC, wG, .92);
						drawSegment(mx, my, pB[0], pB[1], wC * .9, wG * .9, .88);
					}
				};
				stitchRing(ring1Pts, 11.5, 5, .96);
				stitchRing(ring2Pts, 7.8, 3.4, .82);
				stitchRing(ring3Pts, 6, 2.6, .72);
				stitchRing(ring4Pts, 4.2, 1.8, .52);
				const packedC = document.createElement("canvas");
				packedC.width = packedC.height = size;
				const gPack = packedC.getContext("2d");
				const cData = gChasm.getImageData(0, 0, size, size).data;
				const glData = gGlow.getImageData(0, 0, size, size).data;
				const outImg = gPack.createImageData(size, size);
				const out = outImg.data;
				for (let y = 0; y < size; y++) {
					const dy = (y - cy) / maxR;
					for (let x = 0; x < size; x++) {
						const dx = (x - cx) / maxR;
						const idx = (y * size + x) * 4;
						const dist = Math.min(1, Math.hypot(dx, dy));
						out[idx] = glData[idx + 3];
						out[idx + 1] = cData[idx + 3];
						out[idx + 2] = Math.round(dist * 255);
						out[idx + 3] = 255;
					}
				}
				gPack.putImageData(outImg, 0, 0);
				const crackTex = new three.CanvasTexture(packedC);
				crackTex.anisotropy = 4;
				crackTex.needsUpdate = true;
				DarkGravitySphereVFX._shared.crackTex = crackTex;
				DarkGravitySphereVFX._shared.disposables.push(crackTex);
			}
			const crackTex = DarkGravitySphereVFX._shared.crackTex;
			const group = new three.Group();
			const geo = this._sharedGeo("crackPlane38", () => {
				const g = new three.PlaneGeometry(38, 38, 1, 1);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const uniforms = {
				uMap: { value: crackTex },
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uCrackExpand: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide,
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uMap, uNoiseTex;
        uniform float uTime, uCrackExpand, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm;

        void main() {
          if (uOpacity < 0.01) discard;
          vec4 data = texture2D(uMap, vUv);
          float energy = data.r;
          float chasm = data.g;
          float dist = data.b;

          // Ripping outward fracture front with blazing leading tip spark!
          float reveal = 1.0 - smoothstep(uCrackExpand - 0.055, uCrackExpand + 0.01, dist);
          float mask = max(chasm, energy) * reveal;
          if (mask < 0.015) discard;

          // Surging arcane-magma energy wave pulsing outward through the shattered earth!
          float surge = 0.78 + 0.45 * sin(dist * 18.0 - uTime * 9.5) * texture2D(uNoiseTex, vUv * 3.5 + vec2(uTime * 0.12)).r;
          float tipSpark = exp(-pow((dist - (uCrackExpand - 0.02)) * 22.0, 2.0)) * step(uCrackExpand, 0.96);

          // Wide analogous molten-to-electric gradient: blinding starlight-gold & crimson crater -> neon magenta mid -> peacock-indigo outer fault tips!
          vec3 crackHue = mix(uWarm, uPrimary, smoothstep(0.10, 0.52, dist));
          crackHue = mix(crackHue, uCool, smoothstep(0.46, 0.90, dist));
          vec3 energyCol = mix(crackHue, uRim, smoothstep(0.22, 0.85, energy) * 0.48);
          energyCol = mix(energyCol, uCore, clamp(smoothstep(0.55, 1.0, energy) * (0.95 - dist * 0.25) + tipSpark * 0.7, 0.0, 1.0));
          energyCol *= (1.35 + 0.58 * uGlow) * (surge + tipSpark * 0.8);

          vec3 chasmCol = vec3(0.012, 0.005, 0.024);
          vec3 finalCol = mix(chasmCol, energyCol, smoothstep(0.08, 0.58, energy));
          float alpha = clamp(max(chasm * 0.96, energy * 1.0), 0.0, 0.99) * reveal * uOpacity;
          gl_FragColor = vec4(finalCol, alpha);
        }
      `
			});
			const mesh = new three.Mesh(geo, mat);
			mesh.position.y = .075;
			mesh.renderOrder = 7;
			group.add(mesh);
			const rimCount = 48;
			const rimGeo = this._createWeldedMonolithGeometry();
			const rimUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uGlow: { value: 1 },
				uOpacity: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const rimMat = new three.ShaderMaterial({
				uniforms: rimUniforms,
				transparent: true,
				depthWrite: true,
				vertexShader: `
        varying vec3 vN, vLocal, vWorld;
        void main() {
          vLocal = position;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        varying vec3 vN, vLocal, vWorld;
        uniform sampler2D uNoiseTex;
        uniform float uGlow, uOpacity;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm;
        void main() {
          vec3 N = normalize(vN);
          // Triplanar-style rock grain so fractured sides & undersides never stretch into stripes
          float n1 = texture2D(uNoiseTex, vWorld.xz * 0.24 + vec2(vWorld.y * 0.35)).r;
          float n2 = texture2D(uNoiseTex, vLocal.xy * 0.55 + vLocal.zy * 0.45).g;
          float grain = mix(n1, n2, 0.5);

          // Courtyard mossy-basalt top vs. rough dark subterranean fractured rock/soil on torn sides & underside
          float topMask = smoothstep(-0.04, 0.16, vLocal.y);
          float keyLight = clamp(dot(N, normalize(vec3(0.42, 0.88, 0.48))), 0.0, 1.0);
          float fillLight = clamp(dot(N, normalize(vec3(-0.5, 0.35, -0.4))), 0.0, 1.0);

          vec3 topStone = mix(vec3(0.11, 0.115, 0.13), vec3(0.26, 0.27, 0.24), keyLight * (0.65 + 0.35 * grain));
          vec3 underRock = mix(vec3(0.045, 0.042, 0.052), vec3(0.125, 0.115, 0.13), (0.30 + 0.70 * grain) * (0.45 + 0.55 * fillLight + 0.35 * keyLight));
          vec3 stoneCol = mix(underRock, topStone, topMask);

          // Subtle, physically grounded bounced light from the glowing crater fissure below (no neon fluorescent underside!)
          vec3 toCrater = normalize(vec3(-vWorld.x, -1.6 - vWorld.y * 0.4, -vWorld.z));
          float facingCrater = clamp(dot(N, toCrater), 0.0, 1.0);
          float dist = clamp(length(vWorld.xz) / 18.0, 0.0, 1.0);
          float radialFalloff = pow(1.0 - dist, 1.85);
          vec3 bounceHue = mix(uPrimary, uRim, 0.35);
          vec3 bounceLight = bounceHue * facingCrater * radialFalloff * (0.24 + 0.12 * clamp(uGlow, 0.0, 1.5)) * (0.65 + 0.35 * grain);

          gl_FragColor = vec4(stoneCol + bounceLight, uOpacity);
        }
      `
			});
			const rimInst = new three.InstancedMesh(rimGeo, rimMat, rimCount);
			rimInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			rimInst.frustumCulled = false;
			rimInst.renderOrder = 7;
			const rRnd = this._mulberry32(1399);
			const rimData = [];
			for (const tier of [
				{
					count: 12,
					rMin: 4.4,
					rSpan: 2.8,
					sx: [1.75, 1.25],
					sy: [1.45, 1.15],
					sz: [1.85, 1.25],
					tilt: [.62, .45],
					lift: 1.85,
					delay: 0
				},
				{
					count: 18,
					rMin: 7.8,
					rSpan: 4.6,
					sx: [1.55, 1.15],
					sy: [1.05, .85],
					sz: [1.65, 1.15],
					tilt: [.42, .38],
					lift: 1.32,
					delay: .05
				},
				{
					count: 18,
					rMin: 12.6,
					rSpan: 5.2,
					sx: [1.35, 1],
					sy: [.75, .65],
					sz: [1.45, .95],
					tilt: [.24, .28],
					lift: .86,
					delay: .11
				}
			]) for (let i = 0; i < tier.count; i++) {
				const ang = i / tier.count * Math.PI * 2 + (rRnd() - .5) * .24;
				rimData.push({
					ang,
					rad: tier.rMin + rRnd() * tier.rSpan,
					sx: tier.sx[0] + rRnd() * tier.sx[1],
					sy: tier.sy[0] + rRnd() * tier.sy[1],
					sz: tier.sz[0] + rRnd() * tier.sz[1],
					tilt: tier.tilt[0] + rRnd() * tier.tilt[1],
					lift: tier.lift * (.75 + rRnd() * .5),
					delay: tier.delay + rRnd() * .03,
					roll: (rRnd() - .5) * .42
				});
			}
			group.add(rimInst);
			this.group.add(group);
			this._fissures = {
				group,
				mesh,
				uniforms,
				rimInst,
				rimUniforms,
				rimData,
				rimCount
			};
			this._uniformSets.push(uniforms, rimUniforms);
			this._disposables.push(geo, mat, rimMat);
		}
		_buildLayer14_SpatialShockwaveRingAndDome() {
			const group = new three.Group();
			const ringGeo = this._sharedGeo("shockRing", () => {
				const g = new three.RingGeometry(.72, 1, 40, 1);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const ringUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const ringMat = new three.ShaderMaterial({
				uniforms: ringUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec3 vPos;
        uniform sampler2D uNoiseTex;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float r = length(vPos.xz);
          vec2 dir = vPos.xz / max(0.0001, r);
          float tear1 = texture2D(uNoiseTex, dir * 1.85 + vec2(uTime * 0.25, -uTime * 0.21)).r;
          float tear2 = texture2D(uNoiseTex, dir * 3.90 - vec2(uTime * 0.40, uTime * 0.30)).g;
          float radSpike = (tear1 - 0.5) * 0.055 + (tear2 - 0.5) * 0.035;
          float rr = r + radSpike;

          float rfd = (rr - 0.945) * 58.0;
          float razorFront = exp(-(rfd * rfd));
          float innerWisps = smoothstep(0.73, 0.93, rr) * (1.0 - smoothstep(0.93, 0.97, rr)) * smoothstep(0.38, 0.86, tear1 * 0.55 + tear2 * 0.55);
          float mask = clamp(razorFront * 1.1 + innerWisps * 0.72, 0.0, 1.0);

          // Saturated deep violet -> electric magenta with minimal white core (<= 0.10)
          vec3 col = mix(uPrimary, uRim, smoothstep(0.76, 0.94, rr) * 0.85 + tear2 * 0.15);
          col = mix(col, uCore, razorFront * 0.10);
          float alpha = mask * uOpacity * (0.78 + 0.32 * uGlow);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col * (1.05 + 0.38 * uGlow), alpha);
        }
      `
			});
			const ringMesh = new three.Mesh(ringGeo, ringMat);
			ringMesh.position.y = .09;
			ringMesh.renderOrder = 8;
			group.add(ringMesh);
			const riftRnd = this._mulberry32(9911);
			const riftCount = 14;
			const riftSegs = 7;
			const rVerts = [];
			const rUvs = [];
			const rIndices = [];
			let vOff = 0;
			for (let b = 0; b < riftCount; b++) {
				const ang = b / riftCount * Math.PI * 2 + (riftRnd() - .5) * .35;
				const len = 4.4 + riftRnd() * 4.2;
				const maxH = 2.4 + riftRnd() * 3.6;
				const wBase = .095 + riftRnd() * .045;
				const dx = Math.cos(ang), dz = Math.sin(ang);
				const px = -dz, pz = dx;
				for (let sIdx = 0; sIdx <= riftSegs; sIdx++) {
					const f = sIdx / riftSegs;
					const jag = Math.sin(f * Math.PI) * (riftRnd() - .5) * .85;
					const cx = dx * (.4 + f * len) + px * jag;
					const cy = .14 + Math.pow(f, .72) * maxH + (riftRnd() - .5) * .35 * Math.sin(f * Math.PI);
					const cz = dz * (.4 + f * len) + pz * jag;
					const hw = wBase * (1 - .78 * f);
					rVerts.push(cx - px * hw, cy - hw * .4, cz - pz * hw);
					rVerts.push(cx + px * hw, cy + hw * .4, cz + pz * hw);
					rUvs.push(f, 0, f, 1);
				}
				for (let sIdx = 0; sIdx < riftSegs; sIdx++) {
					const i0 = vOff + sIdx * 2;
					rIndices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
				}
				vOff += 16;
			}
			const riftGeo = new three.BufferGeometry();
			riftGeo.setAttribute("position", new three.Float32BufferAttribute(rVerts, 3));
			riftGeo.setAttribute("uv", new three.Float32BufferAttribute(rUvs, 2));
			riftGeo.setIndex(rIndices);
			const riftUniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const riftMat = new three.ShaderMaterial({
				uniforms: riftUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float dist = abs(vUv.y - 0.5) * 2.0;
          float core = smoothstep(0.42, 0.0, dist);
          float aura = exp(-dist * 3.5);
          float fade = smoothstep(0.0, 0.12, vUv.x) * (1.0 - smoothstep(0.68, 1.0, vUv.x));
          vec3 col = mix(uPrimary, uRim, aura * 0.78);
          col = mix(col, uCore, core * 0.82);
          gl_FragColor = vec4(col * (1.1 + 0.35 * uGlow), (aura * 0.75 + core * 0.45) * fade * uOpacity);
        }
      `
			});
			const riftMesh = new three.Mesh(riftGeo, riftMat);
			riftMesh.renderOrder = 9;
			group.add(riftMesh);
			this.group.add(group);
			this._shockwave = {
				group,
				ringMesh,
				ringUniforms,
				riftMesh,
				riftUniforms
			};
			this._uniformSets.push(ringUniforms, riftUniforms);
			this._disposables.push(ringGeo, ringMat, riftGeo, riftMat);
		}
		_buildLayer15_ExplosiveRubbleDebris() {
			const count = 105;
			const geo = this._createWeldedRockGeometry();
			const mat = this._createStylizedRockMaterial(2499115, .04);
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			const rnd = this._mulberry32(8848);
			const data = [];
			for (let i = 0; i < count; i++) {
				const ang = rnd() * Math.PI * 2;
				const startR = .25 + rnd() * 2.1;
				const horizSpeed = 4.2 + rnd() * 8.5;
				const upSpeed = 5.8 + rnd() * 8.6;
				const size = .16 + Math.pow(rnd(), 1.8) * .56;
				data.push({
					startX: Math.cos(ang) * startR,
					startZ: Math.sin(ang) * startR,
					vx: Math.cos(ang) * horizSpeed,
					vy: upSpeed,
					vz: Math.sin(ang) * horizSpeed,
					size,
					sx: .72 + rnd() * .68,
					sy: .55 + rnd() * .58,
					sz: .72 + rnd() * .68,
					rot: new three.Vector3(rnd() * 6, rnd() * 6, rnd() * 6),
					rotVel: new three.Vector3((rnd() - .5) * 9, (rnd() - .5) * 9, (rnd() - .5) * 9),
					delay: rnd() * .035
				});
			}
			this.group.add(inst);
			this._rubble = {
				inst,
				mat,
				data,
				count
			};
			this._disposables.push(mat);
		}
		_buildLayer16_ShockwaveDustAndEmbers() {
			const dustCount = 56;
			const dustGeo = this._sharedGeo("dustQuad2.25", () => new three.PlaneGeometry(2.25, 2.25));
			const dustMat = new three.MeshBasicMaterial({
				map: this._dustTex,
				color: new three.Color("#4c4542"),
				transparent: true,
				opacity: 0,
				depthWrite: false,
				side: three.DoubleSide
			});
			const dustInst = new three.InstancedMesh(dustGeo, dustMat, dustCount);
			dustInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			dustInst.frustumCulled = false;
			dustInst.renderOrder = 6;
			const rnd = this._mulberry32(5519);
			const dustData = [];
			for (let i = 0; i < dustCount; i++) {
				const ang = i / dustCount * Math.PI * 2 + (rnd() - .5) * .25;
				dustData.push({
					ang,
					speed: 3.4 + rnd() * 4,
					lift: .45 + rnd() * 1.75,
					scale: .95 + rnd() * 1.25,
					spin: (rnd() - .5) * 2.4
				});
			}
			this.group.add(dustInst);
			const emberCount = 110;
			const emberGeo = this._sharedGeo("emberQuad0.16", () => new three.PlaneGeometry(.16, .16));
			const emberMat = new three.MeshBasicMaterial({
				map: this._softGlowTex,
				color: this._cRim.clone(),
				transparent: true,
				opacity: 0,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			const emberInst = new three.InstancedMesh(emberGeo, emberMat, emberCount);
			emberInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			emberInst.frustumCulled = false;
			emberInst.renderOrder = 9;
			const emberData = [];
			for (let i = 0; i < emberCount; i++) {
				const ang = rnd() * Math.PI * 2;
				emberData.push({
					ang,
					rad: .4 + rnd() * 4.2,
					speed: 1.5 + rnd() * 4.5,
					vy: 1.2 + rnd() * 3.5,
					swirl: (rnd() - .5) * 2.4,
					scale: .5 + rnd() * 1.1,
					phase: rnd()
				});
			}
			this.group.add(emberInst);
			this._aftermath = {
				dustInst,
				dustMat,
				dustData,
				dustCount,
				emberInst,
				emberMat,
				emberData,
				emberCount
			};
			this._disposables.push(dustGeo, dustMat, emberGeo, emberMat);
		}
		_buildLayer17_DarkAccretionVortexCanopy() {
			const group = new three.Group();
			group.position.y = this.sphereHeight;
			const radialSegs = 32;
			const heightSegs = 14;
			const verts = [];
			const uvs = [];
			const indices = [];
			for (let j = 0; j <= heightSegs; j++) {
				const v = j / heightSegs;
				const rBase = this.baseRadius * (.18 + 3.65 * Math.pow(v, .84));
				const yBase = -this.baseRadius * 1.24 + Math.pow(v, 2.15) * (this.baseRadius * 2.55);
				for (let i = 0; i <= radialSegs; i++) {
					const u = i / radialSegs;
					const theta = u * Math.PI * 2;
					const wingStretch = 1 + .24 * Math.pow(Math.abs(Math.cos(theta)), 1.6) * v;
					const wave = Math.sin(theta * 5 + v * 4.5) * .075 + Math.cos(theta * 3 - v * 3.2) * .085;
					const r = rBase * wingStretch * (1 + wave * Math.sin(v * Math.PI));
					const yWingLift = Math.pow(Math.abs(Math.cos(theta)), 2) * .65 * v * v;
					verts.push(Math.cos(theta) * r, yBase + yWingLift, Math.sin(theta) * r);
					uvs.push(u, v);
				}
			}
			const stride = 33;
			for (let j = 0; j < heightSegs; j++) for (let i = 0; i < radialSegs; i++) {
				const a = j * stride + i;
				const b = a + 1;
				const c = (j + 1) * stride + i;
				const d = c + 1;
				indices.push(a, c, b, b, c, d);
			}
			const shockConeGeo = new three.BufferGeometry();
			shockConeGeo.setAttribute("position", new three.Float32BufferAttribute(verts, 3));
			shockConeGeo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
			shockConeGeo.setIndex(indices);
			shockConeGeo.computeVertexNormals();
			const wakeVertShader = `
      varying vec2 vUv;
      varying vec3 vN, vV, vWorldPos, vLocalPos;
      void main() {
        vUv = uv;
        vLocalPos = position;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        // Smooth ground-cushion flare: if falling wake approaches floor (y < 0.45), compress smoothly above y=0.12 and flare radially outward!
        if (worldPos.y < 0.45) {
          float press = clamp((0.45 - worldPos.y) / 0.45, 0.0, 1.5);
          worldPos.y = max(0.12, 0.12 + max(0.0, worldPos.y - 0.12) * 0.45);
          worldPos.xz *= (1.0 + press * 0.12);
        }
        vWorldPos = worldPos.xyz;
        vec4 mv = viewMatrix * worldPos;
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `;
			const cloudUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() },
				uVoid: { value: this._cVoid.clone() }
			};
			const cloudMat = new three.ShaderMaterial({
				uniforms: cloudUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: wakeVertShader,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vN, vV, vWorldPos, vLocalPos;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm, uVoid;

        uniform sampler2D uNoiseTex;
        float pNoise(float ang, float v, float freqA, float freqV) {
          return texture2D(uNoiseTex, vec2(ang * 0.1591549 * max(1.0, floor(freqA * 0.5)), v * freqV * 0.14)).r;
        }

        void main() {
          float ang = vUv.x * 6.2831853;
          float v = vUv.y;
          float ndv = abs(dot(normalize(vN), normalize(vV)));
          // Soft grazing-angle fade prevents hard glowing glass-bowl rim at the bottom!
          float grazingSoft = smoothstep(0.02, 0.24, ndv);
          float flankWeight = mix(0.88, 0.34, pow(ndv, 1.15)) * grazingSoft;

          // Front-wall clearance: softly fade the near-camera front wall directly in front of the sphere silhouette (zero cross-bar in 3/4 low views!)
          vec2 toCam = normalize(cameraPosition.xz + vec2(0.0001));
          vec2 fragDir = normalize(vWorldPos.xz + vec2(0.0001));
          float frontFacing = smoothstep(0.45, 0.88, dot(fragDir, toCam));
          float midBand = smoothstep(-0.6, 0.6, vLocalPos.y) * (1.0 - smoothstep(1.2, 2.8, vLocalPos.y));
          float frontClear = 1.0 - frontFacing * midBand * 0.72;

          // Multi-scale turbulent upward slipstream (clumped storm plumes, NOT uniform stripes)
          float clump = pNoise(ang, v * 1.2 - uTime * 1.4, 2.2, 1.0);
          float n1 = pNoise(ang + clump * 0.4, v * 4.2 - uTime * 2.8, 3.0, 1.5);
          float n2 = pNoise(ang * 2.0 + 1.5, v * 8.2 - uTime * 4.5, 5.8, 2.0);
          float windStreak = pNoise(ang * 4.0, v * 1.8 - uTime * 4.2, 8.5, 1.1);
          float turb = n1 * 0.46 + n2 * 0.32 + windStreak * 0.22;

          // Ragged, organic outer cloud erosion (amplitude 0.44 breaks up any neat oval top rim!)
          float noseIn = smoothstep(0.03, 0.16, v);
          float wakeOut = 1.0 - smoothstep(0.46, 0.96, v + (clump - 0.5) * 0.34 + (turb - 0.5) * 0.24);
          float env = noseIn * wakeOut;
          if (env < 0.01) discard;

          // Heavy obsidian-violet pressure cushion & thick pitch-black outer storm wings (zero white washout!)
          float shockFront = exp(-pow((v - 0.22) * 5.4, 2.0)) * (0.65 + 0.35 * windStreak);
          float darkOuter = smoothstep(0.28, 0.72, v + (0.50 - turb) * 0.28);
          float brightWind = smoothstep(0.42, 0.82, windStreak * 0.65 + n2 * 0.45) * smoothstep(0.28, 0.72, clump) * (1.0 - darkOuter * 0.75);

          vec3 peacockTeal = mix(vec3(0.05, 0.38, 0.50), uCool, 0.38);
          vec3 inkBlack = vec3(0.012, 0.016, 0.028);
          // Stronger backlit peacock-teal inner wing glow so the jagged pitch-black outer ink silhouette pops with dramatic negative-space contrast!
          float tealRim = smoothstep(0.05, 0.52, v) * (1.0 - smoothstep(0.52, 0.88, v)) * (0.58 + 0.42 * brightWind);
          // Crisp electric-cyan & hot-magenta backlit rim edge outlining the colossal sweeping ink-black storm wings!
          vec3 col = mix(inkBlack, peacockTeal * (1.52 + 0.42 * uGlow), tealRim * 0.96);
          col = mix(col, mix(uWarm, uRim, 0.55) * (1.25 + 0.35 * uGlow), shockFront * 0.58 * (1.0 - darkOuter * 0.75));
          // Sharp electric-teal wet-ink silhouette outline on the far outer wing tips so black plumage pops vividly!
          float tipOutline = smoothstep(0.70, 0.86, v) * (1.0 - smoothstep(0.86, 0.96, v)) * brightWind;
          col = mix(col, inkBlack, smoothstep(0.36, 0.74, darkOuter) * 0.90);
          col += peacockTeal * tipOutline * 0.85;

          float alpha = env * flankWeight * frontClear * (0.76 + 0.24 * turb) * uOpacity;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
        }
      `
			});
			const cloudMesh = new three.Mesh(shockConeGeo, cloudMat);
			cloudMesh.renderOrder = 3;
			group.add(cloudMesh);
			const streakUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const streakMat = new three.ShaderMaterial({
				uniforms: streakUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: wakeVertShader,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vN, vV, vWorldPos, vLocalPos;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm;

        uniform sampler2D uNoiseTex;
        float pNoise(float ang, float v, float freqA) {
          return texture2D(uNoiseTex, vec2(ang * 0.1591549 * max(1.0, floor(freqA * 0.35)), v * 0.18)).g;
        }

        void main() {
          float ang = vUv.x * 6.2831853;
          float v = vUv.y;
          float ndv = abs(dot(normalize(vN), normalize(vV)));
          // Soft grazing fade eliminates bright white glass-bowl bottom edge!
          float grazingSoft = smoothstep(0.04, 0.28, ndv);
          float flank = mix(0.85, 0.22, pow(ndv, 1.1)) * grazingSoft;

          // Front-wall clearance in front of dark gravity sphere silhouette
          vec2 toCam = normalize(cameraPosition.xz + vec2(0.0001));
          vec2 fragDir = normalize(vWorldPos.xz + vec2(0.0001));
          float frontFacing = smoothstep(0.42, 0.86, dot(fragDir, toCam));
          float midBand = smoothstep(-0.6, 0.6, vLocalPos.y) * (1.0 - smoothstep(1.2, 2.8, vLocalPos.y));
          float frontClear = 1.0 - frontFacing * midBand * 0.78;

          // Multi-scale clumped wind-shear bundles (3-5 organic main air currents instead of uniform fiber-optic brush!)
          float clumpMask = smoothstep(0.26, 0.76, pNoise(ang, v * 0.9 - uTime * 1.6, 2.6));
          float w1 = pNoise(ang * 3.0 + clumpMask * 0.5, v * 2.4 - uTime * 5.0, 6.2);
          float w2 = pNoise(ang * 6.0 + 1.1, v * 3.8 - uTime * 6.8, 12.0);
          float ribbons = smoothstep(0.46, 0.86, w1 * 0.55 + w2 * 0.55) * (0.28 + 0.72 * clumpMask);

          // Subtle upward-sweeping Mach pressure wave crests
          float waveBand = pow(0.5 + 0.5 * sin((v * 5.2 - uTime * 4.4) * 3.14159), 5.0) * 0.40 * clumpMask;

          // Ragged outer break-up
          float env = smoothstep(0.05, 0.18, v) * (1.0 - smoothstep(0.48, 0.92, v + (clumpMask - 0.5) * 0.36));
          // Restrained royal-violet & magenta palette (low uCore 0.18 -> sphere singularity stays the #1 brightest focal point!)
          vec3 windBandHue = mix(uWarm, uCool, smoothstep(0.12, 0.78, v)); vec3 col = mix(windBandHue, mix(uRim, uCore, 0.22), smoothstep(0.44, 0.88, ribbons + waveBand * 0.5));
          float alpha = env * flank * frontClear * (ribbons * 0.72 + waveBand * 0.35) * 0.48 * uOpacity * (0.62 + 0.35 * uGlow);
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(col * (0.95 + 0.30 * uGlow), alpha);
        }
      `
			});
			const streakMesh = new three.Mesh(shockConeGeo, streakMat);
			streakMesh.scale.set(.95, .98, .95);
			streakMesh.position.y = -.02;
			streakMesh.renderOrder = 4;
			group.add(streakMesh);
			const fleckCount = 110;
			const fleckGeo = this._sharedGeo("fleckQuad", () => new three.PlaneGeometry(.58, .25, 1, 1));
			const fleckUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uOpacity: { value: 0 },
				uCool: { value: this._cCool.clone() }
			};
			const fleckMat = new three.ShaderMaterial({
				uniforms: fleckUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uNoiseTex;
        uniform float uOpacity;
        uniform vec3 uCool;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float n = texture2D(uNoiseTex, vUv * 2.2).r;
          float d = length(vec2(p.x * 0.85, p.y * 1.15)) + (n - 0.5) * 0.55;
          float mask = smoothstep(0.95, 0.45, d);
          if (mask < 0.05) discard;
          float rim = smoothstep(0.75, 0.95, d);
          vec3 col = mix(vec3(0.012, 0.016, 0.026), mix(vec3(0.05, 0.36, 0.46), uCool, 0.35), rim * 0.55);
          gl_FragColor = vec4(col, mask * 0.94 * uOpacity);
        }
      `
			});
			const fleckInst = new three.InstancedMesh(fleckGeo, fleckMat, fleckCount);
			fleckInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			fleckInst.frustumCulled = false;
			fleckInst.renderOrder = 6;
			const fRnd = this._mulberry32(1717);
			const fleckData = Array.from({ length: fleckCount }, () => ({
				ang: fRnd() * Math.PI * 2,
				phase: fRnd(),
				spd: .72 + fRnd() * .65,
				size: .45 + Math.pow(fRnd(), 1.35) * 2.15,
				rot: (fRnd() - .5) * 3.14
			}));
			group.add(fleckInst);
			this.group.add(group);
			this._accretionCanopy = {
				group,
				cloudMesh,
				streakMesh,
				cloudUniforms,
				streakUniforms,
				fleckInst,
				fleckUniforms,
				fleckData,
				fleckCount
			};
			this._uniformSets.push(cloudUniforms, streakUniforms, fleckUniforms);
			this._disposables.push(shockConeGeo, cloudMat, streakMat, fleckGeo, fleckMat);
		}
		_createWeldedMonolithGeometry() {
			return DarkGravitySphereVFX._shared.monolithGeo;
		}
		_buildLayer18_VoidEclipseSkyVortex() {
			const geo = this._sharedGeo("skyVortex82", () => {
				const g = new three.PlaneGeometry(82, 82, 1, 1);
				g.rotateX(Math.PI / 2);
				return g;
			});
			const uniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uVoid: { value: this._cVoid.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uVoid;
        uniform sampler2D uNoiseTex;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 0.98) discard;
          float ang = atan(p.y, p.x);
          float spiral = ang + r * 4.2 - uTime * 0.45;
          float n1 = texture2D(uNoiseTex, vec2(spiral * 0.15915, r * 0.75)).r;
          float n2 = texture2D(uNoiseTex, p * 0.85 + vec2(uTime * 0.05, -uTime * 0.04)).g;
          float cloud = smoothstep(0.22, 0.82, n1 * 0.62 + n2 * 0.45);
          float eye = smoothstep(0.08, 0.26, r);
          float outerFade = 1.0 - smoothstep(0.45, 0.96, r);
          // Deep eclipse shadow cloud with luminous dark-violet vortex veins
          float vein = smoothstep(0.55, 0.88, n1) * (1.0 - smoothstep(0.22, 0.68, r));
          vec3 col = mix(uVoid * 0.8 + vec3(0.02, 0.005, 0.04), mix(uPrimary * 0.72, uRim * 0.8, vein * 0.5), vein * (0.75 + 0.3 * uGlow));
          float alpha = eye * outerFade * (0.42 + 0.50 * cloud) * uOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
			});
			const mesh = new three.Mesh(geo, mat);
			mesh.position.y = 22.5;
			mesh.renderOrder = 1;
			this.group.add(mesh);
			this._skyVortex = {
				mesh,
				uniforms
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer19_FloatingArcaneRingAndPillar() {
			const group = new three.Group();
			const ringGeo = this._sharedGeo("arcaneRing", () => {
				const g = new three.RingGeometry(6.3, 8.3, 48, 1);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const ringUniforms = {
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const ringMat = new three.ShaderMaterial({
				uniforms: ringUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec3 vPos;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float r = length(vPos.xz);
          float ang = atan(vPos.z, vPos.x);
          float normR = (r - 6.30) / 2.00;
          float edge1 = smoothstep(0.08, 0.0, abs(normR - 0.12));
          float edge2 = smoothstep(0.08, 0.0, abs(normR - 0.88));
          float seg = fract((ang + 3.14159) / 6.28318 * 18.0);
          float rune = step(0.25, seg) * step(seg, 0.75) * smoothstep(0.20, 0.30, normR) * (1.0 - smoothstep(0.70, 0.80, normR));
          float mask = clamp(edge1 + edge2 + rune * 0.85, 0.0, 1.0);
          vec3 col = mix(uPrimary, uRim, edge1 + edge2 * 0.8);
          col = mix(col, uCore, (edge1 + edge2) * 0.35);
          gl_FragColor = vec4(col * (0.95 + 0.38 * uGlow), mask * uOpacity * 0.82);
        }
      `
			});
			const floatRing = new three.Mesh(ringGeo, ringMat);
			floatRing.position.y = .65;
			floatRing.renderOrder = 3;
			group.add(floatRing);
			const cylGeo = this._sharedGeo("arcaneCyl", () => new three.CylinderGeometry(8.7, 8.84, 6.2, 40, 1, true));
			cylGeo.translate(0, 2.2, 0);
			const cylUniforms = {
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() }
			};
			const cylMat = new three.ShaderMaterial({
				uniforms: cylUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim;
        void main() {
          float pillars = pow(0.5 + 0.5 * sin(vUv.x * 75.398 + uTime * 1.4), 3.0);
          float rise = fract(vUv.y * 1.5 - uTime * 1.1);
          float vFade = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
          float mask = vFade * (0.28 + 0.72 * pillars) * (0.55 + 0.45 * sin(rise * 3.14159));
          vec3 col = mix(uPrimary, uRim, pillars * 0.65 + (1.0 - vUv.y) * 0.3);
          gl_FragColor = vec4(col * (0.85 + 0.32 * uGlow), mask * uOpacity * 0.52);
        }
      `
			});
			const barrierCyl = new three.Mesh(cylGeo, cylMat);
			barrierCyl.renderOrder = 3;
			group.add(barrierCyl);
			this.group.add(group);
			this._arcaneArray3D = {
				group,
				floatRing,
				ringUniforms,
				barrierCyl,
				cylUniforms
			};
			this._uniformSets.push(ringUniforms, cylUniforms);
			this._disposables.push(ringGeo, ringMat, cylGeo, cylMat);
		}
		_buildLayer20_SpatialRiftAndAccretionDisks() {
			const group = new three.Group();
			group.position.y = this.sphereHeight;
			const riftGeo = this._sharedGeo("riftQuad", () => new three.PlaneGeometry(4.6, 1.8, 1, 1));
			const riftUniforms = {
				uOpen: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const riftMat = new three.ShaderMaterial({
				uniforms: riftUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uOpen, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float width = max(0.015, (1.0 - p.x * p.x) * (0.08 + 0.42 * uOpen));
          float d = abs(p.y) / width;
          if (d > 2.2) discard;
          float blackCore = 1.0 - smoothstep(0.55, 0.92, d);
          float rimGlow = exp(-pow((d - 0.95) * 3.8, 2.0));
          vec3 col = mix(vec3(0.01, 0.0, 0.03), mix(uRim, uCore, 0.55) * (1.2 + 0.4 * uGlow), smoothstep(0.25, 0.9, rimGlow));
          float alpha = clamp(max(blackCore, rimGlow), 0.0, 1.0) * smoothstep(1.0, 0.72, abs(p.x)) * uOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
			});
			const birthRift = new three.Mesh(riftGeo, riftMat);
			birthRift.rotation.z = .28;
			birthRift.renderOrder = 8;
			group.add(birthRift);
			const diskGeo = this._sharedGeo("accDisk_" + this.baseRadius, () => {
				const g = new three.RingGeometry(this.baseRadius * 1.18, this.baseRadius * 2.48, 40, 1);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const diskUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() },
				uVoid: { value: this._cVoid.clone() }
			};
			const diskMat = new three.ShaderMaterial({
				uniforms: diskUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec3 vPos;
        uniform sampler2D uNoiseTex;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm, uVoid;
        void main() {
          float r = length(vPos.xz);
          float nr = (r - 4.67) * 0.1941748;
          if (nr < 0.0 || nr > 1.0) discard;
          float ang = atan(vPos.z, vPos.x);
          float swirl = ang + nr * 4.5 - uTime * 3.4;
          float s1 = texture2D(uNoiseTex, vec2(cos(swirl) * 0.42 + 0.15, sin(swirl) * 0.42 + 0.51) + nr * 0.60).r;
          float s2 = texture2D(uNoiseTex, vec2(cos(swirl * 2.0) * 0.78, sin(swirl * 2.0) * 0.78) + nr * 1.08 - uTime * 0.24).g;
          float band = smoothstep(0.0, 0.16, nr) * (1.0 - smoothstep(0.55, 1.0, nr));
          float streak = smoothstep(0.32, 0.82, s1 * 0.58 + s2 * 0.52);
          float ihd = (nr - 0.16) * 10.0;
          float innerHot = exp(-(ihd * ihd));
          vec3 diskHue = mix(uWarm, uCool, smoothstep(0.10, 0.85, nr));
          vec3 col = mix(uVoid * 0.7 + vec3(0.03, 0.005, 0.06), mix(diskHue, uRim, 0.35), streak * 0.88);
          col = mix(col, uCore, innerHot * 0.45) * (0.95 + 0.38 * uGlow);
          float alpha = band * (0.35 + 0.65 * streak) * uOpacity * 0.56;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
			});
			const disk1 = new three.Mesh(diskGeo, diskMat);
			disk1.rotation.set(.42, 0, .32);
			disk1.renderOrder = 6;
			group.add(disk1);
			const disk2 = new three.Mesh(diskGeo, diskMat);
			disk2.rotation.set(-.38, 1.2, -.36);
			disk2.scale.setScalar(.86);
			disk2.renderOrder = 6;
			group.add(disk2);
			this.group.add(group);
			this._accretionDisks = {
				group,
				birthRift,
				riftUniforms,
				disk1,
				disk2,
				diskUniforms
			};
			this._uniformSets.push(riftUniforms, diskUniforms);
			this._disposables.push(riftGeo, riftMat, diskGeo, diskMat);
		}
		_buildLayer21_LevitatingMonolithSlabs() {
			const count = 18;
			const geo = this._createWeldedMonolithGeometry();
			const mat = this._createStylizedRockMaterial(2433579, .07);
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			const rnd = this._mulberry32(6060);
			const data = [];
			for (let i = 0; i < count; i++) {
				const ang = i / count * Math.PI * 2 + (rnd() - .5) * .22;
				data.push({
					ang,
					startR: 3.4 + rnd() * 2.2,
					orbitR: 6.2 + rnd() * 3.8,
					targetY: 2.2 + rnd() * 6.4,
					liftDelay: rnd() * .14,
					orbitSpeed: (.45 + rnd() * .55) * (i % 2 === 0 ? 1 : -1),
					size: .19 + rnd() * .18,
					tilt: new three.Vector3((rnd() - .5) * 1.4, rnd() * 6.28, (rnd() - .5) * 1.4),
					rotSpeed: new three.Vector3((rnd() - .5) * 1.2, (rnd() - .5) * 1.4, (rnd() - .5) * 1.2),
					blastSpeed: 5.5 + rnd() * 5.5,
					blastUp: 3.2 + rnd() * 4.2
				});
			}
			this.group.add(inst);
			this._monoliths = {
				inst,
				mat,
				data,
				count
			};
			this._disposables.push(mat);
		}
		_buildLayer22_ExternalGroundingLightning() {
			const rnd = this._mulberry32(7331);
			const bolts = [];
			const mainCount = 5;
			const mainSegs = 12;
			const forkSegs = 4;
			for (let i = 0; i < mainCount; i++) {
				const ang = i / mainCount * Math.PI * 2 + .35;
				const targetR = .25 + rnd() * 1.25;
				bolts.push({
					isFork: false,
					parentIdx: -1,
					branchAt: 0,
					segs: mainSegs,
					ang,
					targetR,
					width: .48 + rnd() * .14,
					seed: rnd() * 100,
					freq: 3.5 + rnd() * 2
				});
			}
			for (let f = 0; f < 5; f++) {
				const pIdx = f % mainCount;
				bolts.push({
					isFork: true,
					parentIdx: pIdx,
					branchAt: 3 + f % 4,
					segs: forkSegs,
					ang: bolts[pIdx].ang + (rnd() - .5) * .9,
					targetR: bolts[pIdx].targetR + (rnd() - .5) * 1.8,
					width: .085 + rnd() * .035,
					seed: rnd() * 100,
					freq: 8.5 + rnd() * 5
				});
			}
			let totalVerts = 0, totalIndices = 0;
			for (const b of bolts) {
				b.vertOffset = totalVerts;
				totalVerts += (b.segs + 1) * 2;
				totalIndices += b.segs * 6;
				b.pts = Array.from({ length: b.segs + 1 }, () => new three.Vector3());
			}
			const positions = new Float32Array(totalVerts * 3);
			const uvs = new Float32Array(totalVerts * 2);
			const indices = new Uint16Array(totalIndices);
			let iPtr = 0;
			for (const b of bolts) {
				for (let sIdx = 0; sIdx <= b.segs; sIdx++) {
					const u = sIdx / b.segs;
					const vi = b.vertOffset + sIdx * 2;
					uvs[vi * 2] = u;
					uvs[vi * 2 + 1] = 0;
					uvs[(vi + 1) * 2] = u;
					uvs[(vi + 1) * 2 + 1] = 1;
				}
				for (let sIdx = 0; sIdx < b.segs; sIdx++) {
					const v0 = b.vertOffset + sIdx * 2;
					indices[iPtr++] = v0;
					indices[iPtr++] = v0 + 1;
					indices[iPtr++] = v0 + 2;
					indices[iPtr++] = v0 + 1;
					indices[iPtr++] = v0 + 3;
					indices[iPtr++] = v0 + 2;
				}
			}
			const geo = new three.BufferGeometry();
			geo.setAttribute("position", new three.BufferAttribute(positions, 3));
			geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
			geo.setIndex(new three.BufferAttribute(indices, 1));
			const uniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float dist = abs(vUv.y - 0.5) * 2.0;
          float core = smoothstep(0.40, 0.0, dist);
          float aura = exp(-dist * 3.2);
          float endFade = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.85, 1.0, vUv.x));
          vec3 col = mix(uPrimary, uRim, aura * 0.78);
          col = mix(col, mix(uRim, uCore, 0.72), core * 0.72);
          gl_FragColor = vec4(col * (1.15 + 0.38 * uGlow), (aura * 0.78 + core * 0.52) * endFade * uOpacity);
        }
      `
			});
			const mesh = new three.Mesh(geo, mat);
			mesh.frustumCulled = false;
			mesh.renderOrder = 9;
			this.group.add(mesh);
			this._groundArcs = {
				mesh,
				geo,
				positions,
				bolts,
				uniforms
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer23_CataclysmSecondWave() {
			const group = new three.Group();
			const pCount = 10;
			const pGeo = this._sharedGeo("geyserPillar", () => {
				const g = new three.CylinderGeometry(.18, .56, 7.6, 8, 1, true);
				g.translate(0, 3.8, 0);
				return g;
			});
			const pUniforms = {
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const pMat = new three.ShaderMaterial({
				uniforms: pUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float streak = 0.45 + 0.55 * sin(vUv.x * 25.13 + uTime * 10.0) * sin(vUv.y * 10.0 - uTime * 18.0);
          float vFade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
          vec3 col = mix(uPrimary, uRim, streak * 0.72);
          col = mix(col, uCore, smoothstep(0.80, 1.0, streak) * 0.35);
          gl_FragColor = vec4(col * (1.05 + 0.36 * uGlow), vFade * streak * uOpacity * 0.85);
        }
      `
			});
			const pInst = new three.InstancedMesh(pGeo, pMat, pCount);
			pInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			pInst.frustumCulled = false;
			pInst.renderOrder = 8;
			const rnd = this._mulberry32(31415);
			const pData = [];
			for (let i = 0; i < pCount; i++) {
				const ang = i / pCount * Math.PI * 2 + (rnd() - .5) * .35;
				pData.push({
					x: Math.cos(ang) * (3.9 + rnd() * 1.6),
					z: Math.sin(ang) * (3.9 + rnd() * 1.6),
					tiltX: (rnd() - .5) * .28,
					tiltZ: (rnd() - .5) * .28,
					hScale: .75 + rnd() * .75,
					delay: rnd() * .03
				});
			}
			group.add(pInst);
			this.group.add(group);
			this._cataclysm2 = {
				group,
				pInst,
				pUniforms,
				pData,
				pCount
			};
			this._uniformSets.push(pUniforms);
			this._disposables.push(pGeo, pMat);
		}
		_buildLayer24_ShatteredDimensionShards() {
			const count = 48;
			const geo = new three.BufferGeometry();
			const verts = new Float32Array([
				0,
				.55,
				0,
				-.24,
				.04,
				.05,
				.28,
				-.05,
				.04,
				.02,
				-.48,
				0,
				-.18,
				.06,
				-.06,
				.22,
				-.04,
				-.05
			]);
			const idx = [
				0,
				1,
				2,
				1,
				3,
				2,
				0,
				5,
				4,
				4,
				5,
				3,
				0,
				4,
				1,
				1,
				4,
				3,
				0,
				2,
				5,
				2,
				3,
				5
			];
			geo.setAttribute("position", new three.BufferAttribute(verts, 3));
			geo.setIndex(idx);
			geo.computeVertexNormals();
			const uniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec3 vN, vV;
        void main() {
          vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        varying vec3 vN, vV;
        uniform float uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float ndv = abs(dot(normalize(vN), normalize(vV)));
          float fres = pow(1.0 - ndv, 2.2);
          // Chromatic prism dispersion: obsidian mirror center -> iridescent cyan/magenta/violet prism rim!
          vec3 prism = mix(vec3(0.28, 0.85, 1.0), uRim, smoothstep(0.15, 0.85, fres));
          vec3 col = mix(vec3(0.03, 0.01, 0.07), prism * (1.25 + 0.45 * uGlow), clamp(fres * 1.25, 0.0, 1.0));
          col += uCore * pow(fres, 4.0) * 0.65;
          gl_FragColor = vec4(col, (0.58 + 0.40 * fres) * uOpacity);
        }
      `
			});
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			inst.renderOrder = 8;
			const rnd = this._mulberry32(2424);
			const data = [];
			for (let i = 0; i < count; i++) {
				const ang = rnd() * Math.PI * 2;
				data.push({
					ang,
					rad: 2.2 + rnd() * 3.8,
					yOff: (rnd() - .42) * 3.8,
					orbitSpd: (.4 + rnd() * .7) * (i % 2 === 0 ? 1 : -1),
					size: .35 + rnd() * .58,
					rot: new three.Vector3(rnd() * 6, rnd() * 6, rnd() * 6),
					rotSpd: new three.Vector3((rnd() - .5) * 4, (rnd() - .5) * 4, (rnd() - .5) * 4),
					blastSpd: 6.5 + rnd() * 7,
					blastY: 2 + rnd() * 5
				});
			}
			this.group.add(inst);
			this._dimensionShards = {
				inst,
				uniforms,
				data,
				count
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer26_CosmicStardustVortex() {
			const count = 360;
			const rnd = this._mulberry32(2626);
			const positions = new Float32Array(count * 3);
			const aSeeds = new Float32Array(count * 4);
			for (let i = 0; i < count; i++) {
				aSeeds[i * 4] = rnd() * Math.PI * 2;
				aSeeds[i * 4 + 1] = 2 + rnd() * 9.5;
				aSeeds[i * 4 + 2] = (rnd() - .45) * 5.5;
				aSeeds[i * 4 + 3] = rnd();
			}
			const geo = new three.BufferGeometry();
			geo.setAttribute("position", new three.BufferAttribute(positions, 3));
			geo.setAttribute("aSeed", new three.BufferAttribute(aSeeds, 4));
			const uniforms = {
				uTime: { value: 0 },
				uProgress: { value: 0 },
				uSphereY: { value: this.sphereHeight },
				uGrav: { value: 1 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				vertexShader: `
        attribute vec4 aSeed;
        uniform float uTime, uProgress, uSphereY, uGrav;
        varying float vTwinkle;
        varying float vHue;
        void main() {
          float ang0 = aSeed.x;
          float rad0 = aSeed.y;
          float y0 = aSeed.z;
          float ph = aSeed.w;
          vHue = ph;
          vTwinkle = 0.55 + 0.45 * sin(uTime * (6.0 + ph * 8.0) + ph * 20.0);

          vec3 pos;
          if (uProgress < 0.74) {
            // Logarithmic galactic spiral being devoured into the black hole!
            float cyc = fract(uTime * (0.28 + ph * 0.25) * uGrav + ph);
            float r = mix(rad0, 1.1, cyc * cyc);
            float ang = ang0 + cyc * 4.2 + uTime * 0.55;
            float y = uSphereY + y0 * (1.0 - cyc * 0.75);
            pos = vec3(cos(ang) * r, max(0.2, y), sin(ang) * r);
          } else {
            // Gentle mythic starlight fallout snow drifting down after cataclysm
            float ft = (uProgress - 0.74) / 0.26;
            float ang = ang0 + ft * 1.4;
            float r = rad0 * (0.45 + 0.85 * pow(ft, 0.6));
            float y = max(0.15, (uSphereY + 2.8 + y0) - ft * (3.2 + ph * 2.5));
            pos = vec3(cos(ang) * r, y, sin(ang) * r);
          }
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          gl_PointSize = clamp((16.0 + ph * 22.0) / max(-mv.z, 1.0), 2.0, 9.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform float uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm;
        varying float vTwinkle, vHue;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float star = exp(-d * 7.5);
          vec3 col = vHue < 0.38 ? mix(uCool, uPrimary, vHue / 0.38) : (vHue < 0.72 ? mix(uPrimary, uRim, (vHue - 0.38) / 0.34) : mix(uRim, uWarm, (vHue - 0.72) / 0.28));
          col = mix(col, uCore, smoothstep(0.35, 0.95, star) * 0.85);
          gl_FragColor = vec4(col * (1.1 + 0.35 * uGlow), star * vTwinkle * uOpacity);
        }
      `
			});
			const pts = new three.Points(geo, mat);
			pts.frustumCulled = false;
			pts.renderOrder = 8;
			this.group.add(pts);
			this._stardust = {
				pts,
				uniforms
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer28_PerimeterArcanePylons() {
			const count = 6;
			const geo = this._sharedGeo("pylonObelisk", () => {
				const g = new three.CylinderGeometry(.06, .34, 3.6, 4, 1);
				g.translate(0, 1.8, 0);
				return g;
			});
			const uniforms = {
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float pulse = 0.5 + 0.5 * sin(vUv.y * 12.0 - uTime * 7.0);
          float edge = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
          vec3 col = mix(uPrimary, mix(uRim, uCore, 0.35), pulse * 0.7);
          gl_FragColor = vec4(col * (0.95 + 0.35 * uGlow), edge * (0.42 + 0.58 * pulse) * uOpacity * 0.68);
        }
      `
			});
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			inst.renderOrder = 4;
			this.group.add(inst);
			this._pylons = {
				inst,
				uniforms,
				count
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer29_GroundPressureRipples() {
			const count = 3;
			const geo = this._sharedGeo("pressureRing", () => {
				const g = new three.RingGeometry(.86, 1, 36, 1);
				g.rotateX(-Math.PI / 2);
				return g;
			});
			const uniforms = {
				uNoiseTex: { value: this._noiseTex },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() }
			};
			const mat = new three.ShaderMaterial({
				uniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec3 vPos;
        void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        varying vec3 vPos;
        uniform sampler2D uNoiseTex;
        uniform float uOpacity, uGlow;
        uniform vec3 uPrimary, uRim;
        void main() {
          float r = length(vPos.xz);
          float ang = atan(vPos.z, vPos.x);
          float n = texture2D(uNoiseTex, vec2(ang * 0.48 + 0.5, r * 2.2)).r;
          float band = smoothstep(0.86, 0.93, r) * (1.0 - smoothstep(0.93, 1.0, r)) * smoothstep(0.28, 0.78, n);
          if (band < 0.02) discard;
          vec3 col = mix(vec3(0.46, 0.40, 0.35), vec3(0.76, 0.68, 0.58), n);
          gl_FragColor = vec4(col, band * uOpacity * 0.42);
        }
      `
			});
			const inst = new three.InstancedMesh(geo, mat, count);
			inst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			inst.frustumCulled = false;
			inst.renderOrder = 4;
			this.group.add(inst);
			this._groundRipples = {
				inst,
				uniforms,
				count
			};
			this._uniformSets.push(uniforms);
			this._disposables.push(geo, mat);
		}
		_buildLayer30_ThreeStageCataclysmFinale() {
			const group = new three.Group();
			const flareGeo = this._sharedGeo("flareQuad", () => new three.PlaneGeometry(11.5, 4.2, 1, 1));
			const flareUniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const flareMat = new three.ShaderMaterial({
				uniforms: flareUniforms,
				transparent: true,
				depthWrite: false,
				depthTest: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uOpacity, uGlow;
        uniform vec3 uRim, uCore;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float hBeam = exp(-abs(p.y) * 26.0) * (1.0 - smoothstep(0.1, 1.0, abs(p.x)));
          float vBeam = exp(-abs(p.x) * 22.0) * (1.0 - smoothstep(0.1, 1.0, abs(p.y)));
          float center = exp(-length(p * vec2(2.2, 1.4)) * 5.5);
          float m = clamp(hBeam + vBeam * 0.72 + center, 0.0, 1.0);
          vec3 col = mix(uRim, uCore, clamp(center + hBeam * 0.75, 0.0, 1.0));
          gl_FragColor = vec4(col * (1.2 + 0.35 * uGlow), m * uOpacity);
        }
      `
			});
			const crossFlare = new three.Mesh(flareGeo, flareMat);
			crossFlare.renderOrder = 11;
			group.add(crossFlare);
			const voidExpGeo = this._sharedGeo("voidExpSphere", () => new three.SphereGeometry(1, 28, 18));
			const voidExpUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uCrack: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const voidExpMat = new three.ShaderMaterial({
				uniforms: voidExpUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide,
				vertexShader: `
        varying vec3 vN, vV, vLocal;
        void main() {
          vLocal = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        varying vec3 vN, vV, vLocal;
        uniform float uCrack, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        uniform sampler2D uNoiseTex;
        void main() {
          float ndv = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
          float fres = pow(1.0 - ndv, 2.4);
          float n = texture2D(uNoiseTex, vLocal.xz * 0.85 + vec2(0.5)).r * 0.62 + texture2D(uNoiseTex, vLocal.xy * 1.45 + vec2(0.5)).g * 0.38;
          // Fractal shell erosion as uCrack grows from 0 -> 1!
          if (n < uCrack * 0.92) discard;
          float crackEdge = smoothstep(uCrack * 0.92 + 0.14, uCrack * 0.92, n);
          vec3 edgeCol = mix(uRim, uCore, crackEdge * 0.65) * (1.15 + 0.4 * uGlow);
          vec3 col = mix(vec3(0.02, 0.005, 0.05), edgeCol, clamp(crackEdge + fres * 0.85, 0.0, 1.0));
          gl_FragColor = vec4(col, (0.76 + 0.22 * fres) * uOpacity);
        }
      `
			});
			const voidExpSphere = new three.Mesh(voidExpGeo, voidExpMat);
			voidExpSphere.position.y = .65;
			voidExpSphere.renderOrder = 7;
			group.add(voidExpSphere);
			const beamGeo = this._sharedGeo("cataclysmBeam", () => {
				const g = new three.CylinderGeometry(1.45, 2.15, 16.5, 20, 1, true);
				g.translate(0, 8.25, 0);
				return g;
			});
			const beamUniforms = {
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const beamMat = new three.ShaderMaterial({
				uniforms: beamUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float bands = 0.45 + 0.55 * sin(vUv.x * 31.416 + uTime * 8.0) * sin(vUv.y * 12.0 - uTime * 16.0);
          float vFade = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
          vec3 col = mix(uPrimary, uRim, bands * 0.72);
          col = mix(col, uCore, smoothstep(0.84, 1.0, bands) * 0.32);
          gl_FragColor = vec4(col * (0.95 + 0.35 * uGlow), vFade * bands * uOpacity * 0.62);
        }
      `
			});
			const skyBeam = new three.Mesh(beamGeo, beamMat);
			skyBeam.renderOrder = 7;
			group.add(skyBeam);
			const petalCount = 16;
			const pVerts = [], pUvs = [], pIdx = [];
			const pSegs = 8;
			for (let j = 0; j <= pSegs; j++) {
				const f = j / pSegs;
				const w = Math.sin(Math.pow(f, .7) * Math.PI) * 1.48;
				const z = f * 6.4;
				const curveY = Math.sin(f * Math.PI * .85) * 1.75 + f * 1.25;
				pVerts.push(-w, curveY, z, w, curveY, z);
				pUvs.push(0, f, 1, f);
			}
			for (let j = 0; j < pSegs; j++) {
				const k = j * 2;
				pIdx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
			}
			const petalGeo = new three.BufferGeometry();
			petalGeo.setAttribute("position", new three.Float32BufferAttribute(pVerts, 3));
			petalGeo.setAttribute("uv", new three.Float32BufferAttribute(pUvs, 2));
			petalGeo.setIndex(pIdx);
			const petalUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() },
				uCool: { value: this._cCool.clone() },
				uWarm: { value: this._cWarm.clone() }
			};
			const petalMat = new three.ShaderMaterial({
				uniforms: petalUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uNoiseTex;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore, uCool, uWarm;
        void main() {
          float dx = abs(vUv.x - 0.5) * 2.0;
          float n = texture2D(uNoiseTex, vec2(vUv.x * 0.72, vUv.y * 0.60 - uTime * 0.54)).r;
          float edge = smoothstep(0.95, 0.25, dx + (n - 0.5) * 0.45);
          float spine = exp(-dx * 4.2);
          float lenFade = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
          vec3 petalHue = mix(uWarm, uCool, smoothstep(0.15, 0.88, vUv.y));
          vec3 col = mix(petalHue, uRim, smoothstep(0.35, 0.88, spine + n * 0.35) * 0.55);
          col = mix(col, uCore, spine * (1.0 - vUv.y * 0.7) * 0.20);
          float alpha = edge * lenFade * (0.45 + 0.55 * n) * uOpacity * 0.78;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col * (1.08 + 0.36 * uGlow), alpha);
        }
      `
			});
			const petalInst = new three.InstancedMesh(petalGeo, petalMat, petalCount);
			petalInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			petalInst.frustumCulled = false;
			petalInst.renderOrder = 8;
			group.add(petalInst);
			const ring3DGeo = this._sharedGeo("ring3DSupernova", () => new three.RingGeometry(.84, 1, 40, 1));
			const ring3DUniforms = {
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uPrimary: { value: this._cPrimary.clone() },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const ring3DMat = new three.ShaderMaterial({
				uniforms: ring3DUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec3 vPos;
        uniform float uTime, uOpacity, uGlow;
        uniform vec3 uPrimary, uRim, uCore;
        void main() {
          float r = length(vPos.xy);
          float ang = atan(vPos.y, vPos.x);
          float crest = exp(-pow((r - 0.935) * 32.0, 2.0));
          float streak = 0.55 + 0.45 * sin(ang * 14.0 + uTime * 9.0) * cos(ang * 6.0 - uTime * 5.0);
          vec3 col = mix(uPrimary, uRim, 0.78);
          col = mix(col, uCore, crest * 0.45);
          gl_FragColor = vec4(col * (1.1 + 0.4 * uGlow), crest * streak * uOpacity * 0.92);
        }
      `
			});
			const ring3DInst = new three.InstancedMesh(ring3DGeo, ring3DMat, 3);
			ring3DInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			ring3DInst.frustumCulled = false;
			ring3DInst.renderOrder = 9;
			group.add(ring3DInst);
			const shellCount = 64;
			const shGeo = this._sharedGeo("obsidianShell", () => new three.CylinderGeometry(.42, .52, .09, 5, 1));
			const shUniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const shMat = new three.ShaderMaterial({
				uniforms: shUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `
        varying vec3 vN, vV;
        void main() {
          vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        varying vec3 vN, vV;
        uniform float uOpacity, uGlow;
        uniform vec3 uRim, uCore;
        void main() {
          float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.7);
          vec3 edge = mix(uRim, uCore, f * 0.55) * (1.2 + 0.4 * uGlow);
          vec3 col = mix(vec3(0.02, 0.005, 0.05), edge, smoothstep(0.18, 0.85, f));
          gl_FragColor = vec4(col, (0.85 + 0.15 * f) * uOpacity);
        }
      `
			});
			const shellInst = new three.InstancedMesh(shGeo, shMat, shellCount);
			shellInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			shellInst.frustumCulled = false;
			shellInst.renderOrder = 8;
			const shRnd = this._mulberry32(3030);
			const shellData = [];
			for (let i = 0; i < shellCount; i++) {
				const ang = shRnd() * Math.PI * 2;
				const elev = .15 + shRnd() * 1.15;
				shellData.push({
					dx: Math.cos(ang) * Math.cos(elev),
					dy: Math.sin(elev),
					dz: Math.sin(ang) * Math.cos(elev),
					spd: 5.8 + shRnd() * 7.2,
					size: .58 + shRnd() * .95,
					rot: new three.Vector3(shRnd() * 6, shRnd() * 6, shRnd() * 6),
					rotV: new three.Vector3((shRnd() - .5) * 11, (shRnd() - .5) * 11, (shRnd() - .5) * 11)
				});
			}
			group.add(shellInst);
			const spkCount = 240;
			const spkGeo = this._sharedGeo("sparkQuad", () => new three.PlaneGeometry(.11, 1.35, 1, 1));
			spkGeo.rotateX(Math.PI / 2);
			const spkUniforms = {
				uOpacity: { value: 0 },
				uGlow: { value: 1 },
				uRim: { value: this._cRim.clone() },
				uCore: { value: this._cCore.clone() }
			};
			const spkMat = new three.ShaderMaterial({
				uniforms: spkUniforms,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform float uOpacity, uGlow;
        uniform vec3 uRim, uCore;
        void main() {
          float dx = abs(vUv.x - 0.5) * 2.0;
          float core = exp(-dx * 4.0) * smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.80, 1.0, vUv.y));
          vec3 col = mix(uRim, uCore, smoothstep(0.30, 0.95, vUv.y) * 0.85);
          gl_FragColor = vec4(col * (1.2 + 0.4 * uGlow), core * uOpacity);
        }
      `
			});
			const spkInst = new three.InstancedMesh(spkGeo, spkMat, spkCount);
			spkInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			spkInst.frustumCulled = false;
			spkInst.renderOrder = 10;
			const spkData = [];
			for (let i = 0; i < spkCount; i++) {
				const ang = shRnd() * Math.PI * 2;
				const horiz = 3.2 + shRnd() * 9.5;
				const up = 4.5 + shRnd() * 10.5;
				spkData.push({
					vx: Math.cos(ang) * horiz,
					vy: up,
					vz: Math.sin(ang) * horiz,
					delay: shRnd() * .035,
					scale: .65 + shRnd() * 1.1
				});
			}
			group.add(spkInst);
			this.group.add(group);
			this._finale3Stage = {
				group,
				crossFlare,
				flareUniforms,
				voidExpSphere,
				voidExpUniforms,
				skyBeam,
				beamUniforms,
				petalInst,
				petalUniforms,
				petalCount,
				ring3DInst,
				ring3DUniforms,
				shellInst,
				shUniforms,
				shellData,
				shellCount,
				spkInst,
				spkUniforms,
				spkData,
				spkCount
			};
			this._uniformSets.push(flareUniforms, voidExpUniforms, beamUniforms, petalUniforms, ring3DUniforms, shUniforms, spkUniforms);
			this._disposables.push(flareGeo, flareMat, voidExpGeo, voidExpMat, beamGeo, beamMat, petalGeo, petalMat, ring3DGeo, ring3DMat, shGeo, shMat, spkGeo, spkMat);
		}
		_buildLayer31_MultiStageInkSpeedlines() {
			const group = new three.Group();
			const makeBatchedInkMat = (rimBoost = 1.15) => {
				const uniforms = {
					uGlow: { value: 1 },
					uInk: { value: 1 },
					uNoiseTex: { value: this._noiseTex },
					uPrimary: { value: this._cPrimary.clone() },
					uRim: { value: this._cRim.clone() },
					uCool: { value: this._cCool.clone() },
					uWarm: { value: this._cWarm.clone() },
					uVoid: { value: this._cVoid.clone() }
				};
				const mat = new three.ShaderMaterial({
					uniforms,
					transparent: true,
					depthWrite: false,
					blending: three.NormalBlending,
					side: three.DoubleSide,
					vertexShader: `
          attribute float aAlpha;
          varying vec2 vUv;
          varying float vAlpha;
          void main() {
            vUv = uv;
            vAlpha = aAlpha;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }
        `,
					fragmentShader: `
          varying vec2 vUv;
          varying float vAlpha;
          uniform float uGlow, uInk;
          uniform vec3 uPrimary, uRim, uCool, uWarm, uVoid;
          uniform sampler2D uNoiseTex;
          void main() {
            if (vAlpha < 0.01) discard;
            float u = vUv.x;
            float v = abs(vUv.y - 0.5) * 2.0;
            float taper = smoothstep(0.0, 0.35, u) * (1.0 - smoothstep(0.62, 1.0, u));
            float bristle = texture2D(uNoiseTex, vec2(u * 1.4, vUv.y * 3.5)).g;
            float width = taper * (0.65 + 0.45 * bristle);
            float inkMask = smoothstep(width + 0.08, width * 0.45, v);
            float rimEdge = smoothstep(width + 0.20, width + 0.02, v) * (1.0 - inkMask);

            float alpha = clamp(inkMask * 0.96 + rimEdge * 0.65, 0.0, 1.0) * vAlpha * min(1.35, uInk);
            if (alpha < 0.02) discard;

            vec3 inkCol = vec3(0.010, 0.012, 0.022);
            vec3 edgeCol = mix(uCool, uPrimary, smoothstep(0.15, 0.85, u)) * (0.48 + 0.22 * uGlow);
            vec3 finalCol = mix(edgeCol, inkCol, smoothstep(0.15, 0.65, inkMask));
            gl_FragColor = vec4(finalCol, alpha);
          }
        `
				});
				this._uniformSets.push(uniforms);
				this._disposables.push(mat);
				return {
					mat,
					uniforms
				};
			};
			const rnd = this._mulberry32(3131);
			const strokeGeo = this._sharedGeo("inkStrokeQuad", () => new three.PlaneGeometry(.062, 1.35, 1, 1));
			strokeGeo.rotateX(Math.PI / 2);
			const uvAttr = strokeGeo.attributes.uv;
			for (let i = 0; i < uvAttr.count; i++) uvAttr.setXY(i, uvAttr.getY(i), uvAttr.getX(i));
			const pullCount = 36, windCount = 34, blastCount = 48, pylonInkCount = 18, rockInkCount = 28;
			const totalStrokes = 164;
			const strokeAlphas = new Float32Array(totalStrokes);
			strokeGeo.setAttribute("aAlpha", new three.InstancedBufferAttribute(strokeAlphas, 1));
			const strokeM = makeBatchedInkMat(1.18);
			const strokeBatch = new three.InstancedMesh(strokeGeo, strokeM.mat, totalStrokes);
			strokeBatch.instanceMatrix.setUsage(three.DynamicDrawUsage);
			strokeBatch.frustumCulled = false;
			strokeBatch.renderOrder = 9;
			group.add(strokeBatch);
			this._disposables.push(strokeGeo);
			const arcVerts = [], arcUvs = [], arcIdx = [];
			const arcSegs = 10;
			for (let i = 0; i <= arcSegs; i++) {
				const f = i / arcSegs;
				const a = (f - .5) * 1.15;
				const rIn = .973, rOut = 1.027;
				arcVerts.push(Math.cos(a) * rIn, 0, Math.sin(a) * rIn, Math.cos(a) * rOut, 0, Math.sin(a) * rOut);
				arcUvs.push(f, 0, f, 1);
			}
			for (let i = 0; i < arcSegs; i++) {
				const k = i * 2;
				arcIdx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
			}
			const arcGeo = new three.BufferGeometry();
			arcGeo.setAttribute("position", new three.Float32BufferAttribute(arcVerts, 3));
			arcGeo.setAttribute("uv", new three.Float32BufferAttribute(arcUvs, 2));
			arcGeo.setIndex(arcIdx);
			const swirlCount = 16, diskInkCount = 16;
			const totalArcs = 32;
			const arcAlphas = new Float32Array(totalArcs);
			arcGeo.setAttribute("aAlpha", new three.InstancedBufferAttribute(arcAlphas, 1));
			const arcM = makeBatchedInkMat(1.16);
			const arcBatch = new three.InstancedMesh(arcGeo, arcM.mat, totalArcs);
			arcBatch.instanceMatrix.setUsage(three.DynamicDrawUsage);
			arcBatch.frustumCulled = false;
			arcBatch.renderOrder = 8;
			group.add(arcBatch);
			this._disposables.push(arcGeo);
			const zigVerts = [], zigUvs = [], zigIdx = [];
			const zigSegs = 6;
			for (let i = 0; i <= zigSegs; i++) {
				const f = i / zigSegs;
				const j = i === 0 || i === zigSegs ? 0 : (i % 2 === 0 ? 1 : -1) * .14;
				const hw = .025 * (1 - Math.abs(f - .5) * 1.6);
				zigVerts.push(j - hw, 0, (f - .5) * 1.5, j + hw, 0, (f - .5) * 1.5);
				zigUvs.push(f, 0, f, 1);
			}
			for (let i = 0; i < zigSegs; i++) {
				const k = i * 2;
				zigIdx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
			}
			const zigGeo = new three.BufferGeometry();
			zigGeo.setAttribute("position", new three.Float32BufferAttribute(zigVerts, 3));
			zigGeo.setAttribute("uv", new three.Float32BufferAttribute(zigUvs, 2));
			zigGeo.setIndex(zigIdx);
			const boltInkCount = 28;
			const boltAlphas = new Float32Array(boltInkCount);
			zigGeo.setAttribute("aAlpha", new three.InstancedBufferAttribute(boltAlphas, 1));
			const boltInkM = makeBatchedInkMat(1.35);
			const boltInkInst = new three.InstancedMesh(zigGeo, boltInkM.mat, boltInkCount);
			boltInkInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			boltInkInst.frustumCulled = false;
			boltInkInst.renderOrder = 10;
			group.add(boltInkInst);
			this._disposables.push(zigGeo);
			const focusGeo = this._sharedGeo("inkFocusQuad", () => new three.PlaneGeometry(10.5, 10.5, 1, 1));
			const focusUniforms = {
				uNoiseTex: { value: this._noiseTex },
				uTime: { value: 0 },
				uOpacity: { value: 0 },
				uInk: { value: 1 },
				uRim: { value: this._cRim.clone() }
			};
			const focusMat = new three.ShaderMaterial({
				uniforms: focusUniforms,
				transparent: true,
				depthWrite: false,
				depthTest: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uNoiseTex;
        uniform float uTime, uOpacity, uInk;
        uniform vec3 uRim;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r < 0.22 || r > 0.98) discard;
          float ang = atan(p.y, p.x);
          float angNorm = (ang + 3.14159265) * 10.185916;
          float seg = floor(angNorm);
          float segU = fract(angNorm);
          float tStep = floor(uTime * 20.0) * 0.173;
          vec2 h = texture2D(uNoiseTex, vec2(seg * 0.015625 + tStep, 0.37 + tStep * 0.31)).rg;
          float h1 = h.r;
          float h2 = h.g;
          if (h2 < 0.34) discard;
          float startR = 0.24 + h1 * 0.34;
          float endR = 0.68 + h2 * 0.30;
          if (r < startR || r > endR) discard;
          float lenT = (r - startR) / max(0.05, endR - startR);
          float needle = sin(lenT * 3.14159);
          float thick = (0.022 + 0.055 * h1) * needle;
          float d = abs(segU - (0.35 + h2 * 0.30));
          float line = smoothstep(thick + 0.015, thick * 0.25, d);
          float edge = smoothstep(thick + 0.045, thick + 0.008, d) * (1.0 - line);
          float alpha = clamp(line * 0.96 + edge * 0.78, 0.0, 1.0) * needle * uOpacity * min(1.35, uInk);
          if (alpha < 0.02) discard;
          vec3 col = mix(uRim * 1.15, vec3(0.01, 0.0, 0.02), smoothstep(0.15, 0.65, line));
          gl_FragColor = vec4(col, alpha);
        }
      `
			});
			const focusMesh = new three.Mesh(focusGeo, focusMat);
			focusMesh.renderOrder = 10;
			group.add(focusMesh);
			this._uniformSets.push(focusUniforms);
			this._disposables.push(focusGeo, focusMat);
			const swirlData = Array.from({ length: swirlCount }, () => ({
				ang: rnd() * Math.PI * 2,
				rad: 3.4 + rnd() * 5.6,
				y: .14 + rnd() * 2.2,
				spd: 1.8 + rnd() * 2.6,
				tilt: (rnd() - .5) * .35
			}));
			const pullData = Array.from({ length: pullCount }, () => ({
				theta: rnd() * Math.PI * 2,
				phi: .35 + Math.acos(2 * rnd() - 1) * .72,
				phase: rnd(),
				spd: 1.1 + rnd() * .9,
				startR: 4.2 + rnd() * 4.5,
				wScale: .7 + rnd() * .9,
				lScale: 1 + rnd() * 1.3
			}));
			const windData = Array.from({ length: windCount }, () => ({
				ang: rnd() * Math.PI * 2,
				phase: rnd(),
				spd: 1 + rnd() * .85,
				wScale: 1 + rnd() * 1.1,
				lScale: 1.4 + rnd() * 1.5
			}));
			const blastData = Array.from({ length: blastCount }, () => {
				const ang = rnd() * Math.PI * 2;
				const elev = .08 + Math.pow(rnd(), 1.35) * 1.22;
				return {
					dx: Math.cos(ang) * Math.cos(elev),
					dy: Math.sin(elev),
					dz: Math.sin(ang) * Math.cos(elev),
					spd: 7 + rnd() * 11.5,
					delay: rnd() * .045,
					wScale: .95 + rnd() * 1.35,
					lScale: 1.3 + rnd() * 2.1
				};
			});
			const pylonInkData = Array.from({ length: pylonInkCount }, (_, i) => ({
				ang: i % 6 / 6 * Math.PI * 2 + .52 + (rnd() - .5) * .24,
				rad: 7.5 + (rnd() - .5) * .9,
				phase: rnd(),
				spd: 1.4 + rnd() * 1.1,
				wScale: .78 + rnd() * .52,
				lScale: 1.1 + rnd() * 1.2
			}));
			const diskInkData = Array.from({ length: diskInkCount }, (_, i) => ({
				diskIdx: i % 2,
				ang: rnd() * Math.PI * 2,
				rad: this.baseRadius * (1.28 + rnd() * 1.25),
				spd: (2.4 + rnd() * 2.2) * (i % 2 === 0 ? 1 : -1)
			}));
			const boltInkData = Array.from({ length: boltInkCount }, () => ({
				theta: rnd() * Math.PI * 2,
				phi: .35 + rnd() * 2.4,
				rad: this.baseRadius * (1.02 + rnd() * .45),
				scale: .65 + rnd() * .85,
				seed: rnd() * 50
			}));
			this.group.add(group);
			this._inkLines = {
				group,
				strokeBatch,
				strokeAlphas,
				totalStrokes,
				arcBatch,
				arcAlphas,
				totalArcs,
				boltInkInst,
				boltAlphas,
				boltInkData,
				boltInkCount,
				focusMesh,
				focusUniforms,
				swirlData,
				swirlCount,
				pullData,
				pullCount,
				windData,
				windCount,
				blastData,
				blastCount,
				pylonInkData,
				pylonInkCount,
				diskInkData,
				diskInkCount,
				rockInkCount
			};
		}
		applyConfig(partial = {}) {
			Object.assign(this.config, partial);
			this._cPrimary.set(this.config.primaryColor);
			this._cRim.set(this.config.rimColor);
			this._cCore.set(this.config.coreColor);
			this._cCool.set(this.config.coolColor);
			this._cWarm.set(this.config.warmColor);
			this._cVoid.set(this.config.voidColor);
			this.group.scale.setScalar(this.config.scale);
			for (const u of this._uniformSets) {
				if (u.uPrimary) u.uPrimary.value.copy(this._cPrimary);
				if (u.uRim) u.uRim.value.copy(this._cRim);
				if (u.uCore) u.uCore.value.copy(this._cCore);
				if (u.uCool) u.uCool.value.copy(this._cCool);
				if (u.uWarm) u.uWarm.value.copy(this._cWarm);
				if (u.uVoid) u.uVoid.value.copy(this._cVoid);
				if (u.uGlow) u.uGlow.value = this.config.glowIntensity;
				if (u.uInk) u.uInk.value = this.config.inkIntensity;
			}
			this._lightning.coreMat.color.copy(this._cCore);
			this._lightning.haloMat.color.copy(this._cRim);
			this._levitatingRocks.mat.emissive.copy(this._cPrimary);
			this._rubble.mat.emissive.copy(this._cPrimary);
			this._monoliths.mat.emissive.copy(this._cPrimary);
			this._aftermath.emberMat.color.copy(this._cRim);
			this._groundGlowDecal.material.color.copy(this._cRim);
		}
		setProgress(p, camera) {
			this.progress = Math.max(0, Math.min(1, p));
			const t = this.progress * this.duration;
			const grav = this.config.gravityPower;
			const glow = this.config.glowIntensity;
			const imp = this.config.impactPower;
			const dens = this.config.debrisDensity * this._lodScale;
			const camQuat = camera ? camera.quaternion : null;
			const drawProg = Math.pow(Math.max(0, Math.min(1, this.progress / .22)), .92);
			const impactDim = 1 - .72 * this._smoothstep(.735, .79, this.progress);
			const circleIntensity = (.85 + .48 * this._smoothstep(.22, .7, this.progress)) * impactDim;
			const circleFade = 1 - this._smoothstep(.8, .94, this.progress);
			this._magicCircle.uniforms.uTime.value = t * (1 + .45 * grav);
			this._magicCircle.uniforms.uDraw.value = drawProg;
			this._magicCircle.uniforms.uIntensity.value = circleIntensity;
			this._magicCircle.uniforms.uFade.value = circleFade;
			this._magicCircle.mesh.visible = circleFade > .005 && drawProg > .005;
			const tendrilOp = this._smoothstep(.18, .3, this.progress) * (1 - this._smoothstep(.69, .75, this.progress)) * .72;
			this._tendrils.uniforms.uTime.value = t * (.9 + .4 * grav);
			this._tendrils.uniforms.uOpacity.value = tendrilOp;
			this._tendrils.group.rotation.y = t * .65 * grav;
			this._tendrils.group.visible = tendrilOp > .01;
			const sphereAppear = this._easeOutBack((this.progress - .22) / .14);
			const chargeSwell = 1 + .16 * this._smoothstep(.36, .68, this.progress);
			const crushWave = (Math.exp(-Math.pow((this.progress - .54) * 32, 2)) + Math.exp(-Math.pow((this.progress - .64) * 32, 2))) * grav;
			const gravPulse = Math.sin(t * 7.5 * grav) * .032 * this._smoothstep(.45, .68, this.progress) - crushWave * .08;
			const vacuumPinch = this._smoothstep(.675, .734, this.progress);
			const pinch = 1 - .962 * Math.pow(vacuumPinch, 1.35);
			const burstCollapse = 1 - this._smoothstep(.74, .752, this.progress);
			const sphereScale = this.progress < .22 ? 1e-4 : Math.max(1e-4, sphereAppear * chargeSwell * (1 + gravPulse) * pinch * burstCollapse);
			const sphereAlpha = this._smoothstep(.22, .27, this.progress) * (1 - this._smoothstep(.742, .754, this.progress));
			const riseLift = this._easeOutCubic((this.progress - .655) / .057) * 2.65;
			const peakY = this.sphereHeight + 2.65;
			const slamDrop = this._easeInCubic((this.progress - .715) / .03) * (peakY - .85);
			const hoverFloat = Math.sin(t * 2.2) * .12 * (1 - this._smoothstep(.65, .68, this.progress));
			const sphereY = this.sphereHeight + hoverFloat + riseLift - slamDrop;
			const wakeY = this.sphereHeight + hoverFloat - slamDrop;
			this._voidCore.mesh.position.y = sphereY;
			this._voidCore.mesh.scale.setScalar(sphereScale);
			this._voidCore.mesh.visible = sphereAlpha > .01;
			this._voidCore.uniforms.uTime.value = t;
			this._voidCore.uniforms.uOpacity.value = sphereAlpha;
			this._voidCore.uniforms.uPulse.value = this._smoothstep(.45, .72, this.progress) * grav;
			this._rimHalo.mesh.position.y = sphereY;
			this._rimHalo.mesh.scale.setScalar(sphereScale * (1 + .04 * Math.sin(t * 10)));
			this._rimHalo.mesh.visible = sphereAlpha > .01;
			this._rimHalo.uniforms.uTime.value = t;
			this._rimHalo.uniforms.uOpacity.value = sphereAlpha;
			const lightOp = this._smoothstep(.26, .36, this.progress) * (1 - this._smoothstep(.74, .77, this.progress));
			this._lightning.group.visible = lightOp > .01;
			if (lightOp > .01) {
				this._lightning.group.position.y = sphereY;
				this._lightning.group.scale.setScalar(sphereScale);
				const flicker = .88 + .12 * Math.sin(t * 29);
				this._lightning.coreMat.opacity = Math.min(1, lightOp * .98 * flicker);
				this._lightning.haloMat.opacity = Math.min(.88, lightOp * .68 * (.65 + .35 * glow));
				const coreSz = (3.1 + 1 * this._smoothstep(.42, .7, this.progress)) * (.94 + .08 * Math.sin(t * 19));
				this._lightning.coreSprite.scale.set(coreSz, coreSz, 1);
				this._lightning.haloSprite.scale.set(coreSz * 2.1, coreSz * 2.1, 1);
				this._lightning.ribbonUniforms.uOpacity.value = lightOp * .96;
				this._lightning.group.updateMatrix();
				if (camera) {
					this._invMat.copy(this._lightning.group.matrix).invert();
					this._vCamLocal.copy(camera.position).applyMatrix4(this._invMat);
				} else this._vCamLocal.set(0, 1, 10);
				const stepT = Math.floor(t * 16) * 1.37;
				const originY = 0;
				const maxR = this.baseRadius * .9;
				const posArr = this._lightning.positions;
				const bolts = this._lightning.bolts;
				const reachMult = .78 + .22 * this._smoothstep(.3, .68, this.progress);
				for (let bIdx = 0; bIdx < bolts.length; bIdx++) {
					const b = bolts[bIdx];
					const segs = b.segs;
					const reach = maxR * b.len * reachMult;
					let ox = 0, oy = originY, oz = 0;
					if (b.isFork) {
						const parentPt = bolts[b.parentIdx].pts[b.branchAt];
						ox = parentPt.x;
						oy = parentPt.y;
						oz = parentPt.z;
					}
					for (let s = 0; s <= segs; s++) {
						const f = s / segs;
						const jAmp = Math.sin(f * Math.PI) * (b.isFork ? .15 : .26) * (.7 + .38 * grav);
						const j1 = Math.sin(f * b.freq + stepT + b.seed) * jAmp;
						const j2 = Math.cos(f * (b.freq * 1.35) - stepT * 1.2 + b.seed * 1.7) * jAmp;
						let px = ox + b.dir.x * reach * f + b.perp1.x * j1 + b.perp2.x * j2;
						let py = oy + b.dir.y * reach * f + b.perp1.y * j1 + b.perp2.y * j2;
						let pz = oz + b.dir.z * reach * f + b.perp1.z * j1 + b.perp2.z * j2;
						const len = Math.sqrt(px * px + py * py + pz * pz);
						if (len > maxR) {
							const k = maxR / len;
							px *= k;
							py *= k;
							pz *= k;
						}
						b.pts[s].set(px, py, pz);
					}
					for (let s = 0; s <= segs; s++) {
						const f = s / segs;
						const curr = b.pts[s];
						const prev = b.pts[Math.max(0, s - 1)];
						const next = b.pts[Math.min(segs, s + 1)];
						this._vTangent.subVectors(next, prev).normalize();
						this._vA.subVectors(this._vCamLocal, curr).normalize();
						this._vSide.crossVectors(this._vTangent, this._vA).normalize();
						const halfW = b.width * (1 - .72 * f);
						const vi = (b.vertOffset + s * 2) * 3;
						posArr[vi] = curr.x - this._vSide.x * halfW;
						posArr[vi + 1] = curr.y - this._vSide.y * halfW;
						posArr[vi + 2] = curr.z - this._vSide.z * halfW;
						posArr[vi + 3] = curr.x + this._vSide.x * halfW;
						posArr[vi + 4] = curr.y + this._vSide.y * halfW;
						posArr[vi + 5] = curr.z + this._vSide.z * halfW;
					}
				}
				this._lightning.ribbonGeo.attributes.position.needsUpdate = true;
			}
			const canOp = this._smoothstep(.26, .42, this.progress) * (1 - this._smoothstep(.74, .79, this.progress));
			this._accretionCanopy.group.visible = canOp > .01;
			if (canOp > .01) {
				const fallBoost = .85 + .32 * this._smoothstep(.45, .74, this.progress);
				const slamStretch = 1 + .38 * this._smoothstep(.7, .75, this.progress);
				this._accretionCanopy.group.position.y = wakeY;
				const wakeSuck = 1 - .86 * this._smoothstep(.69, .738, this.progress);
				this._accretionCanopy.group.scale.set(fallBoost * wakeSuck, fallBoost * slamStretch * wakeSuck, fallBoost * wakeSuck);
				this._accretionCanopy.cloudUniforms.uTime.value = t * (1 + .45 * grav);
				this._accretionCanopy.cloudUniforms.uOpacity.value = canOp;
				this._accretionCanopy.streakUniforms.uTime.value = t * (1.1 + .5 * grav);
				this._accretionCanopy.streakUniforms.uOpacity.value = canOp;
				const ac = this._accretionCanopy;
				ac.fleckUniforms.uOpacity.value = canOp;
				const activeFlecks = this.config.qualityMode === "performance" ? Math.floor(ac.fleckCount * .55) : ac.fleckCount;
				for (let i = 0; i < ac.fleckCount; i++) {
					if (i >= activeFlecks) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						ac.fleckInst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const d = ac.fleckData[i];
					const cyc = (t * d.spd * (.85 + .35 * grav) + d.phase) % 1;
					const v = .25 + cyc * .85;
					const wingStretch = 1 + .26 * Math.pow(Math.abs(Math.cos(d.ang)), 1.6) * v;
					const r = this.baseRadius * (.45 + 3.55 * Math.pow(v, .84)) * wingStretch;
					const y = -this.baseRadius * 1.08 + Math.pow(v, 2.05) * (this.baseRadius * 2.75) + Math.pow(Math.abs(Math.cos(d.ang)), 2) * .9 * v;
					const sc = d.size * Math.sin(cyc * Math.PI);
					this._dummy.position.set(Math.cos(d.ang) * r, y, Math.sin(d.ang) * r);
					if (camQuat) this._dummy.quaternion.copy(camQuat);
					this._dummy.rotateZ(d.rot + cyc * 1.4);
					this._dummy.scale.set(sc, sc * .85, 1);
					this._dummy.updateMatrix();
					ac.fleckInst.setMatrixAt(i, this._dummy.matrix);
				}
				ac.fleckInst.instanceMatrix.needsUpdate = true;
			}
			const streakEnv = this._smoothstep(.25, .36, this.progress) * (1 - this._smoothstep(.71, .75, this.progress));
			this._streaks.inst.visible = streakEnv > .01;
			if (streakEnv > .01) {
				this._streaks.uniforms.uOpacity.value = .72 * streakEnv;
				const activeCount = Math.max(10, Math.floor(this._streaks.count * Math.min(1, .55 + .45 * grav)));
				for (let i = 0; i < this._streaks.count; i++) {
					if (i >= activeCount) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._streaks.inst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const d = this._streaks.data[i];
					const cyc = (t * d.speed * .85 * grav + d.phase) % 1;
					const r = three.MathUtils.lerp(d.startR, this.baseRadius * .95, this._easeInCubic(cyc));
					const swirlAng = d.theta + cyc * 1.15 * grav;
					const px = Math.sin(d.phi) * Math.cos(swirlAng) * r;
					const py = sphereY + Math.cos(d.phi) * .72 * r;
					const pz = Math.sin(d.phi) * Math.sin(swirlAng) * r;
					const rNext = Math.max(1, r - .35);
					const aNext = swirlAng + .16;
					const tx = Math.sin(d.phi) * Math.cos(aNext) * rNext;
					const ty = sphereY + Math.cos(d.phi) * .72 * rNext;
					const tz = Math.sin(d.phi) * Math.sin(aNext) * rNext;
					const sc = Math.sin(cyc * Math.PI) * d.lenScale;
					this._dummy.position.set(px, py, pz);
					this._dummy.lookAt(tx, ty, tz);
					this._dummy.scale.set(sc * .85, sc * .85, sc * (.9 + cyc * .8));
					this._dummy.updateMatrix();
					this._streaks.inst.setMatrixAt(i, this._dummy.matrix);
				}
				this._streaks.inst.instanceMatrix.needsUpdate = true;
			}
			const dustEnv = this._smoothstep(.3, .46, this.progress) * (1 - this._smoothstep(.66, .715, this.progress));
			this._vortexDust.group.visible = dustEnv > .01;
			if (dustEnv > .01) {
				this._vortexDust.discUniforms.uTime.value = t * (.9 + .35 * grav);
				this._vortexDust.discUniforms.uOpacity.value = dustEnv;
				this._vortexDust.mat.opacity = .88 * dustEnv;
				const activeDust = Math.min(this._vortexDust.count, Math.floor(this._vortexDust.count * dens));
				for (let i = 0; i < this._vortexDust.count; i++) {
					if (i >= activeDust) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._vortexDust.inst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const d = this._vortexDust.data[i];
					const cyc = (t * d.speed * .55 * grav + d.heightOffset) % 1;
					const ang = d.angle + t * (1.1 + cyc * 1.4) * grav;
					const rad = three.MathUtils.lerp(d.radius, d.radius * .42, cyc);
					const y = .26 + Math.sin(cyc * Math.PI) * .95;
					const sc = d.scale * Math.sin(cyc * Math.PI) * (.75 + .65 * cyc);
					this._dummy.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
					if (camQuat) this._dummy.quaternion.copy(camQuat);
					this._dummy.rotateZ(t * d.spin);
					this._dummy.scale.set(sc * 1.95, sc * .62, sc);
					this._dummy.updateMatrix();
					this._vortexDust.inst.setMatrixAt(i, this._dummy.matrix);
				}
				this._vortexDust.inst.instanceMatrix.needsUpdate = true;
			}
			const levActive = this.progress >= .4 && this.progress <= .94;
			this._levitatingRocks.inst.visible = levActive;
			if (levActive) {
				const activeRocks = Math.min(this._levitatingRocks.count, Math.floor(this._levitatingRocks.count * dens));
				let rockOut = 0;
				for (let i = 0; i < activeRocks; i++) {
					const d = this._levitatingRocks.data[i];
					const liftT = this._easeOutCubic((this.progress - .4 - d.liftDelay * .4) / .24);
					if (liftT <= .001) continue;
					const orbAng = d.angle + t * d.orbitSpeed * grav;
					const curR = d.startR + (d.orbitR - d.startR) * liftT;
					let rx = Math.cos(orbAng) * curR;
					let ry = .06 + (d.targetY - .06) * liftT;
					let rz = Math.sin(orbAng) * curR;
					let sc = d.size * Math.min(1, liftT * 2.5);
					if (this.progress > .74) {
						const ft = (this.progress - .74) * this.duration;
						const flingDist = ft * d.flingSpeed * imp;
						rx += d.flingDir.x * flingDist;
						ry = Math.max(.06, ry + d.flingDir.y * flingDist - 4.8 * ft * ft);
						rz += d.flingDir.z * flingDist;
						sc *= 1 - this._smoothstep(.86, .94, this.progress);
					}
					if (sc <= .002) continue;
					if (this.progress < .74 && rz > .2 && Math.abs(rx) < 2.1 && ry < sphereY) rx += rx >= 0 ? 2.1 : -2.1;
					this._dummy.position.set(rx, ry, rz);
					this._dummy.rotation.set(t * d.rotSpeed.x, t * d.rotSpeed.y, t * d.rotSpeed.z);
					this._dummy.scale.setScalar(sc);
					this._dummy.updateMatrix();
					this._levitatingRocks.inst.setMatrixAt(rockOut++, this._dummy.matrix);
				}
				this._levitatingRocks.inst.count = rockOut;
				this._levitatingRocks.inst.visible = rockOut > 0;
				if (rockOut > 0) this._levitatingRocks.inst.instanceMatrix.needsUpdate = true;
			}
			const crackK = (this.progress - .74) / .26;
			const crackVis = crackK > 0;
			this._fissures.group.visible = crackVis;
			if (crackVis) {
				const expand = this._easeOutCubic(Math.min(1, crackK / .24)) * (.9 + .12 * imp);
				const op = this._smoothstep(0, .05, crackK) * (1 - this._smoothstep(.72, 1, crackK));
				this._fissures.uniforms.uTime.value = t;
				this._fissures.uniforms.uCrackExpand.value = expand;
				this._fissures.uniforms.uOpacity.value = op;
				this._fissures.rimUniforms.uOpacity.value = 1 - this._smoothstep(.78, 1, crackK);
				const rimFade = 1 - this._smoothstep(.76, 1, crackK);
				let rimOut = 0;
				for (let i = 0; i < this._fissures.rimCount; i++) {
					const d = this._fissures.rimData[i];
					const localK = crackK - d.delay;
					if (localK <= .001) continue;
					const pop = this._easeOutBack(Math.min(1, localK / .14)) * rimFade;
					if (pop <= .002) continue;
					const r = d.rad * (.9 + .12 * imp);
					this._dummy.position.set(Math.cos(d.ang) * r, -.55 + pop * d.lift, Math.sin(d.ang) * r);
					this._dummy.rotation.set(0, -d.ang + Math.PI * .5, 0);
					this._dummy.rotateX(-d.tilt * pop);
					this._dummy.rotateZ(d.roll);
					this._dummy.scale.set(d.sx * pop, d.sy * pop, d.sz * pop);
					this._dummy.updateMatrix();
					this._fissures.rimInst.setMatrixAt(rimOut++, this._dummy.matrix);
				}
				this._fissures.rimInst.count = rimOut;
				this._fissures.rimInst.visible = rimOut > 0;
				if (rimOut > 0) this._fissures.rimInst.instanceMatrix.needsUpdate = true;
			}
			const swK = (this.progress - .74) / .175;
			const swVis = swK > 0 && swK < 1;
			this._shockwave.group.visible = swVis;
			if (swVis) {
				const swEase = this._easeOutCubic(swK);
				const ringScale = three.MathUtils.lerp(1.2, 10.8 * imp, swEase);
				this._shockwave.ringMesh.scale.setScalar(ringScale);
				this._shockwave.ringUniforms.uTime.value = t;
				this._shockwave.ringUniforms.uOpacity.value = Math.pow(1 - swK, 1.4) * .88;
				const riftScale = three.MathUtils.lerp(.45, 1.28 * imp, this._easeOutCubic(Math.min(1, swK * 1.45)));
				this._shockwave.riftMesh.scale.setScalar(riftScale);
				this._shockwave.riftMesh.rotation.y = Math.floor(t * 14) * .85;
				this._shockwave.riftUniforms.uOpacity.value = Math.pow(1 - swK, 1.35) * .92;
			}
			const rubVis = this.progress >= .74;
			this._rubble.inst.visible = rubVis;
			if (rubVis) {
				const rubActive = Math.min(this._rubble.count, Math.floor(this._rubble.count * dens));
				const fadeOut = 1 - this._smoothstep(.91, .995, this.progress);
				const gravityAcc = 13.8;
				for (let i = 0; i < this._rubble.count; i++) {
					if (i >= rubActive) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._rubble.inst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const d = this._rubble.data[i];
					const dt = Math.max(0, (this.progress - .74 - d.delay) * this.duration);
					if (dt <= 1e-4) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._rubble.inst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const vx = d.vx * imp;
					const vy = d.vy * (.75 + .35 * imp);
					const vz = d.vz * imp;
					const tHit = 2 * vy / gravityAcc;
					let x, y, z;
					if (dt < tHit) {
						x = d.startX + vx * dt;
						y = Math.max(d.size * .5, vy * dt - .5 * gravityAcc * dt * dt);
						z = d.startZ + vz * dt;
					} else {
						const dt2 = dt - tHit;
						const vy2 = vy * .36;
						x = d.startX + vx * tHit + vx * .42 * Math.min(dt2, .7);
						y = Math.max(d.size * .45, vy2 * dt2 - .5 * gravityAcc * dt2 * dt2);
						z = d.startZ + vz * tHit + vz * .42 * Math.min(dt2, .7);
					}
					const sc = d.size * fadeOut;
					this._dummy.position.set(x, y, z);
					this._dummy.rotation.set(d.rot.x + d.rotVel.x * Math.min(dt, tHit + .35), d.rot.y + d.rotVel.y * Math.min(dt, tHit + .35), d.rot.z + d.rotVel.z * Math.min(dt, tHit + .35));
					this._dummy.scale.set(sc * d.sx, sc * d.sy, sc * d.sz);
					this._dummy.updateMatrix();
					this._rubble.inst.setMatrixAt(i, this._dummy.matrix);
				}
				this._rubble.inst.instanceMatrix.needsUpdate = true;
			}
			const aftK = (this.progress - .74) / .26;
			const aftVis = aftK > 0;
			this._aftermath.dustInst.visible = aftVis;
			this._aftermath.emberInst.visible = aftVis;
			if (aftVis) {
				const dt = aftK * (this.duration * .26);
				this._aftermath.dustMat.opacity = Math.sin(Math.pow(aftK, .52) * Math.PI) * .72;
				const activeDust = Math.min(this._aftermath.dustCount, Math.floor(this._aftermath.dustCount * dens));
				for (let i = 0; i < this._aftermath.dustCount; i++) {
					if (i >= activeDust) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._aftermath.dustInst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const d = this._aftermath.dustData[i];
					const dist = 3.35 + this._easeOutCubic(aftK) * d.speed * imp * 1.35;
					const y = .48 + this._easeOutCubic(aftK) * d.lift;
					const sc = d.scale * (.72 + 1.45 * aftK);
					this._dummy.position.set(Math.cos(d.ang) * dist, y, Math.sin(d.ang) * dist);
					if (camQuat) this._dummy.quaternion.copy(camQuat);
					this._dummy.rotateZ(dt * d.spin);
					this._dummy.scale.setScalar(sc);
					this._dummy.updateMatrix();
					this._aftermath.dustInst.setMatrixAt(i, this._dummy.matrix);
				}
				this._aftermath.dustInst.instanceMatrix.needsUpdate = true;
				this._aftermath.emberMat.opacity = Math.pow(1 - aftK, 1.1) * .9 * (.7 + .35 * glow);
				for (let i = 0; i < this._aftermath.emberCount; i++) {
					const d = this._aftermath.emberData[i];
					const ang = d.ang + dt * d.swirl;
					const dist = .6 + this._easeOutCubic(aftK) * (d.rad + d.speed * .75 * imp);
					const y = .15 + dt * d.vy * (1 - .3 * aftK);
					const sc = d.scale * (.5 + .5 * Math.sin(t * 14 + d.phase * 10)) * (1 - aftK * .65);
					this._dummy.position.set(Math.cos(ang) * dist, y, Math.sin(ang) * dist);
					if (camQuat) this._dummy.quaternion.copy(camQuat);
					this._dummy.scale.setScalar(Math.max(.001, sc));
					this._dummy.updateMatrix();
					this._aftermath.emberInst.setMatrixAt(i, this._dummy.matrix);
				}
				this._aftermath.emberInst.instanceMatrix.needsUpdate = true;
			}
			const isPerf = this.config.qualityMode === "performance";
			const effDens = dens * (isPerf ? .62 : 1);
			const skyOp = (isPerf || !this.config.enableSkyVortex ? 0 : 1) * this._smoothstep(.16, .36, this.progress) * (1 - this._smoothstep(.8, .94, this.progress));
			this._skyVortex.mesh.visible = skyOp > .01;
			if (skyOp > .01) {
				this._skyVortex.uniforms.uTime.value = t * (.9 + .35 * grav);
				this._skyVortex.uniforms.uOpacity.value = skyOp * .92;
			}
			const fRingOp = this._smoothstep(.05, .18, this.progress) * (1 - this._smoothstep(.69, .745, this.progress));
			const barOp = (isPerf ? 0 : 1) * this._smoothstep(.06, .16, this.progress) * (1 - this._smoothstep(.38, .52, this.progress));
			this._arcaneArray3D.group.visible = fRingOp > .01 || barOp > .01;
			if (fRingOp > .01) {
				this._arcaneArray3D.floatRing.visible = true;
				this._arcaneArray3D.floatRing.position.y = .45 + .65 * this._easeOutCubic(this.progress / .35) + Math.sin(t * 2.5) * .06;
				this._arcaneArray3D.floatRing.rotation.y = -t * (.75 + .35 * grav);
				this._arcaneArray3D.floatRing.scale.setScalar(.85 + .22 * this._smoothstep(.1, .45, this.progress));
				this._arcaneArray3D.ringUniforms.uTime.value = t;
				this._arcaneArray3D.ringUniforms.uOpacity.value = fRingOp;
			} else this._arcaneArray3D.floatRing.visible = false;
			if (barOp > .01) {
				this._arcaneArray3D.barrierCyl.visible = true;
				this._arcaneArray3D.barrierCyl.scale.set(1, .4 + .75 * this._easeOutCubic(this.progress / .26), 1);
				this._arcaneArray3D.cylUniforms.uTime.value = t;
				this._arcaneArray3D.cylUniforms.uOpacity.value = barOp;
			} else this._arcaneArray3D.barrierCyl.visible = false;
			const birthK = (this.progress - .19) / .13;
			const birthVis = birthK > 0 && birthK < 1;
			const diskOp = this._smoothstep(.26, .4, this.progress) * (1 - this._smoothstep(.71, .75, this.progress));
			this._accretionDisks.group.visible = birthVis || diskOp > .01;
			this._accretionDisks.group.position.y = sphereY;
			this._accretionDisks.birthRift.visible = birthVis;
			if (birthVis) {
				if (camQuat) this._accretionDisks.birthRift.quaternion.copy(camQuat);
				this._accretionDisks.birthRift.rotateZ(.26);
				this._accretionDisks.riftUniforms.uOpen.value = Math.sin(birthK * Math.PI);
				this._accretionDisks.riftUniforms.uOpacity.value = Math.sin(birthK * Math.PI);
			}
			this._accretionDisks.disk1.visible = diskOp > .01;
			this._accretionDisks.disk2.visible = diskOp > .01;
			if (diskOp > .01) {
				const dScale = (.65 + .42 * this._smoothstep(.26, .66, this.progress)) * (1 - .94 * vacuumPinch);
				this._accretionDisks.disk1.scale.setScalar(Math.max(.1, dScale));
				this._accretionDisks.disk2.scale.setScalar(Math.max(.1, dScale * .86));
				this._accretionDisks.disk1.rotation.y = t * (1.45 + .55 * grav);
				this._accretionDisks.disk2.rotation.y = -t * (1.85 + .65 * grav);
				this._accretionDisks.diskUniforms.uTime.value = t * (1 + .4 * grav);
				this._accretionDisks.diskUniforms.uOpacity.value = diskOp;
			}
			const monoVis = this.progress >= .42 && this.progress <= .99;
			this._monoliths.inst.visible = monoVis;
			if (monoVis) {
				const mCount = Math.max(4, Math.floor(this._monoliths.count * effDens));
				const fadeEnd = 1 - this._smoothstep(.92, .99, this.progress);
				for (let i = 0; i < this._monoliths.count; i++) {
					if (i >= mCount) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._monoliths.inst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const d = this._monoliths.data[i];
					const liftT = this._easeOutCubic((this.progress - .42 - d.liftDelay * .4) / .22);
					if (liftT <= .001) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._monoliths.inst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const orbA = d.ang + t * d.orbitSpeed * grav;
					const pullIn = 1 - .26 * vacuumPinch;
					let mx = Math.cos(orbA) * three.MathUtils.lerp(d.startR, d.orbitR, liftT) * pullIn;
					let my = three.MathUtils.lerp(.15, d.targetY, liftT) - crushWave * .25;
					let mz = Math.sin(orbA) * three.MathUtils.lerp(d.startR, d.orbitR, liftT) * pullIn;
					let sc = d.size * Math.min(1, liftT * 2.2) * fadeEnd;
					if (this.progress > .74) {
						const ft = (this.progress - .74) * this.duration;
						const dirX = Math.cos(orbA), dirZ = Math.sin(orbA);
						mx += dirX * ft * d.blastSpeed * imp;
						my = Math.max(.18, my + d.blastUp * ft - 6.8 * ft * ft);
						mz += dirZ * ft * d.blastSpeed * imp;
					}
					if (this.progress < .74 && mz > .2 && Math.abs(mx) < 2.8 && my < sphereY + .4) mx += mx >= 0 ? 2.6 : -2.6;
					this._dummy.position.set(mx, my, mz);
					this._dummy.rotation.set(d.tilt.x + t * d.rotSpeed.x, d.tilt.y + t * d.rotSpeed.y, d.tilt.z + t * d.rotSpeed.z);
					this._dummy.scale.setScalar(sc);
					this._dummy.updateMatrix();
					this._monoliths.inst.setMatrixAt(i, this._dummy.matrix);
				}
				this._monoliths.inst.instanceMatrix.needsUpdate = true;
			}
			const gArcEnv = this._smoothstep(.46, .52, this.progress) * (1 - this._smoothstep(.72, .745, this.progress));
			const gArcPulse = .55 + .45 * Math.sin(t * 15) + crushWave * .65;
			this._groundArcs.mesh.visible = gArcEnv > .01;
			if (gArcEnv > .01) {
				this._groundArcs.uniforms.uOpacity.value = Math.min(1, gArcEnv * gArcPulse * .92);
				const stepT = Math.floor(t * 14) * 1.93;
				const posArr = this._groundArcs.positions;
				const bolts = this._groundArcs.bolts;
				const camPos = camera ? camera.position : this._defaultCamPos;
				for (let bIdx = 0; bIdx < bolts.length; bIdx++) {
					const b = bolts[bIdx];
					const segs = b.segs;
					let sx, sy, sz, ex, ey, ez;
					if (!b.isFork) {
						const a = b.ang + stepT * .18;
						sx = Math.cos(a) * (this.baseRadius * .82);
						sy = sphereY - this.baseRadius * .45;
						sz = Math.sin(a) * (this.baseRadius * .82);
						ex = Math.cos(a) * b.targetR;
						ey = .08;
						ez = Math.sin(a) * b.targetR;
					} else {
						const pPt = bolts[b.parentIdx].pts[b.branchAt];
						sx = pPt.x;
						sy = pPt.y;
						sz = pPt.z;
						ex = Math.cos(b.ang + stepT * .18) * (b.targetR + .8);
						ey = Math.max(.12, sy - 1.4);
						ez = Math.sin(b.ang + stepT * .18) * (b.targetR + .8);
					}
					for (let sIdx = 0; sIdx <= segs; sIdx++) {
						const f = sIdx / segs;
						const jag = Math.sin(f * Math.PI) * (b.isFork ? .55 : 1.25);
						const jx = Math.sin(f * b.freq + stepT + b.seed) * jag;
						const jz = Math.cos(f * (b.freq * 1.25) - stepT * 1.3 + b.seed) * jag;
						b.pts[sIdx].set(three.MathUtils.lerp(sx, ex, f) + jx, three.MathUtils.lerp(sy, ey, f), three.MathUtils.lerp(sz, ez, f) + jz);
					}
					for (let sIdx = 0; sIdx <= segs; sIdx++) {
						const f = sIdx / segs;
						const curr = b.pts[sIdx];
						const prev = b.pts[Math.max(0, sIdx - 1)];
						const next = b.pts[Math.min(segs, sIdx + 1)];
						this._vTangent.subVectors(next, prev).normalize();
						this._vA.subVectors(camPos, curr).normalize();
						this._vSide.crossVectors(this._vTangent, this._vA).normalize();
						const hw = b.width * (1 - .65 * f);
						const vi = (b.vertOffset + sIdx * 2) * 3;
						posArr[vi] = curr.x - this._vSide.x * hw;
						posArr[vi + 1] = curr.y - this._vSide.y * hw;
						posArr[vi + 2] = curr.z - this._vSide.z * hw;
						posArr[vi + 3] = curr.x + this._vSide.x * hw;
						posArr[vi + 4] = curr.y + this._vSide.y * hw;
						posArr[vi + 5] = curr.z + this._vSide.z * hw;
					}
				}
				this._groundArcs.geo.attributes.position.needsUpdate = true;
			}
			const cat2K = (this.progress - .76) / .2;
			const cat2Vis = cat2K > 0 && cat2K < 1;
			this._cataclysm2.group.visible = cat2Vis;
			if (cat2Vis) {
				const showPillars = !isPerf;
				this._cataclysm2.pInst.visible = showPillars;
				if (showPillars) {
					this._cataclysm2.pUniforms.uTime.value = t;
					this._cataclysm2.pUniforms.uOpacity.value = Math.sin(Math.pow(cat2K, .55) * Math.PI) * .48;
					for (let i = 0; i < this._cataclysm2.pCount; i++) {
						const d = this._cataclysm2.pData[i];
						const pk = Math.max(0, Math.min(1, (cat2K - d.delay) / .85));
						const h = this._easeOutCubic(Math.min(1, pk * 2.2)) * (1 - .4 * pk) * d.hScale * imp;
						const w = (.75 + .55 * pk) * (1 - pk * .65);
						this._dummy.position.set(d.x * imp, .04, d.z * imp);
						this._dummy.rotation.set(d.tiltX, i * .8, d.tiltZ);
						this._dummy.scale.set(w, Math.max(.001, h), w);
						this._dummy.updateMatrix();
						this._cataclysm2.pInst.setMatrixAt(i, this._dummy.matrix);
					}
					this._cataclysm2.pInst.instanceMatrix.needsUpdate = true;
				}
			}
			const shardVis = !isPerf && this.progress >= .44 && this.progress <= .98;
			this._dimensionShards.inst.visible = shardVis;
			if (shardVis) {
				const shIn = this._smoothstep(.44, .54, this.progress);
				const shOut = 1 - this._smoothstep(.88, .98, this.progress);
				this._dimensionShards.uniforms.uOpacity.value = shIn * shOut;
				for (let i = 0; i < this._dimensionShards.count; i++) {
					const d = this._dimensionShards.data[i];
					const a = d.ang + t * d.orbitSpd * grav;
					const pull = 1 - .32 * vacuumPinch;
					let sx = Math.cos(a) * d.rad * pull;
					let sy = Math.max(.4, sphereY + d.yOff * pull);
					let sz = Math.sin(a) * d.rad * pull;
					if (this.progress > .74) {
						const ft = (this.progress - .74) * this.duration;
						sx += Math.cos(a) * ft * d.blastSpd * imp;
						sy = Math.max(.25, sy + ft * d.blastY - 4.2 * ft * ft);
						sz += Math.sin(a) * ft * d.blastSpd * imp;
					}
					this._dummy.position.set(sx, sy, sz);
					this._dummy.rotation.set(d.rot.x + t * d.rotSpd.x, d.rot.y + t * d.rotSpd.y, d.rot.z + t * d.rotSpd.z);
					this._dummy.scale.setScalar(d.size * shIn * shOut);
					this._dummy.updateMatrix();
					this._dimensionShards.inst.setMatrixAt(i, this._dummy.matrix);
				}
				this._dimensionShards.inst.instanceMatrix.needsUpdate = true;
			}
			const sdOp = this._smoothstep(.2, .38, this.progress) * (1 - this._smoothstep(.92, 1, this.progress));
			this._stardust.pts.visible = sdOp > .01;
			if (sdOp > .01) {
				this._stardust.uniforms.uTime.value = t;
				this._stardust.uniforms.uProgress.value = this.progress;
				this._stardust.uniforms.uSphereY.value = sphereY;
				this._stardust.uniforms.uGrav.value = grav;
				this._stardust.uniforms.uOpacity.value = sdOp * .92;
			}
			const pyOp = this._smoothstep(.12, .22, this.progress) * (1 - this._smoothstep(.4, .52, this.progress));
			this._pylons.inst.visible = pyOp > .01;
			if (pyOp > .01) {
				this._pylons.uniforms.uTime.value = t;
				this._pylons.uniforms.uOpacity.value = pyOp;
				const rise = this._easeOutCubic((this.progress - .12) / .14);
				for (let i = 0; i < this._pylons.count; i++) {
					const ang = i / this._pylons.count * Math.PI * 2 + .52;
					this._dummy.position.set(Math.cos(ang) * 7.7, 0, Math.sin(ang) * 7.7);
					this._dummy.rotation.set(0, -ang + t * .4, 0);
					this._dummy.scale.set(1, Math.max(.01, rise), 1);
					this._dummy.updateMatrix();
					this._pylons.inst.setMatrixAt(i, this._dummy.matrix);
				}
				this._pylons.inst.instanceMatrix.needsUpdate = true;
			}
			const ripOp = this._smoothstep(.44, .52, this.progress) * (1 - this._smoothstep(.71, .745, this.progress));
			this._groundRipples.inst.visible = ripOp > .01;
			if (ripOp > .01) {
				this._groundRipples.uniforms.uOpacity.value = ripOp;
				for (let i = 0; i < this._groundRipples.count; i++) {
					const cyc = (t * 1.15 * grav + i / this._groundRipples.count) % 1;
					const sc = three.MathUtils.lerp(1.4, 8.6, this._easeOutCubic(cyc));
					this._dummy.position.set(0, .14, 0);
					this._dummy.rotation.set(0, 0, 0);
					this._dummy.scale.set(sc, 1, sc);
					this._dummy.updateMatrix();
					this._groundRipples.inst.setMatrixAt(i, this._dummy.matrix);
				}
				this._groundRipples.inst.instanceMatrix.needsUpdate = true;
			}
			const flareK = (this.progress - .695) / .055;
			const flareVis = flareK > 0 && flareK < 1;
			this._finale3Stage.crossFlare.visible = flareVis;
			if (flareVis) {
				this._finale3Stage.crossFlare.position.y = sphereY;
				if (camQuat) this._finale3Stage.crossFlare.quaternion.copy(camQuat);
				const fs = Math.sin(Math.pow(flareK, .72) * Math.PI);
				this._finale3Stage.crossFlare.scale.set(.35 + fs * 1.45, .3 + fs * 1.05, 1);
				this._finale3Stage.flareUniforms.uOpacity.value = fs * .98;
			}
			const veK = (this.progress - .74) / .085;
			const veVis = veK > 0 && veK < 1;
			this._finale3Stage.voidExpSphere.visible = veVis;
			if (veVis) {
				const veSc = three.MathUtils.lerp(.15, 6.2 * imp, this._easeOutCubic(veK));
				this._finale3Stage.voidExpSphere.position.y = three.MathUtils.lerp(Math.max(.8, sphereY), .75, Math.min(1, veK * 2.5));
				this._finale3Stage.voidExpSphere.scale.setScalar(veSc);
				this._finale3Stage.voidExpUniforms.uCrack.value = Math.pow(veK, .58);
				this._finale3Stage.voidExpUniforms.uOpacity.value = Math.pow(1 - veK, .8) * .92;
			}
			const sbK = (this.progress - .742) / .078;
			const sbVis = !isPerf && sbK > 0 && sbK < 1;
			this._finale3Stage.skyBeam.visible = sbVis;
			if (sbVis) {
				const w = three.MathUtils.lerp(1.65, .32, this._easeOutCubic(sbK)) * (.85 + .15 * imp);
				this._finale3Stage.skyBeam.scale.set(w, 1, w);
				this._finale3Stage.beamUniforms.uTime.value = t;
				this._finale3Stage.beamUniforms.uOpacity.value = Math.sin(Math.pow(sbK, .38) * Math.PI) * .58;
			}
			const petK = (this.progress - .74) / .145;
			const petVis = petK > 0 && petK < 1;
			this._finale3Stage.petalInst.visible = petVis;
			if (petVis) {
				const pEase = this._easeOutCubic(petK);
				this._finale3Stage.petalUniforms.uTime.value = t;
				this._finale3Stage.petalUniforms.uOpacity.value = Math.pow(1 - petK, 1.25) * .68;
				for (let i = 0; i < this._finale3Stage.petalCount; i++) {
					const ang = i / this._finale3Stage.petalCount * Math.PI * 2 + petK * .45;
					const sc = (.35 + pEase * 1.45 * imp) * (.85 + .25 * (i % 3));
					this._dummy.position.set(0, .35, 0);
					this._dummy.rotation.set(.18 * (i % 2 === 0 ? 1 : -1), ang, .22 * (i % 3 - 1));
					this._dummy.scale.set(sc * .95, sc * 1.15, sc * 1.25);
					this._dummy.updateMatrix();
					this._finale3Stage.petalInst.setMatrixAt(i, this._dummy.matrix);
				}
				this._finale3Stage.petalInst.instanceMatrix.needsUpdate = true;
			}
			const r3K = (this.progress - .74) / .17;
			const r3Vis = r3K > 0 && r3K < 1;
			this._finale3Stage.ring3DInst.visible = r3Vis;
			if (r3Vis) {
				const rEase = this._easeOutCubic(r3K);
				this._finale3Stage.ring3DUniforms.uTime.value = t;
				this._finale3Stage.ring3DUniforms.uOpacity.value = Math.pow(1 - r3K, 1.2) * .95;
				const ringAngles = [
					[
						Math.PI * .5,
						0,
						0
					],
					[
						Math.PI * .5 + .72,
						.55,
						.35
					],
					[
						Math.PI * .5 - .72,
						-.55,
						-.35
					]
				];
				for (let i = 0; i < 3; i++) {
					const sc = three.MathUtils.lerp(.45, (11.8 + i * 1.8) * imp, rEase);
					this._dummy.position.set(0, 1.25 + i * .35, 0);
					this._dummy.rotation.set(ringAngles[i][0], ringAngles[i][1] + r3K * .6, ringAngles[i][2]);
					this._dummy.scale.setScalar(sc);
					this._dummy.updateMatrix();
					this._finale3Stage.ring3DInst.setMatrixAt(i, this._dummy.matrix);
				}
				this._finale3Stage.ring3DInst.instanceMatrix.needsUpdate = true;
			}
			const shK = (this.progress - .748) / .212;
			const shVis = !isPerf && shK > 0 && shK < 1;
			this._finale3Stage.shellInst.visible = shVis;
			if (shVis) {
				const ft = shK * (this.duration * .212);
				this._finale3Stage.shUniforms.uOpacity.value = Math.pow(1 - shK, .95);
				for (let i = 0; i < this._finale3Stage.shellCount; i++) {
					const d = this._finale3Stage.shellData[i];
					const dist = 1.2 + this._easeOutCubic(Math.min(1, shK * 1.35)) * d.spd * imp;
					const px = d.dx * dist;
					const py = Math.max(.22, 1.1 + d.dy * dist - 4.8 * ft * ft);
					const pz = d.dz * dist;
					this._dummy.position.set(px, py, pz);
					this._dummy.rotation.set(d.rot.x + d.rotV.x * ft, d.rot.y + d.rotV.y * ft, d.rot.z + d.rotV.z * ft);
					this._dummy.scale.setScalar(d.size * (1 - shK * .55));
					this._dummy.updateMatrix();
					this._finale3Stage.shellInst.setMatrixAt(i, this._dummy.matrix);
				}
				this._finale3Stage.shellInst.instanceMatrix.needsUpdate = true;
			}
			const spK = (this.progress - .74) / .25;
			const spVis = spK > 0 && spK < 1;
			this._finale3Stage.spkInst.visible = spVis;
			if (spVis) {
				this._finale3Stage.spkUniforms.uOpacity.value = Math.pow(1 - spK, 1.05) * .95;
				const activeSpk = isPerf ? Math.floor(this._finale3Stage.spkCount * .55) : this._finale3Stage.spkCount;
				for (let i = 0; i < this._finale3Stage.spkCount; i++) {
					if (i >= activeSpk) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._finale3Stage.spkInst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const d = this._finale3Stage.spkData[i];
					const dt = Math.max(0, (this.progress - .74 - d.delay) * this.duration);
					if (dt <= .001) {
						this._dummy.scale.set(0, 0, 0);
						this._dummy.updateMatrix();
						this._finale3Stage.spkInst.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const gAcc = 9.2;
					const px = d.vx * imp * dt;
					const py = Math.max(.15, .85 + d.vy * (.85 + .25 * imp) * dt - .5 * gAcc * dt * dt);
					const pz = d.vz * imp * dt;
					const vyNow = d.vy * (.85 + .25 * imp) - gAcc * dt;
					this._dummy.position.set(px, py, pz);
					this._dummy.lookAt(px + d.vx * imp, py + vyNow, pz + d.vz * imp);
					const sc = d.scale * (1 - spK * .55);
					this._dummy.scale.set(sc, sc, sc * (1.35 - spK * .55));
					this._dummy.updateMatrix();
					this._finale3Stage.spkInst.setMatrixAt(i, this._dummy.matrix);
				}
				this._finale3Stage.spkInst.instanceMatrix.needsUpdate = true;
			}
			const inkOn = this.config.inkIntensity > .01;
			this._inkLines.group.visible = inkOn;
			if (inkOn) {
				const il = this._inkLines;
				const hideAt = (batch, alphas, idx) => {
					alphas[idx] = 0;
					this._dummy.scale.set(0, 0, 0);
					this._dummy.updateMatrix();
					batch.setMatrixAt(idx, this._dummy.matrix);
				};
				let aIdx = 0;
				const swOp = this._smoothstep(.03, .12, this.progress) * (1 - this._smoothstep(.34, .46, this.progress)) * .55;
				const dkInkOp = this._smoothstep(.26, .38, this.progress) * (1 - this._smoothstep(.68, .715, this.progress)) * .48;
				const anyArc = swOp > .01 || dkInkOp > .01;
				il.arcBatch.visible = anyArc;
				if (anyArc) {
					const activeSw = isPerf ? Math.floor(il.swirlCount * .6) : il.swirlCount;
					for (let i = 0; i < il.swirlCount; i++, aIdx++) {
						if (swOp <= .01 || i >= activeSw) {
							hideAt(il.arcBatch, il.arcAlphas, aIdx);
							continue;
						}
						const d = il.swirlData[i];
						const a = d.ang + t * d.spd;
						const r = d.rad * (.85 + .18 * Math.sin(t * 3 + i));
						this._dummy.position.set(0, d.y * this._easeOutCubic(this.progress / .25), 0);
						this._dummy.rotation.set(d.tilt, a, d.tilt * .5);
						this._dummy.scale.set(r, 1, r);
						this._dummy.updateMatrix();
						il.arcBatch.setMatrixAt(aIdx, this._dummy.matrix);
						il.arcAlphas[aIdx] = swOp;
					}
					const dScale = (.68 + .38 * this._smoothstep(.26, .66, this.progress)) * (1 - .92 * vacuumPinch);
					for (let i = 0; i < il.diskInkCount; i++, aIdx++) {
						if (dkInkOp <= .01 || dScale < .05) {
							hideAt(il.arcBatch, il.arcAlphas, aIdx);
							continue;
						}
						const d = il.diskInkData[i];
						const r = d.rad * dScale;
						const a = d.ang + t * d.spd * (.9 + .35 * grav);
						this._dummy.position.set(0, sphereY, 0);
						if (d.diskIdx === 0) this._dummy.rotation.set(.42, a, .32);
						else this._dummy.rotation.set(-.38, a, -.36);
						this._dummy.scale.set(r, 1, r);
						this._dummy.updateMatrix();
						il.arcBatch.setMatrixAt(aIdx, this._dummy.matrix);
						il.arcAlphas[aIdx] = dkInkOp;
					}
					il.arcBatch.instanceMatrix.needsUpdate = true;
					il.arcBatch.geometry.attributes.aAlpha.needsUpdate = true;
				}
				const plOp = this._smoothstep(.22, .34, this.progress) * (1 - this._smoothstep(.68, .715, this.progress));
				const wdOp = this._smoothstep(.44, .52, this.progress) * (1 - this._smoothstep(.68, .715, this.progress));
				const blK = (this.progress - .74) / .22;
				const blOp = blK > 0 && blK < 1 ? Math.pow(1 - blK, 1.25) * .96 : 0;
				const pyInkOp = this._smoothstep(.1, .18, this.progress) * (1 - this._smoothstep(.38, .5, this.progress));
				const rkInkOp = this.progress > .69 && this.progress < .742 ? 0 : this._smoothstep(.44, .54, this.progress) * (1 - this._smoothstep(.86, .95, this.progress));
				const anyStroke = plOp > .01 || wdOp > .01 || blOp > .01 || pyInkOp > .01 || rkInkOp > .01;
				il.strokeBatch.visible = anyStroke;
				if (anyStroke) {
					let sIdx = 0;
					const pMul = isPerf ? .55 : 1;
					const activePl = Math.floor(il.pullCount * pMul);
					for (let i = 0; i < il.pullCount; i++, sIdx++) {
						if (plOp <= .01 || i >= activePl) {
							hideAt(il.strokeBatch, il.strokeAlphas, sIdx);
							continue;
						}
						const d = il.pullData[i];
						const cyc = (t * d.spd * (.85 + .4 * grav) + d.phase) % 1;
						const r = three.MathUtils.lerp(d.startR, 1.45, this._easeInCubic(cyc));
						const a = d.theta + cyc * 1.45 * grav;
						const sc = Math.sin(cyc * Math.PI);
						this._dummy.position.set(Math.sin(d.phi) * Math.cos(a) * r, Math.max(.25, sphereY + Math.cos(d.phi) * .75 * r), Math.sin(d.phi) * Math.sin(a) * r);
						this._dummy.lookAt(0, sphereY, 0);
						this._dummy.scale.set(d.wScale * sc, 1, d.lScale * (.65 + cyc * 1.1) * sc);
						this._dummy.updateMatrix();
						il.strokeBatch.setMatrixAt(sIdx, this._dummy.matrix);
						il.strokeAlphas[sIdx] = plOp;
					}
					const activeWd = Math.floor(il.windCount * pMul);
					for (let i = 0; i < il.windCount; i++, sIdx++) {
						if (wdOp <= .01 || i >= activeWd) {
							hideAt(il.strokeBatch, il.strokeAlphas, sIdx);
							continue;
						}
						const d = il.windData[i];
						const cyc = (t * d.spd * (.9 + .4 * grav) + d.phase) % 1;
						const v = cyc, v2 = Math.min(1, v + .08);
						const r = this.baseRadius * (.35 + 6.2 * Math.pow(v, .86));
						const y = Math.max(.2, wakeY - this.baseRadius * 1.38 + Math.pow(v, 2.35) * (this.baseRadius * 3.55));
						const r2 = this.baseRadius * (.35 + 6.2 * Math.pow(v2, .86));
						const y2 = Math.max(.22, wakeY - this.baseRadius * 1.38 + Math.pow(v2, 2.35) * (this.baseRadius * 3.55));
						const a = d.ang + v * .35, a2 = d.ang + v2 * .35;
						const sc = Math.sin(cyc * Math.PI);
						this._dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
						this._dummy.lookAt(Math.cos(a2) * r2, y2, Math.sin(a2) * r2);
						this._dummy.scale.set(d.wScale * sc, 1, d.lScale * (.8 + v * .9) * sc);
						this._dummy.updateMatrix();
						il.strokeBatch.setMatrixAt(sIdx, this._dummy.matrix);
						il.strokeAlphas[sIdx] = wdOp;
					}
					const activeBl = Math.floor(il.blastCount * pMul);
					for (let i = 0; i < il.blastCount; i++, sIdx++) {
						if (blOp <= .01 || i >= activeBl) {
							hideAt(il.strokeBatch, il.strokeAlphas, sIdx);
							continue;
						}
						const d = il.blastData[i];
						const dt = Math.max(0, (this.progress - .74 - d.delay) * this.duration);
						if (dt <= .001) {
							hideAt(il.strokeBatch, il.strokeAlphas, sIdx);
							continue;
						}
						const dist = .65 + this._easeOutCubic(Math.min(1, dt * 1.45)) * d.spd * imp;
						const px = d.dx * dist, py = Math.max(.18, .25 + d.dy * dist), pz = d.dz * dist;
						const sc = Math.max(.01, 1 - blK * .75);
						this._dummy.position.set(px, py, pz);
						this._dummy.lookAt(px + d.dx * 2, py + d.dy * 2, pz + d.dz * 2);
						this._dummy.scale.set(d.wScale * sc, 1, d.lScale * (1.25 - blK * .65) * sc);
						this._dummy.updateMatrix();
						il.strokeBatch.setMatrixAt(sIdx, this._dummy.matrix);
						il.strokeAlphas[sIdx] = blOp;
					}
					for (let i = 0; i < il.pylonInkCount; i++, sIdx++) {
						if (pyInkOp <= .01) {
							hideAt(il.strokeBatch, il.strokeAlphas, sIdx);
							continue;
						}
						const d = il.pylonInkData[i];
						const cyc = (t * d.spd + d.phase) % 1;
						const px = Math.cos(d.ang) * d.rad, pz = Math.sin(d.ang) * d.rad, py = .25 + cyc * 4.4;
						const sc = Math.sin(cyc * Math.PI);
						this._dummy.position.set(px, py, pz);
						this._dummy.lookAt(px, py + 2, pz);
						this._dummy.scale.set(d.wScale * sc, 1, d.lScale * sc);
						this._dummy.updateMatrix();
						il.strokeBatch.setMatrixAt(sIdx, this._dummy.matrix);
						il.strokeAlphas[sIdx] = pyInkOp;
					}
					for (let i = 0; i < il.rockInkCount; i++, sIdx++) {
						if (rkInkOp <= .01) {
							hideAt(il.strokeBatch, il.strokeAlphas, sIdx);
							continue;
						}
						if (i < this._monoliths.count) {
							const d = this._monoliths.data[i];
							const orbA = d.ang + t * d.orbitSpeed * grav;
							const prevA = orbA - d.orbitSpeed * .22;
							const pullIn = 1 - .26 * vacuumPinch;
							let x1 = Math.cos(orbA) * d.orbitR * pullIn, y1 = d.targetY, z1 = Math.sin(orbA) * d.orbitR * pullIn;
							let x0 = Math.cos(prevA) * d.orbitR * pullIn, y0 = d.targetY, z0 = Math.sin(prevA) * d.orbitR * pullIn;
							if (this.progress > .74) {
								const ft = (this.progress - .74) * this.duration;
								const dx = Math.cos(orbA), dz = Math.sin(orbA);
								x1 += dx * ft * d.blastSpeed * imp;
								y1 = Math.max(.25, y1 + d.blastUp * ft - 6.8 * ft * ft);
								z1 += dz * ft * d.blastSpeed * imp;
								x0 = x1 - dx * 1.4;
								y0 = y1 - .4;
								z0 = z1 - dz * 1.4;
							}
							this._dummy.position.set((x0 + x1) * .5, (y0 + y1) * .5, (z0 + z1) * .5);
							this._dummy.lookAt(x1, y1, z1);
							this._dummy.scale.set(.95, 1, 1.35);
							this._dummy.updateMatrix();
							il.strokeBatch.setMatrixAt(sIdx, this._dummy.matrix);
							il.strokeAlphas[sIdx] = rkInkOp;
						} else if (this.progress >= .74) {
							const d = this._rubble.data[i * 3 % this._rubble.count];
							const dt = Math.max(.01, (this.progress - .74) * this.duration);
							const x1 = d.startX + d.vx * imp * dt;
							const y1 = Math.max(.25, d.vy * (.75 + .35 * imp) * dt - 6.9 * dt * dt);
							const z1 = d.startZ + d.vz * imp * dt;
							this._dummy.position.set(x1 - d.vx * .08, y1 - .15, z1 - d.vz * .08);
							this._dummy.lookAt(x1, y1, z1);
							this._dummy.scale.set(.75, 1, 1.15);
							this._dummy.updateMatrix();
							il.strokeBatch.setMatrixAt(sIdx, this._dummy.matrix);
							il.strokeAlphas[sIdx] = rkInkOp;
						} else hideAt(il.strokeBatch, il.strokeAlphas, sIdx);
					}
					il.strokeBatch.instanceMatrix.needsUpdate = true;
					il.strokeBatch.geometry.attributes.aAlpha.needsUpdate = true;
				}
				const btInkOp = this._smoothstep(.28, .4, this.progress) * (1 - this._smoothstep(.68, .715, this.progress));
				il.boltInkInst.visible = btInkOp > .01;
				if (btInkOp > .01) {
					const stepT = Math.floor(t * 16) * 1.43;
					for (let i = 0; i < il.boltInkCount; i++) {
						const d = il.boltInkData[i];
						const th = d.theta + stepT * .45 + d.seed;
						const ph = d.phi + Math.sin(stepT + d.seed) * .3;
						const r = d.rad * sphereScale;
						this._dummy.position.set(Math.sin(ph) * Math.cos(th) * r, sphereY + Math.cos(ph) * r, Math.sin(ph) * Math.sin(th) * r);
						this._dummy.lookAt(0, sphereY, 0);
						this._dummy.rotateX(Math.PI * .5);
						this._dummy.rotateY(stepT + i);
						this._dummy.scale.setScalar(d.scale * Math.max(.12, sphereScale));
						this._dummy.updateMatrix();
						il.boltInkInst.setMatrixAt(i, this._dummy.matrix);
						il.boltAlphas[i] = btInkOp;
					}
					il.boltInkInst.instanceMatrix.needsUpdate = true;
					il.boltInkInst.geometry.attributes.aAlpha.needsUpdate = true;
				}
				const fK = (this.progress - .69) / .058;
				const fVis = fK > 0 && fK < 1;
				il.focusMesh.visible = fVis;
				if (fVis) {
					il.focusMesh.position.y = sphereY;
					if (camQuat) il.focusMesh.quaternion.copy(camQuat);
					il.focusMesh.scale.setScalar(three.MathUtils.lerp(1.25, .78, this._easeInCubic(fK)));
					il.focusUniforms.uTime.value = t;
					il.focusUniforms.uOpacity.value = Math.sin(fK * Math.PI) * .92;
				}
			}
			const bouncePower = (drawProg * circleFade * .24 + sphereAlpha * .28 + Math.exp(-Math.pow((this.progress - .75) * 16, 2)) * .22 * imp) * glow;
			this._groundGlowDecal.visible = bouncePower > .01;
			this._groundGlowDecal.material.opacity = Math.min(.68, bouncePower);
		}
		dispose() {
			this.group.traverse((obj) => {
				if (obj.isInstancedMesh) obj.dispose();
			});
			const sharedSet = DarkGravitySphereVFX._shared ? new Set(DarkGravitySphereVFX._shared.disposables) : null;
			for (const item of this._disposables) if (item && typeof item.dispose === "function" && (!sharedSet || !sharedSet.has(item))) item.dispose();
			this._disposables.length = 0;
		}
		static disposeShared() {
			if (!DarkGravitySphereVFX._shared) return;
			for (const item of DarkGravitySphereVFX._shared.disposables) if (item && typeof item.dispose === "function") item.dispose();
			DarkGravitySphereVFX._shared = null;
		}
	};
	let activeCasts = 0;
	function normalizeDarkGravitySphereOptions(options = {}) {
		return {
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1)
		};
	}
	function createDarkGravitySphereEffect(spec, options = {}) {
		const { duration, start, end } = DARK_GRAVITY_SPHERE, lifecycle = {
			start,
			end,
			...spec.lifecycle
		};
		let settings = normalize(options), elapsed = 0, disposed = false, cast = null;
		const group = new three.Group();
		group.name = spec.id;
		group.scale.setScalar(settings.size);
		const view = {
			position: new three.Vector3(7, 11, 26),
			quaternion: new three.Quaternion()
		};
		view.quaternion.setFromRotationMatrix(new three.Matrix4().lookAt(view.position, new three.Vector3(0, 6, 0), new three.Vector3(0, 1, 0)));
		const eye = new three.Vector3(), rotation = new three.Quaternion(), inverse = new three.Quaternion();
		function normalize(values) {
			return {
				color: "#8828f0",
				density: 1,
				detail: 1,
				...normalizeDarkGravitySphereOptions(values)
			};
		}
		function seek(seconds) {
			if (disposed || !Number.isFinite(seconds)) return;
			elapsed = three.MathUtils.clamp(seconds, 0, duration);
			group.visible = elapsed < duration;
			if (elapsed > 0 && group.visible && !cast) {
				cast = new DarkGravitySphereVFX({ scale: settings.size }, group);
				activeCasts++;
			}
			if (group.visible) cast?.setProgress(elapsed / duration, view);
		}
		function setCamera(camera) {
			if (disposed || !group.visible) return;
			group.worldToLocal(camera.getWorldPosition(eye));
			group.getWorldQuaternion(inverse).invert();
			camera.getWorldQuaternion(rotation).premultiply(inverse);
			if (view.position.distanceToSquared(eye) > 1e-8 || 1 - Math.abs(view.quaternion.dot(rotation)) > 1e-10) {
				view.position.copy(eye);
				view.quaternion.copy(rotation);
				cast?.setProgress(elapsed / duration, view);
			}
		}
		return {
			group,
			lifecycle,
			duration,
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
			setCamera,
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
				cast?.applyConfig({ scale: settings.size });
				if (!this.finished) cast?.setProgress(elapsed / duration, view);
			},
			render(renderer, scene, camera) {
				setCamera(camera);
				renderer.render(scene, camera);
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				group.visible = false;
				group.removeFromParent();
				if (cast) {
					cast.dispose();
					cast = null;
					if (--activeCasts === 0) DarkGravitySphereVFX.disposeShared();
				}
			}
		};
	}

//#endregion
exports.DARK_GRAVITY_SPHERE = DARK_GRAVITY_SPHERE;
exports.createDarkGravitySphereEffect = createDarkGravitySphereEffect;
exports.normalizeDarkGravitySphereOptions = normalizeDarkGravitySphereOptions;
return exports;
}
