// Locked card details (full number, CVV, name on card). Stored ONLY in this browser's storage on this
// device, always encrypted with AES-256-GCM. Nothing here is ever sent anywhere.
//
// One random vault key encrypts every card's details. That key is itself stored only in wrapped form:
//   - always under a key derived from your passcode (PBKDF2-SHA256, 600,000 rounds), and
//   - optionally under a key that only Face ID / Touch ID can produce (a passkey with the WebAuthn PRF
//     extension). Without your face or the passcode the stored data cannot be decrypted.
// The unwrapped key lives in memory only while the details are on screen.
//
// Adding a card must not need an unlock, so the vault also has a "drop box": a public key stored in the
// open, whose private half is encrypted under the vault key. New details are encrypted with the public
// key (anyone can put in, only an unlock can take out) and moved under the vault key on first view.
(function (G) {
  const KEY = 'cardlens_vault', ITER = 600000;
  const subtle = G.crypto.subtle;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const rand = n => G.crypto.getRandomValues(new Uint8Array(n));
  const b64 = u => { let s = ''; u = new Uint8Array(u); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  const load = () => { try { return JSON.parse(G.localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } };
  const store = v => G.localStorage.setItem(KEY, JSON.stringify(v));

  async function seal(key, bytes) { const iv = rand(12); return { iv: b64(iv), ct: b64(await subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)) }; }
  async function open(key, box) { return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct))); }
  const aesKey = raw => subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

  async function passKey(passcode, salt, iter) {
    const base = await subtle.importKey('raw', enc.encode(passcode), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function prfKey(secret) {
    const base = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('kharcha-cards-vault-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  // Asks the device for Face ID / Touch ID and returns the 32-byte secret only that passkey can produce.
  async function faceSecret(credId, salt) {
    const a = await G.navigator.credentials.get({ publicKey: {
      challenge: rand(32), allowCredentials: [{ type: 'public-key', id: credId }], userVerification: 'required',
      extensions: { prf: { eval: { first: salt } } }
    } });
    const r = a.getClientExtensionResults();
    const out = r && r.prf && r.prf.results && r.prf.results.first;
    if (!out) throw new Error('This device did not return a Face ID key');
    return new Uint8Array(out);
  }

  const RSA = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  async function makeDropBox(v, key) {
    const pair = await subtle.generateKey(RSA, true, ['encrypt', 'decrypt']);
    v.pub = await subtle.exportKey('jwk', pair.publicKey);
    v.priv = await seal(key, new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey)));
    v.inbox = v.inbox || {};
  }

  const Vault = {
    exists() { return !!load(); },
    hasFaceId() { const v = load(); return !!(v && v.prf); },
    has(cardId) { const v = load(); return !!(v && ((v.items && v.items[cardId]) || (v.inbox && v.inbox[cardId]))); },
    canAddLocked() { const v = load(); return !!(v && v.pub); },
    // Saves details for a card without unlocking: encrypted with the public key, readable only after an unlock.
    async addLocked(cardId, obj) {
      const v = load(); if (!v || !v.pub) throw new Error('Not set up');
      const pub = await subtle.importKey('jwk', v.pub, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
      v.inbox = v.inbox || {};
      v.inbox[cardId] = b64(await subtle.encrypt({ name: 'RSA-OAEP' }, pub, enc.encode(JSON.stringify(obj))));
      delete v.items[cardId];
      store(v);
    },
    // Older vaults have no drop box yet; make one the first time they are unlocked.
    async ensureDropBox(key) { const v = load(); if (v && !v.pub) { await makeDropBox(v, key); store(v); } },
    faceIdPossible() { return !!(G.PublicKeyCredential && G.navigator && G.navigator.credentials); },

    // First-time setup. Returns { key, raw } where raw (the vault key bytes) is only for enableFaceId right after.
    async setup(passcode) {
      if (load()) throw new Error('Already set up');
      const raw = rand(32), salt = rand(16);
      const v = { v: 1, pin: Object.assign({ salt: b64(salt), iter: ITER }, await seal(await passKey(passcode, salt, ITER), raw)), prf: null, items: {} };
      const key = await aesKey(raw);
      await makeDropBox(v, key);
      store(v);
      return { key, raw };
    },
    async unlockWithPasscode(passcode, wantRaw) {
      const v = load(); if (!v) throw new Error('Not set up');
      let raw;
      try { raw = await open(await passKey(passcode, unb64(v.pin.salt), v.pin.iter), v.pin); }
      catch (e) { throw new Error('Wrong passcode'); }
      const key = await aesKey(raw);
      if (wantRaw) return { key, raw };
      raw.fill(0);
      return { key };
    },
    async unlockWithFaceId() {
      const v = load(); if (!v || !v.prf) throw new Error('Face ID is not set up');
      const secret = await faceSecret(unb64(v.prf.credId), unb64(v.prf.salt));
      let raw;
      try { raw = await open(await prfKey(secret), v.prf); }
      catch (e) { throw new Error('Face ID worked but its key did not match. Use your passcode.'); }
      finally { secret.fill(0); }
      const key = await aesKey(raw); raw.fill(0);
      return { key };
    },
    // Creates a passkey on this device and wraps the vault key under it. Verifies it by unlocking once.
    async enableFaceId(raw) {
      const v = load(); if (!v) throw new Error('Not set up');
      const cred = await G.navigator.credentials.create({ publicKey: {
        challenge: rand(32), rp: { name: 'Kharcha Cards' },
        user: { id: rand(16), name: 'Kharcha card details', displayName: 'Kharcha card details' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        extensions: { prf: {} }
      } });
      const ext = cred.getClientExtensionResults();
      if (!ext || !ext.prf || !ext.prf.enabled) throw new Error('This iPhone or iOS version cannot use Face ID as a key here');
      const credId = new Uint8Array(cred.rawId), salt = rand(32);
      const secret = await faceSecret(credId, salt);
      const box = await seal(await prfKey(secret), raw); secret.fill(0);
      // prove a second Face ID gives the same key before relying on it
      const again = await faceSecret(credId, salt);
      try { await open(await prfKey(again), box); } catch (e) { throw new Error('Face ID gave a different key the second time, so it was not turned on'); } finally { again.fill(0); }
      v.prf = Object.assign({ credId: b64(credId), salt: b64(salt) }, box);
      store(v);
    },
    disableFaceId() { const v = load(); if (v) { v.prf = null; store(v); } },

    async put(key, cardId, obj) { const v = load(); v.items[cardId] = await seal(key, enc.encode(JSON.stringify(obj))); if (v.inbox) delete v.inbox[cardId]; store(v); },
    async get(key, cardId) {
      const v = load(); if (!v) return null;
      if (v.inbox && v.inbox[cardId]) {   // move it out of the drop box and under the vault key
        const priv = await subtle.importKey('pkcs8', await open(key, v.priv), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
        const obj = JSON.parse(dec.decode(await subtle.decrypt({ name: 'RSA-OAEP' }, priv, unb64(v.inbox[cardId]))));
        await Vault.put(key, cardId, obj);
        return obj;
      }
      if (!v.items[cardId]) return null;
      return JSON.parse(dec.decode(await open(key, v.items[cardId])));
    },
    remove(cardId) { const v = load(); if (!v) return; if (v.items[cardId] || (v.inbox && v.inbox[cardId])) { delete v.items[cardId]; if (v.inbox) delete v.inbox[cardId]; store(v); } },
    wipe() { G.localStorage.removeItem(KEY); }
  };
  G.Vault = Vault;
})(typeof window !== 'undefined' ? window : globalThis);
