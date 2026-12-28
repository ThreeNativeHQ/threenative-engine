// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/rainbowFlame.js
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
//#region src/effects/rainbow-flame-runtime.js
/**
	* RainbowFlameVFX — Pure Standalone Three.js ES Module (22 Distinct Layers, 14 GPU Draw Calls)
	* Colossal 360° Cinema-Grade Billowing Liquid-Gouache "七彩火焰" (Rainbow Flame) 3D VFX
	*
	* Zero external dependencies beyond `three`.
	* - Full-volume 360° omnidirectional billowing liquid-gouache flames + roaring central inferno spire
	* - Razor-sharp 5-tier sacred magic circle with true 3D front/back flame occlusion & 7-color outline dissolve
	* - Continuously erupting canary-gold 4-point cross stars (十字四芒星) & galactic stardust
	* - Optimized GPU-batched geometry & shared ref-counted procedural pool (16,590 tris / 14 draw calls at 'high')
	* - Built-in shared calibrated Level-2 linear selective glow via `fx.render(renderer, scene, camera)`
	*   with automatic idle / glow-off direct pass-through & light-background VFX isolation
	* - Deterministic `seek(seconds)`, `update(deltaSeconds)`, `reset()`, `setOptions()`, `prewarm()`, `dispose()`
	*/
	const RAINBOW_FLAME = Object.freeze({
		duration: 8,
		durationMin: 3,
		durationMax: 20,
		start: .85,
		end: 1.82,
		ignitionBurst: .04,
		zenithBurst: 3.58,
		color: "#ff5c00",
		seed: 20261219
	});
	const RAINBOW_FLAME_DURATION = RAINBOW_FLAME.duration;
	const RAINBOW_FLAME_DEFAULTS = Object.freeze({
		size: 1,
		speed: 1,
		duration: 8,
		glowIntensity: 1,
		intensity: 1.05,
		turbulence: 1.08,
		wingSpread: 1,
		starIntensity: 1.15,
		saturation: 1.16,
		density: 1,
		colorCore: "#fff2b2",
		colorWarm: "#ff5c00",
		colorMagenta: "#ff087f",
		colorEmerald: "#0ae69e",
		colorCobalt: "#1645ff",
		colorVoid: "#2b0659",
		quality: "high"
	});
	const QUALITY_PROFILES = Object.freeze({
		high: Object.freeze({
			geoTier: "high",
			densityScale: 1
		}),
		medium: Object.freeze({
			geoTier: "medium",
			densityScale: .72
		}),
		low: Object.freeze({
			geoTier: "low",
			densityScale: .48
		})
	});
	function normalizeRainbowFlameOptions(options = {}) {
		const quality = options.quality === "low" || options.quality === "medium" ? options.quality : "high";
		return {
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			duration: finiteRange(options.duration, 3, 20, 8),
			glowIntensity: finiteRange(options.glowIntensity, 0, 2.2, 1),
			intensity: finiteRange(options.intensity, .45, 1.85, 1.05),
			turbulence: finiteRange(options.turbulence, .2, 2, 1.08),
			wingSpread: finiteRange(options.wingSpread, .6, 1.45, 1),
			starIntensity: finiteRange(options.starIntensity, 0, 2, 1.15),
			saturation: finiteRange(options.saturation, .5, 1.5, 1.16),
			density: finiteRange(options.density, .25, 1, 1),
			colorCore: hexColor(options.colorCore, "#fff2b2"),
			colorWarm: hexColor(options.colorWarm, "#ff5c00"),
			colorMagenta: hexColor(options.colorMagenta, "#ff087f"),
			colorEmerald: hexColor(options.colorEmerald, "#0ae69e"),
			colorCobalt: hexColor(options.colorCobalt, "#1645ff"),
			colorVoid: hexColor(options.colorVoid, "#2b0659"),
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
	function createPainterlyNoiseTexture(seed) {
		const size = 256;
		const invSize = 1 / size;
		const rng = createRng(seed ^ 1597463007);
		const grid = new Float32Array(size * size);
		for (let i = 0; i < grid.length; i++) grid[i] = rng();
		const sample = (u, v, periodX, periodY) => {
			let fu = u - Math.floor(u);
			if (fu >= 1) fu = 0;
			let fv = v - Math.floor(v);
			if (fv >= 1) fv = 0;
			const x = fu * periodX;
			const y = fv * periodY;
			const ix = x | 0;
			const iy = y | 0;
			const fx = x - ix;
			const fy = y - iy;
			const sx = fx * fx * (3 - 2 * fx);
			const sy = fy * fy * (3 - 2 * fy);
			const x1 = ix + 1 === periodX ? 0 : ix + 1;
			const y0 = iy * size;
			const y1 = (iy + 1 === periodY ? 0 : iy + 1) * size;
			const n00 = grid[ix + y0];
			const n10 = grid[x1 + y0];
			const n01 = grid[ix + y1];
			const n11 = grid[x1 + y1];
			const a = n00 + (n10 - n00) * sx;
			return a + (n01 + (n11 - n01) * sx - a) * sy;
		};
		const data = new Uint8Array(size * size * 4);
		for (let py = 0; py < size; py++) {
			const v = py * invSize;
			const rowOff = py * size;
			for (let px = 0; px < size; px++) {
				const u = px * invSize;
				const w1x = (sample(u, v, 3, 3) - .5) * .52;
				const w1y = (sample(u + .37, v + .61, 3, 3) - .5) * .46;
				const w2x = (sample(u + w1x, v + w1y, 6, 6) - .5) * .22;
				const w2y = (sample(u + w1x + .19, v + w1y + .43, 6, 6) - .5) * .18;
				const wu = u + w1x + w2x;
				const wv = v + w1y + w2y;
				const rVal = .56 * sample(wu, wv, 3, 3) + .32 * sample(wu * 1.15, wv * 1.15, 6, 6) + .12 * sample(wu, wv, 12, 12);
				const c1 = 1 - Math.abs(sample(wu * 1.15, wv * .85, 4, 4) * 2 - 1);
				const c2 = 1 - Math.abs(sample(wu + .27, wv - .18, 8, 6) * 2 - 1);
				const gRaw = .58 * c1 * c1 + .42 * c2 * c2;
				const gVal = gRaw > 1 ? 1 : gRaw < 0 ? 0 : gRaw;
				const bRaw = .6 * sample(wu + .41, wv + .23, 3, 3) + .3 * sample(wu - .15, wv + .52, 6, 6) + .1 * sample(u + w1x * .7, v + w1y * .7, 12, 12);
				const bVal = bRaw * bRaw * (3 - 2 * bRaw);
				const aVal = .64 * sample(wu * .85 + .21, wv * .85 + .37, 3, 3) + .28 * sample(wu + .47, wv + .13, 6, 6) + .08 * sample(u + .63, v + .29, 12, 12);
				const idx = (rowOff + px) * 4;
				data[idx] = rVal > 1 ? 255 : rVal < 0 ? 0 : rVal * 255 + .5 | 0;
				data[idx + 1] = gVal * 255 + .5 | 0;
				data[idx + 2] = bVal > 1 ? 255 : bVal < 0 ? 0 : bVal * 255 + .5 | 0;
				data[idx + 3] = aVal > 1 ? 255 : aVal < 0 ? 0 : aVal * 255 + .5 | 0;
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
	function mergeIndexedPatches(patches) {
		let totalVerts = 0;
		let totalIndices = 0;
		for (const p of patches) {
			totalVerts += (p.segU + 1) * (p.segV + 1);
			totalIndices += p.segU * p.segV * 6;
		}
		const positions = new Float32Array(totalVerts * 3);
		const normals = new Float32Array(totalVerts * 3);
		const uvs = new Float32Array(totalVerts * 2);
		const metaA = new Float32Array(totalVerts * 4);
		const metaB = new Float32Array(totalVerts * 4);
		const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
		const p0 = new three.Vector3();
		const pu = new three.Vector3();
		const pv = new three.Vector3();
		const du = new three.Vector3();
		const dv = new three.Vector3();
		const n = new three.Vector3();
		let vOffset = 0;
		let iOffset = 0;
		for (const patch of patches) {
			const { segU, segV, evalPoint, meta } = patch;
			const baseVertex = vOffset;
			const cols = segU + 1;
			for (let iv = 0; iv <= segV; iv++) {
				const v = iv / segV;
				for (let iu = 0; iu <= segU; iu++) {
					const u = iu / segU;
					evalPoint(u, v, p0);
					const epsU = 1 / Math.max(segU * 4, 24);
					const epsV = 1 / Math.max(segV * 4, 24);
					const uNext = Math.min(1, u + epsU);
					const uPrev = Math.max(0, u - epsU);
					const vNext = Math.min(1, v + epsV);
					const vPrev = Math.max(0, v - epsV);
					evalPoint(uNext, v, pu);
					evalPoint(uPrev, v, du);
					du.subVectors(pu, du);
					evalPoint(u, vNext, pv);
					evalPoint(u, vPrev, dv);
					dv.subVectors(pv, dv);
					n.crossVectors(du, dv);
					if (n.lengthSq() < 1e-10) n.set(0, 0, 1);
					else n.normalize();
					if (patch.flipNormal) n.negate();
					const vi3 = vOffset * 3;
					positions[vi3] = p0.x;
					positions[vi3 + 1] = p0.y;
					positions[vi3 + 2] = p0.z;
					normals[vi3] = n.x;
					normals[vi3 + 1] = n.y;
					normals[vi3 + 2] = n.z;
					const vi2 = vOffset * 2;
					uvs[vi2] = u;
					uvs[vi2 + 1] = v;
					const vi4 = vOffset * 4;
					metaA[vi4] = meta.seed;
					metaA[vi4 + 1] = meta.paletteMode;
					metaA[vi4 + 2] = meta.accentBias;
					metaA[vi4 + 3] = meta.delay;
					metaB[vi4] = meta.curlAmp;
					metaB[vi4 + 1] = meta.flowSpeed;
					metaB[vi4 + 2] = meta.tierFactor;
					metaB[vi4 + 3] = meta.roleId;
					vOffset++;
				}
			}
			for (let iv = 0; iv < segV; iv++) for (let iu = 0; iu < segU; iu++) {
				const a = baseVertex + iv * cols + iu;
				const b = a + 1;
				const c = a + cols;
				const d = c + 1;
				if (patch.flipWinding) {
					indices[iOffset++] = a;
					indices[iOffset++] = c;
					indices[iOffset++] = b;
					indices[iOffset++] = b;
					indices[iOffset++] = c;
					indices[iOffset++] = d;
				} else {
					indices[iOffset++] = a;
					indices[iOffset++] = b;
					indices[iOffset++] = c;
					indices[iOffset++] = b;
					indices[iOffset++] = d;
					indices[iOffset++] = c;
				}
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aMetaA", new three.BufferAttribute(metaA, 4));
		geo.setAttribute("aMetaB", new three.BufferAttribute(metaB, 4));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		geo.computeBoundingSphere();
		return geo;
	}
	function createCycloneFlamePlumePatch({ theta0, thetaSweep, r0, r1, r2, r3, y0, y1, y2, y3, baseWidth, midWidth, tipWidth, sCurveAmp = .44, sCurvePhase = 0, tipWhip = .36, cupDepth = .34, twistStart = 0, twistEnd = .92, segU = 6, segV = 20, meta }) {
		const c = new three.Vector3();
		const cNext = new three.Vector3();
		const tang = new three.Vector3();
		const radial = new three.Vector3();
		const side = new three.Vector3();
		const binorm = new three.Vector3();
		const evalSpine = (t, out) => {
			const mt = 1 - t;
			const mt2 = mt * mt;
			const t2 = t * t;
			const sInflect = Math.sin(t * Math.PI * 2 + sCurvePhase) * sCurveAmp * Math.sin(t * Math.PI);
			const tipHook = Math.pow(t, 2.4) * tipWhip;
			const r = mt2 * mt * r0 + 3 * mt2 * t * r1 + 3 * mt * t2 * r2 + t2 * t * r3 + sInflect + tipHook;
			const y = mt2 * mt * y0 + 3 * mt2 * t * y1 + 3 * mt * t2 * y2 + t2 * t * y3 + Math.sin(t * Math.PI * 2) * .16 * t;
			const th = theta0 + thetaSweep * Math.pow(t, 1.05) + Math.sin(t * Math.PI * 1.8 + sCurvePhase) * .15 * t;
			out.set(Math.cos(th) * r, y, Math.sin(th) * r);
			return out;
		};
		return {
			segU,
			segV,
			meta,
			evalPoint(u, v, out) {
				evalSpine(v, c);
				if (v > .985) {
					evalSpine(v - .015, tang);
					tang.subVectors(c, tang);
				} else {
					evalSpine(v + .015, cNext);
					tang.subVectors(cNext, c);
				}
				if (tang.lengthSq() < 1e-8) tang.set(0, 1, 0);
				else tang.normalize();
				radial.set(c.x, 0, c.z);
				if (radial.lengthSq() < 1e-6) radial.set(Math.cos(theta0), 0, Math.sin(theta0));
				else radial.normalize();
				side.crossVectors(tang, radial);
				if (side.lengthSq() < 1e-5) side.set(-Math.sin(theta0), 0, Math.cos(theta0));
				else side.normalize();
				binorm.crossVectors(side, tang).normalize();
				const s = Math.sin(v * Math.PI);
				const midEnv = Math.pow(s, .58);
				const upperHold = Math.pow(v, .72) * (1 - v * .42);
				const width = baseWidth * Math.pow(1 - v, 1.45) + midWidth * midEnv * (1 - .14 * v) + tipWidth * upperHold;
				const xNorm = u * 2 - 1;
				const twist = twistStart + (twistEnd - twistStart) * Math.pow(v, .92);
				const ct = Math.cos(twist);
				const st = Math.sin(twist);
				const cup = (1 - xNorm * xNorm) * cupDepth * (.35 + .65 * midEnv);
				const halfW = xNorm * width * .5;
				const sx = side.x * ct + binorm.x * st;
				const sy = side.y * ct + binorm.y * st;
				const sz = side.z * ct + binorm.z * st;
				const bx = -side.x * st + binorm.x * ct;
				const by = -side.y * st + binorm.y * ct;
				const bz = -side.z * st + binorm.z * ct;
				out.set(c.x + sx * halfW + bx * cup, c.y + sy * halfW + by * cup, c.z + sz * halfW + bz * cup);
			}
		};
	}
	function buildBaseCausticFloorGeometry(lod = 1) {
		const patches = [];
		const u1 = Math.max(28, Math.round(48 * lod));
		const v1 = Math.max(6, Math.round(10 * lod));
		const u2 = Math.max(24, Math.round(40 * lod));
		const v2 = Math.max(4, Math.round(6 * lod));
		patches.push({
			segU: u1,
			segV: v1,
			meta: {
				seed: .19,
				paletteMode: 0,
				accentBias: 0,
				delay: 0,
				curlAmp: .02,
				flowSpeed: 1,
				tierFactor: 0,
				roleId: 1
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2;
				const blastMod = 1 + .045 * Math.sin(a * 6 + .3) + .03 * Math.cos(a * 12 - .8);
				const r = v * 5.65 * (.65 + .35 * blastMod);
				const rimHeave = .055 * Math.sin(v * Math.PI) * (.7 + .3 * Math.cos(a * 12));
				const craterEye = .22 * Math.exp(-v * v * 4.8);
				out.set(Math.cos(a) * r, .02 + craterEye + rimHeave, Math.sin(a) * r);
			}
		});
		patches.push({
			segU: u2,
			segV: v2,
			meta: {
				seed: .73,
				paletteMode: 0,
				accentBias: 1,
				delay: .01,
				curlAmp: .05,
				flowSpeed: 1.75,
				tierFactor: .5,
				roleId: 1
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2;
				const flutes = 1 + .09 * Math.sin(a * 8 - v * 2.2) + .05 * Math.cos(a * 16 + v * 3);
				const r = (.3 + v * 4.35) * flutes;
				const y = .05 + .48 * Math.pow(Math.sin(v * Math.PI * .86), 1.25) + .14 * Math.exp(-v * v * 6);
				out.set(Math.cos(a) * r, y, Math.sin(a) * r);
			}
		});
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 1, 0), 9);
		return geo;
	}
	const ARCANE_RING_SPECS = [
		{
			maxR: 2.42,
			rIn: .84,
			rOut: 2.46,
			yBase: .14,
			spinDir: 1.25,
			bias: .08,
			tier: 0,
			delay: .01,
			tiltX: 0,
			tiltZ: 0
		},
		{
			maxR: 4.35,
			rIn: 2.23,
			rOut: 4.38,
			yBase: .19,
			spinDir: -.72,
			bias: .42,
			tier: 1,
			delay: .03,
			tiltX: 0,
			tiltZ: 0
		},
		{
			maxR: 5.82,
			rIn: 4.15,
			rOut: 5.89,
			yBase: .13,
			spinDir: .48,
			bias: .78,
			tier: 2,
			delay: .06,
			tiltX: 0,
			tiltZ: 0
		},
		{
			maxR: 4.46,
			rIn: 3.47,
			rOut: 4.58,
			yBase: .94,
			spinDir: -.95,
			bias: .92,
			tier: 3,
			delay: .07,
			tiltX: 0,
			tiltZ: 0,
			isBelt: false
		},
		{
			maxR: 4.78,
			rBot: 4.54,
			rTop: 4.78,
			yBase: 1.48,
			beltH: .58,
			spinDir: .78,
			bias: .25,
			tier: 4,
			delay: .1,
			tiltX: 0,
			tiltZ: 0,
			isBelt: true
		}
	];
	function buildArcaneFireRingsGeometry(onlyFloating = false, lod = 1) {
		const patches = [];
		const specs = onlyFloating ? ARCANE_RING_SPECS.filter((s) => s.tier > 2.5) : ARCANE_RING_SPECS;
		const beltSegU = Math.max(32, Math.round(48 * lod));
		const ringSegU = 24;
		const euler = new three.Euler();
		const tmp = new three.Vector3();
		for (const s of specs) if (s.isBelt) patches.push({
			segU: beltSegU,
			segV: 1,
			meta: {
				seed: s.maxR,
				paletteMode: s.spinDir,
				accentBias: s.bias,
				delay: s.delay,
				curlAmp: 0,
				flowSpeed: 1,
				tierFactor: s.tier,
				roleId: 2
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2;
				const r = s.rBot + (s.rTop - s.rBot) * v;
				out.set(Math.cos(a) * r, s.yBase + v * s.beltH, Math.sin(a) * r);
			}
		});
		else {
			euler.set(s.tiltX, 0, s.tiltZ);
			patches.push({
				segU: ringSegU,
				segV: 1,
				meta: {
					seed: s.maxR,
					paletteMode: s.spinDir,
					accentBias: s.bias,
					delay: s.delay,
					curlAmp: 0,
					flowSpeed: 1,
					tierFactor: s.tier,
					roleId: 2
				},
				evalPoint(u, v, out) {
					const a = u * Math.PI * 2;
					const r = s.rIn + (s.rOut - s.rIn) * v;
					tmp.set(Math.cos(a) * r, 0, Math.sin(a) * r);
					if (s.tiltX !== 0 || s.tiltZ !== 0) tmp.applyEuler(euler);
					out.set(tmp.x, tmp.y + s.yBase, tmp.z);
				}
			});
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 1.2, 0), 9.2);
		return geo;
	}
	function buildIgnitionShockwaveGeometry(lod = 1) {
		const patches = [];
		const uA = Math.max(28, Math.round(48 * lod));
		const vA = Math.max(4, Math.round(6 * lod));
		const uB = Math.max(24, Math.round(44 * lod));
		patches.push({
			segU: uA,
			segV: vA,
			meta: {
				seed: .42,
				paletteMode: 0,
				accentBias: 0,
				delay: 0,
				curlAmp: .05,
				flowSpeed: 1.8,
				tierFactor: 1,
				roleId: 3
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2;
				const flute = 1 + .055 * Math.sin(a * 8 + v * 1.4) + .03 * Math.cos(a * 16 - v * 1.8);
				const r = (.72 + Math.pow(v, .85) * 1.18) * flute;
				const y = .05 + Math.pow(v, 1.18) * 1.32 * (.86 + .14 * Math.sin(a * 8));
				out.set(Math.cos(a) * r, y, Math.sin(a) * r);
			}
		});
		patches.push({
			segU: uB,
			segV: 4,
			meta: {
				seed: .81,
				paletteMode: 1,
				accentBias: .5,
				delay: 0,
				curlAmp: .04,
				flowSpeed: 2.1,
				tierFactor: .5,
				roleId: 3
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2;
				const wave = 1 + .04 * Math.sin(a * 8 - v * 1.4);
				const r = (.58 + v * 1.12) * wave;
				const y = .1 + Math.sin(v * Math.PI) * .24;
				out.set(Math.cos(a) * r, y, Math.sin(a) * r);
			}
		});
		patches.push({
			segU: uA,
			segV: 4,
			meta: {
				seed: .27,
				paletteMode: 2,
				accentBias: 1,
				delay: 0,
				curlAmp: .03,
				flowSpeed: 2.4,
				tierFactor: .8,
				roleId: 3
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2;
				const r = .55 + v * 4.55;
				const y = .09 + Math.pow(v, 1.25) * .62 + .05 * Math.sin(a * 12) * v;
				out.set(Math.cos(a) * r, y, Math.sin(a) * r);
			}
		});
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 1.4, 0), 10.6);
		return geo;
	}
	function buildVioletHearthChaliceGeometry(rng, lod = 1) {
		const patches = [];
		const collars = [{
			segU: Math.max(32, Math.round(48 * lod)),
			segV: Math.max(6, Math.round(8 * lod)),
			rBot: .46,
			rMid: 2.15,
			rLip: 2.95,
			hMax: 1.96,
			lobesA: 7,
			lobesB: 11,
			twist: 1.15,
			bias: 0,
			seed: .23,
			delay: .01
		}, {
			segU: Math.max(28, Math.round(44 * lod)),
			segV: Math.max(5, Math.round(7 * lod)),
			rBot: 1.05,
			rMid: 2.92,
			rLip: 3.72,
			hMax: 1.48,
			lobesA: 9,
			lobesB: 13,
			twist: -1.05,
			bias: .5,
			seed: .67,
			delay: .03
		}];
		for (const c of collars) patches.push({
			segU: c.segU,
			segV: c.segV,
			meta: {
				seed: c.seed,
				paletteMode: c.bias < .25 ? 0 : 1,
				accentBias: c.bias,
				delay: c.delay,
				curlAmp: .14,
				flowSpeed: 1.68,
				tierFactor: .35,
				roleId: 4
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2 + v * c.twist;
				const crestWave = .8 + .22 * Math.sin(a * c.lobesA + c.seed * 6) + .12 * Math.cos(a * c.lobesB - v * 2.4);
				const r = (c.rBot * (1 - v) * (1 - v) + c.rMid * 2 * v * (1 - v) + c.rLip * v * v) * (.78 + .22 * crestWave);
				const crestLift = Math.pow(Math.sin(v * Math.PI * .78), 1.12);
				const lipCurl = Math.max(0, v - .78) * .35;
				const y = .04 + (c.hMax * crestLift - lipCurl) * (.68 + .32 * crestWave);
				out.set(Math.cos(a) * r, Math.max(.03, y), Math.sin(a) * r);
			}
		});
		const lanceU = Math.max(2, Math.round(3 * lod));
		const lanceV = Math.max(7, Math.round(10 * lod));
		for (let i = 0; i < 12; i++) {
			const theta0 = i / 12 * Math.PI * 2 + .16;
			const isTall = i % 2 === 0;
			const h = isTall ? 2.55 + i % 3 * .32 : 1.95 + i % 3 * .24;
			const reach = isTall ? 3.55 + i % 3 * .26 : 3.95 + i % 2 * .28;
			const pMode = i % 5 === 2 ? 2 : i % 2 === 0 ? 0 : 1;
			patches.push(createCycloneFlamePlumePatch({
				theta0,
				thetaSweep: (i % 2 === 0 ? .62 : -.58) + (rng() - .5) * .14,
				r0: .16,
				r1: reach * .44,
				r2: reach * .86,
				r3: reach * .98,
				y0: .05,
				y1: h * .22,
				y2: h * .62,
				y3: h,
				baseWidth: .14,
				midWidth: .48,
				tipWidth: .03,
				sCurveAmp: .24 * (i % 2 === 0 ? 1 : -1),
				sCurvePhase: i * 1.15,
				tipWhip: .38,
				cupDepth: .14 * (i % 2 === 0 ? 1 : -1),
				twistStart: -.18,
				twistEnd: .88 * (i % 2 === 0 ? 1 : -1),
				segU: lanceU,
				segV: lanceV,
				meta: {
					seed: rng(),
					paletteMode: pMode,
					accentBias: 1,
					delay: .02 + i % 4 * .015,
					curlAmp: .2,
					flowSpeed: 1.95 + rng() * .35,
					tierFactor: .85,
					roleId: 4
				}
			}));
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 1.8, 0), 7.8);
		return geo;
	}
	const HERO_WING_SPECS = [
		{
			baseTheta: .68,
			pMode: 1,
			accent: .72,
			reach: 3.92,
			height: 7.65,
			emeraldMix: .78
		},
		{
			baseTheta: 2.4,
			pMode: 0,
			accent: .34,
			reach: 3.74,
			height: 7.05,
			emeraldMix: .22
		},
		{
			baseTheta: 3.82,
			pMode: 1,
			accent: .68,
			reach: 3.88,
			height: 7.45,
			emeraldMix: .76
		},
		{
			baseTheta: 5.56,
			pMode: 0,
			accent: .38,
			reach: 3.68,
			height: 6.8,
			emeraldMix: .26
		}
	];
	function buildCentralInfernoSpireGeometry(rng, lod = 1) {
		const patches = [];
		const uCore = Math.max(3, Math.round(4 * lod));
		const vCore1 = Math.max(9, Math.round(14 * lod));
		const vCore2 = Math.max(8, Math.round(13 * lod));
		for (let i = 0; i < 4; i++) {
			const theta0 = i / 4 * Math.PI * 2 + .18;
			const height = i === 0 ? 8.15 : i === 2 ? 7.65 : i === 1 ? 7.15 : 6.85;
			const pMode = i % 2 === 0 ? 0 : 1;
			patches.push(createCycloneFlamePlumePatch({
				theta0,
				thetaSweep: 1.85 + rng() * .35,
				r0: .04,
				r1: .62 + i % 2 * .18,
				r2: 1.05 + i % 2 * .24,
				r3: .42 + i % 2 * .22,
				y0: .05,
				y1: height * .28,
				y2: height * .66,
				y3: height,
				baseWidth: .86,
				midWidth: 2.15,
				tipWidth: .62,
				sCurveAmp: .36,
				sCurvePhase: i * 1.55,
				tipWhip: .44,
				cupDepth: .32 * (i % 2 === 0 ? 1 : -1),
				twistStart: .15,
				twistEnd: 1.45 * (i % 2 === 0 ? 1 : -1),
				segU: uCore,
				segV: vCore1,
				meta: {
					seed: rng(),
					paletteMode: pMode,
					accentBias: pMode < .5 ? .36 : .72,
					delay: .03 + i * .03,
					curlAmp: .34,
					flowSpeed: 1.42 + rng() * .25,
					tierFactor: .55,
					roleId: 6
				}
			}));
		}
		for (let i = 0; i < 4; i++) {
			const theta0 = i / 4 * Math.PI * 2 + .96;
			const height = 5.55 + i % 2 * .78;
			const pMode = i === 1 || i === 3 ? 2 : i === 0 ? 1 : 0;
			patches.push(createCycloneFlamePlumePatch({
				theta0,
				thetaSweep: -1.45 - rng() * .28,
				r0: .08,
				r1: .82 + i % 2 * .2,
				r2: 1.55 + i % 2 * .26,
				r3: 1.25 + i % 2 * .25,
				y0: .08,
				y1: height * .26,
				y2: height * .65,
				y3: height,
				baseWidth: .8,
				midWidth: 1.9,
				tipWidth: .56,
				sCurveAmp: -.34,
				sCurvePhase: i * 1.4 + .6,
				tipWhip: .48,
				cupDepth: -.28,
				twistStart: -.2,
				twistEnd: -1.25,
				segU: uCore,
				segV: vCore2,
				meta: {
					seed: rng(),
					paletteMode: pMode,
					accentBias: pMode > 1.5 ? .92 : .45,
					delay: .06 + i * .03,
					curlAmp: .36,
					flowSpeed: 1.52 + rng() * .26,
					tierFactor: .72,
					roleId: 6
				}
			}));
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 4.6, 0), 10.6);
		return geo;
	}
	function buildInnerVortexPillarGeometry(lod = 1) {
		const patches = [];
		const segU = Math.max(16, Math.round(24 * lod));
		const segV = Math.max(8, Math.round(12 * lod));
		for (const s of [{
			rBot: 0,
			rMid: .98,
			rTop: .06,
			h: 4.75,
			twist: 3.4,
			lobes: 5,
			bias: 0,
			seed: .21
		}, {
			rBot: 0,
			rMid: 1.38,
			rTop: .16,
			h: 5.3,
			twist: -2.8,
			lobes: 7,
			bias: .78,
			seed: .64
		}]) patches.push({
			segU,
			segV,
			meta: {
				seed: s.seed,
				paletteMode: 0,
				accentBias: s.bias,
				delay: .02,
				curlAmp: .18,
				flowSpeed: 2.15,
				tierFactor: .4,
				roleId: 5
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2 + v * s.twist;
				const bell = Math.sin(v * Math.PI);
				const r = (s.rBot * (1 - v) + s.rMid * Math.pow(bell, .74) * (1 - .32 * v) + s.rTop * v * v) * (1 + .22 * Math.sin(a * s.lobes - v * 5.2) * bell);
				const y = .04 + s.h * Math.pow(v, .9);
				const swayX = Math.sin(v * Math.PI * 2 + s.seed * 6) * .18 * v;
				const swayZ = Math.cos(v * Math.PI * 1.7 + s.seed * 4) * .18 * v;
				out.set(Math.cos(a) * r + swayX, y, Math.sin(a) * r + swayZ);
			}
		});
		patches.push({
			segU,
			segV: Math.max(4, Math.round(5 * lod)),
			meta: {
				seed: .47,
				paletteMode: 0,
				accentBias: .15,
				delay: .01,
				curlAmp: .08,
				flowSpeed: 1.85,
				tierFactor: .2,
				roleId: 5
			},
			evalPoint(u, v, out) {
				const a = u * Math.PI * 2 + v * 1.6;
				const r = v * 1.08;
				const y = .1 + (1 - v * v) * .68;
				out.set(Math.cos(a) * r, y, Math.sin(a) * r);
			}
		});
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 3.2, 0), 6.2);
		return geo;
	}
	function buildPrimary3DFireCrownGeometry(rng, lod = 1) {
		const patches = [];
		const u1a = Math.max(3, Math.round(5 * lod));
		const v1a = Math.max(10, Math.round(14 * lod));
		const u1b = Math.max(3, Math.round(4 * lod));
		const v1b = Math.max(9, Math.round(13 * lod));
		const v2 = Math.max(8, Math.round(12 * lod));
		const v3 = Math.max(8, Math.round(11 * lod));
		for (let w = 0; w < 4; w++) {
			const hw = HERO_WING_SPECS[w];
			patches.push(createCycloneFlamePlumePatch({
				theta0: hw.baseTheta - .14,
				thetaSweep: .68 + rng() * .12,
				r0: .48,
				r1: hw.reach * .44,
				r2: hw.reach * .86,
				r3: hw.reach * 1.02,
				y0: .08,
				y1: hw.height * .26,
				y2: hw.height * .68,
				y3: hw.height,
				baseWidth: .92,
				midWidth: 2.85,
				tipWidth: .68,
				sCurveAmp: .54,
				sCurvePhase: w * 1.35,
				tipWhip: .68,
				cupDepth: .46 * (w % 2 === 0 ? 1 : -1),
				twistStart: -.16,
				twistEnd: .76 * (w % 2 === 0 ? 1 : -1),
				segU: u1a,
				segV: v1a,
				meta: {
					seed: rng(),
					paletteMode: hw.pMode,
					accentBias: hw.accent,
					delay: .05 + w * .04,
					curlAmp: .36,
					flowSpeed: 1.24 + rng() * .22,
					tierFactor: .45,
					roleId: 6
				}
			}));
			patches.push(createCycloneFlamePlumePatch({
				theta0: hw.baseTheta + .18,
				thetaSweep: .6 + rng() * .14,
				r0: .42,
				r1: hw.reach * .42,
				r2: hw.reach * .8,
				r3: hw.reach * .92,
				y0: .1,
				y1: hw.height * .25,
				y2: hw.height * .66,
				y3: hw.height * .84,
				baseWidth: .84,
				midWidth: 2.38,
				tipWidth: .6,
				sCurveAmp: -.46,
				sCurvePhase: w * 1.1 + .9,
				tipWhip: .56,
				cupDepth: -.38 * (w % 2 === 0 ? 1 : -1),
				twistStart: .18,
				twistEnd: -.72 * (w % 2 === 0 ? 1 : -1),
				segU: u1b,
				segV: v1b,
				meta: {
					seed: rng(),
					paletteMode: hw.pMode,
					accentBias: hw.emeraldMix,
					delay: .09 + w * .04,
					curlAmp: .34,
					flowSpeed: 1.36 + rng() * .24,
					tierFactor: .62,
					roleId: 6
				}
			}));
			const isJadeWing = w === 0 || w === 2;
			patches.push(createCycloneFlamePlumePatch({
				theta0: hw.baseTheta - .26,
				thetaSweep: .68 + rng() * .14,
				r0: .66,
				r1: hw.reach * .54,
				r2: hw.reach * .96,
				r3: hw.reach * 1.08,
				y0: .12,
				y1: hw.height * .18,
				y2: hw.height * .46,
				y3: hw.height * .64,
				baseWidth: .76,
				midWidth: 1.92,
				tipWidth: .54,
				sCurveAmp: .48,
				sCurvePhase: w * 1.6 + .4,
				tipWhip: .64,
				cupDepth: .32,
				twistStart: .24,
				twistEnd: -.82,
				segU: u1b,
				segV: v2,
				meta: {
					seed: rng(),
					paletteMode: isJadeWing ? 2 : 0,
					accentBias: isJadeWing ? .94 : .18,
					delay: .13 + w * .04,
					curlAmp: .38,
					flowSpeed: 1.4 + rng() * .24,
					tierFactor: .82,
					roleId: 6
				}
			}));
			patches.push(createCycloneFlamePlumePatch({
				theta0: hw.baseTheta + .3,
				thetaSweep: .66 + rng() * .16,
				r0: .76,
				r1: hw.reach * .6,
				r2: hw.reach * 1.02,
				r3: hw.reach * 1.15,
				y0: .14,
				y1: hw.height * .16,
				y2: hw.height * .44,
				y3: hw.height * .66,
				baseWidth: .74,
				midWidth: 1.84,
				tipWidth: .52,
				sCurveAmp: -.46,
				sCurvePhase: w * .8 + 1.5,
				tipWhip: .68,
				cupDepth: -.3,
				twistStart: -.22,
				twistEnd: .84,
				segU: u1b,
				segV: v2,
				meta: {
					seed: rng(),
					paletteMode: hw.pMode,
					accentBias: .24 + rng() * .24,
					delay: .15 + w * .04,
					curlAmp: .36,
					flowSpeed: 1.3 + rng() * .28,
					tierFactor: .92,
					roleId: 6
				}
			}));
		}
		for (let i = 0; i < 8; i++) {
			const theta0 = i / 8 * Math.PI * 2 + .06;
			const isWarm = Math.cos(theta0) < .12;
			const h = 4.35 + i % 3 * .65;
			const reach = 1.95 + i % 2 * .48;
			patches.push(createCycloneFlamePlumePatch({
				theta0,
				thetaSweep: .92 + rng() * .2,
				r0: .28,
				r1: reach * .56,
				r2: reach * .92,
				r3: reach * .86,
				y0: .06,
				y1: h * .3,
				y2: h * .68,
				y3: h,
				baseWidth: .78,
				midWidth: 1.78,
				tipWidth: .52,
				sCurveAmp: .34,
				sCurvePhase: i * 1.1,
				tipWhip: .44,
				cupDepth: .26,
				twistStart: .1,
				twistEnd: -.78,
				segU: u1b,
				segV: v3,
				meta: {
					seed: rng(),
					paletteMode: i % 4 === 2 ? 2 : isWarm ? 0 : 1,
					accentBias: isWarm ? .28 : .66,
					delay: .03 + i % 4 * .03,
					curlAmp: .32,
					flowSpeed: 1.48 + rng() * .26,
					tierFactor: .42,
					roleId: 6
				}
			}));
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 4.6, 0), 10.6);
		return geo;
	}
	function buildDarkAmethystInkFoldsGeometry(rng, lod = 1) {
		const patches = [];
		const segU = Math.max(2, Math.round(3 * lod));
		const segV = Math.max(7, Math.round(11 * lod));
		for (let i = 0; i < 14; i++) {
			const w = i % 4;
			const hw = HERO_WING_SPECS[w];
			const sub = Math.floor(i / 4) - 1.2;
			const theta0 = hw.baseTheta + sub * .24;
			const reach = hw.reach * (.76 + i % 3 * .12);
			const height = hw.height * (.5 + i % 3 * .14);
			patches.push(createCycloneFlamePlumePatch({
				theta0,
				thetaSweep: .58 + rng() * .14,
				r0: 1.15,
				r1: reach * .64,
				r2: reach * .92,
				r3: reach * 1,
				y0: .22,
				y1: height * .28,
				y2: height * .66,
				y3: height,
				baseWidth: .64,
				midWidth: 1.38,
				tipWidth: .36,
				sCurveAmp: .36,
				sCurvePhase: i * .95,
				tipWhip: .46,
				cupDepth: .24,
				twistStart: -.15,
				twistEnd: .6,
				segU,
				segV,
				meta: {
					seed: rng(),
					paletteMode: 0,
					accentBias: rng(),
					delay: .1 + i % 3 * .04,
					curlAmp: .26,
					flowSpeed: 1.05,
					tierFactor: .6,
					roleId: 7
				}
			}));
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 4.2, 0), 9.6);
		return geo;
	}
	function buildRoyalSapphireApexCrownsGeometry(rng, lod = 1) {
		const patches = [];
		const segU = Math.max(3, Math.round(4 * lod));
		const segV = Math.max(8, Math.round(12 * lod));
		for (let i = 0; i < 12; i++) {
			const w = i % 4;
			const hw = HERO_WING_SPECS[w];
			const sub = Math.floor(i / 4) - 1;
			const theta0 = hw.baseTheta + sub * .22 + .06;
			const reach = hw.reach * (.82 + i % 3 * .08);
			const height = hw.height * (sub === 0 ? 1.03 : .88);
			patches.push(createCycloneFlamePlumePatch({
				theta0,
				thetaSweep: .66 + rng() * .14,
				r0: reach * .48,
				r1: reach * .76,
				r2: reach * .96,
				r3: reach * 1.04,
				y0: 2.25,
				y1: height * .52,
				y2: height * .8,
				y3: height,
				baseWidth: .72,
				midWidth: 1.58,
				tipWidth: .48,
				sCurveAmp: .42,
				sCurvePhase: i * 1.1,
				tipWhip: .62,
				cupDepth: .26,
				twistStart: -.2,
				twistEnd: .72,
				segU,
				segV,
				meta: {
					seed: rng(),
					paletteMode: hw.pMode,
					accentBias: .8 + rng() * .18,
					delay: .2 + i % 3 * .05,
					curlAmp: .3,
					flowSpeed: 1.08,
					tierFactor: 1,
					roleId: 10
				}
			}));
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 5.2, 0), 10.6);
		return geo;
	}
	function buildWhippingTendrilsGeometry(rng, lod = 1) {
		const patches = [];
		const count = 26;
		const segV = Math.max(8, Math.round(12 * lod));
		for (let i = 0; i < count; i++) {
			const w = i % 4;
			const hw = HERO_WING_SPECS[w];
			const spread = (Math.floor(i / 4) / 6 - .5) * .72;
			const theta0 = hw.baseTheta + spread + (rng() - .5) * .14;
			const isCoreWhip = i % 3 === 0;
			const reach = isCoreWhip ? 1.65 + rng() * .85 : hw.reach * (.86 + rng() * .28);
			const height = isCoreWhip ? 5.25 + rng() * 2.25 : hw.height * (.54 + rng() * .42);
			const pMode = (w === 0 || w === 2) && i % 4 === 0 ? 2 : hw.pMode;
			patches.push(createCycloneFlamePlumePatch({
				theta0,
				thetaSweep: (isCoreWhip ? 1.18 : .58) + rng() * .28,
				r0: isCoreWhip ? .2 : .62 + rng() * .32,
				r1: reach * (.58 + rng() * .12),
				r2: reach * (.94 + rng() * .1),
				r3: reach * (isCoreWhip ? .75 : 1.08 + rng() * .12),
				y0: .62 + rng() * .55,
				y1: height * .28,
				y2: height * .66,
				y3: height,
				baseWidth: .24 + rng() * .1,
				midWidth: .54 + rng() * .24,
				tipWidth: .18,
				sCurveAmp: .46,
				sCurvePhase: rng() * 6.28,
				tipWhip: .44,
				cupDepth: .14,
				twistStart: (rng() - .5) * 1.2,
				twistEnd: (rng() - .5) * 2.2,
				segU: 2,
				segV,
				meta: {
					seed: rng(),
					paletteMode: pMode,
					accentBias: rng(),
					delay: .14 + rng() * .18,
					curlAmp: .38 + rng() * .16,
					flowSpeed: 1.4 + rng() * .45,
					tierFactor: .9,
					roleId: 9
				}
			}));
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 4.6, 0), 10.6);
		return geo;
	}
	function buildHelicalDragonRibbonsGeometry(rng, lod = 1) {
		const patches = [];
		const count = 6;
		const segV = Math.max(12, Math.round(20 * lod));
		for (let i = 0; i < count; i++) {
			const w = i % 4;
			const thetaStart = HERO_WING_SPECS[w].baseTheta + (i >= 4 ? .28 : -.22);
			const totalArc = .78 + rng() * .28;
			const rBot = 2.35 + i % 3 * .36;
			const rWaist = 3.25 + i % 3 * .35;
			const rTop = 4.35 + i % 3 * .42;
			const maxH = 5.95 + i % 3 * .68;
			const ribbonW = .22 + i % 3 * .06;
			const pMode = w === 0 || w === 2 ? i % 3 === 2 ? 2 : 1 : 0;
			const delay = .14 + i % 3 * .05;
			patches.push({
				segU: 2,
				segV,
				meta: {
					seed: rng(),
					paletteMode: pMode,
					accentBias: rng(),
					delay,
					curlAmp: .24,
					flowSpeed: 1.52 + rng() * .35,
					tierFactor: .85,
					roleId: 8
				},
				evalPoint(u, v, out) {
					const th = thetaStart + totalArc * Math.pow(v, .96);
					const waistCurve = Math.sin(v * Math.PI);
					const r = rBot * (1 - v) * (1 - v) + rWaist * 2 * v * (1 - v) + rTop * v * v + Math.sin(v * Math.PI * 2) * .28 * waistCurve;
					const y = .82 + maxH * Math.pow(v, 1.02);
					const v2 = Math.min(1, v + .01);
					const th2 = thetaStart + totalArc * Math.pow(v2, .96);
					const r2 = rBot * (1 - v2) * (1 - v2) + rWaist * 2 * v2 * (1 - v2) + rTop * v2 * v2 + Math.sin(v2 * Math.PI * 2) * .28 * Math.sin(v2 * Math.PI);
					const y2 = .82 + maxH * Math.pow(v2, 1.02);
					const cx = Math.cos(th) * r;
					const cz = Math.sin(th) * r;
					const tx = Math.cos(th2) * r2 - cx;
					const ty = y2 - y;
					const tz = Math.sin(th2) * r2 - cz;
					const tLen = Math.hypot(tx, ty, tz) || 1;
					const rx = Math.cos(th);
					const rz = Math.sin(th);
					let bx = ty * rz / tLen;
					let by = (tz * rx - tx * rz) / tLen;
					let bz = -ty * rx / tLen;
					const bLen = Math.hypot(bx, by, bz) || 1;
					bx /= bLen;
					by /= bLen;
					bz /= bLen;
					const roll = v * 2.2 + i * .9;
					const cr = Math.cos(roll);
					const sr = Math.sin(roll);
					const sx = bx * cr + rx * sr * .45;
					const sy = by * cr;
					const sz = bz * cr + rz * sr * .45;
					const wEnv = Math.pow(Math.sin(v * Math.PI), 1.35);
					const offset = (u * 2 - 1) * ribbonW * wEnv;
					out.set(cx + sx * offset, y + sy * offset, cz + sz * offset);
				}
			});
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 4.4, 0), 9.6);
		return geo;
	}
	function buildPrismaticFireArcsGeometry(rng, lod = 1) {
		const patches = [];
		const count = 8;
		const segV = Math.max(14, Math.round(24 * lod));
		for (let i = 0; i < count; i++) {
			const w = i % 4;
			const theta0 = HERO_WING_SPECS[w].baseTheta + (i >= 4 ? .22 : -.16);
			const sweep = .56 + rng() * .22;
			const r0 = 1.95 + rng() * .3;
			const rMid = 2.75 + rng() * .35;
			const rEnd = 3.25 + rng() * .35;
			const y0 = 1.15 + rng() * .55;
			const yEnd = 5.1 + rng() * 1.25;
			const pMode = w === 0 || w === 2 ? i >= 4 ? 2 : 1 : 0;
			patches.push({
				segU: 1,
				segV,
				meta: {
					seed: rng(),
					paletteMode: pMode,
					accentBias: rng(),
					delay: .18 + rng() * .22,
					curlAmp: .14,
					flowSpeed: 2.3 + rng() * .6,
					tierFactor: .8,
					roleId: 11
				},
				evalPoint(u, v, out) {
					const th = theta0 + sweep * v;
					const arch = Math.sin(v * Math.PI);
					const smoothBend = Math.sin(v * Math.PI * 2 + i * 1.7) * .12 * arch;
					const r = r0 * (1 - v) + rMid * arch * .36 + rEnd * v + smoothBend;
					const y = y0 + (yEnd - y0) * Math.pow(v, .94);
					const wSpan = .36 * Math.pow(arch, 1.2) * (u * 2 - 1);
					out.set(Math.cos(th) * r - Math.sin(th) * wSpan * .72, y + wSpan * .68, Math.sin(th) * r + Math.cos(th) * wSpan * .72);
				}
			});
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 3.8, 0), 8.2);
		return geo;
	}
	function buildCosmicNebulaAuraGeometry() {
		const patches = [];
		for (let i = 0; i < 6; i++) {
			const yaw = i / 6 * Math.PI;
			const cosY = Math.cos(yaw);
			const sinY = Math.sin(yaw);
			patches.push({
				segU: 6,
				segV: 6,
				meta: {
					seed: .14 + i * .17,
					paletteMode: 0,
					accentBias: i / 5,
					delay: .14,
					curlAmp: .03,
					flowSpeed: .36,
					tierFactor: .5,
					roleId: 12
				},
				evalPoint(u, v, out) {
					const xn = u * 2 - 1;
					const x = xn * ((.86 + 1.65 * Math.pow(v, .58)) * (1 - .22 * Math.pow(Math.max(0, v - .68) / .32, 2)));
					const y = 2.05 + v * 5.05;
					const z = -(1 - xn * xn) * .28 * Math.sin(v * Math.PI);
					out.set(x * cosY - z * sinY, y, x * sinY + z * cosY);
				}
			});
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 4.6, 0), 7.2);
		return geo;
	}
	function buildOrbitalPrismRingsGeometry(lod = 1) {
		const patches = [];
		const segU = Math.max(20, Math.round(32 * lod));
		const specs = [{
			radius: 4.35,
			halfW: .38,
			yCenter: 2.6,
			tiltX: .24,
			tiltZ: .16,
			dir: 1,
			seed: .27,
			delay: .2,
			arcSpan: Math.PI * .7,
			startAng: .45,
			waveFreq: 2
		}, {
			radius: 4.78,
			halfW: .42,
			yCenter: 3.45,
			tiltX: -.26,
			tiltZ: -.18,
			dir: -1,
			seed: .74,
			delay: .28,
			arcSpan: Math.PI * .66,
			startAng: 3.65,
			waveFreq: 2
		}];
		const euler = new three.Euler();
		const c0 = new three.Vector3();
		const c1 = new three.Vector3();
		const tang = new three.Vector3();
		const upVec = new three.Vector3(0, 1, 0);
		const radVec = new three.Vector3();
		const sideVec = new three.Vector3();
		for (const s of specs) {
			euler.set(s.tiltX, 0, s.tiltZ);
			const evalCenter = (uVal, out) => {
				const a = s.startAng + uVal * s.arcSpan;
				const env = Math.sin(uVal * Math.PI);
				const radWave = Math.sin(uVal * Math.PI * s.waveFreq + s.seed * 6) * .22 * env;
				const yWave = Math.cos(uVal * Math.PI * s.waveFreq + s.seed * 9) * .24 * env;
				const r = s.radius + radWave;
				out.set(Math.cos(a) * r, yWave, Math.sin(a) * r).applyEuler(euler);
				out.y += s.yCenter;
				return out;
			};
			patches.push({
				segU,
				segV: 1,
				meta: {
					seed: s.seed,
					paletteMode: s.dir,
					accentBias: s.seed,
					delay: s.delay,
					curlAmp: .03,
					flowSpeed: 1,
					tierFactor: 1,
					roleId: 14
				},
				evalPoint(u, v, out) {
					evalCenter(u, c0);
					const du = u > .98 ? -.015 : .015;
					evalCenter(u + du, c1);
					if (du < 0) tang.subVectors(c0, c1);
					else tang.subVectors(c1, c0);
					tang.normalize();
					radVec.set(c0.x, 0, c0.z).normalize();
					sideVec.crossVectors(tang, radVec);
					if (sideVec.lengthSq() < 1e-5) sideVec.copy(upVec);
					else sideVec.normalize();
					sideVec.lerp(radVec, .42).normalize();
					const env = Math.sin(u * Math.PI);
					const widthTaper = Math.pow(env, 1.35) * (.48 + .52 * Math.pow(u, .5));
					const offset = (v * 2 - 1) * s.halfW * widthTaper;
					out.set(c0.x + sideVec.x * offset, c0.y + sideVec.y * offset, c0.z + sideVec.z * offset);
				}
			});
		}
		const geo = mergeIndexedPatches(patches);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 3.2, 0), 8.6);
		return geo;
	}
	function createUnitQuadGeometry() {
		return new three.PlaneGeometry(1, 1, 1, 1);
	}
	const GLSL_COMMON = `
uniform float uTime;
uniform float uDuration;
uniform float uEndStart;
uniform float uEndDur;
uniform float uIntensity;
uniform float uTurbulence;
uniform float uWingSpread;
uniform float uStarIntensity;
uniform float uSaturation;
uniform float uZenithPulse;
uniform float uShockWave1;
uniform float uShockWave2;
uniform float uMasterEnv;
uniform float uExitProgress;
uniform sampler2D uNoiseTex;

uniform vec3 uColorCore;
uniform vec3 uColorWarm;
uniform vec3 uColorMagenta;
uniform vec3 uColorEmerald;
uniform vec3 uColorCobalt;
uniform vec3 uColorVoid;

float satf(float x) { return clamp(x, 0.0, 1.0); }

vec3 adjustSat(vec3 c, float sat) {
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(vec3(0.0), mix(vec3(luma), c, sat));
}

float gouacheStep(float x, float levels) {
  float s = floor(x * levels + 0.5) / levels;
  return mix(x, s, 0.52);
}

float frontHemisphereMask(vec3 worldPos) {
  vec2 wpXZ = worldPos.xz;
  vec2 camXZ = cameraPosition.xz;
  float wpLen = length(wpXZ);
  float camLen = length(camXZ);
  if (wpLen < 0.05 || camLen < 0.05) return 1.0;
  float dotFront = dot(wpXZ / wpLen, camXZ / camLen);
  float topView = smoothstep(0.56, 0.84, abs(normalize(cameraPosition - vec3(0.0, 3.0, 0.0)).y));
  return mix(smoothstep(-0.24, 0.22, dotFront), 1.0, topView);
}

// Calibrated so Act 4 (t=5.55s -> exitProg ~ 0.54) displays ~14-18% graceful lacy incandescent gouache flame wisps before spotless 0% exit!
float computeAlive(float exitProg, float heightV, float fieldVal, float heightLag) {
  if (exitProg <= 0.001) return 1.0;
  float wave = exitProg * (0.98 + heightLag) - heightV * heightLag;
  return smoothstep(wave - 0.07, wave + 0.15, fieldVal);
}

vec3 sampleSupernovaFlame(float v, float paletteMode, float accentBias, float marble, float ridge) {
  float mStep = gouacheStep(marble, 3.0);
  float rStep = gouacheStep(ridge, 3.0);
  float band = smoothstep(0.22, 0.66, mStep);

  vec3 scarlet = mix(uColorWarm, uColorMagenta, 0.34) * vec3(1.24, 0.32, 0.20);
  vec3 sunlitGold = mix(uColorWarm * 1.18, uColorCore * 1.12, 0.56);
  vec3 jewelEmerald = mix(uColorEmerald * vec3(0.75, 1.08, 0.72), uColorEmerald, 0.45);
  vec3 deepOceanJade = uColorEmerald * vec3(0.14, 0.34, 0.28) + uColorCobalt * 0.22 + uColorVoid * 0.38;

  // MODE 0: Blazing Solar-Gold -> Fiery Tangerine-Orange -> Vermilion-Scarlet -> Electric Cobalt apex
  vec3 warmBody = mix(uColorWarm * 1.16, sunlitGold * 1.12, satf(smoothstep(0.44, 0.86, rStep) * (1.0 - v * 0.36)));
  warmBody = mix(warmBody, scarlet, smoothstep(0.32, 0.74, band) * smoothstep(0.18, 0.72, v) * 0.68);
  warmBody = mix(warmBody, uColorVoid * 1.15 + scarlet * 0.45, (1.0 - smoothstep(0.18, 0.50, rStep)) * smoothstep(0.16, 0.68, v) * 0.48);
  vec3 warmTip = mix(uColorCobalt * 1.16, uColorVoid * 1.18 + uColorCobalt * 0.70, smoothstep(0.58, 0.95, v));
  vec3 colWarm = mix(warmBody, warmTip, smoothstep(0.64, 0.96, v + (accentBias - 0.20) * 0.32) * 0.86);

  // MODE 1: Golden Throat -> Vibrant Ruby-Crimson & Hot-Magenta with deep obsidian-amethyst folds -> Royal Sapphire crest
  vec3 magBody = mix(sunlitGold, uColorMagenta * 1.18, smoothstep(0.06, 0.30, v + band * 0.16));
  magBody = mix(magBody, scarlet * 1.12, smoothstep(0.18, 0.54, rStep) * (1.0 - v * 0.62) * 0.44);
  magBody = mix(magBody, uColorVoid * 0.95 + uColorMagenta * 0.22, (1.0 - smoothstep(0.20, 0.56, rStep)) * smoothstep(0.14, 0.72, v) * 0.58);
  float jadeSwirl = smoothstep(0.68, 0.82, accentBias) * smoothstep(0.68, 0.88, mStep) * smoothstep(0.12, 0.52, v) * (1.0 - smoothstep(0.50, 0.76, v));
  magBody = mix(magBody, mix(jewelEmerald * 1.06, sunlitGold * 0.95, 0.24), jadeSwirl * 0.80);
  vec3 colMag = mix(magBody, uColorCobalt * 1.18, smoothstep(0.58, 0.94, v + (band - 0.46) * 0.26) * 0.88);

  // MODE 2: Lush Marbled Sunlit-Gold -> Jewel Emerald-Jade -> Deep Forest-Teal Shadows -> Royal Sapphire Tips
  vec3 jadeBase = mix(sunlitGold * 1.08, jewelEmerald * 1.04, smoothstep(0.08, 0.38, v + mStep * 0.18));
  vec3 jadeMid = mix(jadeBase, mix(jewelEmerald * 0.92, uColorCobalt * 1.18, 0.44), smoothstep(0.46, 0.86, v + band * 0.22));
  vec3 jadeCol = mix(deepOceanJade, jadeMid, smoothstep(0.16, 0.58, rStep * 0.64 + mStep * 0.36));
  jadeCol = mix(jadeCol, mix(uColorWarm * 1.14, sunlitGold * 1.14, 0.64), smoothstep(0.66, 0.90, rStep) * (1.0 - v * 0.60) * 0.66);
  jadeCol = mix(jadeCol, uColorCobalt * 1.15 + uColorVoid * 0.55, smoothstep(0.68, 0.96, v) * 0.82);

  vec3 col = paletteMode < 0.5 ? colWarm : (paletteMode < 1.5 ? colMag : jadeCol);

  float throatHeat = (1.0 - smoothstep(0.0, 0.24, v)) * (0.55 + 0.45 * rStep);
  vec3 hotCore = mix(sunlitGold * 1.08, uColorCore * 1.06, smoothstep(0.38, 0.88, throatHeat));
  col = mix(col, hotCore, smoothstep(0.20, 0.76, throatHeat));

  float crevice = (1.0 - smoothstep(0.16, 0.48, rStep)) * smoothstep(0.12, 0.66, v);
  vec3 creviceCol = paletteMode > 1.5 ? deepOceanJade : (uColorVoid * 0.52 + uColorCobalt * 0.10);
  col = mix(col, creviceCol, crevice * 0.62);

  return adjustSat(col, uSaturation);
}
`;
	function buildMonumentVert(batched = false) {
		return `
${GLSL_COMMON}
attribute vec4 aMetaA;
attribute vec4 aMetaB;
${batched ? `
attribute float aLayerSlot;
uniform vec4 uBatchVisA;
uniform float uBatchVis4;
varying float vLayerSlot;
` : ""}
varying vec2 vUv;
varying vec4 vMetaA;
varying vec4 vMetaB;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vIgnition;
varying float vShockAmp;
varying float vFrontProj;
varying vec2 vRingXZ;

void main() {
${batched ? `
  float slotVis = aLayerSlot < 0.5 ? uBatchVisA.x
    : (aLayerSlot < 1.5 ? uBatchVisA.y
      : (aLayerSlot < 2.5 ? uBatchVisA.z
        : (aLayerSlot < 3.5 ? uBatchVisA.w : uBatchVis4)));
  if (slotVis < 0.5) {
    vLayerSlot = aLayerSlot;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vLayerSlot = aLayerSlot;
` : ""}
  vUv = uv;
  vMetaA = aMetaA;
  vMetaB = aMetaB;
  vRingXZ = position.xz;

  float seed = aMetaA.x;
  float palMode = aMetaA.y;
  float delay = aMetaA.w;
  float curlAmp = aMetaB.x;
  float flowSpeed = aMetaB.y;
  float roleId = aMetaB.w;

  float localT = max(0.0, uTime - delay * 0.72);
  float unfurlDur = roleId < 5.5 ? 0.36 : 0.62;
  float unfurl = smoothstep(0.0, unfurlDur, localT);
  float elastic = 1.0 - pow(1.0 - unfurl, 2.8);
  vIgnition = elastic;
  vShockAmp = 0.0;

  vec3 pos = position;

  if (roleId < 1.5) {
    // Role 1: Ground Magma Crater stays planted rock-steady on the floor (ZERO sudden Zenith expansion or Exit lift-off!)
    float sFloor = (0.38 + 0.62 * elastic) * mix(1.0, uWingSpread, 0.52);
    pos.xz *= sFloor;
  }
  else if (roleId > 1.5 && roleId < 2.5) {
    // Role 2: 5-Tier Sharp Sacred Magic Circle — 100% constant calm rotation & steady scale, pure texture dissolve on exit!
    float tier = aMetaB.z;
    float spin = uTime * 0.46 * palMode;
    float cs = cos(spin), sn = sin(spin);
    pos.xz = mat2(cs, -sn, sn, cs) * pos.xz;
    float sRing = (0.34 + 0.66 * elastic) * mix(1.0, uWingSpread, 0.52);
    pos.xz *= sRing;
    if (tier > 2.5) {
      float phaseDir = tier > 3.5 ? -1.0 : 1.0;
      pos.y += sin(uTime * 1.6 * phaseDir + tier) * 0.05;
    }
  }
  else if (roleId > 2.5 && roleId < 3.5) {
    // Role 3: 3-Shell Explosive Supernova Detonation System (cleanly silenced before Act 4 -> ZERO brown floor ring!)
    float exitMute = 1.0 - smoothstep(0.0, 0.22, uExitProgress);
    if (palMode < 0.5) {
      // Shell A: Razor-Crisp 3D Outward-Flaring Supersonic Jewel-Plasma Shock Crown (Act 1 & Act 3 Detonation!)
      float activeShock = max(uShockWave1, uShockWave2);
      float easeBlast = 1.0 - pow(1.0 - activeShock, 2.5);
      vShockAmp = activeShock;
      vIgnition = exitMute;
      float expand = 0.45 + easeBlast * 2.95 * uWingSpread;
      pos.xz *= expand;
      pos.y *= (0.45 + sin(activeShock * 3.14159) * 0.92);
    } else if (palMode < 1.5) {
      // Shell B: Continuous Rhythmic High-Pressure Ground Blast Shock-Rings (strictly stops spawning before Act 4!)
      float pCycle = 0.95;
      float pIdx = floor(uTime / pCycle);
      float pAge = fract(uTime / pCycle);
      float pBirth = pIdx * pCycle;
      float pValid = step(0.02, pBirth) * (1.0 - smoothstep(max(0.15, uEndStart - 0.83), max(0.35, uEndStart - 0.38), pBirth)) * exitMute;
      float easeP = 1.0 - pow(1.0 - pAge, 2.35);
      vShockAmp = pValid > 0.005 ? pAge : 0.0;
      vIgnition = pValid;
      float expand = 0.48 + easeP * 3.05 * uWingSpread * (1.0 + uZenithPulse * 0.16);
      pos.xz *= expand;
      pos.y *= (0.48 + sin(pAge * 3.14159) * 0.78);
    } else {
      // Shell C: 24 Razor-Sharp Blazing Radial Ground-Impact Starburst Blast-Rays!
      float majorBlast = max(uShockWave1, uShockWave2);
      float rCycle = 0.95;
      float rAge = fract((uTime + 0.14) / rCycle);
      float rBirth = floor((uTime + 0.14) / rCycle) * rCycle - 0.14;
      float rValid = step(0.01, rBirth) * (1.0 - smoothstep(max(0.15, uEndStart - 0.83), max(0.35, uEndStart - 0.38), rBirth)) * exitMute;
      float isMajor = step(0.005, majorBlast);
      float pulseAge = isMajor > 0.5 ? majorBlast : (rValid > 0.005 ? rAge : 0.0);
      vShockAmp = pulseAge;
      vIgnition = mix(rValid * 0.72, 1.15 * exitMute, isMajor);
      float easeR = 1.0 - pow(1.0 - pulseAge, 2.1);
      pos.xz *= (0.48 + easeR * 0.94) * mix(1.0, uWingSpread, 0.58) * (1.0 + uZenithPulse * 0.20);
      pos.y *= (0.55 + easeR * 0.78);
    }
    if (vShockAmp <= 0.004 || vShockAmp >= 0.992 || vIgnition <= 0.004) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
  }
  else if (roleId > 13.5 && roleId < 14.5) {
    // Constant smooth orbital speed (never multiplies uTime * uZenithPulse -> ZERO sudden whip/reverse!)
    float spin = uTime * 0.52 * palMode;
    float cs = cos(spin), sn = sin(spin);
    pos.xz = mat2(cs, -sn, sn, cs) * pos.xz;
    float sOrb = (0.52 + 0.48 * elastic) * mix(1.0, uWingSpread, 0.75) * (1.0 + uZenithPulse * 0.08);
    pos.xz *= sOrb;
    pos.y += sin(uTime * 1.5 + seed * 10.0) * 0.12 + uExitProgress * 0.26;
  }
  else {
    float spreadK = mix(1.0, uWingSpread, smoothstep(0.06, 0.62, uv.y));
    if (roleId > 5.5 && roleId < 11.5) {
      pos.xz *= spreadK;
    }

    if (roleId > 4.5 && roleId < 11.5) {
      float ignTwist = (1.0 - elastic) * 0.95 * smoothstep(0.05, 0.85, uv.y);
      // Bounded harmonic vortex sway on outer wings & dark folds keeps Zenith angles pristine,
      // while central vortex core (roleId 5) and streamers (roleId 8) swirl vigorously!
      float cycloneRot = (roleId < 5.5 || (roleId > 7.5 && roleId < 8.5))
        ? (uTime * 0.44 * (0.65 + 0.35 * uTurbulence) + ignTwist)
        : (sin(uTime * 0.90) * 0.10 * (0.65 + 0.35 * uTurbulence) + ignTwist);
      float cr = cos(cycloneRot), sr = sin(cycloneRot);
      pos.xz = mat2(cr, -sr, sr, cr) * pos.xz;
    }

    float zLift = (roleId > 11.5 && roleId < 12.5) ? 0.04 : (roleId > 5.5 ? 0.09 : 0.06);
    float zSpread = (roleId > 11.5 && roleId < 12.5) ? 0.05 : (roleId > 5.5 ? 0.15 : 0.09);
    pos.y *= (0.24 + 0.76 * elastic) * (1.0 + uZenithPulse * zLift * smoothstep(0.10, 0.88, uv.y));
    pos.xz *= (0.38 + 0.62 * elastic) * (1.0 + uZenithPulse * zSpread * smoothstep(0.08, 0.90, uv.y));

    float tFlow = uTime * (1.92 + flowSpeed * 1.16) * (0.55 + 0.45 * uTurbulence);
    float wave1 = uv.y * 5.4 - tFlow + seed * 19.3;
    float wave2 = uv.y * 9.0 - tFlow * 1.48 + seed * 31.7 + uv.x * 2.6;
    float amp = curlAmp * uTurbulence * smoothstep(0.05, 0.68, uv.y) * (1.0 + uZenithPulse * 0.30);

    if (roleId > 10.5 && roleId < 11.5) {
      pos.x += sin(uv.y * 6.5 - uTime * 3.8 + seed * 19.0) * 0.14 * sin(uv.y * 3.14159) * uTurbulence;
      pos.z += cos(uv.y * 6.5 - uTime * 3.8 + seed * 23.0) * 0.14 * sin(uv.y * 3.14159) * uTurbulence;
    } else if (roleId > 4.5 && roleId < 11.5) {
      pos.x += (sin(wave1) * 0.66 + cos(wave2) * 0.34) * amp;
      pos.z += (cos(wave1 * 0.88 + 1.4) * 0.62 + sin(wave2 * 0.92) * 0.38) * amp;
      pos.y += sin(wave1 * 0.70 + uv.x * 3.14159) * amp * 0.18;
    } else if (roleId > 3.5 && roleId < 4.5) {
      // Role 4: Counter-swirling 360° magma tidal-wave collars & sleek outward-upward radial plasma fang-lances!
      float isLance = step(0.75, aMetaA.z);
      float rotDir = aMetaA.z > 0.25 && aMetaA.z < 0.75 ? -1.0 : 1.0;
      float fangRot = uTime * mix(0.42, 0.24, isLance) * rotDir * (0.65 + 0.35 * uTurbulence);
      float fc = cos(fangRot), fs = sin(fangRot);
      pos.xz = mat2(fc, -fs, fs, fc) * pos.xz;
      pos.xz *= (1.0 + uZenithPulse * 0.15 * uv.y);
      pos.x += (sin(wave1 * 1.35) * 0.65 + cos(wave2) * 0.35) * amp * mix(0.62, 0.72, isLance);
      pos.z += (cos(wave1 * 1.25 + 1.2) * 0.65 + sin(wave2) * 0.35) * amp * mix(0.62, 0.72, isLance);
      pos.y += sin(wave1 * 0.95) * amp * 0.22;
    }

    pos.y += uExitProgress * uExitProgress * (0.28 + 0.42 * uv.y);
  }

  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  // Exact world-origin-invariant camera-facing depth projection (>0 = front hemisphere closer to camera; <=0 = back hemisphere behind fire!)
  vec3 originW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec2 camRelXZ = cameraPosition.xz - originW.xz;
  vec2 camDirXZ = length(camRelXZ) > 0.001 ? normalize(camRelXZ) : vec2(0.0, 1.0);
  vFrontProj = dot(wp.xz - originW.xz, camDirXZ);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	}
	const MONUMENT_VERT = buildMonumentVert(false);
	const MONUMENT_BATCH_VERT = buildMonumentVert(true);
	const BASE_FLOOR_FRAG = `
${GLSL_COMMON}
varying vec2 vUv;
varying vec4 vMetaA;
varying float vIgnition;

void main() {
  float isApron = vMetaA.z;
  float apronExit = 1.0;
  if (isApron > 0.5) {
    apronExit = 1.0 - smoothstep(0.02, 0.34, uExitProgress);
    if (apronExit < 0.01) discard;
  } else if (vUv.y > 0.995) {
    discard;
  }
  float t = uTime * 0.96 * (0.6 + 0.4 * uTurbulence);

  vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 3.0 + vUv.y * 0.45 + t * 0.14, vUv.y * 1.8 - t * 0.88));
  vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 7.0 - vUv.y * 0.55 - t * 0.12, vUv.y * 2.8 - t * 1.45));

  if (isApron > 0.5) {
    // Patch 2: High-velocity radial plasma-wind & explosive scorch gusts shooting straight outward across the crater!
    // Fade cleanly early in Act 4 so ZERO dusty tan outer ring lingers during dissolve!
    float streakField = pow(satf(n2.g * 0.58 + n1.g * 0.42), 1.65);
    float rayMask = pow(0.5 + 0.5 * cos(vUv.x * 75.3982 + (n1.r - 0.5) * 2.4), 3.6);
    float radialEnv = smoothstep(0.02, 0.22, vUv.y) * (1.0 - smoothstep(0.45 + n1.r * 0.28, 0.98, vUv.y));
    float windPulse = 0.65 + 0.35 * sin(vUv.y * 16.0 - t * 11.0 + n1.b * 4.0);
    vec3 warmWind = mix(uColorWarm * 1.28, uColorMagenta * 1.26, smoothstep(0.18, 0.76, vUv.y + n1.b * 0.25));
    warmWind = mix(warmWind, mix(uColorEmerald * 1.05, uColorCobalt * 1.32, 0.60), smoothstep(0.58, 0.95, vUv.y) * 0.55);
    vec3 colA = mix(warmWind, uColorCore * 1.28, satf(rayMask * streakField * (1.0 - vUv.y * 0.55)) * 0.68);
    colA = adjustSat(colA, uSaturation) * (0.98 + uZenithPulse * 0.32) * uIntensity;
    float alphaA = satf((rayMask * 0.65 + streakField * 0.55) * radialEnv * windPulse) * apronExit * vIgnition * uMasterEnv * 0.68;
    if (alphaA < 0.012) discard;
    gl_FragColor = vec4(colA, satf(alphaA));
    #include <colorspace_fragment>
    return;
  }

  // Patch 1: High-contrast Deep Obsidian Charred Volcanic Crater ripped open by 12+12 Razor-Sharp Lightning-Jagged Magma Cracks!
  float rimNoise = (n1.r * 0.58 + n2.g * 0.42) * 0.14;
  float radialFade = 1.0 - smoothstep(0.70 + rimNoise, 0.99, vUv.y);

  // Razor-sharp zigzag angular magma fracture fissures with crisp stepped fissure edges!
  float jagA = vUv.x * 12.0 + (n1.r - 0.5) * 0.52 * vUv.y + (n2.g - 0.5) * 0.24;
  float distA = abs(fract(jagA) - 0.5) * 2.0;
  float crackW1 = mix(0.052, 0.016, smoothstep(0.10, 0.88, vUv.y));
  float primaryCrack = (1.0 - smoothstep(crackW1 * 0.45, crackW1 * 1.35, distA)) * smoothstep(0.05, 0.16, vUv.y) * (1.0 - smoothstep(0.72, 0.96, vUv.y));
  float primaryGlow  = exp(-distA * 18.0) * 0.42 * smoothstep(0.05, 0.18, vUv.y) * (1.0 - smoothstep(0.72, 0.96, vUv.y));

  float jagB = vUv.x * 24.0 + 0.37 + (n2.r - 0.5) * 0.64 * vUv.y + sin(vUv.y * 9.0) * 0.12;
  float distB = abs(fract(jagB) - 0.5) * 2.0;
  float branchCrack = (1.0 - smoothstep(0.014, 0.044, distB)) * smoothstep(0.18, 0.36, vUv.y) * (1.0 - smoothstep(0.64, 0.90, vUv.y));

  // Crisp shattered obsidian concentric fracture lines
  float distRing = abs(fract(vUv.y * 4.2 + (n1.r - 0.5) * 0.12) - 0.5) * 2.0;
  float ringFrac = (1.0 - smoothstep(0.015, 0.048, distRing)) * smoothstep(0.16, 0.32, vUv.y) * (1.0 - smoothstep(0.68, 0.92, vUv.y));
  float allCracks = satf(primaryCrack * 1.25 + primaryGlow + branchCrack * 0.85 + ringFrac * 0.45);

  // High-pressure outward-racing fiery surge + Act 1/Act 3 detonation magma flare through the razor cracks!
  float detFlare = sin(max(uShockWave1, uShockWave2) * 3.14159);
  float crackPulse = 0.68 + 0.42 * pow(0.5 + 0.5 * sin(vUv.y * 20.0 - t * 11.0 + n1.r * 2.4), 1.6) + detFlare * 0.45;
  float furnaceEye = exp(-vUv.y * vUv.y * 12.5);
  float causticGlow = pow(satf(n1.g * 0.52 + n2.g * 0.48), 2.3) * (1.0 - smoothstep(0.12, 0.68, vUv.y));

  // Dramatic dark charred obsidian-amethyst volcanic crust -> razor-crisp incandescent magma cracks!
  vec3 obsidianCrust = uColorVoid * 0.20 + uColorCobalt * 0.07;
  vec3 outerScorchEdge = mix(obsidianCrust, uColorVoid * 0.48 + uColorMagenta * 0.16, smoothstep(0.52, 0.88, vUv.y) * n1.g);
  vec3 magmaWarm = mix(uColorWarm * 1.26, uColorCore * 1.20, smoothstep(0.32, 0.88, furnaceEye + primaryCrack * 0.78));
  vec3 magmaPrism = mix(uColorMagenta * 1.26, mix(uColorCobalt * 1.32, uColorEmerald * 1.10, smoothstep(0.45, 0.85, n1.b)), smoothstep(0.28, 0.76, n2.b));
  vec3 crackFireCol = mix(magmaWarm, magmaPrism, smoothstep(0.30, 0.82, vUv.y) * (1.0 - primaryCrack * 0.58));

  float lavaHeat = satf(furnaceEye * 1.10 + allCracks * crackPulse * 1.15 + causticGlow * 0.42);
  vec3 col = mix(outerScorchEdge, crackFireCol, smoothstep(0.10, 0.56, lavaHeat));
  col = mix(col, uColorCore * 1.30, smoothstep(0.52, 0.90, primaryCrack * crackPulse + furnaceEye * 0.62) * 0.78);

  // Act 4 outer-inward fiery cosmic ember dissolve (uniform-guarded -> zero ALU during Acts 1-3!)
  float alive = 1.0;
  float crustFade = 1.0;
  if (uExitProgress > 0.001) {
    float dissolveField = n1.a * 0.62 + (1.0 - vUv.y) * 0.38;
    alive = computeAlive(uExitProgress * 1.45, 1.0 - vUv.y, dissolveField, 0.28);
    if (alive < 0.01) discard;
    crustFade = mix(1.0, smoothstep(0.14, 0.56, lavaHeat), smoothstep(0.05, 0.38, uExitProgress));
    float erodeWave = uExitProgress * 1.45 * 1.24 - (1.0 - vUv.y) * 0.28;
    float erodeEmber = smoothstep(0.04, 0.16, uExitProgress) * (1.0 - smoothstep(0.0, 0.12, abs(dissolveField - erodeWave)));
    vec3 emberCol = mix(uColorMagenta * 1.48, uColorCobalt * 1.45, n2.b);
    col = mix(col, max(col, emberCol), erodeEmber * 0.82);
  }
  col = adjustSat(col, uSaturation + uExitProgress * 0.35) * (0.90 + lavaHeat * 0.54 + uZenithPulse * 0.28 + uExitProgress * 0.18) * uIntensity;

  // Organic shattered-crater feathered alpha (NO hard dark vinyl-record circle edge on light backgrounds!)
  float innerDarkCore = exp(-vUv.y * vUv.y * 3.2);
  float crackSupport = smoothstep(0.08, 0.46, allCracks * 1.25 + furnaceEye);
  float organicEdge = pow(satf(radialFade), 1.48) * (0.24 + 0.76 * smoothstep(0.10, 0.66, n1.r * 0.64 + innerDarkCore * 0.75 + crackSupport * 0.85));
  float alpha = organicEdge * crustFade * alive * vIgnition * uMasterEnv * 0.92;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, satf(alpha));
  #include <colorspace_fragment>
}
`;
	const ARCANE_RINGS_FRAG = `
