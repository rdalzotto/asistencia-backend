// informeExterno.js — Lee el PDF de visita que genera la app propia de un colaborador
// externo (28/12/2026, pedido de Rogelio). El PDF es digital: el texto sale exacto, con su
// posición en la hoja, así que no usa inteligencia artificial ni manda datos afuera.
// Lo que no se pudo leer queda vacío y con aviso: nunca se completa por suposición.
const crypto = require('crypto');

const limpio = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const clave = (v) => limpio(v, 1000).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const CAMPOS = {
  comitente: 'comitente', 'empresa / contratista': 'contratista', 'obra / ot': 'ot', direccion: 'direccion',
  'fecha y hora': 'fecha_hora', 'responsable de cuadrilla': 'responsable', operarios: 'operarios',
  'movil / hidrogrua': 'moviles', auditor: 'auditor', ubicacion: 'ubicacion',
};
const TITULOS = { 'resultado de la visita': 'resultado', 'desvios detectados': 'desvios', 'checklist completo': 'checklist', 'registro fotografico': 'fotos', 'registro fotografico (cont.)': 'fotos', conformidad: 'firmas' };
const RESULTADOS = { cumple: 'C', 'no cumple': 'NC', 'n/a': 'NA' };

// Textos del PDF en orden: { pag, x, y, t (tamaño), s }.
async function textos(pdf) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(pdf), { isEvalSupported: false });
  try {
    if (doc.numPages > 60) throw Object.assign(new Error('El PDF tiene demasiadas hojas'), { status: 400 });
    const out = [];
    for (let pag = 1; pag <= doc.numPages; pag++) {
      const { items } = await (await doc.getPage(pag)).getTextContent();
      for (const i of items) if (i.str && i.str.trim()) out.push({ pag, x: i.transform[4], y: i.transform[5], t: Math.abs(i.transform[0]), s: limpio(i.str, 1000) });
    }
    return { paginas: doc.numPages, items: out };
  } finally { await doc.destroy?.(); }
}

function leerCampos(items) {
  const rot = items.filter((i) => i.pag === 1 && CAMPOS[clave(i.s)]);
  const datos = {};
  for (const r of rot) {
    const mismos = rot.filter((o) => Math.abs(o.x - r.x) < 5 && o.y < r.y).map((o) => o.y);
    const fin = items.find((i) => i.pag === 1 && TITULOS[clave(i.s)]);
    const piso = Math.max(...mismos, fin && fin.pag === 1 ? fin.y : -Infinity);
    const v = items.filter((i) => i.pag === 1 && !rot.includes(i) && Math.abs(i.x - r.x) < 5 && i.y < r.y && i.y > piso + 1)
      .sort((a, b) => b.y - a.y).map((i) => i.s).join(' ');
    datos[CAMPOS[clave(r.s)]] = /^[—–-]?$/.test(v.trim()) ? '' : limpio(v);
  }
  return datos;
}

function secciones(items) {
  const s = {};
  let actual = null;
  for (const i of items) {
    if (i.t < 7.45 && i.y < 30) continue; // pie de página
    const t = TITULOS[clave(i.s)];
    if (t) { actual = t; s[t] = s[t] || []; continue; }
    if (actual) s[actual].push(i);
  }
  return s;
}

