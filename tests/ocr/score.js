'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');

const compact=s=>s.normalize('NFKC').replace(/\s+/g,'').toUpperCase();
function modelMatch(title,gpu){
  if(!title) return false;
  const text=compact(title);
  const chips=[...title.normalize('NFKC').toUpperCase()
    .matchAll(/(?<!\d)(\d{4})(?!\d)(?:\s*(TI))?/g)].map(m=>m[1]+(m[2]||''));
  if(!text.includes(compact(gpu.brand)) || !chips.includes(compact(gpu.chip))) return false;
  // 同一标题列出多个芯片、Ti 或 SUPER 后缀时，不能仅凭包含数字算命中。
  if(new Set(chips).size!==1 || text.includes('SUPER')) return false;
  return !gpu.series || text.includes(compact(gpu.series));
}

function evaluate(rows,truth){
  const prices=truth.prices.flat();
  assert.ok(rows.length<=prices.length);
  const stats={};
  const failures=[];
  function record(key,ok,id,want,got,detail=true){
    const metric=stats[key]??={correct:0,total:0};
    metric.total++;
    if(ok) metric.correct++;
    else if(detail) failures.push({id,field:key,want,got:got??null});
  }
  // 先按标注位置对齐，再判断读数。漏读时保留分母，不向前移动其余卡片。
  prices.forEach((price,i)=>{
    const row=rows[i],id=i+1;
    if(price===null){
      record('无价留空',!!row && row.price===null,id,null,row?.price);
    }else{
      record('标价',row?.price===price,id,price,row?.price);
      if(row?.price!=null) record('已填标价',row.price===price,id,price,row.price,false);
    }
    const gpu=truth.gpu[id];
    if(!gpu) return;
    const modelOK=modelMatch(row?.name,gpu);
    record('显卡型号关键字',modelOK,id,
      [gpu.brand,gpu.chip,gpu.series].filter(Boolean).join(' '),row?.name);
    if(gpu.gb.length===1){
      record('单版本显存',row?.gb===gpu.gb[0],id,gpu.gb[0],row?.gb);
      if(price!=null) record('型号、显存、标价同时正确',
        modelOK && row?.gb===gpu.gb[0] && row?.price===price,id,null,null,false);
      if(row?.gb!=null) record('已填显存',row.gb===gpu.gb[0],id,gpu.gb[0],row.gb,false);
    }else{
      // OCR 读不到整行或只读出一个版本，都不能算作主动发现歧义。
      const sizes=new Set([...String(row?.name||'').matchAll(/(?<![\d.])(\d{1,2})\s*GB?(?![a-z])/gi)].map(m=>Number(m[1])));
      const ok=row?.blocked && row.gb===null && row.official===null &&
        sizes.size===gpu.gb.length && gpu.gb.every(v=>sizes.has(v));
      record('多版本拦截',ok,id,gpu.gb,row);
    }
  });
  return {cards:prices.length,processed:rows.filter(Boolean).length,stats,failures};
}

function score(data,truth){
  assert.equal(data.sha256,truth.sha256,'截图与标注不对应');
  const groups=truth.batches||[];
  if(groups.length) assert.equal(groups.length*12,truth.prices.flat().length);
  assert.equal(data.batches.length,groups.length);
  assert.equal(data.auto.detected,truth.prices.flat().length,'自动分栏数量不符，需先核对卡片位置');
  for(const part of data.batches) assert.equal(part.detected,12,'分批卡片数量不符');
  const batches=data.batches.flatMap(part=>{
    assert.ok(part.rows.length<=12);
    return Array.from({length:12},(_,i)=>part.rows[i]??null);
  });
  const prefix=data.auto.rows.length;
  const prefixTruth={...truth,prices:truth.prices.flat().slice(0,prefix)};
  const reports={auto:evaluate(data.auto.rows,truth),autoRead:evaluate(data.auto.rows,prefixTruth)};
  if(groups.length) reports.batches=evaluate(batches,truth);
  return reports;
}

if(require.main===module){
  const [file,labels=path.join(__dirname,'jd-gpu.json')]=process.argv.slice(2);
  const read=name=>JSON.parse(fs.readFileSync(name,'utf8'));
  const result=score(read(file),read(labels));
  for(const [mode,report] of Object.entries(result)){
    console.log('\n'+mode+'  读入 '+report.processed+'/'+report.cards);
    for(const [key,{correct,total}] of Object.entries(report.stats)){
      console.log('  '+key+'  '+correct+'/'+total+'  '+(100*correct/total).toFixed(1)+'%');
    }
    if(mode!=='auto'){
      for(const f of report.failures) console.log('  #'+f.id+' '+f.field+' '+JSON.stringify(f.want)+' → '+JSON.stringify(f.got));
    }
  }
}
module.exports={score,evaluate,modelMatch};
