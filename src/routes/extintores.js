const router   = require('express').Router();
const db       = require('../db');
const { auth, soloAdmin } = require('../middleware/auth');
const jornada  = require('../services/jornadaService');

const DEFAULT_CHECKLIST = [
  { clave:'manguera',       etiqueta:'Manguera',                            orden:1 },
  { clave:'tobera',         etiqueta:'Tobera',                              orden:2 },
  { clave:'placa_baliza',   etiqueta:'Numeración placa baliza',             orden:3 },
  { clave:'traba_seg',      etiqueta:'Precinto y traba de seguridad',       orden:4 },
  { clave:'manometro',      etiqueta:'Manómetro',                           orden:5 },
  { clave:'valv_cierre',    etiqueta:'Válvula cierre recipiente',           orden:6 },
  { clave:'valv_lanza',     etiqueta:'Válvula cierre lanza',                orden:7 },
  { clave:'mensula',        etiqueta:'Ménsula / soporte',                   orden:8 },
  { clave:'dispos_seg',     etiqueta:'Dispositivo de seguridad',            orden:9 },
  { clave:'etiqueta',       etiqueta:'Etiqueta informativa',                orden:10 },
  { clave:'marbete',        etiqueta:'Color marbete',                       orden:11 },
  { clave:'estado_cilindro',etiqueta:'Estado cilindro',                     orden:12 },
];

// ── Identidad de cada relevamiento (10/12/2026) ─────────────────────────────
// La app manda un `uid` propio de cada relevamiento y `rev` (momento del último
// cambio). Con eso, guardar otra vez el mismo lo ACTUALIZA: antes el
// autoguardado creaba uno nuevo cada 30 segundos.
let _columnas = null;
function asegurarColumnas() {
  if (!_columnas) {
    _columnas = (async () => {
      await db.query('ALTER TABLE public.auditorias_extintores ADD COLUMN IF NOT EXISTS uid TEXT');
      await db.query('ALTER TABLE public.auditorias_extintores ADD COLUMN IF NOT EXISTS rev BIGINT');
      await db.query('CREATE UNIQUE INDEX IF NOT EXISTS auditorias_extintores_uid ON public.auditorias_extintores (empleador_id, uid)');
    })().catch((e) => { _columnas = null; throw e; });
  }
  return _columnas;
}

