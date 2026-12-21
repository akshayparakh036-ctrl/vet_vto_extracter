// ==UserScript==
// @name         VET/VTO Watchdog + Accepted Names CSV (DSO2)
// @namespace    vet-vto-watchdog
// @version      2.6.0-watchdog
// @description  Watches DSO2 opportunity-admin for VET/VTO changes, downloads accepted associates as CSV. Includes a forced self-update watchdog (GitHub).
// @match        https://scheduling.amazon.com/*
// @noframes
// @homepageURL  https://github.com/akshayparakh036-ctrl/vet_vto_extracter
// @supportURL   https://github.com/akshayparakh036-ctrl/vet_vto_extracter/issues
// @updateURL    https://raw.githubusercontent.com/akshayparakh036-ctrl/vet_vto_extracter/refs/heads/main/vet_vto_watchdog.user.js?v=2.6.0
// @downloadURL  https://raw.githubusercontent.com/akshayparakh036-ctrl/vet_vto_extracter/refs/heads/main/vet_vto_watchdog.user.js?v=2.6.0
// @author       Akshay(akparaks)
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @grant        GM_openInTab
// @grant        GM_notification
// @grant        GM_registerMenuCommand
// @connect      raw.githubusercontent.com
// @connect      github.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // Only run on the opportunities page (has a "Sign-up Window" header)
  const isOppPage = () => document.body && /Sign-up Window/i.test(document.body.innerText || '');

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const vis = el => !!(el && (el.offsetParent !== null || el.getClientRects().length));
  const txt = el => (el.innerText || el.value || el.textContent || '').replace(/\s+/g, ' ').trim();

  async function waitFor(fn, timeout = 6000, step = 100) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  // ---------- read the opportunities table ----------
  const DATE_RE = /^\d{4}-\d{2}-\d{2}(\s+[A-Za-z]+)?$/;
  function dateHeaders() {
    return [...document.querySelectorAll('body *')].filter(e => {
      if (e.childElementCount > 2 || e.textContent.length > 40) return false;
      const t = txt(e);
      return DATE_RE.test(t) && ![...e.children].some(c => DATE_RE.test(txt(c)));
    });
  }
  function getSlots() {
    const out = [];
    const dHeads = dateHeaders();
    document.querySelectorAll('tr').forEach(tr => {
      if (!/Clone/.test(tr.innerText) || !/Modify/.test(tr.innerText)) return;
      const tds = [...tr.children].filter(c => /^(TD|TH)$/.test(c.tagName));
      const ti = tds.findIndex(td => /^(VET|VTO)$/.test(txt(td)));
      if (ti < 0) return;
      const link = [...tr.querySelectorAll('a,span,button')].find(e => /^\d+\s*\/\s*\d+$/.test(txt(e)) && e.children.length === 0);
      if (!link) return;
      const [acc, tot] = txt(link).split('/').map(s => parseInt(s, 10));
      const groups = (tds[ti - 1] ? tds[ti - 1].innerText : '').split('\n').map(s => s.trim()).filter(Boolean).join(' | ');
      const kw = ((typeof st !== 'undefined' && st.kw) || '').toLowerCase();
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
        end: txt(tds[ti + 3] || ''),
        winStart: txt(tds[ti + 4] || ''),
        winEnd: txt(tds[ti + 5] || '')
      });
    });
    return out;
  }

  // ---------- modal scraping ----------
  // the tab is <li heading="Accepted List (n)"><a ng-click="select($event)">: the click must land on the <a>
  const findAcceptedTab = () =>
    [...document.querySelectorAll('a')].find(e => vis(e) && /^Accepted List/i.test(txt(e))) ||
    [...document.querySelectorAll('li,button,span')].find(e => vis(e) && /^Accepted List/i.test(txt(e)));
  const findAcceptedTable = () =>
    [...document.querySelectorAll('table')].find(t => vis(t) && /Time of Acceptance/i.test(t.innerText));

  // ---------- highlight detection ----------
  function coloured(el) {
    const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
    if (!m) return false;
    const [r, g, b] = m.map(Number), a = m.length > 3 ? m[3] : 1;
    if (a === 0) return false;
    if (Math.min(r, g, b) > 235) return false;          // white / near white
    if (Math.max(r, g, b) - Math.min(r, g, b) < 14) return false; // grey striping
    return true;
  }
  function isHighlighted(tr) {
    if (coloured(tr) || [...tr.children].some(coloured)) return true;
    const kw = (typeof st !== 'undefined' && st.kw) || '';
    return !!kw && tr.innerText.toLowerCase().includes(kw.toLowerCase());
  }

  async function scrapeSlot(slot) {
    slot.link.click();
    const tab = await waitFor(findAcceptedTab);
    if (!tab) return { date: '', rows: [], err: 'Accepted tab not found (popup did not open)' };
    tab.click();
    let table = await waitFor(findAcceptedTable, 3000);
    if (!table && tab.closest('li')) { tab.closest('li').click(); table = await waitFor(findAcceptedTable, 3000); }
    if (!table) return { date: '', rows: [], err: 'Accepted table not found' };
    // let rows populate
    await waitFor(() => { const t = findAcceptedTable(); return t && t.querySelectorAll('tr').length > 1; }, 4000);
    await sleep(250);
    const t = findAcceptedTable();
    let date = '';
    const m = [...document.querySelectorAll('div,h1,h2,h3,h4,span')]
      .filter(vis).map(txt).find(s => /^[A-Z][a-z]{2} \d{1,2}, \d{4}/.test(s));
    if (m) date = m.match(/^[A-Z][a-z]{2} \d{1,2}, \d{4}/)[0];
    const rows = [];
    if (t) {
      t.querySelectorAll('tr').forEach(r => {
        const c = [...r.querySelectorAll('td')].map(txt);
        if (c.length >= 7) rows.push({ c: c.slice(0, 7), hl: isHighlighted(r) });
      });
    }
    // close
    const ok = [...document.querySelectorAll('button,input[type=button],input[type=submit],a')]
      .find(e => vis(e) && /^OK$/i.test(txt(e)));
    if (ok) ok.click();
    await waitFor(() => !findAcceptedTable(), 3000);
    await sleep(200);
    return { date, rows, err: rows.length ? '' : 'table had no rows' };
  }

  // ---------- CSV ----------
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  function toCSV(records) {
    const head = ['Date', 'Type', 'Work Groups', 'Opp Start', 'Opp End', 'Employee Name', 'Employee Login',
      'Employee ID', 'Home Process', 'Home Site', 'Time of Acceptance', 'Source', 'Nexus/Highlighted'];
    const lines = [head.map(esc).join(',')];
    records.forEach(r => lines.push(r.map(esc).join(',')));
    return '\ufeff' + lines.join('\r\n');
  }
  function download(name, csv) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- quiet mode: keep the accepted-list popup invisible while scraping ----------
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
    if (!st.quietPopup) return;
    quiet.on = true;
    quiet.base = new Set(document.body.children);
    quiet.trs = slots.map(s => s.tr);
    quiet.obs = new MutationObserver(() => {
      if (quiet.pend) return;
      quiet.pend = true;
      requestAnimationFrame(() => { quiet.pend = false; quietHide(); });
    });
    quiet.obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    quiet.iv = setInterval(quietHide, 60);
  }
  function stopQuiet() {
    if (!quiet.on) return;
    quiet.on = false;
    clearInterval(quiet.iv);
    if (quiet.obs) quiet.obs.disconnect();
    quiet.els.forEach(el => ['opacity', 'pointer-events', 'transition'].forEach(p => el.style.removeProperty(p)));
    quiet.els.clear();
  }

  let busy = false;
  let busySince = 0;
  async function collect(slots, records, errs) {
    const used = new Set();
    for (let i = 0; i < slots.length; i++) {
      const s0 = slots[i];
      // the page may have re-drawn its table since the panel was built: look the slot up again
      const s = getSlots().find(x => slotKey(x) === slotKey(s0) && !used.has(x.tr)) || s0;
      used.add(s.tr);
      setStatus(`${i + 1}/${slots.length} ${s.type} ${s.start}-${s.end}`);
      const { date, rows, err } = await scrapeSlot(s);
      if (err) errs.push(`${s.type} ${s.start}-${s.end}: ${err}`);
      rows.forEach(r => records.push([s.date || date, s.type, s.groups, s.start, s.end, r.c[0].replace(/,\s+/g, ','), ...r.c.slice(1), s.nx ? 'Yes' : 'No']));
    }
  }

  async function run(slots, fileName) {
    if (busy) return;
    busy = true; busySince = Date.now();
    setStatus('Working...');
    const records = [], errs = [];
    try {
      startQuiet(slots);
      await collect(slots, records, errs);
      if (!records.length && quiet.on) {
        // hidden-popup mode read nothing: try once more with the popup visible
        stopQuiet();
        errs.length = 0;
        setStatus('Nothing read with the popup hidden - retrying visibly...');
        await sleep(600);
        await collect(slots, records, errs);
      }
      const seen = new Set();
      for (let i = records.length - 1; i >= 0; i--) {
        const k = records[i].join('|');
        if (seen.has(k)) records.splice(i, 1); else seen.add(k);
      }
      records.sort((a, b) => (a[0] + a[1] + a[3] + a[4]).localeCompare(b[0] + b[1] + b[3] + b[4]) || String(a[5]).localeCompare(String(b[5])));
      if (!records.length) {
        setStatus('No accepted names found' + (errs.length ? ' - ' + errs[0] : ' (slots had 0 accepted rows)'));
      } else {
        download(fileName, toCSV(records));
        setStatus(`Downloaded ${records.length} names` + (errs.length ? ` (${errs.length} slot(s) failed: ${errs[0]})` : ''));
      }
    } catch (e) {
      console.error(e);
      setStatus('Error: ' + (e && e.message ? e.message : e));
    }
    stopQuiet();
    busy = false;
  }

  // ---------- UI: dot + panel ----------
  const dot = document.createElement('div');
  const panel = document.createElement('div');
  const status = document.createElement('div');
  function setStatus(s) { status.textContent = s; }

  function buildUI() {
    Object.assign(dot.style, {
      position: 'fixed', right: '14px', bottom: '14px', width: '22px', height: '22px',
      borderRadius: '50%', background: '#6f42c1', border: '2px solid #fff',
      boxShadow: '0 0 6px rgba(0,0,0,.5)', cursor: 'pointer', zIndex: 2147483647
    });
    dot.title = 'VET / VTO timings';
    Object.assign(panel.style, {
      position: 'fixed', right: '14px', bottom: '46px', minWidth: '260px', maxHeight: '70vh', overflow: 'auto',
      background: '#fff', color: '#111', font: '13px Arial,sans-serif', border: '1px solid #999',
      borderRadius: '8px', padding: '10px', boxShadow: '0 4px 14px rgba(0,0,0,.35)',
      zIndex: 2147483647, display: 'none'
    });
    status.style.cssText = 'margin-top:8px;color:#555;font-size:12px';
    dot.onclick = () => { wd.alert = false; updateDot(); panel.style.display = panel.style.display === 'none' ? 'block' : 'none'; if (panel.style.display === 'block') render(); };
    document.body.appendChild(panel);
    document.body.appendChild(dot);
  }

  function btn(label, fn) {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'margin:2px 4px 2px 0;padding:3px 8px;cursor:pointer;border:1px solid #6f42c1;background:#f3ecff;border-radius:4px;font-size:12px';
    b.onclick = fn;
    return b;
  }

  const st = { vet: true, vto: true, time: '', off: new Set(), hl: 'all', kw: 'Nexus', pageFilter: false, pfWasOn: false, ov: {}, quietPopup: true };
  const slotKey = s => [s.date, s.type, s.start, s.end, s.groups].join('~');
  const gKey = s => [s.date, s.type, s.start, s.end].join('~');
  const todayStr = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const pad = x => x.replace(/^(\d):/, '0$1:');

  function timeMatch(s) {
    const t = st.time.trim().replace(/\s*[-–]\s*/g, '-');
    if (!t) return true;
    return t.split(/[,;\s]+/).filter(Boolean).some(tok => {
      if (tok.includes('-')) {
        const [a, b] = tok.split('-');
        return pad(a) === s.start && pad(b) === s.end;
      }
      return pad(tok) === s.start || pad(tok) === s.end;
    });
  }
  const hlOk = s => st.hl === 'all' || (st.hl === 'only' ? !!s.nx : !s.nx);
  const typeOk = s => ((s.type === 'VET' && st.vet) || (s.type === 'VTO' && st.vto)) && hlOk(s);
  const isChosen = s => typeOk(s) && timeMatch(s) && !st.off.has(gKey(s));
  const chosen = slots => slots.filter(s => isChosen(s) && s.accepted > 0);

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
    i.onchange = () => { st.hl = value; };
    l.appendChild(i);
    l.appendChild(document.createTextNode(' ' + label));
    return l;
  }
  const box = (title) => {
    const d = document.createElement('div');
    d.style.cssText = 'margin-top:8px;padding-top:6px;border-top:1px solid #ddd';
    d.innerHTML = '<div style="font-weight:bold;color:#6f42c1;margin-bottom:3px">' + title + '</div>';
    return d;
  };

  function applyPageFilter() {
    getSlots().forEach(sl => { sl.tr.style.display = (st.pageFilter && !typeOk(sl)) ? 'none' : ''; });
  }

  let view = 'main';
  let ddOpen = false;

  // combine slots that share date + type + start + end (e.g. two VETs at 03:30) into one entry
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
    gear.style.cssText = 'cursor:pointer;font-size:20px;line-height:1;padding:0 4px;color:' +
      (view === 'main' && updInfo.state === 'available' ? '#ff9900' : '#444');
    gear.onclick = () => { view = view === 'main' ? 'settings' : 'main'; render(); };
    head.appendChild(title);
    head.appendChild(gear);
    panel.appendChild(head);
    if (view === 'settings') renderSettings(); else renderMain(slots);
    panel.appendChild(status);
  }

  function renderMain(slots) {
    // 1. type
    const b1 = box('1. Type & timing');
    b1.appendChild(chk('VET', st.vet, v => { st.vet = v; applyPageFilter(); render(); }));
    b1.appendChild(chk('VTO', st.vto, v => { st.vto = v; applyPageFilter(); render(); }));
    // timing dropdown (multi-select): feeds the same filter as the typed box in Settings
    const normTok = t => (t.includes('-') ? t.split('-').map(pad).join('-') : pad(t));
    const toks = st.time.trim().replace(/\s*[-\u2013]\s*/g, '-').split(/[,;\s]+/).filter(Boolean).map(normTok);
    const rangeCount = new Map();
    groupSlots(slots.filter(typeOk)).forEach(g => {
      const r = g.start + '-' + g.end;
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

    // 2. slots grouped by date (collapsible; only today open by default), same-time slots combined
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
      const nT = groups.filter(g => g.type === 'VTO').length, nV = groups.filter(g => g.type === 'VET').length;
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
      cb.checked = groups.length > 0 && groups.every(g => !st.off.has(g.key));
      cb.onclick = e => e.stopPropagation();
      cb.onchange = () => { groups.forEach(g => (cb.checked ? st.off.delete(g.key) : st.off.add(g.key))); render(); };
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
        const list = groups.filter(g => g.type === type)
          .sort((a, b) => (a.start + a.end).localeCompare(b.start + b.end));
        if (!list.length) return;
        const th = document.createElement('div');
        th.style.cssText = 'font-weight:bold;margin:4px 0 0 6px';
        th.textContent = `${type} (${list.length})`;
        b2.appendChild(th);
        list.forEach(g => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:1px 0 1px 6px';
          const ok = timeMatch(g);
          if (!ok) row.style.opacity = '.4';
          const many = g.slots.length > 1 ? `  \u00D7${g.slots.length}` : '';
          row.appendChild(chk(`${g.start} - ${g.end} (${g.accepted}/${g.total})${many}`, ok && !st.off.has(g.key),
            v => { if (v) st.off.delete(g.key); else st.off.add(g.key); }));
          row.appendChild(btn('CSV', () => run(g.slots, `${g.date || 'date'}_${type}_${g.start.replace(':', '')}-${g.end.replace(':', '')}.csv`)));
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
    // timings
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
    const qp = document.createElement('div');
    qp.appendChild(chk('Hide the popup while downloading', st.quietPopup, v => { st.quietPopup = v; }));
    b2.appendChild(qp);
    const pf = document.createElement('div');
    pf.appendChild(chk('Hide the other type on the page table too', st.pageFilter, v => { st.pageFilter = v; st.pfWasOn = true; applyPageFilter(); }));
    b2.appendChild(pf);
    panel.appendChild(b2);

    // highlight
    const b3 = box('Highlighted / Nexus');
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
    const note = document.createElement('div');
    note.style.cssText = 'color:#888;font-size:11px';
    note.textContent = 'Highlighted slot = row coloured by the page (data-nexus-hl / background), or work group contains the word above.';
    b3.appendChild(note);
    panel.appendChild(b3);

    panel.appendChild(wdBox());
    panel.appendChild(updBox());

    const bar = document.createElement('div');
    bar.style.marginTop = '10px';
    bar.appendChild(btn('Diagnostics', diagnose));
    panel.appendChild(bar);
  }

  // ---------- DIAGNOSTICS ----------
  const clip = (s, n = 3000) => (s.length > n ? s.slice(0, n) + ' ...[cut]' : s);
  const flat = s => String(s).replace(/\s+/g, ' ');

  // clone an element and strip personal data (body rows masked, max 2 kept)
  function maskedHTML(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll('script,style,svg,img').forEach(e => e.remove());
    c.querySelectorAll('table').forEach(t => {
      [...t.querySelectorAll('tr')].forEach((tr, i) => {
        if (i > 2) { tr.remove(); return; }
        if (i > 0) tr.querySelectorAll('td,th').forEach(td => { td.textContent = '[masked]'; });
      });
    });
    return flat(c.outerHTML);
  }

  function findModalRoot(from) {
    let e = from, best = null;
    for (let i = 0; i < 12 && e && e !== document.body; i++, e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (/modal|dialog|popup|overlay/i.test(e.className + ' ' + (e.getAttribute('role') || ''))) best = e;
      if (!best && (cs.position === 'fixed' || cs.position === 'absolute') && e.offsetWidth > 300) best = e;
    }
    return best || (from && from.parentElement && from.parentElement.parentElement) || from;
  }

  // ---------- network spy (diagnostics only): records requests made while the popup opens ----------
  function shapeOf(v, d = 0) {
    if (Array.isArray(v)) return '[' + (v.length ? shapeOf(v[0], d + 1) : '') + ']x' + v.length;
    if (v && typeof v === 'object') {
      if (d > 3) return '{...}';
      return '{' + Object.keys(v).slice(0, 25).map(k => k + ':' + shapeOf(v[k], d + 1)).join(',') + '}';
    }
    return typeof v;
  }
  function hookNet() {
    const pw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const list = [];
    const mask = u => String(u).replace(/\d{6,}/g, '#');
    const rec = (m, u, status, text, body) => {
      let sh;
      try { sh = shapeOf(JSON.parse(text)); } catch (e) { sh = 'non-json ' + String(text || '').length + ' chars'; }
      list.push(`${m} ${mask(u)} -> ${status}${body ? ' body=' + mask(String(body).slice(0, 250)) : ''} resp=${sh.slice(0, 700)}`);
    };
    let oF, oO, oS;
    try {
      oF = pw.fetch; oO = pw.XMLHttpRequest.prototype.open; oS = pw.XMLHttpRequest.prototype.send;
      pw.fetch = function (...a) {
        const u = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url);
        const m = (a[1] && a[1].method) || 'GET';
        const b = a[1] && typeof a[1].body === 'string' ? a[1].body : '';
        const p = oF.apply(this, a);
        try { p.then(r => r.clone().text().then(t => rec(m, u, r.status, t, b))).catch(() => {}); } catch (e) { /* ignore */ }
        return p;
      };
      pw.XMLHttpRequest.prototype.open = function (m, u) { this.__vvc = [m, u]; return oO.apply(this, arguments); };
      pw.XMLHttpRequest.prototype.send = function (body) {
        this.addEventListener('loadend', () => {
          try { rec(this.__vvc[0], this.__vvc[1], this.status, (this.responseType === '' || this.responseType === 'text') ? this.responseText : '', typeof body === 'string' ? body : ''); } catch (e) { /* ignore */ }
        });
        return oS.apply(this, arguments);
      };
    } catch (e) { list.push('hook failed: ' + e); }
    const stop = () => { try { if (oF) pw.fetch = oF; if (oO) pw.XMLHttpRequest.prototype.open = oO; if (oS) pw.XMLHttpRequest.prototype.send = oS; } catch (e) { /* ignore */ } };
    setTimeout(stop, 15000);
    return { list, stop };
  }

  async function diagnose() {
    if (busy) return;
    busy = true; busySince = Date.now();
    setStatus('Running diagnostics...');
    const L = [];
    const log = (k, v) => L.push('## ' + k + '\n' + v + '\n');
    try {
      log('Page', JSON.stringify({
        url: location.origin + location.pathname,
        inIframe: window.top !== window,
        title: document.title,
        iframes: [...document.querySelectorAll('iframe')].map(f => (f.src || '').split('?')[0]),
        signUpWindowTextFound: isOppPage()
      }, null, 1));

      const dates = [...document.querySelectorAll('*')]
        .filter(e => e.childElementCount === 0 && /^\d{4}-\d{2}-\d{2}\s+\w+/.test(txt(e))).slice(0, 3)
        .map(e => `<${e.tagName.toLowerCase()} class="${e.className}"> parent=<${e.parentElement.tagName.toLowerCase()} class="${e.parentElement.className}"> text="${txt(e)}"`);
      log('Date header elements', dates.join('\n') || 'NONE FOUND');

      const trs = [...document.querySelectorAll('tr')].filter(tr => /Clone/.test(tr.innerText) && /Modify/.test(tr.innerText));
      log('Rows containing Clone+Modify', String(trs.length));
      trs.slice(0, 2).forEach((tr, i) => {
        log('Row ' + (i + 1) + ' cell texts', JSON.stringify([...tr.children].map(td => td.tagName + ':' + flat(td.innerText).slice(0, 80)), null, 1));
        log('Row ' + (i + 1) + ' HTML', clip(maskedHTML(tr), 3500));
      });

      const slots = getSlots();
      log('Parsed slots (' + slots.length + ')', slots.map(s =>
        `${s.type} | ${s.start}-${s.end} | ${s.accepted}/${s.total} | window ${s.winStart} -> ${s.winEnd} | ${s.groups}`).join('\n') || 'NONE PARSED');

      const slot = slots.find(s => s.accepted > 0) || slots[0];
      if (!slot) {
        log('Modal test', 'Skipped - no slots parsed');
      } else {
        log('Headcount link used', `<${slot.link.tagName.toLowerCase()}> ${clip(flat(slot.link.outerHTML), 500)}`);
        const net = hookNet();
        slot.link.click();
        const tab = await waitFor(findAcceptedTab, 6000);
        log('Accepted tab found', tab ? 'YES' : 'NO');
        if (tab) {
          log('Tab HTML', clip(flat(tab.outerHTML), 600));
          log('Tab parent HTML', clip(flat(tab.parentElement.outerHTML), 1500));
          tab.click();
          await waitFor(findAcceptedTable, 5000);
          await sleep(400);
          const t = findAcceptedTable();
          log('Accepted table found', t ? 'YES, rows incl. header: ' + t.querySelectorAll('tr').length : 'NO');
          const root = findModalRoot(t || tab);
          log('Modal root', root ? `<${root.tagName.toLowerCase()} class="${root.className}" id="${root.id}">` : 'NOT FOUND');
          if (root) log('Modal HTML (personal data masked)', clip(maskedHTML(root), 9000));
          log('Modal date text candidates', JSON.stringify([...document.querySelectorAll('div,h1,h2,h3,h4,span')].filter(vis).map(txt)
            .filter(s => /^[A-Z][a-z]{2} \d{1,2}, \d{4}/.test(s)).slice(0, 2)));
          const oks = [...document.querySelectorAll('button,input,a')].filter(e => vis(e) && /^OK$/i.test(txt(e)))
            .map(e => clip(flat(e.outerHTML), 300));
          log('OK button(s)', oks.join('\n') || 'NOT FOUND');
          const ok = [...document.querySelectorAll('button,input[type=button],input[type=submit],a')]
            .find(e => vis(e) && /^OK$/i.test(txt(e)));
          if (ok) ok.click();
          await waitFor(() => !findAcceptedTable(), 3000);
          log('Modal closed', findAcceptedTable() ? 'NO - still open' : 'YES');
          net.stop();
          log('Network calls while the popup opened', net.list.join('\n') || 'none captured');
        }
      }
    } catch (e) {
      log('ERROR', String((e && e.stack) || e));
    }
    busy = false;
    const out = L.join('\n');
    console.log(out);
    showDiag(out);
  }

  function showDiag(text) {
    panel.style.display = 'block';
    panel.innerHTML = '<b>Diagnostics (names/IDs masked)</b><br>';
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'width:420px;max-width:80vw;height:240px;font:11px monospace;margin-top:6px';
    panel.appendChild(ta);
    const bar = document.createElement('div');
    bar.appendChild(btn('Copy', () => { ta.select(); try { navigator.clipboard.writeText(text); } catch (e) { document.execCommand('copy'); } setStatus('Copied'); }));
    bar.appendChild(btn('Download .txt', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = 'vet_vto_diagnostics.txt';
      document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 500);
    }));
    bar.appendChild(btn('Back', render));
    panel.appendChild(bar);
    panel.appendChild(status);
  }

  // ---------- WATCHDOG ----------
  const wd = { on: false, running: false, interval: 30, clickSearch: false, autoDl: false, sound: true,
               timer: null, snap: null, empty: 0, log: [], alert: false, last: '', autoUpdate: true, promptedVer: '' };
  let baseTitle = '';
  let actx = null;
  const LS = 'vvc_watchdog_v1';

  function loadSettings() {
    try {
      const j = JSON.parse(localStorage.getItem(LS) || '{}');
      ['interval', 'clickSearch', 'autoDl', 'sound', 'on', 'autoUpdate', 'promptedVer'].forEach(k => { if (k in (j.wd || {})) wd[k] = j.wd[k]; });
      if (j.st) {
        ['vet', 'vto', 'time', 'hl', 'kw', 'pageFilter', 'quietPopup'].forEach(k => { if (k in j.st) st[k] = j.st[k]; });
        if (j.st.ov && typeof j.st.ov === 'object') st.ov = j.st.ov;
        st.off = new Set(j.st.off || []);
      }
    } catch (e) { /* ignore */ }
  }
  function saveSettings() {
    try {
      localStorage.setItem(LS, JSON.stringify({
        wd: { interval: wd.interval, clickSearch: wd.clickSearch, autoDl: wd.autoDl, sound: wd.sound, on: wd.on, autoUpdate: wd.autoUpdate, promptedVer: wd.promptedVer },
        st: { vet: st.vet, vto: st.vto, time: st.time, hl: st.hl, kw: st.kw, pageFilter: st.pageFilter, quietPopup: st.quietPopup, ov: st.ov, off: [...st.off] }
      }));
    } catch (e) { /* ignore */ }
  }

  const onRoute = () => /opportunity-admin/i.test(location.hash) && /siteId=DSO2/i.test(location.hash);
  const nowStr = () => new Date().toLocaleTimeString('en-GB');

  function addStyle() {
    if (document.getElementById('vvc-style')) return;
    const s = document.createElement('style');
    s.id = 'vvc-style';
    s.textContent = '@keyframes vvcBlink{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.25;transform:scale(1.5)}}';
    document.head.appendChild(s);
  }

  function updateDot() {
    if (!dot.isConnected) return;
    if (!/^🔴/.test(document.title)) baseTitle = document.title;
    dot.style.background = wd.alert ? '#d93025' : (wd.on ? '#2e9d4a' : '#6f42c1');
    dot.style.animation = wd.alert ? 'vvcBlink .7s infinite' : 'none';
    dot.style.borderColor = updInfo.state === 'available' ? '#ff9900' : '#fff';
    dot.title = (wd.on ? `Watching every ${wd.interval}s - last check ${wd.last || '-'}` : 'VET / VTO timings') + (updInfo.state === 'available' ? ' | UPDATE ' + updInfo.latest + ' available' : '');
    document.title = wd.alert ? '🔴 CHANGE - ' + baseTitle : baseTitle;
  }

  function addLog(e) {
    wd.log.unshift(nowStr() + '  ' + e);
    wd.log.length = Math.min(wd.log.length, 30);
    if (panel.style.display === 'block' && !busy) render();
  }

  function beep() {
    if (!wd.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      actx.resume();
      [0, 0.25].forEach(d => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = 880; g.gain.value = 0.15;
        o.connect(g); g.connect(actx.destination);
        o.start(actx.currentTime + d); o.stop(actx.currentTime + d + 0.18);
      });
    } catch (e) { /* ignore */ }
  }

  function raise(events) {
    wd.alert = true;
    beep();
    try {
      const body = events.slice(0, 4).join('\n');
      if (typeof GM_notification !== 'undefined') GM_notification({ title: 'VET/VTO change', text: body, timeout: 0 });
      else if ('Notification' in window && Notification.permission === 'granted') new Notification('VET/VTO change', { body });
    } catch (e) { /* ignore */ }
    updateDot();
  }

  function snapshot(slots) {
    const m = {};
    slots.forEach(s => {
      const k = gKey(s);
      if (!m[k]) m[k] = { acc: 0, tot: 0, label: `${s.date} ${s.type} ${s.start}-${s.end}` };
      m[k].acc += s.accepted; m[k].tot += s.total;
    });
    return m;
  }
  function diffSnap(a, b) {
    const ev = [], keys = new Set();
    Object.keys(b).forEach(k => {
      if (!(k in a)) { ev.push(`NEW ${b[k].label} ${b[k].acc}/${b[k].tot}`); keys.add(k); }
      else if (a[k].acc !== b[k].acc || a[k].tot !== b[k].tot) {
        ev.push(`${b[k].label}: ${a[k].acc}/${a[k].tot} -> ${b[k].acc}/${b[k].tot}` + (b[k].tot > 0 && b[k].acc >= b[k].tot ? ' (FULL)' : ''));
        keys.add(k);
      }
    });
    Object.keys(a).forEach(k => { if (!(k in b)) ev.push(`GONE ${a[k].label}`); });
    return { ev, keys };
  }

  async function tick() {
    if (!wd.on || !onRoute() || busy) return;
    if (wd.clickSearch) {
      const sb = [...document.querySelectorAll('button,input[type=button],input[type=submit],a')]
        .find(e => vis(e) && /^Search$/i.test(txt(e)));
      if (sb) { sb.click(); await sleep(3000); }
    }
    const slots = getSlots().filter(isChosen);
    const snap = snapshot(slots);
    wd.last = nowStr();
    // table briefly empty while the page reloads -> don't report everything as GONE
    if (!slots.length && wd.snap && Object.keys(wd.snap).length) {
      if (++wd.empty < 3) { updateDot(); return; }
    } else wd.empty = 0;
    if (!wd.snap) {
      addLog(`Baseline taken: ${slots.length} slot(s) watched`);
    } else {
      const { ev, keys } = diffSnap(wd.snap, snap);
      if (ev.length) {
        ev.forEach(addLog);
        raise(ev);
        if (wd.autoDl) {
          const sel = slots.filter(s => keys.has(gKey(s)) && s.accepted > 0);
          if (sel.length) await run(sel, 'watch_' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.csv');
        }
      }
    }
    wd.snap = snap;
    updateDot();
  }

  function loop() {
    clearTimeout(wd.timer);
    if (!wd.on) return;
    wd.timer = setTimeout(async () => {
      try { await tick(); } catch (e) { console.error('watchdog tick', e); }
      loop();
    }, Math.max(10, wd.interval) * 1000);
  }
  function startWatch(silent) {
    wd.on = true; wd.running = true; wd.snap = null; wd.empty = 0;
    if (!silent) {
      try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch (e) { /* ignore */ }
      beep();
    }
    updateDot();
    tick().then(loop).catch(e => { console.error(e); loop(); });
  }
  function stopWatch() {
    wd.on = false; wd.running = false; wd.alert = false;
    clearTimeout(wd.timer);
    updateDot();
  }

  function wdBox() {
    const b = box('4. Watchdog');
    const r1 = document.createElement('div');
    r1.appendChild(btn(wd.on ? 'Stop watching' : 'Start watching', () => { wd.on ? stopWatch() : startWatch(false); render(); }));
    r1.appendChild(document.createTextNode(' every '));
    const n = document.createElement('input');
    n.type = 'number'; n.min = 10; n.value = wd.interval; n.style.cssText = 'width:50px;padding:2px';
    n.onchange = () => { wd.interval = Math.max(10, parseInt(n.value, 10) || 30); };
    r1.appendChild(n);
    r1.appendChild(document.createTextNode(' s'));
    b.appendChild(r1);
    const r2 = document.createElement('div');
    r2.style.marginTop = '4px';
    r2.appendChild(chk('Re-click Search each check', wd.clickSearch, v => { wd.clickSearch = v; }));
    r2.appendChild(chk('Sound', wd.sound, v => { wd.sound = v; }));
    r2.appendChild(chk('Auto-download CSV on change', wd.autoDl, v => { wd.autoDl = v; }));
    b.appendChild(r2);
    const info = document.createElement('div');
    info.style.cssText = 'color:#555;font-size:11px;margin-top:3px';
    info.textContent = wd.on ? `Watching the slots ticked above. Last check: ${wd.last || '-'}` : 'Off. Uses the type / timing filters above.';
    b.appendChild(info);
    const lg = document.createElement('div');
    lg.style.cssText = 'max-height:100px;overflow:auto;font:11px monospace;background:#f6f6f6;padding:4px;margin-top:4px';
    lg.textContent = wd.log.length ? wd.log.join('\n') : 'No changes yet';
    lg.style.whiteSpace = 'pre';
    b.appendChild(lg);
    return b;
  }

  // self-healing guard: SPA route changes, UI removed by the page, stuck runs
  function guard() {
    const on = onRoute() && isOppPage();
    if (on && !dot.isConnected) { addStyle(); buildUI(); updateDot(); }
    if (!on && dot.isConnected) { dot.remove(); panel.remove(); }
    if (on && wd.on && !wd.running) startWatch(true);
    if (busy && Date.now() - busySince > 180000) {
      busy = false;
      const ok = [...document.querySelectorAll('button,input[type=button],a')].find(e => vis(e) && /^OK$/i.test(txt(e)));
      if (ok) ok.click();
      setStatus('Reset after stall');
    }
    if (on && (st.pageFilter || st.pfWasOn)) { applyPageFilter(); st.pfWasOn = st.pageFilter; }
    saveSettings();
  }

  // ---------- SELF-UPDATE WATCHDOG (checks GitHub, forces the install page when a newer @version exists) ----------
  const UPDATE_URL = 'https://raw.githubusercontent.com/akshayparakh036-ctrl/vet_vto_extracter/refs/heads/main/vet_vto_watchdog.user.js';
  const verNums = v => (String(v).match(/\d+/g) || []).map(Number);
  function isNewer(a, b) {
    const x = verNums(a), y = verNums(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d > 0;
    }
    return false;
  }
  const curVer = () => (typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : '0');
  const updInfo = { state: 'idle', latest: '', checked: '' };

  function refreshUpd() { updateDot(); if (panel.style.display === 'block' && !busy) render(); }
  function openInstall(ver) {
    const url = UPDATE_URL + '?v=' + encodeURIComponent(ver || updInfo.latest || Date.now());
    if (typeof GM_openInTab !== 'undefined') GM_openInTab(url, { active: true, insert: true });
    else window.open(url, '_blank');
  }
  function toast(title, text, onclick) {
    try {
      if (typeof GM_notification !== 'undefined') GM_notification({ title, text, timeout: 0, onclick });
    } catch (e) { /* ignore */ }
  }

  function checkUpdate(manual) {
    if (typeof GM_xmlhttpRequest === 'undefined') { if (manual) setStatus('Update check needs Tampermonkey (GM_xmlhttpRequest)'); return; }
    updInfo.state = 'checking';
    if (manual) refreshUpd();
    GM_xmlhttpRequest({
      method: 'GET',
      url: UPDATE_URL + '?t=' + Date.now(),
      headers: { 'Cache-Control': 'no-cache' },
      timeout: 15000,
      onload: r => {
        updInfo.checked = nowStr();
        const m = /@version\s+(\S+)/.exec(r.responseText || '');
        if (r.status !== 200 || !m) {
          updInfo.state = 'error';
          if (manual) setStatus('Update check failed (HTTP ' + r.status + ')');
        } else {
          updInfo.latest = m[1];
          if (isNewer(m[1], curVer())) {
            updInfo.state = 'available';
            if (manual || wd.promptedVer !== m[1]) addLog('UPDATE available: ' + curVer() + ' -> ' + m[1]);
            toast('VET/VTO script update', 'Version ' + m[1] + ' is available. Click to install.', () => openInstall(m[1]));
            if (wd.autoUpdate && wd.promptedVer !== m[1]) { wd.promptedVer = m[1]; saveSettings(); openInstall(m[1]); }
          } else {
            updInfo.state = 'current';
            if (manual) { setStatus('Up to date (' + curVer() + ')'); toast('VET/VTO script', 'Up to date: ' + curVer()); }
          }
        }
        refreshUpd();
      },
      onerror: () => { updInfo.state = 'error'; updInfo.checked = nowStr(); if (manual) setStatus('Update check failed (network)'); refreshUpd(); },
      ontimeout: () => { updInfo.state = 'error'; if (manual) setStatus('Update check timed out'); refreshUpd(); }
    });
  }

  function updBox() {
    const b = box('5. Self-update');
    const info = document.createElement('div');
    info.style.cssText = 'font-size:12px;margin-bottom:4px';
    const st2 = { idle: 'not checked yet', checking: 'checking...', current: 'up to date', available: 'NEW VERSION ' + updInfo.latest + ' available', error: 'check failed' }[updInfo.state];
    info.textContent = `Installed ${curVer()} - ${st2}` + (updInfo.checked ? ` (last check ${updInfo.checked})` : '');
    if (updInfo.state === 'available') info.style.cssText += ';color:#b45f06;font-weight:bold';
    b.appendChild(info);
    const r = document.createElement('div');
    r.appendChild(btn('Check now', () => checkUpdate(true)));
    if (updInfo.state === 'available') r.appendChild(btn('Install update', () => openInstall(updInfo.latest)));
    b.appendChild(r);
    const c = document.createElement('div');
    c.style.marginTop = '4px';
    c.appendChild(chk('Auto-open install page when a new version is found', wd.autoUpdate, v => { wd.autoUpdate = v; }));
    b.appendChild(c);
    return b;
  }

  loadSettings();
  setInterval(guard, 2000);
  guard();
  if (typeof GM_registerMenuCommand !== 'undefined') {
    GM_registerMenuCommand('Check for update now', () => checkUpdate(true));
    GM_registerMenuCommand('Open install page', () => openInstall(updInfo.latest));
  }
  setTimeout(() => checkUpdate(false), 8000);
  setInterval(() => checkUpdate(false), 30 * 60 * 1000);
})();
