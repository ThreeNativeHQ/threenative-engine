// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (utility-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	function buildUtilityEffect(ctx) {
		const { THREE, kind, variant, cap, mesh, instanced, shader, output } = ctx;
		const key = `${kind}:${variant}`;
		const effect = [
			"6:0",
			"3:8",
			"7:0",
			"7:1",
			"8:0",
			"1:5",
			"3:9",
			"3:10",
			"1:6",
			null,
			"6:1"
		].indexOf(key);
		if (effect < 0) return false;
		const TAU = Math.PI * 2;
		const parts = [];
		const add = (geometry, center = [
			0,
			0,
			0
		], data = [
			0,
			0,
			0,
			0
		], unit = -1) => {
			geometry.translate(...center);
			parts.push({
				geometry,
				center,
				data,
				unit
			});
		};
		function merged(source = parts) {
			const positions = [], normals = [], uvs = [], centers = [], data = [], units = [];
			for (const item of source) {
				const geo = item.geometry.index ? item.geometry.toNonIndexed() : item.geometry;
				const pos = geo.attributes.position, norm = geo.attributes.normal, uv = geo.attributes.uv;
				for (let i = 0; i < pos.count; i++) {
					positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
					normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
					uvs.push(uv?.getX(i) ?? 0, uv?.getY(i) ?? 0);
					centers.push(...item.center);
					data.push(...item.data);
					units.push(item.unit ?? -1);
				}
				if (geo !== item.geometry) geo.dispose();
				item.geometry.dispose();
			}
			const geo = new THREE.BufferGeometry();
			geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
			geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
			geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
			geo.setAttribute("aCenter", new THREE.Float32BufferAttribute(centers, 3));
			geo.setAttribute("aData", new THREE.Float32BufferAttribute(data, 4));
			geo.setAttribute("aUnit", new THREE.Float32BufferAttribute(units, 1));
			return geo;
		}
		function facet(sx, sy, sz) {
			return new THREE.OctahedronGeometry(1, 0).scale(sx, sy, sz);
		}
		function arc(inner, outer, start, end, height, depth, segments = 32, vertical = false) {
			const pos = [], uv = [];
			const point = (r, a, y) => vertical ? [
				y,
				Math.cos(a) * r * height,
				Math.sin(a) * r
			] : [
				Math.cos(a) * r,
				y,
				Math.sin(a) * r
			];
			const tri = (a, b, c, ua, ub, uc) => {
				pos.push(...a, ...b, ...c);
				uv.push(...ua, ...ub, ...uc);
			};
			for (let i = 0; i < segments; i++) {
				const t = i / segments, n = (i + 1) / segments, a = start + (end - start) * t, b = start + (end - start) * n;
				const a0 = point(inner, a, -depth / 2), a1 = point(outer, a, -depth / 2), a2 = point(outer, a, depth / 2), a3 = point(inner, a, depth / 2);
				const b0 = point(inner, b, -depth / 2), b1 = point(outer, b, -depth / 2), b2 = point(outer, b, depth / 2), b3 = point(inner, b, depth / 2);
				for (const [q, r, s, v] of [
					[
						a0,
						b0,
						b1,
						a1
					],
					[
						a1,
						b1,
						b2,
						a2
					],
					[
						a2,
						b2,
						b3,
						a3
					],
					[
						a3,
						b3,
						b0,
						a0
					]
				]) {
					tri(q, r, s, [t, 0], [n, 0], [n, 1]);
					tri(q, s, v, [t, 0], [n, 1], [t, 1]);
				}
				if (i === 0) {
					tri(a0, a1, a2, [t, 0], [t, 1], [t, 1]);
					tri(a0, a2, a3, [t, 0], [t, 1], [t, 0]);
				}
				if (i === segments - 1) {
					tri(b0, b2, b1, [n, 0], [n, 1], [n, 1]);
					tri(b0, b3, b2, [n, 0], [n, 0], [n, 1]);
				}
			}
			const geo = new THREE.BufferGeometry();
			geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
			geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
			geo.computeVertexNormals();
			return geo;
		}
		function segment(a, b, r = .025, sides = 5) {
			const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), d = vb.clone().sub(va);
			const geo = new THREE.CylinderGeometry(r, r, d.length(), sides, 1, false);
			geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
			geo.translate(...va.add(vb).multiplyScalar(.5).toArray());
			return geo;
		}
		const common = `
    uniform float uTime,uLifeStart,uLifeEnd,uLifeOrigin,uStopTime,uEndDuration,uStretch,uQuantity,uSpread;
    float sat(float a){return clamp(a,0.0,1.0);}
    float ease(float a){a=sat(a);return 1.0-pow(1.0-a,3.0);}
    float fadeEnd(){return 1.0-smoothstep(.58,1.0,uLifeEnd);}
    float grow(){return smoothstep(0.0,1.0,uLifeStart);}
    mat2 turn(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
    float rand(float n){return fract(sin(n*127.1+311.7)*43758.5453);}
  `;
		function material(deform, fragment = "", additive = false) {
			const vertex = `${common}
      attribute vec3 aCenter;attribute vec4 aData;attribute float aUnit;
      varying vec2 vUv;varying vec3 vN,vP;varying float vAlpha,vTone,vPart;
      void main(){
        vec3 p=position,c=aCenter,q=p-c;vec3 n=normal;
        vUv=uv;vAlpha=1.0;vTone=aData.w;vPart=aData.x;
        ${deform}
        vP=p;vN=normalize(normalMatrix*n);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
      }`;
			const frag = `${common}
      uniform float uSize;uniform vec3 uColor;varying vec2 vUv;varying vec3 vN,vP;varying float vAlpha,vTone,vPart;
      void main(){
        float light=dot(normalize(vN),normalize(mat3(viewMatrix)*vec3(-.4,.8,.55)))*.5+.5;
        float shade=mix(.28,.82,smoothstep(.38,.41,light));shade=mix(shade,1.16,smoothstep(.7,.73,light));
        vec3 color=mix(uColor*shade,mix(uColor,vec3(1.0),.7),clamp(vTone,0.0,1.0));
        if(vTone<0.0)color=mix(uColor*.13,vec3(.10,.12,.14),.65)*(.65+shade*.4);
        float alpha=vAlpha;
        ${fragment}
        if(alpha<.003)discard;
        gl_FragColor=vec4(color,clamp(alpha,0.0,1.0));${output}
      }`;
			const mat = shader(frag, vertex, {}, additive);
			mat.userData.ownLifecycle = true;
			return mat;
		}
		function body(deform, fragment = "", name = "utility-body", source = parts, additive = false) {
			const obj = mesh(merged(source), material(deform, fragment, additive), 1);
			obj.name = name;
			return obj;
		}
		if (effect === 10) {
			const paths = `
      const float REND_RELEASE=1.0; const float REND_EXIT=1.2;
      uniform float uTime,uQuantity,uSpread,uPanelCount;
      float rh(float n){return fract(sin(n*127.1+${(ctx.spec.seed % 997 / 997 * 73).toFixed(8)})*43758.5453);}
      float rl(float i){return 1.35+rh(i+71.0)*2.05;}
      float rw(float i){return .036+rh(i+89.0)*.024;}
      // Seeded per-cut height and apex skew: narrow needles, broad wedges and
      // oblique triangles, independently scattered without animated jitter.
      vec2 rendPanel(float i,float x,float side){
        float taper=(1.0-x)*.5;
        float height=(rw(i)*18.0+.18)*mix(.117,.5,rh(i+151.0));
        float skew=mix(-.65,1.65,rh(i+173.0));
        return vec2(x+side*taper*skew,side*taper*height);
      }
      float rb(float i){return .2+.36*i/max(1.0,uQuantity-1.0);}
      mat3 rf(float i){
        float a=i<.5?.38:rh(i+109.0)*6.283185;
        float tilt=i<.5?.12:(rh(i+93.0)-.5)*2.4,twist=(rh(i+19.0)-.5)*2.6;
        vec3 d=normalize(vec3(cos(a),sin(a),tilt)),s=normalize(cross(vec3(0.0,0.0,1.0),d)),n=cross(d,s);
        s=s*cos(twist)+n*sin(twist);return mat3(d,s,cross(d,s));
      }
      vec3 rc(float i){
        vec3 c=vec3(rh(i+11.0)-.5,0.0,rh(i+57.0)-.5)*vec3(3.6,0.0,2.8)*uSpread;
        if(i<.5)c.xz=vec2(0.0);
        // The local origin is the ground anchor. Each cut's lower end stays
        // close to it, including when the caller changes size or spread.
        c.y=abs(rf(i)[0].y)*rl(i)*uSize+(i<.5?.04*uSize:.10*uSize+rh(i+31.0)*.45*uSpread);
        return c;
      }
      // Separate seeded positions: panels no longer share a blade's anchor.
      vec3 rendPanelCenter(float i){
        vec3 c=vec3((rh(i+211.0)-.5)*3.6,0.0,(rh(i+239.0)-.5)*2.8)*uSpread;
        c.y=abs(rf(i)[0].y)*rl(i)*uSize+(.03+rh(i+263.0)*.42)*uSize;
        return c;
      }
      // Independent, lifetime-stable triangle proportions for each debris seed.
      float rendShardScale(vec4 seed){
        return seed.w<.58?mix(.9,1.2,seed.z):mix(.2,.4,seed.z);
      }
      vec3 rendShardShape(vec4 seed){
        float lengthScale=mix(.65,2.4,rh(seed.x*997.0+307.0));
        float widthScale=mix(.2,1.4,rh(seed.y*997.0+331.0));
        float apex=mix(-1.4,1.4,rh(seed.z*997.0+359.0))*.577350269*lengthScale;
        return vec3(lengthScale,widthScale,apex);
      }
      // Positive top width gives a convex trapezoid; zero merges the top
      // corners into the original triangular apex. Seed choice never changes.
      vec3 rendShardVertex(vec2 corner,vec3 shape,vec4 seed){
        float top=step(0.0,corner.y);
        float topWidth=seed.x<.5?0.0:mix(.35,1.1,rh(seed.w*997.0+383.0));
        return vec3(corner.x*shape.x*mix(1.0,topWidth,top)+top*shape.z,corner.y*shape.y,0.0);
      }
      float rendShardRadius(vec3 shape,vec4 seed){
        float h=.577350269;
        return max(max(length(rendShardVertex(vec2(-h,-h),shape,seed)),length(rendShardVertex(vec2(h,-h),shape,seed))),
          max(length(rendShardVertex(vec2(h,h),shape,seed)),length(rendShardVertex(vec2(-h,h),shape,seed))));
      }
      vec3 rendCenter(){
        vec3 center=vec3(0.0);
        // Keep the index uniform-driven like the cuts. Some drivers fold sin()
        // differently for literal loop indices, which changes the seeded hash.
        for(int j=0;j<32;j++){float index=uQuantity-1.0-float(j);if(index<0.0)break;center+=rc(index);}
        return center/max(1.0,uQuantity);
      }
    `;
			function spatialMaterial(fragmentShader, vertexShader, defines = {}) {
				const mat = new THREE.MeshPhysicalMaterial({
					transmission: 1,
					roughness: 0,
					metalness: 0,
					transparent: true,
					depthWrite: false,
					side: THREE.FrontSide
				});
				mat.uniforms = {
					...ctx.uniforms,
					...ctx.lifeUniforms
				};
				mat.defines = {
					...mat.defines,
					...defines
				};
				mat.vertexShader = "uniform float uSize;\n" + vertexShader;
				mat.fragmentShader = "uniform float uDetail;\n" + fragmentShader;
				mat.onBeforeCompile = (program) => {
					Object.assign(program.uniforms, mat.uniforms);
					program.vertexShader = mat.vertexShader;
					program.fragmentShader = mat.fragmentShader;
					mat.userData.transmissionUniforms = program.uniforms;
				};
				mat.customProgramCacheKey = () => mat.vertexShader + "\n" + mat.fragmentShader;
				mat.userData.ownLifecycle = true;
				ctx.materials.add(mat);
				return mat;
			}
			const spatialSampling = `
      uniform sampler2D transmissionSamplerMap;uniform vec2 transmissionSamplerSize;
      varying vec4 vScreen;varying vec2 vShift;
      vec4 displacedScene(float strength){
        vec2 uv=vScreen.xy/vScreen.w*.5+.5;
        vec2 resolution=max(transmissionSamplerSize,vec2(1.0));
        vec2 direction=vShift*resolution;
        direction=length(direction)>.0001?normalize(direction):vec2(1.0,0.0);
        // A bounded screen-space shift fades near viewport edges instead of
        // clamping a whole strip to one pixel. No wrapping or feedback sampling.
        vec2 inset=.5/resolution;
        float edge=max(0.0,min(min(uv.x-inset.x,1.0-inset.x-uv.x),min(uv.y-inset.y,1.0-inset.y-uv.y)));
        float amount=.032*clamp(uDetail,.25,2.0)*strength;
        // Larger offsets need a wider viewport guard; stay inside the sampled
        // scene instead of stretching the last row/column across a shard.
        amount*=smoothstep(0.0,max(.08,abs(amount)*1.25),edge);
        vec2 delta=direction*min(resolution.x,resolution.y)/resolution*amount;
        return texture2D(transmissionSamplerMap,clamp(uv+delta,inset,1.0-inset));
      }
    `;
			const vertex = `${paths}
      attribute float aUnit;attribute vec4 aData;varying float vEcho;varying float vBand,vTaper,vAlong,vAlpha,vAge,vExit;varying vec2 vUv;varying vec4 vScreen;varying vec2 vShift;
      void main(){
        float i=aUnit,localTime=uTime;vEcho=0.0;
        #if REND_GLOW == 1
          vEcho=aData.x;localTime-=vEcho*.12;
          // Hold the closing pose while the single trace fades independently.
          if(vEcho>.5)localTime=min(localTime,REND_RELEASE+.10);
        #endif
        float age=localTime-rb(i),sweep=smoothstep(0.0,.06,age),exitProgress=smoothstep(REND_RELEASE,REND_EXIT,localTime);
        float activeCount=uQuantity;
        #if REND_GLOW == 0
          activeCount=uPanelCount;age=uTime-(.2+.36*i/max(1.0,uPanelCount-1.0));sweep=smoothstep(0.0,.06,age);
        #endif
        float alive=step(i+.5,activeCount)*step(0.0,age)*(1.0-step(REND_EXIT,localTime));
        vUv=uv;vBand=position.y;vAlong=(position.x+1.0)*.5;vAge=age;vExit=exitProgress;vAlpha=alive;
        vec3 q=position;
        #if REND_GLOW == 1
          float guide=step(i+.5,uQuantity)*step(i,2.0)*smoothstep(.01,.10,uTime)*(1.0-smoothstep(.14,.2,uTime));
          guide*=1.0-step(.5,vEcho);
          vAlpha=max(alive,guide*.24);
          if(vEcho>.5){vAlpha*=smoothstep(.98,1.03,uTime)*.65;vExit=smoothstep(1.15,1.9,uTime);}
          if(age<0.0)sweep=1.0;
        #endif
        q.x=mix(-1.0,sweep*2.0-1.0,vAlong);
        float taper=pow(max(0.0,1.0-q.x*q.x),.7);
        // The light keeps its needle profile. The distortion window has three
        // straight edges and an independently scattered position.
        float spatialTaper=(1.0-q.x)*.5;
        vBand=position.y*taper;vTaper=taper;
        #if REND_GLOW == 0
          vBand=(position.y+1.0)*spatialTaper;
        #endif
        mat3 frame=rf(i);
        float anchor=frame[0].y>=0.0?-1.0:1.0;
        #if REND_GLOW == 0
          q.xy=rendPanel(i,q.x,position.y+1.0);
        #endif
        q.x=(anchor+(q.x-anchor)*(1.0+.8*exitProgress))*rl(i);
        #if REND_GLOW == 1
          q.yz*=rw(i)*5.5*.375*taper;if(vEcho>.5)q.yz*=1.5;if(age<0.0)q.yz*=.10;
        #else
          q.z*=.008*spatialTaper;q*=2.0;
        #endif
        #if REND_GLOW == 1
          // Only the soft halo faces the camera; its axis and depth follow the 3D cut.
          vec4 mv=modelViewMatrix*vec4(rc(i)+(frame[0]*q.x)*uSize,1.0);
          vec3 direction=mat3(modelViewMatrix)*frame[0];vec2 across=normalize(vec2(-direction.y,direction.x)+vec2(.00001,0.0));
          mv.xy+=across*q.y*uSize*length(modelViewMatrix[1].xyz);gl_Position=projectionMatrix*mv;
        #else
          gl_Position=projectionMatrix*modelViewMatrix*vec4(rendPanelCenter(i)+rf(i)*q*uSize,1.0);
        #endif
        vScreen=gl_Position;vShift=(projectionMatrix*vec4(mat3(modelViewMatrix)*frame[0],0.0)).xy;
      }`;
			for (let i = 0; i < 32; i++) add(new THREE.BoxGeometry(2, 2, 2, 16, 1, 1), [
				0,
				0,
				0
			], [
				0,
				0,
				0,
				0
			], i);
			const coreMaterial = spatialMaterial(`${spatialSampling}
      varying float vAlpha,vAge,vExit;
      void main(){
        if(vAlpha<.003)discard;
        float reveal=smoothstep(0.0,.04,vAge),fade=1.0-vExit;
        vec4 background=displacedScene(2.0*reveal*fade);
        float alpha=vAlpha*fade*fade;
        if(alpha<.003)discard;
        // This pass only displaces the opaque background. All blade light is
        // supplied by the existing additive glow mesh in the transmission input.
        gl_FragColor=vec4(background.rgb,alpha*background.a);${output}
      }`, vertex, { REND_GLOW: 0 });
			mesh(merged(), coreMaterial, 0).name = "utility-rend-cuts";
			const halos = [];
			for (let echo = 0; echo < 2; echo++) for (let i = 0; i < 32; i++) halos.push({
				geometry: new THREE.PlaneGeometry(2, 2, echo ? 8 : 16, 1),
				center: [
					0,
					0,
					0
				],
				data: [
					echo,
					0,
					0,
					0
				],
				unit: i
			});
			const glowMaterial = shader(`uniform vec3 uColor;varying float vEcho,vBand,vTaper,vAlpha,vAge,vExit;
      void main(){if(vAlpha<.003)discard;float radial=abs(vBand)/max(.00001,vTaper)*5.5;
        float halo=(exp(-pow((radial-1.02)*1.3,2.0))*.60+exp(-pow((radial-1.0)*.53,2.0))*.16)*smoothstep(.73,1.10,radial);
        // The blade and halo are captured together for spatial sampling.
        // Opaque foreground geometry still depth-occludes the light.
        float distanceToBlade=abs(vBand)-(.65/5.5)*max(vTaper,0.0);
        float aa=clamp(fwidth(distanceToBlade),.0001,.5/5.5);
        float blade=(1.0-smoothstep(-aa,aa,distanceToBlade))*step(.001,vTaper);
        float alpha=max(halo*(.55+.45*uDetail),blade)*vAlpha*pow(1.0-vExit,vEcho>.5?1.0:2.0);
        vec3 color=mix(uColor,mix(uColor,vec3(1.0),vEcho>.5?.55:.88)*1.35,blade);
        if(alpha<.003)discard;gl_FragColor=vec4(color,alpha);${output}
      }`, vertex, {}, true, { REND_GLOW: 1 });
			glowMaterial.userData.ownLifecycle = true;
			glowMaterial.transparent = false;
			mesh(merged(halos), glowMaterial, 1).name = "utility-rend-glow";
			const debris = spatialMaterial(`${spatialSampling}
      uniform vec3 uColor;varying float vAlpha,vTone;
      void main(){
        if(vAlpha<.003)discard;
        vec4 background=displacedScene(5.0*(.65+.65*vTone)*vAlpha);
        // Only the shifted background is visible: no tint, surface lighting or
        // unshifted image blended into the slice. Alpha is for lifetime fade only.
        gl_FragColor=vec4(background.rgb,vAlpha*background.a);${output}
      }`, `${paths}
      attribute vec4 seed;varying float vAlpha,vTone;varying vec4 vScreen;varying vec2 vShift;
      void main(){
        float i=floor(seed.x*uQuantity),impulseAge=max(0.0,uTime-REND_RELEASE),kick=1.0-exp(-5.0*impulseAge);
        vTone=seed.w;vAlpha=smoothstep(0.0,.045,impulseAge)*(1.0-smoothstep(2.2+seed.z*.15,3.4,uTime));
        float shardScale=rendShardScale(seed);
        vec3 shape=rendShardShape(seed);
        vec3 q=rendShardVertex(position.xy,shape,seed)*shardScale;
        float growth=1.0+.65*smoothstep(0.0,.10,impulseAge);q*=growth;
        float a=seed.y*6.283185+(seed.x<.5?-1.0:1.0)*(.7+.5*seed.z)*kick;
        q.xy=mat2(cos(a),-sin(a),sin(a),cos(a))*q.xy;
        mat3 frame=rf(i);
        vec3 p=rc(i)+frame*vec3((seed.y*2.0-1.0)*rl(i),(seed.z-.5)*.15,(seed.w-.5)*.15)*uSize;
        // Reserve the full rotating shard radius at birth. No moving floor clamp,
        // gravity or downward drift: shards hang in space as their impulse slows.
        float radius=rendShardRadius(shape,seed)*shardScale*1.65;
        p.y=max(p.y,(.02+radius)*uSize);
        vec3 direction=p-rendCenter();direction.y=max(0.0,direction.y);
        if(length(direction)<.01*uSize)direction=vec3(cos(seed.x*6.283185),0.0,sin(seed.x*6.283185));
        p+=normalize(direction)*2.2*uSize*kick;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p+frame*q*uSize,1.0);
        vScreen=gl_Position;vShift=(projectionMatrix*vec4(mat3(modelViewMatrix)*frame[0],0.0)).xy*(seed.w<.5?-1.0:1.0);
      }`);
			const shardGeometry = new THREE.BufferGeometry();
			const h = 1 / Math.sqrt(3), a = [
				-h,
				-h,
				0
			], b = [
				h,
				-h,
				0
			], c = [
				h,
				h,
				0
			], d = [
				-h,
				h,
				0
			];
			shardGeometry.setAttribute("position", new THREE.Float32BufferAttribute([
				...a,
				...b,
				...c,
				...a,
				...c,
				...d,
				...c,
				...b,
				...a,
				...d,
				...c,
				...a
			], 3));
			shardGeometry.setAttribute("uv", new THREE.Float32BufferAttribute([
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
				1,
				1,
				1,
				0,
				0,
				0,
				0,
				1,
				1,
				1,
				0,
				0
			], 2));
			shardGeometry.computeVertexNormals();
			const shards = instanced(shardGeometry, Math.min(cap, 128), 1, debris, 1);
			shards.name = "utility-rend-particles";
			const cuts = ctx.group.getObjectByName("utility-rend-cuts"), light = ctx.group.getObjectByName("utility-rend-glow");
			ctx.animated.push(() => {
				cuts.visible = ctx.uniforms.uPanelCount.value > 0 && ctx.uniforms.uTime.value >= .2 && ctx.uniforms.uTime.value < 1.2;
				light.visible = ctx.uniforms.uTime.value > 0 && ctx.uniforms.uTime.value < 1.9;
				shards.visible = ctx.uniforms.uTime.value > 1 && ctx.uniforms.uTime.value < 3.4;
			});
			const impact = shader(`
      uniform vec3 uColor;
      varying vec2 vLocal;varying float vAlpha;
      void main(){
        if(vAlpha<.003)discard;
        float diamond=abs(vLocal.x)+abs(vLocal.y)*1.15;
        float core=1.0-smoothstep(.03,.28,diamond);
        float halo=pow(max(0.0,1.0-diamond),2.0);
        float alpha=vAlpha*(core*.75+halo*.65)*(.75+.25*uDetail);
        vec3 color=mix(uColor,vec3(1.0),core*.86);
        if(alpha<.003)discard;gl_FragColor=vec4(color,clamp(alpha,0.0,1.0));${output}
      }`, `
      ${paths}
      varying vec2 vLocal;varying float vAlpha;
      void main(){
        vLocal=position.xy;
        vAlpha=smoothstep(REND_RELEASE,REND_RELEASE+.025,uTime)*(1.0-smoothstep(REND_RELEASE+.08,REND_RELEASE+.18,uTime));
        vec4 mv=modelViewMatrix*vec4(rendCenter(),1.0);
        mv.xy+=position.xy*.8*uSize*length(modelViewMatrix[1].xyz);
        gl_Position=projectionMatrix*mv;
      }`, {}, true);
			impact.userData.ownLifecycle = true;
			mesh(new THREE.PlaneGeometry(2, 2), impact, 1).name = "utility-rend-impact";
			return true;
		}
		if (effect === 0) {
			for (let i = 0; i < 9; i++) {
				const a = -1.15 + i * 2.3 / 9, b = -1.15 + (i + 1) * 2.3 / 9, m = (a + b) / 2;
				const center = [
					Math.cos(m) * 1.7,
					.1,
					Math.sin(m) * 1.7
				];
				for (const [inner, outer, depth, tone] of [[
					1.35,
					2.02,
					.13,
					.16
				], [
					1.95,
					2.07,
					.09,
					.88
				]]) {
					const geometry = arc(inner, outer, a, b, 1, depth, 5).translate(0, .1, 0);
					parts.push({
						geometry,
						center,
						data: [
							i / 8,
							m,
							0,
							tone
						]
					});
				}
				if (i < 7) {
					const geometry = arc(1.1, 1.19, a, b, 1, .055, 4).translate(0, .25, 0);
					parts.push({
						geometry,
						center: [
							Math.cos(m) * 1.15,
							.25,
							Math.sin(m) * 1.15
						],
						data: [
							i / 8,
							m,
							1,
							.55
						]
					});
				}
			}
			body(`
      float t=uTime/.65,sw=ease(t/.62),angle=-1.10+sw*1.82;
      float release=.27+aData.x*.17,peel=ease((uTime-release)/.16);
      p=c+q*(1.0-peel*.68);p.xz+=vec2(cos(aData.y),sin(aData.y))*peel*.32;
      p.y-=peel*peel*.34;p.y+=sin((aData.x+vUv.x/9.0)*3.14159)*.12;
      p.xz=turn(angle-peel*.13)*p.xz;n.xz=turn(angle-peel*.13)*n.xz;p*=uSize;
      float along=(aData.x*8.0+vUv.x)/9.0;
      vAlpha=smoothstep(-.04,.04,sw-along*.72)*smoothstep(0.0,.055,t)*(1.0-smoothstep(release+.09,release+.20,uTime));
    `, `color+=uColor*.055*pow(.5+.5*sin((vPart+vUv.x/9.0)*(16.0+uDetail*26.0)),10.0);`);
		} else if (effect === 1) {
			for (let i = 0; i < 13; i++) {
				const x = -2.25 + i * .36, z = Math.sin(i * 2.2) * .19 + Math.sin(i * .79) * .14;
				const next = [
					x + .37,
					.016,
					Math.sin((i + 1) * 2.2) * .19 + Math.sin((i + 1) * .79) * .14
				];
				add(segment([
					x,
					.016,
					z
				], next, .038 + i % 3 * .007, 4), [
					0,
					0,
					0
				], [
					i / 12,
					0,
					0,
					.8
				]);
				for (let side = -1; side <= 1; side += 2) {
					const salt = i * 2 + (side === 1 ? 1 : 0), jitter = Math.sin(salt * 7.3) * .11;
					const geo = new THREE.DodecahedronGeometry(1, 0).scale(.15 + salt % 4 * .045, .12 + salt % 3 * .055, .18 + salt % 5 * .035);
					geo.rotateZ(jitter * 2.3);
					geo.rotateY(salt * 1.71);
					geo.rotateX(jitter * 1.5);
					add(geo, [
						x + jitter,
						.09,
						z + side * (.22 + salt % 3 * .095)
					], [
						i / 12,
						side,
						1,
						-1
					], i);
					if ((i + side) % 3 !== 0) {
						const tip = [
							.1 + jitter,
							.026,
							side * (.3 + salt % 4 * .12)
						];
						add(segment([
							0,
							0,
							0
						], tip, .018, 4), [
							x,
							.033,
							z
						], [
							i / 12,
							side,
							2,
							.65
						]);
						if (i % 2 === 0) add(segment(tip, [
							tip[0] + .14,
							tip[1],
							tip[2] + side * .1
						], .012, 4), [
							x,
							.033,
							z
						], [
							i / 12,
							side,
							2,
							.55
						]);
					}
				}
			}
			for (let i = 13; i < 26; i++) for (let side = -1; side <= 1; side += 2) {
				const x = -2.25 + i * .36, z = Math.sin(i * 2.2) * .19 + Math.sin(i * .79) * .14;
				const salt = i * 2 + (side === 1 ? 1 : 0), jitter = Math.sin(salt * 7.3) * .11;
				const geo = new THREE.DodecahedronGeometry(1, 0).scale(.15 + salt % 4 * .045, .12 + salt % 3 * .055, .18 + salt % 5 * .035);
				geo.rotateZ(jitter * 2.3);
				geo.rotateY(salt * 1.71);
				geo.rotateX(jitter * 1.5);
				add(geo, [
					x + jitter,
					.09,
					z + side * (.22 + salt % 3 * .095)
				], [
					i / 12,
					side,
					1,
					-1
				], i);
			}
			body(`
      float path=aData.x;
      if(aUnit>=0.0&&uQuantity!=13.0)path=aUnit/max(1.0,uQuantity-1.0);
      float arrival=.1+path*.62,age=uTime-arrival;
      float hit=ease(age/.11),settle=smoothstep(.12,.75,age);
      if(aData.z>.5&&aData.z<1.5){q.xz=turn(aData.y*hit*(1.0-settle)*.27)*q.xz;p=c+q;
        p.y+=sin(sat(age/.72)*3.14159)*(.36+rand(path)*.2);p.z+=aData.y*hit*(1.0-settle)*.15;
        if(uQuantity!=13.0){float index=path*12.0;
          p.x+=(index-aUnit)*.36;
          p.z+=sin(index*2.2)*.19+sin(index*.79)*.14-sin(aUnit*2.2)*.19-sin(aUnit*.79)*.14;}
      }
      p.z*=uSize;p.y*=uSize;
      vAlpha=smoothstep(-.02,.055,age)*(1.0-smoothstep(1.28,1.8,uTime));
      if(aUnit>=0.0)vAlpha*=step(aUnit+.5,uQuantity);
    `, `if(vTone>=0.0){color=mix(uColor,vec3(1.0,.89,.4),.45+.35*sin(vP.x*(5.0+3.0*uDetail)-uTime*9.0));alpha*=.8+.2*sin(vP.x*13.0+uTime*3.0);}`);
		} else if (effect === 2 || effect === 3) {
			const tiles = effect === 2 ? 7 : 4;
			for (let i = 0; i < tiles; i++) {
				const angle = (i - 1) * TAU / 6, rad = i === 0 ? 0 : .98;
				const front = Math.sqrt(1.18 * 1.18 - rad * rad), normal = new THREE.Vector3(front, Math.cos(angle) * rad, Math.sin(angle) * rad).normalize();
				const center = [
					front - .28,
					.9 + Math.cos(angle) * rad,
					Math.sin(angle) * rad
				];
				const orient = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
				const geo = new THREE.CylinderGeometry(.51, .51, .17, 6, 1, false);
				geo.applyQuaternion(orient);
				add(geo, center, [
					i / (tiles - 1),
					angle,
					0,
					.08
				], i);
				const inset = new THREE.CylinderGeometry(.425, .425, .026, 6, 1, false);
				inset.applyQuaternion(orient);
				add(inset, [
					center[0] + normal.x * .1,
					center[1] + normal.y * .1,
					center[2] + normal.z * .1
				], [
					i / (tiles - 1),
					angle,
					1,
					.42
				], i);
			}
			if (effect === 3) for (let i = 0; i < 9; i++) {
				const a = i * TAU / 9;
				const c = [
					.8,
					.9 + Math.cos(a) * .25,
					Math.sin(a) * .25
				];
				const g = facet(.07, .22, .07);
				g.rotateX(a);
				add(g, c, [
					i / 9,
					a,
					2,
					.9
				]);
			}
			if (effect === 3) {
				add(segment([
					1.01,
					.54,
					0
				], [
					1.01,
					1.26,
					0
				], .014, 4), [
					0,
					0,
					0
				], [
					0,
					0,
					3,
					1
				]);
				add(segment([
					1.01,
					.83,
					-.31
				], [
					1.01,
					.97,
					.31
				], .012, 4), [
					0,
					0,
					0
				], [
					0,
					0,
					3,
					1
				]);
			}
			body(effect === 2 ? `
      float start=smoothstep(aData.x*.38,aData.x*.38+.60,uLifeStart);
      float close=smoothstep(aData.x*.16,.83+aData.x*.16,uLifeEnd);
      float visible=start*(1.0-close);
      p=c+q*(.78+.22*visible);p.x+=(1.0-start)*.45+close*.32;
      p.y+=(1.0-start)*cos(aData.y)*.17;p.z+=(1.0-start)*sin(aData.y)*.17;
      p*=uSize;vAlpha=visible*fadeEnd()*step(aUnit+.5,uQuantity);
    ` : `
      float t=uTime/.55,pressure=sin(sat(t/.34)*3.14159);
      float rebound=sin(sat((t-.34)/.27)*3.14159);
      float strength=aData.x<.01?.54:.16*(1.0-aData.x*.45);
      p.x-=pressure*strength;p.x+=rebound*strength*.27;
      if(aData.z<1.5){p.y+=(c.y-.9)*pressure*.10;p.z+=c.z*pressure*.10;}
      if(aData.z>1.5&&aData.z<2.5){float spread=ease((t-.25)/.65);p=c+q*(1.0-spread*.6);p.y+=cos(aData.y)*spread*1.0;p.z+=sin(aData.y)*spread*1.0;p.x+=spread*.35;}
      p*=uSize;vAlpha=smoothstep(0.0,.06,t)*(1.0-smoothstep(.52,1.0,t));
      if(aData.z>2.5)vAlpha*=1.0-smoothstep(.08,.22,t);
      if(aUnit>=0.0)vAlpha*=step(aUnit+.5,uQuantity);
    `, effect === 2 ? `float line=pow(.5+.5*sin((vP.y+vP.z*.6)*(10.0+uDetail*8.0)),24.0);color+=uColor*line*.10;` : `color=mix(color,vec3(1.0),.48*(1.0-smoothstep(0.0,.23,uTime)));color+=uColor*.08*pow(.5+.5*sin(vP.y*(10.0+uDetail*12.0)+vP.z*11.0),12.0);`);
		} else if (effect === 4) {
			for (let i = 0; i < 16; i++) {
				const a = i * TAU / 16, b = (i + .8) * TAU / 16;
				add(arc(.92, 1.08, a, b, 1.35, .18, 3, true), [
					0,
					1.45,
					0
				], [
					i / 16,
					a,
					0,
					.18
				]);
				add(arc(.975, 1.01, a + .025, b - .025, 1.35, .025, 3, true), [
					.107,
					1.45,
					0
				], [
					i / 16,
					a,
					1,
					.92
				]);
			}
			body(`
      float s=smoothstep(aData.x*.3,aData.x*.3+.64,uLifeStart);
      float e=smoothstep(aData.x*.15,.82+aData.x*.15,uLifeEnd);
      float fold=(1.0-s)*.17+e*.15;p.y-=1.45;p.yz*=1.0+fold;p.y+=1.45;
      p.x+=(1.0-s)*sin(aData.y*2.0)*.28;p*=uSize;
      vAlpha=s*(1.0-e)*fadeEnd();
    `, `color+=uColor*.10*sin(vPart*25.13-uTime*1.4);`, "utility-gate-frame");
			const membrane = new THREE.CircleGeometry(.94, 48);
			membrane.rotateY(Math.PI / 2);
			membrane.scale(1, 1.35, 1);
			body(`
      float s=grow(),close=1.0-smoothstep(0.0,.82,uLifeEnd);
      p.y-=1.45;p.z*=max(.012,s*close);p.y*=.7+.3*s*close;p.y+=1.45;p*=uSize;
      vAlpha=s*close*fadeEnd();
    `, `
      vec2 q=(vUv-.5)*2.0;float r=length(q);float a=atan(q.y,q.x);
      float swirl=.5+.5*sin(r*(10.0+uDetail*5.0)-a*3.0-uTime*3.25);
      vec2 starUv=(q+vec2(sin(uTime*.08)*.1,uTime*.009))*(12.0+uDetail*2.0);
      vec2 grid=floor(starUv);
      vec2 cell=fract(starUv)-.5;
      float cross=max(pow(max(0.0,1.0-abs(cell.x)*13.0),3.0)*max(0.0,1.0-abs(cell.y)*3.2),pow(max(0.0,1.0-abs(cell.y)*13.0),3.0)*max(0.0,1.0-abs(cell.x)*3.2));
      float star=step(.963,rand(dot(grid,vec2(1.0,71.0))))*cross*(.72+.28*sin(uTime+grid.x));
      color=mix(uColor*.035,uColor*.23,swirl*.17+smoothstep(.55,1.0,r)*.55);
      color+=mix(uColor,vec3(1.0),.8)*star*2.0;alpha*=.50*(1.0-smoothstep(.96,1.0,r));
    `, "utility-star-membrane", [{
				geometry: membrane.translate(0, 1.45, 0),
				center: [
					0,
					1.45,
					0
				],
				data: [
					0,
					0,
					0,
					0
				]
			}]);
		} else if (effect === 5 || effect === 8) {
			if (effect === 5) {
				for (let strand = 0; strand < 3; strand++) {
					const tube = new THREE.CylinderGeometry(.011, .011, 4.8, 5, 36, true);
					tube.rotateZ(Math.PI / 2);
					add(tube, [
						0,
						0,
						0
					], [
						strand / 3,
						strand * TAU / 3,
						0,
						.25
					]);
				}
				for (let i = 0; i < 18; i++) {
					const a = i % 3 * TAU / 3;
					const g = new THREE.SphereGeometry(1, 8, 5);
					g.scale(.22, .15, .15);
					add(g, [
						0,
						0,
						0
					], [
						i / 9,
						a,
						1,
						.68
					]);
					const tail = new THREE.ConeGeometry(.12, .44, 5, 1, true);
					tail.rotateZ(-Math.PI / 2);
					tail.translate(.24, 0, 0);
					add(tail, [
						0,
						0,
						0
					], [
						i / 9,
						a,
						2,
						.16
					]);
				}
				for (let end = 0; end < 2; end++) for (let i = 0; i < 5; i++) add(arc(end === 0 ? .27 : .16, end === 0 ? .31 : .19, i * TAU / 5, (i + .7) * TAU / 5, 1, .035, 4, true), [
					end === 0 ? -2.4 : 2.4,
					0,
					0
				], [
					i / 5,
					i * TAU / 5,
					3 + end,
					.5
				]);
				body(`
        float travel=.60,t=uTime/travel,a=aData.y;
        if(aData.z<.5){
          float f=(p.x+2.4)/4.8;float envelope=sin(f*3.14159);
          p.y+=sin(f*3.0+a)*.34*envelope;p.z+=cos(f*3.0+a)*.34*envelope;
          float front=smoothstep(-.04,.06,uTime/.35-(1.0-f));
          float stoppedFor=max(0.0,uTime-uStopTime);
          float drain=smoothstep(-.05,.08,1.0-f-stoppedFor/travel);
          float end=uStopTime<0.0?1.0:mix(1.0,drain,smoothstep(0.0,.08,stoppedFor));
          vAlpha=front*end*grow()*fadeEnd()*.28;
        }else if(aData.z>2.5){
          p=c+q*vec3(uSize/max(uStretch,.001),uSize,uSize);p.yz/=uSize;
          vAlpha=grow()*fadeEnd()*(1.0-smoothstep(.35,1.0,uLifeEnd))*.65;
        }else{
          float index=floor(aData.x*9.0+.5);
          float offset=uQuantity==9.0?aData.x:index/uQuantity;
          float cycle=t+offset,phase=fract(cycle),birth=(floor(cycle)-offset)*travel;
          float f=1.0-phase;float envelope=sin(phase*3.14159);
          float live=step(0.0,birth)*(uStopTime<0.0?1.0:1.0-step(uStopTime+.00001,birth));
          p.x=p.x*uSize/max(uStretch,.001)+(f-.5)*4.8;
          p.y+=sin(f*3.0+a)*.34*envelope;p.z+=cos(f*3.0+a)*.34*envelope;
          vAlpha=live*smoothstep(0.0,.08,phase)*(1.0-smoothstep(.82,1.0,phase))*fadeEnd()*step(index+.5,uQuantity);
        }
        p.yz*=uSize;
      `, `if(vTone>.5)color=mix(uColor*.7,vec3(.86,1.0,.93),.62)*(.92+.08*sin((vP.x*28.0+vP.y*19.0)*uDetail));`);
			} else {
				for (let i = 0; i < 16; i++) {
					const phase = (i / 8 + Math.sin(i * 2.3) * .018 + 1) % 1;
					add(new THREE.SphereGeometry(1, 10, 7), [
						0,
						0,
						0
					], [
						phase,
						i * 2.37,
						0,
						.14 + i % 3 * .035
					]);
				}
				for (let i = 0; i < 5; i++) {
					const drop = new THREE.SphereGeometry(1, 7, 5);
					drop.scale(.09, .065, .065);
					add(drop, [
						0,
						0,
						0
					], [
						i / 5 + .03,
						i * 2.19,
						2,
						.26
					]);
				}
				function splashTongue() {
					const pos = [], uv = [], rings = [];
					for (let row = 0; row <= 8; row++) {
						const h = row / 8, ring = [], width = .17 * Math.pow(1 - h, .72) + .006, thickness = .065 * (1 - h) + .004;
						for (let side = 0; side < 6; side++) {
							const a = side * TAU / 6;
							ring.push([
								h,
								Math.cos(a) * width,
								Math.sin(a) * thickness
							]);
						}
						rings.push(ring);
					}
					const tri = (a, b, c) => {
						pos.push(...a, ...b, ...c);
						uv.push(a[0], a[1] + .5, b[0], b[1] + .5, c[0], c[1] + .5);
					};
					for (let row = 0; row < 8; row++) for (let side = 0; side < 6; side++) {
						const n = (side + 1) % 6;
						tri(rings[row][side], rings[row + 1][side], rings[row + 1][n]);
						tri(rings[row][side], rings[row + 1][n], rings[row][n]);
					}
					for (let side = 0; side < 6; side++) {
						const n = (side + 1) % 6;
						tri([
							0,
							0,
							0
						], rings[0][n], rings[0][side]);
						tri([
							1,
							0,
							0
						], rings[8][side], rings[8][n]);
					}
					const g = new THREE.BufferGeometry();
					g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
					g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
					g.computeVertexNormals();
					return g;
				}
				const directions = [
					-.4,
					.65,
					1.8,
					3.05,
					4.65
				];
				for (let i = 0; i < 5; i++) {
					const phase = (i * .213 + .07) % 1, a = directions[i];
					add(splashTongue(), [
						0,
						0,
						0
					], [
						phase,
						a,
						1,
						.24
					]);
					const drop = new THREE.SphereGeometry(1, 8, 6);
					drop.scale(.1 + i % 2 * .025, .12 + i % 3 * .018, .1 + i % 2 * .025);
					add(drop, [
						0,
						0,
						0
					], [
						phase,
						a,
						3,
						.36
					]);
				}
				body(`
        if(aData.z<.5){
          float index=floor(aData.y/2.37+.5);
          float offset=uQuantity==8.0?aData.x:fract(aData.x+index*(1.0/uQuantity-1.0/8.0));
          float travel=.25,cycle=uTime/travel+offset,phase=fract(cycle),birth=(floor(cycle)-offset)*travel;
          float live=step(0.0,birth)*(uStopTime<0.0?1.0:1.0-step(uStopTime+.00001,birth));
          float bulb=smoothstep(-1.0,.35,q.x),envelope=pow(max(0.0,sin(phase*3.14159)),.28);
          float radius=(.075+phase*.24)*(.87+.13*sin(aData.y))*envelope;
          float neck=.25+.75*bulb,irregular=1.0+.095*sin(q.x*5.0+aData.y+phase*3.0);
          float length=min(.43+.07*rand(aData.y),min(phase,1.0-phase)*4.55);
          p.x=-2.4+phase*4.8+q.x*length;
          p.y=q.y*radius*neck*irregular+sin(phase*5.0+aData.y)*.045*envelope;
          p.z=q.z*radius*neck*irregular+cos(phase*6.0+aData.y)*.035*envelope;
          vAlpha=live*smoothstep(0.0,.045,phase)*(1.0-smoothstep(.95,1.0,phase))*fadeEnd()*step(index+.5,uQuantity);
        }else if(aData.z>1.5&&aData.z<2.5){
          float travel=.25,cycle=uTime/travel+aData.x,phase=fract(cycle),birth=(floor(cycle)-aData.x)*travel;
          float live=step(0.0,birth)*(uStopTime<0.0?1.0:1.0-step(uStopTime+.00001,birth));
          p.x=-2.4+phase*4.8+q.x*min(1.0,phase*12.0)*min(1.0,(1.0-phase)*12.0);
          float radial=(.12+phase*.38)*sin(phase*3.14159);
          p.y=q.y+cos(aData.y)*radial-.10*phase*phase;p.z=q.z+sin(aData.y)*radial;
          vAlpha=live*smoothstep(.02,.10,phase)*(1.0-smoothstep(.84,1.0,phase))*fadeEnd();
        }else if(aData.z<1.5){
          float period=.38,cycle=(uTime-.25)/period+aData.x,phase=fract(cycle);
          float source=(floor(cycle)-aData.x)*period;
          float live=step(0.0,source)*(uStopTime<0.0?1.0:1.0-step(uStopTime+.00001,source));
          float h=q.x,extend=ease(phase/.40),retreat=smoothstep(.43,.82,phase);
          float reach=.59+.16*rand(aData.y),radial=.13+reach*h*extend;
          float width=1.0-retreat*.68;
          float bow=.13*sin(h*3.14159)-.23*h*h;
          p.x=2.30+(bow+q.z)*uSize/max(uStretch,.001);
          p.y=cos(aData.y)*radial-q.y*width*sin(aData.y);
          p.z=sin(aData.y)*radial+q.y*width*cos(aData.y);
          n=normalize(vec3(normal.z,normal.y*cos(aData.y)-normal.x*sin(aData.y),normal.y*sin(aData.y)+normal.x*cos(aData.y)));
          float rootRetreat=smoothstep(-.06,.06,h-retreat*1.16);
          vAlpha=live*smoothstep(0.0,.08,phase)*(1.0-smoothstep(.67,.83,phase))*rootRetreat*(1.0-smoothstep(.78,1.0,uLifeEnd));
        }else{
          // A drop is born at the tongue tip, then moves independently under gravity.
          float period=.38,cycle=(uTime-.36)/period+aData.x,phase=fract(cycle),age=phase*period;
          float source=(floor(cycle)-aData.x)*period;
          float live=step(0.0,source)*(uStopTime<0.0?1.0:1.0-step(uStopTime+.00001,source));
          float reach=.59+.16*rand(aData.y),radial=.13+reach+age*(.90+.20*rand(aData.y+1.0));
          p.x=2.07+(q.x+age*.22)*uSize/max(uStretch,.001);
          p.y=q.y+cos(aData.y)*radial+.20*age-6.0*age*age;
          p.z=q.z+sin(aData.y)*radial;
          vAlpha=live*smoothstep(0.0,.018,age)*(1.0-smoothstep(.20,.30,age))*(1.0-smoothstep(.94,1.0,uLifeEnd));
        }
        p.yz*=uSize;
      `, `
        float streak=.5+.5*sin(vP.x*(7.0+uDetail*5.0)+vP.y*8.0-uTime*8.0);
        color=mix(color,mix(uColor,vec3(.93,1.0,.35),.52),smoothstep(.67,.86,streak)*.26);
      `);
			}
		} else if (effect === 6) {
			function petal() {
				const positions = [], uv = [], vertices = [];
				for (let i = 0; i <= 9; i++) {
					const h = i / 9, width = .46 * Math.pow(Math.sin(h * Math.PI), .75) + .012;
					vertices.push([
						[
							-width,
							h,
							-.045
						],
						[
							width,
							h,
							-.045
						],
						[
							-width,
							h,
							.045
						],
						[
							width,
							h,
							.045
						]
					]);
				}
				const tri = (a, b, c) => {
					positions.push(...a, ...b, ...c);
					uv.push(a[0] + .5, a[1], b[0] + .5, b[1], c[0] + .5, c[1]);
				};
				for (let i = 0; i < 9; i++) {
					const a = vertices[i], b = vertices[i + 1];
					for (const [j, k] of [
						[0, 1],
						[1, 3],
						[3, 2],
						[2, 0]
					]) {
						tri(a[j], b[j], b[k]);
						tri(a[j], b[k], a[k]);
					}
				}
				const g = new THREE.BufferGeometry();
				g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
				g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
				g.computeVertexNormals();
				return g;
			}
			for (let ring = 0; ring < 2; ring++) for (let i = 0; i < 14; i++) {
				const a = (i + ring * .5) * TAU / 7;
				add(petal(), [
					0,
					0,
					0
				], [
					i / 7,
					a,
					ring,
					.21 + ring * .18
				], i * 2 + ring);
			}
			for (let i = 0; i < 5; i++) {
				const a = i * TAU / 5;
				add(facet(.06, .14, .06), [
					Math.cos(a) * .28,
					.1,
					Math.sin(a) * .28
				], [
					i / 5,
					a,
					2,
					.75
				]);
			}
			body(`
      float phase=aData.x,angle=aData.y;
      if(aUnit>=0.0&&uQuantity!=14.0){
        float ringCount=max(1.0,floor((uQuantity+1.0-aData.z)/2.0));
        float index=floor(aUnit/2.0);phase=index/ringCount;
        angle=(index+aData.z*.5)*6.28318530718/ringCount;
      }
      float t=uTime/2.2,gather=ease(t/.17),rise=ease((t-.12)/.46),open=ease((t-.26-phase*.035)/.38);
      float dissolve=smoothstep(.68,1.0,t);
      if(aData.z<1.5){
        float h=q.y,spread=.11+open*(.94-aData.z*.20),bend=.25*open;
        float radial=(1.0-gather)*.43+.10+h*spread+h*h*bend;
        float height=.05+rise*.29+h*(.11+rise*1.65)-h*h*.38*open;
        float dr=spread+2.0*h*bend,dy=.11+rise*1.65-h*.76*open;
        vec2 normalProfile=normalize(vec2(dy,-dr));
        radial+=q.z*normalProfile.x;height+=q.z*normalProfile.y;
        float widthScale=.34+rise*.66;
        if(uQuantity>14.0){
          float ringCount=max(1.0,floor((uQuantity+1.0-aData.z)/2.0));
          float halfGap=(radial-q.z*normalProfile.x)*tan(3.14159265359/ringCount)*.82;
          widthScale=min(widthScale*7.0/ringCount,halfGap/max(abs(q.x),.012));
        }
        p=vec3(cos(angle)*radial-q.x*widthScale*sin(angle),height+dissolve*.32,sin(angle)*radial+q.x*widthScale*cos(angle));
        n=normalize(vec3(cos(angle)*normalProfile.x,normalProfile.y,sin(angle)*normalProfile.x)*normal.z+vec3(-sin(angle),0.0,cos(angle))*normal.x+vec3(cos(angle)*dr,dy,sin(angle)*dr)*normal.y);
        vAlpha=smoothstep(0.0,.08,t)*(1.0-dissolve)*step(aUnit+.5,uQuantity);
      }else{p.y+=rise*2.05+dissolve*.2;p.xz*=1.0+rise*.25;vAlpha=smoothstep(.23,.39,t)*(1.0-smoothstep(.7,.98,t));}
      p*=uSize;
    `, `color=mix(color,vec3(1.0,.98,.69),smoothstep(.3,2.0,vP.y/uSize)*.32);float vein=pow(.5+.5*cos((vP.x+vP.z)*(10.0+uDetail*9.0)),18.0);color+=uColor*vein*.07;`);
		} else if (effect === 7) {
			for (let i = 0; i < 18; i++) {
				const a = i * 2.39996, r = i === 0 ? 0 : .55 + .8 * (i % 3) / 2, c = [
					Math.cos(a) * r,
					0,
					Math.sin(a) * r
				];
				const lance = facet(.13, .64, .13);
				lance.translate(0, .64, 0);
				add(lance, c, [
					i / 9,
					a,
					0,
					.27
				]);
				for (let j = 0; j < 3; j++) {
					const shard = facet(.075, .15, .075);
					shard.rotateZ((j - 1) * .8);
					add(shard, c, [
						i / 9,
						a + j * TAU / 3,
						1,
						.67
					]);
				}
				add(new THREE.CylinderGeometry(.25, .31, .045, 6, 1, false), [
					c[0],
					.025,
					c[2]
				], [
					i / 9,
					a,
					2,
					.12
				]);
			}
			body(`
      float index=floor(aData.x*9.0+.5);
      float offset=uQuantity==9.0?aData.x:index/uQuantity;
      float impact=.43+offset*1.05,age=uTime-impact;
      if(aData.z<.5){float fall=sat((age+.34)/.34);float y=(1.0-fall*fall)*2.55;
        p=c+q*uSize;p.y+=y;
        vAlpha=smoothstep(-.37,-.30,age)*(1.0-smoothstep(.015,.12,age));
      }else if(aData.z<1.5){float a=sat(age/.48);p=c+q*uSize*(1.0-a*.55);
        p.x+=cos(aData.y)*a*.43*uSize;p.z+=sin(aData.y)*a*.43*uSize;p.y+=sin(a*3.14159)*.40*uSize;
        vAlpha=smoothstep(0.0,.025,age)*(1.0-smoothstep(.20,.48,age));
      }else{p=c+q*uSize;float a=ease(age/.15);p.xz=c.xz+(p.xz-c.xz)*a;vAlpha=smoothstep(0.0,.04,age)*(1.0-smoothstep(.35,.85,age));}
      p.xz+=(uSpread-1.0)*c.xz;
      vAlpha*=(1.0-smoothstep(2.12,2.4,uTime))*step(index+.5,uQuantity);
    `, `color=mix(color,vec3(.86,.97,1.0),.19);color+=uColor*.08*pow(.5+.5*sin(vP.y*(12.0+uDetail*13.0)+vP.x*19.0),16.0);`);
		}
		const particleVertex = `${common}
    attribute vec4 seed;varying vec3 vN;varying float vAlpha,vTone;
    void main(){
      vec3 p=vec3(0.0);float size=.009+seed.w*.016;float a=seed.x*6.283185;
      float t=uTime,age=0.0;vAlpha=1.0;vTone=seed.w;
      #if UTILITY == 0
        float f=sat(t/.65);float spread=ease(f/.7);float angle=-1.7+seed.x*2.7+spread*.9;
        p=vec3(cos(angle)*(1.15+seed.z*1.2),.1+(seed.y-.5)*.5,sin(angle)*(1.15+seed.z*1.2));
        p*=uSize;vAlpha=smoothstep(.02,.13,f)*(1.0-smoothstep(.25+seed.y*.3,1.0,f));size*=1.0-f*.6;
      #elif UTILITY == 1
        float x=-2.2+seed.x*4.4;age=t-(.1+seed.x*.62);
        p=vec3(x,.05+max(0.0,age)*(1.3+seed.y)-max(0.0,age)*max(0.0,age)*2.2,sin(seed.x*27.0)*.20+(seed.z-.5)*age*.8);
        p.yz*=uSize;vAlpha=smoothstep(0.0,.08,age)*(1.0-smoothstep(.3,.85,age))*(1.0-smoothstep(1.5,1.8,t));
      #elif UTILITY == 2 || UTILITY == 4
        float f=fract(seed.y+t*.30);float radial=1.1+seed.z*.28;
        #if UTILITY == 2
          p=vec3(.7+seed.z*.1,.9+cos(a)*radial,sin(a)*radial);
        #elif UTILITY == 4
          p=vec3((seed.z-.5)*.25,1.45+cos(a)*1.4,sin(a)*1.04);
        #endif
        p*=uSize;vAlpha=sin(f*3.14159)*grow()*fadeEnd()*(1.0-uLifeEnd)*.7;
      #elif UTILITY == 3
        float f=sat(t/.55);float r=.15+ease(f)*(.45+seed.y*.9);
        p=vec3(.6+f*seed.z,.9+cos(a)*r,sin(a)*r);p*=uSize;
        vAlpha=smoothstep(0.0,.07,f)*(1.0-smoothstep(.25+seed.z*.25,1.0,f));
      #elif UTILITY == 5 || UTILITY == 8
        float travel=.62,cycle=t/travel+seed.y,f=fract(cycle),birth=(floor(cycle)-seed.y)*travel;
        float live=step(0.0,birth)*(uStopTime<0.0?1.0:1.0-step(uStopTime+.00001,birth));
        #if UTILITY == 5
          float path=1.0-f,lane=floor(seed.z*3.0)*2.0944;p.x=2.4-f*4.8;p.y=sin(path*3.0+lane)*sin(f*3.14159)*.34;p.z=cos(path*3.0+lane)*sin(f*3.14159)*.34;size*=.6;
        #else
          p.x=-2.4+f*4.8;p.y=cos(a)*(.08+f*.46)*seed.z;p.z=sin(a)*(.08+f*.46)*seed.z;size*=1.2;
        #endif
        p.yz*=uSize;vAlpha=live*smoothstep(0.0,.08,f)*(1.0-smoothstep(.78,1.0,f))*fadeEnd();
      #elif UTILITY == 6
        float f=sat(t/2.2);float rise=ease((f-seed.y*.22)/.7),r=(.2+seed.z*.9)*sin(rise*2.1);
        p=vec3(cos(a+rise)*r,rise*(1.5+seed.y*1.2),sin(a+rise)*r)*uSize;
        vAlpha=smoothstep(seed.y*.15,seed.y*.15+.13,f)*(1.0-smoothstep(.48+seed.z*.15,1.0,f));
      #elif UTILITY == 7
        // Keep decoration per landing sparse when fewer than nine lances are selected.
        float cell=floor(seed.x*max(9.0,uQuantity)),phi=cell*2.39996,r=cell<.5?0.0:.55+.8*mod(cell,3.0)/2.0;
        age=t-(.43+cell/uQuantity*1.05);float f=sat(age/.55);
        p=vec3(cos(phi)*r,0.0,sin(phi)*r)+vec3(cos(a)*f*.65,sin(f*3.14159)*(.2+seed.y*.5),sin(a)*f*.65)*uSize;
        p.xz+=(uSpread-1.0)*vec2(cos(phi)*r,sin(phi)*r);
        vAlpha=smoothstep(0.0,.03,age)*(1.0-smoothstep(.2,.55,age))*step(cell+.5,uQuantity);
      #endif
      vAlpha*=smoothstep(.42,.90,seed.w);
      #if UTILITY == 2 || UTILITY == 4
        size*=.52;vAlpha*=.38;
      #elif UTILITY == 5
        vAlpha*=.45;
      #elif UTILITY == 8
        vAlpha*=.55;
      #endif
      vec3 q=position*size*uSize;
      #if UTILITY == 0
        q.x*=3.2;q.y*=.35;q.z*=.65;q.xz=turn(-1.7+seed.x*2.7+ease(sat(uTime/.65)/.7)*.9+1.5708)*q.xz;
      #elif UTILITY == 1
        q.xz*=.55;q.y*=2.2;
      #elif UTILITY == 3 || UTILITY == 7
        q.y*=2.0;
      #elif UTILITY == 6
        q.xz*=.6;q.y*=1.6;
      #endif
      #if UTILITY == 5 || UTILITY == 8
        q.x/=max(uStretch,.001);
      #endif
      p+=q;vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
    }`;
		const pm = shader(`uniform vec3 uColor;varying vec3 vN;varying float vAlpha,vTone;
    void main(){if(vAlpha<.003)discard;float light=dot(normalize(vN),normalize(vec3(-.4,.8,.55)))*.5+.5;
      vec3 color=mix(uColor*.65,mix(uColor,vec3(1.0),.65),step(.48,light));
      gl_FragColor=vec4(color,vAlpha*.82);${output}}
  `, particleVertex, {}, false, { UTILITY: effect });
		pm.userData.ownLifecycle = true;
		const particles = instanced(new THREE.TetrahedronGeometry(1, 0), cap, 1, pm, 2);
		particles.name = "utility-detail-particles";
		return true;
	}

return buildUtilityEffect;
}
