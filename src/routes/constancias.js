const router = require('express').Router();
const constanciaPdf = require('../services/constanciaPdf');
const Verificacion = require('../services/verificacionConstancia');
const { UNIR_DESTINO } = require('../services/destinoConstancia');

const db = require('../db');
const { auth, soloAdmin } = require('../middleware/auth');

// El logo del cliente (destino-logo) usa destinos_externos.logo_url, que en la
// base de producción nunca se creó: todas las consultas que la nombraban
// fallaban (26/11/2026). Se crea sola si falta, como hace recursos.js.
// Valoración del riesgo de los desvíos igual a EXIT Riesgos (matriz 5x5,
// 26/11/2026). El nivel lo recalcula el servidor con la misma regla.
const Riesgo5x5 = require('../../public/js/riesgo5x5.js');
const Lugares = require('../../public/js/lugares.js');
const Firmantes = require('../services/firmantesService');
const Firma = require('../services/firmaConstancia');
for (const sql of [
  'ALTER TABLE public.constancia_desvios ADD COLUMN IF NOT EXISTS probabilidad INTEGER',
  'ALTER TABLE public.constancia_desvios ADD COLUMN IF NOT EXISTS severidad_valor INTEGER',
  'ALTER TABLE public.constancia_desvios ADD COLUMN IF NOT EXISTS puntaje INTEGER',
  'ALTER TABLE public.constancia_desvios ADD COLUMN IF NOT EXISTS nivel_riesgo TEXT',
  // Verificación de tareas, peligros y controles de EXIT Riesgos en cada frente
  // de trabajo, y el peligro del que sale un desvío (15/12/2026, FSC).
  'ALTER TABLE public.constancia_selecciones ADD COLUMN IF NOT EXISTS verificacion JSONB',
  'ALTER TABLE public.constancia_desvios ADD COLUMN IF NOT EXISTS peligro_ref TEXT',
  // Capacitación del Sistema de Gestión creada con la foto de la planilla de asistencia.
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS capacitacion JSONB',
  // Planillas en papel anexadas (22/12/2026): [{ id, titulo, hojas }]; las fotos en anexo_hojas.
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS anexos JSONB',
  // Sectores y lugares visitados, y varias constancias por visita (24/12/2026).
  // origen_ref: identificador de la tablet, para no duplicar si se corta la señal.
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS lugares JSONB',
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS origen_ref TEXT',
  // Cliente de esta constancia, cuando la visita es a varios (30/12/2026).
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS destino_id INTEGER',
  'ALTER TABLE public.destinos_externos ADD COLUMN IF NOT EXISTS sectores JSONB',
  // Vehículos del cliente, por número interno (28/12/2026).
  'ALTER TABLE public.destinos_externos ADD COLUMN IF NOT EXISTS moviles JSONB',
  // { via_publica: [sectores con base acá que trabajan afuera], sin_personal,
  //   responsables: { sector: id del contacto en el Sistema de Gestión } } (28/12/2026).
  'ALTER TABLE public.destinos_externos ADD COLUMN IF NOT EXISTS sectores_detalle JSONB',
  // Eliminar una constancia (15/12/2026): se archiva, no se borra la fila. Así el
  // número VIS no se repite, queda quién la eliminó y se puede recuperar.
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS eliminada_en TIMESTAMPTZ',
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS eliminada_por INTEGER',
  'ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS eliminada_motivo TEXT',
]) db.query(sql).catch((e) => console.error('[CONST] no se pudo asegurar la valoración del desvío:', e.message));
function riesgoDesvio(d) {
  const r = Riesgo5x5.evaluar(d.probabilidad, d.severidad_valor);
  if (!r) return { probabilidad: null, severidad_valor: null, puntaje: null, nivel_riesgo: null, severidad: d.severidad || 'MEDIA' };
  return { probabilidad: Number(d.probabilidad), severidad_valor: Number(d.severidad_valor), puntaje: r.puntaje, nivel_riesgo: r.nivel.codigo, severidad: Riesgo5x5.severidadAnterior(r.nivel.codigo) };
}

// Verificación de un frente: se guarda tal cual (la arma la tablet), con tope de tamaño.
function verificacionJson(s) {
  if (!s || !s.verificacion || typeof s.verificacion !== 'object') return null;
  const j = JSON.stringify(s.verificacion);
  return j.length <= 200000 ? j : null;
}

db.query('ALTER TABLE public.destinos_externos ADD COLUMN IF NOT EXISTS logo_url TEXT')
  .catch((e) => console.error('[CONST] no se pudo asegurar destinos_externos.logo_url:', e.message));

// Suma a la empresa los sectores que todavía no tiene, para ofrecerlos en las próximas visitas.
// calle: los nuevos trabajan en la vía pública. Lo que ya definió Dirección no se cambia.
async function aprenderSectores(cx, destino, nuevos, calle = false) {
  const antes = Lugares.limpiarSectores(destino.sectores);
  const todos = Lugares.limpiarSectores([...antes, ...nuevos]);
  if (todos.length > antes.length) {
    const agregados = calle ? todos.slice(antes.length) : [];
    destino.sectores = todos;
    await cx.query('UPDATE public.destinos_externos SET sectores = $1 WHERE id = $2', [JSON.stringify(todos), destino.id]);
    if (agregados.length) {
      destino.sectores_detalle = { ...(destino.sectores_detalle || {}), via_publica: Lugares.limpiarSectores([...(destino.sectores_detalle?.via_publica || []), ...agregados]) };
      await cx.query('UPDATE public.destinos_externos SET sectores_detalle = $1 WHERE id = $2', [JSON.stringify(destino.sectores_detalle), destino.id]);
    }
  }
  return todos;
}
router.post('/sectores/:destinoId', auth, async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.destinoId)) return res.status(400).json({ error: 'Empresa inválida' });
  try {
    const { rows: [d] } = await db.query('SELECT id, sectores, sectores_detalle FROM public.destinos_externos WHERE id = $1 AND empleador_id = $2', [req.params.destinoId, req.user.empleadorId]);
    if (!d) return res.status(404).json({ error: 'Empresa no encontrada' });
    res.json({ sectores: await aprenderSectores(db, d, Lugares.limpiarSectores(req.body?.sectores), req.body?.via_publica === true) });
  } catch (err) {
    console.error('[CONST] sectores:', err.message);
    res.status(500).json({ error: 'No se pudo guardar el sector' });
  }
});

