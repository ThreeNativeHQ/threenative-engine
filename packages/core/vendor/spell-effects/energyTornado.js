// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/energyTornado.js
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

//#region src/effects/energy-tornado-runtime.js
/**
	* 能量龍捲 (Energy Tornado · V6 Web-Game Ultra-Performance Cinema Edition)
	* Pure standalone Three.js ES module (zero external dependencies beyond `three`).
	*
	* 23 Genuinely Distinct Cinematic Boss VFX Layers (15-16 Draw Calls, ~15.3k Triangles,
	* 0 Per-Frame Dynamic Buffer Uploads, 100% GPU Instanced Particles, Shared Ref-Counted Pool):
	*   - ZERO Rubber Deformation / ZERO Bounce Startup: Full sculpted Boss-scale geometry stays locked
	*     in place while a shredded 3-arm helical liquid-plasma wavefront spirals smoothly across the
	*     full 0.00s -> 0.50s startup span alongside broken asymmetric cyclone detonation arcs!
	*   - WebGL1 + WebGL2 + Mobile GPU Ultra-Compatibility:
	*     * Shared 128x128 POT RGBA seamless periodic multi-octave FBM DataTexture replaces all
	*       procedural fragment hash/FBM loops -> ~5x lower fragment ALU & 100% immune to mobile
	*       mediump float16 hash banding artifacts.
	*     * 100% GPU Vertex-Shader instanced particles across all 5 particle systems (aura halos,
	*       curved comet sparks, 3D obsidian debris shards, 4-point star motes, ground wake plumes) ->
	*       0 CPU particle loops & 0 bytes/frame dynamic GPU buffer uploads.
	*     * Shared ref-counted static geometry & texture pool across multi-instance spawns (0 duplicate
	*       VRAM buffers across simultaneous Boss tornadoes; clean zero-leak `dispose()`).
	*     * True frustum culling (`frustumCulled: true`), phase visibility auto-culling, <= 6 vertex
	*       attributes per shader (WebGL1 MAX_VERTEX_ATTRIBS safe), Uint16 indices, strict ascending
	*       GLSL ES 1.00 smoothstep, optional `quality: 'auto'` & `detectRecommendedQuality(renderer)`.
	*   - 100% Boss Combat API (`startupDuration`, controllable `sustainDuration` / `holdSustain` + `release()`,
	*     `dissolveDuration`, `damageStartDelay`, `hitInterval`, `hitRadius`, `pullRadius`, `containsPoint()`,
	*     `getPullForce()`, `setTargetPosition()`, `setVelocity()`, `onHitTick`, `getLightIntensity()`,
	*     complete `prewarm()`, clean `dispose()`).
	*   - Zero unshared-vertex polyhedra, zero inside-out shells, zero Impact Frame, calibrated Level-2 glow,
	*     zero per-frame JS GC allocations.
	*/
	const ENERGY_TORNADO_DEFAULTS = Object.freeze({
		size: 1,
		speed: 1,
		startupDuration: .5,
		sustainDuration: 5,
		dissolveDuration: 1,
		holdSustain: false,
		funnelWidth: 1.4,
		spinSpeed: 1,
		swayAmount: 1.5,
		intensity: 1.18,
		inkContrast: 1.28,
		glowIntensity: 1,
		density: 1,
		hitRadius: 2.85,
		pullRadius: 4.75,
		hitHeight: 6.75,
		damageStartDelay: .22,
		damageEndOffset: .18,
		hitInterval: .5,
		moveSpeed: 0,
		leanResponse: 1,
		colorCore: "#f4feff",
		colorPrimary: "#24ddff",
		colorMid: "#1258ff",
		colorInk: "#060c20",
		colorAccent: "#7c68ff",
		quality: "high",
		frustumCulled: true,
		seed: 48271
	});
	const ENERGY_TORNADO_MAX_PARTICLES = 446;
	const ENERGY_TORNADO = Object.freeze({
		duration: Number((ENERGY_TORNADO_DEFAULTS.startupDuration + ENERGY_TORNADO_DEFAULTS.sustainDuration + ENERGY_TORNADO_DEFAULTS.dissolveDuration).toFixed(3)),
		start: ENERGY_TORNADO_DEFAULTS.startupDuration,
		sustain: ENERGY_TORNADO_DEFAULTS.sustainDuration,
		end: ENERGY_TORNADO_DEFAULTS.dissolveDuration,
		color: ENERGY_TORNADO_DEFAULTS.colorPrimary,
		seed: ENERGY_TORNADO_DEFAULTS.seed,
		maxParticles: 446
	});
	const ENERGY_TORNADO_DURATION = ENERGY_TORNADO.duration;
	const ENERGY_TORNADO_LAYERS = Object.freeze([
		"coreFunnelColumn",
		"incandescentCoreSlash",
		"innerPlasmaSpine",
		"volumetricCrownClouds",
		"outerWindMistSheath",
		"brightWindRibbons",
		"outerVortexScytheArcs",
		"tiltedMachShearRings",
		"darkInkStormFins",
		"stemLightningCoils",
		"canopyLightningArcs",
		"groundPolarMaelstrom",
		"groundSpiralCrescents",
		"groundFractureCracks",
		"groundDualShockwaveRings",
		"groundSuctionStreams",
		"groundFoamSprayArcs",
		"outerCobaltAuraHalo",
		"risingWindCutRings",
		"cometEnergySparks",
		"swirlingDebrisChips",
		"floatingStarMotes",
		"groundWakeDustTrails"
	]);
	const QUALITY_PROFILES = Object.freeze({
		high: {
			radialSegs: 40,
			heightSegs: 28,
			slashRadialSegs: 24,
			slashHeightSegs: 16,
			sheathRadialSegs: 22,
			sheathHeightSegs: 14,
			cloudRadSegs: 32,
			cloudTubeSegs: 10,
			ribbonSegs: 28,
			scytheSegs: 42,
			machSegs: 60,
			inkFinSegs: 34,
			boltSegs: 18,
			cometSegs: 3,
			groundSegs: 18,
			suctionSegs: 14,
			cometCount: 128,
			debrisCount: 144,
			moteCount: 120,
			wakeCount: 40,
			auraCount: 14,
			auraBoost: 1.62
		},
		medium: {
			radialSegs: 32,
			heightSegs: 22,
			slashRadialSegs: 20,
			slashHeightSegs: 14,
			sheathRadialSegs: 18,
			sheathHeightSegs: 12,
			cloudRadSegs: 26,
			cloudTubeSegs: 8,
			ribbonSegs: 20,
			scytheSegs: 32,
			machSegs: 44,
			inkFinSegs: 26,
			boltSegs: 14,
			cometSegs: 3,
			groundSegs: 14,
			suctionSegs: 12,
			cometCount: 84,
			debrisCount: 92,
			moteCount: 78,
			wakeCount: 26,
			auraCount: 14,
			auraBoost: 1.72
		},
		low: {
			radialSegs: 24,
			heightSegs: 16,
			slashRadialSegs: 16,
			slashHeightSegs: 10,
			sheathRadialSegs: 14,
			sheathHeightSegs: 10,
			cloudRadSegs: 20,
			cloudTubeSegs: 6,
			ribbonSegs: 16,
			scytheSegs: 24,
			machSegs: 34,
			inkFinSegs: 20,
			boltSegs: 12,
			cometSegs: 2,
			groundSegs: 12,
			suctionSegs: 10,
			cometCount: 52,
			debrisCount: 56,
			moteCount: 48,
			wakeCount: 16,
			auraCount: 10,
			auraBoost: 2.05
		}
	});
	const BASE_HEIGHT = 6.75;
	const TWO_PI = Math.PI * 2;
	const BODY_BOUNDING_RADIUS = 12.2;
	const GROUND_BOUNDING_RADIUS = 8.6;
	function clamp(v, lo, hi) {
		return v < lo ? lo : v > hi ? hi : v;
	}
	function finiteRange(v, lo, hi, fallback) {
		const n = Number(v);
		return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
	}
	function safeHexColor(v, fallback) {
		return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : fallback;
	}
	function smoothstep(edge0, edge1, x) {
		if (edge0 === edge1) return x < edge0 ? 0 : 1;
		const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
		return t * t * (3 - 2 * t);
	}
	function mixScalar(a, b, t) {
		return a + (b - a) * t;
	}
	function seededRand(seed) {
		let s = (Math.floor(seed) || 1) >>> 0;
		return () => {
			s = s + 1831565813 >>> 0;
			let t = Math.imul(s ^ s >>> 15, 1 | s);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	/**
	* Web-Game Adaptive Quality Helper: inspects WebGL capabilities & platform heuristics
	* when a game opts into `quality: 'auto'`.
	*/
	function detectRecommendedQuality(renderer = null) {
		try {
			const nav = typeof navigator !== "undefined" ? navigator : null;
			const ua = nav && typeof nav.userAgent === "string" ? nav.userAgent : "";
			const isMobile = /Android|iPhone|iPad|iPod|Mobile|webOS/i.test(ua);
			const cores = nav && Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : 8;
			const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1;
			if (renderer && typeof renderer.getContext === "function") {
				const gl = renderer.getContext();
				if (gl) {
					const isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
					const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
					const dbg = gl.getExtension("WEBGL_debug_renderer_info");
					const gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
					if (!isWebGL2 || maxTex <= 4096 || /SwiftShader|llvmpipe|Mali-4|Adreno\s*\(TM\)\s*[345]/i.test(gpuName)) return "low";
					if (isMobile || /Intel\(R\)\s*(UHD|HD)|Mali-G|Adreno/i.test(gpuName)) return dpr >= 2.5 ? "low" : "medium";
				}
			}
			if (isMobile) return cores <= 4 ? "low" : "medium";
			if (cores <= 4) return "medium";
		} catch {}
		return "high";
	}
	function normalizeEnergyTornadoOptions(options = {}, renderer = null) {
		const o = options && typeof options === "object" ? options : {};
		let quality = "high";
		if (o.quality === "low" || o.quality === "medium" || o.quality === "high") quality = o.quality;
		else if (o.quality === "auto") quality = detectRecommendedQuality(renderer);
		return {
			size: finiteRange(o.size, .3, 2.5, ENERGY_TORNADO_DEFAULTS.size),
			speed: finiteRange(o.speed, .2, 2.5, ENERGY_TORNADO_DEFAULTS.speed),
			startupDuration: finiteRange(o.startupDuration, .15, 1.5, ENERGY_TORNADO_DEFAULTS.startupDuration),
			sustainDuration: finiteRange(o.sustainDuration, .5, 20, ENERGY_TORNADO_DEFAULTS.sustainDuration),
			dissolveDuration: finiteRange(o.dissolveDuration, .3, 3, ENERGY_TORNADO_DEFAULTS.dissolveDuration),
			holdSustain: Boolean(o.holdSustain),
			funnelWidth: finiteRange(o.funnelWidth, .55, 3.5, ENERGY_TORNADO_DEFAULTS.funnelWidth),
			spinSpeed: finiteRange(o.spinSpeed, .25, 2.5, ENERGY_TORNADO_DEFAULTS.spinSpeed),
			swayAmount: finiteRange(o.swayAmount, 0, 4.5, ENERGY_TORNADO_DEFAULTS.swayAmount),
			intensity: finiteRange(o.intensity, .45, 1.85, ENERGY_TORNADO_DEFAULTS.intensity),
			inkContrast: finiteRange(o.inkContrast, 0, 1.85, ENERGY_TORNADO_DEFAULTS.inkContrast),
			glowIntensity: finiteRange(o.glowIntensity, 0, 2, ENERGY_TORNADO_DEFAULTS.glowIntensity),
			density: finiteRange(o.density, .2, 1, ENERGY_TORNADO_DEFAULTS.density),
			hitRadius: finiteRange(o.hitRadius, .8, 6, ENERGY_TORNADO_DEFAULTS.hitRadius),
			pullRadius: finiteRange(o.pullRadius, 1.2, 9.5, ENERGY_TORNADO_DEFAULTS.pullRadius),
			hitHeight: finiteRange(o.hitHeight, 2.5, 14, ENERGY_TORNADO_DEFAULTS.hitHeight),
			damageStartDelay: finiteRange(o.damageStartDelay, 0, 1.2, ENERGY_TORNADO_DEFAULTS.damageStartDelay),
			damageEndOffset: finiteRange(o.damageEndOffset, 0, 1.5, ENERGY_TORNADO_DEFAULTS.damageEndOffset),
			hitInterval: finiteRange(o.hitInterval, .1, 2.5, ENERGY_TORNADO_DEFAULTS.hitInterval),
			moveSpeed: finiteRange(o.moveSpeed, 0, 12, ENERGY_TORNADO_DEFAULTS.moveSpeed),
			leanResponse: finiteRange(o.leanResponse, 0, 2, ENERGY_TORNADO_DEFAULTS.leanResponse),
			colorCore: safeHexColor(o.colorCore, ENERGY_TORNADO_DEFAULTS.colorCore),
			colorPrimary: safeHexColor(o.colorPrimary ?? o.color, ENERGY_TORNADO_DEFAULTS.colorPrimary),
			colorMid: safeHexColor(o.colorMid, ENERGY_TORNADO_DEFAULTS.colorMid),
			colorInk: safeHexColor(o.colorInk, ENERGY_TORNADO_DEFAULTS.colorInk),
			colorAccent: safeHexColor(o.colorAccent, ENERGY_TORNADO_DEFAULTS.colorAccent),
			quality,
			frustumCulled: o.frustumCulled === void 0 ? ENERGY_TORNADO_DEFAULTS.frustumCulled : Boolean(o.frustumCulled),
			seed: Number.isFinite(Number(o.seed)) ? Math.floor(Number(o.seed)) : ENERGY_TORNADO_DEFAULTS.seed
		};
	}
	function evalFunnelRadius(h, funnelWidth = 1) {
		const hc = clamp(h, 0, 1);
		const rootFlare = .26 * Math.exp(-hc * 7.2);
		const lowerBody = .66 + .16 * Math.sin(hc * Math.PI);
		const waistPinch = -.14 * Math.exp(-Math.pow((hc - .36) / .17, 2));
		const upperFlare = 2 * Math.pow(Math.max(0, (hc - .24) / .76), 1.34);
		const crownRoll = -.34 * Math.pow(Math.max(0, (hc - .72) / .28), 1.55);
		return Math.max(.45, (rootFlare + lowerBody + waistPinch + upperFlare + crownRoll) * funnelWidth);
	}
	function ihash21(ix, iy, seed) {
		let n = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041);
		n = Math.imul(n ^ n >>> 13, 1274126177);
		return ((n ^ n >>> 16) >>> 0) / 4294967296;
	}
	function periodicFbm2D(u, v, basePeriod, seed) {
		let sum = 0;
		let amp = .52;
		let p = basePeriod;
		for (let oct = 0; oct < 3; oct++) {
			const x = (u + oct * .3713) * p;
			const y = (v + oct * .6187) * p;
			const ix0 = Math.floor(x);
			const iy0 = Math.floor(y);
			const fx = x - ix0;
			const fy = y - iy0;
			const ux = fx * fx * (3 - 2 * fx);
			const uy = fy * fy * (3 - 2 * fy);
			const x0 = (ix0 % p + p) % p;
			const x1 = (x0 + 1) % p;
			const y0 = (iy0 % p + p) % p;
			const y1 = (y0 + 1) % p;
			const s = seed + oct * 97;
			const a = ihash21(x0, y0, s);
			const b = ihash21(x1, y0, s);
			const c = ihash21(x0, y1, s);
			const d = ihash21(x1, y1, s);
			const val = (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
			sum += amp * val;
			p *= 2;
			amp *= .5;
		}
		return clamp((sum - .455) * 1.08 + .44, 0, 1);
	}
	let cachedNoisePixels = null;
	function buildSeamlessPeriodicNoiseTexture() {
		const size = 128;
		if (!cachedNoisePixels) {
			const data = /* @__PURE__ */ new Uint8Array(65536);
			const inv = 1 / size;
			let idx = 0;
			for (let y = 0; y < size; y++) {
				const v = y * inv;
				for (let x = 0; x < size; x++) {
					const u = x * inv;
					data[idx++] = Math.round(periodicFbm2D(u, v, 3, 17) * 255);
					data[idx++] = Math.round(periodicFbm2D(u, v, 5, 131) * 255);
					data[idx++] = Math.round(periodicFbm2D(u, v, 4, 293) * 255);
					data[idx++] = Math.round(periodicFbm2D(u, v, 6, 467) * 255);
				}
			}
			cachedNoisePixels = data;
		}
		const tex = new three.DataTexture(cachedNoisePixels, size, size, three.RGBAFormat, three.UnsignedByteType);
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.magFilter = three.LinearFilter;
		tex.minFilter = three.LinearFilter;
		tex.generateMipmaps = false;
		tex.needsUpdate = true;
		return tex;
	}
	const GLSL_SPINE_COMMON = `
float evalFunnelRadius(float h, float widthScale) {
  float hc = clamp(h, 0.0, 1.0);
  float rootFlare = 0.26 * exp(-hc * 7.2);
  float lowerBody = 0.66 + 0.16 * sin(hc * 3.14159265);
  float waistPinch = -0.14 * exp(-pow((hc - 0.36) / 0.17, 2.0));
  float upperFlare = 2.00 * pow(max(0.0, (hc - 0.24) / 0.76), 1.34);
  float crownRoll = -0.34 * pow(max(0.0, (hc - 0.72) / 0.28), 1.55);
  return max(0.45, (rootFlare + lowerBody + waistPinch + upperFlare + crownRoll) * widthScale);
}

vec2 evalSpineXZ(float h, float vTime, float swayAmp, vec2 leanXZ) {
  float hc = clamp(h, 0.0, 1.0);
  float t = vTime * 1.48;
  float sCurveA = sin(hc * 4.5238934 - 0.44) * 0.58 * pow(hc + 0.0001, 0.70);
  float sCurveB = sin(hc * 6.7858401 + 0.92) * 0.20 * hc;
  float cx = cos(t) * sCurveA - sin(t * 0.78) * sCurveB;
  float cz = sin(t) * sCurveA + cos(t * 0.78) * sCurveB;
  float dragCurve = pow(hc + 0.0001, 1.42);
  return vec2(cx, cz) * swayAmp + leanXZ * dragCurve;
}
`;
	const GLSL_NOISE_TEX = `
uniform sampler2D uNoiseTex;

float fbmP3(vec2 p) { return texture2D(uNoiseTex, p * 0.33333334).r; }
float fbmP4(vec2 p) { return texture2D(uNoiseTex, p * 0.25).b; }
float fbmP5(vec2 p) { return texture2D(uNoiseTex, p * 0.20).g; }
float fbmP6(vec2 p) { return texture2D(uNoiseTex, p * 0.16666667).a; }
float fbmTex(vec2 p) { return texture2D(uNoiseTex, p * 0.25).b; }
float fbmTexAlt(vec2 p) { return texture2D(uNoiseTex, p * 0.16666667 + vec2(0.37, 0.19)).a; }
`;
	const GLSL_VERT_HASH = `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
`;
	function setGenerousBounds(geo, radius = BODY_BOUNDING_RADIUS, centerY = BASE_HEIGHT * .5) {
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, centerY, 0), radius);
		return geo;
	}
	function buildWeldedFunnelGeometry(radialSegs, heightSegs, hMin = 0, hMax = 1, shellId = 0) {
		const cols = radialSegs + 1;
		const rows = heightSegs + 1;
		const vertCount = cols * rows;
		const positions = new Float32Array(vertCount * 3);
		const normals = new Float32Array(vertCount * 3);
		const uvs = new Float32Array(vertCount * 2);
		const aShellId = new Float32Array(vertCount);
		const indices = new Uint16Array(radialSegs * heightSegs * 6);
		let vi = 0;
		for (let j = 0; j < rows; j++) {
			const vf = j / heightSegs;
			const h = hMin + (hMax - hMin) * vf;
			for (let i = 0; i < cols; i++) {
				const uf = i / radialSegs;
				const theta = uf * TWO_PI;
				const c = Math.cos(theta);
				const s = Math.sin(theta);
				positions[vi * 3] = c;
				positions[vi * 3 + 1] = h;
				positions[vi * 3 + 2] = s;
				normals[vi * 3] = c;
				normals[vi * 3 + 1] = 0;
				normals[vi * 3 + 2] = s;
				uvs[vi * 2] = uf;
				uvs[vi * 2 + 1] = vf;
				aShellId[vi] = shellId;
				vi++;
			}
		}
		let ii = 0;
		for (let j = 0; j < heightSegs; j++) for (let i = 0; i < radialSegs; i++) {
			const v00 = j * cols + i;
			const v10 = v00 + 1;
			const v01 = (j + 1) * cols + i;
			const v11 = v01 + 1;
			indices[ii++] = v00;
			indices[ii++] = v01;
			indices[ii++] = v10;
			indices[ii++] = v10;
			indices[ii++] = v01;
			indices[ii++] = v11;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aShellId", new three.BufferAttribute(aShellId, 1));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return setGenerousBounds(geo);
	}
	function mergeTwoShellGeometries(g0, g1) {
		const n0 = g0.attributes.position.count;
		const totalV = n0 + g1.attributes.position.count;
		const pos = new Float32Array(totalV * 3);
		pos.set(g0.attributes.position.array, 0);
		pos.set(g1.attributes.position.array, n0 * 3);
		const norm = new Float32Array(totalV * 3);
		norm.set(g0.attributes.normal.array, 0);
		norm.set(g1.attributes.normal.array, n0 * 3);
		const uv = new Float32Array(totalV * 2);
		uv.set(g0.attributes.uv.array, 0);
		uv.set(g1.attributes.uv.array, n0 * 2);
		const sid = new Float32Array(totalV);
		sid.set(g0.attributes.aShellId.array, 0);
		sid.set(g1.attributes.aShellId.array, n0);
		const idx0 = g0.index.array;
		const idx1 = g1.index.array;
		const idx = new Uint16Array(idx0.length + idx1.length);
		idx.set(idx0, 0);
		for (let i = 0; i < idx1.length; i++) idx[idx0.length + i] = idx1[i] + n0;
		g0.dispose();
		g1.dispose();
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(pos, 3));
		geo.setAttribute("normal", new three.BufferAttribute(norm, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
		geo.setAttribute("aShellId", new three.BufferAttribute(sid, 1));
		geo.setIndex(new three.BufferAttribute(idx, 1));
		return setGenerousBounds(geo);
	}
	function buildCombinedFrontAndSheathGeometry(coreRad, coreH, sheathRad, sheathH) {
		return mergeTwoShellGeometries(buildWeldedFunnelGeometry(coreRad, coreH, 0, 1, 0), buildWeldedFunnelGeometry(sheathRad, sheathH, .04, .94, 1));
	}
	/**
	* Merges incandescentCoreSlash (aShellId=0) + strictly convex volumetricCrownClouds (aShellId=1)
	* into a single FrontSide AdditiveBlending draw call with ZERO sorting changes!
	*/
	function buildCombinedFrontAdditiveGeometry(slashRad, slashH, cloudRad, cloudH) {
		return mergeTwoShellGeometries(buildWeldedFunnelGeometry(slashRad, slashH, .02, .95, 0), buildWeldedFunnelGeometry(cloudRad, cloudH, .66, .99, 1));
	}
	function buildBatchedRibbonGeometry(ribbonConfigs, segsPerRibbon) {
		const count = ribbonConfigs.length;
		let totalVerts = 0;
		let totalIndices = 0;
		for (let r = 0; r < count; r++) {
			const segs = ribbonConfigs[r].segs || segsPerRibbon;
			totalVerts += (segs + 1) * 2;
			totalIndices += segs * 6;
		}
		const positions = new Float32Array(totalVerts * 3);
		const uvs = new Float32Array(totalVerts * 2);
		const aRibbonA = new Float32Array(totalVerts * 4);
		const aRibbonB = new Float32Array(totalVerts * 4);
		const aRibbonC = new Float32Array(totalVerts * 4);
		const aRibbonKind = new Float32Array(totalVerts);
		const indices = new Uint16Array(totalIndices);
		let vi = 0;
		let ii = 0;
		for (let r = 0; r < count; r++) {
			const cfg = ribbonConfigs[r];
			const segs = cfg.segs || segsPerRibbon;
			const cols = segs + 1;
			const baseV = vi;
			for (let i = 0; i < cols; i++) {
				const s = i / segs;
				for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
					const side = sideIdx === 0 ? -1 : 1;
					positions[vi * 3] = s;
					positions[vi * 3 + 1] = side;
					positions[vi * 3 + 2] = r;
					uvs[vi * 2] = s;
					uvs[vi * 2 + 1] = sideIdx;
					aRibbonA[vi * 4] = cfg.hStart;
					aRibbonA[vi * 4 + 1] = cfg.hEnd;
					aRibbonA[vi * 4 + 2] = cfg.thetaStart;
					aRibbonA[vi * 4 + 3] = cfg.turns;
					aRibbonB[vi * 4] = cfg.radiusMult;
					aRibbonB[vi * 4 + 1] = cfg.halfWidth;
					aRibbonB[vi * 4 + 2] = cfg.tiltAngle;
					aRibbonB[vi * 4 + 3] = cfg.speedPhase;
					aRibbonC[vi * 4] = cfg.radialArch ?? 0;
					aRibbonC[vi * 4 + 1] = cfg.variant ?? 0;
					aRibbonC[vi * 4 + 2] = cfg.speedMult ?? 1;
					aRibbonC[vi * 4 + 3] = cfg.opacity ?? 1;
					aRibbonKind[vi] = cfg.kind ?? 0;
					vi++;
				}
			}
			for (let i = 0; i < segs; i++) {
				const v00 = baseV + i * 2;
				const v01 = v00 + 1;
				const v10 = v00 + 2;
				const v11 = v00 + 3;
				indices[ii++] = v00;
				indices[ii++] = v01;
				indices[ii++] = v10;
				indices[ii++] = v10;
				indices[ii++] = v01;
				indices[ii++] = v11;
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aRibbonA", new three.BufferAttribute(aRibbonA, 4));
		geo.setAttribute("aRibbonB", new three.BufferAttribute(aRibbonB, 4));
		geo.setAttribute("aRibbonC", new three.BufferAttribute(aRibbonC, 4));
		geo.setAttribute("aRibbonKind", new three.BufferAttribute(aRibbonKind, 1));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return setGenerousBounds(geo);
	}
	function buildBatchedLightningGeometry(bolts, segsPerBolt) {
		const count = bolts.length;
		const cols = segsPerBolt + 1;
		const totalVerts = count * cols * 2;
		const totalIndices = count * segsPerBolt * 6;
		const positions = new Float32Array(totalVerts * 3);
		const uvs = new Float32Array(totalVerts * 2);
		const aBoltA = new Float32Array(totalVerts * 4);
		const aBoltB = new Float32Array(totalVerts * 4);
		const aBoltC = new Float32Array(totalVerts * 4);
		const indices = new Uint16Array(totalIndices);
		let vi = 0;
		let ii = 0;
		for (let b = 0; b < count; b++) {
			const cfg = bolts[b];
			const baseV = vi;
			for (let i = 0; i < cols; i++) {
				const s = i / segsPerBolt;
				for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
					const side = sideIdx === 0 ? -1 : 1;
					positions[vi * 3] = s;
					positions[vi * 3 + 1] = side;
					positions[vi * 3 + 2] = b;
					uvs[vi * 2] = s;
					uvs[vi * 2 + 1] = sideIdx;
					aBoltA[vi * 4] = cfg.hStart;
					aBoltA[vi * 4 + 1] = cfg.hEnd;
					aBoltA[vi * 4 + 2] = cfg.thetaStart;
					aBoltA[vi * 4 + 3] = cfg.turns;
					aBoltB[vi * 4] = cfg.radiusMult;
					aBoltB[vi * 4 + 1] = cfg.halfWidth;
					aBoltB[vi * 4 + 2] = cfg.jitter;
					aBoltB[vi * 4 + 3] = cfg.seed;
					aBoltC[vi * 4] = cfg.isCanopy ? 1 : 0;
					aBoltC[vi * 4 + 1] = cfg.speedMult ?? 1;
					aBoltC[vi * 4 + 2] = cfg.kinks ?? 9;
					aBoltC[vi * 4 + 3] = cfg.bright ?? 1;
					vi++;
				}
			}
			for (let i = 0; i < segsPerBolt; i++) {
				const v00 = baseV + i * 2;
				const v01 = v00 + 1;
				const v10 = v00 + 2;
				const v11 = v00 + 3;
				indices[ii++] = v00;
				indices[ii++] = v01;
				indices[ii++] = v10;
				indices[ii++] = v10;
				indices[ii++] = v01;
				indices[ii++] = v11;
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aBoltA", new three.BufferAttribute(aBoltA, 4));
		geo.setAttribute("aBoltB", new three.BufferAttribute(aBoltB, 4));
		geo.setAttribute("aBoltC", new three.BufferAttribute(aBoltC, 4));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return setGenerousBounds(geo);
	}
	function buildGroundRingGeometry(radialSegs, ringSegs, rInner, rOuter, liftInner = .03, liftOuter = .03) {
		const cols = radialSegs + 1;
		const rows = ringSegs + 1;
		const positions = new Float32Array(cols * rows * 3);
		const uvs = new Float32Array(cols * rows * 2);
		const indices = new Uint16Array(radialSegs * ringSegs * 6);
		let vi = 0;
		for (let j = 0; j < rows; j++) {
			const rf = j / ringSegs;
			const r = rInner + (rOuter - rInner) * rf;
			const y = liftInner + (liftOuter - liftInner) * rf;
			for (let i = 0; i < cols; i++) {
				const uf = i / radialSegs;
				const th = uf * TWO_PI;
				positions[vi * 3] = Math.cos(th) * r;
				positions[vi * 3 + 1] = y;
				positions[vi * 3 + 2] = Math.sin(th) * r;
				uvs[vi * 2] = uf;
				uvs[vi * 2 + 1] = rf;
				vi++;
			}
		}
		let ii = 0;
		for (let j = 0; j < ringSegs; j++) for (let i = 0; i < radialSegs; i++) {
			const v00 = j * cols + i;
			const v10 = v00 + 1;
			const v01 = (j + 1) * cols + i;
			const v11 = v01 + 1;
			indices[ii++] = v00;
			indices[ii++] = v10;
			indices[ii++] = v01;
			indices[ii++] = v10;
			indices[ii++] = v11;
			indices[ii++] = v01;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return setGenerousBounds(geo, GROUND_BOUNDING_RADIUS, .3);
	}
	function buildGroundSpiralRibbonsGeometry(configs, defaultSegs) {
		const count = configs.length;
		let totalVerts = 0;
		let totalIndices = 0;
		for (let a = 0; a < count; a++) {
			const segs = configs[a].segs || defaultSegs;
			totalVerts += (segs + 1) * 2;
			totalIndices += segs * 6;
		}
		const positions = new Float32Array(totalVerts * 3);
		const uvs = new Float32Array(totalVerts * 2);
		const aArcA = new Float32Array(totalVerts * 4);
		const aArcB = new Float32Array(totalVerts * 4);
		const aArcC = new Float32Array(totalVerts * 4);
		const aArcKind = new Float32Array(totalVerts);
		const indices = new Uint16Array(totalIndices);
		let vi = 0;
		let ii = 0;
		for (let a = 0; a < count; a++) {
			const cfg = configs[a];
			const segs = cfg.segs || defaultSegs;
			const cols = segs + 1;
			const baseV = vi;
			for (let i = 0; i < cols; i++) {
				const s = i / segs;
				for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
					const side = sideIdx === 0 ? -1 : 1;
					positions[vi * 3] = s;
					positions[vi * 3 + 1] = side;
					positions[vi * 3 + 2] = a;
					uvs[vi * 2] = s;
					uvs[vi * 2 + 1] = sideIdx;
					aArcA[vi * 4] = cfg.rStart;
					aArcA[vi * 4 + 1] = cfg.rEnd;
					aArcA[vi * 4 + 2] = cfg.thetaStart;
					aArcA[vi * 4 + 3] = cfg.thetaSweep;
					aArcB[vi * 4] = cfg.width;
					aArcB[vi * 4 + 1] = cfg.liftStart;
					aArcB[vi * 4 + 2] = cfg.liftEnd;
					aArcB[vi * 4 + 3] = cfg.phase;
					aArcC[vi * 4] = cfg.bankAngle ?? 0;
					aArcC[vi * 4 + 1] = cfg.speedMult ?? 1;
					aArcC[vi * 4 + 2] = cfg.brightWeight ?? 1;
					aArcC[vi * 4 + 3] = a / Math.max(1, count);
					aArcKind[vi] = cfg.kind ?? 0;
					vi++;
				}
			}
			for (let i = 0; i < segs; i++) {
				const v00 = baseV + i * 2;
				const v01 = v00 + 1;
				const v10 = v00 + 2;
				const v11 = v00 + 3;
				indices[ii++] = v00;
				indices[ii++] = v10;
				indices[ii++] = v01;
				indices[ii++] = v10;
				indices[ii++] = v11;
				indices[ii++] = v01;
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aArcA", new three.BufferAttribute(aArcA, 4));
		geo.setAttribute("aArcB", new three.BufferAttribute(aArcB, 4));
		geo.setAttribute("aArcC", new three.BufferAttribute(aArcC, 4));
		geo.setAttribute("aArcKind", new three.BufferAttribute(aArcKind, 1));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return setGenerousBounds(geo, GROUND_BOUNDING_RADIUS, .8);
	}
	function buildStaticInstancedBillboardGeometry(maxCount, seedAArr, seedBArr, seedBSize) {
		const geo = new three.InstancedBufferGeometry();
		const quadPos = new Float32Array([
			-.5,
			-.5,
			0,
			.5,
			-.5,
			0,
			.5,
			.5,
			0,
			-.5,
			.5,
			0
		]);
		const quadUv = new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]);
		const quadIdx = new Uint16Array([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		geo.setAttribute("position", new three.BufferAttribute(quadPos, 3));
		geo.setAttribute("uv", new three.BufferAttribute(quadUv, 2));
		geo.setIndex(new three.BufferAttribute(quadIdx, 1));
		geo.setAttribute("aSeedA", new three.InstancedBufferAttribute(seedAArr, 4));
		geo.setAttribute("aSeedB", new three.InstancedBufferAttribute(seedBArr, seedBSize));
		geo.instanceCount = maxCount;
		return setGenerousBounds(geo);
	}
	function buildStaticInstancedCometGeometry(maxCount, segs, seedAArr, seedBArr) {
		const cols = segs + 1;
		const arcSpan = .38;
		const bendR = 1 / arcSpan;
		const halfW = .06;
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let plane = 0; plane < 2; plane++) {
			const baseV = positions.length / 3;
			for (let i = 0; i < cols; i++) {
				const u = i / segs;
				const ang = (u - .5) * arcSpan;
				const cx = Math.sin(ang) * bendR;
				const cz = (Math.cos(ang) - 1) * bendR;
				const w = halfW * (Math.pow(Math.sin(Math.min(1, u * 1.12) * Math.PI * .89), .78) * (.14 + .86 * u));
				const nx = Math.sin(ang);
				const nz = Math.cos(ang);
				for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
					const s = sideIdx === 0 ? -1 : 1;
					if (plane === 0) positions.push(cx, s * w, cz);
					else positions.push(cx + nx * s * w, 0, cz + nz * s * w);
					uvs.push(u, sideIdx);
				}
			}
			for (let i = 0; i < segs; i++) {
				const v00 = baseV + i * 2;
				const v01 = v00 + 1;
				const v10 = v00 + 2;
				const v11 = v00 + 3;
				indices.push(v00, v01, v10, v10, v01, v11);
			}
		}
		const geo = new three.InstancedBufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(new three.BufferAttribute(new Uint16Array(indices), 1));
		geo.setAttribute("aSeedA", new three.InstancedBufferAttribute(seedAArr, 4));
		geo.setAttribute("aSeedB", new three.InstancedBufferAttribute(seedBArr, 4));
		geo.instanceCount = maxCount;
		return setGenerousBounds(geo);
	}
	function buildStaticInstancedDebrisGeometry(maxCount, seedAArr, seedBArr) {
		const verts = [
			[
				.092,
				.022,
				.014
			],
			[
				.036,
				.038,
				.064
			],
			[
				-.062,
				.024,
				.044
			],
			[
				-.088,
				.012,
				-.026
			],
			[
				-.02,
				.034,
				-.062
			],
			[
				.046,
				-.028,
				-.048
			],
			[
				.022,
				-.036,
				.048
			],
			[
				-.038,
				-.032,
				-.014
			]
		];
		const rawTris = [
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
				6
			],
			[
				6,
				3,
				7
			],
			[
				3,
				4,
				7
			],
			[
				4,
				5,
				7
			],
			[
				5,
				1,
				6
			],
			[
				6,
				7,
				5
			]
		];
		const posArr = new Float32Array(verts.length * 3);
		for (let i = 0; i < verts.length; i++) {
			posArr[i * 3] = verts[i][0];
			posArr[i * 3 + 1] = verts[i][1];
			posArr[i * 3 + 2] = verts[i][2];
		}
		const idxArr = new Uint16Array(rawTris.length * 3);
		const a = new three.Vector3(), b = new three.Vector3(), c = new three.Vector3();
		const e1 = new three.Vector3(), e2 = new three.Vector3(), n = new three.Vector3(), cen = new three.Vector3();
		for (let t = 0; t < rawTris.length; t++) {
			let [i0, i1, i2] = rawTris[t];
			a.set(verts[i0][0], verts[i0][1], verts[i0][2]);
			b.set(verts[i1][0], verts[i1][1], verts[i1][2]);
			c.set(verts[i2][0], verts[i2][1], verts[i2][2]);
			e1.subVectors(b, a);
			e2.subVectors(c, a);
			n.crossVectors(e1, e2);
			cen.copy(a).add(b).add(c).multiplyScalar(1 / 3);
			if (n.dot(cen) < 0) {
				const tmp = i1;
				i1 = i2;
				i2 = tmp;
			}
			idxArr[t * 3] = i0;
			idxArr[t * 3 + 1] = i1;
			idxArr[t * 3 + 2] = i2;
		}
		const geo = new three.InstancedBufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(posArr, 3));
		geo.setIndex(new three.BufferAttribute(idxArr, 1));
		geo.computeVertexNormals();
		geo.setAttribute("aSeedA", new three.InstancedBufferAttribute(seedAArr, 4));
		geo.setAttribute("aSeedB", new three.InstancedBufferAttribute(seedBArr, 3));
		geo.instanceCount = maxCount;
		return setGenerousBounds(geo);
	}
	let sharedNoiseTex = null;
	let sharedNoiseRefCount = 0;
	const sharedQualityPools = /* @__PURE__ */ new Map();
	function acquireSharedNoiseTexture() {
		if (!sharedNoiseTex) sharedNoiseTex = buildSeamlessPeriodicNoiseTexture();
		sharedNoiseRefCount++;
		return sharedNoiseTex;
	}
	function releaseSharedNoiseTexture() {
		sharedNoiseRefCount = Math.max(0, sharedNoiseRefCount - 1);
		if (sharedNoiseRefCount === 0 && sharedNoiseTex) {
			sharedNoiseTex.dispose();
			sharedNoiseTex = null;
		}
	}
	function buildQualityAssetBundle(quality) {
		const qProf = QUALITY_PROFILES[quality];
		const rand = seededRand(ENERGY_TORNADO_DEFAULTS.seed);
		const coreBackGeo = buildWeldedFunnelGeometry(qProf.radialSegs, qProf.heightSegs, 0, 1, 0);
		const coreAndSheathGeo = buildCombinedFrontAndSheathGeometry(qProf.radialSegs, qProf.heightSegs, qProf.sheathRadialSegs, qProf.sheathHeightSegs);
		const frontAddGeo = buildCombinedFrontAdditiveGeometry(qProf.slashRadialSegs, qProf.slashHeightSegs, qProf.cloudRadSegs, qProf.cloudTubeSegs);
		const innerSpineGeo = buildWeldedFunnelGeometry(18, 16, .02, .94, 0);
		const additiveRibbonConfigs = [
			{
				kind: 0,
				hStart: .14,
				hEnd: .28,
				thetaStart: .3,
				turns: .72,
				radiusMult: 1.24,
				halfWidth: .205,
				tiltAngle: .58,
				speedPhase: 0,
				radialArch: .3,
				variant: .1,
				speedMult: 1.12,
				opacity: .98
			},
			{
				kind: 0,
				hStart: .12,
				hEnd: .25,
				thetaStart: 3.45,
				turns: .7,
				radiusMult: 1.22,
				halfWidth: .185,
				tiltAngle: .6,
				speedPhase: .3,
				radialArch: .26,
				variant: .2,
				speedMult: 1.16,
				opacity: .94
			},
			{
				kind: 0,
				hStart: .08,
				hEnd: .27,
				thetaStart: 2.2,
				turns: .86,
				radiusMult: 1.07,
				halfWidth: .165,
				tiltAngle: .44,
				speedPhase: .2,
				radialArch: .07,
				variant: .32,
				speedMult: 1.08,
				opacity: .94
			},
			{
				kind: 0,
				hStart: .24,
				hEnd: .44,
				thetaStart: 4.35,
				turns: .88,
				radiusMult: 1.07,
				halfWidth: .165,
				tiltAngle: .46,
				speedPhase: .5,
				radialArch: .08,
				variant: .46,
				speedMult: 1,
				opacity: .93
			},
			{
				kind: 0,
				hStart: .4,
				hEnd: .6,
				thetaStart: 1.25,
				turns: .84,
				radiusMult: 1.07,
				halfWidth: .175,
				tiltAngle: .5,
				speedPhase: .7,
				radialArch: .09,
				variant: .62,
				speedMult: 1.08,
				opacity: .94
			},
			{
				kind: 0,
				hStart: .56,
				hEnd: .76,
				thetaStart: 3.7,
				turns: .78,
				radiusMult: 1.06,
				halfWidth: .185,
				tiltAngle: .54,
				speedPhase: .1,
				radialArch: .08,
				variant: .78,
				speedMult: .92,
				opacity: .92
			},
			{
				kind: 0,
				hStart: .68,
				hEnd: .87,
				thetaStart: .85,
				turns: .72,
				radiusMult: 1.06,
				halfWidth: .185,
				tiltAngle: .56,
				speedPhase: .6,
				radialArch: .08,
				variant: .92,
				speedMult: .88,
				opacity: .92
			},
			{
				kind: 3,
				segs: qProf.scytheSegs,
				hStart: .16,
				hEnd: .34,
				thetaStart: 1.4,
				turns: .52,
				radiusMult: 1.26,
				halfWidth: .34,
				tiltAngle: .74,
				speedPhase: .1,
				radialArch: .68,
				variant: .14,
				speedMult: 1.15,
				opacity: .95
			},
			{
				kind: 3,
				segs: qProf.scytheSegs,
				hStart: .24,
				hEnd: .44,
				thetaStart: 4.55,
				turns: .5,
				radiusMult: 1.28,
				halfWidth: .36,
				tiltAngle: .72,
				speedPhase: .4,
				radialArch: .74,
				variant: .3,
				speedMult: 1.06,
				opacity: .95
			},
			{
				kind: 3,
				segs: qProf.scytheSegs,
				hStart: .4,
				hEnd: .62,
				thetaStart: .45,
				turns: .48,
				radiusMult: 1.26,
				halfWidth: .38,
				tiltAngle: .76,
				speedPhase: .7,
				radialArch: .82,
				variant: .48,
				speedMult: 1.02,
				opacity: .94
			},
			{
				kind: 3,
				segs: qProf.scytheSegs,
				hStart: .52,
				hEnd: .76,
				thetaStart: 3.55,
				turns: .46,
				radiusMult: 1.24,
				halfWidth: .4,
				tiltAngle: .78,
				speedPhase: .2,
				radialArch: .88,
				variant: .66,
				speedMult: .94,
				opacity: .94
			},
			{
				kind: 3,
				segs: qProf.scytheSegs,
				hStart: .7,
				hEnd: 1.02,
				thetaStart: 2.05,
				turns: .46,
				radiusMult: 1.2,
				halfWidth: .42,
				tiltAngle: .72,
				speedPhase: .5,
				radialArch: .94,
				variant: .82,
				speedMult: .88,
				opacity: .95
			},
			{
				kind: 3,
				segs: qProf.scytheSegs,
				hStart: .74,
				hEnd: 1.04,
				thetaStart: 5.2,
				turns: .44,
				radiusMult: 1.2,
				halfWidth: .4,
				tiltAngle: .74,
				speedPhase: .8,
				radialArch: .88,
				variant: .95,
				speedMult: .84,
				opacity: .93
			},
			{
				kind: 4,
				segs: qProf.machSegs,
				hStart: .34,
				hEnd: .34,
				thetaStart: 0,
				turns: 1,
				radiusMult: 1.48,
				halfWidth: .22,
				tiltAngle: .14,
				speedPhase: .12,
				radialArch: .12,
				variant: .22,
				speedMult: 1.18,
				opacity: .92
			},
			{
				kind: 4,
				segs: qProf.machSegs,
				hStart: .62,
				hEnd: .62,
				thetaStart: 2.1,
				turns: 1,
				radiusMult: 1.38,
				halfWidth: .24,
				tiltAngle: -.16,
				speedPhase: .48,
				radialArch: .14,
				variant: .56,
				speedMult: 1.02,
				opacity: .94
			},
			{
				kind: 4,
				segs: qProf.machSegs,
				hStart: .84,
				hEnd: .84,
				thetaStart: 4.2,
				turns: 1,
				radiusMult: 1.32,
				halfWidth: .26,
				tiltAngle: .13,
				speedPhase: .82,
				radialArch: .16,
				variant: .86,
				speedMult: .9,
				opacity: .93
			}
		];
		for (let i = 0; i < 6; i++) additiveRibbonConfigs.push({
			kind: 2,
			hStart: .1,
			hEnd: .1,
			thetaStart: i * 1.15,
			turns: .72 + i % 2 * .14,
			radiusMult: 1.1 + i % 3 * .05,
			halfWidth: .086 + i % 2 * .024,
			tiltAngle: (i % 2 === 0 ? 1 : -1) * (.24 + i % 3 * .08),
			speedPhase: i / 6,
			radialArch: .07,
			variant: i / 6,
			speedMult: .9 + i % 3 * .12,
			opacity: .92
		});
		const brightAndRisingGeo = buildBatchedRibbonGeometry(additiveRibbonConfigs, qProf.ribbonSegs);
		const darkInkGeo = buildBatchedRibbonGeometry([
			{
				kind: 1,
				segs: qProf.inkFinSegs,
				hStart: .64,
				hEnd: .96,
				thetaStart: .42,
				turns: .28,
				radiusMult: 1.04,
				halfWidth: .6,
				tiltAngle: .54,
				speedPhase: 0,
				radialArch: .54,
				variant: .08,
				speedMult: .78,
				opacity: .99
			},
			{
				kind: 1,
				segs: qProf.inkFinSegs,
				hStart: .62,
				hEnd: .92,
				thetaStart: 3.6,
				turns: .26,
				radiusMult: 1.03,
				halfWidth: .48,
				tiltAngle: .52,
				speedPhase: .5,
				radialArch: .44,
				variant: .18,
				speedMult: .82,
				opacity: .98
			},
			{
				kind: 1,
				hStart: .12,
				hEnd: .24,
				thetaStart: .85,
				turns: .52,
				radiusMult: 1.05,
				halfWidth: .145,
				tiltAngle: .46,
				speedPhase: .1,
				radialArch: .06,
				variant: .3,
				speedMult: 1.04,
				opacity: .94
			},
			{
				kind: 1,
				hStart: .22,
				hEnd: .34,
				thetaStart: 3.9,
				turns: .54,
				radiusMult: 1.05,
				halfWidth: .165,
				tiltAngle: .44,
				speedPhase: .3,
				radialArch: .07,
				variant: .42,
				speedMult: 1.02,
				opacity: .96
			},
			{
				kind: 1,
				hStart: .32,
				hEnd: .46,
				thetaStart: 2.15,
				turns: .5,
				radiusMult: 1.05,
				halfWidth: .185,
				tiltAngle: .42,
				speedPhase: .5,
				radialArch: .08,
				variant: .54,
				speedMult: .98,
				opacity: .97
			},
			{
				kind: 1,
				hStart: .44,
				hEnd: .58,
				thetaStart: 5.2,
				turns: .48,
				radiusMult: 1.05,
				halfWidth: .195,
				tiltAngle: .44,
				speedPhase: .7,
				radialArch: .08,
				variant: .66,
				speedMult: .96,
				opacity: .96
			},
			{
				kind: 1,
				hStart: .54,
				hEnd: .68,
				thetaStart: 1.8,
				turns: .46,
				radiusMult: 1.05,
				halfWidth: .195,
				tiltAngle: .46,
				speedPhase: .2,
				radialArch: .08,
				variant: .78,
				speedMult: .92,
				opacity: .94
			},
			{
				kind: 1,
				hStart: .64,
				hEnd: .76,
				thetaStart: 4.55,
				turns: .4,
				radiusMult: 1.04,
				halfWidth: .165,
				tiltAngle: .48,
				speedPhase: .6,
				radialArch: .07,
				variant: .88,
				speedMult: .88,
				opacity: .9
			},
			{
				kind: 1,
				segs: qProf.ribbonSegs + 4,
				hStart: .18,
				hEnd: .35,
				thetaStart: 5.8,
				turns: .46,
				radiusMult: 1.14,
				halfWidth: .165,
				tiltAngle: .54,
				speedPhase: .4,
				radialArch: .34,
				variant: .93,
				speedMult: 1.08,
				opacity: .95
			},
			{
				kind: 1,
				segs: qProf.ribbonSegs + 4,
				hStart: .38,
				hEnd: .56,
				thetaStart: 2.75,
				turns: .44,
				radiusMult: 1.13,
				halfWidth: .17,
				tiltAngle: .52,
				speedPhase: .8,
				radialArch: .32,
				variant: .98,
				speedMult: 1.02,
				opacity: .95
			},
			{
				kind: 1,
				segs: qProf.inkFinSegs,
				hStart: .2,
				hEnd: .38,
				thetaStart: 1.95,
				turns: .42,
				radiusMult: 1.18,
				halfWidth: .25,
				tiltAngle: .68,
				speedPhase: .2,
				radialArch: .52,
				variant: .36,
				speedMult: 1.06,
				opacity: .97
			},
			{
				kind: 1,
				segs: qProf.inkFinSegs,
				hStart: .48,
				hEnd: .7,
				thetaStart: 5.05,
				turns: .4,
				radiusMult: 1.16,
				halfWidth: .27,
				tiltAngle: .66,
				speedPhase: .6,
				radialArch: .58,
				variant: .72,
				speedMult: .92,
				opacity: .97
			}
		], Math.max(14, Math.round(qProf.ribbonSegs * .8)));
		const allBoltConfigs = [];
		for (let i = 0; i < 6; i++) {
			const hs = .06 + i % 3 * .14;
			allBoltConfigs.push({
				isCanopy: false,
				hStart: hs,
				hEnd: hs + .3 + i % 2 * .08,
				thetaStart: i / 6 * TWO_PI,
				turns: .88 + i % 2 * .26,
				radiusMult: 1.06 + i % 3 * .04,
				halfWidth: .074 + i % 2 * .018,
				jitter: .15,
				kinks: 10,
				seed: i * 19.3 + 4.7,
				speedMult: .92 + i % 3 * .16,
				bright: .95
			});
		}
		for (let i = 0; i < 6; i++) {
			const hs = .04 + i % 3 * .18;
			allBoltConfigs.push({
				isCanopy: false,
				hStart: hs,
				hEnd: hs + .22 + i % 2 * .06,
				thetaStart: i / 6 * TWO_PI + .52,
				turns: .62 + i % 2 * .2,
				radiusMult: 1.14 + i % 3 * .05,
				halfWidth: .044 + i % 2 * .012,
				jitter: .22,
				kinks: 12,
				seed: i * 31.7 + 57.3,
				speedMult: 1.24 + i % 3 * .18,
				bright: .88
			});
		}
		for (let i = 0; i < 6; i++) allBoltConfigs.push({
			isCanopy: true,
			hStart: .64 + i % 3 * .05,
			hEnd: .82 + i % 2 * .09,
			thetaStart: i / 6 * TWO_PI + .42,
			turns: .52 + i % 2 * .16,
			radiusMult: 1.02 + i % 3 * .03,
			halfWidth: .074 + i % 2 * .016,
			jitter: .11,
			kinks: 11,
			seed: i * 27.9 + 103.1,
			speedMult: .82 + i % 3 * .14,
			bright: .96
		});
		const lightningGeo = buildBatchedLightningGeometry(allBoltConfigs, qProf.boltSegs);
		const groundPlaneGeo = new three.PlaneGeometry(9.6, 9.6);
		groundPlaneGeo.rotateX(-Math.PI / 2);
		setGenerousBounds(groundPlaneGeo, GROUND_BOUNDING_RADIUS, .02);
		const groundSweepConfigs = [
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 3.85,
				rEnd: .88,
				thetaStart: 0,
				thetaSweep: 3.25,
				width: 1.32,
				liftStart: .04,
				liftEnd: .64,
				phase: 0,
				bankAngle: .14,
				speedMult: 1,
				brightWeight: 1
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 3.4,
				rEnd: .82,
				thetaStart: 2.15,
				thetaSweep: 3.15,
				width: 1.12,
				liftStart: .04,
				liftEnd: .58,
				phase: .3,
				bankAngle: .16,
				speedMult: 1.08,
				brightWeight: .96
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 3.08,
				rEnd: .78,
				thetaStart: 4.3,
				thetaSweep: 3.05,
				width: 1.02,
				liftStart: .05,
				liftEnd: .54,
				phase: .6,
				bankAngle: .18,
				speedMult: .94,
				brightWeight: .96
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 2.48,
				rEnd: .66,
				thetaStart: 1.1,
				thetaSweep: 3.65,
				width: .82,
				liftStart: .08,
				liftEnd: .76,
				phase: .2,
				bankAngle: .28,
				speedMult: 1.24,
				brightWeight: .98
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 2.32,
				rEnd: .62,
				thetaStart: 4.22,
				thetaSweep: 3.55,
				width: .78,
				liftStart: .08,
				liftEnd: .72,
				phase: .7,
				bankAngle: .3,
				speedMult: 1.18,
				brightWeight: .96
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 4.18,
				rEnd: 2.25,
				thetaStart: 3.05,
				thetaSweep: 2.65,
				width: .76,
				liftStart: .03,
				liftEnd: .22,
				phase: .5,
				bankAngle: .1,
				speedMult: .88,
				brightWeight: .94
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 3.2,
				rEnd: 1.05,
				thetaStart: .8,
				thetaSweep: 2.4,
				width: .62,
				liftStart: .06,
				liftEnd: 1.25,
				phase: .1,
				bankAngle: .44,
				speedMult: 1.16,
				brightWeight: .95
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 3.1,
				rEnd: 1,
				thetaStart: 2.4,
				thetaSweep: 2.35,
				width: .58,
				liftStart: .06,
				liftEnd: 1.18,
				phase: .4,
				bankAngle: .42,
				speedMult: 1.22,
				brightWeight: .94
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 3.3,
				rEnd: 1.08,
				thetaStart: 3.95,
				thetaSweep: 2.45,
				width: .64,
				liftStart: .06,
				liftEnd: 1.32,
				phase: .7,
				bankAngle: .46,
				speedMult: 1.1,
				brightWeight: .95
			},
			{
				kind: 0,
				segs: qProf.groundSegs,
				rStart: 2.95,
				rEnd: .96,
				thetaStart: 5.5,
				thetaSweep: 2.3,
				width: .56,
				liftStart: .06,
				liftEnd: 1.12,
				phase: .9,
				bankAngle: .4,
				speedMult: 1.26,
				brightWeight: .93
			}
		];
		for (let i = 0; i < 8; i++) {
			const a = i / 8 * TWO_PI + .35;
			groundSweepConfigs.push({
				kind: 2,
				segs: qProf.suctionSegs + 2,
				rStart: 3.65 + i % 2 * .32,
				rEnd: 1.68 + i % 3 * .2,
				thetaStart: a,
				thetaSweep: 1.8 + i % 2 * .35,
				width: .88 + i % 2 * .18,
				liftStart: .08,
				liftEnd: .78 + i % 3 * .18,
				phase: i * .13,
				bankAngle: .28 + i % 2 * .08,
				speedMult: .86 + i % 3 * .12,
				brightWeight: .92
			});
		}
		for (let i = 0; i < 14; i++) {
			const a = i / 14 * TWO_PI + (rand() - .5) * .24;
			groundSweepConfigs.push({
				kind: 1,
				segs: qProf.suctionSegs,
				rStart: 4.65 + rand() * 1.05,
				rEnd: 1.05 + rand() * .4,
				thetaStart: a,
				thetaSweep: 1.6 + rand() * .72,
				width: .24 + rand() * .1,
				liftStart: .04,
				liftEnd: .64 + rand() * .36,
				phase: rand(),
				bankAngle: .24,
				speedMult: .94 + rand() * .38,
				brightWeight: .9 + rand() * .1
			});
		}
		const groundSweepGeo = buildGroundSpiralRibbonsGeometry(groundSweepConfigs, qProf.groundSegs);
		const shockRingGeo = buildGroundRingGeometry(32, 2, .5, 3.15, .05, .16);
		const auraCount = qProf.auraCount;
		const auraSeedA = new Float32Array(auraCount * 4);
		const auraSeedB = new Float32Array(auraCount * 2);
		const colHaloCount = Math.floor(auraCount * .42);
		for (let i = 0; i < auraCount; i++) {
			const isFlanking = i >= colHaloCount;
			const localIdx = isFlanking ? i - colHaloCount : i;
			const localTotal = isFlanking ? auraCount - colHaloCount : colHaloCount;
			auraSeedA[i * 4] = isFlanking ? .55 + rand() * .45 : rand() * .45;
			auraSeedA[i * 4 + 1] = localIdx / Math.max(1, localTotal) * TWO_PI + (rand() - .5) * .3;
			auraSeedA[i * 4 + 2] = isFlanking ? 2.75 + rand() * 1.9 : .14 + localIdx / Math.max(1, localTotal - 1) * .78;
			auraSeedA[i * 4 + 3] = isFlanking ? 4.3 + rand() * 1.65 : 3.35 + rand() * 1.3;
			auraSeedB[i * 2] = rand();
			auraSeedB[i * 2 + 1] = isFlanking ? qProf.auraBoost : qProf.auraBoost * .72;
		}
		const auraGeo = buildStaticInstancedBillboardGeometry(auraCount, auraSeedA, auraSeedB, 2);
		const cometCount = qProf.cometCount;
		const cometSeedA = new Float32Array(cometCount * 4);
		const cometSeedB = new Float32Array(cometCount * 4);
		for (let i = 0; i < cometCount; i++) {
			const bright = rand();
			cometSeedA[i * 4] = rand();
			cometSeedA[i * 4 + 1] = rand() * TWO_PI;
			cometSeedA[i * 4 + 2] = 1.15 + rand() * .52;
			cometSeedA[i * 4 + 3] = .36 + rand() * .46;
			cometSeedB[i * 4] = .58 + rand() * .76;
			cometSeedB[i * 4 + 1] = rand();
			cometSeedB[i * 4 + 2] = bright;
			cometSeedB[i * 4 + 3] = (i + .5) / cometCount;
		}
		const cometGeo = buildStaticInstancedCometGeometry(cometCount, qProf.cometSegs, cometSeedA, cometSeedB);
		const debrisCount = qProf.debrisCount;
		const debrisSeedA = new Float32Array(debrisCount * 4);
		const debrisSeedB = new Float32Array(debrisCount * 3);
		for (let i = 0; i < debrisCount; i++) {
			const clusterAngle = i % 3 * (TWO_PI / 3) + (rand() - .5) * .9;
			const isHeroShard = i % 5 === 0;
			debrisSeedA[i * 4] = rand();
			debrisSeedA[i * 4 + 1] = clusterAngle;
			debrisSeedA[i * 4 + 2] = 1.18 + rand() * .78;
			debrisSeedA[i * 4 + 3] = .26 + rand() * .38;
			debrisSeedB[i * 3] = isHeroShard ? .82 + rand() * .42 : .38 + Math.pow(rand(), 1.4) * .52;
			debrisSeedB[i * 3 + 1] = 4.2 + rand() * 6.8;
			debrisSeedB[i * 3 + 2] = (i + .5) / debrisCount;
		}
		const debrisGeo = buildStaticInstancedDebrisGeometry(debrisCount, debrisSeedA, debrisSeedB);
		const moteCount = qProf.moteCount;
		const moteSeedA = new Float32Array(moteCount * 4);
		const moteSeedB = new Float32Array(moteCount * 3);
		const heroStarCount = Math.round(moteCount * .22);
		for (let i = 0; i < moteCount; i++) {
			const isHeroStar = i < heroStarCount;
			moteSeedA[i * 4] = rand();
			moteSeedA[i * 4 + 1] = rand() * TWO_PI;
			moteSeedA[i * 4 + 2] = isHeroStar ? 2.85 + rand() * 3.4 : 2.25 + rand() * 4.2;
			moteSeedA[i * 4 + 3] = .08 + rand() * .2;
			moteSeedB[i * 3] = isHeroStar ? .32 + rand() * .18 : .12 + Math.pow(rand(), 1.7) * .15;
			moteSeedB[i * 3 + 1] = isHeroStar ? .56 + rand() * .44 : rand();
			moteSeedB[i * 3 + 2] = (i + .5) / moteCount;
		}
		const moteGeo = buildStaticInstancedBillboardGeometry(moteCount, moteSeedA, moteSeedB, 3);
		const wakeCount = qProf.wakeCount;
		const wakeSeedA = new Float32Array(wakeCount * 4);
		const wakeSeedB = new Float32Array(wakeCount * 2);
		for (let i = 0; i < wakeCount; i++) {
			wakeSeedA[i * 4] = rand();
			wakeSeedA[i * 4 + 1] = rand() * TWO_PI;
			wakeSeedA[i * 4 + 2] = 2.65 + rand() * 1.9;
			wakeSeedA[i * 4 + 3] = .95 + rand() * .92;
			wakeSeedB[i * 2] = rand();
			wakeSeedB[i * 2 + 1] = (i + .5) / wakeCount;
		}
		const wakeGeo = buildStaticInstancedBillboardGeometry(wakeCount, wakeSeedA, wakeSeedB, 2);
		return {
			coreBackGeo,
			coreAndSheathGeo,
			frontAddGeo,
			innerSpineGeo,
			brightAndRisingGeo,
			darkInkGeo,
			lightningGeo,
			groundPlaneGeo,
			groundSweepGeo,
			shockRingGeo,
			auraGeo,
			cometGeo,
			debrisGeo,
			moteGeo,
			wakeGeo,
			allGeos: [
				coreBackGeo,
				coreAndSheathGeo,
				frontAddGeo,
				innerSpineGeo,
				brightAndRisingGeo,
				darkInkGeo,
				lightningGeo,
				groundPlaneGeo,
				groundSweepGeo,
				shockRingGeo,
				auraGeo,
				cometGeo,
				debrisGeo,
				moteGeo,
				wakeGeo
			]
		};
	}
	function acquireQualityBundle(quality) {
		let entry = sharedQualityPools.get(quality);
		if (!entry) {
			entry = {
				refCount: 0,
				assets: buildQualityAssetBundle(quality)
			};
			sharedQualityPools.set(quality, entry);
		}
		entry.refCount++;
		return entry.assets;
	}
	function releaseQualityBundle(quality) {
		const entry = sharedQualityPools.get(quality);
		if (!entry) return;
		entry.refCount = Math.max(0, entry.refCount - 1);
		if (entry.refCount === 0) {
			for (let i = 0; i < entry.assets.allGeos.length; i++) entry.assets.allGeos[i].dispose();
			sharedQualityPools.delete(quality);
		}
	}
	const FUNNEL_VERT = `
attribute float aShellId;

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uDissolve;
uniform vec2 uLeanXZ;
uniform float uRadiusMult;
uniform float uRadiusOffset;
uniform float uSheathMult;

varying vec2 vUv;
varying float vH;
varying float vAngle;
varying float vNdv;
varying float vWaveRidge;
varying float vShellId;

${GLSL_SPINE_COMMON}

void main() {
  float theta = atan(position.z, position.x);
  float h = position.y;
  vUv = uv;
  vH = h;
  vAngle = theta;
  vShellId = aShellId;

  float t = uVisualTime * uSpinSpeed;
  float rMult = mix(uRadiusMult, uSheathMult, step(0.5, aShellId));
  float rOff  = mix(uRadiusOffset, 0.08, step(0.5, aShellId));

  float baseR = evalFunnelRadius(h, uFunnelWidth) * rMult;
  float twist = theta + h * 11.5 - t * 4.4;
  float ribA = sin(twist) * 0.042;
  float ribB = sin(theta * 2.0 + h * 18.0 - t * 5.2) * 0.018;
  float topZone = smoothstep(0.54, 1.0, h);
  float crownUndulate = (sin(theta * 2.0 - t * 2.4) * 0.022 + sin(theta * 3.0 + t * 1.8) * 0.012) * topZone;
  float crownBillow = sin(theta * 2.0 + h * 7.5 - t * 2.8) * 0.036 * topZone;
  vWaveRidge = ribA + ribB + crownBillow;

  float hActive = clamp(h + crownUndulate, 0.0, 1.02);
  float dissolveSpread = uDissolve > 0.001 ? uDissolve * (0.28 + 0.44 * h + 0.18 * sin(theta * 3.0 + t)) : 0.0;
  float r = (baseR * (1.0 + vWaveRidge) + rOff) * (1.0 + dissolveSpread);

  vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);
  vec3 pos = vec3(spine.x + cos(theta) * r, hActive * uHeight, spine.y + sin(theta) * r);

  float rNext = evalFunnelRadius(min(1.0, h + 0.04), uFunnelWidth) * rMult;
  float slope = (rNext - baseR) / max(0.001, 0.04 * uHeight);
  vec3 objN = normalize(vec3(cos(theta), -slope * 0.65, sin(theta)));

  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  vec3 viewN = normalize(normalMatrix * objN);
  vNdv = abs(dot(viewN, normalize(-mvPos.xyz)));
  gl_Position = projectionMatrix * mvPos;
}
`;
	const CORE_FUNNEL_FRAG = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uIntensity;
uniform float uInkContrast;
uniform float uGlowIntensity;
uniform float uRise;
uniform float uDissolve;
uniform float uHitPulse;
uniform float uEruptSurge;
uniform float uLayerRole; // 0=Combined Front Core + Sheath, 1=Back Core
uniform float uShowCore;
uniform float uShowSheath;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorInk;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vH;
varying float vAngle;
varying float vNdv;
varying float vWaveRidge;
varying float vShellId;

${GLSL_NOISE_TEX}

void main() {
  float t = uVisualTime * uSpinSpeed;

  // Fast early path for Outer Wind-Mist Sheath (vShellId > 0.5) -> skips 75% of core funnel ALU!
  if (uLayerRole < 0.5 && vShellId > 0.5) {
    if (uShowSheath < 0.5 || uDissolve > 0.26) discard;
    float ends = smoothstep(0.06, 0.20, vH) * (1.0 - smoothstep(0.38, 0.64, vH));
    if (ends < 0.01) discard;
    float fresnelSoft = pow(smoothstep(0.30, 0.88, vNdv), 2.30);
    if (fresnelSoft < 0.01) discard;

    float warpA = fbmP3(vec2(vUv.x * 3.0 + vH * 10.5 - t * 2.20, vH * 6.2 - t * 2.50));
    float filaments = fbmP6(vec2(vUv.x * 6.0 + vH * 22.0 - t * 4.00 + warpA * 1.40, vH * 13.0 - t * 4.50));
    float shred = fbmP3(vec2(vUv.x * 9.0 + vH * 28.0 - t * 5.10 + warpA * 1.75, vH * 16.5 - t * 5.60));
    float riseMask = 1.0;
    if (uRise < 0.999) {
      float riseWave = uRise * 1.04 - 0.01;
      float riseSpiral = sin((vUv.x * 3.0 + vH * 5.6 - t * 4.6) * 6.2831853 + warpA * 4.2) * 0.11 + (filaments - 0.5) * 0.18;
      riseMask = 1.0 - smoothstep(-0.14, 0.02, vH - (riseWave + riseSpiral));
      if (riseMask < 0.01) discard;
    }
    float dissMask = 1.0;
    if (uDissolve > 0.001) {
      float dissWave = -0.22 + uDissolve * 1.78 - vH * 0.14 + sin(vAngle * 3.0 + warpA * 4.2) * 0.22 * uDissolve;
      dissMask = smoothstep(dissWave - 0.13, dissWave + 0.13, shred * 0.88 + filaments * 0.12);
    }
    float sharpRidge = pow(clamp(1.0 - abs(shred * 2.0 - 1.0), 0.0, 1.0), 2.15);
    float fineWind = sin((vUv.x * 2.0 + vH * 13.5 - t * 3.90) * 6.2831853 + filaments * 3.8) * 0.5 + 0.5;
    float sheathDiss = 1.0 - smoothstep(0.02, 0.24, uDissolve);
    float density = fresnelSoft * ends * (0.20 + 0.84 * fineWind) * (0.36 + 0.86 * sharpRidge);
    float a = smoothstep(0.24 + uDissolve * 0.72, 0.52 + uDissolve * 0.62, density) * riseMask * dissMask * sheathDiss * 0.28;
    if (a < 0.01) discard;
    vec3 col = mix(uColorMid * 1.08, uColorPrimary * 1.18, smoothstep(0.24, 0.64, density));
    col *= uIntensity * (0.98 + 0.16 * uGlowIntensity);
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.52));
    return;
  }

  if (uLayerRole < 0.5 && uShowCore < 0.5) discard;
  if (vNdv < 0.04 || (uLayerRole > 0.5 && vH > 0.89)) discard;

  // 4 Hardware Bilinear Periodic Texture Taps (replaces 48 procedural hash21/mod loops!)
  float warpA = fbmP3(vec2(vUv.x * 3.0 + vH * 10.5 - t * 2.20, vH * 6.2 - t * 2.50));
  float warpB = fbmP5(vec2(vUv.x * 5.0 + vH * 16.5 - t * 3.10 + warpA * 1.50, vH * 10.0 - t * 3.60));
  float filaments = fbmP6(vec2(vUv.x * 6.0 + vH * 22.0 - t * 4.00 + warpB * 1.85, vH * 13.0 - t * 4.50 + warpA * 1.10));
  float shred = fbmP3(vec2(vUv.x * 9.0 + vH * 28.0 - t * 5.10 + warpA * 1.75, vH * 16.5 - t * 5.60));

  float rBase = clamp(1.0 - abs(shred * 2.0 - 1.0), 0.0, 1.0);
  float sharpRidge = rBase * rBase;
  float shearedWind = sin((vUv.x + vH * 6.2 - t * 2.50) * 6.2831853 + warpA * 4.2 + warpB * 2.6) * 0.5 + 0.5;
  float fineWind = sin((vUv.x * 2.0 + vH * 13.5 - t * 3.90) * 6.2831853 + filaments * 3.8) * 0.5 + 0.5;
  float microRipple = sin((vUv.x * 3.0 + vH * 21.5 - t * 5.20) * 6.2831853 + shred * 3.4) * 0.5 + 0.5;
  float mr2 = microRipple * microRipple;
  float carvedTrough = smoothstep(0.20, 0.66, filaments * 0.52 + shearedWind * 0.30 + fineWind * 0.18);
  float fluidDensity = filaments * 0.42 + shearedWind * sqrt(shearedWind) * 0.26 + fineWind * fineWind * 0.22 + sharpRidge * 0.22 + mr2 * 0.14;

  float heroWave = sin((vUv.x + vH * 5.8 - t * 2.35) * 6.2831853 + warpA * 3.8 + (warpB - 0.5) * 2.8) * 0.5 + 0.5;
  float hw3 = heroWave * heroWave * heroWave;
  float plasmaStream = smoothstep(0.46, 0.88, hw3 * (0.54 + 0.78 * filaments));

  // Rise & Dissolve Gated (0 ALU wasted during 5s sustain!)
  float riseMask = 1.0;
  float riseCrest = 0.0;
  if (uRise < 0.999) {
    float riseWave = uRise * 1.04 - 0.01;
    float tendrilA = sin((vUv.x * 3.0 + vH * 5.6 - t * 4.6) * 6.2831853 + warpA * 4.2);
    float tendrilB = sin((vUv.x * 5.0 - vH * 3.6 - t * 6.0) * 6.2831853 + warpB * 3.6);
    float riseDist = vH - (riseWave + tendrilA * 0.11 + tendrilB * 0.055 + (filaments - 0.5) * 0.18 + (shred - 0.5) * 0.10);
    riseMask = 1.0 - smoothstep(-0.14, 0.02, riseDist);
    if (riseMask < 0.01) discard;
    riseCrest = smoothstep(-0.20, -0.02, riseDist) * riseMask * (1.0 - smoothstep(0.86, 1.0, uRise)) * (0.45 + 0.55 * sharpRidge);
  }

  float dissMask = 1.0;
  float bodyDissFade = 1.0;
  float tearEdge = 0.0;
  float evapBoost = 0.0;
  if (uDissolve > 0.001) {
    float tearNoise = fbmP6(vec2(vUv.x * 6.0 + vH * 12.0 - t * 2.7, vH * 9.5));
    float shredMix = shred * 0.52 + tearNoise * 0.48;
    float azBreak = sin(vAngle * 3.0 + warpA * 4.2) * 0.22 * uDissolve;
    float backLead = uLayerRole > 0.5 ? 0.16 : 0.0;
    float dissWave = -0.22 + uDissolve * 1.78 + backLead - vH * 0.14 + azBreak;
    dissMask = smoothstep(dissWave - 0.13, dissWave + 0.13, shredMix * 0.88 + filaments * 0.12);
    bodyDissFade = 1.0 - smoothstep(0.24, 0.80, uDissolve);
    evapBoost = smoothstep(0.05, 0.46, uDissolve);
    tearEdge = smoothstep(0.04, 0.22, uDissolve) * (1.0 - smoothstep(0.80, 1.0, uDissolve))
             * smoothstep(0.08, 0.50, dissMask) * (1.0 - smoothstep(0.50, 0.92, dissMask));
  }

  float chaliceZone = smoothstep(0.46, 0.84, vH);
  float footRadiantLift = 1.0 - smoothstep(0.0, 0.20, vH);
  float crownFroth = exp(-pow((vH - 0.80) / 0.22, 2.0)) * (0.28 + 0.36 * carvedTrough);
  float energy = clamp(
    plasmaStream * (0.50 + 0.16 * chaliceZone) +
    fluidDensity * (0.62 + 0.26 * chaliceZone) * (0.44 + 0.68 * carvedTrough) +
    max(-0.18, vWaveRidge * 0.82) +
    crownFroth +
    footRadiantLift * 0.14 +
    riseCrest * 0.42 +
    uHitPulse * 0.09 +
    uEruptSurge * 0.11,
    0.0,
    1.56
  );

  float topAsym = sin(vAngle * 2.0 - t * 2.2) * 0.05 + cos(vAngle * 3.0 + t * 1.6) * 0.03;
  float topBreak = warpA * 0.11 + filaments * 0.10 + topAsym;
  float edgeBreak = mix(0.16, 0.54, uDissolve) + (1.0 - filaments) * 0.14;
  float edgeFeather = smoothstep(edgeBreak * 0.40, edgeBreak + 0.22, vNdv);
  float botFade = smoothstep(0.0, 0.09 + (1.0 - shearedWind) * 0.07, vH);
  float topFade = uLayerRole > 0.5
    ? (1.0 - smoothstep(0.66 - warpA * 0.10, 0.88, vH))
    : (1.0 - smoothstep(0.80 - topBreak - uDissolve * 0.30, 0.98 - uDissolve * 0.24, vH));

  float alpha = edgeFeather * botFade * topFade * riseMask * dissMask * bodyDissFade;
  if (uLayerRole > 0.5) alpha *= 0.86 * (1.0 - smoothstep(0.04, 0.34, uDissolve));
  if (alpha < 0.015) discard;

  float rimBase = clamp(1.0 - vNdv, 0.0, 1.0);
  float rim = rimBase * rimBase;
  float coreAlphaGate = smoothstep(0.32, 0.72, alpha) * (1.0 - evapBoost * 0.74);
  float curveWrap = smoothstep(0.24, 0.54, vNdv);
  float inkCreviceNoise = (1.0 - filaments) * 0.52 + (1.0 - shearedWind) * 0.30 + (1.0 - sharpRidge) * 0.18;
  float inkTearMask = smoothstep(0.48, 0.72, inkCreviceNoise) * smoothstep(0.14, 0.34, vH) * (1.0 - evapBoost * 0.88) * clamp(uInkContrast * 0.82, 0.0, 1.0);

  vec3 cJetInk = uColorInk * 0.14;
  vec3 cInkBase = mix(cJetInk, mix(uColorInk * 0.55, uColorMid * 0.75, 0.55), clamp(1.0 - uInkContrast * 0.82 + evapBoost * 0.88, 0.0, 0.96));
  vec3 cInkValley = mix(cInkBase, mix(uColorMid, uColorPrimary, 0.30), footRadiantLift * 0.38);

  vec3 col = mix(cInkValley, uColorMid * 1.04, smoothstep(0.26, 0.48, energy));
  float jewelBand = smoothstep(0.22, 0.46, energy) * (1.0 - smoothstep(0.48, 0.74, energy));
  col = mix(col, mix(uColorMid, uColorAccent, 0.72) * 1.18, jewelBand * 0.42);
  col = mix(col, uColorPrimary * 1.08, smoothstep(0.46, 0.70, energy));
  float fineSilk = mr2 * microRipple * sharpRidge;
  col = mix(col, mix(uColorPrimary * 1.20, uColorCore, 0.44), (smoothstep(0.70, 0.90, energy) * (0.48 + 0.52 * microRipple) + fineSilk * 0.52) * (0.45 + 0.55 * curveWrap));
  float crestRazor = (smoothstep(0.90, 1.18, energy) * (0.36 + 0.64 * sharpRidge) + smoothstep(1.18, 1.42, energy) * 0.22) * curveWrap;
  col = mix(col, uColorCore, clamp(crestRazor, 0.0, 0.88) * coreAlphaGate);
  col = mix(col, cJetInk, inkTearMask * (1.0 - smoothstep(0.66, 0.92, energy)) * 0.90);

  vec3 vividEdge = mix(mix(cJetInk, uColorMid * 1.05, smoothstep(0.28, 0.52, energy)), uColorPrimary * 1.18, smoothstep(0.48, 0.78, energy));
  col = mix(vividEdge, col, smoothstep(0.18, 0.68, alpha));

  if (uLayerRole > 0.5) {
    col = mix(mix(cJetInk, uColorMid, 0.32), col * 0.72, 0.70);
  }

  vec3 prismRimCol = mix(uColorAccent * 1.32, uColorPrimary * 1.24, smoothstep(0.44, 0.82, energy));
  col = mix(col, prismRimCol, rim * (0.36 + 0.54 * smoothstep(0.28, 0.78, energy)) * 0.62);
  col += mix(uColorPrimary, uColorCore, coreAlphaGate * 0.58) * riseCrest * 0.48;
  col += uColorPrimary * tearEdge * 1.25;

  gl_FragColor = vec4(col * uIntensity * (0.95 + 0.11 * uGlowIntensity), clamp(alpha * 0.98, 0.0, 0.99));
}
`;
	const FRONT_ADD_VERT = `
