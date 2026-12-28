// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/plasmaDart.js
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

//#region src/effects/plasma-dart-runtime.js
/**
	* 電漿尖矢 (Plasma Dart · VFX 03) — V4 Production Game-Ready Real-Lightning Projectile
	* Pure standalone Three.js ES module (zero external dependencies beyond `three`).
	*
	* Commercial Game-Projectile Engineering Architecture:
	*   - 100% LINEAR CONSTANT-VELOCITY FLIGHT (zero ease-in / zero ease-out braking -> frame-exact hitbox sync!)
	*   - Exact Leading Spearhead Tip Alignment (`PLASMA_DART_TIP_OFFSET = 1.15`, `getTipWorldPosition()`)
	*   - True Decoupled 3-Stage Combat State Machine:
	*       1. `charging` (Muzzle-locked kinetic railgun forge, default 0.38s; supports 0s instant cast, `holdCharge` + `launch()`, & mid-cast `stop()` cancel)
	*       2. `flying`   (Constant-speed supersonic lance, default 24 m/s; TRUE world-space curved trail & drifting sparks along straight/homing/gravity paths; clean miss via `stop()` with ZERO explosion!)
	*       3. `impact`   (Snappy 1.65s detonation via `hit(pos, { surface, normal })`; configurable `skyBoltHeight` for indoor/top-down safety; `'ground'` | `'normal'` | `'air'`)
	*   - 26 genuinely distinct layers mega-batched into 10 compact GPU materials (6–8 active draw calls/frame, 0 offscreen FBOs, 100% WebGL1/GLSL ES 1.00 & WebGL2 compatible, Uint16 indices only)
	*   - TRUE 1-pass premultiplied-alpha non-outlined 3-octave fractal real lightning (phase-split Flight + Impact shaders -> ~90% faster cold compile & zero dark outline)
	*   - 100% ZERO ground texture VFX during charge & flight; per-cast `variationSeed`; ZERO per-frame GC allocations; `forwardAxis: '+x' | '+z'`
	*   - 100% custom welded outward-wound manifold geometry, zero Impact Frame, calibrated Level-2 glow, 100% clean dispose
	*/
	const PLASMA_DART_TIP_OFFSET = 1.15;
	function plasmaDartTip(size = 1) {
		return PLASMA_DART_TIP_OFFSET * (Number.isFinite(size) ? size : 1);
	}
	const PLASMA_DART_DEFAULTS = Object.freeze({
		size: 1,
		speed: 1,
		travelSpeed: 24,
		chargeDuration: .38,
		impactDuration: 1.65,
		skyBoltHeight: 8.5,
		flightMode: "linear",
		forwardAxis: "+x",
		holdCharge: false,
		intensity: 1.12,
		arcChaos: 1.1,
		flickerRate: 1,
		trailIntensity: 1.05,
		impactScale: 1,
		density: 1,
		glowIntensity: 1,
		colorCore: "#f7fdff",
		colorPrimary: "#2ae2ff",
		colorMid: "#5e2bff",
		colorDeep: "#0c042b",
		colorAccent: "#b64cff",
		impactSurface: "ground",
		quality: "high",
		seed: 30307
	});
	const DEFAULT_ORIGIN = Object.freeze([
		-5.6,
		1.45,
		0
	]);
	const DEFAULT_TARGET = Object.freeze([
		5.6,
		1.45,
		0
	]);
	const DEFAULT_TRAVEL_DIST = DEFAULT_TARGET[0] - DEFAULT_ORIGIN[0] - PLASMA_DART_TIP_OFFSET;
	const DEFAULT_FLIGHT_DUR = DEFAULT_TRAVEL_DIST / PLASMA_DART_DEFAULTS.travelSpeed;
	const PLASMA_DART_MAX_PARTICLES = 312;
	const PLASMA_DART_DURATION = Number((PLASMA_DART_DEFAULTS.chargeDuration + DEFAULT_FLIGHT_DUR + PLASMA_DART_DEFAULTS.impactDuration).toFixed(3));
	const PLASMA_DART_TIMING = Object.freeze({
		chargeStart: 0,
		chargeDuration: PLASMA_DART_DEFAULTS.chargeDuration,
		launchTime: PLASMA_DART_DEFAULTS.chargeDuration,
		flightDuration: Number(DEFAULT_FLIGHT_DUR.toFixed(4)),
		impactTime: Number((PLASMA_DART_DEFAULTS.chargeDuration + DEFAULT_FLIGHT_DUR).toFixed(4)),
		impactDuration: PLASMA_DART_DEFAULTS.impactDuration,
		duration: PLASMA_DART_DURATION,
		tipOffset: PLASMA_DART_TIP_OFFSET,
		startX: DEFAULT_ORIGIN[0],
		impactX: DEFAULT_TARGET[0],
		flightY: DEFAULT_ORIGIN[1]
	});
	const PLASMA_DART = Object.freeze({
		duration: PLASMA_DART_DURATION,
		start: PLASMA_DART_DEFAULTS.chargeDuration,
		end: PLASMA_DART_DEFAULTS.impactDuration,
		launchTime: PLASMA_DART_DEFAULTS.chargeDuration,
		impactTime: PLASMA_DART_TIMING.impactTime,
		color: PLASMA_DART_DEFAULTS.colorPrimary,
		seed: PLASMA_DART_DEFAULTS.seed
	});
	const QUALITY_PROFILES = Object.freeze({
		high: {
			chargeSegs: 18,
			dartArcSegs: 16,
			ribbonSegs: 36,
			wakeArcSegs: 18,
			crownSegs: 14,
			skyBoltSegs: 30,
			cageSegs: 18,
			sparkCount: 180,
			vaporCount: 36,
			dustCount: 96
		},
		medium: {
			chargeSegs: 14,
			dartArcSegs: 12,
			ribbonSegs: 26,
			wakeArcSegs: 14,
			crownSegs: 12,
			skyBoltSegs: 22,
			cageSegs: 14,
			sparkCount: 120,
			vaporCount: 24,
			dustCount: 64
		},
		low: {
			chargeSegs: 10,
			dartArcSegs: 10,
			ribbonSegs: 20,
			wakeArcSegs: 10,
			crownSegs: 10,
			skyBoltSegs: 16,
			cageSegs: 10,
			sparkCount: 80,
			vaporCount: 16,
			dustCount: 40
		}
	});
	const LAYER_ORDER = Object.freeze([
		"railgunCaliperStages",
		"chargeSnapArcs",
		"chargeSpiralWhips",
		"forgeWeldingCollar",
		"chargeIgnitionFlash",
		"railgunCoreBolt",
		"orbitingCapacitorNodes",
		"plasmaDischargeFins",
		"plasmaCoronaSheath",
		"launchRailBlastRings",
		"hypersonicShockArcs",
		"machIonBowCone",
		"dartBodyLightning",
		"airborneCrownArcs",
		"helicalPlasmaStreams",
		"wakeForkedLightning",
		"impactStarburstCore",
		"orbitalSkyThunderbolts",
		"empPlasmaVortex",
		"impactNeedleBurst",
		"empShockTendrils",
		"stormForkedCage",
		"ballisticElectricSparks",
		"ozoneStormSmoke",
		"impactSurfaceRupture",
		"ionSparkDust"
	]);
	function mulberry32(seed) {
		let a = seed >>> 0 || 1;
		return () => {
			a |= 0;
			a = a + 1831565813 | 0;
			let t = Math.imul(a ^ a >>> 15, 1 | a);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function clamp01(v) {
		return v < 0 ? 0 : v > 1 ? 1 : v;
	}
	function clampFinite(value, min, max, fallback) {
		return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
	}
	function safeHex(value, fallback) {
		return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
	}
	function resolveQuality(q) {
		return q === "low" || q === "medium" || q === "high" ? q : "high";
	}
	function resolveImpactSurface(mode) {
		return mode === "air" || mode === "normal" || mode === "ground" ? mode : "ground";
	}
	function resolveFlightMode(mode) {
		return mode === "accelerate" ? "accelerate" : "linear";
	}
	function resolveForwardAxis(ax) {
		return ax === "+z" || ax === "z" ? "+z" : "+x";
	}
	function normalizePlasmaDartOptions(options = {}) {
		const o = options && typeof options === "object" ? options : {};
		return {
			size: clampFinite(o.size, .25, 2, PLASMA_DART_DEFAULTS.size),
			speed: clampFinite(o.speed, .25, 2, PLASMA_DART_DEFAULTS.speed),
			travelSpeed: clampFinite(o.travelSpeed, 4, 80, PLASMA_DART_DEFAULTS.travelSpeed),
			chargeDuration: clampFinite(o.chargeDuration, 0, .85, PLASMA_DART_DEFAULTS.chargeDuration),
			impactDuration: clampFinite(o.impactDuration, .35, 3, PLASMA_DART_DEFAULTS.impactDuration),
			skyBoltHeight: clampFinite(o.skyBoltHeight, 0, 14.5, PLASMA_DART_DEFAULTS.skyBoltHeight),
			flightMode: resolveFlightMode(o.flightMode),
			forwardAxis: resolveForwardAxis(o.forwardAxis),
			holdCharge: Boolean(o.holdCharge),
			intensity: clampFinite(o.intensity, .45, 1.85, PLASMA_DART_DEFAULTS.intensity),
			arcChaos: clampFinite(o.arcChaos, .35, 1.85, PLASMA_DART_DEFAULTS.arcChaos),
			flickerRate: clampFinite(o.flickerRate, .4, 2, PLASMA_DART_DEFAULTS.flickerRate),
			trailIntensity: clampFinite(o.trailIntensity, 0, 1.8, PLASMA_DART_DEFAULTS.trailIntensity),
			impactScale: clampFinite(o.impactScale, .5, 1.7, PLASMA_DART_DEFAULTS.impactScale),
			density: clampFinite(o.density, .125, 1, PLASMA_DART_DEFAULTS.density),
			glowIntensity: clampFinite(o.glowIntensity, 0, 2, PLASMA_DART_DEFAULTS.glowIntensity),
			colorCore: safeHex(o.colorCore, PLASMA_DART_DEFAULTS.colorCore),
			colorPrimary: safeHex(o.colorPrimary ?? o.color, PLASMA_DART_DEFAULTS.colorPrimary),
			colorMid: safeHex(o.colorMid, PLASMA_DART_DEFAULTS.colorMid),
			colorDeep: safeHex(o.colorDeep, PLASMA_DART_DEFAULTS.colorDeep),
			colorAccent: safeHex(o.colorAccent, PLASMA_DART_DEFAULTS.colorAccent),
			impactSurface: resolveImpactSurface(o.impactSurface),
			quality: resolveQuality(o.quality)
		};
	}
	function derivePlasmaDartPalette(primaryHex, overrides = {}) {
		const base = new three.Color(primaryHex || PLASMA_DART_DEFAULTS.colorPrimary);
		const hsl = {
			h: 0,
			s: 0,
			l: 0
		};
		base.getHSL(hsl);
		const core = new three.Color().setHSL(hsl.h, Math.min(.28, hsl.s * .3), .98);
		const mid = new three.Color().setHSL((hsl.h + .14) % 1, Math.min(1, hsl.s * 1.05 + .1), Math.max(.45, hsl.l * .88));
		const deep = new three.Color().setHSL((hsl.h + .16) % 1, Math.min(1, hsl.s * .92 + .08), .09);
		const accent = new three.Color().setHSL((hsl.h + .22) % 1, Math.min(1, hsl.s * .96 + .08), .64);
		return {
			colorCore: overrides.colorCore || `#${core.getHexString()}`,
			colorPrimary: `#${base.getHexString()}`,
			colorMid: overrides.colorMid || `#${mid.getHexString()}`,
			colorDeep: overrides.colorDeep || `#${deep.getHexString()}`,
			colorAccent: overrides.colorAccent || `#${accent.getHexString()}`
		};
	}
	const NOISE_CACHE = /* @__PURE__ */ new Map();
	const EXP_LUT_N = 512;
	const EXP_LUT_SCALE = 511 / 8;
	const EXP_NEG_LUT = new Float32Array(EXP_LUT_N);
	for (let i = 0; i < EXP_LUT_N; i++) EXP_NEG_LUT[i] = Math.exp(-i / EXP_LUT_SCALE);
	const POW28_LUT = /* @__PURE__ */ new Float32Array(257);
	for (let i = 0; i <= 256; i++) POW28_LUT[i] = Math.pow(i / 256, 2.8);
	function createPlasmaNoiseTexture(seed) {
		const size = 256;
		const data = new Uint8Array(size * size * 4);
		const rng = mulberry32(seed ^ 1369931293);
		const makeGrid = (n) => {
			const g = new Float32Array(n * n);
			for (let i = 0; i < g.length; i++) g[i] = rng();
			return g;
		};
		const g4 = makeGrid(4), g8 = makeGrid(8), g16 = makeGrid(16), g32 = makeGrid(32);
		const makeXTab = (n, scale, off) => {
			const mask = n - 1;
			const i0 = new Uint8Array(size), i1 = new Uint8Array(size), sw = new Float32Array(size);
			const invSize = 1 / size;
			for (let x = 0; x < size; x++) {
				const u = x * invSize * scale + off;
				const t = (u - Math.floor(u)) * n;
				const a = t | 0, f = t - a;
				i0[x] = a & mask;
				i1[x] = a + 1 & mask;
				sw[x] = f * f * (3 - 2 * f);
			}
			return {
				i0,
				i1,
				sw
			};
		};
		const x4_0 = makeXTab(4, 1, 0), x4_37 = makeXTab(4, 1, .37);
		const x8_0 = makeXTab(8, 1, 0), x8_19 = makeXTab(8, 1, .19);
		const x16_0 = makeXTab(16, 1, 0), x16_71 = makeXTab(16, 1, .71), x16_2_31 = makeXTab(16, 2, .31), x16_2_17 = makeXTab(16, 2, .17);
		const x32_0 = makeXTab(32, 1, 0), x32_2_43 = makeXTab(32, 2, .43);
		const prepY = (n, shift, v) => {
			const mask = n - 1;
			const t = (v - Math.floor(v)) * n;
			const a = t | 0, f = t - a;
			return {
				r0: (a & mask) << shift,
				r1: (a + 1 & mask) << shift,
				sy: f * f * (3 - 2 * f)
			};
		};
		const bilerp = (g, r0, r1, sy, xTab, x) => {
			const x0 = xTab.i0[x], x1 = xTab.i1[x], sx = xTab.sw[x];
			const ab = g[r0 + x0] + (g[r0 + x1] - g[r0 + x0]) * sx;
			return ab + (g[r1 + x0] + (g[r1 + x1] - g[r1 + x0]) * sx - ab) * sy;
		};
		const invSize = 1 / size;
		for (let y = 0; y < size; y++) {
			const v = y * invSize;
			const y4_0 = prepY(4, 2, v), y4_61 = prepY(4, 2, v + .61);
			const y8_0 = prepY(8, 3, v), y8_2 = prepY(8, 3, v * 2), y8_3 = prepY(8, 3, v * 3), y8_43 = prepY(8, 3, v + .43);
			const y16_0 = prepY(16, 4, v), y16_317 = prepY(16, 4, v * 3 + .17), y16_4 = prepY(16, 4, v * 4), y16_29 = prepY(16, 4, v + .29);
			const y32_0 = prepY(32, 5, v), y32_6 = prepY(32, 5, v * 6);
			const rowOff = y * size * 4;
			for (let x = 0; x < size; x++) {
				const fbm = bilerp(g4, y4_0.r0, y4_0.r1, y4_0.sy, x4_0, x) * .45 + bilerp(g8, y8_0.r0, y8_0.r1, y8_0.sy, x8_0, x) * .3 + bilerp(g16, y16_0.r0, y16_0.r1, y16_0.sy, x16_0, x) * .17 + bilerp(g32, y32_0.r0, y32_0.r1, y32_0.sy, x32_0, x) * .08;
				const rA = 1 - Math.abs(bilerp(g8, y8_2.r0, y8_2.r1, y8_2.sy, x8_0, x) * 2 - 1);
				const rB = 1 - Math.abs(bilerp(g16, y16_317.r0, y16_317.r1, y16_317.sy, x16_2_31, x) * 2 - 1);
				const rMix = clamp01(rA * .56 + rB * .44);
				const ridge = POW28_LUT[rMix * 256 + .5 | 0];
				const sA = bilerp(g8, y8_3.r0, y8_3.r1, y8_3.sy, x8_0, x);
				const sB = bilerp(g16, y16_4.r0, y16_4.r1, y16_4.sy, x16_2_17, x);
				const sC = bilerp(g32, y32_6.r0, y32_6.r1, y32_6.sy, x32_2_43, x);
				const sMix = clamp01(sA * .4 + sB * .38 + sC * .22);
				const streak = sMix * Math.sqrt(Math.sqrt(sMix));
				const fbm2 = bilerp(g4, y4_61.r0, y4_61.r1, y4_61.sy, x4_37, x) * .48 + bilerp(g8, y8_43.r0, y8_43.r1, y8_43.sy, x8_19, x) * .32 + bilerp(g16, y16_29.r0, y16_29.r1, y16_29.sy, x16_71, x) * .2;
				const o = rowOff + (x << 2);
				data[o] = clamp01(fbm) * 255 + .5 | 0;
				data[o + 1] = ridge * 255 + .5 | 0;
				data[o + 2] = streak * 255 + .5 | 0;
				data[o + 3] = clamp01(fbm2) * 255 + .5 | 0;
			}
		}
		const tex = new three.DataTexture(data, size, size, three.RGBAFormat);
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.magFilter = three.LinearFilter;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.generateMipmaps = true;
		tex.needsUpdate = true;
		return tex;
	}
	function createGroundLichtenbergTexture(seed) {
		const size = 512;
		const cx = size * .5, cy = size * .5;
		const maxR = size * .465;
		const invMaxR = 1 / maxR;
		const rng = mulberry32(seed ^ 2654435769);
		const bufR = new Float32Array(size * size);
		const bufG = new Float32Array(size * size);
		const bufB = new Float32Array(size * size);
		const bufA = new Float32Array(size * size);
		const g8 = /* @__PURE__ */ new Float32Array(64);
		const g16 = /* @__PURE__ */ new Float32Array(256);
		for (let i = 0; i < 64; i++) g8[i] = rng();
		for (let i = 0; i < 256; i++) g16[i] = rng();
		const invSize = 1 / size;
		const u8x0 = new Uint8Array(size), u8x1 = new Uint8Array(size);
		const u8sx = new Float32Array(size);
		const u16x0 = new Uint8Array(size), u16x1 = new Uint8Array(size);
		const u16sx = new Float32Array(size);
		const dxArr = new Float32Array(size);
		for (let x = 0; x < size; x++) {
			dxArr[x] = (x - cx) * invMaxR;
			const u = x * invSize;
			const t8 = (u * 1.4 - Math.floor(u * 1.4)) * 8;
			const i8 = t8 | 0, f8 = t8 - i8;
			u8x0[x] = i8 & 7;
			u8x1[x] = i8 + 1 & 7;
			u8sx[x] = f8 * f8 * (3 - 2 * f8);
			const t16 = (u * 2.2 - Math.floor(u * 2.2)) * 16;
			const i16 = t16 | 0, f16 = t16 - i16;
			u16x0[x] = i16 & 15;
			u16x1[x] = i16 + 1 & 15;
			u16sx[x] = f16 * f16 * (3 - 2 * f16);
		}
		for (let y = 0; y < size; y++) {
			const dy = (y - cy) * invMaxR;
			const dy2 = dy * dy;
			const v = y * invSize;
			const t8 = (v * 1.4 - Math.floor(v * 1.4)) * 8;
			const y80 = (t8 | 0) & 7, y81 = y80 + 1 & 7, f8 = t8 - (t8 | 0);
			const sy8 = f8 * f8 * (3 - 2 * f8);
			const r80 = y80 << 3, r81 = y81 << 3;
			const t16 = (v * 2.2 - Math.floor(v * 2.2)) * 16;
			const y160 = (t16 | 0) & 15, y161 = y160 + 1 & 15, f16 = t16 - (t16 | 0);
			const sy16 = f16 * f16 * (3 - 2 * f16);
			const r160 = y160 << 4, r161 = y161 << 4;
			const row = y * size;
			for (let x = 0; x < size; x++) {
				const dx = dxArr[x];
				const d2 = dx * dx + dy2;
				if (d2 > 1.3456) continue;
				const dist = Math.sqrt(d2);
				const sx8 = u8sx[x], a8 = g8[r80 + u8x0[x]], b8 = g8[r80 + u8x1[x]], c8 = g8[r81 + u8x0[x]], d8 = g8[r81 + u8x1[x]];
				const ab8 = a8 + (b8 - a8) * sx8;
				const n8 = ab8 + (c8 + (d8 - c8) * sx8 - ab8) * sy8;
				const sx16 = u16sx[x], a16 = g16[r160 + u16x0[x]], b16 = g16[r160 + u16x1[x]], c16 = g16[r161 + u16x0[x]], d16 = g16[r161 + u16x1[x]];
				const ab16 = a16 + (b16 - a16) * sx16;
				const n16 = ab16 + (c16 + (d16 - c16) * sx16 - ab16) * sy16;
				const nVal = n8 * .62 + n16 * .38;
				const organicDist = dist + (nVal - .5) * .28;
				const scorch = clamp01(1 - Math.max(0, (organicDist - .28) * 1.388889));
				bufR[row + x] = scorch * (.65 + .35 * nVal);
			}
		}
		const stampSeg = (x0, y0, x1, y1, wCore, wHalo, intensity, isPrimary) => {
			const pad = Math.ceil(wHalo * 2.4 + 1.5);
			const minX = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
			const maxX = Math.min(511, Math.ceil(Math.max(x0, x1) + pad));
			const minY = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
			const maxY = Math.min(511, Math.ceil(Math.max(y0, y1) + pad));
			const vx = x1 - x0, vy = y1 - y0;
			const invLen2 = 1 / (vx * vx + vy * vy + 1e-6);
			const invCore2 = 1 / (wCore * wCore) * EXP_LUT_SCALE;
			const invHalo2 = 1 / (wHalo * wHalo) * EXP_LUT_SCALE;
			const haloCut2 = wHalo * wHalo * 6.4;
			const coreCut2 = wCore * wCore * 6.8;
			const hScale = intensity * .72;
			const targetCore = isPrimary ? bufG : bufB;
			for (let py = minY; py <= maxY; py++) {
				const row = py * size;
				const pyVy = (py - y0) * vy;
				for (let px = minX; px <= maxX; px++) {
					let t = ((px - x0) * vx + pyVy) * invLen2;
					if (t < 0) t = 0;
					else if (t > 1) t = 1;
					const dx = px - (x0 + vx * t);
					const dy = py - (y0 + vy * t);
					const d2 = dx * dx + dy * dy;
					if (d2 >= haloCut2) continue;
					const idx = row + px;
					if (d2 < coreCut2) {
						const ci = d2 * invCore2 | 0;
						if (ci < EXP_LUT_N) {
							const cVal = EXP_NEG_LUT[ci] * intensity;
							if (cVal > targetCore[idx]) targetCore[idx] = cVal;
						}
					}
					const hi = d2 * invHalo2 | 0;
					if (hi < EXP_LUT_N) {
						const hVal = EXP_NEG_LUT[hi] * hScale;
						const na = bufA[idx] + hVal * .65;
						bufA[idx] = na > 1 ? 1 : na;
						const nr = bufR[idx] + hVal * .35;
						bufR[idx] = nr > 1 ? 1 : nr;
					}
				}
			}
		};
		const growBranch = (x, y, ang, steps, stepLen, width, depth, intensity) => {
			let curX = x, curY = y, curA = ang;
			let zigSign = rng() < .5 ? 1 : -1;
			const maxR2 = maxR * .98 * (maxR * .98);
			for (let s = 0; s < steps; s++) {
				const f = s / Math.max(1, steps);
				zigSign = -zigSign;
				const kink = zigSign * (depth === 0 ? .3 + rng() * .42 : .34 + rng() * .5) + (rng() - .5) * .36;
				curA += kink;
				let diff = Math.atan2(curY - cy, curX - cx) - curA;
				while (diff > Math.PI) diff -= Math.PI * 2;
				while (diff < -Math.PI) diff += Math.PI * 2;
				curA += diff * (depth === 0 ? .11 : .06);
				const segL = stepLen * (.72 + rng() * .52);
				const nx = curX + Math.cos(curA) * segL;
				const ny = curY + Math.sin(curA) * segL;
				const ddx = nx - cx, ddy = ny - cy;
				if (ddx * ddx + ddy * ddy > maxR2) break;
				const wNow = Math.max(1.05, width * (1 - f * .62));
				const intNow = intensity * (1 - f * .4);
				stampSeg(curX, curY, nx, ny, wNow, wNow * 3.1, intNow, depth === 0);
				if (depth < 2 && s >= 1 && s < steps - 1) {
					const forkChance = depth === 0 ? .56 : .4;
					if (rng() < forkChance) {
						const sign = rng() < .5 ? 1 : -1;
						const forkAngle = curA + sign * (.48 + rng() * .52);
						const childSteps = Math.max(3, Math.floor((steps - s) * (.58 + rng() * .32)));
						growBranch(nx, ny, forkAngle, childSteps, stepLen * .8, wNow * .64, depth + 1, intNow * .82);
					}
				}
				curX = nx;
				curY = ny;
			}
		};
		const mainCount = 15;
		for (let i = 0; i < mainCount; i++) {
			const baseA = i / mainCount * Math.PI * 2 + (rng() - .5) * .3;
			const isHero = i % 2 === 0;
			growBranch(cx, cy, baseA, isHero ? 16 + Math.floor(rng() * 5) : 11 + Math.floor(rng() * 4), isHero ? 13.8 : 11.6, isHero ? 3.8 : 2.5, 0, isHero ? 1 : .8);
		}
		const data = new Uint8Array(size * size * 4);
		for (let i = 0, len = size * size; i < len; i++) {
			const o = i << 2;
			data[o] = clamp01(bufR[i]) * 255 + .5 | 0;
			data[o + 1] = clamp01(bufG[i]) * 255 + .5 | 0;
			data[o + 2] = clamp01(bufB[i]) * 255 + .5 | 0;
			data[o + 3] = clamp01(bufA[i]) * 255 + .5 | 0;
		}
		const tex = new three.DataTexture(data, size, size, three.RGBAFormat);
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.magFilter = three.LinearFilter;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.generateMipmaps = true;
		tex.needsUpdate = true;
		return tex;
	}
	function acquireNoise(seed) {
		let entry = NOISE_CACHE.get(seed);
		if (!entry) {
			entry = {
				seed,
				refs: 0,
				texture: createPlasmaNoiseTexture(seed),
				groundTexture: createGroundLichtenbergTexture(seed)
			};
			NOISE_CACHE.set(seed, entry);
		}
		entry.refs++;
		return entry;
	}
	function releaseNoise(entry, retain = true) {
		if (!entry) return;
		entry.refs = Math.max(0, entry.refs - 1);
		if (!retain && entry.refs <= 0) {
			entry.texture.dispose();
			entry.groundTexture.dispose();
			NOISE_CACHE.delete(entry.seed);
		}
	}
	function makeIndexArray(indices, vertCount) {
		return vertCount <= 65535 ? new Uint16Array(indices) : new Uint32Array(indices);
	}
	function verifyAndFixIndexedOutwardWinding(positions, indices) {
		let vol6 = 0;
		for (let i = 0; i < indices.length; i += 3) {
			const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
			const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
			const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
			const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];
			vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
		}
		if (vol6 < 0) for (let i = 0; i < indices.length; i += 3) {
			const tmp = indices[i + 1];
			indices[i + 1] = indices[i + 2];
			indices[i + 2] = tmp;
		}
		return Math.abs(vol6) / 6;
	}
	function computeWeldedNormals(positions, indices) {
		const normals = new Float32Array(positions.length);
		for (let i = 0; i < indices.length; i += 3) {
			const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
			const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
			const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
			const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];
			const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
			const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
			const nx = e1y * e2z - e1z * e2y;
			const ny = e1z * e2x - e1x * e2z;
			const nz = e1x * e2y - e1y * e2x;
			normals[i0] += nx;
			normals[i0 + 1] += ny;
			normals[i0 + 2] += nz;
			normals[i1] += nx;
			normals[i1 + 1] += ny;
			normals[i1 + 2] += nz;
			normals[i2] += nx;
			normals[i2 + 1] += ny;
			normals[i2 + 2] += nz;
		}
		for (let i = 0; i < normals.length; i += 3) {
			const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
			normals[i] /= len;
			normals[i + 1] /= len;
			normals[i + 2] /= len;
		}
		return normals;
	}
	function buildWeldedLoftedSolid({ tipX, tailX, rings, sides, ridgePow = 1 }) {
		const positions = [], uvs = [], indices = [];
		positions.push(tailX, 0, 0);
		uvs.push(0, .5);
		const ringCount = rings.length;
		for (let r = 0; r < ringCount; r++) {
			const rg = rings[r];
			const u = (rg.x - tailX) / Math.max(1e-5, tipX - tailX);
			for (let s = 0; s < sides; s++) {
				const a = s / sides * Math.PI * 2 + (rg.twist || 0);
				const ridge = rg.ridgeAmp ? 1 + rg.ridgeAmp * Math.pow(Math.abs(Math.cos(a * (rg.ridgeCount || 4) * .5)), ridgePow) : 1;
				const y = (rg.cy || 0) + Math.cos(a) * rg.ry * ridge;
				const z = (rg.cz || 0) + Math.sin(a) * rg.rz * ridge;
				positions.push(rg.x, y, z);
				uvs.push(clamp01(u), 1 - Math.abs(s / sides * 2 - 1));
			}
		}
		const tipIdx = 1 + ringCount * sides;
		positions.push(tipX, 0, 0);
		uvs.push(1, .5);
		for (let s = 0; s < sides; s++) {
			const sNext = (s + 1) % sides;
			indices.push(0, 1 + sNext, 1 + s);
		}
		for (let r = 0; r < ringCount - 1; r++) {
			const base0 = 1 + r * sides, base1 = 1 + (r + 1) * sides;
			for (let s = 0; s < sides; s++) {
				const sNext = (s + 1) % sides;
				indices.push(base0 + s, base0 + sNext, base1 + sNext, base0 + s, base1 + sNext, base1 + s);
			}
		}
		const lastBase = 1 + (ringCount - 1) * sides;
		for (let s = 0; s < sides; s++) {
			const sNext = (s + 1) % sides;
			indices.push(lastBase + s, lastBase + sNext, tipIdx);
		}
		const posArr = new Float32Array(positions);
		const uvArr = new Float32Array(uvs);
		const idxArr = makeIndexArray(indices, posArr.length / 3);
		verifyAndFixIndexedOutwardWinding(posArr, idxArr);
		return {
			positions: posArr,
			normals: computeWeldedNormals(posArr, idxArr),
			uvs: uvArr,
			indices: idxArr
		};
	}
	function createCastAcceleratorGeo() {
		const positions = [], normals = [], uvs = [], partIds = [], meta = [], indices = [];
		const pushCaliperStage = (xBase, rMid, halfRad, halfAxial, jawCount, jawSpanRad, stageId, axialSweep) => {
			const segsPerJaw = 20;
			for (let j = 0; j < jawCount; j++) {
				const a0 = j / jawCount * Math.PI * 2;
				for (let plane = 0; plane < 2; plane++) {
					const base = positions.length / 3;
					for (let i = 0; i <= segsPerJaw; i++) {
						const u = i / segsPerJaw;
						const a = a0 + (u - .5) * jawSpanRad;
						const c = Math.cos(a), s = Math.sin(a);
						const tipTaper = Math.pow(Math.sin(u * Math.PI), .82);
						const xOff = (u - .5) * axialSweep * (j % 2 === 0 ? 1 : -1);
						const rW = halfRad * (.18 + .82 * tipTaper);
						const xW = halfAxial * (.2 + .8 * tipTaper);
						if (plane === 0) {
							positions.push(xBase + xOff - xW * .35, c * (rMid - rW), s * (rMid - rW));
							normals.push(1, c * .25, s * .25);
							uvs.push(u, 0);
							partIds.push(stageId);
							meta.push(j, jawCount, a0, 0);
							positions.push(xBase + xOff + xW * .35, c * (rMid + rW), s * (rMid + rW));
							normals.push(1, c * .25, s * .25);
							uvs.push(u, 1);
							partIds.push(stageId);
							meta.push(j, jawCount, a0, 0);
						} else {
							positions.push(xBase + xOff - xW, c * rMid, s * rMid);
							normals.push(0, c, s);
							uvs.push(u, 0);
							partIds.push(stageId);
							meta.push(j, jawCount, a0, 1);
							positions.push(xBase + xOff + xW, c * rMid, s * rMid);
							normals.push(0, c, s);
							uvs.push(u, 1);
							partIds.push(stageId);
							meta.push(j, jawCount, a0, 1);
						}
					}
					for (let i = 0; i < segsPerJaw; i++) {
						const idx0 = base + i * 2;
						indices.push(idx0, idx0 + 1, idx0 + 2, idx0 + 1, idx0 + 3, idx0 + 2);
					}
				}
			}
		};
		pushCaliperStage(-.62, .56, .086, .086, 2, Math.PI * .86, 0, .12);
		pushCaliperStage(-.02, .64, .094, .094, 2, Math.PI * .82, 1, .14);
		pushCaliperStage(.54, .48, .076, .076, 2, Math.PI * .78, 2, .1);
		const railSegs = 14;
		for (let b = 0; b < 4; b++) {
			const ang = b / 4 * Math.PI * 2 + Math.PI * .25;
			const ny = Math.cos(ang), nz = Math.sin(ang);
			const ty = -nz, tz = ny;
			for (let plane = 0; plane < 2; plane++) {
				const base = positions.length / 3;
				for (let i = 0; i <= railSegs; i++) {
					const u = i / railSegs;
					const x = -.82 + u * 1.66;
					const rad = .62 - u * .15 + Math.sin(u * Math.PI) * .07;
					const hw = .042 * (.35 + .65 * Math.sin(u * Math.PI));
					const cy = ny * rad, cz = nz * rad;
					const wy = plane === 0 ? ty * hw : ny * hw;
					const wz = plane === 0 ? tz * hw : nz * hw;
					positions.push(x, cy - wy, cz - wz);
					normals.push(0, plane === 0 ? ny : ty, plane === 0 ? nz : tz);
					uvs.push(u, 0);
					partIds.push(3);
					meta.push(b, 4, ang, plane);
					positions.push(x, cy + wy, cz + wz);
					normals.push(0, plane === 0 ? ny : ty, plane === 0 ? nz : tz);
					uvs.push(u, 1);
					partIds.push(3);
					meta.push(b, 4, ang, plane);
				}
				for (let i = 0; i < railSegs; i++) {
					const idx0 = base + i * 2;
					indices.push(idx0, idx0 + 1, idx0 + 2, idx0 + 1, idx0 + 3, idx0 + 2);
				}
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(new Float32Array(positions), 3));
		geo.setAttribute("normal", new three.BufferAttribute(new Float32Array(normals), 3));
		geo.setAttribute("uv", new three.BufferAttribute(new Float32Array(uvs), 2));
		geo.setAttribute("aPartId", new three.BufferAttribute(new Float32Array(partIds), 1));
		geo.setAttribute("aMeta", new three.BufferAttribute(new Float32Array(meta), 4));
		geo.setIndex(indices);
		return geo;
	}
	function createDartSolidAssemblyGeo() {
		const parts = [];
		for (let side = -1; side <= 1; side += 2) {
			const railPts = [
				{
					x: -.92,
					y: side * .125,
					hy: .022,
					hz: .024
				},
				{
					x: -.52,
					y: side * .148,
					hy: .028,
					hz: .03
				},
				{
					x: -.04,
					y: side * .128,
					hy: .024,
					hz: .025
				},
				{
					x: .42,
					y: side * .098,
					hy: .019,
					hz: .019
				},
				{
					x: .82,
					y: side * .064,
					hy: .013,
					hz: .013
				},
				{
					x: 1.04,
					y: side * .03,
					hy: .007,
					hz: .007
				}
			];
			const rPos = [], rUv = [], rIdx = [];
			const uvProf = [
				0,
				.5,
				1,
				.5
			];
			rPos.push(-1.02, side * .095, 0);
			rUv.push(0, .5);
			for (let i = 0; i < railPts.length; i++) {
				const rp = railPts[i];
				const u = (rp.x + 1.02) / 2.14;
				const ring = [
					[
						rp.x,
						rp.y + side * rp.hy * 1.15,
						0
					],
					[
						rp.x,
						rp.y,
						rp.hz
					],
					[
						rp.x,
						rp.y - side * rp.hy * .85,
						0
					],
					[
						rp.x,
						rp.y,
						-rp.hz
					]
				];
				for (let p = 0; p < 4; p++) {
					rPos.push(ring[p][0], ring[p][1], ring[p][2]);
					rUv.push(u, uvProf[p]);
				}
			}
			const tipIdx = 1 + railPts.length * 4;
			rPos.push(1.12, side * .018, 0);
			rUv.push(1, .5);
			for (let p = 0; p < 4; p++) {
				const pN = (p + 1) % 4;
				rIdx.push(0, 1 + pN, 1 + p);
			}
			for (let r = 0; r < railPts.length - 1; r++) {
				const b0 = 1 + r * 4, b1 = 1 + (r + 1) * 4;
				for (let p = 0; p < 4; p++) {
					const pN = (p + 1) % 4;
					rIdx.push(b0 + p, b0 + pN, b1 + pN, b0 + p, b1 + pN, b1 + p);
				}
			}
			const lastB = 1 + (railPts.length - 1) * 4;
			for (let p = 0; p < 4; p++) {
				const pN = (p + 1) % 4;
				rIdx.push(lastB + p, lastB + pN, tipIdx);
			}
			const posArr = new Float32Array(rPos);
			const idxArr = makeIndexArray(rIdx, posArr.length / 3);
			verifyAndFixIndexedOutwardWinding(posArr, idxArr);
			const normArr = computeWeldedNormals(posArr, idxArr);
			parts.push({
				geo: {
					positions: posArr,
					normals: normArr,
					uvs: new Float32Array(rUv),
					indices: idxArr
				},
				partId: 0
			});
		}
		const breech = buildWeldedLoftedSolid({
			tailX: -1.05,
			tipX: -.28,
			sides: 12,
			ridgePow: 1.6,
			rings: [
				{
					x: -.92,
					ry: .048,
					rz: .042,
					ridgeAmp: .24,
					ridgeCount: 4
				},
				{
					x: -.74,
					ry: .084,
					rz: .068,
					ridgeAmp: .26,
					ridgeCount: 4
				},
				{
					x: -.58,
					ry: .092,
					rz: .072,
					ridgeAmp: .28,
					ridgeCount: 4
				},
				{
					x: -.44,
					ry: .066,
					rz: .054,
					ridgeAmp: .22,
					ridgeCount: 4
				},
				{
					x: -.34,
					ry: .038,
					rz: .032,
					ridgeAmp: .16,
					ridgeCount: 4
				}
			]
		});
		parts.push({
			geo: breech,
			partId: 0
		});
		const spineRings = [];
		const spineSegs = 22;
		for (let i = 1; i < spineSegs; i++) {
			const f = i / spineSegs;
			const x = -.82 + f * 1.9699999999999998;
			const r = .03 * Math.sin(Math.pow(f, .78) * Math.PI) + .008 * (1 - f);
			spineRings.push({
				x,
				ry: r,
				rz: r,
				ridgeAmp: .16,
				ridgeCount: 4,
				twist: f * 3.2
			});
		}
		const coreSpine = buildWeldedLoftedSolid({
			tailX: -.86,
			tipX: PLASMA_DART_TIP_OFFSET,
			sides: 12,
			ridgePow: 1.4,
			rings: spineRings
		});
		parts.push({
			geo: coreSpine,
			partId: .25
		});
		for (let i = 0; i < 4; i++) {
			const ang = i / 4 * Math.PI * 2 + Math.PI * .25;
			const pod = buildWeldedLoftedSolid({
				tailX: -.16,
				tipX: .2,
				sides: 8,
				ridgePow: 1.5,
				rings: [
					{
						x: -.09,
						ry: .017,
						rz: .013,
						ridgeAmp: .22,
						ridgeCount: 4
					},
					{
						x: .02,
						ry: .026,
						rz: .02,
						ridgeAmp: .26,
						ridgeCount: 4
					},
					{
						x: .12,
						ry: .018,
						rz: .013,
						ridgeAmp: .18,
						ridgeCount: 4
					}
				]
			});
			const rad = .21;
			const oy = Math.cos(ang) * rad, oz = Math.sin(ang) * rad;
			const ca = Math.cos(ang), sa = Math.sin(ang);
			const rPos = new Float32Array(pod.positions.length);
			const rNorm = new Float32Array(pod.normals.length);
			for (let k = 0; k < pod.positions.length; k += 3) {
				const px = pod.positions[k] + (i % 2 === 0 ? .12 : -.26);
				const py = pod.positions[k + 1], pz = pod.positions[k + 2];
				rPos[k] = px;
				rPos[k + 1] = oy + py * ca - pz * sa;
				rPos[k + 2] = oz + py * sa + pz * ca;
				const nx = pod.normals[k], ny = pod.normals[k + 1], nz = pod.normals[k + 2];
				rNorm[k] = nx;
				rNorm[k + 1] = ny * ca - nz * sa;
				rNorm[k + 2] = ny * sa + nz * ca;
			}
			verifyAndFixIndexedOutwardWinding(rPos, pod.indices);
			parts.push({
				geo: {
					positions: rPos,
					normals: rNorm,
					uvs: pod.uvs,
					indices: pod.indices
				},
				partId: 1
			});
		}
		const finBase = [
			[
				-.56,
				.08,
				0
			],
			[
				-.78,
				.23,
				0
			],
			[
				-1.04,
				.28,
				0
			],
			[
				-.88,
				.12,
				0
			],
			[
				-.84,
				.06,
				0
			],
			[
				-.74,
				.14,
				.006
			],
			[
				-.74,
				.14,
				-.006
			]
		];
		const finUv = [
			.05,
			0,
			.55,
			.96,
			1,
			1,
			.72,
			.42,
			.15,
			0,
			.45,
			.32,
			.45,
			.32
		];
		const finTris = [
			0,
			5,
			1,
			1,
			5,
			2,
			2,
			5,
			3,
			3,
			5,
			4,
			4,
			5,
			0,
			0,
			1,
			6,
			1,
			2,
			6,
			2,
			3,
			6,
			3,
			4,
			6,
			4,
			0,
			6
		];
		for (let f = 0; f < 4; f++) {
			const ang = f / 4 * Math.PI * 2;
			const ca = Math.cos(ang), sa = Math.sin(ang);
			const fPos = new Float32Array(finBase.length * 3);
			for (let v = 0; v < finBase.length; v++) {
				const [fx, fy, fz] = finBase[v];
				fPos[v * 3] = fx;
				fPos[v * 3 + 1] = fy * ca - fz * sa;
				fPos[v * 3 + 2] = fy * sa + fz * ca;
			}
			const fIdx = makeIndexArray(finTris, fPos.length / 3);
			verifyAndFixIndexedOutwardWinding(fPos, fIdx);
			const fNorm = computeWeldedNormals(fPos, fIdx);
			parts.push({
				geo: {
					positions: fPos,
					normals: fNorm,
					uvs: new Float32Array(finUv),
					indices: fIdx
				},
				partId: 2
			});
		}
		let totalVerts = 0, totalIdx = 0;
		for (const p of parts) {
			totalVerts += p.geo.positions.length / 3;
			totalIdx += p.geo.indices.length;
		}
		const pos = new Float32Array(totalVerts * 3);
		const norm = new Float32Array(totalVerts * 3);
		const uv = new Float32Array(totalVerts * 2);
		const partAttr = new Float32Array(totalVerts);
		const idx = totalVerts <= 65535 ? new Uint16Array(totalIdx) : new Uint32Array(totalIdx);
		let vOff = 0, iOff = 0;
		for (const p of parts) {
			const nV = p.geo.positions.length / 3, nI = p.geo.indices.length;
			pos.set(p.geo.positions, vOff * 3);
			norm.set(p.geo.normals, vOff * 3);
			uv.set(p.geo.uvs, vOff * 2);
			for (let k = 0; k < nV; k++) partAttr[vOff + k] = p.partId;
			for (let k = 0; k < nI; k++) idx[iOff + k] = p.geo.indices[k] + vOff;
			vOff += nV;
			iOff += nI;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(pos, 3));
		geo.setAttribute("normal", new three.BufferAttribute(norm, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
		geo.setAttribute("aPartId", new three.BufferAttribute(partAttr, 1));
		geo.setIndex(new three.BufferAttribute(idx, 1));
		return geo;
	}
	function createPlasmaSheathAndVortexGeo() {
		const parts = [];
		const ranges = {};
		const sheath = buildWeldedLoftedSolid({
			tailX: -1.04,
			tipX: 1.19,
			sides: 18,
			ridgePow: 1.4,
			rings: [
				{
					x: -.82,
					ry: .095,
					rz: .082,
					ridgeAmp: .12,
					ridgeCount: 4,
					twist: 0
				},
				{
					x: -.44,
					ry: .175,
					rz: .145,
					ridgeAmp: .14,
					ridgeCount: 4,
					twist: .35
				},
				{
					x: -.02,
					ry: .19,
					rz: .155,
					ridgeAmp: .15,
					ridgeCount: 4,
					twist: .7
				},
				{
					x: .42,
					ry: .145,
					rz: .118,
					ridgeAmp: .12,
					ridgeCount: 4,
					twist: 1.05
				},
				{
					x: .82,
					ry: .092,
					rz: .075,
					ridgeAmp: .08,
					ridgeCount: 4,
					twist: 1.4
				},
				{
					x: 1.06,
					ry: .04,
					rz: .032,
					ridgeAmp: .04,
					ridgeCount: 4,
					twist: 1.75
				}
			]
		});
		parts.push({
			geo: sheath,
			partId: 0,
			key: "sheath"
		});
		const buildForgeCollar = () => {
			const pos = [], norm = [], uv = [], idx = [];
			const segU = 32, segV = 8;
			for (let iv = 0; iv <= segV; iv++) {
				const v = iv / segV;
				const x = -.22 + v * .44;
				const rad = .18 + Math.pow(1 - v, 1.6) * .36;
				for (let iu = 0; iu <= segU; iu++) {
					const u = iu / segU;
					const a = u * Math.PI * 2;
					const c = Math.cos(a), s = Math.sin(a);
					pos.push(x, c * rad, s * rad);
					norm.push(.42, c * .9, s * .9);
					uv.push(u, v);
				}
			}
			const stride = 33;
			for (let iv = 0; iv < segV; iv++) for (let iu = 0; iu < segU; iu++) {
				const a = iv * stride + iu, b = a + stride;
				idx.push(a, b, a + 1, a + 1, b, b + 1);
			}
			for (let disc = 0; disc < 2; disc++) {
				const base = pos.length / 3;
				const dSeg = 36;
				const rIn = disc === 0 ? .12 : .28;
				const rOut = disc === 0 ? .6 : .84;
				const xD = disc === 0 ? 0 : -.14;
				for (let i = 0; i <= dSeg; i++) {
					const u = i / dSeg;
					const a = u * Math.PI * 2;
					const c = Math.cos(a), s = Math.sin(a);
					pos.push(xD, c * rIn, s * rIn);
					norm.push(1, 0, 0);
					uv.push(u, .05);
					pos.push(xD, c * rOut, s * rOut);
					norm.push(1, 0, 0);
					uv.push(u, .95);
				}
				for (let i = 0; i < dSeg; i++) {
					const n = base + i * 2;
					idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
				}
			}
			return {
				positions: new Float32Array(pos),
				normals: new Float32Array(norm),
				uvs: new Float32Array(uv),
				indices: makeIndexArray(idx, pos.length / 3)
			};
		};
		parts.push({
			geo: buildForgeCollar(),
			partId: 4,
			key: "forgeCollar"
		});
		const buildStormVortexRibbon = ({ hMin, hMax, rWaist, rRootFlare, rTopFlare, segU, segV, twistTotal }) => {
			const pos = [], norm = [], uv = [], idx = [];
			for (let iv = 0; iv <= segV; iv++) {
				const v = iv / segV;
				const y = hMin + v * (hMax - hMin);
				const rad = rWaist + rRootFlare * Math.pow(1 - v, 2.8) + rTopFlare * Math.pow(v, 1.85);
				const tw = v * twistTotal;
				for (let iu = 0; iu <= segU; iu++) {
					const u = iu / segU;
					const a = u * Math.PI * 2 + tw;
					const c = Math.cos(a), s = Math.sin(a);
					pos.push(c * rad, y, s * rad);
					norm.push(c, .14 * (v - .35), s);
					uv.push(u, v);
				}
			}
			const stride = segU + 1;
			for (let iv = 0; iv < segV; iv++) for (let iu = 0; iu < segU; iu++) {
				const a = iv * stride + iu, b = a + stride;
				idx.push(a, b, a + 1, a + 1, b, b + 1);
			}
			const nArr = new Float32Array(norm);
			for (let k = 0; k < nArr.length; k += 3) {
				const l = Math.hypot(nArr[k], nArr[k + 1], nArr[k + 2]) || 1;
				nArr[k] /= l;
				nArr[k + 1] /= l;
				nArr[k + 2] /= l;
			}
			return {
				positions: new Float32Array(pos),
				normals: nArr,
				uvs: new Float32Array(uv),
				indices: makeIndexArray(idx, pos.length / 3)
			};
		};
		parts.push({
			geo: buildStormVortexRibbon({
				hMin: .02,
				hMax: 3.15,
				rWaist: .3,
				rRootFlare: .56,
				rTopFlare: .92,
				segU: 24,
				segV: 12,
				twistTotal: 3.1
			}),
			partId: 1,
			key: "vortexInner"
		});
		parts.push({
			geo: buildStormVortexRibbon({
				hMin: .02,
				hMax: 2.45,
				rWaist: .58,
				rRootFlare: .85,
				rTopFlare: 1.24,
				segU: 24,
				segV: 10,
				twistTotal: -2.6
			}),
			partId: 2,
			key: "vortexOuter"
		});
		parts.push({
			geo: buildStormVortexRibbon({
				hMin: .02,
				hMax: 1.18,
				rWaist: .72,
				rRootFlare: .22,
				rTopFlare: .34,
				segU: 28,
				segV: 8,
				twistTotal: .85
			}),
			partId: 3,
			key: "blastCrown"
		});
		let totalVerts = 0, totalIdx = 0;
		for (const p of parts) {
			totalVerts += p.geo.positions.length / 3;
			totalIdx += p.geo.indices.length;
		}
		const pos = new Float32Array(totalVerts * 3);
		const norm = new Float32Array(totalVerts * 3);
		const uv = new Float32Array(totalVerts * 2);
		const partAttr = new Float32Array(totalVerts);
		const idx = totalVerts <= 65535 ? new Uint16Array(totalIdx) : new Uint32Array(totalIdx);
		let vOff = 0, iOff = 0;
		for (const p of parts) {
			const nV = p.geo.positions.length / 3, nI = p.geo.indices.length;
			ranges[p.key] = {
				start: iOff,
				count: nI
			};
			pos.set(p.geo.positions, vOff * 3);
			norm.set(p.geo.normals, vOff * 3);
			uv.set(p.geo.uvs, vOff * 2);
			for (let k = 0; k < nV; k++) partAttr[vOff + k] = p.partId;
			for (let k = 0; k < nI; k++) idx[iOff + k] = p.geo.indices[k] + vOff;
			vOff += nV;
			iOff += nI;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(pos, 3));
		geo.setAttribute("normal", new three.BufferAttribute(norm, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
		geo.setAttribute("aPartId", new three.BufferAttribute(partAttr, 1));
		geo.setIndex(new three.BufferAttribute(idx, 1));
		ranges.empVortex = {
			start: ranges.vortexInner.start,
			count: ranges.vortexInner.count + ranges.vortexOuter.count + ranges.blastCrown.count
		};
		geo.userData.ranges = ranges;
		return geo;
	}
	function createImpactSurfaceGeo() {
		const rC = 2.85;
		const positions = new Float32Array([
			-2.85,
			.016,
			-2.85,
			rC,
			.016,
			-2.85,
			rC,
			.016,
			rC,
			-2.85,
			.016,
			rC
		]);
		const uvs = new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]);
		const indices = [
			0,
			2,
			1,
			0,
			3,
			2
		];
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		return geo;
	}
	function createOzoneVaporGeo(profile, seed) {
		const rng = mulberry32(seed ^ 1656758163);
		const count = profile.vaporCount;
		const geo = new three.InstancedBufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(new Float32Array([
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
		]), 3));
		geo.setAttribute("uv", new three.BufferAttribute(new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]), 2));
		geo.setIndex([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		const spawn = new Float32Array(count * 4);
		const motion = new Float32Array(count * 4);
		const visual = new Float32Array(count * 4);
		const trailN = Math.max(8, Math.floor(count * .34));
		const impactN = count - trailN;
		for (let i = 0; i < count; i++) {
			const o = i * 4;
			if (i < impactN) {
				const az = i / Math.max(1, impactN) * Math.PI * 2 + (rng() - .5) * .45;
				const r0 = .24 + rng() * .96;
				const spd = 1 + rng() * 1.65;
				spawn[o] = Math.cos(az) * r0;
				spawn[o + 1] = .22 + rng() * .82;
				spawn[o + 2] = Math.sin(az) * r0;
				spawn[o + 3] = .01 + rng() * .14;
				motion[o] = Math.cos(az) * spd;
				motion[o + 1] = .45 + rng() * .92;
				motion[o + 2] = Math.sin(az) * spd;
				motion[o + 3] = .78 + rng() * .52;
				visual[o] = .85 + rng() * .72;
				visual[o + 1] = rng() * Math.PI * 2;
				visual[o + 2] = (rng() - .5) * 1.6;
				visual[o + 3] = 1;
			} else {
				const k = i - impactN;
				const ang = rng() * Math.PI * 2;
				spawn[o] = Math.cos(ang) * (.14 + rng() * .24);
				spawn[o + 1] = Math.sin(ang) * (.14 + rng() * .24);
				spawn[o + 2] = 0;
				spawn[o + 3] = k / trailN;
				motion[o] = -.6 - rng() * .8;
				motion[o + 1] = Math.cos(ang) * (.35 + rng() * .45);
				motion[o + 2] = Math.sin(ang) * (.35 + rng() * .45);
				motion[o + 3] = .34 + rng() * .2;
				visual[o] = .48 + rng() * .34;
				visual[o + 1] = rng() * Math.PI * 2;
				visual[o + 2] = (rng() - .5) * 2.2;
				visual[o + 3] = 0;
			}
		}
		geo.setAttribute("aSpawn", new three.InstancedBufferAttribute(spawn, 4));
		geo.setAttribute("aMotion", new three.InstancedBufferAttribute(motion, 4));
		geo.setAttribute("aVisual", new three.InstancedBufferAttribute(visual, 4));
		geo.instanceCount = count;
		geo.userData.phaseCounts = {
			impactOnly: impactN,
			all: count
		};
		return geo;
	}
	function createBallisticSparksGeo(profile, seed) {
		const rng = mulberry32(seed ^ 998372394);
		const count = profile.sparkCount;
		const baseNeedle = buildWeldedLoftedSolid({
			tailX: -.34,
			tipX: .34,
			sides: 4,
			rings: [{
				x: 0,
				ry: .011,
				rz: .011
			}]
		});
		const geo = new three.InstancedBufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(baseNeedle.positions, 3));
		geo.setAttribute("normal", new three.BufferAttribute(baseNeedle.normals, 3));
		geo.setAttribute("uv", new three.BufferAttribute(baseNeedle.uvs, 2));
		geo.setIndex(new three.BufferAttribute(baseNeedle.indices, 1));
		const spawn = new Float32Array(count * 4);
		const motion = new Float32Array(count * 4);
		const visual = new Float32Array(count * 4);
		const chargeN = Math.floor(count * .14);
		const launchN = Math.floor(count * .14);
		const flightN = Math.floor(count * .24);
		const impactN = count - chargeN - launchN - flightN;
		for (let i = 0; i < count; i++) {
			const o = i * 4;
			if (i < impactN) {
				const az = rng() * Math.PI * 2;
				const elev = -.32 + rng() * 1.45;
				const spd = 4.8 + rng() * 8.6;
				spawn[o] = (rng() - .5) * .32;
				spawn[o + 1] = .16 + rng() * .72;
				spawn[o + 2] = (rng() - .5) * .32;
				spawn[o + 3] = rng() * .08;
				motion[o] = Math.cos(az) * Math.cos(elev) * spd;
				motion[o + 1] = Math.sin(elev) * spd + 1.4;
				motion[o + 2] = Math.sin(az) * Math.cos(elev) * spd;
				motion[o + 3] = .36 + rng() * .56;
				visual[o] = .38 + rng() * .42;
				visual[o + 1] = rng();
				visual[o + 2] = rng();
				visual[o + 3] = 3;
			} else if (i < impactN + flightN) {
				const k = i - impactN;
				const az = rng() * Math.PI * 2;
				const radSpd = 1.4 + rng() * 2.6;
				spawn[o] = Math.cos(az) * .18;
				spawn[o + 1] = Math.sin(az) * .18;
				spawn[o + 2] = (rng() - .5) * .35;
				spawn[o + 3] = k / Math.max(1, flightN);
				motion[o] = -2.4 - rng() * 3.6;
				motion[o + 1] = Math.cos(az) * radSpd;
				motion[o + 2] = Math.sin(az) * radSpd;
				motion[o + 3] = .24 + rng() * .18;
				visual[o] = .3 + rng() * .3;
				visual[o + 1] = rng();
				visual[o + 2] = rng();
				visual[o + 3] = 2;
			} else if (i < impactN + flightN + launchN) {
				const az = rng() * Math.PI * 2;
				const spread = .35 + rng() * .85;
				const spd = 4.2 + rng() * 5.8;
				spawn[o] = .3;
				spawn[o + 1] = Math.cos(az) * .18;
				spawn[o + 2] = Math.sin(az) * .18;
				spawn[o + 3] = rng() * .03;
				motion[o] = spd * (rng() < .65 ? .8 : -.7);
				motion[o + 1] = Math.cos(az) * spd * spread;
				motion[o + 2] = Math.sin(az) * spd * spread;
				motion[o + 3] = .22 + rng() * .2;
				visual[o] = .34 + rng() * .32;
				visual[o + 1] = rng();
				visual[o + 2] = rng();
				visual[o + 3] = 1;
			} else {
				const f = (i - (impactN + flightN + launchN)) / Math.max(1, chargeN);
				const az = rng() * Math.PI * 2;
				const spd = 1.8 + rng() * 3.2;
				spawn[o] = -.85 + f * 1.9;
				spawn[o + 1] = Math.cos(az) * .16;
				spawn[o + 2] = Math.sin(az) * .16;
				spawn[o + 3] = .05 + f * .88;
				motion[o] = -.9 - rng() * 1.8;
				motion[o + 1] = Math.cos(az) * spd;
				motion[o + 2] = Math.sin(az) * spd;
				motion[o + 3] = .18 + rng() * .16;
				visual[o] = .28 + rng() * .26;
				visual[o + 1] = rng();
				visual[o + 2] = rng();
				visual[o + 3] = 0;
			}
		}
		geo.setAttribute("aSpawn", new three.InstancedBufferAttribute(spawn, 4));
		geo.setAttribute("aMotion", new three.InstancedBufferAttribute(motion, 4));
		geo.setAttribute("aVisual", new three.InstancedBufferAttribute(visual, 4));
		geo.instanceCount = count;
		geo.userData.phaseCounts = {
			impactOnly: impactN,
			impactFlight: impactN + flightN,
			all: count
		};
		return geo;
	}
	function createShockConesGeo() {
		const pos = [], uv = [], metaA = [], metaB = [], idx = [];
		const ranges = {};
		let sStart = idx.length;
		const ringSegs = 40;
		for (let r = 0; r < 3; r++) {
			const base = pos.length / 3;
			const delay = r * .024;
			const maxR = .88 + r * .16;
			const length = .58 + r * .14;
			const life = .22 + r * .025;
			for (let i = 0; i <= ringSegs; i++) {
				const u = i / ringSegs;
				for (let side = 0; side < 2; side++) {
					pos.push(u, side, 0);
					uv.push(u, side);
					metaA.push(0, r, delay, maxR);
					metaB.push(length, life, r * 1.9, 0);
				}
			}
			for (let i = 0; i < ringSegs; i++) {
				const n = base + i * 2;
				idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
			}
		}
		ranges.launchRings = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		const coneU = 10, coneV = 28;
		for (let layer = 0; layer < 2; layer++) {
			const base = pos.length / 3;
			for (let iu = 0; iu <= coneU; iu++) {
				const u = iu / coneU;
				for (let iv = 0; iv <= coneV; iv++) {
					const v = iv / coneV;
					pos.push(u, v, layer);
					uv.push(u, v);
					metaA.push(1, layer, 0, 0);
					metaB.push(0, 0, 0, 0);
				}
			}
			const stride = 29;
			for (let iu = 0; iu < coneU; iu++) for (let iv = 0; iv < coneV; iv++) {
				const a = base + iu * stride + iv, b = a + stride;
				idx.push(a, b, a + 1, a + 1, b, b + 1);
			}
		}
		ranges.machCone = {
			start: sStart,
			count: idx.length - sStart
		};
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(new Float32Array(pos), 3));
		geo.setAttribute("uv", new three.BufferAttribute(new Float32Array(uv), 2));
		geo.setAttribute("aMetaA", new three.BufferAttribute(new Float32Array(metaA), 4));
		geo.setAttribute("aMetaB", new three.BufferAttribute(new Float32Array(metaB), 4));
		geo.setIndex(idx);
		geo.userData.ranges = ranges;
		return geo;
	}
	function createRealLightningMegaGeo(profile, seed) {
		const rng = mulberry32(seed ^ 1170776607);
		const pos = [], uv = [], metaA = [], metaB = [], metaC = [], idx = [];
		const ranges = {};
		const pushRibbon = (segs, type, subId, a2, a3, b0, b1, b2, b3, c0, c1, c2, c3) => {
			const base = pos.length / 3;
			for (let i = 0; i <= segs; i++) {
				const u = i / segs;
				for (let side = 0; side < 2; side++) {
					pos.push(u, side * 2 - 1, 0);
					uv.push(u, side);
					metaA.push(type, subId, a2, a3);
					metaB.push(b0, b1, b2, b3);
					metaC.push(c0, c1, c2, c3);
				}
			}
			for (let i = 0; i < segs; i++) {
				const n = base + i * 2;
				idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
			}
		};
		let sStart = idx.length;
		const chTrunks = [];
		for (let i = 0; i < 20; i++) if (i < 8) {
			const ang = i / 8 * Math.PI * 2 + (rng() - .5) * .25;
			const startR = .82 + rng() * .36;
			const xOff = (rng() - .5) * 1.45;
			const width = i % 2 === 0 ? .112 : .082;
			const jitter = .24 + rng() * .08;
			chTrunks.push({
				ang,
				startR,
				xOff,
				jitter,
				mode: 0
			});
			pushRibbon(profile.chargeSegs, 0, i, ang, startR, xOff, width, jitter, i, 0, 0, i % 3 === 0 ? 1 : 0, 0);
		} else if (i < 14) {
			const k = i - 8;
			const ang = k / 6 * Math.PI * 2 + .35;
			const startR = .6 + k % 2 * .18;
			const xOff = -.72 + k % 3 * .72;
			const width = .095;
			const jitter = .2 + rng() * .07;
			chTrunks.push({
				ang,
				startR,
				xOff,
				jitter,
				mode: 1
			});
			pushRibbon(profile.chargeSegs, 0, i, ang, startR, xOff, width, jitter, i, 1, 0, k % 2 === 0 ? .85 : .2, 0);
		} else {
			const pIdx = i - 14;
			const tr = chTrunks[pIdx];
			const uAttach = .3 + pIdx % 3 * .18;
			const forkAng = tr.ang + (pIdx % 2 === 0 ? .62 : -.62);
			pushRibbon(Math.max(8, Math.floor(profile.chargeSegs * .65)), 0, i, tr.ang, tr.startR, tr.xOff, .056, tr.jitter, pIdx, 2, uAttach, forkAng, 1);
		}
		ranges.chargeSnapArcs = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		for (let i = 0; i < 6; i++) {
			const ang0 = i / 6 * Math.PI * 2;
			const rad0 = 1.02 + i % 2 * .28;
			const spinDir = i % 2 === 0 ? 1 : -1;
			const width = i % 2 === 0 ? .105 : .078;
			const jitter = .19 + rng() * .06;
			pushRibbon(profile.chargeSegs, 1, i, ang0, rad0, spinDir, width, jitter, i, i % 2 === 0 ? .85 : .25, 0, 0, 0);
		}
		ranges.chargeSpiralWhips = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		const dartTrunks = [];
		for (let i = 0; i < 16; i++) if (i < 6) {
			const ang = i / 6 * Math.PI * 2 + .15;
			const rad = .15 + i % 2 * .09;
			const len = 2.05 + rng() * .62;
			const width = i < 2 ? .095 : .068;
			const jitter = .16 + rng() * .05;
			dartTrunks.push({
				ang,
				rad,
				len,
				jitter
			});
			pushRibbon(profile.dartArcSegs, 2, i, ang, rad, len, width, jitter, i, 0, 0, i % 3 === 0 ? 1 : 0, 0);
		} else if (i < 11) {
			const k = i - 6;
			const ang = k / 5 * Math.PI * 2 + .38;
			const reachR = .42 + rng() * .24;
			const len = 2.35 + rng() * .68;
			const width = .078;
			const jitter = .21 + rng() * .06;
			dartTrunks.push({
				ang,
				rad: reachR,
				len,
				jitter
			});
			pushRibbon(profile.dartArcSegs, 2, i, ang, reachR, len, width, jitter, i, 1, 0, k % 2 === 0 ? .9 : 0, 0);
		} else {
			const pIdx = 6 + (i - 11);
			const tr = dartTrunks[pIdx];
			const uAttach = .32 + (i - 11) % 3 * .16;
			const forkAng = tr.ang + (i % 2 === 0 ? .62 : -.62);
			pushRibbon(Math.max(8, Math.floor(profile.dartArcSegs * .65)), 2, i, tr.ang, tr.rad, tr.len, .048, tr.jitter, pIdx, 2, uAttach, forkAng, 1);
		}
		ranges.dartBodyLightning = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		const crownTrunks = [];
		for (let i = 0; i < 10; i++) if (i < 6) {
			const az = i / 6 * Math.PI * 2 + .25;
			const reachR = .62 + i % 3 * .2;
			const xLag = -.35 + i * .22;
			const xSweep = 1.15 + i % 2 * .55;
			const width = i < 2 ? .095 : .068;
			const jitter = .22 + rng() * .06;
			crownTrunks.push({
				az,
				reachR,
				xLag,
				xSweep,
				jitter
			});
			pushRibbon(profile.crownSegs, 3, i, az, reachR, xLag, xSweep, width, jitter, i, 0, 0, i % 2 === 0 ? .85 : .1);
		} else {
			const pIdx = i - 6;
			const tr = crownTrunks[pIdx];
			const uAttach = .34 + pIdx % 2 * .22;
			const forkAz = tr.az + (pIdx % 2 === 0 ? .72 : -.72);
			pushRibbon(Math.max(8, Math.floor(profile.crownSegs * .65)), 3, i, tr.az, tr.reachR, tr.xLag, tr.xSweep, .046, tr.jitter, pIdx, 1, uAttach, forkAz);
		}
		ranges.airborneCrownArcs = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		const streamDefs = [
			{
				phase: 0,
				dir: 1,
				rad: .2,
				width: .13,
				len: 5.4,
				accent: 0
			},
			{
				phase: Math.PI * .5,
				dir: -1,
				rad: .28,
				width: .108,
				len: 6,
				accent: .85
			},
			{
				phase: Math.PI,
				dir: 1.15,
				rad: .16,
				width: .1,
				len: 4.8,
				accent: .35
			},
			{
				phase: Math.PI * 1.5,
				dir: -1.2,
				rad: .24,
				width: .088,
				len: 5.2,
				accent: .65
			}
		];
		for (let i = 0; i < streamDefs.length; i++) {
			const sd = streamDefs[i];
			pushRibbon(profile.ribbonSegs, 4, i, sd.phase, sd.dir, sd.rad, sd.width, sd.len, 0, sd.accent, 0, 0, 0);
		}
		ranges.helicalPlasmaStreams = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		const wkTrunks = [];
		for (let i = 0; i < 12; i++) if (i < 7) {
			const ang = i / 7 * Math.PI * 2 + .18;
			const rad = .16 + i % 3 * .08;
			const trailLen = 4.6 + i % 3 * .72;
			const width = i < 2 ? .102 : .072;
			const jitter = .24 + rng() * .07;
			wkTrunks.push({
				ang,
				rad,
				trailLen,
				jitter
			});
			pushRibbon(profile.wakeArcSegs, 5, i, ang, rad, trailLen, width, jitter, i, 0, 0, i % 3 === 0 ? 1 : 0, 0);
		} else {
			const pIdx = i - 7;
			const tr = wkTrunks[pIdx];
			const uAttach = .24 + pIdx * .13;
			const forkAng = tr.ang + (pIdx % 2 === 0 ? .68 : -.68);
			pushRibbon(Math.max(8, Math.floor(profile.wakeArcSegs * .65)), 5, i, tr.ang, tr.rad, tr.trailLen, .048, tr.jitter, pIdx, 1, uAttach, forkAng, 1);
		}
		ranges.wakeForkedLightning = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		for (let r = 0; r < 5; r++) {
			const phaseOff = r / 5;
			const maxR = .34 + r % 2 * .11;
			const life = .22;
			for (let a = 0; a < 3; a++) pushRibbon(12, 6, r * 3 + a, phaseOff, 0, maxR, life, a / 3 * Math.PI * 2 + r * .92, r, a, (r + a) % 2 === 0 ? .8 : .22, 0, 0);
		}
		ranges.hypersonicShockArcs = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		const skyForkSpecs = [];
		for (let i = 0; i < 16; i++) if (i === 0) pushRibbon(profile.skyBoltSegs, 7, i, 0, 0, 1, .34, .88, .48, 0, 0, .2, 0);
		else if (i < 3) {
			const k = i - 1;
			const az = k * Math.PI + .52;
			const topR = .68 + k * .32;
			const skyHFrac = .96 + k * .05;
			pushRibbon(profile.skyBoltSegs, 7, i, az, topR, skyHFrac, .17, .78 + k * .08, .38, 1, 0, k === 1 ? .85 : 0, 0);
		} else if (i < 11) {
			const k = i - 3;
			const az = k * 2.39996323 % (Math.PI * 2) + .3;
			const reachR = 1.65 + rng() * 1.45;
			const uAttach = .16 + k / 8 * .58;
			const width = k % 2 === 0 ? .118 : .082;
			const life = .68 + rng() * .22;
			const jitter = .32 + rng() * .1;
			const hitsGround = k < 5 ? 1 : 0;
			skyForkSpecs.push({
				az,
				reachR,
				uAttach,
				life,
				jitter,
				hitsGround,
				id: i
			});
			pushRibbon(Math.max(14, Math.floor(profile.skyBoltSegs * .62)), 7, i, az, reachR, uAttach, width, life, jitter, 2, hitsGround, k % 2 === 0 ? .82 : 0, 0);
		} else {
			const pIdx = i - 11;
			const pf = skyForkSpecs[pIdx];
			const subAz = pf.az + (pIdx % 2 === 0 ? .66 : -.68);
			pushRibbon(10, 7, i, pf.az, pf.reachR, pf.uAttach, .056, pf.life, pf.jitter, 3, pf.hitsGround, subAz, pf.id);
		}
		ranges.orbitalSkyThunderbolts = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		for (let i = 0; i < 32; i++) {
			const az = i * 2.39996323;
			const yDir = -.25 + (i + .5) / 32 * 1.22;
			const isHero = i % 3 === 0;
			const len = isHero ? 2.35 + rng() * .95 : 1.25 + rng() * .75;
			const width = isHero ? .1 : .058;
			const speed = isHero ? 3.2 + rng() * 1.2 : 2 + rng() * 1;
			const life = isHero ? .17 + rng() * .04 : .12 + rng() * .04;
			pushRibbon(10, 8, i, az, yDir, len, width, speed, life, i % 2 === 0 ? .72 : 0, .22 + rng() * .09, 0, 0);
		}
		ranges.impactNeedleBurst = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		for (let i = 0; i < 10; i++) {
			const az0 = i / 10 * Math.PI * 2 + .24;
			const uAttach = .76 + i % 5 * .044;
			const reachR = 1.85 + i % 3 * .36;
			const tipY = .36 + i % 5 * .42;
			const spinDir = i % 2 === 0 ? 1 : -1;
			const life = .68 + i % 3 * .08;
			const accent = i % 2 === 0 ? .82 : .2;
			pushRibbon(18, 9, i, az0, uAttach, reachR, tipY, spinDir, life, accent, 0, 0, 0);
		}
		ranges.empShockTendrils = {
			start: sStart,
			count: idx.length - sStart
		};
		sStart = idx.length;
		const skyTrunks = [];
		const gndTrunks = [];
		for (let i = 0; i < 24; i++) if (i < 5) {
			const az = i / 5 * Math.PI * 2 + .45;
			const reachR = 1.95 + rng() * .95;
			const archH = 1.95 + rng() * 1.15;
			const width = i % 2 === 0 ? .125 : .09;
			const life = .76 + rng() * .22;
			const jitter = .3 + rng() * .09;
			skyTrunks.push({
				az,
				reachR,
				archH,
				life,
				jitter
			});
			pushRibbon(profile.cageSegs, 10, i, az, reachR, archH, width, life, jitter, 0, 0, i % 2 === 0 ? .85 : 0, i);
		} else if (i < 10) {
			const pIdx = i - 5;
			const tr = skyTrunks[pIdx];
			const uAttach = .3 + pIdx % 3 * .16;
			const forkAz = tr.az + (pIdx % 2 === 0 ? .64 : -.64);
			pushRibbon(Math.max(10, Math.floor(profile.cageSegs * .65)), 10, i, tr.az, tr.reachR, tr.archH, .062, tr.life, tr.jitter, 1, uAttach, forkAz, pIdx);
		} else if (i < 15) {
			const k = i - 10;
			const az = k / 5 * Math.PI * 2 + .22;
			const reachR = 2.15 + rng() * .88;
			const archH = .42 + rng() * .3;
			const width = k % 2 === 0 ? .112 : .08;
			const life = .88 + rng() * .22;
			const jitter = .24 + rng() * .07;
			gndTrunks.push({
				az,
				reachR,
				archH,
				life,
				jitter
			});
			pushRibbon(profile.cageSegs, 10, i, az, reachR, archH, width, life, jitter, 2, 0, k % 2 === 0 ? .82 : 0, k);
		} else if (i < 20) {
			const pIdx = i - 15;
			const tr = gndTrunks[pIdx];
			const uAttach = .34 + pIdx % 2 * .2;
			const forkAz = tr.az + (pIdx % 2 === 0 ? .58 : -.58);
			pushRibbon(Math.max(10, Math.floor(profile.cageSegs * .65)), 10, i, tr.az, tr.reachR, tr.archH, .056, tr.life, tr.jitter, 3, uAttach, forkAz, pIdx);
		} else {
			const k = i - 20;
			const az = k / 4 * Math.PI * 2 + .4;
			const reachR = 1.65 + rng() * .85;
			const archH = .44 + rng() * .36;
			const width = .082;
			const delay = .62 + k * .14;
			const jitter = .22 + rng() * .06;
			pushRibbon(Math.max(10, Math.floor(profile.cageSegs * .7)), 10, i, az, reachR, archH, width, delay, jitter, 5, 0, k % 2 === 0 ? .85 : 0, k);
		}
		ranges.stormForkedCage = {
			start: sStart,
			count: idx.length - sStart
		};
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(new Float32Array(pos), 3));
		geo.setAttribute("uv", new three.BufferAttribute(new Float32Array(uv), 2));
		geo.setAttribute("aMetaA", new three.BufferAttribute(new Float32Array(metaA), 4));
		geo.setAttribute("aMetaB", new three.BufferAttribute(new Float32Array(metaB), 4));
		geo.setAttribute("aMetaC", new three.BufferAttribute(new Float32Array(metaC), 4));
		geo.setIndex(idx);
		geo.userData.ranges = ranges;
		return geo;
	}
	function createAdditiveBillboardsGeo(profile, seed) {
		const rng = mulberry32(seed ^ 434480253);
		const dustCount = profile.dustCount;
		const heroCount = 13;
		const total = heroCount + dustCount;
		const geo = new three.InstancedBufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(new Float32Array([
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
		]), 3));
		geo.setAttribute("uv", new three.BufferAttribute(new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]), 2));
		geo.setIndex([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		const spawn = new Float32Array(total * 4);
		const motion = new Float32Array(total * 4);
		const visual = new Float32Array(total * 4);
		const setInst = (idx, sx, sy, sz, sw, mx, my, mz, mw, vx, vy, vz, vw) => {
			const o = idx * 4;
			spawn[o] = sx;
			spawn[o + 1] = sy;
			spawn[o + 2] = sz;
			spawn[o + 3] = sw;
			motion[o] = mx;
			motion[o + 1] = my;
			motion[o + 2] = mz;
			motion[o + 3] = mw;
			visual[o] = vx;
			visual[o + 1] = vy;
			visual[o + 2] = vz;
			visual[o + 3] = vw;
		};
		setInst(0, 0, 0, 0, 0, 0, 0, 0, .34, 2.5, 0, 0, 0);
		setInst(1, 0, 0, 0, .14, 0, 0, 0, .62, 2, 1, .4, 0);
		setInst(2, .25, 0, 0, .68, 0, 0, 0, .34, 3.2, 2, 0, 0);
		setInst(3, .3, 0, 0, 0, 0, 0, 0, .2, 3.1, 3, .2, 0);
		setInst(4, .88, 0, 0, 0, 0, 0, 0, 1, 1.65, 2, 0, 1);
		setInst(5, .02, 0, 0, 0, 0, 0, 0, 1, 2.1, 2.5, 0, 1);
		setInst(6, -.82, 0, 0, 0, 0, 0, 0, 1, 1.45, 3, 0, 1);
		setInst(7, 0, 0, 0, 0, 0, 0, 0, .28, 4.4, 5, 0, 1);
		setInst(8, 0, .14, 0, 0, 0, 0, 0, .24, 3.8, 5.5, .6, 1);
		setInst(9, 0, .18, 0, 0, 0, 0, 0, .92, 3.2, 6, 0, 1);
		setInst(10, 0, 1.55, 0, 0, 0, 0, 0, .92, 3.6, 7, 0, 1);
		setInst(11, 0, 3.8, 0, 0, 0, 0, 0, .88, 3.2, 7, 0, 1);
		setInst(12, 0, 0, 0, 0, 0, 0, 0, .22, 5.2, 8, 0, 1);
		const impactDustN = Math.round(dustCount * .46);
		const flightDustN = Math.round(dustCount * .32);
		for (let i = 0; i < dustCount; i++) {
			const idx = heroCount + i;
			if (i < impactDustN) {
				const az = rng() * Math.PI * 2;
				const r0 = .18 + rng() * 2.45;
				setInst(idx, Math.cos(az) * r0, .1 + rng() * 1.45, Math.sin(az) * r0, rng() * .34, Math.cos(az) * (.35 + rng() * .85), .38 + rng() * .85, Math.sin(az) * (.35 + rng() * .85), .72 + rng() * .58, .11 + rng() * .15, 2, rng() * 6.28, 2);
			} else if (i < impactDustN + flightDustN) {
				const k = i - impactDustN;
				const ang = rng() * Math.PI * 2;
				const r = .16 + rng() * .58;
				setInst(idx, Math.cos(ang) * r, Math.sin(ang) * r, (rng() - .5) * .3, k / Math.max(1, flightDustN), -1.2 - rng() * 1.4, Math.cos(ang) * .55, Math.sin(ang) * .55, .28 + rng() * .26, .1 + rng() * .13, 1, rng() * 6.28, 2);
			} else {
				const ang = rng() * Math.PI * 2;
				const r = .55 + rng() * .72;
				setInst(idx, (rng() - .5) * 1.25, Math.cos(ang) * r, Math.sin(ang) * r, rng() * .55, (rng() - .5) * .4, -Math.cos(ang) * 1.5, -Math.sin(ang) * 1.5, .3 + rng() * .24, .11 + rng() * .12, 0, rng() * 6.28, 2);
			}
		}
		geo.setAttribute("aSpawn", new three.InstancedBufferAttribute(spawn, 4));
		geo.setAttribute("aMotion", new three.InstancedBufferAttribute(motion, 4));
		geo.setAttribute("aVisual", new three.InstancedBufferAttribute(visual, 4));
		geo.instanceCount = total;
		geo.userData.phaseCounts = {
			impactOnly: heroCount + impactDustN,
			impactFlight: heroCount + impactDustN + flightDustN,
			all: total
		};
		return geo;
	}
	const GEO_BUNDLE_CACHE = /* @__PURE__ */ new Map();
	function clearPlasmaDartSharedCache() {
		for (const entry of NOISE_CACHE.values()) {
			entry.texture.dispose();
			entry.groundTexture.dispose();
		}
		NOISE_CACHE.clear();
		for (const entry of GEO_BUNDLE_CACHE.values()) for (const g of Object.values(entry.geos)) g.dispose();
		GEO_BUNDLE_CACHE.clear();
	}
	function acquireGeoBundle(seed, quality) {
		const key = `${seed}:${quality}`;
		let entry = GEO_BUNDLE_CACHE.get(key);
		if (!entry) {
			const profile = QUALITY_PROFILES[quality];
			const geos = {
				castAccelerator: createCastAcceleratorGeo(),
				dartSolidAssembly: createDartSolidAssemblyGeo(),
				plasmaSheathAndVortex: createPlasmaSheathAndVortexGeo(),
				impactSurface: createImpactSurfaceGeo(),
				ozoneVapor: createOzoneVaporGeo(profile, seed),
				ballisticSparks: createBallisticSparksGeo(profile, seed),
				shockCones: createShockConesGeo(),
				realLightningMega: createRealLightningMegaGeo(profile, seed),
				additiveBillboards: createAdditiveBillboardsGeo(profile, seed)
			};
			for (const [k, g] of Object.entries(geos)) if (k === "castAccelerator") g.boundingSphere = new three.Sphere(new three.Vector3(0, 0, 0), 2.4);
			else if (k === "dartSolidAssembly") g.boundingSphere = new three.Sphere(new three.Vector3(0, 0, 0), 1.6);
			else if (k === "impactSurface") g.boundingSphere = new three.Sphere(new three.Vector3(0, 0, 0), 8.5);
			else g.boundingSphere = new three.Sphere(new three.Vector3(0, 1.5, 0), 220);
			entry = {
				key,
				refs: 0,
				profile,
				geos
			};
			GEO_BUNDLE_CACHE.set(key, entry);
		}
		entry.refs++;
		return entry;
	}
	function releaseGeoBundle(entry, retain = true) {
		if (!entry) return;
		entry.refs = Math.max(0, entry.refs - 1);
		if (!retain && entry.refs <= 0) {
			for (const g of Object.values(entry.geos)) g.dispose();
			GEO_BUNDLE_CACHE.delete(entry.key);
		}
	}
	function createDrawRangeShell(sharedGeo) {
		const shell = new three.BufferGeometry();
		for (const [k, attr] of Object.entries(sharedGeo.attributes)) shell.setAttribute(k, attr);
		shell.setIndex(sharedGeo.index);
		shell.userData.ranges = sharedGeo.userData.ranges;
		shell.boundingSphere = sharedGeo.boundingSphere ? sharedGeo.boundingSphere.clone() : new three.Sphere(new three.Vector3(0, 1.5, 0), 220);
		return shell;
	}
	function createInstancedShell(sharedGeo) {
		const shell = new three.InstancedBufferGeometry();
		for (const [k, attr] of Object.entries(sharedGeo.attributes)) shell.setAttribute(k, attr);
		shell.setIndex(sharedGeo.index);
		shell.instanceCount = sharedGeo.instanceCount;
		shell.userData.phaseCounts = sharedGeo.userData.phaseCounts;
		shell.boundingSphere = new three.Sphere(new three.Vector3(0, 1.5, 0), 220);
		return shell;
	}
	function disposeGeoShell(shell) {
		if (!shell) return;
		for (const k of Object.keys(shell.attributes)) shell.deleteAttribute(k);
		shell.setIndex(null);
		shell.dispose();
	}
	const GLSL_CORE = `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float safePow(float b, float e) {
  return pow(max(b, 0.0001), e);
}

float gauss1(float d) {
  return exp(-d * d);
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 plasmaTone(vec3 c) {
  vec3 x = max(c, vec3(0.0));
  return clamp((x * (vec3(1.0) + x * 0.24)) / (vec3(1.0) + x * 0.50), 0.0, 1.0);
}

void chordBasis(vec3 chordDir, out vec3 b1, out vec3 b2) {
  float cLen = length(chordDir);
  vec3 D = cLen > 0.0001 ? (chordDir / cLen) : vec3(0.0, 1.0, 0.0);
  vec3 refA = abs(D.y) > 0.85 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  b1 = normalize(cross(D, refA));
  b2 = normalize(cross(D, b1));
}
`;
	const GLSL_FRACTAL = `
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
}

vec2 steppedOctave2D(float uc, float segCount, float seed, float tick) {
  float sf = uc * segCount;
  float s0 = floor(sf);
  float fr = fract(sf);
  vec2 j0 = hash22(vec2(s0 + seed * 31.1, tick));
  vec2 j1 = hash22(vec2(s0 + 1.0 + seed * 31.1, tick));
  return mix(j0, j1, fr);
}

// TRUE 3-OCTAVE FRACTAL DIELECTRIC BREAKDOWN LIGHTNING DISPLACEMENT (with precomputed basis fast-path!)
vec3 evalFractalBasis(float u, vec3 b1, vec3 b2, float sTot, float macroSegs, float mesoSegs, float microSegs, float tick, float amp, float endMode) {
  float uc = clamp(u, 0.0, 1.0);
  vec2 kMacro = steppedOctave2D(uc, macroSegs, sTot + 1.7, tick);
  vec2 kMeso  = steppedOctave2D(uc, mesoSegs,  sTot + 19.3, tick);
  vec2 kMicro = steppedOctave2D(uc, microSegs, sTot + 47.9, tick);
  vec2 k = kMacro * 0.60 + kMeso * 0.30 + kMicro * 0.14;
  float env = endMode < 0.5 ? safePow(sin(uc * PI), 0.72) : (smoothstep(0.0, 0.12, uc) * (0.58 + 0.56 * uc));
  return (b1 * k.x + b2 * k.y) * (amp * env);
}

vec3 fractalLightningOffset(float u, vec3 chordDir, float seed, float mesoSegs, float hz, float amp, float endMode, float tNow, float fRate, float castSeed) {
  vec3 b1, b2;
  chordBasis(chordDir, b1, b2);
  float rate = max(0.25, fRate);
  float tick = floor(tNow * hz * rate + (seed + castSeed) * 13.7);
  float sTot = seed + castSeed * 0.37;
  float macroSegs = max(3.0, floor(mesoSegs * 0.36));
  float microSegs = min(28.0, floor(mesoSegs * 1.75));
  return evalFractalBasis(u, b1, b2, sTot, macroSegs, mesoSegs, microSegs, tick, amp, endMode);
}

float evalPlasmaPinch(float u, float seed, float tick) {
  float sf = clamp(u, 0.0, 1.0) * 6.5;
  float s0 = floor(sf);
  float fr = fract(sf);
  float v0 = hash21(vec2(s0 + seed * 17.3, tick));
  float v1 = hash21(vec2(s0 + 1.0 + seed * 17.3, tick));
  return 0.44 + 0.84 * safePow(mix(v0, v1, fr), 1.35);
}
`;
	const GLSL_FORGE = `
float evalForgeFrontX(float chargeFrac) {
  float f = clamp((chargeFrac - 0.14) / 0.58, 0.0, 1.0);
  float ease = 1.0 - safePow(1.0 - f, 1.85);
  return -1.06 + ease * 2.28;
}
`;
	const GLSL_RETURN_STROKE = `
float evalReturnStroke(float dt) {
  float s0 = exp(-max(0.0, dt) * 20.0);
  float s1 = exp(-abs(dt - 0.09) * 34.0) * 0.78 * step(0.06, dt);
  float s2 = exp(-abs(dt - 0.21) * 28.0) * 0.62 * step(0.17, dt);
  return 1.0 + s0 * 1.15 + s1 + s2;
}
`;
	const GLSL_STOP_STROBE = `
vec3 evalElectricStopStrobe(float stopFade, float tNow, float rate, float seed, float spatialId) {
  if (stopFade >= 0.995) return vec3(1.0, 1.0, 1.0);
  if (stopFade <= 0.008) return vec3(0.0, 0.0, 1.0);
  float dieP = clamp(1.0 - stopFade, 0.0, 1.0);
  float r = max(0.35, rate);
  float gPhase = dieP * (10.5 + dieP * 5.5) * r + tNow * 3.0 * r;
  float gTick = floor(gPhase + seed * 7.3);
  float lTick = floor(gPhase * 1.35 + seed * 13.1 + spatialId * 4.9);
  float rG = hash21(vec2(gTick, seed * 3.1 + 19.7));
  float rL = hash21(vec2(lTick, spatialId * 9.3 + seed * 5.9));
  float altBias = mod(gTick, 2.0) < 0.5 ? 0.14 : -0.14;
  float dutyG = clamp(mix(0.76, 0.16, safePow(dieP, 0.88)) + altBias, 0.0, 0.92) * smoothstep(0.0, 0.06, stopFade);
  float dutyL = clamp(mix(0.86, 0.18, safePow(dieP, 0.82)), 0.0, 0.95) * smoothstep(0.0, 0.05, stopFade);
  float gOn = step(1.0 - dutyG, rG);
  float lOn = step(1.0 - dutyL, rL);
  float strandGate = max(gOn * (0.45 + 0.55 * lOn), (1.0 - gOn) * step(0.86, rL) * smoothstep(0.0, 0.25, stopFade));
  float surge = 1.0 + (0.34 + 0.46 * dieP) * (0.45 + 0.55 * step(0.45, rL)) * gOn;
  return vec3(gOn, strandGate, surge);
}
`;
	const GLSL_TRAIL_SAMPLER = `
uniform vec4 uTrailPts[16];
uniform float uTrailLen;

vec3 sampleTrailPos(float uNorm, out vec3 tang) {
  float f = clamp(uNorm, 0.0, 1.0) * 15.0;
  int i0 = int(floor(f));
  int i1 = i0 < 15 ? (i0 + 1) : 15;
  float fr = fract(f);
  vec3 p0 = uTrailPts[i0].xyz;
  vec3 p1 = uTrailPts[i1].xyz;
  vec3 delta = i0 < 15 ? (p1 - p0) : (p0 - uTrailPts[14].xyz);
  float dLen = length(delta);
  tang = dLen > 0.0001 ? (delta / dLen) : vec3(-1.0, 0.0, 0.0);
  return mix(p0, p1, fr);
}
`;
	const CAST_ACCEL_VERT = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uChargeFrac;
uniform float uLaunchAge;
uniform float uStopFade;
uniform float uArcChaos;
uniform float uFlickerRate;
attribute float aPartId;
attribute vec4 aMeta;

varying vec2 vUv;
varying float vPartId;
varying float vFade;
varying float vChargeP;
varying float vSnapFlash;

${GLSL_CORE}
${GLSL_FRACTAL}
${GLSL_FORGE}
${GLSL_STOP_STROBE}

void main() {
  vUv = uv;
  vPartId = aPartId;

  float postCut = uLaunchAge < 0.0 ? 1.0 : (1.0 - smoothstep(0.01, 0.19, uLaunchAge));
  float rate = max(0.25, uFlickerRate);
  vec3 stopStrobe = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, aPartId * 2.3 + aMeta.x);
  if (postCut <= 0.002 || stopStrobe.y <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float chargeP = clamp(uChargeFrac, 0.0, 1.0);
  vChargeP = chargeP;
  float launchP = uLaunchAge < 0.0 ? 0.0 : clamp(uLaunchAge / 0.19, 0.0, 1.0);
  float compressP = smoothstep(0.68, 0.98, chargeP);
  float stopChaos = 1.0 + 0.65 * (1.0 - uStopFade);
  vec3 pos = position;

  if (aPartId < 2.5) {
    // Crisp staggered concentric plasma emitter snap-lock across 0.00..0.32 of charge (ZERO detached right-side fragments!)
    float stageDelay = aPartId * 0.06;
    float lockP = clamp((chargeP - stageDelay) / 0.22, 0.0, 1.0);
    if (lockP <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float snapEase = 1.0 - safePow(1.0 - lockP, 3.2);
    float overshoot = sin(lockP * PI) * (1.0 - lockP) * 0.20;
    float spinDir = mod(aPartId, 2.0) < 0.5 ? 1.0 : -1.0;

    float lockRot = spinDir * (1.0 - snapEase) * 1.45;
    float forgeSpin = spinDir * (uVisualTime * (2.6 + aPartId * 0.9) + compressP * compressP * 2.4);
    float radialClamp = 1.0 + (1.0 - snapEase) * 0.42 - overshoot * 0.22 - compressP * 0.12 + launchP * 0.65;
    // Tight axial snap around the railgun breech (ZERO detached hovering fragments or backward chest-clip!)
    float axialSlam = (1.0 - snapEase) * (aPartId < 1.5 ? -0.24 : 0.24) - launchP * (0.48 + aPartId * 0.20);

    vec3 arcJitter = fractalLightningOffset(uv.x, vec3(0.0, -sin(aMeta.z), cos(aMeta.z)), aMeta.x * 5.1 + aPartId * 9.3, 8.0, 24.0, 0.032 * uArcChaos * stopChaos, 0.0, uVisualTime, rate, uSeedOffset);
    pos += arcJitter;
    pos.yz = rot2(lockRot + forgeSpin) * (pos.yz * radialClamp);
    pos.x += axialSlam;
    vFade = smoothstep(0.0, 0.20, lockP) * postCut * stopStrobe.y;
    vSnapFlash = exp(-abs(lockP - 0.85) * 12.0) + exp(-abs(chargeP - 0.72) * 14.0) * 0.75 + (1.0 - launchP) * step(0.0, uLaunchAge) + (stopStrobe.z - 1.0);
  } else {
    float railP = clamp((chargeP - 0.06) / 0.24, 0.0, 1.0);
    if (railP <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float slam = 1.0 - safePow(1.0 - railP, 3.0);
    float forgeX = evalForgeFrontX(chargeP);
    float forgePinch = gauss1((pos.x - forgeX) * 2.1) * smoothstep(0.12, 0.22, chargeP);
    vec3 zap = fractalLightningOffset(uv.x, vec3(1.0, 0.0, 0.0), 33.7 + aMeta.x * 7.3, 12.0, 26.0, (0.115 + 0.055 * compressP) * uArcChaos * stopChaos, 0.0, uVisualTime, rate, uSeedOffset);
    float radFactor = mix(1.62, 1.00, slam) - forgePinch * 0.22 - compressP * 0.16 + launchP * 0.72;
    pos.yz = rot2(uVisualTime * 1.4 + compressP * 1.4) * (pos.yz * radFactor + zap.yz);
    pos.x -= launchP * 0.55;
    vFade = smoothstep(0.0, 0.22, railP) * postCut * stopStrobe.y;
    vSnapFlash = exp(-abs(railP - 0.88) * 12.0) + forgePinch * 0.75 + compressP * 0.65 + (stopStrobe.z - 1.0);
  }

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;
	const CAST_ACCEL_FRAG = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uFlickerRate;
uniform sampler2D uNoiseTex;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorDeep;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vPartId;
varying float vFade;
varying float vChargeP;
varying float vSnapFlash;

${GLSL_CORE}

void main() {
  if (vFade <= 0.005) discard;
  float rate = max(0.25, uFlickerRate);
  float glowScale = clamp(uGlowIntensity, 0.0, 2.0);
  float tick = floor(uVisualTime * 24.0 * rate + vPartId * 5.3 + uSeedOffset);
  float strobe = 0.78 + 0.48 * step(0.40, hash21(vec2(vPartId + 3.1, tick)));
  float accPulse = step(0.52, hash21(vec2(floor(vUv.x * 8.0), tick + vPartId)));

  vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 4.8 - uVisualTime * 4.6 + fract(tick * 0.17), vUv.y * 1.5));
  vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 9.6 + uVisualTime * 3.2, vUv.y * 2.4 + 0.37));
  float signedCross = vUv.y * 2.0 - 1.0;
  float microWarp = (n1.g - 0.5) * 0.28 + (n2.b - 0.5) * 0.18;
  float d = abs(signedCross + microWarp);
  float edgeSoft = 1.0 - smoothstep(0.76, 1.0, abs(signedCross));

  if (vPartId < 2.5) {
    float endTaper = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
    float filament = exp(-d * d * 30.0);
    float innerGlow = exp(-d * 4.8) * 0.74;
    float outerGlow = exp(-d * 2.1) * 0.36 * glowScale;
    float current = smoothstep(0.28, 0.84, n1.b * 0.65 + n2.g * 0.55);
    float travel = gauss1((fract(vUv.x * 1.8 - uVisualTime * 3.8 + vPartId * 0.31) - 0.5) * 6.5);

    float energy = (filament * (0.78 + 0.42 * current) + innerGlow * (0.62 + 0.55 * current) + outerGlow) * edgeSoft * endTaper;
    float alpha = clamp(energy * vFade * (0.72 + 0.30 * vChargeP) * strobe * (0.45 + 0.55 * glowScale), 0.0, 0.96);
    if (alpha < 0.015) discard;

    vec3 arcHue = mix(uColorPrimary, uColorAccent, clamp(accPulse * 0.65 + travel * 0.35, 0.0, 0.85));
    vec3 col = mix(uColorMid * 1.35, arcHue, clamp(innerGlow * 1.35 + filament + current * 0.55, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(safePow(filament, 1.05) * 0.86 + vSnapFlash * 0.52 + travel * filament * 0.45, 0.0, 0.96));
    col *= uIntensity * (0.96 + 0.26 * vChargeP + 0.34 * vSnapFlash + 0.22 * glowScale);
    gl_FragColor = vec4(plasmaTone(col), alpha);
  } else {
    float endTaper = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
    float filament = exp(-d * d * 34.0);
    float innerGlow = exp(-d * 5.2) * 0.68;
    float outerGlow = exp(-d * 2.3) * 0.32 * glowScale;
    float travel = gauss1((fract(vUv.x * 2.4 - uVisualTime * 5.4) - 0.5) * 7.2);
    float crackle = 0.70 + 0.55 * smoothstep(0.32, 0.86, n1.g * 0.65 + n2.b * 0.55);

    float energy = (filament * 0.95 + innerGlow + outerGlow) * crackle * (0.64 + 0.60 * travel) * edgeSoft * endTaper;
    float alpha = clamp(energy * vFade * strobe * (0.45 + 0.55 * glowScale), 0.0, 0.96);
    if (alpha < 0.015) discard;

    vec3 arcHue = mix(uColorPrimary, uColorAccent, clamp(accPulse * 0.62 + travel * 0.35, 0.0, 0.82));
    vec3 col = mix(uColorMid * 1.32, arcHue, clamp(innerGlow * 1.3 + filament + travel * 0.5, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(safePow(filament, 1.05) * 0.86 + travel * 0.55 + vSnapFlash * 0.52, 0.0, 0.96));
    col *= uIntensity * (0.94 + 0.28 * vChargeP + 0.32 * vSnapFlash + 0.20 * glowScale);
    gl_FragColor = vec4(plasmaTone(col), alpha);
  }
}
`;
	const DART_SOLID_VERT = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uChargeFrac;
uniform float uDartVisible;
uniform float uStopFade;
uniform float uArcChaos;
uniform float uFlickerRate;
uniform vec3 uDartLayerMask;
attribute float aPartId;

varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec3 vObjPos;
varying vec2 vUv;
varying float vPartId;
varying float vForgeFrontX;
varying float vStopSurge;

${GLSL_CORE}
${GLSL_FRACTAL}
${GLSL_FORGE}
${GLSL_STOP_STROBE}

void main() {
  vUv = uv;
  vPartId = aPartId;
  vObjPos = position;

  float rate = max(0.25, uFlickerRate);
  vec3 stopStrobe = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, aPartId * 1.7);
  vStopSurge = stopStrobe.z;

  float mask = aPartId < 0.5 ? uDartLayerMask.x : (aPartId < 1.5 ? uDartLayerMask.y : uDartLayerMask.z);
  // High-voltage electric arrow blinks cleanly OFF & ON when stopping/missing!
  if (mask < 0.5 || uDartVisible < 0.5 || stopStrobe.x < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vForgeFrontX = evalForgeFrontX(uChargeFrac);
  vec3 pos = position;
  vec3 norm = normal;
  float overchargeVib = smoothstep(0.68, 0.98, uChargeFrac) * (1.0 - step(0.999, uChargeFrac));
  float stopInstability = (1.0 - uStopFade) * 1.85;
  float vibTick = floor(uVisualTime * 36.0 * rate + uSeedOffset);
  vec2 shudder = hash22(vec2(vibTick, 5.1)) * (0.022 * overchargeVib + 0.030 * stopInstability);

  if (aPartId > 0.1 && aPartId < 0.5) {
    float uSpine = clamp((pos.x + 0.86) / 2.02, 0.0, 1.0);
    vec3 zap = fractalLightningOffset(uSpine, vec3(1.0, 0.0, 0.0), 7.3, 12.0, 28.0, 0.068 * uArcChaos, 0.0, uVisualTime, rate, uSeedOffset);
    pos.yz += zap.yz + shudder;
    float pulse = 0.84 + 0.26 * step(0.42, hash21(vec2(3.1, floor(uVisualTime * 28.0 * rate + uSeedOffset))));
    pos.yz *= pulse;
  } else if (aPartId < 0.5) {
    float roll = uVisualTime * 2.8;
    pos.yz = rot2(roll) * pos.yz + shudder;
    norm.yz = rot2(roll) * norm.yz;
  } else if (aPartId < 1.5) {
    float snapIn = smoothstep(0.14, 0.72, uChargeFrac);
    float orbitSpin = uVisualTime * (9.2 + overchargeVib * 4.0);
    float orbitR = mix(1.95, 1.0, 1.0 - safePow(1.0 - snapIn, 2.5)) + 0.025 * sin(uVisualTime * 28.0);
    pos.yz = rot2(orbitSpin) * (pos.yz * orbitR) + shudder;
    norm.yz = rot2(orbitSpin) * norm.yz;
  } else {
    float finSpin = uVisualTime * 2.8;
    pos.yz = rot2(finSpin) * pos.yz + shudder;
    norm.yz = rot2(finSpin) * norm.yz;
  }

  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * norm);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const DART_SOLID_FRAG = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uChargeFrac;
uniform float uStopFade;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uFlickerRate;
uniform sampler2D uNoiseTex;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorDeep;
uniform vec3 uColorAccent;

varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec3 vObjPos;
varying vec2 vUv;
varying float vPartId;
varying float vForgeFrontX;
varying float vStopSurge;

${GLSL_CORE}

void main() {
  float isForging = 1.0 - step(0.76, uChargeFrac);
  if (isForging > 0.5 && vPartId < 0.8 && vObjPos.x > vForgeFrontX) discard;
  float forgeSeam = isForging * gauss1((vObjPos.x - vForgeFrontX) * 14.0);

  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = safePow(1.0 - ndv, 2.0);
  float rate = max(0.25, uFlickerRate);
  float tick = floor(uVisualTime * 26.0 * rate + uSeedOffset);

  vec2 nUv = vec2(vUv.x * 3.5 - uVisualTime * 5.2, vUv.y * 2.4 + fract(tick * 0.17));
  vec4 tex = texture2D(uNoiseTex, nUv);

  // Electric short-circuit axial sputter-cutout during ON blinks (tail-to-tip arcing breakup, NOT soft mist!)
  float stopArcBoost = 0.0;
  if (uStopFade < 0.995) {
    float segId = floor((vObjPos.x + 1.15) * 3.6);
    float segRoll = hash21(vec2(segId + uSeedOffset * 5.0, floor(uVisualTime * 28.0 * rate)));
    float tailBias = clamp((vObjPos.x + 1.10) / 2.25, 0.0, 1.0) * 0.26;
    float crackle = tex.g * 0.55 + segRoll * 0.45 + tailBias;
    float thresh = (1.0 - uStopFade) * 0.85;
    if (crackle < thresh) discard;
    stopArcBoost = smoothstep(thresh, thresh + 0.16, crackle) < 0.99 ? 0.65 : 0.0;
  }

  if (vPartId > 0.1 && vPartId < 0.5) {
    float surge = 0.92 + 0.38 * step(0.40, hash21(vec2(9.1, tick)));
    float vein = smoothstep(0.32, 0.86, tex.g * 0.70 + tex.b * 0.50);
    vec3 col = mix(uColorMid * 1.25, uColorPrimary * 1.22, clamp(0.42 + ndv * 0.65 + vein * 0.45, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(safePow(ndv, 1.35) * 0.84 + vein * 0.32 + forgeSeam * 0.75 + stopArcBoost, 0.0, 0.98));
    col *= uIntensity * surge * vStopSurge * (1.28 + 0.24 * uGlowIntensity + forgeSeam * 0.75);
    gl_FragColor = vec4(plasmaTone(col), 1.0);
    return;
  }

  vec3 keyDir = normalize(vec3(0.42, 0.82, 0.38));
  float ndl = dot(N, keyDir) * 0.5 + 0.5;
  float crackleVein = smoothstep(0.42, 0.86, tex.g * 0.72 + tex.b * 0.42);

  if (vPartId < 0.5) {
    float innerEdge = smoothstep(0.54, 0.98, vUv.y);
    float coilBand = gauss1((fract(vUv.x * 6.5 - uVisualTime * 4.2) - 0.5) * 8.0);
    float tipArc = smoothstep(0.76, 1.0, vUv.x);
    float strobe = 0.78 + 0.50 * step(0.48, hash21(vec2(floor(vUv.x * 9.0), tick)));

    vec3 col = mix(uColorDeep * 0.95, uColorMid * 1.28, ndl * 0.58 + fresnel * 0.72);
    col = mix(col, uColorAccent, clamp(coilBand * 0.78 + crackleVein * 0.55 * strobe, 0.0, 0.88));
    col = mix(col, uColorPrimary, clamp(innerEdge * 0.94 + fresnel * 0.82 + crackleVein * 0.80 * strobe + tipArc * 0.88 + forgeSeam + stopArcBoost, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(tipArc * 0.96 + innerEdge * coilBand * 0.85 + safePow(fresnel, 2.1) * 0.62 + forgeSeam * 1.15 + stopArcBoost * 0.85, 0.0, 1.0));
    col *= uIntensity * vStopSurge * (1.10 + 0.22 * uGlowIntensity + forgeSeam * 0.95);
    gl_FragColor = vec4(plasmaTone(col), 1.0);
  } else if (vPartId < 1.5) {
    float tipHot = smoothstep(0.18, 0.92, vUv.x);
    float strobe = 0.88 + 0.44 * step(0.42, hash21(vec2(floor(vObjPos.x * 8.0), tick)));
    vec3 col = mix(uColorDeep * 0.95, uColorMid * 1.25, clamp(0.32 + crackleVein * 0.65 + fresnel * 0.60, 0.0, 1.0));
    col = mix(col, uColorPrimary * 1.22, clamp(0.28 + tipHot * 0.72 + fresnel * 0.70, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(0.12 + safePow(tipHot, 1.45) * 0.76 + safePow(fresnel, 2.2) * 0.56 + stopArcBoost * 0.75, 0.0, 0.96));
    col *= uIntensity * strobe * vStopSurge * (1.22 + 0.24 * uGlowIntensity);
    gl_FragColor = vec4(plasmaTone(col), 1.0);
  } else {
    float rimEdge = smoothstep(0.56, 0.98, vUv.y);
    float wingTip = smoothstep(0.70, 1.0, vUv.x);
    float edgeCrack = smoothstep(0.32, 0.82, tex.b * 0.74 + tex.g * 0.64);
    float arcWeb = smoothstep(0.40, 0.84, tex.g * 0.78 + tex.b * 0.56);
    float energyMask = clamp(rimEdge * (0.45 + 0.82 * edgeCrack) + wingTip * (0.50 + 0.70 * edgeCrack) + arcWeb * 0.88 + forgeSeam, 0.0, 1.0);
    if (energyMask < 0.44) discard;

    float flicker = 0.84 + 0.48 * step(0.40, hash21(vec2(floor(vUv.x * 8.0), tick + 4.0)));
    vec3 col = mix(uColorMid * 1.20, uColorAccent, clamp(arcWeb * 0.78 * flicker, 0.0, 0.85));
    col = mix(col, uColorPrimary, clamp(rimEdge * 0.92 + edgeCrack * 0.88 + arcWeb * 0.82 + forgeSeam + stopArcBoost, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(safePow(rimEdge * edgeCrack, 1.15) * 0.96 + wingTip * 0.95 + forgeSeam + stopArcBoost * 0.85, 0.0, 1.0));
    col *= uIntensity * flicker * vStopSurge * (1.28 + 0.24 * uGlowIntensity);
    gl_FragColor = vec4(plasmaTone(col), 1.0);
  }
}
`;
	const SHEATH_VORTEX_VERT = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uFlickerRate;
uniform float uChargeFrac;
uniform float uLaunchAge;
uniform float uDartVisible;
uniform float uImpactAge;
uniform float uImpactDur;
uniform float uImpactScale;
uniform float uImpactMode;
uniform float uStopFade;
uniform vec3 uMuzzleOrigin;
uniform mat3 uMuzzleBasis;
uniform vec3 uDartOrigin;
uniform mat3 uDartBasis;
uniform vec3 uImpactOrigin;
uniform mat3 uImpactBasis;
uniform vec3 uSheathCoreMask; // x=sheath, y=empVortex, z=forgeCollar
attribute float aPartId;

varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec3 vObjPos;
varying vec2 vUv;
varying float vPartId;
varying float vAlpha;

${GLSL_CORE}
${GLSL_FORGE}
${GLSL_STOP_STROBE}

void main() {
  vUv = uv;
  vPartId = aPartId;
  vObjPos = position;

  if (aPartId > 3.5) {
    float postCut = uLaunchAge < 0.0 ? 1.0 : (1.0 - smoothstep(0.0, 0.07, uLaunchAge));
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, max(0.25, uFlickerRate), uSeedOffset, 4.1);
    if (uSheathCoreMask.z < 0.5 || uChargeFrac < 0.12 || postCut <= 0.002 || stopSt.x < 0.5) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float forgeX = evalForgeFrontX(uChargeFrac);
    float compressP = smoothstep(0.72, 0.98, uChargeFrac);
    vec3 pos = position;
    vec3 norm = normal;
    float spin = uVisualTime * 10.5 + (position.x < -0.06 ? -uVisualTime * 15.0 : 0.0);
    float radMod = mix(1.0, 0.56, compressP);
    pos.yz = rot2(spin) * (pos.yz * radMod);
    norm.yz = rot2(spin) * norm.yz;
    pos.x += mix(forgeX, 0.30, compressP);

    float fadeIn = smoothstep(0.12, 0.22, uChargeFrac);
    vAlpha = fadeIn * postCut * stopSt.x;
    vec3 localPos = uMuzzleOrigin + uMuzzleBasis * pos;
    vec3 localNorm = normalize(uMuzzleBasis * norm);
    vec4 wp = modelMatrix * vec4(localPos, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * localNorm);
    gl_Position = projectionMatrix * viewMatrix * wp;
  } else if (aPartId < 0.5) {
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, max(0.25, uFlickerRate), uSeedOffset, 0.7);
    if (uSheathCoreMask.x < 0.5 || uDartVisible < 0.5 || uChargeFrac < 0.65 || stopSt.x < 0.5) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float formP = smoothstep(0.65, 0.96, uChargeFrac);
    vec3 pos = position;
    vec3 norm = normal;
    pos.yz = rot2(-uVisualTime * 5.8) * pos.yz;
    norm.yz = rot2(-uVisualTime * 5.8) * norm.yz;

    vAlpha = formP * stopSt.x;
    vec3 localPos = uDartOrigin + uDartBasis * pos;
    vec3 localNorm = normalize(uDartBasis * norm);
    vec4 wp = modelMatrix * vec4(localPos, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * localNorm);
    gl_Position = projectionMatrix * viewMatrix * wp;
  } else {
    float dt = uImpactAge;
    float durScale = max(0.35, uImpactDur / 1.65);
    float life = (aPartId > 2.5 ? 0.54 : 1.02) * durScale;
    if (uSheathCoreMask.y < 0.5 || dt < 0.0 || dt >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float p = dt / life;
    float snapIn = 1.0 - safePow(1.0 - min(1.0, p * 9.0), 3.0);
    float fadeOut = 1.0 - smoothstep(0.50, 1.0, p);
    vec3 pos = position;
    vec3 norm = normal;

    if (aPartId < 2.5) {
      float isOuter = aPartId > 1.5 ? 1.0 : 0.0;
      float spin = dt * (isOuter > 0.5 ? -7.2 : 9.4) + pos.y * (isOuter > 0.5 ? -0.46 : 0.60);
      float expandXZ = (0.44 + 0.66 * snapIn + p * (isOuter > 0.5 ? 0.54 : 0.26)) * uImpactScale;
      float hScale = (0.54 + 0.54 * snapIn) * (0.68 + 0.32 * fadeOut) * uImpactScale;
      float wave = 1.0 + 0.22 * sin(uv.x * TAU * 3.0 + uv.y * 7.5 - dt * 12.0) * (0.4 + 0.6 * uv.y)
                       + 0.14 * cos(uv.x * TAU * 5.0 - uv.y * 5.0 + dt * 9.0);
      float airTaper = uImpactMode > 1.5 ? mix(0.42, 1.0, smoothstep(0.0, 0.30, uv.y)) : 1.0;
      pos.xz = rot2(spin) * (pos.xz * expandXZ * wave * airTaper);
      norm.xz = rot2(spin) * norm.xz;
      pos.y = (pos.y - (uImpactMode > 1.5 ? 0.42 : 0.0)) * hScale + (uImpactMode > 1.5 ? 0.0 : 0.02);
      vAlpha = snapIn * fadeOut;
    } else {
      float ease = 1.0 - safePow(1.0 - p, 2.5);
      float expandR = (0.48 + 1.48 * ease) * uImpactScale;
      float hCrown = (0.58 + 0.70 * sin(p * PI)) * uImpactScale;
      float radialWarp = 0.76 + 0.38 * sin(uv.x * TAU * 5.0 + dt * 6.5) * cos(uv.x * TAU * 3.0 - 1.1);
      float teeth = 0.65 + 0.62 * abs(sin(uv.x * TAU * 7.0 - dt * 11.0)) * uv.y;
      float airCrownTaper = uImpactMode > 1.5 ? mix(0.46, 1.0, smoothstep(0.0, 0.28, uv.y)) : 1.0;
      pos.xz = rot2(dt * 4.0) * (pos.xz * expandR * radialWarp * airCrownTaper);
      norm.xz = rot2(dt * 4.0) * norm.xz;
      pos.y = (pos.y - (uImpactMode > 1.5 ? 0.30 : 0.0)) * hCrown * teeth + (uImpactMode > 1.5 ? 0.0 : 0.02);
      vAlpha = smoothstep(0.0, 0.04, p) * (1.0 - smoothstep(0.36, 1.0, p));
    }

    vec3 localPos = uImpactOrigin + uImpactBasis * pos;
    vec3 localNorm = normalize(uImpactBasis * norm);
    vec4 wp = modelMatrix * vec4(localPos, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * localNorm);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
}
`;
	const SHEATH_VORTEX_FRAG = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uFlickerRate;
uniform sampler2D uNoiseTex;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorDeep;
uniform vec3 uColorAccent;

varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec3 vObjPos;
varying vec2 vUv;
varying float vPartId;
varying float vAlpha;

${GLSL_CORE}

void main() {
  if (vAlpha <= 0.005) discard;
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float rate = max(0.25, uFlickerRate);
  float glowScale = clamp(uGlowIntensity, 0.0, 2.0);

  if (vPartId > 3.5) {
    float tick = floor(uVisualTime * 26.0 * rate + uSeedOffset);
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 5.0 - uVisualTime * 6.0 + fract(tick * 0.17), vUv.y * 2.2));
    float band = gauss1((vUv.y - 0.50) * 5.2);
    float spokes = smoothstep(0.32, 0.84, n.b * 0.72 + n.g * 0.55);
    float edgeFade = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y));
    float alpha = clamp((band * 0.88 + spokes * 0.62) * edgeFade * vAlpha * (0.45 + 0.55 * glowScale), 0.0, 0.92);
    if (alpha < 0.02) discard;

    vec3 col = mix(uColorMid * 1.32, mix(uColorPrimary, uColorAccent, 0.45), clamp(band + spokes * 0.75, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(safePow(band, 1.4) * 0.94 + spokes * band * 0.65, 0.0, 1.0));
    col *= uIntensity * (1.28 + 0.25 * glowScale);
    gl_FragColor = vec4(plasmaTone(col), alpha);
  } else if (vPartId < 0.5) {
    float rim = safePow(1.0 - ndv, 2.3);
    float tick = floor(uVisualTime * 22.0 * rate + uSeedOffset);
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 3.2 - uVisualTime * 5.0 + fract(tick * 0.19), vUv.y * 2.5));
    float zap = smoothstep(0.40, 0.86, n.g * 0.68 + n.b * 0.48);
    float taper = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
    float alpha = clamp((rim * 0.30 + rim * zap * 0.52) * taper * vAlpha * glowScale, 0.0, 0.56);
    if (alpha < 0.015) discard;

    vec3 col = mix(uColorMid * 1.30, uColorPrimary * 1.15, clamp(rim * 0.85 + zap * 0.72, 0.0, 1.0));
    col = mix(col, uColorCore, safePow(rim * zap, 1.25) * 0.94);
    gl_FragColor = vec4(plasmaTone(col * uIntensity * 1.35), alpha);
  } else if (vPartId < 2.5) {
    float isOuter = vPartId > 1.5 ? 1.0 : 0.0;
    float tick = floor(uVisualTime * 22.0 * rate + isOuter * 7.0 + uSeedOffset);
    float spiralCount = isOuter > 0.5 ? 3.0 : 2.0;
    float twistScroll = vUv.x * spiralCount + vUv.y * (isOuter > 0.5 ? -2.2 : 2.8) - uVisualTime * (isOuter > 0.5 ? 3.4 : 5.0);

    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 2.8 - uVisualTime * 2.4 + fract(tick * 0.11), vUv.y * 2.6 - uVisualTime * 4.2));
    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 5.2 + uVisualTime * 1.8, vUv.y * 4.0 - uVisualTime * 5.5));
    float bandWave = abs(sin((twistScroll + (n.r - 0.5) * 0.72) * PI));
    float ribbon = safePow(1.0 - bandWave, isOuter > 0.5 ? 5.2 : 4.2);
    float streakFil = smoothstep(0.38, 0.88, n.b * 0.65 + n2.g * 0.55);
    float vFade = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.30, 0.86, vUv.y));
    float rootFlare = gauss1(vUv.y * 5.8) * (0.40 + 0.60 * n.b);

    float energy = clamp(ribbon * (0.55 + 0.75 * streakFil) + rootFlare * 0.45 * ribbon, 0.0, 1.25);
    float grazingFade = smoothstep(0.08, 0.36, ndv);
    float alpha = clamp(energy * vFade * vAlpha * grazingFade * (isOuter > 0.5 ? 0.65 : 0.82) * (0.35 + 0.65 * glowScale), 0.0, 0.85);
    if (alpha < 0.02) discard;

    float hot = clamp(vAlpha * 1.25, 0.0, 1.0);
    vec3 col = mix(uColorMid * 1.25, mix(uColorPrimary, uColorAccent, isOuter * 0.68), clamp(streakFil * 0.90 + ribbon * 0.68, 0.0, 1.0));
    col = mix(col, uColorCore, clamp((ribbon * streakFil * 0.90 + rootFlare * 0.65) * hot, 0.0, 0.98));
    col *= uIntensity * (1.08 + 0.24 * glowScale);
    gl_FragColor = vec4(plasmaTone(col), alpha);
  } else {
    // Part 3: Silky Discontinuous Plasma Flame-Tongues WITH grazingFade softening (fixes oblique silhouette edge!)
    float tick = floor(uVisualTime * 24.0 * rate + uSeedOffset);
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 4.8 - uVisualTime * 2.6 + fract(tick * 0.15), vUv.y * 1.6 - uVisualTime * 5.4));
    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 6.5 + uVisualTime * 2.0, vUv.y * 2.2 - uVisualTime * 4.2));
    float tongueGap = smoothstep(0.44, 0.86, n.b * 0.68 + n2.g * 0.54);
    float upperTeeth = smoothstep(vUv.y * 0.82, vUv.y * 0.82 + 0.30, n.b * 0.72 + n2.g * 0.54);
    float streak = smoothstep(0.32, 0.86, n.b * 0.72 + n2.g * 0.50);
    float vSoft = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.48, 0.96, vUv.y));
    float rootFlicker = exp(-vUv.y * 5.2) * tongueGap;
    float grazingFade = smoothstep(0.10, 0.38, ndv);

    float alpha = clamp((streak * 0.82 + rootFlicker * 0.55) * tongueGap * upperTeeth * vSoft * vAlpha * grazingFade * (0.35 + 0.65 * glowScale), 0.0, 0.84);
    if (alpha < 0.02) discard;

    float hot = clamp(vAlpha * 1.25, 0.0, 1.0);
    vec3 col = mix(uColorMid * 1.28, mix(uColorPrimary, uColorAccent, 0.48), clamp(streak * 0.92 + rootFlicker * 0.55, 0.0, 1.0));
    col = mix(col, uColorCore, clamp((safePow(streak, 1.9) * 0.80 + rootFlicker * 0.68) * hot, 0.0, 0.94));
    col *= uIntensity * (1.14 + 0.24 * glowScale);
    gl_FragColor = vec4(plasmaTone(col), alpha);
  }
}
`;
	const SURFACE_RUPTURE_VERT = `
uniform float uImpactScale;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = vec3(position.x * uImpactScale, position.y, position.z * uImpactScale);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;
	const SURFACE_RUPTURE_FRAG = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uImpactAge;
uniform float uImpactDur;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uFlickerRate;
uniform sampler2D uNoiseTex;
uniform sampler2D uGroundTex;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorDeep;
uniform vec3 uColorAccent;

varying vec2 vUv;

${GLSL_CORE}
${GLSL_RETURN_STROKE}

void main() {
  float dt = uImpactAge;
  float life = max(0.35, uImpactDur);
  if (dt < 0.0 || dt >= life - 0.01) discard;

  vec2 pRaw = vUv * 2.0 - 1.0;
  float r = length(pRaw);
  if (r > 1.0) discard;
  // Rotate crack pattern uniquely per cast via uSeedOffset!
  vec2 p = rot2(uSeedOffset * 1.618) * pRaw;
  float ang = atan(p.y, p.x);
  float rate = max(0.25, uFlickerRate);

  float expandP = 0.34 + 0.66 * smoothstep(0.0, 0.10, dt);
  float coolP = smoothstep(life * 0.48, life - 0.03, dt);
  float fadeOut = 1.0 - coolP;
  if (fadeOut <= 0.004) discard;

  vec2 lUv = p / max(0.32, expandP) * 0.5 + 0.5;
  vec4 lTex = texture2D(uGroundTex, lUv);
  vec4 nCart = texture2D(uNoiseTex, p * 0.85 + 0.5);
  vec4 nCart2 = texture2D(uNoiseTex, p * 1.65 + 0.31);

  float scorchMask = smoothstep(0.14, 0.68, lTex.r) * (1.0 - smoothstep(0.76, 0.98, r / max(0.32, expandP)));
  float primaryLichtenberg   = smoothstep(0.16, 0.76, lTex.g);
  float secondaryLichtenberg = smoothstep(0.18, 0.78, lTex.b) * 0.82;
  float crackHalo            = lTex.a * 0.82;
  float unifiedVeins = clamp(primaryLichtenberg * 1.08 + secondaryLichtenberg * 0.84, 0.0, 1.45);

  float tick = floor(uVisualTime * 24.0 * rate + uSeedOffset);
  float surgeAngA = hash21(vec2(tick, 3.17)) * TAU;
  float surgeAngB = hash21(vec2(tick, 9.41)) * TAU;
  float smoothSurge = 0.72 + 0.62 * safePow(0.5 + 0.5 * cos(ang - surgeAngA), 2.4);
  float smoothAccent = safePow(0.5 + 0.5 * cos(ang - surgeAngB), 2.4);

  float waveR = 0.10 + smoothstep(0.0, 0.42, dt) * 0.84;
  float ringWarp = (nCart2.b - 0.5) * 0.052 + sin(ang * 13.0 - tick * 1.7) * 0.012;
  float ringCrackle = 0.62 + 0.54 * nCart2.g;
  float shockFade = 1.0 - smoothstep(0.18, 0.46, dt);
  float shockMain = gauss1((r - waveR + ringWarp) * 50.0) * ringCrackle * shockFade;
  float shockEcho = gauss1((r - waveR * 0.80 - ringWarp * 0.7) * 62.0) * 0.48 * shockFade;
  float shockRing = clamp(shockMain + shockEcho, 0.0, 1.25);

  float rs = evalReturnStroke(dt);
  float peakGroundFlash = exp(-dt * 26.0) * exp(-r * r * 14.0) * 1.40;
  float heat = clamp(1.0 - coolP * 1.05 + exp(-dt * 8.0) * 0.45, 0.0, 1.22);
  float veinFlickerDie = mix(1.0, 0.25 + 1.05 * step(0.44, hash21(vec2(floor(ang * 2.5 + r * 3.0), tick))), smoothstep(0.42, 0.92, coolP));
  float hotVeins = unifiedVeins * heat * mix(1.0, smoothSurge, 1.0 - coolP * 0.45) * veinFlickerDie;
  float epicenterGlow = exp(-r * r * 12.0) * (0.68 + 0.45 * exp(-dt * 4.5)) * heat * mix(1.0, 0.45 + 0.75 * step(0.40, hash21(vec2(tick, 17.3))), smoothstep(0.55, 0.95, coolP));

  vec3 col = mix(uColorDeep * 0.92, uColorMid * 0.96, clamp(crackHalo * 0.68 + nCart.r * 0.28, 0.0, 1.0));
  vec3 veinHue = mix(uColorPrimary, uColorAccent, clamp(smoothAccent * 0.65 + coolP * 0.42, 0.0, 0.82));
  vec3 shockHue = mix(uColorMid * 1.38, veinHue, safePow(shockFade, 0.72));
  col = mix(col, shockHue, clamp(shockRing * 0.98, 0.0, 1.0));
  col = mix(col, veinHue, clamp(hotVeins * 0.96 + crackHalo * 0.50 + epicenterGlow * 0.88, 0.0, 1.0));
  col = mix(col, uColorCore, clamp(safePow(hotVeins, 1.55) * 0.90 + shockMain * 0.90 * safePow(shockFade, 2.2) + epicenterGlow * 0.86 + peakGroundFlash, 0.0, 1.0));
  col *= uIntensity * (1.06 + 0.22 * uGlowIntensity + peakGroundFlash * 0.85) * (0.88 + 0.20 * min(rs, 2.2));

  float erodeField = lTex.r * 0.35 + nCart.r * 0.45 + unifiedVeins * 0.72;
  float erodeCut = smoothstep(coolP * 0.92, coolP * 0.92 + 0.26, erodeField);
  float baseAlpha = scorchMask * mix(0.46, 0.68, exp(-r * r * 2.4)) * (1.0 - coolP * 0.58);
  float quadSafety = 1.0 - smoothstep(0.88, 0.99, r);
  float alpha = (baseAlpha + hotVeins * 0.92 + crackHalo * 0.38 + shockRing * 0.94 + epicenterGlow * 0.62 + peakGroundFlash) * fadeOut * quadSafety * mix(1.0, erodeCut, coolP);
  alpha = clamp(alpha, 0.0, 0.96);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(plasmaTone(col), alpha);
}
`;
	const OZONE_VAPOR_VERT = `
uniform float uFlightAge;
uniform float uFlightEndAge;
uniform float uImpactAge;
uniform float uImpactDur;
uniform float uImpactScale;
uniform float uImpactMode;
uniform float uTrailSpeed;
uniform vec3 uImpactOrigin;
uniform mat3 uImpactBasis;
uniform float uTrailIntensity;
uniform float uVaporMask;

attribute vec4 aSpawn;
attribute vec4 aMotion;
attribute vec4 aVisual;

varying vec2 vUv;
varying float vAge;
varying float vRole;
varying float vSeed;

${GLSL_CORE}
${GLSL_TRAIL_SAMPLER}

void main() {
  vUv = uv;
  vRole = aVisual.w;
  vSeed = aVisual.y;

  if (uVaporMask < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float durScale = max(0.35, uImpactDur / 1.65);
  vec3 center = vec3(0.0);
  float dt = 0.0;
  float age = 0.0;
  float sc = 1.0;

  if (vRole < 0.5) {
    // Role 0: Continuous world-space flight wake vapor along true curved uTrailPts!
    if (uFlightAge <= 0.005 || uTrailIntensity <= 0.02 || uTrailLen < 0.15) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float life = aMotion.w;
    float cycle = uFlightAge / life + aSpawn.w;
    float birthAge = (floor(cycle) - aSpawn.w) * life;
    if (birthAge < 0.0 || (uFlightEndAge >= 0.0 && birthAge > uFlightEndAge)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    dt = uFlightAge - birthAge;
    age = dt / life;
    if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }

    float activeFlightAtBirth = uFlightEndAge >= 0.0 ? max(0.0, uFlightEndAge - birthAge) : dt;
    float dBack = activeFlightAtBirth * uTrailSpeed;
    if (dBack > uTrailLen + 0.10) { gl_Position = vec4(2.0); return; }

    vec3 tang, b1, b2;
    vec3 trailP = sampleTrailPos(dBack / max(0.05, uTrailLen), tang);
    chordBasis(tang, b1, b2);
    float drag = 1.0 - safePow(1.0 - age, 2.2);
    center = trailP + b1 * aSpawn.x + b2 * aSpawn.y + (tang * aMotion.x + b1 * aMotion.y + b2 * aMotion.z) * (life * 0.44 * drag);
  } else {
    float life = aMotion.w * durScale;
    dt = uImpactAge - aSpawn.w;
    age = dt / max(0.01, life);
    if (uImpactAge < 0.0 || age < 0.0 || age >= 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    sc = uImpactScale;
    float drag = 1.0 - safePow(1.0 - age, 2.2);
    vec3 pRel = vec3(aSpawn.x * sc, (aSpawn.y - (uImpactMode > 1.5 ? 0.55 : 0.0)) * sc, aSpawn.z * sc);
    pRel += aMotion.xyz * (life * 0.44 * drag * sc) + vec3(0.0, 0.28 * dt * sc, 0.0);
    center = uImpactOrigin + uImpactBasis * pRel;
  }

  vAge = age;
  float sz = aVisual.x * mix(0.45, 1.90, safePow(age, 0.72)) * sc;
  if (vRole < 0.5) sz *= clamp(uTrailIntensity, 0.4, 1.4);

  vec2 corner = rot2(aVisual.y + aVisual.z * dt) * position.xy * sz;
  vec3 centerW = (modelMatrix * vec4(center, 1.0)).xyz;
  float mScale = length(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]));
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = centerW + (camRight * corner.x + camUp * corner.y) * mScale;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
	const OZONE_VAPOR_FRAG = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uIntensity;
uniform float uFlickerRate;
uniform sampler2D uNoiseTex;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorDeep;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vAge;
varying float vRole;
varying float vSeed;

${GLSL_CORE}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  vec2 nUv = vUv * 1.45 + vec2(vSeed * 0.31, -vAge * 0.55);
  vec4 n = texture2D(uNoiseTex, nUv);
  float billow = smoothstep(0.24, 0.86, n.r * 0.60 + n.a * 0.40);
  float radial = safePow(1.0 - r, 1.65);
  float lifeFade = smoothstep(0.0, 0.14, vAge) * (1.0 - smoothstep(0.32, 1.0, vAge));

  float tick = floor(uVisualTime * 22.0 * max(0.25, uFlickerRate) + vSeed * 4.0 + uSeedOffset);
  float flash = step(0.50, hash21(vec2(vSeed, tick))) * (1.0 - vAge);

  float alpha = billow * radial * lifeFade * (vRole > 0.5 ? 0.34 : 0.22);
  if (alpha < 0.012) discard;

  vec3 col = mix(uColorDeep * 0.90, uColorMid * 0.95, clamp(n.r * 0.72 + flash * 0.38, 0.0, 1.0));
  col = mix(col, mix(uColorPrimary, uColorAccent, 0.42), clamp(flash * 0.58 * n.g + (1.0 - vAge) * 0.20, 0.0, 0.75));
  col *= uIntensity * (0.68 + 0.34 * flash);
  gl_FragColor = vec4(plasmaTone(col), alpha);
}
`;
	const BALLISTIC_SPARK_VERT = `
uniform float uChargeTime;
uniform float uChargeDur;
uniform float uLaunchAge;
uniform float uFlightAge;
uniform float uFlightEndAge;
uniform float uImpactAge;
uniform float uImpactDur;
uniform float uImpactScale;
uniform float uImpactMode;
uniform float uTrailSpeed;
uniform vec3 uMuzzleOrigin;
uniform mat3 uMuzzleBasis;
uniform vec3 uImpactOrigin;
uniform mat3 uImpactBasis;
uniform float uDensity;
uniform float uSparkMask;

attribute vec4 aSpawn;
attribute vec4 aMotion;
attribute vec4 aVisual;

varying vec2 vUv;
varying float vAge;
varying float vHeat;
varying float vSeed;
varying float vBounced;

${GLSL_CORE}
${GLSL_TRAIL_SAMPLER}

void main() {
  vUv = uv;
  vHeat = aVisual.y;
  vSeed = aVisual.z;
  vBounced = 0.0;

  if (uSparkMask < 0.5 || aVisual.z > uDensity) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float role = aVisual.w;
  float dt = 0.0;
  float age = 0.0;
  float sc = 1.0;
  vec3 center = vec3(0.0);
  vec3 vel = vec3(1.0, 0.0, 0.0);

  if (role < 0.5) {
    // Role 0: Charge forging sparks (clock keeps ticking past launch so muzzle sparks never freeze in Act 3/4!)
    if (uChargeTime < 0.0 || uChargeDur <= 0.01) { gl_Position = vec4(2.0); return; }
    float chargeClock = uChargeTime + max(0.0, uLaunchAge);
    float spawnT = aSpawn.w * uChargeDur;
    dt = chargeClock - spawnT;
    age = dt / max(0.01, aMotion.w);
    if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }
    vec3 v0 = aMotion.xyz;
    vec3 pRel = aSpawn.xyz + v0 * dt + vec3(0.0, -0.9 * dt * dt, 0.0);
    vec3 vRel = v0 + vec3(0.0, -1.8 * dt, 0.0);
    center = uMuzzleOrigin + uMuzzleBasis * pRel;
    vel = uMuzzleBasis * vRel;
  } else if (role < 1.5) {
    // Role 1: Launch recoil burst
    dt = uLaunchAge - aSpawn.w;
    age = dt / max(0.01, aMotion.w);
    if (uLaunchAge < 0.0 || age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }
    vec3 v0 = aMotion.xyz;
    vec3 pRel = aSpawn.xyz + v0 * dt + vec3(0.0, -0.9 * dt * dt, 0.0);
    vec3 vRel = v0 + vec3(0.0, -1.8 * dt, 0.0);
    center = uMuzzleOrigin + uMuzzleBasis * pRel;
    vel = uMuzzleBasis * vRel;
  } else if (role < 2.5) {
    // Role 2: Continuous world-space curved-trail slipstream sparks!
    if (uFlightAge <= 0.005 || uTrailLen < 0.12) { gl_Position = vec4(2.0); return; }
    float life = aMotion.w;
    float cycle = uFlightAge / life + aSpawn.w;
    float birthAge = (floor(cycle) - aSpawn.w) * life;
    if (birthAge < 0.0 || (uFlightEndAge >= 0.0 && birthAge > uFlightEndAge)) { gl_Position = vec4(2.0); return; }
    dt = uFlightAge - birthAge;
    age = dt / life;
    if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }

    float activeFlightAtBirth = uFlightEndAge >= 0.0 ? max(0.0, uFlightEndAge - birthAge) : dt;
    float dBack = activeFlightAtBirth * uTrailSpeed;
    if (dBack > uTrailLen + 0.10) { gl_Position = vec4(2.0); return; }

    vec3 tang, b1, b2;
    vec3 trailP = sampleTrailPos(dBack / max(0.05, uTrailLen), tang);
    chordBasis(tang, b1, b2);
    // Note: sampleTrailPos tang points from head -> tail (rearward!), so -tang is forward!
    vec3 v0 = (-tang) * aMotion.x + b1 * aMotion.y + b2 * aMotion.z;
    center = trailP + b1 * aSpawn.x + b2 * aSpawn.y + tang * aSpawn.z + v0 * dt + vec3(0.0, -0.9 * dt * dt, 0.0);
    vel = v0 + vec3(0.0, -1.8 * dt, 0.0);
  } else {
    // Role 3: Impact ballistic shower
    float durScale = max(0.35, uImpactDur / 1.65);
    float life = aMotion.w * durScale;
    dt = uImpactAge - aSpawn.w;
    age = dt / max(0.01, life);
    if (uImpactAge < 0.0 || age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }

    sc = uImpactScale;
    vec3 p0Rel = vec3(
      aSpawn.x * sc,
      (uImpactMode > 1.5 ? (aSpawn.y - 0.50) : (uImpactMode > 0.5 ? aSpawn.y * 0.42 : aSpawn.y)) * sc,
      aSpawn.z * sc
    );
    vec3 v0 = aMotion.xyz * sc;
    if (uImpactMode > 0.5 && uImpactMode < 1.5) {
      v0.y = abs(v0.y) * 0.78 + 1.15 * sc;
    }
    float g = uImpactMode < 0.5 ? -14.8 : (uImpactMode < 1.5 ? -3.2 : -1.8);
    vec3 pRel = p0Rel + v0 * dt + vec3(0.0, 0.5 * g * dt * dt, 0.0);
    vec3 vRel = v0 + vec3(0.0, g * dt, 0.0);
    if (uImpactMode < 0.5 && pRel.y < 0.04) {
      vBounced = 1.0;
      float over = 0.04 - pRel.y;
      pRel.y = 0.04 + over * 0.45;
      vRel.y = abs(vRel.y) * 0.46;
      vRel.xz *= 0.78;
    }
    center = uImpactOrigin + uImpactBasis * pRel;
    vel = uImpactBasis * vRel;
  }

  vAge = age;
  float speed = max(0.25, length(vel));
  vec3 fwd = vel / speed;
  vec3 refUp = abs(fwd.y) > 0.90 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 side = normalize(cross(fwd, refUp));
  vec3 upV = normalize(cross(side, fwd));

  float fadeSz = 1.0 - safePow(age, 1.45);
  float streakLen = aVisual.x * (0.34 + min(0.85, speed * 0.08)) * fadeSz * sc;
  float streakRad = aVisual.x * (0.48 + 0.20 * (1.0 - age)) * fadeSz * sc;

  vec3 localPos = center + fwd * (position.x * streakLen) + upV * (position.y * streakRad) + side * (position.z * streakRad);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
}
`;
	const BALLISTIC_SPARK_FRAG = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uIntensity;
uniform float uFlickerRate;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vAge;
varying float vHeat;
varying float vSeed;
varying float vBounced;

${GLSL_CORE}

void main() {
  float tick = floor(uVisualTime * 28.0 * max(0.25, uFlickerRate) + uSeedOffset);
  float twinkle = 0.84 + 0.48 * step(0.36, hash21(vec2(vSeed * 43.17, tick)));
  float tip = smoothstep(0.08, 0.98, vUv.x);
  vec3 sparkHue = mix(uColorPrimary, uColorAccent, clamp(vHeat * 0.58 + vBounced * 0.24, 0.0, 0.82));
  vec3 col = mix(uColorMid * 1.40, sparkHue * 1.30, 0.24 + 0.76 * tip);
  col = mix(col, uColorCore, clamp(safePow(tip, 4.4) * 0.90 + vBounced * 0.16, 0.0, 0.96));
  float alpha = clamp((1.0 - safePow(vAge, 1.55)) * (0.48 + 0.52 * tip), 0.0, 1.0);
  if (alpha < 0.02) discard;
  vec3 toned = plasmaTone(col * uIntensity * twinkle * (1.40 - 0.28 * vAge));
  gl_FragColor = vec4(toned, alpha);
}
`;
	const SHOCK_CONE_VERT = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uLaunchAge;
uniform float uFlightAge;
uniform float uDartVisible;
uniform float uStopFade;
uniform vec3 uMuzzleOrigin;
uniform mat3 uMuzzleBasis;
uniform vec3 uDartOrigin;
uniform mat3 uDartBasis;
uniform float uArcChaos;
uniform float uFlickerRate;
uniform vec2 uShockConeMask;

attribute vec4 aMetaA;
attribute vec4 aMetaB;

varying vec2 vUv;
varying float vType;
varying float vFade;
varying float vParam;
varying float vSubId;
varying float vAccMix;
varying float vEdgeAA;

${GLSL_CORE}
${GLSL_STOP_STROBE}

void main() {
  vUv = uv;
  vType = aMetaA.x;
  vSubId = aMetaA.y;
  vFade = 0.0;
  vParam = 0.0;
  vAccMix = 0.0;
  vEdgeAA = 1.0;

  float u = position.x;
  float side = position.y;
  float rate = max(0.25, uFlickerRate);
  vec3 localPos = vec3(0.0);

  if (vType < 0.5) {
    if (uShockConeMask.x < 0.5 || uLaunchAge < 0.0) { gl_Position = vec4(2.0); return; }
    float dt = uLaunchAge - aMetaA.z;
    float life = aMetaB.y;
    if (dt < 0.0 || dt >= life) { gl_Position = vec4(2.0); return; }
    float p = dt / life;
    float ease = 1.0 - safePow(1.0 - p, 2.8);
    float ang = u * TAU + aMetaB.z;
    float tick = floor(uVisualTime * 24.0 * rate + vSubId * 3.0 + uSeedOffset);
    float ripple = 1.0 + (0.048 * sin(ang * 3.0 + tick * 1.7 + vSubId * 1.3) + 0.036 * cos(ang * 7.0 - tick * 2.9) + 0.024 * sin(ang * 13.0 + tick * 4.1)) * uArcChaos;
    float rBase = (0.24 + aMetaA.w * ease) * ripple;
    float rConed = mix(rBase * 1.24, rBase * 0.56, side);
    float xBase = 0.22 + vSubId * 0.24 + ease * 0.85;
    vec3 pRel = vec3(xBase + (side - 0.5) * aMetaB.x * (1.0 - p * 0.40), cos(ang) * rConed, sin(ang) * rConed);
    localPos = uMuzzleOrigin + uMuzzleBasis * pRel;
    vec3 cnW = normalize(mat3(modelMatrix) * (uMuzzleBasis * normalize(vec3(0.52, cos(ang), sin(ang)))));
    vec3 wp = (modelMatrix * vec4(localPos, 1.0)).xyz;
    vEdgeAA = smoothstep(0.05, 0.46, abs(dot(cnW, normalize(cameraPosition - wp))));
    vFade = 1.0 - safePow(p, 1.25);
    vAccMix = vSubId > 1.5 ? 0.72 : 0.25;
    vParam = p;
  } else {
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, vSubId + 2.1);
    if (uShockConeMask.y < 0.5 || uDartVisible < 0.5 || uFlightAge < 0.0 || stopSt.x < 0.5) { gl_Position = vec4(2.0); return; }
    float f = smoothstep(0.0, 0.04, uFlightAge) * stopSt.x;
    float isInner = vSubId > 0.5 ? 1.0 : 0.0;
    float ang = side * TAU;
    float len = isInner > 0.5 ? 0.92 : 1.48;
    float maxR = isInner > 0.5 ? 0.19 : 0.30;
    float r = 0.012 + safePow(u, 0.72) * maxR;
    float x = (isInner > 0.5 ? 1.18 : 1.14) - u * len;
    vec3 pRel = vec3(x, cos(ang) * r, sin(ang) * r);
    localPos = uDartOrigin + uDartBasis * pRel;
    vFade = f;
    vAccMix = isInner > 0.5 ? 0.55 : 0.22;
    vParam = isInner;
  }

  gl_Position = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
}
`;
	const SHOCK_CONE_FRAG = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uFlickerRate;
uniform sampler2D uNoiseTex;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vType;
varying float vFade;
varying float vParam;
varying float vSubId;
varying float vAccMix;
varying float vEdgeAA;

${GLSL_CORE}

void main() {
  if (vFade <= 0.004) discard;
  float glowScale = clamp(uGlowIntensity, 0.0, 2.0);
  float hotCool = clamp(vFade * 1.32, 0.0, 1.0);
  vec3 arcTint = mix(uColorPrimary, uColorAccent, clamp(vAccMix, 0.0, 0.88));
  vec3 liveTint = mix(mix(uColorMid * 1.42, uColorAccent, 0.45), arcTint, safePow(hotCool, 0.65));
  vec3 col = liveTint;
  float alpha = 0.0;

  if (vType < 0.5) {
    float softEnv = smoothstep(0.0, 0.26, vUv.y) * (1.0 - smoothstep(0.74, 1.0, vUv.y));
    float arcBand = gauss1((vUv.y - 0.64) * 4.2);
    float tick = floor(uVisualTime * 24.0 * max(0.25, uFlickerRate) + uSeedOffset);
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 5.0 + fract(tick * 0.17) + vSubId * 0.31, vUv.y * 2.2 - uVisualTime * 3.0));
    float arcFil = smoothstep(0.32, 0.88, n.b * 0.68 + n.g * 0.52);
    float streakErode = smoothstep(vParam * 0.54, vParam * 0.54 + 0.32, n.b * 0.66 + n.r * 0.48 + n.g * 0.24);
    alpha = clamp((arcBand * (0.48 + 0.58 * arcFil) + softEnv * 0.24 * arcFil * (0.28 + 0.72 * glowScale)) * softEnv * streakErode * vFade * vEdgeAA, 0.0, 0.82);
    col = mix(uColorMid * 1.34, liveTint, clamp(softEnv * 0.78 + arcBand * 0.90 + arcFil * 0.55, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(arcBand * arcFil * 0.90 * hotCool, 0.0, 0.96));
  } else {
    float noseLip = gauss1((vUv.x - 0.12) * 16.0) * smoothstep(0.0, 0.04, vUv.x);
    float axialFade = smoothstep(0.02, 0.14, vUv.x) * (1.0 - smoothstep(0.32, 0.92, vUv.x));
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 3.0 - uVisualTime * 6.5, vUv.y * 6.0));
    float slip = smoothstep(0.46, 0.90, n.b * 0.72 + n.g * 0.42);
    alpha = clamp((noseLip * 0.46 + axialFade * (0.05 + 0.26 * slip)) * vFade * (0.18 + 0.82 * glowScale), 0.0, 0.42);
    col = mix(uColorMid * 1.28, liveTint, clamp(slip * 0.85 + noseLip * 0.75, 0.0, 1.0));
    col = mix(col, uColorCore, noseLip * 0.92 * hotCool);
  }

  if (alpha < 0.015) discard;
  col *= uIntensity * (1.06 + 0.22 * glowScale);
  gl_FragColor = vec4(plasmaTone(col), alpha);
}
`;
	const GLSL_LIGHTNING_RIBBON = `
