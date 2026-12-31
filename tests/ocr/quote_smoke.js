// 一张合成图，经上传、分栏、本机 OCR 和核对表。仅用于检查流程，不能衡量真实截图准确率。
'use strict';
const {chromium}=require('playwright');
const {resolve}=require('node:path');
const assert=require('node:assert/strict');

(async()=>{
  const file=resolve(process.argv[2]||'build/SpecPick.html');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const page=await browser.newPage({viewport:{width:375,height:812}});
    page.setDefaultTimeout(8000);
    await page.route('**/*',r=>r.request().url()==='http://localhost/'?
      r.fulfill({path:file,contentType:'text/html'}):r.abort());
    await page.goto('http://localhost/');
    assert.ok(await page.evaluate(()=>LocalOCR.packed),'请使用 bundle_ocr.py 生成带字库的 HTML');
    const samples=[
      ['Redmi K70 Pro','12+256','¥2399.00'],
      ['MacBook Air M4','16+512','¥7199起'],
      ['AirPods 4 标准版','会员专享','¥899.00'],
      ['技嘉 RTX 5060 Ti','8GB / 16GB','¥3199.00']
    ];
    const png=await page.evaluate(samples=>{
      const w=342,h=579,c=document.createElement('canvas');
      c.width=w*2;c.height=h*2;
      const ctx=c.getContext('2d');
      for(const [i,[name,version,amount]] of samples.entries()){
        const x=i%2*w,y=Math.floor(i/2)*h;
        ctx.fillStyle='white';ctx.fillRect(x,y,w,h);
        ctx.fillStyle='#eee';ctx.fillRect(x+8,y+8,w-16,w-16);
        ctx.fillStyle='#357664';ctx.fillRect(x+64,y+60,208,208);
        ctx.fillStyle='#111';ctx.font='24px "Noto Sans CJK SC"';
        ctx.fillText(name,x+12,y+369);ctx.fillText(version,x+12,y+404);
        ctx.fillStyle='#c00';ctx.font='bold 29px "Noto Sans CJK SC"';ctx.fillText(amount,x+12,y+470);
      }
      return c.toDataURL().split(',')[1];
    },samples);
    await page.click('[data-pane=products]');
    await page.click('[data-panel=image]');
    await page.selectOption('#shotLayout','2x2');
    await page.setInputFiles('#localShot',{name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.click('#readShot');
    await page.waitForFunction(()=>!document.querySelector('#readShot').disabled,null,{timeout:65000});
    console.log(await page.innerText('#shotResult'));
    const rows=await page.locator('.draft-item').evaluateAll(cards=>cards.map(card=>({
      title:card.querySelector('[data-k=name]').value,price:card.querySelector('[data-k=price]').value,
      evidence:card.querySelector('pre').textContent,status:card.querySelector('.shot-status').textContent
    })));
    console.log(rows);
    assert.deepEqual(rows.map(r=>r.price),['2399','','','']);
    for(const [i,re] of [/K70\s*Pro/i,/MacBook/i,/AirPods/i,/5060/i].entries()) assert.match(rows[i].title,re);
    assert.ok(rows.slice(1).every(r=>r.status.includes('待核价')));
    console.log('OK 合成图 4 卡 · 明确标价、起售价、会员价、多版本');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
