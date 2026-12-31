/* 逐页核对的固定字段。checked 是人工查阅日，basis 与 specs 一起给出读数位置和单位。
   不从型号系列推断其他 SKU。国内外存在差异的机型必须带国行标识或进网型号。 */
(function(root,factory){
  if(typeof module!=='undefined' && module.exports) module.exports=factory();
  else root.OfficialCatalog=factory();
})(typeof self!=='undefined'?self:this,function(){
  'use strict';
  const records=[];
  const add=r=>records.push({...r,checked:'2026-12-31'});
  const exact=pattern=>new RegExp('^(?:'+pattern+')$');
  const cn=key=>'(?:国行'+key+'|'+key+'国行)';
  for(const [model,id,g,inch] of [['17',125089,177,6.3],['17 Pro Max',125091,231,6.9]]){
    const key='iphone'+model.replaceAll(' ','').toLowerCase();
    add({name:'iPhone '+model+' 国行',match:exact(cn('(?:apple)?'+key)),
      url:'https://support.apple.com/zh-cn/'+id,heading:exact(key+'-技术规格(?:-官方apple支持\\(中国\\))?'),
      specs:{weight_g:g,screen_inch:inch},basis:'中国技术规格 · 重量（克）和显示屏标称对角线（英寸）'});
  }
  for(const [series,size,id,kg,inch,year] of [['Air',13,126320,1.23,13.6,2026],['Pro',14,125405,1.55,14.2,2025]]){
    const key='macbook'+series.toLowerCase();
    const screen='(?:'+size+'|'+String(inch).replace('.','\\.')+')(?:英寸|寸|inch)?';
    add({name:'MacBook '+series+' '+size+' 英寸 M5',
      match:exact('(?:apple)?'+key+'(?:'+screen+'m5|m5'+screen+')(?:'+year+'年?|\\('+year+'年?\\))?'),
      url:'https://support.apple.com/zh-cn/'+id,
      heading:exact(key+'\\('+size+'英寸,m5\\)-技术规格(?:-官方apple支持\\(中国\\))?'),
      specs:{weight_g:Math.round(kg*1000),screen_inch:inch},
      basis:'中国技术规格 · 重量 '+kg+' 千克换算为克，显示屏标称对角线（英寸）'});
  }
  for(const [model,code,g,inch,mah] of [['X8','PKB110',193,6.59,5630],['X8 Pro','PKC110',215,6.78,5910],
    ['X9','PLJ110',203,6.59,7025],['X9 Pro','PLG110',224,6.78,7500]]){
    const key='find'+model.toLowerCase().replace(' ','');
    const id=code.toLowerCase(), title='oppo'+key;
    add({name:'OPPO Find '+model+' '+code,match:exact(cn(title)+'|(?:oppo|'+title+')?'+id),
      url:'https://www.oppo.com/cn/smartphones/series-find-x/find-'+model.toLowerCase().replace(' ','-')+'/specs/',
      heading:exact(title+'产品参数\\|oppo官方网站|'+key),scope:'#ch-product-param',
      proof:new RegExp('(?:入网|进网设备)型号:'+id+'(?![a-z0-9])'),
      specs:{weight_g:g,screen_inch:inch,battery_mah:mah},
      basis:'中国进网型号 '+code+' · 约重（克）、显示尺寸（英寸）、电池典型值（mAh，非额定容量）',
      anchors:{weight_g:/重量约(\d+(?:\.\d+)?)克/g,screen_inch:/显示尺寸(\d+(?:\.\d+)?)英寸/g,
        battery_mah:/(\d+)mah\/\d+(?:\.\d+)?wh\(典型值\)/g}});
  }
  for(const [model,mah] of [[12,5400],[13,6000]]){
    add({name:'一加 '+model+' 国行',match:exact(cn('(?:一加|oneplus)'+model)),
      url:'https://www.oneplus.com/cn/'+model+'/specs',heading:exact('一加'+model+'参数规格'),scope:'#specs-bottom',
      specs:{screen_inch:6.82,battery_mah:mah,charge_w:100},
      basis:'中国参数规格 · 屏幕尺寸（英寸）、双电芯等效容量（mAh）、有线快充（W）',
      anchors:{screen_inch:/尺寸:(\d+(?:\.\d+)?)英寸/g,battery_mah:/电池:双电芯等效(\d+)mah/g,charge_w:/有线快充:(\d+)w/g}});
  }
  // 只使用对应规格页中标题准确、公开且能直接读取的字段。小米 15 标准版的元数据混入 Pro，未收录。
  for(const [model,mah,w] of [['Redmi K80',6550,90],['Redmi K80 Pro',6000,120],['Xiaomi 15 Ultra',6000,null]]){
    const key=model.replaceAll(' ','').toLowerCase();
    add({name:model+' 国行',match:exact(cn((key.startsWith('redmi')?'(?:xiaomi)?':'')+key)),
      url:'https://www.mi.com/prod/'+model.toLowerCase().replaceAll(' ','-')+'/specs',
      heading:exact(key),meta:w?'keywords':'description',specs:w?{battery_mah:mah,charge_w:w}:{battery_mah:mah},
      basis:w?'国行规格页 keywords · 金沙江电池（mAh）和有线闪充/秒充（W）':'国行规格页 description · 金沙江电池（mAh）',
      anchors:{battery_mah:/(\d+)mah小米金沙江电池/g,charge_w:/(\d+)w(?:闪充|神仙秒充)/g}});
  }
  for(const [series,gpu,gb,mm] of [['DUAL','5060TI',8,229],['DUAL','5060TI',16,229],
    ['PRIME','5070',12,304],['PRIME','5070TI',16,304]]){
    const code=series+'-RTX'+gpu+'-O'+gb+'G', id=code.toLowerCase();
    const title=series==='DUAL'?gb+'gbgddr7ocedition':'ocedition'+gb+'gbgddr7';
    add({name:'华硕 '+code,match:exact('(?:华硕)?(?:asus)?'+id),
      url:'https://www.asus.com/motherboards-components/graphics-cards/'+series.toLowerCase()+'/'+id+'/techspec/',
      heading:exact('asus'+series.toLowerCase()+'geforcertx(?:tm)?'+gpu.toLowerCase()+title+'(?:-techspecs)?'),
      scope:'#productTableBody',proof:new RegExp('model'+id+'graphicengine'),
      specs:{vram_gb:gb,card_length_mm:mm},basis:'ASUS 全球 · Model 料号、Video Memory（GB）和 Dimensions 第一维（mm）',
      anchors:{vram_gb:/videomemory(\d+)gb/g,card_length_mm:/dimensions(\d+(?:\.\d+)?)x\d+x\d+mm/g}});
  }
  for(const [code,model,gb,mm,region] of [
    ['GV-N5070WF3OC-12GD','5070 WINDFORCE OC SFF',12,282,'us/'],
    ['GV-N507TWF3OC-16GD','5070 Ti WINDFORCE OC SFF',16,304,''],
    ['GV-N5070GAMING OC-12GD','5070 GAMING OC',12,327,'']
  ]){
    const id=code.toLowerCase().replace(' ','-?'), key='rtx'+model.toLowerCase().replaceAll(' ','')+gb+'gb?';
    add({name:'技嘉 '+code,alias:'RTX '+model+' '+gb+'G',
      match:exact('(?:技嘉)?(?:gigabyte)?(?:'+id+'|(?:geforce)?'+key+')'),
      url:'https://www.gigabyte.com/'+region+'Graphics-Card/'+code.replace(' ','-')+'/sp',
      heading:exact('geforce'+key.replace('rtx','rtx(?:tm)?')+'(?:graphicscardspecifications-gigabyte(?:unitedstates|global))?'),
      proof:new RegExp(id+'(?=keyfeatures|specifications|memorysize|$)'),specs:{vram_gb:gb,card_length_mm:mm},
      anchors:{card_length_mm:/cardsize:?l=(\d+(?:\.\d+)?)w=\d+h=\d+mm/g},
      basis:'技嘉'+(region?'美国':'全球')+' · 对应料号的 Memory Size（GB）和 Card size L（mm）'});
  }
  for(const [model,gb,id] of [['5060 Ti Ultra OC',16,'cde84371-4dd2-48da-9c8a-8c8376e1998b'],
    ['5070 Ultra W',12,'476c4100-cce2-46ff-aa74-f597e8d23135']]){
    const name='iGame GeForce RTX '+model+' '+gb+'GB', key=name.toLowerCase().replaceAll(' ','');
    add({name:'七彩虹 '+name,match:exact('(?:七彩虹|colorful)?'+key.replace('geforce','(?:geforce)?')+'?'),
      url:'https://www.colorful.cn/home/product?id='+id+'&mid=102',
      heading:exact('(?:七彩虹官网-产品-)?'+key),scope:'h4',proof:exact(key),
      specs:{vram_gb:gb},basis:'七彩虹中国产品页 · 完整板卡标题的显存（GB），未取 FAQ 或同系列尺寸',
      anchors:{vram_gb:/(\d+)gb$/g}});
  }
  return records;
});
