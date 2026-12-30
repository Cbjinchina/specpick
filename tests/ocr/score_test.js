'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {score,evaluate,modelMatch}=require('./score');
const truth=require('./jd-gpu.json');
const one=(gpu,price=4899)=>({prices:[[price]],gpu:gpu?{1:gpu}:{}});
const single=truth.gpu[2],mixed=truth.gpu[5];
const dual={name:'技嘉 GIGABYTE RTX 5060 Ti 16G 8G显卡',price:4899,gb:null,blocked:true,official:null};

test('同型号允许换行，品牌、Ti、系列必须一致',()=>{
  assert.ok(modelMatch('七彩虹 RTX 5060 Ultra W\nOC 8G',single));
  assert.ok(modelMatch('七彩虹 5060 Ti 16G Ultra W DUO OC',truth.gpu[1]));
  assert.ok(modelMatch('七彩虹 5060 8G Ultra W OC',single));
  for(const name of ['七彩虹 5060Ti Ultra W OC','七彩虹 5060 Super Ultra W OC',
    '七彩虹 5060/5060Ti Ultra W OC','七彩虹 15060 Ultra W OC','七彩虹 5060 战斧','其他 5060 Ultra W OC']){
    assert.equal(modelMatch(name,single),false);
  }
});
test('跳过与填错都算失误，另报已填准确率，未报价不能填 0',()=>{
  const rows=[{price:5221.11},{price:null},{price:6299},{price:0},{price:null}];
  const out=evaluate(rows,{prices:[[5221.11,5209,7332.22,null,null,4799]],gpu:{}});
  assert.deepEqual(out.stats,{'标价':{correct:1,total:4},'已填标价':{correct:1,total:2},
    '无价留空':{correct:1,total:2}});
  assert.deepEqual(out.failures.map(f=>f.id),[2,3,4,6]);
});
test('仅有标题关键字不能当作结构化显存',()=>{
  const out=evaluate([{name:'七彩虹 5060 Ultra W OC 8G',gb:null}],one(single));
  assert.equal(out.stats['单版本显存'].correct,0);
  assert.equal(out.stats['显卡型号关键字'].correct,1);
});
test('多版本需保留两容量、未填显存、触发核价且无单款官网匹配',()=>{
  const result=row=>evaluate([row],one(mixed)).stats['多版本拦截'].correct;
  assert.equal(result(dual),1);
  for(const change of [{gb:16},{blocked:false},{official:'16G'},{name:'技嘉 RTX 5060 Ti 16G'}]){
    assert.equal(result({...dual,...change}),0);
  }
  assert.equal(result(null),0);
});
test('分批中断不应让下一批错位，自动分栏不符时拒绝打分',()=>{
  const data={sha256:truth.sha256,auto:{detected:48,rows:[{price:7299}]},
    batches:truth.prices.filter((_,i)=>i%2===0).map(row=>({detected:12,rows:[{price:row[0]}]}))};
  const out=score(data,truth);
  assert.deepEqual(out.batches.stats['已填标价'],{correct:3,total:3});
  assert.deepEqual(out.auto.stats['标价'],{correct:1,total:47});
  assert.deepEqual(out.autoRead.stats['标价'],{correct:1,total:1});
  assert.throws(()=>score({...data,sha256:'missing'},truth));
  assert.throws(()=>score({...data,auto:{detected:47,rows:[]}},truth));
});
test('标注绑定仓库原图，48 个价格位置含 1 个预约位，显卡位置不越界',()=>{
  const bytes=require('node:fs').readFileSync(require('node:path').resolve(__dirname,truth.image));
  assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),truth.sha256);
  assert.equal(truth.prices.length,8);
  assert.ok(truth.prices.every(row=>row.length===6));
  assert.equal(truth.prices.flat().filter(p=>p===null).length,1);
  for(const [id,gpu] of Object.entries(truth.gpu)){
    assert.ok(+id>0 && +id<=48 && gpu.gb.length>0);
  }
});
test('其他分栏图可不设分批裁剪，不报告虚构的分批结果',()=>{
  const fixture={sha256:'x',prices:[[42,null]],gpu:{}};
  const result=score({sha256:'x',auto:{detected:2,rows:[{price:42},{price:null}]},batches:[]},fixture);
  assert.ok(!('batches' in result));
  assert.equal(result.auto.stats['无价留空'].correct,1);
});
for(const [label,baseline] of [['基线',require('./baseline.json')],['复测',require('./measured-2026-12-30.json')]]){
  test(label+'标题重放需保留原有正确显存，混合版本不得误补',()=>{
    const result=score(baseline,truth);
    if(label==='复测') assert.equal(result.auto.processed,result.auto.cards);
    assert.equal(result.batches.processed,result.batches.cards);
    const parser=require('../../web/paste.js');
    const official=require('../../web/official.js');
    const engine=require('../../web/engine.js');
    for(const rows of [baseline.auto.rows,baseline.batches.flatMap(part=>part.rows)]){
      rows.forEach((row,index)=>{
        const gpu=truth.gpu[index+1];
        if(!gpu) return;
        const {specs,warnings}=parser.extract(row.name);
        if(gpu.gb.length>1){
          assert.equal(specs.vram_gb,undefined);
          assert.equal(official.match(row.name),null);
          assert.ok(engine.quoteIssue(row) || warnings.some(w=>w.includes('多个显存版本')));
        }else if(row.gb===gpu.gb[0] || specs.vram_gb!=null){
          assert.equal(specs.vram_gb,gpu.gb[0],row.name);
        }
      });
    }
  });
}
test('同一张卡三项都正确才算命中，不能跨商品拼接',()=>{
  const right={name:'七彩虹 5060 Ultra W OC 8G',price:4799,gb:8};
  const rate=row=>evaluate([row],one(single,4799)).stats['型号、显存、标价同时正确'].correct;
  assert.equal(rate(right),1);
  for(const patch of [{gb:null},{price:4199},{name:'七彩虹 5060 Ti Ultra W OC 8G'}]){
    assert.equal(rate({...right,...patch}),0);
  }
});

