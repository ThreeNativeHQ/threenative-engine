// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/crimsonSlashHit.js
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

//#region src/effects/crimson-slash-hit-runtime.js
/**
	* ============================================================================
	* 熾紅斬擊命中 · Relink Hit Impact (Web-Game Ultra-Optimized Edition — V5)
	* Standalone Three.js Real-Time 3D Stylized Slash-Hit Impact Runtime
	* ============================================================================
	* Visual Direction:
	*   Granblue Fantasy: Relink (Percival / Cygames painterly sword-hit impact)
	*   + Explosive asymmetric starburst + razor diagonal blade-cut tear +
	*     counter-cut needle + jagged angular fracture crackle + rotating crimson
	*     calligraphic shock-sickles + sweeping air-shear smoke wisps.
	*
	* Web-Game Performance & Compatibility Architecture (ZERO Visual Downgrade):
	*   - 16 distinct visual layers batched into just 7 exact-order draw calls
	*     (down from 19 draw calls -> -63% draw calls per hit, only 2 in late tail!)
	*   - 100% GPU-analytic stateless particle shader for all 172 particles
	*     (rays + sparks + charred shards + tumbling embers in 1 draw call ->
	*      ZERO per-frame JS particle loops, ZERO GPU buffer uploads, ZERO GC!)
	*   - All 3 tilted rotating broken shock-arcs rotated in vertex shader (3 -> 1 DC)
	*   - Immutable shared BufferGeometry & mipmapped DataTexture cache across
	*     pooled instances (-95% VRAM & geometry allocations in multi-hit combat!)
	*   - Strict WebGL1 & WebGL2 compatibility (<= 7 vertex attributes, pure GLSL ES 1.00,
	*     works out-of-the-box with or without post-processing Bloom)
	*   - Easy 1-slider color control: `hueShiftDeg` (0..360°) & `saturation` (0..2)
	*   - Dedicated Web-game combat APIs: `playAt(hitPoint, opts)`,
	*     `createCrimsonSlashHitPool(count, opts)`, `onHit`, `onComplete`,
	*     `getActiveHitboxes()`, `isHitWindowActive()`, `testSphereHit()`,
	*     `cancel()`, `reset()`, `prewarm()`, `disposeSharedSlashHitResources()`
	*
	* Quick Web-Game Integration Example:
	*   import { createCrimsonSlashHitPool } from './crimson-slash-runtime.js';
	*   const hitPool = createCrimsonSlashHitPool(6, {
	*     hueShiftDeg: 0,
	*     onHit: (evt) => applySlashDamage(evt),
	*   });
	*   hitPool.addToScene(scene);
	*   hitPool.prewarm(renderer, camera);
	*   // When sword strikes enemy:
	*   hitPool.spawn(enemyHitWorldPos, { swingDir: bladeVelocityVec, groundY: 0 });
	*   // In game loop:
	*   hitPool.update(dt);
	*/
	const CRIMSON_SLASH_HIT = Object.freeze({
		duration: .9,
		start: .14,
		end: .42,
		apexTime: .055,
		color: "#d8161a",
		seed: 202642
	});
	const CRIMSON_SLASH_HIT_DURATION = CRIMSON_SLASH_HIT.duration;
	const CRIMSON_SLASH_HIT_DEFAULTS = Object.freeze({
		size: 1,
		speed: 1,
		intensity: 1.12,
		brushContrast: 1,
		sparkEnergy: 1,
		density: 1,
		glowIntensity: 1,
		forwardAxis: "+z",
		originHeight: 1.55,
		hueShiftDeg: 0,
		saturation: 1,
		cutLength: 4.4,
		impactRadius: 1.55,
		cutAngleDeg: -26,
		cutPitchDeg: 8,
		hitTime: 0,
		hitWindowDuration: .12,
		duration: .9,
		colorCrimson: "#d8161a",
		colorGold: "#ffb426",
		quality: "high",
		outputColorSpace: "auto",
		seed: 202642
	});
	const CRIMSON_SLASH_HIT_DEFAULT_COMPANIONS = Object.freeze({
		colorCore: "#fffef5",
		colorInk: "#1c050c",
		colorSmoke: "#6c6278"
	});
	const CRIMSON_SLASH_DEFAULTS = CRIMSON_SLASH_HIT_DEFAULTS;
	const CRIMSON_SLASH_HIT_LAYERS = Object.freeze([
		"impactWhiteHotCore",
		"asymmetricHitStarSpikes",
		"primaryCutFissure",
		"secondaryCrossNeedle",
		"impactFractureCrackle",
		"directionalCutSplashRibbons",
		"rotatingBrokenShockArcs",
		"impactPressureRipple",
		"calligraphicInkSplatter",
		"painterlyEnergyGrainWash",
		"radialImpactRays",
		"directionalHitSparks",
		"explosiveCinderShards",
		"risingHitEmbers",
		"impactShockSmoke",
		"groundHitLightBounce"
	]);
	const CRIMSON_SLASH_LAYERS = CRIMSON_SLASH_HIT_LAYERS;
	const QUALITY_PROFILES = Object.freeze({
		high: {
			rayCount: 22,
			sparkCount: 48,
			shardCount: 38,
			emberCount: 64,
			arcSegs: 28,
			ribbonSegs: 26
		},
		medium: {
			rayCount: 16,
			sparkCount: 34,
			shardCount: 26,
			emberCount: 42,
			arcSegs: 22,
			ribbonSegs: 20
		},
		low: {
			rayCount: 12,
			sparkCount: 22,
			shardCount: 18,
			emberCount: 28,
			arcSegs: 16,
			ribbonSegs: 14
		}
	});
	const BASE_CUT_LENGTH = 4.4;
	const BASE_IMPACT_RADIUS = 1.55;
	const TWO_PI = Math.PI * 2;
	const ARC_CONFIGS = Object.freeze([
		{
			r: 1.18,
			span: Math.PI * .88,
			w: .44,
			tilt: [
				.26,
				.22,
				-.35
			],
			startSpin: .1,
			spinDelta: 2.45,
			seed: .8
		},
		{
			r: 1.38,
			span: Math.PI * .78,
			w: .38,
			tilt: [
				.88,
				-.74,
				.58
			],
			startSpin: 2.35,
			spinDelta: -2.25,
			seed: 2.3
		},
		{
			r: 1.08,
			span: Math.PI * .82,
			w: .36,
			tilt: [
				-.72,
				.94,
				.24
			],
			startSpin: -1.7,
			spinDelta: 2.1,
			seed: 4.1
		}
	]);
	const ARC_TILT_MATS = ARC_CONFIGS.map((ac) => new three.Matrix3().setFromMatrix4(new three.Matrix4().makeRotationFromEuler(new three.Euler(ac.tilt[0], ac.tilt[1], ac.tilt[2]))));
	const SECONDARY_CROSS_ROT_MAT = new three.Matrix3().setFromMatrix4(new three.Matrix4().makeRotationFromEuler(new three.Euler(.22, .42, 1.24)));
	function clamp01(x) {
		return x < 0 ? 0 : x > 1 ? 1 : x;
	}
	function smoothstep(e0, e1, x) {
		const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
		return t * t * (3 - 2 * t);
	}
	function finiteRange(v, min, max, fallback) {
		const n = Number(v);
		return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
	}
	function parseColor(hex, fallback) {
		const c = new three.Color();
		try {
			c.set(hex || fallback);
		} catch {
			c.set(fallback);
		}
		return c;
	}
	function mulberry32(seed) {
		let a = seed >>> 0 || 1;
		return function rand() {
			a |= 0;
			a = a + 1831565813 | 0;
			let t = Math.imul(a ^ a >>> 15, 1 | a);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function hexColor(val, fallback) {
		if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) return val.trim().toLowerCase();
		return fallback;
	}
	function optionalHexColor(val) {
		if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) return val.trim().toLowerCase();
		return null;
	}
	function resolveQuality(q) {
		if (q && q !== "auto" && QUALITY_PROFILES[q]) return q;
		if (typeof navigator !== "undefined" && (navigator.hardwareConcurrency || 8) <= 4) return "medium";
		return "high";
	}
	function normalizeCrimsonSlashHitOptions(options = {}) {
		const o = options && typeof options === "object" ? options : {};
		const d = CRIMSON_SLASH_HIT_DEFAULTS;
		const quality = o.quality === "low" || o.quality === "medium" || o.quality === "auto" ? o.quality : "high";
		const outputColorSpace = o.outputColorSpace === "linear" || o.outputColorSpace === "srgb" ? o.outputColorSpace : "auto";
		const forwardAxis = o.forwardAxis === "+x" ? "+x" : "+z";
		const hueShiftDeg = (finiteRange(o.hueShiftDeg, -360, 360, d.hueShiftDeg) % 360 + 360) % 360;
		const normalized = {
			size: finiteRange(o.size, .35, 2.2, d.size),
			speed: finiteRange(o.speed, .15, 2.5, d.speed),
			intensity: finiteRange(o.intensity, .45, 1.85, d.intensity),
			brushContrast: finiteRange(o.brushContrast, 0, 1.5, d.brushContrast),
			sparkEnergy: finiteRange(o.sparkEnergy, .25, 2, d.sparkEnergy),
			density: finiteRange(o.density, .25, 1, d.density),
			glowIntensity: finiteRange(o.glowIntensity, 0, 2, d.glowIntensity),
			forwardAxis,
			originHeight: finiteRange(o.originHeight, 0, 8, d.originHeight),
			hueShiftDeg,
			saturation: finiteRange(o.saturation, 0, 2, d.saturation),
			cutLength: finiteRange(o.cutLength, 1.6, 7.5, d.cutLength),
			impactRadius: finiteRange(o.impactRadius, .6, 3.2, d.impactRadius),
			cutAngleDeg: finiteRange(o.cutAngleDeg, -85, 85, d.cutAngleDeg),
			cutPitchDeg: finiteRange(o.cutPitchDeg, -45, 45, d.cutPitchDeg),
			hitTime: finiteRange(o.hitTime, 0, .25, d.hitTime),
			hitWindowDuration: finiteRange(o.hitWindowDuration, .04, .3, d.hitWindowDuration),
			duration: finiteRange(o.duration, .45, 1.8, d.duration),
			colorCrimson: hexColor(o.colorCrimson ?? o.color, d.colorCrimson),
			colorGold: hexColor(o.colorGold, d.colorGold),
			quality,
			outputColorSpace,
			seed: Math.floor(finiteRange(o.seed, 1, 2147483647, d.seed)) >>> 0 || d.seed
		};
		const optCore = optionalHexColor(o.colorCore);
		const optInk = optionalHexColor(o.colorInk);
		const optSmoke = optionalHexColor(o.colorSmoke);
		if (optCore) normalized.colorCore = optCore;
		if (optInk) normalized.colorInk = optInk;
		if (optSmoke) normalized.colorSmoke = optSmoke;
		return normalized;
	}
	const _hslScratch = {
		h: 0,
		s: 0,
		l: 0
	};
	function applyHueSatToColor(srcCol, dstCol, hueShiftDeg, saturation, role) {
		const hueNorm = (hueShiftDeg % 360 + 360) % 360 / 360;
		if (hueNorm < 1e-4 && Math.abs(saturation - 1) < 1e-4) {
			dstCol.copy(srcCol);
			return dstCol;
		}
		srcCol.getHSL(_hslScratch);
		const h = (_hslScratch.h + hueNorm) % 1;
		let s = clamp01(_hslScratch.s * saturation);
		let l = _hslScratch.l;
		if (role === "core") {
			s = Math.min(.28, s);
			l = Math.max(.94, l);
		} else if (role === "ink") l = Math.min(.11, l);
		dstCol.setHSL(h, s, l);
		return dstCol;
	}
	function computeCrimsonSlashHitTimeline(opts = {}) {
		const duration = finiteRange(opts.duration, .45, 1.8, CRIMSON_SLASH_HIT_DEFAULTS.duration);
		const hitTime = finiteRange(opts.hitTime, 0, Math.min(.25, duration * .28), CRIMSON_SLASH_HIT_DEFAULTS.hitTime);
		const hitWindowDuration = finiteRange(opts.hitWindowDuration, .04, .3, CRIMSON_SLASH_HIT_DEFAULTS.hitWindowDuration);
		const activeDur = Math.max(.35, duration - hitTime);
		return {
			duration: Number(duration.toFixed(3)),
			hitTime: Number(hitTime.toFixed(3)),
			hitWindowDuration: Number(hitWindowDuration.toFixed(3)),
			instantPeakTime: Number(hitTime.toFixed(3)),
			punchApexTime: Number((hitTime + Math.min(.045, activeDur * .07)).toFixed(3)),
			postFlashTime: Number((hitTime + Math.min(.135, activeDur * .17)).toFixed(3)),
			dissolveTime: Number((hitTime + Math.min(.265, activeDur * .32)).toFixed(3)),
			afterglowTime: Number((hitTime + Math.min(.54, activeDur * .62)).toFixed(3))
		};
	}
	const computeCrimsonSlashTimeline = computeCrimsonSlashHitTimeline;
	let _sharedHitAtlas = null;
	function hash2D(ix, iy, seed) {
		let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
		n = (n ^ n >>> 13) >>> 0;
		n = Math.imul(n, 1274126177) >>> 0;
		return ((n ^ n >>> 16) >>> 0) / 4294967296;
	}
	function tileNoise(u, v, px, py, seed) {
		const x = (u % 1 + 1) % 1 * px;
		const y = (v % 1 + 1) % 1 * py;
		const x0 = Math.floor(x), y0 = Math.floor(y);
		const fx = x - x0, fy = y - y0;
		const sx = fx * fx * (3 - 2 * fx);
		const sy = fy * fy * (3 - 2 * fy);
		const x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
		const n00 = hash2D(x0 % px, y0 % py, seed);
		const n10 = hash2D(x1, y0 % py, seed);
		const n01 = hash2D(x0 % px, y1, seed);
		const n11 = hash2D(x1, y1, seed);
		return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
	}
	function getSharedRelinkHitAtlas() {
		if (_sharedHitAtlas) return _sharedHitAtlas;
		const W = 256, H = 128;
		const data = new Uint8Array(W * H * 4);
		for (let py = 0; py < H; py++) {
			const v = py / H;
			for (let px = 0; px < W; px++) {
				const u = px / W;
				const w1 = tileNoise(u, v, 4, 6, 11) - .5;
				const w2 = tileNoise(u + .37, v + .19, 8, 10, 23) - .5;
				const wu = u + w1 * .11 + w2 * .05;
				const wv = v + w2 * .08;
				const bristle = .52 * tileNoise(wu, v, 3, 14, 31) + .34 * tileNoise(u + w2 * .04, v, 6, 28, 47) + .14 * tileNoise(u, v, 10, 36, 59);
				const splash = .56 * tileNoise(wu, wv, 5, 10, 71) + .3 * tileNoise(u - w1 * .1, v + w2 * .08, 10, 20, 83) + .14 * tileNoise(u, v, 16, 28, 97);
				const wash = .52 * tileNoise(wu, wv, 4, 8, 107) + .32 * tileNoise(u + w2 * .09, v - w1 * .07, 8, 16, 127) + .16 * tileNoise(u, v, 14, 24, 139);
				const smoke = .56 * tileNoise(u + w1 * .12, v + w2 * .12, 4, 4, 151) + .3 * tileNoise(wu, wv, 8, 8, 173) + .14 * tileNoise(u - w2 * .06, v + w1 * .06, 14, 14, 199);
				const idx = (py * W + px) * 4;
				data[idx] = Math.round(clamp01(bristle) * 255);
				data[idx + 1] = Math.round(clamp01(splash) * 255);
				data[idx + 2] = Math.round(clamp01(wash) * 255);
				data[idx + 3] = Math.round(clamp01(smoke) * 255);
			}
		}
		const tex = new three.DataTexture(data, W, H, three.RGBAFormat);
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.generateMipmaps = true;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.anisotropy = 4;
		tex.needsUpdate = true;
		_sharedHitAtlas = tex;
		return tex;
	}
	function ensureOutwardWinding(geo) {
		const pos = geo.getAttribute("position");
		const idx = geo.getIndex();
		if (!pos || !idx) return geo;
		const arr = idx.array;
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
			idx.needsUpdate = true;
		}
		geo.computeVertexNormals();
		return geo;
	}
	function setMetaAttribute(geo, m0, m1, m2, m3) {
		const count = geo.getAttribute("position").count;
		const arr = new Float32Array(count * 4);
		for (let i = 0; i < count; i++) {
			arr[i * 4] = m0;
			arr[i * 4 + 1] = m1;
			arr[i * 4 + 2] = m2;
			arr[i * 4 + 3] = m3;
		}
		geo.setAttribute("aMeta", new three.BufferAttribute(arr, 4));
		return geo;
	}
	function tagSubBatch(geo, subBatchId) {
		const m = geo.getAttribute("aMeta");
		if (!m) {
			setMetaAttribute(geo, 0, 0, subBatchId, 1);
			return geo;
		}
		for (let i = 0; i < m.count; i++) m.setZ(i, subBatchId);
		m.needsUpdate = true;
		return geo;
	}
	function mergeIndexedGeometries(geometries) {
		let totalVerts = 0, totalIndices = 0;
		let hasMeta = false;
		for (let g = 0; g < geometries.length; g++) {
			totalVerts += geometries[g].getAttribute("position").count;
			totalIndices += geometries[g].getIndex().count;
			if (geometries[g].getAttribute("aMeta")) hasMeta = true;
		}
		const positions = new Float32Array(totalVerts * 3);
		const normals = new Float32Array(totalVerts * 3);
		const uvs = new Float32Array(totalVerts * 2);
		const metas = hasMeta ? new Float32Array(totalVerts * 4) : null;
		const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
		let vOff = 0, iOff = 0;
		for (let g = 0; g < geometries.length; g++) {
			const geo = geometries[g];
			const p = geo.getAttribute("position");
			const n = geo.getAttribute("normal");
			const u = geo.getAttribute("uv");
			const m = geo.getAttribute("aMeta");
			const idx = geo.getIndex();
			positions.set(p.array, vOff * 3);
			if (n) normals.set(n.array, vOff * 3);
			if (u) uvs.set(u.array, vOff * 2);
			if (metas) {
				if (m) metas.set(m.array, vOff * 4);
				else for (let k = 0; k < p.count; k++) metas[(vOff + k) * 4 + 3] = 1;
			}
			for (let k = 0; k < idx.count; k++) indices[iOff + k] = idx.getX(k) + vOff;
			vOff += p.count;
			iOff += idx.count;
			geo.dispose();
		}
		const merged = new three.BufferGeometry();
		merged.setAttribute("position", new three.BufferAttribute(positions, 3));
		merged.setAttribute("normal", new three.BufferAttribute(normals, 3));
		merged.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		if (metas) merged.setAttribute("aMeta", new three.BufferAttribute(metas, 4));
		merged.setIndex(new three.BufferAttribute(indices, 1));
		return merged;
	}
	function createStarDiamondCoreGeo(rx = .28, ry = .24, rz = .23, segU = 28, segV = 14) {
		const positions = [];
		const uvs = [];
		const indices = [];
		positions.push(0, ry * 1.38, 0);
		uvs.push(.5, 0);
		for (let iv = 1; iv < segV; iv++) {
			const vFrac = iv / segV;
			const phi = vFrac * Math.PI;
			const sinP = Math.sin(phi);
			const cosP = Math.cos(phi);
			const polarFlute = .26 + .74 * Math.pow(Math.abs(Math.cos(phi * 2)), 2.15);
			for (let iu = 0; iu <= segU; iu++) {
				const uFrac = iu / segU;
				const theta = uFrac * TWO_PI;
				const azFlute = .22 + .78 * Math.pow(Math.abs(Math.cos(theta * 2)), 2.75);
				const pinch = Math.max(.2, azFlute * .76 + polarFlute * .24);
				positions.push(Math.cos(theta) * sinP * rx * pinch * 1.16, cosP * ry * (.34 + .88 * polarFlute), Math.sin(theta) * sinP * rz * pinch);
				uvs.push(uFrac, vFrac);
			}
		}
		const southIdx = positions.length / 3;
		positions.push(0, -ry * 1.38, 0);
		uvs.push(.5, 1);
		const ringStride = segU + 1;
		for (let iu = 0; iu < segU; iu++) indices.push(0, 1 + iu + 1, 1 + iu);
		for (let iv = 0; iv < segV - 2; iv++) {
			const r0 = 1 + iv * ringStride;
			const r1 = r0 + ringStride;
			for (let iu = 0; iu < segU; iu++) {
				const a = r0 + iu, b = a + 1, c = r1 + iu, d = c + 1;
				indices.push(a, b, d);
				indices.push(a, d, c);
			}
		}
		const lastRing = 1 + (segV - 2) * ringStride;
		for (let iu = 0; iu < segU; iu++) indices.push(southIdx, lastRing + iu, lastRing + iu + 1);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		return ensureOutwardWinding(geo);
	}
	function createRazorNeedle3DGeo(tipLen, tailLen, halfW, halfH) {
		const positions = new Float32Array([
			-tailLen,
			0,
			0,
			0,
			halfH,
			0,
			0,
			0,
			halfW,
			0,
			-halfH,
			0,
			0,
			0,
			-halfW,
			tipLen,
			0,
			0
		]);
		const uvs = new Float32Array([
			.2,
			0,
			0,
			1,
			0,
			1,
			0,
			1,
			0,
			1,
			1,
			0
		]);
		const indices = [
			0,
			1,
			2,
			0,
			2,
			3,
			0,
			3,
			4,
			0,
			4,
			1,
			5,
			2,
			1,
			5,
			3,
			2,
			5,
			4,
			3,
			5,
			1,
			4
		];
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		return ensureOutwardWinding(geo);
	}
	function createJaggedChip3DGeo() {
		const positions = new Float32Array([
			-.095,
			-.018,
			.012,
			-.02,
			.052,
			.026,
			.042,
			.024,
			.04,
			.018,
			-.048,
			.015,
			-.032,
			-.014,
			-.036,
			.03,
			.018,
			-.028,
			.125,
			.012,
			-.006
		]);
		const uvs = new Float32Array([
			.85,
			.2,
			.15,
			.9,
			.1,
			.5,
			.45,
			.1,
			.92,
			.4,
			.55,
			.8,
			.02,
			.5
		]);
		const indices = [
			0,
			1,
			2,
			0,
			2,
			3,
			0,
			3,
			4,
			0,
			4,
			1,
			1,
			4,
			5,
			1,
			5,
			2,
			2,
			5,
			6,
			2,
			6,
			3,
			3,
			6,
			4,
			4,
			6,
			5
		];
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		return ensureOutwardWinding(geo);
	}
	function createEmberFleckGeo() {
		const positions = new Float32Array([
			-.028,
			-.014,
			.005,
			-.022,
			.018,
			.009,
			.016,
			.022,
			.002,
			.036,
			.004,
			-.007,
			.02,
			-.019,
			.006,
			-.006,
			.004,
			-.012,
			.008,
			-.005,
			.011
		]);
		const uvs = new Float32Array([
			.88,
			.25,
			.65,
			.85,
			.22,
			.92,
			.04,
			.52,
			.34,
			.12,
			.95,
			.5,
			.18,
			.5
		]);
		const indices = [
			6,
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
			5,
			1,
			0,
			5,
			2,
			1,
			5,
			3,
			2,
			5,
			4,
			3,
			5,
			0,
			4
		];
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		return ensureOutwardWinding(geo);
	}
	function createDirectedSpikeGeo(dir, tipLen, tailLen, halfW, halfH, seed, rank) {
		const g = createRazorNeedle3DGeo(tipLen, tailLen, halfW, halfH);
		const d = new three.Vector3(dir[0], dir[1], dir[2]).normalize();
		const q = new three.Quaternion().setFromUnitVectors(new three.Vector3(1, 0, 0), d);
		g.applyMatrix4(new three.Matrix4().makeRotationFromQuaternion(q));
		setMetaAttribute(g, seed, rank, 0, 1);
		return ensureOutwardWinding(g);
	}
	function createCamberedRibbonGeo(segU, segV, sampleFn) {
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let iu = 0; iu <= segU; iu++) {
			const u = iu / segU;
			const s = sampleFn(u);
			const p = s.pos, b = s.binormal, n = s.normal, w = s.width, camb = s.camber || 0;
			const bLen = Math.hypot(b[0], b[1], b[2]) || 1;
			const nLen = Math.hypot(n[0], n[1], n[2]) || 1;
			const bx = b[0] / bLen, by = b[1] / bLen, bz = b[2] / bLen;
			const nx = n[0] / nLen, ny = n[1] / nLen, nz = n[2] / nLen;
			for (let iv = 0; iv <= segV; iv++) {
				const v = iv / segV;
				const side = v * 2 - 1;
				const lift = (1 - side * side) * camb;
				positions.push(p[0] + bx * side * w * .5 + nx * lift, p[1] + by * side * w * .5 + ny * lift, p[2] + bz * side * w * .5 + nz * lift);
				uvs.push(u, v);
			}
		}
		const stride = segV + 1;
		for (let iu = 0; iu < segU; iu++) for (let iv = 0; iv < segV; iv++) {
			const a = iu * stride + iv, b = a + 1, c = a + stride, d = c + 1;
			indices.push(a, c, b);
			indices.push(b, c, d);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	function createVolumetricCutRibbonGeo(segU, halfLen, maxW, depthW, curveY = 0, seed = 0, asymBias = .14, threePlane = true) {
		const angles = threePlane ? [
			0,
			1.01,
			-1.01
		] : [0, 1.57];
		const geos = [];
		for (let pi = 0; pi < angles.length; pi++) {
			const a = angles[pi];
			const ca = Math.cos(a), sa = Math.sin(a);
			const wUse = pi === 0 ? maxW : depthW;
			const g = createCamberedRibbonGeo(segU, 3, (u) => {
				const s = u * 2 - 1;
				const x = (s + asymBias * (1 - s * s)) * halfLen;
				const arch = curveY * (1 - s * s);
				const centerSwell = Math.pow(Math.sin(u * Math.PI), .72) * (.64 + .58 * Math.exp(-Math.pow((u - .44) / .23, 2)));
				return {
					pos: [
						x,
						arch,
						0
					],
					binormal: [
						0,
						ca,
						sa
					],
					normal: [
						0,
						-sa,
						ca
					],
					width: Math.max(.01, wUse * centerSwell),
					camber: (pi === 0 ? .05 : .03) * centerSwell
				};
			});
			setMetaAttribute(g, seed + pi * 1.19, pi, 0, 1);
			geos.push(g);
		}
		return mergeIndexedGeometries(geos);
	}
	function createThinBrokenShockCrownGeo(segU, innerR, outerR, coneDepth) {
		const tilts = [new three.Euler(.26, -.34, 0), new three.Euler(-.48, .86, .42)];
		const geos = [];
		for (let ti = 0; ti < tilts.length; ti++) {
			const positions = [];
			const uvs = [];
			const indices = [];
			const rScale = ti === 0 ? 1 : .86;
			for (let iu = 0; iu <= segU; iu++) {
				const u = iu / segU;
				const a = u * TWO_PI;
				const ca = Math.cos(a), sa = Math.sin(a);
				const jag = 1 + .04 * Math.sin(a * 4 + ti * 2.1);
				positions.push(ca * innerR * rScale, sa * innerR * rScale, -coneDepth * .4);
				uvs.push(u, 0);
				positions.push(ca * outerR * rScale * jag, sa * outerR * rScale * jag, coneDepth * .6);
				uvs.push(u, 1);
			}
			for (let iu = 0; iu < segU; iu++) {
				const a = iu * 2, b = a + 1, c = a + 2, d = a + 3;
				indices.push(a, c, b);
				indices.push(b, c, d);
			}
			const g = new three.BufferGeometry();
			g.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
			g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
			g.setIndex(indices);
			g.applyMatrix4(new three.Matrix4().makeRotationFromEuler(tilts[ti]));
			g.computeVertexNormals();
			setMetaAttribute(g, ti * 2.3 + .5, ti, 0, 1);
			geos.push(g);
		}
		return mergeIndexedGeometries(geos);
	}
	function createBrokenShockArcGeo(segU, radius, arcSpanRad, maxW, camberZ = .07) {
		return createCamberedRibbonGeo(segU, 3, (u) => {
			const a = (u - .5) * arcSpanRad;
			const ca = Math.cos(a), sa = Math.sin(a);
			const headSwell = Math.pow(smoothstep(0, .54, u), .85) * Math.pow(1 - smoothstep(.58, 1, u), .92);
			const rFlare = radius + .14 * u;
			return {
				pos: [
					ca * rFlare,
					sa * rFlare,
					0
				],
				binormal: [
					ca,
					sa,
					.24
				],
				normal: [
					0,
					0,
					1
				],
				width: Math.max(.002, maxW * headSwell),
				camber: camberZ * headSwell
			};
		});
	}
	function buildStaticGpuParticleBatchGeo(qp, rand) {
		const protoShard = createJaggedChip3DGeo();
		const protoRay = createRazorNeedle3DGeo(.84, .16, .032, .032);
		const protoSpark = createRazorNeedle3DGeo(.38, .1, .024, .024);
		const protoEmber = createEmberFleckGeo();
		const rayEntries = [];
		const sparkEntries = [];
		const shardEntries = [];
		const emberEntries = [];
		const heroRayDirs = [
			[
				.98,
				.14,
				.1
			],
			[
				-.97,
				-.16,
				-.1
			],
			[
				.94,
				-.26,
				-.16
			],
			[
				.24,
				.95,
				.18
			],
			[
				-.26,
				-.94,
				-.18
			],
			[
				.34,
				.22,
				.91
			]
		];
		for (let i = 0; i < qp.rayCount; i++) {
			let dx, dy, dz, lenS, thkS, spd, initD, life;
			if (i < heroRayDirs.length) {
				const hd = heroRayDirs[i];
				dx = hd[0];
				dy = hd[1];
				dz = hd[2];
				lenS = 1.35 + rand() * .55;
				thkS = .95 + rand() * .4;
				spd = 10 + rand() * 5;
				initD = .28 + rand() * .26;
				life = .16 + rand() * .07;
			} else if (i < Math.floor(qp.rayCount * .78)) {
				const isExit = rand() < .72;
				const spread = isExit ? .14 + rand() * .52 : .18 + rand() * .56;
				const az = rand() * TWO_PI;
				dx = (isExit ? 1 : -1) * (.85 + rand() * .45);
				dy = Math.cos(az) * spread;
				dz = Math.sin(az) * spread;
				lenS = .65 + rand() * .75;
				thkS = .68 + rand() * .45;
				spd = 11 + rand() * 9.5;
				initD = .22 + rand() * .34;
				life = .13 + rand() * .09;
			} else {
				const zSign = i % 2 === 0 ? 1 : -1;
				dx = (rand() - .35) * .75;
				dy = (rand() - .5) * .65;
				dz = zSign * (.75 + rand() * .55);
				lenS = .75 + rand() * .6;
				thkS = .76 + rand() * .38;
				spd = 9 + rand() * 7;
				initD = .24 + rand() * .26;
				life = .14 + rand() * .08;
			}
			const dLen = Math.hypot(dx, dy, dz) || 1;
			rayEntries.push({
				proto: protoRay,
				p0: [
					0,
					0,
					0,
					initD
				],
				p1: [
					dx / dLen,
					dy / dLen,
					dz / dLen,
					spd
				],
				p2: [
					life,
					0,
					0,
					(i + .5) / qp.rayCount
				],
				p3: [
					lenS,
					thkS,
					thkS,
					rand()
				],
				p4: [
					0,
					1,
					0,
					0
				]
			});
		}
		for (let i = 0; i < qp.sparkCount; i++) {
			const isExit = rand() < .64;
			const coneSpread = isExit ? .28 + rand() * .92 : .26 + rand() * .88;
			const az = rand() * TWO_PI;
			let dx = (isExit ? 1 : -1) * (.72 + rand() * .56);
			let dy = Math.cos(az) * coneSpread;
			let dz = Math.sin(az) * coneSpread;
			const dLen = Math.hypot(dx, dy, dz) || 1;
			dx /= dLen;
			dy /= dLen;
			dz /= dLen;
			const ox = dx * (.22 + rand() * .42);
			const spd = (isExit ? 8.6 : 6) + rand() * 10.2;
			const drag = 2.4 + rand() * 2.1;
			const grav = -2.2 - rand() * 1.4;
			const delay = rand() * .032;
			const life = .22 + rand() * .28;
			const sc = .42 + rand() * .72;
			sparkEntries.push({
				proto: protoSpark,
				p0: [
					ox,
					dy * .28,
					dz * .28,
					delay
				],
				p1: [
					dx,
					dy,
					dz,
					spd
				],
				p2: [
					life,
					drag,
					grav,
					(i + .5) / qp.sparkCount
				],
				p3: [
					sc,
					sc,
					sc,
					rand()
				],
				p4: [
					0,
					1,
					0,
					1
				]
			});
		}
		for (let i = 0; i < qp.shardCount; i++) {
			const az = rand() * TWO_PI;
			const elev = (rand() - .35) * 1.15;
			let dx = (rand() < .68 ? 1 : -1) * (.58 + rand() * .65);
			let dy = Math.sin(elev) * .85 + .18;
			let dz = Math.cos(az) * (.35 + rand() * .78);
			const dLen = Math.hypot(dx, dy, dz) || 1;
			dx /= dLen;
			dy /= dLen;
			dz /= dLen;
			const ax = rand() - .5, ay = rand() - .5, azR = rand() - .5;
			const aL = Math.hypot(ax, ay, azR) || 1;
			const ox = dx * (.14 + rand() * .24);
			const spd = 6.8 + rand() * 9;
			const drag = 1.85 + rand() * 1.55;
			const grav = -4.4 - rand() * 2.2;
			const life = .34 + rand() * .3;
			const sx = .65 + rand() * 1.45, sy = .45 + rand() * .95, sz = .38 + rand() * .75;
			const spinSpd = (rand() < .5 ? -1 : 1) * (8.5 + rand() * 12);
			shardEntries.push({
				proto: protoShard,
				p0: [
					ox,
					dy * .18,
					dz * .18,
					0
				],
				p1: [
					dx,
					dy,
					dz,
					spd
				],
				p2: [
					life,
					drag,
					grav,
					(i + .5) / qp.shardCount
				],
				p3: [
					sx,
					sy,
					sz,
					rand()
				],
				p4: [
					ax / aL * spinSpd,
					ay / aL * spinSpd,
					azR / aL * spinSpd,
					2
				]
			});
		}
		for (let i = 0; i < qp.emberCount; i++) {
			const a = rand() * TWO_PI;
			const r = .22 + rand() * 1.85;
			const ax = rand() - .5, ay = rand() - .5, azR = rand() - .5;
			const aL = Math.hypot(ax, ay, azR) || 1;
			const baseScale = rand() < .65 ? .34 + rand() * .34 : .68 + rand() * .42;
			const oy = (rand() - .5) * .86;
			const vx = Math.cos(a) * (.85 + rand() * 1.85);
			const vy = .75 + rand() * 1.55;
			const vz = Math.sin(a) * (.65 + rand() * 1.35);
			const delay = .02 + rand() * .16;
			const life = .44 + rand() * .42;
			const sx = baseScale * (.75 + rand() * .85);
			const sy = baseScale * (.6 + rand() * .7);
			const sz = baseScale * (.5 + rand() * .6);
			const spinSpd = (rand() < .5 ? -1 : 1) * (4.5 + rand() * 9.5);
			const swirlFreq = 3.2 + rand() * 4.4;
			const phaseFrac = rand();
			emberEntries.push({
				proto: protoEmber,
				p0: [
					Math.cos(a) * r * 1.32,
					oy,
					Math.sin(a) * r * .9,
					delay
				],
				p1: [
					vx,
					vy,
					vz,
					1
				],
				p2: [
					life,
					swirlFreq,
					0,
					(i + .5) / qp.emberCount
				],
				p3: [
					sx,
					sy,
					sz,
					rand()
				],
				p4: [
					ax / aL * spinSpd,
					ay / aL * spinSpd,
					azR / aL * spinSpd,
					3 + phaseFrac * .95
				]
			});
		}
		const entries = [
			...shardEntries,
			...rayEntries,
			...sparkEntries,
			...emberEntries
		];
		let totalVerts = 0, totalIdx = 0;
		for (let i = 0; i < entries.length; i++) {
			totalVerts += entries[i].proto.getAttribute("position").count;
			totalIdx += entries[i].proto.getIndex().count;
		}
		const posArr = new Float32Array(totalVerts * 3);
		const uvArr = new Float32Array(totalVerts * 2);
		const p0Arr = new Float32Array(totalVerts * 4);
		const p1Arr = new Float32Array(totalVerts * 4);
		const p2Arr = new Float32Array(totalVerts * 4);
		const p3Arr = new Float32Array(totalVerts * 4);
		const p4Arr = new Float32Array(totalVerts * 4);
		const idxArr = new Uint16Array(totalIdx);
		let vOff = 0, iOff = 0;
		for (let i = 0; i < entries.length; i++) {
			const e = entries[i];
			const p = e.proto.getAttribute("position");
			const u = e.proto.getAttribute("uv");
			const idx = e.proto.getIndex();
			const vc = p.count;
			posArr.set(p.array, vOff * 3);
			uvArr.set(u.array, vOff * 2);
			for (let k = 0; k < vc; k++) {
				const o4 = (vOff + k) * 4;
				p0Arr[o4] = e.p0[0];
				p0Arr[o4 + 1] = e.p0[1];
				p0Arr[o4 + 2] = e.p0[2];
				p0Arr[o4 + 3] = e.p0[3];
				p1Arr[o4] = e.p1[0];
				p1Arr[o4 + 1] = e.p1[1];
				p1Arr[o4 + 2] = e.p1[2];
				p1Arr[o4 + 3] = e.p1[3];
				p2Arr[o4] = e.p2[0];
				p2Arr[o4 + 1] = e.p2[1];
				p2Arr[o4 + 2] = e.p2[2];
				p2Arr[o4 + 3] = e.p2[3];
				p3Arr[o4] = e.p3[0];
				p3Arr[o4 + 1] = e.p3[1];
				p3Arr[o4 + 2] = e.p3[2];
				p3Arr[o4 + 3] = e.p3[3];
				p4Arr[o4] = e.p4[0];
				p4Arr[o4 + 1] = e.p4[1];
				p4Arr[o4 + 2] = e.p4[2];
				p4Arr[o4 + 3] = e.p4[3];
			}
			for (let k = 0; k < idx.count; k++) idxArr[iOff + k] = idx.getX(k) + vOff;
			vOff += vc;
			iOff += idx.count;
		}
		protoShard.dispose();
		protoRay.dispose();
		protoSpark.dispose();
		protoEmber.dispose();
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(posArr, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvArr, 2));
		geo.setAttribute("aP0", new three.BufferAttribute(p0Arr, 4));
		geo.setAttribute("aP1", new three.BufferAttribute(p1Arr, 4));
		geo.setAttribute("aP2", new three.BufferAttribute(p2Arr, 4));
		geo.setAttribute("aP3", new three.BufferAttribute(p3Arr, 4));
		geo.setAttribute("aP4", new three.BufferAttribute(p4Arr, 4));
		geo.setIndex(new three.BufferAttribute(idxArr, 1));
		return geo;
	}
	const _sharedGeoCache = /* @__PURE__ */ new Map();
	const MAX_GEO_CACHE_ENTRIES = 8;
	function acquireSharedBatchGeometries(quality, seed) {
		const key = `${quality}_${seed}`;
		const existing = _sharedGeoCache.get(key);
		if (existing) {
			existing.refCount += 1;
			return existing.bundle;
		}
		const qp = QUALITY_PROFILES[quality];
		const rand = mulberry32(seed);
		const groundGeo = new three.PlaneGeometry(9, 7.8, 1, 1);
		groundGeo.rotateX(-Math.PI * .5);
		const smokeConfigs = [
			{
				len: 2.35,
				w: 1.05,
				rotX: .18,
				rotY: .12,
				rotZ: .08,
				xOff: .32,
				yOff: .54,
				zOff: -.34,
				curve: .34,
				seed: 1.1
			},
			{
				len: 2.2,
				w: .96,
				rotX: -.22,
				rotY: -.14,
				rotZ: -.1,
				xOff: -.24,
				yOff: -.52,
				zOff: .36,
				curve: -.3,
				seed: 2.6
			},
			{
				len: 1.88,
				w: .88,
				rotX: 1.15,
				rotY: .24,
				rotZ: .18,
				xOff: .38,
				yOff: .22,
				zOff: .56,
				curve: .28,
				seed: 4
			},
			{
				len: 1.82,
				w: .86,
				rotX: -1.18,
				rotY: -.26,
				rotZ: -.16,
				xOff: -.32,
				yOff: -.18,
				zOff: -.54,
				curve: -.28,
				seed: 5.5
			}
		];
		const smokeGeos = [];
		for (let i = 0; i < smokeConfigs.length; i++) {
			const sc = smokeConfigs[i];
			const g = createCamberedRibbonGeo(20, 3, (u) => {
				const s = u * 2 - 1;
				const env = Math.pow(Math.sin(u * Math.PI), .78);
				return {
					pos: [
						s * sc.len,
						Math.sin(u * Math.PI) * sc.curve,
						Math.cos(u * Math.PI) * .14
					],
					binormal: [
						0,
						1,
						0
					],
					normal: [
						0,
						0,
						1
					],
					width: Math.max(.02, sc.w * env),
					camber: .14 * env
				};
			});
			const m = new three.Matrix4().makeTranslation(sc.xOff, sc.yOff, sc.zOff).multiply(new three.Matrix4().makeRotationFromEuler(new three.Euler(sc.rotX, sc.rotY, sc.rotZ)));
			g.applyMatrix4(m);
			setMetaAttribute(g, sc.seed, i, 0, 1);
			smokeGeos.push(g);
		}
		const washGeo = tagSubBatch(createVolumetricCutRibbonGeo(20, BASE_CUT_LENGTH * .52, 1.44, 1.08, .04, 1.4, .1, false), 1);
		const backAtmoGeo = mergeIndexedGeometries([...smokeGeos, washGeo]);
		const rippleGeo = tagSubBatch(createThinBrokenShockCrownGeo(72, 1, 1.2, .42), 0);
		const splashSpecs = [
			{
				dirX: 1,
				len: 2.55,
				spreadR: 1.05,
				az: .18,
				curl: .34,
				maxW: .62,
				seed: .6
			},
			{
				dirX: 1,
				len: 2.38,
				spreadR: 1.24,
				az: 1.42,
				curl: -.32,
				maxW: .58,
				seed: 1.7
			},
			{
				dirX: 1,
				len: 2.3,
				spreadR: 1.18,
				az: 2.76,
				curl: .3,
				maxW: .56,
				seed: 2.9
			},
			{
				dirX: 1,
				len: 2.18,
				spreadR: 1.28,
				az: 4.08,
				curl: -.34,
				maxW: .54,
				seed: 4.1
			},
			{
				dirX: 1,
				len: 2.1,
				spreadR: 1.12,
				az: 5.36,
				curl: .28,
				maxW: .52,
				seed: 5.2
			},
			{
				dirX: -1,
				len: 1.8,
				spreadR: .92,
				az: .88,
				curl: .28,
				maxW: .5,
				seed: 6.3
			},
			{
				dirX: -1,
				len: 1.72,
				spreadR: 1.02,
				az: 2.95,
				curl: -.26,
				maxW: .48,
				seed: 7.4
			},
			{
				dirX: -1,
				len: 1.65,
				spreadR: .96,
				az: 4.98,
				curl: .26,
				maxW: .46,
				seed: 8.5
			}
		];
		const splashGeos = [];
		for (let i = 0; i < splashSpecs.length; i++) {
			const sp = splashSpecs[i];
			const cy = Math.cos(sp.az), cz = Math.sin(sp.az), ty = -cz, tz = cy;
			const g = createCamberedRibbonGeo(qp.ribbonSegs, 3, (u) => {
				const dist = .08 + u * sp.len;
				const flare = Math.pow(u, .76) * sp.spreadR;
				const twist = Math.sin(u * Math.PI) * sp.curl;
				const w = sp.maxW * Math.pow(Math.sin(u * Math.PI), .72) * (1 - .26 * u);
				return {
					pos: [
						sp.dirX * dist,
						cy * flare + ty * twist,
						cz * flare + tz * twist
					],
					binormal: [
						.16 * sp.dirX,
						cy * .62 + ty * .76,
						cz * .62 + tz * .76
					],
					normal: [
						.22,
						ty * .68 - cy * .56,
						tz * .68 - cz * .56
					],
					width: Math.max(.014, w),
					camber: .06 * Math.sin(u * Math.PI)
				};
			});
			setMetaAttribute(g, sp.seed, i, 1, 1);
			splashGeos.push(g);
		}
		const inkConfigs = [
			{
				dirX: 1,
				len: 2.52,
				spread: .42,
				az: .08,
				curl: .18,
				w: .38,
				seed: .4
			},
			{
				dirX: 1,
				len: 2.15,
				spread: .86,
				az: 2.25,
				curl: -.22,
				w: .34,
				seed: 1.6
			},
			{
				dirX: 1,
				len: 2.02,
				spread: .82,
				az: 4.45,
				curl: .2,
				w: .32,
				seed: 2.8
			},
			{
				dirX: -1,
				len: 1.98,
				spread: .46,
				az: 3.2,
				curl: -.18,
				w: .34,
				seed: 3.9
			},
			{
				dirX: -1,
				len: 1.68,
				spread: .82,
				az: 1.25,
				curl: .2,
				w: .3,
				seed: 5.1
			},
			{
				dirX: 1,
				len: 1.84,
				spread: .96,
				az: 1.48,
				curl: .16,
				w: .3,
				seed: 6.2
			}
		];
		const inkGeos = [];
		for (let i = 0; i < inkConfigs.length; i++) {
			const ic = inkConfigs[i];
			const cy = Math.cos(ic.az), cz = Math.sin(ic.az), ty = -cz, tz = cy;
			const g = createCamberedRibbonGeo(20, 2, (u) => {
				const d = .14 + u * ic.len;
				const fl = Math.pow(u, .84) * ic.spread;
				const tw = Math.sin(u * Math.PI) * ic.curl;
				const w = ic.w * Math.pow(Math.sin(u * Math.PI), .72);
				return {
					pos: [
						ic.dirX * d,
						cy * fl + ty * tw,
						cz * fl + tz * tw
					],
					binormal: [
						.12 * ic.dirX,
						cy * .55 + ty * .78,
						cz * .55 + tz * .78
					],
					normal: [
						.2,
						ty * .65 - cy * .6,
						tz * .65 - cz * .6
					],
					width: Math.max(.012, w),
					camber: .03 * Math.sin(u * Math.PI)
				};
			});
			setMetaAttribute(g, ic.seed, i, 2, 1);
			inkGeos.push(g);
		}
		const midSplashInkGeo = mergeIndexedGeometries([
			rippleGeo,
			...splashGeos,
			...inkGeos
		]);
		const arcGeos = [];
		for (let i = 0; i < ARC_CONFIGS.length; i++) {
			const ac = ARC_CONFIGS[i];
			const g = setMetaAttribute(createBrokenShockArcGeo(qp.arcSegs, ac.r, ac.span, ac.w, .07), ac.seed, i, 0, 1);
			arcGeos.push(g);
		}
		const rotatingArcsGeo = mergeIndexedGeometries(arcGeos);
		const fissureGeo = tagSubBatch(createVolumetricCutRibbonGeo(qp.ribbonSegs, BASE_CUT_LENGTH * .56, .86, .56, .06, .4, .14, true), 0);
		const crossGeo = tagSubBatch(createVolumetricCutRibbonGeo(18, BASE_CUT_LENGTH * .34, .28, .22, 0, 2.1, -.08, false), 1);
		const crackConfigs = [
			{
				len: BASE_CUT_LENGTH * .48,
				w: .34,
				rotZ: .03,
				rotX: 0,
				yOff: .04,
				zOff: .04,
				seed: .5
			},
			{
				len: BASE_CUT_LENGTH * .42,
				w: .3,
				rotZ: -.06,
				rotX: 1.57,
				yOff: -.02,
				zOff: -.02,
				seed: 1.9
			},
			{
				len: BASE_CUT_LENGTH * .28,
				w: .24,
				rotZ: .54,
				rotX: .48,
				yOff: .06,
				zOff: .08,
				seed: 3.4
			},
			{
				len: BASE_CUT_LENGTH * .26,
				w: .24,
				rotZ: -.58,
				rotX: -.52,
				yOff: -.05,
				zOff: -.06,
				seed: 4.8
			}
		];
		const crackGeos = [];
		for (let i = 0; i < crackConfigs.length; i++) {
			const cc = crackConfigs[i];
			const g = createCamberedRibbonGeo(26, 2, (u) => {
				const x = (u * 2 - 1) * cc.len;
				const env = Math.pow(Math.sin(u * Math.PI), .55);
				return {
					pos: [
						x,
						0,
						0
					],
					binormal: [
						0,
						1,
						0
					],
					normal: [
						0,
						0,
						1
					],
					width: cc.w * env,
					camber: .02
				};
			});
			const m = new three.Matrix4().makeTranslation(0, cc.yOff, cc.zOff).multiply(new three.Matrix4().makeRotationFromEuler(new three.Euler(cc.rotX, 0, cc.rotZ)));
			g.applyMatrix4(m);
			setMetaAttribute(g, cc.seed, i, 2, 1);
			crackGeos.push(g);
		}
		const heroCutCrackleGeo = mergeIndexedGeometries([
			fissureGeo,
			crossGeo,
			...crackGeos
		]);
		const gpuParticlesGeo = buildStaticGpuParticleBatchGeo(qp, rand);
		const spikeGeos = [
			{
				dir: [
					1,
					.03,
					.07
				],
				tip: 2.25,
				tail: .22,
				w: .14,
				h: .14,
				rank: 0
			},
			{
				dir: [
					-1,
					-.04,
					-.06
				],
				tip: 1.72,
				tail: .18,
				w: .12,
				h: .12,
				rank: 0
			},
			{
				dir: [
					.18,
					.97,
					.14
				],
				tip: 1.54,
				tail: .16,
				w: .112,
				h: .112,
				rank: 0
			},
			{
				dir: [
					-.22,
					-.95,
					-.14
				],
				tip: 1.32,
				tail: .15,
				w: .102,
				h: .102,
				rank: 0
			},
			{
				dir: [
					.26,
					.18,
					.94
				],
				tip: 1.58,
				tail: .16,
				w: .112,
				h: .112,
				rank: 1
			},
			{
				dir: [
					-.24,
					-.14,
					-.95
				],
				tip: 1.3,
				tail: .15,
				w: .1,
				h: .1,
				rank: 1
			},
			{
				dir: [
					.78,
					.54,
					.3
				],
				tip: 1.24,
				tail: .12,
				w: .088,
				h: .088,
				rank: 1
			},
			{
				dir: [
					-.72,
					-.6,
					.34
				],
				tip: 1.06,
				tail: .12,
				w: .08,
				h: .08,
				rank: 1
			},
			{
				dir: [
					.6,
					-.64,
					-.46
				],
				tip: .96,
				tail: .11,
				w: .074,
				h: .074,
				rank: 2
			},
			{
				dir: [
					-.56,
					.66,
					-.48
				],
				tip: .92,
				tail: .11,
				w: .072,
				h: .072,
				rank: 2
			}
		].map((sp, i) => createDirectedSpikeGeo(sp.dir, sp.tip, sp.tail, sp.w, sp.h, i * .73 + .2, sp.rank));
		const coreGeo = setMetaAttribute(createStarDiamondCoreGeo(.28, .24, .23, 28, 14), 0, 0, 1, 1);
		const bundle = {
			groundGeo,
			backAtmoGeo,
			midSplashInkGeo,
			rotatingArcsGeo,
			heroCutCrackleGeo,
			gpuParticlesGeo,
			frontCoreSpikesGeo: mergeIndexedGeometries([...spikeGeos, coreGeo])
		};
		if (_sharedGeoCache.size >= MAX_GEO_CACHE_ENTRIES) {
			for (const [k, old] of _sharedGeoCache.entries()) if (old.refCount <= 0) {
				Object.values(old.bundle).forEach((g) => g.dispose());
				_sharedGeoCache.delete(k);
				break;
			}
		}
		_sharedGeoCache.set(key, {
			bundle,
			refCount: 1
		});
		return bundle;
	}
	function releaseSharedBatchGeometries(key) {
		if (!key) return;
		const entry = _sharedGeoCache.get(key);
		if (!entry) return;
		entry.refCount -= 1;
		if (entry.refCount <= 0) {
			Object.values(entry.bundle).forEach((g) => g.dispose());
			_sharedGeoCache.delete(key);
		}
	}
	function disposeSharedSlashHitResources() {
		for (const entry of _sharedGeoCache.values()) Object.values(entry.bundle).forEach((g) => g.dispose());
		_sharedGeoCache.clear();
		if (_sharedHitAtlas) {
			_sharedHitAtlas.dispose();
			_sharedHitAtlas = null;
		}
	}
	const GLSL_COMMON = `
precision highp float;
float safePow(float x, float e) { return pow(max(x, 0.0001), e); }
uniform float uEncodeSrgb;
vec3 finalizeOutColor(vec3 col) {
  if (uEncodeSrgb > 0.5) {
    vec3 c = max(col, vec3(0.0));
    float maxC = max(c.r, max(c.g, c.b));
    if (maxC > 0.94) {
      float compressed = 0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 0.85);
      c *= compressed / maxC;
    }
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }
  return col;
}
float triWave(float x) { return abs(fract(x) * 2.0 - 1.0) * 2.0 - 1.0; }
`;
	const GROUND_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
	const GROUND_BOUNCE_FRAG = `
${GLSL_COMMON}
uniform float uProgress;
uniform float uIntensity;
uniform float uCancelFade;
uniform vec3 uColorGold;
uniform vec3 uColorCrimson;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float rDist = length(p);
  if (rDist >= 1.0) discard;

  float borderFade = safePow(1.0 - smoothstep(0.28, 0.96, rDist), 1.85);
  float rCore = length(p * vec2(1.55, 1.55));
  float rCut  = length(p * vec2(1.12, 2.85));

  float env = (1.0 - smoothstep(0.14, 0.96, uProgress)) * uCancelFade;
  float glowCore = exp(-rCore * rCore * 3.6) * 0.24;
  float glowCut  = exp(-rCut * rCut * 3.4) * 0.16;
  float alpha = clamp((glowCore + glowCut) * borderFade * env, 0.0, 0.24);
  if (alpha < 0.0012) discard;

  float hot = exp(-rCore * rCore * 7.8) * (1.0 - uProgress * 0.62);
  vec3 col = mix(uColorCrimson * 1.14, uColorGold * (1.18 * uIntensity), clamp(hot * 0.78, 0.0, 1.0));
  gl_FragColor = vec4(finalizeOutColor(col), alpha);
}
`;
	const BACK_ATMO_VERT = `
attribute vec4 aMeta;
uniform vec3 uScale0;
uniform vec3 uScale1;
uniform vec2 uVis2;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vNormalV;
varying vec3 vViewDirV;
void main() {
  float isWash = step(0.5, aMeta.z);
  float vis = mix(uVis2.x, uVis2.y, isWash);
  if (vis < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 sc = mix(uScale0, uScale1, isWash);
  vec3 p = position * sc;
  vUv = uv;
  vMeta = aMeta;
  vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  vNormalV = normalize(normalMatrix * (normal / max(sc, vec3(0.001))));
  vViewDirV = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;
	const BACK_ATMO_FRAG = `
