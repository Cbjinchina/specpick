/* 模拟网络返回，测试目录外入口、失联处理、非可信资料和同页推荐价隔离。 */
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
    p.setDefaultTimeout(6000);
    const url='https://www.oppo.com/cn/smartphones/series-find-x/find-x7/specs/';
    const errors=[], requests=[];
    let mode='wrong';
    p.on('pageerror',err=>errors.push(err.message));
    const body='入网型号：PHZ110 运行内存容量 + 机身存储容量 12GB+256GB，16GB+512GB 运行内存 LPDDR5X 显示 尺寸 6.78 英寸（对角线） 典型容量：2500 mAh（双电芯串联设计，等效于 5000 mAh）';
    await p.route('**/*',r=>{
      const req=r.request();
      if(req.url()==='http://localhost/') return r.fulfill({path:path.join(__dirname,'specpick.html'),contentType:'text/html'});
      requests.push([req.url(),req.headers().referer,req.headers().cookie,req.postData()]);
      if(mode==='off'||req.url()!==url) return r.abort();
      return r.fulfill({headers:{'access-control-allow-origin':'*'},body:
        '<title>OPPO Find X7 产品参数 | OPPO 官方网站</title><div id="ch-product-param">'+
        (mode==='wrong'?body.replace('PHZ110','PKB110'):body)+'</div><script>window.injected=true</script>'});
    });
    await p.goto('http://localhost/');
    await p.addStyleTag({content:'*{transition:none!important;scroll-behavior:auto!important}'});
    await p.click('[data-pane=products]');
    await p.click('[data-q="OPPO Find X7 PHZ110 12+256"]');
    await p.click('[data-extra-model]');
    await p.fill('#draftBudget','3999');
    await p.fill('[data-k=price]','2799');
    assert.equal(requests.length,0);
    const verify=async m=>{
      mode=m;await p.click('[data-proof=spec] [data-read=online]');
      await p.waitForFunction(()=>!document.querySelector('[data-feedback]').textContent.includes('正在核对'));
    };
    await verify('wrong');
    assert.match(await p.textContent('[data-feedback]'),/不符/);
    assert.equal(await p.locator('[data-accept-proof]').count(),0);
    await verify('off');
    assert.match(await p.textContent('[data-feedback]'),/证书、跨域/);
    await verify('ok');
    await p.click('[data-accept-proof]');
    assert.equal(await p.inputValue('[data-k=battery_mah]'),'5000');
    assert.equal(await p.inputValue('[data-k=price]'),'2799');
    assert.equal(await p.inputValue('[data-k=storage_gb]'),'256');
    assert.match(await p.textContent('.checks'),/优先参考 · 官网在线复核/);
    assert.equal(await p.evaluate(()=>window.injected),undefined);
    assert.ok(await p.evaluate(()=>document.querySelector('.draft-item').scrollWidth<=document.querySelector('.draft-item').clientWidth+1));
    await p.fill('[data-k=storage_gb]','512');
    await p.click('#acceptRows');
    assert.match(await p.textContent('#draftError'),/不一致/);
    await p.fill('[data-k=storage_gb]','256');
    await p.fill('[data-k=name]','OPPO Find X7 Ultra PHZ110 12+256');
    await p.click('#acceptRows');
    assert.match(await p.textContent('#draftError'),/型号已变更/);
    await p.click('#clearRows');
    await p.click('[data-panel=paste]');
    await p.fill('#pasteText','OPPO Find X7 PHZ110 12+256 ¥2299\n电池 4800mAh');
    await p.click('#btnPasteGo');
    await p.click('[data-proof=spec] summary');
    await p.fill('[data-excerpt]','Find X7\n'+body);
    await p.click('[data-read=text]');
    await p.click('[data-accept-proof]');
    assert.equal(await p.inputValue('[data-k=battery_mah]'),'4800');
    assert.equal(await p.inputValue('[data-k=screen_inch]'),'6.78');
    assert.doesNotMatch(await p.textContent('.checks'),/优先参考/);
    await p.fill('#draftBudget','3000');
    await p.click('#acceptRows');
    assert.match(await p.textContent('#draftError'),/差异/);
    await p.click('[data-resolve=keep]');
    assert.equal(await p.inputValue('[data-k=battery_mah]'),'4800');
    await p.click('#clearRows');
    await p.click('[data-panel=page]');
    // 京东遇到的场景：主商品仅有参数，第一条人民币报价属于看了又看的另一型号。
    const sample='<h1>华硕 DUAL-RTX5060-O8G</h1><table><tr><th>显存</th><td>8GB</td></tr><tr><th>重量</th><td>500g</td></tr></table>'+
      '<aside>看了又看 RTX5060TI-O8G <span class="takePrice"><em>¥</em><i>4299.00</i></span></aside>';
    await p.setInputFiles('#pageFile',{name:'related.html',mimeType:'text/html',buffer:Buffer.from(sample)});
    assert.equal(await p.inputValue('[data-k=price]'),'');
    assert.deepEqual(requests,Array(3).fill([url,undefined,undefined,null]));
    assert.deepEqual(errors,[]);
    console.log('OK · 360px 目录外查询、匿名请求、错型号、失联、容量和证据冲突、推荐价隔离（模拟）');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
