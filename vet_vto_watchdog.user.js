// ==UserScript==
// @name         VET/VTO Accepted Names CSV (DSO2)
// @namespace    vet-vto-watchdog
// @version      3.0.0
// @description  DSO2 opportunity-admin: VET/VTO accepted names to CSV. Reads the page data directly (no popup), popup scraping only as fallback.
// @match        https://scheduling.amazon.com/*
// @noframes
// @author       Akshay(akparaks)
// @homepageURL  https://github.com/akshayparakh036-ctrl/vet_vto_extracter
// @supportURL   https://github.com/akshayparakh036-ctrl/vet_vto_extracter/issues
// @updateURL    https://raw.githubusercontent.com/akshayparakh036-ctrl/vet_vto_extracter/refs/heads/main/vet_vto_watchdog.user.js?v=3.0.0
// @downloadURL  https://raw.githubusercontent.com/akshayparakh036-ctrl/vet_vto_extracter/refs/heads/main/vet_vto_watchdog.user.js?v=3.0.0
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const PW = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const vis = el => !!(el && (el.offsetParent !== null || el.getClientRects().length));
  const txt = el => (el.innerText || el.value || el.textContent || '').replace(/\s+/g, ' ').trim();
  async function waitFor(fn, timeout = 6000, step = 40) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  const onRoute = () => /opportunity-admin/i.test(location.hash) && /siteId=DSO2/i.test(location.hash);
  const isOppPage = () => document.body && /Sign-up Window/i.test(document.body.innerText || '');

  // ---------- state ----------
  const st = { vet: true, vto: true, time: '', off: new Set(), hl: 'all', kw: 'Nexus',
               pageFilter: false, pfWasOn: false, ov: {}, quietPopup: true, fast: true };
  const LS = 'vvc_v3';
  function loadSettings() {
    try {
      const j = JSON.parse(localStorage.getItem(LS) || '{}');
      ['vet', 'vto', 'time', 'hl', 'kw', 'pageFilter', 'quietPopup', 'fast'].forEach(k => { if (k in j) st[k] = j[k]; });
      if (j.ov && typeof j.ov === 'object') st.ov = j.ov;
      st.off = new Set(j.off || []);
    } catch (e) { /* ignore */ }
  }
  function saveSettings() {
    try {
      localStorage.setItem(LS, JSON.stringify({ vet: st.vet, vto: st.vto, time: st.time, hl: st.hl, kw: st.kw,
        pageFilter: st.pageFilter, quietPopup: st.quietPopup, fast: st.fast, ov: st.ov, off: [...st.off] }));
    } catch (e) { /* ignore */ }
  }

  // ---------- read the opportunities table ----------
  const DATE_RE = /^\d{4}-\d{2}-\d{2}(\s+[A-Za-z]+)?$/;
  function dateHeaders() {
    let c = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,.date_container *')].filter(e => DATE_RE.test(txt(e)));
    if (!c.length) {
      c = [...document.querySelectorAll('body *')].filter(e => e.childElementCount <= 2 && e.textContent.length <= 40 && DATE_RE.test(txt(e)));
    }
    return c;
  }
  function getSlots() {
    const out = [];
    const dHeads = dateHeaders();
    const kw = (st.kw || '').toLowerCase();
    document.querySelectorAll('tr').forEach(tr => {
      const rt = tr.innerText;
      if (!/Clone/.test(rt) || !/Modify/.test(rt)) return;
      const tds = [...tr.children].filter(c => /^(TD|TH)$/.test(c.tagName));
      const ti = tds.findIndex(td => /^(VET|VTO)$/.test(txt(td)));
      if (ti < 0) return;
      const link = [...tr.querySelectorAll('a,span,button')].find(e => /^\d+\s*\/\s*\d+$/.test(txt(e)) && e.children.length === 0);
      if (!link) return;
      const [acc, tot] = txt(link).split('/').map(s => parseInt(s, 10));
      const groups = (tds[ti - 1] ? tds[ti - 1].innerText : '').split('\n').map(s => s.trim()).filter(Boolean).join(' | ');
      const nx = tr.hasAttribute('data-nexus-hl') || !!tr.style.backgroundColor || (!!kw && groups.toLowerCase().includes(kw));
      let dh = null;
      for (const h of dHeads) { if (h.compareDocumentPosition(tr) & 4) dh = h; else break; }
      const dLabel = dh ? txt(dh) : '';
      out.push({
        tr, link, nx,
        date: dLabel ? dLabel.slice(0, 10) : '',
        dateLabel: dLabel,
        type: txt(tds[ti]),
        groups,
        accepted: acc, total: tot,
        start: txt(tds[ti + 2] || ''),
        end: txt(tds[ti + 3] || '')
      });
    });
    return out;
  }

  // ---------- filters ----------
  const pad = x => x.replace(/^(\d):/, '0$1:');
  const gKey = s => [s.date, s.type, s.start, s.end].join('~');
  const slotKey = s => [s.date, s.type, s.start, s.end, s.groups].join('~');
  const todayStr = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  function timeMatch(s) {
    const t = st.time.trim().replace(/\s*[-\u2013]\s*/g, '-');
    if (!t) return true;
    return t.split(/[,;\s]+/).filter(Boolean).some(tok => {
      if (tok.includes('-')) { const [a, b] = tok.split('-'); return pad(a) === s.start && pad(b) === s.end; }
      return pad(tok) === s.start || pad(tok) === s.end;
    });
  }
  const hlOk = s => st.hl === 'all' || (st.hl === 'only' ? !!s.nx : !s.nx);
  const typeOk = s => ((s.type === 'VET' && st.vet) || (s.type === 'VTO' && st.vto)) && hlOk(s);
  const isChosen = s => typeOk(s) && timeMatch(s) && !st.off.has(gKey(s));
  const chosen = slots => slots.filter(s => isChosen(s) && s.accepted > 0);
  function groupSlots(list) {
    const m = new Map();
    list.forEach(s => {
      const k = gKey(s);
      if (!m.has(k)) m.set(k, { key: k, date: s.date, type: s.type, start: s.start, end: s.end, slots: [], accepted: 0, total: 0 });
      const g = m.get(k);
      g.slots.push(s); g.accepted += s.accepted; g.total += s.total;
    });
    return [...m.values()];
  }
  function applyPageFilter() {
    getSlots().forEach(sl => { sl.tr.style.display = (st.pageFilter && !typeOk(sl)) ? 'none' : ''; });
  }

  // ---------- FAST READ: accepted employees straight from the page's Angular data (no popup) ----------
  const FIELD_RE = [
    ['name', /^(employee)?(full|display)?name$/i],
    ['login', /login|alias|username/i],
    ['id', /^(employee)?id$|employeeid|badge/i],
    ['proc', /process/i],
    ['site', /site|station|building|warehouse/i],
    ['time', /accept.*(time|date|at)$|(time|date).*accept|signup|timestamp/i],
    ['src', /source|origin|method/i]
  ];
  function oppOf(tr) {
    const A = PW.angular;
    if (!A) return null;
    const sc = A.element(tr).scope();
    if (!sc) return null;
    return sc.singleOpportunity || (sc.$eval && sc.$eval('singleOpportunity')) || null;
  }
  function keysOf(e) {
    const k = [];
    try { for (const key in e) { const v = e[key]; if (typeof v !== 'function') k.push(key); } } catch (x) { /* ignore */ }
    return k;
  }
  function mapFields(e) {
    const keys = keysOf(e), used = new Set(), map = {};
    FIELD_RE.forEach(([f, re]) => {
      const k = keys.find(x => !used.has(x) && re.test(x) && (typeof e[x] !== 'object' || e[x] === null));
      if (k) { map[f] = k; used.add(k); }
    });
    if (!map.name) {
      const fk = keys.find(x => /^first.?name$/i.test(x)), lk = keys.find(x => /^last.?name$/i.test(x));
      if (fk && lk) { map.first = fk; map.last = lk; }
    }
    if (!(map.name || map.first) || !(map.login || map.id)) return { map: null, keys };
    return { map, keys };
  }
  const g = (e, k) => { try { const v = k ? e[k] : ''; return v == null || typeof v === 'object' ? '' : String(v); } catch (x) { return ''; } };
  function fmtTime(v) {
    if (!v) return '';
    let d = null;
    if (/^\d{10,13}$/.test(v)) d = new Date(v.length <= 10 ? +v * 1000 : +v);
    else if (/^\d{4}-\d{2}-\d{2}T/.test(v)) d = new Date(v);
    if (!d || isNaN(d)) return v;
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} @ ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  // returns rows, or null if the fast path cannot be used (ctx.why says why)
  function fastRows(s, ctx) {
    if (!st.fast) { ctx.why = 'fast read off'; return null; }
    let opp;
    try { opp = oppOf(s.tr); } catch (e) { ctx.why = 'page data not readable: ' + e.message; return null; }
    if (!opp) { ctx.why = 'page data (angular) not found'; return null; }
    const list = opp.acceptedEmployees;
    if (!list || typeof list.length !== 'number') { ctx.why = 'no acceptedEmployees on opportunity'; return null; }
    if (list.length !== s.accepted) { ctx.why = `count mismatch (${list.length} vs ${s.accepted})`; return null; }
    if (!list.length) return [];
    const first = list[0];
    if (!first || typeof first !== 'object') { ctx.why = 'accepted entries are plain ids'; return null; }
    if (!ctx.map) {
      const r = mapFields(first);
      if (!r.map) { ctx.why = 'unknown employee fields: ' + r.keys.join(','); return null; }
      ctx.map = r.map;
    }
    const m = ctx.map, rows = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const name = m.name ? g(e, m.name) : `${g(e, m.last)}, ${g(e, m.first)}`;
      rows.push({ c: [name, g(e, m.login), g(e, m.id), g(e, m.proc), g(e, m.site), fmtTime(g(e, m.time)), g(e, m.src)] });
    }
    return rows;
  }

  // ---------- popup fallback ----------
  const findAcceptedTab = () =>
    [...document.querySelectorAll('a')].find(e => vis(e) && /^Accepted List/i.test(txt(e))) ||
    [...document.querySelectorAll('li,button,span')].find(e => vis(e) && /^Accepted List/i.test(txt(e)));
  const findAcceptedTable = () =>
    [...document.querySelectorAll('table')].find(t => vis(t) && /Time of Acceptance/i.test(t.innerText));
  const bodyRows = t => [...t.querySelectorAll('tr')].filter(r => r.querySelectorAll('td').length >= 7);

  async function scrapeSlot(slot) {
    slot.link.click();
    const tab = await waitFor(findAcceptedTab);
    if (!tab) return { rows: [], err: 'Accepted tab not found (popup did not open)' };
    tab.click();
    let table = await waitFor(findAcceptedTable, 2500);
    if (!table && tab.closest('li')) { tab.closest('li').click(); table = await waitFor(findAcceptedTable, 2500); }
    if (!table) return { rows: [], err: 'Accepted table not found' };
    await waitFor(() => { const t = findAcceptedTable(); return t && bodyRows(t).length >= slot.accepted; }, 3000);
    const t = findAcceptedTable();
    const rows = [];
    if (t) bodyRows(t).forEach(r => rows.push({ c: [...r.querySelectorAll('td')].map(txt).slice(0, 7) }));
    const ok = [...document.querySelectorAll('button,input[type=button],input[type=submit],a')].find(e => vis(e) && /^OK$/i.test(txt(e)));
    if (ok) ok.click();
    await waitFor(() => !findAcceptedTable(), 2500);
    await sleep(60);
    return { rows, err: rows.length ? '' : 'table had no rows' };
  }

  // ---------- quiet mode (fallback only): keep the popup invisible ----------
  const quiet = { on: false, els: new Set(), base: null, trs: [], obs: null, iv: null, pend: false };
  function quietSkip(el) {
    return el === document.body || el === document.documentElement || el === panel || el === dot ||
      el.contains(panel) || el.contains(dot) || quiet.trs.some(t => el.contains(t));
  }
  function quietHideEl(el) {
    if (quiet.els.has(el)) return;
    el.style.setProperty('opacity', '0', 'important');
    el.style.setProperty('pointer-events', 'none', 'important');
    el.style.setProperty('transition', 'none', 'important');
    quiet.els.add(el);
  }
  function quietHide() {
    if (!quiet.on) return;
    [...document.body.children].forEach(el => {
      if (!quiet.base.has(el) && !/^(SCRIPT|STYLE|LINK)$/.test(el.tagName) && !quietSkip(el)) quietHideEl(el);
    });
    document.querySelectorAll('[role=dialog],[class*=modal],[class*=dialog],[class*=overlay],[class*=backdrop]').forEach(el => {
      if (quietSkip(el)) return;
      if (/backdrop|overlay/i.test(el.getAttribute('class') || '') || /Eligible List|Accepted List/.test(el.textContent)) quietHideEl(el);
    });
  }
  function startQuiet(slots) {
    if (!st.quietPopup || quiet.on) return;
    quiet.on = true;
    quiet.base = new Set(document.body.children);
    quiet.trs = slots.map(s => s.tr);
    quiet.obs = new MutationObserver(() => {
      if (quiet.pend) return;
      quiet.pend = true;
      requestAnimationFrame(() => { quiet.pend = false; quietHide(); });
    });
    quiet.obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    quiet.iv = setInterval(quietHide, 50);
  }
  function stopQuiet() {
    if (!quiet.on) return;
    quiet.on = false;
    clearInterval(quiet.iv);
    if (quiet.obs) quiet.obs.disconnect();
    quiet.els.forEach(el => ['opacity', 'pointer-events', 'transition'].forEach(p => el.style.removeProperty(p)));
    quiet.els.clear();
  }

  // ---------- CSV ----------
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  function toCSV(records) {
    const head = ['Date', 'Type', 'Work Groups', 'Opp Start', 'Opp End', 'Employee Name', 'Employee Login',
      'Employee ID', 'Home Process', 'Home Site', 'Time of Acceptance', 'Source', 'Nexus/Highlighted'];
    return '\ufeff' + [head.map(esc).join(','), ...records.map(r => r.map(esc).join(','))].join('\r\n');
  }
  function download(name, csv) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- run ----------
  let busy = false, busySince = 0;
  async function collect(slots, records, info) {
    const used = new Set();
    let live = null;
    const ctx = {};
    let fast = 0, popup = 0;
    const resolve = s0 => {
      if (s0.tr.isConnected && !used.has(s0.tr)) return s0;
      live = live || getSlots();
      return live.find(x => slotKey(x) === slotKey(s0) && !used.has(x.tr)) || s0;
    };
    for (let i = 0; i < slots.length; i++) {
      const s = resolve(slots[i]);
      used.add(s.tr);
      setStatus(`${i + 1}/${slots.length} ${s.type} ${s.start}-${s.end}`);
      let rows = fastRows(s, ctx);
      if (rows) fast++;
      else {
        if (ctx.why && !info.why) info.why = ctx.why;
        startQuiet(slots);
        const r = await scrapeSlot(s);
        rows = r.rows;
        popup++;
        if (r.err && !rows.length && s.accepted > 0) info.errs.push(`${s.type} ${s.start}-${s.end}: ${r.err}`);
      }
      rows.forEach(r => records.push([s.date, s.type, s.groups, s.start, s.end, r.c[0].replace(/,\s+/g, ','), ...r.c.slice(1), s.nx ? 'Yes' : 'No']));
    }
    info.fast += fast; info.popup += popup;
  }

  async function run(slots, fileName) {
    if (busy) return;
    busy = true; busySince = Date.now();
    setStatus('Working...');
    const records = [], info = { fast: 0, popup: 0, why: '', errs: [] };
    try {
      await collect(slots, records, info);
      if (!records.length && quiet.on) {
        stopQuiet();
        info.errs.length = 0; info.fast = 0; info.popup = 0;
        setStatus('Nothing read with the popup hidden - retrying visibly...');
        await sleep(400);
        await collect(slots, records, info);
      }
      const seen = new Set();
      for (let i = records.length - 1; i >= 0; i--) {
        const k = records[i].join('|');
        if (seen.has(k)) records.splice(i, 1); else seen.add(k);
      }
      records.sort((a, b) => (a[0] + a[1] + a[3] + a[4]).localeCompare(b[0] + b[1] + b[3] + b[4]) || String(a[5]).localeCompare(String(b[5])));
      if (!records.length) {
        setStatus('No accepted names found' + (info.errs.length ? ' - ' + info.errs[0] : '') + (info.why ? ' [fast read: ' + info.why + ']' : ''));
      } else {
        download(fileName, toCSV(records));
        setStatus(`Downloaded ${records.length} names` +
          (info.popup ? ` (${info.fast} slot(s) fast, ${info.popup} via popup${info.why ? ': ' + info.why : ''})` : ' (fast read)') +
          (info.errs.length ? ` - ${info.errs.length} slot(s) failed: ${info.errs[0]}` : ''));
      }
    } catch (e) {
      console.error(e);
      setStatus('Error: ' + (e && e.message ? e.message : e));
    }
    stopQuiet();
    busy = false;
  }

  // ---------- UI ----------
  const dot = document.createElement('div');
  const panel = document.createElement('div');
  const status = document.createElement('div');
  function setStatus(s) { status.textContent = s; }
  let view = 'main', ddOpen = false;

  function buildUI() {
    Object.assign(dot.style, {
      position: 'fixed', right: '14px', bottom: '14px', width: '22px', height: '22px',
      borderRadius: '50%', background: '#6f42c1', border: '2px solid #fff',
      boxShadow: '0 0 6px rgba(0,0,0,.5)', cursor: 'pointer', zIndex: 2147483647
    });
    dot.title = 'VET / VTO accepted names';
    Object.assign(panel.style, {
      position: 'fixed', right: '14px', bottom: '46px', minWidth: '280px', maxHeight: '70vh', overflow: 'auto',
      background: '#fff', color: '#111', font: '13px Arial,sans-serif', border: '1px solid #999',
      borderRadius: '8px', padding: '10px', boxShadow: '0 4px 14px rgba(0,0,0,.35)',
      zIndex: 2147483647, display: 'none'
    });
    status.style.cssText = 'margin-top:8px;color:#555;font-size:12px;max-width:380px;word-break:break-word';
    dot.onclick = () => { panel.style.display = panel.style.display === 'none' ? 'block' : 'none'; if (panel.style.display === 'block') render(); };
    document.body.appendChild(panel);
    document.body.appendChild(dot);
  }

  function btn(label, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'margin:2px 4px 2px 0;padding:3px 8px;cursor:pointer;border:1px solid #6f42c1;background:#f3ecff;border-radius:4px;font-size:12px;color:#111';
    b.onclick = fn;
    return b;
  }
  function chk(label, checked, onch) {
    const l = document.createElement('label');
    l.style.cssText = 'margin-right:10px;cursor:pointer;white-space:nowrap';
    const i = document.createElement('input');
    i.type = 'checkbox'; i.checked = checked;
    i.onchange = () => onch(i.checked);
    l.appendChild(i);
    l.appendChild(document.createTextNode(' ' + label));
    return l;
  }
  function radio(label, value) {
    const l = document.createElement('label');
    l.style.cssText = 'display:block;cursor:pointer';
    const i = document.createElement('input');
    i.type = 'radio'; i.name = 'vvc_hl'; i.checked = st.hl === value;
    i.onchange = () => { st.hl = value; applyPageFilter(); };
    l.appendChild(i);
    l.appendChild(document.createTextNode(' ' + label));
    return l;
  }
  const box = title => {
    const d = document.createElement('div');
    d.style.cssText = 'margin-top:8px;padding-top:6px;border-top:1px solid #ddd';
    d.innerHTML = '<div style="font-weight:bold;color:#6f42c1;margin-bottom:3px">' + title + '</div>';
    return d;
  };

  function render() {
    if (busy) return;
    const slots = getSlots();
    panel.innerHTML = '';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px';
    const title = document.createElement('b');
    title.textContent = view === 'main' ? 'VET / VTO accepted names' : 'Settings';
    const gear = document.createElement('span');
    gear.textContent = view === 'main' ? '\u2699' : '\u2715';
    gear.title = view === 'main' ? 'Settings' : 'Back';
    gear.style.cssText = 'cursor:pointer;font-size:20px;line-height:1;padding:0 4px;color:#444';
    gear.onclick = () => { view = view === 'main' ? 'settings' : 'main'; render(); };
    head.appendChild(title);
    head.appendChild(gear);
    panel.appendChild(head);
    if (view === 'settings') renderSettings(); else renderMain(slots);
    panel.appendChild(status);
  }

  function renderMain(slots) {
    const b1 = box('1. Type & timing');
    b1.appendChild(chk('VET', st.vet, v => { st.vet = v; applyPageFilter(); render(); }));
    b1.appendChild(chk('VTO', st.vto, v => { st.vto = v; applyPageFilter(); render(); }));

    // timing dropdown (multi-select)
    const normTok = t => (t.includes('-') ? t.split('-').map(pad).join('-') : pad(t));
    const toks = st.time.trim().replace(/\s*[-\u2013]\s*/g, '-').split(/[,;\s]+/).filter(Boolean).map(normTok);
    const rangeCount = new Map();
    groupSlots(slots.filter(typeOk)).forEach(gr => {
      const r = gr.start + '-' + gr.end;
      rangeCount.set(r, (rangeCount.get(r) || 0) + 1);
    });
    const ranges = [...rangeCount.keys()].sort();
    const tw = document.createElement('div');
    tw.style.marginTop = '6px';
    const tl = document.createElement('div');
    tl.style.cssText = 'font-size:11px;color:#555;margin-bottom:2px';
    tl.textContent = 'Timing';
    tw.appendChild(tl);
    const ddBtn = document.createElement('button');
    ddBtn.type = 'button';
    ddBtn.style.cssText = 'width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 8px;border:1px solid #999;border-radius:4px;background:#fff;color:#111;cursor:pointer;font-size:12px;text-align:left';
    const ddTxt = document.createElement('span');
    ddTxt.textContent = toks.length ? toks.map(t => t.replace('-', ' - ')).join(', ') : 'All timings';
    const ddArrow = document.createElement('span');
    ddArrow.textContent = ddOpen ? '\u25B2' : '\u25BC';
    ddBtn.appendChild(ddTxt);
    ddBtn.appendChild(ddArrow);
    ddBtn.onclick = () => { ddOpen = !ddOpen; render(); };
    tw.appendChild(ddBtn);
    if (ddOpen) {
      const dl = document.createElement('div');
      dl.style.cssText = 'max-height:160px;overflow:auto;border:1px solid #ccc;border-top:none;border-radius:0 0 4px 4px;padding:4px 6px;background:#fafafa';
      const all = document.createElement('div');
      all.appendChild(chk('All timings', toks.length === 0, () => { st.time = ''; render(); }));
      dl.appendChild(all);
      if (!ranges.length) {
        const e = document.createElement('div');
        e.style.cssText = 'color:#888;font-size:11px';
        e.textContent = 'No timings found for the selected type';
        dl.appendChild(e);
      }
      ranges.forEach(r => {
        const row = document.createElement('div');
        row.appendChild(chk(`${r.replace('-', ' - ')} (${rangeCount.get(r)})`, toks.includes(r), v => {
          const set = new Set(toks);
          if (v) set.add(r); else set.delete(r);
          st.time = [...set].join(', ');
          render();
        }));
        dl.appendChild(row);
      });
      tw.appendChild(dl);
    }
    b1.appendChild(tw);

    const nxr = document.createElement('div');
    nxr.style.cssText = 'margin-top:6px;font-size:12px';
    nxr.appendChild(document.createTextNode('Highlighted (Nexus) slots: '));
    const nsel = document.createElement('select');
    [['all', 'Include'], ['exclude', 'Eliminate'], ['only', 'Show only']].forEach(([v, l]) => {
      const o = document.createElement('option');
      o.value = v; o.textContent = l; o.selected = st.hl === v;
      nsel.appendChild(o);
    });
    nsel.onchange = () => { st.hl = nsel.value; applyPageFilter(); render(); };
    nxr.appendChild(nsel);
    b1.appendChild(nxr);
    panel.appendChild(b1);

    // slots grouped by date (collapsible; only today open by default); same-time slots combined
    const b2 = box('2. Slots');
    const today = todayStr();
    const dates = [...new Set(slots.map(s => s.date || ''))].sort();
    const isOpen = d => (d in st.ov ? !!st.ov[d] : d === today);
    if (!st.vet && !st.vto) {
      const none = document.createElement('div');
      none.style.color = '#888';
      none.textContent = 'Tick VET and/or VTO to list slots.';
      b2.appendChild(none);
    }
    if (st.vet || st.vto) dates.forEach(d => {
      const ds = slots.filter(s => (s.date || '') === d && typeOk(s));
      const groups = groupSlots(ds);
      const label = (slots.find(s => (s.date || '') === d) || {}).dateLabel || 'Unknown date';
      const open = isOpen(d);
      const nT = groups.filter(x => x.type === 'VTO').length, nV = groups.filter(x => x.type === 'VET').length;
      const hd = document.createElement('div');
      hd.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:6px;padding:3px 4px;background:#f1eaff;border-radius:4px;cursor:pointer;font-weight:bold';
      const arrow = document.createElement('span');
      arrow.textContent = open ? '\u25BC' : '\u25B6';
      const lab = document.createElement('span');
      lab.style.flex = '1';
      lab.textContent = label + (d === today ? ' (today)' : '') + '  \u2013  ' +
        [st.vto ? 'VTO ' + nT : '', st.vet ? 'VET ' + nV : ''].filter(Boolean).join(' / ');
      hd.appendChild(arrow);
      hd.appendChild(lab);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.title = 'Select / unselect every slot on this date';
      cb.checked = groups.length > 0 && groups.every(x => !st.off.has(x.key));
      cb.onclick = e => e.stopPropagation();
      cb.onchange = () => { groups.forEach(x => (cb.checked ? st.off.delete(x.key) : st.off.add(x.key))); render(); };
      hd.appendChild(cb);
      hd.onclick = () => { st.ov[d] = !open; render(); };
      b2.appendChild(hd);
      if (!open) return;
      if (!groups.length) {
        const e = document.createElement('div');
        e.style.cssText = 'color:#888;padding:2px 6px';
        e.textContent = 'No slots of the selected type';
        b2.appendChild(e);
        return;
      }
      ['VTO', 'VET'].forEach(type => {
        const list = groups.filter(x => x.type === type).sort((a, b) => (a.start + a.end).localeCompare(b.start + b.end));
        if (!list.length) return;
        const th = document.createElement('div');
        th.style.cssText = 'font-weight:bold;margin:4px 0 0 6px';
        th.textContent = `${type} (${list.length})`;
        b2.appendChild(th);
        list.forEach(gr => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:1px 0 1px 6px';
          const ok = timeMatch(gr);
          if (!ok) row.style.opacity = '.4';
          const many = gr.slots.length > 1 ? `  \u00D7${gr.slots.length}` : '';
          row.appendChild(chk(`${gr.start} - ${gr.end} (${gr.accepted}/${gr.total})${many}`, ok && !st.off.has(gr.key),
            v => { if (v) st.off.delete(gr.key); else st.off.add(gr.key); }));
          row.appendChild(btn('CSV', () => run(gr.slots, `${gr.date || 'date'}_${type}_${gr.start.replace(':', '')}-${gr.end.replace(':', '')}.csv`)));
          b2.appendChild(row);
        });
      });
    });
    panel.appendChild(b2);

    const bar = document.createElement('div');
    bar.style.marginTop = '10px';
    const n = chosen(slots).length;
    bar.appendChild(btn(`Download selected CSV (${n} slot${n === 1 ? '' : 's'})`, () => {
      const sel = chosen(getSlots());
      if (!sel.length) { setStatus('Nothing selected'); return; }
      const tag = [st.vet && 'VET', st.vto && 'VTO'].filter(Boolean).join('_') || 'VET_VTO';
      run(sel, `${tag}_selected${st.hl !== 'all' ? '_' + st.hl : ''}.csv`);
    }));
    panel.appendChild(bar);
  }

  function renderSettings() {
    const b2 = box('Timings filter');
    const inp = document.createElement('input');
    inp.type = 'text'; inp.value = st.time;
    inp.placeholder = 'e.g. 03:30, 06:30-13:00';
    inp.style.cssText = 'width:95%;padding:3px;box-sizing:border-box';
    inp.onchange = () => { st.time = inp.value; };
    b2.appendChild(inp);
    const hint = document.createElement('div');
    hint.style.cssText = 'color:#888;font-size:11px;margin:2px 0 4px';
    hint.textContent = 'A single time matches a slot start or end; "06:30-13:00" matches the exact slot. Blank = all timings.';
    b2.appendChild(hint);
    panel.appendChild(b2);

    const b4 = box('Download');
    const f = document.createElement('div');
    f.appendChild(chk('Fast read (use the page data, no popup)', st.fast, v => { st.fast = v; }));
    b4.appendChild(f);
    const qp = document.createElement('div');
    qp.appendChild(chk('Hide the popup when the fallback has to open it', st.quietPopup, v => { st.quietPopup = v; }));
    b4.appendChild(qp);
    const pf = document.createElement('div');
    pf.appendChild(chk('Hide filtered-out slots on the page table too', st.pageFilter, v => { st.pageFilter = v; st.pfWasOn = true; applyPageFilter(); }));
    b4.appendChild(pf);
    panel.appendChild(b4);

    const b3 = box('Highlighted / Nexus slots');
    b3.appendChild(radio('Include all slots', 'all'));
    b3.appendChild(radio('Eliminate highlighted (Nexus) slots', 'exclude'));
    b3.appendChild(radio('Show only highlighted (Nexus) slots', 'only'));
    const kwRow = document.createElement('div');
    kwRow.style.marginTop = '4px';
    kwRow.appendChild(document.createTextNode('Also treat a slot as highlighted if its work group contains: '));
    const kw = document.createElement('input');
    kw.type = 'text'; kw.value = st.kw; kw.style.cssText = 'width:90px;padding:2px';
    kw.onchange = () => { st.kw = kw.value.trim(); };
    kwRow.appendChild(kw);
    b3.appendChild(kwRow);
    panel.appendChild(b3);

    const bar = document.createElement('div');
    bar.style.marginTop = '10px';
    bar.appendChild(btn('Diagnostics', diagnose));
    panel.appendChild(bar);
  }

  // ---------- diagnostics (structure only, no names / ids) ----------
  function describe(o) {
    return keysOf(o).map(k => {
      let v; try { v = o[k]; } catch (e) { v = undefined; }
      return k + ':' + (Array.isArray(v) ? 'array(' + v.length + ')' : (v === null ? 'null' : typeof v));
    }).join(', ');
  }
  function diagnose() {
    const L = [];
    const slots = getSlots();
    L.push('## Page\n' + JSON.stringify({ url: location.origin + location.pathname + location.hash.replace(/=.*/, '=...'), angular: !!PW.angular, slots: slots.length, dates: [...new Set(slots.map(s => s.date))] }));
    const s = slots.find(x => x.accepted > 0);
    if (!s) L.push('## No slot with accepted > 0');
    else {
      try {
        const opp = oppOf(s.tr);
        L.push('## Opportunity object keys\n' + (opp ? describe(opp) : 'NOT FOUND'));
        const list = opp && opp.acceptedEmployees;
        L.push('## acceptedEmployees\n' + (list ? 'length ' + list.length + ' (slot says ' + s.accepted + ')' : 'missing'));
        if (list && list.length) {
          const e = list[0];
          L.push('## acceptedEmployees[0] keys (values hidden)\n' + (typeof e === 'object' ? describe(e) : 'type ' + typeof e));
          const r = typeof e === 'object' ? mapFields(e) : { map: null, keys: [] };
          L.push('## Field mapping\n' + JSON.stringify(r.map));
        }
      } catch (e) { L.push('## ERROR\n' + e); }
    }
    const text = L.join('\n\n');
    panel.innerHTML = '<b>Diagnostics (no names / ids)</b><br>';
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'width:420px;max-width:80vw;height:240px;font:11px monospace;margin-top:6px';
    panel.appendChild(ta);
    const bar = document.createElement('div');
    bar.appendChild(btn('Copy', () => { ta.select(); try { navigator.clipboard.writeText(text); } catch (e) { document.execCommand('copy'); } setStatus('Copied'); }));
    bar.appendChild(btn('Back', render));
    panel.appendChild(bar);
    panel.appendChild(status);
  }

  // ---------- keep the dot alive across SPA route changes ----------
  function guard() {
    const on = onRoute() && isOppPage();
    if (on && !dot.isConnected) buildUI();
    if (!on && dot.isConnected) { dot.remove(); panel.remove(); }
    if (on && (st.pageFilter || st.pfWasOn)) { applyPageFilter(); st.pfWasOn = st.pageFilter; }
    if (busy && Date.now() - busySince > 180000) {
      busy = false;
      stopQuiet();
      setStatus('Reset after stall');
    }
    saveSettings();
  }

  loadSettings();
  setInterval(guard, 2000);
  guard();
})();