${GLSL_COMMON}
uniform sampler2D uAtlas;
uniform vec2 uProg2; // x = smoke progress, y = wash progress
uniform float uTime;
uniform float uCancelFade;
uniform vec3 uColorGold;
uniform vec3 uColorCrimson;
uniform vec3 uColorInk;
uniform vec3 uColorSmoke;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vNormalV;
varying vec3 vViewDirV;

void main() {
  float u = vUv.x;
  float v = vUv.y;
  float edge = abs(v * 2.0 - 1.0);
  float seed = vMeta.x;
  float outDir = (u - 0.5) * 2.0;
  float ends = smoothstep(0.0, 0.24, u) * (1.0 - smoothstep(0.76, 1.0, u));

  if (vMeta.z > 0.5) {
    // Layer 10: Painterly Crimson Pigment-Mist Wash
    float uProgress = uProg2.y;
    vec4 tA = texture2D(uAtlas, vec2(u * 1.6 - outDir * uTime * 1.2 + seed * 0.29, v * 0.95 + seed * 0.17));
    vec4 tB = texture2D(uAtlas, vec2(u * 2.8 - outDir * uTime * 1.8 + seed * 0.51, v * 1.35));
    float wash = tA.b * 0.62 + tB.b * 0.38;
    float radSoft = 1.0 - smoothstep(0.10 + wash * 0.36, 0.96, edge);
    float env = (1.0 - smoothstep(0.24, 0.96, uProgress)) * uCancelFade;
    float alpha = ends * radSoft * (0.44 + 0.56 * wash) * env * 0.30;
    if (alpha < 0.012) discard;

    vec3 col = mix(uColorCrimson * 0.88, mix(uColorCrimson, uColorGold, 0.36) * 0.96, (1.0 - edge) * (0.55 + 0.45 * wash));
    col = min(col, vec3(0.92));
    gl_FragColor = vec4(finalizeOutColor(col), clamp(alpha, 0.0, 0.32));
  } else {
    // Layer 15: Aspect-Corrected Fresnel-Faded Cel-Billow Smoke Wakes
    float uProgress = uProg2.x;
    vec4 sA = texture2D(uAtlas, vec2(u * 4.2 - outDir * uTime * 0.95 + seed * 0.29, v * 1.15 + seed * 0.17));
    vec4 sB = texture2D(uAtlas, vec2(u * 7.6 - outDir * uTime * 1.45 + seed * 0.51, v * 1.85 + 0.31));
    float puff = sA.a * 0.62 + sB.a * 0.38;
    float ndv = clamp(abs(dot(normalize(vNormalV), normalize(vViewDirV))), 0.0, 1.0);
    float viewSoft = smoothstep(0.12, 0.62, safePow(ndv, 1.25));
    float wSoft = 1.0 - smoothstep(0.14 + puff * 0.44, 0.96, edge);
    float env = smoothstep(0.0, 0.12, uProgress) * (1.0 - smoothstep(0.46, 0.98, uProgress)) * uCancelFade;
    float billow = smoothstep(0.38 + uProgress * 0.16, 0.72 + uProgress * 0.10, puff * 0.76 + sA.b * 0.24);
    float alpha = ends * wSoft * billow * viewSoft * env * 0.28;
    if (alpha < 0.010) discard;

    vec3 darkWisp = mix(uColorInk * 1.15, uColorSmoke * 0.66, 0.72);
    vec3 lightWisp = uColorSmoke * 1.18;
    vec3 col = mix(darkWisp, lightWisp, smoothstep(0.36, 0.76, puff));
    col = mix(col, uColorCrimson * 0.78 + uColorGold * 0.26, (1.0 - uProgress) * (1.0 - edge) * 0.22);
    gl_FragColor = vec4(finalizeOutColor(col), clamp(alpha, 0.0, 0.30));
  }
}
`;
	const THREE_SUB_VERT = `