float getBoltStrobe(float typeId, float subId, float rate) {
  float st = floor(uVisualTime * 24.0 * rate + subId * 7.31 + typeId * 3.17 + uSeedOffset);
  return hash21(vec2(subId * 2.9 + typeId * 11.3, st));
}

vec3 cameraRibbonWorldPos2Tap(vec3 pCur, vec3 pNext, float duSign, float side, float halfW, out float edgeAA) {
  vec4 wpC = modelMatrix * vec4(pCur, 1.0);
  vec4 wpN = modelMatrix * vec4(pNext, 1.0);
  vec3 tanW = (wpN.xyz - wpC.xyz) * duSign;
  float segLen = length(tanW);
  vec3 T = segLen > 0.0001 ? (tanW / segLen) : vec3(1.0, 0.0, 0.0);
  vec3 V = normalize(cameraPosition - wpC.xyz);
  vec3 S = cross(V, T);
  float sLen = length(S);
  if (sLen < 0.001) {
    vec3 fb = abs(T.y) > 0.85 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    S = normalize(cross(fb, T));
  } else {
    S /= sLen;
  }
  float mScale = length(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]));
  float camDist = length(cameraPosition - wpC.xyz);
  float rawHalfW = halfW * mScale;
  float minHalfW = camDist * 0.0064;
  float effHalfW = min(max(rawHalfW, minHalfW), max(minHalfW, segLen * 1.24));
  edgeAA = clamp(rawHalfW / max(effHalfW, 0.0001), 0.30, 1.0);
  return wpC.xyz + S * (side * effHalfW);
}
`;
	const REAL_LIGHTNING_FLIGHT_VERT = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uChargeFrac;
uniform float uLaunchAge;
uniform float uFlightAge;
uniform float uFlightEndAge;
uniform float uDartVisible;
uniform float uStopFade;
uniform float uTrailFade;
uniform float uTrailSpeed;
uniform float uArcChaos;
uniform float uFlickerRate;
uniform float uTrailIntensity;
uniform vec3 uMuzzleOrigin;
uniform mat3 uMuzzleBasis;
uniform vec3 uDartOrigin;
uniform mat3 uDartBasis;
uniform vec4 uLightningMaskA; // types 0, 1, 2, 3
uniform vec4 uLightningMaskB; // types 4, 5, 6, (7 unused here)
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

attribute vec4 aMetaA;
attribute vec4 aMetaB;
attribute vec4 aMetaC;

varying vec4 vUvTick;   // xy=uv, zw=tickShift(0.19, 0.27)
varying vec4 vMeta;     // x=fade, y=boltFlash, z=edgeAA, w=hotCool
varying vec4 vFlags;    // x=type, y=localImpactY, z=isHero, w=0
varying vec3 vLiveTint;

${GLSL_CORE}
${GLSL_FRACTAL}
${GLSL_FORGE}
${GLSL_STOP_STROBE}
${GLSL_TRAIL_SAMPLER}
${GLSL_LIGHTNING_RIBBON}

void main() {
  float vType = aMetaA.x;
  float vSubId = aMetaA.y;
  float fade = 0.0;
  float accMix = 0.0;
  float boltFlash = 1.0;

  float u = position.x;
  float side = position.y;
  float rate = max(0.25, uFlickerRate);

  float du = u < 0.975 ? 0.025 : -0.025;
  float duSign = du > 0.0 ? 1.0 : -1.0;
  float uN = clamp(u + du, 0.0, 1.0);

  float strobeRoll = getBoltStrobe(vType, vSubId, rate);
  float pinchTick = floor(uVisualTime * 24.0 * rate + vSubId * 5.7 + uSeedOffset);
  float pinch = evalPlasmaPinch(u, vSubId + vType * 7.1, pinchTick);

  vec3 baseCur = vec3(0.0), baseNext = vec3(0.0), kDir = vec3(1.0, 0.0, 0.0);
  float kSeed = 1.0, kSegs = 10.0, kHz = 24.0, kAmp = 0.15, kEndMode = 0.0;
  float halfW = 0.05;
  int anchorMode = 0; // 0=muzzle, 1=dart, 2=worldTrail

  bool needForkRoot = false;
  vec3 fpBase = vec3(0.0), fpDir = vec3(1.0, 0.0, 0.0);
  float fpU = 0.0, fpSeed = 1.0, fpSegs = 10.0, fpHz = 24.0, fpAmp = 0.15, fpEndMode = 0.0;
  vec3 forkEndOffset = vec3(0.0);

  if (vType < 0.5) {
    float postCut = uLaunchAge < 0.0 ? 1.0 : (1.0 - smoothstep(0.0, 0.14, uLaunchAge));
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, vSubId * 1.3 + 0.5);
    if (uLightningMaskA.x < 0.5 || postCut <= 0.002 || stopSt.y <= 0.002) { gl_Position = vec4(2.0); return; }
    anchorMode = 0;
    float chargeP = clamp(uChargeFrac, 0.0, 1.0);
    float fIn = smoothstep(0.0, 0.08, chargeP) * postCut * stopSt.y;
    float mode = aMetaC.x;
    float ang = aMetaA.z, startR = aMetaA.w, xOff = aMetaB.x, width = aMetaB.y, jitter = aMetaB.z * (1.0 + 0.55 * (1.0 - uStopFade)), tId = aMetaB.w;
    float forgeX = evalForgeFrontX(chargeP);
    float compressP = smoothstep(0.70, 0.98, chargeP);
    float aCur = ang + uVisualTime * (mode < 0.5 || mode > 1.5 ? 2.8 : -3.6);
    vec3 p0, p1;
    if (mode < 0.5 || mode > 1.5) {
      float rCur = startR * mix(1.06, 0.70, compressP);
      p0 = vec3(xOff, cos(aCur) * rCur, sin(aCur) * rCur);
      float targetX = chargeP < 0.14 ? ((fract(tId * 0.37) - 0.5) * 0.85) : mix(forgeX, 0.20, compressP);
      p1 = vec3(targetX, 0.0, 0.0);
    } else {
      float aNext = aCur + 1.45;
      p0 = vec3(xOff, cos(aCur) * startR, sin(aCur) * startR);
      p1 = vec3(xOff * 0.35, cos(aNext) * startR, sin(aNext) * startR);
    }
    if (mode < 1.5) {
      baseCur = mix(p0, p1, u); baseNext = mix(p0, p1, uN);
      kDir = p1 - p0; kSeed = tId * 3.1 + 5.0; kSegs = 11.0; kHz = 24.0; kAmp = jitter * uArcChaos; kEndMode = 0.0;
      halfW = width * (0.42 + 0.65 * sin(u * PI)) * (0.82 + 0.42 * chargeP) * pinch;
      accMix = aMetaC.z * 0.72;
    } else {
      float uA = aMetaC.y, fAng = aMetaC.z;
      needForkRoot = true;
      fpBase = mix(p0, p1, uA); fpDir = p1 - p0; fpU = uA; fpSeed = tId * 3.1 + 5.0; fpSegs = 11.0; fpHz = 24.0; fpAmp = jitter * uArcChaos; fpEndMode = 0.0;
      forkEndOffset = vec3(xOff * 0.40, cos(fAng) * 0.78, sin(fAng) * 0.78);
      kSeed = vSubId * 5.7; kSegs = 7.0; kHz = 24.0; kAmp = jitter * 0.85 * uArcChaos; kEndMode = 1.0;
      halfW = width * (1.0 - u * 0.82) * pinch;
      accMix = 0.85;
    }
    float blink = mode > 1.5 ? step(0.32, strobeRoll) : (0.72 + 0.65 * strobeRoll);
    fade = fIn * blink;
    boltFlash = (1.00 + 0.62 * step(0.52, strobeRoll)) * stopSt.z;

  } else if (vType < 1.5) {
    float postCut = uLaunchAge < 0.0 ? 1.0 : (1.0 - smoothstep(0.0, 0.09, uLaunchAge));
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, vSubId * 1.7 + 11.0);
    if (uLightningMaskA.y < 0.5 || uChargeFrac < 0.38 || postCut <= 0.002 || stopSt.y <= 0.002) { gl_Position = vec4(2.0); return; }
    anchorMode = 0;
    float p = clamp((uChargeFrac - 0.38) / 0.62, 0.0, 1.0);
    float fIn = smoothstep(0.38, 0.52, uChargeFrac) * postCut * stopSt.y;
    float ang0 = aMetaA.z, rad0 = aMetaA.w, spinDir = aMetaB.x, width = aMetaB.y, jitter = aMetaB.z * (1.0 + 0.55 * (1.0 - uStopFade)), tId = aMetaB.w;
    float ease = 1.0 - safePow(1.0 - p, 2.2);
    float rC = mix(rad0, 0.11, safePow(u,  0.82)) * (1.0 - ease * 0.26);
    float rN = mix(rad0, 0.11, safePow(uN, 0.82)) * (1.0 - ease * 0.26);
    float aC = ang0 + spinDir * (u  * 3.4 + uVisualTime * 8.4);
    float aN = ang0 + spinDir * (uN * 3.4 + uVisualTime * 8.4);
    baseCur  = vec3(mix(-0.98, 0.42, u),  cos(aC) * rC, sin(aC) * rC);
    baseNext = vec3(mix(-0.98, 0.42, uN), cos(aN) * rN, sin(aN) * rN);
    kDir = normalize(vec3(0.45, -sin(aC) * spinDir, cos(aC) * spinDir));
    kSeed = tId * 4.9 + 23.0; kSegs = 10.0; kHz = 26.0; kAmp = jitter * uArcChaos; kEndMode = 0.0;
    halfW = width * (0.35 + 0.72 * sin(u * PI)) * pinch;
    fade = fIn * (0.72 + 0.58 * strobeRoll);
    accMix = aMetaC.x;
    boltFlash = (1.05 + 0.60 * step(0.48, strobeRoll)) * stopSt.z;

  } else if (vType < 2.5) {
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, vSubId * 1.5 + 23.0);
    if (uLightningMaskA.z < 0.5 || uDartVisible < 0.5 || uChargeFrac < 0.40 || stopSt.y <= 0.002) { gl_Position = vec4(2.0); return; }
    anchorMode = 1;
    float form = smoothstep(0.40, 0.78, uChargeFrac) * stopSt.y;
    float mode = aMetaC.x;
    float ang0 = aMetaA.z, rad = aMetaA.w, len = aMetaB.x, width = aMetaB.y, jitter = aMetaB.z * (1.0 + 0.65 * (1.0 - uStopFade)), tId = aMetaB.w;
    if (mode < 0.5) {
      float sC = ang0 + u  * 4.8 - uVisualTime * 7.8, rC = rad * (0.62 + 0.62 * sin(u  * PI));
      float sN = ang0 + uN * 4.8 - uVisualTime * 7.8, rN = rad * (0.62 + 0.62 * sin(uN * PI));
      baseCur  = vec3(1.08 - u  * len, cos(sC) * rC, sin(sC) * rC);
      baseNext = vec3(1.08 - uN * len, cos(sN) * rN, sin(sN) * rN);
      kDir = vec3(-1.0, 0.0, 0.0); kSeed = tId * 4.1 + 11.0; kSegs = 10.0; kHz = 26.0; kAmp = jitter * uArcChaos; kEndMode = 0.0;
      halfW = width * (0.42 + 0.65 * sin(u * PI)) * pinch;
      accMix = aMetaC.z * 0.68;
    } else {
      vec3 p0 = vec3(0.75, 0.0, 0.0);
      float sweepA = ang0 - uVisualTime * 3.6;
      vec3 p1 = vec3(0.75 - len, cos(sweepA) * rad, sin(sweepA) * rad);
      if (mode < 1.5) {
        baseCur = mix(p0, p1, u); baseNext = mix(p0, p1, uN);
        kDir = p1 - p0; kSeed = tId * 4.3 + 17.0; kSegs = 11.0; kHz = 24.0; kAmp = jitter * uArcChaos; kEndMode = 1.0;
        halfW = width * (1.0 - u * 0.80) * pinch;
        accMix = aMetaC.z * 0.75;
      } else {
        float uA = aMetaC.y, fAng = aMetaC.z;
        needForkRoot = true;
        fpBase = mix(p0, p1, uA); fpDir = p1 - p0; fpU = uA; fpSeed = tId * 4.3 + 17.0; fpSegs = 11.0; fpHz = 24.0; fpAmp = jitter * uArcChaos; fpEndMode = 1.0;
        forkEndOffset = vec3(-0.92, cos(fAng) * 0.42, sin(fAng) * 0.42);
        kSeed = vSubId * 6.1; kSegs = 7.0; kHz = 26.0; kAmp = jitter * 0.85 * uArcChaos; kEndMode = 1.0;
        halfW = width * (1.0 - u * 0.84) * pinch;
        accMix = 0.88;
      }
    }
    float blink = mode > 1.5 ? step(0.32, strobeRoll) : (0.70 + 0.66 * strobeRoll);
    fade = form * blink;
    boltFlash = (1.00 + 0.62 * step(0.52, strobeRoll)) * stopSt.z;

  } else if (vType < 3.5) {
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, vSubId * 1.9 + 37.0);
    if (uLightningMaskA.w < 0.5 || uDartVisible < 0.5 || uFlightAge < 0.0 || stopSt.y <= 0.002) { gl_Position = vec4(2.0); return; }
    anchorMode = 1;
    float fIn = smoothstep(0.0, 0.03, uFlightAge) * stopSt.y;
    float az = aMetaA.z, reachR = aMetaA.w, xLag = aMetaB.x, xSweep = aMetaB.y, width = aMetaB.z, jitter = aMetaB.w * (1.0 + 0.65 * (1.0 - uStopFade));
    float tId = aMetaC.x, isFork = aMetaC.y;
    float x0 = 0.65 - xLag;
    float rotA = az + uVisualTime * 2.6;
    vec3 p0 = vec3(x0, 0.0, 0.0);
    vec3 p1 = vec3(x0 - xSweep, cos(rotA) * reachR, sin(rotA) * reachR);
    if (isFork < 0.5) {
      baseCur = mix(p0, p1, u); baseNext = mix(p0, p1, uN);
      kDir = p1 - p0; kSeed = tId * 5.3 + 41.0; kSegs = 11.0; kHz = 24.0; kAmp = jitter * uArcChaos; kEndMode = 1.0;
      halfW = width * (1.0 - safePow(u, 1.05) * 0.84) * pinch;
      accMix = aMetaC.w;
    } else {
      float uA = aMetaC.z, fAz = aMetaC.w;
      float rA = fAz + uVisualTime * 2.6;
      needForkRoot = true;
      fpBase = mix(p0, p1, uA); fpDir = p1 - p0; fpU = uA; fpSeed = tId * 5.3 + 41.0; fpSegs = 11.0; fpHz = 24.0; fpAmp = jitter * uArcChaos; fpEndMode = 1.0;
      forkEndOffset = vec3(-0.62, cos(rA) * reachR * 0.58, sin(rA) * reachR * 0.58);
      kSeed = vSubId * 6.3; kSegs = 7.0; kHz = 24.0; kAmp = jitter * 0.80 * uArcChaos; kEndMode = 1.0;
      halfW = width * (1.0 - u * 0.84) * pinch;
      accMix = 0.88;
    }
    float blink = isFork > 0.5 ? step(0.30, strobeRoll) : (0.72 + 0.68 * strobeRoll);
    fade = fIn * blink;
    boltFlash = (1.04 + 0.65 * step(0.50, strobeRoll)) * stopSt.z;

  } else if (vType < 4.5) {
    vec3 trailSt = evalElectricStopStrobe(uTrailFade, uVisualTime, rate, uSeedOffset, vSubId * 2.1 + 51.0);
    if (uLightningMaskB.x < 0.5 || uFlightAge <= 0.002 || uTrailFade <= 0.004 || trailSt.y <= 0.002 || uTrailLen < 0.08 || uTrailIntensity <= 0.01) { gl_Position = vec4(2.0); return; }
    anchorMode = 2;
    float phase = aMetaA.z, dir = aMetaA.w, radBase = aMetaB.x, widthBase = aMetaB.y;
    float maxLen = aMetaB.z * clamp(uTrailIntensity, 0.35, 1.55);
    float uScale = min(1.0, maxLen / max(0.08, uTrailLen));
    vec3 tC, tN, b1C, b2C, b1N, b2N;
    vec3 cC = sampleTrailPos(u  * uScale, tC); chordBasis(tC, b1C, b2C);
    vec3 cN = sampleTrailPos(uN * uScale, tN); chordBasis(tN, b1N, b2N);
    float aC = phase + dir * (u  * 10.5 - uVisualTime * 11.0), rC = radBase * (0.28 + 0.88 * safePow(u,  0.65));
    float aN = phase + dir * (uN * 10.5 - uVisualTime * 11.0), rN = radBase * (0.28 + 0.88 * safePow(uN, 0.65));
    baseCur  = cC + (b1C * cos(aC) + b2C * sin(aC)) * rC;
    baseNext = cN + (b1N * cos(aN) + b2N * sin(aN)) * rN;
    kDir = tC; kSeed = vSubId * 5.7 + 19.0; kSegs = 14.0; kHz = 24.0; kAmp = 0.16 * uArcChaos * (1.0 + 0.55 * (1.0 - uTrailFade)); kEndMode = 0.0;
    halfW = widthBase * (0.30 + 0.80 * sin(u * PI)) * (1.0 - u * 0.35) * pinch;
    float trailGate = mix(uTrailFade, trailSt.y, step(uTrailFade, 0.995));
    fade = smoothstep(0.0, 0.03, uFlightAge) * trailGate * (0.80 + 0.40 * strobeRoll);
    accMix = aMetaC.x;
    boltFlash = (0.98 + 0.50 * step(0.54, strobeRoll)) * trailSt.z;

  } else if (vType < 5.5) {
    vec3 trailSt = evalElectricStopStrobe(uTrailFade, uVisualTime, rate, uSeedOffset, vSubId * 1.7 + 67.0);
    if (uLightningMaskB.y < 0.5 || uFlightAge <= 0.002 || uTrailFade <= 0.004 || trailSt.y <= 0.002 || uTrailLen < 0.08 || uTrailIntensity <= 0.01) { gl_Position = vec4(2.0); return; }
    anchorMode = 2;
    float trailLen = aMetaB.x * clamp(uTrailIntensity, 0.35, 1.55);
    float uScale = min(1.0, trailLen / max(0.08, uTrailLen));
    float ang0 = aMetaA.z, radB = aMetaA.w, width = aMetaB.y, jitter = aMetaB.z * (1.0 + 0.55 * (1.0 - uTrailFade)), tId = aMetaB.w;
    float isFork = aMetaC.x;
    if (isFork < 0.5) {
      vec3 tC, tN, b1C, b2C, b1N, b2N;
      vec3 cC = sampleTrailPos(u  * uScale, tC); chordBasis(tC, b1C, b2C);
      vec3 cN = sampleTrailPos(uN * uScale, tN); chordBasis(tN, b1N, b2N);
      float aC = ang0 + u  * 2.1 - uVisualTime * 3.6, rC = radB * (0.45 + 0.95 * u);
      float aN = ang0 + uN * 2.1 - uVisualTime * 3.6, rN = radB * (0.45 + 0.95 * uN);
      baseCur  = cC + (b1C * cos(aC) + b2C * sin(aC)) * rC;
      baseNext = cN + (b1N * cos(aN) + b2N * sin(aN)) * rN;
      kDir = tC; kSeed = tId * 3.7 + 29.0; kSegs = 12.0; kHz = 24.0; kAmp = jitter * uArcChaos; kEndMode = 0.0;
      halfW = width * (0.38 + 0.68 * sin(u * PI)) * pinch;
      accMix = aMetaC.z * 0.72;
    } else {
      float uA = aMetaC.y, fAng = aMetaC.z;
      vec3 tA, b1A, b2A;
      vec3 cA = sampleTrailPos(uA * uScale, tA); chordBasis(tA, b1A, b2A);
      float aA = ang0 + uA * 2.1 - uVisualTime * 3.6, rA = radB * (0.45 + 0.95 * uA);
      needForkRoot = true;
      fpBase = cA + (b1A * cos(aA) + b2A * sin(aA)) * rA;
      fpDir = tA; fpU = uA; fpSeed = tId * 3.7 + 29.0; fpSegs = 12.0; fpHz = 24.0; fpAmp = jitter * uArcChaos; fpEndMode = 0.0;
      forkEndOffset = tA * 0.95 + (b1A * cos(fAng) + b2A * sin(fAng)) * 0.52;
      kSeed = vSubId * 5.9; kSegs = 7.0; kHz = 24.0; kAmp = jitter * 0.85 * uArcChaos; kEndMode = 1.0;
      halfW = width * (1.0 - u * 0.82) * pinch;
      accMix = 0.85;
    }
    float blink = isFork > 0.5 ? step(0.32, strobeRoll) : (0.66 + 0.66 * strobeRoll);
    float trailGate = mix(uTrailFade, trailSt.y, step(uTrailFade, 0.995));
    fade = smoothstep(0.0, 0.03, uFlightAge) * trailGate * blink * min(1.45, uTrailIntensity);
    boltFlash = (0.98 + 0.56 * step(0.56, strobeRoll)) * trailSt.z;

  } else {
    if (uLightningMaskB.z < 0.5 || uFlightAge <= 0.01 || uTrailLen < 0.25 || uTrailIntensity <= 0.01) { gl_Position = vec4(2.0); return; }
    anchorMode = 2;
    float phaseOff = aMetaA.z, maxR = aMetaB.x, life = aMetaB.y, baseAng = aMetaB.z;
    float cycle = uFlightAge / life + phaseOff;
    float birthAge = (floor(cycle) - phaseOff) * life;
    if (birthAge < 0.0 || (uFlightEndAge >= 0.0 && birthAge > uFlightEndAge)) { gl_Position = vec4(2.0); return; }
    float dt = uFlightAge - birthAge;
    float p = dt / life;
    if (p < 0.0 || p >= 1.0) { gl_Position = vec4(2.0); return; }
    float activeFlightAtBirth = uFlightEndAge >= 0.0 ? max(0.0, uFlightEndAge - birthAge) : dt;
    float dBack = activeFlightAtBirth * uTrailSpeed;
    if (dBack > uTrailLen) { gl_Position = vec4(2.0); return; }
    float uRing = clamp(dBack / max(0.05, uTrailLen), 0.02, 0.96);
    vec3 tang, b1, b2;
    vec3 ringCenter = sampleTrailPos(uRing, tang);
    chordBasis(tang, b1, b2);
    float ease = 1.0 - safePow(1.0 - p, 2.3);
    float span = 0.56 * PI * (1.0 - p * 0.20);
    float rC = 0.24 + maxR * ease * (0.65 + 0.35 * sin(u  * PI));
    float rN = 0.24 + maxR * ease * (0.65 + 0.35 * sin(uN * PI));
    float aC = baseAng + (u  - 0.5) * span + p * 0.70;
    float aN = baseAng + (uN - 0.5) * span + p * 0.70;
    baseCur  = ringCenter + tang * ((u  - 0.5) * 0.36) + (b1 * cos(aC) + b2 * sin(aC)) * rC;
    baseNext = ringCenter + tang * ((uN - 0.5) * 0.36) + (b1 * cos(aN) + b2 * sin(aN)) * rN;
    kDir = normalize(tang * 0.45 + (-b1 * sin(aC) + b2 * cos(aC)));
    kSeed = 181.0 + vSubId * 4.7; kSegs = 7.0; kHz = 24.0; kAmp = 0.07 * uArcChaos; kEndMode = 0.0;
    halfW = 0.056 * (0.28 + 0.80 * sin(u * PI)) * (1.0 - p * 0.45) * pinch;
    fade = safePow(1.0 - p, 1.85) * min(1.25, uTrailIntensity) * (0.72 + 0.48 * strobeRoll);
    accMix = aMetaC.y;
    boltFlash = 1.04 + 0.42 * step(0.50, strobeRoll);
  }

  if (needForkRoot) {
    vec3 root = fpBase + fractalLightningOffset(fpU, fpDir, fpSeed, fpSegs, fpHz, fpAmp, fpEndMode, uVisualTime, rate, uSeedOffset);
    vec3 fEnd = root + forkEndOffset;
    baseCur  = mix(root, fEnd, u);
    baseNext = mix(root, fEnd, uN);
    kDir = fEnd - root;
  }

  vec3 b1, b2;
  chordBasis(kDir, b1, b2);
  float kTick = floor(uVisualTime * kHz * rate + (kSeed + uSeedOffset) * 13.7);
  float sTot = kSeed + uSeedOffset * 0.37;
  float macroSegs = max(3.0, floor(kSegs * 0.36));
  float microSegs = min(28.0, floor(kSegs * 1.75));
  vec3 pCur  = baseCur  + evalFractalBasis(u,  b1, b2, sTot, macroSegs, kSegs, microSegs, kTick, kAmp, kEndMode);
  vec3 pNext = baseNext + evalFractalBasis(uN, b1, b2, sTot, macroSegs, kSegs, microSegs, kTick, kAmp, kEndMode);

  if (anchorMode == 0) {
    pCur  = uMuzzleOrigin + uMuzzleBasis * pCur;
    pNext = uMuzzleOrigin + uMuzzleBasis * pNext;
  } else if (anchorMode == 1) {
    pCur  = uDartOrigin + uDartBasis * pCur;
    pNext = uDartOrigin + uDartBasis * pNext;
  }

  float edgeAA = 1.0;
  vec3 finalWp = cameraRibbonWorldPos2Tap(pCur, pNext, duSign, side, halfW * 2.15, edgeAA);
  float fragTick = floor(uVisualTime * 24.0 * rate + vSubId * 3.1 + vType * 5.7 + uSeedOffset);
  float hotCool = clamp(fade * 1.32, 0.0, 1.0);
  vec3 arcTint = mix(uColorPrimary, uColorAccent, clamp(accMix, 0.0, 0.85));
  vLiveTint = mix(mix(uColorMid * 1.38, uColorAccent, 0.45), arcTint, safePow(hotCool, 0.65));
  vUvTick = vec4(uv, fract(fragTick * 0.19), fract(fragTick * 0.27));
  vMeta = vec4(fade, boltFlash, edgeAA, hotCool);
  vFlags = vec4(vType, 10.0, 0.0, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(finalWp, 1.0);
}
`;
	const REAL_LIGHTNING_IMPACT_VERT = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uImpactAge;
