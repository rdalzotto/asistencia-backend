// riesgosService.js — Conexión con el servidor de EXIT Riesgos (análisis de
// riesgos). La constancia de visita le pide las tareas, peligros y controles
// de un establecimiento para verificarlos en el campo (15/12/2026, pedido de
// Rogelio: coherencia con FSC). La clave (RIESGOS_TOKEN) vive solo en este
// servidor; la tablet le pide los datos a este backend.
const TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // clave → { datos, en }

function config() {
  const url = process.env.RIESGOS_URL;
  const token = process.env.RIESGOS_TOKEN;
  if (!url || !token) throw new Error('EXIT Riesgos no configurado (faltan RIESGOS_URL / RIESGOS_TOKEN)');
  return { url: url.replace(/\/+$/, ''), token };
}

// crmId: establecimiento del Sistema de Gestión; actividades: sus códigos de
// actividades de campo (FOR-PODA-BAJA…), para elegir la biblioteca si el
// establecimiento todavía no tiene análisis.
async function peligrosEstablecimiento(crmId, actividades) {
  const clave = crmId + '|' + [...actividades].sort().join(',');
  const c = cache.get(clave);
  if (c && Date.now() - c.en < TTL_MS) return c.datos;
  const { url, token } = config();
  const q = new URLSearchParams({ crm: crmId, actividades: actividades.join(',') });
  const resp = await fetch(`${url}/api/integracion/v1/peligros-establecimiento?${q}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  let datos = null;
  try { datos = await resp.json(); } catch { /* sin cuerpo */ }
  if (!resp.ok) {
    const err = new Error(datos?.error || `EXIT Riesgos respondió ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
  cache.set(clave, { datos, en: Date.now() });
  return datos;
}

module.exports = { peligrosEstablecimiento };
