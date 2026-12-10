// Card scan. A photo of the card is turned into text ON THIS PHONE (bundled Tesseract, no upload).
// Only the bank, card name, last 4 digits and expiry month are handed back. The full card number is
// used for one check and then dropped; the CVV is never looked for. The photo itself is not stored.
(function (G) {
  const BASE = typeof location !== 'undefined' ? new URL('vendor/tess/', location.href).href : '';

  const BANK_WORDS = [
    ['hdfc', /hdfc/i], ['icici', /icici/i], ['sbi', /sbi\s*card|\bsbi\b/i], ['axis', /axis/i], ['kotak', /kotak/i], ['idfc', /idfc/i],
    ['indusind', /indusind/i], ['yes', /yes\s*bank/i], ['rbl', /\brbl\b/i], ['au', /au\s*(small|bank)/i], ['hsbc', /hsbc/i],
    ['sc', /standard\s*chartered/i], ['amex', /american\s*express|\bamex\b/i], ['bob', /bobcard|bank\s*of\s*baroda/i], ['federal', /federal/i],
    ['onecard', /onecard|one\s*card/i], ['citi', /\bciti/i], ['pnb', /punjab\s*national|\bpnb\b/i], ['canara', /canara/i],
    ['union', /union\s*bank/i], ['idbi', /idbi/i], ['dbs', /\bdbs\b/i]
  ];
  // Common Indian card product words. A guess only: the form stays editable.
  const PRODUCT = /\b(regalia|millennia|infinia|diners(?:\s*club)?|moneyback|money\s*back|tata\s*neu|swiggy|pixel|marriott|biz\w*|sapphiro|rubyx|coral|emeralde|amazon\s*pay|makemytrip|hpcl|manchester\s*united|simplyclick|simplysave|cashback|elite|prime|aurum|pulse|bpcl|irctc|vistara|magnus|atlas|ace|flipkart|myzone|my\s*zone|neo|privilege|reserve|select|horizon|airtel|indianoil|samsung|zenith|altura|lit|vetta|league|811|myntra|zen|white|mojo|wealth|classic|power|ashva|mayura|millennia|legend|pinnacle|tiger|eazydiner|nexxt|platinum\s*aura|shoprite|world\s*safari|icon|play|paisa|insignia|marquee|kiwi|uni|scapia|slice|eterna|premier|tribe|varunah|snapdeal|platinum|signature|titanium|gold|black|world|infinite|rupay)\b/gi;

  function luhn(d) {
    let s = 0, alt = false;
    for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; }
    return s % 10 === 0;
  }

  function parseCardText(text) {
    const flat = String(text || '').replace(/[|]/g, ' ').replace(/\s+/g, ' ');
    const out = { bank: null, variant: '', last4: null, expiry: '', sure: false };

    // card number: 15-16 digits that pass the card checksum; keep only the last 4
    const runs = flat.match(/\d(?:[ \-]?\d){12,18}/g) || [];
    for (const r of runs) {
      const d = r.replace(/\D/g, '');
      if ((d.length === 16 || d.length === 15) && luhn(d)) { out.last4 = d.slice(-4); out.sure = true; break; }
    }
    if (!out.last4) {   // masked card ("XXXX 1234") or a number the reader got partly wrong
      const m = /[Xx*•]{2,}[ \-]?(\d{4})\b/.exec(flat) || /\b\d{4}[ \-]\d{4}[ \-]\d{4}[ \-](\d{4})\b/.exec(flat);
      if (m) out.last4 = m[1];
    }

    for (const [key, re] of BANK_WORDS) if (re.test(flat)) { out.bank = key; break; }

    // expiry: the latest MM/YY on the card (a card may also print "valid from")
    let best = -1, em;
    const er = /\b(0[1-9]|1[0-2])\s?[\/\-]\s?(\d{2})\b/g;
    while ((em = er.exec(flat))) { const v = +em[2] * 12 + +em[1]; if (v > best) { best = v; out.expiry = em[1] + '/' + em[2]; } }

    const seen = [];
    let pm; PRODUCT.lastIndex = 0;
    while ((pm = PRODUCT.exec(flat))) { const w = pm[1].replace(/\s+/g, ' '); if (!seen.some(x => x.toLowerCase() === w.toLowerCase())) seen.push(w); }
    out.variant = seen.slice(0, 3).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    return out;
  }

  let loading = null;
  function loadLib() {
    if (G.Tesseract) return Promise.resolve();
    if (!loading) loading = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = BASE + 'tesseract.min.js';
      s.onload = res; s.onerror = () => { loading = null; rej(new Error('The text reader could not be loaded')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  async function toCanvas(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
  async function scanCard(file, onProgress) {
    await loadLib();
    const canvas = await toCanvas(file);
    const worker = await G.Tesseract.createWorker('eng', 1, {
      workerPath: BASE + 'worker.min.js', corePath: BASE.replace(/\/$/, ''), langPath: BASE.replace(/\/$/, ''), workerBlobURL: false, gzip: true,
      logger: m => { if (onProgress && m.status === 'recognizing text') onProgress(m.progress); }
    });
    try { const r = await worker.recognize(canvas); return parseCardText(r.data.text); }
    finally { try { await worker.terminate(); } catch (e) { /* ignore */ } canvas.width = canvas.height = 0; }
  }
  G.CardScan = { scanCard, parseCardText };
})(typeof window !== 'undefined' ? window : globalThis);
