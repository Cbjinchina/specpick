/* 只处理当前核对行。网络、文件、手贴内容分别标注，外部 HTML 不进入页面。 */
const EvidencePanel=(()=>{
  function panel(r,esc){
    const t=LiveEvidence.target(r.name);
    if(r.external && r.external.name!==r.name) return '<div class="review-warn small">型号已更改，请恢复原型号或重新录入，不能沿用之前的规格。</div>';
    if(!t) return '<div class="small">暂无精确匹配。请核对地区、完整型号或厂商料号，可在「查型号」查看官网目录。</div>';
    const rec=r.external;
    const url=rec?.url||t.url||'https://support.apple.com/zh-cn/specs';
    const open='<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(t.code)+' · 打开厂商页 ↗</a>';
    if(rec) return '<div class="small">'+open+'<br>'+esc(rec.source+' · '+rec.time)+'<br>'+
      esc(Object.values(rec.raw).join(' / '))+'<br>仅核对以上字段，其余规格请另行核实。</div>';
    return '<div class="evidence-box small" data-proof="spec">'+open+
      '<div>目录外型号 · 仅访问厂商规格页，不发送原图、价格或预算。未命中时请核实原页。</div>'+
      (!t.url?'<input data-location type="url" placeholder="Apple 中国技术规格页网址" aria-label="Apple 技术规格页">':'')+
      '<button type="button" class="mini" data-read="online">联网查固定规格</button>'+
      '<details><summary>无法联网？导入原页或粘贴规格</summary>'+
      '<p>本地内容需人工核对。粘贴时首行写网页完整标题，之后保留型号与字段名、单位。网址仅作查阅提示。</p>'+
      '<textarea data-excerpt aria-label="规格原文" maxlength="30000" placeholder="网页标题&#10;型号与规格原文"></textarea>'+
      '<button type="button" class="mini" data-read="text">核对粘贴内容</button>'+file('html')+'</details>'+
      '<div role="status" data-feedback></div></div>';
  }
  function file(types){
    return '<label class="file-label">载入 '+types+'<input data-read-file type="file" accept=".html,.htm'+
      (types.includes('JSON')?',.json':'')+'"></label>';
  }
  function reference(r,esc){
    const ref=r.reference;
    if(!ref) return '';
    const link=ProductSources.citation(ref.url);
    return '<div class="merchant-proof small">'+(link?'<a href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">查看商家原页 ↗</a> ':'')+
      esc(ref.source+' · '+ref.name)+'<br>'+esc(ProductSources.merchantSummary(ref.merchant))+
      '<br>仅为原始标价证据。请另填人民币到手价并确认。</div>';
  }
  function price(r,esc){
    return '<details class="evidence-box small" data-proof="price"><summary>查同款公开报价</summary>'+
      '<div>输入公开商品链接，或载入保存的商品页。仅读取你指定的网址，请勿填写订单、凭据或登录链接。</div>'+
      '<input data-location type="url" autocomplete="off" placeholder="https://…" aria-label="同款商家页">'+
      '<a data-visit hidden target="_blank" rel="noopener noreferrer">打开商家页 ↗</a>'+
      '<div class="capture-line"><button type="button" class="mini" data-read="online">核对同款报价</button>'+file('HTML / JSON')+'</div>'+
      '<div role="status" data-feedback></div></details>'+reference(r,esc)+
      (r.reference?'<button class="mini" type="button" data-detach>移除商家旁证</button>':'');
  }
  function visit(input){
    const box=input.closest('[data-proof]');
    const a=box.querySelector('[data-visit]');
    if(!a) return;
    const url=ProductSources.merchantUrl(input.value.trim());
    a.hidden=!url;
    if(url) a.href=url.href;
    else a.removeAttribute('href');
  }
  async function read(box,action,row,commit){
    const name=row.name;
    const isPrice=box.dataset.proof==='price';
    const out=box.querySelector('[data-feedback]');
    const location=box.querySelector('[data-location]');
    const input=location?.value.trim()||'';
    const excerpt=box.querySelector('[data-excerpt]');
    const text=excerpt?.value;
    const file=box.querySelector('[data-read-file]').files[0];
    const current=()=>box.isConnected && name===row.name && out.token===token &&
      (location?.value.trim()||'')===input && excerpt?.value===text;
    const token=out.token={};
    out.textContent='正在核对…';
    try{
      let local=null;
      if(action==='file'){
        if(!file || file.size>3*1024*1024) throw Error('请选择 3 MB 以内的网页文件。');
        local={content:await file.text()};
      }else if(action==='text') local={content:text,plain:true};
      let data;
      if(isPrice){
        if((!local || input) && !ProductSources.merchantUrl(input)) throw Error('请使用不带凭据的公开 HTTPS 商品页。');
        if(ProductSources.manufacturer(input)) throw Error('请使用商家报价页，厂商指导价不能用作交易报价。');
        let results;
        try{results=local?ProductSources.fromPage(local.content,input):await ProductSources.fromLink(input);}
        catch{throw Error('未读到商品报价。网页可能限制跨域、证书异常或缺少结构化资料。可打开商家页，自行核价或载入网页文件。');}
        const matches=results.filter(x=>LiveEvidence.sameSku(name,x));
        if(matches.length!==1) throw Error('没有唯一同款报价。需有同款完整型号、SKU 或料号、店铺和明确币种。请自行核实版本和结算价。');
        const m=matches[0];
        data={name,source:local?'本地商家资料（未联网验证）':'公开商品页读取',url:ProductSources.citation(input),merchant:m.merchant};
      }else data=await ProductSources.lookupEvidence(name,input,local);
      if(!current()) return;
      out.textContent=data.source+' · '+(isPrice?ProductSources.merchantSummary(data.merchant):
        data.time+' · '+Object.values(data.raw).join(' / '));
      const button=document.createElement('button');
      button.type='button';button.className='mini';button.dataset.acceptProof='1';
      button.textContent=isPrice?'保留为旁证，不改到手价':(local?'已核对，按原文补空缺':'按官网补空缺');
      button.onclick=()=>{
        if(current()) commit(data,isPrice);
        else out.textContent='输入已变化，请重新核对。';
      };
      out.append(' ',button);
    }catch(e){if(current()) out.textContent=e.message;}
  }
  return {panel,price,reference,visit,read};
})();