${GLSL_COMMON}
uniform float uRingPass;
varying vec2 vUv;
varying vec4 vMetaA;
varying vec4 vMetaB;
varying vec3 vWorldPos;
varying float vIgnition;
varying float vFrontProj;
varying vec2 vRingXZ;

const mat2 ROT45 = mat2(0.70710678, 0.70710678, -0.70710678, 0.70710678);
const mat2 ROT_HALF16 = mat2(0.98078528, 0.19509032, -0.19509032, 0.98078528);

// Proper GLSL column-major CCW rotation matrix (+a rotates CCW, -a rotates CW!)
mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

float sdBox2(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

float sdSeg2(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

// Exact Euclidean SDF for a razor-crisp concave 4-Corner Cross Star (十字四芒星 ✦)
float sdRingStar4(vec2 p, float r, float innerR) {
  p = abs(p);
  if (p.y > p.x) p = p.yx;
  vec2 a = vec2(r, 0.0);
  vec2 b = vec2(innerR * 0.70710678, innerR * 0.70710678);
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  vec2 d = pa - ba * h;
  float s = sign(pa.x * ba.y - pa.y * ba.x);
  return length(d) * s;
}

// Exact Euclidean rotated Cartesian fold into N equal angular sectors (center lies cleanly along +X!)
vec2 foldSector(vec2 p, float ang, float count, out float sectorIdx) {
  float span = 6.2831853 / count;
  sectorIdx = floor((ang + span * 0.5) / span);
  return rot2(-sectorIdx * span) * p;
}

float hash11(float n) {
  return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
}

// Crisp procedural geometric arcane rune glyphs etched from exact straight vector segments!
float sdCelestialRune(vec2 g, float idx) {
  float h1 = hash11(idx + 1.3);
  float h2 = hash11(idx * 1.7 + 7.1);
  float h3 = hash11(idx * 2.3 + 13.7);
  float d = 1e5;
  if (h1 < 0.55) {
    d = min(d, sdSeg2(g, vec2(-0.13, 0.0), vec2(0.13, 0.0)));
  } else {
    d = min(d, sdSeg2(g, vec2(-0.12, -0.07), vec2(0.12, -0.07)));
    d = min(d, sdSeg2(g, vec2(-0.12,  0.07), vec2(0.12,  0.07)));
  }
  if (h2 < 0.38) {
    d = min(d, sdSeg2(g, vec2(0.12, -0.11), vec2(0.12, 0.11)));
    d = min(d, sdSeg2(g, vec2(-0.12, -0.10), vec2(0.03, 0.10)));
  } else if (h2 < 0.72) {
    d = min(d, sdSeg2(g, vec2(0.0, -0.12), vec2(0.12, 0.0)));
    d = min(d, sdSeg2(g, vec2(0.0,  0.12), vec2(0.12, 0.0)));
    d = min(d, sdSeg2(g, vec2(-0.12, -0.09), vec2(-0.12, 0.09)));
  } else {
    d = min(d, sdSeg2(g, vec2(-0.11, -0.11), vec2(0.11, 0.11)));
    d = min(d, sdSeg2(g, vec2(-0.11,  0.11), vec2(0.11, -0.11)));
  }
  if (h3 > 0.45) {
    d = min(d, sdSeg2(g, vec2(-0.02, -0.11), vec2(-0.02, 0.11)));
  }
  return d;
}

float strokeAA(float d, float hw, float px) {
  return 1.0 - smoothstep(hw - px * 0.42, hw + px * 0.88, abs(d));
}

float fillAA(float d, float px) {
  return 1.0 - smoothstep(-px * 0.42, px * 0.88, d);
}

void main() {
  float maxR = vMetaA.x;
  float dir = vMetaA.y;
  float bias = vMetaA.z;
  float tier = vMetaB.z;

  // True 360° Front/Back 3D Occlusion for floating rings (Tier 3 & Tier 4):
  if (uRingPass > 0.5) {
    if (tier < 2.5 || vFrontProj <= 0.0) discard;
  } else if (tier > 2.5 && vFrontProj > 0.0) {
    discard;
  }

  float t = uTime * 0.82 * dir;

  // Exact Cartesian coordinates (world meters) interpolated linearly from flat annular mesh vertices!
  vec2 p = vRingXZ;
  float r = tier > 3.5 ? maxR * 0.95 : length(p);
  if (tier < 3.5 && r > maxR) discard;

  // Continuous world-space 1px footprint for mathematically razor-sharp vector anti-aliasing across every sector!
  float px = tier > 3.5
    ? clamp(length(vec2(length(dFdx(vWorldPos)), length(dFdy(vWorldPos)))) * 0.72, 0.0022, 0.028)
    : clamp(length(vec2(length(dFdx(p)), length(dFdy(p)))) * 0.72, 0.0022, 0.044);
  float ang = tier > 3.5 ? (vUv.x * 6.2831853) : atan(p.y, p.x);

  // Uniform-branch Act 4 dissolve evaluation BEFORE thin-line discards keeps fwidth(dissVal) 100% derivative-safe!
  vec2 noiseCoord = tier > 3.5 ? vWorldPos.xz : p;
  float sharpAlive = 1.0;
  float lineOutline = 0.0;
  float hairOutline = 0.0;
  float razorLip = 0.0;
  float dissNoiseB = 0.0;
  float edgeDist = 0.0;
  if (uExitProgress > 0.001) {
    vec2 dissUV = tier > 3.5 ? vec2(vWorldPos.x * 0.22 + vWorldPos.z * 0.18, vWorldPos.y * 0.68) : noiseCoord * 0.19;
    vec4 dTex1 = texture2D(uNoiseTex, dissUV + vec2(0.31, 0.17));
    vec4 dTex2 = texture2D(uNoiseTex, dissUV * 1.35 - vec2(0.19, 0.43));
    float dissVal = satf(dTex1.a * 0.72 + dTex2.g * 0.28);
    float cutWave = uExitProgress * 1.06;
    float dAA = clamp(fwidth(dissVal) * 1.10, 0.0025, 0.014);
    sharpAlive = smoothstep(cutWave - dAA, cutWave + dAA, dissVal);
    if (sharpAlive < 0.01) discard;
    float exitActive = smoothstep(0.01, 0.08, uExitProgress);
    edgeDist = max(0.0, dissVal - cutWave);
    lineOutline = (1.0 - smoothstep(0.044 - dAA, 0.044 + dAA, edgeDist)) * exitActive;
    hairOutline = (1.0 - smoothstep(0.018 - dAA, 0.018 + dAA, edgeDist)) * exitActive;
    razorLip    = (1.0 - smoothstep(0.011 - dAA, 0.011 + dAA, edgeDist)) * exitActive;
    dissNoiseB  = dTex1.b;
  }

  float lineMask = 0.0;
  float hotCore = 0.0;
  float darkBack = 0.0;

  if (tier < 0.5) {
    // TIER 0: Inner Spinning Astrolabe Star-Core & Razor-Sharp Interlocking 8-Point Octagram (r=0.92..2.36)
    if (r < 0.86 || r > 2.40) discard;
    float dRing1 = abs(r - 1.24);
    float dRing2 = abs(r - 1.38);
    float dRing3 = abs(r - 2.16);
    float dRing4 = abs(r - 2.28);

    float dOct = 1e5;
    float octMask = 0.0;
    float dSpoke = 1e5;
    float spokes = 0.0;
    float dPip = 1e5;
    float pips = 0.0;
    if (r > 1.16 && r < 2.26) {
      vec2 p45 = ROT45 * p;
      dOct = min(abs(sdBox2(p, vec2(1.52))), abs(sdBox2(p45, vec2(1.52))));
      octMask = strokeAA(dOct, 0.019, px) * step(1.24, r) * step(r, 2.20);

      float idx16;
      vec2 q16 = foldSector(p, ang, 16.0, idx16);
      dSpoke = sdSeg2(q16, vec2(1.42, -0.09), vec2(2.08, 0.09));
      spokes = strokeAA(dSpoke, 0.014, px) * 0.88;
      if (r > 1.54 && r < 1.98) {
        dPip = sdRingStar4(q16 - vec2(1.76, 0.0), 0.14, 0.032);
        pips = fillAA(dPip, px);
      }
    }

    float rings = max(
      max(strokeAA(dRing1, 0.020, px), strokeAA(dRing2, 0.010, px) * 0.85),
      max(strokeAA(dRing3, 0.022, px), strokeAA(dRing4, 0.011, px) * 0.85)
    );

    float dBevel = min(min(min(dRing1, dRing3), dSpoke), dOct);
    darkBack = max(strokeAA(dBevel, 0.044, px) * 0.72, fillAA(dPip - 0.026, px) * 0.72);
    lineMask = satf(max(max(rings, octMask), max(spokes, pips)));
    hotCore = satf(max(pips, max(strokeAA(dRing3, 0.012, px), octMask * 0.82)));
  } else if (tier < 1.5) {
    // TIER 1: HERO Grand Celestial Octagram, 8 Double-Ringed 十字四芒星 Medallions, 32 Sharp Runes & 96 Degree Ticks!
    if (r < 2.26 || r > 4.30) discard;

    float dR1 = abs(r - 2.40);
    float dR2 = abs(r - 2.52);
    float dR3 = abs(r - 3.08);
    float dR4 = abs(r - 3.70);
    float dR5 = abs(r - 4.02);
    float dR6 = abs(r - 4.15);

    float dOctOut = 1e5;
    float octOut = 0.0;
    float octIn = 0.0;
    if (r > 2.32 && r < 4.10) {
      vec2 p45 = ROT45 * p;
      dOctOut = min(abs(sdBox2(p, vec2(2.84))), abs(sdBox2(p45, vec2(2.84))));
      float dOctIn = min(abs(sdBox2(p, vec2(2.70))), abs(sdBox2(p45, vec2(2.70))));
      float inOctBand = step(2.40, r) * step(r, 4.04);
      octOut = strokeAA(dOctOut, 0.022, px) * inOctBand;
      octIn  = strokeAA(dOctIn,  0.011, px) * inOctBand * 0.88;
    }

    float mDist = 1e5;
    float medDiscMask = 0.0;
    float medRingOut = 0.0;
    float medRingIn = 0.0;
    float medStar = 0.0;
    float medStarBevel = 0.0;
    if (r > 2.86 && r < 3.92) {
      float idx8;
      vec2 q8 = foldSector(p, ang, 8.0, idx8);
      vec2 mLocal = q8 - vec2(3.39, 0.0);
      mDist = length(mLocal);
      if (mDist < 0.50) {
        medDiscMask = fillAA(mDist - 0.39, px);
        medRingOut = strokeAA(mDist - 0.40, 0.018, px);
        medRingIn  = strokeAA(mDist - 0.33, 0.010, px) * 0.86;
        if (mDist < 0.40) {
          float dMedStar = sdRingStar4(mLocal, 0.31, 0.064);
          medStar      = fillAA(dMedStar, px);
          medStarBevel = fillAA(dMedStar - 0.024, px);
        }
      }
    }

    float runeMask = 0.0;
    float runeBack = 0.0;
    if (r > 3.08 && r < 3.70 && mDist > 0.44) {
      float idx32;
      vec2 q32 = foldSector(p, ang, 32.0, idx32);
      float inRuneBand = step(3.12, r) * step(r, 3.66) * step(0.47, mDist);
      float dRune = sdCelestialRune(q32 - vec2(3.39, 0.0), idx32);
      runeMask = strokeAA(dRune, 0.015, px) * inRuneBand;
      runeBack = strokeAA(dRune, 0.036, px) * inRuneBand * 0.65;
    }

    float tickMask = 0.0;
    if (r > 3.68 && r < 4.04) {
      float idx96;
      vec2 q96 = foldSector(p, ang, 96.0, idx96);
      float isMajor96 = step(0.5, 1.0 - step(0.1, mod(abs(idx96), 4.0)));
      float dTick = sdSeg2(q96, vec2(mix(3.81, 3.74, isMajor96), 0.0), vec2(3.97, 0.0));
      tickMask = strokeAA(dTick, mix(0.008, 0.014, isMajor96), px) * step(3.71, r) * step(r, 4.01);
    }

    float rings = max(
      max(max(strokeAA(dR1, 0.020, px), strokeAA(dR2, 0.010, px) * 0.84),
          max(strokeAA(dR3, 0.018, px), strokeAA(dR4, 0.018, px))),
      max(strokeAA(dR5, 0.024, px), strokeAA(dR6, 0.011, px) * 0.86)
    );

    float baseGeometry = max(max(rings, max(octOut, octIn)), max(runeMask, tickMask)) * (1.0 - medDiscMask);
    float medallionArt = max(max(medRingOut, medRingIn), medStar);

    float dOutline = min(min(min(dR1, dR5), min(dR3, dR4)), dOctOut);
    darkBack = max(
      max(strokeAA(dOutline, 0.048, px) * 0.78 * (1.0 - medDiscMask), runeBack),
      max(medDiscMask * 0.88, max(strokeAA(mDist - 0.40, 0.044, px) * 0.80, medStarBevel * 0.85))
    );
    lineMask = satf(max(baseGeometry, medallionArt));
    hotCore = satf(max(medStar * 1.0, max(strokeAA(dR5, 0.013, px) * 0.88, max(octOut * 0.78, medRingOut * 0.85))));
  } else if (tier < 2.5) {
    // TIER 2: Outer Grand 16-Pointer Faceted Engraved Spearhead Compass & 16 Mini 十字四芒星 Perimeter Crown!
    if (r < 4.18 || r > 5.80) discard;

    float dR1 = abs(r - 4.30);
    float dR2 = abs(r - 4.46);
    float dR3 = abs(r - 5.42);
    float dR4 = abs(r - 5.56);

    float dEdgeMin = 1e5;
    float dSpine = 1e5;
    float insideSpear = 0.0;
    float spearBlade = 0.0;
    if (r > 4.40) {
      float idx16;
      vec2 q16 = foldSector(p, ang, 16.0, idx16);
      if (abs(q16.y) < 0.34) {
        vec2 qs = vec2(q16.x, abs(q16.y));
        float dEdgeA = sdSeg2(qs, vec2(4.46, 0.0), vec2(4.84, 0.22));
        float dEdgeB = sdSeg2(qs, vec2(4.84, 0.22), vec2(5.74, 0.0));
        dEdgeMin = min(dEdgeA, dEdgeB);
        dSpine = sdSeg2(q16, vec2(4.54, 0.0), vec2(5.68, 0.0));
        float dFacetIn = sdSeg2(qs, vec2(4.58, 0.0), vec2(4.84, 0.13));
        float dFacetIn2 = sdSeg2(qs, vec2(4.84, 0.13), vec2(5.48, 0.0));
        float spearW = q16.x < 4.84
          ? mix(0.0, 0.22, clamp((q16.x - 4.46) / 0.38, 0.0, 1.0))
          : mix(0.22, 0.0, clamp((q16.x - 4.84) / 0.90, 0.0, 1.0));
        insideSpear = fillAA(abs(q16.y) - spearW, px) * step(4.46, q16.x) * step(q16.x, 5.75);
        spearBlade = max(
          max(strokeAA(dEdgeMin, 0.022, px), strokeAA(dSpine, 0.015, px)),
          strokeAA(min(dFacetIn, dFacetIn2), 0.011, px) * 0.85
        );
      }
    }

    float miniStar = 0.0;
    float miniRing = 0.0;
    float miniBack = 0.0;
    if (r > 4.60 && r < 5.32) {
      vec2 pHalf16 = ROT_HALF16 * p;
      float idx16Half;
      vec2 q16Half = foldSector(pHalf16, atan(pHalf16.y, pHalf16.x), 16.0, idx16Half);
      vec2 mPos16 = q16Half - vec2(4.96, 0.0);
      float mLen16 = length(mPos16);
      if (mLen16 < 0.36) {
        float dMiniStar = sdRingStar4(mPos16, 0.24, 0.050);
        miniStar = fillAA(dMiniStar, px);
        miniRing = strokeAA(mLen16 - 0.26, 0.013, px) * 0.86;
        miniBack = fillAA(dMiniStar - 0.028, px) * 0.76;
      }
    }

    float hashMask = 0.0;
    if (r > 4.46 && r < 4.78 && insideSpear < 0.99) {
      float idx64;
      vec2 q64 = foldSector(p, ang, 64.0, idx64);
      float dHash = sdSeg2(q64, vec2(4.52, 0.0), vec2(4.72, 0.0));
      hashMask = strokeAA(dHash, 0.010, px) * (1.0 - insideSpear);
    }

    float rings = max(
      max(strokeAA(dR1, 0.013, px) * 0.84, strokeAA(dR2, 0.024, px)),
      max(strokeAA(dR3, 0.022, px), strokeAA(dR4, 0.012, px) * 0.84)
    ) * (1.0 - insideSpear);

    float dOutRim = min(min(dR2, dR3), dEdgeMin);
    darkBack = max(
      max(strokeAA(dOutRim, 0.048, px) * 0.78, insideSpear * 0.86),
      miniBack
    );
    lineMask = satf(max(max(rings, hashMask), max(spearBlade, max(miniStar, miniRing))));
    hotCore = satf(max(max(miniStar, strokeAA(dSpine, 0.012, px)), max(strokeAA(dEdgeMin, 0.014, px) * 0.90, strokeAA(dR2, 0.012, px) * 0.78)));
  } else if (tier < 3.5) {
    // TIER 3: Floating Elevated 3D Razor-Sharp Celestial Ring hovering cleanly OUTSIDE the inner flame throat (r=3.52..4.48, y=0.94)!
    if (r < 3.50 || r > 4.50) discard;

    float dR1 = abs(r - 3.66);
    float dR2 = abs(r - 4.28);
    float dR3 = abs(r - 4.40);
    float bandFill = step(3.66, r) * step(r, 4.28);

    float idx8f;
    vec2 q8f = foldSector(p, ang, 8.0, idx8f);
    vec2 cLocal = q8f - vec2(3.97, 0.0);
    float cDist = length(cLocal);
    float cDisc = 0.0;
    float cRing = 0.0;
    float cStar = 0.0;
    float cStarBack = 0.0;
    if (cDist < 0.38) {
      cDisc = fillAA(cDist - 0.28, px);
      cRing = strokeAA(cDist - 0.29, 0.020, px);
      if (cDist < 0.32) {
        float dCrownStar = sdRingStar4(cLocal, 0.24, 0.052);
        cStar = fillAA(dCrownStar, px);
        cStarBack = fillAA(dCrownStar - 0.026, px) * 0.88;
      }
    }

    float ticks64 = 0.0;
    if (r > 3.70 && r < 4.24 && cDisc < 0.99) {
      float idx64f;
      vec2 q64f = foldSector(p, ang, 64.0, idx64f);
      float dTick64 = sdSeg2(q64f, vec2(3.76, 0.0), vec2(4.18, 0.0));
      ticks64 = strokeAA(dTick64, 0.014, px) * (1.0 - cDisc) * 0.90;
    }

    float rings = max(strokeAA(dR1, 0.024, px), max(strokeAA(dR2, 0.028, px), strokeAA(dR3, 0.015, px) * 0.88)) * (1.0 - cDisc);

    darkBack = max(
      max(bandFill * 0.44, strokeAA(min(dR1, dR2), 0.052, px) * 0.84 * (1.0 - cDisc)),
      max(cDisc * 0.90, cStarBack)
    );
    lineMask = satf(max(max(rings, ticks64), max(cRing, cStar)));
    hotCore = satf(max(cStar, max(cRing * 0.90, strokeAA(dR2, 0.016, px) * 0.88)));
  } else {
    // TIER 4: True 3D Cylindrical Floating Celestial Rune-Belt encircling the fire waist (y=1.48..2.06)
    float by = (vUv.y - 0.5) * 0.58;
    float aby = abs(by);
    float dBorderOut = abs(aby - 0.255);
    float dBorderIn  = abs(aby - 0.205);
    float bandFill = step(aby, 0.255);

    float medCell = (fract(vUv.x * 8.0) - 0.5) * (29.28 / 8.0);
    vec2 mPos = vec2(medCell, by);
    float mDist = length(mPos);
    float mDisc = 0.0;
    float mRing = 0.0;
    float mStar = 0.0;
    float mStarBack = 0.0;
    if (mDist < 0.30) {
      mDisc = fillAA(mDist - 0.21, px);
      mRing = strokeAA(mDist - 0.215, 0.015, px);
      if (mDist < 0.25) {
        float dBeltStar = sdRingStar4(mPos, 0.175, 0.038);
        mStar = fillAA(dBeltStar, px);
        mStarBack = fillAA(dBeltStar - 0.020, px) * 0.85;
      }
    }

    float runesB = 0.0;
    if (mDist > 0.26 && aby < 0.21) {
      float runeIdx = floor(vUv.x * 48.0);
      float runeCell = (fract(vUv.x * 48.0) - 0.5) * (29.28 / 48.0);
      vec2 gLocal = vec2(by, runeCell) * 0.92;
      float dRuneB = sdCelestialRune(gLocal, runeIdx + 17.0);
      runesB = strokeAA(dRuneB, 0.016, px) * (1.0 - mDisc) * step(0.28, mDist) * step(aby, 0.185) * 0.94;
    }

    float ticksB = 0.0;
    if (aby > 0.185 && aby < 0.275 && mDisc < 0.99) {
      float tickCell = (fract(vUv.x * 96.0) - 0.5) * (29.28 / 96.0);
      float dTickB = sdSeg2(vec2(tickCell, aby), vec2(0.0, 0.205), vec2(0.0, 0.250));
      ticksB = strokeAA(dTickB, 0.009, px) * (1.0 - mDisc) * 0.85;
    }

    float borders = max(strokeAA(dBorderOut, 0.018, px), strokeAA(dBorderIn, 0.010, px) * 0.86) * (1.0 - mDisc);

    darkBack = max(
      max(bandFill * 0.42, strokeAA(dBorderOut, 0.036, px) * 0.82 * (1.0 - mDisc)),
      max(mDisc * 0.88, mStarBack)
    );
    lineMask = satf(max(max(borders, max(runesB, ticksB)), max(mRing, mStar)));
    hotCore = satf(max(mStar, max(mRing * 0.90, strokeAA(dBorderOut, 0.011, px) * 0.86)));
  }

  float totalAlphaMask = max(lineMask, darkBack);
  if (totalAlphaMask < 0.015) discard;

  // Smooth 100% periodic 360° rainbow luminescence (ZERO radial color seam!)
  vec4 n1 = texture2D(uNoiseTex, noiseCoord * 0.14 + vec2(t * 0.06, -t * 0.05));
  float wWarmMag = 0.5 + 0.5 * sin(ang * 2.0 - t * 0.85 + bias * 6.2831853);
  float wCoolMix = 0.5 + 0.5 * cos(ang * 2.0 + t * 0.62 - bias * 6.2831853);
  float wBand    = 0.5 + 0.5 * sin(ang * 1.0 - t * 0.45 + bias * 3.14159);
  vec3 colA = mix(uColorWarm * 1.18, uColorMagenta * 1.22, wWarmMag);
  vec3 colB = mix(uColorEmerald * 1.06, uColorCobalt * 1.30, wCoolMix);
  vec3 lineCol = mix(colA, colB, smoothstep(0.18, 0.82, wBand * 0.72 + n1.b * 0.28));
  lineCol = mix(lineCol, uColorCore * 1.22, hotCore * 0.68);
  lineCol = adjustSat(lineCol, uSaturation + 0.14) * (0.98 + uZenithPulse * 0.26) * uIntensity;

  vec3 darkInkCol = uColorVoid * 0.16 + uColorCobalt * 0.06;
  vec3 finalCol = mix(darkInkCol, lineCol, smoothstep(0.08, 0.58, lineMask));

  float shapedMask = totalAlphaMask;
  if (uExitProgress > 0.001) {
    float outlineStrength = max(lineOutline * smoothstep(0.12, 0.50, lineMask), hairOutline * smoothstep(0.30, 0.65, darkBack));
    if (outlineStrength > 0.001) {
      float hue7 = fract(ang * 0.65 + dissNoiseB * 0.85 + edgeDist * 14.0 - uTime * 0.50);
      vec3 rainbow7 = clamp(0.54 + 0.50 * cos(6.2831853 * (hue7 + vec3(0.0, 0.33, 0.67))), 0.0, 1.0);
      rainbow7 = adjustSat(rainbow7, max(1.28, uSaturation + 0.28)) * 1.42 * uIntensity;
      vec3 outlineCol = mix(rainbow7, mix(rainbow7 * 1.12, uColorCore * 1.36, 0.46), razorLip);
      finalCol = mix(finalCol, outlineCol, satf(outlineStrength));
      shapedMask = max(totalAlphaMask, outlineStrength * 0.98);
    }
  }

  float alpha = satf(shapedMask) * sharpAlive * vIgnition * uMasterEnv * 0.98;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(finalCol, alpha);
  #include <colorspace_fragment>
}
`;
	const SHOCKWAVE_FRAG = `
${GLSL_COMMON}
varying vec2 vUv;
varying vec4 vMetaA;
varying float vIgnition;
varying float vShockAmp;

// Pure jewel-saturated rainbow-wheel lookup (NEVER linearly blends complementary orange+cyan into beige!)
vec3 jewelPrismWheel(float phi) {
  float p = fract(phi);
  if (p < 0.25) return mix(uColorWarm * 1.32, uColorMagenta * 1.34, p / 0.25);
  if (p < 0.50) return mix(uColorMagenta * 1.34, uColorCobalt * 1.38, (p - 0.25) / 0.25);
  if (p < 0.75) return mix(uColorCobalt * 1.38, uColorEmerald * 1.16, (p - 0.50) / 0.25);
  return mix(uColorEmerald * 1.16, uColorWarm * 1.32, (p - 0.75) / 0.25);
}

void main() {
  if (vShockAmp <= 0.004 || vShockAmp >= 0.992 || vIgnition <= 0.004) discard;
  float seed = vMetaA.x;
  float shellType = vMetaA.y;
  float t = uTime * 2.25;
  vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 6.0 + seed, vUv.y * 1.8 - t * 1.3));
  vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 16.0 - seed, vUv.y * 3.0 - t * 2.1));

  if (shellType > 1.5) {
    // SHELL C: 24 Razor-Sharp Blazing Radial Ground-Impact Starburst Blast-Rays ("BOOM!" detonation impact needles!)
    float envC = smoothstep(0.0, 0.06, vShockAmp) * pow(1.0 - vShockAmp, 1.85);
    float rayCell = abs(fract(vUv.x * 24.0 + seed * 3.0) - 0.5) * 2.0;
    float raySeed = fract(sin(floor(vUv.x * 24.0 + seed * 3.0) * 127.1) * 43758.5453);
    float rayLen = 0.58 + 0.40 * raySeed;
    float rayWidth = mix(0.26, 0.014, smoothstep(0.04, rayLen, vUv.y));
    float rayCore = (1.0 - smoothstep(rayWidth * 0.30, rayWidth, rayCell)) * smoothstep(0.02, 0.14, vUv.y) * (1.0 - smoothstep(rayLen * 0.74, rayLen, vUv.y));
    float surgePos = vShockAmp * 0.94;
    float travelWave = 0.55 + 0.95 * exp(-pow((vUv.y - surgePos) * 4.2, 2.0));

    vec3 rayHue = jewelPrismWheel(vUv.x * 2.0 + raySeed * 0.35 - t * 0.08);
    vec3 colC = mix(rayHue, uColorCore * 1.34, smoothstep(0.42, 0.95, rayCore * travelWave) * 0.74);
    colC = adjustSat(colC, uSaturation + 0.18) * (1.22 + uZenithPulse * 0.34) * uIntensity;
    float alphaC = satf(rayCore * travelWave) * envC * vIgnition * uMasterEnv * 0.86;
    if (alphaC < 0.003) discard;
    gl_FragColor = vec4(colC, satf(alphaC));
    #include <colorspace_fragment>
    return;
  }

  float isContinuous = step(0.5, shellType);
  // Smooth cubic power-decay + continuous vIgnition fade -> ZERO brown binary cutout in Act 4!
  float env = smoothstep(0.0, 0.06, vShockAmp) * pow(1.0 - vShockAmp, mix(1.95, 2.40, isContinuous));
  float fluidTeeth = (n1.r - 0.5) * 0.22 + (n2.g - 0.5) * 0.14;

  // Shell A = Razor-Sharp Blazing 3D Jewel-Prism Shock Crown Rim + crisp ribbed supersonic wind streaks (ZERO muddy beige haze!)
  // Shell B = Crisp high-pressure continuous ground blast rings!
  float crestTarget = mix(0.78, 0.62, isContinuous);
  float crestLine = exp(-pow((vUv.y - crestTarget + fluidTeeth * 0.55) * mix(16.0, 15.0, isContinuous), 2.0));
  float twinCrest = exp(-pow((vUv.y - (crestTarget - 0.18) + fluidTeeth * 0.40) * 18.0, 2.0)) * 0.58;
  // Crisp sharp radial energy ribs instead of cloudy beige haze fill!
  float sharpRibs = smoothstep(0.54, 0.86, n2.g * 0.68 + n1.g * 0.32) * smoothstep(0.14, 0.68, vUv.y) * (1.0 - smoothstep(0.76, 0.96, vUv.y));
  float edgeFade = smoothstep(0.04, 0.20, vUv.y) * (1.0 - smoothstep(0.84, 0.98, vUv.y));

  // Jewel-saturated rainbow wheel (pure warm-gold -> magenta -> sapphire -> emerald, NEVER beige!)
  vec3 prismCol = jewelPrismWheel(vUv.x * 2.0 - t * 0.12 + seed);
  vec3 col = mix(prismCol, mix(uColorMagenta * 1.32, uColorCore * 1.32, 0.62), satf(crestLine + twinCrest * 0.5) * 0.72);
  col = adjustSat(col, uSaturation + 0.22) * (1.20 + uZenithPulse * 0.30) * uIntensity;

  float shape = satf(crestLine * 1.28 + twinCrest * 0.72 + sharpRibs * mix(0.62, 0.42, isContinuous));
  float alpha = edgeFade * shape * env * vIgnition * uMasterEnv * mix(0.88, 0.62, isContinuous);
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col, satf(alpha));
  #include <colorspace_fragment>
}
`;
	const FLAME_BODY_BATCH_A_FRAG = `
