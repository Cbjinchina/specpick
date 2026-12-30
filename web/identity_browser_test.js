// 回放存档标题与价格，模拟 OCR 返回值，不测图片识别率。
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const rows=require('../tests/ocr/prices-2026-12-30.json').auto.rows;
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.route('**/*',r=>r.request().url()==='http://localhost/'?
      r.fulfill({path:__dirname+'/specpick.html',contentType:'text/html'}):r.abort());
    await page.goto('http://localhost/');
    const texts=[26,38].map(i=>rows[i-1].name+'\n¥'+rows[i-1].price).concat(
      ['技嘉 GIGABYTE RTX 5060 8GB','技嘉 华硕 RTX 5060 8GB','华硕 RTX 5060 RTX 5070 8GB',
       '微星 RTX 5060 8GB'].map(x=>x+'\n¥2999'));
    await page.evaluate(texts=>{
      LocalOCR.recognize=async (file,progress,layout,stop,{onBatch})=>{
        const cards=texts.map(text=>({text}));
        onBatch(cards,0);
        return {cards,count:cards.length};
      };
    },texts);
    await page.click('[data-pane=products]');
    await page.click('[data-panel=image]');
    await page.setInputFiles('#localShot',{name:'mock.png',mimeType:'image/png',buffer:Buffer.from('mock')});
    await page.click('#readShot');
    for(const box of await page.locator('.draft-item input[type=checkbox]').all()) await box.check();
    await page.selectOption('#importMode','new');
    await page.fill('#draftBudget','5000');
    page.on('dialog',d=>d.accept());
    await page.click('#acceptRows');
    const scores=page.locator('#report table.score');
    await scores.filter({hasText:'GIGABYTE'}).waitFor();
    assert.match(await scores.innerText(),/微星/);
    assert.doesNotMatch(await scores.innerText(),/BRME|铭栖|华硕/);
    assert.equal((await page.inputValue('#tomlItems')).match(/quote_pending = true/g)?.length,4);
    const confirmItem=i=>page.click('[data-confirm-price][data-i="'+i+'"]');
    await confirmItem(3);
    await confirmItem(4);
    assert.doesNotMatch(await scores.innerText(),/华硕/);
    await page.fill('.i-name[data-i="0"]','电竞叛客 RTX 5060 X2W OC 8GB');
    await confirmItem(0);
    await scores.filter({hasText:'电竞叛客'}).waitFor();
    console.log('OK 误识待核实、别名、品牌与型号冲突、改名确认');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
