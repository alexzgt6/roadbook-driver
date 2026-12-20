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
export function scan(container,onResult) {
  let closed=false,stream,worker,timer,busy=false
  const video=document.createElement('video'), status=document.createElement('p'), button=document.createElement('button')
  video.muted=true;video.playsInline=true;video.autoplay=true
  video.style.cssText='width:100%;max-height:32vh;object-fit:contain;background:#122523'
  button.type='button';button.textContent='读取当前面单';button.disabled=true
  container.replaceChildren(video,status,button)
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
      }finally{
        if(!closed&&(id||qr||result.id||result.street)){
          result.id=id||result.id;result.qr=qr
          status.textContent='已读取，请核对路线号和地址'
          onResult(result)
        }else if(!closed)status.textContent='未读清，请对准整张面单重试，或手动录入'
        if(worker){await worker.terminate();worker=null}
      }
    }catch{if(!closed)status.textContent='识别未完成，可重试或手动录入'}
    finally{busy=false;button.disabled=false}
  }
  button.onclick=read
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