${GLSL_COMMON}
varying vec2 vUv;
varying vec4 vMetaA;
varying vec4 vMetaB;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vIgnition;
varying float vLayerSlot;

void main() {
  if (vLayerSlot < 0.5) {
    // SLOT 0 — Layer 6: Royal Sapphire & Ultramarine Astral Wing Crests
    float rootSoft = smoothstep(0.04, 0.36, vUv.y);
    if (rootSoft < 0.012 || vUv.y >= 0.97) discard;
    float seed = vMetaA.x;
    float palMode = vMetaA.y;
    float t = uTime * 0.58 * (0.65 + 0.35 * uTurbulence);
    vec2 uvFlow = vec2(vUv.x * 1.05 + seed * 4.0, vUv.y * 0.96 - t * 0.88);
    vec4 warp = texture2D(uNoiseTex, uvFlow * 0.75 + vec2(0.2, -t * 0.2));
    vec4 n1 = texture2D(uNoiseTex, uvFlow + (warp.rg - 0.5) * 0.54 * vUv.y);

    float curledX = (vUv.x * 2.0 - 1.0) + (n1.r - 0.5) * 0.76 * vUv.y + sin(vUv.y * 4.8 - t * 2.2 + seed * 9.0) * 0.34;
    float scrollLobe = 0.5 + 0.5 * sin(curledX * 2.30 + n1.g * 3.6 - t * 1.7);
    float upperTaper = 1.0 - smoothstep(0.48, 0.98, vUv.y) * 0.74;
    float lat = 1.0 - smoothstep((0.18 + n1.r * 0.44 + scrollLobe * 0.18) * upperTaper, 0.90, abs(curledX));
    float tip = 1.0 - smoothstep(0.32 + n1.r * 0.36 + scrollLobe * 0.26, 0.97, vUv.y);

    float shape = smoothstep(0.17, 0.28, lat * tip * (0.68 + 0.52 * n1.r)) * rootSoft;
    if (shape < 0.012) discard;

    float alive = 1.0;
    if (uExitProgress > 0.001) {
      vec4 dissN = texture2D(uNoiseTex, vec2(vUv.x * 0.60 + seed * 2.7, vUv.y * 0.68 - t * 0.28));
      alive = computeAlive(uExitProgress * 1.02, vUv.y, dissN.a * 0.78 + n1.r * 0.22, 0.32);
    }
    float alpha = shape * alive * vIgnition * uMasterEnv * 0.88;
    if (alpha < 0.012) discard;

    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 1.75 - seed * 2.0, vUv.y * 1.55 - t * 1.24));

    vec3 warmRoot = palMode < 0.5 ? uColorWarm * 0.98 : uColorMagenta * 1.02;
    vec3 royalBlue = mix(uColorCobalt * 1.15, uColorCobalt * 1.34 + uColorEmerald * 0.18, smoothstep(0.42, 0.86, gouacheStep(n2.g, 3.0)));
    vec3 deepAstral = mix(uColorCobalt * 0.92, uColorVoid * 1.18, smoothstep(0.55, 0.95, vUv.y));
    vec3 col = mix(warmRoot, royalBlue, smoothstep(0.12, 0.50, vUv.y + n1.g * 0.14));
    col = mix(col, deepAstral, smoothstep(0.62, 0.96, vUv.y));
    col = mix(col, uColorVoid * 0.52 + uColorCobalt * 0.24, (1.0 - smoothstep(0.18, 0.48, n2.g)) * 0.42);
    col = adjustSat(col, uSaturation + uExitProgress * 0.30) * (1.02 + n2.g * 0.24 + uZenithPulse * 0.22 + uExitProgress * 0.22) * uIntensity;
    gl_FragColor = vec4(col, satf(alpha));
  } else if (vLayerSlot > 1.5 && vLayerSlot < 2.5) {
    // SLOT 2 — Layer 8: 360° Velvety Sapphire-Indigo Cosmic Nebula Aura
    float seed = vMetaA.x;
    float t = uTime * 0.22;
    vec2 centered = vUv * 2.0 - 1.0;

    float radial = length(vec2(centered.x * 1.04, (centered.y - 0.02) * 1.04));
    float gaussMask = exp(-radial * radial * 2.25) * smoothstep(1.0, 0.36, radial);
    float botFade = smoothstep(0.0, 0.22, vUv.y);
    float topFade = smoothstep(1.0, 0.78, vUv.y);
    float cavityMask = gaussMask * botFade * topFade;
    if (cavityMask < 0.01) discard;

    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 0.95 + seed + t * 0.05, vUv.y * 0.95 - t * 0.09));
    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 1.65 - seed - t * 0.07, vUv.y * 1.65 - t * 0.14));

    float gas1 = smoothstep(0.16, 0.86, n1.r * 0.62 + n2.b * 0.38);
    float gas2 = smoothstep(0.22, 0.88, n2.r * 0.55 + n1.b * 0.45);
    float heartDist = length(vec2(centered.x * 1.25, (centered.y + 0.08) * 1.28));
    float sapphireHeart = exp(-heartDist * heartDist * 2.6) * (0.72 + 0.28 * gas2);

    vec3 midnightIndigo = uColorVoid * 0.48 + uColorCobalt * 0.30;
    vec3 royalSapphire = mix(uColorCobalt * 1.08, uColorVoid * 0.90 + uColorCobalt * 0.56, smoothstep(0.24, 0.84, radial));
    vec3 cyanNebula = mix(uColorCobalt * 1.36, uColorEmerald * 0.68 + uColorCobalt * 0.78, 0.42);

    vec3 col = mix(midnightIndigo, royalSapphire, gas1 * 0.88);
    col = mix(col, cyanNebula * 1.22, sapphireHeart * 0.82);
    col = adjustSat(col, uSaturation) * (0.96 + uZenithPulse * 0.26) * uIntensity;

    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndv = abs(dot(normalize(vWorldNormal), viewDir));
    float alive = computeAlive(uExitProgress * 1.04, vUv.y, n1.a * 0.74 + (1.0 - radial) * 0.26, 0.22);

    float alpha = cavityMask * (0.48 + 0.38 * gas1 + 0.24 * sapphireHeart) * smoothstep(0.08, 0.42, ndv) * alive * vIgnition * uMasterEnv * 0.74;
    if (alpha < 0.008) discard;
    gl_FragColor = vec4(col, satf(alpha));
  } else {
    // SLOTS 1 & 3 — Layers 7 & 9: Primary 3D Fire Crown & Central Inferno Spire
    float seed = vMetaA.x;
    float palMode = vMetaA.y;
    float accentBias = vMetaA.z;
    float flowSpeed = vMetaB.y;

    if (vUv.y <= 0.02) discard;
    float t = uTime * (0.62 + 0.38 * uTurbulence) * flowSpeed;

    vec2 uvFlow = vec2(vUv.x * 1.15 + seed * 3.7, vUv.y * 0.96 - t * 0.68);
    vec4 warpSample = texture2D(uNoiseTex, uvFlow * 0.72 + vec2(0.19, -t * 0.24));
    vec2 warpedUv = uvFlow + (warpSample.rg - 0.5) * 0.62 * (0.24 + 0.76 * vUv.y) * uTurbulence;

    vec4 n1 = texture2D(uNoiseTex, warpedUv);

    float billowWave = sin(vUv.y * 5.2 - t * 2.4 + seed * 11.0) * 0.42 + (n1.r - 0.5) * 0.84;
    float curledX = (vUv.x * 2.0 - 1.0) + billowWave * pow(vUv.y, 0.65);
    float xCenter = abs(curledX);

    float scrollLobe = 0.5 + 0.5 * sin(curledX * 2.35 + n1.g * 3.8 - t * 1.9 + seed * 9.0);
    float upperTaper = 1.0 - smoothstep(0.50, 0.98, vUv.y) * 0.72;
    float lateralEdge = (0.18 + n1.r * 0.48 + scrollLobe * 0.24) * upperTaper;
    float lateralMask = 1.0 - smoothstep(lateralEdge, 0.92, xCenter + (1.0 - n1.r) * 0.20);
    float tipThreshold = 0.34 + n1.r * 0.34 + scrollLobe * 0.28;
    float tipMask = 1.0 - smoothstep(tipThreshold, 0.98, vUv.y);
    float rootMask = smoothstep(0.02, 0.17, vUv.y);
    float preCutout = lateralMask * tipMask * rootMask;
    if (preCutout < 0.16) discard;

    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 1.85 - seed * 2.1, vUv.y * 1.50 - t * 1.06) + (n1.rg - 0.5) * 0.30);

    float holeZone = smoothstep(0.18, 0.36, vUv.y) * (1.0 - smoothstep(0.74, 0.94, vUv.y));
    float scrollCutout = smoothstep(0.24, 0.44, n1.r * 0.52 + n2.g * 0.48 + (1.0 - vUv.y) * 0.18);
    float cutout = mix(1.0, scrollCutout, holeZone * 0.90);

    float rawShape = preCutout * cutout;
    float brushStroke = smoothstep(0.16, 0.26, rawShape) * smoothstep(0.01, 0.13, vUv.y);
    if (brushStroke < 0.015) discard;

    float alive = 1.0;
    float erodeRim = 0.0;
    if (uExitProgress > 0.001) {
      vec4 dissNoise = texture2D(uNoiseTex, vec2(vUv.x * 0.60 + seed * 2.3 + (warpSample.r - 0.5) * 0.34, vUv.y * 0.72 - t * 0.32));
      float dissolveField = dissNoise.a * 0.76 + n1.r * 0.24;
      alive = computeAlive(uExitProgress, vUv.y, dissolveField, 0.34);
      if (alive < 0.015) discard;
      float erodeWave = uExitProgress * 1.32 - vUv.y * 0.34;
      erodeRim = smoothstep(0.04, 0.16, uExitProgress) * (1.0 - smoothstep(0.0, 0.18, abs(dissolveField - erodeWave)));
    }

    float marble = satf(n1.b * 0.64 + n2.b * 0.36 + (vUv.x - 0.5) * 0.22);
    float ridge = satf(n1.g * 0.60 + n2.g * 0.40);
    vec3 col = sampleSupernovaFlame(vUv.y, palMode, accentBias, marble, ridge);

    float edgeInk = smoothstep(0.18, 0.26, rawShape) * (1.0 - smoothstep(0.28, 0.44, rawShape)) * smoothstep(0.18, 0.55, vUv.y);
    col = mix(col, uColorVoid * 0.65 + col * 0.35, edgeInk * 0.42);

    float brightVein = smoothstep(0.66, 0.88, n2.g * (1.0 - xCenter * 0.38));
    vec3 veinTint = palMode < 0.5
      ? mix(uColorWarm * 1.24, uColorCore * 1.20, 0.50)
      : (palMode < 1.5 ? mix(uColorMagenta * 1.26, uColorCore * 1.12, 0.34) : mix(uColorEmerald * 1.05, uColorCore * 1.15, 0.52));
    col = mix(col, veinTint * 1.16, brightVein * 0.46);

    if (uExitProgress > 0.001) {
      vec3 wingEmber = palMode < 0.5
        ? mix(uColorWarm * 1.44, uColorCore * 1.28, 0.42)
        : (palMode < 1.5 ? uColorMagenta * 1.44 : mix(uColorEmerald, uColorCore, 0.35) * 1.35);
      col = mix(col, max(col, wingEmber), erodeRim * 0.92);
      col = adjustSat(col, 1.0 + uExitProgress * 0.32) * (1.0 + uExitProgress * 0.22);
    }

    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndv = abs(dot(normalize(vWorldNormal), viewDir));
    float grazingLift = pow(1.0 - ndv, 2.0) * 0.22;
    col *= (0.98 + grazingLift + uZenithPulse * 0.22) * uIntensity;

    float angleFeather = smoothstep(0.03, 0.18, ndv);
    float alpha = brushStroke * alive * (0.86 + 0.14 * angleFeather) * vIgnition * uMasterEnv;
    alpha *= (0.98 - vUv.y * 0.05);
    if (alpha < 0.015) discard;
    gl_FragColor = vec4(col, satf(alpha));
  }
  #include <colorspace_fragment>
}
`;
	const FLAME_DETAIL_BATCH_B_FRAG = `
