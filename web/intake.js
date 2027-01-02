'use strict';
/* 四种输入共用临时核对表。确认前不写入对比，刷新后不保留原图和原文。 */
function setupIntake({$, esc, readPrice, current, apply, today, showProducts, evidenceView, quoteIssue, shotListEntry}) {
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
      if(row.ocr) row.quoteUrl=card.querySelector('[data-quote-url]').value.trim();
      card.querySelectorAll('input[data-k]').forEach(input=>{
        const key=input.dataset.k;
        if(key==='name' || key==='price') row[key]=input.value.trim();
        else row.edits[selectedMode][key]=input.value.trim();
      });
    });
  }
  function autoFields(){
    const list=PasteParser.fieldsFor([...rows,...rows.map(applied).filter(Boolean)]);
    if(rows.some(r=>r.edits.new.m1) && !list.some(f=>f.key==='m1')){
      list.push({key:'m1',label:'综合评分（1-5）',type:'number',min:1,max:5,weight:3,direction:'higher'});
    }
    for(const f of extraFields){
      if(!list.some(g=>g.key===f.key)) list.push(f);
    }
    return list;
  }
  function lookupControl(model){
    return model?'<button class="mini" type="button" data-lookup>联网查缺项 · '+esc(model.name)+'</button><div class="small" role="status"></div>':'';
  }
  function officialFor(row){
    return row.catalogIssue?null:row.external?.name===row.name?row.external:OfficialSpecs.match(row.name);
  }
  function officialPanel(row){
    if(row.catalogIssue) return '<div class="small review-warn">'+esc(row.catalogIssue)+'，已暂停官网补全。</div>';
    const record=officialFor(row);
    if(!record || row.external) return EvidencePanel.panel(row,esc);
    const data=OfficialSpecs.observation(record);
    const values=PasteParser.fieldsFor([data]).map(f=>f.label+' '+data.specs[f.key]).join(' · ');
    if(row.officialUsed && row.officialUsed!==record) return '<div class="small review-warn">已有其他型号的官网参数，请恢复原型号或重新录入。</div>';
    const label=row.invalidRecord===record?'在线核对未通过，暂停补全':row.liveRecord===record?'官网在线复核通过':
      (row.unavailable===record?'无法在线读取 · ':'')+'官网快照 '+record.checked;
    const filled=Object.keys(row.filled[selectedMode]).filter(k=>row.edits[selectedMode][k]===row.filled[selectedMode][k]);
    return '<div class="small"><a href="'+esc(record.url)+'" target="_blank" rel="noopener noreferrer">'+
      esc(record.name)+' ↗</a> · <span class="official-state">'+label+'</span><br>'+esc(values)+
      (record.basis?'<br>'+esc(record.basis):'')+'</div>'+
      (filled.length && row.officialUsed===record && row.invalidRecord!==record?'<div class="small">已补 '+filled.length+' 项固定规格</div>':'')+
      '<button type="button" class="mini" data-official="live">联网复核官网</button>'+
      (row.invalidRecord===record || row.officialUsed?'':'<button type="button" class="mini" data-official="local">核对并补缺项</button>')+
      '<div class="small"><a rel="noopener noreferrer" target="_blank" href="https://search.jd.com/Search?keyword='+encodeURIComponent(record.name)+
      '">去京东查同款 ↗</a> · 点击仅带目录型号。请核对具体版本，用「商品链接」读取标价。</div>'+
      '<div role="status" class="small"></div>';
  }
  // 分批加入后，同一批已加入商品仍可提供原图中的冲突报价。
  let priorShots=[];
  function evidenceFor(row){
    const obs=row.catalogEntry?[]:row.observations.slice();
    const record=officialFor(row);
    if(record && record===row.external) obs.push(record);
    else if(record && row.invalidRecord!==record){
      const data=OfficialSpecs.observation(record,row.liveRecord===record);
      obs.push(ProductSources.observe(data,data.source,row.liveRecord===record?row.liveTime:row.observations[0].time));
    }
    const currentKey=r=>{
      const specs={...r.observations[0].specs};
      for(const k of ['ram_gb','storage_gb','vram_gb']){
        const edit=r.edits[selectedMode][k];
        if(edit!=null && Number(edit)!==specs[k]) return null;
      }
      return ProductSources.identity(r.observations[0]);
    };
    const key=currentKey(row);
    if(key && row.name===row.inputName){
      for(const other of [...priorShots,...rows]){
        if(other===row || other.name!==other.inputName || currentKey(other)!==key) continue;
        obs.push(...other.observations);
      }
    }
    return ProductSources.factsFor(obs,fields);
  }
  // 核对表和候选区使用相同的商品、配置、金额和单位判断核价是否仍有效。
  let draftUnit='cny';
  function shotStatus(row,facts){
    const item={name:row.name,price:readPrice(row.price),_quote:row.quoteNote,_origin:{ocr:true,required:row.required}};
    for(const f of fields) item[f.key]=row.edits[selectedMode][f.key]??PasteParser.project(row,f)??'';
    const key=Specpick.quoteKey(item,fields,draftUnit);
    const issue=!item.name?'请补全商品名称和版本':quoteIssue(item,fields);
    const url=ProductSources.citation(row.quoteUrl);
    const urlIssue=row.quoteUrl && !url?'请使用不含账号信息的公开 HTTPS 商品链接，或清空链接':'';
    const problem=urlIssue || issue || (!(item.price>0)?'请填入这一版本实际支付的总价':'');
    const conflict=ProductSources.summarize(facts,'price',item.price).status==='资料冲突';
    const reason=row.quoteNote || (row.ambiguousPrice || row.weakPrice || !row.originalPrice?'原图没有唯一可靠的到手价':
      conflict?'同一配置有不同报价，请核实店铺和结算金额':
      url?'请核实链接中的版本和实际到手价':
      row.changed || row.inputName!==row.name || item.price!==row.originalPrice?'商品或报价已修改，请重新核实':
      draftUnit==='vp'?'当前单位为点券，请核实计价单位':'');
    const evidence=JSON.stringify([url,...facts.filter(f=>f.key==='price').map(f=>[f.value,f.source,f.url])]);
    if(row.verified && (problem || row.verified.key!==key || row.verified.evidence!==evidence)) delete row.verified;
    const verified=!problem && (!!row.verified || (!reason && row.checked));
    const identity=!verified && row.quoteNote?.startsWith('显卡身份待核实');
    return {key,issue,problem,reason,verified,evidence,url,urlIssue,identity,missingPrice:!(item.price>0)};
  }
  // 输入时只重算当前卡片。整表重绘或证据变化时统一刷新清单。
  const review=new WeakMap();
  function guide(){
    const entries=rows.map((row,i)=>({row,i,s:review.get(row)})).filter(x=>x.s);
    $('#draftGuide').hidden=!entries.length;
    $('#backDraft').hidden=!entries.length;
    if(!entries.length) return;
    const ready=entries.filter(({row,s})=>row.checked && s.verified).length;
    const selected=entries.filter(({row})=>row.checked).length;
    const models=entries.filter(({s})=>s.issue || s.identity).length;
    const prices=entries.filter(({s})=>s.missingPrice).length;
    $('#draftProgress').textContent='已选 '+selected+' / '+entries.length+' 件 · 其中已核价 '+ready+' 件';
    $('#draftMissing').textContent='全部截图中，'+models+' 件需核型号或版本，'+prices+' 件缺价。';
    $('#draftCompare').hidden=!priorShots.length;
    $('#draftNext').hidden=ready===entries.length;
    $('#draftFinish').hidden=!rows.some(r=>r.checked);
    const html=entries.map(({row,i,s})=>{
      const needs=[];
      if(s.urlIssue) needs.push('修正链接');
      if(s.issue) needs.push('核型号/版本');
      else if(s.identity) needs.push('核品牌/型号');
      if(s.missingPrice) needs.push('补价格');
      const label=needs.join(' · ') || (s.verified ? (row.checked?'已选 · 已核价':'未勾选'):
        s.reason?'核实到手价':'核对并勾选');
      return shotListEntry(i,(i+1)+' · '+(row.name||'未命名'),(row.checked && !s.verified?'已选 · ':'')+label,!s.verified);
    }).join('');
    const list=$('#draftIndex');
    if(list.innerHTML!==html) list.innerHTML=html;
  }
  function locate(i){
    const row=rows[i],card=all('.draft-item')[i],s=review.get(row);
    if(!s || !card) return;
    if(s.urlIssue) card.querySelector('.quote-link').open=true;
    const target=card.querySelector(s.urlIssue?'[data-quote-url]':s.issue?'[data-k=name]':
      s.missingPrice?'[data-k=price]':s.reason && !s.verified?'[data-verify-shot]':'[type=checkbox]');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center',behavior:'instant'});
    if(target.type==='text' || target.type==='url') target.select();
  }
  function nextShot(after=-1){
    for(let step=1;step<=rows.length;step++){
      const i=(after+step)%rows.length,r=rows[i];
      if(i!==after && r.ocr && (!r.checked || !review.get(r)?.verified)) return locate(i);
    }
    backToGuide();
  }
  function backToGuide(){
    const target=$('#draftNext').hidden?$('#draftFinish'):$('#draftNext');
    target.focus({preventScroll:true});
    $('#draftGuide').scrollIntoView({block:'center',behavior:'instant'});
  }
  function finish(){
    const target=newMode() && !$('#draftBudget').value.trim()?$('#draftBudget'):$('#acceptRows');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center',behavior:'instant'});
  }
  $('#draftIndex').onclick=e=>{
    const b=e.target.closest('[data-jump]');
    if(b) locate(+b.dataset.jump);
  };
  $('#draftNext').onclick=()=>nextShot();
  $('#draftFinish').onclick=finish;
  $('#backDraft').onclick=backToGuide;
  $('#draftCompare').onclick=()=>$('#step4').scrollIntoView({block:'start',behavior:'instant'});
  function updateShot(card,row,facts){
    if(!row.ocr) return;
    const s=shotStatus(row,facts);
    review.set(row,s);
    const status=card.querySelector('.shot-status');
    const button=card.querySelector('[data-verify-shot]');
    card.querySelector('[data-quote-url]').setAttribute('aria-invalid',String(!!s.urlIssue));
    card.querySelector('.quote-url-preview').textContent=s.url?'核价后记录 '+s.url:'';
    status.classList.toggle('review-warn',!s.verified && !!(s.problem || s.reason));
    status.textContent=s.verified && row.checked?'已勾选并核价。加入后按预算、硬要求和数据完整度判断推荐资格。':
      s.problem?'待核价 · '+s.problem+'。仅勾选仍不参与推荐。':
      s.reason?'待核价 · '+(row.quoteNote?'请对照原图或结算页核实':s.reason)+'。勾选不会解除待核价状态。':'核对名称、配置和标价后勾选即可加入比较。';
    button.textContent=s.verified && row.checked?'前往确认加入':
      s.urlIssue?'修正报价链接':s.issue?'修正商品信息':s.problem?'填写到手价':'已核实版本与到手价，勾选';
  }
  function draw(){
    message('');
    $('#draft').hidden=!rows.length;
    $('#draftRows').replaceChildren();
    if(!rows.length){guide();return;}
    selectedMode=$('#importMode').value;
    const state=current();
    fields=newMode()?autoFields():state.fields;
    if(newMode() && !fields.length) fields=[{key:'m1',label:'综合评分（1-5）',type:'number',min:1,max:5,weight:3,direction:'higher'}];
    for(const r of rows) if(auto.checked || r.external) fillMissing(r);
    base=JSON.stringify([state.caseId,state.priceUnit,state.fields]);
    $('#draftBudgetLabel').hidden=!newMode();
    $('#modeHint').textContent=newMode()?'新建会替换当前对比，保留回访。缺价商品暂不参加推荐。':
      '保留已有商品和条件，只写入表中显示的指标。请核对单位。';
    $('#draftCount').textContent='待核对 · '+rows.length+' 件';
    draftUnit=newMode()?'cny':state.priceUnit;
    const unit=draftUnit==='vp'?'点券':'¥';
    const facts=rows.map(evidenceFor);
    $('#draftRows').innerHTML=rows.map((r,i)=>{
      const match=fields.some(f=>PasteParser.project(r,f)!=null);
      const mismatch=!newMode() && !match && Object.keys(r.specs).length
        ? '当前比较项与识别到的规格不匹配。可改为新建对比，或按现有指标补填。' : '';
      const shown={price:r.price,name:r.name};
      const controls=fields.map(f=>{
        const allowed=!r.catalogEntry || ProductSources.fixedField(r.officialUsed,f);
        const value=r.edits[selectedMode][f.key] ?? (allowed?PasteParser.project(r,f):null) ?? '';
        shown[f.key]=value;
        return '<label>'+esc(f.label)+'<input data-k="'+esc(f.key)+'" value="'+esc(value)+'" placeholder="待补"></label>';
      }).join('');
      const versions=(r.variants||[]).map((v,j)=>'<button type="button" class="mini" data-variant="'+j+'">'+v.ram+' + '+v.storage+' GB</button>').join('');
      const choose=versions && fields.some(f=>f.key==='storage_gb') && fields.some(f=>f.key==='ram_gb');
      const model=!r.variants && !r.supplement && ProductSources.matchTitle(r.name);
      const source = r.url ? '<a target="_blank" rel="noopener noreferrer" href="'+esc(r.url)+'">'+esc(r.source)+' ↗</a>' : esc(r.source);
      const reasons=[...r.warnings,mismatch].filter(Boolean);
      if(r.ocr && r.ambiguousPrice && !r.quoteNote) reasons.push('报价有歧义，请核实版本和到手价');
      const warning='<div class="small review-warn">'+esc(reasons.join(' · '))+'</div>';
      const evidence='<details'+(r.ocr && reasons.length?' open':'')+'><summary>查看原文与来源</summary>'+
        (r.ocr?'':'<div class="origin">'+source+' · '+today()+'</div>')+'<pre>'+esc(r.evidence)+'</pre></details>';
      const merchant=r.merchant?'<div class="small merchant-proof"><b>页面报价待核</b> · '+source+
        '<br>'+esc(ProductSources.merchantSummary(r.merchant))+
        '<br>请填实际到手价，加入后点「确认此版本与到手价」。</div>':'';
      const review=r.ocr?'<div class="ocr-review"><div class="shot-source">'+source+
        (r.raw?.price?' · 识别标价 '+esc(r.raw.price):' · 价格待核')+'</div>'+warning+evidence+
        '<div class="capture-line"><button type="button" class="mini" data-edit-shot="name">修正名称</button>'+
        (r.price?'<button type="button" class="mini" data-edit-shot="price">修正到手价</button>':'')+'</div></div>':'';
      return '<div class="draft-item">'+
        (r.preview?'<img alt="商品截图局部" style="max-width:100%;max-height:190px" src="'+esc(r.preview)+'">':'')+
        review+merchant+'<div class="name-price">'+
        '<input type="checkbox" aria-label="选择第 '+(i+1)+' 件" '+(r.checked?'checked':'')+'>'+
        '<input data-k="name" aria-label="名称 '+(i+1)+'" value="'+esc(r.name)+'">'+
        '<input data-k="price" inputmode="decimal" aria-label="价格 '+(i+1)+' '+unit+'" placeholder="'+unit+' 到手价" value="'+esc(r.price)+'"></div>'+
        (choose?'<div class="capture-line"><span class="small">按版本填写</span>'+versions+'<button class="mini" type="button" data-copy>再比一个版本</button></div>':'')+
        '<div class="spec-grid">'+controls+'</div>'+(r.ocr?
          '<details class="quote-link"'+(r.quoteUrl?' open':'')+'><summary>补充报价出处（可选）</summary>'+
          '<label>公开商品页链接<input type="url" inputmode="url" data-quote-url autocomplete="off" spellcheck="false" maxlength="600" placeholder="https://…" value="'+esc(r.quoteUrl||'')+'"></label>'+
          '<div class="small">只记录核实过的价格和链接，不访问网页。去掉查询参数和片段，可能丢失版本信息。请勿填入订单或个人信息。</div>'+
          '<div class="quote-url-preview small"></div></details>'+
          '<div class="shot-action"><div class="shot-status small" role="status"></div><button type="button" class="mini" data-verify-shot></button>'+
          '<button type="button" class="mini" data-next-shot>下一件待核</button><button type="button" class="mini" data-guide>回核对清单</button></div>':warning)+
        '<div class="official-panel">'+officialPanel(r)+'</div>'+
        '<div class="disputes review-warn small">'+disputeView(r)+'</div>'+
        (r.ocr?EvidencePanel.price(r,esc):'')+
        '<div class="model-fill">'+lookupControl(model)+'</div>'+
        (r.supplement?'<div class="origin"><a href="'+esc(r.supplement)+'" target="_blank" rel="noopener noreferrer">查看补充规格来源 ↗</a></div>':'')+
        '<div class="checks">'+evidenceView(facts[i],shown,fields)+'</div>'+
        (r.ocr?'':evidence)+'</div>';
    }).join('');
    all('.draft-item').forEach((card,i)=>updateShot(card,rows[i],facts[i]));
    guide();
  }
  function redraw(){
    const active=document.activeElement;
    const key=active?.dataset.k, cursor=active?.selectionStart;
    const pos=all('.draft-item').indexOf(active?.closest('.draft-item'));
    draw();
    if(pos>=0 && key){
      const replacement=[...all('.draft-item')[pos].querySelectorAll('[data-k]')].find(el=>el.dataset.k===key);
      replacement?.focus({preventScroll:true});
      if(replacement && cursor!=null) replacement.setSelectionRange(cursor,cursor);
    }
    lockLookup();
  }

  // 同一批共用一次查询。重新输入、关闭开关或清空时，过期结果不得写回表单。
  const auto=$('#autoOfficial'), status=$('#autoStatus'), fallback=$('#snapshotFill');
  let generation=0, pending=false;
  const requests=new Map();
  function lockLookup(){
    $('#acceptRows').disabled=pending;
    all('.draft-item [data-official],.draft-item [data-lookup]').forEach(b=>b.disabled=pending);
  }
  function cancelBatch(){
    generation++;
    pending=false;
    requests.clear();
    status.textContent='';
    fallback.hidden=true;
    lockLookup();
  }
  function applied(row){
    const record=officialFor(row);
    return record && (row.autoRecord===record || row.external===record) && row.invalidRecord!==record &&
      (!row.officialUsed || row.officialUsed===record)?record:null;
  }
  function fillMissing(row){
    const record=applied(row);
    if(!record) return;
    const edits=row.edits[selectedMode], facts=evidenceFor(row);
    for(const f of fields){
      const k=f.key;
      if(!ProductSources.fixedField(record,f) || edits[k] || row.touched[selectedMode].has(k) ||
        PasteParser.project(row,f)!=null || row.warnings.some(w=>w.includes(f.label) && w.includes('多种')) ||
        ProductSources.summarize(facts,k,'').status==='资料冲突') continue;
      edits[k]=row.filled[selectedMode][k]=String(record.specs[k]);
      row.officialUsed=record;
    }
  }
  function dispute(row){
    const record=officialFor(row), edits=row.edits[selectedMode];
    if(!record || row.invalidRecord===record ||
      !(applied(row) || row.liveRecord===record || row.officialUsed===record || row.reviewRecord===record || row.merchant)) return null;
    const value=f=>edits[f.key]??PasteParser.project(row,f);
    const diff=fields.filter(f=>ProductSources.fixedField(record,f) && value(f)!=null && value(f)!=='' &&
      Number(value(f))!==record.specs[f.key]);
    const signature=JSON.stringify([selectedMode,row.name,diff.map(f=>[f.key,value(f)])]);
    return diff.length && signature!==row.kept?{record,diff,signature}:null;
  }
  function disputeView(row){
    const issue=dispute(row);
    if(!issue) return '';
    const list=issue.diff.map(f=>'<div>'+esc(f.label+' 当前 '+(row.edits[selectedMode][f.key]??PasteParser.project(row,f))+(issue.record.manual?'，导入原文 ':'，官网 ')+issue.record.specs[f.key])+
      (issue.diff.length>1?' <button class="mini" type="button" data-resolve="field" data-field="'+esc(f.key)+'">仅采用此项</button>':'')+'</div>');
    return list.join('')+'<div class="capture-line">'+
      '<button class="mini" type="button" data-resolve="use">采用以上'+(issue.record.manual?'原文':'官网')+'值</button>'+
      '<button class="mini" type="button" data-resolve="keep">已核对，保留当前值</button></div>';
  }
  async function verifyBatch(){
    if(!auto.checked || !rows.length) return;
    const ticket=++generation;
    const matches=rows.map(r=>r.external?null:officialFor(r));
    const unique=new Set(matches.filter(Boolean));
    pending=unique.size>0;
    lockLookup();
    fallback.hidden=true;
    status.textContent=pending?'正在核对 '+unique.size+' 个型号…':'未匹配到完整型号，请补充版本或厂商料号。';
    if(!pending) return;
    for(const record of unique){
      if(!requests.has(record)) requests.set(record,ProductSources.verifyOfficial(record.name)
        .then(data=>data?{time:new Date().toISOString()}:'invalid',()=>'unavailable'));
    }
    const results=new Map(await Promise.all([...unique].map(async r=>[r,await requests.get(r)])));
    if(ticket!==generation) return;
    collect();
    let live=0, invalid=0, unavailable=0;
    rows.forEach((row,i)=>{
      const record=matches[i];
      if(!record || record!==officialFor(row)) return;
      const result=results.get(record);
      row.unavailable=null;
      if(result.time){
        row.liveRecord=row.autoRecord=record;
        row.liveTime=result.time;
        row.invalidRecord=null;
        live++;
      }else if(result==='invalid' || row.invalidRecord===record){
        row.invalidRecord=record;
        row.liveRecord=row.autoRecord=null;
        invalid++;
      }else{
        row.liveRecord=row.autoRecord=null;
        row.unavailable=record;
        unavailable++;
      }
    });
    pending=false;
    status.textContent='在线复核通过 '+live+' 件 · 无法读取 '+unavailable+' 件 · 未通过 '+invalid+' 件 · 未匹配 '+(rows.length-live-unavailable-invalid)+' 件';
    fallback.hidden=!unavailable;
    redraw();
  }
  auto.onchange=()=>{
    cancelBatch();
    if(auto.checked){collect();verifyBatch();}
  };
  fallback.onclick=()=>{
    collect();
    for(const row of rows){
      const record=officialFor(row);
      if(record && row.unavailable===record && row.invalidRecord!==record) row.autoRecord=record;
    }
    fallback.hidden=true;
    status.textContent+='。已按各行日期使用快照，仅补标准字段的空缺。';
    redraw();
  };
  $('#draftRows').addEventListener('input',e=>{
    const key=e.target.dataset.k;
    const link=e.target.hasAttribute('data-quote-url');
    if(e.target.hasAttribute('data-location')) EvidencePanel.visit(e.target);
    if(!key && !link) return;
    const card=e.target.closest('.draft-item');
    const row=rows[all('.draft-item').indexOf(card)];
    if(!row) return;
    if(link){
      row.quoteUrl=e.target.value.trim();
      delete row.verified;
      updateShot(card,row,evidenceFor(row));guide();
      return;
    }
    if(row.merchant){
      const field=fields.find(f=>f.key===key);
      if(key==='name' || (field && ['ram_gb','storage_gb','vram_gb'].includes(PasteParser.metric(field))))
        row.price=card.querySelector('[data-k=price]').value='';
    }
    if(row.ocr){
      if(row.verified || key==='name' || key==='price') row.changed=true;
      delete row.verified;
      if(key==='price') row.price=e.target.value.trim();
      else if(key!=='name'){
        row.edits[selectedMode][key]=e.target.value.trim();
        const field=fields.find(f=>f.key===key);
        if(field && ['ram_gb','storage_gb','vram_gb'].includes(PasteParser.metric(field))){
          row.changed=true;
          row.price=card.querySelector('[data-k=price]').value='';
        }
      }
    }
    if(key==='name'){
      row.liveRecord=row.autoRecord=row.unavailable=null;
      row.kept=null;
      row.name=e.target.value.trim();
      // 编辑时立即更新本地匹配，避免失焦后按钮移动，联网仍等编辑结束。
      card.querySelector('.official-panel').innerHTML=officialPanel(row);
      card.querySelector('.model-fill').innerHTML=lookupControl(!row.variants && !row.supplement && ProductSources.matchTitle(row.name));
      card.querySelector('.disputes').replaceChildren();
      card.querySelector('.checks').innerHTML=evidenceView(evidenceFor(row),{name:row.name,price:row.price,...row.edits[selectedMode]},fields);
    }else{
      row.touched[selectedMode].add(key);
      delete row.filled[selectedMode][key];
    }
    if(row.ocr){updateShot(card,row,evidenceFor(row));guide();}
  });

  // 查询只发送索引中的公开型号路径。每次确认都重新核对表单，避免异步回包盖掉编辑。
  function compatible(variants,edits,specs){
    const ram=edits.ram_gb??specs.ram_gb, storage=edits.storage_gb??specs.storage_gb;
    return !variants.length || variants.some(v=>
      (!ram || Number(ram)===v.ram) && (!storage || Number(storage)===v.storage));
  }
  async function supplement(card,row,button){
    const action=button.dataset.official;
    const panel=button.parentElement;
    const status=panel.querySelector('[role=status]');
    const name=()=>card.querySelector('[data-k=name]').value.trim();
    const model=action?officialFor(row):ProductSources.matchTitle(row.name);
    if(!model || name()!==row.name){
      collect();draw();note('商品名已更新，请重新核对匹配型号。');return;
    }
    const original=name();
    const disable=value=>panel.querySelectorAll('button').forEach(b=>b.disabled=value);
    disable(true);
    status.textContent=action?'核对厂商规格中…':'正在读取第三方规格…';
    let data;
    try{
      if(action==='live'){
        data=await ProductSources.verifyOfficial(original);
        if(!button.isConnected || name()!==original) return;
        requests.delete(model);
        row.unavailable=null;
        if(!data){
          row.invalidRecord=model;row.liveRecord=null;
          panel.querySelector('.official-state').textContent='在线核对未通过，暂停补全';
          disable(false);
          status.textContent='官网内容与快照未能对应，已暂停补全，请打开原页核对。';
          refreshChecks();return;
        }
        panel.querySelector('.official-state').textContent='官网在线复核通过';
        row.liveRecord=model;row.liveTime=new Date().toISOString();row.invalidRecord=null;
        refreshChecks();
      }else if(action){
        if(row.invalidRecord===model){
          disable(false);status.textContent='官网未能对应，暂不使用快照补全。';return;
        }
        data=OfficialSpecs.observation(model,row.liveRecord===model);
        row.reviewRecord=model;
        refreshChecks();
      }else data=await ProductSources.lookup(model);
    }catch{
      if(action && button.isConnected && name()===original){
        row.liveRecord=null;
        row.unavailable=model;
        panel.querySelector('.official-state').textContent=row.invalidRecord===model?'上次核对未通过，暂停补全':'无法在线读取 · 官网快照 '+model.checked;
        refreshChecks();
      }
      status.textContent=action?'本次无法读取官网，未完成在线验证。可查看带日期的快照。':'暂时无法核实该型号，已保留原有内容。可稍后重试或手填。';
      disable(false);return;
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
        disable(false);return;
      }
      const additions={}, writes={}, lines=[], conflicts=[];
      const targets=newMode()?PasteParser.fieldsFor([data]):fields;
      for(const field of targets){
        const k=field.key;
        if(k==='ram_gb'||k==='storage_gb' || (action && !ProductSources.fixedField(model,field))) continue;
        const value=PasteParser.project(data,field);
        if(value==null) continue;
        const before=edits[k]??PasteParser.project(row,field);
        if(before!=null && String(before).trim()!==''){
          if(String(before)!==String(value)) conflicts.push(field.label+' 原值 '+before+'，资料 '+value);
          continue;
        }
        // 原行中已有的参数即使被手动清空，也不再从网络恢复。
        if(PasteParser.project(row,field)!=null || row.touched[selectedMode].has(k)) continue;
        if(newMode()) additions[k]=value;
        writes[k]=String(value);
        lines.push(field.label+' '+value);
      }
      status.textContent=[...conflicts.map(x=>'保留原值 · '+x),
        lines.length?'可补充 '+lines.join('、'):'没有可补充的缺项',
        action?data.source+' · 仅核对上列固定参数，不核验售价及可选配置。':'GSMArena 快照可能与国行有差异，请核对版本。'].join('。');
      const link=document.createElement('a');
      link.href=data.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='查看来源 ↗';
      status.append(' ',link);
      disable(false);
      if(action && !lines.length) return;
      if(!lines.length && !Object.keys(data.specs).length) return;
      const accept=document.createElement('button');
      accept.type='button';accept.className='mini';accept.textContent=lines.length?(action?'按官网补充 ':'确认补充 ')+lines.length+' 项':'保留核对记录';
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
        if(action) row.officialUsed=model;
        else{
          row.observations.push(ProductSources.observe(data,data.source));
          row.supplement=data.url;
          row.matchedModel=model;
          row.matchedVariants=data.variants;
        }
        row.evidence+='\n\n补充资料 · '+data.evidence;
        row.warnings.push('已补充 '+lines.length+' 项 · '+model.name+'，请核对地区版本',...conflicts.map(x=>'已保留原值 · '+x));
        draw();
      };
      status.append(' ',accept);
    }
    review();
  }
  $('#draftRows').addEventListener('change',e=>{
    if(e.target.dataset.k==='name') verifyBatch();
  });
  function refreshChecks(){
    collect();
    all('.draft-item').forEach((card,i)=>{
      const r=rows[i], box=card.querySelector('.checks');
      const expanded=box.querySelector('details[open]');
      const facts=evidenceFor(r);
      updateShot(card,r,facts);
      box.innerHTML=evidenceView(facts,{price:r.price,name:r.name,...r.edits[selectedMode]},fields);
      card.querySelector('.disputes').innerHTML=disputeView(r);
      if(expanded && box.firstElementChild) box.firstElementChild.open=true;
    });
    guide();
  }
  $('#draftRows').addEventListener('change',refreshChecks);
  function readProof(button,action){
    collect();
    const card=button.closest('.draft-item');
    const row=rows[all('.draft-item').indexOf(card)];
    return EvidencePanel.read(button.closest('[data-proof]'),action,row,(data,price)=>{
      collect();
      if(row.name!==data.name || !rows.includes(row)) return;
      if(price){
        row.reference=data;
        row.changed=true;
      }else{
        row.external=data;
        row.kept=null;
      }
      delete row.verified;
      redraw();
    });
  }
  $('#draftRows').addEventListener('change',e=>{
    if(e.target.hasAttribute('data-read-file')) readProof(e.target,'file');
  });
  $('#draftRows').onclick=e=>{
    if(e.target.hasAttribute('data-detach')){
      collect();
      const row=rows[all('.draft-item').indexOf(e.target.closest('.draft-item'))];
      delete row.reference;
      delete row.verified;
      redraw();return;
    }
    if(e.target.hasAttribute('data-read')) return readProof(e.target,e.target.dataset.read);
    if(e.target.closest('[data-guide]')) return backToGuide();
    if(e.target.closest('[data-next-shot]')) return nextShot(all('.draft-item').indexOf(e.target.closest('.draft-item')));
    const verify=e.target.closest('[data-verify-shot]');
    if(verify){
      collect();
      const card=verify.closest('.draft-item');
      const row=rows[all('.draft-item').indexOf(card)];
      const facts=evidenceFor(row);
      const s=shotStatus(row,facts);
      if(s.problem) return locate(rows.indexOf(row));
      if(s.verified && row.checked) return finish();
      if(row.quoteNote?.startsWith('显卡身份待核实') &&
        !confirm('已对照原图核实品牌、型号、显存和到手价？\n'+row.name)) return;
      row.verified={key:s.key,evidence:s.evidence,time:new Date().toISOString()};
      row.checked=card.querySelector('input[type=checkbox]').checked=true;
      updateShot(card,row,facts);guide();
      return;
    }
    const edit=e.target.closest('[data-edit-shot]');
    if(edit){
      const input=edit.closest('.draft-item').querySelector('[data-k="'+edit.dataset.editShot+'"]');
      input.focus();
      input.select();
      return;
    }
    const b=e.target.closest('[data-variant],[data-copy],[data-lookup],[data-official],[data-resolve]');
    if(!b) return;
    const card=b.closest('.draft-item');
    const row=rows[all('.draft-item').indexOf(card)];
    if(b.matches('[data-lookup],[data-official]')){
      if(pending) return;
      if(auto.checked && b.dataset.official==='live'){
        requests.delete(officialFor(row));
        return verifyBatch();
      }
      return supplement(card,row,b);
    }
    if(b.dataset.resolve){
      collect();
      const issue=dispute(row);
      if(!issue) return;
      if(b.dataset.resolve==='keep') row.kept=issue.signature;
      else{
        for(const f of issue.diff){
          if(b.dataset.resolve==='field' && b.dataset.field!==f.key) continue;
          if(f.key==='vram_gb'){row.price='';delete row.verified;}
          row.edits[selectedMode][f.key]=String(issue.record.specs[f.key]);
        }
        row.officialUsed=issue.record;
      }
      redraw();return;
    }
    if(b.hasAttribute('data-copy')){
      if(rows.length>=20) return message('一次最多核对 20 件。');
      collect();
      rows.push({...row,checked:true,price:'',...emptyEdits()});
      redraw();verifyBatch();note('请为新行选择版本，填写对应的到手价。');return;
    }
    const variant=row.variants[Number(b.dataset.variant)];
    if(card.querySelector('[data-k="ram_gb"]').value!==String(variant.ram) ||
       card.querySelector('[data-k="storage_gb"]').value!==String(variant.storage)){
      card.querySelector('[data-k=price]').value='';
    }
    card.querySelector('[data-k="ram_gb"]').value=variant.ram;
    card.querySelector('[data-k="storage_gb"]').value=variant.storage;
    refreshChecks();
  };
  function emptyEdits(){
    return {edits:{new:Object.create(null),append:Object.create(null)},
      touched:{new:new Set(),append:new Set()},filled:{new:Object.create(null),append:Object.create(null)}};
  }
  $('#importMode').onchange=()=>{collect();redraw();};
  function clear(){
    if(reading){stopReading=true;discardBatch=true;}
    auto.checked=false;cancelBatch();
    rows=[];priorShots=[];extraFields=[];$('#draftBudget').value='';draw();
  }
  $('#clearRows').onclick=()=>{ clear();note('已清除预览，当前对比没有变化。'); };
  function stage(input, source, suggested=[],limit=20){
    collect();
    const state=current();
    if(!rows.length){
      $('#importMode').value=state.pristine?'new':'append';
      if(!state.pristine) $('#draftBudget').value=state.budget;
    }
    const n=rows.length;
    for(const r of input){
      if((!r.name && !r.preview) || rows.length>=limit) continue;
      const key=JSON.stringify([r.name,r.price,r.specs,r.values,r.url,r.source||source,r.ocr?r.evidence:null,
        r.merchant?.identity,r.merchant?.seller,r.merchant?.offers]);
      if([...priorShots,...rows].some(x=>x.origKey===key)) continue;
      const observations=(r.observations||[r]).map(x=>ProductSources.observe(x,source,x.merchant?.readAt));
      rows.push({...r,observations,inputName:r.name,originalPrice:readPrice(r.price),
        required:r.ocr?PasteParser.requiredChoice(r.evidence):[],price:r.weakPrice?null:r.price,origKey:key,checked:!r.ocr,source:r.source||source,
        ...emptyEdits()});
    }
    if(rows.length===n) return note(n>=limit?'核对表已满，请先确认或清除。':'没有新增商品，请检查是否重复或缺少名称。',true);
    extraFields.push(...suggested);
    redraw();
    verifyBatch();
    note('新增 '+(rows.length-n)+' 件待核对。'+(input.length>rows.length-n?'已跳过重复、无效或超出容量的条目。':''));
    if($('#draft').getBoundingClientRect().top>window.innerHeight-130) $('#draft').scrollIntoView({block:'start'});
  }

  $('#acceptRows').onclick=()=>{
    if(pending) return;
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
      a._origin?.merchant?.identity===b._origin?.merchant?.identity && a._origin?.merchant?.seller===b._origin?.merchant?.seller &&
      fields.every(f=>String(a[f.key]??'')===String(b[f.key]??''));
    for(const r of rows.filter(row=>row.checked)){
      const price=readPrice(r.price);
      if(r.officialUsed && r.officialUsed===r.invalidRecord)
        return message('「'+r.name+'」的官网复核未通过，请重新核实或清除后录入。');
      if(dispute(r)) return message('请先处理「'+r.name+'」与官网参数的差异。');
      if((r.external && r.name!==r.external.name) || (r.officialUsed && officialFor(r)!==r.officialUsed))
        return message('商品型号已变更，不能沿用旧的官网参数，请恢复型号或重新录入。');
      if(r.matchedModel && ProductSources.matchTitle(r.name)!==r.matchedModel)
        return message('「'+r.name+'」与补充资料的型号不一致，请恢复原型号或重新录入。');
      if(r.matchedVariants && !compatible(r.matchedVariants,r.edits[selectedMode],r.specs))
        return message('「'+r.name+'」的容量组合与已补充的资料不一致，请核对。');
      if(!r.name) return message('勾选的商品需要有名称。');
      if(r.price!=='' && (price==null || price<0)) return message('请检查「'+r.name+'」的价格，未知可以留空。');
      const it={name:r.name,price,_origin:{label:r.source,url:r.url||'',date:today()}};
      if(r.merchant){
        if(draftUnit!=='cny') return message('商品页报价以人民币核对，请改为新建人民币对比。');
        it._origin.merchant=ProductSources.merchantRecord(r.merchant);
        it._origin.required=PasteParser.requiredChoice(r.evidence);
      }
      if(r.reference){
        if(r.reference.name!==r.name) return message('商家旁证属于之前的型号，请重新核对同款报价或移除旁证。');
        it._origin.reference=r.reference;
      }
      if(r.supplement) it._origin.supplement=r.supplement;
      for(const f of fields) it[f.key]=r.edits[selectedMode][f.key]??'';
      const conflict=ProductSources.partConflict(it,fields);
      if(conflict) return message('「'+r.name+'」'+conflict);
      const facts=evidenceFor(r);
      if(r.ocr){
        it._origin.ocr=true;
        it._origin.required=r.required;
        const check=shotStatus(r,facts);
        it._quote=String(check.reason || '截图报价，请核实当前商品版本和到手价').slice(0,250);
        if(r.quoteUrl && !check.verified){
          const card=all('.draft-item')[rows.indexOf(r)];
          card.querySelector('.quote-link').open=true;
          card.querySelector('[data-verify-shot]').focus();
          return message('「'+r.name+'」有报价链接，请核实版本与到手价，或清空链接后待核价加入。');
        }
        if(check.verified){
          it._quoteKey=check.key;
          if(r.verified) facts.unshift(ProductSources.quoteFact(it,fields,draftUnit,check.url,r.verified.time));
        }
      }
      for(const key of ['price',...fields.map(f=>f.key)]){
        const value=it[key];
        if(value==null || value==='' || facts.some(f=>f.key===key && f.value===String(value))) continue;
        facts.push({key,value:String(value),raw:String(value),time:new Date().toISOString(),url:'',source:'核对表手填'});
      }
      it._origin.facts=ProductSources.cleanFacts(facts);
      it._origin.inputName=r.inputName;
      if(!r.ocr && (r.quoteNote || r.ambiguousPrice || Specpick.quoteIssue({name:r.inputName}) ||
         r.warnings?.some(w=>w.includes('多个显存版本')))){
        it._quote=String(r.quoteNote || ('请核对原始报价 · '+r.inputName)).slice(0,250);
      }
      if(r.variants?.length && it.ram_gb && it.storage_gb) it.name+=' ('+it.ram_gb+'+'+it.storage_gb+' GB)';
      if(!used.some(b=>same(it,b)) && !items.some(b=>same(it,b))) items.push(it);
    }
    if(!items.length) return message('请勾选至少一件未重复的商品。');
    if(newMode() && !state.pristine && !confirm('新建会替换当前对比的商品、预算和条件。确定新建吗？')) return;
    const skipped=rows.filter(row=>row.checked).length-items.length;
    const fresh=newMode();
    const remaining=rows.filter(r=>r.ocr && !r.checked);
    apply({fresh,budget,fields,items});
    if(remaining.length || reading){
      // 新建成功后，剩余截图沿用刚建立的对比。保留编辑值、原文和证据，绝不自动勾选。
      priorShots.push(...rows.filter(r=>r.ocr && r.checked).map(({origKey,observations,name,inputName,edits})=>({origKey,observations,name,inputName,edits})));
      rows=remaining;
      if(fresh) for(const r of [...priorShots,...rows]){
        r.edits.append={...r.edits.new};
        if(r.touched) r.touched.append=new Set(r.touched.new);
        if(r.filled) r.filled.append={...r.filled.new};
      }
      $('#importMode').value='append';
      $('#draftBudget').value=budget;
      redraw();
      $('#draftCompare').onclick();
    }else clear();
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
    const query=$('#modelQuery').value;
    const matches=ProductSources.search(query), records=OfficialSpecs.search(query);
    const box=$('#officialMatches');
    box.replaceChildren();
    box.scrollTop=0;
    const title=document.createElement('div');
    title.className='small';
    title.textContent=records.length?'官网快照 · '+records.length+' 款。请核对地区与编号，售价和可选配置另填。':
      '官网目录未命中。可改搜完整料号或品牌，或用商品链接。';
    box.append(title);
    const muji=OfficialSpecs.mujiLink(query);
    if(muji && !records.length){
      title.textContent='未收录该编号，请核对官网实物与包装。';
      const a=document.createElement('a');
      a.href=muji;a.target='_blank';a.rel='noopener noreferrer';
      a.textContent='打开无印良品香港官网核对编号 ↗';
      box.append(a);
    }
    const extra=!OfficialSpecs.match(query) && LiveEvidence.target(query);
    if(extra){
      title.textContent='目录外型号 · 进入核对表后可查厂商规格或导入原页。';
      const b=document.createElement('button');
      b.type='button';b.className='mini';b.textContent='查厂商规格 · '+query;
      b.dataset.extraModel='1';
      b.onclick=()=>stage([{...PasteParser.extract(query),name:query.trim(),price:null,evidence:query}],'手选型号');
      box.append(b);
    }
    for(const record of records){
      const b=document.createElement('button');
      b.type='button';b.className='mini';
      b.textContent=[record.name,record.alias,record.checked].filter(Boolean).join(' · ')+' ＋';
      b.onclick=()=>{
        const row=OfficialSpecs.observation(record);
        row.catalogEntry=true;
        row.officialUsed=record;
        stage([row],row.source);
      };
      box.append(b);
    }
    $('#matches').replaceChildren();
    if(muji && !records.length) return note('官网可能没有该商品，不自动填入规格和价格。');
    if(extra && !matches.length) return note('确认型号后再联网。');
    if(!matches.length && records.length) return note('选择官网目录中的实际版本。');
    if(!matches.length) return note('本机索引中没有匹配的型号。可尝试缩短型号，或改用商品链接、截图和文字。',true);
    note('第三方规格会从 jsDelivr 或 GitHub 读取，可能包含不同地区的版本。');
    for(const m of matches){
      const b=document.createElement('button');
      b.className='mini';b.textContent='第三方 · '+m.name+' →';
      b.onclick=()=>read(async()=>[await ProductSources.lookup(m)],'暂时读不到 GitHub 上的规格。可改用商品页、截图或粘贴文字。');
      $('#matches').appendChild(b);
    }
  }
  $('#searchForm').onsubmit=e=>{e.preventDefault();search();};
  $('#modelQuery').oninput=()=>{$('#matches').replaceChildren();$('#officialMatches').replaceChildren();note('');};
  all('[data-q]').forEach(b=>b.onclick=()=>{$('#modelQuery').value=b.dataset.q;search();});
  $('#productLink').oninput=()=>{
    const u=ProductSources.merchantUrl($('#productLink').value.trim());
    const a=$('#visitProduct');
    a.hidden=!u;
    if(u) a.href=u.href;
    else a.removeAttribute('href');
  };
  $('#linkForm').onsubmit=e=>{
    e.preventDefault();
    const url=$('#productLink').value.trim();
    if(!ProductSources.merchantUrl(url)) return note('仅支持公开 HTTPS 页面，请去掉登录、凭据或订单信息。不能使用 IP 地址或非标准端口。',true);
    read(()=>ProductSources.fromLink(url),'无法直接读取。网站可能限制跨域、需要登录或没有结构化商品资料。可粘贴文字或读取保存的网页文件。');
  };
  $('#pageFile').onchange=function(){
    const file=this.files[0]; this.value='';
    if(!file) return;
    if(file.size>3*1024*1024) return note('文件超过 3 MB，请改用粘贴商品文字。',true);
    read(async()=>ProductSources.fromPage(await file.text()),'文件里没有可读的商品资料，请改用粘贴商品文字。');
  };

  // 切到“粘贴文字”后原样重读，应沿用分栏、重读证据及图号，不能将其当成手填的新报价。
  // 只在原文仍可见时保留文字记录，不保留图片缩略图或用户填入的核价链接。
  let lastScan=null;
  $('#pasteText').addEventListener('input',()=>{lastScan=null;});
  function paste(source='本机粘贴'){
    const txt=$('#pasteText').value.trim();
    if(lastScan && lastScan.text===txt && lastScan.rows.length){
      stage(lastScan.rows,'本机截图识别',[],60);
      return;
    }
    lastScan=null;
    if(!txt || txt.length>30000 || txt.split(/\r?\n/).some(l=>l.length>2000)) return note('请粘贴商品文字，每行不超过 2000 字，每次不超过 3 万字。',true);
    if(/^https?:\/\/\S+$/i.test(txt)){
      panel('page');$('#productLink').value=txt;note('请核对地址，点击「读取商品页」才会访问。');return;
    }
    const result=PasteParser.parse(txt);
    if(!result.rows.length) return note('没有认出商品名称，请把名称放在每件商品的第一行。',true);
    stage(result.rows,source);
  }
  $('#btnPasteGo').onclick=()=>paste();
  $('#btnPasteClear').onclick=()=>{lastScan=null;$('#pasteText').value='';note('');};
  $('#btnPasteSample').onclick=()=>{
    $('#pasteText').value='示例手机 轻享版 12+256\n重量 186g 120Hz 5000mAh 67W 快充\n到手价 ¥2,199\n\n示例手机 长续航版 16+512\n重量 211g 144Hz 6200mAh 90W 快充\n到手价 ¥2,599';
    paste('虚构示例');
  };
  $('#ocrInfo').textContent='一次最多选 6 张。多栏图每 20 件显示一批，合计最多 60 件。可拖入截图或按 Ctrl+V 粘贴。图片只在本机处理。'+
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
  let stopReading=false,discardBatch=false;
  $('#stopShot').onclick=()=>{stopReading=true;result.textContent='正在停止，已读结果会保留。';};
  $('#readShot').onclick=async()=>{
    if(!shots.length || reading) return;
    reading=true;stopReading=false;discardBatch=false;preview(0);
    $('#shotLayout').disabled=true;$('#stopShot').hidden=false;
    const scans=[],failed=[],raw=[],replay=[];
    let added=0,remaining=Math.max(0,60-rows.length);
    let skipped=0;
    const start=Date.now();
    let msg='';
    const tick=()=>{result.textContent=msg+' · '+Math.floor((Date.now()-start)/1000)+' 秒';};
    const timer=setInterval(tick,1000);
    try{
      for(const [i,file] of shots.entries()){
        if(stopReading) break;
        if(!remaining){failed.push((i+1)+'（核对表已满）');continue;}
        const number=i+1;
        const progress=m=>{msg='图 '+number+' / '+shots.length+' · '+m;tick();};
        progress('准备识别…');
        try{
          const onBatch=(cards,start)=>{
            if(discardBatch) return;
            const before=rows.length;
            const parsed=cards.map(({text,preview,retryTitle,priceReads},j)=>{
              raw.push(text);
              return {...PasteParser.cardRow(text,number,start+j+1,retryTitle,priceReads),preview};
            });
            replay.push(...parsed.map(({preview,...row})=>row));
            stage(parsed,'本机截图识别',[],60);
            added+=rows.length-before;
            remaining-=cards.length;
          };
          const out=await LocalOCR.recognize(file,progress,$('#shotLayout').value,()=>stopReading,
            {limit:remaining,onBatch});
          if(out.cards){
            skipped+=out.count-out.cards.length;
          }else if(out && out.length<=30000){
            raw.push(out);
            scans.push({number,text:out});
          }else failed.push(number);
        }catch(e){failed.push(number+'（'+(e.message==='识别超时'?'超时':'图片或识别组件读取失败')+'）');}
      }
      if(discardBatch){result.textContent='已停止后续识别。';return;}
      const parsed=PasteParser.scanRows(scans,true).map(r=>({...r,ocr:true}));
      if(raw.length){
        $('#pasteText').value=raw.join('\n\n');
        lastScan={text:$('#pasteText').value.trim(),rows:replay.concat(parsed)};
      }
      const before=rows.length;
      if(parsed.length) stage(parsed,'本机截图识别',[],60);
      added+=rows.length-before;
      result.textContent=(stopReading?'已停止。':'识别完成。')+
        (added?'新增 '+added+' 件待核对。请对照原图勾选。待核价商品可在卡片内核实后点「确认加入」。':'没有新增商品，请检查重复、裁剪商品区或更换排版。')+
        (skipped?'另有 '+skipped+' 件未读，请分批裁剪。':'')+
        (failed.length?'图 '+failed.join('、')+' 未解析出商品，可裁剪后重试。':'')+
        (raw.length?'可在「粘贴文字」核对原文。':'');
    }finally{
      clearInterval(timer);reading=false;preview(0);
      $('#shotLayout').disabled=false;$('#stopShot').hidden=true;
    }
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