// Lista completa de sectores del establecimiento, cuáles trabajan en la vía
// pública y si no tiene personal permanente. Solo Dirección.
router.put('/sectores/:destinoId', auth, soloAdmin, async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.destinoId)) return res.status(400).json({ error: 'Establecimiento inválido' });
  if (!Array.isArray(req.body?.sectores)) return res.status(400).json({ error: 'Faltan los sectores' });
  try {
    const filas = req.body.sectores.filter((s) => s && typeof s.nombre === 'string');
    const sectores = Lugares.limpiarSectores(filas.map((s) => s.nombre));
    const detalle = { via_publica: Lugares.limpiarSectores(filas.filter((s) => s.afuera === true).map((s) => s.nombre)), sin_personal: req.body.sin_personal === true,
      responsables: Object.fromEntries(filas.filter((s) => typeof s.responsable === 'string' && /^[\w-]{1,60}$/.test(s.responsable)).slice(0, 60).map((s) => [(Lugares.limpiarSectores([s.nombre])[0] || '').toLowerCase(), s.responsable])) };
    const { rows: [d] } = await db.query('UPDATE public.destinos_externos SET sectores = $1, sectores_detalle = $2 WHERE id = $3 AND empleador_id = $4 RETURNING sectores, sectores_detalle',
      [JSON.stringify(sectores), JSON.stringify(detalle), req.params.destinoId, req.user.empleadorId]);
    if (!d) return res.status(404).json({ error: 'Establecimiento no encontrado' });
    res.json(d);
  } catch (err) {
    console.error('[CONST] sectores:', err.message);
    res.status(500).json({ error: 'No se pudieron guardar los sectores' });
  }
});

