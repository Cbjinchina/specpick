/* node web/sources_test.js · 本地合成输入和官网字段节选，独立于外部网站与账号。 */
'use strict';
const assert=require('node:assert/strict');
const P=require('./paste.js');
const S=require('./sources.js');
let n=0;
function eq(actual,expected){assert.deepEqual(actual,expected);n++;}
const model=S.search('红米 K70 至尊版')[0];
eq(model.name,'Xiaomi Redmi K70 Ultra');
eq(S.search('苹果 iPhone 16 Pro')[0].name,'Apple iPhone 16 Pro');
eq(S.search('一加 12')[0].name,'OnePlus 12');
eq(S.search('不存在的型号'),[]);
eq(S.matchTitle('红米 K70 至尊版 12+256'),model);
eq(S.matchTitle('【京东自营】苹果 iPhone 16 Pro 8GB+256GB').name,'Apple iPhone 16 Pro');
eq(S.matchTitle('红米 K70 Pro 16+512').name,'Xiaomi Redmi K70 Pro');
eq(S.matchTitle('Redmi K70 12+256').name,'Xiaomi Redmi K70');
eq(S.matchTitle('一加 12').name,'OnePlus 12');
eq(S.search('红米 K70 至尊版 12+256')[0],model);
for(const title of ['红米 K70 Ultra 手机壳','红米 K70 Pro Max','红米 K70 海外版','K70','红米 K70 / K70 Pro','未知机型']){
  eq(S.matchTitle(title),null);
}
const sample={data:{model:'测试手机',specifications:{
  Memory:{Internal:'128GB 8GB RAM, 256GB 12GB RAM'},Display:{Size:'6.67 inches',Type:'OLED, 120Hz'},
  Body:{Weight:'199 g'}, Battery:{Type:'5000 mAh',Charging:'67W wired, 30W wireless'},
  Platform:{Chipset:'Test Chip'},Misc:{Price:'¥999'}
}}};
const row=S.deviceRow(sample,model);
eq(row.price,null);
eq(row.specs,{screen_inch:6.67,refresh_hz:120,weight_g:199,battery_mah:5000,charge_w:67,chipset:'Test Chip'});
eq(row.variants,[{ram:8,storage:128},{ram:12,storage:256}]);
eq(P.fieldsFor([row]).some(f=>f.key==='storage_gb'),true);
eq(P.project(row,{label:'重量 kg',type:'number'}),0.199);
eq(P.project(row,{label:'屏幕亮度',type:'number'}),null);
eq(P.project(row,{label:'续航 小时',type:'number'}),null);
eq(P.extract('5G 双卡 120Hz').specs,{refresh_hz:120});
eq(P.extract('iPhone 16 Pro 128G 5G').specs,{storage_gb:128});
eq(P.extract('红米 K70 12g+256g 5g').specs,{ram_gb:12,storage_gb:256});
eq(P.parse('例子手机\n2199').rows[0].weakPrice,true);
eq(P.extract('16GB+1TB').specs,{ram_gb:16,storage_gb:1024});
eq(P.extract('12GB+256GB / 16GB+512GB').specs,{});
eq(P.extract('RTX 5060Ti 16GB GDDR7').specs,{vram_gb:16});
eq(P.extract('144Hz 续航 12h 1.2kg').specs,{refresh_hz:144,battery_h:12,weight_g:1200});
const list=P.parse('红米 手机 12+256\n内存 12GB\n电池 5500mAh\n重量 211克\n有线 120W 无线 50W\n原价 2499元 到手价￥2,199.50\n已售 2万件\n小米 手机 8+128\n电池 4500mAh').rows;
eq(list.length,2);
eq(list[0].price,2199.50);
eq(list[0].specs,{ram_gb:12,storage_gb:256,battery_mah:5500,weight_g:211,charge_w:120});
eq(list[1].price,null);
eq(list[1].specs.battery_mah,4500);
for(const amount of ['¥1999 起','¥1999 - ¥2999','原价 2299 元','月付 199 元','¥1999 ¥2999','待确认','约2999元','-100元']){
  eq(P.parse('某牌 手机 '+amount).rows[0].price,null);
}
eq(P.parse('轻薄 手机 ¥1999 120Hz').rows[0].price,1999);
eq(P.parse('手机X 12+256 ¥1999\n手机X 16+512 ¥1999').rows.length,2);
eq(P.parse('手机X\n¥1999\n¥2999').rows[0].price,null);
eq(P.parse('型号 A\n型号 B\n¥2499').rows.map(r=>r.price),[null,2499]);
for(const url of ['javascript:alert(1)','http://shop.com/','https://127.0.0.1','https://[::1]',
  'https://0x7f000001','https://localhost','https://foo.local','https://a:pass@shop.org','https://example.org:1234']){
  eq(S.publicUrl(url),null);
}
eq(S.citation('https://shop.example.org/p?id=100&token=abc#secret'),'https://shop.example.org/p');
const product={'@type':'Product',name:'测试机 8+128',offers:{price:'1300.50',priceCurrency:'CNY'},
  additionalProperty:[{name:'电池容量',value:'5100',unitText:'mAh'}]};