${GLSL_COMMON}
varying vec2 vUv;
varying vec4 vMetaA;
varying vec4 vMetaB;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vIgnition;
varying float vLayerSlot;

void main() {
  if (vLayerSlot < 0.5) {
    // SLOT 0 — Layer 11: Dark Amethyst Ink Folds
    float hemi = frontHemisphereMask(vWorldPos);
    if (hemi < 0.02) discard;

    float seed = vMetaA.x;
    float t = uTime * 0.52 * (0.6 + 0.4 * uTurbulence);
    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 1.15 + seed, vUv.y * 1.0 - t * 0.92));

    float curledX = (vUv.x * 2.0 - 1.0) + (n1.r - 0.5) * 0.66 * vUv.y;
    float lat = 1.0 - smoothstep(0.18 + n1.r * 0.42, 0.86, abs(curledX));
    float top = 1.0 - smoothstep(0.38 + n1.r * 0.46, 0.96, vUv.y);
    float root = smoothstep(0.0, 0.14, vUv.y);
    float baseEnv = lat * top * root;
    if (baseEnv < 0.18) discard;

    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 1.9 - seed, vUv.y * 1.6 - t * 1.22));
    float inkRibbon = smoothstep(0.28, 0.56, n1.g * 0.55 + n2.r * 0.45);

    float alive = computeAlive(satf(uExitProgress * 1.38), vUv.y, n1.a * 0.76 + n2.r * 0.24, 0.22);
    float mask = smoothstep(0.18, 0.30, baseEnv * inkRibbon) * alive;
    float alpha = mask * hemi * 0.78 * vIgnition * uMasterEnv;
    if (alpha < 0.015) discard;

    vec3 col = mix(uColorVoid * 0.28 + uColorCobalt * 0.10, uColorVoid * 0.85 + uColorMagenta * 0.18, n2.g * 0.50 + vUv.y * 0.24);
    gl_FragColor = vec4(col, satf(alpha));
  } else if (vLayerSlot < 1.5) {
    // SLOT 1 — Layer 12: Violet Hearth Chalice (360° Molten Tidal-Wave Collars + 12 Radial Plasma Fang-Lances)
    float seed = vMetaA.x;
    float palMode = vMetaA.y;
    float roleBias = vMetaA.z;
    float flowSpeed = vMetaB.y;
    float isLance = step(0.75, roleBias);
    float t = uTime * (0.82 + 0.34 * uTurbulence) * flowSpeed;

    if (isLance < 0.5) {
      float isOuterCollar = step(0.25, roleBias);
      vec2 uvFlow = vec2(vUv.x * 5.0 + seed * 3.1 + t * 0.22 * (1.0 - 2.0 * isOuterCollar), vUv.y * 1.35 - t * 1.35);
      vec4 warp = texture2D(uNoiseTex, uvFlow * 0.72 + vec2(0.19, -t * 0.42));
      vec2 wUv = uvFlow + (warp.rg - 0.5) * 0.40 * (0.20 + 0.80 * vUv.y) * uTurbulence;
      vec4 n1 = texture2D(uNoiseTex, wUv);
      vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 9.0 - seed * 2.4, vUv.y * 2.2 - t * 1.95));

      float crestPeak = 0.42 + n1.r * 0.34 + n2.g * 0.22;
      float tipCarve = 1.0 - smoothstep(crestPeak, 0.96, vUv.y);
      float cutout = mix(1.0, smoothstep(0.18, 0.46, n1.r * 0.56 + n2.g * 0.44 + (1.0 - vUv.y) * 0.24), smoothstep(0.28, 0.72, vUv.y) * 0.88);
      float rawWave = tipCarve * cutout;
      float brush = smoothstep(0.16, 0.32, rawWave);
      float rootFeather = smoothstep(0.02, 0.26, vUv.y);
      float alive = computeAlive(satf(uExitProgress * 1.12), vUv.y, n1.a * 0.72 + n2.r * 0.28, 0.24);
      float alpha = brush * rootFeather * alive * vIgnition * uMasterEnv * mix(0.92, 0.84, isOuterCollar);
      if (alpha < 0.015) discard;

      float marble = satf(n1.b * 0.62 + n2.b * 0.38);
      float ridge = satf(n1.g * 0.56 + n2.g * 0.44);
      vec3 col = sampleSupernovaFlame(vUv.y * 0.92, palMode, mix(0.22, 0.68, isOuterCollar), marble, ridge);

      float throatGlow = 1.0 - smoothstep(0.0, 0.36, vUv.y);
      col = mix(col, mix(uColorWarm * 1.28, uColorCore * 1.24, throatGlow * 0.65), throatGlow * 0.82);

      float surfFroth = smoothstep(0.54, 0.88, ridge * smoothstep(0.28, 0.84, vUv.y));
      vec3 frothCol = isOuterCollar > 0.5
        ? mix(uColorMagenta * 1.26, uColorCore * 1.22, 0.42)
        : mix(uColorWarm * 1.30, uColorCore * 1.26, 0.52);
      col = mix(col, frothCol, surfFroth * 0.56);

      float troughShadow = (1.0 - smoothstep(0.18, 0.46, ridge)) * smoothstep(0.22, 0.80, vUv.y);
      col = mix(col, uColorVoid * 0.48 + uColorCobalt * 0.22, troughShadow * 0.58);

      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      float ndv = abs(dot(normalize(vWorldNormal), viewDir));
      col = adjustSat(col, uSaturation) * (1.02 + pow(1.0 - ndv, 2.0) * 0.26 + uZenithPulse * 0.30) * uIntensity;
      gl_FragColor = vec4(col, satf(alpha));
    } else {
      if (vUv.y <= 0.05) discard;
      vec2 uvFlow = vec2(vUv.x * 1.25 + seed * 4.3, vUv.y * 1.35 - t * 1.38);
      vec4 warp = texture2D(uNoiseTex, uvFlow * 0.78 + vec2(0.17, -t * 0.38));
      vec2 wUv = uvFlow + (warp.rg - 0.5) * 0.38 * (0.20 + 0.80 * vUv.y) * uTurbulence;
      vec4 n1 = texture2D(uNoiseTex, wUv);

      float whipX = (vUv.x * 2.0 - 1.0) + sin(vUv.y * 5.8 - t * 3.8 + seed * 10.0) * 0.26 * vUv.y + (n1.r - 0.5) * 0.44 * vUv.y;
      float upperTaper = 1.0 - smoothstep(0.28, 0.96, vUv.y) * 0.82;
      float lat = 1.0 - smoothstep((0.16 + n1.g * 0.38) * upperTaper, 0.88, abs(whipX));
      float tip = 1.0 - smoothstep(0.42 + n1.r * 0.42, 0.98, vUv.y);
      if (lat * tip < 0.16) discard;
      vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 2.2 - seed * 2.7, vUv.y * 2.4 - t * 1.92));
      float velocityStreak = smoothstep(0.26, 0.76, n2.g * 0.62 + n1.g * 0.38);
      float cutout = mix(1.0, smoothstep(0.20, 0.48, n1.r * 0.58 + n2.g * 0.42 + (1.0 - vUv.y) * 0.24), smoothstep(0.28, 0.70, vUv.y) * 0.82);

      float brush = smoothstep(0.16, 0.30, lat * tip * cutout);
      float rootFade = smoothstep(0.05, 0.30, vUv.y);
      float alive = computeAlive(satf(uExitProgress * 1.15), vUv.y, n1.a * 0.74 + n2.r * 0.26, 0.26);
      float alpha = brush * rootFade * alive * vIgnition * uMasterEnv * 0.90;
      if (alpha < 0.015) discard;

      float marble = satf(n1.b * 0.62 + n2.b * 0.38);
      float ridge = satf(n1.g * 0.58 + n2.g * 0.42);
      vec3 col = sampleSupernovaFlame(vUv.y * 0.90, palMode, 0.45, marble, ridge);

      float rootFurnace = (1.0 - smoothstep(0.0, 0.38, vUv.y)) * (0.68 + 0.32 * velocityStreak);
      col = mix(col, mix(uColorWarm * 1.28, uColorCore * 1.24, smoothstep(0.28, 0.90, rootFurnace)), rootFurnace * 0.86);

      float hotVein = smoothstep(0.58, 0.88, velocityStreak * (1.0 - abs(whipX) * 0.50));
      col = mix(col, max(col * 1.26, uColorCore * 1.18), hotVein * 0.52);

      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      float ndv = abs(dot(normalize(vWorldNormal), viewDir));
      col = adjustSat(col, uSaturation) * (1.04 + pow(1.0 - ndv, 2.0) * 0.24 + uZenithPulse * 0.30) * uIntensity;
      gl_FragColor = vec4(col, satf(alpha));
    }
  } else if (vLayerSlot < 2.5) {
    // SLOT 2 — Layer 13: Whipping Calligraphic Tendrils
    float seed = vMetaA.x;
    float palMode = vMetaA.y;
    float accentBias = vMetaA.z;
    float flowSpeed = vMetaB.y;

    float t = uTime * (0.68 + 0.32 * uTurbulence) * flowSpeed;
    float root = smoothstep(0.0, 0.08, vUv.y);
    if (root < 0.015 || vUv.y >= 0.98) discard;
    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 0.95 + seed * 5.0, vUv.y * 1.25 - t * 1.08));

    float xDist = abs((vUv.x * 2.0 - 1.0) + sin(vUv.y * 6.5 - t * 3.0 + seed * 13.0) * 0.32 * vUv.y + (n1.r - 0.5) * 0.34);
    float lat = 1.0 - smoothstep(0.22 + n1.r * 0.44, 0.92, xDist);
    float tip = 1.0 - smoothstep(0.46 + n1.r * 0.44, 0.98, vUv.y);

    float shapeMask = smoothstep(0.18, 0.30, lat * root * tip * (0.68 + 0.48 * n1.r));
    if (shapeMask < 0.015) discard;

    float alive = 1.0;
    if (uExitProgress > 0.001) {
      vec4 dissN = texture2D(uNoiseTex, vec2(vUv.x * 0.58 + seed * 3.1, vUv.y * 0.65 - t * 0.28));
      alive = computeAlive(uExitProgress * 1.05, vUv.y, dissN.a * 0.78 + n1.r * 0.22, 0.34);
    }
    float alpha = shapeMask * alive * vIgnition * uMasterEnv;
    if (alpha < 0.015) discard;

    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 1.7 - seed * 3.0, vUv.y * 1.9 - t * 1.54));

    float pulse = 0.80 + 0.28 * sin(vUv.y * 6.4 - t * 3.8 + seed * 12.0);
    vec3 col = sampleSupernovaFlame(vUv.y * 0.92 + 0.04, palMode, accentBias, satf(n1.b * 0.65 + n2.b * 0.35), n1.g);
    float spine = (1.0 - smoothstep(0.0, 0.36, xDist)) * (0.58 + 0.42 * n2.g);
    col = mix(col, col * 1.22 + uColorCore * 0.14, spine * (1.0 - vUv.y * 0.52));
    if (uExitProgress > 0.001) {
      col = adjustSat(col, 1.0 + uExitProgress * 0.32);
    }
    col *= pulse * (1.04 + uZenithPulse * 0.24 + uExitProgress * 0.24) * uIntensity;
    gl_FragColor = vec4(col, satf(alpha * 0.92));
  } else if (vLayerSlot < 3.5) {
    // SLOT 3 — Layer 14: Helical Dragon Ribbons
    float seed = vMetaA.x;
    float palMode = vMetaA.y;
    float accentBias = vMetaA.z;
    float flowSpeed = vMetaB.y;

    float t = uTime * (0.78 + 0.22 * uTurbulence) * flowSpeed;
    float root = smoothstep(0.0, 0.16, vUv.y);
    if (root < 0.015 || vUv.y >= 0.96) discard;
    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 1.2 + seed * 4.0, vUv.y * 2.4 - t * 1.42));

    float xDist = abs((vUv.x * 2.0 - 1.0) + (n1.r - 0.5) * 0.36);
    float lat = 1.0 - smoothstep(0.18 + n1.g * 0.42, 0.92, xDist);
    float shape = smoothstep(0.18, 0.34, lat * (0.64 + 0.56 * n1.r));
    if (shape * root < 0.015) discard;

    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 2.4 - seed * 2.0, vUv.y * 3.8 - t * 2.12));
    float tip = 1.0 - smoothstep(0.50 + n2.g * 0.26, 0.96, vUv.y);

    float alive = computeAlive(uExitProgress * 1.08, vUv.y, n1.a * 0.78 + n2.r * 0.22, 0.32);
    float alpha = shape * root * tip * alive * vIgnition * uMasterEnv * 0.78;
    if (alpha < 0.012) discard;

    float surgeWave = 0.68 + 0.44 * pow(0.5 + 0.5 * sin(vUv.y * 10.0 - t * 5.0 + seed * 18.0), 1.6);
    vec3 col = sampleSupernovaFlame(vUv.y * 0.92 + 0.04, palMode, accentBias, satf(n1.b * 0.65 + n2.b * 0.35), n1.g);
    float spine = exp(-xDist * xDist * 9.0) * (0.58 + 0.42 * n2.g);
    col = mix(col, col * 1.22 + uColorCore * 0.18, spine * (1.0 - vUv.y * 0.42));
    if (uExitProgress > 0.001) {
      col = adjustSat(col, 1.0 + uExitProgress * 0.32) * (1.0 + uExitProgress * 0.22 / (1.02 + uZenithPulse * 0.26));
    }
    col *= surgeWave * (1.02 + uZenithPulse * 0.26) * uIntensity;
    gl_FragColor = vec4(col, satf(alpha));
  } else {
    // SLOT 4 — Layer 15: Orbital Prism Comet Brushstroke Swirls
    float endFade = smoothstep(0.04, 0.30, vUv.x) * (1.0 - smoothstep(0.76, 0.98, vUv.x));
    if (endFade < 0.02) discard;
    float seed = vMetaA.x;
    float dir = vMetaA.y;
    float t = uTime * 0.85 * dir;

    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 2.8 + t * 0.42 + seed, vUv.y * 1.5 - t * 0.20));
    vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 6.5 - t * 0.55 + seed * 3.0, vUv.y * 3.2));

    float waveV = (vUv.y * 2.0 - 1.0) + (n1.r - 0.5) * 0.50;
    float vC = abs(waveV);
    float brushBody = 1.0 - smoothstep(0.18 + n1.g * 0.36, 0.88, vC);
    float brushStreak = smoothstep(0.28, 0.66, n1.g * 0.62 + n2.r * 0.38) * brushBody;

    float starSpeck = pow(satf(n2.g * n1.b), 2.8) * 2.6 * (1.0 - smoothstep(0.0, 0.86, vC));
    float coreSpine = exp(-vC * vC * 7.5) * 0.68 * smoothstep(0.10, 0.34, vUv.x) * (1.0 - smoothstep(0.84, 0.98, vUv.x));
    float cometHead = exp(-pow((vUv.x - 0.80) * 5.2, 2.0)) * exp(-vC * vC * 4.5);

    float rawShape = satf(brushStreak * 0.76 + coreSpine * 0.78 + cometHead * 0.92 + starSpeck * 0.55);
    float cleanStroke = smoothstep(0.12, 0.32, rawShape);
    float alive = computeAlive(uExitProgress * 1.12, vUv.y, n1.a * 0.75 + 0.25 * (1.0 - vC), 0.18);
    float alpha = cleanStroke * endFade * alive * vIgnition * uMasterEnv * 0.82;
    if (alpha < 0.02) discard;

    float gradU = clamp(vUv.x, 0.0, 1.0);
    vec3 strokeCol = mix(uColorCobalt * 1.28, uColorEmerald * 1.04, smoothstep(0.0, 0.36, gradU));
    strokeCol = mix(strokeCol, uColorMagenta * 1.24, smoothstep(0.26, 0.62, gradU));
    strokeCol = mix(strokeCol, uColorWarm * 1.22, smoothstep(0.54, 0.84, gradU));
    strokeCol = mix(strokeCol, uColorCore * 1.24, smoothstep(0.76, 1.0, gradU));
    vec3 cobaltRim = uColorCobalt * 0.92 + uColorVoid * 0.55;
    vec3 col = mix(cobaltRim, strokeCol, smoothstep(0.14, 0.58, brushStreak + coreSpine + cometHead));
    col = mix(col, uColorCore * 1.32, satf(cometHead * 0.72 + starSpeck * 0.65));
    col = adjustSat(col, uSaturation) * (1.04 + uZenithPulse * 0.32) * uIntensity;
    gl_FragColor = vec4(col, satf(alpha));
  }
  #include <colorspace_fragment>
}
`;
	const VORTEX_CORE_FRAG = `
