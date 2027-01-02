/* 厂商规格白名单。只列已核对的固定参数，不收录价格或随配置变化的内存、硬盘。 */
(function(root,factory){
  if(typeof module!=='undefined' && module.exports) module.exports=factory(require('./official_catalog.js'));
  else root.OfficialSpecs=factory(root.OfficialCatalog);
})(typeof self!=='undefined'?self:this,function(extra){
  'use strict';
  const catalog=[];
  function add(name,match,url,specs,heading,checked='2026-12-28'){
    catalog.push({name,match,url,specs,heading,checked});
  }
  for(const [suffix,path,capacity] of [['','redmi-k70',5000],['Pro','redmi-k70-pro',5000],['至尊版','prod/redmi-k70-ultra',5500]]){
    const version=suffix==='至尊版'?'(?:至尊版|ultra)':suffix.toLowerCase();
    add(('Redmi K70 '+suffix).trim(),new RegExp('^(?:xiaomi)?redmik70'+version+'$'),
      'https://www.mi.com/'+path+'/specs',{battery_mah:capacity,charge_w:120},
      new RegExp('^redmik70'+version+'(?:$|[-_|](?:技术规格|规格|参数|小米|redmi官网))'));
  }
  for(const [model,id,weight,screen] of [['15',111831,171,6.1],['15 Pro',111829,187,6.1],['16',121029,170,6.1],['16 Pro',121031,199,6.3]]){
    const key='iphone'+model.replace(' ','').toLowerCase();
    add('iPhone '+model,new RegExp('^(?:apple)?'+key+'$'),'https://support.apple.com/zh-cn/'+id,
      {weight_g:weight,screen_inch:screen},new RegExp('^'+key+'-技术规格(?:$|-官方apple支持)'),'2026-12-30');
  }
  for(const [size,screen,kg,id] of [[13,13.6,1.24,122209],[15,15.3,1.51,122210]]){
    const inch='(?:'+size+'|'+String(screen).replace('.','\\.')+')(?:英寸|寸|inch)?';
    add('MacBook Air '+size+' 英寸 M4（2025）',
      new RegExp('^(?:apple)?macbookair(?:'+inch+'m4|m4'+inch+')(?:2025年?|\\(2025年?\\))?$'),
      'https://support.apple.com/zh-cn/'+id,{weight_g:Math.round(kg*1000),screen_inch:screen},
      new RegExp('^macbookair\\('+size+'英寸,m4,2025年\\)(?:$|-技术规格)'));
  }
  for(const [series,sku,gb,mm] of [['WINDFORCE','WF2OC',16,208],['WINDFORCE','WF2OC',8,208],['GAMING','GAMING-OC',16,281]]){
    const code='GV-N506T'+sku+'-'+gb+'GD';
    const full='(?:geforce)?rtx5060ti'+series.toLowerCase()+'oc'+gb+'gb?';
    add('技嘉 '+code,new RegExp('^(?:技嘉)?(?:gigabyte)?(?:'+code.toLowerCase()+'|'+full+')$'),
      'https://www.gigabyte.com/'+(sku==='WF2OC'&&gb===16?'eu/':'')+'Graphics-Card/'+code+'/sp',
      {vram_gb:gb,card_length_mm:mm},
      new RegExp('^geforcertx(?:tm)?5060ti'+series.toLowerCase()+'oc'+gb+'g(?:graphicscard|$)'));
    catalog[catalog.length-1].alias='RTX 5060 Ti '+series+' OC '+gb+'G';
  }
  catalog.push(...extra);
  function match(name){
    const input=String(name).normalize('NFKC').toLowerCase().trim().replace(/^【(?:京东自营|官方正品|官方标配)】\s*/,'');
    const stripColor=s=>s.replace(/\s+(?:黑|白|蓝|绿|粉|银|金|紫|灰)色$/,'');
    const regional=input.replace(/^(.+)\s+国行$/,'国行 $1');
    const base=stripColor(stripColor(regional)
      .replace(/(?:\s+|\()(?:\d{1,2}\s*(?:gb?)?\s*\+\s*)?(?:64|128|256|512|1024|2048|[12]tb)\s*(?:gb?)?\)?$/,''));
    const key=base.replace(/苹果/g,'apple').replace(/小米/g,'xiaomi').replace(/红米/g,'redmi')
      .replace(/\s+/g,'').replace(/rtxtm/,'rtx');
    return catalog.find(r=>r.match.test(key) && (!(r.specs.vram_gb || r.id) || base===input))||null;
  }
  const clean=t=>String(t).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  // 搜索只产生供人选择的目录项。模糊命中从不触发联网、补值或证据优先级。
  function search(query){
    const token=s=>clean(s).replace(/無印良品|无印良品/g,'muji').replace(/苹果/g,'apple').replace(/红米/g,'redmi').replace(/小米/g,'xiaomi')
      .replace(/oneplus/g,'一加').replace(/asus/g,'华硕').replace(/gigabyte/g,'技嘉')
      .replace(/colorful/g,'七彩虹').replace(/[-_]/g,'').replace(/^apple(?=iphone|macbook)/,'');
    const q=token(query), selected=match(query);
    if(!q) return catalog.slice();
    if(selected) return [selected];
    if(q.length<2) return [];
    return catalog.filter(r=>{
      const brand=/^(?:iPhone|MacBook)/.test(r.name)?'Apple':r.name.split(' ')[0];
      return token(r.name).includes(q) || token(brand)===q || (r.alias && token(brand+r.alias).includes(q));
    });
  }
  // 目录外只允许明确指定品牌和校验通过的编号，点击前不发送请求。
  function mujiLink(query){
    const m=clean(query).match(/^(?:muji|無印良品|无印良品)(?:香港)?(\d{13})$/);
    if(!m || [...m[1]].reduce((s,c,i)=>s+Number(c)*(i%2?3:1),0)%10) return null;
    return 'https://www.muji.com.hk/zh/product/'+m[1];
  }
  const publicLinks=new Set(catalog.map(r=>r.url));
  // 必须找到每个字段，且同字段的所有读数一致，避免把另一款的数值拼进来。
  const anchors={
    battery_mah:/(\d+(?:\.\d+)?)mah/g,charge_w:/(\d+(?:\.\d+)?)w(?!h)/g,
    weight_g:/重量:(\d+(?:\.\d+)?)(千克|克)/g,screen_inch:/(\d+(?:\.\d+)?)英寸\(对角线\)/g,
    vram_gb:/memorysize:?(\d+(?:\.\d+)?)gb/g,card_length_mm:/cardsize:?l=(\d+(?:\.\d+)?)w=/g
  };
  function confirm(record,heading,body){
    const text=clean(body);
    if(!catalog.includes(record) || !record.heading.test(clean(heading)) || (record.proof && !record.proof.test(text)) ||
       /推荐商品|推荐产品|其他型号|相关推荐|othermodel|relatedproduct/.test(text)) return false;
    if(record.sizeUnit){
      const ids=[...text.matchAll(/商品編號(\d+)/g)];
      const sizes=[...text.matchAll(/大小/g)];
      if(ids.length!==1 || ids[0][1]!==record.id || sizes.length!==1 ||
         !text.includes('商品編號'+record.id+'大小'+Object.values(record.specs)[0]+record.sizeUnit) ||
         /大小[\d.]+(?:毫升|ml|克|g)(?:[a-z\d×*+/]|套裝)/.test(text)) return false;
    }
    return Object.entries(record.specs).every(([key,expected])=>{
      const hits=[...text.matchAll(record.anchors?.[key]||anchors[key])];
      return hits.length>0 && hits.every(m=>Number(m[1])*(m[2]==='千克'?1000:1)===expected);
    });
  }
  function confirmPage(record,dom){
    dom.querySelectorAll('script,style,noscript,template,nav,footer,aside,svg,[hidden],[aria-hidden="true"],.recommendations,.related-products').forEach(el=>el.remove());
    const titles=Array.from(dom.querySelectorAll('title,h1'),el=>el.textContent);
    if(!titles.length || !titles.every(t=>record.heading.test(clean(t)))) return false;
    if(record.meta){
      const tags=dom.querySelectorAll('meta[name="'+record.meta+'"]');
      return tags.length===1 && confirm(record,titles[0],tags[0].content);
    }
    const mains=dom.querySelectorAll('main,[role=main]');
    if(mains.length>1) return false;
    const scope=mains[0]||dom;
    const blocks=scope.querySelectorAll(record.scope||'[data-specifications],#specs,.specifications');
    if(blocks.length>1 || (record.scope && !blocks.length)) return false;
    const articles=scope.querySelectorAll('article');
    if(articles.length>1) return false;
    const body=blocks[0]||articles[0]||mains[0];
    if(!body) return false;
    // 不把相邻标签两边的数字拼成一个读数。
    const walker=dom.ownerDocument.createTreeWalker(body,4);
    const parts=[];
    while(walker.nextNode()) parts.push(walker.currentNode.textContent);
    return confirm(record,titles[0],parts.join(' ').replace(/(\d)\s+(?=\d)/g,'$1|'));
  }
  const origins=new WeakMap();
  function observation(record,live=false){
    if(!catalog.includes(record)) throw Error('未收录的型号');
    const source=live?'官网在线复核':'官网快照 '+record.checked;
    const row={name:record.name,price:null,specs:{...record.specs},raw:{},variants:[],warnings:[],
      source,url:record.url,evidence:[record.name,source,record.basis].filter(Boolean).join(' · ')};
    origins.set(row,{record,source});
    return row;
  }
  return {match,search,mujiLink,count:catalog.length,confirm,confirmPage,observation,
    origin:row=>origins.get(row),isCatalogUrl:url=>publicLinks.has(url)};
});
