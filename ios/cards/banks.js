// Bank registry. Banks are recognised by the sender's email DOMAIN (not display name),
// using loose patterns because Indian banks are moving to *.bank.in addresses.
(function (G) {
  const BANKS = [
    { key: 'hdfc', name: 'HDFC Bank', re: /hdfc/, color: '#1d4f91' },
    { key: 'icici', name: 'ICICI Bank', re: /icici/, color: '#b5451b' },
    { key: 'sbi', name: 'SBI Card', re: /sbicard|(^|\.)sbi\./, color: '#1a6fb5' },
    { key: 'axis', name: 'Axis Bank', re: /axis/, color: '#8d1b4d' },
    { key: 'kotak', name: 'Kotak', re: /kotak/, color: '#c8102e' },
    { key: 'idfc', name: 'IDFC FIRST', re: /idfc/, color: '#9c1d26' },
    { key: 'indusind', name: 'IndusInd', re: /indusind/, color: '#7a2a1d' },
    { key: 'yes', name: 'YES Bank', re: /yesbank|(^|\.)yes\.bank/, color: '#0b57a4' },
    { key: 'rbl', name: 'RBL Bank', re: /rbl/, color: '#21409a' },
    { key: 'au', name: 'AU Bank', re: /aubank|(^|\.)au\.bank/, color: '#6d2077' },
    { key: 'hsbc', name: 'HSBC', re: /hsbc/, color: '#b8001c' },
    { key: 'sc', name: 'Standard Chartered', re: /(^|\.)sc\.com|standardchartered/, color: '#0473ea' },
    { key: 'amex', name: 'American Express', re: /americanexpress|aexp\.com/, color: '#016fd0' },
    { key: 'bob', name: 'BOBCARD', re: /bobcard|bobfinancial/, color: '#f26522' },
    { key: 'federal', name: 'Federal Bank', re: /federal/, color: '#004a8f' },
    { key: 'onecard', name: 'OneCard', re: /onecard/, color: '#333333' },
    { key: 'citi', name: 'Citi', re: /citi(bank)?\./, color: '#003b70' },
    { key: 'pnb', name: 'PNB', re: /pnb/, color: '#a20a3a' },
    { key: 'canara', name: 'Canara Bank', re: /canara/, color: '#0091d5' },
    { key: 'union', name: 'Union Bank', re: /unionbank/, color: '#d6002a' },
    { key: 'idbi', name: 'IDBI Bank', re: /idbi/, color: '#00836c' },
    { key: 'dbs', name: 'DBS', re: /(^|\.)dbs\./, color: '#e1251b' },
    { key: 'other', name: 'Other', re: /^$/, color: '#666666' }
  ];
  function bankOf(from) {
    const m = /<([^>]+)>/.exec(from || '');
    const addr = (m ? m[1] : from || '').trim().toLowerCase();
    const dom = addr.split('@')[1] || '';
    if (!dom) return null;
    return BANKS.find(b => b.re.test(dom)) || null;
  }
  const bankByKey = k => BANKS.find(b => b.key === k) || BANKS[BANKS.length - 1];
  G.BANKS = BANKS; G.bankOf = bankOf; G.bankByKey = bankByKey;
})(typeof window !== 'undefined' ? window : globalThis);