attribute float aShellId;

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uDissolve;
uniform vec2 uLeanXZ;

varying vec2 vUv;
varying float vH;
varying float vAngle;
varying float vNdv;
varying float vShellId;

${GLSL_SPINE_COMMON}

void main() {
  float theta = atan(position.z, position.x);
  float h = position.y;
  vUv = uv;
  vH = h;
  vAngle = theta;
  vShellId = aShellId;

  float t = uVisualTime * uSpinSpeed;
  float baseR = evalFunnelRadius(h, uFunnelWidth);
  float isCrown = step(0.5, aShellId);

  float r;
  float yH;
  if (isCrown > 0.5) {
    float crestWave = (sin(theta * 2.0 - t * 2.3) * 0.044 + cos(theta * 3.0 + t * 1.8) * 0.024) * smoothstep(0.25, 1.0, uv.y);
    float bell = sin(clamp(uv.y, 0.0, 1.0) * 3.14159265);
    float wave = sin(theta * 2.0 + h * 11.5 - t * 4.4) * 0.042 + cos(theta * 3.0 - t * 2.4) * 0.020;
    r = baseR * (1.03 + 0.055 * bell + wave) * (1.0 + uDissolve * 0.34);
    yH = h + crestWave;
  } else {
    float ribA = sin(theta + h * 11.5 - t * 4.4) * 0.042;
    float ribB = sin(theta * 2.0 + h * 18.0 - t * 5.2) * 0.018;
    float topZone = smoothstep(0.54, 1.0, h);
    float crownUndulate = (sin(theta * 2.0 - t * 2.4) * 0.022 + sin(theta * 3.0 + t * 1.8) * 0.012) * topZone;
    float crownBillow = sin(theta * 2.0 + h * 7.5 - t * 2.8) * 0.036 * topZone;
    float dissolveSpread = uDissolve > 0.001 ? uDissolve * (0.28 + 0.44 * h + 0.18 * sin(theta * 3.0 + t)) : 0.0;
    r = (baseR * 1.04 * (1.0 + ribA + ribB + crownBillow) + 0.02) * (1.0 + dissolveSpread);
    yH = clamp(h + crownUndulate, 0.0, 1.02);
  }

  vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);
  vec3 pos = vec3(spine.x + cos(theta) * r, yH * uHeight, spine.y + sin(theta) * r);

  float rNext = evalFunnelRadius(min(1.0, h + 0.04), uFunnelWidth);
  float slope = (rNext - baseR) / max(0.001, 0.04 * uHeight);
  vec3 objN = normalize(vec3(cos(theta), -slope * 0.62, sin(theta)));

  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  vec3 viewN = normalize(normalMatrix * objN);
  vNdv = abs(dot(viewN, normalize(-mvPos.xyz)));
  gl_Position = projectionMatrix * mvPos;
}
`;
	const FRONT_ADD_FRAG = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRise;
uniform float uDissolve;
uniform float uHitPulse;
uniform float uEruptSurge;
uniform float uShowSlash;
uniform float uShowCrown;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vH;
varying float vAngle;
varying float vNdv;
varying float vShellId;

${GLSL_NOISE_TEX}

void main() {
  float t = uVisualTime * uSpinSpeed;

  if (vShellId > 0.5) {
    // volumetricCrownClouds (strictly convex open crown veil)
    if (uShowCrown < 0.5 || uDissolve > 0.64) discard;
    float rimSoft = pow(smoothstep(0.14, 0.80, vNdv), 1.60);
    float warpA = fbmP3(vec2(vUv.x * 3.0 + vH * 10.5 - t * 2.3, vH * 6.5 - t * 2.6));
    float fil = fbmP6(vec2(vUv.x * 6.0 + vH * 22.0 - t * 4.1 + warpA * 1.6, vH * 12.0 - t * 4.4));
    float topEdgeSculpt = 0.56 + warpA * 0.28 + sin(vAngle * 3.0 - t * 2.2) * 0.10;
    float vertEnv = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(topEdgeSculpt * 0.72, min(1.0, topEdgeSculpt + 0.22), vUv.y));
    float streakA = sin((vUv.x + vH * 6.2 - t * 2.65) * 6.2831853 + warpA * 3.8) * 0.5 + 0.5;
    float streakB = sin((vUv.x * 2.0 + vH * 13.8 - t * 4.10) * 6.2831853 + fil * 3.6) * 0.5 + 0.5;
    float sharp = pow(streakA, 2.5) * 0.60 + pow(streakB, 3.0) * 0.48;

    float riseMask = 1.0;
    if (uRise < 0.999) {
      float riseDist = vH - (uRise * 1.04 - 0.01 + (streakA - 0.5) * 0.14 + (fil - 0.5) * 0.14);
      riseMask = 1.0 - smoothstep(-0.14, 0.02, riseDist);
      if (riseMask < 0.01) discard;
    }

    float dissFade = uDissolve > 0.001 ? ((1.0 - smoothstep(0.08, 0.58, uDissolve)) * smoothstep(0.0, 0.34, fil - uDissolve * 1.32)) : 1.0;
    float density = rimSoft * vertEnv * sharp * (0.45 + 0.85 * fil);
    float alpha = smoothstep(0.18 + uDissolve * 0.48, 0.62 + uDissolve * 0.38, density) * riseMask * dissFade * 0.42;
    if (alpha < 0.012) discard;

    vec3 col = mix(mix(uColorMid, uColorAccent, 0.58) * 1.08, uColorPrimary * 1.14, smoothstep(0.18, 0.56, density));
    col = mix(col, uColorCore, smoothstep(0.66, 0.94, density) * 0.50);
    col *= uIntensity * (0.80 + 0.16 * uGlowIntensity + uHitPulse * 0.12);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.50));
    return;
  }

  // incandescentCoreSlash (2 texture taps total instead of 6 procedural fbmPeriodic loops!)
  if (uShowSlash < 0.5) discard;
  float ends = smoothstep(0.02, 0.12, vH) * (1.0 - smoothstep(0.68, 0.86, vH));
  if (ends < 0.01) discard;

  float warpA = fbmP3(vec2(vUv.x * 3.0 + vH * 10.5 - t * 2.20, vH * 6.2 - t * 2.50));
  float teeth = fbmP4(vec2(vUv.x * 8.0 + vH * 18.0 - t * 4.6, vH * 14.0));
  float riseMask = 1.0;
  float riseCrest = 0.0;
  if (uRise < 0.999) {
    float riseDist = vH - (uRise * 1.04 - 0.01 + sin((vUv.x * 3.0 + vH * 5.6 - t * 4.6) * 6.2831853 + warpA * 4.2) * 0.11 + (teeth - 0.5) * 0.16);
    riseMask = 1.0 - smoothstep(-0.14, 0.02, riseDist);
    if (riseMask < 0.01) discard;
    riseCrest = smoothstep(-0.20, -0.02, riseDist) * riseMask * (1.0 - smoothstep(0.86, 1.0, uRise));
  }

  float dissFade = 1.0;
  if (uDissolve > 0.001) {
    float dissWave = -0.22 + uDissolve * 1.78 - vH * 0.14 + sin(vAngle * 3.0 + warpA * 4.2) * 0.22 * uDissolve;
    dissFade = smoothstep(dissWave - 0.13, dissWave + 0.13, teeth) * (1.0 - smoothstep(0.24, 0.80, uDissolve));
  }

  float edgeFeather = smoothstep(0.14, 0.52, vNdv);
  float slashWave = sin((vUv.x + vH * 6.0 - t * 2.55) * 6.2831853 + warpA * 3.8) * 0.5 + 0.5;
  float sharp = pow(slashWave, 11.5) * (0.58 + 0.86 * teeth) + riseCrest * 0.62;
  float a = smoothstep(0.30 + uDissolve * 0.65, 0.70 + uDissolve * 0.55, sharp * ends) * edgeFeather * riseMask * dissFade;
  a *= (0.56 + 0.20 * uGlowIntensity + uEruptSurge * 0.22);
  if (a < 0.01) discard;

  vec3 col = mix(uColorPrimary, uColorCore, smoothstep(0.42, 0.84, sharp)) * uIntensity * (1.06 + uHitPulse * 0.18 + riseCrest * 0.28);
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.80));
}
`;
	const INNER_SPINE_VERT = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uDissolve;
