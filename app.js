import { all, save, update } from "./store.js";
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
                  ? "缺路线号"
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
      (b.onclick = () => openRecord(rows.find((r) => r.id === b.dataset.key))),
  );
}
async function render() {
  mapClean?.();
  mapClean = null;
  rows = (await all())
    .filter((r) => r.day === day.value)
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
  let tabs = [
    "派送清单",
    "地图",
    "待核对 " + review.length,
    "凭证 " + done.length,
  ];
  $("nav").innerHTML = tabs
    .map(
      (t, i) =>
        '<button class="' +
        (i === tab ? "active" : "") +
        '">' +
        t +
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
  let list = [pending, pending, review, done][tab];
  if (tab === 1) {
    let map = document.createElement("div");
    map.id = "map";
    body.append(map);
    let clean = await showMap(map, pending, (rs) => {
      modal("<h2>站点包裹</h2>" + rs.map(row).join(""));
      bind(detail);
    });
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
  bind(body);
}
day.onchange = render;
const fields = {
  id: "包裹号",
  route: "路线号",
  qr: "二维码内容",
  street: "主门牌和街道",
  city: "城市及省份",
  unit: "楼栋及单元号",
};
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
            esc(r[k]) +
            '" ' +
            (k === "id" ? "required " + (fresh ? "" : "readonly") : "") +
            "></label>",
        )
        .join("") +
      '<label><input type="checkbox" name="review" ' +
      (r.review ? "checked" : "") +
      '> 地址待核对</label><button class="primary">确认保存</button></form>',
  );
  let form = detail.querySelector("form");
  if (fresh) {
    let camera = $("camera");
    Promise.resolve(
      scan(camera, (v) => {
        if (!camera.isConnected) return;
        for (let k in fields) if (v[k]) form.elements[k].value = v[k];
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
      if (!data.id) throw Error("请填写包裹号");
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
  modal('<h2>路线截图补录</h2><div id="importZone"></div>');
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
      '">导航到站</a><h3>送达凭证</h3><div id="pics"></div>' +
      (pending
        ? '<button class="primary" id="finish">确认已送达</button>'
        : '<button id="share">分享三张照片</button><button id="submit">' +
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
  ["包裹面单", "投递位置", "补充凭证"].forEach((label, i) => {
    let box = document.createElement("label");
    box.textContent = i + 1 + " · " + label;
    if (ps[i]) {
      let url = URL.createObjectURL(ps[i]);
      urls.push(url);
      let a = document.createElement("a");
      a.href = url;
      a.download = files(r)[i].name;
      const preview = document.createElement("img");
      preview.className = "photo";
      preview.alt = label;
      preview.src = url;
      box.append(preview);
      a.textContent = "　保存照片";
      box.append(a);
    }
    if (pending) {
      let input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = async () => {
        if (!input.files.length) return;
        let next = ps.slice();
        next[i] = input.files[0];
        try {
          let updated = { ...r, photos: next };
          await update(r.id, { photos: next });
          openRecord(updated);
        } catch (err) {
          alert("照片保存失败：" + err.message);
        }
      };
      box.append(input);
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
    $("share").onclick = async () => {
      let data = { files: files(r) };
      try {
        if (navigator.canShare?.(data)) await navigator.share(data);
        else alert("请点每张照片旁的“保存照片”。");
      } catch (err) {
        if (err.name !== "AbortError") alert(err.message);
      }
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
