// Statement + alert parsing. Pure functions (testable in Node) plus a pdf.js text extractor.
// Approach is layout-based and bank-agnostic: find a label ("Total Amount Due"), then take the
// value sitting right after it, in the next cell, or directly underneath it.
(function (G) {
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const pad = n => String(n).padStart(2, '0');
  const num = s => parseFloat(String(s).replace(/,/g, ''));

  function iso(y, m, d) {
    y = +y; if (y < 100) y += 2000; m = +m; d = +d;
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }
  // 9 capture groups: dd/mm/yyyy | dd Mon yyyy | Mon dd, yyyy   (Indian statements are day-first)
  const DATE_SRC = String.raw`(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4}|\d{2})\b|(\d{1,2})(?:st|nd|rd|th)?[\s\-\/]*([A-Za-z]{3})[a-z]*[\s\-\/,']*(\d{4}|\d{2})\b|([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b`;
  function dateFromMatch(m, o) {
    o = o || 0;
    if (m[o + 1]) return iso(m[o + 3], m[o + 2], m[o + 1]);
    if (m[o + 4]) { const mo = MON[m[o + 5].toLowerCase()]; return mo ? iso(m[o + 6], mo, m[o + 4]) : null; }
    if (m[o + 7]) { const mo = MON[m[o + 7].toLowerCase()]; return mo ? iso(m[o + 9], mo, m[o + 8]) : null; }
    return null;
  }
  const DATE_AT = new RegExp('^[\\s:\\-–]*(?:' + DATE_SRC + ')');
  function parseDateAt(s) { const m = DATE_AT.exec(s); return m ? dateFromMatch(m) : null; }

  // Currency prefix: ₹, Rs, INR, or the stray "`" / "C" some PDFs emit for the rupee glyph.
  const CUR = String.raw`(?:₹|Rs\.?|INR|\x60|C(?=\s?\d))?`;
  const AMT_AT = new RegExp('^[\\s:\\-–=]*' + CUR + String.raw`\s*(\d[\d,]*(?:\.\d{1,2})?)`);
  function parseAmtAt(s) {
    if (parseDateAt(s)) return null;
    const m = AMT_AT.exec(s);
    if (!m) return null;
    const v = num(m[1]);
    return isNaN(v) ? null : v;
  }

  // lines: [{p, y, cells:[{t,x0,x1}]}]
  function findValue(lines, re, kind) {
    const parse = kind === 'date' ? parseDateAt : parseAmtAt;
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      for (let j = 0; j < L.cells.length; j++) {
        const c = L.cells[j];
        const m = re.exec(c.t);
        if (!m) continue;
        let v = parse(c.t.slice(m.index + m[0].length));
        if (v != null) return v;
        if (L.cells[j + 1]) { v = parse(L.cells[j + 1].t); if (v != null) return v; }
        const cx = (c.x0 + c.x1) / 2;
        for (let k = i + 1; k < Math.min(lines.length, i + 4); k++) {
          const M = lines[k];
          if (M.p !== L.p) break;
          let best = null, bd = 1e9;
          for (const d of M.cells) {
            const ov = Math.min(c.x1, d.x1) - Math.max(c.x0, d.x0);
            const dist = ov > 0 ? 0 : Math.abs((d.x0 + d.x1) / 2 - cx);
            if (dist < bd) { bd = dist; best = d; }
          }
          if (best && bd < 80) { v = parse(best.t); if (v != null) return v; }
        }
      }
    }
    return null;
  }

  const RE = {
    limit: /(?<!available\s)(?<!avail\.\s)(?<!cash\s)(?:total\s+)?credit\s+limit/i,
    available: /avail(?:able|\.)?\s+(?:credit\s+)?limit/i,
    totalDue: /total\s+(?:amount\s+|payment\s+)?(?:dues?|outstanding)\b|total\s+outstanding/i,
    minDue: /min(?:imum|\.)?\s+(?:amount\s+|payment\s+)?dues?\b/i,
    dueDate: /(?:payment\s+)?due\s+date|pay(?:ment)?\s+by\b/i,
    stmtDate: /statement\s+(?:generation\s+)?date/i,
    points: /closing\s+(?:reward\s+)?points|(?:reward\s+)?points?\s+(?:closing\s+)?balance|points\s+available/i
  };
  const PERIOD = new RegExp(String.raw`statement\s+period\s*:?\s*(?:from\s*)?(?:` + DATE_SRC + String.raw`)\s*(?:to|-|–)\s*(?:` + DATE_SRC + ')', 'i');
  const TXN = new RegExp('^\\s*(?:' + DATE_SRC + ')(?:[\\s,|]+\\d{1,2}:\\d{2}(?::\\d{2})?)?\\s+(.+?)\\s+([+\\-]?)\\s*' + CUR +
    String.raw`\s*(\d[\d,]*\.\d{2})\s*(Cr|CR|Dr|DR|C|D)?\s*$`);
  const CREDIT_DESC = /payment\s+received|payment.{0,12}thank|refund|reversal|cashback|credit\s+adj|autopay|bbps\s+payment|neft\s+payment|upi\s+payment/i;

  const lineText = L => L.cells.map(c => c.t).join('  ');

  function parseStatement(lines) {
    const out = {};
    for (const k of ['limit', 'available', 'totalDue', 'minDue', 'points']) out[k] = findValue(lines, RE[k], 'amt');
    out.dueDate = findValue(lines, RE.dueDate, 'date');
    out.stmtDate = findValue(lines, RE.stmtDate, 'date');
    if (out.points != null) out.points = Math.round(out.points);

    const counts = {};
    const txns = [];
    for (const L of lines) {
      const t = lineText(L);
      if (!out.stmtDate) { const pm = PERIOD.exec(t); if (pm) out.stmtDate = dateFromMatch(pm, 9); }
      const cr = /(?:^|[^A-Za-z0-9])\d{0,6}[\s\-]?(?:[Xx*]{2,}[\s\-]?)+(\d{4})\b/g;
      let cm; while ((cm = cr.exec(t))) counts[cm[1]] = (counts[cm[1]] || 0) + 1;
      const m = TXN.exec(t);
      if (m) {
        const date = dateFromMatch(m);
        if (!date) continue;
        const desc = m[10].replace(/\s+[+\-]\s*\d+\s*$/, '').replace(/\s+/g, ' ').trim();
        if (/^(opening|closing|previous)\s+balance/i.test(desc)) continue;
        if (!/[A-Za-z]{2}/.test(desc) || parseDateAt(desc)) continue; // a header value row, not a purchase
        const credit = /^C/i.test(m[13] || '') || m[11] === '+' || CREDIT_DESC.test(desc);
        txns.push({ d: date, m: desc.slice(0, 60), a: num(m[12]), cr: credit ? 1 : 0 });
      }
    }
    out.last4 = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || null;
    out.txns = txns;
    out.spend = txns.filter(t => !t.cr).reduce((s, t) => s + t.a, 0);
    return out;
  }

  // ---- transaction alert emails (spends since the last statement) ----
  const MERCHANT = [
    /Merchant Name:?\s*(.+?)(?=\s+(?:Axis|Transaction|Date|Available|Total|Card)\b|\s{2,}|$)/i,
    /Info:?\s*(.+?)(?=\.\s|\.$|$)/i,
    /towards\s+(.+?)\s+on\s/i,
    /\bat\s+(.+?)\s+on\s/i,
    /\bat\s+([^.]+?)(?:\.|$)/i
  ];
  function parseAlert(text) {
    const t = String(text).replace(/\s+/g, ' ');
    if (!/credit\s*card/i.test(t)) return null;
    if (!/(spent|debited|has been used|transaction of|charged|purchase of|txn of)/i.test(t)) return null;
    if (/(declined|unsuccessful|failed|one.time password|\bOTP\b)/i.test(t)) return null;
    const a = /(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(t);
    if (!a) return null;
    const c = /(?:ending(?:\s+(?:with|in))?\s*|[Xx*]{2,}\s*)(\d{4})\b/.exec(t);
    let merchant = '';
    for (const re of MERCHANT) { const m = re.exec(t); if (m && m[1].trim().length > 1 && !/^\d{1,2}:\d{2}/.test(m[1])) { merchant = m[1].trim(); break; } }
    const amt = num(a[1]);
    if (!(amt > 0)) return null;
    return { amt, last4: c ? c[1] : null, merchant: merchant.slice(0, 40) || 'Card spend' };
  }

  const CATS = [
    ['Food', /swiggy|zomato|restaurant|cafe|domino|pizza|mcdonald|kfc|starbucks|eatclub|food|dining|barbeque|biryani/i],
    ['Groceries', /blinkit|zepto|bigbasket|instamart|dmart|grofers|grocer|supermarket|reliance (fresh|smart)|more retail/i],
    ['Shopping', /amazon|flipkart|myntra|ajio|nykaa|meesho|decathlon|ikea|croma|tata ?cliq|lifestyle|shoppers/i],
    ['Travel', /irctc|uber|ola\b|rapido|makemytrip|goibibo|indigo|air ?india|vistara|cleartrip|redbus|hotel|airbnb|ixigo|yatra|metro/i],
    ['Fuel', /petrol|fuel|hpcl|bpcl|iocl|indian ?oil|bharat petroleum|shell/i],
    ['Bills', /electric|airtel|jio|vodafone|\bvi\b|broadband|recharge|bill ?pay|bbps|insurance|lic\b|gas\b|water|tata play|dth/i],
    ['Entertainment', /netflix|spotify|hotstar|prime video|bookmyshow|pvr|inox|youtube|apple\.com|google ?play|playstation|steam/i],
    ['Health', /pharma|apollo|medplus|1mg|hospital|clinic|pharmeasy|diagnos|cult\.?fit|gym/i],
    ['Fees & EMI', /\bemi\b|interest|finance charge|late fee|annual fee|gst|igst|processing fee|surcharge/i]
  ];
  function categorize(desc) { for (const [n, re] of CATS) if (re.test(desc)) return n; return 'Others'; }

  // ---- pdf.js text -> lines of cells ----
  function itemsToLines(items, p) {
    items = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const it of items) {
      const r = rows[rows.length - 1];
      if (r && Math.abs(r.y - it.y) < 3) r.items.push(it); else rows.push({ y: it.y, items: [it] });
    }
    return rows.map(r => {
      r.items.sort((a, b) => a.x - b.x);
      const cells = [];
      for (const it of r.items) {
        const last = cells[cells.length - 1];
        const gap = last ? it.x - last.x1 : 0;
        if (last && gap < Math.max(5, (it.h || 10) * 0.6)) {
          last.t += (gap > 1 && !/\s$/.test(last.t) ? ' ' : '') + it.t;
          last.x1 = Math.max(last.x1, it.x + it.w);
        } else cells.push({ t: it.t, x0: it.x, x1: it.x + it.w });
      }
      cells.forEach(c => { c.t = c.t.replace(/\s+/g, ' ').trim(); });
      return { p, y: r.y, cells: cells.filter(c => c.t) };
    }).filter(l => l.cells.length);
  }

  // Throws an error with .name === 'PasswordException' when the password is missing or wrong.
  async function pdfToLines(bytes, password) {
    const task = G.pdfjsLib.getDocument({ data: bytes.slice(), password: password || undefined, isEvalSupported: false });
    const pdf = await task.promise;
    const lines = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 40); p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const items = tc.items.filter(i => i.str && i.str.trim()).map(i => ({
        t: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height || Math.abs(i.transform[3]) || 10
      }));
      lines.push(...itemsToLines(items, p));
    }
    try { await pdf.destroy(); } catch (e) { /* ignore */ }
    return lines;
  }

  G.CL = { parseStatement, parseAlert, categorize, itemsToLines, pdfToLines, parseDateAt, parseAmtAt, lineText };
})(typeof window !== 'undefined' ? window : globalThis);
