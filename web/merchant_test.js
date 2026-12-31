/* 合成的 schema.org 商品与报价，本地执行。没有假定任何商家允许跨域读取。 */
'use strict';
const assert=require('node:assert/strict');
const S=require('./sources.js');
const M=require('./merchant.js');
const base={'@type':'Offer',priceCurrency:'CNY',price:'2399.50',sku:'A-256',seller:{name:'模拟店铺'}};
const product={'@type':'Product',name:'OPPO Find X8 PKB110 12+256',sku:'A-256',offers:base};
const page=x=>S.fromPage(JSON.stringify(x),'https://shop.example.org/p?token=hidden');
let n=0;
function eq(actual,expected){assert.deepEqual(actual,expected);n++;}
const row=page(product)[0];
eq(row.price,2399.5);
eq(row.merchant.seller,'模拟店铺');
eq(row.merchant.identity,'SKU A-256');
eq(row.url,'https://shop.example.org/p');
eq(row.quoteNote.includes('待核'),true);
eq(Number.isFinite(Date.parse(row.merchant.readAt)),true);
eq(S.identity(S.observe(row)),null);
for(const key of ['access_token','password','apiKey','session_id','orderId','X-Amz-Signature']){
  eq(S.merchantUrl('https://shop.example.org/p?'+key+'=abc'),null);
}
eq(S.merchantUrl('https://shop.example.org/p?skuId=9876#section').href,'https://shop.example.org/p?skuId=9876');
const blocked=[
  {sku:'A-512'},{name:'OPPO Find X8 PKB110 16+512'},{itemOffered:{name:'OPPO Find X8 Pro 12+256'}},
  {itemOffered:{sku:'A-512'}},{itemOffered:{'@id':'#other'}},{url:'/p?skuId=wrong'},
  {itemOffered:{color:'白色'}},{itemOffered:[{}]},{'@type':'AggregateOffer'},{offers:[base]},
  {lowPrice:100,highPrice:200},{offerCount:1},{priceCurrency:'JPY'},{priceCurrency:['CNY']},
  {price:'-1'},{price:'12.999'},{price:0},{price:'99元起'},{price:[2399]},
  {availability:'https://schema.org/OutOfStock'},{itemCondition:'UsedCondition'},
  {eligibleRegion:'HK'},{eligibleRegion:{name:'上海市'}},{ineligibleRegion:'HK'},
  {shippingDetails:{shippingDestination:{addressCountry:'US'}}},
  {description:'美版到货'},{description:'起售价'},{description:'会员专属'},{description:'月付 89 元'},
  {description:'券后价'},{description:'指导价'},{description:'MSRP'},{description:'首单优惠'},
  {validForMemberTier:{name:'VIP'}},{eligibleQuantity:{minValue:2}},{eligibleTransactionVolume:{minPrice:3000}},
  {priceSpecification:{price:2000}},{priceSpecification:{priceCurrency:'USD'}},
  {priceSpecification:[{price:100},{price:200}]},{priceSpecification:{priceType:'ListPrice'}},
  {priceSpecification:{validForMemberTier:{name:'VIP'}}},{seller:[{name:'A'},{name:'B'}]}
];
for(const extra of blocked){
  const r=S.productRow({...product,offers:{...base,...extra}});
  assert.equal(r.price,null,JSON.stringify(extra));n++;
  eq(!!r.quoteNote && !r.raw.price && !!r.merchant.reason,true);
}
for(const change of [
  {name:'某手机 12+256 / 16+512'},{name:'显卡 RTX 5060 Ti 8G/16G'},
  {name:'笔记本 16+512 / 32+1TB'},{name:'AirPods 4 标准版/降噪版'},{name:'手机 会员专享'},
  {description:'起售 2399 元'},{description:'换购券后价'},{brand:'Samsung'},{mpn:'PKC110'},
  {hasVariant:[product]},{offers:[base,base]},{offers:[base,{...base,price:2500}]},{sku:undefined}
]) eq(S.productRow({...product,...change}).price,null);
eq(S.productRow(product,'https://shop.example.org/?skuId=B').price,null);
eq(S.productRow(product,'https://shop.example.org/?sku=A-256').price,2399.5);
eq(S.productRow({...product,offers:{...base,eligibleRegion:'CN',itemOffered:{name:product.name,sku:product.sku}}}).price,2399.5);
eq(S.productRow({...product,offers:{priceSpecification:{'@type':'UnitPriceSpecification',price:'2350',priceCurrency:'CNY'}}}).price,2350);
const now=Date.parse('2026-12-31T15:59:59Z');
const at=(extra,time=now)=>M.inspect({...product,offers:{...base,...extra}},product.name,time).price;
eq(at({priceValidUntil:'2026-12-31'}),2399.5);
eq(at({priceValidUntil:'2026-12-31'},now+1000),null);
eq(at({validFrom:'2027-01-01'}),null);
eq(at({validFrom:'2027-01-01T00:00:00+08:00'},now+1000),2399.5);
for(const date of ['2026-02-30','2028-02-30','2027-01-01T00:00','2027年1月1日','']) eq(at({validThrough:date}),null);
const sibling={...product,sku:'B-512',name:'OPPO Find X8 PKB110 16+512',offers:{...base,sku:'B-512',price:2899}};
eq(page({'@type':'ProductGroup',offers:base,hasVariant:[product,sibling]}).map(x=>x.price),[2399.5,2899]);
eq(page({...product,hasVariant:[{...sibling,offers:null}]}).map(x=>x.price),[null,null]);
eq(page([product,{...product,offers:{...base,price:2400}},sibling]).map(x=>x.price),[null,null,2899]);
const ref={'@id':'#offer'}, referenced={...product,offers:ref}, offer={...base,...ref};
eq(page({'@graph':[referenced,offer]})[0].price,2399.5);
eq(page({'@graph':[referenced,offer,offer]})[0].price,null);
eq(page({'@graph':[referenced,offer,{...sibling,offers:ref}]}).map(x=>x.price),[null,null]);
eq(page({'@graph':[referenced,{'@type':'Offer','@id':'#other',price:5,priceCurrency:'CNY'}]})[0].price,null);
console.log('OK · '+n+' 项商家标价、绑定与限制检查（合成）');
