// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (arcane-arrow-rain-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	const ARCANE_ARROW_RAIN = Object.freeze({
		duration: 6.5,
		defaultQuantity: 64,
		maxQuantity: 128,
		radius: 3,
		height: 6.5,
		rainStart: 1.17,
		flight: .085,
		landingSparkLife: .29,
		hold: 2.5,
		dissolve: .7,
		detonateAt: 5.125,
		sigilRelease: .52,
		burstLife: .85,
		shardLife: .975,
		spreadWindow: 1.43,
		groundHold: 3,
		groundFade: .4,
		arrowLength: 1.24,
		arrowHeadLength: .34 * (2 / 3),
		penetration: .055
	});
	const A = ARCANE_ARROW_RAIN;
	const F = (value) => {
		const s = String(value);
		return s.includes(".") ? s : s + ".0";
	};
	function arRandomValues(seed) {
		const values = new Float64Array(A.maxQuantity * 4);
		let state = seed >>> 0;
		for (let i = 0; i < values.length; i++) {
			state = Math.imul(state, 1664525) + 1013904223 >>> 0;
			values[i] = state / 4294967296;
		}
		return values;
	}
	function arConfigureArrow(values, slot, quantity, spread, out) {
		const k = slot * 4;
		const a = values[k], c = values[k + 2], d = values[k + 3];
		const angle = slot * 2.399963229728653 + (a - .5) * .5;
		const radial = quantity > 1 ? Math.sqrt((slot + .5) / quantity) : 0;
		const endRadius = A.radius * radial * spread;
		const birth = A.spreadWindow * slot / Math.max(1, quantity - 1);
		const tilt = (c - .5) * .12;
		const tiltAngle = d * Math.PI * 2;
		out.slot = slot;
		out.birth = A.rainStart + birth;
		out.end[0] = Math.cos(angle) * endRadius;
		out.end[1] = 0;
		out.end[2] = Math.sin(angle) * endRadius;
		out.start[0] = out.end[0] + Math.cos(tiltAngle) * tilt * A.height;
		out.start[1] = A.height + (c - .5) * .5;
		out.start[2] = out.end[2] + Math.sin(tiltAngle) * tilt * A.height;
		out.length = Math.hypot(out.start[0] - out.end[0], out.start[1] - out.end[1], out.start[2] - out.end[2]);
		out.seed = a;
		out.active = true;
		return out;
	}
	function arcaneArrowLayout(seed, quantity = A.defaultQuantity, spread = 1) {
		quantity = Math.max(1, Math.min(A.maxQuantity, Math.round(Number.isFinite(quantity) ? quantity : A.defaultQuantity)));
		spread = Math.max(.5, Math.min(2, Number.isFinite(spread) ? spread : 1));
		const values = arRandomValues(seed);
		const arrows = [];
		for (let slot = 0; slot < quantity; slot++) arrows.push(arConfigureArrow(values, slot, quantity, spread, {
			start: [
				0,
				0,
				0
			],
			end: [
				0,
				0,
				0
			]
		}));
		return arrows;
	}
	function buildArcaneArrowRainEffect({ THREE, spec, cap, uniforms, geometries, animated, mesh, instanced, shader, output }) {
		if (spec.id !== "arcane-arrow-rain") return false;
		const accentUniforms = { uInlay: { value: new THREE.Color() } };
		const motionPreference = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
		const maxArrows = A.maxQuantity;
		const randomValues = arRandomValues(spec.seed);
		const layout = arcaneArrowLayout(spec.seed, maxArrows, 1);
		const arMotion = `
    float arPenetration(float age){float t=clamp((age-${F(A.flight)})/0.08,0.0,1.0);return ${F(A.penetration)}*(1.0-pow(1.0-t,3.0));}
    float arTipDistance(float age,float span){return pow(clamp(age/${F(A.flight)},0.0,1.0),1.6)*span+arPenetration(age);}
  `;
		function arInstances(base, maximum) {
			const geometry = new THREE.InstancedBufferGeometry();
			if (base.index) geometry.setIndex(base.index.clone());
			for (const [key, value] of Object.entries(base.attributes)) geometry.setAttribute(key, value.clone());
			base.dispose();
			geometry.setAttribute("aStart", new THREE.InstancedBufferAttribute(new Float32Array(maximum * 3), 3));
			geometry.setAttribute("aEnd", new THREE.InstancedBufferAttribute(new Float32Array(maximum * 3), 3));
			geometry.setAttribute("aTime", new THREE.InstancedBufferAttribute(new Float32Array(maximum * 2), 2));
			geometry.instanceCount = 0;
			return geometry;
		}
		function arArrowGeometry() {
			const parts = [];
			const head = new THREE.ConeGeometry(.135, .62, 4, 1);
			head.rotateX(Math.PI).translate(0, -.05, 0);
			parts.push([head, 1]);
			parts.push([new THREE.ConeGeometry(.135, .22, 4, 1).translate(0, .37, 0), 1]);
			parts.push([new THREE.CylinderGeometry(.032, .046, 1.66, 6, 1).translate(0, 1.08, 0), 0]);
			parts.push([new THREE.CylinderGeometry(.072, .072, .08, 6, 1).translate(0, .44, 0), 2]);
			for (let i = 0; i < 3; i++) {
				const fin = new THREE.BoxGeometry(.018, .52, .16);
				const pos = fin.attributes.position;
				for (let v = 0; v < pos.count; v++) if (pos.getZ(v) > 0) pos.setY(v, pos.getY(v) + .18);
				fin.computeVertexNormals();
				fin.translate(0, 1.62, .09).rotateY(i * Math.PI * 2 / 3);
				parts.push([fin, 2]);
			}
			const positions = [], normals = [], partIds = [], indices = [];
			const profileTip = -.36;
			const scale = A.arrowLength / 2.42;
			for (const [part, id] of parts) {
				const base = partIds.length;
				const { position, normal } = part.attributes;
				for (let i = 0; i < position.count; i++) {
					positions.push(position.getX(i) * scale, (position.getY(i) - profileTip) * scale - A.arrowHeadLength, position.getZ(i) * scale);
					normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
					partIds.push(id);
				}
				for (const index of part.index.array) indices.push(base + index);
				part.dispose();
			}
			const geometry = new THREE.BufferGeometry();
			geometry.setIndex(indices);
			geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
			geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
			geometry.setAttribute("aPartId", new THREE.Float32BufferAttribute(partIds, 1));
			return geometry;
		}
		const arrowGeometry = arInstances(arArrowGeometry(), maxArrows);
		const arrowVertex = `${arMotion}
    attribute vec3 aStart,aEnd;attribute vec2 aTime;attribute float aPartId;uniform float uTime;
    varying vec3 vNormal,vViewPosition,vLocal;varying float vAge,vAlive,vSeed,vHeat,vPart;
    void main(){
      float age=uTime-aTime.x;
      vec3 delta=aEnd-aStart;float span=length(delta);vec3 forward=delta/span;
      vec3 right=normalize(cross(forward,vec3(0.0,1.0,0.0)));
      if(length(right)<0.001)right=vec3(1.0,0.0,0.0);
      vec3 side=normalize(cross(right,forward));
      float tip=arTipDistance(age,span);
      // arTipDistance already adds the shallow penetration to the travel, so the
      // contact offset only cancels the tip vertex's own -Y extent (no double pen).
      float contactOffset=-${F(A.arrowHeadLength)}*forward.y;
      // The model's -Y tip sits at the traveling tip; body extends backward.
      vec3 local=aStart+forward*tip+right*position.x+forward*(-position.y)+side*position.z+vec3(0.0,contactOffset,0.0);
      vLocal=local;vPart=aPartId;
      vNormal=normalize(normalMatrix*(right*normal.x+forward*(-normal.y)+side*normal.z));
      vec4 view=modelViewMatrix*vec4(local*uSize,1.0);vViewPosition=-view.xyz;
      vAge=age;vSeed=aTime.y;
      vHeat=1.0-clamp(age/${F(A.flight)},0.0,1.0);
      vAlive=step(0.0,age);
      gl_Position=projectionMatrix*view;
    }`;
		const arrowMaterial = shader(`
    uniform vec3 uColor,uInlay;
    varying vec3 vNormal,vViewPosition,vLocal;varying float vAge,vAlive,vSeed,vHeat,vPart;
    void main(){
      if(vAlive<0.5||vLocal.y<0.0)discard;
      vec3 n=normalize(vNormal);
      vec3 viewDirection=isOrthographic?vec3(0.0,0.0,1.0):normalize(vViewPosition);
      vec3 light=normalize(vec3(-0.35,0.8,0.65));
      float diffuse=clamp(dot(n,light)*0.65+0.35,0.0,1.0);
      float shine=pow(max(0.0,dot(n,normalize(light+viewDirection))),38.0);
      // Arcane body: selected tint with a bright core and flowing energy.
      vec3 body=uColor*mix(0.20,0.76,smoothstep(0.13,0.82,diffuse));
      body+=uColor*shine*0.30;
      float flow=0.5+0.5*sin(vLocal.y*26.0-vAge*9.0+vSeed*6.283185);
      body+=uColor*pow(flow,5.0)*0.35*min(uDetail,1.4);
      // Fresnel rim so the slender body reads as glowing energy, not a stick.
      float rim=pow(1.0-abs(dot(n,viewDirection)),2.0);
      body+=uColor*1.2*rim*0.8;
      // Hot tip while falling; cools once embedded.
      float tipHeat=exp(-max(0.0,vLocal.y)*6.0)*vHeat;
      body+=uColor*tipHeat*1.3;
      // Embedded arrows keep a steady arcane glow so the standing shaft and
      // fletching read clearly against the ground for the whole hold.
      float embedded=1.0-vHeat;
      float pulse=0.75+0.25*sin(vAge*3.0+vSeed*6.283185);
      body+=uColor*embedded*0.55*pulse;

      // The shaft carries the arcane tint; the faceted head, collar and
      // fletching use the same pale gold inlay as the casting seal by default.
      float band=smoothstep(.31,.43,diffuse);
      vec3 shaft=body*.72;
      vec3 head=uInlay*(.24+.50*band+.28*rim+.34*shine+.44*vHeat);
      vec3 trim=uInlay*(.42+.30*band+.18*rim+.25*shine);
      body=vPart<.5?shaft:(vPart<1.5?head:trim);
      gl_FragColor=vec4(body/max(.8,max(body.r,max(body.g,body.b))),1.0);
      ${output}
    }`, arrowVertex, accentUniforms, false);
		arrowMaterial.transparent = false;
		arrowMaterial.depthWrite = true;
		arrowMaterial.side = THREE.DoubleSide;
		arrowMaterial.userData.ownLifecycle = true;
		const arrows = mesh(arrowGeometry, arrowMaterial, 1);
		arrows.name = "arcane-arrow-bodies";
		const coreGeometry = arInstances(new THREE.PlaneGeometry(1, 1), maxArrows);
		const coreVertex = `${arMotion}
    attribute vec3 aStart,aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vUv;varying float vFade;
    void main(){
      float age=uTime-aTime.x;
      vec3 delta=aEnd-aStart;float span=length(delta);vec3 forward=delta/span;
      float tip=arTipDistance(age,span);
      vec3 center=aStart+forward*tip;
      vec4 view=modelViewMatrix*vec4(center*uSize,1.0);
      float scale=0.34*(1.0-smoothstep(${F(A.flight)},${F(A.flight)}+0.1,age));
      view.xy+=position.xy*scale*uSize*length(modelViewMatrix[0].xyz);
      vUv=uv;
      vFade=step(0.0,age)*(1.0-smoothstep(${F(A.flight)},${F(A.flight)}+0.1,age));
      gl_Position=vFade<=0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*view;
    }`;
		const coreMaterial = shader(`
    uniform vec3 uInlay;varying vec2 vUv;varying float vFade;
    void main(){
      if(vFade<=0.0)discard;
      vec2 q=vUv*2.0-1.0;float r=length(q);
      float core=exp(-r*r*26.0);
      float halo=exp(-r*r*6.0)*0.5;
      float alpha=(core+halo)*vFade;
      if(alpha<0.004)discard;
      vec3 color=uInlay*(.7+.3*core);
      gl_FragColor=vec4(color*2.0,alpha);
      ${output}
    }`, coreVertex, accentUniforms, true);
		coreMaterial.userData.ownLifecycle = true;
		const cores = mesh(coreGeometry, coreMaterial, 3);
		cores.name = "arcane-arrow-tip-cores";
		const contactSparkGeometry = arInstances(new THREE.PlaneGeometry(2, 2), maxArrows);
		const contactSparkVertex = `
    attribute vec3 aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vP;varying float vT,vSeed;
    void main(){
      float age=uTime-aTime.x-${F(A.flight)};
      vT=clamp(age/${F(A.landingSparkLife)},0.0,1.0);vSeed=aTime.y;
      vP=vec2(position.x,position.y*.66+.48);
      vec4 view=modelViewMatrix*vec4(aEnd*uSize,1.0);
      view.xy+=vP*1.05*uSize*length(modelViewMatrix[0].xyz);
      gl_Position=(age<0.0||vT>=1.0)?vec4(2.0,2.0,2.0,1.0):projectionMatrix*view;
    }`;
		const contactSparkMaterial = shader(`
    uniform vec3 uColor,uInlay;varying vec2 vP;varying float vT,vSeed;
    void main(){
      float sparks=0.0;
      for(int j=0;j<7;j++){
        float i=float(j),h=fract(sin(i*17.17+vSeed*8.91)*4375.3);
        float a=.25+(i+.55*h)*.395;
        vec2 vel=vec2(cos(a),sin(a))*(.58+.36*h);
        vec2 center=vel*(1.0-pow(1.0-vT,2.2));
        vec2 axis=normalize(vel);
        vec2 d=vP-center;float along=dot(d,axis),across=abs(dot(d,vec2(-axis.y,axis.x)));
        float shape=abs(along)/.145+across/(.012+.014*h);
        sparks=max(sparks,1.0-smoothstep(.68,1.08,shape));
      }
      float alpha=sparks*(1.0-smoothstep(.48,1.0,vT));
      if(alpha<.012)discard;
      gl_FragColor=vec4(mix(uColor,uInlay,.85)*1.65,alpha);
      ${output}
    }`, contactSparkVertex, accentUniforms, true);
		contactSparkMaterial.userData.ownLifecycle = true;
		const contactSparks = mesh(contactSparkGeometry, contactSparkMaterial, 3);
		contactSparks.name = "arcane-arrow-contact-sparks";
		function arCrackGeometry() {
			const positions = [], uvs = [], indices = [];
			let state = spec.seed >>> 0;
			const random = () => {
				state = Math.imul(state, 1664525) + 1013904223 >>> 0;
				return state / 4294967296;
			};
			function strip(a, b, width, r0, r1) {
				const dx = b[0] - a[0], dz = b[1] - a[1];
				const len = Math.hypot(dx, dz) || 1;
				const nx = -dz / len, nz = dx / len;
				const v = [
					[
						a[0] + nx * width,
						a[1] + nz * width,
						-1,
						r0
					],
					[
						a[0] - nx * width,
						a[1] - nz * width,
						1,
						r0
					],
					[
						b[0] + nx * width * .55,
						b[1] + nz * width * .55,
						-1,
						r1
					],
					[
						b[0] - nx * width * .55,
						b[1] - nz * width * .55,
						1,
						r1
					]
				];
				const base = positions.length / 3;
				for (const [x, z, u, vv] of v) {
					positions.push(x, .012, z);
					uvs.push(u, vv);
				}
				indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
			}
			for (let ray = 0; ray < 6; ray++) {
				const angle = ray * Math.PI / 3 + (random() - .5) * .4;
				const reach = .7 + random() * .3;
				let previous = [0, 0];
				for (let segment = 1; segment <= 5; segment++) {
					const radius = segment / 5 * reach;
					const turn = angle + (random() - .5) * .4;
					const next = [Math.cos(turn) * radius, Math.sin(turn) * radius];
					strip(previous, next, .03 * (1 - segment / 7), (segment - 1) / 5, segment / 5);
					if (segment === 2 || segment === 4) {
						const fork = turn + (random() > .5 ? 1 : -1) * (.5 + random() * .5);
						const length = .12 + random() * .12;
						strip(next, [next[0] + Math.cos(fork) * length, next[1] + Math.sin(fork) * length], .012, segment / 5, Math.min(1, segment / 5 + .22));
					}
					previous = next;
				}
			}
			const g = new THREE.BufferGeometry();
			g.setIndex(indices);
			g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
			g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
			return g;
		}
		const crackGeometry = arInstances(arCrackGeometry(), maxArrows);
		const crackTransform = `
    vec2 arCrackPoint(vec2 q,float seed){
      float radius=length(q),angle=seed*6.283185;
      q*=0.88+0.12*sin((radius>0.0?atan(q.y,q.x):0.0)*3.0+seed*37.0+radius*4.0);
      return mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*q;
    }`;
		const crackVertex = `${crackTransform}
    attribute vec3 aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vCrack;varying float vAge;
    void main(){
      vec2 q=arCrackPoint(position.xz,aTime.y);
      vec3 p=aEnd+vec3(q.x,position.y,q.y);
      vCrack=uv;vAge=uTime-aTime.x;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);
    }`;
		const crackMaterial = shader(`
    uniform vec3 uColor;varying vec2 vCrack;varying float vAge;
    void main(){
      float reveal=smoothstep(vCrack.y*0.15,vCrack.y*0.15+0.03,vAge-${F(A.flight)});
      float fade=1.0-smoothstep(${F(A.flight)}+${F(A.groundHold)},${F(A.flight)}+${F(A.groundHold)}+${F(A.groundFade)},vAge);
      float edge=1.0-smoothstep(0.72,1.0,abs(vCrack.x));
      float alpha=reveal*fade*edge;
      if(alpha<0.004)discard;
      float core=1.0-smoothstep(0.08,0.72,abs(vCrack.x));
      vec3 color=uColor*mix(.75,1.5,core);
      gl_FragColor=vec4(color,alpha);
      ${output}
    }`, crackVertex, {}, true);
		crackMaterial.userData.ownLifecycle = true;
		const cracks = mesh(crackGeometry, crackMaterial, 0);
		cracks.name = "arcane-arrow-ground-cracks";
		const crackGlowVertex = `${crackTransform}
    attribute vec3 aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vGlow;varying float vAge;
    void main(){
      // Reuse the crack quad positions but widen them into a soft band.
      vec2 q=arCrackPoint(position.xz*1.6,aTime.y);
      vec3 p=aEnd+vec3(q.x,0.014,q.y);
      vGlow=uv;vAge=uTime-aTime.x;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);
    }`;
		const crackGlowMaterial = shader(`
    uniform vec3 uColor;varying vec2 vGlow;varying float vAge;
    void main(){
      float reveal=smoothstep(vGlow.y*0.15,vGlow.y*0.15+0.03,vAge-${F(A.flight)});
      float fade=1.0-smoothstep(${F(A.flight)}+${F(A.groundHold)},${F(A.flight)}+${F(A.groundHold)}+${F(A.groundFade)},vAge);
      float band=exp(-pow(abs(vGlow.x)*2.2,2.0));
      float alpha=band*reveal*fade*0.35*min(uDetail,1.5);
      if(alpha<0.002)discard;
      gl_FragColor=vec4(uColor*1.65,alpha);
      ${output}
    }`, crackGlowVertex, {}, true);
		crackGlowMaterial.userData.ownLifecycle = true;
		const crackGlow = mesh(crackGeometry, crackGlowMaterial, -1);
		crackGlow.name = "arcane-arrow-crack-glow";
		const socketGeometry = arInstances(new THREE.PlaneGeometry(1, 1), maxArrows);
		const socketVertex = `
    attribute vec3 aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vUv;varying float vFade;
    void main(){
      float age=uTime-aTime.x-${F(A.flight)};
      float appear=smoothstep(0.0,0.08,age);
      float fade=1.0-smoothstep(${F(A.hold)}+${F(A.dissolve)}+0.6,${F(A.hold)}+${F(A.dissolve)}+1.0,age);
      vec3 p=aEnd+vec3(0.0,0.02,0.0);
      vec4 view=modelViewMatrix*vec4(p*uSize,1.0);
      float scale=0.30;
      view.xy+=position.xy*scale*uSize*length(modelViewMatrix[0].xyz);
      vUv=uv;vFade=appear*fade;
      gl_Position=vFade<=0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*view;
    }`;
		const socketMaterial = shader(`
    uniform vec3 uColor;varying vec2 vUv;varying float vFade;
    void main(){
      if(vFade<=0.0)discard;
      vec2 q=vUv*2.0-1.0;float r=length(q);
      float core=exp(-r*r*20.0);
      float halo=exp(-r*r*5.0)*0.4;
      float alpha=(core+halo)*vFade*0.8;
      if(alpha<0.004)discard;
      vec3 color=uColor*(.7+.3*core);
      gl_FragColor=vec4(color*1.3,alpha);
      ${output}
    }`, socketVertex, {}, true);
		socketMaterial.userData.ownLifecycle = true;
		const sockets = mesh(socketGeometry, socketMaterial, 0);
		sockets.name = "arcane-arrow-socket-glow";
		const moteVertex = `
    attribute vec4 seed;attribute vec3 aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vUv;varying float vFade;
    void main(){
      float contact=uTime-aTime.x-${F(A.flight)};
      float delay=seed.z*0.5;
      float life=1.4;
      float elapsed=contact-delay;
      float cycle=floor(max(elapsed,0.0)/life);
      float age=elapsed-cycle*life;
      float drift=max(age,0.0);
      float angle=seed.w*6.283185;
      vec3 p=aEnd+vec3(cos(angle)*0.12,0.05+drift*(0.5+seed.y*0.4),sin(angle)*0.12);
      vFade=step(0.0,elapsed)*smoothstep(0.0,0.15,age)*(1.0-smoothstep(1.0,1.4,age));
      float scale=0.05+seed.y*0.04;
      vec4 view=modelViewMatrix*vec4(p*uSize,1.0);
      view.xy+=position.xy*scale*uSize*length(modelViewMatrix[0].xyz);
      vUv=uv;gl_Position=vFade<=0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*view;
    }`;
		const moteMaterial = shader(`
    uniform vec3 uColor;varying vec2 vUv;varying float vFade;
    void main(){
      if(vFade<=0.0)discard;
      vec2 q=vUv*2.0-1.0;float r=length(q);
      float alpha=exp(-r*r*8.0)*vFade*min(uDetail,1.4);
      if(alpha<0.004)discard;
      gl_FragColor=vec4(uColor*1.4,alpha);
      ${output}
    }`, moteVertex, {}, true);
		moteMaterial.userData.ownLifecycle = true;
		const motes = instanced(new THREE.PlaneGeometry(1, 1), cap, .5, moteMaterial, 4);
		motes.name = "arcane-arrow-rising-motes";
		const sparkVertex = `
    attribute vec4 seed;attribute vec3 aStart,aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vUv;varying float vFade;
    void main(){
      float age=uTime-aTime.x-seed.z*0.3;
      vec3 delta=aEnd-aStart;float span=length(delta);vec3 forward=delta/span;
      vec3 right=normalize(cross(forward,vec3(0.0,1.0,0.0)));
      if(length(right)<0.001)right=vec3(1.0,0.0,0.0);
      vec3 side=normalize(cross(right,forward));
      float travel=pow(clamp(age/${F(A.flight)},0.0,1.0),1.6);
      float offset=(seed.y-0.5)*0.3;
      vec3 center=aStart+forward*(travel*span)+right*offset+side*(seed.w-0.5)*0.3;
      vec4 view=modelViewMatrix*vec4(center*uSize,1.0);
      vec3 dirView=mat3(modelViewMatrix)*forward;
      vec2 heading=length(dirView.xy)>0.0001?normalize(dirView.xy):vec2(0.0,1.0);
      vec2 lateral=vec2(heading.y,-heading.x);
      float scale=0.16;
      view.xy+=(lateral*position.x*0.3+heading*position.y)*scale*uSize*length(modelViewMatrix[0].xyz);
      vUv=uv;
      vFade=step(0.0,age)*(1.0-smoothstep(${F(A.flight)}*0.7,${F(A.flight)},age));
      gl_Position=vFade<=0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*view;
    }`;
		const sparkMaterial = shader(`
    uniform vec3 uColor;varying vec2 vUv;varying float vFade;
    void main(){
      if(vFade<=0.0)discard;
      float across=abs(vUv.x*2.0-1.0);
      float along=1.0-vUv.y;
      float alpha=exp(-across*across*14.0)*pow(along,1.5)*vFade*min(uDetail,1.4);
      if(alpha<0.004)discard;
      gl_FragColor=vec4(uColor*(.8+.2*along)*1.4,alpha);
      ${output}
    }`, sparkVertex, {}, true);
		sparkMaterial.userData.ownLifecycle = true;
		const sparks = instanced(new THREE.PlaneGeometry(1, 1), cap, .3, sparkMaterial, 4);
		sparks.name = "arcane-arrow-falling-sparks";
		const sigilGeometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2, 2));
		sigilGeometry.setAttribute("aCardinal", new THREE.InstancedBufferAttribute(new Float32Array([
			1,
			0,
			-1,
			0,
			0,
			1,
			0,
			-1
		]), 2));
		const fusionClock = { value: 0 };
		const sigilVertex = `
    uniform float uTime,uFusionClock;attribute vec2 aCardinal;
    varying vec2 vUv;varying float vFade;
    void main(){
      float approach=1.0-smoothstep(.05,.78,uFusionClock);
      float radius=3.65*1.23*mix(.30,1.0,smoothstep(.55,1.0,uFusionClock));
      float release=smoothstep(${F(A.detonateAt)},${F(A.detonateAt + A.sigilRelease)},uTime);
      vec2 xz=aCardinal*3.10*approach+position.xy*radius*(1.0+.38*release);
      float secondary=smoothstep(0.0,.25,approach);
      vFade=(1.0-release)*(aCardinal.x>.5?1.0:secondary);
      vUv=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(vec3(xz.x,.015,xz.y)*uSize,1.0);
    }`;
		const sigilMaterial = shader(`
    uniform vec3 uColor,uInlay;uniform float uTime;varying vec2 vUv;varying float vFade;
    // Segment distance for the engraved outer ring.
    float segment(vec2 p,vec2 a,vec2 b){
      vec2 v=b-a;return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.0,1.0));
    }
    // A hollow diamond hub and four split lance heads, on the same cardinal axes as the four major crowns.
    float crest(vec2 uv){
      vec2 f=abs(uv);
      vec2 k=vec2(max(f.x,f.y),min(f.x,f.y));
      float hub=abs(k.x+k.y-.120)*.7071-.011;
      // A bevelled spear silhouette with a long kite-shaped cutout.
      float blade=max(max((.124-k.x)*.62+k.y*.78,
                          (k.x-.444)*.19+k.y*.98),-k.x);
      float slit=max((.177-k.x)*.45+k.y*.89,(k.x-.348)*.14+k.y*.99);
      blade=max(blade,-slit);
      float arc=max(abs(length(k)-.274)-.008,max(.078-k.y,k.y-.154));
      float shard=abs(k.x+k.y-.316)+2.8*(k.x-k.y)-.052;
      return min(min(hub,blade),min(arc,shard));
    }
    void main(){
      float r=length(vUv);
      if(r>0.997)discard;
      float d,accent;
      if(r<0.50){
        d=crest(vUv);accent=1.0;
      }else{
        float a=atan(vUv.y,vUv.x), turn=6.2831853;
        // Concentric rails, a woven band and engraved angular runes.
        d=min(abs(r-.706)-.006,abs(r-.814)-.009);
        d=min(d,abs(r-.864)-.006);
        d=min(d,abs(r-(.757+.029*sin(12.0*a)))-.004);
        d=min(d,abs(r-(.757-.029*sin(12.0*a)))-.004);
        float glyphAngle=mod(a+turn/96.0,turn/48.0)-turn/96.0;
        vec2 g=vec2(r*sin(glyphAngle),r-.838);
        d=min(d,segment(g,vec2(-.022,-.013),vec2(.002,.012))-.0045);
        d=min(d,segment(g,vec2(.002,.012),vec2(.021,-.002))-.0045);
        // Sixteen kites interrupt the rims; every fourth grows into an inlaid crown.
        float sector=floor(a/(turn/16.0)+.5);
        float phi=a-sector*(turn/16.0);
        float major=1.0-step(.1,mod(sector,4.0));
        float medium=1.0-step(.1,mod(sector,2.0));
        vec2 k=vec2(r*cos(phi),abs(r*sin(phi)));
        float tip=.882+.045*medium+.058*major, root=.707-.063*medium-.095*major;
        float crown=segment(k,vec2(root,0),vec2(.777,.052+.022*major));
        crown=min(crown,segment(k,vec2(.777,.052+.022*major),vec2(tip,0)));
        crown=min(crown,segment(k,vec2(root+.048,0),vec2(.795,.029)));
        crown=min(crown,segment(k,vec2(.795,.029),vec2(tip-.035,0)));
        float barb=segment(k,vec2(.78,.039),vec2(.852,.075));
        barb=min(barb,segment(k,vec2(.852,.075),vec2(.818,.021)));
        crown=min(crown,barb+.10*(1.0-medium))-.009;
        float ornament=1.0-smoothstep(0.0,.022,crown);
        d=min(d,crown);
        accent=ornament*major;
      }
      float aa=max(.001,.52*fwidth(d)),ink=1.0-smoothstep(-aa,aa,d);
      float glow=.30*exp(-max(d,0.0)*100.0);
      vec3 tint=mix(uColor*.78,uInlay,accent);
      float alpha=max(ink,glow)*vFade*min(uDetail,1.4);
      if(alpha<.005)discard;
      gl_FragColor=vec4(tint*(.90+.10*ink),alpha);
      ${output}
    }`, sigilVertex, {
			...accentUniforms,
			uFusionClock: fusionClock
		}, true);
		sigilMaterial.userData.ownLifecycle = true;
		const sigil = mesh(sigilGeometry, sigilMaterial, 0);
		sigil.name = "arcane-arrow-casting-sigil";
		const dustMaterial = shader(`
    uniform vec3 uColor;varying vec2 vUv;varying float vFade;
    void main(){
      if(vFade<=0.0)discard;
      vec2 q=vUv*2.0-1.0;float r=length(q);
      float alpha=exp(-r*r*7.0)*vFade*0.5*min(uDetail,1.4);
      if(alpha<0.004)discard;
      gl_FragColor=vec4(uColor*1.2,alpha);
      ${output}
    }`, `
    attribute vec4 seed;uniform float uTime;
    varying vec2 vUv;varying float vFade;
    void main(){
      float angle=seed.x*6.283185+uTime*0.1;
      float radius=0.5+seed.y*2.8;
      float y=0.3+seed.z*4.5+sin(uTime*0.5+seed.w*6.283185)*0.2;
      vec3 p=vec3(cos(angle)*radius,y,sin(angle)*radius);
      float appear=smoothstep(0.0,0.4,uTime);
      float fade=1.0-smoothstep(3.6,4.4,uTime);
      vec4 view=modelViewMatrix*vec4(p*uSize,1.0);
      float scale=0.04+seed.w*0.03;
      view.xy+=position.xy*scale*uSize*length(modelViewMatrix[0].xyz);
      vUv=uv;vFade=appear*fade*(0.4+0.6*sin(uTime*2.0+seed.x*20.0)*0.5+0.3);
      gl_Position=vFade<=0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*view;
    }`, {}, true);
		dustMaterial.userData.ownLifecycle = true;
		const dust = instanced(new THREE.PlaneGeometry(1, 1), cap, .2, dustMaterial, 4);
		dust.name = "arcane-arrow-ambient-dust";
		const chipVertex = `
    attribute vec4 seed;attribute vec3 aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vUv;varying float vFade,vHeat;
    void main(){
      float age=uTime-${F(A.detonateAt)};
      float t=max(age,0.0);
      float angle=seed.x*6.283185;
      float radius=mix(0.8,1.9,seed.y);
      float progress=(1.0-exp(-3.0*t))/(1.0-exp(-3.0*0.5));
      vec3 p=aEnd+vec3(cos(angle)*radius*progress,0.16+(1.7+3.0*seed.z)*t-4.0*t*t,sin(angle)*radius*progress);
      vFade=step(0.0,age)*(1.0-smoothstep(0.35,0.5,age));
      vHeat=1.0-clamp(t/0.3,0.0,1.0);
      float scale=mix(0.09,0.20,seed.y);
      float spin=angle+t*mix(8.0,17.0,seed.z);
      vec2 direction=vec2(cos(spin),sin(spin));
      vec4 view=modelViewMatrix*vec4(p*uSize,1.0);
      vec2 offset=(direction*position.y+vec2(-direction.y,direction.x)*position.x*0.7)*scale;
      view.xy+=offset*uSize*length(modelViewMatrix[0].xyz);
      vUv=uv;gl_Position=vFade<=0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*view;
    }`;
		const salvoUniforms = { uSalvoColor: { value: new THREE.Color() } };
		const presetTint = new THREE.Color(spec.color);
		const previousTint = new THREE.Color(-1, -1, -1);
		const hsl = {
			h: 0,
			s: 0,
			l: 0
		};
		function syncPalette() {
			const tint = uniforms.uColor.value;
			if (previousTint.equals(tint)) return;
			previousTint.copy(tint);
			tint.getHSL(hsl, THREE.SRGBColorSpace);
			const inlay = accentUniforms.uInlay.value;
			if (hsl.s === 0) inlay.copy(tint);
			else inlay.setHSL((hsl.h + .35) % 1, hsl.s * .76, .62 + hsl.l * .16, THREE.SRGBColorSpace);
			const salvo = salvoUniforms.uSalvoColor.value;
			if (tint.equals(presetTint)) salvo.setHex(14027519);
			else if (hsl.s === 0) salvo.copy(tint);
			else salvo.setHSL(hsl.h, 1, .5, THREE.SRGBColorSpace);
		}
		const chipMaterial = shader(`
    uniform vec3 uSalvoColor;varying vec2 vUv;varying float vFade,vHeat;
    void main(){
      if(vFade<=0.0)discard;
      vec2 q=vUv*2.0-1.0;
      float edge=max(max(-q.y-0.55,q.x*0.92+q.y*0.5-0.30),-q.x*0.75+q.y*0.55-0.34);
      float chip=1.0-smoothstep(-0.045,0.025,edge);
      float alpha=chip*0.85*vFade*min(uDetail,1.4);
      if(alpha<0.004)discard;
      vec3 color=mix(uSalvoColor,vec3(1.0),vHeat*smoothstep(.12,.72,vUv.y))*(0.60+0.24*vUv.y+0.16*exp(-abs(edge)*60.0)*vHeat);
      gl_FragColor=vec4(color,alpha);
      ${output}
    }`, chipVertex, salvoUniforms, false);
		chipMaterial.toneMapped = false;
		chipMaterial.userData.ownLifecycle = true;
		const chips = instanced(new THREE.PlaneGeometry(1, 1), maxArrows * 8, 0, chipMaterial, 4);
		chips.name = "arcane-arrow-erosion-chips";
		chips.geometry.userData.arcaneArrowChips = true;
		const waveMaterial = shader(`
    uniform vec3 uSalvoColor;varying vec2 vP;varying float vT;
    void main(){
      float r=length(vP);
      if(r>.98)discard;
      float front=.31+.62*(1.0-pow(1.0-vT,2.4));
      float a=atan(vP.y,vP.x+.00001);
      front+=.018*sin(6.0*a-7.0*vT)+.008*sin(13.0*a+5.0*vT);
      float d=abs(r-front);
      float ring=1.0-smoothstep(.009,.028,d);
      float echo=1.0-smoothstep(.005,.018,abs(r-front+.080));
      float gate=smoothstep(-.82,-.32,cos(5.0*a-5.8*vT)+.32*cos(9.0*a+2.7*vT));
      float alpha=(ring*gate+.6*echo*smoothstep(-.4,.4,cos(12.0*a+5.0*vT))+.45*exp(-48.0*d)*gate)*(1.0-vT);
      if(alpha<.005)discard;
      gl_FragColor=vec4(mix(uSalvoColor,vec3(1.0),echo*(1.0-smoothstep(.03,.24,vT)))*(.68+.32*ring),clamp(alpha,0.0,1.0));
      ${output}
    }`, `
    uniform float uTime; uniform float uSpread; varying vec2 vP;varying float vT;
    void main(){vP=position.xy;vT=clamp((uTime-${F(A.detonateAt)})/${F(A.burstLife)},0.0,1.0);
      vec2 xz=vP*(1.8+3.2*uSpread);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(vec3(xz.x,.025,xz.y)*uSize,1.0);}
    `, salvoUniforms, false);
		waveMaterial.toneMapped = false;
		waveMaterial.userData.ownLifecycle = true;
		const wave = mesh(new THREE.PlaneGeometry(2, 2), waveMaterial, 1);
		wave.name = "arcane-arrow-release-wave";
		const petals = new THREE.BufferGeometry(), verts = [], kinds = [], indices = [];
		for (let role = 0; role < 4; role++) {
			const i = role * 4;
			verts.push(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0);
			kinds.push(role, role, role, role);
			indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
		}
		petals.setIndex(indices);
		petals.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
		petals.setAttribute("aRole", new THREE.Float32BufferAttribute(kinds, 1));
		const burstGeometry = arInstances(petals, maxArrows);
		const burstMaterial = shader(`
    uniform vec3 uSalvoColor,uInlay;
    varying vec2 vP;
    varying float vAge,vSeed,vRole,vNeedleRelease;
    void main(){
      vec2 p=vP;
      float t=vAge, s=vSeed, alpha; vec3 color;
      if(vRole<.5){
        // Two tapered diagonals form a single camera-facing four-point glint.
        float a=.785398+(s-.5)*.12;
        vec2 q=mat2(cos(a),-sin(a),sin(a),cos(a))*p;
        vec2 k=abs(q);
        float longArm=k.x/.96+k.y/.105, shortArm=k.y/.81+k.x/.115;
        float star=min(longArm,shortArm);
        float ink=1.-smoothstep(.88,1.02,star);
        float filament=1.-smoothstep(.26,.69,star);
        float r=length(p);
        float white=max(filament*.88,1.-smoothstep(.055,.19,r))*(1.-.73*smoothstep(.035,.17,t));
        float halo=.46*exp(-11.*r*r)*(1.-smoothstep(.52,.90,r));
        float bloom=.36*exp(-2.2*star);
        // Let the white peak cool first; hold the gold silhouette through its turn.
        alpha=max(ink,max(halo,bloom))*(1.-smoothstep(.21,.49,t));
        color=mix(mix(uSalvoColor,uInlay,ink),vec3(1.),white);
      }else{
        float ember=step(2.5,vRole);
        // A straight spine joins each bright tip to its trailing point.
        float y=p.y*.5+.5;
        float plume=(.05+.72*pow(y,2.5))*(1.-smoothstep(.73,1.,y));
        float needle=min(y/.70,(1.-y)/.30);
        float d=abs(p.x)/max(.012,mix(needle,plume,ember));
        float edge=1.-smoothstep(.65,1.1,d);
        float glow=(1.-smoothstep(.4,2.6,d))*.34;
        float remaining=1.-vNeedleRelease;
        float fade=mix(remaining*remaining,1.-smoothstep(.48,.83+.145*s,t),ember)*smoothstep(0.,.14,y);
        float spine=(1.-smoothstep(.05,.4,d))*smoothstep(.25,.88,y);
        float gold=max(ember,clamp(.24+.73*y-.65*t+.25*spine,0.,1.));
        color=mix(uSalvoColor,uInlay,gold);
        color=mix(color,vec3(1.),spine*.60*(1.-smoothstep(.02,.3,t)));
        alpha=max(edge,glow)*fade*mix(smoothstep(0.,.022,t),smoothstep(.018,.078,t),ember);
      }
      if(alpha<.004)discard;
      gl_FragColor=vec4(color,alpha);
      ${output}
    }`, `
    attribute float aRole;attribute vec3 aEnd;attribute vec2 aTime;
    uniform float uTime,uQuantity;
    varying vec2 vP;varying float vAge,vSeed,vRole,vNeedleRelease;
    void main(){
      float t=max(0.,uTime-${F(A.detonateAt)}), s=aTime.y;
      // The two outward needles shorten and lose light on the same clock.
      vNeedleRelease=clamp((t-.045)/(.40+.10*s),0.,1.);
      float rim=clamp((aTime.x-${F(A.rainStart)})/${F(A.spreadWindow)},0.,1.);
      vec3 center=aEnd+vec3(0.,.42,0.);
      float factor=mix(1.12,.78,smoothstep(40.,128.,uQuantity));
      vec2 axis=vec2(0.,1.), sz;
      if(aRole<.5){
        float turn=.28*clamp(t/.49,0.,1.);
        axis=vec2(-sin(turn),cos(turn));
        sz=vec2(mix(.73,1.02,s)*factor*(1.+.38*smoothstep(0.,.095,t)));
      }else{
        float a=atan(aEnd.z,aEnd.x+.00001)+(aRole<1.5?0.:aRole<2.5?(.42+.26*s):(-.47+.19*s));
        float lift=aRole<1.5?.34+.44*s:aRole<2.5?.96+.60*s:.65+.7*s;
        vec3 dir=vec3(cos(a),lift,sin(a));
        bool spark=aRole<2.5;
        float travel=(spark?1.15*(1.-exp(-10.5*t)):1.-exp(-4.2*t))*mix(.70,2.25,rim)*(.75+.45*s);
        float len=mix(.40,1.40,rim)*(.75+.38*s)*(aRole<1.5?1.:aRole<2.5?.62:.15);
        len*=spark?1.42*(1.-.78*vNeedleRelease):1.-.68*smoothstep(.14,.7,t);
        center+=dir*(travel+.33*len);
        vec2 proj=(mat3(modelViewMatrix)*dir).xy;
        axis=length(proj)>.002?normalize(proj):vec2(0.,1.);
        sz=vec2((spark?.095:.062)*factor,len*factor);
      }
      vRole=aRole;vP=position.xy;vAge=t;vSeed=s;
      vec4 view=modelViewMatrix*vec4(center*uSize,1.);
      view.xy+=(axis*sz.y*position.y+vec2(axis.y,-axis.x)*sz.x*position.x)*uSize*length(modelViewMatrix[0].xyz);
      gl_Position=projectionMatrix*view;
    }`, {
			...salvoUniforms,
			...accentUniforms
		}, false);
		burstMaterial.toneMapped = false;
		burstMaterial.userData.ownLifecycle = true;
		const bursts = mesh(burstGeometry, burstMaterial, 3);
		bursts.name = "arcane-arrow-expiry-bursts";
		const decorative = [
			motes.geometry,
			sparks.geometry,
			dust.geometry,
			chips.geometry
		];
		for (const geometry of decorative) {
			const capacity = geometry.attributes.seed.count;
			geometry.setAttribute("aStart", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
			geometry.setAttribute("aEnd", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
			geometry.setAttribute("aTime", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2));
		}
		function arWrite(geometry, index, arrow) {
			geometry.attributes.aStart.setXYZ(index, arrow.start[0], arrow.start[1], arrow.start[2]);
			geometry.attributes.aEnd.setXYZ(index, arrow.end[0], arrow.end[1], arrow.end[2]);
			geometry.attributes.aTime.setXY(index, arrow.birth, arrow.seed);
		}
		function arDirty(geometry) {
			geometry.attributes.aStart.needsUpdate = true;
			geometry.attributes.aEnd.needsUpdate = true;
			geometry.attributes.aTime.needsUpdate = true;
		}
		let firstBirth = Infinity, latestBirth = 0;
		let configuredQuantity = -1, configuredSpread = -1;
		function arSynchronizeLayout() {
			const quantity = Math.max(1, Math.min(maxArrows, Math.round(uniforms.uQuantity.value)));
			const spread = uniforms.uSpread.value;
			if (quantity === configuredQuantity && spread === configuredSpread) return;
			firstBirth = Infinity;
			latestBirth = 0;
			configuredQuantity = quantity;
			configuredSpread = spread;
			for (let slot = 0; slot < quantity; slot++) {
				const arrow = arConfigureArrow(randomValues, slot, quantity, spread, layout[slot]);
				firstBirth = Math.min(firstBirth, arrow.birth);
				latestBirth = Math.max(latestBirth, arrow.birth);
				for (const geometry of [
					arrowGeometry,
					coreGeometry,
					contactSparkGeometry,
					crackGeometry,
					socketGeometry,
					burstGeometry
				]) arWrite(geometry, slot, arrow);
			}
			for (let slot = quantity; slot < layout.length; slot++) layout[slot].active = false;
			for (const geometry of [
				arrowGeometry,
				coreGeometry,
				contactSparkGeometry,
				crackGeometry,
				socketGeometry,
				burstGeometry
			]) {
				geometry.instanceCount = quantity;
				arDirty(geometry);
			}
			for (const geometry of decorative) {
				const capacity = geometry.attributes.seed.count;
				for (let i = 0; i < capacity; i++) arWrite(geometry, i, layout[i % quantity]);
				arDirty(geometry);
			}
		}
		const layerDefs = [
			{
				key: "bodies",
				mesh: arrows,
				zh: "能量箭實體",
				en: "Energy arrow bodies",
				desc: "紫色箭身、金黃箭頭與三片尾翼；淺插地面後一同炸開。"
			},
			{
				key: "cores",
				mesh: cores,
				zh: "箭尖熱核",
				en: "Arrow-tip hot cores",
				desc: "箭尖的白熱亮點，飛行時最醒目。"
			},
			{
				key: "contactSparks",
				mesh: contactSparks,
				zh: "落地尖芒",
				en: "Landing spikes",
				desc: "箭落地時向上、向外彈出七道尖芒，保持朝向並淡出。"
			},
			{
				key: "cracks",
				mesh: cracks,
				zh: "地面能量裂紋",
				en: "Ground energy cracks",
				desc: "由中心向外連接生長的分支裂紋網絡。"
			},
			{
				key: "crackGlow",
				mesh: crackGlow,
				zh: "裂紋柔光",
				en: "Crack soft glow",
				desc: "裂紋周圍的柔和光帶。"
			},
			{
				key: "sockets",
				mesh: sockets,
				zh: "插地光點",
				en: "Embedded socket glow",
				desc: "箭插地處持續發亮的光點。"
			},
			{
				key: "motes",
				mesh: motes,
				zh: "上浮微光",
				en: "Rising motes",
				desc: "從落點緩緩上升的能量微光。"
			},
			{
				key: "sparks",
				mesh: sparks,
				zh: "下落火花",
				en: "Falling sparks",
				desc: "跟隨箭雨下落的細碎火花。"
			},
			{
				key: "sigil",
				mesh: sigil,
				zh: "施放符文環",
				en: "Casting sigil",
				desc: "四座刻紋法陣由左右前後收攏，合為中央箭星。"
			},
			{
				key: "dust",
				mesh: dust,
				zh: "氛圍塵光",
				en: "Ambient dust",
				desc: "體積中緩慢飄浮的奧術塵光。"
			},
			{
				key: "bursts",
				mesh: bursts,
				zh: "箭陣齊爆與飛羽",
				en: "Cross-star salvo and flying fletches",
				desc: "每個箭位的四芒星輕轉後淡去，金色尖芒沿直線射向外側，留下點點餘燼。"
			},
			{
				key: "chips",
				mesh: chips,
				zh: "侵蝕碎屑",
				en: "Erosion chips",
				desc: "箭消散時拋出的銳利碎片。"
			},
			{
				key: "wave",
				mesh: wave,
				zh: "終結震波",
				en: "Final shockwave",
				desc: "分段紫光連成帶缺口的震波，掃過最外圈的箭位。"
			}
		];
		const layerEnabled = new Map(layerDefs.map((l) => [l.key, true]));
		function arSynchronize() {
			syncPalette();
			arSynchronizeLayout();
			const time = uniforms.uTime.value;
			const lastContact = latestBirth + A.flight;
			const arrowEnd = A.detonateAt;
			const groundEnd = Math.min(lastContact + A.groundHold + A.groundFade, A.detonateAt);
			const on = (key) => layerEnabled.get(key) !== false;
			arrows.visible = on("bodies") && time >= firstBirth && time < arrowEnd;
			bursts.visible = on("bursts") && time >= A.detonateAt && time < arrowEnd + A.shardLife;
			cores.visible = on("cores") && time >= firstBirth && time < lastContact + .12;
			contactSparks.visible = on("contactSparks") && time >= firstBirth + A.flight && time < lastContact + A.landingSparkLife;
			cracks.visible = on("cracks") && time >= firstBirth + A.flight && time < groundEnd;
			crackGlow.visible = on("crackGlow") && time >= firstBirth + A.flight && time < groundEnd;
			sockets.visible = on("sockets") && time >= firstBirth + A.flight && time < groundEnd;
			motes.visible = on("motes") && time >= firstBirth + A.flight && time < groundEnd;
			sparks.visible = on("sparks") && time >= firstBirth && time < lastContact;
			fusionClock.value = motionPreference?.matches ? A.rainStart : time;
			sigilGeometry.instanceCount = fusionClock.value < .78 ? 4 : 1;
			sigil.visible = on("sigil") && time >= 0 && time < A.detonateAt + A.sigilRelease;
			dust.visible = on("dust") && time > 0 && time < A.duration - .1;
			chips.visible = on("chips") && time >= A.detonateAt && time < arrowEnd + .5;
			wave.visible = on("wave") && time >= A.detonateAt && time < A.detonateAt + A.burstLife;
		}
		const layerApi = {
			list: () => layerDefs.map((l) => ({
				key: l.key,
				name: l.mesh.name,
				zh: l.zh,
				en: l.en,
				desc: l.desc,
				enabled: layerEnabled.get(l.key) !== false,
				visible: l.mesh.visible
			})),
			setEnabled: (key, enabled) => {
				if (layerEnabled.has(key)) {
					layerEnabled.set(key, !!enabled);
					arSynchronize();
				}
			},
			solo: (key) => {
				for (const l of layerDefs) layerEnabled.set(l.key, l.key === key);
				arSynchronize();
			},
			showAll: () => {
				for (const l of layerDefs) layerEnabled.set(l.key, true);
				arSynchronize();
			},
			hideAll: () => {
				for (const l of layerDefs) layerEnabled.set(l.key, false);
				arSynchronize();
			},
			reset: () => {
				for (const l of layerDefs) layerEnabled.set(l.key, true);
				arSynchronize();
			}
		};
		arrows.parent.userData.arcaneLayers = layerApi;
		animated.push(arSynchronize);
		arSynchronize();
		return true;
	}

return buildArcaneArrowRainEffect;
}
