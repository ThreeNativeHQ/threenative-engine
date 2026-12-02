import {chromium} from '../../node_modules/.pnpm/playwright@1.62.1/node_modules/playwright/index.mjs';
import {mkdir} from 'node:fs/promises';
const [base='http://127.0.0.1:5197',id='narva-sandbags',label='BEFORE',folder='.gauntlet/evidence/sandbags/baseline']=process.argv.slice(2);
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({executablePath:'/home/joao/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',headless:false,args:['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--ignore-gpu-blocklist','--no-sandbox']});
try {
const page=await browser.newPage({viewport:{width:1440,height:1000}});
page.on('pageerror',e=>console.error(e.message));
await page.goto(base+'/#/narva/'+id);
await page.waitForFunction(()=>/triangles?/.test(document.querySelector('#status')?.textContent??''),null,{timeout:120000});
console.log(await page.evaluate(async()=>{const a=await navigator.gpu.requestAdapter();return {vendor:a?.info.vendor,architecture:a?.info.architecture}}));
await page.locator('#zoom-in').click();
await page.evaluate(label=>{const b=document.createElement('div');b.textContent=label;b.style='position:fixed;right:20px;top:65px;background:#111;color:white;font:bold 28px Arial;padding:10px;z-index:9999';document.body.append(b)},label);
for(let run=1;run<=2;run++){
await page.screenshot({path:folder+'/'+id+'-'+run+'.png'});
await page.waitForTimeout(300);
}
console.log(await page.locator('#status').innerText());
}finally{await browser.close()}
