// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/thunderstorm.js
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
//#region src/effects/thunderstorm-runtime.js
	const THUNDERSTORM = Object.freeze({
		duration: 10,
		start: 1.5,
		end: 2.5,
		firstStrike: 3.02,
		color: "#28b8ff",
		seed: 7741
	});
	const strikeDensityCutoff = (density) => clamp(density * .82, .25, 1);
	const strikeContactFraction = .12;
	function normalizeThunderstormOptions(options = {}) {
		return {
			color: hexColor(options.color, THUNDERSTORM.color),
			secondaryColor: hexColor(options.secondaryColor, "#a855f7"),
			cloudColor: hexColor(options.cloudColor, "#324260"),
			sparkColor: hexColor(options.sparkColor, "#ff8528"),
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			bloomIntensity: finiteRange(options.bloomIntensity, 0, 2, 0),
			strikeDensity: finiteRange(options.strikeDensity, .25, 1.22, 1),
			boltThickness: finiteRange(options.boltThickness, .25, 2, 1),
			swirlSpeed: finiteRange(options.swirlSpeed, .25, 2, 1),
			rainIntensity: finiteRange(options.rainIntensity, 0, 2, 1),
			erosionSharpness: finiteRange(options.erosionSharpness, .25, 2, 1),
			cloudHeight: finiteRange(options.cloudHeight, 1, 3, 2),
			quality: options.quality === "mobile" ? "mobile" : "high"
		};
	}
	function createRNG(seed) {
		let s = seed >>> 0 || 1337;
		return function() {
			s = s + 1831565813 >>> 0;
			let t = Math.imul(s ^ s >>> 15, 1 | s);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function clamp(v, a, b) {
		return v < a ? a : v > b ? b : v;
	}
	function step(edge, x) {
		return x < edge ? 0 : 1;
	}
	function smoothstep(e0, e1, x) {
		const t = clamp((x - e0) / (e1 - e0), 0, 1);
		return t * t * (3 - 2 * t);
	}
	function hash2D(ix, iz) {
		let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
		n = (n ^ n >>> 13) >>> 0;
		n = Math.imul(n, 1274126177) >>> 0;
		return ((n ^ n >>> 16) >>> 0) / 4294967295;
	}
	function vNoise2D(x, z) {
		const ix = Math.floor(x), iz = Math.floor(z);
		const fx = x - ix, fz = z - iz;
		const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
		const a = hash2D(ix, iz), b = hash2D(ix + 1, iz);
		const c = hash2D(ix, iz + 1), d = hash2D(ix + 1, iz + 1);
		return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
	}
	function fbm2D(x, z) {
		return vNoise2D(x, z) * .52 + vNoise2D(x * 2.03 + 17.3, z * 2.03 - 9.1) * .28 + vNoise2D(x * 4.11 - 5.4, z * 4.11 + 21.7) * .2;
	}
	function createNoiseTexture(size) {
		const data = new Uint8Array(size * size * 4);
		function hash2(ix, iy, p) {
			const x = (ix % p + p) % p, y = (iy % p + p) % p;
			let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(p, 1442695041);
			n = (n ^ n >>> 13) >>> 0;
			n = Math.imul(n, 1274126177) >>> 0;
			return ((n ^ n >>> 16) >>> 0) / 4294967295;
		}
		function valueNoise(u, v, period) {
			const x = u * period, y = v * period;
			const ix = Math.floor(x), iy = Math.floor(y);
			const fx = x - ix, fy = y - iy;
			const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
			const a = hash2(ix, iy, period), b = hash2(ix + 1, iy, period);
			const c = hash2(ix, iy + 1, period), d = hash2(ix + 1, iy + 1, period);
			return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
		}
		function worleyInv(u, v, period) {
			const x = u * period, y = v * period;
			const ix = Math.floor(x), iy = Math.floor(y);
			let minD = 9;
			for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
				const cx = ix + dx, cy = iy + dy;
				const px = cx + hash2(cx, cy, period) * .85;
				const py = cy + hash2(cx + 31, cy + 17, period) * .85;
				const d = Math.hypot(x - px, y - py);
				if (d < minD) minD = d;
			}
			return clamp(1 - minD, 0, 1);
		}
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
			const u = x / size, v = y / size;
			const fbm = valueNoise(u, v, 4) * .48 + valueNoise(u, v, 8) * .28 + valueNoise(u, v, 16) * .15 + valueNoise(u, v, 32) * .09;
			const detail = valueNoise(u + .37, v + .19, 8) * .58 + valueNoise(u + .11, v + .63, 18) * .42;
			const ridged = 1 - Math.abs(fbm * 2 - 1);
			const cauliflower = worleyInv(u, v, 4) * .65 + worleyInv(u + .23, v + .41, 8) * .35;
			const idx = (y * size + x) * 4;
			data[idx] = Math.floor(clamp(fbm, 0, 1) * 255);
			data[idx + 1] = Math.floor(clamp(detail, 0, 1) * 255);
			data[idx + 2] = Math.floor(clamp(ridged * ridged, 0, 1) * 255);
			data[idx + 3] = Math.floor(clamp(cauliflower, 0, 1) * 255);
		}
		const tex = new three.DataTexture(data, size, size, three.RGBAFormat);
		tex.flipY = true;
		tex.generateMipmaps = true;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.needsUpdate = true;
		return tex;
	}
	function createCloudNormalTexture(size = 256) {
		const hMap = new Float32Array(size * size);
		const lobes = [
			{
				cx: .5,
				cy: .52,
				rx: .3,
				ry: .28,
				w: 1
			},
			{
				cx: .31,
				cy: .48,
				rx: .23,
				ry: .22,
				w: .86
			},
			{
				cx: .69,
				cy: .49,
				rx: .23,
				ry: .22,
				w: .86
			},
			{
				cx: .4,
				cy: .67,
				rx: .22,
				ry: .21,
				w: .88
			},
			{
				cx: .61,
				cy: .66,
				rx: .22,
				ry: .2,
				w: .84
			},
			{
				cx: .5,
				cy: .72,
				rx: .2,
				ry: .19,
				w: .9
			},
			{
				cx: .38,
				cy: .35,
				rx: .21,
				ry: .18,
				w: .76
			},
			{
				cx: .63,
				cy: .35,
				rx: .21,
				ry: .18,
				w: .76
			}
		];
		for (let y = 0; y < size; y++) {
			const v = y / (size - 1);
			for (let x = 0; x < size; x++) {
				const u = x / (size - 1);
				let h = 0;
				for (let l = 0; l < lobes.length; l++) {
					const lb = lobes[l];
					const dx = (u - lb.cx) / lb.rx;
					const dy = (v - lb.cy) / lb.ry;
					const d2 = dx * dx + dy * dy;
					if (d2 < 1) {
						const dome = Math.sqrt(1 - d2) * lb.w;
						const k = .14;
						const diff = Math.max(k - Math.abs(h - dome), 0) / k;
						h = Math.max(h, dome) + diff * diff * k * .25;
					}
				}
				const nLo = fbm2D(u * 5, v * 5, 4, 17);
				const nHi = fbm2D(u * 11, v * 11, 3, 53);
				const sculpt = (nLo - .48) * .34 + (nHi - .5) * .16;
				const edgeX = Math.min(u, 1 - u) * 7.5;
				const edgeY = Math.min(v, 1 - v) * 7.5;
				const edgeMask = clamp(Math.min(edgeX, edgeY), 0, 1);
				hMap[y * size + x] = Math.max(0, (h + sculpt * Math.min(1, h * 2.2)) * edgeMask);
			}
		}
		const data = new Uint8Array(size * size * 4);
		for (let y = 0; y < size; y++) {
			const ym = Math.max(0, y - 1), yp = Math.min(size - 1, y + 1);
			for (let x = 0; x < size; x++) {
				const xm = Math.max(0, x - 1), xp = Math.min(size - 1, x + 1);
				const hC = hMap[y * size + x];
				const dX = (hMap[y * size + xp] - hMap[y * size + xm]) * 18;
				const dY = (hMap[yp * size + x] - hMap[ym * size + x]) * 18;
				const len = Math.sqrt(dX * dX + dY * dY + 1);
				const nx = -dX / len, ny = -dY / len;
				const idx = (y * size + x) * 4;
				data[idx] = Math.floor(clamp(nx * .5 + .5, 0, 1) * 255);
				data[idx + 1] = Math.floor(clamp(ny * .5 + .5, 0, 1) * 255);
				data[idx + 2] = Math.floor(clamp(hC * .92, 0, 1) * 255);
				data[idx + 3] = Math.floor(clamp(smoothstep(.06, .42, hC), 0, 1) * 255);
			}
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
	function generateOrganicBoltPath(start, end, depth, maxOffset, rng, curveBias) {
		let pts = [start.clone(), end.clone()];
		const axis = new three.Vector3().subVectors(end, start);
		const totalLen = axis.length();
		if (totalLen < 1e-4) axis.set(0, -1, 0);
		else axis.divideScalar(totalLen);
		const up = Math.abs(axis.y) < .9 ? new three.Vector3(0, 1, 0) : new three.Vector3(1, 0, 0);
		const perp1 = new three.Vector3().crossVectors(axis, up).normalize();
		const perp2 = new three.Vector3().crossVectors(axis, perp1).normalize();
		let disp = Math.min(maxOffset, totalLen * .24);
		for (let d = 0; d < depth; d++) {
			const next = [pts[0]];
			for (let i = 0; i < pts.length - 1; i++) {
				const a = pts[i], b = pts[i + 1];
				const segLen = a.distanceTo(b);
				const safeDisp = Math.min(disp, segLen * .32);
				const mid = new three.Vector3().lerpVectors(a, b, .5);
				mid.addScaledVector(perp1, (rng() - .5) * 2 * safeDisp);
				mid.addScaledVector(perp2, (rng() - .5) * 2 * safeDisp);
				next.push(mid, b);
			}
			pts = next;
			disp *= .55;
		}
		if (curveBias) {
			const n = pts.length - 1;
			for (let i = 1; i < n; i++) {
				const env = Math.sin(i / n * Math.PI);
				pts[i].addScaledVector(perp1, curveBias.x * env);
				pts[i].addScaledVector(perp2, curveBias.z * env);
			}
		}
		return pts;
	}
	var BatchedElectricRibbons = class {
		constructor(maxSegments, primaryColor, secondaryColor) {
			this.maxSegments = Math.min(maxSegments, 16383);
			const maxVerts = this.maxSegments * 4;
			const maxIndices = this.maxSegments * 6;
			this.posArr = new Float32Array(maxVerts * 3);
			this.tanArr = new Float32Array(maxVerts * 3);
			this.sideArr = new Float32Array(maxVerts);
			this.uvArr = new Float32Array(maxVerts * 2);
			this.styleArr = new Float32Array(maxVerts * 4);
			const indices = new Uint16Array(maxIndices);
			for (let s = 0; s < this.maxSegments; s++) {
				const v = s * 4, idx = s * 6;
				indices[idx] = v;
				indices[idx + 1] = v + 1;
				indices[idx + 2] = v + 2;
				indices[idx + 3] = v + 1;
				indices[idx + 4] = v + 3;
				indices[idx + 5] = v + 2;
				this.sideArr[v] = -1;
				this.sideArr[v + 1] = 1;
				this.sideArr[v + 2] = -1;
				this.sideArr[v + 3] = 1;
				this.uvArr[v * 2] = 0;
				this.uvArr[(v + 1) * 2] = 1;
				this.uvArr[(v + 2) * 2] = 0;
				this.uvArr[(v + 3) * 2] = 1;
			}
			const posAttr = new three.BufferAttribute(this.posArr, 3);
			const tanAttr = new three.BufferAttribute(this.tanArr, 3);
			const sideAttr = new three.BufferAttribute(this.sideArr, 1);
			const uvAttr = new three.BufferAttribute(this.uvArr, 2);
			const styleAttr = new three.BufferAttribute(this.styleArr, 4);
			if (three.DynamicDrawUsage !== void 0) {
				posAttr.setUsage(three.DynamicDrawUsage);
				tanAttr.setUsage(three.DynamicDrawUsage);
				uvAttr.setUsage(three.DynamicDrawUsage);
				styleAttr.setUsage(three.DynamicDrawUsage);
			}
			this.geo = new three.BufferGeometry();
			this.geo.setAttribute("position", posAttr);
			this.geo.setAttribute("aTangent", tanAttr);
			this.geo.setAttribute("aSide", sideAttr);
			this.geo.setAttribute("uv", uvAttr);
			this.geo.setAttribute("aStyle", styleAttr);
			this.geo.setIndex(new three.BufferAttribute(indices, 1));
			this.geo.setDrawRange(0, 0);
			this.mat = new three.ShaderMaterial({
				uniforms: {
					uTime: { value: 0 },
					uPrimary: { value: new three.Color(primaryColor) },
					uSecondary: { value: new three.Color(secondaryColor) }
				},
				vertexShader: `
          attribute vec3 aTangent;
          attribute float aSide;
          attribute vec4 aStyle;
          varying vec2 vUv;
          varying vec4 vStyle;
          void main() {
            vUv = uv;
            vStyle = aStyle;
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            float rawW = length(aTangent);
            vec3 tanDir = rawW > 0.0001 ? (mat3(modelMatrix) * (aTangent / rawW)) : vec3(0.0, -1.0, 0.0);
            vec3 toCam = cameraPosition - worldPos.xyz;
            float dist = length(toCam);
            vec3 viewDir = toCam / max(dist, 0.001);
            vec3 right = cross(viewDir, normalize(tanDir));
            float rLen = length(right);
            right = rLen > 0.0001 ? (right / rLen) : vec3(1.0, 0.0, 0.0);
            // Screen-space minimum pixel width clamping -> ZERO broken dotted capillary lines at any distance!
            float minWorldW = dist * 0.0026;
            float finalW = max(rawW, minWorldW);
            worldPos.xyz += right * (aSide * finalW);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
				fragmentShader: `
          uniform float uTime;
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          varying vec2 vUv;
          varying vec4 vStyle;
          void main() {
            float opacity = vStyle.y;
            float reveal  = vStyle.z;
            if (opacity < 0.01 || vUv.y > reveal) discard;
            float pulseWave = 0.88 + 0.12 * sin(vUv.y * 34.0 - uTime * 42.0);
            float wobble = sin(vUv.y * 26.0 + uTime * 28.0) * 0.04;
            float d = abs((vUv.x + wobble) * 2.0 - 1.0);
            float core   = exp(-d * d * 64.0);
            float sheath = exp(-d * d * 10.5) * pulseWave;
            float aura   = exp(-d * d * 2.1);
            float endFade = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
            float headBoost = smoothstep(reveal - 0.14, reveal, vUv.y) * step(reveal, 0.98) * 0.45;
            vec3 midTint  = mix(uPrimary, uSecondary, vStyle.x);
            vec3 auraTint = mix(mix(uPrimary, uSecondary, 0.62), uSecondary, vStyle.x * 0.72);
            vec3 col = auraTint * aura * 0.44 + midTint * sheath * 1.12 + vec3(0.99, 0.996, 1.0) * core * 1.72;
            col *= (vStyle.w + headBoost) * opacity * endFade;
            float alpha = clamp((aura * 0.38 + sheath * 0.86 + core) * opacity * endFade, 0.0, 1.0);
            gl_FragColor = vec4(col, alpha);
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.mesh = new three.Mesh(this.geo, this.mat);
			this.mesh.frustumCulled = false;
			this.segCursor = 0;
			this._tans = [];
		}
		reset() {
			this.segCursor = 0;
		}
		addRibbon(points, widths, baseWidth, colorMix, opacity, reveal, intensity, countOverride) {
			const n = countOverride !== void 0 ? countOverride : points.length;
			if (n < 2 || opacity < .01) return;
			const segs = n - 1;
			if (this.segCursor + segs > this.maxSegments) return;
			while (this._tans.length < n) this._tans.push(new three.Vector3());
			for (let i = 0; i < n; i++) {
				const tv = this._tans[i];
				if (i === 0) tv.subVectors(points[1], points[0]);
				else if (i === n - 1) tv.subVectors(points[n - 1], points[n - 2]);
				else tv.subVectors(points[i + 1], points[i - 1]);
				if (tv.lengthSq() < 1e-7) tv.set(0, -1, 0);
				else tv.normalize();
			}
			const pos = this.posArr, tan = this.tanArr, side = this.sideArr, uv = this.uvArr, st = this.styleArr;
			for (let i = 0; i < segs; i++) {
				const p0 = points[i], p1 = points[i + 1];
				const t0 = this._tans[i], t1 = this._tans[i + 1];
				const w0 = baseWidth * (widths ? widths[i] : 1);
				const w1 = baseWidth * (widths ? widths[i + 1] : 1);
				const v0 = i / segs, v1 = (i + 1) / segs;
				let vi = this.segCursor * 4;
				pos[vi * 3] = p0.x;
				pos[vi * 3 + 1] = p0.y;
				pos[vi * 3 + 2] = p0.z;
				tan[vi * 3] = t0.x * w0;
				tan[vi * 3 + 1] = t0.y * w0;
				tan[vi * 3 + 2] = t0.z * w0;
				side[vi] = -1;
				uv[vi * 2] = 0;
				uv[vi * 2 + 1] = v0;
				st[vi * 4] = colorMix;
				st[vi * 4 + 1] = opacity;
				st[vi * 4 + 2] = reveal;
				st[vi * 4 + 3] = intensity;
				vi++;
				pos[vi * 3] = p0.x;
				pos[vi * 3 + 1] = p0.y;
				pos[vi * 3 + 2] = p0.z;
				tan[vi * 3] = t0.x * w0;
				tan[vi * 3 + 1] = t0.y * w0;
				tan[vi * 3 + 2] = t0.z * w0;
				side[vi] = 1;
				uv[vi * 2] = 1;
				uv[vi * 2 + 1] = v0;
				st[vi * 4] = colorMix;
				st[vi * 4 + 1] = opacity;
				st[vi * 4 + 2] = reveal;
				st[vi * 4 + 3] = intensity;
				vi++;
				pos[vi * 3] = p1.x;
				pos[vi * 3 + 1] = p1.y;
				pos[vi * 3 + 2] = p1.z;
				tan[vi * 3] = t1.x * w1;
				tan[vi * 3 + 1] = t1.y * w1;
				tan[vi * 3 + 2] = t1.z * w1;
				side[vi] = -1;
				uv[vi * 2] = 0;
				uv[vi * 2 + 1] = v1;
				st[vi * 4] = colorMix;
				st[vi * 4 + 1] = opacity;
				st[vi * 4 + 2] = reveal;
				st[vi * 4 + 3] = intensity;
				vi++;
				pos[vi * 3] = p1.x;
				pos[vi * 3 + 1] = p1.y;
				pos[vi * 3 + 2] = p1.z;
				tan[vi * 3] = t1.x * w1;
				tan[vi * 3 + 1] = t1.y * w1;
				tan[vi * 3 + 2] = t1.z * w1;
				side[vi] = 1;
				uv[vi * 2] = 1;
				uv[vi * 2 + 1] = v1;
				st[vi * 4] = colorMix;
				st[vi * 4 + 1] = opacity;
				st[vi * 4 + 2] = reveal;
				st[vi * 4 + 3] = intensity;
				this.segCursor++;
			}
		}
		_uploadPartial(attr, count) {
			if (typeof attr.clearUpdateRanges === "function") {
				attr.clearUpdateRanges();
				attr.addUpdateRange(0, count);
			} else if (attr.updateRange) {
				attr.updateRange.offset = 0;
				attr.updateRange.count = count;
			}
			attr.needsUpdate = true;
		}
		commit() {
			const activeVerts = this.segCursor * 4;
			this.geo.setDrawRange(0, this.segCursor * 6);
			if (this.segCursor > 0) {
				this._uploadPartial(this.geo.attributes.position, activeVerts * 3);
				this._uploadPartial(this.geo.attributes.aTangent, activeVerts * 3);
				this._uploadPartial(this.geo.attributes.uv, activeVerts * 2);
				this._uploadPartial(this.geo.attributes.aStyle, activeVerts * 4);
			}
			this.mesh.visible = this.segCursor > 0;
		}
		dispose() {
			this.geo.dispose();
			this.mat.dispose();
		}
	};
	var ThunderstormVFX = class {
		constructor(config) {
			this.duration = 10;
			this.quality = config.quality;
			this.time = 0;
			this.seed = config && config.seed || 7741;
			this.activeBoltCount = 0;
			this.params = config;
			this.root = new three.Group();
			this.noiseTex = createNoiseTexture(128);
			this.cloudNormalTex = createCloudNormalTexture(128);
			this.strikeLights = [];
			for (let i = 0; i < 6; i++) this.strikeLights.push(new three.Vector4(0, 0, 0, 0));
			this.disposables = [this.noiseTex, this.cloudNormalTex];
			this.dummy = new three.Object3D();
			this.ribbonBatch = new BatchedElectricRibbons(4800, this.params.primaryColor, this.params.secondaryColor);
			this.ribbonBatch.mesh.renderOrder = 5;
			this.root.add(this.ribbonBatch.mesh);
			this._buildVolumetricClouds();
			this._buildCloudInternalGlow();
			this._buildIonVortexFunnel();
			this._buildGodRays();
			this._buildRainCurtain();
			this._buildGroundGlowDecals();
			this._buildPlasmaFlameWaves();
			this._buildShockwaveRings();
			this._buildBallisticDebris();
			this._buildGroundMist();
			this._buildSparksAndIons();
			this.reseed(this.seed);
			this.applyParams();
			this.setTime(0);
		}
		_buildVolumetricClouds() {
			const geo = new three.CircleGeometry(.58, 6);
			const count = 76;
			this.puffCount = count;
			this.puffMeta = [];
			const seeds = /* @__PURE__ */ new Float32Array(304);
			const rng = createRNG(515);
			for (let i = 0; i < count; i++) {
				let angle, radius, yOffset, size, dissolveOrder, zone;
				if (i < 16) {
					zone = 0;
					angle = i / 16 * Math.PI * 2 + rng() * .35;
					radius = 1.5 + rng() * 4.4;
					yOffset = 0 + rng() * 1.1;
					size = 5 + rng() * 2;
					dissolveOrder = .78 + rng() * .21;
				} else if (i < 42) {
					zone = 1;
					angle = (i - 16) / 26 * Math.PI * 2 + rng() * .38;
					radius = 4.2 + rng() * 6.8;
					yOffset = 1 + rng() * 2.2;
					size = 5.6 + rng() * 2.4;
					dissolveOrder = .44 + rng() * .36;
				} else if (i < 64) {
					zone = 2;
					angle = (i - 42) / 22 * Math.PI * 2 + rng() * .48;
					radius = rng() * 9.6;
					const dome = Math.pow(Math.max(0, 1 - radius / 10.6), .8);
					yOffset = 2 + dome * 3.4 + rng() * 1.1;
					size = 6 + rng() * 2.8;
					dissolveOrder = .52 + dome * .44;
				} else {
					zone = 3;
					angle = (i - 64) / 12 * Math.PI * 2 + rng() * .28;
					radius = 8.8 + rng() * 4.6;
					yOffset = .6 + rng() * 1.8;
					size = 6.4 + rng() * 2.4;
					dissolveOrder = .04 + rng() * .34;
				}
				const startRadius = radius * 1.75 + 6.5 + rng() * 4;
				const startAngle = angle - (1.05 + rng() * .55);
				const swirlRate = (zone === 2 ? .14 : .26) * (.75 + rng() * .5) * (1 / (.7 + radius * .06));
				this.puffMeta.push({
					angle,
					radius,
					yOffset,
					size,
					dissolveOrder,
					zone,
					startRadius,
					startAngle,
					swirlRate,
					startYBias: (rng() - .3) * 2.8,
					aspect: 1.12 + rng() * .36,
					roll: (rng() - .5) * .85,
					bobPhase: rng() * 6.28,
					gatherDelay: clamp(radius / 20 * .24 + rng() * .14, 0, .38),
					xStretch: 1.06
				});
				seeds[i * 4] = rng() * 100;
				seeds[i * 4 + 1] = dissolveOrder;
				seeds[i * 4 + 2] = zone / 3;
				seeds[i * 4 + 3] = .68 + rng() * .64;
			}
			this.puffBaseSeeds = seeds;
			this.puffSortedSeeds = /* @__PURE__ */ new Float32Array(304);
			this.puffSeedAttr = new three.InstancedBufferAttribute(this.puffSortedSeeds, 4);
			geo.setAttribute("aPuff", this.puffSeedAttr);
			this.puffSortItems = Array.from({ length: count }, (_, idx) => ({
				idx,
				x: 0,
				y: 0,
				z: 0,
				sf: 1,
				distSq: 0
			}));
			this.puffMat = new three.ShaderMaterial({
				uniforms: {
					uTime: { value: 0 },
					uGather: { value: 0 },
					uCharge: { value: 0 },
					uStrikeEnergy: { value: 0 },
					uDissolve: { value: 0 },
					uErosionSharp: { value: 1 },
					uCloudHeight: { value: this.params.cloudHeight },
					uCloudColor: { value: new three.Color(this.params.cloudColor) },
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uSecondary: { value: new three.Color(this.params.secondaryColor) },
					uStrikeLights: { value: this.strikeLights },
					uCloudNormalTex: { value: this.cloudNormalTex },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          attribute vec4 aPuff;
          uniform float uTime;
          uniform float uGather;
          uniform float uCharge;
          uniform float uStrikeEnergy;
          uniform float uDissolve;
          uniform float uErosionSharp;
          uniform float uCloudHeight;
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          uniform vec4 uStrikeLights[6];

          varying vec2 vUv;
          varying vec2 vNoiseUv;
          varying vec4 vCloudCut;   // baseCut, feather, heightGrad, alphaMul
          varying vec3 vBellyGlow;  // precomputed per-vertex storm-eye glow
          varying vec3 vCleftGlow;  // precomputed per-vertex violet subsurface + 3-strike bounce!
          varying vec2 vZoneInfo;   // bellyWeight, crownWeight

          void main() {
            vUv = uv;
            vNoiseUv = uv * 1.25 + vec2(aPuff.x * 0.073 + uTime * 0.014, aPuff.x * 0.041 - uTime * 0.011);
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vec3 worldPos = wp.xyz;

            float baseCut = 0.14;
            if (uGather < 0.99) baseCut += (1.0 - smoothstep(0.0, 0.72, uGather)) * 0.48;
            if (uDissolve > 0.001) {
              float outerBias = (1.0 - aPuff.y) * 0.38;
              float bottomBias = smoothstep(18.0, 11.0, worldPos.y) * 0.16;
              baseCut += uDissolve * 0.96 + (outerBias + bottomBias) * smoothstep(0.0, 0.45, uDissolve);
            }
            float feather = (0.14 + 0.18 * uDissolve) / max(uErosionSharp, 0.45);
            float hBase = 17.2 + (uCloudHeight - 2.0) * 3.5;
            float hTop = hBase + 5.8 * (0.65 + 0.35 * uCloudHeight);
            float heightGrad = smoothstep(hBase, hTop, worldPos.y);
            float alphaMul = (1.0 - smoothstep(0.84, 1.0, uDissolve)) * (aPuff.z > 0.85 ? 0.82 : 1.0);
            vCloudCut = vec4(baseCut, feather, heightGrad, alphaMul);

            // Hoist all smooth volumetric subsurface & 3-strike lighting to vertex shader (saves ~55% cloud fragment ALU!)
            float radial = length(worldPos.xz * vec2(0.88, 0.88));
            float bellyY = smoothstep(hBase + 4.5, hBase, worldPos.y);
            float midCrownY = smoothstep(hBase + 0.8, hBase + 4.8, worldPos.y) * smoothstep(hTop + 2.0, hBase + 4.5, worldPos.y);
            float flicker = 0.70 + 0.30 * sin(uTime * 19.0 + aPuff.x * 2.7) * cos(uTime * 12.1 + aPuff.x);
            float sheetGather = smoothstep(0.28, 1.35, uTime) * (1.0 - smoothstep(1.35, 1.75, uTime)) * (0.38 + 0.32 * sin(uTime * 12.0 + aPuff.x));
            float residualDissolve = smoothstep(0.55, 0.0, uDissolve) * 0.28 * step(0.001, uDissolve);
            float internalPower = max(sheetGather, max(residualDissolve, max(uCharge * (0.65 + 0.35 * flicker) * 1.18,
                                      uStrikeEnergy * (0.80 + 0.20 * flicker) * 1.35) * (1.0 - uDissolve)));

            vBellyGlow = mix(uPrimary, vec3(0.90, 0.98, 1.0), 0.32) * exp(-radial * 0.12) * internalPower * 1.15;

            float violetPulse = 0.58 + 0.42 * sin(uTime * 13.0 + worldPos.x * 0.32 + aPuff.x);
            vec3 innerCol = mix(uPrimary, uSecondary, smoothstep(hBase + 0.8, hBase + 5.2, worldPos.y) * 0.82 + smoothstep(2.0, 9.0, radial) * 0.18);
            vec3 cleftAcc = innerCol * (midCrownY * 1.25 + bellyY * 0.42) * exp(-radial * 0.085) * internalPower * violetPulse * 1.40;

            float invDis = 1.0 - uDissolve;
            vec3 sCol = mix(uPrimary, uSecondary, smoothstep(hBase + 1.4, hBase + 6.5, worldPos.y) * 0.76);
            for (int i = 0; i < 3; i++) {
              vec4 sl = uStrikeLights[i];
              if (sl.w > 0.02) {
                vec3 dVec = vec3(sl.x, hBase + 0.8, sl.z) - worldPos;
                float att = sl.w / (1.0 + dot(dVec, dVec) * 0.09);
                cleftAcc += sCol * att * invDis;
              }
            }
            vCleftGlow = cleftAcc;
            vZoneInfo = vec2(bellyY, 0.45 + 0.55 * aPuff.w);

            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
				fragmentShader: `
          uniform float uDissolve;
          uniform vec3 uCloudColor;
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          uniform sampler2D uCloudNormalTex;
          uniform sampler2D uNoiseTex;

          varying vec2 vUv;
          varying vec2 vNoiseUv;
          varying vec4 vCloudCut;
          varying vec3 vBellyGlow;
          varying vec3 vCleftGlow;
          varying vec2 vZoneInfo;

          void main() {
            vec4 nTex = texture2D(uNoiseTex, vNoiseUv);
            vec2 warpedUv = vUv + (nTex.rg - 0.5) * 0.15 + (nTex.ba - 0.5) * 0.045;
            vec4 atlas = texture2D(uCloudNormalTex, clamp(warpedUv, 0.0, 1.0));
            if (atlas.a < 0.03) discard;

            float fbmErode = (1.0 - nTex.r) * 0.38 + (1.0 - nTex.b) * 0.24;
            float density = atlas.a - fbmErode * (1.0 - atlas.b * 0.65);
            float alpha = smoothstep(vCloudCut.x - vCloudCut.y, vCloudCut.x + vCloudCut.y, density);
            float finalAlpha = alpha * vCloudCut.w;
            if (finalAlpha < 0.03) discard;

            vec2 nXY = atlas.rg * 2.0 - 1.0;
            float nZ = sqrt(max(0.04, 1.0 - dot(nXY, nXY)));
            vec3 N = normalize(vec3(nXY * 1.15, nZ));
            float thickness = atlas.b;

            float topLit = clamp(dot(N, vec3(-0.241, 0.884, 0.402)) * 0.5 + 0.5, 0.0, 1.0);
            float rimTop = smoothstep(0.56, 0.92, topLit) * smoothstep(0.35, 0.85, thickness);
            float heightGrad = vCloudCut.z;
            float billowShade = clamp(topLit * 0.58 + heightGrad * 0.30 + (thickness - 0.45) * 0.34, 0.0, 1.0);

            vec3 deepCharcoal = uCloudColor * vec3(0.32, 0.38, 0.54);
            vec3 stormSlate   = uCloudColor * vec3(0.95, 1.08, 1.28);
            vec3 crownSilver  = mix(uCloudColor * 1.75, vec3(0.68, 0.78, 0.92), 0.54);

            vec3 col = mix(deepCharcoal, stormSlate, smoothstep(0.20, 0.62, billowShade));
            col = mix(col, crownSilver, smoothstep(0.60, 0.92, billowShade) * vZoneInfo.y);
            col += vec3(0.22, 0.30, 0.44) * rimTop * (0.30 + 0.70 * heightGrad) * (1.0 - uDissolve * 0.65);

            float bellyZone = vZoneInfo.x * smoothstep(0.35, -0.85, N.y);
            float underLit = clamp(dot(N, vec3(0.0, -0.924, 0.382)) * 0.5 + 0.5, 0.0, 1.0);
            col += vBellyGlow * (bellyZone * 0.80 + underLit * 0.45);

            float cleftMask = smoothstep(0.76, 0.18, thickness) * (0.45 + 0.55 * nTex.b);
            col += vCleftGlow * (0.29 + 0.80 * cleftMask);

            if (uDissolve > 0.01) {
              float edgeLine = smoothstep(0.02, 0.25, alpha) * (1.0 - smoothstep(0.25, 0.62, alpha));
              col += mix(uPrimary, uSecondary, 0.55) * edgeLine * (1.0 - uDissolve) * 0.65;
            }

            gl_FragColor = vec4(col, clamp(finalAlpha, 0.0, 1.0));
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide
			});
			this.puffInstanced = new three.InstancedMesh(geo, this.puffMat, count);
			this.puffInstanced.renderOrder = 2;
			this.puffInstanced.frustumCulled = false;
			this.root.add(this.puffInstanced);
			this.disposables.push(geo, this.puffMat);
		}
		_buildIonVortexFunnel() {
			const geo = new three.CylinderGeometry(3.4, .5, 15.2, 18, 8, true);
			geo.translate(0, -7.6, 0);
			this.funnelMat = new three.ShaderMaterial({
				uniforms: {
					uTime: { value: 0 },
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uSecondary: { value: new three.Color(this.params.secondaryColor) },
					uIntensity: { value: 0 },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          uniform float uTime;
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec3 p = position;
            float sway = (1.0 - uv.y) * 0.45;
            p.x += sin(uv.y * 5.0 - uTime * 6.0) * sway;
            p.z += cos(uv.y * 5.0 - uTime * 6.0) * sway;
            vec4 wp = modelMatrix * vec4(p, 1.0);
            vNormal = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
				fragmentShader: `
          uniform float uTime;
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          uniform float uIntensity;
          uniform sampler2D uNoiseTex;
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewDir;
          void main() {
            if (uIntensity < 0.01) discard;
            float edge = pow(abs(dot(normalize(vNormal), normalize(vViewDir))), 1.4);
            float vertFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
            vec2 spiralUv = vec2(vUv.x * 3.0 + vUv.y * 2.2 - uTime * 1.1, vUv.y * 1.6 + uTime * 0.85);
            vec4 n = texture2D(uNoiseTex, spiralUv);
            float bands = smoothstep(0.32, 0.82, n.r * 0.65 + n.b * 0.45);
            float alpha = edge * vertFade * bands * uIntensity * 0.55;
            if (alpha < 0.01) discard;
            vec3 col = mix(uSecondary, uPrimary, vUv.y * 0.6 + n.r * 0.4);
            col = mix(col, vec3(0.95, 0.99, 1.0), smoothstep(0.72, 0.96, bands) * 0.55);
            gl_FragColor = vec4(col * alpha * 1.6, alpha);
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.funnelMesh = new three.Mesh(geo, this.funnelMat);
			this.funnelMesh.position.set(0, 18.2, .4);
			this.funnelMesh.renderOrder = 3;
			this.funnelMesh.frustumCulled = false;
			this.root.add(this.funnelMesh);
			this.disposables.push(geo, this.funnelMat);
		}
		_buildBallisticDebris() {
			const geo = new three.OctahedronGeometry(.24, 0);
			geo.computeVertexNormals();
			const count = 88;
			this.debrisCount = count;
			this.debrisData = [];
			const rng = createRNG(2121);
			for (let i = 0; i < count; i++) this.debrisData.push({
				angle: rng() * Math.PI * 2,
				radius: 1.5 + rng() * 11.5,
				speed: .7 + rng() * 1.1,
				phase: rng(),
				vx: (rng() - .5) * 11,
				vy: 5.5 + rng() * 8.5,
				vz: (rng() - .5) * 9,
				rx: rng() * 6.28,
				ry: rng() * 6.28,
				scale: .22 + rng() * .52
			});
			this.debrisMat = new three.ShaderMaterial({
				uniforms: {
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uSparkColor: { value: new three.Color(this.params.sparkColor) }
				},
				vertexShader: `
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            vNormal = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
				fragmentShader: `
          uniform vec3 uPrimary;
          uniform vec3 uSparkColor;
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 vWorldPos;
          void main() {
            vec3 N = normalize(vNormal);
            vec3 V = normalize(vViewDir);
            float fres = pow(1.0 - max(dot(N, V), 0.0), 2.0);
            float toStorm = max(dot(N, normalize(vec3(0.0, 3.0, 0.0) - vWorldPos)), 0.0);
            vec3 col = vec3(0.14, 0.15, 0.20) + uPrimary * (fres * 1.15 + toStorm * 0.65) + uSparkColor * smoothstep(2.8, 0.3, vWorldPos.y) * 0.48;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
				side: three.FrontSide
			});
			this.debrisMesh = new three.InstancedMesh(geo, this.debrisMat, count);
			this.debrisMesh.frustumCulled = false;
			this.root.add(this.debrisMesh);
			this.disposables.push(geo, this.debrisMat);
		}
		_buildCloudInternalGlow() {
			const geo = new three.CircleGeometry(.58, 6);
			const count = 12;
			this.innerGlowData = [];
			const rng = createRNG(303);
			const tintAttr = new Float32Array(count);
			for (let i = 0; i < count; i++) {
				const isEye = i < 3;
				const isVioletCrown = i >= 6;
				const angle = i / count * Math.PI * 2 + rng() * .45;
				const rad = isEye ? rng() * 2 : isVioletCrown ? 3.2 + rng() * 6.8 : 3.6 + rng() * 6.4;
				const y = isEye ? 17.2 + rng() * .8 : isVioletCrown ? 19.6 + rng() * 2.8 : 17.8 + rng() * 1.8;
				const size = isEye ? 11.2 + rng() * 2.8 : 9.2 + rng() * 3.8;
				tintAttr[i] = isEye ? .12 : isVioletCrown ? .92 : .48;
				this.innerGlowData.push({
					angle,
					rad,
					y,
					size,
					isEye,
					isVioletCrown,
					phase: rng() * 6.28
				});
			}
			geo.setAttribute("aTint", new three.InstancedBufferAttribute(tintAttr, 1));
			this.innerGlowMat = new three.ShaderMaterial({
				precision: "mediump",
				uniforms: {
					uTime: { value: 0 },
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uSecondary: { value: new three.Color(this.params.secondaryColor) },
					uIntensity: { value: 0 },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          attribute float aTint;
          varying vec2 vUv;
          varying float vTint;
          void main(){ vUv=uv; vTint=aTint; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }
        `,
				fragmentShader: `
          uniform float uTime;
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          uniform float uIntensity;
          uniform sampler2D uNoiseTex;
          varying vec2 vUv;
          varying float vTint;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            if (r > 1.0) discard;
            float n = texture2D(uNoiseTex, vUv * 1.1 + vec2(uTime * 0.06, -uTime * 0.05)).r;
            float radial = pow(max(0.0, 1.0 - r), 1.85) * (0.42 + 0.58 * n);
            vec3 tint = mix(uPrimary, uSecondary, vTint);
            gl_FragColor = vec4(tint * radial * uIntensity * 0.38, radial * uIntensity * 0.30);
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.innerGlowInstanced = new three.InstancedMesh(geo, this.innerGlowMat, count);
			this.innerGlowInstanced.frustumCulled = false;
			this.root.add(this.innerGlowInstanced);
			this.disposables.push(geo, this.innerGlowMat);
		}
		_buildGodRays() {
			const geo = new three.CylinderGeometry(.42, 2.55, 18.8, 10, 1, true);
			geo.translate(0, -9.4, 0);
			this.godRayMat = new three.ShaderMaterial({
				precision: "mediump",
				uniforms: {
					uTime: { value: 0 },
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uOpacity: { value: 0 },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vNormal = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
				fragmentShader: `
          uniform float uTime;
          uniform vec3 uPrimary;
          uniform float uOpacity;
          uniform sampler2D uNoiseTex;
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewDir;
          void main() {
            if (uOpacity < 0.005) discard;
            float edge = pow(abs(dot(normalize(vNormal), normalize(vViewDir))), 2.5);
            float vertFade = smoothstep(0.0, 0.30, vUv.y) * smoothstep(1.0, 0.62, vUv.y);
            float cloudOcclude = texture2D(uNoiseTex, vec2(vUv.x * 3.0 + uTime * 0.04, vUv.y * 0.45 + uTime * 0.16)).r;
            float rainStreak = texture2D(uNoiseTex, vec2(vUv.x * 7.0, vUv.y * 0.65 + uTime * 0.32)).g;
            float shaft = smoothstep(0.24, 0.78, cloudOcclude * 0.6 + rainStreak * 0.4);
            float topFade = smoothstep(0.16, 0.52, 1.0 - abs(normalize(vViewDir).y));
            float alpha = edge * vertFade * topFade * (0.34 + 0.66 * shaft) * uOpacity * 0.50;
            vec3 col = mix(uPrimary, vec3(0.88, 0.97, 1.0), 0.45);
            gl_FragColor = vec4(col * alpha * 1.48, alpha);
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			const rayRng = createRNG(808);
			const configs = [];
			for (let i = 0; i < 8; i++) {
				const ang = i / 8 * Math.PI * 2 + (rayRng() - .5) * .28;
				const rad = 5.4 + i % 2 * 3.6 + rayRng() * 2.2;
				const tilt = .14 + rad / 12 * .14;
				configs.push({
					x: Math.cos(ang) * rad,
					y: 17.9 + rayRng() * .4,
					z: Math.sin(ang) * rad,
					rx: -Math.sin(ang) * tilt,
					rz: Math.cos(ang) * tilt,
					sx: .85 + rayRng() * .48,
					sy: 1.04 + rayRng() * .05
				});
			}
			this.godRayMesh = new three.InstancedMesh(geo, this.godRayMat, configs.length);
			this.godRayMesh.frustumCulled = false;
			for (let i = 0; i < configs.length; i++) {
				const c = configs[i];
				this.dummy.position.set(c.x, c.y, c.z);
				this.dummy.rotation.set(c.rx, 0, c.rz);
				this.dummy.scale.set(c.sx, c.sy, c.sx);
				this.dummy.updateMatrix();
				this.godRayMesh.setMatrixAt(i, this.dummy.matrix);
			}
			this.godRayMesh.instanceMatrix.needsUpdate = true;
			this.root.add(this.godRayMesh);
			this.disposables.push(geo, this.godRayMat);
		}
		_buildRainCurtain() {
			const geo = new three.PlaneGeometry(.018, 1.5);
			const count = this.quality === "mobile" ? 360 : 640;
			this.rainCount = count;
			const rainPos = new Float32Array(count * 3);
			const rainParam = new Float32Array(count * 3);
			const rng = createRNG(909);
			for (let i = 0; i < count; i++) {
				const angle = rng() * Math.PI * 2;
				const r = Math.sqrt(rng()) * 17;
				rainPos[i * 3] = Math.cos(angle) * r;
				rainPos[i * 3 + 1] = Math.sin(angle) * r;
				rainPos[i * 3 + 2] = rng();
				rainParam[i * 3] = 17.5 + rng() * 9.5;
				rainParam[i * 3 + 1] = .6 + rng() * .95;
				rainParam[i * 3 + 2] = 0;
			}
			geo.setAttribute("aRainPos", new three.InstancedBufferAttribute(rainPos, 3));
			geo.setAttribute("aRainParam", new three.InstancedBufferAttribute(rainParam, 3));
			this.rainMat = new three.ShaderMaterial({
				precision: "mediump",
				uniforms: {
					uTime: { value: 0 },
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uOpacity: { value: 0 },
					uStormLight: { value: 0 }
				},
				vertexShader: `
          attribute vec3 aRainPos;
          attribute vec3 aRainParam;
          uniform float uTime;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          void main(){
            vUv = uv;
            float fall = fract(aRainPos.z + uTime * aRainParam.x * 0.12);
            vec3 center = vec3(aRainPos.x, 18.0 * (1.0 - fall), aRainPos.y);
            // Cylindrical Y-axis camera billboarding directly on GPU, strictly vertical along world -Y fall direction
            vec3 toCam = vec3(cameraPosition.x - center.x, 0.0, cameraPosition.z - center.z);
            float len = max(length(toCam), 0.001);
            vec3 fwd = toCam / len;
            vec3 right = vec3(fwd.z, 0.0, -fwd.x);
            vec4 wp = modelMatrix * vec4(center + right * position.x + vec3(0.0, position.y * aRainParam.y, 0.0), 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
				fragmentShader: `
          uniform vec3 uPrimary;
          uniform float uOpacity;
          uniform float uStormLight;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          void main() {
            if (uOpacity < 0.01) discard;
            float r = length(vWorldPos.xz * vec2(0.78, 1.0));
            float litFalloff = exp(-r * 0.12) * (0.44 + 0.82 * uStormLight) + 0.06;
            float streakFade = smoothstep(0.0, 0.38, vUv.y) * smoothstep(1.0, 0.52, vUv.y);
            float alpha = streakFade * litFalloff * uOpacity * 0.28;
            if (alpha < 0.008) discard;
            vec3 col = mix(vec3(0.74, 0.88, 1.0), uPrimary, 0.36);
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.48));
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.rainMesh = new three.InstancedMesh(geo, this.rainMat, count);
			this.rainMesh.frustumCulled = false;
			this.root.add(this.rainMesh);
			this.disposables.push(geo, this.rainMat);
		}
		_buildGroundGlowDecals() {
			const geo = new three.PlaneGeometry(1, 1);
			geo.rotateX(-Math.PI / 2);
			this.decalMax = 16;
			this.decalProgAttr = new three.InstancedBufferAttribute(new Float32Array(this.decalMax), 1);
			geo.setAttribute("aProg", this.decalProgAttr);
			this.decalMat = new three.ShaderMaterial({
				uniforms: {
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uSecondary: { value: new three.Color(this.params.secondaryColor) },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          attribute float aProg;
          varying vec2 vUv;
          varying float vProg;
          void main() {
            vUv = uv; vProg = aProg;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }
        `,
				fragmentShader: `
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          uniform sampler2D uNoiseTex;
          varying vec2 vUv;
          varying float vProg;
          void main() {
            float life = sin(clamp(vProg, 0.0, 1.0) * 3.14159);
            if (life < 0.01) discard;
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            if (r > 1.0) discard;
            vec4 n1 = texture2D(uNoiseTex, vUv * 2.4);
            vec4 n2 = texture2D(uNoiseTex, vUv * 5.2 + vec2(0.31, 0.17));
            // Branching scorched-earth fissure veins (ZERO radial star-gear artifact!)
            float vein = 1.0 - abs(n1.r * 2.0 - 1.0);
            float fissure = pow(clamp(vein, 0.0, 1.0), 4.5) * (0.5 + 0.5 * n2.b);
            float radialMask = smoothstep(1.0, 0.12, r + (n1.g - 0.5) * 0.32);
            float flashPhase = 1.0 - smoothstep(0.06, 0.34, vProg);
            float coolPhase  = smoothstep(0.18, 0.96, vProg);
            // Warm/Cool Contrast: Cyan-white impact flash -> Incandescent gold -> Molten ember orange-red!
            vec3 electricCol = mix(uPrimary, vec3(0.95, 0.99, 1.0), exp(-r * r * 12.0));
            vec3 moltenCol   = mix(vec3(1.0, 0.72, 0.22), vec3(1.0, 0.24, 0.05), coolPhase) * 1.35;
            vec3 col = mix(moltenCol * (0.65 + 1.85 * fissure), electricCol * (0.85 + 0.9 * fissure), flashPhase);
            float core = exp(-r * r * 14.0) * (0.45 + 0.75 * flashPhase);
            float alpha = clamp((radialMask * (0.28 + 0.92 * fissure) + core) * life * 0.78, 0.0, 0.92);
            gl_FragColor = vec4(col * (radialMask * 0.88 + core) * life * 1.05, alpha);
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.decalInstanced = new three.InstancedMesh(geo, this.decalMat, this.decalMax);
			this.decalInstanced.frustumCulled = false;
			this.root.add(this.decalInstanced);
			this.disposables.push(geo, this.decalMat);
		}
		_buildPlasmaFlameWaves() {
			const geo = new three.PlaneGeometry(1, 1, 2, 5);
			geo.translate(0, .5, 0);
			const pos = geo.attributes.position;
			for (let i = 0; i < pos.count; i++) {
				const x = pos.getX(i), y = pos.getY(i);
				const taper = (1 - Math.pow(y, 1.35) * .78) * (.55 + .45 * Math.sin(y * Math.PI));
				const curlZ = Math.pow(y, 1.45) * .85;
				const twistX = Math.sin(y * 4.2) * .14;
				pos.setXYZ(i, x * taper + twistX, Math.pow(y, .86), curlZ);
			}
			geo.computeVertexNormals();
			this.flameMax = 96;
			this.flameAttr = new three.InstancedBufferAttribute(new Float32Array(this.flameMax * 2), 2);
			geo.setAttribute("aFlame", this.flameAttr);
			this.flameMat = new three.ShaderMaterial({
				uniforms: {
					uTime: { value: 0 },
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uSecondary: { value: new three.Color(this.params.secondaryColor) },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          attribute vec2 aFlame;
          varying vec2 vUv;
          varying vec2 vFlame;
          void main() {
            vUv = uv; vFlame = aFlame;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }
        `,
				fragmentShader: `
          uniform float uTime;
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          uniform sampler2D uNoiseTex;
          varying vec2 vUv;
          varying vec2 vFlame;
          void main() {
            float prog = vFlame.x;
            float seed = vFlame.y;
            float life = sin(clamp(prog, 0.0, 1.0) * 3.14159);
            if (life < 0.01) discard;
            float xEdge = 1.0 - abs(vUv.x * 2.0 - 1.0);
            float shape = smoothstep(0.0, 0.32, xEdge) * smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.14, vUv.y);
            vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 1.25 + seed, vUv.y * 1.45 - prog * 1.7 - uTime * 0.42));
            float wisp = smoothstep(0.18 + vUv.y * 0.44, 0.80, n.b * 0.55 + n.r * 0.52);
            float intensity = shape * wisp * life;
            if (intensity < 0.015) discard;
            vec3 col = mix(uSecondary, uPrimary, smoothstep(0.08, 0.60, wisp));
            col = mix(col, vec3(0.95, 0.99, 1.0), smoothstep(0.60, 0.94, wisp) * (1.0 - vUv.y * 0.65));
            gl_FragColor = vec4(col * intensity * 1.12, clamp(intensity * 0.72, 0.0, 0.84));
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.flameInstanced = new three.InstancedMesh(geo, this.flameMat, this.flameMax);
			this.flameInstanced.frustumCulled = false;
			this.root.add(this.flameInstanced);
			this.disposables.push(geo, this.flameMat);
		}
		_buildShockwaveRings() {
			const geo = new three.SphereGeometry(.5, 16, 6, 0, Math.PI * 2, 0, Math.PI * .46);
			this.ringMax = 12;
			this.ringProgAttr = new three.InstancedBufferAttribute(new Float32Array(this.ringMax), 1);
			geo.setAttribute("aProg", this.ringProgAttr);
			this.ringMat = new three.ShaderMaterial({
				uniforms: {
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          attribute float aProg;
          varying vec2 vUv;
          varying float vProg;
          void main() {
            vUv = uv; vProg = aProg;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }
        `,
				fragmentShader: `
          uniform vec3 uPrimary;
          uniform sampler2D uNoiseTex;
          varying vec2 vUv;
          varying float vProg;
          void main() {
            if (vProg <= 0.001 || vProg >= 0.999) discard;
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            if (r > 1.0) discard;
            float ang = atan(p.y, p.x) / 6.28318 + 0.5;
            vec4 n = texture2D(uNoiseTex, vec2(ang * 5.0, r * 1.8 - vProg));
            float ringPos = 0.16 + vProg * 0.76;
            float dist = abs(r - ringPos + (n.b - 0.5) * 0.22);
            float gap = smoothstep(0.32, 0.68, n.r);
            float ring = smoothstep(0.07, 0.01, dist) * gap;
            float fade = (1.0 - vProg) * (1.0 - vProg);
            float alpha = ring * fade * 0.65;
            if (alpha < 0.01) discard;
            vec3 col = mix(uPrimary, vec3(0.96, 0.99, 1.0), ring * 0.48);
            gl_FragColor = vec4(col * alpha * 0.88, alpha);
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.ringInstanced = new three.InstancedMesh(geo, this.ringMat, this.ringMax);
			this.ringInstanced.frustumCulled = false;
			this.root.add(this.ringInstanced);
			this.disposables.push(geo, this.ringMat);
		}
		_buildGroundMist() {
			const geo = new three.PlaneGeometry(14.5, 5);
			const count = 18;
			this.mistData = [];
			const rng = createRNG(1313);
			for (let i = 0; i < count; i++) {
				const a = i / count * Math.PI * 2 + rng() * .3;
				const r = 10.5 + rng() * 9;
				this.mistData.push({
					angle: a,
					radius: r,
					y: 1 + rng() * 1.1
				});
			}
			this.mistMat = new three.ShaderMaterial({
				precision: "mediump",
				uniforms: {
					uTime: { value: 0 },
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uOpacity: { value: 0 },
					uNoiseTex: { value: this.noiseTex }
				},
				vertexShader: `
          varying vec2 vUv;
          varying vec3 vViewDir;
          void main(){
            vUv = uv;
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
				fragmentShader: `
          uniform float uTime;
          uniform vec3 uPrimary;
          uniform float uOpacity;
          uniform sampler2D uNoiseTex;
          varying vec2 vUv;
          varying vec3 vViewDir;
          void main() {
            if (uOpacity < 0.01) discard;
            float topFade = smoothstep(0.24, 0.62, 1.0 - abs(normalize(vViewDir).y));
            vec2 p = vUv * 2.0 - 1.0;
            float mask = smoothstep(1.0, 0.16, length(p * vec2(1.0, 1.25)));
            float n = texture2D(uNoiseTex, vUv * vec2(1.6, 1.0) + vec2(uTime * 0.055, -uTime * 0.02)).r;
            float alpha = mask * topFade * smoothstep(0.28, 0.78, n) * uOpacity * 0.26;
            vec3 col = mix(vec3(0.24, 0.32, 0.46), uPrimary, 0.26);
            gl_FragColor = vec4(col, alpha);
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.DoubleSide
			});
			this.mistInstanced = new three.InstancedMesh(geo, this.mistMat, count);
			this.mistInstanced.frustumCulled = false;
			this.root.add(this.mistInstanced);
			this.disposables.push(geo, this.mistMat);
		}
		_buildSparksAndIons() {
			const geo = new three.PlaneGeometry(.13, .56);
			const count = 280;
			this.sparkCount = count;
			this.sparkData = [];
			const rng = createRNG(1414);
			const colorType = new Float32Array(count);
			for (let i = 0; i < count; i++) {
				const isWarm = i >= 72;
				colorType[i] = isWarm ? 1 : 0;
				this.sparkData.push({
					isWarm,
					angle: rng() * Math.PI * 2,
					radius: isWarm ? 2.2 + rng() * 16.5 : 1.2 + rng() * 8.5,
					speed: isWarm ? 4.8 + rng() * 7.2 : 3.6 + rng() * 4.5,
					phase: rng(),
					vx: (rng() - .5) * 12,
					vy: 4.5 + rng() * 8.2,
					vz: (rng() - .5) * 12,
					scale: rng() < .2 ? 1.05 + rng() * .85 : .42 + rng() * .52
				});
			}
			geo.setAttribute("aColorType", new three.InstancedBufferAttribute(colorType, 1));
			this.sparkMat = new three.ShaderMaterial({
				precision: "mediump",
				uniforms: {
					uPrimary: { value: new three.Color(this.params.primaryColor) },
					uSparkColor: { value: new three.Color(this.params.sparkColor) },
					uOpacity: { value: 1 }
				},
				vertexShader: `
          attribute float aColorType;
          varying vec2 vUv;
          varying float vType;
          void main() {
            vUv = uv; vType = aColorType;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }
        `,
				fragmentShader: `
          uniform vec3 uPrimary;
          uniform vec3 uSparkColor;
          uniform float uOpacity;
          varying vec2 vUv;
          varying float vType;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float d = length(vec2(p.x * 1.30, p.y));
            if (d > 1.0) discard;
            float halo = exp(-d * d * 3.4);
            float hot = exp(-d * d * 15.0);
            vec3 baseCol = mix(uPrimary, uSparkColor, vType);
            vec3 col = baseCol * halo * 1.75 + vec3(1.0, 0.96, 0.80) * hot * 1.45;
            gl_FragColor = vec4(col * uOpacity, clamp(halo * uOpacity, 0.0, 1.0));
          }
        `,
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.sparkMesh = new three.InstancedMesh(geo, this.sparkMat, count);
			this.sparkMesh.frustumCulled = false;
			this.root.add(this.sparkMesh);
			this.disposables.push(geo, this.sparkMat);
		}
		reseed(newSeed) {
			this.seed = newSeed >>> 0;
			const rng = createRNG(this.seed);
			this.strikeEvents = [];
			const totalEvents = 138;
			const tailStartIdx = 126;
			for (let i = 0; i < totalEvents; i++) {
				let startTime, isTail = false, tailFrac = 0;
				if (i < 5) startTime = THUNDERSTORM.firstStrike + i * .04;
				else if (i < tailStartIdx) startTime = clamp(3.1 + (i - 5) / 121 * 4.35 + (rng() - .5) * .2, 3.05, 7.48);
				else {
					isTail = true;
					tailFrac = (i - tailStartIdx) / 11;
					startTime = 7.52 + Math.pow(tailFrac, 1.48) * 1.62 + (rng() - .5) * .06;
				}
				const roll = rng();
				let archetype, width, duration, jitter, colorMix, hasDecal, hasRing, hasFlames, gx, gz, cx, cz, depth;
				if (!isTail && (i % 7 === 0 || roll < .16)) {
					archetype = "hero";
					width = .66 + rng() * .2;
					duration = .44 + rng() * .22;
					jitter = 2.05 + rng() * .5;
					colorMix = rng() * .12;
					hasDecal = true;
					hasRing = true;
					hasFlames = true;
					depth = 6;
					gx = (rng() - .5) * 4.2;
					gz = (rng() - .5) * 4;
					cx = gx * .45 + (rng() - .5) * 1.6;
					cz = gz * .45 + (rng() - .5) * 1.6;
				} else if (roll < .56) {
					archetype = "medium";
					width = .22 + rng() * .13;
					duration = .34 + rng() * .18;
					jitter = 1.95 + rng() * .6;
					colorMix = .36 + rng() * .58;
					hasDecal = true;
					hasRing = rng() < .4;
					hasFlames = true;
					depth = 5;
					const sAng = rng() * Math.PI * 2;
					const sRad = 4.6 + rng() * 8.4;
					gx = Math.cos(sAng) * sRad;
					gz = Math.sin(sAng) * sRad;
					cx = gx * (.48 + rng() * .2) + (rng() - .5) * 1.8;
					cz = gz * (.48 + rng() * .2) + (rng() - .5) * 1.8;
				} else if (roll < .8) {
					archetype = "thin";
					width = .08 + rng() * .06;
					duration = .19 + rng() * .14;
					jitter = 2 + rng() * .7;
					colorMix = .25 + rng() * .72;
					hasDecal = false;
					hasRing = false;
					hasFlames = false;
					depth = 4;
					const sAng = rng() * Math.PI * 2;
					const sRad = Math.sqrt(rng()) * 13.2;
					gx = Math.cos(sAng) * sRad;
					gz = Math.sin(sAng) * sRad;
					cx = gx * .54 + (rng() - .5) * 2;
					cz = gz * .54 + (rng() - .5) * 2;
				} else {
					archetype = "side";
					width = .19 + rng() * .11;
					duration = .3 + rng() * .18;
					jitter = 1.8 + rng() * .55;
					colorMix = .45 + rng() * .52;
					hasDecal = true;
					hasRing = false;
					hasFlames = true;
					depth = 4;
					const sAng = rng() * Math.PI * 2;
					const sRad = 9.5 + rng() * 5.2;
					gx = Math.cos(sAng) * sRad;
					gz = Math.sin(sAng) * sRad;
					cx = Math.cos(sAng) * (6.2 + rng() * 3.4);
					cz = Math.sin(sAng) * (6.2 + rng() * 3.4);
				}
				if (isTail) {
					const tailScale = 1 - tailFrac * .52;
					width *= tailScale;
					duration *= .85 + .35 * (1 - tailFrac);
					if (tailFrac > .55) {
						hasRing = false;
						hasFlames = rng() < .35;
					}
				}
				const gy = .05;
				const cy = 18.4 + rng() * 2;
				const bAng = Math.atan2(gz, gx);
				const bMag = .8 + rng() * 1.9;
				const curveBias = new three.Vector3(Math.cos(bAng) * bMag, 0, Math.sin(bAng) * bMag);
				const startPt = new three.Vector3(cx, cy, cz);
				const endPt = new three.Vector3(gx, gy, gz);
				const pts = generateOrganicBoltPath(startPt, endPt, depth, jitter, rng, curveBias);
				const widths = pts.map((_, idx) => {
					const t = idx / (pts.length - 1);
					return (1.24 - t * .42) * (.85 + .28 * Math.sin(t * 17 + i));
				});
				const forkCount = archetype === "hero" ? 3 : archetype === "medium" ? rng() < .85 ? 2 : 1 : rng() < .38 ? 1 : 0;
				const forks = [];
				for (let f = 0; f < forkCount; f++) {
					const origin = pts[Math.floor(pts.length * (.2 + rng() * .5))].clone();
					const fAng = Math.atan2(gz, gx) + (rng() - .5) * 2.6;
					const fLen = 3.2 + rng() * 4.8;
					const fx = origin.x + Math.cos(fAng) * fLen;
					const fz = origin.z + Math.sin(fAng) * fLen;
					const fPts = generateOrganicBoltPath(origin, new three.Vector3(fx, Math.max(.4, origin.y - (2.6 + rng() * 4.2)), fz), 3, jitter * .5, rng, null);
					const fWidths = fPts.map((_, idx) => 1 - idx / (fPts.length - 1) * .8);
					forks.push({
						pts: fPts,
						widths: fWidths
					});
				}
				const groundArcs = [];
				const splashArcs = [];
				if (archetype === "hero" || archetype === "medium" || archetype === "side") {
					const gCount = archetype === "hero" ? 5 : 2;
					for (let g = 0; g < gCount; g++) {
						const isFore = archetype === "hero";
						const ga = g / gCount * Math.PI * 2 + (rng() - .5) * .52;
						const gLen = (isFore ? 8.8 : 4.6) + rng() * 4.2;
						const gEx = gx + Math.cos(ga) * gLen;
						const gEz = gz + Math.sin(ga) * gLen;
						const gPts = generateOrganicBoltPath(new three.Vector3(gx, .19, gz), new three.Vector3(gEx, .14, gEz), 4, 1.15, rng, null);
						for (const p of gPts) p.y = .18 + Math.abs(Math.sin(p.x * .65 + p.z * .55)) * .18;
						const gWidths = gPts.map((_, idx) => 1 - idx / (gPts.length - 1) * .78);
						groundArcs.push({
							pts: gPts,
							widths: gWidths,
							isMain: isFore
						});
					}
					const sCount = archetype === "hero" ? 6 : 3;
					for (let s = 0; s < sCount; s++) {
						const sa = s / sCount * Math.PI * 2 + rng() * .55;
						const sRad = (archetype === "hero" ? 3.5 : 2) + rng() * 1.9;
						const sH = (archetype === "hero" ? 3.5 : 1.9) + rng() * 1.6;
						const sPts = generateOrganicBoltPath(new three.Vector3(gx, .13, gz), new three.Vector3(gx + Math.cos(sa) * sRad, gy + sH, gz + Math.sin(sa) * sRad), 3, .58, rng, null);
						const sWidths = sPts.map((_, idx) => 1 - idx / (sPts.length - 1) * .84);
						splashArcs.push({
							pts: sPts,
							widths: sWidths
						});
					}
				}
				const flamePetals = [];
				if (hasFlames) {
					const pCount = archetype === "hero" ? 10 : 5;
					for (let fp = 0; fp < pCount; fp++) flamePetals.push({
						angle: fp / pCount * Math.PI * 2 + (rng() - .5) * .45,
						rad: (archetype === "hero" ? .9 : .55) + rng() * (archetype === "hero" ? 2.5 : 1.4),
						w: (archetype === "hero" ? 2.1 : 1.25) + rng() * 1,
						h: (archetype === "hero" ? 3.1 : 1.85) + rng() * 1.6,
						tilt: .16 + rng() * .34,
						seed: rng() * 10
					});
				}
				let helixPts = null, helixWidths = null;
				if (archetype === "hero") {
					helixPts = pts.map((pt, idx) => {
						const u = idx / (pts.length - 1);
						const env = Math.sin(u * Math.PI);
						const theta = u * Math.PI * 5 + i * 1.7;
						const rad = (.65 + .85 * env) * (1 - u * .25);
						return new three.Vector3(pt.x + Math.cos(theta) * rad, pt.y, pt.z + Math.sin(theta) * rad);
					});
					helixWidths = pts.map((_, idx) => .85 - idx / (pts.length - 1) * .45);
				}
				this.strikeEvents.push({
					id: i,
					startTime,
					duration,
					archetype,
					width,
					colorMix,
					hasDecal,
					hasRing,
					hasFlames,
					decalScale: archetype === "hero" ? 7.4 + rng() * 2.4 : 3.8 + rng() * 1.8,
					ringScale: archetype === "hero" ? 8.2 + rng() * 2.6 : 4.2 + rng() * 1.8,
					groundPos: endPt,
					pts,
					widths,
					helixPts,
					helixWidths,
					forks,
					groundArcs,
					splashArcs,
					flamePetals,
					densityRank: rng()
				});
			}
			this.strikeEvents.sort((a, b) => a.startTime - b.startTime);
			this.intraEvents = [];
			for (let i = 0; i < 126; i++) {
				const uI = i / 126;
				const st = (uI < .88 ? 1.48 + uI / .88 * 6.42 : 7.9 + Math.pow((uI - .88) / .12, 1.4) * 1.35) + (rng() - .5) * .1;
				const dur = .28 + rng() * .32;
				const ia1 = rng() * Math.PI * 2;
				const ia2 = ia1 + (rng() < .5 ? -1 : 1) * (.42 + rng() * .58);
				const ir1 = 5.4 + rng() * 6.4;
				const ir2 = 5.2 + rng() * 6.6;
				const x1 = Math.cos(ia1) * ir1;
				const z1 = Math.sin(ia1) * ir1;
				const x2 = Math.cos(ia2) * ir2;
				const z2 = Math.sin(ia2) * ir2;
				const y1 = 17.8 + rng() * 6.2;
				const y2 = 17.6 + rng() * 6.4;
				const pts = generateOrganicBoltPath(new three.Vector3(x1, y1, z1), new three.Vector3(x2, y2, z2), 4, 1.35, rng, null);
				const widths = pts.map((_, idx) => Math.sin(idx / (pts.length - 1) * Math.PI) * .96 + .24);
				let branch = null;
				if (rng() < .58) {
					const bOrig = pts[Math.floor(pts.length * (.3 + rng() * .4))].clone();
					const bPts = generateOrganicBoltPath(bOrig, bOrig.clone().add(new three.Vector3((rng() - .5) * 5.5, (rng() - .35) * 3.6, (rng() - .5) * 2.5)), 3, .85, rng, null);
					branch = {
						pts: bPts,
						widths: bPts.map((_, idx) => 1 - idx / (bPts.length - 1) * .82)
					};
				}
				this.intraEvents.push({
					id: i,
					startTime: st,
					duration: dur,
					width: .15 + rng() * .14,
					colorMix: rng() < .68 ? .56 + rng() * .42 : rng() * .24,
					pts,
					widths,
					branch
				});
			}
			this.skyEvents = [];
			for (let i = 0; i < 82; i++) {
				const uS = i / 82;
				const st = (uS < .88 ? 1.55 + uS / .88 * 6.3 : 7.85 + Math.pow((uS - .88) / .12, 1.4) * 1.3) + (rng() - .5) * .1;
				const dur = .32 + rng() * .3;
				const sAng = rng() * Math.PI * 2;
				const isTop = rng() < .42;
				let sx, sy, sz, ex, ey, ez;
				if (isTop) {
					const r0 = 2 + rng() * 5.2;
					const r1 = r0 + 5.8 + rng() * 7.5;
					sx = Math.cos(sAng) * r0;
					sy = 22 + rng() * 4;
					sz = Math.sin(sAng) * r0;
					ex = Math.cos(sAng + (rng() - .5) * .4) * r1;
					ey = sy + (2.6 + rng() * 4);
					ez = Math.sin(sAng + (rng() - .5) * .4) * r1;
				} else {
					const r0 = 6.8 + rng() * 4.6;
					const r1 = r0 + 6.5 + rng() * 7.8;
					sx = Math.cos(sAng) * r0;
					sy = 18 + rng() * 4.6;
					sz = Math.sin(sAng) * r0;
					ex = Math.cos(sAng + (rng() - .5) * .35) * r1;
					ey = sy + (1.4 + rng() * 4.2);
					ez = Math.sin(sAng + (rng() - .5) * .35) * r1;
				}
				const pts = generateOrganicBoltPath(new three.Vector3(sx, sy, sz), new three.Vector3(ex, ey, ez), 4, 1.55, rng, null);
				const widths = pts.map((_, idx) => 1 - idx / (pts.length - 1) * .76);
				const bOrig = pts[Math.floor(pts.length * (.28 + rng() * .36))].clone();
				const bPts = generateOrganicBoltPath(bOrig, bOrig.clone().add(new three.Vector3(Math.cos(sAng) * (2.5 + rng() * 4), (rng() - .3) * 3.6, Math.sin(sAng) * (2.5 + rng() * 4))), 3, .9, rng, null);
				const bWidths = bPts.map((_, idx) => 1 - idx / (bPts.length - 1) * .82);
				this.skyEvents.push({
					id: i,
					startTime: st,
					duration: dur,
					width: .19 + rng() * .14,
					colorMix: rng() < .58 ? .52 + rng() * .44 : rng() * .24,
					pts,
					widths,
					branch: {
						pts: bPts,
						widths: bWidths
					}
				});
			}
		}
		applyParams() {
			const p = this.params;
			const c1 = new three.Color(p.primaryColor);
			const c2 = new three.Color(p.secondaryColor);
			const cc = new three.Color(p.cloudColor);
			const cs = new three.Color(p.sparkColor);
			this.root.scale.setScalar(p.scale);
			this.puffMat.uniforms.uCloudColor.value.copy(cc);
			this.puffMat.uniforms.uPrimary.value.copy(c1);
			this.puffMat.uniforms.uSecondary.value.copy(c2);
			this.puffMat.uniforms.uErosionSharp.value = p.erosionSharpness;
			this.puffMat.uniforms.uCloudHeight.value = p.cloudHeight;
			this.funnelMat.uniforms.uPrimary.value.copy(c1);
			this.funnelMat.uniforms.uSecondary.value.copy(c2);
			if (this.debrisMat && this.debrisMat.uniforms) {
				this.debrisMat.uniforms.uPrimary.value.copy(c1);
				this.debrisMat.uniforms.uSparkColor.value.copy(cs);
			}
			this.innerGlowMat.uniforms.uPrimary.value.copy(c1);
			this.innerGlowMat.uniforms.uSecondary.value.copy(c2);
			this.godRayMat.uniforms.uPrimary.value.copy(c1);
			this.rainMat.uniforms.uPrimary.value.copy(c1);
			this.decalMat.uniforms.uPrimary.value.copy(c1);
			this.decalMat.uniforms.uSecondary.value.copy(c2);
			this.flameMat.uniforms.uPrimary.value.copy(c1);
			this.flameMat.uniforms.uSecondary.value.copy(c2);
			this.ringMat.uniforms.uPrimary.value.copy(c1);
			this.mistMat.uniforms.uPrimary.value.copy(c1);
			this.sparkMat.uniforms.uPrimary.value.copy(c1);
			this.sparkMat.uniforms.uSparkColor.value.copy(cs);
			this.ribbonBatch.mat.uniforms.uPrimary.value.copy(c1);
			this.ribbonBatch.mat.uniforms.uSecondary.value.copy(c2);
		}
		setTime(t, camera) {
			this.time = clamp(t, 0, this.duration);
			const time = this.time;
			const p = this.params;
			const gatherProg = smoothstep(0, 1.5, time);
			const chargeProg = smoothstep(1.38, 1.72, time) * (1 - smoothstep(2.9, 3.25, time));
			const chargeBuild = clamp((time - 1.5) / 1.5, 0, 1);
			const strikePhase = smoothstep(2.92, 3.1, time) * (1 - smoothstep(7.45, 9.35, time));
			const dissolveProg = smoothstep(8, 10, time);
			for (let i = 0; i < 6; i++) this.strikeLights[i].set(0, 0, 0, 0);
			this.ribbonBatch.reset();
			const swirlMult = p.swirlSpeed;
			const cloudVis = dissolveProg < .995;
			this.ribbonBatch.mat.uniforms.uTime.value = time;
			const hMult = p.cloudHeight;
			this.puffMat.uniforms.uTime.value = time;
			this.puffMat.uniforms.uGather.value = gatherProg;
			this.puffMat.uniforms.uCharge.value = chargeProg * (.55 + .45 * chargeBuild);
			this.puffMat.uniforms.uStrikeEnergy.value = strikePhase;
			this.puffMat.uniforms.uDissolve.value = dissolveProg;
			this.puffMat.uniforms.uCloudHeight.value = hMult;
			this.puffInstanced.visible = cloudVis;
			const softplus = (x) => x > 20 ? x : Math.log(1 + Math.exp(x));
			const swirlPhase = (time + .32 * ((softplus((time - 1.5) * 1.6) - softplus((time - 8) * 1.6)) / 1.6 - (softplus(-1.5 * 1.6) - softplus(-12.8)) / 1.6)) * swirlMult;
			const dissolveSmooth = dissolveProg * dissolveProg * (3 - 2 * dissolveProg);
			if (cloudVis && camera) {
				const camX = camera.position.x, camY = camera.position.y, camZ = camera.position.z;
				for (let i = 0; i < this.puffCount; i++) {
					const m = this.puffMeta[i];
					const rawG = clamp((time - m.gatherDelay) / Math.max(.4, 1.75 - m.gatherDelay), 0, 1);
					const eg = 1 - Math.pow(1 - rawG, 2.2);
					const r = m.startRadius + (m.radius - m.startRadius) * eg + dissolveSmooth * 3.8;
					const a = m.startAngle + (m.angle - m.startAngle) * eg + swirlPhase * m.swirlRate;
					const targetY = 17.6 + (hMult - 2) * 3.5 + m.yOffset * (.85 + .25 * hMult);
					const startY = targetY + m.startYBias;
					const px = Math.cos(a) * r * m.xStretch;
					const py = startY + (targetY - startY) * eg + Math.sin(time * .65 + m.bobPhase) * .28 + dissolveSmooth * 2.4;
					const pz = Math.sin(a) * r;
					const sf = (.28 + .72 * eg) * (1 + dissolveSmooth * .28);
					const dx = px - camX, dy = py - camY, dz = pz - camZ;
					const item = this.puffSortItems[i];
					item.idx = i;
					item.x = px;
					item.y = py;
					item.z = pz;
					item.sf = sf;
					item.distSq = dx * dx + dy * dy + dz * dz;
				}
				const arr = this.puffSortItems;
				for (let i = 1; i < arr.length; i++) {
					const cur = arr[i];
					const curD = cur.distSq;
					let j = i - 1;
					while (j >= 0 && arr[j].distSq < curD) {
						arr[j + 1] = arr[j];
						j--;
					}
					arr[j + 1] = cur;
				}
				const bs = this.puffBaseSeeds, ss = this.puffSortedSeeds;
				for (let sIdx = 0; sIdx < this.puffCount; sIdx++) {
					const item = this.puffSortItems[sIdx];
					const orig = item.idx;
					const m = this.puffMeta[orig];
					this.dummy.position.set(item.x, item.y, item.z);
					this.dummy.quaternion.copy(camera.quaternion);
					this.dummy.rotateZ(m.roll + time * .06 * (orig % 2 === 0 ? 1 : -1));
					this.dummy.scale.set(m.size * m.aspect * item.sf, m.size * item.sf, 1);
					this.dummy.updateMatrix();
					this.puffInstanced.setMatrixAt(sIdx, this.dummy.matrix);
					const o4 = orig * 4, d4 = sIdx * 4;
					ss[d4] = bs[o4];
					ss[d4 + 1] = bs[o4 + 1];
					ss[d4 + 2] = bs[o4 + 2];
					ss[d4 + 3] = bs[o4 + 3];
				}
				this.puffInstanced.instanceMatrix.needsUpdate = true;
				this.puffSeedAttr.needsUpdate = true;
			}
			const innerPower = smoothstep(.42, 1.42, time) * (1 - smoothstep(1.42, 1.72, time)) * .46 + smoothstep(9.3, 8, time) * step(8, time) * .24 + (chargeProg * (.62 + .76 * chargeBuild) + strikePhase * 1.15) * (1 - dissolveProg);
			this.innerGlowMat.uniforms.uTime.value = time;
			this.innerGlowMat.uniforms.uIntensity.value = innerPower;
			this.innerGlowInstanced.visible = innerPower > .01;
			if (this.innerGlowInstanced.visible && camera) {
				for (let i = 0; i < this.innerGlowData.length; i++) {
					const g = this.innerGlowData[i];
					const a = g.angle + swirlPhase * .22;
					this.dummy.position.set(Math.cos(a) * g.rad * 1.05, g.y, Math.sin(a) * g.rad * 1.05);
					this.dummy.quaternion.copy(camera.quaternion);
					const pulse = .82 + .28 * Math.sin(time * 11 + g.phase);
					this.dummy.scale.set(g.size * pulse, g.size * .74 * pulse, 1);
					this.dummy.updateMatrix();
					this.innerGlowInstanced.setMatrixAt(i, this.dummy.matrix);
				}
				this.innerGlowInstanced.instanceMatrix.needsUpdate = true;
			}
			if (!this._chargeScratch) {
				this._chargeScratch = Array.from({ length: 24 }, () => new three.Vector3());
				this._chargeWidths = /* @__PURE__ */ new Float32Array(24);
			}
			const funnelOp = chargeProg * (.35 + .75 * chargeBuild);
			this.funnelMat.uniforms.uTime.value = time;
			this.funnelMat.uniforms.uIntensity.value = funnelOp;
			this.funnelMesh.visible = funnelOp > .01;
			if (this.funnelMesh.visible) {
				this.funnelMesh.rotation.y = time * 1.8 * swirlMult;
				this.funnelMesh.scale.set(1 - chargeBuild * .18, .55 + chargeBuild * .52, 1 - chargeBuild * .18);
			}
			if (time >= 1.42 && time <= 3.18) {
				const spiralCount = 7;
				const segs = 20;
				const tight = 1 - chargeBuild * .34;
				for (let i = 0; i < spiralCount; i++) {
					const rng = createRNG(Math.floor(time * 11) + i * 43 + this.seed);
					const baseA = i / spiralCount * Math.PI * 2 + time * (2.2 + chargeBuild * 2) * swirlMult;
					const yBand = 18.2 + i % 3 * 1.6;
					for (let s = 0; s <= segs; s++) {
						const u = s / segs;
						const theta = baseA + u * 2.1;
						const rad = (10.8 - u * 9) * tight;
						const x = Math.cos(theta) * rad * 1.2;
						const z = Math.sin(theta) * rad * .76 + 1.6;
						const y = yBand - u * (yBand - 17.6) + Math.sin(u * Math.PI) * 1;
						const jit = (.38 + .46 * chargeBuild) * Math.sin(u * Math.PI);
						this._chargeScratch[s].set(x + (rng() - .5) * jit, y + (rng() - .5) * jit * .7, z + (rng() - .5) * jit);
						this._chargeWidths[s] = (.28 + .85 * Math.sin(u * Math.PI)) * (.75 + .45 * u);
					}
					const flicker = .7 + .3 * Math.sin(time * 32 + i * 2.7);
					const w = (.16 + .17 * chargeBuild) * p.boltThickness;
					const op = chargeProg * (.55 + .6 * chargeBuild) * flicker;
					this.ribbonBatch.addRibbon(this._chargeScratch, this._chargeWidths, w, i % 2 === 0 ? .14 : .86, op, 1, 1.92, 21);
				}
				const leaderCount = 3;
				for (let l = 0; l < leaderCount; l++) {
					const lRng = createRNG(Math.floor(time * 10) + l * 97 + this.seed);
					const la = l / leaderCount * Math.PI * 2 + time * 1.5;
					const lr = (1 + lRng() * 2.4) * tight;
					const lDepth = 5.2 + chargeBuild * 8.4 + lRng() * 2;
					const lSegs = 16;
					for (let s = 0; s <= lSegs; s++) {
						const u = s / lSegs;
						const driftX = Math.cos(la) * (lr + u * 2.2) + Math.sin(u * 7 + l) * .85;
						const driftZ = Math.sin(la) * (lr + u * 1.5) + .8;
						const jit = (.5 + .4 * chargeBuild) * Math.sin(u * Math.PI);
						this._chargeScratch[s].set(driftX + (lRng() - .5) * jit, 18.2 - u * lDepth, driftZ + (lRng() - .5) * jit);
						this._chargeWidths[s] = Math.max(.14, 1.15 - u * .96);
					}
					const op = chargeProg * (.45 + .65 * chargeBuild) * (.75 + .25 * Math.sin(time * 40 + l * 4.1));
					this.ribbonBatch.addRibbon(this._chargeScratch, this._chargeWidths, (.2 + .14 * chargeBuild) * p.boltThickness, l === 0 ? .1 : .76, op, 1, 2.05, 17);
				}
			}
			const tailFade = 1 - smoothstep(8.15, 9.65, time);
			for (const ev of this.intraEvents) {
				const dt = time - ev.startTime;
				if (dt >= 0 && dt <= ev.duration && time < 9.7) {
					const prog = dt / ev.duration;
					const op = Math.sin(prog * Math.PI) * (.74 + .26 * Math.sin(time * 48 + ev.id * 7.3)) * (.25 + .75 * tailFade) * tailFade;
					const rev = smoothstep(0, .2, prog);
					this.ribbonBatch.addRibbon(ev.pts, ev.widths, ev.width * p.boltThickness, ev.colorMix, op, rev, 1.85);
					if (ev.branch && prog > .08) this.ribbonBatch.addRibbon(ev.branch.pts, ev.branch.widths, ev.width * .52 * p.boltThickness, clamp(ev.colorMix + .2, 0, 1), op * .82, smoothstep(.08, .28, prog), 1.65);
				}
			}
			for (const ev of this.skyEvents) {
				const dt = time - ev.startTime;
				if (dt >= 0 && dt <= ev.duration && time < 9.65) {
					const prog = dt / ev.duration;
					const op = Math.sin(prog * Math.PI) * (.76 + .24 * Math.sin(time * 52 + ev.id * 5.9)) * (.25 + .75 * tailFade) * tailFade;
					const rev = smoothstep(0, .18, prog);
					this.ribbonBatch.addRibbon(ev.pts, ev.widths, ev.width * p.boltThickness, ev.colorMix, op, rev, 1.92);
					if (ev.branch && prog > .08) this.ribbonBatch.addRibbon(ev.branch.pts, ev.branch.widths, ev.width * .5 * p.boltThickness, clamp(ev.colorMix + .22, 0, 1), op * .8, smoothstep(.08, .26, prog), 1.68);
				}
			}
			let boltCount = 0, decalSlot = 0, flameSlot = 0, ringSlot = 0, lightSlot = 0;
			const densityCutoff = strikeDensityCutoff(p.strikeDensity);
			for (let ei = 0; ei < this.strikeEvents.length; ei++) {
				const ev = this.strikeEvents[ei];
				if (ev.startTime > time + .09) break;
				if (ev.densityRank > densityCutoff) continue;
				const dt = time - ev.startTime;
				if (dt > -.09 && dt < 0 && lightSlot < 6 && (ev.archetype === "hero" || ev.archetype === "medium")) {
					const preFlash = smoothstep(-.09, -.01, dt) * 1.15;
					this.strikeLights[lightSlot++].set(ev.groundPos.x * .5, 18.2, ev.groundPos.z * .5, preFlash);
				}
				const boltAlive = dt >= 0 && dt <= ev.duration && time <= 9.75;
				const decalDur = ev.duration * 2.25;
				const decalAlive = ev.hasDecal && dt >= .022 && dt <= decalDur && time <= 9.85;
				const flameDur = ev.duration * 1.45;
				const flameAlive = ev.hasFlames && dt >= .02 && dt <= flameDur && time <= 9.75;
				const ringDur = ev.duration * 1.85;
				const ringAlive = ev.hasRing && dt >= .02 && dt <= ringDur && time <= 9.8;
				const gArcDur = ev.duration * 1.5;
				const gArcAlive = ev.groundArcs.length > 0 && dt >= .025 && dt <= gArcDur && time <= 9.75;
				if (boltAlive) {
					boltCount++;
					const prog = dt / ev.duration;
					const reveal = smoothstep(0, strikeContactFraction, prog);
					const returnSurge = .65 + .55 * smoothstep(.08, .16, prog) * (1 - smoothstep(.28, .48, prog));
					const op = clamp((1 - smoothstep(.36, 1, prog)) * (.78 + .22 * Math.sin(time * 58 + ev.id * 11.7)) * returnSurge * (.3 + .7 * tailFade), 0, 1);
					const intensity = (ev.archetype === "hero" ? 2.25 : ev.archetype === "thin" ? 1.45 : 1.78) * returnSurge;
					const widthMod = prog < .12 ? .45 + .55 * (prog / .12) : 1 - prog * .22;
					this.ribbonBatch.addRibbon(ev.pts, ev.widths, ev.width * p.boltThickness * widthMod, prog < .11 ? .75 : ev.colorMix, op, reveal, intensity);
					if (ev.helixPts && prog > .08) this.ribbonBatch.addRibbon(ev.helixPts, ev.helixWidths, ev.width * .44 * p.boltThickness * widthMod, .78, op * .88, smoothstep(.08, .22, prog), intensity * .92);
					for (let f = 0; f < ev.forks.length; f++) if (prog > .05) this.ribbonBatch.addRibbon(ev.forks[f].pts, ev.forks[f].widths, ev.width * .42 * p.boltThickness, clamp(ev.colorMix + .34, 0, 1), op * .86, smoothstep(.05, .24, prog), 1.6);
					if (lightSlot < 6 && ev.archetype !== "thin") {
						const power = (ev.archetype === "hero" ? 2.2 : 1.3) * op;
						this.strikeLights[lightSlot++].set(ev.groundPos.x, ev.groundPos.y, ev.groundPos.z, power);
					}
				}
				if (decalAlive && decalSlot < this.decalMax) {
					const dProg = (dt - .022) / (decalDur - .022);
					const grow = .68 + .54 * smoothstep(0, .35, dProg);
					this.dummy.position.set(ev.groundPos.x, ev.groundPos.y + .08, ev.groundPos.z);
					this.dummy.rotation.set(0, ev.id * 1.37, 0);
					this.dummy.scale.setScalar(ev.decalScale * grow);
					this.dummy.updateMatrix();
					this.decalInstanced.setMatrixAt(decalSlot, this.dummy.matrix);
					this.decalProgAttr.setX(decalSlot, dProg);
					decalSlot++;
					const sOp = Math.sin(clamp(dProg, 0, 1) * Math.PI) * .88;
					const sRev = smoothstep(0, .26, dProg);
					const sW = (ev.archetype === "hero" ? .17 : .11) * p.boltThickness;
					for (const sa of ev.splashArcs) this.ribbonBatch.addRibbon(sa.pts, sa.widths, sW, ev.colorMix * .45, sOp, sRev, 1.65);
				}
				if (flameAlive) {
					const fProg = (dt - .02) / (flameDur - .02);
					const grow = .58 + .68 * smoothstep(0, .42, fProg);
					for (const fp of ev.flamePetals) {
						if (flameSlot >= this.flameMax) break;
						const px = ev.groundPos.x + Math.cos(fp.angle) * fp.rad * (.65 + .55 * fProg);
						const pz = ev.groundPos.z + Math.sin(fp.angle) * fp.rad * (.65 + .55 * fProg);
						this.dummy.position.set(px, .04, pz);
						this.dummy.rotation.set(fp.tilt, -fp.angle + Math.PI * .5, 0);
						this.dummy.scale.set(fp.w * grow, fp.h * grow, fp.w * grow);
						this.dummy.updateMatrix();
						this.flameInstanced.setMatrixAt(flameSlot, this.dummy.matrix);
						this.flameAttr.setXY(flameSlot, fProg, fp.seed);
						flameSlot++;
					}
				}
				if (ringAlive && ringSlot < this.ringMax) {
					const rProg = (dt - .02) / (ringDur - .02);
					this.dummy.position.set(ev.groundPos.x, ev.groundPos.y + .12, ev.groundPos.z);
					this.dummy.rotation.set(0, ev.id * 2.1, 0);
					this.dummy.scale.setScalar(ev.ringScale);
					this.dummy.updateMatrix();
					this.ringInstanced.setMatrixAt(ringSlot, this.dummy.matrix);
					this.ringProgAttr.setX(ringSlot, rProg);
					ringSlot++;
				}
				if (gArcAlive) {
					const gProg = (dt - .025) / (gArcDur - .025);
					const gOp = (1 - smoothstep(.28, 1, gProg)) * .96;
					const gRev = smoothstep(0, .24, gProg);
					for (const ga of ev.groundArcs) {
						const gW = (ga.isMain ? .24 : ev.archetype === "hero" ? .16 : .11) * p.boltThickness;
						this.ribbonBatch.addRibbon(ga.pts, ga.widths, gW, ga.isMain ? .28 : ev.colorMix * .55, gOp, gRev, 1.8);
					}
				}
			}
			this.activeBoltCount = boltCount;
			this.ribbonBatch.commit();
			this.decalInstanced.count = decalSlot;
			this.decalInstanced.visible = decalSlot > 0;
			if (decalSlot > 0) {
				this.decalInstanced.instanceMatrix.needsUpdate = true;
				this.decalProgAttr.needsUpdate = true;
			}
			this.flameMat.uniforms.uTime.value = time;
			this.flameInstanced.count = flameSlot;
			this.flameInstanced.visible = flameSlot > 0;
			if (flameSlot > 0) {
				this.flameInstanced.instanceMatrix.needsUpdate = true;
				this.flameAttr.needsUpdate = true;
			}
			this.ringInstanced.count = ringSlot;
			this.ringInstanced.visible = ringSlot > 0;
			if (ringSlot > 0) {
				this.ringInstanced.instanceMatrix.needsUpdate = true;
				this.ringProgAttr.needsUpdate = true;
			}
			const stormEnergy = (chargeProg * .45 * chargeBuild + strikePhase * (.76 + .24 * Math.min(boltCount / 5, 1))) * (1 - dissolveProg);
			const rayOp = (chargeProg * .38 * chargeBuild + strikePhase * .96) * (1 - smoothstep(8.2, 9.6, time)) * p.rainIntensity;
			this.godRayMat.uniforms.uTime.value = time;
			this.godRayMat.uniforms.uOpacity.value = rayOp;
			this.godRayMesh.visible = rayOp > .01;
			const rainOp = smoothstep(.85, 2, time) * (1 - smoothstep(8.15, 9.55, time)) * p.rainIntensity;
			this.rainMat.uniforms.uTime.value = time;
			this.rainMat.uniforms.uOpacity.value = rainOp;
			this.rainMat.uniforms.uStormLight.value = stormEnergy;
			this.rainMesh.visible = rainOp > .01;
			const mistOp = smoothstep(.55, 2, time) * (1 - smoothstep(8.4, 9.85, time)) * p.rainIntensity;
			this.mistMat.uniforms.uTime.value = time;
			this.mistMat.uniforms.uOpacity.value = mistOp;
			this.mistInstanced.visible = mistOp > .01;
			if (this.mistInstanced.visible) {
				const camY = camera ? Math.atan2(camera.position.x, camera.position.z) : 0;
				for (let i = 0; i < this.mistData.length; i++) {
					const m = this.mistData[i];
					const a = m.angle + time * .08 * swirlMult;
					this.dummy.position.set(Math.cos(a) * m.radius, m.y, Math.sin(a) * m.radius);
					this.dummy.rotation.set(0, camY, 0);
					this.dummy.scale.set(1, 1, 1);
					this.dummy.updateMatrix();
					this.mistInstanced.setMatrixAt(i, this.dummy.matrix);
				}
				this.mistInstanced.instanceMatrix.needsUpdate = true;
			}
			const sparkVis = time >= 1.3 && time <= 9.1;
			this.sparkMesh.visible = sparkVis;
			if (sparkVis) {
				const camY = camera ? Math.atan2(camera.position.x, camera.position.z) : 0;
				for (let i = 0; i < this.sparkCount; i++) {
					const sd = this.sparkData[i];
					if (!sd.isWarm) {
						const vis = (chargeProg * 1.15 + strikePhase * .65) * (1 - dissolveProg);
						if (vis < .05) this.dummy.scale.setScalar(1e-4);
						else {
							const prog = (sd.phase + time * sd.speed * .14) % 1;
							const r = sd.radius * (1 - prog * .72);
							const a = sd.angle + prog * 4.5 + time * 1.1;
							this.dummy.position.set(Math.cos(a) * r, .5 + prog * 16.8, Math.sin(a) * r);
							this.dummy.rotation.set(0, camY, -Math.cos(a) * .25);
							const s = sd.scale * Math.sin(prog * Math.PI) * vis * .65;
							this.dummy.scale.set(s * .45, s * 2.4, 1);
						}
					} else {
						const vis = (strikePhase + (1 - smoothstep(8, 9.05, time)) * .42 * step(8, time)) * (1 - smoothstep(8, 9.05, time));
						if (vis < .04) this.dummy.scale.setScalar(1e-4);
						else {
							const u = clamp(((time - 3) * .92 + sd.phase * 4) % 1.35 / 1.35, 0, 1);
							const sx = Math.cos(sd.angle) * sd.radius * .88 + sd.vx * u;
							const sz = Math.sin(sd.angle) * sd.radius * .88 + sd.vz * u;
							const sy = Math.max(.3, .6 + sd.vy * u - 4.2 * u * u);
							this.dummy.position.set(sx, sy, sz);
							this.dummy.rotation.set(0, camY, Math.atan2(sd.vx, sd.vy - 8.4 * u));
							const s = sd.scale * (1 - u * .85) * vis;
							this.dummy.scale.set(s * .95, s * 1.35, 1);
						}
					}
					this.dummy.updateMatrix();
					this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
				}
				this.sparkMesh.instanceMatrix.needsUpdate = true;
			}
			const debrisVis = time >= 1.45 && time <= 8.85;
			this.debrisMesh.visible = debrisVis;
			if (debrisVis) {
				for (let i = 0; i < this.debrisCount; i++) {
					const dd = this.debrisData[i];
					if (time < 3) {
						const prog = (dd.phase + (time - 1.45) * dd.speed * .28) % 1;
						const r = dd.radius * (1 - prog * .62);
						const a = dd.angle + prog * 3.8 + time * .9;
						const y = .25 + Math.pow(prog, 1.35) * 15.2;
						const s = dd.scale * Math.sin(prog * Math.PI) * chargeProg;
						this.dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
						this.dummy.rotation.set(dd.rx + time * 2.5, dd.ry + time * 1.9, 0);
						this.dummy.scale.setScalar(Math.max(1e-4, s));
					} else {
						const u = ((time - 3) * .85 + dd.phase * 3.5) % 1.5 / 1.5;
						const bx = Math.cos(dd.angle) * (3.2 + dd.radius * .55) + dd.vx * u;
						const bz = Math.sin(dd.angle) * (3.2 + dd.radius * .55) + dd.vz * u;
						const gH = .14;
						const by = Math.max(gH, gH + dd.vy * u - 9.8 * u * u);
						const s = dd.scale * (1 - smoothstep(.65, 1, u)) * (strikePhase + (1 - smoothstep(8, 8.85, time)) * .35 * step(8, time));
						this.dummy.position.set(bx, by, bz);
						this.dummy.rotation.set(dd.rx + u * 8, dd.ry + u * 6.5, 0);
						this.dummy.scale.setScalar(Math.max(1e-4, s));
					}
					this.dummy.updateMatrix();
					this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
				}
				this.debrisMesh.instanceMatrix.needsUpdate = true;
			}
		}
		dispose() {
			this.root.removeFromParent();
			for (const child of this.root.children) if (child.isInstancedMesh) child.dispose();
			this.root.clear();
			this.ribbonBatch.dispose();
			for (const d of this.disposables) if (d && typeof d.dispose === "function") d.dispose();
			this.disposables.length = 0;
		}
	};
	var ControlledBloomPipeline = class {
		constructor(renderer, width, height) {
			this.renderer = renderer;
			this.postScene = new three.Scene();
			this.postCam = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
			this.quadGeo = new three.PlaneGeometry(2, 2);
			const sceneRtOpts = {
				minFilter: three.LinearFilter,
				magFilter: three.LinearFilter,
				format: three.RGBAFormat,
				type: renderer.extensions.has("EXT_color_buffer_float") ? three.HalfFloatType : three.UnsignedByteType,
				depthBuffer: true,
				stencilBuffer: false
			};
			const bloomRtOpts = {
				minFilter: three.LinearFilter,
				magFilter: three.LinearFilter,
				format: three.RGBAFormat,
				depthBuffer: false,
				stencilBuffer: false
			};
			this.rtScene = new three.WebGLRenderTarget(width, height, sceneRtOpts);
			this.rtQuarterA = new three.WebGLRenderTarget(Math.max(1, width >> 2), Math.max(1, height >> 2), bloomRtOpts);
			this.rtQuarterB = new three.WebGLRenderTarget(Math.max(1, width >> 2), Math.max(1, height >> 2), bloomRtOpts);
			this.rtEighthA = new three.WebGLRenderTarget(Math.max(1, width >> 3), Math.max(1, height >> 3), bloomRtOpts);
			this.brightMat = new three.ShaderMaterial({
				precision: "mediump",
				depthTest: false,
				depthWrite: false,
				uniforms: {
					tDiffuse: { value: null },
					uTexel: { value: new three.Vector2(1 / Math.max(1, width), 1 / Math.max(1, height)) },
					uThreshold: { value: .85 },
					uKnee: { value: .24 }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
				fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform vec2 uTexel;
          uniform float uThreshold;
          uniform float uKnee;
          varying vec2 vUv;
          void main() {
            vec2 o = uTexel * 1.5;
            vec3 c = (texture2D(tDiffuse, vUv + vec2(-o.x, -o.y)).rgb
                    + texture2D(tDiffuse, vUv + vec2( o.x, -o.y)).rgb
                    + texture2D(tDiffuse, vUv + vec2(-o.x,  o.y)).rgb
                    + texture2D(tDiffuse, vUv + vec2( o.x,  o.y)).rgb) * 0.25;
            float lum = max(max(c.r, c.g), c.b);
            float soft = clamp((lum - uThreshold + uKnee) / (2.0 * uKnee), 0.0, 1.0);
            float weight = max(smoothstep(uThreshold, uThreshold + 0.28, lum), soft * soft * 0.38);
            gl_FragColor = vec4(min(c * weight, vec3(1.26)), 1.0);
          }
        `
			});
			this.kawaseMat = new three.ShaderMaterial({
				precision: "mediump",
				depthTest: false,
				depthWrite: false,
				uniforms: {
					tDiffuse: { value: null },
					uOffset: { value: new three.Vector2(1 / Math.max(1, width >> 2), 1 / Math.max(1, height >> 2)) }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
				fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform vec2 uOffset;
          varying vec2 vUv;
          void main() {
            vec3 sum = texture2D(tDiffuse, vUv + vec2(-uOffset.x, -uOffset.y)).rgb
                     + texture2D(tDiffuse, vUv + vec2( uOffset.x, -uOffset.y)).rgb
                     + texture2D(tDiffuse, vUv + vec2(-uOffset.x,  uOffset.y)).rgb
                     + texture2D(tDiffuse, vUv + vec2( uOffset.x,  uOffset.y)).rgb;
            gl_FragColor = vec4(sum * 0.25, 1.0);
          }
        `
			});
			this.compMat = new three.ShaderMaterial({
				precision: "mediump",
				depthTest: false,
				depthWrite: false,
				uniforms: {
					tScene: { value: this.rtScene.texture },
					tBloomNear: { value: this.rtQuarterB.texture },
					tBloomFar: { value: this.rtEighthA.texture },
					uBloomIntensity: { value: 0 }
				},
				vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
				fragmentShader: `
          uniform sampler2D tScene;
          uniform sampler2D tBloomNear;
          uniform sampler2D tBloomFar;
          uniform float uBloomIntensity;
          varying vec2 vUv;
          vec3 acesToneMap(vec3 x) {
            const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
            return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
          }
          void main() {
            vec3 bNear = texture2D(tBloomNear, vUv).rgb;
            vec3 bFar  = texture2D(tBloomFar, vUv).rgb;
            float plasmaHeat = clamp((bNear.r + bNear.g + bNear.b) * 0.33, 0.0, 1.0);
            vec3 base;
            // Skip 2 redundant full-res chromatic texture fetches on 80%+ non-plasma pixels!
            if (plasmaHeat > 0.025) {
              vec2 radDir = (vUv - 0.5) * (0.0022 * plasmaHeat);
              base.r = texture2D(tScene, vUv + radDir).r;
              base.g = texture2D(tScene, vUv).g;
              base.b = texture2D(tScene, vUv - radDir).b;
            } else {
              base = texture2D(tScene, vUv).rgb;
            }

            // Rich dual-tier cyan-cobalt optical halo preserving pure white plasma cores!
            vec3 bloomSum = (bNear * vec3(0.88, 0.98, 1.08) * 0.72 + bFar * vec3(0.72, 0.92, 1.18) * 0.62) * uBloomIntensity;
            vec3 col = acesToneMap((base + bloomSum) * 1.08);
            float vig = smoothstep(1.18, 0.35, length((vUv - 0.5) * vec2(1.25, 1.0)));
            col *= (0.86 + 0.14 * vig);
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }
        `
			});
			this.quad = new three.Mesh(this.quadGeo, this.compMat);
			this.quad.frustumCulled = false;
			this.postScene.add(this.quad);
		}
		setSize(width, height) {
			this.rtScene.setSize(width, height);
			this.rtQuarterA.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
			this.rtQuarterB.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
			this.rtEighthA.setSize(Math.max(1, width >> 3), Math.max(1, height >> 3));
			this.brightMat.uniforms.uTexel.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
		}
		render(scene, camera, bloomIntensity, target, face, mipLevel) {
			const r = this.renderer;
			r.setRenderTarget(this.rtScene);
			r.clear();
			r.render(scene, camera);
			this.quad.material = this.brightMat;
			this.brightMat.uniforms.tDiffuse.value = this.rtScene.texture;
			r.setRenderTarget(this.rtQuarterA);
			r.render(this.postScene, this.postCam);
			this.quad.material = this.kawaseMat;
			this.kawaseMat.uniforms.tDiffuse.value = this.rtQuarterA.texture;
			this.kawaseMat.uniforms.uOffset.value.set(1.5 / this.rtQuarterA.width, 1.5 / this.rtQuarterA.height);
			r.setRenderTarget(this.rtQuarterB);
			r.render(this.postScene, this.postCam);
			this.kawaseMat.uniforms.tDiffuse.value = this.rtQuarterB.texture;
			this.kawaseMat.uniforms.uOffset.value.set(2.2 / this.rtEighthA.width, 2.2 / this.rtEighthA.height);
			r.setRenderTarget(this.rtEighthA);
			r.render(this.postScene, this.postCam);
			this.quad.material = this.compMat;
			this.compMat.uniforms.uBloomIntensity.value = bloomIntensity;
			r.setRenderTarget(target, face, mipLevel);
			r.render(this.postScene, this.postCam);
		}
		dispose() {
			this.rtScene.dispose();
			this.rtQuarterA.dispose();
			this.rtQuarterB.dispose();
			this.rtEighthA.dispose();
			this.quadGeo.dispose();
			this.brightMat.dispose();
			this.kawaseMat.dispose();
			this.compMat.dispose();
		}
	};
	function createThunderstormEffect(spec, options = {}) {
		const lifecycle = spec.lifecycle ?? {
			start: THUNDERSTORM.start,
			end: THUNDERSTORM.end
		};
		const duration = THUNDERSTORM.duration;
		const seed = spec.seed ?? THUNDERSTORM.seed;
		let elapsed = 0, finished = false, disposed = false, rendererOwner = null, pipeline = null;
		const settings = normalizeThunderstormOptions(options);
		const config = () => ({
			...settings,
			primaryColor: settings.color,
			scale: settings.size,
			seed
		});
		const storm = new ThunderstormVFX(config());
		const group = storm.root;
		const localView = new three.PerspectiveCamera();
		const viewPosition = new three.Vector3(5, 10, 48), viewRotation = new three.Quaternion();
		const localRotation = new three.Quaternion();
		const drawSize = new three.Vector2(), viewport = new three.Vector4(), scissor = new three.Vector4();
		localView.position.copy(viewPosition);
		localView.lookAt(0, 10, 0);
		viewRotation.copy(localView.quaternion);
		let sampled = -1, dirty = true;
		function sample(camera) {
			if (finished || disposed) return;
			if (camera) {
				group.updateWorldMatrix(true, false);
				camera.getWorldPosition(localView.position);
				group.worldToLocal(localView.position);
				group.getWorldQuaternion(localRotation).invert();
				camera.getWorldQuaternion(localView.quaternion).premultiply(localRotation);
				dirty ||= !viewPosition.equals(localView.position) || 1 - Math.abs(viewRotation.dot(localView.quaternion)) > 1e-10;
				viewPosition.copy(localView.position);
				viewRotation.copy(localView.quaternion);
			}
			if (dirty || sampled !== elapsed) {
				storm.setTime(elapsed, localView);
				sampled = elapsed;
				dirty = false;
			}
		}
		function seek(time) {
			if (disposed) return;
			elapsed = finiteRange(time, 0, duration, 0);
			finished = elapsed >= duration;
			group.visible = !finished;
			sample();
		}
		function render(renderer, scene, camera) {
			if (finished || disposed || !group.visible) {
				renderer.render(scene, camera);
				return;
			}
			sample(camera);
			if (!settings.bloomIntensity) {
				renderer.render(scene, camera);
				return;
			}
			const target = renderer.getRenderTarget();
			const face = renderer.getActiveCubeFace(), mipLevel = renderer.getActiveMipmapLevel();
			const width = target ? target.width : renderer.getDrawingBufferSize(drawSize).x;
			const height = target ? target.height : drawSize.y;
			if (renderer !== rendererOwner) {
				pipeline?.dispose();
				pipeline = new ControlledBloomPipeline(renderer, width, height);
				rendererOwner = renderer;
			} else if (pipeline.rtScene.width !== width || pipeline.rtScene.height !== height) pipeline.setSize(width, height);
			renderer.getViewport(viewport);
			renderer.getScissor(scissor);
			const scissorTest = renderer.getScissorTest();
			try {
				pipeline.render(scene, camera, settings.bloomIntensity, target, face, mipLevel);
			} finally {
				renderer.setRenderTarget(target, face, mipLevel);
				if (!target) {
					renderer.setViewport(viewport);
					renderer.setScissor(scissor);
					renderer.setScissorTest(scissorTest);
				}
			}
		}
		let impactDensity, impactTimes;
		seek(0);
		return {
			group,
			settings,
			lifecycle,
			duration,
			get impactTimes() {
				if (impactDensity !== settings.strikeDensity) {
					impactDensity = settings.strikeDensity;
					const cutoff = strikeDensityCutoff(impactDensity);
					impactTimes = Object.freeze(storm.strikeEvents.filter((event) => event.hasDecal && event.densityRank <= cutoff).map((event) => event.startTime + event.duration * strikeContactFraction).sort((a, b) => a - b));
				}
				return impactTimes;
			},
			get elapsed() {
				return elapsed;
			},
			get finished() {
				return finished;
			},
			get phase() {
				return finished ? "finished" : elapsed >= duration - lifecycle.end ? "ending" : elapsed < lifecycle.start ? "starting" : "active";
			},
			update(delta, camera) {
				if (!finished && delta > 0) {
					elapsed = Math.min(duration, elapsed + delta * settings.speed);
					finished = elapsed >= duration;
					group.visible = !finished;
					sample(camera);
				}
			},
			seek,
			reset() {
				dirty = true;
				seek(0);
			},
			setOptions(values) {
				if (disposed) return;
				Object.assign(settings, normalizeThunderstormOptions({
					...settings,
					...values,
					quality: settings.quality
				}));
				Object.assign(storm.params, config());
				storm.applyParams();
				dirty = true;
				sample();
			},
			render,
			dispose() {
				if (disposed) return;
				disposed = true;
				group.visible = false;
				storm.dispose();
				pipeline?.dispose();
				pipeline = null;
				rendererOwner = null;
			}
		};
	}

//#endregion
exports.THUNDERSTORM = THUNDERSTORM;
exports.createThunderstormEffect = createThunderstormEffect;
exports.normalizeThunderstormOptions = normalizeThunderstormOptions;
return exports;
}
