// ==UserScript==
// @name         VET/VTO Accepted Names -> CSV (with timing dot)
// @namespace    vet-vto-csv
// @version      1.1
// @description  Corner dot lists VET and VTO time slots; click to download accepted associates as CSV per slot or all
// @match        *://*/*
// @grant        none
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
  function getSlots() {
    const out = [];
    document.querySelectorAll('tr').forEach(tr => {
      if (!/Clone/.test(tr.innerText) || !/Modify/.test(tr.innerText)) return;
      const tds = [...tr.children].filter(c => /^(TD|TH)$/.test(c.tagName));
      const ti = tds.findIndex(td => /^(VET|VTO)$/.test(txt(td)));
      if (ti < 0) return;
      const link = [...tr.querySelectorAll('a,span,button')].find(e => /^\d+\s*\/\s*\d+$/.test(txt(e)) && e.children.length === 0);
      if (!link) return;
      const [acc, tot] = txt(link).split('/').map(s => parseInt(s, 10));
      const groups = (tds[ti - 1] ? tds[ti - 1].innerText : '').split('\n').map(s => s.trim()).filter(Boolean).join(' | ');
      out.push({
        tr, link,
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
  const findAcceptedTable = () =>
    [...document.querySelectorAll('table')].find(t => vis(t) && /Time of Acceptance/i.test(t.innerText));

  async function scrapeSlot(slot) {
    slot.link.click();
    const tab = await waitFor(() => [...document.querySelectorAll('a,li,button,span')]
      .find(e => vis(e) && /^Accepted List/i.test(txt(e))));
    if (!tab) return { date: '', rows: [] };
    tab.click();
    const table = await waitFor(findAcceptedTable);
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
        if (c.length >= 7) rows.push(c.slice(0, 7));
      });
    }
    // close
    const ok = [...document.querySelectorAll('button,input[type=button],input[type=submit],a')]
      .find(e => vis(e) && /^OK$/i.test(txt(e)));
    if (ok) ok.click();
    await waitFor(() => !findAcceptedTable(), 3000);
    await sleep(200);
    return { date, rows };
  }

  // ---------- CSV ----------
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  function toCSV(records) {
    const head = ['Date', 'Type', 'Work Groups', 'Opp Start', 'Opp End', 'Employee Name', 'Employee Login',
      'Employee ID', 'Home Process', 'Home Site', 'Time of Acceptance', 'Source'];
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

  let busy = false;
  async function run(slots, fileName) {
    if (busy) return;
    busy = true;
    setStatus('Working...');
    const records = [];
    try {
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        setStatus(`${i + 1}/${slots.length} ${s.type} ${s.start}-${s.end}`);
        const { date, rows } = await scrapeSlot(s);
        rows.forEach(r => records.push([date, s.type, s.groups, s.start, s.end, ...r]));
      }
      if (!records.length) { setStatus('No accepted names found'); }
      else {
        download(fileName, toCSV(records));
        setStatus(`Downloaded ${records.length} names`);
      }
    } catch (e) {
      console.error(e);
      setStatus('Error - see console');
    }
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
    dot.onclick = () => { panel.style.display = panel.style.display === 'none' ? 'block' : 'none'; if (panel.style.display === 'block') render(); };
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

  function render() {
    if (busy) return;
    const slots = getSlots();
    panel.innerHTML = '';
    const h = document.createElement('div');
    h.innerHTML = '<b>VET / VTO timings</b>';
    panel.appendChild(h);
    ['VTO', 'VET'].forEach(type => {
      const list = slots.filter(s => s.type === type)
        .sort((a, b) => (a.start + a.end).localeCompare(b.start + b.end));
      const sec = document.createElement('div');
      sec.style.marginTop = '8px';
      sec.innerHTML = `<div style="font-weight:bold;color:#6f42c1">${type} (${list.length})</div>`;
      if (!list.length) sec.innerHTML += '<div style="color:#888">none</div>';
      list.forEach(s => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 0';
        const lab = document.createElement('span');
        lab.textContent = `${s.start} - ${s.end}  (${s.accepted}/${s.total})`;
        row.appendChild(lab);
        row.appendChild(btn('CSV', () => run([s], `${type}_${s.start.replace(':', '')}-${s.end.replace(':', '')}.csv`)));
        sec.appendChild(row);
      });
      panel.appendChild(sec);
    });
    const bar = document.createElement('div');
    bar.style.marginTop = '10px';
    bar.appendChild(btn('All VET', () => run(slots.filter(s => s.type === 'VET' && s.accepted > 0), 'VET_all.csv')));
    bar.appendChild(btn('All VTO', () => run(slots.filter(s => s.type === 'VTO' && s.accepted > 0), 'VTO_all.csv')));
    bar.appendChild(btn('Both', () => run(slots.filter(s => s.accepted > 0), 'VET_VTO_all.csv')));
    bar.appendChild(btn('Diagnostics', diagnose));
    panel.appendChild(bar);
    panel.appendChild(status);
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

  async function diagnose() {
    if (busy) return;
    busy = true;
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
        slot.link.click();
        const tab = await waitFor(() => [...document.querySelectorAll('a,li,button,span,div')]
          .find(e => vis(e) && e.childElementCount < 3 && /^Accepted List/i.test(txt(e))), 6000);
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

  // wait until the table is on the page, then show the dot
  (async function init() {
    await waitFor(isOppPage, 60000, 500);
    if (!isOppPage()) return;
    buildUI();
  })();
})();
