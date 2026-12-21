// ==UserScript==
// @name         VET/VTO Accepted Names CSV (DSO2)
// @namespace    vet-vto-watchdog
// @version      3.2.0
// @description  DSO2 opportunity-admin: VET/VTO accepted names to CSV. Reads the page data directly (no popup), popup scraping only as fallback.
// @match        https://scheduling.amazon.com/*
// @noframes
// @author       Akshay(akparaks)
// @homepageURL  https://github.com/akshayparakh036-ctrl/vet_vto_extracter
// @supportURL   https://github.com/akshayparakh036-ctrl/vet_vto_extracter/issues
// @updateURL    https://raw.githubusercontent.com/akshayparakh036-ctrl/vet_vto_extracter/refs/heads/main/vet_vto_watchdog.user.js?v=3.2.0
// @downloadURL  https://raw.githubusercontent.com/akshayparakh036-ctrl/vet_vto_extracter/refs/heads/main/vet_vto_watchdog.user.js?v=3.2.0
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  const PW = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const $ = (s, r = document) => [...r.querySelectorAll(s)];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const txt = e => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const shown = e => e.offsetParent !== null || e.getClientRects().length > 0;
  const wait = async (f, ms = 4000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(40)) { const v = f(); if (v) return v; } return null; };
  const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

  // ---------- state (saved) ----------
  const S = Object.assign({ vet: true, vto: true, time: '', hl: 'all', kw: 'Nexus', pageFilter: false, quietPopup: true, fast: true, ov: {}, off: [] },
    JSON.parse(localStorage.vvc_v3 || '{}'));
  let busy = false, busyAt = 0, openDD = false, pfOn = false, view = 'main', diagText = '', why = '';

  // ---------- read the table ----------
  const DATE = /^\d{4}-\d{2}-\d{2}( \w+)?$/;
  function slots() {
    const hs = $('h1,h2,h3,h4,h5,h6,.date_container *').filter(e => DATE.test(txt(e))), kw = S.kw.toLowerCase();
    return $('tr').flatMap(tr => {
      const td = [...tr.children], i = td.findIndex(c => /^(VET|VTO)$/.test(txt(c)));
      const a = i < 0 || !/Clone/.test(tr.innerText) ? null : $('a,span,button', tr).find(e => /^\d+\s*\/\s*\d+$/.test(txt(e)) && !e.children.length);
      if (!a) return [];
      const [acc, tot] = txt(a).split('/').map(Number);
      const groups = td[i - 1].innerText.split('\n').map(s => s.trim()).filter(Boolean).join(' | ');
      const dh = hs.filter(x => x.compareDocumentPosition(tr) & 4).pop();
      return [{ tr, link: a, type: txt(td[i]), groups, acc, tot, start: txt(td[i + 2]), end: txt(td[i + 3]),
        date: dh ? txt(dh).slice(0, 10) : '', label: dh ? txt(dh) : '',
        nx: tr.hasAttribute('data-nexus-hl') || !!tr.style.backgroundColor || (!!kw && groups.toLowerCase().includes(kw)) }];
    });
  }

  // ---------- filters ----------
  const pad = x => x.replace(/^(\d):/, '0$1:');
  const toks = () => S.time.trim().replace(/\s*[-\u2013]\s*/g, '-').split(/[,;\s]+/).filter(Boolean).map(t => (t.includes('-') ? t.split('-').map(pad).join('-') : pad(t)));
  const okTime = s => { const t = toks(); return !t.length || t.some(x => (x.includes('-') ? x === s.start + '-' + s.end : x === s.start || x === s.end)); };
  const okType = s => (s.type === 'VET' ? S.vet : S.vto) && (S.hl === 'all' || (S.hl === 'only') === s.nx);
  const gk = s => [s.date, s.type, s.start, s.end].join('~');
  const chosen = l => l.filter(s => okType(s) && okTime(s) && !S.off.includes(gk(s)) && s.acc > 0);
  const group = l => [...l.reduce((m, s) => {
    const k = gk(s), g = m.get(k) || { k, date: s.date, type: s.type, start: s.start, end: s.end, list: [], acc: 0, tot: 0 };
    g.list.push(s); g.acc += s.acc; g.tot += s.tot;
    return m.set(k, g);
  }, new Map()).values()];
  const pageFilter = () => slots().forEach(s => { s.tr.style.display = S.pageFilter && !okType(s) ? 'none' : ''; });

  // ---------- fast read: accepted employees from the page's Angular data (no popup) ----------
  const FIELDS = [['name', /^(employee)?(full|display)?name$/i], ['login', /login|alias|username/i], ['id', /^(employee)?id$|employeeid|badge/i],
    ['proc', /process/i], ['site', /site|station|building|warehouse/i], ['time', /accept.*(time|date|at)$|(time|date).*accept|signup|timestamp/i], ['src', /source|origin|method/i]];
  const val = (v, isTime) => {
    if (v == null || typeof v === 'object') return '';
    v = String(v);
    if (!isTime || !/^\d{10,13}$|^\d{4}-\d\d-\d\dT/.test(v)) return v;
    const d = new Date(/^\d+$/.test(v) ? (v.length < 13 ? v * 1000 : +v) : v), p = n => String(n).padStart(2, '0');
    return isNaN(d) ? v : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} @ ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  function mapF(e) {
    const keys = Object.keys(e), used = [], m = {};
    FIELDS.forEach(([f, re]) => { const k = keys.find(k => !used.includes(k) && re.test(k) && (typeof e[k] !== 'object' || e[k] === null)); if (k) { m[f] = k; used.push(k); } });
    if (!m.name) { const f = keys.find(k => /^first.?name$/i.test(k)), l = keys.find(k => /^last.?name$/i.test(k)); if (f && l) { m.first = f; m.last = l; } }
    return { m: (m.name || m.first) && (m.login || m.id) ? m : null, keys };
  }
  function fast(s, ctx) {
    if (!S.fast) { why = 'fast read off'; return; }
    try {
      const L = PW.angular.element(s.tr).scope().singleOpportunity.acceptedEmployees;
      if (!L || typeof L.length !== 'number') { why = 'no acceptedEmployees on opportunity'; return; }
      if (L.length !== s.acc) { why = `count mismatch (${L.length} vs ${s.acc})`; return; }
      if (!L.length) return [];
      if (!L[0] || typeof L[0] !== 'object') { why = 'accepted entries are plain ids'; return; }
      if (!ctx.m) { const r = mapF(L[0]); if (!r.m) { why = 'unknown employee fields: ' + r.keys.join(','); return; } ctx.m = r.m; }
      const m = ctx.m;
      return L.map(e => [m.name ? val(e[m.name]) : `${val(e[m.last])}, ${val(e[m.first])}`, ...FIELDS.slice(1).map(([f]) => (m[f] ? val(e[m[f]], f === 'time') : ''))]);
    } catch (e) { why = 'page data not readable: ' + e.message; }
  }

  // ---------- popup fallback (popup kept invisible by a style) ----------
  const Q = h('style', { textContent: '.modal,.modal-backdrop{opacity:0!important;transition:none!important}' });
  const tbl = () => $('table').find(t => shown(t) && /Time of Acceptance/.test(t.innerText));
  const body = () => { const t = tbl(); return t ? $('tr', t).filter(r => r.cells.length >= 7) : []; };
  async function popup(s) {
    s.link.click();
    const tab = await wait(() => $('a').find(e => shown(e) && /^Accepted List/.test(txt(e))) || $('li').find(e => shown(e) && /^Accepted List/.test(txt(e))));
    if (!tab) return [[], 'Accepted tab not found (popup did not open)'];
    tab.click();
    let t = await wait(tbl, 2500);
    if (!t && tab.closest('li')) { tab.closest('li').click(); t = await wait(tbl, 2500); }
    if (!t) return [[], 'Accepted table not found'];
    await wait(() => body().length >= s.acc, 3000);
    const rows = body().map(r => [...r.cells].slice(0, 7).map(txt));
    const ok = $('button,input[type=button],input[type=submit],a').find(e => shown(e) && /^OK$/i.test(txt(e) || e.value));
    if (ok) ok.click();
    await wait(() => !tbl(), 2500);
    return [rows, rows.length ? '' : 'table had no rows'];
  }

  // ---------- run + csv ----------
  const HEAD = ['Date', 'Type', 'Work Groups', 'Opp Start', 'Opp End', 'Employee Name', 'Employee Login', 'Employee ID',
    'Home Process', 'Home Site', 'Time of Acceptance', 'Source', 'Nexus/Highlighted'];
  async function pass(list, hide, I) {
    const rec = [], ctx = {}, used = new Set(); let live = null;
    if (hide) document.head.append(Q); else Q.remove();
    for (const [i, s0] of list.entries()) {
      let s = s0;
      if (!s.tr.isConnected || used.has(s.tr)) { live = live || slots(); s = live.find(x => gk(x) === gk(s0) && x.groups === s0.groups && !used.has(x.tr)) || s0; }
      used.add(s.tr);
      say(`${i + 1}/${list.length} ${s.type} ${s.start}-${s.end}`);
      let rows = fast(s, ctx);
      if (rows) I.fast++;
      else {
        let err; [rows, err] = await popup(s); I.popup++;
        if (err && !rows.length && s.acc) I.errs.push(`${s.type} ${s.start}-${s.end}: ${err}`);
      }
      rows.forEach(r => rec.push([s.date, s.type, s.groups, s.start, s.end, r[0].replace(/,\s+/g, ','), ...r.slice(1), s.nx ? 'Yes' : 'No']));
    }
    return rec;
  }
  async function run(list, name) {
    if (busy) return;
    busy = true; busyAt = Date.now(); why = ''; say('Working...');
    let I = { fast: 0, popup: 0, errs: [] }, rec = [];
    try {
      rec = await pass(list, S.quietPopup, I);
      if (!rec.length && S.quietPopup && I.popup) {
        say('Nothing read with the popup hidden - retrying visibly...');
        await sleep(400); I = { fast: 0, popup: 0, errs: [] };
        rec = await pass(list, false, I);
      }
      const out = [...new Map(rec.map(r => [r.join('|'), r])).values()]
        .sort((a, b) => [0, 1, 3, 4, 5].map(k => a[k]).join().localeCompare([0, 1, 3, 4, 5].map(k => b[k]).join()));
      if (!out.length) say('No accepted names found' + (I.errs.length ? ' - ' + I.errs[0] : '') + (why ? ' [fast read: ' + why + ']' : ''));
      else {
        const csv = '\ufeff' + [HEAD, ...out].map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
        const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: name });
        document.body.append(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        say(`Downloaded ${out.length} names` + (I.popup ? ` (${I.fast} slot(s) fast, ${I.popup} via popup${why ? ': ' + why : ''})` : ' (fast read)') +
          (I.errs.length ? ` - ${I.errs.length} slot(s) failed: ${I.errs[0]}` : ''));
      }
    } catch (e) { console.error(e); say('Error: ' + e.message); }
    Q.remove(); busy = false;
  }

  // ---------- UI helpers ----------
  const BTN = 'margin:2px 4px 2px 0;padding:3px 8px;cursor:pointer;border:1px solid #6f42c1;background:#f3ecff;border-radius:4px;font-size:12px;color:#111';
  const btn = (l, f) => h('button', { type: 'button', style: BTN, textContent: l, onclick: f });
  const chk = (l, v, f) => h('label', { style: 'margin-right:10px;cursor:pointer;white-space:nowrap' }, h('input', { type: 'checkbox', checked: v, onchange: e => f(e.target.checked) }), ' ' + l);
  const radio = (l, v) => h('label', { style: 'display:block;cursor:pointer' }, h('input', { type: 'radio', name: 'vvc_hl', checked: S.hl === v, onchange: () => { S.hl = v; pageFilter(); } }), ' ' + l);
  const box = (t, ...k) => h('div', { style: 'margin-top:8px;padding-top:6px;border-top:1px solid #ddd' }, h('div', { style: 'font-weight:bold;color:#6f42c1;margin-bottom:3px', textContent: t }), ...k);
  const note = t => h('div', { style: 'color:#888;font-size:11px;margin:2px 0 4px', textContent: t });
  const T = h('div', { style: 'margin-top:8px;color:#555;font-size:12px;max-width:380px;word-break:break-word' });
  const say = m => { T.textContent = m; };
  const P = h('div', { style: 'position:fixed;right:14px;bottom:46px;min-width:280px;max-height:70vh;overflow:auto;background:#fff;color:#111;font:13px Arial,sans-serif;border:1px solid #999;border-radius:8px;padding:10px;box-shadow:0 4px 14px rgba(0,0,0,.35);z-index:2147483647;display:none' });
  const dot = h('div', {
    title: 'VET / VTO accepted names',
    style: 'position:fixed;right:14px;bottom:14px;width:22px;height:22px;border-radius:50%;background:#6f42c1;border:2px solid #fff;box-shadow:0 0 6px rgba(0,0,0,.5);cursor:pointer;z-index:2147483647',
    onclick: () => { P.style.display = P.style.display === 'none' ? 'block' : 'none'; render(); }
  });
  const setOff = (gs, on) => { S.off = S.off.filter(x => !gs.some(g => g.k === x)); if (!on) S.off.push(...gs.map(g => g.k)); };

  function render() {
    if (busy || P.style.display === 'none') return;
    const head = h('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:14px' },
      h('b', { textContent: { main: 'VET / VTO accepted names', set: 'Settings', diag: 'Diagnostics (no names / ids)' }[view] }),
      h('span', { textContent: view === 'main' ? '\u2699' : '\u2715', title: view === 'main' ? 'Settings' : 'Back', style: 'cursor:pointer;font-size:20px;line-height:1;padding:0 4px;color:#444',
        onclick: () => { view = view === 'main' ? 'set' : 'main'; render(); } }));
    P.replaceChildren(head, ...(view === 'main' ? main() : view === 'set' ? settings() : diagView()), T);
  }

  function main() {
    const all = slots(), vis = all.filter(okType), today = new Date().toLocaleDateString('en-CA'), tk = toks(), rc = new Map();
    group(vis).forEach(g => rc.set(g.start + '-' + g.end, (rc.get(g.start + '-' + g.end) || 0) + 1));
    const ranges = [...rc.keys()].sort();
    const dd = h('div', { style: 'margin-top:6px' }, h('div', { style: 'font-size:11px;color:#555;margin-bottom:2px', textContent: 'Timing' }),
      h('button', { type: 'button', onclick: () => { openDD = !openDD; render(); },
        style: 'width:100%;display:flex;justify-content:space-between;gap:8px;padding:4px 8px;border:1px solid #999;border-radius:4px;background:#fff;color:#111;cursor:pointer;font-size:12px;text-align:left',
        textContent: (tk.length ? tk.map(t => t.replace('-', ' - ')).join(', ') : 'All timings') + '  ' + (openDD ? '\u25B2' : '\u25BC') }));
    if (openDD) dd.append(h('div', { style: 'max-height:160px;overflow:auto;border:1px solid #ccc;border-top:none;padding:4px 6px;background:#fafafa' },
      h('div', {}, chk('All timings', !tk.length, () => { S.time = ''; render(); })),
      ...(ranges.length ? [] : [note('No timings found for the selected type')]),
      ...ranges.map(r => h('div', {}, chk(`${r.replace('-', ' - ')} (${rc.get(r)})`, tk.includes(r), v => { S.time = (v ? [...tk, r] : tk.filter(x => x !== r)).join(', '); render(); })))));
    const b1 = box('1. Type & timing', chk('VET', S.vet, v => { S.vet = v; pageFilter(); render(); }), chk('VTO', S.vto, v => { S.vto = v; pageFilter(); render(); }), dd,
      h('div', { style: 'margin-top:6px;font-size:12px' }, 'Highlighted (Nexus) slots: ',
        h('select', { onchange: e => { S.hl = e.target.value; pageFilter(); render(); } },
          ...[['all', 'Include'], ['exclude', 'Eliminate'], ['only', 'Show only']].map(([v, l]) => h('option', { value: v, textContent: l, selected: S.hl === v })))));

    const b2 = box('2. Slots');
    if (!S.vet && !S.vto) b2.append(h('div', { style: 'color:#888', textContent: 'Tick VET and/or VTO to list slots.' }));
    else [...new Set(all.map(s => s.date))].sort().forEach(d => {
      const gs = group(vis.filter(s => s.date === d)), open = d in S.ov ? S.ov[d] : d === today, n = t => gs.filter(g => g.type === t).length;
      b2.append(h('div', { style: 'display:flex;align-items:center;gap:6px;margin-top:6px;padding:3px 4px;background:#f1eaff;border-radius:4px;cursor:pointer;font-weight:bold', onclick: () => { S.ov[d] = !open; render(); } },
        h('span', { style: 'flex:1', textContent: `${open ? '\u25BC' : '\u25B6'} ${(all.find(s => s.date === d) || {}).label || 'Unknown date'}${d === today ? ' (today)' : ''}  \u2013  ` +
          [S.vto ? 'VTO ' + n('VTO') : '', S.vet ? 'VET ' + n('VET') : ''].filter(Boolean).join(' / ') }),
        h('input', { type: 'checkbox', title: 'Select / unselect every slot on this date', checked: gs.length > 0 && gs.every(g => !S.off.includes(g.k)),
          onclick: e => e.stopPropagation(), onchange: e => { setOff(gs, e.target.checked); render(); } })));
      if (!open) return;
      if (!gs.length) b2.append(h('div', { style: 'color:#888;padding:2px 6px', textContent: 'No slots of the selected type' }));
      ['VTO', 'VET'].forEach(type => {
        const l = gs.filter(g => g.type === type).sort((a, b) => (a.start + a.end).localeCompare(b.start + b.end));
        if (l.length) b2.append(h('div', { style: 'font-weight:bold;margin:4px 0 0 6px', textContent: `${type} (${l.length})` }));
        l.forEach(g => b2.append(h('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:1px 0 1px 6px;opacity:' + (okTime(g) ? 1 : 0.4) },
          chk(`${g.start} - ${g.end} (${g.acc}/${g.tot})${g.list.length > 1 ? '  \u00D7' + g.list.length : ''}`, okTime(g) && !S.off.includes(g.k), v => setOff([g], v)),
          btn('CSV', () => run(g.list, `${g.date || 'date'}_${type}_${g.start.replace(':', '')}-${g.end.replace(':', '')}.csv`)))));
      });
    });

    const n = chosen(all).length;
    return [b1, b2, h('div', { style: 'margin-top:10px' }, btn(`Download selected CSV (${n} slot${n === 1 ? '' : 's'})`, () => {
      const c = chosen(slots());
      c.length ? run(c, `${[S.vet && 'VET', S.vto && 'VTO'].filter(Boolean).join('_') || 'VET_VTO'}_selected${S.hl !== 'all' ? '_' + S.hl : ''}.csv`) : say('Nothing selected');
    }))];
  }

  function settings() {
    return [
      box('Timings filter', h('input', { type: 'text', value: S.time, placeholder: 'e.g. 03:30, 06:30-13:00', style: 'width:95%;padding:3px;box-sizing:border-box', onchange: e => { S.time = e.target.value; } }),
        note('A single time matches a slot start or end; "06:30-13:00" matches the exact slot. Blank = all timings.')),
      box('Download',
        h('div', {}, chk('Fast read (use the page data, no popup)', S.fast, v => { S.fast = v; })),
        h('div', {}, chk('Hide the popup when the fallback has to open it', S.quietPopup, v => { S.quietPopup = v; })),
        h('div', {}, chk('Hide filtered-out slots on the page table too', S.pageFilter, v => { S.pageFilter = v; pfOn = true; pageFilter(); }))),
      box('Highlighted / Nexus slots', radio('Include all slots', 'all'), radio('Eliminate highlighted (Nexus) slots', 'exclude'), radio('Show only highlighted (Nexus) slots', 'only'),
        h('div', { style: 'margin-top:4px' }, 'Also treat a slot as highlighted if its work group contains: ',
          h('input', { type: 'text', value: S.kw, style: 'width:90px;padding:2px', onchange: e => { S.kw = e.target.value.trim(); } }))),
      h('div', { style: 'margin-top:10px' }, btn('Diagnostics', diagnose))
    ];
  }

  // ---------- diagnostics (structure only, no names / ids) ----------
  const desc = o => Object.keys(o).filter(k => typeof o[k] !== 'function').map(k => k + ':' + (Array.isArray(o[k]) ? 'array(' + o[k].length + ')' : o[k] === null ? 'null' : typeof o[k])).join(', ');
  function diagnose() {
    const a = slots(), s = a.find(x => x.acc > 0);
    const L = ['## Page\n' + JSON.stringify({ url: location.origin + location.pathname, angular: !!PW.angular, slots: a.length, dates: [...new Set(a.map(x => x.date))] })];
    if (!s) L.push('## No slot with accepted > 0');
    else try {
      const o = PW.angular.element(s.tr).scope().singleOpportunity, l = o.acceptedEmployees;
      L.push('## Opportunity object keys\n' + desc(o), '## acceptedEmployees\n' + (l ? `length ${l.length} (slot says ${s.acc})` : 'missing'));
      if (l && l.length) L.push('## acceptedEmployees[0] keys (values hidden)\n' + desc(l[0]), '## Field mapping\n' + JSON.stringify(mapF(l[0]).m));
    } catch (e) { L.push('## ERROR\n' + e); }
    diagText = L.join('\n\n'); view = 'diag'; render();
  }
  const diagView = () => [h('textarea', { value: diagText, style: 'display:block;width:420px;max-width:80vw;height:240px;font:11px monospace;margin-top:6px' }),
    btn('Copy', () => { navigator.clipboard.writeText(diagText).catch(() => {}); say('Copied'); }), btn('Back', () => { view = 'set'; render(); })];

  // ---------- keep the dot only on the DSO2 opportunity-admin route ----------
  setInterval(() => {
    const on = /opportunity-admin/i.test(location.hash) && /siteId=DSO2/i.test(location.hash) && document.body.textContent.includes('Sign-up Window');
    if (on && !dot.isConnected) document.body.append(P, dot);
    if (!on && dot.isConnected) { dot.remove(); P.remove(); }
    if (on && (S.pageFilter || pfOn)) { pageFilter(); pfOn = S.pageFilter; }
    if (busy && Date.now() - busyAt > 180000) { busy = false; Q.remove(); say('Reset after stall'); }
    localStorage.vvc_v3 = JSON.stringify(S);
  }, 2000);
})();