${GLSL_COMMON}
varying vec2 vUv;
varying vec4 vMetaA;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vIgnition;

void main() {
  if (vUv.y <= 0.004 || vUv.y >= 0.96) discard;
  float seed = vMetaA.x;
  float layerBias = vMetaA.z;
  float t = uTime * (0.76 + 0.24 * uTurbulence);
  vec2 swirlUv = vec2(vUv.x * 2.4 + vUv.y * 1.25 + seed, vUv.y * 1.65 - t * 1.75);
  vec4 n1 = texture2D(uNoiseTex, swirlUv);
  vec4 n2 = texture2D(uNoiseTex, vec2(vUv.x * 3.6 - vUv.y * 0.7 - seed, vUv.y * 2.2 - t * 2.25));

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float ndv = abs(dot(normalize(vWorldNormal), viewDir));

  float vertical = smoothstep(0.0, 0.10, vUv.y) * (1.0 - smoothstep(0.38 + n1.g * 0.50, 0.96, vUv.y));
  float ribCarve = smoothstep(0.28, 0.74, n1.r * 0.52 + n2.g * 0.48);
  float alive = computeAlive(uExitProgress * 1.12, vUv.y, n1.a * 0.72 + n2.r * 0.28, 0.26);

  float alpha = vertical * ribCarve * pow(ndv, 0.58) * alive * vIgnition * uMasterEnv;
  alpha *= mix(0.48, 0.30, layerBias);
  if (alpha < 0.008) discard;

  float hotRib = smoothstep(0.50, 0.94, ndv * 0.40 + (1.0 - vUv.y) * 0.46 + n2.g * 0.28 - layerBias * 0.26);
  vec3 fieryMid = mix(uColorWarm * 1.16, uColorMagenta * 1.02, smoothstep(0.18, 0.78, vUv.y + layerBias * 0.25));
  fieryMid = mix(fieryMid, uColorCobalt * 1.18, smoothstep(0.68, 0.96, vUv.y) * 0.65);
  vec3 col = mix(fieryMid, mix(uColorWarm, uColorCore, 0.68) * 0.90, hotRib);
  col = adjustSat(col, uSaturation) * (0.76 + uZenithPulse * 0.20) * uIntensity;

  gl_FragColor = vec4(col, satf(alpha));
  #include <colorspace_fragment>
}
`;
	const PLASMA_ARC_FRAG = `