attribute vec4 aMeta;
uniform vec3 uScale0;
uniform vec3 uScale1;
uniform vec3 uScale2;
uniform vec3 uVis3;
uniform mat3 uSub1Rot;
uniform float uUseSub1Rot;
varying vec2 vUv;
varying vec4 vMeta;
void main() {
  float sub = aMeta.z;
  float vis = (sub < 0.5) ? uVis3.x : ((sub < 1.5) ? uVis3.y : uVis3.z);
  if (vis < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 sc = (sub < 0.5) ? uScale0 : ((sub < 1.5) ? uScale1 : uScale2);
  vec3 p = position * sc;
  if (uUseSub1Rot > 0.5 && sub > 0.5 && sub < 1.5) {
    p = uSub1Rot * p;
  }
  vUv = uv;
  vMeta = aMeta;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;
	const MID_SPLASH_INK_FRAG = `
${GLSL_COMMON}
uniform sampler2D uAtlas;
uniform vec3 uProg3; // x = ripple, y = splash, z = ink
uniform float uIntensity;
uniform float uBrush;
uniform float uTime;
uniform float uCancelFade;
uniform vec3 uColorCore;
uniform vec3 uColorGold;
uniform vec3 uColorCrimson;
uniform vec3 uColorInk;
varying vec2 vUv;
varying vec4 vMeta;

void main() {
  float u = vUv.x;
  float v = vUv.y;
  float seed = vMeta.x;
  float sub = vMeta.z;

  if (sub < 0.5) {
    // Layer 8: Clean Single-Stroke Broken Cel-Shock Crescents
    float uProgress = uProg3.x;
    vec4 tex = texture2D(uAtlas, vec2(u * 1.8 - uTime * 1.2 + seed * 0.37, 0.32 + v * 0.14));
    float gapField = tex.g * 0.54 + tex.b * 0.46;
    float gapMask = smoothstep(0.47 + uProgress * 0.24, 0.62 + uProgress * 0.20, gapField);
    float singleStroke = smoothstep(0.24 + uProgress * 0.24, 0.72, v) * (1.0 - smoothstep(0.82, 1.0, v));
    float env = (1.0 - smoothstep(0.24, 1.0, uProgress)) * uCancelFade;
    float alpha = singleStroke * gapMask * env * 0.48;
    if (alpha < 0.015) discard;

    vec3 col = mix(uColorInk, uColorCrimson * 1.24, smoothstep(0.28, 0.64, v));
    col = mix(col, uColorGold * 1.28, smoothstep(0.66, 0.92, v) * (1.0 - uProgress * 0.68));
    gl_FragColor = vec4(finalizeOutColor(col * (0.94 + 0.10 * uIntensity)), clamp(alpha, 0.0, 0.50));
  } else if (sub < 1.5) {
    // Layer 6: 8 Bold 3D Conical Relink Flame-Ink Splash Ribbons
    float uProgress = uProg3.y;
    float edge = abs(v * 2.0 - 1.0);
    vec4 tA = texture2D(uAtlas, vec2(u * 2.0 - uTime * 2.8 + seed * 0.31, v * 1.05 + seed * 0.23));
    vec4 tB = texture2D(uAtlas, vec2(u * 3.6 - uTime * 4.0 + seed * 0.59, v * 1.55));
    float bristle = tA.r * 0.56 + tB.r * 0.44;
    float splash = tA.g * 0.62 + tB.g * 0.38;
    float wash = tA.b * 0.62 + tB.b * 0.38;

    float erode = smoothstep(0.16, 0.96, uProgress);
    float tailChase = smoothstep(erode * 0.80 - 0.18 + (bristle - 0.5) * 0.18, erode * 0.80 + 0.06, u);
    float rootFade = smoothstep(0.0, 0.18, u);
    float tipFade = 1.0 - smoothstep(0.72, 1.0, u);

    float wCut = (0.46 + 0.48 * splash - erode * 0.40) * mix(0.62, 1.0, rootFade) * tipFade;
    float wMask = 1.0 - smoothstep(wCut - 0.14, wCut + 0.03, edge);
    float holeM = smoothstep(erode * 0.96 - 0.06, erode * 0.96 + 0.06, wash * 0.66 + (1.0 - edge) * 0.34);
    float env = (1.0 - smoothstep(0.76, 1.0, uProgress)) * uCancelFade;
    float alpha = tailChase * rootFade * wMask * holeM * env * 0.90;
    if (alpha < 0.02) discard;

    float heat = clamp((1.0 - edge * 0.82) * (1.0 - u * 0.38) * (0.56 + 0.44 * splash) - erode * 0.28, 0.0, 1.0);
    vec3 col = mix(uColorInk, uColorCrimson * 1.22, smoothstep(0.06, 0.30, heat));
    col = mix(col, mix(uColorCrimson, uColorGold, 0.30) * 1.26, smoothstep(0.32, 0.60, heat));
    col = mix(col, uColorGold * 1.32, smoothstep(0.62, 0.84, heat));
    col = mix(col, uColorCore * 1.40, smoothstep(0.84, 0.96, heat));

    float inkEdge = smoothstep(wCut - 0.16, wCut, edge) * (0.56 + 0.28 * uBrush);
    float inkHole = (1.0 - smoothstep(0.02, 0.18, holeM)) * 0.76;
    col = mix(col, uColorInk, clamp(max(inkEdge, inkHole), 0.0, 0.82));

    float hdr = mix(1.0, 1.12 * uIntensity, smoothstep(0.68, 0.94, heat) * (1.0 - erode * 0.55));
    gl_FragColor = vec4(finalizeOutColor(col * hdr), clamp(alpha, 0.0, 0.94));
  } else {
    // Layer 9: Split-Bristle Calligraphic Sumi-Ink Impact Splatter
    float uProgress = uProg3.z;
    float edge = abs(v * 2.0 - 1.0);
    vec4 tA = texture2D(uAtlas, vec2(u * 2.0 - uTime * 2.4 + seed * 0.33, v * 1.05 + seed * 0.21));
    vec4 tB = texture2D(uAtlas, vec2(u * 3.4 - uTime * 3.2 + seed * 0.61, v * 1.50));
    float bristle = tA.r * 0.54 + tB.r * 0.46;
    float erode = smoothstep(0.22, 0.96, uProgress);

    float rootFade = smoothstep(0.0, 0.18, u);
    float tipFade = 1.0 - smoothstep(0.78, 1.0, u);
    float hairSplits = smoothstep(0.34 + erode * 0.42, 0.62 + erode * 0.32, bristle);
    float strokeBreak = smoothstep(0.22, 0.60, tA.b + (1.0 - edge) * 0.24);
    float wCut = (0.46 + 0.48 * tA.r - erode * 0.36) * rootFade * tipFade;
    float wMask = 1.0 - smoothstep(wCut - 0.14, wCut + 0.02, edge);
    float env = (1.0 - smoothstep(0.74, 1.0, uProgress)) * uCancelFade;

    float alpha = wMask * hairSplits * strokeBreak * env * (0.70 + 0.26 * uBrush);
    if (alpha < 0.025) discard;

    vec3 col = mix(uColorInk * 0.72, uColorCrimson * 0.94, smoothstep(0.56, 0.90, bristle * (1.0 - edge)));
    gl_FragColor = vec4(finalizeOutColor(col), clamp(alpha, 0.0, 0.90));
  }
}
`;
	const ROTATING_ARCS_VERT = `
attribute vec4 aMeta;
uniform mat3 uTilt0;
uniform mat3 uTilt1;
uniform mat3 uTilt2;
uniform vec3 uArcSpin;
uniform float uArcScale;
varying vec2 vUv;
varying vec4 vMeta;
void main() {
  float idx = aMeta.y;
  float ang = (idx < 0.5) ? uArcSpin.x : ((idx < 1.5) ? uArcSpin.y : uArcSpin.z);
  float c = cos(ang), s = sin(ang);
  vec3 spun = vec3(position.x * c - position.y * s, position.x * s + position.y * c, position.z);
  vec3 tilted = (idx < 0.5) ? (uTilt0 * spun) : ((idx < 1.5) ? (uTilt1 * spun) : (uTilt2 * spun));
  vUv = uv;
  vMeta = aMeta;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(tilted * uArcScale, 1.0);
}
`;
	const ROTATING_ARCS_FRAG = `
${GLSL_COMMON}
uniform sampler2D uAtlas;
uniform float uProgress;
uniform float uIntensity;
uniform float uBrush;
uniform float uTime;
uniform float uCancelFade;
uniform vec3 uColorCore;
uniform vec3 uColorGold;
uniform vec3 uColorCrimson;
uniform vec3 uColorInk;
varying vec2 vUv;
varying vec4 vMeta;

void main() {
  float u = vUv.x;
  float v = vUv.y;
  float edge = abs(v * 2.0 - 1.0);
  float seed = vMeta.x;

  vec4 tA = texture2D(uAtlas, vec2(u * 2.0 - uTime * 2.8 + seed * 0.31, v * 1.05 + seed * 0.23));
  vec4 tB = texture2D(uAtlas, vec2(u * 3.6 - uTime * 4.0 + seed * 0.59, v * 1.55));
  float bristle = tA.r * 0.56 + tB.r * 0.44;
  float splash = tA.g * 0.62 + tB.g * 0.38;
  float wash = tA.b * 0.62 + tB.b * 0.38;

  float erode = smoothstep(0.28, 0.98, uProgress);
  float tailRetract = smoothstep(erode * 0.82 - 0.18 + (bristle - 0.5) * 0.18, erode * 0.82 + 0.06, u);
  float ends = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.80, 1.0, u));
  float toothLick = 0.16 * sin(u * 20.0 - uTime * 9.0 + seed * 2.0);
  float wCut = (0.48 + 0.44 * splash + toothLick * (1.0 - u * 0.4) - erode * 0.36) * ends;
  float wMask = 1.0 - smoothstep(wCut - 0.12, wCut + 0.02, edge);
  float breakM = smoothstep(erode * 0.96 - 0.06, erode * 0.96 + 0.06, wash * 0.64 + bristle * 0.22 + (1.0 - edge) * 0.22);
  float env = (1.0 - smoothstep(0.76, 1.0, uProgress)) * uCancelFade;
  float alpha = tailRetract * wMask * breakM * env * 0.94;
  if (alpha < 0.02) discard;

  float heat = clamp((1.0 - edge * 0.78) * (0.34 + 0.66 * u) + (splash - 0.5) * 0.18 - erode * 0.24, 0.0, 1.0);
  vec3 col = mix(uColorInk, uColorCrimson * 1.24, smoothstep(0.08, 0.32, heat));
  col = mix(col, mix(uColorCrimson, uColorGold, 0.32) * 1.28, smoothstep(0.36, 0.62, heat));
  col = mix(col, uColorGold * 1.34, smoothstep(0.62, 0.82, heat));
  col = mix(col, uColorCore * 1.44, smoothstep(0.82, 0.96, heat));

  float inkTrim = smoothstep(wCut - 0.16, wCut, edge) * (0.64 + 0.26 * uBrush);
  float inkErode = (1.0 - smoothstep(0.02, 0.16, breakM)) * 0.78;
  float dryGroove = (1.0 - smoothstep(0.24, 0.48, bristle)) * (1.0 - smoothstep(0.50, 0.88, u)) * 0.42 * uBrush;
  col = mix(col, uColorInk, clamp(max(inkTrim, inkErode) + dryGroove, 0.0, 0.84));

  float hdr = mix(1.0, 1.12 * uIntensity, smoothstep(0.66, 0.94, heat) * (1.0 - erode * 0.5));
  gl_FragColor = vec4(finalizeOutColor(col * hdr), clamp(alpha, 0.0, 0.96));
}
`;
	const HERO_CUT_CRACKLE_FRAG = `
${GLSL_COMMON}
uniform sampler2D uAtlas;
uniform vec3 uProg3; // x = fissure, y = cross, z = crackle
uniform float uIntensity;
uniform float uBrush;
uniform float uTime;
uniform float uCancelFade;
uniform vec3 uColorCore;
uniform vec3 uColorGold;
uniform vec3 uColorCrimson;
uniform vec3 uColorInk;
varying vec2 vUv;
varying vec4 vMeta;

void main() {
  float u = vUv.x;
  float v = vUv.y;
  float seed = vMeta.x;
  float sub = vMeta.z;

  if (sub > 1.5) {
    // Layer 5: True Piecewise-Linear Sharp Angular Impact Fracture Crackle
    float uProgress = uProg3.z;
    float stepTime = floor(uTime * 22.0) * 0.37;
    float k1 = triWave(u * 5.2 + seed * 1.31 + stepTime * 0.18);
    float k2 = triWave(u * 11.4 - seed * 2.17 + stepTime * 0.25) * 0.42;
    float k3 = triWave(u * 21.0 + seed * 0.73) * 0.16;
    float jag = clamp((k1 + k2 + k3) * 0.28, -0.40, 0.40);
    float dist = abs(v - (0.5 + jag)) * 2.0;

    vec4 tA = texture2D(uAtlas, vec2(u * 2.6 - uTime * 3.8 + seed * 0.27, v * 1.2));
    float ends = smoothstep(0.03, 0.14, u) * (1.0 - smoothstep(0.84, 1.0, u));
    float erode = smoothstep(0.18, 1.0, uProgress);
    float widthLim = mix(0.19, 0.06, erode) * ends;
    float bolt = 1.0 - smoothstep(widthLim * 0.28, widthLim, dist);
    float breakM = smoothstep(erode * 0.98 - 0.08, erode * 0.98 + 0.06, tA.b + 0.24);
    float env = (1.0 - smoothstep(0.42, 1.0, uProgress)) * uCancelFade;
    float alpha = bolt * breakM * env * 0.94;
    if (alpha < 0.02) discard;

    float spine = 1.0 - smoothstep(0.0, widthLim * 0.45, dist);
    vec3 col = mix(uColorCrimson * 1.26, uColorGold * 1.32, smoothstep(0.18, 0.62, spine));
    col = mix(col, uColorCore * 1.44, smoothstep(0.64, 0.94, spine));
    gl_FragColor = vec4(finalizeOutColor(col * (0.94 + 0.13 * uIntensity)), clamp(alpha, 0.0, 0.96));
    return;
  }

  float edge = abs(v * 2.0 - 1.0);
  float distFromHit = abs(u - 0.44) * 2.0;
  float outDir = clamp((u - 0.44) * 5.0, -1.0, 1.0);
  vec4 tA = texture2D(uAtlas, vec2(u * 2.1 - outDir * uTime * 3.4 + seed * 0.31, v * 1.05 + seed * 0.19));
  vec4 tB = texture2D(uAtlas, vec2(u * 3.6 - outDir * uTime * 4.8 + seed * 0.43, v * 1.65));
  float bristle = tA.r * 0.58 + tB.r * 0.42;
  float splash = tA.g * 0.62 + tB.g * 0.38;
  float wash = tA.b * 0.64 + tB.b * 0.36;
  float ends = smoothstep(0.0, 0.09, u) * (1.0 - smoothstep(0.91, 1.0, u));

  if (sub > 0.5) {
    // Layer 4: Secondary Cross Needle
    float uProgress = uProg3.y;
    float erode = smoothstep(0.14, 0.96, uProgress);
    float wLim = (0.58 + 0.34 * bristle - erode * 0.52) * ends;
    float wMask = 1.0 - smoothstep(wLim - 0.16, wLim + 0.03, edge);
    float env = (1.0 - smoothstep(0.22, 1.0, uProgress)) * uCancelFade;
    float alpha = wMask * env;
    if (alpha < 0.02) discard;

    float heat = clamp((1.0 - edge * 0.88) * (1.0 - distFromHit * 0.54) * (1.0 - uProgress * 0.40), 0.0, 1.0);
    vec3 darkTip = mix(uColorInk, uColorCrimson * 0.90, 0.45);
    vec3 col = mix(darkTip, uColorCrimson * 1.24, smoothstep(0.08, 0.34, heat));
    col = mix(col, uColorGold * 1.32, smoothstep(0.34, 0.66, heat));
    col = mix(col, uColorCore * 1.44, smoothstep(0.68, 0.92, heat));
    col = mix(col, darkTip, smoothstep(0.55, 0.94, edge) * 0.58);
    gl_FragColor = vec4(finalizeOutColor(col * (0.94 + 0.13 * uIntensity)), clamp(alpha, 0.0, 0.96));
  } else {
    // Layer 3: Hero 3-Plane Volumetric Diagonal Blade-Cut Fissure
    float uProgress = uProg3.x;
    float erode = smoothstep(0.14, 0.96, uProgress);
    float grainCell = sin(u * 64.0) * sin(v * 22.0) * 0.5 + 0.5;
    float outerStipple = mix(1.0, 0.72 + 0.28 * smoothstep(0.25, 0.75, grainCell), smoothstep(0.45, 0.92, edge) * 0.55);

    float edgeCut = (0.48 + 0.46 * splash + (bristle - 0.5) * 0.16 * uBrush - erode * 0.48) * ends;
    float shapeM = 1.0 - smoothstep(edgeCut - 0.14, edgeCut + 0.03, edge);
    float dissolveField = wash * 0.58 + bristle * 0.24 + (1.0 - edge) * 0.24;
    float dissolveM = smoothstep(erode * 1.02 - 0.06, erode * 1.02 + 0.06, dissolveField);
    float env = (1.0 - smoothstep(0.76, 1.0, uProgress)) * uCancelFade;
    float alpha = shapeM * dissolveM * outerStipple * env;
    if (alpha < 0.02) discard;

    float centerGlow = exp(-safePow(distFromHit / 0.50, 2.0)) * (1.0 - smoothstep(0.10, 0.56, uProgress));
    float spine = 1.0 - smoothstep(0.06, 0.46, edge);
    float heat = clamp(spine * 0.60 + centerGlow * 0.42 + (splash - 0.48) * 0.20 - distFromHit * 0.30 - erode * 0.34, 0.0, 1.0);

    vec3 deepWine = mix(uColorInk, uColorCrimson * 0.58, 0.56);
    vec3 vermilion = mix(uColorCrimson, uColorGold, 0.24);
    vec3 col = mix(uColorInk, deepWine, smoothstep(0.04, 0.18, heat));
    col = mix(col, uColorCrimson * 1.24, smoothstep(0.18, 0.44, heat));
    col = mix(col, vermilion * 1.26, smoothstep(0.44, 0.66, heat));
    col = mix(col, uColorGold * 1.30, smoothstep(0.66, 0.84, heat));
    col = mix(col, uColorCore * 1.44, smoothstep(0.84, 0.96, heat));

    float inkLip = smoothstep(edgeCut - 0.18, edgeCut, edge) * (0.58 + 0.30 * uBrush);
    float inkDissolve = (1.0 - smoothstep(0.02, 0.18, dissolveM)) * 0.80;
    float dryGroove = (1.0 - smoothstep(0.24, 0.52, bristle)) * smoothstep(0.24, 0.72, edge) * 0.46 * uBrush;
    col = mix(col, uColorInk, clamp(max(inkLip * 0.74, inkDissolve) + dryGroove, 0.0, 0.86));

    float hdr = mix(1.0, 1.13 * uIntensity, smoothstep(0.68, 0.94, heat) * (1.0 - erode * 0.55));
    gl_FragColor = vec4(finalizeOutColor(col * hdr), clamp(alpha * 0.96, 0.0, 0.98));
  }
}
`;
	const GPU_PARTICLES_VERT = `
attribute vec4 aP0; // origin.xyz, delay/initDist
attribute vec4 aP1; // dirOrVel.xyz, speed
attribute vec4 aP2; // life, drag/swirlFreq, gravity, rankNorm
attribute vec4 aP3; // scaleXYZ, colorMix
attribute vec4 aP4; // axis*spinSpd, packed(kind + phaseFrac*0.95)

uniform float uAfterHit;
uniform float uRadScale;
uniform float uSparkEnergy;
uniform float uDensity;
uniform float uCancelFade;
uniform vec4 uLayerVis; // x=rays(0), y=sparks(1), z=shards(2), w=embers(3)
uniform mat3 uCutRotMat;
uniform vec3 uColorCore;
uniform vec3 uColorGold;
uniform vec3 uColorCrimson;
uniform vec3 uColorInk;

varying vec4 vColorLife;
varying vec2 vUv;
varying float vKind;

vec3 rotAxisAngle(vec3 v, vec3 k, float ang) {
  float c = cos(ang), s = sin(ang);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

vec3 alignXToDir(vec3 localP, vec3 d) {
  vec3 up = abs(d.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
  vec3 side = normalize(cross(up, d));
  vec3 orthoUp = cross(d, side);
  return d * localP.x + orthoUp * localP.y + side * localP.z;
}

void main() {
  float kind = floor(aP4.w + 0.001);
  float phase = (aP4.w - kind) * (6.2831853 / 0.95);
  float rankNorm = aP2.w;

  float layerOn = (kind < 0.5) ? uLayerVis.x : ((kind < 1.5) ? uLayerVis.y : ((kind < 2.5) ? uLayerVis.z : uLayerVis.w));
  if (layerOn < 0.5 || rankNorm > uDensity) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vColorLife = vec4(0.0);
    return;
  }

  float life = aP2.x;
  float colorMix = aP3.w;
  vec3 worldLocalPos = vec3(0.0);
  vec3 col = uColorGold;
  float alpha = 0.0;

  if (kind < 0.5) {
    // Kind 0: Layer 11 — Hierarchical Straight Lance Rays (cutFrame space)
    if (uAfterHit < 0.0 || uAfterHit >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColorLife = vec4(0.0);
      return;
    }
    float rp = uAfterHit / life;
    float spdMul = 0.72 + 0.28 * uSparkEnergy;
    float dist = (aP0.w + aP1.w * spdMul * uAfterHit * (1.0 - rp * 0.34)) * uRadScale;
    float lenS = aP3.x * (0.95 + 0.45 * (1.0 - rp)) * uRadScale;
    float thkS = aP3.y * (1.0 - rp * 0.58) * uRadScale;
    vec3 center = aP1.xyz * dist;
    vec3 local = alignXToDir(vec3(position.x * lenS, position.y * thkS, position.z * thkS), aP1.xyz);
    worldLocalPos = uCutRotMat * (center + local);
    alpha = (1.0 - smoothstep(0.28, 1.0, rp)) * uCancelFade;
    col = (colorMix < 0.16)
      ? mix(uColorCore, uColorGold, 0.30)
      : ((colorMix < 0.56) ? mix(uColorGold, uColorCrimson, 0.20) : mix(uColorCrimson, uColorGold, 0.26));
  } else if (kind < 1.5) {
    // Kind 1: Layer 12 — Directional Blade-Hit Sparks (cutFrame space)
    float age = uAfterHit - aP0.w;
    if (age < 0.0 || age >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColorLife = vec4(0.0);
      return;
    }
    float sp = age / life;
    float k = aP2.y;
    float disp = (1.0 - exp(-k * age)) / k;
    float v0 = aP1.w * uSparkEnergy;
    float curSpd = v0 * exp(-k * age);
    float grav = aP2.z;
    vec3 center = (aP0.xyz + aP1.xyz * (v0 * disp) + vec3(0.0, 0.5 * grav * age * age, 0.0)) * uRadScale;
    vec3 vel = aP1.xyz * curSpd + vec3(0.0, grav * age, 0.0);
    float vLen = length(vel);
    vec3 fwd = vLen > 1e-4 ? (vel / vLen) : aP1.xyz;
    float stretch = aP3.x * (0.68 + min(2.0, vLen * 0.22)) * (1.0 - sp * 0.48) * uRadScale;
    float thick = aP3.x * (1.0 - sp * 0.54) * uRadScale;
    vec3 local = alignXToDir(vec3(position.x * stretch, position.y * thick, position.z * thick), fwd);
    worldLocalPos = uCutRotMat * (center + local);
    alpha = (1.0 - smoothstep(0.36, 1.0, sp)) * uCancelFade;
    col = (colorMix < 0.14)
      ? mix(uColorCore, uColorGold, 0.30)
      : ((colorMix < 0.54) ? mix(uColorGold, uColorCrimson, 0.18) : mix(uColorCrimson, uColorGold, 0.24));
  } else if (kind < 2.5) {
    // Kind 2: Layer 13 — Explosive Charred Cinder Shards (cutFrame space)
    if (uAfterHit < 0.0 || uAfterHit >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColorLife = vec4(0.0);
      return;
    }
    float shp = uAfterHit / life;
    float k = aP2.y;
    float disp = (1.0 - exp(-k * uAfterHit)) / k;
    float v0 = aP1.w * uSparkEnergy;
    float grav = aP2.z;
    vec3 center = (aP0.xyz + aP1.xyz * (v0 * disp) + vec3(0.0, 0.5 * grav * uAfterHit * uAfterHit, 0.0)) * uRadScale;
    float shrink = (1.0 - smoothstep(0.55, 1.0, shp) * 0.72) * uRadScale;
    float spinMag = length(aP4.xyz);
    vec3 axis = aP4.xyz / max(spinMag, 1e-5);
    vec3 local = rotAxisAngle(position * (aP3.xyz * shrink), axis, uAfterHit * spinMag);
    worldLocalPos = uCutRotMat * (center + local);
    alpha = (1.0 - smoothstep(0.52, 1.0, shp)) * uCancelFade;
    col = (colorMix < 0.44)
      ? mix(uColorGold, uColorCrimson, shp * 0.65)
      : mix(uColorCrimson, uColorInk, shp * 0.45);
  } else {
    // Kind 3: Layer 14 — Rising Tumbling Embers & Ash Flecks (hitAnchor world-up space!)
    float age = uAfterHit - aP0.w;
    if (age < 0.0 || age >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColorLife = vec4(0.0);
      return;
    }
    float ep = age / life;
    float swirlFreq = aP2.y;
    float swirlX = sin(age * swirlFreq + phase) * 0.28 * ep;
    float swirlZ = cos(age * swirlFreq * 0.85 + phase) * 0.28 * ep;
    vec3 center = vec3(
      aP0.x + aP1.x * age * (1.0 - ep * 0.35) + swirlX,
      aP0.y + aP1.y * age,
      aP0.z + aP1.z * age * (1.0 - ep * 0.35) + swirlZ
    ) * uRadScale;
    float flicker = 0.76 + 0.24 * sin(age * 19.0 + phase);
    float envS = (0.48 + 0.72 * sin(ep * 3.14159265)) * flicker * uRadScale;
    float spinMag = length(aP4.xyz);
    vec3 axis = aP4.xyz / max(spinMag, 1e-5);
    vec3 local = rotAxisAngle(position * (aP3.xyz * envS), axis, phase + age * spinMag);
    worldLocalPos = center + local;
    alpha = smoothstep(0.0, 0.12, ep) * (1.0 - smoothstep(0.58, 1.0, ep)) * 0.96 * uCancelFade;
    col = (colorMix > 0.66)
      ? mix(uColorInk, uColorCrimson, 0.18 * (1.0 - ep))
      : ((colorMix < 0.36) ? mix(uColorGold, uColorCore, (1.0 - ep) * 0.24) : mix(uColorCrimson, uColorGold, (1.0 - ep) * 0.24));
  }

  vUv = uv;
  vKind = kind;
  vColorLife = vec4(col, alpha);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(worldLocalPos, 1.0);
}
`;
	const GPU_PARTICLES_FRAG = `
${GLSL_COMMON}
uniform float uIntensity;
uniform vec3 uColorCrimson;
uniform vec3 uColorInk;
varying vec4 vColorLife;
varying vec2 vUv;
varying float vKind;

void main() {
  float a = vColorLife.a;
  if (a <= 0.01) discard;

  if (vKind < 0.5) {
    float tip = smoothstep(0.42, 0.92, vUv.x);
    vec3 darkTip = mix(uColorInk, uColorCrimson * 1.15, 0.62);
    vec3 col = mix(vColorLife.rgb * (1.34 * uIntensity), darkTip, tip * 0.74);
    gl_FragColor = vec4(finalizeOutColor(col), a);
  } else if (vKind < 1.5) {
    float rim = smoothstep(0.44, 0.92, vUv.x);
    vec3 coreCol = mix(vColorLife.rgb, vec3(1.0, 0.98, 0.86), (1.0 - vUv.x) * 0.60) * (1.36 * uIntensity);
    vec3 col = mix(coreCol, uColorCrimson * 1.24, rim * 0.72);
    gl_FragColor = vec4(finalizeOutColor(col), a);
  } else if (vKind < 2.5) {
    float hotEdge = 1.0 - smoothstep(0.08, 0.55, vUv.x);
    vec3 col = mix(uColorInk * 0.82, vColorLife.rgb * (1.30 * uIntensity), hotEdge * 0.86);
    gl_FragColor = vec4(finalizeOutColor(col), a);
  } else {
    float lum = dot(vColorLife.rgb, vec3(0.299, 0.587, 0.114));
    float hotEdge = 1.0 - smoothstep(0.08, 0.72, vUv.x);
    if (lum < 0.18) {
      vec3 col = mix(uColorInk * 0.85, uColorCrimson * 1.15, hotEdge * 0.58);
      gl_FragColor = vec4(finalizeOutColor(col), a);
    } else {
      vec3 rimCol = mix(uColorCrimson * 1.18, vColorLife.rgb, 0.55);
      vec3 hotCol = mix(vColorLife.rgb, vec3(1.0, 0.97, 0.80), 0.58) * (1.36 * uIntensity);
      vec3 col = mix(rimCol, hotCol, hotEdge);
      gl_FragColor = vec4(finalizeOutColor(col), a);
    }
  }
}
`;
	const FRONT_CORE_SPIKES_VERT = `
attribute vec4 aMeta;
uniform vec3 uScale0; // spikes scale
uniform vec3 uScale1; // core scale
uniform vec2 uVis2;   // x = spikes, y = core
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vNormalV;
varying vec3 vViewDirV;
void main() {
  float isCore = step(0.5, aMeta.z);
  float vis = mix(uVis2.x, uVis2.y, isCore);
  if (vis < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 sc = mix(uScale0, uScale1, isCore);
  vec3 p = position * sc;
  vUv = uv;
  vMeta = aMeta;
  vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  vNormalV = normalize(normalMatrix * (normal / max(sc, vec3(0.001))));
  vViewDirV = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;
	const FRONT_CORE_SPIKES_FRAG = `
${GLSL_COMMON}
uniform vec2 uProg2; // x = spikes progress, y = core progress
uniform float uIntensity;
uniform float uCancelFade;
uniform vec3 uColorCore;
uniform vec3 uColorGold;
uniform vec3 uColorCrimson;
uniform vec3 uColorInk;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vNormalV;
varying vec3 vViewDirV;

void main() {
  if (vMeta.z > 0.5) {
    // Layer 1: Razor-Concave 3D 4-Point Anime Star-Diamond Heart
    float uProgress = uProg2.y;
    float env = (1.0 - smoothstep(0.14, 1.0, uProgress)) * uCancelFade;
    if (env < 0.02) discard;

    float ndv = clamp(abs(dot(normalize(vNormalV), normalize(vViewDirV))), 0.0, 1.0);
    float coreSpot = smoothstep(0.18, 0.68, ndv * (1.0 - uProgress * 0.34));
    vec3 col = mix(uColorCrimson * 1.24, uColorGold * 1.32, smoothstep(0.04, 0.42, ndv));
    col = mix(col, uColorCore * 1.44, coreSpot);

    float alpha = env * smoothstep(0.04, 0.36, ndv);
    gl_FragColor = vec4(finalizeOutColor(col * (0.94 + 0.14 * uIntensity)), clamp(alpha, 0.0, 0.98));
  } else {
    // Layer 2: 10 Asymmetric 3D Closed Starburst Spikes
    float uProgress = uProg2.x;
    float tTip = vUv.x;
    float ridge = vUv.y;
    float rank = vMeta.y;

    float lifeFade = (1.0 - smoothstep(0.20 - rank * 0.03, 1.0, uProgress)) * uCancelFade;
    float tipRetract = 1.0 - smoothstep(1.0 - uProgress * 0.54, 1.06 - uProgress * 0.42, tTip);
    float alpha = lifeFade * tipRetract * (1.0 - smoothstep(0.86, 1.0, tTip));
    if (alpha < 0.02) discard;

    float heat = clamp((1.0 - tTip * 1.04) * (1.0 - uProgress * 0.42) + (1.0 - rank * 0.18) * 0.12, 0.0, 1.0);
    vec3 darkTip = mix(uColorInk, uColorCrimson * 0.85, 0.48);
    vec3 col = mix(darkTip, uColorCrimson * 1.24, smoothstep(0.06, 0.34, heat));
    col = mix(col, uColorGold * 1.32, smoothstep(0.36, 0.68, heat));
    col = mix(col, uColorCore * 1.44, smoothstep(0.68, 0.92, heat));
    col = mix(col, darkTip, smoothstep(0.56, 0.94, tTip) * 0.62 + ridge * smoothstep(0.32, 0.72, tTip) * 0.28);

    float hdr = mix(1.0, 1.12 * uIntensity, smoothstep(0.52, 0.92, heat));
    gl_FragColor = vec4(finalizeOutColor(col * hdr), clamp(alpha, 0.0, 0.98));
  }
}
`;
	const BUILTIN_FS_VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
	const BUILTIN_EXTRACT_FRAG = `
uniform sampler2D tInput;
uniform vec2 uTexelSize;
varying vec2 vUv;
vec3 san(vec3 c){ return vec3((c.r>=0.0&&c.r<65000.0)?c.r:0.0,(c.g>=0.0&&c.g<65000.0)?c.g:0.0,(c.b>=0.0&&c.b<65000.0)?c.b:0.0); }
vec3 ex(vec3 raw){
  vec3 c = san(raw);
  float peak = max(c.r, max(c.g, c.b));
  float w = smoothstep(0.32, 0.86, peak);
  return (c / (1.0 + max(0.0, peak - 1.05) * 0.58)) * w;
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
    glow = (texture2D(tTight, vUv).rgb * 0.48 + texture2D(tMid, vUv).rgb * 0.22 + texture2D(tWide, vUv).rgb * 0.06)
         * (uGlowStrength * uLightBgScale);
    col += glow;
  }
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.94) {
    float compressed = 0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 0.85);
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
	function createCrimsonSlashHitEffect(specOrOptions = {}, maybeOptions) {
		const hasSpec = maybeOptions !== void 0 || specOrOptions && typeof specOrOptions === "object" && "id" in specOrOptions && !("cutLength" in specOrOptions) && !("impactRadius" in specOrOptions) && !("hueShiftDeg" in specOrOptions);
		const spec = hasSpec && specOrOptions && typeof specOrOptions === "object" ? specOrOptions : {
			id: "crimson-slash-hit",
			seed: CRIMSON_SLASH_HIT.seed
		};
		const userOptions = hasSpec ? maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {} : specOrOptions && typeof specOrOptions === "object" ? specOrOptions : {};
		const callbacks = {
			onHit: typeof userOptions?.onHit === "function" ? userOptions.onHit : null,
			onComplete: typeof userOptions?.onComplete === "function" ? userOptions.onComplete : null
		};
		const settings = normalizeCrimsonSlashHitOptions(userOptions.seed === void 0 && Number.isFinite(Number(spec.seed)) ? {
			...userOptions,
			seed: Number(spec.seed)
		} : userOptions);
		const lifecycle = Object.freeze({
			start: Number.isFinite(spec?.lifecycle?.start) ? spec.lifecycle.start : CRIMSON_SLASH_HIT.start,
			end: Number.isFinite(spec?.lifecycle?.end) ? spec.lifecycle.end : CRIMSON_SLASH_HIT.end
		});
		const layers = [...CRIMSON_SLASH_HIT_LAYERS];
		const boundingSphere = new three.Sphere(new three.Vector3(0, 1.55, 0), 3.6);
		const pipelineOwnerToken = {};
		const ownedPipelines = /* @__PURE__ */ new Set();
		const drawSize = new three.Vector2();
		const uEncodeSrgbObj = { value: settings.outputColorSpace === "linear" ? 0 : 1 };
		let disposed = false;
		let timelineVersion = 0;
		let timeline = computeCrimsonSlashHitTimeline(settings);
		const atlasTex = getSharedRelinkHitAtlas();
		const group = new three.Group();
		group.name = "crimson-slash-hit-vfx";
		const axisAlignGroup = new three.Group();
		group.add(axisAlignGroup);
		const rootScaleGroup = new three.Group();
		axisAlignGroup.add(rootScaleGroup);
		const baseColors = {
			core: new three.Color(),
			gold: new three.Color(),
			crimson: new three.Color(),
			ink: new three.Color(),
			smoke: new three.Color()
		};
		const colors = {
			core: new three.Color(),
			gold: new three.Color(),
			crimson: new three.Color(),
			ink: new three.Color(),
			smoke: new three.Color()
		};
		const layerUserVis = {};
		for (let i = 0; i < CRIMSON_SLASH_HIT_LAYERS.length; i++) layerUserVis[CRIMSON_SLASH_HIT_LAYERS[i]] = true;
		let builtQuality = null;
		let builtSeed = null;
		let ownedMats = [];
		let refs = {};
		const _invM4 = new three.Matrix4();
		const _rotM4 = new three.Matrix4();
		const _cutRotM3 = new three.Matrix3();
		const _localPt = new three.Vector3();
		const _quat = new three.Quaternion();
		const _swingDir = new three.Vector3();
		const _euler = new three.Euler();
		function trackMat(m) {
			m.uniforms.uEncodeSrgb = uEncodeSrgbObj;
			m.fog = false;
			m.toneMapped = false;
			ownedMats.push(m);
			return m;
		}
		let ownedGeoKey = null;
		function clearOwnedResources() {
			while (rootScaleGroup.children.length > 0) rootScaleGroup.remove(rootScaleGroup.children[0]);
			for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
			ownedMats = [];
			if (ownedGeoKey) {
				releaseSharedBatchGeometries(ownedGeoKey);
				ownedGeoKey = null;
			}
			refs = {};
		}
		function buildScene() {
			clearOwnedResources();
			const resolvedQ = resolveQuality(settings.quality);
			builtQuality = resolvedQ;
			builtSeed = settings.seed;
			ownedGeoKey = `${resolvedQ}_${settings.seed}`;
			const geos = acquireSharedBatchGeometries(resolvedQ, settings.seed);
			const hitAnchor = new three.Group();
			hitAnchor.position.set(0, settings.originHeight, 0);
			rootScaleGroup.add(hitAnchor);
			const cutFrame = new three.Group();
			hitAnchor.add(cutFrame);
			const groundMat = trackMat(new three.ShaderMaterial({
				vertexShader: GROUND_VERT,
				fragmentShader: GROUND_BOUNCE_FRAG,
				uniforms: {
					uProgress: { value: 0 },
					uIntensity: { value: settings.intensity },
					uCancelFade: { value: 1 },
					uColorGold: { value: colors.gold.clone() },
					uColorCrimson: { value: colors.crimson.clone() }
				},
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}));
			const groundMesh = new three.Mesh(geos.groundGeo, groundMat);
			groundMesh.name = "batchGroundBounce";
			groundMesh.position.set(0, .02, 0);
			groundMesh.renderOrder = 4;
			rootScaleGroup.add(groundMesh);
			const backAtmoMat = trackMat(new three.ShaderMaterial({
				vertexShader: BACK_ATMO_VERT,
				fragmentShader: BACK_ATMO_FRAG,
				uniforms: {
					uAtlas: { value: atlasTex },
					uScale0: { value: new three.Vector3(1, 1, 1) },
					uScale1: { value: new three.Vector3(1, 1, 1) },
					uVis2: { value: new three.Vector2(1, 1) },
					uProg2: { value: new three.Vector2(0, 0) },
					uTime: { value: 0 },
					uCancelFade: { value: 1 },
					uColorGold: { value: colors.gold.clone() },
					uColorCrimson: { value: colors.crimson.clone() },
					uColorInk: { value: colors.ink.clone() },
					uColorSmoke: { value: colors.smoke.clone() }
				},
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}));
			const backAtmoMesh = new three.Mesh(geos.backAtmoGeo, backAtmoMat);
			backAtmoMesh.name = "batchBackAtmosphere";
			backAtmoMesh.frustumCulled = false;
			backAtmoMesh.renderOrder = 8;
			cutFrame.add(backAtmoMesh);
			const midSplashInkMat = trackMat(new three.ShaderMaterial({
				vertexShader: THREE_SUB_VERT,
				fragmentShader: MID_SPLASH_INK_FRAG,
				uniforms: {
					uAtlas: { value: atlasTex },
					uScale0: { value: new three.Vector3(1, 1, 1) },
					uScale1: { value: new three.Vector3(1, 1, 1) },
					uScale2: { value: new three.Vector3(1, 1, 1) },
					uVis3: { value: new three.Vector3(1, 1, 1) },
					uSub1Rot: { value: new three.Matrix3() },
					uUseSub1Rot: { value: 0 },
					uProg3: { value: new three.Vector3(0, 0, 0) },
					uIntensity: { value: settings.intensity },
					uBrush: { value: settings.brushContrast },
					uTime: { value: 0 },
					uCancelFade: { value: 1 },
					uColorCore: { value: colors.core.clone() },
					uColorGold: { value: colors.gold.clone() },
					uColorCrimson: { value: colors.crimson.clone() },
					uColorInk: { value: colors.ink.clone() }
				},
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}));
			const midSplashInkMesh = new three.Mesh(geos.midSplashInkGeo, midSplashInkMat);
			midSplashInkMesh.name = "batchMidSplashInk";
			midSplashInkMesh.frustumCulled = false;
			midSplashInkMesh.renderOrder = 16;
			cutFrame.add(midSplashInkMesh);
			const rotatingArcsMat = trackMat(new three.ShaderMaterial({
				vertexShader: ROTATING_ARCS_VERT,
				fragmentShader: ROTATING_ARCS_FRAG,
				uniforms: {
					uAtlas: { value: atlasTex },
					uTilt0: { value: ARC_TILT_MATS[0] },
					uTilt1: { value: ARC_TILT_MATS[1] },
					uTilt2: { value: ARC_TILT_MATS[2] },
					uArcSpin: { value: new three.Vector3(ARC_CONFIGS[0].startSpin, ARC_CONFIGS[1].startSpin, ARC_CONFIGS[2].startSpin) },
					uArcScale: { value: 1 },
					uProgress: { value: 0 },
					uIntensity: { value: settings.intensity },
					uBrush: { value: settings.brushContrast },
					uTime: { value: 0 },
					uCancelFade: { value: 1 },
					uColorCore: { value: colors.core.clone() },
					uColorGold: { value: colors.gold.clone() },
					uColorCrimson: { value: colors.crimson.clone() },
					uColorInk: { value: colors.ink.clone() }
				},
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}));
			const rotatingArcsMesh = new three.Mesh(geos.rotatingArcsGeo, rotatingArcsMat);
			rotatingArcsMesh.name = "batchRotatingArcs";
			rotatingArcsMesh.frustumCulled = false;
			rotatingArcsMesh.renderOrder = 21;
			hitAnchor.add(rotatingArcsMesh);
			const heroCutCrackleMat = trackMat(new three.ShaderMaterial({
				vertexShader: THREE_SUB_VERT,
				fragmentShader: HERO_CUT_CRACKLE_FRAG,
				uniforms: {
					uAtlas: { value: atlasTex },
					uScale0: { value: new three.Vector3(1, 1, 1) },
					uScale1: { value: new three.Vector3(1, 1, 1) },
					uScale2: { value: new three.Vector3(1, 1, 1) },
					uVis3: { value: new three.Vector3(1, 1, 1) },
					uSub1Rot: { value: SECONDARY_CROSS_ROT_MAT },
					uUseSub1Rot: { value: 1 },
					uProg3: { value: new three.Vector3(0, 0, 0) },
					uIntensity: { value: settings.intensity },
					uBrush: { value: settings.brushContrast },
					uTime: { value: 0 },
					uCancelFade: { value: 1 },
					uColorCore: { value: colors.core.clone() },
					uColorGold: { value: colors.gold.clone() },
					uColorCrimson: { value: colors.crimson.clone() },
					uColorInk: { value: colors.ink.clone() }
				},
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}));
			const heroCutCrackleMesh = new three.Mesh(geos.heroCutCrackleGeo, heroCutCrackleMat);
			heroCutCrackleMesh.name = "batchHeroCutCrackle";
			heroCutCrackleMesh.frustumCulled = false;
			heroCutCrackleMesh.renderOrder = 24;
			cutFrame.add(heroCutCrackleMesh);
			const gpuParticlesMat = trackMat(new three.ShaderMaterial({
				vertexShader: GPU_PARTICLES_VERT,
				fragmentShader: GPU_PARTICLES_FRAG,
				uniforms: {
					uAfterHit: { value: 0 },
					uRadScale: { value: 1 },
					uSparkEnergy: { value: settings.sparkEnergy },
					uDensity: { value: settings.density },
					uCancelFade: { value: 1 },
					uLayerVis: { value: new three.Vector4(1, 1, 1, 1) },
					uCutRotMat: { value: new three.Matrix3() },
					uIntensity: { value: settings.intensity },
					uColorCore: { value: colors.core.clone() },
					uColorGold: { value: colors.gold.clone() },
					uColorCrimson: { value: colors.crimson.clone() },
					uColorInk: { value: colors.ink.clone() }
				},
				transparent: true,
				depthWrite: false,
				side: three.FrontSide,
				blending: three.NormalBlending
			}));
			const gpuParticlesMesh = new three.Mesh(geos.gpuParticlesGeo, gpuParticlesMat);
			gpuParticlesMesh.name = "batchGpuParticles";
			gpuParticlesMesh.frustumCulled = false;
			gpuParticlesMesh.renderOrder = 27;
			hitAnchor.add(gpuParticlesMesh);
			const frontCoreSpikesMat = trackMat(new three.ShaderMaterial({
				vertexShader: FRONT_CORE_SPIKES_VERT,
				fragmentShader: FRONT_CORE_SPIKES_FRAG,
				uniforms: {
					uScale0: { value: new three.Vector3(1, 1, 1) },
					uScale1: { value: new three.Vector3(1, 1, 1) },
					uVis2: { value: new three.Vector2(1, 1) },
					uProg2: { value: new three.Vector2(0, 0) },
					uIntensity: { value: settings.intensity },
					uCancelFade: { value: 1 },
					uColorCore: { value: colors.core.clone() },
					uColorGold: { value: colors.gold.clone() },
					uColorCrimson: { value: colors.crimson.clone() },
					uColorInk: { value: colors.ink.clone() }
				},
				transparent: true,
				depthWrite: false,
				side: three.FrontSide,
				blending: three.NormalBlending
			}));
			const frontCoreSpikesMesh = new three.Mesh(geos.frontCoreSpikesGeo, frontCoreSpikesMat);
			frontCoreSpikesMesh.name = "batchFrontCoreSpikes";
			frontCoreSpikesMesh.frustumCulled = false;
			frontCoreSpikesMesh.renderOrder = 29;
			cutFrame.add(frontCoreSpikesMesh);
			refs = {
				hitAnchor,
				cutFrame,
				groundMesh,
				groundMat,
				backAtmoMesh,
				backAtmoMat,
				midSplashInkMesh,
				midSplashInkMat,
				rotatingArcsMesh,
				rotatingArcsMat,
				heroCutCrackleMesh,
				heroCutCrackleMat,
				gpuParticlesMesh,
				gpuParticlesMat,
				frontCoreSpikesMesh,
				frontCoreSpikesMat,
				allMats: [
					groundMat,
					backAtmoMat,
					midSplashInkMat,
					rotatingArcsMat,
					heroCutCrackleMat,
					gpuParticlesMat,
					frontCoreSpikesMat
				]
			};
		}
		const _tmpWhite = new three.Color("#ffffff");
		const _compHsl = {
			h: 0,
			s: 0,
			l: 0
		};
		function syncColorsAndStaticUniforms() {
			baseColors.crimson.copy(parseColor(settings.colorCrimson, CRIMSON_SLASH_HIT_DEFAULTS.colorCrimson));
			baseColors.gold.copy(parseColor(settings.colorGold, CRIMSON_SLASH_HIT_DEFAULTS.colorGold));
			if (settings.colorCore) baseColors.core.copy(parseColor(settings.colorCore, CRIMSON_SLASH_HIT_DEFAULT_COMPANIONS.colorCore));
			else if (settings.colorGold === CRIMSON_SLASH_HIT_DEFAULTS.colorGold) baseColors.core.set(CRIMSON_SLASH_HIT_DEFAULT_COMPANIONS.colorCore);
			else baseColors.core.copy(_tmpWhite).lerp(baseColors.gold, .14);
			if (settings.colorInk) baseColors.ink.copy(parseColor(settings.colorInk, CRIMSON_SLASH_HIT_DEFAULT_COMPANIONS.colorInk));
			else if (settings.colorCrimson === CRIMSON_SLASH_HIT_DEFAULTS.colorCrimson) baseColors.ink.set(CRIMSON_SLASH_HIT_DEFAULT_COMPANIONS.colorInk);
			else {
				baseColors.crimson.getHSL(_compHsl, three.SRGBColorSpace);
				baseColors.ink.setHSL((_compHsl.h - .04 + 1) % 1, Math.min(.75, _compHsl.s * .72), .055, three.SRGBColorSpace);
			}
			if (settings.colorSmoke) baseColors.smoke.copy(parseColor(settings.colorSmoke, CRIMSON_SLASH_HIT_DEFAULT_COMPANIONS.colorSmoke));
			else if (settings.colorCrimson === CRIMSON_SLASH_HIT_DEFAULTS.colorCrimson) baseColors.smoke.set(CRIMSON_SLASH_HIT_DEFAULT_COMPANIONS.colorSmoke);
			else {
				baseColors.crimson.getHSL(_compHsl, three.SRGBColorSpace);
				baseColors.smoke.setHSL((_compHsl.h - .18 + 1) % 1, Math.min(.24, Math.max(.08, _compHsl.s * .18)), .43, three.SRGBColorSpace);
			}
			const hDeg = settings.hueShiftDeg;
			const sat = settings.saturation;
			applyHueSatToColor(baseColors.core, colors.core, hDeg, sat, "core");
			applyHueSatToColor(baseColors.gold, colors.gold, hDeg, sat, "gold");
			applyHueSatToColor(baseColors.crimson, colors.crimson, hDeg, sat, "crimson");
			applyHueSatToColor(baseColors.ink, colors.ink, hDeg, sat, "ink");
			applyHueSatToColor(baseColors.smoke, colors.smoke, hDeg, sat, "smoke");
			const r = refs;
			if (!r.groundMat) return;
			for (let i = 0; i < r.allMats.length; i++) {
				const u = r.allMats[i].uniforms;
				if (u.uColorCore) u.uColorCore.value.copy(colors.core);
				if (u.uColorGold) u.uColorGold.value.copy(colors.gold);
				if (u.uColorCrimson) u.uColorCrimson.value.copy(colors.crimson);
				if (u.uColorInk) u.uColorInk.value.copy(colors.ink);
				if (u.uColorSmoke) u.uColorSmoke.value.copy(colors.smoke);
				if (u.uIntensity) u.uIntensity.value = settings.intensity;
				if (u.uBrush) u.uBrush.value = settings.brushContrast;
			}
			r.gpuParticlesMat.uniforms.uSparkEnergy.value = settings.sparkEnergy;
			r.gpuParticlesMat.uniforms.uDensity.value = settings.density;
			axisAlignGroup.rotation.y = settings.forwardAxis === "+x" ? Math.PI * .5 : 0;
			rootScaleGroup.scale.setScalar(settings.size);
			r.hitAnchor.position.set(0, settings.originHeight, 0);
			const rollRad = settings.cutAngleDeg * Math.PI / 180;
			const pitchRad = settings.cutPitchDeg * Math.PI / 180;
			r.cutFrame.rotation.set(pitchRad, 0, rollRad);
			_euler.set(pitchRad, 0, rollRad);
			_rotM4.makeRotationFromEuler(_euler);
			_cutRotM3.setFromMatrix4(_rotM4);
			r.gpuParticlesMat.uniforms.uCutRotMat.value.copy(_cutRotM3);
			uEncodeSrgbObj.value = settings.outputColorSpace === "linear" ? 0 : 1;
		}
		function buildHitSchedule() {
			const tl = timeline;
			const s = settings.size;
			const rollRad = settings.cutAngleDeg * Math.PI / 180;
			const pitchRad = settings.cutPitchDeg * Math.PI / 180;
			const halfX = settings.cutLength * .44 * s;
			const halfY = settings.impactRadius * .4 * s;
			const halfZ = settings.impactRadius * .48 * s;
			const coreR = settings.impactRadius * .58 * s;
			return [{
				id: "crimson_slash_hit_impact",
				label: "熾紅斬擊命中·裂刃爆閃",
				index: 0,
				hitTime: tl.hitTime,
				windowStart: tl.hitTime,
				windowEnd: Number((tl.hitTime + tl.hitWindowDuration).toFixed(3)),
				shape: "slash_hit_volume",
				localCenter: [
					0,
					settings.originHeight * s,
					0
				],
				localEuler: [
					pitchRad,
					0,
					rollRad
				],
				halfExtents: [
					Number(halfX.toFixed(3)),
					Number(halfY.toFixed(3)),
					Number(halfZ.toFixed(3))
				],
				coreRadius: Number(coreR.toFixed(3)),
				damageWeight: 1
			}];
		}
		let hitSchedule = buildHitSchedule();
		let hitFired = false;
		function hydrateHitEventWorld(evt) {
			group.updateMatrixWorld(true);
			const centerW = new three.Vector3(evt.localCenter[0], evt.localCenter[1], evt.localCenter[2]).applyMatrix4(axisAlignGroup.matrixWorld);
			const quatW = new three.Quaternion();
			axisAlignGroup.getWorldQuaternion(quatW);
			const localQ = new three.Quaternion().setFromEuler(new three.Euler(evt.localEuler[0], evt.localEuler[1], evt.localEuler[2]));
			quatW.multiply(localQ);
			const dirW = new three.Vector3(1, 0, 0).applyQuaternion(quatW).normalize();
			return {
				...evt,
				worldCenter: centerW,
				worldQuaternion: quatW,
				worldDirection: dirW
			};
		}
		function testSphereHitAgainstEvent(worldPoint, targetRadius, evt) {
			if (!worldPoint || !evt) return false;
			const rAdd = Math.max(0, Number(targetRadius) || 0);
			group.updateMatrixWorld(true);
			_invM4.copy(axisAlignGroup.matrixWorld).invert();
			_localPt.copy(worldPoint).applyMatrix4(_invM4);
			_localPt.x -= evt.localCenter[0];
			_localPt.y -= evt.localCenter[1];
			_localPt.z -= evt.localCenter[2];
			_euler.set(evt.localEuler[0], evt.localEuler[1], evt.localEuler[2]);
			_quat.setFromEuler(_euler).invert();
			_localPt.applyQuaternion(_quat);
			if (_localPt.length() <= evt.coreRadius + rAdd) return true;
			const hx = evt.halfExtents[0], hy = evt.halfExtents[1], hz = evt.halfExtents[2];
			const cx = Math.max(-hx, Math.min(hx, _localPt.x));
			const cy = Math.max(-hy, Math.min(hy, _localPt.y));
			const cz = Math.max(-hz, Math.min(hz, _localPt.z));
			const dx = _localPt.x - cx, dy = _localPt.y - cy, dz = _localPt.z - cz;
			return dx * dx + dy * dy + dz * dz <= rAdd * rAdd;
		}
		buildScene();
		syncColorsAndStaticUniforms();
		let elapsed = 0;
		let phase = "starting";
		let stage = "impact";
		let finished = false;
		let completedFired = false;
		let canceling = false;
		let cancelTimer = 0;
		let cancelDuration = .14;
		function evaluate(tRaw) {
			const tl = timeline;
			const t = Math.max(0, Math.min(tl.duration, tRaw));
			const r = refs;
			const cancelFade = canceling ? 1 - smoothstep(0, cancelDuration, cancelTimer) : 1;
			const activeDur = Math.max(.35, tl.duration - tl.hitTime);
			const afterHit = t - tl.hitTime;
			const active = afterHit >= -1e-5 && t < tl.duration - 1e-4 && cancelFade > .001;
			if (t >= tl.duration - 1e-4 || canceling && cancelFade <= .001) {
				phase = "finished";
				stage = "finished";
			} else if (afterHit < 0) {
				phase = "starting";
				stage = "armed";
			} else if (afterHit < .14) {
				phase = "starting";
				stage = afterHit < .085 ? "impact" : "burst";
			} else if (afterHit < .48) {
				phase = "active";
				stage = afterHit < .22 ? "burst" : "dissolve";
			} else {
				phase = "ending";
				stage = "afterglow";
			}
			if (!active) {
				group.visible = false;
				r.hitAnchor.visible = false;
				r.groundMesh.visible = false;
				return;
			}
			group.visible = true;
			r.hitAnchor.visible = true;
			const cutScaleX = settings.cutLength / BASE_CUT_LENGTH;
			const radScale = settings.impactRadius / BASE_IMPACT_RADIUS;
			const ah = Math.max(0, afterHit);
			for (let i = 0; i < r.allMats.length; i++) r.allMats[i].uniforms.uCancelFade.value = cancelFade;
			const groundDur = Math.min(.42, activeDur * .48);
			const groundOn = ah <= groundDur && layerUserVis.groundHitLightBounce;
			r.groundMesh.visible = groundOn;
			if (groundOn) {
				const gp = clamp01(ah / groundDur);
				const gExp = (.86 + .26 * gp) * (.68 + .32 * radScale);
				r.groundMesh.scale.set(gExp * (.76 + .24 * cutScaleX), 1, gExp);
				r.groundMat.uniforms.uProgress.value = gp;
			}
			const smokeDur = Math.min(.76, activeDur * .86);
			const smokeOn = ah >= .008 && ah <= smokeDur && layerUserVis.impactShockSmoke;
			const washDur = Math.min(.38, activeDur * .44);
			const washOn = ah <= washDur && layerUserVis.painterlyEnergyGrainWash;
			r.backAtmoMesh.visible = smokeOn || washOn;
			if (r.backAtmoMesh.visible) {
				const u = r.backAtmoMat.uniforms;
				u.uVis2.value.set(smokeOn ? 1 : 0, washOn ? 1 : 0);
				u.uTime.value = ah;
				if (smokeOn) {
					const smp = clamp01((ah - .008) / Math.max(.05, smokeDur - .008));
					const sExp = .74 + .6 * (1 - Math.pow(1 - smp, 1.9));
					u.uScale0.value.set(sExp * (.72 + .28 * cutScaleX), sExp * radScale, sExp * radScale);
					u.uProg2.value.x = smp;
				}
				if (washOn) {
					const wp = clamp01(ah / washDur);
					u.uScale1.value.set((.88 + .26 * wp) * cutScaleX, (.94 + .24 * wp) * radScale, (.94 + .24 * wp) * radScale);
					u.uProg2.value.y = wp;
				}
			}
			const ringDur = Math.min(.21, activeDur * .25);
			const ringOn = ah <= ringDur && layerUserVis.impactPressureRipple;
			const splashDur = Math.min(.46, activeDur * .52);
			const splashOn = ah <= splashDur && layerUserVis.directionalCutSplashRibbons;
			const inkDur = Math.min(.5, activeDur * .58);
			const inkOn = ah <= inkDur && layerUserVis.calligraphicInkSplatter;
			r.midSplashInkMesh.visible = ringOn || splashOn || inkOn;
			if (r.midSplashInkMesh.visible) {
				const u = r.midSplashInkMat.uniforms;
				u.uVis3.value.set(ringOn ? 1 : 0, splashOn ? 1 : 0, inkOn ? 1 : 0);
				u.uTime.value = ah;
				if (ringOn) {
					const rp = clamp01(ah / ringDur);
					const rExp = (.5 + 1.06 * (1 - Math.pow(1 - rp, 2.4))) * radScale;
					u.uScale0.value.set(rExp, rExp, rExp);
					u.uProg3.value.x = rp;
				}
				if (splashOn) {
					const plp = clamp01(ah / splashDur);
					const exp = .72 + .54 * (1 - Math.pow(1 - plp, 2.3));
					u.uScale1.value.set(exp * (.65 + .35 * cutScaleX), exp * radScale, exp * radScale);
					u.uProg3.value.y = plp;
				}
				if (inkOn) {
					const ip = clamp01(ah / inkDur);
					const iExp = .74 + .52 * (1 - Math.pow(1 - ip, 2.2));
					u.uScale2.value.set(iExp * (.65 + .35 * cutScaleX), iExp * radScale, iExp * radScale);
					u.uProg3.value.z = ip;
				}
			}
			const arcDur = Math.min(.56, activeDur * .64);
			const arcOn = ah <= arcDur && layerUserVis.rotatingBrokenShockArcs;
			r.rotatingArcsMesh.visible = arcOn;
			if (arcOn) {
				const ap = clamp01(ah / arcDur);
				const easeOut = 1 - Math.pow(1 - ap, 2);
				const u = r.rotatingArcsMat.uniforms;
				u.uArcScale.value = (.7 + .74 * easeOut) * radScale;
				u.uArcSpin.value.set(ARC_CONFIGS[0].startSpin + ARC_CONFIGS[0].spinDelta * easeOut, ARC_CONFIGS[1].startSpin + ARC_CONFIGS[1].spinDelta * easeOut, ARC_CONFIGS[2].startSpin + ARC_CONFIGS[2].spinDelta * easeOut);
				u.uProgress.value = ap;
				u.uTime.value = ah;
			}
			const fisDur = Math.min(.42, activeDur * .48);
			const fisOn = ah <= fisDur && layerUserVis.primaryCutFissure;
			const crossDur = Math.min(.165, activeDur * .2);
			const crossOn = ah <= crossDur && layerUserVis.secondaryCrossNeedle;
			const crackDur = Math.min(.28, activeDur * .32);
			const crackOn = ah <= crackDur && layerUserVis.impactFractureCrackle;
			r.heroCutCrackleMesh.visible = fisOn || crossOn || crackOn;
			if (r.heroCutCrackleMesh.visible) {
				const u = r.heroCutCrackleMat.uniforms;
				u.uVis3.value.set(fisOn ? 1 : 0, crossOn ? 1 : 0, crackOn ? 1 : 0);
				u.uTime.value = ah;
				if (fisOn) {
					const fp = clamp01(ah / fisDur);
					const sx = (.92 + .28 * (1 - Math.pow(1 - fp, 2.4))) * cutScaleX;
					const sy = (1.04 - .32 * smoothstep(.18, 1, fp)) * radScale;
					u.uScale0.value.set(sx, sy, sy);
					u.uProg3.value.x = fp;
				}
				if (crossOn) {
					const xp = clamp01(ah / crossDur);
					const sx = (.94 + .32 * xp) * (.6 + .4 * cutScaleX);
					const sy = (1.06 - .54 * xp) * radScale;
					u.uScale1.value.set(sx, sy, sy);
					u.uProg3.value.y = xp;
				}
				if (crackOn) {
					const kp = clamp01(ah / crackDur);
					u.uScale2.value.set((.88 + .32 * kp) * cutScaleX, radScale, radScale);
					u.uProg3.value.z = kp;
				}
			}
			const anyPartVis = layerUserVis.radialImpactRays || layerUserVis.directionalHitSparks || layerUserVis.explosiveCinderShards || layerUserVis.risingHitEmbers;
			r.gpuParticlesMesh.visible = anyPartVis;
			if (anyPartVis) {
				const u = r.gpuParticlesMat.uniforms;
				u.uAfterHit.value = ah;
				u.uRadScale.value = radScale;
				u.uLayerVis.value.set(layerUserVis.radialImpactRays ? 1 : 0, layerUserVis.directionalHitSparks ? 1 : 0, layerUserVis.explosiveCinderShards ? 1 : 0, layerUserVis.risingHitEmbers ? 1 : 0);
			}
			const starDur = Math.min(.175, activeDur * .22);
			const starOn = ah <= starDur && layerUserVis.asymmetricHitStarSpikes;
			const coreDur = Math.min(.095, activeDur * .12);
			const coreOn = ah <= coreDur && layerUserVis.impactWhiteHotCore;
			r.frontCoreSpikesMesh.visible = starOn || coreOn;
			if (r.frontCoreSpikesMesh.visible) {
				const u = r.frontCoreSpikesMat.uniforms;
				u.uVis2.value.set(starOn ? 1 : 0, coreOn ? 1 : 0);
				if (starOn) {
					const sp = clamp01(ah / starDur);
					const thrust = (.94 + .36 * (1 - Math.pow(1 - sp, 2.2))) * radScale;
					const pinch = Math.max(.2, 1 - sp * .54);
					u.uScale0.value.set(thrust * (.65 + .35 * cutScaleX), thrust * pinch, thrust * pinch);
					u.uProg2.value.x = sp;
				}
				if (coreOn) {
					const cp = clamp01(ah / coreDur);
					const cScl = (.94 + .14 * Math.sin(cp * Math.PI * .72) - .56 * cp * cp) * radScale;
					u.uScale1.value.set(cScl * (.82 + .18 * cutScaleX), cScl, cScl);
					u.uProg2.value.y = cp;
				}
			}
		}
		evaluate(0);
		const api = {
			group,
			layers,
			lifecycle,
			settings,
			boundingSphere,
			get duration() {
				return timeline.duration;
			},
			get elapsed() {
				return elapsed;
			},
			get currentTime() {
				return elapsed;
			},
			get cycleDuration() {
				return timeline.duration;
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
			getTimeline() {
				return { ...timeline };
			},
			getHitSchedule() {
				return hitSchedule.map((h) => ({
					...h,
					halfExtents: [...h.halfExtents]
				}));
			},
			getActiveHitboxes() {
				if (canceling || finished) return [];
				const h = hitSchedule[0];
				if (h && elapsed >= h.windowStart - 1e-5 && elapsed <= h.windowEnd + 1e-5) return [hydrateHitEventWorld(h)];
				return [];
			},
			isHitWindowActive() {
				if (canceling || finished) return false;
				const h = hitSchedule[0];
				return Boolean(h && elapsed >= h.windowStart - 1e-5 && elapsed <= h.windowEnd + 1e-5);
			},
			testSphereHit(worldCenter, targetRadius = 0, specificHitEvent = null) {
				if (specificHitEvent) return testSphereHitAgainstEvent(worldCenter, targetRadius, specificHitEvent);
				if (canceling || finished) return false;
				const h = hitSchedule[0];
				if (!h || elapsed < h.windowStart - 1e-5 || elapsed > h.windowEnd + 1e-5) return false;
				return testSphereHitAgainstEvent(worldCenter, targetRadius, h);
			},
			/**
			* Web-Game Convenience API: Instantly place, align along blade swing direction, and fire at enemy hit point!
			* @param {THREE.Vector3|{x:number,y:number,z:number}} hitPoint World-space blade contact position on target
			* @param {object} [opts] Optional { swingDir, groundY, cutLength, impactRadius, hueShiftDeg, saturation, ... }
			*/
			playAt(hitPoint, opts = {}) {
				if (hitPoint) {
					const groundY = Number.isFinite(opts.groundY) ? opts.groundY : 0;
					const hx = Number(hitPoint.x) || 0;
					const hy = Number(hitPoint.y) || 0;
					const hz = Number(hitPoint.z) || 0;
					group.position.set(hx, groundY, hz);
					const patch = { originHeight: Math.max(.05, hy - groundY) };
					if (opts.swingDir) {
						const sd = opts.swingDir;
						_swingDir.set(Array.isArray(sd) ? sd[0] : sd.x || 0, Array.isArray(sd) ? sd[1] : sd.y || 0, Array.isArray(sd) ? sd[2] : sd.z || 0);
						if (_swingDir.lengthSq() > 1e-6) {
							_swingDir.normalize();
							const horiz = Math.hypot(_swingDir.x, _swingDir.z);
							const yaw = Math.atan2(-_swingDir.z, _swingDir.x);
							group.rotation.set(0, yaw, 0);
							patch.cutAngleDeg = three.MathUtils.clamp(three.MathUtils.radToDeg(Math.atan2(_swingDir.y, Math.max(.001, horiz))), -85, 85);
						}
					}
					for (const k of Object.keys(CRIMSON_SLASH_HIT_DEFAULTS)) if (opts[k] !== void 0) patch[k] = opts[k];
					api.setOptions(patch);
				}
				api.reset();
				return api;
			},
			getLayerNames() {
				return [...CRIMSON_SLASH_HIT_LAYERS];
			},
			setLayerVisible(name, visible) {
				if (!(name in layerUserVis)) return;
				layerUserVis[name] = Boolean(visible);
				evaluate(elapsed);
			},
			setAllLayersVisible(visible) {
				for (const k of CRIMSON_SLASH_HIT_LAYERS) layerUserVis[k] = Boolean(visible);
				evaluate(elapsed);
			},
			setOptions(patch = {}) {
				if (disposed || !patch || typeof patch !== "object") return api;
				const merged = {
					...settings,
					...patch
				};
				if (patch.color !== void 0 && patch.colorCrimson === void 0) merged.colorCrimson = patch.color;
				const next = normalizeCrimsonSlashHitOptions(merged);
				Object.assign(settings, next);
				if (!("colorCore" in next)) delete settings.colorCore;
				if (!("colorInk" in next)) delete settings.colorInk;
				if (!("colorSmoke" in next)) delete settings.colorSmoke;
				timeline = computeCrimsonSlashHitTimeline(settings);
				hitSchedule = buildHitSchedule();
				if (resolveQuality(settings.quality) !== builtQuality || settings.seed !== builtSeed) buildScene();
				syncColorsAndStaticUniforms();
				elapsed = Math.min(elapsed, timeline.duration);
				finished = elapsed >= timeline.duration - 1e-4;
				evaluate(elapsed);
				return api;
			},
			seek(tSec) {
				if (disposed) return api;
				timelineVersion++;
				canceling = false;
				cancelTimer = 0;
				const safeSec = Number.isFinite(Number(tSec)) ? Math.max(0, Number(tSec)) : 0;
				elapsed = Math.min(timeline.duration, safeSec);
				finished = elapsed >= timeline.duration - 1e-4;
				completedFired = finished;
				hitFired = elapsed > hitSchedule[0].hitTime;
				evaluate(elapsed);
				return api;
			},
			setTime(tSec) {
				return api.seek(tSec);
			},
			reset(resetOptions) {
				if (disposed) return api;
				timelineVersion++;
				if (resetOptions && typeof resetOptions === "object" && Number.isFinite(Number(resetOptions.variationSeed))) {
					const nextSeed = Math.floor(finiteRange(resetOptions.variationSeed, 1, 2147483647, settings.seed)) >>> 0 || CRIMSON_SLASH_HIT_DEFAULTS.seed;
					if (nextSeed !== settings.seed) {
						settings.seed = nextSeed;
						buildScene();
						syncColorsAndStaticUniforms();
					}
				}
				canceling = false;
				cancelTimer = 0;
				elapsed = 0;
				finished = false;
				completedFired = false;
				hitFired = false;
				evaluate(0);
				return api;
			},
			cancel(fadeSec = .14) {
				if (disposed) return api;
				canceling = true;
				cancelTimer = 0;
				cancelDuration = Math.max(.03, Number(fadeSec) || .14);
				evaluate(elapsed);
				return api;
			},
			update(dtSec) {
				if (disposed || finished || !Number.isFinite(dtSec) || !(dtSec > 0)) return api;
				timelineVersion++;
				const dt = dtSec * settings.speed;
				if (canceling) {
					cancelTimer += dt;
					if (cancelTimer >= cancelDuration) {
						finished = true;
						elapsed = timeline.duration;
						evaluate(elapsed);
						if (!completedFired) {
							completedFired = true;
							if (callbacks.onComplete) callbacks.onComplete({ canceled: true });
						}
						return api;
					}
					evaluate(elapsed);
					return api;
				}
				const prevT = elapsed;
				const nextT = Math.min(timeline.duration, elapsed + dt);
				elapsed = nextT;
				evaluate(elapsed);
				const h = hitSchedule[0];
				if (!hitFired && h) {
					if (h.hitTime === 0 && prevT === 0 && nextT >= 0 || prevT < h.hitTime && nextT >= h.hitTime) {
						hitFired = true;
						if (callbacks.onHit) callbacks.onHit(hydrateHitEventWorld(h));
					}
				}
				if (elapsed >= timeline.duration - 1e-4) {
					finished = true;
					evaluate(timeline.duration);
					if (!completedFired) {
						completedFired = true;
						if (callbacks.onComplete) callbacks.onComplete({ canceled: false });
					}
				}
				return api;
			},
			async prewarm(renderer, cameraArg, sceneArg) {
				if (disposed || !renderer || !cameraArg) return false;
				const swapped = Boolean(cameraArg.isScene && sceneArg && sceneArg.isCamera);
				const camera = swapped ? sceneArg : cameraArg;
				const scene = swapped ? cameraArg : sceneArg;
				const startVersion = timelineVersion;
				const prevT = elapsed;
				const prevVis = {};
				for (const k of CRIMSON_SLASH_HIT_LAYERS) {
					prevVis[k] = layerUserVis[k];
					layerUserVis[k] = true;
				}
				let tmpScene = null;
				let origParent = null;
				try {
					const targetScene = scene || (() => {
						tmpScene = new three.Scene();
						origParent = group.parent;
						tmpScene.add(group);
						return tmpScene;
					})();
					evaluate(timeline.instantPeakTime + .02);
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
					else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
					if (settings.glowIntensity > .001 && typeof renderer.getDrawingBufferSize === "function") {
						const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, builtQuality === "low" ? 360 : builtQuality === "medium" ? 480 : 640);
						ownedPipelines.add(entry);
						await entry.pipeline.prewarmShaders();
					}
					return true;
				} finally {
					if (tmpScene && origParent) origParent.add(group);
					else if (tmpScene) tmpScene.remove(group);
					for (const k of CRIMSON_SLASH_HIT_LAYERS) layerUserVis[k] = prevVis[k];
					if (!disposed) {
						if (timelineVersion === startVersion) evaluate(prevT);
						else evaluate(elapsed);
					}
				}
			},
			render(renderer, scene, camera, glowOrOptions = null) {
				if (disposed || !renderer || !scene || !camera) return false;
				const renderOptions = glowOrOptions && typeof glowOrOptions === "object" ? glowOrOptions : {};
				const strength = typeof glowOrOptions === "number" ? glowOrOptions : settings.glowIntensity;
				if (!(group.visible && !finished && elapsed >= timeline.hitTime - 1e-5) || strength <= .001) {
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
				const cap = builtQuality === "low" ? 360 : builtQuality === "medium" ? 480 : 640;
				const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, cap);
				ownedPipelines.add(entry);
				const savedEncode = uEncodeSrgbObj.value;
				uEncodeSrgbObj.value = 0;
				try {
					entry.pipeline.render(scene, camera, group, strength, width, height, cap, prevRT, prevFace, prevMip, renderOptions);
				} finally {
					uEncodeSrgbObj.value = savedEncode;
				}
				return true;
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				finished = true;
				phase = "finished";
				stage = "finished";
				group.visible = false;
				for (const entry of ownedPipelines) releaseGlowPipeline(entry, pipelineOwnerToken);
				ownedPipelines.clear();
				clearOwnedResources();
				if (group.parent) group.parent.remove(group);
			}
		};
		return api;
	}
	/**
	* Zero-GC Web-Game Object Pool for multi-hit combos & AoE cleave hits.
	* Pre-allocates N reusable instances sharing the exact same 7 immutable GPU geometries & texture atlas.
	*/
	function createCrimsonSlashHitPool(poolSize = 6, sharedOptions = {}) {
		const count = Math.max(1, Math.min(32, Math.floor(Number(poolSize) || 6)));
		const poolGroup = new three.Group();
		poolGroup.name = "crimson-slash-hit-pool";
		const items = [];
		for (let i = 0; i < count; i++) {
			const inst = createCrimsonSlashHitEffect(sharedOptions);
			inst.seek(inst.duration);
			poolGroup.add(inst.group);
			items.push(inst);
		}
		let cursor = 0;
		return {
			group: poolGroup,
			instances: items,
			addToScene(scene) {
				if (scene && poolGroup.parent !== scene) scene.add(poolGroup);
				return this;
			},
			async prewarm(renderer, camera) {
				if (items.length > 0) await items[0].prewarm(renderer, camera);
				return true;
			},
			spawn(hitPoint, opts = {}) {
				let chosen = null;
				for (let i = 0; i < items.length; i++) {
					const idx = (cursor + i) % items.length;
					if (items[idx].finished) {
						chosen = items[idx];
						cursor = (idx + 1) % items.length;
						break;
					}
				}
				if (!chosen) {
					chosen = items[cursor];
					cursor = (cursor + 1) % items.length;
				}
				chosen.playAt(hitPoint, opts);
				return chosen;
			},
			update(dtSec) {
				for (let i = 0; i < items.length; i++) if (!items[i].finished) items[i].update(dtSec);
			},
			getActiveCount() {
				let n = 0;
				for (let i = 0; i < items.length; i++) if (!items[i].finished) n++;
				return n;
			},
			cancelAll(fadeSec = .12) {
				for (let i = 0; i < items.length; i++) if (!items[i].finished) items[i].cancel(fadeSec);
			},
			dispose() {
				for (let i = 0; i < items.length; i++) items[i].dispose();
				if (poolGroup.parent) poolGroup.parent.remove(poolGroup);
			}
		};
	}
	function prewarmCrimsonSlashHit(renderer, camera, options = {}) {
		const tempScene = new three.Scene();
		const fx = createCrimsonSlashHitEffect(options);
		fx.setTime(.055);
		tempScene.add(fx.group);
		if (renderer && camera && typeof renderer.compile === "function") renderer.compile(tempScene, camera);
		fx.dispose();
		return true;
	}
	const createCrimsonSlashEffect = createCrimsonSlashHitEffect;

//#endregion
exports.CRIMSON_SLASH_DEFAULTS = CRIMSON_SLASH_DEFAULTS;
exports.CRIMSON_SLASH_HIT = CRIMSON_SLASH_HIT;
exports.CRIMSON_SLASH_HIT_DEFAULTS = CRIMSON_SLASH_HIT_DEFAULTS;
exports.CRIMSON_SLASH_HIT_DURATION = CRIMSON_SLASH_HIT_DURATION;
exports.CRIMSON_SLASH_HIT_LAYERS = CRIMSON_SLASH_HIT_LAYERS;
exports.CRIMSON_SLASH_LAYERS = CRIMSON_SLASH_LAYERS;
exports.computeCrimsonSlashHitTimeline = computeCrimsonSlashHitTimeline;
exports.computeCrimsonSlashTimeline = computeCrimsonSlashTimeline;
exports.createCrimsonSlashEffect = createCrimsonSlashEffect;
exports.createCrimsonSlashHitEffect = createCrimsonSlashHitEffect;
exports.createCrimsonSlashHitPool = createCrimsonSlashHitPool;
exports.disposeSharedSlashHitResources = disposeSharedSlashHitResources;
exports.normalizeCrimsonSlashHitOptions = normalizeCrimsonSlashHitOptions;
exports.prewarmCrimsonSlashHit = prewarmCrimsonSlashHit;
return exports;
}
