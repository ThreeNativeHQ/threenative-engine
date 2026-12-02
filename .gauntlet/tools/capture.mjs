import {chromium} from '../../node_modules/.pnpm/playwright@1.62.1/node_modules/playwright/index.mjs';
import {mkdir} from 'node:fs/promises';
const [base='http://127.0.0.1:5197',id='narva-sandbags',label='BEFORE',folder='.gauntlet/evidence/sandbags/baseline',pose='overview']=process.argv.slice(2);
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({executablePath:'/home/joao/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',headless:false,args:['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--ignore-gpu-blocklist','--no-sandbox']});
try {
for(let run=1;run<=2;run++){
const page=await browser.newPage({viewport:{width:1440,height:1000}});
if(pose!=='overview')await page.route('**/asset-library/client.js',async route=>{
const response=await route.fetch();const body=await response.text();
if(!body.includes('var J = new e.PerspectiveCamera(40')||!body.includes('var lo = new e.Group()'))throw new Error('Capture camera symbols changed');
await route.fulfill({response,body:body+'\nglobalThis.__captureView=(angle,view)=>{ const b=new e.Box3().setFromObject(lo);const c=b.getCenter(new e.Vector3());const s=b.getSize(new e.Vector3());co.enableDamping=false;co.target.set(c.x,c.y>2?2:0.2,c.z);J.position.set(c.x+s.x*angle,b.min.y+1.65,b.max.z+Math.max(3,s.x*0.65));J.near=0.05;J.updateProjectionMatrix();if(s.y<4&&s.x>10){J.position.set(c.x+s.x*0.12,b.max.y>1?1.65:b.max.y+1.65,b.max.z-2);co.target.set(c.x+s.x*0.12,0,b.max.z-9);}if(view==="boundary"){J.position.set(angle<0.5?-11:-8,angle<0.5?2.8:1.8,angle<0.5?-13:-18);co.target.set(-17.4,0.1,-17.8);}if(view==="junction"){const side=angle<0.5?1:-1;J.position.set(c.x+s.x*0.65,2,c.z+side*(s.z*0.8+2));co.target.set(c.x+s.x*0.35,1.4,c.z+side*s.z*0.48);}if(view==="snow"){J.position.set(-13,2.1,angle<0.5?-7:-15);co.target.set(-18.4,0.04,-11.1);}if(view==="ice"){J.position.set(-11,2.3,angle<0.5?-5:-13);co.target.set(-17,0.1,-9.4);}if(view==="detail"){J.position.set(angle<0.5?0.9:1.7,0.42,angle<0.5?1.15:0.65);co.target.set(0.85,0.2,0.12);}co.update();document.dispatchEvent(new Event("change"));return {eye:J.position.toArray(),target:co.target.toArray()};};'});
});
console.log(JSON.stringify({id,pose,run,started:new Date().toISOString()}));
page.on('pageerror',e=>console.error(e.message));
await page.goto(base+'/#/narva/'+id);
await page.waitForFunction(()=>/triangles?/.test(document.querySelector('#status')?.textContent??''),null,{timeout:120000});
console.log(await page.evaluate(async()=>{const a=await navigator.gpu.requestAdapter();return {vendor:a?.info.vendor,architecture:a?.info.architecture}}));
await page.locator('#zoom-in').click();
if(pose!=='overview')console.log(await page.evaluate(p=>globalThis.__captureView(0.32,p),pose));
await page.evaluate(label=>{const b=document.createElement('div');b.textContent=label;b.style='position:fixed;right:20px;top:65px;background:#111;color:white;font:bold 28px Arial;padding:10px;z-index:9999';document.body.append(b)},`${label} · RUN ${run}`);
await page.waitForTimeout(600);
await page.screenshot({path:folder+'/'+id+'-'+pose+'-'+run+'.png'});
console.log(await page.locator('#status').innerText());
const canvas=await page.locator('#view').boundingBox();
if(!canvas)throw new Error('Missing viewer canvas');
if(pose!=='overview'){console.log(await page.evaluate(p=>globalThis.__captureView(0.95,p),pose));}else{
await page.mouse.move(canvas.x+canvas.width*0.55,canvas.y+canvas.height*0.5);
await page.mouse.down();
await page.mouse.move(canvas.x+canvas.width*0.79,canvas.y+canvas.height*0.48,{steps:24});
await page.mouse.up();
}
await page.waitForTimeout(600);
await page.screenshot({path:folder+'/'+id+'-'+pose+'-orbit-'+run+'.png'});
await page.close();
}
}finally{await browser.close()}