const rows=S.fromPage(JSON.stringify({'@graph':[product]}),'https://shop.example.org/p?t=100');
eq(rows.length,1);
eq(rows[0].price,1300.5);
eq(rows[0].specs.battery_mah,5100);
eq(rows[0].url,'https://shop.example.org/p');
for(const offers of [{price:'123.50',priceCurrency:'USD'},{price:'0',priceCurrency:'CNY'},
  {price:'2499'},{lowPrice:'1',highPrice:'3000',priceCurrency:'CNY'},[product.offers,{price:1999,priceCurrency:'CNY'}]]){
  eq(S.productRow({...product,offers}).price,null);
}
// 同版判断不能仅靠名称前缀，单位统一后再比较。
const parseRow=text=>P.parse(text).rows[0];
const id=text=>S.identity(parseRow(text));
eq(id('红米 K70 至尊版 12+256'),id('Xiaomi Redmi K70 Ultra 12+256'));
eq(id('红米 K70 12+256')===id('红米 K70 Pro 12+256'),false);
eq(id('红米 K70 12+256')===id('红米 K70 16+512'),false);
eq(id('红米 K70'),null);
eq(id('RTX 5060 Ti 16GB'),null);
eq(id('技嘉 RTX 5060 Ti 16GB')===id('技嘉 RTX 5060 Ti 8GB'),false);
eq(id('技嘉 RTX 5060 Ti 16GB')===id('微星 RTX 5060 Ti 16GB'),false);
eq(id('技嘉 RTX 5060 Ti 16GB')===id('技嘉 RTX 5060 16GB'),false);
eq(id('技嘉 RTX 5060 Ti 16GB'),id('技嘉 RTX 5060 Ti 16G'));
eq(P.extract('笔记本 RTX 5060 32GB RAM 1TB SSD').specs,{ram_gb:32,storage_gb:1024});
eq(P.extract('笔记本 RTX 5060 8GB GDDR7 32GB RAM 1TB SSD').specs,{ram_gb:32,storage_gb:1024,vram_gb:8});
eq(P.extract('技嘉 RTX 5060 8GB GDDR7 风扇 2个风扇').specs.fan_count,2);
const x='联想 ThinkPad X1 Carbon Gen 12 16+512';
eq(id(x)===id(x.replace('16+512','32+512')),false);
const a=parseRow(x+'\n重量 1.2kg\n¥7000'),b=parseRow(x+'\n重量 1200克\n¥7100');
eq(S.identity(a)===null,false);
eq(S.identity(a),S.identity(b));
eq(P.project(a,{label:'重量',unit:'kg',type:'number'}),1.2);
const left=S.observe(a,'本机截图 1'),right=S.observe({...b,url:'https://shop.example.org/x?token=secret'},'商品页资料');
const facts=S.factsFor([left,right,left],P.fieldsFor([a,b]));
const sameWeight=S.summarize(facts,'weight_g',1200);
eq(sameWeight.status,'多处一致');
eq(sameWeight.entries.map(e=>e.raw),['1.2kg','1200克']);
eq(sameWeight.entries[1].url,'https://shop.example.org/x');
eq(S.summarize(facts,'price',7000).status,'资料冲突');
eq(S.summarize(facts,'weight_g',1199).changed,true);
eq(S.summarize(S.factsFor([left,left],P.fieldsFor([a])),'weight_g',1200).status,'单一来源');
eq(S.cleanFacts([{key:'price',value:'1',url:'javascript:alert(1)'}])[0].url,'');
const scans=P.scanRows([{number:1,text:'红米 K70 12+256\n电池 5000mAh'},{number:2,text:'红米 K70 12+256\n重量 200g'}]);
const scanFacts=S.factsFor(scans[0].observations.map(r=>S.observe(r)),P.fieldsFor(scans));
eq(scanFacts.filter(f=>f.key==='battery_mah').map(f=>f.source),['本机截图 1']);
eq(scanFacts.filter(f=>f.key==='weight_g').map(f=>f.source),['本机截图 2']);
const O=require('./official.js');
const k70=O.match('红米 K70 至尊版 12+256');
eq(k70.specs,{battery_mah:5500,charge_w:120});
eq(O.match('Xiaomi Redmi K70 Ultra 16GB+512GB'),k70);
eq(O.match('Redmi K70').specs.battery_mah,5000);
eq(O.match('红米 K70 Pro').url.endsWith('/redmi-k70-pro/specs'),true);
eq(O.match('苹果 iPhone 16 128GB').specs.weight_g,170);
eq(O.match('MacBook Air M4 13.6英寸').specs.weight_g,1240);
eq(O.match('MacBook Air 15 英寸 M4 16+512').specs.weight_g,1510);
eq(O.match('技嘉 GV-N506TWF2OC-16GD').specs.vram_gb,16);
eq(O.match('技嘉 GeForce RTX 5060 Ti WINDFORCE OC 8GB').specs.vram_gb,8);
eq(O.match('GV-N506TGAMING-OC-16GD').specs.card_length_mm,281);
for(const name of ['Redmi K70E','Redmi K70 Ultra 海外版','苹果 iPhone 16 Pro Max','iPhone 16 Plus','iPhone 15 Pro 保护壳','GV-N506TWF2OC-16GD 128GB',
  'MacBook Air M4','MacBook Air 13 M3','技嘉 RTX 5060 Ti 16G','GV-N506TWF2OC-16GD rev 2','红米 K70 手机壳']){
  eq(O.match(name),null);
}
eq(O.observation(k70).price,null);
eq(O.confirm(k70,'Redmi K70 至尊版','120W + 5500mAh'),true);
eq(O.confirm(k70,'Redmi K70 至尊版','120W + 15500mAh'),false);
eq(O.confirm(k70,'Redmi K70 Pro','120W + 5500mAh'),false);
eq(O.confirm(k70,'Redmi K70 至尊版','120W + 5000mAh'),false);
eq(O.confirm(O.match('GV-N506TWF2OC-16GD'),'GeForce RTX™ 5060 Ti WINDFORCE OC 16G Graphics Card','Memory Size 16 GB Card Size L=208 W=120 H=40 mm'),true);
eq(O.match('【京东自营】红米 K70 至尊版 12+256 黑色'),k70);
eq(O.match('苹果 iPhone 16 Pro 256GB').specs,{weight_g:199,screen_inch:6.3});
eq(O.match('iPhone 15 Pro 蓝色 512GB').specs.weight_g,187);
eq(O.match('iPhone 15').url,'https://support.apple.com/zh-cn/111831');
for(const title of ['红米 K70','红米 K70 至尊版','红米 K70 Pro','iPhone 15','iPhone 15 Pro','iPhone 16','iPhone 16 Pro',
  'MacBook Air 13 M4','MacBook Air 15 M4','GV-N506TWF2OC-16GD','GV-N506TWF2OC-8GD','GV-N506TGAMING-OC-16GD']){
  const record=O.match(title);
  eq(O.match(record.name),record);
}
for(const text of ['5000mAh + 120W + 5500mAh','120W + 5500mAh 90W','5000mAh 推荐产品 120W + 5500mAh',
  '120Wh + 5500mAh','120W + 5500mAh 其他型号','仅 120W']){
  eq(O.confirm(k70,'Redmi K70 至尊版',text),false);
}
eq(O.confirm(O.match('GV-N506TWF2OC-16GD'),'GeForce RTX™ 5060 Ti WINDFORCE OC 16G Graphics Card',
  'Memory Size 8 GB Card Size L=208 W=120 mm Memory Size 16 GB'),false);