${GLSL_COMMON}
varying vec2 vUv;
varying vec4 vMetaA;
varying float vIgnition;

void main() {
  float seed = vMetaA.x;
  float palMode = vMetaA.y;

  float endExit = 1.0 - smoothstep(0.02, 0.34, uExitProgress);
  if (endExit < 0.01) discard;

  float cycle = fract(uTime * (0.85 + seed * 0.55) + seed * 9.7);
  float rawBurst = smoothstep(0.0, 0.06, cycle) * (1.0 - smoothstep(0.20, 0.36, cycle));
  float activeEnv = smoothstep(0.16, 0.36, rawBurst) * (1.0 + uZenithPulse * 0.32);
  if (activeEnv < 0.04) discard;

  float snap = floor(uTime * 18.0 + seed * 30.0) * 0.17;
  vec4 n1 = texture2D(uNoiseTex, vec2(vUv.y * 2.2 + seed * 5.0 + snap, vUv.y * 1.4 - uTime * 2.4));
  vec4 n2 = texture2D(uNoiseTex, vec2(vUv.y * 5.5 - seed * 3.0 - snap * 1.3, vUv.y * 3.2 - uTime * 4.2));
  float jagOffset = ((n1.r - 0.5) * 0.62 + (n2.g - 0.5) * 0.36) * sin(vUv.y * 3.14159);
  float dist = abs((vUv.x * 2.0 - 1.0) - jagOffset);

  float forkOffset = ((n2.b - 0.5) * 0.78) * sin(vUv.y * 3.14159);
  float forkDist = abs((vUv.x * 2.0 - 1.0) - forkOffset);
  float coreBolt = exp(-dist * dist * 38.0);
  float forkBolt = exp(-forkDist * forkDist * 64.0) * 0.48 * smoothstep(0.48, 0.86, n1.g);
  float outerAura = exp(-dist * dist * 9.5) * 0.54;

  float endFade = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.76, 1.0, vUv.y));

  vec3 arcTint = palMode < 0.5
    ? mix(uColorWarm, uColorCore, 0.42)
    : (palMode < 1.5 ? uColorMagenta * 1.24 : mix(uColorEmerald * 1.05, uColorCobalt * 1.32, 0.52));
  vec3 col = mix(arcTint, vec3(1.0, 0.99, 0.95), satf(coreBolt + forkBolt) * 0.78);
  col = adjustSat(col, uSaturation) * (1.26 + uZenithPulse * 0.30) * uIntensity;

  float alpha = satf(coreBolt + forkBolt + outerAura) * endFade * activeEnv * endExit * vIgnition * uMasterEnv * 0.84;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;
	const HERO_STAR_VERT = `
${GLSL_COMMON}
varying vec2 vUv;
varying float vBurstAlpha;
void main() {
  vUv = uv;
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  // Continuous rhythmic upward cross-star eruption every 0.95s (zero lingering in place!)
  float hCycle = 0.95;
  float hRaw = uTime + 0.12 * hCycle;
  float hIdx = floor(hRaw / hCycle);
  float hAge = fract(hRaw / hCycle);
  float hBirth = hIdx * hCycle - 0.12 * hCycle;
  float hEndScale = uEndDur / 1.82;
  float hEmitted = step(0.02, hBirth) * (1.0 - smoothstep(uEndStart - 0.13 * hEndScale, uEndStart + 0.57 * hEndScale, hBirth));

  float hEase = 1.0 - pow(1.0 - hAge, 2.25);
  float hRiseY = mix(-1.85, 2.45, hEase);
  float tilt = -0.24 + sin(hIdx * 2.7 + uTime * 1.15) * 0.16;
  float c = cos(tilt), s = sin(tilt);
  vec2 lp = position.xy;
  vec2 rot = vec2(lp.x * c - lp.y * s, lp.x * s + lp.y * c);

  float popScale = smoothstep(0.0, 0.08, hAge) * mix(1.16, 0.34, pow(hAge, 0.85));
  float sc = popScale * (1.0 + uZenithPulse * 0.34);
  // Immediately fades smoothly right after birth pop — NEVER holds flat!
  vBurstAlpha = hEmitted * smoothstep(0.0, 0.07, hAge) * pow(1.0 - smoothstep(0.07, 1.0, hAge), 1.45) * uMasterEnv;
  if (vBurstAlpha < 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 originW = modelMatrix * vec4(0.0, hRiseY, 0.0, 1.0);
  float ms = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
  vec3 wp = originW.xyz + (camRight * rot.x + camUp * rot.y) * sc * ms;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
	const HERO_STAR_FRAG = `
