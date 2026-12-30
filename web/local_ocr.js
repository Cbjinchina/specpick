/* Tesseract 只读取本机位图。普通版按需下载并校验程序和字库，增强包直接读取内嵌资源。 */
const LocalOCR = (function(){
  const files = {
    main: ['tesseract.js@6.0.1/dist/tesseract.min.js','10fff78484067759c43028a02a72d76d0b90eb17302bb23b58a9ec5410bc928b'],
    worker: ['tesseract.js@6.0.1/dist/worker.min.js','38645599043239c0eb6db08a6504a92dcdc292200535f3e9339cd77c4443b842'],
    core: ['tesseract.js-core@6.0.0/tesseract-core-lstm.wasm.js','775a35df6f2ae100e02609443e6bd5cafcd07983dd6175454ca4a432a7730687'],
    chi_sim: ['@tesseract.js-data/chi_sim@1.0.0/4.0.0_best_int/chi_sim.traineddata.gz','b8a23f10c7de500891eb458a8adc9cc58ab7f242f08b7d149f5e9aea4ad5db7c'],
    eng: ['@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz','45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91']
  };
  const packed=!!document.getElementById('ocrAssets');
  async function file(key, assets, signal){
    const [path,hash]=files[key];
    let data;
    if(assets) data=Uint8Array.from(atob(assets[key]),c=>c.charCodeAt(0));
    else {
      const r=await fetch('https://cdn.jsdelivr.net/npm/'+path,{credentials:'omit',referrerPolicy:'no-referrer',signal});
      if(!r.ok) throw Error('下载失败');
      data=new Uint8Array(await r.arrayBuffer());
    }
    const sum=await crypto.subtle.digest('SHA-256',data);
    const hex=Array.from(new Uint8Array(sum),b=>b.toString(16).padStart(2,'0')).join('');
    if(hex!==hash) throw Error('识别组件校验失败');
    return data;
  }
  let engine;
  async function deadline(promise,ms){
    let timer;
    try{
      return await Promise.race([promise,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('识别超时')),ms);
      })]);
    } finally {clearTimeout(timer);}
  }
  async function prepare(progress){
    const assets=packed ? JSON.parse(document.getElementById('ocrAssets').textContent) : null;
    const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),45000);
    const urls=[];
    function blob(data){
      const u=URL.createObjectURL(new Blob(Array.isArray(data)?data:[data],{type:'text/javascript'}));
      urls.push(u);
      return u;
    }
    try {
      progress(packed?'正在加载内置字库…':'正在下载并校验字库和识别组件…');
      const [main,worker,core,chi,eng]=await Promise.all(Object.keys(files).map(k=>file(k,assets,ctrl.signal)));
      await new Promise((resolve,reject)=>{
        const tag=document.createElement('script');
        tag.src=blob(main); tag.onload=resolve; tag.onerror=reject;
        document.head.appendChild(tag);
      });
      // file:// 的工作线程可能无法读取页面创建的其他 blob URL。
      // 已校验的核心和工作脚本一起加载，本地文件模式使用自包含的字库地址。
      function language(data){
        if(location.protocol!=='file:') return blob(data);
        return new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result);
          reader.onerror=()=>reject(reader.error);
          reader.readAsDataURL(new Blob([data]));
        });
      }
      const languages={'chi_sim.traineddata.gz':await language(chi),'eng.traineddata.gz':await language(eng)};
      const loader=`const localFiles=${JSON.stringify(languages)};
const loadBlob=self.fetch.bind(self);
self.fetch=path=>{
  const key=String(path).split('/').pop();
  if (!Object.hasOwn(localFiles,key)) return Promise.reject(Error('Unknown OCR resource'));
  return loadBlob(localFiles[key]);
};
`;
      const api=await Tesseract.createWorker('chi_sim+eng',1,{workerPath:blob([loader,core,'\n;',worker]),workerBlobURL:false,
        langPath:'./',cacheMethod:'none',errorHandler:()=>{}});
      await api.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
      return api;
    }finally{
      clearTimeout(timer);
      urls.forEach(u=>URL.revokeObjectURL(u));
    }
  }
  // 找浅色列缝和成排的商品主图，只有间隔稳定时才自动切卡。
  function layout(canvas,mode){
    const w=canvas.width,h=canvas.height;
    if(mode==='single'||w<200||h<120) return [];
    const pixels=canvas.getContext('2d').getImageData(0,0,w,h).data;
    const dark=(x,y)=>{
      const i=(y*w+x)*4;
      return Math.min(pixels[i],pixels[i+1],pixels[i+2])<210;
    };
    function bands(n,predicate,gap){
      const out=[];
      for(let i=0;i<n;i++){
        if(!predicate(i)) continue;
        const last=out[out.length-1];
        if(!last||i-last[1]>gap) out.push([i,i+1]);else last[1]=i+1;
      }
      return out;
    }
    const cells=[];
    if(mode && mode!=='auto'){
      const [cols,rows]=mode.split('x').map(Number);
      if(!(cols>=2&&cols<=8&&rows>=1&&rows<=5) || h*cols/(w*rows)>3 || h*cols/(w*rows)<1) return [];
      for(let j=0;j<rows;j++) for(let i=0;i<cols;i++)
        cells.push([i*w/cols,j*h/rows,w/cols,h/rows]);
      return cells;
    }
    const cols=bands(w,x=>{
      let count=0;
      for(let y=0;y<h;y+=2) if(dark(x,y)) count++;
      return count>h*.035;
    },Math.max(2,Math.floor(w*.003))).filter(([a,b])=>b-a>w*.065);
    if(cols.length<2||cols.length>8) return [];
    const pitch=(cols.at(-1)[0]-cols[0][0])/(cols.length-1);
    if(pitch<80||cols.some(([a,b],i)=>b-a<pitch*.68||Math.abs(a-cols[0][0]-i*pitch)>pitch*.1)) return [];
    const rows=bands(h,y=>{
      let count=0;
      for(let x=cols[0][0];x<cols.at(-1)[1];x+=2) if(dark(x,y)) count++;
      return count>pitch*cols.length*.19;
    },Math.round(pitch*.06)).filter(([a,b])=>b-a>pitch*.38);
    if(!rows.length) return [];
    for(let i=0;i<rows.length;i++){
      const top=rows[i][0], bottom=Math.min(rows[i+1]?.[0]??h,top+pitch*1.94);
      if(bottom-top<pitch*1.24) return [];
      for(const [left,right] of cols) cells.push([left,top,right-left,bottom-top]);
    }
    return cells;
  }
  // 最后一次只处理仍读不清的标题。压低彩色促销角标的影响，突出深色字。
  function enhanceTitle(ctx,w,h){
    const frame=ctx.getImageData(0,0,w,h), pixels=frame.data;
    for(let i=0;i<pixels.length;i+=4){
      const max=Math.max(pixels[i],pixels[i+1],pixels[i+2]);
      pixels[i]=pixels[i+1]=pixels[i+2]=2*max-160;
    }
    ctx.putImageData(frame,0,0);
  }
  async function readCards(api,canvas,cells,progress,stop,offset,total){
    const cards=[];
    for(const [i,[x,y,w,h]] of cells.entries()){
      if(stop()) break;
      progress('逐件读图 '+(offset+i+1)+' / '+total+' · 第 '+(1+offset/20)+' 批');
      // 上方主图常含满减、旧价和广告，标题与成交价位于下方。
      const top=Math.min(w*1.01,h*.58);
      const part=document.createElement('canvas');
      const height=Math.min(h-top,w*.56);
      part.width=560;part.height=Math.round(height*560/w);
      const ctx=part.getContext('2d');
      ctx.drawImage(canvas,x,y+top,w,height,0,0,part.width,part.height);
      const thumbnail=document.createElement('canvas');
      thumbnail.width=210;thumbnail.height=Math.round(210*h/w);
      thumbnail.getContext('2d').drawImage(canvas,x,y,w,h,0,0,210,thumbnail.height);
      let text,retryTitle='';
      const priceReads=[];
      try{
        text=clean((await deadline(api.recognize(part),18000)).data.text);
        // 只复核同卡下方标价，不能用第二次读出的标题覆盖初读的版本。
        for(const width of [720,640]){
          if(stop() || !PasteParser.cardQuote(text,priceReads).retry) break;
          progress('换尺寸核对第 '+(offset+i+1)+' 件的标价…');
          const ht=width===720?h-top:height;
          part.width=width;part.height=Math.round(ht*width/w);
          ctx.drawImage(canvas,x,y+top,w,ht,0,0,part.width,part.height);
          priceReads.push(clean((await deadline(api.recognize(part),18000)).data.text));
        }
        // 首次仅有型号碎片时再扩大标题区，已有可用读数就停止。
        for(const width of PasteParser.titleRetry(text)){
          if(stop()) break;
          progress('单独核对第 '+(offset+i+1)+' 件的标题…');
          const ht=Math.min(h-top,w*(width===960 ? .24 : .245));
          part.width=width;part.height=Math.round(width*ht/w);
          ctx.drawImage(canvas,x,y+top,w,ht,0,0,width,part.height);
          retryTitle=clean((await deadline(api.recognize(part),18000)).data.text);
          if(PasteParser.cardRow(text,1,1,retryTitle).name) break;
          if(width===960 && !stop()){
            enhanceTitle(ctx,part.width,part.height);
            retryTitle=clean((await deadline(api.recognize(part),18000)).data.text);
          }
        }
      }catch(error){
        if(!cards.length) throw error;
        engine=null;api.terminate().catch(()=>{});break;
      }
      cards.push({text,retryTitle,priceReads,preview:thumbnail.toDataURL('image/jpeg',.84)});
    }
    return cards;
  }
  function clean(text){return text.replace(/([\u4e00-\u9fff]) +(?=[\u4e00-\u9fff])/g,'$1').trim();}
  async function recognize(file,progress,mode='auto',stop=()=>false,{limit=60,onBatch}={}){
    if(!engine) engine=prepare(progress);
    try{
      const api=await deadline(engine,60000);
      progress('正在本机读图…');
      const img=await createImageBitmap(file);
      const scale=Math.min(2,2600/Math.max(img.width,img.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(img.width*scale));
      canvas.height=Math.max(1,Math.round(img.height*scale));
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);img.close();
      const cells=layout(canvas,mode);
      if(cells.length){
        const cards=[],total=Math.min(cells.length,limit,60);
        for(let start=0;start<total && !stop();start+=20){
          const group=cells.slice(start,Math.min(start+20,total));
          const part=await readCards(api,canvas,group,progress,stop,start,total);
          cards.push(...part);
          if(onBatch && part.length) onBatch(part,start);
          if(part.length<group.length) break;
        }
        return {cards,count:cells.length};
      }
      const result=await deadline(api.recognize(canvas),45000);
      return result.data.text.replace(/([\u4e00-\u9fff]) +(?=[\u4e00-\u9fff])/g,'$1').trim();
    }catch(e){ engine?.then(api=>api.terminate()).catch(()=>{}); engine=null; throw e; }
  }
  return {packed,recognize,layout};
})();
