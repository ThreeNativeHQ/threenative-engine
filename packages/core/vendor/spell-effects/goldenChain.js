// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (golden-chain-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	const GOLDEN_CHAIN = Object.freeze({
		duration: 7.5,
		groundDuration: 3,
		risingLifetime: 1.95,
		waves: 3,
		waveGap: 1.1,
		stagger: .4,
		flight: .35,
		hold: .75,
		dissolve: .75,
		tail: .35,
		maxQuantity: 12,
		pitch: .265,
		maxLinks: 72,
		height: 6,
		radius: 3
	});
	function gcRandomValues(seed) {
		const values = new Float64Array(GOLDEN_CHAIN.waves * GOLDEN_CHAIN.maxQuantity * 4);
		let state = seed >>> 0;
		for (let i = 0; i < values.length; i++) {
			state = Math.imul(state, 1664525) + 1013904223 >>> 0;
			values[i] = state / 4294967296;
		}
		return values;
	}
	function gcConfigureChain(values, wave, slot, quantity, spread, out) {
		const k = (wave * GOLDEN_CHAIN.maxQuantity + slot) * 4, a = values[k], b = values[k + 1], c = values[k + 2], d = values[k + 3];
		const angle = (slot + .5) * Math.PI * 2 / quantity + wave * .59 + (a - .5) * .18;
		const endRadius = GOLDEN_CHAIN.radius * (.52 + .48 * b) * spread;
		const sourceAngle = angle + Math.PI * (.6 + .36 * c), sourceRadius = (2.4 + .7 * d) * spread;
		out.wave = wave;
		out.slot = slot;
		out.birth = wave * GOLDEN_CHAIN.waveGap + (quantity > 1 ? slot / (quantity - 1) : .5) * GOLDEN_CHAIN.stagger;
		out.start[0] = Math.cos(sourceAngle) * sourceRadius;
		out.start[1] = 5.7 + .6 * c;
		out.start[2] = Math.sin(sourceAngle) * sourceRadius;
		out.end[0] = Math.cos(angle) * endRadius;
		out.end[1] = 0;
		out.end[2] = Math.sin(angle) * endRadius;
		out.length = Math.hypot(out.end[0] - out.start[0], out.end[1] - out.start[1], out.end[2] - out.start[2]);
		out.pitch = GOLDEN_CHAIN.pitch;
		out.count = Math.min(GOLDEN_CHAIN.maxLinks, Math.ceil(out.length / out.pitch) + 1);
		out.seed = a;
		out.active = true;
		return out;
	}
	function goldenChainLayout(seed, quantity = 8, spread = 1) {
		quantity = Math.max(1, Math.min(GOLDEN_CHAIN.maxQuantity, Math.round(Number.isFinite(quantity) ? quantity : 8)));
		spread = Math.max(.5, Math.min(2, Number.isFinite(spread) ? spread : 1));
		const values = gcRandomValues(seed), chains = [];
		for (let wave = 0; wave < GOLDEN_CHAIN.waves; wave++) for (let slot = 0; slot < quantity; slot++) chains.push(gcConfigureChain(values, wave, slot, quantity, spread, {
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
		return chains;
	}
	function buildGoldenChainEffect({ THREE, spec, cap, uniforms, geometries, animated, mesh, instanced, shader, output }) {
		if (spec.id !== "golden-chain-rain") return false;
		const maxChains = GOLDEN_CHAIN.waves * GOLDEN_CHAIN.maxQuantity, maxLinks = maxChains * GOLDEN_CHAIN.maxLinks;
		const randomValues = gcRandomValues(spec.seed), layout = goldenChainLayout(spec.seed, GOLDEN_CHAIN.maxQuantity, 1);
		function gcLinkGeometry() {
			const positions = [], normals = [], uvs = [], indices = [], around = 24, tube = 6;
			for (let i = 0; i <= around; i++) {
				const angle = i / around * Math.PI * 2, ca = Math.cos(angle), sa = Math.sin(angle), nx = ca / .095, ny = sa / .17, nl = Math.hypot(nx, ny);
				for (let j = 0; j <= tube; j++) {
					const t = j / tube * Math.PI * 2, ct = Math.cos(t), st = Math.sin(t);
					positions.push(ca * .095 + nx / nl * .031 * ct, sa * .17 + ny / nl * .031 * ct, .031 * st);
					normals.push(nx / nl * ct, ny / nl * ct, st);
					uvs.push(i / around, j / tube);
					if (i < around && j < tube) {
						const n = i * 7 + j;
						indices.push(n, n + tube + 1, n + 1, n + 1, n + tube + 1, n + tube + 2);
					}
				}
			}
			const geometry = new THREE.BufferGeometry();
			geometry.setIndex(indices);
			geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
			geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
			geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
			return geometry;
		}
		function gcInstances(base, maximum) {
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
		const chainGeometry = gcInstances(gcLinkGeometry(), maxLinks);
		chainGeometry.setAttribute("aLink", new THREE.InstancedBufferAttribute(new Float32Array(maxLinks * 4), 4));
		chainGeometry.userData.goldenChainLayout = layout;
		const spriteGeometry = gcInstances(new THREE.PlaneGeometry(.32, .48), maxLinks);
		spriteGeometry.setAttribute("aLink", new THREE.InstancedBufferAttribute(new Float32Array(maxLinks * 4), 4));
		spriteGeometry.userData.goldenChainLayout = layout;
		geometries.add(spriteGeometry);
		const gcMotion = `
    float gcPenetration(float age){float t=clamp((age-.35)/.08,0.0,1.0);return .32*(1.0-pow(1.0-t,3.0));}
    float gcTipDistance(float age,float span){return pow(clamp(age/.35,0.0,1.0),1.5)*span+gcPenetration(age);}
  `;
		const gcChainVertex = `${gcMotion}
    varying vec2 vChainClip;
    attribute vec3 aStart,aEnd;attribute vec2 aTime;attribute vec4 aLink;
    uniform float uTime;
    varying vec3 vNormal,vViewPosition,vLocal;varying vec2 vRingUv;
    varying float vAge,vRoute,vDissolve,vAlive,vSeed;
    #ifdef GC_SPRITE
      varying vec2 vSpritePlane;varying vec2 vSpriteHeading;varying float vSpriteWidth;
    #endif
    void main(){
      float age=uTime-aTime.x,travel=pow(clamp(age/.35,0.0,1.0),1.5);
      vec3 delta=aEnd-aStart;float span=length(delta);vec3 forward=delta/span;
      vec3 right=normalize(cross(forward,vec3(0,1,0))),side=normalize(cross(right,forward));
      float tipDistance=gcTipDistance(age,span),headSetback=.83;
      float distance=tipDistance-headSetback-aLink.x*aLink.z;
      float route=clamp(distance/span,0.0,1.0),impact=max(0.0,age-.35);
      float bend=.085*(1.0-travel)+.72*exp(-impact*17.0)*sin(impact*52.0)*step(.35,age);
      bend*=min(aLink.x*.5,1.0); // The first link stays pinned to the arrow tail.
      vec3 tangent=normalize(forward+right*(bend*3.14159265/span*cos(route*3.14159265)));
      vec3 across=normalize(cross(tangent,side));
      float turn=mod(aLink.x,2.0)*1.57079632679;
      vec3 p=position,n=normal;
      #ifdef GC_HALO
        p+=normal*.023;
      #endif
      p.xz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*p.xz;
      n.xz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*n.xz;
      vec3 center=aStart+forward*distance+right*sin(route*3.14159265)*bend;
      #ifdef GC_SPRITE
        vec4 view=modelViewMatrix*vec4(center*uSize,1.0);
        vec3 direction=mat3(modelViewMatrix)*tangent;
        vec2 projected=direction.xy;
        if(!isOrthographic)projected-=view.xy*(direction.z/min(view.z,-.00001));
        float projectedLength=length(projected)/max(length(direction),.00001);
        // A ring has no directional head: canonicalize the axis before easing
        // to screen-up near the viewing axis. This avoids a zero normalization.
        vec2 heading=projected/max(length(projected),.00001);
        if(heading.y<0.0)heading=-heading;
        heading=normalize(mix(vec2(0,1),heading,smoothstep(.005,.08,projectedLength)));
        // Match the directed length axis so the plane keeps front-facing
        // winding even when the chain projects downward on the screen.
        if(dot(projected,heading)<0.0)heading=-heading;
        vec2 lateral=vec2(heading.y,-heading.x);
        float width=mix(1.0,.48,mod(aLink.x,2.0));
        // Keep length and depth along the real chain, rotating only its width
        // toward the camera. A full screen-aligned quad stretched across the
        // source/arrow planes, while the old clipping used a different position.
        vec3 lateralView=vec3(lateral,0),headingView=vec3(heading,0);
        vec3 lateralLocal=normalize(vec3(dot(normalMatrix[0],lateralView),dot(normalMatrix[1],lateralView),dot(normalMatrix[2],lateralView)));
        vec3 headingLocal=normalize(vec3(dot(normalMatrix[0],headingView),dot(normalMatrix[1],headingView),dot(normalMatrix[2],headingView)));
        vec3 lengthAxis=normalize(tangent+headingLocal*.08*(1.0-smoothstep(0.0,.08,projectedLength)));
        vec3 local=center+lengthAxis*position.y+lateralLocal*position.x*width;
        // Adjacent axial quads otherwise share the same plane when taut.
        // A tiny alternating depth separation prevents overlap z-fighting.
        local+=normalize(cross(lateralLocal,lengthAxis))*(mod(aLink.x,2.0)-.5)*.0015;
        view=modelViewMatrix*vec4(local*uSize,1.0);
        vSpritePlane=position.xy;vSpriteHeading=heading;vSpriteWidth=width;
        vLocal=local;vNormal=vec3(0,0,1);vViewPosition=-view.xyz;
      #else
      vec3 local=center+across*p.x+tangent*p.y+side*p.z;
      vLocal=local;vNormal=normalize(normalMatrix*(across*n.x+tangent*n.y+side*n.z));
      vec4 view=modelViewMatrix*vec4(local*uSize,1.0);vViewPosition=-view.xyz;
      #endif
      float axial=dot(vLocal-aStart,forward);
      vChainClip=vec2(axial,tipDistance-.64-axial);
      vAge=age;vRoute=route;vDissolve=clamp((age-1.10)/.75,0.0,1.0);vSeed=aLink.w;vRingUv=uv;
      vAlive=step(0.0,age)*(1.0-step(1.85,age));
      gl_Position=projectionMatrix*view;
    }`;
		const gcChainFragment = `
    #ifndef GC_ARROW
      varying vec2 vChainClip;
    #endif
    uniform vec3 uColor;
    uniform float uTextureDensity;
    varying vec3 vNormal,vViewPosition,vLocal;varying vec2 vRingUv;
    varying float vAge,vRoute,vDissolve,vAlive,vSeed;
    #ifdef GC_SPRITE
      varying vec2 vSpritePlane;varying vec2 vSpriteHeading;varying float vSpriteWidth;
    #endif
    #ifdef GC_ARROW
      varying float vSourceDistance;varying vec3 vArrowSurface;
    #endif
    float gcHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float gcLiquidHash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
    float gcLiquidNoise(vec3 p){
      vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
      return mix(mix(mix(gcLiquidHash(i),gcLiquidHash(i+vec3(1,0,0)),f.x),mix(gcLiquidHash(i+vec3(0,1,0)),gcLiquidHash(i+vec3(1,1,0)),f.x),f.y),
        mix(mix(gcLiquidHash(i+vec3(0,0,1)),gcLiquidHash(i+vec3(1,0,1)),f.x),mix(gcLiquidHash(i+vec3(0,1,1)),gcLiquidHash(i+vec3(1,1,1)),f.x),f.y),f.z);
    }
    void main(){
      if(vAlive<.5||vLocal.y<0.0)discard;
      #ifndef GC_ARROW
        if(min(vChainClip.x,vChainClip.y)<0.0)discard;
      #endif
      vec2 ringUv=vRingUv;vec3 surfaceNormal=vNormal;float spriteHalo=1.0;
      #ifdef GC_SPRITE
        vec2 ellipse=vSpritePlane/vec2(.095,.17);
        float ellipseRadius=length(ellipse);
        vec2 radial=ellipse/max(ellipseRadius,.00001);
        float tubeDistance=(ellipseRadius-1.0)/max(length(radial/vec2(.095,.17)),.00001);
        float tube=clamp(tubeDistance/.031,-1.0,1.0);
        #ifdef GC_HALO
          if(abs(tubeDistance)<.031||abs(tubeDistance)>.054)discard;
          spriteHalo=1.0-smoothstep(.031,.054,abs(tubeDistance));
        #else
          if(abs(tubeDistance)>.031)discard;
        #endif
        ringUv=vec2(fract(atan(ellipse.y,ellipse.x)/6.283185),acos(tube)/6.283185);
        vec2 radialNormal=normalize(radial/vec2(.095*vSpriteWidth,.17));
        vec2 lateral=vec2(vSpriteHeading.y,-vSpriteHeading.x);
        surfaceNormal=vec3((lateral*radialNormal.x+vSpriteHeading*radialNormal.y)*tube,sqrt(max(0.0,1.0-tube*tube)));
      #endif
      #ifdef GC_ARROW
        if(vSourceDistance<0.0)discard;
      #endif
      float grain=gcHash(floor(ringUv*vec2(24.0,6.0))+vSeed*83.0);
      float threshold=vRoute*.78+grain*.22;
      if(vDissolve>threshold)discard;
      float edge=step(.001,vDissolve)*(1.0-smoothstep(0.0,.045,threshold-vDissolve));
      #ifdef GC_HALO
        gl_FragColor=vec4(uColor*1.10,(.035+edge*.18)*uDetail*spriteHalo);
      #else
        vec3 n=normalize(surfaceNormal),viewDirection=isOrthographic?vec3(0,0,1):normalize(vViewPosition),light=normalize(vec3(-.35,.8,.65));
        float diffuse=clamp(dot(n,light)*.65+.35,0.0,1.0);
        float shine=pow(max(0.0,dot(n,normalize(light+viewDirection))),38.0);
          // Embed the ring UVs on a torus so both seams stay continuous. Advect
          // a warped noise field; its contours form irregular liquid caustics.
          vec3 gold=mix(uColor*vec3(.075,.065,.025),uColor*vec3(.32,.28,.12),smoothstep(.13,.82,diffuse));
          gold+=uColor*shine*.22;
          #ifdef GC_ARROW
            // Model-space sampling stays continuous across the arrow facets and cap.
            vec3 liquid=vArrowSurface*13.5*.65*uTextureDensity;
          #else
          vec2 angle=ringUv*6.283185;
          float radius=2.2+.45*cos(angle.y);
          vec3 liquid=vec3(cos(angle.x)*radius,sin(angle.x)*radius,.45*sin(angle.y))*.65*uTextureDensity;
          #endif
          liquid+=vec3(-vAge*.58*uTextureDensity,vSeed*3.7,vAge*.26*uTextureDensity);
          vec3 warp=vec3(gcLiquidNoise(liquid*.73+vec3(0,0,vAge*.16)),
            gcLiquidNoise(liquid*.73+vec3(13.7,5.2,-vAge*.19)),gcLiquidNoise(liquid*.73+vec3(2.4,19.1,8.3)));
          float field=gcLiquidNoise(liquid+warp*2.1)*.88+gcLiquidNoise(liquid*2.07+warp)*.12;
          float stream=pow(.5+.5*sin(field*36.0),5.0);
          float filament=pow(.5+.5*sin(field*72.0+warp.x*2.0),12.0);
          float water=(stream*1.38+filament*.34)*(.6+.4*diffuse)*min(uDetail,1.4);
          gold+=uColor*vec3(.90,.80,.40)*water;
        float impact=exp(-max(0.0,vAge-.35)*18.0)*step(.35,vAge);
        gold+=uColor*impact*.08;
        gold+=mix(uColor,vec3(1.0,.97,.85),.4)*edge*.85*min(uDetail,1.3);
        gl_FragColor=vec4(gold,1.0);
      #endif
      ${output}
    }`;
		const bodyMaterial = shader(gcChainFragment, gcChainVertex, {}, false);
		bodyMaterial.transparent = false;
		bodyMaterial.depthWrite = true;
		bodyMaterial.side = THREE.FrontSide;
		bodyMaterial.userData.ownLifecycle = true;
		const body = mesh(chainGeometry, bodyMaterial, 1);
		body.name = "golden-chain-body";
		const haloMaterial = shader(gcChainFragment, gcChainVertex, {}, true, { GC_HALO: 1 });
		haloMaterial.side = THREE.BackSide;
		haloMaterial.userData.ownLifecycle = true;
		const halo = mesh(chainGeometry, haloMaterial, 2);
		halo.name = "golden-chain-halo";
		const spriteBodyMaterial = shader(gcChainFragment, gcChainVertex, {}, false, { GC_SPRITE: 1 });
		spriteBodyMaterial.transparent = false;
		spriteBodyMaterial.depthWrite = true;
		spriteBodyMaterial.side = THREE.FrontSide;
		spriteBodyMaterial.userData.ownLifecycle = true;
		const spriteHaloMaterial = shader(gcChainFragment, gcChainVertex, {}, true, {
			GC_SPRITE: 1,
			GC_HALO: 1
		});
		spriteHaloMaterial.side = THREE.FrontSide;
		spriteHaloMaterial.userData.ownLifecycle = true;
		const rippleGeometry = gcInstances(new THREE.PlaneGeometry(2, 2), maxChains);
		const rippleVertex = `attribute vec3 aStart,aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec2 vRipple;varying float vAge,vFade,vSeed;
    void main(){
      float age=uTime-aTime.x,localAge=age;
      vFade=smoothstep(0.0,.085,localAge)*(1.0-smoothstep(1.10,1.55,age));
      float open=1.0-pow(1.0-clamp(localAge/.16,0.0,1.0),3.0);
      float radius=.82*(.45+.55*open);
      vec3 forward=normalize(aEnd-aStart),right=normalize(cross(forward,vec3(0,1,0))),side=normalize(cross(right,forward));
      vec3 across=right,up=side,center=aStart;
      float extent=1.0;
      #ifdef GC_RIPPLE_GLOW
        extent=1.9;
        // Move the halo just toward the viewer instead of relying on a
        // coplanar depth bias, which varied at a few MSAA edge samples.
        vec3 planeNormal=normalize(cross(across,up));
        vec3 viewNormal=mat3(modelViewMatrix)*planeNormal;
        vec3 viewCenter=(modelViewMatrix*vec4(center*uSize,1.0)).xyz;
        center+=planeNormal*.004*sign(dot(viewNormal,-viewCenter));
      #endif
      #ifdef GC_RIPPLE_FEATHER
        extent=1.2;
      #endif
      // Keep the established opening; retirement fades without collapsing the water disc.
      radius*=mix(.48,1.0,sqrt(smoothstep(0.0,.085,localAge)));
      vec3 p=center+(across*position.x+up*position.y)*radius*extent;
      vRipple=position.xy*extent;vAge=localAge;vSeed=aTime.y;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);
    }`;
		const rippleNoise = `
    float grHash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
    float grNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
      return mix(mix(grHash(i),grHash(i+vec2(1,0)),f.x),mix(grHash(i+vec2(0,1)),grHash(i+vec2(1,1)),f.x),f.y);}
  `;
		const rippleFragment = `uniform vec3 uColor;${rippleNoise}
    varying vec2 vRipple;varying float vAge,vFade,vSeed;
    void main(){
      if(vFade<=0.0)discard;
      vec2 q=vRipple,drift=vec2(vAge*.23,-vAge*.17)+vSeed*17.0;
      float r=length(q),flow=grNoise(q*7.0+drift),fine=grNoise(q*23.0-drift*.8);
      float warped=r+(flow-.5)*.045+(fine-.5)*.012;
      float phase=warped*52.0-vAge*8.5+sin(atan(q.y,q.x)*2.0+r*13.0-vAge*1.7)*.3;
      float crest=pow(.5+.5*cos(phase),5.5);
      float softCrest=pow(.5+.5*cos(phase),1.6);
      float threads=pow(.5+.5*cos(warped*91.0-vAge*6.4+flow*3.0),14.0);
      float broken=smoothstep(.18,.80,grNoise(q*vec2(11.0,16.0)+drift*.45));
      float edge=.64+(flow-.5)*.025;
      float alpha=1.0;
      #ifdef GC_RIPPLE_FEATHER
        // During retirement this existing transparent layer also carries the core.
        if((vAge<=1.10&&r<edge-.005)||r>1.16)discard;
        alpha=(1.0-smoothstep(edge,1.16,r))*(vAge>1.10?vFade:1.0);
      #else
        if(r>edge||vAge>1.10)discard;
      #endif
      vec2 hot=(q+vec2(.075,-.02))*vec2(1.7,1.0);
      float core=exp(-dot(hot,hot)*26.0);
      float reflection=exp(-pow((q.x+.10)*8.0,2.0)-pow(q.y*2.4,2.0))*.35;
      vec3 trough=uColor*vec3(.40,.43,.48)*(.75+flow*.5);
      vec3 waveColor=mix(uColor,vec3(1.0,.94,.73),.72);
      float waves=(crest*1.02+softCrest*.22+threads*.14*min(uDetail,1.4))*(.18+broken*.82);
      vec3 gold=trough+waveColor*waves;
      gold+=vec3(1.0,.96,.79)*(core*4.0+reflection*1.4);
      // The core stays opaque while held, then joins the feather layer for a smooth fade.
      gl_FragColor=vec4(gold*(.8+.2*vFade),alpha);${output}
    }`;
		const rippleMaterial = shader(rippleFragment, rippleVertex, {}, false);
		rippleMaterial.transparent = false;
		rippleMaterial.depthWrite = true;
		rippleMaterial.userData.ownLifecycle = true;
		const rippleBloomMaterial = shader(`uniform vec3 uColor;${rippleNoise}
    varying vec2 vRipple;varying float vAge,vFade,vSeed;
    void main(){
      float r=length(vRipple);if(vFade<=0.0||r>=1.9)discard;
      float mist=grNoise(vRipple*4.2+vec2(vAge*.17,-vAge*.13)+vSeed*11.0);
      float haze=.7+.3*mist;
      float bloom=exp(-r*r*1.05)*.54+exp(-r*r*5.0)*.18;
      float bloomSpread=.22+.78*smoothstep(.28,1.10,r);
      float alpha=bloom*haze*bloomSpread*(1.0-smoothstep(1.35,1.9,r))*vFade*(.8+.2*min(uDetail,1.5));
      if(alpha<.002)discard;
      vec3 color=mix(uColor,vec3(1.0,.88,.55),.25)*1.8;
      gl_FragColor=vec4(color,alpha);${output}
    }`, rippleVertex, {}, true, { GC_RIPPLE_GLOW: 1 });
		rippleBloomMaterial.userData.ownLifecycle = true;
		const crackSegments = [];
		function gcCrackGeometry() {
			const positions = [], uvs = [];
			let state = 6531985;
			const random = () => {
				state = Math.imul(state, 1664525) + 1013904223 >>> 0;
				return state / 4294967296;
			};
			function strip(a, b, width, r0, r1) {
				crackSegments.push({
					a,
					b,
					r0,
					r1
				});
				const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz), nx = -dz / length, nz = dx / length;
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
				for (const i of [
					0,
					2,
					1,
					1,
					2,
					3
				]) {
					positions.push(v[i][0], .012, v[i][1]);
					uvs.push(v[i][2], v[i][3]);
				}
			}
			for (let ray = 0; ray < 8; ray++) {
				const angle = ray * Math.PI / 4 + (random() - .5) * .34, reach = .78 + random() * .22;
				let previous = [0, 0];
				for (let segment = 1; segment <= 6; segment++) {
					const radius = segment / 6 * reach, turn = angle + (random() - .5) * .35;
					const next = [Math.cos(turn) * radius, Math.sin(turn) * radius];
					strip(previous, next, .034 * (1 - segment / 8), (segment - 1) / 6, segment / 6);
					if (segment === 2 || segment === 4) {
						const fork = turn + (random() > .5 ? 1 : -1) * (.45 + random() * .5), length = .12 + random() * .13;
						strip(next, [next[0] + Math.cos(fork) * length, next[1] + Math.sin(fork) * length], .012, segment / 6, Math.min(1, segment / 6 + .22));
					}
					previous = next;
				}
			}
			const g = new THREE.BufferGeometry();
			g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
			g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
			return g;
		}
		const crackGeometry = gcInstances(gcCrackGeometry(), maxChains);
		const gcCrackTransform = `
    vec2 gcCrackPoint(vec2 q,float seed){
      float radius=length(q),angle=seed*6.283185;
      q*=.88+.12*sin((radius>0.0?atan(q.y,q.x):0.0)*3.0+seed*37.0+radius*4.0);
      return mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*q;
    }
  `;
		const crackMaterial = shader(`uniform vec3 uColor;varying vec2 vCrack;varying float vAge;
    void main(){
      float reveal=smoothstep(vCrack.y*.15,vCrack.y*.15+.03,vAge-.35);
      float fade=1.0-smoothstep(3.05,3.35,vAge); // Three seconds from contact, including the final 0.3s fade.
      float edge=1.0-smoothstep(.72,1.0,abs(vCrack.x));
      float alpha=reveal*fade*edge;if(alpha<.004)discard;
      // A yellow-gold luminous core, not a brown surface multiplied into white.
      float core=1.0-smoothstep(.08,.72,abs(vCrack.x));
      vec3 color=mix(uColor*vec3(1.0,.72,.12),mix(uColor,vec3(1.0,.92,.44),.35)*1.5,core);
      gl_FragColor=vec4(color,alpha);${output}
    }`, `${gcCrackTransform}attribute vec3 aEnd;attribute vec2 aTime;uniform float uTime;varying vec2 vCrack;varying float vAge;
    void main(){
      vec2 q=gcCrackPoint(position.xz,aTime.y);
      vec3 p=aEnd+vec3(q.x,position.y,q.y);vCrack=uv;vAge=uTime-aTime.x;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);
    }`, {}, false);
		crackMaterial.userData.ownLifecycle = true;
		const cracks = mesh(crackGeometry, crackMaterial, 0);
		cracks.name = "golden-chain-ground-cracks";
		const gcParticleVertex = `${gcMotion}
    attribute vec4 seed;attribute float aArrow;attribute vec3 aStart,aEnd;attribute vec2 aTime;
    uniform float uTime;varying vec2 vUv;varying float vFade,vHeat,vGround;
    void main(){
      vec3 delta=aEnd-aStart;float span=length(delta);
      vec3 axis=delta/span,right=normalize(cross(axis,vec3(0,1,0))),side=normalize(cross(right,axis));
      float settledTip=gcTipDistance(1.10,span),tail=settledTip-.64;
      float distance=mix(tail*(.02+seed.y*.96),settledTip-.64+seed.y*.30,aArrow);
      float route=clamp(distance/span,0.0,1.0);
      float age=uTime-aTime.x-1.10-(route*.78+seed.z*.22)*.75;
      float angle=seed.w*6.28318;vec3 radial=right*cos(angle)+side*sin(angle);
      vec3 velocity=radial*(.7+seed.z*.7)+vec3(0,.45+seed.w*.5,0);
      float drift=max(age,0.0);
      vec3 p=aStart+axis*distance+radial*mix(.105,.22*(1.0-seed.y*.47),aArrow)+velocity*drift;
      p.y-=1.4*drift*drift;vGround=p.y;
      float scale=(.085+seed.w*.065)*(1.0-smoothstep(.12,.35,age));
      vFade=step(0.0,age)*(1.0-smoothstep(.08,.35,age));vHeat=1.0-clamp(age/.35,0.0,1.0);
      vec4 view=modelViewMatrix*vec4(p*uSize,1.0);
      float spin=seed.x*6.28318+drift*(seed.z-.5)*15.0;
      vec2 direction=vec2(cos(spin),sin(spin));
      float parentScale=length(modelViewMatrix[0].xyz);
      vec2 offset=(direction*position.x*1.5+vec2(-direction.y,direction.x)*position.y*.58)*scale;
      // Clip the actual billboard surface against local ground, including host rotation.
      vec3 localOffset=vec3(dot(normalMatrix[0],vec3(offset,0)),dot(normalMatrix[1],vec3(offset,0)),dot(normalMatrix[2],vec3(offset,0)))*parentScale;
      vGround+=localOffset.y;
      view.xy+=offset*uSize*parentScale;vUv=uv;gl_Position=projectionMatrix*view;
    }`;
		const gcParticleFragment = `uniform vec3 uColor;varying vec2 vUv;varying float vFade,vHeat,vGround;
    void main(){
      if(vGround<0.0)discard;
      vec2 q=vUv*2.0-1.0;
      float edge=max(max(-q.y-.55,q.x*.92+q.y*.5-.30),-q.x*.75+q.y*.55-.34);
      float chip=1.0-smoothstep(-.045,.025,edge);
      float halo=exp(-pow(max(edge,0.0)*9.0,2.0))*.27*(1.0-smoothstep(.45,1.0,length(q)));
      float alpha=(chip*.85+halo)*vFade*min(1.0,uDetail);if(alpha<.004)discard;
      vec3 gold=uColor*(.85+vUv.y*.7)+vec3(.45,.34,.10)*exp(-abs(edge)*60.0)*vHeat;
      gl_FragColor=vec4(gold,alpha);${output}}`;
		const dissolveMaterial = shader(gcParticleFragment, gcParticleVertex, {}, true);
		dissolveMaterial.userData.ownLifecycle = true;
		const motes = instanced(new THREE.PlaneGeometry(1, 1), cap, .5, dissolveMaterial, 4);
		motes.name = "golden-chain-dissolve-motes";
		const ripples = mesh(rippleGeometry, rippleMaterial, 2);
		ripples.name = "golden-chain-endpoint-ripples";
		const rippleBloom = mesh(rippleGeometry, rippleBloomMaterial, 3);
		rippleBloom.name = "golden-chain-endpoint-bloom";
		const arrowBase = new THREE.ConeGeometry(.22, .64, 4, 1);
		const arrowFacets = arrowBase.toNonIndexed();
		arrowBase.dispose();
		arrowFacets.computeVertexNormals();
		const arrowGeometry = gcInstances(arrowFacets, maxChains);
		const arrowMaterial = shader(gcChainFragment, `${gcMotion}
    attribute vec3 aStart,aEnd;attribute vec2 aTime;uniform float uTime;
    varying vec3 vNormal,vViewPosition,vLocal,vArrowSurface;varying vec2 vRingUv;
    varying float vAge,vRoute,vDissolve,vAlive,vSeed,vSourceDistance;
    void main(){
      float age=uTime-aTime.x;
      vec3 delta=aEnd-aStart;float span=length(delta);vec3 forward=delta/span;
      vec3 right=normalize(cross(forward,vec3(0,1,0))),side=normalize(cross(right,forward));
      vec3 local=aStart+forward*(gcTipDistance(age,span)-.32+position.y)+right*position.x+side*position.z;
      vLocal=local;vNormal=normalize(normalMatrix*(forward*normal.y+right*normal.x+side*normal.z));
      vec4 view=modelViewMatrix*vec4(local*uSize,1.0);vViewPosition=-view.xyz;
      vArrowSurface=position;vRingUv=uv;vAge=age;vRoute=clamp(dot(local-aStart,forward)/span,0.0,1.0);vDissolve=clamp((age-1.10)/.75,0.0,1.0);vSeed=aTime.y;
      vSourceDistance=gcTipDistance(age,span)-.32+position.y;
      vAlive=step(0.0,age)*(1.0-step(1.85,age));
      gl_Position=projectionMatrix*view;
    }`, {}, false, { GC_ARROW: 1 });
		arrowMaterial.transparent = false;
		arrowMaterial.depthWrite = true;
		arrowMaterial.side = THREE.FrontSide;
		arrowMaterial.userData.ownLifecycle = true;
		const arrowheads = mesh(arrowGeometry, arrowMaterial, 1);
		arrowheads.name = "golden-chain-arrowheads";
		const rippleFeatherMaterial = shader(rippleFragment, rippleVertex, {}, false, { GC_RIPPLE_FEATHER: 1 });
		rippleFeatherMaterial.userData.ownLifecycle = true;
		const rippleFeather = mesh(rippleGeometry, rippleFeatherMaterial, 2);
		rippleFeather.name = "golden-chain-endpoint-feather";
		const crackChipMaterial = shader(gcParticleFragment, `${gcCrackTransform}
    attribute vec4 seed;attribute vec3 aEnd,aCrackA,aCrackB;attribute vec2 aTime;uniform float uTime;
    varying vec2 vUv;varying float vFade,vHeat,vGround;
    void main(){
      float along=.15+seed.x*.70;
      vec2 q=mix(gcCrackPoint(aCrackA.xy,aTime.y),gcCrackPoint(aCrackB.xy,aTime.y),along);
      float reveal=mix(aCrackA.z,aCrackB.z,along)*.15+.03;
      float contactAge=uTime-aTime.x-.35;
      float delay=reveal+seed.z*.42,elapsed=contactAge-delay;
      // Reuse each slot only after its 1.95s life; freeze the final birth before 3s.
      // Its existing chip can then finish naturally after the ground has faded.
      float cycle=min(floor(max(elapsed,0.0)/1.95),floor((3.0-delay-.0001)/1.95));
      float age=elapsed-cycle*1.95,drift=max(age,0.0);
      float angle=seed.w*6.283185;
      // A second 50% reduction gives one quarter of the original translational velocity.
      vec3 p=aEnd+vec3(q.x,.012,q.y)+vec3(cos(angle)*.14,(.48+seed.y*.38)*2.0,sin(angle)*.14)*drift*.25;
      p.y+=.13*drift*drift*2.0*.25;
      // Keep the established entrance, then hold size and light through 1.6s.
      // Only opacity retires over the final 0.35s; movement and spin stay independent.
      vFade=step(0.0,elapsed)*smoothstep(0.0,.105,age)*(1.0-smoothstep(1.6,1.95,age));
      vHeat=1.0;
      float scale=.035+seed.y*.045,spin=angle+drift*(seed.x-.5)*5.0;
      vec2 direction=vec2(cos(spin),sin(spin));
      vec2 offset=(direction*position.x*1.5+vec2(-direction.y,direction.x)*position.y*.58)*scale;
      float parentScale=length(modelViewMatrix[0].xyz);
      vec3 localOffset=vec3(dot(normalMatrix[0],vec3(offset,0)),dot(normalMatrix[1],vec3(offset,0)),dot(normalMatrix[2],vec3(offset,0)))*parentScale;
      vGround=p.y+localOffset.y;vec4 view=modelViewMatrix*vec4(p*uSize,1.0);
      view.xy+=offset*uSize*parentScale;vUv=uv;gl_Position=projectionMatrix*view;
    }`, {}, true);
		crackChipMaterial.userData.ownLifecycle = true;
		const crackChipCapacity = Math.round(cap * .3) * 8;
		const crackChips = instanced(new THREE.PlaneGeometry(1, 1), crackChipCapacity, .3, crackChipMaterial, 4);
		crackChips.geometry.userData.goldenChainCrackChips = true;
		crackChips.name = "golden-chain-crack-chips";
		for (const name of ["aCrackA", "aCrackB"]) crackChips.geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(crackChipCapacity * 3), 3));
		for (let i = 0; i < crackChipCapacity; i++) {
			const segment = crackSegments[Math.min(crackSegments.length - 1, Math.floor(crackChips.geometry.attributes.seed.getY(i) * crackSegments.length))];
			crackChips.geometry.attributes.aCrackA.setXYZ(i, segment.a[0], segment.a[1], segment.r0);
			crackChips.geometry.attributes.aCrackB.setXYZ(i, segment.b[0], segment.b[1], segment.r1);
		}
		const glowPositions = [], glowA = [], glowB = [];
		for (const segment of crackSegments) for (const corner of [
			[-1, -1],
			[1, -1],
			[-1, 1],
			[-1, 1],
			[1, -1],
			[1, 1]
		]) {
			glowPositions.push(corner[0], corner[1], 0);
			glowA.push(segment.a[0], segment.a[1], segment.r0);
			glowB.push(segment.b[0], segment.b[1], segment.r1);
		}
		const glowBase = new THREE.BufferGeometry();
		glowBase.setAttribute("position", new THREE.Float32BufferAttribute(glowPositions, 3));
		glowBase.setAttribute("aCrackA", new THREE.Float32BufferAttribute(glowA, 3));
		glowBase.setAttribute("aCrackB", new THREE.Float32BufferAttribute(glowB, 3));
		const crackGlowGeometry = gcInstances(glowBase, maxChains);
		const crackGlowMaterial = shader(`uniform float uCrackBloom,uCrackBloomSpread;uniform vec3 uColor;varying vec2 vGlow;varying vec2 vReveal;
    varying float vAge,vLength;
    void main(){
      float along=clamp((vGlow.x+vLength*.5)/max(vLength,.0001),0.0,1.0);
      float progress=mix(vReveal.x,vReveal.y,along);
      float reveal=smoothstep(progress*.15,progress*.15+.03,vAge-.35);
      float fade=1.0-smoothstep(3.05,3.35,vAge); // Three seconds from contact, including the final 0.3s fade.
      float distance=length(vec2(max(abs(vGlow.x)-vLength*.5,0.0),vGlow.y))/uCrackBloomSpread;
      // Both lobes fade to zero before the geometry edge; no rectangular rim.
      float glow=(exp(-distance*distance/ .0036)*.46+exp(-distance*distance/ .0144)*.24);
      float alpha=glow*(1.0-smoothstep(.13,.20,distance))*reveal*fade*uCrackBloom;
      if(alpha<.001)discard;
      gl_FragColor=vec4(uColor*vec3(2.3,1.8,.65),alpha);${output}
    }`, `${gcCrackTransform}
    attribute vec3 aEnd,aCrackA,aCrackB;attribute vec2 aTime;uniform float uTime,uCrackBloomSpread;
    varying vec2 vGlow,vReveal;varying float vAge,vLength;
    void main(){
      vec2 a=gcCrackPoint(aCrackA.xy,aTime.y),b=gcCrackPoint(aCrackB.xy,aTime.y),delta=b-a;
      float lengthAB=length(delta);vec2 direction=delta/max(lengthAB,.0001),across=vec2(-direction.y,direction.x);
      float reach=.20*uCrackBloomSpread;
      vGlow=position.xy*vec2(lengthAB*.5+reach,reach);vLength=lengthAB;vReveal=vec2(aCrackA.z,aCrackB.z);vAge=uTime-aTime.x;
      vec2 q=(a+b)*.5+direction*vGlow.x+across*vGlow.y;
      vec3 p=aEnd+vec3(q.x,.014,q.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);
    }`, {}, true);
		crackGlowMaterial.userData.ownLifecycle = true;
		const crackGlow = mesh(crackGlowGeometry, crackGlowMaterial, -1);
		crackGlow.name = "golden-chain-crack-bloom";
		motes.geometry.setAttribute("aArrow", new THREE.InstancedBufferAttribute(new Float32Array(cap), 1));
		const impactMaterial = shader(gcParticleFragment.replace("gl_FragColor=vec4(gold,alpha);", "float facet=smoothstep(-.025,.025,q.x+q.y*.32); gold=uColor*mix(.38,1.55,facet)+uColor*.35*vHeat*exp(-abs(edge)*40.0); gl_FragColor=vec4(gold,alpha);"), `
    attribute vec4 seed;attribute vec3 aEnd;attribute vec2 aTime;
    uniform float uTime;varying vec2 vUv;varying float vFade,vHeat,vGround;
    void main(){
      float age=uTime-aTime.x-.35-seed.w*.025,t=max(age,0.0);
      float angle=seed.x*6.283185,apex=mix(.30,.50,seed.y),gravity=12.0;
      float vy=sqrt(2.0*gravity*apex),land=(vy+sqrt(vy*vy+2.0*gravity*.025))/gravity;
      float radius=mix(.60,1.30,seed.z),progress=(1.0-exp(-3.0*t))/(1.0-exp(-3.0*land));
      vec3 p=aEnd+vec3(cos(angle)*radius*progress,.025+vy*t-.5*gravity*t*t,sin(angle)*radius*progress);
      vFade=step(0.0,age)*(1.0-smoothstep(land-.07,land,age))*(1.0-step(.65,age));
      vHeat=1.0-clamp(t/.30,0.0,1.0);vUv=uv;
      float spin=angle+t*mix(8.0,17.0,seed.z),flip=mix(.4,1.0,abs(cos(t*11.0+angle)));
      // The procedural shard occupies about 0.58 of the quad along its long axis.
      float scale=mix(.04,.08,seed.y)/.58;
      vec2 direction=vec2(cos(spin),sin(spin));
      vec2 offset=(direction*position.y+vec2(-direction.y,direction.x)*position.x*.72*flip)*scale;
      float parentScale=length(modelViewMatrix[0].xyz);
      vec3 localOffset=vec3(dot(normalMatrix[0],vec3(offset,0)),dot(normalMatrix[1],vec3(offset,0)),dot(normalMatrix[2],vec3(offset,0)))*parentScale;
      vGround=p.y+localOffset.y;vec4 view=modelViewMatrix*vec4(p*uSize,1.0);
      view.xy+=offset*uSize*parentScale;gl_Position=projectionMatrix*view;
    }`, {}, false);
		impactMaterial.userData.ownLifecycle = true;
		const impactChips = instanced(new THREE.PlaneGeometry(1, 1), maxChains * 24, 0, impactMaterial, 4);
		impactChips.name = "golden-chain-impact-chips";
		impactChips.geometry.userData.goldenChainImpactChips = true;
		const decorative = [
			motes.geometry,
			crackChips.geometry,
			impactChips.geometry
		];
		for (const geometry of decorative) {
			const capacity = geometry.attributes.seed.count;
			geometry.setAttribute("aStart", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
			geometry.setAttribute("aEnd", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
			geometry.setAttribute("aTime", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2));
		}
		function gcWrite(geometry, index, chain) {
			geometry.attributes.aStart.setXYZ(index, chain.start[0], chain.start[1], chain.start[2]);
			geometry.attributes.aEnd.setXYZ(index, chain.end[0], chain.end[1], chain.end[2]);
			geometry.attributes.aTime.setXY(index, chain.birth, chain.seed);
		}
		function gcDirty(geometry) {
			geometry.attributes.aStart.needsUpdate = true;
			geometry.attributes.aEnd.needsUpdate = true;
			geometry.attributes.aTime.needsUpdate = true;
		}
		let configuredQuantity = -1, configuredSpread = -1;
		function gcSynchronizeLayout() {
			const quantity = Math.max(1, Math.min(GOLDEN_CHAIN.maxQuantity, Math.round(uniforms.uQuantity.value))), spread = uniforms.uSpread.value;
			if (quantity !== configuredQuantity || spread !== configuredSpread) {
				configuredQuantity = quantity;
				configuredSpread = spread;
				let chainIndex = 0, linkIndex = 0;
				for (let wave = 0; wave < GOLDEN_CHAIN.waves; wave++) for (let slot = 0; slot < quantity; slot++, chainIndex++) {
					const chain = gcConfigureChain(randomValues, wave, slot, quantity, spread, layout[chainIndex]);
					gcWrite(crackGeometry, chainIndex, chain);
					gcWrite(crackGlowGeometry, chainIndex, chain);
					gcWrite(arrowGeometry, chainIndex, chain);
					gcWrite(rippleGeometry, chainIndex, chain);
					for (let link = 0; link < chain.count; link++, linkIndex++) {
						gcWrite(chainGeometry, linkIndex, chain);
						chainGeometry.attributes.aLink.setXYZW(linkIndex, link, chain.count, chain.pitch, chain.seed + link * .173);
					}
				}
				for (let i = chainIndex; i < layout.length; i++) layout[i].active = false;
				chainGeometry.instanceCount = linkIndex;
				crackGeometry.instanceCount = crackGlowGeometry.instanceCount = chainIndex;
				gcDirty(crackGlowGeometry);
				arrowGeometry.instanceCount = chainIndex;
				gcDirty(arrowGeometry);
				rippleGeometry.instanceCount = chainIndex;
				gcDirty(rippleGeometry);
				gcDirty(chainGeometry);
				chainGeometry.attributes.aLink.needsUpdate = true;
				gcDirty(crackGeometry);
				for (const name of [
					"aStart",
					"aEnd",
					"aTime",
					"aLink"
				]) {
					spriteGeometry.attributes[name].array.set(chainGeometry.attributes[name].array);
					spriteGeometry.attributes[name].needsUpdate = true;
				}
				spriteGeometry.instanceCount = linkIndex;
				for (const geometry of decorative) {
					for (let i = 0; i < geometry.attributes.seed.count; i++) {
						gcWrite(geometry, i, layout[i % chainIndex]);
						if (geometry === motes.geometry) geometry.attributes.aArrow.setX(i, Math.floor(i / chainIndex) % 4 === 0 ? 1 : 0);
					}
					if (geometry === motes.geometry) geometry.attributes.aArrow.needsUpdate = true;
					gcDirty(geometry);
				}
			}
		}
		let configuredSprite;
		function gcSynchronize() {
			gcSynchronizeLayout();
			const sprite = uniforms.uSpriteChains.value === 1;
			if (sprite !== configuredSprite) {
				configuredSprite = sprite;
				body.geometry = halo.geometry = sprite ? spriteGeometry : chainGeometry;
				body.material = sprite ? spriteBodyMaterial : bodyMaterial;
				halo.material = sprite ? spriteHaloMaterial : haloMaterial;
			}
			const time = uniforms.uTime.value;
			body.visible = halo.visible = time > 0 && time < 4.45;
			ripples.visible = rippleBloom.visible = rippleFeather.visible = time > 0 && time < 4.15;
			arrowheads.visible = time > 0 && time < 4.45;
			cracks.visible = crackGlow.visible = time >= .35 && time < (GOLDEN_CHAIN.waves - 1) * GOLDEN_CHAIN.waveGap + GOLDEN_CHAIN.stagger + GOLDEN_CHAIN.flight + GOLDEN_CHAIN.groundDuration;
			crackChips.visible = time >= .35 && time < (GOLDEN_CHAIN.waves - 1) * GOLDEN_CHAIN.waveGap + GOLDEN_CHAIN.stagger + GOLDEN_CHAIN.flight + .6 + 2 * GOLDEN_CHAIN.risingLifetime;
			impactChips.visible = time >= .35 && time < 3.625;
			motes.visible = time >= 1.1 && time < 4.8;
		}
		animated.push(gcSynchronize);
		gcSynchronize();
		return true;
	}

return buildGoldenChainEffect;
}
