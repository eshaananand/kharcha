// node dev/test.js — parser checks against synthetic layouts (not real bank statements).
require('../../ios/cards/banks.js'); require('../../ios/cards/parse.js');
const assert = require('assert');
const { parseStatement, parseAlert, itemsToLines, categorize } = globalThis.CL;

// helper: build pdf-like items from rows of [x, text]
function page(rows) {
  const items = []; let y = 800;
  for (const r of rows) { for (const [x, t] of r) items.push({ t, x, y, w: t.length * 5, h: 10 }); y -= 14; }
  return itemsToLines(items, 1);
}

// Layout A: label row, values underneath (HDFC-like)
let s = parseStatement(page([
  [[40, 'Card No: 4375 XXXX XXXX 1234']],
  [[40, 'Statement Date'], [200, 'Payment Due Date'], [350, 'Total Dues'], [470, 'Minimum Amount Due']],
  [[40, '18/11/2026'], [200, '08/12/2026'], [350, 'C45,230.50'], [470, 'C2,270.00']],
  [[40, 'Credit Limit'], [200, 'Available Credit Limit'], [400, 'Available Cash Limit']],
  [[40, '3,00,000'], [200, '2,54,769'], [400, '1,20,000']],
  [[40, '25/10/2026| 19:42'], [150, 'SWIGGY BANGALORE'], [380, '+ 5'], [470, 'C 1,234.00']],
  [[40, '02/11/2026'], [150, 'PAYMENT RECEIVED THANK YOU'], [470, '20,000.00 Cr']],
  [[40, '05/11/2026'], [150, 'AMAZON PAY INDIA'], [470, '2,499.00']],
  [[40, 'Reward Points Balance'], [200, '4,520']]
]));
assert.strictEqual(s.last4, '1234');
assert.strictEqual(s.stmtDate, '2026-11-18');
assert.strictEqual(s.dueDate, '2026-12-08');
assert.strictEqual(s.totalDue, 45230.5);
assert.strictEqual(s.minDue, 2270);
assert.strictEqual(s.limit, 300000);
assert.strictEqual(s.available, 254769);
assert.strictEqual(s.points, 4520);
assert.strictEqual(s.txns.length, 3);
assert.deepStrictEqual(s.txns[0], { d: '2026-10-25', m: 'SWIGGY BANGALORE', a: 1234, cr: 0 });
assert.strictEqual(s.txns[1].cr, 1);
assert.strictEqual(s.spend, 3733);

// Layout B: "label : value" on one line, text-month dates (ICICI/SBI-like)
s = parseStatement(page([
  [[40, 'Credit Card Number'], [220, 'XXXX XXXX XXXX 9876']],
  [[40, 'Statement period : 16 Oct 2026 to 15 Nov 2026']],
  [[40, 'Total Amount Due'], [220, '₹ 12,345.67']],
  [[40, 'Minimum Amount Due : Rs. 620.00']],
  [[40, 'Payment Due Date'], [220, 'December 03, 2026']],
  [[40, 'Total Credit Limit'], [220, 'Rs 1,50,000.00'], [330, 'Available Credit Limit'], [500, 'Rs 1,37,654.33']],
  [[40, '20-Oct-26'], [130, 'UBER INDIA SYSTEMS'], [470, '345.00 D']],
  [[40, '01 Nov 2026'], [130, 'REFUND FLIPKART'], [470, '999.00 C']]
]));
assert.strictEqual(s.last4, '9876');
assert.strictEqual(s.stmtDate, '2026-11-15');
assert.strictEqual(s.totalDue, 12345.67);
assert.strictEqual(s.minDue, 620);
assert.strictEqual(s.dueDate, '2026-12-03');
assert.strictEqual(s.limit, 150000);
assert.strictEqual(s.available, 137654.33);
assert.strictEqual(s.txns.length, 2);
assert.strictEqual(s.txns[0].d, '2026-10-20');
assert.strictEqual(s.txns[1].cr, 1);

// Alerts
let a = parseAlert('Rs.1,234.00 is debited from your HDFC Bank Credit Card ending 1234 towards ZOMATO LTD on 01 Dec, 2026 at 12:00:00.');
assert.deepStrictEqual(a, { amt: 1234, last4: '1234', merchant: 'ZOMATO LTD' });
a = parseAlert('Your ICICI Bank Credit Card XX9876 has been used for a transaction of INR 560.50 on Dec 01, 2026 at 12:00:00. Info: BLINKIT. The Available Credit Limit is INR 1,00,000.');
assert.deepStrictEqual(a, { amt: 560.5, last4: '9876', merchant: 'BLINKIT' });
a = parseAlert('Rs.899.00 spent on your SBI Credit Card ending 4321 at NETFLIX on 01/12/26. Trxn. not done by you? Report at link');
assert.deepStrictEqual(a, { amt: 899, last4: '4321', merchant: 'NETFLIX' });
assert.strictEqual(parseAlert('OTP for transaction of Rs. 500 on your Credit Card ending 1234 is 123456'), null);
assert.strictEqual(parseAlert('Your Credit Card statement is ready. Total due Rs. 5000'), null);

assert.strictEqual(categorize('SWIGGY BANGALORE'), 'Food');
assert.strictEqual(globalThis.bankOf('HDFC Bank <alerts@hdfcbank.net>').key, 'hdfc');
assert.strictEqual(globalThis.bankOf('alerts@axis.bank.in').key, 'axis');
assert.strictEqual(globalThis.bankOf('"HDFC Bank" <promo@random-shop.com>'), null);
console.log('all parser checks passed');

// Card scan text reading (the photo-to-text step is the Tesseract library; this checks what we keep)
require('../../ios/cards/scan.js');
const { parseCardText } = globalThis.CardScan;
let c = parseCardText('HDFC BANK\nRegalia Gold\n4111 1111 1111 1111\nVALID FROM 08/24 VALID THRU 08/29\nESHAAN A\nVISA Signature');
assert.strictEqual(c.bank, 'hdfc'); assert.strictEqual(c.last4, '1111'); assert.strictEqual(c.sure, true);
assert.strictEqual(c.expiry, '08/29'); assert.ok(/Regalia Gold/.test(c.variant));
assert.ok(!JSON.stringify(c).includes('4111 1111') && !JSON.stringify(c).includes('41111111'), 'full number must not be returned');
c = parseCardText('ICICI Bank Sapphiro XXXX XXXX XXXX 9876');
assert.strictEqual(c.bank, 'icici'); assert.strictEqual(c.last4, '9876'); assert.strictEqual(c.sure, false);
c = parseCardText('some shop receipt 1234 5678');
assert.strictEqual(c.bank, null); assert.strictEqual(c.last4, null);
console.log('card scan checks passed');

// scan: reader mistakes and a number glued to other digits
const { findNumber } = globalThis.CardScan;
assert.strictEqual(findNumber(['4111 1111 1111 1111']), '4111111111111111');
assert.strictEqual(findNumber(['4lll llll llll llll', '4111 1111 1111 1111']), '4111111111111111');
assert.strictEqual(findNumber(['5500 0000 0000 OOO4']), '5500000000000004');
assert.strictEqual(findNumber(['4111\n1111\n1111\n1111\n08/29']), '4111111111111111');
assert.strictEqual(findNumber(['hello world 1234 5678']), null);
c = parseCardText('AXIS BANK Magnus', ['4111 1111 1111 1111 12/30']);
assert.strictEqual(c.last4, '1111'); assert.strictEqual(c.expiry, '12/30'); assert.strictEqual(c.bank, 'axis');
console.log('scan number checks passed');
