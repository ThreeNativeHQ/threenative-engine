// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/fierceSlash.js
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

//#region src/effects/fierce-slash-runtime.js
/**
	* 「強烈斬擊！(Fierce Slash)」— Extreme Web-Game Optimized 1–3 Hit Anime Katana Combo VFX
	*
	* Self-contained Three.js ES module (zero external dependencies beyond `three`).
	* WebGL1 & WebGL2 compatible, zero per-frame GC allocations, zero per-frame GPU bufferSubData uploads!
	*
	* Web-Game Production Architecture:
	*  - 14 DISTINCT VFX LAYER TYPES PRESERVED WITH INSTANT FRAME-1 LAUNCH (ZERO STARTUP GLINT DELAY):
	*    Batch 1 (`groundWakeMesh`):         `groundGougeScorchArc` (tight annular mesh, locked flat on y=0) + `groundDustShockPlumes`
	*    Batch 2 (`unifiedRibbonMesh`):      `outerPlasmaEdgeWave` + `calligraphicInkBackbone` + `volumetricShockShell` + `innerHarmonicSpeedArcs`
	*    Batch 3 (`heroBladeMesh`):          `coreRazorBladeArc` (closed outward-wound beveled 3D katana airfoil)
	*    Batch 4 (`lacquerMesh`):            `lacquerPaintSlashRibbons` (braided 2-wave 3D crimson ink-flame ribbon)
	*    Batch 5 (`particleBeadsMesh`):      100% GPU-driven `microInkSprayDroplets` + `risingEmberAshVortex`
	*    Batch 6 (`additiveDoubleMesh`):     100% GPU-driven `supersonicShockRings` + `bladeEdgeDryBrushFibers`
	*    Batch 7 (`additiveFrontMesh`):      100% GPU-driven `dimensionalRiftFlare` + `razorEnergyShards`
	*    => ONLY 7 PEAK DRAW CALLS PER ACTIVE STRIKE for all 14 distinct visual layers!
	*  - Native 1–3 Hit Combo Choreography (`comboMode`: 'single' | 'double' | 'triple'):
	*    Forehand Down-Diagonal -> Backhand Counter-Diagonal (true det=+1 3D X-Cross, zero winding flips) -> Massive Horizontal Finisher,
	*    with every strike's ground fissures & shock wind locked strictly horizontal on y=0 and sweep-direction synced!
	*  - Ref-Counted Shared GPU Geometry Pool + Bitmask-Unrolled Fast Procedural Sakuga Atlas:
	*    All 3 combo strikes & pooled slashes share 100% of GPU VBOs & atlas texture (ZERO duplicate VRAM!).
	*  - Full Web-Game Combat & Pooling API:
	*    `createFierceSlashEffect(opts)`, `createFierceSlashPool(count, opts)` (with unified `pool.render()`), `prewarmFierceSlash()`,
	*    `comboMode`, `hitTiming`, `hitRange`, `hitArcAngle` (1-to-1 visually synced), `hitHeight`, `hitCount`, `onHit`, `onComplete`,
	*    `isPointInRange()`, `getHitSchedule()`, `getHitVolume()`, `trigger()`, `cancel()`, `setTime()`, `update()`, `dispose()`.
	*/
	const FIERCE_SLASH_SINGLE_DURATION = 1.56;
	const FIERCE_SLASH_DOUBLE_DELAY = .27;
	const FIERCE_SLASH_TRIPLE_DELAYS = Object.freeze([
		0,
		.26,
		.56
	]);
	const FIERCE_SLASH = Object.freeze({
		duration: 2.12,
		singleDuration: FIERCE_SLASH_SINGLE_DURATION,
		doubleDuration: 1.83,
		doubleDelay: FIERCE_SLASH_DOUBLE_DELAY,
		tripleDelays: FIERCE_SLASH_TRIPLE_DELAYS,
		start: .12,
		end: .65,
		apexTime: .13,
		color: "#ffb42e",
		seed: 202604
	});
	const FIERCE_SLASH_DURATION = FIERCE_SLASH.duration;
	const FIERCE_SLASH_BASE_RANGE = 3.2;
	const FIERCE_SLASH_LAYER_NAMES = Object.freeze([
		"coreRazorBladeArc",
		"outerPlasmaEdgeWave",
		"calligraphicInkBackbone",
		"volumetricShockShell",
		"innerHarmonicSpeedArcs",
		"dimensionalRiftFlare",
		"supersonicShockRings",
		"lacquerPaintSlashRibbons",
		"microInkSprayDroplets",
		"groundGougeScorchArc",
		"groundDustShockPlumes",
		"bladeEdgeDryBrushFibers",
		"razorEnergyShards",
		"risingEmberAshVortex"
	]);
	const LAYER_INDEX = Object.freeze(FIERCE_SLASH_LAYER_NAMES.reduce((acc, name, i) => {
		acc[name] = i;
		return acc;
	}, {}));
	const FIERCE_SLASH_DEFAULTS = Object.freeze({
		comboMode: "triple",
		hitTiming: .13,
		hitRange: 3.2,
		hitArcAngle: 240,
		hitHeight: 2.6,
		hitCount: 1,
		forwardAxis: "+z",
		size: 1,
		speed: 1,
		intensity: 1.08,
		arcSpan: 1,
		bladeVolume: 1,
		splatterDensity: 1,
		inkContrast: 1.05,
		windStrength: 1,
		cyanBalance: 1,
		glowIntensity: 1,
		quality: "high",
		outputColorSpace: "auto",
		seed: 202604,
		colorPrimary: "#ffb42e",
		colorCyan: "#24e8ff"
	});
	const FIERCE_SLASH_DEFAULT_COMPANIONS = Object.freeze({
		colorCore: "#fffdf7",
		colorSplatter: "#f21c08",
		colorInk: "#070208",
		colorWind: "#126466"
	});
	const QUALITY_PROFILES = {
		high: {
			atlasSize: 512,
			bladeUSegs: 68,
			shellUSegs: 56,
			shellVSegs: 7,
			dustVSegs: 5,
			shockArcSegs: 36,
			groundAnnSegs: 40,
			suctionRibbons: 6,
			sprayDroplets: 56,
			dropRadial: 8,
			dropHeight: 5,
			brushFibers: 32,
			energyShards: 44,
			emberAsh: 54
		},
		medium: {
			atlasSize: 512,
			bladeUSegs: 52,
			shellUSegs: 44,
			shellVSegs: 6,
			dustVSegs: 4,
			shockArcSegs: 28,
			groundAnnSegs: 32,
			suctionRibbons: 5,
			sprayDroplets: 38,
			dropRadial: 7,
			dropHeight: 5,
			brushFibers: 22,
			energyShards: 30,
			emberAsh: 36
		},
		low: {
			atlasSize: 256,
			bladeUSegs: 38,
			shellUSegs: 32,
			shellVSegs: 5,
			dustVSegs: 4,
			shockArcSegs: 22,
			groundAnnSegs: 24,
			suctionRibbons: 4,
			sprayDroplets: 24,
			dropRadial: 6,
			dropHeight: 4,
			brushFibers: 14,
			energyShards: 20,
			emberAsh: 24
		}
	};
	function resolveQuality(q) {
		if (q && q !== "auto" && QUALITY_PROFILES[q]) return q;
		if (typeof navigator !== "undefined" && (navigator.hardwareConcurrency || 8) <= 4) return "medium";
		return "high";
	}
	function finiteRange(val, min, max, fallback) {
		const n = Number(val);
		if (!Number.isFinite(n)) return fallback;
		return n < min ? min : n > max ? max : n;
	}
	function hexColor(val, fallback) {
		if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) return val.trim().toLowerCase();
		return fallback;
	}
	function optionalHexColor(val) {
		if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) return val.trim().toLowerCase();
		return null;
	}
	function normalizeFierceSlashOptions(options = {}) {
		const o = options && typeof options === "object" ? options : {};
		const d = FIERCE_SLASH_DEFAULTS;
		const quality = o.quality === "low" || o.quality === "medium" || o.quality === "auto" ? o.quality : "high";
		const outputColorSpace = o.outputColorSpace === "linear" || o.outputColorSpace === "srgb" ? o.outputColorSpace : "auto";
		const forwardAxis = o.forwardAxis === "+x" ? "+x" : "+z";
		const rawCount = Math.round(finiteRange(o.hitCount, 1, 3, d.hitCount));
		const hitCount = rawCount === 3 ? 3 : rawCount === 2 ? 2 : 1;
		let comboMode = d.comboMode;
		if (o.comboMode === "single" || o.comboMode === "double" || o.comboMode === "triple") comboMode = o.comboMode;
		else if (o.comboCount !== void 0) {
			const cc = Math.round(Number(o.comboCount));
			if (Number.isFinite(cc)) comboMode = cc <= 1 ? "single" : cc === 2 ? "double" : "triple";
		}
		const normalized = {
			comboMode,
			hitTiming: finiteRange(o.hitTiming, .05, .55, d.hitTiming),
			hitRange: finiteRange(o.hitRange, 1.2, 10, d.hitRange),
			hitArcAngle: finiteRange(o.hitArcAngle, 100, 360, d.hitArcAngle),
			hitHeight: finiteRange(o.hitHeight, .8, 8, d.hitHeight),
			hitCount,
			forwardAxis,
			size: finiteRange(o.size, .25, 3, d.size),
			speed: finiteRange(o.speed, .15, 3, d.speed),
			intensity: finiteRange(o.intensity, .45, 2, d.intensity),
			arcSpan: finiteRange(o.arcSpan, .5, 1.8, d.arcSpan),
			bladeVolume: finiteRange(o.bladeVolume, .4, 2, d.bladeVolume),
			splatterDensity: finiteRange(o.splatterDensity, 0, 1.5, d.splatterDensity),
			inkContrast: finiteRange(o.inkContrast, 0, 1.6, d.inkContrast),
			windStrength: finiteRange(o.windStrength, 0, 1.8, d.windStrength),
			cyanBalance: finiteRange(o.cyanBalance, 0, 1.8, d.cyanBalance),
			glowIntensity: finiteRange(o.glowIntensity, 0, 2, d.glowIntensity),
			quality,
			outputColorSpace,
			seed: Math.floor(finiteRange(o.seed, 1, 2147483647, d.seed)),
			colorPrimary: hexColor(o.colorPrimary ?? o.color, d.colorPrimary),
			colorCyan: hexColor(o.colorCyan, d.colorCyan)
		};
		const optCore = optionalHexColor(o.colorCore);
		const optSplatter = optionalHexColor(o.colorSplatter);
		const optInk = optionalHexColor(o.colorInk);
		const optWind = optionalHexColor(o.colorWind);
		if (optCore) normalized.colorCore = optCore;
		if (optSplatter) normalized.colorSplatter = optSplatter;
		if (optInk) normalized.colorInk = optInk;
		if (optWind) normalized.colorWind = optWind;
		return normalized;
	}
	function mulberry32(seed) {
		let a = seed >>> 0;
		return function next() {
			a |= 0;
			a = a + 1831565813 | 0;
			let t = Math.imul(a ^ a >>> 15, 1 | a);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function clamp01(x) {
		return x < 0 ? 0 : x > 1 ? 1 : x;
	}
	function smoothstep(e0, e1, x) {
		const t = clamp01((x - e0) / (e1 - e0 || 1e-6));
		return t * t * (3 - 2 * t);
	}
	function easeOutExpo(x) {
		return x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x));
	}
	function easeOutQuart(x) {
		const t = 1 - clamp01(x);
		return 1 - t * t * t * t;
	}
	function easeInOutQuad(x) {
		const t = clamp01(x);
		return t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
	}
	const ATLAS_CACHE = /* @__PURE__ */ new Map();
	function acquireSakugaAtlas(seed, size) {
		const key = `${seed >>> 0}:${size}`;
		const existing = ATLAS_CACHE.get(key);
		if (existing) {
			existing.refCount += 1;
			return existing.texture;
		}
		const rng = mulberry32(seed >>> 0 ^ 1369949177);
		const data = new Uint8Array(size * size * 4);
		const invSize = 1 / size;
		const makePaddedGrid = (nx, ny) => {
			const stride = nx + 1;
			const g = new Float32Array(stride * (ny + 1));
			for (let y = 0; y < ny; y++) {
				const row = y * stride;
				for (let x = 0; x < nx; x++) g[row + x] = rng();
				g[row + nx] = g[row];
			}
			const lastRow = ny * stride;
			for (let x = 0; x <= nx; x++) g[lastRow + x] = g[x];
			return g;
		};
		const samplePadded = (grid, nx, ny, stride, u, v) => {
			const ux = u * nx;
			let x0 = Math.floor(ux);
			const fx = ux - x0;
			x0 %= nx;
			if (x0 < 0) x0 += nx;
			const vy = v * ny;
			let y0 = Math.floor(vy);
			const fy = vy - y0;
			y0 %= ny;
			if (y0 < 0) y0 += ny;
			const sx = fx * fx * (3 - 2 * fx);
			const sy = fy * fy * (3 - 2 * fy);
			const idx0 = y0 * stride + x0;
			const idx1 = idx0 + stride;
			const a = grid[idx0];
			const b = grid[idx0 + 1];
			const c = grid[idx1];
			const d = grid[idx1 + 1];
			const top = a + (b - a) * sx;
			return top + (c + (d - c) * sx - top) * sy;
		};
		const gWarpU = makePaddedGrid(8, 8);
		const gWarpV = makePaddedGrid(8, 8);
		const gWarpF = makePaddedGrid(16, 16);
		const gBrush1 = makePaddedGrid(4, 36);
		const gBrush2 = makePaddedGrid(8, 96);
		const gBrush3 = makePaddedGrid(16, 224);
		const gFlame1 = makePaddedGrid(8, 10);
		const gFlame2 = makePaddedGrid(16, 20);
		const gFlame3 = makePaddedGrid(32, 40);
		const gPlasma1 = makePaddedGrid(6, 28);
		const gPlasma2 = makePaddedGrid(12, 64);
		const gWind = makePaddedGrid(3, 56);
		const vN = 16;
		const vMask = 15;
		const vPtX = /* @__PURE__ */ new Float32Array(256);
		const vPtY = /* @__PURE__ */ new Float32Array(256);
		for (let cy = 0; cy < vN; cy++) for (let cx = 0; cx < vN; cx++) {
			const idx = (cy << 4) + cx;
			vPtX[idx] = cx + .14 + rng() * .72;
			vPtY[idx] = cy + .14 + rng() * .72;
		}
		let ptr = 0;
		for (let y = 0; y < size; y++) {
			const v = y * invSize;
			for (let x = 0; x < size; x++) {
				const u = x * invSize;
				const wu = (samplePadded(gWarpU, 8, 8, 9, u, v) - .5) * .14;
				const wv = (samplePadded(gWarpV, 8, 8, 9, u + .37, v + .19) - .5) * .14;
				const wf = (samplePadded(gWarpF, 16, 16, 17, u + wu, v + wv) - .5) * .055;
				const uW = u + wu + wf;
				const vW = v + wv - wf;
				const b1 = samplePadded(gBrush1, 4, 36, 5, u + wu * .4, v + wv * .75);
				const b2 = samplePadded(gBrush2, 8, 96, 9, u + .19, v + wv * .55 + wf * .6);
				const b3 = samplePadded(gBrush3, 16, 224, 17, u + .43, v + wf * .5);
				const brushT = (b1 * .44 + b2 * .36 + b3 * .2 - .22) * 1.7857143;
				const brushC = brushT < 0 ? 0 : brushT > 1 ? 1 : brushT;
				const brush = brushC * brushC * (3 - 2 * brushC);
				const uDiag = uW + vW * .28;
				const f1 = samplePadded(gFlame1, 8, 10, 9, uDiag, vW);
				const f2 = samplePadded(gFlame2, 16, 20, 17, uDiag + .23, vW - .17);
				const f3 = samplePadded(gFlame3, 32, 40, 33, uDiag - .11, vW + .31);
				const flame = f1 * .5 + f2 * .32 + f3 * .18;
				const p1Raw = 1 - Math.abs(samplePadded(gPlasma1, 6, 28, 7, uW, vW) * 2 - 1);
				const p2Raw = 1 - Math.abs(samplePadded(gPlasma2, 12, 64, 13, u + wu * .5, v + wv * .6) * 2 - 1);
				const wRaw = (samplePadded(gWind, 3, 56, 4, u, v + wv * .25) - .28) * 1.9230769;
				const wC = wRaw < 0 ? 0 : wRaw > 1 ? 1 : wRaw;
				const p1Pow = p1Raw * p1Raw;
				const p2Pow = p2Raw * p2Raw * Math.sqrt(p2Raw);
				let plasma = p1Pow * .45 + p2Pow * .28 + wC * wC * (3 - 2 * wC) * .42;
				if (plasma > 1) plasma = 1;
				let ux = u + wu * .45;
				ux = (ux - Math.floor(ux)) * 16;
				let vy = v + wv * .45;
				vy = (vy - Math.floor(vy)) * 16;
				const baseCx = ux | 0;
				const baseCy = vy | 0;
				let d1Sq = 99;
				let d2Sq = 99;
				for (let oy = -1; oy <= 1; oy++) {
					const cyRaw = baseCy + oy;
					const ncy = (cyRaw & vMask) << 4;
					const wrapY = cyRaw < 0 ? -16 : cyRaw >= 16 ? 16 : 0;
					for (let ox = -1; ox <= 1; ox++) {
						const cxRaw = baseCx + ox;
						const ncx = cxRaw & vMask;
						const wrapX = cxRaw < 0 ? -16 : cxRaw >= 16 ? 16 : 0;
						const idx = ncy + ncx;
						const dx = vPtX[idx] + wrapX - ux;
						const dy = vPtY[idx] + wrapY - vy;
						const dSq = dx * dx + dy * dy;
						if (dSq < d1Sq) {
							d2Sq = d1Sq;
							d1Sq = dSq;
						} else if (dSq < d2Sq) d2Sq = dSq;
					}
				}
				const d1 = Math.sqrt(d1Sq);
				const cT = (Math.sqrt(d2Sq) - d1 - .02) * 3.846;
				const cC = cT < 0 ? 0 : cT > 1 ? 1 : cT;
				const crackVal = 1 - cC * cC * (3 - 2 * cC);
				const cellCenter = 1 - (d1 * 1.1 > 1 ? 1 : d1 * 1.1);
				const organicCell = crackVal * .72 + cellCenter * .28;
				data[ptr++] = brush * 255 | 0;
				data[ptr++] = flame * 255 | 0;
				data[ptr++] = plasma * 255 | 0;
				data[ptr++] = organicCell * 255 | 0;
			}
		}
		const texture = new three.DataTexture(data, size, size, three.RGBAFormat);
		texture.wrapS = three.RepeatWrapping;
		texture.wrapT = three.RepeatWrapping;
		texture.minFilter = three.LinearMipmapLinearFilter;
		texture.magFilter = three.LinearFilter;
		texture.generateMipmaps = true;
		texture.needsUpdate = true;
		ATLAS_CACHE.set(key, {
			texture,
			refCount: 1
		});
		return texture;
	}
	function releaseSakugaAtlas(seed, size) {
		const key = `${seed >>> 0}:${size}`;
		const entry = ATLAS_CACHE.get(key);
		if (!entry) return;
		entry.refCount -= 1;
		if (entry.refCount <= 0) {
			entry.texture.dispose();
			ATLAS_CACHE.delete(key);
		}
	}
	const SLASH_CENTER = Object.freeze([
		0,
		1.44,
		0
	]);
	const SLASH_BASE_RADIUS = FIERCE_SLASH_BASE_RANGE;
	const SLASH_TILT_EULER = new three.Euler(.25, 0, -.24, "YXZ");
	const SLASH_TILT_MAT = new three.Matrix4().makeRotationFromEuler(SLASH_TILT_EULER);
	const SLASH_TILT_MAT3 = new three.Matrix3().setFromMatrix4(SLASH_TILT_MAT);
	const SLASH_TILT_MAT3_INV = SLASH_TILT_MAT3.clone().invert();
	const SLASH_BASE_SPAN_RAD = 240 * Math.PI / 180;
	function makeComboStrikePreset(cfg) {
		const mat4 = new three.Matrix4().makeRotationFromEuler(new three.Euler(cfg.rx, cfg.ry, cfg.rz + (cfg.reverse ? Math.PI : 0), "YXZ"));
		const tiltMat3 = new three.Matrix3().setFromMatrix4(mat4);
		const normalDeltaMat3 = tiltMat3.clone().multiply(SLASH_TILT_MAT3_INV);
		return Object.freeze({
			...cfg,
			sweepSign: cfg.reverse ? -1 : 1,
			localCenterY: cfg.centerY / cfg.scale,
			tiltMat3,
			normalDeltaMat3
		});
	}
	const COMBO_STRIKE_PRESETS = Object.freeze({
		single: Object.freeze([makeComboStrikePreset({
			delay: 0,
			rx: .25,
			ry: 0,
			rz: -.24,
			reverse: false,
			scale: 1,
			centerY: 1.44,
			arcMul: 1,
			intensityMul: 1,
			damageWeight: 1,
			label: "fierceCleave"
		})]),
		double: Object.freeze([makeComboStrikePreset({
			delay: 0,
			rx: .06,
			ry: .05,
			rz: .26,
			reverse: false,
			scale: .92,
			centerY: 1.76,
			arcMul: .94,
			intensityMul: .96,
			damageWeight: .44,
			label: "comboSlash1"
		}), makeComboStrikePreset({
			delay: FIERCE_SLASH_DOUBLE_DELAY,
			rx: .02,
			ry: -.04,
			rz: -.1,
			reverse: true,
			scale: 1.08,
			centerY: 1.78,
			arcMul: 1.05,
			intensityMul: 1.12,
			damageWeight: .56,
			label: "comboSlash2Finisher"
		})]),
		triple: Object.freeze([
			makeComboStrikePreset({
				delay: FIERCE_SLASH_TRIPLE_DELAYS[0],
				rx: .06,
				ry: .05,
				rz: .26,
				reverse: false,
				scale: .9,
				centerY: 1.76,
				arcMul: .92,
				intensityMul: .94,
				damageWeight: .26,
				label: "comboSlash1"
			}),
			makeComboStrikePreset({
				delay: FIERCE_SLASH_TRIPLE_DELAYS[1],
				rx: .06,
				ry: -.05,
				rz: -.26,
				reverse: true,
				scale: .96,
				centerY: 1.78,
				arcMul: .96,
				intensityMul: 1.02,
				damageWeight: .3,
				label: "comboSlash2"
			}),
			makeComboStrikePreset({
				delay: FIERCE_SLASH_TRIPLE_DELAYS[2],
				rx: 0,
				ry: 0,
				rz: -.04,
				reverse: false,
				scale: 1.14,
				centerY: 1.78,
				arcMul: 1.08,
				intensityMul: 1.16,
				damageWeight: .44,
				label: "comboSlash3Finisher"
			})
		])
	});
	function finalizeClosedOutwardGeometry(geo) {
		const pos = geo.getAttribute("position");
		const index = geo.getIndex();
		if (pos && index) {
			const arr = index.array;
			let signedVol6 = 0;
			for (let i = 0; i < arr.length; i += 3) {
				const i0 = arr[i], i1 = arr[i + 1], i2 = arr[i + 2];
				const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0);
				const bx = pos.getX(i1), by = pos.getY(i1), bz = pos.getZ(i1);
				const cx = pos.getX(i2), cy = pos.getY(i2), cz = pos.getZ(i2);
				signedVol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
			}
			if (signedVol6 < 0) {
				for (let i = 0; i < arr.length; i += 3) {
					const tmp = arr[i + 1];
					arr[i + 1] = arr[i + 2];
					arr[i + 2] = tmp;
				}
				index.needsUpdate = true;
			}
		}
		geo.computeVertexNormals();
		geo.computeBoundingSphere();
		return geo;
	}
	function mergeIndexedGeometries(geos) {
		let totalVerts = 0;
		let totalIndices = 0;
		const attrNames = Object.keys(geos[0].attributes);
		const attrSizes = {};
		for (const name of attrNames) attrSizes[name] = geos[0].attributes[name].itemSize;
		for (const g of geos) {
			totalVerts += g.attributes.position.count;
			totalIndices += g.index.count;
		}
		const merged = new three.BufferGeometry();
		for (const name of attrNames) {
			const itemSize = attrSizes[name];
			const out = new Float32Array(totalVerts * itemSize);
			let offset = 0;
			for (const g of geos) {
				out.set(g.attributes[name].array, offset);
				offset += g.attributes[name].array.length;
			}
			merged.setAttribute(name, new three.BufferAttribute(out, itemSize));
		}
		const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
		let idxOffset = 0;
		let vertOffset = 0;
		for (const g of geos) {
			const srcIdx = g.index.array;
			for (let i = 0; i < srcIdx.length; i++) indices[idxOffset + i] = srcIdx[i] + vertOffset;
			idxOffset += srcIdx.length;
			vertOffset += g.attributes.position.count;
			g.dispose();
		}
		merged.setIndex(new three.BufferAttribute(indices, 1));
		merged.boundingSphere = new three.Sphere(new three.Vector3(0, 1.4, 0), 5.6);
		return merged;
	}
	/**
	* Repeats a base template geometry `items.length` times into ONE static merged BufferGeometry
	* with baked per-particle GPU attributes (`aInstA`, `aInstB`, `aInstC`, `aMeta`)!
	* Eliminates InstancedMesh CPU matrix loops AND eliminates 100% of per-frame gl.bufferSubData uploads!
	*/
	function buildStaticGpuParticleBatch(templateGeo, items, encodeItem) {
		const srcPos = templateGeo.attributes.position.array;
		const srcNorm = templateGeo.attributes.normal.array;
		const srcUv = templateGeo.attributes.uv.array;
		const srcIdx = templateGeo.index.array;
		const vPerItem = templateGeo.attributes.position.count;
		const iPerItem = srcIdx.length;
		const count = items.length;
		const positions = new Float32Array(count * vPerItem * 3);
		const normals = new Float32Array(count * vPerItem * 3);
		const uvs = new Float32Array(count * vPerItem * 2);
		const instA = new Float32Array(count * vPerItem * 4);
		const instB = new Float32Array(count * vPerItem * 4);
		const instC = new Float32Array(count * vPerItem * 4);
		const meta = new Float32Array(count * vPerItem * 4);
		const indices = count * vPerItem > 65535 ? new Uint32Array(count * iPerItem) : new Uint16Array(count * iPerItem);
		const aBuf = /* @__PURE__ */ new Float32Array(4);
		const bBuf = /* @__PURE__ */ new Float32Array(4);
		const cBuf = /* @__PURE__ */ new Float32Array(4);
		const mBuf = /* @__PURE__ */ new Float32Array(4);
		for (let k = 0; k < count; k++) {
			encodeItem(items[k], k, aBuf, bBuf, cBuf, mBuf);
			const vBase = k * vPerItem;
			positions.set(srcPos, vBase * 3);
			normals.set(srcNorm, vBase * 3);
			uvs.set(srcUv, vBase * 2);
			for (let iv = 0; iv < vPerItem; iv++) {
				const o4 = (vBase + iv) * 4;
				instA[o4] = aBuf[0];
				instA[o4 + 1] = aBuf[1];
				instA[o4 + 2] = aBuf[2];
				instA[o4 + 3] = aBuf[3];
				instB[o4] = bBuf[0];
				instB[o4 + 1] = bBuf[1];
				instB[o4 + 2] = bBuf[2];
				instB[o4 + 3] = bBuf[3];
				instC[o4] = cBuf[0];
				instC[o4 + 1] = cBuf[1];
				instC[o4 + 2] = cBuf[2];
				instC[o4 + 3] = cBuf[3];
				meta[o4] = mBuf[0];
				meta[o4 + 1] = mBuf[1];
				meta[o4 + 2] = mBuf[2];
				meta[o4 + 3] = mBuf[3];
			}
			const iBase = k * iPerItem;
			for (let ii = 0; ii < iPerItem; ii++) indices[iBase + ii] = srcIdx[ii] + vBase;
		}
		templateGeo.dispose();
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aInstA", new three.BufferAttribute(instA, 4));
		geo.setAttribute("aInstB", new three.BufferAttribute(instB, 4));
		geo.setAttribute("aInstC", new three.BufferAttribute(instC, 4));
		geo.setAttribute("aMeta", new three.BufferAttribute(meta, 4));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 1.4, 0), 6.2);
		return geo;
	}
	function buildSculptedBladeVolumeGeo(cfg, uSegs = 68) {
		const { outerRadius = SLASH_BASE_RADIUS, maxWidth = 1.54, maxThick = .24, heightOffset = 0, camberArch = .16, layerId = 2, styleId = 0 } = cfg;
		const ringSpec = [
			[0, 0],
			[.28, .48],
			[.64, 1],
			[.86, .62],
			[1, 0],
			[.86, -.52],
			[.64, -.82],
			[.28, -.38]
		];
		const ringCount = ringSpec.length;
		const vertCount = (uSegs + 1) * ringCount;
		const positions = new Float32Array(vertCount * 3);
		const uvs = new Float32Array(vertCount * 2);
		const aPolar = new Float32Array(vertCount * 4);
		const aMeta = new Float32Array(vertCount * 4);
		const halfSpan = SLASH_BASE_SPAN_RAD * .5;
		const vTmp = new three.Vector3();
		for (let iu = 0; iu <= uSegs; iu++) {
			const u = iu / uSegs;
			const relTheta = -halfSpan + u * SLASH_BASE_SPAN_RAD;
			const theta = Math.PI * .5 + relTheta;
			const env = Math.pow(Math.sin(Math.pow(u, .78) * Math.PI), .62);
			const localW = maxWidth * Math.max(.03, env * (.72 + .38 * Math.sin(u * Math.PI * .85)));
			const localT = maxThick * Math.max(.02, Math.pow(Math.sin(u * Math.PI), .55));
			const helicalY = .34 - u * .62 + Math.sin(u * Math.PI) * .14 + heightOffset;
			for (let ir = 0; ir < ringCount; ir++) {
				const [vFrac, tSign] = ringSpec[ir];
				const r = outerRadius - (1 - vFrac) * localW;
				const arch = Math.sin(vFrac * Math.PI) * camberArch * Math.sin(u * Math.PI);
				const ly = helicalY + arch + tSign * localT * .5;
				vTmp.set(Math.cos(theta) * r, ly, Math.sin(theta) * r).applyMatrix4(SLASH_TILT_MAT);
				const vi = iu * ringCount + ir;
				positions[vi * 3] = vTmp.x + SLASH_CENTER[0];
				positions[vi * 3 + 1] = vTmp.y + SLASH_CENTER[1];
				positions[vi * 3 + 2] = vTmp.z + SLASH_CENTER[2];
				uvs[vi * 2] = u;
				uvs[vi * 2 + 1] = vFrac;
				aPolar[vi * 4] = relTheta;
				aPolar[vi * 4 + 1] = r;
				aPolar[vi * 4 + 2] = helicalY + arch;
				aPolar[vi * 4 + 3] = tSign * localT * .5;
				aMeta[vi * 4] = layerId;
				aMeta[vi * 4 + 1] = styleId;
				aMeta[vi * 4 + 2] = Math.abs(tSign);
				aMeta[vi * 4 + 3] = Math.sin(vFrac * Math.PI);
			}
		}
		const indices = new Uint16Array((uSegs * ringCount * 2 + 12) * 3);
		let ptr = 0;
		for (let iu = 0; iu < uSegs; iu++) for (let ir = 0; ir < ringCount; ir++) {
			const next = (ir + 1) % ringCount;
			const a = iu * ringCount + ir;
			const b = (iu + 1) * ringCount + ir;
			const c = (iu + 1) * ringCount + next;
			const d = iu * ringCount + next;
			indices[ptr++] = a;
			indices[ptr++] = b;
			indices[ptr++] = c;
			indices[ptr++] = a;
			indices[ptr++] = c;
			indices[ptr++] = d;
		}
		indices[ptr++] = 0;
		indices[ptr++] = 7;
		indices[ptr++] = 1;
		indices[ptr++] = 1;
		indices[ptr++] = 7;
		indices[ptr++] = 6;
		indices[ptr++] = 1;
		indices[ptr++] = 6;
		indices[ptr++] = 2;
		indices[ptr++] = 2;
		indices[ptr++] = 6;
		indices[ptr++] = 5;
		indices[ptr++] = 2;
		indices[ptr++] = 5;
		indices[ptr++] = 3;
		indices[ptr++] = 3;
		indices[ptr++] = 5;
		indices[ptr++] = 4;
		const e0 = uSegs * ringCount;
		indices[ptr++] = e0 + 0;
		indices[ptr++] = e0 + 1;
		indices[ptr++] = e0 + 7;
		indices[ptr++] = e0 + 1;
		indices[ptr++] = e0 + 6;
		indices[ptr++] = e0 + 7;
		indices[ptr++] = e0 + 1;
		indices[ptr++] = e0 + 2;
		indices[ptr++] = e0 + 6;
		indices[ptr++] = e0 + 2;
		indices[ptr++] = e0 + 5;
		indices[ptr++] = e0 + 6;
		indices[ptr++] = e0 + 2;
		indices[ptr++] = e0 + 3;
		indices[ptr++] = e0 + 5;
		indices[ptr++] = e0 + 3;
		indices[ptr++] = e0 + 4;
		indices[ptr++] = e0 + 5;
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aPolar", new three.BufferAttribute(aPolar, 4));
		geo.setAttribute("aMeta", new three.BufferAttribute(aMeta, 4));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return finalizeClosedOutwardGeometry(geo);
	}
	function buildUnifiedSlashRibbonGeo(cfg, uSegs = 56, vSegs = 7) {
		const { outerRadius = 3.3400000000000003, width = .72, heightOffset = 0, domeArch = .35, lipFlareY = .28, spanStart = 0, spanEnd = 1, radialSpiral = 0, layerId = 3, styleId = 0, ribbonSlot = 0 } = cfg;
		const cols = uSegs + 1;
		const rows = vSegs + 1;
		const vertCount = cols * rows;
		const positions = new Float32Array(vertCount * 3);
		const normals = new Float32Array(vertCount * 3);
		const uvs = new Float32Array(vertCount * 2);
		const aPolar = new Float32Array(vertCount * 4);
		const aMeta = new Float32Array(vertCount * 4);
		const halfSpan = SLASH_BASE_SPAN_RAD * .5;
		const vTmp = new three.Vector3();
		for (let iu = 0; iu <= uSegs; iu++) {
			const uLocal = iu / uSegs;
			const u = spanStart + uLocal * (spanEnd - spanStart);
			const relTheta = -halfSpan + u * SLASH_BASE_SPAN_RAD;
			const theta = Math.PI * .5 + relTheta;
			const env = Math.pow(Math.sin(Math.pow(uLocal, .8) * Math.PI), .52);
			const localW = width * Math.max(.08, env);
			const rOuter = outerRadius + (uLocal - .5) * radialSpiral;
			const helicalY = .34 - u * .62 + Math.sin(u * Math.PI) * .14 + heightOffset;
			for (let iv = 0; iv <= vSegs; iv++) {
				const v = iv / vSegs;
				const r = rOuter - (1 - v) * localW;
				const arch = Math.sin(v * Math.PI) * domeArch * Math.sin(uLocal * Math.PI);
				const flare = Math.pow(v, 1.8) * lipFlareY * Math.sin(uLocal * Math.PI);
				const ly = helicalY + arch + flare;
				vTmp.set(Math.cos(theta) * r, ly, Math.sin(theta) * r).applyMatrix4(SLASH_TILT_MAT);
				const vi = iu * rows + iv;
				positions[vi * 3] = vTmp.x + SLASH_CENTER[0];
				positions[vi * 3 + 1] = vTmp.y + SLASH_CENTER[1];
				positions[vi * 3 + 2] = vTmp.z + SLASH_CENTER[2];
				const nr = Math.cos(v * Math.PI) * .45;
				vTmp.set(Math.cos(theta) * nr, .88, Math.sin(theta) * nr).normalize().applyMatrix4(SLASH_TILT_MAT);
				normals[vi * 3] = vTmp.x;
				normals[vi * 3 + 1] = vTmp.y;
				normals[vi * 3 + 2] = vTmp.z;
				uvs[vi * 2] = uLocal;
				uvs[vi * 2 + 1] = v;
				aPolar[vi * 4] = relTheta;
				aPolar[vi * 4 + 1] = r;
				aPolar[vi * 4 + 2] = ly;
				aPolar[vi * 4 + 3] = arch + flare;
				aMeta[vi * 4] = ribbonSlot;
				aMeta[vi * 4 + 1] = layerId;
				aMeta[vi * 4 + 2] = styleId;
				aMeta[vi * 4 + 3] = Math.sin(v * Math.PI);
			}
		}
		const indices = new Uint16Array(uSegs * vSegs * 6);
		let ptr = 0;
		for (let iu = 0; iu < uSegs; iu++) for (let iv = 0; iv < vSegs; iv++) {
			const a = iu * rows + iv;
			const b = (iu + 1) * rows + iv;
			const c = (iu + 1) * rows + (iv + 1);
			const d = iu * rows + (iv + 1);
			indices[ptr++] = a;
			indices[ptr++] = d;
			indices[ptr++] = b;
			indices[ptr++] = b;
			indices[ptr++] = d;
			indices[ptr++] = c;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aPolar", new three.BufferAttribute(aPolar, 4));
		geo.setAttribute("aMeta", new three.BufferAttribute(aMeta, 4));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		geo.computeVertexNormals();
		geo.computeBoundingSphere();
		return geo;
	}
	/**
	* Tight annular ground ring mesh (`r = 0.42..1.25 * R`) for `groundGougeScorchArc`:
	* Eliminates ~58% wasted GPU fragment overdraw vs a full 9.8x9.8m square quad!
	* Merged sequentially before `groundDustShockPlumes` in Batch 1 (`groundWakeMesh`) preserving exact draw order!
	*/
	function buildGroundWakeMergedGeo(annSegs = 40, curtainUSegs = 56, curtainVSegs = 5) {
		const halfSpan = SLASH_BASE_SPAN_RAD * .5;
		const gVerts = (annSegs + 1) * 2;
		const gPos = new Float32Array(gVerts * 3);
		const gUv = new Float32Array(gVerts * 2);
		const gPolar = new Float32Array(gVerts * 4);
		const gMeta = new Float32Array(gVerts * 4);
		for (let iu = 0; iu <= annSegs; iu++) {
			const u = iu / annSegs;
			const relTheta = -halfSpan + u * SLASH_BASE_SPAN_RAD;
			const theta = Math.PI * .5 + relTheta;
			const c = Math.cos(theta);
			const s = Math.sin(theta);
			for (let iv = 0; iv < 2; iv++) {
				const rNorm = iv === 0 ? .42 : 1.25;
				const r = SLASH_BASE_RADIUS * rNorm;
				const vi = iu * 2 + iv;
				gPos[vi * 3] = c * r;
				gPos[vi * 3 + 1] = .018;
				gPos[vi * 3 + 2] = s * r;
				gUv[vi * 2] = u;
				gUv[vi * 2 + 1] = rNorm;
				gPolar[vi * 4] = relTheta;
				gPolar[vi * 4 + 1] = r;
				gPolar[vi * 4 + 2] = .018;
				gPolar[vi * 4 + 3] = 0;
				gMeta[vi * 4] = 0;
				gMeta[vi * 4 + 1] = LAYER_INDEX.groundGougeScorchArc;
				gMeta[vi * 4 + 2] = rNorm;
				gMeta[vi * 4 + 3] = 0;
			}
		}
		const gIdx = new Uint16Array(annSegs * 6);
		let gp = 0;
		for (let iu = 0; iu < annSegs; iu++) {
			const a = iu * 2, b = a + 2, c = a + 3, d = a + 1;
			gIdx[gp++] = a;
			gIdx[gp++] = d;
			gIdx[gp++] = b;
			gIdx[gp++] = b;
			gIdx[gp++] = d;
			gIdx[gp++] = c;
		}
		const gGeo = new three.BufferGeometry();
		gGeo.setAttribute("position", new three.BufferAttribute(gPos, 3));
		gGeo.setAttribute("uv", new three.BufferAttribute(gUv, 2));
		gGeo.setAttribute("aPolar", new three.BufferAttribute(gPolar, 4));
		gGeo.setAttribute("aMeta", new three.BufferAttribute(gMeta, 4));
		gGeo.setIndex(new three.BufferAttribute(gIdx, 1));
		const dCols = curtainUSegs + 1;
		const dRows = curtainVSegs + 1;
		const dVerts = dCols * dRows;
		const dPos = new Float32Array(dVerts * 3);
		const dUv = new Float32Array(dVerts * 2);
		const dPolar = new Float32Array(dVerts * 4);
		const dMeta = new Float32Array(dVerts * 4);
		for (let iu = 0; iu <= curtainUSegs; iu++) {
			const u = iu / curtainUSegs;
			const relTheta = -halfSpan + u * SLASH_BASE_SPAN_RAD;
			const theta = Math.PI * .5 + relTheta;
			const env = Math.pow(Math.sin(u * Math.PI), .58);
			const c = Math.cos(theta);
			const s = Math.sin(theta);
			for (let iv = 0; iv <= curtainVSegs; iv++) {
				const v = iv / curtainVSegs;
				const rOff = (v * .88 - Math.pow(v, 2.5) * .14) * (.45 + .55 * env);
				const r = SLASH_BASE_RADIUS * .94 + rOff;
				const y = .02 + Math.sin(v * Math.PI * .78) * .62 * env;
				const vi = iu * dRows + iv;
				dPos[vi * 3] = c * r;
				dPos[vi * 3 + 1] = y;
				dPos[vi * 3 + 2] = s * r;
				dUv[vi * 2] = u;
				dUv[vi * 2 + 1] = v;
				dPolar[vi * 4] = relTheta;
				dPolar[vi * 4 + 1] = r;
				dPolar[vi * 4 + 2] = y;
				dPolar[vi * 4 + 3] = v;
				dMeta[vi * 4] = 1;
				dMeta[vi * 4 + 1] = LAYER_INDEX.groundDustShockPlumes;
				dMeta[vi * 4 + 2] = 0;
				dMeta[vi * 4 + 3] = 0;
			}
		}
		const dIdx = new Uint16Array(curtainUSegs * curtainVSegs * 6);
		let dp = 0;
		for (let iu = 0; iu < curtainUSegs; iu++) for (let iv = 0; iv < curtainVSegs; iv++) {
			const a = iu * dRows + iv;
			const b = (iu + 1) * dRows + iv;
			const c = (iu + 1) * dRows + (iv + 1);
			const d = iu * dRows + (iv + 1);
			dIdx[dp++] = a;
			dIdx[dp++] = d;
			dIdx[dp++] = b;
			dIdx[dp++] = b;
			dIdx[dp++] = d;
			dIdx[dp++] = c;
		}
		const dGeo = new three.BufferGeometry();
		dGeo.setAttribute("position", new three.BufferAttribute(dPos, 3));
		dGeo.setAttribute("uv", new three.BufferAttribute(dUv, 2));
		dGeo.setAttribute("aPolar", new three.BufferAttribute(dPolar, 4));
		dGeo.setAttribute("aMeta", new three.BufferAttribute(dMeta, 4));
		dGeo.setIndex(new three.BufferAttribute(dIdx, 1));
		return mergeIndexedGeometries([gGeo, dGeo]);
	}
	function buildOrganicSplatterBeadGeo(radialSegs = 8, ringSegs = 5) {
		const ringRows = ringSegs - 1;
		const vertCount = 2 + ringRows * radialSegs;
		const positions = new Float32Array(vertCount * 3);
		const uvs = new Float32Array(vertCount * 2);
		positions[0] = 0;
		positions[1] = .24;
		positions[2] = 0;
		uvs[0] = .5;
		uvs[1] = 1;
		const botIdx = vertCount - 1;
		positions[botIdx * 3] = 0;
		positions[botIdx * 3 + 1] = -.22;
		positions[botIdx * 3 + 2] = 0;
		uvs[botIdx * 2] = .5;
		uvs[botIdx * 2 + 1] = 0;
		for (let ih = 0; ih < ringRows; ih++) {
			const t = (ih + 1) / ringSegs;
			const phiV = t * Math.PI;
			const baseR = Math.sin(phiV) * .28;
			const y = Math.cos(phiV) * .23;
			for (let ir = 0; ir < radialSegs; ir++) {
				const ang = ir / radialSegs * Math.PI * 2;
				const r = baseR * (1 + .14 * Math.cos(ang * 2 + t * 1.4) + .08 * Math.sin(ang * 3 - t * 2.1));
				const vi = 1 + ih * radialSegs + ir;
				positions[vi * 3] = Math.cos(ang) * r * 1.18;
				positions[vi * 3 + 1] = y;
				positions[vi * 3 + 2] = Math.sin(ang) * r * .94;
				uvs[vi * 2] = ir / radialSegs;
				uvs[vi * 2 + 1] = 1 - t;
			}
		}
		const indices = new Uint16Array((radialSegs * 2 + (ringRows - 1) * radialSegs * 2) * 3);
		let ptr = 0;
		for (let ir = 0; ir < radialSegs; ir++) {
			const next = (ir + 1) % radialSegs;
			indices[ptr++] = 0;
			indices[ptr++] = 1 + next;
			indices[ptr++] = 1 + ir;
		}
		for (let ih = 0; ih < ringRows - 1; ih++) {
			const rowA = 1 + ih * radialSegs;
			const rowB = 1 + (ih + 1) * radialSegs;
			for (let ir = 0; ir < radialSegs; ir++) {
				const next = (ir + 1) % radialSegs;
				indices[ptr++] = rowA + ir;
				indices[ptr++] = rowA + next;
				indices[ptr++] = rowB + next;
				indices[ptr++] = rowA + ir;
				indices[ptr++] = rowB + next;
				indices[ptr++] = rowB + ir;
			}
		}
		const lastRow = 1 + (ringRows - 1) * radialSegs;
		for (let ir = 0; ir < radialSegs; ir++) {
			const next = (ir + 1) % radialSegs;
			indices[ptr++] = botIdx;
			indices[ptr++] = lastRow + ir;
			indices[ptr++] = lastRow + next;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return finalizeClosedOutwardGeometry(geo);
	}
	function buildWeldedDiamondShardGeo(frontLen = .46, rearLen = .64, halfW = .017, halfH = .017) {
		const positions = new Float32Array([
			frontLen,
			0,
			0,
			.08,
			halfH,
			0,
			.08,
			0,
			halfW,
			.08,
			-halfH,
			0,
			.08,
			0,
			-halfW,
			-rearLen,
			0,
			0
		]);
		const uvs = new Float32Array([
			1,
			.5,
			.55,
			1,
			.55,
			.5,
			.55,
			0,
			.55,
			.5,
			0,
			.5
		]);
		const indices = new Uint16Array([
			0,
			2,
			1,
			0,
			3,
			2,
			0,
			4,
			3,
			0,
			1,
			4,
			5,
			1,
			2,
			5,
			2,
			3,
			5,
			3,
			4,
			5,
			4,
			1
		]);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return finalizeClosedOutwardGeometry(geo);
	}
	function buildSupersonicShockArcGeo(arcSegs = 36) {
		const spanRad = 176 * Math.PI / 180;
		const cols = arcSegs + 1;
		const rows = 4;
		const vertCount = cols * rows;
		const positions = new Float32Array(vertCount * 3);
		const normals = new Float32Array(vertCount * 3);
		const uvs = new Float32Array(vertCount * 2);
		for (let iu = 0; iu <= arcSegs; iu++) {
			const u = iu / arcSegs;
			const ang = Math.PI * .5 + (u - .5) * spanRad;
			const c = Math.cos(ang);
			const s = Math.sin(ang);
			const env = Math.pow(Math.sin(u * Math.PI), .62);
			const bandW = .14 * Math.max(.06, env);
			const liftY = .09 * env;
			for (let iv = 0; iv < rows; iv++) {
				const v = iv / 3;
				const r = 1 - (1 - v) * bandW;
				const y = Math.sin(v * Math.PI) * liftY + (v - .5) * .04 * env;
				const vi = iu * rows + iv;
				positions[vi * 3] = c * r;
				positions[vi * 3 + 1] = y;
				positions[vi * 3 + 2] = s * r;
				normals[vi * 3] = c * .42;
				normals[vi * 3 + 1] = .9;
				normals[vi * 3 + 2] = s * .42;
				uvs[vi * 2] = u;
				uvs[vi * 2 + 1] = v;
			}
		}
		const indices = new Uint16Array(arcSegs * 3 * 6);
		let ptr = 0;
		for (let iu = 0; iu < arcSegs; iu++) for (let iv = 0; iv < 3; iv++) {
			const a = iu * rows + iv;
			const b = (iu + 1) * rows + iv;
			const c = (iu + 1) * rows + (iv + 1);
			const d = iu * rows + (iv + 1);
			indices[ptr++] = a;
			indices[ptr++] = d;
			indices[ptr++] = b;
			indices[ptr++] = b;
			indices[ptr++] = d;
			indices[ptr++] = c;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		geo.computeVertexNormals();
		return geo;
	}
	function build3DStarGlintGeo(isRift, slotId, layerId) {
		const spikes = isRift ? [
			[
				1,
				.1,
				0,
				1.95,
				.044
			],
			[
				-1,
				-.1,
				0,
				1.95,
				.044
			],
			[
				-.1,
				1,
				.06,
				.9,
				.036
			],
			[
				.1,
				-1,
				-.06,
				.76,
				.032
			],
			[
				0,
				.1,
				1,
				.72,
				.032
			],
			[
				0,
				-.1,
				-1,
				.72,
				.032
			]
		] : [
			[
				1,
				.08,
				0,
				1.38,
				.048
			],
			[
				-1,
				-.08,
				0,
				1.38,
				.048
			],
			[
				0,
				1,
				0,
				.98,
				.04
			],
			[
				0,
				-1,
				0,
				.98,
				.04
			],
			[
				0,
				0,
				1,
				.82,
				.036
			],
			[
				0,
				0,
				-1,
				.82,
				.036
			]
		];
		const geos = [];
		const dir = new three.Vector3();
		const quat = new three.Quaternion();
		const xAxis = new three.Vector3(1, 0, 0);
		const v = new three.Vector3();
		for (let s = 0; s < spikes.length; s++) {
			const [dx, dy, dz, len, rad] = spikes[s];
			dir.set(dx, dy, dz).normalize();
			quat.setFromUnitVectors(xAxis, dir);
			const g = buildWeldedDiamondShardGeo(len, rad * 1.4, rad, rad);
			const posAttr = g.attributes.position;
			const count = posAttr.count;
			const instA = new Float32Array(count * 4);
			const instB = new Float32Array(count * 4);
			const instC = new Float32Array(count * 4);
			const meta = new Float32Array(count * 4);
			for (let i = 0; i < count; i++) {
				v.fromBufferAttribute(posAttr, i).applyQuaternion(quat);
				posAttr.setXYZ(i, v.x, v.y, v.z);
				const dist = clamp01(v.length() / Math.max(.01, len));
				meta[i * 4] = slotId;
				meta[i * 4 + 1] = layerId;
				meta[i * 4 + 2] = dist;
				meta[i * 4 + 3] = 0;
			}
			g.setAttribute("aInstA", new three.BufferAttribute(instA, 4));
			g.setAttribute("aInstB", new three.BufferAttribute(instB, 4));
			g.setAttribute("aInstC", new three.BufferAttribute(instC, 4));
			g.setAttribute("aMeta", new three.BufferAttribute(meta, 4));
			g.computeVertexNormals();
			geos.push(g);
		}
		return mergeIndexedGeometries(geos);
	}
	function buildCurvedBrushFiberGeo(segs = 8, arcCurl = .82, baseHalfW = .018) {
		const vertCount = (segs + 1) * 2;
		const positions = new Float32Array(vertCount * 3);
		const normals = new Float32Array(vertCount * 3);
		const uvs = new Float32Array(vertCount * 2);
		for (let i = 0; i <= segs; i++) {
			const u = i / segs;
			const ang = (u - .5) * arcCurl;
			const taper = Math.pow(Math.sin(u * Math.PI), .65);
			const hw = baseHalfW * Math.max(.08, taper);
			const cx = Math.sin(ang);
			const cz = Math.cos(ang) - 1;
			const cy = taper * .06;
			const i0 = i * 2;
			positions[i0 * 3] = cx;
			positions[i0 * 3 + 1] = cy + hw;
			positions[i0 * 3 + 2] = cz;
			normals[i0 * 3] = 0;
			normals[i0 * 3 + 1] = 1;
			normals[i0 * 3 + 2] = 0;
			uvs[i0 * 2] = u;
			uvs[i0 * 2 + 1] = 0;
			const i1 = i0 + 1;
			positions[i1 * 3] = cx;
			positions[i1 * 3 + 1] = cy - hw;
			positions[i1 * 3 + 2] = cz;
			normals[i1 * 3] = 0;
			normals[i1 * 3 + 1] = 1;
			normals[i1 * 3 + 2] = 0;
			uvs[i1 * 2] = u;
			uvs[i1 * 2 + 1] = 1;
		}
		const indices = new Uint16Array(segs * 6);
		let ptr = 0;
		for (let i = 0; i < segs; i++) {
			const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
			indices[ptr++] = a;
			indices[ptr++] = c;
			indices[ptr++] = b;
			indices[ptr++] = b;
			indices[ptr++] = c;
			indices[ptr++] = d;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		return geo;
	}
	const GEOMETRY_POOL = /* @__PURE__ */ new Map();
	function acquireSharedGeometries(qualityName, seedVal) {
		const key = `${qualityName}:${seedVal >>> 0}`;
		const existing = GEOMETRY_POOL.get(key);
		if (existing) {
			existing.refCount += 1;
			return existing.geos;
		}
		const prof = QUALITY_PROFILES[qualityName] || QUALITY_PROFILES.high;
		const rng = mulberry32(seedVal >>> 0);
		const groundWakeGeo = buildGroundWakeMergedGeo(prof.groundAnnSegs, prof.shellUSegs, prof.dustVSegs);
		const unifiedRibbonGeo = mergeIndexedGeometries([
			buildUnifiedSlashRibbonGeo({
				outerRadius: 3.6,
				width: .8,
				heightOffset: .06,
				domeArch: .14,
				lipFlareY: .48,
				spanStart: .02,
				spanEnd: 1,
				radialSpiral: .16,
				layerId: LAYER_INDEX.outerPlasmaEdgeWave,
				styleId: 0,
				ribbonSlot: 0
			}, prof.shellUSegs, prof.shellVSegs),
			buildUnifiedSlashRibbonGeo({
				outerRadius: 3.06,
				width: 1.48,
				heightOffset: -.09,
				domeArch: .1,
				lipFlareY: -.1,
				spanStart: 0,
				spanEnd: .99,
				radialSpiral: -.08,
				layerId: LAYER_INDEX.calligraphicInkBackbone,
				styleId: 1,
				ribbonSlot: 1
			}, prof.shellUSegs, Math.max(5, prof.shellVSegs - 1)),
			buildUnifiedSlashRibbonGeo({
				outerRadius: 3.8200000000000003,
				width: 1.88,
				heightOffset: .1,
				domeArch: .86,
				lipFlareY: .24,
				spanStart: .04,
				spanEnd: .98,
				radialSpiral: .22,
				layerId: LAYER_INDEX.volumetricShockShell,
				styleId: 2,
				ribbonSlot: 2
			}, prof.shellUSegs, prof.shellVSegs),
			buildUnifiedSlashRibbonGeo({
				outerRadius: SLASH_BASE_RADIUS * .64,
				width: .11,
				heightOffset: .12,
				domeArch: .04,
				lipFlareY: .04,
				spanStart: .08,
				spanEnd: .92,
				radialSpiral: .08,
				layerId: LAYER_INDEX.innerHarmonicSpeedArcs,
				styleId: 3,
				ribbonSlot: 3
			}, Math.floor(prof.shellUSegs * .78), 3),
			buildUnifiedSlashRibbonGeo({
				outerRadius: SLASH_BASE_RADIUS * .51,
				width: .075,
				heightOffset: .24,
				domeArch: .03,
				lipFlareY: .03,
				spanStart: .14,
				spanEnd: .86,
				radialSpiral: -.06,
				layerId: LAYER_INDEX.innerHarmonicSpeedArcs,
				styleId: 3,
				ribbonSlot: 4
			}, Math.floor(prof.shellUSegs * .72), 3)
		]);
		const heroBladeGeo = buildSculptedBladeVolumeGeo({
			outerRadius: SLASH_BASE_RADIUS,
			maxWidth: 1.54,
			maxThick: .24,
			heightOffset: 0,
			camberArch: .16,
			layerId: LAYER_INDEX.coreRazorBladeArc,
			styleId: 0
		}, prof.bladeUSegs);
		const lacquerGeo = mergeIndexedGeometries([buildUnifiedSlashRibbonGeo({
			outerRadius: 3.12,
			width: 1.38,
			heightOffset: .1,
			domeArch: .24,
			lipFlareY: -.05,
			spanStart: .03,
			spanEnd: .99,
			radialSpiral: .14,
			layerId: LAYER_INDEX.lacquerPaintSlashRibbons,
			styleId: 0,
			ribbonSlot: 0
		}, prof.shellUSegs, prof.shellVSegs), buildUnifiedSlashRibbonGeo({
			outerRadius: 2.7,
			width: .72,
			heightOffset: .22,
			domeArch: .28,
			lipFlareY: .12,
			spanStart: .16,
			spanEnd: .92,
			radialSpiral: .2,
			layerId: LAYER_INDEX.lacquerPaintSlashRibbons,
			styleId: 0,
			ribbonSlot: 1
		}, Math.floor(prof.shellUSegs * .84), Math.max(5, prof.shellVSegs - 1))]);
		const suctionItems = [];
		for (let i = 0; i < prof.suctionRibbons; i++) suctionItems.push({
			ang0: i / prof.suctionRibbons * Math.PI * 2 + rng() * .4,
			tiltX: (rng() - .5) * 1.1,
			tiltZ: (rng() - .5) * 1.1,
			rStart: 1.35 + rng() * .75,
			spin: (3.8 + rng() * 2.4) * (i % 2 === 0 ? 1 : -1),
			scale: .72 + rng() * .42,
			isCyan: i % 2 === 0 ? 1 : 0
		});
		const sprayItems = [];
		for (let i = 0; i < prof.sprayDroplets; i++) {
			const cRoll = rng();
			const uArc = cRoll < .5 ? .42 + rng() * .2 : cRoll < .85 ? .72 + rng() * .22 : .2 + rng() * .16;
			const tier = rng();
			const baseScale = tier < .08 ? .2 + rng() * .07 : tier < .32 ? .12 + rng() * .07 : .055 + rng() * .055;
			const isOuter = rng() < .74;
			sprayItems.push({
				uArc,
				rOff: isOuter ? .24 + rng() * .68 : -1.28 + rng() * .45,
				yOff: (rng() - .42) * .58,
				outSpeed: 1.25 + rng() * 2.55,
				tanSpeed: 1.85 + rng() * 3.15,
				upVel: .45 + rng() * 1.65,
				gravity: 2.15 + rng() * 1.25,
				scale: baseScale,
				stretch: 1.02 + rng() * .28,
				roll: rng() * Math.PI * 2,
				tumble: (rng() - .5) * 4.5,
				life: .42 + rng() * .44,
				colorMode: rng() < .28 ? 4 : 3,
				normIdx: i / Math.max(1, prof.sprayDroplets)
			});
		}
		const fiberItems = [];
		for (let i = 0; i < prof.brushFibers; i++) {
			const isCyan = i % 3 === 0 ? 1 : 0;
			fiberItems.push({
				u0: .08 + rng() * .72,
				uSpeed: .48 + rng() * .42,
				rOff: isCyan > .5 ? .12 + rng() * .24 : -.52 + rng() * .55,
				yOff: (rng() - .45) * .32,
				scale: .55 + rng() * .62,
				roll: (rng() - .5) * .45,
				life: .34 + rng() * .28,
				isCyan
			});
		}
		const shardItems = [];
		for (let i = 0; i < prof.energyShards; i++) {
			const uArc = .14 + rng() * .8;
			shardItems.push({
				uArc,
				rOff: -.25 + rng() * .45,
				yOff: (rng() - .45) * .46,
				tanSpeed: 4.2 + rng() * 4.5,
				outSpeed: 1.2 + rng() * 2.4,
				upVel: (rng() - .35) * 2.2,
				len: .42 + rng() * .56,
				thick: .62 + rng() * .6,
				life: .28 + rng() * .36,
				colorSlot: rng()
			});
		}
		const emberItems = [];
		for (let i = 0; i < prof.emberAsh; i++) emberItems.push({
			uArc: .06 + rng() * .88,
			rOff: -.95 + rng() * 1.15,
			yOff: -.35 + rng() * .72,
			swirlSpeed: .45 + rng() * .85,
			riseVel: .62 + rng() * 1.15,
			radialDrift: .25 + rng() * .75,
			phase: rng() * Math.PI * 2,
			scale: .42 + rng() * .78,
			tDelay: .16 + rng() * .36,
			life: .65 + rng() * .62,
			colorMode: i % 3 === 0 ? 4 : i % 3 === 1 ? 5 : 6
		});
		const geos = {
			groundWakeGeo,
			unifiedRibbonGeo,
			heroBladeGeo,
			lacquerGeo,
			particleBeadsGeo: mergeIndexedGeometries([buildStaticGpuParticleBatch(buildOrganicSplatterBeadGeo(prof.dropRadial, prof.dropHeight), sprayItems, (d, _k, a, b, c, m) => {
				a[0] = d.uArc;
				a[1] = d.rOff;
				a[2] = d.yOff;
				a[3] = .11 + d.uArc * .14;
				b[0] = d.tanSpeed;
				b[1] = d.outSpeed;
				b[2] = d.upVel;
				b[3] = d.gravity;
				c[0] = d.scale;
				c[1] = d.stretch;
				c[2] = d.life;
				c[3] = d.roll;
				m[0] = 0;
				m[1] = d.colorMode;
				m[2] = d.normIdx;
				m[3] = d.tumble;
			}), buildStaticGpuParticleBatch(buildWeldedDiamondShardGeo(.085, .1, .026, .015), emberItems, (d, _k, a, b, c, m) => {
				a[0] = d.uArc;
				a[1] = d.rOff;
				a[2] = d.yOff;
				a[3] = d.tDelay;
				b[0] = d.swirlSpeed;
				b[1] = d.radialDrift;
				b[2] = d.riseVel;
				b[3] = d.phase;
				c[0] = d.scale;
				c[1] = 1.45;
				c[2] = d.life;
				c[3] = d.phase;
				m[0] = 1;
				m[1] = d.colorMode;
				m[2] = 0;
				m[3] = 0;
			})]),
			additiveDoubleGeo: mergeIndexedGeometries([buildStaticGpuParticleBatch(buildSupersonicShockArcGeo(prof.shockArcSegs), [
				{
					delay: 0,
					dur: .36,
					rStart: 3.18,
					rEnd: 4.55,
					yOff: .14,
					yawOff: 0
				},
				{
					delay: .03,
					dur: .4,
					rStart: 3.3,
					rEnd: 4.88,
					yOff: -.18,
					yawOff: .34
				},
				{
					delay: .06,
					dur: .34,
					rStart: 3.05,
					rEnd: 4.25,
					yOff: .42,
					yawOff: -.32
				}
			], (d, _k, a, b, c, m) => {
				a[0] = .16 + d.delay;
				a[1] = d.dur;
				a[2] = d.rStart;
				a[3] = d.rEnd;
				b[0] = d.yOff;
				b[1] = d.yawOff;
				b[2] = 0;
				b[3] = 0;
				c[0] = 0;
				c[1] = 0;
				c[2] = 0;
				c[3] = 0;
				m[0] = 1;
				m[1] = LAYER_INDEX.supersonicShockRings;
				m[2] = 1;
				m[3] = 0;
			}), buildStaticGpuParticleBatch(buildCurvedBrushFiberGeo(7, .82, .018), fiberItems, (d, _k, a, b, c, m) => {
				a[0] = d.u0;
				a[1] = d.uSpeed;
				a[2] = d.rOff;
				a[3] = .1 + d.u0 * .14;
				b[0] = d.yOff;
				b[1] = d.scale;
				b[2] = d.life;
				b[3] = d.roll;
				c[0] = d.isCyan;
				c[1] = 0;
				c[2] = 0;
				c[3] = 0;
				m[0] = 2;
				m[1] = LAYER_INDEX.bladeEdgeDryBrushFibers;
				m[2] = d.isCyan;
				m[3] = 0;
			})]),
			additiveFrontGeo: mergeIndexedGeometries([build3DStarGlintGeo(true, 1, LAYER_INDEX.dimensionalRiftFlare), buildStaticGpuParticleBatch(buildWeldedDiamondShardGeo(.46, .64, .017, .017), shardItems, (d, _k, a, b, c, m) => {
				const colorMode = d.colorSlot < .35 ? 0 : d.colorSlot < .72 ? 1 : 2;
				a[0] = d.uArc;
				a[1] = d.rOff;
				a[2] = d.yOff;
				a[3] = .11 + d.uArc * .14;
				b[0] = d.tanSpeed;
				b[1] = d.outSpeed;
				b[2] = d.upVel;
				b[3] = d.life;
				c[0] = d.len;
				c[1] = d.thick;
				c[2] = colorMode;
				c[3] = 0;
				m[0] = 2;
				m[1] = LAYER_INDEX.razorEnergyShards;
				m[2] = 0;
				m[3] = colorMode;
			})])
		};
		GEOMETRY_POOL.set(key, {
			geos,
			refCount: 1
		});
		return geos;
	}
	function releaseSharedGeometries(qualityName, seedVal) {
		const key = `${qualityName}:${seedVal >>> 0}`;
		const entry = GEOMETRY_POOL.get(key);
		if (!entry) return;
		entry.refCount -= 1;
		if (entry.refCount <= 0) {
			for (const g of Object.values(entry.geos)) g.dispose();
			GEOMETRY_POOL.delete(key);
		}
	}
	const COLOR_OUT_GLSL = `
uniform float uEncodeSrgb;
vec3 finalizeOutColor(vec3 col) {
  if (uEncodeSrgb > 0.5) {
    vec3 c = max(col, vec3(0.0));
    float maxC = max(c.r, max(c.g, c.b));
    if (maxC > 0.92) {
      float compressed = 0.92 + (maxC - 0.92) / (1.0 + (maxC - 0.92) * 0.85);
      c *= compressed / maxC;
    }
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }
  return col;
}
`;
	const SLASH_DEFORM_GLSL = `
uniform float uArcAngleScale;
uniform float uArcSpan;
uniform float uBladeVolume;
uniform float uSlashCenterY;
uniform mat3 uSlashTiltMat;
uniform mat3 uNormalDeltaMat;

vec3 evalDeformedSlashPos(vec4 polar, float thickBoost) {
  float theta = 1.57079633 + polar.x * uArcAngleScale;
  float r = polar.y * uArcSpan;
  float ly = polar.z + polar.w * thickBoost;
  return uSlashTiltMat * vec3(cos(theta) * r, ly, sin(theta) * r) + vec3(0.0, uSlashCenterY, 0.0);
}
`;
	const GPU_SLASH_EVAL_GLSL = `
void evalUnifiedSlashGPU(
  float u, float radius, float heightOffset, float arcScale, float spanScale,
  mat3 tiltMat, float centerY, out vec3 pos, out vec3 tanDir, out vec3 radDir
) {
  float halfSpan = 2.0943951 * arcScale;
  float theta = 1.57079633 - halfSpan + u * (halfSpan * 2.0);
  float r = radius * spanScale;
  float c = cos(theta);
  float s = sin(theta);
  float hy = (0.34 - u * 0.62) + sin(u * 3.14159265) * 0.14 + heightOffset;
  vec3 p0 = tiltMat * vec3(c * r, hy, s * r) + vec3(0.0, centerY, 0.0);
  p0.y = max(0.08, p0.y);
  pos = p0;

  // Analytical tangent derivative along sweep u!
  float dTheta = halfSpan * 2.0;
  float dHy = -0.62 + cos(u * 3.14159265) * 0.43982297;
  vec3 rawTan = tiltMat * vec3(-s * r * dTheta, dHy, c * r * dTheta);
  tanDir = normalize(rawTan);
  vec2 xz = vec2(p0.x, p0.z);
  float lenXZ = max(0.001, length(xz));
  radDir = vec3(xz.x / lenXZ, 0.0, xz.y / lenXZ);
}

mat3 alignXAxisToDir(vec3 dir, float roll) {
  vec3 x = normalize(dir);
  vec3 upRef = (abs(x.y) > 0.96) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 z0 = normalize(cross(x, upRef));
  vec3 y0 = cross(z0, x);
  float cr = cos(roll);
  float sr = sin(roll);
  vec3 y = y0 * cr + z0 * sr;
  vec3 z = z0 * cr - y0 * sr;
  return mat3(x, y, z);
}

mat3 eulerXYZMat(float rx, float ry, float rz) {
  float cx = cos(rx), sx = sin(rx);
  float cy = cos(ry), sy = sin(ry);
  float cz = cos(rz), sz = sin(rz);
  // Column-major R = Rx * Ry * Rz (matches Three.js default Euler('XYZ')!)
  return mat3(
    cy * cz, sx * sy * cz + cx * sz, -cx * sy * cz + sx * sz,
    -cy * sz, -sx * sy * sz + cx * cz, cx * sy * sz + sx * cz,
    sy, -sx * cy, cx * cy
  );
}

mat3 eulerYXZMat(float rx, float ry, float rz) {
  float cx = cos(rx), sx = sin(rx);
  float cy = cos(ry), sy = sin(ry);
  float cz = cos(rz), sz = sin(rz);
  return mat3(
    cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz,
    sy * cx, -sx, cy * cx
  );
}
`;
	const GROUND_WAKE_VERT = `
attribute vec4 aPolar;
attribute vec4 aMeta; // x=0(fissure) | 1(curtain)
uniform float uArcAngleScale;
uniform float uArcSpan;
uniform float uBladeVolume;
uniform float uSweepSign;  // +1.0 forehand right-to-left, -1.0 backhand left-to-right (always flat on y=0!)
uniform vec4 uGroundState; // x=head, y=cool, z=alpha, w=vis
uniform vec4 uDustState;   // x=head, y=expand, z=erosion, w=alpha*vis
varying vec2 vUv;
varying float vKind;

void main() {
  vUv = uv;
  vKind = aMeta.x;
  float activeW = (aMeta.x < 0.5) ? (uGroundState.z * uGroundState.w) : uDustState.w;
  if (activeW <= 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float theta = 1.57079633 + aPolar.x * uArcAngleScale * uSweepSign;
  vec3 pos;
  if (aMeta.x < 0.5) {
    float r = aPolar.y * uArcSpan;
    pos = vec3(cos(theta) * r, aPolar.z, sin(theta) * r);
  } else {
    float r = (aPolar.y + uDustState.y * (0.45 + 0.55 * aPolar.w)) * uArcSpan;
    float y = aPolar.z * (0.75 + 0.35 * uDustState.y) * (0.82 + 0.18 * uBladeVolume);
    pos = vec3(cos(theta) * r, y, sin(theta) * r);
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;
	const GROUND_WAKE_FRAG = `
uniform sampler2D uAtlas;
uniform float uTime;
uniform float uIntensity;
uniform float uInkContrast;
uniform vec4 uGroundState; // x=head, y=cool, z=alpha, w=vis
uniform vec4 uDustState;   // x=head, y=expand, z=erosion, w=alpha*vis
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorSplatter;
uniform vec3 uColorInk;
uniform vec3 uColorCyan;
uniform vec3 uColorWind;
${COLOR_OUT_GLSL}

varying vec2 vUv;
varying float vKind;

void main() {
  if (vKind < 0.5) {
    float uHead = uGroundState.x;
    float uCool = uGroundState.y;
    float uAlpha = uGroundState.z * uGroundState.w;
    if (uAlpha <= 0.004 || uHead <= 0.01) discard;

    float uArc = vUv.x;
    float rNorm = vUv.y;
    if (uArc > uHead) discard;

    float headEdge = 1.0 - smoothstep(max(0.0, uHead - 0.07), uHead, uArc);
    float arcEnds = smoothstep(0.0, 0.08, uArc) * (1.0 - smoothstep(0.92, 1.0, uArc));

    vec4 texA = texture2D(uAtlas, vec2(uArc * 2.40, rNorm * 1.85));
    vec4 texB = texture2D(uAtlas, vec2(uArc * 4.80 + 0.31, rNorm * 3.40));
    float voronoiCrack = texA.a * 0.65 + texB.a * 0.35;
    float brushStreak = texA.r;
    float flameNoise = texA.g;

    float distToGouge = abs(rNorm - (0.87 + (flameNoise - 0.5) * 0.08));
    float scorchBand = (1.0 - smoothstep(0.04, 0.24, distToGouge)) * smoothstep(0.24, 0.68, brushStreak * 0.65 + flameNoise * 0.45);
    float crackLine  = (1.0 - smoothstep(0.012, 0.095, distToGouge)) * smoothstep(0.46, 0.72, voronoiCrack);
    float outerShock = (1.0 - smoothstep(0.008, 0.055, abs(rNorm - (1.06 + uCool * 0.12)))) * smoothstep(0.32, 0.74, brushStreak);

    float coolFade = smoothstep(uCool * 0.92 - 0.10, uCool * 0.92 + 0.18, flameNoise * 0.62 + brushStreak * 0.38);
    float a = clamp((scorchBand * 0.85 + crackLine * 1.15 + outerShock * 0.45) * coolFade * arcEnds * headEdge, 0.0, 1.0) * uAlpha;
    if (a < 0.016) discard;

    float heat = clamp(1.0 - uCool * 1.35, 0.0, 1.0);
    vec3 charInk = uColorInk * (0.24 * clamp(uInkContrast, 0.3, 1.3));
    vec3 magma   = mix(uColorSplatter * 0.95, uColorPrimary * 1.25, heat);
    vec3 hotCore = mix(magma, uColorCore * 1.32, heat * smoothstep(0.56, 0.86, voronoiCrack));
    vec3 col = mix(charInk, hotCore, clamp(crackLine * (0.45 + heat * 0.75), 0.0, 1.0));
    col = mix(col, mix(uColorCyan * 0.72, uColorPrimary * 0.80, 0.45), outerShock * 0.55 * heat);

    gl_FragColor = vec4(finalizeOutColor(col * (0.85 + heat * 0.32 * uIntensity)), clamp(a * 0.88, 0.0, 0.88));
    return;
  }

  // Ground Wind-Shock Curtain (exact dual-octave sakuga wind teeth!)
  float dHead = uDustState.x;
  float dErode = uDustState.z;
  float dAlpha = uDustState.w;
  if (dAlpha <= 0.005 || dHead <= 0.01) discard;

  float u = vUv.x;
  float v = vUv.y;
  if (u > dHead) discard;

  float headFade = 1.0 - smoothstep(max(0.0, dHead - 0.09), dHead, u);
  float endFade = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.88, 1.0, u));
  vec4 texA = texture2D(uAtlas, vec2(u * 2.65 - uTime * 0.55, v * 1.15 - dErode * 0.45));
  vec4 texB = texture2D(uAtlas, vec2(u * 5.20 - uTime * 0.90, v * 1.80 + 0.27));
  float brush = mix(texA.r, texB.r, 0.38);
  float flame = mix(texA.g, texB.g, 0.36);

  float crestLine = clamp(0.46 + (flame - 0.5) * 0.58 + sin(u * 17.0 - uTime * 2.5) * 0.14 + (brush - 0.5) * 0.24, 0.14, 0.96);
  float topMask = 1.0 - smoothstep(crestLine - 0.08, crestLine + 0.06, v);
  float baseFade = smoothstep(0.0, 0.14, v);
  float erodeMask = smoothstep(dErode * 1.04 - 0.08, dErode * 1.04 + 0.10, brush * 0.54 + flame * 0.46 + (1.0 - v) * 0.20);

  float alpha = headFade * endFade * topMask * baseFade * erodeMask * dAlpha * 0.46;
  if (alpha < 0.014) discard;

  float rimLine = smoothstep(crestLine - 0.18, crestLine - 0.04, v);
  float streakBand = smoothstep(0.42, 0.58, brush);
  vec3 baseMist = mix(uColorInk * 0.36, uColorWind * 0.96, 0.62);
  vec3 midMist  = mix(baseMist, mix(uColorCyan * 0.78, uColorWind * 1.18, 0.45), streakBand * 0.74);
  vec3 goldRim  = mix(midMist, uColorPrimary * 0.98, smoothstep(0.30, 0.70, rimLine) * 0.56);

  gl_FragColor = vec4(finalizeOutColor(goldRim), clamp(alpha * 0.92, 0.0, 0.44));
}
`;
	const UNIFIED_RIBBON_VERT = `
attribute vec4 aPolar;
attribute vec4 aMeta; // x=slot(0..4), y=layerId, z=styleId(0..3), w=archWeight
${SLASH_DEFORM_GLSL}
uniform vec4 uRibbonState[5];
varying vec2 vUv;
varying vec4 vMeta;
varying vec4 vState;
varying vec3 vNormalW;
varying vec3 vViewDir;

vec4 fetchRibbonState(float slot) {
  int idx = int(slot + 0.5);
  if (idx == 0) return uRibbonState[0];
  if (idx == 1) return uRibbonState[1];
  if (idx == 2) return uRibbonState[2];
  if (idx == 3) return uRibbonState[3];
  return uRibbonState[4];
}

void main() {
  vec4 st = fetchRibbonState(aMeta.x);
  if (st.w <= 0.003) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vUv = uv;
  vMeta = aMeta;
  vState = st;

  vec3 pos = evalDeformedSlashPos(aPolar, (uBladeVolume - 1.0) * 0.35);
  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * (uNormalDeltaMat * normal));
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;
	const UNIFIED_RIBBON_FRAG = `
uniform sampler2D uAtlas;
uniform float uTime;
uniform float uIntensity;
uniform float uCyanBalance;
uniform float uInkContrast;
uniform float uWindStrength;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorCyan;
uniform vec3 uColorSplatter;
uniform vec3 uColorInk;
uniform vec3 uColorWind;
${COLOR_OUT_GLSL}

varying vec2 vUv;
varying vec4 vMeta;
varying vec4 vState;
varying vec3 vNormalW;
varying vec3 vViewDir;

void main() {
  float head = vState.x;
  float tail = vState.y;
  float erosion = vState.z;
  float envAlpha = vState.w;
  if (envAlpha <= 0.003) discard;

  float u = vUv.x;
  float v = vUv.y;
  float styleId = vMeta.z;

  float segSpan = max(0.06, head - tail);
  float uLocal = (u - tail) / segSpan;
  if (uLocal <= 0.0 || uLocal >= 1.0) discard;

  float endFade = smoothstep(0.0, 0.06, uLocal) * (1.0 - smoothstep(0.92, 1.0, uLocal));
  vec3 N = gl_FrontFacing ? normalize(vNormalW) : -normalize(vNormalW);
  float ndv = abs(dot(N, normalize(vViewDir)));

  // Style 0: Outer Electric-Cyan Plasma Cutting Rim (exact dual-octave flame silhouettes!)
  if (styleId < 0.5) {
    float cyanVis = smoothstep(0.0, 0.12, uCyanBalance);
    if (cyanVis <= 0.005) discard;

    vec4 tA = texture2D(uAtlas, vec2(u * 1.85 - uTime * 0.82, v * 1.15));
    vec4 tB = texture2D(uAtlas, vec2(u * 3.20 - uTime * 1.25, v * 1.80 + 0.31));
    float flame = mix(tA.g, tB.g, 0.35);
    float plasma = mix(tA.b, tB.b, 0.45);
    float brush = tA.r;

    float flameEdge = 0.22 + sin(u * 20.0 - uTime * 3.5) * 0.14 + (flame - 0.5) * 0.42;
    float outerFlame = 1.0 - smoothstep(clamp(flameEdge + 0.46, 0.35, 0.96), clamp(flameEdge + 0.56, 0.45, 1.0), v);
    float innerEdge = smoothstep(0.04, 0.18, v);
    float erodeMask = smoothstep(erosion * 1.12 - 0.06, erosion * 1.12 + 0.06, plasma * 0.55 + brush * 0.35 + (1.0 - v) * 0.35);

    float alpha = smoothstep(0.08, 0.28, innerEdge * outerFlame * erodeMask * endFade * envAlpha * cyanVis) * envAlpha * cyanVis;
    if (alpha < 0.02) discard;

    vec3 deepPlasma = mix(uColorInk * 0.35, uColorCyan * 0.58, 0.78);
    vec3 brightPlasma = uColorCyan * 1.14;
    vec3 hotEdge = mix(uColorCyan * 1.05, uColorCore, 0.86);

    float coreMask = smoothstep(0.08, 0.42, (1.0 - v) + plasma * 0.42);
    float hotMask = smoothstep(0.62, 0.86, (1.0 - v) * 0.85 + plasma * 0.48);
    vec3 col = mix(mix(deepPlasma, brightPlasma, coreMask), hotEdge, hotMask);

    gl_FragColor = vec4(finalizeOutColor(col * (uIntensity * (1.18 + hotMask * 0.28) * max(0.25, uCyanBalance))), clamp(alpha * 0.95, 0.0, 0.95));
    return;
  }

  // Style 1: Calligraphic Pitch-Black & Deep-Burgundy Sumi-e Ink Backbone (exact dual-octave brush!)
  if (styleId < 1.5) {
    float headPinch = pow(1.0 - smoothstep(0.68, 1.0, uLocal), 0.65);
    float tailPinch = pow(smoothstep(0.0, 0.22, uLocal), 0.65);
    float liveW = clamp(headPinch * tailPinch, 0.05, 1.0);
    float vP = 1.0 - (1.0 - v) / max(0.06, liveW);
    if (vP < 0.0) discard;

    vec4 tA = texture2D(uAtlas, vec2(u * 1.60 - uTime * 0.40, v * 1.25));
    vec4 tB = texture2D(uAtlas, vec2(u * 3.10 - uTime * 0.65, v * 2.10 + 0.17));
    float brush = mix(tA.r, tB.r, 0.40);
    float flame = tA.g;

    float tipQuiet = smoothstep(0.0, 0.22, uLocal) * (1.0 - smoothstep(0.80, 1.0, uLocal));
    float drySplit = 0.08 + ((1.0 - brush) * 0.48 + (flame - 0.5) * 0.22) * (0.28 + 0.72 * tipQuiet);
    float mask = (1.0 - smoothstep(0.86, 0.985, vP)) * smoothstep(drySplit, drySplit + 0.10, vP);
    float erodeMask = smoothstep(erosion * 1.08 - 0.06, erosion * 1.08 + 0.06, brush * 0.62 + flame * 0.34 + 0.10);

    float alpha = smoothstep(0.10, 0.28, mask * erodeMask * endFade) * envAlpha * clamp(uInkContrast, 0.2, 1.35);
    if (alpha < 0.02) discard;

    vec3 deepWine = mix(uColorInk * 0.18, uColorSplatter * 0.36, 0.48);
    vec3 col = mix(deepWine, uColorInk * 0.08, smoothstep(0.20, 0.72, vP + brush * 0.25));
    gl_FragColor = vec4(finalizeOutColor(col), clamp(alpha * 0.96, 0.0, 0.96));
    return;
  }

  // Style 2: Sculptural 3D Volumetric Supersonic Air-Rend Shock Shell (exact dual-octave airflow!)
  if (styleId < 2.5) {
    float windVis = smoothstep(0.0, 0.05, uWindStrength);
    if (windVis <= 0.005) discard;

    vec4 tWind = texture2D(uAtlas, vec2(u * 0.95 - uTime * 0.78, v * 1.45));
    vec4 tFine = texture2D(uAtlas, vec2(u * 2.15 - uTime * 1.15, v * 2.80 + 0.29));
    float streamlines = smoothstep(0.36, 0.80, tWind.b * 0.54 + tFine.r * 0.46);
    float jaggedInner = smoothstep(clamp(0.18 + (1.0 - tWind.g) * 0.38, 0.08, 0.62), clamp(0.32 + (1.0 - tWind.g) * 0.38, 0.22, 0.76), v);
    float outerSoft = 1.0 - smoothstep(0.76, 0.99, v);
    float fresnelRim = pow(1.0 - ndv, 1.65);
    float erodeMask = smoothstep(erosion * 1.05 - 0.08, erosion * 1.05 + 0.14, tWind.g * 0.58 + streamlines * 0.44);

    float alpha = (streamlines * 0.78 + fresnelRim * 0.48) * jaggedInner * outerSoft * erodeMask * endFade * envAlpha * (0.40 * uWindStrength);
    if (alpha < 0.014) discard;

    vec3 shellBase = mix(uColorWind * 1.08, uColorCyan * 0.86, 0.36 + fresnelRim * 0.45);
    vec3 shellRim  = mix(shellBase, uColorCore, fresnelRim * 0.56 * smoothstep(0.45, 0.92, v));
    gl_FragColor = vec4(finalizeOutColor(shellRim * (0.94 + fresnelRim * 0.34)), clamp(alpha, 0.0, 0.68));
    return;
  }

  // Style 3: Razor-Fine Concentric Golden Orbital Speed Filaments
  vec4 tFil = texture2D(uAtlas, vec2(u * 1.90 - uTime * 0.75, v * 1.40));
  float centerBand = 1.0 - abs(v * 2.0 - 1.0);
  float razorLine = smoothstep(0.22, 0.68, centerBand * (0.75 + tFil.r * 0.45));
  float erodeMask = smoothstep(erosion * 1.10 - 0.06, erosion * 1.10 + 0.08, tFil.r * 0.65 + tFil.g * 0.35 + 0.12);
  float alpha = razorLine * erodeMask * endFade * envAlpha;
  if (alpha < 0.02) discard;

  vec3 col = mix(uColorPrimary, uColorCore, smoothstep(0.45, 0.92, centerBand));
  gl_FragColor = vec4(finalizeOutColor(col * (uIntensity * 1.12)), clamp(alpha * 0.92, 0.0, 0.92));
}
`;
	const HERO_BLADE_VERT = `
attribute vec4 aPolar;
attribute vec4 aMeta;
${SLASH_DEFORM_GLSL}
uniform vec4 uState;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vNormalW;
varying vec3 vViewDir;

void main() {
  if (uState.w <= 0.003) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vUv = uv;
  vMeta = aMeta;

  vec3 pos = evalDeformedSlashPos(aPolar, uBladeVolume);
  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * (uNormalDeltaMat * normal));
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;
	const HERO_BLADE_FRAG = `
uniform sampler2D uAtlas;
uniform float uTime;
uniform float uIntensity;
uniform float uInkContrast;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorSplatter;
uniform vec3 uColorInk;
uniform vec4 uState;
${COLOR_OUT_GLSL}

varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vNormalW;
varying vec3 vViewDir;

void main() {
  float head = uState.x;
  float tail = uState.y;
  float erosion = uState.z;
  float envAlpha = uState.w;
  if (envAlpha <= 0.003) discard;

  float u = vUv.x;
  float v = vUv.y;

  float segSpan = max(0.06, head - tail);
  float uLocal = (u - tail) / segSpan;
  if (uLocal <= 0.0 || uLocal >= 1.0) discard;

  float headPinch = pow(1.0 - smoothstep(0.70, 1.0, uLocal), 0.58);
  float tailPinch = pow(smoothstep(0.0, 0.24, uLocal), 0.62);
  float liveW = clamp(headPinch * tailPinch, 0.06, 1.0);
  float vPinch = 1.0 - (1.0 - v) / max(0.06, liveW);
  if (vPinch < 0.0) discard;

  // Exact dual-octave sakuga brushwork on hero beveled blade!
  vec4 texMain = texture2D(uAtlas, vec2(u * 1.45 - uTime * 0.58, vPinch * 1.05));
  vec4 texFine = texture2D(uAtlas, vec2(u * 2.85 - uTime * 0.92, vPinch * 1.65 + 0.19));
  float brush = mix(texMain.r, texFine.r, 0.38);
  float flame = mix(texMain.g, texFine.g, 0.34);
  float ridge = texMain.b;

  float flameWave =
    sin(u * 18.0 - uTime * 3.2) * 0.10 +
    sin(u * 31.0 + 1.4) * 0.055 +
    (flame - 0.5) * 0.44 +
    (1.0 - brush) * 0.24;
  float innerCutEdge = clamp(0.16 + flameWave * (1.0 - vPinch * 0.45), 0.03, 0.72);
  float innerMask = smoothstep(innerCutEdge, innerCutEdge + 0.065, vPinch);
  float outerSharp = 1.0 - smoothstep(0.955, 1.0, vPinch);

  float streakField = brush * 0.58 + flame * 0.30 + smoothstep(0.76, 0.96, vPinch) * 0.32;
  float erodeCut = erosion * 1.14 + (1.0 - vPinch) * erosion * 0.40;
  float erodeMask = smoothstep(erodeCut - 0.05, erodeCut + 0.06, streakField);

  float endFade = smoothstep(0.0, 0.05, uLocal) * (1.0 - smoothstep(0.93, 1.0, uLocal));
  float alpha = smoothstep(0.08, 0.26, innerMask * outerSharp * erodeMask * endFade * envAlpha) * envAlpha;
  if (alpha < 0.02) discard;

  float edgeEnergy = clamp(vPinch + (brush - 0.5) * 0.24 + (uLocal > 0.65 ? 0.06 : 0.0), 0.0, 1.0);
  vec3 deepCrimson = mix(uColorInk * 0.22, uColorSplatter, 0.78);
  vec3 fieryAmber  = mix(uColorSplatter * 0.46 + uColorPrimary * 0.76, uColorPrimary, 0.62);
  vec3 creamGold   = mix(uColorPrimary, uColorCore, 0.48);

  float band1 = smoothstep(0.28, 0.38, edgeEnergy);
  float band2 = smoothstep(0.62, 0.72, edgeEnergy);
  float band3 = smoothstep(0.87, 0.95, edgeEnergy);

  vec3 col = mix(deepCrimson, fieryAmber, band1);
  col = mix(col, creamGold, band2);
  col = mix(col, uColorCore, band3);

  float inkCutTeeth = smoothstep(0.60, 0.76, (1.0 - brush) * (1.0 - vPinch * 0.62)) * (1.0 - band3) * clamp(uInkContrast, 0.0, 1.3);
  float innerOutline = (1.0 - smoothstep(innerCutEdge + 0.03, innerCutEdge + 0.14, vPinch)) * clamp(uInkContrast, 0.0, 1.3);
  col = mix(col, uColorInk * 0.14, clamp(innerOutline * 0.74 + inkCutTeeth * 0.56, 0.0, 0.84));

  vec3 N = normalize(vNormalW);
  float oneMinusNdv = 1.0 - abs(dot(N, normalize(vViewDir)));
  float bevelSheen = 0.86 + 0.18 * vMeta.z + 0.14 * oneMinusNdv * oneMinusNdv;
  float hotBoost = 0.94 + band3 * 0.34 + ridge * 0.10 * band2;

  gl_FragColor = vec4(finalizeOutColor(col * (uIntensity * hotBoost * bevelSheen)), clamp(alpha * 0.97, 0.0, 0.97));
}
`;
	const LACQUER_RIBBON_VERT = `
attribute vec4 aPolar;
attribute vec4 aMeta;
${SLASH_DEFORM_GLSL}
uniform vec4 uLacquerState[2];
varying vec2 vUv;
varying vec4 vMeta;
varying vec4 vState;
varying vec3 vNormalW;
varying vec3 vViewDir;

void main() {
  vec4 st = (aMeta.x < 0.5) ? uLacquerState[0] : uLacquerState[1];
  if (st.w <= 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vUv = uv;
  vMeta = aMeta;
  vState = st;

  vec3 pos = evalDeformedSlashPos(aPolar, (uBladeVolume - 1.0) * 0.30);
  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * (uNormalDeltaMat * normal));
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;
	const LACQUER_RIBBON_FRAG = `
uniform sampler2D uAtlas;
uniform float uTime;
uniform float uSplatterDensity;
uniform float uInkContrast;
uniform vec3 uColorSplatter;
uniform vec3 uColorPrimary;
uniform vec3 uColorInk;
${COLOR_OUT_GLSL}

varying vec2 vUv;
varying vec4 vMeta;
varying vec4 vState;
varying vec3 vNormalW;
varying vec3 vViewDir;

void main() {
  float head = vState.x;
  float tail = vState.y;
  float erosion = vState.z;
  float envAlpha = vState.w;
  if (envAlpha <= 0.004) discard;

  float u = vUv.x;
  float v = vUv.y;
  float segSpan = max(0.06, head - tail);
  float uLocal = (u - tail) / segSpan;
  if (uLocal <= 0.0 || uLocal >= 1.0) discard;

  float headPinch = pow(1.0 - smoothstep(0.68, 1.0, uLocal), 0.58);
  float tailPinch = pow(smoothstep(0.0, 0.24, uLocal), 0.62);
  float endSmooth = smoothstep(0.0, 0.06, uLocal) * (1.0 - smoothstep(0.92, 1.0, uLocal));
  float liveW = clamp(headPinch * tailPinch, 0.06, 1.0);
  float vP = 1.0 - (1.0 - v) / max(0.06, liveW);
  if (vP < 0.0) discard;

  float waveOff = vMeta.x * 0.37;
  vec4 tA = texture2D(uAtlas, vec2(u * 1.95 - uTime * 0.72 + waveOff, vP * 1.35));
  vec4 tB = texture2D(uAtlas, vec2(u * 3.80 - uTime * 1.15 - waveOff, vP * 2.25 + 0.21));
  float brush = mix(tA.r, tB.r, 0.36);
  float flame = mix(tA.g, tB.g, 0.38);
  float cellSplash = mix(tA.a, tB.a, 0.35);

  float tipQuiet = smoothstep(0.0, 0.22, uLocal) * (1.0 - smoothstep(0.80, 1.0, uLocal));
  float densBoost = mix(-0.16, 0.06, clamp(uSplatterDensity, 0.15, 1.0));
  float waveCurl = (sin(u * 8.5 - uTime * 3.0 + waveOff * 5.0) * 0.08 + (flame - 0.5) * 0.46) * (0.30 + 0.70 * tipQuiet);

  float innerCut = clamp(0.26 + waveCurl - densBoost, 0.08, 0.72);
  float outerCut = clamp(0.72 + (flame - 0.5) * 0.20 * tipQuiet - vMeta.x * 0.06, 0.48, 0.88);
  float bodyBand = smoothstep(innerCut, innerCut + 0.07, vP) * (1.0 - smoothstep(outerCut - 0.09, outerCut, vP));

  float splashField = flame * 0.48 + brush * 0.36 + (1.0 - cellSplash) * 0.22;
  float holeCut = 0.38 + erosion * 0.84 + (1.0 - vP) * (0.14 + erosion * 0.30) - densBoost * 0.85;
  float holeMask = smoothstep(holeCut, holeCut + 0.065, splashField);

  float alpha = smoothstep(0.10, 0.30, bodyBand * holeMask * endSmooth) * envAlpha;
  if (alpha < 0.02) discard;

  vec3 N = gl_FrontFacing ? normalize(vNormalW) : -normalize(vNormalW);
  float ndv = abs(dot(N, normalize(vViewDir)));

  vec3 deepCrimson = mix(uColorInk * 0.16, uColorSplatter * 0.36, 0.56);
  vec3 vividVermil = uColorSplatter * 1.18;
  vec3 hotLip      = mix(uColorSplatter * 1.15, uColorPrimary * 1.12, 0.58);

  float heatGrad = smoothstep(0.32, 0.72, vP + (brush - 0.5) * 0.24);
  float hotRim   = smoothstep(0.68, 0.86, vP + (1.0 - ndv) * 0.22 + flame * 0.16);
  vec3 col = mix(mix(deepCrimson, vividVermil, heatGrad), hotLip, hotRim * 0.58);

  float rimContour = (1.0 - smoothstep(holeCut + 0.02, holeCut + 0.15, splashField))
                   + (1.0 - smoothstep(innerCut + 0.02, innerCut + 0.13, vP));
  col = mix(col, uColorInk * 0.09, clamp(rimContour * 0.65 * clamp(uInkContrast, 0.2, 1.3), 0.0, 0.84));

  float maxCh = max(col.r, max(col.g, col.b));
  if (maxCh > 0.94) col *= (0.94 / maxCh);

  gl_FragColor = vec4(finalizeOutColor(col), clamp(alpha * 0.96, 0.0, 0.96));
}
`;
	const GPU_BEADS_EMBERS_VERT = `
attribute vec4 aInstA;
attribute vec4 aInstB;
attribute vec4 aInstC;
attribute vec4 aMeta; // x=0(bead) | 1(ember), y=colorMode, z=normIdx, w=tumble
uniform float uTv;
uniform float uCancelFade;
uniform float uArcAngleScale;
uniform float uArcSpan;
uniform float uSplatterDensity;
uniform float uIntensity;
uniform vec2 uGroupVis; // x=beadVis, y=emberVis
uniform float uSlashCenterY;
uniform mat3 uSlashTiltMat;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorSplatter;
uniform vec3 uColorInk;
${GPU_SLASH_EVAL_GLSL}

varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;

void main() {
  vKind = aMeta.x;
  float age = uTv - aInstA.w;
  float life = aInstC.z;
  float vis = (aMeta.x < 0.5) ? uGroupVis.x : uGroupVis.y;

  if (vis < 0.5 || uCancelFade <= 0.01 || age < 0.0 || age > life || (aMeta.x < 0.5 && aMeta.z > max(0.18, uSplatterDensity))) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  float u = age / life;
  vec3 basePos, tanDir, radDir;
  evalUnifiedSlashGPU(aInstA.x, 3.20 + aInstA.y, aInstA.z, uArcAngleScale, uArcSpan, uSlashTiltMat, uSlashCenterY, basePos, tanDir, radDir);

  vec3 worldOff;
  mat3 rotM;
  vec3 sc;

  if (aMeta.x < 0.5) {
    // Organic cel-ink splatter bead ballistic burst
    float drag = (1.0 - exp(-age * 2.35)) / 2.35;
    worldOff = basePos + tanDir * (aInstB.x * drag * uArcSpan) + radDir * (aInstB.y * drag * uArcSpan);
    worldOff.y = max(0.06, worldOff.y + aInstB.z * drag - 0.5 * aInstB.w * age * age);

    vec3 launchDir = normalize(tanDir * aInstB.x + radDir * aInstB.y + vec3(0.0, aInstB.z * 0.35, 0.0));
    float tumb = age * aMeta.w;
    rotM = alignXAxisToDir(launchDir, 0.0) * eulerXYZMat(aInstC.w + tumb, tumb * 0.35, tumb * 0.25);

    float pop = 1.0 - pow(2.0, -10.0 * min(1.0, u * 9.5));
    float shrink = pow(1.0 - smoothstep(0.45, 1.0, u), 0.72);
    float s = aInstC.x * pop * shrink;
    sc = vec3(s * aInstC.y, s * 0.85, s * 0.85);
    vAlpha = uCancelFade;
    vColor = (aMeta.y > 3.5) ? (uColorInk * 0.35) : mix(uColorSplatter, uColorPrimary, fract(aMeta.z * 11.3) * 0.16);
  } else {
    // Rising molten ember & curling ink ash vortex
    float phase = aInstB.w;
    float swirl = sin(age * 4.2 + phase) * 0.24;
    worldOff = basePos + tanDir * (aInstB.x * age * uArcSpan) + radDir * ((aInstB.y * age + swirl) * uArcSpan);
    worldOff.y += aInstB.z * age + cos(age * 3.6 + phase) * 0.14;

    rotM = eulerYXZMat(age * 3.1 + phase, age * 4.4, age * 2.2);
    float env = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.55, 1.0, u));
    float s = aInstC.x * env;
    sc = vec3(s * 1.45, s * 0.88, s * 0.88);
    vAlpha = uCancelFade;
    if (aMeta.y < 4.5) vColor = uColorInk * 0.32;
    else if (aMeta.y < 5.5) vColor = mix(uColorPrimary, uColorCore, 0.38) * (1.24 * uIntensity);
    else vColor = mix(uColorSplatter, uColorPrimary, 0.32) * (1.24 * uIntensity);
  }

  vec3 localPos = worldOff + rotM * (position * sc);
  vec4 wp = modelMatrix * vec4(localPos, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * (rotM * normal));
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const GPU_BEADS_EMBERS_FRAG = `
uniform vec3 uColorInk;
${COLOR_OUT_GLSL}
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;

void main() {
  if (vAlpha <= 0.005) discard;
  if (vKind < 0.5) {
    vec3 N = normalize(vNormalW);
    float ndl = dot(N, normalize(vec3(0.30, 0.85, 0.45)));
    float ndv = abs(dot(N, normalize(vViewDir)));
    vec3 dark = mix(uColorInk * 0.18, vColor * 0.36, 0.54);
    vec3 col = mix(dark, vColor * 1.12, smoothstep(-0.10, 0.20, ndl));
    float inkEdge = smoothstep(0.42, 0.68, 1.0 - ndv);
    col = mix(col, uColorInk * 0.10, inkEdge * 0.82);
    float maxCh = max(col.r, max(col.g, col.b));
    if (maxCh > 0.90) col *= (0.90 / maxCh);
    gl_FragColor = vec4(finalizeOutColor(col), clamp(vAlpha * 0.97, 0.0, 0.97));
    return;
  }
  gl_FragColor = vec4(finalizeOutColor(vColor), clamp(vAlpha * 0.96, 0.0, 0.96));
}
`;
	const GPU_ADDITIVE_DOUBLE_VERT = `
attribute vec4 aInstA;
attribute vec4 aInstB;
attribute vec4 aInstC;
attribute vec4 aMeta; // x=1(shockArc) | 2(fiber), z=isCyan
uniform float uTv;
uniform float uCancelFade;
uniform float uArcAngleScale;
uniform float uArcSpan;
uniform float uIntensity;
uniform float uCyanBalance;
uniform float uSlashCenterY;
uniform vec2 uGroupVis; // x=shockVis, y=fiberVis
uniform mat3 uSlashTiltMat;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorCyan;
${GPU_SLASH_EVAL_GLSL}

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vErode;

void main() {
  vKind = aMeta.x;
  vUv = uv;
  vErode = 0.0;

  if (uCancelFade <= 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  vec3 localPos;
  if (aMeta.x < 1.5) {
    // Slot 1: Scalloped Tilted Supersonic Mach Shock-Wave Crescent Arcs
    float age = uTv - aInstA.x;
    float dur = aInstA.y;
    if (uGroupVis.x < 0.5 || age < 0.0 || age > dur) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }
    float u = age / dur;
    float easeQ = 1.0 - pow(1.0 - u, 4.0);
    float rad = (aInstA.z + (aInstA.w - aInstA.z) * easeQ) * uArcSpan;
    float yaw = aInstB.y + u * 0.24;
    float cy = cos(yaw), sy = sin(yaw);
    mat3 yawM = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);
    vec3 scaled = position * vec3(rad, 1.0 + u * 0.45, rad);
    localPos = vec3(0.0, uSlashCenterY + aInstB.x, 0.0) + uSlashTiltMat * (yawM * scaled);
    localPos.y = max(0.08, localPos.y);
    vAlpha = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.30, 1.0, u)) * uCancelFade;
    vErode = smoothstep(0.22, 1.0, u);
    vColor = uColorCyan * (0.96 * uIntensity * 0.92);
  } else {
    // Slot 2: Host-Locked Blade-Edge Dry-Brush Hairlines
    float age = uTv - aInstA.w;
    float life = aInstB.z;
    if (uGroupVis.y < 0.5 || age < 0.0 || age > life || (aMeta.z > 0.5 && uCyanBalance < 0.05)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }
    float u = age / life;
    float uNow = min(0.98, aInstA.x + age * aInstA.y);
    vec3 fPos, fTan, fRad;
    evalUnifiedSlashGPU(uNow, 3.20 + aInstA.z, aInstB.x, uArcAngleScale, uArcSpan, uSlashTiltMat, uSlashCenterY, fPos, fTan, fRad);
    mat3 rotM = alignXAxisToDir(fTan, aInstB.w);
    float env = smoothstep(0.0, 0.16, u) * (1.0 - smoothstep(0.45, 1.0, u));
    float sx = aInstB.y * (0.65 + 0.55 * env);
    float sy = 0.72 + 0.35 * env;
    localPos = fPos + rotM * (position * vec3(sx, sy, sy));
    vAlpha = uCancelFade;
    vColor = ((aMeta.z > 0.5) ? mix(uColorCyan, uColorCore, 0.45) : mix(uColorPrimary, uColorCore, 0.58)) * (1.24 * uIntensity);
  }

  gl_Position = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
}
`;
	const GPU_ADDITIVE_DOUBLE_FRAG = `
