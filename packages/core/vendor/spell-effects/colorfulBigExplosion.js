// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/colorfulBigExplosion.js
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
//#region src/effects/colorful-big-explosion-runtime.js
	const COLORFUL_BIG_EXPLOSION = Object.freeze({
		duration: 2.65,
		impact: .3127,
		start: .3127,
		end: .954
	});
	function createMulberry32(seed) {
		let state = seed | 0;
		return () => {
			state = state + 1831565813 | 0;
			let t = Math.imul(state ^ state >>> 15, 1 | state);
			t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function buildMergedRibbons(ribbonSpecs) {
		const allPos = [], allUv = [], allIdx = [];
		let vertOffset = 0;
		const tangent = new three.Vector3(), normal = new three.Vector3(), binormal = new three.Vector3();
		const refUp = new three.Vector3(0, 1, 0), radialVec = new three.Vector3();
		for (const spec of ribbonSpecs) {
			const { points, widthFn, bankFn, radialSegs = 1, mode = "radial" } = spec;
			const n = points.length, cols = radialSegs + 1;
			for (let i = 0; i < n; i++) {
				const u = i / (n - 1), p = points[i];
				if (i === 0) tangent.subVectors(points[1], points[0]).normalize();
				else if (i === n - 1) tangent.subVectors(points[n - 1], points[n - 2]).normalize();
				else tangent.subVectors(points[i + 1], points[i - 1]).normalize();
				if (mode === "radial") {
					radialVec.set(p.x, p.y * .25, p.z);
					if (radialVec.lengthSq() < .01) radialVec.set(1, 0, 0);
					else radialVec.normalize();
					binormal.crossVectors(tangent, radialVec);
					if (binormal.lengthSq() < .01) binormal.crossVectors(tangent, refUp);
					binormal.normalize();
					normal.crossVectors(binormal, tangent).normalize();
				} else if (mode === "up") {
					binormal.crossVectors(tangent, refUp);
					if (binormal.lengthSq() < .01) binormal.set(1, 0, 0);
					else binormal.normalize();
					normal.crossVectors(binormal, tangent).normalize();
				} else {
					binormal.crossVectors(tangent, refUp);
					if (binormal.lengthSq() < .01) binormal.set(1, 0, 0);
					else binormal.normalize();
					normal.copy(refUp);
				}
				const bank = bankFn ? bankFn(u) : 0;
				const cb = Math.cos(bank), sb = Math.sin(bank);
				const bx = binormal.x * cb + normal.x * sb;
				const by = binormal.y * cb + normal.y * sb;
				const bz = binormal.z * cb + normal.z * sb;
				const w = widthFn(u);
				for (let j = 0; j < cols; j++) {
					const v = j / radialSegs, offset = (v - .5) * w;
					allPos.push(p.x + bx * offset, p.y + by * offset, p.z + bz * offset);
					allUv.push(u, v);
				}
			}
			for (let i = 0; i < n - 1; i++) for (let j = 0; j < radialSegs; j++) {
				const a = vertOffset + i * cols + j, b = vertOffset + (i + 1) * cols + j;
				const c = vertOffset + (i + 1) * cols + (j + 1), d = vertOffset + i * cols + (j + 1);
				allIdx.push(a, b, d, b, c, d);
			}
			vertOffset += n * cols;
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(allPos, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(allUv, 2));
		geo.setIndex(allIdx);
		geo.computeVertexNormals();
		return geo;
	}
	function buildSharedNoiseTexture() {
		const size = 128;
		const data = /* @__PURE__ */ new Uint8Array(65536);
		const twoPi = Math.PI * 2;
		const gyroid2 = (x, y, z) => Math.sin(x) * Math.cos(y) + Math.sin(y) * Math.cos(z) + Math.sin(z) * Math.cos(x);
		for (let iy = 0; iy < size; iy++) {
			const v = iy / size * twoPi;
			for (let ix = 0; ix < size; ix++) {
				const u = ix / size * twoPi;
				const z1 = Math.sin(u + v) * .85;
				const g1 = gyroid2(u, v, z1);
				const g2 = gyroid2(u * 2 + 1.7, v * 2 + 2.9, z1 * 2 + 4.1);
				const fbm = (.66 * g1 + .34 * g2) * .44;
				const rVal = Math.max(0, Math.min(255, Math.round((fbm * .5 + .5) * 255)));
				const gAbs = Math.abs(gyroid2(u * 2, v * 2, Math.cos(u - v) * 1.15)) * .66;
				const gVal = Math.max(0, Math.min(255, Math.round(Math.min(1, gAbs) * 255)));
				const s1 = gyroid2(u + .7, v * 2 + 1.3, Math.cos(u * 2));
				const s2 = gyroid2(u * 2 + 2.4, v * 4 + .8, Math.sin(v * 2));
				const silk = (.66 * s1 + .34 * s2) * .44;
				const bVal = Math.max(0, Math.min(255, Math.round((silk * .5 + .5) * 255)));
				const idx = (iy * size + ix) * 4;
				data[idx] = rVal;
				data[idx + 1] = gVal;
				data[idx + 2] = bVal;
				data[idx + 3] = 255;
			}
		}
		const tex = new three.DataTexture(data, size, size, three.RGBAFormat);
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.minFilter = three.LinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.generateMipmaps = false;
		tex.needsUpdate = true;
		return tex;
	}
	function buildSharedCrackDecalTexture() {
		const size = 512;
		const scale = 1;
		const cx = size * .5, cy = size * .5;
		const makeCanvas = () => {
			if (typeof document !== "undefined" && typeof document.createElement === "function") {
				const c = document.createElement("canvas");
				c.width = size;
				c.height = size;
				return c;
			}
			if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(size, size);
			return null;
		};
		const cScorch = makeCanvas();
		if (!cScorch) {
			const fallbackSize = 64;
			const buf = /* @__PURE__ */ new Uint8Array(16384);
			for (let y = 0; y < fallbackSize; y++) for (let x = 0; x < fallbackSize; x++) {
				const dx = x / fallbackSize * 2 - 1, dy = y / fallbackSize * 2 - 1;
				const s = Math.max(0, 1 - Math.hypot(dx, dy));
				const idx = (y * fallbackSize + x) * 4;
				buf[idx] = Math.round(s * 220);
				buf[idx + 1] = Math.round(s * s * 255);
				buf[idx + 2] = Math.round(s * s * s * 255);
				buf[idx + 3] = 255;
			}
			const fallbackTex = new three.DataTexture(buf, fallbackSize, fallbackSize, three.RGBAFormat);
			fallbackTex.minFilter = three.LinearFilter;
			fallbackTex.magFilter = three.LinearFilter;
			fallbackTex.needsUpdate = true;
			return fallbackTex;
		}
		let seed = 133791;
		const rand = () => {
			seed = seed * 16807 % 2147483647;
			return (seed - 1) / 2147483646;
		};
		const cCrack = makeCanvas();
		const cCore = makeCanvas();
		const ctxOpts = { willReadFrequently: true };
		const ctxS = cScorch.getContext("2d", ctxOpts);
		const ctxK = cCrack.getContext("2d", ctxOpts);
		const ctxC = cCore.getContext("2d", ctxOpts);
		const drawTaperedCrack = (ctx, pts, wStart, wEnd, fillStyle) => {
			if (pts.length < 2) return;
			const n = pts.length;
			const leftX = new Float32Array(n), leftY = new Float32Array(n);
			const rightX = new Float32Array(n), rightY = new Float32Array(n);
			for (let i = 0; i < n; i++) {
				const u = i / (n - 1);
				const halfW = (wStart * Math.pow(1 - u, 1.45) + wEnd * u) * .5;
				let dx, dy;
				if (i === 0) {
					dx = pts[1].x - pts[0].x;
					dy = pts[1].y - pts[0].y;
				} else if (i === n - 1) {
					dx = pts[n - 1].x - pts[n - 2].x;
					dy = pts[n - 1].y - pts[n - 2].y;
				} else {
					dx = pts[i + 1].x - pts[i - 1].x;
					dy = pts[i + 1].y - pts[i - 1].y;
				}
				const len = Math.hypot(dx, dy) || 1;
				const nx = -dy / len, ny = dx / len;
				leftX[i] = pts[i].x + nx * halfW;
				leftY[i] = pts[i].y + ny * halfW;
				rightX[i] = pts[i].x - nx * halfW;
				rightY[i] = pts[i].y - ny * halfW;
			}
			ctx.fillStyle = fillStyle;
			ctx.beginPath();
			ctx.moveTo(leftX[0], leftY[0]);
			for (let i = 1; i < n; i++) ctx.lineTo(leftX[i], leftY[i]);
			ctx.lineTo(pts[n - 1].x, pts[n - 1].y);
			for (let i = n - 2; i >= 0; i--) ctx.lineTo(rightX[i], rightY[i]);
			ctx.closePath();
			ctx.fill();
		};
		const buildImpactPath = (startX, startY, startAng, totalLen, segCount, kinkAmp) => {
			const pts = [{
				x: startX,
				y: startY,
				ang: startAng
			}];
			let x = startX, y = startY, ang = startAng;
			const baseStep = totalLen / segCount;
			for (let i = 1; i <= segCount; i++) {
				const u = i / segCount;
				ang += (rand() - .5) * kinkAmp * (1.15 - u * .45);
				const step = baseStep * (.72 + rand() * .56);
				x += Math.cos(ang) * step;
				y += Math.sin(ang) * step;
				pts.push({
					x,
					y,
					ang
				});
			}
			return pts;
		};
		const gBed = ctxS.createRadialGradient(cx, cy, 4, cx, cy, 220);
		gBed.addColorStop(0, "rgba(255,255,255,0.96)");
		gBed.addColorStop(.16, "rgba(255,255,255,0.78)");
		gBed.addColorStop(.42, "rgba(255,255,255,0.34)");
		gBed.addColorStop(.76, "rgba(255,255,255,0.08)");
		gBed.addColorStop(1, "rgba(255,255,255,0.00)");
		ctxS.fillStyle = gBed;
		ctxS.fillRect(0, 0, size, size);
		for (let i = 0; i < 40; i++) {
			const a = i / 40 * Math.PI * 2 + (rand() - .5) * .14;
			const len = (85 + rand() * 140) * scale;
			const spread = .024 + rand() * .052;
			const grad = ctxS.createLinearGradient(cx, cy, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
			grad.addColorStop(0, "rgba(255,255,255,0.52)");
			grad.addColorStop(.5, "rgba(255,255,255,0.18)");
			grad.addColorStop(1, "rgba(255,255,255,0.00)");
			ctxS.fillStyle = grad;
			ctxS.beginPath();
			ctxS.moveTo(cx, cy);
			ctxS.lineTo(cx + Math.cos(a - spread) * len, cy + Math.sin(a - spread) * len);
			ctxS.lineTo(cx + Math.cos(a + spread) * len, cy + Math.sin(a + spread) * len);
			ctxS.closePath();
			ctxS.fill();
		}
		const mainPaths = [];
		const numMain = 22;
		for (let i = 0; i < numMain; i++) {
			const isHero = i % 3 === 0 || rand() > .58;
			const ang = i / numMain * Math.PI * 2 + (rand() - .5) * .13;
			const startR = rand() * 5 * scale;
			const sx = cx + Math.cos(ang) * startR;
			const sy = cy + Math.sin(ang) * startR;
			const len = (isHero ? 145 + rand() * 98 : 72 + rand() * 82) * scale;
			const segs = isHero ? 9 + Math.floor(rand() * 5) : 6 + Math.floor(rand() * 4);
			const baseW = (isHero ? 3.5 + rand() * 1.9 : 2 + rand() * 1.3) * scale;
			const pts = buildImpactPath(sx, sy, ang, len, segs, .4);
			mainPaths.push({
				pts,
				ang,
				baseW,
				isHero
			});
			drawTaperedCrack(ctxS, pts, baseW * 3.8, .8 * scale, "rgba(255,255,255,0.38)");
			drawTaperedCrack(ctxS, pts, baseW * 2.1, .5 * scale, "rgba(255,255,255,0.75)");
			drawTaperedCrack(ctxK, pts, baseW, 0, "#ffffff");
			drawTaperedCrack(ctxC, pts, baseW * .45, 0, "#ffffff");
			const branchCount = isHero ? 2 + Math.floor(rand() * 3) : 1 + Math.floor(rand() * 2);
			for (let b = 0; b < branchCount; b++) {
				const idx = 1 + Math.floor(rand() * Math.max(1, pts.length - 3));
				const p = pts[idx];
				const uPos = idx / (pts.length - 1);
				const side = rand() > .5 ? 1 : -1;
				const bAng = (p.ang || ang) + side * (.32 + rand() * .5);
				const bLen = (28 + rand() * 64) * scale * (1.05 - uPos * .45);
				const bW = Math.max(1, baseW * (1 - uPos * .65) * (.42 + rand() * .25));
				const bPts = buildImpactPath(p.x, p.y, bAng, bLen, 4 + Math.floor(rand() * 3), .46);
				drawTaperedCrack(ctxS, bPts, bW * 2.8, .4 * scale, "rgba(255,255,255,0.50)");
				drawTaperedCrack(ctxK, bPts, bW, 0, "#ffffff");
				drawTaperedCrack(ctxC, bPts, bW * .44, 0, "#ffffff");
				if (rand() > .42 && bPts.length > 2) {
					const tp = bPts[1 + Math.floor(rand() * (bPts.length - 2))];
					const tAng = (tp.ang || bAng) + (rand() > .5 ? 1 : -1) * (.36 + rand() * .44);
					const tPts = buildImpactPath(tp.x, tp.y, tAng, (14 + rand() * 26) * scale, 3, .42);
					drawTaperedCrack(ctxK, tPts, Math.max(.75 * scale, bW * .52), 0, "rgba(255,255,255,0.88)");
					drawTaperedCrack(ctxC, tPts, Math.max(.45 * scale, bW * .25), 0, "rgba(255,255,255,0.82)");
				}
			}
		}
		for (let i = 0; i < mainPaths.length; i++) {
			const aPath = mainPaths[i].pts;
			const bPath = mainPaths[(i + 1) % mainPaths.length].pts;
			if (aPath.length > 2 && bPath.length > 2 && rand() > .24) {
				const p1 = aPath[1 + Math.floor(rand() * Math.min(2, aPath.length - 2))];
				const p2 = bPath[1 + Math.floor(rand() * Math.min(2, bPath.length - 2))];
				const crossPts = [
					p1,
					{
						x: (p1.x + p2.x) * .5 + (rand() - .5) * 9 * scale,
						y: (p1.y + p2.y) * .5 + (rand() - .5) * 9 * scale
					},
					p2
				];
				const cw = (1 + rand() * 1) * scale;
				drawTaperedCrack(ctxS, crossPts, cw * 2.5, cw * 2, "rgba(255,255,255,0.55)");
				drawTaperedCrack(ctxK, crossPts, cw, cw * .72, "rgba(255,255,255,0.92)");
				drawTaperedCrack(ctxC, crossPts, cw * .42, cw * .35, "rgba(255,255,255,0.85)");
			}
			if (aPath.length > 4 && bPath.length > 4 && rand() > .56) {
				const p1 = aPath[2 + Math.floor(rand() * Math.min(2, aPath.length - 3))];
				const p2 = bPath[2 + Math.floor(rand() * Math.min(2, bPath.length - 3))];
				const crossPts = [
					p1,
					{
						x: (p1.x + p2.x) * .5 + (rand() - .5) * 12 * scale,
						y: (p1.y + p2.y) * .5 + (rand() - .5) * 12 * scale
					},
					p2
				];
				const cw = (.75 + rand() * .75) * scale;
				drawTaperedCrack(ctxK, crossPts, cw, cw * .65, "rgba(255,255,255,0.78)");
				drawTaperedCrack(ctxC, crossPts, cw * .4, cw * .3, "rgba(255,255,255,0.72)");
			}
		}
		const drawJaggedCore = (ctx, maxR, verts, fillStyle) => {
			ctx.fillStyle = fillStyle;
			ctx.beginPath();
			for (let i = 0; i < verts; i++) {
				const a = i / verts * Math.PI * 2;
				const rr = maxR * scale * (.58 + rand() * .52);
				const px = cx + Math.cos(a) * rr;
				const py = cy + Math.sin(a) * rr;
				if (i === 0) ctx.moveTo(px, py);
				else ctx.lineTo(px, py);
			}
			ctx.closePath();
			ctx.fill();
		};
		drawJaggedCore(ctxK, 28, 18, "rgba(255,255,255,0.48)");
		drawJaggedCore(ctxK, 21, 16, "rgba(255,255,255,0.95)");
		drawJaggedCore(ctxC, 19, 16, "rgba(255,255,255,0.58)");
		drawJaggedCore(ctxC, 13, 14, "rgba(255,255,255,0.98)");
		for (let i = 0; i < 14; i++) {
			const a = i / 14 * Math.PI * 2 + (rand() - .5) * .25;
			const dist = (9 + rand() * 14) * scale;
			const sx = cx + Math.cos(a) * dist;
			const sy = cy + Math.sin(a) * dist;
			const rad = (2.6 + rand() * 4.2) * scale;
			const sides = 3 + Math.floor(rand() * 3);
			ctxK.fillStyle = "rgba(0,0,0,0.82)";
			ctxC.fillStyle = "rgba(0,0,0,0.92)";
			ctxK.beginPath();
			ctxC.beginPath();
			for (let s = 0; s < sides; s++) {
				const sa = a + s / sides * Math.PI * 2 + rand() * .5;
				const sr = rad * (.65 + rand() * .55);
				const vx = sx + Math.cos(sa) * sr;
				const vy = sy + Math.sin(sa) * sr;
				if (s === 0) {
					ctxK.moveTo(vx, vy);
					ctxC.moveTo(vx, vy);
				} else {
					ctxK.lineTo(vx, vy);
					ctxC.lineTo(vx, vy);
				}
			}
			ctxK.closePath();
			ctxK.fill();
			ctxC.closePath();
			ctxC.fill();
		}
		for (let i = 0; i < 8; i++) {
			const a = i / 8 * Math.PI + (rand() - .5) * .3;
			const r1 = (18 + rand() * 18) * scale;
			const r2 = (18 + rand() * 18) * scale;
			const pStart = {
				x: cx - Math.cos(a) * r1,
				y: cy - Math.sin(a) * r1
			};
			const pMid = {
				x: cx + (rand() - .5) * 7 * scale,
				y: cy + (rand() - .5) * 7 * scale
			};
			const pEnd = {
				x: cx + Math.cos(a) * r2,
				y: cy + Math.sin(a) * r2
			};
			drawTaperedCrack(ctxK, [
				pStart,
				pMid,
				pEnd
			], 1.7 * scale, 1.1 * scale, "#ffffff");
			drawTaperedCrack(ctxC, [
				pStart,
				pMid,
				pEnd
			], .9 * scale, .6 * scale, "#ffffff");
		}
		const dS = ctxS.getImageData(0, 0, size, size).data;
		const dK = ctxK.getImageData(0, 0, size, size).data;
		const dC = ctxC.getImageData(0, 0, size, size).data;
		const packed = new Uint8Array(dS.length);
		for (let i = 0, len = dS.length; i < len; i += 4) {
			packed[i] = dS[i + 3];
			packed[i + 1] = dK[i + 3];
			packed[i + 2] = dC[i + 3];
			packed[i + 3] = 255;
		}
		const tex = new three.DataTexture(packed, size, size, three.RGBAFormat);
		tex.flipY = true;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.generateMipmaps = true;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.anisotropy = 4;
		tex.needsUpdate = true;
		return tex;
	}
	var ColorfulBigExplosionVFX = class ColorfulBigExplosionVFX {
		constructor(options = {}) {
			this.duration = options.duration || COLORFUL_BIG_EXPLOSION.duration;
			this.quality = options.quality || "high";
			this.progress = 0;
			this._playing = true;
			this.seed = options.seed || 9127;
			this.params = Object.assign({
				scale: 1,
				speed: 1,
				billow: 1.22,
				rim: 1.22,
				particles: 1,
				vibrance: 1.2,
				colCore: "#fff199",
				colFire: "#ff5a14",
				colMagenta: "#e43bff",
				colCyan: "#12f5e6",
				colVoid: "#24053a",
				colShadow: "#1d1656"
			}, options);
			this.group = new three.Group();
			this.group.name = "ColorfulBigExplosionVFX";
			this._mat4 = new three.Matrix4();
			this._pos = new three.Vector3();
			this._quat = new three.Quaternion();
			this._scale = new three.Vector3();
			this._euler = new three.Euler();
			this._disposables = [];
			this._shared = ColorfulBigExplosionVFX._acquireShared(this.quality);
			this.sharedUniforms = {
				uTime: { value: 0 },
				uProgress: { value: 0 },
				uBillow: { value: this.params.billow },
				uRim: { value: this.params.rim },
				uVibrance: { value: this.params.vibrance },
				uNoiseTex: { value: this._shared.noiseTex },
				uColCore: { value: new three.Color(this.params.colCore) },
				uColFire: { value: new three.Color(this.params.colFire) },
				uColMagenta: { value: new three.Color(this.params.colMagenta) },
				uColCyan: { value: new three.Color(this.params.colCyan) },
				uColVoid: { value: new three.Color(this.params.colVoid) },
				uColShadow: { value: new three.Color(this.params.colShadow) }
			};
			this._rand = createMulberry32(this.seed);
			this._buildAllLayers();
			this.setProgress(0);
		}
		static _acquireShared(quality) {
			if (!ColorfulBigExplosionVFX._shared) {
				const hiW = quality === "low" ? 8 : quality === "medium" ? 9 : 10;
				const hiH = quality === "low" ? 6 : 7;
				const loW = quality === "low" ? 6 : 8;
				const loH = quality === "low" ? 5 : 6;
				const rand = createMulberry32(9127);
				const disposables = [];
				const reg = (obj) => {
					disposables.push(obj);
					return obj;
				};
				const unitSphere = reg(new three.SphereGeometry(1, hiW, hiH));
				const lowSphere = reg(new three.SphereGeometry(1, loW, loH));
				const noiseTex = reg(buildSharedNoiseTexture());
				const crackTex = reg(buildSharedCrackDecalTexture());
				const start = new three.Vector3(-5.6, 6.2, -.5), end = new three.Vector3(0, .14, 0);
				const dir = new three.Vector3().subVectors(end, start).normalize();
				const sideA = new three.Vector3().crossVectors(dir, new three.Vector3(0, 1, 0)).normalize();
				const sideB = new three.Vector3().crossVectors(sideA, dir).normalize();
				const helixSpecs = [];
				for (let s = 0; s < 3; s++) {
					const pts = [];
					for (let i = 0; i < 28; i++) {
						const u = i / 27, p = new three.Vector3().lerpVectors(start, end, u);
						const rad = s === 2 ? .015 : (.04 + .17 * Math.sin(u * Math.PI)) * (1 - u * .62);
						const ang = u * Math.PI * 6.2 + s * (Math.PI * 2 / 3);
						p.addScaledVector(sideA, Math.cos(ang) * rad);
						p.addScaledVector(sideB, Math.sin(ang) * rad);
						pts.push(p);
					}
					helixSpecs.push({
						points: pts,
						widthFn: (u) => s === 2 ? .04 + .07 * u : .045 + .12 * Math.sin(u * Math.PI),
						bankFn: (u) => u * 3 + s * 1.2,
						radialSegs: 1,
						mode: "radial"
					});
				}
				const helixGeo = reg(buildMergedRibbons(helixSpecs));
				const groundGeo = reg(new three.CircleGeometry(5.7, 28));
				groundGeo.rotateX(-Math.PI / 2);
				const ringGeo = reg(new three.RingGeometry(.76, 1, 36, 1));
				ringGeo.rotateX(-Math.PI / 2);
				ringGeo.setAttribute("aRingIdx", new three.InstancedBufferAttribute(new Float32Array([
					0,
					1,
					2
				]), 1));
				const pillarGeo = reg(new three.SphereGeometry(1.48, 20, 10, 0, Math.PI * 2, 0, Math.PI * .54));
				const accGeo = reg(new three.RingGeometry(.98, 2.05, 40, 1));
				const cloudDefs = [];
				for (let i = 0; i < 15; i++) {
					const ang = i / 15 * Math.PI * 2 + (rand() - .5) * .18;
					const rad = 1.16 + rand() * .52, y = .54 + rand() * .48;
					cloudDefs.push([
						Math.cos(ang) * rad,
						y,
						Math.sin(ang) * rad,
						.58 + rand() * .26,
						ang,
						.005 + rand() * .025,
						.76 + rand() * .05,
						3 + i * 3.7
					]);
				}
				for (let i = 0; i < 14; i++) {
					const ang = i / 14 * Math.PI * 2 + .22 + (rand() - .5) * .18;
					const rad = .84 + rand() * .5, y = 1.24 + rand() * .54;
					cloudDefs.push([
						Math.cos(ang) * rad,
						y,
						Math.sin(ang) * rad,
						.6 + rand() * .26,
						ang,
						.015 + rand() * .025,
						.77 + rand() * .05,
						65 + i * 4.1
					]);
				}
				for (let i = 0; i < 11; i++) {
					const ang = i / 11 * Math.PI * 2 + (rand() - .5) * .22;
					const rad = i < 3 ? .2 + rand() * .24 : .54 + rand() * .38;
					const y = i < 3 ? 2.12 + rand() * .26 : 1.82 + rand() * .36;
					cloudDefs.push([
						Math.cos(ang) * rad,
						y,
						Math.sin(ang) * rad,
						.56 + rand() * .24,
						ang,
						.025 + rand() * .025,
						.78 + rand() * .04,
						130 + i * 4.9
					]);
				}
				const bpCount = 16;
				const basePlumeGeo = reg(lowSphere.clone());
				const bpA = /* @__PURE__ */ new Float32Array(64);
				const bpB = /* @__PURE__ */ new Float32Array(64);
				const bpSeed = new Float32Array(bpCount);
				for (let i = 0; i < bpCount; i++) {
					const ang = i / bpCount * Math.PI * 2 + (rand() - .5) * .36;
					const rad0 = 1.02 + rand() * .44, rad1 = 2.15 + rand() * .95;
					const yOff = .14 + rand() * .32, rx = .34 + rand() * .36, ry = .24 + rand() * .3;
					const delay = rand() * .06, span = .64 + rand() * .14;
					bpA[i * 4] = ang;
					bpA[i * 4 + 1] = rad0;
					bpA[i * 4 + 2] = rad1;
					bpA[i * 4 + 3] = yOff;
					bpB[i * 4] = rx;
					bpB[i * 4 + 1] = ry;
					bpB[i * 4 + 2] = delay;
					bpB[i * 4 + 3] = span;
					bpSeed[i] = 200 + i * 7.3;
				}
				basePlumeGeo.setAttribute("aPlumeA", new three.InstancedBufferAttribute(bpA, 4));
				basePlumeGeo.setAttribute("aPlumeB", new three.InstancedBufferAttribute(bpB, 4));
				basePlumeGeo.setAttribute("aSeed", new three.InstancedBufferAttribute(bpSeed, 1));
				const litSpecs = [];
				for (let i = 0; i < 10; i++) {
					const az0 = i / 10 * Math.PI * 2, pts = [];
					for (let s = 0; s <= 10; s++) {
						const u = s / 10, az = az0 + u * (.85 + i % 3 * .2) + (rand() - .5) * .14;
						const rad = 1.65 + Math.sin(u * Math.PI) * (.68 + i % 2 * .25) + (rand() - .5) * .18;
						const y = .28 + Math.sin(u * Math.PI) * (2.15 + i % 3 * .3) + (rand() - .5) * .16;
						pts.push(new three.Vector3(Math.cos(az) * rad, Math.max(.12, y), Math.sin(az) * rad));
					}
					litSpecs.push({
						points: pts,
						widthFn: (u) => .018 + .052 * Math.sin(u * Math.PI),
						bankFn: () => i * .5,
						radialSegs: 1,
						mode: "radial"
					});
				}
				const lightningGeo = reg(buildMergedRibbons(litSpecs));
				const crownSpecs = [];
				for (let i = 0; i < 12; i++) {
					const baseAz = i / 12 * Math.PI * 2 + .12, pts = [];
					const isHigh = i % 2 === 0;
					for (let s = 0; s <= 16; s++) {
						const u = s / 16, az = baseAz + u * (1.32 + i % 3 * .14);
						const rad = (isHigh ? 2.45 : 3.18) + Math.sin(u * Math.PI) * (isHigh ? .65 : .78);
						const y = (isHigh ? 2.15 : .95) + Math.sin(u * Math.PI) * (isHigh ? 2.05 : 1.65);
						pts.push(new three.Vector3(Math.cos(az) * rad, y, Math.sin(az) * rad));
					}
					crownSpecs.push({
						points: pts,
						widthFn: (u) => .02 + .44 * Math.pow(Math.sin(u * Math.PI), 1.3),
						bankFn: (u) => .35 + u * .65,
						radialSegs: 1,
						mode: "radial"
					});
				}
				const crownGeo = reg(buildMergedRibbons(crownSpecs));
				const auroraSpecs = [];
				for (let i = 0; i < 5; i++) {
					const baseAz = i / 5 * Math.PI * 2 + .35 + (rand() - .5) * .32;
					const pts = [];
					const maxH = 3.15 + i % 3 * .45;
					const baseR = .52 + i % 2 * .35;
					for (let s = 0; s <= 14; s++) {
						const u = s / 14;
						const az = baseAz + Math.sin(u * Math.PI * 1.65 + i) * .58 + u * .52;
						const rad = baseR + u * 1.35 + Math.sin(u * Math.PI * 2 + i * 1.3) * .3;
						const y = .08 + u * maxH;
						pts.push(new three.Vector3(Math.cos(az) * rad, y, Math.sin(az) * rad));
					}
					auroraSpecs.push({
						points: pts,
						widthFn: (u) => .46 + Math.sin(u * Math.PI) * .82,
						bankFn: (u) => i * .6 + u * .8,
						radialSegs: 1,
						mode: "radial"
					});
				}
				const auroraGeo = reg(buildMergedRibbons(auroraSpecs));
				const orbSpecs = [];
				const orbCfgs = [
					{
						tiltX: .42,
						tiltZ: .25,
						rad: 1.05,
						yOff: .05,
						az0: 0
					},
					{
						tiltX: -.52,
						tiltZ: .48,
						rad: 1.18,
						yOff: .28,
						az0: 2.1
					},
					{
						tiltX: .26,
						tiltZ: -.58,
						rad: .94,
						yOff: -.15,
						az0: 4.2
					}
				];
				const tmpV = new three.Vector3(), tmpE = new three.Euler();
				for (const c of orbCfgs) {
					tmpE.set(c.tiltX, 0, c.tiltZ);
					const pts = [];
					for (let s = 0; s <= 12; s++) {
						const u = s / 12, ang = c.az0 + u * Math.PI * 1.45;
						tmpV.set(Math.cos(ang) * c.rad, 0, Math.sin(ang) * c.rad).applyEuler(tmpE);
						tmpV.y += c.yOff;
						pts.push(tmpV.clone());
					}
					orbSpecs.push({
						points: pts,
						widthFn: (u) => .02 + .11 * Math.sin(u * Math.PI),
						bankFn: () => .2,
						radialSegs: 1,
						mode: "flat"
					});
				}
				const orbitalGeo = reg(buildMergedRibbons(orbSpecs));
				const rayBaseCount = 64, rayMaxCount = Math.round(rayBaseCount * 1.6);
				const rayGeo = reg(new three.CylinderGeometry(.007, .024, 1, 3, 1, true));
				rayGeo.translate(0, .5, 0);
				rayGeo.rotateX(Math.PI / 2);
				const rayDir = /* @__PURE__ */ new Float32Array(408);
				const rayMeta = /* @__PURE__ */ new Float32Array(408);
				for (let i = 0; i < rayMaxCount; i++) {
					const ang = i / rayBaseCount * Math.PI * 2 + (rand() - .5) * .22;
					const elev = .04 + Math.pow(rand(), 1.25) * 1.28;
					const dx = Math.cos(ang) * Math.cos(elev), dy = Math.sin(elev), dz = Math.sin(ang) * Math.cos(elev);
					const inv = 1 / (Math.hypot(dx, dy, dz) || 1);
					rayDir[i * 4] = dx * inv;
					rayDir[i * 4 + 1] = dy * inv;
					rayDir[i * 4 + 2] = dz * inv;
					rayDir[i * 4 + 3] = .95 + rand() * 1.25;
					rayMeta[i * 4] = 2.4 + rand() * 2.3;
					rayMeta[i * 4 + 1] = rand() * .06;
					rayMeta[i * 4 + 2] = i % 4;
				}
				rayGeo.setAttribute("aRayDir", new three.InstancedBufferAttribute(rayDir, 4));
				rayGeo.setAttribute("aRayMeta", new three.InstancedBufferAttribute(rayMeta, 4));
				const streakBaseCount = 110, streakMaxCount = Math.round(streakBaseCount * 1.6);
				const streakGeo = reg(new three.CylinderGeometry(.01, .028, .54, 3, 1, true));
				streakGeo.rotateX(Math.PI / 2);
				const streakVel = /* @__PURE__ */ new Float32Array(704);
				const streakMeta = /* @__PURE__ */ new Float32Array(704);
				for (let i = 0; i < streakMaxCount; i++) {
					const ang = rand() * Math.PI * 2, elev = .16 + rand() * 1.08, spd = 3 + rand() * 4.2;
					streakVel[i * 4] = Math.cos(ang) * Math.cos(elev) * spd;
					streakVel[i * 4 + 1] = Math.sin(elev) * spd + 1.3;
					streakVel[i * 4 + 2] = Math.sin(ang) * Math.cos(elev) * spd;
					streakVel[i * 4 + 3] = .62 + rand() * 1.05;
					streakMeta[i * 4] = rand() * .12;
					streakMeta[i * 4 + 1] = .32 + rand() * .28;
					streakMeta[i * 4 + 2] = i % 4;
				}
				streakGeo.setAttribute("aVel", new three.InstancedBufferAttribute(streakVel, 4));
				streakGeo.setAttribute("aMeta", new three.InstancedBufferAttribute(streakMeta, 4));
				const debrisBaseCount = 72, debrisMaxCount = Math.round(debrisBaseCount * 1.6);
				const debrisGeo = reg(new three.OctahedronGeometry(.065, 0));
				const debVel = /* @__PURE__ */ new Float32Array(460);
				const debScale = /* @__PURE__ */ new Float32Array(460);
				const debMeta = /* @__PURE__ */ new Float32Array(460);
				for (let i = 0; i < debrisMaxCount; i++) {
					const ang = rand() * Math.PI * 2, elev = .22 + rand() * .96, spd = 2.6 + rand() * 3.8;
					debVel[i * 4] = Math.cos(ang) * Math.cos(elev) * spd;
					debVel[i * 4 + 1] = Math.sin(elev) * spd + 1.5;
					debVel[i * 4 + 2] = Math.sin(ang) * Math.cos(elev) * spd;
					debVel[i * 4 + 3] = (rand() - .5) * 14;
					debScale[i * 4] = .5 + rand() * 1.2;
					debScale[i * 4 + 1] = .35 + rand() * .8;
					debScale[i * 4 + 2] = .9 + rand() * 1.5;
					debScale[i * 4 + 3] = (rand() - .5) * 14;
					debMeta[i * 4] = rand() * .08;
					debMeta[i * 4 + 1] = .28 + rand() * .18;
					debMeta[i * 4 + 2] = i % 4;
				}
				debrisGeo.setAttribute("aVel", new three.InstancedBufferAttribute(debVel, 4));
				debrisGeo.setAttribute("aDebScale", new three.InstancedBufferAttribute(debScale, 4));
				debrisGeo.setAttribute("aMeta", new three.InstancedBufferAttribute(debMeta, 4));
				const windSpecs = [];
				for (let i = 0; i < 8; i++) {
					const baseAng = i / 8 * Math.PI * 2 + .2, pts = [];
					for (let s = 0; s <= 12; s++) {
						const u = s / 12, ang = baseAng + u * 1.25, r = 1.55 + u * 1.15;
						pts.push(new three.Vector3(Math.cos(ang) * r, .08 + Math.sin(u * Math.PI) * .28, Math.sin(ang) * r));
					}
					windSpecs.push({
						points: pts,
						widthFn: (u) => .045 + .12 * Math.sin(u * Math.PI),
						bankFn: () => .45,
						radialSegs: 1,
						mode: "flat"
					});
				}
				const windArcsGeo = reg(buildMergedRibbons(windSpecs));
				const fs = 2.6;
				const flareGeo = reg(new three.BufferGeometry());
				flareGeo.setAttribute("position", new three.Float32BufferAttribute([
					-2.6,
					-2.6,
					0,
					fs,
					-2.6,
					0,
					fs,
					fs,
					0,
					-2.6,
					-2.6,
					0,
					fs,
					fs,
					0,
					-2.6,
					fs,
					0,
					0,
					-2.6,
					-2.6,
					0,
					-2.6,
					fs,
					0,
					fs,
					fs,
					0,
					-2.6,
					-2.6,
					0,
					fs,
					fs,
					0,
					fs,
					-2.6,
					-2.6,
					0,
					-2.6,
					fs,
					0,
					-2.6,
					fs,
					0,
					fs,
					-2.6,
					0,
					-2.6,
					fs,
					0,
					fs,
					-2.6,
					0,
					fs
				], 3));
				flareGeo.setAttribute("uv", new three.Float32BufferAttribute([
					0,
					0,
					1,
					0,
					1,
					1,
					0,
					0,
					1,
					1,
					0,
					1,
					0,
					0,
					1,
					0,
					1,
					1,
					0,
					0,
					1,
					1,
					0,
					1,
					0,
					0,
					1,
					0,
					1,
					1,
					0,
					0,
					1,
					1,
					0,
					1
				], 2));
				ColorfulBigExplosionVFX._shared = {
					unitSphere,
					lowSphere,
					noiseTex,
					crackTex,
					helixGeo,
					groundGeo,
					ringGeo,
					pillarGeo,
					accGeo,
					cloudDefs,
					basePlumeGeo,
					lightningGeo,
					crownGeo,
					auroraGeo,
					orbitalGeo,
					rayGeo,
					rayBaseCount,
					rayMaxCount,
					streakGeo,
					streakBaseCount,
					streakMaxCount,
					debrisGeo,
					debrisBaseCount,
					debrisMaxCount,
					windArcsGeo,
					flareGeo,
					disposables
				};
			}
			return ColorfulBigExplosionVFX._shared;
		}
		_track(obj) {
			this._disposables.push(obj);
			return obj;
		}
		_additiveOpts() {
			return {
				transparent: true,
				depthWrite: false,
				blending: three.CustomBlending,
				blendEquation: three.AddEquation,
				blendSrc: three.SrcAlphaFactor,
				blendDst: three.OneFactor,
				blendEquationAlpha: three.AddEquation,
				blendSrcAlpha: three.ZeroFactor,
				blendDstAlpha: three.OneFactor
			};
		}
		_noiseGLSL() {
			return `
      float gyroid(vec3 p) { return dot(sin(p), cos(p.yzx)); }
      float fbm3Fast(vec3 p) {
        float f = 0.66 * gyroid(p);
        p = p * 2.06 + vec3(1.7, 2.9, 4.1);
        f += 0.34 * gyroid(p);
        return f * 0.44;
      }
      float ridgeFbm(vec3 p) {
        float g1 = 1.0 - abs(gyroid(p)) * 0.65;
        float g2 = 1.0 - abs(gyroid(p * 2.1 + vec3(2.1, 3.7, 1.3))) * 0.65;
        return (g1 * 0.65 + g2 * 0.35) - 0.55;
      }
      vec3 applyVibrance(vec3 c, float v) {
        float lum = dot(c, vec3(0.299, 0.587, 0.114));
        return mix(vec3(lum), c, v);
      }
    `;
		}
		_buildAllLayers() {
			this._buildLayer1_ProjectileHead();
			this._buildLayer2_ProjectileHelix();
			this._buildLayer3_GroundCraterMagmaMandala();
			this._buildLayer4_TripleShockRings();
			this._buildLayer5_ToweringPlasmaPillar();
			this._buildLayer6_VoidCoreAndAccretion();
			this._buildLayer7_MoltenCoreBillows();
			this._buildLayer8_PrismaticCumulusDome();
			this._buildLayer9_TurbulentBasePlumes();
			this._buildLayer10_BranchingPlasmaLightning();
			this._buildLayer11_360CrownRibbons();
			this._buildLayer13_TallSCurveAuroraVeils();
			this._buildLayer14_FiveOrbitalSlashRings();
			this._buildLayer15_BurstReleaseSpeedRays();
			this._buildLayer16_VelocityFireStreaks();
			this._buildLayer17_GlowingDebrisShards();
			this._buildLayer19_GroundWindArcs();
			this._buildLayer21_SupernovaCrossFlare();
		}
		_createSorterState(mesh, count, seedArr, lifeAttr, opts = {}) {
			const order = new Int32Array(count);
			const kept = new Int32Array(count);
			const dists = new Float32Array(count);
			const px = new Float32Array(count), py = new Float32Array(count), pz = new Float32Array(count);
			const rx = new Float32Array(count), ry = new Float32Array(count), rz = new Float32Array(count);
			const sx = new Float32Array(count), sy = new Float32Array(count), sz = new Float32Array(count);
			const lives = new Float32Array(count);
			const srcSeeds = new Float32Array(seedArr);
			const seedAttr = mesh.geometry.getAttribute("aSeed");
			const tmpCamLocal = new three.Vector3();
			const tmpView = new three.Vector3();
			const invModel = new three.Matrix4();
			const mvMat = new three.Matrix4();
			const occUx = new Float32Array(count);
			const occUy = new Float32Array(count);
			const occR2 = new Float32Array(count);
			const S_OFF_X = [
				0,
				.5,
				-.5,
				0,
				0,
				1,
				-1,
				0,
				0,
				.707107,
				-.707107,
				.707107,
				-.707107
			];
			const S_OFF_Y = [
				0,
				0,
				0,
				.5,
				-.5,
				0,
				0,
				1,
				-1,
				.707107,
				.707107,
				-.707107,
				-.707107
			];
			const isSphereOccluded = (ux, uy, uOuter, oUx, oUy, oR2, oCount) => {
				if (oCount === 0) return false;
				for (let s = 0; s < 13; s++) {
					const qx = ux + S_OFF_X[s] * uOuter;
					const qy = uy + S_OFF_Y[s] * uOuter;
					let covered = false;
					for (let m = 0; m < oCount; m++) {
						const dx = qx - oUx[m], dy = qy - oUy[m];
						if (dx * dx + dy * dy < oR2[m]) {
							covered = true;
							break;
						}
					}
					if (!covered) return false;
				}
				return true;
			};
			const state = {
				px,
				py,
				pz,
				rx,
				ry,
				rz,
				sx,
				sy,
				sz,
				lives,
				activeCount: 0,
				opaqueCull: false,
				occluderMesh: opts.occluderMesh || null,
				occUx,
				occUy,
				occR2,
				occCount: 0,
				dirty: true,
				lastCx: 1e9,
				lastCy: 1e9,
				lastCz: 1e9,
				lastVx: 1e9,
				lastVy: 1e9,
				lastVz: 1e9
			};
			const applySort = (camera, force = false) => {
				let cx = 0, cy = 3.5, cz = 10;
				let hasPerspCam = false;
				if (camera) {
					mesh.updateWorldMatrix(true, false);
					tmpCamLocal.copy(camera.position).applyMatrix4(invModel.copy(mesh.matrixWorld).invert());
					cx = tmpCamLocal.x;
					cy = tmpCamLocal.y;
					cz = tmpCamLocal.z;
					hasPerspCam = Boolean(camera.isPerspectiveCamera && camera.matrixWorldInverse);
				}
				const dCam = (cx - state.lastCx) * (cx - state.lastCx) + (cy - state.lastCy) * (cy - state.lastCy) + (cz - state.lastCz) * (cz - state.lastCz);
				let dView = 0;
				if (hasPerspCam) {
					const e = camera.matrixWorldInverse.elements;
					dView = (e[2] - state.lastVx) * (e[2] - state.lastVx) + (e[6] - state.lastVy) * (e[6] - state.lastVy) + (e[10] - state.lastVz) * (e[10] - state.lastVz);
				}
				if (!force && !state.dirty && dCam < 4e-4 && dView < 1e-4) return;
				state.dirty = false;
				state.lastCx = cx;
				state.lastCy = cy;
				state.lastCz = cz;
				if (hasPerspCam) {
					const e = camera.matrixWorldInverse.elements;
					state.lastVx = e[2];
					state.lastVy = e[6];
					state.lastVz = e[10];
				}
				let active = 0;
				for (let i = 0; i < count; i++) {
					if (lives[i] <= 5e-4 || lives[i] >= .9995) continue;
					order[active] = i;
					const dx = px[i] - cx, dy = py[i] - cy, dz = pz[i] - cz;
					dists[i] = dx * dx + dy * dy + dz * dz;
					active++;
				}
				state.occCount = 0;
				if (active === 0) {
					state.activeCount = 0;
					mesh.count = 0;
					return;
				}
				for (let i = 1; i < active; i++) {
					const keyIdx = order[i], keyD = dists[keyIdx];
					let j = i - 1;
					while (j >= 0 && dists[order[j]] < keyD) {
						order[j + 1] = order[j];
						j--;
					}
					order[j + 1] = keyIdx;
				}
				let keptCount = active;
				let outOrder = order;
				const extOcc = state.occluderMesh && state.occluderMesh.visible ? state.occluderMesh._sortState : null;
				const useSelfCull = state.opaqueCull && hasPerspCam;
				const useExtCull = Boolean(extOcc && extOcc.opaqueCull && extOcc.occCount > 0 && hasPerspCam);
				if (useSelfCull || useExtCull) {
					mvMat.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
					const me = mvMat.elements;
					const scaleX = Math.hypot(me[0], me[1], me[2]);
					const scaleY = Math.hypot(me[4], me[5], me[6]);
					const scaleZ = Math.hypot(me[8], me[9], me[10]);
					const worldScale = Math.min(scaleX, scaleY, scaleZ);
					const worldScaleMax = Math.max(scaleX, scaleY, scaleZ);
					const billow = this.params.billow;
					const innerFactor = .84 * Math.max(.45, 1 - .24 * billow) * worldScale;
					const outerFactor = (1 + .24 * billow) * worldScaleMax;
					if (useSelfCull) {
						let oCount = 0;
						let kCount = 0;
						for (let i = active - 1; i >= 0; i--) {
							const idx = order[i];
							tmpView.set(px[idx], py[idx], pz[idx]).applyMatrix4(mvMat);
							const depth = -tmpView.z;
							const rMax = Math.max(sx[idx], sy[idx], sz[idx]) * outerFactor;
							if (depth <= rMax + .15) {
								kept[kCount++] = idx;
								continue;
							}
							const ux = tmpView.x / depth, uy = tmpView.y / depth;
							const uOuter = rMax / Math.sqrt(depth * depth - rMax * rMax);
							if (isSphereOccluded(ux, uy, uOuter, occUx, occUy, occR2, oCount)) continue;
							kept[kCount++] = idx;
							const uInner = Math.min(sx[idx], sy[idx], sz[idx]) * innerFactor / depth;
							occUx[oCount] = ux;
							occUy[oCount] = uy;
							occR2[oCount] = uInner * uInner;
							oCount++;
						}
						state.occCount = oCount;
						for (let a = 0, b = kCount - 1; a < b; a++, b--) {
							const tmp = kept[a];
							kept[a] = kept[b];
							kept[b] = tmp;
						}
						keptCount = kCount;
						outOrder = kept;
					} else if (useExtCull) {
						let kCount = 0;
						for (let i = 0; i < active; i++) {
							const idx = order[i];
							tmpView.set(px[idx], py[idx], pz[idx]).applyMatrix4(mvMat);
							const depth = -tmpView.z;
							const rMax = Math.max(sx[idx], sy[idx], sz[idx]) * outerFactor;
							if (depth <= rMax + .15) {
								kept[kCount++] = idx;
								continue;
							}
							const ux = tmpView.x / depth, uy = tmpView.y / depth;
							const uOuter = rMax / Math.sqrt(depth * depth - rMax * rMax);
							if (isSphereOccluded(ux, uy, uOuter, extOcc.occUx, extOcc.occUy, extOcc.occR2, extOcc.occCount)) continue;
							kept[kCount++] = idx;
						}
						keptCount = kCount;
						outOrder = kept;
					}
				}
				state.activeCount = keptCount;
				mesh.count = keptCount;
				if (keptCount === 0) return;
				const dstLife = lifeAttr.array;
				const dstSeed = seedAttr.array;
				for (let i = 0; i < keptCount; i++) {
					const src = outOrder[i];
					this._pos.set(px[src], py[src], pz[src]);
					this._euler.set(rx[src], ry[src], rz[src]);
					this._quat.setFromEuler(this._euler);
					this._scale.set(sx[src], sy[src], sz[src]);
					this._mat4.compose(this._pos, this._quat, this._scale);
					mesh.setMatrixAt(i, this._mat4);
					dstLife[i] = lives[src];
					dstSeed[i] = srcSeeds[src];
				}
				mesh.instanceMatrix.needsUpdate = true;
				lifeAttr.needsUpdate = true;
				seedAttr.needsUpdate = true;
			};
			mesh._sortState = state;
			mesh._applySort = applySort;
			mesh.frustumCulled = false;
			mesh.onBeforeRender = (_renderer, _scene, camera) => {
				if (camera) {
					this._lastCamera = camera;
					if (state.occluderMesh && state.occluderMesh.visible && state.occluderMesh._applySort) state.occluderMesh._applySort(camera);
					applySort(camera);
				}
			};
		}
		_buildLayer1_ProjectileHead() {
			const mat = this._track(new three.ShaderMaterial({
				uniforms: {
					uColCore: this.sharedUniforms.uColCore,
					uColFire: this.sharedUniforms.uColFire,
					uColCyan: this.sharedUniforms.uColCyan,
					uAlpha: { value: 1 }
				},
				vertexShader: `varying vec3 vNormalV; varying vec3 vViewDir; varying float vLocalZ; void main(){ vLocalZ=position.z; vec4 mv=modelViewMatrix*vec4(position,1.0); vNormalV=normalize(normalMatrix*normal); vViewDir=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
				fragmentShader: `
        uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColCyan; uniform float uAlpha;
        varying vec3 vNormalV; varying vec3 vViewDir; varying float vLocalZ;
        void main() {
          float ndv = clamp(dot(normalize(vNormalV), normalize(vViewDir)), 0.0, 1.0);
          float rim = pow(max(1.0 - ndv, 0.0001), 1.6);
          vec3 col = mix(uColCore * 1.48, uColFire * 1.3, smoothstep(0.18, 0.72, rim));
          col = mix(col, uColCyan * 1.25, smoothstep(0.4, 1.0, -vLocalZ) * 0.6);
          gl_FragColor = vec4(col, uAlpha);
        }
      `,
				transparent: true,
				depthWrite: false,
				side: three.FrontSide
			}));
			this.projectileHead = new three.Mesh(this._shared.lowSphere, mat);
			this.group.add(this.projectileHead);
		}
		_buildLayer2_ProjectileHelix() {
			this._helixUniforms = {
				uHead: { value: 0 },
				uTail: { value: 0 },
				uAlpha: { value: 1 },
				uColCore: this.sharedUniforms.uColCore,
				uColFire: this.sharedUniforms.uColFire,
				uColCyan: this.sharedUniforms.uColCyan,
				uColMagenta: this.sharedUniforms.uColMagenta
			};
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._helixUniforms,
				vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uHead; uniform float uTail; uniform float uAlpha;
        uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColCyan; uniform vec3 uColMagenta;
        varying vec2 vUv;
        void main() {
          float span = max(uHead - uTail, 0.001), localT = (vUv.x - uTail) / span;
          if (localT < 0.0 || localT > 1.0) discard;
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          float fade = smoothstep(0.0, 0.3, edge) * smoothstep(0.0, 0.28, localT) * smoothstep(1.0, 0.88, localT);
          vec3 col = mix(uColCyan * 1.15, uColMagenta * 1.2, smoothstep(0.05, 0.35, localT));
          col = mix(col, uColFire * 1.3, smoothstep(0.32, 0.68, localT));
          col = mix(col, uColCore * 1.5, smoothstep(0.65, 0.98, localT) * edge);
          gl_FragColor = vec4(col, fade * uAlpha);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.helixMesh = new three.Mesh(this._shared.helixGeo, mat);
			this.group.add(this.helixMesh);
		}
		_buildLayer3_GroundCraterMagmaMandala() {
			this._groundUniforms = {
				uCrackTex: { value: this._shared.crackTex },
				uIntensity: { value: 0 },
				uExpand: { value: 0 },
				uCool: { value: 0 },
				uTime: this.sharedUniforms.uTime,
				uColCore: this.sharedUniforms.uColCore,
				uColFire: this.sharedUniforms.uColFire,
				uColMagenta: this.sharedUniforms.uColMagenta,
				uColCyan: this.sharedUniforms.uColCyan,
				uColShadow: this.sharedUniforms.uColShadow
			};
			const mat = this._track(new three.ShaderMaterial({
				uniforms: this._groundUniforms,
				vertexShader: `
        varying vec2 vUv; varying vec2 vCentered;
        void main() {
          vUv = uv;
          vCentered = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
				fragmentShader: `
        uniform sampler2D uCrackTex;
        uniform float uIntensity;
        uniform float uExpand;
        uniform float uCool;
        uniform float uTime;
        uniform vec3 uColCore;
        uniform vec3 uColFire;
        uniform vec3 uColMagenta;
        uniform vec3 uColCyan;
        uniform vec3 uColShadow;
        varying vec2 vUv; varying vec2 vCentered;

        void main() {
          vec3 data = texture2D(uCrackTex, vUv).rgb;
          float scorch = data.r;
          float crack  = data.g;
          float spine  = data.b;
          if (scorch * 0.72 + crack * 0.98 < 0.012) discard;

          float r2 = dot(vCentered, vCentered);
          float invR = inversesqrt(max(r2, 1e-6));
          float r = r2 * invR;
          vec2 dir = vCentered * invR;

          float ripMask = 1.0;
          if (uExpand < 0.995) {
            float ang = atan(vCentered.y, vCentered.x + 1e-6);
            float ripJitter = sin(ang * 7.0) * 0.045 + cos(ang * 13.0) * 0.025;
            ripMask = smoothstep(uExpand + 0.06 + ripJitter, max(0.0, uExpand - 0.10 + ripJitter), r);
            scorch *= ripMask;
            crack  *= ripMask;
            spine  *= ripMask;
          }

          float localCool = clamp(uCool * 1.08 + smoothstep(0.10, 0.85, r) * 0.55 * uCool, 0.0, 1.0);
          float phi = r * 5.2 - uTime * 0.45;
          float sinAngPhi = dir.y * cos(phi) + dir.x * sin(phi);
          float huePhase = 0.5 + 0.5 * sinAngPhi * smoothstep(0.03, 0.22, r);
          vec3 arcaneTint = mix(uColMagenta * 1.20, uColCyan * 1.24, smoothstep(0.22, 0.78, huePhase));

          vec3 charredBed = mix(vec3(0.020, 0.015, 0.032), uColShadow * 0.28, scorch * 0.65);
          vec3 crackFill = mix(uColFire * 1.32, arcaneTint, clamp(localCool * 0.72 + smoothstep(0.16, 0.78, r) * 0.52, 0.0, 0.88));
          vec3 hotSpine  = mix(uColCore * 1.62, mix(uColFire * 1.35, arcaneTint * 1.32, 0.48), localCool * 0.75);

          float centerHeat = exp(-r2 * 26.0) * (1.0 - localCool * 0.62) * ripMask;

          vec3 col = charredBed + mix(uColFire * 0.85, arcaneTint * 0.55, localCool) * (centerHeat * 0.65);
          col = mix(col, crackFill * (1.28 - localCool * 0.36), smoothstep(0.06, 0.62, crack));
          col = mix(col, hotSpine * (1.35 - localCool * 0.35), smoothstep(0.14, 0.80, spine));

          float alpha = clamp(scorch * 0.72 + crack * 0.98 + spine * 0.50, 0.0, 0.98) * uIntensity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
				transparent: true,
				depthWrite: false
			}));
			this.groundGlow = new three.Mesh(this._shared.groundGeo, mat);
			this.groundGlow.position.y = .016;
			this.groundGlow.renderOrder = 0;
			this.group.add(this.groundGlow);
		}
		_buildLayer4_TripleShockRings() {
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: {
					uProgress: this.sharedUniforms.uProgress,
					uColFire: this.sharedUniforms.uColFire,
					uColCore: this.sharedUniforms.uColCore,
					uColMagenta: this.sharedUniforms.uColMagenta,
					uColCyan: this.sharedUniforms.uColCyan
				},
				vertexShader: `
        attribute float aRingIdx;
        uniform float uProgress;
        varying vec2 vPos; varying float vProg; varying float vAlpha; varying float vIdx;
        void main() {
          float t = uProgress;
          float rt = aRingIdx < 0.5 ? (t - 0.118) / 0.12 : (aRingIdx < 1.5 ? (t - 0.155) / 0.30 : (t - 0.22) / 0.36);
          vIdx = aRingIdx;
          if (rt <= 0.0 || rt >= 1.0) {
            vAlpha = 0.0; vProg = 0.0; vPos = vec2(0.0);
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float y = aRingIdx < 0.5 ? 0.03 : (aRingIdx < 1.5 ? 0.05 : 0.07);
          float sc0 = aRingIdx < 0.5 ? 0.30 : (aRingIdx < 1.5 ? 0.85 : 1.25);
          float scD = aRingIdx < 0.5 ? 2.85 : (aRingIdx < 1.5 ? 3.70 : 4.05);
          float pwr = aRingIdx < 0.5 ? 4.8 : (aRingIdx < 1.5 ? 3.8 : 3.2);
          float aMul = aRingIdx < 0.5 ? 1.00 : (aRingIdx < 1.5 ? 0.90 : 0.68);
          float sc = sc0 + (1.0 - pow(max(1.0 - rt, 0.0001), pwr)) * scD;
          vPos = position.xz;
          vProg = rt;
          vAlpha = sin(rt * 3.14159265) * aMul;
          vec3 p = vec3(position.x * sc, position.y + y, position.z * sc);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        uniform vec3 uColFire; uniform vec3 uColCore; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying vec2 vPos; varying float vProg; varying float vAlpha; varying float vIdx;
        void main() {
          if (vAlpha < 0.01) discard;
          float r = length(vPos), ang = atan(vPos.y, vPos.x + 1e-6);
          float jag = sin(ang * 16.0 + vProg * 9.0) * 0.045 + cos(ang * 27.0 - vProg * 6.0) * 0.028;
          float band = smoothstep(0.78 + jag, 0.88, r) * smoothstep(1.0, 0.91 + jag, r);
          float hot = smoothstep(0.85, 0.92, r) * smoothstep(0.98, 0.92, r);
          vec3 colA = vIdx < 0.5 ? uColFire : (vIdx < 1.5 ? uColMagenta : uColCyan);
          vec3 colB = vIdx < 0.5 ? uColCore : (vIdx < 1.5 ? uColCyan : uColMagenta);
          vec3 col = mix(colA * 1.25, colB * 1.42, hot * 0.85 + 0.5 * sin(ang * 5.0 + vProg * 4.0) * 0.35);
          float a = (band * 0.88 + hot * 0.55) * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.impactRings = new three.InstancedMesh(this._shared.ringGeo, mat, 3);
			this.impactRings.frustumCulled = false;
			this.group.add(this.impactRings);
		}
		_buildLayer5_ToweringPlasmaPillar() {
			this._pillarUniforms = {
				uTime: this.sharedUniforms.uTime,
				uAlpha: { value: 0 },
				uColCore: this.sharedUniforms.uColCore,
				uColMagenta: this.sharedUniforms.uColMagenta,
				uColCyan: this.sharedUniforms.uColCyan
			};
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._pillarUniforms,
				vertexShader: `
        uniform float uTime; varying vec2 vUv; varying vec3 vNormalV; varying vec3 vViewDir;
        void main() {
          vUv = uv; vec3 p = position;
          float ripple = sin(uv.y * 12.0 - uTime * 14.0) * 0.06;
          p += normalize(position) * ripple;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vNormalV = normalize(normalMatrix * normal); vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform float uAlpha;
        uniform vec3 uColCore; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying vec2 vUv; varying vec3 vNormalV; varying vec3 vViewDir;
        void main() {
          float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
          float fres = pow(max(1.0 - ndv, 0.0001), 2.5);
          float ang = vUv.x * 6.283185;
          float jagTop = 0.68 + 0.18 * sin(ang * 5.0 + uTime * 6.0) + 0.10 * cos(ang * 11.0 - uTime * 9.0);
          float topCut = smoothstep(jagTop, jagTop - 0.16, vUv.y);
          float band1 = smoothstep(0.42, 0.56, sin(vUv.y * 16.0 - uTime * 18.0 + sin(ang * 4.0) * 1.2) * 0.5 + 0.5);
          float celRim = smoothstep(0.28, 0.55, fres);
          float baseFade = smoothstep(0.0, 0.16, vUv.y) * topCut;
          vec3 col = mix(uColCore * 1.22, uColMagenta * 1.16, smoothstep(0.12, 0.58, vUv.y));
          col = mix(col, uColCyan * 1.24, celRim * 0.70);
          float a = (celRim * 0.62 + band1 * 0.36) * baseFade * uAlpha;
          if (a < 0.02) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.eruptionPillar = new three.Mesh(this._shared.pillarGeo, mat);
			this.eruptionPillar.renderOrder = 3;
			this.group.add(this.eruptionPillar);
		}
		_buildLayer6_VoidCoreAndAccretion() {
			this.voidGroup = new three.Group();
			this._voidUniforms = {
				uTime: this.sharedUniforms.uTime,
				uAlpha: { value: 0 },
				uNoiseTex: this.sharedUniforms.uNoiseTex,
				uColVoid: this.sharedUniforms.uColVoid,
				uColFire: this.sharedUniforms.uColFire,
				uColMagenta: this.sharedUniforms.uColMagenta,
				uColCyan: this.sharedUniforms.uColCyan
			};
			const coreMat = this._track(new three.ShaderMaterial({
				uniforms: this._voidUniforms,
				vertexShader: `
        uniform float uTime; varying vec3 vNormalV; varying vec3 vViewDir; varying vec3 vLocal;
        ${this._noiseGLSL()}
        void main() {
          vec3 dir = normalize(position); vLocal = dir;
          float d = fbm3Fast(dir * 3.0 + vec3(uTime * 2.0, -uTime * 1.5, 0.5)) * 0.14;
          vec4 mv = modelViewMatrix * vec4(dir * (1.0 + d), 1.0);
          vNormalV = normalize(normalMatrix * dir); vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform float uAlpha; uniform sampler2D uNoiseTex;
        uniform vec3 uColVoid; uniform vec3 uColFire; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying vec3 vNormalV; varying vec3 vViewDir; varying vec3 vLocal;
        void main() {
          if (uAlpha < 0.01) discard;
          float ndv = clamp(dot(normalize(vNormalV), normalize(vViewDir)), 0.0, 1.0);
          float f1 = 1.0 - ndv;
          float fres = f1 * f1;
          float ang = atan(vLocal.y, vLocal.x + 1e-6), rad = length(vLocal.xy);
          float n = texture2D(uNoiseTex, vLocal.xy * 0.52 + vec2(uTime * 0.35 + vLocal.z * 0.25, vLocal.z * 0.45)).r;
          float spiral = sin(ang * 3.0 - rad * 11.0 + uTime * 9.0 + n * 2.4) * 0.5 + 0.5;
          float midRing = smoothstep(0.28, 0.46, ndv) * smoothstep(0.76, 0.50, ndv) * smoothstep(0.30, 0.75, spiral);
          vec3 col = uColVoid * 0.18;
          col = mix(col, mix(uColMagenta, uColFire, 0.35) * 1.32, midRing * 0.92 + fres * 0.85);
          col += mix(uColFire * 1.25, uColCyan * 1.15, 0.5 + 0.5 * sin(ang * 2.0)) * fres * fres * 1.18;
          gl_FragColor = vec4(col, uAlpha);
        }
      `,
				transparent: true,
				depthWrite: false,
				side: three.FrontSide
			}));
			this.voidCore = new three.Mesh(this._shared.unitSphere, coreMat);
			this.voidCore.renderOrder = 0;
			const accMat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._voidUniforms,
				vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uAlpha; uniform vec3 uColFire; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying vec2 vP;
        void main() {
          float r = length(vP), ang = atan(vP.y, vP.x + 1e-6);
          float swirl = smoothstep(0.25, 0.85, sin(ang * 4.0 - r * 7.0 + uTime * 11.0) * 0.5 + 0.5);
          float band = smoothstep(0.98, 1.22, r) * smoothstep(2.05, 1.28, r);
          vec3 col = mix(uColFire * 1.18, mix(uColMagenta, uColCyan, 0.5 + 0.5 * sin(ang * 2.0 + uTime * 4.0)) * 1.15, 0.55);
          float a = band * (0.30 + swirl * 0.55) * uAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.voidAccretion = new three.Mesh(this._shared.accGeo, accMat);
			this.voidAccretion.rotation.x = Math.PI * .38;
			this.voidAccretion.renderOrder = 0;
			this.voidGroup.add(this.voidCore, this.voidAccretion);
			this.group.add(this.voidGroup);
		}
		_buildLayer7_MoltenCoreBillows() {
			const defs = [];
			for (let i = 0; i < 10; i++) {
				const ang = i / 10 * Math.PI * 2 + .2, rad = .62 + i % 2 * .34;
				defs.push([
					Math.cos(ang) * rad,
					.38 + i % 3 * .16,
					Math.sin(ang) * rad,
					.58 + i % 2 * .14,
					.01 + i % 3 * .015,
					.48,
					1.3 + i * 2.1,
					Math.cos(ang) * .4,
					Math.sin(ang) * .4
				]);
			}
			for (let i = 0; i < 6; i++) {
				const ang = i / 6 * Math.PI * 2 + .55, rad = .36 + i % 2 * .18;
				defs.push([
					Math.cos(ang) * rad,
					.86 + i % 2 * .18,
					Math.sin(ang) * rad,
					.54 + i % 2 * .1,
					.03 + i % 2 * .02,
					.46,
					25 + i * 2.7,
					Math.cos(ang) * .22,
					Math.sin(ang) * .22
				]);
			}
			this._coreBillowDefs = defs;
			const count = defs.length, geo = this._track(this._shared.lowSphere.clone());
			const aSeed = new Float32Array(count), aLife = new Float32Array(count);
			for (let i = 0; i < count; i++) aSeed[i] = defs[i][6];
			geo.setAttribute("aSeed", new three.InstancedBufferAttribute(aSeed, 1));
			this._coreLifeAttr = new three.InstancedBufferAttribute(aLife, 1);
			this._coreLifeAttr.setUsage(three.DynamicDrawUsage);
			geo.setAttribute("aLife", this._coreLifeAttr);
			const mat = this._track(new three.ShaderMaterial({
				uniforms: {
					uTime: this.sharedUniforms.uTime,
					uBillow: this.sharedUniforms.uBillow,
					uRim: this.sharedUniforms.uRim,
					uVibrance: this.sharedUniforms.uVibrance,
					uNoiseTex: this.sharedUniforms.uNoiseTex,
					uColCore: this.sharedUniforms.uColCore,
					uColFire: this.sharedUniforms.uColFire,
					uColMagenta: this.sharedUniforms.uColMagenta
				},
				vertexShader: `
        attribute float aSeed; attribute float aLife; uniform float uTime; uniform float uBillow; uniform float uVibrance;
        uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColMagenta;
        varying vec4 vDataA; // ndv, litBase, fadePow, rimW
        varying vec4 vDataB; // nU, nV, lifeFade, rimColMix
        varying vec3 vColBase;
        varying vec3 vColHot;
        ${this._noiseGLSL()}
        void main() {
          vec3 dir = normalize(position);
          vec3 np = dir * 2.25 + vec3(aSeed, -uTime * 1.45, aSeed * 0.7);
          float d0 = (fbm3Fast(np) * 0.65 + ridgeFbm(np * 1.1) * 0.35) * 0.32 * uBillow;
          mat4 mvMat = viewMatrix * modelMatrix * instanceMatrix;
          vec4 mv = mvMat * vec4(dir * (1.0 + d0), 1.0);
          vec3 normV = normalize(mat3(mvMat) * dir);
          vec3 viewDir = normalize(-mv.xyz);
          float ndv = clamp(dot(normV, viewDir), 0.0, 1.0);
          float lifeFade = 1.0 - smoothstep(0.54, 1.0, aLife);
          float litBase = ndv * 0.60 + (0.24 - dir.y * 0.28) + d0 * 0.95;
          vec2 nUv = dir.xy * 0.45 + dir.z * vec2(0.31, 0.59) + vec2(aSeed * 0.17, -uTime * 0.28);
          float f1 = 1.0 - ndv;
          float rimMix = smoothstep(0.44, 0.78, f1 * f1) * 0.62;
          vDataA = vec4(ndv, litBase, pow(max(lifeFade, 0.0001), 1.15), smoothstep(0.45, 0.92, aLife));
          vDataB = vec4(nUv, lifeFade, rimMix);
          vColBase = applyVibrance(mix(uColFire * 0.65, uColMagenta * 0.72, 0.38), uVibrance);
          vColHot  = applyVibrance(mix(uColFire * 0.82, uColMagenta * 0.85, 0.48), uVibrance);
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform float uVibrance; uniform sampler2D uNoiseTex;
        uniform vec3 uColCore; uniform vec3 uColFire;
        varying vec4 vDataA;
        varying vec4 vDataB;
        varying vec3 vColBase;
        varying vec3 vColHot;
        void main() {
          vec2 nz = texture2D(uNoiseTex, vDataB.xy).rg;
          float n = nz.r;
          float lifeFade = vDataB.z;
          float softMask = smoothstep(0.0, 0.45, n + lifeFade * 0.65 - 0.35) * vDataA.z;
          float rimFeather = mix(1.0, smoothstep(0.04, 0.52, vDataA.x), vDataA.w);
          float alpha = clamp(softMask * rimFeather, 0.0, 1.0);
          if (alpha < 0.015) discard;

          float vein = smoothstep(0.16, 0.0, nz.g);
          float lit = clamp(vDataA.y + (n - 0.5) * 0.28, 0.0, 1.15);
          float b1 = smoothstep(0.22, 0.32, lit), b2 = smoothstep(0.50, 0.60, lit), b3 = smoothstep(0.78, 0.88, lit);
          vec3 col = mix(vColBase, uColFire * 1.04, b1);
          col = mix(col, mix(uColFire, uColCore, 0.58) * 1.12, b2);
          col = mix(col, uColCore * 1.24, b3);
          col += uColCore * (vein * 0.38 * lifeFade);
          col = mix(col, vColHot, vDataB.w);
          gl_FragColor = vec4(col, alpha);
        }
      `,
				transparent: true,
				side: three.FrontSide,
				depthWrite: false
			}));
			this.coreFireBillows = new three.InstancedMesh(geo, mat, count);
			this.coreFireBillows.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.coreFireBillows.renderOrder = 1;
			this._createSorterState(this.coreFireBillows, count, aSeed, this._coreLifeAttr);
			this.group.add(this.coreFireBillows);
		}
		_buildLayer8_PrismaticCumulusDome() {
			const defs = this._shared.cloudDefs;
			this._cloudDefs = defs;
			const count = defs.length, geo = this._track(this._shared.unitSphere.clone());
			const aSeed = new Float32Array(count), aLife = new Float32Array(count);
			for (let i = 0; i < count; i++) aSeed[i] = defs[i][7];
			geo.setAttribute("aSeed", new three.InstancedBufferAttribute(aSeed, 1));
			this._cloudLifeAttr = new three.InstancedBufferAttribute(aLife, 1);
			this._cloudLifeAttr.setUsage(three.DynamicDrawUsage);
			geo.setAttribute("aLife", this._cloudLifeAttr);
			const cloudUniforms = {
				uTime: this.sharedUniforms.uTime,
				uBillow: this.sharedUniforms.uBillow,
				uRim: this.sharedUniforms.uRim,
				uVibrance: this.sharedUniforms.uVibrance,
				uNoiseTex: this.sharedUniforms.uNoiseTex,
				uDomeBaseY: { value: 0 },
				uColCore: this.sharedUniforms.uColCore,
				uColFire: this.sharedUniforms.uColFire,
				uColMagenta: this.sharedUniforms.uColMagenta,
				uColCyan: this.sharedUniforms.uColCyan,
				uColShadow: this.sharedUniforms.uColShadow
			};
			this._cloudUniforms = cloudUniforms;
			const vertexShader = `
      attribute float aSeed; attribute float aLife;
      uniform float uTime; uniform float uBillow; uniform float uDomeBaseY; uniform float uRim; uniform float uVibrance;
      uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColMagenta; uniform vec3 uColCyan;
      varying vec4 vColDark;  // rgb + keyLitBase
      varying vec4 vColMid;   // rgb + fissAmt
      varying vec4 vColRim;   // rgb + rimFactor
      varying vec4 vUvLife;   // nU, nV, latePhase, easeFade
      varying float vNdv;
      const vec3 KEY_DIR = vec3(-0.29814, 0.77517, 0.54659);
      ${this._noiseGLSL()}
      void main() {
        vec3 dir = normalize(position);
        vec3 np = dir * 2.25 + vec3(aSeed * 0.37, -uTime * 1.10 - aLife * 1.35, aSeed * 0.21);
        float d0 = (fbm3Fast(np) * 0.62 + ridgeFbm(np * 1.1) * 0.38) * 0.36 * uBillow;
        vec3 p0 = dir * (1.0 + d0);
        mat4 instModel = modelMatrix * instanceMatrix;
        vec4 wp = instModel * vec4(p0, 1.0);
        vec3 WN = normalize(mat3(instModel) * dir);
        mat4 mvMat = viewMatrix * instModel;
        vec4 mv = mvMat * vec4(p0, 1.0);
        vec3 normV = normalize(mat3(mvMat) * dir);
        vec3 viewDir = normalize(-mv.xyz);

        float ndv = clamp(dot(normV, viewDir), 0.0, 1.0);
        float ndl = dot(normV, KEY_DIR);
        float f1 = 1.0 - ndv;
        float fres = f1 * f1;

        float latePhase = smoothstep(0.50, 1.0, aLife);
        float easeFade = pow(max(1.0 - latePhase, 0.0001), 1.45);
        float warp = fbm3Fast(wp.xyz * 1.12 + vec3(0.0, -uTime * 0.80, aSeed * 0.1));

        float relY = wp.y - uDomeBaseY;
        float relH = clamp((relY - 0.10) / 2.65, 0.0, 1.0);
        float az = atan(wp.z, wp.x + 1e-6);
        float hueSwirl = sin(az * 2.0 + relY * 1.05 + warp * 1.35) * 0.5 + 0.5;
        float mintSwirl = cos(az * 3.0 - relY * 0.85 + warp * 1.20) * 0.5 + 0.5;

        float swirlHint = clamp(0.5 + warp * 0.5, 0.0, 1.0);
        vec3 cGoldFire  = mix(uColFire * 1.12, uColCore * 1.20, smoothstep(0.30, 0.82, swirlHint));
        vec3 cPeachPink = mix(vec3(1.0, 0.54, 0.72), uColMagenta * 1.02, 0.42 + 0.24 * swirlHint);
        vec3 cLavender  = mix(vec3(0.58, 0.50, 0.98), cPeachPink, 0.38);
        vec3 cAquaSky   = mix(uColCyan * 0.96, vec3(0.52, 0.96, 0.98), 0.36);
        vec3 cLemonMint = vec3(0.86, 0.99, 0.58);

        float midBlend = smoothstep(0.20, 0.56, relH + (swirlHint - 0.5) * 0.18);
        float topBlend = smoothstep(0.54, 0.90, relH + (hueSwirl - 0.5) * 0.24);
        vec3 midTone = mix(cPeachPink, cLavender, smoothstep(0.25, 0.78, hueSwirl) * 0.62);
        vec3 zoneMid = mix(cGoldFire, midTone, clamp(midBlend + latePhase * 0.45, 0.0, 1.0));
        zoneMid = mix(zoneMid, cAquaSky, clamp(topBlend * 0.88 + hueSwirl * 0.18 * smoothstep(0.35, 0.75, relH), 0.0, 0.92));

        float mintMask = smoothstep(0.55, 0.92, mintSwirl) * smoothstep(0.35, 0.82, relH) * smoothstep(0.22, 0.75, fres + 0.15);
        zoneMid = mix(zoneMid, cLemonMint, mintMask * 0.42);

        vec3 shadowTint = mix(vec3(0.46, 0.24, 0.52), vec3(0.32, 0.38, 0.76), topBlend);
        vec3 zoneDark = mix(shadowTint, zoneMid * 0.66, 0.52);
        vec3 zoneRim  = mix(cGoldFire, mix(cPeachPink, cAquaSky, topBlend), 0.65) * 1.18;

        vec3 coreCenter = vec3(0.0, uDomeBaseY + 0.55, 0.0);
        vec3 deltaCore = coreCenter - wp.xyz;
        float distCore = length(deltaCore);
        vec3 toCore = deltaCore / max(distCore, 0.001);
        float coreLit = (0.40 + 0.60 * max(dot(WN, toCore), 0.0)) * smoothstep(2.95, 0.35, distCore) * (1.0 - latePhase * 0.58);
        vec3 warmBounce = mix(uColFire * 1.08, uColCore * 1.22, smoothstep(0.38, 0.84, coreLit));
        float bounceW = clamp(coreLit * 0.70, 0.0, 0.76);

        vec3 pastelMist = mix(vec3(0.76, 0.58, 0.92), vec3(0.58, 0.88, 0.96), topBlend);
        float mistW = latePhase * 0.55;
        zoneDark = applyVibrance(mix(mix(zoneDark, warmBounce, bounceW), pastelMist, mistW), uVibrance);
        zoneMid  = applyVibrance(mix(mix(zoneMid, warmBounce, bounceW), pastelMist, mistW), uVibrance);
        zoneRim  = applyVibrance(mix(zoneRim, pastelMist, mistW), uVibrance);

        float fissAmt = smoothstep(2.5, 0.4, distCore) * 0.54 * (1.0 - latePhase * 0.65);
        float rimFactor = smoothstep(0.34, 0.78, fres) * smoothstep(-0.18, 0.38, ndl) * 0.64 * uRim;
        vec2 nUv = dir.xy * 0.40 + dir.z * vec2(0.31, 0.59) + vec2(aSeed * 0.09 + warp * 0.16, -uTime * 0.18 + aLife * 0.20);

        vColDark = vec4(zoneDark, ndl * 0.50 + d0 * 0.98 + 0.26);
        vColMid  = vec4(zoneMid, fissAmt);
        vColRim  = vec4(zoneRim, rimFactor);
        vUvLife  = vec4(nUv, latePhase, easeFade);
        vNdv     = ndv;
        gl_Position = projectionMatrix * mv;
      }
    `;
			const buildFragment = (opaque) => `
      uniform sampler2D uNoiseTex;
      uniform vec3 uColCore; uniform vec3 uColFire;
      varying vec4 vColDark;
      varying vec4 vColMid;
      varying vec4 vColRim;
      varying vec4 vUvLife;
      varying float vNdv;
      void main() {
        vec2 nz = texture2D(uNoiseTex, vUvLife.xy).rg;
        float swirlN = nz.r;
        ${opaque ? "" : `
        float latePhase = vUvLife.z;
        float edgeSoft = mix(1.0, smoothstep(0.04, 0.64, vNdv), latePhase * 0.95);
        float cloudBody = smoothstep(latePhase * 0.35, latePhase * 0.35 + 0.46, swirlN + 0.28);
        float alpha = clamp(vUvLife.w * edgeSoft * mix(1.0, cloudBody, latePhase * 0.65), 0.0, 1.0);
        if (alpha < 0.015) discard;
        `}
        float keyLit = vColDark.w + (swirlN - 0.5) * 0.30;
        vec3 col = mix(vColDark.rgb, vColMid.rgb, smoothstep(0.22, 0.35, keyLit));
        vec3 zoneHi = mix(vColMid.rgb, vec3(1.0, 0.96, 0.99), 0.48);
        col = mix(col, zoneHi, smoothstep(0.60, 0.73, keyLit) * 0.85);
        col += mix(uColFire, uColCore, 0.55) * (smoothstep(0.14, 0.0, nz.g) * vColMid.w);
        col = mix(col, vColRim.rgb, vColRim.w);
        gl_FragColor = vec4(col, ${opaque ? "1.0" : "alpha"});
      }
    `;
			this._cloudOpaqueMat = this._track(new three.ShaderMaterial({
				uniforms: cloudUniforms,
				vertexShader,
				fragmentShader: buildFragment(true),
				transparent: true,
				blending: three.NoBlending,
				side: three.FrontSide,
				depthWrite: false
			}));
			this._cloudFadeMat = this._track(new three.ShaderMaterial({
				uniforms: cloudUniforms,
				vertexShader,
				fragmentShader: buildFragment(false),
				transparent: true,
				side: three.FrontSide,
				depthWrite: false
			}));
			this.prismaticClouds = new three.InstancedMesh(geo, this._cloudOpaqueMat, count);
			this.prismaticClouds.instanceMatrix.setUsage(three.DynamicDrawUsage);
			this.prismaticClouds.renderOrder = 2;
			this._createSorterState(this.prismaticClouds, count, aSeed, this._cloudLifeAttr);
			if (this.coreFireBillows && this.coreFireBillows._sortState) this.coreFireBillows._sortState.occluderMesh = this.prismaticClouds;
			this.group.add(this.prismaticClouds);
		}
		_buildLayer9_TurbulentBasePlumes() {
			const mat = this._track(new three.ShaderMaterial({
				uniforms: {
					uTime: this.sharedUniforms.uTime,
					uProgress: this.sharedUniforms.uProgress,
					uBillow: this.sharedUniforms.uBillow,
					uRim: this.sharedUniforms.uRim,
					uVibrance: this.sharedUniforms.uVibrance,
					uNoiseTex: this.sharedUniforms.uNoiseTex,
					uColCore: this.sharedUniforms.uColCore,
					uColFire: this.sharedUniforms.uColFire,
					uColMagenta: this.sharedUniforms.uColMagenta,
					uColCyan: this.sharedUniforms.uColCyan,
					uColShadow: this.sharedUniforms.uColShadow
				},
				vertexShader: `
        attribute vec4 aPlumeA; // ang, rad0, rad1, yOff
        attribute vec4 aPlumeB; // rx, ry, delay, span
        attribute float aSeed;
        uniform float uTime; uniform float uProgress; uniform float uBillow; uniform float uRim; uniform float uVibrance;
        uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColCyan; uniform vec3 uColMagenta; uniform vec3 uColShadow;
        varying vec4 vDarkLit;  // warmDark.rgb, litBase
        varying vec4 vLightFade;// litCol.rgb, fadeSoft
        varying vec4 vAddUv;    // addCol.rgb, nU
        varying float vNv;
        ${this._noiseGLSL()}
        void main() {
          float lt = (uProgress - 0.145 - aPlumeB.z * 0.6) / aPlumeB.w;
          if (lt <= 0.0 || lt >= 1.0) {
            vDarkLit = vec4(0.0); vLightFade = vec4(0.0); vAddUv = vec4(0.0); vNv = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float ang = aPlumeA.x;
          float expT = 1.0 - pow(max(1.0 - lt, 0.0001), 3.6);
          float rad = mix(aPlumeA.y, aPlumeA.z, expT);
          float liftY = aPlumeA.w + (1.0 - pow(max(1.0 - lt, 0.0001), 3.2)) * 1.55;
          vec3 center = vec3(cos(ang) * rad, liftY, sin(ang) * rad);

          float sc = 0.48 + 0.85 * sin(min(1.0, lt * 1.8) * 1.5707963);
          vec3 scl = vec3(aPlumeB.x * sc * 1.2, aPlumeB.y * sc, aPlumeB.x * sc * 1.15);

          vec3 dir = normalize(position);
          float d = (fbm3Fast(dir * 2.4 + vec3(aSeed, -uTime * 1.4, 0.0)) * 0.55 + ridgeFbm(dir * 2.0 + vec3(aSeed)) * 0.45) * 0.38 * uBillow;
          vec3 p = dir * (1.0 + d) * scl;

          float yaw = -ang + lt * 1.4;
          float cy = cos(yaw), sy = sin(yaw);
          vec3 pr = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy) + center;
          vec3 nr = vec3(dir.x * cy + dir.z * sy, dir.y, -dir.x * sy + dir.z * cy);

          vec4 mv = modelViewMatrix * vec4(pr, 1.0);
          float ndv = clamp(dot(normalize(normalMatrix * nr), normalize(-mv.xyz)), 0.0, 1.0);
          float f1 = 1.0 - ndv;
          float fade = pow(max(1.0 - smoothstep(0.45, 1.0, lt), 0.0001), 1.45);
          vec3 prism = mix(uColCyan, uColMagenta, 0.5 + 0.5 * sin(ang * 2.5 + 0.8));
          vec3 warmDark = mix(uColShadow * 1.35, vec3(0.58, 0.22, 0.42), 0.45);
          vec3 litCol = mix(uColFire * 1.08, prism * 0.94, 0.42);
          float coreW = smoothstep(0.55, 0.95, ndv) * (1.0 - lt * 0.78) * 0.35;
          warmDark = applyVibrance(mix(warmDark, uColCore * 1.06, coreW), uVibrance);
          litCol   = applyVibrance(mix(litCol, uColCore * 1.06, coreW), uVibrance);
          vec3 addCol = applyVibrance(prism * (f1 * f1 * 0.48 * uRim * fade), uVibrance);

          vec2 nUv = dir.xy * 0.42 + dir.z * vec2(0.31, 0.59) + vec2(aSeed * 0.11, -uTime * 0.25 + lt * 0.22);
          vDarkLit   = vec4(warmDark, ndv + d * 0.65);
          vLightFade = vec4(litCol, fade * smoothstep(0.06, 0.52, ndv));
          vAddUv     = vec4(addCol, nUv.x);
          vNv        = nUv.y;
          gl_Position = projectionMatrix * mv;
        }
      `,
				fragmentShader: `
        uniform sampler2D uNoiseTex;
        varying vec4 vDarkLit;
        varying vec4 vLightFade;
        varying vec4 vAddUv;
        varying float vNv;
        void main() {
          float fadeSoft = vLightFade.w;
          if (fadeSoft < 0.015) discard;
          float n = texture2D(uNoiseTex, vec2(vAddUv.w, vNv)).r;
          float alpha = clamp(fadeSoft * (0.65 + 0.35 * n), 0.0, 0.92);
          float lit = smoothstep(0.24, 0.50, vDarkLit.w + (n - 0.5) * 0.32);
          vec3 col = mix(vDarkLit.rgb, vLightFade.rgb, lit) + vAddUv.rgb;
          gl_FragColor = vec4(col, alpha);
        }
      `,
				transparent: true,
				side: three.FrontSide,
				depthWrite: false
			}));
			this.basePlumes = new three.InstancedMesh(this._shared.basePlumeGeo, mat, 16);
			this.basePlumes.frustumCulled = false;
			this.basePlumes.renderOrder = 1;
			this.group.add(this.basePlumes);
		}
		_buildLayer10_BranchingPlasmaLightning() {
			this._lightningUniforms = {
				uTime: this.sharedUniforms.uTime,
				uAlpha: { value: 0 },
				uColCore: this.sharedUniforms.uColCore,
				uColCyan: this.sharedUniforms.uColCyan,
				uColMagenta: this.sharedUniforms.uColMagenta
			};
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._lightningUniforms,
				vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uTime; uniform float uAlpha;
        uniform vec3 uColCore; uniform vec3 uColCyan; uniform vec3 uColMagenta;
        varying vec2 vUv;
        void main() {
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          float pulse = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
          float crackle = 0.60 + 0.40 * sin(vUv.x * 34.0 - uTime * 26.0);
          vec3 col = mix(uColCyan * 1.15, uColMagenta * 1.15, vUv.x);
          col = mix(col, uColCore * 1.32, smoothstep(0.50, 0.95, edge));
          gl_FragColor = vec4(col, smoothstep(0.14, 0.48, edge) * pulse * crackle * uAlpha);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.plasmaLightning = new three.Mesh(this._shared.lightningGeo, mat);
			this.plasmaLightning.renderOrder = 5;
			this.group.add(this.plasmaLightning);
		}
		_buildLayer11_360CrownRibbons() {
			this._crownUniforms = {
				uHead: { value: 0 },
				uTail: { value: 0 },
				uTime: this.sharedUniforms.uTime,
				uAlpha: { value: 0 },
				uColCore: this.sharedUniforms.uColCore,
				uColMagenta: this.sharedUniforms.uColMagenta,
				uColCyan: this.sharedUniforms.uColCyan
			};
			const mat = this._track(new three.ShaderMaterial({
				uniforms: this._crownUniforms,
				vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uHead; uniform float uTail; uniform float uAlpha;
        uniform vec3 uColCore; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying vec2 vUv;
        void main() {
          float span = max(uHead - uTail, 0.001), t = (vUv.x - uTail) / span;
          if (t < 0.0 || t > 1.0) discard;
          float crescent = pow(max(sin(t * 3.14159), 0.0001), 1.35);
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          float mask = smoothstep(0.14, 0.36, edge * crescent);
          if (mask < 0.02) discard;
          vec3 rimCol = mix(uColMagenta * 1.16, uColCyan * 1.22, smoothstep(0.22, 0.82, vUv.x));
          vec3 col = mix(rimCol, vec3(1.0, 0.94, 0.99), smoothstep(0.28, 0.68, edge * crescent) * 0.78);
          gl_FragColor = vec4(col, mask * uAlpha);
        }
      `,
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide
			}));
			this.crownMesh = new three.Mesh(this._shared.crownGeo, mat);
			this.crownMesh.renderOrder = 5;
			this.group.add(this.crownMesh);
		}
		_buildLayer13_TallSCurveAuroraVeils() {
			this._auroraUniforms = {
				uTime: this.sharedUniforms.uTime,
				uFade: { value: 0 },
				uNoiseTex: this.sharedUniforms.uNoiseTex,
				uColFire: this.sharedUniforms.uColFire,
				uColCyan: this.sharedUniforms.uColCyan,
				uColMagenta: this.sharedUniforms.uColMagenta,
				uColCore: this.sharedUniforms.uColCore
			};
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._auroraUniforms,
				vertexShader: `
        uniform float uTime; varying vec2 vUv;
        void main() {
          vUv = uv; vec3 p = position;
          p.x += sin(uv.x * 5.0 - uTime * 2.2) * 0.26 * uv.x;
          p.z += cos(uv.x * 4.4 - uTime * 1.9) * 0.24 * uv.x;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
				fragmentShader: `
        uniform float uTime; uniform float uFade; uniform sampler2D uNoiseTex;
        uniform vec3 uColFire; uniform vec3 uColCyan; uniform vec3 uColMagenta; uniform vec3 uColCore;
        varying vec2 vUv;
        void main() {
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          float softEdge = pow(max(smoothstep(0.0, 0.72, edge), 0.0001), 1.35);
          float vFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.18, vUv.x);
          float silk = texture2D(uNoiseTex, vec2(vUv.x * 0.72 - uTime * 0.18, vUv.y * 0.45 + uTime * 0.06)).b;
          vec3 col = mix(uColFire * 0.95, uColMagenta * 0.92, smoothstep(0.05, 0.42, vUv.x));
          col = mix(col, uColCyan * 1.02, smoothstep(0.38, 0.85, vUv.x));
          col = mix(col, uColCore * 1.05, smoothstep(0.20, 0.0, vUv.x) * 0.42);
          float a = softEdge * vFade * (0.48 + 0.52 * silk) * uFade;
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.auroraGroup = new three.Mesh(this._shared.auroraGeo, mat);
			this.auroraGroup.renderOrder = 5;
			this.group.add(this.auroraGroup);
		}
		_buildLayer14_FiveOrbitalSlashRings() {
			this._orbitalUniforms = {
				uAlpha: { value: 0 },
				uColCore: this.sharedUniforms.uColCore,
				uColCyan: this.sharedUniforms.uColCyan,
				uColMagenta: this.sharedUniforms.uColMagenta
			};
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._orbitalUniforms,
				vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uAlpha;
        uniform vec3 uColCore; uniform vec3 uColCyan; uniform vec3 uColMagenta;
        varying vec2 vUv;
        void main() {
          float crescent = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.24, vUv.x);
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          vec3 col = mix(uColMagenta * 1.12, uColCyan * 1.20, vUv.x);
          col = mix(col, uColCore * 1.30, smoothstep(0.50, 0.92, edge * crescent));
          float a = smoothstep(0.10, 0.52, edge) * crescent * uAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.orbitalGroup = new three.Mesh(this._shared.orbitalGeo, mat);
			this.orbitalGroup.position.y = 1.38;
			this.orbitalGroup.renderOrder = 5;
			this.group.add(this.orbitalGroup);
		}
		_buildLayer15_BurstReleaseSpeedRays() {
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: {
					uProgress: this.sharedUniforms.uProgress,
					uColCore: this.sharedUniforms.uColCore,
					uColFire: this.sharedUniforms.uColFire,
					uColMagenta: this.sharedUniforms.uColMagenta,
					uColCyan: this.sharedUniforms.uColCyan
				},
				vertexShader: `
        attribute vec4 aRayDir;  // dx, dy, dz, len
        attribute vec4 aRayMeta; // speed, delay, colIdx, 0
        uniform float uProgress;
        varying float vAlong; varying float vLife; varying float vColIdx;
        void main() {
          float rayT = (uProgress - 0.118) / 0.32;
          float lt = (rayT - aRayMeta.y * 0.7) / (1.0 - aRayMeta.y * 0.7);
          if (lt <= 0.0 || lt >= 1.0) {
            vAlong = 0.0; vLife = 0.0; vColIdx = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vAlong = position.z; vLife = lt; vColIdx = aRayMeta.z;
          vec3 fwd = aRayDir.xyz;
          vec3 refUp = abs(fwd.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 right = normalize(cross(refUp, fwd));
          vec3 up = cross(fwd, right);
          float dist = 0.35 + pow(max(lt, 0.0001), 0.54) * aRayMeta.x * 1.45;
          float stretchLen = aRayDir.w * (1.0 + pow(max(lt, 0.0001), 0.7) * 0.85);
          vec3 origin = vec3(fwd.x * dist, 0.40 + fwd.y * dist, fwd.z * dist);
          vec3 wp = origin + right * position.x + up * position.y + fwd * (position.z * stretchLen);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying float vAlong; varying float vLife; varying float vColIdx;
        void main() {
          if (vLife <= 0.001 || vLife >= 0.999) discard;
          float head = min(1.0, vLife * 4.5);
          float tail = smoothstep(0.18, 0.98, vLife);
          if (vAlong > head || vAlong < tail) discard;
          float localT = (vAlong - tail) / max(head - tail, 0.02);
          float streakAlpha = smoothstep(0.0, 0.45, localT) * smoothstep(1.0, 0.88, localT);
          float fadeOut = 1.0 - smoothstep(0.62, 1.0, vLife);
          vec3 baseCol = vColIdx < 0.5 ? uColCore : (vColIdx < 1.5 ? uColFire : (vColIdx < 2.5 ? uColMagenta : uColCyan));
          vec3 col = mix(baseCol * 1.08, uColCore * 1.28, smoothstep(0.55, 0.95, localT));
          float a = streakAlpha * fadeOut * 0.78;
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.radialRays = new three.InstancedMesh(this._shared.rayGeo, mat, this._shared.rayMaxCount);
			this.radialRays.count = this._shared.rayBaseCount;
			this.radialRays.frustumCulled = false;
			this.group.add(this.radialRays);
		}
		_buildLayer16_VelocityFireStreaks() {
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: {
					uProgress: this.sharedUniforms.uProgress,
					uColCore: this.sharedUniforms.uColCore,
					uColFire: this.sharedUniforms.uColFire,
					uColMagenta: this.sharedUniforms.uColMagenta,
					uColCyan: this.sharedUniforms.uColCyan
				},
				vertexShader: `
        attribute vec4 aVel;  // vx, vy, vz, scale
        attribute vec4 aMeta; // delay, span, colIdx, 0
        uniform float uProgress;
        uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying vec3 vColor;
        void main() {
          float lt = (uProgress - 0.12 - aMeta.x * 0.55) / (aMeta.y * 0.88);
          if (lt <= 0.0 || lt >= 1.0) {
            vColor = vec3(0.0);
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float g = 6.2;
          float dtPhys = (1.0 - pow(max(1.0 - lt, 0.0001), 1.85)) * 0.82;
          vec3 origin = vec3(aVel.x * dtPhys, max(0.04, 0.28 + aVel.y * dtPhys - 0.5 * g * dtPhys * dtPhys), aVel.z * dtPhys);
          vec3 fwd = normalize(vec3(aVel.x, aVel.y - g * dtPhys, aVel.z));
          vec3 refUp = abs(fwd.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 right = normalize(cross(refUp, fwd));
          vec3 up = cross(fwd, right);
          float fade = (1.0 - lt) * aVel.w;
          vec3 wp = origin + right * (position.x * fade) + up * (position.y * fade) + fwd * (position.z * fade * (1.35 + (1.0 - lt) * 1.15));
          vColor = aMeta.z < 0.5 ? uColCore : (aMeta.z < 1.5 ? uColFire : (aMeta.z < 2.5 ? uColMagenta : uColCyan));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec3 vColor;
        void main() { gl_FragColor = vec4(vColor, 0.86); }
      `,
				side: three.FrontSide
			}, this._additiveOpts())));
			this.velocityStreaks = new three.InstancedMesh(this._shared.streakGeo, mat, this._shared.streakMaxCount);
			this.velocityStreaks.count = this._shared.streakBaseCount;
			this.velocityStreaks.frustumCulled = false;
			this.group.add(this.velocityStreaks);
		}
		_buildLayer17_GlowingDebrisShards() {
			const mat = this._track(new three.ShaderMaterial({
				uniforms: {
					uProgress: this.sharedUniforms.uProgress,
					uColCore: this.sharedUniforms.uColCore,
					uColFire: this.sharedUniforms.uColFire,
					uColMagenta: this.sharedUniforms.uColMagenta,
					uColCyan: this.sharedUniforms.uColCyan
				},
				vertexShader: `
        attribute vec4 aVel;      // vx, vy, vz, rx
        attribute vec4 aDebScale; // sx, sy, sz, ry
        attribute vec4 aMeta;     // delay, span, colIdx, 0
        uniform float uProgress;
        uniform vec3 uColCore; uniform vec3 uColFire; uniform vec3 uColMagenta; uniform vec3 uColCyan;
        varying vec3 vColor;
        void main() {
          float lt = (uProgress - 0.125 - aMeta.x * 0.55) / (aMeta.y * 0.85);
          if (lt <= 0.0 || lt >= 1.0) {
            vColor = vec3(0.0);
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float g = 6.8;
          float dtPhys = (1.0 - pow(max(1.0 - lt, 0.0001), 1.75)) * 0.90;
          vec3 origin = vec3(aVel.x * dtPhys, max(0.05, 0.35 + aVel.y * dtPhys - 0.5 * g * dtPhys * dtPhys), aVel.z * dtPhys);
          float fade = sin(min(1.0, lt * 1.5) * 1.5707963) * (1.0 - lt);
          vec3 p = position * aDebScale.xyz * fade;
          float ax = aVel.w * dtPhys, ay = aDebScale.w * dtPhys;
          float cx = cos(ax), sx = sin(ax), cy = cos(ay), sy = sin(ay);
          // Fast tumble rotation (X then Y)
          vec3 p1 = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
          vec3 p2 = vec3(p1.x * cy + p1.z * sy, p1.y, -p1.x * sy + p1.z * cy);
          vColor = aMeta.z < 0.5 ? uColCore : (aMeta.z < 1.5 ? uColFire : (aMeta.z < 2.5 ? uColMagenta : uColCyan));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(origin + p2, 1.0);
        }
      `,
				fragmentShader: `
        varying vec3 vColor;
        void main() { gl_FragColor = vec4(vColor, 0.94); }
      `,
				transparent: true,
				depthWrite: false,
				side: three.FrontSide
			}));
			this.glowingDebris = new three.InstancedMesh(this._shared.debrisGeo, mat, this._shared.debrisMaxCount);
			this.glowingDebris.count = this._shared.debrisBaseCount;
			this.glowingDebris.frustumCulled = false;
			this.group.add(this.glowingDebris);
		}
		_buildLayer19_GroundWindArcs() {
			this._windArcUniforms = {
				uAlpha: { value: 0 },
				uColCore: this.sharedUniforms.uColCore,
				uColCyan: this.sharedUniforms.uColCyan,
				uColMagenta: this.sharedUniforms.uColMagenta
			};
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._windArcUniforms,
				vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uAlpha; uniform vec3 uColCore; uniform vec3 uColCyan; uniform vec3 uColMagenta; varying vec2 vUv;
        void main() {
          float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
          float ends = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.72, vUv.x);
          vec3 col = mix(uColCyan * 1.15, uColMagenta * 1.15, vUv.x);
          col = mix(col, uColCore * 1.25, smoothstep(0.55, 0.95, vUv.x) * 0.55);
          gl_FragColor = vec4(col, edge * ends * uAlpha);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.windArcsMesh = new three.Mesh(this._shared.windArcsGeo, mat);
			this.group.add(this.windArcsMesh);
		}
		_buildLayer21_SupernovaCrossFlare() {
			this._flareUniforms = {
				uAlpha: { value: 0 },
				uColCore: this.sharedUniforms.uColCore,
				uColCyan: this.sharedUniforms.uColCyan,
				uColMagenta: this.sharedUniforms.uColMagenta
			};
			const mat = this._track(new three.ShaderMaterial(Object.assign({
				uniforms: this._flareUniforms,
				vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
				fragmentShader: `
        uniform float uAlpha;
        uniform vec3 uColCore; uniform vec3 uColCyan; uniform vec3 uColMagenta;
        varying vec2 vUv;
        void main() {
          float r2 = dot(vUv, vUv); if (r2 > 1.0) discard;
          float r = sqrt(r2);
          float crossH = exp(-abs(vUv.y) * 28.0) * smoothstep(1.0, 0.0, abs(vUv.x));
          float crossV = exp(-abs(vUv.x) * 28.0) * smoothstep(1.0, 0.0, abs(vUv.y));
          float d1 = exp(-abs(vUv.x - vUv.y) * 24.0) * smoothstep(0.78, 0.0, r) * 0.45;
          float d2 = exp(-abs(vUv.x + vUv.y) * 24.0) * smoothstep(0.78, 0.0, r) * 0.45;
          float core = exp(-r2 * 18.0) * 0.72;
          vec3 col = mix(uColCyan * 1.15, uColMagenta * 1.15, 0.5 + 0.5 * sin(atan(vUv.y, vUv.x + 1e-6) * 2.0));
          col = mix(col, uColCore * 1.32, clamp(core + (crossH + crossV) * 0.45, 0.0, 1.0));
          float a = clamp((crossH + crossV + d1 + d2 + core) * uAlpha, 0.0, 0.85);
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
				side: three.DoubleSide
			}, this._additiveOpts())));
			this.flareGroup = new three.Mesh(this._shared.flareGeo, mat);
			this.flareGroup.position.y = .68;
			this.flareGroup.renderOrder = 6;
			this.group.add(this.flareGroup);
		}
		setParams(next) {
			Object.assign(this.params, next);
			this.group.scale.setScalar(this.params.scale);
			this.sharedUniforms.uBillow.value = this.params.billow;
			this.sharedUniforms.uRim.value = this.params.rim;
			this.sharedUniforms.uVibrance.value = this.params.vibrance;
			this.sharedUniforms.uColCore.value.set(this.params.colCore);
			this.sharedUniforms.uColFire.value.set(this.params.colFire);
			this.sharedUniforms.uColMagenta.value.set(this.params.colMagenta);
			this.sharedUniforms.uColCyan.value.set(this.params.colCyan);
			this.sharedUniforms.uColVoid.value.set(this.params.colVoid);
			this.sharedUniforms.uColShadow.value.set(this.params.colShadow);
			this.setProgress(this.progress);
		}
		update(dt) {
			this.progress = (this.progress + dt * this.params.speed / this.duration) % 1;
			this.setProgress(this.progress);
		}
		setProgress(p) {
			this.progress = Math.max(0, Math.min(1, p));
			const t = this.progress;
			this.sharedUniforms.uTime.value = t * this.duration;
			this.sharedUniforms.uProgress.value = t;
			this.group.scale.setScalar(this.params.scale);
			const projT = Math.min(1, t / .12);
			const easeIn = Math.pow(projT, 1.85);
			const rawFadeIn = Math.min(1, Math.max(0, t / .032));
			const smoothFadeIn = rawFadeIn * rawFadeIn * (3 - 2 * rawFadeIn);
			this.projectileHead.visible = t > 5e-4 && t < .135;
			if (this.projectileHead.visible) {
				this.projectileHead.position.set(-5.6 * (1 - easeIn), 6.2 * (1 - easeIn) + .14 * easeIn, -.5 * (1 - easeIn));
				this.projectileHead.lookAt(0, .14, 0);
				const fadeOut = t < .115 ? 1 : Math.max(0, 1 - (t - .115) / .02);
				const env = smoothFadeIn * fadeOut;
				const sc = (.45 + .55 * smoothFadeIn) * fadeOut;
				this.projectileHead.scale.set(.098 * sc, .098 * sc, .52 * sc);
				this.projectileHead.material.uniforms.uAlpha.value = env;
			}
			this.helixMesh.visible = t > 5e-4 && t < .165;
			if (this.helixMesh.visible) {
				this._helixUniforms.uHead.value = easeIn;
				this._helixUniforms.uTail.value = Math.max(0, (t - .048) / .112);
				const trailFadeOut = t < .128 ? 1 : Math.max(0, 1 - (t - .128) / .037);
				this._helixUniforms.uAlpha.value = smoothFadeIn * trailFadeOut;
			}
			const craterVis = t >= .118;
			this.groundGlow.visible = craterVis;
			if (craterVis) {
				const et = (t - .118) / .882;
				const rip = 1 - Math.pow(1 - Math.min(1, et / .065), 4);
				const fadeOut = 1 - Math.pow(Math.max(0, (et - .6) / .4), 2.2);
				this._groundUniforms.uExpand.value = .24 + rip * .76;
				this._groundUniforms.uIntensity.value = Math.min(1, et * 26) * fadeOut;
				this._groundUniforms.uCool.value = 1 - Math.pow(1 - et, 1.9);
			}
			this.impactRings.visible = t > .118 && t < .58;
			const pilT = (t - .118) / .17;
			this.eruptionPillar.visible = pilT > 0 && pilT < 1;
			if (this.eruptionPillar.visible) {
				const grow = 1 - Math.pow(1 - Math.min(1, pilT * 2.6), 4);
				const fade = 1 - Math.pow(Math.max(0, (pilT - .22) / .78), 1.6);
				const rad = .65 + grow * 1.55;
				this.eruptionPillar.scale.set(rad, .55 + grow * 1.32, rad);
				this._pillarUniforms.uAlpha.value = Math.min(1, pilT * 8) * fade * .5;
			}
			const voidT = (t - .118) / .078;
			this.voidGroup.visible = voidT > 0 && voidT < 1;
			if (this.voidGroup.visible) {
				const grow = 1 - Math.pow(1 - Math.min(1, voidT * 3.5), 3.5);
				const shrink = 1 - Math.pow(Math.max(0, (voidT - .42) / .58), 2.2);
				const sc = .52 * grow * shrink;
				this.voidGroup.position.set(0, .56 + voidT * .12, 0);
				this.voidCore.scale.set(sc * 1.08, sc * .94, sc * 1.08);
				this.voidCore.rotation.y = voidT * 4.2;
				this.voidAccretion.scale.setScalar(.45 + grow * .55);
				this.voidAccretion.rotation.z = voidT * 5.8;
				this._voidUniforms.uAlpha.value = Math.min(1, voidT * 10) * shrink;
			}
			const coreVis = t > .135 && t < .64;
			this.coreFireBillows.visible = coreVis;
			if (coreVis) {
				const voidPart = Math.max(0, 1 - Math.max(0, t - .145) / .1);
				const st = this.coreFireBillows._sortState;
				for (let i = 0; i < this._coreBillowDefs.length; i++) {
					const [bx, by, bz, br, delay, span, , px, pz] = this._coreBillowDefs[i];
					const lt = (t - .138 - delay * .65) / (span * .96);
					if (lt <= 0 || lt >= 1) {
						st.lives[i] = 0;
						continue;
					}
					st.lives[i] = lt;
					const exp = 1 - Math.pow(1 - Math.min(1, lt * 4.4), 4.2);
					const overshoot = Math.sin(Math.min(1, lt * 3.8) * Math.PI) * .12;
					const tuck = 1 - Math.pow(Math.max(0, (lt - .56) / .44), 1.8) * .36;
					const r = br * (.36 + .92 * exp + overshoot) * tuck;
					const sp = .5 + .76 * exp + overshoot * .45;
					const buoyantLift = (1 - Math.pow(1 - lt, 3)) * .92;
					st.px[i] = bx * sp + px * voidPart;
					st.py[i] = by * (.55 + .58 * exp) + buoyantLift;
					st.pz[i] = bz * sp + pz * voidPart;
					st.rx[i] = lt * .45;
					st.ry[i] = i * .7 + lt * .55;
					st.rz[i] = lt * .35;
					st.sx[i] = r * 1.08;
					st.sy[i] = r * .95;
					st.sz[i] = r * 1.08;
				}
				st.dirty = true;
				this.coreFireBillows._applySort(this._lastCamera);
			}
			const cloudVis = t > .135 && t < 1;
			this.prismaticClouds.visible = cloudVis;
			if (cloudVis) {
				const avgLt = Math.max(0, Math.min(1, (t - .145) / .84));
				const avgEase = 1 - Math.pow(1 - avgLt, 3.6);
				this._cloudUniforms.uDomeBaseY.value = avgEase * 1.85;
				const st = this.prismaticClouds._sortState;
				let maxLt = 0;
				for (let i = 0; i < this._cloudDefs.length; i++) {
					const [bx, by, bz, br, , delay, span, seed] = this._cloudDefs[i];
					const lt = (t - .138 - delay * .65) / (span * 1.08);
					if (lt <= 0 || lt >= 1) {
						st.lives[i] = 0;
						continue;
					}
					st.lives[i] = lt;
					if (lt > maxLt) maxLt = lt;
					const exp = 1 - Math.pow(1 - Math.min(1, lt * 4.8), 4.2);
					const overshoot = Math.sin(Math.min(1, lt * 4) * Math.PI) * .13;
					const slowEaseOut = 1 - Math.pow(1 - lt, 3.6);
					const sp = .45 + .92 * exp + overshoot * .55 + .2 * slowEaseOut;
					const buoyantY = slowEaseOut * 1.85;
					const swayX = Math.sin(slowEaseOut * 3.4 + seed) * .3 * slowEaseOut;
					const swayZ = Math.cos(slowEaseOut * 3 + seed) * .3 * slowEaseOut;
					const lift = by * (.46 + .76 * exp + overshoot * .25) + buoyantY;
					const r = br * (.34 + .92 * exp + overshoot + .2 * slowEaseOut);
					st.px[i] = bx * sp + swayX;
					st.py[i] = lift;
					st.pz[i] = bz * sp + swayZ;
					st.rx[i] = slowEaseOut * .34 + i * .2;
					st.ry[i] = i * .55 - slowEaseOut * .44;
					st.rz[i] = slowEaseOut * .22;
					const stretch = 1 + (1 - exp) * .22;
					st.sx[i] = r * 1.06 * stretch;
					st.sy[i] = r * (.98 + slowEaseOut * .18);
					st.sz[i] = r * 1.06 * stretch;
				}
				const isOpaque = maxLt <= .5;
				st.opaqueCull = isOpaque;
				const targetMat = isOpaque ? this._cloudOpaqueMat : this._cloudFadeMat;
				if (this.prismaticClouds.material !== targetMat) this.prismaticClouds.material = targetMat;
				st.dirty = true;
				this.prismaticClouds._applySort(this._lastCamera);
				if (coreVis) {
					this.coreFireBillows._sortState.dirty = true;
					this.coreFireBillows._applySort(this._lastCamera);
				}
			}
			this.basePlumes.visible = t > .145 && t < .88;
			const litT = (t - .125) / .24;
			this.plasmaLightning.visible = litT > 0 && litT < 1;
			if (this.plasmaLightning.visible) {
				const exp = 1 - Math.pow(1 - litT, 3.4);
				this.plasmaLightning.scale.setScalar(.72 + exp * .56);
				this.plasmaLightning.rotation.y = litT * 1.85;
				this._lightningUniforms.uAlpha.value = Math.sin(litT * Math.PI) * .62;
			}
			const crownT = (t - .18) / .4;
			this.crownMesh.visible = crownT > 0 && crownT < 1;
			if (this.crownMesh.visible) {
				const whip = 1 - Math.pow(1 - crownT, 1.8);
				this._crownUniforms.uHead.value = Math.min(1, whip * 1.65);
				this._crownUniforms.uTail.value = Math.max(0, (whip - .34) * 1.52);
				this._crownUniforms.uAlpha.value = Math.sin(crownT * Math.PI) * .94;
				this.crownMesh.scale.setScalar(.86 + whip * .32);
				this.crownMesh.rotation.y = whip * .82;
			}
			const auT = (t - .44) / .56;
			this.auroraGroup.visible = auT > 0 && auT < 1;
			if (this.auroraGroup.visible) {
				const fadeOut = Math.pow(Math.max(1 - Math.max(0, (auT - .45) / .55), 1e-4), 1.35);
				this._auroraUniforms.uFade.value = Math.sin(auT * Math.PI) * .92 * fadeOut;
				this.auroraGroup.rotation.y = auT * .85;
				const sc = .86 + auT * .38;
				this.auroraGroup.scale.set(sc, .84 + auT * .46, sc);
				this.auroraGroup.position.y = (1 - Math.pow(1 - auT, 3.2)) * .72;
			}
			const orbT = (t - .135) / .36;
			this.orbitalGroup.visible = orbT > 0 && orbT < 1;
			if (this.orbitalGroup.visible) {
				const exp = 1 - Math.pow(1 - orbT, 3.6);
				this.orbitalGroup.scale.setScalar(1.42 + exp * 1.85);
				this.orbitalGroup.rotation.y = orbT * 4.4;
				this._orbitalUniforms.uAlpha.value = Math.sin(orbT * Math.PI) * .66;
			}
			this.radialRays.visible = t > .118 && t < .438;
			if (this.radialRays.visible) this.radialRays.count = Math.min(this._shared.rayMaxCount, Math.max(1, Math.round(this._shared.rayBaseCount * this.params.particles)));
			this.velocityStreaks.visible = t > .12 && t < .64;
			if (this.velocityStreaks.visible) this.velocityStreaks.count = Math.min(this._shared.streakMaxCount, Math.max(1, Math.round(this._shared.streakBaseCount * this.params.particles)));
			this.glowingDebris.visible = t > .125 && t < .56;
			if (this.glowingDebris.visible) this.glowingDebris.count = Math.min(this._shared.debrisMaxCount, Math.max(1, Math.round(this._shared.debrisBaseCount * this.params.particles)));
			const waT = (t - .145) / .34;
			this.windArcsMesh.visible = waT > 0 && waT < 1;
			if (this.windArcsMesh.visible) {
				const sc = .62 + (1 - Math.pow(1 - waT, 3.6)) * 1.06;
				this.windArcsMesh.scale.set(sc, 1, sc);
				this.windArcsMesh.rotation.y = waT * 1.85;
				this._windArcUniforms.uAlpha.value = Math.sin(waT * Math.PI) * .78;
			}
			const flT = (t - .118) / .054;
			this.flareGroup.visible = flT > 0 && flT < 1;
			if (this.flareGroup.visible) {
				const env = Math.sin(Math.min(1, flT * 2.8) * Math.PI * .5) * Math.pow(1 - flT, 1.7);
				const sc = .52 + (1 - Math.pow(1 - flT, 3.6)) * 1.38;
				this.flareGroup.scale.setScalar(sc);
				this.flareGroup.rotation.y = flT * 1.8;
				this._flareUniforms.uAlpha.value = env * .76;
			}
		}
		reset() {
			this.progress = 0;
			this._playing = true;
			this.setProgress(0);
			return this;
		}
		play() {
			this._playing = true;
			return this;
		}
		get isFinished() {
			return this.progress >= 1;
		}
		static disposeSharedAssets() {
			if (!ColorfulBigExplosionVFX._shared) return;
			for (const item of ColorfulBigExplosionVFX._shared.disposables) if (item && typeof item.dispose === "function") item.dispose();
			ColorfulBigExplosionVFX._shared = null;
		}
		dispose() {
			for (const item of this._disposables) if (item && typeof item.dispose === "function") item.dispose();
			this._disposables.length = 0;
		}
	};
	let activeCasts = 0;
	function normalizeColorfulBigExplosionOptions(options = {}) {
		return {
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1)
		};
	}
	function createColorfulBigExplosionEffect(spec, options = {}) {
		const { duration, start, end } = COLORFUL_BIG_EXPLOSION, lifecycle = {
			start,
			end,
			...spec.lifecycle
		};
		let settings = normalize(options), elapsed = 0, disposed = false, cast = null;
		const group = new three.Group();
		group.name = spec.id;
		group.scale.setScalar(settings.size);
		function normalize(values) {
			return {
				color: "#ff5a14",
				density: 1,
				detail: 1,
				...normalizeColorfulBigExplosionOptions(values)
			};
		}
		function seek(seconds) {
			if (disposed || !Number.isFinite(seconds)) return;
			elapsed = three.MathUtils.clamp(seconds, 0, duration);
			group.visible = elapsed < duration;
			if (elapsed > 0 && group.visible && !cast) {
				cast = new ColorfulBigExplosionVFX({
					scale: 1,
					duration
				});
				group.add(cast.group);
				activeCasts++;
			}
			if (group.visible && cast) cast.setProgress(elapsed / duration);
		}
		return {
			group,
			lifecycle,
			duration,
			get settings() {
				return settings;
			},
			get elapsed() {
				return elapsed;
			},
			get finished() {
				return disposed || elapsed >= duration;
			},
			get phase() {
				return this.finished ? "finished" : elapsed < lifecycle.start ? "starting" : elapsed >= duration - lifecycle.end ? "ending" : "active";
			},
			seek,
			reset() {
				seek(0);
			},
			update(dt) {
				if (!this.finished && Number.isFinite(dt) && dt > 0) seek(elapsed + dt * settings.speed);
			},
			setOptions(partial = {}) {
				if (disposed) return;
				settings = normalize({
					...settings,
					...partial
				});
				group.scale.setScalar(settings.size);
				if (!this.finished && cast) cast.setProgress(elapsed / duration);
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				group.visible = false;
				group.removeFromParent();
				if (cast) {
					cast.dispose();
					cast = null;
					if (--activeCasts === 0) ColorfulBigExplosionVFX.disposeSharedAssets();
				}
			}
		};
	}

//#endregion
exports.COLORFUL_BIG_EXPLOSION = COLORFUL_BIG_EXPLOSION;
exports.ColorfulBigExplosionVFX = ColorfulBigExplosionVFX;
exports.createColorfulBigExplosionEffect = createColorfulBigExplosionEffect;
exports.normalizeColorfulBigExplosionOptions = normalizeColorfulBigExplosionOptions;
return exports;
}