const pro=O.match('iPhone 16 Pro');
const body='重量：199 克，6.3 英寸 (对角线) OLED 全面屏';
eq(O.confirm(pro,'iPhone 16 Pro - 技术规格',body),true);
eq(O.confirm(pro,'iPhone 16 - 技术规格',body),false);
eq(O.confirm(pro,'iPhone 16 Pro - 技术规格',body+' 重量:170 克'),false);
const battery=P.fieldsFor([k70]).find(f=>f.key==='battery_mah');
const [snap,live]=[false,true].map(online=>S.factsFor([O.observation(k70,online)],[battery])[0]);
const other={...live,url:'https://example.org/'};
eq(S.preferred([other,snap,live],battery,k70.name),live);
eq(S.preferred([other,snap],battery,k70.name),snap);
for(const f of [other,{...live,value:'5000'},{...live,source:'商家'}, {...snap,source:'官网快照 2000-01-01'}]){
  eq(S.preferred([f],battery,k70.name),null);
}
for(const field of [{...battery,label:'续航'}, {...battery,unit:'Ah'}, {...battery,type:'text'}, {key:'price',type:'number'}]){
  eq(S.preferred([live],field,k70.name),null);
}
eq(S.preferred([live],battery,'红米 K70 Pro'),null);
eq(O.count,50);
// 香港站同名和同容量都不能代替完整商品编号。手工构造正文验证冲突处理。
const mujiItems=O.search('无印良品');
eq(mujiItems.length,16);
eq(O.search('饼干').length,2);
eq(O.search('黑豆茶').length,1);
eq(O.match('无印良品 水瓶'),null);
eq(O.match('MUJI 4550344295700 128GB'),null);
eq(O.match('4550344295700 ×2'),null);
eq(O.mujiLink('MUJI 4550344593899'),'https://www.muji.com.hk/zh/product/4550344593899');
for(const q of ['4550344593899','MUJI 4550344593898','MUJI 4550344593899?x','MUJI 4550344593899/']) eq(O.mujiLink(q),null);
for(const record of mujiItems){
  eq(O.match(record.id),record);
  eq(O.mujiLink('MUJI '+record.id),record.url);
  const title=record.alias.split(' · ')[0]+' | 無印良品 MUJI';
  const field=P.fieldsFor([record])[0], v=record.specs[field.key];
  const body='商品編號 '+record.id+' 大小 '+v+record.sizeUnit;
  eq(O.confirm(record,title,body),true);
  eq(O.confirm(record,'其他商品',body),false);
  eq(O.confirm(record,title,body.replace(record.id,'4550344593899')),false);
  eq(O.confirm(record,title,body+' 大小 40克'),false);
  eq(O.confirm(record,title,body+'×2'),false);
  eq(O.confirm(record,title,body.replace(record.sizeUnit,'kg')),false);
  eq(field.weight,0);
  eq(P.project(O.observation(record),field),v);
  eq(P.project(O.observation(record),{label:'重量 g',type:'number'}),null);
}
eq(new Set(O.search('').map(r=>r.url)).size,O.count);
for(const record of O.search('')){
  eq(O.match(record.name),record);
  eq(S.citation(record.url),record.url);
  eq(O.observation(record).price,null);
  eq(P.fieldsFor([record]).length,Object.keys(record.specs).length);
}
eq(O.search('RTX 5060 Ti').length,6);
eq(O.search('技嘉 RTX 5070').length,3);
eq(O.search('Apple').length,10);
eq(O.match('苹果 iPhone 17 Pro Max 512GB 国行').specs.weight_g,231);
eq(O.match('MacBook Pro M5 14.2英寸').specs.weight_g,1550);
eq(O.match('ASUS DUAL-RTX5060TI-O8G').specs.vram_gb,8);
eq(O.match('PKB110'),O.match('OPPO Find X8 国行 12+256'));
eq(O.match('一加 13 国行').specs.battery_mah,6000);
eq(O.match('小米 15 Ultra 国行').specs.battery_mah,6000);
eq(O.match('技嘉 GV-N5070GAMING-OC-12GD').specs.card_length_mm,327);
for(const bad of ['iPhone 17 Pro 国行','iPhone 17 美版','小米15 国行','OPPO Find X8','OPPO Find X8 Pro PKB110',
  '一加 13T 国行','OnePlus 13 海外版','MacBook Pro 14 M5 Pro','MacBook Air 15 M5','RTX 5060 Ti',
  '华硕 DUAL-RTX5060TI-O8G 16GB','技嘉 DUAL-RTX5060TI-O8G','七彩虹 iGame RTX 5060 Ti Ultra OC 8GB',
  '七彩虹 iGame RTX 5070 Ultra W OC 12GB','技嘉 GV-N5070WF3OC-12GD rev 2']) eq(O.match(bad),null);
