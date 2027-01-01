/* 公开商品页的报价证据。只读当前 Product 内的 Offer，绝不跟随页面提供的链接。
   返回的 price 仅供核对表预览，每一行都有 quoteNote，需人工核实后才可参与推荐。 */
(function(root,factory){
  if(typeof module!=='undefined' && module.exports) module.exports=factory(require('./paste.js'),require('./official.js'));
  else root.MerchantOffers=factory(root.PasteParser,root.OfficialSpecs);
})(typeof self!=='undefined'?self:this,function(parser,official){
  'use strict';
  const list=x=>Array.isArray(x)?x:(x==null?[]:[x]);
  const scalar=x=>typeof x==='string'||typeof x==='number'?String(x).trim():'';
  const id=x=>/^[\p{L}\p{N} ._+:/-]{1,80}$/u.test(scalar(x))&&!scalar(x).includes('://')?scalar(x):'';
  const label=x=>scalar(x?.name??x).replace(/\s+/g,' ').slice(0,80);
  const normalize=x=>scalar(x).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  const fields=['sku','mpn','gtin','gtin8','gtin12','gtin13','gtin14','productID'];
  const labelOf=p=>[id(p.sku)&&'SKU '+id(p.sku),id(p.mpn)&&'料号 '+id(p.mpn)].filter(Boolean).join(' · ');
  const amount=x=>/^\d+(?:\.\d{1,2})?$/.test(scalar(x)) && +x>0 && +x<=1e12?Number(x):null;
  function dateAt(value,end){
    const s=scalar(value);
    if(!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(s)) return NaN;
    const day=new Date(s.slice(0,10)+'T00:00:00Z');
    if(!Number.isFinite(+day) || day.toISOString().slice(0,10)!==s.slice(0,10)) return NaN;
    // 无时间的人民币报价以北京时间自然日为界。含时分但缺时区的报价需人工复核。
    return Date.parse(s.length>10?s:s+(end?'T23:59:59.999+08:00':'T00:00:00+08:00'));
  }
  function terms(obj,now){
    const promo=parser.saleReason([obj.name,obj.description,obj.category].map(scalar).join('\n').normalize('NFKC'));
    if(promo) return promo;
    if(/会员|优惠|活动|折扣|返券|用码|补贴|首购|券价|专属|定金|限购|满赠|起售|指导价|建议售价|分期|促销|\b(?:member\w*|coupon|discount|subscription|msrp|rrp|installments?|from\s*[¥￥\d]|starting at|trade.in)\b/i.test([obj.name,obj.description,obj.category].map(scalar).join(' ')) ||
       ['validForMemberTier','eligibleCustomerType','eligibleQuantity','eligibleTransactionVolume','priceType',
        'billingDuration','billingIncrement','referenceQuantity','discount','coupon','promotion','addOn','advanceBookingRequirement',
        'priceComponent','minPrice','maxPrice','businessFunction'].some(k=>obj[k]!=null))
      return '优惠、资格或计价条件待核实';
    if(obj.ineligibleRegion!=null || obj.areaServed!=null || obj.availableAtOrFrom!=null ||
      (obj.eligibleRegion!=null && !/^(?:CN|中国大陆|中国|China)$/i.test(label(obj.eligibleRegion))) ||
      list(obj.shippingDetails).some(d=>d?.shippingDestination || d?.doesNotShip) ||
      /仅限.{0,10}(地区|省|市)|地区专享|海外版|港版|美版|日版|欧版|国际版/.test([obj.name,obj.description].map(scalar).join(' ')))
      return '地区或配送范围受限，请核实所在地报价';
    if(obj.availability!=null && !/^(?:https?:\/\/schema\.org\/)?InStock$/i.test(scalar(obj.availability)))
      return '库存或销售状态未确认';
    if(obj.itemCondition!=null && !/^(?:https?:\/\/schema\.org\/)?NewCondition$/i.test(scalar(obj.itemCondition)))
      return '商品成色待核实';
    for(const k of ['validFrom','availabilityStarts','priceValidUntil','validThrough','availabilityEnds']){
      if(obj[k]==null) continue;
      const end=!['validFrom','availabilityStarts'].includes(k);
      const t=dateAt(obj[k],end);
      if(!Number.isFinite(t)) return '报价日期或时区无法确认';
      if(end?now>t:now<t) return end?'标价已过期':'标价尚未生效';
    }
    return '';
  }
  function catalogIssue(p){
    const title=official.match(p.name);
    const ids=[p.mpn,p.sku,p.model].map(label).map(official.match).filter(Boolean);
    if(ids.some(r=>r!==title)) return '页面料号与名称未能对应，请按完整料号另查';
    if(!title) return '';
    const brand=normalize(label(p.brand));
    const brands=[
      [/^技嘉/,/^(?:技嘉|gigabyte)$/],[/^华硕/,/^(?:华硕|asus)$/],[/^七彩虹/,/^(?:七彩虹|colorful|igame)$/],
      [/^(?:iPhone|MacBook)/,/^(?:apple|苹果)$/],[/^OPPO/,/^oppo$/],[/^一加/,/^(?:oneplus|一加)$/],
      [/^(?:Xiaomi|Redmi)/,/^(?:小米|红米|xiaomi|redmi)$/]
    ];
    if(brand && brands.some(([model,valid])=>model.test(title.name)&&!valid.test(brand))) return '品牌与官网型号未能对应';
    if(p.mpn && title.specs.vram_gb && official.match(p.mpn)!==title) return '板卡料号与官网型号未能对应';
    return '';
  }
  function binding(p,o,url){
    for(const link of [url,p.url,o.url].filter(Boolean)){
      let u;
      try{u=new URL(link,'https://example.invalid/');}catch{return '报价链接无法核对';}
      for(const [key,value] of u.searchParams){
        if(/^sku(?:_?id)?$/i.test(key) && (!id(p.sku)||value!==id(p.sku))) return '链接指定的 SKU 与报价无法对应';
      }
    }
    if(o.name!=null && !/^(?:售价|价格|现价)[:：]?$/.test(scalar(o.name)) && normalize(o.name)!==normalize(p.name))
      return '报价名称或版本与商品不一致';
    const item=o.itemOffered;
    if(item!=null){
      if(typeof item!=='object'||Array.isArray(item)) return '报价对象不明确';
      if(item['@id']!=null && (!p['@id'] || item['@id']!==p['@id'])) return '报价指向其他商品';
      if(item.name!=null && normalize(item.name)!==normalize(p.name)) return '报价对象的名称或版本不一致';
      if(!item.name&&!item['@id']&&!fields.some(k=>item[k])) return '无法确认报价对象';
    }
    for(const candidate of [o,item].filter(Boolean)){
      for(const key of fields){
        if(candidate[key]!=null && (!id(candidate[key]) || id(candidate[key])!==id(p[key]))) return '报价与商品的 '+key+' 无法对应';
      }
      for(const key of ['model','color','size','brand']){
        if(candidate[key]!=null && (!label(candidate[key]) || normalize(label(candidate[key]))!==normalize(label(p[key]))))
          return '型号、品牌或规格无法对应';
      }
    }
    return '';
  }
  function preview(o){
    if(!o || typeof o!=='object') return '';
    const spec=list(o.priceSpecification)[0]||{};
    const currency=id(o.priceCurrency??spec.priceCurrency)||'币种不明';
    const value=scalar(o.price??spec.price).slice(0,28);
    const range=[scalar(o.lowPrice),scalar(o.highPrice)].filter(Boolean).join('–').slice(0,55);
    const seller=label(o.seller);
    return [labelOf(o),seller,value&&currency+' '+value,range&&currency+' '+range].filter(Boolean).join(' · ');
  }
  function inspect(p,evidence,now=Date.now(),url=''){
    const offers=list(p.offers), o=offers[0]||{}, specs=list(o.priceSpecification);
    const spec=specs[0]||{}, single=offers.length===1;
    const seller=single?label(o.seller):'';
    const identity=labelOf(p);
    const readAt=new Date(now).toISOString();
    const until=scalar(o.priceValidUntil||o.validThrough||spec.validThrough||p.priceValidUntil).slice(0,32);
    const mismatch=catalogIssue(p);
    const regions=list(o.shippingDetails).map(x=>label(x?.shippingDestination?.addressCountry)).filter(Boolean);
    const area=single?[...new Set(regions)].slice(0,4).join(' / '):'';
    const merchant={identity,seller,readAt,until,area,offers:offers.slice(0,6).map(preview).filter(Boolean)};
    let referenceOK=false;
    function result(reason){
      const price=reason?null:amount(o.price??spec.price);
      const note=reason||'仅为页面标价，请核实版本和实际到手价';
      const quoteNote=['商品页待核',note,identity,seller].filter(Boolean).join(' · ');
      return {price,merchant:{...merchant,reason:note},catalogIssue:mismatch,quoteNote,ambiguousPrice:!!reason,referenceOK};
    }
    if(mismatch) return result(mismatch);
    if(p.hasVariant!=null || p.variesBy!=null) return result('多规格父商品的报价不能分配给子商品');
    if(!single) return result(offers.length?'同一商品有多条报价，请核对店铺及版本':'没有可读的独立报价');
    if(!o || typeof o!=='object' || (o['@type']!=null&&!/^(?:https?:\/\/schema\.org\/)?Offer$/.test(scalar(o['@type']))) ||
       ['lowPrice','highPrice','offerCount','offers'].some(k=>o[k]!=null)) return result('汇总或区间报价不能作为单品价格');
    if(Array.isArray(o.seller) || fields.some(k=>p[k]!=null&&!id(p[k]))) return result('店铺或商品标识不唯一');
    if(specs.length>1 || (specs.length && (!specs[0] || typeof specs[0]!=='object' ||
        (spec['@type']!=null&&!/^(?:https?:\/\/schema\.org\/)?(?:Unit)?PriceSpecification$/.test(scalar(spec['@type']))))))
      return result('价格组成不唯一或不明');
    const mismatchOffer=binding(p,o,url) || parser.selectionIssue({name:evidence.replace(/\n/g,' ')},[]);
    // 旁证可展示外币或限地区报价，但不允许跨商品、跨版本、汇总价或币种冲突。
    const currency=o.priceCurrency??spec.priceCurrency;
    referenceOK=!!(identity && seller && !mismatchOffer && amount(o.price??spec.price) &&
      /^[A-Z]{3}$/.test(scalar(currency)) && [p,o,spec].every(x=>x.priceCurrency==null || x.priceCurrency===currency) &&
      (spec.price==null || o.price==null || amount(spec.price)===amount(o.price)));
    const issue=mismatchOffer || parser.saleReason(evidence) || [p,o,spec,o.itemOffered].filter(Boolean).map(x=>terms(x,now)).find(Boolean);
    if(issue) return result(issue);
    if((o.priceCurrency??spec.priceCurrency)!=='CNY' || [spec,o,p].some(x=>x.priceCurrency!=null&&x.priceCurrency!=='CNY'))
      return result('缺少一致的人民币币种');
    if(!amount(o.price??spec.price) || (spec.price!=null && o.price!=null && amount(spec.price)!==amount(o.price)))
      return result('标价缺失、冲突或金额格式不明确');
    return result('');
  }
  // 备份只保留简短、可显示的证据。读取时间不代表店铺更新或成交时间。
  function record(m){
    return {identity:scalar(m.identity).slice(0,180),seller:label(m.seller),readAt:scalar(m.readAt).slice(0,24),
      until:scalar(m.until).slice(0,32),area:scalar(m.area).slice(0,80),offers:list(m.offers).slice(0,6).map(x=>scalar(x).slice(0,320)),
      reason:scalar(m.reason).slice(0,100)};
  }
  function summary(m){
    const offers=m.offers.map(s=>{
      for(const prefix of [m.identity,m.seller]) if(prefix && s.startsWith(prefix+' · ')) s=s.slice(prefix.length+3);
      return s;
    });
    return [m.identity||'未列 SKU',m.seller?'店铺 '+m.seller:'店铺未列',
      offers.length?'原页 '+offers.join(' / '):'原页无明确标价',m.area&&'配送地 '+m.area,m.until&&'标示期限 '+m.until,
      m.readAt&&'读取于 '+m.readAt.replace('T',' ').replace(/\.\d+Z$/,' UTC'),m.reason].filter(Boolean).join(' · ');
  }
  return {inspect,record,summary};
});
