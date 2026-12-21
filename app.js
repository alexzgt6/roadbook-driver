import { all, save, update, correctTracking } from "./store.js";
import { scan } from "./scan.js";
import { showMap } from "./map.js";
const $ = (id) => document.getElementById(id),
  esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const day = $("day"),
  sheet = $("sheet"),
  detail = $("detail"),
  body = $("body");
day.value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
  .toISOString()
  .slice(0, 10);
let tab = 0,
  rows = [],
  cleanup,
  urls = [],
  timer,
  mapClean;
function notice(s) {
  $("msg").textContent = s;
  clearTimeout(timer);
  timer = setTimeout(() => ($("msg").textContent = ""), 3500);
}
function reset() {
  cleanup?.();
  cleanup = null;
  urls.forEach(URL.revokeObjectURL);
  urls = [];
}
sheet.onclose = reset;
$("close").onclick = () => sheet.close();
function modal(html) {
  sheet.classList.remove("stop-sheet");
  reset();
  detail.innerHTML = html;
  if (!sheet.open) sheet.showModal();
}
function row(r) {
  return (
    '<button class="row" data-key="' +
    esc(r.id) +
    '"><b class="route">' +
    esc(r.route || "—") +
    "</b><span>" +
    esc(r.street || "主门牌待补") +
    "<small>" +
    esc(
      [
        r.city || "城市待补",
        r.status === "submitted"
          ? "已确认提交"
          : r.status === "delivered"
            ? "待回传"
            : r.review
              ? !r.street
                ? "缺街道地址"
                : !r.route
                  ? "缺包裹编号"
                  : !r.unit
                    ? "单元号待核对"
                    : "地址待核对"
              : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ) +
    "</small></span><b>" +
    esc(r.unit ? "单元 " + r.unit : r.review ? "待核对" : "无单元") +
    "</b></button>"
  );
}
function bind(el) {
  el.querySelectorAll("[data-key]").forEach(
    (b) =>
      (b.onclick = () => {const r=rows.find(r=>r.id===b.dataset.key);if(tab===0 && r.status==="pending")selectPackage(r);else openRecord(r)}),
  );
}
let openToolsOnMap=false;
async function render() {
  mapClean?.();
  mapClean = null;
  rows = (await all())
    .filter((r) => r.day === day.value)
    .map(r => !r.route && /^\d{1,4}$/.test(r.id) ? {...r,route:r.id} : r)
    .sort((a, b) =>
      String(a.route).localeCompare(String(b.route), undefined, {
        numeric: true,
      }),
    );
  let pending = rows.filter((r) => r.status === "pending"),
    review = pending.filter((r) => r.review),
    done = rows.filter((r) => r.status !== "pending");
  $("stats").textContent =
    "共 " +
    rows.length +
    " 件　·　待送 " +
    pending.length +
    " 件　·　已送 " +
    done.length +
    " 件";
  const library=rows.filter(r => r.photos?.some(Boolean));
  let tabs = [
    "派送清单",
    "地图",
    "待核对 " + review.length,
    "照片库 " + library.length,
  ];
  $("nav").innerHTML = tabs
    .map(
      (t, i) =>
        '<button class="' +
        (i === tab ? "active" : "") +
        '">' +
        (i===1?'<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m2 5 6-3 8 3 6-3v17l-6 3-8-3-6 3zM8 2v17m8-14v17"/></svg> ':'')+t +
        "</button>",
    )
    .join("");
  [...$("nav").children].forEach(
    (b, i) =>
      (b.onclick = () => {
        tab = i;
        render();
      }),
  );
  body.innerHTML = "<h2>" + tabs[tab] + "</h2>";
  let list = [pending, pending, review, library][tab];
  document.body.classList.toggle("map-mode", tab === 1);
  if (tab === 1) {
    body.innerHTML = '<div class="map-head"><button id="backList" aria-label="按编号查看清单">☷ 编号</button><strong>派送地图</strong><button id="mapLibrary">照片库</button></div>';
    $("backList").onclick=()=>{tab=0;render()};
    let map = document.createElement("div");
    map.id = "map";
    body.append(map);
    let clean = await showMap(map, pending, (rs) => {
      if(rs.length===1){selectPackage(rs[0]);return}
      modal("<h2>选择包裹</h2>"+rs.map(row).join(""));
      sheet.classList.add("stop-sheet");
      detail.querySelectorAll("[data-key]").forEach(b=>b.onclick=()=>selectPackage(rs.find(r=>r.id===b.dataset.key)));
    });
    $("mapLibrary").onclick=()=>{tab=3;render()};
    const tools=map.querySelector("details");
    if (openToolsOnMap){tools.open=true;openToolsOnMap=false}
    if (typeof clean === "function") {
      if (map.isConnected) mapClean = clean;
      else clean();
    }
    return;
  }
  body.insertAdjacentHTML(
    "beforeend",
    list.length
      ? list.map(row).join("")
      : '<p class="empty">' +
          [
            "扫描第一件包裹，开始今天的路线。",
            "",
            "地址已全部核对。",
            "送达照片会按包裹归档。",
          ][tab] +
          "</p>",
  );
  if (tab === 3 && done.length) {
    const archive = document.createElement("button");
    archive.textContent = "打包当天凭证 ZIP";
    body.append(archive);
    archive.onclick = async () => {
      archive.disabled = true;
      try {
        const { exportDay } = await import("./export-day.js");
        await exportDay(done);
      } catch (err) {
        alert(err.message);
      } finally {
        archive.disabled = false;
      }
    };
  }
  if(tab===0 && pending.length){
    const locate=document.createElement("button");locate.textContent="定位或校正门牌";
    locate.onclick=()=>{openToolsOnMap=true;tab=1;render()};body.append(locate);
  }
  bind(body);
}
day.onchange = render;
const fields = {
  route: "包裹编号（手写数字）",
  id: "面单运单号（条形码下方）",
  qr: "二维码内容",
  street: "主门牌和街道",
  city: "城市及省份",
  unit: "楼栋及单元号",
};
function tracking(r){return !r.id || /^\d{1,4}$|^local:/.test(r.id) ? "" : r.id}
function edit(r = {}, fresh = false) {
  modal(
    "<h2>" +
      (fresh ? "扫描入单" : "核对地址") +
      "</h2>" +
      (fresh ? '<div id="camera"></div>' : "") +
      "<form>" +
      Object.entries(fields)
        .map(
          ([k, t]) =>
            "<label>" +
            t +
            '<input name="' +
            k +
            '" value="' +
            esc(k==="id"?tracking(r):r[k]) +
            '" ' +
            (k === "id" && !fresh && tracking(r) ? "readonly" : "") +
            "></label>",
        )
        .join("") +
      '<label><input type="checkbox" name="review" ' +
      (r.review ? "checked" : "") +
      '> 地址待核对</label><button class="primary">确认保存</button></form>',
  );
  let form = detail.querySelector("form");
  const scanDetails=document.createElement("details");
  const summary=document.createElement("summary");summary.textContent="面单扫码信息";
  scanDetails.append(summary);
  form.querySelector("button").before(scanDetails);
  for(const key of ["id","qr"])scanDetails.append(form.elements[key].closest("label"));
  const edited=new Set();
  form.addEventListener("input",e=>edited.add(e.target.name));
  form.elements.id.placeholder="扫描或填写面单上的完整运单号";
  form.elements.route.inputMode="numeric";
  form.elements.route.placeholder="包裹上手写的数字";
  if (fresh) {
    let camera = $("camera");
    Promise.resolve(
      scan(camera, (v) => {
        if (!camera.isConnected) return;
        for (let k in fields) if (v[k] && !edited.has(k)) form.elements[k].value = v[k];
        if (v.review) form.elements.review.checked = true;
      }),
    )
      .then((fn) => {
        if (typeof fn === "function") {
          if (camera.isConnected && sheet.open) cleanup = fn;
          else fn();
        }
      })
      .catch(() => notice("相机不可用，可手动填写"));
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    let b = form.querySelector("button");
    b.disabled = true;
    try {
      let data = Object.fromEntries(
        Object.keys(fields).map((k) => [k, form.elements[k].value.trim()]),
      );
      if(!data.route && !data.id && !r.id)throw Error("请填写包裹编号，或先扫描面单");
      if(!data.id)data.id=r.id || "local:"+crypto.randomUUID();
      if (fresh && (await all()).some((x) => x.id === data.id))
        throw Error("这个包裹已录入");
      const patch = {
        ...data,
        review:
          form.elements.review.checked ||
          !data.street ||
          !data.city ||
          !data.route ||
          !/^\d/.test(data.street),
      };
      if (fresh)
        await save(
          { ...patch, day: day.value, status: "pending", photos: [] },
          { createOnly: true },
        );
      else if(data.id!==r.id) await correctTracking(r.id,patch);
      else await update(r.id, patch);
      await render();
      if (fresh) {
        edit({}, true);
        detail.querySelector("h2").textContent =
          data.route + " 号已保存 · 扫下一件";
      } else {
        sheet.close();
        notice("包裹已保存");
      }
    } catch (err) {
      alert(err.message);
    } finally {
      b.disabled = false;
    }
  };
}
$("add").onclick = () => edit({}, true);
$("importBtn").onclick = async () => {
  const { mountImport } = await import("./import-list.js");
  modal('<h2>订单截图补录</h2><div id="importZone"></div>');
  mountImport(
    $("importZone"),
    async () => {
      sheet.close();
      await render();
    },
    day.value,
  );
};
function files(r) {
  return (r.photos || []).map(
    (blob, i) =>
      new File(
        [blob],
        r.route +
          "-" +
          r.id +
          "-" +
          (i + 1) +
          "." +
          (blob.type.split("/")[1] || "jpg"),
        { type: blob.type },
      ),
  );
}
function selectPackage(r){
  const address=[r.street,r.city].filter(Boolean).join(", ");
  modal('<h2>包裹编号 '+esc(r.route||'待补')+'</h2><p><strong>'+esc(r.street||'门牌待补')+'</strong><br>'+esc(r.unit?'单元 '+r.unit:r.review?'单元待核对':'无单元')+' · '+esc(r.city)+'</p><small>面单运单号 '+esc(tracking(r)||'待扫描')+'</small><div class="stop-actions"><button id="fixRoute">编辑编号和地址</button><a rel="noopener" target="_blank" href="https://maps.apple.com/?daddr='+encodeURIComponent(address)+'">导航</a></div><button class="deliver-action" id="beginProof">已配送</button>');
  sheet.classList.add("stop-sheet");
  $("fixRoute").onclick=()=>edit(r);
  $("beginProof").onclick=()=>openRecord(r);
}
async function saveToAlbum(r, images) {
  const data={files:images};
  try {
    if(navigator.canShare?.(data)){await navigator.share(data);return}
  } catch(err){if(err.name==="AbortError")return}
  modal("<h2>存到系统相册</h2><p>长按每张原图，选择“存储到照片”。</p>");
  for(const file of images){
    const img=document.createElement("img");
    const url=URL.createObjectURL(file);urls.push(url);
    img.src=url;img.alt=file.name;img.style.cssText="display:block;width:100%;height:auto;margin:12px 0";
    detail.append(img);
  }
  const back=document.createElement("button");back.textContent="返回包裹";back.onclick=()=>openRecord(r);detail.append(back);
}
function openRecord(r) {
  if (tab === 2) {
    edit(r);
    return;
  }
  let pending = r.status === "pending";
  modal(
    "<h2>" +
      esc(r.route) +
      " 号包裹</h2><p>" +
      esc(r.street) +
      " · " +
      esc(r.unit || "无已录单元") +
      "<small>" +
      esc(r.city) +
      "　" +
      esc(r.id) +
      '</small></p><button id="edit">核对资料</button> <a target="_blank" rel="noopener" href="https://maps.apple.com/?daddr=' +
      encodeURIComponent((r.street || "") + ", " + (r.city || "")) +
      '">导航到站</a><h3>送达凭证</h3><div id="pics"></div><button id="albumAll">三张一起存到相册</button><small>在 iPhone 系统菜单里选择“存储图像”。</small>' +
      (pending
        ? '<button class="primary" id="finish">确认已送达</button>'
        : '<button id="submit">' +
          (r.status === "submitted" ? "已确认提交" : "手动确认已提交 UniUni") +
          "</button>"),
  );
  $("edit").onclick = () => edit(r);
  if (pending) {
    let verify = document.createElement("button");
    verify.textContent = "扫码核对包裹";
    detail.querySelector("h3").before(verify);
    verify.onclick = () => {
      modal(
        "<h2>核对 " +
          esc(r.route) +
          ' 号包裹</h2><div id="verifyCam"></div><p id="verifyHint">对准包裹条码或二维码</p>',
      );
      cleanup = scan($("verifyCam"), (v) => {
        const comparisons = [];
        if (v.id && r.id) comparisons.push(v.id === r.id);
        if (v.qr && r.qr) comparisons.push(v.qr === r.qr);
        const match = comparisons.length > 0 && comparisons.every(Boolean);
        if (match) {
          openRecord(r);
          notice("包裹核对成功");
        } else $("verifyHint").textContent = "未匹配，请核对包裹后再扫";
      });
    };
  }
  let ps = r.photos || [];
  $("albumAll").disabled=![0,1,2].every(i=>ps[i] instanceof Blob);
  $("albumAll").onclick=()=>saveToAlbum(r,files(r));
  ["包裹面单", "投递位置", "补充凭证"].forEach((label, i) => {
    let box = document.createElement("div");
    box.textContent = i + 1 + " · " + label;
    if (ps[i]) {
      let url = URL.createObjectURL(ps[i]);
      urls.push(url);
      let a = document.createElement("button");
      a.onclick=()=>saveToAlbum(r,[files(r)[i]]);
      const preview = document.createElement("img");
      preview.className = "photo";
      preview.alt = label;
      preview.src = url;
      box.append(preview);
      a.textContent = "存到相册";
      box.append(a);
    }
    {
      let input = document.createElement("input");
      input.setAttribute("aria-label",ps[i]?"替换"+label:"拍摄"+label);
      if(pending && !ps[i])input.setAttribute("capture","environment");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = async () => {
        if (!input.files.length) return;
        let next = ps.slice();
        next[i] = input.files[0];
        try {
          let updated = await update(r.id, { photos: next, status:r.status==="submitted"?"delivered":r.status });
          openRecord(updated);
        } catch (err) {
          alert("照片保存失败：" + err.message);
        }
      };
      const action=document.createElement("span");
      action.className="proof-action";action.textContent=ps[i]?"替换照片":"拍第 "+(i+1)+" 张";
      box.append(action,input);
    }
    $("pics").append(box);
  });
  if (pending) {
    $("finish").disabled = ![0, 1, 2].every((i) => ps[i] instanceof Blob);
    $("finish").onclick = () => transition(r, "delivered");
  } else {
    $("submit").disabled = r.status === "submitted";
    $("submit").onclick = () => {
      if (confirm("已在 UniUni 完成这件包裹的提交？"))
        transition(r, "submitted");
    };

  }
}
async function transition(r, status) {
  try {
    await update(r.id, { status });
    sheet.close();
    await render();
  } catch (err) {
    alert(err.message);
  }
}
render().catch((e) => notice(e.message));