// ─── GET /api/extintores/checklist-items ─────────────────────────────────────
router.get('/checklist-items', auth, async (req, res) => {
  try {
    let { rows } = await db.query(
      `SELECT * FROM public.ext_checklist_items WHERE empleador_id=$1 AND activo=TRUE ORDER BY orden,id`,
      [req.user.empleadorId]
    );
    if (!rows.length) {
      for (const item of DEFAULT_CHECKLIST) {
        await db.query(
          `INSERT INTO public.ext_checklist_items (empleador_id,clave,etiqueta,orden)
           VALUES ($1,$2,$3,$4) ON CONFLICT (empleador_id,clave) DO NOTHING`,
          [req.user.empleadorId, item.clave, item.etiqueta, item.orden]
        );
      }
      const s = await db.query(
        `SELECT * FROM public.ext_checklist_items WHERE empleador_id=$1 AND activo=TRUE ORDER BY orden,id`,
        [req.user.empleadorId]
      );
      rows = s.rows;
    }
    res.json(rows);
  } catch (err) {
    console.error('[EXT] checklist-items GET:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/extintores/checklist-items ────────────────────────────────────
router.post('/checklist-items', auth, soloAdmin, async (req, res) => {
  const { etiqueta } = req.body;
  if (!etiqueta?.trim()) return res.status(400).json({ error: 'Etiqueta requerida' });
  const clave = 'custom_' + Date.now();
  try {
    const { rows:[item] } = await db.query(
      `INSERT INTO public.ext_checklist_items (empleador_id,clave,etiqueta,orden)
       VALUES ($1,$2,$3,(SELECT COALESCE(MAX(orden),0)+1 FROM public.ext_checklist_items WHERE empleador_id=$1))
       RETURNING *`,
      [req.user.empleadorId, clave, etiqueta.trim()]
    );
    res.json(item);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── PATCH /api/extintores/checklist-items/:id ───────────────────────────────
router.patch('/checklist-items/:id', auth, soloAdmin, async (req, res) => {
  const { activo, etiqueta } = req.body;
  try {
    const { rows:[item] } = await db.query(
      `UPDATE public.ext_checklist_items SET activo=$1, etiqueta=COALESCE($2,etiqueta)
       WHERE id=$3 AND empleador_id=$4 RETURNING *`,
      [activo !== false, etiqueta||null, req.params.id, req.user.empleadorId]
    );
    if (!item) return res.status(404).json({ error: 'Item no encontrado' });
    res.json(item);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── GET /api/extintores/auditorias ──────────────────────────────────────────
router.get('/auditorias', auth, async (req, res) => {
  try {
    let q, params;
    if (req.user.rol === 'admin') {
      q = `SELECT a.*,
             e.nombre AS emp_nombre, e.apellido AS emp_apellido,
             d.nombre AS destino_nombre
           FROM public.auditorias_extintores a
           LEFT JOIN public.empleados e ON e.id = a.empleado_id
           LEFT JOIN public.destinos_externos d ON d.id = a.destino_id
           WHERE a.empleador_id=$1
           ORDER BY a.fecha DESC, a.hora DESC LIMIT 100`;
      params = [req.user.empleadorId];
    } else {
      q = `SELECT a.*,
             e.nombre AS emp_nombre, e.apellido AS emp_apellido,
             d.nombre AS destino_nombre
           FROM public.auditorias_extintores a
           LEFT JOIN public.empleados e ON e.id = a.empleado_id
           LEFT JOIN public.destinos_externos d ON d.id = a.destino_id
           WHERE a.empleador_id=$1
             AND (a.empleado_id=$2 OR $2=ANY(COALESCE(a.compartida_con, ARRAY[]::integer[])))
           ORDER BY a.fecha DESC, a.hora DESC LIMIT 50`;
      params = [req.user.empleadorId, req.user.empleadoId];
    }
    const { rows } = await db.query(q, params);
    res.json(rows);
  } catch (err) {
    console.error('[EXT] auditorias GET:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/extintores/auditorias/:id ──────────────────────────────────────
router.get('/auditorias/:id', auth, async (req, res) => {
  try {
    const { rows:[audit] } = await db.query(
      `SELECT * FROM public.auditorias_extintores WHERE id=$1 AND empleador_id=$2`,
      [req.params.id, req.user.empleadorId]
    );
    if (!audit) return res.status(404).json({ error: 'No encontrada' });
    const { rows: items } = await db.query(
      `SELECT * FROM public.auditoria_ext_items WHERE auditoria_id=$1 ORDER BY numero ASC`,
      [req.params.id]
    );
    res.json({ ...audit, extintores: items });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── POST /api/extintores/auditorias ─────────────────────────────────────────
router.post('/auditorias', auth, async (req, res) => {
  const { fecha } = req.body;
  // El relevamiento de extintores es trabajo de campo durante la jornada: si es
  // un técnico (no admin), exigimos que haya fichado Ingreso ESE día. Usamos la
  // fecha del relevamiento (no "ahora mismo") porque este módulo tiene cola
  // offline propia — puede sincronizarse horas después, cuando el técnico ya
  // fichó egreso — y no queremos rechazar trabajo que sí se hizo en jornada.
  if (req.user.rol === 'empleado') {
    const fechaAValidar = fecha ? String(fecha).slice(0,10) : new Date().toISOString().split('T')[0];
    if (!(await jornada.tuvoIngresoEnFecha(req.user.empleadoId, fechaAValidar))) {
      return res.status(403).json({
        error: 'Tenés que fichar Ingreso ese día antes de cargar un relevamiento de extintores.'
      });
    }
  }

  const {
    destino_id, cliente_nombre, cliente_sector, cliente_planta, cliente_direccion, cliente_logo,
    hora, gps, observaciones, plano_img, firma_tecnico,
    total_extintores=0, ok_count=0, nok_count=0, warn_count=0, resultado_pct=0,
    extintores=[]
  } = req.body;

  const uid = /^[0-9a-f-]{36}$/i.test(String(req.body.uid || '')) ? String(req.body.uid).toLowerCase() : null;
  const rev = Number.isSafeInteger(Number(req.body.rev)) ? Number(req.body.rev) : 0;

  let client;
  try {
    await asegurarColumnas();
    client = await db.connect();
    await client.query('BEGIN');
    const valores = [
      destino_id||null, cliente_nombre||null, cliente_sector||null, cliente_planta||null,
      cliente_direccion||null, cliente_logo||null,
      fecha||null, hora||null, gps||null, observaciones||null, plano_img||null,
      firma_tecnico||null, total_extintores, ok_count, nok_count, warn_count, resultado_pct
    ];
    let existente = null;
    if (uid) {
      // Un envío por vez de cada relevamiento (autoguardado y cola pueden coincidir).
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [uid]);
      const r = await client.query(
        'SELECT * FROM public.auditorias_extintores WHERE empleador_id=$1 AND uid=$2', [req.user.empleadorId, uid]);
      existente = r.rows[0] || null;
    }
    let audit;
    if (existente) {
      if (req.user.rol !== 'admin' && existente.empleado_id !== req.user.empleadoId) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Este relevamiento es de otro técnico.' });
      }
      // Una copia más vieja (de la cola) no pisa a la más nueva.
      if (Number(existente.rev || 0) > rev) {
        await client.query('COMMIT');
        return res.json({ ok: true, auditoria: existente, anterior: true });
      }
      const r = await client.query(
        `UPDATE public.auditorias_extintores SET
           destino_id=$1,cliente_nombre=$2,cliente_sector=$3,cliente_planta=$4,cliente_direccion=$5,
           cliente_logo=$6,fecha=$7,hora=$8,gps=$9,observaciones=$10,plano_img=$11,firma_tecnico=$12,
           total_extintores=$13,ok_count=$14,nok_count=$15,warn_count=$16,resultado_pct=$17,
           rev=$18, actualizado_en=NOW()
         WHERE id=$19 RETURNING *`,
        [...valores, rev, existente.id]);
      audit = r.rows[0];
      await client.query('DELETE FROM public.auditoria_ext_items WHERE auditoria_id=$1', [audit.id]);
    } else {
      const r = await client.query(
        `INSERT INTO public.auditorias_extintores
           (destino_id,cliente_nombre,cliente_sector,cliente_planta,
            cliente_direccion,cliente_logo,fecha,hora,gps,observaciones,plano_img,
            firma_tecnico,total_extintores,ok_count,nok_count,warn_count,resultado_pct,
            empleador_id,empleado_id,uid,rev)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         RETURNING *`,
        [...valores, req.user.empleadorId, req.user.empleadoId, uid, rev]);
      audit = r.rows[0];
    }
    for (const ext of extintores) {
      await client.query(
        `INSERT INTO public.auditoria_ext_items
           (auditoria_id,numero,tipo,capacidad,agente,ubicacion,numero_serie,
            fecha_fabricacion,fecha_vencimiento_carga,fecha_ultimo_mantenimiento,
            checklist,desvios,foto_puesto,estado)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          audit.id, ext.num||null, ext.clase||null, ext.capacidad||null, ext.marbete||null,
          ext.ubicacion||null, ext.nroSerie||null, ext.anioFab||null,
          ext.proxServicio||null, ext.pruebahid||null,
          JSON.stringify(ext.checks||{}), JSON.stringify(ext.desvios||{}),
          ext.fotoPuesto||null,
          (Object.values(ext.checks||{}).some(v=>v==='nok') ? 'nok' : 'ok')
        ]
      );
    }
    await client.query('COMMIT');
    res.json({ ok: true, auditoria: audit });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[EXT] auditorias POST:', err.message);
    res.status(500).json({ error: err.message });
  } finally { if (client) client.release(); }
});

// ─── PATCH /api/extintores/auditorias/:id (compartir) ────────────────────────
router.patch('/auditorias/:id', auth, async (req, res) => {
  const { compartida_con } = req.body;
  try {
    const { rows:[audit] } = await db.query(
      `UPDATE public.auditorias_extintores SET compartida_con=$1, actualizado_en=NOW()
       WHERE id=$2 AND empleador_id=$3
         AND (empleado_id=$4 OR $4::integer IS NULL OR $5='admin')
       RETURNING *`,
      [compartida_con||null, req.params.id, req.user.empleadorId,
       req.user.empleadoId||null, req.user.rol]
    );
    if (!audit) return res.status(404).json({ error: 'No encontrada o sin permiso' });
    res.json({ ok: true, auditoria: audit });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── GET /api/extintores/usados (agentes y capacidades ya cargados, para ofrecerlos) ──
router.get('/usados', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT i.tipo AS clase, i.capacidad FROM public.auditoria_ext_items i
         JOIN public.auditorias_extintores a ON a.id = i.auditoria_id
        WHERE a.empleador_id=$1 AND i.tipo IS NOT NULL
        GROUP BY 1,2 ORDER BY max(i.id) DESC LIMIT 200`, [req.user.empleadorId]);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── GET /api/extintores/colegas (empleados del mismo empleador) ─────────────
router.get('/colegas', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, nombre, apellido FROM public.empleados
       WHERE empleador_id=$1 AND activo=TRUE AND id!=$2 ORDER BY nombre`,
      [req.user.empleadorId, req.user.empleadoId||0]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
