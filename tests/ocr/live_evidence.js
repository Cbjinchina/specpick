/* 375px 真实本机 OCR，合成商品截图。HTML 通过真实文件入口导入，默认采用公开页面字段节选。
   node tests/ocr/live_evidence.js build/SpecPick.html [华硕HTML 商家HTML] */
'use strict';
const {chromium}=require('playwright');
const {resolve}=require('node:path');
const assert=require('node:assert/strict');
const saved=(name,html)=>({name,mimeType:'text/html',buffer:Buffer.from(html)});
const title='ASUS Dual GeForce RTX™ 5060 8GB GDDR7 OC Edition - Tech Specs';
const body='Model DUAL-RTX5060-O8G Graphic Engine NVIDIA® GeForce RTX™ 5060 Video Memory 8GB GDDR7 Dimensions 228 x 123 x 50 mm';
const official=saved('spec.html','<title>'+title+'</title><div id="productTableBody">'+body+'</div>');
// 2027-01-01 UTC · Computeruniverse 商品 2E07-A4G，原页公开字段。不是人民币成交价。
const url='https://www.computeruniverse.net/en/p/2E07-A4G';
const product={'@type':'Product',name:'ASUS DUAL GeForce RTX 5060 OC DUAL-RTX5060-O8G Grafikkarte 8 GB',
  sku:'2E07-A4G',mpn:'90YV0N12-M0NA00',offers:{'@type':'Offer',price:559.96,priceCurrency:'EUR',priceValidUntil:'2027-01-16',
    seller:{name:'Computeruniverse.net'},shippingDetails:{shippingDestination:{addressCountry:{name:'DE'}}}}};
const pageFile=p=>saved('store.html','<script type="application/ld+json">'+JSON.stringify(p)+'</script>');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true});
    p.setDefaultTimeout(6000);
    const errors=[],requests=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('dialog',d=>d.accept());
    await p.route('**/*',r=>{
      if(r.request().url()==='http://localhost/') return r.fulfill({path:resolve(process.argv[2]||'build/SpecPick.html'),contentType:'text/html'});
      requests.push(r.request().url());return r.abort();
    });
    await p.goto('http://localhost/');
    await p.addStyleTag({content:'*{scroll-behavior:auto!important;transition:none!important}'});
    assert.ok(await p.evaluate(()=>LocalOCR.packed));
    const png=await p.evaluate(()=>{
      const c=document.createElement('canvas');c.width=780;c.height=330;
      const ctx=c.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
      ctx.font='bold 46px Arial';ctx.fillStyle='#111';ctx.fillText('ASUS DUAL-RTX5060-O8G',40,98);
      ctx.fillStyle='#a00';ctx.fillText('¥ 3399.00',40,226);
      return c.toDataURL().split(',')[1];
    });
    await p.click('[data-pane=products]');await p.click('[data-panel=image]');
    await p.selectOption('#shotLayout','single');
    await p.setInputFiles('#localShot',{name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await p.click('#readShot');
    await p.waitForFunction(()=>!document.querySelector('#readShot').disabled,null,{timeout:65000});
    const text=await p.inputValue('#pasteText');
    console.log('Actual OCR on synthetic PNG',text);
    assert.match(text,/5060/);
    assert.match(text,/3399/);
    const card=p.locator('.draft-item').first();
    const sku='ASUS DUAL-RTX5060-O8G';
    const field=k=>card.locator('[data-k='+k+']');
    if(await field('name').inputValue()!==sku) await field('name').fill(sku);
    await field('name').blur();
    const prior=await field('price').inputValue();
    const spec=card.locator('[data-proof=spec]');
    await spec.locator('[data-read=online]').click();
    await spec.getByText(/无法在线读取/).waitFor();
    await spec.locator('summary').click();
    await spec.locator('[data-read-file]').setInputFiles(process.argv[3]||official);
    await spec.locator('[data-accept-proof]').click();
    assert.equal(await field('card_length_mm').inputValue(),'228');
    assert.equal(await field('vram_gb').inputValue(),'8');
    assert.doesNotMatch(await card.locator('.checks').textContent(),/优先参考/);
    assert.equal(await field('price').inputValue(),prior);
    const price=card.locator('[data-proof=price]');
    await price.locator('summary').click();
    await price.locator('[data-location]').fill(url);
    await price.locator('[data-read=online]').click();
    await price.getByText(/未读到/).waitFor();
    await price.locator('[data-read-file]').setInputFiles(pageFile({...product,name:product.name+'-A',mpn:'DUAL-RTX5060-O8G-A'}));
    await price.getByText(/没有唯一同款报价/).waitFor();
    await price.locator('[data-read-file]').setInputFiles(process.argv[4]||pageFile(product));
    await price.locator('[data-accept-proof]').click();
    assert.match(await card.locator('.merchant-proof').innerText(),/EUR 559\.96/);
    assert.equal(await field('price').inputValue(),prior);
    assert.match(await card.locator('.shot-status').textContent(),/待核|填入/);
    assert.ok(await card.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await p.fill('#draftBudget','4000');
    await field('price').fill('3299'); // 合成的手填核价，不能用 EUR 标价代替
    await card.locator('[data-verify-shot]').click();
    assert.match(await card.locator('.shot-status').innerText(),/已勾选并核价/);
    await p.click('#acceptRows');
    const item=p.locator('#items .item').first();
    assert.match(await item.textContent(),/已确认版本与到手价/);
    assert.match(await item.textContent(),/EUR 559\.96/);
    assert.equal(await item.locator('.i-price').inputValue(),'3299');
    await p.reload();
    assert.match(await item.textContent(),/EUR 559\.96/);
    assert.match(await item.textContent(),/用户提供规格/);
    assert.equal(await item.locator('.i-price').inputValue(),'3299');
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,['https://www.asus.com/motherboards-components/graphics-cards/dual/dual-rtx5060-o8g/techspec/',url]);
    console.log('OK · OCR → 修正料号 → 文件补全 → 同款商家旁证 → 人工核价 → 重载 · 断网为模拟');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
