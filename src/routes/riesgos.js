// Peligros del establecimiento para la constancia de visita (ver
// services/riesgosService.js). La tablet guarda la respuesta para usarla sin señal.
const router = require('express').Router();
const db = require('../db');
const { auth } = require('../middleware/auth');
const crm = require('../services/crmService');
const riesgos = require('../services/riesgosService');

// GET /api/riesgos/destinos/:id/peligros
router.get('/destinos/:id/peligros', auth, async (req, res) => {
  try {
    const { rows: [d] } = await db.query(
      'SELECT crm_establecimiento_id FROM public.destinos_externos WHERE empleador_id = $1 AND id = $2',
      [req.user.empleadorId, req.params.id]);
    if (!d) return res.status(404).json({ error: 'Establecimiento no encontrado' });
    if (!d.crm_establecimiento_id) return res.json({ fuente: 'SIN_VINCULO', analisis: null, etapas: [] });
    const datos = await crm.establecimientos();
    const est = (datos.establecimientos || []).find(e => e.id === d.crm_establecimiento_id);
    const codigos = (est?.actividades || []).map(a => a.codigo).filter(Boolean);
    const r = await riesgos.peligrosEstablecimiento(d.crm_establecimiento_id, codigos);
    res.json({ ...r, generadoEn: new Date().toISOString() });
  } catch (err) {
    console.error('[RIESGOS]', err.message);
    res.status(502).json({ error: 'No se pudo consultar EXIT Riesgos. Probá de nuevo en un rato.' });
  }
});

module.exports = router;
