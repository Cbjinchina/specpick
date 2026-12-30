/* 真实 Chromium 的入口回归。需本机已安装 Playwright 与 Chromium，不发网络请求。
   node web/intake_browser_test.js [单文件路径]
   可用 CHROMIUM_PATH 指定本机浏览器。 */
'use strict';
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const {resolve,join}=require('node:path');
const assert=require('node:assert/strict');

async function test(page, file) {
  const errors=[], unexpected=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5500);
  const fixture={'@type':'Product',name:'测试手机 <img src=x onerror=alert(1)>',
    offers:{priceCurrency:'CNY',price:'2399.50'},additionalProperty:[{name:'电池容量',value:'5400',unitText:'mAh'}]};
  const html='<script type="application/ld+json">'+JSON.stringify(fixture)+'</script>'+
    '<img src="https://img.example.org/tracker"><script>window.stolen=true</script>';
  let network='ok', requests=0, officialRequests=0, finishRequest;
  await page.route(/^https?:/,route=>{
    const url=route.request().url();
    const reply=body=>route.fulfill({body,headers:{'access-control-allow-origin':'*'}});
    if(url==='https://shop.example.org/product?private=token') return reply(html);
    if(url==='https://www.mi.com/prod/redmi-k70-ultra/specs'){
      officialRequests++;
      if(network==='late') return new Promise(resolve=>{
        finishRequest=()=>resolve(reply('<title>Redmi K70 至尊版</title><main>120W + 5500mAh</main>'));
      });
      if(network==='mixed') return reply('<title>Redmi K70 至尊版</title><main>电池 5000mAh 推荐产品 120W + 5500mAh</main>');
      if(network==='off') return route.abort();
      return reply('<title>Redmi K70 '+(network==='wrong'?'Pro':'至尊版')+'</title><main>120W + 5500mAh</main>');
    }
    if(url.includes('/Redmi_K70_Ultra/')){
      requests++;
      if(network==='off') return route.abort();
      if(network==='wrong') return reply(JSON.stringify({data:{model:'Redmi K70 Pro',specifications:{Battery:{Type:'5100 mAh'}}}}));
      return reply(JSON.stringify({
      data:{model:'Redmi K70 Ultra',specifications:{Memory:{Internal:'256GB 12GB RAM, 512GB 16GB RAM'},
        Battery:{Type:'5500 mAh',Charging:'120W wired'},Body:{Weight:'211 g'}}}}));
    }
    unexpected.push(url);return route.abort();
  });
  await page.goto(pathToFileURL(file).href);
  await page.addStyleTag({content:'html{scroll-behavior:auto!important}*{transition:none!important;animation:none!important}'});
  const click=sel=>page.locator(sel).first().click();
  const val=sel=>page.locator(sel).first().inputValue();
  const fill=(sel,v)=>page.locator(sel).first().fill(v);
  const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('specpick.web.v1')));
  const report=()=>page.innerText('#report');
  const count=sel=>page.locator(sel).count();
  const wait=(sel,opts)=>page.waitForSelector(sel,opts);
  await click('[data-pane=preferences]');
  assert.equal(await page.isVisible('#fields'),true);
  await click('[data-pane=limits]');
  assert.equal(await page.isVisible('#hards'),true);
  await click('[data-view=review]');
  assert.equal(await page.isVisible('#reviewCard'),true);
  assert.equal(await page.isVisible('#comparePage'),false);
  await click('[data-view=nutrition]');
  assert.equal(await page.isVisible('#nutCard'),true);
  await click('#btnBackTop');
  await click('#report .report-edit');
  assert.equal(await page.isVisible('#items .parameters[open] .fields'),true);
  const b='.i-price[data-i="1"]';
  for(const raw of ['', '待确认', '99-129', '-1']){
    await fill(b,raw);await click('#btnDeskRun');
    assert.match(await report(),/无法确认是否在预算内/);
    assert.match(await page.innerText('#report .hero'),/折叠不锈钢窄款/);
  }
  await fill(b,'0');await page.keyboard.press('Control+Enter');
  assert.match(await page.innerText('#report .hero'),/¥0/);
  await fill(b,'');await click('#btnDeskRun');
  assert.match(await val('#tomlItems'),/price = ""/);
  await page.reload();
  assert.equal(await val(b),'');
  assert.equal((await state()).items[1].price,null);
  await fill(b,'129');await click('#btnDeskRun');
  await fill('#modelQuery','红米K70至尊版');await click('#searchForm button');
  await click('#matches button');await wait('[data-variant]');
  assert.equal(await val('[data-k=price]'),'');
  await click('[data-variant="1"]');
  assert.equal(await val('[data-k=storage_gb]'),'512');
  assert.equal(await val('[data-k=ram_gb]'),'16');
  await fill('[data-k=price]','2550');
  await click('[data-panel=page]');await fill('#productLink','https://shop.example.org/product?private=token');
  await click('#linkForm button');await wait('.draft-item:nth-child(2)');
  assert.equal(await val('[data-k=price]'),'2550');
  assert.equal(await count('.draft-item img'),0);
  assert.equal(await count('.item'),5);
  assert.equal(await val('#importMode'),'new');
  await click('#acceptRows');assert.match(await page.innerText('#draftError'),/预算/);
  await fill('#draftBudget','3000');await click('#acceptRows');
  assert.equal(await count('.item'),2);
  assert.equal(await val('.i-price'),'2550');
  assert.match(await val('#tomlItems'),/2399\.5/);
  assert.equal(await count('#items img'),0);
  assert.equal(await page.evaluate(()=>window.stolen),undefined);
  await wait('#report .origin',{state:'attached'});
  assert.ok(!(await val('#tomlItems')).includes('private=token'));
  await page.reload();
  assert.ok(!(JSON.stringify(await state())).includes('private=token'));
  assert.equal(await count('#report .origin'),2);
  await click('[data-panel=paste]');await click('#btnPasteSample');
  assert.equal(await val('#importMode'),'append');
  await click('#acceptRows');assert.equal(await count('.item'),4);
  assert.equal(await val('#fBudget'),'3000');
  await click('#btnUndo');assert.equal(await count('.item'),2);
  await click('[data-panel=page]');
  await page.setInputFiles('#pageFile',{name:'test.html',mimeType:'text/html',buffer:Buffer.from(html)});
  await wait('.draft-item');assert.equal(await val('[data-k=price]'),'2399.5');
  await click('#clearRows');
  const table='<h1>某品牌手机</h1><table><tr><th>重量</th><td>198g</td></tr><tr><th>电池容量</th><td>5600mAh</td></tr><tr><th>售价</th><td>￥2299</td></tr></table>';
  await page.setInputFiles('#pageFile',{name:'data.html',mimeType:'text/html',buffer:Buffer.from(table)});
  await wait('.draft-item');assert.equal(await val('[data-k=price]'),'2299');
  assert.equal(await val('[data-k=battery_mah]'),'5600');
  await click('#clearRows');
  await page.setViewportSize({width:375,height:820});
  await click('[data-panel=paste]');
  await fill('#pasteText','例子手机 12+256\n电池 4800mAh\n无价格');
  await click('#btnPasteGo');
  assert.equal(await val('[data-k=price]'),'');
  assert.equal(await page.evaluate(()=>document.querySelector('#pasteCard').scrollWidth<=document.querySelector('#pasteCard').clientWidth+1),true);
  await click('#btnRun');await click('#backEdit');
  await click('[data-pane=preferences]');
  await click('[data-pane=products]');
  assert.equal(await page.isVisible('#draft'),true);
  await click('#btnAddItem');
  assert.equal(await page.isVisible('#items .item:last-child .fields'),true);
  await click('#clearRows');
  await fill('#pasteText','普通商品甲 ¥100\n\n普通商品乙 ¥90');
  await click('#btnPasteGo');
  await page.selectOption('#importMode','new');
  await fill('#draftBudget','200');
  await fill('[data-k=m1]','5');
  await page.locator('[data-k=m1]').nth(1).fill('4');
  page.once('dialog',dialog=>dialog.accept());
  await click('#acceptRows');
  await page.waitForFunction(()=>document.querySelector('#tomlNeeds').value.includes('m1 = { min = 1, max = 5 }'));
  assert.doesNotMatch(await report(),/5\.0001/);
  await click('[data-panel=image]');
  const jd=require('node:fs').readFileSync(join(__dirname,'example-jd.jpg')).toString('base64');
  assert.deepEqual(await page.evaluate(async img=>{
    const source=new Image();
    source.src='data:image/jpeg;base64,'+img;
    await source.decode();
    const c=document.createElement('canvas');
    c.width=1860;c.height=1042;
    c.getContext('2d').drawImage(source,90,60,930,521,0,0,c.width,c.height);
    return ['auto','6x2','single'].map(mode=>LocalOCR.layout(c,mode).length);
  },jd),[12,12,0]);
  // 带字库版在 file:// 下实跑原图，确保离线加载成功，混合显存不自动选版。
  if(await page.evaluate(()=>LocalOCR.packed)){
    const gpu=await page.evaluate(async img=>{
      const data=Uint8Array.from(atob(img),c=>c.charCodeAt(0));
      const sample=new File([data],'example-jd.jpg',{type:'image/jpeg'});
      let last=0;
      const result=await LocalOCR.recognize(sample,status=>{
        const m=status.match(/^逐件读图 (\d+)/);
        if(m) last=Number(m[1]);
      },'auto',()=>last>=5);
      const row=PasteParser.cardRow(result.cards[4].text,1,5);
      return [row.name,row.price,row.warnings,OfficialSpecs.match(row.name)];
    },jd);
    assert.match(gpu[0],/5060/);
    assert.equal(gpu[1],4899);
    assert.ok(gpu[2].some(w=>w.includes('多个显存版本')));
    assert.equal(gpu[3],null);
  }
  await page.evaluate(()=>{
    LocalOCR.recognize=async file=>{
      if(file.name==='3.png') throw Error('模拟坏图');
      return '红米 K70 12+256\n'+(file.name==='1.png'?'电池 5000mAh ¥2299':'重量 200g');
    };
  });
  const shots=[1,2,3].map(i=>({name:i+'.png',mimeType:'image/png',buffer:Buffer.from('test')}));
  await page.setInputFiles('#localShot',shots);
  await click('#readShot');
  assert.match(await page.innerText('#shotResult'),/图 3（图片或识别组件读取失败） 未解析/);
  assert.equal(await count('.draft-item'),1);
  assert.match(await page.innerText('.draft-item'),/已合并图 1、2/);
  assert.equal(await page.locator('.draft-item input[type=checkbox]').isChecked(),false);
  await click('#shotList button:last-child');
  assert.ok(await page.isDisabled('#readShot'));
  await click('#clearRows');
  // 跨批核对，不抹掉用户改价，卡片编号连续，清除后迟到的结果不重建预览。
  await page.evaluate(()=>{
    LocalOCR.recognize=async(file,progress,mode,stop,{limit,onBatch})=>{
      const cards=Array.from({length:Math.min(limit,48)},(_,i)=>({text:'技嘉 RTX 5060 8GB\n¥'+(3000+i)}));
      cards[1]={text:'红米 REDMI K70 至尊版 12+256\n#2299',priceReads:['Redmi K70 Ultra 12+256\n¥2299']};
      cards[2]={text:'技嘉 RTX 5060 Ti 8GB\n#3999',priceReads:['技嘉 RTX 5060 Ti 16GB\n¥3999']};
      onBatch(cards.slice(0,20),0);
      await new Promise(resolve=>{window.finishOCR=resolve;});
      onBatch(cards.slice(20,40),20);onBatch(cards.slice(40),40);
      return {cards,count:48};
    };
  });
  await page.setInputFiles('#localShot',shots.slice(0,1));
  await click('#readShot');
  assert.equal(await count('.draft-item'),20);
  const phoneCard=page.locator('.draft-item').nth(1);
  assert.equal(await phoneCard.locator('[data-k=price]').inputValue(),'2299');
  assert.equal(await phoneCard.locator('[data-k=name]').inputValue(),'Redmi K70 至尊版 12+256');
  assert.equal(await phoneCard.locator('input[type=checkbox]').isChecked(),false);
  assert.match(await phoneCard.locator('pre').textContent(),/#2299[\s\S]*标价重读[\s\S]*¥2299/);
  assert.match(await phoneCard.locator('.official-panel').textContent(),/官网快照/);
  assert.match(await phoneCard.locator('.review-warn').first().textContent(),/标价来自同卡重读/);
  assert.equal(await page.locator('.draft-item').nth(2).locator('[data-k=price]').inputValue(),'');
  await fill('[data-k=price]','3501');
  await page.evaluate(()=>window.finishOCR());
  await page.waitForFunction(()=>!document.querySelector('#readShot').disabled);
  assert.equal(await count('.draft-item'),48);
  assert.equal(await val('[data-k=price]'),'3501');
  assert.match(await page.locator('.draft-item').last().textContent(),/第 48 件/);
  await click('#clearRows');await click('#readShot');
  await click('#clearRows');await page.evaluate(()=>window.finishOCR());
  await page.waitForFunction(()=>!document.querySelector('#readShot').disabled);
  assert.equal(await count('.draft-item'),0);
  await click('#shotList button:last-child');
  await click('[data-panel=paste]');
  const before=requests;
  await fill('#pasteText','红米 K70 至尊版 12+256 ¥2299\n电池 5000mAh');
  await click('#btnPasteGo');
  await page.selectOption('#importMode','new');
  await wait('[data-lookup]');
  assert.equal(requests,before);
  assert.equal(officialRequests,0);
  assert.match(await page.innerText('.official-panel'),/官网快照/);
  assert.match(await page.locator('.checks').textContent(),/资料冲突/);
  for(const mode of ['off','wrong','ok']){
    network=mode;
    await click('[data-official=live]');
    await page.waitForFunction(()=>!document.querySelector('[data-official=live]').disabled);
    const msg=await page.innerText('.official-panel [role=status]');
    assert.match(msg,mode==='off'?/无法读取官网/:mode==='wrong'?/暂停补全/:/官网在线复核/);
    assert.equal(await val('[data-k=price]'),'2299');
    assert.equal(await val('[data-k=battery_mah]'),'5000');
  }
  for(const failure of ['off','wrong']){
    network=failure;
    await click('[data-lookup]');
    await page.waitForFunction(()=>!document.querySelector('[data-lookup]').disabled);
    assert.match(await page.innerText('.model-fill'),/暂时无法核实/);
    assert.equal(await val('[data-k=price]'),'2299');
  }
  network='ok';
  await fill('[data-k=storage_gb]','128');
  await click('[data-lookup]');
  await page.getByText(/未列出当前容量组合/).first().waitFor();
  await fill('[data-k=storage_gb]','256');
  await click('[data-lookup]');
  const confirm=page.getByRole('button',{name:/确认补充/});
  await confirm.waitFor();
  assert.match(await page.innerText('.model-fill'),/原值 5000/);
  await fill('[data-k=battery_mah]','5050');
  await confirm.click();
  assert.match(await page.innerText('.model-fill'),/原值 5050/);
  await confirm.click();
  assert.equal(await val('[data-k=battery_mah]'),'5050');
  assert.equal(await val('[data-k=price]'),'2299');
  assert.equal(await val('[data-k=weight_g]'),'211');
  assert.equal(await val('[data-k=charge_w]'),'120');
  await fill('#draftBudget','3000');
  assert.match(await page.locator('.checks').textContent(),/资料冲突/);
  await fill('[data-k=name]','红米 K70 Pro');
  await click('#acceptRows');
  assert.match(await page.innerText('#draftError'),/型号不一致/);
  await fill('[data-k=name]','红米 K70 至尊版 12+256');
  await fill('[data-k=storage_gb]','128');
  await click('#acceptRows');
  assert.match(await page.innerText('#draftError'),/容量组合/);
  await fill('[data-k=storage_gb]','256');
  page.once('dialog',dialog=>dialog.accept());
  await click('#acceptRows');
  await wait('#items a[href*="Redmi_K70_Ultra"]',{state:'attached'});
  await page.reload();
  assert.match((await state()).items[0]._origin.supplement,/Redmi_K70_Ultra/);
  const facts=(await state()).items[0]._origin.facts;
  assert.deepEqual(facts.filter(f=>f.key==='battery_mah').map(f=>f.value),['5000','5500','5500','5050']);
  assert.ok(facts.some(f=>f.source.includes('官网') && f.url.includes('mi.com/')));
  assert.equal(facts.find(f=>f.key==='weight_g').source.includes('GSMArena'),true);
  assert.match(await report(),/存在资料冲突/);
  await click('[data-panel=paste]');
  await fill('#pasteText','技嘉 RTX 5060 Ti 16GB ¥4500\n风扇 2个风扇\n\n技嘉 RTX 5060 Ti 16G ¥4500\n风扇 3个风扇');
  await click('#btnPasteGo');
  await page.selectOption('#importMode','new');
  assert.equal(await count('.draft-item'),2);
  assert.match(await page.locator('.checks').first().textContent(),/风扇数量 · 资料冲突/);
  await fill('[data-k=vram_gb]','8');
  await page.keyboard.press('Tab');
  assert.doesNotMatch(await page.locator('.checks').first().textContent(),/风扇数量 · 资料冲突/);
  await click('#clearRows');
  await fill('#pasteText','技嘉 GV-N506TWF2OC-16GD ¥3599');
  await click('#btnPasteGo');
  await page.selectOption('#importMode','new');
  await click('[data-official=local]');
  await page.locator('.official-panel').getByRole('button',{name:/按官网补充/}).click();
  assert.equal(await val('[data-k=vram_gb]'),'16');
  assert.equal(await val('[data-k=card_length_mm]'),'208');
  assert.equal(await val('[data-k=price]'),'3599');
  await fill('[data-k=name]','技嘉 GV-N506TWF2OC-8GD');
  await click('#acceptRows');
  assert.match(await page.innerText('#draftError'),/旧的官网参数/);
  await click('#clearRows');
  // 同一型号的两个版本只查一次。只补空缺，原报价和冲突证据均保留。
  const addPhone=async(value='红米 K70 至尊版 12+256 ¥2299')=>{
    await fill('#pasteText',value);await click('#btnPasteGo');
    await page.selectOption('#importMode','new');
  };
  const query=async mode=>{
    network=mode;
    await click('#autoOfficial');
    await page.waitForFunction(()=>!document.querySelector('#acceptRows').disabled);
  };
  await addPhone('红米 K70 至尊版 12+256 ¥2299\n电池 5000mAh\n\n红米 K70 至尊版 16+512 ¥2599');
  const start=officialRequests;
  await query('ok');
  assert.equal(officialRequests,start+1);
  assert.match(await page.innerText('#autoStatus'),/在线复核通过 2 件/);
  assert.equal(await val('[data-k=battery_mah]'),'5000');
  assert.equal(await val('[data-k=charge_w]'),'120');
  assert.equal(await page.locator('[data-k=battery_mah]').nth(1).inputValue(),'5500');
  assert.equal(await page.locator('[data-k=storage_gb]').nth(1).inputValue(),'512');
  assert.match(await page.locator('.checks').first().textContent(),/优先参考 · 官网在线复核/);
  await fill('#draftBudget','3000');
  await click('#acceptRows');
  assert.match(await page.innerText('#draftError'),/官网参数的差异/);
  await click('[data-resolve=keep]');
  assert.equal(await count('[data-resolve]'),0);
  await fill('[data-k=battery_mah]','5050');
  await page.keyboard.press('Tab');
  await click('[data-resolve=use]');
  assert.equal(await val('[data-k=battery_mah]'),'5500');
  assert.equal(await val('[data-k=price]'),'2299');
  assert.match(await page.locator('.checks').first().textContent(),/资料冲突/);
  await fill('[data-k=charge_w]','');
  await page.selectOption('#importMode','append');
  await page.selectOption('#importMode','new');
  assert.equal(await val('[data-k=charge_w]'),'');
  assert.equal(officialRequests,start+1);
  await click('#clearRows');
  assert.equal(await page.isChecked('#autoOfficial'),false);
  await addPhone();
  await query('off');
  assert.equal(await count('[data-k=charge_w]'),0);
  await click('#snapshotFill');
  assert.equal(await val('[data-k=charge_w]'),'120');
  assert.equal(await val('[data-k=price]'),'2299');
  assert.match(await page.locator('.checks').textContent(),/优先参考 · 官网快照 2026-12-28/);
  assert.doesNotMatch(await page.innerText('.official-panel'),/在线复核通过/);
  network='mixed';
  await click('[data-official=live]');
  await page.getByText(/在线核对未通过，暂停补全/).waitFor();
  await fill('#draftBudget','3000');await click('#acceptRows');
  assert.match(await page.innerText('#draftError'),/官网复核未通过/);
  await click('#clearRows');
  await addPhone();
  await query('mixed');
  assert.match(await page.innerText('#autoStatus'),/未通过 1 件/);
  assert.equal(await page.isVisible('#snapshotFill'),false);
  assert.equal(await count('[data-official=local]'),0);
  assert.equal(await count('[data-k=charge_w]'),0);
  await click('#clearRows');
  await addPhone();
  network='late';
  await click('#autoOfficial');
  await page.waitForFunction(()=>document.querySelector('#acceptRows').disabled);
  await fill('[data-k=price]','2288');
  await fill('[data-k=name]','另一台手机');
  await page.keyboard.press('Tab');
  await page.waitForFunction(()=>!document.querySelector('#acceptRows').disabled);
  await finishRequest();
  assert.equal(await val('[data-k=price]'),'2288');
  assert.equal(await count('[data-k=charge_w]'),0);
  await click('#clearRows');
  await addPhone('红米 K70 至尊版 12+256 ¥2299\n电池 5000mAh 5500mAh');
  await query('ok');
  assert.equal(await val('[data-k=battery_mah]'),'');
  await click('#clearRows');
  await addPhone('红米 K70 至尊版 ¥2299');
  await fill('[data-k=m1]','4');
  await query('ok');
  assert.equal(await val('[data-k=m1]'),'4');
  assert.equal(await val('[data-k=price]'),'2299');
  await click('#clearRows');
  await addPhone();
  network='late';
  const delayedRequest=page.waitForRequest('https://www.mi.com/prod/redmi-k70-ultra/specs');
  await click('#autoOfficial');await delayedRequest;
  await click('#autoOfficial');
  await finishRequest();
  await page.waitForFunction(()=>!document.querySelector('#acceptRows').disabled);
  assert.equal(await count('[data-k=charge_w]'),0);
  await click('#clearRows');
  const verifyRegions=await page.evaluate(()=>{
    const record=OfficialSpecs.match('红米 K70 至尊版');
    return ['<main>120W + 5500mAh</main><aside>5000mAh</aside>',
      '<main>120W</main><aside>5500mAh</aside>', '<main>120W</main><main>5500mAh</main>',
      '<main>120W<em hidden>5500mAh</em></main>', '<main><h1>Redmi K70 Pro</h1>120W + 5500mAh</main>',
      '<main>120W<script>5500mAh</script><img src="https://tracker.example.org/"></main>'].map(html=>{
      const t=document.createElement('template');
      t.innerHTML='<title>Redmi K70 至尊版</title>'+html;
      return OfficialSpecs.confirmPage(record,t.content);
    });
  });
  assert.deepEqual(verifyRegions,[true,false,false,false,false,false]);
  await page.selectOption('#caseSel','gpu');
  const gpuRows=page.locator('#report table.score tr');
  const vram=async name=>gpuRows.filter({hasText:name}).locator('td').nth(2).innerText();
  const pending=async()=> (await val('#tomlItems')).includes('quote_pending = true');
  assert.ok(await pending());
  assert.equal(await gpuRows.filter({hasText:'技嘉'}).count(),0);
  assert.match(await gpuRows.nth(1).innerText(),/万丽/);
  await click('[data-size="8"]');
  assert.equal(await val('.item[data-id="F"] .i-price'),'');
  await fill('.item[data-id="F"] .i-price','3999');
  await click('[data-size="16"]');
  assert.equal(await val('.item[data-id="F"] .i-price'),'');
  await fill('.item[data-id="F"] .i-price','4899');
  assert.ok(await pending());
  await click('[data-confirm-price]');
  assert.ok(!await pending());
  assert.match(await vram('技嘉'),/16 GB\s*得分 3\.00/);
  assert.match(await vram('万丽'),/8 GB\s*得分 0\.00/);
  assert.match(await page.locator('#mdBox').textContent(),/8 GB（得分 0\.00）/);
  await fill('.item[data-id="F"] .i-price','4799');
  await page.keyboard.press('Control+Enter');
  assert.ok(await pending());
  assert.equal(await gpuRows.filter({hasText:'技嘉'}).count(),0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:840}});
    await test(page,process.argv[2]?resolve(process.argv[2]):join(__dirname,'specpick.html'));
    console.log('OK Chromium · 价格、查型号、官网复核与冲突处理、网页、预览、来源、追加、撤销、单文件、移动端');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