uniform vec2 uLeanXZ;

varying vec2 vUv;
varying float vH;
varying float vAngle;
varying float vNdv;

${GLSL_SPINE_COMMON}

void main() {
  float theta = atan(position.z, position.x);
  float h = position.y;
  vUv = uv;
  vH = h;
  vAngle = theta;

  float helicalCore = 0.30 + 0.07 * sin(h * 14.0 - uVisualTime * 9.0 * uSpinSpeed + theta * 2.0);
  float r = evalFunnelRadius(h, uFunnelWidth) * helicalCore * (1.0 - uDissolve * 0.42);

  vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);
  vec3 pos = vec3(spine.x + cos(theta) * r, h * uHeight, spine.y + sin(theta) * r);

  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  vec3 viewN = normalize(normalMatrix * normalize(vec3(cos(theta), 0.0, sin(theta))));
  vNdv = abs(dot(viewN, normalize(-mvPos.xyz)));
  gl_Position = projectionMatrix * mvPos;
}
`;
	const INNER_SPINE_FRAG = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRise;
uniform float uEruptSurge;
uniform float uDissolve;
uniform float uHitPulse;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;

varying vec2 vUv;
varying float vH;
varying float vAngle;
varying float vNdv;

${GLSL_NOISE_TEX}

void main() {
  float t = uVisualTime * uSpinSpeed;
  float n1 = fbmP3(vec2(vUv.x * 3.0 + vH * 6.0 - t * 4.2, vH * 4.6 - t * 3.8));
  float n2 = fbmP6(vec2(vUv.x * 6.0 - vH * 4.0 - t * 2.8, vH * 6.2 - t * 4.6));
  float helixA = pow(sin((vUv.x * 2.0 + vH * 7.2 - t * 4.2) * 6.2831853 + n1 * 3.0) * 0.5 + 0.5, 2.2);
  float helixB = pow(sin((vUv.x * 3.0 + vH * 12.0 - t * 5.6) * 6.2831853 + n2 * 2.8) * 0.5 + 0.5, 2.6);
  float pulse = clamp(n1 * 0.42 + n2 * 0.34 + helixA * 0.56 + helixB * 0.42 + uEruptSurge * 0.28, 0.0, 1.55);

  float riseMask = 1.0;
  float riseCrest = 0.0;
  if (uRise < 0.999) {
    float riseDist = vH - (uRise * 1.04 + 0.02 + sin(vAngle * 3.0 + vH * 5.2 - t * 4.6) * 0.10 + (n1 - 0.5) * 0.12);
    riseMask = 1.0 - smoothstep(-0.12, 0.02, riseDist);
    if (riseMask < 0.01) discard;
    riseCrest = smoothstep(-0.22, -0.02, riseDist) * riseMask * (1.0 - smoothstep(0.86, 1.0, uRise));
  }

  float vMask = smoothstep(0.0, 0.05, vH) * (1.0 - smoothstep(0.76, 0.97, vH));
  float dissFade = uDissolve > 0.001 ? (1.0 - smoothstep(0.0, 0.54, uDissolve + (1.0 - vH) * 0.18)) : 1.0;

  vec3 col = mix(uColorMid, uColorPrimary, smoothstep(0.22, 0.52, pulse));
  col = mix(col, uColorCore, smoothstep(0.56, 0.88, pulse) * 0.92 + riseCrest * 0.35);
  col *= uIntensity * (0.98 + 0.24 * uGlowIntensity + uHitPulse * 0.24 + riseCrest * 0.42);

  float alpha = pow(vNdv, 1.15) * vMask * riseMask * dissFade * smoothstep(0.24, 0.72, pulse) * (0.24 + riseCrest * 0.42);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
}
`;
	const HELICAL_RIBBON_VERT = `
attribute vec4 aRibbonA; // hStart, hEnd, thetaStart, turns
attribute vec4 aRibbonB; // radiusMult, halfWidth, tiltAngle, speedPhase
attribute vec4 aRibbonC; // radialArch, variant, speedMult, opacityWeight
attribute float aRibbonKind;

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uDissolve;
uniform vec2 uLeanXZ;

varying vec2 vUv;
varying float vS;
varying float vSide;
varying float vH;
varying float vAngle;
varying float vVariant;
varying float vOpacity;
varying float vZRel;
varying float vPerpRatio;
varying float vKind;

${GLSL_SPINE_COMMON}

void main() {
  float s = position.x;
  float side = position.y;
  vUv = uv;
  vS = s;
  vSide = side;
  vKind = aRibbonKind;

  float hStart = aRibbonA.x;
  float hEnd = aRibbonA.y;
  float theta0 = aRibbonA.z;
  float turns = aRibbonA.w;
  float rMult = aRibbonB.x;
  float halfW = aRibbonB.y;
  float tilt = aRibbonB.z;
  float phase = aRibbonB.w;
  float radialArch = aRibbonC.x;
  vVariant = aRibbonC.y;
  float spdMult = aRibbonC.z;
  vOpacity = aRibbonC.w;

  float t = uVisualTime * uSpinSpeed;
  float isInk = step(0.5, vKind) * (1.0 - step(1.5, vKind));
  float isRising = step(1.5, vKind) * (1.0 - step(2.5, vKind));
  float isScythe = step(2.5, vKind) * (1.0 - step(3.5, vKind));
  float isMach = step(3.5, vKind);

  float spinRate = isInk > 0.5 ? 3.0 : (isMach > 0.5 ? 6.4 : (isScythe > 0.5 ? 3.9 : 4.7));
  float theta = theta0 - s * turns * 6.2831853 - t * spinRate * spdMult;
  vAngle = theta;

  float h = mix(hStart, hEnd, s);
  if (isRising > 0.5) {
    float cyc = fract(phase + t * 0.58 * spdMult);
    h = clamp(0.04 + cyc * 0.88 + sin(s * 6.2831853) * tilt * 0.11, 0.02, 0.98);
    vOpacity *= smoothstep(0.0, 0.14, cyc) * (1.0 - smoothstep(0.76, 1.0, cyc));
  } else if (isMach > 0.5) {
    h = clamp(hStart + sin(theta + phase * 6.2831853 + t * 0.85) * tilt, 0.08, 0.97);
  }
  vH = h;

  float funnelR = evalFunnelRadius(h, uFunnelWidth);
  float isCrownFin = isInk * smoothstep(0.60, 0.72, hStart);
  float archCurve = (isCrownFin > 0.5 || isScythe > 0.5)
    ? pow(max(0.0, sin(pow(clamp(s, 0.0, 1.0), 0.62) * 3.14159265)), 0.75)
    : sin(s * 3.14159265);
  float arch = archCurve * radialArch * (isScythe > 0.5 ? (0.72 + 0.28 * uFunnelWidth) : 1.0);
  float dissFling = uDissolve > 0.001 ? uDissolve * (0.55 + 1.05 * h + 0.40 * sin(theta * 2.0 + vVariant * 6.2831853)) : 0.0;
  float r = funnelR * rMult + arch + dissFling;

  float asymCallig = sin(pow(clamp(s, 0.0, 1.0), 0.65) * 3.14159265);
  float sickleHook = sin(pow(clamp(s, 0.0, 1.0), 0.64) * 3.14159265);
  float tipTaper = (isRising > 0.5 || isMach > 0.5)
    ? (0.38 + 0.62 * sin(s * 6.2831853 + phase * 6.2831853))
    : ((isCrownFin > 0.5 || isScythe > 0.5)
        ? pow(max(0.0, sickleHook), isScythe > 0.5 ? 0.72 : 0.58)
        : pow(max(0.0, asymCallig), isInk > 0.5 ? 1.48 : 1.35));

  float w = halfW * tipTaper * (1.0 - uDissolve * 0.26);

  vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);
  vec3 radialDir = vec3(cos(theta), 0.0, sin(theta));
  vec3 widthDir = normalize(mix(vec3(0.0, 1.0, 0.0), radialDir, clamp(isMach > 0.5 ? 0.54 : tilt, -0.95, 0.95)));
  float sideOffset = isCrownFin > 0.5 ? ((side + 0.48) * w) : (side * w);
  vec3 pos = vec3(
    spine.x + radialDir.x * r,
    h * uHeight + uDissolve * 0.20 * vVariant * (1.0 - isCrownFin),
    spine.y + radialDir.z * r
  ) + widthDir * sideOffset;

  vec4 mvSpine = modelViewMatrix * vec4(spine.x, h * uHeight, spine.y, 1.0);
  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  vZRel = (mvPos.z - mvSpine.z) / max(0.45, r);
  vPerpRatio = length(mvPos.xy - mvSpine.xy) / max(0.35, funnelR);

  gl_Position = projectionMatrix * mvPos;
}
`;
	const HELICAL_RIBBON_FRAG = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uIntensity;
