// Verificación pública de una constancia de visita: destino del QR. Sin usuario; solo lectura.
const express = require('express');
const { verificar } = require('../services/verificacionConstancia');
const router = express.Router();
router.get('/:codigo', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  try {
    const v = await verificar(req.params.codigo);
    if (!v) return res.status(404).json({ error: 'No hay ninguna constancia con ese código' });
    res.json(v);
  } catch (e) { console.error('[QR CONSTANCIA]', e.message); res.status(500).json({ error: 'No se pudo verificar. Probá de nuevo.' }); }
});
module.exports = router;
