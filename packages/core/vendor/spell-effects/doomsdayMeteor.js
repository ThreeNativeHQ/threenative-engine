// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/doomsdayMeteor.js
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
//#region src/effects/doomsday-meteor-runtime.js
	const DOOMSDAY_METEOR = Object.freeze({
		duration: 20.5,
		landing: 5.2,
		detonation: 8.5,
		color: "#ff5e14",
		seed: 1,
		maxParticles: 690
	});
	var DoomsdayMeteorVFX = class DoomsdayMeteorVFX {
		constructor(scene, options = {}) {
			this.scene = scene;
			this.duration = DOOMSDAY_METEOR.duration;
			this.time = 0;
			this.config = Object.assign({
				coreColor: "#fff4c4",
				midColor: "#ff5e14",
				deepColor: "#a80b14",
				windColor: "#ffffff",
				cloudColor: "#1e223d",
				magmaColor: "#ff3b0a",
				windIntensity: 1.35,
				flameIntensity: 1.25,
				glowIntensity: 1,
				meteorScale: 1,
				quality: "high",
				enableDynamicLights: true,
				getTerrainHeight: null
			}, options);
			this._origin = new three.Vector3();
			this._qualityScaleMul = 1;
			this.root = new three.Group();
			this.root.name = "DoomsdayMeteorVFX_Root";
			this.scene.add(this.root);
			this._dummy = new three.Object3D();
			this._vecA = new three.Vector3();
			this._quat = new three.Quaternion();
			this._up = new three.Vector3(0, 1, 0);
			this._colorA = new three.Color();
			this._colorB = new three.Color();
			this._colorC = new three.Color();
			this._disposables = [];
			if (!DoomsdayMeteorVFX._texCache) DoomsdayMeteorVFX._texCache = {
				noiseTex: this._createTileableNoiseTexture(128, false),
				cloudTex: this._createCumulonimbusTexture(192, false),
				refs: 0
			};
			DoomsdayMeteorVFX._texCache.refs++;
			this.noiseTex = DoomsdayMeteorVFX._texCache.noiseTex;
			this.cloudTex = DoomsdayMeteorVFX._texCache.cloudTex;
			this._buildMeteorGroup();
			this._buildStormClouds();
			this._buildWindSystem();
			this._buildGroundImpactSystem();
			this._buildOverheatSystem();
			this._buildExplosionSystem();
			this._buildEmbersAndDebris();
			this._buildPostBlastHeatSteam();
			this._buildDynamicLights();
			if (this.config.quality && this.config.quality !== "high") this.setQuality(this.config.quality);
			this.applyConfig();
			this.setTime(0);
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
		_clamp(v, a, b) {
			return Math.max(a, Math.min(b, v));
		}
		_lerp(a, b, t) {
			return a + (b - a) * t;
		}
		_hash2Tile(ix, iy, period, seed) {
			const x = (ix % period + period) % period;
			const y = (iy % period + period) % period;
			const h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
			return h - Math.floor(h);
		}
		_tileNoise2(u, v, period, seed) {
			const x = u * period, y = v * period;
			const ix = Math.floor(x), iy = Math.floor(y);
			const fx = x - ix, fy = y - iy;
			const ux = fx * fx * (3 - 2 * fx);
			const uy = fy * fy * (3 - 2 * fy);
			const a = this._hash2Tile(ix, iy, period, seed);
			const b = this._hash2Tile(ix + 1, iy, period, seed);
			const c = this._hash2Tile(ix, iy + 1, period, seed);
			const d = this._hash2Tile(ix + 1, iy + 1, period, seed);
			return this._lerp(this._lerp(a, b, ux), this._lerp(c, d, ux), uy);
		}
		_tileFbm(u, v, basePeriod, seed, octaves = 4) {
			let val = 0, amp = .5, p = basePeriod;
			for (let o = 0; o < octaves; o++) {
				val += amp * this._tileNoise2(u, v, p, seed + o * 13.7);
				p *= 2;
				amp *= .5;
			}
			return val;
		}
		_createTileableNoiseTexture(size, trackDisposable = true) {
			const data = new Uint8Array(size * size * 4);
			for (let y = 0; y < size; y++) {
				const v = y / size;
				for (let x = 0; x < size; x++) {
					const u = x / size;
					const f1 = this._tileFbm(u, v, 4, 1.3, 4);
					const ridge = 1 - Math.abs(this._tileFbm(u, v, 5, 7.9, 3) * 2 - 1);
					const fine = this._tileFbm(u, v, 12, 19.4, 3);
					const streak = this._tileFbm(u * 2, v * .5, 6, 31.1, 3);
					const idx = (y * size + x) * 4;
					data[idx] = Math.min(255, Math.max(0, Math.round(f1 * 255)));
					data[idx + 1] = Math.min(255, Math.max(0, Math.round(Math.pow(ridge, 3.4) * 255)));
					data[idx + 2] = Math.min(255, Math.max(0, Math.round(fine * 255)));
					data[idx + 3] = Math.min(255, Math.max(0, Math.round(streak * 255)));
				}
			}
			const tex = new three.DataTexture(data, size, size, three.RGBAFormat);
			tex.wrapS = three.RepeatWrapping;
			tex.wrapT = three.RepeatWrapping;
			tex.magFilter = three.LinearFilter;
			tex.minFilter = three.LinearFilter;
			tex.needsUpdate = true;
			if (trackDisposable) this._disposables.push(tex);
			return tex;
		}
		_createCumulonimbusTexture(size = 192, trackDisposable = true) {
			const heights = new Float32Array(size * size);
			const alphas = new Float32Array(size * size);
			const lobes = [
				{
					x: 0,
					y: -.08,
					r: .48
				},
				{
					x: .02,
					y: .34,
					r: .34
				},
				{
					x: -.24,
					y: .18,
					r: .3
				},
				{
					x: .26,
					y: .14,
					r: .31
				},
				{
					x: -.44,
					y: -.1,
					r: .3
				},
				{
					x: .46,
					y: -.12,
					r: .3
				},
				{
					x: -.16,
					y: .42,
					r: .22
				},
				{
					x: .18,
					y: .38,
					r: .23
				},
				{
					x: -.58,
					y: -.24,
					r: .22
				},
				{
					x: .58,
					y: -.22,
					r: .22
				},
				{
					x: 0,
					y: -.32,
					r: .42
				}
			];
			for (let py = 0; py < size; py++) {
				const ny = py / (size - 1) * 2 - 1;
				for (let px = 0; px < size; px++) {
					const nx = px / (size - 1) * 2 - 1;
					let sumDome = 0;
					for (let k = 0; k < lobes.length; k++) {
						const lb = lobes[k];
						const d = Math.hypot((nx - lb.x) / lb.r, (ny - lb.y) / lb.r);
						if (d < 1) {
							const s = 1 - d * d;
							sumDome += s * s * s;
						}
					}
					const base = 1 - Math.exp(-sumDome * 1.95);
					const u = nx * .5 + .5;
					const v = ny * .5 + .5;
					const n1 = this._tileFbm(u, v, 5, 307, 4);
					const n2 = this._tileFbm(u + .31, v + .17, 11, 613, 3);
					const n3 = this._tileFbm(u + .67, v + .43, 23, 919, 2);
					const billow1 = 1 - Math.abs(n1 * 2 - 1);
					const billow2 = 1 - Math.abs(n2 * 2 - 1);
					const fineTuft = 1 - Math.abs(n3 * 2 - 1);
					const cauli = billow1 * .5 + billow2 * .32 + fineTuft * .18;
					const density = base * 1.18 + (cauli - .52) * .56 - Math.max(0, Math.hypot(nx, ny) - .72) * 1.45;
					const a = this._smoothstep(.04, .24, density);
					const h = this._clamp(base * .62 + billow1 * .28 + billow2 * .18 + fineTuft * .1, 0, 1) * a;
					heights[py * size + px] = h;
					alphas[py * size + px] = a;
				}
			}
			const hSmooth = new Float32Array(size * size);
			for (let pass = 0; pass < 2; pass++) {
				const srcH = pass === 0 ? heights : hSmooth;
				const dstH = pass === 0 ? hSmooth : heights;
				for (let py = 0; py < size; py++) {
					const ym = Math.max(0, py - 1), yp = Math.min(size - 1, py + 1);
					for (let px = 0; px < size; px++) {
						const xm = Math.max(0, px - 1), xp = Math.min(size - 1, px + 1);
						dstH[py * size + px] = (srcH[ym * size + xm] + srcH[ym * size + px] * 2 + srcH[ym * size + xp] + srcH[py * size + xm] * 2 + srcH[py * size + px] * 4 + srcH[py * size + xp] * 2 + srcH[yp * size + xm] + srcH[yp * size + px] * 2 + srcH[yp * size + xp]) / 16;
					}
				}
			}
			const data = new Uint8Array(size * size * 4);
			for (let py = 0; py < size; py++) {
				const ym = Math.max(0, py - 1), yp = Math.min(size - 1, py + 1);
				for (let px = 0; px < size; px++) {
					const xm = Math.max(0, px - 1), xp = Math.min(size - 1, px + 1);
					const hL = heights[py * size + xm], hR = heights[py * size + xp];
					const hD = heights[ym * size + px], hU = heights[yp * size + px];
					const gx = (hL - hR) * 3.6;
					const gy = (hD - hU) * 3.6;
					const len = Math.hypot(gx, gy, 1) || 1;
					const idx = (py * size + px) * 4;
					data[idx] = Math.round(heights[py * size + px] * 255);
					data[idx + 1] = Math.round((gx / len * .5 + .5) * 255);
					data[idx + 2] = Math.round((gy / len * .5 + .5) * 255);
					data[idx + 3] = Math.round(alphas[py * size + px] * 255);
				}
			}
			const ctex = new three.DataTexture(data, size, size, three.RGBAFormat);
			ctex.wrapS = ctex.wrapT = three.ClampToEdgeWrapping;
			ctex.minFilter = three.LinearMipmapLinearFilter;
			ctex.magFilter = three.LinearFilter;
			ctex.generateMipmaps = true;
			ctex.needsUpdate = true;
			if (trackDisposable) this._disposables.push(ctex);
			return ctex;
		}
		_hash3(x, y, z) {
			const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
			return h - Math.floor(h);
		}
		_noise3(x, y, z) {
			const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
			const fx = x - ix, fy = y - iy, fz = z - iz;
			const ux = fx * fx * (3 - 2 * fx);
			const uy = fy * fy * (3 - 2 * fy);
			const uz = fz * fz * (3 - 2 * fz);
			const n000 = this._hash3(ix, iy, iz), n100 = this._hash3(ix + 1, iy, iz);
			const n010 = this._hash3(ix, iy + 1, iz), n110 = this._hash3(ix + 1, iy + 1, iz);
			const n001 = this._hash3(ix, iy, iz + 1), n101 = this._hash3(ix + 1, iy, iz + 1);
			const n011 = this._hash3(ix, iy + 1, iz + 1), n111 = this._hash3(ix + 1, iy + 1, iz + 1);
			return this._lerp(this._lerp(this._lerp(n000, n100, ux), this._lerp(n010, n110, ux), uy), this._lerp(this._lerp(n001, n101, ux), this._lerp(n011, n111, ux), uy), uz);
		}
		_fbm3(x, y, z, octaves = 3) {
			let v = 0, amp = .5, freq = 1;
			for (let i = 0; i < octaves; i++) {
				v += amp * this._noise3(x * freq, y * freq, z * freq);
				freq *= 2.03;
				amp *= .5;
			}
			return v;
		}
		_createSeamlessRockGeo(radius, segW, segH, roughness, seedOffset, crownBoost = 0) {
			const geo = new three.SphereGeometry(radius, segW, segH);
			const pos = geo.attributes.position;
			const dir = new three.Vector3();
			for (let i = 0; i < pos.count; i++) {
				dir.fromBufferAttribute(pos, i).normalize();
				const n1 = this._fbm3(dir.x * 2.5 + seedOffset, dir.y * 2.5, dir.z * 2.5, 3);
				const ridge = 1 - Math.abs(n1 * 2 - 1);
				const crater = Math.pow(this._noise3(dir.x * 4.2 - seedOffset, dir.y * 4.2, dir.z * 4.2), 3);
				const topMask = crownBoost > 0 ? Math.max(0, dir.y - .05) : 0;
				const crag = Math.pow(ridge, 1.6);
				const spire = topMask * crownBoost * (.35 + .85 * crag);
				const bottomClamp = crownBoost > 0 ? dir.y < -.1 ? .4 : 1 : 1;
				const disp = 1 + ((n1 - .5) * roughness + (ridge - .5) * roughness * .55 - crater * roughness * .42) * bottomClamp + spire;
				pos.setXYZ(i, dir.x * radius * disp, dir.y * radius * disp, dir.z * radius * disp);
			}
			pos.needsUpdate = true;
			geo.computeVertexNormals();
			this._disposables.push(geo);
			return geo;
		}
		_buildMeteorGroup() {
			this.meteorGroup = new three.Group();
			this.root.add(this.meteorGroup);
			const rockGeo = this._createSeamlessRockGeo(11.1, 34, 24, .32, 3.7, .46);
			rockGeo.scale(1.12, .96, 1.12);
			this.meteorRockMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOverheat: { value: 0 },
					uEntryHeat: { value: 1 },
					uImpactBounce: { value: 0 },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) },
					uDeepColor: { value: new three.Color(this.config.deepColor) },
					uMagmaColor: { value: new three.Color(this.config.magmaColor) }
				},
				vertexShader: `
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vPosL;
        varying vec3 vWorldPos;
        void main() {
          vPosL = position;
          vNormalL = normalize(normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOverheat;
        uniform float uEntryHeat;
        uniform float uImpactBounce;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        uniform vec3 uDeepColor;
        uniform vec3 uMagmaColor;
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vPosL;
        varying vec3 vWorldPos;

        vec4 sampleTriplanar(vec3 p, vec3 n) {
          vec3 w = pow(max(abs(n), vec3(0.0001)), vec3(4.0));
          w /= max(w.x + w.y + w.z, 0.0001);
          return texture2D(uNoiseTex, p.yz) * w.x
               + texture2D(uNoiseTex, p.xz) * w.y
               + texture2D(uNoiseTex, p.xy) * w.z;
        }

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 dir = normalize(vPosL);

          vec4 t1 = sampleTriplanar(vPosL * 0.068, vNormalL);
          vec4 t2 = sampleTriplanar(vPosL * 0.132 + vec3(0.17, 0.31, 0.09), vNormalL);

          // Razor-sharp magma fissures leaving large sculpted dark obsidian armor plates!
          float vein = max(t1.g, t2.g * 0.80);
          float crackHalo = smoothstep(0.54 - uOverheat * 0.07, 0.72, vein);
          float crackCore = smoothstep(0.73 - uOverheat * 0.05, 0.89, vein);
          float belly = smoothstep(-0.02, -0.80, dir.y) * uEntryHeat;

          // Pitch-dark volcanic charcoal-obsidian crown with vertical scorch striations
          vec3 keyLight = normalize(vec3(0.35, -0.85, 0.45));
          float ndl = dot(N, keyLight) * 0.5 + 0.5;
          float toonLight = smoothstep(0.36, 0.46, ndl) * 0.55 + smoothstep(0.72, 0.80, ndl) * 0.45;

          float crownMask = smoothstep(-0.08, 0.30, dir.y);
          float stria = texture2D(uNoiseTex, vec2(atan(dir.z, dir.x) * 1.4, dir.y * 1.6)).a;
          vec3 obsidian = vec3(0.018, 0.012, 0.024) * (0.55 + 0.65 * t1.r + 0.25 * stria);
          vec3 warmRock = vec3(0.13, 0.042, 0.040) * toonLight;
          vec3 col = mix(obsidian, warmRock, (0.36 - crownMask * 0.26) * (1.0 - uOverheat * 0.82));

          // Incandescent entry belly
          vec3 bellyCol = mix(uDeepColor, uMidColor, smoothstep(0.1, 0.62, belly));
          bellyCol = mix(bellyCol, uCoreColor, smoothstep(0.70, 0.95, belly));
          col = mix(col, bellyCol * 1.06, belly * 0.84 * (1.0 - uOverheat));

          // 6.25s Impact ground-flash reflection lighting up the meteor's lower hemisphere
          float underBounce = smoothstep(0.20, -0.78, N.y) * uImpactBounce;
          col += mix(uMidColor * 1.15, uCoreColor * 1.1, underBounce * 0.55) * underBounce * (0.65 + 0.45 * t1.r);

          // Act 4: Sculpted pitch-black obsidian armor split by razor-sharp crimson & white-gold fissures!
          float pulse = 0.86 + 0.14 * sin(uTime * 11.0 + t1.r * 5.0);
          vec3 bloodRed = vec3(0.95, 0.04, 0.02);
          col = mix(col, bloodRed * 1.35 * pulse, crackHalo * (0.10 + 0.86 * uOverheat));
          vec3 moltenCore = mix(uMagmaColor * 1.48, uCoreColor * 1.46, uOverheat * 0.94);
          col = mix(col, moltenCore * pulse, crackCore * (0.14 + 0.86 * uOverheat));

          // Subtle fiery under-rim on dark crown
          float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 0.0001), 3.0);
          vec3 rimCol = mix(uMidColor * 0.65, vec3(1.0, 0.16, 0.05), uOverheat);
          col += rimCol * fresnel * (0.48 + 0.98 * uOverheat);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
				side: three.FrontSide
			});
			this.meteorRockMesh = new three.Mesh(rockGeo, this.meteorRockMat);
			this.meteorGroup.add(this.meteorRockMesh);
			this._disposables.push(this.meteorRockMat);
			this.flameShells = [];
			[{
				rBase: 14,
				rFlare: 16.6,
				heightMul: 1.1,
				yOff: -.85,
				speed: .72,
				alphaMul: .99,
				add: false
			}, {
				rBase: 14.6,
				rFlare: 17.6,
				heightMul: 1.15,
				yOff: -.55,
				speed: 1.05,
				alphaMul: .46,
				add: true
			}].forEach((spec, idx) => {
				const pts = [];
				const steps = 20;
				for (let i = 0; i <= steps; i++) {
					const f = i / steps;
					const theta = -Math.PI * .5 + f * (Math.PI * .52);
					const rad = spec.rBase + Math.pow(f, 2.2) * (spec.rFlare - spec.rBase);
					const r = Math.max(0, Math.cos(theta)) * rad * 1.14;
					const y = Math.sin(theta) * spec.rBase * spec.heightMul + Math.pow(f, 2.3) * 3.1 + spec.yOff;
					pts.push(new three.Vector2(r, y));
				}
				const latheGeo = new three.LatheGeometry(pts, 44);
				latheGeo.computeVertexNormals();
				const mat = new three.ShaderMaterial({
					uniforms: {
						uNoiseTex: { value: this.noiseTex },
						uTime: { value: 0 },
						uOpacity: { value: 1 },
						uFlameInt: { value: 1.25 },
						uGlow: { value: 1 },
						uSeed: { value: idx * .37 },
						uSpeed: { value: spec.speed },
						uCoreColor: { value: new three.Color(this.config.coreColor) },
						uMidColor: { value: new three.Color(this.config.midColor) },
						uDeepColor: { value: new three.Color(this.config.deepColor) }
					},
					vertexShader: `
          uniform float uTime;
          uniform float uSeed;
          uniform float uFlameInt;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 p = position;
            float ang = atan(p.z, p.x);
            float wave = sin(ang * 9.0 + uSeed * 15.0 + uTime * 4.2 - uv.y * 6.0) * 0.65
                       + cos(ang * 17.0 - uTime * 5.8 - uv.y * 8.0) * 0.34;
            float flare = smoothstep(0.24, 0.96, uv.y) * (0.45 + 0.55 * uFlameInt);
            p += normal * wave * flare;
            p.y += wave * 1.35 * smoothstep(0.32, 1.0, uv.y);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
					fragmentShader: `
          uniform sampler2D uNoiseTex;
          uniform float uTime;
          uniform float uOpacity;
          uniform float uFlameInt;
          uniform float uGlow;
          uniform float uSeed;
          uniform float uSpeed;
          uniform vec3 uCoreColor;
          uniform vec3 uMidColor;
          uniform vec3 uDeepColor;
          varying vec2 vUv;
          void main() {
            vec2 uv1 = vec2(vUv.x * 5.0 + uSeed, vUv.y * 1.25 - uTime * uSpeed);
            vec4 warp = texture2D(uNoiseTex, uv1);
            vec2 uv2 = vec2(vUv.x * 9.0 + (warp.r - 0.5) * 0.42, vUv.y * 1.7 - uTime * (uSpeed * 1.45));
            vec4 tongues = texture2D(uNoiseTex, uv2);
            vec4 tendrils = texture2D(uNoiseTex, vec2(vUv.x * 14.0 - warp.g * 0.32, vUv.y * 2.2 - uTime * (uSpeed * 1.8)));

            // Solid unbroken stagnation bottom belly (eliminates lower-left dark geometric hole!)
            float bellySolid = smoothstep(0.50, 0.02, vUv.y) * 0.72;
            // Vivid bright golden-yellow upward anime flame ribbons streaming up through orange-red!
            float goldRibbon = smoothstep(0.28, 0.72, tendrils.a) * (1.0 - vUv.y * 0.62) * 0.58;
            float heat = (1.0 - vUv.y) * 0.86 + tongues.r * 0.56 + goldRibbon + bellySolid - 0.36;
            float alphaMask = smoothstep(0.22, 0.30, heat) * smoothstep(1.0, 0.45, vUv.y);
            if (alphaMask < 0.04) discard;

            // High-contrast 5-stop painterly anime fire: deep crimson -> vivid orange -> bright golden-yellow -> white-hot base!
            float b1 = smoothstep(0.24, 0.32, heat);
            float b2 = smoothstep(0.42, 0.52, heat);
            float b3 = smoothstep(0.60, 0.72, heat);
            float b4 = smoothstep(0.84, 0.96, heat);

            vec3 darkSootRed = vec3(0.22, 0.015, 0.02);
            vec3 brightGold = vec3(1.0, 0.82, 0.26);
            vec3 col = mix(darkSootRed, uDeepColor * 1.26, b1);
            col = mix(col, uMidColor * 1.34, b2);
            col = mix(col, brightGold * 1.26, b3);
            col = mix(col, uCoreColor * (1.10 + 0.14 * uGlow), b4);

            float alpha = alphaMask * ${spec.alphaMul.toFixed(2)} * uOpacity * clamp(uFlameInt, 0.5, 1.4);
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
          }
        `,
					transparent: true,
					depthWrite: false,
					blending: spec.add ? three.AdditiveBlending : three.NormalBlending,
					side: three.FrontSide
				});
				const mesh = new three.Mesh(latheGeo, mat);
				this.meteorGroup.add(mesh);
				this.flameShells.push({
					mesh,
					mat
				});
				this._disposables.push(latheGeo, mat);
			});
			const smokeRand = this._mulberry32(4409);
			this.smokePuffCount = 40;
			const smokePuffGeo = new three.SphereGeometry(1, 10, 8);
			this.smokeCrownMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uDissolve: { value: 0 },
					uCloudColor: { value: new three.Color(this.config.cloudColor) },
					uMidColor: { value: new three.Color(this.config.midColor) },
					uDeepColor: { value: new three.Color(this.config.deepColor) }
				},
				vertexShader: `
        uniform float uTime;
        attribute float aLife;
        attribute float aSeed;
        varying vec3 vPosL;
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying float vLife;
        varying float vSeed;

        void main() {
          vLife = aLife;
          vSeed = aSeed;
          vec3 nrm = normalize(normal);
          // Smooth multi-frequency 3D organic churning displacement (eliminates smooth sphere & low-poly look!)
          float t = uTime * 1.35 + aSeed * 12.0;
          float b1 = sin(position.x * 3.2 + t) * cos(position.y * 3.4 - t * 0.85) * sin(position.z * 3.1 + t * 0.7);
          float b2 = sin(position.x * 6.5 - t * 1.4 + position.z * 5.2) * cos(position.y * 6.0 + t);
          vec3 displaced = position + nrm * (b1 * 0.24 + b2 * 0.09);

          vPosL = displaced;
          vNormalL = normalize(nrm + vec3(b2 * 0.28, b1 * 0.22, -b2 * 0.28));
          vec4 wp = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vNormalL);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uDissolve;
        uniform vec3 uCloudColor;
        uniform vec3 uMidColor;
        uniform vec3 uDeepColor;
        varying vec3 vPosL;
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying float vLife;
        varying float vSeed;

        float triNoise(vec3 p, vec3 n) {
          vec3 w = pow(max(abs(n), vec3(0.0001)), vec3(4.0));
          w /= max(w.x + w.y + w.z, 0.0001);
          return texture2D(uNoiseTex, p.yz).r * w.x
               + texture2D(uNoiseTex, p.xz).r * w.y
               + texture2D(uNoiseTex, p.xy).r * w.z;
        }

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 scroll = vec3(vSeed * 0.37, -uTime * 0.42, vSeed * 0.23);

          // 3-octave triplanar FBM for rich fluffy billowing smoke texture
          float n1 = triNoise(vPosL * 0.85 + scroll, vNormalL);
          float n2 = triNoise(vPosL * 1.85 + scroll * 1.4 + vec3(0.31, 0.17, 0.43), vNormalL);
          float n3 = triNoise(vPosL * 3.60 - scroll * 0.9, vNormalL);
          float fbm = n1 * 0.54 + n2 * 0.30 + n3 * 0.16;

          // Fluffy wispy rim breakup + smooth life-based texture dissolve
          float ndv = max(dot(N, V), 0.0);
          float rimBreak = smoothstep(0.06, 0.42, ndv + (fbm - 0.45) * 0.65);
          float lifeErode = smoothstep(0.50, 1.0, vLife) * 0.95 + uDissolve * 1.1;
          if (fbm * rimBreak - lifeErode < 0.05) discard;

          // Multi-tone painterly volcanic smoke shading with billowing crevices & fiery under-bounce
          float billowShade = smoothstep(0.24, 0.78, N.y * 0.45 + fbm * 0.75);
          float crevice = smoothstep(0.55, 0.18, fbm);
          float underLit = smoothstep(0.35, -0.75, N.y) * (1.0 - smoothstep(0.0, 0.68, vLife));

          vec3 sootCore = vec3(0.025, 0.022, 0.036);
          vec3 sootMid  = vec3(0.095, 0.088, 0.125);
          vec3 sootRim  = vec3(0.20, 0.19, 0.25);
          vec3 col = mix(sootCore, sootMid, billowShade);
          col = mix(col, sootRim, pow(max(1.0 - ndv, 0.0001), 2.5) * 0.45 * (0.5 + 0.5 * fbm));
          col *= (1.0 - crevice * 0.42);
          // Warm fiery glow illuminating the lower smoke billows from the meteor below
          col += mix(uDeepColor * 0.95, uMidColor * 1.25, underLit * fbm) * underLit * (0.55 + 0.65 * n2);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
				transparent: false,
				depthWrite: true,
				side: three.FrontSide
			});
			this.smokeLifeAttr = new three.InstancedBufferAttribute(new Float32Array(this.smokePuffCount), 1);
			this.smokeSeedAttr = new three.InstancedBufferAttribute(new Float32Array(this.smokePuffCount), 1);
			smokePuffGeo.setAttribute("aLife", this.smokeLifeAttr);
			smokePuffGeo.setAttribute("aSeed", this.smokeSeedAttr);
			this.smokeCrownMesh = new three.InstancedMesh(smokePuffGeo, this.smokeCrownMat, this.smokePuffCount);
			this.smokeCrownMesh.frustumCulled = false;
			this.meteorGroup.add(this.smokeCrownMesh);
			this._disposables.push(smokePuffGeo, this.smokeCrownMat);
			this.smokePuffData = [];
			const activeSmoke = this.smokeCrownMesh.count;
			for (let i = 0; i < activeSmoke; i++) {
				const seed = smokeRand();
				this.smokeSeedAttr.array[i] = seed;
				const angle = i * 2.399963 % (Math.PI * 2);
				const radialF = Math.sqrt(i % 9 / 8);
				this.smokePuffData.push({
					angle,
					phase: i / this.smokePuffCount,
					rStart: .8 + radialF * 8.6,
					rSpread: 2.8 + smokeRand() * 3.6,
					height: 24 + smokeRand() * 12,
					size: 5.2 + smokeRand() * 3,
					wobbleAmp: .55 + smokeRand() * .85,
					seed
				});
			}
			this.smokeSeedAttr.needsUpdate = true;
			const haloGeo = new three.SphereGeometry(19.5, 28, 20);
			this.meteorHaloMat = new three.ShaderMaterial({
				uniforms: {
					uOpacity: { value: .32 },
					uGlow: { value: 1 },
					uMidColor: { value: new three.Color(this.config.midColor) },
					uCoreColor: { value: new three.Color(this.config.coreColor) }
				},
				vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform float uOpacity;
        uniform float uGlow;
        uniform vec3 uMidColor;
        uniform vec3 uCoreColor;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndv = max(dot(N, V), 0.0);
          float soft = pow(max(ndv, 0.0001), 4.8);
          vec3 col = mix(uMidColor, uCoreColor, pow(max(ndv, 0.0001), 3.0) * 0.45);
          gl_FragColor = vec4(col, soft * uOpacity * 0.34 * uGlow);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.FrontSide
			});
			this.meteorHaloMesh = new three.Mesh(haloGeo, this.meteorHaloMat);
			this.meteorGroup.add(this.meteorHaloMesh);
			this._disposables.push(haloGeo, this.meteorHaloMat);
		}
		_buildStormClouds() {
			const rand = this._mulberry32(4607);
			this.cloudCount = 168;
			const cloudGeo = new three.PlaneGeometry(1, 1);
			const flips = new Float32Array(this.cloudCount);
			for (let i = 0; i < this.cloudCount; i++) flips[i] = i % 2 === 0 ? 1 : -1;
			this.cloudFlipAttr = new three.InstancedBufferAttribute(flips, 1);
			cloudGeo.setAttribute("aFlip", this.cloudFlipAttr);
			this._disposables.push(cloudGeo);
			this.cloudMat = new three.ShaderMaterial({
				uniforms: {
					uOrigin: { value: new three.Vector3() },
					uCloudTex: { value: this.cloudTex },
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uMeteorPos: { value: new three.Vector3(0, 26, 0) },
					uMeteorGlow: { value: 0 },
					uPreHeat: { value: 0 },
					uOverheat: { value: 0 },
					uOpacity: { value: 1 },
					uCloudColor: { value: new three.Color(this.config.cloudColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `
        attribute float aFlip;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vCamRight;
        varying vec3 vCamUp;
        varying vec3 vCamFwd;
        void main() {
          vUv = vec2(aFlip > 0.0 ? uv.x : (1.0 - uv.x), uv.y);
          // Extract instance world center & scale from instanceMatrix
          vec3 center = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float sx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
          float sy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));

          // True camera-facing billboarding right in vertex shader (zero JS per-frame lookAt cost!)
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 camFwd   = normalize(cameraPosition - center);

          vec3 wp = center + camRight * (position.x * sx) + camUp * (position.y * sy);
          vWorldPos = wp;
          vCamRight = camRight;
          vCamUp    = camUp;
          vCamFwd   = camFwd;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        uniform vec3 uOrigin;
        uniform sampler2D uCloudTex;
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform vec3 uMeteorPos;
        uniform float uMeteorGlow;
        uniform float uPreHeat;
        uniform float uOverheat;
        uniform float uOpacity;
        uniform vec3 uCloudColor;
        uniform vec3 uMidColor;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vCamRight;
        varying vec3 vCamUp;
        varying vec3 vCamFwd;

        void main() {
          // Subtle slow billowing UV drift on fine detail while preserving crisp cauliflower silhouette
          vec4 cTex = texture2D(uCloudTex, vUv);
          float micro = texture2D(uNoiseTex, vUv * 2.8 + vec2(uTime * 0.015, -uTime * 0.012)).r;

          // Crisp scalloped photographic cumulonimbus alpha + dissolve on fade-in/out (solid opaque cotton core!)
          float dissolveCut = (1.0 - uOpacity) * 0.88;
          float alphaMask = smoothstep(0.10 + dissolveCut, 0.36 + dissolveCut, cTex.a + (micro - 0.5) * 0.16);
          if (alphaMask < 0.42) discard;

          // Reconstruct rich 3D cauliflower puff normal from baked height-gradient normal map!
          vec2 nXY = cTex.gb * 2.0 - 1.0;
          float nZ = sqrt(max(1.0 - dot(nXY, nXY), 0.05));
          vec3 N = normalize(vCamRight * nXY.x + vCamUp * nXY.y + vCamFwd * nZ);
          float height = cTex.r;

          // Velvety photographic cumulonimbus lighting (multi-scattering softness + crisp bright sunlit cotton crests!)
          vec3 sunDir = normalize(vec3(-0.22, 0.90, 0.30));
          float ndlSun = dot(N, sunDir) * 0.5 + 0.5;
          // Combine baked cauliflower height + directional puff normal + vertical gradient for authentic '入道雲' depth!
          float lightVal = clamp(ndlSun * 0.62 + height * 0.34 + vUv.y * 0.24 + (micro - 0.5) * 0.14 - 0.12, 0.0, 1.0);
          float softMid   = smoothstep(0.14, 0.66, lightVal);
          float crispTop  = smoothstep(0.52, 0.90, lightVal);

          // Preserve original storm-cloud colors untouched!
          vec3 deepBelly = uCloudColor * 0.46 + vec3(0.04, 0.045, 0.12);
          vec3 midCloud  = mix(uCloudColor * 1.15, vec3(0.64, 0.68, 0.82), 0.58);
          vec3 brightTop = vec3(0.95, 0.96, 1.00);

          vec3 base = mix(deepBelly, midCloud, softMid);
          base = mix(base, brightTop, crispTop * 0.92);

          // Photographic backlit silver-lining right along the crisp scalloped cauliflower edge!
          float outerRim = smoothstep(0.68, 0.16, cTex.a) * smoothstep(0.25, 0.85, vUv.y + ndlSun * 0.35);
          base += brightTop * outerRim * 0.28;

          // Pre-entry ominous red glow at storm eye
          float eyeDist = length((vWorldPos - uOrigin).xz);
          float eyeGlow = smoothstep(26.0, 4.0, eyeDist) * uPreHeat;
          base += vec3(0.92, 0.24, 0.08) * eyeGlow * (0.35 + 0.65 * (1.0 - softMid));

          // Meteor fiery bounce light illuminating inner cauliflower puffs
          vec3 toMeteor = uMeteorPos - vWorldPos;
          float dist = length(toMeteor);
          vec3 L = toMeteor / max(dist, 0.001);
          float ndlFire = dot(N, L) * 0.5 + 0.5;
          float fireWrap = smoothstep(0.22, 0.86, ndlFire + (height - 0.4) * 0.35);
          float atten = 1.0 / (1.0 + dist * dist * 0.00042);

          vec3 scatterCol = mix(uMidColor * 0.98, vec3(1.0, 0.88, 0.70), 0.42);
          scatterCol = mix(scatterCol, vec3(0.78, 0.16, 0.10), uOverheat * 0.78);
          vec3 fireLight = scatterCol * (fireWrap + outerRim * 0.45) * atten * uMeteorGlow;

          vec3 finalCol = mix(base, base * vec3(0.45, 0.38, 0.48), uOverheat * 0.65) + fireLight;
          gl_FragColor = vec4(finalCol, 1.0);
        }
      `,
				transparent: false,
				depthWrite: true,
				side: three.FrontSide
			});
			this.cloudMesh = new three.InstancedMesh(cloudGeo, this.cloudMat, this.cloudCount);
			this.cloudMesh.frustumCulled = false;
			this._cloudX = new Float32Array(this.cloudCount);
			this._cloudY = new Float32Array(this.cloudCount);
			this._cloudZ = new Float32Array(this.cloudCount);
			this._cloudSX = new Float32Array(this.cloudCount);
			this._cloudSY = new Float32Array(this.cloudCount);
			this._cloudBaseFlip = new Float32Array(this.cloudCount);
			this._cloudDistSq = new Float32Array(this.cloudCount);
			this._cloudOrder = new Int16Array(this.cloudCount);
			for (let i = 0; i < this.cloudCount; i++) {
				this._cloudBaseFlip[i] = i % 2 === 0 ? 1 : -1;
				this._cloudOrder[i] = i;
			}
			this._camPos = new three.Vector3(0, 10, 36);
			this.cloudMesh.onBeforeRender = (renderer, scene, camera) => {
				camera.getWorldPosition(this._camPos);
			};
			this.root.add(this.cloudMesh);
			this._disposables.push(this.cloudMat);
			const rawClouds = [
				[],
				[],
				[]
			];
			for (let i = 0; i < this.cloudCount; i++) {
				const ringTier = i < 72 ? 0 : i < 132 ? 1 : 2;
				const localIdx = ringTier === 0 ? i : ringTier === 1 ? i - 72 : i - 132;
				const tierCnt = ringTier === 0 ? 72 : ringTier === 1 ? 60 : 36;
				const jitter = ringTier === 2 ? .24 : .12;
				const angle = localIdx / tierCnt * Math.PI * 2 + (rand() - .5) * jitter;
				const startR = ringTier === 0 ? 32 + rand() * 14 : ringTier === 1 ? 42 + rand() * 16 : 36 + rand() * 20;
				const gatheredR = ringTier === 0 ? 6 + rand() * 12 : ringTier === 1 ? 20 + rand() * 16 : 28 + rand() * 20;
				const partedR = ringTier === 0 ? 27 + rand() * 10 : ringTier === 1 ? 37 + rand() * 14 : 34 + rand() * 18;
				const yBase = ringTier === 0 ? 43 + (rand() - .5) * 11 : ringTier === 1 ? 57 + (rand() - .5) * 13 : 21 + rand() * 15;
				rawClouds[ringTier].push({
					angle,
					startR,
					gatheredR,
					partedR,
					yBase,
					sx: ringTier === 2 ? 17.5 + rand() * 12 : 21 + rand() * 11.5,
					sy: ringTier === 2 ? 12 + rand() * 8 : 18 + rand() * 10.5,
					sz: 1,
					spin: .06 * (ringTier % 2 === 0 ? 1 : -1),
					phase: rand() * Math.PI * 2,
					tier: ringTier
				});
			}
			this.cloudData = [];
			const orderIdx = (n) => {
				const res = [];
				for (let step = 0; step < 2; step++) for (let k = step; k < n; k += 2) res.push(k);
				return res;
			};
			const cOrd = rawClouds.map((arr) => orderIdx(arr.length));
			const cPtr = [
				0,
				0,
				0
			];
			while (this.cloudData.length < this.cloudCount) for (let t = 0; t < 3; t++) if (cPtr[t] < cOrd[t].length) this.cloudData.push(rawClouds[t][cOrd[t][cPtr[t]++]]);
		}
		_buildWindSystem() {
			this.windGroup = new three.Group();
			this.root.add(this.windGroup);
			this.machArcs = [];
			const arcSpecs = [
				{
					r: 14.3,
					y: -5.4,
					tube: .88,
					arcLen: Math.PI * 2,
					tiltX: .1,
					tiltZ: 0,
					baseY: 0,
					speed: 1.4
				},
				{
					r: 14.9,
					y: -2,
					tube: 1.02,
					arcLen: Math.PI * 2,
					tiltX: .12,
					tiltZ: 0,
					baseY: 1.57,
					speed: -1.2
				},
				{
					r: 15.3,
					y: 1.4,
					tube: .92,
					arcLen: Math.PI * 2,
					tiltX: .1,
					tiltZ: 0,
					baseY: 3.14,
					speed: 1.6
				},
				{
					r: 15.5,
					y: 4.4,
					tube: .76,
					arcLen: Math.PI * 2,
					tiltX: .08,
					tiltZ: 0,
					baseY: 4.71,
					speed: -1.3
				}
			];
			this.machArcMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 1 },
					uWindColor: { value: new three.Color(this.config.windColor) }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uWindColor;
        varying vec2 vUv;
        void main() {
          float n1 = texture2D(uNoiseTex, vec2(vUv.x * 3.2 - uTime * 0.85, vUv.y * 1.4)).r;
          float n2 = texture2D(uNoiseTex, vec2(vUv.x * 6.5 - uTime * 1.2, vUv.y * 2.0)).a;
          float lenFade = 0.55 + 0.45 * sin(vUv.x * 12.5663706 + uTime * 1.4);
          float core = pow(max(1.0 - abs(vUv.y - 0.5) * 2.0, 0.0001), 1.45);
          float wisp = smoothstep(0.18, 0.74, n1 * 0.65 + n2 * 0.35 + core * 0.42);
          float a = lenFade * core * wisp * uOpacity;
          if (a < 0.015) discard;
          vec3 col = mix(vec3(1.0, 0.90, 0.78), uWindColor, smoothstep(0.2, 0.8, core));
          gl_FragColor = vec4(col, a * 0.68);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide
			});
			this._disposables.push(this.machArcMat);
			arcSpecs.forEach((s, idx) => {
				const segs = 44;
				const geo = new three.BufferGeometry();
				const verts = [], uvs = [], indices = [];
				for (let i = 0; i <= segs; i++) {
					const f = i / segs;
					const a = f * s.arcLen;
					const taper = .78 + .22 * Math.sin(f * Math.PI * 4 + idx);
					const width = s.tube * taper;
					const cx = Math.cos(a) * s.r, cz = Math.sin(a) * s.r;
					const yWave = Math.sin(f * Math.PI * 4 + idx * 1.57) * .26;
					verts.push(cx, s.y + yWave - width, cz);
					verts.push(cx * 1.03, s.y + yWave + width, cz * 1.03);
					uvs.push(f, 0, f, 1);
					if (i < segs) {
						const b = i * 2;
						indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
					}
				}
				geo.setAttribute("position", new three.Float32BufferAttribute(verts, 3));
				geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				geo.setIndex(indices);
				const mesh = new three.Mesh(geo, this.machArcMat);
				mesh.rotation.set(s.tiltX, s.baseY, s.tiltZ);
				this.meteorGroup.add(mesh);
				this.machArcs.push({
					mesh,
					spec: s,
					baseRotY: s.baseY
				});
				this._disposables.push(geo);
			});
			const conePts = [];
			for (let i = 0; i <= 18; i++) {
				const f = i / 18;
				const r = 13.8 + Math.sin(f * Math.PI * .75) * 4.8 + Math.pow(f, 1.6) * 5.2;
				conePts.push(new three.Vector2(r, -4 + f * 32));
			}
			const coneGeo = new three.LatheGeometry(conePts, 48);
			this.galeFunnelMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uWindColor: { value: new three.Color(this.config.windColor) }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uWindColor;
        varying vec2 vUv;
        void main() {
          vec2 uv1 = vec2(vUv.x * 6.0, vUv.y * 1.8 - uTime * 2.6);
          vec2 uv2 = vec2(vUv.x * 11.0 + 0.31, vUv.y * 2.8 - uTime * 3.8);
          float s1 = texture2D(uNoiseTex, uv1).a;
          float s2 = texture2D(uNoiseTex, uv2).a;
          float streaks = smoothstep(0.46, 0.82, s1 * 0.58 + s2 * 0.42);
          float vFade = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.28, vUv.y);
          float a = streaks * vFade * uOpacity;
          if (a < 0.02) discard;
          gl_FragColor = vec4(uWindColor, a * 0.38);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.galeFunnelMesh = new three.Mesh(coneGeo, this.galeFunnelMat);
			this.meteorGroup.add(this.galeFunnelMesh);
			this._disposables.push(coneGeo, this.galeFunnelMat);
			const windDiscGeo = new three.CircleGeometry(48, 64);
			windDiscGeo.rotateX(-Math.PI / 2);
			this.windStreakMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uWindColor: { value: new three.Color(this.config.windColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `varying vec2 vLocal; void main() { vLocal = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uWindColor;
        uniform vec3 uMidColor;
        varying vec2 vLocal;
        void main() {
          float r = length(vLocal) / 48.0;
          if (r < 0.04 || r > 0.98 || uOpacity < 0.01) discard;
          float swirlAng = -uTime * 1.6 + r * 3.8;
          float cs = cos(swirlAng), sn = sin(swirlAng);
          vec2 rotP = vec2(vLocal.x * cs - vLocal.y * sn, vLocal.x * sn + vLocal.y * cs) * 0.032;

          float n1 = texture2D(uNoiseTex, rotP - vec2(uTime * 0.22, uTime * 0.14)).r;
          float n2 = texture2D(uNoiseTex, rotP * 1.9 + vec2(n1 * 0.25, -uTime * 0.35)).a;
          float wave = sin(r * 22.0 - uTime * 9.5 + n1 * 4.5) * 0.5 + 0.5;
          float gusts = smoothstep(0.45, 0.85, wave * 0.55 + n2 * 0.65);

          float radialFade = smoothstep(0.05, 0.22, r) * smoothstep(0.98, 0.35, r);
          float a = gusts * radialFade * uOpacity * 0.40;
          if (a < 0.01) discard;
          vec3 col = mix(uWindColor, mix(uWindColor, uMidColor, 0.4), smoothstep(0.5, 0.08, r));
          gl_FragColor = vec4(col, a);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide
			});
			this.windStreakMesh = new three.Mesh(windDiscGeo, this.windStreakMat);
			this.windStreakMesh.position.y = .65;
			this.windGroup.add(this.windStreakMesh);
			this._disposables.push(windDiscGeo, this.windStreakMat);
		}
		_buildGroundImpactSystem() {
			this.groundGroup = new three.Group();
			this.root.add(this.groundGroup);
			const crackGeo = new three.PlaneGeometry(176, 176, 60, 60);
			crackGeo.rotateX(-Math.PI / 2);
			const cp = crackGeo.attributes.position;
			const customHeight = typeof this.config.getTerrainHeight === "function" ? this.config.getTerrainHeight : null;
			const cNoise = (x, z) => Math.sin(x * .045 + Math.cos(z * .038) * 1.4) * Math.cos(z * .048 - Math.sin(x * .035) * 1.2) * .5 + .5;
			for (let i = 0; i < cp.count; i++) {
				const x = cp.getX(i), z = cp.getZ(i);
				let terrainY = 0;
				if (customHeight) terrainY = customHeight(x, z);
				else {
					const r = Math.hypot(x, z);
					const flatCenter = Math.min(1, Math.max(0, (r - 10.5) / 11.5));
					const n1 = cNoise(x, z);
					const n2 = cNoise(x * 2.15 + 19.3, z * 2.15 - 11.7);
					const n3 = cNoise(x * 4.6 - 7.1, z * 4.6 + 23.4);
					const rawH = n1 * .58 + n2 * .28 + n3 * .14;
					const terrace = Math.floor(rawH * 4) / 4 + Math.pow(rawH * 4 % 1, 2.2) / 4;
					terrainY = ((rawH * .52 + terrace * .48) * 7.8 - 2.9 + Math.sin(x * .22 + z * .17) * Math.cos(z * .25 - x * .13) * .38) * flatCenter - r * r * 52e-5;
				}
				cp.setY(i, terrainY + .28);
			}
			crackGeo.computeVertexNormals();
			this.crackMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uSpread: { value: 0 },
					uIntensity: { value: 0 },
					uOverheat: { value: 0 },
					uMagmaColor: { value: new three.Color(this.config.magmaColor) },
					uCoreColor: { value: new three.Color(this.config.coreColor) }
				},
				vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uSpread;
        uniform float uIntensity;
        uniform float uOverheat;
        uniform vec3 uMagmaColor;
        uniform vec3 uCoreColor;
        varying vec2 vLocal;

        void main() {
          float dist = length(vLocal);
          float r = dist / 84.0; // massive 84-unit radius (spanning whole canyon!)
          if (r > uSpread + 0.06 || uIntensity <= 0.005) discard;

          float ang = atan(vLocal.y, vLocal.x);

          // Multi-octave jagged domain warp for realistic lightning-like tectonic fracture paths
          vec4 w1 = texture2D(uNoiseTex, vLocal * 0.012 + 0.5);
          vec4 w2 = texture2D(uNoiseTex, vLocal * 0.036 - vec2(0.17, 0.31));
          vec4 w3 = texture2D(uNoiseTex, vLocal * 0.088 + vec2(0.43, 0.11));
          float jag = (w1.r - 0.5) * 0.72 + (w2.r - 0.5) * 0.32 + (w3.b - 0.5) * 0.12;

          // Tier 1: 10 Primary Deep Tectonic Fault Chasms radiating across the entire valley
          float pWave = abs(sin((ang + jag * 0.85) * 5.0));
          float pWidth = (0.145 - r * 0.095) * (0.75 + 0.5 * w2.r);
          float primaryLava = smoothstep(pWidth, pWidth * 0.16, pWave);
          float primaryTrench = smoothstep(pWidth * 2.35, pWidth * 0.65, pWave);

          // Tier 2: 22 Jagged Forking Secondary Branches
          float sWave = abs(sin((ang - jag * 1.35 + r * 1.4) * 11.0 + 0.8));
          float sWidth = (0.078 - r * 0.048) * smoothstep(0.06, 0.22, r);
          float branchLava = smoothstep(sWidth, sWidth * 0.14, sWave) * 0.82;
          float branchTrench = smoothstep(sWidth * 2.2, sWidth * 0.55, sWave) * 0.85;

          // Tier 3: Concentric Seismic Ring-Faults (caldera shatter rings)
          float ringWave = abs(sin((r * 9.5 + jag * 0.85) * 3.14159265));
          float ringMask = smoothstep(0.10, 0.22, r) * smoothstep(0.92, 0.35, r);
          float ringLava = smoothstep(0.10, 0.018, ringWave) * ringMask * 0.78;
          float ringTrench = smoothstep(0.24, 0.06, ringWave) * ringMask * 0.75;

          // Tier 4: Fine High-Detail Shattered Plate Micro-Veins (criss-crossing basalt spiderweb!)
          float microVein = max(w2.g, w3.g * 0.85);
          float webLava = smoothstep(0.64, 0.86, microVein) * smoothstep(0.88, 0.12, r) * 0.72;
          float webTrench = smoothstep(0.48, 0.72, microVein) * smoothstep(0.90, 0.14, r) * 0.68;

          // Central blazing molten impact caldera pit
          float caldera = smoothstep(0.20, 0.06, r);
          float calderaScorch = smoothstep(0.32, 0.10, r);

          float lavaMask = clamp(primaryLava + branchLava + ringLava + webLava + caldera, 0.0, 1.0);
          float trenchMask = clamp(primaryTrench + branchTrench + ringTrench + webTrench + calderaScorch, 0.0, 1.0);

          // Jagged progressive crack propagation front (bright tip as fractures race outward!)
          float jaggedFront = uSpread + (w1.r - 0.5) * 0.10 + (w2.r - 0.5) * 0.04;
          float outerCut = smoothstep(jaggedFront + 0.03, max(0.0, jaggedFront - 0.12), r);
          float alpha = trenchMask * outerCut * clamp(uIntensity, 0.0, 1.0);
          if (alpha < 0.02) discard;

          // Scorched pitch-black shattered basalt trench borders + blazing molten crimson/gold magma interior!
          float pulse = 0.88 + 0.12 * sin(uTime * 6.5 - r * 14.0 + w2.r * 3.0);
          float heat = clamp(lavaMask * (1.26 - r * 0.55 + uOverheat * 0.35), 0.0, 1.0);
          vec3 charredRock = vec3(0.035, 0.018, 0.025);
          vec3 deepCrimson = vec3(0.72, 0.05, 0.02);
          vec3 col = mix(charredRock, deepCrimson, smoothstep(0.08, 0.35, heat));
          col = mix(col, uMagmaColor * 1.48, smoothstep(0.30, 0.65, heat));
          col = mix(col, uCoreColor * 1.45, smoothstep(0.66, 0.94, heat));

          gl_FragColor = vec4(col * pulse, clamp(alpha * 0.96, 0.0, 0.98));
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide
			});
			this.crackMesh = new three.Mesh(crackGeo, this.crackMat);
			this.crackMesh.position.y = 0;
			this.groundGroup.add(this.crackMesh);
			this._disposables.push(crackGeo, this.crackMat);
			const rand = this._mulberry32(3141);
			this.slabCount = 42;
			const slabGeo = this._createSeamlessRockGeo(1.25, 8, 6, .52, 5.2);
			slabGeo.scale(1.15, .62, 1.45);
			this.slabMat = new three.ShaderMaterial({
				uniforms: {
					uOrigin: { value: new three.Vector3() },
					uNoiseTex: { value: this.noiseTex },
					uMagmaGlow: { value: .45 },
					uMagmaColor: { value: new three.Color(this.config.magmaColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vLocalPos;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vLocalPos = position;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform vec3 uOrigin;
        uniform sampler2D uNoiseTex;
        uniform float uMagmaGlow;
        uniform vec3 uMagmaColor;
        uniform vec3 uMidColor;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vLocalPos;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalW);
          float n = texture2D(uNoiseTex, vUv * 2.0).r;

          float skyNdl = dot(N, normalize(vec3(0.25, 0.85, 0.4))) * 0.5 + 0.5;
          float toonSky = smoothstep(0.32, 0.58, skyNdl);

          vec3 toCenter = normalize((uOrigin + vec3(0.0, 5.5, 0.0)) - vWorldPos);
          float centerNdl = max(dot(N, toCenter), 0.0);
          float fireRim = smoothstep(0.28, 0.62, centerNdl);

          vec3 rockBase = mix(vec3(0.055, 0.035, 0.045), vec3(0.20, 0.11, 0.09), toonSky) * (0.78 + 0.42 * n);
          vec3 coreBounce = mix(uMidColor, uMagmaColor, 0.35) * fireRim * (0.65 + 0.55 * uMagmaGlow);
          float bottomGlow = smoothstep(0.0, -0.55, vLocalPos.y);

          gl_FragColor = vec4(rockBase + coreBounce + uMagmaColor * bottomGlow * uMagmaGlow * 0.45, 1.0);
        }
      `,
				side: three.FrontSide
			});
			this.slabMesh = new three.InstancedMesh(slabGeo, this.slabMat, this.slabCount);
			this.slabMesh.frustumCulled = false;
			this.groundGroup.add(this.slabMesh);
			this._disposables.push(this.slabMat);
			this.slabData = [];
			const activeSlabs = this.slabMesh.count;
			for (let i = 0; i < activeSlabs; i++) {
				const tier = i < 16 ? 0 : i < 30 ? 1 : 2;
				const angle = (tier === 0 ? i : tier === 1 ? i - 16 : i - 30) / (tier === 0 ? 16 : tier === 1 ? 14 : this.slabCount - 30) * Math.PI * 2 + (rand() - .5) * .14;
				const baseR = tier === 0 ? 10.5 + rand() * 5 : tier === 1 ? 15.5 + rand() * 8 : 21.5 + rand() * 9;
				const sizeBase = tier === 0 ? .95 + rand() * .95 : tier === 1 ? .65 + rand() * .75 : .35 + rand() * .55;
				this.slabData.push({
					angle,
					baseR,
					tier,
					delay: tier * .22 + rand() * .3,
					tiltMax: .35 + rand() * .95,
					liftMax: (tier === 0 ? 2.2 : 1.2) + rand() * 1.4,
					yaw: rand() * Math.PI * 2,
					sx: sizeBase * (.75 + rand() * .65),
					sy: sizeBase * (.65 + rand() * .85),
					sz: sizeBase * (.75 + rand() * .75),
					blastSpeed: 20 + rand() * 20,
					blastY: 8 + rand() * 13,
					spinX: (rand() - .5) * 6,
					spinZ: (rand() - .5) * 6
				});
			}
			const flashRingGeo = new three.RingGeometry(.35, 1, 64);
			flashRingGeo.rotateX(-Math.PI / 2);
			this.contactFlashMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uDissolve: { value: 0 },
					uOrigin: { value: new three.Vector3() },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        uniform float uDissolve;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float n = texture2D(uNoiseTex, vUv * 3.0 - vec2(uTime * 0.4, 0.0)).r;
          float band = smoothstep(0.35, 0.65, d) * smoothstep(1.0, 0.70, d);
          vec3 col = mix(uMidColor * 1.55, uCoreColor * 1.65, smoothstep(0.85, 0.48, d));
          gl_FragColor = vec4(col, band * (0.68 + 0.5 * n) * uOpacity);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.contactFlashMesh = new three.Mesh(flashRingGeo, this.contactFlashMat);
			this.contactFlashMesh.position.y = .55;
			this.groundGroup.add(this.contactFlashMesh);
			this._disposables.push(flashRingGeo, this.contactFlashMat);
			this.dustPuffCount = 32;
			const dustGeo = this._createSeamlessRockGeo(1, 8, 6, .34, 17.6);
			this.impactDustMat = new three.ShaderMaterial({
				uniforms: {
					uOrigin: { value: new three.Vector3() },
					uNoiseTex: { value: this.noiseTex },
					uOpacity: { value: 0 },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform vec3 uOrigin;
        uniform sampler2D uNoiseTex;
        uniform float uOpacity;
        uniform vec3 uMidColor;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float n = texture2D(uNoiseTex, vUv * 2.0).r;
          float top = smoothstep(-0.3, 0.75, N.y + (n - 0.5) * 0.25);
          vec3 dustCol = mix(vec3(0.16, 0.07, 0.06), vec3(0.42, 0.22, 0.16), top);
          float innerGlow = smoothstep(0.0, 0.75, max(dot(N, normalize(uOrigin - vWorldPos)), 0.0)) * 0.85;
          vec3 col = mix(dustCol, uMidColor * 1.28, innerGlow);
          float edge = pow(max(dot(N, V), 0.0001), 1.8) * smoothstep(0.14, 0.72, n + 0.25);
          float a = edge * uOpacity * 0.76;
          if (a < 0.02) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				transparent: true,
				depthWrite: false,
				side: three.FrontSide
			});
			this.impactDustMesh = new three.InstancedMesh(dustGeo, this.impactDustMat, this.dustPuffCount);
			this.impactDustMesh.frustumCulled = false;
			this.groundGroup.add(this.impactDustMesh);
			this._disposables.push(this.impactDustMat);
			this.dustPuffData = [];
			const activeDust = this.impactDustMesh.count;
			for (let i = 0; i < activeDust; i++) this.dustPuffData.push({
				angle: i / this.dustPuffCount * Math.PI * 2 + (rand() - .5) * .2,
				scale: 2.1 + rand() * 2,
				yOff: .8 + rand() * 1.6,
				spin: (rand() - .5) * 2
			});
		}
		_buildOverheatSystem() {
			this.overheatGroup = new three.Group();
			this.root.add(this.overheatGroup);
			const auraGeo = new three.SphereGeometry(14, 32, 22);
			this.overheatMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uCharge: { value: 0 },
					uDeepColor: { value: new three.Color(this.config.deepColor) }
				},
				vertexShader: `
        uniform float uTime;
        uniform float uCharge;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          float w = sin(position.x * 2.4 + uTime * 10.0) * cos(position.z * 2.4 - uTime * 9.0);
          vec3 p = position + normal * w * 0.55 * uCharge;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uCharge;
        uniform vec3 uDeepColor;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          if (uCharge <= 0.01) discard;
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float fres = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 0.0001), 3.6);
          float n = texture2D(uNoiseTex, vUv * 3.0 - vec2(0.0, uTime * 0.9)).r;
          float pulse = 0.72 + 0.28 * sin(uTime * 18.0);
          vec3 col = mix(uDeepColor * 1.5, vec3(1.0, 0.14, 0.06), n * 0.6 + uCharge * 0.4);
          float a = fres * (0.45 + 0.55 * n) * uCharge * pulse * 0.88;
          gl_FragColor = vec4(col, a);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.FrontSide
			});
			this.overheatMesh = new three.Mesh(auraGeo, this.overheatMat);
			this.overheatGroup.add(this.overheatMesh);
			this._disposables.push(auraGeo, this.overheatMat);
			this.chargeRings = [];
			const ringGeo = new three.RingGeometry(.84, 1, 64);
			ringGeo.rotateX(-Math.PI / 2);
			this.chargeRingMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 0 }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float n = texture2D(uNoiseTex, vUv * 3.0 + vec2(uTime * 0.4, -uTime * 0.3)).r;
          float ring = smoothstep(0.82, 0.92, d) * smoothstep(1.0, 0.94, d);
          float a = ring * (0.45 + 0.65 * n) * uOpacity;
          if (a < 0.02) discard;
          gl_FragColor = vec4(vec3(1.0, 0.18, 0.08), a * 0.85);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this._disposables.push(ringGeo, this.chargeRingMat);
			for (let i = 0; i < 3; i++) {
				const m = new three.Mesh(ringGeo, this.chargeRingMat);
				m.position.y = 1.2 + i * 1.6;
				this.overheatGroup.add(m);
				this.chargeRings.push(m);
			}
			this.suctionArcs = [];
			this.suctionMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 0 }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float n = texture2D(uNoiseTex, vec2(vUv.x * 3.0 - uTime * 1.6, vUv.y)).r;
          float lenFade = pow(max(sin(vUv.x * 3.14159265), 0.0001), 0.9);
          float edge = pow(max(1.0 - abs(vUv.y - 0.5) * 2.0, 0.0001), 1.8);
          float a = lenFade * edge * (0.45 + 0.65 * n) * uOpacity;
          if (a < 0.02) discard;
          vec3 col = mix(vec3(0.95, 0.08, 0.05), vec3(1.0, 0.55, 0.22), vUv.x);
          gl_FragColor = vec4(col * 1.25, a * 0.85);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this._disposables.push(this.suctionMat);
			for (let i = 0; i < 6; i++) {
				const segs = 32;
				const geo = new three.BufferGeometry();
				const verts = [], uvs = [], indices = [];
				for (let s = 0; s <= segs; s++) {
					const f = s / segs;
					const a = f * Math.PI * 1.35;
					const rad = 1 - f * .42;
					const yOff = (.5 - f) * .45;
					const w = .045 * Math.sin(f * Math.PI);
					const cx = Math.cos(a) * rad, cz = Math.sin(a) * rad;
					verts.push(cx, yOff - w, cz, cx * 1.04, yOff + w, cz * 1.04);
					uvs.push(f, 0, f, 1);
					if (s < segs) {
						const b = s * 2;
						indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
					}
				}
				geo.setAttribute("position", new three.Float32BufferAttribute(verts, 3));
				geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				geo.setIndex(indices);
				const m = new three.Mesh(geo, this.suctionMat);
				this.overheatGroup.add(m);
				this.suctionArcs.push({
					mesh: m,
					tiltX: (i - 2.5) * .38,
					tiltZ: i % 2 === 0 ? .32 : -.32,
					phase: i / 6,
					speed: (i % 2 === 0 ? 1 : -1) * (2.6 + i * .35)
				});
				this._disposables.push(geo);
			}
		}
		_buildExplosionSystem() {
			this.explosionGroup = new three.Group();
			this.root.add(this.explosionGroup);
			const fbGeo = this._createSeamlessRockGeo(1, 28, 20, .24, 22.4);
			this.fireballMat = new three.ShaderMaterial({
				uniforms: {
					uOrigin: { value: new three.Vector3() },
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uProgress: { value: 0 },
					uDissolve: { value: 0 },
					uGlow: { value: 1 },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) },
					uDeepColor: { value: new three.Color(this.config.deepColor) }
				},
				vertexShader: `
        uniform float uTime;
        uniform float uProgress;
        varying vec3 vPosL;
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vPosL = position;
          vNormalL = normalize(normal);
          float w = sin(position.x * 5.0 + uTime * 4.0) * cos(position.y * 5.0 - uTime * 3.0);
          vec3 p = position + normal * w * (0.09 + 0.14 * uProgress);
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform vec3 uOrigin;
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uProgress;
        uniform float uDissolve;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        uniform vec3 uDeepColor;
        varying vec3 vPosL;
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;

        vec4 tri(vec3 p, vec3 n) {
          vec3 w = pow(max(abs(n), vec3(0.0001)), vec3(4.0));
          w /= max(w.x + w.y + w.z, 0.0001);
          return texture2D(uNoiseTex, p.yz) * w.x + texture2D(uNoiseTex, p.xz) * w.y + texture2D(uNoiseTex, p.xy) * w.z;
        }

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndv = max(dot(N, V), 0.0);

          vec4 n1 = tri(vPosL * 1.25 - vec3(0.0, uTime * 0.45, 0.0), vNormalL);
          vec4 n2 = tri(vPosL * 2.4 + vec3(0.1, -uTime * 0.7, 0.2), vNormalL);

          float heat = ndv * 0.52 + n1.r * 0.46 + n2.r * 0.26 - uProgress * 0.55;
          float dNoise = n1.r * 0.64 + n2.r * 0.36;
          float cut = dNoise - uDissolve * 1.08;
          if (cut < 0.0 || (vWorldPos.y - uOrigin.y) < -0.1) discard;

          // Controlled painterly detonation gradient + crisp ember dissolve edge (ZERO ghostly alpha fade!)
          vec3 solarGold = vec3(1.0, 0.56, 0.14);
          vec3 warmCore  = vec3(1.0, 0.88, 0.54);
          vec3 col = mix(uDeepColor * 1.15, uMidColor * 1.32, smoothstep(0.12, 0.40, heat));
          col = mix(col, solarGold * 1.28, smoothstep(0.44, 0.70, heat));
          col = mix(col, mix(warmCore, uCoreColor, 0.45) * (1.14 + 0.12 * uGlow), smoothstep(0.74, 0.96, heat) * (1.0 - uProgress * 0.45));
          float edgeGlow = smoothstep(0.14, 0.0, cut) * step(0.01, uDissolve);
          col += uMidColor * 1.25 * edgeGlow;
          // Soft Fresnel edge fade so inner fireball blends seamlessly into the mushroom lobes (ZERO hard Z-buffer cut!)
          float softEdge = pow(max(ndv, 0.0001), 1.45) * smoothstep(0.0, 0.16, cut);
          gl_FragColor = vec4(col, clamp(softEdge * 0.96, 0.0, 1.0));
        }
      `,
				transparent: true,
				depthWrite: false,
				side: three.FrontSide
			});
			this.fireballMesh = new three.Mesh(fbGeo, this.fireballMat);
			this.explosionGroup.add(this.fireballMesh);
			this._disposables.push(this.fireballMat);
			const rand = this._mulberry32(5510);
			this.lobeCount = 52;
			const lobeGeo = new three.SphereGeometry(1, 12, 9);
			this.lobeMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uProgress: { value: 0 },
					uDissolve: { value: 0 },
					uOrigin: { value: new three.Vector3() },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) },
					uDeepColor: { value: new three.Color(this.config.deepColor) }
				},
				vertexShader: `
        uniform float uTime;
        uniform float uProgress;
        varying vec3 vPosL;
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 nrm = normalize(normal);
          vec4 wp0 = modelMatrix * instanceMatrix * vec4(position, 1.0);
          // Smooth world-space 3D billowing turbulence so adjacent lobes merge organically!
          float t = uTime * 1.1;
          float b1 = sin(wp0.x * 0.18 + t) * cos(wp0.y * 0.18 - t * 0.8) * sin(wp0.z * 0.18 + t * 0.6);
          float b2 = sin(wp0.x * 0.36 - wp0.z * 0.32 + t * 1.4) * cos(wp0.y * 0.34 - t);
          vec3 p = position + nrm * (b1 * 0.18 + b2 * 0.07);

          vPosL = p;
          vNormalL = nrm;
          vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * nrm);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uProgress;
        uniform float uDissolve;
        uniform vec3 uOrigin;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        uniform vec3 uDeepColor;
        varying vec3 vPosL;
        varying vec3 vNormalL;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;

        vec4 triW(vec3 p, vec3 n) {
          vec3 w = pow(max(abs(n), vec3(0.0001)), vec3(4.0));
          w /= max(w.x + w.y + w.z, 0.0001);
          return texture2D(uNoiseTex, p.yz) * w.x + texture2D(uNoiseTex, p.xz) * w.y + texture2D(uNoiseTex, p.xy) * w.z;
        }

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);

          // Sample continuous WORLD-SPACE 3D noise so overlapping lobes share seamless fire/smoke patterns across seams!
          vec3 wScroll = vec3(0.0, -uTime * 2.2, 0.0);
          vec4 n1 = triW((vWorldPos + wScroll) * 0.028, N);
          vec4 n2 = triW((vWorldPos + wScroll * 1.3) * 0.068 + vec3(0.27, 0.13, 0.41), N);

          // Pure noise-texture dissolve ending (ZERO ghostly alpha fade-out!)
          float dNoise = n1.r * 0.62 + n2.r * 0.38;
          float cut = dNoise - uDissolve * 1.08;
          if (cut < 0.0) discard;

          // Unified world-space nuclear fire-to-smoke field radiating from blast heart at (0, 10, 0)
          float radialDist = length(vWorldPos - (uOrigin + vec3(0.0, 18.0, 0.0)));
          float coreField = smoothstep(78.0, 14.0, radialDist);
          vec3 toHeart = normalize((uOrigin + vec3(0.0, 18.0, 0.0)) - vWorldPos);
          float heartNdl = max(dot(N, toHeart), 0.0);
          float underGlow = smoothstep(0.65, -0.55, N.y);
          float capCool = smoothstep(32.0, 82.0, vWorldPos.y - uOrigin.y) * (0.32 + 0.50 * uProgress);

          float h = coreField * 0.62 + heartNdl * 0.34 + underGlow * 0.28 + n1.r * 0.36 + n2.g * 0.16 - capCool - uProgress * 0.42;

          vec3 darkAsh = vec3(0.14, 0.065, 0.075);
          vec3 deepCrimson = vec3(0.54, 0.11, 0.06);
          vec3 col = mix(darkAsh, deepCrimson, smoothstep(0.06, 0.34, h));
          col = mix(col, uMidColor * 1.38, smoothstep(0.32, 0.64, h));
          col = mix(col, vec3(1.0, 0.78, 0.28) * 1.26, smoothstep(0.62, 0.88, h));
          col = mix(col, uCoreColor * 1.20, smoothstep(0.86, 1.08, h));

          float fres = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 0.0001), 2.4);
          col += mix(uMidColor, vec3(1.0, 0.78, 0.28), 0.45) * fres * 0.45 * (1.0 - uProgress * 0.55);

          float edgeGlow = smoothstep(0.13, 0.0, cut) * step(0.01, uDissolve);
          col += mix(uDeepColor, uMidColor, 0.5) * 1.15 * edgeGlow;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
				transparent: false,
				depthWrite: true,
				side: three.FrontSide
			});
			this.lobeMesh = new three.InstancedMesh(lobeGeo, this.lobeMat, this.lobeCount);
			this.lobeMesh.frustumCulled = false;
			this.explosionGroup.add(this.lobeMesh);
			this._disposables.push(lobeGeo, this.lobeMat);
			const rawLobes = [
				[],
				[],
				[],
				[],
				[]
			];
			const activeLobes = this.lobeMesh.count;
			for (let i = 0; i < activeLobes; i++) {
				const tier = i < 12 ? 0 : i < 20 ? 1 : i < 34 ? 2 : i < 46 ? 3 : 4;
				const idx = tier === 0 ? i : tier === 1 ? i - 12 : tier === 2 ? i - 20 : tier === 3 ? i - 34 : i - 46;
				const th = idx / (tier === 0 ? 12 : tier === 1 ? 8 : tier === 2 ? 14 : tier === 3 ? 12 : 6) * Math.PI * 2 + tier * .22 + (rand() - .5) * .04;
				rawLobes[tier].push({
					tier,
					th,
					radBase: tier === 0 ? 15.8 + idx % 2 * 2 + rand() * 1.2 : tier === 1 ? 6.8 + rand() * 1.4 : tier === 2 ? 16.5 + rand() * 1.6 : tier === 3 ? 11.5 + rand() * 1.5 : 4.8 + rand() * 1.2,
					yBase: tier === 0 ? 3.4 + idx % 2 * 1.6 + rand() * .8 : tier === 1 ? 10.5 + idx % 2 * 3.8 + rand() * 1 : tier === 2 ? 18.8 + rand() * 1.2 : tier === 3 ? 24.8 + rand() * 1.4 : 29 + rand() * 1.2,
					scale: (tier === 0 ? 7.3 : tier === 1 ? 7.1 : tier === 2 ? 8.4 : tier === 3 ? 8.2 : 7.8) + rand() * .8
				});
			}
			this.lobeData = [];
			const lOrd = rawLobes.map((arr) => {
				const res = [];
				for (let step = 0; step < 2; step++) for (let k = step; k < arr.length; k += 2) res.push(k);
				return res;
			});
			const lPtr = [
				0,
				0,
				0,
				0,
				0
			];
			while (this.lobeData.length < this.lobeCount) for (let t = 0; t < 5; t++) if (lPtr[t] < lOrd[t].length) this.lobeData.push(rawLobes[t][lOrd[t][lPtr[t]++]]);
			const plumePts = [];
			for (let i = 0; i <= 20; i++) {
				const f = i / 20;
				const stem = 8.2 - Math.sin(f * Math.PI) * 2.2 + Math.pow(f, 2.2) * 5.5;
				plumePts.push(new three.Vector2(Math.max(.2, stem), f * 29));
			}
			const plumeGeo = new three.LatheGeometry(plumePts, 28);
			this.plumeMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uDissolve: { value: 0 },
					uOpacity: { value: 0 },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) },
					uDeepColor: { value: new three.Color(this.config.deepColor) }
				},
				vertexShader: `
        uniform float uTime;
        uniform float uDissolve;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float ang = atan(p.z, p.x);
          p += normal * sin(ang * 5.0 + uv.y * 6.0 - uTime * 2.0) * 1.3;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uDissolve;
        uniform float uOpacity;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        uniform vec3 uDeepColor;
        varying vec2 vUv;
        void main() {
          float n1 = texture2D(uNoiseTex, vec2(vUv.x * 5.0, vUv.y * 2.6 - uTime * 0.95)).r;
          float n2 = texture2D(uNoiseTex, vec2(vUv.x * 8.0, vUv.y * 3.5 - uTime * 1.35)).a;
          float stemHeat = smoothstep(0.95, 0.05, vUv.y) * 0.72 + n1 * 0.38 + n2 * 0.25;
          vec3 col = mix(uDeepColor * 1.15, uMidColor * 1.45, smoothstep(0.18, 0.52, stemHeat));
          col = mix(col, vec3(1.0, 0.78, 0.26) * 1.32, smoothstep(0.50, 0.78, stemHeat));
          col = mix(col, uCoreColor * 1.28, smoothstep(0.76, 0.98, stemHeat));
          float dNoise = n1 * 0.6 + n2 * 0.4;
          float cut = dNoise - uDissolve * 1.08;
          if (cut < 0.0 || uOpacity < 0.02) discard;
          float a = smoothstep(0.0, 0.20, vUv.y) * smoothstep(1.0, 0.45, vUv.y) * smoothstep(0.0, 0.25, cut) * uOpacity * 0.42;
          if (a < 0.02) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.FrontSide
			});
			this.plumeMesh = new three.Mesh(plumeGeo, this.plumeMat);
			this.explosionGroup.add(this.plumeMesh);
			this._disposables.push(plumeGeo, this.plumeMat);
			const collarGeo = new three.SphereGeometry(1, 28, 16, 0, Math.PI * 2, 0, Math.PI * .52);
			this.shockCollarMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uWindColor: { value: new three.Color(this.config.windColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uWindColor;
        uniform vec3 uMidColor;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float fres = pow(max(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 0.0001), 2.4);
          float n = texture2D(uNoiseTex, vec2(vUv.x * 6.0, vUv.y * 3.0 - uTime * 0.8)).r;
          float groundBand = smoothstep(0.45, 0.04, vUv.y) * 0.55;
          float a = (fres * 0.88 + groundBand) * (0.65 + 0.45 * n) * uOpacity;
          if (a < 0.015) discard;
          vec3 col = mix(uMidColor * 1.25, uWindColor * 1.32, smoothstep(0.25, 0.85, fres));
          gl_FragColor = vec4(col, a * 0.72);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.shockCollarMesh = new three.Mesh(collarGeo, this.shockCollarMat);
			this.explosionGroup.add(this.shockCollarMesh);
			this._disposables.push(collarGeo, this.shockCollarMat);
			const shockRingGeo = new three.RingGeometry(.66, 1, 44);
			shockRingGeo.rotateX(-Math.PI / 2);
			this.shockRingMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uOpacity: { value: 0 },
					uWindColor: { value: new three.Color(this.config.windColor) },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uOpacity;
        uniform vec3 uWindColor;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float n = texture2D(uNoiseTex, vUv * 3.5).r;
          float outerR = smoothstep(0.86, 0.94, d) * smoothstep(1.0, 0.95, d);
          float innerR = smoothstep(0.66, 0.76, d) * smoothstep(0.84, 0.77, d) * 0.85;
          float ring = (outerR + innerR) * (0.65 + 0.5 * n);
          vec3 col = mix(uMidColor * 1.4, uCoreColor * 1.48, smoothstep(0.68, 0.92, d));
          gl_FragColor = vec4(col, ring * uOpacity);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.shockRingMesh = new three.Mesh(shockRingGeo, this.shockRingMat);
			this.shockRingMesh.position.y = .42;
			this.explosionGroup.add(this.shockRingMesh);
			this._disposables.push(shockRingGeo, this.shockRingMat);
			const wilsonGeo = new three.TorusGeometry(1, .065, 10, 44);
			wilsonGeo.rotateX(Math.PI / 2);
			this.wilsonMat = new three.ShaderMaterial({
				uniforms: {
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uWindColor: { value: new three.Color(this.config.windColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        void main() {
          vUv = uv;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uWindColor;
        uniform vec3 uMidColor;
        varying vec2 vUv;
        varying vec3 vNormalW;
        void main() {
          float n = texture2D(uNoiseTex, vec2(vUv.x * 7.0 - uTime * 0.4, vUv.y * 2.0)).r;
          float under = smoothstep(0.45, -0.65, vNormalW.y);
          float softRing = pow(max(sin(vUv.y * 3.14159265), 0.0001), 2.8);
          vec3 col = mix(uWindColor * 0.96, uMidColor * 1.28, under * 0.78);
          float cut = n - (1.0 - uOpacity) * 0.98;
          if (cut < 0.05) discard;
          float a = smoothstep(0.05, 0.42, cut) * softRing * 0.42;
          gl_FragColor = vec4(col, a);
        }
      `,
				transparent: true,
				depthWrite: false,
				side: three.FrontSide
			});
			this.wilsonMesh = new three.Mesh(wilsonGeo, this.wilsonMat);
			this.explosionGroup.add(this.wilsonMesh);
			this._disposables.push(wilsonGeo, this.wilsonMat);
			this.expArcs = [];
			for (let i = 0; i < 3; i++) {
				const arcGeo = new three.TorusGeometry(1, .042, 10, 56, Math.PI * 2);
				arcGeo.rotateX(Math.PI / 2);
				const arcMat = new three.MeshBasicMaterial({
					color: i === 0 ? 16773304 : 16742184,
					transparent: true,
					opacity: 0,
					blending: three.AdditiveBlending,
					depthWrite: false
				});
				const m = new three.Mesh(arcGeo, arcMat);
				m.position.y = 8;
				this.explosionGroup.add(m);
				this.expArcs.push({
					mesh: m,
					mat: arcMat,
					tilt: (i - 1) * .55,
					speed: (i % 2 === 0 ? 1 : -1) * (3.2 + i)
				});
				this._disposables.push(arcGeo, arcMat);
			}
			const expHaloGeo = new three.SphereGeometry(1, 24, 18);
			this.expHaloMat = new three.ShaderMaterial({
				uniforms: {
					uOpacity: { value: 0 },
					uGlow: { value: 1 },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform float uOpacity;
        uniform float uGlow;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndv = max(dot(N, V), 0.0);
          float soft = pow(max(ndv, 0.0001), 3.8);
          vec3 col = mix(uMidColor, uCoreColor, pow(max(ndv, 0.0001), 2.2));
          gl_FragColor = vec4(col, soft * uOpacity * 0.26 * uGlow);
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.FrontSide
			});
			this.expHaloMesh = new three.Mesh(expHaloGeo, this.expHaloMat);
			this.explosionGroup.add(this.expHaloMesh);
			this._disposables.push(expHaloGeo, this.expHaloMat);
		}
		_buildEmbersAndDebris() {
			const rand = this._mulberry32(7712);
			this.emberCount = 180;
			const emberGeo = new three.OctahedronGeometry(.18, 0);
			emberGeo.scale(.6, 2.6, .6);
			this.emberMat = new three.MeshBasicMaterial({
				color: 16752696,
				transparent: true,
				opacity: .92,
				blending: three.AdditiveBlending,
				depthWrite: false
			});
			this.emberMesh = new three.InstancedMesh(emberGeo, this.emberMat, this.emberCount);
			this.emberMesh.frustumCulled = false;
			this.root.add(this.emberMesh);
			this._disposables.push(emberGeo, this.emberMat);
			this.emberData = [];
			const activeEmbers = this.emberMesh.count;
			for (let i = 0; i < activeEmbers; i++) {
				const theta = rand() * Math.PI * 2;
				const elev = .12 + rand() * .85;
				this.emberData.push({
					angle: theta,
					radius: 10.5 + rand() * 5,
					phase: rand(),
					speed: .55 + rand() * 1.1,
					size: .45 + rand() * 1.25,
					blastDir: new three.Vector3(Math.cos(theta) * Math.cos(elev), Math.sin(elev), Math.sin(theta) * Math.cos(elev)).normalize(),
					blastSpeed: 28 + rand() * 44
				});
			}
			this.debrisCount = 64;
			const debrisGeo = this._createSeamlessRockGeo(.65, 6, 5, .48, 14.3);
			this.debrisMat = new three.ShaderMaterial({
				uniforms: {
					uOrigin: { value: new three.Vector3() },
					uMagmaColor: { value: new three.Color(this.config.magmaColor) },
					uMidColor: { value: new three.Color(this.config.midColor) }
				},
				vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform vec3 uOrigin;
        uniform vec3 uMagmaColor;
        uniform vec3 uMidColor;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalW);
          float ndl = dot(N, normalize(vec3(0.3, 0.8, 0.4))) * 0.5 + 0.5;
          float toon = smoothstep(0.32, 0.58, ndl);
          vec3 toCenter = normalize((uOrigin + vec3(0.0, 5.5, 0.0)) - vWorldPos);
          float fireSide = smoothstep(0.25, 0.65, max(dot(N, toCenter), 0.0));
          float coreDist = length(vWorldPos - (uOrigin + vec3(0.0, 9.0, 0.0)));
          float coreBloom = smoothstep(26.0, 7.0, coreDist);
          vec3 rock = mix(vec3(0.07, 0.04, 0.05), vec3(0.24, 0.13, 0.10), toon);
          vec3 glow = mix(uMidColor, uMagmaColor, 0.35) * (fireSide * 0.95 + coreBloom * 1.15);
          gl_FragColor = vec4(rock + glow, 1.0);
        }
      `,
				side: three.FrontSide
			});
			this.debrisMesh = new three.InstancedMesh(debrisGeo, this.debrisMat, this.debrisCount);
			this.debrisMesh.frustumCulled = false;
			this.root.add(this.debrisMesh);
			this._disposables.push(this.debrisMat);
			this.debrisData = [];
			const activeDebris = this.debrisMesh.count;
			for (let i = 0; i < activeDebris; i++) {
				const isImpactChunk = i < 24;
				const theta = (isImpactChunk ? i : i - 24) / (isImpactChunk ? 24 : this.debrisCount - 24) * Math.PI * 2 + (rand() - .5) * .12;
				const elev = isImpactChunk ? .35 + rand() * .65 : .15 + rand() * .85;
				const speed = isImpactChunk ? 14 + rand() * 18 : 26 + rand() * 38;
				this.debrisData.push({
					isImpactChunk,
					dir: new three.Vector3(Math.cos(theta) * Math.cos(elev), Math.sin(elev), Math.sin(theta) * Math.cos(elev)).normalize(),
					speed,
					scale: (isImpactChunk ? .65 : .45) + rand() * 1.3,
					delay: rand() * (isImpactChunk ? .55 : .14),
					spin: new three.Vector3((rand() - .5) * 9, (rand() - .5) * 9, (rand() - .5) * 9),
					spawnR: 8 + rand() * 8,
					theta
				});
			}
		}
		_buildPostBlastHeatSteam() {
			const rand = this._mulberry32(9045);
			this.heatSteamCount = 112;
			const steamGeo = new three.PlaneGeometry(1, 1);
			this.heatSteamLifeAttr = new three.InstancedBufferAttribute(new Float32Array(this.heatSteamCount), 1);
			this.heatSteamSeedAttr = new three.InstancedBufferAttribute(new Float32Array(this.heatSteamCount), 1);
			steamGeo.setAttribute("aLife", this.heatSteamLifeAttr);
			steamGeo.setAttribute("aSeed", this.heatSteamSeedAttr);
			this.heatSteamMat = new three.ShaderMaterial({
				uniforms: {
					uOrigin: { value: new three.Vector3() },
					uCloudTex: { value: this.cloudTex },
					uNoiseTex: { value: this.noiseTex },
					uTime: { value: 0 },
					uIntensity: { value: 0 },
					uCoreColor: { value: new three.Color(this.config.coreColor) },
					uMidColor: { value: new three.Color(this.config.midColor) },
					uDeepColor: { value: new three.Color(this.config.deepColor) },
					uMagmaColor: { value: new three.Color(this.config.magmaColor) }
				},
				vertexShader: `
        uniform float uTime;
        attribute float aLife;
        attribute float aSeed;
        varying vec2 vUv;
        varying float vLife;
        varying float vSeed;
        varying float vRelY;
        uniform vec3 uOrigin;
        void main() {
          vUv = vec2(aSeed > 0.5 ? uv.x : (1.0 - uv.x), uv.y);
          vLife = aLife;
          vSeed = aSeed;
          // Camera-facing organic billowing vapor puff anchored seamlessly from ground up!
          vec3 center = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float sx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
          float sy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

          // Subtle organic rotation & gentle upward heat-wave sway
          float rot = (aSeed - 0.5) * 1.4 + aLife * (aSeed > 0.5 ? 0.55 : -0.55);
          float cs = cos(rot), sn = sin(rot);
          vec2 rp = vec2(position.x * cs - position.y * sn, position.x * sn + position.y * cs);

          vec3 wp = center + camRight * (rp.x * sx) + camUp * (rp.y * sy);
          vRelY = wp.y - uOrigin.y;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        uniform vec3 uOrigin;
        uniform sampler2D uCloudTex;
        uniform sampler2D uNoiseTex;
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        uniform vec3 uDeepColor;
        uniform vec3 uMagmaColor;
        varying vec2 vUv;
        varying float vLife;
        varying float vSeed;
        varying float vRelY;

        void main() {
          if (uIntensity <= 0.005 || vRelY < -0.5) discard;
          // Organic heat-wave UV shimmer distorting the billowing vapor puff (ZERO vertical barcode/aurora streaks!)
          vec2 nUv1 = vUv * 2.1 + vec2(vSeed * 1.7, -uTime * 0.32);
          vec2 nUv2 = vUv * 3.8 - vec2(vSeed * 1.1, uTime * 0.48);
          float n1 = texture2D(uNoiseTex, nUv1).r;
          float n2 = texture2D(uNoiseTex, nUv2).b;
          vec2 warp = vec2(n1 - 0.5, n2 - 0.5) * (0.14 + 0.16 * vLife);

          vec4 cTex = texture2D(uCloudTex, clamp(vUv + warp, 0.0, 1.0));
          float radialSoft = smoothstep(0.06, 0.52, cTex.a + (n1 - 0.5) * 0.24);

          // Smooth emergence right at ground -> billows high -> dissolves via noise texture into air!
          float lifeIn  = smoothstep(0.0, 0.16, vLife);
          float lifeOut = smoothstep(1.0, 0.35, vLife);
          float erode   = smoothstep(vLife * 0.72, vLife * 0.72 + 0.32, n1 * 0.65 + n2 * 0.35 + cTex.r * 0.35);
          float gFade   = smoothstep(-0.4, 2.2, vRelY);

          float alpha = radialSoft * lifeIn * lifeOut * erode * gFade * uIntensity;
          if (alpha < 0.015) discard;

          // Exact meteor-explosion fiery palette: glowing molten orange-gold near ground -> fiery orange-red -> deep crimson volcanic heat haze aloft!
          float heightNorm = clamp(vRelY / 52.0, 0.0, 1.0);
          float heat = clamp((1.0 - heightNorm) * 0.82 + cTex.r * 0.28 + (1.0 - vLife) * 0.22 - 0.14, 0.0, 1.0);

          vec3 emberHaze = mix(vec3(0.16, 0.04, 0.045), uDeepColor * 0.75, 0.55);
          vec3 col = mix(emberHaze, uDeepColor * 1.18, smoothstep(0.06, 0.38, heat));
          col = mix(col, uMidColor * 1.32, smoothstep(0.34, 0.72, heat));
          col = mix(col, mix(uMidColor * 1.28, uCoreColor * 1.18, 0.48), smoothstep(0.70, 0.98, heat));
          col += uMagmaColor * smoothstep(10.0, 0.0, vRelY) * 0.38;

          gl_FragColor = vec4(col, clamp(alpha * 0.56, 0.0, 0.76));
        }
      `,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide
			});
			this.heatSteamMesh = new three.InstancedMesh(steamGeo, this.heatSteamMat, this.heatSteamCount);
			this.heatSteamMesh.frustumCulled = false;
			this.heatSteamMesh.visible = false;
			this.root.add(this.heatSteamMesh);
			this._disposables.push(steamGeo, this.heatSteamMat);
			this.heatSteamData = [];
			for (let i = 0; i < this.heatSteamCount; i++) {
				const f = (i + .5) / this.heatSteamCount;
				const r = 1.5 + Math.sqrt(f) * 60;
				const angle = i * 2.399963 + (rand() - .5) * .16;
				const seed = rand();
				this.heatSteamSeedAttr.array[i] = seed;
				this.heatSteamData.push({
					x: Math.cos(angle) * r,
					z: Math.sin(angle) * r,
					phase: (i / this.heatSteamCount + rand() * .15) % 1,
					speed: .18 + rand() * .14,
					size: (11 + rand() * 10) * (1.22 - f * .35),
					riseHeight: (38 + rand() * 28) * (1.2 - f * .32),
					driftX: (rand() - .5) * 7,
					driftZ: (rand() - .5) * 7,
					seed
				});
			}
			this.heatSteamSeedAttr.needsUpdate = true;
		}
		_buildDynamicLights() {
			this.meteorLight = new three.PointLight(16739112, 0, 175, 1.8);
			this.explosionLight = new three.PointLight(16751426, 0, 150, 2);
			this.explosionLight.position.set(0, 12, 0);
			if (this.config.enableDynamicLights) {
				this.root.add(this.meteorLight);
				this.root.add(this.explosionLight);
			}
		}
		applyConfig() {
			const c = this.config;
			this._colorA.set(c.coreColor);
			this._colorB.set(c.midColor);
			this._colorC.set(c.deepColor);
			this.meteorRockMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.meteorRockMat.uniforms.uMidColor.value.copy(this._colorB);
			this.meteorRockMat.uniforms.uDeepColor.value.copy(this._colorC);
			this.meteorRockMat.uniforms.uMagmaColor.value.set(c.magmaColor);
			this.flameShells.forEach((s) => {
				s.mat.uniforms.uCoreColor.value.copy(this._colorA);
				s.mat.uniforms.uMidColor.value.copy(this._colorB);
				s.mat.uniforms.uDeepColor.value.copy(this._colorC);
				s.mat.uniforms.uFlameInt.value = c.flameIntensity;
				s.mat.uniforms.uGlow.value = c.glowIntensity;
			});
			this.smokeCrownMat.uniforms.uCloudColor.value.set(c.cloudColor);
			this.smokeCrownMat.uniforms.uDeepColor.value.copy(this._colorC);
			this.smokeCrownMat.uniforms.uMidColor.value.copy(this._colorB);
			this.meteorHaloMat.uniforms.uMidColor.value.copy(this._colorB);
			this.meteorHaloMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.meteorHaloMat.uniforms.uGlow.value = c.glowIntensity;
			this.cloudMat.uniforms.uCloudColor.value.set(c.cloudColor);
			this.cloudMat.uniforms.uMidColor.value.copy(this._colorB);
			this.machArcMat.uniforms.uWindColor.value.set(c.windColor);
			this.galeFunnelMat.uniforms.uWindColor.value.set(c.windColor);
			this.windStreakMat.uniforms.uWindColor.value.set(c.windColor);
			this.windStreakMat.uniforms.uMidColor.value.copy(this._colorB);
			this.crackMat.uniforms.uMagmaColor.value.set(c.magmaColor);
			this.crackMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.slabMat.uniforms.uMagmaColor.value.set(c.magmaColor);
			this.slabMat.uniforms.uMidColor.value.copy(this._colorB);
			this.contactFlashMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.contactFlashMat.uniforms.uMidColor.value.copy(this._colorB);
			this.impactDustMat.uniforms.uMidColor.value.copy(this._colorB);
			this.overheatMat.uniforms.uDeepColor.value.copy(this._colorC);
			this.fireballMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.fireballMat.uniforms.uMidColor.value.copy(this._colorB);
			this.fireballMat.uniforms.uDeepColor.value.copy(this._colorC);
			this.fireballMat.uniforms.uGlow.value = c.glowIntensity;
			this.lobeMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.lobeMat.uniforms.uMidColor.value.copy(this._colorB);
			this.lobeMat.uniforms.uDeepColor.value.copy(this._colorC);
			this.plumeMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.plumeMat.uniforms.uMidColor.value.copy(this._colorB);
			this.plumeMat.uniforms.uDeepColor.value.copy(this._colorC);
			this.shockCollarMat.uniforms.uWindColor.value.set(c.windColor);
			this.shockCollarMat.uniforms.uMidColor.value.copy(this._colorB);
			this.shockRingMat.uniforms.uWindColor.value.set(c.windColor);
			this.shockRingMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.shockRingMat.uniforms.uMidColor.value.copy(this._colorB);
			this.wilsonMat.uniforms.uWindColor.value.set(c.windColor);
			this.wilsonMat.uniforms.uMidColor.value.copy(this._colorB);
			this.expHaloMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.expHaloMat.uniforms.uMidColor.value.copy(this._colorB);
			this.expHaloMat.uniforms.uGlow.value = c.glowIntensity;
			this.emberMat.color.copy(this._colorB).lerp(this._colorA, .24);
			this.debrisMat.uniforms.uMagmaColor.value.set(c.magmaColor);
			this.debrisMat.uniforms.uMidColor.value.copy(this._colorB);
			this.heatSteamMat.uniforms.uCoreColor.value.copy(this._colorA);
			this.heatSteamMat.uniforms.uMidColor.value.copy(this._colorB);
			this.heatSteamMat.uniforms.uDeepColor.value.copy(this._colorC);
			this.heatSteamMat.uniforms.uMagmaColor.value.set(c.magmaColor);
			this.meteorLight.color.copy(this._colorB);
			this.explosionLight.color.copy(this._colorA).lerp(this._colorB, .5);
			if (c.enableDynamicLights) {
				if (!this.meteorLight.parent) this.root.add(this.meteorLight);
				if (!this.explosionLight.parent) this.root.add(this.explosionLight);
			} else {
				if (this.meteorLight.parent) this.root.remove(this.meteorLight);
				if (this.explosionLight.parent) this.root.remove(this.explosionLight);
			}
		}
		setQuality(level) {
			this.config.quality = level;
			const qMul = level === "low" ? .5 : level === "medium" ? .75 : 1;
			this._qualityScaleMul = level === "low" ? 1.18 : level === "medium" ? 1.08 : 1;
			this.cloudMesh.count = Math.max(24, Math.floor(this.cloudCount * qMul));
			this.smokeCrownMesh.count = Math.max(18, Math.floor(this.smokePuffCount * qMul));
			this.slabMesh.count = Math.max(18, Math.floor(this.slabCount * qMul));
			this.impactDustMesh.count = Math.max(14, Math.floor(this.dustPuffCount * qMul));
			this.lobeMesh.count = Math.max(28, Math.floor(this.lobeCount * qMul));
			this.emberMesh.count = Math.max(60, Math.floor(this.emberCount * qMul));
			this.debrisMesh.count = Math.max(24, Math.floor(this.debrisCount * qMul));
			this.heatSteamMesh.count = Math.max(28, Math.floor(this.heatSteamCount * qMul));
			this.setTime(this.time);
		}
		setConfig(partial) {
			Object.assign(this.config, partial);
			if (partial.quality) this.setQuality(partial.quality);
			this.applyConfig();
			this.setTime(this.time);
		}
		sortClouds(camera) {
			if (!this.cloudMesh || !this.cloudMesh.visible) return;
			const count = this.cloudMesh.count;
			if (count <= 0) return;
			if (camera) camera.getWorldPosition(this._camPos);
			const cx = this._camPos.x - this._origin.x;
			const cy = this._camPos.y - this._origin.y;
			const cz = this._camPos.z - this._origin.z;
			const px = this._cloudX, py = this._cloudY, pz = this._cloudZ;
			const distSq = this._cloudDistSq, order = this._cloudOrder;
			if (this._lastSortedCloudCount !== count) {
				for (let i = 0; i < count; i++) order[i] = i;
				this._lastSortedCloudCount = count;
			}
			for (let i = 0; i < count; i++) {
				const dx = px[i] - cx, dy = py[i] - cy, dz = pz[i] - cz;
				distSq[i] = dx * dx + dy * dy + dz * dz;
			}
			for (let i = 1; i < count; i++) {
				const key = order[i];
				const kd = distSq[key];
				let j = i - 1;
				while (j >= 0 && distSq[order[j]] < kd) {
					order[j + 1] = order[j];
					j--;
				}
				order[j + 1] = key;
			}
			const matArr = this.cloudMesh.instanceMatrix.array;
			const flipArr = this.cloudFlipAttr.array;
			const sxA = this._cloudSX, syA = this._cloudSY, bf = this._cloudBaseFlip;
			for (let i = 0; i < count; i++) {
				const src = order[i];
				const off = i * 16;
				matArr[off] = sxA[src];
				matArr[off + 1] = 0;
				matArr[off + 2] = 0;
				matArr[off + 3] = 0;
				matArr[off + 4] = 0;
				matArr[off + 5] = syA[src];
				matArr[off + 6] = 0;
				matArr[off + 7] = 0;
				matArr[off + 8] = 0;
				matArr[off + 9] = 0;
				matArr[off + 10] = 1;
				matArr[off + 11] = 0;
				matArr[off + 12] = px[src];
				matArr[off + 13] = py[src];
				matArr[off + 14] = pz[src];
				matArr[off + 15] = 1;
				flipArr[i] = bf[src];
			}
			this.cloudMesh.instanceMatrix.needsUpdate = true;
			this.cloudFlipAttr.needsUpdate = true;
		}
		setTime(t) {
			this.time = this._clamp(t, 0, this.duration);
			const c = this.config;
			const mScale = c.meteorScale;
			this.root.getWorldPosition(this._origin);
			this.lobeMat.uniforms.uOrigin.value.copy(this._origin);
			this.cloudMat.uniforms.uOrigin.value.copy(this._origin);
			this.slabMat.uniforms.uOrigin.value.copy(this._origin);
			this.impactDustMat.uniforms.uOrigin.value.copy(this._origin);
			this.fireballMat.uniforms.uOrigin.value.copy(this._origin);
			this.debrisMat.uniforms.uOrigin.value.copy(this._origin);
			this.heatSteamMat.uniforms.uOrigin.value.copy(this._origin);
			const meteorAppear = this._smoothstep(1.48, 1.66, this.time);
			const exploded = this.time >= 8.52;
			let meteorY = 76;
			if (this.time >= 1.5 && this.time < 5.2) {
				const u = (this.time - 1.5) / 3.7;
				meteorY = this._lerp(56, 11.2 * mScale, Math.pow(u, .82));
			} else if (this.time >= 5.2 && this.time < 7) {
				const u = (this.time - 5.2) / 1.8;
				meteorY = this._lerp(11.2 * mScale, 6.4 * mScale, 1 - Math.pow(1 - u, 2));
			} else if (this.time >= 7 && this.time < 8.55) {
				const u = (this.time - 7) / 1.5;
				meteorY = 6.4 * mScale - u * .4;
			}
			const overheat = this._smoothstep(7, 8.48, this.time);
			const entryHeat = this._smoothstep(1.48, 1.9, this.time) * (1 - this._smoothstep(6, 7.3, this.time) * .92);
			this.meteorGroup.visible = this.time >= 1.46 && !exploded;
			if (this.meteorGroup.visible) {
				const vib = overheat * .18;
				const antic = this._smoothstep(8.25, 8.5, this.time);
				const swell = 1 + overheat * .08 - antic * .14;
				this.meteorGroup.position.set(Math.sin(this.time * 52) * vib, meteorY, Math.cos(this.time * 47) * vib);
				this.meteorGroup.scale.setScalar(mScale * meteorAppear * swell);
				this.meteorGroup.rotation.set(0, 0, 0);
				this.meteorRockMesh.rotation.set(this.time * .06, this.time * .12, .12);
				this.meteorRockMat.uniforms.uTime.value = this.time;
				this.meteorRockMat.uniforms.uOverheat.value = overheat;
				this.meteorRockMat.uniforms.uEntryHeat.value = entryHeat;
				this.meteorRockMat.uniforms.uImpactBounce.value = this._smoothstep(5.15, 5.55, this.time) * (1 - this._smoothstep(6.75, 7.25, this.time));
				const flameOp = this._smoothstep(1.48, 1.75, this.time) * (1 - this._smoothstep(5.35, 6.15, this.time));
				for (let i = 0; i < this.flameShells.length; i++) {
					const s = this.flameShells[i];
					s.mesh.visible = flameOp > .01;
					s.mat.uniforms.uTime.value = this.time;
					s.mat.uniforms.uOpacity.value = flameOp;
				}
				const smokeOp = this._smoothstep(1.48, 1.75, this.time) * (1 - this._smoothstep(8.42, 8.52, this.time));
				const grounded = this._smoothstep(5.2, 6.4, this.time);
				const smokePhase = this.time <= 5.2 ? this.time * .58 : 3.016 + (this.time - 5.2) * .2 + Math.min(this.time - 5.2, 1.2) * .14 * (1 - .5 * Math.min((this.time - 5.2) / 1.2, 1));
				const heightMul = 1 - grounded * .62;
				const spreadMul = 1 - grounded * .38;
				const sizeMul = 1 - grounded * .36;
				this.smokeCrownMesh.visible = smokeOp > .01;
				if (this.smokeCrownMesh.visible) {
					this.smokeCrownMat.uniforms.uTime.value = this.time * (1 - grounded * .45);
					this.smokeCrownMat.uniforms.uDissolve.value = 1 - smokeOp;
					const lifeArr = this.smokeLifeAttr.array;
					const activeSmoke = this.smokeCrownMesh.count;
					for (let i = 0; i < activeSmoke; i++) {
						const d = this.smokePuffData[i];
						const life = (smokePhase + d.phase) % 1;
						lifeArr[i] = life;
						const r = d.rStart * (1 - grounded * .12) + Math.pow(life, .92) * d.rSpread * spreadMul;
						const wobbleX = Math.sin(life * 4.5 + d.seed * 10) * d.wobbleAmp * life;
						const wobbleZ = Math.cos(life * 4 + d.seed * 13) * d.wobbleAmp * life;
						const y = .8 + grounded * 6.8 + life * d.height * heightMul;
						const sc = d.size * sizeMul * (.58 + Math.sin(Math.min(life * 1.6, 1) * Math.PI * .5) * .72) * (1 + life * .45);
						this._dummy.position.set(Math.cos(d.angle) * r + wobbleX, y, Math.sin(d.angle) * r + wobbleZ);
						this._dummy.rotation.set(d.seed * 3.1, d.angle, d.seed * 2.1);
						this._dummy.scale.setScalar(sc);
						this._dummy.updateMatrix();
						this.smokeCrownMesh.setMatrixAt(i, this._dummy.matrix);
					}
					this.smokeCrownMesh.instanceMatrix.needsUpdate = true;
					this.smokeLifeAttr.needsUpdate = true;
				}
				this.meteorHaloMat.uniforms.uOpacity.value = (.3 + overheat * .22) * meteorAppear;
				const machOp = this._smoothstep(1.52, 2, this.time) * (1 - this._smoothstep(5.3, 6.1, this.time)) * this._clamp(c.windIntensity, .4, 2.2);
				this.machArcMat.uniforms.uTime.value = this.time;
				this.machArcMat.uniforms.uOpacity.value = this._clamp(machOp * .95, 0, 1);
				for (let i = 0; i < this.machArcs.length; i++) {
					const a = this.machArcs[i];
					a.mesh.visible = machOp > .01;
					a.mesh.rotation.y = a.baseRotY + Math.sin(this.time * a.spec.speed * .45) * .45;
					const ws = .94 + .08 * c.windIntensity;
					a.mesh.scale.set(ws, 1, ws);
				}
				const coneOp = this._smoothstep(1.48, 1.72, this.time) * (1 - this._smoothstep(5.2, 6, this.time)) * this._clamp(c.windIntensity, .4, 2.2) * .92;
				this.galeFunnelMesh.visible = coneOp > .01;
				if (this.galeFunnelMesh.visible) {
					this.galeFunnelMat.uniforms.uTime.value = this.time;
					this.galeFunnelMat.uniforms.uOpacity.value = this._clamp(coneOp, 0, 1);
				}
			}
			const gatherU = this._smoothstep(0, 1.46, this.time);
			const partLinear = this._clamp((this.time - 1.48) / .42, 0, 1);
			const partU = 1 - Math.pow(1 - partLinear, 4.5) + this._clamp((this.time - 1.48) / 3.8, 0, 1) * .22;
			const blastLinear = this._clamp((this.time - 8.5) / 3.2, 0, 1);
			const blastPush = 1 - Math.pow(1 - blastLinear, 2.2);
			const cloudFade = this._smoothstep(0, .35, this.time) * (1 - this._smoothstep(8.65, 12.05, this.time));
			this.cloudMesh.visible = cloudFade > .01;
			if (this.cloudMesh.visible) {
				this.cloudMat.uniforms.uTime.value = this.time;
				this.cloudMat.uniforms.uMeteorPos.value.set(this._origin.x, this._origin.y + (exploded ? 10 : meteorY), this._origin.z);
				const cloudGlow = exploded ? (1 - this._smoothstep(8.5, 12, this.time)) * 2.4 : this._smoothstep(1.45, 2.1, this.time) * (1.55 + overheat * .8);
				this.cloudMat.uniforms.uMeteorGlow.value = cloudGlow * c.glowIntensity;
				this.cloudMat.uniforms.uPreHeat.value = this._smoothstep(.25, 1.45, this.time) * (1 - this._smoothstep(1.5, 2.2, this.time));
				this.cloudMat.uniforms.uOverheat.value = overheat;
				this.cloudMat.uniforms.uOpacity.value = cloudFade;
				const activeClouds = this.cloudMesh.count;
				for (let i = 0; i < activeClouds; i++) {
					const d = this.cloudData[i];
					let r = this._lerp(d.startR, d.gatheredR, gatherU);
					r = this._lerp(r, d.partedR * (.95 + .2 * mScale), partU);
					r += blastPush * (26 + d.tier * 12);
					const swirl = d.angle + this.time * (.14 + d.spin) + partU * .25;
					const cx = Math.cos(swirl), cz = Math.sin(swirl);
					const frontSide = Math.max(0, cz);
					const corridorLift = partU * frontSide * (d.tier === 2 ? 7 : 20);
					const corridorSpread = partU * frontSide * 13.5;
					const y = d.yBase - gatherU * 2.8 + Math.sin(this.time * .9 + d.phase) * .8 + corridorLift + blastPush * 18;
					const px = cx * (r + corridorSpread), pz = cz * (r + corridorSpread);
					const sMul = (.45 + .55 * gatherU) * (1 + partU * .14);
					const qS = this._qualityScaleMul;
					this._cloudX[i] = px;
					this._cloudY[i] = y;
					this._cloudZ[i] = pz;
					this._cloudSX[i] = d.sx * sMul * qS;
					this._cloudSY[i] = d.sy * sMul * qS;
				}
				this.sortClouds();
			}
			const windActive = this._smoothstep(1.5, 2.2, this.time) * (1 - this._smoothstep(5.4, 6.4, this.time));
			const windBlast = this._smoothstep(8.5, 8.65, this.time) * (1 - this._smoothstep(9.1, 10.5, this.time));
			const streakOp = Math.max(windActive * .92, windBlast * .85) * this._clamp(c.windIntensity, .4, 2.2);
			this.windStreakMesh.visible = streakOp > .01;
			if (this.windStreakMesh.visible) {
				this.windStreakMat.uniforms.uTime.value = this.time;
				this.windStreakMat.uniforms.uOpacity.value = this._clamp(streakOp, 0, 1);
				this.windStreakMesh.scale.setScalar(.85 + .22 * c.windIntensity);
			}
			const crackSpread = this._smoothstep(5.18, 7.05, this.time) * .86 + this._smoothstep(8.5, 9.2, this.time) * .14;
			const crackIntensity = this._smoothstep(5.15, 5.5, this.time) * (1 - this._smoothstep(18.5, 20.5, this.time));
			this.crackMesh.visible = crackIntensity > .005;
			if (this.crackMesh.visible) {
				this.crackMat.uniforms.uTime.value = this.time;
				this.crackMat.uniforms.uSpread.value = crackSpread;
				this.crackMat.uniforms.uIntensity.value = crackIntensity * (1 + overheat * .55);
				this.crackMat.uniforms.uOverheat.value = overheat;
			}
			const cfOp = this._smoothstep(5.15, 5.45, this.time) * (1 - this._smoothstep(6.6, 7.2, this.time));
			this.contactFlashMesh.visible = cfOp > .01;
			if (this.contactFlashMesh.visible) {
				const cfU = this._smoothstep(5.2, 7, this.time);
				this.contactFlashMesh.scale.setScalar((14 + cfU * 15) * mScale);
				this.contactFlashMat.uniforms.uTime.value = this.time;
				this.contactFlashMat.uniforms.uOpacity.value = cfOp * .98;
			}
			const slabsVisible = this.time >= 5.15 && this.time < 15.2;
			this.slabMesh.visible = slabsVisible;
			if (slabsVisible) {
				const expDt = Math.max(0, this.time - 8.5);
				this.slabMat.uniforms.uMagmaGlow.value = .45 + overheat * 1.05 + (expDt > 0 ? Math.max(0, 1 - expDt * .4) : 0);
				const activeSlabs = this.slabMesh.count;
				for (let i = 0; i < activeSlabs; i++) {
					const d = this.slabData[i];
					const impU = this._smoothstep(5.2 + d.delay, 6.75 + d.delay * .5, this.time);
					if (impU <= .001) {
						this._dummy.scale.setScalar(1e-4);
						this._dummy.updateMatrix();
						this.slabMesh.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					let r = d.baseR + impU * 1.8;
					let y = -.35 + impU * d.liftMax;
					let rx = impU * d.tiltMax;
					let rz = 0;
					let ang = d.angle;
					if (expDt > 0) {
						if (Math.sin(ang) > .55 && Math.abs(Math.cos(ang)) < .55) ang += (Math.cos(ang) >= 0 ? -.55 : .55) * Math.min(1, expDt * 2.2);
						r += d.blastSpeed * expDt;
						y += d.blastY * expDt - 7 * expDt * expDt;
						rx += d.spinX * expDt;
						rz += d.spinZ * expDt;
					}
					const sc = y < -2 ? 1e-4 : 1 - this._smoothstep(13.5, 15.2, this.time);
					const sx = Math.cos(ang) * r, sz = Math.sin(ang) * r;
					const baseH = typeof c.getTerrainHeight === "function" ? c.getTerrainHeight(sx + this._origin.x, sz + this._origin.z) - this._origin.y : 0;
					this._dummy.position.set(sx, y + baseH, sz);
					this._dummy.rotation.set(rx, d.yaw, rz);
					this._dummy.scale.set(d.sx * sc, d.sy * sc, d.sz * sc);
					this._dummy.updateMatrix();
					this.slabMesh.setMatrixAt(i, this._dummy.matrix);
				}
				this.slabMesh.instanceMatrix.needsUpdate = true;
			}
			const dustImp = this._smoothstep(5.2, 7.6, this.time);
			const dustExp = this._smoothstep(8.5, 14.8, this.time);
			const dustOp = this._smoothstep(5.15, 5.45, this.time) * (1 - this._smoothstep(7.2, 8.4, this.time)) * .94 + this._smoothstep(8.55, 8.85, this.time) * (1 - this._smoothstep(10.6, 13, this.time)) * .72;
			this.impactDustMesh.visible = dustOp > .01;
			if (this.impactDustMesh.visible) {
				this.impactDustMat.uniforms.uOpacity.value = dustOp;
				const dustR = this.time < 8.5 ? this._lerp(11.5, 27, dustImp) : this._lerp(28, 56, dustExp);
				const puffScale = this.time < 8.5 ? this._lerp(1.9, 3.6, dustImp) : this._lerp(2.8, 4.8, dustExp);
				const activeDust = this.impactDustMesh.count;
				for (let i = 0; i < activeDust; i++) {
					const d = this.dustPuffData[i];
					const ang = d.angle + this.time * .12;
					const dx = Math.cos(ang) * dustR, dz = Math.sin(ang) * dustR;
					const dBaseH = typeof c.getTerrainHeight === "function" ? c.getTerrainHeight(dx + this._origin.x, dz + this._origin.z) - this._origin.y : 0;
					this._dummy.position.set(dx, dBaseH + d.yOff * puffScale * .72, dz);
					this._dummy.rotation.set(this.time * d.spin, ang, 0);
					this._dummy.scale.setScalar(d.scale * puffScale);
					this._dummy.updateMatrix();
					this.impactDustMesh.setMatrixAt(i, this._dummy.matrix);
				}
				this.impactDustMesh.instanceMatrix.needsUpdate = true;
			}
			this.overheatGroup.visible = overheat > .01 && !exploded;
			if (this.overheatGroup.visible) {
				this.overheatMesh.position.set(0, meteorY, 0);
				this.overheatMesh.scale.setScalar(mScale * (.95 + overheat * .18));
				this.overheatMat.uniforms.uTime.value = this.time;
				this.overheatMat.uniforms.uCharge.value = overheat;
				this.chargeRingMat.uniforms.uTime.value = this.time;
				this.chargeRingMat.uniforms.uOpacity.value = overheat * .9;
				for (let idx = 0; idx < this.chargeRings.length; idx++) {
					const ring = this.chargeRings[idx];
					const p = (this.time * 1.65 + idx * .33) % 1;
					ring.scale.setScalar(this._lerp(30, 11, p) * mScale);
					ring.position.y = 1 + idx * 1.6;
				}
				this.suctionMat.uniforms.uTime.value = this.time;
				this.suctionMat.uniforms.uOpacity.value = overheat * .95;
				for (let i = 0; i < this.suctionArcs.length; i++) {
					const a = this.suctionArcs[i];
					const p = (this.time * 1.35 + a.phase) % 1;
					const sc = this._lerp(26, 12.2, p) * mScale;
					a.mesh.position.set(0, meteorY, 0);
					a.mesh.scale.setScalar(sc);
					a.mesh.rotation.set(a.tiltX, this.time * a.speed, a.tiltZ);
				}
			}
			this.explosionGroup.visible = this.time >= 8.5 && this.time < 15.6;
			if (this.explosionGroup.visible) {
				const expT = this.time - 8.5;
				const expP = this._clamp(expT / 7, 0, 1);
				const blastSnap = 1 - Math.pow(1 - Math.min(expT / .85, 1), 3);
				const contGrow = expT * .34;
				const sizeBoost = 1.68;
				const dissolve = this._smoothstep(3.6, 6.95, expT);
				const fbScale = (12 + 14.5 * blastSnap + contGrow * 10.5) * sizeBoost * .78 * mScale;
				this.fireballMesh.position.set(0, 9.5 + blastSnap * 4.5 + expT * 2.8, 0);
				this.fireballMesh.scale.set(fbScale, fbScale * (.94 + expP * .22), fbScale);
				this.fireballMat.uniforms.uTime.value = this.time;
				this.fireballMat.uniforms.uProgress.value = expP;
				this.fireballMat.uniforms.uDissolve.value = dissolve;
				this.expHaloMesh.position.copy(this.fireballMesh.position);
				this.expHaloMesh.scale.setScalar(fbScale * 1.85);
				this.expHaloMat.uniforms.uOpacity.value = (1 - dissolve) * (1.12 - expP * .35);
				this.lobeMat.uniforms.uTime.value = this.time;
				this.lobeMat.uniforms.uProgress.value = expP;
				this.lobeMat.uniforms.uDissolve.value = dissolve;
				const activeLobes = this.lobeMesh.count;
				for (let i = 0; i < activeLobes; i++) {
					const d = this.lobeData[i];
					const r = d.radBase * (.68 + .72 * blastSnap + contGrow * .58) * sizeBoost * mScale;
					const y = d.yBase * (.56 + .62 * blastSnap + contGrow * .5) * sizeBoost * mScale;
					this._dummy.position.set(Math.cos(d.th) * r, y, Math.sin(d.th) * r);
					const sc = d.scale * (.66 + .6 * blastSnap + contGrow * .44) * sizeBoost * mScale * this._qualityScaleMul;
					this._dummy.scale.setScalar(sc);
					this._dummy.rotation.set(expT * .2, d.th, expT * .12);
					this._dummy.updateMatrix();
					this.lobeMesh.setMatrixAt(i, this._dummy.matrix);
				}
				this.lobeMesh.instanceMatrix.needsUpdate = true;
				const plumeIn = this._smoothstep(.05, .3, expT);
				this.plumeMesh.visible = plumeIn > .01 && dissolve < .99;
				const pW = (.95 + blastSnap * .55 + contGrow * .45) * sizeBoost;
				const pH = (.62 + blastSnap * .72 + contGrow * .56) * sizeBoost;
				this.plumeMesh.scale.set(pW, pH, pW);
				this.plumeMat.uniforms.uTime.value = this.time;
				this.plumeMat.uniforms.uOpacity.value = plumeIn;
				this.plumeMat.uniforms.uDissolve.value = dissolve;
				const collarU = this._clamp(expT / 3.4, 0, 1);
				const collarOp = (1 - Math.pow(collarU, 1.35)) * .96;
				this.shockCollarMesh.visible = collarOp > .01;
				const collarR = (18 + 72 * (1 - Math.pow(1 - collarU, 2.8)) + expT * 18) * mScale;
				this.shockCollarMesh.scale.set(collarR, collarR * .74, collarR);
				this.shockCollarMat.uniforms.uTime.value = this.time;
				this.shockCollarMat.uniforms.uOpacity.value = collarOp;
				const ringU = this._clamp(expT / 3.8, 0, 1);
				const ringOp = (1 - Math.pow(ringU, 1.25)) * .98;
				this.shockRingMesh.visible = ringOp > .01;
				this.shockRingMesh.scale.setScalar((20 + 82 * (1 - Math.pow(1 - ringU, 2.4)) + expT * 18) * mScale);
				this.shockRingMat.uniforms.uOpacity.value = ringOp;
				const wilsonOp = this._smoothstep(.08, .32, expT) * (1 - this._smoothstep(3.4, 6.4, expT));
				this.wilsonMesh.visible = wilsonOp > .01;
				this.wilsonMesh.position.set(0, (22 + expT * 5.6) * mScale, 0);
				this.wilsonMesh.scale.setScalar((32 + expT * 10.5) * mScale);
				this.wilsonMat.uniforms.uTime.value = this.time;
				this.wilsonMat.uniforms.uOpacity.value = wilsonOp;
				for (let idx = 0; idx < this.expArcs.length; idx++) {
					const a = this.expArcs[idx];
					const au = this._clamp(expT / (2.6 + idx * .7), 0, 1);
					const aop = (1 - Math.pow(au, 1.2)) * .84;
					a.mesh.visible = aop > .01;
					a.mat.opacity = aop;
					a.mesh.position.y = 4 + idx * 10.5 + expT * (3.2 + idx * 1.5);
					a.mesh.scale.setScalar((22 + au * (74 + idx * 16) + expT * 12) * mScale);
					a.mesh.rotation.set(0, expT * a.speed * .5, 0);
				}
			}
			const inImpactSparks = this.time >= 5.18 && this.time < 7.15;
			const inPostHeatEmbers = this.time >= 15.2;
			const emberVisible = this.time >= 1.5 && this.time < 7.15 || this.time >= 8.5;
			this.emberMesh.visible = emberVisible;
			if (emberVisible) {
				const emberFade = this.time < 5.18 ? this._smoothstep(1.5, 1.8, this.time) : inImpactSparks ? 1 - this._smoothstep(6.65, 7.15, this.time) : inPostHeatEmbers ? this._smoothstep(15.2, 15.9, this.time) * (1 - this._smoothstep(18.5, 20.5, this.time)) * .85 : 1 - this._smoothstep(13.8, 15.3, this.time);
				this.emberMat.opacity = emberFade * .94;
				const activeEmbers = this.emberMesh.count;
				for (let i = 0; i < activeEmbers; i++) {
					const d = this.emberData[i];
					if (this.time < 5.18) {
						const prog = (this.time * d.speed + d.phase) % 1;
						const ang = d.angle + prog * 1.6;
						const r = (d.radius * .92 + prog * 1.8) * mScale;
						this._dummy.position.set(Math.cos(ang) * r, meteorY - 5.5 * mScale + prog * 12, Math.sin(ang) * r);
						this._dummy.rotation.set(.85, -ang, .72);
						const sc = d.size * Math.sin(prog * Math.PI) * .62;
						this._dummy.scale.set(sc, sc * 1.15, sc);
					} else if (inImpactSparks) {
						const prog = ((this.time - 5.18) * (.85 + d.speed * .65) + d.phase) % 1;
						const spd = 18 + d.blastSpeed * .42;
						const r = 10.5 * mScale + spd * prog * .82;
						const py = .6 + (11 + d.blastDir.y * 14) * prog - 9.5 * prog * prog;
						this._dummy.position.set(Math.cos(d.angle) * r, Math.max(.15, py), Math.sin(d.angle) * r);
						this._vecA.set(Math.cos(d.angle) * spd * .82, 11 + d.blastDir.y * 14 - 19 * prog, Math.sin(d.angle) * spd * .82).normalize();
						this._quat.setFromUnitVectors(this._up, this._vecA);
						this._dummy.quaternion.copy(this._quat);
						const sc = d.size * Math.sin(prog * Math.PI) * .95;
						this._dummy.scale.set(sc, sc * 2.2, sc);
					} else if (inPostHeatEmbers) {
						const prog = ((this.time - 15.2) * (.22 + d.speed * .14) + d.phase) % 1;
						const r = 4 + i / activeEmbers * 58;
						const ang = d.angle + Math.sin(this.time * .8 + i) * .12;
						const ex = Math.cos(ang) * r, ez = Math.sin(ang) * r;
						const eBaseH = typeof c.getTerrainHeight === "function" ? c.getTerrainHeight(ex + this._origin.x, ez + this._origin.z) - this._origin.y : 0;
						this._dummy.position.set(ex, eBaseH + .5 + prog * 54, ez);
						this._dummy.rotation.set(0, ang, 0);
						const sc = d.size * Math.sin(prog * Math.PI) * .72;
						this._dummy.scale.set(sc, sc * 1.4, sc);
					} else {
						const expT = this.time - 8.5;
						const p = d.blastSpeed * expT;
						this._dummy.position.set(d.blastDir.x * p, Math.max(.1, 6 + d.blastDir.y * p - 4.25 * expT * expT), d.blastDir.z * p);
						this._vecA.set(d.blastDir.x * d.blastSpeed, d.blastDir.y * d.blastSpeed - 8.5 * expT, d.blastDir.z * d.blastSpeed).normalize();
						this._quat.setFromUnitVectors(this._up, this._vecA);
						this._dummy.quaternion.copy(this._quat);
						const sc = d.size * (1 - this._smoothstep(3.8, 6.8, expT));
						this._dummy.scale.set(sc, sc * 2, sc);
					}
					this._dummy.updateMatrix();
					this.emberMesh.setMatrixAt(i, this._dummy.matrix);
				}
				this.emberMesh.instanceMatrix.needsUpdate = true;
			}
			const debrisVisible = this.time >= 5.2;
			this.debrisMesh.visible = debrisVisible;
			if (debrisVisible) {
				const g = 18;
				const activeDebris = this.debrisMesh.count;
				for (let i = 0; i < activeDebris; i++) {
					const d = this.debrisData[i];
					const t0 = d.isImpactChunk ? 5.22 + d.delay : 8.5 + d.delay;
					const dt = this.time - t0;
					if (dt <= 0) {
						this._dummy.scale.setScalar(1e-4);
						this._dummy.updateMatrix();
						this.debrisMesh.setMatrixAt(i, this._dummy.matrix);
						continue;
					}
					const x = Math.cos(d.theta) * d.spawnR + d.dir.x * d.speed * dt;
					const y = 1.2 + d.dir.y * d.speed * dt - .5 * g * dt * dt;
					const z = Math.sin(d.theta) * d.spawnR + d.dir.z * d.speed * dt;
					const lifeFade = 1 - this._smoothstep(4.2, 6.2, dt);
					if (y < -1.5 || lifeFade <= .01) this._dummy.scale.setScalar(1e-4);
					else {
						this._dummy.position.set(x, y, z);
						this._dummy.rotation.set(d.spin.x * dt, d.spin.y * dt, d.spin.z * dt);
						this._dummy.scale.setScalar(d.scale * lifeFade);
					}
					this._dummy.updateMatrix();
					this.debrisMesh.setMatrixAt(i, this._dummy.matrix);
				}
				this.debrisMesh.instanceMatrix.needsUpdate = true;
			}
			const heatInt = this._smoothstep(12.4, 14.8, this.time) * (1 - this._smoothstep(18.5, 20.5, this.time));
			this.heatSteamMesh.visible = heatInt > .005;
			if (this.heatSteamMesh.visible) {
				this.heatSteamMat.uniforms.uTime.value = this.time;
				this.heatSteamMat.uniforms.uIntensity.value = heatInt;
				const activeSteam = this.heatSteamMesh.count;
				const lifeArr = this.heatSteamLifeAttr.array;
				const qS = this._qualityScaleMul;
				const fadeShrink = 1 - this._smoothstep(18.5, 20.5, this.time) * .25;
				for (let i = 0; i < activeSteam; i++) {
					const d = this.heatSteamData[i];
					const life = (this.time * d.speed + d.phase) % 1;
					lifeArr[i] = life;
					const px = d.x + d.driftX * life + Math.sin(this.time * .9 + d.seed * 12) * 1.4 * life;
					const pz = d.z + d.driftZ * life + Math.cos(this.time * .8 + d.seed * 15) * 1.4 * life;
					const wy = (typeof c.getTerrainHeight === "function" ? c.getTerrainHeight(px + this._origin.x, pz + this._origin.z) - this._origin.y : 0) + 1.5 + Math.pow(life, .9) * d.riseHeight;
					const wSc = d.size * (.62 + life * .88) * qS * fadeShrink;
					const hSc = d.size * (.72 + life * 1.05) * qS * fadeShrink;
					this._dummy.position.set(px, wy, pz);
					this._dummy.rotation.set(0, 0, 0);
					this._dummy.scale.set(wSc, hSc, 1);
					this._dummy.updateMatrix();
					this.heatSteamMesh.setMatrixAt(i, this._dummy.matrix);
				}
				this.heatSteamMesh.instanceMatrix.needsUpdate = true;
				this.heatSteamLifeAttr.needsUpdate = true;
			}
			if (c.enableDynamicLights) {
				if (!exploded) {
					this.meteorLight.position.set(0, Math.max(4.5, meteorY - 4), 0);
					this.meteorLight.intensity = this._smoothstep(1.45, 2, this.time) * (2.2 + overheat * 1.1) * c.glowIntensity;
					this.explosionLight.intensity = 0;
				} else {
					const expT = this.time - 8.5;
					this.meteorLight.intensity = 0;
					const postGlow = this._smoothstep(14.5, 15.5, this.time) * (1 - this._smoothstep(18.5, 20.5, this.time)) * 1.4;
					this.explosionLight.intensity = (Math.max(0, 6.4 * Math.exp(-expT * .42)) + postGlow) * c.glowIntensity;
				}
			}
		}
		dispose() {
			this.scene.remove(this.root);
			const instMeshes = [
				this.cloudMesh,
				this.smokeCrownMesh,
				this.slabMesh,
				this.impactDustMesh,
				this.lobeMesh,
				this.emberMesh,
				this.debrisMesh,
				this.heatSteamMesh
			];
			for (let i = 0; i < instMeshes.length; i++) if (instMeshes[i] && typeof instMeshes[i].dispose === "function") instMeshes[i].dispose();
			for (let i = 0; i < this._disposables.length; i++) {
				const d = this._disposables[i];
				if (d && typeof d.dispose === "function") d.dispose();
			}
			this._disposables.length = 0;
			if (DoomsdayMeteorVFX._texCache) {
				DoomsdayMeteorVFX._texCache.refs--;
				if (DoomsdayMeteorVFX._texCache.refs <= 0) {
					DoomsdayMeteorVFX._texCache.noiseTex.dispose();
					DoomsdayMeteorVFX._texCache.cloudTex.dispose();
					DoomsdayMeteorVFX._texCache = null;
				}
			}
		}
	};
	function normalizeDoomsdayMeteorOptions(options = {}) {
		return {
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1)
		};
	}
	function createDoomsdayMeteorEffect(spec, options = {}) {
		const { duration, color } = DOOMSDAY_METEOR;
		const lifecycle = {
			start: 1.5,
			end: 5,
			...spec.lifecycle
		};
		const group = new three.Group();
		group.name = spec.id;
		let settings = normalize(options), elapsed = 0, cast = null, disposed = false;
		function normalize(values) {
			return {
				color,
				density: 1,
				detail: 1,
				...normalizeDoomsdayMeteorOptions(values)
			};
		}
		group.scale.setScalar(settings.size);
		function seek(seconds) {
			if (disposed || !Number.isFinite(seconds)) return;
			elapsed = three.MathUtils.clamp(seconds, 0, duration);
			group.visible = elapsed < duration;
			if (elapsed > 0 && elapsed < duration) cast ??= new DoomsdayMeteorVFX(group);
			if (elapsed < duration) cast?.setTime(elapsed);
		}
		return {
			group,
			lifecycle,
			duration,
			maxParticles: DOOMSDAY_METEOR.maxParticles,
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
			update(dt) {
				if (!this.finished && Number.isFinite(dt) && dt > 0) seek(elapsed + dt * settings.speed);
			},
			reset() {
				seek(0);
			},
			setOptions(partial = {}) {
				if (disposed) return;
				settings = normalize({
					...settings,
					...partial
				});
				group.scale.setScalar(settings.size);
				if (elapsed < duration) cast?.setTime(elapsed);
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
exports.DOOMSDAY_METEOR = DOOMSDAY_METEOR;
exports.createDoomsdayMeteorEffect = createDoomsdayMeteorEffect;
exports.normalizeDoomsdayMeteorOptions = normalizeDoomsdayMeteorOptions;
return exports;
}
