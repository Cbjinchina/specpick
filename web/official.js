/* 厂商规格白名单。只列已核对的固定参数，不收录价格或随配置变化的内存、硬盘。 */
(function(root,factory){
  if(typeof module!=='undefined' && module.exports) module.exports=factory();
  else root.OfficialSpecs=factory();
})(typeof self!=='undefined'?self:this,function(){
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
  }
  function match(name){
    const input=String(name).normalize('NFKC').toLowerCase().trim().replace(/^【(?:京东自营|官方正品|官方标配)】\s*/,'');
    const stripColor=s=>s.replace(/\s+(?:黑|白|蓝|绿|粉|银|金|紫|灰)色$/,'');
    const base=stripColor(stripColor(input)
      .replace(/(?:\s+|\()(?:\d{1,2}\s*(?:gb?)?\s*\+\s*)?(?:64|128|256|512|1024|2048|[12]tb)\s*(?:gb?)?\)?$/,''));
    const key=base.replace(/苹果/g,'apple').replace(/小米/g,'xiaomi').replace(/红米/g,'redmi')
      .replace(/\s+/g,'').replace(/rtxtm/,'rtx');
    return catalog.find(r=>r.match.test(key) && (!r.specs.vram_gb || base===input))||null;
  }
  const clean=t=>String(t).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  // 必须找到每个字段，且同字段的所有读数一致，避免把另一款的数值拼进来。
  const anchors={
    battery_mah:/(\d+(?:\.\d+)?)mah/g,charge_w:/(\d+(?:\.\d+)?)w(?!h)/g,
    weight_g:/重量:(\d+(?:\.\d+)?)(千克|克)/g,screen_inch:/(\d+(?:\.\d+)?)英寸\(对角线\)/g,
    vram_gb:/memorysize:?(\d+(?:\.\d+)?)gb/g,card_length_mm:/cardsize:?l=(\d+(?:\.\d+)?)w=/g
  };
  function confirm(record,heading,body){
    const text=clean(body);
    if(!catalog.includes(record) || !record.heading.test(clean(heading)) ||
       /推荐商品|推荐产品|其他型号|相关推荐|othermodel|relatedproduct/.test(text)) return false;
    return Object.entries(record.specs).every(([key,expected])=>{
      const hits=[...text.matchAll(anchors[key])];
      return hits.length>0 && hits.every(m=>Number(m[1])*(m[2]==='千克'?1000:1)===expected);
    });
  }
  function confirmPage(record,dom){
    dom.querySelectorAll('script,style,noscript,template,nav,footer,aside,svg,[hidden],[aria-hidden="true"],.recommendations,.related-products').forEach(el=>el.remove());
    const titles=Array.from(dom.querySelectorAll('title,h1'),el=>el.textContent);
    if(!titles.length || !titles.every(t=>record.heading.test(clean(t)))) return false;
    const mains=dom.querySelectorAll('main,[role=main]');
    if(mains.length>1) return false;
    const scope=mains[0]||dom;
    const blocks=scope.querySelectorAll('[data-specifications],#specs,.specifications');
    if(blocks.length>1) return false;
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
  function observation(record,live=false){
    const source=live?'官网在线复核':'官网快照 '+record.checked;
    return {name:record.name,price:null,specs:{...record.specs},raw:{},variants:[],
      source,url:record.url,evidence:record.name+' · '+source};
  }
  return {match,confirm,confirmPage,observation};
});
