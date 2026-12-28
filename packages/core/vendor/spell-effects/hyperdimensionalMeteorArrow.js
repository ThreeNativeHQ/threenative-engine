// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/hyperdimensionalMeteorArrow.js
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
//#region src/effects/meteor-arrow-controls.js
	const MAX_METEOR_ARROWS = 60;
	const meteorArrowControls = [
		{
			key: "quantity",
			label: "流星箭數量",
			min: 12,
			max: 60,
			step: 1,
			default: 60,
			meaning: "Number of arrows and corresponding impacts, spread across the original cast."
		},
		{
			key: "arrowSize",
			label: "流星箭大小",
			min: .5,
			max: 1.75,
			step: .05,
			default: 1,
			meaning: "Scale of the arrow and its trail; does not move the landing point."
		},
		{
			key: "blastSize",
			label: "爆炸大小",
			min: .5,
			max: 1.5,
			step: .05,
			default: 1,
			meaning: "Size and spread of the effects around each landing point."
		},
		{
			key: "blastGlow",
			label: "爆炸光暈",
			min: 0,
			max: 2,
			step: .05,
			default: 1,
			meaning: "Brightness of the outer impact glow and shock rings; the central flash remains."
		}
	];
	const [quantity, arrowSize, blastSize, blastGlow] = meteorArrowControls;
	function normalizeMeteorArrowControls(options = {}) {
		const limit = (control) => finiteRange(options[control.key], control.min, control.max, control.default);
		return {
			quantity: Math.round(limit(quantity)),
			arrowSize: limit(arrowSize),
			blastSize: limit(blastSize),
			blastGlow: limit(blastGlow)
		};
	}