${GLSL_COMMON}
varying vec2 vUv;
varying float vBurstAlpha;
void main() {
  if (vBurstAlpha < 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float ax = abs(p.x);
  float ay = abs(p.y);

  // Pure razor-sharp 4-Point Cross Star (十字四芒星) with gleaming concave diamond core!
  float vWidth = mix(46.0, 158.0, smoothstep(0.0, 0.96, ay));
  float hWidth = mix(48.0, 146.0, smoothstep(0.0, 0.88, ax));
  float vSpike = exp(-ax * vWidth) * pow(max(0.0, 1.0 - ay), 1.06);
  float hSpike = exp(-ay * hWidth) * pow(max(0.0, 1.0 - ax / 0.88), 1.16) * step(ax, 0.88);

  float diamondCore = exp(-pow(ax * 1.25 + ay * 1.02, 1.25) * 32.0);
  float prismRing = exp(-pow((r - 0.12 - uZenithPulse * 0.04) * 34.0, 2.0)) * (0.24 + uZenithPulse * 0.22);
  float softHalo = exp(-r * r * 18.0) * 0.22;

  float cyanEdge = exp(-abs(p.x - 0.010) * 40.0) * pow(max(0.0, 1.0 - ay), 1.28) * 0.50;
  float pinkEdge = exp(-abs(p.x + 0.010) * 40.0) * pow(max(0.0, 1.0 - ay), 1.28) * 0.48;
  float goldEdge = exp(-abs(p.y - 0.009) * 42.0) * pow(max(0.0, 1.0 - ax / 0.86), 1.32) * step(ax, 0.86) * 0.46;

  float whiteEnergy = vSpike * 1.56 + hSpike * 1.40 + diamondCore * 1.56;
  vec3 col = mix(uColorCore, vec3(1.0), 0.88) * whiteEnergy;
  col += mix(uColorEmerald, uColorCobalt, 0.42) * (cyanEdge + prismRing * 0.75);
  col += uColorMagenta * (pinkEdge + prismRing * 0.70);
  col += uColorWarm * (goldEdge + prismRing * 0.60);
  col += mix(uColorCobalt * 0.78 + vec3(0.38, 0.54, 1.0), uColorCore * 0.82, 0.45) * softHalo;

  float twinkle = 0.94 + 0.10 * sin(uTime * 7.2) + uZenithPulse * 0.34;
  col *= vBurstAlpha * twinkle * uStarIntensity * uIntensity;

  float alpha = satf(whiteEnergy * 0.92 + softHalo * 0.85 + prismRing * 0.65) * vBurstAlpha * smoothstep(1.0, 0.82, r);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;
	const INSTANCED_VFX_VERT = `
${GLSL_COMMON}
uniform float uDensity;
uniform vec4 uInstVis;

attribute vec4 aSeedA;
attribute vec4 aSeedB;
attribute vec3 aInstMeta;

varying vec2 vUv;
varying float vAlpha;
varying float vColorTag;
varying float vTwinkle;
varying float vAge;
varying float vSeed;
varying float vAngleSector;
varying float vMode;

void main() {
  float mode = aInstMeta.x;
  float layerVis = (mode > 1.5 && mode < 4.5)
    ? (mode < 2.5 ? uInstVis.x : (mode < 3.5 ? uInstVis.y : uInstVis.z))
    : uInstVis.x;
  float instLimit = max(1.0, floor(aInstMeta.z * uDensity + 0.5));
  if (layerVis < 0.5 || aInstMeta.y >= instLimit || uMasterEnv < 0.004) {
    vAlpha = 0.0;
    vMode = mode;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vUv = uv;
  vMode = mode;
  vColorTag = aSeedB.w;
  vSeed = aSeedA.x;
  vAngleSector = aSeedA.x * 6.28318;

  float sizeBase = aSeedB.x;
  float spd = aSeedB.y;
  float phase = aSeedB.z;

  float cycleLen = mix(2.1, 3.6, aSeedA.w) / max(0.35, spd);
  // Snappy continuous spray cycles for ALL star & glint modes (0, 1, 2, 6 -> erupt fast, fade smoothly, ZERO lingering!)
  if (mode < 0.5) {
    cycleLen = mix(0.68, 1.22, aSeedA.w);
  } else if (mode < 1.5) {
    cycleLen = mix(0.88, 1.52, aSeedA.w);
  } else if (mode < 2.5) {
    cycleLen = mix(0.95, 1.78, aSeedA.w);
  } else if (mode > 5.5) {
    cycleLen = mix(1.05, 1.80, aSeedA.w);
  }

  float rawTime = uTime + phase * cycleLen;
  float cycleIdx = floor(rawTime / cycleLen);
  float age = fract(rawTime / cycleLen);
  float birthT = cycleIdx * cycleLen - phase * cycleLen;
  vAge = age;

  float endScale = uEndDur / 1.82;
  float smokeOnset = min(0.85, uEndStart * 0.35);
  float startWin = (mode > 4.5 && mode < 5.5)
    ? smoothstep(smokeOnset + aSeedA.w * 0.40, smokeOnset + 0.65 + aSeedA.w * 0.40, uTime)
    : ((mode > 2.5 && mode < 4.5)
      ? smoothstep(0.05 + aSeedA.w * 0.15, 0.30 + aSeedA.w * 0.18, uTime)
      : step(0.03, birthT));

  float endWin = (mode < 2.5 || mode > 5.5)
    ? (1.0 - smoothstep(uEndStart - 0.13 * endScale, uEndStart + 0.57 * endScale, birthT))
    : (1.0 - smoothstep(uEndStart + (-0.08 + aSeedA.z * 0.70) * endScale, uEndStart + (1.30 + aSeedA.w * 0.38) * endScale, uTime));

  if (startWin * endWin * uMasterEnv < 0.008) {
    vAlpha = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Per-cycle deterministic 360° hash so every newly emitted star sprays out along a fresh organic trajectory!
  float cHash1 = fract(sin(cycleIdx * 127.1 + aSeedA.x * 311.7 + phase * 74.7) * 43758.5453);
  float cHash2 = fract(sin(cycleIdx * 269.5 + aSeedA.y * 183.3 + phase * 113.1) * 28461.9123);

  float lifeFade = smoothstep(0.0, 0.14, age) * (1.0 - smoothstep(0.70, 1.0, age));
  float scaleEnv = 1.0;

  vec3 pos = vec3(0.0);
  vec3 vel = vec3(0.0, 1.0, 0.0);
  float rotAngle = phase * 6.28318;
  float stretch = 1.0;
  float twinkle = 1.0;

  if (mode < 0.5) {
    // MODE 0: 60 Continuously Spraying Jewel 4-Point Micro-Cross Flares (erupt outward & fade immediately!)
    float easeOut = 1.0 - pow(1.0 - age, 2.15);
    float th = aSeedA.x * 6.28318 + cHash1 * 6.28318 + easeOut * (0.45 + cHash2 * 0.55);
    float launchR = 0.35 + aSeedA.z * 0.95;
    float reachR = (2.45 + aSeedA.z * 2.35 + cHash2 * 0.55) * uWingSpread * (1.0 + uZenithPulse * 0.18);
    float r = mix(launchR, reachR, easeOut);
    float launchH = 0.45 + aSeedA.y * 2.20;
    float h = launchH + easeOut * (3.25 + aSeedA.w * 2.65) - 0.42 * age * age;
    pos = vec3(cos(th) * r, h, sin(th) * r);
    lifeFade = smoothstep(0.0, 0.07, age) * pow(1.0 - smoothstep(0.07, 1.0, age), 1.60);
    scaleEnv = smoothstep(0.0, 0.08, age) * mix(1.18, 0.22, pow(age, 0.85));
    twinkle = 0.86 + 0.18 * sin(uTime * 11.0 + phase * 31.0);
    rotAngle = -0.20 + (cHash1 - 0.5) * 0.45;
  } else if (mode < 1.5) {
    // MODE 1: 64 Continuously Erupting Radiant Canary-Gold 4-Point Cross Stars (十字四芒星 ✦)
    float easeOut = 1.0 - pow(1.0 - age, 2.20);
    float th = aSeedA.x + cHash1 * 6.28318 + easeOut * (0.35 + (cHash2 - 0.5) * 0.65);
    float launchR = 0.22 + (aSeedA.z - 1.90) * 0.28;
    float targetR = (2.35 + (aSeedA.z - 1.50) * 0.95 + cHash2 * 0.75) * uWingSpread * (1.0 + uZenithPulse * 0.18);
    float r = mix(max(0.20, launchR), targetR, easeOut);
    float launchH = 0.35 + (aSeedA.y - 0.85) * 0.34;
    float riseH = 3.55 + (aSeedA.y - 0.85) * 0.58 + cHash1 * 1.15;
    float h = launchH + easeOut * riseH - 0.35 * age * age;
    pos = vec3(cos(th) * r, h, sin(th) * r);
    rotAngle = (cHash1 - 0.5) * 0.38 + sin(uTime * 2.2 + phase * 14.0) * 0.12;
    twinkle = 0.92 + 0.12 * sin(uTime * 7.0 + phase * 19.0);
    lifeFade = smoothstep(0.0, 0.08, age) * pow(1.0 - smoothstep(0.08, 1.0, age), 1.55);
    scaleEnv = smoothstep(0.0, 0.09, age) * mix(1.20, 0.26, pow(age, 0.85));
  } else if (mode < 2.5) {
    // MODE 2: 440 Continuously Spraying Galactic Stardust Sparks
    float easeOut = 1.0 - pow(1.0 - age, 2.05);
    float th = aSeedA.y * 6.28318 + cHash1 * 6.28318 + easeOut * (0.55 + aSeedA.z * 0.55) * (aSeedA.w > 0.5 ? 1.0 : -1.0);
    float launchR = 0.15 + aSeedA.x * 1.15;
    float maxR = (2.05 + aSeedA.w * 3.15) * uWingSpread * (1.0 + uZenithPulse * 0.16);
    float r = mix(launchR, maxR, easeOut);
    float launchH = 0.30 + aSeedA.z * 2.40;
    float h = launchH + easeOut * (3.65 + aSeedA.x * 2.85) - 0.30 * age * age;
    pos = vec3(cos(th) * r, h, sin(th) * r);
    lifeFade = smoothstep(0.0, 0.08, age) * pow(1.0 - smoothstep(0.08, 1.0, age), 1.48);
    scaleEnv = smoothstep(0.0, 0.08, age) * mix(1.15, 0.25, age);
    twinkle = 0.72 + 0.32 * sin(uTime * (6.0 + aSeedA.y * 5.0) + phase * 41.0);
  } else if (mode < 3.5) {
    float th = aSeedA.x * 6.28318;
    float launchH = 0.65 + aSeedA.y * 4.10;
    float baseR = (1.65 + launchH * 0.42) * uWingSpread;
    float vr = (1.85 + aSeedA.z * 2.05) * uWingSpread * (1.0 + uZenithPulse * 0.22);
    float vy = 2.15 + aSeedA.w * 2.15;
    float vTan = (aSeedA.w - 0.5) * 1.55;
    float tAge = age * 1.05;
    float drag = 1.0 - 0.34 * tAge;
    float rNow = baseR + vr * tAge * drag;
    float thNow = th + (vTan * tAge) / max(1.0, rNow);
    pos = vec3(cos(thNow) * rNow, launchH + vy * tAge - 0.42 * tAge * tAge, sin(thNow) * rNow);
    vec3 radialDir = vec3(cos(thNow), 0.0, sin(thNow));
    vec3 tanDir = vec3(-sin(thNow), 0.0, cos(thNow));
    vel = normalize(radialDir * vr * (1.0 - 0.68 * tAge) + tanDir * vTan + vec3(0.0, vy - 0.84 * tAge, 0.0));
    stretch = mix(4.2, 1.7, age);
  } else if (mode < 4.5) {
    float dir = aSeedA.x < 0.5 ? 1.0 : -1.0;
    float h = 0.20 + age * (6.65 + aSeedA.y * 1.35);
    float spiralR = (0.72 + pow(age, 0.78) * (2.90 + aSeedA.z * 1.35)) * uWingSpread * (1.0 + uZenithPulse * 0.14);
    float angle = phase * 6.28318 + age * (5.8 + aSeedA.w * 3.6) * dir;
    pos = vec3(cos(angle) * spiralR, h, sin(angle) * spiralR);
    float dAng = (5.8 + aSeedA.w * 3.6) * dir;
    vel = normalize(vec3(-sin(angle) * spiralR * dAng, 6.2, cos(angle) * spiralR * dAng));
    stretch = 3.6 + aSeedA.z * 2.2;
  } else if (mode < 5.5) {
    float wingPick = floor(aSeedA.x * 4.0);
    float wingAz = wingPick < 0.5 ? 0.68 : (wingPick < 1.5 ? 2.40 : (wingPick < 2.5 ? 3.82 : 5.56));
    float th = wingAz + (fract(aSeedA.x * 4.0) - 0.5) * 0.72 + uTime * 0.16 + age * 0.42;
    float h = 3.45 + aSeedA.y * 2.25 + age * 1.15;
    float r = (2.55 + aSeedA.z * 1.25 + age * 0.42) * uWingSpread;
    pos = vec3(cos(th) * r, h, sin(th) * r);
    vel = normalize(vec3(-sin(th) * 0.85 + cos(th) * 0.55, 2.25, cos(th) * 0.85 + sin(th) * 0.55));
    stretch = 1.60 + aSeedA.w * 0.55;
    sizeBase *= (0.76 + 0.45 * age);
    lifeFade = smoothstep(0.0, 0.24, age) * (1.0 - smoothstep(0.56, 1.0, age));
    endWin = 1.0 - smoothstep(uEndStart + (-0.23 + aSeedA.z * 0.36) * endScale, uEndStart + 0.82 * endScale, uTime);
  } else {
    // MODE 6: Continuously Drifting Outward Starlight Bokeh Glints
    float easeOut = 1.0 - pow(1.0 - age, 1.9);
    float side = aSeedA.x < 0.5 ? -1.0 : 1.0;
    float ang = aSeedA.y * 6.28318 + cHash1 * 6.28318 + easeOut * 0.45 * side;
    float h = 0.85 + aSeedA.z * 3.20 + easeOut * 3.25;
    float r = mix(1.45, (3.45 + aSeedA.w * 2.10) * uWingSpread, easeOut);
    pos = vec3(cos(ang) * r, h, sin(ang) * r);
    lifeFade = smoothstep(0.0, 0.10, age) * pow(1.0 - smoothstep(0.10, 1.0, age), 1.50);
    scaleEnv = smoothstep(0.0, 0.10, age) * mix(1.12, 0.35, age);
    twinkle = 0.80 + 0.22 * sin(uTime * 3.8 + phase * 15.0);
  }

  vAlpha = startWin * endWin * lifeFade * uMasterEnv;
  if (vAlpha < 0.008) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vTwinkle = twinkle;

  pos.y += uExitProgress * uExitProgress * 0.36;

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 camFwd   = normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));

  float scaleNow = sizeBase * scaleEnv * (0.94 + uZenithPulse * 0.22);
  if (mode > 2.5 && mode < 5.5) {
    vec3 worldVel = normalize(mat3(modelMatrix) * vel);
    vec3 projVel = worldVel - camFwd * dot(worldVel, camFwd);
    vec3 upAxis = length(projVel) > 0.001 ? normalize(projVel) : camUp;
    vec3 rightAxis = normalize(cross(upAxis, camFwd));
    vec4 centerW = modelMatrix * vec4(pos, 1.0);
    float ms = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
    vec3 wp = centerW.xyz + (rightAxis * position.x * scaleNow + upAxis * position.y * scaleNow * stretch) * ms;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  } else {
    float c = cos(rotAngle), s = sin(rotAngle);
    vec2 rot = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
    vec4 centerW = modelMatrix * vec4(pos, 1.0);
    float ms = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
    vec3 wp = centerW.xyz + (camRight * rot.x + camUp * rot.y) * scaleNow * ms;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
}
`;
	const INSTANCED_VFX_FRAG = `
${GLSL_COMMON}

varying vec2 vUv;
varying float vAlpha;
varying float vColorTag;
varying float vTwinkle;
varying float vAge;
varying float vSeed;
varying float vAngleSector;
varying float vMode;

vec3 pickPaletteColor(float tag) {
  if (tag < 0.24) return mix(uColorCore, uColorWarm, 0.35);
  if (tag < 0.48) return uColorWarm * 1.15;
  if (tag < 0.72) return uColorMagenta * 1.15;
  if (tag < 0.88) return uColorEmerald * 1.02;
  return mix(uColorCobalt * 1.24, uColorEmerald * 0.42 + uColorCobalt * 0.78, 0.32);
}

// Exact Euclidean SDF for a razor-crisp concave 4-Corner Cross Star (十字四芒星 ✦)
float sdStar4(vec2 p, float r, float innerR) {
  p = abs(p);
  if (p.y > p.x) p = p.yx;
  vec2 a = vec2(r, 0.0);
  vec2 b = vec2(innerR * 0.70710678, innerR * 0.70710678);
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  vec2 d = pa - ba * h;
  float s = sign(pa.x * ba.y - pa.y * ba.x);
  return length(d) * s;
}

void main() {
  if (vAlpha < 0.008) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float mode = vMode;

  vec3 col;
  float mask = 0.0;

  if (mode < 0.5) {
    if (r > 1.0) discard;
    float edge = smoothstep(1.0, 0.62, r);
    float spikeV = exp(-abs(p.x) * 26.0) * (1.0 - smoothstep(0.0, 0.96, abs(p.y)));
    float spikeH = exp(-abs(p.y) * 26.0) * (1.0 - smoothstep(0.0, 0.86, abs(p.x)));
    float core = exp(-r * r * 18.0);
    mask = satf(spikeV + spikeH + core * 1.15) * edge;
    if (mask * vAlpha < 0.008) discard;
    vec3 baseCol = adjustSat(pickPaletteColor(vColorTag), uSaturation);
    col = mix(baseCol, vec3(1.0, 0.98, 0.92), smoothstep(0.28, 0.95, core + (spikeV + spikeH) * 0.42));
    col *= 1.34 * vTwinkle * uStarIntensity * uIntensity;
  } else if (mode < 1.5) {
    // MODE 1: Radiant Canary-Gold 4-Corner Cross Stars (十字四芒星 ✦)
    vec2 sp = vec2(p.x * 1.18, p.y * 0.96);
    float d = sdStar4(sp, 0.92, 0.25);
    float starFill = 1.0 - smoothstep(-0.025, 0.032, d);
    float warmRim = (1.0 - smoothstep(0.015, 0.11, abs(d))) * 0.56 * smoothstep(0.98, 0.55, r);
    mask = satf(starFill + warmRim);
    if (mask * vAlpha < 0.008) discard;
    vec3 canaryGold = mix(uColorCore, uColorWarm * vec3(1.0, 1.52, 0.30), 0.34);
    vec3 starTint = mix(canaryGold, mix(uColorEmerald, uColorCore, 0.45), smoothstep(0.84, 0.98, vColorTag) * 0.55);
    vec3 innerFill = mix(starTint, vec3(1.0, 0.99, 0.94) * 1.24, smoothstep(0.46, 0.0, r) * 0.62);
    vec3 rimCol = mix(uColorWarm * 1.12, uColorMagenta * 0.92, 0.24);
    col = mix(rimCol, innerFill, starFill) * (1.32 + uZenithPulse * 0.28) * vTwinkle * uStarIntensity * uIntensity;
  } else if (mode < 2.5) {
    if (r > 1.0) discard;
    float edge = smoothstep(1.0, 0.42, r);
    float pin = exp(-r * r * 10.5);
    float halo = exp(-r * r * 3.5) * 0.34;
    mask = (pin + halo) * edge;
    if (mask * vAlpha < 0.008) discard;
    vec3 baseCol = adjustSat(pickPaletteColor(vColorTag), uSaturation);
    col = mix(baseCol, vec3(1.0, 0.98, 0.90), pin * 0.68) * 1.28 * vTwinkle * uStarIntensity * uIntensity;
  } else if (mode < 3.5) {
    float head = exp(-length(vec2(p.x * 3.2, (p.y - 0.56) * 2.6)) * 3.4);
    float tailWidth = mix(10.5, 4.0, smoothstep(-0.95, 0.56, p.y));
    float tail = exp(-abs(p.x) * tailWidth) * smoothstep(-0.98, 0.45, p.y) * (1.0 - smoothstep(0.52, 0.96, p.y));
    mask = satf(head + tail * 0.90) * smoothstep(1.0, 0.78, r);
    if (mask * vAlpha < 0.008) discard;
    float isWarmSector = step(0.0, -cos(vAngleSector));
    vec3 sideCol = isWarmSector > 0.5
      ? mix(uColorWarm * 1.18, mix(uColorCore, uColorMagenta, 0.45), vColorTag * 0.65)
      : mix(uColorMagenta * 1.18, mix(uColorEmerald * 1.04, uColorCobalt * 1.28, vColorTag), smoothstep(0.42, 0.92, vColorTag));
    sideCol = adjustSat(sideCol, uSaturation);
    col = mix(sideCol, mix(sideCol, uColorCore, 0.58), head * 0.70) * (1.26 + uZenithPulse * 0.34) * uIntensity;
  } else if (mode < 4.5) {
    float body = exp(-abs(p.x) * 7.0) * smoothstep(-1.0, 0.25, p.y) * (1.0 - smoothstep(0.45, 1.0, p.y));
    float head = exp(-length(vec2(p.x * 2.4, (p.y - 0.58) * 3.2)) * 3.6);
    mask = satf(body * 0.84 + head);
    if (mask * vAlpha < 0.008) discard;
    vec3 baseCol = adjustSat(pickPaletteColor(vColorTag), uSaturation);
    col = mix(baseCol, uColorCore * 1.25, head * 0.68) * 1.30 * (1.0 + uZenithPulse * 0.38) * uIntensity;
  } else if (mode < 5.5) {
    if (r > 1.0) discard;
    float curlX = p.x + sin(p.y * 3.2 + vSeed * 12.0 - vAge * 2.6) * 0.24;
    float softEnv = exp(-curlX * curlX * 6.5) * exp(-p.y * p.y * 2.4) * smoothstep(1.0, 0.22, r);
    if (softEnv < 0.02) discard;
    vec4 n1 = texture2D(uNoiseTex, vec2(vUv.x * 1.3 + vSeed * 4.0, vUv.y * 1.5 - vAge * 0.8));
    float wisp = pow(satf(n1.g * 0.58 + n1.r * 0.42), 1.35) * softEnv;
    mask = wisp * 0.36;
    if (mask * vAlpha < 0.008) discard;
    vec3 indigoInk = uColorVoid * 0.65 + uColorCobalt * 0.92;
    vec3 sapphireRim = mix(uColorCobalt * 1.32, uColorEmerald * 0.68 + uColorCobalt * 0.82, 0.40);
    vec3 goldCurl = mix(uColorWarm * 1.12, uColorCore * 1.18, 0.52);
    vec3 wispCol = vColorTag < 0.70
      ? mix(indigoInk, sapphireRim, n1.g * 0.85)
      : mix(uColorCobalt * 0.90 + uColorVoid * 0.52, goldCurl, smoothstep(0.28, 0.76, n1.g));
    col = adjustSat(wispCol, uSaturation) * (1.06 + uZenithPulse * 0.22) * uIntensity;
  } else {
    if (r > 1.0) discard;
    float pin = exp(-r * r * 26.0);
    float softHalo = exp(-r * r * 3.8) * 0.34 * smoothstep(1.0, 0.35, r);
    mask = (pin * 0.92 + softHalo) * vTwinkle;
    if (mask * vAlpha < 0.008) discard;
    vec3 dreamyTint = vColorTag < 0.36
      ? mix(uColorCobalt * 1.18, uColorMagenta * 0.98, 0.45)
      : (vColorTag < 0.70 ? mix(uColorCore, uColorWarm, 0.35) : mix(uColorEmerald, uColorCobalt, 0.45));
    col = mix(adjustSat(dreamyTint, uSaturation), vec3(1.0, 0.98, 0.94), pin * 0.70) * 1.24 * uIntensity;
  }

  float finalAlpha = satf(mask * vAlpha);
  gl_FragColor = vec4(col, finalAlpha);
  #include <colorspace_fragment>
}
`;
	function fillInstancedGroupData(seedA, seedB, instMeta, offset, { count, mode, rng, sizeRange, speedRange, customSeeds }) {
		for (let i = 0; i < count; i++) {
			const i4 = (offset + i) * 4;
			const i3 = (offset + i) * 3;
			if (customSeeds && customSeeds[i]) {
				const s = customSeeds[i];
				seedA[i4] = s.a[0];
				seedA[i4 + 1] = s.a[1];
				seedA[i4 + 2] = s.a[2];
				seedA[i4 + 3] = s.a[3];
				seedB[i4] = s.b[0];
				seedB[i4 + 1] = s.b[1];
				seedB[i4 + 2] = s.b[2];
				seedB[i4 + 3] = s.b[3];
			} else {
				seedA[i4] = rng();
				seedA[i4 + 1] = rng();
				seedA[i4 + 2] = rng();
				seedA[i4 + 3] = rng();
				const tier = rng();
				const sNorm = tier > .84 ? .74 + rng() * .26 : tier > .44 ? .35 + rng() * .34 : 0 + rng() * .3;
				seedB[i4] = sizeRange[0] + sNorm * (sizeRange[1] - sizeRange[0]);
				seedB[i4 + 1] = speedRange[0] + rng() * (speedRange[1] - speedRange[0]);
				seedB[i4 + 2] = rng();
				seedB[i4 + 3] = rng();
			}
			instMeta[i3] = mode;
			instMeta[i3 + 1] = i;
			instMeta[i3 + 2] = count;
		}
	}
	function buildInstancedGeometry(groups, rng) {
		let totalCount = 0;
		for (const g of groups) totalCount += g.count;
		const baseGeo = createUnitQuadGeometry();
		const geo = new three.InstancedBufferGeometry();
		geo.setIndex(baseGeo.index);
		geo.attributes.position = baseGeo.attributes.position;
		geo.attributes.uv = baseGeo.attributes.uv;
		baseGeo.dispose();
		const seedA = new Float32Array(totalCount * 4);
		const seedB = new Float32Array(totalCount * 4);
		const instMeta = new Float32Array(totalCount * 3);
		let offset = 0;
		for (const g of groups) {
			fillInstancedGroupData(seedA, seedB, instMeta, offset, {
				...g,
				rng
			});
			offset += g.count;
		}
		geo.setAttribute("aSeedA", new three.InstancedBufferAttribute(seedA, 4));
		geo.setAttribute("aSeedB", new three.InstancedBufferAttribute(seedB, 4));
		geo.setAttribute("aInstMeta", new three.InstancedBufferAttribute(instMeta, 3));
		geo.instanceCount = totalCount;
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 4.4, 0), 11.2);
		return geo;
	}
	function build360StratifiedStarSeeds(rng) {
		const count = 64;
		const goldenAngle = 2.399963229728653;
		const seeds = [];
		for (let i = 0; i < count; i++) {
			const t = i / count;
			const azimuth = i * goldenAngle + .42;
			const baseY = .85 + t * 5.65;
			const radialDist = 1.9 + (.45 + .55 * Math.sin(t * Math.PI * .9)) * 2.4;
			const isHero = i % 9 === 0;
			const isMid = i % 3 === 0;
			const size = isHero ? .76 : isMid ? .48 + rng() * .14 : .3 + rng() * .12;
			const colorTag = i % 7 === 0 ? .88 : .12 + rng() * .2;
			seeds.push({
				a: [
					azimuth,
					baseY,
					radialDist,
					i * .371 % 1
				],
				b: [
					size,
					.85 + rng() * .35,
					(i + .5) / count,
					colorTag
				]
			});
		}
		return seeds;
	}
	const MAX_CACHED_BUNDLES = 0;
	const SHARED_NOISE_POOL = /* @__PURE__ */ new Map();
	const SHARED_GEO_POOL = /* @__PURE__ */ new Map();
	let poolTouchCounter = 0;
	function acquireNoiseTexture(seed) {
		let entry = SHARED_NOISE_POOL.get(seed);
		if (!entry) {
			entry = {
				seed,
				texture: createPainterlyNoiseTexture(seed),
				refCount: 0,
				lastUsed: 0
			};
			SHARED_NOISE_POOL.set(seed, entry);
		}
		entry.refCount++;
		entry.lastUsed = ++poolTouchCounter;
		return entry;
	}
	function mergeMonumentGeometriesInOrder(entries) {
		let totalVerts = 0;
		let totalIndices = 0;
		for (const { geo } of entries) {
			totalVerts += geo.attributes.position.count;
			totalIndices += geo.index.count;
		}
		const positions = new Float32Array(totalVerts * 3);
		const normals = new Float32Array(totalVerts * 3);
		const uvs = new Float32Array(totalVerts * 2);
		const metaA = new Float32Array(totalVerts * 4);
		const metaB = new Float32Array(totalVerts * 4);
		const layerSlots = new Float32Array(totalVerts);
		const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
		let vOff = 0;
		let iOff = 0;
		for (const { geo, slot } of entries) {
			const count = geo.attributes.position.count;
			positions.set(geo.attributes.position.array, vOff * 3);
			normals.set(geo.attributes.normal.array, vOff * 3);
			uvs.set(geo.attributes.uv.array, vOff * 2);
			metaA.set(geo.attributes.aMetaA.array, vOff * 4);
			metaB.set(geo.attributes.aMetaB.array, vOff * 4);
			layerSlots.fill(slot, vOff, vOff + count);
			const srcIdx = geo.index.array;
			for (let k = 0; k < srcIdx.length; k++) indices[iOff++] = srcIdx[k] + vOff;
			vOff += count;
			geo.dispose();
		}
		const merged = new three.BufferGeometry();
		merged.setAttribute("position", new three.BufferAttribute(positions, 3));
		merged.setAttribute("normal", new three.BufferAttribute(normals, 3));
		merged.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		merged.setAttribute("aMetaA", new three.BufferAttribute(metaA, 4));
		merged.setAttribute("aMetaB", new three.BufferAttribute(metaB, 4));
		merged.setAttribute("aLayerSlot", new three.BufferAttribute(layerSlots, 1));
		merged.setIndex(new three.BufferAttribute(indices, 1));
		merged.boundingSphere = new three.Sphere(new three.Vector3(0, 4.6, 0), 10.6);
		return merged;
	}
	function buildSharedGeometryBundle(seed, geoTier) {
		const lod = geoTier === "low" ? .58 : geoTier === "medium" ? .78 : 1;
		const rng = createRng(seed);
		const baseCausticFloor = buildBaseCausticFloorGeometry(lod);
		const arcaneFireRingsBack = buildArcaneFireRingsGeometry(false, lod);
		const arcaneFireRingsFront = buildArcaneFireRingsGeometry(true, lod);
		const ignitionShockwave = buildIgnitionShockwaveGeometry(lod);
		const starlightBokehAura = buildInstancedGeometry([{
			count: 36,
			mode: 6,
			sizeRange: [.22, .44],
			speedRange: [.55, 1]
		}], rng);
		const ascendingRainbowSmokePlumes = buildInstancedGeometry([{
			count: 44,
			mode: 5,
			sizeRange: [.24, .48],
			speedRange: [.58, 1.08]
		}], rng);
		const royalSapphireApexCrowns = buildRoyalSapphireApexCrownsGeometry(rng, lod);
		const primary3DFireCrown = buildPrimary3DFireCrownGeometry(rng, lod);
		const cosmicNebulaAura = buildCosmicNebulaAuraGeometry();
		const centralInfernoSpire = buildCentralInfernoSpireGeometry(rng, lod);
		const flameBodyBatchA = mergeMonumentGeometriesInOrder([
			{
				geo: royalSapphireApexCrowns,
				slot: 0
			},
			{
				geo: primary3DFireCrown,
				slot: 1
			},
			{
				geo: cosmicNebulaAura,
				slot: 2
			},
			{
				geo: centralInfernoSpire,
				slot: 3
			}
		]);
		const innerVortexPillar = buildInnerVortexPillarGeometry(lod);
		const darkAmethystInkFolds = buildDarkAmethystInkFoldsGeometry(rng, lod);
		const violetHearthChalice = buildVioletHearthChaliceGeometry(rng, lod);
		const whippingCalligraphicTendrils = buildWhippingTendrilsGeometry(rng, lod);
		const helicalDragonRibbons = buildHelicalDragonRibbonsGeometry(rng, lod);
		const orbitalPrismRings = buildOrbitalPrismRingsGeometry(lod);
		const flameDetailBatchB = mergeMonumentGeometriesInOrder([
			{
				geo: darkAmethystInkFolds,
				slot: 0
			},
			{
				geo: violetHearthChalice,
				slot: 1
			},
			{
				geo: whippingCalligraphicTendrils,
				slot: 2
			},
			{
				geo: helicalDragonRibbons,
				slot: 3
			},
			{
				geo: orbitalPrismRings,
				slot: 4
			}
		]);
		const prismaticFireArcs = buildPrismaticFireArcsGeometry(rng, lod);
		const additiveParticlesBatched = buildInstancedGeometry([
			{
				count: 440,
				mode: 2,
				sizeRange: [.048, .148],
				speedRange: [.55, 1.25]
			},
			{
				count: 150,
				mode: 3,
				sizeRange: [.048, .124],
				speedRange: [.85, 1.55]
			},
			{
				count: 130,
				mode: 4,
				sizeRange: [.048, .12],
				speedRange: [.9, 1.65]
			}
		], rng);
		const celestialFourPointStars = buildInstancedGeometry([{
			count: 64,
			mode: 1,
			sizeRange: [.3, .76],
			speedRange: [.85, 1.2],
			customSeeds: build360StratifiedStarSeeds(rng)
		}], rng);
		const companionDiamondFlares = buildInstancedGeometry([{
			count: 60,
			mode: 0,
			sizeRange: [.22, .56],
			speedRange: [.85, 1.45]
		}], rng);
		const colossalHeroStarburst = new three.PlaneGeometry(4.55, 6.1, 1, 1);
		colossalHeroStarburst.boundingSphere = new three.Sphere(new three.Vector3(0, 0, 0), 6.2);
		return {
			baseCausticFloor,
			arcaneFireRingsBack,
			arcaneFireRingsFront,
			ignitionShockwave,
			starlightBokehAura,
			ascendingRainbowSmokePlumes,
			flameBodyBatchA,
			innerVortexPillar,
			flameDetailBatchB,
			prismaticFireArcs,
			additiveParticlesBatched,
			celestialFourPointStars,
			companionDiamondFlares,
			colossalHeroStarburst
		};
	}
	function acquireGeoBundle(seed, geoTier) {
		const key = `${seed}:${geoTier}`;
		let entry = SHARED_GEO_POOL.get(key);
		if (!entry) {
			entry = {
				key,
				seed,
				geoTier,
				geos: buildSharedGeometryBundle(seed, geoTier),
				prewarmFx: null,
				refCount: 0,
				lastUsed: 0
			};
			SHARED_GEO_POOL.set(key, entry);
		}
		entry.refCount++;
		entry.lastUsed = ++poolTouchCounter;
		return entry;
	}
	function evictOverflowPool(pool, disposeFn) {
		if (pool.size <= MAX_CACHED_BUNDLES) return;
		const idle = [];
		for (const entry of pool.values()) if (entry.refCount <= 0) idle.push(entry);
		idle.sort((a, b) => a.lastUsed - b.lastUsed);
		while (pool.size > MAX_CACHED_BUNDLES && idle.length > 0) disposeFn(idle.shift());
	}
	function disposeGeoEntry(entry) {
		if (entry.prewarmFx) {
			entry.prewarmFx._disposeMatsOnly();
			entry.prewarmFx = null;
		}
		for (const geo of Object.values(entry.geos)) geo.dispose();
		SHARED_GEO_POOL.delete(entry.key);
	}
	function disposeNoiseEntry(entry) {
		entry.texture.dispose();
		SHARED_NOISE_POOL.delete(entry.seed);
	}
	function clearRainbowFlameCache() {
		for (const entry of Array.from(SHARED_GEO_POOL.values())) if (entry.refCount <= 0) disposeGeoEntry(entry);
		for (const entry of Array.from(SHARED_NOISE_POOL.values())) if (entry.refCount <= 0) disposeNoiseEntry(entry);
	}
	function getRainbowFlameCacheStats() {
		let activeGeoRefs = 0;
		for (const e of SHARED_GEO_POOL.values()) activeGeoRefs += e.refCount;
		let activeNoiseRefs = 0;
		for (const e of SHARED_NOISE_POOL.values()) activeNoiseRefs += e.refCount;
		return {
			cachedGeometryBundles: SHARED_GEO_POOL.size,
			cachedNoiseTextures: SHARED_NOISE_POOL.size,
			activeGeometryRefs: activeGeoRefs,
			activeNoiseRefs
		};
	}
	const GLOW_FULLSCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
	const GLOW_BRIGHT_EXTRACT_FRAG = `
uniform sampler2D tInput;
uniform vec2 uTexelSize;
varying vec2 vUv;

vec3 extractBright(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  float w = smoothstep(0.22, 0.78, peak);
  vec3 capped = c / (1.0 + max(0.0, peak - 1.15) * 0.55);
  return capped * w;
}

void main() {
  vec2 h = uTexelSize * 0.5;
  vec3 sum =
    extractBright(texture2D(tInput, vUv + vec2(-h.x, -h.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2( h.x, -h.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2(-h.x,  h.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2( h.x,  h.y)).rgb);
  gl_FragColor = vec4(sum * 0.25, 1.0);
}
`;
	const GLOW_BLUR_FRAG = `
uniform sampler2D tInput;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
  sum += texture2D(tInput, vUv + uStep * 1.384615).rgb * 0.316216;
  sum += texture2D(tInput, vUv - uStep * 1.384615).rgb * 0.316216;
  sum += texture2D(tInput, vUv + uStep * 3.230769).rgb * 0.070270;
  sum += texture2D(tInput, vUv - uStep * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(sum, 1.0);
}
`;
	const GLOW_BLUR_WIDE_FRAG = `
uniform sampler2D tInput;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(tInput, vUv).rgb * 0.199676;
  sum += texture2D(tInput, vUv + uStep * 1.407333).rgb * 0.297323;
  sum += texture2D(tInput, vUv - uStep * 1.407333).rgb * 0.297323;
  sum += texture2D(tInput, vUv + uStep * 3.294215).rgb * 0.091848;
  sum += texture2D(tInput, vUv - uStep * 3.294215).rgb * 0.091848;
  sum += texture2D(tInput, vUv + uStep * 5.201813).rgb * 0.010991;
  sum += texture2D(tInput, vUv - uStep * 5.201813).rgb * 0.010991;
  gl_FragColor = vec4(sum, 1.0);
}
`;
	const GLOW_COMPOSITE_FRAG = `
uniform sampler2D tBase;
uniform sampler2D tTight;
uniform sampler2D tMid;
uniform sampler2D tWide;
uniform float uGlowStrength;
varying vec2 vUv;

void main() {
  vec3 base = texture2D(tBase, vUv).rgb;
  vec3 col = base;
  if (uGlowStrength > 0.001) {
    vec3 glow =
      texture2D(tTight, vUv).rgb * 0.48 +
      texture2D(tMid, vUv).rgb * 0.24 +
      texture2D(tWide, vUv).rgb * 0.08;
    col += glow * uGlowStrength;
  }

  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.94) {
    float compressed = 0.94 + (maxC - 0.94) / (1.0 + (maxC - 0.94) * 0.72);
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
		return Boolean(gl.getExtension("EXT_color_buffer_half_float") && gl.getExtension("OES_texture_half_float_linear")) ? three.HalfFloatType : three.UnsignedByteType;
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
	var RainbowFlameGlowPipeline = class {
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
			this.extractMat = new three.ShaderMaterial({
				vertexShader: GLOW_FULLSCREEN_VERT,
				fragmentShader: GLOW_BRIGHT_EXTRACT_FRAG,
				uniforms: {
					tInput: { value: null },
					uTexelSize: { value: new three.Vector2(1 / 1280, 1 / 900) }
				},
				depthTest: false,
				depthWrite: false,
				fog: false,
				toneMapped: false
			});
			this.blurMat = new three.ShaderMaterial({
				vertexShader: GLOW_FULLSCREEN_VERT,
				fragmentShader: GLOW_BLUR_FRAG,
				uniforms: {
					tInput: { value: null },
					uStep: { value: new three.Vector2(1, 0) }
				},
				depthTest: false,
				depthWrite: false,
				fog: false,
				toneMapped: false
			});
			this.blurWideMat = new three.ShaderMaterial({
				vertexShader: GLOW_FULLSCREEN_VERT,
				fragmentShader: GLOW_BLUR_WIDE_FRAG,
				uniforms: {
					tInput: { value: null },
					uStep: { value: new three.Vector2(1, 0) }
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
			this.quadMesh = new three.Mesh(this.quadGeo, this.extractMat);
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
			const w1 = Math.max(2, Math.floor(w / 2));
			const h1 = Math.max(2, Math.floor(h / 2));
			const w2 = Math.max(2, Math.floor(w / 4));
			const h2 = Math.max(2, Math.floor(h / 4));
			const w3 = Math.max(2, Math.floor(w / 8));
			const h3 = Math.max(2, Math.floor(h / 8));
			this.targets = {
				base: createGlowDepthTarget(w, h, this.targetType),
				vfxOnly: null,
				t1a: createGlowColorTarget(w1, h1, this.targetType),
				t1b: createGlowColorTarget(w1, h1, this.targetType),
				t2a: createGlowColorTarget(w2, h2, this.targetType),
				t2b: createGlowColorTarget(w2, h2, this.targetType),
				t3a: createGlowColorTarget(w3, h3, this.targetType),
				t3b: createGlowColorTarget(w3, h3, this.targetType),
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
				this.targets.vfxOnly = createGlowDepthTarget(w1, h1, this.targetType);
			}
			return this.targets.vfxOnly;
		}
		async prewarmShaders() {
			const r = this.renderer;
			const mats = [
				this.extractMat,
				this.blurMat,
				this.blurWideMat,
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
		render(scene, camera, vfxGroup, glowStrength, prevTarget, prevFace, prevMip) {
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
						if (child === vfxGroup) continue;
						let containsVfx = false;
						let p = vfxGroup.parent;
						while (p) {
							if (p === child) {
								containsVfx = true;
								break;
							}
							p = p.parent;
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
						r.clear(true, true, false);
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
				this.extractMat.uniforms.tInput.value = brightSource;
				this.extractMat.uniforms.uTexelSize.value.set(1 / srcW, 1 / srcH);
				this.renderPass(this.extractMat, t.t1a);
				const blurOnce = (mat, src, scratch, dst, w, h) => {
					mat.uniforms.tInput.value = src.texture;
					mat.uniforms.uStep.value.set(1 / w, 0);
					this.renderPass(mat, scratch);
					mat.uniforms.tInput.value = scratch.texture;
					mat.uniforms.uStep.value.set(0, 1 / h);
					this.renderPass(mat, dst);
				};
				const [w1, h1] = t.sizes[0];
				const [w2, h2] = t.sizes[1];
				const [w3, h3] = t.sizes[2];
				blurOnce(this.blurMat, t.t1a, t.t1b, t.t1a, w1, h1);
				blurOnce(this.blurWideMat, t.t1a, t.t2b, t.t2a, w2, h2);
				blurOnce(this.blurWideMat, t.t2a, t.t3b, t.t3a, w3, h3);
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
				"t2b",
				"t3a",
				"t3b"
			]) this.targets[key]?.dispose();
			this.targets = null;
		}
		dispose() {
			this.disposeTargets();
			this.quadGeo.dispose();
			this.extractMat.dispose();
			this.blurMat.dispose();
			this.blurWideMat.dispose();
			this.compositeMat.dispose();
		}
	};
	const SHARED_GLOW_PIPELINES = /* @__PURE__ */ new WeakMap();
	function acquireGlowPipeline(renderer, owner, width, height) {
		let entry = SHARED_GLOW_PIPELINES.get(renderer);
		if (!entry) {
			entry = {
				pipeline: new RainbowFlameGlowPipeline(renderer, width, height),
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
	/**
	* Pre-warms procedural noise texture & shared GPU geometries during a loading screen
	* so the very first in-game cast runs with zero main-thread stutter.
	*/
	function prewarmRainbowFlameCache(options = {}) {
		const opts = normalizeRainbowFlameOptions(options);
		const seed = Math.floor(finiteRange(options.seed, 1, 2147483647, RAINBOW_FLAME.seed));
		const profile = QUALITY_PROFILES[opts.quality];
		const noiseEntry = acquireNoiseTexture(seed);
		const geoEntry = acquireGeoBundle(seed, profile.geoTier);
		if (options.renderer && options.camera && !geoEntry.prewarmFx) {
			const tempScene = new three.Scene();
			const tempFx = createRainbowFlameEffect({
				...opts,
				seed,
				frustumCulled: false
			});
			tempFx.seek(2.35);
			tempScene.add(tempFx.group);
			if (typeof options.renderer.compile === "function") options.renderer.compile(tempScene, options.camera);
			tempScene.remove(tempFx.group);
			geoEntry.prewarmFx = tempFx;
			geoEntry.refCount--;
			noiseEntry.refCount--;
		}
		geoEntry.refCount--;
		noiseEntry.refCount--;
	}
	function smoothstep(edge0, edge1, x) {
		const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
		return t * t * (3 - 2 * t);
	}
	function createRainbowFlameEffect(specOrOptions, maybeOptions) {
		const isSpec = Boolean(specOrOptions && typeof specOrOptions === "object" && typeof specOrOptions.id === "string");
		const spec = isSpec ? specOrOptions : { id: "rainbow-flame" };
		const rawOptions = isSpec ? maybeOptions ?? {} : specOrOptions ?? {};
		const baseLifecycle = {
			start: RAINBOW_FLAME.start,
			end: RAINBOW_FLAME.end,
			...spec.lifecycle
		};
		let settings = normalizeRainbowFlameOptions(rawOptions);
		const computeTiming = (dur) => {
			const total = finiteRange(dur, RAINBOW_FLAME.durationMin, RAINBOW_FLAME.durationMax, RAINBOW_FLAME.duration);
			const endDur = Math.min(baseLifecycle.end, total * .42);
			const endStart = total - endDur;
			const endScale = endDur / RAINBOW_FLAME.end;
			const startDur = Math.min(baseLifecycle.start, endStart * .48);
			return {
				total,
				startDur,
				endDur,
				endStart,
				endScale,
				zenithBurst: Math.round(Math.max(startDur + .25, endStart * .58) * 100) / 100,
				activeCutoff: total - .015 * endScale
			};
		};
		let timing = computeTiming(settings.duration);
		const lifecycle = {
			start: timing.startDur,
			end: timing.endDur
		};
		const seed = Math.floor(finiteRange(rawOptions.seed ?? spec.seed, 1, 2147483647, RAINBOW_FLAME.seed));
		const frustumCulled = rawOptions.frustumCulled !== void 0 ? Boolean(rawOptions.frustumCulled) : true;
		const toneMapped = rawOptions.toneMapped !== void 0 ? Boolean(rawOptions.toneMapped) : false;
		const group = new three.Group();
		group.name = spec.id;
		const root = new three.Group();
		root.name = "RainbowFlameRoot";
		group.add(root);
		const noiseEntry = acquireNoiseTexture(seed);
		const noiseTex = noiseEntry.texture;
		const sharedUniforms = {
			uTime: { value: 0 },
			uDuration: { value: timing.total },
			uEndStart: { value: timing.endStart },
			uEndDur: { value: timing.endDur },
			uIntensity: { value: settings.intensity },
			uTurbulence: { value: settings.turbulence },
			uWingSpread: { value: settings.wingSpread },
			uStarIntensity: { value: settings.starIntensity },
			uSaturation: { value: settings.saturation },
			uDensity: { value: settings.density * QUALITY_PROFILES[settings.quality].densityScale },
			uZenithPulse: { value: 0 },
			uShockWave1: { value: 0 },
			uShockWave2: { value: 0 },
			uMasterEnv: { value: 0 },
			uExitProgress: { value: 0 },
			uNoiseTex: { value: noiseTex },
			uColorCore: { value: new three.Color(settings.colorCore) },
			uColorWarm: { value: new three.Color(settings.colorWarm) },
			uColorMagenta: { value: new three.Color(settings.colorMagenta) },
			uColorEmerald: { value: new three.Color(settings.colorEmerald) },
			uColorCobalt: { value: new three.Color(settings.colorCobalt) },
			uColorVoid: { value: new three.Color(settings.colorVoid) }
		};
		let geoEntry = null;
		let disposableMats = [];
		let allMeshes = [];
		const layerRegistry = {};
		let heroStarMesh = null;
		const makeShaderMat = (cacheId, frag, blending, renderOrder, vert = MONUMENT_VERT, extraUniforms = null) => {
			const mat = new three.ShaderMaterial({
				vertexShader: vert,
				fragmentShader: frag,
				uniforms: extraUniforms ? {
					...sharedUniforms,
					...extraUniforms
				} : sharedUniforms,
				transparent: true,
				depthWrite: false,
				depthTest: true,
				fog: false,
				blending,
				side: three.DoubleSide,
				toneMapped
			});
			mat.customProgramCacheKey = () => `rfvfx-v4-${cacheId}-${toneMapped ? "tm" : "ntm"}`;
			mat.userData.renderOrder = renderOrder;
			return mat;
		};
		const buildMeshesForQuality = (quality) => {
			const oldGeoEntry = geoEntry;
			const oldMats = disposableMats;
			const profile = QUALITY_PROFILES[quality];
			geoEntry = acquireGeoBundle(seed, profile.geoTier);
			const geos = geoEntry.geos;
			root.clear();
			disposableMats = [];
			allMeshes = [];
			const registerMesh = (key, geo, mat, renderOrder) => {
				const mesh = new three.Mesh(geo, mat);
				mesh.name = key;
				mesh.renderOrder = renderOrder;
				mesh.frustumCulled = frustumCulled;
				root.add(mesh);
				disposableMats.push(mat);
				allMeshes.push(mesh);
				layerRegistry[key] = mesh;
				return mesh;
			};
			const registerInstanced = (key, geo, blending, renderOrder) => {
				const mat = makeShaderMat("instanced", INSTANCED_VFX_FRAG, blending, renderOrder, INSTANCED_VFX_VERT, { uInstVis: { value: new three.Vector4(1, 1, 1, 1) } });
				return registerMesh(key, geo, mat, renderOrder);
			};
			registerMesh("baseCausticFloor", geos.baseCausticFloor, makeShaderMat("floor", BASE_FLOOR_FRAG, three.NormalBlending, 1), 1);
			{
				const arcaneGroup = new three.Group();
				arcaneGroup.name = "arcaneFireRings";
				const backMat = makeShaderMat("arcane", ARCANE_RINGS_FRAG, three.NormalBlending, 2, MONUMENT_VERT, { uRingPass: { value: 0 } });
				const backMesh = new three.Mesh(geos.arcaneFireRingsBack, backMat);
				backMesh.name = "arcaneFireRingsBack";
				backMesh.renderOrder = 2;
				backMesh.frustumCulled = frustumCulled;
				const frontMat = makeShaderMat("arcane", ARCANE_RINGS_FRAG, three.NormalBlending, 16, MONUMENT_VERT, { uRingPass: { value: 1 } });
				const frontMesh = new three.Mesh(geos.arcaneFireRingsFront, frontMat);
				frontMesh.name = "arcaneFireRingsFront";
				frontMesh.renderOrder = 16;
				frontMesh.frustumCulled = frustumCulled;
				arcaneGroup.add(backMesh, frontMesh);
				root.add(arcaneGroup);
				disposableMats.push(backMat, frontMat);
				allMeshes.push(backMesh, frontMesh);
				layerRegistry.arcaneFireRings = arcaneGroup;
			}
			registerMesh("ignitionShockwave", geos.ignitionShockwave, makeShaderMat("shock", SHOCKWAVE_FRAG, three.AdditiveBlending, 3), 3);
			registerInstanced("starlightBokehAura", geos.starlightBokehAura, three.AdditiveBlending, 4);
			registerInstanced("ascendingRainbowSmokePlumes", geos.ascendingRainbowSmokePlumes, three.NormalBlending, 5);
			{
				const visA = [
					1,
					1,
					1,
					1
				];
				const visVecA = new three.Vector4(1, 1, 1, 1);
				const matA = makeShaderMat("batchA", FLAME_BODY_BATCH_A_FRAG, three.NormalBlending, 6, MONUMENT_BATCH_VERT, {
					uBatchVisA: { value: visVecA },
					uBatchVis4: { value: 1 }
				});
				const meshA = new three.Mesh(geos.flameBodyBatchA, matA);
				meshA.name = "flameBodyBatchA";
				meshA.renderOrder = 6;
				meshA.frustumCulled = frustumCulled;
				root.add(meshA);
				disposableMats.push(matA);
				allMeshes.push(meshA);
				const makeProxyA = (key, idx) => ({
					name: key,
					get visible() {
						return visA[idx] > .5;
					},
					set visible(v) {
						visA[idx] = v ? 1 : 0;
						visVecA.set(visA[0], visA[1], visA[2], visA[3]);
						meshA.visible = visA[0] + visA[1] + visA[2] + visA[3] > .5;
					}
				});
				layerRegistry.royalSapphireApexCrowns = makeProxyA("royalSapphireApexCrowns", 0);
				layerRegistry.primary3DFireCrown = makeProxyA("primary3DFireCrown", 1);
				layerRegistry.cosmicNebulaAura = makeProxyA("cosmicNebulaAura", 2);
				layerRegistry.centralInfernoSpire = makeProxyA("centralInfernoSpire", 3);
			}
			registerMesh("innerVortexPillar", geos.innerVortexPillar, makeShaderMat("vortex", VORTEX_CORE_FRAG, three.AdditiveBlending, 10), 10);
			{
				const visB = [
					1,
					1,
					1,
					1,
					1
				];
				const visVecB = new three.Vector4(1, 1, 1, 1);
				const vis4Uniform = { value: 1 };
				const matB = makeShaderMat("batchB", FLAME_DETAIL_BATCH_B_FRAG, three.NormalBlending, 11, MONUMENT_BATCH_VERT, {
					uBatchVisA: { value: visVecB },
					uBatchVis4: vis4Uniform
				});
				const meshB = new three.Mesh(geos.flameDetailBatchB, matB);
				meshB.name = "flameDetailBatchB";
				meshB.renderOrder = 11;
				meshB.frustumCulled = frustumCulled;
				root.add(meshB);
				disposableMats.push(matB);
				allMeshes.push(meshB);
				const makeProxyB = (key, idx) => ({
					name: key,
					get visible() {
						return visB[idx] > .5;
					},
					set visible(v) {
						visB[idx] = v ? 1 : 0;
						visVecB.set(visB[0], visB[1], visB[2], visB[3]);
						vis4Uniform.value = visB[4];
						meshB.visible = visB[0] + visB[1] + visB[2] + visB[3] + visB[4] > .5;
					}
				});
				layerRegistry.darkAmethystInkFolds = makeProxyB("darkAmethystInkFolds", 0);
				layerRegistry.violetHearthChalice = makeProxyB("violetHearthChalice", 1);
				layerRegistry.whippingCalligraphicTendrils = makeProxyB("whippingCalligraphicTendrils", 2);
				layerRegistry.helicalDragonRibbons = makeProxyB("helicalDragonRibbons", 3);
				layerRegistry.orbitalPrismRings = makeProxyB("orbitalPrismRings", 4);
			}
			registerMesh("prismaticFireArcs", geos.prismaticFireArcs, makeShaderMat("arc", PLASMA_ARC_FRAG, three.AdditiveBlending, 16), 16);
			{
				const batchVis = [
					1,
					1,
					1
				];
				const batchVisVec = new three.Vector4(1, 1, 1, 1);
				const batchMat = makeShaderMat("instanced", INSTANCED_VFX_FRAG, three.AdditiveBlending, 17, INSTANCED_VFX_VERT, { uInstVis: { value: batchVisVec } });
				const batchMesh = new three.Mesh(geos.additiveParticlesBatched, batchMat);
				batchMesh.name = "additiveParticlesBatched";
				batchMesh.renderOrder = 17;
				batchMesh.frustumCulled = frustumCulled;
				root.add(batchMesh);
				disposableMats.push(batchMat);
				allMeshes.push(batchMesh);
				const makeBatchProxy = (key, idx) => ({
					name: key,
					get visible() {
						return batchVis[idx] > .5;
					},
					set visible(v) {
						batchVis[idx] = v ? 1 : 0;
						batchVisVec.set(batchVis[0], batchVis[1], batchVis[2], 1);
						batchMesh.visible = batchVis[0] + batchVis[1] + batchVis[2] > .5;
					}
				});
				layerRegistry.galacticStardustSwirl = makeBatchProxy("galacticStardustSwirl", 0);
				layerRegistry.ballisticLiquidFlameDrops = makeBatchProxy("ballisticLiquidFlameDrops", 1);
				layerRegistry.helicalPrismaticEmberStreams = makeBatchProxy("helicalPrismaticEmberStreams", 2);
			}
			registerInstanced("celestialFourPointStars", geos.celestialFourPointStars, three.NormalBlending, 20);
			registerInstanced("companionDiamondFlares", geos.companionDiamondFlares, three.AdditiveBlending, 21);
			heroStarMesh = registerMesh("colossalHeroStarburst", geos.colossalHeroStarburst, makeShaderMat("herostar", HERO_STAR_FRAG, three.AdditiveBlending, 22, HERO_STAR_VERT), 22);
			heroStarMesh.position.set(0, 4.15, 0);
			for (const m of oldMats) m.dispose();
			if (oldGeoEntry) {
				oldGeoEntry.refCount = Math.max(0, oldGeoEntry.refCount - 1);
				evictOverflowPool(SHARED_GEO_POOL, disposeGeoEntry);
			}
		};
		buildMeshesForQuality(settings.quality);
		let elapsed = 0;
		let disposed = false;
		let timelineVersion = 0;
		const drawSize = new three.Vector2();
		const ownedPipelines = /* @__PURE__ */ new Set();
		const pipelineOwnerToken = {};
		function applySettings() {
			const activeProfile = QUALITY_PROFILES[settings.quality];
			timing = computeTiming(settings.duration);
			lifecycle.start = timing.startDur;
			lifecycle.end = timing.endDur;
			effect.duration = timing.total;
			effect.zenithBurst = timing.zenithBurst;
			group.scale.setScalar(settings.size);
			sharedUniforms.uDuration.value = timing.total;
			sharedUniforms.uEndStart.value = timing.endStart;
			sharedUniforms.uEndDur.value = timing.endDur;
			sharedUniforms.uIntensity.value = settings.intensity;
			sharedUniforms.uTurbulence.value = settings.turbulence;
			sharedUniforms.uWingSpread.value = settings.wingSpread;
			sharedUniforms.uStarIntensity.value = settings.starIntensity;
			sharedUniforms.uSaturation.value = settings.saturation;
			sharedUniforms.uDensity.value = settings.density * activeProfile.densityScale;
			sharedUniforms.uColorCore.value.set(settings.colorCore);
			sharedUniforms.uColorWarm.value.set(settings.colorWarm);
			sharedUniforms.uColorMagenta.value.set(settings.colorMagenta);
			sharedUniforms.uColorEmerald.value.set(settings.colorEmerald);
			sharedUniforms.uColorCobalt.value.set(settings.colorCobalt);
			sharedUniforms.uColorVoid.value.set(settings.colorVoid);
		}
		function syncTimeline() {
			const { total, endStart, endScale, zenithBurst, activeCutoff } = timing;
			elapsed = Math.max(0, Math.min(total, elapsed));
			const t = elapsed;
			sharedUniforms.uTime.value = t;
			const shock1 = t >= .04 && t <= 1.15 ? (t - .04) / 1.11 : 0;
			const shock2 = t >= zenithBurst && t <= zenithBurst + .9 ? (t - zenithBurst) / .9 : 0;
			sharedUniforms.uShockWave1.value = shock1;
			sharedUniforms.uShockWave2.value = shock2;
			const zenith = smoothstep(zenithBurst - .2, zenithBurst + .53, t) * (1 - smoothstep(zenithBurst + .61, zenithBurst + 1.31, t));
			sharedUniforms.uZenithPulse.value = zenith;
			const exitProg = smoothstep(endStart, total - .18 * endScale, t);
			sharedUniforms.uExitProgress.value = exitProg;
			const masterIn = smoothstep(0, .2, t);
			const masterOut = 1 - smoothstep(total - .42 * endScale, total - .02 * endScale, t);
			sharedUniforms.uMasterEnv.value = masterIn * masterOut;
			if (heroStarMesh) heroStarMesh.position.y = 4.15 + Math.sin(t * 2) * .06 + zenith * .26;
			const finished = disposed || t >= total;
			effect.elapsed = t;
			effect.finished = finished;
			effect.phase = finished ? "finished" : t < lifecycle.start ? "starting" : t >= endStart ? "ending" : "active";
			const activeVisual = !disposed && !finished && t > .001 && t < activeCutoff;
			group.visible = !disposed && !finished && t < activeCutoff;
			if (activeVisual) {
				const smokeMin = Math.min(.84, endStart * .35);
				layerRegistry.ignitionShockwave.visible = t >= .03 && t <= endStart + .42 * endScale;
				layerRegistry.ascendingRainbowSmokePlumes.visible = t >= smokeMin && t <= endStart + .83 * endScale;
				layerRegistry.prismaticFireArcs.visible = t >= .12 && t <= endStart + .66 * endScale;
				layerRegistry.colossalHeroStarburst.visible = t >= .04 && t <= total - .28 * endScale;
				layerRegistry.innerVortexPillar.visible = t >= .02 && t <= endStart + 1.07 * endScale;
				layerRegistry.violetHearthChalice.visible = t <= endStart + 1.07 * endScale;
				layerRegistry.baseCausticFloor.visible = t <= endStart + 1.17 * endScale;
			}
		}
		const effect = {
			group,
			layers: layerRegistry,
			lifecycle,
			duration: timing.total,
			zenithBurst: timing.zenithBurst,
			settings,
			elapsed: 0,
			phase: "starting",
			finished: false,
			update(dt) {
				if (disposed || !(dt > 0) || !Number.isFinite(dt)) return;
				timelineVersion++;
				elapsed = Math.min(timing.total, elapsed + dt * settings.speed);
				syncTimeline();
			},
			seek(seconds) {
				if (disposed || !Number.isFinite(seconds)) return;
				timelineVersion++;
				elapsed = Math.max(0, Math.min(timing.total, seconds));
				syncTimeline();
			},
			reset() {
				if (disposed) return;
				timelineVersion++;
				elapsed = 0;
				syncTimeline();
			},
			setOptions(next = {}) {
				if (disposed) return;
				timelineVersion++;
				const merged = normalizeRainbowFlameOptions({
					...settings,
					...next
				});
				const qualityChanged = merged.quality !== settings.quality;
				settings = merged;
				effect.settings = settings;
				if (qualityChanged) buildMeshesForQuality(settings.quality);
				applySettings();
				syncTimeline();
			},
			async prewarm(renderer, camera, scene) {
				if (disposed || !renderer || !camera) return false;
				const startVersion = timelineVersion;
				const prevElapsed = elapsed;
				const prevVisible = group.visible;
				let tempScene = null;
				let prevParent = null;
				try {
					elapsed = Math.min(2.35, timing.endStart * .6);
					syncTimeline();
					for (let i = 0; i < allMeshes.length; i++) allMeshes[i].visible = true;
					group.visible = true;
					const targetScene = scene || (() => {
						tempScene = new three.Scene();
						prevParent = group.parent;
						tempScene.add(group);
						return tempScene;
					})();
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
					else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
					if (settings.glowIntensity > .001 && typeof renderer.getDrawingBufferSize === "function") {
						const target = renderer.getRenderTarget();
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
					if (tempScene && prevParent) prevParent.add(group);
					else if (tempScene) tempScene.remove(group);
					if (!disposed) {
						if (timelineVersion === startVersion) {
							elapsed = prevElapsed;
							syncTimeline();
							group.visible = prevVisible;
						} else syncTimeline();
					}
				}
			},
			render(renderer, scene, camera) {
				if (disposed || !renderer || !scene || !camera) return false;
				if (!(group.visible && !effect.finished && elapsed > .001 && elapsed < timing.activeCutoff) || settings.glowIntensity <= .001) {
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
				entry.pipeline.render(scene, camera, group, settings.glowIntensity, prevTarget, prevFace, prevMip);
				return true;
			},
			_disposeMatsOnly() {
				if (disposed) return;
				disposed = true;
				for (const m of disposableMats) m.dispose();
				root.clear();
				group.clear();
			},
			dispose({ releaseCache = false } = {}) {
				if (disposed) return;
				disposed = true;
				elapsed = timing.total;
				effect.elapsed = timing.total;
				effect.finished = true;
				effect.phase = "finished";
				group.visible = false;
				group.removeFromParent();
				for (const entry of ownedPipelines) releaseGlowPipeline(entry, pipelineOwnerToken);
				ownedPipelines.clear();
				for (const m of disposableMats) m.dispose();
				disposableMats = [];
				allMeshes = [];
				if (geoEntry) geoEntry.refCount = Math.max(0, geoEntry.refCount - 1);
				noiseEntry.refCount = Math.max(0, noiseEntry.refCount - 1);
				if (releaseCache) clearRainbowFlameCache();
				else {
					evictOverflowPool(SHARED_GEO_POOL, disposeGeoEntry);
					evictOverflowPool(SHARED_NOISE_POOL, disposeNoiseEntry);
				}
				root.clear();
				group.clear();
			}
		};
		applySettings();
		syncTimeline();
		return effect;
	}

//#endregion
exports.RAINBOW_FLAME = RAINBOW_FLAME;
exports.RAINBOW_FLAME_DEFAULTS = RAINBOW_FLAME_DEFAULTS;
exports.RAINBOW_FLAME_DURATION = RAINBOW_FLAME_DURATION;
exports.clearRainbowFlameCache = clearRainbowFlameCache;
exports.createRainbowFlameEffect = createRainbowFlameEffect;
exports.getRainbowFlameCacheStats = getRainbowFlameCacheStats;
exports.normalizeRainbowFlameOptions = normalizeRainbowFlameOptions;
exports.prewarmRainbowFlameCache = prewarmRainbowFlameCache;
return exports;
}