router.get('/items', auth, async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT * FROM public.constancia_items
      WHERE empleador_id = $1 AND activo = true
      ORDER BY categoria, orden, texto
    `, [req.user.empleadorId]);
    const agrupado = {};
    rows.forEach(r => {
      if (!agrupado[r.categoria]) agrupado[r.categoria] = [];
      agrupado[r.categoria].push(r);
    });
    res.json(agrupado);
  } catch (err) {
    console.error('[CONST] items error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/items', auth, async (req, res) => {
  const { categoria, texto } = req.body;
  if (!categoria || !texto) return res.status(400).json({ error: 'Datos incompletos' });
  try {
    const { rows: exist } = await db.query(`
      SELECT * FROM public.constancia_items
      WHERE empleador_id = $1 AND categoria = $2 AND lower(texto) = lower($3)
    `, [req.user.empleadorId, categoria, texto]);
    if (exist.length) return res.json({ ok: true, item: exist[0], existente: true });
    const { rows: [item] } = await db.query(`
      INSERT INTO public.constancia_items (empleador_id, categoria, texto, orden)
      SELECT $1, $2::varchar, $3, COALESCE(MAX(orden),0)+1
      FROM public.constancia_items
      WHERE empleador_id=$1 AND categoria=$2::varchar
      RETURNING *
    `, [req.user.empleadorId, categoria, texto]);
    res.json({ ok: true, item });
  } catch (err) {
    console.error('[CONST] add item error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.patch('/items/:id', auth, async (req, res) => {
  const { texto, activo, orden } = req.body;
  try {
    const sets = [], params = [];
    if (texto !== undefined) { params.push(texto); sets.push(`texto = $${params.length}`); }
    if (activo !== undefined) { params.push(activo); sets.push(`activo = $${params.length}`); }
    if (orden !== undefined) { params.push(orden); sets.push(`orden = $${params.length}`); }
    if (!sets.length) return res.status(400).json({ error: 'Nada que actualizar' });
    params.push(req.params.id, req.user.empleadorId);
    const { rows: [item] } = await db.query(`
      UPDATE public.constancia_items SET ${sets.join(',')}
      WHERE id = $${params.length - 1} AND empleador_id = $${params.length} RETURNING *
    `, params);
    res.json({ ok: true, item });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.delete('/items/:id', auth, soloAdmin, async (req, res) => {
  try {
    await db.query(`DELETE FROM public.constancia_items WHERE id = $1 AND empleador_id = $2`, [req.params.id, req.user.empleadorId]);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.post('/items/importar', auth, soloAdmin, async (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Sin datos' });
  let ok = 0, err = 0;
  for (const item of items) {
    if (!item.categoria || !item.texto) { err++; continue; }
    try {
      await db.query(`
        INSERT INTO public.constancia_items (empleador_id, categoria, texto, orden)
        VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING
      `, [req.user.empleadorId, item.categoria, item.texto, item.orden || 0]);
      ok++;
    } catch { err++; }
  }
  res.json({ ok: true, importados: ok, errores: err });
});

// ── FIRMAS GUARDADAS (una por tipo por usuario) ──────────────────────────────
router.get('/firma-guardada', auth, async (req, res) => {
  try {
    // Devuelve un objeto { tecnico: {...}, responsable_exit: {...} }
    const { rows } = await db.query(`
      SELECT DISTINCT ON (tipo) *
      FROM public.firmas_guardadas
      WHERE usuario_id = $1
      ORDER BY tipo, creado_en DESC
    `, [req.user.id]);
    const result = {};
    for (const r of rows) result[r.tipo] = r;
    res.json(result);
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.post('/firma-guardada', auth, async (req, res) => {
  const { nombre_apellido, cargo, matricula, firma_svg, tipo } = req.body;
  if (!firma_svg) return res.status(400).json({ error: 'Firma requerida' });
  const tipoFirma = tipo || 'tecnico';
  try {
    // Borrar solo la firma del mismo tipo, no todas las del usuario
    await db.query(`DELETE FROM public.firmas_guardadas WHERE usuario_id = $1 AND tipo = $2`, [req.user.id, tipoFirma]);
    const { rows: [firma] } = await db.query(`
      INSERT INTO public.firmas_guardadas (usuario_id, empleador_id, tipo, nombre_apellido, cargo, matricula, firma_svg)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *
    `, [req.user.id, req.user.empleadorId, tipoFirma, nombre_apellido, cargo, matricula || null, firma_svg]);
    res.json({ ok: true, firma });
  } catch (err) {
    console.error('[CONST] guardar firma error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ── LOGO DE DESTINO EXTERNO ──────────────────────────────────────────────────
router.get('/destino-logo/:destino_id', auth, async (req, res) => {
  try {
    const { rows: [d] } = await db.query(
      `SELECT id, nombre, logo_url FROM public.destinos_externos WHERE id = $1 AND empleador_id = $2`,
      [req.params.destino_id, req.user.empleadorId]
    );
    if (!d) return res.status(404).json({ error: 'Destino no encontrado' });
    res.json({ id: d.id, nombre: d.nombre, logo_url: d.logo_url || null });
  } catch (err) {
    console.error('[CONST] destino-logo GET error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.patch('/destino-logo/:destino_id', auth, async (req, res) => {
  const { logo_url } = req.body;
  try {
    await db.query(
      `UPDATE public.destinos_externos SET logo_url = $1 WHERE id = $2 AND empleador_id = $3`,
      [logo_url || null, req.params.destino_id, req.user.empleadorId]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('[CONST] destino-logo PATCH error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ── RESPONSABLES DE DESTINO ──────────────────────────────────────
// Lista para autocompletar nombre y cargo de quien firma por el cliente. El
// DNI NO se guarda ni se devuelve acá: queda solo en la firma de cada
// constancia (constancia_firmas.dni) — decisión de Rogelio 27/09/2026.
router.get('/responsables-destino', auth, async (req, res) => {
  // Sin destino_id devuelve todos: la tablet los guarda para usarlos sin señal.
  const { destino_id } = req.query;
  try {
    const e = [req.user.empleadorId];
    const [destinos, firmas, guardados] = await Promise.all([
      db.query('SELECT id, nombre FROM public.destinos_externos WHERE empleador_id = $1 AND activo = TRUE ORDER BY id', e),
      db.query(`SELECT c.establecimiento_sector AS lugar, f.nombre_apellido, f.cargo, f.firmado_en AS fecha
                  FROM public.constancia_firmas f JOIN public.constancias c ON c.id = f.constancia_id
                 WHERE c.empleador_id = $1 AND c.eliminada_en IS NULL AND f.tipo = 'cliente'
                 ORDER BY f.firmado_en DESC LIMIT 3000`, e),
      db.query('SELECT destino_id, nombre_apellido, cargo, activo, creado_en FROM public.responsables_destino WHERE empleador_id = $1', e),
    ]);
    const rows = Firmantes.armarLista(destinos.rows, firmas.rows, guardados.rows)
      .filter((r) => !destino_id || String(r.destino_id) === String(destino_id));
    res.json(rows);
  } catch (err) {
    console.error('[CONST] responsables-destino error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/responsables-destino', auth, async (req, res) => {
  const { destino_id, nombre_apellido, cargo } = req.body;
  if (!destino_id || !nombre_apellido) return res.status(400).json({ error: 'Datos incompletos' });
  try {
    const { rows: exist } = await db.query(`
      SELECT id, nombre_apellido, cargo FROM public.responsables_destino
      WHERE destino_id = $1 AND empleador_id = $2 AND lower(nombre_apellido) = lower($3)
    `, [destino_id, req.user.empleadorId, nombre_apellido]);
    if (exist.length) return res.json({ ok: true, responsable: exist[0], existente: true });
    const { rows: [r] } = await db.query(`
      INSERT INTO public.responsables_destino (destino_id, empleador_id, nombre_apellido, cargo)
      VALUES ($1, $2, $3, $4) RETURNING id, nombre_apellido, cargo
    `, [destino_id, req.user.empleadorId, nombre_apellido, cargo || null]);
    res.json({ ok: true, responsable: r });
  } catch (err) {
    console.error('[CONST] crear responsable error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ── ELIMINAR UNA CONSTANCIA (solo administrador, 15/12/2026) ─────────────────
// Para pruebas o constancias cargadas por error. body: { motivo } (obligatorio
// si ya fue enviada, porque el cliente puede tener el PDF).
router.delete('/:id', auth, soloAdmin, async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return res.status(400).json({ error: 'Constancia inválida' });
  const motivo = String(req.body?.motivo || '').trim().slice(0, 300);
  try {
    const { rows: [c] } = await db.query(
      'SELECT id, numero_informe, estado, eliminada_en FROM public.constancias WHERE id = $1 AND empleador_id = $2',
      [req.params.id, req.user.empleadorId]);
    if (!c) return res.status(404).json({ error: 'No encontrada' });
    if (c.eliminada_en) return res.json({ ok: true, numero_informe: c.numero_informe });
    if (c.estado === 'enviada' && !motivo) return res.status(400).json({ error: 'Esta constancia ya fue enviada: escribí el motivo para eliminarla' });
    await db.query(
      `UPDATE public.constancias SET eliminada_en = NOW(), eliminada_por = $3, eliminada_motivo = $4
        WHERE id = $1 AND empleador_id = $2 AND eliminada_en IS NULL`,
      [c.id, req.user.empleadorId, req.user.id || null, motivo || null]);
    res.json({ ok: true, numero_informe: c.numero_informe });
  } catch (err) {
    console.error('[CONST] delete error:', err.message);
    res.status(500).json({ error: 'No se pudo eliminar la constancia' });
  }
});

// Una constancia eliminada no se abre ni se vuelve a guardar (por ejemplo, desde
// la cola sin señal de otra tablet). 410: la app descarta lo que tenía pendiente.
router.use((req, res, next) => {
  const m = /^\/(\d{1,9})(\/|$)/.exec(req.path);
  if (!m) return next();
  auth(req, res, async () => {
    try {
      const { rows: [c] } = await db.query(
        'SELECT 1 FROM public.constancias WHERE id = $1 AND empleador_id = $2 AND eliminada_en IS NOT NULL',
        [m[1], req.user.empleadorId]);
      if (c) return res.status(410).json({ error: 'Esta constancia fue eliminada por el administrador' });
      next();
    } catch (err) {
      console.error('[CONST] control de eliminada:', err.message);
      res.status(500).json({ error: 'Error interno' });
    }
  });
});

router.get('/', auth, async (req, res) => {
  const { visita_id, estado } = req.query;
  const params = [req.user.empleadorId];
  let where = 'WHERE c.empleador_id = $1 AND c.eliminada_en IS NULL';
  if (req.user.rol === 'empleado') { params.push(req.user.empleadoId); where += ` AND c.empleado_id = $${params.length}`; }
  if (visita_id) { params.push(visita_id); where += ` AND c.visita_id = $${params.length}`; }
  if (estado) { params.push(estado); where += ` AND c.estado = $${params.length}`; }
  try {
    const { rows } = await db.query(`
      SELECT c.*, ${Firma.PEDIDO_VIVO} AS firma_pedida, e.nombre, e.apellido, v.fecha as visita_fecha, COALESCE(d.id, c.destino_id) as destino_id, d.nombre as cliente_nombre, d.logo_url as cliente_logo_url
      FROM public.constancias c
      JOIN public.empleados e ON e.id = c.empleado_id
      LEFT JOIN public.visitas v ON v.id = c.visita_id
      ${UNIR_DESTINO}
      ${where} ORDER BY c.creado_en DESC
    `, params);
    res.json(rows);
  } catch (err) {
    console.error('[CONST] list error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.get('/:id', auth, async (req, res) => {
  try {
    const { rows: [c] } = await db.query(`
      SELECT c.*, ${Firma.PEDIDO_VIVO} AS firma_pedida, e.nombre, e.apellido, e.legajo, v.fecha as visita_fecha, v.origen as visita_origen,
             COALESCE(d.id, c.destino_id) as destino_id, d.nombre as cliente_nombre, d.logo_url as cliente_logo_url
      FROM public.constancias c
      JOIN public.empleados e ON e.id = c.empleado_id
      LEFT JOIN public.visitas v ON v.id = c.visita_id
      ${UNIR_DESTINO}
      WHERE c.id = $1 AND c.empleador_id = $2
    `, [req.params.id, req.user.empleadorId]);
    if (!c) return res.status(404).json({ error: 'No encontrada' });
    const [selecciones, personal, equipos, acciones, desvios, firmas] = await Promise.all([
      db.query(`SELECT cs.*, ci.texto as item_texto FROM public.constancia_selecciones cs LEFT JOIN public.constancia_items ci ON ci.id = cs.item_id WHERE cs.constancia_id = $1`, [c.id]),
      db.query(`SELECT * FROM public.constancia_personal WHERE constancia_id = $1 ORDER BY id`, [c.id]),
      db.query(`SELECT * FROM public.constancia_equipos WHERE constancia_id = $1 ORDER BY id`, [c.id]),
      db.query(`SELECT * FROM public.constancia_acciones WHERE constancia_id = $1 LIMIT 1`, [c.id]),
      db.query(`SELECT * FROM public.constancia_desvios WHERE constancia_id = $1 ORDER BY numero`, [c.id]),
      db.query(`SELECT * FROM public.constancia_firmas WHERE constancia_id = $1 ORDER BY id`, [c.id]),
    ]);
    // Las constancias guardadas antes del 22/12/2026 pueden tener selecciones repetidas.
    const vistas = new Set();
    selecciones.rows = selecciones.rows.filter(r => { const k = [r.categoria, r.item_id, r.texto_libre].join('|'); if (vistas.has(k)) return false; vistas.add(k); return true; });
    // Código del QR. Si falla, la constancia se abre igual y el PDF sale sin QR.
    const codigo = await Verificacion.codigoDe(c.id).catch((e) => { console.error('[QR CONSTANCIA]', e.message); return null; });
    if (codigo) Object.assign(c, { codigo_verificacion: codigo, verificar_url: Verificacion.urlDe(codigo, req.get('host')) });
    res.json({ ...c, selecciones: selecciones.rows, personal: personal.rows, equipos: equipos.rows, acciones: acciones.rows[0] || null, desvios: desvios.rows, firmas: firmas.rows });
  } catch (err) {
    console.error('[CONST] get error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/', auth, async (req, res) => {
  const { visita_id } = req.body;
  // nueva: otra constancia para la misma visita (otro lugar o cuadrilla).
  const nueva = req.body.nueva === true;
  const ref = String(req.body.origen_ref || '').slice(0, 80) || null;
  if (nueva && !ref) return res.status(400).json({ error: 'Falta el identificador de la constancia' });
  const empleadoId = req.user.empleadoId || null;
  try {
    if (ref) {
      const { rows: [ya] } = await db.query('SELECT id, numero_informe FROM public.constancias WHERE origen_ref = $1 AND empleador_id = $2', [ref, req.user.empleadorId]);
      if (ya) return res.json({ ok: true, constancia: ya, existente: true });
    }
    if (visita_id) {
      const { rows: exist } = await db.query(`SELECT id FROM public.constancias WHERE visita_id = $1 AND empleador_id = $2 AND eliminada_en IS NULL ORDER BY creado_en DESC LIMIT 1`, [visita_id, req.user.empleadorId]);
      if (exist.length && !nueva) return res.json({ ok: true, constancia: exist[0], existente: true });
      // Verificar ventana de 24hs para técnicos (admin siempre puede)
      if (req.user.rol !== 'admin') {
        const { rows: [v] } = await db.query(`SELECT fecha FROM public.visitas WHERE id = $1 AND empleador_id = $2`, [visita_id, req.user.empleadorId]);
        if (v) {
          const fechaVisita = new Date(v.fecha + 'T00:00:00-03:00');
          const finVentana = new Date(fechaVisita.getTime() + 48 * 60 * 60 * 1000); // 24hs después del fin del día de la visita
          if (new Date() > finVentana) {
            return res.status(403).json({ error: 'El período para crear la constancia venció (24hs). Solicitá autorización al administrador.' });
          }
        }
      }
    }
    const anio = new Date().getFullYear();
    // El número sigue al más alto usado en el año (no a la cantidad): si se
    // borran constancias, no se repite un número ya entregado a un cliente
    // (26/11/2026, borrado de las constancias de prueba).
    const { rows: [ult] } = await db.query(
      `SELECT COALESCE(MAX(CAST(substring(numero_informe FROM '^VIS-[0-9]{4}-([0-9]+)$') AS INTEGER)), 0) AS ultimo
         FROM public.constancias WHERE empleador_id = $1 AND numero_informe LIKE $2`,
      [req.user.empleadorId, `VIS-${anio}-%`]);
    const nro = String(parseInt(ult.ultimo) + 1).padStart(4, '0');
    const numero_informe = `VIS-${anio}-${nro}`;
    const { rows: [c] } = await db.query(`INSERT INTO public.constancias (visita_id, empleado_id, empleador_id, numero_informe, estado, origen_ref) VALUES ($1, $2, $3, $4, 'borrador', $5) RETURNING *`, [visita_id || null, empleadoId, req.user.empleadorId, numero_informe, ref]);
    res.json({ ok: true, constancia: c });
  } catch (err) {
    console.error('[CONST] create error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ── PDF final de la constancia (copia legal, 26/11/2026) ─────────────────────
// La app lo manda cuando la constancia queda enviada (email, compartir o
// descargar): es el mismo PDF que recibió el cliente. Se guarda con su huella
// y va a la carpeta de documentos del cliente en el CRM (services/constanciaPdf.js).
// body: { pdfBase64, medio: 'EMAIL'|'COMPARTIR'|'DESCARGA', destinatarios: [] }
router.post('/:id/pdf', auth, async (req, res) => {
  try {
    const { rows: [c] } = await db.query(
      'SELECT id, empleado_id FROM public.constancias WHERE id = $1 AND empleador_id = $2',
      [req.params.id, req.user.empleadorId]
    );
    if (!c) return res.status(404).json({ error: 'No encontrada' });
    if (req.user.rol !== 'admin' && c.empleado_id !== req.user.empleadoId) return res.status(403).json({ error: 'No es tu constancia' });
    const { rows: [e] } = await db.query('SELECT nombre, apellido FROM public.empleados WHERE id = $1', [req.user.empleadoId || 0]);
    const enviadoPor = e ? `${e.nombre || ''} ${e.apellido || ''}`.trim() : null;
    const r = await constanciaPdf.guardar({
      constanciaId: c.id,
      empleadorId: req.user.empleadorId,
      pdfBase64: req.body?.pdfBase64,
      medio: req.body?.medio,
      destinatarios: req.body?.destinatarios,
      enviadoPor,
    });
    await db.query(`UPDATE public.constancias SET estado = 'enviada', actualizado_en = NOW() WHERE id = $1 AND estado <> 'enviada'`, [c.id]);
    await Verificacion.anotar(c.id, r.sha256).catch((e) => console.error('[QR CONSTANCIA] huella:', e.message));
    res.json({ ok: true, ...r });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('[CONST] pdf error:', err.message);
    res.status(500).json({ error: 'No se pudo guardar el PDF' });
  }
});

// Huella de un PDF descargado, para que quien lo reciba pueda comprobar que es el original.
router.post('/:id/huella', auth, async (req, res) => {
  try {
    const { rows: [c] } = await db.query('SELECT id, empleado_id FROM public.constancias WHERE id = $1 AND empleador_id = $2', [req.params.id, req.user.empleadorId]);
    if (!c) return res.status(404).json({ error: 'No encontrada' });
    if (req.user.rol !== 'admin' && c.empleado_id !== req.user.empleadoId) return res.status(403).json({ error: 'No es tu constancia' });
    await Verificacion.anotar(c.id, req.body?.sha256);
    res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('[QR CONSTANCIA] huella:', err.message);
    res.status(500).json({ error: 'No se pudo registrar el PDF' });
  }
});

router.patch('/:id', auth, async (req, res) => {
  const { establecimiento_sector, hora_inicio, hora_fin, gps_lat, gps_lng, gps_precision_m, gps_hora, observaciones_generales, estado, firmada_cliente, firmada_tecnico } = req.body;
  try {
    // Verificar si la constancia ya fue enviada — solo admin puede editarla después
    if (req.user.rol !== 'admin') {
      const { rows: [actual] } = await db.query(
        `SELECT estado FROM public.constancias WHERE id = $1 AND empleador_id = $2`,
        [req.params.id, req.user.empleadorId]
      );
      if (actual?.estado === 'enviada') {
        return res.status(403).json({ error: 'Esta constancia ya fue enviada y no puede ser modificada por el técnico.' });
      }
    }
    const { rows: [c] } = await db.query(`
      UPDATE public.constancias SET
        establecimiento_sector = COALESCE($1, establecimiento_sector),
        hora_inicio = COALESCE($2, hora_inicio), hora_fin = COALESCE($3, hora_fin),
        gps_lat = COALESCE($4, gps_lat), gps_lng = COALESCE($5, gps_lng),
        gps_precision_m = COALESCE($6, gps_precision_m), gps_hora = COALESCE($7, gps_hora),
        observaciones_generales = COALESCE($8, observaciones_generales),
        estado = COALESCE($9, estado), firmada_cliente = COALESCE($10, firmada_cliente),
        firmada_tecnico = COALESCE($11, firmada_tecnico), actualizado_en = NOW()
      WHERE id = $12 AND empleador_id = $13 RETURNING *
    `, [establecimiento_sector, hora_inicio, hora_fin, gps_lat, gps_lng, gps_precision_m, gps_hora, observaciones_generales, estado, firmada_cliente, firmada_tecnico, req.params.id, req.user.empleadorId]);
    if (!c) return res.status(404).json({ error: 'No encontrada' });
    res.json({ ok: true, constancia: c });
  } catch (err) {
    console.error('[CONST] patch error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/:id/selecciones', auth, async (req, res) => {
  const { categoria, selecciones } = req.body;
  if (!categoria) return res.status(400).json({ error: 'Categoría requerida' });
  try {
    await db.query(`DELETE FROM public.constancia_selecciones WHERE constancia_id = $1 AND categoria = $2`, [req.params.id, categoria]);
    if (selecciones && selecciones.length) {
      for (const s of selecciones) {
        await db.query(`INSERT INTO public.constancia_selecciones (constancia_id, categoria, item_id, texto_libre, nivel_riesgo, normativa_frente, verificacion) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [req.params.id, categoria, s.item_id || null, s.texto_libre || null, s.nivel_riesgo || null, s.normativa_frente || null, verificacionJson(s)]);
      }
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[CONST] selecciones error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/:id/personal', auth, async (req, res) => {
  const { personal } = req.body;
  try {
    await db.query(`DELETE FROM public.constancia_personal WHERE constancia_id = $1`, [req.params.id]);
    if (personal && personal.length) {
      for (const p of personal) {
        if (!p.nombre_apellido) continue;
        await db.query(`INSERT INTO public.constancia_personal (constancia_id, nombre_apellido, funcion_cargo, habilitacion, estado_habilitacion) VALUES ($1,$2,$3,$4,$5)`,
          [req.params.id, p.nombre_apellido, p.funcion_cargo || null, p.habilitacion || null, p.estado_habilitacion || 'conforme']);
      }
    }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.post('/:id/equipos', auth, async (req, res) => {
  const { equipos } = req.body;
  try {
    await db.query(`DELETE FROM public.constancia_equipos WHERE constancia_id = $1`, [req.params.id]);
    if (equipos && equipos.length) {
      for (const e of equipos) {
        if (!e.descripcion) continue;
        await db.query(`INSERT INTO public.constancia_equipos (constancia_id, descripcion, items_total, items_conformes, detalle) VALUES ($1,$2,$3,$4,$5)`,
          [req.params.id, e.descripcion, e.items_total || 0, e.items_conformes || 0, JSON.stringify(e.detalle || [])]);
      }
    }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.post('/:id/acciones', auth, async (req, res) => {
  const { verificaciones, indicaciones, charla, documentacion } = req.body;
  try {
    await db.query(`DELETE FROM public.constancia_acciones WHERE constancia_id = $1`, [req.params.id]);
    await db.query(`INSERT INTO public.constancia_acciones (constancia_id, verificaciones, indicaciones, charla, documentacion) VALUES ($1,$2,$3,$4,$5)`,
      [req.params.id, verificaciones || null, indicaciones || null, charla || null, documentacion || null]);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.post('/:id/desvios', auth, async (req, res) => {
  const { desvios } = req.body;
  try {
    await db.query(`DELETE FROM public.constancia_desvios WHERE constancia_id = $1`, [req.params.id]);
    if (desvios && desvios.length) {
      for (let i = 0; i < desvios.length; i++) {
        const d = desvios[i];
        if (!d.titulo) continue;
        await db.query(`INSERT INTO public.constancia_desvios (constancia_id, numero, titulo, severidad, estado, normativa_incumplida, descripcion, accion_correctiva, plazo, foto_1, foto_2, probabilidad, severidad_valor, puntaje, nivel_riesgo, peligro_ref) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [req.params.id, i+1, d.titulo, riesgoDesvio(d).severidad, d.estado||'pendiente', d.normativa_incumplida||null, d.descripcion||null, d.accion_correctiva||null, d.plazo||null, d.foto_1||null, d.foto_2||null, riesgoDesvio(d).probabilidad, riesgoDesvio(d).severidad_valor, riesgoDesvio(d).puntaje, riesgoDesvio(d).nivel_riesgo, d.peligro_ref ? String(d.peligro_ref).slice(0, 200) : null]);
      }
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[CONST] desvios error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/:id/firmas', auth, async (req, res) => {
  const { tipo, nombre_apellido, cargo, matricula, firma_svg, dni, destino_id } = req.body;
  if (!tipo || !firma_svg) return res.status(400).json({ error: 'Datos incompletos' });
  try {
    const { rows: [propia] } = await db.query(
      'SELECT 1 FROM public.constancias WHERE id = $1 AND empleador_id = $2', [req.params.id, req.user.empleadorId]);
    if (!propia) return res.status(404).json({ error: 'Constancia no encontrada' });
    await db.query(`DELETE FROM public.constancia_firmas WHERE constancia_id = $1 AND tipo = $2`, [req.params.id, tipo]);
    // El DNI de quien firma por el cliente se guarda en la firma de ESTA
    // constancia (único lugar donde vive el DNI). Si la columna todavía no
    // existe en la base (falta correr la migración), se guarda la firma igual
    // sin DNI en vez de fallar.
    let firma;
    try {
      ({ rows: [firma] } = await db.query(`INSERT INTO public.constancia_firmas (constancia_id, tipo, nombre_apellido, cargo, matricula, firma_svg, dni) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [req.params.id, tipo, nombre_apellido||null, cargo||null, matricula||null, firma_svg, tipo === 'cliente' ? (dni || null) : null]));
    } catch (errDni) {
      if (errDni.code !== '42703') throw errDni; // 42703 = columna inexistente
      console.warn('[CONST] constancia_firmas.dni no existe todavía — firma guardada sin DNI');
      ({ rows: [firma] } = await db.query(`INSERT INTO public.constancia_firmas (constancia_id, tipo, nombre_apellido, cargo, matricula, firma_svg) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.params.id, tipo, nombre_apellido||null, cargo||null, matricula||null, firma_svg]));
    }
    if (tipo !== 'cliente') {
      // Guardar firma por tipo (no borrar todas)
      await db.query(`DELETE FROM public.firmas_guardadas WHERE usuario_id = $1 AND tipo = $2`, [req.user.id, tipo]);
      await db.query(`INSERT INTO public.firmas_guardadas (usuario_id, empleador_id, tipo, nombre_apellido, cargo, matricula, firma_svg) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [req.user.id, req.user.empleadorId, tipo, nombre_apellido, cargo, matricula||null, firma_svg]);
    }
    res.json({ ok: true, firma });
  } catch (err) {
    console.error('[CONST] firma error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/:id/guardar-completo', auth, async (req, res) => {
  const { datos, selecciones, personal, equipos, acciones, desvios } = req.body;
  // Todo en una transacción con la constancia bloqueada (22/12/2026): la tablet
  // guarda cada 20 s y a veces se cruzan dos guardados; sin el bloqueo los dos
  // borraban y los dos insertaban, y las selecciones salían repetidas en el PDF.
  const cx = await db.connect();
  try {
    await cx.query('BEGIN');
    const { rows: [actual] } = await cx.query(
      `SELECT estado FROM public.constancias WHERE id = $1 AND empleador_id = $2 FOR UPDATE`,
      [req.params.id, req.user.empleadorId]
    );
    if (!actual) { await cx.query('ROLLBACK'); return res.status(404).json({ error: 'Constancia no encontrada' }); }
    // Bloquear edición si ya fue enviada y el usuario no es admin
    if (req.user.rol !== 'admin' && actual.estado === 'enviada') {
      await cx.query('ROLLBACK');
      return res.status(403).json({ error: 'Esta constancia ya fue enviada y no puede ser modificada.' });
    }
    // La firma vale para lo que el cliente leyó (30/12/2026): cambiar lo escrito exige
    // pedirla de nuevo. Lo cargado sin señal se manda junto con su firma y no se frena.
    let firmada = await Firma.firmaQueCierra(cx, req.params.id, actual.estado);
    if (firmada && !firmada.a_distancia && req.body.sincroniza === true) firmada = null;
    const antes = firmada && await Firma.contenido(cx, req.params.id, firmada.a_distancia);
    if (datos) {
      const horaIni = datos.hora_inicio || null;
      const horaFin = datos.hora_fin || null;
      const gpsLat  = datos.gps_lat  != null && datos.gps_lat  !== '' ? parseFloat(datos.gps_lat)  : null;
      const gpsLng  = datos.gps_lng  != null && datos.gps_lng  !== '' ? parseFloat(datos.gps_lng)  : null;
      await cx.query(`UPDATE public.constancias SET establecimiento_sector=COALESCE($1,establecimiento_sector), hora_inicio=COALESCE($2,hora_inicio), hora_fin=COALESCE($3,hora_fin), gps_lat=COALESCE($4,gps_lat), gps_lng=COALESCE($5,gps_lng), observaciones_generales=COALESCE($6,observaciones_generales), estado=COALESCE($7,estado), actualizado_en=NOW() WHERE id=$8 AND empleador_id=$9`,
        [datos.establecimiento_sector||null, horaIni, horaFin, gpsLat, gpsLng, datos.observaciones_generales||null, datos.estado||null, req.params.id, req.user.empleadorId]);
      if (datos.capacitacion && typeof datos.capacitacion === 'object') {
        const cap = JSON.stringify(datos.capacitacion);
        if (cap.length <= 5000) await cx.query(`UPDATE public.constancias SET capacitacion=$1 WHERE id=$2 AND empleador_id=$3`, [cap, req.params.id, req.user.empleadorId]);
      }
      if (Number.isInteger(datos.destino_id)) {
        await cx.query('UPDATE public.constancias SET destino_id = $1 WHERE id = $2 AND empleador_id = $3 AND EXISTS (SELECT 1 FROM public.destinos_externos x WHERE x.id = $1 AND x.empleador_id = $3)', [datos.destino_id, req.params.id, req.user.empleadorId]);
      }
      if (Array.isArray(datos.lugares)) {
        const lugares = Lugares.limpiar(datos.lugares);
        await cx.query(`UPDATE public.constancias SET lugares=$1 WHERE id=$2 AND empleador_id=$3`, [JSON.stringify(lugares), req.params.id, req.user.empleadorId]);
        // Los que se eligieron del menú enseñan a su establecimiento; el resto, a la empresa.
        for (const id of new Set(lugares.map((l) => l.destino_id).filter(Boolean))) {
          const { rows: [d] } = await cx.query('SELECT id, sectores, sectores_detalle FROM public.destinos_externos WHERE id = $1 AND empleador_id = $2', [id, req.user.empleadorId]);
          if (d) for (const tipo of ['via_publica', 'establecimiento']) await aprenderSectores(cx, d, lugares.filter((l) => l.destino_id === id && l.tipo === tipo).flatMap((l) => l.sectores), tipo === 'via_publica');
        }
        // Los móviles quedan en su establecimiento para elegirlos la próxima vez.
        const moviles = lugares.flatMap((l) => l.moviles || []);
        for (const id of new Set(moviles.map((m) => m.destino_id).filter(Boolean))) {
          const { rows: [d] } = await cx.query('SELECT id, moviles FROM public.destinos_externos WHERE id = $1 AND empleador_id = $2', [id, req.user.empleadorId]);
          if (d) await cx.query('UPDATE public.destinos_externos SET moviles = $1 WHERE id = $2', [JSON.stringify(Lugares.sumarMoviles(d.moviles, moviles.filter((m) => m.destino_id === id))), d.id]);
        }
        const sectores = lugares.filter((l) => !l.destino_id).flatMap((l) => l.sectores);
        const nombre = String(datos.establecimiento_sector || '').split(' — ')[0].trim();
        if (sectores.length && nombre) {
          const { rows } = await cx.query('SELECT id, sectores FROM public.destinos_externos WHERE empleador_id = $1 AND activo = TRUE AND lower(trim(nombre)) = lower($2)', [req.user.empleadorId, nombre]);
          if (rows.length === 1) await aprenderSectores(cx, rows[0], sectores);
        }
      }
      if (Array.isArray(datos.anexos)) {
        const anexos = datos.anexos.filter((a) => a && typeof a.id === 'string').slice(0, 20)
          .map((a) => ({ id: a.id.slice(0, 100), titulo: String(a.titulo || 'Planilla').slice(0, 120), hojas: Number(a.hojas) || 0 }));
        await cx.query(`UPDATE public.constancias SET anexos=$1 WHERE id=$2 AND empleador_id=$3`, [JSON.stringify(anexos), req.params.id, req.user.empleadorId]);
      }
    }
    if (selecciones) {
      for (const [categoria, items] of Object.entries(selecciones)) {
        await cx.query(`DELETE FROM public.constancia_selecciones WHERE constancia_id=$1 AND categoria=$2`, [req.params.id, categoria]);
        for (const s of items) {
          await cx.query(`INSERT INTO public.constancia_selecciones (constancia_id,categoria,item_id,texto_libre,nivel_riesgo,normativa_frente,verificacion) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [req.params.id, categoria, s.item_id||null, s.texto_libre||null, s.nivel_riesgo||null, s.normativa_frente||null, verificacionJson(s)]);
        }
      }
    }
    if (personal) {
      await cx.query(`DELETE FROM public.constancia_personal WHERE constancia_id=$1`, [req.params.id]);
      for (const p of personal) {
        if (!p.nombre_apellido) continue;
        await cx.query(`INSERT INTO public.constancia_personal (constancia_id,nombre_apellido,funcion_cargo,habilitacion,estado_habilitacion) VALUES ($1,$2,$3,$4,$5)`,
          [req.params.id, p.nombre_apellido, p.funcion_cargo||null, p.habilitacion||null, p.estado_habilitacion||'conforme']);
      }
    }
    if (equipos) {
      await cx.query(`DELETE FROM public.constancia_equipos WHERE constancia_id=$1`, [req.params.id]);
      for (const e of equipos) {
        if (!e.descripcion) continue;
        await cx.query(`INSERT INTO public.constancia_equipos (constancia_id,descripcion,items_total,items_conformes,detalle) VALUES ($1,$2,$3,$4,$5)`,
          [req.params.id, e.descripcion, e.items_total||0, e.items_conformes||0, JSON.stringify(e.detalle||[])]);
      }
    }
    if (acciones) {
      await cx.query(`DELETE FROM public.constancia_acciones WHERE constancia_id=$1`, [req.params.id]);
      await cx.query(`INSERT INTO public.constancia_acciones (constancia_id,verificaciones,indicaciones,charla,documentacion) VALUES ($1,$2,$3,$4,$5)`,
        [req.params.id, acciones.verificaciones||null, acciones.indicaciones||null, acciones.charla||null, acciones.documentacion||null]);
    }
    if (desvios) {
      await cx.query(`DELETE FROM public.constancia_desvios WHERE constancia_id=$1`, [req.params.id]);
      for (let i=0; i<desvios.length; i++) {
        const d = desvios[i];
        if (!d.titulo) continue;
        await cx.query(`INSERT INTO public.constancia_desvios (constancia_id,numero,titulo,severidad,estado,normativa_incumplida,descripcion,accion_correctiva,plazo,foto_1,foto_2,probabilidad,severidad_valor,puntaje,nivel_riesgo,peligro_ref) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [req.params.id, i+1, d.titulo, riesgoDesvio(d).severidad, d.estado||'pendiente', d.normativa_incumplida||null, d.descripcion||null, d.accion_correctiva||null, d.plazo||null, d.foto_1||null, d.foto_2||null, riesgoDesvio(d).probabilidad, riesgoDesvio(d).severidad_valor, riesgoDesvio(d).puntaje, riesgoDesvio(d).nivel_riesgo, d.peligro_ref ? String(d.peligro_ref).slice(0, 200) : null]);
      }
    }
    let firmaQuitada = false;
    if (firmada && (req.body.quitar_firma === true || antes !== await Firma.contenido(cx, req.params.id, firmada.a_distancia))) {
      if (req.body.quitar_firma !== true) {
        await cx.query('ROLLBACK');
        return res.status(423).json({ error: 'La constancia ya está firmada por ' + (firmada.nombre_apellido || 'el cliente'), motivo: firmada.nombre_apellido || 'el cliente' });
      }
      await Firma.quitarFirma(cx, req.params.id);
      firmaQuitada = true;
    }
    await cx.query('COMMIT');
    res.json({ ok: true, ...(firmaQuitada && { firma_quitada: true }) });
  } catch (err) {
    await cx.query('ROLLBACK').catch(() => {});
    console.error('[CONST] guardar-completo error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  } finally {
    cx.release();
  }
});


// ── GRUPOS DE EMAIL (contactos guardados por destino) ────────────────────────
router.get('/grupos-email', auth, async (req, res) => {
  const { destino_id } = req.query;
  if (!destino_id) return res.status(400).json({ error: 'destino_id requerido' });
  try {
    const { rows } = await db.query(
      `SELECT id, nombre, emails FROM public.grupos_email
       WHERE destino_id = $1 AND empleador_id = $2 ORDER BY nombre`,
      [destino_id, req.user.empleadorId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.post('/grupos-email', auth, async (req, res) => {
  const { destino_id, nombre, emails } = req.body;
  if (!destino_id || !nombre || !emails?.length) return res.status(400).json({ error: 'Datos incompletos' });
  try {
    const { rows: [g] } = await db.query(
      `INSERT INTO public.grupos_email (destino_id, empleador_id, nombre, emails)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [destino_id, req.user.empleadorId, nombre, JSON.stringify(emails)]
    );
    res.json({ ok: true, grupo: g });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.patch('/grupos-email/:id', auth, async (req, res) => {
  const { nombre, emails } = req.body;
  try {
    await db.query(
      `UPDATE public.grupos_email SET nombre = COALESCE($1, nombre), emails = COALESCE($2, emails)
       WHERE id = $3 AND empleador_id = $4`,
      [nombre || null, emails ? JSON.stringify(emails) : null, req.params.id, req.user.empleadorId]
    );
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

router.delete('/grupos-email/:id', auth, async (req, res) => {
  try {
    await db.query(`DELETE FROM public.grupos_email WHERE id = $1 AND empleador_id = $2`,
      [req.params.id, req.user.empleadorId]);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Error interno' }); }
});

module.exports = router;
