// Gmail access, read-only, straight from the browser. No server: the token and every email stay on this device.
// Uses Google's OAuth redirect flow (works inside an iPhone home-screen app, where popups do not).
(function (G) {
  const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
  const API = 'https://gmail.googleapis.com/gmail/v1/users/me/';
  const TOK = 'cl_tok', STATE = 'cl_oauth_state';

  const Gmail = {
    redirectUri() { return location.origin + location.pathname; },
    token() {
      try { const t = JSON.parse(localStorage.getItem(TOK) || 'null'); return t && t.exp > Date.now() + 60000 ? t.v : null; }
      catch (e) { return null; }
    },
    connected() { return !!this.token(); },
    disconnect() { localStorage.removeItem(TOK); },
    connect(clientId) {
      const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(STATE, state);
      location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
        client_id: clientId, redirect_uri: this.redirectUri(), response_type: 'token', scope: SCOPE, state
      });
    },
    // Call once on page load. Returns null (nothing to do), {ok:true} or {error}.
    handleRedirect() {
      const h = location.hash || '';
      if (!/access_token=|error=/.test(h)) return null;
      const p = new URLSearchParams(h.slice(1));
      history.replaceState(null, '', location.pathname + location.search);
      const st = localStorage.getItem(STATE);
      localStorage.removeItem(STATE);
      if (p.get('error')) return { error: p.get('error') };
      if (!st || p.get('state') !== st) return { error: 'state_mismatch' };
      localStorage.setItem(TOK, JSON.stringify({ v: p.get('access_token'), exp: Date.now() + (+p.get('expires_in') || 3600) * 1000 }));
      return { ok: true };
    },
    async api(path, params) {
      const tok = this.token();
      if (!tok) throw new Error('NOT_CONNECTED');
      const qs = params ? '?' + new URLSearchParams(params) : '';
      const r = await fetch(API + path + qs, { headers: { Authorization: 'Bearer ' + tok } });
      if (r.status === 401) { this.disconnect(); throw new Error('NOT_CONNECTED'); }
      if (!r.ok) throw new Error('Gmail error ' + r.status + ': ' + (await r.text()).slice(0, 160));
      return r.json();
    },
    async search(q, max) {
      max = max || 50;
      const ids = []; let pageToken;
      do {
        const params = { q, maxResults: String(Math.min(100, max - ids.length)) };
        if (pageToken) params.pageToken = pageToken;
        const r = await this.api('messages', params);
        (r.messages || []).forEach(m => ids.push(m.id));
        pageToken = r.nextPageToken;
      } while (pageToken && ids.length < max);
      return ids;
    },
    get(id) { return this.api('messages/' + id, { format: 'full' }); },
    meta(id) { return this.api('messages/' + id, [['format', 'metadata'], ['metadataHeaders', 'From'], ['metadataHeaders', 'Subject']]); },
    async attachment(msgId, attId) {
      const r = await this.api('messages/' + msgId + '/attachments/' + attId);
      return b64bytes(r.data);
    },
    header(msg, name) {
      const h = ((msg.payload || {}).headers || []).find(x => x.name.toLowerCase() === name.toLowerCase());
      return h ? h.value : '';
    },
    pdfParts(msg) {
      const out = [];
      (function walk(p) {
        if (!p) return;
        if (p.filename && /\.pdf$/i.test(p.filename) && p.body && p.body.attachmentId) out.push({ name: p.filename, attId: p.body.attachmentId });
        (p.parts || []).forEach(walk);
      })(msg.payload);
      return out;
    },
    bodyText(msg) {
      let plain = '', html = '';
      (function walk(p) {
        if (!p) return;
        if (p.body && p.body.data && !p.filename) {
          const t = new TextDecoder().decode(b64bytes(p.body.data));
          if (p.mimeType === 'text/plain') plain += t + '\n'; else if (p.mimeType === 'text/html') html += t;
        }
        (p.parts || []).forEach(walk);
      })(msg.payload);
      if (html) return htmlText(html);   // bank mails are HTML-first; the plain part is often a stub
      return plain;
    }
  };

  function b64bytes(s) {
    const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // DOMParser documents are inert: no scripts run and no images load.
  function htmlText(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('style,script,head').forEach(n => n.remove());
    return (doc.body ? doc.body.textContent : '').replace(/\s+/g, ' ').trim();
  }
  Gmail.htmlText = htmlText;
  G.Gmail = Gmail;
})(window);