// 2026-12-31 厂商规格页的短节选。错误版本和矛盾数字是合成的反例。
const asus=O.match('DUAL-RTX5060TI-O16G');
const asusTitle='ASUS Dual GeForce RTX™ 5060 Ti 16GB GDDR7 OC Edition - Tech Specs';
const asusBody='Model DUAL-RTX5060TI-O16G Graphic Engine NVIDIA® GeForce RTX™ 5060 Ti Video Memory 16GB GDDR7 Dimensions 229 x 120 x 50mm';
eq(O.confirm(asus,asusTitle,asusBody),true);
for(const bad of [asusBody.replace('O16G','O8G'),asusBody.replace('229','230'),asusBody.replace('mm','cm'),asusBody+' Video Memory 8GB']){
  eq(O.confirm(asus,asusTitle,bad),false);
}
eq(S.partConflict({name:asus.name,vram_gb:8},P.fieldsFor([asus])).includes('16 GB'),true);
const x8=O.match('PKB110');
const x8Body='入网型号：PKB110 重量 约 193 克 显示 尺寸 6.59 英寸（对角线） 电池容量 5630 mAh/21.79 Wh（典型值） 5490 mAh/21.25 Wh（额定值）';
eq(O.confirm(x8,'Find X8',x8Body),true);
eq(O.confirm(x8,'Find X8 Pro',x8Body),false);
eq(O.confirm(x8,'Find X8',x8Body.replace('PKB110','PKC110')),false);
eq(O.confirm(x8,'Find X8',x8Body.replace('典型值','额定值')),false);
const color=O.match('七彩虹 iGame RTX 5060 Ti Ultra OC 16GB');
eq(O.confirm(color,'七彩虹官网-产品-iGame GeForce RTX 5060 Ti Ultra OC 16GB','iGame GeForce RTX 5060 Ti Ultra OC 16GB'),true);
eq(S.citation(color.url+'&private=1'),'https://www.colorful.cn/home/product');
eq(S.preferred([JSON.parse(JSON.stringify(live))],battery,k70.name),null);
eq(S.preferred(S.cleanFacts([live]),battery,k70.name)?.source,'官网在线复核');
eq(S.preferred(S.factsFor([{...O.observation(k70,true)}],[battery]),battery,k70.name),null);
console.log('OK · '+n+' 项资料提取与来源检查');
require('./merchant_test.js');

require('./live_evidence_test.js');
