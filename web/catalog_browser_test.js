/* CHROMIUM_PATH=/usr/bin/chromium node web/catalog_browser_test.js
   使用真实单文件入口、模拟网络响应。厂商字段摘自 2026-12-31 的华硕规格页。 */
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
    const errors=[],requests=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(5500);
    const url='https://www.asus.com/motherboards-components/graphics-cards/dual/dual-rtx5060ti-o16g/techspec/';
    let mode='unavailable';
    await p.route('**/*',route=>{
      const req=route.request();
      if(req.url()==='http://localhost/')
        return route.fulfill({path:path.join(__dirname,'specpick.html'),contentType:'text/html'});
      requests.push([req.url(),req.headers().referer,req.headers().cookie,req.postData()]);
      if(req.url()!==url || mode==='unavailable') return route.abort();
      return route.fulfill({headers:{'access-control-allow-origin':'*'},body:
        '<title>ASUS Dual GeForce RTX™ 5060 Ti 16GB GDDR7 OC Edition - Tech Specs</title>'+
        '<main><div id="productTableBody">Model DUAL-RTX5060TI-O'+(mode==='wrong'?8:16)+'G Graphic Engine NVIDIA® GeForce RTX™ 5060 Ti '+
        'Video Memory 16GB GDDR7 Dimensions 229 x 120 x 50mm</div></main>'});
    });
    await p.goto('http://localhost/');
    await p.addStyleTag({content:'html{scroll-behavior:auto!important}*{transition:none!important;animation:none!important}'});
    await p.click('[data-pane=products]');
    await p.click('[data-panel=model]');
    await p.click('[data-q=""]');
    assert.equal(await p.locator('#officialMatches button').count(),34);
    const fits=()=>p.evaluate(()=>['#pasteCard','#officialMatches','.draft-item'].every(q=>{
      const el=document.querySelector(q);return !el || el.scrollWidth<=el.clientWidth+1;
    }));
    assert.ok(await fits());
    const search=async text=>{await p.fill('#modelQuery',text);await p.click('#searchForm button');};
    await search('OPPO Find X8 Pro PKB110');
    assert.equal(await p.locator('#officialMatches button').count(),0);
    await search('DUAL-RTX5060TI-O16G');
    await p.click('#officialMatches button');
    assert.equal(await p.inputValue('[data-k=vram_gb]'),'16');
    assert.equal(await p.inputValue('[data-k=card_length_mm]'),'229');
    assert.equal(await p.inputValue('[data-k=price]'),'');
    assert.match(await p.textContent('.checks'),/优先参考 · 官网快照 2026-12-31/);
    assert.ok(await fits());
    assert.equal(requests.length,0);
    await p.fill('#draftBudget','5023');
    await p.fill('[data-k=price]','3333');
    const verify=async m=>{
      mode=m;await p.click('[data-official=live]');
      await p.waitForFunction(()=>!document.querySelector('[data-official=live]').disabled);
    };
    await verify('unavailable');
    assert.match(await p.textContent('.official-state'),/无法在线读取/);
    await verify('wrong');
    assert.match(await p.textContent('.official-state'),/暂停补全/);
    assert.doesNotMatch(await p.textContent('.checks'),/优先参考/);
    await p.click('#acceptRows');
    assert.match(await p.textContent('#draftError'),/官网复核未通过/);
    await verify('ok');
    assert.match(await p.textContent('.checks'),/优先参考 · 官网在线复核/);
    assert.equal(await p.inputValue('[data-k=price]'),'3333');
    await p.fill('[data-k=vram_gb]','8');
    await p.fill('[data-k=card_length_mm]','230');
    await p.locator('[data-k=card_length_mm]').blur();
    await p.click('[data-resolve=field][data-field=card_length_mm]');
    assert.equal(await p.inputValue('[data-k=card_length_mm]'),'229');
    assert.equal(await p.inputValue('[data-k=vram_gb]'),'8');
    await p.click('[data-resolve=keep]');
    await p.click('#acceptRows');
    assert.match(await p.textContent('#draftError'),/料号对应 16 GB/);
    await p.click('#clearRows');
    await p.click('[data-panel=paste]');
    await p.fill('#pasteText','华硕 DUAL-RTX5060TI-O16G ¥3299');
    await p.click('#btnPasteGo');
    assert.equal(await p.locator('[data-k=card_length_mm]').count(),0);
    await p.click('#autoOfficial');
    await p.waitForFunction(()=>document.querySelector('#autoStatus').textContent.includes('在线复核通过 1 件'));
    assert.equal(await p.inputValue('[data-k=card_length_mm]'),'229');
    assert.equal(await p.inputValue('[data-k=price]'),'3299');
    const link=new URL(await p.getAttribute('.official-panel a[href*="search.jd.com"]','href'));
    assert.equal(link.searchParams.get('keyword'),'华硕 DUAL-RTX5060TI-O16G');
    assert.deepEqual(requests,Array(4).fill([url,undefined,undefined,null]));
    assert.deepEqual(errors,[]);
    console.log('OK · 360px 官网目录、离线快照、失联、错型号、复核、逐项冲突与料号拦截（模拟响应）');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