uniform float uInkContrast;
uniform float uGlowIntensity;
uniform float uRise;
uniform float uDissolve;
uniform float uHitPulse;
uniform float uEruptSurge;
uniform float uShowBright;
uniform float uShowInk;
uniform float uShowRising;
uniform float uShowScythe;
uniform float uShowMach;
uniform float uDepthPass;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorInk;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vS;
varying float vSide;
varying float vH;
varying float vAngle;
varying float vVariant;
varying float vOpacity;
varying float vZRel;
varying float vPerpRatio;
varying float vKind;

${GLSL_NOISE_TEX}

void main() {
  // Fast early depth-pass & layer-toggle rejection BEFORE texture fetches!
  if (vKind > 0.5 && vKind < 1.5) {
    if (uShowInk < 0.5 || uDissolve > 0.52) discard;
    if (uDepthPass < -0.5 && vZRel > 0.06) discard;
    if (uDepthPass > 0.5 && vZRel < -0.06) discard;
  } else if (vKind > 3.5) {
    if (uShowMach < 0.5) discard;
  } else if (vKind > 2.5) {
    if (uShowScythe < 0.5) discard;
  } else if (vKind > 1.5) {
    if (uShowRising < 0.5) discard;
  } else {
    if (uShowBright < 0.5) discard;
  }

  float t = uVisualTime * uSpinSpeed;
  float crossDist = abs(vSide);

  float n1 = fbmTex(vec2(vS * 5.2 - t * 2.8 + vVariant * 7.3, vUv.y * 2.2 + vVariant * 3.1));
  float n2 = fbmTexAlt(vec2(vS * 9.6 - t * 4.2 + vVariant * 11.7, vUv.y * 3.4));

  float riseMask = 1.0;
  float riseCrest = 0.0;
  if (uRise < 0.999) {
    float riseDist = vH - (uRise * 1.04 - 0.01 + sin(vAngle * 3.0 + vH * 4.8 - t * 4.6) * 0.11 + (n1 - 0.5) * 0.16);
    riseMask = 1.0 - smoothstep(-0.14, 0.02, riseDist);
    if (riseMask < 0.01) discard;
    riseCrest = smoothstep(-0.22, -0.02, riseDist) * riseMask * (1.0 - smoothstep(0.86, 1.0, uRise));
  }

  float dissMask = 1.0;
  float lateRibbonFade = 1.0;
  if (uDissolve > 0.001) {
    float azBreak = sin(vAngle * 3.0 + vVariant * 6.2831853) * 0.24 * uDissolve;
    float dissWave = -0.22 + uDissolve * 1.88 - vH * 0.14 + azBreak;
    dissMask = smoothstep(dissWave - 0.14, dissWave + 0.14, n2 * 0.60 + n1 * 0.40);
    lateRibbonFade = 1.0 - smoothstep(0.42, 0.76, uDissolve);
  }
  float ends = smoothstep(0.0, 0.14, vS) * (1.0 - smoothstep(0.86, 1.0, vS));

  if (vKind > 0.5 && vKind < 1.5) {
    float passMask = uDepthPass < -0.5
      ? (1.0 - smoothstep(-0.06, 0.06, vZRel))
      : (uDepthPass > 0.5 ? smoothstep(-0.06, 0.06, vZRel) : 1.0);
    float earlyFade = 1.0 - smoothstep(0.10, 0.50, uDissolve);
    float isCrownFin = smoothstep(0.58, 0.68, vH) * step(vVariant, 0.22);
    float outerSilhouette = smoothstep(0.86, 1.10, vPerpRatio);
    float finFrontSoft = isCrownFin > 0.5 ? max(outerSilhouette, 1.0 - smoothstep(-0.08, 0.26, vZRel)) : 1.0;
    float finEnds = isCrownFin > 0.5 ? (smoothstep(0.0, 0.24, vS) * (1.0 - smoothstep(0.74, 1.0, vS))) : ends;

    float raggedDist = crossDist + (n1 - 0.5) * mix(0.46, 0.22, isCrownFin) + (n2 - 0.5) * mix(0.24, 0.12, isCrownFin);
    float inkShape = 1.0 - smoothstep(mix(0.36, 0.64, isCrownFin), mix(0.80, 0.94, isCrownFin), raggedDist);
    float brush = mix(smoothstep(0.22, 0.54, n1 * 0.60 + n2 * 0.50 + 0.12), 0.92 + 0.08 * n1, isCrownFin);
    float alpha = inkShape * brush * finEnds * riseMask * dissMask * earlyFade * vOpacity * passMask * finFrontSoft * clamp(0.76 + uInkContrast * 0.28, 0.0, 1.0);
    if (alpha < 0.025) discard;

    float rimHighlight = smoothstep(0.74, 0.90, crossDist) * (1.0 - smoothstep(0.92, 0.99, crossDist));
    vec3 col = mix(uColorInk * 0.10, mix(uColorInk * 0.26, uColorMid * 0.35, 0.20), n2 * 0.28);
    col = mix(col, mix(uColorAccent, uColorPrimary, 0.62) * 1.18, rimHighlight * (0.42 + 0.30 * isCrownFin));
    gl_FragColor = vec4(col, clamp(alpha * 0.99, 0.0, 0.99));
    return;
  }

  float behindCore = (1.0 - smoothstep(-0.18, 0.12, vZRel)) * (1.0 - smoothstep(0.70, 1.06, vPerpRatio));
  float coreOcc = 1.0 - behindCore * 0.84;

  if (vKind > 3.5) {
    float dashA = smoothstep(0.28, 0.78, sin((vS * 3.0 - t * 2.4 + vVariant * 6.0) * 6.2831853 + n1 * 3.2) * 0.5 + 0.5);
    float dashB = smoothstep(0.44, 0.88, sin((vS * 7.0 - t * 4.2 + vVariant * 9.0) * 6.2831853 + n2 * 2.6) * 0.5 + 0.5);
    float razorEdge = exp(-pow((vSide - 0.16), 2.0) * 6.6) + exp(-crossDist * crossDist * 2.4) * 0.44;
    float speedArcs = dashA * 0.68 + dashB * 0.56;
    float alpha = razorEdge * speedArcs * riseMask * dissMask * lateRibbonFade * vOpacity * coreOcc * (0.56 + 0.24 * uGlowIntensity + riseCrest * 0.34);
    if (alpha < 0.012) discard;

    vec3 col = mix(uColorAccent * 1.18, uColorPrimary * 1.12, smoothstep(0.20, 0.68, razorEdge + n1 * 0.22));
    col = mix(col, uColorCore, smoothstep(0.76, 1.12, razorEdge) * 0.74);
    col *= uIntensity * (1.12 + uHitPulse * 0.22 + uEruptSurge * 0.20);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.84));
    return;
  }

  if (vKind > 2.5) {
    float leadEdge = exp(-pow((vSide - 0.58), 2.0) * 16.0);
    float bladeBody = smoothstep(-0.96, 0.52, vSide) * (1.0 - smoothstep(0.58, 0.98, vSide));
    float wakeFray = smoothstep(0.20, 0.72, n1 * 0.62 + n2 * 0.50 + leadEdge * 0.60);
    float scytheShape = bladeBody * wakeFray * 0.64 + leadEdge * 1.06;
    float alpha = scytheShape * ends * riseMask * dissMask * lateRibbonFade * vOpacity * coreOcc * (0.56 + 0.22 * uGlowIntensity + riseCrest * 0.26);
    if (alpha < 0.014) discard;

    vec3 wakeCol = mix(uColorMid, uColorAccent * 1.26, smoothstep(-0.65, 0.22, vSide));
    vec3 col = mix(wakeCol, uColorPrimary * 1.14, smoothstep(0.20, 0.66, scytheShape + n1 * 0.18));
    col = mix(col, uColorCore, clamp(leadEdge * 0.82 + smoothstep(0.76, 0.96, n2) * 0.16, 0.0, 0.82));
    col *= uIntensity * (1.06 + uHitPulse * 0.20 + uEruptSurge * 0.22);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.82));
    return;
  }

  if (vKind > 1.5) {
    float core = pow(max(0.0, 1.0 - crossDist), 2.15);
    float breakup = smoothstep(0.24, 0.68, n1 * 0.65 + n2 * 0.45);
    float alpha = core * breakup * riseMask * dissMask * lateRibbonFade * vOpacity * coreOcc * (0.48 + 0.24 * uGlowIntensity + riseCrest * 0.36);
    if (alpha < 0.01) discard;
    vec3 col = mix(uColorPrimary, uColorCore, smoothstep(0.36, 0.80, core)) * uIntensity * (1.12 + uHitPulse * 0.24 + riseCrest * 0.34);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
    return;
  }

  float blade = exp(-crossDist * crossDist * 2.8) * (1.0 - smoothstep(0.66 - n1 * 0.14, 0.96, crossDist));
  float hotCore = exp(-crossDist * crossDist * 9.5);
  float alpha = blade * ends * riseMask * dissMask * lateRibbonFade * vOpacity * coreOcc * (0.74 + 0.22 * uGlowIntensity);
  if (alpha < 0.015) discard;

  vec3 col = mix(uColorMid, uColorPrimary, smoothstep(0.14, 0.56, blade + n1 * 0.28));
  col = mix(col, uColorCore, clamp(hotCore * 0.96 + smoothstep(0.62, 0.88, n2) * 0.30 + riseCrest * 0.28, 0.0, 0.92));
  col *= uIntensity * (1.10 + uHitPulse * 0.18 + riseCrest * 0.24);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
}
`;
	const LIGHTNING_VERT = `
