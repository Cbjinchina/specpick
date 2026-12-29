/* 本机解析商品卡文字。保留原文供核对，不用型号或销量补价格。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.PasteParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 单位固定。只把可直接比较的数值作为评分项。屏幕大小、存储版本需用户自行取舍。
  const METRICS = {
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
    const board=/七彩虹|技嘉|华硕|微星|万丽|影驰|索泰|电竞叛客|铭瑄|铭鑫|映众|耕升|盈通|蓝宝石|迪兰|撼讯|Colorful|Gigabyte|Zotac|Sapphire/i.test(s)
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
  function parse(text, fields=[]) {
    const rows = [], seen = new Set();
    let card, lead, noiseLines=0, priceFirst=false;
    function finish(){
      if(!card) return;
      const rank=Math.max(-1,...card.offers.map(p=>p.priority));
      const values=new Set(card.offers.filter(p=>p.priority===rank).map(p=>p.value));
      const price=values.size===1 && !card.ambiguous && [...values][0]>0 ? [...values][0] : null;
      const extra=card.extra.join(' ');
      const row = {name:card.name, price, extra, evidence:card.lines.join('\n'), ...extract(card.name+' '+extra)};
      if(new Set(card.offers.map(p=>p.value)).size>1 || rank===2)
        row.quoteNote='请核对优惠条件和实际到手价 · '+card.offers.map(p=>p.raw).join(' / ');
      if(price!=null) row.raw.price=card.offers.find(p=>p.priority===rank).raw;
      if(card.ambiguous || values.size>1) row.ambiguousPrice=true;
      if(price==null) row.warnings.push('未找到唯一明确的成交价');
      if(rank===0){row.weakPrice=true;row.warnings.push('纯数字可能是型号，核对后请手填价格');}
      if(rank===2) row.warnings.push('含优惠条件，请确认实际到手价');
      row.guessed={};
      fields.forEach(f=>{const n=project(row,f); if(n!=null) row.guessed[f.key]=n;});
      const k=JSON.stringify([row.name.replace(/\s/g,''),price,row.specs]);
      if(!seen.has(k)){rows.push(row);seen.add(k);}
      card=null;
    }
    for(const raw of String(text??'').split(/\r?\n/)) {
      const line=tidy(raw.slice(0,2000));
      if(!line){ if(card && card.offers.length) finish(); lead=null; priceFirst=false; continue; }
      if(/^(?:综合|销量|已售|月销|京东$|淘宝$|天猫$|拼多多$|搜索$|筛选$|首页$|购物车|包邮|分期|领券立减|加入购物车|立即购买|满\d|[\d.+万]+人(?:付款|购买|已购))|(?:旗舰店|专卖店|专营店)$/.test(line)){noiseLines++;continue;}
      const p=prices(line);
      const name=p.rest.replace(/^(?:京东自营|自营|【自营】|商品名称:|型号:|名称:)\s*/,'').trim();
      const spec = /^(?:参数|规格|尺寸|重量|机重|续航|充电|电池|内存|运存|运行内存|机身|存储|硬盘|屏幕|处理器|芯片|刷新率|快充|显存|风扇|有线|无线|天玑|骁龙|\d+(?:\.\d+)?\s*(?:[GT]B?\b|\+|kg\b|克|W\b|mAh|Hz|英寸|小时))/i.test(name);
      const title = !spec && name.length>=2 && /[\u4e00-\u9fffA-Za-z]/.test(name)
        && !/^(?:起|元起|价格|售价|原价|券后|到手|优惠|定金|运费|现货|已售|补贴|广告|评价|支持|以旧换新)/.test(name);
      if(title){
        // 显卡商品卡常把型号又写一遍，第二行保留为规格。
        if(card && !card.offers.length && !p.list.length && /^(?:RTX|GTX)\s*\d/i.test(name)){
          card.extra.push(name);card.lines.push(line);continue;
        }
        finish();
        card={name,extra:[],lines:lead?[lead.line,line]:[line],offers:lead?lead.list.concat(p.list):p.list,ambiguous:p.ambiguous};
        lead=null;
      }else if(p.list.length && (!card || (priceFirst && card.offers.length && !name))){
        finish(); lead={line,list:p.list};priceFirst=true;
      }else if(card && (p.list.length || p.ambiguous || spec)){
        card.lines.push(line);
        card.offers.push(...p.list);
        if(p.ambiguous) card.ambiguous=true;
        if(spec) card.extra.push(name);
      }else noiseLines++;
    }
    finish();
    return {rows, items:rows.filter(it=>it.price!=null),unpriced:rows.filter(it=>it.price==null).map(it=>it.name),noiseLines};
  }
  // 只合并本批次中明确同版、互补的截图。冲突按整组保留，避免顺序影响结果。
  // OCR 独立路径，手动粘贴的文本继续使用原有解析规则。
  function plausible(name){
    if(/分期|免息|好评|物流|旗舰店|已售|月销|优惠券|满减|包邮|自营店/.test(name)) return false;
    if((name.match(/redmi|红米|iphone|小米|华为|oppo|vivo|三星/gi)||[]).length>1) return false;
    if((name.match(/\d{3,5}\s*mah/gi)||[]).length>1) return false;
    return /(?:红米|小米|华为|荣耀|苹果|三星|一加|魅族|真我|手机|笔记本|游戏本|电脑|显卡|耳机|平板|电视|冰箱|相机|显示器|联想|华硕|技嘉|七彩虹|万丽|微星|戴尔|惠普|英特尔|电竞叛客|拯救者|机械革命|iphone|ipad|redmi|xiaomi|oppo|vivo|iqoo|huawei|honor|samsung|oneplus|thinkpad|macbook|geforce|rtx|radeon|rog)/i.test(name)
      || (/[\u4e00-\u9fff]{2,}/.test(name) && /[a-z]{1,8}[- ]?\d{2,4}/i.test(name));
  }
  // 二读只用标题区。除非同卡两次出现一致的型号线索，否则不替换第一次读数。
  function titleRetry(text){
    const first=cardRow(text,1,1);
    if(!first.name && /(?:Ultra\s*W|DUO|GDDR|GeForce|RTX)/i.test(text)) return 800;
    if(/^电竞.客/i.test(first.name) && !first.name.startsWith('电竞叛客')) return 440;
    return 0;
  }
  function cardRow(text,number,index,retry=''){
    const lines=text.split(/\r?\n/).map(tidy).filter(Boolean);
    // 价格必须独占一行且有货币标记，不能用型号数字、折扣、销量补价。
    const prices=lines.filter(l=>/^(?:(?:到手价?|券后价?|售价)\s*:?\s*)?(?:¥\s*[\d,]+(?:\.\d{1,2})?\s*元?|[\d,]+(?:\.\d{1,2})?\s*元)$/.test(l));
    const price=prices.length===1?priceOf(prices[0])?.value:null;
    const start=lines.findIndex(plausible);
    const title=[];
    if(start>=0){
      for(const line of lines.slice(start,start+2)){
        if(prices.includes(line)||/好评|免息|分期|物流|已售|满减|包邮|[%¥]|旗舰店/.test(line)) break;
        title.push(line);
      }
    }
    const original=title.join(' ').trim();
    if(retry && !/[¥￥@]|到手价|售价/.test(retry)){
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
      if(same && series && brand && !candidate.warnings.some(w=>w.includes('多个显存'))){
        // 原始标价只从整卡读取，标题重读不提供价格。
        candidate.price=price||null;
        candidate.ambiguousPrice=prices.length>1;
        if(price) candidate.raw.price=prices[0];
        candidate.evidence=text+'\n标题重读 · '+retry;
        candidate.warnings=candidate.warnings.filter(w=>!price || !w.includes('未读到唯一标价'));
        candidate.warnings.push('已重读标题，请对照原图核实商品名和版本');
        return candidate;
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
    if(safe && original!==name) data.warnings.push('标题含疑似错字，已尝试纠正，请对照原图核实');
    if(!safe) data.warnings.push('名称未读清，请对照小图填写');
    if(!price) data.warnings.push('未读到唯一标价，请核对到手价');
    else data.raw.price=prices[0];
    return {...data,name:safe?name:'',price:price||null,source,evidence:text,ocr:true,ambiguousPrice:prices.length>1};
  }
  function scanRows(scans,ocr=false) {
    const groups=new Map();
    for(const {number,text} of scans){
      for(const row of parse(text).rows){
        if(ocr && !plausible(row.name)) continue;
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
        return group.map(r=>({...r,warnings:[...r.warnings,'同名商品有不同报价、规格或待核实信息，已分开保留']}));
      }
      const ids=[...numbers].join('、');
      const primary=group.find(r=>r.price!=null)||group[0];
      return [{...primary,specs,observations:group,source:'本机截图 '+ids,evidence:group.map(r=>r.evidence).join('\n\n'),
        warnings:['已合并图 '+ids+' 的同名同容量商品，请确认版本和店铺',...primary.warnings]}];
    });
  }
  return {cardRow,titleRetry,metric,scanRows,parse,priceOf,extract,project,fieldsFor,guessFor:(label,text)=>project(extract(text),{label,type:'number'})};
});