uniform float uImpactDur;
uniform float uSkyBoltHeight;
uniform float uArcChaos;
uniform float uFlickerRate;
uniform float uImpactScale;
uniform float uImpactMode;
uniform float uImpactHitHeight;
uniform vec3 uImpactOrigin;
uniform mat3 uImpactBasis;
uniform vec4 uLightningMaskB; // w = type 7
uniform vec3 uLightningMaskC; // types 8, 9, 10
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

attribute vec4 aMetaA;
attribute vec4 aMetaB;
attribute vec4 aMetaC;

varying vec4 vUvTick;
varying vec4 vMeta;
varying vec4 vFlags;
varying vec3 vLiveTint;

${GLSL_CORE}
${GLSL_FRACTAL}
${GLSL_RETURN_STROKE}
${GLSL_LIGHTNING_RIBBON}

void main() {
  if (uImpactAge < 0.0) { gl_Position = vec4(2.0); return; }
  float vType = aMetaA.x;
  float vSubId = aMetaA.y;
  float fade = 0.0;
  float accMix = 0.0;
  float boltFlash = 1.0;
  float isHero = 0.0;

  float u = position.x;
  float side = position.y;
  float rate = max(0.25, uFlickerRate);

  float du = u < 0.975 ? 0.025 : -0.025;
  float duSign = du > 0.0 ? 1.0 : -1.0;
  float uN = clamp(u + du, 0.0, 1.0);

  float strobeRoll = getBoltStrobe(vType, vSubId, rate);
  float pinchTick = floor(uVisualTime * 24.0 * rate + vSubId * 5.7 + uSeedOffset);
  float pinch = evalPlasmaPinch(u, vSubId + vType * 7.1, pinchTick);
  float durScale = max(0.35, uImpactDur / 1.65);
  float dt = uImpactAge;
  float rs = evalReturnStroke(dt);

  vec3 baseCur = vec3(0.0), baseNext = vec3(0.0), kDir = vec3(1.0, 0.0, 0.0);
  float kU = u, kUN = uN;
  float kSeed = 1.0, kSegs = 10.0, kHz = 24.0, kAmp = 0.15, kEndMode = 0.0;
  float kClampGndY = 0.0, kClampEmpY = 0.0;
  float halfW = 0.05;

  bool needSkyMain = false;
  float skyMainU = 0.0;
  bool needForkRoot = false;
  vec3 fpBase = vec3(0.0), fpDir = vec3(1.0, 0.0, 0.0);
  float fpU = 0.0, fpSeed = 1.0, fpSegs = 10.0, fpHz = 24.0, fpAmp = 0.15, fpEndMode = 0.0, fpClampGndY = 0.0;
  vec3 forkEndOffset = vec3(0.0);
  float forkGrow = 1.0;
  bool isEmpRoot = false;

  if (vType < 7.5) {
    if (uLightningMaskB.w < 0.5 || uSkyBoltHeight <= 0.15) { gl_Position = vec4(2.0); return; }
    float life = aMetaB.z * durScale;
    if (dt >= life) { gl_Position = vec4(2.0); return; }
    float pAge = dt / life;
    float role = aMetaC.x;
    float widthBase = aMetaB.y * uImpactScale;
    float jitter = aMetaB.w * uArcChaos * uImpactScale;
    float slam = min(1.0, 0.36 + dt * 90.0);
    float widthTap = 1.0;

    if (role < 0.5) {
      isHero = 1.0;
      float mainH = max(0.0, uSkyBoltHeight) * uImpactScale;
      float botY = uImpactMode > 1.5 ? (-0.14 * uImpactScale) : 0.02;
      vec3 pTop = vec3(0.0, mainH, 0.0), pBot = vec3(0.0, botY, 0.0);
      kU = u * slam; kUN = uN * slam;
      baseCur = mix(pTop, pBot, kU); baseNext = mix(pTop, pBot, kUN);
      kDir = vec3(0.0, -1.0, 0.0); kSeed = 81.3; kSegs = 18.0; kHz = 24.0;
      kAmp = 0.48 * min(1.35, mainH / 7.5) * uArcChaos * uImpactScale; kEndMode = 0.0;
      float topTaper = 0.42 + 0.58 * smoothstep(0.0, 0.18, u);
      float footTaper = uImpactMode > 1.5 ? smoothstep(1.0, 0.86, u) : (0.55 + 0.45 * smoothstep(1.0, 0.94, u));
      widthTap = (0.64 + 0.42 * safePow(u, 1.3)) * topTaper * footTaper * (1.0 - safePow(pAge, 1.5) * 0.58) * (0.82 + 0.36 * pinch);
      accMix = 0.16;
    } else if (role < 1.5) {
      float az = aMetaA.z + dt * 1.3;
      float topR = aMetaA.w * uImpactScale;
      float skyH = aMetaB.x * uSkyBoltHeight * uImpactScale;
      float botY = uImpactMode > 1.5 ? (-0.10 * uImpactScale) : 0.02;
      float botR = (uImpactMode > 1.5 ? 0.12 : 0.18) * uImpactScale;
      vec3 pTop = vec3(cos(az) * topR, skyH, sin(az) * topR);
      vec3 pBot = vec3(cos(az + 1.8) * botR, botY, sin(az + 1.8) * botR);
      kU = u * slam; kUN = uN * slam;
      baseCur = mix(pTop, pBot, kU); baseNext = mix(pTop, pBot, kUN);
      kDir = pBot - pTop; kSeed = 83.0 + vSubId * 5.1; kSegs = 15.0; kHz = 24.0; kAmp = jitter; kEndMode = 0.0;
      widthTap = (0.55 + 0.48 * sin(u * PI)) * (0.45 + 0.55 * smoothstep(0.0, 0.18, u)) * (1.0 - pAge * 0.55) * pinch;
      accMix = aMetaC.z * 0.72;
    } else if (role < 2.5) {
      float grow = smoothstep(0.003, 0.045, dt);
      if (grow < 0.02) { gl_Position = vec4(2.0); return; }
      needSkyMain = true;
      skyMainU = clamp(0.44 + aMetaB.x * 0.46, 0.0, 1.0);
      forkGrow = grow;
      float az = aMetaA.z, reachR = aMetaA.w * uImpactScale, hitsGround = aMetaC.y;
      forkEndOffset = vec3(cos(az) * reachR, hitsGround > 0.5 ? (uImpactMode > 1.5 ? (-1.55 - mod(vSubId, 3.0) * 0.62) * uImpactScale : 0.04) : -999.0, sin(az) * reachR);
      kSeed = 91.0 + vSubId * 4.7; kSegs = 11.0; kHz = 24.0; kAmp = jitter * grow; kEndMode = 1.0;
      widthTap = (1.0 - safePow(u, 1.05) * 0.84) * (1.0 - pAge * 0.48) * grow * pinch;
      accMix = aMetaC.z * 0.75;
    } else {
      float pId = aMetaC.w;
      float parentRoll = getBoltStrobe(7.0, pId, rate);
      float pGrow = smoothstep(0.003, 0.045, dt);
      float subGrow = smoothstep(0.018, 0.072, dt);
      if (parentRoll < 0.30 || subGrow < 0.02) { gl_Position = vec4(2.0); return; }
      needSkyMain = true;
      skyMainU = clamp(0.44 + aMetaB.x * 0.46, 0.0, 1.0);
      needForkRoot = true;
      fpU = 0.46; fpSeed = 91.0 + pId * 4.7; fpSegs = 11.0; fpHz = 24.0; fpAmp = jitter * pGrow; fpEndMode = 1.0;
      forkGrow = subGrow;
      kSeed = vSubId * 6.7; kSegs = 7.0; kHz = 24.0; kAmp = jitter * 0.78 * subGrow; kEndMode = 1.0;
      widthTap = (1.0 - u * 0.86) * (1.0 - pAge * 0.52) * subGrow * pinch;
      accMix = 0.88;
    }

    halfW = widthBase * widthTap;
    float fadeOut = 1.0 - smoothstep(0.50, 1.0, pAge);
    float blink = role < 0.5 ? (0.85 + 0.55 * strobeRoll)
                : (role < 1.5 ? (0.62 + 0.78 * strobeRoll) : step(0.30, strobeRoll) * (0.80 + 0.58 * strobeRoll));
    fade = fadeOut * blink;
    boltFlash = (role < 0.5 ? (1.18 + 0.65 * step(0.46, strobeRoll)) : (0.98 + 0.62 * step(0.48, strobeRoll))) * rs;

  } else if (vType < 8.5) {
    if (uLightningMaskC.x < 0.5) { gl_Position = vec4(2.0); return; }
    float life = aMetaB.w * durScale;
    if (dt >= life) { gl_Position = vec4(2.0); return; }
    float p = dt / life;
    float az = aMetaA.z, yDir = aMetaA.w;
    if (uImpactMode < 1.5) yDir = abs(yDir) * 0.82 + 0.14;
    float rXZ = sqrt(max(0.01, 1.0 - min(0.98, yDir * yDir)));
    vec3 dir = normalize(vec3(cos(az) * rXZ, yDir, sin(az) * rXZ));
    float lenBase = aMetaB.x * uImpactScale, widthBase = aMetaB.y * uImpactScale, spd = aMetaB.z * uImpactScale;
    float tipDist = lenBase * (0.72 + 0.48 * (1.0 - safePow(1.0 - p, 2.2))) + spd * dt * 0.38;
    float tailDist = tipDist * safePow(p, 2.4) * 0.24;
    vec3 origin = vec3(0.0, uImpactMode > 1.5 ? 0.0 : uImpactHitHeight * 0.90, 0.0);
    baseCur  = origin + dir * mix(tailDist, tipDist, u);
    baseNext = origin + dir * mix(tailDist, tipDist, uN);
    kDir = dir; kSeed = vSubId * 3.9 + 141.0; kSegs = 6.0; kHz = 26.0; kAmp = aMetaC.y * uArcChaos * uImpactScale; kEndMode = 1.0;
    halfW = widthBase * (1.0 - u * 0.84) * (0.38 + 0.62 * sin(u * PI)) * (1.0 - p * 0.45) * pinch;
    fade = safePow(1.0 - p, 1.85);
    accMix = aMetaC.x;
    boltFlash = (1.15 + 0.48 * strobeRoll) * rs;

  } else if (vType < 9.5) {
    if (uLightningMaskC.y < 0.5) { gl_Position = vec4(2.0); return; }
    float life = aMetaB.w * durScale;
    if (dt >= life) { gl_Position = vec4(2.0); return; }
    float p = dt / life;
    isEmpRoot = true;
    needSkyMain = uSkyBoltHeight > 0.5;
    skyMainU = aMetaA.w;
    kSeed = 157.0 + vSubId * 6.3; kSegs = 8.0; kHz = 24.0; kAmp = 0.18 * uArcChaos * uImpactScale; kEndMode = 1.0;
    kClampEmpY = 1.0;
    float widthBase = 0.075 * uImpactScale;
    halfW = widthBase * (1.0 - safePow(u, 0.90) * 0.86) * smoothstep(0.0, 0.06, u) * (1.0 - p * 0.42) * pinch;
    float blink = step(0.26, strobeRoll) * (0.78 + 0.54 * strobeRoll);
    fade = smoothstep(0.0, 0.03, p) * (1.0 - smoothstep(0.50, 1.0, p)) * blink;
    accMix = aMetaC.x;
    boltFlash = (1.02 + 0.52 * step(0.50, strobeRoll)) * rs;

  } else {
    if (uLightningMaskC.z < 0.5) { gl_Position = vec4(2.0); return; }
    float mode = aMetaC.x;
    float az = aMetaA.z, reachR = aMetaA.w * uImpactScale, archH = aMetaB.x * uImpactScale;
    float widthBase = aMetaB.y * uImpactScale, life = aMetaB.z * durScale, jitter = aMetaB.w * uArcChaos * uImpactScale;
    float tId = aMetaC.w;

    if (mode > 4.5) {
      float dtR = dt - life;
      float rLife = 0.72 * durScale;
      if (dtR < 0.0 || dtR >= rLife) { gl_Position = vec4(2.0); return; }
      float pR = dtR / rLife;
      float spasmTick = floor(uVisualTime * 18.0 * rate + vSubId * 5.7 + uSeedOffset);
      float spasmOn = step(0.46, hash21(vec2(vSubId, spasmTick)));
      if (spasmOn < 0.5) { gl_Position = vec4(2.0); return; }
      float aSnap = az + spasmTick * 1.15;
      float baseY = uImpactMode > 1.5 ? 0.0 : 0.05;
      vec3 p0 = vec3(cos(aSnap) * 0.22 * uImpactScale, baseY, sin(aSnap) * 0.22 * uImpactScale);
      vec3 p1 = vec3(cos(aSnap + 0.55) * reachR, baseY, sin(aSnap + 0.55) * reachR);
      baseCur  = mix(p0, p1, u)  + vec3(0.0, sin(u  * PI) * archH, 0.0);
      baseNext = mix(p0, p1, uN) + vec3(0.0, sin(uN * PI) * archH, 0.0);
      kDir = p1 - p0; kSeed = vSubId + 121.0; kSegs = 11.0; kHz = 20.0; kAmp = jitter; kEndMode = 0.0; kClampGndY = 1.0;
      halfW = widthBase * (0.28 + 0.78 * sin(u * PI)) * pinch;
      fade = (1.0 - pR * 0.82) * spasmOn;
      accMix = aMetaC.z * 0.75;
      boltFlash = 1.24;
    } else {
      if (dt >= life) { gl_Position = vec4(2.0); return; }
      float p = dt / life;
      float widthTap = 1.0;
      vec3 dirXZ = vec3(cos(az), 0.0, sin(az));

      if (mode < 1.5) {
        float shoot = 0.42 + 0.64 * (1.0 - safePow(1.0 - min(1.0, p * 3.8), 2.4));
        vec3 p0 = vec3(0.0, uImpactMode > 1.5 ? 0.0 : uImpactHitHeight * 0.72, 0.0) + dirXZ * (0.20 * uImpactScale);
        vec3 p1 = vec3(0.0, archH * shoot, 0.0) + dirXZ * (reachR * shoot);
        if (mode < 0.5) {
          baseCur = mix(p0, p1, u); baseNext = mix(p0, p1, uN);
          kDir = p1 - p0; kSeed = tId * 5.1 + 53.0; kSegs = 11.0; kHz = 24.0; kAmp = jitter; kEndMode = 1.0;
          widthTap = (1.0 - safePow(u, 1.08) * 0.84) * smoothstep(0.0, 0.05, u);
          accMix = aMetaC.z * 0.72;
        } else {
          float uA = aMetaC.y, fAz = aMetaC.z;
          needForkRoot = true;
          fpBase = mix(p0, p1, uA); fpDir = p1 - p0; fpU = uA; fpSeed = tId * 5.1 + 53.0; fpSegs = 11.0; fpHz = 24.0; fpAmp = jitter; fpEndMode = 1.0;
          forkEndOffset = vec3(cos(fAz) * reachR * 0.52 * shoot, archH * 0.40 * shoot, sin(fAz) * reachR * 0.52 * shoot);
          kSeed = vSubId * 5.7 + 67.0; kSegs = 8.0; kHz = 24.0; kAmp = jitter * 0.82; kEndMode = 1.0;
          widthTap = 1.0 - safePow(u, 1.05) * 0.86;
          accMix = 0.85;
        }
      } else {
        float race = 0.44 + 0.60 * (1.0 - safePow(1.0 - min(1.0, p * 3.2), 2.2));
        float baseY = uImpactMode > 1.5 ? 0.0 : 0.12;
        float endY = uImpactMode > 1.5 ? (-0.95 * uImpactScale) : 0.06;
        vec3 p0 = vec3(0.0, baseY, 0.0) + dirXZ * (0.24 * uImpactScale);
        vec3 p1 = vec3(0.0, endY, 0.0) + dirXZ * (reachR * race);
        float sArch = uImpactMode > 1.5 ? -archH : archH;
        if (mode < 2.5) {
          baseCur  = mix(p0, p1, u)  + vec3(0.0, sin(u  * PI) * sArch, 0.0);
          baseNext = mix(p0, p1, uN) + vec3(0.0, sin(uN * PI) * sArch, 0.0);
          kDir = p1 - p0; kSeed = tId * 4.7 + 71.0; kSegs = 12.0; kHz = 24.0; kAmp = jitter; kEndMode = 0.0; kClampGndY = 1.0;
          widthTap = 0.36 + 0.70 * sin(u * PI);
          accMix = aMetaC.z * 0.72;
        } else {
          float uA = aMetaC.y, fAz = aMetaC.z;
          needForkRoot = true;
          fpBase = mix(p0, p1, uA) + vec3(0.0, sin(uA * PI) * sArch, 0.0);
          fpDir = p1 - p0; fpU = uA; fpSeed = tId * 4.7 + 71.0; fpSegs = 12.0; fpHz = 24.0; fpAmp = jitter; fpEndMode = 0.0; fpClampGndY = 1.0;
          forkEndOffset = vec3(cos(fAz) * reachR * 0.46 * race, 0.0, sin(fAz) * reachR * 0.46 * race);
          kSeed = vSubId * 5.3 + 89.0; kSegs = 8.0; kHz = 24.0; kAmp = jitter * 0.78; kEndMode = 1.0; kClampGndY = 1.0;
          widthTap = 1.0 - u * 0.84;
          accMix = 0.85;
        }
      }

      halfW = widthBase * widthTap * (1.0 - p * 0.38) * pinch;
      float isFork = (mode > 0.5 && mode < 1.5) || (mode > 2.5 && mode < 3.5) ? 1.0 : 0.0;
      float blink = isFork > 0.5 ? step(0.32, strobeRoll) * (0.80 + 0.58 * strobeRoll) : (0.66 + 0.74 * strobeRoll);
      fade = smoothstep(0.0, 0.025, p) * (1.0 - smoothstep(0.54, 1.0, p)) * blink;
      boltFlash = (0.98 + 0.62 * step(0.50, strobeRoll)) * rs;
    }
  }

  vec3 skyAnchor = vec3(0.0);
  if (needSkyMain) {
    float mainH = max(0.0, uSkyBoltHeight) * uImpactScale;
    float botY = uImpactMode > 1.5 ? (-0.14 * uImpactScale) : 0.02;
    float jAmp = 0.48 * min(1.35, mainH / 7.5) * uArcChaos * uImpactScale;
    skyAnchor = mix(vec3(0.0, mainH, 0.0), vec3(0.0, botY, 0.0), skyMainU)
              + fractalLightningOffset(skyMainU, vec3(0.0, -1.0, 0.0), 81.3, 18.0, 24.0, jAmp, 0.0, uVisualTime, rate, uSeedOffset);
  }

  if (isEmpRoot) {
    float p = dt / max(0.01, aMetaB.w * durScale);
    float ease = 1.0 - safePow(1.0 - p, 2.3);
    vec3 root = needSkyMain ? skyAnchor : vec3(0.0, (0.25 + (1.0 - aMetaA.w) * 1.4) * uImpactScale, 0.0);
    float reachR = aMetaB.x * uImpactScale, tipY = aMetaB.y, spinDir = aMetaB.z, az0 = aMetaA.z;
    float yTarget = (uImpactMode > 1.5 ? (tipY - 1.10) : tipY) * uImpactScale;
    float rC = reachR * ease * safePow(u,  0.85), azC = az0 + spinDir * (u  * 1.40 + dt * 2.4);
    float rN = reachR * ease * safePow(uN, 0.85), azN = az0 + spinDir * (uN * 1.40 + dt * 2.4);
    float yC = mix(root.y, yTarget, u)  + sin(u  * PI) * 0.32 * uImpactScale;
    float yN = mix(root.y, yTarget, uN) + sin(uN * PI) * 0.32 * uImpactScale;
    if (uImpactMode < 1.5) { yC = max(0.22, yC); yN = max(0.22, yN); }
    baseCur  = vec3(root.x + cos(azC) * rC, yC, root.z + sin(azC) * rC);
    baseNext = vec3(root.x + cos(azN) * rN, yN, root.z + sin(azN) * rN);
    kDir = normalize(vec3(cos(azC) * reachR, yTarget - root.y, sin(azC) * reachR));
  } else if (needSkyMain && !needForkRoot) {
    vec3 forkEnd = forkEndOffset;
    if (forkEnd.y < -500.0) forkEnd.y = max(1.2, skyAnchor.y + 1.10 * uImpactScale);
    baseCur  = mix(skyAnchor, forkEnd, u  * forkGrow);
    baseNext = mix(skyAnchor, forkEnd, uN * forkGrow);
    kDir = forkEnd - skyAnchor;
  } else if (needForkRoot) {
    if (needSkyMain) {
      float pAz = aMetaA.z, pReach = aMetaA.w * uImpactScale, pHitsG = aMetaC.y, subAz = aMetaC.z;
      float pId = aMetaC.w;
      float pGrow = smoothstep(0.003, 0.045, dt);
      float endY = pHitsG > 0.5 ? (uImpactMode > 1.5 ? (-1.55 - mod(pId, 3.0) * 0.62) * uImpactScale : 0.04) : max(1.2, skyAnchor.y + 1.10 * uImpactScale);
      vec3 pForkEnd = vec3(cos(pAz) * pReach, endY, sin(pAz) * pReach);
      fpBase = mix(skyAnchor, pForkEnd, fpU * pGrow);
      fpDir = pForkEnd - skyAnchor;
      forkEndOffset = vec3(cos(subAz) * pReach * 0.52, -0.42 * uImpactScale, sin(subAz) * pReach * 0.52);
    }
    vec3 fpDisp = fractalLightningOffset(fpU, fpDir, fpSeed, fpSegs, fpHz, fpAmp, fpEndMode, uVisualTime, rate, uSeedOffset);
    if (fpClampGndY > 0.5 && uImpactMode < 1.5) fpDisp.y = abs(fpDisp.y) * 0.55;
    vec3 root = fpBase + fpDisp;
    vec3 fEnd = root + forkEndOffset;
    if (needSkyMain && uImpactMode < 1.5) fEnd.y = max(0.06, fEnd.y);
    baseCur  = mix(root, fEnd, u  * forkGrow);
    baseNext = mix(root, fEnd, uN * forkGrow);
    kDir = fEnd - root;
  }

  vec3 b1, b2;
  chordBasis(kDir, b1, b2);
  float kTick = floor(uVisualTime * kHz * rate + (kSeed + uSeedOffset) * 13.7);
  float sTot = kSeed + uSeedOffset * 0.37;
  float macroSegs = max(3.0, floor(kSegs * 0.36));
  float microSegs = min(28.0, floor(kSegs * 1.75));
  vec3 dC = evalFractalBasis(kU,  b1, b2, sTot, macroSegs, kSegs, microSegs, kTick, kAmp, kEndMode);
  vec3 dN = evalFractalBasis(kUN, b1, b2, sTot, macroSegs, kSegs, microSegs, kTick, kAmp, kEndMode);
  if (kClampGndY > 0.5 && uImpactMode < 1.5) {
    dC.y = abs(dC.y) * 0.55;
    dN.y = abs(dN.y) * 0.55;
  }
  vec3 pCur  = baseCur  + dC;
  vec3 pNext = baseNext + dN;
  if (kClampEmpY > 0.5 && uImpactMode < 1.5) {
    pCur.y  = max(0.20, pCur.y);
    pNext.y = max(0.20, pNext.y);
  }

  float localImpactY = pCur.y;
  pCur  = uImpactOrigin + uImpactBasis * pCur;
  pNext = uImpactOrigin + uImpactBasis * pNext;

  float edgeAA = 1.0;
  vec3 finalWp = cameraRibbonWorldPos2Tap(pCur, pNext, duSign, side, halfW * 2.15, edgeAA);
  float fragTick = floor(uVisualTime * 24.0 * rate + vSubId * 3.1 + vType * 5.7 + uSeedOffset);
  float hotCool = clamp(fade * 1.32, 0.0, 1.0);
  vec3 arcTint = mix(uColorPrimary, uColorAccent, clamp(accMix, 0.0, 0.85));
  vLiveTint = mix(mix(uColorMid * 1.38, uColorAccent, 0.45), arcTint, safePow(hotCool, 0.65));
  vUvTick = vec4(uv, fract(fragTick * 0.19), fract(fragTick * 0.27));
  vMeta = vec4(fade, boltFlash, edgeAA, hotCool);
  vFlags = vec4(vType, localImpactY, isHero, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(finalWp, 1.0);
}
`;
	const REAL_LIGHTNING_FRAG = `
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uImpactMode;
uniform sampler2D uNoiseTex;
uniform vec3 uColorCore;
uniform vec3 uColorMid;

varying vec4 vUvTick;
varying vec4 vMeta;
varying vec4 vFlags;
varying vec3 vLiveTint;

${GLSL_CORE}

void main() {
  float vFade = vMeta.x;
  float signedCross = vUvTick.y * 2.0 - 1.0;
  float dA = abs(signedCross);
  if (vFade <= 0.004 || dA > 0.975) discard;

  float vType = vFlags.x;
  float vLocalImpactY = vFlags.y;
  float vIsHero = vFlags.z;
  float tipFade = vIsHero > 0.5
    ? (smoothstep(0.0, 0.16, vUvTick.x) * (uImpactMode > 1.5 ? smoothstep(1.0, 0.86, vUvTick.x) : smoothstep(1.0, 0.96, vUvTick.x)))
    : (smoothstep(0.0, 0.04, vUvTick.x) * (1.0 - smoothstep(0.88, 1.0, vUvTick.x)));
  float floorMask = (vType >= 6.5 && uImpactMode < 1.5) ? smoothstep(-0.02, 0.07, vLocalImpactY) : 1.0;
  float maskVis = tipFade * floorMask * vFade * vMeta.z;
  if (maskVis < 0.008) discard;

  float glowScale = clamp(uGlowIntensity, 0.0, 2.0);
  vec4 n = texture2D(uNoiseTex, vec2(vUvTick.x * 5.6 + vUvTick.z, vUvTick.y * 1.4));

  // Component A: Edge-less soft atmospheric plasma scatter (NormalBlending equivalent!)
  float eA = exp(-dA * dA * 3.4);
  float scatter = eA * (1.0 - smoothstep(0.58, 1.0, dA));
  float innerScatter = eA * eA * eA;
  float alphaA = clamp(scatter * (0.14 + 0.20 * glowScale) * (0.78 + 0.32 * n.b) * maskVis, 0.0, 0.34);

  // Component B: Non-outlined micro-serrated incandescent fractal core (AdditiveBlending equivalent!)
  float coreCross = signedCross * 2.15;
  float absCore = abs(coreCross);
  float alphaB = 0.0;
  vec3 colB = vec3(0.0);
  if (absCore < 1.0) {
    vec4 n2 = texture2D(uNoiseTex, vec2(vUvTick.x * 11.2 - vUvTick.w, (coreCross * 0.5 + 0.5) * 2.2 + 0.37));
    float microWarp = (n.g - 0.5) * 0.24 + (n2.b - 0.5) * 0.16;
    float d = abs(coreCross + microWarp);
    float coreExp = vIsHero > 0.5 ? 36.0 : 54.0;
    float filament = exp(-d * d * coreExp);
    float innerGlow = exp(-d * 6.4) * (vIsHero > 0.5 ? 0.68 : 0.56);
    float outerGlow = exp(-d * 2.4) * (vIsHero > 0.5 ? 0.38 : 0.26) * glowScale;
    float dMicro = abs(coreCross - microWarp * 1.55 + (n.r - 0.5) * 0.42);
    float microStrand = exp(-dMicro * dMicro * 115.0) * 0.46 * smoothstep(0.36, 0.86, n.b);
    float edgeFade = 1.0 - smoothstep(0.76, 1.0, absCore);
    float energy = (filament * 0.98 + innerGlow * 0.90 + outerGlow + microStrand * 0.85) * (0.82 + 0.28 * n.b) * edgeFade;
    alphaB = clamp(energy * maskVis, 0.0, 1.0);
    if (alphaB > 0.004) {
      colB = mix(uColorMid * 1.35, vLiveTint, clamp(innerGlow * 1.45 + filament + microStrand, 0.0, 1.0));
      colB = mix(colB, uColorCore, clamp((filament * 0.94 + microStrand * 0.72) * vMeta.w, 0.0, 0.98));
      colB = plasmaTone(colB * uIntensity * vMeta.y * (0.98 + 0.24 * glowScale));
    }
  }

  if (alphaA + alphaB < 0.012) discard;
  vec3 colA = plasmaTone(mix(uColorMid * 1.25, vLiveTint, clamp(innerScatter * 0.85 + 0.15, 0.0, 1.0)) * uIntensity * (0.92 + 0.22 * glowScale));
  gl_FragColor = vec4(colA * alphaA + colB * alphaB, alphaA);
}
`;
	const BILLBOARD_VERT = `
uniform float uVisualTime;
uniform float uSeedOffset;
uniform float uChargeTime;
uniform float uChargeDur;
uniform float uChargeFrac;
uniform float uLaunchAge;
uniform float uFlightAge;
uniform float uFlightEndAge;
uniform float uDartVisible;
uniform float uImpactAge;
uniform float uImpactDur;
uniform float uStopFade;
uniform float uTrailSpeed;
uniform float uSkyBoltHeight;
uniform float uImpactScale;
uniform float uImpactMode;
uniform float uImpactHitHeight;
uniform vec3 uMuzzleOrigin;
uniform mat3 uMuzzleBasis;
uniform vec3 uDartOrigin;
uniform mat3 uDartBasis;
uniform vec3 uImpactOrigin;
uniform mat3 uImpactBasis;
uniform float uDensity;
uniform float uGlowIntensity;
uniform float uFlickerRate;
uniform vec3 uBillboardMask;

attribute vec4 aSpawn;
attribute vec4 aMotion;
attribute vec4 aVisual;

varying vec2 vUv;
varying float vAge;
varying float vRole;
varying float vSubType;
varying float vSeed;
varying float vStrobe;

${GLSL_CORE}
${GLSL_FORGE}
${GLSL_RETURN_STROKE}
${GLSL_STOP_STROBE}
${GLSL_TRAIL_SAMPLER}

void main() {
  vUv = uv;
  vRole = aVisual.w;
  vSubType = aVisual.y;
  vSeed = aVisual.z;
  vStrobe = 1.0;

  float mask = vRole < 0.5 ? uBillboardMask.x : (vRole < 1.5 ? uBillboardMask.y : uBillboardMask.z);
  if (mask < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float rate = max(0.25, uFlickerRate);
  float glowScale = clamp(uGlowIntensity, 0.0, 2.0);
  float durScale = max(0.35, uImpactDur / 1.65);
  vec3 center = vec3(0.0);
  float sz = aVisual.x;
  float rot = vSeed;
  vec2 aspect = vec2(1.0, 1.0);
  float age = 0.0;

  if (vRole < 0.5) {
    float tick = floor(uVisualTime * 24.0 * rate + vSubType * 5.0 + uSeedOffset);
    float sRoll = hash21(vec2(vSubType + 1.7, tick));
    vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, vSubType + 1.3);
    vStrobe = (0.80 + 0.52 * step(0.40, sRoll)) * stopSt.z;

    if (vSubType < 0.5) {
      if (uChargeDur <= 0.01 || stopSt.x < 0.5) { gl_Position = vec4(2.0); return; }
      age = clamp(uChargeFrac / max(0.01, aMotion.w), 0.0, 1.0);
      if (uChargeFrac >= aMotion.w) { gl_Position = vec4(2.0); return; }
      center = uMuzzleOrigin;
      sz *= (0.85 + 0.55 * (1.0 - safePow(1.0 - age, 3.0))) * (1.0 - age * 0.65) * (0.28 + 0.72 * glowScale) * stopSt.x;
      aspect = vec2(1.45, 0.36);
      rot = 0.0;
    } else if (vSubType < 1.5) {
      if (uChargeDur <= 0.01 || uChargeFrac < aSpawn.w || uChargeFrac >= aSpawn.w + aMotion.w || stopSt.x < 0.5) { gl_Position = vec4(2.0); return; }
      age = (uChargeFrac - aSpawn.w) / max(0.01, aMotion.w);
      center = uMuzzleOrigin + uMuzzleBasis * vec3(evalForgeFrontX(uChargeFrac), 0.0, 0.0);
      sz *= (0.58 + 0.36 * sin(age * PI)) * vStrobe * (0.28 + 0.72 * glowScale) * stopSt.x;
      rot = sRoll * PI * 0.5;
    } else if (vSubType < 2.5) {
      if (uChargeDur <= 0.01 || uChargeFrac < aSpawn.w || uLaunchAge > 0.04 || stopSt.x < 0.5) { gl_Position = vec4(2.0); return; }
      age = clamp((uChargeFrac - aSpawn.w) / max(0.01, aMotion.w), 0.0, 1.0);
      center = uMuzzleOrigin + uMuzzleBasis * vec3(0.22, 0.0, 0.0);
      sz *= (0.45 + 1.05 * safePow(age, 1.4)) * (0.26 + 0.74 * glowScale) * stopSt.x;
      aspect = vec2(1.80, 0.22);
      rot = 0.0;
    } else {
      if (uLaunchAge < 0.0 || uLaunchAge >= aMotion.w) { gl_Position = vec4(2.0); return; }
      age = uLaunchAge / max(0.01, aMotion.w);
      center = uMuzzleOrigin + uMuzzleBasis * vec3(0.30, 0.0, 0.0);
      sz *= (0.82 + 0.68 * (1.0 - safePow(1.0 - age, 2.6))) * (1.0 - age * 0.58) * (0.28 + 0.72 * glowScale);
      rot = sRoll * PI * 0.5;
    }
  } else if (vRole < 1.5) {
    float tick = floor(uVisualTime * 24.0 * rate + vSubType * 3.7 + uSeedOffset);
    float sRoll = hash21(vec2(vSubType + 4.3, tick));
    vStrobe = 0.82 + 0.50 * step(0.44, sRoll);

    if (vSubType < 3.5) {
      vec3 stopSt = evalElectricStopStrobe(uStopFade, uVisualTime, rate, uSeedOffset, vSubType + 3.1);
      if (uDartVisible < 0.5 || uFlightAge < 0.0 || glowScale < 0.01 || stopSt.x < 0.5) { gl_Position = vec4(2.0); return; }
      age = 0.5;
      center = uDartOrigin + uDartBasis * vec3(aSpawn.x, 0.0, 0.0);
      sz *= glowScale * (0.88 + 0.24 * sRoll) * (0.82 + 0.35 * (stopSt.z - 1.0));
      vStrobe *= stopSt.z;
      rot = 0.0;
      if (vSubType > 2.2 && vSubType < 2.8) aspect = vec2(1.65, 0.62);
    } else {
      float life = aMotion.w * durScale;
      if (uImpactAge < 0.0 || uImpactAge >= life) { gl_Position = vec4(2.0); return; }
      age = uImpactAge / max(0.01, life);
      float rs = evalReturnStroke(uImpactAge);

      if (vSubType < 5.8) {
        vec3 pRel = vec3(0.0, vSubType > 5.2 ? (uImpactMode > 1.5 ? 0.0 : 0.14) : (uImpactMode > 1.5 ? 0.0 : uImpactHitHeight), 0.0);
        center = uImpactOrigin + uImpactBasis * pRel;
        float burstGrow = 0.78 + 0.48 * (1.0 - safePow(1.0 - age, 3.0));
        sz *= burstGrow * uImpactScale * (0.32 + 0.68 * glowScale) * (0.88 + 0.18 * rs);
        rot = floor(uVisualTime * 20.0 * rate) * 0.42 + vSeed;
      } else if (vSubType < 7.5) {
        if (glowScale < 0.01 || (vSubType > 6.5 && uSkyBoltHeight <= 0.2)) { gl_Position = vec4(2.0); return; }
        float yH = vSubType > 6.5 ? (aSpawn.y * min(1.3, uSkyBoltHeight / 8.5)) : (aSpawn.y - (uImpactMode > 1.5 ? 0.18 : 0.0));
        vec3 pRel = vec3(0.0, yH * uImpactScale, 0.0);
        center = uImpactOrigin + uImpactBasis * pRel;
        sz *= (0.58 + 0.58 * sin(age * PI)) * (0.82 + 0.36 * sRoll) * uImpactScale * glowScale;
        rot = 0.0;
        if (vSubType > 6.5) aspect = vec2(0.55, 1.70);
      } else {
        vec3 pRel = vec3(0.0, uImpactMode > 1.5 ? 0.0 : uImpactHitHeight, 0.0);
        center = uImpactOrigin + uImpactBasis * pRel;
        sz *= (0.90 + 0.46 * (1.0 - age)) * uImpactScale * (0.30 + 0.70 * glowScale) * (0.88 + 0.18 * rs);
        aspect = vec2(1.75, 0.18);
        rot = 0.0;
      }
    }
  } else {
    float dustHash = hash21(vec2(vSeed * 13.7, aSpawn.w * 7.3));
    if (dustHash > uDensity) { gl_Position = vec4(2.0); return; }

    if (vSubType < 0.5) {
      // Muzzle charge dust (clock continues ticking after launch so motes finish & vanish cleanly before Act 3!)
      if (uChargeTime < 0.0 || uChargeDur <= 0.01 || uStopFade <= 0.01) { gl_Position = vec4(2.0); return; }
      float chargeClock = uChargeTime + max(0.0, uLaunchAge);
      float dt = chargeClock - aSpawn.w * uChargeDur;
      age = dt / max(0.01, aMotion.w);
      if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }
      vec3 pRel = aSpawn.xyz + aMotion.xyz * dt;
      center = uMuzzleOrigin + uMuzzleBasis * pRel;
      sz *= uStopFade;
    } else if (vSubType < 1.5) {
      // Continuous world-space curved-trail flight dust
      if (uFlightAge <= 0.005 || uTrailLen < 0.12) { gl_Position = vec4(2.0); return; }
      float life = aMotion.w;
      float cycle = uFlightAge / life + aSpawn.w;
      float birthAge = (floor(cycle) - aSpawn.w) * life;
      if (birthAge < 0.0 || (uFlightEndAge >= 0.0 && birthAge > uFlightEndAge)) { gl_Position = vec4(2.0); return; }
      float dt = uFlightAge - birthAge;
      age = dt / life;
      if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }
      float activeFlightAtBirth = uFlightEndAge >= 0.0 ? max(0.0, uFlightEndAge - birthAge) : dt;
      float dBack = activeFlightAtBirth * uTrailSpeed;
      if (dBack > uTrailLen + 0.10) { gl_Position = vec4(2.0); return; }
      vec3 tang, b1, b2;
      vec3 trailP = sampleTrailPos(dBack / max(0.05, uTrailLen), tang);
      chordBasis(tang, b1, b2);
      center = trailP + b1 * aSpawn.x + b2 * aSpawn.y + (tang * (-aMotion.x) + b1 * aMotion.y + b2 * aMotion.z) * dt;
    } else {
      // Impact dust
      float life = aMotion.w * durScale;
      float dt = uImpactAge - aSpawn.w;
      age = dt / max(0.01, life);
      if (uImpactAge < 0.0 || age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0); return; }
      vec3 pRel = vec3(aSpawn.x, aSpawn.y - (uImpactMode > 1.5 ? 0.72 : 0.0), aSpawn.z) * uImpactScale;
      pRel += aMotion.xyz * (dt * uImpactScale) + vec3(0.0, 0.20 * dt * dt, 0.0);
      if (uImpactMode < 1.5) pRel.y = max(0.05, pRel.y);
      center = uImpactOrigin + uImpactBasis * pRel;
    }

    float twinkle = step(0.32, hash21(vec2(vSeed, floor(uVisualTime * 24.0 * rate + vSeed * 5.0 + uSeedOffset))));
    vStrobe = 0.34 + 0.96 * twinkle;
    sz *= (1.0 - safePow(age, 1.65)) * (0.65 + 0.45 * twinkle);
  }

  vAge = age;
  vec2 corner = rot2(rot) * (position.xy * aspect) * sz;
  vec3 centerW = (modelMatrix * vec4(center, 1.0)).xyz;
  float mScale = length(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]));
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = centerW + (camRight * corner.x + camUp * corner.y) * mScale;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
	const BILLBOARD_FRAG = `
uniform float uIntensity;
uniform float uGlowIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorAccent;

varying vec2 vUv;
varying float vAge;
varying float vRole;
varying float vSubType;
varying float vSeed;
varying float vStrobe;

${GLSL_CORE}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float edgeSoft = 1.0 - smoothstep(0.68, 1.0, r);
  float glowScale = clamp(uGlowIntensity, 0.0, 2.0);
  float env = 1.0;
  vec3 col = uColorPrimary;
  float strength = 0.0;

  if (vRole < 0.5) {
    if (vSubType < 0.5 || (vSubType > 1.5 && vSubType < 2.5)) {
      float streak = exp(-abs(p.y) * 9.5) * exp(-abs(p.x) * 2.4);
      float core = exp(-r * r * 18.0);
      env = vSubType < 0.5 ? (1.0 - safePow(vAge, 0.75)) : (smoothstep(0.0, 0.25, vAge) * (1.0 - smoothstep(0.84, 1.0, vAge)));
      strength = (streak * 0.90 + core * 0.95) * env * edgeSoft * (0.30 + 0.58 * glowScale);
      col = mix(uColorMid * 1.25, mix(uColorPrimary, uColorAccent, 0.35), clamp(streak + core, 0.0, 1.0));
      col = mix(col, uColorCore, clamp(core * 0.98 + streak * 0.65, 0.0, 1.0));
    } else {
      float core = exp(-r * r * 16.0);
      float halo = exp(-r * r * 3.8) * 0.44 * glowScale;
      float rays = (exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 3.6) + exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 3.6) * 0.85) * 0.78;
      env = vSubType < 1.5 ? (smoothstep(0.0, 0.12, vAge) * (1.0 - smoothstep(0.86, 1.0, vAge))) : (1.0 - safePow(vAge, 0.85));
      strength = (core * 0.94 + rays + halo) * env * edgeSoft * (0.26 + 0.58 * glowScale);
      col = mix(uColorMid * 1.18, mix(uColorPrimary, uColorAccent, 0.45), clamp(core + rays * 0.9, 0.0, 1.0));
      col = mix(col, uColorCore, clamp(core * 0.96 + rays * 0.65, 0.0, 1.0));
    }
  } else if (vRole < 1.5) {
    if (vSubType < 3.5) {
      float outerBloom = exp(-r * r * 3.4) * 0.46;
      float innerGlow = exp(-r * r * 11.5) * 0.44;
      float streak = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 3.4) * 0.36;
      strength = (outerBloom + innerGlow + streak) * edgeSoft * 0.68 * glowScale;
      col = mix(uColorMid * 1.25, mix(uColorPrimary, uColorAccent, vSubType > 2.8 ? 0.55 : 0.25), clamp(innerGlow * 1.6 + outerBloom, 0.0, 1.0));
      col = mix(col, uColorCore, exp(-r * r * 18.0) * 0.58);
    } else if (vSubType < 5.8) {
      float core = exp(-r * r * 15.0);
      float aura = exp(-r * r * 3.8) * 0.40 * glowScale;
      float crossH = exp(-abs(p.y) * 24.0) * exp(-abs(p.x) * 2.8);
      float crossV = exp(-abs(p.x) * 20.0) * exp(-abs(p.y) * 3.2);
      vec2 d = rot2(0.785398) * p;
      float diag = (exp(-abs(d.y) * 30.0) * exp(-abs(d.x) * 4.6) + exp(-abs(d.x) * 30.0) * exp(-abs(d.y) * 4.6)) * 0.64;
      env = 1.0 - safePow(vAge, 0.80);
      strength = (core * 0.98 + (crossH + crossV * 0.85 + diag) * 0.82 + aura) * env * edgeSoft * (0.34 + 0.52 * glowScale);
      col = mix(uColorMid * 1.20, mix(uColorPrimary, uColorAccent, 0.42), clamp(core + crossH + diag, 0.0, 1.0));
      col = mix(col, uColorCore, clamp(core * 0.98 + (crossH + crossV) * 0.64, 0.0, 1.0));
    } else if (vSubType < 7.5) {
      float core = exp(-r * r * 9.5) * 0.46;
      float halo = exp(-r * r * 3.2) * 0.34;
      env = smoothstep(0.0, 0.05, vAge) * (1.0 - smoothstep(0.48, 1.0, vAge));
      strength = (core + halo) * env * edgeSoft * 0.68 * glowScale;
      col = mix(uColorMid * 1.25, mix(uColorPrimary, uColorAccent, vSubType < 6.5 ? 0.45 : 0.25), clamp(core * 1.8, 0.0, 1.0));
      col = mix(col, uColorCore, exp(-r * r * 16.0) * 0.62);
    } else {
      float streak = exp(-abs(p.y) * 8.0) * exp(-abs(p.x) * 2.6);
      env = 1.0 - safePow(vAge, 0.72);
      strength = streak * 0.88 * env * edgeSoft * (0.30 + 0.56 * glowScale);
      col = mix(uColorPrimary, uColorAccent, 0.42);
      col = mix(col, uColorCore, exp(-r * r * 10.0) * 0.94);
    }
  } else {
    float diamond = exp(-(abs(p.x) + abs(p.y)) * 5.2);
    float core = exp(-r * r * 22.0);
    env = smoothstep(0.0, 0.12, vAge) * (1.0 - smoothstep(0.55, 1.0, vAge));
    strength = (core * 0.94 + diamond * 0.74) * env * edgeSoft * vStrobe * (0.42 + 0.48 * glowScale);
    col = mix(uColorPrimary, uColorAccent, vSubType > 0.5 ? 0.72 : 0.12);
    col = mix(col, uColorCore, core * 0.94);
  }

  if (strength < 0.008) discard;
  vec3 finalCol = plasmaTone(col * uIntensity * vStrobe * (0.42 + 0.68 * strength));
  gl_FragColor = vec4(finalCol, clamp(strength * 0.82, 0.0, 0.94));
}
`;
	function createPlasmaDartEffect(specOrOptions = {}, maybeOptions) {
		const isSpecArg = Boolean(specOrOptions && typeof specOrOptions === "object" && ("id" in specOrOptions || "lifecycle" in specOrOptions || "burst" in specOrOptions));
		const spec = isSpecArg ? specOrOptions : null;
		const userOptions = isSpecArg ? maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {} : specOrOptions && typeof specOrOptions === "object" ? specOrOptions : {};
		const settings = normalizePlasmaDartOptions(userOptions);
		const explicitPrimary = userOptions.colorPrimary ?? userOptions.color;
		if (explicitPrimary && safeHex(explicitPrimary, PLASMA_DART_DEFAULTS.colorPrimary) !== PLASMA_DART_DEFAULTS.colorPrimary && !userOptions.colorMid && !userOptions.colorDeep && !userOptions.colorCore && !userOptions.colorAccent) Object.assign(settings, derivePlasmaDartPalette(settings.colorPrimary));
		const effectSeed = (Number.isFinite(userOptions.seed) ? userOptions.seed : Number.isFinite(spec?.seed) ? spec.seed : PLASMA_DART_DEFAULTS.seed) | 0 || PLASMA_DART_DEFAULTS.seed;
		const frustumCulled = Boolean(userOptions.frustumCulled);
		const retainSharedCache = userOptions.retainSharedCache !== void 0 ? Boolean(userOptions.retainSharedCache) : true;
		let variationSeed = Number.isInteger(userOptions.variationSeed) ? userOptions.variationSeed >>> 0 : effectSeed >>> 0;
		const group = new three.Group();
		group.name = spec?.id || "PlasmaDartVFX";
		const axisWrapper = new three.Group();
		axisWrapper.name = "PlasmaDartAxisWrapper";
		const root = new three.Group();
		root.name = "PlasmaDartRoot";
		axisWrapper.add(root);
		group.add(axisWrapper);
		const muzzleAnchor = new three.Group();
		muzzleAnchor.name = "CastMuzzleAnchor";
		const dartAnchor = new three.Group();
		dartAnchor.name = "DartTrajectoryAnchor";
		const impactSurfaceAnchor = new three.Group();
		impactSurfaceAnchor.name = "ImpactSurfaceAnchor";
		const noiseEntry = acquireNoise(effectSeed);
		new three.Vector3(1, 0, 0);
		const Y_AXIS = new three.Vector3(0, 1, 0);
		const _v0 = new three.Vector3();
		const _v1 = new three.Vector3();
		const _v2 = new three.Vector3();
		const _v3 = new three.Vector3();
		const _v4 = new three.Vector3();
		const _v5 = new three.Vector3();
		new three.Quaternion();
		new three.Quaternion();
		const _q2 = new three.Quaternion();
		const _m0 = new three.Matrix4();
		const _m1 = new three.Matrix4();
		const _e0 = new three.Euler(0, 0, 0, "YXZ");
		const TRAIL_RAW_CAP = 64;
		const TRAIL_GPU_N = 16;
		const trailRawX = new Float32Array(TRAIL_RAW_CAP);
		const trailRawY = new Float32Array(TRAIL_RAW_CAP);
		const trailRawZ = new Float32Array(TRAIL_RAW_CAP);
		const trailRawD = new Float32Array(TRAIL_RAW_CAP);
		let trailRawCount = 0;
		let trailTotalDist = 0;
		let trailLiveX = 0, trailLiveY = 0, trailLiveZ = 0, trailHasLive = false;
		let trailFrozen = false;
		let trailDirty = true;
		let physicsTrailSynced = false;
		let activeTrailLen = 0;
		const trailWorldData = /* @__PURE__ */ new Float32Array(64);
		const trailGpuData = /* @__PURE__ */ new Float32Array(64);
		let lastTrailInvS = -1;
		const lastMuzzleQ = [
			NaN,
			NaN,
			NaN,
			NaN
		];
		const lastDartQ = [
			NaN,
			NaN,
			NaN,
			NaN
		];
		const lastImpactQ = [
			NaN,
			NaN,
			NaN,
			NaN
		];
		const ARC_LUT_N = 64;
		const arcX = /* @__PURE__ */ new Float32Array(65);
		const arcY = /* @__PURE__ */ new Float32Array(65);
		const arcZ = /* @__PURE__ */ new Float32Array(65);
		const arcS = /* @__PURE__ */ new Float32Array(65);
		const sharedUniforms = {
			uVisualTime: { value: 0 },
			uSeedOffset: { value: variationSeed % 1e3 * .137 },
			uChargeTime: { value: 0 },
			uChargeDur: { value: settings.chargeDuration },
			uChargeFrac: { value: 0 },
			uLaunchAge: { value: -1 },
			uFlightAge: { value: -1 },
			uFlightEndAge: { value: -1 },
			uDartVisible: { value: 0 },
			uImpactAge: { value: -1 },
			uImpactDur: { value: settings.impactDuration },
			uStopFade: { value: 1 },
			uTrailFade: { value: 0 },
			uTrailLen: { value: 0 },
			uTrailSpeed: { value: settings.travelSpeed },
			uTrailPts: { value: trailGpuData },
			uSkyBoltHeight: { value: settings.skyBoltHeight },
			uIntensity: { value: settings.intensity },
			uArcChaos: { value: settings.arcChaos },
			uFlickerRate: { value: settings.flickerRate },
			uTrailIntensity: { value: settings.trailIntensity },
			uImpactScale: { value: settings.impactScale },
			uImpactMode: { value: 0 },
			uImpactHitHeight: { value: DEFAULT_ORIGIN[1] },
			uMuzzleOrigin: { value: new three.Vector3(DEFAULT_ORIGIN[0], DEFAULT_ORIGIN[1], DEFAULT_ORIGIN[2]) },
			uMuzzleBasis: { value: new three.Matrix3() },
			uDartOrigin: { value: new three.Vector3(DEFAULT_ORIGIN[0], DEFAULT_ORIGIN[1], DEFAULT_ORIGIN[2]) },
			uDartBasis: { value: new three.Matrix3() },
			uImpactOrigin: { value: new three.Vector3(DEFAULT_TARGET[0], 0, DEFAULT_TARGET[2]) },
			uImpactBasis: { value: new three.Matrix3() },
			uDensity: { value: settings.density },
			uGlowIntensity: { value: settings.glowIntensity },
			uNoiseTex: { value: noiseEntry.texture },
			uGroundTex: { value: noiseEntry.groundTexture },
			uColorCore: { value: new three.Color(settings.colorCore) },
			uColorPrimary: { value: new three.Color(settings.colorPrimary) },
			uColorMid: { value: new three.Color(settings.colorMid) },
			uColorDeep: { value: new three.Color(settings.colorDeep) },
			uColorAccent: { value: new three.Color(settings.colorAccent) },
			uDartLayerMask: { value: new three.Vector3(1, 1, 1) },
			uSheathCoreMask: { value: new three.Vector3(1, 1, 1) },
			uVaporMask: { value: 1 },
			uSparkMask: { value: 1 },
			uShockConeMask: { value: new three.Vector2(1, 1) },
			uLightningMaskA: { value: new three.Vector4(1, 1, 1, 1) },
			uLightningMaskB: { value: new three.Vector4(1, 1, 1, 1) },
			uLightningMaskC: { value: new three.Vector3(1, 1, 1) },
			uBillboardMask: { value: new three.Vector3(1, 1, 1) }
		};
		let geoEntry = null;
		let activeProfile = QUALITY_PROFILES[settings.quality];
		let disposableMats = [];
		let geoShells = [];
		let anchorGeoShells = [];
		let castMesh = null;
		let dartMesh = null;
		let sheathVortexMesh = null;
		let sheathVortexShell = null;
		let sheathVortexRanges = null;
		let impactSurfaceMesh = null;
		let vaporMesh = null;
		let vaporShell = null;
		let sparkMesh = null;
		let sparkShell = null;
		let shockConeMesh = null;
		let shockConeShell = null;
		let shockConeRanges = null;
		let lightningFlightMesh = null;
		let lightningFlightShell = null;
		let lightningImpactMesh = null;
		let lightningImpactShell = null;
		let lightningRanges = null;
		let billboardMesh = null;
		let billboardShell = null;
		const layerRegistry = {};
		const userLayerVisibility = {};
		let allLayersVisible = true;
		const customImpactNormal = new three.Vector3(0, 1, 0);
		const pickUniforms = (keys) => {
			const out = {};
			for (let i = 0; i < keys.length; i++) out[keys[i]] = sharedUniforms[keys[i]];
			return out;
		};
		const makeMat = (name, vertexShader, fragmentShader, opts = {}) => {
			const uniforms = opts.uniformKeys ? pickUniforms(opts.uniformKeys) : sharedUniforms;
			const mat = new three.ShaderMaterial({
				name,
				vertexShader,
				fragmentShader,
				uniforms,
				transparent: opts.transparent !== void 0 ? opts.transparent : true,
				depthWrite: opts.depthWrite !== void 0 ? opts.depthWrite : false,
				depthTest: opts.depthTest !== void 0 ? opts.depthTest : true,
				blending: opts.blending !== void 0 ? opts.blending : three.NormalBlending,
				blendEquation: opts.blendEquation !== void 0 ? opts.blendEquation : three.AddEquation,
				blendSrc: opts.blendSrc !== void 0 ? opts.blendSrc : three.SrcAlphaFactor,
				blendDst: opts.blendDst !== void 0 ? opts.blendDst : three.OneMinusSrcAlphaFactor,
				blendEquationAlpha: opts.blendEquationAlpha !== void 0 ? opts.blendEquationAlpha : three.AddEquation,
				blendSrcAlpha: opts.blendSrcAlpha !== void 0 ? opts.blendSrcAlpha : three.SrcAlphaFactor,
				blendDstAlpha: opts.blendDstAlpha !== void 0 ? opts.blendDstAlpha : three.OneMinusSrcAlphaFactor,
				side: opts.side !== void 0 ? opts.side : three.DoubleSide,
				toneMapped: false
			});
			disposableMats.push(mat);
			return mat;
		};
		const buildForQuality = (quality) => {
			const oldGeo = geoEntry;
			const oldMats = disposableMats;
			const oldShells = geoShells;
			const oldAnchorShells = anchorGeoShells;
			disposableMats = [];
			geoShells = [];
			anchorGeoShells = [];
			geoEntry = acquireGeoBundle(effectSeed, quality);
			activeProfile = geoEntry.profile;
			const g = geoEntry.geos;
			sheathVortexRanges = g.plasmaSheathAndVortex.userData.ranges;
			shockConeRanges = g.shockCones.userData.ranges;
			lightningRanges = g.realLightningMega.userData.ranges;
			root.clear();
			muzzleAnchor.clear();
			dartAnchor.clear();
			impactSurfaceAnchor.clear();
			root.add(muzzleAnchor, dartAnchor, impactSurfaceAnchor);
			const addLayer = (key, parent, geo, mat, order) => {
				const mesh = new three.Mesh(geo, mat);
				mesh.name = key;
				mesh.renderOrder = order;
				mesh.frustumCulled = frustumCulled;
				parent.add(mesh);
				layerRegistry[key] = mesh;
				if (!(key in userLayerVisibility)) userLayerVisibility[key] = true;
				return mesh;
			};
			const registerVirtualKey = (key, mesh) => {
				layerRegistry[key] = mesh;
				if (!(key in userLayerVisibility)) userLayerVisibility[key] = true;
			};
			const castShell = createDrawRangeShell(g.castAccelerator);
			anchorGeoShells.push(castShell);
			castMesh = addLayer("railgunCaliperStages", muzzleAnchor, castShell, makeMat("castaccel", CAST_ACCEL_VERT, CAST_ACCEL_FRAG, {
				blending: three.AdditiveBlending,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uChargeFrac",
					"uLaunchAge",
					"uStopFade",
					"uArcChaos",
					"uFlickerRate",
					"uIntensity",
					"uGlowIntensity",
					"uNoiseTex",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorDeep",
					"uColorAccent"
				]
			}), 4);
			const dartShell = createDrawRangeShell(g.dartSolidAssembly);
			anchorGeoShells.push(dartShell);
			dartMesh = addLayer("railgunCoreBolt", dartAnchor, dartShell, makeMat("dartsolid", DART_SOLID_VERT, DART_SOLID_FRAG, {
				transparent: false,
				depthWrite: true,
				blending: three.NoBlending,
				side: three.FrontSide,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uChargeFrac",
					"uDartVisible",
					"uStopFade",
					"uArcChaos",
					"uFlickerRate",
					"uDartLayerMask",
					"uIntensity",
					"uGlowIntensity",
					"uNoiseTex",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorDeep",
					"uColorAccent"
				]
			}), 1);
			registerVirtualKey("orbitingCapacitorNodes", dartMesh);
			registerVirtualKey("plasmaDischargeFins", dartMesh);
			sheathVortexShell = createDrawRangeShell(g.plasmaSheathAndVortex);
			geoShells.push(sheathVortexShell);
			sheathVortexMesh = addLayer("plasmaCoronaSheath", root, sheathVortexShell, makeMat("sheathvortex", SHEATH_VORTEX_VERT, SHEATH_VORTEX_FRAG, {
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uFlickerRate",
					"uChargeFrac",
					"uLaunchAge",
					"uDartVisible",
					"uImpactAge",
					"uImpactDur",
					"uImpactScale",
					"uImpactMode",
					"uStopFade",
					"uMuzzleOrigin",
					"uMuzzleBasis",
					"uDartOrigin",
					"uDartBasis",
					"uImpactOrigin",
					"uImpactBasis",
					"uSheathCoreMask",
					"uIntensity",
					"uGlowIntensity",
					"uNoiseTex",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorDeep",
					"uColorAccent"
				]
			}), 6);
			registerVirtualKey("forgeWeldingCollar", sheathVortexMesh);
			registerVirtualKey("empPlasmaVortex", sheathVortexMesh);
			const impactSurfaceShell = createDrawRangeShell(g.impactSurface);
			anchorGeoShells.push(impactSurfaceShell);
			impactSurfaceMesh = addLayer("impactSurfaceRupture", impactSurfaceAnchor, impactSurfaceShell, makeMat("surfacerupture", SURFACE_RUPTURE_VERT, SURFACE_RUPTURE_FRAG, {
				blending: three.NormalBlending,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uImpactAge",
					"uImpactDur",
					"uImpactScale",
					"uIntensity",
					"uGlowIntensity",
					"uFlickerRate",
					"uNoiseTex",
					"uGroundTex",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorDeep",
					"uColorAccent"
				]
			}), 3);
			vaporShell = createInstancedShell(g.ozoneVapor);
			geoShells.push(vaporShell);
			vaporMesh = addLayer("ozoneStormSmoke", root, vaporShell, makeMat("ozonevapor", OZONE_VAPOR_VERT, OZONE_VAPOR_FRAG, {
				blending: three.NormalBlending,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uFlightAge",
					"uFlightEndAge",
					"uImpactAge",
					"uImpactDur",
					"uImpactScale",
					"uImpactMode",
					"uTrailSpeed",
					"uTrailPts",
					"uTrailLen",
					"uImpactOrigin",
					"uImpactBasis",
					"uTrailIntensity",
					"uVaporMask",
					"uIntensity",
					"uFlickerRate",
					"uNoiseTex",
					"uColorPrimary",
					"uColorMid",
					"uColorDeep",
					"uColorAccent"
				]
			}), 5);
			sparkShell = createInstancedShell(g.ballisticSparks);
			geoShells.push(sparkShell);
			sparkMesh = addLayer("ballisticElectricSparks", root, sparkShell, makeMat("sparks3d", BALLISTIC_SPARK_VERT, BALLISTIC_SPARK_FRAG, {
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.FrontSide,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uChargeTime",
					"uChargeDur",
					"uLaunchAge",
					"uFlightAge",
					"uFlightEndAge",
					"uImpactAge",
					"uImpactDur",
					"uImpactScale",
					"uImpactMode",
					"uTrailSpeed",
					"uTrailPts",
					"uTrailLen",
					"uMuzzleOrigin",
					"uMuzzleBasis",
					"uImpactOrigin",
					"uImpactBasis",
					"uDensity",
					"uSparkMask",
					"uIntensity",
					"uFlickerRate",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorAccent"
				]
			}), 11);
			shockConeShell = createDrawRangeShell(g.shockCones);
			geoShells.push(shockConeShell);
			shockConeMesh = addLayer("launchRailBlastRings", root, shockConeShell, makeMat("shockcones", SHOCK_CONE_VERT, SHOCK_CONE_FRAG, {
				blending: three.NormalBlending,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uLaunchAge",
					"uFlightAge",
					"uDartVisible",
					"uStopFade",
					"uMuzzleOrigin",
					"uMuzzleBasis",
					"uDartOrigin",
					"uDartBasis",
					"uArcChaos",
					"uFlickerRate",
					"uShockConeMask",
					"uIntensity",
					"uGlowIntensity",
					"uNoiseTex",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorAccent"
				]
			}), 7);
			registerVirtualKey("machIonBowCone", shockConeMesh);
			const premulOpts = {
				transparent: true,
				depthWrite: false,
				blending: three.CustomBlending,
				blendEquation: three.AddEquation,
				blendSrc: three.OneFactor,
				blendDst: three.OneMinusSrcAlphaFactor,
				blendEquationAlpha: three.AddEquation,
				blendSrcAlpha: three.OneFactor,
				blendDstAlpha: three.OneMinusSrcAlphaFactor,
				side: three.DoubleSide
			};
			lightningFlightShell = createDrawRangeShell(g.realLightningMega);
			geoShells.push(lightningFlightShell);
			lightningFlightMesh = addLayer("chargeSnapArcs", root, lightningFlightShell, makeMat("lightningflight", REAL_LIGHTNING_FLIGHT_VERT, REAL_LIGHTNING_FRAG, {
				...premulOpts,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uChargeFrac",
					"uLaunchAge",
					"uFlightAge",
					"uFlightEndAge",
					"uDartVisible",
					"uStopFade",
					"uTrailFade",
					"uTrailSpeed",
					"uTrailPts",
					"uTrailLen",
					"uArcChaos",
					"uFlickerRate",
					"uTrailIntensity",
					"uMuzzleOrigin",
					"uMuzzleBasis",
					"uDartOrigin",
					"uDartBasis",
					"uLightningMaskA",
					"uLightningMaskB",
					"uImpactMode",
					"uIntensity",
					"uGlowIntensity",
					"uNoiseTex",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorAccent"
				]
			}), 9);
			registerVirtualKey("chargeSpiralWhips", lightningFlightMesh);
			registerVirtualKey("dartBodyLightning", lightningFlightMesh);
			registerVirtualKey("airborneCrownArcs", lightningFlightMesh);
			registerVirtualKey("helicalPlasmaStreams", lightningFlightMesh);
			registerVirtualKey("wakeForkedLightning", lightningFlightMesh);
			registerVirtualKey("hypersonicShockArcs", lightningFlightMesh);
			lightningImpactShell = createDrawRangeShell(g.realLightningMega);
			geoShells.push(lightningImpactShell);
			lightningImpactMesh = addLayer("orbitalSkyThunderbolts", root, lightningImpactShell, makeMat("lightningimpact", REAL_LIGHTNING_IMPACT_VERT, REAL_LIGHTNING_FRAG, {
				...premulOpts,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uImpactAge",
					"uImpactDur",
					"uSkyBoltHeight",
					"uArcChaos",
					"uFlickerRate",
					"uImpactScale",
					"uImpactMode",
					"uImpactHitHeight",
					"uImpactOrigin",
					"uImpactBasis",
					"uLightningMaskB",
					"uLightningMaskC",
					"uIntensity",
					"uGlowIntensity",
					"uNoiseTex",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorAccent"
				]
			}), 10);
			registerVirtualKey("impactNeedleBurst", lightningImpactMesh);
			registerVirtualKey("empShockTendrils", lightningImpactMesh);
			registerVirtualKey("stormForkedCage", lightningImpactMesh);
			billboardShell = createInstancedShell(g.additiveBillboards);
			geoShells.push(billboardShell);
			billboardMesh = addLayer("chargeIgnitionFlash", root, billboardShell, makeMat("billboards", BILLBOARD_VERT, BILLBOARD_FRAG, {
				blending: three.AdditiveBlending,
				uniformKeys: [
					"uVisualTime",
					"uSeedOffset",
					"uChargeTime",
					"uChargeDur",
					"uChargeFrac",
					"uLaunchAge",
					"uFlightAge",
					"uFlightEndAge",
					"uDartVisible",
					"uImpactAge",
					"uImpactDur",
					"uStopFade",
					"uTrailSpeed",
					"uTrailPts",
					"uTrailLen",
					"uSkyBoltHeight",
					"uImpactScale",
					"uImpactMode",
					"uImpactHitHeight",
					"uMuzzleOrigin",
					"uMuzzleBasis",
					"uDartOrigin",
					"uDartBasis",
					"uImpactOrigin",
					"uImpactBasis",
					"uDensity",
					"uGlowIntensity",
					"uFlickerRate",
					"uBillboardMask",
					"uIntensity",
					"uColorCore",
					"uColorPrimary",
					"uColorMid",
					"uColorAccent"
				]
			}), 14);
			registerVirtualKey("impactStarburstCore", billboardMesh);
			registerVirtualKey("ionSparkDust", billboardMesh);
			for (const s of oldShells) disposeGeoShell(s);
			for (const s of oldAnchorShells) disposeGeoShell(s);
			for (const m of oldMats) m.dispose();
			if (oldGeo) releaseGeoBundle(oldGeo, retainSharedCache);
		};
		buildForQuality(settings.quality);
		let disposed = false;
		let timelineVersion = 0;
		let motionMode = "aim";
		const trajOrigin = new three.Vector3(DEFAULT_ORIGIN[0], DEFAULT_ORIGIN[1], DEFAULT_ORIGIN[2]);
		const trajTarget = new three.Vector3(DEFAULT_TARGET[0], DEFAULT_TARGET[1], DEFAULT_TARGET[2]);
		const trajDir = new three.Vector3(1, 0, 0);
		const trajCurveCtrl = new three.Vector3();
		let trajHasCurve = false;
		let trajTravelDist = DEFAULT_TRAVEL_DIST;
		let trajFlightDur = DEFAULT_FLIGHT_DUR;
		let trajGroundY = 0;
		let trajAutoHit = true;
		let trajMissStopFlightDur = .55;
		const muzzlePos = new three.Vector3().copy(trajOrigin);
		const muzzleQuat = new three.Quaternion();
		const dartPos = new three.Vector3().copy(trajOrigin);
		const dartDir = new three.Vector3(1, 0, 0);
		const dartQuat = new three.Quaternion();
		const impactPos = new three.Vector3(DEFAULT_TARGET[0], 0, DEFAULT_TARGET[2]);
		const impactQuat = new three.Quaternion();
		let impactHitHeight = DEFAULT_ORIGIN[1];
		const freeDir = new three.Vector3(1, 0, 0);
		let freeSpeed = settings.travelSpeed;
		let phase = "charging";
		let elapsed = 0;
		let visualTime = 0;
		let chargeTime = 0;
		let launchAge = -1;
		let flightAge = -1;
		let flightEndAge = -1;
		let impactAge = -1;
		let stopAge = -1;
		let stopDuration = .38;
		let stopFromCharge = false;
		let activeCallbacks = {
			onChargeStart: typeof userOptions.onChargeStart === "function" ? userOptions.onChargeStart : null,
			onLaunch: typeof userOptions.onLaunch === "function" ? userOptions.onLaunch : null,
			onImpact: typeof userOptions.onImpact === "function" ? userOptions.onImpact : null,
			onStop: typeof userOptions.onStop === "function" ? userOptions.onStop : null,
			onComplete: typeof userOptions.onComplete === "function" ? userOptions.onComplete : null
		};
		function setQuatFromForward(qOut, dirVec) {
			const horiz = Math.hypot(dirVec.x, dirVec.z);
			const yaw = horiz > 1e-4 ? Math.atan2(-dirVec.z, dirVec.x) : 0;
			const pitch = Math.atan2(dirVec.y, Math.max(1e-4, horiz));
			_e0.set(0, yaw, pitch, "YXZ");
			qOut.setFromEuler(_e0);
			return qOut;
		}
		function rebuildTrajectoryMath() {
			const s = Math.max(.05, settings.size);
			const tip = PLASMA_DART_TIP_OFFSET * s;
			const spd = Math.max(.5, settings.travelSpeed);
			if (!trajHasCurve) {
				trajDir.subVectors(trajTarget, trajOrigin);
				const fullDist = trajDir.length();
				if (fullDist > 1e-4) trajDir.divideScalar(fullDist);
				else trajDir.set(1, 0, 0);
				trajTravelDist = Math.max(.001, fullDist - tip);
				trajFlightDur = Math.abs(fullDist - (DEFAULT_TARGET[0] - DEFAULT_ORIGIN[0])) < 1e-4 ? DEFAULT_TRAVEL_DIST / spd : trajTravelDist / spd;
			} else {
				_v0.subVectors(trajTarget, trajCurveCtrl);
				if (_v0.lengthSq() > 1e-6) _v0.normalize();
				else _v0.set(1, 0, 0);
				_v1.copy(trajTarget).addScaledVector(_v0, -tip);
				let acc = 0;
				for (let i = 0; i <= ARC_LUT_N; i++) {
					const u = i / ARC_LUT_N;
					const om = 1 - u;
					const px = om * om * trajOrigin.x + 2 * om * u * trajCurveCtrl.x + u * u * _v1.x;
					const py = om * om * trajOrigin.y + 2 * om * u * trajCurveCtrl.y + u * u * _v1.y;
					const pz = om * om * trajOrigin.z + 2 * om * u * trajCurveCtrl.z + u * u * _v1.z;
					arcX[i] = px;
					arcY[i] = py;
					arcZ[i] = pz;
					if (i > 0) acc += Math.hypot(px - arcX[i - 1], py - arcY[i - 1], pz - arcZ[i - 1]);
					arcS[i] = acc;
				}
				trajTravelDist = Math.max(.001, acc);
				trajFlightDur = trajTravelDist / spd;
				trajDir.set(arcX[1] - arcX[0], arcY[1] - arcY[0], arcZ[1] - arcZ[0]);
				if (trajDir.lengthSq() > 1e-8) trajDir.normalize();
				else trajDir.set(1, 0, 0);
			}
			const cDur = Math.max(0, settings.chargeDuration);
			const iDur = Math.max(.25, settings.impactDuration);
			effect.duration = trajAutoHit ? cDur + trajFlightDur + iDur : cDur + trajMissStopFlightDur + .42;
		}
		function evalAimAtDistance(dist, outPos, outDir) {
			if (!trajHasCurve) {
				outPos.copy(trajOrigin).addScaledVector(trajDir, dist);
				outDir.copy(trajDir);
				return;
			}
			if (dist <= 0) {
				outPos.set(arcX[0], arcY[0], arcZ[0]);
				outDir.set(arcX[1] - arcX[0], arcY[1] - arcY[0], arcZ[1] - arcZ[0]).normalize();
				return;
			}
			if (dist >= trajTravelDist) {
				outDir.set(arcX[ARC_LUT_N] - arcX[63], arcY[ARC_LUT_N] - arcY[63], arcZ[ARC_LUT_N] - arcZ[63]).normalize();
				outPos.set(arcX[ARC_LUT_N], arcY[ARC_LUT_N], arcZ[ARC_LUT_N]).addScaledVector(outDir, dist - trajTravelDist);
				return;
			}
			let lo = 0, hi = ARC_LUT_N;
			while (hi - lo > 1) {
				const mid = lo + hi >> 1;
				if (arcS[mid] <= dist) lo = mid;
				else hi = mid;
			}
			const segLen = Math.max(1e-6, arcS[hi] - arcS[lo]);
			const fr = (dist - arcS[lo]) / segLen;
			outPos.set(arcX[lo] + (arcX[hi] - arcX[lo]) * fr, arcY[lo] + (arcY[hi] - arcY[lo]) * fr, arcZ[lo] + (arcZ[hi] - arcZ[lo]) * fr);
			const iP = Math.max(0, lo - 1), iN = Math.min(ARC_LUT_N, hi + 1);
			outDir.set(arcX[iN] - arcX[iP], arcY[iN] - arcY[iP], arcZ[iN] - arcZ[iP]);
			if (outDir.lengthSq() > 1e-8) outDir.normalize();
			else outDir.copy(trajDir);
		}
		function evalFlightDistanceForAge(fAge) {
			const spd = Math.max(.5, settings.travelSpeed);
			if (settings.flightMode === "accelerate" && motionMode === "aim") {
				const f = fAge / Math.max(.001, trajFlightDur);
				return (f <= 1 ? .65 * f + .35 * f * f : 1 + (f - 1) * 1.35) * trajTravelDist;
			}
			return fAge * spd;
		}
		function resetTrailBuffer(posX, posY, posZ) {
			trailRawCount = 1;
			trailTotalDist = 0;
			trailLiveX = posX;
			trailLiveY = posY;
			trailLiveZ = posZ;
			trailHasLive = false;
			trailFrozen = false;
			activeTrailLen = 0;
			trailRawX[0] = posX;
			trailRawY[0] = posY;
			trailRawZ[0] = posZ;
			trailRawD[0] = 0;
			for (let i = 0; i < TRAIL_GPU_N; i++) {
				const o = i << 2;
				trailWorldData[o] = posX;
				trailWorldData[o + 1] = posY;
				trailWorldData[o + 2] = posZ;
				trailWorldData[o + 3] = 0;
			}
			trailDirty = true;
		}
		function pushTrailWorldPoint(px, py, pz) {
			if (trailFrozen) return;
			if (trailRawCount === 0) {
				resetTrailBuffer(px, py, pz);
				return;
			}
			trailLiveX = px;
			trailLiveY = py;
			trailLiveZ = pz;
			trailHasLive = true;
			const lastIdx = trailRawCount - 1;
			const dx = px - trailRawX[lastIdx];
			const dy = py - trailRawY[lastIdx];
			const dz = pz - trailRawZ[lastIdx];
			const step = Math.hypot(dx, dy, dz);
			if (step < .04) return;
			trailTotalDist += step;
			trailHasLive = false;
			if (trailRawCount < TRAIL_RAW_CAP) {
				const idx = trailRawCount++;
				trailRawX[idx] = px;
				trailRawY[idx] = py;
				trailRawZ[idx] = pz;
				trailRawD[idx] = trailTotalDist;
			} else {
				trailRawX.copyWithin(0, 1);
				trailRawY.copyWithin(0, 1);
				trailRawZ.copyWithin(0, 1);
				trailRawD.copyWithin(0, 1);
				const idx = 63;
				trailRawX[idx] = px;
				trailRawY[idx] = py;
				trailRawZ[idx] = pz;
				trailRawD[idx] = trailTotalDist;
			}
		}
		function resampleRawTrailToGpu() {
			const s = Math.max(.05, settings.size);
			if (trailRawCount === 0) {
				activeTrailLen = 0;
				for (let i = 0; i < TRAIL_GPU_N; i++) {
					const o = i << 2;
					trailWorldData[o] = dartPos.x;
					trailWorldData[o + 1] = dartPos.y;
					trailWorldData[o + 2] = dartPos.z;
					trailWorldData[o + 3] = 0;
				}
				trailDirty = true;
				return;
			}
			const lastIdx = trailRawCount - 1;
			const extra = trailHasLive ? Math.hypot(trailLiveX - trailRawX[lastIdx], trailLiveY - trailRawY[lastIdx], trailLiveZ - trailRawZ[lastIdx]) : 0;
			const totalAvail = trailRawD[lastIdx] - trailRawD[0] + extra;
			if (totalAvail < .01) {
				activeTrailLen = 0;
				const hx = trailHasLive ? trailLiveX : trailRawX[lastIdx];
				const hy = trailHasLive ? trailLiveY : trailRawY[lastIdx];
				const hz = trailHasLive ? trailLiveZ : trailRawZ[lastIdx];
				for (let i = 0; i < TRAIL_GPU_N; i++) {
					const o = i << 2;
					trailWorldData[o] = hx;
					trailWorldData[o + 1] = hy;
					trailWorldData[o + 2] = hz;
					trailWorldData[o + 3] = 0;
				}
				trailDirty = true;
				return;
			}
			const maxLen = Math.min(totalAvail, 6.2 * s);
			activeTrailLen = maxLen;
			const lastRawD = trailRawD[lastIdx];
			const headD = lastRawD + extra;
			let cursor = lastIdx;
			const invN = 1 / 15;
			for (let i = 0; i < TRAIL_GPU_N; i++) {
				const f = i * invN;
				const targetD = headD - f * maxLen;
				const o = i << 2;
				if (extra > 1e-6 && targetD >= lastRawD) {
					const fr = clamp01((targetD - lastRawD) / extra);
					trailWorldData[o] = trailRawX[lastIdx] + (trailLiveX - trailRawX[lastIdx]) * fr;
					trailWorldData[o + 1] = trailRawY[lastIdx] + (trailLiveY - trailRawY[lastIdx]) * fr;
					trailWorldData[o + 2] = trailRawZ[lastIdx] + (trailLiveZ - trailRawZ[lastIdx]) * fr;
					trailWorldData[o + 3] = f * maxLen;
				} else if (trailRawCount < 2) {
					trailWorldData[o] = trailRawX[0];
					trailWorldData[o + 1] = trailRawY[0];
					trailWorldData[o + 2] = trailRawZ[0];
					trailWorldData[o + 3] = f * maxLen;
				} else {
					while (cursor > 1 && trailRawD[cursor - 1] > targetD) cursor--;
					const i0 = cursor - 1, i1 = cursor;
					const segD = Math.max(1e-6, trailRawD[i1] - trailRawD[i0]);
					const fr = clamp01((targetD - trailRawD[i0]) / segD);
					trailWorldData[o] = trailRawX[i0] + (trailRawX[i1] - trailRawX[i0]) * fr;
					trailWorldData[o + 1] = trailRawY[i0] + (trailRawY[i1] - trailRawY[i0]) * fr;
					trailWorldData[o + 2] = trailRawZ[i0] + (trailRawZ[i1] - trailRawZ[i0]) * fr;
					trailWorldData[o + 3] = f * maxLen;
				}
			}
			trailDirty = true;
		}
		function populateAnalyticalAimTrail(headDist, snapToTarget = false) {
			const s = Math.max(.05, settings.size);
			const tailOffset = .72 * s;
			const tipReach = PLASMA_DART_TIP_OFFSET * s;
			const maxLen = Math.min(Math.max(0, headDist + (snapToTarget ? tipReach : 0)), 6.2 * s);
			activeTrailLen = maxLen;
			const invN = 1 / 15;
			const spanD = Math.min(headDist, maxLen);
			for (let i = 0; i < TRAIL_GPU_N; i++) {
				const f = i * invN;
				evalAimAtDistance(Math.max(0, headDist - f * spanD), _v4, _v5);
				if (snapToTarget) {
					const headPull = Math.pow(1 - f, 2.2);
					const shift = tipReach * headPull - tailOffset * (1 - headPull) * (1 - f * .45);
					_v4.addScaledVector(_v5, shift);
				} else _v4.addScaledVector(_v5, -tailOffset * (1 - f * .45));
				const o = i << 2;
				trailWorldData[o] = _v4.x;
				trailWorldData[o + 1] = _v4.y;
				trailWorldData[o + 2] = _v4.z;
				trailWorldData[o + 3] = f * maxLen;
			}
			trailDirty = true;
		}
		function computeImpactOrientation(mode, hitRefQuat, outQuat) {
			if (mode === "normal") outQuat.setFromUnitVectors(Y_AXIS, customImpactNormal);
			else {
				_e0.setFromQuaternion(hitRefQuat, "YXZ");
				_e0.set(0, _e0.y, 0, "YXZ");
				outQuat.setFromEuler(_e0);
			}
			return outQuat;
		}
		function configureDefaultAimImpactPose() {
			const mode = resolveImpactSurface(settings.impactSurface);
			const s = Math.max(.05, settings.size);
			evalAimAtDistance(trajTravelDist, _v2, _v3);
			setQuatFromForward(_q2, _v3);
			computeImpactOrientation(mode, _q2, impactQuat);
			if (mode === "ground" && Number.isFinite(trajGroundY)) {
				impactPos.set(trajTarget.x, trajGroundY, trajTarget.z);
				impactHitHeight = Math.max(.24, (trajTarget.y - trajGroundY) / s);
			} else {
				impactPos.copy(trajTarget);
				impactHitHeight = mode === "air" ? 0 : mode === "normal" ? .18 : .24;
			}
		}
		function isLayerOn(k) {
			return allLayersVisible || userLayerVisibility[k] ? 1 : 0;
		}
		function syncAnchorsAndUniforms() {
			const s = Math.max(.05, settings.size);
			const invS = 1 / s;
			const mode = resolveImpactSurface(settings.impactSurface);
			const modeIdx = mode === "air" ? 2 : mode === "normal" ? 1 : 0;
			axisWrapper.rotation.set(0, settings.forwardAxis === "+z" ? -Math.PI * .5 : 0, 0);
			root.scale.setScalar(s);
			muzzleAnchor.position.copy(muzzlePos).multiplyScalar(invS);
			muzzleAnchor.quaternion.copy(muzzleQuat);
			dartAnchor.position.copy(dartPos).multiplyScalar(invS);
			dartAnchor.quaternion.copy(dartQuat);
			impactSurfaceAnchor.position.copy(impactPos).multiplyScalar(invS);
			impactSurfaceAnchor.quaternion.copy(impactQuat);
			sharedUniforms.uMuzzleOrigin.value.copy(muzzleAnchor.position);
			if (muzzleQuat.x !== lastMuzzleQ[0] || muzzleQuat.y !== lastMuzzleQ[1] || muzzleQuat.z !== lastMuzzleQ[2] || muzzleQuat.w !== lastMuzzleQ[3]) {
				_m0.makeRotationFromQuaternion(muzzleQuat);
				sharedUniforms.uMuzzleBasis.value.setFromMatrix4(_m0);
				lastMuzzleQ[0] = muzzleQuat.x;
				lastMuzzleQ[1] = muzzleQuat.y;
				lastMuzzleQ[2] = muzzleQuat.z;
				lastMuzzleQ[3] = muzzleQuat.w;
			}
			sharedUniforms.uDartOrigin.value.copy(dartAnchor.position);
			if (dartQuat.x !== lastDartQ[0] || dartQuat.y !== lastDartQ[1] || dartQuat.z !== lastDartQ[2] || dartQuat.w !== lastDartQ[3]) {
				_m0.makeRotationFromQuaternion(dartQuat);
				sharedUniforms.uDartBasis.value.setFromMatrix4(_m0);
				lastDartQ[0] = dartQuat.x;
				lastDartQ[1] = dartQuat.y;
				lastDartQ[2] = dartQuat.z;
				lastDartQ[3] = dartQuat.w;
			}
			sharedUniforms.uImpactOrigin.value.copy(impactSurfaceAnchor.position);
			if (impactQuat.x !== lastImpactQ[0] || impactQuat.y !== lastImpactQ[1] || impactQuat.z !== lastImpactQ[2] || impactQuat.w !== lastImpactQ[3]) {
				_m0.makeRotationFromQuaternion(impactQuat);
				sharedUniforms.uImpactBasis.value.setFromMatrix4(_m0);
				lastImpactQ[0] = impactQuat.x;
				lastImpactQ[1] = impactQuat.y;
				lastImpactQ[2] = impactQuat.z;
				lastImpactQ[3] = impactQuat.w;
			}
			if (trailDirty || invS !== lastTrailInvS) {
				if (invS === 1) trailGpuData.set(trailWorldData);
				else for (let i = 0, len = 64; i < len; i++) trailGpuData[i] = trailWorldData[i] * invS;
				trailDirty = false;
				lastTrailInvS = invS;
			}
			const cDur = Math.max(0, settings.chargeDuration);
			const cFrac = cDur <= .001 ? 1 : clamp01(chargeTime / cDur);
			const stopFade = stopAge < 0 ? 1 : clamp01(1 - stopAge / Math.max(.05, stopDuration));
			let trailFade = 0;
			if (flightAge >= 0) {
				if (flightEndAge < 0) trailFade = 1;
				else if (phase === "stopping") trailFade = stopFade;
				else trailFade = Math.pow(clamp01(1 - (flightAge - flightEndAge) / .21), 1.35);
			}
			const dartVis = phase === "charging" && cFrac >= .14 || phase === "flying" || phase === "stopping" && stopFade > .01 && (!stopFromCharge || cFrac >= .14);
			sharedUniforms.uVisualTime.value = visualTime;
			sharedUniforms.uSeedOffset.value = variationSeed % 1e3 * .137;
			sharedUniforms.uChargeTime.value = chargeTime;
			sharedUniforms.uChargeDur.value = cDur;
			sharedUniforms.uChargeFrac.value = cFrac;
			sharedUniforms.uLaunchAge.value = launchAge;
			sharedUniforms.uFlightAge.value = flightAge;
			sharedUniforms.uFlightEndAge.value = flightEndAge;
			sharedUniforms.uDartVisible.value = dartVis ? 1 : 0;
			sharedUniforms.uImpactAge.value = impactAge;
			sharedUniforms.uImpactDur.value = Math.max(.25, settings.impactDuration);
			sharedUniforms.uStopFade.value = stopFade;
			sharedUniforms.uTrailFade.value = trailFade;
			sharedUniforms.uTrailLen.value = activeTrailLen * invS;
			sharedUniforms.uTrailSpeed.value = Math.max(.5, motionMode === "free" ? freeSpeed : settings.travelSpeed) * invS;
			sharedUniforms.uSkyBoltHeight.value = Math.max(0, settings.skyBoltHeight);
			sharedUniforms.uImpactMode.value = modeIdx;
			sharedUniforms.uImpactHitHeight.value = impactHitHeight;
			const isAlive = !disposed && phase !== "finished";
			group.visible = isAlive;
			if (!isAlive) return;
			const durScale = Math.max(.35, settings.impactDuration / 1.65);
			const muzzleActive = cDur > .001 && (phase === "charging" || launchAge >= 0 && launchAge < .21 || phase === "stopping" && stopFromCharge && stopFade > .01);
			castMesh.visible = isLayerOn("railgunCaliperStages") > 0 && muzzleActive;
			const d0 = isLayerOn("railgunCoreBolt"), d1 = isLayerOn("orbitingCapacitorNodes"), d2 = isLayerOn("plasmaDischargeFins");
			sharedUniforms.uDartLayerMask.value.set(d0, d1, d2);
			dartMesh.visible = d0 + d1 + d2 > 0 && dartVis;
			const sheathOn = isLayerOn("plasmaCoronaSheath") > 0 && dartVis && cFrac >= .65;
			const forgeOn = isLayerOn("forgeWeldingCollar") > 0 && muzzleActive && cFrac >= .12 && (launchAge < 0 || launchAge < .08);
			const vortexOn = isLayerOn("empPlasmaVortex") > 0 && impactAge >= 0 && impactAge < 1.05 * durScale;
			sharedUniforms.uSheathCoreMask.value.set(sheathOn ? 1 : 0, vortexOn ? 1 : 0, forgeOn ? 1 : 0);
			let svMin = Infinity, svMax = 0;
			if (sheathOn) {
				const r = sheathVortexRanges.sheath;
				if (r.start < svMin) svMin = r.start;
				if (r.start + r.count > svMax) svMax = r.start + r.count;
			}
			if (forgeOn) {
				const r = sheathVortexRanges.forgeCollar;
				if (r.start < svMin) svMin = r.start;
				if (r.start + r.count > svMax) svMax = r.start + r.count;
			}
			if (vortexOn) {
				const r = sheathVortexRanges.empVortex;
				if (r.start < svMin) svMin = r.start;
				if (r.start + r.count > svMax) svMax = r.start + r.count;
			}
			if (svMax > svMin) {
				sheathVortexMesh.visible = true;
				sheathVortexShell.setDrawRange(svMin, svMax - svMin);
			} else sheathVortexMesh.visible = false;
			impactSurfaceMesh.visible = mode !== "air" && isLayerOn("impactSurfaceRupture") > 0 && impactAge >= 0 && impactAge < settings.impactDuration;
			const vaporFlightAlive = flightAge > .005 && activeTrailLen > .12 && (flightEndAge < 0 || flightAge - flightEndAge < .58);
			const vaporImpactAlive = impactAge >= 0 && impactAge < 1.48 * durScale;
			const vaporOn = isLayerOn("ozoneStormSmoke") > 0 && (vaporFlightAlive || vaporImpactAlive);
			sharedUniforms.uVaporMask.value = vaporOn ? 1 : 0;
			vaporMesh.visible = vaporOn;
			if (vaporOn && vaporShell.userData.phaseCounts) vaporShell.instanceCount = vaporFlightAlive ? vaporShell.userData.phaseCounts.all : vaporShell.userData.phaseCounts.impactOnly;
			const sparkChargeAlive = chargeTime >= 0 && cDur > .01 && (launchAge < 0 || launchAge < .45);
			const sparkLaunchAlive = launchAge >= 0 && launchAge < .48;
			const sparkFlightAlive = flightAge > .005 && (flightEndAge < 0 || flightAge - flightEndAge < .48);
			const sparkImpactAlive = impactAge >= 0 && impactAge < 1.05 * durScale;
			const sparkOn = isLayerOn("ballisticElectricSparks") > 0 && settings.density > .02 && (sparkChargeAlive || sparkLaunchAlive || sparkFlightAlive || sparkImpactAlive);
			sharedUniforms.uSparkMask.value = sparkOn ? 1 : 0;
			sparkMesh.visible = sparkOn;
			if (sparkOn && sparkShell.userData.phaseCounts) {
				const pc = sparkShell.userData.phaseCounts;
				sparkShell.instanceCount = sparkChargeAlive || sparkLaunchAlive ? pc.all : sparkFlightAlive ? pc.impactFlight : pc.impactOnly;
			}
			const sc0 = isLayerOn("launchRailBlastRings") > 0 && launchAge >= 0 && launchAge < .3;
			const sc1 = isLayerOn("machIonBowCone") > 0 && dartVis && flightAge >= 0;
			sharedUniforms.uShockConeMask.value.set(sc0 ? 1 : 0, sc1 ? 1 : 0);
			let scMin = Infinity, scMax = 0;
			if (sc0) {
				const r = shockConeRanges.launchRings;
				if (r.start < scMin) scMin = r.start;
				if (r.start + r.count > scMax) scMax = r.start + r.count;
			}
			if (sc1) {
				const r = shockConeRanges.machCone;
				if (r.start < scMin) scMin = r.start;
				if (r.start + r.count > scMax) scMax = r.start + r.count;
			}
			if (scMax > scMin) {
				shockConeMesh.visible = true;
				shockConeShell.setDrawRange(scMin, scMax - scMin);
			} else shockConeMesh.visible = false;
			const l0 = isLayerOn("chargeSnapArcs") > 0 && muzzleActive && (launchAge < 0 || launchAge < .15);
			const l1 = isLayerOn("chargeSpiralWhips") > 0 && muzzleActive && cFrac >= .38 && (launchAge < 0 || launchAge < .1);
			const l2 = isLayerOn("dartBodyLightning") > 0 && dartVis && cFrac >= .4;
			const l3 = isLayerOn("airborneCrownArcs") > 0 && dartVis && flightAge >= 0;
			const l4 = isLayerOn("helicalPlasmaStreams") > 0 && flightAge > .002 && trailFade > .004 && activeTrailLen > .08 && settings.trailIntensity > .01;
			const l5 = isLayerOn("wakeForkedLightning") > 0 && flightAge > .002 && trailFade > .004 && activeTrailLen > .08 && settings.trailIntensity > .01;
			const l6 = isLayerOn("hypersonicShockArcs") > 0 && flightAge > .01 && activeTrailLen > .25 && (flightEndAge < 0 || flightAge - flightEndAge < .25) && settings.trailIntensity > .01;
			const l7 = isLayerOn("orbitalSkyThunderbolts") > 0 && impactAge >= 0 && impactAge < .94 * durScale && settings.skyBoltHeight > .15;
			const l8 = isLayerOn("impactNeedleBurst") > 0 && impactAge >= 0 && impactAge < .24 * durScale;
			const l9 = isLayerOn("empShockTendrils") > 0 && impactAge >= 0 && impactAge < .88 * durScale;
			const l10 = isLayerOn("stormForkedCage") > 0 && impactAge >= 0 && impactAge < 1.62 * durScale;
			sharedUniforms.uLightningMaskA.value.set(l0 ? 1 : 0, l1 ? 1 : 0, l2 ? 1 : 0, l3 ? 1 : 0);
			sharedUniforms.uLightningMaskB.value.set(l4 ? 1 : 0, l5 ? 1 : 0, l6 ? 1 : 0, l7 ? 1 : 0);
			sharedUniforms.uLightningMaskC.value.set(l8 ? 1 : 0, l9 ? 1 : 0, l10 ? 1 : 0);
			let fMin = Infinity, fMax = 0;
			if (l0) {
				const r = lightningRanges.chargeSnapArcs;
				if (r.start < fMin) fMin = r.start;
				if (r.start + r.count > fMax) fMax = r.start + r.count;
			}
			if (l1) {
				const r = lightningRanges.chargeSpiralWhips;
				if (r.start < fMin) fMin = r.start;
				if (r.start + r.count > fMax) fMax = r.start + r.count;
			}
			if (l2) {
				const r = lightningRanges.dartBodyLightning;
				if (r.start < fMin) fMin = r.start;
				if (r.start + r.count > fMax) fMax = r.start + r.count;
			}
			if (l3) {
				const r = lightningRanges.airborneCrownArcs;
				if (r.start < fMin) fMin = r.start;
				if (r.start + r.count > fMax) fMax = r.start + r.count;
			}
			if (l4) {
				const r = lightningRanges.helicalPlasmaStreams;
				if (r.start < fMin) fMin = r.start;
				if (r.start + r.count > fMax) fMax = r.start + r.count;
			}
			if (l5) {
				const r = lightningRanges.wakeForkedLightning;
				if (r.start < fMin) fMin = r.start;
				if (r.start + r.count > fMax) fMax = r.start + r.count;
			}
			if (l6) {
				const r = lightningRanges.hypersonicShockArcs;
				if (r.start < fMin) fMin = r.start;
				if (r.start + r.count > fMax) fMax = r.start + r.count;
			}
			if (fMax > fMin) {
				lightningFlightMesh.visible = true;
				lightningFlightShell.setDrawRange(fMin, fMax - fMin);
			} else lightningFlightMesh.visible = false;
			let iMin = Infinity, iMax = 0;
			if (l7) {
				const r = lightningRanges.orbitalSkyThunderbolts;
				if (r.start < iMin) iMin = r.start;
				if (r.start + r.count > iMax) iMax = r.start + r.count;
			}
			if (l8) {
				const r = lightningRanges.impactNeedleBurst;
				if (r.start < iMin) iMin = r.start;
				if (r.start + r.count > iMax) iMax = r.start + r.count;
			}
			if (l9) {
				const r = lightningRanges.empShockTendrils;
				if (r.start < iMin) iMin = r.start;
				if (r.start + r.count > iMax) iMax = r.start + r.count;
			}
			if (l10) {
				const r = lightningRanges.stormForkedCage;
				if (r.start < iMin) iMin = r.start;
				if (r.start + r.count > iMax) iMax = r.start + r.count;
			}
			if (iMax > iMin) {
				lightningImpactMesh.visible = true;
				lightningImpactShell.setDrawRange(iMin, iMax - iMin);
			} else lightningImpactMesh.visible = false;
			const b0 = isLayerOn("chargeIgnitionFlash") > 0 && (muzzleActive || launchAge >= 0 && launchAge < .24);
			const b1 = isLayerOn("impactStarburstCore") > 0 && (dartVis && flightAge >= 0 || impactAge >= 0 && impactAge < 1.05 * durScale);
			const b2 = isLayerOn("ionSparkDust") > 0 && settings.density > .02;
			sharedUniforms.uBillboardMask.value.set(b0 ? 1 : 0, b1 ? 1 : 0, b2 ? 1 : 0);
			billboardMesh.visible = b0 || b1 || b2;
			if (billboardMesh.visible && billboardShell.userData.phaseCounts) {
				const pc = billboardShell.userData.phaseCounts;
				const chargeDustAlive = cDur > .01 && (launchAge < 0 || launchAge < .62);
				const flightDustAlive = flightAge > .005 && (flightEndAge < 0 || flightAge - flightEndAge < .58);
				billboardShell.instanceCount = chargeDustAlive ? pc.all : flightDustAlive ? pc.impactFlight : pc.impactOnly;
			}
			if (frustumCulled) {
				const focus = phase === "impact" ? impactSurfaceAnchor.position : phase === "charging" ? muzzleAnchor.position : dartAnchor.position;
				const rad = phase === "impact" ? Math.max(6.5, (settings.skyBoltHeight + 2.5) * settings.impactScale) : phase === "charging" ? 4.5 : 8.5;
				for (let i = 0; i < geoShells.length; i++) {
					geoShells[i].boundingSphere.center.copy(focus);
					geoShells[i].boundingSphere.radius = rad;
				}
			}
		}
		function enterFlyingPhase() {
			phase = "flying";
			launchAge = 0;
			flightAge = 0;
			flightEndAge = -1;
			muzzlePos.copy(dartPos);
			muzzleQuat.copy(dartQuat);
			const s = Math.max(.05, settings.size);
			_v0.copy(dartPos).addScaledVector(dartDir, -.72 * s);
			resetTrailBuffer(_v0.x, _v0.y, _v0.z);
			const ver = timelineVersion;
			if (activeCallbacks.onLaunch) activeCallbacks.onLaunch(effect);
			return timelineVersion === ver;
		}
		function applySettings() {
			sharedUniforms.uIntensity.value = settings.intensity;
			sharedUniforms.uArcChaos.value = settings.arcChaos;
			sharedUniforms.uFlickerRate.value = settings.flickerRate;
			sharedUniforms.uTrailIntensity.value = settings.trailIntensity;
			sharedUniforms.uImpactScale.value = settings.impactScale;
			sharedUniforms.uDensity.value = settings.density;
			sharedUniforms.uGlowIntensity.value = settings.glowIntensity;
			sharedUniforms.uSkyBoltHeight.value = Math.max(0, settings.skyBoltHeight);
			sharedUniforms.uColorCore.value.set(settings.colorCore);
			sharedUniforms.uColorPrimary.value.set(settings.colorPrimary);
			sharedUniforms.uColorMid.value.set(settings.colorMid);
			sharedUniforms.uColorDeep.value.set(settings.colorDeep);
			sharedUniforms.uColorAccent.value.set(settings.colorAccent);
			if (motionMode === "aim") {
				rebuildTrajectoryMath();
				configureDefaultAimImpactPose();
			} else computeImpactOrientation(resolveImpactSurface(settings.impactSurface), dartQuat, impactQuat);
		}
		function refreshAllLayersVisible() {
			allLayersVisible = Object.values(userLayerVisibility).every(Boolean);
		}
		const libraryPhaseFor = (s) => s === "charging" ? "starting" : s === "flying" ? "active" : s === "impact" || s === "stopping" ? "ending" : "finished";
		const effect = {
			group,
			duration: PLASMA_DART_DURATION,
			lifecycle: Object.freeze({
				start: PLASMA_DART.start,
				end: PLASMA_DART.end,
				hitEnd: PLASMA_DART.end,
				stopFade: .42
			}),
			settings,
			get elapsed() {
				return elapsed;
			},
			get phase() {
				return libraryPhaseFor(phase);
			},
			get stage() {
				return phase;
			},
			get finished() {
				return phase === "finished";
			},
			get particleCount() {
				return Math.round(312 * settings.density);
			},
			get variationSeed() {
				return variationSeed;
			},
			getTipWorldPosition(out = new three.Vector3()) {
				const s = Math.max(.05, settings.size);
				out.copy(dartPos).addScaledVector(dartDir, PLASMA_DART_TIP_OFFSET * s);
				group.updateMatrixWorld(true);
				out.applyMatrix4(axisWrapper.matrixWorld);
				return out;
			},
			getLightIntensity() {
				if (phase === "finished") return 0;
				if (phase === "impact") {
					const dt = Math.max(0, impactAge);
					return clamp01((Math.exp(-dt * 20) + .65 * Math.exp(-Math.abs(dt - .09) * 34) + .45 * Math.exp(-Math.abs(dt - .21) * 28)) * .85 + Math.max(0, 1 - dt / Math.max(.25, settings.impactDuration)) * .35);
				}
				if (phase === "flying") return .55 + .15 * Math.sin(visualTime * 52);
				if (phase === "charging") {
					const cDur = Math.max(.01, settings.chargeDuration);
					return clamp01(.18 + .55 * (chargeTime / cDur));
				}
				const sf = sharedUniforms.uStopFade.value;
				const blink = Math.sin(visualTime * 135) > 1 - sf * 1.75 ? 1 : .06;
				return clamp01(sf * .72 * blink);
			},
			launch() {
				if (disposed || phase !== "charging") return effect;
				chargeTime = settings.chargeDuration;
				enterFlyingPhase();
				resampleRawTrailToGpu();
				syncAnchorsAndUniforms();
				return effect;
			},
			stop() {
				if (disposed || phase === "finished" || phase === "impact" || phase === "stopping") return effect;
				stopFromCharge = phase === "charging";
				phase = "stopping";
				stopAge = 0;
				stopDuration = stopFromCharge ? .24 : .42;
				if (flightAge >= 0 && flightEndAge < 0) {
					flightEndAge = flightAge;
					trailFrozen = stopFromCharge;
				}
				if (activeCallbacks.onStop) activeCallbacks.onStop(effect);
				resampleRawTrailToGpu();
				syncAnchorsAndUniforms();
				return effect;
			},
			hit(worldPosition, { surface, normal } = {}) {
				if (disposed || phase === "finished" || phase === "impact" || phase === "stopping") return effect;
				if (surface) settings.impactSurface = resolveImpactSurface(surface);
				axisWrapper.rotation.set(0, settings.forwardAxis === "+z" ? -Math.PI * .5 : 0, 0);
				axisWrapper.updateWorldMatrix(true, false);
				_m1.copy(axisWrapper.matrixWorld).invert();
				if (normal) {
					const nx = Array.isArray(normal) ? normal[0] : normal.x;
					const ny = Array.isArray(normal) ? normal[1] : normal.y;
					const nz = Array.isArray(normal) ? normal[2] : normal.z;
					if (Math.hypot(nx, ny, nz) > .001) customImpactNormal.set(nx, ny, nz).transformDirection(_m1).normalize();
				} else if (surface && surface !== "normal") customImpactNormal.set(0, 1, 0);
				const mode = resolveImpactSurface(settings.impactSurface);
				if (worldPosition) {
					const hx = Array.isArray(worldPosition) ? worldPosition[0] : worldPosition.x;
					const hy = Array.isArray(worldPosition) ? worldPosition[1] : worldPosition.y;
					const hz = Array.isArray(worldPosition) ? worldPosition[2] : worldPosition.z;
					impactPos.set(hx, hy, hz).applyMatrix4(_m1);
				} else {
					const s = Math.max(.05, settings.size);
					impactPos.copy(dartPos).addScaledVector(dartDir, PLASMA_DART_TIP_OFFSET * s);
				}
				impactHitHeight = mode === "air" ? 0 : mode === "normal" ? .18 : .24;
				computeImpactOrientation(mode, dartQuat, impactQuat);
				if (flightAge < 0) flightAge = .01;
				if (flightEndAge < 0) flightEndAge = flightAge;
				if (motionMode !== "aim") pushTrailWorldPoint(impactPos.x, impactPos.y, impactPos.z);
				trailFrozen = true;
				phase = "impact";
				impactAge = 0;
				const ver = timelineVersion;
				if (activeCallbacks.onImpact) activeCallbacks.onImpact(effect);
				if (timelineVersion !== ver) return effect;
				if (motionMode === "aim") populateAnalyticalAimTrail(evalFlightDistanceForAge(flightEndAge), true);
				else resampleRawTrailToGpu();
				syncAnchorsAndUniforms();
				return effect;
			},
			triggerImpact(hitPosition, opts = {}) {
				return effect.hit(hitPosition, {
					surface: opts.surface || "air",
					normal: opts.normal
				});
			},
			aim(origin, target, { impactSurface, impactNormal, groundY, travelSpeed, chargeDuration, flightMode, curveArc, autoHit = true, missFlightDuration } = {}) {
				if (!origin || !target) return effect;
				motionMode = "aim";
				trajAutoHit = autoHit !== false;
				if (Number.isFinite(missFlightDuration)) trajMissStopFlightDur = Math.max(.15, missFlightDuration);
				const ox = Array.isArray(origin) ? origin[0] : origin.x;
				const oy = Array.isArray(origin) ? origin[1] : origin.y;
				const oz = Array.isArray(origin) ? origin[2] : origin.z;
				const tx = Array.isArray(target) ? target[0] : target.x;
				const ty = Array.isArray(target) ? target[1] : target.y;
				const tz = Array.isArray(target) ? target[2] : target.z;
				trajOrigin.set(ox, oy, oz);
				trajTarget.set(tx, ty, tz);
				if (curveArc) {
					const cx = Array.isArray(curveArc) ? curveArc[0] : curveArc.x;
					const cy = Array.isArray(curveArc) ? curveArc[1] : curveArc.y;
					const cz = Array.isArray(curveArc) ? curveArc[2] : curveArc.z;
					trajCurveCtrl.set(cx, cy, cz);
					trajHasCurve = true;
				} else trajHasCurve = false;
				trajGroundY = Number.isFinite(groundY) ? groundY : NaN;
				if (Number.isFinite(travelSpeed)) settings.travelSpeed = Math.max(.5, travelSpeed);
				if (Number.isFinite(chargeDuration)) settings.chargeDuration = Math.max(0, chargeDuration);
				if (flightMode) settings.flightMode = resolveFlightMode(flightMode);
				if (impactSurface) settings.impactSurface = resolveImpactSurface(impactSurface);
				else if (impactNormal) settings.impactSurface = "normal";
				if (impactNormal) {
					const nx = Array.isArray(impactNormal) ? impactNormal[0] : impactNormal.x;
					const ny = Array.isArray(impactNormal) ? impactNormal[1] : impactNormal.y;
					const nz = Array.isArray(impactNormal) ? impactNormal[2] : impactNormal.z;
					if (Math.hypot(nx, ny, nz) > .001) customImpactNormal.set(nx, ny, nz).normalize();
				} else if (impactSurface && impactSurface !== "normal") customImpactNormal.set(0, 1, 0);
				rebuildTrajectoryMath();
				configureDefaultAimImpactPose();
				evalAimAtDistance(0, dartPos, dartDir);
				setQuatFromForward(dartQuat, dartDir);
				muzzlePos.copy(dartPos);
				muzzleQuat.copy(dartQuat);
				return effect.seek(elapsed);
			},
			setDirection(direction, speed = settings.travelSpeed, origin) {
				if (disposed || !direction) return effect;
				const dx = Array.isArray(direction) ? direction[0] : direction.x;
				const dy = Array.isArray(direction) ? direction[1] : direction.y;
				const dz = Array.isArray(direction) ? direction[2] : direction.z;
				const len = Math.hypot(dx, dy, dz);
				if (len < 1e-4) return effect;
				motionMode = "free";
				freeDir.set(dx / len, dy / len, dz / len);
				freeSpeed = Number.isFinite(speed) ? Math.max(0, speed) : settings.travelSpeed;
				dartDir.copy(freeDir);
				setQuatFromForward(dartQuat, dartDir);
				if (origin) {
					const ox = Array.isArray(origin) ? origin[0] : origin.x;
					const oy = Array.isArray(origin) ? origin[1] : origin.y;
					const oz = Array.isArray(origin) ? origin[2] : origin.z;
					dartPos.set(ox, oy, oz);
					muzzlePos.copy(dartPos);
					muzzleQuat.copy(dartQuat);
				} else if (phase === "charging") muzzleQuat.copy(dartQuat);
				return effect;
			},
			setProjectileState({ position, direction, tipAligned = true } = {}) {
				if (disposed || !position || !direction) return effect;
				motionMode = "physics";
				const px = Array.isArray(position) ? position[0] : position.x;
				const py = Array.isArray(position) ? position[1] : position.y;
				const pz = Array.isArray(position) ? position[2] : position.z;
				const dx = Array.isArray(direction) ? direction[0] : direction.x;
				const dy = Array.isArray(direction) ? direction[1] : direction.y;
				const dz = Array.isArray(direction) ? direction[2] : direction.z;
				const isIdentityX = settings.forwardAxis === "+x" && (!group.parent || group.parent.isScene) && group.position.x === 0 && group.position.y === 0 && group.position.z === 0 && group.quaternion.w === 1 && group.quaternion.x === 0 && group.quaternion.y === 0 && group.quaternion.z === 0 && group.scale.x === 1 && group.scale.y === 1 && group.scale.z === 1;
				const len = Math.hypot(dx, dy, dz);
				const s = Math.max(.05, settings.size);
				if (isIdentityX) {
					if (len > 1e-4) dartDir.set(dx / len, dy / len, dz / len);
					_v0.set(px, py, pz);
				} else {
					axisWrapper.rotation.set(0, settings.forwardAxis === "+z" ? -Math.PI * .5 : 0, 0);
					axisWrapper.updateWorldMatrix(true, false);
					_m1.copy(axisWrapper.matrixWorld).invert();
					if (len > 1e-4) dartDir.set(dx / len, dy / len, dz / len).transformDirection(_m1).normalize();
					_v0.set(px, py, pz).applyMatrix4(_m1);
				}
				setQuatFromForward(dartQuat, dartDir);
				if (tipAligned) _v0.addScaledVector(dartDir, -1.15 * s);
				dartPos.copy(_v0);
				if (phase === "charging" || phase === "finished" || phase === "impact" || phase === "stopping") {
					phase = "flying";
					chargeTime = settings.chargeDuration;
					launchAge = .05;
					flightAge = .05;
					flightEndAge = -1;
					impactAge = -1;
					stopAge = -1;
					muzzlePos.copy(dartPos);
					muzzleQuat.copy(dartQuat);
					_v1.copy(dartPos).addScaledVector(dartDir, -.72 * s);
					resetTrailBuffer(_v1.x, _v1.y, _v1.z);
				} else {
					_v1.copy(dartPos).addScaledVector(dartDir, -.72 * s);
					pushTrailWorldPoint(_v1.x, _v1.y, _v1.z);
				}
				resampleRawTrailToGpu();
				physicsTrailSynced = true;
				syncAnchorsAndUniforms();
				return effect;
			},
			update(dtSeconds = 1 / 60) {
				if (disposed || phase === "finished") return effect;
				if (!(dtSeconds > 0) || !Number.isFinite(dtSeconds)) return effect;
				const dt = dtSeconds * settings.speed;
				if (!(dt > 0) || !Number.isFinite(dt)) return effect;
				elapsed += dt;
				visualTime += dt;
				const ver = timelineVersion;
				const s = Math.max(.05, settings.size);
				const iDur = Math.max(.25, settings.impactDuration);
				if (phase === "charging") {
					const cDur = Math.max(0, settings.chargeDuration);
					chargeTime += dt;
					if (cDur <= .001 || !settings.holdCharge && chargeTime >= cDur - 1e-9) {
						const overflow = cDur <= .001 ? dt : Math.max(0, chargeTime - cDur);
						chargeTime = cDur;
						if (!enterFlyingPhase()) return effect;
						if (overflow > 0) {
							launchAge += overflow;
							flightAge += overflow;
						}
					}
				} else if (phase === "flying") {
					launchAge += dt;
					flightAge += dt;
				} else if (phase === "impact") {
					launchAge += dt;
					flightAge += dt;
					impactAge += dt;
					if (impactAge >= iDur - 1e-6) {
						phase = "finished";
						if (activeCallbacks.onComplete) activeCallbacks.onComplete(effect);
					}
				} else if (phase === "stopping") {
					if (launchAge >= 0) launchAge += dt;
					if (flightAge >= 0) flightAge += dt;
					stopAge += dt;
					if (stopAge >= stopDuration - 1e-6) {
						phase = "finished";
						if (activeCallbacks.onComplete) activeCallbacks.onComplete(effect);
					}
				}
				if (timelineVersion !== ver) return effect;
				if (phase === "flying") {
					if (motionMode === "aim") {
						if (trajAutoHit && flightAge >= trajFlightDur - 1e-9) {
							const overImpact = Math.max(0, flightAge - trajFlightDur);
							flightAge = trajFlightDur;
							evalAimAtDistance(trajTravelDist, dartPos, dartDir);
							setQuatFromForward(dartQuat, dartDir);
							populateAnalyticalAimTrail(trajTravelDist, true);
							configureDefaultAimImpactPose();
							flightEndAge = trajFlightDur;
							trailFrozen = true;
							phase = "impact";
							impactAge = overImpact;
							if (activeCallbacks.onImpact) activeCallbacks.onImpact(effect);
							if (timelineVersion !== ver) return effect;
							if (impactAge >= iDur - 1e-6) {
								phase = "finished";
								if (activeCallbacks.onComplete) activeCallbacks.onComplete(effect);
								if (timelineVersion !== ver) return effect;
							}
						} else if (!trajAutoHit && flightAge >= trajMissStopFlightDur - 1e-9) {
							const overStop = Math.max(0, flightAge - trajMissStopFlightDur);
							const dNow = evalFlightDistanceForAge(trajMissStopFlightDur);
							evalAimAtDistance(dNow, dartPos, dartDir);
							setQuatFromForward(dartQuat, dartDir);
							populateAnalyticalAimTrail(dNow);
							effect.stop();
							if (overStop > 0 && phase === "stopping") {
								stopAge += overStop;
								if (stopAge >= stopDuration - 1e-6) {
									phase = "finished";
									if (activeCallbacks.onComplete) activeCallbacks.onComplete(effect);
								}
								syncAnchorsAndUniforms();
							}
							return effect;
						} else {
							const dNow = evalFlightDistanceForAge(flightAge);
							evalAimAtDistance(dNow, dartPos, dartDir);
							setQuatFromForward(dartQuat, dartDir);
							populateAnalyticalAimTrail(dNow);
						}
					} else if (motionMode === "free") {
						dartPos.addScaledVector(freeDir, freeSpeed * dt);
						_v0.copy(dartPos).addScaledVector(dartDir, -.72 * s);
						pushTrailWorldPoint(_v0.x, _v0.y, _v0.z);
						resampleRawTrailToGpu();
					} else {
						if (!physicsTrailSynced) resampleRawTrailToGpu();
						physicsTrailSynced = false;
					}
				} else if (phase === "stopping") {
					if (!stopFromCharge) {
						if (motionMode === "aim" && flightEndAge >= 0) {
							const dCoast = evalFlightDistanceForAge(flightEndAge) + settings.travelSpeed * stopAge * .55;
							evalAimAtDistance(dCoast, dartPos, dartDir);
							setQuatFromForward(dartQuat, dartDir);
							populateAnalyticalAimTrail(dCoast);
						} else if (motionMode === "free") {
							dartPos.addScaledVector(freeDir, freeSpeed * .55 * dt);
							_v0.copy(dartPos).addScaledVector(dartDir, -.72 * s);
							pushTrailWorldPoint(_v0.x, _v0.y, _v0.z);
							resampleRawTrailToGpu();
						} else resampleRawTrailToGpu();
					}
				} else if (phase === "impact" && !trailFrozen) {
					if (motionMode === "aim" && flightEndAge >= 0) populateAnalyticalAimTrail(evalFlightDistanceForAge(flightEndAge), true);
					else resampleRawTrailToGpu();
					trailFrozen = true;
				}
				syncAnchorsAndUniforms();
				return effect;
			},
			seek(seconds = 0) {
				if (disposed) return effect;
				timelineVersion++;
				if (motionMode !== "aim") motionMode = "aim";
				rebuildTrajectoryMath();
				configureDefaultAimImpactPose();
				const cDur = Math.max(0, settings.chargeDuration);
				const iDur = Math.max(.25, settings.impactDuration);
				const total = effect.duration;
				const t = Math.max(0, Math.min(total, Number(seconds) || 0));
				elapsed = t;
				visualTime = t;
				stopAge = -1;
				stopFromCharge = false;
				trailFrozen = false;
				evalAimAtDistance(0, muzzlePos, _v0);
				setQuatFromForward(muzzleQuat, _v0);
				if (t < cDur && cDur > .001) {
					phase = "charging";
					chargeTime = t;
					launchAge = -1;
					flightAge = -1;
					flightEndAge = -1;
					impactAge = -1;
					dartPos.copy(muzzlePos);
					dartDir.copy(_v0);
					dartQuat.copy(muzzleQuat);
					resetTrailBuffer(muzzlePos.x, muzzlePos.y, muzzlePos.z);
				} else if (!trajAutoHit) {
					const fT = t - cDur;
					chargeTime = cDur;
					launchAge = fT;
					flightAge = fT;
					impactAge = -1;
					if (fT < trajMissStopFlightDur) {
						phase = "flying";
						flightEndAge = -1;
						const dNow = evalFlightDistanceForAge(fT);
						evalAimAtDistance(dNow, dartPos, dartDir);
						setQuatFromForward(dartQuat, dartDir);
						populateAnalyticalAimTrail(dNow);
					} else {
						const sAge = fT - trajMissStopFlightDur;
						flightEndAge = trajMissStopFlightDur;
						stopDuration = .42;
						stopAge = sAge;
						phase = sAge >= stopDuration ? "finished" : "stopping";
						const dCoast = evalFlightDistanceForAge(flightEndAge) + settings.travelSpeed * Math.min(sAge, stopDuration) * .55;
						evalAimAtDistance(dCoast, dartPos, dartDir);
						setQuatFromForward(dartQuat, dartDir);
						populateAnalyticalAimTrail(dCoast);
					}
				} else if (t < cDur + trajFlightDur) {
					phase = "flying";
					chargeTime = cDur;
					launchAge = t - cDur;
					flightAge = t - cDur;
					flightEndAge = -1;
					impactAge = -1;
					const dNow = evalFlightDistanceForAge(flightAge);
					evalAimAtDistance(dNow, dartPos, dartDir);
					setQuatFromForward(dartQuat, dartDir);
					populateAnalyticalAimTrail(dNow);
				} else if (t < cDur + trajFlightDur + iDur - .005) {
					phase = "impact";
					chargeTime = cDur;
					launchAge = t - cDur;
					flightAge = t - cDur;
					flightEndAge = trajFlightDur;
					impactAge = t - (cDur + trajFlightDur);
					evalAimAtDistance(trajTravelDist, dartPos, dartDir);
					setQuatFromForward(dartQuat, dartDir);
					populateAnalyticalAimTrail(trajTravelDist, true);
				} else {
					phase = "finished";
					chargeTime = cDur;
					launchAge = t - cDur;
					flightAge = t - cDur;
					flightEndAge = trajFlightDur;
					impactAge = iDur;
				}
				syncAnchorsAndUniforms();
				return effect;
			},
			reset(replay = {}) {
				if (disposed) return effect;
				if (replay && Number.isInteger(replay.variationSeed)) variationSeed = replay.variationSeed >>> 0;
				else variationSeed = variationSeed + 2654435769 >>> 0;
				if (motionMode === "free" || motionMode === "physics") {
					elapsed = 0;
					visualTime = 0;
					chargeTime = 0;
					launchAge = -1;
					flightAge = -1;
					flightEndAge = -1;
					impactAge = -1;
					stopAge = -1;
					phase = settings.chargeDuration > .001 ? "charging" : "flying";
					dartPos.copy(muzzlePos);
					dartQuat.copy(muzzleQuat);
					resetTrailBuffer(muzzlePos.x, muzzlePos.y, muzzlePos.z);
					if (phase === "flying") enterFlyingPhase();
					else if (activeCallbacks.onChargeStart) activeCallbacks.onChargeStart(effect);
					resampleRawTrailToGpu();
					syncAnchorsAndUniforms();
					return effect;
				}
				effect.seek(0);
				if (phase === "charging" && activeCallbacks.onChargeStart) activeCallbacks.onChargeStart(effect);
				else if (phase === "flying" && settings.chargeDuration <= .001 && activeCallbacks.onLaunch) activeCallbacks.onLaunch(effect);
				return effect;
			},
			resetTransform() {
				if (disposed) return effect;
				motionMode = "aim";
				trajOrigin.set(DEFAULT_ORIGIN[0], DEFAULT_ORIGIN[1], DEFAULT_ORIGIN[2]);
				trajTarget.set(DEFAULT_TARGET[0], DEFAULT_TARGET[1], DEFAULT_TARGET[2]);
				trajHasCurve = false;
				trajGroundY = 0;
				trajAutoHit = true;
				customImpactNormal.set(0, 1, 0);
				group.position.set(0, 0, 0);
				group.rotation.set(0, 0, 0);
				group.scale.set(1, 1, 1);
				rebuildTrajectoryMath();
				configureDefaultAimImpactPose();
				return effect.seek(elapsed);
			},
			setOptions(next = {}) {
				if (disposed || !next || typeof next !== "object") return effect;
				const prevQuality = settings.quality;
				const wasFinished = phase === "finished";
				const merged = normalizePlasmaDartOptions({
					...settings,
					...next,
					...!("colorPrimary" in next) && "color" in next ? { colorPrimary: next.color } : {}
				});
				const explicitPrimary = next.colorPrimary ?? next.color;
				if (explicitPrimary && safeHex(explicitPrimary, settings.colorPrimary) !== settings.colorPrimary && !next.colorMid && !next.colorDeep && !next.colorCore && !next.colorAccent) Object.assign(merged, derivePlasmaDartPalette(merged.colorPrimary));
				Object.assign(settings, merged);
				if (settings.quality !== prevQuality) buildForQuality(settings.quality);
				applySettings();
				if (wasFinished) {
					phase = "finished";
					syncAnchorsAndUniforms();
				} else if (motionMode === "aim") effect.seek(elapsed);
				else syncAnchorsAndUniforms();
				return effect;
			},
			setImpactSurface(mode = "ground", { normal } = {}) {
				if (disposed) return effect;
				settings.impactSurface = resolveImpactSurface(mode);
				if (normal) {
					const nx = Array.isArray(normal) ? normal[0] : normal.x;
					const ny = Array.isArray(normal) ? normal[1] : normal.y;
					const nz = Array.isArray(normal) ? normal[2] : normal.z;
					if (Math.hypot(nx, ny, nz) > .001) customImpactNormal.set(nx, ny, nz).normalize();
				} else customImpactNormal.set(0, 1, 0);
				if (motionMode === "aim") configureDefaultAimImpactPose();
				else computeImpactOrientation(settings.impactSurface, dartQuat, impactQuat);
				syncAnchorsAndUniforms();
				return effect;
			},
			recycle(opts = {}) {
				if (disposed) return effect;
				const { origin, target, groundY, impactSurface, impactNormal, curveArc, travelSpeed, chargeDuration, flightMode, autoHit, variationSeed: nextSeed, options, onChargeStart, onLaunch, onImpact, onStop, onComplete, ...rest } = opts || {};
				if (onChargeStart !== void 0) activeCallbacks.onChargeStart = onChargeStart;
				if (onLaunch !== void 0) activeCallbacks.onLaunch = onLaunch;
				if (onImpact !== void 0) activeCallbacks.onImpact = onImpact;
				if (onStop !== void 0) activeCallbacks.onStop = onStop;
				if (onComplete !== void 0) activeCallbacks.onComplete = onComplete;
				if (options) effect.setOptions(options);
				else if (Object.keys(rest).length > 0) effect.setOptions(rest);
				if (origin && target) effect.aim(origin, target, {
					groundY,
					impactSurface,
					impactNormal,
					curveArc,
					travelSpeed,
					chargeDuration,
					flightMode,
					autoHit
				});
				else if (impactSurface || impactNormal) effect.setImpactSurface(impactSurface || settings.impactSurface, { normal: impactNormal });
				return effect.reset(nextSeed !== void 0 ? { variationSeed: nextSeed } : {});
			},
			async prewarm(renderer, camera, scene) {
				if (disposed || !renderer || !camera) return false;
				const startVer = timelineVersion;
				const savedT = elapsed;
				const savedPhase = phase;
				const savedVis = group.visible;
				group.visible = true;
				for (const m of [
					castMesh,
					dartMesh,
					sheathVortexMesh,
					impactSurfaceMesh,
					vaporMesh,
					sparkMesh,
					shockConeMesh,
					lightningFlightMesh,
					lightningImpactMesh,
					billboardMesh
				]) if (m) m.visible = true;
				sheathVortexShell.setDrawRange(0, Infinity);
				shockConeShell.setDrawRange(0, Infinity);
				lightningFlightShell.setDrawRange(0, Infinity);
				lightningImpactShell.setDrawRange(0, Infinity);
				let tmpScene = null;
				let prevParent = null;
				const targetScene = scene || (() => {
					tmpScene = new three.Scene();
					prevParent = group.parent;
					tmpScene.add(group);
					return tmpScene;
				})();
				try {
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
					else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
				} finally {
					if (tmpScene) {
						tmpScene.remove(group);
						if (prevParent) prevParent.add(group);
					}
					if (!disposed) {
						if (timelineVersion === startVer) {
							if (motionMode === "aim") effect.seek(savedT);
							phase = savedPhase;
							syncAnchorsAndUniforms();
							group.visible = savedVis;
						} else syncAnchorsAndUniforms();
					}
				}
				return true;
			},
			setLayerVisible(name, visible) {
				if (name === null || name === void 0) for (const k of LAYER_ORDER) userLayerVisibility[k] = Boolean(visible);
				else if (name in userLayerVisibility) userLayerVisibility[name] = Boolean(visible);
				refreshAllLayersVisible();
				syncAnchorsAndUniforms();
				return effect;
			},
			getLayerNames() {
				return [...LAYER_ORDER];
			},
			getStats() {
				return {
					layers: LAYER_ORDER.length,
					drawCallsMax: 9,
					quality: settings.quality,
					profile: activeProfile,
					materials: disposableMats.length
				};
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				phase = "finished";
				group.visible = false;
				for (const s of geoShells) disposeGeoShell(s);
				geoShells = [];
				for (const s of anchorGeoShells) disposeGeoShell(s);
				anchorGeoShells = [];
				for (const m of disposableMats) m.dispose();
				disposableMats = [];
				releaseGeoBundle(geoEntry, retainSharedCache);
				geoEntry = null;
				releaseNoise(noiseEntry, retainSharedCache);
				if (group.parent) group.parent.remove(group);
			}
		};
		applySettings();
		effect.seek(0);
		return effect;
	}

//#endregion
exports.PLASMA_DART = PLASMA_DART;
exports.PLASMA_DART_DEFAULTS = PLASMA_DART_DEFAULTS;
exports.PLASMA_DART_DURATION = PLASMA_DART_DURATION;
exports.PLASMA_DART_MAX_PARTICLES = PLASMA_DART_MAX_PARTICLES;
exports.PLASMA_DART_TIMING = PLASMA_DART_TIMING;
exports.PLASMA_DART_TIP_OFFSET = PLASMA_DART_TIP_OFFSET;
exports.clearPlasmaDartSharedCache = clearPlasmaDartSharedCache;
exports.createPlasmaDartEffect = createPlasmaDartEffect;
exports.derivePlasmaDartPalette = derivePlasmaDartPalette;
exports.normalizePlasmaDartOptions = normalizePlasmaDartOptions;
exports.plasmaDartTip = plasmaDartTip;
return exports;
}
