/* 目录外的厂商页面。只生成固定站点路径，绝不把用户标题、金额或原图发给搜索服务。 */
(function(root,factory){
  if(typeof module!=='undefined' && module.exports) module.exports=factory(require('./official.js'));
  else root.LiveEvidence=factory(root.OfficialSpecs);
})(typeof self!=='undefined'?self:this,function(official){
  'use strict';
  const clean=s=>String(s).normalize('NFKC').trim().replace(/\s+/g,' ');
  const key=s=>clean(s).toUpperCase().replace(/\s/g,'').replace(/RTXTM/g,'RTX');
  const fail=message=>{throw Error(message);};
  function target(name){
    const n=clean(name).toUpperCase();
    let m=n.match(/^(?:华硕\s*)?(?:ASUS\s*)?((DUAL|PRIME|TUF)-RTX([345]\d{3}(?:TI)?)-O?(\d{1,2})G(?:-GAMING)?)$/);
    if(m){
      const [,code,series,chip,gb]=m;
      return {kind:'asus',code,series,chip,gb:+gb,scope:'#productTableBody',
        url:'https://www.asus.com/motherboards-components/graphics-cards/'+series.toLowerCase()+'/'+code.toLowerCase()+'/techspec/'};
    }
    m=n.match(/^(?:技嘉\s*)?(?:GIGABYTE\s*)?(GV-N([345]\d{2})([0T])(?:WF[23]OC|GAMING[ -]OC)-(\d{1,2})GD)$/);
    if(m){
      const code=m[1].replace(' ','-');
      return {kind:'gigabyte',code,chip:m[2]+'0'+(m[3]==='T'?'TI':''),gb:+m[4],scope:'main',
        url:'https://www.gigabyte.com/Graphics-Card/'+code+'/sp'};
    }
    m=n.match(/^OPPO\s*FIND\s*X(\d{1,2})(?:\s*(PRO|ULTRA|S))?\s+(P[A-Z]{2}\d{3})(?:\s+(\d{1,2})\s*(?:GB?)?\s*\+\s*(\d{1,4})\s*(TB?|GB?)?)?$/);
    if(m){
      const [,num,edition='',code,ram,size,unit='']=m;
      const known=official.match(code);
      if(known && key(known.name)!=='OPPOFINDX'+num+edition+code) return null;
      return {kind:'oppo',code,model:'FINDX'+num+edition,ram:+ram||0,storage:+size*(unit.startsWith('T')?1024:1)||0,
        scope:'#ch-product-param',url:'https://www.oppo.com/cn/smartphones/series-find-x/find-x'+num+(edition?'-'+edition.toLowerCase():'')+'/specs/'};
    }
    m=n.match(/^(?:苹果|APPLE)?\s*MACBOOK\s*(AIR|PRO)\s*(13|14|15|16)\s*(?:英寸|寸)?\s*(M[1-9])(?:\s+(PRO|MAX))?(?:\s+\(?((?:20)\d\d)年?\)?)?$/);
    if(m){
      const [,family,inch,chip,edition='',year]=m;
      if(family==='AIR' && edition) return null;
      const code='MacBook '+family+' '+inch+' '+chip+(edition?' '+edition:'');
      return {kind:'apple',code,model:'MACBOOK'+family+'('+inch+'英寸,'+chip+edition,year,scope:'[role=main],main',
        url:code==='MacBook AIR 13 M3'?'https://support.apple.com/zh-cn/118551':''};
    }
    return null;
  }
  function link(t,input){
    if(!t) fail('请先确认完整型号。');
    if(t.url) return t.url;
    if(t.kind==='apple' && /^https:\/\/support\.apple\.com\/zh-cn\/\d{6}$/.test(input)) return input;
    fail('请粘贴 Apple 支持中国站的技术规格页地址，末尾为六位数字。');
  }
  const capacity=(a,b,u)=>a+'+'+(Number(b)*(u.startsWith('T')?1024:1));
  function extract(t,headings,body){
    const text=key(body), specs={}, raw={};
    const check=(v,msg='页面与完整型号、料号或版本不符，未补充。')=>{if(!v) fail(msg);};
    check(headings.length && !/推荐商品|其他型号|RELATEDPRODUCTS/.test(text));
    const all=re=>Array.from(text.matchAll(re),m=>m[1]);
    function field(k,re,unit,min,max,convert=Number){
      const values=all(re).map(convert);
      if(!values.length) return;
      const v=values[0];
      check(v>=min && v<=max && values.every(x=>x===v),'同字段读数有冲突或超出范围，未补充。');
      specs[k]=v;
      raw[k]=t.code+' · '+unit+' '+values[0];
    }
    const titles=headings.map(key);
    if(t.kind==='asus'||t.kind==='gigabyte'){
      const asus=t.kind==='asus';
      const expected=asus?'ASUS'+t.series+'GEFORCERTX'+t.chip:'GEFORCERTX'+t.chip;
      const memory=new RegExp('(?:^|[^0-9])'+t.gb+'GB?(?:GDDR|GRAPHICS|$)');
      check(titles.every(h=>h.startsWith(expected) && !/^(TI|SUPER)/.test(h.slice(expected.length)) &&
        memory.test(h.slice(expected.length)) && (asus?h.includes('GDDR'):
          h.includes(t.code.includes('GAMING')?'GAMINGOC':'WINDFORCEOC'))));
      if(asus){
        check(text.includes('MODEL'+t.code+'GRAPHICENGINE') && all(/((?:DUAL|PRIME|TUF)-RTX[\dA-Z]+-O?\d+G(?:-GAMING)?)/g).every(c=>c===t.code) &&
          all(/GEFORCERTX(\d{4}(?:TI)?(?:SUPER)?)/g).every(chip=>chip===t.chip));
        field('vram_gb',/VIDEOMEMORY(\d+)GB/g,'Video Memory GB',2,96);
        field('card_length_mm',/DIMENSIONS(\d+(?:\.\d+)?)[X×]\d+(?:\.\d+)?[X×]\d+(?:\.\d+)?MM/g,'Dimensions L mm',80,500);
      }else{
        const ids=all(/(GV-N[A-Z0-9-]+?-\d+GD)/g);
        check(ids.length && ids.every(x=>x.replace('GAMINGOC','GAMING-OC')===t.code) && !/GD(?:REV|V\d|-)/.test(text));
        field('vram_gb',/MEMORYSIZE(\d+)GB/g,'Memory Size GB',2,96);
        field('card_length_mm',/CARDSIZEL=(\d+(?:\.\d+)?)W=\d+H=\d+MM/g,'Card size L mm',80,500);
      }
      check(specs.vram_gb===t.gb,'显存与板卡料号无法核对。');
    }else if(t.kind==='oppo'){
      check(t.ram && t.storage,'请在进网型号后填写实际运存与存储组合，再重新核对。');
      check(titles.every(h=>[t.model,'OPPO'+t.model,'OPPO'+t.model+'产品参数|OPPO官方网站'].includes(h)));
      const ids=all(/(?:入网|进网设备)型号:(P[A-Z]{2}\d{3})(?![A-Z0-9])/g);
      check(ids.length && ids.every(x=>x===t.code));
      const storage=text.match(/运行内存容量\+机身存储容量(.{1,180}?)运行内存/)?.[1]||'';
      const pairs=Array.from(storage.matchAll(/(\d{1,2})GB\+(\d{1,4})([TG]B)/g),m=>capacity(m[1],m[2],m[3]));
      if(t.ram) check(pairs.includes(t.ram+'+'+t.storage),'进网型号页没有列出这组运存和存储容量。');
      field('screen_inch',/显示尺寸(\d+(?:\.\d+)?)英寸/g,'显示尺寸 英寸',3,10);
      field('battery_mah',/(?:典型容量:\d+MAH\(双电芯串联设计,等效于)(\d+)MAH\)/g,'双电芯典型等效 mAh',1000,20000);
      if(!specs.battery_mah) field('battery_mah',/(\d+)MAH\/\d+(?:\.\d+)?WH\(典型值\)/g,'典型容量 mAh',1000,20000);
      // 部分配色重量不同，不从第一条取值。
    }else{
      check(titles.every(h=>{
        const stem=h.replace(/-技术规格(?:-官方APPLE支持\(中国\))?$/,'');
        return stem===t.model+')'&&!t.year || stem.startsWith(t.model+',') &&
          /^20\d\d年?\)$/.test(stem.slice(t.model.length+1)) && (!t.year||stem.includes(t.year));
      }));
      field('screen_inch',/(\d+(?:\.\d+)?)英寸\(对角线\)/g,'标称对角线 英寸',10,20);
      field('weight_g',/重量:(\d+(?:\.\d+)?)千克/g,'重量 千克换算 g',500,5000,v=>Math.round(Number(v)*1000));
    }
    check(Object.keys(specs).length,'未找到可核实的固定字段，请打开原页查看。');
    return {specs,raw};
  }
  function parse(t,content,plain=false){
    if(!content || content.length>3*1024*1024) fail('请提供 3 MB 以内的规格资料。');
    if(plain){
      const [heading,...lines]=content.trim().split(/\r?\n/);
      return extract(t,[heading],lines.join(' '));
    }
    const template=document.createElement('template');
    template.innerHTML=content;
    const dom=template.content;
    dom.querySelectorAll('script,style,template,nav,aside,footer,svg,noscript,[hidden],[aria-hidden=true]').forEach(x=>x.remove());
    const sections=dom.querySelectorAll(t.scope);
    if(sections.length!==1 || dom.querySelectorAll('title').length!==1) fail('页面结构不明确，未找到唯一规格区。');
    const walker=dom.ownerDocument.createTreeWalker(sections[0],4), parts=[];
    while(walker.nextNode()) parts.push(walker.currentNode.textContent);
    return extract(t,[...dom.querySelectorAll('title,h1')].map(x=>x.textContent),parts.join(' ').replace(/(\d)\s+(?=\d)/g,'$1|'));
  }
  // 只将同一具体配置的页面作为旁证，不能取相邻商品或略去版本后匹配。
  function sameSku(name,row){
    if(!row.referenceOK || row.catalogIssue || !row.merchant?.offers.length) return false;
    const t=target(name);
    if(!t?.gb) return key(name)===key(row.name) && (t?.kind==='oppo' && !!t.storage ||
      !t && /\d{1,2}\s*(?:GB?)?\s*\+\s*\d{2,4}/i.test(name) && !!row.specs.ram_gb && !!row.specs.storage_gb);
    if(row.specs.vram_gb && row.specs.vram_gb!==t.gb) return false;
    if(row.brand && !(t.kind==='asus'?/^(?:ASUS|华硕)$/:/^(?:GIGABYTE|技嘉)$/).test(key(row.brand))) return false;
    const title=clean(row.name).toUpperCase().replace(/GAMING OC-/g,'GAMING-OC-');
    const codes=title.match(/(?:GV-N|[A-Z]+-RTX)[\dA-Z-]+/g)||[];
    const tokens=(row.merchant.identity||'').toUpperCase().match(/(?:GV-N|[A-Z]+-RTX)[\dA-Z-]+/g)||[];
    return codes.length===1 && codes[0]===t.code && tokens.every(id=>id===t.code) &&
      !/七彩虹|微星|MSI|COLORFUL|REV\s*\.?\s*\d/.test(title) &&
      !(t.kind==='asus'?/技嘉|GIGABYTE/:/华硕|ASUS/).test(title) &&
      [...title.matchAll(/RTX\s*(\d{4}(?:\s*TI)?(?:\s*SUPER)?)/g)].every(m=>key(m[1])===t.chip) &&
      [...title.matchAll(/(\d{1,2})\s*GB?\b/g)].every(m=>+m[1]===t.gb);
  }
  return {target,link,parse,extract,sameSku};
});
