/* 360px 单文件入口。外部商家和失败响应均为本地模拟，不代表真实在售价。 */
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:360,height:812},isMobile:true,hasTouch:true});
    p.setDefaultTimeout(5500);
    const requests=[],errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const url='https://shop.example.org/items/p?tag=private#local';
    const product=(sku,size,price,extra={})=>({'@type':'Product',name:'OPPO Find X8 PKB110 '+size,sku,
      offers:{'@type':'Offer',sku,priceCurrency:'CNY',price,seller:{name:'模拟手机店'},...extra},
      additionalProperty:[{name:'电池容量',value:5500,unitText:'mAh'}]});
    const group={'@type':'ProductGroup',offers:{priceCurrency:'CNY',price:1},hasVariant:[
      product('AAA-256','12+256',2399),product('BBB-512','16+512',2999,{description:'会员专享价'})]};
    const html='<script type="application/ld+json">'+JSON.stringify(group)+'</script>'+
      '<img src="https://shop.example.org/tracker"><script>window.testLeak=1</script>';
    await p.route('**/*',route=>{
      const req=route.request();
      if(req.url()==='http://localhost/') return route.fulfill({path:path.join(__dirname,'specpick.html'),contentType:'text/html'});
      requests.push([req.url(),req.headers().referer,req.headers().cookie,req.postData()]);
      if(req.url()===url.split('#')[0]) return route.fulfill({body:html,headers:{'access-control-allow-origin':'*'}});
      return route.abort();
    });
    const open=async()=>{
      await p.addStyleTag({content:'html{scroll-behavior:auto!important}*{transition:none!important;animation:none!important}'});
      await p.click('[data-pane=products]');
      await p.click('[data-panel=page]');
    };
    await p.goto('http://localhost/');
    await open();
    await p.fill('#productLink',url);
    await p.click('#linkForm button');
    const cards=p.locator('.draft-item');
    await cards.nth(1).waitFor();
    assert.equal(await cards.count(),2);
    assert.equal(await cards.first().locator('[data-k=price]').inputValue(),'2399');
    assert.equal(await cards.nth(1).locator('[data-k=price]').inputValue(),'');
    assert.match(await cards.first().locator('.merchant-proof').innerText(),/AAA-256.*模拟手机店.*CNY 2399.*读取于/);
    assert.match(await cards.nth(1).locator('.merchant-proof').innerText(),/BBB-512.*CNY 2999.*优惠/);
    assert.equal(await p.evaluate(()=>window.testLeak),undefined);
    assert.ok(await p.evaluate(()=>Array.from(document.querySelectorAll('#pasteCard,.merchant-proof,.draft-item')).every(e=>e.scrollWidth<=e.clientWidth+1)));
    await p.fill('#draftBudget','4000');
    await p.click('#acceptRows');
    assert.match(await p.innerText('#draftError'),/官网参数的差异/);
    await cards.first().locator('[data-resolve=use]').click();
    await cards.nth(1).locator('[data-resolve=keep]').click();
    assert.equal(await cards.first().locator('[data-k=battery_mah]').inputValue(),'5630');
    assert.equal(await cards.nth(1).locator('[data-k=battery_mah]').inputValue(),'5500');
    await cards.nth(1).locator('[data-k=price]').fill('2800');
    await cards.nth(1).locator('[data-k=storage_gb]').fill('256');
    assert.equal(await cards.nth(1).locator('[data-k=price]').inputValue(),'');
    await cards.nth(1).locator('[data-k=storage_gb]').fill('512');
    await cards.nth(1).locator('[data-k=price]').fill('2800');
    await p.click('#acceptRows');
    const pending=async()=>((await p.inputValue('#tomlItems')).match(/quote_pending = true/g)||[]).length;
    assert.equal(await pending(),2);
    assert.match(await p.innerText('.quote-info[data-i="0"]'),/暂不参与推荐/);
    const saved=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('specpick.web.v1')));
    assert.doesNotMatch(JSON.stringify(await saved()),/tag=private|#local/);
    await p.fill('.i-price[data-i="0"]','2299');
    await p.click('[data-confirm-price][data-i="0"]');
    assert.equal(await pending(),1);
    await p.waitForFunction(()=>JSON.parse(localStorage.getItem('specpick.web.v1')).items[0].price===2299);
    const row=(await saved()).items[0];
    assert.equal(row._origin.merchant.identity,'SKU AAA-256');
    const facts=row._origin.facts.filter(f=>f.key==='price');
    assert.equal(facts[0].source,'人工核价');
    assert.equal(facts[0].value,'2299');
    assert.ok(facts.some(f=>f.value==='2399' && f.raw.includes('AAA-256')));
    await p.reload();
    await open();
    assert.equal(await pending(),1);
    assert.match(await p.textContent('#items'),/AAA-256/);
    await p.fill('.i-name[data-i="0"]','OPPO Find X8 PKB110 16+512');
    assert.equal(await p.inputValue('.i-price[data-i="0"]'),'');
    await p.click('#btnDeskRun');
    assert.equal(await pending(),2);
    await p.fill('#productLink','https://shop.example.org/blocked');
    await p.click('#linkForm button');
    await p.waitForFunction(()=>document.querySelector('#pasteNote').textContent.includes('无法直接读取'));
    assert.equal(await p.getAttribute('#visitProduct','href'),'https://shop.example.org/blocked');
    const upload=async input=>{
      await p.setInputFiles('#pageFile',{name:'page.html',mimeType:'text/html',buffer:Buffer.from(input)});
      await cards.first().waitFor();
    };
    await upload('<main>仅限会员使用</main><script type="application/ld+json">'+JSON.stringify(group.hasVariant[0])+'</script>');
    assert.equal(await p.inputValue('[data-k=price]'),'');
    await p.click('#clearRows');
    await upload('<meta property="product:price:amount" content="1"><meta property="product:price:currency" content="CNY">'+
      '<script type="application/ld+json">'+JSON.stringify(group.hasVariant[0])+'</script>');
    assert.equal(await p.inputValue('[data-k=price]'),'');
    assert.match(await p.innerText('.merchant-proof'),/元数据/);
    await p.click('#clearRows');
    await p.fill('#productLink','https://shop.example.org/p?access_token=private');
    await p.click('#linkForm button');
    assert.match(await p.textContent('#pasteNote'),/凭据/);
    assert.equal(await p.isVisible('#visitProduct'),false);
    await upload(JSON.stringify({...group.hasVariant[0],mpn:'PKC110'}));
    assert.equal(await p.inputValue('[data-k=price]'),'');
    assert.match(await p.innerText('.official-panel'),/暂停官网补全/);
    assert.equal(await p.locator('[data-official]').count(),0);
    assert.deepEqual(requests,[url.split('#')[0],'https://shop.example.org/blocked'].map(x=>[x,undefined,undefined,null]));
    assert.deepEqual(errors,[]);
    console.log('OK · 360px 商品链接、子规格、核价、参数冲突、换版、保存、失联和本机文件（模拟响应）');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
