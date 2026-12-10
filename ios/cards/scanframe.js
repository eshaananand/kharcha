// Runs inside scanframe.html. Receives a photo from the Cards page, reads the text on this device
// (PaddleOCR models bundled in vendor/paddle, run by ONNX Runtime) and sends back only the text lines.
(function () {
  const BASE = new URL('vendor/paddle/', location.href).href;
  let ocr = null;
  const reply = (id, msg) => parent.postMessage(Object.assign({ cardscan: id }, msg), location.origin);
  addEventListener('message', async e => {
    if (e.origin !== location.origin || e.source !== parent || !e.data || !e.data.cardscan || !e.data.blob) return;
    const id = e.data.cardscan;
    let url = null;
    try {
      if (!ocr) ocr = await self.PaddleOcr.create(BASE);
      url = URL.createObjectURL(e.data.blob);
      const res = await ocr.detect(url);
      const lines = Array.isArray(res) ? res : (res && res.texts) || [];
      reply(id, { lines: lines.map(l => ({ text: String(l.text || ''), mean: +l.mean || 0 })) });
    } catch (err) { reply(id, { error: String((err && err.message) || err) }); }
    finally { if (url) URL.revokeObjectURL(url); }
  });
  parent.postMessage({ cardscan: 'ready' }, location.origin);
})();
