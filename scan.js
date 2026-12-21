const vendor = new URL('./vendor/', import.meta.url)
const scripts = new Map()
function load(name) {
  if (!scripts.has(name)) scripts.set(name,new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src=new URL(name,vendor)
    script.onload=resolve
    script.onerror=()=>{scripts.delete(name);reject(Error(name))}
    document.head.append(script)
  }))
  return scripts.get(name)
}
export function parseLabel(text) {
  const lower=text.split(/LOGISTIC/i)[1] || ''
  const lines=lower.split(/\n/).map(x=>x.trim())
  const region=text.split(/(?:ELIVER(?:Y)?\s+)?INSTRUCTIONS|[LO-]?OGISTIC|\bSKU:|\bKU:/i)[0]
  const address=region.match(/(?:^|\n)\s*(?:(\w{1,6})\s*-\s*)?-?\s*(\d{2,6}\s+[\w .'-]+?\s(?:St(?:reet)?|Ave(?:nue)?|Way|Rd|Road|Dr(?:ive)?|Blvd|Lane|Cres(?:cent)?|Pl(?:ace)?|Hwy))\b/im)
  const city=region.match(/,\s*([a-z][a-z .'-]+?),?\s+BC\b/i)?.[1]?.trim() || region.match(/\b(Surrey|Vancouver|Burnaby|Langley|Coquitlam|Delta|Richmond)\b/i)?.[1] || ''
  const route=lines.filter(x=>/^\d{1,3}$/.test(x))
  return {id:text.match(/\b(?:JY|N2)[A-Z\d]{9,28}\b/i)?.[0]||'',qr:'',street:address?.[2]||'',city,unit:address?.[1]||'',route:route.length===1?route[0]:'',review:true}
}
// Uneven lighting across a label can put two rows of one QR code in different shadows.
function readShadedCode(image) {
  const {data,width,height}=image
  const stride=width+1
  const integral=new Float64Array(stride*(height+1))
  for(let y=0;y<height;y++){
    let row=0
    for(let x=0;x<width;x++){
      row+=data[(y*width+x)*4+1]
      integral[(y+1)*stride+x+1]=row+integral[y*stride+x+1]
    }
  }
  const radius=Math.max(16,Math.round(Math.min(width,height)/35))
  for(let y=0;y<height;y++){
    const top=Math.max(0,y-radius),bottom=Math.min(height,y+radius+1)
    for(let x=0;x<width;x++){
      const left=Math.max(0,x-radius),right=Math.min(width,x+radius+1)
      const sum=integral[bottom*stride+right]-integral[top*stride+right]-integral[bottom*stride+left]+integral[top*stride+left]
      const offset=(y*width+x)*4
      const v=data[offset+1] < sum/((bottom-top)*(right-left))*0.81 ? 0 : 255
      data[offset]=data[offset+1]=data[offset+2]=v
    }
  }
  return jsQR(data,width,height,{inversionAttempts:'dontInvert'})?.data || ''
}
let digitWeights;
async function readDigit(canvas,box){
  digitWeights??=fetch(new URL('mnist-digits.bin',vendor)).then(r=>{if(!r.ok)throw Error();return r.arrayBuffer()}).then(b=>new Float32Array(b)).catch(e=>{digitWeights=null;throw e});
  const weights=await digitWeights;
  const c=document.createElement('canvas');c.width=c.height=28;
  const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,28,28);
  const scale=21/Math.max(box.w,box.h),dw=box.w*scale,dh=box.h*scale;
  ctx.drawImage(canvas,box.x,box.y,box.w,box.h,(28-dw)/2,(28-dh)/2,dw,dh);
  const px=ctx.getImageData(0,0,28,28).data;
  let input=Float32Array.from({length:784},(_,i)=>Math.max(0,Math.min(1,(165-px[i*4+1])/95)));
  let offset=0;
  function layer(size,channels,outputs,pool){
    const step=Math.floor(size/pool),out=new Float32Array(outputs*step*step);
    const bias=offset+outputs*channels*25;
    for(let o=0;o<outputs;o++)for(let y=0;y<step*pool;y++)for(let x=0;x<step*pool;x++){
      let sum=weights[bias+o];
      for(let ch=0;ch<channels;ch++)for(let dy=0;dy<5;dy++)for(let dx=0;dx<5;dx++){
        const xx=x+dx-2,yy=y+dy-2;
        if(xx>=0&&yy>=0&&xx<size&&yy<size)sum+=input[(ch*size+yy)*size+xx]*weights[offset+((o*channels+ch)*5+dy)*5+dx];
      }
      const idx=(o*step+Math.floor(y/pool))*step+Math.floor(x/pool);out[idx]=Math.max(out[idx],sum);
    }
    input=out;offset=bias+outputs;
  }
  layer(28,1,8,2);layer(14,8,16,3);
  const scores=Array.from({length:10},(_,digit)=>{let score=weights[offset+2560+digit];for(let i=0;i<256;i++)score+=input[i]*weights[offset+i*10+digit];return {digit,score}});
  scores.sort((a,b)=>b.score-a.score);
  return scores[0].digit.toString();
}

function handwritingCrops(frame) {
  // Work on a thumbnail. Bold route digits form a run of tall, aligned strokes.
  const c=document.createElement('canvas');
  c.width=Math.min(680,frame.width); c.height=Math.round(frame.height*c.width/frame.width);
  const g=c.getContext('2d');g.drawImage(frame,0,0,c.width,c.height);
  const w=c.width,h=c.height,pixels=g.getImageData(0,0,w,h).data;
  const ink=new Uint8Array(w*h),queue=new Int32Array(w*h), boxes=[];
  for(let i=0;i<ink.length;i++) ink[i]=pixels[i*4+1]<105?1:0;
  for(let i=0;i<ink.length;i++){
    if(!ink[i])continue;
    let head=0,tail=1,x0=w,y0=h,x1=0,y1=0;
    queue[0]=i;ink[i]=0;
    while(head<tail){
      const j=queue[head++],x=j%w,y=Math.floor(j/w);
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      for(const n of [j-w,j+w,x?j-1:-1,x<w-1?j+1:-1])if(ink[n]){ink[n]=0;queue[tail++]=n}
    }
    const bh=y1-y0+1,bw=x1-x0+1,fill=tail/(bw*bh);
    if(bh>h*.027&&bh<h*.32&&bw>bh*.09&&bw<bh*1.4&&fill>.075&&fill<.78)
      boxes.push({x:x0,y:y0,w:bw,h:bh});
  }
  const runs=[];
  for(const b of boxes){
    const run=[b];let last=b;
    for(const next of boxes.filter(k=>k.x>b.x).sort((a,b)=>a.x-b.x)){
      const gap=next.x-last.x-last.w;
      if(gap>last.h*.62)break;
      if(gap>=-b.h*.22 && next.h/b.h>.53&&next.h/b.h<1.55&&Math.abs(next.y-b.y)<b.h*.4){run.push(next);last=next}
    }
    if(run.length>4 || run.every(d=>d.w<d.h*.20))continue;
    runs.push({run,score:b.h*(run.length>1?1.8:0.45)});
  }
  return runs.sort((a,b)=>b.score-a.score).slice(0,3).map(({run})=>{
    const left=Math.min(...run.map(b=>b.x)), top=Math.min(...run.map(b=>b.y)),right=Math.max(...run.map(b=>b.x+b.w)),bottom=Math.max(...run.map(b=>b.y+b.h));
    const crop=document.createElement('canvas'),scale=80/(bottom-top);
    crop.width=Math.ceil((right-left)*scale)+24;crop.height=104;
    const ctx=crop.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,crop.width,crop.height);
    ctx.drawImage(c,left,top,right-left,bottom-top,12,12,crop.width-24,80);
    return {crop,count:run.length,boxes:run,source:c};
  });
}

export function scan(container,onResult) {
  let closed=false,stream,worker,timer,busy=false
  const video=document.createElement('video'), status=document.createElement('p'), button=document.createElement('button')
  video.muted=true;video.playsInline=true;video.autoplay=true
  video.style.cssText='width:100%;max-height:32vh;object-fit:contain;background:#122523'
  button.type='button';button.textContent='读取当前面单';button.disabled=true
  const view=document.createElement('div'),guide=document.createElement('div'),digits=document.createElement('button');
  view.className='scan-view';guide.className='digit-guide';guide.hidden=true;
  digits.type='button';digits.textContent='单扫手写编号';
  view.append(video,guide);container.replaceChildren(view,status,button,digits);
  digits.onclick=async()=>{
    if(closed||busy||!video.videoWidth)return;
    clearTimeout(timer);
    if(guide.hidden){
      const scale=Math.min(video.clientWidth/video.videoWidth,video.clientHeight/video.videoHeight);
      const width=Math.min(scale*video.videoWidth*.75,scale*video.videoHeight*1.6);
      Object.assign(guide.style,{width:width+'px',height:width/3+'px',left:'50%',top:'50%',transform:'translate(-50%,-50%)'});
      guide.hidden=false;digits.textContent='读取框内数字';status.textContent='把手写数字放进框内，留一点白边';return}
    busy=true;digits.disabled=button.disabled=true;
    try{
      const v=video.getBoundingClientRect(),r=guide.getBoundingClientRect();
      const scale=Math.min(v.width/video.videoWidth,v.height/video.videoHeight);
      const left=v.left+(v.width-scale*video.videoWidth)/2,top=v.top+(v.height-scale*video.videoHeight)/2;
      const crop=document.createElement('canvas');crop.width=560;crop.height=480;
      const ctx=crop.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,560,480);
      const ratio=r.width/r.height;
      ctx.drawImage(video,(r.left-left)/scale,(r.top-top)/scale,r.width/scale,r.height/scale,50,160,460,460/ratio);
      const candidate=handwritingCrops(crop)[0];
      if(!candidate){status.textContent='未分清数字，请调整距离再读一次';return}
      const guess=(await Promise.all(candidate.boxes.map(b=>readDigit(candidate.source,b)))).join('');
      if(closed)return;
      onResult({route:guess});status.textContent='读到 '+guess+'，请核对后保存';guide.hidden=true;digits.textContent='单扫手写编号';
    }catch{if(!closed)status.textContent='数字读取失败，请重试或手动填写'}
    finally{busy=false;digits.disabled=button.disabled=false}
  }
  status.textContent='正在打开后置摄像头…'
  const read=async()=>{
    if(closed||busy||!video.videoWidth)return
    busy=true;button.disabled=true;status.textContent='正在手机上识别，请稍候…'
    try{
      const frame=document.createElement('canvas')
      frame.width=video.videoWidth;frame.height=video.videoHeight
      frame.getContext('2d').drawImage(video,0,0)
      await load('reader.js')
      const bitmap=new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(frame)))
      const decode=(formats)=>{
        try{const reader=new ZXing.MultiFormatReader();return reader.decode(bitmap,new Map([[ZXing.DecodeHintType.POSSIBLE_FORMATS,formats]])).getText()}catch{return ''}
      }
      await load('jsqr.js')
      const image=frame.getContext('2d').getImageData(0,0,frame.width,frame.height)
      const qr=decode([ZXing.BarcodeFormat.QR_CODE]) || jsQR(image.data,image.width,image.height,{inversionAttempts:'dontInvert'})?.data || readShadedCode(image), id=decode([ZXing.BarcodeFormat.CODE_128,ZXing.BarcodeFormat.CODE_39])
      let result=parseLabel('')
      try {
        await load('ocr.js')
        if(closed)return
        worker=await Tesseract.createWorker('eng',1,{workerPath:new URL('worker.js',vendor).href,corePath:new URL('tesseract-core-lstm.wasm.js',vendor).href,langPath:vendor.href})
        if(closed){await worker.terminate();return}
        await worker.setParameters({tessedit_pageseg_mode:'11'})
        const {data}=await worker.recognize(frame,{rotateAuto:true})
        result=parseLabel(data.text)
        if(!result.street){
          const top=document.createElement('canvas')
          top.width=frame.width;top.height=Math.ceil(frame.height*0.54)
          const ctx=top.getContext('2d')
          for(const degrees of [-6,6]){
            ctx.fillStyle='#fff';ctx.fillRect(0,0,top.width,top.height)
            ctx.save();ctx.translate(top.width/2,top.height/2);ctx.rotate(degrees*Math.PI/180)
            ctx.drawImage(frame,-top.width/2,-top.height/2);ctx.restore()
            const pass=await worker.recognize(top)
            const address=parseLabel(pass.data.text)
            if(address.street){Object.assign(result,{street:address.street,unit:address.unit,city:address.city||result.city});break}
          }
        }
        if(!result.route){
          await worker.setParameters({tessedit_pageseg_mode:'8',tessedit_char_whitelist:'0123456789'});
          for(const {crop,count,boxes,source} of handwritingCrops(frame)){
            if(count>1){result.route=(await Promise.all(boxes.map(b=>readDigit(source,b)))).join("");break}
            const {data:digits}=await worker.recognize(crop);
            const guess=digits.text.trim();
            if(/^\d{1,4}$/.test(guess)&&guess.length===count&&digits.confidence>=45){result.route=guess;break}
          }
        }
      }finally{
        if(!closed&&(id||qr||result.id||result.street||result.route)){
          result.id=id||result.id;result.qr=qr
          status.textContent='已读取，请核对包裹编号和地址'
          onResult(result)
        }else if(!closed)status.textContent='未读清，请对准整张面单重试，或手动录入'
        if(worker){await worker.terminate();worker=null}
      }
    }catch{if(!closed)status.textContent='识别未完成，可重试或手动录入'}
    finally{busy=false;button.disabled=false}
  }
  button.onclick=()=>{guide.hidden=true;digits.textContent='单扫手写编号';read()}
  ;(async()=>{
    try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}},audio:false})
      if(closed){stream.getTracks().forEach(t=>t.stop());return}
      video.srcObject=stream;await video.play();button.disabled=false
      status.textContent='请对准整张面单，即将自动读取'
      timer=setTimeout(read,2200)
    }catch{if(!closed)status.textContent='摄像头未开启。请检查 HTTPS 和相机权限，或手动录入。'}
  })()
  return ()=>{closed=true;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());if(worker){worker.terminate();worker=null}}
}






