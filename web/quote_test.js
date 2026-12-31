// 合成读数，只验证报价归属与待核价逻辑，不测 OCR 准确率。
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('./paste');
const scan=text=>P.scanRows([{number:1,text}],true);
const card=(text,reads=[])=>P.cardRow(text,1,1,'',reads);
const phone='红米 K70 12+256';
const laptop='联想 小新 Pro 16 16+512';
const buds='索尼 WF-1000XM5 耳机';

for(const [name,a,b] of [
  ['红米 K70','12+256','16+512'],
  ['联想 小新 Pro 16','16+512','32+1TB'],
  ['AirPods 4','标准版','主动降噪版'],
  ['技嘉 RTX 5060 Ti','8GB','16GB']
]){
  test(name+' · 逐行报价只绑定本行配置，同一个共享价不分配',()=>{
    const rows=scan(name+'\n'+a+' ¥2499\n'+b+' ¥3199');
    assert.deepEqual(rows.map(r=>[r.name,r.price]),[[name+' '+a,2499],[name+' '+b,3199]]);
    assert.equal(rows[1].evidence,'图 1\n'+name+'\n'+b+' ¥3199');
    assert.equal(rows[0].raw.price,'¥2499');
    const mixed=name+'\n'+a+'\n'+b+'\n¥2499';
    for(const row of [card(mixed),...scan(mixed)]){
      assert.equal(row.price,null);
      assert.ok(row.quoteNote);
      assert.ok(row.evidence.includes('2499'));
    }
  });
}
for(const [title,terms] of [
  [phone,'券后价 ¥1999'],[phone,'满2000减300\n¥1999'],[laptop,'会员专享\n¥4299'],
  [laptop,'国补后到手价 ¥4299'],[buds,'¥899\n起'],[buds,'每期\n¥89'],
  [phone,'定金 ¥99'],[phone,'¥2399–¥2599'],[buds,'¥399\n以旧换新'],
  [laptop,'原价\n¥5999'],[phone,'¥2999\n¥1999']
]){
  test(terms.replace(/\n/g,' ')+' · 两条识别路径保留原文，金额留空',()=>{
    const text=title+'\n'+terms;
    const rows=scan(text);
    assert.equal(rows.length,1);
    for(const r of [card(text),...rows]){
      assert.equal(r.price,null);
      assert.equal(r.raw.price,undefined);
      assert.ok(r.quoteNote && r.ambiguousPrice);
      assert.ok(r.evidence.includes(terms));
    }
  });
}
test('跨商品、跨版本的重读不得补价，纯金额重读不能解除原条件',()=>{
  for(const [a,b] of [
    [buds,'索尼 WF-1000XM4 耳机'],[laptop,'联想 小新 Pro 14 16+512'],
    ['华硕 RTX 5060 8G','技嘉 RTX 5060 8G'],['AirPods 4 标准版','AirPods 4 降噪版'],
    ['MacBook Air M3 16+512','MacBook Air M4 16+512'],[phone,'华为 P60 12+256']
  ]){
    const r=card(a+'\n#2399',[b+'\n¥2399']);
    assert.equal(r.price,null,b);
    assert.ok(r.ambiguousPrice,b);
  }
  assert.equal(card(phone+'\n券后\n#2399',['¥2399']).price,null);
  assert.equal(card('红米 K70 至尊版 12+256\n#2399',['Redmi K70 Ultra 12+256\n¥2399']).price,2399);
});
test('同卡混排或连续标题不借价。两条独立、有价格的商品各自保留',()=>{
  const mixed=phone+'\n'+buds+'\n¥899';
  assert.equal(card(mixed).price,null);
  assert.deepEqual(scan(mixed).map(r=>r.price),[null,null]);
  assert.equal(card(phone+'\n¥2399\n'+buds).price,null);
  assert.deepEqual(scan(phone+' ¥2399\n'+buds+' ¥899').map(r=>r.price),[2399,899]);
  assert.equal(card(buds+' ¥899.90').price,899.9);
  assert.equal(card('联想 笔记本 RTX 5060 8GB GDDR7 32GB RAM 1TB SSD\n¥4999').price,4999);
});
test('标题中的容量、版本及字段需一致，不能只改名称沿用旧参数',()=>{
  const f=P.fieldsFor([{specs:{ram_gb:16,storage_gb:1024}}]);
  assert.ok(P.selectionIssue({name:phone,ram_gb:'16',storage_gb:'256'},f));
  assert.ok(P.selectionIssue({name:'AirPods 4 标准版/降噪版'},f));
  assert.ok(P.selectionIssue({name:'iPhone 16 128/256GB'},f));
  assert.equal(P.selectionIssue({name:'小新 Pro 16 16+1TB',ram_gb:'16',storage_gb:'1024'},f),'');
});
test('手动核价只作为核对记录，不能凭同一次填写变成多处一致',()=>{
  const S=require('./sources');
  const item={name:phone,price:2399,ram_gb:'12',storage_gb:'256'};
  const link='https://shop.example.org/device/123';
  const proof=S.quoteFact(item,P.fieldsFor([{specs:item}]),'cny',link+'?private=1#details');
  assert.equal(proof.url,link);
  assert.match(proof.raw,/2399.*12\+256/);
  assert.equal(S.summarize([proof],'price',2399).status,'手动录入');
  const source={key:'price',source:'本机截图 1',value:'2399'};
  assert.equal(S.summarize([source,proof],'price',2399).status,'单一来源');
  assert.equal(S.summarize([{...source,value:'2199'},proof],'price',2399).status,'资料冲突');
});
test('资格要求和分期文字在金额之后或隔空行时也拦截',()=>{
  for(const term of ['需领券','限 PLUS 会员','享国补','需以旧换新','满减优惠','限新用户','限时抢购','起拍']){
    for(const gap of ['\n','\n\n']){
      const text=phone+'\n¥2199'+gap+term;
      const rows=scan(text);
      assert.equal(rows.length,1,text);
      assert.equal(rows[0].price,null,text);
      assert.ok(rows[0].quoteNote && rows[0].evidence.includes(term));
      assert.equal(card(text).price,null,text);
    }
  }
  const between=scan(phone+'\n¥1999\n需领券\n'+buds+'\n¥899');
  assert.deepEqual(between.map(r=>r.price),[null,null]);
  assert.equal(scan(phone+'\n12期免息\n¥1999')[0].price,1999);
});
test('不能把断开的金额、期数或字母误识当成极低价格',()=>{
  for(const value of ['¥2 399','¥1O99','¥899×12']){
    const text=phone+'\n'+value;
    assert.equal(scan(text)[0].price,null,value);
    assert.equal(card(text).price,null,value);
  }
  assert.equal(scan(phone+' ¥1999 120Hz')[0].price,1999);
});
test('耳机接口与显卡品牌冲突时保留核实要求，别名可合并',()=>{
  const text='AirPods Pro 2 USB-C / Lightning\n¥1599';
  assert.equal(card(text).price,null);
  assert.equal(scan(text)[0].price,null);
  assert.equal(card('AirPods Pro 2 USB-C Type-C\n¥1599').price,1599);
  assert.ok(scan('铭栖RTX3050 6GB GDDR6 LP\n¥1909')[0].quoteNote.includes('身份待核实'));
  assert.equal(scan('技嘉 GIGABYTE RTX 5060 8G\n¥2999')[0].quoteNote,undefined);
});
