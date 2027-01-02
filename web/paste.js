/* 本机解析商品卡文字。保留原文供核对，不用型号或销量补价格。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.PasteParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 单位固定。只把可直接比较的数值作为评分项。屏幕大小、存储版本需用户自行取舍。
  const METRICS = {
    package_g: ['标称规格 g', 0], package_ml: ['标称规格 mL', 0],
    ram_gb: ['运行内存 GB', 2], storage_gb: ['存储 GB', 2], battery_mah: ['电池容量 mAh', 3],
    charge_w: ['有线充电 W', 2], refresh_hz: ['刷新率 Hz', 2], weight_g: ['重量 g', 2, 'lower'],
    screen_inch: ['屏幕尺寸 英寸', 0], battery_h: ['续航 小时', 3],
    card_length_mm: ['显卡长度 mm', 0], vram_gb: ['显存 GB', 3], fan_count: ['风扇数量', 0], chipset: ['芯片', 0, 'text']
  };
  function fieldsFor(rows) {
    return Object.entries(METRICS).filter(([k]) => rows.some(r => r.specs[k] != null ||
      (r.variants?.length && ['ram_gb','storage_gb'].includes(k))))
      .map(([key,[label,weight,dir]]) => ({key,label,weight,shape:'span',
        direction: dir === 'lower' ? 'lower' : 'higher', type: dir === 'text' ? 'text' : 'number'}));
  }

  const boardBrand=/七彩虹|技嘉|华硕|微星|万丽|影驰|索泰|电竞叛客|铭瑄|铭鑫|映众|耕升|盈通|蓝宝石|迪兰|撼讯|Colorful|Gigabyte|Zotac|Sapphire/i;
  const boardBrands=[/七彩虹|Colorful/i,/技嘉|Gigabyte/i,/华硕|ASUS/i,/微星|MSI/i,
      /万丽|Manli/i,/影驰|Galax/i,/索泰|Zotac/i,/电竞叛客|AXGaming/i,/铭瑄|Maxsun/i,
      /铭鑫/,/映众|Inno3D/i,/耕升|Gainward/i,/盈通|Yeston/i,/蓝宝石|Sapphire/i,/迪兰/,/撼讯|PowerColor/i];
  // 只核对独立显卡标题。同一厂商的中英文并列不算冲突。
  function boardConflict(name){
    if(boardBrands.filter(re=>re.test(name)).length>1) return '标题含多个显卡品牌，请只保留实际购买的品牌';
    const chips=new Set(Array.from(name.matchAll(/(?:RTX|GTX|RX)\s*\d{4}(?:\s*Ti)?(?:\s*Super|\s*XTX?\b)?/gi),
      m=>m[0].toUpperCase().replace(/\s/g,'')));
    return chips.size>1?'标题含多个显卡型号，请只保留实际购买的型号':'';
  }
  const tidy = v => String(v ?? '').normalize('NFKC').replace(/[ \t]+/g,' ').trim();
  function extract(text) {
    const s = tidy(text);
    const specs = {}, raw = {}, warnings = [];
    function take(key, re, min, max, convert) {
      const vals = new Set();
      for (const m of s.matchAll(re)) {
        const n = convert ? convert(m) : Number(m[1]);
        if (n >= min && n <= max) {
          vals.add(n);raw[key]=m[0].replace(/^[^0-9]+/,'').trim();
        }
      }
      if (vals.size === 1) specs[key] = [...vals][0];
      if (vals.size > 1) warnings.push(METRICS[key][0] + ' 有多种数值，请确认版本');
    }
    take('battery_mah', /([\d,.]+)\s*(?:mAh\b|毫安时)/gi, 100,100000,m=>Number(m[1].replace(/,(?=\d{3}$)/,'')));
    take('refresh_hz', /(\d{2,3})\s*(?:Hz\b|赫兹)/gi, 24, 999);
    take('weight_g', /(?:^|[^\w.+])(\d+(?:\.\d+)?)\s*(kg\b|千克|公斤|克|g\b)(?!\s*(?:\+|内存|显存|存储|硬盘|RAM|DDR|GDDR|版))/g, 1,50000,
      m=>m[2]==='g' && +m[1]<=5 ? NaN : Math.round(Number(m[1])* (/kg|千克|公斤/.test(m[2]) ? 1000000 : 1000))/1000);
    take('screen_inch', /(\d+(?:\.\d+)?)\s*(?:英?寸|inch(?:es)?\b)/gi, 1, 150);
    take('battery_h', /(?:续航|使用时间|电池寿命)\s*[:约]?\s*(\d+(?:\.\d+)?)\s*(?:小时|h\b)/gi, 0.1,500);
    take('fan_count', /(?:^|[^A-Za-z0-9.])([1-9])\s*(?:个)?风?扇/g, 1, 9);
    // 有些独立板卡标题省略了 RTX。品牌、芯片编号和板卡系列须同时出现。
    const board=boardBrand.test(s)
      && /(?<!\d)[2-5]0[3-9]0(?!\d)/.test(s)
      && /战斧|DUO|Ultra\s*W|X[23]W|风魔|魔鹰|雪鹰|雪狐|星曜|WINDFORCE|TUF|VENTUS|GAMING\s*OC/i.test(s);
    const video=board || /显卡|显存|GDDR|VRAM|(?:RTX|GTX|RX)\s*\d/i.test(s);
    const wired = s.replace(/无线(?:快充|充电)?\s*:?\s*\d+\s*W/gi,' ')
      .replace(/\d+\s*W\s*(?:磁吸)?(?:无线|wireless)/gi,' ');
    if (!video && !/电源|整机功耗|TDP/i.test(wired)) {
      const watts = new Set([...wired.matchAll(/(?:^|[^\w.])(\d{1,3})\s*(?:W\b|瓦)/gi)].map(m=>+m[1]).filter(n=>n>0));
      if(watts.size===1) specs.charge_w = [...watts][0];
      if(watts.size>1) warnings.push('充电功率有多种数值，请确认有线功率');
    }
    // 12+256、12 GB + 1 TB、16GB RAM。不能把 5G 网络、显存或型号当作机身容量。
    const pairs = /(?:^|[^\d.])(\d{1,2})\s*(?:GB?)?\s*\+\s*(\d{1,4})\s*(TB?|GB?)?(?![\dA-Za-z])/gi;
    if(video && specs.weight_g<=96 && /\dg$/i.test(raw.weight_g.replace(/\s/g,''))){
      delete specs.weight_g;delete raw.weight_g;
    }
    const gpuPair=video && !/笔记本|游戏本|主机|整机|硬盘|储存|内存|SSD|RAM\b/i.test(s) && /(?<![\d.])\d{1,2}\s*GB?\s*\+\s*\d{1,2}\s*GB?\b/i.test(s);
    if(video){
      // 整机中无法仅按容量区分内存与显存，必须见到明确的显存标签。
      const system=/笔记本|游戏本|轻薄本|整机|主机|台式机|一体机|工作站|(?<!G)DDR[345]|laptop|notebook|desktop|(?:i[3579]|R[3579])[- ]?\d{4}|内存|(?<!V)RAM\b|SSD|硬盘|存储|\d\s*G[B]?\s*\+/i.test(s);
      const sizes=new Set([...s.matchAll(/(?<![\d.])(\d{1,2})\s*GB?(?![a-z])/gi)].map(m=>+m[1]));
      const alternatives=/(?<!\d)\d{1,2}\s*(?:GB?)?\s*(?:\/|、|或)\s*\d{1,2}\s*GB?\b/i.test(s);
      const explicit=/(?:显存|VRAM)\s*:?\s*\d+\s*GB?|\d+\s*GB?\s*(?:GDDR|显存|VRAM)/i;
      if((!system && (sizes.size>1 || alternatives)) || gpuPair){
        warnings.push('含多个显存版本，请核实对应报价');
      }else if(explicit.test(s)){
        take('vram_gb',/(?:(?:显存|VRAM)\s*:?\s*|(?<![\d.])(?=\d+\s*GB?\s*(?:GDDR|显存|VRAM)))(\d+)\s*GB?/gi,2,96);
        if(!specs.vram_gb && warnings.some(w=>w.startsWith('显存'))) warnings.push('含多个显存版本，请核实对应报价');
      }else if(!system){
        take('vram_gb',/(?<![\d.])(\d{1,2})\s*GB?\b(?!\s*(?:\+|内存|RAM|DDR|SSD|硬盘|存储|ROM))/gi,2,96);
      }
    }
    const memory = gpuPair?'':[...s.matchAll(pairs)].map(m => m[1]+'GB RAM '+m[2]+(m[3]||'GB')+' ROM').join(' ');
    const t = s + ' ' + memory;
    function memoryValue(key, prefix, suffix, low, high) {
      const re = new RegExp('(?:'+prefix+')\\s*:?\\s*(\\d{1,4})\\s*([GT])B?|(?:^|[^\\d.])(\\d{1,4})\\s*([GT])B?\\s*(?:'+suffix+')','gi');
      const vals = new Set([...t.matchAll(re)].map(m=>+(m[1]||m[3])*(/T/i.test(m[2]||m[4])?1024:1))
        .filter(n=>n>=low && n<=high));
      if(vals.size===1){
        specs[key]=[...vals][0];
        const m=re.exec(s);
        if(m) raw[key]=m[0].trim();
      }
      if(vals.size>1) warnings.push(METRICS[key][0]+' 有多个版本');
    }
    memoryValue('ram_gb','运行内存|运存|(?<!机身)内存|(?<!V)RAM','RAM|运行内存|运存|内存|LPDDR',1,512);
    memoryValue('storage_gb','存储(?:容量)?|机身内存|硬盘|ROM|SSD','ROM|存储|SSD|硬盘',16,16384);
    if(!video && !memory && !/RAM|运存|内存/i.test(s)){
      take('ram_gb', /(?:^|[^\d.])(\d{1,2})\s*GB\b/gi, 2, 48);
      take('storage_gb', /(?:^|[^\d.])(\d{1,4})\s*([Gg][Bb]|[Tt][Bb]|G|T)\b/g, 64,16384,m=>+m[1]*(/^[Tt]/.test(m[2])?1024:1));
    }
    const chip = s.match(/(?:骁龙|天玑|麒麟|Snapdragon|Dimensity)\s*\d+[a-z]?(?:\s*(?:Gen\s*\d+|至尊版|Elite|\+))?/i);
    if(chip) specs.chipset = chip[0];
    if(specs.charge_w) raw.charge_w=wired.match(/(?:^|[^\w.])(\d{1,3}\s*(?:W\b|瓦))/i)?.[1];
    if(specs.ram_gb && specs.storage_gb && memory){
      const pair=s.match(pairs)?.[0].replace(/^[^0-9]+/,'').trim();
      if(pair) raw.ram_gb=raw.storage_gb=pair;
    }
    return {specs,warnings,raw};
  }

  function metric(field) {
    const label = String(field.label || field.key);
    const aliases = [
      [/^(?:标称规格 g|package_g)$/i,'package_g'], [/^(?:标称规格 mL|package_ml)$/i,'package_ml'],
      [/显卡长度|card_length_mm/i,'card_length_mm'], [/显存|vram/i,'vram_gb'], [/存储|硬盘|机身内存|SSD|ROM/i,'storage_gb'],
      [/运存|内存|RAM/i,'ram_gb'], [/电池容量|mAh|毫安时/i,'battery_mah'],
      [/续航|battery_h/i,'battery_h'], [/刷新率|refresh_hz/i,'refresh_hz'],
      [/有线充电|^快充|^充电功率|charge_w/i,'charge_w'], [/重量|机重|weight/i,'weight_g'],
      [/屏幕尺寸|屏幕大小|英寸|screen_inch/i,'screen_inch'], [/风扇/,'fan_count'], [/芯片|处理器|chipset/,'chipset']
    ];
    const match = aliases.find(([re])=>re.test(label));
    return match && match[1];
  }

  function project(row, field) {
    if (row.values && Object.hasOwn(row.values,field.key)) return row.values[field.key];
    const key = metric(field);
    const v = row.specs[key];
    if(v == null || (field.type==='number' && typeof v!=='number')) return null;
    const unit=field.unit || field.label || field.key;
    if(key==='weight_g' && /千克|公斤|kg/i.test(unit)) return v/1000;
    if(key==='storage_gb' && /TB/i.test(unit)) return v/1024;
    return v;
  }

  const money = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?`;
  const priceRE = new RegExp(String.raw`(?:到手价?|券后价?|实付|售价|现价|价格|参考价|原价|划线价|定金|月付|每月|立减|运费)\s*:?\s*¥?\s*${money}(?:\s*元)?|¥\s*${money}(?:\s*元)?|${money}\s*元`,'g');
  function prices(line) {
    const list = [];
    const weak = /^\d{3,6}(?:\.\d{1,2})?$/.test(line);
    if(weak) return {rest:'',list:[{value:+line,priority:0,raw:line}]};
    let ambiguous = false;
    const rest = line.replace(priceRE, (raw,i) => {
      if (/原价|划线价|定金|月付|每月|立减|运费/.test(raw)) return ' ';
      if (/^(?:\d|[.,]\d|\s*(?:起|[-~至～]|\/月|每月))/.test(line.slice(i+raw.length)) ||
          /(?:约|满|减|抵|省|优惠|\d\s*[-~至]|分期|定金|[-$])\s*$/.test(line.slice(0,i))) {
        ambiguous = true; return ' ';
      }
      const value = Number(raw.match(/[\d,.]+/)[0].replaceAll(',',''));
      if(value > 0 && value <= 1e12) list.push({value,priority:/到手|券后|实付/.test(raw)?2:1,raw});
      return ' ';
    }).trim();
    return {rest,list,ambiguous};
  }
  function priceOf(line) {
    const p = prices(tidy(line));
    if(p.ambiguous || p.list.length!==1) return null;
    return {value:p.list[0].value, strong:!!p.list[0].priority,head:p.rest};
  }
  // 先检查整件商品的文字，再看某一个金额。优惠门槛和“起”经常单独占一行。
  const promo=/券后|用券|领券|优惠券|会员|专享|学生价|新人价|新用户|首单|国补|补贴|以旧换新|换新价|换购|折抵|满\s*\d+\s*(?:元)?\s*(?:减|返|折)|满减|立减|已减|返现|折后|拼团|限时|预估|预计|参考价|低至|最低价|预售|秒杀|活动价|到手价?/;
  const notTotal=/月付|每月|月供|每期|首付|尾款|[定订]金|分期价|预付款|[×xX*]\s*\d+\s*期|¥\s*[\d,.]+\s*[×xX*]\s*\d|\d\s*期\s*[×xX]|\/\s*(?:月|期|天)|运费(?:\s*[:¥\d]|$)|原价|划线价|建议零售价|预约商品|暂[无未]报价/;
  const starting=/(?:\d\s*元?\s*起|起售|起价|起步价|起拍|^元?起$|\d\s*元?\s*[-–—~至]\s*¥?\s*\d+\s*元|¥\s*[\d,.]+\s*[-–—~至]\s*¥?\s*\d)/m;
  function saleReason(text){
    if(starting.test(text)) return '起售价或区间价，请核实所选版本的实际总价';
    if(notTotal.test(text)) return '含分期、原价或其他非成交金额，请核实一次付清的总价';
    if(promo.test(text)) return '请核实优惠资格、使用门槛和实际到手价';
    return '';
  }
  // 数字必须与型号前缀一起比较。分开记录系列、处理器和显卡，避免把笔记本的两个组件当作两件商品。
  const modelPatterns={
    phone:/(?:REDMI\s*(?:NOTE|K|TURBO)|IPHONE|小米|华为\s*(?:MATE|PURA|NOVA|P)|荣耀|GALAXY\s*[SAZ]|(?:VIVO|IQOO|OPPO|ONEPLUS|一加)\s*(?:FIND\s*)?[A-Z]?)\s*\d{1,3}(?:\s*(?:PRO\s*MAX|PRO\+?|PLUS|ULTRA|MAX|E\b))?/gi,
    laptop:/(?:小新|拯救者|灵耀|无畏|THINKPAD|XPS|MACBOOK\s*(?:AIR|PRO))\s*(?:PRO|AIR|[A-Z])?\s*\d{1,4}(?:P\b)?/gi,
    audio:/(?:AIRPODS|FREEBUDS|(?:GALAXY|REDMI)\s*BUDS|WF-?1000XM|WH-?1000XM)\s*(?:PRO\s*)?\d{1,2}(?:I\b|\s*PRO)?/gi,
    cpu:/\b(?:[IR][3579][- ]?\d{4,5}[A-Z]*|M[1-9](?:\s*(?:PRO|MAX))?)\b/gi,
    gpu:/(?:RTX|GTX|RX)\s*\d{4}(?:\s*TI)?(?:\s*SUPER|\s*XTX?\b)?/gi,
    connector:/(?:USB|TYPE)[ -]?C\b|LIGHTNING|闪电接口/gi,
    edition:/标准版|普通版|(?:主动|非|无)?降噪版|基础版|旗舰版|增强版|青春版|豪华版|无线充电?版|有线充电?版/g
  };
  const computer=/笔记本|游戏本|轻薄本|整机|主机|台式机|工作站|laptop|notebook|thinkpad|macbook|小新|拯救者|灵耀|无畏/i;
  function versions(text){
    const t=tidy(text).replace(/红米/gi,'REDMI').replace(/至尊版/g,'Ultra');
    const keys=new Map();
    function add(k,v){
      if(v==null) return;
      if(!keys.has(k)) keys.set(k,new Set());
      keys.get(k).add(v);
    }
    for(const [key,re] of Object.entries(modelPatterns)){
      for(const m of t.matchAll(re)) add(key,m[0].toUpperCase().replace(/[\s-]/g,'').replace('主动降噪','降噪').replace('TYPEC','USBC').replace('闪电接口','LIGHTNING'));
    }
    if(/手机|IPHONE|REDMI\s*(?:NOTE|K|TURBO)\s*\d/i.test(t) || keys.has('phone')) add('type','手机');
    if(/耳机|AIRPODS|FREEBUDS|\bBUDS\b/i.test(t) || keys.has('audio')) add('type','耳机');
    if(computer.test(t) || keys.has('laptop')) add('type','电脑');
    else if(keys.has('gpu') || /显卡|显存|GDDR/.test(t)){
      add('type','显卡');
      boardBrands.forEach((re,i)=>{if(re.test(t)) add('board',i);});
    }
    const parsed=extract(t);
    for(const k of ['ram_gb','storage_gb','vram_gb']) add(k,parsed.specs[k]);
    // 兼容只在末项写单位的容量列表，例如 128/256GB、8/16G。
    const sizes=[...t.matchAll(/(?<![\d.])(\d{1,4})\s*(?:[GT]B?)?\s*(?:\/|、|或)\s*(\d{1,4})\s*([GT])B?\b/gi)];
    const mixed=sizes.some(m=>+m[1]!==+m[2]) || parsed.warnings.some(w=>/^(运行内存|存储|显存|含多个显存)/.test(w));
    // 同一列中多个完整标题不应共享底部唯一的价格。
    const heads=t.split(/\r?\n/).filter(l=>plausible(l) && /\d/.test(l) &&
      !/^(?:RTX|GTX|RX|GEFORCE|RADEON|显存|内存|电池|存储|硬盘|屏幕|重量|续航|\d+\s*(?:[GT]B?|\+))/i.test(l));
    if(heads.length>1) keys.set('head',new Set(heads));
    return {keys,mixed,warnings:parsed.warnings};
  }
  function versionReason({keys,mixed}){
    for(const [key,values] of keys){
      if(values.size<2) continue;
      if(key==='edition' || key==='connector') return '包含不同版本，请保留实际购买的版本';
      if(key.endsWith('_gb')) return '容量或显存不一致，请核实具体配置';
      return '包含不同商品或型号，请按商品分别核对';
    }
    return mixed?'含多个容量或显存版本，请核实对应配置和价格':'';
  }
  function requiredChoice(text){
    const {keys,mixed,warnings}=versions(text);
    const required=[];
    if(keys.get('edition')?.size>1) required.push('edition');
    if(keys.get('connector')?.size>1) required.push('connector');
    for(const [k,label] of [['ram_gb','运行内存'],['storage_gb','存储'],['vram_gb','显存']]){
      if(keys.get(k)?.size>1 || warnings.some(w=>w.startsWith(label) || (k==='vram_gb' && w.includes('多个显存')))) required.push(k);
    }
    if(mixed && !required.length) required.push(keys.has('gpu')?'vram_gb':'storage_gb');
    return required;
  }
  function selectionIssue(item,fields){
    const result=versions(item.name);
    const problem=versionReason(result);
    if(problem) return problem;
    const missing=new Set(item._origin?.required||[]);
    for(const key of result.keys.keys()) missing.delete(key);
    for(const f of fields){
      const key=metric(f);
      if(!['ram_gb','storage_gb','vram_gb'].includes(key)) continue;
      const n=String(item[f.key]??'').trim().match(/^(\d+(?:\.\d+)?)\s*([GT]B?)?$/i);
      if(!n){
        if(item[f.key] && result.keys.has(key)) return '请核实'+f.label+'，每项只填一个数值';
        continue;
      }
      const value=+n[1]*(/TB|^T$/i.test(n[2]||f.unit||f.label||'')?1024:1);
      if(value>0) missing.delete(key);
      if(result.keys.has(key) && !result.keys.get(key).has(value)) return '名称与'+f.label+'不一致，请改为同一配置';
    }
    if(missing.has('connector')) return '请在名称中标出所选接口，例如 USB-C 或 Lightning';
    if(missing.has('edition')) return '请在名称中标出所选版本，例如标准版或降噪版';
    if(missing.size) return '请在名称或参数中明确所选配置的'+[...missing].map(k=>METRICS[k][0]).join('、');
    return '';
  }
  function holdQuote(row,reason){
    if(!reason) return;
    row.ambiguousPrice=true;
    row.quoteNote=row.quoteNote?row.quoteNote+' · '+reason:reason;
    if(!row.warnings.includes(reason)) row.warnings.push(reason);
    row.price=null;
    delete row.raw.price;
  }

  function parse(text, fields=[], ocr=false) {
    const rows = [], seen = new Set();
    let card, lead, noiseLines=0, priceFirst=false, prefix=[];
    function finish(){
      if(!card) return;
      const rank=Math.max(-1,...card.offers.map(p=>p.priority));
      const values=new Set(card.offers.filter(p=>p.priority===rank).map(p=>p.value));
      const price=values.size===1 && !card.ambiguous && [...values][0]>0 ? [...values][0] : null;
      const extra=card.extra.join(' ');
      const row = {name:card.name, price, extra, evidence:card.lines.join('\n'), ...extract(card.name+' '+extra)};
      if(!ocr && (new Set(card.offers.map(p=>p.value)).size>1 || rank===2))
        row.quoteNote='请核对优惠条件和实际到手价 · '+card.offers.map(p=>p.raw).join(' / ');
      if(price!=null) row.raw.price=card.offers.find(p=>p.priority===rank).raw;
      if(card.ambiguous || values.size>1) row.ambiguousPrice=true;
      if(price==null) row.warnings.push('未找到唯一明确的成交价');
      if(rank===0){row.weakPrice=true;row.warnings.push('纯数字可能是型号，核对后请手填价格');}
      if(!ocr && rank===2) row.warnings.push('含优惠条件，请确认实际到手价');
      // 文字粘贴保留原有明确报价供核对。截图中的条件金额与数字碎片只作证据。
      const condition=saleReason(row.evidence);
      // 不把“¥2 399”之类残缺读数的前一段当成低价。允许“¥1999 120Hz”等完整规格。
      const broken=/¥[ \t]*[\d,.]+(?:[ \t]+\d+(?=\s|$)|[oOilI]\d)/m.test(row.evidence);
      if(ocr){
        const conflict=versionReason(versions(row.evidence));
        const reason=card.unclear?'标题连续出现，无法确定价格属于哪件商品':
          conflict || condition || (broken?'标价有残缺，请核实完整金额':'') || (card.ambiguous || values.size>1?'报价不唯一，请核实实际总价':'');
        holdQuote(row,reason || (rank===0?'纯数字不能确认是价格，请核实金额':''));
        if(!row.quoteNote && rank===2) row.quoteNote='请核实实际到手价';
      }else if(broken) holdQuote(row,'标价有残缺，请核实完整金额');
      else if(condition && !row.quoteNote) row.quoteNote=condition;
      row.guessed={};
      fields.forEach(f=>{const n=project(row,f); if(n!=null) row.guessed[f.key]=n;});
      const k=JSON.stringify([row.name.replace(/\s/g,''),row.price,row.specs,ocr?row.evidence:'']);
      if(!seen.has(k)){rows.push(row);seen.add(k);}
      card=null;
    }
    for(const raw of String(text??'').split(/\r?\n/)) {
      const line=tidy(raw.slice(0,2000));
      if(!line){ if(ocr || card?.offers.length) finish(); lead=null; priceFirst=false; prefix=[]; continue; }
      // 条件词、起价和首付等可能只占一行，不要当成商品名或作为噪声丢弃。
      const label=!!saleReason(line) && !plausible(line) && (ocr ||
        /^(?:需|享|限|含|旧机|已减|券|领券|用券|优惠|会员|专享|学生|新人|首单|国补|补贴|以旧换新|换新|满|立减|返现|折后|拼团|限时|预估|预计|参考|低至|最低|预售|活动|到手|起|月付|每月|月供|每期|首付|尾款|[定订]金|分期|预付|运费|原价|划线|建议|预约|暂无|暂未|¥|\d)/.test(line));
      const p=prices(line);
      if(label && !card && !p.list.length){ prefix.push(line); continue; }
      if(!label && /^(?:\d+期免息|综合|销量|已售|月销|京东$|淘宝$|天猫$|拼多多$|搜索$|筛选$|首页$|购物车|包邮|分期|领券立减|加入购物车|立即购买|满\d|[\d.+万]+人(?:付款|购买|已购))|(?:旗舰店|专卖店|专营店)$/.test(line)){noiseLines++;continue;}
      const name=p.rest.replace(/^(?:京东自营|自营|【自营】|商品名称:|型号:|名称:)\s*/,'').trim();
      const spec = (ocr && !!name && name.match(modelPatterns.edition)?.[0]===name) || /^(?:参数|规格|尺寸|重量|机重|续航|充电|电池|内存|运存|运行内存|机身|存储|硬盘|屏幕|处理器|芯片|刷新率|快充|显存|风扇|有线|无线|天玑|骁龙|\d+(?:\.\d+)?\s*(?:[GT]B?\b|\+|kg\b|克|W\b|mAh|Hz|英寸|小时))/i.test(name);
      const title = !(ocr && /^¥/.test(line)) && !label && !spec && name.length>=2 && /[\u4e00-\u9fffA-Za-z]/.test(name)
        && !/^(?:起|元起|价格|售价|原价|券后|到手|优惠|定金|运费|现货|已售|补贴|广告|评价|支持|以旧换新)/.test(name);
      if(title){
        // 显卡商品卡常把型号又写一遍，第二行保留为规格。
        if(card && !card.offers.length && !p.list.length && /^(?:RTX|GTX)\s*\d/i.test(name)){
          card.extra.push(name);card.lines.push(line);continue;
        }
        const unclear=ocr && card && !card.offers.length && !p.list.length && plausible(card.name);
        // 条件在两件商品之间时，前后两件都需核对，不能猜它只属于其中一件。
        if(ocr && card?.tail) prefix.push(card.tail);
        finish();
        card={name,extra:[],lines:prefix.concat(lead?[lead.line,line]:[line]),offers:lead?lead.list.concat(p.list):p.list,
          ambiguous:p.ambiguous||lead?.ambiguous,unclear};
        prefix=[];lead=null;
      }else if(p.list.length && (!card || (priceFirst && card.offers.length && !name))){
        finish();
        if(lead) prefix.push(lead.line);
        lead={line,list:p.list,ambiguous:p.ambiguous || !!lead};priceFirst=true;
      }else if(card && (p.list.length || p.ambiguous || spec || label)){
        card.tail=label && card.offers.length && !p.list.length && !/[¥#元]/.test(line)?line:null;
        card.lines.push(line);
        card.offers.push(...p.list);
        if(p.ambiguous) card.ambiguous=true;
        if(spec) card.extra.push(name);
      }else noiseLines++;
    }
    finish();
    return {rows, items:rows.filter(it=>it.price!=null),unpriced:rows.filter(it=>it.price==null).map(it=>it.name),noiseLines};
  }
  // OCR 独立路径，手动粘贴的文本继续使用原有解析规则。
  // 商家常把同一品牌并列写两次。仅整理明确型号之前的品牌，不合并后面的不同机型。
  function phoneTitle(title){
    return title.replace(/^(?:小米\s*(?:红米|redmi)|红米\s*redmi|redmi\s*红米)\s*(?=k\s*\d|note\s*\d|turbo\s*\d)/i,'Redmi ')
      .replace(/^(?:苹果\s*apple|apple\s*苹果)\s*(?=iphone\s*\d)/i,'Apple ');
  }
  function plausible(name){
    name=phoneTitle(name);
    if(/分期|免息|好评|物流|旗舰店|已售|月销|优惠券|满减|包邮|自营店/.test(name)) return false;
    if((name.match(/redmi|红米|iphone|小米|华为|oppo|vivo|三星/gi)||[]).length>1) return false;
    if((name.match(/\d{3,5}\s*mah/gi)||[]).length>1) return false;
    if(/红米|redmi/i.test(name) && (name.match(/(?:note|turbo|k)\s*\d{1,3}(?!\d)/gi)||[]).length>1) return false;
    return /(?:红米|小米|华为|荣耀|苹果|三星|一加|魅族|真我|手机|笔记本|游戏本|电脑|显卡|耳机|平板|电视|冰箱|相机|显示器|联想|华硕|技嘉|七彩虹|万丽|微星|戴尔|惠普|索尼|漫步者|airpods|freebuds|buds|wf-1000xm|wh-1000xm|英特尔|电竞叛客|拯救者|机械革命|iphone|ipad|redmi|xiaomi|oppo|vivo|iqoo|huawei|honor|samsung|oneplus|thinkpad|macbook|geforce|rtx|radeon|rog)/i.test(name)
      || (/[\u4e00-\u9fff]{2,}/.test(name) && /[a-z]{1,8}[- ]?\d{2,4}/i.test(name));
  }
  // 二读只用标题区。除非同卡两次出现一致的型号线索，否则不替换第一次读数。
  function titleRetry(text){
    const first=cardRow(text,1,1);
    if(!first.name && /(?:Ultra\s*W|DUO|GDDR|GeForce|RTX)/i.test(text)) return [800,960];
    if(/^电竞.客/i.test(first.name) && !first.name.startsWith('电竞叛客')) return [440];
    return [];
  }
  // 只接受独立金额或清晰标题末尾唯一的带币种金额。残缺读数只用于比对。
  function inlineAmount(line){
    const match=line.match(/^(.+?)\s+((?:¥\s*[\d,.]+(?:\s*元)?|[\d,.]+\s*元))$/);
    if(!match || !plausible(match[1]) || /[¥#]|\d\s*元|[~—-]$/.test(match[1])) return null;
    const parsed=prices(line);
    if(parsed.list.length!==1 || parsed.ambiguous) return null;
    return {title:match[1],raw:match[2]};
  }
  const amountLine=new RegExp('^(?:(?:到手价?|券后价?|售价)\\s*:?\\s*)?(?:¥\\s*'+money+'\\s*元?|'+money+'\\s*元)$');
  function cardQuote(text,reads=[]){
    const uncertain={price:null,ambiguous:true,retry:false};
    let digits=null,whole=null,confirmed=null;
    const seen=new Map();
    const blocked=reason=>({...uncertain,reason});
    for(const [i,scan] of [text,...reads].entries()){
      const lines=scan.split(/\r?\n/).map(tidy).filter(Boolean);
      // 标题开头的乱码可能是连串货币符号，不能拿其中一个符号和型号数字算作第二个报价。
      const amounts=lines.filter(l=>/(?<!\p{Sc})¥\s*[\d.]|\d\s*元|^#\s*\d/u.test(l));
      // 单独的“到手价”可展示原数，仍需确认，其他条件价不预填。
      const reason=saleReason(lines.join('\n').replace(/到手价?/g,''));
      if(reason) return blocked(reason);
      if(amounts.length>1) return blocked('同一卡片有多个报价，请核实所选商品的总价');
      const version=versions(lines.join('\n'));
      const conflict=versionReason(version);
      if(conflict) return blocked(conflict);
      // 只比较同一个维度，重读没有标题时也不能用不同金额覆盖初读。
      for(const [key,values] of version.keys){
        const value=[...values][0];
        if(seen.has(key) && seen.get(key)!==value) return blocked('重读的商品型号或配置不同，请对照原图核实');
        seen.set(key,value);
      }
      if(!amounts.length) continue;
      const above=lines[lines.indexOf(amounts[0])-1]||'';
      if(/(?:定金|原价|划线价|月付|每期|运费|立减)\s*:?$/.test(above)) return uncertain;
      const raw=inlineAmount(amounts[0])?.raw||amounts[0], line=raw.replace(/(\d)\s*\.\s*(?=\d{1,2}(?:\s*元)?$)/,'$1.');
      if(amountLine.test(line)){
        const value=priceOf(line)?.value;
        if(!value || (digits!=null && digits!==value) ||
          (whole!=null && (Math.floor(value)!==whole || !line.includes('.')))) return uncertain;
        digits=value;
        confirmed??={price:value,raw,retried:i>0,ambiguous:false,retry:false};
        continue;
      }
      const lostSign=line.match(/^#\s*(\d+(?:\.\d{1,2})?)$/);
      const lostCents=line.match(/^¥\s*(\d+)\s*\.\s*[a-z]{1,2}$/i);
      if(lostSign){
        const n=Number(lostSign[1]);
        if(digits!=null && n!==digits) return uncertain;
        digits=n;
      }else if(lostCents){
        const n=Number(lostCents[1]);
        if(whole!=null && n!==whole) return uncertain;
        whole=n;
      }else return uncertain;
    }
    if(whole!=null && digits!=null && Math.floor(digits)!==whole) return uncertain;
    return confirmed || {price:null,ambiguous:false,retry:reads.length===0 || (reads.length===1 && digits!=null)};
  }
  function checkBoard(data,name){
    if(data.specs.vram_gb && !/笔记本|主机|整机|游戏本|laptop|notebook/i.test(name)){
      const issue=boardConflict(name) || (!boardBrands.some(re=>re.test(name))
        ?'显卡品牌未核实，请对照原图确认型号':'');
      if(issue){
        data.warnings.push(issue);
        data.quoteNote='显卡身份待核实 · '+issue+(data.quoteNote?' · '+data.quoteNote:'');
      }
    }
  }
  function cardRow(text,number,index,retry='',priceReads=[]){
    const lines=text.split(/\r?\n/).map(tidy).filter(Boolean);
    const quote=cardQuote(text,priceReads), price=quote.price;
    const evidence=priceReads.length?text+priceReads.map(s=>'\n标价重读 · '+s).join(''):text;
    function attachPrice(row){
      row.price=price;
      row.ambiguousPrice=quote.ambiguous;
      if(quote.ambiguous) holdQuote(row,quote.reason||'标价不明确，请核实对应商品和总价');
      if(price){
        const reason=saleReason(evidence);
        if(reason){
          row.quoteNote=row.quoteNote||reason;
          row.warnings.push(reason);
        }
        row.raw.price=quote.raw;
        row.warnings=row.warnings.filter(w=>!w.includes('未读到唯一标价'));
        if(quote.retried) row.warnings.push('标价来自同卡重读，请对照原图核实');
      }
      return row;
    }
    const start=lines.findIndex(plausible);
    const title=[];
    if(start>=0){
      for(const line of lines.slice(start,start+2)){
        const inline=inlineAmount(line);
        if(inline){title.push(inline.title);break;}
        if(line===quote.raw || (title.length && saleReason(line)) || /^#\s*\d/.test(line) || /好评|免息|分期|物流|已售|月销|满减|包邮|[%¥]|旗舰店/.test(line)) break;
        title.push(line);
      }
    }
    const original=phoneTitle(title.join(' ').trim());
    if(retry && !/[¥￥@]|\d\s*元|到手价|售价/.test(retry)){
      const candidate=cardRow(retry,number,index);
      const before=lines.slice(0,2).join(' ').toUpperCase().replace(/\s/g,'');
      const after=candidate.name.toUpperCase().replace(/\s/g,'');
      const model=after.match(/(?<!\d)([2-5]0[3-9]0(?:TI)?)(?!\d)/);
      const sizes=t=>[...new Set([...t.matchAll(/(?<![\d.])(\d{1,2})GB?(?![A-Z])/g)].map(m=>m[1]))];
      const gb=candidate.specs.vram_gb;
      const prior=sizes(lines.slice(0,2).join(' ').toUpperCase());
      const same=gb && prior.length===1 && +prior[0]===gb && model &&
        before.includes(model[1]) && before.includes('TI')===after.includes('TI') &&
        before.includes('SUPER')===after.includes('SUPER') && !/[\/、或]/.test(before+after);
      const series=['ULTRAW','DUO','X2W','X3W'].some(k=>before.includes(k) && after.includes(k));
      const brand=!original || (original.startsWith('电竞') && candidate.name.startsWith('电竞叛客'));
      if(same && series && brand && boardBrand.test(candidate.name) && !candidate.warnings.some(w=>w.includes('多个显存'))){
        // 原始标价只从整卡读取，标题重读不提供价格。
        candidate.evidence=evidence+'\n标题重读 · '+retry;
        candidate.warnings.push('已重读标题，请对照原图核实商品名和版本');
        return attachPrice(candidate);
      }
    }
    let name=original;
    // 只在截图中纠正与板卡上下文互相印证的常见误读，保留原文供人工复核。
    if(/七彩虹/.test(name) && /(?<!\d)[2-5]0[3-9]0(?!\d)/.test(name))
      name=name.replace(/战[着荐](?=\s*(?:DUO|豪华版))/i,'战斧');
    if(/RTX\s*\d/i.test(name))
      name=name.replace(/(RTX\s*\d{4}(?:\s*Ti)?)\s*0C\s*(?=\d{1,2}\s*GB?\b)/i,'$1 OC ');
    const safe=plausible(name) && !/[¥@]/.test(name);
    const data=extract(safe?name:'');
    const source='本机截图 '+number+' · 第 '+index+' 件';
    if(safe) checkBoard(data,name);
    if(safe && original!==name) data.warnings.push('标题含疑似错字，已尝试纠正，请对照原图核实');
    if(!safe) data.warnings.push('名称未读清，请对照小图填写');
    if(!price && !quote.ambiguous) data.warnings.push('未读到唯一标价，请核对到手价');
    return attachPrice({...data,name:safe?name:'',source,evidence,ocr:true});
  }
  // 严格限定为“一行标题 + 每行一个配置和一个明确金额”。行间缺价、促销门槛、
  // 第二个商品名或共享价格都走普通核对流程，不能按排列顺序配对。
  function scanBlock(text){
    const [header,...lines]=text.split(/\r?\n/).map(tidy).filter(Boolean);
    const fallback=()=>parse(text,[],true).rows;
    if(lines.length<2 || !plausible(header) || prices(header).list.length ||
       saleReason(text) || /[¥#]/.test(header)) return fallback();
    const base=versions(header);
    if(versionReason(base) || ['ram_gb','storage_gb','vram_gb','edition'].some(k=>base.keys.has(k))) return fallback();
    const choices=[];
    let previousKind;
    const seen=new Set();
    for(const line of lines){
      const p=prices(line);
      const variant=p.rest;
      const pair=/^\d{1,2}\s*(?:GB?)?\s*\+\s*\d{1,4}\s*(?:[GT]B?)?$/i.test(variant);
      const capacity=/^\d{1,4}\s*[GT]B?$/i.test(variant);
      const edition=variant.match(modelPatterns.edition)?.[0]===variant;
      if(!variant || !(pair || capacity || edition) || p.ambiguous || p.list.length!==1 ||
        p.list[0].priority!==1) return fallback();
      const kind=pair?'pair':capacity?'capacity':'edition';
      if(previousKind && kind!==previousKind) return fallback();
      previousKind=kind;
      const name=header+' '+variant;
      const details=extract(name);
      if(pair && !(details.specs.ram_gb && details.specs.storage_gb)) return fallback();
      if(capacity && !(details.specs.vram_gb || details.specs.storage_gb)) return fallback();
      const key=edition?variant:JSON.stringify([details.specs.ram_gb,details.specs.storage_gb,details.specs.vram_gb]);
      if(seen.has(key)) return fallback();
      seen.add(key);
      const offer=p.list[0];
      details.raw.price=offer.raw;
      choices.push({...details,name,price:offer.value,evidence:header+'\n'+line});
    }
    return choices;
  }
  function scanText(text){
    const blocks=text.split(/\r?\n[ \t]*\r?\n/).filter(b=>b.trim());
    const detached=b=>b && saleReason(tidy(b)) && !b.split(/\r?\n/).some(line=>plausible(tidy(line)));
    return blocks.flatMap((block,i)=>{
      if(detached(block)) return [];
      // 空行分开的独立条件仅作为相邻商品的警告，不得挪用其中的数字。
      const note=[blocks[i-1],blocks[i+1]].filter(detached);
      const rows=scanBlock(block);
      if(note.length) for(const row of rows){
        row.evidence+='\n相邻优惠说明 · '+note.join('\n');
        holdQuote(row,saleReason(tidy(note.join('\n'))));
      }
      return rows;
    });
  }
  // 只合并本批次中明确同版、互补的截图。冲突按整组保留，避免顺序影响结果。
  function scanRows(scans,ocr=false) {
    const groups=new Map();
    for(const {number,text} of scans){
      for(const row of ocr?scanText(text):parse(text).rows){
        if(ocr) row.name=phoneTitle(row.name);
        if(ocr && !plausible(row.name)) continue;
        if(ocr) checkBoard(row,row.name);
        const {ram_gb,storage_gb}=row.specs;
        const key=ram_gb && storage_gb ? JSON.stringify([row.name,ram_gb,storage_gb]) : Symbol();
        if(!groups.has(key)) groups.set(key,[]);
        groups.get(key).push({...row,number,source:'本机截图 '+number,evidence:'图 '+number+'\n'+row.evidence});
      }
    }
    return [...groups.values()].flatMap(group=>{
      if(group.length===1) return group;
      const numbers=new Set(group.map(r=>r.number));
      const prices=new Set(group.map(r=>r.price).filter(v=>v!=null));
      const specs=Object.assign({},...group.map(r=>r.specs));
      const conflict=group.some(r=>Object.keys(r.specs).some(k=>r.specs[k]!==specs[k]));
      if(numbers.size!==group.length || prices.size>1 || conflict ||
         group.some(r=>r.ambiguousPrice || r.weakPrice || r.warnings.some(w=>w!=='未找到唯一明确的成交价'))){
        const note='同名商品有不同报价、规格或待核实信息，已分开保留';
        return group.map(r=>({...r,quoteNote:r.quoteNote||note,warnings:[...r.warnings,note]}));
      }
      const ids=[...numbers].join('、');
      const primary=group.find(r=>r.price!=null)||group[0];
      return [{...primary,specs,observations:group,source:'本机截图 '+ids,evidence:group.map(r=>r.evidence).join('\n\n'),
        warnings:['已合并图 '+ids+' 的同名同容量商品，请确认版本和店铺',...primary.warnings]}];
    });
  }
  return {saleReason,requiredChoice,selectionIssue,boardConflict,cardQuote,cardRow,titleRetry,metric,scanRows,parse,priceOf,extract,project,fieldsFor,guessFor:(label,text)=>project(extract(text),{label,type:'number'})};
});
