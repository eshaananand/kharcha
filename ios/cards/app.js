(function () {
  'use strict';
  const KEY = 'cardlens_v1';
  const DEFAULT_SECTIONS = [
    { name: 'Movies', kw: 'movie, bookmyshow, pvr, inox, cinema, buy 1 get 1, 1+1, bogo' },
    { name: 'Flights', kw: 'flight, airfare, airline, air ticket, makemytrip, cleartrip, ixigo, lounge' },
    { name: 'Dining', kw: 'dining, restaurant, dineout, eazydiner, zomato, swiggy' }
  ];
  let BEN = [];   // standing card benefits from benefits.json (curated, refreshed by updating that file)
  const blank = () => ({ clientId: '', days: 120, cards: {}, stmts: {}, alerts: {}, offers: [], pw: {}, pending: {}, seen: {}, log: [], lastSync: 0, demo: false, sections: DEFAULT_SECTIONS.map(x => Object.assign({}, x)) });
  let S = blank();
  try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* start fresh */ }
  const ui = { tab: 'home', sheet: null, status: '', busy: false, month: null, sec: 'all' };

  // ---------- helpers ----------
  const $ = s => document.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = n => (n == null || isNaN(n)) ? '—' : '₹' + Math.round(n).toLocaleString('en-IN');
  const localISO = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const today = () => localISO(new Date());
  const dObj = iso => { const a = iso.split('-').map(Number); return new Date(a[0], a[1] - 1, a[2]); };
  const dayDiff = (a, b) => Math.round((dObj(a) - dObj(b)) / 864e5);
  const fmtD = iso => iso ? dObj(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
  const fmtM = ym => new Date(+ym.slice(0, 4), +ym.slice(5) - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
  const inDays = n => n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 ? 'in ' + n + ' days' : Math.abs(n) + ' days ago';
  const ord = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { status('This phone\'s storage for the app is full. Lower the look-back days in Settings.'); }
  }
  function log(msg) { S.log.unshift(today() + '  ' + msg); S.log = S.log.slice(0, 60); }
  function status(msg) { ui.status = msg; const el = $('#status'); if (el) el.textContent = msg; }

  // category look, same style as Kharcha
  const CATMETA = {
    Food: ['🍔', '#f59e0b'], Groceries: ['🛒', '#84cc16'], Shopping: ['🛍️', '#ec4899'], Travel: ['🚕', '#3b82f6'], Fuel: ['⛽', '#f97316'],
    Bills: ['💡', '#8b5cf6'], Entertainment: ['🎬', '#a855f7'], Health: ['💊', '#14b8a6'], 'Fees & EMI': ['🏦', '#ef4444'], Others: ['📦', '#6b7280']
  };
  const catOf = k => CATMETA[k] || CATMETA.Others;
  const txRow = (k, name, subHtml, rightHtml) => '<div class="tx"><div class="ic" style="background:' + catOf(k)[1] + '22">' + catOf(k)[0] + '</div><div class="mid"><div class="name">' + esc(name) + '</div><div class="small muted">' + subHtml + '</div></div><div class="amt">' + rightHtml + '</div></div>';

  // ---------- model ----------
  function ensureCard(bankKey, last4) {
    const id = bankKey + ':' + last4;
    if (!S.cards[id]) S.cards[id] = { id, bank: bankKey, last4, nick: '' };
    return S.cards[id];
  }
  const stmtsOf = id => Object.values(S.stmts).filter(s => s.c === id).sort((a, b) => a.date < b.date ? 1 : -1);
  function nextDay(day, fromISO) {
    const d = dObj(fromISO); let y = d.getFullYear(), m = d.getMonth();
    for (let i = 0; i < 3; i++) {
      const c = new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
      if (c > d) return localISO(c);
      m++;
    }
    return null;
  }
  function prevDay(day, fromISO) {
    const d = dObj(fromISO); let y = d.getFullYear(), m = d.getMonth();
    for (let i = 0; i < 3; i++) {
      const c = new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
      if (c <= d) return localISO(c);
      m--;
    }
    return null;
  }
  const shiftISO = (iso, n) => { const d = dObj(iso); d.setDate(d.getDate() + n); return localISO(d); };
  // Payments from the Daily side that were paid with a tracked card. Read-only here: edit or
  // delete them in Daily. A payment counts when Daily tagged it with a card, or when its bank
  // SMS says "credit card" and names one of the tracked cards' last 4 digits.
  let DAILY = null;
  function dailySpends() {
    if (DAILY) return DAILY;
    let tx = [];
    try { tx = JSON.parse(localStorage.getItem('kh_txns') || '[]'); } catch (e) { /* none */ }
    const cards = Object.values(S.cards), out = [];
    for (const t of Array.isArray(tx) ? tx : []) {
      if (!t || !(+t.amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(t.date || '')) continue;
      let cid = t.card && S.cards[t.card] ? t.card : null;
      if (!cid && t.card == null && t.raw && /credit\s*card/i.test(t.raw)) {
        const c = cards.find(k => new RegExp('(?:ending(?:\\s+(?:with|in))?\\s*|[xX*]{2,}\\s*)' + k.last4 + '\\b').test(t.raw));
        if (c) cid = c.id;
      }
      if (cid) out.push({ id: 'k:' + t.id, c: cid, d: t.date, a: +t.amount, m: String(t.shop || 'Spend').slice(0, 40), k: CATMETA[t.category] ? t.category : undefined });
    }
    return (DAILY = out);
  }
  function view(card) {
    const st = stmtsOf(card.id), L = st[0] || null, t = today();
    const limit = card.limit || (st.find(s => s.limit) || {}).limit || null;
    const since = L ? L.date : '0000-00-00';
    // spends not yet on a statement: alert emails plus the ones you typed in
    const fresh = Object.keys(S.alerts).filter(k => S.alerts[k].c === card.id && S.alerts[k].d > since)
      .map(k => Object.assign({ id: k }, S.alerts[k]));
    for (const x of dailySpends()) {   // skip one that mail or a hand entry already brought in
      if (x.c === card.id && x.d > since && !fresh.some(a => !/^k:/.test(a.id) && a.a === x.a && Math.abs(dayDiff(a.d, x.d)) <= 1)) fresh.push(x);
    }
    fresh.sort((a, b) => a.d < b.d ? 1 : -1);
    const cycleDay = card.cycleDay || (L ? +L.date.slice(8) : null);
    let un = fresh, bill = 0, paid = false, dueDate = null, lastStmt = L ? L.date : null, base = 0;
    if (L) {
      bill = L.totalDue || 0; paid = !!L.paid; dueDate = L.dueDate;
      base = (L.limit && L.available != null) ? Math.max(0, L.limit - L.available) : bill;
      if (paid) base = Math.max(0, base - bill);
    } else if (cycleDay) {   // no statement: work the cycle out from the statement day
      lastStmt = prevDay(cycleDay, t);
      const prev = prevDay(cycleDay, shiftISO(lastStmt, -1));
      un = fresh.filter(a => a.d > lastStmt);
      bill = fresh.filter(a => a.d > prev && a.d <= lastStmt).reduce((x, a) => x + a.a, 0);
      paid = card.paidFor === lastStmt;
      base = paid ? 0 : bill;
    }
    if (!dueDate && card.dueDay && lastStmt) dueDate = nextDay(card.dueDay, lastStmt);
    const unbilled = un.reduce((x, a) => x + a.a, 0);
    const used = base + unbilled;
    return {
      card, bank: bankByKey(card.bank), st, L, limit, un, fresh, unbilled, used,
      util: limit ? used / limit : null, over: limit ? Math.max(0, used - limit) : 0,
      cycleDay, nextStmt: cycleDay ? nextDay(cycleDay, t) : null, lastStmt, bill, paid,
      dueOpen: bill > 0 && !paid, dueDate, dueIn: dueDate ? dayDiff(dueDate, t) : null,
      points: L ? L.points : null, name: card.nick || (bankByKey(card.bank).name + (card.variant ? ' ' + card.variant : ''))
    };
  }
  const views = () => Object.values(S.cards).map(view).sort((a, b) => (a.dueOpen ? a.dueIn : 999) - (b.dueOpen ? b.dueIn : 999));

  function monthly() {
    const m = {};
    const add = (d, amt, desc, cid, cat) => {
      const k = d.slice(0, 7); const o = m[k] = m[k] || { total: 0, cats: {}, tx: [] };
      o.total += amt; const c = CATMETA[cat] ? cat : CL.categorize(desc); o.cats[c] = (o.cats[c] || 0) + amt; o.tx.push({ d, a: amt, m: desc, c: cid, k: c });
    };
    for (const s of Object.values(S.stmts)) for (const t of s.txns || []) if (!t.cr) add(t.d, t.a, t.m, s.c);
    for (const v of views()) for (const a of v.fresh) add(a.d, a.a, a.m, v.card.id, a.k);
    return m;
  }

  // ---------- importing ----------
  async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: n }, async () => {
      while (i < items.length) {
        const it = items[i++];
        try { await fn(it); } catch (e) { if (e.message === 'NOT_CONNECTED') throw e; log('Skipped one email: ' + e.message); }
      }
    }));
  }
  function pwHint(body) {
    const m = /[^.]{0,200}password[^.]{0,260}\./i.exec(body || '');
    return m ? m[0].trim().slice(0, 320) : '';
  }
  const BANK_TEXT = { hdfc: /hdfc\s*bank/gi, icici: /icici\s*bank/gi, sbi: /sbi\s*card|sbicard/gi, axis: /axis\s*bank/gi, kotak: /kotak/gi, idfc: /idfc\s*first/gi, indusind: /indusind/gi,
    yes: /yes\s*bank/gi, rbl: /rbl\s*bank/gi, au: /au\s*small\s*finance|au\s*bank/gi, hsbc: /hsbc/gi, sc: /standard\s*chartered/gi, amex: /american\s*express/gi, bob: /bobcard|bob\s*financial/gi,
    federal: /federal\s*bank/gi, onecard: /onecard/gi, citi: /citibank/gi, pnb: /punjab\s*national|pnb/gi, canara: /canara/gi, union: /union\s*bank/gi, idbi: /idbi/gi, dbs: /dbs\s*bank/gi };
  function detectBank(lines) {
    const text = lines.map(CL.lineText).join(' ');
    let best = null, n = 0;
    for (const k of Object.keys(BANK_TEXT)) { const c = (text.match(BANK_TEXT[k]) || []).length; if (c > n) { n = c; best = k; } }
    return best ? bankByKey(best) : null;
  }
  async function importPdf(bytes, meta) {
    let bank = meta.bank;
    let lines = null;
    for (const pw of [null].concat(meta.msgId ? (S.pw[bank.key] || []) : [].concat.apply([], Object.values(S.pw)))) {
      try { lines = await CL.pdfToLines(bytes, pw); break; }
      catch (e) {
        if (e && e.name === 'PasswordException') continue;
        log('Could not open "' + meta.subject + '": ' + (e && e.message));
        if (meta.msgId) S.seen[meta.msgId] = 'err';
        return 'err';
      }
    }
    if (!lines && !meta.msgId) {   // manual upload: ask right away
      for (let n = 0; n < 3 && !lines; n++) {
        const pw = window.prompt('This PDF is locked. Enter its password (kept only on this phone):');
        if (!pw) return 'pw';
        try { lines = await CL.pdfToLines(bytes, pw); meta.usedPw = pw; } catch (e) { if (!(e && e.name === 'PasswordException')) return 'err'; }
      }
    }
    if (!lines) {
      if (meta.msgId) S.pending[meta.msgId] = { bank: bank.key, subject: meta.subject, date: meta.date, attId: meta.attId, hint: meta.hint || '' };
      return 'pw';
    }
    if (meta.auto) bank = detectBank(lines) || bank;
    if (meta.usedPw) rememberPw(bank.key, meta.usedPw);
    const p = CL.parseStatement(lines);
    if (p.totalDue == null && p.limit == null && !p.txns.length) {
      log('Opened but could not read "' + meta.subject + '" (may not be a card statement)');
      if (meta.msgId) { S.seen[meta.msgId] = 'unparsed'; delete S.pending[meta.msgId]; }
      return 'unparsed';
    }
    const last4 = p.last4 || (/(?:[Xx*]{2,}|ending\s*)(\d{4})/.exec(meta.subject) || [])[1] || meta.last4 || '0000';
    const card = ensureCard(bank.key, last4);
    let sd = p.stmtDate;
    if (!sd || (meta.msgId && !meta.fwd && Math.abs(dayDiff(sd, meta.date)) > 45)) sd = meta.date;
    let due = p.dueDate;
    if (due && (dayDiff(due, sd) < 1 || dayDiff(due, sd) > 70)) due = null;
    const id = card.id + '|' + sd, prev = S.stmts[id];
    S.stmts[id] = {
      c: card.id, date: sd, dueDate: due, totalDue: p.totalDue, minDue: p.minDue, limit: p.limit, available: p.available,
      points: p.points, txns: p.txns, spend: p.spend, msg: meta.msgId || null, paid: prev ? prev.paid : false
    };
    if (meta.msgId) { S.seen[meta.msgId] = 'ok'; delete S.pending[meta.msgId]; }
    log('Read ' + bank.name + ' ••' + last4 + ' statement dated ' + sd);
    return 'ok';
  }
  function rememberPw(bankKey, pw) {
    const a = S.pw[bankKey] = S.pw[bankKey] || [];
    if (!a.includes(pw)) a.unshift(pw);
  }
  async function importFromMsg(msg) {
    const subject = Gmail.header(msg, 'Subject'), body = Gmail.bodyText(msg);
    let bank = bankOf(Gmail.header(msg, 'From')), fwd = false;
    if (!bank) {   // a statement you forwarded by hand: the bank is named inside the mail
      const m = /Forwarded message[\s\S]{0,60}?From:\s*[^<@]{0,80}<([^>\s]+@[^>\s]+)>/i.exec(body.slice(0, 3000));
      if (m) { bank = bankOf(m[1]); fwd = !!bank; }
    }
    if (!bank) { S.seen[msg.id] = 'x'; return 'x'; }
    const parts = Gmail.pdfParts(msg);
    if (!parts.length || !(/card/i.test(subject) || /credit\s*card/i.test(body.slice(0, 2000)))) { S.seen[msg.id] = 'x'; return 'x'; }
    const bytes = await Gmail.attachment(msg.id, parts[0].attId);
    return importPdf(bytes, { bank, msgId: msg.id, attId: parts[0].attId, subject, date: localISO(new Date(+msg.internalDate)), hint: pwHint(body), fwd });
  }

  async function sync() {
    if (ui.busy) return;
    if (!Gmail.connected()) { status(S.clientId ? 'Connect Gmail first (Settings).' : 'Add your Google Client ID in Settings first.'); ui.tab = 'settings'; render(); return; }
    ui.busy = true; render();
    let nS = 0, nA = 0;
    try {
      status('Looking for card statements…');
      let ids = await Gmail.search('has:attachment filename:pdf (statement OR e-statement OR estatement) newer_than:' + S.days + 'd', 200);
      ids = ids.filter(id => !S.seen[id] && !S.pending[id]).reverse();
      await pool(ids, 3, async id => { if ((await importFromMsg(await Gmail.get(id))) === 'ok') nS++; });
      save();

      status('Checking spends since your last statements…');
      const adays = Math.min(S.days, 62);
      let aids = await Gmail.search('"credit card" (spent OR debited OR "transaction of" OR "has been used" OR charged) -filename:pdf newer_than:' + adays + 'd', 400);
      aids = aids.filter(id => !S.seen[id] && !S.alerts[id]);
      await pool(aids, 5, async id => {
        const msg = await Gmail.get(id), bank = bankOf(Gmail.header(msg, 'From'));
        const a = bank && CL.parseAlert(Gmail.header(msg, 'Subject') + '. ' + Gmail.bodyText(msg));
        if (!a) { S.seen[id] = 'x'; return; }
        let card;
        if (a.last4) card = ensureCard(bank.key, a.last4);
        else { const mine = Object.values(S.cards).filter(c => c.bank === bank.key); if (mine.length !== 1) { S.seen[id] = 'x'; return; } card = mine[0]; }
        S.alerts[id] = { c: card.id, d: localISO(new Date(+msg.internalDate)), a: a.amt, m: a.merchant };
        // the same spend typed in by hand earlier: keep the mail one, drop the hand entry
        for (const k of Object.keys(S.alerts)) { const x = S.alerts[k]; if (/^m/.test(k) && x.c === card.id && x.a === a.amt && Math.abs(dayDiff(x.d, S.alerts[id].d)) <= 1) { if (x.k) S.alerts[id].k = x.k; delete S.alerts[k]; break; } }
        nA++;
      });
      save();

      status('Collecting offers from your banks…');
      const mine = new Set(Object.values(S.cards).map(c => c.bank));
      const found = {}, rejected = new Set();
      for (const sec of S.sections.concat([{ name: 'Other', kw: 'offer, cashback, discount, voucher, reward points' }])) {
        const terms = sec.kw.split(',').map(x => x.trim().replace(/"/g, '')).filter(Boolean).map(x => '"' + x + '"').join(' OR ');
        if (!terms) continue;
        const q = (sec.name === 'Other' ? '"credit card" ' : '(card OR offer) ') + '(' + terms + ') -filename:pdf newer_than:45d';
        const oids = await Gmail.search(q, 60);
        await pool(oids, 5, async id => {
          if (S.alerts[id] || rejected.has(id)) return;
          if (found[id]) { if (sec.name !== 'Other' && !found[id].sec.includes(sec.name)) found[id].sec.push(sec.name); return; }
          const m = await Gmail.meta(id), bank = bankOf(Gmail.header(m, 'From'));
          const sub = Gmail.header(m, 'Subject');
          if (!bank || (mine.size && !mine.has(bank.key)) || /statement|otp|one.time|alert|payment (received|due|reminder)|transaction/i.test(sub)) { rejected.add(id); return; }
          if (found[id]) { if (sec.name !== 'Other' && !found[id].sec.includes(sec.name)) found[id].sec.push(sec.name); return; }
          found[id] = { id, bank: bank.key, s: sub.slice(0, 140), sn: Gmail.htmlText(m.snippet || '').slice(0, 200), d: localISO(new Date(+m.internalDate)), sec: sec.name === 'Other' ? [] : [sec.name] };
        });
      }
      S.offers = Object.values(found).sort((a, b) => a.d < b.d ? 1 : -1);
      S.lastSync = Date.now(); S.demo = false;
      const np = Object.keys(S.pending).length;
      status('Done: ' + nS + ' new statement' + (nS === 1 ? '' : 's') + ', ' + nA + ' new spend' + (nA === 1 ? '' : 's') + (np ? '. ' + np + ' locked PDF' + (np === 1 ? '' : 's') + ' need a password.' : '.'));
    } catch (e) {
      status(e.message === 'NOT_CONNECTED' ? 'Gmail session expired. Tap Connect Gmail in Settings.' : 'Sync stopped: ' + e.message);
    } finally { ui.busy = false; save(); render(); }
  }

  async function submitPassword(msgId, pw) {
    const p = S.pending[msgId];
    if (!p || !pw) return;
    if (!Gmail.connected()) { status('Connect Gmail first, then enter the password.'); render(); return; }
    status('Unlocking…');
    try {
      const bytes = await Gmail.attachment(msgId, p.attId);
      try { await CL.pdfToLines(bytes, pw); }
      catch (e) { status(e && e.name === 'PasswordException' ? 'That password did not open the PDF. Check the hint and try again.' : 'Could not open this PDF.'); return; }
      rememberPw(p.bank, pw);
      let n = 0;
      for (const id of Object.keys(S.pending).filter(k => S.pending[k].bank === p.bank)) {   // same bank, usually same password
        const q = S.pending[id];
        const b = id === msgId ? bytes : await Gmail.attachment(id, q.attId);
        const r = await importPdf(b, { bank: bankByKey(q.bank), msgId: id, attId: q.attId, subject: q.subject, date: q.date, hint: q.hint });
        if (r === 'ok') n++;
      }
      status('Unlocked ' + n + ' statement' + (n === 1 ? '' : 's') + '.');
      if (!Object.keys(S.pending).length) ui.sheet = null;
    } catch (e) { status(e.message === 'NOT_CONNECTED' ? 'Gmail session expired. Reconnect in Settings.' : 'Failed: ' + e.message); }
    finally { save(); render(); }
  }

  async function uploadPdf(file, bankKey) {
    status('Reading ' + file.name + '…');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = await importPdf(bytes, { bank: bankByKey(bankKey === 'auto' ? 'other' : bankKey), auto: bankKey === 'auto', subject: file.name, date: today() });
    if (r === 'ok') { ui.sheet = null; ui.tab = 'home'; }
    status(r === 'ok' ? 'Statement added.' : r === 'pw' ? 'PDF stayed locked.' : 'Could not read that PDF as a card statement.');
    save(); render();
  }

  // ---------- demo data ----------
  function loadDemo() {
    S = Object.assign(blank(), { clientId: S.clientId, demo: true });
    const now = new Date();
    const shift = n => { const d = new Date(now); d.setDate(d.getDate() + n); return localISO(d); };
    const mk = (bank, last4, limit, stmtAgo, due, pts, shops) => {
      const c = ensureCard(bank, last4);
      for (let k = 0; k < 4; k++) {
        const sd = shift(-stmtAgo - 30 * k);
        const txns = shops.map((s, i) => ({ d: shift(-stmtAgo - 30 * k - 2 - i * 3), m: s[0], a: Math.round(s[1] * (0.7 + ((k * 7 + i * 3) % 6) / 10)), cr: 0 }));
        const spend = txns.reduce((a, t) => a + t.a, 0);
        S.stmts[c.id + '|' + sd] = { c: c.id, date: sd, dueDate: shift(-stmtAgo - 30 * k + 20), totalDue: k ? spend : due, minDue: Math.round((k ? spend : due) * 0.05), limit, available: limit - (k ? spend : due), points: pts, txns, spend, msg: null, paid: k > 0 };
      }
      return c;
    };
    const a = mk('hdfc', '4821', 300000, 12, 48250, 6420, [['SWIGGY BANGALORE', 1450], ['AMAZON PAY INDIA', 8999], ['INDIGO AIRLINES', 12400], ['BPCL FUEL STATION', 3200], ['NETFLIX', 649], ['BIGBASKET', 4100], ['MYNTRA DESIGNS', 5600]]);
    const b = mk('icici', '7730', 150000, 24, 128400, 2110, [['FLIPKART INTERNET', 54000], ['ZOMATO LTD', 2100], ['UBER INDIA', 1800], ['APOLLO PHARMACY', 950], ['MAKEMYTRIP', 38500], ['BLINKIT', 2600]]);
    const c = mk('sbi', '0915', 80000, 5, 9300, 880, [['AIRTEL POSTPAID', 999], ['SPOTIFY', 119], ['DMART AVENUE', 3600], ['IRCTC', 1450], ['BOOKMYSHOW', 780]]);
    const pnb = ensureCard('pnb', '3310');
    Object.assign(pnb, { variant: 'Select', limit: 100000, cycleDay: +shift(-8).slice(8), dueDay: +shift(12).slice(8) });
    S.alerts.mdemo1 = { c: pnb.id, d: shift(-2), a: 1850, m: 'Petrol' };
    S.alerts.mdemo2 = { c: pnb.id, d: shift(-5), a: 4200, m: 'Dinner' };
    S.alerts.mdemo3 = { c: pnb.id, d: shift(-15), a: 12600, m: 'Flight tickets' };
    let n = 0;
    const al = (card, ago, amt, m) => { S.alerts['demo' + (n++)] = { c: card.id, d: shift(-ago), a: amt, m }; };
    al(a, 2, 2340, 'ZOMATO LTD'); al(a, 5, 15999, 'CROMA RETAIL'); al(a, 9, 870, 'UBER INDIA');
    al(b, 3, 21500, 'AMAZON PAY INDIA'); al(b, 10, 6400, 'IKEA INDIA'); al(b, 15, 3100, 'HPCL FUEL');
    al(c, 1, 450, 'BLINKIT'); al(c, 3, 1299, 'PVR INOX');
    S.offers = [
      { id: 'd1', bank: 'hdfc', sec: ['Movies'], s: 'Buy 1 Get 1 on movie tickets this month', sn: 'Book on BookMyShow with your HDFC Bank Credit Card. One free ticket per month, up to ₹250.', d: shift(-1) },
      { id: 'd2', bank: 'icici', sec: ['Flights'], s: 'Flat 12% off on domestic flights every Tuesday', sn: 'Use your ICICI Bank Credit Card on MakeMyTrip. Max discount ₹1,800.', d: shift(-3) },
      { id: 'd3', bank: 'sbi', sec: ['Dining'], s: '5X reward points on dining in December', sn: 'Earn accelerated reward points on restaurant spends with your SBI Card.', d: shift(-6) },
      { id: 'd4', bank: 'hdfc', sec: ['Dining'], s: 'Up to 25% off at partner restaurants', sn: 'Pay your bill through Swiggy Dineout with your HDFC Bank Credit Card.', d: shift(-8) },
      { id: 'd5', bank: 'icici', sec: [], s: 'Convert your big spends to EMI at special rates', sn: 'Your recent transaction is eligible for conversion into easy EMIs.', d: shift(-9) }
    ];
    log('Loaded demo data');
    save();
  }

  // ---------- rendering ----------
  const utilClass = u => u == null ? '' : u > 1 ? 'bad' : u > 0.3 ? 'warn' : 'ok';
  const dot = bank => '<span class="dot" style="background:' + bank.color + '"></span>';

  function cardTile(v) {
    const pct = v.util == null ? null : Math.round(v.util * 100);
    let due = '<span class="muted">No bill pending</span>';
    if (v.dueOpen) due = '<b>' + inr(v.bill) + '</b> due ' + (v.dueDate ? fmtD(v.dueDate) + ' <span class="' + (v.dueIn < 0 ? 'badtxt' : v.dueIn <= 5 ? 'warntxt' : 'muted') + '">(' + inDays(v.dueIn) + ')</span>' : '');
    else if (!v.L && v.dueDate && !v.paid) due = 'Bill due ' + fmtD(v.dueDate) + ' <span class="' + (v.dueIn <= 5 ? 'warntxt' : 'muted') + '">(' + inDays(v.dueIn) + ')</span>';
    return '<button class="card" data-act="card" data-id="' + esc(v.card.id) + '">' +
      '<div class="row">' + dot(v.bank) + '<b>' + esc(v.name) + '</b><span class="muted">•••• ' + esc(v.card.last4) + '</span><span class="right ' + utilClass(v.util) + 'txt">' + (pct == null ? '' : pct + '% used') + '</span></div>' +
      (v.limit ? '<div class="bar"><i class="' + utilClass(v.util) + '" style="width:' + Math.min(100, pct) + '%"></i></div>' : '') +
      '<div class="row small"><span>' + (v.limit ? inr(v.used) + ' of ' + inr(v.limit) : 'Limit not known yet') + '</span>' + (v.over ? '<span class="right badtxt">Over limit by ' + inr(v.over) + '</span>' : v.limit ? '<span class="right muted">' + inr(v.limit - v.used) + ' free</span>' : '') + '</div>' +
      '<div class="row small"><span>' + due + '</span></div>' +
      '<div class="row small muted"><span>' + (v.nextStmt ? 'Next statement ' + fmtD(v.nextStmt) : 'Billing date not known') + '</span><span class="right">Since last bill ' + inr(v.unbilled) + '</span></div>' +
      '</button>';
  }

  function homeView() {
    const vs = views();
    if (!vs.length) {
      return '<section class="panel"><h2>Start here</h2><p>Add a card with its limit, statement day and due day. The app then tracks every date for you.</p>' +
        '<div class="btns"><button class="btn" data-act="addcard">💳 Add a card</button><button class="btn ghost" data-act="upload">📄 Add a statement PDF</button></div><div class="btns"><button class="btn ghost" data-act="demo">Try with demo data</button></div>' +
        '<p class="small muted">Optional: connect Gmail in Settings to fill bills and spends in automatically for banks that email statements.</p></section>';
    }
    const open = vs.filter(v => v.dueOpen);
    const totalDue = open.reduce((s, v) => s + v.bill, 0);
    const next = open.filter(v => v.dueDate).sort((a, b) => a.dueIn - b.dueIn)[0];
    const lim = vs.filter(v => v.limit);
    const tl = lim.reduce((s, v) => s + v.limit, 0), tu = lim.reduce((s, v) => s + v.used, 0);
    const mon = monthly()[today().slice(0, 7)];
    const np = Object.keys(S.pending).length;
    return (S.demo ? '<div class="note">Showing demo data. Erase it in Settings before your first real sync.</div>' : '') +
      '<div class="btns top"><button class="btn" data-act="addspend">➕ Add spend</button><button class="btn ghost" data-act="addcard">💳 Add card</button><button class="btn ghost" data-act="upload">📄 Add statement</button></div>' +
      '<section class="panel"><div class="muted small">Total due on your cards</div><div class="big">' + inr(totalDue) + '</div>' +
      '<div class="small muted">' + (next ? 'Next bill: ' + fmtD(next.dueDate) + ' (' + inDays(next.dueIn) + ')' : 'Nothing pending') + '</div>' +
      '<div class="grid3"><div class="stat"><div class="v ' + utilClass(tl ? tu / tl : null) + 'txt">' + (tl ? Math.round(tu / tl * 100) + '%' : '—') + '</div><div class="l">Limit used</div></div>' +
      '<div class="stat"><div class="v">' + inr(mon ? mon.total : 0) + '</div><div class="l">This month</div></div>' +
      '<div class="stat"><div class="v">' + vs.length + '</div><div class="l">Card' + (vs.length === 1 ? '' : 's') + '</div></div></div></section>' +
      (np ? '<button class="note action" data-act="pending">' + np + ' locked statement' + (np === 1 ? '' : 's') + ' need a password. Tap to unlock.</button>' : '') +
      '<section>' + vs.map(cardTile).join('') + '</section>' +
      '<p class="muted small center">Above 30% usage can pull a credit score down. ' + (S.lastSync ? 'Last sync ' + new Date(S.lastSync).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + '.' : '') + '</p>';
  }

  function barRows(rows, max, act) {
    return rows.map(r => '<' + (act ? 'button data-act="' + act + '" data-id="' + esc(r.id) + '"' : 'div') + ' class="brow' + (r.sel ? ' sel' : '') + '"><span class="bl">' + esc(r.label) + '</span><span class="bt"><i style="width:' + (max ? Math.max(2, r.v / max * 100) : 0) + '%"></i></span><span class="bv">' + inr(r.v) + '</span></' + (act ? 'button' : 'div') + '>').join('');
  }
  function spendView() {
    const m = monthly(), keys = Object.keys(m).sort().slice(-6);
    if (!keys.length) return '<section class="panel"><p class="muted">No spends yet. Sync to pull them from your statements and alerts.</p></section>';
    const sel = keys.includes(ui.month) ? ui.month : keys[keys.length - 1];
    const o = m[sel];
    const cats = Object.entries(o.cats).sort((a, b) => b[1] - a[1]);
    const tx = o.tx.sort((a, b) => a.d < b.d ? 1 : -1).slice(0, 80);
    return '<section class="panel"><h2>Monthly spend</h2>' + barRows(keys.map(k => ({ id: k, label: fmtM(k), v: m[k].total, sel: k === sel })), Math.max.apply(null, keys.map(k => m[k].total)), 'month') + '</section>' +
      '<section class="panel"><h2>' + esc(fmtM(sel)) + ' by category</h2>' + cats.map(c => '<div class="catbar"><div class="top"><span>' + catOf(c[0])[0] + ' ' + esc(c[0]) + '</span><b>' + inr(c[1]) + '</b></div><div class="track"><div class="fill" style="width:' + (c[1] / cats[0][1] * 100) + '%;background:' + catOf(c[0])[1] + '"></div></div></div>').join('') + '</section>' +
      '<section class="panel"><h2>' + esc(fmtM(sel)) + ' transactions</h2>' + tx.map(t => {
        const c = S.cards[t.c];
        return txRow(t.k, t.m, fmtD(t.d) + ' · ' + esc(c ? bankByKey(c.bank).name + ' ••' + c.last4 : '') + ' · ' + esc(t.k), inr(t.a));
      }).join('') + '</section>';
  }

  function offersView() {
    const secs = S.sections.map(x => x.name);
    const sel = (secs.includes(ui.sec) || ui.sec === 'Other') ? ui.sec : 'all';
    const chips = ['all'].concat(secs, ['Other']).map(n => '<button class="chip' + (n === sel ? ' on' : '') + '" data-act="sec" data-id="' + esc(n) + '">' + esc(n === 'all' ? 'All' : n) + '</button>').join('');
    const cards = Object.values(S.cards);
    const ben = BEN.filter(b => cards.some(c => c.bank === b.bank && c.variant && c.variant.toLowerCase().includes(String(b.card || '').toLowerCase())));
    const benCard = b => { const k = bankByKey(b.bank); return '<a class="card offer" ' + (/^https:\/\//.test(b.source || '') ? 'href="' + esc(b.source) + '" target="_blank" rel="noopener"' : '') + '><div class="row">' + dot(k) + '<b>' + esc(k.name + ' ' + b.card) + '</b><span class="right tag">Card benefit</span></div><div class="ot">' + esc(b.title) + '</div><div class="small muted">' + esc(b.detail || '') + '</div><div class="small muted">Checked ' + esc(b.checked || 'date unknown') + '. Confirm on the bank\'s page before booking.</div></a>'; };
    const offerCard = o => { const b = bankByKey(o.bank); return '<a class="card offer" ' + (/^[0-9a-f]+$/.test(o.id) ? 'href="https://mail.google.com/mail/u/0/#all/' + o.id + '" target="_blank" rel="noopener"' : '') + '><div class="row">' + dot(b) + '<b>' + esc(b.name) + '</b><span class="right muted">Email · ' + fmtD(o.d) + '</span></div><div class="ot">' + esc(o.s) + '</div><div class="small muted">' + esc(o.sn) + '</div></a>'; };
    const group = name => {
      if (sel !== 'all' && sel !== name) return '';
      const bs = ben.filter(b => b.section === name);
      const os = S.offers.filter(o => name === 'Other' ? !(o.sec || []).some(x => secs.includes(x)) : (o.sec || []).includes(name));
      if (name === 'Other' && !os.length && !bs.length) return '';
      return '<h3>' + esc(name) + '</h3>' + (bs.length || os.length ? bs.map(benCard).join('') + os.map(offerCard).join('') : '<p class="muted small pad">Nothing found for this section yet.</p>');
    };
    return '<div class="chips">' + chips + '</div>' + secs.concat(['Other']).map(group).join('') +
      '<p class="muted small pad">Email offers come from your banks\' mails in the last 45 days, refreshed on every Sync. Card benefits come from a list kept with the app and only show for cards whose card name you have filled in.</p>' +
      '<section class="panel"><h2>Your sections</h2>' + S.sections.map(x => '<div class="tx"><div><b>' + esc(x.name) + '</b><small>' + esc(x.kw) + '</small></div><button class="btn danger sm" data-act="delsec" data-id="' + esc(x.name) + '">Remove</button></div>').join('') +
      '<form data-form="addsec"><label>New section name<input name="name" maxlength="24" required placeholder="Fuel"></label><label>Words to look for, comma separated<input name="kw" required placeholder="fuel, petrol, surcharge waiver"></label><div class="btns"><button class="btn">Add section</button></div></form></section>';
  }

  const bankOptions = sel => BANKS.map(b => '<option value="' + b.key + '"' + (b.key === sel ? ' selected' : '') + '>' + esc(b.name) + '</option>').join('');
  function settingsView() {
    const con = Gmail.connected();
    return '<section class="panel"><h2>Gmail (optional)</h2>' +
      '<form data-form="client"><label>Google OAuth Client ID<input name="clientId" value="' + esc(S.clientId) + '" placeholder="1234-abc.apps.googleusercontent.com" autocomplete="off" autocapitalize="off" spellcheck="false"></label>' +
      '<label>Look back (days)<input name="days" type="number" min="30" max="400" value="' + esc(S.days) + '"></label>' +
      '<p class="small muted">Add this exact address as an Authorised redirect URI in Google Cloud:<br><code>' + esc(Gmail.redirectUri()) + '</code></p>' +
      '<div class="btns"><button class="btn">Save</button>' +
      (con ? '<button type="button" class="btn ghost" data-act="disconnect">Disconnect</button>' : '<button type="button" class="btn ghost" data-act="connect">Connect Gmail</button>') + '</div>' +
      '<p class="small ' + (con ? 'oktxt' : 'muted') + '">' + (con ? 'Connected (read-only).' : 'Not connected.') + '</p></form></section>' +

      '<section class="panel"><h2>Data</h2><p class="small muted">Everything is stored only in this browser on this device, including PDF passwords you enter.</p>' +
      '<div class="btns"><button class="btn ghost" data-act="export">Export backup</button><button class="btn ghost" data-act="demo">Load demo data</button><button class="btn danger" data-act="erase">Erase everything</button></div></section>' +
      (Vault.exists() ? '<section class="panel"><h2>Locked card details</h2><p class="small muted">Card numbers and CVVs are encrypted on this phone' + (Vault.hasFaceId() ? ' and open with Face ID or your passcode.' : ' and open with your passcode.') + ' They are not part of the backup export.</p><div class="btns"><button class="btn danger" data-act="vwipe">Remove all locked details</button></div></section>' : '') +
      '<section class="panel"><h2>Activity</h2><pre class="log">' + esc(S.log.join('\n') || 'Nothing yet.') + '</pre></section>';
  }

  function cardSheet(id) {
    const card = S.cards[id]; if (!card) return '';
    const v = view(card);
    return '<div class="sheet-h"><div class="row">' + dot(v.bank) + '<b>' + esc(v.name) + '</b><span class="muted">•••• ' + esc(card.last4) + '</span><button class="ibtn" data-act="secret" data-id="' + esc(id) + '" aria-label="Show card number, CVV and expiry">i</button></div><button class="x" data-act="close" aria-label="Close">×</button></div>' +
      '<div class="kv">' +
      '<div><span>Credit limit</span><b>' + inr(v.limit) + '</b></div>' +
      '<div><span>Used now (estimate)</span><b class="' + utilClass(v.util) + 'txt">' + inr(v.used) + (v.util != null ? ' · ' + Math.round(v.util * 100) + '%' : '') + '</b></div>' +
      '<div><span>Over limit</span><b class="' + (v.over ? 'badtxt' : '') + '">' + (v.over ? inr(v.over) : 'No') + '</b></div>' +
      '<div><span>Last bill</span><b>' + (v.L || v.cycleDay ? inr(v.bill) + (v.paid ? ' (paid)' : '') : '—') + '</b></div>' +
      '<div><span>Minimum due</span><b>' + inr(v.L ? v.L.minDue : null) + '</b></div>' +
      '<div><span>Due date</span><b>' + fmtD(v.dueDate) + (v.dueOpen && v.dueIn != null ? ' (' + inDays(v.dueIn) + ')' : '') + '</b></div>' +
      '<div><span>Statement day</span><b>' + (v.cycleDay ? ord(v.cycleDay) + ' of each month' : '—') + '</b></div>' +
      '<div><span>Next statement</span><b>' + fmtD(v.nextStmt) + '</b></div>' +
      '<div><span>Spent since last bill</span><b>' + inr(v.unbilled) + '</b></div>' +
      '<div><span>Reward points</span><b>' + (v.points != null ? v.points.toLocaleString('en-IN') : '—') + '</b></div>' +
      '</div>' +
      (v.cycleDay ? '<p class="small muted">Spends made just after the ' + ord(v.cycleDay) + ' get the longest interest-free period on this card.</p>' : '') +
      ((v.L && v.L.totalDue > 0) || (!v.L && v.cycleDay) ? '<div class="btns"><button class="btn" data-act="paid" data-id="' + esc(id) + '">' + (v.paid ? 'Mark last bill as unpaid' : 'Mark last bill as paid') + '</button></div>' : '') +
      (v.cycleDay ? '<div class="btns"><button class="btn ghost" data-act="ics" data-id="' + esc(id) + '">Add these dates to my Calendar</button></div>' : '') +
      (v.un.length ? '<h3>Since last bill</h3>' + v.un.slice(0, 30).map(a => txRow(CATMETA[a.k] ? a.k : CL.categorize(a.m), a.m, fmtD(a.d) + (/^k:/.test(a.id) ? ' · from Daily' : ''), inr(a.a) + (/^m/.test(a.id) ? ' <button class="x" data-act="delspend" data-id="' + esc(a.id) + '" aria-label="Remove">×</button>' : ''))).join('') : '') +
      (v.st.length ? '<h3>Statements</h3>' + v.st.map(s => '<div class="tx"><div><b>' + fmtD(s.date) + ' ' + s.date.slice(0, 4) + '</b><small>Due ' + fmtD(s.dueDate) + ' · spends ' + inr(s.spend) + ' · ' + (s.txns || []).length + ' lines</small></div><span>' + inr(s.totalDue) + '</span></div>').join('') : '') +
      '<h3>Edit</h3><form data-form="savecard" data-id="' + esc(id) + '">' +
      '<label>Nickname<input name="nick" value="' + esc(card.nick || '') + '" placeholder="' + esc(v.bank.name) + '"></label>' +
      '<label>Card name (needed for card benefits)<input name="variant" value="' + esc(card.variant || '') + '" placeholder="e.g. Regalia Gold, Sapphiro, Cashback"></label>' +
      '<label>Credit limit override (₹)<input name="limit" type="number" min="0" value="' + esc(card.limit || '') + '" placeholder="' + esc(v.limit || '') + '"></label>' +
      '<label>Statement day of month<select name="cycleDay">' + dayOptions(card.cycleDay, v.cycleDay ? 'Auto (' + v.cycleDay + ')' : 'Not set') + '</select></label>' +
      '<label>Due day of month<select name="dueDay">' + dayOptions(card.dueDay, v.dueDate ? 'Auto (' + (+v.dueDate.slice(8)) + ')' : 'Not set') + '</select></label>' +
      '<div class="btns"><button class="btn">Save</button><button type="button" class="btn danger" data-act="delcard\" data-id="' + esc(id) + '">Remove card</button></div></form>';
  }
  function dayOptions(sel, blank) {
    let h = '<option value="">' + esc(blank) + '</option>';
    for (let d = 1; d <= 31; d++) h += '<option value="' + d + '"' + (+sel === d ? ' selected' : '') + '>' + d + '</option>';
    return h;
  }
  function addCardSheet() {
    return '<div class="sheet-h"><b>Add a card</b><button class="x" data-act="close" aria-label="Close">×</button></div>' +
      '<div class="btns"><label class="btn ghost">📷 Scan card<input type="file" accept="image/*" capture="environment" data-scan hidden></label></div>' +
      '<p class="small muted" id="scanMsg">Scan reads the card on this phone; the photo is not kept. The card number, CVV and expiry are saved only on this phone, encrypted, and shown only when you tap ⓘ on the card.</p>' +
      '<form data-form="addcard"><label>Bank<select name="bank">' + bankOptions() + '</select></label>' +
      '<label>Card name<input name="variant" maxlength="40" placeholder="e.g. Regalia Gold, Cashback, Select"></label>' +
      '<label>Card number (full number, or just the last 4 digits)<input name="number" inputmode="numeric" autocomplete="off" maxlength="23" required></label>' +
      '<div class="two"><label>Expiry (MM/YY)<input name="expiry" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="08/29" pattern="(0[1-9]|1[0-2])/[0-9]{2}"></label>' +
      '<label>CVV<input name="cvv" inputmode="numeric" autocomplete="off" maxlength="4" pattern="[0-9]{3,4}"></label></div>' +
      '<label>Credit limit (₹)<input name="limit" type="number" min="0" inputmode="numeric"></label>' +
      '<label>Statement day of month (bill is generated)<select name="cycleDay" required>' + dayOptions(null, 'Choose a day') + '</select></label>' +
      '<label>Due day of month (pay by)<select name="dueDay">' + dayOptions(null, 'Not set') + '</select></label>' +
      '<div class="btns"><button class="btn">Add card</button></div></form>';
  }
  function uploadSheet() {
    return '<div class="sheet-h"><b>Add a statement</b><button class="x" data-act="close" aria-label="Close">×</button></div>' +
      '<p class="small muted">Download the statement PDF from your bank\'s app or site, then pick it here. It is opened and read on this phone only; the file and its password are never sent anywhere.</p>' +
      '<form data-form="upload"><label>Statement PDF<input name="file" type="file" accept="application/pdf,.pdf" required></label>' +
      '<label>Bank<select name="bank"><option value="auto">Detect automatically</option>' + bankOptions() + '</select></label>' +
      '<div class="btns"><button class="btn">Read statement</button></div></form>' +
      '<p class="small muted">If the PDF is locked, the app asks for its password once and remembers it on this phone for next month.</p>';
  }
  function addSpendSheet() {
    const cards = views();
    if (!cards.length) return '<div class="sheet-h"><b>Add a spend</b><button class="x" data-act="close" aria-label="Close">×</button></div><p class="muted">Add a card first.</p><div class="btns"><button class="btn" data-act="addcard">+ Add a card</button></div>';
    return '<div class="sheet-h"><b>Add a spend</b><button class="x" data-act="close" aria-label="Close">×</button></div>' +
      '<form data-form="addspend"><label>Amount (₹)<input name="amt" type="number" min="1" step="0.01" inputmode="decimal" required autofocus></label>' +
      '<label>Card<select name="card">' + cards.map(v => '<option value="' + esc(v.card.id) + '">' + esc(v.name + ' •• ' + v.card.last4) + '</option>').join('') + '</select></label>' +
      '<label>Where / what<input name="note" maxlength="40" placeholder="e.g. Swiggy, petrol, Amazon"></label>' +
      '<label>Date<input name="date" type="date" value="' + today() + '" max="' + today() + '"></label>' +
      '<input type="hidden" name="cat" value=""><div class="catgrid">' + Object.keys(CATMETA).map(k => '<button type="button" data-act="pickcat" data-id="' + esc(k) + '"><span class="e">' + CATMETA[k][0] + '</span>' + esc(k) + '</button>').join('') + '</div>' +
      '<div class="btns"><button class="btn">Save spend</button></div></form>';
  }
  function downloadIcs(v) {
    const d28 = n => Math.min(n, 28), nm = (v.name + ' ' + v.card.last4).replace(/[,;\\]/g, ' ');
    const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
    const ev = (kind, day, title, trig) => ['BEGIN:VEVENT', 'UID:' + kind + '-' + v.card.id.replace(/[^a-z0-9]/gi, '') + '@cardlens', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + nextDay(d28(day), shiftISO(today(), -1)).replace(/-/g, ''), 'RRULE:FREQ=MONTHLY;BYMONTHDAY=' + d28(day), 'SUMMARY:' + title,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + title, 'TRIGGER:' + trig, 'END:VALARM', 'END:VEVENT'].join('\r\n');
    const dueDay = v.card.dueDay || (v.dueDate ? +v.dueDate.slice(8) : null);
    const body = [ev('stmt', v.cycleDay, nm + ' statement day', 'PT9H')].concat(dueDay ? [ev('due', dueDay, 'Pay ' + nm + ' card bill', '-P1DT15H')] : []).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//CardLens//EN\r\n' + body + '\r\nEND:VCALENDAR\r\n'], { type: 'text/calendar' }));
    a.download = 'card-dates-' + v.card.last4 + '.ics'; a.click();
  }
  // ---------- locked card details (full number, CVV): see vault.js ----------
  let pending = null;   // { id, data }: details typed in Add card, in memory only until they are saved encrypted
  let sec = null;   // { id, mode: 'setup' | 'locked' | 'view' | 'edit', key, data, msg, timer }  (memory only)
  const group4 = n => String(n).replace(/(.{4})/g, '$1 ').trim();
  function lockSecret() { if (sec) { clearTimeout(sec.timer); sec = null; } if (ui.sheet === 'secret') ui.sheet = null; }
  function openSecret(id) {
    sec = { id, mode: Vault.exists() ? 'locked' : 'setup' }; ui.sheet = 'secret';
    if (sec.mode === 'locked' && Vault.hasFaceId()) faceUnlock();   // same tap, so the Face ID sheet may open
  }
  async function afterUnlock(key) {
    if (!sec) return;
    sec.key = key; sec.msg = '';
    sec.data = Vault.has(sec.id) ? await Vault.get(key, sec.id) : null;
    sec.mode = sec.data ? 'view' : 'edit';
    await Vault.ensureDropBox(key);
    if (pending && pending.id === sec.id) { await Vault.put(key, sec.id, pending.data); sec.data = pending.data; sec.mode = 'view'; sec.msg = 'Saved. From now on new cards are locked without asking.'; }
    pending = null;
    clearTimeout(sec.timer); sec.timer = setTimeout(() => { lockSecret(); status('Card details hidden again.'); render(); }, 60000);
    render();
  }
  async function faceUnlock() {
    try { const r = await Vault.unlockWithFaceId(); await afterUnlock(r.key); }
    catch (e) { if (sec) { sec.msg = e && e.name === 'NotAllowedError' ? 'Face ID was cancelled. Try again or use your passcode.' : (e && e.message) || 'Face ID did not work. Use your passcode.'; render(); } }
  }
  function secretSheet() {
    const card = sec && S.cards[sec.id]; if (!card) return '';
    const v = view(card);
    const head = '<div class="sheet-h"><div class="row">' + dot(v.bank) + '<b>' + esc(v.name) + '</b><span class="muted">•••• ' + esc(card.last4) + '</span></div><button class="x" data-act="close" aria-label="Close">×</button></div>';
    const msg = sec.msg ? '<p class="small warntxt">' + esc(sec.msg) + '</p>' : '';
    if (sec.mode === 'setup') {
      return head + '<p class="small muted">The full card number and CVV are saved only on this phone, encrypted. They are never sent anywhere. Choose a passcode that opens them when you tap ⓘ; you only do this once. If you forget it, the saved details cannot be recovered.</p>' + msg +
        '<form data-form="vsetup"><label>Passcode (at least 6 characters)<input name="p1" type="password" minlength="6" autocomplete="new-password" required></label>' +
        '<label>Passcode again<input name="p2" type="password" minlength="6" autocomplete="new-password" required></label>' +
        (Vault.faceIdPossible() ? '<label class="check"><input type="checkbox" name="face" checked> Also unlock with Face ID</label>' : '') +
        '<div class="btns"><button class="btn">Set passcode</button></div></form>';
    }
    if (sec.mode === 'locked') {
      return head + '<p class="small muted">Locked. Unlock to see this card\'s number and CVV.</p>' + msg +
        (Vault.hasFaceId() ? '<div class="btns"><button class="btn" data-act="vface">Unlock with Face ID</button></div>' : '') +
        '<form data-form="vunlock"><label>Passcode<input name="p" type="password" autocomplete="off" required></label><div class="btns"><button class="btn' + (Vault.hasFaceId() ? ' ghost' : '') + '">Unlock with passcode</button></div></form>';
    }
    if (sec.mode === 'view') {
      const d = sec.data;
      return head + msg + '<div class="secret"><div class="num">' + esc(d.number ? group4(d.number) : '•••• ' + card.last4) + '</div><div class="kv"><div><span>Expiry</span><b>' + esc(card.expiry || '—') + '</b></div><div><span>CVV</span><b>' + esc(d.cvv || '—') + '</b></div><div><span>Name on card</span><b>' + esc(d.name || '—') + '</b></div></div></div>' +
        '<p class="small muted">Hides itself after 60 seconds, or when you leave the app.</p>' +
        '<div class="btns">' + (d.number ? '<button class="btn" data-act="vcopy">Copy number</button>' : '') + '<button class="btn ghost" data-act="vedit">Edit</button><button class="btn ghost" data-act="close">Lock</button></div>';
    }
    const d = sec.data || (sec.prefill ? { number: sec.prefill } : {});
    return head + msg + '<div class="btns"><label class="btn ghost">📷 Scan card front<input type="file" accept="image/*" capture="environment" data-scan="full" hidden></label></div>' +
      '<p class="small muted" id="scanMsg">Scan fills in the number and expiry here; they are saved only in the locked, encrypted store. Type the CVV yourself.</p>' +
      '<form data-form="vsave"><label>Full card number<input name="number" inputmode="numeric" autocomplete="cc-number" maxlength="23" value="' + esc(d.number ? group4(d.number) : '') + '" required></label>' +
      '<label>CVV<input name="cvv" inputmode="numeric" autocomplete="off" maxlength="4" value="' + esc(d.cvv || '') + '"></label>' +
      '<label>Expiry (MM/YY)<input name="expiry" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="08/29" value="' + esc(card.expiry || '') + '"></label>' +
      '<label>Name on card<input name="name" maxlength="40" autocomplete="off" value="' + esc(d.name || '') + '"></label>' +
      '<div class="btns"><button class="btn">Save, locked</button>' + (Vault.has(sec.id) ? '<button type="button" class="btn danger" data-act="vremove">Remove these details</button>' : '') + '</div></form>';
  }
  async function secretSubmit(kind, d) {
    try {
      if (kind === 'vsetup') {
        const p1 = String(d.get('p1') || ''), p2 = String(d.get('p2') || '');
        if (p1.length < 6) { sec.msg = 'Use at least 6 characters.'; return render(); }
        if (p1 !== p2) { sec.msg = 'The two passcodes do not match.'; return render(); }
        status('Locking…');
        const r = await Vault.setup(p1);
        let note = '';
        if (d.get('face')) { try { await Vault.enableFaceId(r.raw); } catch (e) { note = 'Face ID could not be turned on (' + ((e && e.message) || 'not available') + '). Your passcode works.'; } }
        r.raw.fill(0); status('');
        await afterUnlock(r.key); if (sec && note) { sec.msg = note; render(); }
      } else if (kind === 'vunlock') {
        status('Unlocking…');
        const r = await Vault.unlockWithPasscode(String(d.get('p') || '')); status('');
        await afterUnlock(r.key);
      } else if (kind === 'vsave') {
        const number = String(d.get('number') || '').replace(/\D/g, ''), cvv = String(d.get('cvv') || '').trim(), exp = String(d.get('expiry') || '').trim();
        const card = S.cards[sec.id];
        if (number.length < 12 || number.length > 19) { sec.msg = 'That does not look like a full card number.'; return render(); }
        if (number.slice(-4) !== card.last4 && card.last4 !== '0000') { sec.msg = 'This number ends in ' + number.slice(-4) + ', but this card is saved as ending ' + card.last4 + '.'; return render(); }
        if (cvv && !/^\d{3,4}$/.test(cvv)) { sec.msg = 'CVV is 3 or 4 digits.'; return render(); }
        if (exp && !/^(0[1-9]|1[0-2])\/\d{2}$/.test(exp)) { sec.msg = 'Expiry looks like 08/29.'; return render(); }
        const data = { number, cvv, name: String(d.get('name') || '').trim().slice(0, 40) };
        await Vault.put(sec.key, sec.id, data);
        card.expiry = exp; save();
        sec.data = data; sec.mode = 'view'; sec.msg = ''; status('Saved, locked on this phone.'); render();
      }
    } catch (e) { status(''); if (sec) { sec.msg = (e && e.message) || 'That did not work.'; render(); } }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && sec && (sec.mode === 'view' || sec.mode === 'edit')) { lockSecret(); render(); } });

  function pendingSheet() {
    const ids = Object.keys(S.pending);
    return '<div class="sheet-h"><b>Locked statements</b><button class="x" data-act="close" aria-label="Close">×</button></div>' +
      '<p class="small muted">Banks lock statement PDFs. Enter the password once per bank; it is saved only on this phone and reused for that bank\'s other statements.</p>' +
      ids.map(id => { const p = S.pending[id], b = bankByKey(p.bank); return '<form class="pend" data-form="pw" data-id="' + esc(id) + '"><div class="row">' + dot(b) + '<b>' + esc(b.name) + '</b><span class="right muted">' + fmtD(p.date) + '</span></div><div class="small">' + esc(p.subject) + '</div>' + (p.hint ? '<div class="hint small">From the email: “' + esc(p.hint) + '”</div>' : '') + '<label>PDF password<input name="pw" type="password" autocomplete="off" required></label><div class="btns"><button class="btn">Unlock</button><button type="button" class="btn ghost" data-act="skip" data-id="' + esc(id) + '">Ignore this email</button></div></form>'; }).join('');
  }

  function render() {
    DAILY = null;
    if (sec && ui.sheet !== 'secret') { clearTimeout(sec.timer); sec = null; }
    const tabs = [['home', 'Cards', '💳'], ['spend', 'Spend', '📊'], ['offers', 'Offers', '🎁'], ['settings', 'Settings', '⚙️']];
    const body = ui.tab === 'spend' ? spendView() : ui.tab === 'offers' ? offersView() : ui.tab === 'settings' ? settingsView() : homeView();
    const sheet = !ui.sheet ? '' : ui.sheet === 'pending' ? pendingSheet() : ui.sheet === 'addcard' ? addCardSheet() : ui.sheet === 'secret' ? secretSheet() : ui.sheet === 'addspend' ? addSpendSheet() : ui.sheet === 'upload' ? uploadSheet() : cardSheet(ui.sheet);
    $('#app').innerHTML =
      '<header><nav class="modes" aria-label="Section"><a href="../">💸 Daily</a><a class="on" aria-current="page">💳 Cards</a></nav><h1>Cards</h1>' + (S.clientId ? '<button class="btn ghost sm" data-act="sync"' + (ui.busy ? ' disabled' : '') + '>🔄 ' + (ui.busy ? 'Syncing…' : 'Sync') + '</button>' : '') + '</header>' +
      '<main><div id="status" class="status" role="status">' + esc(ui.status) + '</div>' + body + '</main>' +
      '<nav class="tabs">' + tabs.map(t => '<button data-act="tab" data-id="' + t[0] + '"' + (ui.tab === t[0] ? ' class="on"' : '') + '><span class="i">' + t[2] + '</span>' + t[1] + '</button>').join('') + '</nav>' +
      (sheet ? '<div class="scrim" data-act="close"></div><div class="sheet" role="dialog">' + sheet + '</div>' : '');
  }

  // ---------- events ----------
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act, id = el.dataset.id;
    if (act === 'close' && e.target !== el && el.classList.contains('scrim')) return;
    switch (act) {
      case 'tab': ui.tab = id; ui.sheet = null; window.scrollTo(0, 0); break;
      case 'sync': sync(); return;
      case 'card': ui.sheet = id; break;
      case 'pending': ui.sheet = 'pending'; break;
      case 'close': lockSecret(); if (pending) status('The number and CVV were not saved. Tap ⓘ on the card to add them.'); pending = null; ui.sheet = null; break;
      case 'secret': openSecret(id); break;
      case 'vface': faceUnlock(); return;
      case 'vedit': if (sec) sec.mode = 'edit'; break;
      case 'vcopy': if (sec && sec.data && navigator.clipboard) navigator.clipboard.writeText(sec.data.number).then(() => status('Card number copied.'), () => status('Could not copy.')); return;
      case 'vremove': if (!sec || !confirm('Remove the saved number and CVV for this card?')) return; Vault.remove(sec.id); lockSecret(); status('Removed.'); break;
      case 'vwipe': if (!confirm('Remove the saved numbers and CVVs for ALL cards, and the passcode? This cannot be undone.')) return; Vault.wipe(); status('All locked card details removed.'); break;
      case 'month': ui.month = id; break;
      case 'sec': ui.sec = id; break;
      case 'delsec': S.sections = S.sections.filter(x => x.name !== id); ui.sec = 'all'; save(); break;
      case 'paid': {
        const L = stmtsOf(id)[0], c = S.cards[id];
        if (L) L.paid = !L.paid; else if (c) { const v = view(c); c.paidFor = v.paid ? null : v.lastStmt; }
        save(); break;
      }
      case 'pickcat': { const f = el.closest('form'); f.cat.value = id; f.querySelectorAll('.catgrid button').forEach(b => b.classList.toggle('on', b === el)); return; }
      case 'addspend': ui.sheet = 'addspend'; break;
      case 'addcard': pending = null; ui.sheet = 'addcard'; break;
      case 'upload': ui.sheet = 'upload'; break;
      case 'delspend': delete S.alerts[id]; save(); break;
      case 'ics': if (S.cards[id]) downloadIcs(view(S.cards[id])); return;
      case 'skip': S.seen[id] = 'x'; delete S.pending[id]; if (!Object.keys(S.pending).length) ui.sheet = null; save(); break;
      case 'delcard':
        if (!confirm('Remove this card and its statements from the app? Your emails are not touched.')) return;
        delete S.cards[id]; Vault.remove(id);
        for (const k of Object.keys(S.stmts)) if (S.stmts[k].c === id) delete S.stmts[k];
        for (const k of Object.keys(S.alerts)) if (S.alerts[k].c === id) delete S.alerts[k];
        ui.sheet = null; save(); break;
      case 'connect':
        if (!S.clientId) { status('Paste your Google Client ID and tap Save first.'); break; }
        Gmail.connect(S.clientId); return;
      case 'disconnect': Gmail.disconnect(); status('Disconnected.'); break;
      case 'demo': loadDemo(); ui.tab = 'home'; status('Demo data loaded.'); break;
      case 'erase':
        if (!confirm('Erase all cards, statements and saved PDF passwords from this device? This cannot be undone.')) return;
        S = Object.assign(blank(), { clientId: S.clientId }); Vault.wipe(); save(); status('Erased.'); ui.tab = 'home'; break;
      case 'export': {
        const copy = Object.assign({}, S, { pw: {} });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(copy, null, 1)], { type: 'application/json' }));
        a.download = 'cardlens-backup-' + today() + '.json'; a.click(); return;
      }
      default: return;
    }
    render();
  });
  document.addEventListener('submit', e => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    const d = new FormData(f), kind = f.dataset.form, id = f.dataset.id;
    if (kind === 'vsetup' || kind === 'vunlock' || kind === 'vsave') { if (sec) secretSubmit(kind, d); return; }
    if (kind === 'client') {
      S.clientId = String(d.get('clientId') || '').trim();
      S.days = Math.max(30, Math.min(400, +d.get('days') || 120));
      status('Saved.');
    } else if (kind === 'addcard') {
      const digits = String(d.get('number') || '').replace(/\D/g, ''), cvv = String(d.get('cvv') || '').trim();
      const last4 = digits.slice(-4);
      if (digits.length < 4 || (digits.length > 4 && digits.length < 12) || digits.length > 19) { status('Enter the full card number, or just its last 4 digits.'); return; }
      if (cvv && !/^\d{3,4}$/.test(cvv)) { status('CVV is 3 or 4 digits.'); return; }
      const c = ensureCard(String(d.get('bank')), last4);
      if (+d.get('limit')) c.limit = +d.get('limit');
      if (+d.get('cycleDay')) c.cycleDay = Math.min(31, +d.get('cycleDay'));
      const vn = String(d.get('variant') || '').trim().slice(0, 40); if (vn) c.variant = vn;
      if (+d.get('dueDay')) c.dueDay = Math.min(31, +d.get('dueDay'));
      if (/^(0[1-9]|1[0-2])\/\d{2}$/.test(String(d.get('expiry') || ''))) c.expiry = String(d.get('expiry'));
      status('Card added.'); ui.tab = 'home'; ui.sheet = null;
      if (digits.length >= 12 || cvv) {   // sensitive details: saved encrypted, never in the normal card data
        const data = { number: digits.length >= 12 ? digits : '', cvv, name: '' };
        if (Vault.canAddLocked()) { save(); Vault.addLocked(c.id, data).then(() => { status('Card added. Number and CVV are locked on this phone.'); render(); }, () => { status('Card added, but the number and CVV could not be saved.'); render(); }); render(); return; }
        pending = { id: c.id, data }; save(); openSecret(c.id); render(); return;   // first time: choose the passcode that locks them
      }
    } else if (kind === 'savecard') {
      const c = S.cards[id]; if (!c) return;
      c.nick = String(d.get('nick') || '').trim().slice(0, 30);
      c.variant = String(d.get('variant') || '').trim().slice(0, 40);
      c.limit = +d.get('limit') || null;
      c.cycleDay = +d.get('cycleDay') ? Math.min(31, +d.get('cycleDay')) : null;
      c.dueDay = +d.get('dueDay') ? Math.min(31, +d.get('dueDay')) : null;
    } else if (kind === 'addspend') {
      const amt = +d.get('amt'), cid = String(d.get('card')), dt = String(d.get('date') || today());
      if (!(amt > 0) || !S.cards[cid] || !/^\d{4}-\d{2}-\d{2}$/.test(dt)) { status('Enter an amount and pick a card.'); return; }
      S.alerts['m' + Date.now()] = { c: cid, d: dt > today() ? today() : dt, a: amt, m: String(d.get('note') || '').trim().slice(0, 40) || (CATMETA[d.get('cat')] ? String(d.get('cat')) : 'Spend'), k: CATMETA[d.get('cat')] ? String(d.get('cat')) : undefined };
      status('Added ' + inr(amt) + '.'); ui.sheet = null;
    } else if (kind === 'addsec') {
      const name = String(d.get('name') || '').trim().slice(0, 24), kw = String(d.get('kw') || '').trim().slice(0, 200);
      if (!name || !kw || name === 'Other' || name === 'all' || S.sections.some(x => x.name.toLowerCase() === name.toLowerCase())) { status('Pick a new section name and at least one word.'); return; }
      S.sections.push({ name, kw }); status('Section added. Tap Sync to fill it.');
    } else if (kind === 'pw') { submitPassword(id, String(d.get('pw') || '')); return; }
    else if (kind === 'upload') { const file = d.get('file'); if (file && file.size) uploadPdf(file, String(d.get('bank'))); return; }
    save(); render();
  });

  // Typing helpers: expiry becomes MM/YY as you type 4 digits; the full number is spaced in 4s.
  document.addEventListener('input', e => {
    const t = e.target; if (!t.matches) return;
    if (t.matches('input[name="expiry"]')) {
      let d = t.value.replace(/\D/g, '').slice(0, 4);
      if (/^[2-9]/.test(d)) d = ('0' + d).slice(0, 4);
      const back = e.inputType && e.inputType.indexOf('delete') === 0;
      t.value = d.length > 2 ? d.slice(0, 2) + '/' + d.slice(2) : (d.length === 2 && !back ? d + '/' : d);
    } else if (t.matches('form[data-form="vsave"] input[name="number"], form[data-form="addcard"] input[name="number"]')) {
      t.value = group4(t.value.replace(/\D/g, '').slice(0, 19));
    }
  });

  // Scan card: photo -> text on this phone -> fill the add-card form. Nothing is saved until "Add card".
  document.addEventListener('change', async e => {
    const inp = e.target;
    if (!inp.matches || !inp.matches('[data-scan]') || !inp.files || !inp.files[0]) return;
    const msg = $('#scanMsg'), say = t => { if (msg) msg.textContent = t; };
    const file = inp.files[0]; inp.value = '';
    say('Reading the card… the first scan takes longer while the reader loads.');
    try {
      const wantFull = inp.dataset.scan === 'full';
      const r = await CardScan.scanCard(file, null, { full: true });

      if (wantFull) {
        const vf = document.querySelector('form[data-form="vsave"]'); if (!vf || !sec || sec.mode !== 'edit') return;
        if (r.number) vf.number.value = group4(r.number);
        if (r.expiry) vf.expiry.value = r.expiry;
        say(r.number ? 'Found the number' + (r.expiry ? ' and expiry' : '') + '. Check every digit against the card, then add the CVV.' : 'Could not read the number. Try again closer, in good light with no glare, or type it in.');
        return;
      }
      const f = document.querySelector('form[data-form="addcard"]'); if (!f) return;
      const got = [], miss = [];
      if (r.bank) { f.bank.value = r.bank; got.push(bankByKey(r.bank).name); } else miss.push('bank');
      if (r.variant) { f.variant.value = r.variant; got.push(r.variant); } else miss.push('card name');
      if (r.number) { f.number.value = group4(r.number); got.push('number ending ' + r.last4); } else if (r.last4) { f.number.value = r.last4; got.push('last 4 digits ' + r.last4 + ' (type the full number if you want it saved)'); } else miss.push('card number');
      if (r.expiry) { f.expiry.value = r.expiry; got.push('expires ' + r.expiry); }
      say((got.length ? 'Found: ' + got.join(' · ') + '. ' : 'Could not read the card. ') + (miss.length ? 'Type in the ' + miss.join(', ') + '. ' : '') + 'Check everything before saving. Tip: good light, card flat, no glare.');
    } catch (err) { say('Scan did not work (' + (err && err.message || 'unknown error') + '). You can type the details in.'); }
  });

  // ---------- boot ----------
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  if (new URLSearchParams(location.search).has('add')) ui.sheet = 'addspend';
  const r = Gmail.handleRedirect();
  if (r && r.ok) { status('Gmail connected.'); render(); sync(); }
  else { if (r && r.error) status('Google sign-in did not finish (' + r.error + ').'); render(); }

  fetch('benefits.json').then(x => x.json()).then(j => { if (Array.isArray(j)) { BEN = j; render(); } }).catch(() => { });

})();