//#endregion
//#region src/effects/hyperdimensional-meteor-arrow-runtime.js
	const HYPERDIMENSIONAL_METEOR_ARROW = Object.freeze({
		duration: 7.5,
		seed: 9187,
		color: "#ff7b14",
		maxParticles: 1155
	});
	var HyperDimensionalMeteorShowerVFX = class {
		constructor() {
			this.duration = HYPERDIMENSIONAL_METEOR_ARROW.duration;
			this.time = 0;
			this._lastEvalTime = -1;
			this._dirty = true;
			this.arrowSize = this.blastSize = this.blastGlow = 1;
			this.quantity = 60;
			this.selectedMeteors = null;
			this.params = {
				portalColor: "#1b3dff",
				portalAccent: "#d946ef",
				meteorColor: "#ff7b14",
				explosionColor: "#a855f7",
				portalCount: 7,
				dissolveGlow: 1.4,
				seed: HYPERDIMENSIONAL_METEOR_ARROW.seed
			};
			this.root = new three.Group();
			this.root.name = "HyperDimensionalMeteorShowerVFX";
			this._v1 = new three.Vector3();
			this._v2 = new three.Vector3();
			this._v3 = new three.Vector3();
			this._v4 = new three.Vector3();
			this._q1 = new three.Quaternion();
			this._q2 = new three.Quaternion();
			this._m1 = new three.Matrix4();
			this._euler = new three.Euler();
			this._up = new three.Vector3(0, 1, 0);
			this._fwd = new three.Vector3(0, 0, 1);
			this._col1 = new three.Color();
			this._col2 = new three.Color();
			this._col3 = new three.Color();
			this._colSpikeBlueRef = new three.Color(1920728);
			this._colSpikeMagRef = new three.Color(15235577);
			this._colWhite = new three.Color(16777215);
			this._textures = {};
			this._geometries = {};
			this._materials = {};
			this._createProceduralTextures();
			this._createGeometries();
			this._buildSchedule();
			this._buildAllLayers();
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
		_clamp01(x) {
			return x < 0 ? 0 : x > 1 ? 1 : x;
		}
		_smoothstep(e0, e1, x) {
			const t = this._clamp01((x - e0) / (e1 - e0));
			return t * t * (3 - 2 * t);
		}
		_easeOutBack(x) {
			const c1 = 1.70158, c3 = 2.70158;
			const t = this._clamp01(x) - 1;
			return 1 + c3 * t * t * t + c1 * t * t;
		}
		_initInstanceColor(inst, maxCap) {
			inst.instanceColor = new three.InstancedBufferAttribute(new Float32Array(maxCap * 3), 3);
			inst.instanceColor.setUsage(three.DynamicDrawUsage);
			inst.userData.maxCap = maxCap;
		}
		_commitInst(inst, count, hasColor) {
			const cap = inst.userData.maxCap || inst.instanceMatrix.array.length / 16;
			const safeCount = count > cap ? cap : count < 0 ? 0 : count;
			inst.count = safeCount;
			inst.visible = safeCount > 0;
			if (safeCount > 0) {
				this._commitAttr(inst.instanceMatrix, safeCount, 16);
				if (hasColor && inst.instanceColor) this._commitAttr(inst.instanceColor, safeCount, 3);
			}
		}
		_commitAttr(attr, count, itemSize) {
			if (count > 0) {
				attr.clearUpdateRanges();
				attr.addUpdateRange(0, count * itemSize);
				attr.needsUpdate = true;
			}
		}
		_createProceduralTextures() {
			const size = 256;
			const c1 = document.createElement("canvas");
			c1.width = size;
			c1.height = size;
			const ctx1 = c1.getContext("2d");
			const img = ctx1.createImageData(size, size);
			const data = img.data;
			const hash = (ix, iy) => {
				const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
				return n - Math.floor(n);
			};
			const vnoise = (x, y, p) => {
				const ix = Math.floor(x), iy = Math.floor(y);
				const fx = x - ix, fy = y - iy;
				const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
				const x0 = (ix % p + p) % p, x1 = (x0 + 1) % p;
				const y0 = (iy % p + p) % p, y1 = (y0 + 1) % p;
				const a = hash(x0, y0), b = hash(x1, y0), c = hash(x0, y1), d = hash(x1, y1);
				return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
			};
			for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
				const u = x / size, v = y / size;
				let f = 0, amp = .5, freq = 4;
				for (let o = 0; o < 4; o++) {
					f += amp * vnoise(u * freq, v * freq, freq);
					freq *= 2;
					amp *= .5;
				}
				const streak = vnoise(u * 10 + f * 1.6, v * 3, 10);
				const dx = (u - .5) * 2, dy = (v - .5) * 2;
				const rad = this._clamp01(Math.sqrt(dx * dx + dy * dy));
				const idx = (y * size + x) * 4;
				data[idx] = Math.floor(this._clamp01(f) * 255);
				data[idx + 1] = Math.floor(this._clamp01(streak) * 255);
				data[idx + 2] = Math.floor(rad * 255);
				data[idx + 3] = 255;
			}
			ctx1.putImageData(img, 0, 0);
			const dissolveTex = new three.CanvasTexture(c1);
			dissolveTex.wrapS = three.RepeatWrapping;
			dissolveTex.wrapT = three.RepeatWrapping;
			dissolveTex.generateMipmaps = false;
			dissolveTex.minFilter = three.LinearFilter;
			this._textures.dissolve = dissolveTex;
			const cStar = document.createElement("canvas");
			cStar.width = 512;
			cStar.height = 512;
			const ctxS = cStar.getContext("2d");
			ctxS.fillStyle = "#000000";
			ctxS.fillRect(0, 0, 512, 512);
			const rngS = this._mulberry32(4242);
			ctxS.fillStyle = "#00e800";
			for (let i = 0; i < 220; i++) {
				const sx = rngS() * 512, sy = rngS() * 512;
				const sr = 1 + rngS() * 2.1;
				ctxS.globalAlpha = .45 + rngS() * .55;
				ctxS.beginPath();
				ctxS.arc(sx, sy, sr, 0, Math.PI * 2);
				ctxS.fill();
			}
			ctxS.strokeStyle = "#0000ff";
			ctxS.fillStyle = "#0000ff";
			for (let i = 0; i < 28; i++) {
				const sx = 24 + rngS() * 464, sy = 24 + rngS() * 464;
				const arm = 10 + rngS() * 22;
				ctxS.globalAlpha = .85 + rngS() * .15;
				ctxS.lineWidth = 2.2;
				ctxS.beginPath();
				ctxS.moveTo(sx - arm, sy);
				ctxS.lineTo(sx + arm, sy);
				ctxS.moveTo(sx, sy - arm);
				ctxS.lineTo(sx, sy + arm);
				const d = arm * .48;
				ctxS.moveTo(sx - d, sy - d);
				ctxS.lineTo(sx + d, sy + d);
				ctxS.moveTo(sx - d, sy + d);
				ctxS.lineTo(sx + d, sy - d);
				ctxS.stroke();
				ctxS.beginPath();
				ctxS.arc(sx, sy, 3.2, 0, Math.PI * 2);
				ctxS.fill();
			}
			const starTex = new three.CanvasTexture(cStar);
			starTex.wrapS = three.RepeatWrapping;
			starTex.wrapT = three.RepeatWrapping;
			starTex.generateMipmaps = false;
			starTex.minFilter = three.LinearFilter;
			this._textures.stars = starTex;
			const c2 = document.createElement("canvas");
			c2.width = 192;
			c2.height = 192;
			const ctx2 = c2.getContext("2d");
			ctx2.clearRect(0, 0, 192, 192);
			ctx2.translate(96, 96);
			for (let layer = 0; layer < 2; layer++) {
				const baseR = layer === 0 ? 70 : 81;
				const segs = 64;
				ctx2.beginPath();
				for (let i = 0; i <= segs; i++) {
					const a = i / segs * Math.PI * 2;
					const r = baseR + (Math.sin(a * 5 + .7) * 6.5 + Math.cos(a * 11 - .4) * 3.8 + Math.sin(a * 17) * 2.2) * (layer === 0 ? 1 : 1.35);
					const px = Math.cos(a) * r, py = Math.sin(a) * r;
					if (i === 0) ctx2.moveTo(px, py);
					else ctx2.lineTo(px, py);
				}
				ctx2.closePath();
				ctx2.strokeStyle = layer === 0 ? "rgba(255,255,255,0.95)" : "rgba(200,225,255,0.55)";
				ctx2.lineWidth = layer === 0 ? 8.5 : 3.5;
				ctx2.stroke();
			}
			for (let k = 0; k < 18; k++) {
				const a = k / 18 * Math.PI * 2 + Math.sin(k * 4.3) * .16;
				const r0 = 42 + k % 3 * 9;
				const r1 = 81 + k * 7 % 13;
				ctx2.strokeStyle = "rgba(255,255,255,0.72)";
				ctx2.lineWidth = k % 3 === 0 ? 2.8 : 1.4;
				ctx2.beginPath();
				ctx2.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
				ctx2.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
				ctx2.stroke();
			}
			const ringTex = new three.CanvasTexture(c2);
			ringTex.generateMipmaps = false;
			ringTex.minFilter = three.LinearFilter;
			this._textures.shockRing = ringTex;
			const c3 = document.createElement("canvas");
			c3.width = 512;
			c3.height = 512;
			const ctx3 = c3.getContext("2d");
			ctx3.fillStyle = "#000000";
			ctx3.fillRect(0, 0, 512, 512);
			ctx3.translate(256, 256);
			const rg = ctx3.createRadialGradient(0, 0, 4, 0, 0, 238);
			rg.addColorStop(0, "rgba(0,0,255,0.95)");
			rg.addColorStop(.32, "rgba(0,0,255,0.60)");
			rg.addColorStop(.72, "rgba(0,0,255,0.18)");
			rg.addColorStop(1, "rgba(0,0,0,0)");
			ctx3.fillStyle = rg;
			ctx3.beginPath();
			ctx3.arc(0, 0, 238, 0, Math.PI * 2);
			ctx3.fill();
			const rngC = this._mulberry32(7331);
			const drawThinCrack = (x0, y0, ang, totalLen, rootW, steps, strokeStyle, depth) => {
				let cx = x0, cy = y0, ca = ang;
				const stepLen = totalLen / steps;
				ctx3.lineCap = "round";
				for (let st = 0; st < steps; st++) {
					const t = st / steps;
					const w = Math.max(.45, rootW * Math.pow(1 - t, 1.35));
					ca += (rngC() - .5) * (.42 + t * .25);
					const seg = stepLen * (.75 + rngC() * .55);
					const nx = cx + Math.cos(ca) * seg;
					const ny = cy + Math.sin(ca) * seg;
					if (nx * nx + ny * ny > 60516) break;
					ctx3.strokeStyle = strokeStyle;
					ctx3.lineWidth = w;
					ctx3.beginPath();
					ctx3.moveTo(cx, cy);
					ctx3.lineTo(nx, ny);
					ctx3.stroke();
					if (depth > 0 && st > 0 && st < steps - 1 && rngC() < (depth === 2 ? .55 : .42)) {
						const forkSign = rngC() < .5 ? 1 : -1;
						const forkAng = ca + forkSign * (.38 + rngC() * .52);
						drawThinCrack(nx, ny, forkAng, totalLen * (.42 + rngC() * .25), w * .72, Math.max(3, steps - 2), depth === 2 ? "rgba(255,140,0,0.92)" : "rgba(0,255,0,0.88)", depth - 1);
					}
					cx = nx;
					cy = ny;
				}
			};
			ctx3.globalCompositeOperation = "lighter";
			for (let k = 0; k < 18; k++) {
				const a = k / 18 * Math.PI * 2 + (rngC() - .5) * .22;
				const len = 140 + rngC() * 105;
				drawThinCrack(Math.cos(a) * 4, Math.sin(a) * 4, a, len, 2.5 + rngC() * .9, 9, "rgba(255,90,0,0.98)", 2);
			}
			for (let k = 0; k < 26; k++) {
				const a = rngC() * Math.PI * 2;
				const r0 = 14 + rngC() * 55;
				drawThinCrack(Math.cos(a) * r0, Math.sin(a) * r0, a + (rngC() - .5) * .7, 55 + rngC() * 90, 1.25, 6, "rgba(0,255,0,0.82)", 1);
			}
			ctx3.strokeStyle = "rgba(0,220,0,0.55)";
			for (let ring = 0; ring < 3; ring++) {
				const rr = 38 + ring * 44;
				for (let seg = 0; seg < 10; seg++) {
					if (rngC() < .35) continue;
					let a0 = seg / 10 * Math.PI * 2 + rngC() * .2;
					ctx3.lineWidth = .95 - ring * .15;
					ctx3.beginPath();
					for (let p = 0; p <= 5; p++) {
						const aa = a0 + p * .085;
						const jr = rr + (rngC() - .5) * 7.5;
						if (p === 0) ctx3.moveTo(Math.cos(aa) * jr, Math.sin(aa) * jr);
						else ctx3.lineTo(Math.cos(aa) * jr, Math.sin(aa) * jr);
					}
					ctx3.stroke();
				}
			}
			ctx3.globalCompositeOperation = "source-over";
			const scorchTex = new three.CanvasTexture(c3);
			scorchTex.generateMipmaps = false;
			scorchTex.minFilter = three.LinearFilter;
			this._textures.scorch = scorchTex;
		}
		_createGeometries() {
			const buildRiftCore = () => {
				const segs = 28;
				const positions = [
					0,
					0,
					0
				], uvs = [.5, .5], indices = [];
				for (let i = 0; i <= segs; i++) {
					const a = i / segs * Math.PI * 2;
					const ca = Math.cos(a), sa = Math.sin(a);
					const pinch = Math.pow(Math.abs(ca), .68) * Math.sign(ca);
					const jag = 1 + .1 * Math.sin(a * 7 + .5) + .065 * Math.cos(a * 13 - .3);
					const px = pinch * 1.85 * jag;
					const py = sa * .64 * (1 + .22 * Math.sin(a * 3 + .4)) * (1 - .35 * Math.abs(ca));
					positions.push(px, py, 0);
					uvs.push(.5 + px / 4.1, .5 + py / 1.65);
				}
				for (let i = 1; i <= segs; i++) indices.push(0, i, i + 1);
				const g = new three.BufferGeometry();
				g.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
				g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				g.setIndex(indices);
				g.computeVertexNormals();
				return g;
			};
			const buildHollowRiftBorder = () => {
				const segs = 30;
				const positions = [], uvs = [], indices = [];
				for (let i = 0; i <= segs; i++) {
					const a = i / segs * Math.PI * 2;
					const ca = Math.cos(a), sa = Math.sin(a);
					const pinch = Math.pow(Math.abs(ca), .68) * Math.sign(ca);
					const jagIn = 1 + .08 * Math.sin(a * 7 + .5);
					const jagOut = 1 + .2 * Math.sin(a * 7 + .5) + .13 * Math.cos(a * 13 - .3);
					const yMod = (1 + .22 * Math.sin(a * 3 + .4)) * (1 - .35 * Math.abs(ca));
					const ix = pinch * 1.66 * jagIn, iy = sa * .57 * yMod;
					const ox = pinch * 2.26 * jagOut, oy = sa * .8 * yMod;
					positions.push(ix, iy, 0, ox, oy, 0);
					uvs.push(i / segs, 0, i / segs, 1);
				}
				for (let i = 0; i < segs; i++) {
					const k = i * 2;
					indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
				}
				const g = new three.BufferGeometry();
				g.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
				g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				g.setIndex(indices);
				g.computeVertexNormals();
				return g;
			};
			this._geometries.portalCore = buildRiftCore();
			this._geometries.portalBorder = buildHollowRiftBorder();
			this._geometries.portalSlit = new three.PlaneGeometry(5, .4, 1, 1);
			this._geometries.portalRing = new three.RingGeometry(1.04, 1.18, 24);
			const shaftPts = [
				new three.Vector2(.001, 1.2),
				new three.Vector2(.085, .45),
				new three.Vector2(.095, -.35),
				new three.Vector2(.075, -1.35),
				new three.Vector2(.035, -2.05),
				new three.Vector2(.001, -2.25)
			];
			const lanceGeo = new three.LatheGeometry(shaftPts, 8);
			lanceGeo.rotateX(Math.PI / 2);
			lanceGeo.computeVertexNormals();
			this._geometries.meteorCore = lanceGeo;
			const buildSolid3DArrowhead = () => {
				const pos = [];
				const uvs = [];
				const idx = [];
				const segs = 8;
				pos.push(0, 0, 1.72);
				uvs.push(0, 1);
				for (let i = 0; i < segs; i++) {
					const a = i / segs * Math.PI * 2;
					const isRidge = i % 2 === 0;
					const r = isRidge ? .25 : .13;
					pos.push(Math.cos(a) * r, Math.sin(a) * r, isRidge ? .66 : .74);
					uvs.push(isRidge ? .72 : .35, .68);
				}
				for (let i = 0; i < segs; i++) {
					const a = i / segs * Math.PI * 2;
					const isRidge = i % 2 === 0;
					const r = isRidge ? .56 : .15;
					const z = isRidge ? -.68 : -.14;
					pos.push(Math.cos(a) * r, Math.sin(a) * r, z);
					uvs.push(isRidge ? 1 : .32, isRidge ? .02 : .28);
				}
				pos.push(0, 0, -.04);
				uvs.push(0, .32);
				for (let i = 0; i < segs; i++) {
					const next = (i + 1) % segs;
					const r1a = 1 + i, r1b = 1 + next;
					const r2a = 9 + i, r2b = 9 + next;
					idx.push(0, r1a, r1b);
					idx.push(r1a, r2a, r1b);
					idx.push(r1b, r2a, r2b);
					idx.push(r2a, 17, r2b);
				}
				const g = new three.BufferGeometry();
				g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
				g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				g.setIndex(idx);
				g.computeVertexNormals();
				return g;
			};
			this._geometries.meteorSheath = buildSolid3DArrowhead();
			const buildCrossRibbon = () => {
				const g = new three.BufferGeometry();
				const w0 = .38, w1 = .14;
				const pos = [
					-.38,
					0,
					0,
					w0,
					0,
					0,
					-.14,
					0,
					-1,
					w1,
					0,
					-1,
					0,
					-.38,
					0,
					0,
					w0,
					0,
					0,
					-.14,
					-1,
					0,
					w1,
					-1
				];
				const uvs = [
					0,
					1,
					1,
					1,
					0,
					0,
					1,
					0,
					0,
					1,
					1,
					1,
					0,
					0,
					1,
					0
				];
				const idx = [
					0,
					2,
					1,
					1,
					2,
					3,
					4,
					6,
					5,
					5,
					6,
					7
				];
				g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
				g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				g.setIndex(idx);
				g.computeVertexNormals();
				return g;
			};
			this._geometries.meteorTrail = buildCrossRibbon();
			this._geometries.cloudSphere = new three.SphereGeometry(1, 14, 10);
			this._geometries.smokeSphere = new three.SphereGeometry(1, 10, 8);
			const spikePts = [
				new three.Vector2(.001, 0),
				new three.Vector2(.28, .04),
				new three.Vector2(.21, .18),
				new three.Vector2(.13, .42),
				new three.Vector2(.065, .72),
				new three.Vector2(.001, 1)
			];
			const spikeGeo = new three.LatheGeometry(spikePts, 7);
			spikeGeo.computeVertexNormals();
			this._geometries.burstSpike = spikeGeo;
			const rockGeo = new three.SphereGeometry(.24, 5, 4);
			const rPos = rockGeo.attributes.position;
			for (let i = 0; i < rPos.count; i++) {
				const vx = rPos.getX(i), vy = rPos.getY(i), vz = rPos.getZ(i);
				const len = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
				const nx = vx / len, ny = vy / len, nz = vz / len;
				const fac = .72 + .42 * Math.abs(Math.sin(nx * 3.7 + ny * 5.1 + nz * 4.3));
				rPos.setXYZ(i, vx * fac * 1.28, vy * fac * .72, vz * fac);
			}
			rockGeo.computeVertexNormals();
			this._geometries.rock = rockGeo;
			const sparkGeo = new three.ConeGeometry(.055, 1, 4, 1);
			sparkGeo.rotateX(Math.PI / 2);
			this._geometries.spark = sparkGeo;
			const discGeo = new three.PlaneGeometry(2, 2);
			discGeo.rotateX(-Math.PI / 2);
			this._geometries.disc = discGeo;
			const buildStarFlash = () => {
				const pos = [], uvs = [], idx = [];
				let o = 0;
				const planes = [
					[
						0,
						0,
						0
					],
					[
						0,
						Math.PI / 2,
						0
					],
					[
						Math.PI / 2,
						0,
						Math.PI / 4
					]
				];
				const q = new three.Quaternion(), e = new three.Euler(), v = new three.Vector3();
				const quad = [
					[
						-1,
						-1,
						0,
						0,
						0
					],
					[
						1,
						-1,
						0,
						1,
						0
					],
					[
						-1,
						1,
						0,
						0,
						1
					],
					[
						1,
						1,
						0,
						1,
						1
					]
				];
				for (const rot of planes) {
					q.setFromEuler(e.set(rot[0], rot[1], rot[2]));
					for (const p of quad) {
						v.set(p[0], p[1], p[2]).applyQuaternion(q);
						pos.push(v.x, v.y, v.z);
						uvs.push(p[3], p[4]);
					}
					idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
					o += 4;
				}
				const g = new three.BufferGeometry();
				g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
				g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				g.setIndex(idx);
				return g;
			};
			this._geometries.impactFlash = buildStarFlash();
			this._geometries.energyArc = new three.RingGeometry(.93, 1, 24);
			const streakGeo = new three.ConeGeometry(.036, 1, 4, 1);
			streakGeo.translate(0, .5, 0);
			this._geometries.energyStreak = streakGeo;
			const shardGeo = new three.SphereGeometry(.14, 4, 2);
			shardGeo.scale(.68, 1.85, .68);
			shardGeo.computeVertexNormals();
			this._geometries.dimShard = shardGeo;
		}
		_buildSchedule() {
			const rng = this._mulberry32(this.params.seed);
			this.targetCenter = new three.Vector3(1.2, .05, 1.8);
			this.portalSlots = [
				{
					pos: new three.Vector3(-3.4, 7.8, -3.6),
					roll: .22,
					scale: 1.12,
					ax: 1.12,
					ay: 1.24,
					openAt: .06,
					closeAt: 5.62
				},
				{
					pos: new three.Vector3(.9, 9.2, -4.1),
					roll: -.12,
					scale: 1.22,
					ax: 1.16,
					ay: 1.26,
					openAt: .2,
					closeAt: 5.72
				},
				{
					pos: new three.Vector3(-5.6, 6.4, -2.4),
					roll: .28,
					scale: .92,
					ax: .98,
					ay: 1.18,
					openAt: .35,
					closeAt: 5.58
				},
				{
					pos: new three.Vector3(3.9, 9.6, -3.1),
					roll: -.22,
					scale: .98,
					ax: 1.06,
					ay: 1.2,
					openAt: .5,
					closeAt: 5.82
				},
				{
					pos: new three.Vector3(-1.2, 7, -2.4),
					roll: .14,
					scale: .96,
					ax: 1.02,
					ay: 1.24,
					openAt: .66,
					closeAt: 5.7
				},
				{
					pos: new three.Vector3(2.2, 7.5, -2.5),
					roll: -.16,
					scale: .9,
					ax: 1.04,
					ay: 1.22,
					openAt: .82,
					closeAt: 5.88
				},
				{
					pos: new three.Vector3(-4.2, 9.5, -4.7),
					roll: .24,
					scale: 1.02,
					ax: .98,
					ay: 1.22,
					openAt: .98,
					closeAt: 5.78
				},
				{
					pos: new three.Vector3(-.3, 10.6, -4.9),
					roll: -.08,
					scale: 1.08,
					ax: 1.14,
					ay: 1.22,
					openAt: 1.1,
					closeAt: 5.92
				},
				{
					pos: new three.Vector3(4.6, 7.8, -2.5),
					roll: -.24,
					scale: .86,
					ax: .98,
					ay: 1.18,
					openAt: 1.2,
					closeAt: 5.96
				}
			];
			const tmpRight = new three.Vector3();
			const tmpUp = new three.Vector3();
			const tmpMat = new three.Matrix4();
			const tmpRollQ = new three.Quaternion();
			const worldUp = new three.Vector3(0, 1, 0);
			for (let i = 0; i < this.portalSlots.length; i++) {
				const s = this.portalSlots[i];
				s.aimDir = new three.Vector3(this.targetCenter.x + (rng() - .5) * 1.4, this.targetCenter.y, this.targetCenter.z + (rng() - .5) * 1).sub(s.pos).normalize();
				tmpRight.crossVectors(worldUp, s.aimDir).normalize();
				tmpUp.crossVectors(s.aimDir, tmpRight).normalize();
				tmpMat.makeBasis(tmpRight, tmpUp, s.aimDir);
				s.quat = new three.Quaternion().setFromRotationMatrix(tmpMat);
				tmpRollQ.setFromAxisAngle(s.aimDir, s.roll);
				s.quat.premultiply(tmpRollQ);
				s.localRight = new three.Vector3(1, 0, 0).applyQuaternion(s.quat);
				s.localUp = new three.Vector3(0, 1, 0).applyQuaternion(s.quat);
				s.backOffset = s.pos.clone().addScaledVector(s.aimDir, -.04);
				s.frontSlitPos = s.pos.clone().addScaledVector(s.aimDir, .06);
				s.frontRingPos = s.pos.clone().addScaledVector(s.aimDir, .22);
			}
			this.maxMeteors = 60;
			this.meteors = [];
			for (let i = 0; i < this.maxMeteors; i++) {
				const portalIdx = i % this.portalSlots.length;
				const launchTime = 1.5 + i / this.maxMeteors * 3.88 + (rng() - .5) * .06;
				const flightDur = .36 + rng() * .14;
				const slot = this.portalSlots[portalIdx];
				const localU = 0;
				const localV = 0;
				const ox = slot.aimDir.x * .14;
				const oy = slot.aimDir.y * .14;
				const oz = slot.aimDir.z * .14;
				const start = new three.Vector3(slot.pos.x + ox, slot.pos.y + oy, slot.pos.z + oz);
				const angle = rng() * Math.PI * 2;
				const rad = Math.sqrt(rng()) * 3.7;
				const target = new three.Vector3(this.targetCenter.x + Math.cos(angle) * rad * 1.18, .05, this.targetCenter.z + Math.sin(angle) * rad * .86);
				const scale = .86 + rng() * .44;
				const impactTime = launchTime + flightDur;
				this.meteors.push({
					id: i,
					portalIdx,
					launchTime,
					flightDur,
					invFlightDur: 1 / flightDur,
					impactTime,
					localU,
					localV,
					ox,
					oy,
					oz,
					start,
					target,
					scale
				});
			}
			this.explosions = [];
			const upVec = new three.Vector3(0, 1, 0);
			for (let i = 0; i < this.maxMeteors; i++) {
				const m = this.meteors[i];
				const isMajor = i % 3 === 0;
				const puffSeeds = [];
				const puffCount = isMajor ? 4 : 2;
				for (let p = 0; p < puffCount; p++) {
					const pa = p / puffCount * Math.PI * 2 + rng() * .9;
					const pr = p === 0 ? .08 : .62 + rng() * .88;
					puffSeeds.push({
						ox: Math.cos(pa) * pr,
						oy: p === 0 ? .78 : .3 + rng() * 1.05,
						oz: Math.sin(pa) * pr,
						r: p === 0 ? isMajor ? 1.42 + rng() * .28 : 1.02 + rng() * .22 : .56 + rng() * .54,
						delay: p * .022,
						rotY: rng() * Math.PI * 2
					});
				}
				const spikeSeeds = [];
				const spikeCount = isMajor ? 9 : 4;
				for (let s = 0; s < spikeCount; s++) {
					const az = s / spikeCount * Math.PI * 2 + (rng() - .5) * .38;
					const isHero = isMajor && s < 3;
					const el = isHero ? .14 + rng() * .42 : .48 + rng() * .85;
					const dir = new three.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).normalize();
					const quat = new three.Quaternion().setFromUnitVectors(upVec, dir);
					spikeSeeds.push({
						dir,
						quat,
						len: (isHero ? 4.2 : isMajor ? 2.5 : 1.75) + rng() * (isHero ? 1.8 : 1.3),
						width: (isHero ? .95 : .68) + rng() * .45,
						tint: rng()
					});
				}
				const arcSeeds = [];
				const arcCount = isMajor ? 2 : 0;
				for (let a = 0; a < arcCount; a++) {
					const tiltQ = new three.Quaternion().setFromEuler(new three.Euler(Math.PI * .5 + (rng() - .5) * .44, rng() * Math.PI * 2, (rng() - .5) * .4));
					arcSeeds.push({
						quat: tiltQ,
						maxR: (a === 0 ? 2.15 : 1.72) + rng() * .52,
						yOff: 1.05 + a * .48 + rng() * .28,
						dirSign: a % 2 === 0 ? 1 : -1,
						phase: rng() * 6.28
					});
				}
				const streakSeeds = [];
				const streakCount = isMajor ? 7 : 3;
				for (let k = 0; k < streakCount; k++) {
					const az = k / streakCount * Math.PI * 2 + (rng() - .5) * .45;
					const el = .12 + rng() * 1.08;
					const dir = new three.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).normalize();
					const quat = new three.Quaternion().setFromUnitVectors(upVec, dir);
					streakSeeds.push({
						dir,
						quat,
						len: (isMajor ? 2.8 : 1.8) + rng() * 2.2,
						spd: 4.5 + rng() * 4.2,
						tint: rng()
					});
				}
				const rockSeeds = [];
				const rockCount = isMajor ? 4 : 2;
				for (let r = 0; r < rockCount; r++) {
					const az = rng() * Math.PI * 2;
					const spd = 3.8 + rng() * 6.2;
					rockSeeds.push({
						vx: Math.cos(az) * spd,
						vy: 5.8 + rng() * 6.8,
						vz: Math.sin(az) * spd,
						rx: (rng() - .5) * 13,
						ry: (rng() - .5) * 13,
						scale: r === 0 && isMajor ? 1.15 + rng() * .35 : .42 + rng() * .55
					});
				}
				const shardSeeds = [];
				const shardCount = isMajor ? 3 : 1;
				for (let d = 0; d < shardCount; d++) {
					const az = rng() * Math.PI * 2;
					const spd = 3.2 + rng() * 5.2;
					shardSeeds.push({
						vx: Math.cos(az) * spd,
						vy: 5.2 + rng() * 6.2,
						vz: Math.sin(az) * spd,
						rx: (rng() - .5) * 14,
						ry: (rng() - .5) * 14,
						scale: (isMajor ? .95 : .68) + rng() * .85,
						tint: rng()
					});
				}
				const crackSparks = [];
				const csCount = isMajor ? 5 : 2;
				for (let cs = 0; cs < csCount; cs++) {
					const ca = rng() * Math.PI * 2;
					const cr = .25 + rng() * 1.9;
					crackSparks.push({
						ox: Math.cos(ca) * cr,
						oz: Math.sin(ca) * cr,
						spdY: 1.2 + rng() * 2.2,
						driftX: (rng() - .5) * .6,
						driftZ: (rng() - .5) * .6,
						scale: .45 + rng() * .55,
						delay: .05 + rng() * .35,
						tint: rng()
					});
				}
				this.explosions.push({
					meteorIdx: i,
					pos: m.target.clone(),
					time: m.impactTime,
					scale: m.scale * (isMajor ? 1.22 : .84),
					crackRot: rng() * Math.PI * 2,
					isMajor,
					puffs: puffSeeds,
					spikes: spikeSeeds,
					arcs: arcSeeds,
					streaks: streakSeeds,
					rocks: rockSeeds,
					shards: shardSeeds,
					crackSparks
				});
			}
			this.suctionMotes = [];
			for (let i = 0; i < 84; i++) this.suctionMotes.push({
				portalIdx: i % this.portalSlots.length,
				ang: rng() * Math.PI * 2,
				dist: 1.8 + rng() * 2.7,
				elev: (rng() - .5) * 1.5,
				phase: rng(),
				speed: .82 + rng() * .75,
				size: .62 + rng() * .58
			});
			this.impactOrder = this.meteors.slice().sort((a, b) => a.impactTime - b.impactTime);
			this.impactTimes = Object.freeze(this.impactOrder.map((m) => m.impactTime));
			this.trailSparks = [];
			for (let i = 0; i < 140; i++) this.trailSparks.push({
				meteorIdx: i % this.maxMeteors,
				lag: .03 + rng() * .25,
				spreadX: (rng() - .5) * .62,
				spreadY: (rng() - .5) * .62,
				spreadZ: (rng() - .5) * .62,
				scale: .5 + rng() * .6
			});
		}
		_buildAllLayers() {
			this._uniforms = {
				uTime: { value: 0 },
				uPortalCol: { value: new three.Color(this.params.portalColor) },
				uPortalAccent: { value: new three.Color(this.params.portalAccent) },
				uMeteorCol: { value: new three.Color(this.params.meteorColor) },
				uExplosionCol: { value: new three.Color(this.params.explosionColor) },
				uDissolveTex: { value: this._textures.dissolve },
				uStarTex: { value: this._textures.stars },
				uDissolveGlow: { value: this.params.dissolveGlow }
			};
			const maxPortals = this.portalSlots.length;
			const pCoreGeo = this._geometries.portalCore.clone();
			const pCoreAttr = new three.InstancedBufferAttribute(new Float32Array(maxPortals * 3), 3);
			pCoreAttr.setUsage(three.DynamicDrawUsage);
			pCoreGeo.setAttribute("aPortalState", pCoreAttr);
			this._geometries.portalCoreInst = pCoreGeo;
			const portalCoreMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: true,
				side: three.DoubleSide,
				uniforms: {
					uTime: this._uniforms.uTime,
					uDissolveGlow: this._uniforms.uDissolveGlow,
					uPortalCol: this._uniforms.uPortalCol,
					uPortalAccent: this._uniforms.uPortalAccent,
					uDissolveTex: this._uniforms.uDissolveTex,
					uStarTex: this._uniforms.uStarTex
				},
				vertexShader: `
        attribute vec3 aPortalState;
        varying vec2 vUv;
        varying vec3 vState;
        void main() {
          vUv = uv; vState = aPortalState;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime;
        uniform float uDissolveGlow;
        uniform vec3 uPortalCol;
        uniform vec3 uPortalAccent;
        uniform sampler2D uDissolveTex;
        uniform sampler2D uStarTex;
        varying vec2 vUv;
        varying vec3 vState;

        void main() {
          float uDissolve = vState.x;
          float uOpenProgress = vState.y;
          float uSeed = vState.z;
          if (uOpenProgress < 0.01) discard;

          vec2 centered = (vUv - 0.5) * 2.0;
          float r = length(centered);
          float ang = atan(centered.y, centered.x);

          // Polar vortex UV for animated inward-swirling dimensional tunnel
          float spin = uTime * 2.4 + uSeed * 6.283;
          float spiralCoord = ang * 3.0 + r * 5.2 - spin;
          vec3 nTex = texture2D(uDissolveTex, vUv * 1.45 + vec2(uTime * 0.06 + uSeed, -uTime * 0.04)).rgb;
          vec2 vortexTex = vec2(nTex.r, nTex.g);

          // Texture-based dissolve erosion (5.6s-7.35s)
          float dissolveMap = mix(nTex.r, nTex.g, 0.45) * 0.78 + (1.0 - nTex.b) * 0.22;
          if (dissolveMap < uDissolve) discard;
          float edgeBand = smoothstep(uDissolve + 0.18, uDissolve + 0.01, dissolveMap) * smoothstep(0.0, 0.05, uDissolve);

          // Stepped anime cel-shaded swirling nebula arms (unified with explosion cel style!)
          float armWave = sin(spiralCoord + vortexTex.r * 3.2) * 0.5 + 0.5;
          float armBand1 = smoothstep(0.32, 0.48, armWave * (1.0 - r * 0.25));
          float armBand2 = smoothstep(0.62, 0.76, armWave * vortexTex.g + (1.0 - r) * 0.28);

          vec3 deepVoid = vec3(0.03, 0.02, 0.14);
          vec3 cobaltBand = mix(deepVoid, uPortalCol * 0.92, smoothstep(0.12, 0.78, nTex.r * 0.7 + armBand1 * 0.55));
          vec3 nebula = mix(cobaltBand, uPortalAccent * 0.95, armBand2 * 0.85);

          // Animated radial energy ripples pulsing outward from portal center
          float ripple = smoothstep(0.72, 0.96, sin(r * 16.0 - uTime * 8.5 + uSeed * 9.0) * 0.5 + 0.5);
          float rippleMask = ripple * smoothstep(0.88, 0.12, r) * smoothstep(0.05, 0.22, r);

          // Aspect-corrected rotating 4-point + 8-point anime star singularity core (zero horizontal stretching!)
          float corePulse = 0.86 + 0.14 * sin(uTime * 9.0 + uSeed * 14.0);
          vec2 starP = vec2(centered.x * 2.15, centered.y);
          float starR = length(starP);
          float ca = cos(-uTime * 1.55 + uSeed * 5.0), sa = sin(-uTime * 1.55 + uSeed * 5.0);
          vec2 rotC = mat2(ca, -sa, sa, ca) * starP;
          float coreCross = max(
            smoothstep(0.085, 0.0, abs(rotC.x)) * smoothstep(0.76 * corePulse, 0.0, abs(rotC.y)),
            smoothstep(0.085, 0.0, abs(rotC.y)) * smoothstep(0.76 * corePulse, 0.0, abs(rotC.x))
          );
          vec2 rotD = vec2(rotC.x + rotC.y, rotC.x - rotC.y) * 0.7071;
          float coreDiag = max(
            smoothstep(0.055, 0.0, abs(rotD.x)) * smoothstep(0.48 * corePulse, 0.0, abs(rotD.y)),
            smoothstep(0.055, 0.0, abs(rotD.y)) * smoothstep(0.48 * corePulse, 0.0, abs(rotD.x))
          );
          float coreOrb = smoothstep(0.40 * corePulse, 0.08, starR);
          float coreRing = smoothstep(0.055, 0.0, abs(starR - 0.50 * corePulse)) * (0.65 + 0.35 * sin(ang * 6.0 + uTime * 5.0));

          // Rotating parallax baked 512x512 galactic starfield
          float cs = cos(uTime * 0.22), ss = sin(uTime * 0.22);
          vec2 starUv = (mat2(cs, -ss, ss, cs) * centered) * vec2(0.70, 0.42) + vec2(0.5 + uSeed * 1.7, 0.5 + uSeed);
          vec3 stars = texture2D(uStarTex, starUv).rgb;
          float twinkle = 0.72 + 0.28 * sin(uTime * 5.8 + vUv.x * 18.0 + uSeed * 12.0);

          // Crisp anime cyan-magenta inner rim + dark-indigo outer ink border
          float innerRim = smoothstep(0.74, 0.92, r) * smoothstep(1.01, 0.89, r);
          float outerInk = smoothstep(0.89, 0.98, r);

          vec3 cyanHot = vec3(0.76, 0.96, 1.0);
          vec3 col = nebula;
          col += mix(uPortalCol * 1.15, cyanHot, 0.65) * rippleMask * 0.55;
          col += vec3(0.95, 0.99, 1.0) * (stars.b * 1.35 * twinkle + stars.g * 0.78);
          col += mix(uPortalAccent * 1.25, cyanHot, 0.72) * (coreOrb * 0.95 + coreCross * 1.15 + coreDiag * 0.75 + coreRing * 0.85);
          col += mix(vec3(0.38, 0.86, 1.0), uPortalAccent * 1.25, 0.55) * innerRim * 0.98;
          col = mix(col, vec3(0.04, 0.02, 0.14), outerInk * 0.82);
          col += mix(vec3(0.42, 0.96, 1.0), uPortalAccent * 1.45, 0.52) * edgeBand * uDissolveGlow * 1.45;

          float alpha = smoothstep(1.02, 0.86, r) * uOpenProgress;
          alpha = max(alpha, edgeBand * 0.95);
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
			});
			this._materials.portalCore = portalCoreMat;
			this.portalCoreInst = new three.InstancedMesh(pCoreGeo, portalCoreMat, maxPortals);
			this.portalCoreInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.portalCoreInst.frustumCulled = false;
			this.portalCoreInst.renderOrder = 3;
			this.root.add(this.portalCoreInst);
			const pBorderGeo = this._geometries.portalBorder.clone();
			const pBorderAttr = new three.InstancedBufferAttribute(new Float32Array(maxPortals * 3), 3);
			pBorderAttr.setUsage(three.DynamicDrawUsage);
			pBorderGeo.setAttribute("aPortalState", pBorderAttr);
			this._geometries.portalBorderInst = pBorderGeo;
			const portalBorderMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				uniforms: {
					uTime: this._uniforms.uTime,
					uDissolveGlow: this._uniforms.uDissolveGlow,
					uPortalCol: this._uniforms.uPortalCol,
					uPortalAccent: this._uniforms.uPortalAccent,
					uDissolveTex: this._uniforms.uDissolveTex
				},
				vertexShader: `
        attribute vec3 aPortalState;
        varying vec2 vUv; varying vec3 vState;
        void main() {
          vUv = uv; vState = aPortalState;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform float uDissolveGlow;
        uniform vec3 uPortalCol; uniform vec3 uPortalAccent; uniform sampler2D uDissolveTex;
        varying vec2 vUv; varying vec3 vState;
        void main() {
          float uDissolve = vState.x;
          float uOpenProgress = vState.y;
          if (uOpenProgress < 0.01) discard;
          vec3 n = texture2D(uDissolveTex, vec2(vUv.x * 3.0 + vState.z, vUv.y * 1.2 + uTime * 0.08)).rgb;
          float dissolveMap = mix(n.r, n.g, 0.48);
          if (dissolveMap < uDissolve) discard;

          float ringFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
          float edgeBand = smoothstep(uDissolve + 0.14, uDissolve + 0.01, dissolveMap) * smoothstep(0.0, 0.05, uDissolve);
          vec3 inkCol = mix(vec3(0.02, 0.01, 0.07), uPortalAccent * 0.72, smoothstep(0.55, 0.88, n.g));
          inkCol += mix(uPortalCol, uPortalAccent, 0.5) * edgeBand * uDissolveGlow * 1.25;
          float a = ringFade * 0.96 * uOpenProgress;
          if (a < 0.02) discard;
          gl_FragColor = vec4(inkCol, a);
        }
      `
			});
			this._materials.portalBorder = portalBorderMat;
			this.portalBorderInst = new three.InstancedMesh(pBorderGeo, portalBorderMat, maxPortals);
			this.portalBorderInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.portalBorderInst.frustumCulled = false;
			this.portalBorderInst.renderOrder = 2;
			this.root.add(this.portalBorderInst);
			const pSlitGeo = this._geometries.portalSlit.clone();
			const pSlitAttr = new three.InstancedBufferAttribute(new Float32Array(maxPortals), 1);
			pSlitAttr.setUsage(three.DynamicDrawUsage);
			pSlitGeo.setAttribute("aAlpha", pSlitAttr);
			this._geometries.portalSlitInst = pSlitGeo;
			const slitMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: { uColor: this._uniforms.uPortalAccent },
				vertexShader: `
        attribute float aAlpha; varying vec2 vUv; varying float vAlpha;
        void main() { vUv = uv; vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        uniform vec3 uColor; varying vec2 vUv; varying float vAlpha;
        void main() {
          vec2 c = (vUv - 0.5) * 2.0;
          float beam = exp(-abs(c.y) * 5.5) * smoothstep(1.0, 0.10, abs(c.x));
          vec3 col = mix(uColor, vec3(0.95, 0.98, 1.0), smoothstep(0.4, 0.95, beam));
          gl_FragColor = vec4(col * 1.30, beam * vAlpha);
        }
      `
			});
			this._materials.portalSlit = slitMat;
			this.portalSlitInst = new three.InstancedMesh(pSlitGeo, slitMat, maxPortals);
			this.portalSlitInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.portalSlitInst.frustumCulled = false;
			this.portalSlitInst.renderOrder = 4;
			this.root.add(this.portalSlitInst);
			const pRingGeo = this._geometries.portalRing.clone();
			const pRingAttr = new three.InstancedBufferAttribute(new Float32Array(maxPortals * 2), 2);
			pRingAttr.setUsage(three.DynamicDrawUsage);
			pRingGeo.setAttribute("aRingState", pRingAttr);
			this._geometries.portalRingInst = pRingGeo;
			const ringMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: this._uniforms.uTime,
					uCol1: this._uniforms.uPortalCol,
					uCol2: this._uniforms.uPortalAccent
				},
				vertexShader: `
        attribute vec2 aRingState; varying vec2 vUv; varying vec2 vRingState;
        void main() { vUv = uv; vRingState = aRingState; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        uniform float uTime; uniform vec3 uCol1; uniform vec3 uCol2;
        varying vec2 vUv; varying vec2 vRingState;
        void main() {
          float vAlpha = vRingState.x;
          float dirSign = sign(vRingState.y);
          float phase = abs(vRingState.y);
          vec2 c = (vUv - 0.5) * 2.0;
          float ang = atan(c.y, c.x);
          // Pure shader-space polar rotation -> elliptical contour stays 100% locked to portal silhouette!
          float majorArc = smoothstep(0.18, 0.30, sin(ang * 4.0 + uTime * 3.4 * dirSign + phase));
          float fineTicks = smoothstep(0.68, 0.82, sin(ang * 16.0 - uTime * 4.8 * dirSign + phase * 2.0));
          float mask = max(majorArc * 0.72, fineTicks * 0.48);
          vec3 col = mix(uCol1 * 1.25, uCol2 * 1.30, smoothstep(-0.3, 0.3, sin(ang * 2.0 - uTime * 2.2 * dirSign + phase)));
          col = mix(col, vec3(0.82, 0.97, 1.0), fineTicks * 0.65);
          gl_FragColor = vec4(col, mask * 0.74 * vAlpha);
        }
      `
			});
			this._materials.portalRing = ringMat;
			this.portalRingInst = new three.InstancedMesh(pRingGeo, ringMat, maxPortals);
			this.portalRingInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.portalRingInst.frustumCulled = false;
			this.portalRingInst.renderOrder = 3;
			this.root.add(this.portalRingInst);
			const moteMat = new three.MeshBasicMaterial({
				color: 16777215,
				transparent: true,
				opacity: .94,
				blending: three.AdditiveBlending,
				depthWrite: false
			});
			this._materials.mote = moteMat;
			this.moteInst = new three.InstancedMesh(this._geometries.spark, moteMat, this.suctionMotes.length);
			this.moteInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this._initInstanceColor(this.moteInst, this.suctionMotes.length);
			this.moteInst.frustumCulled = false;
			this.moteInst.renderOrder = 5;
			this.root.add(this.moteInst);
			const muzzleMat = new three.MeshBasicMaterial({
				map: this._textures.shockRing,
				color: 16777215,
				transparent: true,
				opacity: .92,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				depthWrite: false
			});
			this._materials.muzzle = muzzleMat;
			this.muzzleInst = new three.InstancedMesh(this._geometries.disc, muzzleMat, 20);
			this.muzzleInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this._initInstanceColor(this.muzzleInst, 20);
			this.muzzleInst.frustumCulled = false;
			this.muzzleInst.renderOrder = 6;
			this.root.add(this.muzzleInst);
			const maxActiveArrows = 36;
			const coreGeo = this._geometries.meteorCore.clone();
			const coreClipAttr = new three.InstancedBufferAttribute(/* @__PURE__ */ new Float32Array(144), 4);
			coreClipAttr.setUsage(three.DynamicDrawUsage);
			coreGeo.setAttribute("aClipPlane", coreClipAttr);
			const coreDisAttr = new three.InstancedBufferAttribute(new Float32Array(maxActiveArrows), 1);
			coreDisAttr.setUsage(three.DynamicDrawUsage);
			coreGeo.setAttribute("aDissolve", coreDisAttr);
			this._geometries.meteorCoreInst = coreGeo;
			const meteorCoreMat = new three.ShaderMaterial({
				side: three.FrontSide,
				uniforms: {
					uMeteorCol: this._uniforms.uMeteorCol,
					uPortalAccent: this._uniforms.uPortalAccent,
					uDissolveTex: this._uniforms.uDissolveTex
				},
				vertexShader: `
        attribute vec4 aClipPlane;
        attribute float aDissolve;
        varying vec2 vUv;
        varying float vClipDist;
        varying float vWorldY;
        varying float vDissolve;
        varying float vFresnel;
        void main() {
          vUv = uv; vDissolve = aDissolve;
          // The scheduled emission plane and instanced arrow use the same local coordinates.
          vec4 localPos = instanceMatrix * vec4(position, 1.0);
          vClipDist = dot(localPos.xyz, aClipPlane.xyz) + aClipPlane.w;
          vec4 wp = modelMatrix * localPos;
          vWorldY = wp.y;
          vec4 mv = viewMatrix * wp;
          vec3 N = normalize(normalMatrix * (mat3(instanceMatrix) * normal));
          vFresnel = pow(1.0 - clamp(dot(N, normalize(-mv.xyz)), 0.0, 1.0), 1.6);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform vec3 uMeteorCol; uniform vec3 uPortalAccent; uniform sampler2D uDissolveTex;
        varying vec2 vUv; varying float vClipDist; varying float vWorldY; varying float vDissolve; varying float vFresnel;
        void main() {
          if (vClipDist < 0.0 || vWorldY < 0.01) discard;
          float disEdge = 0.0;
          if (vDissolve > 0.001) {
            float dn = texture2D(uDissolveTex, vUv * 2.4).r;
            float dMap = dn * 0.72 + (1.0 - vUv.y) * 0.28;
            if (dMap < vDissolve) discard;
            disEdge = smoothstep(vDissolve + 0.18, vDissolve + 0.01, dMap) * smoothstep(0.0, 0.06, vDissolve);
          }
          float portalRim = smoothstep(0.26, 0.0, vClipDist);
          vec3 col = mix(vec3(1.0, 0.98, 0.84), uMeteorCol * 1.15, vFresnel * 0.72);
          col = mix(col, mix(vec3(0.55, 0.96, 1.0), uPortalAccent * 1.35, 0.5), portalRim * 0.85);
          col += mix(vec3(0.60, 0.96, 1.0), uMeteorCol * 1.5, 0.5) * disEdge * 1.35;
          gl_FragColor = vec4(col, 1.0);
        }
      `
			});
			this._materials.meteorCore = meteorCoreMat;
			this.meteorCoreInst = new three.InstancedMesh(coreGeo, meteorCoreMat, maxActiveArrows);
			this.meteorCoreInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.meteorCoreInst.frustumCulled = false;
			this.meteorCoreInst.renderOrder = 8;
			this.root.add(this.meteorCoreInst);
			const sheathGeo = this._geometries.meteorSheath.clone();
			const sheathClipAttr = new three.InstancedBufferAttribute(/* @__PURE__ */ new Float32Array(144), 4);
			sheathClipAttr.setUsage(three.DynamicDrawUsage);
			sheathGeo.setAttribute("aClipPlane", sheathClipAttr);
			const sheathDisAttr = new three.InstancedBufferAttribute(new Float32Array(maxActiveArrows), 1);
			sheathDisAttr.setUsage(three.DynamicDrawUsage);
			sheathGeo.setAttribute("aDissolve", sheathDisAttr);
			this._geometries.meteorSheathInst = sheathGeo;
			const sheathMat = new three.ShaderMaterial({
				transparent: false,
				depthWrite: true,
				side: three.FrontSide,
				uniforms: {
					uTime: this._uniforms.uTime,
					uMeteorCol: this._uniforms.uMeteorCol,
					uPortalAccent: this._uniforms.uPortalAccent,
					uDissolveTex: this._uniforms.uDissolveTex
				},
				vertexShader: `
        attribute vec4 aClipPlane;
        attribute float aDissolve;
        varying vec2 vUv;
        varying float vClipDist;
        varying float vWorldY;
        varying float vDissolve;
        varying float vNdotV;
        varying float vNdotL;
        void main() {
          vUv = uv; vDissolve = aDissolve;
          // The scheduled emission plane and instanced arrow use the same local coordinates.
          vec4 localPos = instanceMatrix * vec4(position, 1.0);
          vClipDist = dot(localPos.xyz, aClipPlane.xyz) + aClipPlane.w;
          vec4 wp = modelMatrix * localPos;
          vWorldY = wp.y;
          vec4 mv = viewMatrix * wp;
          vec3 N = normalize(normalMatrix * (mat3(instanceMatrix) * normal));
          vec3 WN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
          vNdotV = clamp(dot(N, normalize(-mv.xyz)), 0.0, 1.0);
          vNdotL = dot(WN, normalize(vec3(-0.35, 0.80, 0.45))) * 0.5 + 0.5;
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform vec3 uMeteorCol; uniform vec3 uPortalAccent; uniform sampler2D uDissolveTex;
        varying vec2 vUv; varying float vClipDist; varying float vWorldY; varying float vDissolve; varying float vNdotV; varying float vNdotL;
        void main() {
          if (vClipDist < 0.0 || vWorldY < 0.01) discard;

          float n = texture2D(uDissolveTex, vec2(vUv.x * 2.0, vUv.y * 2.2 - uTime * 4.2)).r;
          // Impact Texture Dissolve: arrow burns & disintegrates smoothly with glowing cyan/gold rift edge!
          float dMap = n * 0.72 + (1.0 - vUv.y) * 0.28;
          if (vDissolve > 0.001 && dMap < vDissolve) discard;
          float disEdge = smoothstep(vDissolve + 0.20, vDissolve + 0.01, dMap) * smoothstep(0.0, 0.06, vDissolve);

          float fresnel = pow(1.0 - vNdotV, 1.45);
          vec3 whiteGold = vec3(1.0, 0.98, 0.78);
          vec3 gold = vec3(1.0, 0.90, 0.34);
          vec3 fieryOrange = uMeteorCol * 1.12;
          vec3 crimsonEdge = vec3(0.92, 0.11, 0.08);
          vec3 darkCrimsonInk = vec3(0.32, 0.02, 0.06);

          float barbMask = smoothstep(0.45, 0.92, vUv.x + (1.0 - vUv.y) * 0.25 + (n - 0.5) * 0.18);
          vec3 col = mix(gold, fieryOrange, smoothstep(0.25, 0.65, barbMask));
          col = mix(col, crimsonEdge, smoothstep(0.55, 0.88, barbMask));
          float bevelLit = smoothstep(0.52, 0.68, vNdotL * 0.55 + vNdotV * 0.45) * smoothstep(0.75, 0.15, vUv.x);
          col = mix(col, whiteGold, bevelLit * 0.88);
          col = mix(col, darkCrimsonInk, smoothstep(0.72, 0.90, fresnel) * 0.65);

          float portalSlice = smoothstep(0.28, 0.0, vClipDist);
          col = mix(col, mix(vec3(0.65, 0.96, 1.0), uPortalAccent * 1.35, 0.45), portalSlice * 0.88);
          col += mix(vec3(0.55, 0.96, 1.0), uPortalAccent * 1.45, 0.45) * disEdge * 1.45;

          gl_FragColor = vec4(col, 1.0);
        }
      `
			});
			this._materials.meteorSheath = sheathMat;
			this.meteorSheathInst = new three.InstancedMesh(sheathGeo, sheathMat, maxActiveArrows);
			this.meteorSheathInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.meteorSheathInst.frustumCulled = false;
			this.meteorSheathInst.renderOrder = 9;
			this.root.add(this.meteorSheathInst);
			const trailGeo = this._geometries.meteorTrail.clone();
			const trailClipAttr = new three.InstancedBufferAttribute(/* @__PURE__ */ new Float32Array(144), 4);
			trailClipAttr.setUsage(three.DynamicDrawUsage);
			trailGeo.setAttribute("aClipPlane", trailClipAttr);
			const trailDisAttr = new three.InstancedBufferAttribute(new Float32Array(maxActiveArrows), 1);
			trailDisAttr.setUsage(three.DynamicDrawUsage);
			trailGeo.setAttribute("aDissolve", trailDisAttr);
			this._geometries.meteorTrailInst = trailGeo;
			const trailMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending,
				uniforms: {
					uTime: this._uniforms.uTime,
					uMeteorCol: this._uniforms.uMeteorCol,
					uPortalCol: this._uniforms.uPortalCol,
					uPortalAccent: this._uniforms.uPortalAccent,
					uDissolveTex: this._uniforms.uDissolveTex
				},
				vertexShader: `
        attribute vec4 aClipPlane;
        attribute float aDissolve;
        varying vec2 vUv;
        varying float vClipDist;
        varying float vWorldY;
        varying float vDissolve;
        void main() {
          vUv = uv; vDissolve = aDissolve;
          // The scheduled emission plane and instanced arrow use the same local coordinates.
          vec4 localPos = instanceMatrix * vec4(position, 1.0);
          vClipDist = dot(localPos.xyz, aClipPlane.xyz) + aClipPlane.w;
          vec4 wp = modelMatrix * localPos;
          vWorldY = wp.y;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform vec3 uMeteorCol; uniform vec3 uPortalCol; uniform vec3 uPortalAccent; uniform sampler2D uDissolveTex;
        varying vec2 vUv; varying float vClipDist; varying float vWorldY; varying float vDissolve;
        void main() {
          if (vClipDist < 0.0 || vWorldY < 0.01) discard;
          float disEdge = 0.0;
          if (vDissolve > 0.001) {
            float dn = texture2D(uDissolveTex, vec2(vUv.x * 2.0, vUv.y * 3.2 - uTime * 2.0)).r;
            float dMap = dn * 0.65 + vUv.y * 0.35;
            if (dMap < vDissolve) discard;
            disEdge = smoothstep(vDissolve + 0.16, vDissolve + 0.01, dMap) * smoothstep(0.0, 0.05, vDissolve);
          }
          float across = 1.0 - abs(vUv.x - 0.5) * 2.0;
          float spine = smoothstep(0.56, 0.90, across);
          float along = smoothstep(0.0, 0.18, vUv.y);
          float pulse = 0.88 + 0.12 * sin(vUv.y * 22.0 - uTime * 26.0);
          vec3 outerCol = mix(uPortalCol * 1.15, uPortalAccent * 1.28, smoothstep(0.15, 0.70, vUv.y));
          outerCol = mix(outerCol, uMeteorCol * 1.22, smoothstep(0.78, 0.98, vUv.y));
          vec3 col = mix(outerCol, vec3(0.98, 0.99, 1.0), spine);
          col += vec3(0.75, 0.96, 1.0) * disEdge * 1.15;
          float alpha = smoothstep(0.03, 0.34, across) * along * pulse * 0.96 * (1.0 - vDissolve * 0.45);
          if (alpha < 0.03) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
			});
			this._materials.meteorTrail = trailMat;
			this.meteorTrailInst = new three.InstancedMesh(trailGeo, trailMat, maxActiveArrows);
			this.meteorTrailInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.meteorTrailInst.frustumCulled = false;
			this.meteorTrailInst.renderOrder = 7;
			this.root.add(this.meteorTrailInst);
			const sparkMat = new three.MeshBasicMaterial({
				color: 16777215,
				transparent: true,
				opacity: .95,
				blending: three.AdditiveBlending,
				depthWrite: false
			});
			this._materials.spark = sparkMat;
			this.sparkInst = new three.InstancedMesh(this._geometries.spark, sparkMat, this.trailSparks.length);
			this.sparkInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this._initInstanceColor(this.sparkInst, this.trailSparks.length);
			this.sparkInst.frustumCulled = false;
			this.sparkInst.renderOrder = 10;
			this.root.add(this.sparkInst);
			const scorchMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uTime: this._uniforms.uTime,
					uIntensity: { value: 0 },
					uDissolve: { value: 0 },
					uScorchTex: { value: this._textures.scorch },
					uDissolveTex: this._uniforms.uDissolveTex,
					uPortalCol: this._uniforms.uPortalCol,
					uExplosionCol: this._uniforms.uExplosionCol
				},
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uIntensity; uniform float uDissolve;
        uniform sampler2D uScorchTex; uniform sampler2D uDissolveTex;
        uniform vec3 uPortalCol; uniform vec3 uExplosionCol;
        varying vec2 vUv;
        void main() {
          vec3 sc = texture2D(uScorchTex, vUv).rgb; // R=razor main cracks, G=hairline spiderweb, B=crater soot
          float dn = texture2D(uDissolveTex, vUv * 2.4).r;
          if (dn < uDissolve) discard;
          float rDist = length((vUv - 0.5) * 2.0);
          // Animated energy pulse racing outward along the razor-thin fractures!
          float energyPulse = 0.68 + 0.32 * sin(rDist * 14.0 - uTime * 7.5);
          float thinMain = smoothstep(0.14, 0.65, sc.r);
          float hairline = smoothstep(0.16, 0.60, sc.g);
          float crackMask = max(thinMain, hairline * 0.72);
          if (crackMask < 0.02) discard;
          vec3 col = mix(uPortalCol * 1.15, uExplosionCol * 1.35, hairline * 0.8 + rDist * 0.4);
          col = mix(col, vec3(0.88, 0.98, 1.0), smoothstep(0.45, 0.92, sc.r) * energyPulse);
          float a = crackMask * uIntensity * 0.88;
          gl_FragColor = vec4(col * (0.85 + 0.35 * energyPulse), a);
        }
      `
			});
			this._materials.scorch = scorchMat;
			this.scorchMesh = new three.Mesh(this._geometries.disc, scorchMat);
			this.scorchMesh.position.set(1.2, .032, 1.8);
			this.scorchMesh.scale.set(5.4, 1, 4.4);
			this.scorchMesh.renderOrder = 2;
			this.root.add(this.scorchMesh);
			const maxCracks = 24;
			const crackGlowGeo = this._geometries.disc.clone();
			const crackGlowAttr = new three.InstancedBufferAttribute(/* @__PURE__ */ new Float32Array(48), 2);
			crackGlowAttr.setUsage(three.DynamicDrawUsage);
			crackGlowGeo.setAttribute("aCrackState", crackGlowAttr);
			this._geometries.crackGlowInst = crackGlowGeo;
			const crackGlowMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.NormalBlending,
				uniforms: {
					uTime: this._uniforms.uTime,
					uScorchTex: { value: this._textures.scorch },
					uDissolveTex: this._uniforms.uDissolveTex,
					uMeteorCol: this._uniforms.uMeteorCol,
					uPortalCol: this._uniforms.uPortalCol,
					uExplosionCol: this._uniforms.uExplosionCol
				},
				vertexShader: `
        attribute vec2 aCrackState; varying vec2 vUv; varying vec2 vState;
        void main() { vUv = uv; vState = aCrackState; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        uniform float uTime; uniform sampler2D uScorchTex; uniform sampler2D uDissolveTex;
        uniform vec3 uMeteorCol; uniform vec3 uPortalCol; uniform vec3 uExplosionCol;
        varying vec2 vUv; varying vec2 vState;
        void main() {
          float age = vState.x;
          if (age > 0.44) {
            float dn = texture2D(uDissolveTex, vUv * 2.4 + vec2(vState.y)).r;
            if (dn < smoothstep(0.45, 1.0, age)) discard;
          }
          vec3 sc = texture2D(uScorchTex, vUv).rgb;
          float soot = sc.b * 0.58;
          float thinMain = smoothstep(0.16, 0.70, sc.r);
          float hairline = smoothstep(0.18, 0.65, sc.g);
          float crackMask = max(thinMain, hairline * 0.78);
          float fadeOut = 1.0 - smoothstep(0.65, 1.0, age);
          float alpha = max(soot * 0.82, crackMask * 0.98) * fadeOut;
          if (alpha < 0.02) discard;

          float rDist = length((vUv - 0.5) * 2.0);
          float heat = 1.0 - smoothstep(0.0, 0.28, age);
          vec3 darkCrater = vec3(0.03, 0.02, 0.09);
          vec3 coolCol = mix(uPortalCol * 1.22, uExplosionCol * 1.38, rDist * 0.8 + hairline * 0.4);
          vec3 glowCol = mix(coolCol, mix(uMeteorCol * 1.35, vec3(1.0, 0.96, 0.75), 0.55), heat * (1.0 - rDist * 0.45));
          glowCol = mix(glowCol, vec3(0.92, 0.99, 1.0), smoothstep(0.55, 0.95, sc.r) * (0.65 + 0.35 * heat));
          float pulse = 0.80 + 0.20 * sin(rDist * 18.0 - uTime * 11.0 + vState.y * 8.0);
          vec3 col = mix(darkCrater, glowCol * pulse * 1.18, smoothstep(0.08, 0.45, crackMask));
          gl_FragColor = vec4(col, alpha);
        }
      `
			});
			this._materials.crackGlow = crackGlowMat;
			this.crackGlowInst = new three.InstancedMesh(crackGlowGeo, crackGlowMat, maxCracks);
			this.crackGlowInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.crackGlowInst.frustumCulled = false;
			this.crackGlowInst.renderOrder = 2;
			this.root.add(this.crackGlowInst);
			const maxCrackSparks = 72;
			const crackSparkMat = new three.MeshBasicMaterial({
				color: 16777215,
				transparent: true,
				opacity: .94,
				blending: three.AdditiveBlending,
				depthWrite: false
			});
			this._materials.crackSpark = crackSparkMat;
			this.crackSparkInst = new three.InstancedMesh(this._geometries.spark, crackSparkMat, maxCrackSparks);
			this.crackSparkInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this._initInstanceColor(this.crackSparkInst, maxCrackSparks);
			this.crackSparkInst.frustumCulled = false;
			this.crackSparkInst.renderOrder = 11;
			this.root.add(this.crackSparkInst);
			const maxClouds = 96;
			const cloudGeo = this._geometries.cloudSphere.clone();
			const cloudLifeInit = new three.InstancedBufferAttribute(/* @__PURE__ */ new Float32Array(192), 2);
			cloudLifeInit.setUsage(three.DynamicDrawUsage);
			cloudGeo.setAttribute("aLife", cloudLifeInit);
			this._geometries.cloudInstGeo = cloudGeo;
			const cloudMat = new three.ShaderMaterial({
				transparent: false,
				depthWrite: true,
				side: three.FrontSide,
				uniforms: {
					uTime: this._uniforms.uTime,
					uPortalCol: this._uniforms.uPortalCol,
					uExplosionCol: this._uniforms.uExplosionCol,
					uMeteorCol: this._uniforms.uMeteorCol,
					uDissolveTex: this._uniforms.uDissolveTex
				},
				vertexShader: `
        uniform float uTime;
        attribute vec2 aLife;
        varying vec3 vNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying vec2 vUv;
        varying vec2 vLife;

        void main() {
          vUv = uv; vLife = aLife;
          vec3 dir = normalize(position);
          // Fast vectorized watertight 3D billow strictly by unit direction (zero seam cracks!)
          vec3 s1 = sin(dir * 3.8 + vec3(aLife.y + uTime * 2.1, -uTime * 1.7, aLife.y));
          float disp = (s1.x * s1.y * s1.z * 0.30 + sin(dot(dir, vec3(7.1, 6.5, 7.3)) + aLife.y) * 0.08) * (0.72 + 0.50 * aLife.x);
          vec3 displaced = position + dir * disp;

          vec4 worldPos = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
          vec4 mvPos = viewMatrix * worldPos;
          mat3 instN = mat3(instanceMatrix);
          vec3 nObj = normalize(dir + vec3(disp * 0.55));
          vWorldNormal = normalize(mat3(modelMatrix) * (instN * nObj));
          vNormal = normalize(normalMatrix * (instN * nObj));
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
				fragmentShader: `
        uniform vec3 uPortalCol;
        uniform vec3 uExplosionCol;
        uniform vec3 uMeteorCol;
        uniform sampler2D uDissolveTex;
        varying vec3 vNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying vec2 vUv;
        varying vec2 vLife;

        void main() {
          float age = vLife.x;
          float erodeRim = 0.0;
          if (age > 0.44) {
            float n = texture2D(uDissolveTex, vUv * 2.2 + vec2(vLife.y * 0.37, age * 0.35)).r;
            float erodeCut = smoothstep(0.45, 0.98, age);
            if (n < erodeCut) discard;
            erodeRim = smoothstep(erodeCut + 0.11, erodeCut + 0.01, n) * smoothstep(0.44, 0.54, age);
          }

          vec3 N = normalize(vNormal);
          vec3 WN = normalize(vWorldNormal);
          vec3 V = normalize(vViewDir);
          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 1.50);

          float ndotl = dot(WN, normalize(vec3(-0.42, 0.78, 0.46))) * 0.5 + 0.5;
          float celTerm = ndotl * 0.62 + ndotv * 0.38;

          // Warm-to-cool causal energy transition: rich amber-gold heat at impact onset -> crisp cyan-white/cobalt/magenta cel cloud!
          float onsetHeat = (1.0 - smoothstep(0.0, 0.24, age)) * smoothstep(0.28, 0.80, ndotv);
          vec3 warmAmber = mix(uMeteorCol * 1.05, vec3(0.96, 0.72, 0.22), 0.42);
          vec3 litCyanWhite = mix(vec3(0.84, 0.96, 1.0), warmAmber * 1.12, onsetHeat * 0.82);
          vec3 electricBlue = mix(uPortalCol, vec3(0.12, 0.46, 0.98), 0.52);
          vec3 deepIndigoShadow = mix(vec3(0.08, 0.04, 0.32), uExplosionCol * 0.45, 0.38);
          vec3 hotMagentaRim = mix(uExplosionCol * 1.22, vec3(0.94, 0.22, 1.0), 0.48);

          float litBand = smoothstep(0.56, 0.64, celTerm) * (1.0 - smoothstep(0.42, 0.90, age));
          float midBand = smoothstep(0.36, 0.44, celTerm);
          float rimBand = smoothstep(0.46, 0.64, fresnel);
          float darkInkOutline = smoothstep(0.76, 0.89, fresnel);

          vec3 col = mix(deepIndigoShadow, electricBlue, midBand);
          col = mix(col, litCyanWhite, litBand);
          col = mix(col, hotMagentaRim, rimBand * (1.0 - age * 0.28));
          col = mix(col, vec3(0.05, 0.02, 0.16), darkInkOutline * 0.88);

          // Crisp glowing cyan-magenta comic erosion edge during cloud dissipation
          col += mix(vec3(0.50, 0.96, 1.0), hotMagentaRim * 1.25, 0.55) * erodeRim * 1.15;
          col *= mix(0.98, 0.65, smoothstep(0.4, 0.95, age));
          gl_FragColor = vec4(col, 1.0);
        }
      `
			});
			this._materials.cloud = cloudMat;
			this.cloudInst = new three.InstancedMesh(cloudGeo, cloudMat, maxClouds);
			this.cloudInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.cloudInst.frustumCulled = false;
			this.cloudInst.renderOrder = 11;
			this.root.add(this.cloudInst);
			const maxSpikes = 192;
			const spikeGeo = this._geometries.burstSpike.clone();
			const spikeTintInit = new three.InstancedBufferAttribute(new Float32Array(maxSpikes), 1);
			spikeTintInit.setUsage(three.DynamicDrawUsage);
			spikeGeo.setAttribute("aTint", spikeTintInit);
			this._geometries.spikeInstGeo = spikeGeo;
			const spikeMat = new three.ShaderMaterial({
				transparent: false,
				depthWrite: true,
				side: three.FrontSide,
				uniforms: {
					uPortalCol: this._uniforms.uPortalCol,
					uExplosionCol: this._uniforms.uExplosionCol
				},
				vertexShader: `
        attribute float aTint;
        varying vec2 vUv; varying float vTint;
        varying vec3 vNormal; varying vec3 vWorldNormal; varying vec3 vViewDir;
        void main() {
          vUv = uv; vTint = aTint;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vec4 mv = viewMatrix * wp;
          mat3 instN = mat3(instanceMatrix);
          vWorldNormal = normalize(mat3(modelMatrix) * (instN * normal));
          vNormal = normalize(normalMatrix * (instN * normal));
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform vec3 uPortalCol; uniform vec3 uExplosionCol;
        varying vec2 vUv; varying float vTint;
        varying vec3 vNormal; varying vec3 vWorldNormal; varying vec3 vViewDir;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 WN = normalize(vWorldNormal);
          vec3 V = normalize(vViewDir);
          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 1.40);

          // IDENTICAL directional Toon lighting & 4-band palette as Layer 12 cloudMat -> seamless anime fusion!
          float ndotl = dot(WN, normalize(vec3(-0.42, 0.78, 0.46))) * 0.5 + 0.5;
          float celTerm = ndotl * 0.52 + ndotv * 0.48;

          vec3 rootCyanWhite = vec3(0.74, 0.91, 0.98);
          vec3 electricBlue = mix(uPortalCol, vec3(0.12, 0.46, 0.98), 0.52);
          vec3 deepIndigo = mix(vec3(0.08, 0.04, 0.34), uExplosionCol * 0.50, 0.38);
          vec3 hotMagentaRim = mix(uExplosionCol * 1.22, vec3(0.94, 0.22, 1.0), 0.48);

          // Root smoothly matches cloud cyan-white body, transitioning along shaft into cobalt/magenta cel-bands!
          float rootBlend = 1.0 - smoothstep(0.0, 0.34, vUv.y);
          float litBand = smoothstep(0.50, 0.62, celTerm) * (1.0 - smoothstep(0.32, 0.85, vUv.y));
          float midBand = smoothstep(0.28, 0.40, celTerm);
          vec3 shaftTint = mix(electricBlue, hotMagentaRim * 0.88, vTint * 0.65 * smoothstep(0.25, 0.85, vUv.y));

          vec3 col = mix(deepIndigo, shaftTint, midBand);
          col = mix(col, rootCyanWhite, max(litBand * 0.85, rootBlend * 0.88));
          // Vibrant hot-magenta anime Fresnel rim + crisp dark-indigo ink outline matching explosion clouds!
          col = mix(col, hotMagentaRim, smoothstep(0.42, 0.64, fresnel) * 0.88);
          col = mix(col, vec3(0.05, 0.02, 0.16), smoothstep(0.70, 0.86, fresnel) * 0.90);

          gl_FragColor = vec4(col, 1.0);
        }
      `
			});
			this._materials.spike = spikeMat;
			this.spikeInst = new three.InstancedMesh(spikeGeo, spikeMat, maxSpikes);
			this.spikeInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.spikeInst.frustumCulled = false;
			this.spikeInst.renderOrder = 12;
			this.root.add(this.spikeInst);
			const shockMat = new three.MeshBasicMaterial({
				map: this._textures.shockRing,
				color: 16777215,
				transparent: true,
				opacity: .88,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				depthWrite: false
			});
			this._materials.shock = shockMat;
			this.shockInst = new three.InstancedMesh(this._geometries.disc, shockMat, 24);
			this.shockInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this._initInstanceColor(this.shockInst, 24);
			this.shockInst.frustumCulled = false;
			this.shockInst.renderOrder = 6;
			this.root.add(this.shockInst);
			const maxRocks = 84;
			const rockMat = new three.ShaderMaterial({
				side: three.FrontSide,
				uniforms: { uExplosionCol: this._uniforms.uExplosionCol },
				vertexShader: `
        varying float vLit; varying float vRim;
        void main() {
          vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
          vec3 N = normalize(normalMatrix * (mat3(instanceMatrix) * normal));
          vLit = dot(N, normalize(vec3(0.4, 0.8, 0.45))) * 0.5 + 0.5;
          vRim = pow(1.0 - clamp(dot(N, normalize(-mv.xyz)), 0.0, 1.0), 2.2);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform vec3 uExplosionCol; varying float vLit; varying float vRim;
        void main() {
          vec3 col = mix(vec3(0.16, 0.13, 0.22), vec3(0.68, 0.60, 0.52), smoothstep(0.42, 0.58, vLit));
          col += uExplosionCol * vRim * 0.42;
          gl_FragColor = vec4(col, 1.0);
        }
      `
			});
			this._materials.rock = rockMat;
			this.rockInst = new three.InstancedMesh(this._geometries.rock, rockMat, maxRocks);
			this.rockInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.rockInst.frustumCulled = false;
			this.rockInst.renderOrder = 13;
			this.root.add(this.rockInst);
			const maxSmoke = 48;
			const smokeGeo = this._geometries.smokeSphere.clone();
			const smokeLifeInit = new three.InstancedBufferAttribute(/* @__PURE__ */ new Float32Array(96), 2);
			smokeLifeInit.setUsage(three.DynamicDrawUsage);
			smokeGeo.setAttribute("aLife", smokeLifeInit);
			this._geometries.smokeInstGeo = smokeGeo;
			const smokeMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.FrontSide,
				uniforms: {
					uPortalCol: this._uniforms.uPortalCol,
					uExplosionCol: this._uniforms.uExplosionCol,
					uDissolveTex: this._uniforms.uDissolveTex
				},
				vertexShader: `
        attribute vec2 aLife; varying float vFresnel; varying vec2 vUv; varying vec2 vLife;
        void main() {
          vUv = uv; vLife = aLife;
          vec3 dir = normalize(position);
          vec3 s1 = sin(dir * 3.5 + vec3(aLife.y * 4.0, aLife.x * 2.8, aLife.y * 2.5));
          float disp = (s1.x * s1.y * s1.z * 0.28 + sin(dot(dir, vec3(6.2, 5.8, 6.4)) + aLife.y * 3.0) * 0.09);
          vec3 displaced = position + dir * disp;
          vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(displaced, 1.0);
          vec3 N = normalize(normalMatrix * (mat3(instanceMatrix) * normalize(dir + vec3(disp * 0.5))));
          vFresnel = pow(1.0 - clamp(dot(N, normalize(-mv.xyz)), 0.0, 1.0), 1.8);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform vec3 uPortalCol; uniform vec3 uExplosionCol; uniform sampler2D uDissolveTex;
        varying float vFresnel; varying vec2 vUv; varying vec2 vLife;
        void main() {
          float age = vLife.x;
          float n = texture2D(uDissolveTex, vUv * 1.8 + vec2(vLife.y, -age * 0.45)).r;
          float cut = smoothstep(0.28, 0.98, age);
          if (n < cut) discard;
          vec3 baseCol = mix(vec3(0.12, 0.10, 0.26), uPortalCol * 0.48, 0.35);
          vec3 col = mix(baseCol, uExplosionCol * 0.85, vFresnel * 0.72);
          gl_FragColor = vec4(col, smoothstep(cut, cut + 0.16, n) * (1.0 - age) * 0.56);
        }
      `
			});
			this._materials.smoke = smokeMat;
			this.smokeInst = new three.InstancedMesh(smokeGeo, smokeMat, maxSmoke);
			this.smokeInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.smokeInst.frustumCulled = false;
			this.smokeInst.renderOrder = 10;
			this.root.add(this.smokeInst);
			const maxFlashes = 18;
			const flashGeo = this._geometries.impactFlash.clone();
			const flashAttr = new three.InstancedBufferAttribute(new Float32Array(maxFlashes), 1);
			flashAttr.setUsage(three.DynamicDrawUsage);
			flashGeo.setAttribute("aAge", flashAttr);
			this._geometries.flashInstGeo = flashGeo;
			const flashMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uMeteorCol: this._uniforms.uMeteorCol,
					uPortalAccent: this._uniforms.uPortalAccent,
					uBlastGlow: { value: 1 }
				},
				vertexShader: `
        attribute float aAge; varying vec2 vUv; varying float vAge;
        void main() { vUv = uv; vAge = aAge; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        uniform vec3 uMeteorCol; uniform vec3 uPortalAccent; uniform float uBlastGlow;
        varying vec2 vUv; varying float vAge;
        void main() {
          vec2 c = (vUv - 0.5) * 2.0;
          float r = length(c);
          float crossRay = max(
            smoothstep(0.075, 0.0, abs(c.x)) * smoothstep(1.0, 0.0, abs(c.y)),
            smoothstep(0.075, 0.0, abs(c.y)) * smoothstep(1.0, 0.0, abs(c.x))
          );
          float core = smoothstep(0.28, 0.0, r);
          float mask = max(crossRay * 0.92, core * 0.85);
          float fade = 1.0 - smoothstep(0.0, 1.0, vAge);
          vec3 col = mix(mix(uMeteorCol, uPortalAccent, vAge), vec3(0.92, 0.97, 1.0), smoothstep(0.38, 0.92, mask));
          float a = mask * fade * 0.84;
          // Adjust the soft colored fringe while keeping the bright impact core intact.
          if (uBlastGlow != 1.0) {
            float fringe = (1.0 - smoothstep(0.12, 0.48, mask)) * smoothstep(0.18, 0.36, r);
            if (uBlastGlow < 1.0) a *= mix(1.0, uBlastGlow, fringe);
            else a += fringe * (1.0 - smoothstep(0.15, 0.85, r)) * 0.32 * (uBlastGlow - 1.0) * fade;
          }
          if (a < 0.02) discard;
          gl_FragColor = vec4(col * 1.12, a);
        }
      `
			});
			this._materials.impactFlash = flashMat;
			this.impactFlashInst = new three.InstancedMesh(flashGeo, flashMat, maxFlashes);
			this.impactFlashInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.impactFlashInst.frustumCulled = false;
			this.impactFlashInst.renderOrder = 14;
			this.root.add(this.impactFlashInst);
			const maxArcs = 32;
			const arcGeo = this._geometries.energyArc.clone();
			const arcAttr = new three.InstancedBufferAttribute(/* @__PURE__ */ new Float32Array(96), 3);
			arcAttr.setUsage(three.DynamicDrawUsage);
			arcGeo.setAttribute("aArcState", arcAttr);
			this._geometries.arcInstGeo = arcGeo;
			const arcMat = new three.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: three.AdditiveBlending,
				uniforms: {
					uPortalCol: this._uniforms.uPortalCol,
					uExplosionCol: this._uniforms.uExplosionCol
				},
				vertexShader: `
        attribute vec3 aArcState; varying vec2 vUv; varying vec3 vArc;
        void main() { vUv = uv; vArc = aArcState; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }
      `,
				fragmentShader: `
        uniform vec3 uPortalCol; uniform vec3 uExplosionCol;
        varying vec2 vUv; varying vec3 vArc;
        void main() {
          float age = vArc.x;
          float dirSign = sign(vArc.y);
          float phase = abs(vArc.y);
          vec2 c = (vUv - 0.5) * 2.0;
          float rNorm = clamp((length(c) - 0.93) / 0.07, 0.0, 1.0);
          // Visible high-speed angular rotation + progressive dual-end sharp taper erosion!
          float ang = atan(c.y, c.x) + age * 6.4 * dirSign + phase;
          float arc1 = sin(ang * 2.0) * 0.5 + 0.5;
          float arc2 = sin(ang * 3.0 + 1.7) * 0.5 + 0.5;
          float trim = mix(0.38, 0.94, age);
          float arcEnv = smoothstep(trim, trim + 0.22, max(arc1, arc2 * 0.82));
          // Taper radial thickness smoothly to needle tips at both ends of each broken arc!
          float radialEdge = 1.0 - abs(rNorm - 0.5) * 2.0;
          float mask = smoothstep(0.10, 0.55, radialEdge * arcEnv);
          if (mask < 0.04) discard;
          vec3 col = mix(uPortalCol * 1.05, uExplosionCol * 1.15, sin(ang) * 0.5 + 0.5);
          col = mix(col, vec3(0.55, 0.92, 1.0), smoothstep(0.70, 0.98, mask) * 0.28);
          float alpha = mask * (1.0 - smoothstep(0.55, 1.0, age)) * 0.85;
          gl_FragColor = vec4(col * 1.08, alpha);
        }
      `
			});
			this._materials.energyArc = arcMat;
			this.energyArcInst = new three.InstancedMesh(arcGeo, arcMat, maxArcs);
			this.energyArcInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.energyArcInst.frustumCulled = false;
			this.energyArcInst.renderOrder = 13;
			this.root.add(this.energyArcInst);
			const maxStreaks = 120;
			const streakMat = new three.MeshBasicMaterial({
				color: 16777215,
				transparent: true,
				opacity: .92,
				blending: three.AdditiveBlending,
				depthWrite: false
			});
			this._materials.energyStreak = streakMat;
			this.streakInst = new three.InstancedMesh(this._geometries.energyStreak, streakMat, maxStreaks);
			this.streakInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this._initInstanceColor(this.streakInst, maxStreaks);
			this.streakInst.frustumCulled = false;
			this.streakInst.renderOrder = 13;
			this.root.add(this.streakInst);
			const maxShards = 56;
			const shardGeo = this._geometries.dimShard.clone();
			const shardTintAttr = new three.InstancedBufferAttribute(new Float32Array(maxShards), 1);
			shardTintAttr.setUsage(three.DynamicDrawUsage);
			shardGeo.setAttribute("aTint", shardTintAttr);
			this._geometries.shardInstGeo = shardGeo;
			const shardMat = new three.ShaderMaterial({
				side: three.FrontSide,
				uniforms: {
					uPortalCol: this._uniforms.uPortalCol,
					uExplosionCol: this._uniforms.uExplosionCol
				},
				vertexShader: `
        attribute float aTint; varying float vTint; varying float vFacet;
        void main() {
          vTint = aTint;
          vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
          vec3 N = normalize(normalMatrix * (mat3(instanceMatrix) * normal));
          vFacet = clamp(dot(N, normalize(-mv.xyz)), 0.0, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform vec3 uPortalCol; uniform vec3 uExplosionCol;
        varying float vTint; varying float vFacet;
        void main() {
          vec3 base = mix(vec3(0.28, 0.85, 1.0), uExplosionCol * 1.25, vTint);
          vec3 col = mix(uPortalCol * 0.55, base, smoothstep(0.18, 0.65, vFacet));
          col = mix(col, vec3(0.95, 0.99, 1.0), smoothstep(0.74, 0.94, vFacet));
          gl_FragColor = vec4(col, 1.0);
        }
      `
			});
			this._materials.dimShard = shardMat;
			this.shardInst = new three.InstancedMesh(shardGeo, shardMat, maxShards);
			this.shardInst.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.shardInst.frustumCulled = false;
			this.shardInst.renderOrder = 14;
			this.root.add(this.shardInst);
		}
		setVisualOptions({ quantity, arrowSize, blastSize, blastGlow }) {
			if (quantity === this.quantity && arrowSize === this.arrowSize && blastSize === this.blastSize && blastGlow === this.blastGlow) return false;
			if (quantity !== this.quantity) {
				this.quantity = quantity;
				this.selectedMeteors = quantity === this.maxMeteors ? null : new Uint8Array(this.maxMeteors);
				if (this.selectedMeteors) {
					const order = this.impactOrder;
					const chosen = Array.from({ length: quantity }, (_, i) => order[Math.round(i * (order.length - 1) / (quantity - 1))].id);
					const primary = this.explosions.findIndex((ex) => ex.isMajor);
					if (!chosen.includes(primary)) {
						let nearest = 1;
						for (let i = 2; i < chosen.length - 1; i++) if (Math.abs(this.meteors[chosen[i]].impactTime - this.meteors[primary].impactTime) < Math.abs(this.meteors[chosen[nearest]].impactTime - this.meteors[primary].impactTime)) nearest = i;
						chosen[nearest] = primary;
					}
					for (const id of chosen) this.selectedMeteors[id] = 1;
				}
				this.impactTimes = Object.freeze(this.impactOrder.filter((m) => !this.selectedMeteors || this.selectedMeteors[m.id]).map((m) => m.impactTime));
			}
			this.arrowSize = arrowSize;
			this.blastSize = blastSize;
			this.blastGlow = blastGlow;
			this._materials.impactFlash.uniforms.uBlastGlow.value = blastGlow;
			this._dirty = true;
			return true;
		}
		setTime(t) {
			const clamped = Math.max(0, Math.min(this.duration, t));
			if (!this._dirty && Math.abs(clamped - this._lastEvalTime) < 1e-6) return;
			this._dirty = false;
			this._lastEvalTime = clamped;
			this.time = clamped;
			this._uniforms.uTime.value = this.time;
			const pCount = Math.min(this.portalSlots.length, Math.max(1, Math.round(this.params.portalCount)));
			const activeMeteorsCount = this.maxMeteors;
			const selectedMeteors = this.selectedMeteors;
			const coreStateAttr = this._geometries.portalCoreInst.attributes.aPortalState;
			const borderStateAttr = this._geometries.portalBorderInst.attributes.aPortalState;
			const slitAlphaAttr = this._geometries.portalSlitInst.attributes.aAlpha;
			const ringStateAttr = this._geometries.portalRingInst.attributes.aRingState;
			let activePortals = 0, activeSlits = 0, activeRings = 0;
			for (let i = 0; i < pCount; i++) {
				const s = this.portalSlots[i];
				const openAge = this.time - s.openAt;
				if (openAge < 0) continue;
				const closeAge = this.time - s.closeAt;
				if (closeAge >= 1.45) continue;
				const openT = this._clamp01(openAge / .34);
				const popScale = this._easeOutBack(openT);
				const sx = s.scale * s.ax * (.25 + .75 * popScale);
				const sy = s.scale * s.ay * (.06 + .94 * this._smoothstep(.08, 1, openT));
				const barragePulse = this.time >= 1.5 && this.time <= 5.5 ? 1 + .035 * Math.sin(this.time * 18 + i * 2.1) : 1;
				const closeT = closeAge > 0 ? this._clamp01(closeAge / 1.45) : 0;
				const dissolveVal = closeT > 0 ? Math.pow(closeT, 1.08) * 1.02 : (1 - this._smoothstep(0, .25, openT)) * .45;
				const shrinkClose = 1 - .14 * closeT;
				const openProg = this._smoothstep(0, .18, openT);
				this._v3.set(sx * barragePulse * shrinkClose, sy * barragePulse * shrinkClose, 1);
				this._m1.compose(s.pos, s.quat, this._v3);
				this.portalCoreInst.setMatrixAt(activePortals, this._m1);
				coreStateAttr.setXYZ(activePortals, dissolveVal, openProg, i * .37);
				this._m1.compose(s.backOffset, s.quat, this._v3);
				this.portalBorderInst.setMatrixAt(activePortals, this._m1);
				borderStateAttr.setXYZ(activePortals, dissolveVal, this._smoothstep(0, .22, openT), i * .37 + .11);
				activePortals++;
				if (openAge < .3) {
					const slitAlpha = Math.sin(openAge / .3 * Math.PI) * 1.15;
					if (slitAlpha > .01) {
						this._v3.set(s.scale * (.4 + .9 * openT), s.scale * (1.2 - .8 * openT), 1);
						this._m1.compose(s.frontSlitPos, s.quat, this._v3);
						this.portalSlitInst.setMatrixAt(activeSlits, this._m1);
						slitAlphaAttr.setX(activeSlits, slitAlpha);
						activeSlits++;
					}
				}
				const ringAlpha = this._smoothstep(.1, .4, openT) * (1 - this._smoothstep(0, .72, closeT));
				if (ringAlpha > .02) {
					this._v3.set(1.62 * sx, .58 * sy, 1);
					this._m1.compose(s.frontRingPos, s.quat, this._v3);
					this.portalRingInst.setMatrixAt(activeRings, this._m1);
					ringStateAttr.setXY(activeRings, ringAlpha, (i % 2 === 0 ? 1 : -1) * (1 + i * .85));
					activeRings++;
				}
			}
			this._commitInst(this.portalCoreInst, activePortals, false);
			this._commitAttr(coreStateAttr, activePortals, 3);
			this._commitInst(this.portalBorderInst, activePortals, false);
			this._commitAttr(borderStateAttr, activePortals, 3);
			this._commitInst(this.portalSlitInst, activeSlits, false);
			this._commitAttr(slitAlphaAttr, activeSlits, 1);
			this._commitInst(this.portalRingInst, activeRings, false);
			this._commitAttr(ringStateAttr, activeRings, 2);
			let moteCount = 0;
			if (this.time < 1.85) {
				const globalFade = 1 - this._smoothstep(1.35, 1.85, this.time);
				this._col1.set(this.params.portalColor).lerp(this._colWhite, .55);
				this._col2.set(this.params.portalAccent).lerp(this._colWhite, .45);
				for (let i = 0; i < this.suctionMotes.length; i++) {
					const mt = this.suctionMotes[i];
					const slot = this.portalSlots[mt.portalIdx % pCount];
					if (this.time < slot.openAt + .04) continue;
					const cycle = (this.time * mt.speed + mt.phase) % 1;
					const r = mt.dist * (1 - cycle);
					const ang = mt.ang + cycle * 2.2;
					this._v1.set(slot.pos.x + Math.cos(ang) * r, slot.pos.y + mt.elev * (1 - cycle) + Math.sin(ang) * r * .4, slot.pos.z + Math.sin(ang) * r * .7);
					this._v2.copy(slot.pos).sub(this._v1).normalize();
					this._q1.setFromUnitVectors(this._fwd, this._v2);
					const sc = mt.size * Math.sin(cycle * Math.PI) * globalFade;
					if (sc <= .01) continue;
					this._v3.set(sc * .65, sc * .65, sc * 1.9);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.moteInst.setMatrixAt(moteCount, this._m1);
					this.moteInst.setColorAt(moteCount, i % 2 === 0 ? this._col1 : this._col2);
					moteCount++;
				}
			}
			this._commitInst(this.moteInst, moteCount, true);
			if (this.time < 1.32) {
				this._commitInst(this.muzzleInst, 0, true);
				this._commitInst(this.meteorCoreInst, 0, false);
				this._commitInst(this.meteorSheathInst, 0, false);
				this._commitInst(this.meteorTrailInst, 0, false);
				this._commitInst(this.sparkInst, 0, true);
				this._commitInst(this.shockInst, 0, true);
				this._commitInst(this.cloudInst, 0, false);
				this._commitInst(this.spikeInst, 0, false);
				this._commitInst(this.rockInst, 0, false);
				this._commitInst(this.smokeInst, 0, false);
				this._commitInst(this.impactFlashInst, 0, false);
				this._commitInst(this.energyArcInst, 0, false);
				this._commitInst(this.streakInst, 0, true);
				this._commitInst(this.shardInst, 0, false);
				this._commitInst(this.crackGlowInst, 0, false);
				this._commitInst(this.crackSparkInst, 0, true);
				this.scorchMesh.visible = false;
				return;
			}
			let muzzleCount = 0, meteorCount = 0;
			const coreClipAttr = this._geometries.meteorCoreInst.attributes.aClipPlane;
			const sheathClipAttr = this._geometries.meteorSheathInst.attributes.aClipPlane;
			const trailClipAttr = this._geometries.meteorTrailInst.attributes.aClipPlane;
			const coreDisAttr = this._geometries.meteorCoreInst.attributes.aDissolve;
			const sheathDisAttr = this._geometries.meteorSheathInst.attributes.aDissolve;
			const trailDisAttr = this._geometries.meteorTrailInst.attributes.aDissolve;
			if (this.time >= 1.32 && this.time < 6.35) {
				this._col1.set(this.params.meteorColor).lerp(this._colWhite, .5);
				const emergeDur = .14;
				const impactFadeDur = .24;
				for (let i = 0; i < activeMeteorsCount; i++) {
					if (selectedMeteors && !selectedMeteors[i]) continue;
					const m = this.meteors[i];
					const age = this.time - m.launchTime;
					if (age < -.14 || age > m.flightDur + impactFadeDur) continue;
					const pSlot = this.portalSlots[m.portalIdx % pCount];
					this._v4.copy(pSlot.pos);
					this._v2.copy(m.target).sub(this._v4).normalize();
					const burstAge = age + emergeDur * .55;
					if (burstAge >= 0 && burstAge < .26 && muzzleCount < 20) {
						const mt = burstAge / .26;
						const mScale = (.45 + mt * 1.45) * m.scale;
						this._q1.setFromUnitVectors(this._up, pSlot.aimDir);
						this._v3.set(mScale, 1, mScale);
						this._m1.compose(this._v4, this._q1, this._v3);
						this.muzzleInst.setMatrixAt(muzzleCount, this._m1);
						this._col3.copy(this._col1).multiplyScalar((1 - mt) * .95);
						this.muzzleInst.setColorAt(muzzleCount, this._col3);
						muzzleCount++;
					}
					if (meteorCount < 36) {
						const s = m.scale * this.arrowSize;
						const behindDist = 1.95 * s;
						let dissolve = 0;
						if (age < 0) {
							const eu = (age + emergeDur) / emergeDur;
							const slide = -behindDist + (behindDist + .15) * (eu * eu * (3 - 2 * eu));
							this._v1.copy(this._v4).addScaledVector(this._v2, slide);
						} else if (age <= m.flightDur) {
							const u = age * m.invFlightDur;
							const easeU = u * (.76 + .24 * u);
							this._v1.lerpVectors(this._v4, m.target, easeU);
							this._v1.addScaledVector(this._v2, .15 * (1 - easeU));
						} else {
							const du = (age - m.flightDur) / impactFadeDur;
							dissolve = Math.pow(du, .85) * 1.04;
							this._v1.copy(m.target).addScaledVector(this._v2, .22);
						}
						this._q1.setFromUnitVectors(this._fwd, this._v2);
						const planeW = -pSlot.aimDir.dot(pSlot.pos);
						this._v3.set(s * .95, s * .95, s * 1.05);
						this._m1.compose(this._v1, this._q1, this._v3);
						this.meteorCoreInst.setMatrixAt(meteorCount, this._m1);
						coreClipAttr.setXYZW(meteorCount, pSlot.aimDir.x, pSlot.aimDir.y, pSlot.aimDir.z, planeW);
						coreDisAttr.setX(meteorCount, dissolve);
						this._v3.set(s * 1.08, s * 1.08, s * 1.12);
						this._m1.compose(this._v1, this._q1, this._v3);
						this.meteorSheathInst.setMatrixAt(meteorCount, this._m1);
						sheathClipAttr.setXYZW(meteorCount, pSlot.aimDir.x, pSlot.aimDir.y, pSlot.aimDir.z, planeW);
						sheathDisAttr.setX(meteorCount, dissolve);
						const trailLen = 8.8 * s;
						this._v3.set(s * .9, s * .9, trailLen);
						this._m1.compose(this._v1, this._q1, this._v3);
						this.meteorTrailInst.setMatrixAt(meteorCount, this._m1);
						trailClipAttr.setXYZW(meteorCount, pSlot.aimDir.x, pSlot.aimDir.y, pSlot.aimDir.z, planeW);
						trailDisAttr.setX(meteorCount, dissolve);
						meteorCount++;
					}
				}
			}
			this._commitInst(this.muzzleInst, muzzleCount, true);
			this._commitInst(this.meteorCoreInst, meteorCount, false);
			this._commitAttr(coreClipAttr, meteorCount, 4);
			this._commitAttr(coreDisAttr, meteorCount, 1);
			this._commitInst(this.meteorSheathInst, meteorCount, false);
			this._commitAttr(sheathClipAttr, meteorCount, 4);
			this._commitAttr(sheathDisAttr, meteorCount, 1);
			this._commitInst(this.meteorTrailInst, meteorCount, false);
			this._commitAttr(trailClipAttr, meteorCount, 4);
			this._commitAttr(trailDisAttr, meteorCount, 1);
			let sparkCount = 0;
			if (this.time < 6.2) {
				this._col1.set(this.params.meteorColor).lerp(this._colWhite, .45);
				this._col2.set(this.params.portalAccent).lerp(this._colWhite, .45);
				for (let i = 0; i < this.trailSparks.length; i++) {
					const sp = this.trailSparks[i];
					if (selectedMeteors && !selectedMeteors[sp.meteorIdx]) continue;
					const m = this.meteors[sp.meteorIdx];
					const age = this.time - (m.launchTime + sp.lag);
					if (age < 0 || age > m.flightDur + .18) continue;
					const u = this._clamp01(age * m.invFlightDur);
					const pSlot = this.portalSlots[m.portalIdx % pCount];
					this._v4.copy(pSlot.pos).addScaledVector(pSlot.aimDir, .14);
					this._v1.lerpVectors(this._v4, m.target, u * (.76 + .24 * u));
					this._v1.x += sp.spreadX * (.35 + u);
					this._v1.y += sp.spreadY * (.35 + u);
					this._v1.z += sp.spreadZ * (.35 + u);
					this._v2.copy(m.target).sub(this._v4).normalize();
					this._q1.setFromUnitVectors(this._fwd, this._v2);
					const sc = sp.scale * (1 - this._smoothstep(m.flightDur - .05, m.flightDur + .18, age));
					if (sc <= .02) continue;
					this._v3.set(sc * .65, sc * .65, sc * 2.1);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.sparkInst.setMatrixAt(sparkCount, this._m1);
					this.sparkInst.setColorAt(sparkCount, i % 3 === 0 ? this._col2 : this._col1);
					sparkCount++;
				}
			}
			this._commitInst(this.sparkInst, sparkCount, true);
			const scorchRamp = this._smoothstep(1.85, 2.75, this.time);
			const scorchDissolve = this._smoothstep(5.85, 7.35, this.time);
			this._materials.scorch.uniforms.uIntensity.value = scorchRamp * (1 - scorchDissolve * .85);
			this._materials.scorch.uniforms.uDissolve.value = scorchDissolve;
			this.scorchMesh.visible = scorchRamp > .01 && scorchDissolve < .99;
			let cloudCount = 0, spikeCount = 0, shockCount = 0, rockCount = 0, smokeCount = 0;
			let flashCount = 0, arcCount = 0, streakCount = 0, shardCount = 0;
			let crackCount = 0, crackSparkCount = 0;
			const cloudLifeAttr = this._geometries.cloudInstGeo.attributes.aLife;
			const smokeLifeAttr = this._geometries.smokeInstGeo.attributes.aLife;
			const spikeTintAttr = this._geometries.spikeInstGeo.attributes.aTint;
			const flashAgeAttr = this._geometries.flashInstGeo.attributes.aAge;
			const arcStateAttr = this._geometries.arcInstGeo.attributes.aArcState;
			const shardTintAttr = this._geometries.shardInstGeo.attributes.aTint;
			const crackGlowAttr = this._geometries.crackGlowInst.attributes.aCrackState;
			this._col1.set(this.params.portalColor).lerp(this._colSpikeBlueRef, .35);
			this._col2.set(this.params.explosionColor).lerp(this._colSpikeMagRef, .35);
			const blastSize = this.blastSize;
			for (let i = 0; i < activeMeteorsCount; i++) {
				if (selectedMeteors && !selectedMeteors[i]) continue;
				const ex = this.explosions[i];
				const age = this.time - ex.time;
				if (age < 0 || age > 1.95) continue;
				const blastScale = ex.scale * blastSize;
				if (age < .1 && flashCount < 18) {
					const fu = age / .1;
					const fScale = (ex.isMajor ? 1.45 : .9) * blastScale * (1 - fu * .45);
					this._v1.set(ex.pos.x, .48 * blastScale, ex.pos.z);
					this._q1.setFromAxisAngle(this._up, i * 1.7 + fu * .9);
					this._v3.set(fScale, fScale, fScale);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.impactFlashInst.setMatrixAt(flashCount, this._m1);
					flashAgeAttr.setX(flashCount, fu);
					flashCount++;
				}
				if (age < 1.85 && crackCount < 24 && (ex.isMajor || i % 2 === 0)) {
					const cu = age / 1.85;
					const shatterGrow = .35 + .65 * Math.pow(this._smoothstep(0, .08, age), .45);
					const cRad = (ex.isMajor ? 2.55 : 1.55) * blastScale * shatterGrow;
					this._q1.setFromAxisAngle(this._up, ex.crackRot);
					this._v3.set(cRad, 1, cRad);
					this._v1.set(ex.pos.x, .026 + crackCount % 5 * .002, ex.pos.z);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.crackGlowInst.setMatrixAt(crackCount, this._m1);
					crackGlowAttr.setXY(crackCount, cu, i * .27);
					crackCount++;
				}
				if (age > .05 && age < 1.55 && crackSparkCount < 72) for (let cs = 0; cs < ex.crackSparks.length; cs++) {
					if (crackSparkCount >= 72) break;
					const sp = ex.crackSparks[cs];
					const sAge = age - sp.delay;
					if (sAge <= 0 || sAge > 1.05) continue;
					const su = sAge / 1.05;
					const sc = sp.scale * blastScale * Math.sin(su * Math.PI);
					if (sc < .02) continue;
					this._v1.set(ex.pos.x + sp.ox * blastScale + sp.driftX * sAge * blastSize, .08 + sp.spdY * sAge * blastSize, ex.pos.z + sp.oz * blastScale + sp.driftZ * sAge * blastSize);
					this._q1.setFromUnitVectors(this._fwd, this._up);
					this._v3.set(sc * .35, sc * .35, sc * 1.45);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.crackSparkInst.setMatrixAt(crackSparkCount, this._m1);
					this._col3.copy(sp.tint > .55 ? this._col2 : this._col1).lerp(this._colWhite, .45);
					this.crackSparkInst.setColorAt(crackSparkCount, this._col3);
					crackSparkCount++;
				}
				if (age < .44 && shockCount < 24) {
					const st = age / .44;
					const r = (.85 + Math.pow(st, .48) * 3.65) * blastScale;
					this._v1.set(ex.pos.x, .09 + st * .05, ex.pos.z);
					this._q1.setFromAxisAngle(this._up, i * 1.37);
					this._v3.set(r, 1, r);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.shockInst.setMatrixAt(shockCount, this._m1);
					this._col3.copy(this._col1).lerp(this._col2, st).multiplyScalar(this.params.lightBackground ? .85 * (1 - st * .55) : (1 - st) * .95);
					this.shockInst.setColorAt(shockCount, this._col3.multiplyScalar(this.blastGlow));
					shockCount++;
				}
				if (ex.arcs.length > 0 && age > .03 && age < .62 && arcCount < 32) {
					const au = (age - .03) / .59;
					const expand = Math.pow(this._smoothstep(0, .45, au), .55) * (.72 + .38 * au);
					for (let a = 0; a < ex.arcs.length; a++) {
						if (arcCount >= 32) break;
						const ar = ex.arcs[a];
						const rad = ar.maxR * blastScale * expand;
						this._v1.set(ex.pos.x, ar.yOff * blastScale + au * .45 * blastSize, ex.pos.z);
						this._v3.set(rad, rad, 1);
						this._m1.compose(this._v1, ar.quat, this._v3);
						this.energyArcInst.setMatrixAt(arcCount, this._m1);
						arcStateAttr.setXYZ(arcCount, au, ar.dirSign * (ar.phase + .5), a);
						arcCount++;
					}
				}
				const cloudDur = ex.isMajor ? .92 : .64;
				if (age < cloudDur && cloudCount < 96) for (let p = 0; p < ex.puffs.length; p++) {
					if (cloudCount >= 96) break;
					const pf = ex.puffs[p];
					const pAge = age - pf.delay;
					if (pAge <= 0 || pAge >= cloudDur) continue;
					const u = pAge / cloudDur;
					const grow = (.48 + .52 * Math.pow(this._smoothstep(0, .16, u), .45)) * (.88 + .36 * u);
					const rad = pf.r * blastScale * grow;
					this._v1.set(ex.pos.x + pf.ox * blastScale * (.68 + .52 * u), ex.pos.y + pf.oy * blastScale * (.55 + .7 * u), ex.pos.z + pf.oz * blastScale * (.68 + .52 * u));
					this._q1.setFromAxisAngle(this._up, pf.rotY + u * .45);
					this._v3.set(rad, rad * (.94 + .14 * (1 - u)), rad);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.cloudInst.setMatrixAt(cloudCount, this._m1);
					cloudLifeAttr.setXY(cloudCount, u, i * .19 + p * .73);
					cloudCount++;
				}
				const spikeDur = ex.isMajor ? .52 : .36;
				if (age < spikeDur && spikeCount < 192) {
					const u = age / spikeDur;
					const shoot = .62 + .38 * Math.pow(this._smoothstep(0, .14, u), .4);
					const taper = 1 - this._smoothstep(.28, 1, u);
					for (let s = 0; s < ex.spikes.length; s++) {
						if (spikeCount >= 192) break;
						const sp = ex.spikes[s];
						const len = sp.len * blastScale * shoot * (.5 + .5 * taper);
						const wid = sp.width * blastScale * taper * 1.42;
						if (len < .05 || wid < .025) continue;
						const pullDist = (.1 + Math.pow(u, 1.15) * .85) * blastScale;
						this._v1.set(ex.pos.x, ex.pos.y + .58 * blastScale, ex.pos.z).addScaledVector(sp.dir, pullDist);
						this._v3.set(wid, len, wid);
						this._m1.compose(this._v1, sp.quat, this._v3);
						this.spikeInst.setMatrixAt(spikeCount, this._m1);
						spikeTintAttr.setX(spikeCount, sp.tint);
						spikeCount++;
					}
				}
				const streakDur = ex.isMajor ? .42 : .3;
				if (age < streakDur && streakCount < 120) {
					const u = age / streakDur;
					const fade = 1 - this._smoothstep(.3, 1, u);
					for (let k = 0; k < ex.streaks.length; k++) {
						if (streakCount >= 120) break;
						const st = ex.streaks[k];
						const travel = (.45 + Math.pow(u, .65) * st.spd * streakDur) * blastScale;
						const len = st.len * blastScale * (.55 + .45 * fade);
						const wid = (.85 + .45 * fade) * blastScale * fade;
						if (wid < .04) continue;
						this._v1.set(ex.pos.x, ex.pos.y + .42 * blastScale, ex.pos.z).addScaledVector(st.dir, travel);
						this._v3.set(wid, len, wid);
						this._m1.compose(this._v1, st.quat, this._v3);
						this.streakInst.setMatrixAt(streakCount, this._m1);
						const shift = this._smoothstep(.38, .95, u) * .85 + st.tint * .22;
						this._col3.set(this.params.meteorColor).lerp(this._col2, this._clamp01(shift));
						if (st.tint > .75) this._col3.lerp(this._colWhite, .35);
						this._col3.multiplyScalar(this.params.lightBackground ? .85 : .55 + .45 * fade);
						this.streakInst.setColorAt(streakCount, this._col3);
						streakCount++;
					}
				}
				if (age < 1.28 && rockCount < 84) {
					const u = age / 1.28;
					const shrink = 1 - this._smoothstep(.75, 1, u);
					for (let r = 0; r < ex.rocks.length; r++) {
						if (rockCount >= 84) break;
						const rk = ex.rocks[r];
						let py = .22 + rk.vy * age - 7.75 * age * age;
						if (py < .14) py = .14 + Math.abs(py - .14) * .28;
						this._v1.set(ex.pos.x + rk.vx * age * blastSize, py * blastSize, ex.pos.z + rk.vz * age * blastSize);
						this._euler.set(rk.rx * age, rk.ry * age, (rk.rx + rk.ry) * .5 * age);
						this._q1.setFromEuler(this._euler);
						const sc = rk.scale * blastScale * shrink;
						this._v3.set(sc, sc, sc);
						this._m1.compose(this._v1, this._q1, this._v3);
						this.rockInst.setMatrixAt(rockCount, this._m1);
						rockCount++;
					}
				}
				if (age < 1.05 && shardCount < 56) {
					const u = age / 1.05;
					const shrink = 1 - this._smoothstep(.62, 1, u);
					for (let d = 0; d < ex.shards.length; d++) {
						if (shardCount >= 56) break;
						const sh = ex.shards[d];
						let py = .28 + sh.vy * age - 6 * age * age;
						if (py < .12) py = .12;
						this._v1.set(ex.pos.x + sh.vx * age * blastSize, py * blastSize, ex.pos.z + sh.vz * age * blastSize);
						this._euler.set(sh.rx * age, sh.ry * age, sh.rx * .6 * age);
						this._q1.setFromEuler(this._euler);
						const sc = sh.scale * blastScale * shrink;
						this._v3.set(sc, sc, sc);
						this._m1.compose(this._v1, this._q1, this._v3);
						this.shardInst.setMatrixAt(shardCount, this._m1);
						shardTintAttr.setX(shardCount, sh.tint);
						shardCount++;
					}
				}
				if (ex.isMajor && age > .24 && age < 1.46 && smokeCount < 48) {
					const su = (age - .24) / 1.22;
					this._v1.set(ex.pos.x + Math.sin(i * 2.3) * .52 * su * blastSize, .74 + su * 2.85 * blastScale, ex.pos.z + Math.cos(i * 1.9) * .52 * su * blastSize);
					const rad = (.82 + su * 1.15) * blastScale;
					this._q1.setFromAxisAngle(this._up, i + su);
					this._v3.set(rad, rad * .88, rad);
					this._m1.compose(this._v1, this._q1, this._v3);
					this.smokeInst.setMatrixAt(smokeCount, this._m1);
					smokeLifeAttr.setXY(smokeCount, su, i * .41);
					smokeCount++;
				}
			}
			this._commitInst(this.impactFlashInst, flashCount, false);
			this._commitAttr(flashAgeAttr, flashCount, 1);
			this._commitInst(this.shockInst, shockCount, true);
			this._commitInst(this.energyArcInst, arcCount, false);
			this._commitAttr(arcStateAttr, arcCount, 3);
			this._commitInst(this.cloudInst, cloudCount, false);
			this._commitAttr(cloudLifeAttr, cloudCount, 2);
			this._commitInst(this.spikeInst, spikeCount, false);
			this._commitAttr(spikeTintAttr, spikeCount, 1);
			this._commitInst(this.streakInst, streakCount, true);
			this._commitInst(this.rockInst, rockCount, false);
			this._commitInst(this.shardInst, shardCount, false);
			this._commitAttr(shardTintAttr, shardCount, 1);
			this._commitInst(this.smokeInst, smokeCount, false);
			this._commitAttr(smokeLifeAttr, smokeCount, 2);
			this._commitInst(this.crackGlowInst, crackCount, false);
			this._commitAttr(crackGlowAttr, crackCount, 2);
			this._commitInst(this.crackSparkInst, crackSparkCount, true);
		}
		dispose() {
			for (const layer of this.root.children) if (layer.isInstancedMesh) layer.dispose();
			this.root.removeFromParent();
			this.root.clear();
			Object.values(this._textures).forEach((t) => t && t.dispose());
			Object.values(this._geometries).forEach((g) => g && g.dispose());
			Object.values(this._materials).forEach((m) => m && m.dispose());
		}
	};
	const layerNames = Object.freeze([
		"Galaxy portal",
		"Fractured portal rim",
		"Portal light slit",
		"Portal rune rim",
		"Portal suction motes",
		"Launch flash",
		"Arrow core",
		"Sculpted arrowhead",
		"Crossed arrow trail",
		"Trail sparks",
		"Scorch field",
		"Ground fractures",
		"Ground sparks",
		"Blast clouds",
		"Blast spikes",
		"Shock rings",
		"Flying rocks",
		"Rising smoke",
		"White-hot impact flash",
		"Broken energy rings",
		"Radial streaks",
		"Dimensional shards"
	]);
	function normalizeHyperdimensionalMeteorArrowOptions(options = {}) {
		return {
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			...normalizeMeteorArrowControls(options)
		};
	}
	function createHyperdimensionalMeteorArrowEffect(spec, options = {}) {
		const { duration, maxParticles } = HYPERDIMENSIONAL_METEOR_ARROW;
		const lifecycle = {
			start: 1.5,
			end: 1.65,
			...spec.lifecycle
		};
		const group = new three.Group();
		group.name = spec.id;
		group.userData.layerNames = layerNames;
		const normalize = (options) => ({
			color: HYPERDIMENSIONAL_METEOR_ARROW.color,
			density: 1,
			detail: 1,
			...normalizeHyperdimensionalMeteorArrowOptions(options)
		});
		let settings = normalize(options), cast = null, elapsed = 0, disposed = false;
		group.scale.setScalar(settings.size);
		function seek(time) {
			if (disposed || !Number.isFinite(time)) return;
			elapsed = three.MathUtils.clamp(time, 0, duration);
			group.visible = elapsed < duration;
			if (elapsed > 0 && elapsed < duration && !cast) {
				cast = new HyperDimensionalMeteorShowerVFX();
				cast.setVisualOptions(settings);
				group.userData.primaryImpactTime = cast.explosions.find((ex) => ex.isMajor).time;
				group.userData.impactTimes = cast.impactTimes;
				cast.root.children.forEach((layer, i) => {
					layer.name = layerNames[i];
				});
				group.add(cast.root);
			}
			cast?.setTime(elapsed);
		}
		return {
			group,
			lifecycle,
			duration,
			maxParticles,
			get settings() {
				return settings;
			},
			get elapsed() {
				return elapsed;
			},
			get particleCount() {
				return cast?.root.children.reduce((n, layer) => n + (layer.visible ? layer.count ?? 1 : 0), 0) ?? 0;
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
				if (cast?.setVisualOptions(settings)) {
					group.userData.impactTimes = cast.impactTimes;
					cast.setTime(elapsed);
				}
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
exports.HYPERDIMENSIONAL_METEOR_ARROW = HYPERDIMENSIONAL_METEOR_ARROW;
exports.createHyperdimensionalMeteorArrowEffect = createHyperdimensionalMeteorArrowEffect;
exports.normalizeHyperdimensionalMeteorArrowOptions = normalizeHyperdimensionalMeteorArrowOptions;
return exports;
}