attribute vec4 aBoltA;
attribute vec4 aBoltB;
attribute vec4 aBoltC;

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uDissolve;
uniform vec2 uLeanXZ;
uniform float uShowStem;
uniform float uShowCanopy;

varying float vS;
varying float vSide;
varying float vH;
varying float vSeed;
varying float vBright;

${GLSL_SPINE_COMMON}
${GLSL_VERT_HASH}

vec3 evalSmoothHelixLocal(float s, float hStart, float hEnd, float theta0, float turns, float rMult, float spdMult, float t) {
  float h = mix(hStart, hEnd, s);
  float theta = theta0 - s * turns * 6.2831853 - t * (3.4 * spdMult);
  float r = evalFunnelRadius(h, uFunnelWidth) * rMult + uDissolve * 0.48;
  vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);
  return vec3(spine.x + cos(theta) * r, h * uHeight, spine.y + sin(theta) * r);
}

vec3 evalJaggedOffsetLocal(float s, float theta0, float turns, float jitterAmp, float seed, float spdMult, float kinks, float isCanopy, float stepT, float t) {
  float theta = theta0 - s * turns * 6.2831853 - t * (3.4 * spdMult);
  float uSeg = s * kinks;
  float i0 = floor(uSeg);
  float i1 = i0 + 1.0;
  float f = fract(uSeg);

  float radBias = mix(0.50, 0.58, isCanopy);
  float jR0 = (hash21(vec2(i0 + seed * 3.1, stepT * 1.37 + seed)) - radBias) * 1.85;
  float jR1 = (hash21(vec2(i1 + seed * 3.1, stepT * 1.37 + seed)) - radBias) * 1.85;
  float jY0 = (hash21(vec2(i0 + seed * 7.7, stepT * 2.13 + seed * 1.9)) - 0.5) * 2.0;
  float jY1 = (hash21(vec2(i1 + seed * 7.7, stepT * 2.13 + seed * 1.9)) - 0.5) * 2.0;
  float jT0 = (hash21(vec2(i0 + seed * 11.3, stepT * 0.91 + seed * 2.7)) - 0.5) * 2.0;
  float jT1 = (hash21(vec2(i1 + seed * 11.3, stepT * 0.91 + seed * 2.7)) - 0.5) * 2.0;

  float env = pow(max(0.0, sin(s * 3.14159265)), mix(1.0, 1.65, isCanopy));
  float jR = mix(jR0, jR1, f) * jitterAmp * env * mix(1.0, 0.68, isCanopy);
  float jY = mix(jY0, jY1, f) * jitterAmp * 0.68 * env;
  float jT = mix(jT0, jT1, f) * jitterAmp * 0.52 * env;

  vec3 radial = vec3(cos(theta), 0.0, sin(theta));
  vec3 tangXZ = vec3(-radial.z, 0.0, radial.x);
  return radial * jR + tangXZ * jT + vec3(0.0, jY, 0.0);
}

void main() {
  float s = position.x;
  float side = position.y;
  vS = s;
  vSide = side;

  float hStart = aBoltA.x;
  float hEnd = aBoltA.y;
  float theta0 = aBoltA.z;
  float turns = aBoltA.w;
  float rMult = aBoltB.x;
  float halfW = aBoltB.y;
  float jitterAmp = aBoltB.z;
  float seed = aBoltB.w;
  float isCanopy = aBoltC.x;
  float spdMult = aBoltC.y;
  float kinks = aBoltC.z;
  float bright = aBoltC.w;

  float layerMask = mix(uShowStem, uShowCanopy, step(0.5, isCanopy));
  vSeed = seed;
  vH = mix(hStart, hEnd, s);

  if (layerMask < 0.5) {
    vBright = 0.0;
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float t = uVisualTime * uSpinSpeed;
  float stepT = floor(uVisualTime * 16.0);

  float sPrev = max(0.0, s - 0.022);
  float sNext = min(1.0, s + 0.022);
  vec3 baseLocal = evalSmoothHelixLocal(s, hStart, hEnd, theta0, turns, rMult, spdMult, t);
  vec3 jaggedOff = evalJaggedOffsetLocal(s, theta0, turns, jitterAmp, seed, spdMult, kinks, isCanopy, stepT, t);
  vec3 pPrevL = evalSmoothHelixLocal(sPrev, hStart, hEnd, theta0, turns, rMult, spdMult, t)
              + evalJaggedOffsetLocal(sPrev, theta0, turns, jitterAmp * 0.45, seed, spdMult, kinks, isCanopy, stepT, t);
  vec3 pNextL = evalSmoothHelixLocal(sNext, hStart, hEnd, theta0, turns, rMult, spdMult, t)
              + evalJaggedOffsetLocal(sNext, theta0, turns, jitterAmp * 0.45, seed, spdMult, kinks, isCanopy, stepT, t);

  vec3 centerW = (modelMatrix * vec4(baseLocal + jaggedOff, 1.0)).xyz;
  vec3 prevW = (modelMatrix * vec4(pPrevL, 1.0)).xyz;
  vec3 nextW = (modelMatrix * vec4(pNextL, 1.0)).xyz;

  vec3 tangW = nextW - prevW;
  float tLen = length(tangW);
  tangW = tLen > 0.0001 ? (tangW / tLen) : vec3(0.0, 1.0, 0.0);

  vec3 toCam = cameraPosition - centerW;
  float distToCam = length(toCam);
  vec3 viewDir = distToCam > 0.0001 ? (toCam / distToCam) : vec3(0.0, 0.0, 1.0);

  vec3 sideW = cross(viewDir, tangW);
  float sLen = length(sideW);
  if (sLen < 0.04) {
    sideW = cross(vec3(0.0, 1.0, 0.0), tangW);
    sLen = length(sideW);
  }
  sideW = sLen > 0.0001 ? (sideW / sLen) : vec3(1.0, 0.0, 0.0);

  float env = sin(s * 3.14159265);
  float worldScale = length(modelMatrix[0].xyz);
  float baseW = halfW * (0.42 + 0.58 * pow(max(0.0, env), 0.70)) * worldScale;
  float w = max(baseW, distToCam * 0.0056 * (0.38 + 0.62 * env));
  vec3 finalW = centerW + sideW * (side * w);

  vec2 spineL = evalSpineXZ(vH, uVisualTime, uSwayAmount, uLeanXZ);
  vec4 mvSpine = modelViewMatrix * vec4(spineL.x, vH * uHeight, spineL.y, 1.0);
  vec4 mvFinal = viewMatrix * vec4(finalW, 1.0);
  float funnelR = evalFunnelRadius(vH, uFunnelWidth);
  float zRel = (mvFinal.z - mvSpine.z) / max(0.45, funnelR);
  float perpRatio = length(mvFinal.xy - mvSpine.xy) / max(0.35, funnelR);
  float behindCore = (1.0 - smoothstep(-0.18, 0.12, zRel)) * (1.0 - smoothstep(0.72, 1.08, perpRatio));
  float coreOcc = 1.0 - behindCore * 0.82;

  float boltStrobe = 0.58 + 0.42 * step(0.22, hash21(vec2(floor(seed + 0.5), stepT)));
  vBright = bright * layerMask * boltStrobe * coreOcc;
  gl_Position = projectionMatrix * mvFinal;
}
`;
	const LIGHTNING_FRAG = `
uniform float uVisualTime;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRise;
uniform float uDissolve;
uniform float uEruptSurge;
uniform float uHitPulse;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

varying float vS;
varying float vSide;
varying float vH;
varying float vSeed;
varying float vBright;

void main() {
  if (vBright < 0.01) discard;
  float riseMask = uRise < 0.999 ? (1.0 - smoothstep(-0.10, 0.03, vH - (uRise * 1.04 - 0.03))) : 1.0;
  if (riseMask < 0.01) discard;

  float segPulse = smoothstep(0.08, 0.52, sin(vS * 7.5 + floor(vSeed + 0.5) - uVisualTime * 9.8) * 0.5 + 0.5);
  float earlyOff = 1.0 - smoothstep(0.06, 0.52, uDissolve);
  float ends = smoothstep(0.0, 0.14, vS) * (1.0 - smoothstep(0.86, 1.0, vS));

  float crossDist = abs(vSide);
  float halo = exp(-crossDist * crossDist * 2.5);
  float wire = exp(-crossDist * crossDist * 5.8);

  float alpha = halo * ends * riseMask * segPulse * earlyOff * vBright * (0.68 + 0.22 * uGlowIntensity + uEruptSurge * 0.28);
  if (alpha < 0.018) discard;

  vec3 outerC = mix(uColorMid, uColorAccent, 0.40);
  vec3 col = mix(outerC, uColorPrimary, smoothstep(0.18, 0.64, halo));
  col = mix(col, uColorCore, clamp(wire * 1.18, 0.0, 1.0));
  col *= uIntensity * (1.16 + uHitPulse * 0.24 + uEruptSurge * 0.30);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
}
`;
	const GROUND_PLANE_VERT = `
uniform float uHitRadiusScale;
uniform float uFunnelWidth;
uniform float uDissolve;

varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = position;
  float widthBoost = mix(1.0, max(1.0, uFunnelWidth * 0.84), 0.72);
  float scale = uHitRadiusScale * widthBoost * (1.0 - uDissolve * 0.22);
  pos.x *= scale;
  pos.z *= scale;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;
	const GROUND_MAELSTROM_FRAG = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uIntensity;
uniform float uInkContrast;
uniform float uGlowIntensity;
uniform float uRise;
uniform float uEruptSurge;
uniform float uDissolve;
uniform float uHitPulse;
uniform float uShowMaelstrom;
uniform float uShowCracks;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorInk;

varying vec2 vUv;

${GLSL_NOISE_TEX}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 0.98) discard;

  float t = uVisualTime * uSpinSpeed;
  float ang = atan(p.y, p.x);
  float normAng = (ang / 6.2831853) + 0.5;
  float groundReveal = uRise < 0.999 ? (1.0 - smoothstep(uRise * 3.8 - 0.14, uRise * 3.8 + 0.14, r)) : 1.0;
  if (groundReveal < 0.01) discard;

  vec3 totalCol = vec3(0.0);
  float totalAlpha = 0.0;

  if (uShowMaelstrom > 0.5) {
    float n = fbmP6(vec2(normAng * 6.0 - t * 1.7, r * 5.8 - t * 2.2));
    float turb = fbmP4(vec2(normAng * 4.0 + n * 1.35 - t * 1.25, r * 4.8 - t * 1.85));
    float sharpTurb = pow(clamp(1.0 - abs(turb * 2.0 - 1.0), 0.0, 1.0), 1.9);

    float logR = log(r + 0.095);
    float armA = pow(sin(ang * 2.0 + logR * 5.8 - t * 6.8 + turb * 3.4) * 0.5 + 0.5, 2.3);
    float fineSpiral = pow(sin(ang * 3.0 + logR * 13.8 - t * 9.2 + turb * 4.0) * 0.5 + 0.5, 2.1);
    float microGroove = smoothstep(0.22, 0.78, sin(ang * 2.0 + logR * 21.5 - t * 10.8 + n * 4.8) * 0.5 + 0.5);
    float heroArc = pow(sin(ang + 0.65 + logR * 2.3 - t * 3.4 + turb * 2.0) * 0.5 + 0.5, 1.85);
    float coreThroat = exp(-r * r * 14.0) * (0.58 + 0.36 * fineSpiral);

    float carvedHero = (armA * 0.68 + fineSpiral * 0.58) * (0.42 + 0.58 * microGroove);
    float brightSpiral = clamp(carvedHero * (0.38 + 0.74 * heroArc) + sharpTurb * 0.14 * heroArc + coreThroat * 0.72, 0.0, 1.24);

    float spiralFlare = pow(armA, 1.25) * 0.22 + turb * 0.16 + heroArc * 0.10;
    float outerCut = clamp(0.60 + spiralFlare, 0.58, 0.96);
    float radialEnv = 1.0 - smoothstep(0.46, outerCut, r);
    float spiralInkBreak = smoothstep(0.32, 0.78, (1.0 - armA) * 0.56 + turb * 0.58 + (1.0 - microGroove) * 0.22);
    float outerInkRing = smoothstep(0.44, 0.68, r) * (1.0 - smoothstep(0.56, outerCut, r)) * spiralInkBreak;
    float deepTrench = (smoothstep(0.16, 0.64, (1.0 - armA) * 0.62 + (1.0 - microGroove) * 0.28 + turb * 0.44) * smoothstep(0.14, 0.32, r) * radialEnv) + outerInkRing * 1.02;

    float dissCut = uDissolve > 0.001 ? (1.0 - smoothstep(0.08, 0.66, uDissolve + (1.0 - turb) * 0.22)) : 1.0;
    float life = groundReveal * dissCut;
    float maelAlpha = clamp((brightSpiral * 0.94 * radialEnv + deepTrench * (0.64 + 0.34 * uInkContrast)) * life, 0.0, 0.96);

    float dissGlow = uDissolve > 0.001 ? smoothstep(0.18, 0.62, uDissolve) : 0.0;
    float coreAlphaGate = smoothstep(0.52, 0.86, maelAlpha) * (1.0 - smoothstep(0.16, 0.58, uDissolve));
    vec3 darkTrenchCol = mix(uColorInk * 0.16, mix(uColorInk * 0.40, uColorMid * 0.65, 0.34 + dissGlow * 0.52), turb * 0.38 + dissGlow * 0.55);
    vec3 energyCol = mix(uColorMid * 1.06, uColorPrimary * 1.12, smoothstep(0.20, 0.58, brightSpiral));
    energyCol = mix(energyCol, uColorCore, (smoothstep(0.88, 1.12, brightSpiral) * 0.88 * (1.0 - r * 0.22) + uEruptSurge * 0.14) * coreAlphaGate);
    energyCol *= uIntensity * (0.98 + 0.13 * uGlowIntensity + uHitPulse * 0.13);

    totalCol = mix(darkTrenchCol, energyCol, clamp(smoothstep(0.22, 0.50, brightSpiral) + dissGlow * 0.48, 0.0, 1.0));
    vec3 outerEdgeTint = mix(uColorInk * 0.20, uColorMid * 0.92, smoothstep(0.26, 0.62, brightSpiral));
    totalCol = mix(outerEdgeTint, totalCol, smoothstep(0.14, 0.62, maelAlpha));
    totalAlpha = maelAlpha;
  }

  if (uShowCracks > 0.5 && uDissolve < 0.60) {
    float radialMask = smoothstep(0.10, 0.24, r) * (1.0 - smoothstep(0.58, 0.94, r));
    if (radialMask > 0.01) {
      float warp1 = fbmP6(vec2(normAng * 6.0, r * 4.4));
      float warp2 = fbmP6(vec2(normAng * 12.0 + warp1 * 1.6, r * 7.2));
      float azCluster = smoothstep(0.24, 0.82, fbmP3(vec2(normAng * 3.0 + 1.3, r * 2.2)));

      float f1 = clamp(1.0 - abs(sin(ang * 4.0 + warp1 * 4.6 + r * 3.2)), 0.0, 1.0);
      float f2 = clamp(1.0 - abs(sin(ang * 7.0 - warp2 * 5.2 - r * 5.4)), 0.0, 1.0);
      float f1_2 = f1 * f1; float f1_4 = f1_2 * f1_2; float f1_8 = f1_4 * f1_4;
      float crack1 = f1_8 * f1_8;
      float f2_2 = f2 * f2; float f2_4 = f2_2 * f2_2; float f2_8 = f2_4 * f2_4;
      float crack2 = f2_8 * f2_8 * f2_4 * f2_2 * smoothstep(0.22, 0.64, r);
      float crackEnergy = clamp((crack1 * 1.25 + crack2 * 0.90) * (0.35 + 0.95 * azCluster), 0.0, 1.55) * radialMask;

      float crackLife = groundReveal * (1.0 - smoothstep(0.06, 0.56, uDissolve));
      float flare = 0.62 + uEruptSurge * 1.65 + uHitPulse * 0.54;
      float crackA = clamp(crackEnergy * crackLife * flare * (0.68 + 0.28 * uGlowIntensity), 0.0, 0.96);

      if (crackA > 0.014) {
        vec3 crackCol = mix(uColorMid, uColorPrimary, smoothstep(0.14, 0.44, crackEnergy));
        crackCol = mix(crackCol, uColorCore, smoothstep(0.46, 0.84, crackEnergy) * 0.96);
        crackCol *= uIntensity * (1.24 + uEruptSurge * 0.52);

        totalCol = totalAlpha > 0.01 ? (totalCol + crackCol * crackA) : crackCol;
        totalAlpha = clamp(max(totalAlpha, crackA) + crackA * 0.35, 0.0, 0.97);
      }
    }
  }

  if (totalAlpha < 0.015) discard;
  gl_FragColor = vec4(totalCol, totalAlpha);
}
`;
	const GROUND_SPIRAL_VERT = `