function leerChecklist(items) {
  const temas = [];
  let punto = null;
  for (const i of items) {
    const tema = temas[temas.length - 1];
    if (i.x < 300) {
      const anterior = punto;
      punto = { texto: i.s, y: i.y, pag: i.pag, t: i.t };
      // Renglón que sigue al anterior: el texto no entró en uno solo.
      if (anterior && anterior.pag === i.pag && Math.abs(anterior.t - i.t) < 0.2 && anterior.y - i.y > 1 && anterior.y - i.y < 13 && anterior.destino) {
        anterior.destino.texto = limpio(anterior.destino.texto + ' ' + i.s);
        punto = { ...anterior, y: i.y };
      }
      continue;
    }
    const r = RESULTADOS[clave(i.s)], pct = i.s.match(/^(\d{1,3})\s*%$/);
    if (!punto || Math.abs(punto.y - i.y) > 14 || punto.pag !== i.pag) continue;
    if (pct || (r === 'NA' && punto.t > 9.05)) { temas.push({ tema: punto.texto, declarado: pct ? Number(pct[1]) : null, puntos: [], vacios: [] }); punto = null; }
    // Punto que quedó sin contestar («—»): no se cuenta, pero se avisa.
    else if (tema && /^[—–-]$/.test(i.s)) { const p = { texto: punto.texto }; tema.vacios.push(p); punto.destino = p; }
    else if (r && tema) { const p = { texto: punto.texto, resultado: r }; tema.puntos.push(p); punto.destino = p; }
  }
  for (const t of temas) for (const p of [...t.puntos, ...t.vacios]) {
    p.critico = /\[cr[ií]tico\]/i.test(p.texto);
    p.texto = limpio(p.texto.replace(/\[cr[ií]tico\]/i, ''));
  }
  return temas.filter((t) => t.puntos.length || t.vacios.length);
}

function leerDesvios(items) {
  const out = [];
  let tema = '', critico = false, campo = null;
  for (const i of items) {
    if (/^\d+ desv[ií]os?$/i.test(i.s)) continue;
    if (/^no se registraron desv/i.test(i.s)) return [];
    const u = out[out.length - 1];
    const m = i.s.match(/^(Observaci[oó]n|Acci[oó]n correctiva|Ver fotos?)\s*:?\s*(.*)$/i);
    if (i.t < 7 ) { critico = /^cr[ií]tico$/i.test(i.s); continue; }
    if (m && u) {
      campo = /^obs/i.test(m[1]) ? 'observacion' : /^acc/i.test(m[1]) ? 'accion' : 'fotos';
      u[campo] = limpio([u[campo], m[2]].filter(Boolean).join(' '), 1000);
    } else if (i.t > 9.65) { tema = i.s; campo = null; }
    else if (i.t > 9.2) {
      if (u && campo === 'texto' && !critico) u.texto = limpio(u.texto + ' ' + i.s);
      else out.push({ tema, texto: i.s, critico, observacion: '', accion: '', fotos: '' });
      critico = false; campo = 'texto';
    } else if (u && campo) u[campo] = limpio(u[campo] + ' ' + i.s, 1000);
  }
  return out;
}

// Nombres al pie. El DNI puede faltar. Si firmaron o no, no se sabe por el texto: la firma
// es una imagen, y eso lo mira quien valida.
function leerFirmas(items) {
  return items.filter((x) => x.t < 8.4 && /^(auditor|responsable)/i.test(x.s)).map((i) => ({
    nombre: items.filter((o) => o.pag === i.pag && o.t > 8.4 && o.y > i.y && o.y - i.y < 32 && (o.x > 300) === (i.x > 300)).sort((a, b) => a.y - b.y)[0]?.s || '', cargo: i.s,
  }));
}

// Cumplimiento: cumple / (cumple + no cumple). Los N/A no se cuentan.
function cumplimiento(puntos) {
  const c = puntos.filter((p) => p.resultado === 'C').length, nc = puntos.filter((p) => p.resultado === 'NC').length;
  return { cumple: c, no_cumple: nc, na: puntos.length - c - nc, pct: c + nc ? Math.round((c / (c + nc)) * 100) : null };
}

// «67 NXR 607» es el móvil 67 con su patente: vale el número interno.
const soloInterno = (m) => m.match(/^(\d{1,4})[\s-]+(?:[a-z]{3}\s?\d{3}|[a-z]{2}\s?\d{3}\s?[a-z]{2})$/i)?.[1] || m;

