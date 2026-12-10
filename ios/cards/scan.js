// Card scan. A photo of the card is turned into text ON THIS PHONE (bundled PaddleOCR models, no upload).
// Only the bank, card name, last 4 digits and expiry month are handed back. The full card number is
// used for one check and then dropped; the CVV is never looked for. The photo itself is not stored.
(function (G) {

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

  // Letters the reader often gives back in place of digits on a card
  const FIX = { O: '0', o: '0', D: '0', Q: '0', I: '1', l: '1', '|': '1', i: '1', Z: '2', z: '2', S: '5', s: '5', B: '8', G: '6', b: '6' };
  // Looks through one or more readings of the card for a 15/16-digit number that passes the card checksum.
  function findNumber(texts) {
    for (const t of [].concat(texts)) {
      const flat = String(t || '').replace(/\s+/g, ' ');
      const runs = flat.match(/[0-9OoDQIli|ZzSsBGb](?:[ .\-]{0,2}[0-9OoDQIli|ZzSsBGb]){11,24}/g) || [];
      for (const r of runs) {
        if ((r.match(/\d/g) || []).length < 10) continue;          // mostly real digits, not a word
        const d = r.replace(/[ .\-]/g, '').replace(/[^0-9]/g, c => FIX[c] || '');
        if ((d.length === 16 || d.length === 15) && luhn(d)) return d;
        for (const n of [16, 15]) for (let i = 0; i + n <= d.length && d.length <= 24; i++) {   // number glued to other digits
          const w = d.slice(i, i + n);
          if (/^[2-6]/.test(w) && luhn(w)) return w;
        }
      }
    }
    return null;
  }

  function parseCardText(text, more) {
    const flat = String(text || '').replace(/[|]/g, ' ').replace(/\s+/g, ' ');
    const out = { bank: null, variant: '', last4: null, expiry: '', sure: false };

    const full = findNumber([text].concat(more || []));
    if (full) { out.last4 = full.slice(-4); out.sure = true; }
    if (!out.last4) {   // masked card ("XXXX 1234") or a number the reader got partly wrong
      const all = [flat].concat((more || []).map(t => String(t || '').replace(/\s+/g, ' ')));
      for (const f of all) {
        const m = /[Xx*•]{2,}[ \-]?(\d{4})\b/.exec(f) || /\b\d{4}[ \-]\d{4}[ \-]\d{4}[ \-](\d{4})\b/.exec(f);
        if (m) { out.last4 = m[1]; break; }
      }
    }

    for (const [key, re] of BANK_WORDS) if (re.test(flat)) { out.bank = key; break; }

    // expiry: the latest MM/YY on the card (a card may also print "valid from")
    let best = -1, em;
    const er = /\b(0[1-9]|1[0-2])\s?[\/\-]\s?(\d{2})\b/g;
    const expSrc = [flat].concat(more || []).join(' ').replace(/\s+/g, ' ');
    while ((em = er.exec(expSrc))) { const v = +em[2] * 12 + +em[1]; if (v > best) { best = v; out.expiry = em[1] + '/' + em[2]; } }

    const seen = [];
    let pm; PRODUCT.lastIndex = 0;
    while ((pm = PRODUCT.exec(flat))) { const w = pm[1].replace(/\s+/g, ' '); if (!seen.some(x => x.toLowerCase() === w.toLowerCase())) seen.push(w); }
    out.variant = seen.slice(0, 3).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    return out;
  }

  async function toBlob(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
      c.width = c.height = 0;
      if (!blob) throw new Error('The photo could not be opened');
      return blob;
    } finally { URL.revokeObjectURL(url); }
  }
  // The reader lives in a hidden page of its own (scanframe.html); it is removed again after each scan.
  function readLines(blob) {
    return new Promise((resolve, reject) => {
      const id = 's' + Date.now() + Math.random().toString(36).slice(2);
      const frame = document.createElement('iframe');
      frame.hidden = true; frame.setAttribute('aria-hidden', 'true'); frame.src = 'scanframe.html';
      const done = (fn, v) => { clearTimeout(timer); removeEventListener('message', onMsg); frame.remove(); fn(v); };
      const timer = setTimeout(() => done(reject, new Error('The card reader took too long')), 90000);
      function onMsg(e) {
        if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return;
        if (e.data.cardscan === 'ready') frame.contentWindow.postMessage({ cardscan: id, blob }, location.origin);
        else if (e.data.cardscan === id) e.data.error ? done(reject, new Error(e.data.error)) : done(resolve, e.data.lines || []);
      }
      addEventListener('message', onMsg);
      frame.onerror = () => done(reject, new Error('The card reader could not be loaded'));
      document.body.appendChild(frame);
    });
  }
  // opts.full: also hand back the whole card number (only used by the locked details form, which encrypts it).
  async function scanCard(file, onProgress, opts) {
    const blob = await toBlob(file);
    const lines = (await readLines(blob)).filter(l => l.text && l.mean > 0.5).map(l => l.text);
    const text = lines.join('\n');
    const out = parseCardText(text);
    if (opts && opts.full) { const num = findNumber([text]); if (num) out.number = num; }
    return out;
  }
  G.CardScan = { scanCard, parseCardText, findNumber };
})(typeof window !== 'undefined' ? window : globalThis);