attribute vec4 aArcA;
attribute vec4 aArcB;
attribute vec4 aArcC;
attribute float aArcKind;

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uHitRadiusScale;
uniform float uFunnelWidth;
uniform float uDissolve;

varying vec2 vUv;
varying float vS;
varying float vSide;
varying float vBright;
varying float vArcId;
varying float vKind;

void main() {
  float s = position.x;
  float side = position.y;
  vUv = uv;
  vS = s;
  vSide = side;
  vKind = aArcKind;

  float widthBoost = mix(1.0, max(1.0, uFunnelWidth * 0.84), 0.72);
  float groundScale = uHitRadiusScale * widthBoost;
  float rStart = aArcA.x * groundScale;
  float rEnd = aArcA.y * groundScale;
  float theta0 = aArcA.z;
  float sweep = aArcA.w;
  float width = aArcB.x * groundScale;
  float lift0 = aArcB.y;
  float lift1 = aArcB.z;
  float phase = aArcB.w;
  float bank = aArcC.x;
  float spdMult = aArcC.y;
  vBright = aArcC.z;
  vArcId = aArcC.w;

  float t = uVisualTime * uSpinSpeed;
  float dissolveScale = 1.0 - uDissolve * (vKind > 1.5 ? -0.18 : 0.30);

  float flowS = s;
  if (vKind > 0.5 && vKind < 1.5) {
    float cyc = fract(phase + t * 0.90 * spdMult);
    flowS = clamp(s * 0.64 + cyc * 0.54 - 0.08, 0.0, 1.0);
    vBright *= smoothstep(0.0, 0.16, cyc) * (1.0 - smoothstep(0.74, 1.0, cyc));
  }

  float organicR = 1.0 + sin(flowS * 6.2831853 + vArcId * 6.2831853) * 0.075;
  float r = mix(rStart, rEnd, flowS) * organicR * dissolveScale;
  float spinDir = (vKind > 0.5 && vKind < 1.5) ? -2.9 : -4.4;
  float theta = theta0 + flowS * sweep + t * spinDir * spdMult;

  float liftCurve = (vKind < 0.5) ? pow(flowS, 1.55) : pow(flowS, 1.25);
  float lift = mix(lift0, lift1, liftCurve);
  float innerTaper = (vKind < 0.5) ? (1.0 - flowS * 0.54) : 1.0;
  float taper = pow(max(0.0, sin(s * 3.14159265)), (vKind > 1.5) ? 1.40 : 1.05) * innerTaper;
  float w = width * taper * (1.0 - uDissolve * 0.26);

  vec3 radial = vec3(cos(theta), 0.0, sin(theta));
  vec3 spanDir = normalize(mix(radial, vec3(0.0, 1.0, 0.0), clamp(bank + (vKind < 0.5 ? flowS * 0.24 : 0.0), 0.0, 0.85)));
  vec3 pos = radial * r + vec3(0.0, lift, 0.0) + spanDir * (side * w * 0.5);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;
	const GROUND_SPIRAL_FRAG = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRise;
uniform float uEruptSurge;
uniform float uDissolve;
uniform float uHitPulse;
uniform float uShowCrescents;
uniform float uShowSuction;
uniform float uShowFoam;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vS;
varying float vSide;
varying float vBright;
varying float vArcId;
varying float vKind;

${GLSL_NOISE_TEX}

void main() {
  if (vKind > 1.5) {
    if (uShowFoam < 0.5) discard;
  } else if (vKind > 0.5) {
    if (uShowSuction < 0.5) discard;
  } else {
    if (uShowCrescents < 0.5 || uDissolve > 0.64) discard;
  }

  float t = uVisualTime * uSpinSpeed;
  float crossDist = abs(vSide);

  float n1 = fbmTex(vec2(vS * 3.8 - t * 2.6 + vArcId * 7.1, vUv.y * 1.8 + vArcId * 3.7));
  float n2 = fbmTexAlt(vec2(vS * 6.8 - t * 3.6 + vArcId * 2.9, vUv.y * 2.4));

  float riseArc = uRise < 0.999 ? smoothstep(0.0, 0.28, uRise * 1.85 - (1.0 - vS) * 0.34) : 1.0;
  float dissCut = uDissolve > 0.001 ? smoothstep(-0.20 + uDissolve * 1.68 - 0.16, -0.20 + uDissolve * 1.68 + 0.16, n1 * 0.65 + n2 * 0.35) : 1.0;

  if (vKind > 1.5) {
    float ends = smoothstep(0.0, 0.22, vS) * (1.0 - smoothstep(0.78, 1.0, vS));
    float softCross = exp(-crossDist * crossDist * 3.6);
    float wispy = smoothstep(0.26, 0.74, n1 * 0.55 + n2 * 0.55);
    float alpha = wispy * softCross * ends * dissCut * riseArc * vBright * (0.42 + 0.16 * uGlowIntensity);
    if (alpha < 0.01) discard;
    vec3 col = mix(uColorMid, uColorPrimary, smoothstep(0.24, 0.70, n1));
    col = mix(col, uColorCore, smoothstep(0.68, 0.94, n2) * 0.68);
    col *= uIntensity * 0.96;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.76));
    return;
  }

  if (vKind > 0.5) {
    float ends = smoothstep(0.0, 0.14, vS) * (1.0 - smoothstep(0.84, 1.0, vS));
    float core = exp(-crossDist * crossDist * 3.8);
    float alpha = core * ends * dissCut * riseArc * vBright * (0.64 + 0.24 * uGlowIntensity + uEruptSurge * 0.30);
    if (alpha < 0.01) discard;
    vec3 col = mix(uColorAccent, uColorPrimary, smoothstep(0.12, 0.70, vS));
    col = mix(col, uColorCore, core * vS * 0.84);
    col *= uIntensity * 1.12;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
    return;
  }

  float crescentEnds = smoothstep(0.0, 0.22, vS) * (1.0 - smoothstep(0.68, 1.0, vS));
  float crescentDiss = 1.0 - smoothstep(0.06, 0.60, uDissolve);
  float streak = 0.62 + 0.38 * sin((vUv.y * 2.5 + n2 * 1.45 - t * 1.2) * 6.2831853);
  float ridge = exp(-crossDist * crossDist * 3.6);
  float hotCore = exp(-crossDist * crossDist * 11.0);
  float alpha = ridge * streak * crescentEnds * dissCut * crescentDiss * riseArc * clamp(vBright, 0.0, 1.0) * (0.66 + 0.18 * uGlowIntensity);
  if (alpha < 0.014) discard;

  float hotSpot = smoothstep(0.08, 0.54, vS) * (1.0 - smoothstep(0.66, 0.96, vS));
  vec3 col = mix(uColorMid, uColorPrimary, smoothstep(0.16, 0.56, ridge * streak + n2 * 0.32));
  col = mix(col, uColorCore, clamp(hotCore * (0.72 + 0.26 * hotSpot) + uHitPulse * 0.14 + uEruptSurge * 0.20, 0.0, 0.94));
  col *= uIntensity * 1.04;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
}
`;
	const SHOCK_RING_VERT = `
uniform float uHitRadiusScale;
uniform float uShockProgress;

varying vec2 vUv;
varying float vR;

