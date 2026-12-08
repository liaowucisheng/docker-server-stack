/* 考勤工时结算 · 前端交互（纯浏览器，无后端） */
(function () {
  "use strict";
  const $ = function (s) { return document.querySelector(s); };
  const state = { mWb: null, dWb: null, meta: null, blobUrl: null, filename: null, busy: false };

  const drop = $("#drop"), picker = $("#picker");

  drop.addEventListener("click", function () { if (!state.busy) picker.click(); });
  drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", function () { drop.classList.remove("over"); });
  drop.addEventListener("drop", function (e) {
    e.preventDefault(); drop.classList.remove("over");
    handle(Array.prototype.slice.call(e.dataTransfer.files));
  });
  picker.addEventListener("change", function () { handle(Array.prototype.slice.call(picker.files)); });

  function showErr(id, msg) {
    const el = $(id);
    if (!msg) { el.style.display = "none"; return; }
    el.textContent = msg; el.style.display = "block";
  }

  function chip(tag, name, cls) {
    return '<div class="file"><span class="tag ' + (cls || "") + '">' + tag + "</span>" +
           '<span class="nm" title="' + name + '">' + name + "</span>" +
           '<span class="ok">✓</span></div>';
  }

  async function handle(list) {
    if (state.busy) return;
    list = list.filter(function (f) { return /\.xlsx$/i.test(f.name); });
    if (list.length !== 2) {
      showErr("#err", list.length > 2 ? "只需两个文件：月报 + 日报"
                                     : "请同时选中两个文件（月报 + 日报各一份）；.xls 请先另存为 .xlsx");
      return;
    }
    showErr("#err", "");
    state.busy = true;
    drop.querySelector(".big").textContent = "正在解析…";
    $("#files").innerHTML = "";

    try {
      const books = [];
      for (const f of list) {
        const buf = await f.arrayBuffer();
        let wb;
        try { wb = await KQCore.loadBook(buf); }
        catch (e) { throw new Error("无法读取 " + f.name + "，可能不是有效的 xlsx 文件"); }
        const isDaily = wb.worksheets.some(function (w) { return w.name === "打卡详情"; });
        books.push({ name: f.name, wb: wb, kind: isDaily ? "daily" : "monthly" });
      }
      const daily = books.filter(function (b) { return b.kind === "daily"; });
      const monthly = books.filter(function (b) { return b.kind === "monthly"; });
      if (daily.length !== 1 || monthly.length !== 1) {
        throw new Error("两个文件都被识别为" + (daily.length === 2 ? "日报" : "月报") +
                        "，请确认一份月报 + 一份日报");
      }

      const rows = KQCore.readDaily(daily[0].wb);
      const d0 = rows.reduce(function (a, b) {
        return (b.date.y < a.date.y || (b.date.y === a.date.y &&
                (b.date.m < a.date.m || (b.date.m === a.date.m && b.date.d < a.date.d)))) ? b : a;
      }).date;
      const wd = KQCore.suggestWorkdays(d0.y, d0.m);
      const hasHoliday = !!KQCore.suggestWorkdays;

      state.mWb = monthly[0].wb;
      state.dWb = daily[0].wb;
      state.meta = { year: d0.y, month: d0.m };

      $("#files").innerHTML = chip("月报", monthly[0].name) +
                              chip("日报", daily[0].name, "daily");
      $("#period").textContent = d0.y + " 年 " + d0.m + " 月";
      $("#workdays").value = wd;
      $("#recog").textContent = "月报 ✓　日报 ✓　打卡记录 " + rows.length + " 条";
      $("#card2").classList.remove("hidden");
      $("#card3").classList.add("hidden");
      $("#card2").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      showErr("#err", e.message || String(e));
      $("#files").innerHTML = "";
    } finally {
      state.busy = false;
      drop.querySelector(".big").textContent = "把月报和日报拖到这里，或点击选择";
    }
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

  // 供调试/演示使用
  window.KQApp = { render: render, state: state };
})();
