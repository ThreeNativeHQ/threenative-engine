// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (ink-explosion-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	function buildInkExplosionEffect({ THREE, spec, cap, uniforms, animated, mesh, instanced, shader, noise, output }) {
		if (spec.id !== "fire-explosion" || spec.renderStyle !== "toon") return false;
		let state = (spec.seed ?? 119431) >>> 0;
		const random = () => {
			state = Math.imul(state, 1664525) + 1013904223 >>> 0;
			return state / 4294967296;
		};
		const field = `
    float hash3(vec3 p){p=fract(p*.3183099+vec3(.11,.17,.23));p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
    float field3(vec3 p){
      vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
      return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);
    }
    float turbulence(vec3 p){return field3(p)*.64+field3(p*2.03+5.1)*.26+field3(p*4.01-2.7)*.10;}
    vec3 hotColor(vec3 base,float heat){
      vec3 flame=min(base*(1.2+max(0.0,heat)*3.0),vec3(1.0));
      return mix(flame,vec3(1.0,.97,.85),smoothstep(.75,1.10,heat));
    }
  `;
		function opaque(material) {
			material.transparent = false;
			material.depthWrite = true;
			material.blending = THREE.NoBlending;
			material.side = THREE.FrontSide;
			return material;
		}
		function additive(material) {
			material.blending = THREE.AdditiveBlending;
			material.depthWrite = false;
			material.forceSinglePass = true;
			return material;
		}
		function patch(count, steps, sides, flatFirst = false) {
			const positions = [], uvs = [], seeds = [], indices = [];
			for (let id = 0; id < count; id++) {
				const offset = positions.length / 3, seed = [
					id,
					random(),
					random(),
					random()
				];
				const rows = flatFirst && id === 0 ? 1 : steps, columns = flatFirst && id === 0 ? 1 : sides;
				for (let u = 0; u <= rows; u++) for (let v = 0; v <= columns; v++) {
					positions.push(0, 0, 0);
					uvs.push(u / rows, v / columns);
					seeds.push(...seed);
				}
				for (let u = 0; u < rows; u++) for (let v = 0; v < columns; v++) {
					const a = offset + u * (columns + 1) + v, b = a + columns + 1;
					indices.push(a, b, a + 1, a + 1, b, b + 1);
				}
			}
			const geometry = new THREE.BufferGeometry();
			geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
			geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
			geometry.setAttribute("aSeed", new THREE.Float32BufferAttribute(seeds, 4));
			geometry.setIndex(indices);
			return geometry;
		}
		const positions = [], normals = [], lobes = [], seeds = [], indices = [], lobeSpecs = [];
		const sphere = new THREE.SphereGeometry(1, 24, 18);
		for (let id = 0; id < 18; id++) {
			const lower = id < 8, middle = id < 15, angle = id * 2.399963 + random() * .35;
			const radius = lower ? 1.12 + random() * .2 : middle ? .75 + random() * .25 : .35;
			const height = lower ? .61 + random() * .13 : middle ? 1.22 + random() * .18 : 1.75 + random() * .2;
			const size = lower ? .69 + random() * .18 : middle ? .65 + random() * .18 : .65 + random() * .15;
			const params = [
				Math.cos(angle) * radius,
				height,
				Math.sin(angle) * radius,
				size
			], seed = [
				random(),
				random(),
				random(),
				id
			], offset = positions.length / 3;
			lobeSpecs.push(params);
			for (let v = 0; v < sphere.attributes.position.count; v++) {
				positions.push(...sphere.attributes.position.array.slice(v * 3, v * 3 + 3));
				normals.push(...sphere.attributes.normal.array.slice(v * 3, v * 3 + 3));
				lobes.push(...params);
				seeds.push(...seed);
			}
			for (const index of sphere.index.array) indices.push(offset + index);
		}
		sphere.dispose();
		const volumeGeometry = new THREE.BufferGeometry();
		for (const [name, values, size] of [
			[
				"position",
				positions,
				3
			],
			[
				"normal",
				normals,
				3
			],
			[
				"aLobe",
				lobes,
				4
			],
			[
				"aSeed",
				seeds,
				4
			]
		]) volumeGeometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
		volumeGeometry.setIndex(indices);
		const cloud = mesh(volumeGeometry, opaque(shader(`
    uniform float uTime;uniform vec3 uColor;
    varying vec3 vLocal,vNormal,vView;varying float vHeight,vSeed;
    ${field}
    void main(){
      if(uTime<=0.0||uTime>=1.95)discard;
      vec3 flow=vLocal*2.5+vec3(vSeed*19.0,-uTime*.95,0.0);
      float broad=turbulence(flow),grain=field3(flow*3.4);
      // Holes open from below, then through the lifted crown. Shared 3D noise
      // keeps erosion attached to the volume as the viewing angle changes.
      float burn=smoothstep(.45,2.10,uTime)*.95+(1.0-smoothstep(.0,3.2,vHeight))*.40;
      if(broad+.19<burn)discard;
      vec3 n=normalize(vNormal),view=normalize(-vView);
      float rim=pow(1.0-max(0.0,dot(n,view)),2.4);
      float heat=1.20-uTime*1.9+(vHeight-1.2)*.30+rim*.65+(broad-.5)*.25+vSeed*.05;
      heat-=sin(clamp((uTime-.15)/.80,0.0,1.0)*3.141593)*.12;
      float flame=smoothstep(.32,.68,heat);
      float light=.45+.55*max(0.0,dot(n,normalize(vec3(-.35,.8,.5))));
      vec3 soot=mix(vec3(.003,.0035,.005),vec3(.022,.023,.028),light*(.65+broad*.35));
      soot*=.86+grain*.16*uDetail;
      vec3 color=mix(soot,hotColor(uColor,heat),flame);
      color=mix(color,vec3(1.0,.98,.88),smoothstep(.96,1.23,heat));
      float edge=(1.0-smoothstep(.0,.045,broad+.19-burn))*step(.60,uTime)*(1.0-smoothstep(.65,1.05,uTime));
      color=mix(color,hotColor(uColor,.55),edge*.6);
      gl_FragColor=vec4(color,1.0);${output}
    }`, `
    uniform float uTime;attribute vec4 aLobe,aSeed;
    varying vec3 vLocal,vNormal,vView;varying float vHeight,vSeed;
    ${field}
    vec3 lobeSurface(vec3 point,float t,vec4 seed,mat3 roll){
      float wrinkle=turbulence(point*2.5+seed.x*19.0+vec3(0.0,-t*.95,0.0));
      vec3 local=roll*point,shape=local*vec3(1.05,.88,1.0);
      shape.x+=local.y*local.y*(seed.y-.5)*.35;
      return shape*(.60+wrinkle*.88);
    }
    void main(){
      float t=uTime,launch=1.0-exp(-t*56.0),spread=1.0-exp(-t*32.0);
      float turn=t*(.65+aSeed.x*.55)*(aSeed.z>.5?1.0:-1.0),c=cos(turn),s=sin(turn);
      mat3 roll=mat3(c,s,0.0,-s,c,0.0,0.0,0.0,1.0);
      vLocal=position;vSeed=aSeed.x;
      float swell=(.78+launch*.22)*(1.0+min(t,.9)*.19);
      vec3 center=aLobe.xyz*vec3(spread,launch,spread);
      center.xz*=1.0+min(t,.9)*.12;
      center.y+=max(0.0,t-.3)*(.48+aSeed.y*.4);
      vec3 surface=lobeSurface(position,t,aSeed,roll);
      vec3 tangent=normalize(cross(normal,abs(normal.y)>.99?vec3(1,0,0):vec3(0,1,0))),bitangent=cross(normal,tangent);
      vec3 dx=lobeSurface(normalize(position+tangent*.012),t,aSeed,roll)-surface;
      vec3 dy=lobeSurface(normalize(position+bitangent*.012),t,aSeed,roll)-surface;
      vec3 p=center+surface*aLobe.w*swell;
      p.y=max(.025,p.y);vHeight=p.y;p*=uSize;p.y-=1.35;
      vec4 mv=modelViewMatrix*vec4(p,1.0);vView=mv.xyz;vNormal=normalMatrix*normalize(cross(dx,dy));
      gl_Position=projectionMatrix*mv;
    }`, {}, false)), 1);
		cloud.name = "fire-explosion-billowing-volume";
		const halo = additive(shader(`
    uniform float uTime;uniform vec3 uColor;varying vec2 vUv;varying float vHeat,vWide;
    void main(){
      float d=length((vUv-.5)*2.0);
      float fade=smoothstep(.0,.018,uTime)*smoothstep(.0,.7,vHeat);
      float alpha=exp(-d*d*mix(5.5,4.8,vWide))*(1.0-smoothstep(.72,1.0,d))*fade*mix(.22,.36,vWide);
      if(alpha<.001)discard;
      gl_FragColor=vec4(min(uColor*2.8,vec3(1.0)),alpha);${output}
    }`, `
    uniform float uTime;attribute vec4 aLobe,aSeed;varying vec2 vUv;varying float vHeat,vWide;
    void main(){
      vUv=uv;float t=uTime,launch=1.0-exp(-t*56.0);vWide=step(17.5,aSeed.x);
      vec3 center=aLobe.xyz*vec3(1.0-exp(-t*32.0),launch,1.0-exp(-t*32.0));
      center.xz*=1.0+min(t,.9)*.12;center.y+=max(0.0,t-.3)*.65;
      center*=uSize;center.y-=1.35;
      vec4 mv=modelViewMatrix*vec4(center,1.0);
      float radius=aLobe.w*(1.0+min(t,.9)*.19)*launch;
      mv.z+=radius*.62*uSize*length(modelMatrix[1].xyz);
      mv.xy+=(uv-.5)*radius*3.6*uSize*length(modelMatrix[1].xyz);
      vHeat=1.0-t*1.8+(aLobe.y-1.2)*.18;
      gl_Position=projectionMatrix*mv;
    }`, {}, true));
		const haloGeometry = patch(19, 1, 1), haloCenters = [];
		for (const params of [...lobeSpecs, [
			0,
			1.15,
			0,
			1.9
		]]) for (let i = 0; i < 4; i++) haloCenters.push(...params);
		haloGeometry.setAttribute("aLobe", new THREE.Float32BufferAttribute(haloCenters, 4));
		const glow = mesh(haloGeometry, halo, 3);
		glow.name = "fire-explosion-local-glow";
		const groundMaterial = shader(`
    uniform float uTime;uniform vec3 uColor;varying vec2 vUv;varying vec4 vSeed;
    ${field}${noise}
    void main(){
      float kind=vSeed.x,t=uTime,alpha;vec3 color;
      if(kind<.5){
        vec2 p=(vUv-.5)*2.0;float r=length(p);
        float dist=r+(noise2(p*3.5)-.5)*.24;
        vec2 cells=p*3.0,cell=floor(cells),f=fract(cells);
        float first=10.0,second=10.0;
        for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
          vec2 at=vec2(float(x),float(y)),id=cell+at;
          vec2 jitter=vec2(hash3(vec3(id,1.0)),hash3(vec3(id,2.0)))*.7+.15;
          float d=length(at+jitter-f);
          if(d<first){second=first;first=d;}else if(d<second)second=d;
        }
        float lava=(1.0-smoothstep(.025,.11,second-first))*(1.0-smoothstep(.3,1.0,dist));
        float heat=1.0-smoothstep(.65,2.8,t);
        color=mix(vec3(.012,.010,.009),hotColor(uColor,.6),lava*heat);
        alpha=(1.0-smoothstep(.7,1.0,dist))*(1.0-smoothstep(2.25,2.8,t))*.85;
      }else if(kind<2.5){
        float edge=sin(vUv.y*3.141593);
        float rough=noise2(vec2(vUv.x*24.0-kind*9.0,vUv.y*6.0-t*.4));
        float fade=1.0-smoothstep(.45,1.05,t);
        alpha=smoothstep(.0,.22,edge)*(.45+rough*.40)*fade*smoothstep(.0,.035,t);
        if(rough+.15<smoothstep(.30,1.4,t)*.6)discard;
        color=mix(vec3(.23,.24,.26),hotColor(uColor,.65),1.0-smoothstep(.30,.68,t));
      }else{
        float rip=noise2(vec2(vUv.x*18.0-kind*7.0,vUv.y*2.0-t*1.8));
        if(rip<.20)discard;
        alpha=sin(vUv.y*3.141593)*.85*smoothstep(.0,.035,t)*(1.0-smoothstep(.22,.56,t));
        color=hotColor(uColor,.85);
      }
      if(alpha<.005)discard;gl_FragColor=vec4(color,alpha);${output}
    }`, `
    uniform float uTime;attribute vec4 aSeed;varying vec2 vUv;varying vec4 vSeed;
    void main(){
      vUv=uv;vSeed=aSeed;vec3 p;
      if(aSeed.x<.5)p=vec3((uv.x-.5)*3.35,.022,(uv.y-.5)*3.35);
      else if(aSeed.x<2.5){
        float t=uTime,angle=uv.x*6.283185;
        float wave=sin(angle*9.0+t*2.0+aSeed.x)*.14+sin(angle*17.0-.7+aSeed.x)*.08+sin(angle*5.0)*.10;
        float radius=(1.0-exp(-t*13.0))*(1.70+aSeed.x*.46)+min(t,1.5)*.62;
        radius+=(uv.y-.5)*(.32+aSeed.x*.15)+wave;
        p=vec3(cos(angle)*radius,.04+sin(uv.y*3.141593)*.025,sin(angle)*radius);
      }else{
        float t=uTime,angle=uv.x*6.283185+t*2.6;
        float r=(1.0-exp(-t*48.0))*(2.12-(aSeed.x-3.0)*.42)+t*.28;
        r+=sin(angle*7.0+aSeed.x)*.045+sin(angle*13.0)*.035;
        p=vec3(cos(angle)*r,.55+(aSeed.x-3.0)*.88+sin(angle*3.0+t*3.0)*.08+(uv.y-.5)*.12,sin(angle)*r);
      }
      p*=uSize;p.y-=1.35;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
    }`, {}, false);
		groundMaterial.forceSinglePass = true;
		const ground = mesh(patch(5, 128, 4, true), groundMaterial, 2);
		ground.name = "fire-explosion-pressure-and-scorch";
		const trailMaterial = shader(`
    uniform float uTime;uniform vec3 uColor;varying vec2 vUv;varying vec4 vSeed;
    ${field}
    void main(){
      float alpha=smoothstep(.0,.025,uTime)*(1.0-smoothstep(.55,1.70,uTime));
      float head=smoothstep(.94,.98,vUv.x),heat=max(head,1.0-smoothstep(.08,.27,uTime));
      alpha*=mix(.28,.95,heat)*smoothstep(.0,.20,vUv.x);
      if(alpha<.005)discard;
      gl_FragColor=vec4(mix(vec3(.19,.19,.20),hotColor(uColor,.70),heat),alpha);${output}
    }`, `
    uniform float uTime;attribute vec4 aSeed;varying vec2 vUv;varying vec4 vSeed;
    
    vec3 path(float age,vec4 seed){
      float angle=seed.x*2.399963+seed.y*.8;
      float travel=(1.0-exp(-age*8.0))*(2.5+seed.z*.8);
      float lift=(1.0-exp(-age*10.0))*(1.4+seed.w*2.6)-age*age*2.8;
      vec3 p=vec3(cos(angle)*travel,max(.055,lift+.35),sin(angle)*travel);
      float curl=sin(age*15.0+seed.y*13.0)*age*.12;
      p+=vec3(-sin(angle)*curl,cos(age*11.0+seed.z*9.0)*age*.06,cos(angle)*curl);
      return p;
    }
  
    void main(){
      vUv=uv;vSeed=aSeed;
      float t=max(0.0,uTime-aSeed.y*.025),tail=max(0.0,t-.5),age=mix(tail,t,uv.x);
      vec3 p=path(age,aSeed),direction=normalize(path(age+.002,aSeed)-p);
      vec3 side=normalize(cross(direction,vec3(0.0,1.0,.01))),up=cross(side,direction);
      float width=mix(.020,.055,smoothstep(.95,1.0,uv.x))*(.5+sin(uv.x*3.141593)*.5);
      p+=(side*cos(uv.y*6.283185)+up*sin(uv.y*6.283185))*width;
      p*=uSize;p.y-=1.35;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
    }`, {}, false);
		trailMaterial.forceSinglePass = true;
		const trails = mesh(patch(11, 32, 4), trailMaterial, 2);
		trails.name = "fire-explosion-ballistic-trails";
		const sparks = additive(shader(`
    uniform vec3 uColor;varying vec2 vUv;varying float vFade,vSeed;
    ${field}
    void main(){
      vec2 p=(vUv-.5)*2.0;float d=abs(p.x)+abs(p.y);
      float core=1.0-smoothstep(.08,.48,d),halo=exp(-d*d*4.0)*(1.0-smoothstep(.7,1.0,d));
      float alpha=(core+halo*.45)*vFade;
      if(alpha<.005)discard;
      gl_FragColor=vec4(mix(hotColor(uColor,.65),vec3(1.0,.98,.87),core),alpha);${output}
    }`, `
    attribute vec4 seed;uniform float uTime;varying vec2 vUv;varying float vFade,vSeed;
    void main(){
      vUv=uv;vSeed=seed.w;float t=max(0.0,uTime-seed.y*.08);
      float angle=seed.x*6.283185,travel=(1.0-exp(-t*12.0))*(1.2+seed.z*2.3);
      vec3 p=vec3(cos(angle)*travel,max(.04,(1.0-exp(-t*8.0))*(.25+seed.w*1.7)-t*t*1.4),sin(angle)*travel);
      vec3 velocity=vec3(cos(angle)*exp(-t*5.0),.4+seed.w-t*2.0,sin(angle)*exp(-t*5.0));
      vec2 axis=(modelViewMatrix*vec4(velocity,0.0)).xy;
      float len=length(axis);axis=len>.0001?axis/len:vec2(1,0);
      vec2 side=vec2(-axis.y,axis.x);
      p*=uSize;p.y-=1.35;vec4 mv=modelViewMatrix*vec4(p,1.0);
      float streakLength=(.18+seed.z*.38)*(1.0-smoothstep(.12,.55,t))+.09;
      float width=.08+seed.w*.07;
      mv.xy+=(axis*position.x*streakLength+side*position.y*width)*uSize*length(modelMatrix[1].xyz);
      vFade=smoothstep(.0,.015,t)*(1.0-smoothstep(.40,1.4+seed.w*.6,t));
      gl_Position=projectionMatrix*mv;
    }`, {}, true));
		const embers = instanced(new THREE.PlaneGeometry(1, 1), cap, 1, sparks, 3);
		embers.name = "fire-explosion-embers";
		animated.push(() => {
			const t = uniforms.uTime.value;
			cloud.visible = t > 0 && t < 1.95;
			glow.visible = t > 0 && t < .68;
			ground.visible = t > 0 && t < 2.8;
			trails.visible = t > 0 && t < 1.7;
			embers.visible = t > 0 && t < 2.1;
			ground.geometry.setDrawRange(0, 6 + (t < .56 ? 4 : t < 1.05 ? 2 : 0) * 128 * 4 * 6);
		});
		return true;
	}

return buildInkExplosionEffect;
}