void main() {
  vUv = uv;
  vR = uv.y;
  vec3 pos = position;
  float expand = mix(0.32, 2.50, pow(max(0.0, uShockProgress), 0.52)) * uHitRadiusScale;
  pos.x *= expand;
  pos.z *= expand;
  pos.y += (1.0 - uShockProgress) * 0.24 * uv.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;
	const SHOCK_RING_FRAG = `
uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uShockProgress;
uniform float uShockAlpha;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;

varying vec2 vUv;
varying float vR;

${GLSL_NOISE_TEX}

void main() {
  if (uShockAlpha <= 0.008) discard;
  float t = uVisualTime * uSpinSpeed;
  float ang = vUv.x * 6.2831853;
  float logR = log(vR + 0.14);

  float w1 = fbmP5(vec2(vUv.x * 5.0 - t * 2.4, vR * 3.4 - uShockProgress * 2.6));
  float w2 = fbmP3(vec2(vUv.x * 9.0 + w1 * 1.8 - t * 3.4, vR * 5.6 - uShockProgress * 3.8));

  float arcA = pow(smoothstep(0.28, 0.88, sin(ang * 2.0 + logR * 4.4 - t * 6.6 + w1 * 3.4) * 0.5 + 0.5), 1.55);
  float arcB = pow(smoothstep(0.34, 0.90, sin(ang * 3.0 + 1.8 + logR * 6.8 - t * 8.4 + w2 * 3.2) * 0.5 + 0.5), 1.85);
  float heroGap = smoothstep(0.18, 0.72, sin(ang - t * 3.2 + w1 * 3.0) * 0.5 + 0.5);

  float jaggedR = vR + (w1 - 0.5) * 0.18 + (w2 - 0.5) * 0.10;
  float frontSlash = exp(-pow((jaggedR - 0.80) / 0.046, 2.0)) * arcA * (0.25 + 0.85 * heroGap) * (0.45 + 0.75 * w2);
  float innerSlash = exp(-pow((jaggedR - 0.56) / 0.070, 2.0)) * arcB * (0.40 + 0.70 * w1) * 0.88;
  float wakeStreaks = smoothstep(0.18, 0.78, vR) * (1.0 - smoothstep(0.76, 0.96, vR)) * (arcA * 0.55 + arcB * 0.50) * w2 * 0.76;

  float shape = frontSlash * 1.25 + innerSlash + wakeStreaks;
  float alpha = shape * uShockAlpha * (0.78 + 0.24 * uGlowIntensity);
  if (alpha < 0.016) discard;

  vec3 col = mix(uColorMid, uColorPrimary, smoothstep(0.14, 0.48, shape));
  col = mix(col, uColorCore, clamp(frontSlash * 0.92 + innerSlash * 0.42, 0.0, 1.0));
  col *= uIntensity * (1.20 + 0.20 * uGlowIntensity);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
}
`;
	const AURA_GPU_VERT = `
attribute vec4 aSeedA; // kind, theta0, hOrR, sz
attribute vec2 aSeedB; // ph, auraBoost

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uRise;
uniform float uDissolve;
uniform float uEruptSurge;
uniform float uSeedOffset;
uniform vec2 uLeanXZ;

varying vec2 vUv;
varying float vAlpha;
varying float vKind;
varying vec2 vRotCS;

${GLSL_SPINE_COMMON}

void main() {
  vUv = uv;
  float kind = aSeedA.x;
  float theta0 = aSeedA.y + uSeedOffset;
  float hOrR = aSeedA.z;
  float sz = aSeedA.w;
  float ph = aSeedB.x;
  float auraBoost = aSeedB.y;
  vKind = kind;
  float rot = kind * 6.2831853 + uVisualTime * 0.28;
  vRotCS = vec2(cos(rot), sin(rot));

  float t = uVisualTime * uSpinSpeed;
  float riseFront = uRise * 1.06 + 0.04;
  float auraDissolve = 1.0 - smoothstep(0.08, 0.92, uDissolve);
  vec3 center;
  float scale;
  float alpha;

  if (kind >= 0.5) {
    float theta = theta0 - t * 0.36;
    float r = hOrR * max(0.88, uFunnelWidth) * (1.0 + uDissolve * 0.28);
    float y = 0.75 + ph * 2.15;
    float hNorm = clamp(y / max(0.1, uHeight), 0.0, 1.0);
    float hGate = smoothstep(hNorm - 0.12, hNorm + 0.14, riseFront);
    float pulse = 0.86 + 0.14 * sin(uVisualTime * 2.1 + ph * 6.2831853);
    center = vec3(cos(theta) * r, y, sin(theta) * r);
    scale = sz * uFunnelWidth * (0.96 + uDissolve * 0.22);
    alpha = hGate * auraDissolve * pulse * (0.20 + uEruptSurge * 0.06) * auraBoost;
  } else {
    float h = hOrR;
    float theta = theta0 - t * 0.62;
    float funR = evalFunnelRadius(h, uFunnelWidth);
    float r = funR * 0.45;
    vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);
    float hGate = smoothstep(h - 0.10, h + 0.12, riseFront);
    float pulse = 0.86 + 0.14 * sin(uVisualTime * 2.8 + ph * 6.2831853);
    center = vec3(spine.x + cos(theta) * r, h * uHeight, spine.y + sin(theta) * r);
    scale = sz * 0.68 + funR * 1.55;
    alpha = hGate * auraDissolve * pulse * (0.068 + uEruptSurge * 0.05) * auraBoost;
  }

  vAlpha = alpha;
  if (alpha <= 0.004) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }
  vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
  float worldScale = length(modelMatrix[0].xyz);
  mvCenter.xy += position.xy * (scale * worldScale);
  gl_Position = projectionMatrix * mvCenter;
}
`;
	const AURA_SPRITE_FRAG = `
uniform float uVisualTime;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uHitPulse;
uniform float uEruptSurge;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vAlpha;
varying float vKind;
varying vec2 vRotCS;

${GLSL_NOISE_TEX}

void main() {
  if (uGlowIntensity <= 0.005 || vAlpha <= 0.004) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 >= 1.0) discard;

  float edgeZero = 1.0 - smoothstep(0.18, 1.0, r2);
  float gauss = exp(-r2 * 3.15) * edgeZero;

  vec2 nuv = vec2(p.x * vRotCS.x - p.y * vRotCS.y, p.x * vRotCS.y + p.y * vRotCS.x) * 0.35 + vec2(vKind * 1.25);
  float mistMod = 0.78 + 0.22 * texture2D(uNoiseTex, nuv).b;

  float glowScale = clamp(uGlowIntensity, 0.0, 2.0);
  float alpha = gauss * mistMod * vAlpha * glowScale;
  if (alpha < 0.003) discard;

  vec3 col = (vKind >= 0.5)
    ? mix(uColorMid, uColorAccent, 0.62)
    : mix(uColorMid, uColorPrimary, 0.62);
  col *= uIntensity * (0.94 + uHitPulse * 0.16 + uEruptSurge * 0.22);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.44));
}
`;
	const DEBRIS_GPU_VERT = `
attribute vec4 aSeedA; // ph, theta0, rPad, spd
attribute vec3 aSeedB; // scBase, tumble, rank

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uRise;
uniform float uDissolve;
uniform float uDensity;
uniform float uSeedOffset;
uniform vec2 uLeanXZ;

varying vec3 vNormalV;
varying vec3 vViewDir;

${GLSL_SPINE_COMMON}

mat3 rotXYZ(vec3 e) {
  float cx = cos(e.x), sx = sin(e.x);
  float cy = cos(e.y), sy = sin(e.y);
  float cz = cos(e.z), sz = sin(e.z);
  return mat3(
    cy * cz, sx * sy * cz + cx * sz, -cx * sy * cz + sx * sz,
    -cy * sz, -sx * sy * sz + cx * cz, cx * sy * sz + sx * cz,
    sy, -sx * cy, cx * cy
  );
}

void main() {
  if (aSeedB.z > uDensity) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float t = uVisualTime * uSpinSpeed;
  float ph = fract(aSeedA.x + uSeedOffset * 0.15915494);
  float theta0 = aSeedA.y + uSeedOffset;
  float rPad = aSeedA.z;
  float spd = aSeedA.w;
  float scBase = aSeedB.x;
  float tumble = aSeedB.y;

  float riseFront = uRise * 1.06 + 0.04;
  float debrisDiss = 1.0 - smoothstep(0.20, 0.80, uDissolve);
  float cyc = fract(ph + t * spd);
  float h = clamp(0.03 + cyc * 0.93, 0.02, 0.97);
  float hGate = smoothstep(h - 0.08, h + 0.10, riseFront);
  float env = smoothstep(0.0, 0.12, cyc) * (1.0 - smoothstep(0.78, 1.0, cyc)) * hGate * debrisDiss;
  float sc = scBase * env;

  if (sc < 0.012) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float theta = theta0 + cyc * 10.2 - t * (3.8 + spd * 2.6);
  float r = evalFunnelRadius(h, uFunnelWidth) * rPad + uDissolve * (1.25 + h * 1.35);
  vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);
  vec3 center = vec3(spine.x + cos(theta) * r, h * uHeight, spine.y + sin(theta) * r);

  mat3 R = rotXYZ(vec3(t * tumble * 0.70 + ph * 6.0, t * tumble * 0.58 + theta, t * tumble * 0.48));
  vec3 localScaled = position * vec3(sc * 0.78, sc * 0.46, sc * 0.68);
  vec3 worldLocal = center + R * localScaled;

  vec4 mvPos = modelViewMatrix * vec4(worldLocal, 1.0);
  vNormalV = normalize(normalMatrix * (R * normal));
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;
	const DEBRIS_FRAG = `
uniform float uIntensity;
uniform float uInkContrast;
uniform float uGlowIntensity;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorInk;

varying vec3 vNormalV;
varying vec3 vViewDir;

void main() {
  float ndv = clamp(abs(dot(normalize(vNormalV), normalize(vViewDir))), 0.0, 1.0);
  float rim = pow(1.0 - ndv, 2.10);
  float topLight = clamp(vNormalV.y * 0.5 + 0.5, 0.0, 1.0);

  vec3 body = mix(uColorInk * 0.10, mix(uColorInk * 0.24, uColorMid * 0.34, 0.24), topLight * 0.36 + (1.0 - clamp(uInkContrast * 0.76, 0.0, 0.94)) * 0.20);
  vec3 col = body + mix(uColorPrimary, vec3(0.95, 0.99, 1.0), rim * 0.45) * rim * (0.72 + 0.24 * uGlowIntensity) * uIntensity;
  gl_FragColor = vec4(col, 0.99);
}
`;
	const COMET_GPU_VERT = `
attribute vec4 aSeedA; // ph, theta0, rMult, spd
attribute vec4 aSeedB; // len, bandBias, bright, rank

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uRise;
uniform float uDissolve;
uniform float uHitPulse;
uniform float uEruptSurge;
uniform float uDensity;
uniform float uSeedOffset;
uniform vec2 uLeanXZ;

varying vec2 vUv;
varying float vBright;
varying float vFade;

${GLSL_SPINE_COMMON}

void main() {
  vUv = uv;
  vBright = aSeedB.z;
  float fade = 1.0 - smoothstep(0.32, 0.96, uDissolve);
  vFade = fade;

  if (aSeedB.w > uDensity || fade < 0.01) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float t = uVisualTime * uSpinSpeed;
  float ph = fract(aSeedA.x + uSeedOffset * 0.15915494);
  float theta0 = aSeedA.y + uSeedOffset;
  float rMult = aSeedA.z;
  float spd = aSeedA.w;
  float len = aSeedB.x;
  float bandBias = aSeedB.y;

  float riseFront = uRise * 1.06 + 0.04;
  float cyc = fract(ph + t * spd);
  float h = clamp(0.04 + cyc * 0.88 + bandBias * 0.08, 0.03, 0.96);
  float hGate = smoothstep(h - 0.08, h + 0.10, riseFront);
  float env = smoothstep(0.0, 0.12, cyc) * (1.0 - smoothstep(0.76, 1.0, cyc)) * hGate * fade;

  if (env < 0.02) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float theta = theta0 + cyc * 11.5 - t * (4.8 + spd * 2.6);
  float r = evalFunnelRadius(h, uFunnelWidth) * rMult + uDissolve * (1.15 + h * 1.25);
  vec2 spine = evalSpineXZ(h, uVisualTime, uSwayAmount, uLeanXZ);

  float cosT = cos(theta);
  float sinT = sin(theta);
  vec3 center = vec3(spine.x + cosT * r, h * uHeight, spine.y + sinT * r);

  vec3 radial = vec3(cosT, 0.0, sinT);
  vec3 tang = normalize(vec3(sinT, 0.24, -cosT));
  vec3 upDir = normalize(cross(radial, tang));
  vec3 radOrtho = normalize(cross(tang, upDir));

  float arcScale = len * (0.94 + 0.30 * uHitPulse + 0.26 * uEruptSurge) * env;
  vec3 worldLocal = center
    + tang * (position.x * arcScale)
    + upDir * (position.y * (0.92 * env))
    + radOrtho * (position.z * arcScale);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(worldLocal, 1.0);
}
`;
	const COMET_FRAG = `
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uEruptSurge;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;

varying vec2 vUv;
varying float vBright;
varying float vFade;

void main() {
  float tailToHead = smoothstep(0.0, 0.78, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
  float across = (vUv.y - 0.5) * 2.0;
  float haloGlow = exp(-across * across * 2.6);
  float coreGlow = exp(-across * across * 7.8);
  float mask = tailToHead * haloGlow;
  if (mask < 0.015) discard;

  vec3 tint = mix(uColorMid, uColorPrimary, smoothstep(0.08, 0.60, vUv.x));
  vec3 col = mix(tint, uColorCore, smoothstep(0.32, 0.84, vUv.x) * coreGlow) * uIntensity * (1.26 + 0.26 * uGlowIntensity + uEruptSurge * 0.30);
  float alpha = mask * vFade * (0.76 + 0.24 * vBright);
  if (alpha < 0.014) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
}
`;
	const MOTE_GPU_VERT = `
attribute vec4 aSeedA; // ph, theta0, rDist, riseRate
attribute vec3 aSeedB; // sz, tw, rank

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uSwayAmount;
uniform float uFunnelWidth;
uniform float uHeight;
uniform float uRise;
uniform float uDissolve;
uniform float uHitPulse;
uniform float uDensity;
uniform float uSeedOffset;
uniform vec2 uLeanXZ;

varying vec2 vUv;
varying float vAlpha;
varying float vSeed;

${GLSL_SPINE_COMMON}

void main() {
  vUv = uv;
  float tw = aSeedB.y;
  vSeed = tw;

  if (aSeedB.z > uDensity) {
    vAlpha = 0.0;
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float t = uVisualTime * uSpinSpeed;
  float ph = fract(aSeedA.x + uSeedOffset * 0.15915494);
  float theta0 = aSeedA.y + uSeedOffset;
  float rDist = aSeedA.z;
  float riseRate = aSeedA.w;
  float sz = aSeedB.x;

  float riseFront = uRise * 1.06 + 0.04;
  float moteDiss = 1.0 - smoothstep(0.36, 0.99, uDissolve);
  float cyc = fract(ph + t * riseRate);
  float h = 0.05 + cyc * 0.90;
  float hGate = smoothstep(h + 0.04, h + 0.24, riseFront);
  float twinkle = 0.62 + 0.38 * sin(uVisualTime * (4.4 + tw * 5.0) + tw * 19.0);
  float env = smoothstep(0.0, 0.14, cyc) * (1.0 - smoothstep(0.76, 1.0, cyc)) * hGate * moteDiss * twinkle;

  vAlpha = env;
  if (env <= 0.005) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float theta = theta0 - t * (0.55 + riseRate * 1.65) + cyc * 2.4;
  float r = rDist * max(0.88, uFunnelWidth * 0.96) + uDissolve * 1.45;
  vec2 spine = evalSpineXZ(h * 0.6, uVisualTime, uSwayAmount * 0.5, uLeanXZ * 0.5);
  vec3 center = vec3(
    spine.x + cos(theta) * r,
    h * uHeight * 0.98 + sin(uVisualTime * 1.8 + tw * 8.0) * 0.14,
    spine.y + sin(theta) * r
  );

  vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
  float worldScale = length(modelMatrix[0].xyz);
  float scale = sz * (0.94 + 0.24 * uHitPulse) * worldScale;
  mvCenter.xy += position.xy * scale;
  gl_Position = projectionMatrix * mvCenter;
}
`;
	const WAKE_GPU_VERT = `
attribute vec4 aSeedA; // ph, theta0, rBase, sz
attribute vec2 aSeedB; // sd, rank

uniform float uVisualTime;
uniform float uSpinSpeed;
uniform float uHitRadiusScale;
uniform float uRise;
uniform float uDissolve;
uniform float uDensity;
uniform float uSeedOffset;
uniform vec2 uLeanXZ;

varying vec2 vUv;
varying float vAlpha;
varying float vSeed;

void main() {
  vUv = uv;
  vSeed = aSeedB.x;

  if (aSeedB.y > uDensity) {
    vAlpha = 0.0;
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float wakeLife = smoothstep(0.02, 0.28, uRise) * (1.0 - smoothstep(0.20, 0.80, uDissolve));
  float t = uVisualTime * uSpinSpeed;
  float ph = fract(aSeedA.x + uSeedOffset * 0.15915494);
  float theta0 = aSeedA.y + uSeedOffset;
  float rBase = aSeedA.z;
  float sz = aSeedA.w;

  float cyc = fract(ph + t * 0.38);
  float env = smoothstep(0.0, 0.16, cyc) * (1.0 - smoothstep(0.64, 1.0, cyc)) * wakeLife;
  vAlpha = env;

  if (env <= 0.005) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }

  float theta = theta0 - t * 1.65 + cyc * 1.7;
  float r = rBase * uHitRadiusScale * (0.76 + cyc * 0.60);
  vec3 center = vec3(
    cos(theta) * r - uLeanXZ.x * 2.25 * cyc,
    0.18 + cyc * 0.62,
    sin(theta) * r - uLeanXZ.y * 2.25 * cyc
  );

  vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
  float worldScale = length(modelMatrix[0].xyz);
  float scale = sz * uHitRadiusScale * (0.76 + cyc * 0.58) * worldScale;
  mvCenter.xy += position.xy * scale;
  gl_Position = projectionMatrix * mvCenter;
}
`;
	const BILLBOARD_PARTICLE_FRAG = `
uniform float uVisualTime;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uParticleMode; // 0=4-point jewel stars (Add), 1=ground wake mist plumes (Normal)
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorInk;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vAlpha;
varying float vSeed;

${GLSL_NOISE_TEX}

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 >= 1.0) discard;
  float d = sqrt(r2);

  if (uParticleMode > 0.5) {
    float rot = vSeed * 6.2831853 + uVisualTime * (0.55 + vSeed * 0.35);
    float c = cos(rot), s = sin(rot);
    vec2 ruv = vec2(p.x * c - p.y * s, p.x * s + p.y * c) * 0.55 + vec2(vSeed * 2.25);
    float puffNoise = texture2D(uNoiseTex, ruv).b;
    float puff = pow(max(0.0, 1.0 - d), 1.95) * smoothstep(0.38, 0.84, puffNoise);
    float alpha = puff * vAlpha * 0.30;
    if (alpha < 0.01) discard;
    vec3 col = mix(mix(uColorInk, uColorMid, 0.34), uColorMid * 0.92, smoothstep(0.38, 0.84, puffNoise));
    gl_FragColor = vec4(col, alpha);
    return;
  }

  float core = exp(-r2 * 52.0);
  float halo = exp(-r2 * 5.6) * (0.56 + 0.32 * clamp(uGlowIntensity, 0.0, 2.0));
  float glint = exp(-abs(p.x) * 32.0) * exp(-abs(p.y) * 4.2) + exp(-abs(p.y) * 32.0) * exp(-abs(p.x) * 4.2);
  glint *= step(0.50, vSeed) * 0.86;

  float shape = (core * 1.24 + halo * 0.76 + glint) * (1.0 - smoothstep(0.68, 1.0, d));
  float alpha = clamp(shape * vAlpha * 0.96, 0.0, 0.98);
  if (alpha < 0.008) discard;

  vec3 outerTint = mix(uColorAccent * 1.15, uColorPrimary, fract(vSeed * 3.17));
  vec3 col = mix(outerTint, uColorCore, clamp(core * 1.44 + glint * 0.92, 0.0, 1.0)) * uIntensity;
  gl_FragColor = vec4(col, alpha);
}
`;
	function createEnergyTornadoEffect(specOrOptions = {}, maybeOptions) {
		const isSpecObject = maybeOptions !== void 0 || specOrOptions && typeof specOrOptions === "object" && typeof specOrOptions.id === "string";
		const specObj = isSpecObject && specOrOptions && typeof specOrOptions === "object" ? specOrOptions : null;
		const rawOptions = (isSpecObject ? maybeOptions || {} : specOrOptions || {}) || {};
		const settings = normalizeEnergyTornadoOptions(specObj && Number.isFinite(specObj.seed) && rawOptions.seed === void 0 ? {
			...rawOptions,
			seed: specObj.seed
		} : rawOptions, rawOptions?.renderer || null);
		const callbacks = {
			onPhaseChange: typeof rawOptions.onPhaseChange === "function" ? rawOptions.onPhaseChange : null,
			onDamageWindowStart: typeof rawOptions.onDamageWindowStart === "function" ? rawOptions.onDamageWindowStart : null,
			onHitTick: typeof rawOptions.onHitTick === "function" ? rawOptions.onHitTick : null,
			onDamageWindowEnd: typeof rawOptions.onDamageWindowEnd === "function" ? rawOptions.onDamageWindowEnd : null,
			onComplete: typeof rawOptions.onComplete === "function" ? rawOptions.onComplete : null
		};
		const noiseTex = acquireSharedNoiseTexture();
		const poolQuality = settings.quality;
		const assets = acquireQualityBundle(poolQuality);
		const group = new three.Group();
		group.name = "energy-tornado-vfx";
		const bodyGroup = new three.Group();
		bodyGroup.name = "energy-tornado-body";
		group.add(bodyGroup);
		const ownedMaterials = [];
		const allMeshes = [];
		const layerEnabled = Object.create(null);
		for (let i = 0; i < ENERGY_TORNADO_LAYERS.length; i++) layerEnabled[ENERGY_TORNADO_LAYERS[i]] = true;
		const seedOffset = ((settings.seed - ENERGY_TORNADO_DEFAULTS.seed) % 1e4 + 1e4) % 1e4 * .0062831853;
		const sharedUniforms = {
			uNoiseTex: { value: noiseTex },
			uVisualTime: { value: 0 },
			uSpinSpeed: { value: settings.spinSpeed },
			uSwayAmount: { value: settings.swayAmount },
			uFunnelWidth: { value: settings.funnelWidth },
			uHeight: { value: settings.hitHeight },
			uRise: { value: 0 },
			uEruptSurge: { value: 0 },
			uDissolve: { value: 0 },
			uHitPulse: { value: 0 },
			uDensity: { value: settings.density },
			uSeedOffset: { value: seedOffset },
			uHitRadiusScale: { value: settings.hitRadius / ENERGY_TORNADO_DEFAULTS.hitRadius },
			uLeanXZ: { value: new three.Vector2(0, 0) },
			uIntensity: { value: settings.intensity },
			uInkContrast: { value: settings.inkContrast },
			uGlowIntensity: { value: settings.glowIntensity },
			uColorCore: { value: new three.Color(settings.colorCore) },
			uColorPrimary: { value: new three.Color(settings.colorPrimary) },
			uColorMid: { value: new three.Color(settings.colorMid) },
			uColorInk: { value: new three.Color(settings.colorInk) },
			uColorAccent: { value: new three.Color(settings.colorAccent) }
		};
		const makeMat = (opts) => {
			const m = new three.ShaderMaterial({
				fog: false,
				toneMapped: false,
				...opts
			});
			ownedMaterials.push(m);
			return m;
		};
		const registerMesh = (geo, mat, name, renderOrder) => {
			const mesh = new three.Mesh(geo, mat);
			mesh.name = name;
			mesh.renderOrder = renderOrder;
			mesh.frustumCulled = settings.frustumCulled;
			bodyGroup.add(mesh);
			allMeshes.push(mesh);
			return mesh;
		};
		const coreBackMat = makeMat({
			vertexShader: FUNNEL_VERT,
			fragmentShader: CORE_FUNNEL_FRAG,
			uniforms: {
				...sharedUniforms,
				uRadiusMult: { value: .99 },
				uRadiusOffset: { value: -.02 },
				uSheathMult: { value: 1.24 },
				uLayerRole: { value: 1 },
				uShowCore: { value: 1 },
				uShowSheath: { value: 0 }
			},
			transparent: true,
			depthWrite: false,
			side: three.BackSide,
			blending: three.NormalBlending
		});
		const coreBackMesh = registerMesh(assets.coreBackGeo, coreBackMat, "coreFunnelColumnBack", 11);
		const coreAndSheathMat = makeMat({
			vertexShader: FUNNEL_VERT,
			fragmentShader: CORE_FUNNEL_FRAG,
			uniforms: {
				...sharedUniforms,
				uRadiusMult: { value: 1 },
				uRadiusOffset: { value: 0 },
				uSheathMult: { value: 1.09 },
				uLayerRole: { value: 0 },
				uShowCore: { value: 1 },
				uShowSheath: { value: 1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.NormalBlending
		});
		const coreAndSheathMesh = registerMesh(assets.coreAndSheathGeo, coreAndSheathMat, "coreFunnelAndMistSheath", 13);
		const frontAddMat = makeMat({
			vertexShader: FRONT_ADD_VERT,
			fragmentShader: FRONT_ADD_FRAG,
			uniforms: {
				...sharedUniforms,
				uShowSlash: { value: 1 },
				uShowCrown: { value: 1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.AdditiveBlending
		});
		const frontAddMesh = registerMesh(assets.frontAddGeo, frontAddMat, "incandescentSlashAndCrown", 15);
		const innerSpineMat = makeMat({
			vertexShader: INNER_SPINE_VERT,
			fragmentShader: INNER_SPINE_FRAG,
			uniforms: { ...sharedUniforms },
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const innerSpineMesh = registerMesh(assets.innerSpineGeo, innerSpineMat, "innerPlasmaSpine", 12);
		const brightAndRisingMat = makeMat({
			vertexShader: HELICAL_RIBBON_VERT,
			fragmentShader: HELICAL_RIBBON_FRAG,
			uniforms: {
				...sharedUniforms,
				uShowBright: { value: 1 },
				uShowInk: { value: 0 },
				uShowRising: { value: 1 },
				uShowScythe: { value: 1 },
				uShowMach: { value: 1 },
				uDepthPass: { value: 0 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const brightAndRisingMesh = registerMesh(assets.brightAndRisingGeo, brightAndRisingMat, "brightWindAndRisingRings", 20);
		const darkInkBackMat = makeMat({
			vertexShader: HELICAL_RIBBON_VERT,
			fragmentShader: HELICAL_RIBBON_FRAG,
			uniforms: {
				...sharedUniforms,
				uShowBright: { value: 0 },
				uShowInk: { value: 1 },
				uShowRising: { value: 0 },
				uShowScythe: { value: 0 },
				uShowMach: { value: 0 },
				uDepthPass: { value: -1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending
		});
		const darkInkBackMesh = registerMesh(assets.darkInkGeo, darkInkBackMat, "darkInkStormFinsBack", 10);
		const darkInkFrontMat = makeMat({
			vertexShader: HELICAL_RIBBON_VERT,
			fragmentShader: HELICAL_RIBBON_FRAG,
			uniforms: {
				...sharedUniforms,
				uShowBright: { value: 0 },
				uShowInk: { value: 1 },
				uShowRising: { value: 0 },
				uShowScythe: { value: 0 },
				uShowMach: { value: 0 },
				uDepthPass: { value: 1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending
		});
		const darkInkFrontMesh = registerMesh(assets.darkInkGeo, darkInkFrontMat, "darkInkStormFins", 18);
		const lightningMat = makeMat({
			vertexShader: LIGHTNING_VERT,
			fragmentShader: LIGHTNING_FRAG,
			uniforms: {
				...sharedUniforms,
				uShowStem: { value: 1 },
				uShowCanopy: { value: 1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const lightningMesh = registerMesh(assets.lightningGeo, lightningMat, "stemAndCanopyLightning", 22);
		const groundBaseMat = makeMat({
			vertexShader: GROUND_PLANE_VERT,
			fragmentShader: GROUND_MAELSTROM_FRAG,
			uniforms: {
				...sharedUniforms,
				uShowMaelstrom: { value: 1 },
				uShowCracks: { value: 1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending
		});
		const groundBaseMesh = registerMesh(assets.groundPlaneGeo, groundBaseMat, "groundMaelstromAndCracks", 6);
		groundBaseMesh.position.y = .02;
		const groundSweepMat = makeMat({
			vertexShader: GROUND_SPIRAL_VERT,
			fragmentShader: GROUND_SPIRAL_FRAG,
			uniforms: {
				...sharedUniforms,
				uShowCrescents: { value: 1 },
				uShowSuction: { value: 1 },
				uShowFoam: { value: 1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const groundSweepMesh = registerMesh(assets.groundSweepGeo, groundSweepMat, "groundCrescentsSuctionAndFoam", 8);
		const shockRingMat = makeMat({
			vertexShader: SHOCK_RING_VERT,
			fragmentShader: SHOCK_RING_FRAG,
			uniforms: {
				...sharedUniforms,
				uShockProgress: { value: 0 },
				uShockAlpha: { value: 0 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const shockRingMesh = registerMesh(assets.shockRingGeo, shockRingMat, "groundDualShockwaveRings", 21);
		const auraMat = makeMat({
			vertexShader: AURA_GPU_VERT,
			fragmentShader: AURA_SPRITE_FRAG,
			uniforms: { ...sharedUniforms },
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const auraMesh = registerMesh(assets.auraGeo, auraMat, "outerCobaltAuraHalo", 9);
		const cometMat = makeMat({
			vertexShader: COMET_GPU_VERT,
			fragmentShader: COMET_FRAG,
			uniforms: { ...sharedUniforms },
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const cometMesh = registerMesh(assets.cometGeo, cometMat, "cometEnergySparks", 21);
		const debrisMat = makeMat({
			vertexShader: DEBRIS_GPU_VERT,
			fragmentShader: DEBRIS_FRAG,
			uniforms: { ...sharedUniforms },
			transparent: false,
			depthWrite: true,
			side: three.FrontSide
		});
		const debrisMesh = registerMesh(assets.debrisGeo, debrisMat, "swirlingDebrisChips", 16);
		const moteMat = makeMat({
			vertexShader: MOTE_GPU_VERT,
			fragmentShader: BILLBOARD_PARTICLE_FRAG,
			uniforms: {
				...sharedUniforms,
				uParticleMode: { value: 0 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending
		});
		const moteMesh = registerMesh(assets.moteGeo, moteMat, "floatingStarMotes", 25);
		const wakeMat = makeMat({
			vertexShader: WAKE_GPU_VERT,
			fragmentShader: BILLBOARD_PARTICLE_FRAG,
			uniforms: {
				...sharedUniforms,
				uParticleMode: { value: 1 }
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending
		});
		const wakeMesh = registerMesh(assets.wakeGeo, wakeMat, "groundWakeDustTrails", 7);
		function syncBatchedLayerVisibility(shockAlphaNow = shockRingMat.uniforms.uShockAlpha.value, riseNow = sharedUniforms.uRise.value, dissolveNow = sharedUniforms.uDissolve.value) {
			const coreAlive = dissolveNow <= .8;
			const coreVisible = Boolean(layerEnabled.coreFunnelColumn) && coreAlive;
			const sheathVisible = Boolean(layerEnabled.outerWindMistSheath) && dissolveNow <= .26;
			coreBackMesh.visible = coreVisible;
			coreAndSheathMat.uniforms.uShowCore.value = coreVisible ? 1 : 0;
			coreAndSheathMat.uniforms.uShowSheath.value = sheathVisible ? 1 : 0;
			coreAndSheathMesh.visible = coreVisible || sheathVisible;
			const slashVisible = Boolean(layerEnabled.incandescentCoreSlash) && coreAlive;
			const crownVisible = Boolean(layerEnabled.volumetricCrownClouds) && dissolveNow <= .64;
			frontAddMat.uniforms.uShowSlash.value = slashVisible ? 1 : 0;
			frontAddMat.uniforms.uShowCrown.value = crownVisible ? 1 : 0;
			frontAddMesh.visible = slashVisible || crownVisible;
			innerSpineMesh.visible = Boolean(layerEnabled.innerPlasmaSpine) && dissolveNow <= .56;
			const ribbonsAlive = dissolveNow <= .78;
			brightAndRisingMat.uniforms.uShowBright.value = layerEnabled.brightWindRibbons ? 1 : 0;
			brightAndRisingMat.uniforms.uShowRising.value = layerEnabled.risingWindCutRings ? 1 : 0;
			brightAndRisingMat.uniforms.uShowScythe.value = layerEnabled.outerVortexScytheArcs ? 1 : 0;
			brightAndRisingMat.uniforms.uShowMach.value = layerEnabled.tiltedMachShearRings ? 1 : 0;
			brightAndRisingMesh.visible = ribbonsAlive && Boolean(layerEnabled.brightWindRibbons || layerEnabled.risingWindCutRings || layerEnabled.outerVortexScytheArcs || layerEnabled.tiltedMachShearRings);
			const showInkNow = Boolean(layerEnabled.darkInkStormFins) && dissolveNow <= .52;
			darkInkBackMat.uniforms.uShowInk.value = showInkNow ? 1 : 0;
			darkInkFrontMat.uniforms.uShowInk.value = showInkNow ? 1 : 0;
			darkInkBackMesh.visible = showInkNow;
			darkInkFrontMesh.visible = showInkNow;
			const lightAlive = dissolveNow <= .52;
			lightningMat.uniforms.uShowStem.value = layerEnabled.stemLightningCoils ? 1 : 0;
			lightningMat.uniforms.uShowCanopy.value = layerEnabled.canopyLightningArcs ? 1 : 0;
			lightningMesh.visible = lightAlive && Boolean(layerEnabled.stemLightningCoils || layerEnabled.canopyLightningArcs);
			const groundAlive = dissolveNow <= .72;
			groundBaseMat.uniforms.uShowMaelstrom.value = layerEnabled.groundPolarMaelstrom ? 1 : 0;
			groundBaseMat.uniforms.uShowCracks.value = layerEnabled.groundFractureCracks ? 1 : 0;
			groundBaseMesh.visible = groundAlive && Boolean(layerEnabled.groundPolarMaelstrom || layerEnabled.groundFractureCracks);
			const showCresc = Boolean(layerEnabled.groundSpiralCrescents) && dissolveNow <= .64;
			const showSuct = Boolean(layerEnabled.groundSuctionStreams) && dissolveNow <= .82;
			const showFoam = Boolean(layerEnabled.groundFoamSprayArcs) && dissolveNow <= .82;
			groundSweepMat.uniforms.uShowCrescents.value = showCresc ? 1 : 0;
			groundSweepMat.uniforms.uShowSuction.value = showSuct ? 1 : 0;
			groundSweepMat.uniforms.uShowFoam.value = showFoam ? 1 : 0;
			groundSweepMesh.visible = showCresc || showSuct || showFoam;
			shockRingMesh.visible = Boolean(layerEnabled.groundDualShockwaveRings) && shockAlphaNow > .008;
			auraMesh.visible = Boolean(layerEnabled.outerCobaltAuraHalo) && settings.glowIntensity > .005 && dissolveNow <= .92;
			cometMesh.visible = Boolean(layerEnabled.cometEnergySparks) && dissolveNow <= .96;
			debrisMesh.visible = Boolean(layerEnabled.swirlingDebrisChips) && dissolveNow <= .8;
			moteMesh.visible = Boolean(layerEnabled.floatingStarMotes) && dissolveNow <= .99;
			wakeMesh.visible = Boolean(layerEnabled.groundWakeDustTrails) && riseNow > .02 && dissolveNow <= .8;
		}
		const tmpWorldCenter = new three.Vector3();
		const tmpLocalPt = new three.Vector3();
		const hitTickCenterScratch = new three.Vector3();
		const hitTickPayload = {
			tickIndex: 0,
			time: 0,
			center: hitTickCenterScratch,
			radius: 0,
			height: 0,
			pullRadius: 0
		};
		const velocityXZ = new three.Vector2(0, 0);
		const smoothLeanXZ = new three.Vector2(0, 0);
		const targetPos = new three.Vector3();
		let hasTargetPos = false;
		let elapsed = 0;
		let visualTime = 0;
		let stage = "startup";
		let finished = false;
		let releasingEarly = false;
		let releaseElapsed = 0;
		let damageActive = false;
		let hitTickIndex = -1;
		let manualHitPulse = 0;
		let currentLightIntensity = 0;
		let hitboxDirty = true;
		let disposed = false;
		const mapStageToPhase = (st) => st === "startup" ? "starting" : st === "sustain" ? "active" : st === "dissolve" ? "ending" : "finished";
		const hitboxOut = {
			active: false,
			phase: "starting",
			stage: "startup",
			center: new three.Vector3(),
			baseRadius: settings.hitRadius,
			waistRadius: settings.hitRadius * .44,
			topRadius: settings.hitRadius * 1.02,
			height: settings.hitHeight,
			pullRadius: settings.pullRadius,
			damageWindowStart: settings.damageStartDelay,
			damageWindowEnd: settings.startupDuration + settings.sustainDuration + settings.damageEndOffset,
			tickIndex: -1,
			nextTickIn: 0,
			intensity: 0
		};
		function getTotalDuration() {
			return Number((settings.startupDuration + settings.sustainDuration + settings.dissolveDuration).toFixed(4));
		}
		function syncUniformSettings() {
			bodyGroup.scale.setScalar(settings.size);
			sharedUniforms.uSpinSpeed.value = settings.spinSpeed;
			sharedUniforms.uSwayAmount.value = settings.swayAmount;
			sharedUniforms.uFunnelWidth.value = settings.funnelWidth;
			sharedUniforms.uHeight.value = settings.hitHeight;
			sharedUniforms.uDensity.value = clamp(settings.density, .2, 1);
			sharedUniforms.uHitRadiusScale.value = settings.hitRadius / ENERGY_TORNADO_DEFAULTS.hitRadius;
			sharedUniforms.uIntensity.value = settings.intensity;
			sharedUniforms.uInkContrast.value = settings.inkContrast;
			sharedUniforms.uGlowIntensity.value = settings.glowIntensity;
			sharedUniforms.uColorCore.value.set(settings.colorCore);
			sharedUniforms.uColorPrimary.value.set(settings.colorPrimary);
			sharedUniforms.uColorMid.value.set(settings.colorMid);
			sharedUniforms.uColorInk.value.set(settings.colorInk);
			sharedUniforms.uColorAccent.value.set(settings.colorAccent);
			const extremeBounds = settings.funnelWidth > 2.2 || settings.swayAmount > 2.8 || settings.hitHeight > 8.5 || settings.hitRadius > 4;
			const cullEnabled = settings.frustumCulled && !extremeBounds;
			for (let i = 0; i < allMeshes.length; i++) allMeshes[i].frustumCulled = cullEnabled;
			hitboxDirty = true;
		}
		function evalWhippedVisualTime(rawTime) {
			return rawTime + .68 * (1 - Math.exp(-Math.max(0, rawTime) * 6));
		}
		function refreshHitboxData(tickIdx, nextTickIn, intensityVal) {
			if (group.matrixWorldNeedsUpdate || hitboxDirty) {
				group.updateMatrixWorld(false);
				tmpWorldCenter.setFromMatrixPosition(group.matrixWorld);
				hitboxOut.center.copy(tmpWorldCenter);
				const s = settings.size;
				hitboxOut.baseRadius = settings.hitRadius * s;
				hitboxOut.waistRadius = evalFunnelRadius(.36, settings.funnelWidth) * 1.15 * s;
				hitboxOut.topRadius = evalFunnelRadius(.88, settings.funnelWidth) * 1.06 * s;
				hitboxOut.height = settings.hitHeight * s;
				hitboxOut.pullRadius = Math.max(settings.hitRadius * 1.3, settings.pullRadius) * s;
				hitboxOut.damageWindowStart = settings.damageStartDelay;
				hitboxOut.damageWindowEnd = settings.startupDuration + settings.sustainDuration + settings.damageEndOffset;
				hitboxDirty = false;
			}
			hitboxOut.active = damageActive;
			hitboxOut.phase = mapStageToPhase(stage);
			hitboxOut.stage = stage;
			hitboxOut.tickIndex = tickIdx;
			hitboxOut.nextTickIn = nextTickIn;
			hitboxOut.intensity = intensityVal;
		}
		function evaluateTimelineState(emitEvents) {
			const startDur = settings.startupDuration;
			const sustDur = settings.sustainDuration;
			const dissDur = settings.dissolveDuration;
			const totalDur = startDur + sustDur + dissDur;
			let nextStage = "startup";
			let rise = 1;
			let eruptSurge = 0;
			let dissolve = 0;
			let shockProg = 0;
			let shockAlpha = 0;
			if (releasingEarly) {
				const dFrac = clamp(releaseElapsed / Math.max(.05, dissDur), 0, 1);
				if (dFrac >= 1 - 1e-6) {
					nextStage = "finished";
					rise = 0;
					dissolve = 1;
				} else {
					nextStage = "dissolve";
					rise = 1;
					dissolve = dFrac;
				}
			} else if (elapsed < startDur - 1e-6) {
				nextStage = "startup";
				const u = clamp(elapsed / Math.max(.05, startDur), 0, 1);
				rise = 1 - Math.pow(1 - u, 1.38);
				eruptSurge = Math.exp(-u * 4.4);
				shockProg = clamp(u / .68, 0, 1);
				shockAlpha = smoothstep(0, .05, shockProg) * (1 - smoothstep(.28, .96, shockProg));
			} else if (settings.holdSustain || elapsed < startDur + sustDur - 1e-6) {
				nextStage = "sustain";
				rise = 1;
				dissolve = 0;
			} else if (elapsed < totalDur - 1e-6) {
				nextStage = "dissolve";
				rise = 1;
				dissolve = clamp((elapsed - (startDur + sustDur)) / Math.max(.05, dissDur), 0, 1);
			} else {
				nextStage = "finished";
				rise = 0;
				dissolve = 1;
			}
			const dmgStart = Math.min(settings.damageStartDelay, startDur + sustDur * .5);
			const dmgEnd = releasingEarly ? releaseElapsed < settings.damageEndOffset ? elapsed + .01 : elapsed - .01 : settings.holdSustain ? Infinity : startDur + sustDur + Math.min(settings.damageEndOffset, dissDur * .5);
			const nextDamageActive = nextStage !== "finished" && elapsed >= dmgStart && elapsed <= dmgEnd;
			let currentTickIdx = -1;
			let nextTickIn = 0;
			let hitPulse = manualHitPulse;
			if (nextDamageActive) {
				const dmgAge = Math.max(0, elapsed - dmgStart);
				currentTickIdx = Math.floor(dmgAge / settings.hitInterval);
				const sinceTick = dmgAge - currentTickIdx * settings.hitInterval;
				nextTickIn = Math.max(0, settings.hitInterval - sinceTick);
				hitPulse = Math.max(hitPulse, Math.exp(-sinceTick * 8));
				if (nextStage === "sustain" && sinceTick < .34) {
					const tickShock = clamp(sinceTick / .34, 0, 1);
					shockProg = tickShock;
					shockAlpha = smoothstep(0, .08, tickShock) * (1 - smoothstep(.24, 1, tickShock)) * .42;
				}
			}
			if (manualHitPulse > .01 && nextStage !== "finished" && shockAlpha < manualHitPulse * .65) {
				shockProg = Math.max(shockProg, 1 - manualHitPulse);
				shockAlpha = Math.max(shockAlpha, manualHitPulse * .65);
			}
			if (emitEvents) {
				if (nextStage !== stage) {
					const prev = stage;
					stage = nextStage;
					if (callbacks.onPhaseChange) callbacks.onPhaseChange(mapStageToPhase(nextStage), mapStageToPhase(prev), api);
				}
				if (nextDamageActive && !damageActive) {
					damageActive = true;
					refreshHitboxData(currentTickIdx, nextTickIn, rise * (1 - dissolve));
					if (callbacks.onDamageWindowStart) callbacks.onDamageWindowStart(hitboxOut, api);
				}
				if (nextDamageActive && currentTickIdx > hitTickIndex) {
					hitTickIndex = currentTickIdx;
					refreshHitboxData(currentTickIdx, nextTickIn, rise * (1 - dissolve));
					if (callbacks.onHitTick) {
						hitTickCenterScratch.copy(hitboxOut.center);
						hitTickPayload.tickIndex = currentTickIdx;
						hitTickPayload.time = elapsed;
						hitTickPayload.radius = hitboxOut.baseRadius;
						hitTickPayload.height = hitboxOut.height;
						hitTickPayload.pullRadius = hitboxOut.pullRadius;
						callbacks.onHitTick(hitTickPayload, api);
					}
				}
				if (!nextDamageActive && damageActive) {
					damageActive = false;
					if (callbacks.onDamageWindowEnd) callbacks.onDamageWindowEnd(api);
				}
				if (nextStage === "finished" && !finished) {
					finished = true;
					if (callbacks.onComplete) callbacks.onComplete(api);
				}
			} else {
				stage = nextStage;
				damageActive = nextDamageActive;
				hitTickIndex = currentTickIdx;
				finished = nextStage === "finished";
			}
			const isVisible = nextStage !== "finished";
			group.visible = isVisible;
			bodyGroup.visible = isVisible;
			currentLightIntensity = isVisible ? clamp(rise * (1 - smoothstep(.1, .95, dissolve)) * (.95 + hitPulse * .28 + eruptSurge * .6) * settings.intensity, 0, 2.2) : 0;
			refreshHitboxData(currentTickIdx, nextTickIn, currentLightIntensity);
			if (!isVisible) {
				sharedUniforms.uRise.value = 0;
				sharedUniforms.uEruptSurge.value = 0;
				sharedUniforms.uDissolve.value = 1;
				return;
			}
			sharedUniforms.uVisualTime.value = evalWhippedVisualTime(visualTime);
			sharedUniforms.uRise.value = rise;
			sharedUniforms.uEruptSurge.value = eruptSurge;
			sharedUniforms.uDissolve.value = dissolve;
			sharedUniforms.uHitPulse.value = hitPulse;
			sharedUniforms.uLeanXZ.value.copy(smoothLeanXZ);
			shockRingMat.uniforms.uShockProgress.value = shockProg;
			shockRingMat.uniforms.uShockAlpha.value = shockAlpha;
			syncBatchedLayerVisibility(shockAlpha, rise, dissolve);
		}
		function stepMovement(dt) {
			if (dt <= 0 || stage === "finished") return;
			let vx = velocityXZ.x;
			let vz = velocityXZ.y;
			let moved = false;
			if (hasTargetPos && settings.moveSpeed > .001 && stage !== "dissolve") {
				const dx = targetPos.x - group.position.x;
				const dz = targetPos.z - group.position.z;
				const dist = Math.hypot(dx, dz);
				if (dist > .02) {
					const step = Math.min(dist, settings.moveSpeed * dt);
					const inv = 1 / dist;
					vx = dx * inv * (step / dt);
					vz = dz * inv * (step / dt);
					group.position.x += dx * inv * step;
					group.position.z += dz * inv * step;
					moved = true;
				} else {
					vx = 0;
					vz = 0;
				}
			} else if (Math.abs(vx) > 1e-4 || Math.abs(vz) > 1e-4) {
				group.position.x += vx * dt;
				group.position.z += vz * dt;
				moved = true;
			}
			if (moved) hitboxDirty = true;
			const maxLean = 1.25 * settings.leanResponse;
			const desiredLeanX = clamp(-vx * .24 * settings.leanResponse, -maxLean, maxLean);
			const desiredLeanZ = clamp(-vz * .24 * settings.leanResponse, -maxLean, maxLean);
			const blend = 1 - Math.exp(-Math.min(dt, 1) * 6.5);
			smoothLeanXZ.x += (desiredLeanX - smoothLeanXZ.x) * blend;
			smoothLeanXZ.y += (desiredLeanZ - smoothLeanXZ.y) * blend;
		}
		const api = {
			group,
			settings,
			get lifecycle() {
				return {
					start: settings.startupDuration,
					end: settings.dissolveDuration
				};
			},
			get elapsed() {
				return elapsed;
			},
			get currentTime() {
				return elapsed;
			},
			get duration() {
				return getTotalDuration();
			},
			get cycleDuration() {
				return getTotalDuration();
			},
			get phase() {
				return mapStageToPhase(stage);
			},
			get stage() {
				return stage;
			},
			get finished() {
				return finished;
			},
			get particleCount() {
				return Math.round(446 * settings.density);
			},
			get variationSeed() {
				return settings.seed;
			},
			get layerCount() {
				return ENERGY_TORNADO_LAYERS.length;
			},
			update(deltaSec) {
				if (disposed || finished || !Number.isFinite(deltaSec) || !(deltaSec > 0)) return api;
				const dt = deltaSec * settings.speed;
				stepMovement(dt);
				elapsed += dt;
				visualTime += dt;
				if (releasingEarly) releaseElapsed += dt;
				if (manualHitPulse > 0) manualHitPulse = Math.max(0, manualHitPulse - dt * 4.5);
				evaluateTimelineState(true);
				return api;
			},
			seek(seconds = 0) {
				if (disposed) return api;
				const total = getTotalDuration();
				const targetT = clamp(Number.isFinite(seconds) ? seconds : 0, 0, total);
				elapsed = targetT;
				visualTime = targetT;
				releasingEarly = false;
				releaseElapsed = 0;
				manualHitPulse = 0;
				finished = targetT >= total - 1e-6;
				evaluateTimelineState(false);
				return api;
			},
			setTime(seconds = 0) {
				return api.seek(seconds);
			},
			reset(opts = null) {
				if (disposed) return api;
				if (opts && typeof opts === "object" && Number.isFinite(Number(opts.variationSeed))) {
					settings.seed = Math.floor(Number(opts.variationSeed)) || ENERGY_TORNADO_DEFAULTS.seed;
					sharedUniforms.uSeedOffset.value = ((settings.seed - ENERGY_TORNADO_DEFAULTS.seed) % 1e4 + 1e4) % 1e4 * .0062831853;
				}
				elapsed = 0;
				visualTime = 0;
				stage = "startup";
				finished = false;
				releasingEarly = false;
				releaseElapsed = 0;
				damageActive = false;
				hitTickIndex = -1;
				manualHitPulse = 0;
				smoothLeanXZ.set(0, 0);
				evaluateTimelineState(false);
				return api;
			},
			stop() {
				if (disposed || finished || stage === "dissolve" || releasingEarly) return api;
				releasingEarly = true;
				releaseElapsed = 0;
				evaluateTimelineState(true);
				return api;
			},
			release() {
				return api.stop();
			},
			hit() {
				if (disposed || finished || stage === "dissolve") return api;
				manualHitPulse = 1;
				evaluateTimelineState(false);
				return api;
			},
			setPosition(x, y = 0, z = 0) {
				if (x && typeof x === "object") group.position.set(x.x || 0, x.y || 0, x.z || 0);
				else group.position.set(Number(x) || 0, Number(y) || 0, Number(z) || 0);
				hitboxDirty = true;
				refreshHitboxData(hitTickIndex, hitboxOut.nextTickIn, currentLightIntensity);
				return api;
			},
			setTargetPosition(vec) {
				if (!vec) hasTargetPos = false;
				else {
					targetPos.set(vec.x || 0, vec.y || 0, vec.z || 0);
					hasTargetPos = true;
				}
				return api;
			},
			setVelocity(vx = 0, vz = 0) {
				velocityXZ.set(Number(vx) || 0, Number(vz) || 0);
				hasTargetPos = false;
				return api;
			},
			setSustainDuration(seconds) {
				settings.sustainDuration = finiteRange(seconds, .5, 20, settings.sustainDuration);
				hitboxDirty = true;
				evaluateTimelineState(false);
				return api;
			},
			setOptions(patch = {}) {
				if (disposed || !patch || typeof patch !== "object") return api;
				const wasFinished = finished;
				const merged = normalizeEnergyTornadoOptions({
					...settings,
					...patch,
					...patch.color !== void 0 && patch.colorPrimary === void 0 ? { colorPrimary: patch.color } : {}
				});
				merged.quality = poolQuality;
				Object.assign(settings, merged);
				syncUniformSettings();
				if (wasFinished) {
					finished = true;
					stage = "finished";
					group.visible = false;
					bodyGroup.visible = false;
				} else evaluateTimelineState(false);
				return api;
			},
			isDamageActive() {
				return damageActive;
			},
			getHitbox() {
				hitboxDirty = true;
				refreshHitboxData(hitTickIndex, hitboxOut.nextTickIn, currentLightIntensity);
				return hitboxOut;
			},
			containsPoint(worldPoint) {
				if (!damageActive || !worldPoint) return false;
				hitboxDirty = true;
				refreshHitboxData(hitTickIndex, hitboxOut.nextTickIn, currentLightIntensity);
				tmpLocalPt.copy(worldPoint).sub(hitboxOut.center);
				const y = tmpLocalPt.y;
				if (y < -.15 || y > hitboxOut.height) return false;
				const h = clamp(y / Math.max(.001, hitboxOut.height), 0, 1);
				const rAtH = h < .22 ? mixScalar(hitboxOut.baseRadius, hitboxOut.waistRadius, h / .22) : mixScalar(hitboxOut.waistRadius, hitboxOut.topRadius, (h - .22) / .78);
				return tmpLocalPt.x * tmpLocalPt.x + tmpLocalPt.z * tmpLocalPt.z <= rAtH * rAtH;
			},
			getPullForce(worldPoint, out = new three.Vector3()) {
				out.set(0, 0, 0);
				if (!damageActive || !worldPoint) return out;
				hitboxDirty = true;
				refreshHitboxData(hitTickIndex, hitboxOut.nextTickIn, currentLightIntensity);
				const dx = hitboxOut.center.x - worldPoint.x;
				const dz = hitboxOut.center.z - worldPoint.z;
				const dy = worldPoint.y - hitboxOut.center.y;
				if (dy < -.5 || dy > hitboxOut.height * 1.15) return out;
				const dist = Math.hypot(dx, dz);
				if (dist < .05 || dist > hitboxOut.pullRadius) return out;
				const falloff = 1 - smoothstep(hitboxOut.baseRadius * .4, hitboxOut.pullRadius, dist);
				const inv = 1 / dist;
				const inX = dx * inv, inZ = dz * inv;
				out.set((inX * .72 + inZ * .28) * falloff, .16 * falloff, (inZ * .72 - inX * .28) * falloff);
				return out;
			},
			getLightIntensity() {
				return currentLightIntensity;
			},
			getLayerNames() {
				return [...ENERGY_TORNADO_LAYERS];
			},
			setLayerVisible(name, visible) {
				if (!(name in layerEnabled)) return false;
				layerEnabled[name] = Boolean(visible);
				syncBatchedLayerVisibility();
				return true;
			},
			async prewarm(renderer, camera, scene) {
				if (disposed || !renderer || !camera) return false;
				const prevCull = [];
				let tmpScene = null;
				let prevParent = null;
				try {
					group.visible = true;
					bodyGroup.visible = true;
					for (let i = 0; i < allMeshes.length; i++) {
						prevCull.push(allMeshes[i].frustumCulled);
						allMeshes[i].visible = true;
						allMeshes[i].frustumCulled = false;
					}
					const targetScene = scene || (() => {
						tmpScene = new three.Scene();
						prevParent = group.parent;
						tmpScene.add(group);
						return tmpScene;
					})();
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
					else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
				} catch {} finally {
					if (tmpScene) {
						tmpScene.remove(group);
						if (prevParent) prevParent.add(group);
					}
					if (!disposed) {
						for (let i = 0; i < allMeshes.length; i++) allMeshes[i].frustumCulled = prevCull[i];
						evaluateTimelineState(false);
					}
				}
				return true;
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				finished = true;
				stage = "finished";
				group.visible = false;
				bodyGroup.visible = false;
				for (let i = 0; i < ownedMaterials.length; i++) if (ownedMaterials[i] && typeof ownedMaterials[i].dispose === "function") ownedMaterials[i].dispose();
				ownedMaterials.length = 0;
				releaseQualityBundle(poolQuality);
				releaseSharedNoiseTexture();
				group.clear();
				if (group.parent) group.parent.remove(group);
			}
		};
		syncUniformSettings();
		evaluateTimelineState(false);
		return api;
	}

//#endregion
exports.ENERGY_TORNADO = ENERGY_TORNADO;
exports.ENERGY_TORNADO_DEFAULTS = ENERGY_TORNADO_DEFAULTS;
exports.ENERGY_TORNADO_DURATION = ENERGY_TORNADO_DURATION;
exports.ENERGY_TORNADO_LAYERS = ENERGY_TORNADO_LAYERS;
exports.ENERGY_TORNADO_MAX_PARTICLES = ENERGY_TORNADO_MAX_PARTICLES;
exports.createEnergyTornadoEffect = createEnergyTornadoEffect;
exports.detectRecommendedQuality = detectRecommendedQuality;
exports.normalizeEnergyTornadoOptions = normalizeEnergyTornadoOptions;
return exports;
}
