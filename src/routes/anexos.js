// Anexos de la constancia de visita (22/12/2026): fotos de planillas en papel
// firmadas que no son de capacitación (entrega de EPP, permisos de trabajo,
// registros de inspección…). Van al final del PDF de la constancia, una hoja
// por página. El anexo se identifica con un id que genera la tablet, así se
// puede armar sin señal antes de que la constancia tenga número.
const router = require('express').Router();
const db     = require('../db');
const { auth } = require('../middleware/auth');

const ID_RE = /^[A-Za-z0-9:_-]{1,100}$/;
const FOTO_RE = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/;

const tabla = db.query(`CREATE TABLE IF NOT EXISTS public.anexo_hojas (
  id SERIAL PRIMARY KEY,
  empleador_id INTEGER NOT NULL,
  anexo_id TEXT NOT NULL,
  envio_id TEXT NOT NULL,
  orden INTEGER NOT NULL,
  foto TEXT NOT NULL,
  creado_por INTEGER,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`).then(() => db.query('CREATE INDEX IF NOT EXISTS anexo_hojas_anexo ON public.anexo_hojas (empleador_id, anexo_id)'))
  .catch((e) => console.error('[ANEXOS] tabla anexo_hojas:', e.message));

// POST /api/anexos/:anexoId/hojas { envio_id, fotos: [dataURL] }
// El mismo envio_id repetido (reintento sin señal) no vuelve a sumar las hojas.
router.post('/:anexoId/hojas', auth, async (req, res) => {
  try {
    const { anexoId } = req.params;
    const { envio_id, fotos } = req.body || {};
    if (!ID_RE.test(anexoId) || !ID_RE.test(String(envio_id || ''))) return res.status(400).json({ error: 'Identificador inválido' });
    if (!Array.isArray(fotos) || !fotos.length || fotos.length > 10) return res.status(400).json({ error: 'Mandá entre 1 y 10 hojas por vez' });
    if (!fotos.every((f) => FOTO_RE.test(String(f || '')))) return res.status(400).json({ error: 'Las hojas tienen que ser fotos JPG o PNG' });
    await tabla;
    const emp = req.user.empleadorId;
    const { rows: [ya] } = await db.query('SELECT 1 FROM public.anexo_hojas WHERE empleador_id = $1 AND anexo_id = $2 AND envio_id = $3 LIMIT 1', [emp, anexoId, envio_id]);
    if (!ya) {
      const { rows: [m] } = await db.query('SELECT COALESCE(MAX(orden), 0) AS n FROM public.anexo_hojas WHERE empleador_id = $1 AND anexo_id = $2', [emp, anexoId]);
      for (let i = 0; i < fotos.length; i++) {
        await db.query('INSERT INTO public.anexo_hojas (empleador_id, anexo_id, envio_id, orden, foto, creado_por) VALUES ($1, $2, $3, $4, $5, $6)',
          [emp, anexoId, envio_id, Number(m.n) + i + 1, fotos[i], req.user.id || null]);
      }
    }
    const { rows: [t] } = await db.query('SELECT COUNT(*)::int AS n FROM public.anexo_hojas WHERE empleador_id = $1 AND anexo_id = $2', [emp, anexoId]);
    res.json({ ok: true, hojas: t.n, repetido: !!ya });
  } catch (err) {
    console.error('[ANEXOS] guardar:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// GET /api/anexos/:anexoId/hojas — fotos en orden, para el PDF.
router.get('/:anexoId/hojas', auth, async (req, res) => {
  try {
    if (!ID_RE.test(req.params.anexoId)) return res.status(400).json({ error: 'Identificador inválido' });
    await tabla;
    const { rows } = await db.query('SELECT foto FROM public.anexo_hojas WHERE empleador_id = $1 AND anexo_id = $2 ORDER BY orden, id',
      [req.user.empleadorId, req.params.anexoId]);
    res.json({ hojas: rows.map((r) => r.foto) });
  } catch (err) {
    console.error('[ANEXOS] leer:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

module.exports = router;
