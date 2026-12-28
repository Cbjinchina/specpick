'use strict';
/* 四种输入共用临时核对表。确认前不写入对比，刷新后不保留原图和原文。 */
function setupIntake({$, esc, readPrice, current, apply, today, showProducts}) {
  const all = q => Array.from(document.querySelectorAll(q));
  const note = (msg, warn=false)=>{
    $('#pasteNote').textContent=msg;
    $('#pasteNote').classList.toggle('warn',warn);
  };
  function panel(name) {
    showProducts();
    all('[data-panel]').forEach(b=>{
      const on=b.dataset.panel===name;
      b.setAttribute('aria-pressed',String(on));
      $('#'+b.dataset.panel+'Panel').hidden=!on;
    });
    note('');
  }
  all('[data-panel]').forEach(b=>b.onclick=()=>panel(b.dataset.panel));
  let rows=[], fields=[], extraFields=[], selectedMode='', base='';
  const newMode=()=>$('#importMode').value==='new';
  const message=m=>$('#draftError').textContent=m;
  function collect(){
    all('.draft-item').forEach((card,i)=>{
      const row=rows[i];
      row.checked=card.querySelector('input[type=checkbox]').checked;
      card.querySelectorAll('input[data-k]').forEach(input=>{
        const key=input.dataset.k;
        if(key==='name' || key==='price') row[key]=input.value.trim();
        else row.edits[selectedMode][key]=input.value.trim();
      });
    });
  }
  function autoFields(){
    const list=PasteParser.fieldsFor(rows);
    for(const f of extraFields){
      if(!list.some(g=>g.key===f.key)) list.push(f);
    }
    return list;
  }
  function lookupControl(model){
    return model?'<button class="mini" type="button" data-lookup>联网查缺项 · '+esc(model.name)+'</button><div class="small" role="status"></div>':'';
  }
  function draw(){
    message('');
    $('#draft').hidden=!rows.length;
    $('#draftRows').replaceChildren();
    if(!rows.length) return;
    selectedMode=$('#importMode').value;
    const state=current();
    fields=newMode()?autoFields():state.fields;
    if(newMode() && !fields.length) fields=[{key:'m1',label:'综合评分（1-5）',type:'number',min:1,max:5,weight:3,direction:'higher'}];
    base=JSON.stringify([state.caseId,state.priceUnit,state.fields]);
    $('#draftBudgetLabel').hidden=!newMode();
    $('#modeHint').textContent=newMode()?'新建会替换当前对比，保留回访。缺价商品暂不参加推荐。':
      '保留已有商品和条件，只写入表中显示的指标。请核对单位。';
    $('#draftCount').textContent='待核对 · '+rows.length+' 件';
    const unit=(!newMode() && state.priceUnit==='vp')?'点券':'¥';
    $('#draftRows').innerHTML=rows.map((r,i)=>{
      const match=fields.some(f=>PasteParser.project(r,f)!=null);
      const mismatch=!newMode() && !match && Object.keys(r.specs).length
        ? '当前比较项与识别到的规格不匹配。可改为新建对比，或按现有指标补填。' : '';
      const controls=fields.map(f=>{
        const value=r.edits[selectedMode][f.key] ?? PasteParser.project(r,f) ?? '';
        return '<label>'+esc(f.label)+'<input data-k="'+esc(f.key)+'" value="'+esc(value)+'" placeholder="待补"></label>';
      }).join('');
      const versions=(r.variants||[]).map((v,j)=>'<button type="button" class="mini" data-variant="'+j+'">'+v.ram+' + '+v.storage+' GB</button>').join('');
      const choose=versions && fields.some(f=>f.key==='storage_gb') && fields.some(f=>f.key==='ram_gb');
      const model=!r.variants && !r.supplement && ProductSources.matchTitle(r.name);
      const source = r.url ? '<a target="_blank" rel="noopener noreferrer" href="'+esc(r.url)+'">'+esc(r.source)+' ↗</a>' : esc(r.source);
      return '<div class="draft-item"><div class="name-price">'+
        '<input type="checkbox" aria-label="选择第 '+(i+1)+' 件" '+(r.checked?'checked':'')+'>'+
        '<input data-k="name" aria-label="名称 '+(i+1)+'" value="'+esc(r.name)+'">'+
        '<input data-k="price" inputmode="decimal" aria-label="价格 '+(i+1)+' '+unit+'" placeholder="'+unit+' 到手价" value="'+esc(r.price)+'"></div>'+
        (choose?'<div class="capture-line"><span class="small">按版本填写</span>'+versions+'<button class="mini" type="button" data-copy>再比一个版本</button></div>':'')+
        '<div class="spec-grid">'+controls+'</div><div class="small review-warn">'+esc([...r.warnings,mismatch].filter(Boolean).join(' · '))+'</div>'+
        '<div class="model-fill">'+lookupControl(model)+'</div>'+
        (r.supplement?'<div class="origin"><a href="'+esc(r.supplement)+'" target="_blank" rel="noopener noreferrer">查看补充规格来源 ↗</a></div>':'')+
        '<details><summary>查看原文与来源</summary><div class="origin">'+source+' · '+today()+'</div><pre>'+esc(r.evidence)+'</pre></details></div>';
    }).join('');
  }
  // 查询只发送索引中的公开型号路径。每次确认都重新核对表单，避免异步回包盖掉编辑。
  function compatible(variants,edits,specs){
    const ram=edits.ram_gb??specs.ram_gb, storage=edits.storage_gb??specs.storage_gb;
    return !variants.length || variants.some(v=>
      (!ram || Number(ram)===v.ram) && (!storage || Number(storage)===v.storage));
  }
  async function supplement(card,row,button){
    const status=button.nextElementSibling;
    const name=()=>card.querySelector('[data-k=name]').value.trim();
    const model=ProductSources.matchTitle(row.name);
    if(!model || name()!==row.name){
      collect();draw();note('商品名已更新，请重新核对匹配型号。');return;
    }
    const original=name();
    button.disabled=true;
    status.textContent='正在读取第三方规格…';
    let data;
    try{ data=await ProductSources.lookup(model); }
    catch{
      status.textContent='暂时无法核实该型号，已保留原有内容。可稍后重试或手填。';
      button.disabled=false;return;
    }
    function review(){
      if(!button.isConnected) return;
      collect();
      if(name()!==original){
        draw();note('商品名已变更，请重新选择型号。');return;
      }
      const edits=row.edits[selectedMode];
      if(!compatible(data.variants,edits,row.specs)){
        status.textContent='该资料未列出当前容量组合，请核对版本。未填入任何参数。';
        button.disabled=false;return;
      }
      const additions={}, writes={}, lines=[], conflicts=[];
      const targets=newMode()?PasteParser.fieldsFor([data]):fields;
      for(const field of targets){
        const k=field.key;
        if(k==='ram_gb'||k==='storage_gb') continue;
        const value=PasteParser.project(data,field);
        if(value==null) continue;
        const before=edits[k]??PasteParser.project(row,field);
        if(before!=null && String(before).trim()!==''){
          if(String(before)!==String(value)) conflicts.push(field.label+' 原值 '+before+'，资料 '+value);
          continue;
        }
        // 原行中已有的参数即使被手动清空，也不再从网络恢复。
        if(PasteParser.project(row,field)!=null) continue;
        if(newMode()) additions[k]=value;
        writes[k]=String(value);
        lines.push(field.label+' '+value);
      }
      status.textContent=[...conflicts.map(x=>'保留原值 · '+x),
        lines.length?'可补充 '+lines.join('、'):'没有可补充的缺项',
        'GSMArena 快照可能与国行有差异，请核对版本。'].join('。');
      const link=document.createElement('a');
      link.href=data.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='查看来源 ↗';
      status.append(' ',link);
      button.disabled=false;
      if(!lines.length) return;
      const accept=document.createElement('button');
      accept.type='button';accept.className='mini';accept.textContent='确认补充 '+lines.length+' 项';
      const snapshot=JSON.stringify(edits);
      accept.onclick=()=>{
        if(!button.isConnected) return;
        collect();
        if(name()!==original || JSON.stringify(edits)!==snapshot) return review();
        if(newMode() && fields.some(f=>f.key==='m1') && rows.some(r=>r.edits.new.m1)){
          message('已填写综合评分，请先确认当前对比，避免补充规格时丢失评分。');return;
        }
        Object.assign(row.specs,additions);
        Object.assign(edits,writes);
        row.supplement=data.url;
        row.matchedModel=model;
        row.matchedVariants=data.variants;
        row.evidence+='\n\n补充资料 · '+data.evidence;
        row.warnings.push('已补充 '+lines.length+' 项 · '+model.name+'，请核对地区版本',...conflicts.map(x=>'已保留原值 · '+x));
        draw();
      };
      status.append(' ',accept);
    }
    review();
  }
  $('#draftRows').addEventListener('change',e=>{
    if(e.target.dataset.k!=='name') return;
    const card=e.target.closest('.draft-item');
    const row=rows[all('.draft-item').indexOf(card)];
    if(!row || row.variants || row.supplement) return;
    const model=ProductSources.matchTitle(e.target.value);
    if(model!==ProductSources.matchTitle(row.name)){
      row.name=e.target.value.trim();
      card.querySelector('.model-fill').innerHTML=lookupControl(model);
    }
  });
  $('#draftRows').onclick=e=>{
    const b=e.target.closest('[data-variant],[data-copy],[data-lookup]');
    if(!b) return;
    const card=b.closest('.draft-item');
    const row=rows[all('.draft-item').indexOf(card)];
    if(b.hasAttribute('data-lookup')) return supplement(card,row,b);
    if(b.hasAttribute('data-copy')){
      if(rows.length>=20) return message('一次最多核对 20 件。');
      collect();
      rows.push({...row,checked:true,price:'',edits:{new:Object.create(null),append:Object.create(null)}});
      draw();note('请为新行选择版本，填写对应的到手价。');return;
    }
    const variant=row.variants[Number(b.dataset.variant)];
    card.querySelector('[data-k="ram_gb"]').value=variant.ram;
    card.querySelector('[data-k="storage_gb"]').value=variant.storage;
  };
  $('#importMode').onchange=()=>{collect();draw();};
  function clear(){
    rows=[];extraFields=[];$('#draftBudget').value='';draw();
  }
  $('#clearRows').onclick=()=>{ clear();note('已清除预览，当前对比没有变化。'); };
  function stage(input, source, suggested=[]){
    collect();
    const state=current();
    if(!rows.length){
      $('#importMode').value=state.pristine?'new':'append';
      if(!state.pristine) $('#draftBudget').value=state.budget;
    }
    const n=rows.length;
    for(const r of input){
      if(!r.name || rows.length>=20) continue;
      const key=JSON.stringify([r.name,r.price,r.specs,r.values,r.url]);
      if(rows.some(x=>x.origKey===key)) continue;
      rows.push({...r,price:r.weakPrice?null:r.price,origKey:key,checked:true,source:r.source||source,
        edits:{new:Object.create(null),append:Object.create(null)}});
    }
    if(rows.length===n) return note(n>=20?'一次最多核对 20 件，请先确认或清除。':'没有新增商品，请检查是否重复或缺少名称。',true);
    extraFields.push(...suggested);
    draw();
    note('新增 '+(rows.length-n)+' 件待核对。'+(input.length>rows.length-n?'已跳过重复、无效或超出 20 件的条目。':''));
    if($('#draft').getBoundingClientRect().top>window.innerHeight-130) $('#draft').scrollIntoView({block:'start'});
  }

  $('#acceptRows').onclick=()=>{
    collect();
    const state=current();
    if(base!==JSON.stringify([state.caseId,state.priceUnit,state.fields])){
      draw();message('对比项或单位刚刚改变，请重新核对后确认。');return;
    }
    const budget=newMode()?readPrice($('#draftBudget').value):state.budget;
    if(newMode() && (budget==null || budget<0)){
      message('请填写实际预算，新建对比不会沿用示例预算。');$('#draftBudget').focus();return;
    }
    if(!newMode() && state.priceUnit==='vp' && !confirm('当前以点券计价。请确认核对表中的金额也都是点券。')) return;
    const items=[];
    const used=newMode()?[]:state.items;
    const same=(a,b)=>a.name.replace(/\s/g,'')===b.name.replace(/\s/g,'') && a.price===b.price &&
      fields.every(f=>String(a[f.key]??'')===String(b[f.key]??''));
    for(const r of rows.filter(row=>row.checked)){
      const price=readPrice(r.price);
      if(r.matchedModel && ProductSources.matchTitle(r.name)!==r.matchedModel)
        return message('「'+r.name+'」与补充资料的型号不一致，请恢复原型号或重新录入。');
      if(r.matchedVariants && !compatible(r.matchedVariants,r.edits[selectedMode],r.specs))
        return message('「'+r.name+'」的容量组合与已补充的资料不一致，请核对。');
      if(!r.name) return message('勾选的商品需要有名称。');
      if(r.price!=='' && (price==null || price<0)) return message('请检查「'+r.name+'」的价格，未知可以留空。');
      const it={name:r.name,price,_origin:{label:r.source,url:r.url||'',date:today()}};
      if(r.supplement) it._origin.supplement=r.supplement;
      for(const f of fields) it[f.key]=r.edits[selectedMode][f.key]??'';
      if(r.variants?.length && it.ram_gb && it.storage_gb) it.name+=' ('+it.ram_gb+'+'+it.storage_gb+' GB)';
      if(!used.some(b=>same(it,b)) && !items.some(b=>same(it,b))) items.push(it);
    }
    if(!items.length) return message('请勾选至少一件未重复的商品。');
    if(newMode() && !state.pristine && !confirm('新建会替换当前对比的商品、预算和条件。确定新建吗？')) return;
    const skipped=rows.filter(row=>row.checked).length-items.length;
    apply({fresh:newMode(),budget,fields,items});
    clear();
    note('已加入 '+items.length+' 件商品。'+(skipped?'已跳过 '+skipped+' 件重复商品。':'')+(items.some(i=>i.price==null)?'请补齐价格后再比较。':''));
  };

  let busy=false;
  async function read(work, fallback) {
    if(busy) return note('正在读取上一条资料，请稍候。');
    busy=true;
    note('正在读取资料…');
    try {stage(await work());}
    catch {note(fallback,true);}
    finally {busy=false;}
  }
  function search(){
    const matches=ProductSources.search($('#modelQuery').value);
    $('#matches').replaceChildren();
    if(!matches.length) return note('本机索引中没有匹配的型号。可尝试缩短型号，或改用商品链接、截图和文字。',true);
    note('选择具体型号读取参数。资料可能包含不同地区的版本。');
    for(const m of matches){
      const b=document.createElement('button');
      b.className='mini';b.textContent=m.name+' →';
      b.onclick=()=>read(async()=>[await ProductSources.lookup(m)],'暂时读不到 GitHub 上的规格。可改用商品页、截图或粘贴文字。');
      $('#matches').appendChild(b);
    }
  }
  $('#searchForm').onsubmit=e=>{e.preventDefault();search();};
  $('#modelQuery').oninput=()=>{$('#matches').replaceChildren();note('');};
  all('[data-q]').forEach(b=>b.onclick=()=>{$('#modelQuery').value=b.dataset.q;search();});
  $('#linkForm').onsubmit=e=>{
    e.preventDefault();
    const url=$('#productLink').value.trim();
    if(!ProductSources.publicUrl(url)) return note('仅支持公开 HTTPS 页面，不接受含账号密码、IP 地址或非标准端口的链接。',true);
    read(()=>ProductSources.fromLink(url),'无法直接读取。网站可能限制跨域、需要登录或没有结构化商品资料。可粘贴文字或读取保存的网页文件。');
  };
  $('#pageFile').onchange=function(){
    const file=this.files[0]; this.value='';
    if(!file) return;
    if(file.size>3*1024*1024) return note('文件超过 3 MB，请改用粘贴商品文字。',true);
    read(async()=>ProductSources.fromPage(await file.text()),'文件里没有可读的商品资料，请改用粘贴商品文字。');
  };

  function paste(source='本机粘贴'){
    const txt=$('#pasteText').value.trim();
    if(!txt || txt.length>30000 || txt.split(/\r?\n/).some(l=>l.length>2000)) return note('请粘贴商品文字，每行不超过 2000 字，每次不超过 3 万字。',true);
    if(/^https?:\/\/\S+$/i.test(txt)){
      panel('page');$('#productLink').value=txt;note('请核对地址，点击「读取商品页」才会访问。');return;
    }
    const result=PasteParser.parse(txt);
    if(!result.rows.length) return note('没有认出商品名称，请把名称放在每件商品的第一行。',true);
    stage(result.rows,source);
  }
  $('#btnPasteGo').onclick=()=>paste();
  $('#btnPasteClear').onclick=()=>{$('#pasteText').value='';note('');};
  $('#btnPasteSample').onclick=()=>{
    $('#pasteText').value='示例手机 轻享版 12+256\n重量 186g 120Hz 5000mAh 67W 快充\n到手价 ¥2,199\n\n示例手机 长续航版 16+512\n重量 211g 144Hz 6200mAh 90W 快充\n到手价 ¥2,599';
    paste('虚构示例');
  };
  $('#ocrInfo').textContent='一次最多选 6 张，可拖入截图或按 Ctrl+V 粘贴。图片只在本机处理。'+
    (LocalOCR.packed?'已内置中英文字库，可断网识别。':'点击识别会从 jsDelivr 加载约 9 MB 的程序和字库，需联网。');
  let shots=[], imageUrl='', reading=false;
  const result=$('#shotResult');
  function preview(i){
    if(imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl='';
    const img=$('#shotPreview');
    img.hidden=!shots.length;
    img.removeAttribute('src');
    if(shots.length){
      imageUrl=URL.createObjectURL(shots[i]);
      img.src=imageUrl;
      img.alt='待识别截图 '+(i+1);
    }
    const list=$('#shotList');
    list.hidden=!shots.length;
    list.replaceChildren();
    shots.forEach((_,j)=>{
      const btn=document.createElement('button');
      btn.type='button';btn.className='mini';btn.textContent='图 '+(j+1);
      btn.setAttribute('aria-pressed',String(i===j));
      btn.onclick=()=>preview(j);
      list.append(btn);
    });
    const clear=document.createElement('button');
    clear.type='button';clear.className='mini';clear.textContent='清空截图';
    clear.disabled=reading;
    clear.onclick=()=>{shots=[];preview(0);result.textContent='';note('');};
    list.append(clear);
    $('#readShot').disabled=reading||!shots.length;
  }
  function pick(files){
    panel('image');$('#capturePanel').scrollIntoView({block:'start'});
    if(reading) return note('正在识别，请稍候。');
    if(shots.length+files.length>6 || files.some(f=>!/^image\/(png|jpeg|webp)$/i.test(f.type)||f.size>12*1024*1024))
      return note('本次未添加。最多 6 张，每张限 12 MB 以内的 PNG、JPEG 或 WebP。',true);
    shots.push(...files);preview(shots.length-1);
    result.textContent='已选 '+shots.length+' 张，可继续添加。相同名称和容量的商品会尝试合并，请核对店铺与版本。';
    note('');
  }
  $('#localShot').onchange=function(){if(this.files.length) pick([...this.files]);this.value='';};
  $('#readShot').onclick=async()=>{
    if(!shots.length || reading) return;
    reading=true;preview(0);
    const scans=[],failed=[];
    try{
      for(const [i,file] of shots.entries()){
        const number=i+1;
        const progress=msg=>{result.textContent='图 '+number+' / '+shots.length+' · '+msg;};
        progress('准备识别…');
        try{
          const text=await LocalOCR.recognize(file,progress);
          if(!text || text.length>30000 || !PasteParser.parse(text).rows.length) failed.push(number);
          if(text && text.length<=30000) scans.push({number,text});
        }catch{failed.push(number);}
      }
      const parsed=PasteParser.scanRows(scans);
      if(scans.length) $('#pasteText').value=scans.map(s=>s.text).join('\n\n');
      if(parsed.length) stage(parsed,'本机截图识别');
      result.textContent='识别完成，解析出 '+parsed.length+' 条。'+
        (failed.length?'图 '+failed.join('、')+' 未解析出商品，可裁剪后重试。':'')+
        (scans.length?'可在「粘贴文字」核对原文。':'');
    }finally{reading=false;preview(0);}
  };
  document.addEventListener('paste',e=>{
    const data=e.clipboardData;
    if(!data) return;
    const images=Array.from(data.files).filter(f=>f.type.startsWith('image/'));
    if(images.length){e.preventDefault();pick(images);return;}
    if(e.target.matches('input,textarea,[contenteditable]')){
      if(e.target.id==='pasteText') setTimeout(()=>paste(),0);
      return;
    }
    const text=data.getData('text/plain');
    if(!text.trim()) return;
    e.preventDefault();panel('paste');$('#pasteText').value=text;paste();
    $('#capturePanel').scrollIntoView({block:'start'});
  });
  document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')) e.preventDefault();});
  document.addEventListener('drop',e=>{
    if(!e.dataTransfer.files.length) return;
    e.preventDefault();pick([...e.dataTransfer.files]);
  });
  return {stage};
}
