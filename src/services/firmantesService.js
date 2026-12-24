// Quiénes firman por cada cliente (24/12/2026, pedido de Rogelio): suelen ser
// siempre los mismos supervisores. Se arma con las firmas ya hechas y la lista
// guardada; el último que firmó va primero. El DNI no se incluye: vive solo en
// la firma de cada constancia (decisión del 27/09/2026).
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Destino de una constancia por el nombre escrito: "Empresa — dirección" o "Empresa A / Empresa B". */
function destinoPorNombre(destinos, texto) {
  const base = norm(String(texto || '').split(' — ')[0]);
  if (!base) return null;
  const buscar = (n) => destinos.find((d) => norm(d.nombre) === n) || null;
  return buscar(base) || buscar(norm(base.split(' / ')[0]));
}

/** firmas: [{ lugar, nombre_apellido, cargo, fecha }], guardados: [{ destino_id, nombre_apellido, cargo, creado_en, activo }] */
function armarLista(destinos, firmas, guardados) {
  const porClave = new Map(), ocultos = new Set();
  for (const g of guardados) if (g.activo === false) ocultos.add(g.destino_id + '|' + norm(g.nombre_apellido));
  const sumar = (destino_id, p, fecha) => {
    const nombre = String(p.nombre_apellido || '').replace(/\s+/g, ' ').trim();
    const k = destino_id + '|' + norm(nombre), t = new Date(fecha || 0).getTime() || 0;
    if (!norm(nombre) || ocultos.has(k)) return;
    const ya = porClave.get(k);
    if (!ya) porClave.set(k, { destino_id, nombre_apellido: nombre, cargo: p.cargo || '', t });
    else if (t >= ya.t) Object.assign(ya, { nombre_apellido: nombre, cargo: p.cargo || ya.cargo, t });
  };
  for (const g of guardados) sumar(g.destino_id, g, g.creado_en);
  for (const f of firmas) { const d = destinoPorNombre(destinos, f.lugar); if (d) sumar(d.id, f, f.fecha); }
  return [...porClave.values()].sort((a, b) => b.t - a.t).map(({ t, ...r }) => r);
}

module.exports = { destinoPorNombre, armarLista };
