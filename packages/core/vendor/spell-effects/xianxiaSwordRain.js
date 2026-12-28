// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/xianxiaSwordRain.js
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

//#region src/effects/xianxia-sword-rain-runtime.js
/**
	* XianxiaSwordRainVFX ("修仙劍雨") — Pure Standalone Three.js ES Module (v7 Web-Game Ultra-Optimized Edition)
	* Monumental "萬劍歸宗・絕世大招" 360° 3D VFX (20 Distinct Visible Layer Types, Zero Big Sword, Zero Ground Magic Circle)
	*
	* Web-Game Production Optimizations (Zero Visual Downgrade):
	*  - Shared static GPU VBOs via InstancedBufferGeometry (zero vertex/index buffer cloning per cast!)
	*  - DynamicDrawUsage streaming instance buffers + active-count upload range clamping
	*  - Premultiplied-alpha single-pass dual-mode ground shockwave (Normal dark dust + Additive plasma in 1 draw call!)
	*  - Tight 8-gon circular decal geometry (-17.2% wasted corner fragment overdraw across 220+ decals!)
	*  - Vertex-baked crack rotation & tangent parallax + early transparent texel fetch skipping
	*  - Clean zero-hidden-cap sword & 3-shell shock crown geometry decimation (~60-70% fewer triangles!)
	*  - Precomputed settled sword/crack/rim-rock matrices + sorted temporal window skipping (massive CPU cut!)
	*  - Full host-renderer state save/restore, transparent canvas alpha, WebGL1/2 fallback, adaptive quality & prewarm API!
	*
	* Zero external dependencies beyond `three`. Drop-in compatible with ANY Three.js WebGL1/WebGL2 game:
	*  - Add directly to any host game scene: `scene.add(effect.group)` and call `effect.update(dt)`
	*  - Optional calibrated Level-2 selective glow compositor: `effect.render(renderer, scene, camera)`
	*  - Deterministic, game-controllable landing positions & impact timings:
	*      * Custom `strikes: [{ x, y, z, impactTime, scale, tag }]` OR controllable `targetCenter`,
	*        `areaRadius`, `landingPattern` ('circle' | 'ring' | 'cluster' | 'line'), `timingMode`, `fallOrder`, `groundHeightFn`
	*      * Query exact hit schedule anytime via `effect.getImpactSchedule()`
	*      * Real-time gameplay damage hook: `onSwordImpact(event)` & `onPhaseChange(phase)`
	*
	* Exact 3-Act Ultimate-Skill Choreography (default 8.50s = 2.0s + 5.0s + 1.5s):
	*  - Act 1 (0.00s – 2.00s): Colossal 3-tier Bagua-Hexagram sky array, organic FBM-feathered ink-wash storm vortex,
	*    volumetric branched sky sword-lightning, and 48 gleaming perimeter halo blades tear open the heavens while
	*    110+ sleek forged 3D spirit swords materialize across terraced sky ranks ("萬劍蔽日").
	*  - Act 2 (2.00s – 7.00s): Relentless 5.0s cataclysm of 220 sleek spirit swords roaring straight down across a
	*    vast battlefield — 35–55 blades mid-flight simultaneously with comet-tail wakes and heaven-to-earth pressure
	*    downdrafts. Every sword impact scales strictly proportionally with its blade size — flush jagged qi-splash crowns,
	*    horizontal serrated Mach shockwaves, upper-hemisphere crescent sword-qi slashes, fractured dark-basalt cracks
	*    with thermal cooling curves, sculpted dark-obsidian rock chunks, and upward spark fountains.
	*  - Act 3 (7.00s – 8.50s): 1.5s outro — sky array sublimates cleanly along its rune calligraphy strokes while
	*    ground cracks cool and fade, and all 220 organically tilted planted swords dissolve strictly from upper hilt/tail
	*    downward to buried tips in jagged luminous cyan-white wisps, shedding spiraling spirit slivers & stardust
	*    before exiting 100% spotless clean at 8.50s.
	*
	* Technical Guarantees:
	*  - ZERO unindexed IcosahedronGeometry, ZERO inside-out faces, ZERO local underground clipping, ZERO tilted ground rings
	*  - ZERO bloom whiteout (calibrated additive ceilings even with Glow OFF), ZERO impact frames
	*  - ZERO ground magic circle, ZERO oversized central sword, ZERO artificial heavy-strike outliers
	*  - 20 distinct scene draw calls via InstancedMesh compaction + dynamic mesh.count culling + zero per-frame GC
	*/
	const XIANXIA_SWORD_RAIN = Object.freeze({
		duration: 8.5,
		start: 2,
		end: 1.5,
		firstImpact: 2.28,
		finalImpact: 6.88,
		salvoShakeTimes: Object.freeze([
			2.3,
			3.15,
			4.1,
			5.05,
			6
		]),
		climaxShakeTime: 6.75,
		color: "#24b4ff",
		seed: 20261226
	});
	const XIANXIA_SWORD_RAIN_DURATION = XIANXIA_SWORD_RAIN.duration;
	const MAX_RAIN_SWORDS = 360;
	const XIANXIA_SWORD_RAIN_DEFAULTS = Object.freeze({
		size: 1,
		speed: 1,
		skyHeight: 40,
		swordScale: .72,
		intensity: 1.04,
		trailLength: 1.25,
		dissolveDrift: 1.2,
		density: 1,
		glowIntensity: 1,
		summonDuration: 2,
		rainDuration: 5,
		outroDuration: 1.5,
		fallDuration: .48,
		timingMode: "waves",
		fallOrder: "inside-out",
		swordCount: 220,
		targetCenter: [
			0,
			0,
			0
		],
		areaRadius: 30,
		innerRadius: 0,
		landingPattern: "circle",
		groundY: 0,
		colorCore: "#f6feff",
		colorPrimary: "#24b4ff",
		colorAccent: "#82f0ff",
		colorSteel: "#9fbde0",
		colorDeep: "#0d2868",
		colorCloud: "#0c1528",
		colorSpark: "#b8f8ff",
		seed: 20261226,
		quality: "high"
	});
	function clamp(v, lo, hi) {
		return v < lo ? lo : v > hi ? hi : v;
	}
	function lerp(a, b, t) {
		return a + (b - a) * t;
	}
	function smoothstep(e0, e1, x) {
		if (e1 <= e0) return x >= e1 ? 1 : 0;
		const t = clamp((x - e0) / (e1 - e0), 0, 1);
		return t * t * (3 - 2 * t);
	}
	function easeOutCubic(x) {
		const u = 1 - clamp(x, 0, 1);
		return 1 - u * u * u;
	}
	function easeOutQuart(x) {
		const u = 1 - clamp(x, 0, 1);
		return 1 - u * u * u * u;
	}
	function easeInQuad(x) {
		const t = clamp(x, 0, 1);
		return t * t;
	}
	function easeOutBack(x) {
		const t = clamp(x, 0, 1);
		return 1 + 2.3 * Math.pow(t - 1, 3) + 1.3 * Math.pow(t - 1, 2);
	}
	function createMulberry32(seed) {
		let a = seed >>> 0 || 1;
		return function next() {
			a |= 0;
			a = a + 1831565813 | 0;
			let t = Math.imul(a ^ a >>> 15, 1 | a);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function finiteRange(val, min, max, fallback) {
		if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
		return clamp(val, min, max);
	}
	function hexColor(val, fallback) {
		if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val)) return val.toLowerCase();
		return fallback;
	}
	function resolveAutoQuality() {
		if (typeof navigator === "undefined") return "high";
		const cores = Number(navigator.hardwareConcurrency) || 8;
		const isTouch = typeof window !== "undefined" && ("ontouchstart" in window || (navigator.maxTouchPoints || 0) > 1);
		if (isTouch && cores <= 4) return "low";
		if (isTouch || cores <= 4) return "medium";
		return "high";
	}
	function normalizeXianxiaSwordRainOptions(options = {}) {
		const o = options && typeof options === "object" ? options : {};
		const d = XIANXIA_SWORD_RAIN_DEFAULTS;
		const q = o.quality === "low" || o.quality === "medium" || o.quality === "auto" ? o.quality : "high";
		const pattern = [
			"circle",
			"ring",
			"cluster",
			"line"
		].includes(o.landingPattern) ? o.landingPattern : d.landingPattern;
		const timingMode = [
			"uniform",
			"waves",
			"crescendo"
		].includes(o.timingMode) ? o.timingMode : d.timingMode;
		const fallOrder = o.fallOrder === "random" ? "random" : "inside-out";
		const tc = Array.isArray(o.targetCenter) && o.targetCenter.length >= 3 ? [
			finiteRange(o.targetCenter[0], -1e4, 1e4, 0),
			finiteRange(o.targetCenter[1], -1e4, 1e4, 0),
			finiteRange(o.targetCenter[2], -1e4, 1e4, 0)
		] : [...d.targetCenter];
		const areaRadius = finiteRange(o.areaRadius, 5, 100, d.areaRadius);
		const innerRadius = finiteRange(o.innerRadius, 0, areaRadius * .85, d.innerRadius);
		return {
			size: finiteRange(o.size, .25, 3, d.size),
			speed: finiteRange(o.speed, .15, 3, d.speed),
			skyHeight: finiteRange(o.skyHeight, 12, 120, d.skyHeight),
			swordScale: finiteRange(o.swordScale, .3, 2.2, d.swordScale),
			intensity: finiteRange(o.intensity, .45, 1.85, d.intensity),
			trailLength: finiteRange(o.trailLength, .35, 2.5, d.trailLength),
			dissolveDrift: finiteRange(o.dissolveDrift, .35, 2.5, d.dissolveDrift),
			density: finiteRange(o.density, .25, 1, d.density),
			glowIntensity: finiteRange(o.glowIntensity, 0, 2, d.glowIntensity),
			summonDuration: finiteRange(o.summonDuration, .5, 6, d.summonDuration),
			rainDuration: finiteRange(o.rainDuration, 1, 15, d.rainDuration),
			outroDuration: finiteRange(o.outroDuration, .5, 5, d.outroDuration),
			fallDuration: finiteRange(o.fallDuration, .16, .9, d.fallDuration),
			timingMode,
			fallOrder,
			swordCount: Math.round(finiteRange(o.swordCount, 40, 360, d.swordCount)),
			targetCenter: tc,
			areaRadius,
			innerRadius,
			landingPattern: pattern,
			groundY: finiteRange(o.groundY, -50, 50, d.groundY),
			colorCore: hexColor(o.colorCore, d.colorCore),
			colorPrimary: hexColor(o.colorPrimary ?? o.color, d.colorPrimary),
			colorAccent: hexColor(o.colorAccent, d.colorAccent),
			colorSteel: hexColor(o.colorSteel, d.colorSteel),
			colorDeep: hexColor(o.colorDeep, d.colorDeep),
			colorCloud: hexColor(o.colorCloud, d.colorCloud),
			colorSpark: hexColor(o.colorSpark, d.colorSpark),
			seed: Math.floor(finiteRange(o.seed, 1, 2147483647, d.seed)),
			quality: q
		};
	}
	/**
	* RIGHT-HANDED STRICTLY HORIZONTAL XZ GROUND PLANE WRITER for XY PlaneGeometry (det = +sx * sz > 0).
	* Equivalent to rotation.x = -PI/2 then rotation.y = yaw:
	*   local +X -> ( cos(yaw)*sx, 0, -sin(yaw)*sx)
	*   local +Y -> (-sin(yaw)*sz, 0, -cos(yaw)*sz)
	*   local +Z -> (0, 1, 0)  (exact upward FrontSide normal!)
	*/
	function writeMat4GroundFlat(arr, slot, px, py, pz, yaw, sx, sz) {
		const c = Math.cos(yaw), s = Math.sin(yaw);
		const o = slot * 16;
		arr[o] = c * sx;
		arr[o + 1] = 0;
		arr[o + 2] = -s * sx;
		arr[o + 3] = 0;
		arr[o + 4] = -s * sz;
		arr[o + 5] = 0;
		arr[o + 6] = -c * sz;
		arr[o + 7] = 0;
		arr[o + 8] = 0;
		arr[o + 9] = 1;
		arr[o + 10] = 0;
		arr[o + 11] = 0;
		arr[o + 12] = px;
		arr[o + 13] = py;
		arr[o + 14] = pz;
		arr[o + 15] = 1;
	}
	function writeMat4Sword(arr, slot, px, py, pz, yaw, tiltX, tiltZ, sx, sy, sz) {
		const cy = Math.cos(yaw), syw = Math.sin(yaw);
		const cx = Math.cos(tiltX), sxt = Math.sin(tiltX);
		const cz = Math.cos(tiltZ), szt = Math.sin(tiltZ);
		const m00 = cz * cy - szt * sxt * syw;
		const m01 = -szt * cx;
		const m02 = cz * syw + szt * sxt * cy;
		const m10 = szt * cy + cz * sxt * syw;
		const m11 = cz * cx;
		const m12 = szt * syw - cz * sxt * cy;
		const m20 = -cx * syw;
		const m21 = sxt;
		const m22 = cx * cy;
		const o = slot * 16;
		arr[o] = m00 * sx;
		arr[o + 1] = m10 * sx;
		arr[o + 2] = m20 * sx;
		arr[o + 3] = 0;
		arr[o + 4] = m01 * sy;
		arr[o + 5] = m11 * sy;
		arr[o + 6] = m21 * sy;
		arr[o + 7] = 0;
		arr[o + 8] = m02 * sz;
		arr[o + 9] = m12 * sz;
		arr[o + 10] = m22 * sz;
		arr[o + 11] = 0;
		arr[o + 12] = px;
		arr[o + 13] = py;
		arr[o + 14] = pz;
		arr[o + 15] = 1;
	}
	function writeMat4RotY(arr, slot, px, py, pz, yaw, sx, sy, sz) {
		const c = Math.cos(yaw), s = Math.sin(yaw);
		const o = slot * 16;
		arr[o] = c * sx;
		arr[o + 1] = 0;
		arr[o + 2] = -s * sx;
		arr[o + 3] = 0;
		arr[o + 4] = 0;
		arr[o + 5] = sy;
		arr[o + 6] = 0;
		arr[o + 7] = 0;
		arr[o + 8] = s * sz;
		arr[o + 9] = 0;
		arr[o + 10] = c * sz;
		arr[o + 11] = 0;
		arr[o + 12] = px;
		arr[o + 13] = py;
		arr[o + 14] = pz;
		arr[o + 15] = 1;
	}
	function writeMat4AlignY(arr, slot, px, py, pz, dx, dy, dz, sx, sy, sz) {
		const len = Math.hypot(dx, dy, dz) || 1;
		const uyx = dx / len, uyy = dy / len, uyz = dz / len;
		let rx = 0, ry = 1, rz = 0;
		if (Math.abs(uyy) > .92) {
			rx = 1;
			ry = 0;
			rz = 0;
		}
		let uxx = ry * uyz - rz * uyy;
		let uxy = rz * uyx - rx * uyz;
		let uxz = rx * uyy - ry * uyx;
		const xl = Math.hypot(uxx, uxy, uxz) || 1;
		uxx /= xl;
		uxy /= xl;
		uxz /= xl;
		const uzx = uxy * uyz - uxz * uyy;
		const uzy = uxz * uyx - uxx * uyz;
		const uzz = uxx * uyy - uxy * uyx;
		const o = slot * 16;
		arr[o] = uxx * sx;
		arr[o + 1] = uxy * sx;
		arr[o + 2] = uxz * sx;
		arr[o + 3] = 0;
		arr[o + 4] = uyx * sy;
		arr[o + 5] = uyy * sy;
		arr[o + 6] = uyz * sy;
		arr[o + 7] = 0;
		arr[o + 8] = uzx * sz;
		arr[o + 9] = uzy * sz;
		arr[o + 10] = uzz * sz;
		arr[o + 11] = 0;
		arr[o + 12] = px;
		arr[o + 13] = py;
		arr[o + 14] = pz;
		arr[o + 15] = 1;
	}
	function copyMat4Flat(dstArr, slot, srcArr, srcOff) {
		const o = slot * 16;
		dstArr[o] = srcArr[srcOff];
		dstArr[o + 1] = srcArr[srcOff + 1];
		dstArr[o + 2] = srcArr[srcOff + 2];
		dstArr[o + 3] = srcArr[srcOff + 3];
		dstArr[o + 4] = srcArr[srcOff + 4];
		dstArr[o + 5] = srcArr[srcOff + 5];
		dstArr[o + 6] = srcArr[srcOff + 6];
		dstArr[o + 7] = srcArr[srcOff + 7];
		dstArr[o + 8] = srcArr[srcOff + 8];
		dstArr[o + 9] = srcArr[srcOff + 9];
		dstArr[o + 10] = srcArr[srcOff + 10];
		dstArr[o + 11] = srcArr[srcOff + 11];
		dstArr[o + 12] = srcArr[srcOff + 12];
		dstArr[o + 13] = srcArr[srcOff + 13];
		dstArr[o + 14] = srcArr[srcOff + 14];
		dstArr[o + 15] = srcArr[srcOff + 15];
	}
	function writeMat4BasisFlat(dstArr, slot, px, py, pz, bArr, bOff, sx, sy, sz) {
		const o = slot * 16;
		dstArr[o] = bArr[bOff] * sx;
		dstArr[o + 1] = bArr[bOff + 1] * sx;
		dstArr[o + 2] = bArr[bOff + 2] * sx;
		dstArr[o + 3] = 0;
		dstArr[o + 4] = bArr[bOff + 3] * sy;
		dstArr[o + 5] = bArr[bOff + 4] * sy;
		dstArr[o + 6] = bArr[bOff + 5] * sy;
		dstArr[o + 7] = 0;
		dstArr[o + 8] = bArr[bOff + 6] * sz;
		dstArr[o + 9] = bArr[bOff + 7] * sz;
		dstArr[o + 10] = bArr[bOff + 8] * sz;
		dstArr[o + 11] = 0;
		dstArr[o + 12] = px;
		dstArr[o + 13] = py;
		dstArr[o + 14] = pz;
		dstArr[o + 15] = 1;
	}
	const REUSABLE_RANGES = /* @__PURE__ */ new WeakMap();
	function markAttrUpload(attr, countFloats) {
		attr.needsUpdate = true;
		if (attr.updateRanges) {
			if (countFloats > 0) {
				let rangeObj = REUSABLE_RANGES.get(attr);
				if (!rangeObj) {
					rangeObj = {
						start: 0,
						count: 0
					};
					REUSABLE_RANGES.set(attr, rangeObj);
				}
				rangeObj.start = 0;
				rangeObj.count = countFloats;
				attr.updateRanges.length = 0;
				attr.updateRanges.push(rangeObj);
			} else attr.updateRanges.length = 0;
		} else if (attr.updateRange) {
			attr.updateRange.offset = 0;
			attr.updateRange.count = countFloats > 0 ? countFloats : -1;
		}
	}
	function commitInstanced(mesh, count, stateAttr, extraAttr = null, extraStride = 1) {
		mesh.count = count;
		mesh.visible = count > 0;
		if (count > 0) {
			markAttrUpload(mesh.instanceMatrix, count * 16);
			if (stateAttr) markAttrUpload(stateAttr, count * stateAttr.itemSize);
			if (extraAttr) markAttrUpload(extraAttr, count * extraStride);
		}
	}
	function createSharedInstancedGeo(baseGeo, extraAttrs) {
		const geo = new three.InstancedBufferGeometry();
		const baseIdx = baseGeo.getIndex();
		if (baseIdx) geo.setIndex(baseIdx);
		const sharedNames = Object.keys(baseGeo.attributes);
		for (let i = 0; i < sharedNames.length; i++) {
			const k = sharedNames[i];
			geo.setAttribute(k, baseGeo.attributes[k]);
		}
		geo._sharedAttrNames = sharedNames;
		for (const [k, attr] of Object.entries(extraAttrs)) {
			attr.setUsage(three.DynamicDrawUsage);
			geo.setAttribute(k, attr);
		}
		if (baseGeo.boundingSphere) geo.boundingSphere = baseGeo.boundingSphere.clone();
		return geo;
	}
	function disposeSharedInstancedGeo(geo) {
		geo.setIndex(null);
		if (geo._sharedAttrNames) {
			for (let i = 0; i < geo._sharedAttrNames.length; i++) geo.deleteAttribute(geo._sharedAttrNames[i]);
			geo._sharedAttrNames = null;
		}
		geo.dispose();
	}
	var OutwardMeshBuilder = class {
		constructor() {
			this.pos = [];
			this.norm = [];
			this.uv = [];
			this.bladeT = [];
			this.partId = [];
			this.indices = [];
		}
		_addVert(x, y, z, nx, ny, nz, u, v, bt, pid) {
			const idx = this.pos.length / 3;
			this.pos.push(x, y, z);
			this.norm.push(nx, ny, nz);
			this.uv.push(u, v);
			this.bladeT.push(bt);
			this.partId.push(pid);
			return idx;
		}
		addFacetedTriOutward(p0, p1, p2, u0, u1, u2, refCenter, partId, totalLen) {
			const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
			const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
			let nx = ay * bz - az * by;
			let ny = az * bx - ax * bz;
			let nz = ax * by - ay * bx;
			const len = Math.hypot(nx, ny, nz);
			if (len < 1e-8) return;
			nx /= len;
			ny /= len;
			nz /= len;
			const mx = (p0[0] + p1[0] + p2[0]) / 3 - refCenter[0];
			const my = (p0[1] + p1[1] + p2[1]) / 3 - refCenter[1];
			const mz = (p0[2] + p1[2] + p2[2]) / 3 - refCenter[2];
			let v1 = p1, v2 = p2, uu1 = u1, uu2 = u2;
			if (nx * mx + ny * my + nz * mz < 0) {
				nx = -nx;
				ny = -ny;
				nz = -nz;
				v1 = p2;
				v2 = p1;
				uu1 = u2;
				uu2 = u1;
			}
			const i0 = this._addVert(p0[0], p0[1], p0[2], nx, ny, nz, u0, clamp(p0[1] / totalLen, 0, 1), clamp(p0[1] / totalLen, 0, 1), partId);
			const i1 = this._addVert(v1[0], v1[1], v1[2], nx, ny, nz, uu1, clamp(v1[1] / totalLen, 0, 1), clamp(v1[1] / totalLen, 0, 1), partId);
			const i2 = this._addVert(v2[0], v2[1], v2[2], nx, ny, nz, uu2, clamp(v2[1] / totalLen, 0, 1), clamp(v2[1] / totalLen, 0, 1), partId);
			this.indices.push(i0, i1, i2);
		}
		addFacetedLoft(rings, totalLen, partId = 1, partIdPerEdge = null, capBottom = false, capTop = false) {
			const nSeg = rings[0].length;
			for (let r = 0; r < rings.length - 1; r++) {
				const r0 = rings[r], r1 = rings[r + 1];
				let cx = 0, cy = 0, cz = 0;
				for (let i = 0; i < nSeg; i++) {
					cx += r0[i][0] + r1[i][0];
					cy += r0[i][1] + r1[i][1];
					cz += r0[i][2] + r1[i][2];
				}
				const center = [
					cx / (2 * nSeg),
					cy / (2 * nSeg),
					cz / (2 * nSeg)
				];
				for (let i = 0; i < nSeg; i++) {
					const j = (i + 1) % nSeg;
					const pid = partIdPerEdge ? partIdPerEdge[i] : partId;
					this.addFacetedTriOutward(r0[i], r0[j], r1[j], i / nSeg, j / nSeg, j / nSeg, center, pid, totalLen);
					this.addFacetedTriOutward(r0[i], r1[j], r1[i], i / nSeg, j / nSeg, i / nSeg, center, pid, totalLen);
				}
			}
			if (capBottom) {
				const r0 = rings[0];
				let cx = 0, cy = 0, cz = 0;
				for (let i = 0; i < nSeg; i++) {
					cx += r0[i][0];
					cy += r0[i][1];
					cz += r0[i][2];
				}
				const c = [
					cx / nSeg,
					cy / nSeg,
					cz / nSeg
				];
				const ref = [
					c[0],
					c[1] + .1,
					c[2]
				];
				for (let i = 0; i < nSeg; i++) this.addFacetedTriOutward(c, r0[i], r0[(i + 1) % nSeg], .5, .5, .5, ref, partId, totalLen);
			}
			if (capTop) {
				const rN = rings[rings.length - 1];
				let cx = 0, cy = 0, cz = 0;
				for (let i = 0; i < nSeg; i++) {
					cx += rN[i][0];
					cy += rN[i][1];
					cz += rN[i][2];
				}
				const c = [
					cx / nSeg,
					cy / nSeg,
					cz / nSeg
				];
				const ref = [
					c[0],
					c[1] - .1,
					c[2]
				];
				for (let i = 0; i < nSeg; i++) this.addFacetedTriOutward(c, rN[i], rN[(i + 1) % nSeg], .5, .5, .5, ref, partId, totalLen);
			}
		}
		addBeveledWing(stations, totalLen, partId = 1, capRoot = false) {
			const rings = stations.map((s) => [
				[
					s.cx,
					s.cy + s.hw,
					s.cz
				],
				[
					s.cx,
					s.cy + s.hw * .25,
					s.cz + s.ht
				],
				[
					s.cx,
					s.cy - s.hw,
					s.cz
				],
				[
					s.cx,
					s.cy + s.hw * .25,
					s.cz - s.ht
				]
			]);
			this.addFacetedLoft(rings, totalLen, partId, null, capRoot, true);
		}
		addFacetedGem(cx, cy, cz, rx, ry, rz, totalLen, partId, sides = 4) {
			const center = [
				cx,
				cy,
				cz
			];
			const top = [
				cx,
				cy + ry,
				cz
			];
			const bot = [
				cx,
				cy - ry,
				cz
			];
			const ring = [];
			for (let i = 0; i < sides; i++) {
				const a = i / sides * Math.PI * 2;
				ring.push([
					cx + Math.cos(a) * rx,
					cy,
					cz + Math.sin(a) * rz
				]);
			}
			for (let i = 0; i < sides; i++) {
				const j = (i + 1) % sides;
				this.addFacetedTriOutward(top, ring[i], ring[j], 0, 1, 1, center, partId, totalLen);
				this.addFacetedTriOutward(bot, ring[j], ring[i], 0, 1, 1, center, partId, totalLen);
			}
		}
		toGeometry(includeSwordAttrs = true) {
			const geo = new three.BufferGeometry();
			geo.setAttribute("position", new three.Float32BufferAttribute(this.pos, 3));
			geo.setAttribute("normal", new three.Float32BufferAttribute(this.norm, 3));
			if (includeSwordAttrs) {
				geo.setAttribute("uv", new three.Float32BufferAttribute(this.uv, 2));
				geo.setAttribute("aBladeT", new three.Float32BufferAttribute(this.bladeT, 1));
				geo.setAttribute("aPartId", new three.Float32BufferAttribute(this.partId, 1));
			}
			geo.setIndex(this.indices);
			geo.computeBoundingSphere();
			return geo;
		}
	};
	/**
	* Razor-Sleek Sculpted Xianxia Immortal Jian Geometry (Ultra-Clean Zero-Hidden-Cap Game Topology — ~174 tris vs 416!)
	* Local Y = 0.0 (needle tip) -> Y = 5.02 (tapered lotus-spire pommel tail). 100% Outward-Wound FrontSide.
	*/
	function buildXianxiaSwordGeometry() {
		const b = new OutwardMeshBuilder();
		const bladeLen = 3.74;
		const guardTop = 3.98;
		const gripTop = 4.68;
		const pommelTop = 5.02;
		const totalLen = pommelTop;
		const bladeProfile = [
			[
				0,
				.002,
				.002
			],
			[
				.2,
				.072,
				.02
			],
			[
				.72,
				.126,
				.035
			],
			[
				1,
				.158,
				.044
			]
		];
		const bladeU = [
			1,
			0,
			1,
			0
		];
		const bladeRings = bladeProfile.map(([t, w, z]) => {
			const y = t * bladeLen;
			return [
				[
					w,
					y,
					0
				],
				[
					0,
					y,
					z
				],
				[
					-w,
					y,
					0
				],
				[
					0,
					y,
					-z
				]
			];
		});
		for (let r = 0; r < bladeRings.length - 1; r++) {
			const r0 = bladeRings[r], r1 = bladeRings[r + 1];
			const center = [
				0,
				(r0[0][1] + r1[0][1]) * .5,
				0
			];
			for (let i = 0; i < 4; i++) {
				const j = (i + 1) % 4;
				b.addFacetedTriOutward(r0[i], r0[j], r1[j], bladeU[i], bladeU[j], bladeU[j], center, 0, totalLen);
				b.addFacetedTriOutward(r0[i], r1[j], r1[i], bladeU[i], bladeU[j], bladeU[i], center, 0, totalLen);
			}
		}
		const ricassoRings = [
			[
				bladeLen * .82,
				.056,
				.046
			],
			[
				3.72,
				.186,
				.062
			],
			[
				guardTop,
				.106,
				.048
			],
			[
				4.08,
				.068,
				.04
			]
		].map(([y, w, z]) => [
			[
				w,
				y,
				0
			],
			[
				w * .5,
				y,
				z * .92
			],
			[
				-w * .5,
				y,
				z * .92
			],
			[
				-w,
				y,
				0
			],
			[
				-w * .5,
				y,
				-z * .92
			],
			[
				w * .5,
				y,
				-z * .92
			]
		]);
		b.addFacetedLoft(ricassoRings, totalLen, 1, [
			1,
			2,
			1,
			1,
			2,
			1
		], true, true);
		for (const dir of [-1, 1]) {
			b.addBeveledWing([
				{
					cx: dir * .13,
					cy: 3.7800000000000002,
					cz: 0,
					hw: .096,
					ht: .046
				},
				{
					cx: dir * .36,
					cy: 3.73,
					cz: 0,
					hw: .064,
					ht: .032
				},
				{
					cx: dir * .62,
					cy: 3.92,
					cz: 0,
					hw: .012,
					ht: .006
				}
			], totalLen, 1, false);
			b.addBeveledWing([
				{
					cx: dir * .14,
					cy: 3.66,
					cz: 0,
					hw: .052,
					ht: .034
				},
				{
					cx: dir * .22,
					cy: 3.5,
					cz: 0,
					hw: .03,
					ht: .02
				},
				{
					cx: dir * .18,
					cy: 3.38,
					cz: 0,
					hw: .01,
					ht: .008
				}
			], totalLen, 2, false);
		}
		const gemY = 3.7600000000000002;
		b.addFacetedGem(0, gemY, .062, .048, .1, .028, totalLen, 3, 4);
		b.addFacetedGem(0, gemY, -.062, .048, .1, .028, totalLen, 3, 4);
		const gripRings = [[
			4.06,
			.06,
			.038
		], [
			gripTop,
			.066,
			.042
		]].map(([y, w, z]) => [
			[
				w,
				y,
				0
			],
			[
				0,
				y,
				z
			],
			[
				-w,
				y,
				0
			],
			[
				0,
				y,
				-z
			]
		]);
		b.addFacetedLoft(gripRings, totalLen, 4, null, false, false);
		const pommelRings = [
			[
				4.67,
				.07,
				.046
			],
			[
				4.79,
				.096,
				.064
			],
			[
				pommelTop,
				.008,
				.008
			]
		].map(([y, w, z]) => [
			[
				w,
				y,
				0
			],
			[
				w * .5,
				y,
				z * .92
			],
			[
				-w * .5,
				y,
				z * .92
			],
			[
				-w,
				y,
				0
			],
			[
				-w * .5,
				y,
				-z * .92
			],
			[
				w * .5,
				y,
				-z * .92
			]
		]);
		b.addFacetedLoft(pommelRings, totalLen, 1, [
			1,
			2,
			1,
			1,
			2,
			1
		], true, true);
		return b.toGeometry(true);
	}
	function buildShatteredRockShardGeometry() {
		const b = new OutwardMeshBuilder();
		b.addFacetedLoft([
			[
				[
					.24,
					-.32,
					.14
				],
				[
					-.16,
					-.34,
					.24
				],
				[
					-.26,
					-.3,
					-.12
				],
				[
					.12,
					-.32,
					-.24
				]
			],
			[
				[
					.48,
					.08,
					.22
				],
				[
					-.18,
					.14,
					.44
				],
				[
					-.46,
					.04,
					-.2
				],
				[
					.24,
					.1,
					-.42
				]
			],
			[
				[
					.09,
					.64,
					.06
				],
				[
					-.07,
					.68,
					.09
				],
				[
					-.09,
					.6,
					-.05
				],
				[
					.06,
					.64,
					-.07
				]
			]
		], 1.05, 0, null, true, true);
		return b.toGeometry(false);
	}
	function buildOctagonDiscGeometry() {
		const pos = [
			0,
			0,
			0
		];
		const uv = [.5, .5];
		const idx = [];
		const R8 = .5 / Math.cos(Math.PI / 8);
		for (let i = 0; i < 8; i++) {
			const a = (i + .5) * (Math.PI / 4);
			const px = Math.cos(a) * R8;
			const py = Math.sin(a) * R8;
			pos.push(px, py, 0);
			uv.push(px + .5, py + .5);
		}
		for (let i = 0; i < 8; i++) idx.push(0, i + 1, (i + 1) % 8 + 1);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildShockCrown3DGeometry() {
		const pos = [];
		const uv = [];
		const idx = [];
		let vOff = 0;
		const segs = 24;
		const ySteps = 4;
		for (const sh of [
			{
				r0: .34,
				r1: 1.84,
				hBase: 1.12,
				flareExp: .56,
				spikeFreq1: 9,
				spikeFreq2: 19,
				phase: 0
			},
			{
				r0: .2,
				r1: 1.2,
				hBase: 2.55,
				flareExp: .72,
				spikeFreq1: 7,
				spikeFreq2: 15,
				phase: 1.3
			},
			{
				r0: .1,
				r1: .54,
				hBase: 3.35,
				flareExp: .85,
				spikeFreq1: 5,
				spikeFreq2: 11,
				phase: 2.4
			}
		]) {
			for (let yi = 0; yi <= ySteps; yi++) {
				const vt = yi / ySteps;
				const rBase = lerp(sh.r0, sh.r1, Math.pow(vt, sh.flareExp));
				for (let ai = 0; ai <= segs; ai++) {
					const ut = ai / segs;
					const ang = ut * Math.PI * 2;
					const j1 = Math.pow(.5 + .5 * Math.sin(ang * sh.spikeFreq1 + sh.phase), 1.75);
					const j2 = .5 + .5 * Math.cos(ang * sh.spikeFreq2 - sh.phase * 1.9);
					const heightMod = .36 + .88 * (j1 * .7 + j2 * .3);
					const rJitter = rBase * (.86 + .28 * j2 * vt);
					const y = Math.pow(vt, .82) * sh.hBase * lerp(1, heightMod, vt);
					pos.push(Math.cos(ang) * rJitter, y, Math.sin(ang) * rJitter);
					uv.push(ut, vt);
				}
			}
			const stride = 25;
			for (let yi = 0; yi < ySteps; yi++) for (let ai = 0; ai < segs; ai++) {
				const a = vOff + yi * stride + ai;
				idx.push(a, a + 1, a + stride + 1, a, a + stride + 1, a + stride);
			}
			vOff += 125;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildSlashArcGeometry() {
		const pos = [];
		const uv = [];
		const idx = [];
		const segs = 16;
		const arcSpan = Math.PI * .84;
		for (let i = 0; i <= segs; i++) {
			const t = i / segs;
			const ang = t * arcSpan;
			const rIn = .54 + (1 - Math.sin(Math.pow(t, .66) * Math.PI)) * .42;
			const rOut = 1;
			const lift = Math.sin(t * Math.PI) * .32;
			const ca = Math.cos(ang), sa = Math.sin(ang);
			pos.push(ca * rIn, lift * .28, sa * rIn);
			uv.push(t, 0);
			pos.push(ca * rOut, lift, sa * rOut);
			uv.push(t, 1);
		}
		for (let i = 0; i < segs; i++) {
			const a = i * 2;
			idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildVolumetricLightningGeometry() {
		const pos = [];
		const uv = [];
		const idx = [];
		let vOff = 0;
		const rng = createMulberry32(77319);
		function addJaggedRibbon(pts, halfWidth) {
			for (const ax of [[
				0,
				1,
				0
			], [
				0,
				0,
				1
			]]) {
				for (let i = 0; i < pts.length; i++) {
					const t = i / (pts.length - 1);
					const w = halfWidth * (.2 + .8 * Math.sin(t * Math.PI));
					const p = pts[i];
					pos.push(p[0] - ax[0] * w, p[1] - ax[1] * w, p[2] - ax[2] * w);
					uv.push(t, 0);
					pos.push(p[0] + ax[0] * w, p[1] + ax[1] * w, p[2] + ax[2] * w);
					uv.push(t, 1);
				}
				for (let i = 0; i < pts.length - 1; i++) {
					const a = vOff + i * 2;
					idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
				}
				vOff += pts.length * 2;
			}
		}
		const segs = 24;
		const mainPts = [];
		let curY = 0, curZ = 0;
		for (let i = 0; i <= segs; i++) {
			const t = i / segs;
			const env = Math.sin(t * Math.PI);
			const coarse = Math.sin(t * 9.5) * .14 * env;
			curY = curY * .58 + (rng() - .5) * .18 * env;
			curZ = curZ * .58 + (rng() - .5) * .16 * env;
			mainPts.push([
				(t - .5) * 2,
				(curY + coarse) * env,
				curZ * env
			]);
		}
		addJaggedRibbon(mainPts, .025);
		for (const nodeIdx of [
			6,
			12,
			18
		]) {
			const start = mainPts[nodeIdx];
			const dirY = (nodeIdx % 4 === 0 ? -1 : 1) * (.48 + rng() * .35);
			const dirZ = (rng() - .5) * .52;
			const bPts = [start];
			let bx = start[0], by = start[1], bz = start[2];
			for (let s = 1; s <= 7; s++) {
				bx += .085 + rng() * .04;
				by += dirY * .082 + (rng() - .5) * .06;
				bz += dirZ * .082 + (rng() - .5) * .06;
				bPts.push([
					bx,
					by,
					bz
				]);
			}
			addJaggedRibbon(bPts, .014);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildPressureVeilGeometry() {
		const pos = [];
		const norm = [];
		const uv = [];
		const idx = [];
		let vOff = 0;
		const shells = [{
			rBot: 6.5,
			rTop: 12.5
		}, {
			rBot: 11.5,
			rTop: 18.8
		}];
		const segs = 24;
		const ySegs = 2;
		for (const sh of shells) {
			for (let yi = 0; yi <= ySegs; yi++) {
				const vt = yi / ySegs;
				const r = lerp(sh.rBot, sh.rTop, Math.pow(vt, 1.15));
				for (let ai = 0; ai <= segs; ai++) {
					const ut = ai / segs;
					const ang = ut * Math.PI * 2;
					const ca = Math.cos(ang), sa = Math.sin(ang);
					pos.push(ca * r, vt, sa * r);
					norm.push(ca, 0, sa);
					uv.push(ut, vt);
				}
			}
			const stride = 25;
			for (let yi = 0; yi < ySegs; yi++) for (let ai = 0; ai < segs; ai++) {
				const a = vOff + yi * stride + ai;
				idx.push(a, a + 1, a + stride + 1, a, a + stride + 1, a + stride);
			}
			vOff += 75;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(norm, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildCrossedQuadGeometry(width, height, yBottom = 0, planes = 2) {
		const pos = [];
		const uv = [];
		const idx = [];
		let vOff = 0;
		for (let p = 0; p < planes; p++) {
			const a = p / planes * Math.PI;
			const c = Math.cos(a) * (width * .5);
			const s = Math.sin(a) * (width * .5);
			pos.push(-c, yBottom, -s, c, yBottom, s, c, yBottom + height, s, -c, yBottom + height, -s);
			uv.push(0, 0, 1, 0, 1, 1, 0, 1);
			idx.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
			vOff += 4;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildSkyArrayDepthRingsGeometry() {
		const pos = [];
		const uv = [];
		const idx = [];
		let vOff = 0;
		function addRingRibbon(rInner, rOuter, yOffset, segs, tierTag) {
			for (let i = 0; i <= segs; i++) {
				const t = i / segs;
				const a = t * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				pos.push(ca * rInner, yOffset, sa * rInner);
				uv.push(t, tierTag);
				pos.push(ca * rOuter, yOffset, sa * rOuter);
				uv.push(t, tierTag + .48);
			}
			for (let i = 0; i < segs; i++) {
				const a = vOff + i * 2;
				idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
			}
			vOff += (segs + 1) * 2;
		}
		addRingRibbon(.976, .992, .96, 56, 0);
		addRingRibbon(.844, .858, .96, 56, 0);
		addRingRibbon(.764, .782, -.78, 56, 0);
		addRingRibbon(.448, .466, -1.55, 44, 0);
		for (let f = 0; f < 12; f++) {
			const a = f / 12 * Math.PI * 2;
			const ca = Math.cos(a), sa = Math.sin(a);
			const tx = -sa * .0085, tz = ca * .0085;
			const rad = f % 2 === 0 ? .85 : .458;
			const y0 = f % 2 === 0 ? -.75 : -1.55;
			const y1 = f % 2 === 0 ? .96 : .1;
			const rx = ca * rad, rz = sa * rad;
			pos.push(rx - tx, y0, rz - tz, rx + tx, y0, rz + tz, rx + tx, y1, rz + tz, rx - tx, y1, rz - tz);
			uv.push(f / 12, .52, f / 12, .52, f / 12, .96, f / 12, .96);
			idx.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
			vOff += 4;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildStormVortexCanopyGeometry() {
		const pos = [];
		const uv = [];
		const idx = [];
		let vOff = 0;
		const tiers = [{
			rMax: 2.5,
			yCenter: 1.15,
			yRim: -3.2
		}, {
			rMax: 1.98,
			yCenter: -.25,
			yRim: -4.1
		}];
		const rSteps = 6;
		const aSteps = 36;
		for (const tier of tiers) {
			for (let ri = 0; ri <= rSteps; ri++) {
				const rt = ri / rSteps;
				const r = lerp(.1, tier.rMax, rt);
				const domeY = lerp(tier.yCenter, tier.yRim, Math.pow(rt, 1.45));
				for (let ai = 0; ai <= aSteps; ai++) {
					const ang = ai / aSteps * Math.PI * 2;
					const lx = Math.cos(ang) * r;
					const lz = Math.sin(ang) * r;
					const waveY = Math.sin(ang * 3 + rt * 4.2) * .28 * rt;
					pos.push(lx, domeY + waveY, lz);
					uv.push(lx / tier.rMax, lz / tier.rMax);
				}
			}
			const stride = 37;
			for (let ri = 0; ri < rSteps; ri++) for (let ai = 0; ai < aSteps; ai++) {
				const a = vOff + ri * stride + ai;
				idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
			}
			vOff += 259;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function buildSeamlessCloudSeaGeometry() {
		const pos = [];
		const norm = [];
		const uv = [];
		const meta = [];
		const idx = [];
		let vOff = 0;
		const strata = [{
			rIn: .78,
			rOut: 3.4,
			yIn: .22,
			yOut: 2.7,
			wave: .4,
			upper: 0
		}, {
			rIn: .68,
			rOut: 2.55,
			yIn: -1.1,
			yOut: -4.4,
			wave: .32,
			upper: 1
		}];
		const rSteps = 5;
		const aSteps = 36;
		for (const st of strata) {
			for (let ri = 0; ri <= rSteps; ri++) {
				const rt = ri / rSteps;
				const r = lerp(st.rIn, st.rOut, rt);
				const baseY = lerp(st.yIn, st.yOut, Math.pow(rt, 1.3));
				for (let ai = 0; ai <= aSteps; ai++) {
					const ang = ai / aSteps * Math.PI * 2;
					const ca = Math.cos(ang), sa = Math.sin(ang);
					const lx = ca * r;
					const lz = sa * r;
					const undul = (Math.sin(ang * 3 + rt * 4) * .6 + Math.cos(ang * 5 - rt * 3) * .4) * st.wave * Math.sin(rt * Math.PI);
					pos.push(lx, baseY + undul, lz);
					if (st.upper > .5) norm.push(-ca * .2, -.98, -sa * .2);
					else norm.push(ca * .14, .99, sa * .14);
					uv.push(lx / st.rOut, lz / st.rOut);
					meta.push(rt, st.upper);
				}
			}
			const stride = 37;
			for (let ri = 0; ri < rSteps; ri++) for (let ai = 0; ai < aSteps; ai++) {
				const a = vOff + ri * stride + ai;
				idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
			}
			vOff += 222;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(norm, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
		geo.setAttribute("aCloudMeta", new three.Float32BufferAttribute(meta, 2));
		geo.setIndex(idx);
		geo.computeBoundingSphere();
		return geo;
	}
	function createCanvasOrFallback(w, h) {
		if (typeof document !== "undefined" && typeof document.createElement === "function") {
			const c = document.createElement("canvas");
			c.width = w;
			c.height = h;
			return c;
		}
		return null;
	}
	function makeTextureFromCanvas(canvas, repeat = false) {
		if (!canvas) {
			const data = new Uint8Array([
				255,
				255,
				255,
				255
			]);
			const fallback = new three.DataTexture(data, 1, 1, three.RGBAFormat);
			fallback.needsUpdate = true;
			return fallback;
		}
		const tex = new three.CanvasTexture(canvas);
		tex.wrapS = repeat ? three.RepeatWrapping : three.ClampToEdgeWrapping;
		tex.wrapT = repeat ? three.RepeatWrapping : three.ClampToEdgeWrapping;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.generateMipmaps = true;
		tex.anisotropy = 4;
		tex.needsUpdate = true;
		return tex;
	}
	function drawXianxiaGlyph(ctx, x, y, size, index) {
		ctx.save();
		ctx.translate(x, y);
		const s = size * .45;
		ctx.beginPath();
		const mode = index % 6;
		if (mode === 0) {
			ctx.moveTo(-s, -s);
			ctx.lineTo(s, -s);
			ctx.moveTo(0, -s);
			ctx.lineTo(0, s);
			ctx.moveTo(-s * .75, 0);
			ctx.lineTo(s * .75, 0);
			ctx.moveTo(-s * .85, s);
			ctx.lineTo(s * .85, s);
		} else if (mode === 1) {
			ctx.moveTo(0, -s);
			ctx.lineTo(s * .8, 0);
			ctx.lineTo(0, s);
			ctx.lineTo(-s * .8, 0);
			ctx.closePath();
			ctx.moveTo(0, -s * .55);
			ctx.lineTo(0, s * .55);
		} else if (mode === 2) {
			ctx.moveTo(-s * .7, -s);
			ctx.lineTo(-s * .7, s);
			ctx.moveTo(s * .7, -s);
			ctx.lineTo(s * .7, s);
			ctx.moveTo(-s * .7, -s * .35);
			ctx.lineTo(s * .7, -s * .35);
			ctx.moveTo(-s * .7, s * .35);
			ctx.lineTo(s * .7, s * .35);
		} else if (mode === 3) {
			ctx.moveTo(0, -s);
			ctx.lineTo(-s * .85, s * .85);
			ctx.moveTo(0, -s);
			ctx.lineTo(s * .85, s * .85);
			ctx.moveTo(-s * .55, s * .15);
			ctx.lineTo(s * .55, s * .15);
			ctx.moveTo(0, -s * .35);
			ctx.lineTo(0, s);
		} else if (mode === 4) {
			ctx.arc(0, 0, s * .68, 0, Math.PI * 2);
			ctx.moveTo(-s, 0);
			ctx.lineTo(s, 0);
			ctx.moveTo(0, -s);
			ctx.lineTo(0, s);
		} else {
			ctx.moveTo(-s * .85, -s * .75);
			ctx.lineTo(s * .85, -s * .75);
			ctx.moveTo(-s * .55, 0);
			ctx.lineTo(s * .55, 0);
			ctx.moveTo(-s * .85, s * .75);
			ctx.lineTo(s * .85, s * .75);
			ctx.moveTo(-s * .3, -s * .75);
			ctx.lineTo(-s * .3, s * .75);
			ctx.moveTo(s * .3, -s * .75);
			ctx.lineTo(s * .3, s * .75);
		}
		ctx.stroke();
		ctx.restore();
	}
	function bakeSkyMagicArrayTexture() {
		const N = 1024;
		const c = createCanvasOrFallback(N, N);
		if (!c) return makeTextureFromCanvas(null);
		const ctx = c.getContext("2d");
		if (!ctx) return makeTextureFromCanvas(null);
		const cx = N * .5, cy = N * .5;
		ctx.clearRect(0, 0, N, N);
		const coreGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 118);
		coreGrad.addColorStop(0, "rgba(255,255,255,0.28)");
		coreGrad.addColorStop(.5, "rgba(130,230,255,0.10)");
		coreGrad.addColorStop(1, "rgba(0,0,0,0.00)");
		ctx.fillStyle = coreGrad;
		ctx.fillRect(0, 0, N, N);
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		const drawGlowStroke = (drawFn, coreW, haloW, coreAlpha = 1, haloAlpha = .28) => {
			ctx.save();
			ctx.strokeStyle = `rgba(95, 215, 255, ${haloAlpha})`;
			ctx.lineWidth = haloW;
			ctx.beginPath();
			drawFn();
			ctx.stroke();
			ctx.strokeStyle = `rgba(255, 255, 255, ${coreAlpha})`;
			ctx.lineWidth = coreW;
			ctx.beginPath();
			drawFn();
			ctx.stroke();
			ctx.restore();
		};
		const ringRadii = [
			492,
			476,
			422,
			410,
			356,
			268,
			256,
			140,
			92
		];
		const ringWidths = [
			5.8,
			2.6,
			5,
			2.2,
			2,
			4,
			2,
			3.4,
			2.6
		];
		for (let i = 0; i < ringRadii.length; i++) drawGlowStroke(() => ctx.arc(cx, cy, ringRadii[i], 0, Math.PI * 2), ringWidths[i], ringWidths[i] * 2.4, .96, .26);
		drawGlowStroke(() => {
			const petals = 48;
			for (let i = 0; i < petals; i++) {
				const a0 = i / petals * Math.PI * 2;
				const aMid = (i + .5) / petals * Math.PI * 2;
				const a1 = (i + 1) / petals * Math.PI * 2;
				ctx.moveTo(cx + Math.cos(a0) * 476, cy + Math.sin(a0) * 476);
				ctx.quadraticCurveTo(cx + Math.cos(aMid) * 498, cy + Math.sin(aMid) * 498, cx + Math.cos(a1) * 476, cy + Math.sin(a1) * 476);
			}
		}, 2.2, 5.2, .9, .22);
		ctx.save();
		for (let pass = 0; pass < 2; pass++) {
			ctx.strokeStyle = pass === 0 ? "rgba(70, 205, 255, 0.36)" : "rgba(235, 252, 255, 0.96)";
			ctx.lineWidth = pass === 0 ? 6.4 : 2.8;
			for (let i = 0; i < 32; i++) {
				const a = i / 32 * Math.PI * 2;
				ctx.save();
				ctx.translate(cx + Math.cos(a) * 449, cy + Math.sin(a) * 449);
				ctx.rotate(a + Math.PI * .5);
				drawXianxiaGlyph(ctx, 0, 0, 24, i);
				ctx.restore();
			}
		}
		ctx.restore();
		const drawPolygon = (radius, sides, rotOffset) => {
			for (let i = 0; i < sides; i++) {
				const a = rotOffset + i / sides * Math.PI * 2;
				const px = cx + Math.cos(a) * radius;
				const py = cy + Math.sin(a) * radius;
				if (i === 0) ctx.moveTo(px, py);
				else ctx.lineTo(px, py);
			}
			ctx.closePath();
		};
		drawGlowStroke(() => {
			drawPolygon(408, 3, -Math.PI * .5);
			drawPolygon(408, 3, Math.PI * .5);
		}, 6, 14.8, 1, .34);
		drawGlowStroke(() => {
			drawPolygon(382, 3, -Math.PI * .5);
			drawPolygon(382, 3, Math.PI * .5);
		}, 2.6, 7, .82, .22);
		drawGlowStroke(() => {
			drawPolygon(408, 6, 0);
			drawPolygon(408, 6, Math.PI / 6);
		}, 2.2, 6, .6, .16);
		const trigrams = [
			[
				1,
				1,
				1
			],
			[
				0,
				0,
				0
			],
			[
				0,
				1,
				0
			],
			[
				1,
				0,
				1
			],
			[
				0,
				0,
				1
			],
			[
				1,
				1,
				0
			],
			[
				1,
				0,
				0
			],
			[
				0,
				1,
				1
			]
		];
		drawGlowStroke(() => {
			for (let i = 0; i < 8; i++) {
				const a = i / 8 * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				const tx = -sa, ty = ca;
				for (let bar = 0; bar < 3; bar++) {
					const rr = 304 + bar * 15;
					const bx = cx + ca * rr;
					const by = cy + sa * rr;
					const halfLen = 28;
					if (trigrams[i][bar] === 1) {
						ctx.moveTo(bx - tx * halfLen, by - ty * halfLen);
						ctx.lineTo(bx + tx * halfLen, by + ty * halfLen);
					} else {
						ctx.moveTo(bx - tx * halfLen, by - ty * halfLen);
						ctx.lineTo(bx - tx * 6, by - ty * 6);
						ctx.moveTo(bx + tx * 6, by + ty * 6);
						ctx.lineTo(bx + tx * halfLen, by + ty * halfLen);
					}
				}
			}
		}, 4.4, 10.5, .95, .26);
		drawGlowStroke(() => {
			for (let i = 0; i < 16; i++) {
				const a = i / 16 * Math.PI * 2;
				ctx.moveTo(cx + Math.cos(a) * 140, cy + Math.sin(a) * 140);
				ctx.lineTo(cx + Math.cos(a) * 256, cy + Math.sin(a) * 256);
			}
		}, 2.2, 6, .72, .18);
		for (let i = 0; i < 6; i++) {
			const a = -Math.PI * .5 + i / 6 * Math.PI * 2;
			const vx = cx + Math.cos(a) * 408;
			const vy = cy + Math.sin(a) * 408;
			const ng = ctx.createRadialGradient(vx, vy, 2, vx, vy, 28);
			ng.addColorStop(0, "rgba(255,255,255,1.0)");
			ng.addColorStop(.32, "rgba(120,230,255,0.82)");
			ng.addColorStop(1, "rgba(50,175,255,0.0)");
			ctx.fillStyle = ng;
			ctx.beginPath();
			ctx.arc(vx, vy, 28, 0, Math.PI * 2);
			ctx.fill();
		}
		drawGlowStroke(() => {
			for (let i = 0; i < 8; i++) {
				const a0 = i / 8 * Math.PI * 2;
				const aTip = (i + .5) / 8 * Math.PI * 2;
				const a1 = (i + 1) / 8 * Math.PI * 2;
				ctx.moveTo(cx + Math.cos(a0) * 58, cy + Math.sin(a0) * 58);
				ctx.lineTo(cx + Math.cos(aTip) * 136, cy + Math.sin(aTip) * 136);
				ctx.lineTo(cx + Math.cos(a1) * 58, cy + Math.sin(a1) * 58);
				ctx.moveTo(cx + Math.cos(aTip) * 42, cy + Math.sin(aTip) * 42);
				ctx.lineTo(cx + Math.cos(aTip) * 136, cy + Math.sin(aTip) * 136);
			}
		}, 2.6, 6.8, .94, .24);
		return makeTextureFromCanvas(c, false);
	}
	function bakeInnerMandalaTexture() {
		const N = 512;
		const c = createCanvasOrFallback(N, N);
		if (!c) return makeTextureFromCanvas(null);
		const ctx = c.getContext("2d");
		if (!ctx) return makeTextureFromCanvas(null);
		const cx = N * .5, cy = N * .5;
		ctx.clearRect(0, 0, N, N);
		const strokePair = (fn, w) => {
			ctx.strokeStyle = "rgba(75,210,255,0.34)";
			ctx.lineWidth = w * 2.4;
			ctx.beginPath();
			fn();
			ctx.stroke();
			ctx.strokeStyle = "rgba(255,255,255,0.94)";
			ctx.lineWidth = w;
			ctx.beginPath();
			fn();
			ctx.stroke();
		};
		strokePair(() => ctx.arc(cx, cy, 238, 0, Math.PI * 2), 4);
		strokePair(() => ctx.arc(cx, cy, 214, 0, Math.PI * 2), 2.2);
		strokePair(() => ctx.arc(cx, cy, 148, 0, Math.PI * 2), 3);
		strokePair(() => ctx.arc(cx, cy, 86, 0, Math.PI * 2), 2.2);
		strokePair(() => {
			for (let k = 0; k < 3; k++) {
				const off = k * (Math.PI / 6);
				for (let i = 0; i < 4; i++) {
					const a = off + i / 4 * Math.PI * 2;
					const px = cx + Math.cos(a) * 212;
					const py = cy + Math.sin(a) * 212;
					if (i === 0) ctx.moveTo(px, py);
					else ctx.lineTo(px, py);
				}
				ctx.closePath();
			}
		}, 3);
		strokePair(() => {
			for (let i = 0; i < 24; i++) {
				const a = i / 24 * Math.PI * 2;
				const r0 = i % 2 === 0 ? 148 : 214;
				ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
				ctx.lineTo(cx + Math.cos(a) * 238, cy + Math.sin(a) * 238);
			}
		}, 2);
		return makeTextureFromCanvas(c, false);
	}
	function bakeGeologicalCrackAtlas() {
		const N = 1024;
		const HALF = 512;
		const c = createCanvasOrFallback(N, N);
		if (!c) return makeTextureFromCanvas(null);
		const ctx = c.getContext("2d");
		if (!ctx) return makeTextureFromCanvas(null);
		ctx.clearRect(0, 0, N, N);
		const seeds = [
			44209,
			81923,
			15731,
			63409
		];
		function fillTaperedFissure(pts, startW, endW, fillStyle, oxShift = 0, oyShift = 0, rngFn = null) {
			if (pts.length < 2) return;
			const left = [];
			const right = [];
			const n = pts.length;
			for (let i = 0; i < n; i++) {
				const t = i / (n - 1);
				const pPrev = pts[Math.max(0, i - 1)];
				const pNext = pts[Math.min(n - 1, i + 1)];
				const dx = pNext[0] - pPrev[0];
				const dy = pNext[1] - pPrev[1];
				const len = Math.hypot(dx, dy) || 1;
				const nx = -dy / len;
				const ny = dx / len;
				const taper = Math.pow(1 - t, 1.38);
				const tooth = rngFn ? .68 + rngFn() * .64 : 1;
				const hw = (endW + (startW - endW) * taper) * .5 * (i === n - 1 ? 0 : tooth);
				left.push([pts[i][0] + oxShift + nx * hw, pts[i][1] + oyShift + ny * hw]);
				right.push([pts[i][0] + oxShift - nx * hw, pts[i][1] + oyShift - ny * hw]);
			}
			ctx.fillStyle = fillStyle;
			ctx.beginPath();
			ctx.moveTo(left[0][0], left[0][1]);
			for (let i = 1; i < n; i++) ctx.lineTo(left[i][0], left[i][1]);
			for (let i = n - 2; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
			ctx.closePath();
			ctx.fill();
		}
		for (let vIdx = 0; vIdx < 4; vIdx++) {
			const ox = vIdx % 2 * HALF;
			const oy = Math.floor(vIdx / 2) * HALF;
			const cx = ox + HALF * .5;
			const cy = oy + HALF * .5;
			const rng = createMulberry32(seeds[vIdx]);
			ctx.save();
			ctx.beginPath();
			ctx.rect(ox + 2, oy + 2, 508, 508);
			ctx.clip();
			const crater = ctx.createRadialGradient(cx, cy, 2, cx, cy, 170);
			crater.addColorStop(0, "rgba(255, 255, 65, 0.98)");
			crater.addColorStop(.11, "rgba(170, 255, 42, 0.94)");
			crater.addColorStop(.24, "rgba(32,  240, 24, 0.80)");
			crater.addColorStop(.48, "rgba(6,   170, 12, 0.44)");
			crater.addColorStop(.76, "rgba(2,   90,  4,  0.16)");
			crater.addColorStop(1, "rgba(0,   0,   0,  0.00)");
			ctx.fillStyle = crater;
			ctx.fillRect(ox, oy, HALF, HALF);
			const numMain = 8 + vIdx % 3;
			const mainAngles = [];
			const branches = [];
			for (let b = 0; b < numMain; b++) mainAngles.push(b / numMain * Math.PI * 2 + (rng() - .5) * .34);
			mainAngles.sort((a, b) => a - b);
			for (let b = 0; b < numMain; b++) {
				let ang = mainAngles[b];
				let x = cx, y = cy;
				const maxDist = 145 + rng() * 98;
				const pts = [[x, y]];
				for (let s = 1; s <= 18; s++) {
					ang += (rng() - .5) * .68;
					const stepLen = 10 + rng() * 14;
					x += Math.cos(ang) * stepLen;
					y += Math.sin(ang) * stepLen;
					if (Math.hypot(x - cx, y - cy) > maxDist) break;
					pts.push([x, y]);
				}
				branches.push(pts);
			}
			for (let b = 0; b < numMain; b++) {
				const pA = branches[b];
				const pB = branches[(b + 1) % numMain];
				for (const tr of [
					{
						k0: 1,
						k1: 3,
						shadeG: 235,
						litB: 165,
						op: .72
					},
					{
						k0: 3,
						k1: 6,
						shadeG: 215,
						litB: 130,
						op: .58
					},
					{
						k0: 6,
						k1: 9,
						shadeG: 185,
						litB: 90,
						op: .36
					}
				]) {
					if (pA.length <= tr.k1 || pB.length <= tr.k1) continue;
					const q0 = pA[tr.k0], q1 = pA[tr.k1], q2 = pB[tr.k1], q3 = pB[tr.k0];
					const midOutX = (q1[0] + q2[0]) * .5 + (rng() - .5) * 16;
					const midOutY = (q1[1] + q2[1]) * .5 + (rng() - .5) * 16;
					const midInX = (q0[0] + q3[0]) * .5 + (rng() - .5) * 9;
					const midInY = (q0[1] + q3[1]) * .5 + (rng() - .5) * 9;
					const pcx = (q0[0] + q1[0] + q2[0] + q3[0]) * .25;
					const pcy = (q0[1] + q1[1] + q2[1] + q3[1]) * .25;
					const poly = [
						q0,
						q1,
						[midOutX, midOutY],
						q2,
						q3,
						[midInX, midInY]
					].map((pt) => [lerp(pt[0], pcx, .14), lerp(pt[1], pcy, .14)]);
					const dirDot = ((pcx - cx) * -.7 + (pcy - cy) * -.7) / (Math.hypot(pcx - cx, pcy - cy) + 1);
					const bevelVal = Math.round(clamp(tr.litB * (.45 + .55 * (.5 + .5 * dirDot)), 22, 235));
					ctx.fillStyle = `rgba(6, ${tr.shadeG}, ${bevelVal}, ${tr.op.toFixed(2)})`;
					ctx.beginPath();
					ctx.moveTo(poly[0][0], poly[0][1]);
					for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
					ctx.closePath();
					ctx.fill();
					ctx.strokeStyle = `rgba(14, 155, ${Math.min(255, bevelVal + 75)}, ${(tr.op * .85).toFixed(2)})`;
					ctx.lineWidth = 1.4;
					ctx.beginPath();
					ctx.moveTo(poly[0][0], poly[0][1]);
					ctx.lineTo(poly[1][0], poly[1][1]);
					ctx.lineTo(poly[2][0], poly[2][1]);
					ctx.stroke();
				}
			}
			for (let b = 0; b < numMain; b++) {
				const pA = branches[b];
				const pB = branches[(b + 1) % numMain];
				for (const tierIdx of [
					2,
					4,
					6
				]) {
					if (rng() > .62 || pA.length <= tierIdx || pB.length <= tierIdx) continue;
					const s0 = pA[tierIdx];
					const s1 = pB[Math.min(pB.length - 1, tierIdx + (rng() > .5 ? 1 : 0))];
					const cPts = [
						s0,
						[lerp(s0[0], s1[0], .35) + (rng() - .5) * 13, lerp(s0[1], s1[1], .35) + (rng() - .5) * 13],
						[lerp(s0[0], s1[0], .68) + (rng() - .5) * 13, lerp(s0[1], s1[1], .68) + (rng() - .5) * 13],
						s1
					];
					const heat = clamp(1 - tierIdx * .13, .15, .92);
					fillTaperedFissure(cPts, 6.5 * heat + 1.6, 1.2, "rgba(8, 255, 0, 0.90)", 0, 0, rng);
					fillTaperedFissure(cPts, 2.2 * heat + .7, .4, "rgba(18, 120, 255, 0.82)", 1.9, 1.9, null);
					if (heat > .28) fillTaperedFissure(cPts, 2.6 * heat, .35, `rgba(${Math.round(235 * heat)}, 250, 50, ${(.88 * heat).toFixed(2)})`, 0, 0, null);
				}
			}
			for (let b = 0; b < numMain; b++) {
				const pts = branches[b];
				fillTaperedFissure(pts, 15.2, .9, "rgba(10, 255, 0, 0.96)", 0, 0, rng);
				fillTaperedFissure(pts, 3.4, .5, "rgba(16, 135, 255, 0.90)", 2.6, 2.6, null);
				const hotLen = Math.max(3, Math.floor(pts.length * .82));
				fillTaperedFissure(pts.slice(0, hotLen), 6, .4, "rgba(255, 255, 75, 0.96)", 0, 0, null);
				fillTaperedFissure(pts.slice(0, Math.max(2, Math.floor(pts.length * .45))), 3.2, .3, "rgba(255, 255, 160, 0.98)", 0, 0, null);
				for (let f = 1; f < pts.length - 1; f++) {
					const sp = pts[f];
					const baseAng = Math.atan2(pts[Math.min(pts.length - 1, f + 1)][1] - sp[1], pts[Math.min(pts.length - 1, f + 1)][0] - sp[0]);
					const numForks = f < 5 ? 2 : 1;
					for (let fk = 0; fk < numForks; fk++) {
						if (rng() > .78) continue;
						let fang = baseAng + (fk % 2 === 0 ? 1 : -1) * (rng() > .5 ? 1 : -1) * (.48 + rng() * .58);
						const fPts = [sp];
						let fx = sp[0], fy = sp[1];
						const steps = 4 + Math.floor(rng() * 5);
						for (let j = 0; j < steps; j++) {
							fang += (rng() - .5) * .72;
							fx += Math.cos(fang) * (8 + rng() * 12);
							fy += Math.sin(fang) * (8 + rng() * 12);
							if (Math.hypot(fx - cx, fy - cy) > 244) break;
							fPts.push([fx, fy]);
						}
						if (fPts.length > 2) {
							const pHeat = clamp(1 - f / pts.length * 1.15, 0, 1);
							fillTaperedFissure(fPts, 5.4 * (.45 + .55 * pHeat), .4, "rgba(8, 245, 0, 0.88)", 0, 0, rng);
							fillTaperedFissure(fPts, 1.6, .3, "rgba(18, 125, 248, 0.76)", 1.4, 1.4, null);
							if (pHeat > .16) fillTaperedFissure(fPts.slice(0, Math.max(2, Math.ceil(fPts.length * .7))), 2.1 * pHeat + .4, .25, `rgba(${Math.round(240 * pHeat)}, 248, 55, ${(.88 * pHeat).toFixed(2)})`, 0, 0, null);
						}
					}
				}
			}
			for (let m = 0; m < 28; m++) {
				let mang = m / 28 * Math.PI * 2 + (rng() - .5) * .18;
				let mx = cx, my = cy;
				const mPts = [[mx, my]];
				const mSteps = 3 + Math.floor(rng() * 4);
				for (let j = 0; j < mSteps; j++) {
					mang += (rng() - .5) * .55;
					mx += Math.cos(mang) * (8 + rng() * 13);
					my += Math.sin(mang) * (8 + rng() * 13);
					mPts.push([mx, my]);
				}
				fillTaperedFissure(mPts, 3.2, .25, "rgba(12, 240, 0, 0.86)", 0, 0, null);
				fillTaperedFissure(mPts, 1.2, .2, "rgba(22, 140, 255, 0.78)", 1.1, 1.1, null);
				fillTaperedFissure(mPts.slice(0, 3), 1.6, .2, "rgba(235, 252, 90, 0.88)", 0, 0, null);
			}
			ctx.restore();
		}
		return makeTextureFromCanvas(c, false);
	}
	function bakeSeamlessNoiseTexture() {
		const N = 128;
		const data = /* @__PURE__ */ new Uint8Array(65536);
		function hash2(ix, iy, period, seed) {
			const x = (ix % period + period) % period;
			const y = (iy % period + period) % period;
			let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
			h = Math.imul(h ^ h >>> 13, 1274126177);
			return ((h ^ h >>> 16) >>> 0) / 4294967295;
		}
		function sampleNoise(u, v, freq, seed) {
			const fx = u * freq, fy = v * freq;
			const x0 = Math.floor(fx), y0 = Math.floor(fy);
			const tx = fx - x0, ty = fy - y0;
			const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
			return lerp(lerp(hash2(x0, y0, freq, seed), hash2(x0 + 1, y0, freq, seed), sx), lerp(hash2(x0, y0 + 1, freq, seed), hash2(x0 + 1, y0 + 1, freq, seed), sx), sy);
		}
		for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
			const u = x / N, v = y / N;
			const n1 = sampleNoise(u, v, 4, 11) * .56 + sampleNoise(u, v, 8, 23) * .3 + sampleNoise(u, v, 16, 47) * .14;
			const n2 = sampleNoise(u, v, 6, 71) * .55 + sampleNoise(u, v, 12, 89) * .3 + sampleNoise(u, v, 24, 103) * .15;
			const n3 = sampleNoise(u, v, 12, 131) * .55 + sampleNoise(u, v, 24, 173) * .45;
			const o = (y * N + x) * 4;
			data[o] = Math.round(clamp(n1, 0, 1) * 255);
			data[o + 1] = Math.round(clamp(n2, 0, 1) * 255);
			data[o + 2] = Math.round(clamp(n3, 0, 1) * 255);
			data[o + 3] = 255;
		}
		const tex = new three.DataTexture(data, N, N, three.RGBAFormat);
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.minFilter = three.LinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.needsUpdate = true;
		return tex;
	}
	let SHARED_ASSETS = null;
	let sharedCachePinned = false;
	function disposeSharedAssetsNow() {
		if (!SHARED_ASSETS) return false;
		for (const k of Object.keys(SHARED_ASSETS)) if (k !== "refCount" && SHARED_ASSETS[k] && typeof SHARED_ASSETS[k].dispose === "function") SHARED_ASSETS[k].dispose();
		SHARED_ASSETS = null;
		return true;
	}
	function acquireSharedAssets() {
		if (!SHARED_ASSETS) SHARED_ASSETS = {
			refCount: 0,
			skyArrayTex: bakeSkyMagicArrayTexture(),
			innerMandalaTex: bakeInnerMandalaTexture(),
			tectonicCrackTex: bakeGeologicalCrackAtlas(),
			noiseTex: bakeSeamlessNoiseTexture(),
			rainSwordGeo: buildXianxiaSwordGeometry(),
			rockShardGeo: buildShatteredRockShardGeometry(),
			shockCrown3DGeo: buildShockCrown3DGeometry(),
			slashArcGeo: buildSlashArcGeometry(),
			lightningBoltGeo: buildVolumetricLightningGeometry(),
			pressureVeilGeo: buildPressureVeilGeometry(),
			skyDepthRingsGeo: buildSkyArrayDepthRingsGeometry(),
			stormVortexGeo: buildStormVortexCanopyGeometry(),
			cloudSeaGeo: buildSeamlessCloudSeaGeometry(),
			swordAuraGeo: buildCrossedQuadGeometry(.72, 3.88, -.05, 2),
			flightStreakGeo: buildCrossedQuadGeometry(.86, 1, 0, 2),
			impactFlashGeo: buildCrossedQuadGeometry(1, 1, -.5, 3),
			octDiscGeo: buildOctagonDiscGeometry(),
			sparkNeedleGeo: buildCrossedQuadGeometry(.11, 1, 0, 2),
			moteDiamondGeo: new three.PlaneGeometry(1, 1)
		};
		SHARED_ASSETS.refCount++;
		return SHARED_ASSETS;
	}
	/**
	* Optional Web-Game Loading Screen Prewarm:
	* Pre-bakes and pins all shared procedural atlases & geometries and compiles every shader program upfront
	* (Act 2 impact + Act 3 dissolve) so the player's very first in-combat cast executes cleanly.
	* Call `clearXianxiaSwordRainCache()` during scene teardown if you want to unpin and free the shared cache.
	*/
	function prewarmXianxiaSwordRainAssets(renderer = null, camera = null) {
		sharedCachePinned = true;
		const assets = acquireSharedAssets();
		let tmpEffect = null;
		let tmpScene = null;
		try {
			if (renderer && typeof renderer.compile === "function") {
				tmpScene = new three.Scene();
				const tmpCam = camera || new three.PerspectiveCamera(44, 16 / 9, .1, 560);
				tmpEffect = createXianxiaSwordRainEffect({ ...XIANXIA_SWORD_RAIN_DEFAULTS });
				tmpScene.add(tmpEffect.group);
				tmpEffect.setTime(3.4);
				renderer.compile(tmpScene, tmpCam);
				tmpEffect.setTime(7.45);
				renderer.compile(tmpScene, tmpCam);
			}
		} finally {
			if (tmpScene && tmpEffect) tmpScene.remove(tmpEffect.group);
			if (tmpEffect) tmpEffect.dispose();
			releaseSharedAssets();
		}
		return Boolean(assets);
	}
	function clearXianxiaSwordRainCache() {
		sharedCachePinned = false;
		if (!SHARED_ASSETS || SHARED_ASSETS.refCount > 0) return false;
		return disposeSharedAssetsNow();
	}
	function releaseSharedAssets() {
		if (!SHARED_ASSETS) return;
		SHARED_ASSETS.refCount = Math.max(0, SHARED_ASSETS.refCount - 1);
		if (SHARED_ASSETS.refCount <= 0 && !sharedCachePinned) disposeSharedAssetsNow();
	}
	const SWORD_VERT = `
attribute float aBladeT;
attribute float aPartId;
attribute vec4 aSwordState; // x: appear(0..1), y: dissolve(0..1 tail->tip), z: energyPulse(0..2), w: variantSeed
attribute float aGroundY;   // root-local ground elevation for this sword (-1e6 for aerial halo swords)

varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying float vLocalY;
varying float vGroundY;
varying vec2 vUv;
varying float vBladeT;
varying float vPartId;
varying vec4 vState;

void main() {
  vBladeT = aBladeT;
  vPartId = aPartId;
  vLocalPos = position;
  vUv = uv;
  vState = aSwordState;
  vGroundY = aGroundY;

  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vLocalY = lp.y;
  mat4 worldMat = modelMatrix * instanceMatrix;
  vec4 wp = modelMatrix * lp;
  vWorldNormal = normalize(mat3(worldMat) * normal + vec3(0.0, 1e-6, 0.0));
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SWORD_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorSteel;
uniform vec3 uColorDeep;
uniform vec3 uColorSpark;

varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying float vLocalY;
varying float vGroundY;
varying vec2 vUv;
varying float vBladeT;
varying float vPartId;
varying vec4 vState;

void main() {
  float appear = vState.x;
  float dissolve = vState.y;
  float energy = vState.z;
  float seed = vState.w;

  if (appear <= 0.002 || dissolve >= 0.998) discard;
  float clipY = vGroundY - 0.015;
  if (vLocalY < clipY) discard;

  // Skip both noise texture fetches completely during Act 2 when sword is fully materialized & not yet dissolving!
  float appearGlow = 0.0;
  float dissolveBurnOuter = 0.0;
  float dissolveBurnCore = 0.0;
  if (appear < 0.995 || dissolve > 0.001) {
    vec2 nUv1 = vec2((vLocalPos.x * 0.95 + vLocalPos.z * 0.95) + seed * 3.7, vBladeT * 1.55 - uTime * 0.55);
    vec2 nUv2 = vec2((vLocalPos.x * 1.85 - vLocalPos.z * 1.45) + 0.51,       vBladeT * 2.65 - uTime * 0.85);
    float nSmooth = texture2D(uNoiseTex, nUv1).r * 0.62 + texture2D(uNoiseTex, nUv2).g * 0.38;

    if (appear < 0.995) {
      float appearEdge = appear * 1.24 - 0.12;
      float appearMask = appearEdge + (nSmooth - 0.5) * 0.20 - vBladeT;
      if (appearMask < 0.0) discard;
      appearGlow = 1.0 - smoothstep(0.0, 0.08, appearMask);
    }

    if (dissolve > 0.001) {
      float cutLine = 1.15 - dissolve * 1.34;
      float dissolveDelta = cutLine + (nSmooth - 0.5) * 0.28 - vBladeT;
      if (dissolveDelta < 0.0) discard;
      dissolveBurnOuter = 1.0 - smoothstep(0.0, 0.11, dissolveDelta);
      dissolveBurnCore  = 1.0 - smoothstep(0.0, 0.036, dissolveDelta);
    }
  }

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L1 = normalize(vec3(0.55, 0.72, 0.42));
  vec3 L2 = normalize(vec3(-0.68, 0.25, -0.54));
  float ndl1 = max(dot(N, L1), 0.0);
  float ndl2 = max(dot(N, L2), 0.0);
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  float spec = pow(max(dot(N, H1), 0.0001), 38.0) + pow(max(dot(N, H2), 0.0001), 24.0) * 0.48;
  float fresnel = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.4);

  float qiFlow = 0.5 + 0.5 * sin(vBladeT * 18.0 + uTime * 6.0 + seed * 12.0);
  float tipFocus = 1.0 - smoothstep(0.0, 0.24, vBladeT);

  vec3 col = vec3(0.0);

  if (vPartId < 0.5) {
    float crossX = clamp(vUv.x, 0.0, 1.0);
    vec3 steelDark = mix(uColorDeep * 0.52, vec3(0.10, 0.18, 0.34), 0.42);
    vec3 steelMid  = mix(uColorDeep * 0.70, uColorSteel * 0.98, 0.74);
    vec3 steelLit  = mix(uColorSteel, uColorCore, 0.55);
    float bevelLight = smoothstep(0.08, 0.42, ndl1) * 0.65 + smoothstep(0.52, 0.82, ndl1) * 0.35;
    col = mix(steelDark, steelMid, bevelLight) + steelLit * (spec * 0.95 + ndl2 * 0.32);

    float spineGlow = exp(-crossX * crossX * 15.0) * (0.68 + 0.24 * qiFlow + 0.26 * tipFocus);
    float edgeKiss  = smoothstep(0.75, 1.0, crossX) * (0.60 + 0.30 * tipFocus);
    float eClamp = min(energy, 1.32);
    vec3 qiCol = mix(uColorPrimary, uColorAccent, 0.46 + 0.34 * spineGlow);
    col = mix(col, qiCol * (0.98 + 0.24 * eClamp) * uIntensity, clamp(spineGlow * 0.65 + edgeKiss * 0.52, 0.0, 0.86));
    col += uColorCore * (spineGlow * 0.38 + tipFocus * 0.30) * uIntensity;
    col += uColorPrimary * fresnel * 0.46;
  } else if (vPartId < 1.5) {
    vec3 trimShadow = mix(uColorDeep * 0.48, uColorSteel * 0.58, 0.52);
    vec3 trimLit    = mix(uColorSteel, uColorCore, 0.64);
    float shade = smoothstep(0.05, 0.82, ndl1 * 0.75 + ndl2 * 0.35 + 0.16);
    col = mix(trimShadow, trimLit, shade) + uColorCore * (spec * 0.90) + uColorAccent * (fresnel * 0.50);
  } else if (vPartId < 2.5) {
    vec3 chasedDark = mix(uColorDeep * 0.34, vec3(0.05, 0.09, 0.20), 0.52);
    vec3 chasedLit  = mix(uColorDeep * 0.82, uColorSteel * 0.62, 0.48);
    col = mix(chasedDark, chasedLit, smoothstep(0.10, 0.75, ndl1 + ndl2 * 0.4)) + uColorPrimary * (fresnel * 0.54 + spec * 0.45);
  } else if (vPartId < 3.5) {
    vec3 gemDeep = uColorDeep * 0.60;
    vec3 gemGlow = mix(uColorPrimary, uColorAccent, 0.55);
    col = mix(gemDeep, gemGlow, 0.40 + 0.60 * fresnel) * (1.04 + 0.28 * min(energy, 1.2)) * uIntensity;
    col += uColorCore * (spec * 0.96);
  } else {
    float wrapStripe = 0.5 + 0.5 * sin(vBladeT * 120.0);
    vec3 gripDark = mix(uColorDeep * 0.28, vec3(0.04, 0.06, 0.14), 0.50);
    vec3 gripLit  = mix(uColorDeep * 0.78, uColorSteel * 0.48, 0.40);
    col = mix(gripDark, gripLit, (0.34 + 0.66 * ndl1) * (0.74 + 0.26 * wrapStripe)) + uColorPrimary * fresnel * 0.30;
  }

  // Subtle glowing fractured-earth qi collar where planted sword enters the shattered ground (local units!)
  float gd = max(vLocalY - clipY, 0.0) / 0.24;
  float groundKiss = exp(-(gd * gd)) * (1.0 - smoothstep(0.45, 0.90, dissolve));
  col += mix(uColorPrimary, uColorAccent, 0.55) * (groundKiss * 0.45 * uIntensity);

  vec3 burnOuter = mix(uColorPrimary, uColorSpark, 0.52) * (1.16 * uIntensity);
  vec3 burnInner = mix(uColorSpark, uColorCore, 0.72) * (1.30 * uIntensity);
  col = mix(col, burnOuter, clamp(dissolveBurnOuter * 0.90 + appearGlow * 0.65, 0.0, 0.94));
  col = mix(col, burnInner, clamp(dissolveBurnCore * 0.94 + appearGlow * 0.44, 0.0, 0.94));

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;
	const SKY_ARRAY_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
	const SKY_ARRAY_FRAG = `
uniform sampler2D uMap;
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uRotSign;
uniform float uOpenProgress;
uniform float uWipeProgress;
uniform float uOpacity;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
varying vec2 vUv;

void main() {
  if (uOpacity <= 0.002 || uWipeProgress >= 0.998) discard;
  vec2 centered = vUv * 2.0 - 1.0;
  float r = length(centered);
  if (r > 1.0) discard;

  float ang = atan(centered.y, centered.x);
  // Single-fetch radial branch skips duplicate uMap sample on ~90% of sky array area!
  vec4 tex;
  if (r >= 0.56) {
    float rotOuter = uTime * 0.18 * uRotSign;
    float cO = cos(rotOuter), sO = sin(rotOuter);
    tex = texture2D(uMap, vec2(centered.x * cO - centered.y * sO, centered.x * sO + centered.y * cO) * 0.5 + 0.5);
  } else if (r <= 0.50) {
    float rotInner = -uTime * 0.28 * uRotSign;
    float cI = cos(rotInner), sI = sin(rotInner);
    tex = texture2D(uMap, vec2(centered.x * cI - centered.y * sI, centered.x * sI + centered.y * cI) * 0.5 + 0.5);
  } else {
    float rotOuter = uTime * 0.18 * uRotSign;
    float rotInner = -uTime * 0.28 * uRotSign;
    float cO = cos(rotOuter), sO = sin(rotOuter);
    float cI = cos(rotInner), sI = sin(rotInner);
    vec2 uvOuter = vec2(centered.x * cO - centered.y * sO, centered.x * sO + centered.y * cO) * 0.5 + 0.5;
    vec2 uvInner = vec2(centered.x * cI - centered.y * sI, centered.x * sI + centered.y * cI) * 0.5 + 0.5;
    tex = mix(texture2D(uMap, uvOuter), texture2D(uMap, uvInner), 1.0 - smoothstep(0.50, 0.56, r));
  }
  float patternAlpha = tex.a;
  if (patternAlpha <= 0.008) discard;

  float openMask = (uOpenProgress < 0.995) ? smoothstep(r - 0.14, r + 0.02, uOpenProgress * 1.16) : 1.0;
  float openRingGlow = (uOpenProgress < 0.995)
    ? (1.0 - smoothstep(0.0, 0.10, abs(r - uOpenProgress * 1.05))) * (1.0 - smoothstep(0.82, 1.0, uOpenProgress))
    : 0.0;

  // Skip 2 wipe noise fetches & swirl trig completely during Act 1 & Act 2 (82% of animation)!
  float wipeMask = 1.0;
  float wipeLineFlare = 0.0;
  if (uWipeProgress > 0.001) {
    float swA = r * 3.6 - uTime * 0.40;
    float cS = cos(swA), sS = sin(swA);
    vec2 rotP = vec2(centered.x * cS - centered.y * sS, centered.x * sS + centered.y * cS);
    float n1 = texture2D(uNoiseTex, rotP * 1.05 + vec2(0.5, 0.5)).r;
    float n2 = texture2D(uNoiseTex, centered * 2.1 - vec2(uTime * 0.07, -uTime * 0.05)).g;
    float fbm = n1 * 0.65 + n2 * 0.35;
    float spiralWave = 0.5 + 0.5 * sin(ang * 2.0 + r * 4.5 - uTime * 1.4);
    float eraseField = (1.0 - r) * 0.48 + fbm * 0.38 + spiralWave * 0.16;
    float wipeCut = uWipeProgress * 1.24 - 0.10;
    wipeMask = smoothstep(wipeCut - 0.14, wipeCut + 0.14, eraseField);
    wipeLineFlare = smoothstep(0.14, 0.0, abs(eraseField - wipeCut)) * (1.0 - smoothstep(0.85, 1.0, uWipeProgress));
  }

  float wave = 0.80 + 0.22 * sin(ang * 6.0 - uTime * 3.2 + r * 7.0);
  float coreBright = smoothstep(0.55, 0.96, tex.r * patternAlpha);

  vec3 col = mix(uColorPrimary, uColorAccent, 0.38 + 0.30 * sin(r * 9.0 - uTime * 2.0));
  col = mix(col, uColorCore, coreBright * 0.74);
  col *= wave * uIntensity * 1.02;
  float inkMask = smoothstep(0.05, 0.35, patternAlpha);
  col += uColorCore * (openRingGlow * 0.62 + wipeLineFlare * 0.72) * inkMask * uIntensity;

  float alpha = clamp(patternAlpha * (0.94 + wipeLineFlare * 0.20) * openMask * wipeMask * uOpacity, 0.0, 1.0);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;
	const SKY_DEPTH_RING_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uWipeProgress;
uniform float uOpacity;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
varying vec2 vUv;

void main() {
  if (uOpacity <= 0.002 || uWipeProgress >= 0.998) discard;
  float isVerticalVeil = step(0.5, vUv.y);
  float vLocal = clamp(fract(vUv.y * 2.0) / 0.96, 0.0, 1.0);

  float railMask;
  if (isVerticalVeil > 0.5) {
    float vFade = sin(vLocal * 3.14159265);
    railMask = vFade * 0.58;
  } else {
    float edgeDist = abs(vLocal - 0.5) * 2.0;
    float crispEdge = (1.0 - smoothstep(0.32, 1.0, edgeDist));
    float scrollShimmer = 0.76 + 0.24 * sin(vUv.x * 6.2831853 * 16.0 + uTime * 1.8);
    railMask = crispEdge * scrollShimmer * 0.72;
  }

  float wipeMask = 1.0;
  if (uWipeProgress > 0.001) {
    float ang = vUv.x * 6.2831853;
    vec2 cPos = vec2(cos(ang), sin(ang));
    float nVal = texture2D(uNoiseTex, cPos * 1.0 + vec2(0.5, 0.5)).r;
    float eraseField = 0.25 + nVal * 0.55 + (0.5 + 0.5 * sin(ang * 2.0 - uTime * 1.4)) * 0.20;
    float wipeCut = uWipeProgress * 1.24 - 0.10;
    wipeMask = smoothstep(wipeCut - 0.14, wipeCut + 0.14, eraseField);
  }

  vec3 col = mix(uColorPrimary, uColorAccent, 0.45 + 0.35 * (1.0 - isVerticalVeil));
  col = mix(col, uColorCore, (1.0 - isVerticalVeil) * 0.44);
  float alpha = clamp(railMask * wipeMask * uOpacity, 0.0, 0.85);
  if (alpha <= 0.003) discard;
  gl_FragColor = vec4(col * uIntensity, alpha);
  #include <colorspace_fragment>
}
`;
	const STORM_VORTEX_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uOpacity;
uniform float uIntensity;
uniform vec3 uColorCloud;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorDeep;
varying vec2 vUv;

void main() {
  if (uOpacity <= 0.002) discard;
  vec2 p = vUv;
  float r = length(p);
  if (r > 0.88) discard;

  float ang1 = 2.25 / (r + 0.30) - uTime * 0.14;
  float c1 = cos(ang1), s1 = sin(ang1);
  vec2 rp1 = vec2(p.x * c1 - p.y * s1, p.x * s1 + p.y * c1);
  float a1 = texture2D(uNoiseTex, rp1 * 0.68 + vec2(0.37, 0.19)).r;
  float b1 = texture2D(uNoiseTex, rp1 * 1.40 - vec2(uTime * 0.025, -uTime * 0.02)).g;
  float f1 = a1 * 0.64 + b1 * 0.36;
  float f2 = texture2D(uNoiseTex, p * 1.32 - vec2(-uTime * 0.04, uTime * 0.03)).b;
  float cloud = f1 * 0.62 + f2 * 0.38;

  float rWarped = r + (f1 - 0.5) * 0.36 + (f2 - 0.5) * 0.14;
  float outerFalloff = 1.0 - smoothstep(0.22, 0.68, rWarped);
  if (outerFalloff <= 0.003) discard;
  float innerEye = smoothstep(0.16, 0.44, rWarped);
  float stormDensity = smoothstep(0.24, 0.78, cloud) * innerEye * outerFalloff;
  float ringBackCushion = (1.0 - smoothstep(0.28, 0.52, rWarped)) * smoothstep(0.05, 0.20, r) * 0.36;
  float innerRim = (1.0 - smoothstep(0.18, 0.52, rWarped)) * smoothstep(0.34, 0.80, cloud) * outerFalloff;

  vec3 inkCharcoal = mix(uColorCloud * 0.34, vec3(0.015, 0.024, 0.052), 0.52);
  vec3 stormIndigo = mix(uColorCloud * 0.88, uColorDeep * 0.78, 0.58);
  vec3 rimGlow = mix(uColorPrimary, uColorAccent, 0.58) * (1.12 * uIntensity);

  vec3 col = mix(inkCharcoal, stormIndigo, cloud);
  col = mix(col, rimGlow, innerRim * 0.92);

  float alpha = clamp(max(stormDensity * 0.90, ringBackCushion) * uOpacity, 0.0, 0.90);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;
	const CLOUD_SEA_VERT = `
attribute vec2 aCloudMeta;
uniform float uSkyHeight;
varying vec2 vCart;
varying vec2 vMeta;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vCart = uv;
  vMeta = aCloudMeta;
  vec3 pos = position;
  pos.y += aCloudMeta.y * uSkyHeight;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const CLOUD_SEA_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uOpacity;
uniform vec3 uColorCloud;
uniform vec3 uColorSteel;
uniform vec3 uColorAccent;
uniform vec3 uColorDeep;

varying vec2 vCart;
varying vec2 vMeta;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  if (uOpacity <= 0.002) discard;
  float rt = vMeta.x;
  float isUpper = vMeta.y;

  float r = length(vCart);
  float swAng = (isUpper > 0.5 ? 1.85 : 0.90) / (r + 0.45) - uTime * (isUpper > 0.5 ? 0.09 : 0.04);
  float c = cos(swAng), s = sin(swAng);
  vec2 rp = vec2(vCart.x * c - vCart.y * s, vCart.x * s + vCart.y * c);
  float f1 = texture2D(uNoiseTex, rp * 0.58 + vec2(0.18, 0.42)).r;
  float f2 = texture2D(uNoiseTex, rp * 1.18 - vec2(uTime * 0.018, -uTime * 0.014)).g;
  float fbm = f1 * 0.64 + f2 * 0.36;

  // Broken asymmetric drifting backlit ink-wash battle-cloud banks (ZERO flat gray toilet-seat donut ring!)
  float rtWarped = rt + (fbm - 0.5) * 0.44;
  float radialEnv = smoothstep(0.10, 0.48, rtWarped) * (1.0 - smoothstep(0.42, 0.82, rtWarped));
  if (radialEnv <= 0.003) discard;

  float ndv = abs(dot(normalize(vWorldNormal), normalize(vViewDir)));
  float angleFade = pow(max(ndv, 0.001), 0.90);
  float cloud = smoothstep(0.42, 0.84, fbm);

  vec3 darkTone = mix(uColorCloud * 0.58, uColorDeep * 0.72, 0.52);
  vec3 silverTone = mix(uColorSteel * 0.85, uColorAccent * 0.78, 0.38);
  vec3 col = mix(darkTone, silverTone, isUpper > 0.5 ? (0.30 + 0.44 * cloud) : (0.32 + 0.52 * cloud));

  float baseOp = isUpper > 0.5 ? 0.34 : 0.26;
  float alpha = clamp(cloud * radialEnv * angleFade * baseOp * uOpacity, 0.0, 0.36);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;
	const PRESSURE_VEIL_VERT = `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const PRESSURE_VEIL_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uOpacity;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  if (uOpacity <= 0.002) discard;
  float ndv = abs(dot(normalize(vWorldNormal), normalize(vViewDir)));
  float edgeSoft = pow(max(ndv, 0.001), 2.1);

  float n1 = texture2D(uNoiseTex, vec2(vUv.x * 5.0 + uTime * 0.025, vUv.y * 0.70 + uTime * 0.95)).r;
  float n2 = texture2D(uNoiseTex, vec2(vUv.x * 11.0 - uTime * 0.04, vUv.y * 1.30 + uTime * 1.55)).g;
  float rays = smoothstep(0.40, 0.88, n1 * 0.58 + n2 * 0.42);
  float vFade = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.72, 1.0, vUv.y));

  vec3 col = mix(uColorPrimary, uColorAccent, rays * 0.65);
  col = mix(col, uColorCore, pow(max(rays, 0.001), 2.8) * 0.36);
  float alpha = rays * vFade * edgeSoft * uOpacity * 0.075;
  if (alpha <= 0.003) discard;
  gl_FragColor = vec4(col * uIntensity, alpha);
  #include <colorspace_fragment>
}
`;
	const LIGHTNING_VERT = `
attribute vec4 aBoltState; // x: alpha, y: flicker
varying vec2 vUv;
varying vec2 vState;
void main() {
  vUv = uv;
  vState = aBoltState.xy;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const LIGHTNING_FRAG = `
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
varying vec2 vUv;
varying vec2 vState;
void main() {
  if (vState.x <= 0.004) discard;
  float across = abs(vUv.y - 0.5) * 2.0;
  float along = smoothstep(0.0, 0.10, vUv.x) * (1.0 - smoothstep(0.88, 1.0, vUv.x));
  float core = exp(-across * across * 14.0);
  float halo = exp(-across * across * 2.8) * 0.44;
  vec3 col = mix(uColorPrimary, uColorAccent, 0.48);
  col = mix(col, uColorCore, clamp(core * 0.94, 0.0, 1.0));
  float alpha = clamp((core + halo) * along * vState.x * vState.y * 0.88, 0.0, 1.0);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col * uIntensity * 1.18, alpha);
  #include <colorspace_fragment>
}
`;
	const PORTAL_VERT = `
attribute vec4 aPortalState; // x: alpha, y: rotAngle, z: launchPulse
varying vec2 vUv;
varying vec3 vState;
void main() {
  vUv = uv;
  vState = aPortalState.xyz;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const PORTAL_FRAG = `
uniform sampler2D uMap;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
varying vec2 vUv;
varying vec3 vState;
void main() {
  if (vState.x <= 0.002) discard;
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;
  float ca = cos(vState.y), sa = sin(vState.y);
  vec2 rUv = vec2(c.x * ca - c.y * sa, c.x * sa + c.y * ca) * 0.5 + 0.5;
  vec4 tex = texture2D(uMap, rUv);
  vec3 col = mix(uColorPrimary, uColorAccent, 0.42);
  col = mix(col, uColorCore, smoothstep(0.65, 0.96, tex.r * tex.a) * 0.70 + vState.z * 0.28);
  float alpha = clamp(tex.a * vState.x * 0.78, 0.0, 0.92);
  if (alpha <= 0.003) discard;
  gl_FragColor = vec4(col * uIntensity * (0.94 + vState.z * 0.36), alpha);
  #include <colorspace_fragment>
}
`;
	const SWORD_AURA_VERT = `
attribute vec4 aAuraState; // x: alpha, y: dissolve, z: energy, w: seed
attribute float aGroundY;
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;
varying float vGroundY;
void main() {
  vUv = uv;
  vState = aAuraState;
  vGroundY = aGroundY;
  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vLocalY = lp.y;
  vec4 wp = modelMatrix * lp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SWORD_AURA_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;
varying float vGroundY;
void main() {
  if (vState.x <= 0.002 || vState.y >= 0.995) discard;
  if (vLocalY < vGroundY - 0.015) discard;

  float cut = 1.06 - vState.y * 1.18;
  float featherMask = 1.0 - smoothstep(cut - 0.08, cut + 0.10, vUv.y);
  if (featherMask <= 0.004) discard;
  float dv = (vUv.y - cut) / 0.09;
  float vaporCrest = (vState.y > 0.005) ? exp(-(dv * dv)) * 0.55 : 0.0;
  float dissolveAtten = 1.0 - smoothstep(0.75, 1.0, vState.y);

  float xDist = abs(vUv.x - 0.5) * 2.0;
  float widthProfile = mix(0.18, 0.78, smoothstep(0.0, 0.72, vUv.y)) * (1.0 - smoothstep(0.78, 1.0, vUv.y));
  float outerHalo = 1.0 - smoothstep(0.05, max(0.14, widthProfile), xDist);
  float dx = xDist / max(0.08, widthProfile * 0.42);
  float coreGlow  = exp(-(dx * dx)) * (1.0 - smoothstep(0.76, 1.0, vUv.y));
  float flow = texture2D(uNoiseTex, vec2(vUv.x * 1.4, vUv.y * 2.0 + uTime * 2.2 + vState.w)).r;

  vec3 col = mix(uColorPrimary, uColorAccent, coreGlow * 0.55 + vaporCrest * 0.45);
  col = mix(col, uColorCore, clamp(coreGlow * 0.34 + vaporCrest * 0.42, 0.0, 0.72));
  float alpha = clamp((outerHalo * 0.16 + coreGlow * 0.24 + vaporCrest * outerHalo * 0.34) * (0.76 + 0.30 * flow) * vState.x * featherMask * dissolveAtten, 0.0, 0.78);
  if (alpha <= 0.003) discard;
  gl_FragColor = vec4(col * uIntensity * (0.72 + 0.24 * min(vState.z, 1.2)), alpha);
  #include <colorspace_fragment>
}
`;
	const FLIGHT_STREAK_VERT = `
attribute vec4 aStreakState; // x: alpha, y: localGroundY, z: energy, w: seed
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;
void main() {
  vUv = uv;
  vState = aStreakState;
  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vLocalY = lp.y;
  vec4 wp = modelMatrix * lp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const FLIGHT_STREAK_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorDeep;
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;

void main() {
  if (vState.x <= 0.002) discard;
  if (vLocalY < vState.y - 0.015) discard;

  float xDist = abs(vUv.x - 0.5) * 2.0;
  float yEnv = smoothstep(0.0, 0.06, vUv.y) * pow(max(1.0 - vUv.y, 0.0001), 1.65);
  float widthTaper = mix(0.28, 0.92, smoothstep(0.0, 0.12, vUv.y)) * (1.0 - smoothstep(0.22, 1.0, vUv.y) * 0.82);
  float xNorm = xDist / max(widthTaper, 0.07);
  float coreLine = exp(-xNorm * xNorm * 22.0) * (1.0 - smoothstep(0.15, 0.85, vUv.y) * 0.65);
  float outerRibbon = exp(-xNorm * xNorm * 4.2);
  float noise = texture2D(uNoiseTex, vec2(vUv.x * 1.9 + vState.w, vUv.y * 3.2 + uTime * 6.4)).r;

  vec3 tailCol = mix(uColorDeep * 1.35, uColorPrimary, 0.45 + 0.55 * (1.0 - vUv.y));
  vec3 col = mix(tailCol, uColorAccent, coreLine * 0.52 + noise * 0.22);
  col = mix(col, uColorCore, coreLine * 0.64 * (1.0 - vUv.y * 0.65));
  float alpha = clamp((coreLine * 0.62 + outerRibbon * (0.14 + 0.18 * noise)) * yEnv * vState.x, 0.0, 0.86);
  if (alpha <= 0.003) discard;
  gl_FragColor = vec4(col * uIntensity * (0.86 + 0.20 * min(vState.z, 1.2)), alpha);
  #include <colorspace_fragment>
}
`;
	const IMPACT_FLASH_VERT = `
attribute vec4 aFlashState; // x: alpha, y: localGroundY, z: unused, w: seed
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;
void main() {
  vUv = uv;
  vState = aFlashState;
  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vLocalY = lp.y;
  vec4 wp = modelMatrix * lp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const IMPACT_FLASH_FRAG = `
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;
void main() {
  if (vState.x <= 0.002 || vLocalY < vState.y - 0.015) discard;
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;
  float ang = atan(c.y, c.x) + vState.w * 6.2831853;
  float rays8 = pow(max(abs(cos(ang * 4.0)), 0.0001), 9.0) * (1.0 - smoothstep(0.06, 0.96, r));
  float rays4 = pow(max(abs(cos(ang * 2.0)), 0.0001), 14.0) * (1.0 - smoothstep(0.04, 1.0, r));
  float core = exp(-r * r * 18.0);
  float halo = exp(-r * r * 4.2) * 0.24;
  float shape = clamp(core * 0.88 + rays8 * 0.56 + rays4 * 0.50 + halo, 0.0, 1.0);

  vec3 col = mix(uColorPrimary, uColorAccent, 0.45);
  col = mix(col, uColorCore, clamp(core * 0.78 + rays4 * 0.38, 0.0, 0.90));
  float alpha = clamp(shape * vState.x * 0.56, 0.0, 0.68);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col * uIntensity * 0.96, alpha);
  #include <colorspace_fragment>
}
`;
	const SHOCK_CROWN_VERT = `
attribute vec4 aCrownState; // x: alpha, y: age01, z: unused, w: seed
varying vec2 vUv;
varying vec4 vState;
void main() {
  vUv = uv;
  vState = aCrownState;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SHOCK_CROWN_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorDeep;
varying vec2 vUv;
varying vec4 vState;

void main() {
  if (vState.x <= 0.003) discard;
  float age = vState.y;
  float ang = vUv.x * 6.2831853;
  vec2 ringP = vec2(cos(ang), sin(ang));

  float n1 = texture2D(uNoiseTex, ringP * 1.45 + vec2(vState.w, vUv.y * 0.85 - age * 1.6)).r;
  float n2 = texture2D(uNoiseTex, ringP * 3.10 + vec2(-vState.w * 1.7, vUv.y * 1.5 - age * 2.4)).g;
  float spears = smoothstep(0.20, 0.78, n1 * 0.55 + n2 * 0.45);

  float spearTop = clamp((0.92 - age * 0.38) * (0.48 + 0.68 * spears), 0.18, 0.94);
  float topMask = smoothstep(spearTop, max(0.06, spearTop - 0.28), vUv.y) * (1.0 - smoothstep(0.86, 0.97, vUv.y));
  float botFade = smoothstep(0.0, 0.08, vUv.y);

  float dl = (vUv.y - 0.12) / 0.085;
  float baseShockLip = exp(-(dl * dl));
  float razorCrest = smoothstep(0.20, 0.0, abs(vUv.y - spearTop * 0.86)) * topMask * (0.55 + 0.45 * spears);
  float bodyEnergy = (0.34 + 0.66 * spears) * (1.0 - vUv.y * 0.35);

  vec3 col = mix(uColorDeep * 1.35, uColorPrimary, clamp(0.42 + 0.58 * spears, 0.0, 1.0));
  col = mix(col, uColorAccent, clamp(baseShockLip * 0.65 + razorCrest * 0.72, 0.0, 1.0));
  col = mix(col, uColorCore, clamp(baseShockLip * 0.68 + razorCrest * 0.52, 0.0, 0.86));

  float alpha = clamp((bodyEnergy * 0.54 + baseShockLip * 0.74 + razorCrest * 0.52) * topMask * botFade * vState.x * 0.64, 0.0, 0.68);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col * uIntensity * 1.06, alpha);
  #include <colorspace_fragment>
}
`;
	const SHOCK_RIPPLE_VERT = `
attribute vec4 aRippleState; // x: alpha, y: age01, z: unused, w: seed
varying vec2 vUv;
varying vec4 vState;
void main() {
  vUv = uv;
  vState = aRippleState;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SHOCK_RIPPLE_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorSteel;
uniform vec3 uColorDeep;
uniform vec3 uColorCloud;
varying vec2 vUv;
varying vec4 vState;

void main() {
  if (vState.x <= 0.002) discard;
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;
  float age = vState.y;
  vec2 dir = c / max(r, 0.001);

  float nArc    = texture2D(uNoiseTex, dir * 1.15 + vec2(vState.w * 3.1, -age * 0.55)).r;
  float nStreak = texture2D(uNoiseTex, dir * 3.40 + vec2(-vState.w * 2.7, r * 0.65 - age * 1.75)).g;
  float nFine   = texture2D(uNoiseTex, c * 2.55 - vec2(age * 0.75, vState.w * 4.3)).b;

  // Part A: Dark Pressurized Blast Dust Collar (Normal-blended via Premultiplied Alpha channel)
  float dustFbm = nArc * 0.56 + nFine * 0.44;
  float rDust = r + (dustFbm - 0.5) * 0.14;
  float dustBand = smoothstep(0.30, 0.64, rDust) * (1.0 - smoothstep(0.78, 0.97, rDust));
  float shearClumps = smoothstep(0.24, 0.82, dustFbm);
  vec3 darkDust = mix(uColorCloud * 0.42, vec3(0.025, 0.042, 0.088), 0.48);
  vec3 rimDust  = mix(uColorDeep * 1.25, uColorSteel * 0.78, 0.45);
  vec3 dustCol  = mix(darkDust, rimDust, shearClumps * 0.72);
  float dustAlpha = clamp(dustBand * (0.45 + 0.55 * shearClumps) * vState.x * 0.64, 0.0, 0.68);

  // Part B: Broken Organic Sonic-Shear Plasma Wave (Pure Additive via Premultiplied RGB)
  float rWarp = r + (nArc - 0.5) * 0.095 + (nFine - 0.5) * 0.055;
  float arcBreakup = 0.24 + 0.76 * smoothstep(0.24, 0.74, nArc * 0.68 + nFine * 0.32);
  float dRazor = (rWarp - 0.87) / 0.022;
  float leadRazor = exp(-(dRazor * dRazor)) * arcBreakup;
  float dSweep = (rWarp - 0.80) / 0.088;
  float leadSweep = exp(-(dSweep * dSweep)) * (0.28 + 0.72 * nStreak) * arcBreakup;
  float windTears = pow(max(nStreak * 0.70 + nFine * 0.30, 0.0001), 2.6)
                  * smoothstep(0.26, 0.82, rWarp) * (1.0 - smoothstep(0.84, 0.95, rWarp)) * 1.45;
  float dInner = (r + (nFine - 0.5) * 0.09 - 0.58) / 0.036;
  float innerShear = exp(-(dInner * dInner)) * smoothstep(0.32, 0.78, nStreak) * 0.52;

  float energyMask = clamp(leadRazor * 1.20 + leadSweep * 0.62 + windTears * 0.82 + innerShear * 0.74, 0.0, 1.24);
  vec3 pCol = mix(uColorDeep * 1.30, uColorPrimary, clamp(leadSweep + windTears + innerShear, 0.0, 1.0));
  pCol = mix(pCol, uColorAccent, clamp(leadSweep * 0.78 + windTears * 0.72 + innerShear * 0.65, 0.0, 1.0));
  pCol = mix(pCol, uColorCore, clamp(leadRazor * 0.88 + innerShear * 0.36, 0.0, 0.90));
  float pAlpha = clamp(energyMask * vState.x * 0.82, 0.0, 0.84);

  if (dustAlpha <= 0.004 && pAlpha <= 0.004) discard;
  vec3 outRgb = dustCol * dustAlpha + pCol * (uIntensity * 1.08 * pAlpha);
  gl_FragColor = vec4(outRgb, dustAlpha);
  #include <colorspace_fragment>
}
`;
	const SLASH_ARC_VERT = `
attribute vec4 aArcState; // x: alpha, y: age01, z: localGroundY, w: seed
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;
void main() {
  vUv = uv;
  vState = aArcState;
  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vLocalY = lp.y;
  vec4 wp = modelMatrix * lp;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SLASH_ARC_FRAG = `
uniform sampler2D uNoiseTex;
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorDeep;
varying vec2 vUv;
varying vec4 vState;
varying float vLocalY;

void main() {
  if (vState.x <= 0.003 || vLocalY < vState.z + 0.08) discard;
  float age = vState.y;
  float tailCut = 1.0 - age * 0.78;
  float alongMask = smoothstep(0.0, 0.07, vUv.x) * (1.0 - smoothstep(max(0.16, tailCut - 0.32), tailCut, vUv.x));
  if (alongMask <= 0.004) discard;

  float n = texture2D(uNoiseTex, vec2(vUv.x * 3.0 + vState.w, vUv.y * 1.8 - age * 2.4)).r;
  float dr = (vUv.y - 0.88) / 0.11;
  float outerRazor = exp(-(dr * dr));
  float bodyRibbon = smoothstep(0.04, 0.58, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y)) * (0.58 + 0.42 * n);

  vec3 col = mix(uColorDeep * 1.2, uColorPrimary, 0.45 + 0.55 * bodyRibbon);
  col = mix(col, uColorAccent, 0.45 + 0.45 * outerRazor);
  col = mix(col, uColorCore, clamp(outerRazor * 0.88 * (1.0 - vUv.x * 0.52), 0.0, 0.92));
  float alpha = clamp((outerRazor * 0.88 + bodyRibbon * 0.54) * alongMask * vState.x * 0.72, 0.0, 0.76);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col * uIntensity * 1.12, alpha);
  #include <colorspace_fragment>
}
`;
	const GROUND_CRACK_VERT = `
attribute vec4 aCrackState; // x: alpha, y: thermalHeat(0..1), z: variantIdx(0..3), w: yaw
varying vec2 vUv;
varying vec4 vState;
varying vec2 vTileBase;
varying vec2 vParaLocal;
void main() {
  vUv = uv;
  vState = aCrackState;
  float vIdx = floor(aCrackState.z + 0.5);
  vTileBase = vec2(mod(vIdx, 2.0), floor(vIdx * 0.5)) * 0.5;

  // Matches right-handed writeMat4GroundFlat basis: ex = (c, 0, -s), ey = (-s, 0, -c)
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 V = normalize(cameraPosition - wp.xyz);
  vec2 paraWorld = clamp(V.xz / max(abs(V.y), 0.42), vec2(-1.6), vec2(1.6)) * 0.015;
  float ca = cos(aCrackState.w), sa = sin(aCrackState.w);
  vParaLocal = vec2(paraWorld.x * ca - paraWorld.y * sa, -paraWorld.x * sa - paraWorld.y * ca);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const GROUND_CRACK_FRAG = `
uniform sampler2D uMap;
uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uIntensity;
uniform float uEnableParallax;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorSteel;
uniform vec3 uColorDeep;
uniform vec3 uColorCloud;
varying vec2 vUv;
varying vec4 vState;
varying vec2 vTileBase;
varying vec2 vParaLocal;

void main() {
  if (vState.x <= 0.002) discard;
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  if (r > 0.98) discard;

  vec2 rc = clamp(vUv, 0.01, 0.99);
  vec2 atlasUv = vTileBase + rc * 0.5;
  vec2 deepUv  = vTileBase + clamp(rc - vParaLocal, 0.01, 0.99) * 0.5;

  // Sample BOTH mipmapped textures strictly in uniform control flow (ZERO 2x2 derivative shimmer!)
  vec4 tex = texture2D(uMap, atlasUv);
  vec4 texDeep = (uEnableParallax > 0.5) ? texture2D(uMap, deepUv) : tex;
  if (tex.a <= 0.012) discard;

  float edgeFade = 1.0 - smoothstep(0.74, 0.98, r);
  float darkChasm   = tex.g * tex.a;
  float rockBevel   = tex.b * tex.a;
  float surfaceVein = tex.r * tex.a;

  float deepMagma = (uEnableParallax > 0.5) ? (texDeep.r * texDeep.a * smoothstep(0.18, 0.72, darkChasm)) : 0.0;
  float plasmaVein = max(surfaceVein, deepMagma * 0.92);
  float heat = vState.y;

  float alpha = clamp(max(darkChasm * 0.98, max(plasmaVein * (0.60 + 0.40 * heat), rockBevel * 0.88)) * edgeFade * vState.x, 0.0, 1.0);
  if (alpha <= 0.004) discard;

  vec3 obsidianDeep = mix(uColorCloud * 0.16, vec3(0.014, 0.022, 0.044), 0.65);
  vec3 slabBevel    = mix(uColorSteel * 0.48, uColorAccent * 0.56, 0.28);
  vec3 col = mix(obsidianDeep, slabBevel, smoothstep(0.18, 0.82, rockBevel) * 0.78);

  if (plasmaVein > 0.14) {
    float pulseWave = 0.82 + 0.22 * sin(r * 14.0 - uTime * 4.5 + vState.w * 3.0);
    float noiseFlow = texture2D(uNoiseTex, c * 1.8 - vec2(uTime * 0.14, uTime * 0.10)).r;
    vec3 cooledVein   = mix(uColorDeep * 1.45, uColorPrimary * 1.05, 0.48 + 0.38 * noiseFlow) * uIntensity;
    vec3 hotCyan      = mix(uColorPrimary, uColorAccent, 0.58) * (1.14 + 0.55 * heat) * pulseWave * uIntensity;
    vec3 hotWhiteCore = mix(hotCyan, uColorCore * (1.30 * uIntensity), smoothstep(0.50, 0.90, plasmaVein) * (0.35 + 0.65 * heat));
    vec3 veinCol      = mix(cooledVein, hotWhiteCore, smoothstep(0.06, 0.78, heat));
    col = mix(col, veinCol, smoothstep(0.14, 0.68, plasmaVein));
  }

  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;
	const DEBRIS_VERT = `
attribute vec4 aDebrisState; // x: activeScaleFlag, y: iceCrystalMix, z: rimHeat, w: unused
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vState;
void main() {
  vState = aDebrisState.xyz;
  mat4 worldMat = modelMatrix * instanceMatrix;
  vec4 wp = worldMat * vec4(position, 1.0);
  // Exact inverse-transpose normal transform for orthogonal rotation * non-uniform scale (ZERO scale-tilt distortion!)
  vec3 c0 = worldMat[0].xyz;
  vec3 c1 = worldMat[1].xyz;
  vec3 c2 = worldMat[2].xyz;
  float invS0 = 1.0 / max(dot(c0, c0), 1e-6);
  float invS1 = 1.0 / max(dot(c1, c1), 1e-6);
  float invS2 = 1.0 / max(dot(c2, c2), 1e-6);
  vec3 nWorld = c0 * (normal.x * invS0) + c1 * (normal.y * invS1) + c2 * (normal.z * invS2);
  vWorldNormal = normalize(nWorld + vec3(0.0, 1e-6, 0.0));
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const DEBRIS_FRAG = `
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorAccent;
uniform vec3 uColorSteel;
uniform vec3 uColorDeep;
uniform vec3 uColorCloud;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vState;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 Ltop = normalize(vec3(0.45, 0.82, 0.35));
  vec3 Lbot = vec3(0.0, -1.0, 0.0);
  float ndl = max(dot(N, Ltop), 0.0);
  float underBounce = pow(max(dot(N, Lbot), 0.0001), 2.2);
  float fresnel = pow(max(1.0 - abs(dot(N, V)), 0.0001), 3.0);

  vec3 obsidianDark = mix(uColorCloud * 0.20, vec3(0.025, 0.032, 0.056), 0.68);
  vec3 obsidianLit  = mix(uColorCloud * 0.56, uColorSteel * 0.34, 0.44);
  vec3 basalt = mix(obsidianDark, obsidianLit, smoothstep(0.14, 0.84, ndl));
  vec3 crystal = mix(uColorDeep * 0.90, uColorAccent * 0.94, 0.42 + 0.58 * fresnel) * uIntensity;
  vec3 col = mix(basalt, crystal, vState.y);

  col += uColorPrimary * (underBounce * (0.36 + 0.64 * vState.z) + fresnel * (0.14 + 0.24 * vState.z)) * uIntensity;
  col += uColorCore * (pow(max(dot(N, normalize(Ltop + V)), 0.0001), 28.0) * (0.14 + 0.48 * vState.y));

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;
	const SPARK_VERT = `
attribute vec4 aSparkState; // x: alpha, y: heat
varying vec2 vUv;
varying vec2 vState;
void main() {
  vUv = uv;
  vState = aSparkState.xy;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SPARK_FRAG = `
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorSpark;
varying vec2 vUv;
varying vec2 vState;
void main() {
  if (vState.x <= 0.002) discard;
  float xDist = abs(vUv.x - 0.5) * 2.0;
  float yShape = smoothstep(0.0, 0.85, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
  float radial = 1.0 - smoothstep(0.0, 0.85, xDist);
  float shape = radial * yShape;
  vec3 col = mix(uColorPrimary, uColorSpark, 0.55);
  col = mix(col, uColorCore, clamp(vState.y * 0.55 + smoothstep(0.58, 0.95, vUv.y) * 0.50, 0.0, 1.0));
  float alpha = clamp(shape * vState.x * 0.82, 0.0, 0.95);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col * uIntensity * 1.24, alpha);
  #include <colorspace_fragment>
}
`;
	const MOTE_VERT = `
attribute vec4 aMotePosSize;
attribute vec4 aMoteState;
varying vec2 vUv;
varying vec4 vState;
void main() {
  vState = aMoteState;
  float isSliver = step(0.5, aMoteState.z);
  float ca = cos(aMoteState.w * (1.0 - isSliver * 0.85));
  float sa = sin(aMoteState.w * (1.0 - isSliver * 0.85));
  vec2 centered = uv - 0.5;
  vUv = vec2(centered.x * ca - centered.y * sa, centered.x * sa + centered.y * ca) + 0.5;

  vec4 worldCenter = modelMatrix * vec4(aMotePosSize.xyz, 1.0);
  float worldScale = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
  float distToCam = max(1.0, length(cameraPosition - worldCenter.xyz));
  float maxAllowedSize = distToCam * 0.030;
  float sz = min(aMotePosSize.w * worldScale, maxAllowedSize);
  float sx = sz * (isSliver > 0.5 ? 0.52 : 1.0);
  float sy = sz * (isSliver > 0.5 ? 2.65 : 1.0);

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = worldCenter.xyz + camRight * (position.x * sx) + camUp * (position.y * sy);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
	const MOTE_FRAG = `
uniform float uIntensity;
uniform vec3 uColorCore;
uniform vec3 uColorPrimary;
uniform vec3 uColorSpark;
varying vec2 vUv;
varying vec4 vState;
void main() {
  if (vState.x <= 0.002) discard;
  vec2 c = vUv * 2.0 - 1.0;
  float isSliver = step(0.5, vState.z);
  float core, halo;
  if (isSliver > 0.5) {
    float dSliver = abs(c.x) * 1.42 + abs(c.y) * 0.80;
    if (dSliver > 1.0) discard;
    core = 1.0 - smoothstep(0.0, 0.44, dSliver);
    halo = 1.0 - smoothstep(0.20, 1.0, dSliver);
  } else {
    float r = length(c);
    if (r > 1.0) discard;
    float sx = max(1.0 - abs(c.x), 0.0); sx *= sx; sx *= sx;
    float sy = max(1.0 - abs(c.y), 0.0); sy *= sy; sy *= sy;
    float star = sx * sy;
    core = exp(-r * r * 12.0) + star * 0.72;
    halo = exp(-r * r * 3.4) * 0.44;
  }
  vec3 col = mix(uColorPrimary, uColorSpark, 0.60 + 0.25 * vState.y);
  col = mix(col, uColorCore, clamp(core * 0.90, 0.0, 1.0));
  float alpha = clamp((core * 0.86 + halo * 0.34) * vState.x * (0.76 + 0.30 * vState.y), 0.0, 0.96);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col * uIntensity * 1.22, alpha);
  #include <colorspace_fragment>
}
`;
	const BUILTIN_FS_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
	const BUILTIN_EXTRACT_FRAG = `
uniform sampler2D tInput; uniform vec2 uTexelSize; varying vec2 vUv;
vec3 san(vec3 c){ return vec3((c.r>=0.0&&c.r<=64.0)?c.r:0.0, (c.g>=0.0&&c.g<=64.0)?c.g:0.0, (c.b>=0.0&&c.b<=64.0)?c.b:0.0); }
vec3 ex(vec3 r){ vec3 c=san(r); float p=max(c.r,max(c.g,c.b)); return (c/(1.0+max(0.0,p-0.96)*0.86))*smoothstep(0.30,0.88,p); }
void main(){ vec2 h=uTexelSize*0.5; gl_FragColor=vec4((ex(texture2D(tInput,vUv+vec2(-h.x,-h.y)).rgb)+ex(texture2D(tInput,vUv+vec2(h.x,-h.y)).rgb)+ex(texture2D(tInput,vUv+vec2(-h.x,h.y)).rgb)+ex(texture2D(tInput,vUv+vec2(h.x,h.y)).rgb))*0.25,1.0); }`;
	const BUILTIN_KAWASE_FRAG = `
uniform sampler2D tInput; uniform vec2 uOffset; varying vec2 vUv;
void main(){ vec3 s=texture2D(tInput,vUv).rgb*0.28; s+=texture2D(tInput,vUv+vec2(-uOffset.x,-uOffset.y)).rgb*0.18; s+=texture2D(tInput,vUv+vec2(uOffset.x,-uOffset.y)).rgb*0.18; s+=texture2D(tInput,vUv+vec2(-uOffset.x,uOffset.y)).rgb*0.18; s+=texture2D(tInput,vUv+vec2(uOffset.x,uOffset.y)).rgb*0.18; gl_FragColor=vec4(s,1.0); }`;
	const BUILTIN_COMP_FRAG = `
uniform sampler2D tBase; uniform sampler2D tTight; uniform sampler2D tMid; uniform sampler2D tWide; uniform float uGlowStrength; uniform float uLightBgScale; uniform float uOutputSrgb; varying vec2 vUv;
vec3 san(vec3 c){ return vec3((c.r>=0.0&&c.r<=64.0)?c.r:0.0, (c.g>=0.0&&c.g<=64.0)?c.g:0.0, (c.b>=0.0&&c.b<=64.0)?c.b:0.0); }
void main(){ vec4 b=texture2D(tBase,vUv); vec3 col=san(b.rgb); vec3 glow=vec3(0.0); if(uGlowStrength>0.001){ glow=(texture2D(tTight,vUv).rgb*0.44+texture2D(tMid,vUv).rgb*0.22+texture2D(tWide,vUv).rgb*0.075)*(uGlowStrength*uLightBgScale); col+=glow; } float m=max(col.r,max(col.g,col.b)); if(m>0.86){ col*=(0.86+(m-0.86)/(1.0+(m-0.86)*1.22))/m; } col=clamp(col,0.0,1.0); float outA=clamp(max(b.a,max(glow.r,max(glow.g,glow.b))),0.0,1.0); vec3 srgb=mix(col*12.92,1.055*pow(max(col,vec3(1e-5)),vec3(1.0/2.4))-0.055,step(vec3(0.0031308),col)); gl_FragColor=vec4(uOutputSrgb>0.5?srgb:col,outA); }`;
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
				uLightBgScale: { value: 1 },
				uOutputSrgb: { value: 1 }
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
		const type = (gl ? isW2 ? Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")) : Boolean(gl.getExtension("OES_texture_half_float") && gl.getExtension("EXT_color_buffer_half_float") && gl.getExtension("OES_texture_half_float_linear")) : false) ? three.HalfFloatType : three.UnsignedByteType;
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
				const prevShadowAuto = renderer.shadowMap ? renderer.shadowMap.autoUpdate : void 0;
				const prevXrEnabled = renderer.xr ? renderer.xr.enabled : void 0;
				renderer.getViewport(savedViewport);
				renderer.getScissor(savedScissor);
				renderer.getClearColor(savedClearCol);
				const prevClearAlpha = renderer.getClearAlpha();
				renderer.autoClear = true;
				renderer.setScissorTest(false);
				renderer.toneMapping = three.NoToneMapping;
				if (renderer.xr) renderer.xr.enabled = false;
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
							let cur = vfxGroup;
							while (cur && cur.parent) {
								const siblings = cur.parent.children;
								for (let i = 0; i < siblings.length; i++) if (siblings[i] !== cur) autoBackdrop.push(siblings[i]);
								cur = cur.parent;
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
						if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
						try {
							renderer.setClearColor(0, 0);
							renderer.setRenderTarget(targets.vfxOnly);
							renderer.clear(true, true, false);
							renderer.render(scene, camera);
						} finally {
							scene.background = prevBg;
							if (renderer.shadowMap && prevShadowAuto !== void 0) renderer.shadowMap.autoUpdate = prevShadowAuto;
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
					const wantSrgb = !prevRT && (!renderer.outputColorSpace || renderer.outputColorSpace === three.SRGBColorSpace);
					cpMat.uniforms.tBase.value = targets.base.texture;
					cpMat.uniforms.tTight.value = targets.t1b.texture;
					cpMat.uniforms.tMid.value = targets.t2.texture;
					cpMat.uniforms.tWide.value = targets.t3.texture;
					cpMat.uniforms.uGlowStrength.value = glowStrength;
					cpMat.uniforms.uLightBgScale.value = isolateVfx ? .58 : 1;
					cpMat.uniforms.uOutputSrgb.value = wantSrgb ? 1 : 0;
					mesh.material = cpMat;
					if (prevRT) renderer.setRenderTarget(prevRT, prevFace, prevMip);
					else renderer.setRenderTarget(null);
					renderer.setViewport(savedViewport);
					renderer.setScissor(savedScissor);
					renderer.setScissorTest(prevScissorTest);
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
					if (renderer.shadowMap && prevShadowAuto !== void 0) renderer.shadowMap.autoUpdate = prevShadowAuto;
					if (renderer.xr && prevXrEnabled !== void 0) renderer.xr.enabled = prevXrEnabled;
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
				owners: /* @__PURE__ */ new Map(),
				renderer
			};
			SHARED_GLOW_PIPELINES.set(renderer, entry);
		}
		entry.owners.set(owner, desiredCap);
		return entry;
	}
	function resolvePipelineCap(entry, fallbackCap) {
		let maxCap = fallbackCap;
		if (entry && entry.owners) {
			for (const c of entry.owners.values()) if (c > maxCap) maxCap = c;
		}
		return maxCap;
	}
	function releaseGlowPipeline(entry, owner) {
		if (!entry) return;
		entry.owners.delete(owner);
		if (entry.owners.size === 0) {
			entry.pipeline.dispose();
			SHARED_GLOW_PIPELINES.delete(entry.renderer);
		}
	}
	const DEFAULT_OPTION_KEYS = Object.keys(XIANXIA_SWORD_RAIN_DEFAULTS);
	function sanitizeStrikes(list) {
		if (!Array.isArray(list) || list.length === 0) return null;
		const cleaned = [];
		for (let i = 0; i < list.length && cleaned.length < 360; i++) {
			const item = list[i];
			if (!item || typeof item !== "object") continue;
			cleaned.push({
				x: typeof item.x === "number" && Number.isFinite(item.x) ? clamp(item.x, -1e4, 1e4) : null,
				y: typeof item.y === "number" && Number.isFinite(item.y) ? clamp(item.y, -1e4, 1e4) : null,
				z: typeof item.z === "number" && Number.isFinite(item.z) ? clamp(item.z, -1e4, 1e4) : null,
				impactTime: typeof item.impactTime === "number" && Number.isFinite(item.impactTime) ? item.impactTime : null,
				scale: typeof item.scale === "number" && Number.isFinite(item.scale) ? clamp(item.scale, .45, 2) : null,
				tag: item.tag !== void 0 ? item.tag : null
			});
		}
		return cleaned.length > 0 ? cleaned : null;
	}
	function createXianxiaSwordRainEffect(specOrOptions = {}, maybeOptions) {
		const isObjArg = Boolean(specOrOptions && typeof specOrOptions === "object");
		const looksLikeCatalogSpec = isObjArg && "id" in specOrOptions && ("category" in specOrOptions || "duration" in specOrOptions || specOrOptions.id === "xianxia-sword-rain") && !DEFAULT_OPTION_KEYS.some((k) => k in specOrOptions);
		const hasSpec = maybeOptions !== void 0 || looksLikeCatalogSpec;
		const spec = hasSpec && isObjArg ? specOrOptions : {
			id: "xianxia-sword-rain",
			seed: XIANXIA_SWORD_RAIN.seed
		};
		const rawOptions = hasSpec ? maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {} : isObjArg ? specOrOptions : {};
		const settings = normalizeXianxiaSwordRainOptions(rawOptions.seed === void 0 && typeof spec.seed === "number" && Number.isFinite(spec.seed) ? {
			...rawOptions,
			seed: spec.seed
		} : rawOptions);
		const assets = acquireSharedAssets();
		const autoQuality = resolveAutoQuality();
		const pipelineOwnerToken = {};
		const ownedPipelines = /* @__PURE__ */ new Set();
		const drawSize = new three.Vector2();
		const ownedDisposables = [];
		const ownedSharedGeos = [];
		const trackMat = (mat) => {
			ownedDisposables.push(mat);
			return mat;
		};
		const trackSharedGeo = (geo) => {
			ownedSharedGeos.push(geo);
			return geo;
		};
		let disposed = false;
		let customStrikes = sanitizeStrikes(rawOptions.strikes);
		let groundHeightFn = typeof rawOptions.groundHeightFn === "function" ? rawOptions.groundHeightFn : null;
		const impactListeners = /* @__PURE__ */ new Set();
		const phaseListeners = /* @__PURE__ */ new Set();
		if (typeof rawOptions.onSwordImpact === "function") impactListeners.add(rawOptions.onSwordImpact);
		if (typeof rawOptions.onPhaseChange === "function") phaseListeners.add(rawOptions.onPhaseChange);
		const group = new three.Group();
		group.name = "XianxiaSwordRainVFX";
		const root = new three.Group();
		group.add(root);
		function releaseOwnedResources() {
			for (const entry of ownedPipelines) releaseGlowPipeline(entry, pipelineOwnerToken);
			ownedPipelines.clear();
			for (let i = 0; i < ownedDisposables.length; i++) if (ownedDisposables[i] && typeof ownedDisposables[i].dispose === "function") ownedDisposables[i].dispose();
			ownedDisposables.length = 0;
			for (let i = 0; i < ownedSharedGeos.length; i++) disposeSharedInstancedGeo(ownedSharedGeos[i]);
			ownedSharedGeos.length = 0;
			if (group.parent) group.parent.remove(group);
			releaseSharedAssets();
		}
		try {
			const uCore = new three.Color(settings.colorCore);
			const uPrimary = new three.Color(settings.colorPrimary);
			const uAccent = new three.Color(settings.colorAccent);
			const uSteel = new three.Color(settings.colorSteel);
			const uDeep = new three.Color(settings.colorDeep);
			const uCloud = new three.Color(settings.colorCloud);
			const uSpark = new three.Color(settings.colorSpark);
			const sharedUniforms = {
				uTime: { value: 0 },
				uIntensity: { value: settings.intensity },
				uColorCore: { value: uCore },
				uColorPrimary: { value: uPrimary },
				uColorAccent: { value: uAccent },
				uColorSteel: { value: uSteel },
				uColorDeep: { value: uDeep },
				uColorCloud: { value: uCloud },
				uColorSpark: { value: uSpark }
			};
			const boundingSphere = new three.Sphere(new three.Vector3(0, 20, 0), 80);
			const makeDynInstanced = (geo, mat, count, renderOrder) => {
				const m = new three.InstancedMesh(geo, mat, count);
				m.instanceMatrix.setUsage(three.DynamicDrawUsage);
				m.renderOrder = renderOrder;
				m.frustumCulled = false;
				root.add(m);
				ownedDisposables.push(m);
				return m;
			};
			const skyArrayMat = trackMat(new three.ShaderMaterial({
				vertexShader: SKY_ARRAY_VERT,
				fragmentShader: SKY_ARRAY_FRAG,
				uniforms: {
					...sharedUniforms,
					uMap: { value: assets.skyArrayTex },
					uNoiseTex: { value: assets.noiseTex },
					uRotSign: { value: 1 },
					uOpenProgress: { value: 0 },
					uWipeProgress: { value: 0 },
					uOpacity: { value: 0 }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			}));
			const skyArrayMainDisc = new three.Mesh(assets.octDiscGeo, skyArrayMat);
			skyArrayMainDisc.rotation.x = -Math.PI * .5;
			skyArrayMainDisc.renderOrder = 22;
			skyArrayMainDisc.frustumCulled = false;
			root.add(skyArrayMainDisc);
			const skyInnerMandalaMat = trackMat(new three.ShaderMaterial({
				vertexShader: SKY_ARRAY_VERT,
				fragmentShader: SKY_ARRAY_FRAG,
				uniforms: {
					...sharedUniforms,
					uMap: { value: assets.innerMandalaTex },
					uNoiseTex: { value: assets.noiseTex },
					uRotSign: { value: -1.4 },
					uOpenProgress: { value: 0 },
					uWipeProgress: { value: 0 },
					uOpacity: { value: 0 }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			}));
			const skyArrayInnerMandala = new three.Mesh(assets.octDiscGeo, skyInnerMandalaMat);
			skyArrayInnerMandala.rotation.x = -Math.PI * .5;
			skyArrayInnerMandala.renderOrder = 21;
			skyArrayInnerMandala.frustumCulled = false;
			root.add(skyArrayInnerMandala);
			const skyDepthRingsMat = trackMat(new three.ShaderMaterial({
				vertexShader: SKY_ARRAY_VERT,
				fragmentShader: SKY_DEPTH_RING_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex },
					uWipeProgress: { value: 0 },
					uOpacity: { value: 0 }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			}));
			const skyArrayDepthRings = new three.Mesh(assets.skyDepthRingsGeo, skyDepthRingsMat);
			skyArrayDepthRings.renderOrder = 23;
			skyArrayDepthRings.frustumCulled = false;
			root.add(skyArrayDepthRings);
			const stormVortexMat = trackMat(new three.ShaderMaterial({
				vertexShader: SKY_ARRAY_VERT,
				fragmentShader: STORM_VORTEX_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex },
					uOpacity: { value: 0 }
				},
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide
			}));
			const skyVortexClouds = new three.Mesh(assets.stormVortexGeo, stormVortexMat);
			skyVortexClouds.renderOrder = 14;
			skyVortexClouds.frustumCulled = false;
			root.add(skyVortexClouds);
			const cloudSeaMat = trackMat(new three.ShaderMaterial({
				vertexShader: CLOUD_SEA_VERT,
				fragmentShader: CLOUD_SEA_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex },
					uOpacity: { value: 0 },
					uSkyHeight: { value: settings.skyHeight }
				},
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide
			}));
			const skyCloudSea = new three.Mesh(assets.cloudSeaGeo, cloudSeaMat);
			skyCloudSea.renderOrder = 15;
			skyCloudSea.frustumCulled = false;
			root.add(skyCloudSea);
			const pressureVeilMat = trackMat(new three.ShaderMaterial({
				vertexShader: PRESSURE_VEIL_VERT,
				fragmentShader: PRESSURE_VEIL_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex },
					uOpacity: { value: 0 }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			}));
			const skyPressureVeil = new three.Mesh(assets.pressureVeilGeo, pressureVeilMat);
			skyPressureVeil.renderOrder = 16;
			skyPressureVeil.frustumCulled = false;
			root.add(skyPressureVeil);
			const MAX_BOLTS = 28;
			const boltStateArr = /* @__PURE__ */ new Float32Array(112);
			const boltStateAttr = new three.InstancedBufferAttribute(boltStateArr, 4);
			const skyLightningArcs = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.lightningBoltGeo, { aBoltState: boltStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: LIGHTNING_VERT,
				fragmentShader: LIGHTNING_FRAG,
				uniforms: { ...sharedUniforms },
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), MAX_BOLTS, 25);
			const RING_SWORDS = 48;
			const ringSwordStateArr = /* @__PURE__ */ new Float32Array(192);
			const ringSwordStateAttr = new three.InstancedBufferAttribute(ringSwordStateArr, 4);
			const ringGroundYArr = new Float32Array(RING_SWORDS);
			ringGroundYArr.fill(-1e6);
			const ringGroundYAttr = new three.InstancedBufferAttribute(ringGroundYArr, 1);
			const ringSwordGeo = trackSharedGeo(createSharedInstancedGeo(assets.rainSwordGeo, {
				aSwordState: ringSwordStateAttr,
				aGroundY: ringGroundYAttr
			}));
			const instancedSwordMat = trackMat(new three.ShaderMaterial({
				vertexShader: SWORD_VERT,
				fragmentShader: SWORD_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex }
				},
				side: three.FrontSide,
				depthWrite: true,
				depthTest: true
			}));
			const skySummonRingSwords = makeDynInstanced(ringSwordGeo, instancedSwordMat, RING_SWORDS, 6);
			const miniPortalStateArr = new Float32Array(360 * 4);
			const miniPortalStateAttr = new three.InstancedBufferAttribute(miniPortalStateArr, 4);
			const miniSummonPortals = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.octDiscGeo, { aPortalState: miniPortalStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: PORTAL_VERT,
				fragmentShader: PORTAL_FRAG,
				uniforms: {
					...sharedUniforms,
					uMap: { value: assets.innerMandalaTex }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), 360, 24);
			const rainSwordStateArr = new Float32Array(360 * 4);
			const rainSwordStateAttr = new three.InstancedBufferAttribute(rainSwordStateArr, 4);
			const rainGroundYArr = new Float32Array(360);
			const rainGroundYAttr = new three.InstancedBufferAttribute(rainGroundYArr, 1);
			const rainSwords3D = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.rainSwordGeo, {
				aSwordState: rainSwordStateAttr,
				aGroundY: rainGroundYAttr
			})), instancedSwordMat, 360, 5);
			const auraStateArr = new Float32Array(360 * 4);
			const auraStateAttr = new three.InstancedBufferAttribute(auraStateArr, 4);
			const auraGroundYArr = new Float32Array(360);
			const auraGroundYAttr = new three.InstancedBufferAttribute(auraGroundYArr, 1);
			const swordAuraBlades = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.swordAuraGeo, {
				aAuraState: auraStateAttr,
				aGroundY: auraGroundYAttr
			})), trackMat(new three.ShaderMaterial({
				vertexShader: SWORD_AURA_VERT,
				fragmentShader: SWORD_AURA_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), 360, 26);
			const MAX_STREAKS = 400;
			const streakStateArr = new Float32Array(MAX_STREAKS * 4);
			const streakStateAttr = new three.InstancedBufferAttribute(streakStateArr, 4);
			const flightStreakBeams = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.flightStreakGeo, { aStreakState: streakStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: FLIGHT_STREAK_VERT,
				fragmentShader: FLIGHT_STREAK_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), MAX_STREAKS, 27);
			const flashStateArr = new Float32Array(360 * 4);
			const flashStateAttr = new three.InstancedBufferAttribute(flashStateArr, 4);
			const impactCoreFlashes = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.impactFlashGeo, { aFlashState: flashStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: IMPACT_FLASH_VERT,
				fragmentShader: IMPACT_FLASH_FRAG,
				uniforms: { ...sharedUniforms },
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), 360, 32);
			const MAX_CROWNS = 180;
			const crownStateArr = /* @__PURE__ */ new Float32Array(720);
			const crownStateAttr = new three.InstancedBufferAttribute(crownStateArr, 4);
			const impactShockCrowns3D = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.shockCrown3DGeo, { aCrownState: crownStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: SHOCK_CROWN_VERT,
				fragmentShader: SHOCK_CROWN_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), MAX_CROWNS, 30);
			const MAX_RIPPLES = 360;
			const rippleStateArr = new Float32Array(MAX_RIPPLES * 4);
			const rippleStateAttr = new three.InstancedBufferAttribute(rippleStateArr, 4);
			const groundShockRipples = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.octDiscGeo, { aRippleState: rippleStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: SHOCK_RIPPLE_VERT,
				fragmentShader: SHOCK_RIPPLE_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex }
				},
				transparent: true,
				depthWrite: false,
				blending: three.CustomBlending,
				blendEquation: three.AddEquation,
				blendSrc: three.OneFactor,
				blendDst: three.OneMinusSrcAlphaFactor,
				blendEquationAlpha: three.AddEquation,
				blendSrcAlpha: three.OneFactor,
				blendDstAlpha: three.OneMinusSrcAlphaFactor,
				side: three.FrontSide
			})), MAX_RIPPLES, 20);
			const MAX_ARCS = 180;
			const arcStateArr = /* @__PURE__ */ new Float32Array(720);
			const arcStateAttr = new three.InstancedBufferAttribute(arcStateArr, 4);
			const impactSlashArcs = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.slashArcGeo, { aArcState: arcStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: SLASH_ARC_VERT,
				fragmentShader: SLASH_ARC_FRAG,
				uniforms: {
					...sharedUniforms,
					uNoiseTex: { value: assets.noiseTex }
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), MAX_ARCS, 29);
			const crackStateArr = new Float32Array(360 * 4);
			const crackStateAttr = new three.InstancedBufferAttribute(crackStateArr, 4);
			const crackGeo = trackSharedGeo(createSharedInstancedGeo(assets.octDiscGeo, { aCrackState: crackStateAttr }));
			const crackMat = trackMat(new three.ShaderMaterial({
				vertexShader: GROUND_CRACK_VERT,
				fragmentShader: GROUND_CRACK_FRAG,
				uniforms: {
					...sharedUniforms,
					uMap: { value: assets.tectonicCrackTex },
					uNoiseTex: { value: assets.noiseTex },
					uEnableParallax: { value: settings.quality === "low" ? 0 : 1 }
				},
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide
			}));
			const groundImpactCracks = makeDynInstanced(crackGeo, crackMat, 360, 17);
			const MAX_DEBRIS = 960;
			const debrisStateArr = new Float32Array(MAX_DEBRIS * 4);
			const debrisStateAttr = new three.InstancedBufferAttribute(debrisStateArr, 4);
			const impactDebrisRocks = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.rockShardGeo, { aDebrisState: debrisStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: DEBRIS_VERT,
				fragmentShader: DEBRIS_FRAG,
				uniforms: { ...sharedUniforms },
				transparent: false,
				depthWrite: true,
				side: three.FrontSide
			})), MAX_DEBRIS, 7);
			const MAX_SPARKS = 760;
			const sparkStateArr = new Float32Array(MAX_SPARKS * 4);
			const sparkStateAttr = new three.InstancedBufferAttribute(sparkStateArr, 4);
			const impactSparks = makeDynInstanced(trackSharedGeo(createSharedInstancedGeo(assets.sparkNeedleGeo, { aSparkState: sparkStateAttr })), trackMat(new three.ShaderMaterial({
				vertexShader: SPARK_VERT,
				fragmentShader: SPARK_FRAG,
				uniforms: { ...sharedUniforms },
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			})), MAX_SPARKS, 31);
			const MAX_MOTES = 1400;
			const motePosSizeArr = new Float32Array(MAX_MOTES * 4);
			const moteStateArr = new Float32Array(MAX_MOTES * 4);
			const motePosSizeAttr = new three.InstancedBufferAttribute(motePosSizeArr, 4);
			const moteStateAttr = new three.InstancedBufferAttribute(moteStateArr, 4);
			const moteGeo = trackSharedGeo(createSharedInstancedGeo(assets.moteDiamondGeo, {
				aMotePosSize: motePosSizeAttr,
				aMoteState: moteStateAttr
			}));
			moteGeo.instanceCount = 0;
			const moteMat = trackMat(new three.ShaderMaterial({
				vertexShader: MOTE_VERT,
				fragmentShader: MOTE_FRAG,
				uniforms: { ...sharedUniforms },
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			}));
			const dissolveSpiritMotes = new three.Mesh(moteGeo, moteMat);
			dissolveSpiritMotes.renderOrder = 33;
			dissolveSpiritMotes.frustumCulled = false;
			root.add(dissolveSpiritMotes);
			const layers = {
				skyArrayMainDisc,
				skyArrayInnerMandala,
				skyArrayDepthRings,
				skyVortexClouds,
				skyCloudSea,
				skyPressureVeil,
				skyLightningArcs,
				skySummonRingSwords,
				miniSummonPortals,
				rainSwords3D,
				swordAuraBlades,
				flightStreakBeams,
				impactCoreFlashes,
				impactShockCrowns3D,
				groundShockRipples,
				impactSlashArcs,
				groundImpactCracks,
				impactDebrisRocks,
				impactSparks,
				dissolveSpiritMotes
			};
			const layerList = Object.values(layers);
			const GEYSER_DUR = .18;
			const FLASH_DUR = .16;
			const CROWN_DUR = .42;
			const RIPPLE_DUR = .52;
			const ARC_DUR = .4;
			const MAX_IMPACT_TRANSIENT_DUR = Math.max(GEYSER_DUR, FLASH_DUR, CROWN_DUR, RIPPLE_DUR, ARC_DUR);
			let strikePlan = [];
			let fullSchedule = [];
			let airDebrisSeeds = [];
			let rimDebrisSeeds = [];
			let sparkSeeds = [];
			let swordMoteSeeds = [];
			let skyMoteSeeds = [];
			let ambMoteSeeds = [];
			let boltSeeds = [];
			let firedFlags = [];
			let minImpactTime = 999;
			let maxAirDebrisEnd = 0;
			let maxSparkEnd = 0;
			let activeParticleCount = 0;
			let settledLandMats = new Float32Array(360 * 16);
			let settledAuraMats = new Float32Array(360 * 16);
			let settledCrackMats = new Float32Array(360 * 16);
			let rimBasisArr = new Float32Array(MAX_DEBRIS * 9);
			const tempHitVec = new three.Vector3();
			function sampleGroundY(x, z) {
				if (groundHeightFn) try {
					const raw = groundHeightFn(x, z);
					if (typeof raw === "number" && Number.isFinite(raw)) return raw;
				} catch {}
				return settings.groundY + settings.targetCenter[1];
			}
			function rebakeSwordScaleCaches() {
				const swScale = settings.swordScale;
				for (let i = 0; i < strikePlan.length; i++) {
					const sw = strikePlan[i];
					const scPlan = sw.scale * swScale;
					writeMat4Sword(settledLandMats, i, sw.gx, sw.gy - sw.embedDepth * scPlan, sw.gz, sw.yaw, sw.landTiltX, sw.landTiltZ, scPlan, scPlan, scPlan);
					writeMat4Sword(settledAuraMats, i, sw.gx, sw.gy - sw.embedDepth * scPlan, sw.gz, sw.yaw, sw.landTiltX, sw.landTiltZ, scPlan * .92, scPlan, scPlan * .92);
					sw.crackBaseDiam = (5.2 + sw.seed * 1.45) * scPlan;
					writeMat4GroundFlat(settledCrackMats, i, sw.gx, sw.crackY, sw.gz, sw.yaw, sw.crackBaseDiam, sw.crackBaseDiam);
					sw.cachedSwordScale = swScale;
				}
			}
			function syncFiredFlags(t) {
				for (let i = 0; i < fullSchedule.length; i++) firedFlags[i] = fullSchedule[i].impactTime <= t;
			}
			function rebuildPlan() {
				const rng = createMulberry32(settings.seed);
				const tSummonEnd = settings.summonDuration;
				const tRainEnd = tSummonEnd + settings.rainDuration;
				const tTotal = tRainEnd + settings.outroDuration;
				const fallDur = Math.min(settings.fallDuration, Math.max(.14, tSummonEnd + settings.rainDuration * .35 - .16));
				const cx = settings.targetCenter[0];
				const cy = settings.groundY + settings.targetCenter[1];
				const cz = settings.targetCenter[2];
				const R = settings.areaRadius;
				const rIn = clamp(settings.innerRadius, 0, R * .85);
				const skyY = cy + settings.skyHeight;
				const spawnTierDrop = Math.min(13.5, settings.skyHeight * .28);
				strikePlan = [];
				const count = customStrikes ? Math.min(customStrikes.length, 360) : settings.swordCount;
				const posOrder = new Int32Array(count);
				for (let k = 0; k < count; k++) posOrder[k] = k;
				if (!customStrikes && settings.fallOrder === "random") {
					const orderRng = createMulberry32((settings.seed ^ 2654435769) >>> 0);
					for (let k = count - 1; k > 0; k--) {
						const j = Math.floor(orderRng() * (k + 1));
						const tmp = posOrder[k];
						posOrder[k] = posOrder[j];
						posOrder[j] = tmp;
					}
				}
				const maxImpact = Math.max(tSummonEnd + .12, tRainEnd - .12);
				const minImpact = Math.min(maxImpact, Math.max(tSummonEnd + Math.min(fallDur * .58, .35), fallDur + .2));
				for (let i = 0; i < count; i++) {
					let gx, gy, gz, impactTime, scale, tag;
					if (customStrikes) {
						const cs = customStrikes[i];
						gx = cs.x !== null ? cs.x : cx;
						gz = cs.z !== null ? cs.z : cz;
						gy = cs.y !== null ? cs.y : sampleGroundY(gx, gz);
						const defaultT = lerp(minImpact, maxImpact, i / Math.max(1, count - 1));
						impactTime = clamp(cs.impactTime !== null ? cs.impactTime : defaultT, Math.max(.28, fallDur + .16), Math.max(.32, tRainEnd - .05));
						scale = cs.scale !== null ? cs.scale : .88 + rng() * .24;
						tag = cs.tag;
					} else {
						const uTime = (i + .5) / count;
						const posIdx = posOrder[i];
						const uPos = (posIdx + .5) / count;
						const goldenAngle = posIdx * 2.399963229728653 + (rng() - .5) * .22;
						let rad, ang;
						if (settings.landingPattern === "ring") {
							rad = lerp(Math.max(rIn, R * .6), R, Math.sqrt(uPos));
							ang = goldenAngle;
						} else if (settings.landingPattern === "cluster") {
							rad = Math.pow(uPos, 1.45) * R * .72;
							ang = goldenAngle;
						} else if (settings.landingPattern === "line") {
							const along = settings.fallOrder === "inside-out" ? (posIdx % 2 === 0 ? 1 : -1) * uPos * R * .96 : (uPos * 2 - 1) * R * .96;
							const across = (rng() - .5) * R * .36;
							gx = cx + along;
							gz = cz + across;
							rad = -1;
							ang = 0;
						} else {
							rad = Math.sqrt(lerp(rIn / R * (rIn / R), 1, uPos));
							rad = clamp(rad * R + (rng() - .5) * .75, rIn, R);
							ang = goldenAngle;
						}
						if (rad >= 0) {
							gx = cx + Math.cos(ang) * rad;
							gz = cz + Math.sin(ang) * rad;
						}
						gy = sampleGroundY(gx, gz);
						if (settings.timingMode === "uniform") impactTime = lerp(minImpact, maxImpact, uTime);
						else if (settings.timingMode === "crescendo") impactTime = lerp(minImpact, maxImpact, 1 - Math.pow(1 - uTime, 1.6));
						else {
							const waveCount = 9;
							const waveIdx = Math.min(8, Math.floor(uTime * waveCount));
							const waveLocal = uTime * waveCount - waveIdx;
							const totalSpan = Math.max(.05, maxImpact - minImpact);
							const wSpan = Math.min(totalSpan * .45, totalSpan / waveCount * .96);
							impactTime = clamp(lerp(minImpact, Math.max(minImpact, maxImpact - wSpan), waveIdx / 8) + waveLocal * wSpan + (rng() - .5) * .035, minImpact, maxImpact);
						}
						scale = .88 + rng() * .24;
						tag = null;
					}
					const effFallDur = Math.min(fallDur, Math.max(.12, impactTime - .16));
					const launchTime = impactTime - effFallDur;
					const initialVolleyCount = Math.min(count, Math.max(Math.min(count, 64), Math.floor(count * .52)));
					const isInitialVolley = i < initialVolleyCount;
					const summonTime = clamp(isInitialVolley ? lerp(.16, Math.max(.24, Math.min(tSummonEnd - .2, launchTime - .12)), i / Math.max(1, initialVolleyCount)) : launchTime - (.65 + rng() * .55), .04, Math.max(.04, launchTime - .1));
					const dxFromCenter = gx - cx;
					const dzFromCenter = gz - cz;
					const skySpread = isInitialVolley ? lerp(1, 1.18, rng()) : lerp(.96, 1.08, rng());
					const spawnX = cx + dxFromCenter * skySpread;
					const spawnZ = cz + dzFromCenter * skySpread;
					const spawnY = Math.max(gy + 6, skyY - 1.8 - Math.pow(rng(), .82) * spawnTierDrop);
					const ddx = gx - spawnX;
					const ddz = gz - spawnZ;
					const ddy = Math.max(6, spawnY - gy);
					const flightTiltZ = clamp(Math.atan2(ddx, ddy), -.15, .15);
					const flightTiltX = clamp(-Math.atan2(ddz, ddy), -.15, .15);
					const leanAng = rng() * Math.PI * 2;
					const leanMag = .045 + rng() * .075;
					const landTiltX = clamp(flightTiltX + Math.sin(leanAng) * leanMag, -.18, .18);
					const landTiltZ = clamp(flightTiltZ + Math.cos(leanAng) * leanMag, -.18, .18);
					const dissolveStart = tRainEnd + rng() * Math.min(.26, settings.outroDuration * .19);
					const dissolveEnd = tTotal - .14 - rng() * .08;
					const swYaw = rng() * Math.PI * 2;
					const embedDepth = .78 + rng() * .52;
					const seedVal = rng();
					const scPlan = scale * settings.swordScale;
					const matOff = i * 16;
					writeMat4Sword(settledLandMats, i, gx, gy - embedDepth * scPlan, gz, swYaw, landTiltX, landTiltZ, scPlan, scPlan, scPlan);
					writeMat4Sword(settledAuraMats, i, gx, gy - embedDepth * scPlan, gz, swYaw, landTiltX, landTiltZ, scPlan * .92, scPlan, scPlan * .92);
					const crackBaseDiam = (5.2 + seedVal * 1.45) * scPlan;
					const crackY = gy + .02 + i % 13 * .0016;
					writeMat4GroundFlat(settledCrackMats, i, gx, crackY, gz, swYaw, crackBaseDiam, crackBaseDiam);
					strikePlan.push({
						index: i,
						matOff,
						gx,
						gy,
						gz,
						spawnX,
						spawnY,
						spawnZ,
						summonTime,
						launchTime,
						impactTime,
						dissolveStart,
						dissolveEnd,
						scale,
						yaw: swYaw,
						tiltX: flightTiltX,
						tiltZ: flightTiltZ,
						landTiltX,
						landTiltZ,
						embedDepth,
						crackVariant: i % 4,
						seed: seedVal,
						tag,
						crackBaseDiam,
						crackY,
						cachedSwordScale: settings.swordScale
					});
				}
				const sorted = [...strikePlan].sort((a, b) => a.impactTime - b.impactTime);
				minImpactTime = sorted.length > 0 ? sorted[0].impactTime : 999;
				fullSchedule = sorted.map((s, order) => Object.freeze({
					hitOrder: order,
					index: s.index,
					x: Number(s.gx.toFixed(3)),
					y: Number(s.gy.toFixed(3)),
					z: Number(s.gz.toFixed(3)),
					summonTime: Number(s.summonTime.toFixed(4)),
					launchTime: Number(s.launchTime.toFixed(4)),
					impactTime: Number(s.impactTime.toFixed(4)),
					dissolveStart: Number(s.dissolveStart.toFixed(4)),
					dissolveEnd: Number(s.dissolveEnd.toFixed(4)),
					scale: Number(s.scale.toFixed(3)),
					tag: s.tag
				}));
				firedFlags = new Array(fullSchedule.length).fill(false);
				boltSeeds = [];
				for (let i = 0; i < MAX_BOLTS; i++) {
					const isDownwardLash = i >= 18;
					const ang = i / (isDownwardLash ? 10 : 18) * Math.PI * 2 + rng() * .35;
					const rFrac = isDownwardLash ? .36 + rng() * .42 : .2 + rng() * .56;
					boltSeeds.push({
						isDownwardLash,
						ang,
						rFrac,
						yOff: isDownwardLash ? -3.8 - rng() * 2.2 : -.5 - rng() * 1.9,
						len: isDownwardLash ? 7.8 + rng() * 4.4 : 8.5 + rng() * 5.2,
						pitch: isDownwardLash ? Math.PI * .44 + (rng() - .5) * .22 : (rng() - .5) * .38,
						period: .45 + rng() * .72,
						phase: rng() * 6.28,
						seed: rng()
					});
				}
				airDebrisSeeds = [];
				rimDebrisSeeds = [];
				sparkSeeds = [];
				swordMoteSeeds = [];
				skyMoteSeeds = [];
				ambMoteSeeds = [];
				maxAirDebrisEnd = 0;
				maxSparkEnd = 0;
				if (sorted.length > 0) {
					const airCount = Math.min(580, Math.max(sorted.length, Math.round(sorted.length * 2.65)));
					const rimCount = Math.min(380, Math.max(sorted.length, Math.round(sorted.length * 1.75)));
					const sparkCount = Math.min(MAX_SPARKS, Math.max(sorted.length * 2, Math.round(sorted.length * 3.45)));
					const swordMoteCount = Math.min(1040, Math.max(sorted.length * 3, Math.round(sorted.length * 4.75)));
					const tmpM = /* @__PURE__ */ new Float32Array(16);
					for (let i = 0; i < airCount; i++) {
						const src = sorted[i % sorted.length];
						const az = rng() * Math.PI * 2;
						const elev = .42 + rng() * .94;
						const spd = 8.4 + rng() * 9.8;
						const delay = rng() * .03;
						const life = .6 + rng() * .46;
						const startTime = src.impactTime + delay;
						const endTime = startTime + life;
						if (endTime > maxAirDebrisEnd) maxAirDebrisEnd = endTime;
						airDebrisSeeds.push({
							src,
							startTime,
							endTime,
							vx: Math.cos(az) * Math.cos(elev) * spd,
							vy: Math.sin(elev) * spd * 1.16,
							vz: Math.sin(az) * Math.cos(elev) * spd,
							rotSpeedX: (rng() - .5) * 14,
							rotSpeedY: (rng() - .5) * 14,
							rotSpeedZ: (rng() - .5) * 14,
							sx: .22 + rng() * .3,
							sy: .24 + rng() * .36,
							sz: .16 + rng() * .24,
							life,
							iceMix: rng() > .9 ? .88 : 0
						});
					}
					airDebrisSeeds.sort((a, b) => a.startTime - b.startTime);
					for (let i = 0; i < rimCount; i++) {
						const src = sorted[i % sorted.length];
						const az = rng() * Math.PI * 2;
						const dist = .42 + rng() * .82;
						writeMat4Sword(tmpM, 0, 0, 0, 0, az, .46 + rng() * .52, 0, 1, 1, 1);
						const bOff = i * 9;
						rimBasisArr[bOff] = tmpM[0];
						rimBasisArr[bOff + 1] = tmpM[1];
						rimBasisArr[bOff + 2] = tmpM[2];
						rimBasisArr[bOff + 3] = tmpM[4];
						rimBasisArr[bOff + 4] = tmpM[5];
						rimBasisArr[bOff + 5] = tmpM[6];
						rimBasisArr[bOff + 6] = tmpM[8];
						rimBasisArr[bOff + 7] = tmpM[9];
						rimBasisArr[bOff + 8] = tmpM[10];
						rimDebrisSeeds.push({
							src,
							ox: Math.cos(az) * dist,
							oz: Math.sin(az) * dist,
							bOff,
							sx: .34 + rng() * .28,
							sy: .4 + rng() * .34,
							sz: .18 + rng() * .16,
							iceMix: rng() > .92 ? .86 : 0
						});
					}
					rimDebrisSeeds.sort((a, b) => a.src.impactTime - b.src.impactTime);
					for (let i = 0; i < sparkCount; i++) {
						const src = sorted[i % sorted.length];
						const az = rng() * Math.PI * 2;
						const elev = .35 + rng() * 1.05;
						const spd = 8 + rng() * 10.2;
						const delay = rng() * .035;
						const life = .42 + rng() * .3;
						const startTime = src.impactTime + delay;
						const endTime = startTime + life;
						if (endTime > maxSparkEnd) maxSparkEnd = endTime;
						sparkSeeds.push({
							src,
							startTime,
							endTime,
							vx: Math.cos(az) * Math.cos(elev) * spd,
							vy: Math.sin(elev) * spd * 1.24,
							vz: Math.sin(az) * Math.cos(elev) * spd,
							life,
							len: .88 + rng() * .66
						});
					}
					sparkSeeds.sort((a, b) => a.startTime - b.startTime);
					for (let i = 0; i < swordMoteCount; i++) {
						const src = strikePlan[i % strikePlan.length];
						swordMoteSeeds.push({
							src,
							birthFrac: rng(),
							swirlA: rng() * Math.PI * 2,
							radJitter: .14 * (.15 + rng() * .85),
							riseSpeed: 2.2 + rng() * 4.2,
							driftRad: .4 + rng() * 1.55,
							life: .48 + rng() * .62,
							size: .15 + rng() * .19,
							isSliver: rng() > .36 ? 1 : 0,
							twinkleFreq: 6.5 + rng() * 11,
							phase: rng() * Math.PI * 2
						});
					}
				}
				for (let i = 0; i < 220; i++) skyMoteSeeds.push({
					ang: rng() * Math.PI * 2,
					rFrac: .2 + Math.sqrt(rng()) * .82,
					birthFrac: rng() * .72,
					riseSpeed: 1.8 + rng() * 3.2,
					driftRad: .9 + rng() * 2.1,
					life: .52 + rng() * .62,
					size: .2 + rng() * .26,
					isSliver: rng() > .44 ? 1 : 0,
					twinkleFreq: 5 + rng() * 9,
					phase: rng() * Math.PI * 2
				});
				for (let i = 0; i < 140; i++) {
					const ang = rng() * Math.PI * 2;
					const rad = Math.sqrt(rng()) * R * 1.32;
					ambMoteSeeds.push({
						x0: cx + Math.cos(ang) * rad,
						z0: cz + Math.sin(ang) * rad,
						y0: cy + rng() * settings.skyHeight,
						riseSpeed: -.95 - rng() * 1.65,
						swirlFreq: .8 + rng() * 1.4,
						size: .13 + rng() * .16,
						isSliver: rng() > .52 ? 1 : 0,
						twinkleFreq: 4.5 + rng() * 7.5,
						phase: rng() * Math.PI * 2
					});
				}
			}
			rebuildPlan();
			let elapsed = 0;
			let stopAt = null;
			let currentPhase = "starting";
			let currentStage = "summon";
			let finished = false;
			let lastEvalT = -1;
			let evalDirty = true;
			let timelineVersion = 0;
			const lifecycle = {
				get start() {
					return settings.summonDuration;
				},
				get end() {
					return settings.outroDuration;
				}
			};
			function getRainEnd() {
				const normalEnd = settings.summonDuration + settings.rainDuration;
				return stopAt !== null ? Math.min(stopAt, normalEnd) : normalEnd;
			}
			function getTotalDuration() {
				return getRainEnd() + settings.outroDuration;
			}
			function computeStage(t) {
				const t1 = settings.summonDuration;
				const t2 = getRainEnd();
				if (t >= t2 + settings.outroDuration) return "finished";
				if (t >= t2) return "outro";
				if (t >= t1) return "rain";
				return "summon";
			}
			function computePhase(t) {
				const t1 = settings.summonDuration;
				const t2 = getRainEnd();
				if (t >= t2 + settings.outroDuration) return "finished";
				if (t >= t2) return "ending";
				if (t >= t1) return "active";
				return "starting";
			}
			function getEffectiveQuality() {
				return settings.quality === "auto" ? autoQuality : settings.quality;
			}
			function syncColorsAndScale() {
				uCore.set(settings.colorCore);
				uPrimary.set(settings.colorPrimary);
				uAccent.set(settings.colorAccent);
				uSteel.set(settings.colorSteel);
				uDeep.set(settings.colorDeep);
				uCloud.set(settings.colorCloud);
				uSpark.set(settings.colorSpark);
				sharedUniforms.uIntensity.value = settings.intensity;
				crackMat.uniforms.uEnableParallax.value = getEffectiveQuality() === "low" ? 0 : 1;
				root.scale.setScalar(settings.size);
				const maxR = Math.max(settings.areaRadius * 1.55, 16);
				const halfH = settings.skyHeight * .55;
				boundingSphere.center.set(settings.targetCenter[0] * settings.size, (settings.groundY + settings.targetCenter[1] + halfH) * settings.size, settings.targetCenter[2] * settings.size);
				boundingSphere.radius = Math.hypot(maxR, halfH + 8) * settings.size;
				evalDirty = true;
			}
			syncColorsAndScale();
			function emitPhaseOrdered(nextPhase, emitCallbacks, evalVer) {
				if (nextPhase === currentPhase) return true;
				const order = [
					"starting",
					"active",
					"ending",
					"finished"
				];
				const fromIdx = order.indexOf(currentPhase);
				const toIdx = order.indexOf(nextPhase);
				if (emitCallbacks && toIdx > fromIdx && fromIdx >= 0) for (let p = fromIdx + 1; p <= toIdx; p++) {
					currentPhase = order[p];
					const listeners = [...phaseListeners];
					for (let j = 0; j < listeners.length; j++) {
						try {
							listeners[j](currentPhase);
						} catch {}
						if (disposed || timelineVersion !== evalVer) return false;
					}
				}
				else {
					currentPhase = nextPhase;
					if (emitCallbacks) {
						const listeners = [...phaseListeners];
						for (let j = 0; j < listeners.length; j++) {
							try {
								listeners[j](currentPhase);
							} catch {}
							if (disposed || timelineVersion !== evalVer) return false;
						}
					}
				}
				return !disposed && timelineVersion === evalVer;
			}
			function evaluateAt(t, emitCallbacks = false) {
				if (disposed) return;
				const evalVer = timelineVersion;
				const tSummonEnd = settings.summonDuration;
				const tRainEnd = getRainEnd();
				const tTotal = tRainEnd + settings.outroDuration;
				const clampedT = clamp(t, 0, tTotal);
				if (!emitCallbacks && !evalDirty && lastEvalT === clampedT) return;
				lastEvalT = clampedT;
				evalDirty = false;
				sharedUniforms.uTime.value = clampedT;
				const nextPhase = computePhase(clampedT);
				if (emitCallbacks && currentPhase === "starting" && nextPhase !== "starting" && clampedT >= tSummonEnd && stopAt === null) {
					if (!emitPhaseOrdered("active", true, evalVer)) return;
				}
				if (emitCallbacks) {
					const scheduleSnap = fullSchedule;
					for (let i = 0; i < scheduleSnap.length; i++) {
						if (firedFlags[i]) continue;
						const ev = scheduleSnap[i];
						if (stopAt !== null && ev.launchTime > stopAt) continue;
						if (clampedT >= ev.impactTime) {
							firedFlags[i] = true;
							tempHitVec.set(ev.x * settings.size, ev.y * settings.size, ev.z * settings.size);
							group.localToWorld(tempHitVec);
							const payload = {
								...ev,
								position: tempHitVec.clone(),
								totalSwords: scheduleSnap.length
							};
							const listeners = [...impactListeners];
							for (let j = 0; j < listeners.length; j++) {
								try {
									listeners[j](payload);
								} catch {}
								if (disposed || timelineVersion !== evalVer) return;
							}
						}
					}
				}
				currentStage = computeStage(clampedT);
				if (!emitPhaseOrdered(nextPhase, emitCallbacks, evalVer)) return;
				finished = clampedT >= tTotal;
				if (finished) {
					activeParticleCount = 0;
					group.visible = false;
					for (let i = 0; i < layerList.length; i++) layerList[i].visible = false;
					return;
				}
				group.visible = true;
				const cx = settings.targetCenter[0];
				const cy = settings.targetCenter[1] + settings.groundY;
				const cz = settings.targetCenter[2];
				const skyY = cy + settings.skyHeight;
				const R = settings.areaRadius;
				const arrayRadius = Math.max(6.5, R * 1.32);
				const skyScaleY = clamp(settings.skyHeight / 40, .55, 2.5);
				const swordScale = settings.swordScale;
				const effQuality = getEffectiveQuality();
				const qualityMul = effQuality === "low" ? .42 : effQuality === "medium" ? .68 : 1;
				const density = settings.density * qualityMul;
				const open01 = easeOutCubic(clamp(clampedT / .72, 0, 1));
				const outro01 = clamp((clampedT - tRainEnd) / Math.max(.1, settings.outroDuration), 0, 1);
				const skyWipe01 = clamp(outro01 / .88, 0, 1);
				const cloudFadeOut = 1 - smoothstep(.14, .94, outro01);
				const cloudFadeIn = smoothstep(0, .55, clampedT);
				const arrayVisible = skyWipe01 < .995 && clampedT > .01;
				skyArrayMainDisc.visible = arrayVisible;
				skyArrayInnerMandala.visible = arrayVisible;
				skyArrayDepthRings.visible = arrayVisible;
				if (arrayVisible) {
					const arrayDiameter = arrayRadius * 2 * (.24 + .76 * easeOutBack(clamp(clampedT / .68, 0, 1)));
					const fadeAll = smoothstep(0, .25, clampedT) * (1 - smoothstep(.84, .99, skyWipe01));
					skyArrayMainDisc.position.set(cx, skyY, cz);
					skyArrayMainDisc.scale.set(arrayDiameter, arrayDiameter, 1);
					skyArrayMat.uniforms.uOpenProgress.value = open01;
					skyArrayMat.uniforms.uWipeProgress.value = skyWipe01;
					skyArrayMat.uniforms.uOpacity.value = fadeAll;
					const innerDiam = arrayDiameter * .62;
					skyArrayInnerMandala.position.set(cx, skyY - 1.55 * skyScaleY, cz);
					skyArrayInnerMandala.scale.set(innerDiam, innerDiam, 1);
					skyInnerMandalaMat.uniforms.uOpenProgress.value = easeOutCubic(clamp((clampedT - .14) / .65, 0, 1));
					skyInnerMandalaMat.uniforms.uWipeProgress.value = skyWipe01;
					skyInnerMandalaMat.uniforms.uOpacity.value = fadeAll * .86;
					skyArrayDepthRings.position.set(cx, skyY, cz);
					const depthScale = arrayRadius * (.32 + .68 * open01);
					skyArrayDepthRings.scale.set(depthScale, skyScaleY, depthScale);
					skyArrayDepthRings.rotation.y = -clampedT * .2;
					skyDepthRingsMat.uniforms.uWipeProgress.value = skyWipe01;
					skyDepthRingsMat.uniforms.uOpacity.value = smoothstep(.08, .45, clampedT) * (1 - smoothstep(.78, .98, skyWipe01));
				}
				const cloudOp = cloudFadeIn * cloudFadeOut;
				skyVortexClouds.visible = cloudOp > .005;
				if (skyVortexClouds.visible) {
					skyVortexClouds.position.set(cx, skyY + .55 * skyScaleY, cz);
					const vortexScale = arrayRadius * (.82 + .18 * open01);
					skyVortexClouds.scale.set(vortexScale, skyScaleY, vortexScale);
					skyVortexClouds.rotation.y = clampedT * .045;
					stormVortexMat.uniforms.uOpacity.value = cloudOp;
				}
				skyCloudSea.visible = cloudOp > .005 && density > .05;
				if (skyCloudSea.visible) {
					skyCloudSea.position.set(cx, cy, cz);
					const seaScale = R * (.9 + .1 * open01);
					skyCloudSea.scale.set(seaScale, 1, seaScale);
					skyCloudSea.rotation.y = clampedT * .02;
					cloudSeaMat.uniforms.uSkyHeight.value = settings.skyHeight;
					cloudSeaMat.uniforms.uOpacity.value = cloudOp * (.55 + .45 * density);
				}
				const veilOp = smoothstep(.35, 1.4, clampedT) * (1 - smoothstep(0, .55, outro01));
				skyPressureVeil.visible = veilOp > .005;
				if (skyPressureVeil.visible) {
					skyPressureVeil.position.set(cx, cy, cz);
					const vr = arrayRadius / 20.5;
					skyPressureVeil.scale.set(vr, settings.skyHeight, vr);
					const barrageRamp = lerp(.55, .92, smoothstep(tSummonEnd - .18, tSummonEnd + .25, clampedT));
					pressureVeilMat.uniforms.uOpacity.value = veilOp * barrageRamp;
				}
				let nBolts = 0;
				if (clampedT > .14 && clampedT < tRainEnd + .35) {
					const bMat = skyLightningArcs.instanceMatrix.array;
					const globalBoltFade = smoothstep(.14, .48, clampedT) * (1 - smoothstep(tRainEnd - .12, tRainEnd + .35, clampedT));
					const boltScaleFactor = clamp(arrayRadius / 39.6, .45, 2.6) * 1.45;
					const boltBudget = Math.max(8, Math.round(MAX_BOLTS * (.45 + .55 * density)));
					for (let i = 0; i < boltBudget; i++) {
						const bs = boltSeeds[i];
						const cycle = (clampedT / bs.period + bs.phase) % 1;
						if (cycle > .44) continue;
						const flashEnv = Math.sin(cycle / .44 * Math.PI);
						const flicker = .72 + .28 * Math.sin(clampedT * 52 + bs.phase * 10);
						const ang = bs.ang + clampedT * .12;
						const rad = arrayRadius * bs.rFrac;
						const px = cx + Math.cos(ang) * rad;
						const pz = cz + Math.sin(ang) * rad;
						const py = skyY + bs.yOff * skyScaleY;
						const halfL = bs.len * .5 * boltScaleFactor;
						writeMat4Sword(bMat, nBolts, px, py, pz, ang + .9, bs.pitch, bs.isDownwardLash ? .35 : .12, halfL, halfL * .9, halfL * .9);
						const o4 = nBolts * 4;
						boltStateArr[o4] = flashEnv * globalBoltFade * .95;
						boltStateArr[o4 + 1] = flicker;
						nBolts++;
					}
				}
				commitInstanced(skyLightningArcs, nBolts, boltStateAttr);
				let rCount = 0;
				if (clampedT > .26 && skyWipe01 < .96) {
					const rMat = skySummonRingSwords.instanceMatrix.array;
					for (let i = 0; i < RING_SWORDS; i++) {
						const frac = i / RING_SWORDS;
						const birthT = .26 + frac * .88;
						const app = smoothstep(birthT, birthT + .3, clampedT);
						if (app <= .004) continue;
						const wipeDis = clamp((skyWipe01 * 1.3 - frac * .36) / .64, 0, 1);
						if (wipeDis >= .995) continue;
						const ang = frac * Math.PI * 2 + clampedT * .18;
						const rad = arrayRadius * .8;
						const px = cx + Math.cos(ang) * rad;
						const pz = cz + Math.sin(ang) * rad;
						const py = skyY - .35 + Math.sin(clampedT * 2.2 + i) * .18;
						const dirX = -Math.cos(ang) * .94;
						const dirY = .34;
						const dirZ = -Math.sin(ang) * .94;
						const sc = 1.05 * swordScale * (.55 + .45 * app);
						writeMat4AlignY(rMat, rCount, px, py, pz, dirX, dirY, dirZ, sc, sc, sc);
						const o4 = rCount * 4;
						ringSwordStateArr[o4] = app;
						ringSwordStateArr[o4 + 1] = wipeDis;
						ringSwordStateArr[o4 + 2] = 1.15;
						ringSwordStateArr[o4 + 3] = frac;
						rCount++;
					}
				}
				commitInstanced(skySummonRingSwords, rCount, ringSwordStateAttr);
				let nRainSwords = 0;
				let nPortals = 0;
				let nAuras = 0;
				let nStreaks = 0;
				let nFlashes = 0;
				let nCrowns = 0;
				let nRipples = 0;
				let nArcs = 0;
				let nCracks = 0;
				const rainMatArr = rainSwords3D.instanceMatrix.array;
				const portalMatArr = miniSummonPortals.instanceMatrix.array;
				const auraMatArr = swordAuraBlades.instanceMatrix.array;
				const streakMatArr = flightStreakBeams.instanceMatrix.array;
				const flashMatArr = impactCoreFlashes.instanceMatrix.array;
				const crownMatArr = impactShockCrowns3D.instanceMatrix.array;
				const rippleMatArr = groundShockRipples.instanceMatrix.array;
				const arcMatArr = impactSlashArcs.instanceMatrix.array;
				const crackMatArr = groundImpactCracks.instanceMatrix.array;
				for (let i = 0; i < strikePlan.length; i++) {
					const sw = strikePlan[i];
					if (stopAt !== null && sw.summonTime > stopAt) continue;
					if (clampedT < sw.summonTime - .14) continue;
					const abortedBeforeLaunch = stopAt !== null && sw.launchTime > stopAt;
					const swDissolveStart = stopAt !== null ? tRainEnd + sw.seed * Math.min(.24, settings.outroDuration * .18) : sw.dissolveStart;
					const swDissolveEnd = stopAt !== null ? tTotal - .12 - sw.seed * .08 : sw.dissolveEnd;
					const portalEnd = abortedBeforeLaunch ? tRainEnd + .18 : sw.launchTime + .22;
					const portalLife = Math.max(.18, portalEnd - (sw.summonTime - .12));
					const pAge = clampedT - (sw.summonTime - .12);
					if (pAge >= 0 && pAge <= portalLife && nPortals < 360) {
						const pIn = smoothstep(0, .16, pAge);
						const pOp = pIn * (1 - smoothstep(portalLife - .22, portalLife, pAge)) * .78;
						if (pOp > .01) {
							const pSize = (2.25 + .55 * pIn) * sw.scale * swordScale;
							writeMat4GroundFlat(portalMatArr, nPortals, sw.spawnX, sw.spawnY + 3.9 * sw.scale * swordScale, sw.spawnZ, 0, pSize, pSize);
							const o = nPortals * 4;
							miniPortalStateArr[o] = pOp;
							miniPortalStateArr[o + 1] = clampedT * 2.2 + sw.seed * 6.28;
							miniPortalStateArr[o + 2] = abortedBeforeLaunch ? 0 : clamp(1 - Math.abs(clampedT - sw.launchTime) * 6.5, 0, 1);
							nPortals++;
						}
					}
					if (clampedT < sw.summonTime) continue;
					const dissolve01 = clamp((clampedT - swDissolveStart) / Math.max(.1, swDissolveEnd - swDissolveStart), 0, 1);
					if (dissolve01 >= .998) continue;
					const appear01 = easeOutCubic(clamp((clampedT - sw.summonTime) / .3, 0, 1));
					const sc = sw.scale * swordScale;
					let px, py, pz, curTiltX = sw.tiltX, curTiltZ = sw.tiltZ, energy = .65;
					let flightProgress = -1;
					let useSettledMat = false;
					if (abortedBeforeLaunch || clampedT < sw.launchTime) {
						const hoverBob = Math.sin(clampedT * 3.6 + sw.seed * 20) * .18;
						const pullback = abortedBeforeLaunch ? 0 : smoothstep(sw.launchTime - .12, sw.launchTime, clampedT) * .9;
						px = sw.spawnX;
						py = sw.spawnY + hoverBob + pullback;
						pz = sw.spawnZ;
						energy = .65 + (abortedBeforeLaunch ? 0 : smoothstep(sw.launchTime - .2, sw.launchTime, clampedT) * .78);
					} else if (clampedT < sw.impactTime) {
						const fRaw = clamp((clampedT - sw.launchTime) / Math.max(.05, sw.impactTime - sw.launchTime), 0, 1);
						const fEase = lerp(fRaw, easeInQuad(fRaw), .56);
						flightProgress = fRaw;
						px = lerp(sw.spawnX, sw.gx, fEase);
						py = lerp(sw.spawnY + .9, sw.gy - sw.embedDepth * sc, fEase);
						pz = lerp(sw.spawnZ, sw.gz, fEase);
						curTiltX = lerp(sw.tiltX, sw.landTiltX, fRaw);
						curTiltZ = lerp(sw.tiltZ, sw.landTiltZ, fRaw);
						energy = 1.38;
						if (nStreaks < MAX_STREAKS) {
							const trailH = (4.2 + fRaw * 6.6) * settings.trailLength * sc;
							const trailW = (.56 + (1 - fRaw) * .22) * sc;
							writeMat4Sword(streakMatArr, nStreaks, px, py + 1 * sc, pz, sw.yaw, curTiltX, curTiltZ, trailW, trailH, trailW);
							const o = nStreaks * 4;
							streakStateArr[o] = .42 + .46 * smoothstep(0, .18, fRaw);
							streakStateArr[o + 1] = sw.gy;
							streakStateArr[o + 2] = .92;
							streakStateArr[o + 3] = sw.seed;
							nStreaks++;
						}
					} else {
						const dtHit = clampedT - sw.impactTime;
						if (dtHit > .35 && sw.cachedSwordScale === swordScale) {
							useSettledMat = true;
							energy = dtHit < 2.2 ? .54 + Math.exp(-dtHit * 3.8) * .9 : .54;
						} else {
							const quake = dtHit < .35 ? Math.exp(-dtHit * 20) * Math.sin(dtHit * 74) * .042 : 0;
							curTiltX = sw.landTiltX + quake * .6;
							curTiltZ = sw.landTiltZ + quake;
							px = sw.gx;
							py = sw.gy - sw.embedDepth * sc;
							pz = sw.gz;
							energy = .54 + Math.exp(-dtHit * 3.8) * .9;
						}
						if (dtHit < MAX_IMPACT_TRANSIENT_DUR) {
							if (dtHit < GEYSER_DUR && nStreaks < MAX_STREAKS) {
								const gAge = dtHit / GEYSER_DUR;
								const sFade = Math.pow(1 - gAge, 1.55);
								const trailH = (7.2 * sFade + 2) * settings.trailLength * sc;
								const trailW = (.72 * sFade + .16) * sc;
								writeMat4Sword(streakMatArr, nStreaks, sw.gx, sw.gy + .05, sw.gz, sw.yaw, sw.landTiltX * .3, sw.landTiltZ * .3, trailW, trailH, trailW);
								const o = nStreaks * 4;
								streakStateArr[o] = sFade * .78;
								streakStateArr[o + 1] = sw.gy;
								streakStateArr[o + 2] = .9;
								streakStateArr[o + 3] = sw.seed;
								nStreaks++;
							}
							if (dtHit < FLASH_DUR && nFlashes < 360) {
								const fAge = dtHit / FLASH_DUR;
								const fAlpha = Math.pow(1 - fAge, 1.75);
								const fSize = (2.25 + fAge * 3.25) * sc;
								writeMat4RotY(flashMatArr, nFlashes, sw.gx, sw.gy + .48 * sc, sw.gz, sw.yaw, fSize, fSize * 1.45, fSize);
								const o = nFlashes * 4;
								flashStateArr[o] = fAlpha;
								flashStateArr[o + 1] = sw.gy;
								flashStateArr[o + 2] = 0;
								flashStateArr[o + 3] = sw.seed;
								nFlashes++;
							}
							if (dtHit < CROWN_DUR && nCrowns < MAX_CROWNS) {
								const cAge = dtHit / CROWN_DUR;
								const cEase = easeOutQuart(cAge);
								const cRad = (.78 + cEase * 2.75) * sc;
								const cH = (1.15 + cEase * 2.65) * sc;
								const cAlpha = Math.pow(1 - cAge, 1.32) * .82;
								writeMat4RotY(crownMatArr, nCrowns, sw.gx, sw.gy + .02, sw.gz, sw.yaw + cAge * 1.35, cRad, cH, cRad);
								const o = nCrowns * 4;
								crownStateArr[o] = cAlpha;
								crownStateArr[o + 1] = cAge;
								crownStateArr[o + 2] = 0;
								crownStateArr[o + 3] = sw.seed;
								nCrowns++;
							}
							if (dtHit < RIPPLE_DUR && nRipples < MAX_RIPPLES) {
								const rAge = dtHit / RIPPLE_DUR;
								const rMax = (5.2 + sw.seed * 1.55) * sc;
								const rRad = .65 * sc + easeOutQuart(rAge) * rMax;
								const rAlpha = (1 - smoothstep(.16, 1, rAge)) * .8;
								writeMat4GroundFlat(rippleMatArr, nRipples, sw.gx, sw.gy + .056 + sw.index % 7 * .004, sw.gz, sw.yaw, rRad, rRad);
								const o = nRipples * 4;
								rippleStateArr[o] = rAlpha;
								rippleStateArr[o + 1] = rAge;
								rippleStateArr[o + 2] = 0;
								rippleStateArr[o + 3] = sw.seed;
								nRipples++;
							}
							if (dtHit < ARC_DUR && nArcs < MAX_ARCS) {
								const aAge = dtHit / ARC_DUR;
								const aRad = (1.1 + easeOutCubic(aAge) * 3.15) * sc;
								const spinDir = sw.index % 2 === 0 ? 1 : -1;
								const rotSpin = sw.yaw + aAge * spinDir * 6.4;
								const tiltX = (sw.seed - .5) * .24;
								const tiltZ = (sw.seed * 1.7 % 1 - .5) * .22;
								const arcY = sw.gy + (.58 + aAge * .62) * sc;
								writeMat4Sword(arcMatArr, nArcs, sw.gx, arcY, sw.gz, rotSpin, tiltX, tiltZ, aRad, aRad * .82, aRad);
								const o = nArcs * 4;
								arcStateArr[o] = (1 - smoothstep(.18, 1, aAge)) * .84;
								arcStateArr[o + 1] = aAge;
								arcStateArr[o + 2] = sw.gy;
								arcStateArr[o + 3] = sw.seed;
								nArcs++;
							}
						}
						if (nCracks < 360) {
							const crackFade = 1 - smoothstep(0, .64, dissolve01);
							if (crackFade > .005) {
								if (dtHit >= .1) copyMat4Flat(crackMatArr, nCracks, settledCrackMats, sw.matOff);
								else {
									const crackScale = sw.crackBaseDiam * (.45 + .55 * easeOutCubic(dtHit / .1));
									writeMat4GroundFlat(crackMatArr, nCracks, sw.gx, sw.crackY, sw.gz, sw.yaw, crackScale, crackScale);
								}
								const thermalHeat = (.24 + .76 * Math.exp(-dtHit * 2)) * (1 - smoothstep(0, .44, dissolve01));
								const o = nCracks * 4;
								crackStateArr[o] = crackFade * .94;
								crackStateArr[o + 1] = thermalHeat;
								crackStateArr[o + 2] = sw.crackVariant;
								crackStateArr[o + 3] = sw.yaw;
								nCracks++;
							}
						}
					}
					if (useSettledMat) copyMat4Flat(rainMatArr, nRainSwords, settledLandMats, sw.matOff);
					else writeMat4Sword(rainMatArr, nRainSwords, px, py, pz, sw.yaw, curTiltX, curTiltZ, sc, sc, sc);
					const o4 = nRainSwords * 4;
					rainSwordStateArr[o4] = appear01;
					rainSwordStateArr[o4 + 1] = dissolve01;
					rainSwordStateArr[o4 + 2] = energy;
					rainSwordStateArr[o4 + 3] = sw.seed;
					rainGroundYArr[nRainSwords] = sw.gy;
					nRainSwords++;
					if (nAuras < 360 && dissolve01 < .96) {
						const auraOp = appear01 * (flightProgress >= 0 ? .76 : .42);
						if (useSettledMat) copyMat4Flat(auraMatArr, nAuras, settledAuraMats, sw.matOff);
						else writeMat4Sword(auraMatArr, nAuras, px, py, pz, sw.yaw, curTiltX, curTiltZ, sc * .92, sc, sc * .92);
						const oa = nAuras * 4;
						auraStateArr[oa] = auraOp;
						auraStateArr[oa + 1] = dissolve01;
						auraStateArr[oa + 2] = flightProgress >= 0 ? 1 : .36;
						auraStateArr[oa + 3] = sw.seed;
						auraGroundYArr[nAuras] = sw.gy;
						nAuras++;
					}
				}
				commitInstanced(rainSwords3D, nRainSwords, rainSwordStateAttr, rainGroundYAttr, 1);
				commitInstanced(miniSummonPortals, nPortals, miniPortalStateAttr);
				commitInstanced(swordAuraBlades, nAuras, auraStateAttr, auraGroundYAttr, 1);
				commitInstanced(flightStreakBeams, nStreaks, streakStateAttr);
				commitInstanced(impactCoreFlashes, nFlashes, flashStateAttr);
				commitInstanced(impactShockCrowns3D, nCrowns, crownStateAttr);
				commitInstanced(groundShockRipples, nRipples, rippleStateAttr);
				commitInstanced(impactSlashArcs, nArcs, arcStateAttr);
				commitInstanced(groundImpactCracks, nCracks, crackStateAttr);
				let nDebris = 0;
				if (clampedT >= minImpactTime) {
					const debrisMatArr = impactDebrisRocks.instanceMatrix.array;
					const densityRatio = .45 + .55 * density;
					const airBudget = Math.min(airDebrisSeeds.length, Math.round(airDebrisSeeds.length * densityRatio));
					const rimBudget = Math.min(rimDebrisSeeds.length, Math.round(rimDebrisSeeds.length * densityRatio));
					if (clampedT <= maxAirDebrisEnd) {
						const gravRock = 27.5;
						for (let i = 0; i < airBudget && nDebris < MAX_DEBRIS; i++) {
							const db = airDebrisSeeds[i];
							if (db.startTime > clampedT) break;
							if (clampedT > db.endTime) continue;
							const sw = db.src;
							if (stopAt !== null && sw.launchTime > stopAt) continue;
							const dt = clampedT - db.startTime;
							const py = sw.gy + .16 + db.vy * dt - .5 * gravRock * dt * dt;
							if (py < sw.gy - .15) continue;
							const age = dt / db.life;
							const scAir = (1 - smoothstep(.68, 1, age)) * sw.scale * swordScale;
							if (scAir <= .02) continue;
							writeMat4Sword(debrisMatArr, nDebris, sw.gx + db.vx * dt, py, sw.gz + db.vz * dt, db.rotSpeedY * dt, db.rotSpeedX * dt, db.rotSpeedZ * dt, db.sx * scAir, db.sy * scAir, db.sz * scAir);
							const o = nDebris * 4;
							debrisStateArr[o] = 1;
							debrisStateArr[o + 1] = db.iceMix;
							debrisStateArr[o + 2] = 1 - age;
							nDebris++;
						}
					}
					for (let i = 0; i < rimBudget && nDebris < MAX_DEBRIS; i++) {
						const db = rimDebrisSeeds[i];
						const sw = db.src;
						if (sw.impactTime > clampedT) break;
						if (stopAt !== null && sw.launchTime > stopAt) continue;
						const dtHit = clampedT - sw.impactTime;
						const swDissolveStart = stopAt !== null ? tRainEnd + sw.seed * Math.min(.24, settings.outroDuration * .18) : sw.dissolveStart;
						const swDissolveEnd = stopAt !== null ? tTotal - .12 - sw.seed * .08 : sw.dissolveEnd;
						const dissolve01 = clamp((clampedT - swDissolveStart) / Math.max(.1, swDissolveEnd - swDissolveStart), 0, 1);
						if (dissolve01 >= .82) continue;
						const pop = dtHit < .1 ? easeOutBack(dtHit / .1) : 1;
						const fade = dissolve01 > .25 ? 1 - smoothstep(.25, .82, dissolve01) : 1;
						const scSw = sw.scale * swordScale;
						const scRim = pop * fade * scSw;
						if (scRim <= .02) continue;
						writeMat4BasisFlat(debrisMatArr, nDebris, sw.gx + db.ox * scSw, sw.gy + .06 * scRim, sw.gz + db.oz * scSw, rimBasisArr, db.bOff, db.sx * scRim, db.sy * scRim, db.sz * scRim);
						const o = nDebris * 4;
						debrisStateArr[o] = 1;
						debrisStateArr[o + 1] = db.iceMix;
						debrisStateArr[o + 2] = dtHit < 2.2 ? Math.exp(-dtHit * 2.5) : 0;
						nDebris++;
					}
				}
				commitInstanced(impactDebrisRocks, nDebris, debrisStateAttr);
				let nSparks = 0;
				if (clampedT >= minImpactTime && clampedT <= maxSparkEnd) {
					const sparkMatArr = impactSparks.instanceMatrix.array;
					const sparkBudget = Math.min(sparkSeeds.length, Math.round(sparkSeeds.length * (.45 + .55 * density)));
					const gravity = 21.5;
					for (let i = 0; i < sparkBudget && nSparks < MAX_SPARKS; i++) {
						const sp = sparkSeeds[i];
						if (sp.startTime > clampedT) break;
						if (clampedT > sp.endTime) continue;
						const sw = sp.src;
						if (stopAt !== null && sw.launchTime > stopAt) continue;
						const dt = clampedT - sp.startTime;
						const py = sw.gy + .14 + sp.vy * dt - .5 * gravity * dt * dt;
						if (py < sw.gy - .05) continue;
						const age = dt / sp.life;
						const vy = sp.vy - gravity * dt;
						const scSp = sw.scale * swordScale;
						const len = sp.len * (.55 + .65 * scSp) * (1 - age * .5);
						const w = (.72 + .42 * scSp) * (1 - age * .4);
						writeMat4AlignY(sparkMatArr, nSparks, sw.gx + sp.vx * dt, py, sw.gz + sp.vz * dt, sp.vx, vy, sp.vz, w, len, w);
						const o = nSparks * 4;
						sparkStateArr[o] = Math.pow(1 - age, 1.35);
						sparkStateArr[o + 1] = 1 - age;
						nSparks++;
					}
				}
				commitInstanced(impactSparks, nSparks, sparkStateAttr);
				let nMotes = 0;
				const moteRatio = .42 + .58 * density;
				const driftAmp = settings.dissolveDrift;
				const inOutro = clampedT >= tRainEnd;
				const globalEndFade = inOutro ? 1 - smoothstep(tTotal - .22, tTotal - .01, clampedT) : 1;
				if (inOutro && globalEndFade > .005) {
					const swordEnd = Math.min(swordMoteSeeds.length, Math.round(swordMoteSeeds.length * moteRatio));
					for (let i = 0; i < swordEnd && nMotes < MAX_MOTES; i++) {
						const mt = swordMoteSeeds[i];
						const sw = mt.src;
						if (!sw || stopAt !== null && sw.summonTime > stopAt) continue;
						const swDissolveStart = stopAt !== null ? tRainEnd + sw.seed * Math.min(.24, settings.outroDuration * .18) : sw.dissolveStart;
						const swDissolveEnd = stopAt !== null ? tTotal - .12 - sw.seed * .08 : sw.dissolveEnd;
						const dSpan = Math.max(.1, swDissolveEnd - swDissolveStart);
						const ageSec = clampedT - (swDissolveStart + mt.birthFrac * dSpan * .9);
						if (ageSec < 0 || ageSec > mt.life) continue;
						const age01 = ageSec / mt.life;
						const sc = sw.scale * swordScale;
						const isHoveringAborted = stopAt !== null && sw.launchTime > stopAt;
						const baseX = isHoveringAborted ? sw.spawnX : sw.gx;
						const baseZ = isHoveringAborted ? sw.spawnZ : sw.gz;
						const startY = isHoveringAborted ? sw.spawnY + (1 - mt.birthFrac) * 5.02 * sc : Math.max(sw.gy + .08, sw.gy - sw.embedDepth * sc + (1 - mt.birthFrac) * 5.02 * sc);
						const swirl = mt.swirlA + ageSec * 2.5;
						const radial = mt.radJitter + easeOutCubic(age01) * mt.driftRad * driftAmp;
						const o = nMotes * 4;
						motePosSizeArr[o] = baseX + Math.cos(swirl) * radial;
						motePosSizeArr[o + 1] = startY + ageSec * mt.riseSpeed * driftAmp;
						motePosSizeArr[o + 2] = baseZ + Math.sin(swirl) * radial;
						motePosSizeArr[o + 3] = mt.size * (.65 + .58 * Math.sin(age01 * Math.PI));
						moteStateArr[o] = Math.sin(age01 * Math.PI) * globalEndFade * .96;
						moteStateArr[o + 1] = .5 + .5 * Math.sin(clampedT * mt.twinkleFreq + mt.phase);
						moteStateArr[o + 2] = mt.isSliver;
						moteStateArr[o + 3] = mt.phase + ageSec * 1.6;
						nMotes++;
					}
					const skyCount = Math.min(skyMoteSeeds.length, Math.round(skyMoteSeeds.length * moteRatio));
					for (let i = 0; i < skyCount && nMotes < MAX_MOTES; i++) {
						const mt = skyMoteSeeds[i];
						const ageSec = clampedT - (tRainEnd + mt.birthFrac * settings.outroDuration * .85);
						if (ageSec < 0 || ageSec > mt.life) continue;
						const age01 = ageSec / mt.life;
						const r = mt.rFrac * arrayRadius + age01 * mt.driftRad * driftAmp;
						const ang = mt.ang + ageSec * .42;
						const o = nMotes * 4;
						motePosSizeArr[o] = cx + Math.cos(ang) * r;
						motePosSizeArr[o + 1] = skyY - .35 + ageSec * mt.riseSpeed * driftAmp;
						motePosSizeArr[o + 2] = cz + Math.sin(ang) * r;
						motePosSizeArr[o + 3] = mt.size * (.6 + .55 * Math.sin(age01 * Math.PI));
						moteStateArr[o] = Math.sin(age01 * Math.PI) * globalEndFade * .88;
						moteStateArr[o + 1] = .5 + .5 * Math.sin(clampedT * mt.twinkleFreq + mt.phase);
						moteStateArr[o + 2] = mt.isSliver;
						moteStateArr[o + 3] = mt.phase + ageSec * 1.4;
						nMotes++;
					}
				}
				const ambFade = smoothstep(.15, .8, clampedT) * (1 - smoothstep(tRainEnd - .1, tTotal - .25, clampedT));
				if (ambFade > .005) {
					const span = settings.skyHeight + 1;
					const ambCount = Math.min(ambMoteSeeds.length, Math.round(ambMoteSeeds.length * moteRatio));
					for (let i = 0; i < ambCount && nMotes < MAX_MOTES; i++) {
						const mt = ambMoteSeeds[i];
						const yWrapped = cy + ((mt.y0 - cy + clampedT * mt.riseSpeed) % span + span) % span;
						const o = nMotes * 4;
						motePosSizeArr[o] = mt.x0 + Math.sin(clampedT * mt.swirlFreq + mt.phase) * 1.1;
						motePosSizeArr[o + 1] = yWrapped;
						motePosSizeArr[o + 2] = mt.z0 + Math.cos(clampedT * mt.swirlFreq * .9 + mt.phase) * 1.1;
						motePosSizeArr[o + 3] = mt.size;
						moteStateArr[o] = ambFade * .62;
						moteStateArr[o + 1] = .5 + .5 * Math.sin(clampedT * mt.twinkleFreq + mt.phase);
						moteStateArr[o + 2] = mt.isSliver;
						moteStateArr[o + 3] = mt.phase + clampedT * .8;
						nMotes++;
					}
				}
				moteGeo.instanceCount = nMotes;
				dissolveSpiritMotes.visible = nMotes > 0;
				if (nMotes > 0) {
					markAttrUpload(motePosSizeAttr, nMotes * 4);
					markAttrUpload(moteStateAttr, nMotes * 4);
				}
				activeParticleCount = nDebris + nSparks + nMotes;
			}
			evaluateAt(0, false);
			const api = {
				group,
				layers,
				lifecycle,
				settings,
				get duration() {
					return getTotalDuration();
				},
				get elapsed() {
					return elapsed;
				},
				get phase() {
					return currentPhase;
				},
				get stage() {
					return currentStage;
				},
				get finished() {
					return finished;
				},
				get boundingSphere() {
					return boundingSphere;
				},
				getActiveParticleCount() {
					return activeParticleCount;
				},
				getImpactSchedule() {
					return fullSchedule;
				},
				setStrikes(strikesArray) {
					if (disposed) return api;
					timelineVersion++;
					customStrikes = sanitizeStrikes(strikesArray);
					rebuildPlan();
					syncFiredFlags(elapsed);
					evalDirty = true;
					evaluateAt(elapsed, false);
					return api;
				},
				setGroundHeightFn(fn) {
					if (disposed) return api;
					timelineVersion++;
					groundHeightFn = typeof fn === "function" ? fn : null;
					rebuildPlan();
					syncFiredFlags(elapsed);
					evalDirty = true;
					evaluateAt(elapsed, false);
					return api;
				},
				onImpact(listener) {
					if (typeof listener === "function") impactListeners.add(listener);
					return () => impactListeners.delete(listener);
				},
				onPhaseChange(listener) {
					if (typeof listener === "function") phaseListeners.add(listener);
					return () => phaseListeners.delete(listener);
				},
				setOptions(partial = {}) {
					if (disposed) return api;
					timelineVersion++;
					const wasFinished = finished;
					const p = partial && typeof partial === "object" ? partial : {};
					const merged = {
						...settings,
						...p
					};
					if (p.colorPrimary === void 0 && p.color !== void 0) merged.colorPrimary = p.color;
					const next = normalizeXianxiaSwordRainOptions(merged);
					const needsPlanRebuild = next.swordCount !== settings.swordCount || next.areaRadius !== settings.areaRadius || next.innerRadius !== settings.innerRadius || next.landingPattern !== settings.landingPattern || next.timingMode !== settings.timingMode || next.fallOrder !== settings.fallOrder || next.skyHeight !== settings.skyHeight || next.groundY !== settings.groundY || next.summonDuration !== settings.summonDuration || next.rainDuration !== settings.rainDuration || next.outroDuration !== settings.outroDuration || next.fallDuration !== settings.fallDuration || next.seed !== settings.seed || next.targetCenter[0] !== settings.targetCenter[0] || next.targetCenter[1] !== settings.targetCenter[1] || next.targetCenter[2] !== settings.targetCenter[2];
					const needsScaleRebake = !needsPlanRebuild && next.swordScale !== settings.swordScale;
					Object.assign(settings, next);
					syncColorsAndScale();
					if (needsPlanRebuild) {
						rebuildPlan();
						syncFiredFlags(elapsed);
					} else if (needsScaleRebake) rebakeSwordScaleCaches();
					const tTotal = getTotalDuration();
					if (wasFinished) {
						elapsed = tTotal;
						finished = true;
					} else if (elapsed > tTotal) elapsed = tTotal;
					evalDirty = true;
					evaluateAt(elapsed, false);
					return api;
				},
				cancel() {
					if (disposed || finished) return api;
					const normalRainEnd = settings.summonDuration + settings.rainDuration;
					if (stopAt === null && elapsed < normalRainEnd) {
						timelineVersion++;
						stopAt = elapsed;
						evalDirty = true;
						evaluateAt(elapsed, true);
					}
					return api;
				},
				seek(seconds) {
					if (disposed || typeof seconds !== "number" || !Number.isFinite(seconds)) return api;
					timelineVersion++;
					stopAt = null;
					const targetT = clamp(seconds, 0, getTotalDuration());
					syncFiredFlags(targetT);
					elapsed = targetT;
					evalDirty = true;
					evaluateAt(elapsed, false);
					return api;
				},
				setTime(seconds) {
					return api.seek(seconds);
				},
				update(dtSeconds) {
					if (disposed || finished || typeof dtSeconds !== "number" || !(dtSeconds > 0) || !Number.isFinite(dtSeconds)) return api;
					timelineVersion++;
					const tTotal = getTotalDuration();
					const next = elapsed + dtSeconds * settings.speed;
					elapsed = next >= tTotal ? tTotal : next;
					evaluateAt(elapsed, true);
					return api;
				},
				reset(resetOptions) {
					if (disposed) return api;
					timelineVersion++;
					stopAt = null;
					if (resetOptions && typeof resetOptions === "object" && typeof resetOptions.variationSeed === "number" && Number.isFinite(resetOptions.variationSeed) && resetOptions.variationSeed >= 1) {
						const nextSeed = Math.floor(finiteRange(resetOptions.variationSeed, 1, 2147483647, settings.seed));
						if (nextSeed !== settings.seed) {
							settings.seed = nextSeed;
							rebuildPlan();
						}
					}
					elapsed = 0;
					finished = false;
					currentPhase = "starting";
					currentStage = "summon";
					evalDirty = true;
					for (let i = 0; i < firedFlags.length; i++) firedFlags[i] = false;
					evaluateAt(0, false);
					return api;
				},
				replay() {
					return api.reset();
				},
				async prewarm(renderer, cameraArg, sceneArg) {
					if (disposed || !renderer || !cameraArg) return false;
					const swapped = Boolean(cameraArg.isScene && sceneArg && sceneArg.isCamera);
					const camera = swapped ? sceneArg : cameraArg;
					const scene = swapped ? cameraArg : sceneArg;
					const startVersion = timelineVersion;
					const savedT = elapsed;
					const savedVis = group.visible;
					const savedPhase = currentPhase;
					const savedStage = currentStage;
					const savedFinished = finished;
					let tmpScene = null;
					let prevParent = null;
					try {
						const targetScene = scene || (() => {
							tmpScene = new three.Scene();
							prevParent = group.parent;
							tmpScene.add(group);
							return tmpScene;
						})();
						const compilePass = async () => {
							if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
							else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
						};
						const dur = getTotalDuration();
						const impactProbeT = fullSchedule.length > 0 ? clamp(minImpactTime + .06, .1, Math.max(.1, dur - .05)) : Math.min(dur * .4, 3.4);
						const outroProbeT = clamp(getRainEnd() + settings.outroDuration * .35, .1, Math.max(.1, dur - .05));
						evalDirty = true;
						evaluateAt(impactProbeT, false);
						await compilePass();
						if (disposed) return false;
						evalDirty = true;
						evaluateAt(outroProbeT, false);
						await compilePass();
						if (disposed) return false;
						if (settings.glowIntensity > .001 && typeof renderer.getDrawingBufferSize === "function") {
							const effQ = getEffectiveQuality();
							const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, effQ === "low" ? 360 : effQ === "medium" ? 480 : 640);
							ownedPipelines.add(entry);
							await entry.pipeline.prewarmShaders();
							if (disposed) return false;
						}
						return true;
					} finally {
						if (tmpScene) {
							if (!disposed && prevParent) prevParent.add(group);
							else tmpScene.remove(group);
						}
						if (!disposed) {
							evalDirty = true;
							if (timelineVersion === startVersion) {
								currentPhase = savedPhase;
								currentStage = savedStage;
								finished = savedFinished;
								evaluateAt(savedT, false);
								group.visible = savedVis;
							} else evaluateAt(elapsed, false);
						}
					}
				},
				render(renderer, scene, camera, glowOrOptions = null) {
					if (disposed || !renderer || !scene || !camera) return false;
					const isObj = glowOrOptions && typeof glowOrOptions === "object";
					const renderOptions = isObj ? glowOrOptions : {};
					const strength = finiteRange(typeof glowOrOptions === "number" ? glowOrOptions : isObj && glowOrOptions.glowIntensity !== void 0 ? glowOrOptions.glowIntensity : settings.glowIntensity, 0, 2, settings.glowIntensity);
					const tTotal = getTotalDuration();
					if (!(group.visible && !finished && elapsed > .001 && elapsed < tTotal) || strength <= .001) {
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
					const effQ = getEffectiveQuality();
					const cap = effQ === "low" ? 360 : effQ === "medium" ? 480 : 640;
					const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, cap);
					ownedPipelines.add(entry);
					const effectiveCap = resolvePipelineCap(entry, cap);
					entry.pipeline.render(scene, camera, group, strength, width, height, effectiveCap, prevRT, prevFace, prevMip, renderOptions);
					return true;
				},
				dispose() {
					if (disposed) return;
					disposed = true;
					finished = true;
					currentPhase = "finished";
					currentStage = "finished";
					activeParticleCount = 0;
					group.visible = false;
					impactListeners.clear();
					phaseListeners.clear();
					strikePlan = [];
					fullSchedule = [];
					airDebrisSeeds = [];
					rimDebrisSeeds = [];
					sparkSeeds = [];
					swordMoteSeeds = [];
					skyMoteSeeds = [];
					ambMoteSeeds = [];
					boltSeeds = [];
					firedFlags = [];
					customStrikes = null;
					groundHeightFn = null;
					settledLandMats = null;
					settledAuraMats = null;
					settledCrackMats = null;
					rimBasisArr = null;
					releaseOwnedResources();
				}
			};
			return api;
		} catch (err) {
			disposed = true;
			releaseOwnedResources();
			throw err;
		}
	}

//#endregion
exports.MAX_RAIN_SWORDS = MAX_RAIN_SWORDS;
exports.XIANXIA_SWORD_RAIN = XIANXIA_SWORD_RAIN;
exports.XIANXIA_SWORD_RAIN_DEFAULTS = XIANXIA_SWORD_RAIN_DEFAULTS;
exports.XIANXIA_SWORD_RAIN_DURATION = XIANXIA_SWORD_RAIN_DURATION;
exports.clearXianxiaSwordRainCache = clearXianxiaSwordRainCache;
exports.createXianxiaSwordRainEffect = createXianxiaSwordRainEffect;
exports.normalizeXianxiaSwordRainOptions = normalizeXianxiaSwordRainOptions;
exports.prewarmXianxiaSwordRainAssets = prewarmXianxiaSwordRainAssets;
return exports;
}
