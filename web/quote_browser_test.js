// 移动端截图核价流程。只替换 OCR 返回文字，经过实际上传、核对、保存与报告入口。
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true});
    const errors=[],requests=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('dialog',d=>d.accept());
    p.setDefaultTimeout(4000);
    await p.route('**/*',route=>{
      if(route.request().url()==='http://localhost/')
        return route.fulfill({path:path.join(__dirname,'specpick.html'),contentType:'text/html'});
      requests.push(route.request().url());return route.abort();
    });
    await p.goto('http://localhost/');
    async function prepare(){
      await p.addStyleTag({content:'html{scroll-behavior:auto!important}*{transition:none!important;animation:none!important}'});
      await p.click('[data-pane=products]');
    }
    await prepare();
    await p.click('[data-panel=image]');
    await p.evaluate(()=>{
      LocalOCR.recognize=async(file,progress,mode,stop,{onBatch})=>{
        if(file.name==='sku.png') return '红米 K70\n12+256 ¥2399\n16+512 ¥2899';
        const cards=['联想 小新 Pro 16 16+512\n会员专享\n¥4299','AirPods 4 标准版/降噪版\n¥899起',
          '技嘉 RTX 5060 Ti 8G / 16G\n¥3199'].map(text=>({text}));
        onBatch(cards,0);return {cards,count:cards.length};
      };
    });
    await p.setInputFiles('#localShot',['offers.png','sku.png'].map(name=>({name,mimeType:'image/png',buffer:Buffer.from('mock')})));
    await p.click('#readShot');
    const cards=p.locator('.draft-item');
    const field=(n,key)=>cards.nth(n).locator('[data-k="'+key+'"]');
    const verify=n=>cards.nth(n).locator('[data-verify-shot]').click();
    const check=n=>cards.nth(n).locator('[type=checkbox]').check();
    const price=n=>p.locator('.i-price').nth(n);
    const pending=async()=>((await p.inputValue('#tomlItems')).match(/quote_pending = true/g)||[]).length;
    const scores=()=>p.locator('#report table.score').innerText();
    assert.equal(await cards.count(),5);
    assert.deepEqual(await cards.locator('[data-k=price]').evaluateAll(list=>list.map(i=>i.value)),['','','','2399','2899']);
    assert.match(await cards.first().locator('.shot-source').innerText(),/截图 1 · 第 1 件/);
    assert.match(await cards.nth(3).locator('.shot-source').innerText(),/截图 2.*2399/);
    assert.doesNotMatch(await cards.nth(3).locator('pre').textContent(),/2899/);
    assert.equal(await cards.evaluateAll(list=>list.every(el=>el.scrollWidth<=el.clientWidth+1)),true);
    console.log('OK 两种截图入口、报价隔离、来源和手机宽度');
    await p.fill('#draftBudget','6000');
    await verify(0);
    assert.ok(await field(0,'price').evaluate(el=>el===document.activeElement));
    await field(0,'price').fill('4599');
    await verify(0);
    assert.ok(await cards.first().locator('[type=checkbox]').isChecked());
    await field(0,'price').fill('4699');
    assert.match(await cards.first().locator('.shot-status').innerText(),/待核价/);
    await verify(0);
    for(const n of [1,2,3,4]) await check(n);
    await field(1,'price').fill('990');
    await verify(1);
    assert.match(await cards.nth(1).locator('.shot-status').innerText(),/不同版本/);
    await verify(0);
    assert.ok(await p.locator('#acceptRows').evaluate(el=>el===document.activeElement));
    await p.click('#acceptRows');
    assert.equal(await pending(),2);
    assert.match(await p.innerText('#shotSummary'),/已核价 3 件.*待核价 2 件/);
    assert.match(await scores(),/小新/);
    assert.doesNotMatch(await scores(),/AirPods|技嘉/);
    console.log('OK 原图旁核实一次、修改失效、仅勾选的含糊报价不评分');
    await p.click('#shotPending');
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.i),'1');
    await p.locator('.i-name').nth(1).fill('AirPods 4 降噪版');
    await p.click('[data-confirm-price][data-i="1"]');
    assert.equal(await pending(),1);
    assert.match(await scores(),/AirPods/);
    await p.locator('.i-name').nth(2).fill('技嘉 RTX 5060 Ti');
    await price(2).fill('3599');
    await p.click('[data-confirm-price][data-i="2"]');
    assert.equal(await pending(),1);
    await p.locator('.i-name').nth(2).fill('技嘉 RTX 5060 Ti 16GB');
    await p.click('[data-confirm-price][data-i="2"]');
    await p.click('#shotCompare');
    assert.equal(await pending(),0);
    assert.match(await scores(),/技嘉/);
    assert.equal(await p.isVisible('#shotPending'),false);
    console.log('OK 待核价定位、耳机选版、显存不可省略、确认后进入报告');
    await p.reload();
    await prepare();
    assert.equal(await pending(),0);
    await p.locator('.item[data-ii="3"] summary').first().click();
    await p.fill('.i-field[data-i="3"][data-key="storage_gb"]','512');
    assert.equal(await price(3).inputValue(),'');
    await price(3).fill('2599');
    await p.click('[data-confirm-price][data-i="3"]');
    assert.match(await p.innerText('.quote-info[data-i="3"]'),/不一致/);
    await p.click('#shotCompare');
    assert.equal(await pending(),1);
    assert.doesNotMatch(await scores(),/12\+256/);
    assert.match(await scores(),/16\+512/);
    assert.equal(await price(4).inputValue(),'2899');
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('OK 重载、容量变更清价、名称与容量冲突拦截、相邻报价不受影响');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