test('省略 RTX 时按品牌、芯片和板卡系列判断，显存不能当运行内存或克重',()=>{
  const parser=require('../../web/paste.js');
  for(const [name,gb] of [['七彩虹 5060 Ti 16G Ultra W DUO OC',16],['七彩虹5060 战斧 DUO 8GB',8],
    ['七彩虹5060 Ultra W OC 8g',8],['七彩虹5060战斧豪华版8G',8],['技嘉 4070Ti GAMING OC 12 GB',12],['VRAM 8GB',8]]){
    assert.deepEqual(parser.extract(name).specs,{vram_gb:gb},name);
  }
  for(const name of ['荣耀 5060mAh 8GB','七彩虹 5060 笔记本 8GB','华硕 RTX 5060 整机 32GB','技嘉 RTX5060 主机 16GB','七彩虹 5060 Ultra W OC 8GB RAM','七彩虹 5060 Ultra W OC 16GB DDR5']){
    assert.equal(parser.extract(name).specs.vram_gb,undefined,name);
  }
  assert.deepEqual(parser.extract('笔记本 RTX 5060 8GB GDDR7 32GB RAM 1TB SSD').specs,
    {ram_gb:32,storage_gb:1024,vram_gb:8});
  assert.deepEqual(parser.extract('笔记本 RTX 5060 16G+512G').specs,{ram_gb:16,storage_gb:512});
  for(const name of ['七彩虹5060 战斧 DUO 8GB/16GB','技嘉 RTX5060Ti 8/16GB','RTX5060Ti 8G+16G']){
    const r=parser.extract(name);
    assert.deepEqual(r.specs,{},name);
    assert.ok(r.warnings.some(w=>w.includes('多个显存版本')));
  }
});
test('仅在板卡 OCR 上下文尝试纠错，保留原文、标价和冲突',()=>{
  const parser=require('../../web/paste.js');
  for(const [raw,expected] of [['七彩虹5060 战荐 DUO 8GB','战斧 DUO'],['万丽 GeForce RTX 50600C8 GB GDDR7','5060 OC 8 GB']]){
    const src=raw+'\n¥4899';
    const r=parser.cardRow(src,1,1);
    assert.ok(r.name.includes(expected));
    assert.equal(r.evidence,src);
    assert.ok(r.warnings.some(w=>w.includes('纠正')));
    assert.equal(r.price,4899);
    assert.equal(parser.parse(src).rows[0].name,raw);
  }
  assert.ok(parser.cardRow('七彩虹5060 战着 DUO 8GB 16GB\n¥4888',1,1).warnings.some(w=>w.includes('多个显存版本')));
});
test('重读只补同卡标题，显存冲突、不同芯片及新报价都不能混入',()=>{
  const p=require('../../web/paste.js');
  const raw='+£#2215060 Ultra W OC 8G\n¥4799.00';
  const retry='七彩虹5060 Ultra W OC 8G';
  const row=p.cardRow(raw,1,8,retry);
  assert.equal(row.name,retry);
  assert.ok(row.evidence.includes(raw));
  assert.equal(row.price,4799);
  for(const other of ['七彩虹5070 Ultra W OC 8G','七彩虹5060 Ti Ultra W OC 8G','七彩虹5060 Ultra W OC 16G',retry+'\n¥3599']){
    const bad=p.cardRow(raw,1,8,other);
    assert.equal(bad.name,'');
    assert.equal(bad.price,4799);
  }
  assert.equal(p.cardRow(raw+'\n¥3699',1,8,retry).price,null);
  assert.equal(p.cardRow('技嘉 RTX 5060 Ti 16G 8G\n¥4899',1,5,retry).specs.vram_gb,undefined);
});
