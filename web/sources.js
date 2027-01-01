/* 资料入口。外部请求只在用户主动读取时发出，不携带表单、登录信息或来源页。 */
(function(root, factory) {
  if(typeof module!=='undefined' && module.exports) module.exports=factory(require('./models.js'), require('./paste.js'), require('./official.js'),require('./merchant.js'),require('./live_evidence.js'));
  else root.ProductSources=factory(ModelIndex, PasteParser, OfficialSpecs,MerchantOffers,LiveEvidence);
})(typeof self!=='undefined' ? self : this, function(index, parser, official, merchant, live) {
  'use strict';
  const normalize = name => name.normalize('NFKC').toLowerCase()
    .replace(/红米/g,'redmi').replace(/小米/g,'xiaomi').replace(/一加/g,'oneplus')
    .replace(/(至尊版|至尊|超级大杯)/g,'ultra').replace(/三星/g,'samsung')
    .replace(/苹果/g,'apple').replace(/谷歌/g,'google').replace(/诺基亚/g,'nokia')
    .replace(/摩托罗拉/g,'motorola').replace(/索尼/g,'sony').replace(/[\s_.-]/g,'');
  const names = {apple:'Apple',google:'Google',samsung:'Samsung',xiaomi:'Xiaomi',oppo:'OPPO',
    oneplus:'OnePlus',motorola:'Motorola',nokia:'Nokia',sony:'Sony',vivo:'vivo'};
  const models=[];
  for(const [brand, list] of Object.entries(index.paths)){
    for(const model of list){
      const name=names[brand.split('-')[0]]+' '+model.replaceAll('_',' ');
      models.push({name,key:normalize(name),path:brand+'/'+encodeURIComponent(model)+'/details.json'});
    }
  }
  // 仅剥离可辨认的容量和销售标签，保留 Pro、Ultra、地区及代际后缀。
  function titleKey(query){
    return normalize(String(query).normalize('NFKC')
      .replace(/【(?:官方标配|官方正品|京东自营|全新正品)】/g,' ')
      .replace(/(?:^|\s|[(【])(?:[468]|1[0268]|24|32)\s*(?:GB?)?\s*\+\s*(?:64|128|256|512|1024|2048|[12]\s*TB)\s*(?:GB?)?(?=$|[\s)】])/gi,' ')
      .replace(/[()【】]/g,' ').replace(/(?:智能手机|手机)$/,'').trim());
  }
  function canonical(key){
    return key.replace(/^xiaomiredmi/,'redmi').replace(/^appleiphone/,'iphone');
  }
  const exact=new Map();
  for(const m of models){
    const k=canonical(m.key);
    exact.set(k,exact.has(k)?null:m);
  }
  function matchTitle(query){
    return exact.get(canonical(titleKey(query))) || null;
  }
  function search(query){
    const q=titleKey(query);
    if(q.length<2) return [];
    function rank(m){return (m.key.endsWith(q)?0:100)+m.key.length;}
    return models.filter(m=>m.key.includes(q)).sort((a,b)=>rank(a)-rank(b)).slice(0,10);
  }
  function publicUrl(value){
    let u;
    try{u=new URL(value);}catch{return null;}
    if(u.protocol!=='https:' || u.port || u.username || u.password ||
       !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
       /\.(?:local|localhost|internal|lan|home|arpa|test|invalid|onion)$/i.test(u.hostname)) return null;
    u.hash='';
    return u;
  }
  function citation(value){
    const u=publicUrl(value);
    if(!u) return '';
    // 七彩虹产品 ID 在查询串中。仅保留逐字匹配目录的公开固定链接。
    if(official.isCatalogUrl(u.href)) return u.href;
    u.search='';
    return u.href;
  }
  function merchantUrl(value){
    const u=publicUrl(value);
    if(!u || /;jsessionid=/i.test(u.pathname)) return null;
    for(const key of u.searchParams.keys()){
      if(/token|password|passwd|secret|session|cookie|credential|signature|authorization|^(?:auth|pwd|sid|api[_-]?key|sign|ticket|order[_-]?id)$/i.test(key)) return null;
    }
    return u;
  }
  // 用匿名 CORS 读取公开页面。禁止重定向、认证和代理回退，限制解码前的响应体积。
  async function read(url, timeout=15000) {
    const ctrl=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),timeout);
    try{
      const r=await fetch(url,{signal:ctrl.signal,credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',mode:'cors'});
      if(!r.ok || !r.body) throw Error('页面不可读');
      const reader=r.body.getReader(), decoder=new TextDecoder();
      let size=0, text='';
      while(true){
        const {done,value}=await reader.read();
        if(done) break;
        size+=value.length;
        if(size>3*1024*1024){ ctrl.abort(); throw Error('页面超过 3 MB'); }
        text+=decoder.decode(value,{stream:true});
      }
      return text+decoder.decode();
    } finally{clearTimeout(timer);}
  }
  async function verifyOfficial(name){
    const record=official.match(name);
    if(!record) throw Error('型号不明确');
    const temp=document.createElement('template');
    temp.innerHTML=await read(record.url,9000);
    return official.confirmPage(record,temp.content)?official.observation(record,true):null;
  }
  // 只有本次通过限定厂商路径匿名读取的记录才可获得来源优先级。
  async function lookupEvidence(name,input='',local=null){
    const target=live.target(name);
    const url=live.link(target,input);
    let content=local?.content;
    if(!local){
      try{ content=await read(url,9000); }
      catch{ throw Error('无法在线读取，可能是证书、跨域或网络限制。请打开厂商页后导入 HTML 或粘贴规格。'); }
    }
    const {specs,raw}=live.parse(target,content,!!local?.plain);
    const source=local?'用户提供规格（网址未验证）':'官网在线复核';
    const record={name,url,source,raw,specs,time:new Date().toISOString(),price:null,manual:!!local};
    if(!local) origins.set(record,{record,source});
    return record;
  }
  // 自定义单位、重命名指标、价格、可选配置均不套用白名单的数值。
  function fixedField(record,field){
    return !!record && field.type==='number' && !field.unit &&
      parser.fieldsFor([record]).some(f=>f.key===field.key && f.label===field.label);
  }
  function partConflict(item,fields){
    const inferred=live.target(item.name);
    if(inferred?.ram) return parser.selectionIssue(item,fields);
    const record=official.match(item.name) || (inferred?.gb?{specs:{vram_gb:inferred.gb}}:null);
    if(!record?.specs.vram_gb) return '';
    const conflict=fields.some(f=>parser.metric(f)==='vram_gb' && String(item[f.key]??'').trim() &&
      Number(String(item[f.key]).replace(/\s*GB?$/i,''))!==record.specs.vram_gb);
    return conflict?'厂商料号对应 '+record.specs.vram_gb+' GB 显存，请核对料号与显存':'';
  }
  // 信任只沿内置查询产生的对象传递。导入的 JSON 即使伪造同一来源、数值和 URL 也没有复核资格。
  const origins=new WeakMap();
  function inherit(row,copy){
    const proof=official.origin(row)||origins.get(row);
    if(proof) origins.set(copy,proof);
    return copy;
  }
  function preferred(facts,field,name){
    const record=official.match(name) || facts.map(f=>origins.get(f)?.record).find(r=>r?.name===name);
    if(!fixedField(record,field)) return null;
    const matches=facts.filter(f=>origins.get(f)?.record===record && origins.get(f).source===f.source &&
      f.key===field.key && f.url===record.url &&
      f.value===String(record.specs[field.key]));
    return matches.find(f=>f.source==='官网在线复核') ||
      matches.find(f=>f.source==='官网快照 '+record.checked) || null;
  }
  const plain = s => String(s ?? '').slice(0,2000).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  function deviceRow(json, model){
    const d=json?.data, s=d?.specifications;
    if(!s || !d.model) throw Error('缺少型号或规格');
    const w=plain(s.Body?.Weight), size=plain(s.Display?.Size), screen=plain(s.Display?.Type),
      battery=plain(s.Battery?.Type), charge=plain(s.Battery?.Charging), memory=plain(s.Memory?.Internal),
      chip=plain(s.Platform?.Chipset);
    const data=parser.extract([w,size,screen,battery,charge].join(' \n '));
    // 容量经常有地区或版本差异，不选取其中某个版本。电池容量不折成使用时长。
    if(chip && !/[,/]|\sor\s/.test(chip)) data.specs.chipset=chip;
    if(!/\d\s*W\s*(?:wired|charging)\b/i.test(charge)) delete data.specs.charge_w;
    const variants=[];
    for(const m of memory.matchAll(/(\d+)\s*(TB|GB)\s+(\d+)\s*GB\s+RAM/gi)){
      const storage=Number(m[1])*(m[2].toUpperCase()==='TB'?1024:1);
      const ram=Number(m[3]);
      if(!variants.some(v=>v.ram===ram && v.storage===storage)) variants.push({ram,storage});
    }
    const evidence=[['机型',d.model],['芯片',chip],['重量',w],['屏幕',size],['面板',screen],
      ['电池',battery],['充电',charge],['内存及存储版本',memory]]
      .filter(([,v])=>v).map(([k,v])=>k+' · '+plain(v)).join('\n');
    return {...data, variants, name:plain(d.model), price:null, evidence, source:'GSMArena 资料快照 · bytecharts',
      url:'https://github.com/'+index.repo+'/blob/'+index.rev+'/'+model.path,
      warnings:[...data.warnings,'第三方资料可能与国行有差异。按实际版本补充价格和容量。']};
  }
  async function lookup(model){
    if(!models.includes(model)) throw Error('请选择型号');
    const cdn='https://cdn.jsdelivr.net/gh/'+index.repo+'@'+index.rev+'/'+model.path;
    const raw='https://raw.githubusercontent.com/'+index.repo+'/'+index.rev+'/'+model.path;
    async function load(url,timeout){
      const row=deviceRow(JSON.parse(await read(url,timeout)),model);
      const key=normalize(row.name);
      if(canonical(key)!==canonical(model.key) && normalize(model.name.split(' ')[0])+key!==model.key)
        throw Error('资料与所选型号不符');
      return row;
    }
    try{return await load(cdn,9000);}
    catch{return load(raw,15000);}
  }

  const list=x=>Array.isArray(x)? x : (x?[x]:[]);
  function productRow(p,url=''){
    if(typeof p?.name!=='string' || !p.name.trim()) return null;
    const details=list(p.additionalProperty).slice(0,60)
      .filter(f=>f?.name && f.value!=null)
      .map(f=>plain(f.name)+': '+plain(f.value)+' '+plain(f.unitText));
    if(p.weight?.value && /^(?:GRM|KGM)$/.test(p.weight.unitCode)){
      details.push('重量 '+p.weight.value+(p.weight.unitCode==='GRM'?'g':'kg'));
    }
    const versions=[p.model,p.size,p.color].filter(x=>typeof x==='string').map(plain);
    const evidence=[plain(p.name),...versions,...details,plain(p.description)].filter(Boolean).join('\n');
    const data=parser.extract(evidence);
    const quote=merchant.inspect(p,evidence,Date.now(),url);
    const m=quote.merchant;
    if(quote.price) data.raw.price=['CNY '+quote.price,m.identity||'未列 SKU',m.seller||'店铺未列',m.until&&'截至 '+m.until].filter(Boolean).join(' · ');
    const row={name:plain(p.name),brand:plain(p.brand?.name??p.brand),evidence,...data,...quote};
    if(manufacturer(url) || manufacturer(p.url) || manufacturer(p.offers?.url) || /指导价|建议零售价|\b(?:MSRP|RRP)\b/i.test(evidence)){
      holdPage(row,'厂商页面或指导价，不能作为商家交易报价');
      row.referenceOK=false;
    }
    return row;
  }
  function manufacturer(url){
    return /(?:^|\.)(?:mi\.com|apple\.com|oppo\.com|oneplus\.com|asus\.com|gigabyte\.com|colorful\.cn|nvidia\.com|amd\.com)$/.test(publicUrl(url)?.hostname||'');
  }
  // 不把外部页面插进当前文档。template 的内容保持惰性，忽略脚本和图片等资源。
  function fromPage(html, url=''){
    if(html.length>3*1024*1024) throw Error('页面过大');
    const rows=[], products=[], references=new Map();
    const visit=(obj,depth=0)=>{
      if(!obj || typeof obj!=='object' || depth>8 || products.length>=100) return;
      if(Array.isArray(obj)){obj.forEach(x=>visit(x,depth+1));return;}
      if(list(obj['@type']).some(t=>/(?:^|\/)Product$/i.test(t)) && obj.name){
        products.push(obj);
      }
      // 仅解析本页唯一的 Offer 引用。重复 ID 不取第一条，也不请求其他资源。
      const id=obj['@id'];
      if(typeof id==='string' && id && obj['@type']) references.set(id,references.has(id)?null:obj);
      for(const k of ['@graph','mainEntity','itemListElement','item','hasVariant']) visit(obj[k],depth+1);
    };
    function structured(){
      const ref=o=>o?.['@id'] && Object.keys(o).length===1?o['@id']:null;
      const uses=new Map();
      for(const p of products) for(const o of list(p.offers)){
        const id=ref(o);
        if(id) uses.set(id,(uses.get(id)||0)+1);
      }
      for(const p of products){
        const offers=list(p.offers).map(o=>uses.get(ref(o))===1?references.get(ref(o))||o:o);
        const row=productRow({...p,offers},url);
        if(row) rows.push(row);
        if(rows.length===20) break;
      }
    }
    if(/^[\s\uFEFF]*[\[{]/.test(html)){visit(JSON.parse(html));structured();}
    else {
      const temp=document.createElement('template');
      temp.innerHTML=html;
      const dom=temp.content;
      for(const tag of dom.querySelectorAll('script[type="application/ld+json" i]')){
        try{visit(JSON.parse(tag.textContent));}catch{/* 一条数据损坏不影响同页其他商品 */}
      }
      structured();
      const metaAll=k=>Array.from(dom.querySelectorAll('meta[property="'+k+'"]'),t=>t.content);
      const meta=k=>{
        const values=metaAll(k);
        return values.length===1?values[0]:undefined;
      };
      const amounts=metaAll('product:price:amount');
      if(amounts.length && rows.length){
        for(const row of rows) if(row.price && (rows.length>1 || amounts.length!==1 ||
          Number(amounts[0])!==row.price || meta('product:price:currency')!=='CNY'))
          holdPage(row,'页面元数据的价格或版本与商品报价无法对应');
      }
      if(!rows.length){
        if(meta('og:type')?.includes('product') || meta('product:price:amount')){
          const row=productRow({name:meta('og:title'),description:meta('og:description'),
            offers:{price:meta('product:price:amount'), priceCurrency:meta('product:price:currency')}},url);
          if(row) rows.push(row);
        }
      }
      // 普通参数页只接收单一标题和成对的表格字段，页面中的零散数字不当作报价。
      if(!rows.length && dom.querySelectorAll('h1').length===1){
        const name=plain(dom.querySelector('h1').textContent);
        const props=[], offers=[];
        for(const tr of Array.from(dom.querySelectorAll('tr')).slice(0,200)){
          if(tr.cells.length!==2) continue;
          const [key,value]=Array.from(tr.cells,c=>plain(c.textContent));
          if(!key || !value) continue;
          if(/^(?:价格|售价|到手价|会员价|券后价|指导价|起售价|原价)[：:]?$/.test(key)){
            const quote=value.normalize('NFKC').match(/^(?:¥\s*)?(\d+(?:\.\d+)?)\s*元?$/);
            offers.push(quote && /[元¥￥]/.test(value)?{priceCurrency:'CNY',price:quote[1],name:key}:{});
          } else if(/屏幕|刷新率|重量|充电|快充|电池|内存|存储|芯片|处理器|显存|续航|硬盘/.test(key)){
            props.push({name:key,value});
          }
        }
        const row=productRow({name,additionalProperty:props,offers},url);
        if(row && props.length>=2 && Object.keys(row.specs).length) rows.push(row);
      }
      dom.querySelectorAll('script,style,noscript,nav,footer,template').forEach(el=>el.remove());
      const visible=(dom.querySelector('main')||dom).textContent.normalize('NFKC');
      const terms=parser.saleReason(visible) || /指导价|建议售价|仅限.{0,10}(地区|省|市)|\b(?:msrp|rrp|members? only|starting at)\b/i.test(visible);
      if(terms) for(const row of rows) if(row.price) holdPage(row,'页面含优惠或非单一售价，无法确定适用商品');
    }
    if(!rows.length) throw Error('没有可读的商品结构化资料');
    const prices=new Map();
    for(const r of rows){
      if(!r.price) continue;
      const key=JSON.stringify([r.merchant.identity||[r.name,r.specs],r.merchant.seller]);
      const other=prices.get(key);
      if(other && (other.price!==r.price || other.name!==r.name)){
        for(const row of [r,other]) holdPage(row,'同一商品存在不同标价，请核对版本与店铺');
      }else prices.set(key,r);
    }
    return rows.map(r=>({...r,url:citation(url),source:url?'商品页资料':'本地商品页文件'}));
  }
  function holdPage(row,reason){
    row.price=null;
    delete row.raw.price;
    row.merchant.reason=reason;
    row.quoteNote='商品页待核 · '+reason;
    row.ambiguousPrice=true;
  }
  async function fromLink(value){
    const u=merchantUrl(value);
    if(!u) throw Error('请使用公开 HTTPS 商品页');
    return fromPage(await read(u.href),u.href);
  }
  // 同一批中只核对完整型号与关键配置一致的商品，不凭相似名称合并候选。
  function identity(row){
    if(row.merchant) return null;
    const s=row.specs||{}, title=row.name.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
    const phone=matchTitle(title);
    if(phone && s.ram_gb && s.storage_gb) return JSON.stringify([phone.path,s.ram_gb,s.storage_gb]);
    if(!/\d/.test(title)) return null;
    if(s.ram_gb && s.storage_gb && /笔记本|游戏本|轻薄本|thinkpad|macbook|laptop|notebook|拯救者|灵耀|小新/i.test(title))
      return JSON.stringify(['laptop',title,s.ram_gb,s.storage_gb,s.vram_gb||null]);
    if(s.vram_gb && /(?:RTX|GTX|RX)\s*\d{3,4}/i.test(title) &&
      /技嘉|华硕|七彩虹|微星|万丽|电竞叛客|索泰|影驰|盈通|蓝宝石|华擎|gigabyte|asus|msi|zotac|sapphire/i.test(title))
      return JSON.stringify(['gpu',title.replace(/(\d+)gb\b/g,'$1g'),s.vram_gb]);
    return null;
  }
  function observe(r,source,time=new Date().toISOString()){
    return inherit(r,{name:r.name,price:r.weakPrice?null:r.price,specs:{...r.specs},raw:r.raw||{},values:r.values,merchant:!!r.merchant,
      source:r.source||source,url:citation(r.url),time});
  }
  function cleanFacts(facts){
    if(!Array.isArray(facts)) return [];
    return facts.slice(0,400).filter(f=>f && typeof f.key==='string' && typeof f.value==='string')
      .map(f=>{
        let source=String(f.source||'未标注');
        if(/^官网/.test(source) && !origins.has(f)) source='保存记录（未复核）· '+source;
        return inherit(f,{key:f.key.slice(0,100),value:f.value.slice(0,160),raw:String(f.raw??f.value).slice(0,160),
          source:source.slice(0,80),time:String(f.time||'').slice(0,24),url:citation(f.url)});
      });
  }
  function factsFor(observations,fields){
    const facts=[], seen=new Set();
    for(const obs of observations){
      const origin=origins.get(obs)||official.origin(obs);
      for(const field of [{key:'price'},...fields]){
        if(origin && !fixedField(origin.record,field)) continue;
        const key=field.key;
        const v=key==='price'?obs.price:parser.project(obs,field);
        if(v==null || v==='') continue;
        const raw=obs.raw?.[key==='price'?key:parser.metric(field)]??v;
        const id=JSON.stringify([key,v,obs.source,obs.url,raw,!!origin]);
        if(seen.has(id)) continue;
        seen.add(id);
        facts.push(inherit(obs,{key,value:String(v),raw:String(raw),source:obs.source,time:obs.time,url:obs.url}));
      }
    }
    return cleanFacts(facts);
  }
  // 人工核价是带日期的选择记录，不能视为又一个独立来源或自动验真。
  function quoteFact(item,fields,unit,link='',time=new Date().toISOString()){
    const url=citation(link);
    const amount=unit==='vp'?item.price+' 点券':'¥'+item.price;
    const specs=fields.filter(f=>['ram_gb','storage_gb','vram_gb'].includes(parser.metric(f)) && item[f.key])
      .map(f=>f.label+' '+item[f.key]);
    const raw=[amount,item.name,...specs].join(' · ');
    return {key:'price',value:String(item.price),raw,time,url,source:url?'人工核价 · 自填链接（未联网验证）':'人工核价'};
  }
  function summarize(facts,key,current){
    const entries=facts.filter(f=>f.key===key);
    const token=v=>String(v).normalize('NFKC').trim().toLowerCase();
    const values=new Set(entries.map(f=>token(f.value)));
    const sources=new Set(entries.filter(f=>f.source!=='核对表手填' && !f.source.startsWith('人工核价')).map(f=>f.url||f.source));
    const changed=entries.length>0 && !values.has(token(current??''));
    const status=values.size>1?'资料冲突':sources.size>1?'多处一致':sources.size?'单一来源':entries.length?'手动录入':'无来源记录';
    return {entries,status,changed};
  }
  return {lookupEvidence,verifyOfficial,fixedField,partConflict,preferred,identity,observe,cleanFacts,factsFor,quoteFact,summarize,search,matchTitle,lookup,deviceRow,publicUrl,citation,fromLink,fromPage,productRow,count:models.length,
    merchantUrl,manufacturer,merchantRecord:merchant.record,merchantSummary:merchant.summary};
});
