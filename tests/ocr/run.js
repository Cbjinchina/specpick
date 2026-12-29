'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

// 用本地拦截的 HTTPS 页面运行内置字库版，不依赖外站或 file:// 的 worker 权限。
async function capture(page,rect,mode) {
  return page.evaluate(async({rect,mode})=>{
    const original=document.querySelector('#fixture').files[0];
    let input=original;
    if(rect){
      const bitmap=await createImageBitmap(original);
      const canvas=document.createElement('canvas');
      const [x,y,w,h]=rect;
      if(x<0 || y<0 || x+w>bitmap.width || y+h>bitmap.height) throw Error('裁剪范围越界');
      canvas.width=w;canvas.height=h;
      canvas.getContext('2d').drawImage(bitmap,x,y,w,h,0,0,w,h);
      bitmap.close();
      input=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    }
    const result=await LocalOCR.recognize(input,()=>{},mode);
    if(!result.cards) throw Error('未能按商品卡分栏，不能按原图位置计分');
    return {detected:result.count,rows:result.cards.map(({text,retryTitle},i)=>{
      const row=PasteParser.cardRow(text,1,i+1,retryTitle);
      const blocked=!!(row.ambiguousPrice || Specpick.quoteIssue({name:row.name}) ||
        row.warnings.some(w=>w.includes('多个显存版本')));
      return {name:row.name,price:row.price,gb:row.specs.vram_gb??null,
        blocked,official:OfficialSpecs.match(row.name)?.name??null};
    })};
  },{rect,mode});
}

async function main(){
  const [packed,fixture=path.join(__dirname,'jd-gpu.json')]=process.argv.slice(2);
  if(!packed) throw Error('请传入 python web/bundle_ocr.py 生成的 HTML 路径');
  const html=fs.readFileSync(packed,'utf8');
  const spec=JSON.parse(fs.readFileSync(fixture,'utf8'));
  const file=path.resolve(path.dirname(fixture),spec.image);
  assert.equal(hash(fs.readFileSync(file)),spec.sha256,'原图与标注不符');
  const sources={};
  for(const name of ['local_ocr.js','paste.js','engine.js','official.js','intake.js']){
    const code=fs.readFileSync(path.join(__dirname,'../../web',name),'utf8').replaceAll('\r\n','\n');
    assert.ok(html.includes(code.replaceAll('</script>','<\\/script>')),'请用当前源码重新构建 '+name);
    sources[name]=hash(code);
  }
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try{
    const page=await browser.newPage({serviceWorkers:'block'});
    const url='https://ocr.invalid/';
    await page.route(/^https?:/,r=>r.request().url()===url ?
      r.fulfill({body:html,contentType:'text/html'}) : r.abort());
    await page.goto(url);
    await page.context().setOffline(true);
    await page.evaluate(()=>{
      if(!LocalOCR.packed) throw Error('缺少内置字库');
      const input=document.createElement('input');
      input.id='fixture';input.type='file';document.body.append(input);
    });
    await page.setInputFiles('#fixture',file);
    const auto=await capture(page,null,'auto');
    console.error('自动分栏',auto.detected,'张卡，已读',auto.rows.length);
    const batches=[];
    for(const rect of spec.batches||[]){
      const part=await capture(page,rect,'6x2');
      batches.push(part);
      console.error('分批',batches.length,'已读',part.rows.length);
    }
    const data={browser:browser.version(),sources,sha256:spec.sha256,auto,batches};
    console.log(JSON.stringify(data,null,2));
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
