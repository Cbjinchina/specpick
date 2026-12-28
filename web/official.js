/* 厂商规格白名单。只列已核对的固定参数，不收录价格或随配置变化的内存、硬盘。 */
(function(root,factory){
  if(typeof module!=='undefined' && module.exports) module.exports=factory();
  else root.OfficialSpecs=factory();
})(typeof self!=='undefined'?self:this,function(){
  'use strict';
  const date='2026-12-28';
  const catalog=[];
  function add(name,match,url,specs,heading,checks){
    catalog.push({name,match,url,specs,heading,checks});
  }
  for(const [suffix,path,capacity] of [['','redmi-k70',5000],['Pro','redmi-k70-pro',5000],['至尊版','prod/redmi-k70-ultra',5500]]){
    const version=suffix==='至尊版'?'(?:至尊版|ultra)':suffix.toLowerCase();
    add(('Redmi K70 '+suffix).trim(),new RegExp('^(?:xiaomi)?redmik70'+version+'$'),
      'https://www.mi.com/'+path+'/specs',{battery_mah:capacity,charge_w:120},
      new RegExp('^redmik70'+version+'(?:$|[-_|])'),
      [new RegExp('(?:^|[^0-9.])120w(?:\\+|有线快充)'),new RegExp('(?:^|[^0-9.])'+capacity+'mah')]);
  }
  add('iPhone 16',/^(?:apple)?iphone16$/,'https://www.apple.com.cn/iphone-16/specs/',
    {weight_g:170,screen_inch:6.1},/^iphone16-技术规格/,[/重量[:：]170克/,/(?:^|[^0-9.])6\.1英寸\(对角线\)/]);
  for(const [size,screen,kg,id] of [[13,13.6,1.24,122209],[15,15.3,1.51,122210]]){
    const inch='(?:'+size+'|'+String(screen).replace('.','\\.')+')(?:英寸|寸|inch)?';
    add('MacBook Air '+size+' 英寸 M4（2025）',
      new RegExp('^(?:apple)?macbookair(?:'+inch+'m4|m4'+inch+')(?:2025年?)?$'),
      'https://support.apple.com/zh-cn/'+id,{weight_g:Math.round(kg*1000),screen_inch:screen},
      new RegExp('^macbookair\\('+size+'英寸,m4,2025年\\)'),
      [new RegExp('重量[:：]'+String(kg).replace('.','\\.')+'千克'),new RegExp('(?:^|[^0-9.])'+String(screen).replace('.','\\.')+'英寸\\(对角线\\)')]);
  }
  for(const [series,sku,gb,mm] of [['WINDFORCE','WF2OC',16,208],['WINDFORCE','WF2OC',8,208],['GAMING','GAMING-OC',16,281]]){
    const code='GV-N506T'+sku+'-'+gb+'GD';
    const full='(?:geforce)?rtx5060ti'+series.toLowerCase()+'oc'+gb+'gb?';
    add('技嘉 '+code,new RegExp('^(?:技嘉)?(?:gigabyte)?(?:'+code.toLowerCase()+'|'+full+')$'),
      'https://www.gigabyte.com/'+(sku==='WF2OC'&&gb===16?'eu/':'')+'Graphics-Card/'+code+'/sp',
      {vram_gb:gb,card_length_mm:mm},
      new RegExp('^geforcertx(?:tm)?5060ti'+series.toLowerCase()+'oc'+gb+'g(?:graphicscard|$)'),
      [new RegExp('memorysize'+gb+'gb'),new RegExp('cardsizel='+mm+'w=')]);
  }
  function match(name){
    const key=String(name).normalize('NFKC').toLowerCase().trim()
      .replace(/^【(?:京东自营|官方正品|官方标配)】/,'')
      .replace(/(?:\s+|\()(?:\d{1,2}\s*(?:gb?)?\s*\+\s*)?(?:64|128|256|512|1024|2048|[12]tb)\s*(?:gb?)?\)?$/,'')
      .replace(/苹果/g,'apple').replace(/小米/g,'xiaomi').replace(/红米/g,'redmi')
      .replace(/\s+/g,'').replace(/rtxtm/,'rtx');
    return catalog.find(record=>record.match.test(key))||null;
  }
  function confirm(record,heading,body){
    const clean=t=>String(t).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    const title=clean(heading), text=clean(body);
    return catalog.includes(record) && record.heading.test(title) && record.checks.every(re=>re.test(text));
  }
  function observation(record,live=false){
    return {name:record.name,price:null,specs:{...record.specs},raw:{},variants:[],
      source:live?'官网在线复核':'官网快照 '+date,url:record.url,
      evidence:record.name+' · '+(live?'官网在线复核':'官网快照 '+date)};
  }
  return {match,confirm,observation,date};
});