uniform sampler2D uAtlas;
uniform float uTime;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorCyan;
${COLOR_OUT_GLSL}

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vErode;

void main() {
  if (vAlpha <= 0.005) discard;
  if (vKind > 0.5 && vKind < 1.5) {
    float u = vUv.x;
    float v = vUv.y;
    vec4 tex = texture2D(uAtlas, vec2(u * 2.2 - uTime * 0.95, v * 1.3));
    float endTaper = smoothstep(0.0, 0.16, u) * (1.0 - smoothstep(0.84, 1.0, u));
    float band = smoothstep(0.04, 0.38, v) * (1.0 - smoothstep(0.76, 1.0, v));
    float streaks = smoothstep(0.24 + vErode * 0.72, 0.44 + vErode * 0.72, tex.r * 0.56 + tex.b * 0.44 + 0.12);
    float a = endTaper * band * streaks * vAlpha;
    if (a < 0.015) discard;
    vec3 col = mix(uColorCyan * 0.96, uColorCore, smoothstep(0.45, 0.92, v) * 0.65) * (uIntensity * 0.92);
    gl_FragColor = vec4(finalizeOutColor(col), clamp(a * 0.58, 0.0, 0.58));
    return;
  }

  float mask = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
  mask *= smoothstep(0.06, 0.65, 1.0 - abs(vUv.y * 2.0 - 1.0));
  float a = mask * vAlpha;
  if (a < 0.014) discard;
  gl_FragColor = vec4(finalizeOutColor(vColor), clamp(a, 0.0, 0.96));
}
`;
	const GPU_ADDITIVE_FRONT_VERT = `
