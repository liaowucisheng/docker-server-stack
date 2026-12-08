/* 考勤工时结算 · 纯前端规则引擎
 * 与 attendance_core.py 行为一致，可在浏览器与 Node 中运行
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KQCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const LUNCH_LO = 12.0, LUNCH_HI = 14.0;
  const LV = { RED: 3, ORG: 2, GREY: 1, BLACK: 0 };
  const COLOR = { 3: "FFC00000", 2: "FFC55A11", 1: "FF808080", 0: "FF000000" };
  const LVNAME = { 3: "red", 2: "orange", 1: "grey", 0: "black" };
  const FONT = "宋体";
  const CN_MONTH = { 1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六",
                     7: "七", 8: "八", 9: "九", 10: "十", 11: "十一", 12: "十二" };
  const BORDER_COLOR = "FFBFBFBF";
  const HEAD_FILL = "FFDCE6F1";
  const SUM_FILL = "FFF2F2F2";

  const COLS = [["日期", 10, 20], ["人员", 8, 12], ["开始时间", 7, 11], ["结束时间", 7, 11],
                ["打卡工时/h", 8, 13], ["项目", 20, 26], ["事项/备注", 60, 80], ["提示", 30, 46]];

  /* ---------------- 基础工具 ---------------- */
  function isDate(v) { return v instanceof Date; }

  function norm(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "string") return v;
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "object") {
      if (Array.isArray(v.richText)) return v.richText.map(function (t) { return t.text; }).join("");
      if (v.result !== undefined && v.result !== null) return norm(v.result);
      if (v.text !== undefined) return String(v.text);
      if (v.hyperlink !== undefined) return String(v.text || v.hyperlink);
      if (v.error !== undefined) return "";
    }
    return String(v);
  }

  function num(v) {
    const n = parseFloat(norm(v));
    return isFinite(n) ? n : 0;
  }

  function parseDateTxt(s) {
    const m = /(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(norm(s));
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +m[3] };
  }

  // "08:25" / "8:25" / 0.3514 / Date → 分钟数（可含小数）
  function toMinutes(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "string") {
      const s = v.trim();
      if (!s || s === "--") return null;
      const m = /^(\d{1,2}):(\d{2})/.exec(s);
      return m ? (+m[1]) * 60 + (+m[2]) : null;
    }
    if (typeof v === "number") return v > 1 ? v : v * 1440;   // 0~1 视为 Excel 时间序列
    if (v instanceof Date) return v.getUTCHours() * 60 + v.getUTCMinutes();
    return null;
  }

  function fmtHM(minutes) {
    const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
    return h + ":" + (m < 10 ? "0" + m : m);
  }

  function overlap(a, b) { return Math.max(0, Math.min(b, LUNCH_HI) - Math.max(a, LUNCH_LO)); }

  function dispLen(s) {
    s = String(s == null ? "" : s);
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      n += (c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) ||
        (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
        (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) ||
        (c >= 0xffe0 && c <= 0xffe6))) ? 2 : 1;
    }
    return n;
  }

  function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }

  /* ---------------- 法定工作日 ---------------- */
  const HOLIDAYS = (typeof require === "function" && typeof module === "object")
    ? require("./holidays.js") : (window.KQ_HOLIDAYS || {});
  // 浏览器端由 holidays.js 注入 window.KQ_HOLIDAYS

  function suggestWorkdays(year, month) {
    const data = HOLIDAYS[String(year)];
    const dim = new Date(year, month, 0).getDate();
    let nd = 0;
    if (!data) {
      for (let d = 1; d <= dim; d++) {
        const w = new Date(year, month - 1, d).getDay();
        if (w !== 0 && w !== 6) nd++;
      }
      return nd;
    }
    const off = new Set(), work = new Set();
    (data.off || []).forEach(function (rg) {
      const a = new Date(rg[0] + "T00:00:00"), b = new Date(rg[1] + "T00:00:00");
      for (let t = a; t <= b; t.setDate(t.getDate() + 1)) {
        off.add(t.getFullYear() + "-" + (t.getMonth() + 1) + "-" + t.getDate());
      }
    });
    (data.work || []).forEach(function (s) {
      const p = s.split("-");
      work.add(+p[0] + "-" + (+p[1]) + "-" + (+p[2]));
    });
    for (let d = 1; d <= dim; d++) {
      const dt = new Date(year, month - 1, d), w = dt.getDay();
      const key = year + "-" + month + "-" + d;
      if ((w !== 0 && w !== 6 && !off.has(key)) || work.has(key)) nd++;
    }
    return nd;
  }

  /* ---------------- 读取 ---------------- */
  async function loadBook(file) {
    const ExcelJS = (typeof require === "function" && typeof module === "object")
      ? require("./vendor/exceljs.min.js") : window.ExcelJS;
    const wb = new ExcelJS.Workbook();
    const buf = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
    await wb.xlsx.load(buf);
    return wb;
  }

  function readMonthly(wb) {
    const ws = wb.worksheets[0];
    const rows = [];
    for (let r = 5; r <= ws.rowCount; r++) {
      const name = norm(ws.getCell(r, 1).value).trim();
      if (!name) continue;
      rows.push({
        name: name,
        due: ws.getCell(r, 7).value, days: ws.getCell(r, 8).value,
        rest: ws.getCell(r, 9).value, normal: ws.getCell(r, 10).value,
        abn: ws.getCell(r, 11).value, stdH: ws.getCell(r, 12).value,
        actH: ws.getCell(r, 13).value
      });
    }
    if (!rows.length) throw new Error("月报中未找到人员数据（应从第 5 行起有姓名）");
    return rows;
  }

  function readDaily(wb) {
    const ws = wb.getWorksheet("打卡详情");
    if (!ws) throw new Error("日报中没有「打卡详情」工作表，请确认上传的是日报文件");
    const rows = [];
    for (let r = 5; r <= ws.rowCount; r++) {
      const dTxt = norm(ws.getCell(r, 1).value);
      const name = norm(ws.getCell(r, 2).value).trim();
      const dm = parseDateTxt(dTxt);
      if (!name || !dm) continue;
      const tm = toMinutes(ws.getCell(r, 9).value);
      rows.push({
        date: dm, dateTxt: dTxt, name: name,
        time: tm === null ? null : tm / 60,
        status: norm(ws.getCell(r, 10).value),
        loc: norm(ws.getCell(r, 11).value),
        note: norm(ws.getCell(r, 13).value)
      });
    }
    if (!rows.length) throw new Error("日报「打卡详情」中没有可识别的打卡记录");
    return rows;
  }

  /* ---------------- 计算 ---------------- */
  function key(d) { return d.y + "-" + d.m + "-" + d.d; }

  function compute(people, rowsAll) {
    const byP = new Map();
    rowsAll.forEach(function (r) {
      const k = r.name;
      if (!byP.has(k)) byP.set(k, new Map());
      const days = byP.get(k);
      const dk = key(r.date);
      if (!days.has(dk)) days.set(dk, []);
      days.get(dk).push(r);
    });

    const data = {}, stats = [];
    people.forEach(function (p) {
      const name = p.name, blocks = [];
      const dayMap = byP.get(name) || new Map();
      const dayKeys = Array.from(dayMap.keys()).sort(function (a, b) {
        const A = a.split("-").map(Number), B = b.split("-").map(Number);
        return A[0] - B[0] || A[1] - B[1] || A[2] - B[2];
      });

      dayKeys.forEach(function (dk) {
        const recs = dayMap.get(dk);
        const seen = new Set(), notes = [];
        recs.forEach(function (r) {
          const t = (r.note || "").trim();
          if (t && t !== "--" && !seen.has(t)) { seen.add(t); notes.push(t); }
        });
        const noteTxt = notes.join("\n");
        const invalid = recs.filter(function (r) { return r.status.indexOf("失效") === 0; });
        const lack = recs.filter(function (r) { return r.status === "缺卡"; });
        const valid = recs.filter(function (r) {
          return r.status !== "缺卡" && r.status.indexOf("失效") !== 0;
        }).sort(function (a, b) { return (a.time || 0) - (b.time || 0); });
        if (!valid.length) return;

        const pairs = [];
        let i = 0;
        while (i < valid.length - 1) { pairs.push([valid[i], valid[i + 1]]); i += 2; }
        const tail = i === valid.length - 1 ? valid[i] : null;

        const segs = pairs.map(function (ab) {
          const a = ab[0], b = ab[1];
          return { t1: a.time, t2: b.time, missing: false, src: a, src2: b,
                   ov: round2(overlap(a.time, b.time)) };
        });
        if (tail) segs.push({ t1: tail.time, t2: null, missing: true, src: tail, src2: null, ov: 0 });

        const single = segs.length === 1 && !segs[0].missing;
        segs.forEach(function (s) {
          s.lunchStart = !!(single && s.t1 >= 12.0 && s.t1 <= 14.0);
          if (s.lunchStart) s.ded = 0;
          else if (single) s.ded = Math.min(2, s.ov);
          else s.ded = 0;

          const locs = []; let bk1 = false, bk2 = false;
          [s.src, s.src2].forEach(function (r, idx) {
            if (!r) return;
            if (r.status.indexOf("地点异常") >= 0 && r.loc) {
              const md = /地点异常(\d+)米/.exec(r.status);
              locs.push([md ? +md[1] : null, r.loc]);
            }
            if (r.status.indexOf("补卡") >= 0) { if (idx === 0) bk1 = true; else bk2 = true; }
          });
          // 去重（保留顺序）
          const uniq = [], seenL = new Set();
          locs.forEach(function (l) { const k2 = l[0] + "|" + l[1]; if (!seenL.has(k2)) { seenL.add(k2); uniq.push(l); } });
          s.locs = uniq; s.bk1 = bk1; s.bk2 = bk2;
          s.span = s.missing ? 0 : Math.max(0, s.t2 - s.t1);
          s.left = Math.max(0, s.span - s.ded);
        });

        const dayFlags = [];
        const mm = /^\s*(\d{1,2})月(\d{1,2})日/.exec(noteTxt);
        const dm = key(dk).split("-").map(Number);
        if (mm && +mm[1] !== dm[1]) {
          dayFlags.push([LV.RED, "备注写" + mm[1] + "月" + mm[2] + "日，与打卡日不符"]);
        }
        const total = segs.reduce(function (a, s) { return a + s.left; }, 0);
        if (total > 12) dayFlags.push([LV.RED, "单日" + total.toFixed(2) + "h，工时超长"]);
        if (invalid.length) dayFlags.push([LV.ORG, "含" + invalid.length + "条失效卡已剔除"]);
        if (lack.length) dayFlags.push([LV.ORG, "当日缺卡" + lack.length + "次"]);

        blocks.push({ note: noteTxt, segs: segs, single: single, dayFlags: dayFlags });
      });

      const hours = blocks.reduce(function (a, b) {
        return a + b.segs.reduce(function (x, s) { return x + s.left; }, 0);
      }, 0);
      const segsN = blocks.reduce(function (a, b) { return a + b.segs.length; }, 0);
      data[name] = blocks;
      stats.push({ name: name, due: num(p.due), days: blocks.length, segs: segsN, hours: round2(hours) });
    });
    return { data: data, stats: stats };
  }

  /* ---------------- 写工作簿 ---------------- */
  function font(size, bold, color) {
    const f = { name: "宋体", size: size || 10 };
    if (bold) f.bold = true;
    if (color) f.color = { argb: color };
    return f;
  }
  const thin = { style: "thin", color: { argb: BORDER_COLOR } };
  const BORDER = { top: thin, left: thin, bottom: thin, right: thin };

  function setWidth(ws, idx, w) { ws.getColumn(idx).width = w; }

  function buildSheet(wb, name, blocks, workdays, statsItem) {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    const wdays = Math.min(workdays, Math.max(1, Math.round(num(statsItem.due))));
    const std = wdays * 8;
    const flags = { red: 0, orange: 0, grey: 0, black: 0 };
    let r = 2;

    blocks.forEach(function (blk) {
      blk.segs.forEach(function (s, k) {
        const cA = ws.getCell(r, 1); cA.value = s.src.dateTxt;
        ws.getCell(r, 2).value = name;

        if (s.t1 != null) {
          const c = ws.getCell(r, 3);
          c.value = s.t1 / 24; c.numFmt = "h:mm";
          if (s.bk1) c.font = font(10, false, COLOR[LV.RED]);
        }

        let redE = false;
        const marks = [];
        if (s.t2 == null) {
          ws.getCell(r, 5).value = 0;
          redE = true;
          marks.push([LV.RED, "无下班卡，工时记0"]);
          if (s.bk1) marks.push([LV.ORG, "上班卡为补卡"]);
        } else {
          const c = ws.getCell(r, 4);
          c.value = s.t2 / 24; c.numFmt = "h:mm";
          if (s.bk2) c.font = font(10, false, COLOR[LV.RED]);

          const f = s.ded > 0 ? "(D" + r + "-C" + r + ")*24-" + s.ded : "(D" + r + "-C" + r + ")*24";
          ws.getCell(r, 5).value = { formula: f };

          if (s.t1 > 12 && s.t1 < 14 && !s.lunchStart) { marks.push([LV.ORG, "午间卡 " + fmtHM(s.t1 * 60) + " 上班"]); redE = true; }
          if (s.t2 > 12 && s.t2 < 14) { marks.push([LV.ORG, "午间卡 " + fmtHM(s.t2 * 60) + " 下班"]); redE = true; }
          if (blk.single && s.t1 >= 18) marks.push([LV.ORG, "仅18:00后打卡（" + s.left.toFixed(2) + "h），白天无记录"]);
          if (s.ded > 0 && s.left < 2) { marks.push([LV.RED, "扣午休后仅" + s.left.toFixed(2) + "h（＜2h）"]); redE = true; }
          if (s.ded > 0 && s.ded < 2) marks.push([LV.GREY, "午休扣减" + s.ded + "h"]);
          if (s.lunchStart) marks.push([LV.GREY, "午休期间上班（" + fmtHM(s.t1 * 60) + "开始），不扣午休"]);
          if (s.bk1 || s.bk2) marks.push([LV.ORG, "补卡（不计加班）"]);
          s.locs.forEach(function (lc) {
            if (lc[0] != null && lc[0] < 200) marks.push([LV.BLACK, "地点偏移" + lc[0] + "米"]);
            else marks.push([LV.BLACK, "地点异常：" + lc[1]]);
          });
        }

        ws.getCell(r, 5).numFmt = "0.00";
        ws.getCell(r, 6).value = "";
        ws.getCell(r, 7).value = k === 0 ? blk.note : (blk.note ? "同上" : "");

        let all = k === 0 ? blk.dayFlags.concat(marks) : marks;
        if (all.length) {
          all.sort(function (a, b) { return b[0] - a[0]; });
          const cell = ws.getCell(r, 8);
          const lvls = new Set(all.map(function (m) { return m[0]; }));
          if (lvls.size === 1) {
            cell.value = all.map(function (m) { return m[1]; }).join("；");
            cell.font = font(10, false, COLOR[all[0][0]]);
          } else {
            cell.value = { richText: all.map(function (m, i2) {
              return { font: { name: "宋体", size: 10, color: { argb: COLOR[m[0]] } },
                       text: m[1] + (i2 < all.length - 1 ? "；" : "") };
            }) };
            cell.font = font(10);
          }
          const mx = Math.max.apply(null, all.map(function (m) { return m[0]; }));
          flags[LVNAME[mx]]++;
        }
        if (redE) ws.getCell(r, 5).font = font(10, false, COLOR[LV.RED]);
        r++;
      });
    });

    const last = r - 1, hasRow = last >= 2;

    // 列宽
    COLS.forEach(function (col, i) {
      const idx = i + 1;
      if (idx === 7 || idx === 8) { setWidth(ws, idx, col[2]); return; }
      let need = dispLen(col[0]) + 2;
      if (idx === 3 || idx === 4) {
        need = Math.max(need, 10);               // 时间列固定 10，不按数值算宽度
      } else if (hasRow) {
        for (let rr = 2; rr <= last; rr++) {
          const v = ws.getCell(rr, idx).value;
          if (v === null || v === undefined || typeof v !== "string") continue;
          need = Math.max(need, dispLen(v) + 2);
        }
      }
      setWidth(ws, idx, Math.max(col[1], Math.min(col[2], need)));
    });

    const perG = Math.max(8, Math.floor(ws.getColumn(7).width / 2.1));
    const perH = Math.max(6, Math.floor(ws.getColumn(8).width / 2.1));

    if (hasRow) {
      for (let rr = 2; rr <= last; rr++) {
        const lg = String(norm(ws.getCell(rr, 7).value)).split("\n")
          .reduce(function (a, ln) { return a + Math.max(1, Math.ceil(dispLen(ln) / (perG * 2))); }, 0);
        let hv = ws.getCell(rr, 8).value;
        const hTxt = hv && hv.richText ? hv.richText.map(function (t) { return t.text; }).join("") : norm(hv);
        const lh = String(hTxt).split("\n")
          .reduce(function (a, ln) { return a + Math.max(1, Math.ceil(dispLen(ln) / (perH * 2))); }, 0);
        ws.getRow(rr).height = Math.max(20, Math.min(240, Math.max(lg, lh, 1) * 14.5 + 6));
      }
    }

    // 表头
    COLS.forEach(function (col, i) {
      const c = ws.getCell(1, i + 1);
      c.value = col[0];
      c.font = font(10, true);
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_FILL } };
      c.border = BORDER;
      c.alignment = { horizontal: "center", vertical: "middle" };
    });
    ws.getRow(1).height = 24;

    if (hasRow) {
      for (let rr = 2; rr <= last; rr++) {
        for (let ci = 1; ci <= COLS.length; ci++) {
          const c = ws.getCell(rr, ci);
          c.border = BORDER;
          c.alignment = { vertical: "middle", wrapText: ci >= 6 && ci <= 8,
                          horizontal: ci <= 5 ? "center" : "left" };
          if (c.value && typeof c.value === "object" && c.value.richText) continue;
          if (!c.font || !c.font.color) c.font = font(10);
        }
      }
    }

    // 底部汇总
    const c1 = ws.getCell(r, 3); c1.value = "打卡工时"; c1.font = font(11, true);
    const c2 = ws.getCell(r, 4); c2.value = "总计"; c2.font = font(11, true);
    const c5 = ws.getCell(r, 5);
    c5.value = hasRow ? { formula: "SUM(E2:E" + last + ")" } : 0;
    c5.font = font(11, true); c5.numFmt = "0.00";
    r++;
    const c31 = ws.getCell(r, 3); c31.value = CN_MONTH[statsItem._month] + "月工作日"; c31.font = font(11, true);
    const c41 = ws.getCell(r, 4); c41.value = wdays; c41.font = font(11, true);
    const c51 = ws.getCell(r, 5); c51.value = std; c51.font = font(11, true); c51.numFmt = "0.00";
    [last + 1, last + 2].forEach(function (rr) {
      [3, 4, 5].forEach(function (ci) {
        const c = ws.getCell(rr, ci);
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SUM_FILL } };
        c.border = BORDER;
        c.alignment = { horizontal: ci === 3 ? "right" : "center", vertical: "middle" };
      });
      ws.getRow(rr).height = 22;
    });

    statsItem.std = std;
    statsItem.wdays = wdays;
    statsItem.flags = flags;
    return ws;
  }

  function buildRoster(wb, monthRows) {
    const ws = wb.addWorksheet("考勤概况及名单", { views: [{ state: "frozen", ySplit: 2 }] });
    const heads = ["发薪", "姓名", "应出勤天数(天)", "实际出勤天数(天)", "休息天数(天)",
                   "正常天数(天)", "异常天数(天)", "标准工作时长(小时)", "实际工作时长(小时)"];
    const widths = [26, 11, 15, 16, 13, 12, 12, 18, 18];

    ws.mergeCells("G1:I1");
    const g1 = ws.getCell("G1");
    g1.value = "考勤概况"; g1.font = font(10, true);
    g1.alignment = { horizontal: "center", vertical: "middle" };

    heads.forEach(function (h, i) {
      const c = ws.getCell(2, i + 1);
      c.value = h; c.font = font(10, true);
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_FILL } };
      c.border = BORDER;
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      ws.getColumn(i + 1).width = widths[i];
    });
    ws.getRow(2).height = 34;

    let r = 3;
    monthRows.forEach(function (p) {
      if (p.name === "企业公用账号") return;
      const vals = ["", p.name, p.due, p.days, p.rest, p.normal, p.abn, p.stdH, p.actH];
      vals.forEach(function (v, i) {
        const c = ws.getCell(r, i + 1);
        c.value = (v === undefined ? "" : v);
        c.border = BORDER;
        c.alignment = { horizontal: i === 0 ? "left" : "center", vertical: "middle" };
        c.font = font(10);
        if (i === 8 && typeof v === "number") c.numFmt = "0.00";
      });
      if (num(p.days) === 0) {
        for (let i = 1; i <= 9; i++) ws.getCell(r, i).font = font(10, false, COLOR[LV.GREY]);
      }
      ws.getRow(r).height = 20;
      r++;
    });
  }

  /* ---------------- 主流程 ---------------- */
  async function build(monthlyBuf, dailyBuf, workdays) {
    const mWb = await loadBook(monthlyBuf);
    const dWb = await loadBook(dailyBuf);
    return buildFromBooks(mWb, dWb, workdays);
  }

  async function buildFromBooks(mWb, dWb, workdays) {
    const monthRows = readMonthly(mWb);
    const rowsAll = readDaily(dWb);

    const people = monthRows.filter(function (p) { return num(p.days) > 0; });
    if (!people.length) throw new Error("月报中「实际出勤天数」全部为 0，无需生成");

    const first = rowsAll.map(function (r) { return r.date; })
      .reduce(function (a, b) {
        return (b.y < a.y || (b.y === a.y && (b.m < a.m || (b.m === a.m && b.d < a.d)))) ? b : a;
      });
    const year = first.y, month = first.m;
    let wd = workdays;
    if (wd == null || wd === "" || +wd <= 0) wd = suggestWorkdays(year, month);
    wd = +wd;

    const res = compute(people, rowsAll);
    const noPunch = res.stats.filter(function (s) { return !(res.data[s.name] || []).length; })
      .map(function (s) { return s.name; });
    const stats = res.stats.filter(function (s) { return (res.data[s.name] || []).length > 0; });
    const kept = people.filter(function (p) {
      return stats.some(function (s) { return s.name === p.name; });
    });

    ensureLib();
    const wb = new ExcelJSWorkbook();
    stats.forEach(function (s) { s._month = month; });
    kept.forEach(function (p) {
      const st = stats.find(function (s) { return s.name === p.name; });
      buildSheet(wb, p.name.slice(0, 31), res.data[p.name], wd, st);
    });
    buildRoster(wb, monthRows);

    const totalH = round2(stats.reduce(function (a, s) { return a + s.hours; }, 0));
    const flags = { red: 0, orange: 0, grey: 0, black: 0 };
    stats.forEach(function (s) {
      Object.keys(flags).forEach(function (k) { flags[k] += (s.flags && s.flags[k]) || 0; });
    });

    return {
      workbook: wb,
      meta: {
        year: year, month: month, workdays: wd, total_hours: totalH,
        people: stats.length, sheets: wb.worksheets.length,
        flags: flags, no_punch: noPunch,
        excluded: monthRows.filter(function (p) { return num(p.days) <= 0; }).map(function (p) { return p.name; })
      },
      people: stats.map(function (s) {
        return { name: s.name, days: s.days, segs: s.segs, hours: s.hours,
                 std: s.std, wdays: s.wdays, flags: s.flags };
      })
    };
  }

  let ExcelJSWorkbook = null;
  function setExcelJS(lib) { ExcelJSWorkbook = lib.Workbook; }
  function ensureLib() {
    if (ExcelJSWorkbook) return;
    const lib = (typeof require === "function" && typeof module === "object")
      ? require("./vendor/exceljs.min.js") : window.ExcelJS;
    ExcelJSWorkbook = lib.Workbook;
  }

  return {
    build: build, buildFromBooks: buildFromBooks,
    loadBook: loadBook, readMonthly: readMonthly, readDaily: readDaily,
    suggestWorkdays: suggestWorkdays, setExcelJS: setExcelJS,
    _internal: { norm: norm, num: num, toMinutes: toMinutes, dispLen: dispLen, parseDateTxt: parseDateTxt }
  };
});
