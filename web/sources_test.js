/* node web/sources_test.js · 全部本地合成输入，独立于外部网站与账号。 */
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
console.log('OK · '+n+' 项资料提取与来源检查');