attribute vec4 aInstA;
attribute vec4 aInstB;
attribute vec4 aInstC;
attribute vec4 aMeta; // x=1(riftFlare) | 2(shards), z=dist(star), w=colorMode
uniform float uTv;
uniform float uCancelFade;
uniform float uArcAngleScale;
uniform float uArcSpan;
uniform float uIntensity;
uniform float uSlashCenterY;
uniform vec2 uGroupVis; // x=riftVis, y=shardVis
uniform mat3 uSlashTiltMat;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorCyan;
${GPU_SLASH_EVAL_GLSL}

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vDist;

void main() {
  vKind = aMeta.x;
  vUv = uv;
  vDist = aMeta.z;

  if (uCancelFade <= 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  vec3 localPos;
  if (aMeta.x < 1.5) {
    // Slot 1: Apex 3D Dimensional Rift Flare (tv = 0.17..0.36)
    float age = uTv - 0.17;
    if (uGroupVis.x < 0.5 || age < 0.0 || age > 0.19) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }
    float u = age / 0.19;
    vec3 rPos, rTan, rRad;
    evalUnifiedSlashGPU(0.50, 3.20, 0.04, uArcAngleScale, uArcSpan, uSlashTiltMat, uSlashCenterY, rPos, rTan, rRad);
    float snap = 1.0 - pow(2.0, -10.0 * min(1.0, u * 7.5));
    float thin = pow(1.0 - smoothstep(0.24, 1.0, u), 1.45);
    float sx = (0.58 + 0.52 * snap) * uArcSpan;
    float syz = (0.50 + 0.52 * snap) * max(0.16, thin);
    mat3 rotM = alignXAxisToDir(rTan, 0.0);
    localPos = rPos + rotM * (position * vec3(sx, syz, syz));
    vAlpha = smoothstep(0.0, 0.10, u) * thin * uCancelFade;
    float lum = 1.62 * (0.65 + 0.50 * thin);
    vColor = mix(uColorCore, mix(uColorCyan, uColorPrimary, 0.42), smoothstep(0.50, 0.98, vDist) * 0.48)
           * (lum * uIntensity * (1.55 - vDist * 0.18));
  } else {
    // Slot 2: Supersonic Velocity-Stretched Razor Energy Shards
    float age = uTv - aInstA.w;
    float life = aInstB.w;
    if (uGroupVis.y < 0.5 || age < 0.0 || age > life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }
    float u = age / life;
    vec3 sPos, sTan, sRad;
    evalUnifiedSlashGPU(aInstA.x, 3.20 + aInstA.y, aInstA.z, uArcAngleScale, uArcSpan, uSlashTiltMat, uSlashCenterY, sPos, sTan, sRad);
    float drag = (1.0 - exp(-age * 3.0)) / 3.0;
    vec3 wPos = sPos + sTan * (aInstB.x * drag * uArcSpan) + sRad * (aInstB.y * drag * uArcSpan);
    wPos.y = max(0.06, wPos.y + aInstB.z * drag - 0.45 * age * age);
    vec3 dir = normalize(sTan * aInstB.x + sRad * aInstB.y + vec3(0.0, aInstB.z * 0.5, 0.0));
    mat3 rotM = alignXAxisToDir(dir, 0.0);
    float env = (1.0 - pow(2.0, -10.0 * min(1.0, u * 9.0))) * (1.0 - smoothstep(0.32, 1.0, u));
    vec3 sc = vec3(aInstC.x * (0.55 + 0.85 * env), aInstC.y * env, aInstC.y * env);
    localPos = wPos + rotM * (position * sc);
    vAlpha = uCancelFade;
    vec3 baseC = (aMeta.w < 0.5) ? uColorCore
               : ((aMeta.w < 1.5) ? mix(uColorPrimary, uColorCore, 0.42) : mix(uColorCyan, uColorCore, 0.38));
    vColor = baseC * (1.38 * uIntensity);
  }

  gl_Position = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
}
`;
	const GPU_ADDITIVE_FRONT_FRAG = `
