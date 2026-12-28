// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/watercolorRose.js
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
//#region src/effects/watercolor-rose-runtime.js
	const TAU = Math.PI * 2;
	const { sin, cos, pow, abs } = Math;
	const vec = (x, y, z) => new three.Vector3(x, y, z);
	const POLLEN_COUNT = 176;
	const CAPACITY = 528;
	const DURATION = 8;
	function normalizeRoseOptions(options = {}) {
		return {
			color: hexColor(options.color, "#ed173c"),
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			detail: finiteRange(options.detail, .25, 2, 1),
			density: finiteRange(options.density, .125, 1, .8)
		};
	}
	function sequence(seed) {
		return () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
	}
	function makePaper(random) {
		const n = 256, bytes = new Uint8Array(n * n * 4), noise = new Float32Array(n * n);
		for (let i = 0; i < noise.length; i++) noise[i] = random();
		function sample(x, y, period) {
			x *= period;
			y *= period;
			const i = x | 0, j = y | 0, mask = period - 1;
			const a = i & mask, b = i + 1 & mask, c = (j & mask) * n, d = (j + 1 & mask) * n;
			x -= i;
			y -= j;
			x *= x * (3 - 2 * x);
			y *= y * (3 - 2 * y);
			return (1 - y) * (noise[a + c] * (1 - x) + noise[b + c] * x) + y * (noise[a + d] * (1 - x) + noise[b + d] * x);
		}
		for (let i = 0; i < n * n; i++) {
			const u = i % n / n, v = (i >> 8) / n, grain = noise[i];
			const x = u + .042 * sample(u, v, 16) + .011 * sample(u, v, 64) + .004 * grain;
			const y = v + .038 * sample(v, u, 8) + .015 * sample(v, u, 32) + .004 * grain;
			const fine = sample(x, y, 64);
			bytes[i * 4] = 255 * (.55 * sample(x, y, 4) + .26 * sample(x, y, 8) + .13 * sample(x, y, 16) + .06 * fine);
			bytes[i * 4 + 1] = 255 * (.52 * sample(y, x, 16) + .28 * sample(y, x, 32) + .2 * fine);
			bytes[i * 4 + 2] = 255 * (.6 * sample(u + .008 * sample(u, v, 8), v * .1, 128) + .4 * grain);
			bytes[i * 4 + 3] = 255 * grain;
		}
		const tex = new three.DataTexture(bytes, n, n);
		tex.wrapS = tex.wrapT = three.RepeatWrapping;
		tex.magFilter = three.LinearFilter;
		tex.minFilter = three.LinearMipMapLinearFilter;
		tex.generateMipmaps = true;
		tex.needsUpdate = true;
		return tex;
	}
	function surfaces(random) {
		const patches = [];
		let vertices = 0, elements = 0;
		function patch(nx, ny, kind, delay, shade, vertex, salt = random()) {
			patches.push({
				nx,
				ny,
				kind,
				delay,
				shade,
				vertex,
				salt
			});
			vertices += (nx + 1) * (ny + 1);
			elements += nx * ny * 6;
		}
		function bloom(center, axis, scale, openness, delay, count) {
			const rotation = new three.Quaternion().setFromUnitVectors(vec(0, 1, 0), axis.normalize());
			const pair = [vec(0, 0, 0), vec(0, 0, 0)];
			const local = (a, r, h, out = pair[0]) => out.set(sin(a) * r, h, cos(a) * r).multiplyScalar(scale).applyQuaternion(rotation).add(center);
			for (let i = 0; i < count; i++) {
				const k = (i + .45) / count;
				const angle = 2.39996 * i + .19 * random() + .16;
				const edge = .86 + .24 * random(), slant = (random() - .5) * .17;
				const radius = .038 + 1.19 * pow(k, 1.23);
				const half = (1.63 - .58 * k) * (.91 + .13 * random());
				const top = (1.06 - .26 * k * k) * (.96 + random() * .085);
				const unfurl = openness * (.86 + .14 * random());
				const closedWidth = .043 + .34 * pow(k, .8);
				const nx = scale > .8 ? 28 : 16, ny = scale > .8 ? 15 : 10;
				const folds = new Float64Array(nx + 1);
				for (let j = 0; j <= nx; j++) {
					const x = 2 * (j / nx) - 1;
					folds[j] = .052 * sin(6 * x + angle) + .024 * sin(11 * x + angle * 2) + .014 * cos(18 * x - angle);
				}
				patch(nx, ny, 0, delay + .68 * (1 - k) + random() * .13, k, (x, v, column) => {
					const wing = x * x;
					const t = v * (1 - .43 * wing * wing - .11 * wing);
					const curl = t * t * t * t, tip = wing * wing * wing;
					const a = angle + half * x * (.39 + .68 * sin(v * 1.89)) + .25 * t;
					const rim = (folds[column] * edge + slant * x) * (.26 + .74 * k) * v * v;
					const r = radius * (.07 + .67 * sin(t * 1.6) + (.32 + .09 * k) * curl) * (1 - .29 * wing + .09 * x - .21 * tip) + rim * k;
					const h = top * t + .24 * k * sin(t * 2.8) - .19 * k * curl + rim - .08 * tip * v;
					const closedR = closedWidth * (.26 + .98 * sin(t * 2.52)) * (1 - .26 * wing + .11 * x);
					const closedH = (.87 + .14 * k) * t + rim * .55;
					const bud = local(a, closedR, closedH, pair[1]);
					local(a, r, h).lerp(bud, 1 - unfurl);
					return pair;
				});
			}
			const socket = .16, halfArc = Math.PI / 6;
			patch(30, 5, 2, 0, socket, (x, v) => {
				const latitude = v * Math.PI * .5;
				return [local((x + 1) * Math.PI - halfArc, socket * cos(latitude), -.15 * sin(latitude))];
			}, .63);
			for (let i = 0; i < 6; i++) {
				const a = i * TAU / 6, length = .62 + random() * .26;
				patch(5, 9, 1, delay, .72, (x, v) => {
					const s = a + x * halfArc * (1 - v) * (1 + 1.4 * v), w = .024 * x * x * sin(v * Math.PI);
					return [local(s, socket + (.05 + length - socket) * v, .19 * sin(v * 3) - .16 * v * v + w), local(s, socket + .28 * sin(v * 2.4) + .16 * v, .8 * v + w, pair[1])];
				});
			}
		}
		const crown = vec(0, 1.97, .03);
		bloom(crown, vec(.08, .76, .74), 1, 1, .8, 31);
		const side = vec(-1.1, 1.17, .18), tip = vec(1.51, 1.47, -.08);
		bloom(side, vec(-.31, .79, .77), .55, .81, 1.26, 21);
		bloom(tip, vec(.39, 1, .17), .62, .12, .98, 13);
		function stem(a, b, c, d, r) {
			const path = new three.CubicBezierCurve3(a, b, c, d);
			const span = vec(0, 0, 0), normal = vec(0, 0, 0), point = vec(0, 0, 0), out = vec(0, 0, 0);
			let row = -1;
			patch(r > .015 ? 8 : 4, 14, 2, 0, r, (x, v) => {
				if (v !== row) {
					row = v;
					const tangent = path.getTangent(v);
					span.set(0, 0, 1).cross(tangent).normalize();
					normal.crossVectors(tangent, span);
					path.getPoint(v, point);
				}
				const radius = r * (1 - v * .38);
				return [out.copy(point).addScaledVector(span, radius * cos(Math.PI * x)).addScaledVector(normal, radius * sin(Math.PI * x))];
			});
			return (t) => path.getPoint(t);
		}
		const main = stem(vec(0, 0, 0), vec(.23, .86, -.13), vec(-.22, 1.72, -.16), crown, .051);
		const left = stem(main(.18), vec(-.47, .71, .34), vec(-.86, .6, .06), side, .032);
		const right = stem(main(.26), vec(.65, 1, -.48), vec(1.13, .72, -.23), tip, .033);
		function leaf(base, end, width, roll) {
			const axis = end.clone().sub(base).normalize();
			const span = axis.clone().cross(vec(0, .52, 1)).normalize().applyAxisAngle(axis, roll);
			const normal = axis.clone().cross(span);
			const bow = width * (.4 + random() * .59);
			patch(8, 24, 3, .25 + random() * .55, random(), (x, v) => {
				const amp = pow(Math.max(0, sin(v * Math.PI)), .79);
				const lip = width * amp * (1 + .059 * cos(22 * Math.PI * v));
				const point = base.clone().lerp(end, v);
				point.y += sin(v * Math.PI) * bow;
				point.addScaledVector(span, lip * x);
				point.addScaledVector(normal, amp * width * (.23 * abs(x) + .49 * x * (v - .46)));
				return [point, base.clone().lerp(point, .15)];
			});
		}
		for (const [base, x, y, z, w, tilt] of [
			[
				main(.4),
				-1.51,
				1.84,
				-.47,
				.31,
				-.15
			],
			[
				main(.54),
				1.43,
				2.04,
				-.67,
				.35,
				.32
			],
			[
				main(.43),
				-.58,
				.77,
				.82,
				.31,
				-.46
			],
			[
				main(.37),
				.96,
				.78,
				.84,
				.33,
				.31
			],
			[
				main(.27),
				-.41,
				1.09,
				-1.05,
				.37,
				.3
			],
			[
				main(.48),
				.37,
				1.54,
				-1.05,
				.31,
				-.31
			],
			[
				right(.71),
				1.82,
				1.39,
				-.23,
				.21,
				.31
			],
			[
				right(.57),
				.85,
				1.46,
				.3,
				.21,
				-.3
			],
			[
				right(.64),
				1.59,
				.67,
				.47,
				.21,
				-.47
			],
			[
				left(.61),
				-1.57,
				.8,
				.48,
				.23,
				.4
			],
			[
				left(.53),
				-1.57,
				1.34,
				-.48,
				.2,
				-.31
			],
			[
				left(.48),
				-1.06,
				.55,
				.79,
				.25,
				.15
			],
			[
				main(.22),
				.91,
				.46,
				-.62,
				.28,
				.34
			],
			[
				main(.21),
				-.5,
				.31,
				1.12,
				.22,
				-.45
			]
		]) leaf(base, vec(x, y, z), w, tilt);
		for (let i = 0; i < 68; i++) {
			const a = i * 2.4, r = .43 + random() * 1.36, h = .16 + random() * .56;
			const w = .018 + random() * .065;
			patch(2, 6, 4, .04 + random() * .63, random(), (x, v) => {
				const b = a + .23 * v * v, d = r * (.28 + .72 * pow(v, 1.72));
				const p = vec(sin(b) * d + x * w * (1 - v * v) * cos(b), h * (1.55 * v - .55 * v * v), cos(b) * d - x * w * (1 - v * v) * sin(b));
				return [p, vec(p.x * .29, p.y * .2, p.z * .29)];
			});
		}
		for (let i = 0; i < 12; i++) {
			const a = i * 2.4 + .5, r = 1.13 + random() * .97, h = (cos(a) < 0 ? 1.25 : .58) + random() * .91;
			const end = vec(sin(a) * r, h, cos(a) * r * .8);
			const shoot = stem(main(.068), vec(.32 * end.x, .71, .37 * end.z), vec(.95 * end.x, h * .61, .83 * end.z), end, .009);
			for (let j = 0; j < 6; j++) {
				const base = shoot(1 - j * .052);
				const size = .021 + random() * .024;
				patch(6, 4, 5, .55 + .74 * random(), random(), (x, v) => {
					const rad = size * sin(v * Math.PI);
					return [base.clone().add(vec(rad * sin(x * Math.PI) + v * size * (j % 2 ? 1 : -1), v * size * 2.1, rad * cos(x * Math.PI))), base];
				});
			}
		}
		for (let i = 0; i < 26; i++) {
			const span = .065 + .091 * random(), phase = random();
			patch(7, 6, 6, 1.57 + 4.85 * (i / 26), phase, (x, v) => {
				const w = sin(.29 + v * 2.31);
				return [vec(x * span * w, (v - .5) * span * 1.94, span * (.48 * x * x - .57 * v * v + .16 * sin(x * 4)))];
			});
		}
		const positions = new Float32Array(vertices * 3), folded = new Float32Array(vertices * 3);
		const uvs = new Float32Array(vertices * 2), traits = new Float32Array(vertices * 4);
		const indices = vertices > 65535 ? new Uint32Array(elements) : new Uint16Array(elements);
		let k = 0, idx = 0;
		for (const { nx, ny, kind, delay, shade, vertex, salt } of patches) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
			const u = i / nx, v = j / ny;
			const [p, q = p] = vertex(2 * u - 1, v, i);
			p.toArray(positions, 3 * k);
			q.toArray(folded, 3 * k);
			uvs[k * 2] = u;
			uvs[k * 2 + 1] = v;
			traits[k * 4] = kind;
			traits[k * 4 + 1] = delay;
			traits[k * 4 + 2] = shade;
			traits[k * 4 + 3] = salt;
			if (i > 0 && j > 0) {
				indices[idx++] = k - nx - 2;
				indices[idx++] = k - nx - 1;
				indices[idx++] = k;
				indices[idx++] = k - nx - 2;
				indices[idx++] = k;
				indices[idx++] = k - 1;
			}
		}
		const geo = new three.BufferGeometry();
		for (const [name, array, stride] of [
			[
				"position",
				positions,
				3
			],
			[
				"folded",
				folded,
				3
			],
			[
				"uv",
				uvs,
				2
			],
			[
				"traits",
				traits,
				4
			]
		]) geo.setAttribute(name, new three.BufferAttribute(array, stride));
		geo.setIndex(new three.BufferAttribute(indices, 1));
		geo.boundingSphere = new three.Sphere(vec(0, 1.7, 0), 3);
		return geo;
	}
	function configureOutput(shader) {
		if (shader.outputColorSpace && shader.outputColorSpace === three.SRGBColorSpace && three.ColorManagement.workingColorSpace === three.LinearSRGBColorSpace) shader.fragmentShader = "#define ROSE_DISPLAY_RGB\n" + shader.fragmentShader;
	}
	const output = `
  #ifndef ROSE_DISPLAY_RGB
    gl_FragColor=sRGBTransferEOTF(gl_FragColor);
    #include <colorspace_fragment>
  #endif
`;
	const header = `
  uniform float clock, detail, roseLight;
  uniform vec3 dye;
  uniform sampler2D paper;
  varying vec2 st;
  varying vec4 data;
`;
	const vertex = header + `
  varying float ignition;
  attribute vec3 folded;
  attribute vec4 traits;
  varying vec3 surface;
  void main(){
    st=uv; data=traits;
    float f=smoothstep(traits.y,traits.y+1.34,clock);
    f+=.042*sin(4.0*(clock-traits.y))*f*(1.0-smoothstep(traits.y+1.3,traits.y+2.2,clock));
    float breeze=sin(clock*1.76+position.y*.81)+.34*sin(clock*3.5+position.x);
    vec3 p=mix(folded,position,f);
    p.x+=.042*breeze*p.y;
    p.z+=.028*sin(clock*1.43+p.x)*p.y;
    if(traits.x<1.5||traits.x==3.||traits.x==4.)
      p.y+=.024*f*uv.y*uv.y*sin(clock*2.1+traits.w*6.28);
    #ifndef ROSE_OPEN
    // Fixed ignition coordinates keep the burn front from sliding back as the petals unfurl.
    vec3 origin=mix(folded,position,traits.x<1.5?.12:.82);
    float path=.105+.5*origin.y+.26*length(origin.xz);
    ignition=traits.x>5.5?-1.:path+uv.y*(traits.x<.5?.19:.038)+.044*(traits.w-.5);
    #endif
    if(traits.x>5.5){
      float age=clamp((clock-traits.y)/2.48,0.,1.);
      float seed=traits.w, a=seed*6.283+age*(1.4+traits.z*1.3);
      float spin=age*9.+seed*41., tilt=age*6.38+traits.z*7.;
      p*=smoothstep(0.,.21,age)*(1.-smoothstep(.68,1.,age));
      p.zy=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*p.zy;
      p.xy=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*p.xy;
      float r=.64+1.95*(1.-pow(1.-age,3.))* (.63+.47*traits.z);
      p+=vec3(sin(a)*r,2.24+(.31+seed)*sin(4.2*age)-age*age*1.61,cos(a)*r*.72);
      p.y=max(.065,p.y);
    }
    surface=p;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  }
`;
	const fragment = header + `
  varying float ignition;
  varying vec3 surface;
  void main(){
    float k=data.z, seed=data.w;
    vec2 uv=st*vec2(.64,.7)+vec2(seed*4.,seed*2.);
    vec4 ink=texture2D(paper,uv);
    // Evaluate derivatives across the whole fragment quad before any discard.
    vec4 dry=texture2D(paper,uv.yx*vec2(.93,.45));
    vec3 norm=normalize(cross(dFdx(surface),dFdy(surface)));
    float x=st.x*2.-1., t=st.y;
    float noise=ink.r-.5, granules=ink.g-.5;
    float tooth=(ink.a-.5)*.09+(ink.b-.5)*.07;
    float pool=noise+.24*granules+tooth*.54;
    float edge=min(1.-t,(1.-abs(x))*.65);
    float rim=1.-smoothstep(.002,.024,edge+granules*.042+tooth*.1);
    #ifndef ROSE_OPEN
    float fade=smoothstep(6.29,7.85,clock);
    float erode=clamp((surface.y*.13+.35+pool*.73+seed*.22-.18*(1.-t))*.92,.08,.96);
    float burn=clock-ignition+.19*pool+.078*granules;
    if(fade>erode || (clock<2.8 && burn<0.)) discard;
    #endif
    float light=dot(norm,normalize(vec3(-.55,.78,.38)));
    float wet=.55*smoothstep(-.03,.015,pool)+.45*smoothstep(.1,.14,pool);
    vec3 color;
    if(data.x<.5||data.x>5.5){
      float roll=pow(t,3.)*(.83-.53*x*x);
      float shade=.094+.54*pow(t,2.)+.16*light+.24*roll-.11*x*x+.085*cos(x*8.+seed*8.);
      shade+=detail*(noise*.73+.33*(wet-.5)+.07*(ink.b-.5));
      vec3 shadow=dye*.19+vec3(.115,.008,.15);
      vec3 lightDye=mix(dye,vec3(1.,.83,.75),.48);
      color=mix(shadow,dye,smoothstep(.08,.75,shade));
      color=mix(color,lightDye,smoothstep(.7,1.22,shade));
      float stain=smoothstep(.62,.67,dry.r+.22*granules);
      color=mix(color,vec3(.32,.08,.32),.29*stain*(1.-t*.34));
      color+=vec3(.085,.013,.078)*smoothstep(.54,.8,ink.g);
      float fleck=smoothstep(.81,.86,ink.g+.12*tooth+.08*noise);
      color=mix(color,vec3(1.,.78,.6),fleck*.72);
      // Broken strokes of opaque white gouache on top of a translucent wash.
      float sweep=abs(1.-t-.075+.047*x+.03*sin(x*4.+seed*5.)+.033*granules);
      float scuff=(1.-smoothstep(.002,.016,sweep))*smoothstep(.49,.7,dry.b+noise*.4);
      float gleam=smoothstep(.47,.75,dry.r+.29*light+.12*detail);
      float edgeInk=rim*(.13+.87*gleam)+scuff*.85;
      color=mix(color,vec3(1.,.93,.84),clamp(edgeInk*detail,0.,1.));
    }else{
      float vein=1.-smoothstep(.002,.04,abs(x+.018*granules));
      float ribs=abs(fract((t-.32*abs(x))*6.+noise*.27)-.5);
      float gold=abs(data.x-3.)<.5?(.25*vein+.13*(1.-smoothstep(.0,.065,ribs)))*(1.-t):0.;
      float m=.18+pool*.87+.21*light+.13*t+gold+.17*step(.03,pool)+.1*sign(x);
      if(abs(data.x-2.)<.5)m=.32+light*.21+pool*.27;
      if(abs(data.x-4.)<.5)m=.08+t*.23+.26*k+.19*pool;
      vec3 foliage=mix(vec3(.065,.057,.19),vec3(.16,.72,.58),clamp(m,0.,1.));
      color=mix(foliage,vec3(.92,.93,.55),clamp(gold+.36*rim*t+smoothstep(.68,.92,m)*.36,0.,1.));
      if(data.x>4.5)color=mix(vec3(.63,.18,.085),vec3(1.,.89,.54),clamp(.36+.45*light+t*.4,0.,1.));
    }
    color+=tooth*.52;
    #ifndef ROSE_OPEN
    if(clock<2.8){
      float ember=1.-smoothstep(.012,.22,burn);
      vec3 heated=mix(vec3(1.,.22,.056),vec3(1.,.95,.61),1.-smoothstep(.008,.066,burn));
      color=mix(color,heated,ember);
    }
    if(fade>0.) color=mix(color,vec3(1.,.72,.37),.85*(1.-smoothstep(0.,.028,erode-fade)));
    #endif
    gl_FragColor=vec4(clamp(color,0.,1.),1.);
    ${output}
  }
`;
	function fireGeometry() {
		const random = sequence(93513);
		const strip = new three.PlaneGeometry(2, 1, 1, 18);
		const geo = new three.InstancedBufferGeometry();
		geo.setIndex(strip.index);
		geo.setAttribute("position", strip.attributes.position);
		geo.setAttribute("uv", strip.attributes.uv);
		const origins = [], brushes = [];
		function stroke(x, y, z, time, width, height, life, bend) {
			origins.push(x, y, z, time);
			brushes.push(width, height, life, bend);
		}
		stroke(0, 0, .03, 0, .52, 1.23, .77, -.1);
		stroke(-.17, .02, .08, .07, .33, .78, .62, -.27);
		stroke(.13, .02, .09, .11, .34, .92, .65, .22);
		stroke(.06, .38, -.04, .23, .48, 1.36, .86, .26);
		stroke(-.03, .92, .06, .51, .49, 1.42, .83, -.34);
		stroke(-.12, 1.41, -.04, .74, .53, 1.49, .97, .22);
		stroke(-.07, 1.86, .16, .97, .58, 1.17, .91, -.19);
		for (const dir of [-1, 1]) for (let j = 0; j < 6; j++) {
			const t = (j + 1) / 6, right = dir > 0;
			const x = dir * t * (right ? 1.56 : 1.16);
			const y = (right ? .57 : .4) + t * .48 + t * t * t * .34;
			stroke(x, y, (right ? -.23 : .17) + .12 * sin(7 * t), .5 * y + .26 * abs(x) - .09, .27 + .15 * random(), .57 + .57 * random(), .63 + .22 * random(), dir * (.22 + .24 * random()));
		}
		function wreath(x, y, z, r, w, h, time, count) {
			for (let i = 0; i < count; i++) {
				const a = i * 2.4, radius = r * (.57 + .43 * random());
				const delay = time + .19 * random();
				const px = x + radius * sin(a), pz = z + radius * cos(a);
				stroke(px, y + .16 * random(), pz, delay, w * (.53 + .52 * random()), h * (.45 + .62 * random()), .56 + .25 * random(), sin(a) * w * .93);
			}
		}
		wreath(0, .02, 0, .54, .25, .85, .12, 7);
		wreath(-1.14, 1.08, .27, .31, .32, .96, .82, 6);
		wreath(1.51, 1.36, -.11, .31, .29, .85, 1, 5);
		wreath(-.04, 1.88, .2, .52, .37, 1.22, .91, 8);
		stroke(-.29, 2.12, .61, 1.14, .32, .92, .57, -.11);
		stroke(.31, 2.17, .65, 1.21, .24, .77, .54, .19);
		stroke(-.61, 2.07, .19, 1.22, .32, 1.18, .83, -.2);
		stroke(.52, 2.02, .26, 1.28, .36, 1.08, .88, .24);
		stroke(-.86, 2.3, .13, 1.46, .18, .8, .62, -.22);
		stroke(.81, 2.28, .12, 1.59, .23, .67, .66, .15);
		stroke(-.42, 2.38, -.07, 1.51, .33, .94, .88, .12);
		stroke(.39, 2.36, .05, 1.58, .24, .86, .72, -.19);
		stroke(.09, 2.57, .02, 1.66, .28, .88, .77, .09);
		for (let i = 0; i < 61; i++) {
			const t = .08 + random() * 1.91, a = i * 2.4, r = (.25 + random() * .78) * Math.min(1, t * 2);
			stroke(sin(a) * r, Math.max(.06, 1.49 * t - .24 * r), r * cos(a), t, .027 + random() * .054, .08 + .2 * random(), .43 + .32 * random(), sin(a) * (.13 + random() * .37));
		}
		geo.setAttribute("source", new three.InstancedBufferAttribute(new Float32Array(origins), 4));
		geo.setAttribute("brush", new three.InstancedBufferAttribute(new Float32Array(brushes), 4));
		geo.instanceCount = origins.length / 4;
		geo.boundingSphere = new three.Sphere(vec(0, 1.82, 0), 3.5);
		return geo;
	}
	function kindle(uniforms, geo) {
		const mesh = new three.Mesh(geo, new three.ShaderMaterial({
			uniforms,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			side: three.DoubleSide,
			forceSinglePass: true,
			vertexShader: header + `
      attribute vec4 source,brush;
      void main(){
        float age=(clock-source.w)/brush.z;
        if(age<=0.||age>=1.){gl_Position=vec4(2.,2.,2.,1.);return;}
        float v=uv.y, seed=brush.z*136.+source.x*7.;
        float spark=1.-step(.1,brush.x);
        float rise=smoothstep(0.,.39,age), lift=smoothstep(.43,1.,age);
        float strength=smoothstep(0.,.19,age)*(1.-smoothstep(.61,1.,age));
        float phase=seed-clock*(8.3+brush.z*2.);
        float height=brush.y*(.16+.84*rise-.57*lift)*(.94+.088*sin(phase));
        float sway=min(1.,height*2.);
        float drift=mix(brush.w*v*v*sway*(.43+.57*rise),brush.w*(age+.13*v),spark);
        float width=min(brush.x*(.26+.74*strength),.46*height);
        float bend=sin(v*(5.9+sin(seed)*1.12)+phase)*(.026+.42*v)
                  +.072*v*sin(v*11.+phase*1.61);
        vec3 p=source.xyz;
        p.x+=drift+.043*sin(seed+clock*5.)*age;
        p.y+=height*v+brush.y*(.09*age+.49*lift)+spark*age*(1.25-.29*age);
        p.z+=.083*sin(seed+v*3.2-clock*4.)*v*sway;
        vec4 mv=modelViewMatrix*vec4(p,1.);
        float scale=length(modelMatrix[0].xyz);
        mv.x+=width*(position.x*1.2+bend)*scale;
        mv.y+=height*v*scale*.56*smoothstep(.57,.98,abs(modelViewMatrix[1].z/scale));
        gl_Position=projectionMatrix*mv;
        data=vec4(seed,strength,spark,age);
        st=vec2(position.x*1.2,v);
      }
    `,
			fragmentShader: header + `
      void main(){
        float seed=data.x, v=st.y, x=st.x;
        vec2 sweep=st*vec2(.36,.64)+vec2(.51*seed,.19*seed-clock*.69);
        vec4 pigment=texture2D(paper,sweep);
        vec4 grain=texture2D(paper,sweep.yx*vec2(.85,1.79));
        float blot=(pigment.r-.5)+.43*(pigment.g-.5);
        float ripple=(grain.r-.5)*.32+.042*(pigment.b-.5);
        float body=sqrt(max(0.,1.-pow(1.-min(1.,v*4.3),2.)))*(1.-v);
        float shoulder=.74*body;
        float d=shoulder-abs(x+ripple)+blot*(.35+.24*v);
        // A second tongue peels away from one side of the brush.
        float fork=.19*body-abs(x-.46*sin(seed)*(.64+.77*v)-ripple)+.36*blot-.77*max(v-.53,0.);
        d=max(d,fork);
        float wet=d+.056*(grain.g-.5);
        float edge=smoothstep(-.034,.008,wet);
        float halo=.44*exp(-3.1*x*x-6.*(v-.34)*(v-.34));
        float cover=smoothstep(0.,.14,v+.056*blot)*(1.-smoothstep(.86,1.,v))*(1.-smoothstep(.93,1.2,abs(x)));
        float stain=detail*(.39*blot+.24*(grain.r-.5)+.17*(grain.g-.5));
        vec3 red=mix(vec3(.91,.013,.14),dye,.36);
        red=mix(vec3(.5,.016,.21),red,smoothstep(-.14,-.043,stain));
        vec3 color=mix(red,vec3(1.,.32,.064),smoothstep(.052,.106,wet+stain));
        color=mix(color,vec3(1.,.69,.09),smoothstep(.153,.201,d+stain-.043*v));
        color=mix(color,vec3(1.,.965,.58),smoothstep(.265,.339,d+.83*stain-.1*v));
        float lace=(1.-smoothstep(.003,.024,abs(wet-.015)))*smoothstep(.43,.68,grain.g);
        color=mix(color,vec3(1.,.94,.76),.93*lace);
        color+=detail*(.27*blot+.136*(pigment.a-.5)+.13*(grain.b-.5));
        color=mix(color,vec3(1.,.76,.25),data.z*.61);
        float alpha=cover*data.y*min(1.,halo+edge*(.73+.37*blot));
        gl_FragColor=vec4(clamp(color,0.,1.),alpha);
        ${output}
      }
    `
		}));
		mesh.renderOrder = 1;
		return mesh;
	}
	function atmosphere(random, uniforms) {
		const plane = new three.PlaneGeometry(2, 2);
		const geo = new three.InstancedBufferGeometry();
		geo.setIndex(plane.index);
		geo.setAttribute("position", plane.attributes.position);
		geo.setAttribute("uv", plane.attributes.uv);
		const array = [];
		const sparkle = sequence(716);
		for (let i = 0; i < POLLEN_COUNT; i++) {
			const kind = i % 13 === 0 ? 1 : i % 9 === 0 ? 2 : i % 4 === 0 ? 3 : 0;
			array.push(kind, random(), random(), random());
			array.push(4, sparkle(), sparkle(), sparkle());
			const light = i % 7 === 0 ? 6 : i % 5 === 0 ? 7 : 5;
			array.push(light, sparkle(), sparkle(), sparkle());
		}
		geo.setAttribute("traits", new three.InstancedBufferAttribute(new Float32Array(array), 4));
		geo.boundingSphere = new three.Sphere(vec(0, 1.8, 0), 4);
		const mesh = new three.Mesh(geo, new three.ShaderMaterial({
			uniforms,
			transparent: true,
			depthWrite: false,
			toneMapped: false,
			vertexShader: header + `
      attribute vec4 traits;
      varying float strength;
      void main(){
        float type=traits.x, seed=traits.y, k=traits.z;
        // Particle travel is independent of the eight-second bloom and flame clock.
        // Offset each stream into its settled distribution before the fade-in.
        if(type>=4.&&(clock<=.87||clock>=7.91)){
          gl_Position=vec4(2.,2.,2.,1.);return;
        }
        float travel=(type==2.||type==3.)?clock:1.25*clock;
        float drift=3.72+.022*travel;
        float pulse=.84*clock+2.15;
        float angle=0.,span;
        vec3 p;
        if(type<4.){
          float t=fract(drift*(.17+.12*k)+traits.w);
          float a=seed*6.283+1.31*t+.19*drift;
          float r=(.48+1.92*k)*(.58+.54*sin(2.4*t));
          p=vec3(r*sin(a),.07+3.9*t+.19*sin(drift*2.+a),r*.79*cos(a));
          span=.046+.076*seed;
          angle=a+drift;
          strength=smoothstep(.0,.18,t)*(1.-smoothstep(.69,1.,t));
          if(type==1.){
            span=.156+.19*k;
            angle=.28*sin(seed*17.+drift);
            strength*=.06+.94*pow(.5+.5*cos(pulse+seed*34.),3.);
            p.y=p.y*.71+.51;
          }else if(type==2.){
            span=.22+.53*k;
            p.z=-.72-abs(p.z)*.7;
            p.y*=.85;
          }else if(type==3.){
            span=.018+.024*seed;
            p.y=3.42*t+.24;
          }
          strength*=smoothstep(.03,.94,clock)*(1.-smoothstep(6.77,8.,clock));
        }else{
          float beat=.5+.5*sin(pulse+k*7.+seed*17.);
          if(type==4.){
            // A longer path around the outside needs a lower angular speed.
            float arc=3.785+.004*travel;
            float band=traits.w<.25?0.:traits.w<.5?.038:traits.w<.75?.47:.78;
            float f=fract((arc-.26)*.207+band);
            float u=fract(seed+.18*arc);
            float a=band*22.+arc*1.78+u*3.5;
            float spread=.029+.16*(1.-u);
            float r=1.51+.51*sin(f*3.14)+.1*cos(a*2.)+spread*sin(51.*k);
            float y=.12+f*3.24+.35*sin(a+.4)+(u-.5)*.67+spread*cos(41.*k+arc*2.);
            p=vec3(sin(a)*r,y,cos(a)*r*.82);
            strength=sin(f*3.14159)*smoothstep(0.,.12,u)*(1.-smoothstep(.86,1.,u))*(.38+.62*beat);
            span=.04+.085*k*k;
          }else{
            float t=fract(drift*(.195+.12*k)+traits.w);
            float side=seed<.5?-1.:1.;
            float a=side*(.65+1.76*fract(seed*2.)+.29*sin(t*4.+k*8.)+.26*t);
            float r=.66+1.62*(1.-(1.-t)*(1.-t))+.34*sin(k*37.);
            float y=.31+3.37*t+.54*sin(seed*67.)+.17*sin(t*6.+seed*42.);
            span=.12+.16*k;
            strength=smoothstep(0.,.21,t)*(1.-smoothstep(.77,1.,t))*(.54+.46*beat);
            if(type==6.){
              angle=.46*sin(drift*1.6+k*21.);
              span=.22+.18*seed;
              strength*=.19+.81*beat*beat;
            }else if(type==7.){
              span=.21+.26*k;
              strength*=.54;
            }
            p=vec3(r*sin(a),y,.83*r*cos(a));
          }
          strength*=smoothstep(.87,2.38,clock)*(1.-smoothstep(6.44,7.91,clock));
        }
        // Only gold flecks and warm highlights accompany the fire. The rose
        // haze and pink lights enter together after the petals have formed.
        float gold=type==2.?0.:type==3.?1.:smoothstep(.72,.88,type<=4.?k:traits.w);
        strength*=mix(gold,1.,roseLight);
        if(strength<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
        vec4 mv=modelViewMatrix*vec4(p,1.);
        vec2 offset=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*position.xy;
        mv.xy+=offset*span*length(modelMatrix[0].xyz)*(.34+.66*strength);
        gl_Position=projectionMatrix*mv;
        data=traits;
        st=position.xy;
      }
    `,
			fragmentShader: header + `
      varying float strength;
      void main(){
        float d=length(st),a=0.;
        vec3 color;
        if(data.x<1.5){
          float glint=exp(-7.*d*d)*.27+exp(-21.*d*d)*.53;
          float star=1.-smoothstep(.03,.122,d);
          if(data.x>.5){
            vec2 q=abs(st)*vec2(1.42,1.);
            star=1.-smoothstep(.015,.052,q.x*q.y*6.+.055*(q.x+q.y));
          }
          color=mix(mix(dye,vec3(1.,.68,.22),data.z),vec3(1.,.98,.81),star);
          a=glint+star;
        }else if(data.x<2.5){
          vec4 ink=texture2D(paper,.32*st+data.yz);
          float wash=d+(ink.r-.5)*.72+.22*ink.g;
          color=mix(vec3(.4,.23,.65),dye,data.z);
          a=.52*(1.-smoothstep(.03,.93,wash))*(.51+ink.g);
        }else if(data.x<3.5){
          color=vec3(1.,.77,.41);
          a=1.-smoothstep(.41,.73,abs(st.x)*1.8+abs(st.y));
        }else{
          vec3 blush=mix(vec3(1.,.14,.5),dye,.37);
          vec3 peach=vec3(1.,.6,.22);
          vec3 warm=vec3(1.,.99,.86);
          vec3 tint=mix(blush,peach,smoothstep(.29,.67,data.w));
          float core=1.-smoothstep(.044,.105,d);
          float halo=.36*exp(-5.7*d*d)+.68*exp(-36.*d*d);
          // The type crosses a varying. Use ranges so subpixel rounding
          // cannot turn a gold fleck into a pink orb for a single frame.
          if(data.x<4.5){
            tint=mix(vec3(1.,.29,.47),peach,.26+.74*data.z);
            core=1.-smoothstep(.058,.166,d);
          }else if(abs(data.x-6.)<.5){
            vec2 q=abs(st)*vec2(1.25,1.);
            core=1.-smoothstep(.018,.061,q.x*q.y*4.5+.072*(q.x+q.y));
          }else if(data.x>6.5){
            core=.2*(1.-smoothstep(.08,.25,d));
            halo=.33*exp(-5.3*d*d)+.16*(1.-smoothstep(.28,.37,d));
          }
          color=mix(tint,warm,clamp(core+.42*exp(-56.*d*d),0.,1.));
          a=core+halo;
        }
        gl_FragColor=vec4(color,min(1.,a*strength*(.54+.54*detail)));
        ${output}
      }
    `
		}));
		mesh.renderOrder = 3;
		return mesh;
	}
	function wash(uniforms, geo) {
		return new three.Mesh(geo, new three.ShaderMaterial({
			uniforms,
			transparent: true,
			side: three.DoubleSide,
			forceSinglePass: true,
			depthWrite: false,
			toneMapped: false,
			vertexShader: header + `
      void main(){
        st=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position.x,.012,position.z,1.);
      }
    `,
			fragmentShader: header + `
      void main(){
        vec2 p=st-.5;
        vec4 ink=texture2D(paper,st*1.29);
        float r=length(p)*2.;
        float front=smoothstep(.04,1.23,clock);
        float stain=r+.32*(ink.r-.43)+.19*(ink.g-.5);
        float alpha=1.-smoothstep(front*.34,front*.74+.02,stain);
        float wave=fract(clock*.44);
        float line=abs(r-.84*wave+.037*(ink.g-.5));
        float ring=(1.-smoothstep(.002,.012,line))*sin(wave*3.14159)*smoothstep(.22,.62,ink.r);
        vec3 tint=mix(vec3(.08,.035,.17),dye,roseLight*(.32*ink.g+.14*step(ink.r,.38)));
        vec3 color=mix(tint,vec3(1.,.67,.29),ring);
        gl_FragColor=vec4(color,max(.81*alpha,ring)*front*(1.-smoothstep(6.51,7.87,clock)));
        ${output}
      }
    `
		}));
	}
	function trailGeometry() {
		const strip = new three.PlaneGeometry(1, 1, 96, 1);
		const geo = new three.InstancedBufferGeometry();
		geo.setIndex(strip.index);
		geo.setAttribute("position", strip.attributes.position);
		geo.setAttribute("uv", strip.attributes.uv);
		geo.setAttribute("offset", new three.InstancedBufferAttribute(new Float32Array([
			0,
			.038,
			.47,
			.78
		]), 1));
		geo.boundingSphere = new three.Sphere(vec(0, 1.7, 0), 3);
		return geo;
	}
	function gilding(uniforms, geo) {
		const mesh = new three.Mesh(geo, new three.ShaderMaterial({
			uniforms,
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide,
			forceSinglePass: true,
			toneMapped: false,
			vertexShader: header + `
      attribute float offset;
      void main(){
        st=uv;
        float f=fract((clock-.26)*.207+offset);
        float a=offset*22.+clock*1.78+uv.x*3.5;
        float r=1.51+.51*sin(f*3.14)+.1*cos(a*2.);
        float h=.12+f*3.24+.35*sin(a+.4)+(uv.x-.5)*.67;
        float w=sin(uv.x*3.14)*(.023+.018*offset);
        data=vec4(f,offset,0.,0.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(sin(a)*r,h+w*position.y,cos(a)*r*.82,1.);
      }
    `,
			fragmentShader: header + `
      void main(){
        float m=sin(st.x*3.14)*sin(data.x*3.14);
        float broken=smoothstep(.12,.58,texture2D(paper,vec2(st.x*1.1,data.y)).g);
        float fade=smoothstep(.41,1.88,clock)*(1.-smoothstep(6.26,7.7,clock));
        float alpha=fade*m*broken*(1.-abs(st.y-.5)*1.54);
        gl_FragColor=vec4(1.,.79,.41,alpha);
        ${output}
      }
    `
		}));
		mesh.renderOrder = 2;
		return mesh;
	}
	let shared;
	function acquireGarden() {
		if (!shared) {
			const random = sequence(20261214);
			shared = {
				paper: makePaper(random),
				garden: surfaces(random),
				seed: Math.floor(random() * 4294967296),
				fire: fireGeometry(),
				trails: trailGeometry(),
				ground: new three.PlaneGeometry(4.7, 4.7).rotateX(-Math.PI / 2),
				users: 0
			};
		}
		shared.users++;
		return shared;
	}
	function createWatercolorRoseEffect(spec, options = {}) {
		const group = new three.Group(), art = new three.Group();
		group.add(art);
		const assets = acquireGarden();
		const random = sequence(assets.seed);
		const uniforms = {
			clock: { value: 0 },
			roseLight: { value: 0 },
			detail: { value: 1 },
			dye: { value: new three.Color() },
			paper: { value: assets.paper }
		};
		const params = {
			vertexShader: vertex,
			fragmentShader: fragment,
			uniforms,
			side: three.DoubleSide,
			toneMapped: false
		};
		const rose = new three.Mesh(assets.garden, new three.ShaderMaterial(params));
		const open = new three.Mesh(assets.garden, new three.ShaderMaterial({
			...params,
			defines: { ROSE_OPEN: 1 }
		}));
		const dust = atmosphere(random, uniforms);
		const fire = kindle(uniforms, assets.fire);
		const ground = wash(uniforms, assets.ground), trails = gilding(uniforms, assets.trails);
		art.add(rose, ground, trails, dust, fire, open);
		for (const child of art.children) child.material.onBeforeCompile = configureOutput;
		const settings = normalizeRoseOptions(options);
		const lifecycle = spec?.lifecycle ?? {
			start: 2.2,
			end: 1.7
		};
		let time = 0, disposed = false;
		function seek(seconds) {
			if (disposed || !Number.isFinite(seconds)) return;
			time = uniforms.clock.value = Math.max(0, Math.min(DURATION, seconds));
			uniforms.roseLight.value = three.MathUtils.smoothstep(time, lifecycle.start, lifecycle.start + .95);
			group.visible = time < DURATION;
			open.visible = time >= 2.8 && time <= 6.29;
			rose.visible = !open.visible && time < 7.68;
			trails.visible = time > .41 && time < 7.7;
			ground.visible = time > .04 && time < 7.87;
			dust.visible = time > .03;
			fire.visible = time < 2.8;
		}
		function setOptions(next = {}) {
			if (disposed) return;
			Object.assign(settings, normalizeRoseOptions({
				...settings,
				...next
			}));
			dust.geometry.instanceCount = Math.round(settings.density * CAPACITY);
			art.scale.setScalar(settings.size);
			uniforms.detail.value = settings.detail;
			uniforms.dye.value.set(settings.color).convertLinearToSRGB();
		}
		setOptions();
		seek(0);
		return {
			group,
			settings,
			lifecycle,
			duration: DURATION,
			seek,
			setOptions,
			get elapsed() {
				return time;
			},
			get phase() {
				return time >= DURATION ? "finished" : time >= DURATION - lifecycle.end ? "ending" : time >= lifecycle.start ? "active" : "starting";
			},
			get finished() {
				return time >= DURATION;
			},
			get particleCount() {
				return Math.round(CAPACITY * settings.density);
			},
			update(delta) {
				if (delta > 0 && Number.isFinite(delta)) seek(time + delta * settings.speed);
			},
			reset() {
				seek(0);
			},
			dispose() {
				if (disposed) return;
				seek(DURATION);
				disposed = true;
				group.removeFromParent();
				dust.geometry.dispose();
				for (const child of art.children) child.material.dispose();
				if (--assets.users === 0) {
					assets.paper.dispose();
					assets.garden.dispose();
					assets.ground.dispose();
					assets.trails.dispose();
					assets.fire.dispose();
					shared = void 0;
				}
				art.clear();
				group.clear();
			}
		};
	}

//#endregion
exports.createWatercolorRoseEffect = createWatercolorRoseEffect;
exports.normalizeRoseOptions = normalizeRoseOptions;
return exports;
}
