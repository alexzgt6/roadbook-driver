import './vendor/leaflet/leaflet.js';
const L = window.L;
const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = new URL('./vendor/leaflet/leaflet.css', import.meta.url);
document.head.append(css);

function el(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}
function address(r) { return [r.street,r.city || 'Surrey BC'].join(', ').trim(); }
function key(r) { return address(r).toLowerCase().replace(/\s+/g,' '); }
function coordinates(r) {
  try {
    const pair = JSON.parse(localStorage.getItem('courier.pin.' + key(r)));
    if(pair?.length === 2 && pair.every(Number.isFinite)) return pair;
  } catch {}
  return [r.lat,r.lng].every(Number.isFinite) ? [r.lat,r.lng] : null;
}
function deliveryBadge(caption, many) {
  const canvas=document.createElement('canvas');
  const height=many?44:54, scale=Math.max(2,Math.min(4,window.devicePixelRatio||1));
  canvas.width=Math.round(44*scale);canvas.height=Math.round(height*scale);
  canvas.style.cssText='display:block;width:44px;height:'+height+'px;max-width:none';
  const ctx=canvas.getContext('2d');
  ctx.scale(canvas.width/44,canvas.height/height);
  ctx.fillStyle=many?'#234b40':'#153f35';
  ctx.strokeStyle=many?'#a2b8ac':'#fff';
  ctx.lineWidth=many?4:2;
  ctx.beginPath();
  if(many){ctx.arc(22,22,20,0,Math.PI*2)}
  else{ctx.moveTo(22,53);ctx.bezierCurveTo(19,43,2,35,2,22);ctx.arc(22,22,20,Math.PI,2*Math.PI);ctx.bezierCurveTo(42,35,25,43,22,53);ctx.closePath()}
  ctx.fill();ctx.stroke();
  let fontSize=16,metrics;
  do {
    ctx.font='bold '+fontSize+'px system-ui, sans-serif';
    metrics=ctx.measureText(caption);fontSize--;
  } while(metrics.width>35 && fontSize>=9);
  ctx.fillStyle='white';
  const x=22+(metrics.actualBoundingBoxLeft-metrics.actualBoundingBoxRight)/2;
  const y=22+(metrics.actualBoundingBoxAscent-metrics.actualBoundingBoxDescent)/2;
  ctx.fillText(caption,x,y);
  return canvas;
}
export function showMap(container, records, onSelect) {
  const rows = records.filter(r => !r.status || r.status==='pending');
  const panel = el('div'), canvas = el('div'), msg = el('p'), select = el('select');
  const lookup = el('button','查找门牌'), manual = el('button','手动定点'), nav = el('a','打开导航');
  select.setAttribute('aria-label','选择门牌');
  canvas.style.cssText='height:clamp(270px,44vh,490px);width:100%;z-index:0;border-radius:14px;background:#dce7df';
  panel.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0';
  select.style.maxWidth='100%';
  const tools=el("details"); tools.className="map-tools"; tools.append(el("summary","门牌定位"),panel,msg); container.replaceChildren(canvas,tools);
  const map=L.map(canvas,{zoomControl:false}).setView([49.17,-122.84],12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
  const locate=el('button','◎');
  locate.type='button';locate.className='my-location-control';
  locate.setAttribute('aria-label','回到我的位置');
  container.append(locate);
  let watch=null,ownPin=null,centerNext=false;
  function startLocation(){
    if(watch!==null || !navigator.geolocation)return;
    watch=navigator.geolocation.watchPosition(position=>{
      if(dead)return;
      const {latitude,longitude,heading}=position.coords;
      const point=[latitude,longitude];
      if(!ownPin)ownPin=L.marker(point,{interactive:false,keyboard:false,zIndexOffset:500,
        icon:L.divIcon({className:'my-position',html:'<span></span>',iconSize:[28,28],iconAnchor:[14,14]})
      }).addTo(map);
      ownPin.setLatLng(point);
      const glyph=ownPin.getElement().firstElementChild;
      glyph.classList.toggle('moving',Number.isFinite(heading));
      glyph.style.transform='rotate('+(Number.isFinite(heading)?heading:0)+'deg)';
      if(centerNext || (!groups.size && !locate.dataset.fixed)){map.panTo(point);centerNext=false}
      locate.dataset.fixed='yes';
    },error=>{
      if(dead)return;
      if(watch!==null)navigator.geolocation.clearWatch(watch);
      watch=null;
      if(ownPin){ownPin.remove();ownPin=null}
      if(centerNext){alert(error.code===1?'请在浏览器设置中允许位置访问，再点一次定位。':'暂时无法取得位置，请再试一次。');centerNext=false}
    },{enableHighAccuracy:true,maximumAge:5000,timeout:20000});
  }
  locate.onclick=()=>{if(ownPin)map.panTo(ownPin.getLatLng());else{centerNext=true;startLocation()}};
  const marks=L.layerGroup().addTo(map);
  const groups=new Map();
  for(const r of rows) {
    if (!r.street?.trim()) continue;
    if(!groups.has(key(r))) groups.set(key(r),[]);
    groups.get(key(r)).push(r);
  }
  for(const [k,g] of groups) select.add(new Option(address(g[0]),k));
  const group=()=>groups.get(select.value);
  let moving='', dead=false;
  const abort=new AbortController();
  function update() {
    moving='';
    const g=group();
    if(!g){msg.textContent='录入门牌和街道后可定位。';return;}
    nav.href='https://maps.apple.com/?daddr='+encodeURIComponent(address(g[0]));
    msg.textContent='查找门牌会将街道门牌和城市发给 BC Address Geocoder。可手动校正标记。';
  }
  function draw() {
    marks.clearLayers();
    const pins=[];
    for(const g of groups.values()){
      const pos=coordinates(g[0]); if(!pos) continue;
      const point=map.latLngToLayerPoint(pos);
      let pin=pins.find(p=>p.point.distanceTo(point)<36);
      if(!pin){pin={point,pos,rows:[]};pins.push(pin);}
      pin.rows.push(...g);
    }
    for(const p of pins){
      const many=p.rows.length>1;
      const caption=many?String(p.rows.length):String(p.rows[0].route||'待补');
      const label=deliveryBadge(caption,many);
      const size=many?[44,44]:[44,54];
      const icon=L.divIcon({html:label,className:'courier-marker '+(many?'pin-cluster':'pin-drop'),iconSize:size,iconAnchor:many?[22,22]:[22,54]});
      L.marker(p.pos,{icon,title:many?caption+' 件包裹':'包裹编号 '+caption}).addTo(marks).on('click',e=>{canvas.querySelectorAll('.selected-pin').forEach(n=>n.classList.remove('selected-pin'));e.target.getElement()?.classList.add('selected-pin');onSelect(p.rows)});
    }
  }
  function setPin(k,p){
    localStorage.setItem('courier.pin.'+k,JSON.stringify(p));
    map.setView(p,16);draw();
  }
  manual.onclick=()=>{moving=select.value;tools.open=false;msg.textContent='请点选地图上这个门牌的正确位置。';};
  map.on('click',e=>{if(moving){setPin(moving,[e.latlng.lat,e.latlng.lng]);moving='';msg.textContent='位置已保存。';}});
  async function query(g) {
    const url=new URL('https://geocoder.api.gov.bc.ca/addresses.geojson');
    url.search=new URLSearchParams({addressString:address(g[0]),outputSRS:'4326',maxResults:'1'});
    const resp=await fetch(url,{signal:abort.signal});
    if(!resp.ok)throw Error();
    return (await resp.json()).features?.[0];
  }
  function normalize(value) {
    return value.toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\b(street|avenue|road|drive|boulevard|lane|court|crescent)\b/g,
      word=>({street:'st',avenue:'ave',road:'rd',drive:'dr',boulevard:'blvd',lane:'ln',court:'ct',crescent:'cres'}[word])).replace(/\s+/g,' ').trim();
  }
  const batch=el('button','定位全部门牌');
  batch.onclick=async()=>{
    const pending=[...groups].filter(([,g])=>!coordinates(g[0]));
    if(!pending.length){msg.textContent='门牌都已有定位。';return;}
    if(!confirm('将 '+pending.length+' 个街道门牌和城市发送给 BC Address Geocoder 以定位，继续吗？'))return;
    batch.disabled=true;lookup.disabled=true;manual.disabled=true;
    let count=0;
    for(const [k,g] of pending){
      if(dead)break;
      try {
        const f=await query(g), props=f?.properties,p=f?.geometry?.coordinates;
        const city=normalize(g[0].city||'Surrey').replace(/\b(bc|canada|british columbia)\b/g,'').trim();
        if(p?.length===2 && p.every(Number.isFinite) && ['CIVIC_NUMBER','SITE','UNIT'].includes(props.matchPrecision) &&
           normalize(props.streetAddress)===normalize(g[0].street) && normalize(props.localityName)===city){
          localStorage.setItem('courier.pin.'+k,JSON.stringify([p[1],p[0]]));count++;
        }
      }catch{}
      if(dead)break;
      msg.textContent='已定位 '+count+' 个门牌…';
      await new Promise(resolve=>setTimeout(resolve,120));
    }
    if(dead)return;
    const remaining=[...groups.values()].filter(g=>!coordinates(g[0]));
    msg.textContent=remaining.length?'待定位：'+remaining.map(g=>address(g[0])).join('、'):'全部门牌已定位。';
    const pts=[...groups.values()].map(g=>coordinates(g[0])).filter(Boolean);
    if(pts.length)map.fitBounds(pts,{maxZoom:16,padding:[24,24]});
    draw();batch.disabled=false;lookup.disabled=false;manual.disabled=false;
  };
  lookup.onclick=async()=>{
    const g=group(),k=select.value; if(!g)return;
    lookup.disabled=true;msg.textContent='正在查询门牌…';
    try {
      const f=await query(g),p=f?.geometry?.coordinates;
      if(!p || !['CIVIC_NUMBER','SITE','UNIT'].includes(f.properties.matchPrecision) || !window.confirm('请核对定位结果：'+f.properties.fullAddress))throw Error();
      setPin(k,[p[1],p[0]]);msg.textContent='门牌位置已保存。';
    }catch{if(!dead)msg.textContent='位置尚未确认，可以点击「手动定点」。';}
    finally{lookup.disabled=false;}
  };
  if(groups.size){panel.append(batch,select,lookup,manual,nav);nav.target='_blank';nav.rel='noopener';}
  select.onchange=update;update();
  const bounds=[...groups.values()].map(g=>coordinates(g[0])).filter(Boolean);
  if(bounds.length)map.fitBounds(bounds,{maxZoom:16,padding:[24,24]});
  draw();map.on('zoomend',draw);startLocation();
  const observer=new ResizeObserver(()=>map.invalidateSize());observer.observe(canvas);
  return ()=>{dead=true;if(watch!==null)navigator.geolocation.clearWatch(watch);abort.abort();observer.disconnect();map.remove();};
}