${COLOR_OUT_GLSL}
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vDist;

void main() {
  if (vAlpha <= 0.004) discard;
  float a;
  if (vKind < 1.5) {
    a = pow(1.0 - smoothstep(0.04, 1.0, clamp(vDist, 0.0, 1.0)), 1.65) * vAlpha;
  } else {
    a = smoothstep(0.0, 0.30, vUv.x) * vAlpha;
  }
  if (a < 0.015) discard;
  gl_FragColor = vec4(finalizeOutColor(vColor), clamp(a, 0.0, 0.96));
}
`;
	const BUILTIN_FS_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
	const BUILTIN_EXTRACT_FRAG = `
uniform sampler2D tInput;
uniform vec2 uTexelSize;
varying vec2 vUv;
vec3 san(vec3 c){ return vec3((c.r>=0.0&&c.r<65000.0)?c.r:0.0,(c.g>=0.0&&c.g<65000.0)?c.g:0.0,(c.b>=0.0&&c.b<65000.0)?c.b:0.0); }
vec3 ex(vec3 raw){
  vec3 c = san(raw);
  float peak = max(c.r, max(c.g, c.b));
  float w = smoothstep(0.52, 1.08, peak);
  return (c / (1.0 + max(0.0, peak - 1.15) * 0.68)) * w;
}
void main(){
  vec2 h = uTexelSize * 0.5;
  vec3 s = ex(texture2D(tInput, vUv + vec2(-h.x, -h.y)).rgb)
         + ex(texture2D(tInput, vUv + vec2( h.x, -h.y)).rgb)
         + ex(texture2D(tInput, vUv + vec2(-h.x,  h.y)).rgb)
         + ex(texture2D(tInput, vUv + vec2( h.x,  h.y)).rgb);
  gl_FragColor = vec4(s * 0.25, 1.0);
}`;
	const BUILTIN_KAWASE_FRAG = `
