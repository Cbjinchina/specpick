/* 厂商字段节选由 2027-01-01 的公开页核对。畸形输入、冲突、商家报价均为合成测试。 */
'use strict';
const assert=require('node:assert/strict');
const L=require('./live_evidence.js');
const S=require('./sources.js');
let n=0;
function eq(a,b){assert.deepEqual(a,b);n++;}
function reject(fn){assert.throws(fn);n++;}
const name='华硕 DUAL-RTX5060-O8G';
const board=L.target(name);
eq(L.target('OPPO Find X8 Pro PKB110 12+256'),null);
const h='ASUS Dual GeForce RTX™ 5060 8GB GDDR7 OC Edition - Tech Specs';
const body='Model DUAL-RTX5060-O8G Graphic Engine NVIDIA® GeForce RTX™ 5060 Video Memory 8GB GDDR7 Dimensions 228 x 123 x 50 mm';
eq(L.link(board),'https://www.asus.com/motherboards-components/graphics-cards/dual/dual-rtx5060-o8g/techspec/');
eq(L.extract(board,[h],body).specs,{vram_gb:8,card_length_mm:228});
eq(L.extract(board,[h],body.replace(' mm',' cm')).specs,{vram_gb:8});
for(const wrong of ['RTX 5060 8GB','华硕 RTX 5060 8G','DUAL-RTX5060-O8G-A','DUAL-RTX5060-O8G?token=x',
  '技嘉 DUAL-RTX5060-O8G','GV-N5060GAMING-OC-8GD rev 2','OPPO Find X7','OPPO Find X7 PHZ110 海外版',
  'MacBook Air M3','MacBook Air 13 M3 Pro','MacBook Pro 14 M3 32+512']) eq(L.target(wrong),null);
for(const bad of [body.replace('O8G','O16G'),body.replace('O8G','O8G-A'),body+' Video Memory 16GB',
  body.replace('8GB','16GB'),body+' Dimensions 320 x 122 x 51 mm',body.replace('5060 Video','5060 Ti Video')])
  reject(()=>L.extract(board,[h],bad));
for(const title of [h.replace('5060','5060 Ti'),h.replace('8GB','18GB'),'NVIDIA RTX 5060','ASUS Prime RTX 5060'])
  reject(()=>L.extract(board,[title],body));
const gig=L.target('GV-N5060GAMING OC-8GD');
const gh='GeForce RTX™ 5060 GAMING OC 8G';
const gb='GV-N5060GAMING OC-8GD Key Features Memory Size 8 GB Card size L=281 W=119 H=40';
eq(L.extract(gig,[gh],gb).specs,{vram_gb:8});
reject(()=>L.extract(gig,[gh],gb.replace('GAMING OC','WF2OC')));
reject(()=>L.extract(gig,[gh.replace('GAMING','WINDFORCE')],gb));
const op=L.target('OPPO Find X7 PHZ110 12GB+256GB');
const phone='入网型号：PHZ110 重量 206 克 202 克 运行内存容量 + 机身存储容量 12GB+256GB，16GB+512GB 运行内存 LPDDR5X 显示 尺寸 6.78 英寸（对角线） 额定容量：2430 mAh（双电芯串联设计，等效于 4860 mAh） 典型容量：2500 mAh（双电芯串联设计，等效于 5000 mAh）';
eq(L.extract(op,['Find X7'],phone).specs,{screen_inch:6.78,battery_mah:5000});
for(const input of ['OPPO Find X7 PHZ110','OPPO Find X7 PHZ110 12+512','OPPO Find X7 PHZ111 12+256','OPPO Find X7 Ultra PHZ110 12+256'])
  reject(()=>L.extract(L.target(input),['Find X7'],phone));
const mac=L.target('MacBook Air 13 M3');
const mh='MacBook Air（13 英寸，M3，2024 年） - 技术规格';
const mb='13.6 英寸 (对角线) 重量：1.24 千克';
eq(L.extract(mac,[mh],mb).specs,{screen_inch:13.6,weight_g:1240});
for(const wrong of [mh.replace('13','15'),mh.replace('M3','M3 Pro'),mh.replace('Air','Pro')])
  reject(()=>L.extract(mac,[wrong],mb));
const other=L.target('MacBook Pro 14 M3 Max');
for(const u of ['https://support.apple.com.example.org/zh-cn/123456','https://support.apple.com/zh-cn/123456?token=t',
  'https://support.apple.com/en-us/123456','https://support.apple.com@shop.example.org/zh-cn/123456']) reject(()=>L.link(other,u));
const item={'@type':'Product',name:'ASUS Dual GeForce RTX 5060 8GB DUAL-RTX5060-O8G',sku:'S1',
  offers:{'@type':'Offer',seller:{name:'模拟店铺'},priceCurrency:'CNY',price:2399}};
const result=(x,url='')=>S.productRow({...item,...x},url);
eq(L.sameSku(name,result({})),true);
for(const change of [{brand:'MSI'},{name:item.name+'-A'},{name:item.name.replace('5060','5060 Ti')},{mpn:'DUAL-RTX5060-O8G-A'},
  {name:'其他商品'},{offers:{...item.offers,sku:'S2'}},{offers:[item.offers,item.offers]},
  {offers:{...item.offers,itemOffered:{name:'其他商品'}}},{offers:{...item.offers,seller:undefined}}])
  eq(L.sameSku(name,result(change)),false);
const guide=result({},board.url);
eq(guide.price,null);eq(L.sameSku(name,guide),false);
for(const description of ['会员价','起售价','券后价']){
  const row=result({description});eq(row.price,null);eq(!!row.quoteNote,true);
}
console.log('OK · '+n+' 项目录外型号、区域、来源与报价检查');
