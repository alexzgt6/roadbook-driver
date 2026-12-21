import {all,save,update} from './store.js';
import {parseLabel} from './scan.js';

const vendor=new URL('./vendor/',import.meta.url);
const fieldNames={route:'包裹编号',street:'街道门牌',city:'城市',unit:'单元号'};

export function parseRouteList(text) {
  const ids=[...text.matchAll(/\b(?:JY|N2)[A-Z0-9]{9,28}\b/gi)];
  return ids.map((match,i)=>{
    const block=text.slice(match.index+match[0].length,ids[i+1]?.index??text.length);
    const lines=block.split('\n').map(line=>line.trim()).filter(Boolean);
    let route='';
    for(let j=0;j<lines.length;j++){
      const split=lines[j].match(/^(\d{1,4})\s+(?=(?:\w{1,6}-)?\d+\s)/);
      if(split){route=split[1];lines[j]=lines[j].slice(split[0].length);break;}
      if(/^\d{1,4}$/.test(lines[j])){route=lines[j];lines.splice(j,1);break;}
    }
    return {...parseLabel(lines.join('\n')),id:match[0].toUpperCase(),route};
  });
}
async function getWorker() {
  if(!window.Tesseract) await new Promise((resolve,reject)=>{
    const tag=document.createElement('script');
    tag.src=new URL('ocr.js',vendor);tag.onload=resolve;tag.onerror=reject;document.head.append(tag);
  });
  return window.Tesseract.createWorker('eng',1,{workerPath:new URL('worker.js',vendor).href,
    corePath:new URL('tesseract-core-lstm.wasm.js',vendor).href,langPath:vendor.href});
}
function el(tag,text){const n=document.createElement(tag);if(text)n.textContent=text;return n;}
export function mountImport(container,onSaved,day) {
  const file=el('input'),info=el('p','选择路线列表截图，在手机上识别。请核对包裹号，勾选要写入的字段。'),list=el('div');
  file.type='file';file.accept='image/*';file.multiple=true;
  container.replaceChildren(el('h2','路线截图补录'),info,file,list);
  function card(data) {
    const form=el('form'),id=el('input'),idLabel=el('label','完整运单号');
    id.value=data.id;id.required=true;idLabel.append(id);form.append(idLabel);
    const fields=[];
    for(const [key,name] of Object.entries(fieldNames)){
      const row=el('div'),label=el('label',name),check=el('input'),input=el('input');
      check.type='checkbox';label.prepend(check);input.value=data[key]||'';input.setAttribute('aria-label',name);
      row.append(label,input);form.append(row);fields.push({key,check,input});
    }
    const btn=el('button','保存勾选字段'),status=el('p');form.append(btn,status);
    form.onsubmit=async e=>{
      e.preventDefault();btn.disabled=true;
      try{
        const selected=fields.filter(f=>f.check.checked);
        if(!selected.length)throw Error('请勾选要保存的字段。');
        const tracking=id.value.trim().toUpperCase();
        const existing=(await all()).find(r=>String(r.id).toUpperCase()===tracking);
        if(existing && existing.day!==day)throw Error('此包裹已在其他日期登记。请核对。');
        const rec=existing?{...existing}:{id:tracking,day,status:'pending',photos:[],qr:'',review:true,route:'',unit:'',city:'',street:''};
        for(const f of selected)rec[f.key]=f.input.value.trim();
        if(!rec.route || !rec.street || !rec.city)rec.review=true;
        if(existing){ const patch=Object.fromEntries(selected.map(f=>[f.key,rec[f.key]])); if(rec.review)patch.review=true; await update(existing.id,patch); } else await save(rec,{createOnly:true});
        form.replaceChildren(el('p','已保存 '+tracking));
        if(!list.querySelector('input'))await onSaved?.();
      }catch(err){status.textContent=err.message||'保存失败。';}finally{btn.disabled=false;}
    };
    list.append(form,el('hr'));
  }
  file.onchange=async()=>{
    const files=[...file.files];if(!files.length)return;
    let worker,count=0;file.disabled=true;list.replaceChildren();
    try{
      info.textContent='正在加载本机文字识别…';worker=await getWorker();
      await worker.setParameters({tessedit_pageseg_mode:'6'});
      for(const [i,image] of files.entries()){
        if(!container.isConnected)break;
        info.textContent='正在识别第 '+(i+1)+' / '+files.length+' 张…';
        const result=await worker.recognize(image);
        for(const row of parseRouteList(result.data.text)){card(row);count++;}
      }
      info.textContent=count?'已读到 '+count+' 条。只保存你勾选的字段。':'没有读到完整运单号，请换清晰截图或手动录入。';
    }catch{info.textContent='截图读取失败，请改用清晰的 JPG 或 PNG。';}
    finally{if(worker)await worker.terminate();file.disabled=false;file.value='';}
  };
}