uniform sampler2D tInput;
uniform vec2 uOffset;
varying vec2 vUv;
void main(){
  vec3 s = texture2D(tInput, vUv).rgb * 0.28;
  s += texture2D(tInput, vUv + vec2(-uOffset.x, -uOffset.y)).rgb * 0.18;
  s += texture2D(tInput, vUv + vec2( uOffset.x, -uOffset.y)).rgb * 0.18;
  s += texture2D(tInput, vUv + vec2(-uOffset.x,  uOffset.y)).rgb * 0.18;
  s += texture2D(tInput, vUv + vec2( uOffset.x,  uOffset.y)).rgb * 0.18;
  gl_FragColor = vec4(max(s, vec3(0.0)), 1.0);
}`;
	const BUILTIN_COMP_FRAG = `
uniform sampler2D tBase;
uniform sampler2D tTight;
uniform sampler2D tMid;
uniform sampler2D tWide;
uniform float uGlowStrength;
uniform float uLightBgScale;
varying vec2 vUv;
vec3 san(vec3 c){ return vec3((c.r>=0.0&&c.r<65000.0)?c.r:0.0,(c.g>=0.0&&c.g<65000.0)?c.g:0.0,(c.b>=0.0&&c.b<65000.0)?c.b:0.0); }
void main(){
  vec4 b = texture2D(tBase, vUv);
  vec3 col = san(b.rgb);
  vec3 glow = vec3(0.0);
  if (uGlowStrength > 0.001) {
    glow = (texture2D(tTight, vUv).rgb * 0.56 + texture2D(tMid, vUv).rgb * 0.24 + texture2D(tWide, vUv).rgb * 0.06)
         * (uGlowStrength * uLightBgScale);
    col += glow;
  }
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.92) {
    float compressed = 0.92 + (maxC - 0.92) / (1.0 + (maxC - 0.92) * 0.85);
    col *= compressed / maxC;
  }
  col = clamp(col, 0.0, 1.0);
  float outA = clamp(max(b.a, max(glow.r, max(glow.g, glow.b))), 0.0, 1.0);
  vec3 srgb = mix(col * 12.92, 1.055 * pow(max(col, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), col));
  gl_FragColor = vec4(srgb, outA);
}`;
	function createInternalGlowHelper(renderer, maxPyramidDim = 640) {
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute([
			-1,
			-1,
			0,
			3,
			-1,
			0,
			-1,
			3,
			0
		], 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute([
			0,
			0,
			2,
			0,
			0,
			2
		], 2));
		const sc = new three.Scene();
		const cam = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		const exMat = new three.ShaderMaterial({
			vertexShader: BUILTIN_FS_VERT,
			fragmentShader: BUILTIN_EXTRACT_FRAG,
			uniforms: {
				tInput: { value: null },
				uTexelSize: { value: new three.Vector2(1 / 1280, 1 / 720) }
			},
			depthTest: false,
			depthWrite: false,
			fog: false,
			toneMapped: false
		});
		const kwMat = new three.ShaderMaterial({
			vertexShader: BUILTIN_FS_VERT,
			fragmentShader: BUILTIN_KAWASE_FRAG,
			uniforms: {
				tInput: { value: null },
				uOffset: { value: new three.Vector2(1 / 640, 1 / 360) }
			},
			depthTest: false,
			depthWrite: false,
			fog: false,
			toneMapped: false
		});
		const cpMat = new three.ShaderMaterial({
			vertexShader: BUILTIN_FS_VERT,
			fragmentShader: BUILTIN_COMP_FRAG,
			uniforms: {
				tBase: { value: null },
				tTight: { value: null },
				tMid: { value: null },
				tWide: { value: null },
				uGlowStrength: { value: 1 },
				uLightBgScale: { value: 1 }
			},
			depthTest: false,
			depthWrite: false,
			fog: false,
			toneMapped: false
		});
		const mesh = new three.Mesh(geo, exMat);
		mesh.frustumCulled = false;
		sc.add(mesh);
		const gl = renderer && typeof renderer.getContext === "function" ? renderer.getContext() : null;
		const isW2 = Boolean(renderer?.capabilities?.isWebGL2);
		const type = (gl ? isW2 ? Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")) : Boolean(gl.getExtension("EXT_color_buffer_half_float") && gl.getExtension("OES_texture_half_float_linear")) : false) ? three.HalfFloatType : three.UnsignedByteType;
		const mk = (w, h, depth) => new three.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
			type,
			format: three.RGBAFormat,
			minFilter: three.LinearFilter,
			magFilter: three.LinearFilter,
			depthBuffer: depth,
			stencilBuffer: false
		});
		let targets = null;
		let tw = 0, th = 0, cap = maxPyramidDim;
		const savedViewport = new three.Vector4();
		const savedScissor = new three.Vector4();
		const savedClearCol = new three.Color();
		const savedVis = [];
		const autoBackdrop = [];
		function ensureSize(w, h, desiredCap) {
			const nextCap = Math.max(128, desiredCap || cap);
			if (targets && tw === w && th === h && cap === nextCap) return;
			if (targets) Object.values(targets).forEach((t) => t && typeof t.dispose === "function" && t.dispose());
			tw = w;
			th = h;
			cap = nextCap;
			let w1 = Math.max(2, w >> 1), h1 = Math.max(2, h >> 1);
			const mx = Math.max(w1, h1);
			if (mx > cap) {
				const r = cap / mx;
				w1 = Math.max(2, Math.floor(w1 * r));
				h1 = Math.max(2, Math.floor(h1 * r));
			}
			const w2 = Math.max(2, w1 >> 1), h2 = Math.max(2, h1 >> 1);
			const w3 = Math.max(2, w2 >> 1), h3 = Math.max(2, h2 >> 1);
			targets = {
				base: mk(w, h, true),
				vfxOnly: null,
				t1a: mk(w1, h1, false),
				t1b: mk(w1, h1, false),
				t2: mk(w2, h2, false),
				t3: mk(w3, h3, false),
				s: [
					[w1, h1],
					[w2, h2],
					[w3, h3]
				]
			};
		}
		return {
			async prewarmShaders() {
				const mats = [
					exMat,
					kwMat,
					cpMat
				];
				for (let i = 0; i < mats.length; i++) {
					mesh.material = mats[i];
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(sc, cam);
					else if (typeof renderer.compile === "function") renderer.compile(sc, cam);
				}
			},
			render(scene, camera, vfxGroup, glowStrength, rw, rh, desiredCap, prevRT, prevFace, prevMip, opts = {}) {
				ensureSize(Math.max(2, Math.floor(rw)), Math.max(2, Math.floor(rh)), desiredCap);
				const prevAutoClear = renderer.autoClear;
				const prevScissorTest = renderer.getScissorTest();
				const prevToneMapping = renderer.toneMapping;
				renderer.getViewport(savedViewport);
				renderer.getScissor(savedScissor);
				renderer.getClearColor(savedClearCol);
				const prevClearAlpha = renderer.getClearAlpha();
				renderer.autoClear = true;
				renderer.setScissorTest(false);
				renderer.toneMapping = three.NoToneMapping;
				try {
					renderer.setRenderTarget(targets.base);
					renderer.clear(true, true, false);
					renderer.render(scene, camera);
					let brightSrc = targets.base.texture;
					let srcW = tw, srcH = th;
					const bg = scene.background;
					const autoBright = Boolean(bg && bg.isColor && Math.max(bg.r, bg.g, bg.b) > .25);
					const isolateVfx = opts.isolateVfx !== void 0 ? Boolean(opts.isolateVfx) : autoBright;
					if (isolateVfx) {
						if (!targets.vfxOnly) targets.vfxOnly = mk(targets.s[0][0], targets.s[0][1], true);
						let bgObjs = opts.backdropObjects;
						if (!bgObjs) {
							autoBackdrop.length = 0;
							for (let i = 0; i < scene.children.length; i++) {
								const child = scene.children[i];
								if (child === vfxGroup) continue;
								let containsVfx = false;
								let p = vfxGroup ? vfxGroup.parent : null;
								while (p) {
									if (p === child) {
										containsVfx = true;
										break;
									}
									p = p.parent;
								}
								if (!containsVfx) autoBackdrop.push(child);
							}
							bgObjs = autoBackdrop;
						}
						savedVis.length = bgObjs.length;
						for (let i = 0; i < bgObjs.length; i++) {
							savedVis[i] = bgObjs[i].visible;
							bgObjs[i].visible = false;
						}
						const prevBg = scene.background;
						scene.background = null;
						try {
							renderer.setClearColor(0, 0);
							renderer.setRenderTarget(targets.vfxOnly);
							renderer.clear(true, true, false);
							renderer.render(scene, camera);
						} finally {
							scene.background = prevBg;
							for (let i = 0; i < bgObjs.length; i++) bgObjs[i].visible = savedVis[i];
							renderer.setClearColor(savedClearCol, prevClearAlpha);
						}
						brightSrc = targets.vfxOnly.texture;
						srcW = targets.vfxOnly.width;
						srcH = targets.vfxOnly.height;
					}
					const [w1, h1] = targets.s[0], [w2, h2] = targets.s[1];
					exMat.uniforms.tInput.value = brightSrc;
					exMat.uniforms.uTexelSize.value.set(1 / srcW, 1 / srcH);
					mesh.material = exMat;
					renderer.setRenderTarget(targets.t1a);
					renderer.render(sc, cam);
					kwMat.uniforms.tInput.value = targets.t1a.texture;
					kwMat.uniforms.uOffset.value.set(1.25 / w1, 1.25 / h1);
					mesh.material = kwMat;
					renderer.setRenderTarget(targets.t1b);
					renderer.render(sc, cam);
					kwMat.uniforms.tInput.value = targets.t1b.texture;
					kwMat.uniforms.uOffset.value.set(1.85 / w1, 1.85 / h1);
					renderer.setRenderTarget(targets.t2);
					renderer.render(sc, cam);
					kwMat.uniforms.tInput.value = targets.t2.texture;
					kwMat.uniforms.uOffset.value.set(1.85 / w2, 1.85 / h2);
					renderer.setRenderTarget(targets.t3);
					renderer.render(sc, cam);
					cpMat.uniforms.tBase.value = targets.base.texture;
					cpMat.uniforms.tTight.value = targets.t1b.texture;
					cpMat.uniforms.tMid.value = targets.t2.texture;
					cpMat.uniforms.tWide.value = targets.t3.texture;
					cpMat.uniforms.uGlowStrength.value = glowStrength;
					cpMat.uniforms.uLightBgScale.value = isolateVfx ? .65 : 1;
					mesh.material = cpMat;
					if (prevRT) renderer.setRenderTarget(prevRT, prevFace, prevMip);
					else renderer.setRenderTarget(null);
					renderer.setViewport(savedViewport);
					renderer.render(sc, cam);
				} finally {
					if (prevRT) renderer.setRenderTarget(prevRT, prevFace, prevMip);
					else renderer.setRenderTarget(null);
					renderer.setViewport(savedViewport);
					renderer.setScissor(savedScissor);
					renderer.setScissorTest(prevScissorTest);
					renderer.setClearColor(savedClearCol, prevClearAlpha);
					renderer.autoClear = prevAutoClear;
					renderer.toneMapping = prevToneMapping;
				}
			},
			dispose() {
				if (targets) Object.values(targets).forEach((t) => t && typeof t.dispose === "function" && t.dispose());
				geo.dispose();
				exMat.dispose();
				kwMat.dispose();
				cpMat.dispose();
			}
		};
	}
	const SHARED_GLOW_PIPELINES = /* @__PURE__ */ new WeakMap();
	function acquireGlowPipeline(renderer, owner, desiredCap) {
		let entry = SHARED_GLOW_PIPELINES.get(renderer);
		if (!entry) {
			entry = {
				pipeline: createInternalGlowHelper(renderer, desiredCap),
				owners: /* @__PURE__ */ new Set(),
				renderer
			};
			SHARED_GLOW_PIPELINES.set(renderer, entry);
		}
		entry.owners.add(owner);
		return entry;
	}
	function releaseGlowPipeline(entry, owner) {
		if (!entry) return;
		entry.owners.delete(owner);
		if (entry.owners.size === 0) {
			entry.pipeline.dispose();
			SHARED_GLOW_PIPELINES.delete(entry.renderer);
		}
	}
	function createFierceSlashEffect(specOrOptions = {}, maybeOptions) {
		const hasSpec = maybeOptions !== void 0 || specOrOptions && typeof specOrOptions === "object" && "id" in specOrOptions && !("hitTiming" in specOrOptions) && !("hitRange" in specOrOptions);
		const spec = hasSpec && specOrOptions && typeof specOrOptions === "object" ? specOrOptions : {
			id: "fierce-slash",
			seed: FIERCE_SLASH.seed
		};
		const rawOptions = hasSpec ? maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {} : specOrOptions && typeof specOrOptions === "object" ? specOrOptions : {};
		const onHitCallback = typeof rawOptions.onHit === "function" ? rawOptions.onHit : null;
		const onCompleteCallback = typeof rawOptions.onComplete === "function" ? rawOptions.onComplete : null;
		const settings = normalizeFierceSlashOptions(rawOptions.seed === void 0 && Number.isFinite(Number(spec.seed)) ? {
			...rawOptions,
			seed: Number(spec.seed)
		} : rawOptions);
		const lifecycle = Object.freeze({
			start: Number.isFinite(spec?.lifecycle?.start) ? spec.lifecycle.start : FIERCE_SLASH.start,
			end: Number.isFinite(spec?.lifecycle?.end) ? spec.lifecycle.end : FIERCE_SLASH.end
		});
		const layers = [...FIERCE_SLASH_LAYER_NAMES];
		const boundingSphere = new three.Sphere(new three.Vector3(0, 1.45, .35), 5.6);
		const pipelineOwnerToken = {};
		const ownedPipelines = /* @__PURE__ */ new Set();
		const drawSize = new three.Vector2();
		let disposed = false;
		let timelineVersion = 0;
		const group = new three.Group();
		group.name = "FierceSlashEffect";
		const pivot = new three.Group();
		pivot.name = "FierceSlashPivot";
		group.add(pivot);
		const layerMaskArr = new Float32Array(FIERCE_SLASH_LAYER_NAMES.length);
		layerMaskArr.fill(1);
		let hitFiredMask = 0;
		let completeFired = false;
		let cancelledAt = -1;
		let activeHitIndex = -1;
		let prevEvalTime = -.001;
		const tmpWorldOrigin = new three.Vector3();
		const tmpWorldForward = new three.Vector3();
		const tmpWorldQuat = new three.Quaternion();
		const tmpLocalPt = new three.Vector3();
		const uColorCore = new three.Color();
		const uColorPrimary = new three.Color();
		const uColorCyan = new three.Color();
		const uColorSplatter = new three.Color();
		const uColorInk = new three.Color();
		const uColorWind = new three.Color();
		const tmpHsl = {
			h: 0,
			s: 0,
			l: 0
		};
		const tmpWhite = new three.Color("#ffffff");
		function applyColors() {
			uColorPrimary.set(settings.colorPrimary);
			uColorCyan.set(settings.colorCyan);
			if (settings.colorCore) uColorCore.set(settings.colorCore);
			else if (settings.colorPrimary === FIERCE_SLASH_DEFAULTS.colorPrimary) uColorCore.set(FIERCE_SLASH_DEFAULT_COMPANIONS.colorCore);
			else uColorCore.copy(tmpWhite).lerp(uColorPrimary, .14);
			if (settings.colorSplatter) uColorSplatter.set(settings.colorSplatter);
			else if (settings.colorPrimary === FIERCE_SLASH_DEFAULTS.colorPrimary) uColorSplatter.set(FIERCE_SLASH_DEFAULT_COMPANIONS.colorSplatter);
			else {
				uColorPrimary.getHSL(tmpHsl, three.SRGBColorSpace);
				const h = (tmpHsl.h - 34 / 360 + 1) % 1;
				const s = Math.min(.98, Math.max(.72, tmpHsl.s * .96));
				const l = Math.min(.5, Math.max(.34, tmpHsl.l * .8));
				uColorSplatter.setHSL(h, s, l, three.SRGBColorSpace);
			}
			if (settings.colorInk) uColorInk.set(settings.colorInk);
			else if (settings.colorPrimary === FIERCE_SLASH_DEFAULTS.colorPrimary) uColorInk.set(FIERCE_SLASH_DEFAULT_COMPANIONS.colorInk);
			else {
				uColorPrimary.getHSL(tmpHsl, three.SRGBColorSpace);
				uColorInk.setHSL((tmpHsl.h - .08 + 1) % 1, Math.min(.65, tmpHsl.s * .55), .025, three.SRGBColorSpace);
			}
			if (settings.colorWind) uColorWind.set(settings.colorWind);
			else if (settings.colorCyan === FIERCE_SLASH_DEFAULTS.colorCyan) uColorWind.set(FIERCE_SLASH_DEFAULT_COMPANIONS.colorWind);
			else {
				uColorCyan.getHSL(tmpHsl, three.SRGBColorSpace);
				const s = Math.min(.76, Math.max(.35, tmpHsl.s * .72));
				const l = Math.min(.26, Math.max(.15, tmpHsl.l * .42));
				uColorWind.setHSL(tmpHsl.h, s, l, three.SRGBColorSpace);
			}
		}
		applyColors();
		function syncForwardAxis() {
			pivot.rotation.y = settings.forwardAxis === "+x" ? Math.PI * .5 : 0;
		}
		syncForwardAxis();
		function computeEffectiveRange() {
			return Math.max(.5, settings.hitRange * settings.size * settings.arcSpan);
		}
		function computeVisualScale() {
			return settings.hitRange / FIERCE_SLASH_BASE_RANGE * settings.size;
		}
		function computeArcAngleScale() {
			return Math.max(100, Math.min(360, Number(settings.hitArcAngle) || 240)) / 240;
		}
		function getActiveStrikes() {
			return COMBO_STRIKE_PRESETS[settings.comboMode] || COMBO_STRIKE_PRESETS.triple;
		}
		function buildHitSchedule() {
			const tApex = Math.max(.05, Math.min(.55, Number(settings.hitTiming) || FIERCE_SLASH.apexTime));
			const range = computeEffectiveRange();
			const arcDeg = Math.max(100, Math.min(360, Number(settings.hitArcAngle) || 240));
			const strikes = getActiveStrikes();
			if (strikes.length > 1) return strikes.map((s, idx) => {
				const tHit = s.delay + tApex;
				return {
					hitIndex: idx,
					strikeIndex: idx,
					reverse: s.reverse,
					label: s.label,
					time: Number(tHit.toFixed(4)),
					windowStart: Number(Math.max(0, tHit - .045).toFixed(4)),
					windowEnd: Number((tHit + .075).toFixed(4)),
					range: Number((range * s.scale * s.arcMul).toFixed(4)),
					arcAngleDeg: arcDeg,
					damageWeight: s.damageWeight
				};
			});
			const count = settings.hitCount === 3 ? 3 : settings.hitCount === 2 ? 2 : 1;
			if (count === 1) return [{
				hitIndex: 0,
				strikeIndex: 0,
				reverse: false,
				label: "fierceCleave",
				time: Number(tApex.toFixed(4)),
				windowStart: Number(Math.max(0, tApex - .045).toFixed(4)),
				windowEnd: Number((tApex + .075).toFixed(4)),
				range,
				arcAngleDeg: arcDeg,
				damageWeight: 1
			}];
			if (count === 2) {
				const t1 = tApex * .68;
				return [{
					hitIndex: 0,
					strikeIndex: 0,
					reverse: false,
					label: "cleaveEntry",
					time: Number(t1.toFixed(4)),
					windowStart: Number(Math.max(0, t1 - .03).toFixed(4)),
					windowEnd: Number((t1 + .045).toFixed(4)),
					range: range * .94,
					arcAngleDeg: arcDeg,
					damageWeight: .4
				}, {
					hitIndex: 1,
					strikeIndex: 0,
					reverse: false,
					label: "fierceCleaveApex",
					time: Number(tApex.toFixed(4)),
					windowStart: Number(Math.max(0, tApex - .03).toFixed(4)),
					windowEnd: Number((tApex + .07).toFixed(4)),
					range,
					arcAngleDeg: arcDeg,
					damageWeight: .6
				}];
			}
			const t0 = tApex * .48;
			const t1 = tApex * .76;
			return [
				{
					hitIndex: 0,
					strikeIndex: 0,
					reverse: false,
					label: "cleaveEdge",
					time: Number(t0.toFixed(4)),
					windowStart: Number(Math.max(0, t0 - .025).toFixed(4)),
					windowEnd: Number((t0 + .035).toFixed(4)),
					range: range * .9,
					arcAngleDeg: arcDeg,
					damageWeight: .25
				},
				{
					hitIndex: 1,
					strikeIndex: 0,
					reverse: false,
					label: "cleaveSweep",
					time: Number(t1.toFixed(4)),
					windowStart: Number(Math.max(0, t1 - .025).toFixed(4)),
					windowEnd: Number((t1 + .04).toFixed(4)),
					range: range * .96,
					arcAngleDeg: arcDeg,
					damageWeight: .3
				},
				{
					hitIndex: 2,
					strikeIndex: 0,
					reverse: false,
					label: "fierceCleaveApex",
					time: Number(tApex.toFixed(4)),
					windowStart: Number(Math.max(0, tApex - .025).toFixed(4)),
					windowEnd: Number((tApex + .07).toFixed(4)),
					range,
					arcAngleDeg: arcDeg,
					damageWeight: .45
				}
			];
		}
		let cachedSchedule = null;
		function invalidateHitSchedule() {
			cachedSchedule = null;
		}
		function getCachedHitSchedule() {
			if (!cachedSchedule) cachedSchedule = buildHitSchedule();
			return cachedSchedule;
		}
		let rig = null;
		let currentQuality = resolveQuality(settings.quality);
		let currentSeed = settings.seed;
		function buildRig(qualityName, seedVal) {
			const prof = QUALITY_PROFILES[qualityName] || QUALITY_PROFILES.high;
			const atlasTex = acquireSakugaAtlas(seedVal, prof.atlasSize);
			const sharedGeos = acquireSharedGeometries(qualityName, seedVal);
			const materials = [];
			const children = [];
			const uArcAngleObj = { value: computeArcAngleScale() };
			const uBladeVolObj = { value: settings.bladeVolume };
			const uInkContrastObj = { value: settings.inkContrast };
			const uWindStrengthObj = { value: settings.windStrength };
			const uCyanBalanceObj = { value: settings.cyanBalance };
			const uSplatterDensObj = { value: settings.splatterDensity };
			const uEncodeSrgbObj = { value: settings.outputColorSpace === "linear" ? 0 : 1 };
			const uAtlasObj = { value: atlasTex };
			const uCoreObj = { value: uColorCore };
			const uPrimaryObj = { value: uColorPrimary };
			const uCyanObj = { value: uColorCyan };
			const uSplatterObj = { value: uColorSplatter };
			const uInkObj = { value: uColorInk };
			const uWindObj = { value: uColorWind };
			const strikes = [];
			for (let strikeIdx = 0; strikeIdx < 3; strikeIdx++) {
				const strikeRoot = new three.Group();
				strikeRoot.name = `fierceSlashStrike_${strikeIdx}`;
				strikeRoot.visible = false;
				pivot.add(strikeRoot);
				children.push(strikeRoot);
				const uTimeObj = { value: 0 };
				const uTvObj = { value: 0 };
				const uCancelObj = { value: 1 };
				const uArcSpanObj = { value: settings.arcSpan };
				const uIntensityObj = { value: settings.intensity };
				const uSweepSignObj = { value: 1 };
				const uSlashCenterYObj = { value: 1.44 };
				const uTiltObj = { value: SLASH_TILT_MAT3.clone() };
				const uNormalDeltaObj = { value: new three.Matrix3() };
				const groundState = new three.Vector4();
				const dustState = new three.Vector4();
				const groundWakeMat = new three.ShaderMaterial({
					vertexShader: GROUND_WAKE_VERT,
					fragmentShader: GROUND_WAKE_FRAG,
					uniforms: {
						uAtlas: uAtlasObj,
						uTime: uTimeObj,
						uArcAngleScale: uArcAngleObj,
						uArcSpan: uArcSpanObj,
						uBladeVolume: uBladeVolObj,
						uSweepSign: uSweepSignObj,
						uIntensity: uIntensityObj,
						uInkContrast: uInkContrastObj,
						uEncodeSrgb: uEncodeSrgbObj,
						uGroundState: { value: groundState },
						uDustState: { value: dustState },
						uColorCore: uCoreObj,
						uColorPrimary: uPrimaryObj,
						uColorSplatter: uSplatterObj,
						uColorInk: uInkObj,
						uColorCyan: uCyanObj,
						uColorWind: uWindObj
					},
					transparent: true,
					depthWrite: false,
					side: three.DoubleSide,
					fog: false
				});
				materials.push(groundWakeMat);
				const groundWakeMesh = new three.Mesh(sharedGeos.groundWakeGeo, groundWakeMat);
				groundWakeMesh.name = `groundWakeMesh_${strikeIdx}`;
				groundWakeMesh.renderOrder = 14 + strikeIdx;
				groundWakeMesh.frustumCulled = false;
				strikeRoot.add(groundWakeMesh);
				const ribbonStates = [
					new three.Vector4(),
					new three.Vector4(),
					new three.Vector4(),
					new three.Vector4(),
					new three.Vector4()
				];
				const unifiedRibbonMat = new three.ShaderMaterial({
					vertexShader: UNIFIED_RIBBON_VERT,
					fragmentShader: UNIFIED_RIBBON_FRAG,
					uniforms: {
						uAtlas: uAtlasObj,
						uTime: uTimeObj,
						uArcAngleScale: uArcAngleObj,
						uArcSpan: uArcSpanObj,
						uBladeVolume: uBladeVolObj,
						uSlashCenterY: uSlashCenterYObj,
						uSlashTiltMat: uTiltObj,
						uNormalDeltaMat: uNormalDeltaObj,
						uIntensity: uIntensityObj,
						uCyanBalance: uCyanBalanceObj,
						uInkContrast: uInkContrastObj,
						uWindStrength: uWindStrengthObj,
						uEncodeSrgb: uEncodeSrgbObj,
						uColorCore: uCoreObj,
						uColorPrimary: uPrimaryObj,
						uColorCyan: uCyanObj,
						uColorSplatter: uSplatterObj,
						uColorInk: uInkObj,
						uColorWind: uWindObj,
						uRibbonState: { value: ribbonStates }
					},
					transparent: true,
					depthWrite: false,
					side: three.DoubleSide,
					fog: false
				});
				materials.push(unifiedRibbonMat);
				const unifiedRibbonMesh = new three.Mesh(sharedGeos.unifiedRibbonGeo, unifiedRibbonMat);
				unifiedRibbonMesh.name = `unifiedSlashRibbons_${strikeIdx}`;
				unifiedRibbonMesh.renderOrder = 21 + strikeIdx * 10;
				unifiedRibbonMesh.frustumCulled = false;
				strikeRoot.add(unifiedRibbonMesh);
				const heroBladeState = new three.Vector4();
				const heroBladeMat = new three.ShaderMaterial({
					vertexShader: HERO_BLADE_VERT,
					fragmentShader: HERO_BLADE_FRAG,
					uniforms: {
						uAtlas: uAtlasObj,
						uTime: uTimeObj,
						uArcAngleScale: uArcAngleObj,
						uArcSpan: uArcSpanObj,
						uBladeVolume: uBladeVolObj,
						uSlashCenterY: uSlashCenterYObj,
						uSlashTiltMat: uTiltObj,
						uNormalDeltaMat: uNormalDeltaObj,
						uIntensity: uIntensityObj,
						uInkContrast: uInkContrastObj,
						uEncodeSrgb: uEncodeSrgbObj,
						uColorCore: uCoreObj,
						uColorPrimary: uPrimaryObj,
						uColorSplatter: uSplatterObj,
						uColorInk: uInkObj,
						uState: { value: heroBladeState }
					},
					transparent: true,
					depthWrite: false,
					side: three.FrontSide,
					fog: false
				});
				materials.push(heroBladeMat);
				const heroBladeMesh = new three.Mesh(sharedGeos.heroBladeGeo, heroBladeMat);
				heroBladeMesh.name = `coreRazorBladeArc_${strikeIdx}`;
				heroBladeMesh.renderOrder = 24 + strikeIdx * 10;
				heroBladeMesh.frustumCulled = false;
				strikeRoot.add(heroBladeMesh);
				const lacquerStates = [new three.Vector4(), new three.Vector4()];
				const lacquerMat = new three.ShaderMaterial({
					vertexShader: LACQUER_RIBBON_VERT,
					fragmentShader: LACQUER_RIBBON_FRAG,
					uniforms: {
						uAtlas: uAtlasObj,
						uTime: uTimeObj,
						uArcAngleScale: uArcAngleObj,
						uArcSpan: uArcSpanObj,
						uBladeVolume: uBladeVolObj,
						uSlashCenterY: uSlashCenterYObj,
						uSlashTiltMat: uTiltObj,
						uNormalDeltaMat: uNormalDeltaObj,
						uSplatterDensity: uSplatterDensObj,
						uInkContrast: uInkContrastObj,
						uEncodeSrgb: uEncodeSrgbObj,
						uColorSplatter: uSplatterObj,
						uColorPrimary: uPrimaryObj,
						uColorInk: uInkObj,
						uLacquerState: { value: lacquerStates }
					},
					transparent: true,
					depthWrite: false,
					side: three.DoubleSide,
					fog: false
				});
				materials.push(lacquerMat);
				const lacquerMesh = new three.Mesh(sharedGeos.lacquerGeo, lacquerMat);
				lacquerMesh.name = `lacquerPaintSlashRibbons_${strikeIdx}`;
				lacquerMesh.renderOrder = 25 + strikeIdx * 10;
				lacquerMesh.frustumCulled = false;
				strikeRoot.add(lacquerMesh);
				const beadGroupVis = new three.Vector2(1, 1);
				const particleBeadsMat = new three.ShaderMaterial({
					vertexShader: GPU_BEADS_EMBERS_VERT,
					fragmentShader: GPU_BEADS_EMBERS_FRAG,
					uniforms: {
						uTv: uTvObj,
						uCancelFade: uCancelObj,
						uArcAngleScale: uArcAngleObj,
						uArcSpan: uArcSpanObj,
						uSplatterDensity: uSplatterDensObj,
						uIntensity: uIntensityObj,
						uEncodeSrgb: uEncodeSrgbObj,
						uGroupVis: { value: beadGroupVis },
						uSlashCenterY: uSlashCenterYObj,
						uSlashTiltMat: uTiltObj,
						uColorCore: uCoreObj,
						uColorPrimary: uPrimaryObj,
						uColorSplatter: uSplatterObj,
						uColorInk: uInkObj
					},
					transparent: true,
					depthWrite: true,
					side: three.FrontSide,
					fog: false
				});
				materials.push(particleBeadsMat);
				const particleBeadsMesh = new three.Mesh(sharedGeos.particleBeadsGeo, particleBeadsMat);
				particleBeadsMesh.name = `gpuBeadsAndEmbers_${strikeIdx}`;
				particleBeadsMesh.renderOrder = 28 + strikeIdx * 10;
				particleBeadsMesh.frustumCulled = false;
				strikeRoot.add(particleBeadsMesh);
				const addDoubleVis = new three.Vector2(1, 1);
				const additiveDoubleMat = new three.ShaderMaterial({
					vertexShader: GPU_ADDITIVE_DOUBLE_VERT,
					fragmentShader: GPU_ADDITIVE_DOUBLE_FRAG,
					uniforms: {
						uAtlas: uAtlasObj,
						uTime: uTimeObj,
						uTv: uTvObj,
						uCancelFade: uCancelObj,
						uArcAngleScale: uArcAngleObj,
						uArcSpan: uArcSpanObj,
						uIntensity: uIntensityObj,
						uCyanBalance: uCyanBalanceObj,
						uEncodeSrgb: uEncodeSrgbObj,
						uGroupVis: { value: addDoubleVis },
						uSlashCenterY: uSlashCenterYObj,
						uSlashTiltMat: uTiltObj,
						uColorCore: uCoreObj,
						uColorPrimary: uPrimaryObj,
						uColorCyan: uCyanObj
					},
					transparent: true,
					depthWrite: false,
					side: three.DoubleSide,
					blending: three.AdditiveBlending,
					fog: false
				});
				materials.push(additiveDoubleMat);
				const additiveDoubleMesh = new three.Mesh(sharedGeos.additiveDoubleGeo, additiveDoubleMat);
				additiveDoubleMesh.name = `gpuAdditiveDouble_${strikeIdx}`;
				additiveDoubleMesh.renderOrder = 26 + strikeIdx * 10;
				additiveDoubleMesh.frustumCulled = false;
				strikeRoot.add(additiveDoubleMesh);
				const addFrontVis = new three.Vector2(1, 1);
				const additiveFrontMat = new three.ShaderMaterial({
					vertexShader: GPU_ADDITIVE_FRONT_VERT,
					fragmentShader: GPU_ADDITIVE_FRONT_FRAG,
					uniforms: {
						uTv: uTvObj,
						uCancelFade: uCancelObj,
						uArcAngleScale: uArcAngleObj,
						uArcSpan: uArcSpanObj,
						uIntensity: uIntensityObj,
						uEncodeSrgb: uEncodeSrgbObj,
						uGroupVis: { value: addFrontVis },
						uSlashCenterY: uSlashCenterYObj,
						uSlashTiltMat: uTiltObj,
						uColorCore: uCoreObj,
						uColorPrimary: uPrimaryObj,
						uColorCyan: uCyanObj
					},
					transparent: true,
					depthWrite: false,
					side: three.FrontSide,
					blending: three.AdditiveBlending,
					fog: false
				});
				materials.push(additiveFrontMat);
				const additiveFrontMesh = new three.Mesh(sharedGeos.additiveFrontGeo, additiveFrontMat);
				additiveFrontMesh.name = `gpuAdditiveFront_${strikeIdx}`;
				additiveFrontMesh.renderOrder = 29 + strikeIdx * 10;
				additiveFrontMesh.frustumCulled = false;
				strikeRoot.add(additiveFrontMesh);
				strikes.push({
					strikeIdx,
					strikeRoot,
					uTimeObj,
					uTvObj,
					uCancelObj,
					uArcSpanObj,
					uIntensityObj,
					uSweepSignObj,
					uSlashCenterYObj,
					uTiltObj,
					uNormalDeltaObj,
					groundState,
					dustState,
					groundWakeMesh,
					ribbonStates,
					unifiedRibbonMesh,
					heroBladeState,
					heroBladeMesh,
					lacquerStates,
					lacquerMesh,
					beadGroupVis,
					particleBeadsMesh,
					addDoubleVis,
					additiveDoubleMesh,
					addFrontVis,
					additiveFrontMesh
				});
			}
			return {
				qualityName,
				seedVal,
				atlasSize: prof.atlasSize,
				materials,
				children,
				uArcAngleObj,
				uBladeVolObj,
				uInkContrastObj,
				uWindStrengthObj,
				uCyanBalanceObj,
				uSplatterDensObj,
				uEncodeSrgbObj,
				strikes
			};
		}
		function disposeRig(r) {
			if (!r) return;
			for (const c of r.children) pivot.remove(c);
			for (const m of r.materials) m.dispose();
			releaseSharedGeometries(r.qualityName, r.seedVal);
			releaseSakugaAtlas(r.seedVal, r.atlasSize);
		}
		rig = buildRig(currentQuality, currentSeed);
		function evalBladeEnvelope(tv, start, sweepDur, holdEnd, fadeDur, vis, outVec4) {
			if (vis < .5 || tv < start || tv > holdEnd + fadeDur) {
				outVec4.set(0, 0, 1, 0);
				return false;
			}
			const head = easeOutExpo(clamp01((tv - start) / Math.max(.02, sweepDur)));
			const decay = clamp01((tv - holdEnd) / Math.max(.05, fadeDur));
			const tail = easeInOutQuad(clamp01((decay - .14) / .86)) * .78;
			const erosion = Math.pow(decay, 1.05);
			const alpha = smoothstep(0, .025, tv - start) * (1 - smoothstep(.68, 1, decay));
			outVec4.set(head, tail, erosion, alpha);
			return alpha > .004;
		}
		function evaluateStrikeRig(sRig, preset, localT, tApexTarget, singleDur, cancelFade, localCancelAt) {
			if (localT < 0 || localT >= singleDur || cancelFade <= .004) {
				sRig.strikeRoot.visible = false;
				sRig.groundWakeMesh.visible = false;
				sRig.unifiedRibbonMesh.visible = false;
				sRig.heroBladeMesh.visible = false;
				sRig.lacquerMesh.visible = false;
				sRig.particleBeadsMesh.visible = false;
				sRig.additiveDoubleMesh.visible = false;
				sRig.additiveFrontMesh.visible = false;
				return false;
			}
			let tv = localT <= tApexTarget ? .09 + localT / tApexTarget * .13 : .22 + (localT - tApexTarget);
			if (localCancelAt >= 0) {
				const tvCap = localCancelAt <= tApexTarget ? .09 + localCancelAt / tApexTarget * .13 : .22 + (localCancelAt - tApexTarget);
				tv = Math.min(tv, tvCap + .04);
			}
			sRig.strikeRoot.visible = true;
			sRig.strikeRoot.scale.setScalar(preset.scale);
			sRig.groundWakeMesh.position.y = sRig.strikeIdx * .008 / preset.scale;
			sRig.uTimeObj.value = tv;
			sRig.uTvObj.value = tv;
			sRig.uCancelObj.value = cancelFade;
			sRig.uArcSpanObj.value = settings.arcSpan * preset.arcMul;
			sRig.uIntensityObj.value = settings.intensity * preset.intensityMul;
			sRig.uSweepSignObj.value = preset.sweepSign;
			sRig.uSlashCenterYObj.value = preset.localCenterY;
			sRig.uTiltObj.value.copy(preset.tiltMat3);
			sRig.uNormalDeltaObj.value.copy(preset.normalDeltaMat3);
			let anyVisible = false;
			let anyGround = false;
			const grdVis = layerMaskArr[LAYER_INDEX.groundGougeScorchArc];
			if (tv >= .1 && tv <= 1.46 && grdVis > .5 && cancelFade > .01) {
				const uLife = (tv - .1) / 1.36;
				const gHead = easeOutExpo(clamp01((tv - .1) / .16));
				const gCool = smoothstep(.1, .94, uLife);
				const gAlpha = smoothstep(0, .04, uLife) * (1 - smoothstep(.74, 1, uLife)) * cancelFade;
				sRig.groundState.set(gHead, gCool, gAlpha, grdVis);
				if (gAlpha > .008) anyGround = true;
			} else sRig.groundState.set(0, 1, 0, 0);
			const dustVis = layerMaskArr[LAYER_INDEX.groundDustShockPlumes];
			if (tv >= .11 && tv <= .68 && dustVis > .5 && settings.windStrength > .02 && cancelFade > .01) {
				const u = (tv - .11) / .57;
				const dHead = easeOutExpo(clamp01((tv - .11) / .15));
				const dExpand = easeOutQuart(u) * 1.15;
				const dErode = smoothstep(.28, 1, u);
				const dAlpha = smoothstep(0, .1, u) * (1 - smoothstep(.55, 1, u)) * clamp01(settings.windStrength) * cancelFade;
				sRig.dustState.set(dHead, dExpand, dErode, dAlpha * dustVis);
				if (dAlpha > .008) anyGround = true;
			} else sRig.dustState.set(0, 0, 1, 0);
			sRig.groundWakeMesh.visible = anyGround;
			anyVisible = anyVisible || anyGround;
			let anyRibbon = false;
			anyRibbon = evalBladeEnvelope(tv, .095, .15, .32, .38, layerMaskArr[LAYER_INDEX.outerPlasmaEdgeWave], sRig.ribbonStates[0]) || anyRibbon;
			anyRibbon = evalBladeEnvelope(tv, .1, .17, .36, .54, layerMaskArr[LAYER_INDEX.calligraphicInkBackbone], sRig.ribbonStates[1]) || anyRibbon;
			anyRibbon = evalBladeEnvelope(tv, .1, .18, .34, .44, layerMaskArr[LAYER_INDEX.volumetricShockShell], sRig.ribbonStates[2]) || anyRibbon;
			anyRibbon = evalBladeEnvelope(tv, .1, .15, .3, .36, layerMaskArr[LAYER_INDEX.innerHarmonicSpeedArcs], sRig.ribbonStates[3]) || anyRibbon;
			anyRibbon = evalBladeEnvelope(tv, .11, .16, .3, .35, layerMaskArr[LAYER_INDEX.innerHarmonicSpeedArcs], sRig.ribbonStates[4]) || anyRibbon;
			if (cancelFade < 1) for (let i = 0; i < 5; i++) sRig.ribbonStates[i].w *= cancelFade;
			sRig.unifiedRibbonMesh.visible = anyRibbon && cancelFade > .004;
			anyVisible = anyVisible || sRig.unifiedRibbonMesh.visible;
			const heroActive = evalBladeEnvelope(tv, .09, .16, .34, .46, layerMaskArr[LAYER_INDEX.coreRazorBladeArc], sRig.heroBladeState);
			sRig.heroBladeState.w *= cancelFade;
			sRig.heroBladeMesh.visible = heroActive && cancelFade > .004;
			anyVisible = anyVisible || sRig.heroBladeMesh.visible;
			const lacVis = layerMaskArr[LAYER_INDEX.lacquerPaintSlashRibbons];
			let anyLac = false;
			anyLac = evalBladeEnvelope(tv, .1, .16, .35, .52, lacVis, sRig.lacquerStates[0]) || anyLac;
			anyLac = evalBladeEnvelope(tv, .12, .17, .34, .48, lacVis, sRig.lacquerStates[1]) || anyLac;
			sRig.lacquerStates[0].w *= cancelFade;
			sRig.lacquerStates[1].w *= cancelFade;
			sRig.lacquerMesh.visible = anyLac && settings.splatterDensity > .05 && cancelFade > .004;
			anyVisible = anyVisible || sRig.lacquerMesh.visible;
			const beadsLive = tv >= .12 && tv <= 1.12 && layerMaskArr[LAYER_INDEX.microInkSprayDroplets] > .5;
			const embersLive = tv >= .16 && tv <= 1.62 && layerMaskArr[LAYER_INDEX.risingEmberAshVortex] > .5;
			sRig.beadGroupVis.set(beadsLive ? 1 : 0, embersLive ? 1 : 0);
			sRig.particleBeadsMesh.visible = (beadsLive || embersLive) && cancelFade > .01;
			anyVisible = anyVisible || sRig.particleBeadsMesh.visible;
			const shockLive = tv >= .16 && tv <= .62 && layerMaskArr[LAYER_INDEX.supersonicShockRings] > .5;
			const fibLive = tv >= .1 && tv <= .84 && layerMaskArr[LAYER_INDEX.bladeEdgeDryBrushFibers] > .5;
			sRig.addDoubleVis.set(shockLive ? 1 : 0, fibLive ? 1 : 0);
			sRig.additiveDoubleMesh.visible = (shockLive || fibLive) && cancelFade > .01;
			anyVisible = anyVisible || sRig.additiveDoubleMesh.visible;
			const riftLive = tv >= .17 && tv <= .36 && layerMaskArr[LAYER_INDEX.dimensionalRiftFlare] > .5;
			const shardLive = tv >= .12 && tv <= .9 && layerMaskArr[LAYER_INDEX.razorEnergyShards] > .5;
			sRig.addFrontVis.set(riftLive ? 1 : 0, shardLive ? 1 : 0);
			sRig.additiveFrontMesh.visible = (riftLive || shardLive) && cancelFade > .01;
			anyVisible = anyVisible || sRig.additiveFrontMesh.visible;
			sRig.strikeRoot.visible = anyVisible;
			return anyVisible;
		}
		function evaluateAt(elapsedSec, fireEvents = false) {
			const tApexTarget = Math.max(.05, Math.min(.55, Number(settings.hitTiming) || FIERCE_SLASH.apexTime));
			const strikes = getActiveStrikes();
			const lastDelay = strikes[strikes.length - 1].delay;
			const singleDur = FIERCE_SLASH_SINGLE_DURATION + (tApexTarget - FIERCE_SLASH.apexTime);
			const totalDur = lastDelay + singleDur;
			const t = Math.max(0, Math.min(totalDur, elapsedSec));
			let cancelFade = 1;
			if (cancelledAt >= 0) cancelFade = clamp01(1 - (t - cancelledAt) / .16);
			pivot.scale.setScalar(computeVisualScale());
			const maxStrikeScale = strikes[strikes.length - 1].scale * strikes[strikes.length - 1].arcMul;
			boundingSphere.radius = 5.6 * Math.max(.5, computeVisualScale() * settings.arcSpan * maxStrikeScale);
			const isFinished = t >= totalDur || cancelledAt >= 0 && cancelFade <= .004;
			const endingStart = Math.max(lifecycle.start + .1, totalDur - lifecycle.end);
			let stage = "finished";
			if (cancelledAt >= 0 && cancelFade <= .004) stage = "cancelled";
			else if (t < lifecycle.start) stage = "sweep";
			else if (t < lastDelay + tApexTarget + .24) stage = "climax";
			else if (t < endingStart) stage = "erosion";
			else if (t < totalDur) stage = "dissipate";
			let phase = "finished";
			if (isFinished) phase = "finished";
			else if (cancelledAt >= 0 || t >= endingStart) phase = "ending";
			else if (t >= lifecycle.start) phase = "active";
			else phase = "starting";
			api.duration = totalDur;
			api.cycleDuration = totalDur;
			api.phase = phase;
			api.stage = stage;
			api.finished = isFinished;
			api.elapsed = t;
			api.currentTime = t;
			const schedule = getCachedHitSchedule();
			activeHitIndex = -1;
			for (let i = 0; i < schedule.length; i++) {
				const ev = schedule[i];
				if (cancelledAt < 0 && t >= ev.windowStart && t <= ev.windowEnd) activeHitIndex = i;
				if (fireEvents && cancelledAt < 0 && onHitCallback) {
					const bit = 1 << i;
					if ((hitFiredMask & bit) === 0 && t >= ev.time && prevEvalTime < ev.time + .08) {
						hitFiredMask |= bit;
						group.updateMatrixWorld(true);
						group.getWorldPosition(tmpWorldOrigin);
						group.getWorldQuaternion(tmpWorldQuat);
						tmpWorldForward.set(settings.forwardAxis === "+x" ? 1 : 0, 0, settings.forwardAxis === "+x" ? 0 : 1).applyQuaternion(tmpWorldQuat).normalize();
						onHitCallback({
							...ev,
							origin: tmpWorldOrigin.clone(),
							forward: tmpWorldForward.clone(),
							height: settings.hitHeight * settings.size
						});
					}
				}
			}
			if (fireEvents && onCompleteCallback && !completeFired && api.finished) {
				completeFired = true;
				onCompleteCallback({
					cancelled: cancelledAt >= 0,
					elapsed: t
				});
			}
			prevEvalTime = t;
			if (api.finished) {
				group.visible = false;
				for (let i = 0; i < rig.strikes.length; i++) {
					const sRig = rig.strikes[i];
					sRig.strikeRoot.visible = false;
					sRig.groundWakeMesh.visible = false;
					sRig.unifiedRibbonMesh.visible = false;
					sRig.heroBladeMesh.visible = false;
					sRig.lacquerMesh.visible = false;
					sRig.particleBeadsMesh.visible = false;
					sRig.additiveDoubleMesh.visible = false;
					sRig.additiveFrontMesh.visible = false;
				}
				return;
			}
			group.visible = true;
			rig.uArcAngleObj.value = computeArcAngleScale();
			rig.uBladeVolObj.value = settings.bladeVolume;
			rig.uInkContrastObj.value = settings.inkContrast;
			rig.uWindStrengthObj.value = settings.windStrength;
			rig.uCyanBalanceObj.value = settings.cyanBalance;
			rig.uSplatterDensObj.value = clamp01(settings.splatterDensity);
			rig.uEncodeSrgbObj.value = settings.outputColorSpace === "linear" ? 0 : 1;
			for (let i = 0; i < rig.strikes.length; i++) {
				const sRig = rig.strikes[i];
				if (i < strikes.length) {
					const preset = strikes[i];
					const localT = t - preset.delay;
					const localCancelAt = cancelledAt >= 0 ? Math.max(0, cancelledAt - preset.delay) : -1;
					evaluateStrikeRig(sRig, preset, localT, tApexTarget, singleDur, cancelFade, localCancelAt);
				} else sRig.strikeRoot.visible = false;
			}
		}
		const api = {
			group,
			layers,
			lifecycle,
			settings,
			boundingSphere,
			duration: FIERCE_SLASH_DURATION,
			cycleDuration: FIERCE_SLASH_DURATION,
			elapsed: 0,
			currentTime: 0,
			phase: "starting",
			stage: "sweep",
			finished: false,
			update(dtSeconds) {
				if (disposed || api.finished || !(dtSeconds > 0) || !Number.isFinite(dtSeconds)) return api;
				timelineVersion++;
				const dt = dtSeconds * settings.speed;
				if (onHitCallback && dt <= .5) {
					const maxStep = .04;
					let remaining = dt;
					while (remaining > 1e-6) {
						const step = Math.min(maxStep, remaining);
						remaining -= step;
						evaluateAt(api.elapsed + step, true);
						if (api.finished) break;
					}
				} else evaluateAt(api.elapsed + dt, true);
				return api;
			},
			setTime(seconds) {
				if (disposed) return api;
				timelineVersion++;
				const safeSec = Number.isFinite(Number(seconds)) ? Math.max(0, Number(seconds)) : 0;
				cancelledAt = -1;
				prevEvalTime = Math.max(0, safeSec) - .001;
				evaluateAt(safeSec, false);
				return api;
			},
			seek(seconds) {
				return api.setTime(seconds);
			},
			reset(resetOptions) {
				if (disposed) return api;
				timelineVersion++;
				if (resetOptions && typeof resetOptions === "object" && Number.isFinite(Number(resetOptions.variationSeed))) {
					const nextSeed = Math.floor(finiteRange(resetOptions.variationSeed, 1, 2147483647, settings.seed));
					if (nextSeed !== settings.seed) {
						settings.seed = nextSeed;
						currentSeed = nextSeed;
						const old = rig;
						rig = buildRig(currentQuality, currentSeed);
						disposeRig(old);
					}
				}
				hitFiredMask = 0;
				completeFired = false;
				cancelledAt = -1;
				activeHitIndex = -1;
				prevEvalTime = -.001;
				evaluateAt(0, false);
				return api;
			},
			replay() {
				return api.reset();
			},
			trigger(triggerOpts = {}) {
				if (Array.isArray(triggerOpts.position)) group.position.set(triggerOpts.position[0], triggerOpts.position[1], triggerOpts.position[2]);
				else if (triggerOpts.position && typeof triggerOpts.position.x === "number") group.position.copy(triggerOpts.position);
				if (typeof triggerOpts.rotationY === "number") group.rotation.y = triggerOpts.rotationY;
				let hasOpts = false;
				const nextOpts = {};
				for (const k of Object.keys(FIERCE_SLASH_DEFAULTS)) if (triggerOpts[k] !== void 0) {
					nextOpts[k] = triggerOpts[k];
					hasOpts = true;
				}
				if (triggerOpts.comboCount !== void 0 && triggerOpts.comboMode === void 0) {
					nextOpts.comboCount = triggerOpts.comboCount;
					hasOpts = true;
				}
				if (hasOpts) api.setOptions(nextOpts);
				api.reset();
				return api;
			},
			cancel(fadeSec = .16) {
				if (disposed) return api;
				if (cancelledAt < 0) {
					cancelledAt = api.elapsed;
					if (fadeSec <= .001) {
						api.finished = true;
						api.phase = "finished";
						api.stage = "cancelled";
					}
					evaluateAt(api.elapsed, false);
				}
				return api;
			},
			getHitSchedule() {
				return getCachedHitSchedule().map((h) => ({ ...h }));
			},
			getHitVolume() {
				group.updateMatrixWorld(true);
				group.getWorldPosition(tmpWorldOrigin);
				group.getWorldQuaternion(tmpWorldQuat);
				tmpWorldForward.set(settings.forwardAxis === "+x" ? 1 : 0, 0, settings.forwardAxis === "+x" ? 0 : 1).applyQuaternion(tmpWorldQuat).normalize();
				return {
					origin: tmpWorldOrigin.clone(),
					forward: tmpWorldForward.clone(),
					radius: computeEffectiveRange(),
					arcAngleDeg: Math.max(100, Math.min(360, Number(settings.hitArcAngle) || 240)),
					height: settings.hitHeight * settings.size,
					activeHitIndex
				};
			},
			isPointInRange(worldPoint, targetRadius = 0) {
				if (!worldPoint) return false;
				group.updateMatrixWorld(true);
				tmpLocalPt.set(worldPoint.x, worldPoint.y, worldPoint.z);
				pivot.worldToLocal(tmpLocalPt);
				const visScale = computeVisualScale();
				const px = tmpLocalPt.x * visScale;
				const py = tmpLocalPt.y * visScale;
				const pz = tmpLocalPt.z * visScale;
				const maxH = settings.hitHeight * settings.size + targetRadius;
				if (py < -.25 - targetRadius || py > maxH + .5) return false;
				const horizDist = Math.hypot(px, pz);
				if (horizDist > computeEffectiveRange() + targetRadius) return false;
				if (horizDist < .05) return true;
				const halfArcRad = three.MathUtils.degToRad(Math.max(100, Math.min(360, Number(settings.hitArcAngle) || 240)) * .5);
				if (halfArcRad >= Math.PI - .001) return true;
				const dotFwd = pz / horizDist;
				return Math.acos(Math.max(-1, Math.min(1, dotFwd))) <= halfArcRad + Math.atan2(targetRadius, Math.max(.25, horizDist));
			},
			setOptions(partial = {}) {
				if (disposed) return api;
				const next = normalizeFierceSlashOptions({
					...settings,
					...partial
				});
				const nextQuality = resolveQuality(next.quality);
				const needRebuild = nextQuality !== currentQuality || next.seed !== currentSeed;
				Object.assign(settings, next);
				if (!("colorCore" in next)) delete settings.colorCore;
				if (!("colorSplatter" in next)) delete settings.colorSplatter;
				if (!("colorInk" in next)) delete settings.colorInk;
				if (!("colorWind" in next)) delete settings.colorWind;
				applyColors();
				syncForwardAxis();
				if (needRebuild) {
					currentQuality = nextQuality;
					currentSeed = settings.seed;
					const old = rig;
					rig = buildRig(currentQuality, currentSeed);
					disposeRig(old);
				}
				invalidateHitSchedule();
				evaluateAt(api.elapsed, false);
				return api;
			},
			setLayerVisible(name, visible) {
				if (disposed) return api;
				const idx = LAYER_INDEX[name];
				if (idx === void 0) return api;
				layerMaskArr[idx] = visible ? 1 : 0;
				evaluateAt(api.elapsed, false);
				return api;
			},
			getLayerNames() {
				return [...FIERCE_SLASH_LAYER_NAMES];
			},
			async prewarm(renderer, cameraArg, sceneArg) {
				if (disposed || !renderer || !cameraArg) return false;
				const swapped = Boolean(cameraArg.isScene && sceneArg && sceneArg.isCamera);
				const camera = swapped ? sceneArg : cameraArg;
				const scene = swapped ? cameraArg : sceneArg;
				const startVersion = timelineVersion;
				const savedT = api.elapsed;
				const savedVis = group.visible;
				let tmpScene = null;
				let prevParent = null;
				try {
					const targetScene = scene || (() => {
						tmpScene = new three.Scene();
						prevParent = group.parent;
						tmpScene.add(group);
						return tmpScene;
					})();
					evaluateAt(settings.comboMode === "single" ? .15 : settings.comboMode === "double" ? .41 : .7, false);
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
					else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
					if (settings.glowIntensity > .001 && typeof renderer.getDrawingBufferSize === "function") {
						const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, currentQuality === "low" ? 360 : currentQuality === "medium" ? 480 : 640);
						ownedPipelines.add(entry);
						await entry.pipeline.prewarmShaders();
					}
					return true;
				} finally {
					if (tmpScene && prevParent) prevParent.add(group);
					else if (tmpScene) tmpScene.remove(group);
					if (!disposed) {
						if (timelineVersion === startVersion) {
							evaluateAt(savedT, false);
							group.visible = savedVis;
						} else evaluateAt(api.elapsed, false);
					}
				}
			},
			render(renderer, scene, camera, glowOrOptions = null) {
				if (disposed || !renderer || !scene || !camera) return false;
				const renderOptions = glowOrOptions && typeof glowOrOptions === "object" ? glowOrOptions : {};
				const strength = typeof glowOrOptions === "number" ? glowOrOptions : settings.glowIntensity;
				if (!(group.visible && !api.finished && api.elapsed > .001) || strength <= .001) {
					renderer.render(scene, camera);
					return false;
				}
				const prevRT = typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
				const prevFace = typeof renderer.getActiveCubeFace === "function" ? renderer.getActiveCubeFace() : 0;
				const prevMip = typeof renderer.getActiveMipmapLevel === "function" ? renderer.getActiveMipmapLevel() : 0;
				let width, height;
				if (prevRT) {
					width = prevRT.width;
					height = prevRT.height;
				} else if (typeof renderer.getDrawingBufferSize === "function") {
					renderer.getDrawingBufferSize(drawSize);
					width = drawSize.x;
					height = drawSize.y;
				} else {
					renderer.render(scene, camera);
					return false;
				}
				const cap = currentQuality === "low" ? 360 : currentQuality === "medium" ? 480 : 640;
				const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, cap);
				ownedPipelines.add(entry);
				const savedEncode = rig ? rig.uEncodeSrgbObj.value : 1;
				if (rig) rig.uEncodeSrgbObj.value = 0;
				try {
					entry.pipeline.render(scene, camera, group, strength, width, height, cap, prevRT, prevFace, prevMip, renderOptions);
				} finally {
					if (rig) rig.uEncodeSrgbObj.value = savedEncode;
				}
				return true;
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				api.finished = true;
				api.phase = "finished";
				api.stage = "finished";
				group.visible = false;
				for (const entry of ownedPipelines) releaseGlowPipeline(entry, pipelineOwnerToken);
				ownedPipelines.clear();
				disposeRig(rig);
				rig = null;
				if (group.parent) group.parent.remove(group);
			}
		};
		RUNTIME_ENCODE_HOOKS.set(api, (val) => {
			if (rig) rig.uEncodeSrgbObj.value = val;
		});
		evaluateAt(0, false);
		return api;
	}
	const RUNTIME_ENCODE_HOOKS = /* @__PURE__ */ new WeakMap();
	/**
	* Web-Game Shader & Asset Prewarmer:
	* Call once on level/loading screen to build the shared procedural atlas, upload shared GPU VBOs,
	* and compile all 7 WebGL shader programs — eliminates first-cast combat stutter completely!
	*
	* By default (`keepCached: true`), retains 1 ref-counted pin on the shared atlas & GPU VBOs so
	* the very first in-combat `createFierceSlashEffect()` spawns in < 1 ms. Call `handle.release()`
	* when unloading the level to free 100% of cached GPU memory cleanly.
	*/
	function prewarmFierceSlash(renderer, camera, options = {}) {
		const { keepCached = true, ...fxOpts } = options;
		const resolvedQuality = resolveQuality(fxOpts.quality ?? FIERCE_SLASH_DEFAULTS.quality);
		const resolvedSeed = fxOpts.seed ?? FIERCE_SLASH_DEFAULTS.seed;
		const prof = QUALITY_PROFILES[resolvedQuality] || QUALITY_PROFILES.high;
		let pinned = false;
		if (keepCached) {
			acquireSakugaAtlas(resolvedSeed, prof.atlasSize);
			acquireSharedGeometries(resolvedQuality, resolvedSeed);
			pinned = true;
		}
		const tempScene = new three.Scene();
		const fx = createFierceSlashEffect({
			...fxOpts,
			quality: resolvedQuality,
			seed: resolvedSeed
		});
		fx.setTime(fx.settings.comboMode === "single" ? .15 : .7);
		tempScene.add(fx.group);
		if (renderer && camera && typeof renderer.compile === "function") renderer.compile(tempScene, camera);
		fx.dispose();
		return { release() {
			if (!pinned) return;
			pinned = false;
			releaseSharedGeometries(resolvedQuality, resolvedSeed);
			releaseSakugaAtlas(resolvedSeed, prof.atlasSize);
		} };
	}
	/**
	* Zero-GC Web-Game Combat Pool:
	* Pre-allocates `count` slash instances sharing 100% of GPU vertex buffers & procedural atlas!
	* Usage:
	*   const pool = createFierceSlashPool(6, { hitRange: 3.2, onHit: applyDamage });
	*   scene.add(pool.group);
	*   pool.spawn({ position: player.position, rotationY: player.rotation.y });
	*   // In game loop:
	*   pool.update(dt);
	*/
	function createFierceSlashPool(count = 6, defaultOptions = {}) {
		const poolGroup = new three.Group();
		poolGroup.name = "FierceSlashPool";
		const slots = [];
		const activeFlags = new Uint8Array(Math.max(1, count));
		for (let i = 0; i < Math.max(1, count); i++) {
			const fx = createFierceSlashEffect(defaultOptions);
			fx.setTime(fx.duration);
			fx.group.visible = false;
			poolGroup.add(fx.group);
			slots.push(fx);
		}
		const poolGlowToken = {};
		const poolOwnedPipelines = /* @__PURE__ */ new Set();
		const poolDrawSize = new three.Vector2();
		let poolDisposed = false;
		let cursor = 0;
		return {
			group: poolGroup,
			get activeCount() {
				let n = 0;
				for (let i = 0; i < activeFlags.length; i++) n += activeFlags[i];
				return n;
			},
			spawn(triggerOpts = {}) {
				if (poolDisposed) return null;
				let idx = -1;
				for (let i = 0; i < slots.length; i++) if (!activeFlags[i]) {
					idx = i;
					break;
				}
				if (idx < 0) {
					idx = cursor;
					cursor = (cursor + 1) % slots.length;
				}
				const fx = slots[idx];
				activeFlags[idx] = 1;
				fx.group.visible = true;
				fx.trigger(triggerOpts);
				return fx;
			},
			update(dtSeconds) {
				if (poolDisposed) return;
				for (let i = 0; i < slots.length; i++) {
					if (!activeFlags[i]) continue;
					const fx = slots[i];
					fx.update(dtSeconds);
					if (fx.finished) {
						activeFlags[i] = 0;
						fx.group.visible = false;
					}
				}
			},
			render(renderer, scene, camera, glowOrOptions = null) {
				if (poolDisposed || !renderer || !scene || !camera) return false;
				const renderOptions = glowOrOptions && typeof glowOrOptions === "object" ? glowOrOptions : {};
				const defaultGlow = Number.isFinite(Number(defaultOptions.glowIntensity)) ? Number(defaultOptions.glowIntensity) : FIERCE_SLASH_DEFAULTS.glowIntensity;
				const strength = typeof glowOrOptions === "number" ? glowOrOptions : defaultGlow;
				let anyActive = false;
				for (let i = 0; i < slots.length; i++) if (activeFlags[i] && slots[i].group.visible && !slots[i].finished && slots[i].elapsed > .001) {
					anyActive = true;
					break;
				}
				if (!anyActive || strength <= .001) {
					renderer.render(scene, camera);
					return false;
				}
				const prevRT = typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
				const prevFace = typeof renderer.getActiveCubeFace === "function" ? renderer.getActiveCubeFace() : 0;
				const prevMip = typeof renderer.getActiveMipmapLevel === "function" ? renderer.getActiveMipmapLevel() : 0;
				let width, height;
				if (prevRT) {
					width = prevRT.width;
					height = prevRT.height;
				} else if (typeof renderer.getDrawingBufferSize === "function") {
					renderer.getDrawingBufferSize(poolDrawSize);
					width = poolDrawSize.x;
					height = poolDrawSize.y;
				} else {
					renderer.render(scene, camera);
					return false;
				}
				const q = resolveQuality(defaultOptions.quality ?? FIERCE_SLASH_DEFAULTS.quality);
				const cap = q === "low" ? 360 : q === "medium" ? 480 : 640;
				const entry = acquireGlowPipeline(renderer, poolGlowToken, cap);
				poolOwnedPipelines.add(entry);
				const savedEncodes = [];
				for (let i = 0; i < slots.length; i++) {
					if (!activeFlags[i]) continue;
					const hook = RUNTIME_ENCODE_HOOKS.get(slots[i]);
					if (hook) {
						savedEncodes.push(hook);
						hook(0);
					}
				}
				try {
					entry.pipeline.render(scene, camera, poolGroup, strength, width, height, cap, prevRT, prevFace, prevMip, renderOptions);
				} finally {
					const restoreVal = defaultOptions.outputColorSpace === "linear" ? 0 : 1;
					for (let i = 0; i < savedEncodes.length; i++) savedEncodes[i](restoreVal);
				}
				return true;
			},
			cancelAll(fadeSec = .12) {
				for (let i = 0; i < slots.length; i++) if (activeFlags[i]) slots[i].cancel(fadeSec);
			},
			dispose() {
				if (poolDisposed) return;
				poolDisposed = true;
				for (const entry of poolOwnedPipelines) releaseGlowPipeline(entry, poolGlowToken);
				poolOwnedPipelines.clear();
				for (let i = 0; i < slots.length; i++) slots[i].dispose();
				slots.length = 0;
			}
		};
	}

//#endregion
exports.FIERCE_SLASH = FIERCE_SLASH;
exports.FIERCE_SLASH_BASE_RANGE = FIERCE_SLASH_BASE_RANGE;
exports.FIERCE_SLASH_DEFAULTS = FIERCE_SLASH_DEFAULTS;
exports.FIERCE_SLASH_DOUBLE_DELAY = FIERCE_SLASH_DOUBLE_DELAY;
exports.FIERCE_SLASH_DURATION = FIERCE_SLASH_DURATION;
exports.FIERCE_SLASH_LAYER_NAMES = FIERCE_SLASH_LAYER_NAMES;
exports.FIERCE_SLASH_SINGLE_DURATION = FIERCE_SLASH_SINGLE_DURATION;
exports.FIERCE_SLASH_TRIPLE_DELAYS = FIERCE_SLASH_TRIPLE_DELAYS;
exports.createFierceSlashEffect = createFierceSlashEffect;
exports.createFierceSlashPool = createFierceSlashPool;
exports.normalizeFierceSlashOptions = normalizeFierceSlashOptions;
exports.prewarmFierceSlash = prewarmFierceSlash;
return exports;
}
