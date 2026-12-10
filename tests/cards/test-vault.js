// node tests/cards/test-vault.js — encryption checks for the locked card details (passcode path).
const assert = require('assert');
const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
require('../../ios/cards/vault.js');
const V = globalThis.Vault;
(async () => {
  assert.strictEqual(V.exists(), false);
  const { key } = await V.setup('correct horse 42');
  await V.put(key, 'hdfc:1111', { number: '4111111111111111', cvv: '123', name: 'SAMPLE NAME' });
  const stored = mem.cardlens_vault;
  assert.ok(!stored.includes('4111111111111111') && !stored.includes('SAMPLE') && !stored.includes('"123"'), 'stored data must be encrypted');
  assert.ok(V.has('hdfc:1111') && !V.has('icici:2222'));
  await assert.rejects(V.unlockWithPasscode('wrong passcode'), /Wrong passcode/);
  const again = await V.unlockWithPasscode('correct horse 42');
  assert.deepStrictEqual(await V.get(again.key, 'hdfc:1111'), { number: '4111111111111111', cvv: '123', name: 'SAMPLE NAME' });
  // tampering with the stored ciphertext is detected
  const v = JSON.parse(mem.cardlens_vault); const ct = Buffer.from(v.items['hdfc:1111'].ct, 'base64'); ct[0] ^= 1; v.items['hdfc:1111'].ct = ct.toString('base64'); mem.cardlens_vault = JSON.stringify(v);
  await assert.rejects(V.get(again.key, 'hdfc:1111'));
  V.remove('hdfc:1111'); assert.strictEqual(V.has('hdfc:1111'), false);
  // drop box: add without unlocking, read only after unlocking
  assert.ok(V.canAddLocked());
  await V.addLocked('axis:0004', { number: '5500000000000004', cvv: '987', name: '' });
  assert.ok(V.has('axis:0004'));
  assert.ok(!mem.cardlens_vault.includes('5500000000000004') && !mem.cardlens_vault.includes('"987"'), 'drop box must be encrypted');
  const k2 = (await V.unlockWithPasscode('correct horse 42')).key;
  assert.deepStrictEqual(await V.get(k2, 'axis:0004'), { number: '5500000000000004', cvv: '987', name: '' });
  assert.deepStrictEqual(await V.get(k2, 'axis:0004'), { number: '5500000000000004', cvv: '987', name: '' });
  assert.ok(!JSON.parse(mem.cardlens_vault).inbox['axis:0004'], 'moved out of the drop box');
  // an older vault without a drop box gets one on unlock
  const old = JSON.parse(mem.cardlens_vault); delete old.pub; delete old.priv; delete old.inbox; mem.cardlens_vault = JSON.stringify(old);
  assert.ok(!V.canAddLocked()); await V.ensureDropBox(k2); assert.ok(V.canAddLocked());
  V.wipe(); assert.strictEqual(V.exists(), false);
  console.log('vault checks passed');
})().catch(e => { console.error(e); process.exit(1); });
