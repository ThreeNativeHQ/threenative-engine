// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (sacred-relic-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	function createSacredRelicEffect(T, spec, options = {}) {
		const group = new T.Group(), root = new T.Group(), body = new T.Group();
		group.name = spec.id;
		root.name = "relic-vfx-root";
		body.name = "sacred-relic-body";
		group.add(root);
		root.add(body);
		const geometries = /* @__PURE__ */ new Set(), materials = /* @__PURE__ */ new Set();
		let time = 0, stopTime = -1, disposed = false, settings;
		const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
		const smooth = (a, b, x) => {
			const t = clamp((x - a) / (b - a), 0, 1);
			return t * t * (3 - 2 * t);
		};
		const u = {
			uTime: { value: 0 },
			uEmitTime: { value: 0 },
			uImpactAge: { value: -1 },
			uPulseAge: { value: -1 },
			uRadius: { value: 0 },
			uMaxRadius: { value: 9 },
			uCancel: { value: 1 },
			uBodyFade: { value: 0 },
			uSize: { value: 1 },
			uDetail: { value: 1 },
			uLightGain: { value: 5 },
			uSmokeThickness: { value: 5 },
			uColor: { value: new T.Color() }
		};
		const uniforms = "uniform float uTime,uEmitTime,uImpactAge,uPulseAge,uRadius,uMaxRadius,uCancel,uBodyFade,uSize,uDetail,uLightGain,uSmokeThickness;uniform vec3 uColor;";
		const output = "\n#include <colorspace_fragment>\n";
		const magicOutput = "gl_FragColor.rgb*=gl_FragColor.a*uLightGain;gl_FragColor.a=0.;" + output;
		const smokeOutput = "gl_FragColor.rgb*=uLightGain;" + output + "gl_FragColor.rgb*=gl_FragColor.a;gl_FragColor.a=0.;";
		const waterGLSL = `float relicWater(vec2 p,float t){float r=length(p);vec2 q=p*3.7; q+=vec2(sin(q.y*.8-t*2.4),sin(q.x*.7+t*1.8))*.5;float w=sin(q.x+sin(q.y*.7-t*2.))+sin(q.y+sin(q.x*.8+t*1.4));float veins=1.-smoothstep(.06,.30+fwidth(w),abs(w));float ripple=.5+.5*sin(r*18.-t*14.+sin(q.x+q.y)*1.7);return clamp(veins*.78+pow(ripple,5.)*.35,0.,1.);}`;
		const planeVertex = "varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }";
		function mesh(name, g, vertex, fragment, parent = root) {
			const m = new T.ShaderMaterial({
				uniforms: { ...u },
				vertexShader: uniforms + vertex,
				fragmentShader: uniforms + fragment,
				transparent: true,
				depthWrite: false,
				side: T.DoubleSide,
				forceSinglePass: true,
				toneMapped: false
			});
			if ([
				"relic-sigil",
				"relic-impact",
				"relic-healing-wave",
				"relic-healing-echo",
				"relic-magic-smoke-ring"
			].includes(name)) {
				m.blending = T.CustomBlending;
				m.blendSrc = T.OneFactor;
				m.blendDst = T.OneFactor;
				m.blendSrcAlpha = T.ZeroFactor;
				m.blendDstAlpha = T.OneFactor;
			}
			geometries.add(g);
			materials.add(m);
			const o = new T.Mesh(g, m);
			o.name = name;
			o.frustumCulled = false;
			parent.add(o);
			return o;
		}
		function floor(name, width, fragment, y = .02) {
			const o = mesh(name, new T.PlaneGeometry(width, width), planeVertex, fragment);
			o.rotation.x = -Math.PI / 2;
			o.position.y = y;
			return o;
		}
		const burialDepth = { value: 0 };
		const relic = (tint) => new T.ShaderMaterial({
			uniforms: { uRelicBurialDepth: burialDepth },
			color: tint,
			vertexShader: `attribute vec3 color; varying vec3 vColor; varying float vRelicHeight;
      void main() { vColor = color; vRelicHeight = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
			fragmentShader: `uniform vec3 materialColor; uniform float uRelicBurialDepth; varying vec3 vColor; varying float vRelicHeight;
      void main() {
        if (vRelicHeight < uRelicBurialDepth) discard;
        gl_FragColor = vec4(materialColor * vColor, 1.0);
        #include <colorspace_fragment>
      }`,
			transparent: true
		});
		const gold = relic(14857306), white = relic(16775142);
		materials.add(gold);
		materials.add(white);
		const vertices = [
			new T.Vector3(0, 0, 0),
			new T.Vector3(0, 3, 1.1316),
			new T.Vector3(-.98, 3, -.5658),
			new T.Vector3(.98, 3, -.5658)
		];
		const center = new T.Vector3(0, 2.25, 0), light = new T.Vector3(-.6, 1, 1).normalize();
		const shellPositions = [], panelPositions = [], shellColors = [], panelColors = [];
		for (const indices of [
			[
				0,
				1,
				2
			],
			[
				0,
				2,
				3
			],
			[
				0,
				3,
				1
			],
			[
				1,
				3,
				2
			]
		]) {
			let [a, b, c] = indices.map((i) => vertices[i]);
			const normal = new T.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
			if (normal.dot(a.clone().add(b).add(c).multiplyScalar(1 / 3).sub(center)) < 0) {
				[b, c] = [c, b];
				normal.negate();
			}
			const ab = a.distanceTo(b), bc = b.distanceTo(c), ca = c.distanceTo(a), perimeter = ab + bc + ca;
			const incenter = a.clone().multiplyScalar(bc).addScaledVector(b, ca).addScaledVector(c, ab).multiplyScalar(1 / perimeter);
			const insetScale = 1 - .055 / (new T.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).length() / perimeter), shade = .65 + .35 * Math.max(0, normal.dot(light));
			for (const v of [
				a,
				b,
				c
			]) {
				shellPositions.push(...v.toArray());
				shellColors.push(shade, shade, shade);
				const inset = v.clone().sub(incenter).multiplyScalar(insetScale).add(incenter).addScaledVector(normal, .002);
				panelPositions.push(...inset.toArray());
				panelColors.push(shade, shade, shade);
			}
		}
		for (const [name, positions, colors, material] of [[
			"relic-triangle-border",
			shellPositions,
			shellColors,
			gold
		], [
			"relic-triangle-face",
			panelPositions,
			panelColors,
			white
		]]) {
			const geometry = new T.BufferGeometry();
			geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
			geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
			geometry.computeVertexNormals();
			geometries.add(geometry);
			const solid = new T.Mesh(geometry, material);
			solid.name = name;
			body.add(solid);
		}
		const trail = mesh("relic-descent-trail", new T.PlaneGeometry(1.25, 6), planeVertex, `varying vec2 vUv;void main(){float x=vUv.x*2.-1.;float streak=exp(-x*x*32.)+.24*exp(-pow((abs(x)-.36)*22.,2.));float a=streak*pow(1.-vUv.y,2.)*smoothstep(1.,1.08,uTime)*(1.-smoothstep(1.35,1.48,uTime))*uCancel;gl_FragColor=vec4(mix(uColor,vec3(1.),.55),a*.65);${output}}`, body);
		trail.position.set(0, 5.25, -.09);
		const sigil = floor("relic-sigil", 4.9, `
    varying vec2 vUv;
    const float PI=3.141592654,TAU=6.283185307;
    vec2 turn(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(c*p.x-s*p.y,s*p.x+c*p.y);}
    float segment(vec2 p,vec2 a,vec2 b){vec2 v=b-a;return length(p-a-v*clamp(dot(p-a,v)/max(dot(v,v),.000001),0.,1.));}
    float trace(vec2 p,vec2 a,vec2 b,float progress){return segment(p,a,mix(a,b,clamp(progress,0.,1.)));}
    float ink(float d,float w,float pixel){return 1.-smoothstep(w,w+pixel,d);}
    float stroke(float d,float w,float pixel){return ink(d,w,pixel)+.09*exp(-d*d/.00005);}
    vec2 polar(float a,float r){return vec2(cos(a),sin(a))*r;}
    float glyph(vec2 q,float id){
      float k=mod(id,8.);
      float d=segment(q,vec2(-.15,-.72),vec2(-.15,.72));
      if(k<1.){d=min(d,segment(q,vec2(-.15,.65),vec2(.60,.26)));d=min(d,segment(q,vec2(.60,.26),vec2(-.15,-.05)));d=min(d,segment(q,vec2(-.52,-.25),vec2(.4,-.25)));}
      else if(k<2.){d=min(d,segment(q,vec2(-.6,.35),vec2(.55,.35)));d=min(d,segment(q,vec2(.55,.35),vec2(.2,-.55)));d=min(d,segment(q,vec2(-.6,-.4),vec2(.2,-.55)));}
      else if(k<3.){d=min(d,segment(q,vec2(-.65,.5),vec2(.5,-.45)));d=min(d,segment(q,vec2(-.65,-.45),vec2(.5,.5)));}
      else if(k<4.){d=min(d,abs(length(q-vec2(.13,.25))-.43));d=min(d,segment(q,vec2(-.55,-.6),vec2(.50,-.6)));}
      else if(k<5.){d=min(d,segment(q,vec2(-.6,.6),vec2(.5,.6)));d=min(d,segment(q,vec2(.5,.6),vec2(.5,-.1)));d=min(d,segment(q,vec2(-.15,-.1),vec2(.5,-.1)));}
      else if(k<6.){d=min(d,segment(q,vec2(-.62,.15),vec2(.52,-.3)));d=min(d,segment(q,vec2(.52,-.3),vec2(.52,.65)));d=min(d,length(q-vec2(-.52,-.6))-.08);}
      else if(k<7.){d=min(d,segment(q,vec2(-.62,.25),vec2(.10,.7)));d=min(d,segment(q,vec2(.10,.7),vec2(.62,.25)));d=min(d,segment(q,vec2(-.55,-.35),vec2(.5,-.35)));}
      else{d=min(d,abs(length(q-vec2(0.,-.15))-.48));d=min(d,segment(q,vec2(-.5,.65),vec2(.5,.65)));}
      return max(0.,d);
    }
    float emblem(vec2 q,float id){
      float r=length(q),a=atan(q.y,q.x),d=10.;
      if(id<.5){ // sun: open center and twelve detached rays
        d=abs(r-.38);float t=mod(a+PI/12.,TAU/12.)-PI/12.;vec2 v=vec2(cos(t),sin(t))*r;
        d=min(d,segment(v,vec2(.53,0.),vec2(.87,0.)));
      }else if(id<1.5){ // eight-point light star
        float t=mod(a+PI/8.,TAU/8.)-PI/8.;vec2 v=polar(abs(t),r);
        d=segment(v,vec2(.96,0.),polar(PI/8.,.34));
        d=min(d,abs(r-.18));
      }else if(id<2.5){ // luminous drop, with an open inner highlight
        d=min(segment(q,vec2(0.,.95),vec2(-.46,-.08)),segment(q,vec2(0.,.95),vec2(.46,-.08)));
        if(q.y<-.08)d=min(d,abs(length(q-vec2(0.,-.08))-.46));
        d=min(d,segment(q,vec2(-.14,-.05),vec2(-.14,-.31)));
      }else{ // sprout: stem and two pointed leaves
        d=segment(q,vec2(0.,-.85),vec2(0.,.38));
        d=min(d,segment(q,vec2(0.,-.02),vec2(-.65,.18)));
        d=min(d,segment(q,vec2(-.65,.18),vec2(-.72,.68)));
        d=min(d,segment(q,vec2(-.72,.68),vec2(-.16,.5)));
        d=min(d,segment(q,vec2(-.16,.5),vec2(0.,-.02)));
        d=min(d,segment(q,vec2(0.,.22),vec2(.66,.38)));
        d=min(d,segment(q,vec2(.66,.38),vec2(.72,.86)));
        d=min(d,segment(q,vec2(.72,.86),vec2(.16,.7)));
        d=min(d,segment(q,vec2(.16,.7),vec2(0.,.22)));
      }
      return d;
    }
    void main(){
      vec2 p=vUv*2.-1.;float r=length(p),a=atan(p.y,p.x);
      float pixel=max(length(fwidth(p))*.65,.00035),time=uTime;
      float fine=(1.-smoothstep(.006,.025,pixel))*min(uDetail,1.);
      float extra=clamp(uDetail-1.,0.,1.);
      float form=smoothstep(0.,.3,time),sweep=smoothstep(-.025,.025,form*TAU-mod(a+PI*.5+TAU,TAU))*step(.0001,form);
      float frameD=min(abs(r-.94),abs(r-.905));
      float frame=stroke(frameD,.0022,pixel)*sweep;
      float tickAngle=mod(a+PI/72.,TAU/72.)-PI/72.;vec2 tick=polar(tickAngle,r);
      frame=max(frame,ink(segment(tick,vec2(.915,0.),vec2(.929,0.)),.0012,pixel)*fine*sweep*.60);
      // Coordinates rotate opposite the pattern: outer clockwise +4 deg/s,
      // inner counterclockwise -6, web clockwise +2, badges counterclockwise -3.
      vec2 op=turn(p,time*PI/45.);float oa=mod(atan(op.y,op.x)+TAU,TAU),slot=floor(oa/(TAU/48.)+.5);
      float localAngle=mod(oa+PI/48.,TAU/48.)-PI/48.;vec2 oq=vec2(sin(localAngle)*r,cos(localAngle)*r-.846);
      float outerD;
      if(mod(slot,4.)<.5){outerD=min(abs(length(oq)-.026),emblem(oq/.019,mod(floor(slot/4.),4.))*.019);}
      else{outerD=glyph(oq/vec2(.023,.035),slot+floor(slot/4.))*.023;}
      float outerReveal=smoothstep(.15+slot/48.*.42,.30+slot/48.*.45,time);
      float outer=stroke(outerD,.00125,pixel)*outerReveal*fine;
      outer=max(outer,ink(min(abs(r-.793),abs(r-.891)),.0014,pixel)*smoothstep(.15,.65,time)*.55);
      vec2 ip=turn(p,-time*PI/30.);float ia=mod(atan(ip.y,ip.x)+TAU,TAU),islot=floor(ia/(TAU/32.)+.5);
      float ilocal=mod(ia+PI/32.,TAU/32.)-PI/32.;vec2 iq=vec2(sin(ilocal)*r,cos(ilocal)*r-.508);
      float innerReveal=smoothstep(.20+islot/32.*.35,.35+islot/32.*.40,time);
      float inner=stroke(glyph(iq/vec2(.021,.028),islot*3.+2.)*.021,.0012,pixel)*fine*innerReveal;
      inner=max(inner,ink(min(abs(r-.464),abs(r-.552)),.0015,pixel)*smoothstep(.15,.70,time)*.65);
      vec2 bp=turn(p,-time*PI/60.);float ba=atan(bp.y,bp.x),bid=mod(floor((ba+PI*.25)/(PI*.5))+4.,4.);
      vec2 bq=turn(bp,-bid*PI*.5)-vec2(.637,0.);float br=length(bq);
      float badgeReveal=smoothstep(.55+bid*.055,.82+bid*.06,time);
      float badgeD=min(abs(br-.106),abs(br-.088));
      float badge=stroke(badgeD,.0022,pixel);
      badge=max(badge,stroke(emblem(vec2(-bq.y,bq.x)/.071,bid)*.071,.0017,pixel));
      badge*=badgeReveal;
      float clearance=smoothstep(.108,.118,br); // only removes other sigil lines, never the ground
      vec2 gp=turn(p,time*PI/90.);float webD=10.;
      for(int i=0;i<12;i++){
        float fi=float(i),theta=fi*TAU/12.;vec2 v=polar(theta,.774);
        float grow=clamp((time-(.15+fi*.018))/.36,0.,1.);
        webD=min(webD,trace(gp,v,polar(theta+TAU/12.,.774),grow));
        webD=min(webD,trace(gp,v,polar(theta+TAU*4./12.,.774),grow));
        webD=min(webD,trace(gp,v,polar(theta+TAU*5./12.,.774),grow));
      }
      float web=stroke(webD,.00095,pixel)*smoothstep(.15,.22,time)*smoothstep(.39,.41,r)*fine*(1.-smoothstep(.451,.464,r)*(1.-smoothstep(.552,.565,r)));
      // Central diamonds and concentric sun remain anchored to the contact point.
      float coreD=min(abs(r-.397),min(abs(r-.34),abs(r-.178)));
      float diamond=abs(abs(p.x)+abs(p.y)-.31)*.7071;
      vec2 cp=turn(p,PI*.25);diamond=min(diamond,abs(abs(cp.x)+abs(cp.y)-.31)*.7071);
      coreD=min(coreD,diamond);
      coreD=min(coreD,emblem(p/.115,0.)*.115);
      float core=stroke(coreD,.0018,pixel)*sweep;
      float pulse=1.+.25*smoothstep(0.,.08,uPulseAge)*(1.-smoothstep(.08,.35,uPulseAge));
      float fade=(1.-smoothstep(11.35,12.2,time))*uCancel;
      float sustain=mix(1.,.44,smoothstep(1.4,2.9,time));
      float major=max(frame*.34,max(core*.32*pulse,badge*.40*pulse));
      float minor=max(outer*.30,inner*.27)*pulse;
      float alpha=max(major,max(minor,web*(.115+extra*.04))*clearance)*fade*sustain;
      vec3 color=mix(uColor,vec3(1.,.985,.92),clamp(max(core,badge)*.55,0.,.55));
      gl_FragColor=vec4(color,alpha);${magicOutput}
    }`);
		const impact = floor("relic-impact", 10, `${waterGLSL}varying vec2 vUv;void main(){float age=max(0.,uImpactAge);vec2 p=(vUv*2.-1.)*5.;float r=length(p),a=atan(p.y,p.x);float front=.1+4.4*(1.-pow(1.-clamp(age/.65,0.,1.),3.));float ring=exp(-pow((r-front)/.11,2.))*(1.-smoothstep(.3,.65,age));float water=relicWater(p,age);ring*=mix(1.,.12+.88*water,clamp(uDetail,0.,1.));float wake=exp(-pow((r-front+.22)/.24,2.))*(1.-smoothstep(.25,.65,age))*water*.24;for(int j=1;j<5;j++){float k=float(j);float behind=front*(1.-k*.11);float pressure=exp(-pow((r-behind)/(.055+k*.016),2.));wake+=pressure*(.23-k*.027)*(.22+.78*relicWater(p,age-k*.018))*(1.-smoothstep(.22,.65,age))*smoothstep(.015,.07,age);}float peak=smoothstep(0.,.045,age)*(1.-smoothstep(.08,.2,age));float flash=exp(-r*r*3.5)*peak;float rays=pow(max(0.,cos(a*9.+.7)),18.)*exp(-r*1.7)*peak;float valid=step(0.,uImpactAge);gl_FragColor=vec4(mix(uColor,vec3(1.),clamp(flash+rays,0.,1.)),(ring*.8+wake+flash+rays)*valid*uCancel);${magicOutput}}`, .045);
		const wave = mesh("relic-healing-wave", new T.PlaneGeometry(1, 1, 160, 16), `varying vec2 vUv;varying float vClip;void main(){vUv=uv;float age=max(0.,uPulseAge),p=clamp(age/1.6,0.,1.),a=uv.x*6.283185;float width=mix(1.2,.6,p);float r=uRadius-(1.-uv.y)*width;vClip=smoothstep(0.,.15,r);float ripple=(sin(a*11.-age*6.)+sin(a*19.+age*4.))*.018;float crest=pow(max(0.,sin(uv.y*3.141593)),1.7)*.36*(1.-p*.6);vec3 q=vec3(cos(a)*(max(0.,r)+ripple),.055+crest,sin(a)*(max(0.,r)+ripple));gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.);}`, `${waterGLSL}varying vec2 vUv;varying float vClip;void main(){float t=max(0.,uPulseAge),p=t/1.6,x=vUv.x*6.283185,y=vUv.y;float fade=smoothstep(0.,.075,t)*(1.-smoothstep(1.05,1.6,t))*step(0.,uPulseAge);float edge=exp(-pow((y-.76)/.11,2.));float body=pow(max(0.,sin(y*3.141593)),.8);float feather=smoothstep(0.,.32,y)*(1.-smoothstep(.64,1.,y));float flow=pow(.5+.5*sin(y*32.-t*10.+sin(x*13.-t*3.)*.55),6.)*.13*uDetail;float breakup=.88+.12*sin(x*23.-t*5.);vec2 wp=vec2(cos(x),sin(x))*(uRadius-(1.-y)*mix(1.2,.6,p));float water=relicWater(wp,t);float liquid=mix(1.,.10+.90*water,clamp(uDetail,0.,1.));float alpha=(body*(.29+flow)*liquid+edge*.62*(.28+.72*water))*pow(feather,1.6)*fade*vClip*breakup*uCancel;vec3 color=mix(uColor,vec3(1.,.99,.91),edge*.9);gl_FragColor=vec4(color,alpha);${magicOutput}}`);
		const echo = mesh("relic-healing-echo", new T.PlaneGeometry(1, 1, 128, 4), `varying vec2 vUv;void main(){vUv=uv;float a=uv.x*6.283185;float r=max(0.,uRadius*.81-(1.-uv.y)*.38);gl_Position=projectionMatrix*modelViewMatrix*vec4(cos(a)*r,.035,sin(a)*r,1.);}`, `${waterGLSL}varying vec2 vUv;void main(){float theta=vUv.x*6.283185;float water=relicWater(vec2(cos(theta),sin(theta))*(uRadius*.81-(1.-vUv.y)*.38),uPulseAge);float a=pow(max(0.,sin(vUv.y*3.14159)),3.)*smoothstep(0.,.24,vUv.y)*(1.-smoothstep(.72,1.,vUv.y))*smoothstep(.1,.3,uPulseAge)*(1.-smoothstep(.8,1.55,uPulseAge))*.23;gl_FragColor=vec4(uColor,a*uCancel*mix(1.,.18+.82*water,clamp(uDetail,0.,1.)));${magicOutput}}`);
		let seed = spec.seed >>> 0;
		const random = () => {
			seed = 1664525 * seed + 1013904223 >>> 0;
			return seed / 4294967296;
		};
		function instances(count, streamCount = count) {
			const base = new T.PlaneGeometry(1, 1), g = new T.InstancedBufferGeometry();
			g.setIndex(base.index.clone());
			for (const k of Object.keys(base.attributes)) g.setAttribute(k, base.attributes[k].clone());
			base.dispose();
			const seeds = new Float32Array(count * 4);
			let followingSeed = seed;
			for (let i = 0; i < seeds.length; i++) {
				seeds[i] = random();
				if (i === streamCount * 4 - 1) followingSeed = seed;
			}
			seed = followingSeed;
			g.setAttribute("aSeed", new T.InstancedBufferAttribute(seeds, 4));
			return g;
		}
		const crackPositions = [], crackUvs = [];
		function fissure(x1, z1, x2, z2, w, progress) {
			const dx = x2 - x1, dz = z2 - z1, length = Math.hypot(dx, dz), nx = -dz / length * w, nz = dx / length * w;
			const v = [
				[
					x1 + nx,
					.025,
					z1 + nz
				],
				[
					x1 - nx,
					.025,
					z1 - nz
				],
				[
					x2 - nx * .55,
					.025,
					z2 - nz * .55
				],
				[
					x2 + nx * .55,
					.025,
					z2 + nz * .55
				]
			];
			for (const i of [
				0,
				1,
				2,
				0,
				2,
				3
			]) {
				crackPositions.push(...v[i]);
				crackUvs.push(i === 0 || i === 3 ? 0 : 1, progress + (i >= 2 ? .15 : 0));
			}
		}
		for (let i = 0; i < 13; i++) {
			let angle = i * Math.PI * 2 / 13 + random() * .12, radius = .1, x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
			for (let j = 0; j < 6; j++) {
				const nextR = radius + .2 + random() * .3, a = angle + (random() - .5) * .3, nx = Math.cos(a) * nextR, nz = Math.sin(a) * nextR;
				fissure(x, z, nx, nz, .035 * (1 - j / 8), j / 7);
				if (j === 2 || j === 4) {
					const ba = a + (random() > .5 ? .6 : -.6), br = nextR + .35;
					fissure(nx, nz, Math.cos(ba) * br, Math.sin(ba) * br, .018, j / 7 + .08);
				}
				x = nx;
				z = nz;
				radius = nextR;
			}
		}
		const cg = new T.BufferGeometry();
		cg.setAttribute("position", new T.Float32BufferAttribute(crackPositions, 3));
		cg.setAttribute("uv", new T.Float32BufferAttribute(crackUvs, 2));
		const cracks = mesh("relic-ground-cracks", cg, planeVertex, `varying vec2 vUv;void main(){float t=uImpactAge,edge=abs(vUv.x-.5)*2.;float reveal=smoothstep(vUv.y*.17,vUv.y*.17+.035,t);float fade=1.-smoothstep(.65,1.5,t);float center=1.-smoothstep(.55,1.,edge);vec3 col=mix(vec3(.32,.25,.17),vec3(.035,.025,.018),center);gl_FragColor=vec4(col,reveal*fade*uCancel*.86);${output}}`);
		const debris = mesh("relic-impact-debris", instances(240, 48), `attribute vec4 aSeed;varying vec2 vUv;varying float vFade,vShade;void main(){vUv=uv*2.-1.;float age=max(0.,uImpactAge),delay=aSeed.w*.045,t=max(0.,age-delay),a=aSeed.x*6.283185;float lifetime=.65+aSeed.y*.75;float speed=2.+aSeed.z*3.3,vy=2.3+aSeed.y*2.3;vec3 p=vec3(cos(a)*(.15+speed*t),.06+vy*t-4.9*t*t,sin(a)*(.15+speed*t));vFade=step(delay,age)*step(0.,uImpactAge)*(1.-smoothstep(lifetime*.65,lifetime,t))*smoothstep(-.12,.04,p.y);p.y=max(.025,p.y);vShade=.4+aSeed.z*.5;vec4 mv=modelViewMatrix*vec4(p,1.);float rot=aSeed.z*6.283+t*(3.+aSeed.y*5.);vec2 q=mat2(cos(rot),-sin(rot),sin(rot),cos(rot))*position.xy;mv.xy+=q*vec2(.11+aSeed.w*.18,.07+aSeed.z*.14)*uSize;gl_Position=projectionMatrix*mv;}`, `varying vec2 vUv;varying float vFade,vShade;void main(){float d=max(abs(vUv.x)*.80+abs(vUv.y)*.39,max(abs(vUv.y)*.86,abs(vUv.x+vUv.y*.38)*.77));float mask=1.-smoothstep(.65,.70,d);float top=step(vUv.x*.38-.12,vUv.y);float side=step(-.12,vUv.x+vUv.y*.25);float grain=.94+.06*sin(vUv.x*37.+vUv.y*51.);vec3 c=mix(vec3(.08,.065,.05),vec3(.48,.41,.31),.18+top*.44+side*.12+vShade*.13)*grain;gl_FragColor=vec4(c,mask*vFade*uCancel);${output}}`);
		const dust = mesh("relic-impact-dust", instances(32), `attribute vec4 aSeed;varying vec2 vUv;varying float vAge,vSeed,vFade;void main(){vUv=uv*2.-1.;float age=max(0.,uImpactAge),delay=.035+aSeed.z*.09,t=max(0.,age-delay),a=aSeed.x*6.283185;float radius=.35+(1.-exp(-t*3.2))*(2.4+aSeed.y*1.2);vec3 p=vec3(cos(a)*radius,.15+sin(min(t/1.5,1.)*3.14159)*(.25+aSeed.w*.32),sin(a)*radius);vAge=t;vSeed=aSeed.y*31.;vFade=smoothstep(delay,delay+.08,age)*(1.-smoothstep(.5,1.5,age))*step(0.,uImpactAge);float grow=.3+(1.-exp(-t*5.))*(.85+aSeed.w*.55);vec4 mv=modelViewMatrix*vec4(p,1.);mv.xy+=position.xy*vec2(grow,grow*.6)*uSize;gl_Position=projectionMatrix*mv;}`, `varying vec2 vUv;varying float vAge,vSeed,vFade;float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);}void main(){vec2 p=vUv;float turn=vAge*.7;vec2 q=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*p;float n=noise(q*3.+vec2(vSeed,-vAge*.9))*.65+noise(q*7.+vSeed+vAge*.5)*.35;float shape=1.-smoothstep(.32,.98,length(p)+(.5-n)*.35);float erosion=smoothstep(.15+vAge*.15,.6,n);float alpha=shape*erosion*vFade*uCancel*.43;vec3 col=mix(vec3(.17,.15,.12),vec3(.46,.40,.32),n*.65+(p.y+.5)*.15);gl_FragColor=vec4(col,alpha);${output}}`);
		const smoke = mesh("relic-magic-smoke-ring", instances(48), `attribute vec4 aSeed;varying vec2 vUv,vRingPos;varying float vSeed,vRoll;void main(){vUv=uv*2.-1.;float t=max(0.,uPulseAge),p=clamp(t/1.6,0.,1.);float a=aSeed.x*6.283185;float r=uRadius*.85;float radialRoll=sin(t*7.+aSeed.z*6.283)*.16*sin(p*3.14159);vec3 center=vec3(cos(a)*(r+radialRoll),sin(a*5.+t*5.)*.13+sin(t*6.+aSeed.y*6.283)*.12,sin(a)*(r+radialRoll));float width=min(r*.58,1.8+aSeed.z*.65)*(1.-p*.25);float height=(.45+aSeed.w*.55)*smoothstep(0.,.16,t)*(1.-p*.28);vec3 right=normalize(vec3(modelViewMatrix[0][0],modelViewMatrix[1][0],modelViewMatrix[2][0]));vec3 up=normalize(vec3(modelViewMatrix[0][1],modelViewMatrix[1][1],modelViewMatrix[2][1]));height*=sqrt(pow(uSmokeThickness*up.y,2.)+max(0.,1.-up.y*up.y));vec3 q=center+right*position.x*width+up*position.y*height;vRingPos=q.xz;vSeed=aSeed.y*27.;vRoll=aSeed.z*6.283+t*(1.2+aSeed.w);gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.);}`, `varying vec2 vUv,vRingPos;varying float vSeed,vRoll;float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);}void main(){float t=max(0.,uPulseAge);vec2 p=vUv;float angle=vRoll+length(p)*1.2;vec2 q=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*p;float n=noise(q*2.7+vec2(vSeed,-t*1.4))*.6+noise(q*6.3+vec2(-t*.8,vSeed))*.28+noise(q*11.+vSeed)*.12;float envelope=pow(1.-smoothstep(.12,1.08,length(p)+(.5-n)*.22),1.5);float cloud=smoothstep(.22,.66,n);float curl=exp(-pow((n-.52)/.07,2.))*(.55+.45*uDetail);float radius=length(vRingPos),inner=max(.72,uRadius*.85-.88);float hole=smoothstep(inner,inner+.32,radius)*(1.-smoothstep(uMaxRadius-.3,uMaxRadius,radius));float fade=smoothstep(.04,.18,t)*(1.-smoothstep(.95,1.6,t))*step(0.,uPulseAge);float alpha=envelope*(cloud*.10+curl*.065)*hole*fade*uCancel;vec3 color=mix(uColor,vec3(1.,.98,.9),clamp(curl*.45+cloud*.25,0.,.65));gl_FragColor=vec4(color,alpha);${smokeOutput}}`);
		smoke.position.y = 1.5;
		smoke.geometry.instanceCount = 48;
		const smokeSeeds = smoke.geometry.getAttribute("aSeed");
		for (let i = 0; i < 48; i++) smokeSeeds.setX(i, (i + .5 + (smokeSeeds.getX(i) - .5) * .4) / 48);
		const motes = mesh("relic-motes", instances(96), `attribute vec4 aSeed;varying vec2 vUv;varying float vFade;void main(){vUv=uv*2.-1.;float a=aSeed.x*6.283185;vec3 p;float fade=0.;if(uEmitTime<1.35){float t=clamp(uTime/1.35,0.,1.);float r=(1.-t)*(.6+aSeed.y*1.6);p=vec3(cos(a)*r,.08+aSeed.z*.45*(1.-t),sin(a)*r);fade=sin(t*3.14159)*.55;}else{float birth=floor(uEmitTime*.6+aSeed.y)/.6-aSeed.y/.6;float age=max(0.,uTime-birth),life=1.35;float r=.2+aSeed.z*1.6;p=vec3(cos(a)*r,.15+age*(.45+aSeed.w),sin(a)*r);fade=sin(clamp(age/life,0.,1.)*3.14159)*.36;if(uPulseAge>=0.){float pt=uPulseAge,pr=uRadius*(.8+aSeed.z*.15);p=vec3(cos(a)*pr,.08+pt*(.3+aSeed.w*.6),sin(a)*pr);fade=smoothstep(0.,.12,pt)*(1.-smoothstep(.5,1.5,pt))*.65;}}vFade=fade*(1.-smoothstep(11.5,12.7,uTime));vec4 mv=modelViewMatrix*vec4(p,1.);mv.xy+=position.xy*vec2(.028+aSeed.w*.032,.06+aSeed.z*.06)*uSize;gl_Position=projectionMatrix*mv;}`, `varying vec2 vUv;varying float vFade;void main(){float d=abs(vUv.x)+abs(vUv.y);float a=(1.-smoothstep(.15,1.,d))*vFade*uCancel;gl_FragColor=vec4(mix(uColor,vec3(1.),.6),a);${output}}`);
		let mounted = null;
		const worldToRoot = { value: new T.Matrix4() };
		function releaseMounted(entry) {
			if (!entry) return;
			entry.wrapper.removeFromParent();
			for (const record of entry.materials) record.material.dispose();
			for (const skeleton of entry.skeletons) skeleton.dispose();
			entry.model.traverse((o) => {
				if (o.isInstancedMesh) o.dispose();
			});
		}
		function setObject(source, configuration = {}) {
			if (disposed) throw new Error("Cannot replace a disposed effect.");
			if (source === null) {
				releaseMounted(mounted);
				mounted = null;
				sync();
				return null;
			}
			if (!source?.isObject3D) throw new TypeError("setObject expects a loaded Three.js Object3D, such as gltf.scene.");
			const height = configuration.height ?? 3, rotation = configuration.rotation ?? [
				0,
				0,
				0
			];
			if (!Number.isFinite(height) || height <= 0 || !Array.isArray(rotation) || rotation.length !== 3 || !rotation.every(Number.isFinite)) throw new TypeError("height must be positive; rotation must contain three radians.");
			let meshCount = 0;
			const originals = [];
			source.traverse((o) => {
				originals.push(o);
				if (o === group || o === body) throw new TypeError("Cannot mount the effect inside itself.");
				if (o.isSprite || o.isPoints || o.isLine || o.isBatchedMesh) throw new TypeError("Use a mesh/group model; sprites, points, lines and batched meshes are not supported.");
				if (o.isMesh) {
					meshCount++;
					for (const m of [o.material].flat()) if (!m || !(m.isMeshBasicMaterial || m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial || m.isMeshMatcapMaterial) || m.onBeforeCompile.toString().slice(m.onBeforeCompile.toString().indexOf("{") + 1, m.onBeforeCompile.toString().lastIndexOf("}")).trim() !== "") throw new TypeError("Use standard Three.js mesh materials without custom shader hooks.");
				}
			});
			if (!meshCount) throw new TypeError("Model must contain at least one mesh.");
			const candidate = {
				wrapper: new T.Group(),
				model: source.clone(true),
				materials: [],
				skeletons: /* @__PURE__ */ new Set()
			};
			try {
				const copies = [];
				candidate.model.traverse((o) => copies.push(o));
				const map = new Map(originals.map((o, i) => [o, copies[i]]));
				for (let i = 0; i < originals.length; i++) if (originals[i].isSkinnedMesh) {
					const original = originals[i], copy = copies[i];
					if (original.skeleton.bones.some((b) => !map.has(b))) throw new TypeError("Pass the full model including all skeleton bones.");
					copy.skeleton = original.skeleton.clone();
					candidate.skeletons.add(copy.skeleton);
					copy.skeleton.bones = original.skeleton.bones.map((b) => map.get(b));
					copy.bindMatrix.copy(original.bindMatrix);
					copy.bindMatrixInverse.copy(original.bindMatrixInverse);
				}
				const materialMap = /* @__PURE__ */ new Map();
				candidate.model.traverse((o) => {
					if (!o.isMesh) return;
					o.castShadow = false;
					const adapt = (original) => {
						if (materialMap.has(original)) return materialMap.get(original);
						const m = original.clone();
						materialMap.set(original, m);
						candidate.materials.push({
							material: m,
							opacity: original.opacity,
							depthWrite: original.depthWrite
						});
						m.transparent = true;
						m.onBeforeCompile = (shader) => {
							shader.uniforms.uRelicWorldToRoot = worldToRoot;
							shader.vertexShader = "varying float vRelicGroundY;uniform mat4 uRelicWorldToRoot;\n" + shader.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
              vec4 relicLocal=vec4(transformed,1.);
              #ifdef USE_INSTANCING
                relicLocal=instanceMatrix*relicLocal;
              #endif
              vRelicGroundY=(uRelicWorldToRoot*modelMatrix*relicLocal).y;`);
							shader.fragmentShader = "varying float vRelicGroundY;\n" + shader.fragmentShader.replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nif(vRelicGroundY<0.)discard;");
						};
						m.customProgramCacheKey = () => "sacred-relic-custom-model-ground-v1";
						return m;
					};
					o.material = Array.isArray(o.material) ? o.material.map(adapt) : adapt(o.material);
					o.onBeforeRender = () => {
						root.updateWorldMatrix(true, false);
						worldToRoot.value.copy(root.matrixWorld).invert();
					};
				});
				candidate.model.position.set(0, 0, 0);
				candidate.model.updateMatrix();
				candidate.wrapper.name = "sacred-relic-custom-model";
				candidate.wrapper.add(candidate.model);
				candidate.wrapper.rotation.set(...rotation);
				candidate.wrapper.updateMatrixWorld(true);
				const bounds = new T.Box3().setFromObject(candidate.wrapper, true), extent = bounds.getSize(new T.Vector3());
				if (bounds.isEmpty() || !Number.isFinite(extent.y) || extent.y < 1e-6) throw new TypeError("Model must have finite non-zero height.");
				const scale = height / extent.y;
				candidate.wrapper.scale.setScalar(scale);
				candidate.wrapper.position.set(-(bounds.min.x + bounds.max.x) * .5 * scale, -bounds.min.y * scale, -(bounds.min.z + bounds.max.z) * .5 * scale);
			} catch (error) {
				releaseMounted(candidate);
				throw error;
			}
			releaseMounted(mounted);
			mounted = candidate;
			body.add(candidate.wrapper);
			sync();
			return candidate.model;
		}
		function phase() {
			return disposed || time >= 13 - 1e-9 || stopTime >= 0 && time - stopTime >= .45 - 1e-9 ? "finished" : stopTime >= 0 || time >= 11.35 - 1e-9 ? "ending" : time < 1.35 - 1e-9 ? "starting" : "active";
		}
		function sync() {
			const emitting = stopTime < 0 ? time : Math.min(time, stopTime), cancel = stopTime < 0 ? 1 : 1 - smooth(0, .45, time - stopTime);
			const impactAge = emitting >= 1.35 - 1e-9 ? Math.max(0, time - 1.35) : null;
			let pulseIndex = -1, pulseAge = null;
			for (let i = 0; i < 5; i++) {
				const born = 3.35 + i * 2, age = time - born;
				if (emitting >= born - 1e-9 && age >= -1e-9 && age < 1.6 - 1e-9) {
					pulseIndex = i;
					pulseAge = Math.max(0, age);
				}
			}
			const radius = pulseAge === null ? 0 : .12 + (9 * settings.spread - .12) * (1 - Math.pow(1 - pulseAge / 1.6, 2));
			u.uTime.value = time;
			u.uEmitTime.value = emitting;
			u.uImpactAge.value = impactAge ?? -1;
			u.uPulseAge.value = pulseAge ?? -1;
			u.uRadius.value = radius;
			u.uMaxRadius.value = 9 * settings.spread;
			u.uCancel.value = cancel;
			root.scale.setScalar(settings.size);
			group.visible = phase() !== "finished";
			const fall = clamp((emitting - 1) / .35, 0, 1);
			const penetration = clamp((emitting - 1.35) / .08, 0, 1);
			body.position.y = 7.5 * (1 - fall * fall) - .6 * (1 - Math.pow(1 - penetration, 3));
			burialDepth.value = Math.max(0, -body.position.y);
			body.visible = emitting >= 1 - 1e-9 && time < 12.2 && cancel > 0;
			const fade = smooth(1, 1.04, emitting) * (1 - smooth(11.35, 12.2, time)) * cancel;
			u.uBodyFade.value = fade;
			gold.opacity = fade;
			white.opacity = fade;
			gold.depthWrite = fade > .98;
			white.depthWrite = fade > .98;
			for (const child of body.children) if (child.name === "relic-triangle-border" || child.name === "relic-triangle-face") child.visible = !mounted;
			if (mounted) for (const record of mounted.materials) {
				record.material.opacity = record.opacity * fade;
				record.material.depthWrite = record.depthWrite && fade > .98;
			}
			sigil.visible = time < 12.2;
			trail.visible = emitting >= 1 && time < 1.48 && stopTime < 0;
			impact.visible = impactAge !== null && impactAge < .65;
			wave.visible = echo.visible = smoke.visible = pulseIndex >= 0;
			cracks.visible = dust.visible = debris.visible = impactAge !== null && impactAge < 1.5;
			debris.geometry.instanceCount = Math.round(240 * settings.density);
			dust.geometry.instanceCount = Math.round(32 * settings.density);
			motes.geometry.instanceCount = Math.round(96 * settings.density);
			motes.visible = time < 12.7;
			group.userData.sacredRelicState = {
				time,
				impactAge,
				pulseIndex,
				pulseAge,
				waveRadius: radius,
				smokeRadius: radius * .85,
				smokeHeight: 1.5,
				smokeThickness: 5,
				cancelFade: cancel
			};
		}
		function setOptions(next = {}) {
			if (disposed) return;
			const previous = settings ?? {
				color: spec.color,
				size: 1,
				speed: 1,
				detail: 1,
				density: .5,
				spread: 1
			};
			settings = { ...previous };
			for (const key of Object.keys(previous)) if (Object.hasOwn(next, key)) settings[key] = next[key];
			for (const key of [
				"size",
				"speed",
				"detail",
				"density",
				"spread"
			]) {
				const min = key === "density" ? .125 : key === "spread" ? .5 : .25, max = key === "density" ? 1 : key === "spread" ? 1.5 : 2;
				settings[key] = clamp(Number.isFinite(settings[key]) ? settings[key] : previous[key], min, max);
			}
			if (!/^#[0-9a-f]{6}$/i.test(settings.color)) settings.color = previous.color;
			u.uColor.value.set(settings.color);
			u.uSize.value = settings.size;
			u.uDetail.value = settings.detail;
			gold.color.set(settings.color).multiplyScalar(.82);
			sync();
		}
		setOptions(options);
		return {
			group,
			update(dt) {
				if (disposed || phase() === "finished" || !Number.isFinite(dt) || dt < 0) return;
				time += dt * settings.speed;
				sync();
			},
			setOptions,
			setObject,
			hit() {
				this.stop();
			},
			stop() {
				if (disposed || stopTime >= 0 || phase() === "finished") return;
				stopTime = time;
				sync();
			},
			reset() {
				if (disposed) return;
				time = 0;
				stopTime = -1;
				sync();
			},
			dispose() {
				if (disposed) return;
				releaseMounted(mounted);
				mounted = null;
				disposed = true;
				group.visible = false;
				group.removeFromParent();
				for (const g of geometries) g.dispose();
				for (const m of materials) m.dispose();
				geometries.clear();
				materials.clear();
				group.clear();
			},
			get settings() {
				return { ...settings };
			},
			get elapsed() {
				return time;
			},
			get phase() {
				return phase();
			},
			get finished() {
				return phase() === "finished";
			},
			get particleCount() {
				return smoke.geometry.instanceCount + debris.geometry.instanceCount + dust.geometry.instanceCount + motes.geometry.instanceCount;
			},
			get lifecycle() {
				return {
					start: 1.35,
					end: 1.65
				};
			}
		};
	}

return createSacredRelicEffect;
}
