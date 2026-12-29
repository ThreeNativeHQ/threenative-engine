// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/iceShard.js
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

//#region src/effects/ice-shard-runtime.js
/**
	* FrostcrystalDartVFX — Pure Standalone Three.js ES Module (18 Distinct Layers, GPU-Batched)
	* Cinema-Grade 360° "霜晶飛矢" (Frostcrystal Dart · VFX 03 Complete Remake)
	*
	* Zero external dependencies beyond `three`.
	* - 18 genuinely distinct visual VFX layers across a deterministic 4.80s 4-Act timeline:
	*   Act 1 (0.00-0.85s): Arcane Cryo-Forge — 6-fold frost sigil, radial convergence streams,
	*                       sculpted faceted lance crystallization, companion spur lock, fletching unfurl
	*   Act 2 (0.85-2.15s): Hypersonic Glacial Flight — launch shock rings, Mach-frost bow cone,
	*                       twin 3D helical frost ribbons, sub-zero vapor plumes, tumbling 3D ice chips,
	*                       6-point snowflake glitter dust, frozen ground rime wake
	*   Act 3 (2.15-3.45s): Crystalline Piercing Impact — instant white-cyan starburst core (NO impact frame),
	*                       26 staggered needle energy rays, 3 rotating shattered frost arcs,
	*                       16-spike 3D radial glacial crystal bloom crown, 64 ballistic bouncing ice shrapnel,
	*                       expanding ground frost fracture seal & pressure ring
	*   Act 4 (3.45-4.80s): Sublimation Dissolve — glowing crack fracture, clean sublimation into diamond dust
	* - 100% manifold welded/indexed procedural crystal geometry (ZERO unshared IcosahedronGeometry gaps,
	*   mathematically verified outward winding — ZERO inside-out rendering bugs)
	* - Built-in shared calibrated Level-2 selective linear glow via `fx.render(renderer, scene, camera)`
	*   with automatic idle / glow-off direct pass-through & light-background VFX isolation
	* - Deterministic `seek(seconds)`, `update(deltaSeconds)`, `reset()`, `setOptions()`, `prewarm()`, `dispose()`
	*/
	const FROSTCRYSTAL_DART_TIMING = Object.freeze({
		duration: 4.8,
		launchTime: .85,
		impactTime: 2.15,
		sublimationStart: 3.35,
		activeCutoff: 4.78,
		startX: -4.2,
		impactX: 3.6,
		flightY: 1.42,
		seed: 27561
	});
	const FROSTCRYSTAL_DART_DURATION = FROSTCRYSTAL_DART_TIMING.duration;
	const FROSTCRYSTAL_DART_DEFAULTS = Object.freeze({
		color: "#4ee8ff",
		secondaryColor: "#8b5cf6",
		size: 1,
		speed: 1,
		intensity: 1.05,
		crystalSharpness: 1.15,
		trailIntensity: 1,
		impactScale: 1,
		density: 1,
		glowIntensity: 1,
		quality: "high"
	});
	const QUALITY_PROFILES = Object.freeze({
		high: Object.freeze({
			chipCount: 48,
			dustCount: 210,
			shrapnelCount: 64,
			vaporCount: 34,
			streamSegs: 18,
			ribbonSegs: 30
		}),
		medium: Object.freeze({
			chipCount: 34,
			dustCount: 140,
			shrapnelCount: 44,
			vaporCount: 24,
			streamSegs: 16,
			ribbonSegs: 24
		}),
		low: Object.freeze({
			chipCount: 22,
			dustCount: 88,
			shrapnelCount: 28,
			vaporCount: 16,
			streamSegs: 12,
			ribbonSegs: 18
		})
	});
	function finiteRange(value, min, max, fallback) {
		const n = Number(value);
		if (!Number.isFinite(n)) return fallback;
		return n < min ? min : n > max ? max : n;
	}
	function hexColor(value, fallback) {
		if (typeof value === "string") {
			const trimmed = value.trim();
			if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
		}
		return fallback;
	}
	function clampVal(v, lo, hi) {
		return v < lo ? lo : v > hi ? hi : v;
	}
	function hexToSrgbHsl(hex) {
		const n = parseInt(hex.slice(1), 16);
		const r = (n >> 16 & 255) / 255;
		const g = (n >> 8 & 255) / 255;
		const b = (n & 255) / 255;
		const max = Math.max(r, g, b), min = Math.min(r, g, b);
		const l = (max + min) * .5;
		let h = 0, s = 0;
		if (max !== min) {
			const d = max - min;
			s = l > .5 ? d / (2 - max - min) : d / (max + min);
			if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
			else if (max === g) h = (b - r) / d + 2;
			else h = (r - g) / d + 4;
			h /= 6;
		}
		return {
			h,
			s,
			l
		};
	}
	function srgbHslToHex(h, s, l) {
		const hue = (h % 1 + 1) % 1;
		const sat = clampVal(s, 0, 1);
		const lig = clampVal(l, 0, 1);
		let r, g, b;
		if (sat <= 1e-4) r = g = b = lig;
		else {
			const q = lig < .5 ? lig * (1 + sat) : lig + sat - lig * sat;
			const p = 2 * lig - q;
			const hue2rgb = (t) => {
				let tt = t;
				if (tt < 0) tt += 1;
				if (tt > 1) tt -= 1;
				if (tt < 1 / 6) return p + (q - p) * 6 * tt;
				if (tt < 1 / 2) return q;
				if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
				return p;
			};
			r = hue2rgb(hue + 1 / 3);
			g = hue2rgb(hue);
			b = hue2rgb(hue - 1 / 3);
		}
		const toHex = (v) => Math.round(clampVal(v, 0, 1) * 255).toString(16).padStart(2, "0");
		return "#" + toHex(r) + toHex(g) + toHex(b);
	}
	function deriveFrostcrystalDartPalette(colorHex, secondaryHex) {
		const primary = hexColor(colorHex, FROSTCRYSTAL_DART_DEFAULTS.color);
		const accent = hexColor(secondaryHex, FROSTCRYSTAL_DART_DEFAULTS.secondaryColor);
		if (primary === "#4ee8ff") return {
			core: "#f2fdff",
			primary: "#4ee8ff",
			mid: "#1070e8",
			deep: "#061b4d",
			accent
		};
		const { h, s, l } = hexToSrgbHsl(primary);
		const isNeutral = s < .08;
		const coolShift = h >= .2 && h <= .68;
		const coreH = isNeutral ? h : (h + .035) % 1;
		const coreS = isNeutral ? 0 : clampVal(s * .85, .55, .92);
		const coreL = isNeutral ? .97 : clampVal(Math.max(l + .28, .84), .84, .93);
		const midH = isNeutral ? .6 : (h + (coolShift ? .045 : -.04) + 1) % 1;
		const midS = isNeutral ? .08 : clampVal(Math.max(s, .84), .84, .96);
		const midL = isNeutral ? clampVal(l * .58, .28, .54) : clampVal(l * .74, .36, .48);
		const deepH = isNeutral ? .62 : (h + (coolShift ? .07 : -.06) + 1) % 1;
		const deepS = isNeutral ? .12 : clampVal(Math.max(s, .8), .8, .92);
		const deepL = isNeutral ? clampVal(l * .22, .08, .18) : clampVal(l * .28, .12, .17);
		return {
			core: srgbHslToHex(coreH, coreS, coreL),
			primary,
			mid: srgbHslToHex(midH, midS, midL),
			deep: srgbHslToHex(deepH, deepS, deepL),
			accent
		};
	}
	function normalizeFrostcrystalDartOptions(options = {}) {
		const quality = options.quality === "low" || options.quality === "medium" ? options.quality : "high";
		return {
			color: hexColor(options.color ?? options.colorPrimary, FROSTCRYSTAL_DART_DEFAULTS.color),
			secondaryColor: hexColor(options.secondaryColor ?? options.colorAccent, FROSTCRYSTAL_DART_DEFAULTS.secondaryColor),
			size: finiteRange(options.size, .25, 2, FROSTCRYSTAL_DART_DEFAULTS.size),
			speed: finiteRange(options.speed, .2, 2.5, FROSTCRYSTAL_DART_DEFAULTS.speed),
			intensity: finiteRange(options.intensity, .45, 1.85, FROSTCRYSTAL_DART_DEFAULTS.intensity),
			crystalSharpness: finiteRange(options.crystalSharpness, .4, 1.85, FROSTCRYSTAL_DART_DEFAULTS.crystalSharpness),
			trailIntensity: finiteRange(options.trailIntensity, 0, 1.8, FROSTCRYSTAL_DART_DEFAULTS.trailIntensity),
			impactScale: finiteRange(options.impactScale, .5, 1.7, FROSTCRYSTAL_DART_DEFAULTS.impactScale),
			density: finiteRange(options.density, .25, 1, FROSTCRYSTAL_DART_DEFAULTS.density),
			glowIntensity: finiteRange(options.glowIntensity, 0, 2.2, FROSTCRYSTAL_DART_DEFAULTS.glowIntensity),
			quality
		};
	}
	function createRng(seed) {
		let s = seed >>> 0;
		return () => {
			s = Math.imul(1664525, s) + 1013904223 >>> 0;
			return s / 4294967296;
		};
	}
	function clamp01(x) {
		return x < 0 ? 0 : x > 1 ? 1 : x;
	}
	function evalFlightProgress(t) {
		const { launchTime, impactTime } = FROSTCRYSTAL_DART_TIMING;
		if (t <= launchTime) return 0;
		if (t >= impactTime) return 1;
		const u = (t - launchTime) / (impactTime - launchTime);
		return .34 * (1 - Math.pow(1 - u, 2.25)) + .66 * Math.pow(u, 1.38);
	}
	function evalDartHeadX(t) {
		const { startX, impactX } = FROSTCRYSTAL_DART_TIMING;
		return startX + (impactX - startX) * evalFlightProgress(t);
	}
	function buildPaddedVoronoiTable(c, ptsX, ptsY, ptsH) {
		const stride = c + 2;
		const padX = new Float32Array(stride * stride);
		const padY = new Float32Array(stride * stride);
		const padH = ptsH ? new Float32Array(stride * stride) : null;
		for (let py = 0; py < stride; py++) {
			const oy = py - 1;
			const ny = (oy + c) % c;
			const wrapY = oy - ny;
			for (let px = 0; px < stride; px++) {
				const ox = px - 1;
				const nx = (ox + c) % c;
				const wrapX = ox - nx;
				const src = ny * c + nx;
				const dst = py * stride + px;
				padX[dst] = ptsX[src] + wrapX;
				padY[dst] = ptsY[src] + wrapY;
				if (padH) padH[dst] = ptsH[src];
			}
		}
		return {
			stride,
			padX,
			padY,
			padH
		};
	}
	const EXP_LUT_MAX = 10;
	const EXP_LUT_SZ = 1024;
	const EXP_LUT_SCALE = 1023 / EXP_LUT_MAX;
	const EXP_LUT = (() => {
		const arr = new Float32Array(EXP_LUT_SZ);
		for (let i = 0; i < EXP_LUT_SZ; i++) arr[i] = Math.exp(-(i / EXP_LUT_SCALE));
		return arr;
	})();
	const _vOut = /* @__PURE__ */ new Float64Array(3);
	function sampleGridNoise(grid, size, u, v, px, py) {
		const iu = u | 0;
		const iv = v | 0;
		const fu = u - (u >= 0 ? iu : u === iu ? iu : iu - 1);
		const fv = v - (v >= 0 ? iv : v === iv ? iv : iv - 1);
		const x = fu * px;
		const y = fv * py;
		const ix = x | 0;
		const iy = y | 0;
		const fx = x - ix;
		const fy = y - iy;
		const sx = fx * fx * (3 - 2 * fx);
		const sy = fy * fy * (3 - 2 * fy);
		const x1 = ix + 1 === px ? 0 : ix + 1;
		const y0 = iy * size;
		const y1 = (iy + 1 === py ? 0 : iy + 1) * size;
		const n00 = grid[ix + y0];
		const n10 = grid[x1 + y0];
		const n01 = grid[ix + y1];
		const n11 = grid[x1 + y1];
		const a = n00 + (n10 - n00) * sx;
		return a + (n01 + (n11 - n01) * sx - a) * sy;
	}
	function evalVoronoiH(gu, gv, stride, padX, padY, padH, out) {
		const r0 = (gv | 0) * stride + (gu | 0);
		let d1 = 99, d2 = 99, bh = .5;
		for (let oy = 0; oy < 3; oy++) {
			const rb = r0 + oy * stride;
			for (let ox = 0; ox < 3; ox++) {
				const k = rb + ox;
				const dx = padX[k] - gu;
				const dy = padY[k] - gv;
				const d = dx * dx + dy * dy;
				if (d < d1) {
					d2 = d1;
					d1 = d;
					bh = padH[k];
				} else if (d < d2) d2 = d;
			}
		}
		out[0] = d1;
		out[1] = d2;
		out[2] = bh;
	}
	function evalVoronoi(gu, gv, stride, padX, padY, out) {
		const r0 = (gv | 0) * stride + (gu | 0);
		let d1 = 99, d2 = 99;
		for (let oy = 0; oy < 3; oy++) {
			const rb = r0 + oy * stride;
			for (let ox = 0; ox < 3; ox++) {
				const k = rb + ox;
				const dx = padX[k] - gu;
				const dy = padY[k] - gv;
				const d = dx * dx + dy * dy;
				if (d < d1) {
					d2 = d1;
					d1 = d;
				} else if (d < d2) d2 = d;
			}
		}
		out[0] = d1;
		out[1] = d2;
	}
	function createFrostNoiseTexture(seed) {
		const size = 256;
		const inv = 1 / size;
		const rng = createRng(seed ^ 999068119);
		const grid = new Float32Array(size * size);
		for (let i = 0; i < grid.length; i++) grid[i] = rng();
		const cellCount = 6;
		const cellPtsX = /* @__PURE__ */ new Float32Array(36);
		const cellPtsY = /* @__PURE__ */ new Float32Array(36);
		for (let cy = 0; cy < cellCount; cy++) for (let cx = 0; cx < cellCount; cx++) {
			const idx = cy * cellCount + cx;
			cellPtsX[idx] = cx + .14 + rng() * .72;
			cellPtsY[idx] = cy + .14 + rng() * .72;
		}
		const { stride, padX, padY } = buildPaddedVoronoiTable(cellCount, cellPtsX, cellPtsY, null);
		const vOut = _vOut;
		const expLut = EXP_LUT;
		const expScale = EXP_LUT_SCALE;
		const expMax = EXP_LUT_MAX;
		const data = new Uint8Array(size * size * 4);
		for (let py = 0; py < size; py++) {
			const v = py * inv;
			const rowOff = py * size;
			const gv = v * cellCount;
			for (let px = 0; px < size; px++) {
				const u = px * inv;
				const w1x = (sampleGridNoise(grid, size, u, v, 4, 4) - .5) * .28;
				const w1y = (sampleGridNoise(grid, size, u + .37, v + .61, 4, 4) - .5) * .28;
				const wu = u + w1x;
				const wv = v + w1y;
				const rVal = .54 * sampleGridNoise(grid, size, wu, wv, 4, 4) + .31 * sampleGridNoise(grid, size, wu * 1.1 + .13, wv * 1.1 + .29, 8, 8) + .15 * sampleGridNoise(grid, size, wu + .41, wv + .19, 16, 16);
				evalVoronoi(u * cellCount, gv, stride, padX, padY, vOut);
				let crackLine = 0;
				if (vOut[1] - vOut[0] < 1.55) {
					const eArg = (Math.sqrt(vOut[1]) - Math.sqrt(vOut[0])) * 13.5;
					if (eArg < expMax) crackLine = expLut[eArg * expScale | 0];
				}
				const ridge2 = 1 - Math.abs(sampleGridNoise(grid, size, wu, wv, 10, 10) * 2 - 1);
				const gVal = clamp01(crackLine * .78 + ridge2 * ridge2 * .32);
				const bVal = clamp01(.58 * sampleGridNoise(grid, size, u, v, 3, 18) + .28 * sampleGridNoise(grid, size, u + .23, v + .51, 6, 36) + .14 * sampleGridNoise(grid, size, u + .67, v + .11, 12, 48));
				const aVal = clamp01(.65 * sampleGridNoise(grid, size, u + .17, v + .43, 16, 16) + .35 * sampleGridNoise(grid, size, u + .53, v + .89, 32, 32));
				const idx = (rowOff + px) * 4;
				data[idx] = rVal * 255 + .5 | 0;
				data[idx + 1] = gVal * 255 + .5 | 0;
				data[idx + 2] = bVal * 255 + .5 | 0;
				data[idx + 3] = aVal * 255 + .5 | 0;
			}
		}
		const tex = new three.DataTexture(data, size, size, three.RGBAFormat);
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.magFilter = three.LinearFilter;
		tex.minFilter = three.LinearFilter;
		tex.generateMipmaps = false;
		tex.needsUpdate = true;
		return tex;
	}
	function createFrostGroundTexture(seed) {
		const size = 512;
		const inv = 1 / size;
		const rng = createRng(seed ^ 1817061811);
		const gSz = 128;
		const gMask = 127;
		const grid = /* @__PURE__ */ new Float32Array(16384);
		for (let i = 0; i < grid.length; i++) grid[i] = rng();
		const sampleN = (u, v, p) => {
			const pm = p - 1;
			const x = (u - Math.floor(u)) * p;
			const y = (v - Math.floor(v)) * p;
			const ix = x | 0;
			const iy = y | 0;
			const fx = x - ix;
			const fy = y - iy;
			const sx = fx * fx * (3 - 2 * fx);
			const sy = fy * fy * (3 - 2 * fy);
			const x0 = ix & pm & gMask;
			const x1 = ix + 1 & pm & gMask;
			const y0 = (iy & pm & gMask) * gSz;
			const y1 = (iy + 1 & pm & gMask) * gSz;
			const n00 = grid[x0 + y0];
			const n10 = grid[x1 + y0];
			const n01 = grid[x0 + y1];
			const n11 = grid[x1 + y1];
			const a = n00 + (n10 - n00) * sx;
			return a + (n01 + (n11 - n01) * sx - a) * sy;
		};
		const lutSz = 128;
		const lutMask = 127;
		const lutInv = 1 / lutSz;
		const lutWX = /* @__PURE__ */ new Float32Array(16384);
		const lutWY = /* @__PURE__ */ new Float32Array(16384);
		const lutW2X = /* @__PURE__ */ new Float32Array(16384);
		const lutW2Y = /* @__PURE__ */ new Float32Array(16384);
		const lutGrain = /* @__PURE__ */ new Float32Array(16384);
		for (let ly = 0; ly < lutSz; ly++) {
			const v = ly * lutInv;
			const row = ly * lutSz;
			for (let lx = 0; lx < lutSz; lx++) {
				const u = lx * lutInv;
				const i = row + lx;
				lutWX[i] = (sampleN(u, v, 4) - .5) * .24 + (sampleN(u + .31, v + .17, 8) - .5) * .09;
				lutWY[i] = (sampleN(u + .53, v + .29, 4) - .5) * .24 + (sampleN(u + .71, v + .63, 8) - .5) * .09;
				lutW2X[i] = (sampleN(u + .19, v + .83, 16) - .5) * .04;
				lutW2Y[i] = (sampleN(u + .47, v + .11, 16) - .5) * .04;
				lutGrain[i] = sampleN(u, v, 16) * .55 + sampleN(u + .37, v + .61, 32) * .45;
			}
		}
		const c1 = 5;
		const p1X = /* @__PURE__ */ new Float32Array(25);
		const p1Y = /* @__PURE__ */ new Float32Array(25);
		const p1H = /* @__PURE__ */ new Float32Array(25);
		for (let cy = 0; cy < c1; cy++) for (let cx = 0; cx < c1; cx++) {
			const idx = cy * c1 + cx;
			p1X[idx] = cx + .1 + rng() * .8;
			p1Y[idx] = cy + .1 + rng() * .8;
			p1H[idx] = .2 + rng() * .8;
		}
		const t1 = buildPaddedVoronoiTable(c1, p1X, p1Y, p1H);
		const c2 = 11;
		const p2X = /* @__PURE__ */ new Float32Array(121);
		const p2Y = /* @__PURE__ */ new Float32Array(121);
		for (let cy = 0; cy < c2; cy++) for (let cx = 0; cx < c2; cx++) {
			const idx = cy * c2 + cx;
			p2X[idx] = cx + .12 + rng() * .76;
			p2Y[idx] = cy + .12 + rng() * .76;
		}
		const t2 = buildPaddedVoronoiTable(c2, p2X, p2Y, null);
		const c3 = 9;
		const p3X = /* @__PURE__ */ new Float32Array(81);
		const p3Y = /* @__PURE__ */ new Float32Array(81);
		const p3H = /* @__PURE__ */ new Float32Array(81);
		for (let cy = 0; cy < c3; cy++) for (let cx = 0; cx < c3; cx++) {
			const idx = cy * c3 + cx;
			p3X[idx] = cx + .14 + rng() * .72;
			p3Y[idx] = cy + .14 + rng() * .72;
			p3H[idx] = .25 + rng() * .75;
		}
		const t3 = buildPaddedVoronoiTable(c3, p3X, p3Y, p3H);
		const p1s = t1.stride, pad1X = t1.padX, pad1Y = t1.padY, pad1H = t1.padH;
		const p2s = t2.stride, pad2X = t2.padX, pad2Y = t2.padY;
		const p3s = t3.stride, pad3X = t3.padX, pad3Y = t3.padY, pad3H = t3.padH;
		const expLut = EXP_LUT;
		const expScale = EXP_LUT_SCALE;
		const expMax = EXP_LUT_MAX;
		const data = new Uint8Array(size * size * 4);
		for (let py = 0; py < size; py++) {
			const v = py * inv;
			const rowOff = py * size;
			const lyF = py * .25;
			const ly0 = lyF | 0;
			const ly1 = ly0 + 1 & lutMask;
			const ty = lyF - ly0;
			const lRow0 = ly0 * lutSz;
			const lRow1 = ly1 * lutSz;
			for (let px = 0; px < size; px++) {
				const u = px * inv;
				const lxF = px * .25;
				const lx0 = lxF | 0;
				const lx1 = lx0 + 1 & lutMask;
				const tx = lxF - lx0;
				const i00 = lRow0 + lx0, i10 = lRow0 + lx1;
				const i01 = lRow1 + lx0, i11 = lRow1 + lx1;
				const wX0 = lutWX[i00] + (lutWX[i10] - lutWX[i00]) * tx;
				const wX = wX0 + (lutWX[i01] + (lutWX[i11] - lutWX[i01]) * tx - wX0) * ty;
				const wY0 = lutWY[i00] + (lutWY[i10] - lutWY[i00]) * tx;
				const wY = wY0 + (lutWY[i01] + (lutWY[i11] - lutWY[i01]) * tx - wY0) * ty;
				let wuNorm = u + wX;
				if (wuNorm < 0) wuNorm += 1;
				else if (wuNorm >= 1) wuNorm -= 1;
				let wvNorm = v + wY;
				if (wvNorm < 0) wvNorm += 1;
				else if (wvNorm >= 1) wvNorm -= 1;
				evalVoronoiH(wuNorm * c1, wvNorm * c1, p1s, pad1X, pad1Y, pad1H, _vOut);
				const bestH = _vOut[2];
				let majorFault = 0;
				let bevelRamp = 1;
				if (_vOut[1] - _vOut[0] < .44) {
					const edge1 = Math.sqrt(_vOut[1]) - Math.sqrt(_vOut[0]);
					const e1Arg = edge1 * 48;
					if (e1Arg < expMax) majorFault = expLut[e1Arg * expScale | 0];
					if (edge1 < .12) {
						const bt = edge1 <= 0 ? 0 : edge1 * 8.33333333;
						bevelRamp = bt * bt * (3 - 2 * bt);
					}
				}
				const w2x0 = lutW2X[i00] + (lutW2X[i10] - lutW2X[i00]) * tx;
				const w2x = w2x0 + (lutW2X[i01] + (lutW2X[i11] - lutW2X[i01]) * tx - w2x0) * ty;
				const w2y0 = lutW2Y[i00] + (lutW2Y[i10] - lutW2Y[i00]) * tx;
				const w2y = w2y0 + (lutW2Y[i01] + (lutW2Y[i11] - lutW2Y[i01]) * tx - w2y0) * ty;
				let wu2 = wuNorm + w2x;
				if (wu2 < 0) wu2 += 1;
				else if (wu2 >= 1) wu2 -= 1;
				let wv2 = wvNorm + w2y;
				if (wv2 < 0) wv2 += 1;
				else if (wv2 >= 1) wv2 -= 1;
				evalVoronoi(wu2 * c2, wv2 * c2, p2s, pad2X, pad2Y, _vOut);
				let minorSplinter = 0;
				if (_vOut[1] - _vOut[0] < .56) {
					const e2Arg = (Math.sqrt(_vOut[1]) - Math.sqrt(_vOut[0])) * 38;
					if (e2Arg < expMax) minorSplinter = expLut[e2Arg * expScale | 0];
				}
				let wu3 = u + wX * .12;
				if (wu3 < 0) wu3 += 1;
				else if (wu3 >= 1) wu3 -= 1;
				let wv3 = v + wY * .12;
				if (wv3 < 0) wv3 += 1;
				else if (wv3 >= 1) wv3 -= 1;
				evalVoronoiH(wu3 * c3, wv3 * c3, p3s, pad3X, pad3Y, pad3H, _vOut);
				const shardH = _vOut[2];
				let crystalBevel = 1;
				let edge3Glow = 0;
				if (_vOut[1] - _vOut[0] < .86) {
					const edge3 = Math.sqrt(_vOut[1]) - Math.sqrt(_vOut[0]);
					if (edge3 < .14) {
						const ct = edge3 <= 0 ? 0 : edge3 * 7.14285714;
						crystalBevel = ct * ct * (3 - 2 * ct);
					}
					const e3Arg = edge3 * 24;
					if (e3Arg < expMax) edge3Glow = expLut[e3Arg * expScale | 0] * .25;
				}
				const mg0 = lutGrain[i00] + (lutGrain[i10] - lutGrain[i00]) * tx;
				const microGrain = mg0 + (lutGrain[i01] + (lutGrain[i11] - lutGrain[i01]) * tx - mg0) * ty;
				const rVal = clamp01(bestH * .5 + bevelRamp * .34 + microGrain * .16 - minorSplinter * .18);
				const gVal = clamp01(majorFault * .98 + minorSplinter * (.42 + .28 * bestH));
				const bVal = clamp01(shardH * .58 + crystalBevel * .32 + edge3Glow);
				const spk2 = rng();
				const aVal = clamp01(spk2 > .984 ? .76 + (spk2 - .984) * 15 : microGrain * microGrain * .25);
				const idx = (rowOff + px) * 4;
				data[idx] = rVal * 255 + .5 | 0;
				data[idx + 1] = gVal * 255 + .5 | 0;
				data[idx + 2] = bVal * 255 + .5 | 0;
				data[idx + 3] = aVal * 255 + .5 | 0;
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
	function signedVolumeOfTriangles(positions) {
		let vol6 = 0;
		for (let i = 0; i < positions.length; i += 9) {
			const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
			const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
			const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];
			const cx1 = by * cz - bz * cy;
			const cy1 = bz * cx - bx * cz;
			const cz1 = bx * cy - by * cx;
			vol6 += ax * cx1 + ay * cy1 + az * cz1;
		}
		return vol6 / 6;
	}
	function finalizeFacetedSolid(posArr, uvArr, ridgeArr, axialArr, partArr, seedArr, facetUvArr = null) {
		if (signedVolumeOfTriangles(posArr) < 0) for (let i = 0; i < posArr.length; i += 9) {
			for (let k = 0; k < 3; k++) {
				const tmp = posArr[i + 3 + k];
				posArr[i + 3 + k] = posArr[i + 6 + k];
				posArr[i + 6 + k] = tmp;
			}
			const uIdx = i / 9 * 6;
			for (let k = 0; k < 2; k++) {
				const tmp = uvArr[uIdx + 2 + k];
				uvArr[uIdx + 2 + k] = uvArr[uIdx + 4 + k];
				uvArr[uIdx + 4 + k] = tmp;
			}
			if (facetUvArr) for (let k = 0; k < 2; k++) {
				const tmp = facetUvArr[uIdx + 2 + k];
				facetUvArr[uIdx + 2 + k] = facetUvArr[uIdx + 4 + k];
				facetUvArr[uIdx + 4 + k] = tmp;
			}
			const sIdx = i / 3;
			const swapScalar = (arr) => {
				const tmp = arr[sIdx + 1];
				arr[sIdx + 1] = arr[sIdx + 2];
				arr[sIdx + 2] = tmp;
			};
			swapScalar(ridgeArr);
			swapScalar(axialArr);
			if (partArr) swapScalar(partArr);
			if (seedArr) swapScalar(seedArr);
		}
		const nrmArr = new Float32Array(posArr.length);
		for (let i = 0; i < posArr.length; i += 9) {
			const ax = posArr[i], ay = posArr[i + 1], az = posArr[i + 2];
			const bx = posArr[i + 3], by = posArr[i + 4], bz = posArr[i + 5];
			const cx = posArr[i + 6], cy = posArr[i + 7], cz = posArr[i + 8];
			const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
			const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
			let nx = e1y * e2z - e1z * e2y;
			let ny = e1z * e2x - e1x * e2z;
			let nz = e1x * e2y - e1y * e2x;
			const len = Math.hypot(nx, ny, nz) || 1;
			nx /= len;
			ny /= len;
			nz /= len;
			nrmArr[i] = nx;
			nrmArr[i + 1] = ny;
			nrmArr[i + 2] = nz;
			nrmArr[i + 3] = nx;
			nrmArr[i + 4] = ny;
			nrmArr[i + 5] = nz;
			nrmArr[i + 6] = nx;
			nrmArr[i + 7] = ny;
			nrmArr[i + 8] = nz;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(posArr, 3));
		geo.setAttribute("normal", new three.BufferAttribute(nrmArr, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvArr, 2));
		geo.setAttribute("aRidge", new three.Float32BufferAttribute(ridgeArr, 1));
		geo.setAttribute("aAxial", new three.Float32BufferAttribute(axialArr, 1));
		if (facetUvArr) geo.setAttribute("aFacetUv", new three.Float32BufferAttribute(facetUvArr, 2));
		if (partArr) geo.setAttribute("aPart", new three.Float32BufferAttribute(partArr, 1));
		if (seedArr) geo.setAttribute("aSeed", new three.Float32BufferAttribute(seedArr, 1));
		return geo;
	}
	/**
	* Builds a closed, watertight multi-ring sculpted crystal prism aligned along +X.
	* Adjacent facets share EXACT corner coordinates (zero cracks), while flat normals
	* + aFacetUv edge-distance attributes yield razor-sharp jewel-cut glacial bevel glints
	* ONLY on actual crystal ridges (leaving facet interiors rich deep sapphire-indigo!).
	*/
	function appendCrystalPrism(target, { xMin = -1.25, xMax = 1.55, rings = null, sides = 8, twist = 0, offset = [
		0,
		0,
		0
	], rotEuler = [
		0,
		0,
		0
	], part = 0, seedVal = 0 }) {
		const defaultRings = [
			{
				x: xMin,
				ry: 0,
				rz: 0,
				ridge: 1,
				axial: 0
			},
			{
				x: xMin + (xMax - xMin) * .16,
				ry: .215,
				rz: .195,
				ridge: .55,
				axial: .16
			},
			{
				x: xMin + (xMax - xMin) * .34,
				ry: .34,
				rz: .295,
				ridge: .95,
				axial: .36
			},
			{
				x: xMin + (xMax - xMin) * .62,
				ry: .285,
				rz: .245,
				ridge: .72,
				axial: .62
			},
			{
				x: xMin + (xMax - xMin) * .84,
				ry: .135,
				rz: .115,
				ridge: .85,
				axial: .84
			},
			{
				x: xMax,
				ry: 0,
				rz: 0,
				ridge: 1,
				axial: 1
			}
		];
		const prof = rings || defaultRings;
		const quat = new three.Quaternion().setFromEuler(new three.Euler(rotEuler[0], rotEuler[1], rotEuler[2], "XYZ"));
		const offVec = new three.Vector3(offset[0], offset[1], offset[2]);
		const tmp = new three.Vector3();
		const ringVerts = prof.map((r, rIdx) => {
			const pts = [];
			const frac = rIdx / (prof.length - 1);
			const ringTwist = twist * frac;
			for (let k = 0; k < sides; k++) {
				const a = k / sides * Math.PI * 2 + ringTwist;
				const facetMod = sides >= 6 ? 1 + (k % 2 === 0 ? .15 : -.08) : 1;
				const x = r.x;
				const y = Math.cos(a) * r.ry * facetMod;
				const z = Math.sin(a) * r.rz * facetMod;
				tmp.set(x, y, z).applyQuaternion(quat).add(offVec);
				pts.push([
					tmp.x,
					tmp.y,
					tmp.z,
					frac,
					k / sides,
					r.ridge,
					r.axial
				]);
			}
			return pts;
		});
		const localPos = [];
		const localUv = [];
		const localRidge = [];
		const localAxial = [];
		const localFacetUv = [];
		const pushTri = (a, b, c, fa, fb, fc) => {
			localPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
			localUv.push(a[3], a[4], b[3], b[4], c[3], c[4]);
			localRidge.push(a[5], b[5], c[5]);
			localAxial.push(a[6], b[6], c[6]);
			localFacetUv.push(fa[0], fa[1], fb[0], fb[1], fc[0], fc[1]);
		};
		for (let r = 0; r < prof.length - 1; r++) {
			const curr = ringVerts[r];
			const next = ringVerts[r + 1];
			const currZero = prof[r].ry <= 1e-5 && prof[r].rz <= 1e-5;
			const nextZero = prof[r + 1].ry <= 1e-5 && prof[r + 1].rz <= 1e-5;
			for (let k = 0; k < sides; k++) {
				const kNext = (k + 1) % sides;
				if (currZero && !nextZero) pushTri(curr[0], next[k], next[kNext], [0, .5], [1, 0], [1, 1]);
				else if (!currZero && nextZero) pushTri(curr[k], next[0], curr[kNext], [0, 0], [1, .5], [0, 1]);
				else if (!currZero && !nextZero) {
					pushTri(curr[k], next[k], next[kNext], [0, 0], [1, 0], [1, 1]);
					pushTri(curr[k], next[kNext], curr[kNext], [0, 0], [1, 1], [0, 1]);
				}
			}
		}
		if (signedVolumeOfTriangles(localPos) < 0) for (let i = 0; i < localPos.length; i += 9) {
			for (let k = 0; k < 3; k++) {
				const t = localPos[i + 3 + k];
				localPos[i + 3 + k] = localPos[i + 6 + k];
				localPos[i + 6 + k] = t;
			}
			const uIdx = i / 9 * 6;
			for (let k = 0; k < 2; k++) {
				const t = localUv[uIdx + 2 + k];
				localUv[uIdx + 2 + k] = localUv[uIdx + 4 + k];
				localUv[uIdx + 4 + k] = t;
				const tf = localFacetUv[uIdx + 2 + k];
				localFacetUv[uIdx + 2 + k] = localFacetUv[uIdx + 4 + k];
				localFacetUv[uIdx + 4 + k] = tf;
			}
			const sIdx = i / 3;
			const tR = localRidge[sIdx + 1];
			localRidge[sIdx + 1] = localRidge[sIdx + 2];
			localRidge[sIdx + 2] = tR;
			const tA = localAxial[sIdx + 1];
			localAxial[sIdx + 1] = localAxial[sIdx + 2];
			localAxial[sIdx + 2] = tA;
		}
		const vCount = localPos.length / 3;
		for (let i = 0; i < localPos.length; i++) target.pos.push(localPos[i]);
		for (let i = 0; i < localUv.length; i++) target.uv.push(localUv[i]);
		for (let i = 0; i < localRidge.length; i++) target.ridge.push(localRidge[i]);
		for (let i = 0; i < localAxial.length; i++) target.axial.push(localAxial[i]);
		if (target.facetUv) for (let i = 0; i < localFacetUv.length; i++) target.facetUv.push(localFacetUv[i]);
		if (target.part) for (let i = 0; i < vCount; i++) target.part.push(part);
		if (target.seed) for (let i = 0; i < vCount; i++) target.seed.push(seedVal);
	}
	/**
	* Builds 3 sculpted 120° swept-back razor-sleek faceted crystalline fletching fins around the dart tail.
	* Each fin is a closed diamond-section 3D feather-blade with swallowtail trailing notch.
	*/
	function buildCrystalFletchingGeo() {
		const target = {
			pos: [],
			uv: [],
			ridge: [],
			axial: [],
			facetUv: [],
			part: [],
			seed: []
		};
		const finAngles = [
			0,
			Math.PI * 2 / 3,
			Math.PI * 4 / 3
		];
		for (let f = 0; f < 3; f++) {
			const ang = finAngles[f] + .35;
			const ca = Math.cos(ang);
			const sa = Math.sin(ang);
			const toWorld = (x, r, w) => [
				x,
				ca * r - sa * w,
				sa * r + ca * w
			];
			const verts = [
				toWorld(-.55, .13, 0),
				toWorld(-1.18, .13, 0),
				toWorld(-1.78, .08, 0),
				toWorld(-1.26, .42, 0),
				toWorld(-2.08, .66, 0),
				toWorld(-1.72, .36, 0),
				toWorld(-2.14, .28, 0),
				toWorld(-1.22, .31, .036),
				toWorld(-1.22, .31, -.036)
			];
			const axials = [
				.42,
				.24,
				.08,
				.26,
				.04,
				.14,
				.02,
				.25,
				.25
			];
			const ridges = [
				.9,
				.25,
				.7,
				.95,
				1,
				.85,
				1,
				.45,
				.45
			];
			const fUvs = [
				[.5, 0],
				[.5, .42],
				[.5, .12],
				[.5, 0],
				[0, 0],
				[.5, .06],
				[0, 0],
				[.5, .5],
				[.5, .5]
			];
			const tris = [
				[
					0,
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
					6,
					7
				],
				[
					6,
					2,
					7
				],
				[
					2,
					1,
					7
				],
				[
					1,
					0,
					7
				],
				[
					3,
					0,
					8
				],
				[
					4,
					3,
					8
				],
				[
					5,
					4,
					8
				],
				[
					6,
					5,
					8
				],
				[
					2,
					6,
					8
				],
				[
					1,
					2,
					8
				],
				[
					0,
					1,
					8
				]
			];
			const localPos = [];
			const localUv = [];
			const localRidge = [];
			const localAxial = [];
			const localFacetUv = [];
			for (const [i0, i1, i2] of tris) {
				const a = verts[i0], b = verts[i1], c = verts[i2];
				localPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
				localUv.push(axials[i0], ridges[i0], axials[i1], ridges[i1], axials[i2], ridges[i2]);
				localRidge.push(ridges[i0], ridges[i1], ridges[i2]);
				localAxial.push(axials[i0], axials[i1], axials[i2]);
				localFacetUv.push(fUvs[i0][0], fUvs[i0][1], fUvs[i1][0], fUvs[i1][1], fUvs[i2][0], fUvs[i2][1]);
			}
			if (signedVolumeOfTriangles(localPos) < 0) for (let i = 0; i < localPos.length; i += 9) {
				for (let k = 0; k < 3; k++) {
					const t = localPos[i + 3 + k];
					localPos[i + 3 + k] = localPos[i + 6 + k];
					localPos[i + 6 + k] = t;
				}
				const uIdx = i / 9 * 6;
				for (let k = 0; k < 2; k++) {
					const tf = localFacetUv[uIdx + 2 + k];
					localFacetUv[uIdx + 2 + k] = localFacetUv[uIdx + 4 + k];
					localFacetUv[uIdx + 4 + k] = tf;
				}
				const sIdx = i / 3;
				const tR = localRidge[sIdx + 1];
				localRidge[sIdx + 1] = localRidge[sIdx + 2];
				localRidge[sIdx + 2] = tR;
				const tA = localAxial[sIdx + 1];
				localAxial[sIdx + 1] = localAxial[sIdx + 2];
				localAxial[sIdx + 2] = tA;
			}
			const vCount = localPos.length / 3;
			for (let i = 0; i < localPos.length; i++) target.pos.push(localPos[i]);
			for (let i = 0; i < localUv.length; i++) target.uv.push(localUv[i]);
			for (let i = 0; i < localRidge.length; i++) target.ridge.push(localRidge[i]);
			for (let i = 0; i < localAxial.length; i++) target.axial.push(localAxial[i]);
			for (let i = 0; i < localFacetUv.length; i++) target.facetUv.push(localFacetUv[i]);
			for (let i = 0; i < vCount; i++) {
				target.part.push(f);
				target.seed.push(f / 3);
			}
		}
		return finalizeFacetedSolid(target.pos, target.uv, target.ridge, target.axial, target.part, target.seed, target.facetUv);
	}
	/**
	* Builds the Hero Frostcrystal Lance:
	* - Razor-sleek ~7.4:1 elongated glacial javelin/arrow (x = -1.92 .. +1.96, max r = 0.25)
	* - 4 swept-back crystalline arrowhead barb spurs framing the spear collar
	* - Ultra-slim inner incandescent diamond core (part = 1)
	*/
	function buildHeroCrystalLanceGeo() {
		const target = {
			pos: [],
			uv: [],
			ridge: [],
			axial: [],
			facetUv: [],
			part: [],
			seed: []
		};
		appendCrystalPrism(target, {
			sides: 8,
			twist: .08,
			part: 0,
			seedVal: .15,
			rings: [
				{
					x: -1.92,
					ry: 0,
					rz: 0,
					ridge: 1,
					axial: 0
				},
				{
					x: -1.48,
					ry: .115,
					rz: .105,
					ridge: .45,
					axial: .12
				},
				{
					x: -.78,
					ry: .148,
					rz: .136,
					ridge: .55,
					axial: .3
				},
				{
					x: -.18,
					ry: .172,
					rz: .158,
					ridge: .65,
					axial: .45
				},
				{
					x: .14,
					ry: .252,
					rz: .228,
					ridge: 1,
					axial: .55
				},
				{
					x: .54,
					ry: .236,
					rz: .208,
					ridge: .9,
					axial: .66
				},
				{
					x: 1.18,
					ry: .128,
					rz: .112,
					ridge: .85,
					axial: .82
				},
				{
					x: 1.96,
					ry: 0,
					rz: 0,
					ridge: 1,
					axial: 1
				}
			]
		});
		for (let i = 0; i < 4; i++) {
			const a = i * (Math.PI * .5) + Math.PI * .25;
			appendCrystalPrism(target, {
				sides: 6,
				offset: [
					.06,
					Math.cos(a) * .19,
					Math.sin(a) * .19
				],
				rotEuler: [
					a,
					Math.sin(a) * .28,
					-Math.cos(a) * .28
				],
				part: 0,
				seedVal: .3 + i * .15,
				rings: [
					{
						x: -.62,
						ry: 0,
						rz: 0,
						ridge: 1,
						axial: .34
					},
					{
						x: -.18,
						ry: .068,
						rz: .052,
						ridge: .85,
						axial: .48
					},
					{
						x: .18,
						ry: .072,
						rz: .056,
						ridge: .92,
						axial: .58
					},
					{
						x: .58,
						ry: 0,
						rz: 0,
						ridge: 1,
						axial: .72
					}
				]
			});
		}
		appendCrystalPrism(target, {
			sides: 6,
			part: 1,
			seedVal: .9,
			rings: [
				{
					x: -1.1,
					ry: 0,
					rz: 0,
					ridge: 1,
					axial: .18
				},
				{
					x: .1,
					ry: .072,
					rz: .072,
					ridge: 1,
					axial: .54
				},
				{
					x: 1.15,
					ry: .058,
					rz: .058,
					ridge: 1,
					axial: .82
				},
				{
					x: 2,
					ry: 0,
					rz: 0,
					ridge: 1,
					axial: 1
				}
			]
		});
		return finalizeFacetedSolid(target.pos, target.uv, target.ridge, target.axial, target.part, target.seed, target.facetUv);
	}
	/**
	* Builds 4 razor-slender flanking needle-dart companions in an aerodynamic V-echelon
	* with clear negative space around the hero lance (homage to original "一簇尖冰").
	*/
	function buildCompanionClusterGeo() {
		const target = {
			pos: [],
			uv: [],
			ridge: [],
			axial: [],
			facetUv: [],
			part: [],
			seed: []
		};
		const specs = [
			{
				len: 1.68,
				rad: .078,
				x: -.22,
				ang: .42,
				r: .72,
				tilt: -.04
			},
			{
				len: 1.46,
				rad: .07,
				x: -.68,
				ang: 2.02,
				r: .68,
				tilt: .03
			},
			{
				len: 1.56,
				rad: .074,
				x: -.44,
				ang: 3.64,
				r: .76,
				tilt: -.03
			},
			{
				len: 1.32,
				rad: .064,
				x: -.96,
				ang: 5.2,
				r: .64,
				tilt: .04
			}
		];
		for (let i = 0; i < specs.length; i++) {
			const sp = specs[i];
			const half = sp.len * .5;
			appendCrystalPrism(target, {
				sides: 6,
				twist: .06,
				offset: [
					sp.x,
					Math.cos(sp.ang) * sp.r,
					Math.sin(sp.ang) * sp.r
				],
				rotEuler: [
					sp.ang,
					sp.tilt,
					sp.tilt * .6
				],
				part: i,
				seedVal: (i + .5) / specs.length,
				rings: [
					{
						x: -half * .96,
						ry: 0,
						rz: 0,
						ridge: .95,
						axial: 0
					},
					{
						x: -half * .22,
						ry: sp.rad * .86,
						rz: sp.rad * .76,
						ridge: .65,
						axial: .36
					},
					{
						x: half * .3,
						ry: sp.rad,
						rz: sp.rad * .88,
						ridge: .95,
						axial: .65
					},
					{
						x: half * 1.14,
						ry: 0,
						rz: 0,
						ridge: 1,
						axial: 1
					}
				]
			});
		}
		return finalizeFacetedSolid(target.pos, target.uv, target.ridge, target.axial, target.part, target.seed, target.facetUv);
	}
	/**
	* Merges the 3 opaque dart crystal layers (Hero Lance + Companion Cluster + Fletching Wings)
	* into a SINGLE GPU draw call while preserving per-layer visibility isolation via aCrystalMode!
	*/
	function buildDartCrystalAssemblyGeo() {
		const parts = [
			{
				geo: buildHeroCrystalLanceGeo(),
				mode: 0
			},
			{
				geo: buildCompanionClusterGeo(),
				mode: 1
			},
			{
				geo: buildCrystalFletchingGeo(),
				mode: 2
			}
		];
		let totalVerts = 0;
		for (const p of parts) totalVerts += p.geo.attributes.position.count;
		const pos = new Float32Array(totalVerts * 3);
		const nrm = new Float32Array(totalVerts * 3);
		const uv = new Float32Array(totalVerts * 2);
		const ridge = new Float32Array(totalVerts);
		const axial = new Float32Array(totalVerts);
		const facetUv = new Float32Array(totalVerts * 2);
		const part = new Float32Array(totalVerts);
		const seed = new Float32Array(totalVerts);
		const mode = new Float32Array(totalVerts);
		let vOff = 0;
		for (const p of parts) {
			const g = p.geo;
			const count = g.attributes.position.count;
			pos.set(g.attributes.position.array, vOff * 3);
			nrm.set(g.attributes.normal.array, vOff * 3);
			uv.set(g.attributes.uv.array, vOff * 2);
			ridge.set(g.attributes.aRidge.array, vOff);
			axial.set(g.attributes.aAxial.array, vOff);
			facetUv.set(g.attributes.aFacetUv.array, vOff * 2);
			part.set(g.attributes.aPart.array, vOff);
			seed.set(g.attributes.aSeed.array, vOff);
			mode.fill(p.mode, vOff, vOff + count);
			vOff += count;
			g.dispose();
		}
		const out = new three.BufferGeometry();
		out.setAttribute("position", new three.BufferAttribute(pos, 3));
		out.setAttribute("normal", new three.BufferAttribute(nrm, 3));
		out.setAttribute("uv", new three.BufferAttribute(uv, 2));
		out.setAttribute("aRidge", new three.BufferAttribute(ridge, 1));
		out.setAttribute("aAxial", new three.BufferAttribute(axial, 1));
		out.setAttribute("aFacetUv", new three.BufferAttribute(facetUv, 2));
		out.setAttribute("aPart", new three.BufferAttribute(part, 1));
		out.setAttribute("aSeed", new three.BufferAttribute(seed, 1));
		out.setAttribute("aCrystalMode", new three.BufferAttribute(mode, 1));
		return out;
	}
	/**
	* Builds a tight silhouette-fitted N-gon disc matching PlaneGeometry(2*halfExtent) UVs exactly,
	* cutting 17%-28% of blank outer-corner GPU fragment overdraw BEFORE the fragment shader runs!
	*/
	function buildFittedDiscGeo(halfExtent, sides = 12, onXZ = false) {
		const rOut = halfExtent / Math.cos(Math.PI / sides);
		const pos = [
			0,
			0,
			0
		];
		const uv = [.5, .5];
		const idx = [];
		for (let i = 0; i < sides; i++) {
			const a = i / sides * Math.PI * 2;
			const cx = Math.cos(a) * rOut;
			const cy = Math.sin(a) * rOut;
			if (onXZ) pos.push(cx, 0, -cy);
			else pos.push(cx, cy, 0);
			uv.push(.5 + cx / (halfExtent * 2), .5 + cy / (halfExtent * 2));
		}
		for (let i = 0; i < sides; i++) idx.push(0, 1 + i, 1 + (i + 1) % sides);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		return geo;
	}
	/**
	* Builds the Monumental Grounded 18-Spike Impact Crystal Bloom Crown erupting directly from y = 0.0!
	* Rooted seamlessly into the ground frost seal:
	* - 3 towering forward-leaning hero glacial spires (leaning along dart's +X momentum up to y ~ 3.55)
	* - 7 asymmetric mid-tier flanking crystal crown blades (360° heroic silhouette from every angle)
	* - 8 low outward-radiating ground frost prongs locking the bloom visually into the frozen crater
	*/
	function buildImpactCrystalBloomGeo(seed) {
		const rng = createRng(seed ^ 118795049);
		const pos = [];
		const nrm = [];
		const uv = [];
		const ridge = [];
		const axial = [];
		const facetUv = [];
		const dirAttr = [];
		const metaAttr = [];
		const xAxis = new three.Vector3(1, 0, 0);
		const q = new three.Quaternion();
		const dir = new three.Vector3();
		const v = new three.Vector3();
		const n = new three.Vector3();
		const baseTarget = {
			pos: [],
			uv: [],
			ridge: [],
			axial: [],
			facetUv: []
		};
		appendCrystalPrism(baseTarget, {
			sides: 8,
			twist: .06,
			rings: [
				{
					x: -.06,
					ry: 0,
					rz: 0,
					ridge: .5,
					axial: 0
				},
				{
					x: .08,
					ry: .145,
					rz: .13,
					ridge: .65,
					axial: .12
				},
				{
					x: .34,
					ry: .158,
					rz: .138,
					ridge: .9,
					axial: .38
				},
				{
					x: .68,
					ry: .098,
					rz: .086,
					ridge: .92,
					axial: .7
				},
				{
					x: 1,
					ry: 0,
					rz: 0,
					ridge: 1,
					axial: 1
				}
			]
		});
		const baseGeo = finalizeFacetedSolid(baseTarget.pos, baseTarget.uv, baseTarget.ridge, baseTarget.axial, null, null, baseTarget.facetUv);
		const bPos = baseGeo.attributes.position.array;
		const bNrm = baseGeo.attributes.normal.array;
		const bUv = baseGeo.attributes.uv.array;
		const bRidge = baseGeo.attributes.aRidge.array;
		const bAxial = baseGeo.attributes.aAxial.array;
		const bFacetUv = baseGeo.attributes.aFacetUv.array;
		const bCount = baseGeo.attributes.position.count;
		const spireSpecs = [
			{
				dir: [
					.44,
					.9,
					.04
				],
				len: 3.72,
				rad: 1.48,
				base: [
					-.08,
					-.02,
					0
				],
				delay: 0
			},
			{
				dir: [
					.24,
					.92,
					.36
				],
				len: 2.95,
				rad: 1.18,
				base: [
					.1,
					-.02,
					.18
				],
				delay: .002
			},
			{
				dir: [
					.3,
					.88,
					-.4
				],
				len: 2.82,
				rad: 1.14,
				base: [
					.06,
					-.02,
					-.2
				],
				delay: .003
			},
			{
				dir: [
					-.46,
					.8,
					.38
				],
				len: 2.38,
				rad: 1.04,
				base: [
					-.28,
					-.02,
					.24
				],
				delay: .004
			},
			{
				dir: [
					-.52,
					.78,
					-.34
				],
				len: 2.25,
				rad: 1,
				base: [
					-.3,
					-.02,
					-.22
				],
				delay: .005
			},
			{
				dir: [
					.68,
					.62,
					.42
				],
				len: 2.48,
				rad: 1.02,
				base: [
					.28,
					-.02,
					.26
				],
				delay: .004
			},
			{
				dir: [
					.66,
					.64,
					-.44
				],
				len: 2.35,
				rad: .96,
				base: [
					.26,
					-.02,
					-.26
				],
				delay: .005
			},
			{
				dir: [
					-.08,
					.74,
					.68
				],
				len: 2.18,
				rad: .92,
				base: [
					-.05,
					-.02,
					.36
				],
				delay: .006
			},
			{
				dir: [
					-.12,
					.76,
					-.66
				],
				len: 2.22,
				rad: .94,
				base: [
					-.08,
					-.02,
					-.36
				],
				delay: .007
			},
			{
				dir: [
					-.74,
					.66,
					.05
				],
				len: 2.05,
				rad: .9,
				base: [
					-.4,
					-.02,
					.04
				],
				delay: .008
			},
			{
				dir: [
					.92,
					.36,
					.14
				],
				len: 1.82,
				rad: .82,
				base: [
					.42,
					-.01,
					.12
				],
				delay: .006
			},
			{
				dir: [
					.82,
					.38,
					-.44
				],
				len: 1.62,
				rad: .78,
				base: [
					.36,
					-.01,
					-.32
				],
				delay: .008
			},
			{
				dir: [
					.48,
					.34,
					.82
				],
				len: 1.56,
				rad: .74,
				base: [
					.24,
					-.01,
					.52
				],
				delay: .009
			},
			{
				dir: [
					-.36,
					.36,
					.86
				],
				len: 1.52,
				rad: .72,
				base: [
					-.24,
					-.01,
					.54
				],
				delay: .01
			},
			{
				dir: [
					-.88,
					.4,
					.26
				],
				len: 1.58,
				rad: .76,
				base: [
					-.52,
					-.01,
					.22
				],
				delay: .011
			},
			{
				dir: [
					-.82,
					.38,
					-.42
				],
				len: 1.48,
				rad: .72,
				base: [
					-.48,
					-.01,
					-.32
				],
				delay: .012
			},
			{
				dir: [
					-.22,
					.34,
					-.92
				],
				len: 1.54,
				rad: .74,
				base: [
					-.14,
					-.01,
					-.56
				],
				delay: .01
			},
			{
				dir: [
					.44,
					.36,
					-.84
				],
				len: 1.64,
				rad: .76,
				base: [
					.26,
					-.01,
					-.48
				],
				delay: .008
			}
		];
		const spikeCount = spireSpecs.length;
		for (let i = 0; i < spikeCount; i++) {
			const sp = spireSpecs[i];
			dir.set(sp.dir[0], sp.dir[1], sp.dir[2]).normalize();
			const len = sp.len;
			const radScale = sp.rad;
			const delay = sp.delay;
			q.setFromUnitVectors(xAxis, dir);
			const rollQ = new three.Quaternion().setFromAxisAngle(dir, rng() * Math.PI * 2);
			q.premultiply(rollQ);
			for (let k = 0; k < bCount; k++) {
				v.set(bPos[k * 3] * len, bPos[k * 3 + 1] * radScale, bPos[k * 3 + 2] * radScale).applyQuaternion(q);
				v.x += sp.base[0];
				v.y += sp.base[1];
				v.z += sp.base[2];
				n.set(bNrm[k * 3] / len, bNrm[k * 3 + 1] / radScale, bNrm[k * 3 + 2] / radScale).normalize().applyQuaternion(q);
				pos.push(v.x, v.y, v.z);
				nrm.push(n.x, n.y, n.z);
				uv.push(bUv[k * 2], bUv[k * 2 + 1]);
				ridge.push(bRidge[k]);
				axial.push(bAxial[k]);
				facetUv.push(bFacetUv[k * 2], bFacetUv[k * 2 + 1]);
				dirAttr.push(dir.x, dir.y, dir.z);
				metaAttr.push(len, delay, i / spikeCount, radScale);
			}
		}
		baseGeo.dispose();
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(nrm, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setAttribute("aRidge", new three.Float32BufferAttribute(ridge, 1));
		geo.setAttribute("aAxial", new three.Float32BufferAttribute(axial, 1));
		geo.setAttribute("aFacetUv", new three.Float32BufferAttribute(facetUv, 2));
		geo.setAttribute("aDir", new three.Float32BufferAttribute(dirAttr, 3));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(metaAttr, 4));
		return geo;
	}
	/**
	* Builds the Razor-Tight Aerodynamic Mach-Frost Slipstream Veil hugging the dart nose.
	* Narrow sleek radius (max 0.46) -> NEVER forms a bulky round bubble in Front/Rear views!
	*/
	function buildMachBowConeGeo() {
		const rings = 12;
		const sides = 20;
		const pos = [];
		const nrm = [];
		const uv = [];
		const idx = [];
		for (let j = 0; j <= rings; j++) {
			const u = j / rings;
			const x = 2.04 - u * 2.75;
			const r = .012 + Math.pow(u, .78) * .46;
			const drdu = .78 * Math.pow(Math.max(.001, u), -.22) * .46;
			for (let k = 0; k <= sides; k++) {
				const v = k / sides;
				const a = v * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				pos.push(x, ca * r, sa * r);
				const nx = drdu;
				const nr = 2.75;
				const len = Math.hypot(nx, nr) || 1;
				nrm.push(nx / len, nr / len * ca, nr / len * sa);
				uv.push(u, v);
			}
		}
		const stride = 21;
		for (let j = 0; j < rings; j++) for (let k = 0; k < sides; k++) {
			const a = j * stride + k;
			const b = a + stride;
			idx.push(a, a + 1, b, a + 1, b + 1, b);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(nrm, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		return geo;
	}
	/**
	* Builds 16 curved 3D inward-converging energy filament strips (Act 1 Anticipation).
	*/
	function buildConvergenceStreamsGeo(seed, segs = 28) {
		const rng = createRng(seed ^ 1680627);
		const count = 16;
		const pos = [];
		const uv = [];
		const meta = [];
		const idx = [];
		for (let s = 0; s < count; s++) {
			const base = pos.length / 3;
			const ang = s / count * Math.PI * 2 + (rng() - .5) * .25;
			const rad = 1.65 + rng() * .95;
			const delay = rng() * .22;
			const curl = (s % 2 === 0 ? 1 : -1) * (1.1 + rng() * .7);
			for (let j = 0; j <= segs; j++) {
				const u = j / segs;
				for (let side = 0; side < 2; side++) {
					pos.push(u, side * 2 - 1, s);
					uv.push(u, side);
					meta.push(ang, rad, delay, curl);
				}
			}
			for (let j = 0; j < segs; j++) {
				const i = base + j * 2;
				idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(meta, 4));
		geo.setIndex(idx);
		return geo;
	}
	/**
	* Builds twin 3D helical frost ribbons + central cryo slipstream ribbon (3 volumetric ribbons in 1 draw call).
	* Uses cross-paired orthogonal strips so ribbons have true 3D thickness from EVERY angle (front, side, top)!
	*/
	function buildHelicalRibbonsGeo(segs = 48) {
		const pos = [];
		const uv = [];
		const meta = [];
		const idx = [];
		const configs = [
			{
				id: 0,
				phase: 0,
				rad: .52
			},
			{
				id: 1,
				phase: Math.PI,
				rad: .52
			},
			{
				id: 2,
				phase: Math.PI * .5,
				rad: .3
			},
			{
				id: 3,
				phase: Math.PI * 1.5,
				rad: .3
			},
			{
				id: 4,
				phase: 0,
				rad: 0
			}
		];
		for (const cfg of configs) for (let orth = 0; orth < 2; orth++) {
			const base = pos.length / 3;
			for (let j = 0; j <= segs; j++) {
				const u = j / segs;
				for (let side = 0; side < 2; side++) {
					pos.push(u, side * 2 - 1, cfg.id);
					uv.push(u, side);
					meta.push(cfg.id, orth, cfg.phase, cfg.rad);
				}
			}
			for (let j = 0; j < segs; j++) {
				const i = base + j * 2;
				idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(meta, 4));
		geo.setIndex(idx);
		return geo;
	}
	/**
	* Builds twin concentric sculpted 3D launch shockwave rings facing +X (YZ plane).
	*/
	function buildLaunchShockRingsGeo() {
		const pos = [];
		const uv = [];
		const ringId = [];
		const idx = [];
		const segs = 32;
		for (let r = 0; r < 2; r++) {
			const base = pos.length / 3;
			const innerR = r === 0 ? .58 : .72;
			const outerR = r === 0 ? 1 : 1;
			const xTilt = r === 0 ? .24 : -.18;
			for (let k = 0; k <= segs; k++) {
				const v = k / segs;
				const a = v * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				pos.push(xTilt * .35, ca * innerR, sa * innerR);
				uv.push(0, v);
				ringId.push(r);
				pos.push(-xTilt, ca * outerR, sa * outerR);
				uv.push(1, v);
				ringId.push(r);
			}
			for (let k = 0; k < segs; k++) {
				const i = base + k * 2;
				idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setAttribute("aRing", new three.Float32BufferAttribute(ringId, 1));
		geo.setIndex(idx);
		return geo;
	}
	/**
	* Builds 32 staggered radial needle energy rays for instant impact peak (non-solid thin energy spikes).
	* Each ray uses dual crossed 3-ring diamond strips (u = 0.0, 0.22, 1.0) so peak width sits cleanly
	* at u = 0.22 and tapers sharply to 0 at both ends (fixes the 2-endpoint sin(u*PI)=0 collapse!).
	*/
	function buildImpactNeedleRaysGeo(seed) {
		const rng = createRng(seed ^ 5340361);
		const count = 32;
		const pos = [];
		const uv = [];
		const dirAttr = [];
		const meta = [];
		const profAttr = [];
		const idx = [];
		const dir = new three.Vector3();
		const side1 = new three.Vector3();
		const side2 = new three.Vector3();
		const ref = new three.Vector3();
		for (let i = 0; i < count; i++) {
			const phi = i * 2.39996323 + (rng() - .5) * .18;
			const y = -.32 + i / 31 * 1.24;
			const rHoriz = Math.sqrt(Math.max(.06, 1 - y * y * .72));
			dir.set(Math.cos(phi) * rHoriz, y, Math.sin(phi) * rHoriz).normalize();
			ref.set(Math.abs(dir.y) > .85 ? 1 : 0, Math.abs(dir.y) > .85 ? 0 : 1, 0);
			side1.crossVectors(dir, ref).normalize();
			side2.crossVectors(dir, side1).normalize();
			const len = 1.95 + rng() * 2.35;
			const wid = .036 + rng() * .044;
			const spd = 2.8 + rng() * 3.2;
			const phase = rng();
			const rings = [
				{
					u: 0,
					w: .12
				},
				{
					u: .22,
					w: 1
				},
				{
					u: 1,
					w: 0
				}
			];
			for (const sVec of [side1, side2]) {
				const base = pos.length / 3;
				for (const ring of rings) {
					pos.push(sVec.x, sVec.y, sVec.z, -sVec.x, -sVec.y, -sVec.z);
					uv.push(ring.u, 1, ring.u, 0);
					profAttr.push(ring.w, ring.w);
					for (let k = 0; k < 2; k++) {
						dirAttr.push(dir.x, dir.y, dir.z);
						meta.push(len, wid, spd, phase);
					}
				}
				idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4, base + 3, base + 5, base + 4);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setAttribute("aDir", new three.Float32BufferAttribute(dirAttr, 3));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(meta, 4));
		geo.setAttribute("aProfile", new three.Float32BufferAttribute(profAttr, 1));
		geo.setIndex(idx);
		return geo;
	}
	/**
	* Builds 3 tilted 3D incomplete crescent frost-slash arcs that whip & rotate visibly on impact!
	*/
	function buildShatteredFrostArcsGeo() {
		const pos = [];
		const uv = [];
		const meta = [];
		const idx = [];
		const segs = 22;
		const arcs = [
			{
				id: 0,
				spin: 5.2,
				span: Math.PI * 1.18,
				tiltX: .42,
				tiltZ: .28,
				r0: .72,
				r1: 1
			},
			{
				id: 1,
				spin: -4.6,
				span: Math.PI * 1.05,
				tiltX: -.68,
				tiltZ: .54,
				r0: .76,
				r1: 1
			},
			{
				id: 2,
				spin: 6.1,
				span: Math.PI * .92,
				tiltX: 1.15,
				tiltZ: -.45,
				r0: .8,
				r1: 1
			}
		];
		const quat = new three.Quaternion();
		const v = new three.Vector3();
		for (const arc of arcs) {
			quat.setFromEuler(new three.Euler(arc.tiltX, 0, arc.tiltZ, "XYZ"));
			const base = pos.length / 3;
			for (let j = 0; j <= segs; j++) {
				const u = j / segs;
				const a = u * arc.span;
				const widthEnv = Math.sin(u * Math.PI);
				const rMid = (arc.r0 + arc.r1) * .5;
				const halfW = (arc.r1 - arc.r0) * .5 * (.25 + .75 * widthEnv);
				const rIn = rMid - halfW;
				const rOut = rMid + halfW;
				const ca = Math.cos(a), sa = Math.sin(a);
				v.set(ca * rIn, widthEnv * .06, sa * rIn).applyQuaternion(quat);
				pos.push(v.x, v.y, v.z);
				uv.push(u, 0);
				meta.push(arc.id, arc.spin, arc.span, arc.tiltX);
				v.set(ca * rOut, -widthEnv * .06, sa * rOut).applyQuaternion(quat);
				pos.push(v.x, v.y, v.z);
				uv.push(u, 1);
				meta.push(arc.id, arc.spin, arc.span, arc.tiltX);
			}
			for (let j = 0; j < segs; j++) {
				const i = base + j * 2;
				idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(meta, 4));
		geo.setIndex(idx);
		return geo;
	}
	/**
	* Helper to create instanced billboard/shard geometry with per-instance random seeds.
	*/
	function createInstancedQuadGeo(maxCount, seed) {
		const rng = createRng(seed);
		const base = new three.PlaneGeometry(1, 1);
		const geo = new three.InstancedBufferGeometry();
		geo.setIndex(base.index.clone());
		geo.setAttribute("position", base.attributes.position.clone());
		geo.setAttribute("uv", base.attributes.uv.clone());
		base.dispose();
		const aSeed = new Float32Array(maxCount * 4);
		const aExtra = new Float32Array(maxCount * 4);
		for (let i = 0; i < maxCount; i++) {
			aSeed[i * 4] = rng();
			aSeed[i * 4 + 1] = rng();
			aSeed[i * 4 + 2] = rng();
			aSeed[i * 4 + 3] = rng();
			aExtra[i * 4] = i / maxCount;
			aExtra[i * 4 + 1] = rng();
			aExtra[i * 4 + 2] = rng();
			aExtra[i * 4 + 3] = rng();
		}
		geo.setAttribute("aSeed", new three.InstancedBufferAttribute(aSeed, 4));
		geo.setAttribute("aExtra", new three.InstancedBufferAttribute(aExtra, 4));
		geo.instanceCount = maxCount;
		return geo;
	}
	/**
	* Builds a closed asymmetric 6-sided faceted ice crystal shard (for InstancedMesh chips & shrapnel).
	*/
	function buildSingleIceShardGeo() {
		const target = {
			pos: [],
			uv: [],
			ridge: [],
			axial: [],
			facetUv: []
		};
		appendCrystalPrism(target, {
			sides: 6,
			twist: .14,
			rings: [
				{
					x: -.68,
					ry: 0,
					rz: 0,
					ridge: 1,
					axial: 0
				},
				{
					x: -.14,
					ry: .21,
					rz: .165,
					ridge: .75,
					axial: .38
				},
				{
					x: .24,
					ry: .185,
					rz: .15,
					ridge: .88,
					axial: .66
				},
				{
					x: .84,
					ry: 0,
					rz: 0,
					ridge: 1,
					axial: 1
				}
			]
		});
		return finalizeFacetedSolid(target.pos, target.uv, target.ridge, target.axial, null, null, target.facetUv);
	}
	/**
	* Merges trailingIceChips (indices 0..chipCount-1, aShardMode=0) and impactIceShrapnel
	* (indices chipCount..total-1, aShardMode=1) into a SINGLE instanced draw call!
	*/
	function createBatchedInstancedShardGeo(chipCount, shrapnelCount, seed) {
		const rngChips = createRng(seed ^ 2276147);
		const rngShrap = createRng(seed ^ 4513109);
		const base = buildSingleIceShardGeo();
		const geo = new three.InstancedBufferGeometry();
		for (const key of Object.keys(base.attributes)) geo.setAttribute(key, base.attributes[key].clone());
		base.dispose();
		const total = chipCount + shrapnelCount;
		const aSeed = new Float32Array(total * 4);
		const aExtra = new Float32Array(total * 4);
		const aShardMode = new Float32Array(total);
		for (let i = 0; i < chipCount; i++) {
			aSeed[i * 4] = rngChips();
			aSeed[i * 4 + 1] = rngChips();
			aSeed[i * 4 + 2] = rngChips();
			aSeed[i * 4 + 3] = rngChips();
			aExtra[i * 4] = i / chipCount;
			aExtra[i * 4 + 1] = rngChips();
			aExtra[i * 4 + 2] = rngChips();
			aExtra[i * 4 + 3] = rngChips();
			aShardMode[i] = 0;
		}
		for (let j = 0; j < shrapnelCount; j++) {
			const i = chipCount + j;
			aSeed[i * 4] = rngShrap();
			aSeed[i * 4 + 1] = rngShrap();
			aSeed[i * 4 + 2] = rngShrap();
			aSeed[i * 4 + 3] = rngShrap();
			aExtra[i * 4] = j / shrapnelCount;
			aExtra[i * 4 + 1] = rngShrap();
			aExtra[i * 4 + 2] = rngShrap();
			aExtra[i * 4 + 3] = rngShrap();
			aShardMode[i] = 1;
		}
		geo.setAttribute("aSeed", new three.InstancedBufferAttribute(aSeed, 4));
		geo.setAttribute("aExtra", new three.InstancedBufferAttribute(aExtra, 4));
		geo.setAttribute("aShardMode", new three.InstancedBufferAttribute(aShardMode, 1));
		geo.instanceCount = total;
		return geo;
	}
	/**
	* Creates a lightweight per-effect shell sharing immutable GPU BufferAttributes so each
	* cast instance can slice `instanceCount` per phase & density with ZERO GPU VRAM duplication!
	*/
	function createInstancedShell(sharedGeo) {
		const shell = new three.InstancedBufferGeometry();
		shell.setIndex(sharedGeo.index);
		for (const key of Object.keys(sharedGeo.attributes)) shell.attributes[key] = sharedGeo.attributes[key];
		shell.instanceCount = sharedGeo.instanceCount;
		return shell;
	}
	function createDrawRangeShell(sharedGeo) {
		const shell = new three.BufferGeometry();
		shell.setIndex(sharedGeo.index);
		for (const key of Object.keys(sharedGeo.attributes)) shell.attributes[key] = sharedGeo.attributes[key];
		return shell;
	}
	function disposeGeoShell(shell) {
		if (!shell) return;
		shell.attributes = {};
		shell.setIndex(null);
		shell.dispose();
	}
	/**
	* Merges ALL 6 3D Additive Energy Layers (chronologically ordered) into ONE draw call
	* with contiguous index ranges so `setDrawRange` skips 100% of inactive parts!
	* 0: chargeConvergenceStreams | 1: launchShockRings | 2: machFrostBowCone
	* 3: helicalFrostRibbons      | 4: impactNeedleRays | 5: shatteredFrostArcs
	*/
	function buildEnergyAdditiveAssemblyGeo(seed, p) {
		const parts = [
			{
				kind: 0,
				geo: buildConvergenceStreamsGeo(seed, p.streamSegs)
			},
			{
				kind: 1,
				geo: buildLaunchShockRingsGeo()
			},
			{
				kind: 2,
				geo: buildMachBowConeGeo()
			},
			{
				kind: 3,
				geo: buildHelicalRibbonsGeo(p.ribbonSegs)
			},
			{
				kind: 4,
				geo: buildImpactNeedleRaysGeo(seed)
			},
			{
				kind: 5,
				geo: buildShatteredFrostArcsGeo()
			}
		];
		let totalVerts = 0;
		let totalIdx = 0;
		for (const pt of parts) {
			totalVerts += pt.geo.attributes.position.count;
			totalIdx += pt.geo.index.count;
		}
		const pos = new Float32Array(totalVerts * 3);
		const uv = new Float32Array(totalVerts * 2);
		const dir = new Float32Array(totalVerts * 3);
		const meta = new Float32Array(totalVerts * 4);
		const kindProf = new Float32Array(totalVerts * 2);
		const indexArr = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);
		const ranges = [];
		let vOff = 0;
		let iOff = 0;
		for (const pt of parts) {
			const g = pt.geo;
			const vc = g.attributes.position.count;
			const ic = g.index.count;
			pos.set(g.attributes.position.array, vOff * 3);
			uv.set(g.attributes.uv.array, vOff * 2);
			if (g.attributes.normal) dir.set(g.attributes.normal.array, vOff * 3);
			else if (g.attributes.aDir) dir.set(g.attributes.aDir.array, vOff * 3);
			if (g.attributes.aMeta) meta.set(g.attributes.aMeta.array, vOff * 4);
			else if (g.attributes.aRing) {
				const rArr = g.attributes.aRing.array;
				for (let k = 0; k < vc; k++) meta[(vOff + k) * 4] = rArr[k];
			}
			const profArr = g.attributes.aProfile ? g.attributes.aProfile.array : null;
			for (let k = 0; k < vc; k++) {
				kindProf[(vOff + k) * 2] = pt.kind;
				kindProf[(vOff + k) * 2 + 1] = profArr ? profArr[k] : 1;
			}
			const srcIdx = g.index.array;
			for (let k = 0; k < ic; k++) indexArr[iOff + k] = srcIdx[k] + vOff;
			ranges.push({
				start: iOff,
				count: ic
			});
			vOff += vc;
			iOff += ic;
			g.dispose();
		}
		const out = new three.BufferGeometry();
		out.setAttribute("position", new three.BufferAttribute(pos, 3));
		out.setAttribute("uv", new three.BufferAttribute(uv, 2));
		out.setAttribute("aDir", new three.BufferAttribute(dir, 3));
		out.setAttribute("aMeta", new three.BufferAttribute(meta, 4));
		out.setAttribute("aKindProfile", new three.BufferAttribute(kindProf, 2));
		out.setIndex(new three.BufferAttribute(indexArr, 1));
		out.userData.ranges = ranges;
		return out;
	}
	/**
	* Merges 7 Volumetric Level-2 Optical Aura sprites (0..6, kind=2), Impact Starburst Core (7, kind=1),
	* and Snowflake/Diamond Glitter Dust (8..8+dustCount-1, kind=0) into ONE instanced Additive call!
	*/
	const AURA_SPRITE_COUNT = 7;
	const STARBURST_INSTANCE_IDX = AURA_SPRITE_COUNT;
	const DUST_INSTANCE_OFFSET = 8;
	function createBatchedAdditiveBillboardsGeo(dustCount, seed) {
		const rng = createRng(seed ^ 3394628);
		const base = new three.PlaneGeometry(1, 1);
		const geo = new three.InstancedBufferGeometry();
		geo.setIndex(base.index.clone());
		geo.setAttribute("position", base.attributes.position.clone());
		geo.setAttribute("uv", base.attributes.uv.clone());
		base.dispose();
		const total = DUST_INSTANCE_OFFSET + dustCount;
		const aSeed = new Float32Array(total * 4);
		const aExtra = new Float32Array(total * 4);
		const aBillKind = new Float32Array(total);
		for (let i = 0; i < AURA_SPRITE_COUNT; i++) {
			aExtra[i * 4] = i;
			aBillKind[i] = 2;
		}
		aBillKind[STARBURST_INSTANCE_IDX] = 1;
		for (let j = 0; j < dustCount; j++) {
			const i = DUST_INSTANCE_OFFSET + j;
			aSeed[i * 4] = rng();
			aSeed[i * 4 + 1] = rng();
			aSeed[i * 4 + 2] = rng();
			aSeed[i * 4 + 3] = rng();
			aExtra[i * 4] = j / dustCount;
			aExtra[i * 4 + 1] = rng();
			aExtra[i * 4 + 2] = rng();
			aExtra[i * 4 + 3] = rng();
			aBillKind[i] = 0;
		}
		geo.setAttribute("aSeed", new three.InstancedBufferAttribute(aSeed, 4));
		geo.setAttribute("aExtra", new three.InstancedBufferAttribute(aExtra, 4));
		geo.setAttribute("aBillKind", new three.InstancedBufferAttribute(aBillKind, 1));
		geo.instanceCount = total;
		return geo;
	}
	/**
	* Merges Ground Glacial Wake (part 0, unit quad) + Impact Ground Frost Seal (part 1, 12-gon disc)
	* into ONE contiguous ground draw call with `setDrawRange` slicing!
	*/
	function buildGroundFrostAssemblyGeo() {
		const wake = new three.PlaneGeometry(1, 1, 1, 1);
		wake.rotateX(-Math.PI / 2);
		const seal = buildFittedDiscGeo(5.5, 12, true);
		const vc0 = wake.attributes.position.count;
		const vc1 = seal.attributes.position.count;
		const ic0 = wake.index.count;
		const ic1 = seal.index.count;
		const pos = new Float32Array((vc0 + vc1) * 3);
		const uv = new Float32Array((vc0 + vc1) * 2);
		const part = new Float32Array(vc0 + vc1);
		const idx = new Uint16Array(ic0 + ic1);
		pos.set(wake.attributes.position.array, 0);
		pos.set(seal.attributes.position.array, vc0 * 3);
		uv.set(wake.attributes.uv.array, 0);
		uv.set(seal.attributes.uv.array, vc0 * 2);
		part.fill(0, 0, vc0);
		part.fill(1, vc0, vc0 + vc1);
		idx.set(wake.index.array, 0);
		const sIdx = seal.index.array;
		for (let k = 0; k < ic1; k++) idx[ic0 + k] = sIdx[k] + vc0;
		wake.dispose();
		seal.dispose();
		const out = new three.BufferGeometry();
		out.setAttribute("position", new three.BufferAttribute(pos, 3));
		out.setAttribute("uv", new three.BufferAttribute(uv, 2));
		out.setAttribute("aGroundPart", new three.BufferAttribute(part, 1));
		out.setIndex(new three.BufferAttribute(idx, 1));
		out.userData.ranges = [{
			start: 0,
			count: ic0
		}, {
			start: ic0,
			count: ic1
		}];
		return out;
	}
	const COMMON_UNIFORMS_GLSL = `
uniform float uTime;
uniform float uFlightProgress;
uniform float uHeadX;
uniform float uFlightY;
uniform float uIntensity;
uniform float uCrystalSharpness;
uniform float uTrailIntensity;
uniform float uImpactScale;
uniform float uDensity;
uniform float uGlowIntensity;
uniform sampler2D uNoiseTex;
uniform sampler2D uGroundTex;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorMid;
uniform vec3 uColorDeep;
uniform vec3 uColorAccent;
`;
	const CAST_SIGIL_VERT = `
${COMMON_UNIFORMS_GLSL}
varying vec2 vUv;
varying float vFade;

void main() {
  vUv = uv;
  float openT = smoothstep(0.0, 0.24, uTime);
  float recoil = smoothstep(0.84, 0.96, uTime) * 0.22;
  float scale = mix(0.25, 1.0, 1.0 - pow(1.0 - openT, 3.0)) + recoil;
  float fadeOut = 1.0 - smoothstep(1.02, 1.48, uTime);
  vFade = smoothstep(0.0, 0.08, uTime) * fadeOut;

  // Plane lies in YZ facing +X at launch origin
  vec3 p = vec3(position.z, position.x * scale, position.y * scale);
  // Subtle launch kick recoil backward along -X
  p.x -= smoothstep(0.84, 1.25, uTime) * 0.45;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;
	const CAST_SIGIL_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying vec2 vUv;
varying float vFade;

float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  if (vFade < 0.004) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 0.98) discard;

  // Counter-rotating outer & inner rune coordinates
  float rotOut = uTime * 0.88;
  float rotIn = -uTime * 1.35;
  vec2 pOut = mat2(cos(rotOut), -sin(rotOut), sin(rotOut), cos(rotOut)) * p;
  vec2 pIn  = mat2(cos(rotIn),  -sin(rotIn),  sin(rotIn),  cos(rotIn))  * p;

  float aOut = atan(pOut.y, pOut.x);
  float aIn  = atan(pIn.y,  pIn.x);

  // Fold into 6-fold rotational symmetry for razor-crisp variable-weight crystalline filigree
  float sector = 3.14159265 / 3.0;
  float aFold = abs(mod(aIn + sector * 0.5, sector) - sector * 0.5);
  vec2 pf = vec2(cos(aFold), sin(aFold)) * r;

  // Tapered main crystalline spokes (thicker near inner ring, razor-needle at tips!)
  float stemW = mix(0.015, 0.004, clamp((r - 0.16) / 0.72, 0.0, 1.0));
  float stem = 1.0 - smoothstep(stemW, stemW + 0.009, segDist(pf, vec2(0.18, 0.0), vec2(0.87, 0.0)));
  float barb1 = 1.0 - smoothstep(0.004, 0.013, segDist(pf, vec2(0.42, 0.0), vec2(0.58, 0.13)));
  float barb2 = 1.0 - smoothstep(0.003, 0.011, segDist(pf, vec2(0.62, 0.0), vec2(0.75, 0.10)));
  // Delicate inner hexagonal crystal lattice + diamond corner star nodes
  float hexOuter = 1.0 - smoothstep(0.005, 0.014, segDist(pf, vec2(0.52, 0.0), vec2(0.52 * cos(sector * 0.5), 0.52 * sin(sector * 0.5))));
  float hexInner = 1.0 - smoothstep(0.004, 0.012, segDist(pf, vec2(0.32, 0.0), vec2(0.32 * cos(sector * 0.5), 0.32 * sin(sector * 0.5))));
  vec2 nodeD = pf - vec2(0.52, 0.0);
  float diamondNode = 1.0 - smoothstep(0.022, 0.036, abs(nodeD.x) * 1.15 + abs(nodeD.y) * 1.55);

  // Hairline dual arcane rings with precision segmented rune arc ticks
  float outerRing = exp(-pow((r - 0.89) * 86.0, 2.0));
  float outerHair = exp(-pow((r - 0.84) * 110.0, 2.0)) * 0.65;
  float midRing   = exp(-pow((r - 0.68) * 95.0, 2.0)) * 0.72;
  float innerRing = exp(-pow((r - 0.24) * 78.0, 2.0)) * 0.85;
  float ticks = smoothstep(0.35, 0.65, cos(aOut * 12.0)) * smoothstep(0.69, 0.72, r) * (1.0 - smoothstep(0.81, 0.84, r));
  float runeBands = ticks * smoothstep(0.15, 0.65, sin(aOut * 24.0 + r * 12.0));

  float frostNoise = texture2D(uNoiseTex, pIn * 0.85 + vec2(0.5, uTime * 0.12)).r;
  float dissolveT = smoothstep(0.95, 1.46, uTime);
  float dissolveMask = smoothstep(dissolveT - 0.14, dissolveT + 0.08, frostNoise * 0.65 + (1.0 - r) * 0.35);

  float lineMask = clamp(
    max(max(stem, max(barb1, barb2)),
        max(max(hexOuter * 0.88, hexInner * 0.72),
            max(diamondNode, max(outerRing, max(outerHair, max(midRing, innerRing))))))
    + runeBands * 0.36,
    0.0, 1.0
  );
  // Subtle dark-sapphire backing glaze + calibrated single-pass Level-2 optical bloom halo around filigree rings!
  float rimGlaze = exp(-pow((r - 0.78) * 9.5, 2.0)) * 0.22 + exp(-r * r * 7.5) * 0.20;
  float edgeClamp = 1.0 - smoothstep(0.89, 0.975, r);
  float opticalGlow = (exp(-pow((r - 0.87) * 11.5, 2.0)) * 0.54 + exp(-pow((r - 0.24) * 9.0, 2.0)) * 0.44 + exp(-r * r * 4.2) * 0.28) * edgeClamp * uGlowIntensity;
  float launchPulse = exp(-pow((uTime - 0.85) * 9.5, 2.0)) * 0.72;

  vec3 baseDark = mix(uColorDeep, uColorMid, 0.40);
  vec3 lineCol = mix(uColorMid, uColorPrimary, 0.68 + 0.32 * outerRing);
  lineCol = mix(lineCol, uColorCore, clamp(stem * 0.45 + diamondNode * 0.85 + innerRing * 0.6 + launchPulse * 0.65, 0.0, 1.0));
  lineCol += uColorAccent * smoothstep(0.68, 0.94, r) * 0.22;

  vec3 col = mix(baseDark, lineCol * (1.22 + launchPulse + uGlowIntensity * 0.18), lineMask);
  col += uColorPrimary * opticalGlow * 0.84;
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.94) col *= (0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 1.15)) / maxC;
  float alpha = clamp((lineMask * 0.96 + rimGlaze * (0.55 + 0.45 * frostNoise) + opticalGlow * 0.54) * vFade * dissolveMask, 0.0, 1.0);
  if (alpha < 0.005) discard;

  gl_FragColor = vec4(col * uIntensity, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const CRYSTAL_SOLID_VERT = `
${COMMON_UNIFORMS_GLSL}
uniform vec3 uDartLayerMask;
attribute float aRidge;
attribute float aAxial;
attribute vec2 aFacetUv;
attribute float aPart;
attribute float aSeed;
attribute float aCrystalMode;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec2 vUv;
varying vec2 vFacetUv;
varying float vRidge;
varying float vAxial;
varying float vPart;
varying float vReveal;
varying float vMode;

void main() {
  vUv = uv;
  vFacetUv = aFacetUv;
  vRidge = aRidge;
  vAxial = aAxial;
  vPart = aPart;
  vMode = aCrystalMode;

  float layerVis = aCrystalMode < 0.5 ? uDartLayerMask.x : (aCrystalMode < 1.5 ? uDartLayerMask.y : uDartLayerMask.z);
  float t = uTime;
  float impactFade = 1.0 - smoothstep(2.145, 2.160, t);
  if (layerVis < 0.5 || impactFade < 0.01) {
    vReveal = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 p = position;
  vec3 n = normal;
  float forge = smoothstep(0.10, 0.68, t);
  vReveal = impactFade;

  if (aCrystalMode < 0.5) {
    // Hero Lance: crystallize back-to-front + sleek supersonic axial elongation during flight
    float grow = 1.0 - pow(1.0 - forge, 2.6);
    float flyStretch = 1.0 + smoothstep(0.85, 1.18, t) * (1.0 - smoothstep(2.06, 2.15, t)) * 0.12;
    p.x *= mix(0.28, flyStretch, grow);
    p.yz *= mix(0.18, 1.0, smoothstep(0.10, 0.56, t));
    float roll = smoothstep(0.85, 2.15, t) * 1.55 + sin(t * 2.8) * 0.05;
    float c = cos(roll), s = sin(roll);
    p.yz = mat2(c, -s, s, c) * p.yz;
    n.yz = mat2(c, -s, s, c) * n.yz;
    float dtLaunch = (t - 0.87) * 18.0;
    p.x += exp(-(dtLaunch * dtLaunch)) * 0.16;
  } else if (aCrystalMode < 1.5) {
    // 4 Slender Needle Companion Spurs: assemble -> lock into aerodynamic V-echelon -> slow spiral orbit
    float stagger = aPart * 0.06;
    float appear = smoothstep(0.16 + stagger, 0.52 + stagger, t);
    float spread = mix(1.75, 1.0, smoothstep(0.32 + stagger, 0.72, t));
    float spin = t * 1.15 + smoothstep(0.85, 2.15, t) * 3.9 + aPart * 0.4;
    float c = cos(spin), s = sin(spin);
    p.yz *= spread * mix(0.2, 1.0, appear);
    p.x = mix(p.x - 0.55, p.x, appear);
    p.yz = mat2(c, -s, s, c) * p.yz;
    n.yz = mat2(c, -s, s, c) * n.yz;
    vReveal *= appear;
  } else {
    // 3 Sleek Crystalline Fletching Wings: unfurl crisply at forge & lock along arrow tail
    float unfurl = smoothstep(0.22, 0.70, t);
    float easeUnfurl = 1.0 - pow(1.0 - unfurl, 2.8);
    p.yz *= mix(0.15, 1.0, easeUnfurl);
    p.x = mix(p.x + 0.45, p.x, easeUnfurl);
    float roll = smoothstep(0.85, 2.15, t) * 1.55 + sin(t * 2.8) * 0.05;
    float c = cos(roll), s = sin(roll);
    p.yz = mat2(c, -s, s, c) * p.yz;
    n.yz = mat2(c, -s, s, c) * n.yz;
    vReveal *= smoothstep(0.20, 0.34, t);
  }

  vLocalPos = p;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const CRYSTAL_SOLID_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec2 vUv;
varying vec2 vFacetUv;
varying float vRidge;
varying float vAxial;
varying float vPart;
varying float vReveal;
varying float vMode;

void main() {
  if (vReveal < 0.01) discard;

  float forgeFront = smoothstep(0.10, 0.68, uTime) * 1.25;
  if (vAxial > forgeFront) discard;
  float fbD = (vAxial - forgeFront) * 15.0;
  float freezeBand = exp(-(fbD * fbD)) * (1.0 - smoothstep(0.68, 0.85, uTime));

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float omNdv = 1.0 - ndv;
  float fresnel = omNdv * omNdv * omNdv * sqrt(max(omNdv, 1e-4));

  vec3 L1 = vec3(0.3812, 0.7805, 0.5083);
  vec3 L2 = vec3(-0.7195, -0.2199, -0.6596);
  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  float lightVal = clamp(diff1 * 0.88 + diff2 * 0.16 + 0.03, 0.0, 1.0);

  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  float spec = pow(max(dot(N, H1), 0.0), 42.0) * 1.35 + pow(max(dot(N, H2), 0.0), 32.0) * 0.45;
  float sharpSpec = smoothstep(0.35, 0.72, spec);

  vec3 refrDir = refract(-V, N, 0.76);
  vec2 crackUv = vec2(vLocalPos.x * 0.85 + refrDir.x * 0.18, (vLocalPos.y + vLocalPos.z) * 1.25 + refrDir.y * 0.18);
  float crack = texture2D(uNoiseTex, crackUv).g;
  float internalVeins = smoothstep(0.76, 0.94, crack);

  float sharpStep = clamp(0.14 - (uCrystalSharpness - 1.0) * 0.07, 0.04, 0.22);
  float band1 = smoothstep(0.24, 0.24 + sharpStep, lightVal);
  float band2 = smoothstep(0.64, 0.64 + sharpStep, lightVal);
  vec3 col = mix(uColorDeep * 0.85, uColorMid, band1);
  col = mix(col, uColorPrimary, band2 * 0.62);

  float edgeLat = min(vFacetUv.y, 1.0 - vFacetUv.y);
  float facetCenter = smoothstep(0.05, 0.26, edgeLat);
  col *= mix(1.0, 0.78, facetCenter * (1.0 - band2) * (1.0 - vAxial * 0.35));

  float ridgeLine = (1.0 - smoothstep(0.0, 0.058, edgeLat)) * (0.16 + 0.42 * fresnel + 0.42 * diff1);
  float diagPlane = smoothstep(0.70, 0.92, texture2D(uNoiseTex, vec2(vLocalPos.x * 0.65 + vLocalPos.y * 0.55 + refrDir.x * 0.22, vLocalPos.z * 0.95 - vLocalPos.x * 0.35)).g);

  float tipHeat = pow(smoothstep(0.72, 1.0, vAxial), 1.65);
  col += uColorPrimary * (internalVeins * 0.34 + diagPlane * 0.24) * (1.0 + tipHeat * 0.85);
  col = mix(col, uColorAccent, fresnel * 0.30 * (1.0 - tipHeat));
  col += uColorPrimary * fresnel * (0.62 * uCrystalSharpness);

  float coreAccent = clamp(
    sharpSpec * 0.88 +
    ridgeLine * 0.48 * uCrystalSharpness +
    tipHeat * 0.66 +
    freezeBand * 0.92,
    0.0, 0.94
  );
  col = mix(col, uColorCore, coreAccent);

  float lsD = (uTime - 0.74) * 14.0;
  float lockShimmer = exp(-(lsD * lsD)) * (0.4 + 0.6 * vAxial);
  col += uColorCore * lockShimmer * 0.45;

  if (vMode < 0.5 && vPart > 0.5) {
    col = mix(uColorPrimary, uColorCore, 0.65 + 0.35 * tipHeat) * (1.28 + 0.26 * uGlowIntensity);
  }
  col += (uColorPrimary * fresnel * 0.44 + uColorCore * (tipHeat * 0.24 + sharpSpec * 0.14)) * uGlowIntensity;
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.94) col *= (0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 1.15)) / maxC;

  gl_FragColor = vec4(col * uIntensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const ENERGY_ADDITIVE_VERT = `
${COMMON_UNIFORMS_GLSL}
uniform vec3 uEnergyMaskA; // x=conv, y=launchRings, z=machCone
uniform vec3 uEnergyMaskB; // x=ribbons, y=needleRays, z=shatterArcs
attribute vec3 aDir;
attribute vec4 aMeta;
attribute vec2 aKindProfile; // x=kind (0..5), y=profile

varying vec2 vUv;
varying float vFade;
varying float vKind;
varying float vAux1;
varying float vAux2;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  float kind = aKindProfile.x;
  vKind = kind;
  vAux1 = 0.0;
  vAux2 = 0.0;
  vWorldNormal = vec3(0.0, 1.0, 0.0);
  vWorldPos = vec3(0.0);

  float vis = 0.0;
  if (kind < 0.5) vis = uEnergyMaskA.x;
  else if (kind < 1.5) vis = uEnergyMaskA.y;
  else if (kind < 2.5) vis = uEnergyMaskA.z;
  else if (kind < 3.5) vis = uEnergyMaskB.x;
  else if (kind < 4.5) vis = uEnergyMaskB.y;
  else vis = uEnergyMaskB.z;

  if (vis < 0.5) {
    vFade = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float baseX = ${FROSTCRYSTAL_DART_TIMING.startX.toFixed(2)};
  float impX  = ${FROSTCRYSTAL_DART_TIMING.impactX.toFixed(2)};
  float baseY = ${FROSTCRYSTAL_DART_TIMING.flightY.toFixed(2)};

  if (kind < 0.5) {
    // Kind 0: Act 1 Inward Convergence Energy Filaments
    float u = position.x;
    float side = position.y;
    float ang0 = aMeta.x;
    float rad0 = aMeta.y;
    float delay = aMeta.z;
    float curl = aMeta.w;

    float localT = clamp((uTime - delay) / 0.62, 0.0, 1.0);
    float easeIn = localT * localT;
    float headU = clamp(localT * 1.45, 0.0, 1.0);
    float tailU = clamp(localT * 1.45 - 0.58, 0.0, 1.0);
    float s = mix(1.0 - headU, 1.0 - tailU, u);

    float r = rad0 * pow(s, 1.15);
    float a = ang0 + (1.0 - s) * curl + uTime * 2.2;
    float x = baseX - 0.30 - pow(s, 1.32) * 1.30 + (1.0 - s) * 0.65;
    vec3 center = vec3(x, baseY + cos(a) * r, sin(a) * r);

    vec3 tang = normalize(vec3(1.1, -sin(a) * curl - cos(a), cos(a) * curl - sin(a)));
    vec4 mv = modelViewMatrix * vec4(center, 1.0);
    vec3 viewTang = normalize((modelViewMatrix * vec4(tang, 0.0)).xyz + vec3(1e-4, 0.0, 0.0));
    vec2 perp = normalize(vec2(-viewTang.y, viewTang.x) + vec2(0.0, 1e-4));

    float w = (0.024 + 0.082 * sin(u * 3.14159265)) * (0.45 + 0.55 * s);
    mv.xy += perp * side * w * length(modelMatrix[1].xyz);

    vFade = smoothstep(0.02, 0.14, uTime - delay) * (1.0 - smoothstep(0.70, 0.85, uTime)) * (1.0 - easeIn * 0.18);
    gl_Position = projectionMatrix * mv;
    return;
  }

  if (kind < 1.5) {
    // Kind 1: Dual Launch Shockwave Rings at forge origin
    float ring = aMeta.x;
    vAux1 = ring;
    float delay = ring * 0.06;
    float age = max(0.0, uTime - (0.83 + delay));
    float life = clamp(age / (0.56 - ring * 0.08), 0.0, 1.0);
    float ease = 1.0 - pow(1.0 - life, 2.6);

    float scale = mix(0.42, 2.35 + ring * 0.55, ease);
    vec3 p = vec3(
      baseX + position.x * (1.0 - life * 0.4) - life * (0.45 + ring * 0.35),
      baseY + position.y * scale,
      position.z * scale
    );
    vFade = smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.35, 1.0, life));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    return;
  }

  if (kind < 2.5) {
    // Kind 2: Razor-Tight Aerodynamic Mach-Frost Slipstream Veil on flying dart
    float launchIn = smoothstep(0.78, 0.92, uTime);
    float impactOut = 1.0 - smoothstep(2.145, 2.160, uTime);
    vFade = launchIn * impactOut;
    if (vFade < 0.005) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float dtP = (uTime - 0.88) * 10.0;
    float punch = 1.0 + exp(-(dtP * dtP)) * 0.28;
    float yzScale = mix(0.45, punch, launchIn);
    vec3 p = vec3(uHeadX + position.x, uFlightY + position.y * yzScale, position.z * yzScale);
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * aDir);
    gl_Position = projectionMatrix * viewMatrix * wp;
    return;
  }

  if (kind < 3.5) {
    // Kind 3: Twin 3D Helical Frost Ribbons + Central Slipstream
    float u = position.x;
    float side = position.y;
    float id = aMeta.x;
    float orth = aMeta.y;
    float phase = aMeta.z;
    float baseRad = aMeta.w;
    vAux1 = id;

    float postImpact = max(0.0, uTime - 2.15);
    float trailMaxLen = id > 3.5 ? 4.4 : (id > 1.5 ? 4.1 : 5.2);
    float traveled = max(0.0, uHeadX - baseX);
    float activeLen = min(traveled, trailMaxLen);

    float shrinkAfterHit = smoothstep(0.0, 0.72, postImpact);
    float frontX = uHeadX - (id > 3.5 ? 0.15 : 0.48);
    float tailX = max(baseX, frontX - activeLen * (1.0 - shrinkAfterHit * 0.55));
    float x = mix(frontX, tailX, u);

    float twistRate = id > 1.5 ? 2.45 : 1.55;
    float spinSign = mod(id, 2.0) < 0.5 ? 1.0 : -1.0;
    float a = phase + x * twistRate * spinSign - uTime * (id > 1.5 ? 3.2 : 2.1);

    float radEnv = smoothstep(0.0, 0.14, u) * (1.0 + u * 0.65) * (1.0 + shrinkAfterHit * 0.38);
    float r = baseRad * radEnv;
    vec3 center = vec3(x, uFlightY + cos(a) * r, sin(a) * r);

    vec3 radDir = id > 3.5 ? vec3(0.0, 1.0, 0.0) : normalize(vec3(0.0, cos(a), sin(a)));
    vec3 tanDir = id > 3.5 ? vec3(0.0, 0.0, 1.0) : normalize(vec3(0.0, -sin(a), cos(a)));
    vec3 widthDir = orth < 0.5 ? radDir : tanDir;

    float baseWidth = id > 3.5 ? 0.24 : (id > 1.5 ? 0.14 : 0.23);
    float width = baseWidth * smoothstep(0.0, 0.10, u) * pow(max(0.0, 1.0 - u), 0.75);
    vec3 p = center + widthDir * side * width;

    float launchVis = smoothstep(0.84, 0.94, uTime);
    float tailDie = 1.0 - smoothstep(2.20, 2.95, uTime);
    vFade = launchVis * tailDie * clamp(activeLen / 0.85, 0.0, 1.0) * uTrailIntensity;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    return;
  }

  if (kind < 4.5) {
    // Kind 4: 32 Staggered Impact Radial Needle Rays
    float age = uTime - 2.15;
    float dur = 0.21 + aMeta.w * 0.14;
    if (age < 0.0 || age >= dur) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float life = clamp(age / dur, 0.0, 1.0);
    float innerDist = (0.12 + life * aMeta.z * 0.48) * uImpactScale;
    float rayLen = aMeta.x * (0.70 + (1.0 - pow(1.0 - life, 2.4)) * 0.58) * (1.0 - life * 0.58) * uImpactScale;
    float dist = innerDist + uv.x * rayLen;
    float wid = aMeta.y * aKindProfile.y * pow(max(0.0, 1.0 - life), 1.65) * uImpactScale;

    vec3 p = vec3(impX, baseY, 0.0) + aDir * dist + position * wid;
    float f = 1.0 - smoothstep(0.18, 0.96, life);
    vFade = f * f;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    return;
  }

  // Kind 5: 3 Counter-Rotating Silky Shattered Frost Crescent Slash Arcs
  vAux1 = aMeta.x;
  float age = uTime - (2.152 + aMeta.x * 0.022);
  float dur = 0.78 + aMeta.x * 0.10;
  if (age < 0.0 || age > dur) {
    vFade = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float life = age / dur;
  vAux2 = life;
  float ease = 1.0 - pow(1.0 - life, 2.8);
  float scale = mix(0.82, 2.85 + aMeta.x * 0.34, ease) * uImpactScale;

  float spin = age * aMeta.y;
  float c = cos(spin), s = sin(spin);
  vec3 lp = position * scale;
  lp.xz = mat2(c, -s, s, c) * lp.xz;
  vec3 p = vec3(impX, baseY, 0.0) + lp;

  vFade = smoothstep(0.0, 0.04, life) * (1.0 - smoothstep(0.38, 1.0, life));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;
	const ENERGY_ADDITIVE_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying vec2 vUv;
varying float vFade;
varying float vKind;
varying float vAux1;
varying float vAux2;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  if (vFade < 0.005) discard;
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  if (vKind < 0.5) {
    // Kind 0: Convergence Streams + single-pass optical bloom halo
    float across = abs(vUv.y * 2.0 - 1.0);
    float core = exp(-across * across * 18.0);
    float halo = exp(-across * across * 4.2);
    float skirt = exp(-across * across * 1.9) * 0.24 * uGlowIntensity;
    float tip = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.72, 1.0, vUv.x));
    col = mix(uColorMid, uColorPrimary, clamp(halo + skirt, 0.0, 1.0));
    col = mix(col, uColorCore, core * 0.90);
    col *= uIntensity * (1.48 + 0.24 * uGlowIntensity);
    alpha = (core + halo * (0.42 + 0.16 * uGlowIntensity) + skirt) * tip * vFade;
  } else if (vKind < 1.5) {
    // Kind 1: Launch Shockwave Rings
    float across = vUv.x;
    float band = sin(across * 3.14159265);
    float rD = (across - 0.82) * 14.0;
    float rim = exp(-(rD * rD));
    float sD = (across - 0.80) * 5.2;
    float rimGlow = exp(-(sD * sD)) * 0.30 * uGlowIntensity;
    float n = texture2D(uNoiseTex, vec2(vUv.y * 3.0 + vAux1 * 0.4, across * 1.5 - uTime * 1.4)).g;
    float erode = smoothstep(0.18 + (1.0 - vFade) * 0.45, 0.78, n + rim * 0.45);
    col = mix(uColorMid, uColorPrimary, clamp(0.55 + rim * 0.45 + rimGlow, 0.0, 1.0));
    col = mix(col, uColorCore, rim * 0.85);
    col *= uIntensity * (1.18 + 0.24 * uGlowIntensity);
    alpha = (band * 0.55 + rim * 0.78 + rimGlow) * erode * vFade;
  } else if (vKind < 2.5) {
    // Kind 2: Mach-Frost Bow Cone
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float fresnel = pow(1.0 - abs(dot(N, V)), 2.35);
    float streak1 = texture2D(uNoiseTex, vec2(vUv.x * 2.2 - uTime * 4.4, vUv.y * 3.0)).b;
    float streak2 = texture2D(uNoiseTex, vec2(vUv.x * 3.6 - uTime * 6.2, vUv.y * 2.0 + 0.37)).g;
    float streakCut = smoothstep(0.32, 0.84, streak1);
    float chevronMod = 0.04 * cos(vUv.y * 37.6991 + uTime * 4.0);
    float sr1 = (vUv.x - 0.16 + chevronMod) * 18.0;
    float sr2 = (vUv.x - 0.44 + chevronMod * 1.4) * 15.0;
    float shockRing = (exp(-(sr1 * sr1)) + exp(-(sr2 * sr2)) * 0.55) * (0.30 + 0.70 * streakCut);
    float axialViewFade = mix(0.38, 1.0, smoothstep(0.05, 0.65, 1.0 - abs(V.x)));
    float tipMask = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.48, 1.0, vUv.x));
    float edgeMask = (fresnel * streakCut * (0.72 + 0.20 * uGlowIntensity) + shockRing * (0.58 + 0.16 * uGlowIntensity)) * axialViewFade;
    alpha = clamp(edgeMask * tipMask * vFade * 0.54, 0.0, 1.0);
    col = mix(uColorMid, uColorPrimary, clamp(fresnel * 0.68 + streakCut * 0.45, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(shockRing * 0.74 + streak2 * 0.25, 0.0, 1.0));
    col *= uIntensity * (1.16 + 0.26 * uGlowIntensity);
  } else if (vKind < 3.5) {
    // Kind 3: Helical Frost Ribbons + Central Slipstream + soft cyan bloom skirt
    float u = vUv.x;
    float across = abs(vUv.y * 2.0 - 1.0);
    float streak = texture2D(uNoiseTex, vec2(u * 2.8 - uTime * 2.2 + vAux1 * 0.23, vUv.y * 1.4)).b;
    float crack  = texture2D(uNoiseTex, vec2(u * 2.2 - uTime * 1.4, vUv.y * 1.2 + vAux1 * 0.31)).g;
    float edgeFade = 1.0 - smoothstep(0.32, 1.0, across);
    float coreLine = exp(-across * across * 16.0);
    float glowSkirt = exp(-across * across * 3.6) * 0.26 * uGlowIntensity;
    float erode = smoothstep(u * 0.62 - 0.08, u * 0.62 + 0.34, streak * 0.65 + crack * 0.45 + (1.0 - across) * 0.22);
    float alongFade = smoothstep(0.0, 0.08, u) * pow(max(0.0, 1.0 - u), 1.35);
    col = mix(uColorMid, uColorPrimary, clamp((1.0 - u) * 0.75 + coreLine * 0.45 + glowSkirt, 0.0, 1.0));
    col = mix(col, uColorAccent, u * 0.28);
    col = mix(col, uColorCore, coreLine * (1.0 - u * 0.75) * (vAux1 > 3.5 ? 0.85 : 0.58));
    col *= uIntensity * (1.06 + 0.22 * uGlowIntensity);
    alpha = clamp((edgeFade * 0.55 + coreLine * 0.64 + glowSkirt) * erode * alongFade * vFade, 0.0, 1.0) * 0.90;
  } else if (vKind < 4.5) {
    // Kind 4: Impact Radial Needle Rays
    if (vFade < 0.025) discard;
    float across = abs(vUv.y * 2.0 - 1.0);
    float core = exp(-across * across * 11.0);
    float aura = exp(-across * across * 3.0) * 0.32 * uGlowIntensity;
    float tip = smoothstep(0.0, 0.12, vUv.x) * (1.0 - smoothstep(0.55, 1.0, vUv.x));
    vec3 tint = mix(uColorMid, uColorPrimary, clamp(vFade * 1.15, 0.0, 1.0));
    col = mix(tint, uColorCore, clamp(core * 0.78 * vFade + (1.0 - vUv.x) * 0.38 * vFade, 0.0, 1.0));
    col *= uIntensity * (1.42 + 0.28 * uGlowIntensity);
    alpha = (core + aura) * tip * vFade;
    if (alpha < 0.02) discard;
  } else {
    // Kind 5: Shattered Frost Crescent Slash Arcs
    float headCut = smoothstep(vAux2 * 0.72, vAux2 * 0.72 + 0.16, vUv.x);
    float tipMask = headCut * (1.0 - smoothstep(0.82, 1.0, vUv.x));
    float across = abs(vUv.y * 2.0 - 1.0);
    float streak = texture2D(uNoiseTex, vec2(vUv.x * 2.4 - vAux2 * 2.2 + vAux1 * 0.27, vUv.y * 1.1)).b;
    float mist   = texture2D(uNoiseTex, vec2(vUv.x * 1.5 - vAux2 * 1.2, vUv.y * 0.9 + vAux1 * 0.35)).r;
    float bD = (vUv.y - 0.78) * 12.0;
    float bladeRim = exp(-(bD * bD));
    float gD = (vUv.y - 0.76) * 4.8;
    float bladeGlow = exp(-(gD * gD)) * 0.28 * uGlowIntensity;
    float bodyRibbon = (1.0 - smoothstep(0.18, 1.0, across)) * smoothstep(0.20 + vAux2 * 0.35, 0.78, streak * 0.62 + mist * 0.38 + bladeRim * 0.5);
    col = mix(uColorMid, uColorPrimary, clamp(0.45 + bladeRim * 0.55 + streak * 0.25 + bladeGlow, 0.0, 1.0));
    col = mix(col, uColorCore, bladeRim * 0.88);
    col += uColorAccent * (1.0 - vUv.y) * 0.24;
    col *= uIntensity * (1.26 + 0.24 * uGlowIntensity);
    alpha = (bodyRibbon * 0.52 + bladeRim * 0.88 + bladeGlow) * tipMask * vFade;
  }

  if (alpha < 0.005) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const CRYO_VAPOR_VERT = `
${COMMON_UNIFORMS_GLSL}
attribute vec4 aSeed;
attribute vec4 aExtra;
varying vec2 vUv;
varying float vFade;
varying float vSeed;
varying float vLife;

void main() {
  vUv = uv;
  vSeed = aSeed.w;

  if (aExtra.x > uDensity) {
    vFade = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  bool isImpact = aExtra.x > 0.60;
  float born, lifeDur;
  vec3 p;
  vec2 scaleXY;
  float spin;

  if (!isImpact) {
    float frac = aExtra.x / 0.60;
    born = mix(0.86, 2.12, frac);
    lifeDur = 1.05 + aSeed.z * 0.65;
    float age = uTime - born;
    if (age <= 0.0 || age >= lifeDur) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float life = age / lifeDur;
    vLife = life;
    float spawnX = mix(${FROSTCRYSTAL_DART_TIMING.startX.toFixed(2)}, ${FROSTCRYSTAL_DART_TIMING.impactX.toFixed(2)}, 0.34 * (1.0 - pow(1.0 - frac, 2.25)) + 0.66 * pow(frac, 1.38));
    float ang = aSeed.x * 6.283185 + life * 0.85;
    float rad = 0.18 + life * (0.42 + aSeed.y * 0.42);
    p = vec3(
      spawnX - life * (0.55 + aSeed.w * 0.45),
      max(0.22, uFlightY + cos(ang) * rad * 0.65 - life * life * 0.46),
      sin(ang) * rad * 0.78
    );
    float sBase = (0.42 + life * 0.82) * (0.72 + aSeed.z * 0.48);
    // Elongated aerodynamic slipstream aspect (2.3:1) -> sleek vapor wisps!
    scaleXY = vec2(sBase * 2.25, sBase * 0.72);
    spin = (aSeed.w - 0.5) * 0.28;
    vFade = smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.32, 1.0, life)) * 0.32 * (0.35 + 0.65 * uTrailIntensity);
  } else {
    float frac = (aExtra.x - 0.60) / 0.40;
    born = 2.16 + frac * 0.18;
    lifeDur = 1.40 + aSeed.z * 0.85;
    float age = uTime - born;
    if (age <= 0.0 || age >= lifeDur) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float life = age / lifeDur;
    vLife = life;
    float ease = 1.0 - pow(1.0 - life, 2.4);
    float ang = aSeed.x * 6.283185;
    float reach = (0.75 + aSeed.w * 2.15) * ease * uImpactScale;
    // Low swirling cold-air mist hugging ground crater & rising gently through crystal spires
    p = vec3(
      ${FROSTCRYSTAL_DART_TIMING.impactX.toFixed(2)} + cos(ang) * reach,
      max(0.20, 0.45 + aSeed.y * 1.15 - life * 0.32),
      sin(ang) * reach
    );
    float sBase = (0.58 + ease * 1.25) * (0.72 + aSeed.z * 0.45) * uImpactScale;
    scaleXY = vec2(sBase * 1.85, sBase * 0.76);
    spin = (aSeed.w - 0.5) * 0.38 + life * (aSeed.x > 0.5 ? 0.25 : -0.25);
    vFade = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.32, 1.0, life)) * 0.34;
  }

  vec2 rotPos = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * (position.xy * scaleXY);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  mv.xy += rotPos * length(modelMatrix[1].xyz);
  gl_Position = projectionMatrix * mv;
}
`;
	const CRYO_VAPOR_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying vec2 vUv;
varying float vFade;
varying float vSeed;
varying float vLife;

void main() {
  if (vFade < 0.004) discard;
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  if (r > 1.0) discard;

  float n1 = texture2D(uNoiseTex, vec2(vUv.x * 0.8 - vLife * 0.35 + vSeed, vUv.y * 1.4)).r;
  float streak = texture2D(uNoiseTex, vec2(vUv.x * 1.6 - vLife * 0.55 + vSeed * 1.7, vUv.y * 2.2)).b;
  float density = n1 * 0.58 + streak * 0.42;

  float radial = pow(max(0.0, 1.0 - r), 1.65);
  float wisp = smoothstep(0.28 + vLife * 0.25, 0.82, density + (1.0 - r) * 0.22);
  float alpha = radial * wisp * vFade;
  if (alpha < 0.004) discard;

  float lit = clamp(0.42 + (-q.y * 0.28 + density * 0.45), 0.0, 1.0);
  vec3 col = mix(uColorDeep * 1.30, uColorMid * 1.15, lit);
  col = mix(col, uColorPrimary, smoothstep(0.62, 1.0, lit) * 0.55);
  gl_FragColor = vec4(col * (0.85 + 0.22 * uIntensity), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const INSTANCED_SHARD_VERT = `
${COMMON_UNIFORMS_GLSL}
uniform vec2 uShardLayerMask; // x = trailingIceChips, y = impactIceShrapnel
attribute float aRidge;
attribute float aAxial;
attribute vec2 aFacetUv;
attribute vec4 aSeed;
attribute vec4 aExtra;
attribute float aShardMode; // 0.0 = trailing chips, 1.0 = impact shrapnel

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vFacetUv;
varying float vRidge;
varying float vFade;
varying float vGlint;

mat3 rotAxisAngle(vec3 axis, float angle) {
  float s = sin(angle), c = cos(angle), oc = 1.0 - c;
  return mat3(
    oc*axis.x*axis.x + c,        oc*axis.x*axis.y - axis.z*s, oc*axis.z*axis.x + axis.y*s,
    oc*axis.x*axis.y + axis.z*s, oc*axis.y*axis.y + c,        oc*axis.y*axis.z - axis.x*s,
    oc*axis.z*axis.x - axis.y*s, oc*axis.y*axis.z + axis.x*s, oc*axis.z*axis.z + c
  );
}

void main() {
  vRidge = aRidge;
  vFacetUv = aFacetUv;
  float layerVis = aShardMode < 0.5 ? uShardLayerMask.x : uShardLayerMask.y;
  if (layerVis < 0.5 || aExtra.x > uDensity) {
    vFade = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 center;
  float shardScale;
  float age;
  float life;

  if (aShardMode < 0.5) {
    // Trailing tumbling ice chips flaking off during flight (0.86s -> 2.14s)
    float frac = aExtra.x;
    float born = mix(0.86, 2.13, frac);
    float dur = 0.95 + aSeed.z * 0.65;
    age = uTime - born;
    if (age <= 0.0 || age >= dur) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    life = age / dur;
    float spawnX = mix(${FROSTCRYSTAL_DART_TIMING.startX.toFixed(2)}, ${FROSTCRYSTAL_DART_TIMING.impactX.toFixed(2)}, 0.34 * (1.0 - pow(1.0 - frac, 2.25)) + 0.66 * pow(frac, 1.38)) - 0.35;
    float ang = aSeed.x * 6.283185;
    float outSpd = 0.55 + aSeed.y * 1.40;
    float yPos = uFlightY + cos(ang) * (0.28 + outSpd * age * 0.55) - 2.35 * age * age;
    if (yPos < 0.06) yPos = 0.06 + abs(yPos - 0.06) * 0.28;
    center = vec3(
      spawnX - age * (0.75 + aSeed.w * 1.15),
      yPos,
      sin(ang) * (0.28 + outSpd * age)
    );
    shardScale = (0.11 + aSeed.w * 0.17) * smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.68, 1.0, life));
    vFade = 1.0 - smoothstep(0.75, 1.0, life);
  } else {
    // Impact high-velocity ballistic shrapnel bursting cleanly outward from flash perimeter (no dark center stub!)
    float born = 2.168 + aSeed.w * 0.040;
    float dur = 1.55 + aSeed.z * 0.72;
    age = uTime - born;
    if (age <= 0.0 || age >= dur) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    life = age / dur;
    float phi = aSeed.x * 6.283185;
    float cosTheta = -0.25 + aSeed.y * 1.22;
    float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
    vec3 velDir = normalize(vec3(cos(phi) * sinTheta * 0.92 + 0.12, cosTheta + 0.32, sin(phi) * sinTheta));
    float v0 = (4.8 + aExtra.y * 5.8) * uImpactScale;
    float dragT = (1.0 - exp(-age * 1.15)) / 1.15;
    vec3 rawPos = vec3(${FROSTCRYSTAL_DART_TIMING.impactX.toFixed(2)}, uFlightY, 0.0) + velDir * (0.38 * uImpactScale + v0 * dragT);
    rawPos.y -= 4.9 * age * age;
    if (rawPos.y < 0.05) {
      float under = 0.05 - rawPos.y;
      rawPos.y = 0.05 + under * 0.24 * exp(-age * 1.4);
    }
    center = rawPos;
    shardScale = (0.14 + aExtra.z * 0.24) * uImpactScale * (1.0 - smoothstep(0.72, 1.0, life));
    vFade = 1.0 - smoothstep(0.78, 1.0, life);
  }

  vec3 rotAxis = normalize(vec3(aSeed.x - 0.5, aSeed.y - 0.5, aSeed.z - 0.5) + vec3(0.01, 0.2, 0.03));
  float spinAng = aExtra.w * 6.28 + age * (4.5 + aSeed.w * 7.5);
  mat3 R = rotAxisAngle(rotAxis, spinAng);

  vec3 localP = R * (position * shardScale);
  vec3 localN = R * normal;
  vGlint = pow(max(0.0, sin(uTime * 12.0 + aSeed.x * 41.0)), 10.0);

  vec4 wp = modelMatrix * vec4(center + localP, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * localN);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const INSTANCED_SHARD_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vFacetUv;
varying float vRidge;
varying float vFade;
varying float vGlint;

void main() {
  if (vFade < 0.02) discard;
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L1 = normalize(vec3(0.42, 0.86, 0.56));
  float fresnel = pow(1.0 - abs(dot(N, V)), 3.0);
  float lit = clamp(max(dot(N, L1), 0.0) * 0.90 + 0.04, 0.0, 1.0);
  vec3 H1 = normalize(L1 + V);
  float spec = smoothstep(0.38, 0.72, pow(max(dot(N, H1), 0.0), 34.0));

  float edgeLat = min(vFacetUv.y, 1.0 - vFacetUv.y);
  float bevel = (1.0 - smoothstep(0.0, 0.11, edgeLat)) * 0.45;

  vec3 col = mix(uColorDeep * 0.88, uColorMid, smoothstep(0.22, 0.40, lit));
  col = mix(col, uColorPrimary, smoothstep(0.60, 0.80, lit) * 0.65 + fresnel * 0.55);
  col = mix(col, uColorCore, clamp(spec * 0.85 + bevel * 0.42 + vGlint * 0.65, 0.0, 0.92));
  gl_FragColor = vec4(col * uIntensity, vFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const ADDITIVE_BILLBOARD_VERT = `
${COMMON_UNIFORMS_GLSL}
uniform vec3 uBillboardMask; // x=dust, y=starburstCore, z=opticalAura
attribute vec4 aSeed;
attribute vec4 aExtra;
attribute float aBillKind;

varying vec2 vUv;
varying float vFade;
varying float vBillKind;
varying float vAux1;
varying float vAux2;

void main() {
  vUv = uv;
  vBillKind = aBillKind;
  vAux1 = 0.0;
  vAux2 = 0.0;

  float t = uTime;
  float baseX = ${FROSTCRYSTAL_DART_TIMING.startX.toFixed(2)};
  float impX  = ${FROSTCRYSTAL_DART_TIMING.impactX.toFixed(2)};
  float baseY = ${FROSTCRYSTAL_DART_TIMING.flightY.toFixed(2)};

  // Kind 2: 7 Volumetric Level-2 Optical Aura Sprites (replaces 6-pass HalfFloat FBO blur!)
  if (aBillKind > 1.5) {
    if (uBillboardMask.z < 0.5 || uGlowIntensity <= 0.001) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float id = aExtra.x;
    vec3 p = vec3(0.0);
    vec2 scaleXY = vec2(0.0);
    float fade = 0.0;
    float coreBias = 0.22;

    if (id < 0.5) {
      // Aura 0: Act 1 Cast Sigil & Cryo-Forge Optical Halo
      if (t >= 0.02 && t <= 1.48) {
        float lp = exp(-pow((t - 0.85) * 9.0, 2.0));
        float env = smoothstep(0.02, 0.24, t) * (1.0 - smoothstep(1.00, 1.46, t));
        p = vec3(baseX, baseY, 0.0);
        scaleXY = vec2(3.55 + lp * 1.25);
        fade = env * (0.38 + lp * 0.30);
        coreBias = 0.26 + lp * 0.36;
      }
    } else if (id < 1.5) {
      // Aura 1: Moving Dart Crystal Lance & Companion Cluster Optical Glow
      if (t >= 0.14 && t <= 2.16) {
        float env = smoothstep(0.14, 0.55, t) * (1.0 - smoothstep(2.14, 2.16, t));
        p = vec3(uHeadX + 0.22, uFlightY, 0.0);
        scaleXY = vec2(3.25, 2.05);
        fade = env * 0.36;
        coreBias = 0.30;
      }
    } else if (id < 2.5) {
      // Aura 2: Mid-Trail Luminous Slipstream Halo
      if (t >= 0.88 && t <= 2.75 && uTrailIntensity > 0.01) {
        float env = smoothstep(0.88, 1.16, t) * (1.0 - smoothstep(2.18, 2.72, t)) * (0.35 + 0.65 * uTrailIntensity);
        p = vec3(max(baseX, uHeadX - 1.85), uFlightY, 0.0);
        scaleXY = vec2(4.45, 1.52);
        fade = env * 0.24;
        coreBias = 0.16;
      }
    } else if (id < 3.5) {
      // Aura 3: Instant Impact Flash Optical Bloom (tight + mid + wide lens radiance)
      float age = t - 2.148;
      if (age >= 0.0 && age <= 0.64) {
        float env = smoothstep(0.0, 0.015, age) * exp(-age * 5.8);
        p = vec3(impX, baseY, 0.0);
        scaleXY = vec2((4.5 + (1.0 - exp(-age * 16.0)) * 2.3) * uImpactScale);
        fade = env * 0.60;
        coreBias = 0.56 * exp(-age * 7.5);
      }
    } else if (id < 4.5) {
      // Aura 4: Crystal Bloom Crown Spire Atmospheric Illumination
      float age = t - 2.15;
      if (age >= 0.0 && age <= 2.22) {
        float env = smoothstep(0.0, 0.14, age) * (1.0 - smoothstep(1.15, 2.18, age));
        p = vec3(impX, 1.65 * uImpactScale, 0.0);
        scaleXY = vec2(4.85, 4.35) * uImpactScale;
        fade = env * 0.32;
        coreBias = 0.20;
      }
    } else if (id < 5.5) {
      // Aura 5: Obsidian Crater Ground Radiance Bounce
      float age = t - 2.15;
      if (age >= 0.0 && age <= 2.52) {
        float env = smoothstep(0.0, 0.16, age) * (1.0 - smoothstep(1.30, 2.48, age));
        p = vec3(impX, 0.38, 0.0);
        scaleXY = vec2(5.85, 2.65) * uImpactScale;
        fade = env * 0.28;
        coreBias = 0.16;
      }
    } else {
      // Aura 6: Launch Recoil Shock Flash Halo
      float age = t - 0.82;
      if (age >= 0.0 && age <= 0.58) {
        float env = smoothstep(0.0, 0.025, age) * exp(-age * 6.5);
        p = vec3(baseX + 0.35, baseY, 0.0);
        scaleXY = vec2(3.65 + age * 2.3);
        fade = env * 0.38;
        coreBias = 0.36;
      }
    }

    if (fade < 0.004) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vFade = fade;
    vAux1 = coreBias;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    mv.xy += position.xy * scaleXY * length(modelMatrix[1].xyz);
    gl_Position = projectionMatrix * mv;
    return;
  }

  // Kind 1: Instant Impact Starburst Core (t = 2.15s..2.57s, ZERO impact frame!)
  if (aBillKind > 0.5) {
    float age = t - 2.15;
    if (uBillboardMask.y < 0.5 || age < 0.0 || age > 0.42) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vFade = 1.0;
    vAux1 = age;
    float scale = (3.45 + (1.0 - exp(-age * 26.0)) * 1.45) * uImpactScale;
    vec4 mv = modelViewMatrix * vec4(impX, baseY, 0.0, 1.0);
    mv.xy += position.xy * scale * length(modelMatrix[1].xyz);
    gl_Position = projectionMatrix * mv;
    return;
  }

  // Kind 0: Sparkling Diamond Starlight Dust & Delicate Ice Crystal Micro-Glints
  if (uBillboardMask.x < 0.5 || aExtra.x > uDensity) {
    vFade = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vAux1 = step(0.78, aSeed.w);

  vec3 p;
  float sz;
  if (aExtra.x < 0.22) {
    float local = clamp((t - aSeed.y * 0.25) / 1.15, 0.0, 1.0);
    float a = aSeed.x * 6.283185 + t * 1.4;
    float r = (0.35 + aSeed.z * 1.65) * (1.0 - local * 0.35);
    p = vec3(baseX + (aSeed.w - 0.5) * 1.2, uFlightY + cos(a) * r, sin(a) * r);
    sz = 0.085 + aSeed.w * 0.135;
    vFade = smoothstep(0.06, 0.25, t) * (1.0 - smoothstep(1.05, 1.55, t));
  } else if (aExtra.x < 0.60) {
    float frac = (aExtra.x - 0.22) / 0.38;
    float born = mix(0.86, 2.13, frac);
    float dur = 1.25 + aSeed.z * 0.95;
    float age = t - born;
    if (age <= 0.0 || age >= dur) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float life = age / dur;
    float spawnX = mix(baseX, impX, 0.34 * (1.0 - pow(1.0 - frac, 2.25)) + 0.66 * pow(frac, 1.38));
    float a = aSeed.x * 6.283185 + age * 0.8;
    float rad = 0.24 + aSeed.y * 0.82 + life * 0.48;
    p = vec3(
      spawnX - age * (0.25 + aSeed.w * 0.45),
      max(0.14, uFlightY + cos(a) * rad - life * 0.62),
      sin(a) * rad
    );
    sz = (0.075 + aSeed.w * 0.145) * sin(life * 3.14159265);
    vFade = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.65, 1.0, life)) * (0.4 + 0.6 * uTrailIntensity);
  } else {
    float frac = (aExtra.x - 0.60) / 0.40;
    float born = 2.16 + frac * 0.95;
    float dur = 1.45 + aSeed.z * 0.95;
    float age = t - born;
    if (age <= 0.0 || age >= dur) {
      vFade = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float life = age / dur;
    float ease = 1.0 - pow(1.0 - life, 2.2);
    float phi = aSeed.x * 6.283185;
    float elev = (aSeed.y - 0.25) * 1.25;
    float dist = (0.55 + aSeed.z * 2.85) * ease * uImpactScale;
    p = vec3(
      impX + cos(phi) * cos(elev) * dist + sin(t * 2.1 + aSeed.w * 12.0) * 0.14,
      max(0.14, uFlightY + sin(elev) * dist + life * 0.40 - life * life * 0.95),
      sin(phi) * cos(elev) * dist + cos(t * 1.9 + aSeed.x * 11.0) * 0.14
    );
    sz = (0.08 + aSeed.w * 0.155) * uImpactScale;
    vFade = smoothstep(0.0, 0.10, life) * (1.0 - smoothstep(0.55, 1.0, life)) * (1.0 - smoothstep(4.45, 4.74, t));
  }

  vAux2 = 0.42 + 0.58 * pow(0.5 + 0.5 * sin(t * (8.0 + aSeed.z * 9.0) + aSeed.x * 37.0), 4.0);
  float spin = aExtra.w * 6.28 + t * (aSeed.y > 0.5 ? 1.1 : -1.1);
  vec2 rotPos = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * position.xy;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  mv.xy += rotPos * sz * length(modelMatrix[1].xyz);
  gl_Position = projectionMatrix * mv;
}
`;
	const ADDITIVE_BILLBOARD_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying vec2 vUv;
varying float vFade;
varying float vBillKind;
varying float vAux1;
varying float vAux2;

void main() {
  if (vFade < 0.004) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 0.98) discard;
  float r = sqrt(r2);

  if (vBillKind > 1.5) {
    // Kind 2: Calibrated Multi-Tier Level-2 Volumetric Optical Aura (tight + mid + wide)
    float tight = exp(-r2 * 14.0) * 0.54;
    float mid   = exp(-r2 * 4.8)  * 0.28;
    float wide  = exp(-r2 * 1.9)  * 0.14;
    float edgeMask = 1.0 - smoothstep(0.62, 0.98, r);
    float glowMask = (tight + mid + wide) * edgeMask;
    float alpha = clamp(glowMask * vFade * uGlowIntensity, 0.0, 0.92);
    if (alpha < 0.004) discard;
    vec3 col = mix(uColorMid, uColorPrimary, clamp(tight * 1.25 + mid * 1.15, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(tight * vAux1 * 1.35, 0.0, 0.80));
    gl_FragColor = vec4(col * uIntensity * 1.16, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  if (vBillKind > 0.5) {
    // Kind 1: Impact Starburst Core + single-pass optical lens bloom
    float age = vAux1;
    float peakEnv = 1.0 - smoothstep(0.02, 0.28, age);
    float coreEnv = 1.0 - smoothstep(0.015, 0.18, age);
    float sHoriz = exp(-abs(p.y) * 48.0 - abs(p.x) * 3.0);
    float sVert  = exp(-abs(p.x) * 48.0 - abs(p.y) * 9.5) * 0.65;
    vec2 p45 = vec2(p.x + p.y, p.x - p.y) * 0.70710678;
    float sDiag = (exp(-abs(p45.y) * 44.0 - abs(p45.x) * 8.5) + exp(-abs(p45.x) * 44.0 - abs(p45.y) * 8.5)) * 0.55;
    float core   = exp(-r2 * 52.0);
    float innerAura = exp(-r2 * 18.0) * (0.46 + 0.22 * uGlowIntensity);
    float sD = (r - (0.18 + age * 2.15)) * 28.0;
    float shockRing = exp(-(sD * sD)) * (1.0 - smoothstep(0.08, 0.30, age));
    float edgeFade = 1.0 - smoothstep(0.70, 0.96, r);
    float intensityMask = (core * 1.35 * coreEnv + (sHoriz * 1.05 + sVert + sDiag) * peakEnv + innerAura * peakEnv + shockRing * 0.88) * edgeFade;
    if (intensityMask < 0.008) discard;
    vec3 col = mix(uColorMid, uColorPrimary, clamp(innerAura * 1.3 + sDiag + shockRing, 0.0, 1.0));
    col = mix(col, uColorCore, clamp(core * 1.25 + (sHoriz + sVert) * 0.82, 0.0, 1.0));
    gl_FragColor = vec4(col * uIntensity * (1.38 + 0.22 * uGlowIntensity), clamp(intensityMask, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Kind 0: Diamond Starlight Dust & Ice Micro-Glints
  float shape;
  if (vAux1 > 0.5) {
    float a = atan(p.y, p.x);
    float sec = 1.04719755;
    float af = abs(mod(a + 0.5235988, sec) - 0.5235988);
    vec2 q = vec2(cos(af), sin(af)) * r;
    float ray = exp(-abs(q.y) * 26.0) * exp(-q.x * 2.2);
    float core = exp(-r2 * 30.0);
    shape = clamp(ray * 0.78 + core, 0.0, 1.0) * (1.0 - smoothstep(0.75, 1.0, r));
  } else {
    float star = exp(-abs(p.x) * 22.0 - abs(p.y) * 2.4) + exp(-abs(p.y) * 22.0 - abs(p.x) * 2.4);
    float core = exp(-r2 * 36.0);
    shape = clamp(star * 0.85 + core, 0.0, 1.0) * (1.0 - smoothstep(0.72, 1.0, r));
  }
  float microGlow = exp(-r2 * 8.0) * 0.20 * uGlowIntensity * (1.0 - smoothstep(0.68, 0.98, r));
  float alpha = (shape + microGlow) * vFade * vAux2;
  if (alpha < 0.006) discard;
  vec3 col = mix(uColorPrimary, uColorCore, clamp(shape * 0.78 + vAux2 * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(col * uIntensity * (1.34 + 0.22 * uGlowIntensity), clamp(alpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const IMPACT_BLOOM_VERT = `
${COMMON_UNIFORMS_GLSL}
attribute float aRidge;
attribute float aAxial;
attribute vec2 aFacetUv;
attribute vec3 aDir;
attribute vec4 aMeta; // x = len, y = delay, z = idFrac, w = radScale

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec2 vFacetUv;
varying float vRidge;
varying float vAxial;
varying float vSublimate;
varying float vBurstFlash;
varying float vSeed;

void main() {
  vRidge = aRidge;
  vAxial = aAxial;
  vFacetUv = aFacetUv;
  vSeed = aMeta.z;

  float age = uTime - (2.146 + aMeta.y);
  if (age < 0.0 || uTime > 4.38) {
    vSublimate = 2.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Explosive cohesive crystal spire eruption directly out of the frozen ground (0.14s snap-out!)
  float eruptT = clamp(age / 0.14, 0.0, 1.0);
  float overshoot = 1.0 + sin(eruptT * 3.14159265) * 0.09;
  float grow = (1.0 - pow(1.0 - eruptT, 3.2)) * overshoot;

  // Sublimation dissolve during Act 4 (3.26s -> 4.35s)
  float subT = smoothstep(3.26 + aMeta.z * 0.22, 4.16 + aMeta.z * 0.18, uTime);
  vSublimate = subT;
  vBurstFlash = exp(-age * 8.0);

  vec3 p = position * uImpactScale;
  // Scale vertically & radially out of ground base so spire roots stay locked to y = 0.0!
  p.y *= grow;
  p.xz *= mix(0.35, 1.0, grow) * (1.0 - subT * 0.42);
  p.y = max(-0.04, p.y - subT * subT * 0.45 * aMeta.x * uImpactScale);

  vLocalPos = p;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const IMPACT_BLOOM_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec2 vFacetUv;
varying float vRidge;
varying float vAxial;
varying float vSublimate;
varying float vBurstFlash;
varying float vSeed;

void main() {
  if (vSublimate > 0.99) discard;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 3.15);

  float fbm = texture2D(uNoiseTex, vLocalPos.xy * 0.62 + vec2(vSeed, vLocalPos.z * 0.42)).r;
  float crack = texture2D(uNoiseTex, vLocalPos.xy * 1.15 + vec2(vLocalPos.z * 0.85, vSeed * 2.1)).g;

  // Act 4 Sublimation erosion: crystals fracture & glow electric-cyan along dissolving edges!
  float erodeThreshold = vSublimate * 1.25 - (1.0 - vAxial) * 0.24;
  float maskVal = fbm * 0.66 + crack * 0.34;
  if (vSublimate > 0.01 && maskVal < erodeThreshold) discard;
  float subEdge = vSublimate > 0.01 ? exp(-abs(maskVal - erodeThreshold) * 20.0) : 0.0;

  // High-contrast 4-tier jewel shading matching hero dart!
  vec3 L1 = normalize(vec3(0.42, 0.86, 0.56));
  vec3 L2 = normalize(vec3(-0.70, -0.18, -0.68));
  float lightVal = clamp(max(dot(N, L1), 0.0) * 0.88 + max(dot(N, L2), 0.0) * 0.16 + 0.03, 0.0, 1.0);
  vec3 H1 = normalize(L1 + V);
  float spec = smoothstep(0.34, 0.70, pow(max(dot(N, H1), 0.0), 40.0));

  float sharpStep = clamp(0.14 - (uCrystalSharpness - 1.0) * 0.07, 0.04, 0.22);
  float band1 = smoothstep(0.24, 0.24 + sharpStep, lightVal);
  float band2 = smoothstep(0.64, 0.64 + sharpStep, lightVal);
  vec3 col = mix(uColorDeep * 0.84, uColorMid, band1);
  col = mix(col, uColorPrimary, band2 * 0.64);

  // Darker grounded sapphire root transitioning into luminous translucent tips
  float rootDark = smoothstep(0.0, 0.35, vAxial);
  col *= mix(0.76, 1.0, rootDark);

  // Delicate specular-modulated longitudinal prism bevel ONLY (ZERO horizontal wireframe bands!)
  float edgeLat = min(vFacetUv.y, 1.0 - vFacetUv.y);
  float diff1 = max(dot(N, L1), 0.0);
  float ridgeLine = (1.0 - smoothstep(0.0, 0.055, edgeLat)) * (0.15 + 0.40 * fresnel + 0.45 * diff1);

  // Subtle diagonal internal crystal cleavage + hairline refracted fracture veins + aurora Fresnel
  float diagCleavage = smoothstep(0.72, 0.94, texture2D(uNoiseTex, vec2(vLocalPos.y * 0.70 + vLocalPos.x * 0.45, vLocalPos.z * 0.80 - vLocalPos.y * 0.30 + vSeed)).g);
  col += uColorPrimary * (smoothstep(0.74, 0.93, crack) * (0.36 + vSublimate * 0.85) + diagCleavage * 0.22);
  col = mix(col, uColorAccent, fresnel * 0.26);
  col += uColorPrimary * fresnel * 0.64 * uCrystalSharpness;

  float tipGleam = pow(smoothstep(0.74, 1.0, vAxial), 1.6);
  col = mix(col, uColorCore, clamp(spec * 0.84 + ridgeLine * 0.48 + tipGleam * 0.54 + vBurstFlash * 0.42, 0.0, 0.92));

  // Vivid electric-cyan + white sublimation rim glow + single-pass optical glow rim lift!
  col += (uColorPrimary * 1.45 + uColorCore * 0.95) * subEdge;
  col += (uColorPrimary * fresnel * 0.34 + uColorCore * (tipGleam * 0.16 + subEdge * 0.22)) * uGlowIntensity;
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.94) col *= (0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 1.15)) / maxC;

  gl_FragColor = vec4(col * uIntensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const GROUND_FROST_VERT = `
${COMMON_UNIFORMS_GLSL}
uniform vec2 uGroundMask; // x=groundRimeWake, y=impactGroundFrostSeal
attribute float aGroundPart;

varying float vGroundPart;
varying vec2 vCoord;
varying vec2 vSurfUv;
varying vec3 vLocalView;
varying vec4 vTimeA;
varying vec4 vTimeB;
varying vec2 vTimeC;

void main() {
  vGroundPart = aGroundPart;
  vTimeB = vec4(0.0);
  vTimeC = vec2(0.0);

  float vis = aGroundPart < 0.5 ? uGroundMask.x : uGroundMask.y;
  if (vis < 0.5) {
    vCoord = vec2(0.0);
    vSurfUv = vec2(0.0);
    vLocalView = vec3(0.0, 1.0, 0.0);
    vTimeA = vec4(0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 wp;
  if (aGroundPart < 0.5) {
    // Part 0: Dynamic active-bounds tight quad for Act 1 cast frost + Act 2 glacial wake
    float xMin, xMax, zHalf;
    if (uTime < 0.84) {
      xMin = -5.85;
      xMax = -2.55;
      zHalf = 1.68;
    } else {
      float leadX = min(5.10, uHeadX + 1.35);
      float tailX = uTime < 1.30 ? -5.85 : max(-5.75, uHeadX - 7.95);
      xMin = tailX;
      xMax = leadX;
      zHalf = 2.15;
    }
    float wx = mix(xMin, xMax, uv.x);
    float wz = (uv.y * 2.0 - 1.0) * zHalf;
    vCoord = vec2(wx, wz);
    vSurfUv = vCoord * 0.18;
    wp = modelMatrix * vec4(wx, 0.024, wz, 1.0);

    float castGrow = smoothstep(0.08, 0.78, uTime);
    float castFade = (1.0 - smoothstep(0.86, 1.28, uTime)) * smoothstep(0.08, 0.20, uTime);
    float wakeActiveFade = 1.0 - smoothstep(2.14, 2.34, uTime);
    float hasWake = (uTime >= 0.84 && uTrailIntensity > 0.01) ? 1.0 : 0.0;
    vTimeA = vec4(castGrow, castFade, wakeActiveFade, hasWake);
  } else {
    // Part 1: Fitted 12-gon disc for Obsidian-Sapphire Glacial Crater & Astrolabe Frost Seal
    vec2 p2 = uv * 2.0 - 1.0;
    vCoord = p2;
    vSurfUv = p2 * 0.95 + 0.5;
    vec3 lp = position * uImpactScale + vec3(${FROSTCRYSTAL_DART_TIMING.impactX.toFixed(2)}, 0.028, 0.0);
    wp = modelMatrix * vec4(lp, 1.0);

    float age = uTime - 2.150;
    float freezeExpand = age > 0.0 ? (1.0 - exp(-age * 8.4)) : 0.0;
    float coolFade = age > 0.0 ? (1.0 - smoothstep(1.36, 2.52, age)) : 0.0;
    float subProgress = smoothstep(1.22, 2.50, age);
    float runePower = mix(0.58, 1.0, exp(-max(0.0, age) * 1.1));
    vTimeA = vec4(freezeExpand, coolFade, subProgress, runePower);

    float waveR1 = clamp(age * 1.52, 0.0, 0.88);
    float waveR2 = clamp(max(0.0, age - 0.045) * 1.08, 0.0, 0.80);
    float shock1Env = age > 0.0 ? (1.0 - smoothstep(0.10, 0.48, age)) : 0.0;
    float shock2Env = age > 0.045 ? (1.0 - smoothstep(0.16, 0.56, age)) : 0.0;
    vTimeB = vec4(waveR1, waveR2, shock1Env, shock2Env);

    float freezeFlashEnv = 1.0 - smoothstep(0.14, 0.62, age);
    float coreFlashEnv = 0.38 + 0.62 * (1.0 - smoothstep(0.14, 0.95, age));
    vTimeC = vec2(freezeFlashEnv, coreFlashEnv);
  }

  vec3 dCam = cameraPosition - wp.xyz;
  vLocalView = vec3(
    dot(modelMatrix[0].xyz, dCam),
    dot(modelMatrix[1].xyz, dCam),
    dot(modelMatrix[2].xyz, dCam)
  );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const GROUND_FROST_FRAG = `
${COMMON_UNIFORMS_GLSL}
varying float vGroundPart;
varying vec2 vCoord;
varying vec2 vSurfUv;
varying vec3 vLocalView;
varying vec4 vTimeA;
varying vec4 vTimeB;
varying vec2 vTimeC;

float segDist2D(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  // High-resolution surface fetch (silky per-pixel bilinear bevels computed ONLY after early-discard!)
  vec4 gSurf = texture2D(uGroundTex, vSurfUv);
  float crystalFacet = gSurf.b;
  float h0 = gSurf.r;

  if (vGroundPart < 0.5) {
    // --- PART 0: Act 1 Cast Frost Reflection + Act 2 Glacial Spearhead Wake ---
    float worldX = vCoord.x;
    float worldZ = vCoord.y;
    float absZ = abs(worldZ);
    float safePlane = (1.0 - smoothstep(2.25, 2.95, absZ))
                    * smoothstep(-5.70, -4.85, worldX)
                    * (1.0 - smoothstep(4.30, 5.05, worldX));
    if (safePlane < 0.004) discard;

    vec4 nSamp = texture2D(uNoiseTex, vCoord * 0.18 + vec2(0.13, 0.41));
    float fbmLo = nSamp.r;
    float fbmHi = nSamp.a;

    float castMask = 0.0, castRim = 0.0, castRing = 0.0, castSpokes = 0.0, castOuterHalo = 0.0;
    if (vTimeA.y > 0.004) {
      vec2 cp = vec2(worldX + 4.20, worldZ);
      float cr = length(cp);
      if (cr < 1.72) {
        float ca = atan(cp.y, cp.x);
        float sec6 = 1.04719755;
        float castTri = 1.0 - abs(mod(ca + 0.5235988, sec6) * 1.9098593 - 1.0);
        float castRadius = (1.35 * vTimeA.x) * (0.58 + 0.34 * castTri + (crystalFacet - 0.5) * 0.20);
        float cMargin = castRadius - cr;
        castMask = smoothstep(0.0, 0.08, cMargin) * vTimeA.y;
        castOuterHalo = exp(-max(0.0, -cMargin) * 10.5) * smoothstep(-0.30, 0.0, cMargin) * vTimeA.y * 0.34 * uGlowIntensity;
        if (castMask > 0.004) {
          castRim = smoothstep(0.0, 0.03, cMargin) * (1.0 - smoothstep(0.03, 0.12, cMargin)) * castMask;
          float r1 = (cr - 0.84 * vTimeA.x) * 36.0;
          float r2 = (cr - 0.42 * vTimeA.x) * 44.0;
          castRing = (exp(-(r1 * r1)) * 0.78 + exp(-(r2 * r2)) * 0.58) * castMask;
          float castAf = abs(mod(ca + uTime * 0.45 + 0.5235988, sec6) - 0.5235988) * max(0.22, cr);
          castSpokes = exp(-castAf * 48.0) * smoothstep(0.10, 0.32, cr) * castMask;
        }
      }
    }

    float wakeAlpha = 0.0, wakeBodyMask = 0.0, wakeRimGlow = 0.0, outerWakeHalo = 0.0;
    float wakeSpineCrack = 0.0, wakeSpineShadow = 0.0, wakeSpineBloom = 0.0;
    float wakeChevCrack = 0.0, wakeHotFront = 0.0, wakeSubRim = 0.0;

    if (vTimeA.w > 0.5) {
      float leadX = uHeadX + 0.55;
      float tailX = max(-4.75, uHeadX - 7.10);
      float activeLen = max(1.10, leadX - tailX);
      float sRaw = (worldX - tailX) / activeLen;
      float sWarped = sRaw + (fbmLo - 0.5) * 0.14 + (crystalFacet - 0.5) * 0.08;

      if (sWarped > 0.004 && sWarped < 0.996) {
        float spearEnv = pow(sWarped, 0.62) * pow(1.0 - sWarped, 0.82) * 2.95;
        float organicHalfZ = (1.18 * spearEnv) * (0.50 + 0.72 * fbmLo) + (crystalFacet - 0.35) * 0.42 * spearEnv;
        float latFrac = absZ / max(0.06, organicHalfZ);

        if (latFrac < 1.32) {
          float meltCoord = clamp((worldX + 4.65) * 0.1190476, 0.0, 1.0) + (fbmLo - 0.5) * 0.24 + (crystalFacet - 0.5) * 0.14;
          float subT = smoothstep(1.92 + meltCoord * 0.95, 2.86 + meltCoord * 0.95, uTime);
          float subMask = 1.0 - subT;
          if (subMask > 0.004) {
            wakeSubRim = subT > 0.02 ? exp(-abs(subT - 0.5) * 14.0) * subMask : 0.0;
            float edgeVal = (1.0 - latFrac) + (crystalFacet - 0.5) * 0.26;
            float shardCut = smoothstep(0.0, 0.12, edgeVal);
            wakeBodyMask = shardCut * smoothstep(0.0, 0.12, spearEnv) * subMask;
            // Pure optical Gaussian outer glow using smooth spear envelope (ZERO Voronoi crease lines!)
            float smoothHalfZ = (1.18 * spearEnv) * (0.52 + 0.68 * fbmLo);
            float smoothEdge = 1.0 - absZ / max(0.08, smoothHalfZ);
            outerWakeHalo = exp(-max(0.0, -smoothEdge) * 7.5) * smoothstep(-0.42, 0.04, smoothEdge)
                          * smoothstep(0.0, 0.14, spearEnv) * subMask * 0.30 * uGlowIntensity * (0.35 + 0.65 * uTrailIntensity);
            if (wakeBodyMask > 0.004) {
              wakeRimGlow = shardCut * (1.0 - smoothstep(0.08, 0.26, (1.0 - latFrac) + (crystalFacet - 0.5) * 0.20)) * subMask;
              float spineWarp = (fbmLo - 0.5) * 0.26 + (h0 - 0.5) * 0.14;
              float spineDist = abs(worldZ + spineWarp);
              wakeSpineShadow = exp(-spineDist * 11.0) * wakeBodyMask;
              wakeSpineCrack  = exp(-spineDist * 56.0) * wakeBodyMask * (0.65 + 0.35 * gSurf.g);
              wakeSpineBloom  = exp(-spineDist * 14.0) * wakeBodyMask;

              float chevCoord = absZ * 1.45 + worldX * 0.92 + (fbmHi - 0.5) * 0.45;
              float chevLine = exp(-abs(fract(chevCoord * 0.85) - 0.5) * 34.0) * smoothstep(0.14, 0.42, absZ);
              wakeChevCrack = chevLine * wakeBodyMask * (0.45 + 0.55 * crystalFacet);

              if (vTimeA.z > 0.004) {
                float behindHead = max(0.0, (uHeadX + 0.25) - worldX);
                float machVDist = abs(absZ - behindHead * 0.40);
                float machVLine = exp(-machVDist * 28.0) * exp(-behindHead * 0.85) * wakeBodyMask;
                vec2 hVec = vec2((worldX - uHeadX) * 1.15, worldZ * 1.9);
                wakeHotFront = (exp(-dot(hVec, hVec)) * 0.48 + machVLine * 0.82) * vTimeA.z;
              }
              wakeAlpha = wakeBodyMask * (0.76 + 0.24 * gSurf.g + wakeRimGlow * 0.30) * (0.35 + 0.65 * uTrailIntensity);
            }
          }
        }
      }
    }

    float outerHalo = max(outerWakeHalo, castOuterHalo) * safePlane;
    float bodyAlpha = clamp(max(castMask * 0.84 + castRing * 0.55, wakeAlpha), 0.0, 1.0) * safePlane;
    float finalAlpha = clamp(max(bodyAlpha, outerHalo), 0.0, 1.0);
    if (finalAlpha < 0.008) discard;

    vec3 wakeHaloCol = mix(uColorMid, uColorPrimary, 0.72) * 1.16;
    // Fast path for pure outer glow skirt pixels (0 extra texture fetches!)
    if (bodyAlpha < 0.01) {
      gl_FragColor = vec4(wakeHaloCol * uIntensity, outerHalo * 0.88);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }

    float totalMask = clamp(max(castMask, wakeBodyMask), 0.0, 1.0) * safePlane;
    vec3 V = normalize(vLocalView);
    vec2 viewXZ = V.xz / max(0.38, abs(V.y) + 0.38);

    float deepCrack1 = texture2D(uGroundTex, (vCoord - viewXZ * 0.24) * 0.18 + vec2(0.19, 0.37)).g;
    float deepCrack2 = texture2D(uGroundTex, (vCoord - viewXZ * 0.48) * 0.28 + vec2(0.61, 0.13)).g;

    // Silky per-pixel bilinear bevel normal (ZERO 2x2 quad stairstep artifacts!)
    float hX = texture2D(uGroundTex, vSurfUv + vec2(0.0035, 0.0)).r;
    float hY = texture2D(uGroundTex, vSurfUv + vec2(0.0, 0.0035)).r;
    vec3 N_ice = normalize(vec3((h0 - hX) * 1.45, 1.0, (h0 - hY) * 1.45));
    vec3 L1 = vec3(0.3812, 0.7805, 0.4901);
    vec3 L_dart = normalize(vec3(uHeadX - worldX, uFlightY + 0.45, -worldZ));
    float specKey  = pow(max(dot(N_ice, normalize(L1 + V)), 0.0), 34.0) * 0.44;
    float specDart = pow(max(dot(N_ice, normalize(L_dart + V)), 0.0), 28.0) * exp(-length(vec2(uHeadX - worldX, worldZ)) * 0.42) * 0.40;

    float spkSeed = texture2D(uGroundTex, vCoord * 0.65 + vec2(0.31, 0.77)).a;
    float spkPhase = 0.5 + 0.5 * sin(dot(vCoord * 16.0, viewXZ) + uTime * 4.2 + h0 * 18.0);
    float spkP2 = spkPhase * spkPhase;
    float microSparkle = smoothstep(0.76, 0.95, spkSeed) * (spkP2 * spkP2 * spkPhase) * totalMask;

    vec3 col = mix(uColorDeep * 0.34, uColorDeep * 0.78, clamp(h0 * 0.65 + crystalFacet * 0.35, 0.0, 1.0));
    col *= (1.0 - wakeSpineShadow * 0.48);
    col = mix(col, uColorMid * 0.72, clamp(crystalFacet * 0.42 + h0 * 0.25, 0.0, 1.0));
    col += uColorMid * deepCrack1 * 0.55 * totalMask;
    col += uColorPrimary * deepCrack2 * 0.32 * totalMask;
    col += uColorAccent * smoothstep(0.62, 0.94, h0) * 0.20 * totalMask;

    float cyanLines = clamp(
      gSurf.g * 0.76 + wakeSpineCrack * 1.05 + wakeChevCrack * 0.58 + wakeRimGlow * 0.72 +
      wakeSubRim * 0.95 + wakeHotFront * 0.75 + castRing * 0.92 + castSpokes * 0.78 + castRim * 0.68,
      0.0, 1.0
    );
    col = mix(col, uColorPrimary * 1.08, cyanLines);

    float whiteAccent = clamp(
      wakeSpineCrack * 0.78 + gSurf.g * gSurf.g * 0.42 + wakeHotFront * 0.48 +
      castRing * 0.52 + specKey + specDart + microSparkle * 1.25 + wakeSubRim * 0.65,
      0.0, 0.92
    );
    col = mix(col, uColorCore, whiteAccent);

    // Calibrated single-pass optical bloom skirt along wake spine, shock front & cast rings
    float wakeOptical = (wakeSpineBloom * 0.34 + wakeHotFront * 0.46 + wakeRimGlow * 0.32 + castRing * 0.46) * uGlowIntensity;
    col += uColorPrimary * wakeOptical * 0.56;
    // Seamless blend into outer cyan halo across the razor perimeter (ZERO dark seam!)
    col = mix(wakeHaloCol, col, smoothstep(0.02, 0.42, totalMask));
    float maxC = max(col.r, max(col.g, col.b));
    if (maxC > 0.94) col *= (0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 1.15)) / maxC;

    gl_FragColor = vec4(col * uIntensity, clamp(finalAlpha * 0.92, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // --- PART 1: Post-Explosion Obsidian-Sapphire Glacial Crater & Astrolabe Frost Seal ---
  float coolFade = vTimeA.y;
  if (coolFade < 0.005) discard;
  vec2 p = vCoord;
  float r = length(p);
  if (r > 0.95) discard;

  float safeOuter = 1.0 - smoothstep(0.78, 0.93, r);
  vec4 nSamp = texture2D(uNoiseTex, p * 0.65 + 0.5);
  float fbmLo = nSamp.r;
  float fbmMid = nSamp.a;

  float a = atan(p.y, p.x);
  float sec6  = 1.04719755;
  float sec12 = 0.52359878;
  float aShifted = a + 0.14;
  float tri6  = pow(1.0 - abs(mod(aShifted + 0.5235988, sec6) * 1.9098593 - 1.0), 1.35);
  float tri12 = pow(1.0 - abs(mod(aShifted + 0.2617994, sec12) * 3.8197186 - 1.0), 1.60);
  float starReach = (0.37 + 0.24 * tri6 + 0.10 * tri12 + (crystalFacet - 0.5) * 0.12 + (h0 - 0.5) * 0.08 + (fbmLo - 0.5) * 0.07) * vTimeA.x;
  float smoothStarReach = (0.39 + 0.24 * tri6 + 0.10 * tri12 + (fbmLo - 0.5) * 0.07) * vTimeA.x;

  float edgeMargin = starReach - r;
  float smoothEdgeMargin = smoothStarReach - r;
  float iceField = smoothstep(0.0, 0.028, edgeMargin) * safeOuter;
  // Pure optical Gaussian Level-2 outer cyan aura using smooth star envelope (ZERO Voronoi crease lines!)
  float outerStarHalo = exp(-max(0.0, -smoothEdgeMargin) * 20.0) * smoothstep(-0.18, 0.02, smoothEdgeMargin) * safeOuter * 0.36 * uGlowIntensity;
  float freezeFrontFlash = 0.0;
  if (vTimeC.x > 0.004) {
    float efD = edgeMargin * 34.0;
    freezeFrontFlash = exp(-(efD * efD)) * vTimeC.x * safeOuter * (0.45 + 0.55 * crystalFacet);
  }

  float shockWave = 0.0;
  float shockGlow = 0.0;
  if (vTimeB.z > 0.004 || vTimeB.w > 0.004) {
    float d1 = (r - vTimeB.x) * 44.0;
    float d2 = (r - vTimeB.y) * 36.0;
    float g1 = (r - vTimeB.x) * 14.0;
    float g2 = (r - vTimeB.y) * 12.0;
    float shock1 = exp(-(d1 * d1)) * vTimeB.z * (1.0 - smoothstep(0.66, 0.86, r));
    float shock2 = exp(-(d2 * d2)) * vTimeB.w * (0.45 + 0.55 * crystalFacet) * (1.0 - smoothstep(0.60, 0.82, r));
    shockWave = clamp(shock1 * 0.92 + shock2 * 0.58, 0.0, 1.0);
    shockGlow = (exp(-(g1 * g1)) * vTimeB.z * 0.44 + exp(-(g2 * g2)) * vTimeB.w * 0.30) * (1.0 - smoothstep(0.68, 0.90, r));
  }

  if (iceField < 0.005 && outerStarHalo < 0.008 && freezeFrontFlash < 0.005 && shockWave < 0.005 && shockGlow * uGlowIntensity < 0.01) discard;

  // Fast path for pure outer starlight halo skirt pixels (ZERO parallax, astrolabe or bevel cost!)
  if (iceField < 0.005 && freezeFrontFlash < 0.005 && shockWave < 0.005) {
    float subHalo = 1.0 - smoothstep(0.0, 0.72, vTimeA.z);
    float hAlpha = clamp((outerStarHalo * subHalo + shockGlow * 0.48 * uGlowIntensity) * coolFade, 0.0, 0.88);
    if (hAlpha < 0.008) discard;
    vec3 haloCol = mix(uColorMid, uColorPrimary, 0.76) * (1.22 * uIntensity);
    gl_FragColor = vec4(haloCol, hAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  float crackWarp = (fbmMid - 0.5) * 0.30 + (h0 - 0.5) * 0.14;
  float afPrimary   = abs(mod(aShifted + crackWarp + 0.5235988, sec6) - 0.5235988) * max(0.18, r);
  float afSecondary = abs(mod(aShifted + 0.5235988 - crackWarp * 0.8 + 0.5235988, sec6) - 0.5235988) * max(0.22, r);
  float faultChasm = (exp(-afPrimary * 28.0) + exp(-afSecondary * 34.0) * 0.65) * smoothstep(0.04, 0.16, r) * iceField;
  float mainFault  = exp(-afPrimary * 135.0) * smoothstep(0.03, 0.12, r) * (1.0 - smoothstep(0.58, 0.84, r)) * iceField;
  float subFault   = exp(-afSecondary * 155.0) * smoothstep(0.16, 0.28, r) * (1.0 - smoothstep(0.50, 0.78, r)) * 0.78 * iceField;
  float faultBloom = (exp(-afPrimary * 32.0) * 0.34 + exp(-afSecondary * 40.0) * 0.24) * smoothstep(0.03, 0.14, r) * (1.0 - smoothstep(0.56, 0.82, r)) * iceField;

  float subMask = 1.0;
  float subRim = 0.0;
  if (vTimeA.z > 0.005) {
    float subField = h0 * 0.36 + crystalFacet * 0.24 + (1.0 - r) * 0.44 + (mainFault + subFault) * 0.14;
    float subThreshold = vTimeA.z * 1.12;
    subMask = smoothstep(subThreshold - 0.045, subThreshold + 0.045, subField);
    subRim = exp(-abs(subField - subThreshold) * 38.0) * iceField * (1.0 - smoothstep(0.88, 1.0, vTimeA.z));
    if (subMask < 0.005 && subRim < 0.005 && shockWave < 0.005) discard;
  }

  float outerCrystalRim = smoothstep(0.0, 0.014, edgeMargin) * (1.0 - smoothstep(0.014, 0.052, edgeMargin)) * safeOuter * (0.55 + 0.45 * crystalFacet);

  float rStress = r + (h0 - 0.5) * 0.042 + (fbmLo - 0.5) * 0.038;
  float sr1 = (rStress - 0.22) * 115.0;
  float sr2 = (rStress - 0.41) * 110.0;
  float sr3 = (rStress - 0.59) * 100.0;
  float sRing1 = exp(-(sr1 * sr1)) * smoothstep(0.25, 0.68, crystalFacet);
  float sRing2 = exp(-(sr2 * sr2)) * smoothstep(0.28, 0.72, h0);
  float sRing3 = exp(-(sr3 * sr3)) * smoothstep(0.32, 0.76, crystalFacet);
  float stressRings = clamp(sRing1 * 0.90 + sRing2 * 0.72 + sRing3 * 0.55, 0.0, 1.0) * iceField;

  float arcaneRune = 0.0;
  float runeGemAccent = 0.0;
  if (iceField > 0.005 && r > 0.17 && r < 0.72) {
    vec2 pm = p + (h0 - 0.5) * 0.011;
    float rm = length(pm);
    float am = atan(pm.y, pm.x) + 0.14;
    float aFold = abs(mod(am + 0.5235988, sec6) - 0.5235988);
    vec2 pf = vec2(cos(aFold), sin(aFold)) * rm;
    float aFoldB = abs(mod(am + 1.04719755, sec6) - 0.5235988);
    vec2 pfB = vec2(cos(aFoldB), sin(aFoldB)) * rm;

    float dRo = (rm - 0.560) * 235.0;
    float dRi = (rm - 0.522) * 245.0;
    float dRm = (rm - 0.355) * 250.0;
    float dRc = (rm - 0.220) * 220.0;
    float railOuter = exp(-(dRo * dRo));
    float railInner = exp(-(dRi * dRi)) * 0.85;
    float railMid   = exp(-(dRm * dRm)) * 0.72;
    float railCore  = exp(-(dRc * dRc)) * 0.88;
    float fineTicks = smoothstep(0.55, 0.85, cos(am * 36.0)) * smoothstep(0.522, 0.526, rm) * (1.0 - smoothstep(0.556, 0.560, rm)) * 0.55;
    float majorTicks = smoothstep(0.86, 0.96, cos(am * 12.0)) * smoothstep(0.515, 0.520, rm) * (1.0 - smoothstep(0.565, 0.570, rm)) * 0.90;

    float hexPrimary  = 1.0 - smoothstep(0.0018, 0.0052, segDist2D(pf,  vec2(0.522, 0.0), vec2(0.452065, 0.2610)));
    float starPrimary = 1.0 - smoothstep(0.0018, 0.0052, segDist2D(pf,  vec2(0.522, 0.0), vec2(0.190526, 0.1100)));
    float hexInner    = 1.0 - smoothstep(0.0016, 0.0046, segDist2D(pfB, vec2(0.355, 0.0), vec2(0.307439, 0.1775)));
    float compassAxis  = 1.0 - smoothstep(0.0018, 0.0050, segDist2D(pf, vec2(0.220, 0.0), vec2(0.685, 0.0)));
    float compassBarb1 = 1.0 - smoothstep(0.0016, 0.0046, segDist2D(pf, vec2(0.560, 0.0), vec2(0.635, 0.068)));
    float compassBarb2 = 1.0 - smoothstep(0.0015, 0.0044, segDist2D(pf, vec2(0.620, 0.0), vec2(0.672, 0.044)));
    vec2 dNode = pf - vec2(0.541, 0.0);
    float starNode = 1.0 - smoothstep(0.011, 0.020, abs(dNode.x) * 1.10 + abs(dNode.y) * 1.75);

    float rp = vTimeA.w * iceField;
    arcaneRune = clamp(
      max(max(railOuter, max(railInner, max(railMid, railCore))),
          max(max(hexPrimary * 0.90, max(starPrimary * 0.86, hexInner * 0.72)),
              max(compassAxis * 0.78, max(compassBarb1 * 0.74, max(compassBarb2 * 0.70, starNode)))))
      + fineTicks + majorTicks,
      0.0, 1.0
    ) * rp;
    runeGemAccent = starNode * rp;
  }

  vec3 V = normalize(vLocalView);
  vec2 viewXZ = V.xz / max(0.38, abs(V.y) + 0.38);

  float deepCrack1 = iceField > 0.005 ? texture2D(uGroundTex, (p - viewXZ * 0.052) * 0.95 + vec2(0.58, 0.43)).g : 0.0;
  float deepCrack2 = (iceField > 0.005 && r < 0.72) ? texture2D(uGroundTex, (p - viewXZ * 0.105) * 1.55 + vec2(0.21, 0.77)).g : 0.0;

  // Silky per-pixel bilinear bevel normal (ZERO 2x2 quad specular dots!)
  float hX = texture2D(uGroundTex, vSurfUv + vec2(0.0035, 0.0)).r;
  float hY = texture2D(uGroundTex, vSurfUv + vec2(0.0, 0.0035)).r;
  vec3 N_ice = normalize(vec3((h0 - hX) * 1.45, 1.0, (h0 - hY) * 1.45));
  vec3 L1 = vec3(0.3812, 0.7805, 0.4901);
  vec3 L_bloom = normalize(vec3(-p.x * 2.4, 1.35, -p.y * 2.4));
  float specKey   = pow(max(dot(N_ice, normalize(L1 + V)), 0.0), 34.0) * 0.48 * iceField;
  float specBloom = pow(max(dot(N_ice, normalize(L_bloom + V)), 0.0), 26.0) * exp(-r * 1.65) * 0.42 * iceField;

  float spkSeed = texture2D(uGroundTex, p * 3.1 + 0.5).a;
  float spkPhase = 0.5 + 0.5 * sin(dot(p * 32.0, viewXZ) + uTime * 3.8 + h0 * 18.0);
  float spkP2 = spkPhase * spkPhase;
  float microSparkle = smoothstep(0.74, 0.94, spkSeed) * (spkP2 * spkP2 * spkPhase) * iceField * subMask;

  float pitDepth = exp(-r * r * 11.0);
  vec3 col = mix(uColorDeep * 0.24, uColorDeep * 0.72, clamp(h0 * 0.58 + crystalFacet * 0.26 + (1.0 - pitDepth) * 0.28, 0.0, 1.0));
  col *= (1.0 - faultChasm * 0.62);
  col = mix(col, uColorMid * 0.68, clamp(crystalFacet * 0.42 * (1.0 - pitDepth * 0.55), 0.0, 1.0));
  col += uColorMid * deepCrack1 * 0.58 * iceField;
  col += uColorPrimary * deepCrack2 * 0.40 * exp(-r * 1.35) * iceField;
  col += uColorAccent * smoothstep(0.60, 0.92, h0) * 0.22 * iceField;

  float crackNetwork = clamp(mainFault * 1.15 + subFault * 0.88 + stressRings * 0.82 + gSurf.g * 0.55, 0.0, 1.0);
  float cyanEnergy = clamp(crackNetwork * 0.86 + arcaneRune * 0.96 + outerCrystalRim * 0.85 + freezeFrontFlash * 1.10 + shockWave * 1.02 + subRim * 1.15, 0.0, 1.0);
  col = mix(col, uColorPrimary * 1.12, cyanEnergy);

  float coreFlash = exp(-r * r * 28.0) * vTimeC.y;
  float whiteCore = clamp(
    coreFlash * 0.86 + mainFault * 0.84 + subFault * 0.52 + runeGemAccent * 0.92 +
    arcaneRune * 0.34 + outerCrystalRim * 0.35 + freezeFrontFlash * 0.78 + shockWave * 0.84 +
    specKey + specBloom + microSparkle * 1.35 + subRim * 0.82,
    0.0, 0.94
  );
  col = mix(col, uColorCore, whiteCore);

  // Calibrated single-pass optical bloom skirts around faults, astrolabe, shockwaves & impact pit
  float craterOptical = (faultBloom + shockGlow + outerCrystalRim * 0.34 + coreFlash * 0.48 + subRim * 0.40) * uGlowIntensity;
  col += uColorPrimary * craterOptical * 0.54;
  // Seamless perimeter blend into outer cyan optical halo (ZERO dark outline seam!)
  vec3 starHaloCol = mix(uColorMid, uColorPrimary, 0.76) * 1.20;
  col = mix(starHaloCol, col, smoothstep(0.02, 0.48, iceField * subMask));
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.94) col *= (0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 1.15)) / maxC;

  float bodyCraterAlpha = (iceField * (0.78 + 0.22 * clamp(crackNetwork + arcaneRune + pitDepth, 0.0, 1.0)) * subMask);
  float alpha = clamp(
    max(bodyCraterAlpha, outerStarHalo * subMask) +
    freezeFrontFlash * 0.82 +
    shockWave * 0.88 +
    shockGlow * 0.46 * uGlowIntensity +
    subRim * 0.85,
    0.0, 1.0
  ) * coolFade;
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col * uIntensity, clamp(alpha * 0.94, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
	const SHARED_NOISE_POOL = /* @__PURE__ */ new Map();
	const SHARED_GEO_POOL = /* @__PURE__ */ new Map();
	const _sharedActiveEffects = [];
	const _savedGlowValues = [];
	function acquireNoise(seed) {
		let entry = SHARED_NOISE_POOL.get(seed);
		if (!entry) {
			entry = {
				texture: createFrostNoiseTexture(seed),
				groundTexture: createFrostGroundTexture(seed),
				refCount: 0,
				seed
			};
			SHARED_NOISE_POOL.set(seed, entry);
		}
		entry.refCount++;
		return entry;
	}
	function releaseNoise(entry) {
		if (!entry) return;
		entry.refCount = Math.max(0, entry.refCount - 1);
		if (entry.refCount === 0) {
			entry.texture.dispose();
			entry.groundTexture.dispose();
			SHARED_NOISE_POOL.delete(entry.seed);
		}
	}
	function acquireGeoBundle(seed, quality) {
		const key = `${seed}:${quality}`;
		let entry = SHARED_GEO_POOL.get(key);
		if (!entry) {
			const p = QUALITY_PROFILES[quality];
			entry = {
				key,
				refCount: 0,
				profile: p,
				geos: {
					castFrostSigil: buildFittedDiscGeo(2.2, 12, false),
					dartCrystalAssembly: buildDartCrystalAssemblyGeo(),
					energyAdditiveAssembly: buildEnergyAdditiveAssemblyGeo(seed, p),
					cryoVaporPlumes: createInstancedQuadGeo(p.vaporCount, seed ^ 1157666),
					batchedIceShards: createBatchedInstancedShardGeo(p.chipCount, p.shrapnelCount, seed),
					additiveBillboards: createBatchedAdditiveBillboardsGeo(p.dustCount, seed),
					groundFrostAssembly: buildGroundFrostAssemblyGeo(),
					impactCrystalBloom: buildImpactCrystalBloomGeo(seed)
				}
			};
			SHARED_GEO_POOL.set(key, entry);
		}
		entry.refCount++;
		return entry;
	}
	function releaseGeoBundle(entry) {
		if (!entry) return;
		entry.refCount = Math.max(0, entry.refCount - 1);
		if (entry.refCount === 0) {
			for (const geo of Object.values(entry.geos)) geo.dispose();
			SHARED_GEO_POOL.delete(entry.key);
		}
	}
	function clearFrostcrystalDartCache() {
		for (const entry of SHARED_GEO_POOL.values()) if (entry.refCount === 0) {
			for (const geo of Object.values(entry.geos)) geo.dispose();
			SHARED_GEO_POOL.delete(entry.key);
		}
		for (const entry of SHARED_NOISE_POOL.values()) if (entry.refCount === 0) {
			entry.texture.dispose();
			entry.groundTexture?.dispose();
			SHARED_NOISE_POOL.delete(entry.seed);
		}
	}
	/**
	* Shared single-pass Web-game render helper for 1 to N simultaneous Frostcrystal Dart casts.
	* Zero offscreen FBO passes — optical Level-2 glow renders directly in the host game's main pass!
	*/
	function renderFrostcrystalEffects(renderer, scene, camera, effects, { glowIntensity } = {}) {
		if (!renderer || !scene || !camera) return false;
		const list = Array.isArray(effects) ? effects : effects ? [effects] : [];
		_sharedActiveEffects.length = 0;
		_savedGlowValues.length = 0;
		let maxGlow = 0;
		for (let i = 0; i < list.length; i++) {
			const fx = list[i];
			if (!fx || fx.finished || !fx.group || !fx.group.visible) continue;
			const gVal = glowIntensity !== void 0 ? glowIntensity : fx.settings?.glowIntensity ?? 1;
			if (gVal > maxGlow) maxGlow = gVal;
			_sharedActiveEffects.push(fx);
		}
		if (glowIntensity !== void 0 && _sharedActiveEffects.length > 0) {
			for (let i = 0; i < _sharedActiveEffects.length; i++) {
				const u = _sharedActiveEffects[i]._uGlowIntensity;
				_savedGlowValues[i] = u ? u.value : 1;
				if (u) u.value = glowIntensity;
			}
			try {
				renderer.render(scene, camera);
			} finally {
				for (let i = 0; i < _sharedActiveEffects.length; i++) {
					const u = _sharedActiveEffects[i]._uGlowIntensity;
					if (u) u.value = _savedGlowValues[i];
				}
			}
		} else renderer.render(scene, camera);
		return _sharedActiveEffects.length > 0 && maxGlow > .001;
	}
	function createFrostcrystalDartEffect(specOrOptions, maybeOptions) {
		const isSpec = Boolean(specOrOptions && typeof specOrOptions === "object" && typeof specOrOptions.id === "string");
		const spec = isSpec ? specOrOptions : { id: "ice-shard" };
		const rawOptions = isSpec ? maybeOptions ?? {} : specOrOptions ?? {};
		let settings = normalizeFrostcrystalDartOptions(rawOptions);
		const effectSeed = Math.floor(finiteRange(rawOptions.seed ?? spec?.seed, 1, 2147483647, FROSTCRYSTAL_DART_TIMING.seed));
		const frustumCulled = rawOptions.frustumCulled !== void 0 ? Boolean(rawOptions.frustumCulled) : false;
		const toneMapped = rawOptions.toneMapped !== void 0 ? Boolean(rawOptions.toneMapped) : false;
		let cbLaunch = typeof rawOptions.onLaunch === "function" ? rawOptions.onLaunch : null;
		let cbImpact = typeof rawOptions.onImpact === "function" ? rawOptions.onImpact : null;
		let cbComplete = typeof rawOptions.onComplete === "function" ? rawOptions.onComplete : null;
		let firedLaunch = false;
		let firedImpact = false;
		let firedComplete = false;
		const group = new three.Group();
		group.name = spec.id;
		const root = new three.Group();
		root.name = "FrostcrystalDartRoot";
		group.add(root);
		const dartAnchor = new three.Group();
		dartAnchor.name = "DartFlightAnchor";
		const castAnchor = new three.Group();
		castAnchor.name = "CastForgeAnchor";
		const impactGroundAnchor = new three.Group();
		impactGroundAnchor.name = "ImpactGroundCrystalAnchor";
		const noiseEntry = acquireNoise(effectSeed);
		const initPal = deriveFrostcrystalDartPalette(settings.color, settings.secondaryColor);
		const sharedUniforms = {
			uTime: { value: 0 },
			uFlightProgress: { value: 0 },
			uHeadX: { value: FROSTCRYSTAL_DART_TIMING.startX },
			uFlightY: { value: FROSTCRYSTAL_DART_TIMING.flightY },
			uIntensity: { value: settings.intensity },
			uCrystalSharpness: { value: settings.crystalSharpness },
			uTrailIntensity: { value: settings.trailIntensity },
			uImpactScale: { value: settings.impactScale },
			uDensity: { value: settings.density },
			uGlowIntensity: { value: settings.glowIntensity },
			uDartLayerMask: { value: new three.Vector3(1, 1, 1) },
			uShardLayerMask: { value: new three.Vector2(1, 1) },
			uEnergyMaskA: { value: new three.Vector3(1, 1, 1) },
			uEnergyMaskB: { value: new three.Vector3(1, 1, 1) },
			uBillboardMask: { value: new three.Vector3(1, 1, 1) },
			uGroundMask: { value: new three.Vector2(1, 1) },
			uNoiseTex: { value: noiseEntry.texture },
			uGroundTex: { value: noiseEntry.groundTexture },
			uColorCore: { value: new three.Color(initPal.core) },
			uColorPrimary: { value: new three.Color(initPal.primary) },
			uColorMid: { value: new three.Color(initPal.mid) },
			uColorDeep: { value: new three.Color(initPal.deep) },
			uColorAccent: { value: new three.Color(initPal.accent) }
		};
		let geoEntry = null;
		let disposableMats = [];
		let geoShells = [];
		let dartMesh = null;
		let energyMesh = null;
		let energyShell = null;
		let energyRanges = null;
		let vaporShell = null;
		let shardMesh = null;
		let shardShell = null;
		let billboardMesh = null;
		let billboardShell = null;
		let groundMesh = null;
		let groundShell = null;
		let groundRanges = null;
		let activeProfile = QUALITY_PROFILES[settings.quality];
		const layerRegistry = {};
		const userLayerVisibility = {};
		let allLayersVisible = true;
		const makeMat = (id, vert, frag, { transparent = true, depthWrite = false, blending = three.AdditiveBlending, side = three.DoubleSide } = {}) => {
			const mat = new three.ShaderMaterial({
				vertexShader: vert,
				fragmentShader: frag,
				uniforms: sharedUniforms,
				transparent,
				depthWrite,
				depthTest: true,
				fog: false,
				blending,
				side,
				toneMapped
			});
			mat.customProgramCacheKey = () => `fcd-v3-${id}-${toneMapped ? "tm" : "ntm"}`;
			disposableMats.push(mat);
			return mat;
		};
		const buildForQuality = (quality) => {
			const oldGeo = geoEntry;
			const oldMats = disposableMats;
			const oldShells = geoShells;
			disposableMats = [];
			geoShells = [];
			geoEntry = acquireGeoBundle(effectSeed, quality);
			activeProfile = geoEntry.profile;
			const g = geoEntry.geos;
			energyRanges = g.energyAdditiveAssembly.userData.ranges;
			groundRanges = g.groundFrostAssembly.userData.ranges;
			root.clear();
			castAnchor.clear();
			dartAnchor.clear();
			impactGroundAnchor.clear();
			castAnchor.position.set(FROSTCRYSTAL_DART_TIMING.startX, FROSTCRYSTAL_DART_TIMING.flightY, 0);
			dartAnchor.position.set(FROSTCRYSTAL_DART_TIMING.startX, FROSTCRYSTAL_DART_TIMING.flightY, 0);
			impactGroundAnchor.position.set(FROSTCRYSTAL_DART_TIMING.impactX, 0, 0);
			root.add(castAnchor, dartAnchor, impactGroundAnchor);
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
			addLayer("castFrostSigil", castAnchor, g.castFrostSigil, makeMat("sigil", CAST_SIGIL_VERT, CAST_SIGIL_FRAG, { blending: three.NormalBlending }), 4);
			dartMesh = addLayer("heroCrystalLance", dartAnchor, g.dartCrystalAssembly, makeMat("dartsolid", CRYSTAL_SOLID_VERT, CRYSTAL_SOLID_FRAG, {
				transparent: false,
				depthWrite: true,
				blending: three.NoBlending,
				side: three.FrontSide
			}), 1);
			registerVirtualKey("companionCrystalCluster", dartMesh);
			registerVirtualKey("crystalFletchingWings", dartMesh);
			addLayer("impactCrystalBloom", impactGroundAnchor, g.impactCrystalBloom, makeMat("bloomcrown", IMPACT_BLOOM_VERT, IMPACT_BLOOM_FRAG, {
				transparent: false,
				depthWrite: true,
				blending: three.NoBlending,
				side: three.FrontSide
			}), 2);
			groundShell = createDrawRangeShell(g.groundFrostAssembly);
			geoShells.push(groundShell);
			groundMesh = addLayer("groundRimeWake", root, groundShell, makeMat("groundfrost", GROUND_FROST_VERT, GROUND_FROST_FRAG, { blending: three.NormalBlending }), 3);
			registerVirtualKey("impactGroundFrostSeal", groundMesh);
			vaporShell = createInstancedShell(g.cryoVaporPlumes);
			geoShells.push(vaporShell);
			addLayer("cryoVaporPlumes", root, vaporShell, makeMat("vapor", CRYO_VAPOR_VERT, CRYO_VAPOR_FRAG, { blending: three.NormalBlending }), 5);
			shardShell = createInstancedShell(g.batchedIceShards);
			geoShells.push(shardShell);
			shardMesh = addLayer("trailingIceChips", root, shardShell, makeMat("shards", INSTANCED_SHARD_VERT, INSTANCED_SHARD_FRAG, {
				transparent: true,
				depthWrite: true,
				blending: three.NormalBlending,
				side: three.FrontSide
			}), 2);
			registerVirtualKey("impactIceShrapnel", shardMesh);
			energyShell = createDrawRangeShell(g.energyAdditiveAssembly);
			geoShells.push(energyShell);
			energyMesh = addLayer("chargeConvergenceStreams", root, energyShell, makeMat("energyadd", ENERGY_ADDITIVE_VERT, ENERGY_ADDITIVE_FRAG, { blending: three.AdditiveBlending }), 8);
			registerVirtualKey("launchShockRings", energyMesh);
			registerVirtualKey("machFrostBowCone", energyMesh);
			registerVirtualKey("helicalFrostRibbons", energyMesh);
			registerVirtualKey("impactNeedleRays", energyMesh);
			registerVirtualKey("shatteredFrostArcs", energyMesh);
			billboardShell = createInstancedShell(g.additiveBillboards);
			geoShells.push(billboardShell);
			billboardMesh = addLayer("snowflakeGlitterDust", root, billboardShell, makeMat("billboards", ADDITIVE_BILLBOARD_VERT, ADDITIVE_BILLBOARD_FRAG, { blending: three.AdditiveBlending }), 14);
			registerVirtualKey("impactStarburstCore", billboardMesh);
			for (const s of oldShells) disposeGeoShell(s);
			for (const m of oldMats) m.dispose();
			if (oldGeo) releaseGeoBundle(oldGeo);
		};
		buildForQuality(settings.quality);
		let elapsed = 0;
		let disposed = false;
		let timelineVersion = 0;
		function applySettings() {
			group.scale.setScalar(settings.size);
			sharedUniforms.uIntensity.value = settings.intensity;
			sharedUniforms.uCrystalSharpness.value = settings.crystalSharpness;
			sharedUniforms.uTrailIntensity.value = settings.trailIntensity;
			sharedUniforms.uImpactScale.value = settings.impactScale;
			sharedUniforms.uDensity.value = settings.density;
			sharedUniforms.uGlowIntensity.value = settings.glowIntensity;
			const pal = deriveFrostcrystalDartPalette(settings.color, settings.secondaryColor);
			sharedUniforms.uColorCore.value.set(pal.core);
			sharedUniforms.uColorPrimary.value.set(pal.primary);
			sharedUniforms.uColorMid.value.set(pal.mid);
			sharedUniforms.uColorDeep.value.set(pal.deep);
			sharedUniforms.uColorAccent.value.set(pal.accent);
		}
		function setLayerVis(key, timeActive) {
			const mesh = layerRegistry[key];
			if (mesh) mesh.visible = Boolean(timeActive && userLayerVisibility[key]);
		}
		function refreshAllLayersVisible() {
			for (const k of Object.keys(userLayerVisibility)) if (!userLayerVisibility[k]) {
				allLayersVisible = false;
				return;
			}
			allLayersVisible = true;
		}
		function syncTimeline() {
			const { duration, launchTime, impactTime, sublimationStart, activeCutoff, flightY } = FROSTCRYSTAL_DART_TIMING;
			elapsed = Math.max(0, Math.min(duration, elapsed));
			const t = elapsed;
			const flightProg = evalFlightProgress(t);
			const headX = evalDartHeadX(t);
			sharedUniforms.uTime.value = t;
			sharedUniforms.uFlightProgress.value = flightProg;
			sharedUniforms.uHeadX.value = headX;
			const arcLift = Math.sin(flightProg * Math.PI) * .16;
			dartAnchor.position.set(headX, flightY + arcLift, 0);
			sharedUniforms.uFlightY.value = flightY + arcLift;
			const finished = disposed || t >= duration;
			effect.elapsed = t;
			effect.finished = finished;
			effect.phase = finished ? "finished" : t < launchTime ? "starting" : t < sublimationStart ? "active" : "ending";
			const active = !disposed && !finished && t > 5e-4 && t < activeCutoff;
			group.visible = active;
			if (active) {
				const p = activeProfile;
				const dens = settings.density;
				setLayerVis("castFrostSigil", t <= 1.47);
				const showLance = t >= .1 && t <= 2.16 && userLayerVisibility.heroCrystalLance;
				const showComp = t >= .15 && t <= 2.16 && userLayerVisibility.companionCrystalCluster;
				const showWings = t >= .2 && t <= 2.16 && userLayerVisibility.crystalFletchingWings;
				sharedUniforms.uDartLayerMask.value.set(showLance ? 1 : 0, showComp ? 1 : 0, showWings ? 1 : 0);
				if (dartMesh) dartMesh.visible = Boolean(showLance || showComp || showWings);
				setLayerVis("impactCrystalBloom", t >= 2.146 && t <= 4.38);
				const showWake = t >= .1 && t <= 3.85 && (t <= 1.25 || settings.trailIntensity > .01) && userLayerVisibility.groundRimeWake;
				const showSeal = t >= 2.15 && t <= 4.72 && userLayerVisibility.impactGroundFrostSeal;
				sharedUniforms.uGroundMask.value.set(showWake ? 1 : 0, showSeal ? 1 : 0);
				if (groundMesh && groundShell && groundRanges) {
					if (!showWake && !showSeal) groundMesh.visible = false;
					else {
						groundMesh.visible = true;
						if (showWake && !showSeal) groundShell.setDrawRange(groundRanges[0].start, groundRanges[0].count);
						else if (!showWake && showSeal) groundShell.setDrawRange(groundRanges[1].start, groundRanges[1].count);
						else groundShell.setDrawRange(groundRanges[0].start, groundRanges[0].count + groundRanges[1].count);
					}
				}
				const showVapor = t >= .86 && t <= 4.35 && userLayerVisibility.cryoVaporPlumes;
				setLayerVis("cryoVaporPlumes", showVapor);
				if (showVapor && vaporShell) {
					const densCap = Math.min(p.vaporCount, Math.ceil(p.vaporCount * dens) + 1);
					if (t < 2.16) {
						const flightFrac = Math.min(1, Math.max(0, (t - .86) / 1.26) + .03);
						vaporShell.instanceCount = Math.min(densCap, Math.ceil(p.vaporCount * .6 * flightFrac) + 1);
					} else vaporShell.instanceCount = densCap;
				}
				const showChips = t >= .86 && t <= 3.78 && userLayerVisibility.trailingIceChips;
				const showShrap = t >= 2.168 && t <= 4.48 && userLayerVisibility.impactIceShrapnel;
				sharedUniforms.uShardLayerMask.value.set(showChips ? 1 : 0, showShrap ? 1 : 0);
				if (shardMesh) {
					shardMesh.visible = Boolean(showChips || showShrap);
					if (shardMesh.visible && shardShell) {
						if (!showShrap) {
							const chipFrac = Math.min(dens, Math.max(0, (t - .86) / 1.27) + .03);
							shardShell.instanceCount = Math.min(p.chipCount, Math.ceil(p.chipCount * chipFrac) + 1);
						} else shardShell.instanceCount = p.chipCount + Math.min(p.shrapnelCount, Math.ceil(p.shrapnelCount * dens) + 1);
					}
				}
				const e0 = t >= .01 && t <= .86 && userLayerVisibility.chargeConvergenceStreams;
				const e1 = t >= .83 && t <= 1.4 && userLayerVisibility.launchShockRings;
				const e2 = t >= .78 && t <= 2.16 && userLayerVisibility.machFrostBowCone;
				const e3 = t >= .84 && t <= 2.96 && settings.trailIntensity > .01 && userLayerVisibility.helicalFrostRibbons;
				const e4 = t >= 2.15 && t <= 2.52 && userLayerVisibility.impactNeedleRays;
				const e5 = t >= 2.152 && t <= 3.1 && userLayerVisibility.shatteredFrostArcs;
				sharedUniforms.uEnergyMaskA.value.set(e0 ? 1 : 0, e1 ? 1 : 0, e2 ? 1 : 0);
				sharedUniforms.uEnergyMaskB.value.set(e3 ? 1 : 0, e4 ? 1 : 0, e5 ? 1 : 0);
				if (energyMesh && energyShell && energyRanges) {
					let firstIdx = -1;
					let lastIdx = -1;
					if (e0) {
						firstIdx = 0;
						lastIdx = 0;
					}
					if (e1) {
						if (firstIdx < 0) firstIdx = 1;
						lastIdx = 1;
					}
					if (e2) {
						if (firstIdx < 0) firstIdx = 2;
						lastIdx = 2;
					}
					if (e3) {
						if (firstIdx < 0) firstIdx = 3;
						lastIdx = 3;
					}
					if (e4) {
						if (firstIdx < 0) firstIdx = 4;
						lastIdx = 4;
					}
					if (e5) {
						if (firstIdx < 0) firstIdx = 5;
						lastIdx = 5;
					}
					if (firstIdx < 0) energyMesh.visible = false;
					else {
						energyMesh.visible = true;
						const rStart = energyRanges[firstIdx].start;
						const rEnd = energyRanges[lastIdx].start + energyRanges[lastIdx].count;
						energyShell.setDrawRange(rStart, rEnd - rStart);
					}
				}
				const showDust = t >= .06 && t <= 4.74 && userLayerVisibility.snowflakeGlitterDust;
				const showStar = t >= 2.15 && t <= 2.57 && userLayerVisibility.impactStarburstCore;
				const showAura = allLayersVisible && settings.glowIntensity > .001 && t >= .02 && t <= 4.68;
				sharedUniforms.uBillboardMask.value.set(showDust ? 1 : 0, showStar ? 1 : 0, showAura ? 1 : 0);
				if (billboardMesh && billboardShell) {
					billboardMesh.visible = Boolean(showDust || showStar || showAura);
					if (billboardMesh.visible) {
						if (!showDust) billboardShell.instanceCount = showStar ? DUST_INSTANCE_OFFSET : AURA_SPRITE_COUNT;
						else {
							const densCap = Math.min(p.dustCount, Math.ceil(p.dustCount * dens) + 1);
							let activeDust = densCap;
							if (t < .86) activeDust = Math.min(densCap, Math.ceil(p.dustCount * .22) + 1);
							else if (t < 2.16) {
								const fl = Math.min(1, (t - .86) / 1.27 + .03);
								activeDust = Math.min(densCap, Math.ceil(p.dustCount * (.22 + .38 * fl)) + 1);
							} else {
								const im = Math.min(1, (t - 2.16) / .95 + .03);
								activeDust = Math.min(densCap, Math.ceil(p.dustCount * (.6 + .4 * im)) + 1);
							}
							billboardShell.instanceCount = DUST_INSTANCE_OFFSET + activeDust;
						}
					}
				}
			}
		}
		function getActiveLocalBounds(outMin, outMax) {
			const t = elapsed;
			const imp = Math.max(1, settings.impactScale);
			if (t < .85) {
				outMin.set(-6.4, -.2, -2.6);
				outMax.set(-1.8, 4.3, 2.6);
			} else if (t < 2.145) {
				const hx = sharedUniforms.uHeadX.value;
				outMin.set(Math.max(-6.4, hx - 8.5), -.2, -2.8);
				outMax.set(Math.min(5.5, hx + 2.2), 4.3, 2.8);
			} else if (t < 3.85) {
				outMin.set(-5.6, -.2, -5.8 * imp);
				outMax.set(3.6 + 6 * imp, 4.8 * imp + 1.8, 5.8 * imp);
			} else {
				outMin.set(3.6 - 5.8 * imp, -.2, -5.8 * imp);
				outMax.set(3.6 + 5.8 * imp, 4.6 * imp + 1.6, 5.8 * imp);
			}
		}
		const effect = {
			group,
			layers: layerRegistry,
			duration: FROSTCRYSTAL_DART_TIMING.duration,
			lifecycle: {
				start: FROSTCRYSTAL_DART_TIMING.launchTime,
				end: Number((FROSTCRYSTAL_DART_TIMING.duration - FROSTCRYSTAL_DART_TIMING.sublimationStart).toFixed(4))
			},
			settings,
			elapsed: 0,
			phase: "starting",
			finished: false,
			_uGlowIntensity: sharedUniforms.uGlowIntensity,
			getActiveLocalBounds,
			/**
			* Aims the cast seamlessly in 3D Web-game world space from `origin` to `target`.
			* Keeps ground frost decals flat on `groundY` while rotating the full 3D trajectory & parallax!
			*/
			aim(origin, target, { scaleToDistance = true, groundY } = {}) {
				if (disposed || !origin || !target) return effect;
				const ox = origin.x ?? origin[0] ?? 0;
				const oy = origin.y ?? origin[1] ?? 0;
				const oz = origin.z ?? origin[2] ?? 0;
				const tx = target.x ?? target[0] ?? 0;
				const ty = target.y ?? target[1] ?? 0;
				const tz = target.z ?? target[2] ?? 0;
				const gy = groundY !== void 0 ? groundY : Math.min(oy, ty);
				const dx = tx - ox;
				const dz = tz - oz;
				const distXZ = Math.hypot(dx, dz);
				const span = FROSTCRYSTAL_DART_TIMING.impactX - FROSTCRYSTAL_DART_TIMING.startX;
				const yaw = distXZ > 1e-4 ? Math.atan2(-dz, dx) : 0;
				const s = scaleToDistance && distXZ > 1e-4 ? Math.max(.25, Math.min(4, distXZ / span)) : settings.size;
				const startOffset = FROSTCRYSTAL_DART_TIMING.startX * s;
				group.position.set(ox - Math.cos(yaw) * startOffset, gy, oz + Math.sin(yaw) * startOffset);
				group.rotation.set(0, yaw, 0);
				group.scale.setScalar(s);
				group.updateMatrixWorld(true);
				return effect;
			},
			/**
			* Zero-allocation pool reuse for rapid Web-game combat casting!
			*/
			recycle(nextOptions = null) {
				if (disposed) return effect;
				timelineVersion++;
				elapsed = 0;
				firedLaunch = false;
				firedImpact = false;
				firedComplete = false;
				if (nextOptions && typeof nextOptions === "object") {
					if ("onLaunch" in nextOptions) cbLaunch = typeof nextOptions.onLaunch === "function" ? nextOptions.onLaunch : null;
					if ("onImpact" in nextOptions) cbImpact = typeof nextOptions.onImpact === "function" ? nextOptions.onImpact : null;
					if ("onComplete" in nextOptions) cbComplete = typeof nextOptions.onComplete === "function" ? nextOptions.onComplete : null;
					const mappedNext = {
						...nextOptions,
						...!("color" in nextOptions) && "colorPrimary" in nextOptions ? { color: nextOptions.colorPrimary } : {},
						...!("secondaryColor" in nextOptions) && "colorAccent" in nextOptions ? { secondaryColor: nextOptions.colorAccent } : {}
					};
					const merged = normalizeFrostcrystalDartOptions({
						...settings,
						...mappedNext
					});
					const qualityChanged = merged.quality !== settings.quality;
					settings = merged;
					effect.settings = settings;
					if (qualityChanged) buildForQuality(settings.quality);
					applySettings();
				}
				syncTimeline();
				return effect;
			},
			update(dt) {
				if (disposed || !(dt > 0) || !Number.isFinite(dt)) return;
				timelineVersion++;
				const prevT = elapsed;
				elapsed = Math.min(FROSTCRYSTAL_DART_TIMING.duration, elapsed + dt * settings.speed);
				syncTimeline();
				if (cbLaunch && !firedLaunch && prevT < FROSTCRYSTAL_DART_TIMING.launchTime && elapsed >= FROSTCRYSTAL_DART_TIMING.launchTime) {
					firedLaunch = true;
					cbLaunch(effect);
				}
				if (cbImpact && !firedImpact && prevT < FROSTCRYSTAL_DART_TIMING.impactTime && elapsed >= FROSTCRYSTAL_DART_TIMING.impactTime) {
					firedImpact = true;
					cbImpact(effect);
				}
				if (cbComplete && !firedComplete && elapsed >= FROSTCRYSTAL_DART_TIMING.duration) {
					firedComplete = true;
					cbComplete(effect);
				}
			},
			seek(seconds) {
				if (disposed || !Number.isFinite(seconds)) return;
				timelineVersion++;
				elapsed = Math.max(0, Math.min(FROSTCRYSTAL_DART_TIMING.duration, seconds));
				firedLaunch = elapsed >= FROSTCRYSTAL_DART_TIMING.launchTime;
				firedImpact = elapsed >= FROSTCRYSTAL_DART_TIMING.impactTime;
				firedComplete = elapsed >= FROSTCRYSTAL_DART_TIMING.duration;
				syncTimeline();
			},
			reset() {
				if (disposed) return;
				timelineVersion++;
				elapsed = 0;
				firedLaunch = false;
				firedImpact = false;
				firedComplete = false;
				syncTimeline();
			},
			setLayerVisible(key, visible) {
				if (key === null) {
					for (const k of Object.keys(layerRegistry)) userLayerVisibility[k] = true;
					allLayersVisible = true;
				} else if (key in layerRegistry) {
					userLayerVisibility[key] = Boolean(visible);
					refreshAllLayersVisible();
				}
				syncTimeline();
			},
			setOptions(next = {}) {
				if (disposed) return;
				timelineVersion++;
				if ("onLaunch" in next) cbLaunch = typeof next.onLaunch === "function" ? next.onLaunch : null;
				if ("onImpact" in next) cbImpact = typeof next.onImpact === "function" ? next.onImpact : null;
				if ("onComplete" in next) cbComplete = typeof next.onComplete === "function" ? next.onComplete : null;
				const mappedNext = {
					...next,
					...!("color" in next) && "colorPrimary" in next ? { color: next.colorPrimary } : {},
					...!("secondaryColor" in next) && "colorAccent" in next ? { secondaryColor: next.colorAccent } : {}
				};
				const merged = normalizeFrostcrystalDartOptions({
					...settings,
					...mappedNext
				});
				const qualityChanged = merged.quality !== settings.quality;
				settings = merged;
				effect.settings = settings;
				if (qualityChanged) buildForQuality(settings.quality);
				applySettings();
				syncTimeline();
			},
			async prewarm(renderer, camera, scene) {
				if (disposed || !renderer || !camera) return false;
				const startVer = timelineVersion;
				const prevElapsed = elapsed;
				const prevVis = group.visible;
				let tempScene = null, prevParent = null;
				try {
					elapsed = 2.25;
					syncTimeline();
					sharedUniforms.uDartLayerMask.value.set(1, 1, 1);
					sharedUniforms.uShardLayerMask.value.set(1, 1);
					sharedUniforms.uEnergyMaskA.value.set(1, 1, 1);
					sharedUniforms.uEnergyMaskB.value.set(1, 1, 1);
					sharedUniforms.uBillboardMask.value.set(1, 1, 1);
					sharedUniforms.uGroundMask.value.set(1, 1);
					if (energyShell) energyShell.setDrawRange(0, Infinity);
					if (groundShell) groundShell.setDrawRange(0, Infinity);
					if (billboardShell) billboardShell.instanceCount = DUST_INSTANCE_OFFSET + activeProfile.dustCount;
					for (const m of Object.values(layerRegistry)) m.visible = true;
					group.visible = true;
					const targetScene = scene || (() => {
						tempScene = new three.Scene();
						prevParent = group.parent;
						tempScene.add(group);
						return tempScene;
					})();
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
					else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
					return true;
				} finally {
					if (tempScene && prevParent) prevParent.add(group);
					else if (tempScene) tempScene.remove(group);
					if (!disposed) {
						if (timelineVersion === startVer) {
							elapsed = prevElapsed;
							syncTimeline();
							group.visible = prevVis;
						} else syncTimeline();
					}
				}
			},
			dispose({ releaseCache = false } = {}) {
				if (disposed) return;
				disposed = true;
				elapsed = FROSTCRYSTAL_DART_TIMING.duration;
				effect.elapsed = elapsed;
				effect.finished = true;
				effect.phase = "finished";
				group.visible = false;
				group.removeFromParent();
				for (const s of geoShells) disposeGeoShell(s);
				geoShells = [];
				for (const m of disposableMats) m.dispose();
				disposableMats = [];
				if (geoEntry) releaseGeoBundle(geoEntry);
				releaseNoise(noiseEntry);
				if (releaseCache) clearFrostcrystalDartCache();
				root.clear();
				group.clear();
			}
		};
		applySettings();
		syncTimeline();
		return effect;
	}

//#endregion
exports.FROSTCRYSTAL_DART_DEFAULTS = FROSTCRYSTAL_DART_DEFAULTS;
exports.FROSTCRYSTAL_DART_DURATION = FROSTCRYSTAL_DART_DURATION;
exports.FROSTCRYSTAL_DART_TIMING = FROSTCRYSTAL_DART_TIMING;
exports.clearFrostcrystalDartCache = clearFrostcrystalDartCache;
exports.createFrostcrystalDartEffect = createFrostcrystalDartEffect;
exports.deriveFrostcrystalDartPalette = deriveFrostcrystalDartPalette;
exports.evalDartHeadX = evalDartHeadX;
exports.evalFlightProgress = evalFlightProgress;
exports.normalizeFrostcrystalDartOptions = normalizeFrostcrystalDartOptions;
exports.renderFrostcrystalEffects = renderFrostcrystalEffects;
return exports;
}
