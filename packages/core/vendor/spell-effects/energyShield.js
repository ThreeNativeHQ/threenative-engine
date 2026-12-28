// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/energyShield.js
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

//#region src/effects/energy-shield-runtime.js
/**
	* 能量護盾 (Aegis Hex Energy Shield) — V4 Web-Game Extreme-Optimized Cinema Three.js VFX
	* Pure standalone Three.js ES module (zero external dependencies beyond `three`).
	*
	* V4 Architecture & Extreme Web-Game Optimization Highlights:
	*   - Exact Welded Dual-Goldberg Polyhedron GP(4,0) (162 planar hex/pentagon cells: 12 pentagons + 150 hexagons)
	*     built from first-principles welded geodesic subdivision — ZERO `THREE.IcosahedronGeometry`, ZERO detached cracks.
	*   - 100% Verified Outward Manifold Winding + Explicit Back-Then-Front Two-Pass Shell Layering:
	*     guaranteed crisp exterior armor tiles AND visible hollow 3D interior depth from all 360° angles.
	*   - Ending-Only Relentless High-Frequency Strobing Forked Lightning:
	*       * Calm Deploy (0.50s) & Sustain (5.00s): 0% electric distraction, 0 lightning draw calls, pure reference clarity.
	*       * Ending Breakdown & Shatter (1.00s): dual-layer 18-22 Hz welded forked lightning (`surfaceArcLightning` +
	*         `orbitalDischargeBolts`) erupts across the fracturing dome and flying outer rim plates!
	*   - Extreme Zero-Visual-Loss WebGL / Web-Game Performance Engineering:
	*       1. Smart Draw-Call, Triangle & Overdraw Merging (16 -> 8 draw calls in Sustain / 7 without ground; 15,488 -> 4,856 tris = -68.6%!):
	*          - `backdropCoreHalo`: merges `outerCoronaHalo` + analytic-sphere `innerEnergyCore` onto ONE 2-tri billboard!
	*          - `hexArmorBack` / `hexArmorFront`: procedurally fuses `hexGridWireframe` + `innerNestedHexLines` directly
	*            via premultiplied-alpha exact barycentric hex distance (eliminates 3,840 extra frame triangles & 1 full pass!).
	*          - `shellEnvelopeMerged`: merges `fresnelAuraEnvelope` + `deployScanWave` + `impactRippleShell` into ONE sphere!
	*          - `surfaceAccentsMerged`: merges `geodesicNodeStars` + `energyMeridianRibbons` into ONE draw call!
	*          - `outerOrbitMerged`: merges `floatingRimPlates` + `microHexOutlines` (exact index painter's order)!
	*          - `lightningArcsMerged`: merges `surfaceArcLightning` + `orbitalDischargeBolts` (ending-only visibility)!
	*       2. Reference-Counted Shared GPU Geometry Cache (`SHARED_GEO_CACHE`): multi-shield battles share 100% of
	*          immutable vertex/index buffers on GPU (0 duplicate VRAM, ~90% faster multi-spawn, auto-disposed on last ref).
	*       3. Shader ALU & Precision Hardening: fast seamless 3D trig glass caustics, guarded hit/shatter/low-HP shader
	*          branches, fused single-sincos axis rotations, `mediump`-safe wrapped cycle clock, `toneMapped: false` +
	*          `fog: false` host-scene isolation, explicit `customProgramCacheKey` reuse, automatic camera `frustumCulled`.
	*   - Preserves all 22 logical layer controls (`setLayerVisible`) & 21 distinct VFX layer types, calibrated Level-2
	*     glow (zero bloom whiteout, zero Impact Frame), 100% WebGL1/GLSL ES 1.00 & WebGL2 safe (`edge0 < edge1`),
	*     Uint16 indices only, zero per-frame GC, full game hitbox/timing/callback API.
	*/
	const ENERGY_SHIELD_DEFAULTS = Object.freeze({
		size: 1,
		radius: 2.2,
		centerY: 2.45,
		shatterRangeMult: 1.75,
		startDuration: .5,
		sustainDuration: 5,
		shatterDuration: 1,
		deployActiveRatio: .72,
		shatterDamageDelay: .06,
		infiniteSustain: false,
		speed: 1,
		intensity: 1.12,
		glowIntensity: 1,
		lightningIntensity: 1.15,
		lightningFlickerRate: 1,
		tileDriftAmp: 1,
		tileDriftSpeed: 1,
		rimBlend: 1,
		shatterForce: 1,
		integrity: 1,
		density: 1,
		showGroundCaustic: true,
		groundYOffset: null,
		frustumCulled: true,
		colorCore: "#fff2e8",
		colorPrimary: "#2478ff",
		colorGrid: "#68eeff",
		colorMid: "#9a5eff",
		colorRim: "#ff8db4",
		quality: "high",
		seed: 40821
	});
	const ENERGY_SHIELD_MAX_PARTICLES = 368;
	const ENERGY_SHIELD = Object.freeze({
		duration: Number((ENERGY_SHIELD_DEFAULTS.startDuration + ENERGY_SHIELD_DEFAULTS.sustainDuration + ENERGY_SHIELD_DEFAULTS.shatterDuration).toFixed(3)),
		start: ENERGY_SHIELD_DEFAULTS.startDuration,
		sustain: ENERGY_SHIELD_DEFAULTS.sustainDuration,
		end: ENERGY_SHIELD_DEFAULTS.shatterDuration,
		shatterTime: Number((ENERGY_SHIELD_DEFAULTS.startDuration + ENERGY_SHIELD_DEFAULTS.sustainDuration).toFixed(3)),
		radius: ENERGY_SHIELD_DEFAULTS.radius,
		centerY: ENERGY_SHIELD_DEFAULTS.centerY,
		color: ENERGY_SHIELD_DEFAULTS.colorPrimary,
		seed: ENERGY_SHIELD_DEFAULTS.seed,
		maxParticles: 368
	});
	function safeHexColor(value, fallback) {
		return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
	}
	function normalizeEnergyShieldOptions(options = {}) {
		const o = options && typeof options === "object" ? options : {};
		const D = ENERGY_SHIELD_DEFAULTS;
		const startDuration = clampFinite(o.startDuration, D.startDuration, .05, 3);
		const sustainDuration = clampFinite(o.sustainDuration, D.sustainDuration, .2, 60);
		const shatterDuration = clampFinite(o.shatterDuration, D.shatterDuration, .15, 4);
		const quality = o.quality === "low" || o.quality === "medium" ? o.quality : "high";
		const rawGround = o.groundYOffset;
		const groundYOffset = rawGround !== null && rawGround !== void 0 && Number.isFinite(Number(rawGround)) ? clamp(Number(rawGround), -20, 5) : null;
		const rawSeed = Number(o.seed);
		const seed = Number.isFinite(rawSeed) ? Math.floor(Math.abs(rawSeed)) || D.seed : D.seed;
		return {
			size: clampFinite(o.size, D.size, .25, 2),
			radius: clampFinite(o.radius, D.radius, .5, 10),
			centerY: clampFinite(o.centerY, D.centerY, 0, 10),
			shatterRangeMult: clampFinite(o.shatterRangeMult, D.shatterRangeMult, 1, 3.5),
			startDuration,
			sustainDuration,
			shatterDuration,
			deployActiveRatio: clampFinite(o.deployActiveRatio, D.deployActiveRatio, 0, 1),
			shatterDamageDelay: clampFinite(o.shatterDamageDelay, D.shatterDamageDelay, 0, shatterDuration),
			infiniteSustain: Boolean(o.infiniteSustain),
			speed: clampFinite(o.speed, D.speed, .05, 4),
			intensity: clampFinite(o.intensity, D.intensity, .2, 2.5),
			glowIntensity: clampFinite(o.glowIntensity, D.glowIntensity, 0, 2),
			lightningIntensity: clampFinite(o.lightningIntensity, D.lightningIntensity, 0, 2),
			lightningFlickerRate: clampFinite(o.lightningFlickerRate, D.lightningFlickerRate, .3, 2.5),
			tileDriftAmp: clampFinite(o.tileDriftAmp, D.tileDriftAmp, 0, 2.5),
			tileDriftSpeed: clampFinite(o.tileDriftSpeed, D.tileDriftSpeed, 0, 3),
			rimBlend: clampFinite(o.rimBlend, D.rimBlend, 0, 1),
			shatterForce: clampFinite(o.shatterForce, D.shatterForce, .3, 2.5),
			integrity: clampFinite(o.integrity, D.integrity, 0, 1),
			density: clampFinite(o.density, D.density, .125, 1),
			showGroundCaustic: o.showGroundCaustic !== void 0 ? Boolean(o.showGroundCaustic) : D.showGroundCaustic,
			groundYOffset,
			frustumCulled: o.frustumCulled !== false,
			colorCore: safeHexColor(o.colorCore, D.colorCore),
			colorPrimary: safeHexColor(o.colorPrimary ?? o.color, D.colorPrimary),
			colorGrid: safeHexColor(o.colorGrid, D.colorGrid),
			colorMid: safeHexColor(o.colorMid, D.colorMid),
			colorRim: safeHexColor(o.colorRim, D.colorRim),
			quality,
			seed
		};
	}
	const ENERGY_SHIELD_LAYER_ORDER = Object.freeze([
		"groundCausticProjection",
		"outerCoronaHalo",
		"innerEnergyCore",
		"hexArmorBack",
		"hexArmorFront",
		"hexGridWireframe",
		"innerNestedHexLines",
		"fresnelAuraEnvelope",
		"geodesicNodeStars",
		"floatingRimPlates",
		"microHexOutlines",
		"energyMeridianRibbons",
		"deployScanWave",
		"surfaceArcLightning",
		"orbitalDischargeBolts",
		"impactRippleShell",
		"fractureFaultWeb",
		"shatterBlastWave",
		"shatterShockRings",
		"shatterCoreFlash",
		"shatterCrystalSplinters",
		"energySparksDrift"
	]);
	const QUALITY_PROFILES = Object.freeze({
		high: {
			floatingPlates: 66,
			microRings: 82,
			surfaceBolts: 36,
			orbitalBolts: 28,
			splinters: 168,
			sparks: 200,
			sphereSegU: 24,
			sphereSegV: 16,
			ribbonSegs: 36,
			shockSegs: 48
		},
		medium: {
			floatingPlates: 46,
			microRings: 56,
			surfaceBolts: 26,
			orbitalBolts: 20,
			splinters: 112,
			sparks: 132,
			sphereSegU: 20,
			sphereSegV: 13,
			ribbonSegs: 28,
			shockSegs: 36
		},
		low: {
			floatingPlates: 32,
			microRings: 36,
			surfaceBolts: 18,
			orbitalBolts: 14,
			splinters: 68,
			sparks: 84,
			sphereSegU: 16,
			sphereSegV: 10,
			ribbonSegs: 22,
			shockSegs: 28
		}
	});
	const MAX_HIT_RIPPLES = 4;
	const HIT_RIPPLE_LIFETIME = .85;
	const RELEASE_DURATION = .42;
	const CYCLE_TIME_WRAP = Math.PI * 200;
	const SHARED_BOUND_RADIUS = 12.5;
	function mulberry32(seed) {
		let a = seed >>> 0 || 1;
		return function next() {
			a |= 0;
			a = a + 1831565813 | 0;
			let t = Math.imul(a ^ a >>> 15, 1 | a);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function clamp(v, lo, hi) {
		return v < lo ? lo : v > hi ? hi : v;
	}
	function clampFinite(v, fallback, lo, hi) {
		const n = Number(v);
		return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
	}
	function smoothstep(e0, e1, x) {
		const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
		return t * t * (3 - 2 * t);
	}
	function ensureOutwardWinding(positions, indices, outwardDirFn) {
		const e1 = [
			0,
			0,
			0
		];
		const e2 = [
			0,
			0,
			0
		];
		const cr = [
			0,
			0,
			0
		];
		for (let i = 0; i < indices.length; i += 3) {
			const i0 = indices[i] * 3;
			const i1 = indices[i + 1] * 3;
			const i2 = indices[i + 2] * 3;
			const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
			const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
			const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];
			e1[0] = bx - ax;
			e1[1] = by - ay;
			e1[2] = bz - az;
			e2[0] = cx - ax;
			e2[1] = cy - ay;
			e2[2] = cz - az;
			cr[0] = e1[1] * e2[2] - e1[2] * e2[1];
			cr[1] = e1[2] * e2[0] - e1[0] * e2[2];
			cr[2] = e1[0] * e2[1] - e1[1] * e2[0];
			const out = outwardDirFn((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3);
			if (cr[0] * out[0] + cr[1] * out[1] + cr[2] * out[2] < 0) {
				const tmp = indices[i + 1];
				indices[i + 1] = indices[i + 2];
				indices[i + 2] = tmp;
			}
		}
	}
	function normalize3(v) {
		const l = Math.hypot(v[0], v[1], v[2]) || 1;
		return [
			v[0] / l,
			v[1] / l,
			v[2] / l
		];
	}
	function cross3(a, b) {
		return [
			a[1] * b[2] - a[2] * b[1],
			a[2] * b[0] - a[0] * b[2],
			a[0] * b[1] - a[1] * b[0]
		];
	}
	function dot3(a, b) {
		return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	}
	function makeTangentBasis(n) {
		const t = normalize3(cross3(Math.abs(n[1]) > .92 ? [
			1,
			0,
			0
		] : [
			0,
			1,
			0
		], n));
		return {
			t,
			b: normalize3(cross3(n, t))
		};
	}
	const SHARED_GEO_CACHE = /* @__PURE__ */ new Map();
	function acquireGeoBundle(key, buildFn) {
		let entry = SHARED_GEO_CACHE.get(key);
		if (!entry) {
			entry = {
				refs: 0,
				geos: buildFn()
			};
			SHARED_GEO_CACHE.set(key, entry);
		}
		entry.refs++;
		return entry.geos;
	}
	function releaseGeoBundle(key) {
		const entry = SHARED_GEO_CACHE.get(key);
		if (!entry) return;
		entry.refs--;
		if (entry.refs <= 0) {
			for (const geo of Object.values(entry.geos)) geo?.dispose();
			SHARED_GEO_CACHE.delete(key);
		}
	}
	/**
	* Optional utility for Web games unloading an entire level/VFX subsystem.
	* Normal usage auto-disposes shared GPU buffers as soon as the last active shield calls `dispose()`.
	*/
	function disposeSharedEnergyShieldResources() {
		for (const entry of SHARED_GEO_CACHE.values()) for (const geo of Object.values(entry.geos)) geo?.dispose();
		SHARED_GEO_CACHE.clear();
	}
	let _cachedGoldbergGP4 = null;
	function buildGoldbergGP4() {
		if (_cachedGoldbergGP4) return _cachedGoldbergGP4;
		const phi = (1 + Math.sqrt(5)) * .5;
		const rawVerts = [
			[
				-1,
				phi,
				0
			],
			[
				1,
				phi,
				0
			],
			[
				-1,
				-phi,
				0
			],
			[
				1,
				-phi,
				0
			],
			[
				0,
				-1,
				phi
			],
			[
				0,
				1,
				phi
			],
			[
				0,
				-1,
				-phi
			],
			[
				0,
				1,
				-phi
			],
			[
				phi,
				0,
				-1
			],
			[
				phi,
				0,
				1
			],
			[
				-phi,
				0,
				-1
			],
			[
				-phi,
				0,
				1
			]
		].map(normalize3);
		const rawFaces = [
			[
				0,
				11,
				5
			],
			[
				0,
				5,
				1
			],
			[
				0,
				1,
				7
			],
			[
				0,
				7,
				10
			],
			[
				0,
				10,
				11
			],
			[
				1,
				5,
				9
			],
			[
				5,
				11,
				4
			],
			[
				11,
				10,
				2
			],
			[
				10,
				7,
				6
			],
			[
				7,
				1,
				8
			],
			[
				3,
				9,
				4
			],
			[
				3,
				4,
				2
			],
			[
				3,
				2,
				6
			],
			[
				3,
				6,
				8
			],
			[
				3,
				8,
				9
			],
			[
				4,
				9,
				5
			],
			[
				2,
				4,
				11
			],
			[
				6,
				2,
				10
			],
			[
				8,
				6,
				7
			],
			[
				9,
				8,
				1
			]
		];
		for (const f of rawFaces) {
			const a = rawVerts[f[0]], b = rawVerts[f[1]], c = rawVerts[f[2]];
			if (dot3(cross3([
				b[0] - a[0],
				b[1] - a[1],
				b[2] - a[2]
			], [
				c[0] - a[0],
				c[1] - a[1],
				c[2] - a[2]
			]), [
				a[0] + b[0] + c[0],
				a[1] + b[1] + c[1],
				a[2] + b[2] + c[2]
			]) < 0) {
				const tmp = f[1];
				f[1] = f[2];
				f[2] = tmp;
			}
		}
		const FREQ = 4;
		const verts = [];
		const vertMap = /* @__PURE__ */ new Map();
		const faces = [];
		function getWeldedVertex(x, y, z) {
			const n = normalize3([
				x,
				y,
				z
			]);
			const key = `${Math.round(n[0] * 1e4)}_${Math.round(n[1] * 1e4)}_${Math.round(n[2] * 1e4)}`;
			const existing = vertMap.get(key);
			if (existing !== void 0) return existing;
			const idx = verts.length;
			verts.push(n);
			vertMap.set(key, idx);
			return idx;
		}
		for (const f of rawFaces) {
			const A = rawVerts[f[0]], B = rawVerts[f[1]], C = rawVerts[f[2]];
			const grid = [];
			for (let i = 0; i <= FREQ; i++) {
				const row = [];
				for (let j = 0; j <= FREQ - i; j++) {
					const k = FREQ - i - j;
					row.push(getWeldedVertex((k * A[0] + i * B[0] + j * C[0]) / FREQ, (k * A[1] + i * B[1] + j * C[1]) / FREQ, (k * A[2] + i * B[2] + j * C[2]) / FREQ));
				}
				grid.push(row);
			}
			for (let i = 0; i < FREQ; i++) for (let j = 0; j < FREQ - i; j++) {
				const v00 = grid[i][j];
				const v10 = grid[i + 1][j];
				const v01 = grid[i][j + 1];
				faces.push([
					v00,
					v10,
					v01
				]);
				if (j + 1 < FREQ - i) faces.push([
					v10,
					grid[i + 1][j + 1],
					v01
				]);
			}
		}
		const faceCentroids = faces.map((f) => {
			const a = verts[f[0]], b = verts[f[1]], c = verts[f[2]];
			return normalize3([
				a[0] + b[0] + c[0],
				a[1] + b[1] + c[1],
				a[2] + b[2] + c[2]
			]);
		});
		const vertToFaces = verts.map(() => []);
		for (let fi = 0; fi < faces.length; fi++) {
			const f = faces[fi];
			vertToFaces[f[0]].push(fi);
			vertToFaces[f[1]].push(fi);
			vertToFaces[f[2]].push(fi);
		}
		const rng = mulberry32(9137);
		const cells = [];
		for (let vi = 0; vi < verts.length; vi++) {
			const center = verts[vi];
			const { t, b } = makeTangentBasis(center);
			const inc = vertToFaces[vi].map((fi) => {
				const p = faceCentroids[fi];
				const rel = [
					p[0] - center[0],
					p[1] - center[1],
					p[2] - center[2]
				];
				return {
					p,
					ang: Math.atan2(dot3(rel, b), dot3(rel, t))
				};
			});
			inc.sort((u, v) => u.ang - v.ang);
			const corners = inc.map(({ p }) => {
				const d = dot3(p, center);
				const scale = 1 / Math.max(.85, d);
				return [
					p[0] * scale,
					p[1] * scale,
					p[2] * scale
				];
			});
			const ax = normalize3([
				rng() * 2 - 1,
				rng() * 2 - 1,
				rng() * 2 - 1
			]);
			cells.push({
				index: vi,
				sides: corners.length,
				center,
				corners,
				tangent: t,
				bitangent: b,
				seed: rng(),
				seed2: rng(),
				axis: ax
			});
		}
		_cachedGoldbergGP4 = {
			cells,
			verts,
			faces,
			faceCentroids
		};
		return _cachedGoldbergGP4;
	}
	function createGoldbergTileSolidGeometry(goldberg, inset = .996) {
		const positions = [];
		const centers = [];
		const seeds = [];
		const axes = [];
		const edgeUvs = [];
		const localXY = [];
		const indices = [];
		let vCursor = 0;
		for (const cell of goldberg.cells) {
			const c = cell.center;
			const t = cell.tangent;
			const b = cell.bitangent;
			const n = cell.sides;
			const centerIdx = vCursor;
			positions.push(c[0], c[1], c[2]);
			centers.push(c[0], c[1], c[2]);
			seeds.push(cell.seed, cell.seed2, n === 5 ? 1 : 0);
			axes.push(cell.axis[0], cell.axis[1], cell.axis[2]);
			edgeUvs.push(0, 0);
			localXY.push(0, 0);
			vCursor++;
			for (let k = 0; k < n; k++) {
				const p = cell.corners[k];
				const dx = (p[0] - c[0]) * inset;
				const dy = (p[1] - c[1]) * inset;
				const dz = (p[2] - c[2]) * inset;
				const lx = dot3([
					dx,
					dy,
					dz
				], t) * 5.2;
				const ly = dot3([
					dx,
					dy,
					dz
				], b) * 5.2;
				positions.push(c[0] + dx, c[1] + dy, c[2] + dz);
				centers.push(c[0], c[1], c[2]);
				seeds.push(cell.seed, cell.seed2, n === 5 ? 1 : 0);
				axes.push(cell.axis[0], cell.axis[1], cell.axis[2]);
				edgeUvs.push(1, k / n);
				localXY.push(lx, ly);
				vCursor++;
			}
			for (let k = 0; k < n; k++) indices.push(centerIdx, centerIdx + 1 + k, centerIdx + 1 + (k + 1) % n);
		}
		ensureOutwardWinding(positions, indices, (x, y, z) => [
			x,
			y,
			z
		]);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("aTileCenter", new three.Float32BufferAttribute(centers, 3));
		geo.setAttribute("aTileSeed", new three.Float32BufferAttribute(seeds, 3));
		geo.setAttribute("aTileAxis", new three.Float32BufferAttribute(axes, 3));
		geo.setAttribute("aEdgeUv", new three.Float32BufferAttribute(edgeUvs, 2));
		geo.setAttribute("aLocalXY", new three.Float32BufferAttribute(localXY, 2));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	/**
	* Merges `floatingRimPlates` (drawn FIRST) + `microHexOutlines` (drawn SECOND) into ONE premultiplied draw call!
	* Preserves exact painter's order (plates -> micro outlines) and packs `isMicro` into `aEdgeUv.y` (+0 vs +2).
	*/
	function createOuterOrbitMergedGeometry(plateCount, microCount, seed) {
		const positions = [];
		const centers = [];
		const seeds = [];
		const axes = [];
		const edgeUvs = [];
		const localXY = [];
		const indices = [];
		const goldenAngle = Math.PI * (3 - Math.sqrt(5));
		let vCursor = 0;
		const rngPlates = mulberry32(seed + 131);
		for (let i = 0; i < plateCount; i++) {
			const y = 1 - (i + .5) / plateCount * 2;
			const radXZ = Math.sqrt(Math.max(0, 1 - y * y));
			const theta = goldenAngle * i + (rngPlates() - .5) * .2;
			const dir = normalize3([
				Math.cos(theta) * radXZ + (rngPlates() - .5) * .06,
				y + (rngPlates() - .5) * .05,
				Math.sin(theta) * radXZ + (rngPlates() - .5) * .06
			]);
			const { t, b } = makeTangentBasis(dir);
			const sides = i % 5 === 0 ? 5 : 6;
			const standoff = 1.045 + rngPlates() * .115;
			const plateRadius = .094 + rngPlates() * .068;
			const aspect = .88 + rngPlates() * .24;
			const spin = rngPlates() * Math.PI * 2;
			const s1 = rngPlates();
			const s2 = rngPlates();
			const ax = normalize3([
				rngPlates() * 2 - 1,
				rngPlates() * 2 - 1,
				rngPlates() * 2 - 1
			]);
			const cPos = [
				dir[0] * standoff,
				dir[1] * standoff,
				dir[2] * standoff
			];
			const centerIdx = vCursor;
			positions.push(cPos[0], cPos[1], cPos[2]);
			centers.push(dir[0], dir[1], dir[2]);
			seeds.push(s1, s2, standoff);
			axes.push(ax[0], ax[1], ax[2]);
			edgeUvs.push(0, sides === 5 ? 1 : 0);
			localXY.push(0, 0);
			vCursor++;
			for (let k = 0; k < sides; k++) {
				const ang = spin + k / sides * Math.PI * 2;
				const lx = Math.cos(ang) * plateRadius * aspect;
				const ly = Math.sin(ang) * plateRadius;
				positions.push(cPos[0] + t[0] * lx + b[0] * ly, cPos[1] + t[1] * lx + b[1] * ly, cPos[2] + t[2] * lx + b[2] * ly);
				centers.push(dir[0], dir[1], dir[2]);
				seeds.push(s1, s2, standoff);
				axes.push(ax[0], ax[1], ax[2]);
				edgeUvs.push(1, sides === 5 ? 1 : 0);
				localXY.push(lx * 6.5, ly * 6.5);
				vCursor++;
			}
			for (let k = 0; k < sides; k++) indices.push(centerIdx, centerIdx + 1 + k, centerIdx + 1 + (k + 1) % sides);
		}
		const rngMicro = mulberry32(seed + 419);
		for (let i = 0; i < microCount; i++) {
			const y = 1 - (i + .5) / microCount * 2;
			const radXZ = Math.sqrt(Math.max(0, 1 - y * y));
			const theta = goldenAngle * i * 1.37 + rngMicro() * .4;
			const dir = normalize3([
				Math.cos(theta) * radXZ,
				y,
				Math.sin(theta) * radXZ
			]);
			const { t, b } = makeTangentBasis(dir);
			const sides = i % 3 === 0 ? 5 : 6;
			const standoff = 1.04 + rngMicro() * .28;
			const outerR = .03 + rngMicro() * .054;
			const innerR = outerR * (.76 + rngMicro() * .08);
			const spin = rngMicro() * Math.PI * 2;
			const s1 = rngMicro();
			const s2 = rngMicro();
			const ax = normalize3([
				rngMicro() * 2 - 1,
				rngMicro() * 2 - 1,
				rngMicro() * 2 - 1
			]);
			const cPos = [
				dir[0] * standoff,
				dir[1] * standoff,
				dir[2] * standoff
			];
			const microFlag = sides === 5 ? 3 : 2;
			const baseIdx = vCursor;
			for (let k = 0; k < sides; k++) {
				const ang = spin + k / sides * Math.PI * 2;
				const ca = Math.cos(ang), sa = Math.sin(ang);
				positions.push(cPos[0] + (t[0] * ca + b[0] * sa) * innerR, cPos[1] + (t[1] * ca + b[1] * sa) * innerR, cPos[2] + (t[2] * ca + b[2] * sa) * innerR);
				centers.push(dir[0], dir[1], dir[2]);
				seeds.push(s1, s2, standoff);
				axes.push(ax[0], ax[1], ax[2]);
				edgeUvs.push(0, microFlag);
				localXY.push(0, 0);
				positions.push(cPos[0] + (t[0] * ca + b[0] * sa) * outerR, cPos[1] + (t[1] * ca + b[1] * sa) * outerR, cPos[2] + (t[2] * ca + b[2] * sa) * outerR);
				centers.push(dir[0], dir[1], dir[2]);
				seeds.push(s1, s2, standoff);
				axes.push(ax[0], ax[1], ax[2]);
				edgeUvs.push(1, microFlag);
				localXY.push(0, 0);
				vCursor += 2;
			}
			for (let k = 0; k < sides; k++) {
				const kNext = (k + 1) % sides;
				const in0 = baseIdx + k * 2;
				const out0 = baseIdx + k * 2 + 1;
				const in1 = baseIdx + kNext * 2;
				const out1 = baseIdx + kNext * 2 + 1;
				indices.push(in0, out0, out1, in0, out1, in1);
			}
		}
		ensureOutwardWinding(positions, indices, (x, y, z) => [
			x,
			y,
			z
		]);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("aTileCenter", new three.Float32BufferAttribute(centers, 3));
		geo.setAttribute("aTileSeed", new three.Float32BufferAttribute(seeds, 3));
		geo.setAttribute("aTileAxis", new three.Float32BufferAttribute(axes, 3));
		geo.setAttribute("aEdgeUv", new three.Float32BufferAttribute(edgeUvs, 2));
		geo.setAttribute("aLocalXY", new three.Float32BufferAttribute(localXY, 2));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	/**
	* Merges `geodesicNodeStars` + `energyMeridianRibbons` into ONE additive surface-accent draw call!
	* `aAccentMeta.w`: 0.0 = nodeStar, 1.0 = meridianRibbon.
	*/
	function createSurfaceAccentsMergedGeometry(goldberg, ribbonSegs, seed) {
		const positions = [];
		const normals = [];
		const uvs = [];
		const accentMeta = [];
		const indices = [];
		let vCursor = 0;
		const rng = mulberry32(seed + 557);
		const totalJunctions = goldberg.faceCentroids.length;
		for (let i = 0; i < totalJunctions; i += 3) {
			const dir = goldberg.faceCentroids[i];
			const { t, b } = makeTangentBasis(dir);
			const s1 = rng();
			const s2 = rng();
			const rPos = 1.008;
			const nodeSize = .024 + s1 * .026;
			const base = vCursor;
			const corners = [
				[-1, -1],
				[1, -1],
				[1, 1],
				[-1, 1]
			];
			for (let k = 0; k < 4; k++) {
				const cx = corners[k][0] * nodeSize;
				const cy = corners[k][1] * nodeSize;
				positions.push(dir[0] * rPos + t[0] * cx + b[0] * cy, dir[1] * rPos + t[1] * cx + b[1] * cy, dir[2] * rPos + t[2] * cx + b[2] * cy);
				normals.push(dir[0], dir[1], dir[2]);
				uvs.push(corners[k][0] * .5 + .5, corners[k][1] * .5 + .5);
				accentMeta.push(s1, s2, dir[1], 0);
				vCursor++;
			}
			indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
		}
		ensureOutwardWinding(positions, indices, (x, y, z) => [
			x,
			y,
			z
		]);
		const configs = [
			{
				tiltX: .42,
				tiltZ: .25,
				radius: 1.03,
				width: .024,
				speedSign: .88,
				phase: 0
			},
			{
				tiltX: -.58,
				tiltZ: .62,
				radius: 1.04,
				width: .021,
				speedSign: -.96,
				phase: .27
			},
			{
				tiltX: 1.08,
				tiltZ: -.35,
				radius: 1.024,
				width: .019,
				speedSign: .82,
				phase: .54
			},
			{
				tiltX: -.22,
				tiltZ: -.95,
				radius: 1.046,
				width: .018,
				speedSign: -1.08,
				phase: .81
			}
		];
		const q = new three.Quaternion();
		const e = new three.Euler();
		const p = new three.Vector3();
		const nVec = new three.Vector3();
		for (let r = 0; r < configs.length; r++) {
			const cfg = configs[r];
			e.set(cfg.tiltX, r * .78, cfg.tiltZ);
			q.setFromEuler(e);
			const base = vCursor;
			for (let i = 0; i <= ribbonSegs; i++) {
				const u = i / ribbonSegs;
				const ang = u * Math.PI * 2;
				const ca = Math.cos(ang), sa = Math.sin(ang);
				for (let side = 0; side < 2; side++) {
					const yOff = (side === 0 ? -.5 : .5) * cfg.width;
					p.set(ca * cfg.radius, yOff, sa * cfg.radius).applyQuaternion(q);
					nVec.copy(p).normalize();
					positions.push(p.x, p.y, p.z);
					normals.push(nVec.x, nVec.y, nVec.z);
					uvs.push(u, side);
					accentMeta.push(cfg.speedSign, cfg.phase, r / configs.length, 1);
					vCursor++;
				}
			}
			for (let i = 0; i < ribbonSegs; i++) {
				const a = base + i * 2;
				indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aAccentMeta", new three.Float32BufferAttribute(accentMeta, 4));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	/**
	* Merges `surfaceArcLightning` + `orbitalDischargeBolts` into ONE draw call (ending-only visibility!).
	* Packs `isOrbital` (+0 vs +2) and `isFork` (+0 vs +1) cleanly into `aForkMeta.x` in {0, 1, 2, 3}.
	* Lean kink-matched segments (14/12 trunk, 6 fork) cut 30% lightning vertices with identical razor kinks!
	*/
	function createDynamicLightningMergedGeometry(surfaceCount, orbitalCount, seed) {
		const positions = [];
		const tangents = [];
		const sides = [];
		const normals = [];
		const uvs = [];
		const metas = [];
		const forkMetas = [];
		const parentOrigins = [];
		const indices = [];
		const goldenAngle = Math.PI * (3 - Math.sqrt(5));
		let vCursor = 0;
		const appendLayer = (count, isOrbital) => {
			const rng = mulberry32(seed + (isOrbital ? 3319 : 2903));
			const SEGS = isOrbital ? 12 : 14;
			const orbitalFlag = isOrbital ? 2 : 0;
			for (let b = 0; b < count; b++) {
				const y = 1 - (b + .5) / count * 2;
				const radXZ = Math.sqrt(Math.max(0, 1 - y * y));
				const theta = goldenAngle * b * (isOrbital ? 1.61 : 1) + (rng() - .5) * .42;
				let cur = normalize3([
					Math.cos(theta) * radXZ,
					y,
					Math.sin(theta) * radXZ
				]);
				const { t, b: bitan } = makeTangentBasis(cur);
				const startAng = rng() * Math.PI * 2;
				let walkDir = normalize3([
					t[0] * Math.cos(startAng) + bitan[0] * Math.sin(startAng),
					t[1] * Math.cos(startAng) + bitan[1] * Math.sin(startAng),
					t[2] * Math.cos(startAng) + bitan[2] * Math.sin(startAng)
				]);
				const boltSeed = rng();
				const boltPhase = b / count;
				const arcSpan = isOrbital ? .42 + rng() * .36 : .58 + rng() * .54;
				const stepLen = arcSpan / SEGS;
				const baseR = isOrbital ? 1.025 + rng() * .025 : 1.015 + rng() * .018;
				const peakLift = isOrbital ? .068 + rng() * .058 : .028 + rng() * .028;
				const widthScale = isOrbital ? .0105 + rng() * .0075 : .0092 + rng() * .0078;
				const buildRibbon = (pts, wMul, isFork, parentAttachU, parentSideAtRoot, spanLen) => {
					const baseIdx = vCursor;
					const segCount = pts.length - 1;
					const packedType = orbitalFlag + (isFork ? 1 : 0);
					for (let s = 0; s < pts.length; s++) {
						const frac = s / segCount;
						const p = pts[s];
						const pNext = pts[Math.min(segCount, s + 1)];
						const pPrev = pts[Math.max(0, s - 1)];
						const tang = normalize3([
							pNext[0] - pPrev[0],
							pNext[1] - pPrev[1],
							pNext[2] - pPrev[2]
						]);
						const nOut = normalize3(p);
						const side = normalize3(cross3(nOut, tang));
						for (let k = 0; k < 2; k++) {
							const sign = k === 0 ? -1 : 1;
							positions.push(p[0], p[1], p[2]);
							tangents.push(tang[0], tang[1], tang[2]);
							sides.push(side[0], side[1], side[2]);
							normals.push(nOut[0], nOut[1], nOut[2]);
							uvs.push(frac, sign);
							metas.push(boltSeed, boltPhase, widthScale * wMul);
							forkMetas.push(packedType, parentAttachU, spanLen);
							parentOrigins.push(parentSideAtRoot[0], parentSideAtRoot[1], parentSideAtRoot[2]);
							vCursor++;
						}
					}
					for (let s = 0; s < segCount; s++) {
						const i0 = baseIdx + s * 2;
						indices.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3);
					}
				};
				const trunkPts = [];
				const trunkWalks = [];
				for (let s = 0; s <= SEGS; s++) {
					const frac = s / SEGS;
					const rNow = baseR + Math.sin(frac * Math.PI) * peakLift;
					trunkPts.push([
						cur[0] * rNow,
						cur[1] * rNow,
						cur[2] * rNow
					]);
					trunkWalks.push([...walkDir]);
					const bend = (rng() - .5) * .24;
					const side = normalize3(cross3(cur, walkDir));
					walkDir = normalize3([
						walkDir[0] + side[0] * bend,
						walkDir[1] + side[1] * bend,
						walkDir[2] + side[2] * bend
					]);
					cur = normalize3([
						cur[0] + walkDir[0] * stepLen,
						cur[1] + walkDir[1] * stepLen,
						cur[2] + walkDir[2] * stepLen
					]);
					const dDot = dot3(walkDir, cur);
					walkDir = normalize3([
						walkDir[0] - cur[0] * dDot,
						walkDir[1] - cur[1] * dDot,
						walkDir[2] - cur[2] * dDot
					]);
				}
				buildRibbon(trunkPts, 1, false, 0, [
					0,
					0,
					0
				], arcSpan);
				if (b % 2 === 0 && trunkPts.length > 6) {
					const forkIdx = Math.floor(SEGS * (.34 + rng() * .28));
					const parentAttachU = forkIdx / SEGS;
					const rootPt = trunkPts[forkIdx];
					let fCur = normalize3(rootPt);
					const fBaseR = Math.hypot(rootPt[0], rootPt[1], rootPt[2]);
					const parentTangAtRoot = trunkWalks[forkIdx];
					const parentSideAtRoot = normalize3(cross3(fCur, parentTangAtRoot));
					const branchSign = rng() > .5 ? 1 : -1;
					let fDir = normalize3([
						parentTangAtRoot[0] * .58 + parentSideAtRoot[0] * branchSign * .82,
						parentTangAtRoot[1] * .58 + parentSideAtRoot[1] * branchSign * .82,
						parentTangAtRoot[2] * .58 + parentSideAtRoot[2] * branchSign * .82
					]);
					const forkPts = [];
					const FSEGS = 6;
					const forkSpan = arcSpan * .42;
					const fStep = forkSpan / FSEGS;
					for (let s = 0; s <= FSEGS; s++) {
						const ff = s / FSEGS;
						const rNow = fBaseR + Math.sin(ff * Math.PI) * peakLift * .35;
						forkPts.push([
							fCur[0] * rNow,
							fCur[1] * rNow,
							fCur[2] * rNow
						]);
						fCur = normalize3([
							fCur[0] + fDir[0] * fStep,
							fCur[1] + fDir[1] * fStep,
							fCur[2] + fDir[2] * fStep
						]);
						const dDot = dot3(fDir, fCur);
						fDir = normalize3([
							fDir[0] - fCur[0] * dDot,
							fDir[1] - fCur[1] * dDot,
							fDir[2] - fCur[2] * dDot
						]);
					}
					buildRibbon(forkPts, .54, true, parentAttachU, parentSideAtRoot, forkSpan);
				}
			}
		};
		appendLayer(surfaceCount, false);
		appendLayer(orbitalCount, true);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("aBoltTang", new three.Float32BufferAttribute(tangents, 3));
		geo.setAttribute("aBoltSide", new three.Float32BufferAttribute(sides, 3));
		geo.setAttribute("aBoltNorm", new three.Float32BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aBoltMeta", new three.Float32BufferAttribute(metas, 3));
		geo.setAttribute("aForkMeta", new three.Float32BufferAttribute(forkMetas, 3));
		geo.setAttribute("aParentSide", new three.Float32BufferAttribute(parentOrigins, 3));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	function createWeldedSmoothSphere(radius, segU, segV) {
		const positions = [];
		const normals = [];
		const uvs = [];
		const indices = [];
		for (let iy = 0; iy <= segV; iy++) {
			const v = iy / segV;
			const phi = v * Math.PI;
			const sinP = Math.sin(phi);
			const cosP = Math.cos(phi);
			for (let ix = 0; ix <= segU; ix++) {
				const u = ix / segU;
				const theta = u * Math.PI * 2;
				const nx = sinP * Math.cos(theta);
				const ny = cosP;
				const nz = sinP * Math.sin(theta);
				positions.push(nx * radius, ny * radius, nz * radius);
				normals.push(nx, ny, nz);
				uvs.push(u, v);
			}
		}
		const rowStride = segU + 1;
		for (let iy = 0; iy < segV; iy++) for (let ix = 0; ix < segU; ix++) {
			const a = iy * rowStride + ix;
			const b = a + 1;
			const c = a + rowStride;
			const d = c + 1;
			if (iy !== 0) indices.push(a, b, d);
			if (iy !== segV - 1) indices.push(a, d, c);
		}
		ensureOutwardWinding(positions, indices, (x, y, z) => [
			x,
			y,
			z
		]);
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(normals, 3));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	function createFractureFaultWebGeometry(seed) {
		const rng = mulberry32(seed + 773);
		const positions = [];
		const uvs = [];
		const metas = [];
		const indices = [];
		let vCursor = 0;
		const ARC_COUNT = 28;
		const SEG_PER_ARC = 16;
		for (let a = 0; a < ARC_COUNT; a++) {
			let cur = normalize3([
				rng() * 2 - 1,
				rng() * 2 - 1,
				rng() * 2 - 1
			]);
			let { t, b } = makeTangentBasis(cur);
			let ang = rng() * Math.PI * 2;
			let dir = normalize3([
				t[0] * Math.cos(ang) + b[0] * Math.sin(ang),
				t[1] * Math.cos(ang) + b[1] * Math.sin(ang),
				t[2] * Math.cos(ang) + b[2] * Math.sin(ang)
			]);
			const pts = [cur];
			const stepLen = .095 + rng() * .06;
			for (let s = 1; s <= SEG_PER_ARC; s++) {
				const zig = (s % 2 === 0 ? 1 : -1) * (.34 + rng() * .48);
				const side = normalize3(cross3(cur, dir));
				dir = normalize3([
					dir[0] + side[0] * zig,
					dir[1] + side[1] * zig,
					dir[2] + side[2] * zig
				]);
				cur = normalize3([
					cur[0] + dir[0] * stepLen,
					cur[1] + dir[1] * stepLen,
					cur[2] + dir[2] * stepLen
				]);
				const dDot = dot3(dir, cur);
				dir = normalize3([
					dir[0] - cur[0] * dDot,
					dir[1] - cur[1] * dDot,
					dir[2] - cur[2] * dDot
				]);
				pts.push(cur);
			}
			const baseIdx = vCursor;
			const branchSeed = rng();
			const maxW = .009 + rng() * .009;
			for (let s = 0; s < pts.length; s++) {
				const frac = s / SEG_PER_ARC;
				const pt = pts[s];
				const nextPt = pts[Math.min(pts.length - 1, s + 1)];
				const prevPt = pts[Math.max(0, s - 1)];
				const side = normalize3(cross3(pt, normalize3([
					nextPt[0] - prevPt[0],
					nextPt[1] - prevPt[1],
					nextPt[2] - prevPt[2]
				])));
				const w = maxW * (.35 + .65 * Math.sin(frac * Math.PI));
				const rRad = 1.016;
				positions.push((pt[0] - side[0] * w) * rRad, (pt[1] - side[1] * w) * rRad, (pt[2] - side[2] * w) * rRad);
				uvs.push(frac, 0);
				metas.push(branchSeed, frac, 1);
				positions.push((pt[0] + side[0] * w) * rRad, (pt[1] + side[1] * w) * rRad, (pt[2] + side[2] * w) * rRad);
				uvs.push(frac, 1);
				metas.push(branchSeed, frac, 1);
				vCursor += 2;
			}
			for (let s = 0; s < SEG_PER_ARC; s++) {
				const i0 = baseIdx + s * 2;
				indices.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(metas, 3));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	function createShatterShockRingsGeometry(segs = 48) {
		const positions = [];
		const uvs = [];
		const metas = [];
		const indices = [];
		let vCursor = 0;
		const ringSpecs = [
			{
				tiltX: 0,
				tiltZ: 0,
				rIn: .72,
				rOut: 1.04,
				id: 0
			},
			{
				tiltX: .68,
				tiltZ: .42,
				rIn: .76,
				rOut: 1.02,
				id: 1
			},
			{
				tiltX: -.58,
				tiltZ: .56,
				rIn: .78,
				rOut: 1.01,
				id: 2
			}
		];
		const q = new three.Quaternion();
		const e = new three.Euler();
		const v = new three.Vector3();
		for (const spec of ringSpecs) {
			e.set(spec.tiltX, 0, spec.tiltZ);
			q.setFromEuler(e);
			const base = vCursor;
			for (let i = 0; i <= segs; i++) {
				const u = i / segs;
				const a = u * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				v.set(ca * spec.rIn, 0, sa * spec.rIn).applyQuaternion(q);
				positions.push(v.x, v.y, v.z);
				uvs.push(u, 0);
				metas.push(spec.id, 0, 0);
				v.set(ca * spec.rOut, 0, sa * spec.rOut).applyQuaternion(q);
				positions.push(v.x, v.y, v.z);
				uvs.push(u, 1);
				metas.push(spec.id, 1, 0);
				vCursor += 2;
			}
			for (let i = 0; i < segs; i++) {
				const a = base + i * 2;
				indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aMeta", new three.Float32BufferAttribute(metas, 3));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	function createShatterSplintersGeometry(count, seed) {
		const rng = mulberry32(seed + 1093);
		const positions = [];
		const normals = [];
		const centers = [];
		const seeds = [];
		const axes = [];
		const uvs = [];
		const indices = [];
		let vCursor = 0;
		for (let i = 0; i < count; i++) {
			const dir = normalize3([
				rng() * 2 - 1,
				rng() * 2 - 1,
				rng() * 2 - 1
			]);
			const r0 = .9 + rng() * .16;
			const s1 = rng();
			const s2 = rng();
			const size = .02 + rng() * .034;
			const elong = 1.5 + rng() * 1.55;
			const thick = size * .42;
			const ax = normalize3([
				rng() * 2 - 1,
				rng() * 2 - 1,
				rng() * 2 - 1
			]);
			const localPts = [
				[
					0,
					size * elong,
					0
				],
				[
					0,
					-size * .72,
					0
				],
				[
					size,
					0,
					0
				],
				[
					0,
					0,
					thick
				],
				[
					-size * .85,
					0,
					0
				],
				[
					0,
					0,
					-thick
				]
			];
			for (const tri of [
				[
					0,
					2,
					3
				],
				[
					0,
					3,
					4
				],
				[
					0,
					4,
					5
				],
				[
					0,
					5,
					2
				],
				[
					1,
					3,
					2
				],
				[
					1,
					4,
					3
				],
				[
					1,
					5,
					4
				],
				[
					1,
					2,
					5
				]
			]) {
				const a = localPts[tri[0]];
				let b = localPts[tri[1]];
				let c = localPts[tri[2]];
				let fn = normalize3(cross3([
					b[0] - a[0],
					b[1] - a[1],
					b[2] - a[2]
				], [
					c[0] - a[0],
					c[1] - a[1],
					c[2] - a[2]
				]));
				const mid = [
					(a[0] + b[0] + c[0]) / 3,
					(a[1] + b[1] + c[1]) / 3,
					(a[2] + b[2] + c[2]) / 3
				];
				if (dot3(fn, mid) < 0) {
					const tmp = b;
					b = c;
					c = tmp;
					fn = [
						-fn[0],
						-fn[1],
						-fn[2]
					];
				}
				const base = vCursor;
				const pts3 = [
					a,
					b,
					c
				];
				const u3 = [
					[0, 1],
					[1, 0],
					[1, 1]
				];
				for (let k = 0; k < 3; k++) {
					positions.push(pts3[k][0], pts3[k][1], pts3[k][2]);
					normals.push(fn[0], fn[1], fn[2]);
					centers.push(dir[0] * r0, dir[1] * r0, dir[2] * r0);
					seeds.push(s1, s2, i / count);
					axes.push(ax[0], ax[1], ax[2]);
					uvs.push(u3[k][0], u3[k][1]);
					vCursor++;
				}
				indices.push(base, base + 1, base + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(normals, 3));
		geo.setAttribute("aTileCenter", new three.Float32BufferAttribute(centers, 3));
		geo.setAttribute("aTileSeed", new three.Float32BufferAttribute(seeds, 3));
		geo.setAttribute("aTileAxis", new three.Float32BufferAttribute(axes, 3));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	function createEnergySparksGeometry(count, seed) {
		const rng = mulberry32(seed + 2207);
		const positions = [];
		const dirs = [];
		const seeds = [];
		const uvs = [];
		const indices = [];
		let vCursor = 0;
		for (let i = 0; i < count; i++) {
			const dir = normalize3([
				rng() * 2 - 1,
				rng() * 2 - 1,
				rng() * 2 - 1
			]);
			const s1 = rng();
			const s2 = rng();
			const s3 = i / count;
			const base = vCursor;
			const corners = [
				[-1, -1],
				[1, -1],
				[1, 1],
				[-1, 1]
			];
			for (let k = 0; k < 4; k++) {
				positions.push(corners[k][0], corners[k][1], 0);
				dirs.push(dir[0], dir[1], dir[2]);
				seeds.push(s1, s2, s3);
				uvs.push(corners[k][0] * .5 + .5, corners[k][1] * .5 + .5);
				vCursor++;
			}
			indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("aDir", new three.Float32BufferAttribute(dirs, 3));
		geo.setAttribute("aSeed", new three.Float32BufferAttribute(seeds, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	function createCenteredQuadGeometry(width, height, horizontal = false) {
		const hw = width * .5;
		const hh = height * .5;
		const positions = horizontal ? [
			-hw,
			0,
			-hh,
			hw,
			0,
			-hh,
			hw,
			0,
			hh,
			-hw,
			0,
			hh
		] : [
			-hw,
			-hh,
			0,
			hw,
			-hh,
			0,
			hw,
			hh,
			0,
			-hw,
			hh,
			0
		];
		const uvs = [
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		];
		const indices = horizontal ? [
			0,
			3,
			2,
			0,
			2,
			1
		] : [
			0,
			1,
			2,
			0,
			2,
			3
		];
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(new three.Uint16BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(new three.Vector3(), SHARED_BOUND_RADIUS);
		return geo;
	}
	const GLSL_COMMON = `
vec3 rotateAxisAngle(vec3 v, vec3 axis, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

vec3 rotateAxisCS(vec3 v, vec3 axis, float c, float s) {
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash11(float n) {
  return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
}

float smoothValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmSmooth(vec2 p) {
  return smoothValueNoise(p) * 0.65 + smoothValueNoise(p * 2.13 + vec2(3.7, 1.9)) * 0.35;
}

// Hue-preserving highlight shoulder prevents bloom/additive whiteout while keeping hues electric!
vec3 softHighlightShoulder(vec3 c) {
  float m = max(c.r, max(c.g, c.b));
  if (m > 0.90) {
    float comp = 0.90 + (m - 0.90) / (1.0 + (m - 0.90) * 1.38);
    c *= comp / max(m, 1e-4);
  }
  return max(c, vec3(0.0));
}

struct TileKinetic {
  vec3 worldLocalPos;
  vec3 tileNormal;
  float alphaScale;
  float igniteFlash;
  float crackHeat;
  float shatterFrac;
  float hitPulse;
  float voltArcFlash;
};

TileKinetic evalGoldbergTile(
  vec3 rawPos,
  vec3 tileCenter,
  vec3 tileSeed,
  vec3 tileAxis,
  float uCycleTime,
  float uDeployFrac,
  float uSustainAge,
  float uShatterFrac,
  float uReleaseFrac,
  float uPreShake,
  float uDriftAmp,
  float uDriftSpeed,
  float uShatterForce,
  vec3 uShatterOrigin,
  float uIntegrity,
  float uFlickerRate,
  float uLightningIntensity,
  float uElectricEnv,
  float uHasActiveHit,
  vec3 uHitDirs[4],
  float uHitAges[4],
  float uHitStrengths[4]
) {
  TileKinetic res;
  vec3 nCenter = tileCenter; // Unit length at build time
  vec3 localOff = rawPos - tileCenter;

  // 1) Act 1 Deploy (0.50s): fast path skips deploy trig once fully deployed!
  float depEase = 1.0;
  float depT = 1.0;
  float deployScale = 1.0;
  float deployPush = 0.0;
  float igniteFlash = 0.0;
  if (uDeployFrac < 0.999) {
    float heightOrder = nCenter.y * 0.5 + 0.5;
    float azOrder = fract(atan(nCenter.z, nCenter.x) * 0.15915494 + 0.5) * 0.09;
    float tileDelay = clamp(heightOrder * 0.56 + tileSeed.x * 0.13 + azOrder * 0.38, 0.0, 0.68);
    depT = clamp((uDeployFrac - tileDelay) / 0.28, 0.0, 1.0);
    float invDep = 1.0 - depT;
    depEase = 1.0 - pow(invDep, 3.4);
    float depOvershoot = sin(depT * 3.14159265) * invDep * 0.22;
    float lockCrown = smoothstep(0.56, 0.98, heightOrder);
    float lockSnap = smoothstep(0.84, 0.94, uDeployFrac) * (1.0 - smoothstep(0.94, 1.0, uDeployFrac));
    deployScale = clamp(depEase + depOvershoot * 0.50, 0.0, 1.07);
    deployPush = (1.0 - depEase) * 0.34 - depOvershoot * 0.09 + lockSnap * 0.032;
    igniteFlash = clamp(sin(depT * 3.14159265) * (1.0 - depT * 0.52) * step(0.001, depT) + lockSnap * lockCrown * 0.58, 0.0, 1.18);
  }

  // 2) Act 2 Sustain (5.00s): dynamic magnetic-levitation drift
  float st = uSustainAge * uDriftSpeed;
  float ph1 = tileSeed.x * 6.2831853 + nCenter.y * 3.2 + nCenter.x * 2.1;
  float ph2 = tileSeed.y * 6.2831853 - nCenter.z * 2.8 + nCenter.y * 1.8;
  float sinWave1 = sin(st * 2.35 + ph1);
  float radialWave = sinWave1 * 0.034 + cos(st * 1.40 + ph2) * 0.019;
  vec3 upRef = abs(nCenter.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 tangA = normalize(cross(upRef, nCenter));
  vec3 tangB = cross(nCenter, tangA);
  float driftMask = depEase * (1.0 - smoothstep(0.0, 0.10, uShatterFrac));
  float driftMul = uDriftAmp * driftMask;
  vec3 sustainOffset =
    nCenter * (radialWave * driftMul) +
    tangA * (sin(st * 1.70 + ph2) * 0.020 * driftMul) +
    tangB * (cos(st * 1.50 + ph1) * 0.020 * driftMul);
  float sustainBreathScale = 1.0 + sinWave1 * 0.030 * driftMul;
  float sustainTilt = sin(st * 1.90 + ph1) * 0.072 * driftMul;

  // Ending-only stepped voltage charge flashes hopping across hex cells!
  float voltArcFlash = 0.0;
  if (uElectricEnv > 0.005 && uLightningIntensity > 0.005) {
    float voltStep = floor(uCycleTime * 16.0 * uFlickerRate);
    float voltRoll = hash11(voltStep * 0.73 + tileSeed.x * 197.3 + tileSeed.y * 43.1);
    voltArcFlash = smoothstep(0.86, 0.97, voltRoll) * clamp(uLightningIntensity, 0.0, 2.0) * uElectricEnv;
  }

  // Directional Hit Recoil & Hex-Quantized Shockwave Excitation (ZERO ALU cost when no active hit!)
  float hitPulse = 0.0;
  if (uHasActiveHit > 0.5) {
    float hitRecoil = 0.0;
    for (int i = 0; i < 4; i++) {
      float hAge = uHitAges[i];
      float hStr = uHitStrengths[i];
      if (hAge >= 0.0 && hAge < 1.0 && hStr > 0.001) {
        float cosA = clamp(dot(nCenter, uHitDirs[i]), -1.0, 1.0);
        float ang = acos(cosA);
        float waveR = hAge * 2.55;
        float ring = exp(-pow((ang - waveR) / 0.22, 2.0)) * (1.0 - smoothstep(0.30, 1.0, hAge));
        float coreHit = exp(-pow(ang / 0.40, 2.0)) * (1.0 - smoothstep(0.0, 0.40, hAge));
        hitRecoil += (coreHit * -0.115 + ring * 0.056) * hStr;
        hitPulse += (ring * 1.05 + coreHit * 1.35) * hStr;
      }
    }
    sustainOffset += nCenter * (hitRecoil * driftMask);
  }

  // Pre-shatter Anticipation Pinch & Low-HP Overload Tremor (guarded fast path!)
  float dmgTileMask = 0.0;
  if (uIntegrity < 0.995 || uPreShake > 0.001) {
    dmgTileMask = smoothstep(uIntegrity - 0.08, uIntegrity + 0.14, tileSeed.x);
    float stressLevel = max(uPreShake, (1.0 - uIntegrity) * 0.65 * dmgTileMask);
    float tremor = sin(uCycleTime * 68.0 + tileSeed.x * 53.0) * 0.022 * stressLevel * (1.0 - smoothstep(0.0, 0.05, uShatterFrac));
    float prePinch = -smoothstep(0.58, 1.0, uPreShake) * 0.055 * (1.0 - smoothstep(0.0, 0.06, uShatterFrac));
    sustainOffset += nCenter * (tremor + prePinch);
  }

  // 3) Act 3 Cataclysmic 1.00s Shatter (ZERO shatter ALU cost during Deploy & Sustain!)
  float shT = 0.0;
  vec3 shatterDisp = vec3(0.0);
  float shatterShrink = 1.0;
  float tumbleAngle = sustainTilt;
  float shatterAlpha = 1.0;
  float shatterCrack = 0.0;
  if (uShatterFrac > 0.0005) {
    float origAlign = dot(nCenter, uShatterOrigin) * 0.5 + 0.5;
    float shatterDelay = clamp((1.0 - origAlign) * 0.14 + tileSeed.y * 0.15, 0.0, 0.25);
    shT = clamp((uShatterFrac - shatterDelay) / (1.0 - shatterDelay), 0.0, 1.0);
    float shCurve = 1.0 - pow(1.0 - shT, 2.05);
    float blastSpeed = (0.58 + tileSeed.x * 0.72) * uShatterForce;
    vec3 tangScatter = (tangA * (tileSeed.x - 0.5) + tangB * (tileSeed.y - 0.5)) * 0.42;
    shatterDisp =
      (nCenter * blastSpeed + tangScatter * uShatterForce) * shCurve * 1.18 +
      vec3(0.0, -0.45 * shT * shT, 0.0);
    tumbleAngle += shT * (4.0 + tileSeed.x * 6.0) * (tileSeed.y > 0.5 ? 1.0 : -1.0);
    shatterShrink = 1.0 - smoothstep(0.28, 0.94, shT) * 0.72;
    shatterAlpha = 1.0 - smoothstep(0.56, 0.96, shT);
    shatterCrack = smoothstep(0.0, 0.09, uShatterFrac) * (1.0 - smoothstep(0.09, 0.40, shT));
  }

  // Fused single cos/sin rotation for BOTH vertex offset and tile normal!
  vec3 rotOff = localOff;
  vec3 rotNorm = nCenter;
  if (abs(tumbleAngle) > 0.0005) {
    float cRot = cos(tumbleAngle);
    float sRot = sin(tumbleAngle);
    rotOff = rotateAxisCS(localOff, tileAxis, cRot, sRot);
    rotNorm = normalize(rotateAxisCS(nCenter, tileAxis, cRot, sRot));
  }

  float releaseShrink = uReleaseFrac > 0.0005 ? (1.0 - smoothstep(0.0, 0.92, uReleaseFrac)) : 1.0;
  float releaseAlpha = uReleaseFrac > 0.0005 ? (1.0 - smoothstep(0.15, 0.95, uReleaseFrac)) : 1.0;
  float finalTileScale = deployScale * sustainBreathScale * shatterShrink * releaseShrink;
  vec3 releasePull = uReleaseFrac > 0.0005 ? (-nCenter * (uReleaseFrac * uReleaseFrac * 0.35)) : vec3(0.0);

  res.worldLocalPos = tileCenter + nCenter * deployPush + sustainOffset + shatterDisp + releasePull + rotOff * finalTileScale;
  res.tileNormal = rotNorm;
  res.alphaScale = smoothstep(0.0, 0.24, depT) * shatterAlpha * releaseAlpha;
  res.igniteFlash = igniteFlash;
  res.crackHeat = clamp(uPreShake * (0.50 + 0.50 * tileSeed.x) + (1.0 - uIntegrity) * 0.48 * dmgTileMask + shatterCrack, 0.0, 1.0);
  res.shatterFrac = shT;
  res.hitPulse = clamp(hitPulse, 0.0, 1.45);
  res.voltArcFlash = voltArcFlash;
  return res;
}
`;
	const BACKDROP_CORE_HALO_VERT = `
uniform float uRadius;
uniform float uScale;
varying vec2 vUv;
varying vec3 vMvCol0;
varying vec3 vMvCol1;
varying vec3 vMvCol2;

void main() {
  vUv = uv;
  float worldScale = length(modelViewMatrix[0].xyz);
  // Pass normalized upper-3x3 columns of modelViewMatrix to reconstruct exact 3D local sphere normal in fragment!
  vMvCol0 = normalize(modelViewMatrix[0].xyz);
  vMvCol1 = normalize(modelViewMatrix[1].xyz);
  vMvCol2 = normalize(modelViewMatrix[2].xyz);

  vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mvCenter.z -= uRadius * worldScale * 0.14;
  vec2 offset = (uv - 0.5) * 2.0 * uRadius * worldScale * uScale;
  mvCenter.xy += offset;
  gl_Position = projectionMatrix * mvCenter;
}
`;
	const BACKDROP_CORE_HALO_FRAG = `
uniform float uCycleTime;
uniform float uDeployFrac;
uniform float uScale;
uniform float uCoronaOpacity;
uniform float uCoreOpacity;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec2  uBackdropMask; // x = outerCoronaHalo, y = innerEnergyCore
uniform vec3  uColorPrimary;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec2 vUv;
varying vec3 vMvCol0;
varying vec3 vMvCol1;
varying vec3 vMvCol2;

${GLSL_COMMON}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  vec3 totalRgb = vec3(0.0);

  // Layer A: Outer Corona Halo (skip center pixels where innerCut == 0!)
  if (uBackdropMask.x > 0.5 && uCoronaOpacity > 0.004 && uGlowIntensity > 0.005 && r2 > 0.16) {
    float hHalo = vUv.y;
    float depHalo = uDeployFrac >= 0.995 ? 1.0 : (1.0 - smoothstep(uDeployFrac * 1.18 - 0.16, uDeployFrac * 1.18 + 0.08, hHalo));
    if (depHalo > 0.005) {
      float r = sqrt(r2);
      float innerCut = smoothstep(0.46, 0.66, r);
      float tightRim = exp(-pow((r - 0.67) / 0.082, 2.0));
      float wideHalo = exp(-pow(max(0.0, r - 0.64) / 0.21, 1.65)) * innerCut * (1.0 - smoothstep(0.84, 1.0, r));
      float ang = atan(p.y, p.x);
      float subtleRays = 0.93 + 0.07 * sin(ang * 6.0 + uCycleTime * 0.8) * cos(ang * 4.0 - uCycleTime * 0.5);
      vec3 innerCol = mix(uColorGrid, uColorRim, uRimBlend * 0.92);
      vec3 outerCol = mix(uColorPrimary, mix(uColorMid, uColorRim, 0.66), uRimBlend);
      vec3 col = mix(outerCol, innerCol, tightRim);
      float g = clamp(uGlowIntensity, 0.0, 2.0);
      float strength = (tightRim * 0.22 + wideHalo * 0.21) * subtleRays * g * uCoronaOpacity * depHalo * uIntensity;
      totalRgb += softHighlightShoulder(col * strength);
    }
  }

  // Layer B: Analytic 3D Inner Energy Core Sphere (0.88R) — exact 360° volumetric swirl in 0 extra triangles!
  if (uBackdropMask.y > 0.5 && uCoreOpacity > 0.004) {
    vec2 q = p * (uScale / 0.88);
    float q2 = dot(q, q);
    if (q2 < 0.998) {
      float ndv = sqrt(max(0.0, 1.0 - q2));
      vec3 viewN = vec3(q.x, q.y, ndv);
      vec3 localDir = normalize(vec3(dot(vMvCol0, viewN), dot(vMvCol1, viewN), dot(vMvCol2, viewN)));
      float hCore = localDir.y * 0.5 + 0.5;
      float depCore = uDeployFrac >= 0.995 ? 1.0 : (1.0 - smoothstep(uDeployFrac * 1.15 - 0.14, uDeployFrac * 1.15 + 0.04, hCore));
      if (depCore > 0.005) {
        float depthBand = pow(1.0 - ndv, 1.75) * smoothstep(0.02, 0.35, ndv);
        float w1 = sin(localDir.x * 5.2 + localDir.z * 4.1 + uCycleTime * 0.85) * cos(localDir.y * 4.8 - uCycleTime * 0.65);
        float w2 = smoothValueNoise(vec2(localDir.x * 3.4 - localDir.z * 2.6 + uCycleTime * 0.38, localDir.y * 3.6 + uCycleTime * 0.30));
        float swirl = clamp(0.46 + w1 * 0.28 + (w2 - 0.5) * 0.54, 0.0, 1.0);
        float filaments = smoothstep(0.42, 0.82, swirl);

        vec3 col = mix(uColorPrimary, uColorMid, smoothstep(0.25, 0.78, swirl) * uRimBlend);
        col = mix(col, uColorGrid, filaments * 0.48);
        col = mix(col, uColorRim, pow(1.0 - ndv, 2.5) * 0.55 * uRimBlend);

        float val = (0.16 + filaments * 0.36) * depthBand * uCoreOpacity * depCore * (0.78 + 0.25 * uGlowIntensity) * uIntensity;
        totalRgb += softHighlightShoulder(col * val);
      }
    }
  }

  if (totalRgb.r + totalRgb.g + totalRgb.b < 0.002) discard;
  gl_FragColor = vec4(totalRgb, 1.0);
}
`;
	const HEX_ARMOR_VERT = `
attribute vec3 aTileCenter;
attribute vec3 aTileSeed;
attribute vec3 aTileAxis;
attribute vec2 aEdgeUv;
attribute vec2 aLocalXY;

uniform float uCycleTime;
uniform float uDeployFrac;
uniform float uSustainAge;
uniform float uShatterFrac;
uniform float uReleaseFrac;
uniform float uPreShake;
uniform float uDriftAmp;
uniform float uDriftSpeed;
uniform float uShatterForce;
uniform vec3  uShatterOrigin;
uniform float uIntegrity;
uniform float uFlickerRate;
uniform float uLightningIntensity;
uniform float uElectricEnv;
uniform float uHasActiveHit;
uniform float uRadius;
uniform vec3  uHitDirs[4];
uniform float uHitAges[4];
uniform float uHitStrengths[4];

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vUnitDir;
varying vec2 vEdgeUv;
varying vec2 vLocalXY;
varying vec3 vTileSeed;
varying float vAlphaScale;
varying float vIgniteFlash;
varying float vCrackHeat;
varying float vShatterT;
varying float vHitPulse;
varying float vVoltFlash;

${GLSL_COMMON}

void main() {
  TileKinetic tk = evalGoldbergTile(
    position, aTileCenter, aTileSeed, aTileAxis,
    uCycleTime, uDeployFrac, uSustainAge, uShatterFrac, uReleaseFrac,
    uPreShake, uDriftAmp, uDriftSpeed, uShatterForce, uShatterOrigin, uIntegrity,
    uFlickerRate, uLightningIntensity, uElectricEnv, uHasActiveHit, uHitDirs, uHitAges, uHitStrengths
  );
  vec3 scaledPos = tk.worldLocalPos * uRadius;
  vec4 wp = modelMatrix * vec4(scaledPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * tk.tileNormal);
  vUnitDir = aTileCenter;
  vEdgeUv = aEdgeUv;
  vLocalXY = aLocalXY;
  vTileSeed = aTileSeed;
  vAlphaScale = tk.alphaScale;
  vIgniteFlash = tk.igniteFlash;
  vCrackHeat = tk.crackHeat;
  vShatterT = tk.shatterFrac;
  vHitPulse = tk.hitPulse;
  vVoltFlash = tk.voltArcFlash;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const HEX_ARMOR_FRAG = `
uniform float uCycleTime;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform float uIsBackPass;
uniform float uIntegrity;
uniform float uArmorGlassOn;     // 1.0 = render glass fill, 0.0 = isolate frames only
uniform vec2  uFrameLayerMask;   // x = outer hexGridWireframe, y = innerNestedHexLines
uniform vec3  uColorCore;
uniform vec3  uColorPrimary;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vUnitDir;
varying vec2 vEdgeUv;
varying vec2 vLocalXY;
varying vec3 vTileSeed;
varying float vAlphaScale;
varying float vIgniteFlash;
varying float vCrackHeat;
varying float vShatterT;
varying float vHitPulse;
varying float vVoltFlash;

${GLSL_COMMON}

void main() {
  if (vAlphaScale < 0.004) discard;

  float burnBand = 0.0;
  float dissolveFade = 1.0;
  float inSh = step(0.05, vShatterT);
  if (vShatterT > 0.05) {
    if (vShatterT > 0.725) discard;
    float nVal = fbmSmooth(vLocalXY * 2.15 + vec2(vTileSeed.x * 11.3, vTileSeed.y * 7.9));
    float sweep = dot(normalize(vec2(vTileSeed.x - 0.5, vTileSeed.y - 0.5) + vec2(0.01, 0.0)), vLocalXY) * 0.16;
    float progress = (vShatterT - 0.05) / 0.82;
    float metric = progress * 1.48 + sweep - nVal * 0.52;
    if (metric > 0.58) discard;
    burnBand = smoothstep(0.28, 0.56, metric);
    dissolveFade = 1.0 - smoothstep(0.46, 0.58, metric);
  }

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 1.38);
  float rimHot = pow(1.0 - ndv, 2.70);
  float edgeR = clamp(vEdgeUv.x, 0.0, 1.0);

  // Shared Low-HP damage state (computed ONCE for both glass & fused hex frames; 0 ALU when HP > 58%!)
  float lowHpUrgency = 0.0;
  float dmgMask = 0.0;
  float shortDimGlass = 1.0;
  float shortDimFrame = 1.0;
  vec3 criticalTint = vec3(0.0);
  if (uIntegrity < 0.58) {
    lowHpUrgency = 1.0 - smoothstep(0.0, 0.58, uIntegrity);
    dmgMask = smoothstep(uIntegrity - 0.08, uIntegrity + 0.12, vTileSeed.x) * lowHpUrgency;
    float shortTick = hash11(floor(uCycleTime * 15.0) * 1.37 + vTileSeed.x * 89.0);
    shortDimGlass = mix(1.0, 0.14, step(0.62, shortTick) * dmgMask);
    shortDimFrame = mix(1.0, 0.12, step(0.60, shortTick) * dmgMask);
    criticalTint = mix(uColorRim * 1.18, uColorMid * 0.72, 0.28);
  }

  vec3 rimTint = mix(uColorGrid, uColorRim, uRimBlend);
  vec3 warmPeachGlint = mix(rimTint, uColorCore, 0.24 * uRimBlend);

  // A) Translucent Glass Hex Armor Fill
  vec3 premulGlass = vec3(0.0);
  float glassAlpha = 0.0;
  if (uArmorGlassOn > 0.5 && vShatterT < 0.605) {
    float caustic = 0.50
      + 0.28 * sin(vUnitDir.x * 9.5 + uCycleTime * 1.05) * cos(vUnitDir.y * 9.5 - vUnitDir.z * 6.2 - uCycleTime * 0.78)
      + 0.22 * sin((vUnitDir.y + vUnitDir.z) * 13.5 + uCycleTime * 0.68);
    float scanPhase = fract(vUnitDir.y * 0.48 - uCycleTime * 0.36 + vUnitDir.x * 0.22);
    float scanWave = smoothstep(0.0, 0.14, scanPhase) * (1.0 - smoothstep(0.14, 0.32, scanPhase));
    float tileBreath = 0.84 + 0.22 * sin(uCycleTime * 2.6 + vTileSeed.x * 19.0 + vUnitDir.y * 4.5);
    float centerGemSheen = (1.0 - edgeR * 0.65) * (0.20 + caustic * 0.18);

    vec3 midTint = mix(mix(uColorPrimary, uColorGrid, 0.52), uColorMid, uRimBlend);
    vec3 centerGlass = mix(uColorPrimary * 1.18, mix(uColorPrimary, uColorGrid, 0.45), smoothstep(0.15, 0.92, edgeR) + centerGemSheen);
    vec3 baseGlass = mix(centerGlass, midTint * 1.15, smoothstep(0.10, 0.52, fresnel));
    baseGlass = mix(baseGlass, mix(rimTint, warmPeachGlint, 0.45) * 1.24, smoothstep(0.36, 0.78, fresnel));
    if (dmgMask > 0.001) {
      baseGlass = mix(baseGlass, criticalTint, clamp(dmgMask * 0.88, 0.0, 0.92)) * shortDimGlass;
    }

    float innerBevel = smoothstep(0.76, 0.96, edgeR);
    float shatterEdgeFade = mix(1.0, smoothstep(0.10, 0.36, ndv), inSh);
    float shatterGrazingFade = mix(1.0, smoothstep(0.16, 0.42, ndv), inSh);
    float edgeGlow = smoothstep(0.86, 1.0, edgeR) * shatterEdgeFade;
    vec3 borderCol = mix(uColorGrid, mix(warmPeachGlint, uColorCore, 0.32), smoothstep(0.20, 0.72, fresnel) * uRimBlend);
    if (dmgMask > 0.001) {
      borderCol = mix(borderCol, criticalTint * 1.15, clamp(dmgMask * 0.85, 0.0, 0.92));
    }

    vec3 col = baseGlass * tileBreath * (0.94 + scanWave * 0.28 + caustic * 0.14 + vTileSeed.z * 0.10);
    col = mix(col, borderCol * (1.12 + uGlowIntensity * 0.18), innerBevel * 0.50);
    col += borderCol * edgeGlow * (0.44 + uGlowIntensity * 0.22);
    col += mix(warmPeachGlint, uColorCore, 0.38) * rimHot * (0.36 + uGlowIntensity * 0.28);

    if (vShatterT > 0.05) {
      float emberHeat = smoothstep(0.20, 0.60, vShatterT);
      vec3 emberCol = mix(uColorGrid, rimTint, 0.55 * uRimBlend) * 1.38;
      col = mix(col, emberCol, emberHeat * 0.72);
      col += mix(rimTint, uColorCore, 0.18) * burnBand * 1.15;
    }

    col += mix(uColorGrid, uColorCore, 0.40) * (vVoltFlash * 0.48);
    vec3 hitTint = mix(uColorGrid, uColorRim, 0.42 * uRimBlend);
    col += mix(uColorGrid, uColorCore, 0.46) * (vIgniteFlash * 0.68 + vCrackHeat * 0.48);
    col += mix(hitTint, uColorCore, 0.20) * (vHitPulse * 0.34);

    float passMul = mix(1.0, 0.64, uIsBackPass);
    col = softHighlightShoulder(col * uIntensity * passMul);

    float baseAlpha = mix(0.35, 0.76, fresnel) + edgeGlow * 0.16 + vIgniteFlash * 0.18 + vHitPulse * 0.10 + vVoltFlash * 0.12 + burnBand * 0.24;
    float lateExitFade = vShatterT > 0.42 ? (1.0 - smoothstep(0.42, 0.60, vShatterT)) : 1.0;
    glassAlpha = clamp(baseAlpha * mix(0.90, 0.46, uIsBackPass) * vAlphaScale * dissolveFade * lateExitFade * shatterGrazingFade, 0.0, 0.92);
    premulGlass = col * glassAlpha;
  }

  // B) Procedurally Fused Outer Hex Grid + Inner Nested Hex Wireframes (exact polygonal barycentric bands!)
  vec3 frameEmissive = vec3(0.0);
  float outerBand = uFrameLayerMask.x > 0.5 && edgeR > 0.934 ? (1.0 - abs(clamp((edgeR - 0.936) / 0.064, 0.0, 1.0) * 2.0 - 1.0)) : 0.0;
  float innerBand = uFrameLayerMask.y > 0.5 && edgeR > 0.692 && edgeR < 0.758 ? (1.0 - abs(clamp((edgeR - 0.694) / 0.062, 0.0, 1.0) * 2.0 - 1.0)) : 0.0;
  if (outerBand > 0.005 || innerBand > 0.005) {
    float rimPeak = pow(1.0 - ndv, 2.85);
    float pulseWave = fract(vUnitDir.y * 0.52 - uCycleTime * 0.44 + vUnitDir.z * 0.24);
    float pulseGlow = smoothstep(0.0, 0.10, pulseWave) * (1.0 - smoothstep(0.10, 0.26, pulseWave));

    vec3 frontLine = mix(uColorPrimary, uColorGrid, 0.84);
    vec3 midLine = mix(uColorGrid, uColorMid, 0.65 * uRimBlend);
    vec3 warmEdge = mix(rimTint, uColorCore, 0.22 * uRimBlend);
    vec3 lineCol = mix(frontLine, midLine, smoothstep(0.10, 0.48, fresnel));
    lineCol = mix(lineCol, warmEdge, smoothstep(0.34, 0.74, fresnel));
    if (lowHpUrgency > 0.001) {
      lineCol = mix(lineCol, uColorRim * 1.26, clamp(lowHpUrgency * 0.48 + dmgMask * 0.78, 0.0, 0.96));
    }
    lineCol = mix(lineCol, uColorCore, clamp(rimPeak * 0.34 + vIgniteFlash * 0.40 + vHitPulse * 0.36 + vVoltFlash * 0.48, 0.0, 0.68));

    float frameDissolve = dissolveFade * (vShatterT > 0.54 ? (1.0 - smoothstep(0.54, 0.72, vShatterT)) : 1.0);
    float burnBoost = burnBand * 0.95;
    float glowFactor = 0.70 + 0.30 * clamp(uGlowIntensity, 0.0, 2.0);
    // Compensate back-pass frame energy for front glass transmission so back honeycomb luminance matches 100%!
    float passFrameAtten = mix(1.0, mix(0.34, 0.48, uArmorGlassOn), uIsBackPass);
    float commonMul = (0.86 + pulseGlow * 0.38 + vIgniteFlash * 0.74 + vHitPulse * 0.62 + vVoltFlash * 0.68 + vCrackHeat * 0.48 + burnBoost)
                    * passFrameAtten * vAlphaScale * frameDissolve * glowFactor * shortDimFrame * uIntensity * 0.88;

    float outerE = 0.0;
    if (outerBand > 0.005) {
      float sharpO = mix(smoothstep(0.16, 0.74, outerBand), smoothstep(0.10, 0.86, outerBand), inSh);
      float haloO = smoothstep(0.0, 0.95, outerBand);
      float stipO = mix(1.0, smoothstep(0.14, 0.44, ndv), inSh);
      outerE = (sharpO * 0.90 + haloO * (0.18 + 0.24 * uGlowIntensity)) * stipO;
    }

    float innerE = 0.0;
    if (innerBand > 0.005) {
      float sharpI = mix(smoothstep(0.18, 0.76, innerBand), smoothstep(0.10, 0.86, innerBand), inSh);
      float haloI = smoothstep(0.0, 0.95, innerBand);
      float stipI = mix(1.0, smoothstep(0.24, 0.54, ndv), inSh);
      innerE = (sharpI * 0.86 + haloI * (0.18 + 0.24 * uGlowIntensity)) * stipI * 0.58;
    }

    frameEmissive = softHighlightShoulder(lineCol * (outerE + innerE) * commonMul);
  }

  vec3 outRgb = premulGlass + frameEmissive;
  if (glassAlpha < 0.002 && outRgb.r + outRgb.g + outRgb.b < 0.002) discard;
  gl_FragColor = vec4(outRgb, glassAlpha);
}
`;
	const SHELL_ENVELOPE_VERT = `
uniform float uRadius;
uniform float uExpand;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position * uRadius * uExpand, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SHELL_ENVELOPE_FRAG = `
uniform float uCycleTime;
uniform float uDeployFrac;
uniform float uSustainAge;
uniform float uAuraOpacity;
uniform float uScanOpacity;
uniform float uHasActiveHit;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform float uPreShake;
uniform vec3  uEnvelopeMask; // x = fresnelAura, y = deployScan, z = impactRipple
uniform vec3  uColorCore;
uniform vec3  uColorPrimary;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;
uniform vec3  uHitDirs[4];
uniform float uHitAges[4];
uniform float uHitStrengths[4];

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalDir;

${GLSL_COMMON}

void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float h = vLocalDir.y * 0.5 + 0.5;

  vec3 totalRgb = vec3(0.0);

  // Layer A: Fresnel Aura Envelope
  if (uEnvelopeMask.x > 0.5 && uAuraOpacity > 0.004) {
    float deployMask = uDeployFrac >= 0.995 ? 1.0 : (1.0 - smoothstep(uDeployFrac * 1.16 - 0.14, uDeployFrac * 1.16 + 0.06, h));
    if (deployMask > 0.005) {
      float outerRim = pow(1.0 - ndv, 2.65);
      float thinPeak = pow(1.0 - ndv, 5.40);
      float breath = 0.92 + 0.08 * sin(uCycleTime * 2.5 + vLocalDir.y * 3.5);
      float prePulse = 1.0 + uPreShake * (0.34 + 0.34 * sin(uCycleTime * 42.0));

      vec3 rimCol = mix(uColorGrid, mix(uColorRim, uColorCore, 0.16), uRimBlend);
      vec3 midCol = mix(uColorPrimary, uColorMid, uRimBlend);
      vec3 col = mix(midCol, rimCol, smoothstep(0.06, 0.50, outerRim));
      col = mix(col, uColorCore, thinPeak * 0.22);

      float g = clamp(uGlowIntensity, 0.0, 2.0);
      float strength = (outerRim * (0.14 + 0.34 * g) + thinPeak * (0.10 + 0.22 * g)) * breath * prePulse * uAuraOpacity * deployMask * uIntensity;
      totalRgb += softHighlightShoulder(col * strength);
    }
  }

  // Layer B: Deploy Scan Wave + subtle Sustain Sweep (early-skips ~80% of pixels outside scan band!)
  if (uEnvelopeMask.y > 0.5 && uScanOpacity > 0.004 && uDeployFrac > 0.005) {
    float deployFront = uDeployFrac * 1.15 - 0.03;
    float sweepCycle = fract(uSustainAge * 0.38);
    float sustainFront = sweepCycle * 1.42 - 0.20;
    bool inBand = (uDeployFrac < 0.995 && (abs(h - deployFront) < 0.15 || (uDeployFrac > 0.83 && h > 0.60)))
               || (uDeployFrac > 0.93 && abs(h - sustainFront) < 0.16);
    if (inBand) {
      float deployBand = exp(-pow((h - deployFront) / 0.042, 2.0)) * (1.0 - smoothstep(0.90, 1.0, uDeployFrac));
      float crownLock = smoothstep(0.84, 0.94, uDeployFrac) * (1.0 - smoothstep(0.94, 1.0, uDeployFrac)) * smoothstep(0.62, 0.98, h) * 0.65;
      float sustainBand = exp(-pow((h - sustainFront) / 0.048, 2.0)) * smoothstep(0.94, 1.0, uDeployFrac) * 0.24;
      float baseBand = deployBand * 1.15 + sustainBand + crownLock;
      if (baseBand > 0.01) {
        float az = atan(vLocalDir.z, vLocalDir.x);
        float hexWeave = 0.45 + 0.55 * pow(abs(sin(az * 6.0 + h * 18.0 - uCycleTime * 8.0)), 1.6);
        float lines = (0.68 + 0.32 * sin(h * 92.0 - uCycleTime * 20.0)) * hexWeave;
        float energy = baseBand * lines;
        float fres = pow(1.0 - ndv, 1.35);
        vec3 col = mix(uColorGrid, mix(uColorRim, uColorCore, 0.48), fres * uRimBlend + deployBand * 0.35);
        totalRgb += softHighlightShoulder(col * energy * (0.80 + 0.24 * uGlowIntensity) * uIntensity * uScanOpacity);
      }
    }
  }

  // Layer C: Impact Ripple Shell (ZERO ALU cost when no hit is active!)
  if (uEnvelopeMask.z > 0.5 && uHasActiveHit > 0.5) {
    vec3 pDir = normalize(vLocalDir);
    float totalEnergy = 0.0;
    float hotCore = 0.0;
    for (int i = 0; i < 4; i++) {
      float age = uHitAges[i];
      float str = uHitStrengths[i];
      if (age >= 0.0 && age < 1.0 && str > 0.001) {
        vec3 hitN = uHitDirs[i];
        float cosAng = clamp(dot(pDir, hitN), -1.0, 1.0);
        float ang = acos(cosAng);
        float waveFront = age * 2.50;
        float ring1 = exp(-pow((ang - waveFront) / (0.052 + age * 0.040), 2.0));
        float ring2 = exp(-pow((ang - waveFront * 0.62) / 0.048, 2.0)) * 0.52;
        vec3 refU = abs(hitN.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 hT = normalize(cross(refU, hitN));
        vec3 hB = cross(hitN, hT);
        float phi = atan(dot(pDir, hB), dot(pDir, hT));
        float c3 = cos(phi * 3.0);
        float c3_2 = c3 * c3;
        float hexStar = c3_2 * c3_2 * c3_2; // exact pow(abs(cos(3*phi)), 6) in 3 multiplies!
        float spot = exp(-pow(ang / 0.22, 2.0)) * (0.55 + 0.75 * hexStar) * (1.0 - smoothstep(0.0, 0.32, age));
        float fade = (1.0 - smoothstep(0.28, 1.0, age)) * str;
        float modHex = 0.80 + 0.20 * sin(ang * 20.0 - age * 28.0);
        totalEnergy += (ring1 * 0.96 + ring2) * modHex * fade + spot * 0.92 * str;
        hotCore += spot * str * 0.55 + ring1 * fade * 0.36;
      }
    }
    if (totalEnergy > 0.008) {
      vec3 tint = mix(uColorGrid, uColorRim, 0.58 * uRimBlend);
      vec3 col = mix(tint, uColorCore, clamp(hotCore * 0.42, 0.0, 0.52));
      totalRgb += softHighlightShoulder(col * totalEnergy * (0.68 + 0.22 * uGlowIntensity) * uIntensity);
    }
  }

  if (totalRgb.r + totalRgb.g + totalRgb.b < 0.002) discard;
  gl_FragColor = vec4(totalRgb, 1.0);
}
`;
	const SURFACE_ACCENTS_VERT = `
attribute vec4 aAccentMeta; // (m0, m1, m2, type: 0 = nodeStar, 1 = meridianRibbon)

uniform float uCycleTime;
uniform float uRadius;
uniform float uDeployFrac;
uniform float uShatterFrac;
uniform float uReleaseFrac;
uniform float uShatterForce;
uniform float uRibbonOpacity;
uniform vec2  uAccentMask; // x = geodesicNodeStars, y = energyMeridianRibbons

varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vVis;

void main() {
  vUv = uv;
  vMeta = aAccentMeta;
  float isRibbon = aAccentMeta.w;
  float layerOn = mix(uAccentMask.x, uAccentMask.y, isRibbon);

  if (layerOn < 0.5) {
    vVis = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  if (isRibbon < 0.5) {
    // Geodesic node stars
    float h = aAccentMeta.z * 0.5 + 0.5;
    float dep = smoothstep(h * 0.65, h * 0.65 + 0.24, uDeployFrac);
    float sh = 1.0 - smoothstep(0.0, 0.42, uShatterFrac);
    float rel = 1.0 - smoothstep(0.0, 0.72, uReleaseFrac);
    vVis = dep * sh * rel;
    if (vVis < 0.005) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec4 wp = modelMatrix * vec4(position * uRadius, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  } else {
    // Energy meridian flow ribbons
    vVis = uRibbonOpacity;
    if (vVis < 0.004) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float expScale = 1.0 + uShatterFrac * 0.65 * uShatterForce;
    vec4 wp = modelMatrix * vec4(position * uRadius * expScale, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
}
`;
	const SURFACE_ACCENTS_FRAG = `
uniform float uCycleTime;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vVis;

${GLSL_COMMON}

void main() {
  if (vVis < 0.005) discard;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

  if (vMeta.w < 0.5) {
    // Geodesic node star
    vec2 p = (vUv - 0.5) * 2.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);
    float ang = atan(p.y, p.x);
    float c3 = cos(ang * 3.0);
    float c3_2 = c3 * c3;
    float star = (c3_2 * c3_2 * c3_2) * exp(-r * 3.6);
    float core = exp(-r2 * 11.5);
    float twinkle = 0.50 + 0.50 * sin(uCycleTime * (2.8 + vMeta.y * 3.4) + vMeta.x * 37.0);
    float fres = pow(1.0 - ndv, 1.4);
    float backAtten = gl_FrontFacing ? 1.0 : 0.30;

    vec3 tint = mix(uColorGrid, uColorRim, smoothstep(0.22, 0.72, fres) * uRimBlend);
    vec3 col = mix(tint, uColorCore, core * 0.65);
    float val = (core * 0.78 + star * 0.68) * twinkle * vVis * backAtten * (0.70 + 0.32 * uGlowIntensity) * uIntensity;
    gl_FragColor = vec4(softHighlightShoulder(col * val), 1.0);
  } else {
    // Energy meridian ribbon
    float edgeWeight = mix(0.28, 1.0, pow(1.0 - ndv, 1.35));
    float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float coreBand = smoothstep(0.15, 0.85, across);
    float flowU = fract(vUv.x * 2.0 - uCycleTime * 0.42 * vMeta.x + vMeta.y);
    float comet = smoothstep(0.0, 0.16, flowU) * (1.0 - smoothstep(0.16, 0.68, flowU));
    float head = smoothstep(0.08, 0.16, flowU) * (1.0 - smoothstep(0.16, 0.25, flowU));

    vec3 baseCol = mix(uColorGrid, mix(uColorMid, uColorRim, vMeta.z), uRimBlend);
    vec3 col = mix(baseCol, uColorCore, head * 0.42);
    float val = coreBand * (comet * 0.82 + head * 0.68) * edgeWeight * (0.82 + 0.28 * uGlowIntensity) * vVis * uIntensity;
    gl_FragColor = vec4(softHighlightShoulder(col * val), 1.0);
  }
}
`;
	const OUTER_ORBIT_VERT = `
attribute vec3 aTileCenter;
attribute vec3 aTileSeed;
attribute vec3 aTileAxis;
attribute vec2 aEdgeUv;
attribute vec2 aLocalXY;

uniform float uCycleTime;
uniform float uDeployFrac;
uniform float uSustainAge;
uniform float uShatterFrac;
uniform float uReleaseFrac;
uniform float uDriftAmp;
uniform float uDriftSpeed;
uniform float uShatterForce;
uniform float uRadius;
uniform vec2  uOrbitMask; // x = floatingRimPlates, y = microHexOutlines

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vEdgeUv;
varying vec2 vLocalXY;
varying vec3 vTileSeed;
varying float vAlphaScale;
varying float vShatterT;
varying float vIsMicro;

${GLSL_COMMON}

void main() {
  float isMicro = step(1.5, aEdgeUv.y);
  vIsMicro = isMicro;
  float layerOn = mix(uOrbitMask.x, uOrbitMask.y, isMicro);
  if (layerOn < 0.5) {
    vAlphaScale = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 dir = aTileCenter; // Unit length at build time
  float standoff = aTileSeed.z;
  vec3 baseCenter = dir * standoff;
  vec3 localOff = position - baseCenter;
  float st = uSustainAge * uDriftSpeed;
  float relShrink = uReleaseFrac > 0.0005 ? (1.0 - smoothstep(0.0, 0.85, uReleaseFrac)) : 1.0;

  if (isMicro < 0.5) {
    // Floating detached rim plate
    float hOrder = dir.y * 0.5 + 0.5;
    float delay = clamp(0.16 + hOrder * 0.42 + aTileSeed.x * 0.14, 0.0, 0.70);
    float depT = uDeployFrac >= 0.999 ? 1.0 : clamp((uDeployFrac - delay) / 0.28, 0.0, 1.0);
    float depEase = depT >= 0.999 ? 1.0 : (1.0 - pow(1.0 - depT, 3.2));
    float depPull = (1.0 - depEase) * -0.14;

    float orbitYaw = st * (0.19 + aTileSeed.y * 0.15) * (aTileSeed.x > 0.5 ? 1.0 : -1.0) * uDriftAmp;
    float orbitPitch = sin(st * 0.68 + aTileSeed.x * 6.28318) * 0.09 * uDriftAmp;
    float cY = cos(orbitYaw), sY = sin(orbitYaw);
    vec3 orbDir = vec3(dir.x * cY + dir.z * sY, dir.y, -dir.x * sY + dir.z * cY);
    vec3 pitchAxis = normalize(vec3(orbDir.z, 0.0, -orbDir.x) + vec3(0.001, 0.0, 0.0));
    orbDir = normalize(rotateAxisAngle(orbDir, pitchAxis, orbitPitch));
    float bob = sin(st * 2.10 + aTileSeed.x * 12.56) * 0.038 * uDriftAmp;

    vec3 rotLocal = vec3(localOff.x * cY + localOff.z * sY, localOff.y, -localOff.x * sY + localOff.z * cY);
    float spinAng = sin(st * 1.45 + aTileSeed.y * 9.0) * 0.16 * uDriftAmp;

    float shT = 0.0;
    vec3 shBlast = vec3(0.0);
    float shShrink = 1.0;
    float shAlpha = 1.0;
    vec3 finalNorm = orbDir;
    if (uShatterFrac > 0.0005) {
      float shDelay = aTileSeed.y * 0.12;
      shT = clamp((uShatterFrac - shDelay) / (1.0 - shDelay), 0.0, 1.0);
      float shEase = 1.0 - pow(1.0 - shT, 2.0);
      shBlast = orbDir * (0.68 + aTileSeed.x * 0.72) * uShatterForce * shEase * 1.22 + vec3(0.0, -0.34 * shT * shT, 0.0);
      spinAng += shT * (4.8 + aTileSeed.x * 5.6);
      shShrink = 1.0 - smoothstep(0.22, 0.86, shT) * 0.84;
      shAlpha = 1.0 - smoothstep(0.36, 0.86, shT);
      finalNorm = rotateAxisAngle(orbDir, aTileAxis, shT * 4.4);
    }
    rotLocal = rotateAxisAngle(rotLocal, aTileAxis, spinAng);

    float finalScale = depEase * shShrink * relShrink;
    vec3 pos = orbDir * (standoff + depPull + bob) + shBlast + rotLocal * finalScale;
    vec4 wp = modelMatrix * vec4(pos * uRadius, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * finalNorm);
    vEdgeUv = aEdgeUv;
    vLocalXY = aLocalXY;
    vTileSeed = aTileSeed;
    vAlphaScale = smoothstep(0.0, 0.30, depT) * shAlpha * relShrink;
    vShatterT = shT;
    gl_Position = projectionMatrix * viewMatrix * wp;
  } else {
    // Orbiting micro pentagon/hexagon wireframe outline
    float depT = uDeployFrac >= 0.999 ? 1.0 : clamp((uDeployFrac - 0.30 - aTileSeed.x * 0.35) / 0.35, 0.0, 1.0);
    float yaw = st * (0.24 + aTileSeed.y * 0.22) * (aTileSeed.x > 0.5 ? 1.0 : -1.0) * uDriftAmp;
    float cY = cos(yaw), sY = sin(yaw);
    vec3 orbDir = vec3(dir.x * cY + dir.z * sY, dir.y, -dir.x * sY + dir.z * cY);
    float bob = sin(st * 2.5 + aTileSeed.x * 15.0) * 0.048 * uDriftAmp;
    vec3 rotOff = vec3(localOff.x * cY + localOff.z * sY, localOff.y, -localOff.x * sY + localOff.z * cY);
    rotOff = rotateAxisAngle(rotOff, aTileAxis, st * 0.9 * (aTileSeed.y - 0.5) * uDriftAmp);

    float shT = clamp(uShatterFrac, 0.0, 1.0);
    vec3 shDisp = vec3(0.0);
    float shScale = 1.0;
    float shAlpha = 1.0;
    if (shT > 0.0005) {
      float shEase = 1.0 - pow(1.0 - shT, 2.0);
      shDisp = orbDir * (0.88 + aTileSeed.x * 0.98) * uShatterForce * shEase * 1.28;
      shScale = 1.0 - smoothstep(0.32, 0.90, shT) * 0.8;
      shAlpha = 1.0 - smoothstep(0.45, 0.94, shT);
    }

    float scale = depT * shScale * relShrink;
    vec3 pos = orbDir * (standoff + bob) + shDisp + rotOff * scale;
    vec4 wp = modelMatrix * vec4(pos * uRadius, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = vec3(0.0, 1.0, 0.0);
    vEdgeUv = aEdgeUv;
    vLocalXY = vec2(0.0);
    vTileSeed = aTileSeed;
    float twinkle = 0.62 + 0.38 * sin(uCycleTime * 3.6 + aTileSeed.x * 31.0);
    vAlphaScale = depT * twinkle * shAlpha * relShrink;
    vShatterT = shT;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
}
`;
	const OUTER_ORBIT_FRAG = `
uniform float uCycleTime;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorPrimary;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vEdgeUv;
varying vec2 vLocalXY;
varying vec3 vTileSeed;
varying float vAlphaScale;
varying float vShatterT;
varying float vIsMicro;

${GLSL_COMMON}

void main() {
  if (vAlphaScale < 0.004) discard;

  if (vIsMicro > 0.5) {
    // Micro pentagon/hexagon wireframe outline (premultiplied chromatic glow!)
    float band = 1.0 - abs(vEdgeUv.x * 2.0 - 1.0);
    float crisp = smoothstep(0.08, 0.72, band);
    vec3 tint = mix(uColorGrid, mix(uColorRim, uColorCore, 0.26), clamp(vTileSeed.y * uRimBlend, 0.0, 1.0));
    float env = crisp * vAlphaScale;
    vec3 emissive = softHighlightShoulder(tint * (0.96 + 0.26 * uGlowIntensity) * uIntensity) * env;
    float outAlpha = clamp(env * 0.86, 0.0, 0.92);
    gl_FragColor = vec4(emissive, outAlpha);
    return;
  }

  // Floating detached rim plate (premultiplied holographic armor shard!)
  float dissolveFade = 1.0;
  float burnBand = 0.0;
  if (vShatterT > 0.08) {
    float nVal = fbmSmooth(vLocalXY * 1.35 + vec2(vTileSeed.x * 9.1, vTileSeed.y * 5.7));
    float metric = (vShatterT - 0.08) / 0.78 * 1.38 - nVal * 0.42;
    if (metric > 0.56) discard;
    burnBand = smoothstep(0.30, 0.54, metric);
    dissolveFade = 1.0 - smoothstep(0.45, 0.56, metric);
  }

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

  float rimVis = 1.0 - smoothstep(0.16, 0.72, ndv);
  float visFactor = max(rimVis, smoothstep(0.02, 0.15, vShatterT) * 0.84);
  if (visFactor < 0.015) discard;

  float edgeR = clamp(vEdgeUv.x, 0.0, 1.0);
  float border = smoothstep(0.75, 0.94, edgeR);
  float innerBevelLine = smoothstep(0.56, 0.62, edgeR) * (1.0 - smoothstep(0.62, 0.68, edgeR)) * 0.42;
  float innerGlow = smoothstep(0.30, 0.92, edgeR);
  float pulse = 0.92 + 0.12 * sin(uCycleTime * 3.1 + vTileSeed.x * 23.0);

  vec3 activeRim = mix(uColorGrid, uColorRim, uRimBlend);
  vec3 warmRim = mix(activeRim, uColorCore, 0.18 * uRimBlend);
  vec3 richCore = mix(uColorPrimary, uColorMid, 0.65 * uRimBlend);
  vec3 glassFill = mix(richCore, warmRim, 0.68 + innerGlow * 0.32);
  vec3 hotBorder = mix(warmRim, uColorCore, 0.58);

  float envAlpha = visFactor * vAlphaScale * dissolveFade;
  float outAlpha = clamp(mix(0.52, 0.95, border * 0.82 + innerGlow * 0.24) * envAlpha, 0.0, 0.96);

  vec3 emissiveFill = glassFill * (0.80 + 0.28 * innerGlow + 0.18 * uGlowIntensity);
  vec3 emissiveRim = hotBorder * (1.16 + 0.26 * uGlowIntensity);
  vec3 col = mix(emissiveFill, emissiveRim, border) + hotBorder * innerBevelLine;
  col += warmRim * pow(1.0 - ndv, 2.2) * (0.24 + 0.18 * uGlowIntensity);
  col += mix(warmRim, uColorCore, 0.48) * burnBand * 0.68;
  col = softHighlightShoulder(col * uIntensity * pulse) * envAlpha;

  gl_FragColor = vec4(col, outAlpha);
}
`;
	const LIGHTNING_ARC_VERT = `
attribute vec3 aBoltTang;
attribute vec3 aBoltSide;
attribute vec3 aBoltNorm;
attribute vec3 aBoltMeta;   // (boltSeed, boltPhase, widthScale)
attribute vec3 aForkMeta;   // (packedType 0..3: orbital*2 + fork, parentAttachU, arcSpan)
attribute vec3 aParentSide; // parent trunk side vector at attachU

uniform float uTime;
uniform float uRadius;
uniform float uDeployFrac;
uniform float uShatterFrac;
uniform float uReleaseFrac;
uniform float uPreShake;
uniform float uIntegrity;
uniform float uFlickerRate;
uniform float uLightningIntensity;
uniform float uElectricEnv;
uniform float uShatterForce;
uniform float uHasActiveHit;
uniform vec2  uLightningMask; // x = surfaceArcLightning, y = orbitalDischargeBolts
uniform vec3  uHitDirs[4];
uniform float uHitAges[4];
uniform float uHitStrengths[4];

varying vec2  vUv;
varying vec3  vMeta;
varying float vStrobeOn;
varying float vOverdrive;
varying float vIsFork;
varying float vIsOrbital;
varying vec3  vWorldPos;
varying vec3  vWorldNormal;

${GLSL_COMMON}

vec2 evalKinkNodes(float u, float segs, float stepId, float bSeed) {
  float s = clamp(u, 0.0, 1.0) * segs;
  float k0 = floor(s);
  float k1 = min(segs, k0 + 1.0);
  float f = fract(s);

  float e0 = sin((k0 / segs) * 3.14159265);
  float e1 = sin((k1 / segs) * 3.14159265);
  float side0 = (hash11(k0 * 17.3 + stepId * 3.7 + bSeed * 113.1) - 0.5) * 2.0 * e0;
  float side1 = (hash11(k1 * 17.3 + stepId * 3.7 + bSeed * 113.1) - 0.5) * 2.0 * e1;
  float rad0 = (hash11(k0 * 23.1 + stepId * 2.9 + bSeed * 83.7) - 0.35) * e0;
  float rad1 = (hash11(k1 * 23.1 + stepId * 2.9 + bSeed * 83.7) - 0.35) * e1;

  return vec2(mix(side0, side1, f), mix(rad0, rad1, f));
}

void main() {
  vUv = uv;
  vMeta = aBoltMeta;
  float isOrbital = step(1.5, aForkMeta.x);
  float isFork = mod(aForkMeta.x, 2.0);
  vIsOrbital = isOrbital;
  vIsFork = isFork;

  float layerOn = mix(uLightningMask.x, uLightningMask.y, isOrbital);
  if (layerOn < 0.5 || uLightningIntensity < 0.005 || uElectricEnv < 0.005) {
    vStrobeOn = 0.0;
    vOverdrive = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Strictly monotonic high-frequency electric strobe clock (pre-wrapped on CPU for mobile WebGL1 mediump safety!)
  float baseHz = mix(18.0, 22.0, isOrbital) * uFlickerRate;
  float stepId = floor(uTime * baseHz + aBoltMeta.y * 23.0);

  float rollA = hash11(stepId * 1.17 + aBoltMeta.x * 131.7 + isOrbital * 19.3);
  float rollB = hash11(stepId * 2.41 + aBoltMeta.y * 89.3 + 7.1);
  float microTick = hash11(floor(uTime * baseHz * 2.0) * 0.91 + aBoltMeta.x * 73.0);

  vec3 unitP = normalize(position);
  float hitBoost = 0.0;
  if (uHasActiveHit > 0.5) {
    for (int i = 0; i < 4; i++) {
      if (uHitAges[i] >= 0.0 && uHitAges[i] < 0.70 && uHitStrengths[i] > 0.01) {
        float prox = smoothstep(0.42, 0.94, dot(unitP, uHitDirs[i]));
        hitBoost += prox * (1.0 - uHitAges[i] / 0.70) * uHitStrengths[i];
      }
    }
  }

  float shatterBoost = (1.0 - smoothstep(0.0, 0.62, uShatterFrac)) * step(0.001, uShatterFrac) * 0.58;
  float actBoost = clamp(uPreShake * 0.52 + (1.0 - uIntegrity) * 0.30 + hitBoost * 0.55 + shatterBoost, 0.0, 0.78);
  float threshold = max(0.16, 0.58 - actBoost * 0.44);

  float parentOn = step(threshold, rollA) * step(0.16, microTick);
  float forkGate = mix(1.0, step(0.26, hash11(stepId * 3.1 + aBoltMeta.x * 41.0)), isFork);
  float isOn = parentOn * forkGate;
  float isOver = step(0.80 - actBoost * 0.24, rollA) * isOn;

  float h = unitP.y * 0.5 + 0.5;
  float deployMask = uDeployFrac >= 0.995 ? 1.0 : (1.0 - smoothstep(uDeployFrac * 1.18 - 0.14, uDeployFrac * 1.18 + 0.08, h));
  float shT = clamp(uShatterFrac, 0.0, 1.0);
  float shEnv = 1.0 - smoothstep(0.46, 0.62, shT);
  float relEnv = 1.0 - smoothstep(0.0, 0.45, uReleaseFrac);

  float finalOn = isOn * deployMask * shEnv * relEnv * uElectricEnv;
  vStrobeOn = finalOn * (0.82 + 0.42 * rollB + isOver * 0.50);
  vOverdrive = isOver;

  if (finalOn < 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float snapYaw = (hash11(stepId * 0.63 + aBoltMeta.x * 57.1) - 0.5) * 0.58;
  float snapPitch = (hash11(stepId * 1.31 + aBoltMeta.y * 41.9) - 0.5) * 0.36;
  float cy = cos(snapYaw), sy = sin(snapYaw);
  float cp = cos(snapPitch), sp = sin(snapPitch);
  // Inline fused Yaw -> Pitch rotation (4x faster than 8 rotateAxisAngle calls!)
  vec3 pBase = vec3(position.x * cy + position.z * sy, position.y, -position.x * sy + position.z * cy);
  pBase = vec3(pBase.x, pBase.y * cp - pBase.z * sp, pBase.y * sp + pBase.z * cp);
  vec3 tVec = vec3(aBoltTang.x * cy + aBoltTang.z * sy, aBoltTang.y, -aBoltTang.x * sy + aBoltTang.z * cy);
  tVec = normalize(vec3(tVec.x, tVec.y * cp - tVec.z * sp, tVec.y * sp + tVec.z * cp));
  vec3 sVec = vec3(aBoltSide.x * cy + aBoltSide.z * sy, aBoltSide.y, -aBoltSide.x * sy + aBoltSide.z * cy);
  sVec = normalize(vec3(sVec.x, sVec.y * cp - sVec.z * sp, sVec.y * sp + sVec.z * cp));
  vec3 pS = aParentSide + vec3(0.0001, 0.0, 0.0);
  vec3 pSideRot = vec3(pS.x * cy + pS.z * sy, pS.y, -pS.x * sy + pS.z * cy);
  pSideRot = normalize(vec3(pSideRot.x, pSideRot.y * cp - pSideRot.z * sp, pSideRot.y * sp + pSideRot.z * cp));
  vec3 nVec = normalize(pBase);

  float zigAmp = mix(0.056, 0.072, isOrbital) * (1.0 + shT * 0.80);
  float radAmp = mix(0.024, 0.042, isOrbital);
  float u = uv.x;
  float shPush = shT * (0.72 + aBoltMeta.x * 0.80) * uShatterForce;

  vec2 pAttachKink = evalKinkNodes(aForkMeta.y, 7.0, stepId, aBoltMeta.x) * isFork;
  vec3 parentWeldAtU = (pSideRot * (pAttachKink.x * zigAmp) + nVec * (pAttachKink.y * radAmp)) * (1.0 - u);

  float segCount = mix(7.0, 4.0, isFork);
  float ownSeed = aBoltMeta.x + isFork * 0.41;
  float ownAmp = mix(1.0, 0.62, isFork);

  vec2 kCur = evalKinkNodes(u, segCount, stepId, ownSeed);
  vec3 dispCur = parentWeldAtU + sVec * (kCur.x * zigAmp * ownAmp) + nVec * (kCur.y * radAmp * ownAmp + shPush);

  float du = 0.02;
  float u0 = max(0.0, u - du);
  float u1 = min(1.0, u + du);
  vec2 k0 = evalKinkNodes(u0, segCount, stepId, ownSeed);
  vec2 k1 = evalKinkNodes(u1, segCount, stepId, ownSeed);
  vec3 w0 = (pSideRot * (pAttachKink.x * zigAmp) + nVec * (pAttachKink.y * radAmp)) * (1.0 - u0);
  vec3 w1 = (pSideRot * (pAttachKink.x * zigAmp) + nVec * (pAttachKink.y * radAmp)) * (1.0 - u1);
  vec3 pos0 = pBase + tVec * ((u0 - u) * aForkMeta.z) + w0 + sVec * (k0.x * zigAmp * ownAmp) + nVec * (k0.y * radAmp * ownAmp + shPush);
  vec3 pos1 = pBase + tVec * ((u1 - u) * aForkMeta.z) + w1 + sVec * (k1.x * zigAmp * ownAmp) + nVec * (k1.y * radAmp * ownAmp + shPush);
  vec3 realTang = normalize(pos1 - pos0 + vec3(0.0001, 0.0, 0.0));

  vec4 wpCenter = modelMatrix * vec4((pBase + dispCur) * uRadius, 1.0);
  vec3 worldRealTang = normalize(mat3(modelMatrix) * realTang);
  vec3 worldNormVec = normalize(mat3(modelMatrix) * nVec);
  vec3 toCam = normalize(cameraPosition - wpCenter.xyz);
  vec3 rawBill = cross(toCam, worldRealTang);
  vec3 fallbackBill = cross(worldNormVec, worldRealTang);
  float billLen = length(rawBill);
  vec3 billSide = normalize(mix(fallbackBill, rawBill, smoothstep(0.06, 0.22, billLen)) + vec3(0.0001, 0.0, 0.0));

  float trunkTaper = pow(max(0.0, sin(u * 3.14159265)), 0.65);
  float forkTaper = (1.0 - u) * 0.88 + 0.12;
  float taper = mix(trunkTaper, forkTaper, isFork) * (1.0 + isOver * 0.28);
  float halfW = aBoltMeta.z * uRadius * taper;
  vec3 finalWorld = wpCenter.xyz + billSide * (uv.y * halfW);

  vWorldPos = finalWorld;
  vWorldNormal = worldNormVec;
  gl_Position = projectionMatrix * viewMatrix * vec4(finalWorld, 1.0);
}
`;
	const LIGHTNING_ARC_FRAG = `
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uLightningIntensity;
uniform float uRimBlend;
uniform float uIntegrity;
uniform vec3  uColorCore;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec2  vUv;
varying vec3  vMeta;
varying float vStrobeOn;
varying float vOverdrive;
varying float vIsFork;
varying float vIsOrbital;
varying vec3  vWorldPos;
varying vec3  vWorldNormal;

${GLSL_COMMON}

void main() {
  if (vStrobeOn < 0.01) discard;

  float across = abs(vUv.y);
  float a2 = across * across;
  float coreSpine = exp(-a2 * 24.0);
  float plasmaSheath = exp(-a2 * 3.8);
  float edgeMask = 1.0 - smoothstep(0.76, 1.0, across);
  float tipFade = mix(
    smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x)),
    1.0 - smoothstep(0.86, 1.0, vUv.x),
    vIsFork
  );

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 1.35);

  vec3 boltHue = mix(uColorGrid, mix(uColorMid, uColorRim, 0.65 + vIsOrbital * 0.30), smoothstep(0.18, 0.72, fres + vIsOrbital * 0.38) * uRimBlend);
  if (uIntegrity < 0.45) {
    float lowHpWarn = 1.0 - smoothstep(0.0, 0.45, uIntegrity);
    boltHue = mix(boltHue, uColorRim * 1.35, lowHpWarn * 0.75);
  }

  float env = edgeMask * tipFade * clamp(vStrobeOn, 0.0, 1.45) * clamp(uLightningIntensity, 0.0, 2.0);
  if (env < 0.04) discard;
  float softGate = smoothstep(0.04, 0.14, env);
  vec3 rgb = mix(boltHue * (1.18 + 0.32 * uGlowIntensity), uColorCore * 1.28, clamp(coreSpine * (0.76 + vOverdrive * 0.16), 0.0, 0.90));
  vec3 emissive = softHighlightShoulder(rgb * (coreSpine * 1.02 + plasmaSheath * (0.48 + 0.20 * uGlowIntensity)) * env * softGate * uIntensity);
  float outAlpha = clamp((plasmaSheath * 0.68 + coreSpine * 0.30) * env * softGate, 0.0, 0.94);

  gl_FragColor = vec4(emissive, outAlpha);
}
`;
	const FRACTURE_WEB_VERT = `
attribute vec3 aMeta;
uniform float uRadius;
uniform float uShatterFrac;
varying vec2 vUv;
varying vec3 vMeta;

void main() {
  vUv = uv;
  vMeta = aMeta;
  float push = 1.0 + uShatterFrac * 0.16;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position * uRadius * push, 1.0);
}
`;
	const FRACTURE_WEB_FRAG = `
uniform float uCycleTime;
uniform float uPreShake;
uniform float uShatterFrac;
uniform float uIntegrity;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorGrid;
uniform vec3  uColorRim;

varying vec2 vUv;
varying vec3 vMeta;

${GLSL_COMMON}

void main() {
  float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float spine = smoothstep(0.45, 0.92, across);
  float halo = smoothstep(0.02, 0.82, across);

  float lowHpWarn = 1.0 - smoothstep(0.0, 0.48, uIntegrity);
  float integrityCrack = lowHpWarn * step(vMeta.x, (1.0 - uIntegrity) * 0.92) * 0.82;
  float preWarn = uPreShake * smoothstep(vMeta.x * 0.62, 1.0, uPreShake) * (0.58 + 0.42 * sin(uCycleTime * 48.0 + vMeta.x * 27.0));
  float shatterSnap = smoothstep(0.0, 0.03, uShatterFrac) * (1.0 - smoothstep(0.08, 0.17, uShatterFrac));
  float growMask = smoothstep(vMeta.y * 0.85, vMeta.y * 0.85 + 0.15, max(uPreShake, uShatterFrac * 10.0 + (1.0 - uIntegrity)));

  float energy = max(max(integrityCrack, preWarn), shatterSnap * 1.25) * growMask * (halo * 0.50 + spine * 0.78);
  if (energy < 0.008) discard;

  vec3 crackTint = mix(uColorGrid, uColorRim, 0.82 * uRimBlend);
  crackTint = mix(crackTint, uColorRim * 1.42, lowHpWarn * 0.80);
  float coreMix = mix(0.42, 0.78, shatterSnap);
  vec3 col = mix(crackTint, uColorCore, clamp(spine * coreMix + shatterSnap * 0.22, 0.0, 0.88));
  gl_FragColor = vec4(softHighlightShoulder(col * energy * (0.90 + 0.28 * uGlowIntensity) * uIntensity), 1.0);
}
`;
	const SHATTER_BLAST_VERT = `
uniform float uRadius;
uniform float uShatterFrac;
uniform float uShatterForce;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 d = normalize(position);
  vLocalDir = d;
  float t = clamp(uShatterFrac / 0.22, 0.0, 1.0);
  float ease = 1.0 - pow(1.0 - t, 3.0);
  float az = atan(d.z, d.x);
  float spikes = sin(az * 7.0 + d.y * 9.0) * cos(d.y * 11.0 - az * 5.0) * 0.14 * ease;
  float rScale = (mix(0.98, 1.46 * uShatterForce, ease) + spikes) * uRadius;
  vec4 wp = modelMatrix * vec4(d * rScale, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SHATTER_BLAST_FRAG = `
uniform float uCycleTime;
uniform float uShatterFrac;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorGrid;
uniform vec3  uColorRim;

varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_COMMON}

void main() {
  float t = clamp(uShatterFrac / 0.22, 0.0, 1.0);
  if (t <= 0.001 || t >= 0.995) discard;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float rim = pow(1.0 - ndv, 4.6);
  if (rim < 0.015) discard;

  float az = atan(vLocalDir.z, vLocalDir.x);
  float n1 = fbmSmooth(vec2(az * 4.2 + uCycleTime * 3.2, vLocalDir.y * 6.5 - t * 5.0));
  float n2 = smoothValueNoise(vec2(az * 9.5 - t * 6.0, vLocalDir.y * 12.0));
  float tear = smoothstep(0.38 + t * 0.48, 0.72 + t * 0.26, n1 * 0.72 + n2 * 0.28);
  if (tear < 0.02) discard;

  float env = smoothstep(0.0, 0.08, t) * pow(1.0 - t, 1.75);
  vec3 col = mix(uColorGrid, uColorRim, clamp(n2 * 1.15 * uRimBlend, 0.0, 1.0));
  col = mix(col, uColorCore, smoothstep(0.55, 0.95, tear) * (1.0 - t) * 0.55);

  float energy = rim * tear * env * (0.95 + 0.30 * uGlowIntensity) * uIntensity;
  vec3 emissive = softHighlightShoulder(col * energy);
  float outAlpha = clamp(energy * 0.85, 0.0, 0.88);
  gl_FragColor = vec4(emissive, outAlpha);
}
`;
	const SHOCK_RING_VERT = `
attribute vec3 aMeta;
uniform float uShatterRadius;
uniform float uShatterFrac;
varying vec2 vUv;
varying vec3 vMeta;

void main() {
  vUv = uv;
  vMeta = aMeta;
  float speedMul = aMeta.x < 0.5 ? 1.78 : (aMeta.x < 1.5 ? 1.55 : 1.38);
  float t = clamp(uShatterFrac * speedMul, 0.0, 1.0);
  float ease = 1.0 - pow(1.0 - t, 2.9);
  float rScale = mix(0.56, 1.02, ease) * uShatterRadius;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position * rScale, 1.0);
}
`;
	const SHOCK_RING_FRAG = `
uniform float uShatterFrac;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec2 vUv;
varying vec3 vMeta;

${GLSL_COMMON}

void main() {
  float speedMul = vMeta.x < 0.5 ? 1.78 : (vMeta.x < 1.5 ? 1.55 : 1.38);
  float t = clamp(uShatterFrac * speedMul, 0.0, 1.0);
  if (t <= 0.001 || t >= 0.995) discard;

  float radial = vUv.y;
  float frontSharp = smoothstep(0.80, 0.94, radial) * (1.0 - smoothstep(0.94, 1.0, radial));
  float trailSoft = smoothstep(0.58, 0.88, radial) * (1.0 - smoothstep(0.90, 1.0, radial)) * 0.24;
  float hexRipple = 0.72 + 0.28 * sin(vUv.x * 37.699 + vMeta.x * 2.1 - t * 18.0) * (0.75 + 0.25 * cos(vUv.x * 75.398 + t * 28.0));
  float env = smoothstep(0.0, 0.05, t) * pow(1.0 - t, 1.25);

  float energy = (frontSharp * 1.08 + trailSoft) * hexRipple * env;
  vec3 r0 = mix(uColorGrid, uColorMid, 0.20 * uRimBlend);
  vec3 r1 = mix(uColorGrid, uColorRim, uRimBlend);
  vec3 r2 = mix(uColorGrid, uColorMid, 0.75 * uRimBlend);
  vec3 pureHue = vMeta.x < 0.5 ? r0 : (vMeta.x < 1.5 ? r1 : r2);

  vec3 col = mix(pureHue * 1.30, mix(pureHue, uColorCore, 0.50), frontSharp * (1.0 - t * 0.35));
  vec3 emissive = softHighlightShoulder(col * (1.08 + 0.28 * uGlowIntensity) * uIntensity) * energy;
  float outAlpha = clamp(energy * 0.86, 0.0, 0.92);
  gl_FragColor = vec4(emissive, outAlpha);
}
`;
	const SHATTER_FLASH_VERT = `
uniform float uRadius;
uniform float uShatterFrac;
varying vec2 vUv;

void main() {
  vUv = uv;
  float worldScale = length(modelViewMatrix[0].xyz);
  float t = clamp(uShatterFrac / 0.26, 0.0, 1.0);
  float grow = mix(0.45, 1.48, 1.0 - pow(1.0 - t, 3.0));
  vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mvCenter.xy += (uv - 0.5) * 2.0 * uRadius * worldScale * grow;
  gl_Position = projectionMatrix * mvCenter;
}
`;
	const SHATTER_FLASH_FRAG = `
uniform float uShatterFrac;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec2 vUv;

${GLSL_COMMON}

void main() {
  float t = clamp(uShatterFrac / 0.26, 0.0, 1.0);
  if (t <= 0.001 || t >= 0.995) discard;

  vec2 p = (vUv - 0.5) * 2.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);

  float ang = atan(p.y, p.x);
  float heroSpikes = pow(abs(cos(ang * 3.0 + 0.22)), 9.0) * 0.72;
  float fineRays = pow(abs(cos(ang * 6.0 - 0.35)), 14.0) * 0.42 + pow(abs(cos(ang * 9.0 + 0.7)), 18.0) * 0.22;
  float core = exp(-r2 * 11.5);
  float rayMask = exp(-r * 2.6) * (heroSpikes + fineRays) * (1.0 - smoothstep(0.74, 1.0, r));
  float env = smoothstep(0.0, 0.06, t) * pow(1.0 - t, 2.25);

  vec3 rayHue = mix(uColorGrid, mix(uColorMid, uColorRim, smoothstep(0.18, 0.75, r)), uRimBlend);
  vec3 col = mix(rayHue, uColorCore, clamp(core * 0.72 + heroSpikes * 0.22, 0.0, 0.80));
  float val = (core * 0.56 + rayMask * 0.82) * env * (0.76 + 0.26 * uGlowIntensity) * uIntensity;
  gl_FragColor = vec4(softHighlightShoulder(col * val), 1.0);
}
`;
	const SPLINTER_VERT = `
attribute vec3 aTileCenter;
attribute vec3 aTileSeed;
attribute vec3 aTileAxis;

uniform float uRadius;
uniform float uShatterFrac;
uniform float uShatterForce;
uniform float uDensity;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSeed;
varying float vAlpha;

${GLSL_COMMON}

void main() {
  if (aTileSeed.z > uDensity || uShatterFrac <= 0.001) {
    vAlpha = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float delay = aTileSeed.y * 0.14;
  float t = clamp((uShatterFrac - delay) / (1.0 - delay), 0.0, 1.0);
  float ease = 1.0 - pow(1.0 - t, 1.95);

  vec3 dir = normalize(aTileCenter);
  float speed = (0.78 + aTileSeed.x * 1.05) * uShatterForce;
  vec3 disp = dir * speed * ease * 1.42 + vec3(0.0, -0.70 * t * t, 0.0);

  float spin = t * (7.5 + aTileSeed.x * 8.8);
  float cS = cos(spin), sS = sin(spin);
  vec3 rotLocal = rotateAxisCS(position, aTileAxis, cS, sS);
  vec3 rotNorm = rotateAxisCS(normal, aTileAxis, cS, sS);
  float shrink = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.48, 0.96, t));

  vec3 pos = (aTileCenter + disp + rotLocal * shrink) * uRadius;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * rotNorm);
  vSeed = aTileSeed;
  vAlpha = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.56, 0.96, t));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
	const SPLINTER_FRAG = `
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorPrimary;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSeed;
varying float vAlpha;

${GLSL_COMMON}

void main() {
  if (vAlpha < 0.005) discard;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;

  vec3 L = vec3(0.40825, 0.77114, 0.49897); // Pre-normalized normalize(vec3(0.45, 0.85, 0.55))!
  float diff = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  vec3 H = normalize(L + V);
  float nh = clamp(dot(N, H), 0.0, 1.0);
  float nh2 = nh * nh;
  float nh4 = nh2 * nh2;
  float nh8 = nh4 * nh4;
  float spec = nh8 * nh8; // Exact pow(nh, 16) in 4 multiplies!
  float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.60);

  vec3 baseHue = mix(uColorGrid, mix(uColorMid, uColorRim, vSeed.y), clamp(vSeed.x * 1.15 * uRimBlend, 0.0, 1.0));
  vec3 col = baseHue * (0.84 + 0.48 * diff);
  col += mix(uColorGrid, uColorRim, uRimBlend * 0.72) * fres * (0.86 + 0.28 * uGlowIntensity);
  col += uColorCore * spec * 0.78;
  col *= uIntensity;
  col = softHighlightShoulder(col);

  float alpha = clamp(mix(0.56, 0.90, clamp(fres + spec * 0.45, 0.0, 1.0)) * vAlpha, 0.0, 0.92);
  gl_FragColor = vec4(col, alpha);
}
`;
	const SPARKS_VERT = `
attribute vec3 aDir;
attribute vec3 aSeed;

uniform float uCycleTime;
uniform float uRadius;
uniform float uDeployFrac;
uniform float uSustainAge;
uniform float uShatterFrac;
uniform float uReleaseFrac;
uniform float uShatterForce;
uniform float uDriftAmp;
uniform float uDriftSpeed;
uniform float uDensity;

varying vec2 vUv;
varying vec3 vSeed;
varying float vAlpha;
varying float vIsBurst;

${GLSL_COMMON}

void main() {
  if (aSeed.z > uDensity) {
    vAlpha = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vUv = uv;
  vSeed = aSeed;

  vec3 dir = aDir;
  float isShatter = step(0.001, uShatterFrac);
  vIsBurst = isShatter;

  float st = uSustainAge * uDriftSpeed;
  float orbitYaw = st * (0.32 + aSeed.x * 0.36) * (aSeed.y > 0.5 ? 1.0 : -1.0) * uDriftAmp;
  float cY = cos(orbitYaw), sY = sin(orbitYaw);
  vec3 orbDir = vec3(dir.x * cY + dir.z * sY, dir.y, -dir.x * sY + dir.z * cY);
  float baseRad = 0.98 + aSeed.y * 0.32 + sin(st * 2.2 + aSeed.x * 18.0) * 0.05;
  vec3 sustainPos = orbDir * baseRad + vec3(0.0, sin(st * 1.4 + aSeed.x * 10.0) * 0.07, 0.0);

  vec3 centerPos = sustainPos;
  float shT = 0.0;
  if (isShatter > 0.5) {
    float shDelay = aSeed.y * 0.08;
    shT = clamp((uShatterFrac - shDelay) / (1.0 - shDelay), 0.0, 1.0);
    float shEase = 1.0 - pow(1.0 - shT, 2.3);
    float speed = (0.95 + aSeed.x * 1.55) * uShatterForce;
    centerPos = sustainPos + orbDir * speed * shEase * 1.55 + vec3(0.0, -0.54 * shT * shT, 0.0);
  }
  centerPos *= uRadius;

  vec4 mvPos = modelViewMatrix * vec4(centerPos, 1.0);
  vec3 mvDir = normalize((modelViewMatrix * vec4(orbDir, 0.0)).xyz + vec3(0.0001, 0.0001, 0.0));
  vec2 screenDir = normalize(mvDir.xy + vec2(0.0001, 0.0001));
  vec2 screenPerp = vec2(-screenDir.y, screenDir.x);

  float worldScale = length(modelViewMatrix[0].xyz);
  float moteSize = (0.018 + aSeed.x * 0.022) * uRadius * worldScale;
  float stretchLen = mix(1.0, 4.0 * (1.0 - shT * 0.65) + 0.75, isShatter);
  float widthScale = mix(1.0, 0.48, isShatter);

  mvPos.xy += screenDir * (position.x * moteSize * stretchLen) + screenPerp * (position.y * moteSize * widthScale);

  float hOrder = dir.y * 0.5 + 0.5;
  float depVis = uDeployFrac >= 0.999 ? 1.0 : smoothstep(hOrder * 0.75, hOrder * 0.75 + 0.25, uDeployFrac);
  float relVis = uReleaseFrac > 0.0005 ? (1.0 - smoothstep(0.0, 0.85, uReleaseFrac)) : 1.0;
  float twinkle = 0.50 + 0.50 * sin(uCycleTime * (4.5 + aSeed.y * 5.5) + aSeed.x * 41.0);
  float sustainVis = depVis * twinkle * 0.72 * relVis;
  float burstVis = smoothstep(0.0, 0.04, shT) * (1.0 - smoothstep(0.44, 0.96, shT)) * 0.96;
  vAlpha = mix(sustainVis, burstVis, isShatter);

  gl_Position = projectionMatrix * mvPos;
}
`;
	const SPARKS_FRAG = `
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uRimBlend;
uniform vec3  uColorCore;
uniform vec3  uColorGrid;
uniform vec3  uColorRim;

varying vec2 vUv;
varying vec3 vSeed;
varying float vAlpha;
varying float vIsBurst;

${GLSL_COMMON}

void main() {
  if (vAlpha < 0.005) discard;
  vec2 p = (vUv - 0.5) * 2.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  float d = sqrt(d2);

  float core = exp(-d2 * 7.2);
  float halo = pow(max(0.0, 1.0 - d), 2.2) * 0.48;
  vec3 tint = mix(uColorGrid, uColorRim, clamp(vSeed.x * 1.15, 0.0, 1.0) * uRimBlend);
  vec3 col = mix(tint, uColorCore, core * (0.50 + vIsBurst * 0.28));
  float val = (core + halo) * vAlpha * (0.80 + 0.24 * uGlowIntensity) * uIntensity;
  gl_FragColor = vec4(softHighlightShoulder(col * val), 1.0);
}
`;
	const GROUND_CAUSTIC_VERT = `
uniform float uRadius;
uniform float uGroundY;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = vec3(position.x * uRadius, uGroundY, position.z * uRadius);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;
	const GROUND_CAUSTIC_FRAG = `
uniform float uCycleTime;
uniform float uDeployFrac;
uniform float uShatterFrac;
uniform float uReleaseFrac;
uniform float uIntensity;
uniform float uGlowIntensity;
uniform float uLightningIntensity;
uniform float uFlickerRate;
uniform float uElectricEnv;
uniform float uRimBlend;
uniform vec3  uColorPrimary;
uniform vec3  uColorGrid;
uniform vec3  uColorMid;
uniform vec3  uColorRim;

varying vec2 vUv;

${GLSL_COMMON}

float hexGridDist(vec2 p) {
  p *= 3.0;
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  float edge = 0.5 - max(abs(gv.x), dot(abs(gv), vec2(0.5, 0.8660254)));
  return clamp(edge * 2.0, 0.0, 1.0);
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r2 = dot(p, p);
  if (r2 > 0.96) discard;
  float r = sqrt(r2);

  float depR = smoothstep(0.0, 0.76, uDeployFrac);
  float rel = uReleaseFrac > 0.0005 ? (1.0 - smoothstep(0.0, 0.85, uReleaseFrac)) : 1.0;
  float shFade = uShatterFrac > 0.12 ? (1.0 - smoothstep(0.12, 0.80, uShatterFrac)) : 1.0;
  float poolEnv = depR * rel * shFade;
  float ringEnv = smoothstep(0.0, 0.06, uDeployFrac) * (1.0 - smoothstep(0.48, 0.92, uDeployFrac)) * rel * shFade;
  if (max(poolEnv, ringEnv) < 0.004) discard;

  float rot = uCycleTime * 0.14;
  float c = cos(rot), s = sin(rot);
  vec2 rp = mat2(c, -s, s, c) * p;

  float hx = hexGridDist(rp);
  float softDapple = smoothstep(0.10, 0.68, hx);
  float softSeam = (1.0 - smoothstep(0.04, 0.24, hx)) * 0.46;
  float cloudMod = 0.72 + 0.28 * smoothValueNoise(rp * 2.4 + vec2(uCycleTime * 0.18, -uCycleTime * 0.12));

  float elecFloorPulse = uElectricEnv > 0.005
    ? ((0.90 + 0.18 * hash11(floor(uCycleTime * 18.0 * uFlickerRate))) * clamp(uLightningIntensity, 0.0, 1.5) * uElectricEnv)
    : 0.0;
  float deployRing = ringEnv > 0.004 ? (exp(-pow((r - (0.18 + depR * 0.44)) / 0.052, 2.0)) * ringEnv * 1.25) : 0.0;
  float poolMask = exp(-r2 * 3.3) * (1.0 - smoothstep(0.72, 0.98, r));
  float outerAura = exp(-pow((r - 0.52 * depR) / 0.14, 2.0)) * 0.38;
  float shRipple = uShatterFrac > 0.001
    ? (exp(-pow((r - (0.44 + uShatterFrac * 0.54)) / 0.075, 2.0)) * (1.0 - uShatterFrac))
    : 0.0;

  vec3 poolCol = mix(uColorPrimary * 0.88, uColorMid, smoothstep(0.18, 0.68, r) * uRimBlend);
  poolCol = mix(poolCol, uColorGrid, clamp(softSeam * 0.58 + deployRing * 0.85, 0.0, 1.0));
  poolCol = mix(poolCol, uColorRim, clamp((outerAura * 0.45 + shRipple * 0.88) * uRimBlend, 0.0, 1.0));

  float alpha = clamp((poolMask * (0.26 + softDapple * 0.26 * cloudMod + softSeam * 0.26) + outerAura * 0.42 + shRipple * 0.68) * poolEnv + deployRing * 0.78, 0.0, 0.78);
  vec3 col = softHighlightShoulder(poolCol * (0.82 + 0.22 * uGlowIntensity) * (0.92 + elecFloorPulse * 0.12) * uIntensity);
  gl_FragColor = vec4(col, alpha);
}
`;
	function createEnergyShieldEffect(specOrOptions = {}, maybeOptions) {
		const isSpecCall = maybeOptions !== void 0 || specOrOptions !== null && typeof specOrOptions === "object" && (typeof specOrOptions.id === "string" || typeof specOrOptions.kind === "number");
		const spec = isSpecCall ? specOrOptions || {} : null;
		const userOptions = isSpecCall ? maybeOptions || {} : specOrOptions || {};
		const settings = normalizeEnergyShieldOptions({
			...spec && Number.isFinite(spec.seed) ? { seed: spec.seed } : {},
			...userOptions
		});
		const callbacks = {
			onDeployStart: typeof userOptions.onDeployStart === "function" ? userOptions.onDeployStart : null,
			onShieldActive: typeof userOptions.onShieldActive === "function" ? userOptions.onShieldActive : null,
			onDeployComplete: typeof userOptions.onDeployComplete === "function" ? userOptions.onDeployComplete : null,
			onHit: typeof userOptions.onHit === "function" ? userOptions.onHit : null,
			onShatterStart: typeof userOptions.onShatterStart === "function" ? userOptions.onShatterStart : null,
			onShatterDamage: typeof userOptions.onShatterDamage === "function" ? userOptions.onShatterDamage : null,
			onReleaseStart: typeof userOptions.onReleaseStart === "function" ? userOptions.onReleaseStart : null,
			onComplete: typeof userOptions.onComplete === "function" ? userOptions.onComplete : null
		};
		const group = new three.Group();
		group.name = "EnergyShieldEffect";
		const colors = {
			core: new three.Color(settings.colorCore),
			primary: new three.Color(settings.colorPrimary),
			grid: new three.Color(settings.colorGrid),
			mid: new three.Color(settings.colorMid),
			rim: new three.Color(settings.colorRim)
		};
		const _scratchVecA = new three.Vector3();
		const _scratchVecB = new three.Vector3();
		new three.Vector3();
		const _scratchQuat = new three.Quaternion();
		const _scratchMat4 = new three.Matrix4();
		const hitDirs = [
			new three.Vector3(0, 0, 1),
			new three.Vector3(1, 0, 0),
			new three.Vector3(0, 1, 0),
			new three.Vector3(-1, 0, 0)
		];
		const hitAges = [
			-1,
			-1,
			-1,
			-1
		];
		const hitStrengths = [
			0,
			0,
			0,
			0
		];
		let hitWriteCursor = 0;
		let activeHitCount = 0;
		const uTime = { value: 0 };
		const uCycleTime = { value: 0 };
		const uRadius = { value: settings.radius };
		const uShatterRadius = { value: settings.radius * settings.shatterRangeMult };
		const uDeployFrac = { value: 0 };
		const uSustainAge = { value: 0 };
		const uShatterFrac = { value: 0 };
		const uReleaseFrac = { value: 0 };
		const uPreShake = { value: 0 };
		const uDriftAmp = { value: settings.tileDriftAmp };
		const uDriftSpeed = { value: settings.tileDriftSpeed };
		const uShatterForce = { value: settings.shatterForce };
		const uShatterOrigin = { value: new three.Vector3(0, .25, 1).normalize() };
		const uIntegrity = { value: settings.integrity };
		const uIntensity = { value: settings.intensity };
		const uGlowIntensity = { value: settings.glowIntensity };
		const uLightningIntensity = { value: settings.lightningIntensity };
		const uFlickerRate = { value: settings.lightningFlickerRate };
		const uElectricEnv = { value: 0 };
		const uHasActiveHit = { value: 0 };
		const uRimBlend = { value: settings.rimBlend };
		const uDensity = { value: settings.density };
		const uGroundY = { value: -2.435 };
		const uColorCore = { value: colors.core };
		const uColorPrimary = { value: colors.primary };
		const uColorGrid = { value: colors.grid };
		const uColorMid = { value: colors.mid };
		const uColorRim = { value: colors.rim };
		const uCoreOpacity = { value: 0 };
		const uAuraOpacity = { value: 0 };
		const uAuraExpand = { value: 1.036 };
		const uCoronaOpacity = { value: 0 };
		const uCoronaScale = { value: 1.5 };
		const uRibbonOpacity = { value: 0 };
		const uScanOpacity = { value: 0 };
		const uBackdropMask = { value: new three.Vector2(1, 1) };
		const uFrameLayerMask = { value: new three.Vector2(1, 1) };
		const uBackArmorGlassOn = { value: 1 };
		const uFrontArmorGlassOn = { value: 1 };
		const uEnvelopeMask = { value: new three.Vector3(1, 1, 1) };
		const uAccentMask = { value: new three.Vector2(1, 1) };
		const uOrbitMask = { value: new three.Vector2(1, 1) };
		const uLightningMask = { value: new three.Vector2(1, 1) };
		const uHitDirs = { value: hitDirs };
		const uHitAges = { value: hitAges };
		const uHitStrengths = { value: hitStrengths };
		const goldberg = buildGoldbergGP4();
		let activeQuality = settings.quality;
		const CORE_CACHE_KEY = "aegis_hex_v4_core_gp4";
		const coreGeos = acquireGeoBundle(CORE_CACHE_KEY, () => ({
			tileSolid: createGoldbergTileSolidGeometry(goldberg, .996),
			billboardQuad: createCenteredQuadGeometry(2, 2, false),
			groundQuad: createCenteredQuadGeometry(3.5, 3.5, true)
		}));
		const makeQualityCacheKey = (q) => `aegis_hex_v4_${q}_${settings.seed}`;
		const buildQualityBundle = (q) => {
			const p = QUALITY_PROFILES[q];
			return {
				smoothSphere: createWeldedSmoothSphere(1, p.sphereSegU, p.sphereSegV),
				outerOrbitMerged: createOuterOrbitMergedGeometry(p.floatingPlates, p.microRings, settings.seed),
				surfaceAccentsMerged: createSurfaceAccentsMergedGeometry(goldberg, p.ribbonSegs, settings.seed),
				lightningArcsMerged: createDynamicLightningMergedGeometry(p.surfaceBolts, p.orbitalBolts, settings.seed),
				fractureWeb: createFractureFaultWebGeometry(settings.seed),
				shockRings: createShatterShockRingsGeometry(p.shockSegs),
				splinters: createShatterSplintersGeometry(p.splinters, settings.seed),
				sparks: createEnergySparksGeometry(p.sparks, settings.seed)
			};
		};
		let activeQualityKey = makeQualityCacheKey(activeQuality);
		let qualGeos = acquireGeoBundle(activeQualityKey, () => buildQualityBundle(activeQuality));
		const tileBaseUniforms = {
			uCycleTime,
			uDeployFrac,
			uSustainAge,
			uShatterFrac,
			uReleaseFrac,
			uPreShake,
			uDriftAmp,
			uDriftSpeed,
			uShatterForce,
			uShatterOrigin,
			uIntegrity,
			uFlickerRate,
			uLightningIntensity,
			uElectricEnv,
			uHasActiveHit,
			uRadius,
			uIntensity,
			uGlowIntensity,
			uRimBlend,
			uColorCore,
			uColorPrimary,
			uColorGrid,
			uColorMid,
			uColorRim,
			uHitDirs,
			uHitAges,
			uHitStrengths
		};
		const makeMat = (cacheKey, cfg) => {
			const m = new three.ShaderMaterial({
				...cfg,
				transparent: true,
				depthWrite: false,
				fog: false,
				toneMapped: false
			});
			m.customProgramCacheKey = () => cacheKey;
			return m;
		};
		const mats = {
			groundCausticProjection: makeMat("aegis_v4_ground", {
				vertexShader: GROUND_CAUSTIC_VERT,
				fragmentShader: GROUND_CAUSTIC_FRAG,
				uniforms: {
					uCycleTime,
					uRadius,
					uGroundY,
					uDeployFrac,
					uShatterFrac,
					uReleaseFrac,
					uIntensity,
					uGlowIntensity,
					uLightningIntensity,
					uFlickerRate,
					uElectricEnv,
					uRimBlend,
					uColorPrimary,
					uColorGrid,
					uColorMid,
					uColorRim
				},
				side: three.DoubleSide,
				blending: three.NormalBlending
			}),
			backdropCoreHalo: makeMat("aegis_v4_backdrop", {
				vertexShader: BACKDROP_CORE_HALO_VERT,
				fragmentShader: BACKDROP_CORE_HALO_FRAG,
				uniforms: {
					uCycleTime,
					uDeployFrac,
					uRadius,
					uScale: uCoronaScale,
					uCoronaOpacity,
					uCoreOpacity,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uBackdropMask,
					uColorPrimary,
					uColorGrid,
					uColorMid,
					uColorRim
				},
				side: three.DoubleSide,
				blending: three.AdditiveBlending
			}),
			hexArmorBack: makeMat("aegis_v4_hex_armor_fused", {
				vertexShader: HEX_ARMOR_VERT,
				fragmentShader: HEX_ARMOR_FRAG,
				uniforms: {
					...tileBaseUniforms,
					uArmorGlassOn: uBackArmorGlassOn,
					uFrameLayerMask,
					uIsBackPass: { value: 1 }
				},
				premultipliedAlpha: true,
				side: three.BackSide,
				blending: three.NormalBlending
			}),
			hexArmorFront: makeMat("aegis_v4_hex_armor_fused", {
				vertexShader: HEX_ARMOR_VERT,
				fragmentShader: HEX_ARMOR_FRAG,
				uniforms: {
					...tileBaseUniforms,
					uArmorGlassOn: uFrontArmorGlassOn,
					uFrameLayerMask,
					uIsBackPass: { value: 0 }
				},
				premultipliedAlpha: true,
				side: three.FrontSide,
				blending: three.NormalBlending
			}),
			shellEnvelopeMerged: makeMat("aegis_v4_shell_env", {
				vertexShader: SHELL_ENVELOPE_VERT,
				fragmentShader: SHELL_ENVELOPE_FRAG,
				uniforms: {
					uCycleTime,
					uDeployFrac,
					uSustainAge,
					uRadius,
					uExpand: uAuraExpand,
					uAuraOpacity,
					uScanOpacity,
					uHasActiveHit,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uPreShake,
					uEnvelopeMask,
					uColorCore,
					uColorPrimary,
					uColorGrid,
					uColorMid,
					uColorRim,
					uHitDirs,
					uHitAges,
					uHitStrengths
				},
				side: three.FrontSide,
				blending: three.AdditiveBlending
			}),
			surfaceAccentsMerged: makeMat("aegis_v4_accents", {
				vertexShader: SURFACE_ACCENTS_VERT,
				fragmentShader: SURFACE_ACCENTS_FRAG,
				uniforms: {
					uCycleTime,
					uRadius,
					uDeployFrac,
					uShatterFrac,
					uReleaseFrac,
					uShatterForce,
					uRibbonOpacity,
					uAccentMask,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorGrid,
					uColorMid,
					uColorRim
				},
				side: three.DoubleSide,
				blending: three.AdditiveBlending
			}),
			outerOrbitMerged: makeMat("aegis_v4_orbit", {
				vertexShader: OUTER_ORBIT_VERT,
				fragmentShader: OUTER_ORBIT_FRAG,
				uniforms: {
					uCycleTime,
					uDeployFrac,
					uSustainAge,
					uShatterFrac,
					uReleaseFrac,
					uDriftAmp,
					uDriftSpeed,
					uShatterForce,
					uRadius,
					uOrbitMask,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorPrimary,
					uColorGrid,
					uColorMid,
					uColorRim
				},
				premultipliedAlpha: true,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}),
			lightningArcsMerged: makeMat("aegis_v4_lightning", {
				vertexShader: LIGHTNING_ARC_VERT,
				fragmentShader: LIGHTNING_ARC_FRAG,
				uniforms: {
					uTime,
					uRadius,
					uDeployFrac,
					uShatterFrac,
					uReleaseFrac,
					uPreShake,
					uIntegrity,
					uFlickerRate,
					uLightningIntensity,
					uElectricEnv,
					uShatterForce,
					uHasActiveHit,
					uLightningMask,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorGrid,
					uColorMid,
					uColorRim,
					uHitDirs,
					uHitAges,
					uHitStrengths
				},
				premultipliedAlpha: true,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}),
			fractureFaultWeb: makeMat("aegis_v4_fracture", {
				vertexShader: FRACTURE_WEB_VERT,
				fragmentShader: FRACTURE_WEB_FRAG,
				uniforms: {
					uCycleTime,
					uRadius,
					uPreShake,
					uShatterFrac,
					uIntegrity,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorGrid,
					uColorRim
				},
				side: three.DoubleSide,
				blending: three.AdditiveBlending
			}),
			shatterBlastWave: makeMat("aegis_v4_blast", {
				vertexShader: SHATTER_BLAST_VERT,
				fragmentShader: SHATTER_BLAST_FRAG,
				uniforms: {
					uCycleTime,
					uRadius,
					uShatterFrac,
					uShatterForce,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorGrid,
					uColorRim
				},
				premultipliedAlpha: true,
				side: three.FrontSide,
				blending: three.NormalBlending
			}),
			shatterShockRings: makeMat("aegis_v4_shockrings", {
				vertexShader: SHOCK_RING_VERT,
				fragmentShader: SHOCK_RING_FRAG,
				uniforms: {
					uShatterRadius,
					uShatterFrac,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorGrid,
					uColorMid,
					uColorRim
				},
				premultipliedAlpha: true,
				side: three.DoubleSide,
				blending: three.NormalBlending
			}),
			shatterCoreFlash: makeMat("aegis_v4_coreflash", {
				vertexShader: SHATTER_FLASH_VERT,
				fragmentShader: SHATTER_FLASH_FRAG,
				uniforms: {
					uRadius,
					uShatterFrac,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorGrid,
					uColorMid,
					uColorRim
				},
				side: three.DoubleSide,
				blending: three.AdditiveBlending
			}),
			shatterCrystalSplinters: makeMat("aegis_v4_splinters", {
				vertexShader: SPLINTER_VERT,
				fragmentShader: SPLINTER_FRAG,
				uniforms: {
					uRadius,
					uShatterFrac,
					uShatterForce,
					uDensity,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorPrimary,
					uColorGrid,
					uColorMid,
					uColorRim
				},
				side: three.DoubleSide,
				blending: three.NormalBlending
			}),
			energySparksDrift: makeMat("aegis_v4_sparks", {
				vertexShader: SPARKS_VERT,
				fragmentShader: SPARKS_FRAG,
				uniforms: {
					uCycleTime,
					uRadius,
					uDeployFrac,
					uSustainAge,
					uShatterFrac,
					uReleaseFrac,
					uShatterForce,
					uDriftAmp,
					uDriftSpeed,
					uDensity,
					uIntensity,
					uGlowIntensity,
					uRimBlend,
					uColorCore,
					uColorGrid,
					uColorRim
				},
				side: three.DoubleSide,
				blending: three.AdditiveBlending
			})
		};
		const makeMesh = (name, geo, mat, renderOrder) => {
			const mesh = new three.Mesh(geo, mat);
			mesh.name = name;
			mesh.renderOrder = renderOrder;
			group.add(mesh);
			return mesh;
		};
		const meshes = {
			groundCausticProjection: makeMesh("groundCausticProjection", coreGeos.groundQuad, mats.groundCausticProjection, 5),
			backdropCoreHalo: makeMesh("backdropCoreHalo", coreGeos.billboardQuad, mats.backdropCoreHalo, 8),
			hexArmorBack: makeMesh("hexArmorBack", coreGeos.tileSolid, mats.hexArmorBack, 10),
			hexArmorFront: makeMesh("hexArmorFront", coreGeos.tileSolid, mats.hexArmorFront, 20),
			shellEnvelopeMerged: makeMesh("shellEnvelopeMerged", qualGeos.smoothSphere, mats.shellEnvelopeMerged, 24),
			surfaceAccentsMerged: makeMesh("surfaceAccentsMerged", qualGeos.surfaceAccentsMerged, mats.surfaceAccentsMerged, 25),
			outerOrbitMerged: makeMesh("outerOrbitMerged", qualGeos.outerOrbitMerged, mats.outerOrbitMerged, 26),
			lightningArcsMerged: makeMesh("lightningArcsMerged", qualGeos.lightningArcsMerged, mats.lightningArcsMerged, 30),
			fractureFaultWeb: makeMesh("fractureFaultWeb", qualGeos.fractureWeb, mats.fractureFaultWeb, 33),
			shatterBlastWave: makeMesh("shatterBlastWave", qualGeos.smoothSphere, mats.shatterBlastWave, 34),
			shatterShockRings: makeMesh("shatterShockRings", qualGeos.shockRings, mats.shatterShockRings, 35),
			shatterCoreFlash: makeMesh("shatterCoreFlash", coreGeos.billboardQuad, mats.shatterCoreFlash, 36),
			shatterCrystalSplinters: makeMesh("shatterCrystalSplinters", qualGeos.splinters, mats.shatterCrystalSplinters, 37),
			energySparksDrift: makeMesh("energySparksDrift", qualGeos.sparks, mats.energySparksDrift, 38)
		};
		const meshList = Object.values(meshes);
		const layerUserMask = {};
		for (const k of ENERGY_SHIELD_LAYER_ORDER) layerUserMask[k] = true;
		let elapsed = 0;
		let stage = "deploy";
		let finished = false;
		let disposed = false;
		let manualShatterTime = null;
		let manualReleaseTime = null;
		let lightIntensity = 0;
		let firedDeployStart = false;
		let firedShieldActive = false;
		let firedDeployComplete = false;
		let firedShatterStart = false;
		let firedShatterDamage = false;
		let firedReleaseStart = false;
		let firedComplete = false;
		const getEffectiveRadius = () => settings.radius * settings.size;
		const getEffectiveCenterY = () => settings.centerY * settings.size;
		const getEffectiveGroundY = () => {
			const cy = getEffectiveCenterY();
			if (settings.groundYOffset !== null) return settings.groundYOffset * settings.size;
			return cy > .01 ? -cy + .015 : -2.45 * settings.size;
		};
		const mapStageToPhase = (st) => {
			if (st === "deploy") return "starting";
			if (st === "sustain") return "active";
			if (st === "shatter" || st === "releasing") return "ending";
			return "finished";
		};
		const getTotalDuration = () => {
			if (manualReleaseTime !== null) return manualReleaseTime + RELEASE_DURATION;
			if (manualShatterTime !== null) return manualShatterTime + settings.shatterDuration;
			return settings.startDuration + settings.sustainDuration + settings.shatterDuration;
		};
		const getShatterStartTime = () => {
			if (manualShatterTime !== null) return manualShatterTime;
			return settings.startDuration + settings.sustainDuration;
		};
		function syncFrustumCulling() {
			const effR = getEffectiveRadius();
			const effGround = getEffectiveGroundY();
			const coreExtent = Math.hypot(effR * Math.max(2.48, settings.shatterRangeMult * 1.12), Math.abs(effGround));
			const burstExtent = effR * (1.35 + 3.9 * settings.shatterForce);
			const allowCoreCull = settings.frustumCulled && coreExtent <= 12;
			const allowBurstCull = settings.frustumCulled && burstExtent <= 12;
			for (let i = 0; i < meshList.length; i++) {
				const m = meshList[i];
				m.frustumCulled = m === meshes.energySparksDrift || m === meshes.shatterCrystalSplinters ? allowBurstCull : allowCoreCull;
			}
		}
		function rebuildQualityGeometries(nextQuality, nextSeed = settings.seed) {
			if (!QUALITY_PROFILES[nextQuality]) return;
			const nextKey = `aegis_hex_v4_${nextQuality}_${nextSeed}`;
			if (nextKey === activeQualityKey) return;
			const prevKey = activeQualityKey;
			activeQuality = nextQuality;
			activeQualityKey = nextKey;
			qualGeos = acquireGeoBundle(activeQualityKey, () => buildQualityBundle(activeQuality));
			meshes.shellEnvelopeMerged.geometry = qualGeos.smoothSphere;
			meshes.shatterBlastWave.geometry = qualGeos.smoothSphere;
			meshes.outerOrbitMerged.geometry = qualGeos.outerOrbitMerged;
			meshes.surfaceAccentsMerged.geometry = qualGeos.surfaceAccentsMerged;
			meshes.lightningArcsMerged.geometry = qualGeos.lightningArcsMerged;
			meshes.fractureFaultWeb.geometry = qualGeos.fractureWeb;
			meshes.shatterShockRings.geometry = qualGeos.shockRings;
			meshes.shatterCrystalSplinters.geometry = qualGeos.splinters;
			meshes.energySparksDrift.geometry = qualGeos.sparks;
			releaseGeoBundle(prevKey);
		}
		function syncStaticUniforms() {
			colors.core.set(settings.colorCore);
			colors.primary.set(settings.colorPrimary);
			colors.grid.set(settings.colorGrid);
			colors.mid.set(settings.colorMid);
			colors.rim.set(settings.colorRim);
			const effR = getEffectiveRadius();
			const effCenterY = getEffectiveCenterY();
			const effGroundY = getEffectiveGroundY();
			for (let i = 0; i < meshList.length; i++) meshList[i].position.set(0, effCenterY, 0);
			uRadius.value = effR;
			uShatterRadius.value = effR * settings.shatterRangeMult;
			uDriftAmp.value = settings.tileDriftAmp;
			uDriftSpeed.value = settings.tileDriftSpeed;
			uShatterForce.value = settings.shatterForce;
			uIntegrity.value = settings.integrity;
			uIntensity.value = settings.intensity;
			uGlowIntensity.value = settings.glowIntensity;
			uLightningIntensity.value = settings.lightningIntensity;
			uFlickerRate.value = settings.lightningFlickerRate;
			uRimBlend.value = settings.rimBlend;
			uDensity.value = settings.density;
			uGroundY.value = effGroundY;
			syncFrustumCulling();
		}
		function evaluateState(t, fireEvents) {
			if (disposed) return;
			const startDur = settings.startDuration;
			const sustainDur = settings.sustainDuration;
			const shatterDur = settings.shatterDuration;
			const totalDur = getTotalDuration();
			uTime.value = t % 1e3;
			uCycleTime.value = t % CYCLE_TIME_WRAP;
			let deployFrac = 0;
			let sustainAge = 0;
			let shatterFrac = 0;
			let releaseFrac = 0;
			let preShake = 0;
			if (manualReleaseTime !== null && t >= manualReleaseTime - 1e-9) {
				deployFrac = clamp(manualReleaseTime / startDur, 0, 1);
				sustainAge = Math.max(0, manualReleaseTime - startDur);
				releaseFrac = clamp((t - manualReleaseTime) / RELEASE_DURATION, 0, 1);
				finished = releaseFrac >= 1 - 1e-9;
				stage = finished ? "finished" : "releasing";
			} else if (!settings.infiniteSustain || manualShatterTime !== null) {
				const shStart = getShatterStartTime();
				if (t < startDur - 1e-9 && (manualShatterTime === null || t < shStart - 1e-9)) {
					stage = "deploy";
					finished = false;
					deployFrac = clamp(t / startDur, 0, 1);
					sustainAge = 0;
				} else if (t < shStart - 1e-9) {
					stage = "sustain";
					finished = false;
					deployFrac = 1;
					sustainAge = Math.max(0, t - startDur);
					const timeToShatter = shStart - t;
					const warnWindow = Math.min(.42, sustainDur * .28);
					if (timeToShatter < warnWindow && warnWindow > .001) preShake = smoothstep(warnWindow, 0, timeToShatter);
				} else {
					deployFrac = clamp(shStart / startDur, 0, 1);
					sustainAge = Math.max(0, shStart - startDur);
					shatterFrac = clamp((t - shStart) / shatterDur, 0, 1);
					finished = shatterFrac >= 1 - 1e-9;
					stage = finished ? "finished" : "shatter";
				}
			} else {
				if (t < startDur - 1e-9) {
					stage = "deploy";
					deployFrac = clamp(t / startDur, 0, 1);
					sustainAge = 0;
				} else {
					stage = "sustain";
					deployFrac = 1;
					sustainAge = t - startDur;
				}
				finished = false;
			}
			uDeployFrac.value = deployFrac;
			uSustainAge.value = sustainAge;
			uShatterFrac.value = shatterFrac;
			uReleaseFrac.value = releaseFrac;
			uPreShake.value = preShake;
			const aliveEnv = smoothstep(0, .35, deployFrac) * (1 - smoothstep(.03, .24, shatterFrac)) * (1 - smoothstep(.05, .9, releaseFrac));
			uCoreOpacity.value = aliveEnv * .95;
			uAuraOpacity.value = aliveEnv * (1 + preShake * .24);
			uAuraExpand.value = 1.036 + Math.sin(uCycleTime.value * 2.2) * .008 - smoothstep(.58, 1, preShake) * .045 + shatterFrac * .24;
			const shFlashCorona = smoothstep(0, .05, shatterFrac) * (1 - smoothstep(.05, .28, shatterFrac));
			uCoronaOpacity.value = clamp(aliveEnv * 1 + shFlashCorona * .62, 0, 1.3);
			uCoronaScale.value = 1.5 + shFlashCorona * .34;
			uRibbonOpacity.value = smoothstep(.32, .95, deployFrac) * (1 - smoothstep(.02, .28, shatterFrac)) * (1 - smoothstep(0, .75, releaseFrac)) * .96;
			uScanOpacity.value = (1 - smoothstep(0, .08, shatterFrac)) * (1 - smoothstep(0, .75, releaseFrac));
			const preElec = preShake > .01 ? smoothstep(.05, .72, preShake) : 0;
			const shElec = shatterFrac > .001 ? 1 - smoothstep(.4, .63, shatterFrac) : 0;
			const electricEnv = Math.max(preElec, shElec) * (1 - smoothstep(0, .4, releaseFrac));
			uElectricEnv.value = electricEnv;
			const electricLightRipple = settings.lightningIntensity > .05 && electricEnv > .05 ? .94 + .09 * electricEnv * Math.sin(uCycleTime.value * 48 * settings.lightningFlickerRate) : 1;
			lightIntensity = finished ? 0 : clamp(smoothstep(0, .35, deployFrac) * (1 - smoothstep(.18, .8, shatterFrac)) * (1 - releaseFrac) * .92 * electricLightRipple + shFlashCorona * .54, 0, 1.48);
			const isAlive = !finished;
			group.visible = isAlive;
			uHasActiveHit.value = activeHitCount > 0 && shatterFrac < .25 && releaseFrac < .5 ? 1 : 0;
			const inShatter = shatterFrac > .001 && shatterFrac < .999;
			const tilesAlive = deployFrac > .001 && shatterFrac < .96 && releaseFrac < .96;
			const m = layerUserMask;
			meshes.groundCausticProjection.visible = isAlive && m.groundCausticProjection && settings.showGroundCaustic && deployFrac > .01 && shatterFrac < .8 && releaseFrac < .88;
			const coronaVis = m.outerCoronaHalo && settings.glowIntensity > .005 && uCoronaOpacity.value > .005;
			const coreVis = m.innerEnergyCore && uCoreOpacity.value > .005;
			uBackdropMask.value.set(coronaVis ? 1 : 0, coreVis ? 1 : 0);
			meshes.backdropCoreHalo.visible = isAlive && (coronaVis || coreVis);
			const outerFrameVis = m.hexGridWireframe && tilesAlive;
			const innerFrameVis = m.innerNestedHexLines && tilesAlive;
			const anyFrameVis = outerFrameVis || innerFrameVis;
			uFrameLayerMask.value.set(outerFrameVis ? 1 : 0, innerFrameVis ? 1 : 0);
			uBackArmorGlassOn.value = m.hexArmorBack ? 1 : 0;
			uFrontArmorGlassOn.value = m.hexArmorFront ? 1 : 0;
			meshes.hexArmorBack.visible = isAlive && tilesAlive && (m.hexArmorBack || anyFrameVis);
			meshes.hexArmorFront.visible = isAlive && tilesAlive && (m.hexArmorFront || anyFrameVis);
			const auraVis = m.fresnelAuraEnvelope && uAuraOpacity.value > .005;
			const scanVis = m.deployScanWave && uScanOpacity.value > .005 && deployFrac > .005;
			const rippleVis = m.impactRippleShell && uHasActiveHit.value > .5;
			uEnvelopeMask.value.set(auraVis ? 1 : 0, scanVis ? 1 : 0, rippleVis ? 1 : 0);
			meshes.shellEnvelopeMerged.visible = isAlive && (auraVis || scanVis || rippleVis);
			const nodesVis = m.geodesicNodeStars && deployFrac > .08 && shatterFrac < .45 && releaseFrac < .78;
			const ribbonsVis = m.energyMeridianRibbons && uRibbonOpacity.value > .005;
			uAccentMask.value.set(nodesVis ? 1 : 0, ribbonsVis ? 1 : 0);
			meshes.surfaceAccentsMerged.visible = isAlive && (nodesVis || ribbonsVis);
			const platesVis = m.floatingRimPlates && deployFrac > .16 && shatterFrac < .88 && releaseFrac < .88;
			const microVis = m.microHexOutlines && deployFrac > .28 && shatterFrac < .94 && releaseFrac < .88;
			uOrbitMask.value.set(platesVis ? 1 : 0, microVis ? 1 : 0);
			meshes.outerOrbitMerged.visible = isAlive && (platesVis || microVis);
			const lightningOn = settings.lightningIntensity > .005 && electricEnv > .005;
			const surfBoltVis = m.surfaceArcLightning && lightningOn;
			const orbBoltVis = m.orbitalDischargeBolts && lightningOn && deployFrac > .22;
			uLightningMask.value.set(surfBoltVis ? 1 : 0, orbBoltVis ? 1 : 0);
			meshes.lightningArcsMerged.visible = isAlive && (surfBoltVis || orbBoltVis);
			meshes.fractureFaultWeb.visible = isAlive && m.fractureFaultWeb && (preShake > .005 || inShatter && shatterFrac < .175 || settings.integrity < .45 && !inShatter) && releaseFrac < .3;
			meshes.shatterBlastWave.visible = isAlive && m.shatterBlastWave && inShatter && shatterFrac < .23;
			meshes.shatterShockRings.visible = isAlive && m.shatterShockRings && inShatter && shatterFrac < .74;
			meshes.shatterCoreFlash.visible = isAlive && m.shatterCoreFlash && inShatter && shatterFrac < .27;
			meshes.shatterCrystalSplinters.visible = isAlive && m.shatterCrystalSplinters && inShatter && shatterFrac < .96;
			meshes.energySparksDrift.visible = isAlive && m.energySparksDrift && deployFrac > .04 && shatterFrac < .96 && releaseFrac < .88;
			if (fireEvents) {
				if (!firedDeployStart && t >= 0) {
					firedDeployStart = true;
					if (callbacks.onDeployStart) callbacks.onDeployStart(api);
				}
				if (!firedShieldActive && t >= startDur * settings.deployActiveRatio && manualReleaseTime === null) {
					firedShieldActive = true;
					if (callbacks.onShieldActive) callbacks.onShieldActive(api);
				}
				if (!firedDeployComplete && deployFrac >= 1 && manualReleaseTime === null) {
					firedDeployComplete = true;
					if (callbacks.onDeployComplete) callbacks.onDeployComplete(api);
				}
				const shStart = getShatterStartTime();
				if (!firedShatterStart && manualReleaseTime === null && (!settings.infiniteSustain || manualShatterTime !== null) && t >= shStart) {
					firedShatterStart = true;
					if (callbacks.onShatterStart) callbacks.onShatterStart(api);
				}
				if (!firedShatterDamage && firedShatterStart && t >= shStart + settings.shatterDamageDelay) {
					firedShatterDamage = true;
					if (callbacks.onShatterDamage) callbacks.onShatterDamage(api.getHitboxInfo(), api);
				}
				if (!firedReleaseStart && manualReleaseTime !== null && t >= manualReleaseTime) {
					firedReleaseStart = true;
					if (callbacks.onReleaseStart) callbacks.onReleaseStart(api);
				}
				if (!firedComplete && finished) {
					firedComplete = true;
					if (callbacks.onComplete) callbacks.onComplete(api);
				}
			}
			if (finished && totalDur > 0) elapsed = totalDur;
		}
		function clearHitRipples() {
			for (let i = 0; i < MAX_HIT_RIPPLES; i++) {
				hitAges[i] = -1;
				hitStrengths[i] = 0;
			}
			hitWriteCursor = 0;
			activeHitCount = 0;
		}
		function resetEventFlags() {
			firedDeployStart = false;
			firedShieldActive = false;
			firedDeployComplete = false;
			firedShatterStart = false;
			firedShatterDamage = false;
			firedReleaseStart = false;
			firedComplete = false;
		}
		function getWorldShieldCenter(outVec) {
			group.updateMatrixWorld(true);
			return outVec.set(0, getEffectiveCenterY(), 0).applyMatrix4(group.matrixWorld);
		}
		function worldPointToLocalDir(pointOrDir, outVec, opts = null) {
			if (Array.isArray(pointOrDir)) _scratchVecA.set(pointOrDir[0] || 0, pointOrDir[1] || 0, pointOrDir[2] || 0);
			else if (pointOrDir && typeof pointOrDir.x === "number") _scratchVecA.set(pointOrDir.x, pointOrDir.y, pointOrDir.z);
			else return outVec.set(.35, .25, .9).normalize();
			const rawLen = _scratchVecA.length();
			if (rawLen < 1e-6) return outVec.set(0, .2, 1).normalize();
			getWorldShieldCenter(_scratchVecB);
			group.getWorldQuaternion(_scratchQuat);
			const effR = getEffectiveRadius();
			let treatAsDir = false;
			if (opts && typeof opts.isDirection === "boolean") treatAsDir = opts.isDirection;
			else {
				const distToCenter = _scratchVecA.distanceTo(_scratchVecB);
				const exactUnitVec = Math.abs(rawLen - 1) < .06;
				const tightSurface = Math.abs(distToCenter - effR) < effR * .15;
				treatAsDir = exactUnitVec && !(tightSurface && Math.abs(rawLen - 1) > .02);
			}
			if (treatAsDir) return outVec.copy(_scratchVecA).applyQuaternion(_scratchQuat.invert()).normalize();
			_scratchMat4.copy(group.matrixWorld).invert();
			_scratchVecA.applyMatrix4(_scratchMat4);
			_scratchVecA.y -= getEffectiveCenterY();
			if (_scratchVecA.lengthSq() < 1e-6) return outVec.set(0, .2, 1).normalize();
			return outVec.copy(_scratchVecA).normalize();
		}
		const api = {
			group,
			settings,
			get elapsed() {
				return elapsed;
			},
			get duration() {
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
			get lifecycle() {
				return {
					start: settings.startDuration,
					end: settings.shatterDuration
				};
			},
			get radius() {
				return getEffectiveRadius();
			},
			get shatterRadius() {
				return getEffectiveRadius() * settings.shatterRangeMult;
			},
			get particleCount() {
				const p = QUALITY_PROFILES[activeQuality];
				return Math.round((p.splinters + p.sparks) * settings.density);
			},
			get variationSeed() {
				return settings.seed;
			},
			update(dt) {
				if (disposed || finished || !Number.isFinite(dt) || dt <= 0) return api;
				const step = dt * settings.speed;
				elapsed += step;
				if (activeHitCount > 0) {
					let aliveHits = 0;
					const invLife = step / HIT_RIPPLE_LIFETIME;
					for (let i = 0; i < MAX_HIT_RIPPLES; i++) if (hitAges[i] >= 0) {
						hitAges[i] += invLife;
						if (hitAges[i] >= 1) {
							hitAges[i] = -1;
							hitStrengths[i] = 0;
						} else aliveHits++;
					}
					activeHitCount = aliveHits;
				}
				evaluateState(elapsed, true);
				return api;
			},
			seek(seconds) {
				if (disposed) return api;
				const targetT = Math.max(0, Number(seconds) || 0);
				elapsed = targetT;
				if (manualShatterTime !== null && targetT < manualShatterTime) manualShatterTime = null;
				if (manualReleaseTime !== null && targetT < manualReleaseTime) manualReleaseTime = null;
				evaluateState(elapsed, false);
				return api;
			},
			reset(opts = null) {
				if (disposed) return api;
				if (opts && Number.isFinite(opts.variationSeed)) {
					const nextSeed = Math.floor(Math.abs(opts.variationSeed)) || ENERGY_SHIELD_DEFAULTS.seed;
					if (nextSeed !== settings.seed) {
						settings.seed = nextSeed;
						rebuildQualityGeometries(settings.quality, settings.seed);
					}
				}
				elapsed = 0;
				stage = "deploy";
				finished = false;
				manualShatterTime = null;
				manualReleaseTime = null;
				uShatterOrigin.value.set(0, .25, 1).normalize();
				clearHitRipples();
				resetEventFlags();
				evaluateState(0, false);
				return api;
			},
			recycle(nextOptions = null) {
				if (nextOptions) api.setOptions(nextOptions);
				return api.reset();
			},
			triggerHit(worldPointOrDir = [
				.45,
				.3,
				.85
			], strength = 1, opts = null) {
				if (disposed || finished || stage === "shatter" || stage === "releasing") return api;
				const slot = hitWriteCursor;
				hitWriteCursor = (hitWriteCursor + 1) % MAX_HIT_RIPPLES;
				const wasInactive = hitAges[slot] < 0;
				worldPointToLocalDir(worldPointOrDir, hitDirs[slot], opts);
				hitAges[slot] = .001;
				hitStrengths[slot] = clampFinite(strength, 1, .1, 2);
				if (wasInactive) activeHitCount++;
				evaluateState(elapsed, false);
				if (callbacks.onHit) callbacks.onHit({
					localDirection: hitDirs[slot].clone(),
					strength: hitStrengths[slot],
					time: elapsed
				}, api);
				return api;
			},
			hit(worldPointOrDir = [
				.45,
				.3,
				.85
			], strength = 1, opts = null) {
				return api.triggerHit(worldPointOrDir, strength, opts);
			},
			shatter(impactPointOrDir = null, opts = null) {
				if (disposed || stage === "shatter" || stage === "finished") return api;
				if (impactPointOrDir) worldPointToLocalDir(impactPointOrDir, uShatterOrigin.value, opts);
				manualReleaseTime = null;
				manualShatterTime = elapsed;
				firedShatterStart = false;
				firedShatterDamage = false;
				evaluateState(elapsed, true);
				return api;
			},
			release() {
				if (disposed || stage === "releasing" || stage === "shatter" || stage === "finished") return api;
				manualShatterTime = null;
				manualReleaseTime = elapsed;
				firedReleaseStart = false;
				evaluateState(elapsed, true);
				return api;
			},
			stop() {
				return api.release();
			},
			setHealthRatio(ratio) {
				settings.integrity = clampFinite(ratio, settings.integrity, 0, 1);
				uIntegrity.value = settings.integrity;
				if (!finished) evaluateState(elapsed, false);
				return api;
			},
			getHitboxInfo(out = null) {
				const center = out && out.center ? out.center : new three.Vector3();
				getWorldShieldCenter(center);
				const worldScale = group.getWorldScale(_scratchVecB);
				const scaleFactor = Math.max(worldScale.x, worldScale.y, worldScale.z);
				const shieldRadius = getEffectiveRadius() * scaleFactor;
				const shatterRadius = shieldRadius * settings.shatterRangeMult;
				const isProtecting = !finished && stage !== "shatter" && stage !== "releasing" && elapsed >= settings.startDuration * settings.deployActiveRatio;
				const shStart = getShatterStartTime();
				const dmgStart = shStart + settings.shatterDamageDelay;
				const dmgEnd = shStart + Math.min(settings.shatterDuration, settings.shatterDamageDelay + .28);
				const isDamageWindowActive = stage === "shatter" && elapsed >= dmgStart && elapsed <= dmgEnd;
				const target = out || {};
				target.center = center;
				target.shieldRadius = shieldRadius;
				target.shatterRadius = shatterRadius;
				target.phase = mapStageToPhase(stage);
				target.stage = stage;
				target.isProtecting = isProtecting;
				target.isShattering = stage === "shatter";
				target.isDamageWindowActive = isDamageWindowActive;
				target.integrity = settings.integrity;
				target.elapsed = elapsed;
				return target;
			},
			containsPoint(worldPoint) {
				getWorldShieldCenter(_scratchVecB);
				const px = Array.isArray(worldPoint) ? worldPoint[0] : worldPoint.x;
				const py = Array.isArray(worldPoint) ? worldPoint[1] : worldPoint.y;
				const pz = Array.isArray(worldPoint) ? worldPoint[2] : worldPoint.z;
				const dx = px - _scratchVecB.x;
				const dy = py - _scratchVecB.y;
				const dz = pz - _scratchVecB.z;
				const s = group.getWorldScale(_scratchVecA);
				const r = getEffectiveRadius() * Math.max(s.x, s.y, s.z);
				return dx * dx + dy * dy + dz * dz <= r * r;
			},
			isInShatterRange(worldPoint) {
				getWorldShieldCenter(_scratchVecB);
				const px = Array.isArray(worldPoint) ? worldPoint[0] : worldPoint.x;
				const py = Array.isArray(worldPoint) ? worldPoint[1] : worldPoint.y;
				const pz = Array.isArray(worldPoint) ? worldPoint[2] : worldPoint.z;
				const dx = px - _scratchVecB.x;
				const dy = py - _scratchVecB.y;
				const dz = pz - _scratchVecB.z;
				const s = group.getWorldScale(_scratchVecA);
				const r = getEffectiveRadius() * settings.shatterRangeMult * Math.max(s.x, s.y, s.z);
				return dx * dx + dy * dy + dz * dz <= r * r;
			},
			getLightIntensity() {
				return lightIntensity;
			},
			setOptions(patch = {}) {
				if (disposed || !patch || typeof patch !== "object") return api;
				const wasFinished = finished;
				const prevQuality = settings.quality;
				const prevSeed = settings.seed;
				const normalized = normalizeEnergyShieldOptions({
					...settings,
					...patch,
					...patch.color !== void 0 && patch.colorPrimary === void 0 ? { colorPrimary: patch.color } : {}
				});
				Object.assign(settings, normalized);
				if (settings.quality !== prevQuality || settings.seed !== prevSeed) rebuildQualityGeometries(settings.quality, settings.seed);
				syncStaticUniforms();
				if (wasFinished) {
					finished = true;
					stage = "finished";
					group.visible = false;
				} else evaluateState(elapsed, false);
				return api;
			},
			setLayerVisible(name, visible) {
				if (name === null || name === void 0 || name === "*") for (const k of ENERGY_SHIELD_LAYER_ORDER) layerUserMask[k] = Boolean(visible);
				else if (Object.prototype.hasOwnProperty.call(layerUserMask, name)) layerUserMask[name] = Boolean(visible);
				if (!finished) evaluateState(elapsed, false);
				return api;
			},
			getLayerNames() {
				return [...ENERGY_SHIELD_LAYER_ORDER];
			},
			async prewarm(renderer, camera, scene) {
				if (disposed || !renderer || !camera) return false;
				const savedVis = meshList.map((m) => m.visible);
				const wasGroupVis = group.visible;
				group.visible = true;
				for (let i = 0; i < meshList.length; i++) meshList[i].visible = true;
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
				} catch {} finally {
					if (tmpScene) {
						tmpScene.remove(group);
						if (prevParent) prevParent.add(group);
					}
					if (!disposed) {
						for (let i = 0; i < meshList.length; i++) meshList[i].visible = savedVis[i];
						group.visible = wasGroupVis;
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
				releaseGeoBundle(CORE_CACHE_KEY);
				releaseGeoBundle(activeQualityKey);
				for (const key of Object.keys(mats)) mats[key]?.dispose();
				if (group.parent) group.parent.remove(group);
			}
		};
		syncStaticUniforms();
		evaluateState(0, false);
		return api;
	}

//#endregion
exports.ENERGY_SHIELD = ENERGY_SHIELD;
exports.ENERGY_SHIELD_DEFAULTS = ENERGY_SHIELD_DEFAULTS;
exports.ENERGY_SHIELD_LAYER_ORDER = ENERGY_SHIELD_LAYER_ORDER;
exports.ENERGY_SHIELD_MAX_PARTICLES = ENERGY_SHIELD_MAX_PARTICLES;
exports.createEnergyShieldEffect = createEnergyShieldEffect;
exports.disposeSharedEnergyShieldResources = disposeSharedEnergyShieldResources;
exports.normalizeEnergyShieldOptions = normalizeEnergyShieldOptions;
return exports;
}
