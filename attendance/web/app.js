/* 考勤工时结算 · 前端交互（纯浏览器，无后端） */
(function () {
  "use strict";
  const $ = function (s) { return document.querySelector(s); };
  const state = {
    mWb: null, dWb: null, mName: "", dName: "",
    meta: null, blobUrl: null, filename: null, busy: false
  };

  const drop = $("#drop"), picker = $("#picker");
  const DROP_IDLE = "把月报和日报拖到这里，或点击选择";

  // 微信内置浏览器（安卓 X5 / iOS WKWebView）不支持 a[download] 存 blob，
  // 上传也要走「在浏览器打开」才完整可用，这里提前把话说清楚
  const IS_WECHAT = typeof navigator !== "undefined" &&
                    /MicroMessenger/i.test(navigator.userAgent || "");
  if (IS_WECHAT) {
    const tip = $("#wxhint");
    if (tip) tip.classList.remove("hidden");
  }

  drop.addEventListener("click", function () { if (!state.busy) picker.click(); });
  drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", function () { drop.classList.remove("over"); });
  drop.addEventListener("drop", function (e) {
    e.preventDefault(); drop.classList.remove("over");
    handle(Array.prototype.slice.call(e.dataTransfer.files));
  });
  picker.addEventListener("change", function () {
    const list = Array.prototype.slice.call(picker.files);
    // 先取文件再清空：否则重复选择同一个文件不会再触发 change
    picker.value = "";
    handle(list);
  });

  // 点 chip 上的 × 移除那一份，方便换文件
  $("#files").addEventListener("click", function (e) {
    const btn = e.target.closest(".x");
    if (!btn || state.busy) return;
    if (btn.getAttribute("data-kind") === "daily") {
      state.dWb = null; state.dName = "";
    } else {
      state.mWb = null; state.mName = "";
    }
    $("#card2").classList.add("hidden");
    $("#card3").classList.add("hidden");
    showErr("#err", "");
    renderFiles();
  });

  function showErr(id, msg) {
    const el = $(id);
    if (!msg) { el.style.display = "none"; return; }
    el.textContent = msg; el.style.display = "block";
  }

  function pendingChip(tag) {
    return '<div class="file pending"><span class="tag">' + tag + "</span>" +
           '<span class="nm">未选择</span></div>';
  }

  function chip(tag, name, cls, kind) {
    return '<div class="file"><span class="tag ' + (cls || "") + '">' + tag + "</span>" +
           '<span class="nm" title="' + name + '">' + name + "</span>" +
           '<button class="x" type="button" data-kind="' + kind + '" title="移除">×</button></div>';
  }

  // 两个槽位始终可见：手机上一次只能选一个文件时，用户能直接看出还缺哪份
  function renderFiles() {
    $("#files").innerHTML =
      (state.mWb ? chip("月报", state.mName, "", "monthly") : pendingChip("月报")) +
      (state.dWb ? chip("日报", state.dName, "daily", "daily") : pendingChip("日报"));

    const big = drop.querySelector(".big");
    if (state.mWb && state.dWb) big.textContent = "两个文件已就绪，可以生成工资表了";
    else if (state.mWb) big.textContent = "已选月报，再点这里选择日报";
    else if (state.dWb) big.textContent = "已选日报，再点这里选择月报";
    else big.textContent = DROP_IDLE;
  }

  async function handle(list) {
    if (state.busy) return;

    const files = list.filter(function (f) { return /\.xlsx$/i.test(f.name); });
    if (!files.length) {
      showErr("#err", "只支持 .xlsx；.xls 请先在 Excel 里另存为 .xlsx 再选");
      return;
    }

    showErr("#err", "");
    state.busy = true;
    drop.querySelector(".big").textContent = "正在解析…";

    try {
      const batch = [];
      for (const f of files) {
        const buf = await f.arrayBuffer();
        let wb;
        try { wb = await KQCore.loadBook(buf); }
        catch (e) { throw new Error("无法读取 " + f.name + "，可能不是有效的 xlsx 文件"); }
        const isDaily = wb.worksheets.some(function (w) { return w.name === "打卡详情"; });
        batch.push({ name: f.name, wb: wb, kind: isDaily ? "daily" : "monthly" });
      }

      // 一次选了两个却是同一类型（多半是选错文件），直接提示，不留半截状态
      if (batch.length === 2 && batch[0].kind === batch[1].kind) {
        throw new Error("这两个文件都被识别为" +
                        (batch[0].kind === "daily" ? "日报" : "月报") +
                        "，请确认一份月报 + 一份日报");
      }

      // 后来选的覆盖同类型的旧文件
      batch.forEach(function (b) {
        if (b.kind === "daily") { state.dWb = b.wb; state.dName = b.name; }
        else { state.mWb = b.wb; state.mName = b.name; }
      });
      renderFiles();

      if (!state.mWb || !state.dWb) {
        const need = [];
        if (!state.mWb) need.push("月报");
        if (!state.dWb) need.push("日报");
        drop.querySelector(".big").textContent = "还缺" + need.join("和") + "，再点这里选择";
        return;   // 不是错误，只是还没选齐
      }

      analyze();
    } catch (e) {
      showErr("#err", e.message || String(e));
      renderFiles();
    } finally {
      state.busy = false;
    }
  }

  // 两份文件齐了：识别年月、推算法定工作日、展开第 2 步
  function analyze() {
    const rows = KQCore.readDaily(state.dWb);
    if (!rows.length) {
      throw new Error("日报里没有解析到打卡记录，请确认选的是「上下班打卡_日报」");
    }

    const d0 = rows.reduce(function (a, b) {
      return (b.date.y < a.date.y || (b.date.y === a.date.y &&
              (b.date.m < a.date.m || (b.date.m === a.date.m && b.date.d < a.date.d)))) ? b : a;
    }).date;

    state.meta = { year: d0.y, month: d0.m };

    $("#period").textContent = d0.y + " 年 " + d0.m + " 月";
    $("#workdays").value = KQCore.suggestWorkdays(d0.y, d0.m);
    $("#recog").textContent = "月报 ✓　日报 ✓　打卡记录 " + rows.length + " 条";
    $("#card2").classList.remove("hidden");
    $("#card3").classList.add("hidden");
    $("#card2").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  $("#reset").addEventListener("click", function () { location.reload(); });

  $("#gen").addEventListener("click", async function () {
    if (!state.mWb || state.busy) return;
    const btn = $("#gen");
    state.busy = true;
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span>生成中…';
    showErr("#err2", "");
    await new Promise(function (r) { setTimeout(r, 30); });   // 让按钮状态先渲染

    try {
      const wd = parseInt($("#workdays").value, 10);
      const r = await KQCore.buildFromBooks(state.mWb, state.dWb, isNaN(wd) ? null : wd);
      const buf = await r.workbook.xlsx.writeBuffer();
      const fname = r.meta.year + String(r.meta.month).padStart(2, "0") + "员工工资表.xlsx";
      if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
      state.blobUrl = URL.createObjectURL(new Blob([buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      }));
      state.filename = fname;

      render(r);
      $("#card3").classList.remove("hidden");
      $("#card3").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      console.error(e);
      showErr("#err2", "生成失败：" + (e.message || e));
    } finally {
      state.busy = false;
      btn.disabled = false;
      btn.textContent = "生成工资表";
    }
  });

  function render(r) {
    const m = r.meta, ps = r.people;
    $("#k-people").innerHTML = m.people + "<small>人</small>";
    $("#k-hours").innerHTML = m.total_hours.toFixed(2) + "<small>h</small>";
    $("#k-days").innerHTML = m.workdays + "<small>天</small>";
    $("#k-red").innerHTML = (m.flags.red || 0) + "<small>条</small>";

    const stdBase = m.workdays * 8;
    const max = Math.max(stdBase, Math.max.apply(null, ps.map(function (p) { return p.hours; }))) * 1.06;
    $("#bars").innerHTML = ps.map(function (p) {
      const std = p.std || stdBase;
      const w = Math.max(1, p.hours / max * 100);
      const sl = Math.min(100, std / max * 100);
      const over = p.hours > std;
      return '<div class="row"><div class="nm">' + p.name + "</div>" +
             '<div class="track"><div class="bar ' + (over ? "over" : "") + '" style="width:' + w.toFixed(1) + '%"></div>' +
             '<div class="stdline" style="left:' + sl.toFixed(1) + '%"></div></div>' +
             '<div class="vl">' + p.hours.toFixed(2) + "</div></div>";
    }).join("");

    $("#tbody").innerHTML = ps.map(function (p) {
      const std = p.std || stdBase;
      const gap = p.hours - std;
      const diff = gap > 0 ? '<span style="color:var(--orange)">+' + gap.toFixed(2) + "</span>"
                           : '<span class="muted">—</span>';
      const f = p.flags || {};
      const chips = [["red", "待处理"], ["orange", "关注"], ["grey", "说明"], ["black", "记录"]]
        .filter(function (kv) { return f[kv[0]]; })
        .map(function (kv) { return '<span class="chip ' + kv[0] + '">' + kv[1] + " " + f[kv[0]] + "</span>"; })
        .join("") || '<span class="muted">无</span>';
      return '<tr><td class="name">' + p.name + "</td><td>" + p.days + "</td><td>" + p.segs + "</td>" +
             '<td class="num">' + p.hours.toFixed(2) + "</td><td>" + std + "</td>" +
             '<td class="num">' + diff + "</td><td>" + chips + "</td></tr>";
    }).join("");

    const notes = [];
    if (m.no_punch && m.no_punch.length) {
      notes.push("<b>" + m.no_punch.join("、") + "</b> 月报有出勤但无有效打卡，未生成明细表");
    }
    if (m.excluded && m.excluded.length) {
      notes.push('已剔除实际出勤为 0 及虚拟账号：<span class="muted">' + m.excluded.join("、") + "</span>");
    }
    notes.push("已生成 " + m.sheets + " 个工作表（" + m.people + " 个人员明细 + 考勤概况及名单）");
    $("#note").innerHTML = notes.join("<br>");
  }

  $("#dl").addEventListener("click", function () {
    if (!state.blobUrl) return;

    // 微信里点下载通常毫无反应，先给出可操作的指引，再顺手试一次
    if (IS_WECHAT) {
      showErr("#err2", "微信内置浏览器不能保存文件：请点右上角「···」→「在浏览器打开」，" +
                       "重新选一次文件即可正常下载。");
      const tip = $("#wxhint");
      if (tip) tip.classList.remove("hidden");
    }

    const a = document.createElement("a");
    a.href = state.blobUrl;
    a.download = state.filename || "员工工资表.xlsx";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });

  $("#again").addEventListener("click", function () {
    $("#card2").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  renderFiles();   // 初始就把两个空槽位画出来

  // 供调试/演示使用
  window.KQApp = { render: render, state: state };
})();
