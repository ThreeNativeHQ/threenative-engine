// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/rainbowArrow.js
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

//#region src/effects/rainbow-arrow-runtime.js
/**
	* Rainbow Arrow ("七彩箭") — Cinema-Grade 360° 3D Game VFX Runtime (v12 — Web-Game Ultra-Optimized Edition)
	* Self-contained Three.js ES module (zero external textures, 100% GPU-driven animation, zero DOM/composer coupling).
	*
	* === QUICK GAME INTEGRATION EXAMPLE ===
	*   import { createRainbowArrowEffect, warmupRainbowArrowEffect } from './rainbow-arrow-runtime.js';
	*
	*   // Optional (recommended during level load for zero first-shot stutter):
	*   warmupRainbowArrowEffect(renderer, camera);
	*
	*   const arrow = createRainbowArrowEffect({
	*     mode: 'game',       // Event-driven combat projectile (stays in flight until hit() or stop())
	*     quality: 'ultra',   // 'ultra' (default full density) | 'high' | 'medium'
	*     size: 1.0,
	*     onImpact: () => { console.log('Hit!'); }, // optional game sound or camera impulse hook
	*   });
	*   scene.add(arrow.group);
	*   arrow.fire({ origin: playerHandPos, direction: aimDir, speed: 32, skipDraw: false });
	*
	*   // Inside your game loop:
	*   arrow.update(dt);
	*   const tipPos = arrow.getTipWorldPosition(); // Exact crystal tip coordinate for raycast/collision!
	*   if (didHitEnemy) arrow.hit(hitPoint, hitSurfaceNormal); // Instant 2.06s Heavyweight Supernova Detonation!
	*   if (arrow.finished) arrow.dispose();
	*
	* 3-Stage 1000x Overdrive Archery Choreography (7.36s default showcase; supports continuous:true infinite flight & mode:'game'):
	* - Act I   (0.00s–1.72s) 「超載拉弓・萬能匯聚・音爆狂射」:
	*     Giant sculpted 3D crystal recurve bow pulls a massive 3.80u draw stroke while 180 radial-inward rainbow plasma
	*     suction needles (Layer 32), 7 inward energy-river comets & 3 arcane sight rings pour raging energy straight into
	*     the nocked arrowhead -> 60ms whip-snap launch detonating a needle-striated forward Mach launch spear & razor
	*     muzzle shock-crescents (Layer 33) at bowAnchor!
	* - Act II  (1.72s–5.02s) 「超音速狂暴飛行循環」:
	*     Exaggerated Mach-10 overdrive flight loop (19 active draw calls): wide whipping painterly rainbow ribbons with
	*     blazing plasma surge crests, fierce twin Mach bow-shock slipstream chevrons, 7 swept conical sonic-boom collars,
	*     120 blazing wind-lances, velocity-streaked meteor stardust & vivid billowing aurora curtains.
	* - Act III (5.02s–7.36s / instant 2.06s on game hit()) 「回拉蓄勁・重磅兩秒穿體超新星・破鏡懸停・重力晶雨收尾」:
	*     80ms deep coil (-0.95u) -> 120ms supersonic whip-strike (+2.75u) -> instantaneous 30–60ms detonation slamming into
	*     a heavy 2.06s momentum aftermath: 3 cascading through-target swept Mach shock-collars (Layer 34, 1.48s) + 4-shell
	*     railgun exit wake (Layer 29, 1.04s) + suspended shattered space-mirror glass (Layer 30, 1.22s) + smoldering star
	*     core (Layer 26, 1.44s) + heavy gravity-arced tumbling 3D diamond crystal rain & starlight ash settling cleanly by 2.06s!
	*
	* Key Engineering Guarantees:
	* - 34 genuinely distinct GPU VFX layers (14 in Draw, 19 in Flight Loop, 22 in Supernova Climax -> <=24k tris, 144 FPS!)
	* - Real event-driven game entrypoints: fire(), setDirection(dir, speed), setEndpoints(from, to, speed), hit(pos, normal),
	*   stop(), getTipOffset(), getTipWorldPosition(), update(dt), seek(t), setContinuous(), reset(), dispose().
	* - Zero unindexed IcosahedronGeometry (all solids are custom welded indexed outward-CCW manifolds)
	* - Zero raw GLSL pow() (100% safePow() NaN-proof), zero Impact Frames, zero screen whiteout, dual dark & light clarity.
	*/
	const RAINBOW_ARROW = Object.freeze({
		duration: 7.36,
		start: 1.24,
		end: 2.14,
		launchTime: 1.24,
		impactTime: 5.22,
		color: "#ff1a8c",
		seed: 4219
	});
	const RAINBOW_ARROW_DURATION = RAINBOW_ARROW.duration;
	const RAINBOW_ARROW_TIP_LOCAL_X = 4.56;
	const RAINBOW_ARROW_MAX_PARTICLES = 900;
	function rainbowArrowTipOffset(size = 1) {
		return RAINBOW_ARROW_TIP_LOCAL_X * (Number.isFinite(size) ? size : 1);
	}
	const RAINBOW_ARROW_DEFAULTS = Object.freeze({
		size: 1,
		speed: 1,
		glowIntensity: 1,
		waveSpeed: 1,
		waveAmp: 1,
		tailSpread: 1,
		intensity: 1.05,
		starIntensity: 1.15,
		saturation: 1.15,
		density: 1,
		colorCore: "#f6fcff",
		colorMagenta: "#ff1a8c",
		colorGold: "#ffe429",
		colorEmerald: "#00f296",
		colorCyan: "#00d8ff",
		colorViolet: "#7b2cff",
		quality: "ultra"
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
	function normalizeRainbowArrowOptions(options = {}, fallback = RAINBOW_ARROW_DEFAULTS) {
		const src = options && typeof options === "object" ? options : {};
		const fb = fallback || RAINBOW_ARROW_DEFAULTS;
		const qRaw = src.quality !== void 0 ? src.quality : fb.quality;
		const quality = qRaw === "medium" || qRaw === "high" ? qRaw : "ultra";
		return {
			size: finiteRange(src.size, .25, 2, fb.size),
			speed: finiteRange(src.speed, .25, 2, fb.speed),
			glowIntensity: finiteRange(src.glowIntensity, 0, 2.2, fb.glowIntensity),
			waveSpeed: finiteRange(src.waveSpeed, .25, 2.5, fb.waveSpeed),
			waveAmp: finiteRange(src.waveAmp, .2, 2, fb.waveAmp),
			tailSpread: finiteRange(src.tailSpread, .5, 1.8, fb.tailSpread),
			intensity: finiteRange(src.intensity, .45, 1.85, fb.intensity),
			starIntensity: finiteRange(src.starIntensity, 0, 2, fb.starIntensity),
			saturation: finiteRange(src.saturation, .5, 1.6, fb.saturation),
			density: finiteRange(src.density, .125, 1, fb.density),
			colorCore: hexColor(src.colorCore, fb.colorCore),
			colorMagenta: hexColor(src.colorMagenta, fb.colorMagenta),
			colorGold: hexColor(src.colorGold, fb.colorGold),
			colorEmerald: hexColor(src.colorEmerald, fb.colorEmerald),
			colorCyan: hexColor(src.colorCyan, fb.colorCyan),
			colorViolet: hexColor(src.colorViolet, fb.colorViolet),
			quality
		};
	}
	function createRng(seed) {
		let s = seed >>> 0 || 1;
		return () => {
			s = s + 1831565813 >>> 0;
			let t = Math.imul(s ^ s >>> 15, 1 | s);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function clamp01(x) {
		return x < 0 ? 0 : x > 1 ? 1 : x;
	}
	function smoothstep(e0, e1, x) {
		const t = clamp01((x - e0) / (e1 - e0));
		return t * t * (3 - 2 * t);
	}
	function smootherstep(e0, e1, x) {
		const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
		return t * t * t * (t * (t * 6 - 15) + 10);
	}
	function smoothGlideC2(e0, e1, x) {
		const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
		const e = .22;
		const norm = .78;
		if (t <= 0) return 0;
		if (t >= 1) return 1;
		if (t < e) {
			const u = t / e;
			return e * (u * u * u - .5 * u * u * u * u) / norm;
		}
		if (t > .78) {
			const r = (1 - t) / e;
			return 1 - e * (r * r * r - .5 * r * r * r * r) / norm;
		}
		return (t - .5 * e) / norm;
	}
	function smoothIntegratedDrift(startT, rampDur, t) {
		const x = Math.max(0, t - startT);
		if (x <= 0) return 0;
		if (x >= rampDur) return .5 * rampDur + (x - rampDur);
		const u = x / rampDur;
		return rampDur * (u * u * u - .5 * u * u * u * u);
	}
	function _periodicLatticeHash(ix, iy, period, seed) {
		const x = (ix % period + period) % period;
		const y = (iy % period + period) % period;
		let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041) | 0;
		h = Math.imul(h ^ h >>> 13, 1274126177);
		return ((h ^ h >>> 16) >>> 0) / 4294967296;
	}
	function _periodicValueNoise(x, y, period, seed) {
		const ix = Math.floor(x);
		const iy = Math.floor(y);
		const fx = x - ix;
		const fy = y - iy;
		const ux = fx * fx * (3 - 2 * fx);
		const uy = fy * fy * (3 - 2 * fy);
		const a = _periodicLatticeHash(ix, iy, period, seed);
		const b = _periodicLatticeHash(ix + 1, iy, period, seed);
		const c = _periodicLatticeHash(ix, iy + 1, period, seed);
		const d = _periodicLatticeHash(ix + 1, iy + 1, period, seed);
		return a + (b - a) * ux + (c + (d - c) * ux - (a + (b - a) * ux)) * uy;
	}
	let _sharedNoiseEntry = null;
	function _acquireNoiseTex() {
		if (!_sharedNoiseEntry) {
			const N = 256;
			const data = new Uint8Array(N * N * 4);
			for (let iy = 0; iy < N; iy++) {
				const v = (iy + .5) / N;
				for (let ix = 0; ix < N; ix++) {
					const u = (ix + .5) / N;
					const vn = _periodicValueNoise(u * 32, v * 32, 32, 17);
					const o0 = _periodicValueNoise(u * 16, v * 16, 16, 101);
					const o1 = _periodicValueNoise(u * 24 + v * 24, -u * 24 + v * 24, 24, 211);
					const o2 = _periodicValueNoise(u * 64, v * 64, 64, 307);
					const o3 = _periodicValueNoise(u * 88 + v * 88, -u * 88 + v * 88, 88, 409);
					const fbmVal = .5 * o0 + .25 * o1 + .125 * o2 + .0625 * o3;
					const idx = (iy * N + ix) * 4;
					data[idx + 0] = Math.round(clamp01(vn) * 255);
					data[idx + 1] = Math.round(clamp01(fbmVal) * 255);
					data[idx + 2] = 0;
					data[idx + 3] = 255;
				}
			}
			const tex = new three.DataTexture(data, N, N, three.RGBAFormat);
			tex.colorSpace = three.NoColorSpace;
			tex.wrapS = three.RepeatWrapping;
			tex.wrapT = three.RepeatWrapping;
			tex.minFilter = three.LinearFilter;
			tex.magFilter = three.LinearFilter;
			tex.generateMipmaps = false;
			tex.flipY = false;
			tex.needsUpdate = true;
			_sharedNoiseEntry = {
				tex,
				refCount: 0
			};
		}
		_sharedNoiseEntry.refCount++;
		return _sharedNoiseEntry.tex;
	}
	function _releaseNoiseTex() {
		if (!_sharedNoiseEntry) return;
		_sharedNoiseEntry.refCount--;
		if (_sharedNoiseEntry.refCount <= 0) {
			_sharedNoiseEntry.tex.dispose();
			_sharedNoiseEntry = null;
		}
	}
	function _hash11(p) {
		let x = p * .1031 % 1;
		if (x < 0) x += 1;
		x *= x + 33.33;
		x *= x + x;
		const f = x % 1;
		return f < 0 ? f + 1 : f;
	}
	let _sharedFractureEntry = null;
	function _acquireFractureTex() {
		if (!_sharedFractureEntry) {
			const S = 384;
			const W = S * 3;
			const data = new Uint8Array(W * S * 4);
			const TWO_PI = Math.PI * 2;
			const pxW = .0052;
			const bakeP = .22;
			const invS = 1 / S;
			const splatPixel = (xOff, ix, iy, cVal, iVal, wVal, hue) => {
				if (ix < 0 || ix >= S || iy < 0 || iy >= S) return;
				const idx = (iy * W + xOff + ix) * 4;
				const cB = Math.round(clamp01(cVal) * 255);
				const iB = Math.round(clamp01(iVal) * 255);
				const wB = Math.round(clamp01(wVal) * 255);
				if (cB > data[idx + 0]) data[idx + 0] = cB;
				if (iB > data[idx + 1]) {
					data[idx + 1] = iB;
					const hNorm = (hue % 1 + 1) % 1;
					data[idx + 3] = Math.round(hNorm * 255);
				}
				if (wB > data[idx + 2]) {
					data[idx + 2] = wB;
					if (data[idx + 1] === 0) {
						const hNorm = (hue % 1 + 1) % 1;
						data[idx + 3] = Math.round(hNorm * 255);
					}
				}
			};
			const toPx = (q) => (q * .5 + .5) * S - .5;
			const visitStamp = new Int32Array(S * S);
			let curStamp = 0;
			for (let pId = 0; pId < 3; pId++) {
				const xOff = pId * S;
				const rays = [];
				for (let fk = 0; fk < 15; fk++) {
					const baseAng = fk / 15 * TWO_PI + (_hash11(fk * 5.7 + pId * 13.1) - .5) * .32 + pId * .48;
					const dx = Math.cos(baseAng), dy = Math.sin(baseAng);
					const reach = .58 + _hash11(fk * 9.3 + pId * 17.7) * .4;
					rays.push({
						fk,
						baseAng,
						dx,
						dy,
						px: -dy,
						py: dx,
						reach
					});
				}
				for (let fk = 0; fk < 15; fk++) {
					curStamp++;
					const ray = rays[fk];
					const steps = Math.ceil(ray.reach * S * .55);
					const stepLen = (ray.reach - .02) / Math.max(1, steps);
					for (let s = 0; s <= steps; s++) {
						const along = .02 + s * stepLen;
						const tipTaper0 = 1 - smoothstep(ray.reach * .4, ray.reach, along);
						if (tipTaper0 <= .01) continue;
						const zig0 = (_periodicValueNoise(along * 8.2 + fk * 3.1, pId * 4.7 + fk * 1.7, 32, 17) - .5) * .14 * smoothstep(.04, .4, along);
						const wRay0 = (.013 + (.0022 - .013) * smoothstep(.04, .86, along)) * tipTaper0;
						const radPx = Math.ceil((wRay0 * 1.85 + pxW * 1.45) * S * .5) + 2;
						const cx = ray.dx * along + ray.px * zig0;
						const cy = ray.dy * along + ray.py * zig0;
						const pxC = Math.round(toPx(cx));
						const pyC = Math.round(toPx(cy));
						for (let oy = -radPx; oy <= radPx; oy++) {
							const iy = pyC + oy;
							if (iy < 0 || iy >= S) continue;
							const rowS = iy * S;
							const qy = ((iy + .5) * invS - .5) * 2;
							for (let ox = -radPx; ox <= radPx; ox++) {
								const ix = pxC + ox;
								if (ix < 0 || ix >= S) continue;
								if (visitStamp[rowS + ix] === curStamp) continue;
								visitStamp[rowS + ix] = curStamp;
								const qx = ((ix + .5) * invS - .5) * 2;
								if (qx * qx + qy * qy > 1) continue;
								const pAlong = qx * ray.dx + qy * ray.dy;
								if (pAlong <= .02 || pAlong >= ray.reach) continue;
								const tipTaper = 1 - smoothstep(ray.reach * .4, ray.reach, pAlong);
								if (tipTaper <= .01) continue;
								const zig = (_periodicValueNoise(pAlong * 8.2 + fk * 3.1, pId * 4.7 + fk * 1.7, 32, 17) - .5) * .14 * smoothstep(.04, .4, pAlong);
								const dRay = Math.abs(qx * ray.px + qy * ray.py - zig);
								const wRay = (.013 + (.0022 - .013) * smoothstep(.04, .86, pAlong)) * tipTaper;
								if (dRay < wRay * 1.85 + pxW * 1.45) splatPixel(xOff, ix, iy, 1 - smoothstep(wRay * .42, wRay * .42 + pxW, dRay), 1 - smoothstep(wRay * 1.85, wRay * 1.85 + pxW * 1.4, dRay), 0, fk * .15 + pAlong * .35 + pId * .25);
							}
						}
					}
				}
				for (let fk = 0; fk < 10; fk++) {
					const r1 = rays[fk], r2 = rays[(fk + 1) % 15];
					const rC1 = .2 + _hash11(fk * 11.3 + pId * 3.9) * .42 + bakeP * .18;
					const rC2 = rC1 + (_hash11(fk * 19.1 + pId * 7.1) - .5) * .12;
					const ax = r1.dx * rC1, ay = r1.dy * rC1;
					const bx = r2.dx * rC2, by = r2.dy * rC2;
					const bax = bx - ax, bay = by - ay;
					const invBa = 1 / Math.max(bax * bax + bay * bay, 1e-5);
					const pad = .025;
					const minX = Math.max(0, Math.floor(toPx(Math.min(ax, bx) - pad)));
					const maxX = Math.min(383, Math.ceil(toPx(Math.max(ax, bx) + pad)));
					const minY = Math.max(0, Math.floor(toPx(Math.min(ay, by) - pad)));
					const maxY = Math.min(383, Math.ceil(toPx(Math.max(ay, by) + pad)));
					for (let iy = minY; iy <= maxY; iy++) {
						const qy = ((iy + .5) * invS - .5) * 2;
						for (let ix = minX; ix <= maxX; ix++) {
							const qx = ((ix + .5) * invS - .5) * 2;
							const rSq = qx * qx + qy * qy;
							if (rSq > 1) continue;
							const pax = qx - ax, pay = qy - ay;
							const h = clamp01((pax * bax + pay * bay) * invBa);
							const endTaper = smoothstep(0, .24, h) * (1 - smoothstep(.76, 1, h));
							if (endTaper <= .02) continue;
							const dist = Math.hypot(pax - bax * h, pay - bay * h);
							const wCh = .0054 * endTaper;
							if (dist < wCh * 1.8 + pxW * 1.45) {
								const cC = 1 - smoothstep(wCh * .45, wCh * .45 + pxW, dist);
								const iC = 1 - smoothstep(wCh * 1.8, wCh * 1.8 + pxW * 1.4, dist);
								splatPixel(xOff, ix, iy, cC, iC, 0, fk * .21 + Math.sqrt(rSq) * .4);
							}
						}
					}
					if (_hash11(fk * 7.1 + pId * 5.3) >= .42) {
						const midx = (ax + bx) * .4, midy = (ay + by) * .4;
						const wAng = r1.baseAng + .4;
						const cosW = Math.cos(wAng), sinW = Math.sin(wAng);
						const wPad = .125;
						const wMinX = Math.max(0, Math.floor(toPx(midx - wPad)));
						const wMaxX = Math.min(383, Math.ceil(toPx(midx + wPad)));
						const wMinY = Math.max(0, Math.floor(toPx(midy - wPad)));
						const wMaxY = Math.min(383, Math.ceil(toPx(midy + wPad)));
						for (let iy = wMinY; iy <= wMaxY; iy++) {
							const qy = ((iy + .5) * invS - .5) * 2;
							const dmy = qy - midy;
							for (let ix = wMinX; ix <= wMaxX; ix++) {
								const qx = ((ix + .5) * invS - .5) * 2;
								const dmx = qx - midx;
								if (dmx * dmx + dmy * dmy > .015 || qx * qx + qy * qy > 1) continue;
								const wx = dmx * cosW - dmy * sinW;
								const wy = dmx * sinW + dmy * cosW;
								const dFacet = Math.abs(wx) * 1.4 + Math.abs(wy) * 2.2;
								if (dFacet < .11) {
									const wf = 1 - smoothstep(.04, .11, dFacet);
									splatPixel(xOff, ix, iy, 0, 0, wf, fk * .21 + Math.hypot(qx, qy) * .4);
								}
							}
						}
					}
				}
			}
			const tex = new three.DataTexture(data, W, S, three.RGBAFormat);
			tex.colorSpace = three.NoColorSpace;
			tex.wrapS = three.ClampToEdgeWrapping;
			tex.wrapT = three.ClampToEdgeWrapping;
			tex.minFilter = three.LinearFilter;
			tex.magFilter = three.LinearFilter;
			tex.generateMipmaps = false;
			tex.flipY = false;
			tex.needsUpdate = true;
			_sharedFractureEntry = {
				tex,
				refCount: 0
			};
		}
		_sharedFractureEntry.refCount++;
		return _sharedFractureEntry.tex;
	}
	function _releaseFractureTex() {
		if (!_sharedFractureEntry) return;
		_sharedFractureEntry.refCount--;
		if (_sharedFractureEntry.refCount <= 0) {
			_sharedFractureEntry.tex.dispose();
			_sharedFractureEntry = null;
		}
	}
	function _evalSpectrumRow(data, rowOffset, cM, cG, cE, cC, cV) {
		const scR = cM.r + (1 - cM.r) * .58;
		const scG = cM.g + (.14 - cM.g) * .58;
		const scB = cM.b + (.08 - cM.b) * .58;
		const orR = scR + (cG.r - scR) * .54;
		const orG = scG + (cG.g - scG) * .54;
		const orB = scB + (cG.b - scB) * .54;
		const coR = cC.r + (cV.r - cC.r) * .56;
		const coG = cC.g + (cV.g - cC.g) * .56;
		const coB = cC.b + (cV.b - cC.b) * .56;
		const ocR = cV.r + (cM.r - cV.r) * .52;
		const ocG = cV.g + (cM.g - cV.g) * .52;
		const ocB = cV.b + (cM.b - cV.b) * .52;
		for (let i = 0; i < 256; i++) {
			const t = i / 255;
			let r, g, b;
			if (t < .13) {
				const k = smoothstep(0, .13, t);
				r = cM.r + (scR - cM.r) * k;
				g = cM.g + (scG - cM.g) * k;
				b = cM.b + (scB - cM.b) * k;
			} else if (t < .25) {
				const k = smoothstep(.13, .25, t);
				r = scR + (orR - scR) * k;
				g = scG + (orG - scG) * k;
				b = scB + (orB - scB) * k;
			} else if (t < .39) {
				const k = smoothstep(.25, .39, t);
				r = orR + (cG.r - orR) * k;
				g = orG + (cG.g - orG) * k;
				b = orB + (cG.b - orB) * k;
			} else if (t < .54) {
				const k = smoothstep(.39, .54, t);
				r = cG.r + (cE.r - cG.r) * k;
				g = cG.g + (cE.g - cG.g) * k;
				b = cG.b + (cE.b - cG.b) * k;
			} else if (t < .69) {
				const k = smoothstep(.54, .69, t);
				r = cE.r + (cC.r - cE.r) * k;
				g = cE.g + (cC.g - cE.g) * k;
				b = cE.b + (cC.b - cE.b) * k;
			} else if (t < .81) {
				const k = smoothstep(.69, .81, t);
				r = cC.r + (coR - cC.r) * k;
				g = cC.g + (coG - cC.g) * k;
				b = cC.b + (coB - cC.b) * k;
			} else if (t < .91) {
				const k = smoothstep(.81, .91, t);
				r = coR + (cV.r - coR) * k;
				g = coG + (cV.g - coG) * k;
				b = coB + (cV.b - coB) * k;
			} else {
				const k = smoothstep(.91, 1, t);
				r = cV.r + (ocR - cV.r) * k;
				g = cV.g + (ocG - cV.g) * k;
				b = cV.b + (ocB - cV.b) * k;
			}
			const idx = (rowOffset + i) * 4;
			data[idx + 0] = Math.round(Math.sqrt(clamp01(r)) * 255);
			data[idx + 1] = Math.round(Math.sqrt(clamp01(g)) * 255);
			data[idx + 2] = Math.round(Math.sqrt(clamp01(b)) * 255);
			data[idx + 3] = 255;
		}
	}
	const _sharedSpectrumCache = /* @__PURE__ */ new Map();
	function _acquireSpectrumTex(key, cM, cG, cE, cC, cV) {
		let entry = _sharedSpectrumCache.get(key);
		if (!entry) {
			const data = /* @__PURE__ */ new Uint8Array(2048);
			_evalSpectrumRow(data, 0, cM, cG, cE, cC, cV);
			_evalSpectrumRow(data, 256, cC, cM, cG, cE, cV);
			const tex = new three.DataTexture(data, 256, 2, three.RGBAFormat);
			tex.colorSpace = three.NoColorSpace;
			tex.wrapS = three.ClampToEdgeWrapping;
			tex.wrapT = three.ClampToEdgeWrapping;
			tex.minFilter = three.LinearFilter;
			tex.magFilter = three.LinearFilter;
			tex.generateMipmaps = false;
			tex.flipY = false;
			tex.needsUpdate = true;
			entry = {
				tex,
				refCount: 0
			};
			_sharedSpectrumCache.set(key, entry);
		}
		entry.refCount++;
		return entry.tex;
	}
	function _releaseSpectrumTex(key) {
		const entry = _sharedSpectrumCache.get(key);
		if (!entry) return;
		entry.refCount--;
		if (entry.refCount <= 0) {
			entry.tex.dispose();
			_sharedSpectrumCache.delete(key);
		}
	}
	const GLSL_COMMON_VERT = `
float safePow(float x, float p) {
  float cx = max(x, 0.0);
  return (cx > 1e-5) ? pow(cx, p) : 0.0;
}

vec2 rot2D(vec2 v, float a) {
  float c = cos(a), s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}
`;
	const GLSL_COMMON_FRAG = `
uniform sampler2D uNoiseTex;
uniform sampler2D uSpectrumTex;

float safePow(float x, float p) {
  float cx = max(x, 0.0);
  return (cx > 1e-5) ? pow(cx, p) : 0.0;
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float vnoise(vec2 p) {
  return texture2D(uNoiseTex, p * 0.03125).r;
}

float fbm(vec2 p) {
  return texture2D(uNoiseTex, p * 0.0625).g;
}

vec3 adjustSaturation(vec3 c, float sat) {
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(vec3(0.0), mix(vec3(luma), c, sat));
}

vec3 sampleSpectrum(
  float h,
  vec3 cMagenta,
  vec3 cGold,
  vec3 cEmerald,
  vec3 cCyan,
  vec3 cViolet
) {
  vec3 s = texture2D(uSpectrumTex, vec2(fract(h) * 0.99609375 + 0.001953125, 0.25)).rgb;
  return s * s;
}

vec3 sampleSpectrumAlt(float h) {
  vec3 s = texture2D(uSpectrumTex, vec2(fract(h) * 0.99609375 + 0.001953125, 0.75)).rgb;
  return s * s;
}

vec2 rot2D(vec2 v, float a) {
  float c = cos(a), s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}
`;
	/** Layer 1: Sleek Aristocratic 4-Blade Faceted Celestial Crystal Arrowhead */
	function buildCrystalArrowheadGeo() {
		const segs = 16;
		const stations = [
			{
				x: 1.76,
				rMaj: .075,
				rMin: .055,
				twist: 0
			},
			{
				x: 2.04,
				rMaj: .21,
				rMin: .11,
				twist: .015
			},
			{
				x: 2.36,
				rMaj: .44,
				rMin: .18,
				twist: .03
			},
			{
				x: 2.68,
				rMaj: .46,
				rMin: .19,
				twist: .035
			},
			{
				x: 3.14,
				rMaj: .34,
				rMin: .145,
				twist: .02
			},
			{
				x: 3.68,
				rMaj: .19,
				rMin: .085,
				twist: .01
			},
			{
				x: 4.18,
				rMaj: .08,
				rMin: .038,
				twist: 0
			},
			{
				x: 4.56,
				rMaj: .002,
				rMin: .002,
				twist: 0
			}
		];
		const positions = [];
		const uvs = [];
		const ridges = [];
		const facetIdx = [];
		const indices = [];
		const ringStride = 17;
		for (let i = 0; i < stations.length; i++) {
			const st = stations[i];
			const u = i / (stations.length - 1);
			for (let j = 0; j <= segs; j++) {
				const v = j / segs;
				const theta = v * Math.PI * 2 + st.twist;
				const c2 = Math.cos(theta * 2);
				const bladeWave = Math.pow(Math.abs(c2), 1.9);
				const r = st.rMin + (st.rMaj - st.rMin) * bladeWave;
				positions.push(st.x, r * Math.cos(theta), r * Math.sin(theta));
				uvs.push(u, v);
				ridges.push(bladeWave);
				facetIdx.push(Math.sin(theta * 4));
			}
		}
		for (let i = 0; i < stations.length - 1; i++) for (let j = 0; j < segs; j++) {
			const i00 = i * ringStride + j;
			const i01 = i00 + 1;
			const i10 = (i + 1) * ringStride + j;
			const i11 = i10 + 1;
			indices.push(i00, i01, i10);
			indices.push(i10, i01, i11);
		}
		const backCenterIdx = positions.length / 3;
		positions.push(1.66, 0, 0);
		uvs.push(0, .5);
		ridges.push(0);
		facetIdx.push(0);
		for (let j = 0; j < segs; j++) indices.push(backCenterIdx, j + 1, j);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aRidge", new three.Float32BufferAttribute(ridges, 1));
		geo.setAttribute("aFacet", new three.Float32BufferAttribute(facetIdx, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/** Layer 2: Slender Luminous Starlight Core Spindle gleaming visibly INSIDE the faceted crystal */
	function buildCoreSpindleGeo() {
		const segs = 16;
		const rings = 14;
		const positions = [];
		const uvs = [];
		const indices = [];
		const ringStride = 17;
		for (let i = 0; i <= rings; i++) {
			const u = i / rings;
			const x = 1.66 + u * 2.65;
			const profile = Math.sin(Math.pow(u, .72) * Math.PI);
			const r = Math.max(.002, profile * .13);
			for (let j = 0; j <= segs; j++) {
				const v = j / segs;
				const theta = v * Math.PI * 2;
				positions.push(x, r * Math.cos(theta), r * Math.sin(theta));
				uvs.push(u, v);
			}
		}
		for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
			const i00 = i * ringStride + j;
			const i01 = i00 + 1;
			const i10 = (i + 1) * ringStride + j;
			const i11 = i10 + 1;
			indices.push(i00, i01, i10);
			indices.push(i10, i01, i11);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/** Layer 3: 4 Ethereal Swept Starlight Feather-Wings (Unfold open at Forging Snap, tuck sleekly on Gather!) */
	function buildSweptPrismVanesGeo() {
		const positions = [];
		const uvs = [];
		const vaneIds = [];
		const indices = [];
		let vOffset = 0;
		const vaneAngles = [
			Math.PI * .25,
			Math.PI * .75,
			Math.PI * 1.25,
			Math.PI * 1.75
		];
		const steps = 20;
		for (let k = 0; k < vaneAngles.length; k++) {
			const phi0 = vaneAngles[k];
			const pts = [];
			for (let i = 0; i <= steps; i++) {
				const u = i / steps;
				const phi = phi0 + Math.sin(u * Math.PI * .85) * .28;
				const cx = 2.66 - u * 1.98 - Math.sin(u * Math.PI) * .18;
				const cr = .14 + Math.sin(Math.pow(u, .65) * Math.PI * .72) * .78 + u * .08;
				pts.push(new three.Vector3(cx, cr * Math.cos(phi), cr * Math.sin(phi)));
			}
			const ringStride = 5;
			for (let i = 0; i <= steps; i++) {
				const u = i / steps;
				const p = pts[i];
				const pPrev = pts[Math.max(0, i - 1)];
				const pNext = pts[Math.min(steps, i + 1)];
				const T = new three.Vector3().subVectors(pNext, pPrev).normalize();
				const radial = new three.Vector3(0, p.y, p.z).normalize();
				const B = new three.Vector3().crossVectors(T, radial).normalize();
				const N = new three.Vector3().crossVectors(B, T).normalize();
				const Brh = new three.Vector3().crossVectors(T, N).normalize();
				const wEnv = Math.sin(Math.pow(u, .56) * Math.PI);
				const bladeWidth = wEnv * .115 + (1 - u) * .018;
				const bladeThick = wEnv * .024 + .003;
				const sec = [
					[bladeWidth, 0],
					[0, bladeThick],
					[-bladeWidth * .5, 0],
					[0, -bladeThick],
					[bladeWidth, 0]
				];
				for (let j = 0; j < ringStride; j++) {
					const [aN, aB] = sec[j];
					positions.push(p.x + N.x * aN + Brh.x * aB, p.y + N.y * aN + Brh.y * aB, p.z + N.z * aN + Brh.z * aB);
					uvs.push(u, j / 4);
					vaneIds.push(k / 4);
				}
			}
			for (let i = 0; i < steps; i++) for (let j = 0; j < 4; j++) {
				const i00 = vOffset + i * ringStride + j;
				const i01 = i00 + 1;
				const i10 = vOffset + (i + 1) * ringStride + j;
				const i11 = i10 + 1;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += 105;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aVaneId", new three.Float32BufferAttribute(vaneIds, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/** Layer 4: Razor-Crisp Concentric Star-Halo Rings Framing the Arrowhead Core */
	function buildCelestialHaloGeo() {
		const positions = [];
		const uvs = [];
		const ringIds = [];
		const indices = [];
		let vOffset = 0;
		const specs = [{
			x: 2.72,
			radius: .96,
			halfW: .052,
			tiltY: .24,
			tiltZ: .14,
			id: 0
		}, {
			x: 2.42,
			radius: 1.44,
			halfW: .04,
			tiltY: -.32,
			tiltZ: -.22,
			id: 1
		}];
		const segs = 80;
		const q = new three.Quaternion();
		const euler = new three.Euler();
		const vPos = new three.Vector3();
		for (const sp of specs) {
			euler.set(0, sp.tiltY, sp.tiltZ);
			q.setFromEuler(euler);
			for (let j = 0; j <= segs; j++) {
				const u = j / segs;
				const theta = u * Math.PI * 2;
				const cy = Math.cos(theta);
				const cz = Math.sin(theta);
				for (let side = 0; side <= 1; side++) {
					const r = sp.radius + (side === 0 ? -sp.halfW : sp.halfW);
					vPos.set(0, r * cy, r * cz).applyQuaternion(q);
					positions.push(vPos.x + sp.x, vPos.y, vPos.z);
					uvs.push(u, side);
					ringIds.push(sp.id);
				}
			}
			for (let j = 0; j < segs; j++) {
				const i00 = vOffset + j * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i10, i01);
				indices.push(i10, i11, i01);
			}
			vOffset += 162;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aRingId", new three.Float32BufferAttribute(ringIds, 1));
		geo.setIndex(indices);
		return geo;
	}
	/** Layer 5: Razor-Thin Asymmetric Editorial Needle Starlight Diffraction Flares */
	function buildNeedleStarFlaresGeo() {
		const positions = [];
		const uvs = [];
		const flareIds = [];
		const indices = [];
		let vOffset = 0;
		const center = new three.Vector3(2.74, 0, 0);
		const rays = [
			{
				dir: new three.Vector3(.22, .94, .25).normalize(),
				len: 3.75,
				halfW: .068,
				id: 0
			},
			{
				dir: new three.Vector3(-.32, -.35, .88).normalize(),
				len: 3.3,
				halfW: .064,
				id: .2
			},
			{
				dir: new three.Vector3(.46, -.82, -.34).normalize(),
				len: 2.85,
				halfW: .058,
				id: .4
			},
			{
				dir: new three.Vector3(-.24, .48, -.84).normalize(),
				len: 2.65,
				halfW: .054,
				id: .6
			},
			{
				dir: new three.Vector3(.96, .14, -.16).normalize(),
				len: 2.55,
				halfW: .056,
				id: .8
			}
		];
		const upRef = new three.Vector3(0, 1, 0);
		const altRef = new three.Vector3(1, 0, 0);
		for (const ray of rays) {
			const ref = Math.abs(ray.dir.dot(upRef)) > .9 ? altRef : upRef;
			const b1 = new three.Vector3().crossVectors(ray.dir, ref).normalize();
			const b2 = new three.Vector3().crossVectors(ray.dir, b1).normalize();
			for (const perp of [b1, b2]) {
				const pStart = center.clone().addScaledVector(ray.dir, -ray.len * .68);
				const pEnd = center.clone().addScaledVector(ray.dir, ray.len);
				const pts = [
					pStart.clone().addScaledVector(perp, -ray.halfW),
					pStart.clone().addScaledVector(perp, ray.halfW),
					pEnd.clone().addScaledVector(perp, -ray.halfW),
					pEnd.clone().addScaledVector(perp, ray.halfW)
				];
				const uvList = [
					[0, 0],
					[0, 1],
					[1, 0],
					[1, 1]
				];
				for (let i = 0; i < 4; i++) {
					positions.push(pts[i].x, pts[i].y, pts[i].z);
					uvs.push(uvList[i][0], uvList[i][1]);
					flareIds.push(ray.id);
				}
				indices.push(vOffset + 0, vOffset + 2, vOffset + 1);
				indices.push(vOffset + 2, vOffset + 3, vOffset + 1);
				vOffset += 4;
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aFlareId", new three.Float32BufferAttribute(flareIds, 1));
		geo.setIndex(indices);
		return geo;
	}
	/** Layer 6: Ultra-Smooth Slender Figure-8 Calligraphic Braided White Light Waist (lean 44x5 closed outward manifold) */
	function buildBraidedHelixShaftGeo() {
		const strandConfigs = [
			{
				phase: 0,
				turns: 3.6,
				ampScale: 1,
				flareScale: .85,
				rWide: .052,
				rFlat: .022,
				id: 0
			},
			{
				phase: Math.PI,
				turns: 3.6,
				ampScale: 1,
				flareScale: .85,
				rWide: .052,
				rFlat: .022,
				id: .5
			},
			{
				phase: Math.PI * .5,
				turns: 2.7,
				ampScale: 1.18,
				flareScale: .42,
				rWide: .024,
				rFlat: .016,
				id: 1
			}
		];
		const steps = 44;
		const radialSegs = 5;
		const ringStride = 6;
		const positions = [];
		const uvs = [];
		const strandIds = [];
		const indices = [];
		let vOffset = 0;
		for (const sc of strandConfigs) {
			const pts = [];
			for (let i = 0; i <= steps; i++) {
				const u = i / steps;
				const x = 2.1 - u * 3.75;
				const figure8Pinch = .036 + .155 * Math.pow(Math.sin(u * Math.PI * 2.5), 2);
				const tailFlare = Math.pow(smoothstep(.68, 1, u), 1.55) * .52 * sc.flareScale;
				const headTuck = .24 + .76 * smoothstep(0, .13, u);
				const helixR = (figure8Pinch * sc.ampScale + tailFlare) * headTuck;
				const angle = sc.phase + u * Math.PI * sc.turns;
				pts.push(new three.Vector3(x, helixR * Math.cos(angle), helixR * Math.sin(angle)));
			}
			const up = new three.Vector3(0, 1, 0);
			for (let i = 0; i <= steps; i++) {
				const u = i / steps;
				const p = pts[i];
				const pPrev = pts[Math.max(0, i - 1)];
				const pNext = pts[Math.min(steps, i + 1)];
				const T = new three.Vector3().subVectors(pNext, pPrev).normalize();
				const ref = Math.abs(T.dot(up)) > .92 ? new three.Vector3(0, 0, 1) : up;
				const N = new three.Vector3().crossVectors(ref, T).normalize();
				const B = new three.Vector3().crossVectors(T, N).normalize();
				const callig = (.76 + .42 * Math.sin(u * Math.PI * 3)) * (1 - .3 * smoothstep(.8, 1, u));
				const rw = sc.rWide * callig;
				const rf = sc.rFlat * callig;
				for (let j = 0; j <= radialSegs; j++) {
					const v = j / radialSegs;
					const theta = v * Math.PI * 2;
					const cn = Math.cos(theta);
					const sb = Math.sin(theta);
					positions.push(p.x + cn * rw * N.x + sb * rf * B.x, p.y + cn * rw * N.y + sb * rf * B.y, p.z + cn * rw * N.z + sb * rf * B.z);
					uvs.push(u, v);
					strandIds.push(sc.id);
				}
			}
			for (let i = 0; i < steps; i++) for (let j = 0; j < radialSegs; j++) {
				const i00 = vOffset + i * ringStride + j;
				const i01 = i00 + 1;
				const i10 = vOffset + (i + 1) * ringStride + j;
				const i11 = i10 + 1;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += 270;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aStrandId", new three.Float32BufferAttribute(strandIds, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/** Sculpted 3D Cambered Ribbon Bouquet Builder (Layers 7, 8, 9, 17) */
	function buildRibbonBouquetGeo(ribbonSpecs, { lengthSegs = 48, crossSegs = 4 } = {}) {
		const positions = [];
		const uvs = [];
		const aHueSpan = [];
		const aWaveMeta = [];
		const aWaveDirA = [];
		const aWaveDirB = [];
		const aSpreadVec = [];
		const indices = [];
		let vOffset = 0;
		const cols = crossSegs + 1;
		for (let rIdx = 0; rIdx < ribbonSpecs.length; rIdx++) {
			const sp = ribbonSpecs[rIdx];
			const cosAz = Math.cos(sp.azimuth);
			const sinAz = Math.sin(sp.azimuth);
			const radY = cosAz;
			const radZ = sinAz;
			const swlY = -sinAz;
			const swlZ = cosAz;
			for (let i = 0; i <= lengthSegs; i++) {
				const u = i / lengthSegs;
				const x = sp.startX - u * sp.length;
				const flare = Math.pow(u, sp.flarePower) * sp.endRadius;
				const sCurveA = Math.sin(u * Math.PI * sp.curveCycles + sp.curvePhase) * sp.curveAmp * smoothstep(.05, .44, u);
				const sCurveB = Math.cos(u * Math.PI * (sp.curveCycles * .72) + sp.curvePhase * 1.4) * (sp.curveAmp * .42) * smoothstep(.1, .55, u);
				const swirlAngle = sp.azimuth + u * sp.helicalTwist + sCurveA * .24;
				const sy = Math.cos(swirlAngle);
				const sz = Math.sin(swirlAngle);
				const ty = -sz;
				const tz = sy;
				const baseR = sp.startRadius + flare + sCurveB * .36;
				const spineY = baseR * sy + ty * sCurveA * .68;
				const spineZ = baseR * sz + tz * sCurveA * .68;
				const widthEnv = smoothstep(0, .22, u) * (.32 + .8 * Math.sin(Math.pow(u, .78) * Math.PI)) * (1 - .6 * smoothstep(.75, 1, u));
				const halfW = sp.width * (.18 + .82 * widthEnv);
				const roll = sp.rollBase + u * sp.rollTwist;
				const cosR = Math.cos(roll);
				const sinR = Math.sin(roll);
				const wDirY = ty * cosR + sy * sinR;
				const wDirZ = tz * cosR + sz * sinR;
				const nDirY = sy * cosR - ty * sinR;
				const nDirZ = sz * cosR - tz * sinR;
				for (let j = 0; j <= crossSegs; j++) {
					const v = j / crossSegs;
					const centered = v * 2 - 1;
					const camber = (1 - centered * centered) * sp.camber * halfW;
					positions.push(x, spineY + wDirY * centered * halfW + nDirY * camber, spineZ + wDirZ * centered * halfW + nDirZ * camber);
					uvs.push(u, v);
					aHueSpan.push(sp.hueStart, sp.hueEnd);
					aWaveMeta.push(sp.wavePhase, sp.waveFreq, sp.waveAmp, sp.seed);
					aWaveDirA.push(0, radY, radZ);
					aWaveDirB.push(0, swlY, swlZ);
					aSpreadVec.push(0, spineY, spineZ);
				}
			}
			for (let i = 0; i < lengthSegs; i++) for (let j = 0; j < crossSegs; j++) {
				const i00 = vOffset + i * cols + j;
				const i01 = i00 + 1;
				const i10 = vOffset + (i + 1) * cols + j;
				const i11 = i10 + 1;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += (lengthSegs + 1) * cols;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aHueSpan", new three.Float32BufferAttribute(aHueSpan, 2));
		geo.setAttribute("aWaveMeta", new three.Float32BufferAttribute(aWaveMeta, 4));
		geo.setAttribute("aWaveDirA", new three.Float32BufferAttribute(aWaveDirA, 3));
		geo.setAttribute("aWaveDirB", new three.Float32BufferAttribute(aWaveDirB, 3));
		geo.setAttribute("aSpreadVec", new three.Float32BufferAttribute(aSpreadVec, 3));
		geo.setIndex(indices);
		return geo;
	}
	/** Layer 10: Analytical GPU-Evaluated View-Aligned Calligraphic White Silk Threads */
	function buildAnalyticThreadsGeo(threadSpecs, lengthSegs = 80) {
		const positions = [];
		const uvs = [];
		const aGeoA = [];
		const aGeoB = [];
		const aGeoC = [];
		const aGeoD = [];
		const indices = [];
		let vOffset = 0;
		for (let rIdx = 0; rIdx < threadSpecs.length; rIdx++) {
			const sp = threadSpecs[rIdx];
			for (let i = 0; i <= lengthSegs; i++) {
				const u = i / lengthSegs;
				for (let side = 0; side <= 1; side++) {
					positions.push(sp.startX - u * sp.length, 0, 0);
					uvs.push(u, side);
					aGeoA.push(sp.azimuth, sp.startX, sp.length, sp.endRadius);
					aGeoB.push(sp.flarePower, sp.curveCycles, sp.curvePhase, sp.curveAmp);
					aGeoC.push(sp.helicalTwist, sp.width, sp.wavePhase, sp.waveFreq);
					aGeoD.push(sp.waveAmp, sp.hueStart, sp.hueEnd, sp.seed);
				}
			}
			for (let i = 0; i < lengthSegs; i++) {
				const i00 = vOffset + i * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i10 + 1;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += (lengthSegs + 1) * 2;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aGeoA", new three.Float32BufferAttribute(aGeoA, 4));
		geo.setAttribute("aGeoB", new three.Float32BufferAttribute(aGeoB, 4));
		geo.setAttribute("aGeoC", new three.Float32BufferAttribute(aGeoC, 4));
		geo.setAttribute("aGeoD", new three.Float32BufferAttribute(aGeoD, 4));
		geo.setIndex(indices);
		return geo;
	}
	/** Layer 11: Dreamy Diagonal Nebula Aurora Light Curtains */
	function buildAuroraCurtainsGeo(rng) {
		const count = 14;
		const positions = [];
		const uvs = [];
		const aMeta = [];
		const indices = [];
		let vOffset = 0;
		for (let i = 0; i < count; i++) {
			const az = i / count * Math.PI * 2 + (rng() - .5) * .22;
			const radY = Math.cos(az);
			const radZ = Math.sin(az);
			const swlY = -radZ;
			const swlZ = radY;
			const x0 = 2.05 - rng() * 1.65;
			const x1 = -7.8 - rng() * 1.9;
			const r0 = .52 + rng() * .42;
			const r1 = 3.5 + rng() * 1.65;
			const halfW0 = .42;
			const halfW1 = 1.65 + rng() * .65;
			const segs = 16;
			for (let s = 0; s <= segs; s++) {
				const u = s / segs;
				const x = x0 + (x1 - x0) * u;
				const r = r0 + (r1 - r0) * Math.pow(u, .88);
				const hw = halfW0 + (halfW1 - halfW0) * u;
				for (let side = 0; side <= 1; side++) {
					const k = side === 0 ? -1 : 1;
					positions.push(x, r * radY + swlY * hw * k, r * radZ + swlZ * hw * k);
					uvs.push(u, side);
					aMeta.push(i / count, rng() * 6.28, (i + 1) * .43);
				}
			}
			for (let s = 0; s < segs; s++) {
				const i00 = vOffset + s * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += 34;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(aMeta, 3));
		geo.setIndex(indices);
		return geo;
	}
	/** Layer 12: Gleaming Twin-Spiral Aerodynamic Starlight Slipstream Ribbons */
	function buildSlipstreamConesGeo() {
		const positions = [];
		const uvs = [];
		const aConeId = [];
		const indices = [];
		let vOffset = 0;
		const cones = [{
			xStart: 4.62,
			xEnd: -.65,
			rStart: .04,
			rEnd: 2.05,
			pow: .68,
			id: 0
		}, {
			xStart: 3.92,
			xEnd: -2.25,
			rStart: .24,
			rEnd: 2.72,
			pow: .8,
			id: 1
		}];
		const xSegs = 12;
		const rSegs = 20;
		const stride = 21;
		for (const c of cones) {
			for (let i = 0; i <= xSegs; i++) {
				const u = i / xSegs;
				const x = c.xStart + (c.xEnd - c.xStart) * u;
				const r = c.rStart + (c.rEnd - c.rStart) * Math.pow(u, c.pow);
				for (let j = 0; j <= rSegs; j++) {
					const v = j / rSegs;
					const theta = v * Math.PI * 2;
					positions.push(x, r * Math.cos(theta), r * Math.sin(theta));
					uvs.push(u, v);
					aConeId.push(c.id);
				}
			}
			for (let i = 0; i < xSegs; i++) for (let j = 0; j < rSegs; j++) {
				const i00 = vOffset + i * stride + j;
				const i01 = i00 + 1;
				const i10 = vOffset + (i + 1) * stride + j;
				const i11 = i10 + 1;
				indices.push(i00, i10, i01);
				indices.push(i10, i11, i01);
			}
			vOffset += 273;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aConeId", new three.Float32BufferAttribute(aConeId, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/** Layer 13: Swept-Back Conical Supersonic Mach Shock-Collar (angled frustum, NEVER flat vertical parentheses!) */
	function buildShockRingGeo() {
		const segs = 36;
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let j = 0; j <= segs; j++) {
			const u = j / segs;
			const theta = u * Math.PI * 2;
			const cy = Math.cos(theta);
			const cz = Math.sin(theta);
			positions.push(.34, .84 * cy, .84 * cz);
			uvs.push(u, 0);
			positions.push(-.46, 1.12 * cy, 1.12 * cz);
			uvs.push(u, 1);
		}
		for (let j = 0; j < segs; j++) {
			const i00 = j * 2;
			const i01 = i00 + 1;
			const i10 = i00 + 2;
			const i11 = i00 + 3;
			indices.push(i00, i10, i01);
			indices.push(i10, i11, i01);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		return geo;
	}
	/** Layer 17: Vivid Chromatic Vertical-Brush Glow Sheen */
	function buildChromaticBrushAuraGeo(rng) {
		const specs = [];
		const paletteHues = [
			0,
			.08,
			.65,
			.84,
			.94,
			.04,
			.62,
			.88,
			.72,
			.98
		];
		for (let i = 0; i < 10; i++) {
			const az = i / 10 * Math.PI * 2 + (rng() - .5) * .22;
			const h0 = paletteHues[i];
			specs.push({
				azimuth: az,
				startX: -1.8 - rng() * .9,
				length: 6.2 + rng() * 1.9,
				startRadius: .55 + rng() * .25,
				endRadius: 3.15 + rng() * 1.2,
				flarePower: .9 + rng() * .22,
				width: .82 + rng() * .34,
				camber: .16,
				rollBase: rng() * Math.PI,
				rollTwist: (i % 2 === 0 ? 1 : -1) * 1.05,
				curveCycles: 1.2 + rng() * .35,
				curvePhase: rng() * 6.28,
				curveAmp: .78 + rng() * .3,
				helicalTwist: (i % 2 === 0 ? 1 : -1) * .36,
				hueStart: h0,
				hueEnd: h0 + .08,
				wavePhase: i * .74,
				waveFreq: .88 + rng() * .18,
				waveAmp: 1.02,
				seed: .17 + i * .091
			});
		}
		return buildRibbonBouquetGeo(specs, {
			lengthSegs: 20,
			crossSegs: 2
		});
	}
	/** Shared Instanced Unit Quad Geometry (zero unused instanceMatrix buffers -> 4 fewer WebGL 1 vertex attr slots!) */
	function buildInstancedQuadGeo(instanceCount) {
		const geo = new three.InstancedBufferGeometry();
		const pos = new Float32Array([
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
		const uv = new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]);
		geo.setAttribute("position", new three.BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uv, 2));
		geo.setIndex([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		geo.instanceCount = instanceCount;
		return geo;
	}
	function toInstancedGeo(baseGeo, instanceCount) {
		const geo = new three.InstancedBufferGeometry();
		for (const key in baseGeo.attributes) geo.setAttribute(key, baseGeo.attributes[key]);
		if (baseGeo.index) geo.setIndex(baseGeo.index);
		geo.instanceCount = instanceCount;
		return geo;
	}
	/**
	* Layer 19 (NEW): 3D Celestial Astrolabe Star-Gate Rings
	* 3 tilted concentric calligraphic arc-rings + 8 diamond star-ticks that snap open gyroscopically
	* around the Celestial Light-Bow riser during Act I Bow Draw!
	*/
	function buildAstrolabeRingsGeo() {
		const positions = [];
		const uvs = [];
		const aRingMeta = [];
		const indices = [];
		let vOffset = 0;
		const rings = [
			{
				x: 2.52,
				radius: .96,
				halfW: .072,
				tiltY: .48,
				tiltZ: .34,
				idx: 0
			},
			{
				x: 2.4,
				radius: 1.38,
				halfW: .088,
				tiltY: -.78,
				tiltZ: .56,
				idx: 1
			},
			{
				x: 2.26,
				radius: 1.78,
				halfW: .078,
				tiltY: .68,
				tiltZ: -.66,
				idx: 2
			}
		];
		const segs = 72;
		const q = new three.Quaternion();
		const euler = new three.Euler();
		const vPos = new three.Vector3();
		for (const rg of rings) {
			euler.set(0, rg.tiltY, rg.tiltZ);
			q.setFromEuler(euler);
			for (let j = 0; j <= segs; j++) {
				const u = j / segs;
				const theta = u * Math.PI * 2;
				const cy = Math.cos(theta);
				const cz = Math.sin(theta);
				for (let side = 0; side <= 1; side++) {
					const r = rg.radius + (side === 0 ? -rg.halfW : rg.halfW);
					vPos.set(0, r * cy, r * cz).applyQuaternion(q);
					positions.push(vPos.x + rg.x, vPos.y, vPos.z);
					uvs.push(u, side);
					aRingMeta.push(rg.idx, 0);
				}
			}
			for (let j = 0; j < segs; j++) {
				const i00 = vOffset + j * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i10, i01);
				indices.push(i10, i11, i01);
			}
			vOffset += 146;
		}
		euler.set(0, rings[1].tiltY, rings[1].tiltZ);
		q.setFromEuler(euler);
		for (let k = 0; k < 8; k++) {
			const theta = k / 8 * Math.PI * 2;
			const cy = Math.cos(theta), cz = Math.sin(theta);
			const ty = -cz, tz = cy;
			const rCenter = 1.38;
			const ptsLocal = [
				new three.Vector3(0, 1.16 * cy, 1.16 * cz),
				new three.Vector3(0, rCenter * cy + ty * .09, rCenter * cz + tz * .09),
				new three.Vector3(0, 1.66 * cy, 1.66 * cz),
				new three.Vector3(0, rCenter * cy - ty * .09, rCenter * cz - tz * .09)
			];
			const uvPts = [
				[.5, 0],
				[1, .5],
				[.5, 1],
				[0, .5]
			];
			for (let p = 0; p < 4; p++) {
				ptsLocal[p].applyQuaternion(q);
				positions.push(ptsLocal[p].x + rings[1].x, ptsLocal[p].y, ptsLocal[p].z);
				uvs.push(uvPts[p][0], uvPts[p][1]);
				aRingMeta.push(1, 1);
			}
			indices.push(vOffset + 0, vOffset + 1, vOffset + 2);
			indices.push(vOffset + 0, vOffset + 2, vOffset + 3);
			vOffset += 4;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aRingMeta", new three.Float32BufferAttribute(aRingMeta, 2));
		geo.setIndex(indices);
		return geo;
	}
	/**
	* Layer 20 (NEW): 7-Hue Rainbow Spiral Comet Orbits (Opening Convergence + Closing Starburst Fountain!)
	* 7 distinct rainbow comets (Magenta, Scarlet, Orange, Gold, Emerald, Cyan, Violet) evaluated analytically
	* in the vertex shader with live finite-difference view-aligned silk ribbon thickness!
	*/
	function buildCometOrbitsGeo() {
		const cometCount = 7;
		const segs = 44;
		const positions = [];
		const uvs = [];
		const aCometMeta = [];
		const indices = [];
		let vOffset = 0;
		const hues = [
			0,
			.13,
			.26,
			.39,
			.55,
			.7,
			.86
		];
		for (let c = 0; c < cometCount; c++) {
			const az0 = c / cometCount * Math.PI * 2 + .32;
			const sign = c % 2 === 0 ? 1 : -1;
			for (let i = 0; i <= segs; i++) {
				const u = i / segs;
				for (let side = 0; side <= 1; side++) {
					positions.push(2.74, 0, 0);
					uvs.push(u, side);
					aCometMeta.push(c, hues[c], az0, sign);
				}
			}
			for (let i = 0; i < segs; i++) {
				const i00 = vOffset + i * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += 90;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aCometMeta", new three.Float32BufferAttribute(aCometMeta, 4));
		geo.setIndex(indices);
		return geo;
	}
	/**
	* Layer 21 (NEW): Sculpted 3D Prismatic 8-Point Star-Lotus Mandala Shockwave
	* 2 intersecting angled planes centered at the arrowhead collar so the geometric star-lotus bloom
	* shines crisply from ALL 360° angles (side, hero, front, rear, top) during BOTH Forging Snap & Closing Starburst!
	*/
	function buildPrismApertureGeo() {
		const positions = [];
		const uvs = [];
		const aPlaneId = [];
		const indices = [];
		let vOffset = 0;
		const configs = [{
			tiltY: .42,
			tiltZ: .24,
			id: 0
		}, {
			tiltY: -.76,
			tiltZ: -.34,
			id: 1
		}];
		const q = new three.Quaternion();
		const euler = new three.Euler();
		const half = 2.05;
		const segs = 12;
		const rInner = .16;
		const rOuter = 1 / Math.cos(Math.PI / segs);
		const vTmp = new three.Vector3();
		for (const cfg of configs) {
			euler.set(0, cfg.tiltY, cfg.tiltZ);
			q.setFromEuler(euler);
			for (let j = 0; j < segs; j++) {
				const ang = j / segs * Math.PI * 2;
				const ca = Math.cos(ang), sa = Math.sin(ang);
				for (let ring = 0; ring < 2; ring++) {
					const rr = ring === 0 ? rInner : rOuter;
					vTmp.set(0, half * rr * ca, half * rr * sa).applyQuaternion(q);
					positions.push(vTmp.x, vTmp.y, vTmp.z);
					uvs.push(.5 + .5 * rr * ca, .5 + .5 * rr * sa);
					aPlaneId.push(cfg.id);
				}
			}
			for (let j = 0; j < segs; j++) {
				const n = (j + 1) % segs;
				const i0 = vOffset + j * 2;
				const i1 = i0 + 1;
				const j0 = vOffset + n * 2;
				const j1 = j0 + 1;
				indices.push(i0, i1, j1);
				indices.push(i0, j1, j0);
			}
			vOffset += 24;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aPlaneId", new three.Float32BufferAttribute(aPlaneId, 1));
		geo.setIndex(indices);
		return geo;
	}
	/**
	* Layer 22 (NEW): Custom Welded 6-Sided Faceted Diamond-Bipyramid Crystal Shard (ZERO IcosahedronGeometry!)
	* Mathematically verified strictly outward CCW winding for FrontSide crystal prism burst during Closing Finale!
	*/
	function buildDiamondShardGeo() {
		const segs = 6;
		const rEq = .088;
		const frontLen = .32;
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let j = 0; j < segs; j++) {
			const theta = j / segs * Math.PI * 2;
			positions.push(0, rEq * Math.cos(theta), rEq * Math.sin(theta));
			uvs.push(.5, j / segs);
		}
		const frontApex = segs;
		positions.push(frontLen, 0, 0);
		uvs.push(1, .5);
		const backApex = 7;
		positions.push(-.2, 0, 0);
		uvs.push(0, .5);
		for (let j = 0; j < segs; j++) {
			const next = (j + 1) % segs;
			indices.push(j, next, frontApex);
			indices.push(next, j, backApex);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/**
	* Layer 23 (NEW): Sculpted 3D Celestial Crystal Recurve Bow (Main Limbs + Inner Filigree Arc + Diamond Riser Crest)
	* Welded 6-sided beveled crystal manifold with mathematically verified strictly outward CCW winding (ZERO IcosahedronGeometry!).
	*/
	function buildCelestialLightBowGeo() {
		const positions = [];
		const uvs = [];
		const aBowMeta = [];
		const indices = [];
		let vOffset = 0;
		function addSweptArc(segs, sides, sMin, sMax, partId, evalCurve, evalRadii) {
			const startOff = vOffset;
			const ringStride = sides;
			for (let i = 0; i <= segs; i++) {
				const t = i / segs;
				const s = sMin + (sMax - sMin) * t;
				const eps = .008;
				const p = evalCurve(s);
				const pNext = evalCurve(Math.min(sMax, s + eps));
				const pPrev = evalCurve(Math.max(sMin, s - eps));
				let tx = pNext[0] - pPrev[0];
				let ty = pNext[1] - pPrev[1];
				const tLen = Math.hypot(tx, ty) || 1;
				tx /= tLen;
				ty /= tLen;
				const nx = -ty;
				const ny = tx;
				const [rx, rz] = evalRadii(s, t);
				const pz = p[2] || 0;
				for (let j = 0; j < sides; j++) {
					const phi = j / sides * Math.PI * 2;
					const c = Math.cos(phi);
					const sn = Math.sin(phi);
					positions.push(p[0] + nx * rx * c, p[1] + ny * rx * c, pz + rz * sn);
					uvs.push(t, j / sides);
					aBowMeta.push(s, partId);
				}
			}
			for (let i = 0; i < segs; i++) for (let j = 0; j < sides; j++) {
				const nextJ = (j + 1) % sides;
				const i00 = startOff + i * ringStride + j;
				const i01 = startOff + i * ringStride + nextJ;
				const i10 = startOff + (i + 1) * ringStride + j;
				const i11 = startOff + (i + 1) * ringStride + nextJ;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			const pStart = evalCurve(sMin);
			const botApex = startOff + (segs + 1) * ringStride;
			positions.push(pStart[0] - .06, pStart[1] - .1, pStart[2] || 0);
			uvs.push(0, .5);
			aBowMeta.push(sMin, partId);
			const pEnd = evalCurve(sMax);
			const topApex = botApex + 1;
			positions.push(pEnd[0] - .06, pEnd[1] + .1, pEnd[2] || 0);
			uvs.push(1, .5);
			aBowMeta.push(sMax, partId);
			for (let j = 0; j < sides; j++) {
				const nextJ = (j + 1) % sides;
				indices.push(startOff + nextJ, startOff + j, botApex);
				const topBase = startOff + segs * ringStride;
				indices.push(topBase + j, topBase + nextJ, topApex);
			}
			vOffset = topApex + 1;
		}
		addSweptArc(48, 6, -1, 1, 0, (s) => {
			const s2 = s * s;
			const s4 = s2 * s2;
			return [-1.7 - 1.55 * s2 + .28 * s4, s * 4.05];
		}, (s) => {
			const a = Math.abs(s);
			const wingSwell = Math.exp(-((a - .26) * (a - .26)) * 20) * .16;
			const base = (1 - .68 * a * a) * .175 + wingSwell;
			return [Math.max(.042, base), Math.max(.028, base * .64)];
		});
		for (const sign of [-1, 1]) for (const zSign of [-1, 1]) addSweptArc(20, 5, sign > 0 ? .12 : -.9, sign > 0 ? .9 : -.12, 1, (s) => {
			const s2 = s * s;
			const s4 = s2 * s2;
			const env = Math.sin(clamp01((Math.abs(s) - .12) / .78) * Math.PI);
			const archOffset = env * .5;
			return [
				-1.7 - 1.55 * s2 + .28 * s4 + archOffset,
				s * 4.05,
				zSign * env * .42
			];
		}, (s) => {
			const env = Math.sin(clamp01((Math.abs(s) - .12) / .78) * Math.PI);
			return [.03 + env * .058, .022 + env * .038];
		});
		const crestStart = vOffset;
		const cSegs = 6;
		const gx = -1.67;
		for (let j = 0; j < cSegs; j++) {
			const theta = j / cSegs * Math.PI * 2;
			positions.push(gx, Math.cos(theta) * .62, Math.sin(theta) * .3);
			uvs.push(.5, j / cSegs);
			aBowMeta.push(0, 2);
		}
		const frontApex = crestStart + cSegs;
		positions.push(-1.15, 0, 0);
		uvs.push(1, .5);
		aBowMeta.push(0, 2);
		const rearApex = frontApex + 1;
		positions.push(-2.01, 0, 0);
		uvs.push(0, .5);
		aBowMeta.push(0, 2);
		for (let j = 0; j < cSegs; j++) {
			const next = (j + 1) % cSegs;
			indices.push(crestStart + j, crestStart + next, frontApex);
			indices.push(crestStart + next, crestStart + j, rearApex);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aBowMeta", new three.Float32BufferAttribute(aBowMeta, 2));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/**
	* Layer 24 (NEW): Luminous Crystalline Bowstring + Nock Grip Ring
	* Analytically welded to the live flexing bow tips (s = ±1) and live drawn/vibrating nock point (s = 0)!
	*/
	function buildCelestialBowstringGeo() {
		const segs = 36;
		const positions = [];
		const uvs = [];
		const aStrMeta = [];
		const indices = [];
		let vOffset = 0;
		for (let plane = 0; plane < 2; plane++) {
			const startOff = vOffset;
			for (let i = 0; i <= segs; i++) {
				const u = i / segs;
				const s = u * 2 - 1;
				for (let side = 0; side <= 1; side++) {
					const sign = side === 0 ? -1 : 1;
					positions.push(plane === 0 ? sign : 0, 0, plane === 1 ? sign : 0);
					uvs.push(u, side);
					aStrMeta.push(s, 0);
				}
			}
			for (let i = 0; i < segs; i++) {
				const i00 = startOff + i * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += 74;
		}
		const rSegs = 28;
		const ringStart = vOffset;
		const rMid = .28;
		const rHalf = .055;
		for (let j = 0; j <= rSegs; j++) {
			const u = j / rSegs;
			const theta = u * Math.PI * 2;
			const cy = Math.cos(theta), cz = Math.sin(theta);
			for (let side = 0; side <= 1; side++) {
				const rr = rMid + (side === 0 ? -.055 : rHalf);
				positions.push(0, rr * cy, rr * cz);
				uvs.push(u, side);
				aStrMeta.push(0, 1);
			}
		}
		for (let j = 0; j < rSegs; j++) {
			const i00 = ringStart + j * 2;
			const i01 = i00 + 1;
			const i10 = i00 + 2;
			const i11 = i00 + 3;
			indices.push(i00, i10, i01);
			indices.push(i10, i11, i01);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aStrMeta", new three.Float32BufferAttribute(aStrMeta, 2));
		geo.setIndex(indices);
		return geo;
	}
	/**
	* Layer 25: 120 Blistering Mach-10 Prismatic Wind-Lances & Speed-Tunnel Streaks (Instanced Quad Ribbons)
	* Long, vivid, razor-tapered aerodynamic speed-lances framing the arrowhead & tail (1 draw call, 240 tris!).
	*/
	function buildFlightWindLinesGeo(rng, count = 120) {
		const geo = buildInstancedQuadGeo(count);
		const aWindA = new Float32Array(count * 4);
		const aWindB = new Float32Array(count * 4);
		const golden = 2.399963229728653;
		for (let i = 0; i < count; i++) {
			const isHero = i % 4 === 0;
			const isInnerSheath = i % 3 === 0;
			aWindA[i * 4 + 0] = (i + rng()) / count;
			aWindA[i * 4 + 1] = isInnerSheath ? .62 + rng() * 1.65 : 1.75 + i % 4 * .95 + rng() * 1.1;
			aWindA[i * 4 + 2] = i * golden + (rng() - .5) * .25;
			aWindA[i * 4 + 3] = isHero ? 1.35 + rng() * .85 : .95 + rng() * .72;
			aWindB[i * 4 + 0] = isHero ? 5.8 + rng() * 3.8 : 3.6 + rng() * 3.4;
			aWindB[i * 4 + 1] = isHero ? .056 + rng() * .042 : .03 + rng() * .032;
			aWindB[i * 4 + 2] = (i / count + rng() * .14) % 1;
			aWindB[i * 4 + 3] = i / count;
		}
		geo.setAttribute("aWindA", new three.InstancedBufferAttribute(aWindA, 4));
		geo.setAttribute("aWindB", new three.InstancedBufferAttribute(aWindB, 4));
		return geo;
	}
	/**
	* Layer 26: Colossal 25u Screen-Spanning Anamorphic Horizon-Slash + Dual 3D Through-Target Pierce Flash Planes
	* Strictly floor-safe (halfY = 5.40 -> max Y reach 6.70 < 8.60) and zero bloom whiteout!
	*/
	function buildImpactCoreFlashGeo() {
		const positions = [];
		const uvs = [];
		const aFlashPlane = [];
		const indices = [];
		let vOffset = 0;
		const halfX = 12.6;
		const halfY = 5.4;
		const half3D = 4.75;
		const configs = [
			{
				id: 0,
				rotY: 0,
				rotZ: 0
			},
			{
				id: 1,
				rotY: .34,
				rotZ: .18
			},
			{
				id: 2,
				rotY: -.82,
				rotZ: -.35
			},
			{
				id: 3,
				beam: "xy"
			},
			{
				id: 4,
				beam: "xz"
			}
		];
		const q = new three.Quaternion();
		const e = new three.Euler();
		const vTmp = new three.Vector3();
		const discSegs = 12;
		const discR = 1 / Math.cos(Math.PI / discSegs);
		const billHull = [
			[-.78, -.14],
			[-.48, -.98],
			[.56, -.98],
			[.74, -.46],
			[.98, -.22],
			[.98, .22],
			[.74, .46],
			[.56, .98],
			[-.48, .98],
			[-.78, .14]
		];
		for (const cfg of configs) if (cfg.id < .5) {
			positions.push(0, 0, 0);
			uvs.push(.5, .5);
			aFlashPlane.push(cfg.id);
			for (let i = 0; i < billHull.length; i++) {
				const [qx, qy] = billHull[i];
				positions.push(qx * halfX, qy * halfY, 0);
				uvs.push(.5 + .5 * qx, .5 + .5 * qy);
				aFlashPlane.push(cfg.id);
			}
			for (let i = 0; i < billHull.length; i++) {
				const next = (i + 1) % billHull.length;
				indices.push(vOffset, vOffset + 1 + i, vOffset + 1 + next);
			}
			vOffset += 1 + billHull.length;
		} else if (cfg.beam === "xy" || cfg.beam === "xz") {
			const isXY = cfg.beam === "xy";
			const pts = [
				[
					-3,
					0,
					0,
					.5
				],
				[
					.2,
					-2.1,
					.2,
					0
				],
				[
					10.2,
					-1.55,
					.825,
					.131
				],
				[
					13,
					0,
					1,
					.5
				],
				[
					10.2,
					1.55,
					.825,
					.869
				],
				[
					.2,
					2.1,
					.2,
					1
				]
			];
			positions.push(4.5, 0, 0);
			uvs.push(.46875, .5);
			aFlashPlane.push(cfg.id);
			for (let i = 0; i < pts.length; i++) {
				const [px, py, pu, pv] = pts[i];
				positions.push(px, isXY ? py : 0, isXY ? 0 : py);
				uvs.push(pu, pv);
				aFlashPlane.push(cfg.id);
			}
			for (let i = 0; i < pts.length; i++) {
				const next = (i + 1) % pts.length;
				indices.push(vOffset, vOffset + 1 + i, vOffset + 1 + next);
			}
			vOffset += 1 + pts.length;
		} else {
			e.set(0, cfg.rotY, cfg.rotZ);
			q.setFromEuler(e);
			positions.push(0, 0, 0);
			uvs.push(.5, .5);
			aFlashPlane.push(cfg.id);
			for (let i = 0; i < discSegs; i++) {
				const ang = i / discSegs * Math.PI * 2;
				const ca = Math.cos(ang), sa = Math.sin(ang);
				vTmp.set(0, half3D * discR * ca, half3D * discR * sa).applyQuaternion(q);
				positions.push(vTmp.x, vTmp.y, vTmp.z);
				uvs.push(.5 + .5 * discR * ca, .5 + .5 * discR * sa);
				aFlashPlane.push(cfg.id);
			}
			for (let i = 0; i < discSegs; i++) {
				const next = (i + 1) % discSegs;
				indices.push(vOffset, vOffset + 1 + i, vOffset + 1 + next);
			}
			vOffset += 13;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aFlashPlane", new three.Float32BufferAttribute(aFlashPlane, 1));
		geo.setIndex(indices);
		return geo;
	}
	/**
	* Layer 27: 116 Titan Supersonic Prismatic Starburst & Through-Target Over-Penetration Jet Lances
	* 68 omni-directional epicenter starburst lances + 48 forward through-target blow-through lances shooting +14.5u past target!
	*/
	function buildImpactRadialSpikesGeo(rng, count = 116) {
		const geo = buildInstancedQuadGeo(count);
		const aSpikeDir = new Float32Array(count * 3);
		const aSpikeMeta = new Float32Array(count * 4);
		const omniCount = 68;
		const clusterCount = 9;
		const clusterAngles = [];
		const clusterTilts = [];
		for (let c = 0; c < clusterCount; c++) {
			clusterAngles.push(c / clusterCount * Math.PI * 2 + (rng() - .5) * .22);
			clusterTilts.push((rng() - .45) * 1.18);
		}
		for (let i = 0; i < count; i++) if (i < omniCount) {
			const cluster = i % clusterCount;
			const rankInCluster = Math.floor(i / clusterCount);
			const isHero = rankInCluster === 0 || rankInCluster === 1 && cluster % 2 === 0;
			const isSecondary = !isHero && rankInCluster <= 3;
			const spread = isHero ? .08 : isSecondary ? .19 : .34;
			const az = clusterAngles[cluster] + (rng() - .5) * spread * 2;
			const tiltX = clusterTilts[cluster] + (rng() - .5) * (isHero ? .28 : .62);
			const radScale = Math.sqrt(Math.max(.24, 1 - tiltX * tiltX * .32));
			let dx = tiltX;
			let dy = Math.cos(az) * radScale;
			let dz = Math.sin(az) * radScale;
			const len = Math.hypot(dx, dy, dz) || 1;
			dx /= len;
			dy /= len;
			dz /= len;
			aSpikeDir[i * 3 + 0] = dx;
			aSpikeDir[i * 3 + 1] = dy;
			aSpikeDir[i * 3 + 2] = dz;
			if (isHero) {
				aSpikeMeta[i * 4 + 0] = 5.45 + rng() * 2.15;
				aSpikeMeta[i * 4 + 1] = .132 + rng() * .052;
				aSpikeMeta[i * 4 + 2] = .85 + rng() * .35;
			} else if (isSecondary) {
				aSpikeMeta[i * 4 + 0] = 3.25 + rng() * 1.65;
				aSpikeMeta[i * 4 + 1] = .084 + rng() * .034;
				aSpikeMeta[i * 4 + 2] = .72 + rng() * .4;
			} else {
				aSpikeMeta[i * 4 + 0] = 1.55 + rng() * 1.25;
				aSpikeMeta[i * 4 + 1] = .054 + rng() * .024;
				aSpikeMeta[i * 4 + 2] = .56 + rng() * .42;
			}
			aSpikeMeta[i * 4 + 3] = (cluster / clusterCount + rng() * .14) % 1;
		} else {
			const j = i - omniCount;
			const isHeroJet = j % 3 === 0;
			const coneAz = j * 2.3999632 + (rng() - .5) * .18;
			const coneSpread = isHeroJet ? .06 + rng() * .24 : .14 + rng() * .34;
			let dx = 1;
			let dy = Math.cos(coneAz) * coneSpread;
			let dz = Math.sin(coneAz) * coneSpread;
			const len = Math.hypot(dx, dy, dz) || 1;
			dx /= len;
			dy /= len;
			dz /= len;
			aSpikeDir[i * 3 + 0] = dx;
			aSpikeDir[i * 3 + 1] = dy;
			aSpikeDir[i * 3 + 2] = dz;
			aSpikeMeta[i * 4 + 0] = isHeroJet ? 7.4 + rng() * 3.8 : 4.6 + rng() * 3.4;
			aSpikeMeta[i * 4 + 1] = isHeroJet ? .145 + rng() * .055 : .078 + rng() * .038;
			aSpikeMeta[i * 4 + 2] = isHeroJet ? 2.2 + rng() * 1.15 : 1.55 + rng() * 1.1;
			aSpikeMeta[i * 4 + 3] = (j / (count - omniCount) + rng() * .12) % 1;
		}
		geo.setAttribute("aSpikeDir", new three.InstancedBufferAttribute(aSpikeDir, 3));
		geo.setAttribute("aSpikeMeta", new three.InstancedBufferAttribute(aSpikeMeta, 4));
		return geo;
	}
	/**
	* Layer 28: 5 Bold Asymmetric Whip-Thin Ink-Beveled Razor Crescent Slash Blades (ZERO tangled yarn-ball hoops!)
	* Clean staggered radius hierarchy (R = 3.2..6.5u, strictly floor-safe!) spinning heavily and slicing cleanly away across 1.12s!
	*/
	function buildImpactShockArcsGeo() {
		const positions = [];
		const uvs = [];
		const aArcMeta = [];
		const indices = [];
		let vOffset = 0;
		const rings = [
			{
				radius: 1,
				halfW: .068,
				tiltY: .34,
				tiltZ: .22,
				idx: 0
			},
			{
				radius: .88,
				halfW: .062,
				tiltY: .96,
				tiltZ: -.44,
				idx: 1
			},
			{
				radius: .76,
				halfW: .056,
				tiltY: -.88,
				tiltZ: .52,
				idx: 2
			},
			{
				radius: .64,
				halfW: .052,
				tiltY: 1.26,
				tiltZ: .38,
				idx: 3
			},
			{
				radius: .52,
				halfW: .048,
				tiltY: -.46,
				tiltZ: -.76,
				idx: 4
			}
		];
		const segs = 48;
		const q = new three.Quaternion();
		const euler = new three.Euler();
		const vPos = new three.Vector3();
		for (const rg of rings) {
			euler.set(0, rg.tiltY, rg.tiltZ);
			q.setFromEuler(euler);
			for (let j = 0; j <= segs; j++) {
				const u = j / segs;
				const theta = u * Math.PI * 2;
				const cy = Math.cos(theta), cz = Math.sin(theta);
				for (let side = 0; side <= 1; side++) {
					const r = rg.radius + (side === 0 ? -rg.halfW : rg.halfW);
					vPos.set(0, r * cy, r * cz).applyQuaternion(q);
					positions.push(vPos.x, vPos.y, vPos.z);
					uvs.push(u, side);
					aArcMeta.push(rg.idx, rg.idx % 2 === 0 ? 1 : -1);
				}
			}
			for (let j = 0; j < segs; j++) {
				const i00 = vOffset + j * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i10, i01);
				indices.push(i10, i11, i01);
			}
			vOffset += 98;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aArcMeta", new three.Float32BufferAttribute(aArcMeta, 2));
		geo.setIndex(indices);
		return geo;
	}
	/**
	* Layer 29: Colossal 4-Shell Through-Target Over-Penetration Railgun & Exit Shock-Bell (1 Draw Call, 2,384 tris!)
	* Blasts a massive +15.2u piercing plasma lance, flared +13.2u exit shock-bell, counter-twisting drill wake, AND entry ricochet bell!
	*/
	function buildImpactPierceBlastConeGeo() {
		const positions = [];
		const uvs = [];
		const aShellId = [];
		const indices = [];
		let vOffset = 0;
		for (const sh of [
			{
				id: 0,
				xStart: .15,
				xEnd: 11.8,
				rStart: .34,
				rEnd: 4.45,
				curve: .68,
				rings: 9,
				segs: 24,
				spear: false
			},
			{
				id: 1,
				xStart: .25,
				xEnd: -4.6,
				rStart: .3,
				rEnd: 3.65,
				curve: .62,
				rings: 7,
				segs: 20,
				spear: false
			},
			{
				id: 2,
				xStart: -.85,
				xEnd: 13.8,
				rStart: .14,
				rEnd: 1.2,
				curve: .56,
				rings: 9,
				segs: 18,
				spear: true
			},
			{
				id: 3,
				xStart: .95,
				xEnd: 10.2,
				rStart: .46,
				rEnd: 2.7,
				curve: .76,
				rings: 7,
				segs: 18,
				spear: false
			}
		]) {
			const stride = sh.segs + 1;
			const isReverse = sh.xEnd < sh.xStart;
			for (let i = 0; i <= sh.rings; i++) {
				const u = i / sh.rings;
				const x = sh.xStart + (sh.xEnd - sh.xStart) * u;
				const rBase = sh.spear ? .05 + Math.sin(Math.pow(u, .58) * Math.PI) * sh.rEnd : sh.rStart + (sh.rEnd - sh.rStart) * Math.pow(u, sh.curve);
				for (let j = 0; j <= sh.segs; j++) {
					const v = j / sh.segs;
					const theta = v * Math.PI * 2;
					const r = rBase * (1 + (sh.spear ? .16 : .12) * Math.sin(theta * 8 + sh.id * 1.7) * Math.sin(u * Math.PI));
					positions.push(x, r * Math.cos(theta), r * Math.sin(theta));
					uvs.push(u, v);
					aShellId.push(sh.id);
				}
			}
			for (let i = 0; i < sh.rings; i++) for (let j = 0; j < sh.segs; j++) {
				const i00 = vOffset + i * stride + j;
				const i01 = i00 + 1;
				const i10 = vOffset + (i + 1) * stride + j;
				const i11 = i10 + 1;
				if (isReverse) {
					indices.push(i00, i10, i01);
					indices.push(i10, i11, i01);
				} else {
					indices.push(i00, i01, i10);
					indices.push(i10, i01, i11);
				}
			}
			vOffset += (sh.rings + 1) * stride;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aShellId", new three.Float32BufferAttribute(aShellId, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/**
	* Layer 30: Colossal 3D Shattered Dimensional Prism-Glass Fracture Web (3 Oblique Intersecting Planes, 1 Draw Call!)
	* Analytical 15-ray zigzag stress-cracks + 10 shatter chords (ZERO chicken-wire, ZERO stippling, floor-safe)!
	*/
	function buildImpactFractureGlassGeo() {
		const positions = [];
		const uvs = [];
		const aGlassPlane = [];
		const aRingEdge = [];
		const indices = [];
		let vOffset = 0;
		const half = 5.45;
		const segs = 12;
		const configs = [
			{
				id: 0,
				rotY: .38,
				rotZ: .18
			},
			{
				id: 1,
				rotY: -.78,
				rotZ: -.34
			},
			{
				id: 2,
				rotY: 1.18,
				rotZ: .52
			}
		];
		const q = new three.Quaternion();
		const e = new three.Euler();
		const vTmp = new three.Vector3();
		for (const cfg of configs) {
			e.set(0, cfg.rotY, cfg.rotZ);
			q.setFromEuler(e);
			for (let j = 0; j < segs; j++) {
				const ang = j / segs * Math.PI * 2;
				const ca = Math.cos(ang), sa = Math.sin(ang);
				vTmp.set(0, half * ca, half * sa).applyQuaternion(q);
				for (let edge = 0; edge < 2; edge++) {
					positions.push(vTmp.x, vTmp.y, vTmp.z);
					uvs.push(.5 + .5 * ca, .5 + .5 * sa);
					aGlassPlane.push(cfg.id);
					aRingEdge.push(edge);
				}
			}
			for (let j = 0; j < segs; j++) {
				const n = (j + 1) % segs;
				const i0 = vOffset + j * 2;
				const i1 = i0 + 1;
				const j0 = vOffset + n * 2;
				const j1 = j0 + 1;
				indices.push(i0, i1, j1);
				indices.push(i0, j1, j0);
			}
			vOffset += 24;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aGlassPlane", new three.Float32BufferAttribute(aGlassPlane, 1));
		geo.setAttribute("aRingEdge", new three.Float32BufferAttribute(aRingEdge, 1));
		geo.setIndex(indices);
		return geo;
	}
	/**
	* Layer 31: Jagged Spiky 3D Torn Anime Plasma Shock-Burst Crown (1 Draw Call, FrontSide!)
	* Custom welded indexed outward-CCW Y-pole manifold (ZERO IcosahedronGeometry, ZERO X-axis pole pinch, ZERO soap-bubble rim!).
	*/
	function buildImpactShockDomeGeo() {
		const positions = [];
		const uvs = [];
		const aDomeShell = [];
		const indices = [];
		let vOffset = 0;
		for (const sh of [{
			id: 0,
			radius: 1,
			rings: 16,
			segs: 28
		}, {
			id: 1,
			radius: .68,
			rings: 12,
			segs: 20
		}]) {
			const stride = sh.segs + 1;
			for (let i = 0; i <= sh.rings; i++) {
				const u = i / sh.rings;
				const phi = .04 + u * (Math.PI - .08);
				const cp = Math.cos(phi);
				const sp = Math.sin(phi);
				for (let j = 0; j <= sh.segs; j++) {
					const v = j / sh.segs;
					const theta = v * Math.PI * 2;
					const ct = Math.cos(theta);
					const st = Math.sin(theta);
					const r = sh.radius;
					positions.push(r * sp * ct, r * cp, r * sp * st);
					uvs.push(u, v);
					aDomeShell.push(sh.id);
				}
			}
			for (let i = 0; i < sh.rings; i++) for (let j = 0; j < sh.segs; j++) {
				const i00 = vOffset + i * stride + j;
				const i01 = i00 + 1;
				const i10 = vOffset + (i + 1) * stride + j;
				const i11 = i10 + 1;
				indices.push(i00, i01, i10);
				indices.push(i10, i01, i11);
			}
			vOffset += (sh.rings + 1) * stride;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aDomeShell", new three.Float32BufferAttribute(aDomeShell, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/**
	* Layer 32 (NEW): 180 Coherent Radial-Inward Rainbow Suction Speed-Needles (Act I Bow Overcharge!)
	* Points STRICTLY radially inward straight into the drawn arrowhead (ZERO crisscross pickup-sticks, strictly <=6.5u floor-safe!)
	*/
	function buildDrawChargeVortexGeo(rng, count = 180) {
		const geo = buildInstancedQuadGeo(count);
		const aChDir = new Float32Array(count * 3);
		const aChMeta = new Float32Array(count * 4);
		const aChMisc = new Float32Array(count * 4);
		const golden = 2.399963229728653;
		for (let i = 0; i < count; i++) {
			const u = (i + .5) / count;
			const isHero = i % 3 === 0;
			const phi = Math.acos(1 - 2 * u);
			const theta = i * golden;
			let dx = Math.cos(phi) * 1.06;
			let dy = Math.sin(phi) * Math.cos(theta) * .84;
			let dz = Math.sin(phi) * Math.sin(theta);
			const dLen = Math.hypot(dx, dy, dz) || 1;
			dx /= dLen;
			dy /= dLen;
			dz /= dLen;
			aChDir[i * 3 + 0] = dx;
			aChDir[i * 3 + 1] = dy;
			aChDir[i * 3 + 2] = dz;
			aChMeta[i * 4 + 0] = (i / count + rng() * .17) % 1;
			aChMeta[i * 4 + 1] = isHero ? 4.7 + rng() * 1.45 : 2.75 + rng() * 2.55;
			aChMeta[i * 4 + 2] = isHero ? 1.95 + rng() * .95 : 1.1 + rng() * .85;
			aChMeta[i * 4 + 3] = isHero ? .082 + rng() * .042 : .042 + rng() * .032;
			aChMisc[i * 4 + 0] = (i / count + rng() * .14) % 1;
			aChMisc[i * 4 + 1] = i % 2 === 0 ? 1 : -1;
			aChMisc[i * 4 + 2] = isHero ? 1.5 + rng() * .65 : 1.1 + rng() * .75;
			aChMisc[i * 4 + 3] = i / count;
		}
		geo.setAttribute("aChDir", new three.InstancedBufferAttribute(aChDir, 3));
		geo.setAttribute("aChMeta", new three.InstancedBufferAttribute(aChMeta, 4));
		geo.setAttribute("aChMisc", new three.InstancedBufferAttribute(aChMisc, 4));
		return geo;
	}
	/**
	* Layer 33 (NEW): Explosive Act I Bow Muzzle Sonic-Boom Launch Blast (1 Draw Call, parented to bowAnchor!)
	* Combines flared jagged plasma speed-spear cone + twin RAZOR-THIN jagged muzzle Mach shock-arcs + tapered cross-flash!
	*/
	function buildLaunchMuzzleBlastGeo() {
		const positions = [];
		const uvs = [];
		const aBlastPart = [];
		const indices = [];
		let vOffset = 0;
		const rings = 16;
		const segs = 36;
		const stride = 37;
		for (let i = 0; i <= rings; i++) {
			const u = i / rings;
			const x = -1.85 + u * 7.6;
			const r = .18 + Math.pow(u, .72) * 2.25;
			for (let j = 0; j <= segs; j++) {
				const v = j / segs;
				const theta = v * Math.PI * 2;
				const flute = 1 + .16 * Math.sin(theta * 10) * Math.sin(u * Math.PI);
				positions.push(x, r * flute * Math.cos(theta), r * flute * Math.sin(theta));
				uvs.push(u, v);
				aBlastPart.push(0);
			}
		}
		for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
			const i00 = vOffset + i * stride + j;
			const i01 = i00 + 1;
			const i10 = vOffset + (i + 1) * stride + j;
			const i11 = i10 + 1;
			indices.push(i00, i01, i10);
			indices.push(i10, i01, i11);
		}
		vOffset += 629;
		const rConfigs = [{
			part: 1,
			x: -1.65,
			rIn: .94,
			rOut: 1
		}, {
			part: 2,
			x: -.3,
			rIn: .952,
			rOut: 1
		}];
		const rSegs = 64;
		for (const rc of rConfigs) {
			for (let j = 0; j <= rSegs; j++) {
				const u = j / rSegs;
				const theta = u * Math.PI * 2;
				const cy = Math.cos(theta), cz = Math.sin(theta);
				positions.push(rc.x, rc.rIn * cy, rc.rIn * cz);
				uvs.push(u, 0);
				aBlastPart.push(rc.part);
				positions.push(rc.x, rc.rOut * cy, rc.rOut * cz);
				uvs.push(u, 1);
				aBlastPart.push(rc.part);
			}
			for (let j = 0; j < rSegs; j++) {
				const i00 = vOffset + j * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i10, i01);
				indices.push(i10, i11, i01);
			}
			vOffset += 130;
		}
		const halfX = 8.4;
		const halfY = 5.4;
		const corners = [
			[
				-8.4,
				-5.4,
				0
			],
			[
				halfX,
				-5.4,
				0
			],
			[
				halfX,
				halfY,
				0
			],
			[
				-8.4,
				halfY,
				0
			]
		];
		const uvPts = [
			[0, 0],
			[1, 0],
			[1, 1],
			[0, 1]
		];
		for (let i = 0; i < 4; i++) {
			positions.push(corners[i][0], corners[i][1], corners[i][2]);
			uvs.push(uvPts[i][0], uvPts[i][1]);
			aBlastPart.push(3);
		}
		indices.push(vOffset + 0, vOffset + 1, vOffset + 2);
		indices.push(vOffset + 0, vOffset + 2, vOffset + 3);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aBlastPart", new three.Float32BufferAttribute(aBlastPart, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	/**
	* Layer 34: 2 Epicenter Saturn Blades + 3 Hierarchical Razor-Thin 3D Conical Through-Target Sonic Shockwave Collars (1 Draw Call, 560 tris!)
	* Blasts 3 sleek, razor-sharp swept Mach shock-collars (R = 6.4u -> 4.3u -> 2.4u) straight through & past the target (+2.4u -> +13.6u, strictly floor-safe!)
	*/
	function buildImpactSupernovaRingsGeo() {
		const positions = [];
		const uvs = [];
		const aRingId = [];
		const indices = [];
		let vOffset = 0;
		const configs = [
			{
				id: 0,
				horizontal: true,
				rIn: .88,
				rOut: 1,
				xIn: 0,
				xOut: 0,
				rx: .36,
				ry: 0,
				rz: .14
			},
			{
				id: 1,
				horizontal: false,
				rIn: .89,
				rOut: 1,
				xIn: 0,
				xOut: 0,
				rx: .44,
				ry: .62,
				rz: .32
			},
			{
				id: 2,
				horizontal: false,
				rIn: .72,
				rOut: 1,
				xIn: .28,
				xOut: -.92,
				rx: 0,
				ry: 0,
				rz: 0
			},
			{
				id: 3,
				horizontal: false,
				rIn: .74,
				rOut: 1,
				xIn: .26,
				xOut: -.86,
				rx: 0,
				ry: 0,
				rz: 0
			},
			{
				id: 4,
				horizontal: false,
				rIn: .76,
				rOut: 1,
				xIn: .24,
				xOut: -.8,
				rx: 0,
				ry: 0,
				rz: 0
			}
		];
		const segs = 44;
		const q = new three.Quaternion();
		const euler = new three.Euler();
		const vPos = new three.Vector3();
		for (const cfg of configs) {
			euler.set(cfg.rx, cfg.ry, cfg.rz);
			q.setFromEuler(euler);
			for (let j = 0; j <= segs; j++) {
				const u = j / segs;
				const theta = u * Math.PI * 2;
				const ca = Math.cos(theta), sa = Math.sin(theta);
				if (cfg.horizontal) vPos.set(cfg.rIn * ca, 0, cfg.rIn * sa).applyQuaternion(q);
				else vPos.set(cfg.xIn, cfg.rIn * ca, cfg.rIn * sa).applyQuaternion(q);
				positions.push(vPos.x, vPos.y, vPos.z);
				uvs.push(u, 0);
				aRingId.push(cfg.id);
				if (cfg.horizontal) vPos.set(cfg.rOut * ca, 0, cfg.rOut * sa).applyQuaternion(q);
				else vPos.set(cfg.xOut, cfg.rOut * ca, cfg.rOut * sa).applyQuaternion(q);
				positions.push(vPos.x, vPos.y, vPos.z);
				uvs.push(u, 1);
				aRingId.push(cfg.id);
			}
			for (let j = 0; j < segs; j++) {
				const i00 = vOffset + j * 2;
				const i01 = i00 + 1;
				const i10 = i00 + 2;
				const i11 = i00 + 3;
				indices.push(i00, i10, i01);
				indices.push(i10, i11, i01);
			}
			vOffset += 90;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aRingId", new three.Float32BufferAttribute(aRingId, 1));
		geo.setIndex(indices);
		return geo;
	}
	const _PRIMARY_RIBBON_SPECS = [
		{
			azimuth: .12,
			startX: -1.16,
			length: 8.15,
			startRadius: .12,
			endRadius: 3.15,
			flarePower: .84,
			width: .56,
			camber: .36,
			rollBase: .25,
			rollTwist: 1.4,
			curveCycles: 1.48,
			curvePhase: .3,
			curveAmp: 1.08,
			helicalTwist: .45,
			hueStart: .98,
			hueEnd: .18,
			wavePhase: 0,
			waveFreq: 1,
			waveAmp: 1.08,
			seed: .11
		},
		{
			azimuth: 1.02,
			startX: -1.26,
			length: 8.55,
			startRadius: .14,
			endRadius: 3.45,
			flarePower: .82,
			width: .54,
			camber: .38,
			rollBase: .9,
			rollTwist: -1.45,
			curveCycles: 1.38,
			curvePhase: 1.6,
			curveAmp: 1.15,
			helicalTwist: -.42,
			hueStart: .16,
			hueEnd: .36,
			wavePhase: 1,
			waveFreq: .92,
			waveAmp: 1.14,
			seed: .23
		},
		{
			azimuth: 1.92,
			startX: -1.14,
			length: 7.9,
			startRadius: .13,
			endRadius: 3,
			flarePower: .9,
			width: .5,
			camber: .34,
			rollBase: -.4,
			rollTwist: 1.65,
			curveCycles: 1.54,
			curvePhase: 2.7,
			curveAmp: 1.02,
			helicalTwist: .48,
			hueStart: .34,
			hueEnd: .54,
			wavePhase: 2.1,
			waveFreq: 1.06,
			waveAmp: 1.02,
			seed: .37
		},
		{
			azimuth: 2.82,
			startX: -1.24,
			length: 8.45,
			startRadius: .14,
			endRadius: 3.35,
			flarePower: .86,
			width: .54,
			camber: .36,
			rollBase: 1.25,
			rollTwist: -1.55,
			curveCycles: 1.44,
			curvePhase: 3.8,
			curveAmp: 1.12,
			helicalTwist: -.46,
			hueStart: .5,
			hueEnd: .72,
			wavePhase: 3.1,
			waveFreq: .9,
			waveAmp: 1.16,
			seed: .49
		},
		{
			azimuth: 3.74,
			startX: -1.2,
			length: 8.2,
			startRadius: .13,
			endRadius: 3.18,
			flarePower: .88,
			width: .52,
			camber: .35,
			rollBase: .45,
			rollTwist: 1.5,
			curveCycles: 1.48,
			curvePhase: 4.9,
			curveAmp: 1.06,
			helicalTwist: .4,
			hueStart: .7,
			hueEnd: .92,
			wavePhase: 4.2,
			waveFreq: .98,
			waveAmp: 1.08,
			seed: .61
		},
		{
			azimuth: 4.64,
			startX: -1.18,
			length: 8.35,
			startRadius: .12,
			endRadius: 3.25,
			flarePower: .84,
			width: .56,
			camber: .36,
			rollBase: -.8,
			rollTwist: -1.55,
			curveCycles: 1.4,
			curvePhase: 5.7,
			curveAmp: 1.12,
			helicalTwist: -.48,
			hueStart: .86,
			hueEnd: 1.08,
			wavePhase: 5,
			waveFreq: .94,
			waveAmp: 1.12,
			seed: .73
		},
		{
			azimuth: 5.52,
			startX: -1.22,
			length: 7.8,
			startRadius: .13,
			endRadius: 2.95,
			flarePower: .88,
			width: .48,
			camber: .32,
			rollBase: .65,
			rollTwist: 1.42,
			curveCycles: 1.58,
			curvePhase: 1.1,
			curveAmp: 1,
			helicalTwist: .38,
			hueStart: .08,
			hueEnd: .28,
			wavePhase: .6,
			waveFreq: 1.1,
			waveAmp: 1,
			seed: .86
		},
		{
			azimuth: .56,
			startX: -1.48,
			length: 8.65,
			startRadius: .2,
			endRadius: 3.85,
			flarePower: 1.02,
			width: .44,
			camber: .38,
			rollBase: 1.1,
			rollTwist: 1.75,
			curveCycles: 1.28,
			curvePhase: 2,
			curveAmp: 1.24,
			helicalTwist: .52,
			hueStart: .22,
			hueEnd: .46,
			wavePhase: 1.6,
			waveFreq: .86,
			waveAmp: 1.24,
			seed: .19
		},
		{
			azimuth: 1.46,
			startX: -1.42,
			length: 8.4,
			startRadius: .2,
			endRadius: 3.7,
			flarePower: .98,
			width: .4,
			camber: .36,
			rollBase: -.6,
			rollTwist: -1.7,
			curveCycles: 1.34,
			curvePhase: 3.2,
			curveAmp: 1.18,
			helicalTwist: -.5,
			hueStart: .02,
			hueEnd: .22,
			wavePhase: 2.8,
			waveFreq: .9,
			waveAmp: 1.18,
			seed: .31
		},
		{
			azimuth: 2.38,
			startX: -1.52,
			length: 8.75,
			startRadius: .18,
			endRadius: 3.95,
			flarePower: 1.06,
			width: .46,
			camber: .38,
			rollBase: .35,
			rollTwist: 1.7,
			curveCycles: 1.26,
			curvePhase: 4.4,
			curveAmp: 1.28,
			helicalTwist: .48,
			hueStart: .88,
			hueEnd: 1.12,
			wavePhase: 3.9,
			waveFreq: .84,
			waveAmp: 1.26,
			seed: .43
		},
		{
			azimuth: 3.28,
			startX: -1.46,
			length: 8.3,
			startRadius: .2,
			endRadius: 3.6,
			flarePower: 1,
			width: .38,
			camber: .34,
			rollBase: 1.4,
			rollTwist: -1.8,
			curveCycles: 1.36,
			curvePhase: 5.3,
			curveAmp: 1.16,
			helicalTwist: -.48,
			hueStart: .26,
			hueEnd: .44,
			wavePhase: 4.9,
			waveFreq: .88,
			waveAmp: 1.2,
			seed: .55
		},
		{
			azimuth: 4.18,
			startX: -1.5,
			length: 8.6,
			startRadius: .18,
			endRadius: 3.8,
			flarePower: 1.04,
			width: .42,
			camber: .37,
			rollBase: -.2,
			rollTwist: 1.75,
			curveCycles: 1.3,
			curvePhase: .8,
			curveAmp: 1.22,
			helicalTwist: .46,
			hueStart: .46,
			hueEnd: .68,
			wavePhase: .5,
			waveFreq: .86,
			waveAmp: 1.22,
			seed: .67
		},
		{
			azimuth: 5.08,
			startX: -1.4,
			length: 8.25,
			startRadius: .2,
			endRadius: 3.55,
			flarePower: .96,
			width: .4,
			camber: .34,
			rollBase: .95,
			rollTwist: -1.6,
			curveCycles: 1.38,
			curvePhase: 1.9,
			curveAmp: 1.14,
			helicalTwist: -.44,
			hueStart: .76,
			hueEnd: .98,
			wavePhase: 1.5,
			waveFreq: .9,
			waveAmp: 1.16,
			seed: .79
		},
		{
			azimuth: 5.96,
			startX: -1.45,
			length: 8.5,
			startRadius: .19,
			endRadius: 3.75,
			flarePower: 1.02,
			width: .42,
			camber: .36,
			rollBase: -.8,
			rollTwist: 1.6,
			curveCycles: 1.32,
			curvePhase: 3,
			curveAmp: 1.2,
			helicalTwist: .48,
			hueStart: .1,
			hueEnd: .3,
			wavePhase: 2.5,
			waveFreq: .88,
			waveAmp: 1.22,
			seed: .91
		}
	];
	function _setBounds(geo, cx, r) {
		geo.boundingSphere = new three.Sphere(new three.Vector3(cx, 0, 0), r);
		return geo;
	}
	let _staticGeoEntry = null;
	function _acquireStaticGeos() {
		if (!_staticGeoEntry) {
			const shockCount = 7;
			const shockGeo = toInstancedGeo(buildShockRingGeo(), shockCount);
			const shockPhaseAttr = new Float32Array(shockCount);
			for (let i = 0; i < shockCount; i++) shockPhaseAttr[i] = i / shockCount;
			shockGeo.setAttribute("aRingPhase", new three.InstancedBufferAttribute(shockPhaseAttr, 1));
			_staticGeoEntry = {
				geos: {
					core: _setBounds(buildCoreSpindleGeo(), 0, 12),
					arrowhead: _setBounds(buildCrystalArrowheadGeo(), 0, 12),
					vanes: _setBounds(buildSweptPrismVanesGeo(), 0, 12),
					halo: _setBounds(buildCelestialHaloGeo(), 0, 12),
					flares: _setBounds(buildNeedleStarFlaresGeo(), 0, 12),
					braid: _setBounds(buildBraidedHelixShaftGeo(), 0, 12),
					primaryRib: _setBounds(buildRibbonBouquetGeo(_PRIMARY_RIBBON_SPECS, {
						lengthSegs: 34,
						crossSegs: 2
					}), -1.5, 18.5),
					slip: _setBounds(buildSlipstreamConesGeo(), 0, 12),
					shock: _setBounds(shockGeo, 0, 13.5),
					astrolabe: _setBounds(buildAstrolabeRingsGeo(), -4, 14.5),
					comet: _setBounds(buildCometOrbitsGeo(), 0, 16.5),
					aperture: _setBounds(buildPrismApertureGeo(), 0, 16.5),
					bow: _setBounds(buildCelestialLightBowGeo(), -4, 14.5),
					bowstring: _setBounds(buildCelestialBowstringGeo(), -4, 14.5),
					impactFlash: _setBounds(buildImpactCoreFlashGeo(), 0, 17.5),
					shockArc: _setBounds(buildImpactShockArcsGeo(), 3.5, 16.5),
					pierceCone: _setBounds(buildImpactPierceBlastConeGeo(), 3.5, 16.5),
					fractureGlass: _setBounds(buildImpactFractureGlassGeo(), 3.5, 16.5),
					shockDome: _setBounds(buildImpactShockDomeGeo(), 3.5, 16.5),
					launchBlast: _setBounds(buildLaunchMuzzleBlastGeo(), -4, 14.5),
					supernovaRings: _setBounds(buildImpactSupernovaRingsGeo(), 3.5, 16.5)
				},
				refCount: 0
			};
		}
		_staticGeoEntry.refCount++;
		return _staticGeoEntry.geos;
	}
	function _releaseStaticGeos() {
		if (!_staticGeoEntry) return;
		_staticGeoEntry.refCount--;
		if (_staticGeoEntry.refCount <= 0) {
			for (const g of Object.values(_staticGeoEntry.geos)) g.dispose();
			_staticGeoEntry = null;
		}
	}
	const _seededGeoCache = /* @__PURE__ */ new Map();
	function _acquireSeededGeos(seed) {
		const seedKey = seed >>> 0 || 1;
		let entry = _seededGeoCache.get(seedKey);
		if (!entry) {
			const rng = createRng(seedKey);
			const goldenAngle = 2.399963229728653;
			const veilSpecs = [];
			for (let i = 0; i < 9; i++) {
				const az = i / 9 * Math.PI * 2 + .34 + (rng() - .5) * .16;
				const h0 = (i / 9 + .06) % 1;
				veilSpecs.push({
					azimuth: az,
					startX: -1.75 - rng() * .55,
					length: 7.8 + rng() * 1.35,
					startRadius: .38 + rng() * .15,
					endRadius: 3.7 + rng() * .95,
					flarePower: .92 + rng() * .2,
					width: .34 + rng() * .16,
					camber: .26,
					rollBase: rng() * Math.PI,
					rollTwist: (i % 2 === 0 ? 1 : -1) * (1.7 + rng() * 1),
					curveCycles: 1.48 + rng() * .38,
					curvePhase: rng() * 6.28,
					curveAmp: .98 + rng() * .36,
					helicalTwist: (i % 2 === 0 ? 1 : -1) * (.44 + rng() * .3),
					hueStart: h0,
					hueEnd: h0 + .24 + rng() * .1,
					wavePhase: i * .68 + rng() * .5,
					waveFreq: 1 + rng() * .22,
					waveAmp: 1.18 + rng() * .24,
					seed: (i + 1) * .097
				});
			}
			const veilRibGeo = buildRibbonBouquetGeo(veilSpecs, {
				lengthSegs: 28,
				crossSegs: 2
			});
			const darkSpecs = [];
			for (let i = 0; i < 7; i++) {
				const az = i / 7 * Math.PI * 2 + .42;
				const h0 = (i / 7 + .68) % 1;
				darkSpecs.push({
					azimuth: az,
					startX: -1.65 - rng() * .35,
					length: 7.45 + rng() * 1.05,
					startRadius: .24,
					endRadius: 3.1 + rng() * .75,
					flarePower: .94,
					width: .64 + rng() * .16,
					camber: .24,
					rollBase: rng() * Math.PI,
					rollTwist: (i % 2 === 0 ? -1 : 1) * 1.25,
					curveCycles: 1.35,
					curvePhase: i * .9,
					curveAmp: .88,
					helicalTwist: (i % 2 === 0 ? -1 : 1) * .36,
					hueStart: h0,
					hueEnd: h0 + .18,
					wavePhase: i * .88 + .4,
					waveFreq: .9,
					waveAmp: .94,
					seed: .5 + i * .13
				});
			}
			const darkRibGeo = buildRibbonBouquetGeo(darkSpecs, {
				lengthSegs: 26,
				crossSegs: 2
			});
			const threadSpecs = [];
			for (let i = 0; i < 9; i++) {
				const az = i / 9 * Math.PI * 2 + .18 + (rng() - .5) * .2;
				const h0 = i / 9 % 1;
				threadSpecs.push({
					azimuth: az,
					startX: -.9 - rng() * .55,
					length: 8.1 + rng() * 1.25,
					endRadius: 3.35 + rng() * 1.1,
					flarePower: .9 + rng() * .18,
					curveCycles: 1.12 + rng() * .36,
					curvePhase: rng() * 6.28,
					curveAmp: .62 + rng() * .36,
					helicalTwist: (i % 2 === 0 ? 1 : -1) * (.48 + rng() * .28),
					width: .032 + rng() * .012,
					wavePhase: i * .72 + rng() * .5,
					waveFreq: 1.05 + rng() * .22,
					waveAmp: 1.08 + rng() * .22,
					hueStart: h0,
					hueEnd: h0 + .28,
					seed: .04 + i * .103
				});
			}
			const threadGeo = buildAnalyticThreadsGeo(threadSpecs, 48);
			const curtainGeo = buildAuroraCurtainsGeo(rng);
			const hollowStarMax = 26;
			const hollowStarGeo = buildInstancedQuadGeo(hollowStarMax);
			const hsAnchor = /* @__PURE__ */ new Float32Array(78);
			const hsMeta = /* @__PURE__ */ new Float32Array(104);
			for (let i = 0; i < hollowStarMax; i++) {
				const rank = i / hollowStarMax;
				const driftSlot = (i + .25 + rng() * .5) / hollowStarMax;
				const r0 = 1.3 + i % 3 * 1.15 + rng() * .95;
				const az0 = i * goldenAngle + (rng() - .5) * .25;
				hsAnchor[i * 3 + 0] = driftSlot;
				hsAnchor[i * 3 + 1] = r0;
				hsAnchor[i * 3 + 2] = az0;
				hsMeta[i * 4 + 0] = .28 + (i % 4 === 0 ? .28 : rng() * .22);
				hsMeta[i * 4 + 1] = (i % 2 === 0 ? -1 : 1) * (.24 + rng() * .45);
				hsMeta[i * 4 + 2] = rng() * Math.PI * 2;
				hsMeta[i * 4 + 3] = rank;
			}
			hollowStarGeo.setAttribute("aAnchor", new three.InstancedBufferAttribute(hsAnchor, 3));
			hollowStarGeo.setAttribute("aMeta", new three.InstancedBufferAttribute(hsMeta, 4));
			const sparkMax = 64;
			const sparkGeo = buildInstancedQuadGeo(sparkMax);
			const spAnchor = /* @__PURE__ */ new Float32Array(192);
			const spMeta = /* @__PURE__ */ new Float32Array(256);
			for (let i = 0; i < sparkMax; i++) {
				spAnchor[i * 3 + 0] = (i + rng()) / sparkMax;
				spAnchor[i * 3 + 1] = .65 + rng() * 4.1;
				spAnchor[i * 3 + 2] = i * goldenAngle + rng() * .35;
				spMeta[i * 4 + 0] = .17 + rng() * .26;
				spMeta[i * 4 + 1] = 2.6 + rng() * 4.2;
				spMeta[i * 4 + 2] = rng() * Math.PI * 2;
				spMeta[i * 4 + 3] = i / sparkMax;
			}
			sparkGeo.setAttribute("aAnchor", new three.InstancedBufferAttribute(spAnchor, 3));
			sparkGeo.setAttribute("aMeta", new three.InstancedBufferAttribute(spMeta, 4));
			const moteMax = 210;
			const moteGeo = buildInstancedQuadGeo(moteMax);
			const mtSeed = /* @__PURE__ */ new Float32Array(840);
			const mtMisc = /* @__PURE__ */ new Float32Array(630);
			for (let i = 0; i < moteMax; i++) {
				mtSeed[i * 4 + 0] = rng() * Math.PI * 2;
				mtSeed[i * 4 + 1] = .55 + rng() * 3.85;
				mtSeed[i * 4 + 2] = .12 + rng() * .14;
				mtSeed[i * 4 + 3] = i / moteMax;
				mtMisc[i * 3 + 0] = rng();
				mtMisc[i * 3 + 1] = .038 + rng() * .07;
				mtMisc[i * 3 + 2] = rng() * Math.PI * 2;
			}
			moteGeo.setAttribute("aSeed", new three.InstancedBufferAttribute(mtSeed, 4));
			moteGeo.setAttribute("aMisc", new three.InstancedBufferAttribute(mtMisc, 3));
			const stippleGeo = buildChromaticBrushAuraGeo(rng);
			const petalMax = 64;
			const petalGeo = buildInstancedQuadGeo(petalMax);
			const ptAnchor = /* @__PURE__ */ new Float32Array(256);
			const ptMeta = /* @__PURE__ */ new Float32Array(256);
			for (let i = 0; i < petalMax; i++) {
				ptAnchor[i * 4 + 0] = i * goldenAngle + rng() * .35;
				ptAnchor[i * 4 + 1] = 1.4 + rng() * 3.25;
				ptAnchor[i * 4 + 2] = .09 + rng() * .11;
				ptAnchor[i * 4 + 3] = i / petalMax;
				ptMeta[i * 4 + 0] = rng();
				ptMeta[i * 4 + 1] = .18 + rng() * .25;
				ptMeta[i * 4 + 2] = (i % 2 === 0 ? -1 : 1) * (1 + rng() * 1.8);
				ptMeta[i * 4 + 3] = rng() * Math.PI * 2;
			}
			petalGeo.setAttribute("aAnchor", new three.InstancedBufferAttribute(ptAnchor, 4));
			petalGeo.setAttribute("aMeta", new three.InstancedBufferAttribute(ptMeta, 4));
			const shardCount = 180;
			const shardGeo = toInstancedGeo(buildDiamondShardGeo(), shardCount);
			const shInit = /* @__PURE__ */ new Float32Array(720);
			const shMeta = /* @__PURE__ */ new Float32Array(720);
			for (let i = 0; i < shardCount; i++) {
				const u = i / shardCount;
				const isThroughSpray = i % 2 === 0 && i < 162;
				shInit[i * 4 + 0] = isThroughSpray ? .1 + rng() * 1.4 : -1.1 + u * 1.4;
				shInit[i * 4 + 1] = i * goldenAngle + (rng() - .5) * .26;
				const isHero = i % 5 === 0;
				if (isThroughSpray) {
					shInit[i * 4 + 2] = isHero ? 2.55 + rng() * 1.4 : 1.2 + rng() * 2.15;
					shInit[i * 4 + 3] = isHero ? 6.2 + rng() * 2.8 : 3.6 + rng() * 3.8;
				} else {
					shInit[i * 4 + 2] = isHero ? 3.85 + rng() * 1.1 : 2.1 + rng() * 2.35;
					shInit[i * 4 + 3] = (rng() - .62) * 13.2;
				}
				shMeta[i * 4 + 0] = isHero ? 1.32 + rng() * .72 : .56 + rng() * .58;
				shMeta[i * 4 + 1] = (u + rng() * .16) % 1;
				shMeta[i * 4 + 2] = (i % 2 === 0 ? 1 : -1) * (3.6 + rng() * 4.8);
				shMeta[i * 4 + 3] = .78 + rng() * .21;
			}
			shardGeo.setAttribute("aShInit", new three.InstancedBufferAttribute(shInit, 4));
			shardGeo.setAttribute("aShMeta", new three.InstancedBufferAttribute(shMeta, 4));
			const windGeo = buildFlightWindLinesGeo(rng, 120);
			const spikeGeo = buildImpactRadialSpikesGeo(rng, 116);
			const chargeVortexGeo = buildDrawChargeVortexGeo(rng, 180);
			entry = {
				geos: {
					veilRib: _setBounds(veilRibGeo, -1.5, 18.5),
					darkRib: _setBounds(darkRibGeo, -1.5, 18.5),
					thread: _setBounds(threadGeo, -1.5, 18.5),
					curtain: _setBounds(curtainGeo, -1.5, 18.5),
					hollowStar: _setBounds(hollowStarGeo, -1.5, 18.5),
					spark: _setBounds(sparkGeo, -1.5, 18.5),
					mote: _setBounds(moteGeo, -1.5, 18.5),
					stipple: _setBounds(stippleGeo, -1.5, 18.5),
					petal: _setBounds(petalGeo, -1.5, 18.5),
					shard: _setBounds(shardGeo, 3.5, 16.5),
					wind: _setBounds(windGeo, -1.5, 18.5),
					spike: _setBounds(spikeGeo, 3.5, 16.5),
					chargeVortex: _setBounds(chargeVortexGeo, -4, 14.5)
				},
				refCount: 0
			};
			_seededGeoCache.set(seedKey, entry);
		}
		entry.refCount++;
		return entry.geos;
	}
	function _releaseSeededGeos(seed) {
		const seedKey = seed >>> 0 || 1;
		const entry = _seededGeoCache.get(seedKey);
		if (!entry) return;
		entry.refCount--;
		if (entry.refCount <= 0) {
			for (const g of Object.values(entry.geos)) g.dispose();
			_seededGeoCache.delete(seedKey);
		}
	}
	const _retainedWarmupSeeds = /* @__PURE__ */ new Set();
	let _retainedWarmupActive = false;
	const GLOW_FULLSCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
	const GLOW_EXTRACT_QUARTER_FRAG = `
uniform sampler2D tInput;
uniform vec2 uSampleOffset;
varying vec2 vUv;

vec3 extractBright(vec3 raw) {
  vec3 c = vec3(
    (raw.r >= 0.0 && raw.r < 65000.0) ? raw.r : 0.0,
    (raw.g >= 0.0 && raw.g < 65000.0) ? raw.g : 0.0,
    (raw.b >= 0.0 && raw.b < 65000.0) ? raw.b : 0.0
  );
  float peak = max(c.r, max(c.g, c.b));
  float w = smoothstep(0.24, 0.78, peak);
  vec3 capped = c / (1.0 + max(0.0, peak - 1.05) * 0.62);
  // Bounded strictly in [0, 1.613]; pack *0.5 into RGBA8 [0, 0.807] -> 50% less blur VRAM bandwidth with zero clipping!
  return capped * (w * 0.5);
}

void main() {
  vec2 o = uSampleOffset;
  vec3 sum =
    extractBright(texture2D(tInput, vUv + vec2(-o.x, -o.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2( o.x, -o.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2(-o.x,  o.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2( o.x,  o.y)).rgb);
  gl_FragColor = vec4(max(sum * 0.25, vec3(0.0)), 1.0);
}
`;
	const GLOW_BLUR_DOWN_FRAG = `
uniform sampler2D tInput;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec2 d = uStep;
  vec3 sum = texture2D(tInput, vUv).rgb * 0.24;
  sum += (texture2D(tInput, vUv + vec2( d.x, 0.0)).rgb
        + texture2D(tInput, vUv + vec2(-d.x, 0.0)).rgb
        + texture2D(tInput, vUv + vec2(0.0,  d.y)).rgb
        + texture2D(tInput, vUv + vec2(0.0, -d.y)).rgb) * 0.125;
  sum += (texture2D(tInput, vUv + vec2( d.x,  d.y)).rgb
        + texture2D(tInput, vUv + vec2(-d.x,  d.y)).rgb
        + texture2D(tInput, vUv + vec2( d.x, -d.y)).rgb
        + texture2D(tInput, vUv + vec2(-d.x, -d.y)).rgb) * 0.065;
  gl_FragColor = vec4(max(sum, vec3(0.0)), 1.0);
}
`;
	const GLOW_COMPOSITE_FRAG = `
uniform sampler2D tBase;
uniform sampler2D tTight;
uniform sampler2D tMid;
uniform sampler2D tWide;
uniform float uGlowStrength;
varying vec2 vUv;

vec3 sanitize(vec3 c) {
  return vec3(
    (c.r >= 0.0 && c.r < 65000.0) ? c.r : 0.0,
    (c.g >= 0.0 && c.g < 65000.0) ? c.g : 0.0,
    (c.b >= 0.0 && c.b < 65000.0) ? c.b : 0.0
  );
}

void main() {
  vec3 base = sanitize(texture2D(tBase, vUv).rgb);
  vec3 col = base;
  if (uGlowStrength > 0.001) {
    // Unpack *2.0 from RGBA8 blur pyramid -> exact linear HDR bloom range [0, 2.0]
    vec3 glow =
      texture2D(tTight, vUv).rgb * 0.96 +
      texture2D(tMid, vUv).rgb * 0.48 +
      texture2D(tWide, vUv).rgb * 0.14;
    col += glow * uGlowStrength;
  }

  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.94) {
    float compressed = 0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 0.78);
    col *= compressed / maxC;
  }

  col = clamp(col, 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;
	function resolveGlowTargetType(renderer) {
		const gl = renderer && typeof renderer.getContext === "function" ? renderer.getContext() : null;
		if (!gl) return three.UnsignedByteType;
		if (Boolean(renderer.capabilities?.isWebGL2)) return Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")) ? three.HalfFloatType : three.UnsignedByteType;
		return Boolean(gl.getExtension("OES_texture_half_float") && gl.getExtension("EXT_color_buffer_half_float") && gl.getExtension("OES_texture_half_float_linear")) ? three.HalfFloatType : three.UnsignedByteType;
	}
	function createGlowDepthTarget(w, h, type) {
		const rt = new three.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
			type,
			format: three.RGBAFormat,
			minFilter: three.LinearFilter,
			magFilter: three.LinearFilter,
			depthBuffer: true,
			stencilBuffer: false
		});
		rt.texture.colorSpace = three.LinearSRGBColorSpace;
		return rt;
	}
	function createGlowColorTarget(w, h, type) {
		const rt = new three.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
			type,
			format: three.RGBAFormat,
			minFilter: three.LinearFilter,
			magFilter: three.LinearFilter,
			depthBuffer: false,
			stencilBuffer: false
		});
		rt.texture.colorSpace = three.LinearSRGBColorSpace;
		return rt;
	}
	var RainbowArrowGlowPipeline = class {
		constructor(renderer, width, height) {
			this.renderer = renderer;
			this.targetType = resolveGlowTargetType(renderer);
			this.quadScene = new three.Scene();
			this.quadCamera = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
			this.quadGeo = new three.PlaneGeometry(2, 2);
			this._savedClearColor = new three.Color();
			this._savedViewport = new three.Vector4();
			this._savedScissor = new three.Vector4();
			this._backdropObjects = [];
			this._savedVis = [];
			this.extractQuarterMat = new three.ShaderMaterial({
				vertexShader: GLOW_FULLSCREEN_VERT,
				fragmentShader: GLOW_EXTRACT_QUARTER_FRAG,
				uniforms: {
					tInput: { value: null },
					uSampleOffset: { value: new three.Vector2(1 / 1920, 1 / 1080) }
				},
				depthTest: false,
				depthWrite: false,
				fog: false,
				toneMapped: false
			});
			this.blurDownMat = new three.ShaderMaterial({
				vertexShader: GLOW_FULLSCREEN_VERT,
				fragmentShader: GLOW_BLUR_DOWN_FRAG,
				uniforms: {
					tInput: { value: null },
					uStep: { value: new three.Vector2(1 / 480, 1 / 270) }
				},
				depthTest: false,
				depthWrite: false,
				fog: false,
				toneMapped: false
			});
			this.compositeMat = new three.ShaderMaterial({
				vertexShader: GLOW_FULLSCREEN_VERT,
				fragmentShader: GLOW_COMPOSITE_FRAG,
				uniforms: {
					tBase: { value: null },
					tTight: { value: null },
					tMid: { value: null },
					tWide: { value: null },
					uGlowStrength: { value: 1 }
				},
				depthTest: false,
				depthWrite: false,
				fog: false,
				toneMapped: false
			});
			this.quadMesh = new three.Mesh(this.quadGeo, this.extractQuarterMat);
			this.quadMesh.frustumCulled = false;
			this.quadScene.add(this.quadMesh);
			this.targets = null;
			this.width = 0;
			this.height = 0;
			this.setSize(width, height);
		}
		setSize(width, height) {
			const w = Math.max(2, Math.floor(width));
			const h = Math.max(2, Math.floor(height));
			if (this.targets && this.width === w && this.height === h) return;
			this.disposeTargets();
			this.width = w;
			this.height = h;
			const w1 = Math.max(2, Math.floor(w / 4));
			const h1 = Math.max(2, Math.floor(h / 4));
			const w2 = Math.max(2, Math.floor(w / 8));
			const h2 = Math.max(2, Math.floor(h / 8));
			const w3 = Math.max(2, Math.floor(w / 16));
			const h3 = Math.max(2, Math.floor(h / 16));
			this.targets = {
				base: createGlowDepthTarget(w, h, this.targetType),
				vfxOnly: null,
				t1a: createGlowColorTarget(w1, h1, three.UnsignedByteType),
				t1b: createGlowColorTarget(w1, h1, three.UnsignedByteType),
				t2a: createGlowColorTarget(w2, h2, three.UnsignedByteType),
				t3a: createGlowColorTarget(w3, h3, three.UnsignedByteType),
				sizes: [
					[w1, h1],
					[w2, h2],
					[w3, h3]
				]
			};
		}
		_ensureVfxOnlyTarget() {
			if (!this.targets.vfxOnly) {
				const [w1, h1] = this.targets.sizes[0];
				this.targets.vfxOnly = createGlowColorTarget(w1, h1, this.targetType);
			}
			return this.targets.vfxOnly;
		}
		async prewarmShaders() {
			const r = this.renderer;
			const mats = [
				this.extractQuarterMat,
				this.blurDownMat,
				this.compositeMat
			];
			for (const mat of mats) {
				this.quadMesh.material = mat;
				if (typeof r.compileAsync === "function") await r.compileAsync(this.quadScene, this.quadCamera);
				else if (typeof r.compile === "function") r.compile(this.quadScene, this.quadCamera);
			}
		}
		renderPass(mat, target, face = 0, mipLevel = 0) {
			this.quadMesh.material = mat;
			if (target) this.renderer.setRenderTarget(target, face, mipLevel);
			else this.renderer.setRenderTarget(null);
			this.renderer.render(this.quadScene, this.quadCamera);
		}
		render(scene, camera, vfxGroups, glowStrength, prevTarget, prevFace, prevMip) {
			const r = this.renderer;
			const t = this.targets;
			const prevAutoClear = r.autoClear;
			r.getClearColor(this._savedClearColor);
			const prevClearAlpha = r.getClearAlpha();
			r.getViewport(this._savedViewport);
			const prevScissorTest = r.getScissorTest();
			r.getScissor(this._savedScissor);
			r.setScissorTest(false);
			try {
				r.setRenderTarget(t.base);
				r.clear(true, true, false);
				r.render(scene, camera);
				const bg = scene.background;
				const isolateVfx = Boolean(bg && bg.isColor && Math.max(bg.r, bg.g, bg.b) > .25);
				let brightSource = t.base.texture;
				let srcW = this.width;
				let srcH = this.height;
				if (isolateVfx) {
					const vfxTarget = this._ensureVfxOnlyTarget();
					const backdropObjects = this._backdropObjects;
					const savedVis = this._savedVis;
					backdropObjects.length = 0;
					for (let i = 0; i < scene.children.length; i++) {
						const child = scene.children[i];
						let containsVfx = false;
						for (let gIdx = 0; gIdx < vfxGroups.length; gIdx++) {
							const vg = vfxGroups[gIdx];
							if (child === vg) {
								containsVfx = true;
								break;
							}
							let p = vg.parent;
							while (p) {
								if (p === child) {
									containsVfx = true;
									break;
								}
								p = p.parent;
							}
							if (containsVfx) break;
						}
						if (!containsVfx) backdropObjects.push(child);
					}
					const prevBg = scene.background;
					savedVis.length = backdropObjects.length;
					for (let i = 0; i < backdropObjects.length; i++) {
						savedVis[i] = backdropObjects[i].visible;
						backdropObjects[i].visible = false;
					}
					scene.background = null;
					try {
						r.setClearColor(0, 0);
						r.setRenderTarget(vfxTarget);
						r.clear(true, false, false);
						r.render(scene, camera);
					} finally {
						scene.background = prevBg;
						for (let i = 0; i < backdropObjects.length; i++) backdropObjects[i].visible = savedVis[i];
						r.setClearColor(this._savedClearColor, prevClearAlpha);
					}
					brightSource = vfxTarget.texture;
					srcW = vfxTarget.width;
					srcH = vfxTarget.height;
				}
				const [w1, h1] = t.sizes[0];
				const [w2, h2] = t.sizes[1];
				const [w3, h3] = t.sizes[2];
				this.extractQuarterMat.uniforms.tInput.value = brightSource;
				if (isolateVfx) this.extractQuarterMat.uniforms.uSampleOffset.value.set(0, 0);
				else this.extractQuarterMat.uniforms.uSampleOffset.value.set(1 / srcW, 1 / srcH);
				this.renderPass(this.extractQuarterMat, t.t1b);
				this.blurDownMat.uniforms.tInput.value = t.t1b.texture;
				this.blurDownMat.uniforms.uStep.value.set(.92 / w1, .92 / h1);
				this.renderPass(this.blurDownMat, t.t1a);
				this.blurDownMat.uniforms.tInput.value = t.t1a.texture;
				this.blurDownMat.uniforms.uStep.value.set(1.42 / w2, 1.42 / h2);
				this.renderPass(this.blurDownMat, t.t2a);
				this.blurDownMat.uniforms.tInput.value = t.t2a.texture;
				this.blurDownMat.uniforms.uStep.value.set(1.42 / w3, 1.42 / h3);
				this.renderPass(this.blurDownMat, t.t3a);
				this.compositeMat.uniforms.tBase.value = t.base.texture;
				this.compositeMat.uniforms.tTight.value = t.t1a.texture;
				this.compositeMat.uniforms.tMid.value = t.t2a.texture;
				this.compositeMat.uniforms.tWide.value = t.t3a.texture;
				this.compositeMat.uniforms.uGlowStrength.value = glowStrength;
				this.renderPass(this.compositeMat, prevTarget, prevFace, prevMip);
			} finally {
				r.setRenderTarget(prevTarget, prevFace, prevMip);
				r.setViewport(this._savedViewport);
				r.setScissor(this._savedScissor);
				r.setScissorTest(prevScissorTest);
				r.setClearColor(this._savedClearColor, prevClearAlpha);
				r.autoClear = prevAutoClear;
			}
		}
		disposeTargets() {
			if (!this.targets) return;
			for (const key of [
				"base",
				"vfxOnly",
				"t1a",
				"t1b",
				"t2a",
				"t3a"
			]) this.targets[key]?.dispose();
			this.targets = null;
		}
		dispose() {
			this.disposeTargets();
			this.quadGeo.dispose();
			this.extractQuarterMat.dispose();
			this.blurDownMat.dispose();
			this.compositeMat.dispose();
		}
	};
	const SHARED_GLOW_PIPELINES = /* @__PURE__ */ new WeakMap();
	const LIVE_RAINBOW_ARROW_INSTANCES = /* @__PURE__ */ new Set();
	function acquireGlowPipeline(renderer, owner, width, height) {
		let entry = SHARED_GLOW_PIPELINES.get(renderer);
		if (!entry) {
			entry = {
				pipeline: new RainbowArrowGlowPipeline(renderer, width, height),
				owners: /* @__PURE__ */ new Set(),
				renderer
			};
			SHARED_GLOW_PIPELINES.set(renderer, entry);
		} else entry.pipeline.setSize(width, height);
		entry.owners.add(owner);
		return entry;
	}
	function releaseGlowPipeline(entry, owner) {
		if (!entry) return;
		entry.owners.delete(owner);
		if (entry.owners.size === 0) {
			entry.pipeline.dispose();
			if (SHARED_GLOW_PIPELINES.get(entry.renderer) === entry) SHARED_GLOW_PIPELINES.delete(entry.renderer);
		}
	}
	function isObjectInScene(obj, scene) {
		let p = obj;
		while (p) {
			if (p === scene) return true;
			p = p.parent;
		}
		return false;
	}
	/**
	* Optional Game-Load Pre-Compiler: warmupRainbowArrowEffect(renderer, camera, options?)
	* Pre-compiles all 34 WebGL shader programs and warms shared geometry/LUT caches during level load
	* so the very first combat shot & impact execute with ZERO shader-compile hitch!
	*/
	function warmupRainbowArrowEffect(renderer, camera, options = {}) {
		const seed = Number.isFinite(options.seed) ? options.seed : RAINBOW_ARROW.seed;
		const keepCache = options.keepCache !== false;
		const tempScene = new three.Scene();
		const tempCam = camera || new three.PerspectiveCamera(45, 1, .1, 100);
		const fx = createRainbowArrowEffect({
			...options,
			seed
		});
		tempScene.add(fx.group);
		for (const mesh of Object.values(fx.layers)) mesh.visible = true;
		if (keepCache) {
			if (!_retainedWarmupActive) {
				_acquireStaticGeos();
				_acquireNoiseTex();
				_acquireFractureTex();
				_retainedWarmupActive = true;
			}
			const seedKey = seed >>> 0 || 1;
			if (!_retainedWarmupSeeds.has(seedKey)) {
				_acquireSeededGeos(seedKey);
				_retainedWarmupSeeds.add(seedKey);
			}
		}
		try {
			if (renderer && typeof renderer.compile === "function") renderer.compile(tempScene, tempCam);
		} finally {
			fx.dispose();
		}
	}
	/** Releases any geometry/noise caches retained by warmupRainbowArrowEffect(..., { keepCache: true }). */
	function releaseRainbowArrowCaches() {
		if (_retainedWarmupActive) {
			_releaseStaticGeos();
			_releaseNoiseTex();
			_releaseFractureTex();
			_retainedWarmupActive = false;
		}
		for (const seedKey of _retainedWarmupSeeds) _releaseSeededGeos(seedKey);
		_retainedWarmupSeeds.clear();
	}
	function createRainbowArrowEffect(specOrOptions = {}, maybeOptions) {
		const isSpecArg = Boolean(specOrOptions && typeof specOrOptions === "object" && ("id" in specOrOptions || "lifecycle" in specOrOptions || "burst" in specOrOptions));
		const spec = isSpecArg ? specOrOptions : null;
		const userOptions = isSpecArg ? maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {} : specOrOptions && typeof specOrOptions === "object" ? specOrOptions : {};
		const settings = normalizeRainbowArrowOptions(userOptions);
		const seedKey = (Number.isFinite(userOptions.seed) ? userOptions.seed : Number.isFinite(spec?.seed) ? spec.seed : RAINBOW_ARROW.seed) >>> 0 || 1;
		let continuousMode = Boolean(userOptions.continuous);
		let preferredMode = userOptions.mode === "game" ? "game" : "showcase";
		let onImpactCallback = typeof userOptions.onImpact === "function" ? userOptions.onImpact : null;
		const pipelineOwnerToken = {};
		const ownedPipelines = /* @__PURE__ */ new Set();
		const drawSize = new three.Vector2();
		const sceneVfxGroups = [];
		let timelineVersion = 0;
		const staticGeos = _acquireStaticGeos();
		const seededGeos = _acquireSeededGeos(seedKey);
		const noiseTex = _acquireNoiseTex();
		const fractureTex = _acquireFractureTex();
		const colCore = new three.Color(settings.colorCore);
		const colMagenta = new three.Color(settings.colorMagenta);
		const colGold = new three.Color(settings.colorGold);
		const colEmerald = new three.Color(settings.colorEmerald);
		const colCyan = new three.Color(settings.colorCyan);
		const colViolet = new three.Color(settings.colorViolet);
		let activeSpecKey = `${settings.colorMagenta}|${settings.colorGold}|${settings.colorEmerald}|${settings.colorCyan}|${settings.colorViolet}`;
		let spectrumTex = _acquireSpectrumTex(activeSpecKey, colMagenta, colGold, colEmerald, colCyan, colViolet);
		const root = new three.Group();
		root.name = "rainbow-arrow-vfx";
		const scaleNode = new three.Group();
		root.add(scaleNode);
		const bowAnchor = new three.Group();
		bowAnchor.name = "bow-anchor";
		scaleNode.add(bowAnchor);
		const impactAnchor = new three.Group();
		impactAnchor.name = "impact-anchor";
		impactAnchor.position.set(6.36, 0, 0);
		scaleNode.add(impactAnchor);
		const shared = {
			uNoiseTex: { value: noiseTex },
			uFractureTex: { value: fractureTex },
			uSpectrumTex: { value: spectrumTex },
			uQualityScale: { value: 1 },
			uTime: { value: 0 },
			uWaveSpeed: { value: settings.waveSpeed },
			uWaveAmp: { value: settings.waveAmp },
			uTailSpread: { value: settings.tailSpread },
			uIntensity: { value: settings.intensity },
			uStarIntensity: { value: settings.starIntensity },
			uDensity: { value: settings.density },
			uSaturation: { value: settings.saturation },
			uHeadVis: { value: 0 },
			uHeadForge: { value: 0 },
			uFlareVis: { value: 0 },
			uWingUnfold: { value: 0 },
			uBraidVis: { value: 0 },
			uTailUnfurl: { value: 0 },
			uSurge: { value: 0 },
			uCrystalCharge: { value: 0 },
			uCloseFlow: { value: 0 },
			uHeadShatter: { value: 0 },
			uFinaleBurst: { value: 0 },
			uErosion: { value: 0 },
			uGlobalAlpha: { value: 0 },
			uArrowX: { value: 0 },
			uImpactX: { value: 6.36 },
			uImpactFollowX: { value: 0 },
			uBowVis: { value: 0 },
			uBowDraw: { value: 0 },
			uBowTwang: { value: 0 },
			uBowDriftX: { value: 0 },
			uChargePower: { value: 0 },
			uChargeTargetX: { value: -2 },
			uLaunchBlastProg: { value: 0 },
			uFlightWindVis: { value: 0 },
			uFlightClock: { value: 0 },
			uImpactFlashProg: { value: 0 },
			uImpactSpikeProg: { value: 0 },
			uImpactArcProg: { value: 0 },
			uImpactConeProg: { value: 0 },
			uImpactGlassProg: { value: 0 },
			uImpactDomeProg: { value: 0 },
			uImpactRingProg: { value: 0 },
			uAstrolabeVis: { value: 0 },
			uAstrolabeScale: { value: 0 },
			uAstrolabeSpin: { value: 0 },
			uAstrolabeX: { value: 0 },
			uCometProg: { value: 0 },
			uCometMode: { value: 0 },
			uCometVis: { value: 0 },
			uApertureProg: { value: 0 },
			uApertureVis: { value: 0 },
			uApertureMode: { value: 0 },
			uApertureX: { value: 0 },
			uShardProg: { value: 0 },
			uShardVis: { value: 0 },
			uArrowRoll: { value: 0 },
			uColCore: { value: colCore },
			uColMagenta: { value: colMagenta },
			uColGold: { value: colGold },
			uColEmerald: { value: colEmerald },
			uColCyan: { value: colCyan },
			uColViolet: { value: colViolet }
		};
		const disposables = [];
		const layers = {};
		function reg(key, obj, _geo, mat, parent = scaleNode) {
			obj.name = `layer-${key}`;
			obj.frustumCulled = true;
			parent.add(obj);
			layers[key] = obj;
			if (mat) disposables.push(mat);
			return obj;
		}
		const coreGeo = staticGeos.core;
		const coreMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      uniform float uHeadVis;
      uniform float uHeadForge;
      uniform float uArrowX;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec3 p = position;
        // Pure monotonic crystallization along +X + live axial arrow flight position uArrowX!
        float stretch = mix(0.24, 1.0, uHeadForge);
        float rad = mix(0.24, 1.0, uHeadVis);
        p.x = mix(2.74, p.x, stretch) + uArrowX;
        p.yz *= rad;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uHeadVis;
      uniform float uSurge;
      uniform float uCrystalCharge;
      uniform float uHeadShatter;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColCyan;
      uniform vec3 uColMagenta;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float coreHot = safePow(ndv, 1.22);
        float plasma = 0.88 + 0.12 * sin(vUv.x * 18.0 - uTime * 8.5);
        vec3 tint = mix(mix(uColCyan, uColMagenta, 0.45), uColCore, smoothstep(0.16, 0.72, ndv));
        float burstFade = 1.0 - smoothstep(0.0, 0.65, uHeadShatter);
        float a = coreHot * uHeadVis * burstFade * uGlobalAlpha * 0.90;
        if (a < 0.008) discard;
        vec3 col = tint * (0.98 + uSurge * 0.16 + uCrystalCharge * 0.22) * plasma * uIntensity;
        gl_FragColor = vec4(col * a, a);
      }
    `
		});
		const coreMesh = reg("arrowheadCoreHeart", new three.Mesh(coreGeo, coreMat), coreGeo, coreMat);
		coreMesh.renderOrder = 20;
		const arrowheadGeo = staticGeos.arrowhead;
		const arrowheadMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aRidge;
      attribute float aFacet;
      uniform float uHeadForge;
      uniform float uArrowRoll;
      uniform float uArrowX;
      varying vec2 vUv;
      varying float vRidge;
      varying float vFacet;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vRidge = aRidge;
        vFacet = aFacet;
        vec3 pos = position;

        pos.yz = rot2D(pos.yz, uArrowRoll);
        vec3 nRot = vec3(normal.x, rot2D(normal.yz, uArrowRoll));

        // Pure monotonic forge extension along +X + live axial arrow flight position uArrowX!
        float scaleIn = mix(0.24, 1.0, uHeadForge);
        pos.x = mix(2.55, pos.x, scaleIn) + uArrowX;
        pos.yz *= scaleIn;

        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalView = normalize(normalMatrix * nRot);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uHeadVis;
      uniform float uHeadForge;
      uniform float uSurge;
      uniform float uCrystalCharge;
      uniform float uHeadShatter;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;

      varying vec2 vUv;
      varying float vRidge;
      varying float vFacet;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        float forgeWipe = smoothstep(vUv.x - 0.16, vUv.x + 0.06, uHeadForge * 1.18) * smoothstep(0.0, 0.06, uHeadForge);
        float fe = (vUv.x - uHeadForge) * 9.0;
        float forgeEdge = exp(-(fe * fe)) * (1.0 - smoothstep(0.85, 1.0, uHeadForge)) * smoothstep(0.0, 0.08, uHeadForge);
        if (forgeWipe < 0.01) discard;

        // Instant crisp crystal fracture hand-off into 180 heavy gravity-arced diamond shards right on impact (t = 5.22s)!
        float nFract = fbm(vec2(vUv.x * 7.0, vUv.y * 12.0));
        float shatterMask = 1.0 - smoothstep(0.0, 0.82, uHeadShatter * 1.05 + (nFract - 0.5) * 0.22);
        if (shatterMask < 0.01) discard;

        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewDir);
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = safePow(1.0 - ndv, 1.80);

        vec3 keyLight = normalize(vec3(0.42, 0.78, 0.46));
        float keyDiff = clamp(dot(N, keyLight), 0.0, 1.0);
        float spec = safePow(clamp(dot(reflect(-keyLight, N), V), 0.0, 1.0), 18.0);
        float facetContrast = smoothstep(-0.30, 0.62, vFacet * 0.52 + keyDiff * 0.68);

        float iridHue = fract(vUv.y * 1.6 + (1.0 - ndv) * 0.64 - uTime * 0.16 + vUv.x * 0.34);
        vec3 prism = adjustSaturation(
          sampleSpectrum(iridHue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );

        vec3 deepFacet = mix(vec3(0.10, 0.05, 0.34), uColViolet * 0.50, 0.60);
        vec3 litFacet  = mix(prism * 0.78, uColCyan * 0.85, 0.25);
        vec3 col = mix(deepFacet, litFacet, facetContrast);

        float tipFocus = smoothstep(0.72, 1.0, vUv.x);
        float ridgeLine = smoothstep(0.74, 0.99, vRidge);
        // Luminous golden-white crystalline fracture veins charging smoothly before shatter!
        float crackVein = smoothstep(0.58, 0.88, abs(sin(vUv.x * 26.0 + vUv.y * 18.0) * cos(vUv.x * 14.0 - vUv.y * 28.0)));
        float critCharge = (uCrystalCharge * uCrystalCharge) * (0.28 + 0.82 * crackVein);
        col += prism * (0.20 + 0.44 * fresnel);
        col += uColCore * (ridgeLine * 0.46 + tipFocus * 0.44 + spec * 0.48 + uSurge * 0.14 + forgeEdge * 0.65);
        col += mix(uColGold, uColCore, 0.62) * critCharge;

        float alpha = clamp((0.62 + 0.36 * fresnel + 0.22 * ridgeLine + 0.18 * tipFocus) * uHeadVis * forgeWipe * shatterMask * uGlobalAlpha, 0.0, 0.96);
        if (alpha < 0.01) discard;

        gl_FragColor = vec4(col * uIntensity * 0.84, alpha);
      }
    `
		});
		const arrowheadMesh = reg("crystalArrowhead", new three.Mesh(arrowheadGeo, arrowheadMat), arrowheadGeo, arrowheadMat);
		arrowheadMesh.renderOrder = 22;
		const vanesGeo = staticGeos.vanes;
		const vanesMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aVaneId;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWingUnfold;
      uniform float uCloseFlow;
      uniform float uArrowRoll;
      uniform float uArrowX;
      varying vec2 vUv;
      varying float vVaneId;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vVaneId = aVaneId;
        vec3 p = position;

        // Pure monotonic unfold (zero overshoot) -> steady cruise flutter -> live axial arrow flight uArrowX!
        float flutter = 1.0 + sin(uTime * 1.6 * uWaveSpeed + aVaneId * 6.2831) * 0.05 * uv.x;
        float spreadR = mix(0.24, 1.0, uWingUnfold) * (1.0 + uCloseFlow * 0.34 * uv.x);
        p.yz *= flutter * spreadR;
        p.x += (1.0 - uWingUnfold) * 0.65 * uv.x + uArrowX;
        p.yz = rot2D(p.yz, uArrowRoll);
        vec3 nRot = vec3(normal.x, rot2D(normal.yz, uArrowRoll));

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * nRot);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uWingUnfold;
      uniform float uSurge;
      uniform float uHeadShatter;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vVaneId;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float unfoldMask = smoothstep(0.02, 0.32, uWingUnfold);
        float burstFade = 1.0 - smoothstep(0.0, 0.85, uHeadShatter);
        if (unfoldMask * burstFade < 0.01) discard;

        float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float rim = safePow(1.0 - ndv, 1.55);
        float brush = fbm(vec2(vUv.x * 7.0 - uTime * 1.4, vUv.y * 8.0 + vVaneId * 5.0));
        float hue = fract(vVaneId + vUv.x * 0.55 - uTime * 0.14);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );
        vec3 darkWing = mix(vec3(0.12, 0.05, 0.32), prism * 0.50, 0.48);
        vec3 col = mix(darkWing, prism, 0.42 + 0.58 * rim);
        col += uColCore * (0.36 * (1.0 - smoothstep(0.0, 0.35, vUv.x)) + 0.26 * rim);

        float tipFeath = 1.0 - smoothstep(0.45, 0.98, vUv.x + (brush - 0.5) * 0.25);
        float alpha = (0.46 + 0.36 * rim) * tipFeath * unfoldMask * burstFade * uGlobalAlpha;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * uIntensity * (0.90 + uSurge * 0.18), alpha);
      }
    `
		});
		const vanesMesh = reg("sweptPrismVanes", new three.Mesh(vanesGeo, vanesMat), vanesGeo, vanesMat);
		vanesMesh.renderOrder = 21;
		const haloGeo = staticGeos.halo;
		const haloMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      attribute float aRingId;
      uniform float uTime;
      uniform float uHeadVis;
      uniform float uCloseFlow;
      uniform float uArrowX;
      varying vec2 vUv;
      varying float vRingId;
      void main() {
        vUv = uv;
        vRingId = aRingId;
        vec3 p = position;
        float pivotX = mix(2.72, 2.42, aRingId);
        vec3 local = p - vec3(pivotX, 0.0, 0.0);
        // Constant silky counter-rotation + outward expansion on impact + live arrow position uArrowX!
        float ang = uTime * mix(0.55, -0.40, aRingId) + uCloseFlow * mix(0.85, -0.75, aRingId);
        float c = cos(ang), s = sin(ang);
        vec3 rot = vec3(local.x, local.y * c - local.z * s, local.y * s + local.z * c);
        float sc = mix(0.32, 1.0, uHeadVis) * (1.0 + uCloseFlow * mix(0.55, 0.72, aRingId));
        p = vec3(pivotX + uArrowX, 0.0, 0.0) + rot * sc;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uHeadVis;
      uniform float uSurge;
      uniform float uHeadShatter;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vRingId;
      void main() {
        float crossDist = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        float coreLine = exp(-(crossDist * crossDist) * 16.0);
        float outerContour = exp(-(crossDist * crossDist) * 3.4);
        float shimmer = 0.74 + 0.26 * sin(vUv.x * 12.56637 - uTime * 2.8 + vRingId * 3.14);
        float arcBreak = mix(1.0, smoothstep(0.10, 0.34, 0.5 + 0.5 * sin(vUv.x * 18.8495 + uTime * 1.1)), vRingId * 0.50);

        vec3 prism = adjustSaturation(
          sampleSpectrum(vUv.x + uTime * 0.08 + vRingId * 0.4, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );
        vec3 rimDark = mix(vec3(0.14, 0.05, 0.42), prism * 0.60, 0.45);
        vec3 coreCol = mix(prism, uColCore * 1.15, mix(0.76, 0.48, vRingId));
        vec3 col = mix(rimDark, coreCol, smoothstep(0.28, 0.86, coreLine));

        float dissolve = 1.0 - smoothstep(0.0, 0.88, uHeadShatter);
        float alpha = outerContour * shimmer * arcBreak * uHeadVis * dissolve * uGlobalAlpha * mix(0.96, 0.80, vRingId);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * uIntensity * (1.02 + uSurge * 0.18), alpha);
      }
    `
		});
		const haloMesh = reg("celestialHaloRing", new three.Mesh(haloGeo, haloMat), haloGeo, haloMat);
		haloMesh.renderOrder = 26;
		const flaresGeo = staticGeos.flares;
		const flaresMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      attribute float aFlareId;
      uniform float uTime;
      uniform float uFlareVis;
      uniform float uCrystalCharge;
      uniform float uCloseFlow;
      uniform float uStarIntensity;
      uniform float uArrowX;
      varying vec2 vUv;
      varying float vFlareId;
      void main() {
        vUv = uv;
        vFlareId = aFlareId;
        vec3 pivot = vec3(2.74, 0.0, 0.0);
        vec3 local = position - pivot;
        // Dramatic flare expansion during full bow overcharge & pre-impact coil telegraph!
        float seqIn = smoothstep(aFlareId * 0.28, aFlareId * 0.28 + 0.72, uFlareVis);
        float twinkle = 0.99 + 0.01 * sin(uTime * 2.6 + aFlareId * 17.3);
        float chargeBoost = 1.0 + uCrystalCharge * 0.92;
        float sc = seqIn * twinkle * chargeBoost * (1.0 + uCloseFlow * 0.22) * clamp(uStarIntensity, 0.0, 2.0);
        vec3 p = vec3(pivot.x + uArrowX, pivot.y, pivot.z) + local * sc;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uStarIntensity;
      uniform float uFlareVis;
      uniform float uSurge;
      uniform float uHeadShatter;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColCyan;
      uniform vec3 uColMagenta;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vFlareId;
      void main() {
        float along = abs(clamp(vUv.x, 0.0, 1.0) - 0.405) / 0.595;
        float tipAntiAlias = smoothstep(0.0, 0.22, max(0.0, 1.0 - along));
        float lenFade = safePow(max(0.0, 1.0 - along), 1.35) * tipAntiAlias;
        float widthMask = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        float nw = widthMask / max(0.18, lenFade * 0.88);
        float coreNeedle = exp(-(nw * nw) * 8.2);
        float haloContour = exp(-(nw * nw) * 2.4);

        float centerCalm = 0.58 + 0.42 * smoothstep(0.0, 0.16, along);
        float fTwk = 0.88 + 0.12 * sin(uTime * 2.6 + vFlareId * 17.3);
        float dissolve = 1.0 - smoothstep(0.0, 0.88, uHeadShatter);
        float a = haloContour * lenFade * smoothstep(0.0, 0.55, uFlareVis) * fTwk * dissolve * uGlobalAlpha * clamp(uStarIntensity, 0.0, 1.5) * 0.94;
        if (a < 0.01) discard;

        vec3 edgeTint = mix(vec3(0.16, 0.07, 0.48), mix(uColCyan, uColMagenta, fract(vFlareId * 2.3 + 0.15)), 0.48);
        vec3 col = mix(edgeTint, uColCore * 1.18, smoothstep(0.28, 0.84, coreNeedle)) * centerCalm;
        gl_FragColor = vec4(col * (1.06 + uSurge * 0.18) * uIntensity, a);
      }
    `
		});
		const flaresMesh = reg("needleStarFlares", new three.Mesh(flaresGeo, flaresMat), flaresGeo, flaresMat);
		flaresMesh.renderOrder = 29;
		const braidGeo = staticGeos.braid;
		const braidMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aStrandId;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveAmp;
      uniform float uBraidVis;
      uniform float uTailUnfurl;
      uniform float uCloseFlow;
      uniform float uArrowX;
      uniform float uImpactFollowX;
      varying vec2 vUv;
      varying float vStrandId;
      varying vec3 vN;
      varying vec3 vV;

      void main() {
        vUv = uv;
        vStrandId = aStrandId;
        vec3 p = position;

        // Pinch rear tailFlare smoothly to a sleek nock point while drawn on the bowstring (ZERO splayed whiskers in Top/Side!)
        float drawPinch = mix(1.0 - smoothstep(0.56, 0.98, uv.x) * 0.88, 1.0, smoothstep(0.0, 0.45, uTailUnfurl));
        p.yz *= drawPinch;

        // Pure constant-flow helix rotation; glides cleanly into impact core & dissolves BEFORE ribbons splash (ZERO giant vertical white disc!)
        float spin = uTime * (0.90 * uWaveSpeed) * (0.28 + 0.72 * uv.x) + uCloseFlow * 0.65 * uv.x;
        float cs = cos(spin), sn = sin(spin);
        float radExpand = 1.0 + uCloseFlow * 0.28;
        float ry = (p.y * cs - p.z * sn) * radExpand;
        float rz = (p.y * sn + p.z * cs) * radExpand;
        p.y = ry;
        p.z = rz;

        float swayWeight = smoothstep(0.55, 1.0, uv.x) * smoothstep(0.0, 0.40, uTailUnfurl);
        p.y += sin(uv.x * 4.0 - uTime * uWaveSpeed * 1.40 + aStrandId * 2.4) * 0.16 * swayWeight * uWaveAmp;
        p.z += cos(uv.x * 3.4 - uTime * uWaveSpeed * 1.12 + aStrandId * 3.2) * 0.14 * swayWeight * uWaveAmp;

        p.x += uArrowX + uImpactFollowX * 0.42;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vec3 nRot = vec3(normal.x, normal.y * cs - normal.z * sn, normal.y * sn + normal.z * cs);
        vN = normalize(normalMatrix * nRot);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uBraidVis;
      uniform float uSurge;
      uniform float uFinaleBurst;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;

      varying vec2 vUv;
      varying float vStrandId;
      varying vec3 vN;
      varying vec3 vV;

      void main() {
        // Reveal nock-first (u=1 -> u=0) so the braided shaft seats immediately inside the bowstring nock ring!
        // On impact (t=5.22s+), swiftly dissolves front-to-back into the impact flash before ribbons splash!
        float grow = smoothstep((1.0 - vUv.x) - 0.14, (1.0 - vUv.x) + 0.04, uBraidVis * 1.16) * smoothstep(0.0, 0.06, uBraidVis);
        float dissolve = 1.0 - smoothstep(0.0, 0.22, uFinaleBurst * 4.20 - vUv.x * 0.12);

        float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float energyPulse = 0.86 + 0.16 * sin(vUv.x * 14.0 - uTime * 4.4 + vStrandId * 6.28);

        float hue = fract(vStrandId * 0.65 + vUv.x * 0.55 - uTime * 0.08);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );
        float colorBlend = smoothstep(0.65, 1.0, vUv.x);

        vec3 outerEdge = mix(vec3(0.045, 0.014, 0.25), prism * 0.48, 0.18 + 0.42 * colorBlend);
        vec3 innerLight = mix(uColCore * 1.14, mix(prism, uColCore, 0.32), colorBlend);
        vec3 col = mix(outerEdge, innerLight, smoothstep(0.42, 0.80, ndv));
        col *= energyPulse * (1.0 + uSurge * 0.20) * uIntensity;

        float tipEnd = mix(0.86, 0.72, step(0.8, vStrandId));
        float tipSoft = 1.0 - smoothstep(tipEnd, tipEnd + 0.14, vUv.x);
        float alpha = grow * dissolve * tipSoft * uGlobalAlpha * (0.88 + 0.12 * ndv);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `
		});
		const braidMesh = reg("braidedHelixShaft", new three.Mesh(braidGeo, braidMat), braidGeo, braidMat);
		braidMesh.renderOrder = 19;
		function createRibbonShaderMat({ mode, blending, waveLag = 0, waveScale = 1, opacityBase = .96 }) {
			return new three.ShaderMaterial({
				uniforms: {
					...shared,
					uWaveLag: { value: waveLag },
					uWaveScale: { value: waveScale },
					uOpacityBase: { value: opacityBase }
				},
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending,
				vertexShader: `
        ${GLSL_COMMON_VERT}
        attribute vec2 aHueSpan;
        attribute vec4 aWaveMeta;
        attribute vec3 aWaveDirA;
        attribute vec3 aWaveDirB;
        attribute vec3 aSpreadVec;

        uniform float uTime;
        uniform float uWaveSpeed;
        uniform float uWaveAmp;
        uniform float uTailSpread;
        uniform float uTailUnfurl;
        uniform float uCloseFlow;
        uniform float uErosion;
        uniform float uArrowX;
        uniform float uImpactX;
        uniform float uImpactFollowX;
        uniform float uWaveLag;
        uniform float uWaveScale;

        varying vec2 vUv;
        varying vec2 vHueSpan;
        varying float vSeed;
        varying float vWaveCrest;
        varying float vLocalUnfurl;
        varying float vSplash;

        void main() {
          vUv = uv;
          vHueSpan = aHueSpan;
          vSeed = aWaveMeta.w;

          // Zero-visual-loss whole-ribbon vertex cull once ribbon has 100% evaporated during impact
          if (uErosion > 0.06) {
            float ribStagV = fract(vSeed * 3.7) * ${mode === "dark" ? "0.68" : mode === "veil" ? "0.72" : "0.76"};
            float minErodeV = uErosion * ${mode === "dark" ? "2.16" : mode === "veil" ? "1.98" : "1.84"} - ribStagV - 0.54;
            if (minErodeV > ${mode === "dark" ? "0.63" : mode === "veil" ? "0.65" : "0.69"}) {
              vWaveCrest = 0.0;
              vLocalUnfurl = 0.0;
              vSplash = 0.0;
              gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
              return;
            }
          }

          float u = clamp(uv.x, 0.0, 1.0);
          vec3 p = position;

          // Gentle staggered brushstroke reveal delay across ribbons during Opening
          float ribDelay = fract(vSeed * 3.7) * 0.15;
          float localUnfurl = clamp((uTailUnfurl - ribDelay) / max(0.01, 1.0 - ribDelay), 0.0, 1.0);
          vLocalUnfurl = localUnfurl;

          // Steady geometric spread boosted 18% wider & wilder for 1000x aggressive Mach-10 overdrive flight!
          float spreadFactor = (uTailSpread * 1.18 - 1.0) * smoothstep(0.04, 0.92, u)
                             + uCloseFlow * 0.10 * safePow(u, 0.85);
          p.yz += aSpreadVec.yz * spreadFactor;

          // HYPER-AGGRESSIVE 1000x SCULPTURAL WAVE TEMPO (fierce fluid whip-billows racing down the tail!)
          float tWave = uTime * uWaveSpeed - uWaveLag;
          float phase = aWaveMeta.x;
          float freq  = aWaveMeta.y;
          float amp   = aWaveMeta.z * uWaveAmp * uWaveScale * 2.12;

          float env = safePow(smoothstep(0.0, 0.88, u), 1.08) * (0.36 + 0.64 * u);

          float w1 = sin(u * freq * 4.8 - tWave * 3.35 + phase);
          float w2 = sin(u * (freq * 2.60) - tWave * 2.05 + phase * 1.618) * 0.58;
          float w3 = cos(u * (freq * 3.90) - tWave * 2.65 + phase * 2.27);

          vec3 sway = aWaveDirA * ((w1 + w2) * 0.46 * amp * env)
                    + aWaveDirB * (w3 * 0.38 * amp * env);

          p.x += (w1 * 0.22) * amp * env;
          p.yz += sway.yz;

          // Live arrow translation + post-impact inertia follow-through & colossal 3D conical rainbow flare!
          p.x += uArrowX + uImpactFollowX;
          if (uCloseFlow > 0.0005) {
            p.yz = rot2D(p.yz, uCloseFlow * (0.12 + u * 0.22));
            p.y += uCloseFlow * 0.16 * u;
          }
          // High-speed wide conical 3D vortex flare (ribbons whip cleanly THROUGH & blast wide -> ZERO flat vertical wall!)
          float ribStopX = uImpactX - 2.20 + (vSeed - 0.5) * 4.60;
          float dImp = max(0.0, p.x - ribStopX);
          float overImp = (dImp * dImp) / (dImp + 2.60);
          float satFlare = overImp / (1.0 + overImp * 0.20);
          vSplash = smoothstep(0.12, 1.85, overImp);
          if (overImp > 0.0) {
            float axialBrake = mix(0.22, 0.06, fract(vSeed * 3.71));
            float curlSign = (vSeed > 0.5) ? 1.0 : -1.0;
            p.x -= overImp * axialBrake;
            p.yz = rot2D(p.yz, satFlare * (0.58 + 0.28 * fract(vSeed * 2.3)) * curlSign);
            float rLen = max(length(p.yz), 0.14);
            p.yz += (p.yz / rLen) * (satFlare * (1.85 + 0.62 * fract(vSeed * 5.3)));
          }

          vWaveCrest = 0.5 + 0.5 * w1;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        ${GLSL_COMMON_FRAG}
        uniform float uTime;
        uniform float uWaveSpeed;
        uniform float uIntensity;
        uniform float uSaturation;
        uniform float uSurge;
        uniform float uCrystalCharge;
        uniform float uErosion;
        uniform float uGlobalAlpha;
        uniform float uOpacityBase;
        uniform vec3 uColCore;
        uniform vec3 uColMagenta;
        uniform vec3 uColGold;
        uniform vec3 uColEmerald;
        uniform vec3 uColCyan;
        uniform vec3 uColViolet;

        varying vec2 vUv;
        varying vec2 vHueSpan;
        varying float vSeed;
        varying float vWaveCrest;
        varying float vLocalUnfurl;
        varying float vSplash;

        void main() {
          float u = clamp(vUv.x, 0.0, 1.0);
          float v = clamp(vUv.y, 0.0, 1.0);

          // Pointed wet-ink calligraphy brushstroke unfurl (pinches smoothly to a sharp tip at advancing front!)
          float leadDist = vLocalUnfurl * 1.14 - u;
          float unfurlMask = smoothstep(-0.04, 0.14, leadDist) * smoothstep(0.0, 0.08, vLocalUnfurl);
          if (unfurlMask < 0.005) discard;
          float leadTaper = mix(smoothstep(0.0, 0.30, leadDist), 1.0, smoothstep(0.86, 1.0, vLocalUnfurl));
          float ue = (u - vLocalUnfurl) * 8.0;
          float unfurlTipGlow = exp(-(ue * ue)) * (1.0 - smoothstep(0.88, 1.0, vLocalUnfurl)) * smoothstep(0.0, 0.08, vLocalUnfurl);

          // Early conservative erosion cull BEFORE 2x fbm() texture fetches (100% bit-exact!)
          float ribStagger = fract(vSeed * 3.7) * ${mode === "dark" ? "0.68" : mode === "veil" ? "0.72" : "0.76"};
          float erodeActive = smoothstep(0.0, 0.05, uErosion);
          float erodeWin = ${mode === "dark" ? "0.62" : mode === "veil" ? "0.64" : "0.68"};
          float erodeBase = uErosion * ${mode === "dark" ? "2.16" : mode === "veil" ? "1.98" : "1.84"} + vSplash * 0.22 * erodeActive - ribStagger - u * 0.32;
          float erodeNoiseAmp = (0.16 + vSplash * 0.22) * erodeActive;
          if (erodeActive > 0.0 && (erodeBase - 0.5 * erodeNoiseAmp) >= erodeWin) discard;

          float flowU = u * 6.4 - uTime * uWaveSpeed * 1.45;
          float brushFine = fbm(vec2(flowU * 2.5 + vSeed * 7.1, v * 12.0 + vSeed * 3.7));
          float brushCoarse = fbm(vec2(flowU * 1.15 - vSeed * 4.3, v * 4.5));
          float bristle = mix(brushCoarse, brushFine, 0.58);

          float edgeDist = abs(v - 0.5) * 2.0;

          // Delayed front-to-back liquid rainbow splash evaporation with pointed wet-ink calligraphy tip-pinch (ZERO square stumps!)
          float erodeProgress = erodeBase + (bristle - 0.5) * erodeNoiseAmp;
          float erodeMask = mix(1.0, 1.0 - smoothstep(0.0, erodeWin, erodeProgress), erodeActive);
          if (erodeMask < 0.01) discard;
          float erodeRem = clamp(1.0 - erodeProgress / erodeWin, 0.0, 1.0);
          float erodeTaper = mix(1.0, smoothstep(0.0, 0.62, erodeRem), erodeActive);
          float raggedEdge = edgeDist + (brushFine - 0.5) * 0.44 + (1.0 - leadTaper) * 0.78 + (1.0 - erodeTaper) * 0.92;
          float sparkleBurnEdge = smoothstep(-0.04, 0.22, erodeProgress) * (1.0 - smoothstep(0.30, 0.62, erodeProgress)) * erodeActive;

          float rootWeld = smoothstep(0.0, 0.06, u);
          float tipFeath = 1.0 - smoothstep(0.75, 1.0, u + (brushFine - 0.5) * 0.18);

          ${mode === "primary" ? `
                float bodyAlpha = 1.0 - smoothstep(0.54, 0.94, raggedEdge);
                float alpha = bodyAlpha * rootWeld * tipFeath * unfurlMask * erodeMask * uOpacityBase * uGlobalAlpha;
                if (alpha < 0.01) discard;

                float hueT = mix(vHueSpan.x, vHueSpan.y, smoothstep(0.05, 0.96, u))
                           + (brushCoarse - 0.5) * 0.070
                           + sin(uTime * 0.18 + vSeed * 5.0) * 0.022;
                vec3 rainbow = adjustSaturation(
                  sampleSpectrum(hueT, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
                  uSaturation
                );

                float veinArg = (v - 0.5) * 4.0 + (brushCoarse - 0.5) * 0.80;
                float innerVein = exp(-(veinArg * veinArg));
                float rimLine = smoothstep(0.48, 0.78, edgeDist) * (1.0 - smoothstep(0.78, 0.96, edgeDist));
                float waistGlow = 1.0 - smoothstep(0.0, 0.07, u);

                float ribDepth = 0.76 + 0.30 * fract(vSeed * 7.31);
                float sideShade = mix(0.60, 1.12, smoothstep(0.15, 0.85, v * 0.55 + bristle * 0.55) * (0.76 + 0.24 * vWaveCrest));
                vec3 deepEdgeCol = mix(vec3(0.09, 0.025, 0.24), rainbow * 0.36, 0.45);

                vec3 col = mix(rainbow * sideShade * ribDepth, deepEdgeCol, rimLine * 0.72);
                col += rainbow * innerVein * (0.20 + 0.16 * vWaveCrest);
                col = mix(col, uColCore * 1.08, waistGlow * 0.48);

                // Continuous blazing hypersonic triple plasma surge crests racing furiously down every ribbon!
                float surgeBase = uTime * 1.95 * uWaveSpeed + vSeed * 0.37;
                float sArg1 = (u - fract(surgeBase)) * 6.8;
                float sArg2 = (u - fract(surgeBase + 0.33)) * 7.6;
                float sArg3 = (u - fract(surgeBase + 0.67)) * 8.2;
                float sw1 = (abs(sArg1) < 2.6) ? exp(-(sArg1 * sArg1)) : 0.0;
                float sw2 = (abs(sArg2) < 2.6) ? exp(-(sArg2 * sArg2)) * 0.78 : 0.0;
                float sw3 = (abs(sArg3) < 2.6) ? exp(-(sArg3 * sArg3)) * 0.62 : 0.0;
                float surgeWave = (sw1 + sw2 + sw3) * (0.58 + uSurge * 0.68 + uCrystalCharge * 0.55);
                col += (rainbow * 0.55 + uColCore * 0.34) * surgeWave;

                // Luminous brushstroke tip on Opening unfurl, bright starlight edge & vivid jewel-saturated impact splash!
                col += mix(rainbow, uColCore, 0.55) * unfurlTipGlow * 0.62;
                col += mix(uColGold, uColCore, 0.42) * sparkleBurnEdge * 0.24;
                col += mix(rainbow * 1.24, uColCore, 0.28) * vSplash * 0.38;

                gl_FragColor = vec4(col * uIntensity * 0.94, alpha);
              ` : mode === "veil" ? `
                float bodyAlpha = 1.0 - smoothstep(0.32, 0.95, raggedEdge);
                float silkStreak = smoothstep(0.28, 0.84, brushFine);
                float midReveal = smoothstep(0.22, 0.48, u);
                float alpha = bodyAlpha * (0.40 + 0.60 * silkStreak) * midReveal * tipFeath * unfurlMask * erodeMask * uOpacityBase * uGlobalAlpha;
                if (alpha < 0.01) discard;

                float hueT = mix(vHueSpan.x, vHueSpan.y, smoothstep(0.05, 0.96, u))
                           + (brushCoarse - 0.5) * 0.070
                           + sin(uTime * 0.18 + vSeed * 5.0) * 0.022;
                vec3 rainbow = adjustSaturation(
                  sampleSpectrum(hueT, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
                  uSaturation
                );
                vec3 col = rainbow * (0.68 + 0.46 * silkStreak) * (1.0 + uSurge * 0.14) * uIntensity;
                col += mix(uColGold, uColCore, 0.45) * sparkleBurnEdge * 0.14;
                gl_FragColor = vec4(col, alpha);
              ` : `
                float bodyAlpha = 1.0 - smoothstep(0.42, 0.95, raggedEdge);
                float alpha = bodyAlpha * smoothstep(0.14, 0.34, u) * tipFeath * unfurlMask * erodeMask * uOpacityBase * uGlobalAlpha;
                if (alpha < 0.01) discard;

                float hueT = mix(vHueSpan.x, vHueSpan.y, smoothstep(0.05, 0.96, u))
                           + (brushCoarse - 0.5) * 0.070
                           + sin(uTime * 0.18 + vSeed * 5.0) * 0.022;
                vec3 rainbow = adjustSaturation(
                  sampleSpectrum(hueT, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
                  uSaturation
                );
                float edgeRim = smoothstep(0.56, 0.84, edgeDist) * (1.0 - smoothstep(0.84, 0.98, edgeDist));
                float silkSheen = smoothstep(0.52, 0.88, fbm(vec2(flowU * 2.2 + vSeed * 6.0, v * 7.5)));
                vec3 royalInk = mix(vec3(0.08, 0.025, 0.24), uColViolet * 0.42, 0.38 + 0.40 * bristle);
                vec3 col = royalInk + mix(uColViolet, uColMagenta, 0.45) * silkSheen * 0.28 + rainbow * edgeRim * (0.62 + 0.18 * uSurge) * uIntensity;
                gl_FragColor = vec4(col, alpha);
              `}
        }
      `
			});
		}
		const primaryRibGeo = staticGeos.primaryRib;
		const primaryRibMat = createRibbonShaderMat({
			mode: "primary",
			blending: three.NormalBlending,
			waveLag: 0,
			waveScale: 1,
			opacityBase: .96
		});
		const primaryRibMesh = reg("primaryRainbowRibbons", new three.Mesh(primaryRibGeo, primaryRibMat), primaryRibGeo, primaryRibMat);
		primaryRibMesh.renderOrder = 14;
		const veilRibGeo = seededGeos.veilRib;
		const veilRibMat = createRibbonShaderMat({
			mode: "veil",
			blending: three.NormalBlending,
			waveLag: .62,
			waveScale: 1.14,
			opacityBase: .44
		});
		const veilRibMesh = reg("secondaryVeilRibbons", new three.Mesh(veilRibGeo, veilRibMat), veilRibGeo, veilRibMat);
		veilRibMesh.renderOrder = 16;
		const darkRibGeo = seededGeos.darkRib;
		const darkRibMat = createRibbonShaderMat({
			mode: "dark",
			blending: three.NormalBlending,
			waveLag: .26,
			waveScale: .94,
			opacityBase: .72
		});
		const darkRibMesh = reg("darkCosmicInkRibbons", new three.Mesh(darkRibGeo, darkRibMat), darkRibGeo, darkRibMat);
		darkRibMesh.renderOrder = 10;
		const threadGeo = seededGeos.thread;
		const threadMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec4 aGeoA;
      attribute vec4 aGeoB;
      attribute vec4 aGeoC;
      attribute vec4 aGeoD;

      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveAmp;
      uniform float uTailSpread;
      uniform float uTailUnfurl;
      uniform float uCloseFlow;
      uniform float uArrowX;
      uniform float uImpactX;
      uniform float uImpactFollowX;

      varying vec2 vUv;
      varying vec2 vHueSpan;
      varying float vSeed;
      varying float vLocalUnfurl;
      varying float vSplash;

      vec3 evalThreadPos(float u) {
        float az       = aGeoA.x;
        float startX   = aGeoA.y;
        float len      = aGeoA.z;
        float endRad   = aGeoA.w;
        float flarePow = aGeoB.x;
        float cCyc     = aGeoB.y;
        float cPh      = aGeoB.z;
        float cAmp     = aGeoB.w;
        float hTwist   = aGeoC.x;
        float wPh      = aGeoC.z;
        float wFreq    = aGeoC.w;
        float wAmp     = aGeoD.x;

        float x = startX - u * len;
        float flare = safePow(u, flarePow) * endRad;
        float archS = sin(u * 3.14159265 * cCyc + cPh) * cAmp * smoothstep(0.05, 0.42, u);
        float swirlAng = az + u * hTwist + archS * 0.28;
        float sy = cos(swirlAng), sz = sin(swirlAng);
        float ty = -sz, tz = sy;
        float baseR = 0.14 + flare;
        vec3 p = vec3(x, baseR * sy + ty * archS * 0.72, baseR * sz + tz * archS * 0.72);

        float spreadFactor = (uTailSpread - 1.0) * smoothstep(0.05, 0.95, u)
                           + uCloseFlow * 0.08 * safePow(u, 0.85);
        p.yz *= (1.0 + spreadFactor);

        float tWave = uTime * uWaveSpeed + 0.14;
        float amp = wAmp * uWaveAmp * 2.02;
        float env = safePow(smoothstep(0.0, 0.88, u), 1.08) * (0.36 + 0.64 * u);

        float w1 = sin(u * wFreq * 4.7 - tWave * 3.30 + wPh);
        float w2 = sin(u * (wFreq * 2.55) - tWave * 2.00 + wPh * 1.618) * 0.56;
        float w3 = cos(u * (wFreq * 3.85) - tWave * 2.60 + wPh * 2.27);

        float radY = cos(az), radZ = sin(az);
        float swlY = -radZ, swlZ = radY;
        p.x += w1 * 0.20 * amp * env;
        p.y += (radY * (w1 + w2) * 0.46 + swlY * w3 * 0.38) * amp * env;
        p.z += (radZ * (w1 + w2) * 0.46 + swlZ * w3 * 0.38) * amp * env;

        p.x += uArrowX + uImpactFollowX;
        if (uCloseFlow > 0.0005) {
          p.yz = rot2D(p.yz, uCloseFlow * (0.12 + u * 0.22));
          p.y += uCloseFlow * 0.16 * u;
        }
        float ribStopT = uImpactX - 2.20 + (aGeoD.w - 0.5) * 4.60;
        float dImp = max(0.0, p.x - ribStopT);
        float overImp = (dImp * dImp) / (dImp + 2.60);
        float satFlareT = overImp / (1.0 + overImp * 0.20);
        if (overImp > 0.0) {
          float axialBrakeT = mix(0.22, 0.06, fract(aGeoD.w * 3.71));
          float curlSignT = (aGeoD.w > 0.5) ? 1.0 : -1.0;
          p.x -= overImp * axialBrakeT;
          p.yz = rot2D(p.yz, satFlareT * (0.56 + 0.26 * fract(aGeoD.w * 2.3)) * curlSignT);
          float rLen = max(length(p.yz), 0.14);
          p.yz += (p.yz / rLen) * (satFlareT * (1.80 + 0.58 * fract(aGeoD.w * 5.3)));
        }
        return p;
      }

      void main() {
        vUv = uv;
        vHueSpan = aGeoD.yz;
        vSeed = aGeoD.w;

        float ribDelay = fract(vSeed * 4.3) * 0.15;
        float localUnfurl = clamp((uTailUnfurl - ribDelay) / max(0.01, 1.0 - ribDelay), 0.0, 1.0);
        vLocalUnfurl = localUnfurl;

        float u = clamp(uv.x, 0.0, 1.0);
        float sideSign = uv.y * 2.0 - 1.0;

        float du = 0.014;
        vec3 pCurr = evalThreadPos(u);
        float dCurr = max(0.0, pCurr.x - (uImpactX - 1.15));
        vSplash = smoothstep(0.16, 2.10, dCurr);
        vec3 pNext = evalThreadPos(min(1.0, u + du));
        vec3 pPrev = evalThreadPos(max(0.0, u - du));
        vec3 liveT = normalize(pNext - pPrev + vec3(1e-5, 0.0, 0.0));

        vec4 mvPos = modelViewMatrix * vec4(pCurr, 1.0);
        vec3 tView = (modelViewMatrix * vec4(liveT, 0.0)).xyz;
        float lenXY = length(tView.xy);
        vec2 rawPerp = (lenXY > 0.001) ? (vec2(-tView.y, tView.x) / lenXY) : vec2(0.0, 1.0);
        vec2 fallbackPerp = (rawPerp.y < 0.0) ? vec2(0.0, -1.0) : vec2(0.0, 1.0);
        vec2 blendedPerp = mix(fallbackPerp, rawPerp, smoothstep(0.04, 0.16, lenXY));
        float bLen = length(blendedPerp);
        vec2 safePerp = (bLen > 1e-4) ? (blendedPerp / bLen) : vec2(1.0, 0.0);

        float taper = smoothstep(0.0, 0.12, u) * (1.0 - 0.65 * smoothstep(0.74, 1.0, u));
        float viewDist = max(1.0, -mvPos.z);
        float hw = max(aGeoC.y * (0.45 + 0.55 * taper), viewDist * 0.0019);
        mvPos.xy += safePerp * (sideSign * hw);

        gl_Position = projectionMatrix * mvPos;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uSurge;
      uniform float uErosion;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;

      varying vec2 vUv;
      varying vec2 vHueSpan;
      varying float vSeed;
      varying float vLocalUnfurl;
      varying float vSplash;

      void main() {
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = clamp(vUv.y, 0.0, 1.0);
        float unfurlMask = smoothstep(u - 0.14, u + 0.04, vLocalUnfurl * 1.15) * smoothstep(0.0, 0.08, vLocalUnfurl);
        if (unfurlMask < 0.005) discard;

        float edgeDist = abs(v - 0.5) * 2.0;
        float coreLine = exp(-(edgeDist * edgeDist) * 5.2);
        float outerContour = exp(-(edgeDist * edgeDist) * 1.9);
        float pulse = 0.80 + 0.22 * sin(u * 11.0 - uTime * uWaveSpeed * 2.8 + vSeed * 12.0);

        float rootWeld = smoothstep(0.0, 0.09, u);
        float tipFeath = 1.0 - smoothstep(0.74, 1.0, u);
        float ribStagger = fract(vSeed * 4.3) * 0.86;
        float erodeActive = smoothstep(0.0, 0.05, uErosion);
        float erodeMask = mix(1.0, 1.0 - smoothstep(0.0, 0.68, uErosion * 1.72 + vSplash * 0.24 * erodeActive - ribStagger - u * 0.14), erodeActive);

        vec3 prism = adjustSaturation(
          sampleSpectrum(mix(vHueSpan.x, vHueSpan.y, u), uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );
        vec3 rimCol = mix(vec3(0.08, 0.025, 0.30), prism * 0.50, 0.32);
        vec3 coreCol = mix(prism, uColCore * 1.18, 0.80);
        vec3 col = mix(rimCol, coreCol, smoothstep(0.28, 0.80, coreLine));

        float alpha = outerContour * rootWeld * tipFeath * unfurlMask * erodeMask * uGlobalAlpha * 0.88;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * pulse * (1.0 + uSurge * 0.18) * uIntensity, alpha);
      }
    `
		});
		const threadMesh = reg("calligraphyLightThreads", new three.Mesh(threadGeo, threadMat), threadGeo, threadMat);
		threadMesh.renderOrder = 23;
		const curtainGeo = seededGeos.curtain;
		const curtainMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec3 aMeta;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveAmp;
      uniform float uTailSpread;
      uniform float uCloseFlow;
      uniform float uErosion;
      uniform float uArrowX;
      uniform float uImpactFollowX;
      varying vec2 vUv;
      varying vec3 vMeta;
      void main() {
        vUv = uv;
        vMeta = aMeta;
        if (uErosion * 1.65 - aMeta.x * 0.42 >= 0.505) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 p = position;
        float u = clamp(uv.x, 0.0, 1.0);
        p.yz *= mix(1.0, uTailSpread + uCloseFlow * 0.10, smoothstep(0.1, 0.9, u));
        p.y += sin(u * 3.2 - uTime * uWaveSpeed * 0.85 + aMeta.y) * 0.24 * u * uWaveAmp;
        p.z += cos(u * 2.8 - uTime * uWaveSpeed * 0.70 + aMeta.y * 1.4) * 0.24 * u * uWaveAmp;
        p.x += uArrowX + uImpactFollowX * 0.52;
        if (uCloseFlow > 0.0005) {
          p.yz = rot2D(p.yz, uCloseFlow * 0.14 * u);
        }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uTailUnfurl;
      uniform float uSurge;
      uniform float uErosion;
      uniform float uGlobalAlpha;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying vec3 vMeta;
      void main() {
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = clamp(vUv.y, 0.0, 1.0);
        float unfurl = smoothstep(u - 0.16, u + 0.06, uTailUnfurl * 1.15) * smoothstep(0.0, 0.08, uTailUnfurl);
        float dissolve = 1.0 - smoothstep(0.0, 0.50, uErosion * 1.65 - vMeta.x * 0.42);
        float edgeV = max(0.0, sin(v * 3.14159265));
        float edgeU = smoothstep(0.0, 0.20, u) * (1.0 - smoothstep(0.65, 1.0, u));
        float baseMask = (edgeV * edgeV) * edgeU * unfurl * dissolve * uGlobalAlpha * 0.64;
        if (baseMask < 0.005) discard;

        float vnA = max(vnoise(vec2(v * 18.0 + vMeta.z * 5.0, u * 3.4 - uTime * 1.15)), 0.0);
        float vnB = max(vnoise(vec2(v * 36.0 - vMeta.z * 3.0, u * 5.6 - uTime * 1.85)), 0.0);
        float rayA = vnA * sqrt(sqrt(vnA));
        float rayB = vnB * sqrt(vnB);
        float rays = rayA * 0.68 + rayB * 0.45;
        float shimmer = 0.72 + 0.28 * sin(v * 14.0 + uTime * 3.2 + vMeta.y);
        float a = baseMask * (0.42 + 0.58 * rays) * shimmer;
        if (a < 0.005) discard;

        vec3 colA = mix(uColViolet * 1.12, uColMagenta * 1.05, 0.48 + 0.44 * sin(vMeta.x * 6.28 + u * 2.2 - uTime * 0.85));
        vec3 col = mix(colA, uColCyan * 1.08, smoothstep(0.46, 0.88, rays) * 0.62);
        col = adjustSaturation(col, uSaturation * 1.14);
        gl_FragColor = vec4(col * uIntensity * (1.14 + uSurge * 0.34) * a, a);
      }
    `
		});
		const curtainMesh = reg("auroraCurtainRays", new three.Mesh(curtainGeo, curtainMat), curtainGeo, curtainMat);
		curtainMesh.renderOrder = 8;
		const slipGeo = staticGeos.slip;
		const slipMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      attribute float aConeId;
      uniform float uArrowX;
      varying vec2 vUv;
      varying float vConeId;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vConeId = aConeId;
        vec3 p = position;
        p.x += uArrowX;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uHeadForge;
      uniform float uSurge;
      uniform float uHeadShatter;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vConeId;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float u = clamp(vUv.x, 0.0, 1.0);
        // Clear the front faceted crystal arrowhead tip (u < 0.10) so crystal facets stay 100% razor-readable!
        float endFade = smoothstep(0.08, 0.24, u) * (1.0 - smoothstep(0.56, 1.0, u));
        float dissolve = 1.0 - smoothstep(0.0, 0.78, uHeadShatter);
        float mask0 = endFade * smoothstep(0.18, 0.72, uHeadForge) * dissolve * uGlobalAlpha * mix(0.90, 0.70, vConeId);
        if (mask0 < 0.008) discard;

        float v = clamp(vUv.y, 0.0, 1.0);
        float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float fresnel = safePow(1.0 - ndv, 1.65);

        // Fierce razor-sharp twin aerodynamic Mach bow-shock chevrons trailing cleanly BEHIND the faceted crystal nose!
        float spiralAngle = (v * 4.0 + u * 2.45 - uTime * 3.45 + vConeId * 0.5) * 6.2831853;
        float ribbonBand = smoothstep(0.38, 0.88, 0.5 + 0.5 * sin(spiralAngle));
        float bowChevron = exp(-((u - 0.25) * (u - 0.25)) * 120.0) * 0.44 * (0.35 + 0.65 * fresnel);
        float vAngS = v * 6.2831853;
        float fineFlow = 0.44 + 0.56 * vnoise(vec2(cos(vAngS) * 5.2, sin(vAngS) * 5.2) + vec2(u * 12.5 - uTime * 14.5, vConeId * 3.7));

        float a = clamp((0.28 + 0.72 * fresnel) * (0.20 + 0.80 * ribbonBand) * fineFlow + bowChevron, 0.0, 1.0) * mask0;
        if (a < 0.008) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(v + u * 0.62 - uTime * 0.88 + vConeId * 0.35, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.34
        );
        vec3 col = mix(prism * 1.20, uColCore * 1.24, clamp(0.28 * (1.0 - u) + 0.34 * ribbonBand + bowChevron * 0.42, 0.0, 0.78));
        gl_FragColor = vec4(col * uIntensity * (1.18 + uSurge * 0.32) * a, a);
      }
    `
		});
		const slipMesh = reg("prismSlipstreamCones", new three.Mesh(slipGeo, slipMat), slipGeo, slipMat);
		slipMesh.renderOrder = 20;
		const shockGeo = staticGeos.shock;
		const shockMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aRingPhase;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uArrowX;
      varying vec2 vUv;
      varying float vLife;
      varying float vPhase;
      void main() {
        vUv = uv;
        vPhase = aRingPhase;
        float life = fract(uTime * 1.48 * max(0.45, uWaveSpeed) + aRingPhase);
        vLife = life;
        // Razor-sleek swept conical Mach shock-collars peeling off behind the arrowhead (ZERO thick rainbow lamp-shades!)
        float xPos = mix(3.70, -7.60, safePow(life, 0.86)) + uArrowX;
        float rad  = mix(0.62, 4.30, safePow(life, 0.58));
        float thickX = mix(0.42, 0.84, life);
        vec3 p = vec3(position.x * thickX + xPos, position.y * rad, position.z * rad);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uHeadForge;
      uniform float uSurge;
      uniform float uHeadShatter;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vLife;
      varying float vPhase;
      void main() {
        float vy = clamp(vUv.y, 0.0, 1.0);
        // Razor-crisp leading Mach shock lip (vy 0..0.14) with short speed-torn wake (ZERO chunky accordion bands!)
        float leadEdge = smoothstep(0.0, 0.12, vy) * (1.0 - smoothstep(0.16, 0.62, vy));
        float sharpRing = leadEdge;

        float lifeEnv = smoothstep(0.0, 0.08, vLife) * (1.0 - smoothstep(0.36, 0.94, vLife));
        // Jagged speed-torn conical Mach-collar arcs with fierce anime contrast!
        float arcBreak = smoothstep(0.28, 0.74, 0.5 + 0.5 * sin(vUv.x * 12.56637 + vPhase * 18.85 - uTime * 6.5));
        float teeth = smoothstep(0.20, 0.74, 0.5 + 0.5 * sin(vUv.x * 43.9823 - uTime * 12.5 + vPhase * 12.56));
        float seg = arcBreak * (0.42 + 0.58 * teeth);
        float dissolve = 1.0 - smoothstep(0.0, 0.75, uHeadShatter);
        float a = sharpRing * lifeEnv * seg * smoothstep(0.30, 0.85, uHeadForge) * dissolve * uGlobalAlpha * (0.86 + uSurge * 0.14);
        if (a < 0.01) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(vUv.x + vPhase + vLife * 0.55 - uTime * 0.55, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.38
        );
        vec3 chromaInk = mix(vec3(0.055, 0.014, 0.28), prism * 0.55, 0.42);
        float hotLead = (1.0 - smoothstep(0.08, 0.42, vy)) * (1.0 - vLife * 0.45);
        vec3 hotEdge = mix(prism * 1.20, uColCore * 1.26, clamp(hotLead * 0.72, 0.0, 0.78));
        vec3 col = mix(chromaInk, hotEdge, smoothstep(0.16, 0.62, sharpRing));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const shockMesh = reg("chromaticShockRings", new three.Mesh(shockGeo, shockMat), shockGeo, shockMat);
		shockMesh.renderOrder = 24;
		const hollowStarGeo = seededGeos.hollowStar;
		const hollowStarMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec3 aAnchor;
      attribute vec4 aMeta;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveAmp;
      uniform float uTailSpread;
      uniform float uDensity;
      uniform float uStarIntensity;
      uniform float uTailUnfurl;
      uniform float uCloseFlow;
      uniform float uFinaleBurst;
      uniform float uArrowX;
      uniform float uImpactX;
      uniform float uImpactFollowX;

      varying vec2 vUv;
      varying float vPhase;
      varying float vVis;

      void main() {
        vUv = uv;
        vPhase = aMeta.z;
        float rankVis = step(aMeta.w, max(0.15, uDensity));

        float drift = fract(aAnchor.x + uTime * 0.125 * uWaveSpeed);
        float x = mix(1.85, -9.20, drift);
        float along = clamp((1.9 - x) / 11.1, 0.0, 1.0);
        float unfurlBound = smoothstep(along - 0.08, along + 0.06, uTailUnfurl * 1.08) * smoothstep(0.0, 0.08, uTailUnfurl);

        // Smooth outward & upward zero-G float + live arrow momentum follow-through!
        float burstExp = 1.0 + uCloseFlow * 0.30;
        float r = aAnchor.y * mix(0.42, 1.05, along) * mix(1.0, uTailSpread, along * 0.72) * burstExp;
        float az = aAnchor.z + sin(uTime * 0.38 * uWaveSpeed + aMeta.z) * 0.16 * uWaveAmp + uCloseFlow * 0.35;

        float xRaw = x + uArrowX + uImpactFollowX * 0.78 + uCloseFlow * 0.32 * sin(aMeta.z);
        float dImpS = max(0.0, xRaw - (uImpactX - 1.10 + (aMeta.w - 0.5) * 1.60));
        float overS = (dImpS * dImpS) / (dImpS + 2.15);
        float satS = overS / (1.0 + overS * 0.26);
        float rSplash = r + satS * 1.08;
        vec3 center = vec3(
          xRaw - overS * 0.52,
          max(-6.8, rSplash * cos(az) + sin(uTime * 0.78 * uWaveSpeed + aMeta.z) * 0.22 * uWaveAmp * along + uCloseFlow * 0.08 - (uFinaleBurst * uFinaleBurst) * 0.75),
          rSplash * sin(az) + cos(uTime * 0.65 * uWaveSpeed + aMeta.z * 1.3) * 0.22 * uWaveAmp * along
        );

        float personalEnd = 0.64 + fract(aMeta.w * 3.17) * 0.36;
        float pFade = 1.0 - smoothstep(personalEnd - 0.28, personalEnd, uFinaleBurst);

        float driftEnv = smoothstep(0.0, 0.14, drift) * (1.0 - smoothstep(0.82, 1.0, drift));
        float twinkle = 0.86 + 0.14 * sin(uTime * 2.4 + aMeta.z * 3.1);
        float sc = aMeta.x * twinkle * rankVis * driftEnv * unfurlBound;
        vVis = rankVis * driftEnv * unfurlBound * pFade * clamp(uStarIntensity, 0.0, 2.0);

        float ang = aMeta.z + uTime * aMeta.y + uCloseFlow * 0.75;
        float ca = cos(ang), sa = sin(ang);
        vec2 quad = vec2(position.x * ca - position.y * sa, position.x * sa + position.y * ca) * sc;

        vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
        mvCenter.xy += quad;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;

      varying vec2 vUv;
      varying float vPhase;
      varying float vVis;

      float sdStar5(vec2 p, float r, float rf) {
        const vec2 k1 = vec2(0.809016994375, -0.587785252292);
        const vec2 k2 = vec2(-k1.x, k1.y);
        p.x = abs(p.x);
        p -= 2.0 * max(dot(k1, p), 0.0) * k1;
        p -= 2.0 * max(dot(k2, p), 0.0) * k2;
        p.x = abs(p.x);
        p.y -= r;
        vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
        float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
        return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
      }

      void main() {
        if (vVis < 0.01) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        p.x *= 1.0 + 0.06 * sin(vPhase * 5.0);
        p.y *= 1.0 - 0.06 * cos(vPhase * 3.0);
        float wobble = 0.018 * sin(atan(p.y, p.x + 1e-5) * 3.0 + vPhase * 4.0);
        float d = sdStar5(p, 0.70, 0.44) + wobble;
        float ad = abs(d);

        float innerWhite = 1.0 - smoothstep(0.028, 0.072, ad);
        float outerOutline = 1.0 - smoothstep(0.082, 0.175, ad);
        float a = clamp(outerOutline * 0.86 + innerWhite * 0.14, 0.0, 1.0) * min(1.0, vVis) * uGlobalAlpha;
        if (a < 0.01) discard;

        vec3 tint = sampleSpectrum(fract(vPhase * 0.37), uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet);
        vec3 darkRim = mix(vec3(0.08, 0.025, 0.30), tint * 0.44, 0.30);
        vec3 whiteStroke = mix(tint, uColCore * 1.22, 0.86);
        vec3 col = mix(darkRim, whiteStroke, smoothstep(0.24, 0.82, innerWhite));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const hollowStarMesh = reg("hollowOutlineStars", new three.Mesh(hollowStarGeo, hollowStarMat), hollowStarGeo, hollowStarMat);
		hollowStarMesh.renderOrder = 28;
		const sparkGeo = seededGeos.spark;
		const sparkMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec3 aAnchor;
      attribute vec4 aMeta;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uTailSpread;
      uniform float uDensity;
      uniform float uStarIntensity;
      uniform float uTailUnfurl;
      uniform float uCloseFlow;
      uniform float uFinaleBurst;
      uniform float uArrowX;
      uniform float uImpactX;
      uniform float uImpactFollowX;

      varying vec2 vUv;
      varying float vPhase;
      varying float vVis;

      void main() {
        vUv = uv;
        vPhase = aMeta.z;
        float rankVis = step(aMeta.w, max(0.15, uDensity));

        float drift = fract(aAnchor.x + uTime * 0.185 * uWaveSpeed);
        float x = mix(3.15, -9.30, drift);
        float along = clamp((3.2 - x) / 12.5, 0.0, 1.0);
        float unfurlBound = smoothstep(along - 0.10, along + 0.06, uTailUnfurl * 1.12) * smoothstep(0.0, 0.08, uTailUnfurl);

        float r = aAnchor.y * mix(0.32, 1.05, along) * mix(1.0, uTailSpread, along * 0.72) * (1.0 + uCloseFlow * 0.32);
        float az = aAnchor.z + uTime * 0.09 * uWaveSpeed + uCloseFlow * 0.44;
        float xRawSp = x + uArrowX + uImpactFollowX * 0.80;
        float dImpSp = max(0.0, xRawSp - (uImpactX - 1.10 + (aMeta.w - 0.5) * 1.60));
        float overSp = (dImpSp * dImpSp) / (dImpSp + 2.15);
        float satSp = overSp / (1.0 + overSp * 0.26);
        float rSp = r + satSp * 1.10;
        vec3 center = vec3(xRawSp - overSp * 0.52, rSp * cos(az) + uCloseFlow * 0.08 - (uFinaleBurst * uFinaleBurst) * 0.95, rSp * sin(az));

        float personalEnd = 0.60 + fract(aMeta.w * 4.71) * 0.40;
        float pFade = 1.0 - smoothstep(personalEnd - 0.28, personalEnd, uFinaleBurst);

        float twk = safePow(0.5 + 0.5 * sin(uTime * aMeta.y + aMeta.z * 5.0), 2.0);
        float env = smoothstep(0.0, 0.12, drift) * (1.0 - smoothstep(0.84, 1.0, drift));
        float sc = aMeta.x * (0.56 + 0.64 * twk) * rankVis * env * unfurlBound;
        vVis = rankVis * env * unfurlBound * pFade * (0.40 + 0.72 * twk) * clamp(uStarIntensity, 0.0, 2.0);

        vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
        mvCenter.xy += position.xy * sc;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vPhase;
      varying float vVis;
      void main() {
        if (vVis < 0.01) discard;
        vec2 p = abs(vUv - 0.5) * 2.0;
        float crossH = exp(-p.y * 15.0) * max(0.0, 1.0 - p.x);
        float crossV = exp(-p.x * 15.0) * max(0.0, 1.0 - p.y);
        float centerDot = exp(-dot(p, p) * 18.0);
        float star = clamp((crossH + crossV) * 0.95 + centerDot * 1.15, 0.0, 1.2);
        float a = clamp(star, 0.0, 1.0) * vVis * uGlobalAlpha;
        if (a < 0.01) discard;
        vec3 tint = sampleSpectrum(fract(vPhase * 0.53), uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet);
        vec3 col = mix(tint, uColCore * 1.24, smoothstep(0.22, 0.78, star));
        gl_FragColor = vec4(col * uIntensity * a, a);
      }
    `
		});
		const sparkMesh = reg("fourPointSparkleStars", new three.Mesh(sparkGeo, sparkMat), sparkGeo, sparkMat);
		sparkMesh.renderOrder = 27;
		const moteGeo = seededGeos.mote;
		const moteMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec4 aSeed;
      attribute vec3 aMisc;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveAmp;
      uniform float uTailSpread;
      uniform float uDensity;
      uniform float uTailUnfurl;
      uniform float uCloseFlow;
      uniform float uFinaleBurst;
      uniform float uArrowX;
      uniform float uImpactX;
      uniform float uImpactFollowX;

      varying vec2 vUv;
      varying float vHue;
      varying float vVis;
      varying float vWaistPure;

      void main() {
        vUv = uv;
        vHue = aMisc.x;
        float rankVis = step(aSeed.w, max(0.20, uDensity));

        float life = fract(aMisc.z * 0.15915 + uTime * aSeed.z * 2.45 * uWaveSpeed);
        float x = mix(2.70, -9.50, life);
        float along = clamp((2.7 - x) / 12.2, 0.0, 1.0);
        float unfurlBound = smoothstep(along - 0.10, along + 0.06, uTailUnfurl * 1.10) * smoothstep(0.0, 0.08, uTailUnfurl);

        float waistZone = smoothstep(-1.35, -0.15, x);
        vWaistPure = waistZone * (1.0 - smoothstep(0.0, 0.25, uFinaleBurst));

        float flare = safePow(life, 0.85) * aSeed.y * uTailSpread * (1.0 + uCloseFlow * 0.32);
        float az = aSeed.x + life * 2.05 + sin(uTime * 0.80 * uWaveSpeed + aMisc.z) * 0.24 * uWaveAmp + uCloseFlow * 0.58;
        float xRawM = x + uArrowX + uImpactFollowX * 0.82;
        float dImpM = max(0.0, xRawM - (uImpactX - 1.10 + (aSeed.w - 0.5) * 1.60));
        float overM = (dImpM * dImpM) / (dImpM + 2.15);
        float satM = overM / (1.0 + overM * 0.26);
        float flareM = flare + satM * 1.12;
        vec3 center = vec3(
          xRawM - overM * 0.52,
          flareM * cos(az) + sin(life * 4.8 - uTime * 1.30 * uWaveSpeed + aMisc.z) * 0.26 * life * uWaveAmp + uCloseFlow * 0.08 - (uFinaleBurst * uFinaleBurst) * 1.25,
          flareM * sin(az) + cos(life * 4.2 - uTime * 1.02 * uWaveSpeed + aMisc.z) * 0.26 * life * uWaveAmp
        );

        float personalEnd = 0.62 + fract(aSeed.w * 5.13) * 0.38;
        float pFade = 1.0 - smoothstep(personalEnd - 0.28, personalEnd, uFinaleBurst);

        float env = smoothstep(0.0, 0.10, life) * (1.0 - smoothstep(0.75, 1.0, life));
        float waistScale = mix(1.0, 0.42, vWaistPure);
        float sc = aMisc.y * waistScale * (0.80 + 0.30 * sin(uTime * 3.4 + aMisc.z)) * rankVis * env * unfurlBound;
        vVis = rankVis * env * unfurlBound * pFade * mix(1.0, 0.58, vWaistPure);

        vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
        mvCenter.xy += vec2(position.x * sc * 3.60, position.y * sc * 1.15);
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vHue;
      varying float vVis;
      varying float vWaistPure;
      void main() {
        if (vVis < 0.01) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float d = length(p);
        float dotShape = smoothstep(1.0, 0.12, d);
        float a = dotShape * vVis * uGlobalAlpha * 0.90;
        if (a < 0.008) discard;
        vec3 prism = adjustSaturation(
          sampleSpectrum(vHue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );
        vec3 waistTint = mix(uColCyan, uColCore, 0.72);
        vec3 baseCol = mix(prism, waistTint, vWaistPure * 0.85);
        vec3 col = mix(baseCol, uColCore, smoothstep(0.55, 0.95, dotShape) * 0.52);
        gl_FragColor = vec4(col * uIntensity * 1.12 * a, a);
      }
    `
		});
		const moteMesh = reg("prismaticStardustMotes", new three.Mesh(moteGeo, moteMat), moteGeo, moteMat);
		moteMesh.renderOrder = 26;
		const stippleGeo = seededGeos.stipple;
		const stippleMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec2 aHueSpan;
      attribute vec4 aWaveMeta;
      attribute vec3 aWaveDirA;
      attribute vec3 aWaveDirB;
      attribute vec3 aSpreadVec;

      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveAmp;
      uniform float uTailSpread;
      uniform float uCloseFlow;
      uniform float uArrowX;
      uniform float uImpactX;
      uniform float uImpactFollowX;

      varying vec2 vUv;
      varying vec2 vHueSpan;
      varying float vSeed;

      void main() {
        vUv = uv;
        vHueSpan = aHueSpan;
        vSeed = aWaveMeta.w;

        float u = clamp(uv.x, 0.0, 1.0);
        vec3 p = position;
        p.yz += aSpreadVec.yz * ((uTailSpread - 1.0) * smoothstep(0.08, 0.95, u) + uCloseFlow * 0.10 * safePow(u, 0.85));

        float tWave = uTime * uWaveSpeed - 0.32;
        float env = safePow(smoothstep(0.0, 0.95, u), 1.25);
        float w1 = sin(u * aWaveMeta.y * 3.9 - tWave * 1.38 + aWaveMeta.x);
        float w3 = cos(u * aWaveMeta.y * 3.3 - tWave * 1.04 + aWaveMeta.x * 2.1);
        p.yz += (aWaveDirA.yz * w1 * 0.42 + aWaveDirB.yz * w3 * 0.34) * aWaveMeta.z * uWaveAmp * env;

        p.x += uArrowX + uImpactFollowX;
        if (uCloseFlow > 0.0005) {
          p.yz = rot2D(p.yz, uCloseFlow * (0.08 + u * 0.15));
          p.y += uCloseFlow * 0.16 * u;
        }
        float ribStopA = uImpactX - 1.90 + (vSeed - 0.5) * 3.80;
        float dImpA = max(0.0, p.x - ribStopA);
        float overImpA = (dImpA * dImpA) / (dImpA + 2.80);
        float satA = overImpA / (1.0 + overImpA * 0.24);
        if (overImpA > 0.0) {
          p.x -= overImpA * mix(0.24, 0.08, fract(vSeed * 3.71));
          float rLen = max(length(p.yz), 0.14);
          p.yz += (p.yz / rLen) * (satA * (1.28 + 0.36 * fract(vSeed * 5.3)));
        }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uTailUnfurl;
      uniform float uSurge;
      uniform float uErosion;
      uniform float uGlobalAlpha;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying vec2 vHueSpan;
      varying float vSeed;
      void main() {
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = clamp(vUv.y, 0.0, 1.0);
        float unfurl = smoothstep(u - 0.08, u + 0.10, max(0.0, uTailUnfurl - 0.16) * 1.30) * smoothstep(0.16, 0.26, uTailUnfurl);
        float edgeV = max(0.0, sin(v * 3.14159265));
        float edgeU = smoothstep(0.08, 0.30, u) * (1.0 - smoothstep(0.68, 1.0, u));
        float dissolve = 1.0 - smoothstep(0.0, 0.46, uErosion * 1.35 - vSeed * 0.48);
        float baseMask = (edgeV * edgeV) * edgeU * unfurl * dissolve * uGlobalAlpha * (0.34 + uSurge * 0.14);
        if (baseMask < 0.006) discard;

        float verticalStreaks = safePow(vnoise(vec2(u * 14.0 - uTime * uWaveSpeed * 0.55 + vSeed * 9.0, v * 42.0)), 1.65);
        float silkGlaze = fbm(vec2(u * 4.0 - uTime * 0.25 + vSeed * 5.0, v * 6.0));
        float sheen = smoothstep(0.24, 0.84, verticalStreaks * 0.70 + silkGlaze * 0.45);
        float a = sheen * baseMask;
        if (a < 0.006) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(mix(vHueSpan.x, vHueSpan.y, u), uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.12
        );
        gl_FragColor = vec4(prism * uIntensity * a, a);
      }
    `
		});
		const stippleMesh = reg("chromaticBrushAura", new three.Mesh(stippleGeo, stippleMat), stippleGeo, stippleMat);
		stippleMesh.renderOrder = 11;
		const petalGeo = seededGeos.petal;
		const petalMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec4 aAnchor;
      attribute vec4 aMeta;
      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveAmp;
      uniform float uTailSpread;
      uniform float uDensity;
      uniform float uTailUnfurl;
      uniform float uCloseFlow;
      uniform float uFinaleBurst;
      uniform float uArrowX;
      uniform float uImpactX;
      uniform float uImpactFollowX;

      varying vec2 vUv;
      varying float vHue;
      varying float vVis;

      void main() {
        vUv = uv;
        vHue = aMeta.x;
        float rankVis = step(aAnchor.w, max(0.20, uDensity));

        float life = fract(aMeta.w * 0.15915 + uTime * aAnchor.z * uWaveSpeed);
        float x = mix(-1.40, -9.90, life) + uArrowX + uImpactFollowX * 0.85 + uCloseFlow * (0.72 * cos(aMeta.w * 3.0));
        float along = clamp((-1.0 - mix(-1.40, -9.90, life)) / 9.0, 0.0, 1.0);
        float unfurlBound = smoothstep(along - 0.10, along + 0.08, max(0.0, uTailUnfurl - 0.10) * 1.15) * smoothstep(0.10, 0.20, uTailUnfurl);

        // Smooth outward zero-G feather drift + impact barrier splash!
        float burstFan = 1.0 + uCloseFlow * 0.45;
        float flare = (0.72 + safePow(life, 0.80) * aAnchor.y) * uTailSpread * burstFan;
        float az = aAnchor.x + life * 1.25 + sin(uTime * 0.70 * uWaveSpeed + aMeta.w) * 0.28 * uWaveAmp + uCloseFlow * 0.82;

        float dImpP = max(0.0, x - (uImpactX - 1.10 + (aAnchor.w - 0.5) * 1.60));
        float overP = (dImpP * dImpP) / (dImpP + 2.15);
        float satP = overP / (1.0 + overP * 0.26);
        float flareP = flare + satP * 1.14;
        vec3 center = vec3(
          x - overP * 0.52,
          max(-6.8, flareP * cos(az) + sin(life * 4.4 - uTime * 1.18 * uWaveSpeed + aMeta.w) * 0.34 * uWaveAmp + uCloseFlow * 0.12 - (uFinaleBurst * uFinaleBurst) * 1.65),
          flareP * sin(az) + cos(life * 3.9 - uTime * 0.92 * uWaveSpeed + aMeta.w) * 0.34 * uWaveAmp
        );

        float personalEnd = 0.64 + fract(aAnchor.w * 3.73) * 0.34;
        float pFade = 1.0 - smoothstep(personalEnd - 0.28, personalEnd, uFinaleBurst);

        float env = smoothstep(0.0, 0.14, life) * (1.0 - smoothstep(0.72, 1.0, life));
        float burstReveal = mix(env, 1.0, smoothstep(0.05, 0.50, uFinaleBurst) * 0.30);
        float flutter = 0.58 + 0.42 * abs(cos(uTime * aMeta.z * 1.4 + aMeta.w));
        float sc = aMeta.y * rankVis * burstReveal * unfurlBound;
        vVis = rankVis * burstReveal * unfurlBound * pFade;

        float ang = aMeta.w + uTime * aMeta.z + uCloseFlow * 1.15;
        float ca = cos(ang), sa = sin(ang);
        vec2 p2 = vec2(position.x * 1.85, position.y * 0.72 * flutter) * sc;
        vec2 rot2 = vec2(p2.x * ca - p2.y * sa, p2.x * sa + p2.y * ca);

        vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
        mvCenter.xy += rot2;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vHue;
      varying float vVis;
      void main() {
        if (vVis < 0.01) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float curveY = p.y - 0.24 * (1.0 - p.x * p.x);
        float d = length(vec2(p.x * 0.95, curveY * 1.95));
        float shape = 1.0 - smoothstep(0.68, 0.96, d);
        float inner = 1.0 - smoothstep(0.32, 0.72, d);

        float a = shape * vVis * uGlobalAlpha * 0.94;
        if (a < 0.01) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(vHue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );
        vec3 darkEdge = mix(vec3(0.11, 0.035, 0.30), prism * 0.42, 0.45);
        vec3 col = mix(darkEdge, mix(prism, uColCore, 0.24 * inner), smoothstep(0.15, 0.75, inner));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const petalMesh = reg("prismaticPetalPlumes", new three.Mesh(petalGeo, petalMat), petalGeo, petalMat);
		petalMesh.renderOrder = 25;
		const astrolabeGeo = staticGeos.astrolabe;
		const astrolabeMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			extensions: { derivatives: true },
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec2 aRingMeta; // ringIdx 0..2, isTick
      uniform float uAstrolabeScale;
      uniform float uAstrolabeSpin;
      uniform float uAstrolabeX;
      varying vec2 vUv;
      varying vec2 vMeta;
      void main() {
        vUv = uv;
        vMeta = aRingMeta;
        float pivotX = mix(2.52, mix(2.40, 2.26, step(1.5, aRingMeta.x)), step(0.5, aRingMeta.x));
        vec3 local = position - vec3(pivotX, 0.0, 0.0);
        // Alternating counter-rotating gyroscopic spin anchored cleanly to the Bow Sight Gate!
        float dir = (mod(aRingMeta.x, 2.0) < 0.5) ? 1.0 : -1.0;
        float ang = uAstrolabeSpin * dir * (1.20 - aRingMeta.x * 0.20);
        local.yz = rot2D(local.yz, ang);
        float sc = uAstrolabeScale * (1.0 + aRingMeta.x * 0.03);
        vec3 p = vec3(uAstrolabeX + (pivotX - 2.40) * 0.7, 0.0, 0.0) + local * sc;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uAstrolabeVis;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying vec2 vMeta;
      void main() {
        if (uAstrolabeVis < 0.008) discard;
        float hue = fract(vUv.x + vMeta.x * 0.33 - uTime * 0.25);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );

        if (vMeta.y > 0.5) {
          // Sculpted celestial diamond star-pointers
          vec2 p = abs(vUv - 0.5) * 2.0;
          float d = p.x + p.y;
          float shape = 1.0 - smoothstep(0.75, 1.0, d);
          float a = shape * uAstrolabeVis * uGlobalAlpha * 0.94;
          if (a < 0.01) discard;
          float core = 1.0 - smoothstep(0.25, 0.68, d);
          vec3 rimDark = mix(vec3(0.14, 0.05, 0.42), prism * 0.55, 0.45);
          vec3 col = mix(rimDark, mix(prism, uColCore * 1.20, 0.65), core);
          gl_FragColor = vec4(col * uIntensity, a);
          return;
        }

        // Screen-space fwidth()-antialiased calligraphic arc-rings + 8 clean compass ticks (WebGL 1+2 safe!)
        float crossDist = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        #if defined(GL_OES_standard_derivatives) || __VERSION__ >= 300
        float fw = max(fwidth(crossDist), 0.06);
        #else
        float fw = 0.08;
        #endif
        float mainLine = 1.0 - smoothstep(0.16, 0.16 + fw * 2.2, crossDist);
        float td = abs(crossDist - 0.62);
        float twinLine = (1.0 - smoothstep(0.08, 0.08 + fw * 1.8, td)) * 0.58;
        float outerContour = exp(-(crossDist * crossDist) * 2.4);

        // 8 crisp celestial compass tick notches (aliasing-free!)
        float ticks = smoothstep(0.74, 0.94, sin(vUv.x * 50.2655)) * smoothstep(0.24, 0.80, crossDist);
        // Sculpted open calligraphic breaks on outer ring
        float arcGap = mix(1.0, smoothstep(0.12, 0.34, 0.5 + 0.5 * sin(vUv.x * 25.1327 + vMeta.x * 2.1)), step(0.5, vMeta.x) * 0.62);

        float bright = clamp(mainLine + twinLine + ticks * 0.55, 0.0, 1.0);
        vec3 rimDark = mix(vec3(0.10, 0.03, 0.34), prism * 0.50, 0.42);
        vec3 col = mix(rimDark, mix(prism, uColCore * 1.18, 0.58), smoothstep(0.18, 0.82, bright));
        float a = clamp(outerContour * 0.68 + bright * 0.32, 0.0, 1.0) * arcGap * uAstrolabeVis * uGlobalAlpha * 0.90;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const astrolabeMesh = reg("summonAstrolabeRings", new three.Mesh(astrolabeGeo, astrolabeMat), astrolabeGeo, astrolabeMat, bowAnchor);
		astrolabeMesh.renderOrder = 24;
		const cometGeo = staticGeos.comet;
		const cometMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec4 aCometMeta; // cometIdx, hue, az0, spiralSign
      uniform float uCometProg;
      uniform float uCometMode; // 0 = Bow charge/launch streams, 1 = Impact outward ricochets
      uniform float uTailSpread;
      uniform float uBowDriftX;
      uniform float uChargeTargetX;
      uniform float uImpactX;

      varying vec2 vUv;
      varying float vHue;

      vec3 evalCometPos(float u) {
        float cIdx = aCometMeta.x;
        float az0  = aCometMeta.z;
        float sgn  = aCometMeta.w;
        float pHead = clamp(uCometProg, 0.02, 1.0);

        if (uCometMode < 0.5) {
          // ACT I OVERCHARGE BOW DRAW: 7 blazing rainbow energy-river comets SIPHON INWARD from r=6.2u -> arrowhead core!
          float tailStart = max(0.0, pHead - 0.52);
          float pTime = mix(pHead, tailStart, u);
          float inv = 1.0 - pTime;
          float r = 0.22 + safePow(inv, 1.15) * 5.95;
          float theta = az0 + sgn * (pTime * 5.20);
          float startX = mix(-5.8, 3.6, fract(cIdx * 0.43 + 0.15));
          float x = mix(startX, uChargeTargetX, safePow(pTime, 0.85)) + uBowDriftX * 0.55;
          return vec3(x, r * cos(theta), r * sin(theta));
        } else {
          // ACT III SUPERNOVA IMPACT RICOCHET (graceful sweeping shooting-star arcs -> ZERO coiled vertical bed-springs!)
          float tailStart = max(0.0, pHead - 0.38);
          float pTime = mix(pHead, tailStart, u);
          float r = 0.28 + pTime * 5.85 * min(uTailSpread, 1.04);
          float theta = az0 + sgn * (pTime * 2.35 + pTime * pTime * 0.55);
          float relEndX = mix(-6.6, 6.8, fract(cIdx * 0.37 + 0.22));
          float x = relEndX * pTime;
          float buoyY = pTime * 0.42;
          return vec3(x, r * cos(theta) + buoyY, r * sin(theta));
        }
      }

      void main() {
        vUv = uv;
        vHue = aCometMeta.y;
        float u = clamp(uv.x, 0.0, 1.0);
        float sideSign = uv.y * 2.0 - 1.0;

        float du = 0.018;
        vec3 pCurr = evalCometPos(u);
        vec3 pNext = evalCometPos(min(1.0, u + du));
        vec3 pPrev = evalCometPos(max(0.0, u - du));
        vec3 liveT = normalize(pNext - pPrev + vec3(1e-5, 0.0, 0.0));

        vec4 mvPos = modelViewMatrix * vec4(pCurr, 1.0);
        vec3 tView = (modelViewMatrix * vec4(liveT, 0.0)).xyz;
        float lenXY = length(tView.xy);
        vec2 rawPerp = (lenXY > 0.001) ? (vec2(-tView.y, tView.x) / lenXY) : vec2(0.0, 1.0);
        vec2 fallbackPerp = (rawPerp.y < 0.0) ? vec2(0.0, -1.0) : vec2(0.0, 1.0);
        vec2 blendedPerp = mix(fallbackPerp, rawPerp, smoothstep(0.04, 0.16, lenXY));
        float bLen = length(blendedPerp);
        vec2 safePerp = (bLen > 1e-4) ? (blendedPerp / bLen) : vec2(1.0, 0.0);

        // Sleek blazing shooting-star comet head -> dramatic glowing silk whip-tail (extra lush during Act I draw convergence!)
        float modeBoost = mix(1.32, 1.0, uCometMode);
        float headBulb = 0.32 * modeBoost * safePow(smoothstep(0.0, 0.10, u), 0.62) * safePow(max(0.0, 1.0 - u), 0.95);
        float hw = max(headBulb, 0.024);
        mvPos.xy += safePerp * (sideSign * hw);

        gl_Position = projectionMatrix * mvPos;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uCometVis;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;

      varying vec2 vUv;
      varying float vHue;

      void main() {
        if (uCometVis < 0.008) discard;
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = clamp(vUv.y, 0.0, 1.0);
        float edgeDist = abs(v - 0.5) * 2.0;

        float brush = fbm(vec2(u * 8.0 - uTime * 3.5 + vHue * 9.0, v * 7.0));
        float core = exp(-(edgeDist * edgeDist) * 7.2);
        float halo = exp(-(edgeDist * edgeDist) * 2.2) * (0.72 + 0.28 * brush);
        float tailFade = smoothstep(0.0, 0.04, u) * safePow(max(0.0, 1.0 - u), 1.18);
        float a = clamp(core * 0.72 + halo * 0.46, 0.0, 1.0) * tailFade * uCometVis * uGlobalAlpha * 0.92;
        if (a < 0.008) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(vHue + u * 0.14, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.32
        );
        float headHot = 1.0 - smoothstep(0.0, 0.22, u);
        vec3 col = mix(prism * 1.05, uColCore * 1.26, clamp(headHot * 0.85 + core * 0.45, 0.0, 1.0));
        gl_FragColor = vec4(col * uIntensity * a, a);
      }
    `
		});
		const cometMesh = reg("summonCometOrbits", new three.Mesh(cometGeo, cometMat), cometGeo, cometMat, bowAnchor);
		cometMesh.renderOrder = 25;
		const apertureGeo = staticGeos.aperture;
		const apertureMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			extensions: { derivatives: true },
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aPlaneId;
      uniform float uApertureProg;
      uniform float uApertureMode;
      uniform float uApertureX;
      varying vec2 vUv;
      varying float vPlaneId;
      void main() {
        vUv = uv;
        vPlaneId = aPlaneId;
        // Anchored cleanly to Bow Muzzle Gate on Release (Mode 0) and Crisp Supernova Crest on Hit (Mode 1, strictly floor-safe!)
        float maxScale = mix(2.35, 2.95, uApertureMode);
        float sc = (0.48 + clamp(uApertureProg, 0.0, 1.0) * maxScale) * mix(1.0, 0.84, aPlaneId);
        vec3 p = position * sc;
        p.yz = rot2D(p.yz, uApertureProg * mix(0.85, -0.75, aPlaneId));
        p.x += uApertureX;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uApertureProg;
      uniform float uApertureVis;
      uniform float uApertureMode;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;

      varying vec2 vUv;
      varying float vPlaneId;

      void main() {
        if (uApertureVis < 0.008) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Keep center strictly hollow so the arrowhead core & front angle NEVER stack white-on-white!
        float hollowCenter = smoothstep(0.18, 0.36, r);
        float ang = atan(p.y, p.x + 1e-5);

        // Twin counter-rotated concave diamond astroids with screen-space fwidth() AA (ZERO sub-pixel flicker!)
        float rot1 = uApertureProg * 0.36;
        float rot2 = -uApertureProg * 0.30 + 0.78539816;
        vec2 p1 = abs(rot2D(p, rot1));
        vec2 p2 = abs(rot2D(p, rot2));
        float dAst1 = abs(safePow(p1.x, 0.62) + safePow(p1.y, 0.62) - 0.90);
        float dAst2 = abs(safePow(p2.x, 0.64) + safePow(p2.y, 0.64) - 0.76);

        float dCircle = abs(r - 0.86);
        #if defined(GL_OES_standard_derivatives) || __VERSION__ >= 300
        float fw1 = max(fwidth(dAst1), 0.014);
        float fw2 = max(fwidth(dAst2), 0.014);
        float fwC = max(fwidth(dCircle), 0.010);
        #else
        float fw1 = 0.022;
        float fw2 = 0.022;
        float fwC = 0.016;
        #endif
        float ast1Sharp = 1.0 - smoothstep(0.012, 0.012 + fw1 * 2.0, dAst1);
        float ast1Glow  = exp(-(dAst1 * dAst1) * 140.0) * 0.24;
        float ast2Sharp = (1.0 - smoothstep(0.010, 0.010 + fw2 * 2.0, dAst2)) * 0.72;
        float ast2Glow  = exp(-(dAst2 * dAst2) * 160.0) * 0.18;
        float thinRing = (1.0 - smoothstep(0.005, 0.005 + fwC * 1.6, dCircle)) * 0.58 + exp(-(dCircle * dCircle) * 340.0) * 0.08;

        float needles = safePow(max(0.0, cos(ang * 8.0 - rot1 * 8.0)), 44.0)
                      * smoothstep(0.24, 0.42, r) * (1.0 - smoothstep(0.76, 0.90, r)) * 0.36;

        float razorCore = clamp(ast1Sharp + ast2Sharp * 0.80 + thinRing * 0.65, 0.0, 1.0);
        float shape = clamp(ast1Sharp + ast1Glow + ast2Sharp + ast2Glow + thinRing + needles, 0.0, 1.0) * hollowCenter;
        float a = shape * uApertureVis * uGlobalAlpha * mix(0.56, 0.36, vPlaneId);
        if (a < 0.008) discard;

        float hue = fract(ang / 6.2831853 + uApertureProg * 0.36 + vPlaneId * 0.38);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.12
        );
        vec3 col = mix(prism * 1.02, uColCore * 1.10, smoothstep(0.24, 0.85, razorCore) * 0.60);
        gl_FragColor = vec4(col * uIntensity * a, a);
      }
    `
		});
		const apertureMesh = reg("summonPrismAperture", new three.Mesh(apertureGeo, apertureMat), apertureGeo, apertureMat, bowAnchor);
		apertureMesh.renderOrder = 26;
		const shardGeo = seededGeos.shard;
		const shardMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.NormalBlending,
			extensions: { derivatives: true },
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec4 aShInit; // relX0, az, speedR, speedX
      attribute vec4 aShMeta; // scale, hue, spinSpeed, personalLife
      uniform float uShardProg;
      uniform float uShardVis;
      uniform float uQualityScale;

      varying vec2 vUv;
      varying float vHue;
      varying float vFade;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vViewPos;

      void main() {
        vUv = uv;
        vHue = aShMeta.y;
        if (uQualityScale < 0.99 && fract(aShInit.y * 1.37) > uQualityScale) {
          vFade = 0.0;
          vN = vec3(0.0, 0.0, 1.0);
          vV = vec3(0.0, 0.0, 1.0);
          vViewPos = vec3(0.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        float p = clamp(uShardProg, 0.0, 1.0);
        // INSTANT 75ms ballistic outward explosion -> HEAVY air-drag deceleration & full 2.0s weighty gravity-arced crystal rain!
        float burstTravel = (1.0 - exp(-p * 26.0)) * 0.78;
        float liveMomentum = p * 0.26;
        float travel = burstTravel + liveMomentum;
        float shardShrink = 1.0 - smoothstep(aShMeta.w * 0.80, aShMeta.w, p);
        float pFade = smoothstep(0.0, 0.012, p) * shardShrink;
        vFade = pFade * uShardVis;
        if (vFade < 0.008) {
          vN = vec3(0.0, 0.0, 1.0);
          vV = vec3(0.0, 0.0, 1.0);
          vViewPos = vec3(0.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        // Heavy decelerating tumble: violent initial shatter spin -> weighty slow crystal glints as shards settle!
        float spinPhase = burstTravel * 3.8 + p * 2.4;
        float spinA = spinPhase * aShMeta.z + aShInit.y * 1.9;
        float spinB = spinPhase * aShMeta.z * 0.72 + aShInit.y * 1.37 + aShMeta.y * 6.2831;
        vec3 localP = position * (aShMeta.x * (0.34 + 0.66 * shardShrink));
        vec3 localN = normal;

        localP.yz = rot2D(localP.yz, spinA);
        localP.xy = rot2D(localP.xy, spinB);
        localN.yz = rot2D(localN.yz, spinA);
        localN.xy = rot2D(localN.xy, spinB);

        float r = 0.18 + travel * aShInit.z;
        float az = aShInit.y + burstTravel * 0.35;
        // True 3D blast-vector meteor velocity-streak stretch on detonation, easing smoothly into crisp heavy faceted gems!
        vec3 blastVec = vec3(aShInit.w, aShInit.z * cos(az), aShInit.z * sin(az));
        vec3 blastDir = normalize(blastVec + vec3(1e-5, 0.0, 0.0));
        float streakAmt = exp(-p * 18.0) * 4.8 + (1.0 - smoothstep(0.0, 0.55, p)) * 0.60;
        localP += blastDir * (dot(localP, blastDir) * streakAmt);

        // Real weighty ballistic arc: brief blast lift -> unmistakable heavy 2.5u downward crystal rain (floor-safe y_min >= +2.3u!)
        float ry = r * cos(az);
        if (ry < 0.0) ry *= 0.72;
        float gravArc = burstTravel * 0.28 - (p * p) * 2.85;
        vec3 center = vec3(
          aShInit.x + travel * aShInit.w,
          ry + gravArc,
          r * sin(az)
        );

        vec4 mv = modelViewMatrix * vec4(center + localP, 1.0);
        vViewPos = mv.xyz;
        vN = normalize(normalMatrix * localN);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;

      varying vec2 vUv;
      varying float vHue;
      varying float vFade;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vViewPos;

      void main() {
        if (vFade < 0.01) discard;
        // Knife-edge flat-cut diamond facet normal derived from screen-space view-position derivatives (WebGL 1+2 safe!)
        vec3 smoothN = normalize(vN);
        #if defined(GL_OES_standard_derivatives) || __VERSION__ >= 300
        vec3 rawFlat = cross(dFdx(vViewPos), dFdy(vViewPos));
        float fLen = length(rawFlat);
        vec3 flatN = (fLen > 1e-5) ? (rawFlat / fLen) : smoothN;
        vec3 N = normalize(mix(smoothN, flatN, 0.88));
        #else
        vec3 N = smoothN;
        #endif
        vec3 V = normalize(vV);

        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = safePow(1.0 - ndv, 1.55);

        const vec3 keyLight = vec3(0.441819, 0.805093, 0.392728);
        const vec3 rimLight = vec3(-0.621276, -0.350720, 0.701441);
        float diff = clamp(dot(N, keyLight), 0.0, 1.0);
        float rimDiff = clamp(dot(N, rimLight), 0.0, 1.0);
        float glint = safePow(clamp(dot(reflect(-keyLight, N), V), 0.0, 1.0), 24.0);

        // Distinct per-facet dispersion shift so neighboring cut faces flash contrasting jewel hues!
        vec3 prism = adjustSaturation(
          sampleSpectrum(vHue + dot(N, vec3(0.32, 0.45, -0.25)) * 0.32, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.12
        );
        vec3 deepFacet = mix(vec3(0.10, 0.04, 0.34), prism * 0.44, 0.45);
        vec3 col = mix(deepFacet, prism, smoothstep(0.10, 0.72, diff * 0.75 + rimDiff * 0.35));
        col += prism * fresnel * 0.68 + uColCore * (glint * 1.35 + fresnel * 0.42);

        float a = clamp((0.76 + 0.24 * fresnel) * vFade * uGlobalAlpha, 0.0, 0.96);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const shardMesh = reg("finalePrismShards", new three.Mesh(shardGeo, shardMat), shardGeo, shardMat, impactAnchor);
		shardMesh.renderOrder = 29;
		const bowGeo = staticGeos.bow;
		const bowMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec2 aBowMeta; // (s in -1..1, partId 0=main, 1=filigree, 2=riser)
      uniform float uTime;
      uniform float uBowDraw;
      uniform float uBowDriftX;
      varying vec2 vUv;
      varying vec2 vBowMeta;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vBowMeta = aBowMeta;
        vec3 p = position;
        float s = aBowMeta.x;
        float s2 = s * s;
        // Violent deep recurve bow limb flex (-0.95u!) under extreme overcharge tension + subtle full-draw quiver!
        float quiver = smoothstep(0.62, 1.0, uBowDraw) * sin(uTime * 68.0 + s * 4.0) * 0.032 * s2;
        p.x += (-0.95 * uBowDraw + quiver) * s2 + uBowDriftX;
        p.y *= (1.0 - 0.08 * uBowDraw);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uBowVis;
      uniform float uBowDraw;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying vec2 vBowMeta;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        if (uBowVis < 0.008) discard;
        float sAbs = abs(vBowMeta.x);
        // Smooth radial crystallization from center grip outward to tips
        float reveal = smoothstep(sAbs - 0.24, sAbs + 0.04, uBowVis * 1.38);
        if (reveal < 0.01) discard;

        vec3 N = normalize(vN);
        vec3 V = normalize(vV);
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = safePow(1.0 - ndv, 1.65);

        float hue = fract(sAbs * 0.72 + (1.0 - ndv) * 0.45 - uTime * 0.24 + vBowMeta.y * 0.22);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );

        vec3 deepBody = mix(vec3(0.09, 0.035, 0.30), uColViolet * 0.56, 0.58);
        vec3 col = mix(deepBody, prism * 0.96, 0.34 + 0.66 * fresnel);
        // Glowing celestial filigree spine + limb-tip energy + roaring overcharge surge on deep full draw!
        float tipGlow = smoothstep(0.70, 1.0, sAbs) * (0.55 + 0.85 * uBowDraw);
        float riserGlow = step(1.5, vBowMeta.y) * (0.60 + 0.65 * uBowDraw);
        float pulse = 0.86 + 0.14 * sin(sAbs * 18.0 - uTime * 11.0);
        col += uColCore * (fresnel * 0.65 + tipGlow * 0.72 + riserGlow * 0.64 + uBowDraw * 0.42) * pulse;
        col += prism * (uBowDraw * 0.52 * pulse);

        float a = clamp((0.72 + 0.28 * fresnel) * reveal * uBowVis * uGlobalAlpha, 0.0, 0.98);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col * uIntensity * 1.02, a);
      }
    `
		});
		const bowMesh = reg("celestialLightBow", new three.Mesh(bowGeo, bowMat), bowGeo, bowMat, bowAnchor);
		bowMesh.renderOrder = 23;
		const bowstringGeo = staticGeos.bowstring;
		const bowstringMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec2 aStrMeta; // (s in -1..1, isRing 0/1)
      uniform float uBowDraw;
      uniform float uBowTwang;
      uniform float uBowDriftX;
      varying vec2 vUv;
      varying vec2 vStrMeta;
      void main() {
        vUv = uv;
        vStrMeta = aStrMeta;

        // Exact mathematical match with giant celestialLightBow limb tips (bowBaseX = -2.25 -> rest tipX = -2.97, y = ±4.05)!
        float tipX = -2.97 - 0.95 * uBowDraw;
        float tipY = 4.05 * (1.0 - 0.08 * uBowDraw);
        float nockBaseX = tipX - 2.85 * uBowDraw;

        vec3 p;
        if (aStrMeta.y > 0.5) {
          // Blazing overcharged nock jewel ring sitting strictly on the deep-drawn nock point!
          float ringSc = 1.0 + uBowDraw * 0.68;
          p = position * ringSc + vec3(nockBaseX + uBowTwang + uBowDriftX, 0.0, 0.0);
        } else {
          float s = aStrMeta.x;
          float a = abs(s);
          // Razor-straight V-string on massive 3.80u draw; violent curved standing-wave vibration on elastic release twang!
          float sx = mix(nockBaseX, tipX, a) + uBowTwang * cos(a * 1.5707963) + uBowDriftX;
          float sy = s * tipY;
          float hw = (0.056 + 0.036 * uBowDraw) * (1.0 - 0.22 * a);
          p = vec3(sx + position.x * hw, sy, position.z * hw);
        }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uBowVis;
      uniform float uBowDraw;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying vec2 vStrMeta;
      void main() {
        if (uBowVis < 0.008) discard;
        float crossDist = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        float coreLine = exp(-(crossDist * crossDist) * 14.0);
        float outerContour = exp(-(crossDist * crossDist) * 2.8);

        float hue = fract(abs(vStrMeta.x) * 0.65 - uTime * 0.55);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation
        );
        vec3 rimDark = mix(vec3(0.10, 0.03, 0.36), prism * 0.58, 0.42);
        vec3 hotCore = mix(prism, uColCore * 1.24, 0.80);
        vec3 col = mix(rimDark, hotCore, smoothstep(0.22, 0.82, coreLine));

        float energy = 0.86 + 0.24 * uBowDraw + 0.14 * sin(vUv.x * 24.0 - uTime * 12.0);
        float a = outerContour * uBowVis * uGlobalAlpha * mix(0.94, 0.88, vStrMeta.y);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col * energy * uIntensity, a);
      }
    `
		});
		const bowstringMesh = reg("celestialBowstring", new three.Mesh(bowstringGeo, bowstringMat), bowstringGeo, bowstringMat, bowAnchor);
		bowstringMesh.renderOrder = 25;
		const windGeo = seededGeos.wind;
		const windMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec4 aWindA; // phase, radius, az, speed
      attribute vec4 aWindB; // len, thick, hue, rank
      uniform float uFlightClock;
      uniform float uFlightWindVis;
      uniform float uTailSpread;
      uniform float uDensity;
      uniform float uArrowX;

      varying vec2 vUv;
      varying float vHue;
      varying float vEnv;

      void main() {
        vUv = uv;
        vHue = aWindB.z;
        float rankVis = step(aWindB.w, max(0.25, uDensity));

        float prog = fract(aWindA.x + uFlightClock * aWindA.w);
        float cx = mix(10.4, -10.0, prog);
        // Aerodynamic bow-wave deflection parting sharply around the flying crystal arrowhead!
        float noseDist = cx - (2.8 + uArrowX);
        float deflect = exp(-(noseDist * noseDist) * 0.16) * 0.68;
        float r = (aWindA.y + deflect) * mix(0.90, 1.18, clamp(uTailSpread - 0.5, 0.0, 1.0));
        float az = aWindA.z + prog * 0.55;
        vec3 center = vec3(cx, r * cos(az), r * sin(az));

        // Stretch strictly along flight axis (+X) with camera-perpendicular needle thickness!
        vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
        vec3 axisView = (modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
        float lenXY = length(axisView.xy);
        vec2 perp = (lenXY > 0.002) ? (vec2(-axisView.y, axisView.x) / lenXY) : vec2(0.0, 1.0);

        vec3 pAlong = center + vec3(position.x * aWindB.x, 0.0, 0.0);
        vec4 mvPos = modelViewMatrix * vec4(pAlong, 1.0);
        mvPos.xy += perp * (position.y * aWindB.y * 3.1);

        // Clean viewport-safe left-tail fade so ZERO wind-lances ever slice off x=0 border!
        float leftGuard = smoothstep(-12.6, -9.2, pAlong.x);
        float edgeFade = smoothstep(0.0, 0.12, prog) * (1.0 - smoothstep(0.76, 1.0, prog)) * leftGuard;
        vEnv = edgeFade * rankVis * uFlightWindVis;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vHue;
      varying float vEnv;
      void main() {
        if (vEnv < 0.008) discard;
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        // Razor-sharp leading lance tip -> long glowing supersonic speed-streak tail!
        float headTaper = smoothstep(0.0, 0.18, u) * (1.0 - smoothstep(0.36, 1.0, u));
        float crossLine = exp(-(v * v) * 6.5);
        float a = headTaper * crossLine * vEnv * uGlobalAlpha * 0.94;
        if (a < 0.008) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(vHue + u * 0.26, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.38
        );
        vec3 col = mix(prism * 1.24, uColCore * 1.30, smoothstep(0.28, 0.84, crossLine) * 0.62);
        gl_FragColor = vec4(col * uIntensity * a, a);
      }
    `
		});
		const windMesh = reg("flightWindLines", new three.Mesh(windGeo, windMat), windGeo, windMat);
		windMesh.renderOrder = 19;
		const impactFlashGeo = staticGeos.impactFlash;
		const impactFlashMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aFlashPlane;
      uniform float uImpactFlashProg;
      varying vec2 vUv;
      varying float vPlane;
      void main() {
        vUv = uv;
        vPlane = aFlashPlane;
        float p = clamp(uImpactFlashProg, 0.0, 1.0);
        // INSTANT 18ms explosive slam -> heavy smoldering star-core aftermath across 1.28s!
        float sc = 1.02 + (1.0 - exp(-p * 68.0)) * 0.24;
        if (aFlashPlane < 0.5) {
          vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mvCenter.xy += position.xy * sc;
          gl_Position = projectionMatrix * mvCenter;
        } else if (aFlashPlane > 2.5) {
          // Planes 3 & 4: Collapse off-screen once beamFade hits 0 at p >= 0.845 (saves 100% late-tail lance overdraw!)
          if (p >= 0.845) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          // Instantaneous 15ms Over-Penetration Railgun Flash Lance piercing +14.6u THROUGH the target, cooling heavily!
          float snapBeam = 1.0 - exp(-p * 82.0);
          float bx = position.x * (0.28 + 0.72 * snapBeam);
          float byz = (0.75 + 0.45 * snapBeam) * (1.0 - 0.62 * p);
          vec3 pb = vec3(bx, position.y * byz, position.z * byz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pb, 1.0);
        } else {
          // Planes 1 & 2: Dynamically shrink disc once slashDecay vanishes (p > 0.60) so late ember tail cuts ~68% overdraw!
          float shrink3D = mix(1.0, 0.56, smoothstep(0.60, 0.74, p));
          vUv = vec2(0.5) + (uv - 0.5) * shrink3D;
          vec3 p3 = position * (sc * 1.12 * shrink3D);
          p3.yz = rot2D(p3.yz, p * mix(2.45, -2.25, step(1.5, aFlashPlane)));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p3, 1.0);
        }
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uImpactFlashProg;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vPlane;
      void main() {
        float p = clamp(uImpactFlashProg, 0.0, 1.0);
        if (p > 0.99) discard;

        // Planes 3 & 4: 3D Through-Target Over-Penetration Railgun Flash Lance (razor needle-tapered at BOTH ends -> ZERO flat edge!)
        if (vPlane > 2.5) {
          float u = clamp(vUv.x, 0.0, 1.0);
          float v = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
          float beamEnv = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.32, 0.96, u));
          float beamFade = exp(-p * 5.4) * (1.0 - smoothstep(0.46, 0.84, p));
          if (beamEnv * beamFade < 0.006) discard;
          float coreBeam = exp(-(v * v) * mix(28.0, 72.0, u)) * beamEnv;
          float outerSheath = exp(-(v * v) * mix(6.0, 16.0, u)) * beamEnv * (0.65 + 0.35 * sin(u * 26.0 - p * 48.0));
          float aB = clamp(coreBeam * 1.12 + outerSheath * 0.56, 0.0, 0.96) * beamFade * uGlobalAlpha;
          if (aB < 0.008) discard;
          vec3 prismB = adjustSaturation(
            sampleSpectrum(u * 0.85 - p * 1.1 + vPlane * 0.22, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
            uSaturation * 1.38
          );
          vec3 colB = mix(prismB * 1.24, uColCore * 1.36, smoothstep(0.18, 0.78, coreBeam));
          gl_FragColor = vec4(colB * uIntensity * aB, aB);
          return;
        }

        vec2 q = (vUv - 0.5) * 2.0;
        float isBill = 1.0 - step(0.5, vPlane);
        // Keep core & starburst strictly circular on the wide 12.6x5.4 billboard! (ZERO flat 2D circular loading-spinner rings!)
        vec2 qCirc = vec2(q.x * mix(1.0, 2.3333, isBill), q.y);
        float r2 = dot(qCirc, qCirc);
        if (isBill < 0.5 && r2 > 1.0) discard;
        float r = sqrt(r2);

        float coreDecay = exp(-p * 28.0);
        float slashDecay = exp(-p * 9.5) * (1.0 - smoothstep(0.38, 0.72, p));
        // Skip entire 8x exp() starburst block once slashDecay & coreDecay fade out!
        float coreSpot = 0.0;
        float slashSum = 0.0;
        float star12 = 0.0;
        float ang = 0.0;
        bool hasAng = false;
        if (slashDecay > 0.0025 || coreDecay > 0.0025) {
          float leftFade = 1.0 - smoothstep(0.24, 0.44, max(0.0, -q.x));
          float rightFade = 1.0 - smoothstep(0.56, 0.94, max(0.0, q.x));
          float quadEdgeX = leftFade * rightFade;
          float quadEdgeY = 1.0 - smoothstep(0.60, 0.96, abs(q.y));
          float quadGuard = quadEdgeX * quadEdgeY;
          if (coreDecay > 0.0025 && r2 < 0.52) {
            float pinchR = mix(30.0, 16.5, smoothstep(0.0, 0.04, p));
            coreSpot = exp(-r2 * pinchR) * coreDecay * quadGuard;
          }
          if (slashDecay > 0.0025) {
            float horizSlash = (abs(q.y) < 0.22) ? (exp(-abs(q.y) * 34.0) * exp(-abs(q.x) * 1.35) * quadEdgeX * slashDecay * mix(0.85, 1.55, isBill)) : 0.0;
            float vertSlash  = (abs(qCirc.x) < 0.22) ? (exp(-abs(qCirc.x) * 34.0) * exp(-abs(qCirc.y) * 1.65) * quadEdgeY * slashDecay * 1.08) : 0.0;
            vec2 qDiag = vec2(qCirc.x - qCirc.y, qCirc.x + qCirc.y) * 0.70710678;
            float diagSlash  = ((abs(qDiag.y) < 0.22 ? exp(-abs(qDiag.y) * 36.0) * exp(-abs(qDiag.x) * 1.80) : 0.0)
                              + (abs(qDiag.x) < 0.22 ? exp(-abs(qDiag.x) * 36.0) * exp(-abs(qDiag.y) * 1.80) : 0.0)) * quadGuard * slashDecay * 1.00;
            if (slashDecay > 0.004 && r2 < 2.56 && quadGuard > 0.002) {
              ang = atan(qCirc.y, qCirc.x + 1e-5);
              hasAng = true;
              float c1 = max(0.0, cos(ang * 6.0 + p * 3.6));
              float c2 = c1 * c1;
              float c4 = c2 * c2;
              float c8 = c4 * c4;
              star12 = (c8 * c8 * c2) * exp(-r * 2.6) * quadGuard * slashDecay * 0.96;
            }
            slashSum = horizSlash + vertSlash + diagSlash + star12;
          }
        }

        // Searing heavy residual prismatic jewel star smoldering steadily at epicenter across 1.44s (ZERO whiteout!)
        float emberPulse = 0.88 + 0.12 * sin(p * 28.0);
        float emberDecay = exp(-p * 2.2) * (1.0 - smoothstep(0.68, 0.98, p)) * emberPulse;
        float prismEmber = (r2 < 0.3025) ? (exp(-r2 * 44.0) * emberDecay * 1.06) : 0.0;
        float emberCross = ((abs(qCirc.y) < 0.20 ? exp(-abs(qCirc.y) * 40.0) * exp(-abs(qCirc.x) * 2.9) : 0.0)
                          + (abs(qCirc.x) < 0.20 ? exp(-abs(qCirc.x) * 40.0) * exp(-abs(qCirc.y) * 2.9) : 0.0)) * emberDecay * 0.78;

        float a = clamp(coreSpot + slashSum * 0.88 + prismEmber + emberCross * 0.65, 0.0, 0.97)
                * uGlobalAlpha * mix(0.96, 0.76, step(0.5, vPlane));
        if (a < 0.008) discard;

        if (!hasAng) {
          ang = atan(qCirc.y, qCirc.x + 1e-5);
        }
        vec3 prism = adjustSaturation(
          sampleSpectrum(ang / 6.2831853 + p * 0.85 + vPlane * 0.30, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.34
        );
        vec3 prismFringe = (slashSum > 0.002) ? adjustSaturation(
          sampleSpectrumAlt(r * 1.15 - p * 0.9 + vPlane * 0.35),
          uSaturation * 1.36
        ) : vec3(0.0);
        vec3 col = uColCore * (coreSpot * 1.34 + slashSum * 0.80 + prismEmber * 0.72 + emberCross * 0.58)
                 + prism * (prismEmber * 1.08 + emberCross * 0.86 + star12 * 1.18)
                 + prismFringe * (slashSum * 0.88);
        gl_FragColor = vec4(col * uIntensity * a, a);
      }
    `
		});
		const impactFlashMesh = reg("impactCoreFlash", new three.Mesh(impactFlashGeo, impactFlashMat), impactFlashGeo, impactFlashMat, impactAnchor);
		impactFlashMesh.renderOrder = 33;
		const spikeGeo = seededGeos.spike;
		const spikeMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec3 aSpikeDir;
      attribute vec4 aSpikeMeta; // len, thick, speed, hue
      uniform float uImpactSpikeProg;
      uniform float uQualityScale;
      varying vec2 vUv;
      varying float vHue;
      varying float vFade;
      void main() {
        vUv = uv;
        vHue = aSpikeMeta.w;
        if (uQualityScale < 0.99 && fract(aSpikeMeta.w * 11.73 + aSpikeMeta.x * 0.31) > uQualityScale) {
          vFade = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float p = clamp(uImpactSpikeProg, 0.0, 1.0);
        // SUPERSONIC 45ms detonation snap -> heavy drag linger & clean razor burn-out across 0.88s!
        float travel = 1.0 - exp(-p * 42.0);
        float rootHold = mix(0.16, 0.76, fract(aSpikeMeta.w * 7.13));
        float innerR = 0.06 + (travel * 0.84 + p * 0.14) * aSpikeMeta.z * rootHold;
        float curLen = aSpikeMeta.x * (0.68 + 0.42 * travel) * (1.0 - 0.66 * p);
        float curThick = aSpikeMeta.y * (1.38 - 0.86 * p);

        vec3 basePos = aSpikeDir * (innerR + (position.x + 0.5) * curLen);
        basePos.y *= 0.72; // Guarantees y_min >= +1.8u above floor grid while preserving huge horizontal blast span!
        basePos.x *= 1.16;
        vec4 mvPos = modelViewMatrix * vec4(basePos, 1.0);
        vec3 dirView = (modelViewMatrix * vec4(aSpikeDir.x * 1.16, aSpikeDir.y * 0.72, aSpikeDir.z, 0.0)).xyz;
        float lenXY = length(dirView.xy);
        vec2 perp = (lenXY > 0.002) ? (vec2(-dirView.y, dirView.x) / lenXY) : vec2(0.0, 1.0);
        mvPos.xy += perp * (position.y * curThick * 2.25);

        vFade = (1.0 - smoothstep(0.26, 0.96, p));
        gl_Position = projectionMatrix * mvPos;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vHue;
      varying float vFade;
      void main() {
        if (vFade < 0.01) discard;
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        float daggerEnv = smoothstep(0.0, 0.16, u) * (1.0 - smoothstep(0.18, 1.0, u));
        float alongMask = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.20, 1.0, u));
        float nw = v / max(0.10, daggerEnv * 0.95);
        float coreNeedle = exp(-(nw * nw) * 8.5);
        float outerContour = exp(-(nw * nw) * 2.4);
        float a = outerContour * alongMask * vFade * uGlobalAlpha * 0.97;
        if (a < 0.01) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(vHue + u * 0.28, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.28
        );
        vec3 darkEdge = mix(vec3(0.035, 0.008, 0.22), prism * 0.28, 0.28);
        vec3 hotCore = mix(prism * 1.12, uColCore * 1.24, smoothstep(0.26, 0.86, coreNeedle) * (0.78 - 0.34 * u));
        vec3 col = mix(darkEdge, hotCore, smoothstep(0.24, 0.82, coreNeedle));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const spikeMesh = reg("impactRadialSpikes", new three.Mesh(spikeGeo, spikeMat), spikeGeo, spikeMat, impactAnchor);
		spikeMesh.renderOrder = 32;
		const shockArcGeo = staticGeos.shockArc;
		const shockArcMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			extensions: { derivatives: true },
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec2 aArcMeta; // (ringIdx 0..4, tiltSign)
      uniform float uImpactArcProg;
      varying vec2 vUv;
      varying vec2 vArcMeta;
      void main() {
        vUv = uv;
        vArcMeta = aArcMeta;
        float p = clamp(uImpactArcProg, 0.0, 1.0);
        // EXPLOSIVE 45ms ballistic launch -> heavy inertial orbital sweep & grinding deceleration across 1.12s!
        float travel = 1.0 - exp(-p * 42.0);
        float sc = (0.72 + travel * 5.20 + p * 0.35) * mix(1.0, 0.64, aArcMeta.x * 0.22);
        float spinAng = (travel * 6.2 + p * 4.0) * aArcMeta.y;
        vec3 pLocal = position * sc;
        pLocal.yz = rot2D(pLocal.yz, spinAng);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pLocal, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uImpactArcProg;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying vec2 vArcMeta;
      void main() {
        float p = clamp(uImpactArcProg, 0.0, 1.0);
        if (p > 0.99) discard;

        // Sleek sweeping calligraphic crescent blades (stays razor-thin -> NEVER morphs into stubby neon bananas!)
        float rIdx = floor(vArcMeta.x + 0.5);
        float lobes = mix(2.0, 3.0, step(0.5, mod(rIdx, 2.0)));
        float wave = 0.5 + 0.5 * sin(vUv.x * 6.2831853 * lobes + rIdx * 1.65);
        float cutLow = mix(0.16, 0.74, p);
        float lobeDome = clamp((wave - cutLow) / max(0.08, 1.0 - cutLow), 0.0, 1.0);
        if (lobeDome < 0.008) discard;

        float crossDist = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        float tipPinch = safePow(lobeDome, 0.78);
        float thinFactor = mix(0.84, 0.18, p) * max(0.03, tipPinch);
        float nw = crossDist / thinFactor;
        #if defined(GL_OES_standard_derivatives) || __VERSION__ >= 300
        float fw = max(fwidth(nw), 0.08);
        #else
        float fw = 0.12;
        #endif
        // Sculpted cel-shaded anime crescent: crisp royal-indigo ink outline + kinetic velocity streak + hot core!
        float inkSilhouette = 1.0 - smoothstep(0.74, 0.74 + fw * 1.6, nw);
        float fade = (1.0 - smoothstep(0.42, 0.98, p));
        float a = inkSilhouette * smoothstep(0.0, 0.14, lobeDome) * fade * uGlobalAlpha * 0.98;
        if (a < 0.01) discard;

        float prismBody = 1.0 - smoothstep(0.46, 0.46 + fw * 1.6, nw);
        float razorCore = 1.0 - smoothstep(0.20, 0.20 + fw * 1.5, nw);
        float brushStreak = 0.74 + 0.26 * vnoise(vec2(vUv.x * 28.0 - p * 9.0, vUv.y * 8.0 + rIdx * 3.1));

        float hue = fract(vUv.x + rIdx * 0.22 + p * 0.65);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.32
        );
        vec3 rimDark = mix(vec3(0.035, 0.008, 0.20), prism * 0.24, 0.24);
        vec3 midPrism = prism * (1.02 + 0.22 * brushStreak);
        vec3 hotCore = mix(prism * 1.10, uColCore * 1.20, 0.50);
        vec3 col = mix(rimDark, midPrism, prismBody);
        col = mix(col, hotCore, razorCore);
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const shockArcMesh = reg("impactShockArcs", new three.Mesh(shockArcGeo, shockArcMat), shockArcGeo, shockArcMat, impactAnchor);
		shockArcMesh.renderOrder = 30;
		const pierceConeGeo = staticGeos.pierceCone;
		const pierceConeMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aShellId;
      uniform float uImpactConeProg;
      varying vec2 vUv;
      varying float vShellId;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vShellId = aShellId;
        float p = clamp(uImpactConeProg, 0.0, 1.0);
        // Cull outer shells (0, 1, 3) off-screen once their fadeP hits 0 at p >= 0.845 (saves 75% of late cone overdraw!)
        float shIdV = floor(aShellId + 0.5);
        float isCoreV = step(1.5, shIdV) * (1.0 - step(2.5, shIdV));
        if (isCoreV < 0.5 && p >= 0.845) {
          vN = vec3(0.0, 0.0, 1.0);
          vV = vec3(0.0, 0.0, 1.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        // SUPERSONIC 40ms Mach exit-wound over-penetration slam -> heavy churning jewel plasma wake across 1.04s!
        float snap = 1.0 - exp(-p * 52.0);
        float lenScale = 0.24 + snap * 0.70 + p * 0.06;
        float radScale = 0.42 + snap * 0.68 + p * 0.10;
        vec3 pos = vec3(position.x * lenScale, position.y * radScale, position.z * radScale);
        // Heavy counter-twisting magical drill spin decelerating organically through the over-penetration wake!
        float twistSign = mix(1.0, -1.0, mod(floor(aShellId + 0.5), 2.0));
        float twist = (snap * 1.4 + p * 3.8 + uv.x * 0.82) * twistSign;
        pos.yz = rot2D(pos.yz, twist);

        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vec3 nRot = vec3(normal.x, rot2D(normal.yz, twist));
        vN = normalize(normalMatrix * nRot);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uImpactConeProg;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vShellId;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float p = clamp(uImpactConeProg, 0.0, 1.0);
        if (p > 0.99) discard;
        float shId = floor(vShellId + 0.5);
        float isCoreLance = step(1.5, shId) * (1.0 - step(2.5, shId));
        float fadeP = 1.0 - smoothstep(mix(0.36, 0.56, isCoreLance), mix(0.84, 0.98, isCoreLance), p);
        if (fadeP < 0.008) discard;

        float u = clamp(vUv.x, 0.0, 1.0);
        float v = clamp(vUv.y, 0.0, 1.0);
        // Conservative early u-tail discard BEFORE vnoise/fbm/normalize (100% bit-exact: fangMask<=1 -> u-0.38*0.48<=u-0.18 -> u>0.83 always 0 for outer shells!)
        if (u < 0.001 || (isCoreLance < 0.5 && u > 0.995)) discard;

        // 100% SEAMLESS periodic cylindrical speed-streaks (ZERO v=0/1 UV wrap seam; algebraic x*sqrt(x) replaces transcendental pow!)
        float vAng = v * 6.2831853;
        vec2 cyl = vec2(cos(vAng), sin(vAng));
        float vn1 = max(vnoise(cyl * 5.2 + vec2(u * 2.4 - p * 18.0 + shId * 4.3, shId * 2.7)), 0.0);
        float streak1 = vn1 * sqrt(vn1);
        // Check tipFade BEFORE expensive fbm() + normalize(vN) + normalize(vV)!
        float fRib = 0.5 + 0.5 * sin(vAng * 12.0 + shId * 2.1 - p * 11.0);
        float fangRibs = fRib * fRib;
        float fangMask = clamp(streak1 * (0.32 + 0.68 * fangRibs), 0.0, 1.0);
        float tipFade = smoothstep(0.0, 0.07, u)
                      * (1.0 - smoothstep(mix(0.16, 0.44, isCoreLance), mix(0.82, 0.96, isCoreLance), u + (0.62 - fangMask) * mix(0.48, 0.24, isCoreLance)));
        if (tipFade < 0.01) discard;

        // Conservative erode check before fbm() (streak2 <= 1 -> jag <= streak1*0.52 + 0.48)
        float maxJag = streak1 * 0.52 + 0.48;
        float erodeBase = p * mix(2.05, 1.38, isCoreLance) - u * mix(0.46, 0.44, isCoreLance);
        if (erodeBase - (maxJag - 0.5) * 0.34 > 0.38) discard;

        float fb2 = max(fbm(cyl * 2.8 + vec2(u * 3.8 - p * 21.0, -p * 4.6 + shId * 3.1)), 0.0);
        float streak2 = fb2 * sqrt(sqrt(fb2));
        float jag = mix(streak1, streak2, 0.48);

        // Shell 2 is the razor-tapered through-target railgun lance core; diffuse outer Shells 0/1/3 shred fast into crisp jewel plasma filaments (ZERO grey smoke!)
        float erodeFront = erodeBase - (jag - 0.5) * 0.34;
        float erodeMask = 1.0 - smoothstep(0.05, 0.38, erodeFront);
        if (erodeMask < 0.01) discard;

        float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float om = max(1.0 - ndv, 0.0);
        float rim = om * sqrt(om);
        float raySignal = mix(fangMask * 0.78 + jag * 0.32 + rim * 0.28, jag * 0.88 + rim * 0.34 + 0.28, isCoreLance);
        float bandCut = smoothstep(mix(0.46, 0.18, isCoreLance), mix(0.68, 0.44, isCoreLance), raySignal);
        if (bandCut < 0.04) discard;

        float shellAlpha = mix(0.90, mix(0.82, mix(0.96, 0.74, step(2.5, shId)), step(1.5, shId)), step(0.5, shId));
        float a = bandCut * tipFade * erodeMask * (0.48 + 0.52 * rim) * fadeP * shellAlpha * uGlobalAlpha;
        if (a < 0.01) discard;

        // DUAL-AXIS MIRROR-INVARIANT cos(2*theta) = cyl.x^2 - cyl.y^2 (zero extra trig!)
        float hue = fract(u * 0.45 + 0.24 * (cyl.x * cyl.x - cyl.y * cyl.y) - p * 0.85 + shId * 0.08);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.62
        );
        // Hue-harmonious deepened jewel shade (NEVER fixed blue-violet over gold/yellow -> 0% olive-taupe desaturation!)
        vec3 deepShade = prism * prism * 0.48 + prism * 0.26;
        float hotZone = smoothstep(0.42, 0.86, streak1 * 0.68 + rim * 0.42) * (1.0 - u * 0.46) + isCoreLance * 0.52;
        vec3 brightPlasma = mix(prism * 1.40, uColCore * 1.36, clamp(hotZone * 0.62, 0.0, 0.64));
        vec3 col = mix(deepShade, brightPlasma, smoothstep(0.04, 0.16, bandCut));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const pierceConeMesh = reg("impactPierceBlastCone", new three.Mesh(pierceConeGeo, pierceConeMat), pierceConeGeo, pierceConeMat, impactAnchor);
		pierceConeMesh.renderOrder = 29;
		const fractureGlassGeo = staticGeos.fractureGlass;
		const fractureGlassMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aGlassPlane;
      attribute float aRingEdge;
      uniform float uImpactGlassProg;
      varying vec2 vUv;
      varying float vPlane;
      void main() {
        vPlane = aGlassPlane;
        float p = clamp(uImpactGlassProg, 0.0, 1.0);
        // Dynamic annular 12-gon bounds: skips cleared inner shatter hole & unreached outer radius BEFORE rasterization!
        float crackSnap = 1.0 - exp(-p * 72.0);
        float sc = 0.62 + crackSnap * 0.50 + p * 0.18;
        float crackWave = 0.30 + (1.0 - exp(-p * 64.0)) * 0.74;
        float shatterOut = smoothstep(0.32, 0.98, p);
        float rIn  = clamp(shatterOut * 0.92 - 0.16, 0.0, 0.98);
        float rOut = min(1.0353, (crackWave + 0.05) * 1.0353);
        float rVert = mix(rIn, rOut, aRingEdge);
        vec2 dir2 = (uv - 0.5) * 2.0;
        vUv = vec2(0.5) + dir2 * (rVert * 0.5);
        vec3 pos = position * (sc * rVert);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform sampler2D uFractureTex;
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uImpactGlassProg;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vPlane;

      void main() {
        float p = clamp(uImpactGlassProg, 0.0, 1.0);
        if (p > 0.99) discard;
        vec2 q = (vUv - 0.5) * 2.0;
        float r = length(q);
        if (r > 1.0) discard;

        float crackWave = 0.30 + (1.0 - exp(-p * 64.0)) * 0.74;
        float shatterOut = smoothstep(0.32, 0.98, p);
        float centerClear = smoothstep(shatterOut * 0.92 - 0.14, shatterOut * 0.92 + 0.16, r);
        float waveMask = 1.0 - smoothstep(crackWave - 0.04, crackWave + 0.02, r);
        float fade = (1.0 - smoothstep(0.50, 0.98, p)) * centerClear * waveMask;
        if (fade < 0.008) discard;

        float pId = floor(vPlane + 0.5);
        // Single hardware-filtered lookup into pre-baked 3-plane 384x384 fracture atlas (10x faster than 3-ray loop!)
        vec2 tileUv = vec2((clamp(vUv.x, 0.002, 0.998) + pId) * 0.33333333, clamp(vUv.y, 0.002, 0.998));
        vec4 gTex = texture2D(uFractureTex, tileUv);
        float crackCore = gTex.r;
        float crackInk = gTex.g;
        float paneGlint = gTex.b * exp(-p * 3.8) * 0.38;

        float a = clamp(crackInk * 0.92 + crackCore * 0.22 + paneGlint, 0.0, 0.95) * fade * uGlobalAlpha * mix(0.94, 0.66, step(0.5, pId));
        if (a < 0.01) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(fract(gTex.a + p * 0.58), uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.34
        );
        vec3 darkGlass = mix(uColViolet * 0.56, prism * 0.52, 0.44);
        vec3 hotCrack = mix(prism * 1.18, uColCore * 1.24, 0.54);
        vec3 col = mix(darkGlass, hotCrack, smoothstep(0.18, 0.78, crackCore)) + prism * paneGlint * 1.15;
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const fractureGlassMesh = reg("impactFractureGlass", new three.Mesh(fractureGlassGeo, fractureGlassMat), fractureGlassGeo, fractureGlassMat, impactAnchor);
		fractureGlassMesh.renderOrder = 31;
		const shockDomeGeo = staticGeos.shockDome;
		const shockDomeMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.FrontSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aDomeShell;
      uniform float uImpactDomeProg;
      varying vec3 vLocalDir;
      varying float vShell;
      varying float vSpike;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float p = clamp(uImpactDomeProg, 0.0, 1.0);
        float shId = floor(aDomeShell + 0.5);
        vShell = aDomeShell;
        vec3 d = normalize(position);
        vLocalDir = d;

        // Sleek sculpted directional spiky star-flame crown (lower-frequency smooth lobes -> ZERO low-poly bumps in closeup!)
        float h1 = abs(sin(d.x * 3.6 + d.y * 3.2 + shId * 1.9) * cos(d.z * 3.8 - d.y * 3.0));
        float h2 = abs(sin(d.y * 5.2 - d.z * 3.8 + p * 3.2));
        float spikeLobe = safePow(mix(h1, h2, 0.42), 0.85);
        vSpike = spikeLobe;

        // Compact open-carved 2-shell directional shock-crown: 45ms detonation -> heavy billowing 0.96s dissipation!
        float snap = 1.0 - exp(-p * 46.0);
        float baseR = mix(0.36 + snap * 3.82 + p * 0.35, 0.24 + snap * 2.62 + p * 0.27, shId);
        float spikyScale = baseR * (0.76 + 0.34 * spikeLobe);
        // Strong directional railgun elongation along flight impact axis (+X) -> NEVER a round cabbage ball!
        vec3 pos = vec3(d.x * spikyScale * 1.38, d.y * spikyScale * 0.92, d.z * spikyScale * 0.92);
        float twist = (snap * 1.2 + p * 2.8) * mix(1.0, -1.25, shId);
        pos.yz = rot2D(pos.yz, twist);

        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vec3 nRot = vec3(normal.x, rot2D(normal.yz, twist));
        vN = normalize(normalMatrix * nRot);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uImpactDomeProg;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec3 vLocalDir;
      varying float vShell;
      varying float vSpike;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float p = clamp(uImpactDomeProg, 0.0, 1.0);
        float fade = (1.0 - smoothstep(0.50, 0.96, p));
        if (fade < 0.005) discard;
        float shId = floor(vShell + 0.5);
        // Seamless 3D unit direction coordinates (ZERO UV wrap seam, ZERO X-axis pole pinch!)
        vec3 d = normalize(vLocalDir);

        // OPEN-CARVED torn anime star-flame tongues (conservative early discard BEFORE fbm() + N/V/fresnel/spectrum!)
        float tearCut = mix(0.62, 1.22, smoothstep(0.02, 0.90, p));
        float nA = vnoise(vec2(d.y * 7.2 + d.z * 5.4 + shId * 4.3, d.x * 6.2 - p * 11.5));
        // Since nB <= 1.0, plasmaField <= nA*0.48 + 0.52 + vSpike*0.22 -> skips fbm() on >60% open-carved pixels!
        if (nA * 0.48 + 0.52 + vSpike * 0.22 < tearCut - 0.04) discard;
        float nB = fbm(vec2(d.z * 10.2 - d.x * 5.0, d.y * 9.0 + p * 9.5 + shId * 2.1));
        float plasmaField = mix(nA, nB, 0.52) + vSpike * 0.22;
        float shellMask = smoothstep(tearCut - 0.04, tearCut + 0.02, plasmaField);
        if (shellMask < 0.08) discard;

        vec3 N = normalize(vN);
        vec3 V = normalize(vV);
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = safePow(1.0 - ndv, 1.45);

        // Crisp razor anime cel-ink border (thin dark royal-indigo edge -> pops razor-sharp on daylight sky with ZERO grey fill!)
        float innerRibbon = smoothstep(tearCut + 0.015, tearCut + 0.065, plasmaField);
        float hotLip = smoothstep(tearCut + 0.01, tearCut + 0.055, plasmaField)
                     * (1.0 - smoothstep(tearCut + 0.055, tearCut + 0.13, plasmaField));
        float shellAlpha = mix(0.88, 0.68, shId);
        float a = shellMask * clamp(0.48 + fresnel * 0.48 + hotLip * 0.32, 0.0, 0.92) * fade * uGlobalAlpha * shellAlpha;
        if (a < 0.01) discard;

        float hue = fract(d.y * 0.45 + d.z * 0.45 + d.x * 0.28 - p * 0.85 + shId * 0.35);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.44
        );
        vec3 deepCelInk = mix(vec3(0.055, 0.012, 0.32), prism * 0.44, 0.36);
        vec3 brightPlasma = mix(prism * 1.12, uColCore * 1.16, clamp(hotLip * 0.44 + fresnel * 0.26, 0.0, 0.48));
        vec3 col = mix(deepCelInk, brightPlasma, smoothstep(0.06, 0.30, innerRibbon * 0.94 + hotLip * 0.96));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const shockDomeMesh = reg("impactShockDome", new three.Mesh(shockDomeGeo, shockDomeMat), shockDomeGeo, shockDomeMat, impactAnchor);
		shockDomeMesh.renderOrder = 27;
		const chargeVortexGeo = seededGeos.chargeVortex;
		const chargeVortexMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.AdditiveBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute vec3 aChDir;
      attribute vec4 aChMeta; // phase, startR, len, thick
      attribute vec4 aChMisc; // hue, swirlSign, speed, rank
      uniform float uTime;
      uniform float uChargePower;
      uniform float uChargeTargetX;
      uniform float uBowDriftX;
      uniform float uDensity;

      varying vec2 vUv;
      varying float vHue;
      varying float vEnv;

      void main() {
        vUv = uv;
        vHue = aChMisc.x;
        float rankVis = step(aChMisc.w, max(0.25, uDensity));
        float pwr = clamp(uChargePower, 0.0, 1.0);
        if (pwr < 0.008 || rankVis < 0.5) {
          vEnv = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        // STRICTLY RADIAL-INWARD suction speed-needles accelerating into the overcharging arrowhead (ZERO crisscross sticks!)
        // Inner hollow exclusion r >= 0.72 keeps the sculpted giant bow & taut V-bowstring 100% hero-readable!
        float prog = fract(aChMeta.x + uTime * aChMisc.z * (1.15 + pwr * 1.35));
        float invR = safePow(max(0.0, 1.0 - prog), 1.45);
        float curR = 0.72 + invR * aChMeta.y * (0.74 + 0.26 * pwr);
        // Gentle cohesive global rotation around X axis + post-rotation vertical oblate scale (y_min >= +1.7u strictly floor-safe!)
        float slowOrbit = uTime * 0.35 * aChMisc.y;
        vec3 dRad = vec3(aChDir.x, rot2D(aChDir.yz, slowOrbit));
        vec3 targetCenter = vec3(uChargeTargetX + uBowDriftX * 0.55, 0.0, 0.0);
        vec3 offset = vec3(dRad.x * curR, dRad.y * curR * 0.78, dRad.z * curR);
        vec3 center = targetCenter + offset;
        vec3 inwardDir = normalize(-offset);

        float curLen = aChMeta.z * (0.62 + 0.72 * pwr) * (0.40 + 0.60 * invR);
        float curThick = aChMeta.w * (0.72 + 0.86 * pwr);

        vec3 pAlong = center + inwardDir * (position.x * curLen);
        vec4 mvPos = modelViewMatrix * vec4(pAlong, 1.0);
        vec3 dirView = (modelViewMatrix * vec4(inwardDir, 0.0)).xyz;
        float lenXY = length(dirView.xy);
        vec2 perp = (lenXY > 0.002) ? (vec2(-dirView.y, dirView.x) / lenXY) : vec2(0.0, 1.0);
        mvPos.xy += perp * (position.y * curThick * 2.35);

        float edgeFade = smoothstep(0.0, 0.14, prog) * (1.0 - smoothstep(0.78, 0.98, prog));
        vEnv = edgeFade * rankVis * pwr;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vHue;
      varying float vEnv;
      void main() {
        if (vEnv < 0.008) discard;
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = abs(clamp(vUv.y, 0.0, 1.0) - 0.5) * 2.0;
        // Bright leading energy head plunging into the bow, needle-tapered tail!
        float headTaper = smoothstep(0.0, 0.36, u) * (1.0 - smoothstep(0.78, 1.0, u));
        float crossLine = exp(-(v * v) * 5.8);
        float a = headTaper * crossLine * vEnv * uGlobalAlpha * 0.95;
        if (a < 0.008) discard;

        vec3 prism = adjustSaturation(
          sampleSpectrum(vHue + u * 0.25, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.32
        );
        vec3 col = mix(prism * 1.24, uColCore * 1.30, smoothstep(0.20, 0.78, crossLine) * (0.48 + 0.44 * u));
        gl_FragColor = vec4(col * uIntensity * a, a);
      }
    `
		});
		const drawChargeVortexMesh = reg("drawChargeVortex", new three.Mesh(chargeVortexGeo, chargeVortexMat), chargeVortexGeo, chargeVortexMat, bowAnchor);
		drawChargeVortexMesh.renderOrder = 26;
		const launchBlastGeo = staticGeos.launchBlast;
		const launchBlastMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aBlastPart; // 0 = forward cone, 1 = ring A, 2 = ring B, 3 = cross-flash billboard
      uniform float uLaunchBlastProg;
      uniform float uBowDriftX;
      varying vec2 vUv;
      varying float vPart;
      void main() {
        vUv = uv;
        vPart = aBlastPart;
        float p = clamp(uLaunchBlastProg, 0.0, 1.0);
        float snap = 1.0 - exp(-p * 18.0);
        float part = floor(aBlastPart + 0.5);

        if (part > 2.5) {
          // Part 3: View-aligned muzzle anamorphic cross-slash flash at (-1.65, 0, 0)!
          float sc = 0.72 + snap * 0.56;
          vec4 mvCenter = modelViewMatrix * vec4(-1.65 + uBowDriftX * 0.55, 0.0, 0.0, 1.0);
          mvCenter.xy += position.xy * sc;
          gl_Position = projectionMatrix * mvCenter;
          return;
        }

        if (part < 0.5) {
          // Part 0: Forward-tapering razor Mach launch spear-sheath (snug around escaping arrow -> ZERO blunt megaphone!)
          float lenSc = 0.34 + snap * 0.78 + p * 0.16;
          float radSc = 0.46 + snap * 0.62 + p * 0.14;
          float relX = position.x + 1.95;
          vec3 pos = vec3(-1.95 + relX * lenSc + uBowDriftX * 0.55, position.y * radSc, position.z * radSc);
          pos.yz = rot2D(pos.yz, p * 3.8 + uv.x * 1.15);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          return;
        }

        // Parts 1 & 2: Twin NEEDLE-THIN calligraphic muzzle Mach shock-crescents (maxR <= 4.7u, physical width <= 0.22u!)
        float isRing2 = step(1.5, part);
        float ringSc = mix(0.68 + snap * 3.65 + p * 0.40, 0.54 + snap * 2.95 + p * 0.36, isRing2);
        float xPush = mix(0.0, 1.85 * snap, isRing2);
        vec3 pos = vec3(position.x + xPush + uBowDriftX * 0.55, position.y * ringSc, position.z * ringSc);
        pos.yz = rot2D(pos.yz, p * mix(3.4, -4.2, isRing2));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uLaunchBlastProg;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vPart;
      void main() {
        float p = clamp(uLaunchBlastProg, 0.0, 1.0);
        if (p > 0.99) discard;
        float part = floor(vPart + 0.5);

        if (part > 2.5) {
          // Part 3: Smoothly needle-tapered muzzle cross-slash flash (strict quad-edge guard -> ZERO square brick ends!)
          vec2 q = (vUv - 0.5) * 2.0;
          vec2 qCirc = vec2(q.x * 1.3548, q.y);
          float r = length(qCirc);
          float qGuardX = 1.0 - smoothstep(0.56, 0.97, abs(q.x));
          float qGuardY = 1.0 - smoothstep(0.56, 0.97, abs(q.y));
          float flashFade = exp(-p * 8.5) * (1.0 - smoothstep(0.36, 0.78, p));
          float hSlash = exp(-abs(q.y) * 42.0) * exp(-abs(q.x) * 2.2) * qGuardX;
          float vSlash = exp(-abs(qCirc.x) * 38.0) * exp(-abs(qCirc.y) * 2.4) * qGuardY;
          vec2 qDiag = rot2D(qCirc, 0.78539816);
          float dSlash = (exp(-abs(qDiag.y) * 40.0) * exp(-abs(qDiag.x) * 2.8)
                        + exp(-abs(qDiag.x) * 40.0) * exp(-abs(qDiag.y) * 2.8)) * qGuardX * qGuardY * 0.72;
          float core = exp(-(r * r) * 24.0) * qGuardX * qGuardY;
          float shape = clamp(core * 1.15 + hSlash * 1.12 + vSlash * 0.95 + dSlash, 0.0, 1.0);
          float crispShape = smoothstep(0.10, 0.72, shape);
          float a = crispShape * flashFade * uGlobalAlpha * 0.96;
          if (a < 0.01) discard;
          vec3 prism = adjustSaturation(
            sampleSpectrum(atan(qCirc.y, qCirc.x + 1e-5) / 6.2831853 + p * 0.8, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
            uSaturation * 1.38
          );
          vec3 col = mix(prism * 1.32, uColCore * 1.34, smoothstep(0.20, 0.76, shape));
          gl_FragColor = vec4(col * uIntensity, a);
          return;
        }

        if (part < 0.5) {
          // Part 0: Blazing forward-shooting needle-carved plasma Mach spear-cone (ZERO onion bulb, ZERO blunt wall!)
          float u = clamp(vUv.x, 0.0, 1.0);
          float v = clamp(vUv.y, 0.0, 1.0);
          float vAng = v * 6.2831853;
          vec2 cyl = vec2(cos(vAng), sin(vAng));
          float spearRibs = safePow(0.5 + 0.5 * sin(vAng * 10.0 - p * 12.0), 1.85);
          float st = safePow(vnoise(cyl * 8.4 + vec2(u * 3.6 - p * 16.0, 2.3)), 1.45) * (0.38 + 0.62 * spearRibs);
          float erode = 1.0 - smoothstep(0.04, 0.42, p * 1.65 - u * 0.46 - (st - 0.45) * 0.44);
          // Aggressive spear-needle taper ending cleanly BEFORE u = 0.78 (every streak terminates in a sharp plasma lance!)
          float tipFade = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.16, 0.78, u + (0.55 - st) * 0.36));
          float bandCut = smoothstep(0.24, 0.56, st);
          float a = bandCut * tipFade * erode * (1.0 - smoothstep(0.42, 0.94, p)) * uGlobalAlpha * 0.96;
          if (a < 0.01) discard;
          float earlyBoost = 1.0 + 0.22 * (1.0 - smoothstep(0.0, 0.36, p));
          vec3 prism = adjustSaturation(
            sampleSpectrum(fract(v + u * 0.52 - p * 0.95), uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
            uSaturation * 1.42
          );
          vec3 chromaInk = mix(vec3(0.055, 0.014, 0.28), prism * 0.52, 0.42);
          vec3 col = mix(chromaInk, mix(prism * 1.24, uColCore * 1.28, 0.56 * (1.0 - u)), smoothstep(0.14, 0.56, bandCut)) * earlyBoost;
          gl_FragColor = vec4(col * uIntensity, a);
          return;
        }

        // Parts 1 & 2: Twin NEEDLE-THIN Calligraphic Muzzle Mach Shock-Crescents (ZERO chunky neon C-arcs!)
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = clamp(vUv.y, 0.0, 1.0);
        float uAng = u * 6.2831853;
        vec2 cylR = vec2(cos(uAng), sin(uAng));
        float jagR = vnoise(cylR * 8.5 + vec2(p * 12.0 + part * 3.7, part * 2.1));
        float waveA = 0.5 + 0.5 * sin(uAng * 3.0 + part * 2.2 - p * 5.0);
        float lobe = clamp((waveA - mix(0.24, 0.72, p)) / max(0.10, 1.0 - mix(0.24, 0.72, p)), 0.0, 1.0);
        if (lobe < 0.01) discard;
        // Calligraphic tip-pinch across ring thickness so ends taper to razor points!
        float crossD = abs(v - 0.5) * 2.0;
        float tipW = safePow(lobe, 0.78) * mix(0.92, 0.30, p);
        float ringMask = (1.0 - smoothstep(tipW * 0.62, tipW, crossD)) * (0.72 + 0.28 * jagR);
        float a = ringMask * smoothstep(0.0, 0.16, lobe) * (1.0 - smoothstep(0.28, 0.86, p)) * uGlobalAlpha * mix(0.92, 0.76, step(1.5, part));
        if (a < 0.01) discard;
        float hotCore = 1.0 - smoothstep(tipW * 0.22, tipW * 0.55, crossD);

        vec3 prism = adjustSaturation(
          sampleSpectrum(fract(u + part * 0.35 - p * 0.90), uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.40
        );
        vec3 chromaInk = mix(vec3(0.055, 0.014, 0.28), prism * 0.50, 0.40);
        vec3 col = mix(chromaInk, mix(prism * 1.18, uColCore * 1.24, hotCore * 0.65), smoothstep(0.14, 0.62, ringMask));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const launchBlastMesh = reg("launchMuzzleBlast", new three.Mesh(launchBlastGeo, launchBlastMat), launchBlastGeo, launchBlastMat, bowAnchor);
		launchBlastMesh.renderOrder = 27;
		const supernovaRingsGeo = staticGeos.supernovaRings;
		const supernovaRingsMat = new three.ShaderMaterial({
			uniforms: shared,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			blending: three.NormalBlending,
			vertexShader: `
      ${GLSL_COMMON_VERT}
      attribute float aRingId;
      uniform float uImpactRingProg;
      varying vec2 vUv;
      varying float vRingId;
      varying float vRingProg;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vRingId = aRingId;
        float rId = floor(aRingId + 0.5);
        // Staggered heavy bass-drum cascade for 3 hierarchical through-target shockwave collars (+0ms, +53ms, +106ms)!
        float delay = (rId > 1.5) ? ((rId - 2.0) * 0.036) : 0.0;
        float p = clamp((uImpactRingProg - delay) / max(0.20, 1.0 - delay), 0.0, 1.0);
        vRingProg = p;
        if (uImpactRingProg < delay) {
          vN = vec3(0.0, 0.0, 1.0);
          vV = vec3(0.0, 0.0, 1.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        // Blistering 35ms punch-out -> HEAVY aerodynamic deceleration drift across 1.48s!
        float snap = 1.0 - exp(-p * 36.0);
        float spin = (snap * 2.4 + p * 2.2) * mix(1.0, -1.0, mod(rId, 2.0));
        vec3 pos;
        vec3 nLocal = vec3(0.0, 0.0, 1.0);

        if (rId < 1.5) {
          // Epicenter Ring 0 (Saturn equatorial R=8.2u) & Ring 1 (Diagonal R=5.8u)
          float maxR = mix(8.20, 5.80, step(0.5, rId));
          float sc = 0.72 + snap * (maxR - 0.72) + p * 0.25;
          pos = position * sc;
          if (rId < 0.5) {
            pos.xz = rot2D(pos.xz, spin);
          } else {
            pos.yz = rot2D(pos.yz, spin);
          }
        } else {
          // 3 Hierarchical True-3D Swept-Back Conical Mach Shock-Collars (POST-SCALE tilt -> NEVER squashed edge-on!)
          float tIdx = rId - 2.0; // 0 = huge exit boom, 1 = mid-wake funnel, 2 = spearhead tip-break funnel
          float maxR = mix(6.05, mix(4.30, 2.65, step(1.5, tIdx)), step(0.5, tIdx));
          float radSc = 0.65 + snap * (maxR - 0.65) + p * 0.26;
          // True aerodynamic swept-back Mach funnel depth (~1.9..2.2u) clearly reading in 3D from EVERY angle!
          float coneDepthSc = 1.05 + snap * 0.90;
          float xStart = mix(1.10, mix(2.70, 4.40, step(1.5, tIdx)), step(0.5, tIdx));
          float xTravel = mix(3.10, mix(5.20, 7.10, step(1.5, tIdx)), step(0.5, tIdx)); // Bounded +4.2u, +7.9u, +11.5u!
          float xOff = xStart + snap * xTravel + p * 0.45;

          vec3 pLocal = vec3(position.x * coneDepthSc, position.y * radSc, position.z * radSc);
          pLocal.yz = rot2D(pLocal.yz, spin * 1.15);
          // Analytical swept-cone outward normal transformed identically so grazing frustum L-folds soften smoothly!
          float rYZ = max(length(position.yz), 1e-4);
          nLocal = normalize(vec3(0.45 * radSc / max(coneDepthSc, 0.2), position.y / rYZ, position.z / rYZ));
          nLocal.yz = rot2D(nLocal.yz, spin * 1.15);
          // Apply 3D oblique tilt strictly AFTER non-uniform scaling so all 3 conical ellipses stay open & never crush edge-on!
          float tiltY = mix(0.40, mix(-0.34, 0.38, step(1.5, tIdx)), step(0.5, tIdx));
          float tiltZ = mix(0.09, mix(-0.08, 0.08, step(1.5, tIdx)), step(0.5, tIdx));
          pLocal.xz = rot2D(pLocal.xz, tiltY);
          pLocal.xy = rot2D(pLocal.xy, tiltZ);
          nLocal.xz = rot2D(nLocal.xz, tiltY);
          nLocal.xy = rot2D(nLocal.xy, tiltZ);
          pos = pLocal + vec3(xOff, 0.0, 0.0);
        }
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vN = normalize(normalMatrix * nLocal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      ${GLSL_COMMON_FRAG}
      uniform float uIntensity;
      uniform float uSaturation;
      uniform float uImpactRingProg;
      uniform float uGlobalAlpha;
      uniform vec3 uColCore;
      uniform vec3 uColMagenta;
      uniform vec3 uColGold;
      uniform vec3 uColEmerald;
      uniform vec3 uColCyan;
      uniform vec3 uColViolet;
      varying vec2 vUv;
      varying float vRingId;
      varying float vRingProg;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float p = clamp(vRingProg, 0.0, 1.0);
        if (p <= 0.001 || p > 0.99) discard;
        float u = clamp(vUv.x, 0.0, 1.0);
        float v = clamp(vUv.y, 0.0, 1.0);
        float rId = floor(vRingId + 0.5);
        float isThrough = step(1.5, rId);

        float uAng = u * 6.2831853;
        vec2 cyl = vec2(cos(uAng), sin(uAng));

        if (isThrough > 0.5) {
          float fade = 1.0 - smoothstep(0.40, 0.96, p);
          if (fade < 0.008) discard;
          // THROUGH-TARGET 3D SWEPT MACH SHOCK-COLLARS: razor-smooth leading rim + calligraphic tip-pinch + grazing-softened skirt!
          float vCoord = 1.0 - v; // 1.0 = leading supersonic nose rim (+0.28), 0.0 = trailing swept funnel skirt (-0.92)
          if (vCoord < 0.18) discard;
          float lobeWave = 0.5 + 0.5 * sin(uAng * 3.0 + rId * 2.15 - p * 4.5);
          float lobeCut = mix(0.05, 0.58, p);
          float lobeDome = clamp((lobeWave - lobeCut) / max(0.10, 1.0 - lobeCut), 0.0, 1.0);
          if (lobeDome < 0.01) discard;
          // Calligraphic tip-pinching pinches arc width smoothly to a needle point at breaks (ZERO blunt chopped worm ends!)
          float tipPinch = safePow(lobeDome, 0.72);
          float lipW = mix(0.24, 0.08, p) * max(0.04, tipPinch);
          bool inSkirt = (p < 0.82 && vCoord > 0.18 && vCoord < 0.88);
          bool inLead = (vCoord > 1.0 - lipW);
          if (!inSkirt && !inLead) discard;
          // Smooth grazing-angle silhouette softening -> eliminates sharp polygonal frustum L-bends in close-up!
          float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
          float grazing = smoothstep(0.08, 0.36, ndv);

          // Razor-SMOOTH leading supersonic shock lip (ZERO wavy wobble, sleek grazing silhouette in close-up!)
          float leadRim = inLead ? (smoothstep(1.0 - lipW, 1.0 - lipW * 0.34, vCoord) * (1.0 - smoothstep(0.93, 1.0, vCoord)) * (0.35 + 0.65 * grazing)) : 0.0;
          float hotLead = inLead ? (smoothstep(1.0 - lipW * 0.62, 0.94, vCoord) * leadRim) : 0.0;

          // Swept-back translucent supersonic Mach funnel streaks tapering cleanly inside the leading rim (ZERO sharp L-corners!)
          float skirtMask = 0.0;
          if (inSkirt) {
            float skirtEnv = smoothstep(0.18, 0.66, vCoord) * (1.0 - smoothstep(0.72, 0.88, vCoord));
            if (skirtEnv > 0.01) {
              float skirtNoise = safePow(vnoise(cyl * 14.0 + vec2(vCoord * 3.8 - p * 26.0, rId * 3.7)), 1.85);
              skirtMask = skirtEnv * skirtNoise * tipPinch * grazing * (1.0 - smoothstep(0.32, 0.82, p)) * 0.74;
            }
          }

          float totalMask = clamp(leadRim + skirtMask, 0.0, 1.0);
          if (totalMask < 0.02) discard;

          float ringWeight = 0.94 - (rId - 2.0) * 0.06;
          float a = totalMask * smoothstep(0.0, 0.14, lobeDome) * fade * ringWeight * uGlobalAlpha;
          if (a < 0.01) discard;

          float hue = fract(u + rId * 0.27 - p * 0.95);
          vec3 prism = adjustSaturation(
            sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
            uSaturation * 1.42
          );
          vec3 chromaInk = mix(vec3(0.048, 0.012, 0.30), prism * 0.42, 0.34);
          vec3 brightCol = mix(prism * 1.24, uColCore * 1.34, clamp(hotLead * 0.84, 0.0, 0.86));
          vec3 col = mix(chromaInk, brightCol, smoothstep(0.06, 0.32, leadRim * 0.94 + hotLead * 0.96 + skirtMask * 0.88));
          gl_FragColor = vec4(col * uIntensity, a);
          return;
        }

        // EPICENTER SATURN & DIAGONAL RAZOR SHOCK-BLADES (ids 0, 1)
        float fade = 1.0 - smoothstep(0.32, 0.96, p);
        if (fade < 0.008 || v < 0.08) discard;
        float jagA = vnoise(cyl * 9.5 + vec2(p * 11.5 + rId * 3.1, rId * 2.4));
        float jagB = 0.5 + 0.5 * sin(uAng * 16.0 - p * 16.0 + rId * 1.9);
        float sweepLobe = smoothstep(0.16, 0.68, 0.5 + 0.5 * sin(uAng * mix(2.0, 3.0, step(0.5, rId)) + rId * 2.4 - p * 3.2) + (jagA - 0.5) * 0.34);
        if (sweepLobe < 0.01) discard;
        float leadCut = mix(0.48, 0.88, p) + (jagA - 0.5) * 0.20 - jagB * 0.10;
        float outerCut = 0.98 - (1.0 - jagB) * 0.05;
        float leadBlade = smoothstep(leadCut - 0.04, leadCut + 0.03, v) * (1.0 - smoothstep(outerCut - 0.05, outerCut, v));
        float streakWisps = (v < leadCut + 0.05)
          ? (safePow(vnoise(cyl * 18.0 + vec2(v * 3.5 - p * 14.0, rId * 4.3)), 2.5) * smoothstep(0.08, leadCut, v) * (1.0 - smoothstep(leadCut, leadCut + 0.05, v)) * 0.55)
          : 0.0;
        float totalMask = clamp(leadBlade + streakWisps, 0.0, 1.0) * sweepLobe;
        if (totalMask < 0.02) discard;

        float ringWeight = mix(0.92, 0.80, step(0.5, rId));
        float a = totalMask * fade * ringWeight * uGlobalAlpha;
        if (a < 0.01) discard;

        float hue = fract(u + rId * 0.27 - p * 0.95);
        vec3 prism = adjustSaturation(
          sampleSpectrum(hue, uColMagenta, uColGold, uColEmerald, uColCyan, uColViolet),
          uSaturation * 1.42
        );
        vec3 chromaInk = mix(vec3(0.048, 0.012, 0.30), prism * 0.42, 0.34);
        float hotOuterRim = smoothstep(outerCut - 0.16, outerCut - 0.04, v) * leadBlade;
        vec3 brightRing = mix(prism * 1.16, uColCore * 1.20, clamp(hotOuterRim * 0.56, 0.0, 0.60));
        vec3 col = mix(chromaInk, brightRing, smoothstep(0.14, 0.54, leadBlade * 0.90 + hotOuterRim * 0.88 + streakWisps));
        gl_FragColor = vec4(col * uIntensity, a);
      }
    `
		});
		const supernovaRingsMesh = reg("impactSupernovaRings", new three.Mesh(supernovaRingsGeo, supernovaRingsMat), supernovaRingsGeo, supernovaRingsMat, impactAnchor);
		supernovaRingsMesh.renderOrder = 30;
		const SHOWCASE_COIL_T = 5.02;
		const SHOWCASE_STRIKE_T = 5.1;
		const SHOWCASE_IMPACT_T = 5.22;
		const SHOWCASE_IMPACT_X = 6.359999999999999;
		const IMPACT_DURATION = 2.06;
		const STOP_FADE_DURATION = .48;
		const _negX = new three.Vector3(-1, 0, 0);
		const _worldUp = new three.Vector3(0, 1, 0);
		const _fallbackUp = new three.Vector3(0, 0, -1);
		const _dirTmp = new three.Vector3();
		const _aimDirTmp = new three.Vector3();
		const _posTmp = new three.Vector3();
		const _normTmp = new three.Vector3();
		const _deltaTmp = new three.Vector3();
		const _tipNowTmp = new three.Vector3();
		const _rootWorldPos = new three.Vector3();
		const _basisX = new three.Vector3();
		const _basisY = new three.Vector3();
		const _basisZ = new three.Vector3();
		const _basisMat = new three.Matrix4();
		const _worldQuatTmp = new three.Quaternion();
		const _parentQuatTmp = new three.Quaternion();
		const _mat3Tmp = new three.Matrix3();
		const _bowWorldMat = new three.Matrix4();
		const _invScaleMat = new three.Matrix4();
		const _localBowMat = new three.Matrix4();
		let elapsed = 0;
		let phase = "starting";
		let stage = "draw";
		let finished = false;
		let disposed = false;
		let activeMode = preferredMode;
		let travelDir = new three.Vector3(1, 0, 0);
		let travelSpeed = 0;
		let targetEndPos = null;
		let bowSourceLocked = false;
		let skipDraw = false;
		let frozenDrawT = -1;
		let impacted = false;
		let impactElapsed = -1;
		let impactArrowX = 0;
		let stopping = false;
		let stopElapsed = -1;
		function applySettings() {
			const qScale = settings.quality === "medium" ? .48 : settings.quality === "high" ? .72 : 1;
			scaleNode.scale.setScalar(settings.size);
			shared.uWaveSpeed.value = settings.waveSpeed;
			shared.uWaveAmp.value = settings.waveAmp;
			shared.uTailSpread.value = settings.tailSpread;
			shared.uIntensity.value = settings.intensity;
			shared.uStarIntensity.value = settings.starIntensity;
			shared.uDensity.value = settings.density * qScale;
			shared.uQualityScale.value = qScale;
			shared.uSaturation.value = settings.saturation;
			shared.uColCore.value.set(settings.colorCore);
			shared.uColMagenta.value.set(settings.colorMagenta);
			shared.uColGold.value.set(settings.colorGold);
			shared.uColEmerald.value.set(settings.colorEmerald);
			shared.uColCyan.value.set(settings.colorCyan);
			shared.uColViolet.value.set(settings.colorViolet);
			const nextSpecKey = `${settings.colorMagenta}|${settings.colorGold}|${settings.colorEmerald}|${settings.colorCyan}|${settings.colorViolet}`;
			if (nextSpecKey !== activeSpecKey) {
				const nextTex = _acquireSpectrumTex(nextSpecKey, shared.uColMagenta.value, shared.uColGold.value, shared.uColEmerald.value, shared.uColCyan.value, shared.uColViolet.value);
				_releaseSpectrumTex(activeSpecKey);
				activeSpecKey = nextSpecKey;
				spectrumTex = nextTex;
				shared.uSpectrumTex.value = nextTex;
			}
		}
		function setRootWorldPosition(worldPos) {
			_posTmp.copy(worldPos);
			if (root.parent) {
				root.parent.updateWorldMatrix(true, false);
				root.parent.worldToLocal(_posTmp);
			}
			root.position.copy(_posTmp);
		}
		function buildAimWorldQuaternion(worldDir, outQuat) {
			_basisX.copy(worldDir).normalize();
			const upRef = Math.abs(_basisX.y) > .99 ? _fallbackUp : _worldUp;
			_basisZ.crossVectors(_basisX, upRef).normalize();
			_basisY.crossVectors(_basisZ, _basisX).normalize();
			_basisMat.makeBasis(_basisX, _basisY, _basisZ);
			return outQuat.setFromRotationMatrix(_basisMat);
		}
		function setRootWorldDirection(worldDir) {
			buildAimWorldQuaternion(worldDir, _worldQuatTmp);
			if (root.parent) {
				root.parent.updateWorldMatrix(true, false);
				root.parent.getWorldQuaternion(_parentQuatTmp);
				root.quaternion.copy(_parentQuatTmp).invert().multiply(_worldQuatTmp);
			} else root.quaternion.copy(_worldQuatTmp);
		}
		function advanceRootWorld(worldDir, worldDist) {
			root.updateWorldMatrix(true, false);
			_rootWorldPos.setFromMatrixPosition(root.matrixWorld).addScaledVector(worldDir, worldDist);
			setRootWorldPosition(_rootWorldPos);
		}
		function resetAnchors() {
			bowSourceLocked = false;
			bowAnchor.position.set(0, 0, 0);
			bowAnchor.quaternion.identity();
			bowAnchor.scale.setScalar(1);
			impactAnchor.position.set(SHOWCASE_IMPACT_X, 0, 0);
			impactAnchor.quaternion.identity();
			shared.uImpactX.value = SHOWCASE_IMPACT_X;
			if (cometMesh.parent !== bowAnchor) bowAnchor.add(cometMesh);
			if (apertureMesh.parent !== bowAnchor) bowAnchor.add(apertureMesh);
		}
		function lockBowWorld() {
			if (bowSourceLocked) return;
			root.updateWorldMatrix(true, true);
			_bowWorldMat.copy(bowAnchor.matrixWorld);
			bowSourceLocked = true;
		}
		function syncBowAnchorTransform() {
			if (!bowSourceLocked) {
				bowAnchor.position.set(0, 0, 0);
				bowAnchor.quaternion.identity();
				bowAnchor.scale.setScalar(1);
				return;
			}
			root.updateWorldMatrix(true, false);
			scaleNode.updateWorldMatrix(true, false);
			_invScaleMat.copy(scaleNode.matrixWorld).invert();
			_localBowMat.multiplyMatrices(_invScaleMat, _bowWorldMat);
			_localBowMat.decompose(bowAnchor.position, bowAnchor.quaternion, bowAnchor.scale);
		}
		/** Shared Colossal Supernova Impact Layer Controller (identical for showcase t >= 5.22s AND live game hit() — heavy 2.00s!) */
		function syncHyperImpactLayers(impactDt, impactLocalX) {
			shared.uImpactX.value = impactLocalX;
			impactAnchor.position.set(impactLocalX, 0, 0);
			if (impactDt < 0) {
				shardMesh.visible = false;
				shared.uShardVis.value = 0;
				impactFlashMesh.visible = false;
				shared.uImpactFlashProg.value = 1;
				spikeMesh.visible = false;
				shared.uImpactSpikeProg.value = 1;
				shockArcMesh.visible = false;
				shared.uImpactArcProg.value = 1;
				pierceConeMesh.visible = false;
				shared.uImpactConeProg.value = 1;
				fractureGlassMesh.visible = false;
				shared.uImpactGlassProg.value = 1;
				shockDomeMesh.visible = false;
				shared.uImpactDomeProg.value = 1;
				supernovaRingsMesh.visible = false;
				shared.uImpactRingProg.value = 1;
				return;
			}
			if (impactDt < 2.04) {
				shardMesh.visible = true;
				shared.uShardProg.value = clamp01(impactDt / 2.02);
				shared.uShardVis.value = 1;
			} else {
				shardMesh.visible = false;
				shared.uShardVis.value = 0;
			}
			if (impactDt < 1.42) {
				impactFlashMesh.visible = true;
				shared.uImpactFlashProg.value = clamp01(impactDt / 1.44);
			} else {
				impactFlashMesh.visible = false;
				shared.uImpactFlashProg.value = 1;
			}
			if (impactDt < .85) {
				spikeMesh.visible = true;
				shared.uImpactSpikeProg.value = clamp01(impactDt / .88);
			} else {
				spikeMesh.visible = false;
				shared.uImpactSpikeProg.value = 1;
			}
			if (impactDt < 1.1) {
				shockArcMesh.visible = true;
				shared.uImpactArcProg.value = clamp01(impactDt / 1.12);
			} else {
				shockArcMesh.visible = false;
				shared.uImpactArcProg.value = 1;
			}
			if (impactDt < 1.025) {
				pierceConeMesh.visible = true;
				shared.uImpactConeProg.value = clamp01(impactDt / 1.04);
			} else {
				pierceConeMesh.visible = false;
				shared.uImpactConeProg.value = 1;
			}
			if (impactDt < 1.2) {
				fractureGlassMesh.visible = true;
				shared.uImpactGlassProg.value = clamp01(impactDt / 1.22);
			} else {
				fractureGlassMesh.visible = false;
				shared.uImpactGlassProg.value = 1;
			}
			if (impactDt < .925) {
				shockDomeMesh.visible = true;
				shared.uImpactDomeProg.value = clamp01(impactDt / .96);
			} else {
				shockDomeMesh.visible = false;
				shared.uImpactDomeProg.value = 1;
			}
			if (impactDt < 1.43) {
				supernovaRingsMesh.visible = true;
				shared.uImpactRingProg.value = clamp01(impactDt / 1.48);
			} else {
				supernovaRingsMesh.visible = false;
				shared.uImpactRingProg.value = 1;
			}
		}
		function applyState(t, gameImpactDt = -1, gameStopDt = -1) {
			if (continuousMode && gameImpactDt < 0 && gameStopDt < 0 && activeMode !== "game") {
				phase = "active";
				stage = "flight";
				finished = false;
				root.visible = true;
				shared.uTime.value = t;
				shared.uHeadVis.value = smoothGlideC2(0, .35, t);
				shared.uHeadForge.value = smoothGlideC2(0, .42, t);
				shared.uFlareVis.value = smoothGlideC2(.06, .55, t);
				shared.uWingUnfold.value = smoothGlideC2(.06, .5, t);
				shared.uBraidVis.value = smoothGlideC2(.05, .45, t);
				shared.uTailUnfurl.value = smoothGlideC2(.08, .65, t);
				shared.uSurge.value = .25 + .25 * Math.sin(t * .9);
				shared.uCrystalCharge.value = 0;
				shared.uCloseFlow.value = 0;
				shared.uHeadShatter.value = 0;
				shared.uFinaleBurst.value = 0;
				shared.uErosion.value = 0;
				shared.uGlobalAlpha.value = 1;
				shared.uArrowRoll.value = 0;
				shared.uArrowX.value = 0;
				shared.uImpactX.value = RAINBOW_ARROW_TIP_LOCAL_X;
				shared.uImpactFollowX.value = 0;
				shared.uBowVis.value = 0;
				shared.uBowDraw.value = 0;
				shared.uBowTwang.value = 0;
				shared.uBowDriftX.value = 0;
				shared.uChargePower.value = 0;
				shared.uLaunchBlastProg.value = 1;
				shared.uFlightWindVis.value = smoothGlideC2(.05, .45, t);
				shared.uFlightClock.value = t * 3.85 * settings.waveSpeed;
				coreMesh.visible = true;
				arrowheadMesh.visible = true;
				vanesMesh.visible = true;
				haloMesh.visible = true;
				flaresMesh.visible = true;
				braidMesh.visible = true;
				primaryRibMesh.visible = true;
				veilRibMesh.visible = true;
				darkRibMesh.visible = true;
				threadMesh.visible = true;
				curtainMesh.visible = true;
				slipMesh.visible = true;
				shockMesh.visible = true;
				hollowStarMesh.visible = true;
				sparkMesh.visible = true;
				moteMesh.visible = true;
				stippleMesh.visible = true;
				petalMesh.visible = true;
				windMesh.visible = true;
				astrolabeMesh.visible = false;
				cometMesh.visible = false;
				apertureMesh.visible = false;
				bowMesh.visible = false;
				bowstringMesh.visible = false;
				drawChargeVortexMesh.visible = false;
				launchBlastMesh.visible = false;
				syncHyperImpactLayers(-1, RAINBOW_ARROW_TIP_LOCAL_X);
				scaleNode.position.set(0, Math.sin(t * 1.65) * .14, Math.cos(t * 1.22) * .08);
				return;
			}
			const isGame = activeMode === "game";
			if (!isGame && t >= RAINBOW_ARROW_DURATION - .015 || isGame && gameImpactDt >= IMPACT_DURATION || isGame && gameStopDt >= STOP_FADE_DURATION) {
				phase = "finished";
				stage = "finished";
				finished = true;
				root.visible = false;
				shared.uGlobalAlpha.value = 0;
				return;
			}
			finished = false;
			root.visible = true;
			shared.uTime.value = t;
			const rawDrawT = isGame && skipDraw ? t + 2.4 : t;
			const drawT = isGame && frozenDrawT >= 0 ? frozenDrawT : rawDrawT;
			const impactDt = isGame ? gameImpactDt : t >= 5.219999 ? Math.max(0, t - SHOWCASE_IMPACT_T) : -1;
			const hasHit = impactDt >= 0;
			if (gameStopDt >= 0) {
				phase = "ending";
				stage = "afterglow";
			} else if (hasHit) {
				phase = "ending";
				stage = impactDt < .85 ? "impact" : "afterglow";
			} else if (!isGame && t >= SHOWCASE_COIL_T) {
				phase = "active";
				stage = "strike";
			} else if (drawT < 1.239999) {
				phase = "starting";
				stage = "draw";
			} else if (drawT < 1.72) {
				phase = "active";
				stage = "release";
			} else {
				phase = "active";
				stage = "flight";
			}
			const bowVis = isGame && skipDraw || hasHit ? 0 : smootherstep(0, .16, drawT) * (1 - smootherstep(1.36, 1.54, drawT));
			const bowDraw = drawT < 1.24 ? smoothGlideC2(.14, 1.24, drawT) : drawT < 1.3 ? Math.cos(clamp01((drawT - 1.24) / .06) * Math.PI * .5) : 0;
			const bowTwang = !hasHit && drawT >= 1.29 && drawT < 1.54 ? Math.exp(-(drawT - 1.29) * 9.2) * Math.sin((drawT - 1.29) * 64) * .82 : 0;
			const bowDriftX = bowSourceLocked ? 0 : -smoothIntegratedDrift(1.24, .07, drawT) * 32;
			const drawNockX = -2.97 - .95 * bowDraw - 2.85 * bowDraw;
			let arrowX = 0;
			if (isGame && hasHit) arrowX = impactArrowX;
			else if (drawT < 1.3) arrowX = drawNockX + 1.65;
			else if (isGame || t < SHOWCASE_COIL_T) {
				const dtLaunch = drawT - 1.3;
				arrowX = -1.32 * Math.exp(-dtLaunch * 9.5) * (1 - smoothstep(1.72, 1.96, drawT));
			} else if (t < SHOWCASE_STRIKE_T) arrowX = -.95 * smootherstep(SHOWCASE_COIL_T, SHOWCASE_STRIKE_T, t);
			else if (t < SHOWCASE_IMPACT_T) {
				const s = clamp01((t - SHOWCASE_STRIKE_T) / .1200000000000001);
				arrowX = -.95 + 2.75 * Math.pow(s, 2);
			} else arrowX = 1.8;
			const impactLocalX = isGame ? RAINBOW_ARROW_TIP_LOCAL_X + impactArrowX : SHOWCASE_IMPACT_X;
			const impactFollowX = hasHit ? 10.5 * (1 - Math.exp(-impactDt * 10.8)) : 0;
			const headVis = smootherstep(.03, .22, drawT);
			const headForge = smoothGlideC2(.04, .26, drawT);
			const flareVis = smoothGlideC2(.12, .65, drawT);
			const wingUnfold = smoothGlideC2(.16, .78, drawT);
			const braidVis = smoothGlideC2(.02, .18, drawT);
			const tailUnfurl = smoothstep(1.24, 1.46, drawT);
			const surge = isGame ? .62 + .38 * Math.sin(t * 2.8) : .55 + .45 * (.5 + .5 * Math.sin(t * 3.1)) * smootherstep(1.42, 1.75, t);
			const flightWindVis = smootherstep(1.2, 1.38, drawT) * (hasHit ? 1 - smootherstep(0, .14, impactDt) : 1);
			const flightClock = (isGame && skipDraw ? t : smoothIntegratedDrift(1.18, .24, drawT)) * 3.85 * settings.waveSpeed;
			const drawOvercharge = !(isGame && skipDraw) && !hasHit && drawT < 1.32 ? smootherstep(.28, 1.22, drawT) * (1 - smoothstep(1.24, 1.32, drawT)) : 0;
			const strikeCharge = !isGame && t >= SHOWCASE_COIL_T && t < SHOWCASE_IMPACT_T ? smoothGlideC2(SHOWCASE_COIL_T, SHOWCASE_IMPACT_T, t) : 0;
			const crystalCharge = Math.max(drawOvercharge, strikeCharge);
			const closeFlow = hasHit ? smoothIntegratedDrift(0, .25, impactDt) * .92 : 0;
			const headShatter = hasHit ? smoothGlideC2(0, .055, impactDt) : 0;
			const finaleBurst = hasHit ? smoothGlideC2(0, 2.02, impactDt) : 0;
			const erosion = hasHit ? smoothGlideC2(.06, .92, impactDt) : 0;
			let globalAlpha = isGame && hasHit ? 1 : smootherstep(0, .12, drawT);
			if (gameStopDt >= 0) globalAlpha *= 1 - smootherstep(0, STOP_FADE_DURATION, gameStopDt);
			else if (hasHit) globalAlpha *= 1 - smootherstep(1.84, IMPACT_DURATION, impactDt);
			const launchSpin = (1 - smoothGlideC2(1.24, 1.88, drawT)) * -3.6 + t * .45;
			shared.uArrowRoll.value = launchSpin;
			shared.uHeadVis.value = headVis;
			shared.uHeadForge.value = headForge;
			shared.uFlareVis.value = flareVis;
			shared.uWingUnfold.value = wingUnfold;
			shared.uBraidVis.value = braidVis;
			shared.uTailUnfurl.value = tailUnfurl;
			shared.uSurge.value = surge;
			shared.uCrystalCharge.value = crystalCharge;
			shared.uCloseFlow.value = closeFlow;
			shared.uHeadShatter.value = headShatter;
			shared.uFinaleBurst.value = finaleBurst;
			shared.uErosion.value = erosion;
			shared.uGlobalAlpha.value = globalAlpha;
			shared.uArrowX.value = arrowX;
			shared.uImpactX.value = impactLocalX;
			shared.uImpactFollowX.value = impactFollowX;
			shared.uBowVis.value = bowVis;
			shared.uBowDraw.value = bowDraw;
			shared.uBowTwang.value = bowTwang;
			shared.uBowDriftX.value = bowDriftX;
			shared.uChargeTargetX.value = Math.min(-1.4, arrowX + 2.6);
			shared.uFlightWindVis.value = flightWindVis;
			shared.uFlightClock.value = flightClock;
			const headActive = headForge > .002;
			const flightAeroActive = tailUnfurl > .002;
			coreMesh.visible = headVis > .002 && headShatter < .72;
			arrowheadMesh.visible = headActive && headShatter < .96;
			haloMesh.visible = headVis > .002 && headShatter < .94;
			slipMesh.visible = headActive && flightAeroActive && headShatter < .85;
			shockMesh.visible = headActive && drawT >= 1.32 && headShatter < .88;
			flaresMesh.visible = flareVis > .002 && headShatter < .94;
			vanesMesh.visible = wingUnfold > .002 && headShatter < .92;
			braidMesh.visible = braidVis > .002 && finaleBurst < .09;
			const tailActive = tailUnfurl > .002 && globalAlpha > .001;
			primaryRibMesh.visible = tailActive && erosion < .99;
			veilRibMesh.visible = tailActive && erosion < .99;
			darkRibMesh.visible = tailActive && erosion < .99;
			threadMesh.visible = tailActive && erosion < .99;
			curtainMesh.visible = tailActive && erosion < .57;
			stippleMesh.visible = tailUnfurl > .16 && erosion < .96;
			const particlesActive = tailUnfurl > .002;
			hollowStarMesh.visible = particlesActive;
			sparkMesh.visible = particlesActive;
			moteMesh.visible = particlesActive;
			petalMesh.visible = tailUnfurl > .1;
			const bowActive = bowVis > .004;
			bowMesh.visible = bowActive;
			bowstringMesh.visible = bowActive;
			if (!(isGame && skipDraw) && drawT > .02 && drawT < 1.32 && !hasHit) {
				drawChargeVortexMesh.visible = true;
				shared.uChargePower.value = smootherstep(.02, 1.12, drawT) * (1 - smoothstep(1.22, 1.32, drawT));
			} else {
				drawChargeVortexMesh.visible = false;
				shared.uChargePower.value = 0;
			}
			if (!(isGame && skipDraw) && drawT >= 1.24 && drawT < 1.5 && !hasHit) {
				launchBlastMesh.visible = true;
				shared.uLaunchBlastProg.value = clamp01((drawT - 1.24) / .25);
			} else {
				launchBlastMesh.visible = false;
				shared.uLaunchBlastProg.value = 1;
			}
			windMesh.visible = flightWindVis > .004;
			if (!(isGame && skipDraw) && drawT < 1.46 && !hasHit) {
				astrolabeMesh.visible = true;
				shared.uAstrolabeX.value = -1.65 + bowDriftX;
				shared.uAstrolabeScale.value = .58 + smoothGlideC2(0, 1.24, drawT) * .66;
				shared.uAstrolabeVis.value = smootherstep(0, .2, drawT) * (1 - smootherstep(1.24, 1.46, drawT)) * .78;
				shared.uAstrolabeSpin.value = drawT * (1.85 + bowDraw * 2.25);
			} else {
				astrolabeMesh.visible = false;
				shared.uAstrolabeVis.value = 0;
			}
			if (!(isGame && skipDraw) && drawT < 1.32 && !hasHit) {
				if (cometMesh.parent !== bowAnchor) bowAnchor.add(cometMesh);
				cometMesh.visible = true;
				shared.uCometMode.value = 0;
				shared.uCometProg.value = clamp01(drawT / 1.24);
				shared.uCometVis.value = smootherstep(.02, .24, drawT) * (1 - smootherstep(1.18, 1.32, drawT)) * .98;
			} else if (hasHit && impactDt < 1.05) {
				if (cometMesh.parent !== impactAnchor) impactAnchor.add(cometMesh);
				cometMesh.visible = true;
				shared.uCometMode.value = 1;
				const pc = clamp01(impactDt / 1.02);
				shared.uCometProg.value = clamp01((1 - Math.exp(-pc * 5.8)) * .74 + pc * .26);
				shared.uCometVis.value = smoothstep(0, .015, pc) * (1 - smoothstep(.38, .94, pc)) * .96;
			} else {
				cometMesh.visible = false;
				shared.uCometVis.value = 0;
			}
			if (!(isGame && skipDraw) && drawT > 1.2 && drawT < 1.62 && !hasHit) {
				if (apertureMesh.parent !== bowAnchor) bowAnchor.add(apertureMesh);
				apertureMesh.visible = true;
				shared.uApertureMode.value = 0;
				shared.uApertureX.value = -1.45 + bowDriftX * .55;
				const pa = clamp01((drawT - 1.2) / .4);
				shared.uApertureProg.value = clamp01(1 - Math.exp(-pa * 5.2));
				shared.uApertureVis.value = smoothstep(0, .08, pa) * (1 - smoothstep(.28, .96, pa)) * .92;
			} else if (hasHit && impactDt < .88) {
				if (apertureMesh.parent !== impactAnchor) impactAnchor.add(apertureMesh);
				apertureMesh.visible = true;
				shared.uApertureMode.value = 1;
				shared.uApertureX.value = 0;
				const pb = clamp01(impactDt / .86);
				shared.uApertureProg.value = clamp01((1 - Math.exp(-pb * 22)) * .82 + pb * .18);
				shared.uApertureVis.value = (1 - smoothstep(.42, .96, pb)) * .96;
			} else {
				apertureMesh.visible = false;
				shared.uApertureVis.value = 0;
			}
			syncHyperImpactLayers(impactDt, impactLocalX);
			const flightHoverMask = smootherstep(1.3, 1.75, drawT) * (hasHit ? 0 : isGame ? 1 : 1 - smootherstep(SHOWCASE_COIL_T, SHOWCASE_IMPACT_T, t));
			const hoverY = Math.sin(t * 1.65 * settings.waveSpeed) * .14 * flightHoverMask;
			const hoverZ = Math.cos(t * 1.22 * settings.waveSpeed) * .08 * flightHoverMask;
			scaleNode.position.set(0, hoverY, hoverZ);
			syncBowAnchorTransform();
		}
		function seek(tSec) {
			if (disposed || !Number.isFinite(tSec)) return;
			timelineVersion++;
			if (activeMode === "game") {
				elapsed = Math.max(0, tSec);
				applyState(elapsed, impacted ? Math.max(0, impactElapsed) : -1, stopping ? Math.max(0, stopElapsed) : -1);
				return;
			}
			const t = continuousMode ? Math.max(0, tSec) : Math.max(0, Math.min(RAINBOW_ARROW_DURATION, tSec));
			elapsed = t;
			impactAnchor.quaternion.identity();
			applyState(t, -1, -1);
		}
		function update(dt) {
			if (disposed || finished || !Number.isFinite(dt) || dt < 0) return;
			timelineVersion++;
			const step = dt * settings.speed;
			if (activeMode === "game") {
				elapsed += step;
				const rawDrawT = skipDraw ? elapsed + 2.4 : elapsed;
				if (!impacted && !stopping) {
					if (!skipDraw && rawDrawT >= 1.24) lockBowWorld();
					if (travelSpeed > 0 && rawDrawT >= 1.24) {
						const moveDist = dt * travelSpeed;
						if (targetEndPos) {
							const tipNow = getTipWorldPosition(_tipNowTmp);
							if (_deltaTmp.subVectors(targetEndPos, tipNow).dot(travelDir) <= moveDist) {
								hit(targetEndPos);
								return;
							}
						}
						advanceRootWorld(travelDir, moveDist);
					}
				} else if (impacted) impactElapsed += step;
				else if (stopping) stopElapsed += step;
				applyState(elapsed, impacted ? impactElapsed : -1, stopping ? stopElapsed : -1);
				return;
			}
			seek(elapsed + step);
		}
		function getTipOffset() {
			return rainbowArrowTipOffset(settings.size);
		}
		function getTipWorldPosition(out = new three.Vector3()) {
			const localTipX = RAINBOW_ARROW_TIP_LOCAL_X + shared.uArrowX.value;
			out.set(localTipX, 0, 0);
			scaleNode.updateWorldMatrix(true, false);
			return out.applyMatrix4(scaleNode.matrixWorld);
		}
		function setDirection(dirVec, speed) {
			if (disposed || !dirVec) return;
			_aimDirTmp.copy(dirVec);
			if (!Number.isFinite(_aimDirTmp.lengthSq()) || _aimDirTmp.lengthSq() < 1e-8) return;
			_aimDirTmp.normalize();
			travelDir.copy(_aimDirTmp);
			setRootWorldDirection(_aimDirTmp);
			if (speed !== void 0 && Number.isFinite(speed)) {
				travelSpeed = Math.max(0, speed);
				if (travelSpeed > 0) activeMode = "game";
			}
		}
		/**
		* Game Combat Entrypoint: fire({ origin?, direction?, speed?, skipDraw?, target? })
		* World-space combat launcher (works identically under translated/rotated/scaled parent containers!).
		*/
		function fire(config = {}) {
			if (disposed) return;
			timelineVersion++;
			activeMode = "game";
			continuousMode = false;
			elapsed = 0;
			finished = false;
			impacted = false;
			impactElapsed = -1;
			impactArrowX = 0;
			stopping = false;
			stopElapsed = -1;
			frozenDrawT = -1;
			targetEndPos = null;
			skipDraw = Boolean(config.skipDraw);
			travelSpeed = Number.isFinite(config.speed) ? Math.max(0, config.speed) : 0;
			resetAnchors();
			if (config.origin) setRootWorldPosition(config.origin);
			if (config.direction) setDirection(config.direction);
			if (config.target) {
				targetEndPos = config.target.clone();
				if (!config.direction) {
					if (config.origin) _dirTmp.subVectors(config.target, config.origin);
					else {
						root.updateWorldMatrix(true, false);
						_rootWorldPos.setFromMatrixPosition(root.matrixWorld);
						_dirTmp.subVectors(config.target, _rootWorldPos);
					}
					if (_dirTmp.lengthSq() > 1e-8) setDirection(_dirTmp);
				}
			}
			applyState(0, -1, -1);
		}
		/**
		* Game Combat Entrypoint: setEndpoints(startVec, endVec, speed?)
		* Aims in world space from startVec to endVec; when speed > 0, flies and auto-detonates hit(endVec) on contact!
		*/
		function setEndpoints(startVec, endVec, speed) {
			if (disposed || !startVec || !endVec) return;
			_dirTmp.subVectors(endVec, startVec);
			if (!Number.isFinite(_dirTmp.lengthSq()) || _dirTmp.lengthSq() < 1e-8) return;
			if (speed !== void 0 && Number.isFinite(speed) && speed > 0) fire({
				origin: startVec,
				direction: _dirTmp,
				speed,
				target: endVec,
				skipDraw: false
			});
			else {
				setRootWorldPosition(startVec);
				setDirection(_dirTmp, speed !== void 0 ? speed : 0);
				targetEndPos = endVec.clone();
			}
		}
		/**
		* Game Combat Entrypoint: hit(worldPosition?, surfaceNormal?)
		* Instantly triggers the 1,000x Hyper-Impact Prism Nova at exact worldPosition & surfaceNormal!
		*/
		function hit(worldPosition, surfaceNormal) {
			if (disposed || finished || impacted || stopping) return;
			if (worldPosition && (!Number.isFinite(worldPosition.x) || !Number.isFinite(worldPosition.y) || !Number.isFinite(worldPosition.z))) return;
			timelineVersion++;
			activeMode = "game";
			continuousMode = false;
			frozenDrawT = skipDraw ? elapsed + 2.4 : elapsed;
			impacted = true;
			impactElapsed = 0;
			stopping = false;
			stopElapsed = -1;
			travelSpeed = 0;
			impactArrowX = shared.uArrowX.value;
			scaleNode.position.set(0, 0, 0);
			const tipLocalX = RAINBOW_ARROW_TIP_LOCAL_X + impactArrowX;
			if (worldPosition) {
				root.updateWorldMatrix(true, true);
				getTipWorldPosition(_tipNowTmp);
				_rootWorldPos.setFromMatrixPosition(root.matrixWorld);
				_deltaTmp.subVectors(_tipNowTmp, _rootWorldPos);
				_posTmp.copy(worldPosition).sub(_deltaTmp);
				setRootWorldPosition(_posTmp);
			}
			impactAnchor.position.set(tipLocalX, 0, 0);
			if (surfaceNormal && Number.isFinite(surfaceNormal.lengthSq()) && surfaceNormal.lengthSq() > 1e-8) {
				root.updateWorldMatrix(true, true);
				scaleNode.updateWorldMatrix(true, false);
				_mat3Tmp.setFromMatrix4(scaleNode.matrixWorld).transpose();
				_normTmp.copy(surfaceNormal).normalize().applyMatrix3(_mat3Tmp).normalize();
				if (Number.isFinite(_normTmp.lengthSq()) && _normTmp.lengthSq() > 1e-8) impactAnchor.quaternion.setFromUnitVectors(_negX, _normTmp);
				else impactAnchor.quaternion.identity();
			} else impactAnchor.quaternion.identity();
			applyState(elapsed, 0, -1);
			if (onImpactCallback) onImpactCallback();
		}
		/**
		* Game Combat Entrypoint: stop()
		* Gracefully dissolves the arrow in midair (e.g., max range reached without hitting an obstacle).
		*/
		function stop() {
			if (disposed || finished || impacted || stopping) return;
			timelineVersion++;
			activeMode = "game";
			continuousMode = false;
			frozenDrawT = skipDraw ? elapsed + 2.4 : elapsed;
			stopping = true;
			stopElapsed = 0;
			travelSpeed = 0;
			applyState(elapsed, -1, 0);
		}
		function reset(overrides = {}) {
			if (disposed) return;
			timelineVersion++;
			if (overrides && typeof overrides === "object") {
				const normalized = normalizeRainbowArrowOptions(overrides, settings);
				Object.assign(settings, normalized);
				if (overrides.mode !== void 0) preferredMode = overrides.mode === "game" ? "game" : "showcase";
				if (overrides.continuous !== void 0) continuousMode = Boolean(overrides.continuous);
				if (overrides.onImpact !== void 0) onImpactCallback = typeof overrides.onImpact === "function" ? overrides.onImpact : null;
				applySettings();
			}
			activeMode = preferredMode;
			travelSpeed = 0;
			targetEndPos = null;
			skipDraw = false;
			frozenDrawT = -1;
			impacted = false;
			impactElapsed = -1;
			impactArrowX = 0;
			stopping = false;
			stopElapsed = -1;
			finished = false;
			resetAnchors();
			seek(0);
		}
		function setOptions(patch = {}) {
			if (disposed || !patch || typeof patch !== "object") return;
			const prevMode = activeMode;
			const normalized = normalizeRainbowArrowOptions(patch, settings);
			Object.assign(settings, normalized);
			if (patch.continuous !== void 0) continuousMode = Boolean(patch.continuous);
			if (patch.onImpact !== void 0) onImpactCallback = typeof patch.onImpact === "function" ? patch.onImpact : null;
			if (patch.mode !== void 0) {
				preferredMode = patch.mode === "game" ? "game" : "showcase";
				activeMode = preferredMode;
				if (prevMode === "game" && activeMode !== "game") {
					travelSpeed = 0;
					targetEndPos = null;
					skipDraw = false;
					frozenDrawT = -1;
					impacted = false;
					impactElapsed = -1;
					stopping = false;
					stopElapsed = -1;
					resetAnchors();
				}
			}
			applySettings();
			if (finished) {
				root.visible = false;
				return;
			}
			if (activeMode === "game") applyState(elapsed, impacted ? impactElapsed : -1, stopping ? stopElapsed : -1);
			else seek(elapsed);
		}
		function setContinuous(enabled) {
			if (disposed) return;
			timelineVersion++;
			continuousMode = Boolean(enabled);
			if (continuousMode) {
				activeMode = "showcase";
				frozenDrawT = -1;
				impacted = false;
				impactElapsed = -1;
				stopping = false;
				stopElapsed = -1;
				resetAnchors();
				seek(Math.max(2, elapsed));
			} else {
				activeMode = preferredMode;
				frozenDrawT = -1;
				impacted = false;
				impactElapsed = -1;
				stopping = false;
				stopElapsed = -1;
				resetAnchors();
				seek(0);
			}
		}
		const allLayerMeshes = Object.values(layers);
		async function prewarm(renderer, camera, scene) {
			if (disposed || !renderer || !camera) return false;
			const startVersion = timelineVersion;
			const prevElapsed = elapsed;
			const prevVisible = root.visible;
			const prevImpactDt = impacted ? impactElapsed : -1;
			const prevStopDt = stopping ? stopElapsed : -1;
			let tempScene = null;
			let prevParent = null;
			try {
				applyState(5.34, -1, -1);
				for (let i = 0; i < allLayerMeshes.length; i++) allLayerMeshes[i].visible = true;
				root.visible = true;
				const targetScene = scene || (() => {
					tempScene = new three.Scene();
					prevParent = root.parent;
					tempScene.add(root);
					return tempScene;
				})();
				if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
				else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
				if (settings.glowIntensity > .001 && typeof renderer.getDrawingBufferSize === "function") {
					const target = typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
					let w, h;
					if (target) {
						w = target.width;
						h = target.height;
					} else {
						renderer.getDrawingBufferSize(drawSize);
						w = drawSize.x;
						h = drawSize.y;
					}
					const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, Math.max(2, w), Math.max(2, h));
					ownedPipelines.add(entry);
					await entry.pipeline.prewarmShaders();
				}
				return true;
			} finally {
				if (tempScene && prevParent) prevParent.add(root);
				else if (tempScene) tempScene.remove(root);
				if (!disposed) {
					if (timelineVersion === startVersion) {
						elapsed = prevElapsed;
						applyState(elapsed, prevImpactDt, prevStopDt);
						root.visible = prevVisible;
					} else applyState(elapsed, impacted ? impactElapsed : -1, stopping ? stopElapsed : -1);
				}
			}
		}
		function render(renderer, scene, camera) {
			if (disposed || !renderer || !scene || !camera) return false;
			sceneVfxGroups.length = 0;
			let maxGlow = 0;
			for (const inst of LIVE_RAINBOW_ARROW_INSTANCES) if (inst.isActiveForRender() && isObjectInScene(inst.group, scene)) {
				sceneVfxGroups.push(inst.group);
				if (inst.glowIntensity() > maxGlow) maxGlow = inst.glowIntensity();
			}
			if (sceneVfxGroups.length === 0 || maxGlow <= .001) {
				renderer.render(scene, camera);
				return false;
			}
			const prevTarget = typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
			const prevFace = typeof renderer.getActiveCubeFace === "function" ? renderer.getActiveCubeFace() : 0;
			const prevMip = typeof renderer.getActiveMipmapLevel === "function" ? renderer.getActiveMipmapLevel() : 0;
			let width, height;
			if (prevTarget) {
				width = prevTarget.width;
				height = prevTarget.height;
			} else if (typeof renderer.getDrawingBufferSize === "function") {
				renderer.getDrawingBufferSize(drawSize);
				width = drawSize.x;
				height = drawSize.y;
			} else {
				renderer.render(scene, camera);
				return false;
			}
			const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, width, height);
			ownedPipelines.add(entry);
			entry.pipeline.render(scene, camera, sceneVfxGroups, maxGlow, prevTarget, prevFace, prevMip);
			return true;
		}
		const instanceRecord = {
			group: root,
			isActiveForRender: () => !disposed && root.visible && !finished && (elapsed > .001 || impacted || continuousMode),
			glowIntensity: () => settings.glowIntensity
		};
		LIVE_RAINBOW_ARROW_INSTANCES.add(instanceRecord);
		function dispose() {
			if (disposed) return;
			disposed = true;
			LIVE_RAINBOW_ARROW_INSTANCES.delete(instanceRecord);
			phase = "finished";
			stage = "finished";
			finished = true;
			root.visible = false;
			root.removeFromParent();
			for (const entry of ownedPipelines) releaseGlowPipeline(entry, pipelineOwnerToken);
			ownedPipelines.clear();
			for (const item of disposables) item.dispose?.();
			disposables.length = 0;
			_releaseStaticGeos();
			_releaseSeededGeos(seedKey);
			_releaseNoiseTex();
			_releaseFractureTex();
			_releaseSpectrumTex(activeSpecKey);
		}
		applySettings();
		seek(0);
		return {
			group: root,
			layers,
			settings,
			duration: RAINBOW_ARROW_DURATION,
			lifecycle: Object.freeze({
				start: RAINBOW_ARROW.start,
				end: RAINBOW_ARROW.end,
				hitEnd: IMPACT_DURATION,
				draw: RAINBOW_ARROW.start,
				impact: IMPACT_DURATION,
				stopFade: STOP_FADE_DURATION
			}),
			get elapsed() {
				return elapsed;
			},
			get phase() {
				return phase;
			},
			get stage() {
				return stage;
			},
			get finished() {
				return finished;
			},
			get impacted() {
				return impacted;
			},
			get mode() {
				return activeMode;
			},
			get particleCount() {
				return Math.round(900 * settings.density);
			},
			seek,
			update,
			reset,
			setOptions,
			setContinuous,
			prewarm,
			render,
			dispose,
			fire,
			hit,
			stop,
			setDirection,
			setEndpoints,
			getTipOffset,
			getTipWorldPosition
		};
	}

//#endregion
exports.RAINBOW_ARROW = RAINBOW_ARROW;
exports.RAINBOW_ARROW_DEFAULTS = RAINBOW_ARROW_DEFAULTS;
exports.RAINBOW_ARROW_DURATION = RAINBOW_ARROW_DURATION;
exports.RAINBOW_ARROW_MAX_PARTICLES = RAINBOW_ARROW_MAX_PARTICLES;
exports.RAINBOW_ARROW_TIP_LOCAL_X = RAINBOW_ARROW_TIP_LOCAL_X;
exports.createRainbowArrowEffect = createRainbowArrowEffect;
exports.normalizeRainbowArrowOptions = normalizeRainbowArrowOptions;
exports.rainbowArrowTipOffset = rainbowArrowTipOffset;
exports.releaseRainbowArrowCaches = releaseRainbowArrowCaches;
exports.warmupRainbowArrowEffect = warmupRainbowArrowEffect;
return exports;
}