function interpretar({ items, paginas }) {
  const avisos = [];
  const esperado = items.some((i) => clave(i.s) === 'informe de visita de higiene y seguridad');
  const c = leerCampos(items), s = secciones(items);
  const temas = leerChecklist(s.checklist || []);
  const desvios = leerDesvios(s.desvios || []);
  if (!esperado || !temas.length) return { leido: false, paginas, avisos: ['No reconozco el formato de este PDF. Se puede archivar igual, completando los datos a mano.'], temas: [], desvios: [], firmas: [] };

  const f = (c.fecha_hora || '').match(/(\d{2})\/(\d{2})\/(\d{4})(?:\D+(\d{1,2}):(\d{2}))?/);
  const g = (c.ubicacion || '').match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  const tipo = items.find((i) => i.pag === 1 && /^\d\)\s/.test(i.s));
  const vacios = temas.flatMap((t) => t.vacios), puntos = temas.flatMap((t) => t.puntos);
  const doc = {
    leido: true, paginas,
    tipo: tipo ? limpio(tipo.s.replace(/^\d\)\s*/, ''), 120) : '',
    comitente: c.comitente || '', contratista: c.contratista || '', ot: c.ot || '', direccion: c.direccion || '',
    fecha: f ? `${f[3]}-${f[2]}-${f[1]}` : '', hora: f && f[4] ? f[4].padStart(2, '0') + ':' + f[5] : '',
    responsable: c.responsable || '', operarios: /^\d{1,3}$/.test(c.operarios || '') ? Number(c.operarios) : null,
    moviles: limpio(c.moviles || '').split(/\s*[/,;]\s*/).map((x) => soloInterno(x.trim())).filter(Boolean), auditor: c.auditor || '',
    lat: g ? Number(g[1]) : null, lng: g ? Number(g[2]) : null,
    temas: temas.map(({ vacios: _, ...t }) => ({ ...t, ...cumplimiento(t.puntos) })), total: cumplimiento(puntos), sin_responder: vacios, desvios, firmas: leerFirmas(s.firmas || []),
  };
  // El responsable suele quedar vacío arriba, pero firma abajo.
  if (!doc.responsable) doc.responsable = doc.firmas.find((x) => /responsable/i.test(x.cargo))?.nombre || '';
  if (!doc.fecha) avisos.push('No pude leer la fecha.');
  if (!doc.tipo) avisos.push('No pude leer el tipo de trabajo.');
  if (vacios.length) avisos.push(`Sin responder: ${vacios.map((p) => `«${p.texto}»${p.critico ? ' (crítico)' : ''}`).join(', ')}. No se cuenta en el cumplimiento.`);
  if (!g) avisos.push('El informe no trae ubicación GPS.');
  // Control propio: el porcentaje de cada tema tiene que dar igual al que imprimió la app.
  for (const t of doc.temas) if (t.declarado !== t.pct) avisos.push(`«${t.tema}»: el informe dice ${t.declarado ?? 'N/A'}${t.declarado === null ? '' : ' %'} y sus puntos dan ${t.pct ?? 'N/A'}${t.pct === null ? '' : ' %'}. Revisalo en el PDF.`);
  if (desvios.length !== doc.total.no_cumple) avisos.push(`Hay ${doc.total.no_cumple} punto(s) «No cumple» y ${desvios.length} desvío(s) detallado(s). Revisalo en el PDF.`);
  return { ...doc, avisos };
}

// Igual contenido = igual huella, aunque el archivo se haya generado de nuevo.
function huella(doc) {
  if (!doc.leido) return null;
  const { avisos, paginas, ...resto } = doc;
  return crypto.createHash('sha256').update(JSON.stringify(resto)).digest('hex');
}
// Misma visita (fecha, hora, tipo y lugar): si cambia el contenido, es una versión corregida.
const visita = (doc) => (doc.leido && doc.fecha && doc.hora ? [doc.fecha, doc.hora, clave(doc.tipo), doc.lat, doc.lng].join('|') : null);

async function leer(pdf) {
  try { return interpretar(await textos(pdf)); }
  catch (e) {
    if (e.status) throw e;
    return { leido: false, paginas: 0, avisos: ['No pude abrir el texto de este PDF. Se puede archivar igual, completando los datos a mano.'], temas: [], desvios: [], firmas: [] };
  }
}

module.exports = { leer, interpretar, huella, visita, cumplimiento, clave, limpio };
