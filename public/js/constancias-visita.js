// ── UNA CONSTANCIA POR CLIENTE O SECTOR (30/12/2026, pedido de Rogelio) ──────
// Una visita puede ser a varios clientes o a varios sectores de uno. La programación
// es una sola, pero cada cliente o sector tiene su constancia: con su nombre, su logo
// y su firma, sin nombrar a los demás. Al tocar «Constancia» se ven todos y cuáles faltan.
(function (raiz) {
  'use strict';
  const L = typeof module !== 'undefined' && module.exports ? require('./lugares.js') : raiz.Lugares;
  const igual = s => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  /** Nombre del cliente en «Nombre — dirección, localidad». */
  const cliente = texto => igual(String(texto ?? '').split(' — ')[0]);

  /** Renglones de la visita: uno por cliente y, si se eligieron sectores, uno por sector. */
  function unidades(destinos) {
    const out = [], vistos = new Set();
    for (const d of destinos || []) {
      if (!igual(d.cliente_nombre)) continue;
      const lugares = L.desdeVisita([d]), sectores = lugares.flatMap(l => l.sectores);
      for (const s of sectores.length ? sectores : [null]) {
        const via = L.esViaPublica(d.domicilio), k = [igual(d.cliente_nombre), via, igual(s)].join('|');
        if (vistos.has(k)) continue;
        vistos.add(k);
        out.push({ nombre: d.cliente_nombre, sector: s, via, destino: s ? { ...d, motivo: 'Sectores: ' + s } : d });
      }
    }
    return out;
  }

  const esDe = (c, u) => (c.destino_id && u.destino.destino_id ? Number(c.destino_id) === Number(u.destino.destino_id) : false)
    || cliente(c.establecimiento_sector) === igual(u.nombre);
  /** Cada constancia con su renglón. Las que no se reconocen quedan en «otras». */
  function repartir(us, constancias) {
    const filas = us.map(u => ({ ...u, constancias: [] })), otras = [];
    for (const c of constancias || []) {
      const suyas = filas.filter(f => esDe(c, f));
      const sectores = L.limpiar(c.lugares).flatMap(l => l.sectores.map(igual));
      // Con sectores, la constancia va a todos los que cubre; sin sectores, solo si el cliente tiene un renglón.
      const con = suyas.filter(f => f.sector && sectores.includes(igual(f.sector)));
      const van = con.length ? con : suyas.length === 1 && (!suyas[0].sector || !sectores.length) ? suyas : suyas.filter(f => !f.sector);
      if (van.length) van.forEach(f => f.constancias.push(c)); else otras.push(c);
    }
    return { filas, otras };
  }
  /** Destinos de la visita que corresponden a la empresa escrita en la constancia. */
  function propios(destinos, establecimiento) {
    const ds = destinos || [];
    if (new Set(ds.map(d => igual(d.cliente_nombre))).size <= 1) return ds;
    return ds.filter(d => igual(d.cliente_nombre) === cliente(establecimiento));
  }

  /**
   * Lo que se repite cuando se hizo la misma actividad con otro cliente. No se copia
   * lo que es propio de cada uno: firma, lugares, personal, equipos, desvíos, planillas,
   * capacitación ni los riesgos evaluados.
   */
  function copia(c) {
    const o = c.datos || c, datos = {}, selecciones = {}, acciones = {};
    for (const k of ['hora_inicio', 'hora_fin', 'observaciones_generales']) if (o[k]) datos[k] = o[k];
    const lista = Array.isArray(c.selecciones) ? c.selecciones
      : Object.entries(c.selecciones || {}).flatMap(([categoria, xs]) => (xs || []).map(x => ({ ...x, categoria })));
    for (const s of lista) (selecciones[s.categoria] = selecciones[s.categoria] || []).push({ item_id: s.item_id ?? null, texto_libre: s.texto_libre || null, normativa_frente: s.normativa_frente || null });
    for (const k of ['verificaciones', 'indicaciones', 'charla', 'documentacion']) acciones[k] = c.acciones?.[k] || '';
    return { datos, selecciones, acciones };
  }

  const publico = { unidades, repartir, propios, cliente, copia };
  if (typeof module !== 'undefined' && module.exports) { module.exports = publico; return; }

  // ── Pantalla ──
  const ESTADO = { borrador: 'Borrador', completada: 'Completada', enviada: 'Enviada', local: 'Guardada en este equipo' };
  const boton = (clave, h, destacado) => `<button type="button" data-k="${clave}" style="display:block;width:100%;text-align:left;background:${destacado ? 'rgba(0,212,255,.12)' : 'var(--bg3)'};border:1px solid ${destacado ? 'var(--accent)' : 'var(--border)'};border-radius:10px;padding:12px;margin-top:6px;color:var(--text);cursor:pointer;font-family:var(--font);font-size:14px">${h}</button>`;

  // empezar(unidad, nueva, copiarDe) y seguir(constancia, unidad) abren la constancia.
  // agregadas: empresas sumadas en la lista que no estaban en la programación.
  function mostrar({ us, constancias, empezar, seguir, agregadas = [] }) {
    const { filas, otras } = repartir([...us, ...agregadas], constancias), todas = [...constancias];
    const nombreDe = c => String(c.establecimiento_sector || c.cliente_nombre || '').split(' — ')[0];
    const renglon = c => boton('c' + todas.indexOf(c), `<b>${escHtml(c.numero_informe || 'Sin número todavía')}</b> <span style="font-size:12px;color:var(--text2)">· ${escHtml(c.firma_pedida ? (c.firma_pedida === 'cambio' ? '✏ Pidió un cambio' : '⏳ Esperando firma del cliente') : ESTADO[c.estado] || c.estado || '')} · tocá para abrirla</span>${L.resumen(c.lugares) ? `<div style="font-size:12px;color:var(--text2);margin-top:3px">${escHtml(L.resumen(c.lugares))}</div>` : ''}`);
    const hechas = filas.filter(f => f.constancias.length).length;
    document.getElementById('modal-constancias-visita')?.remove();
    const d = document.createElement('div');
    d.id = 'modal-constancias-visita';
    d.style.cssText = 'position:fixed;inset:0;z-index:390;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:12px';
    d.innerHTML = `<div style="background:var(--bg2);border-radius:16px;padding:20px;width:100%;max-width:520px;max-height:92vh;overflow-y:auto">
      <div style="font-size:17px;font-weight:700">Constancias de esta visita</div>
      <div style="font-size:13px;color:var(--text2);margin:4px 0 14px">${filas.length > 1 ? `Una por cada cliente o sector, con su firma. Hechas: ${hechas} de ${filas.length}.` : 'Si son dos sectores o cuadrillas, hacé una para cada uno.'}</div>
      ${filas.map((f, i) => `<div style="border:1px solid var(--border);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="font-size:15px;font-weight:700">${f.via ? '🛣' : '🏭'} ${escHtml(f.nombre)}</div>
        ${f.sector || f.via ? `<div style="font-size:13px;color:var(--text2)">${escHtml([f.sector, f.via ? 'en la vía pública' : ''].filter(Boolean).join(' · '))}</div>` : ''}
        ${f.constancias.map(renglon).join('')}
        ${f.constancias.length ? `<button type="button" data-k="n${i}" style="background:none;border:none;color:var(--accent);padding:10px 0 0;cursor:pointer;font-family:var(--font);font-size:13px">+ Otra para ${escHtml(f.sector || f.nombre)} (otro sector o cuadrilla)</button>` : boton('n' + i, '<b>📋 Hacer la constancia</b>', true)
          + todas.slice(0, 4).map((c, j) => boton(`p${i}-${j}`, `Misma actividad: copiar de ${escHtml(c.numero_informe || 'la guardada en este equipo')}<div style="font-size:12px;color:var(--text2);margin-top:3px">${escHtml(nombreDe(c))} · la firma y los lugares se cargan aparte</div>`)).join('')}</div>`).join('')}
      ${otras.length ? `<div style="font-size:13px;color:var(--text2);margin-top:14px">Otras constancias de la visita</div>${otras.map(c => `<div style="font-size:14px;font-weight:700;margin-top:8px">🏭 ${escHtml(nombreDe(c))}</div>${renglon(c)}`).join('')}` : ''}
      <button type="button" data-k="otra" style="background:none;border:none;color:var(--accent);padding:12px 0 0;cursor:pointer;font-family:var(--font);font-size:14px">+ Otra empresa que funciona en el mismo lugar</button>
      <button type="button" class="btn btn-secondary" data-k="cerrar" style="width:100%;margin-top:14px">Volver</button></div>`;
    d.onclick = e => {
      const k = e.target.closest('[data-k]')?.dataset.k;
      if (!k) return;
      d.remove();
      if (k === 'otra') elegirEmpresa(u => mostrar({ us, constancias, empezar, seguir, agregadas: u ? [...agregadas, u] : agregadas }), filas);
      else if (k[0] === 'n') { const u = filas[Number(k.slice(1))]; empezar(u, constancias.length > 0 || filas.length > 1); }
      else if (k[0] === 'p') { const [i, j] = k.slice(1).split('-').map(Number); empezar(filas[i], true, todas[j]); }
      else if (k !== 'cerrar') { const c = todas[Number(k.slice(1))]; seguir(c, filas.find(f => f.constancias.includes(c)) || null); }
    };
    document.body.appendChild(d);
  }

  // Empresa de la lista de destinos que no estaba en la programación.
  function elegirEmpresa(listo, filas) {
    const ya = new Set(filas.map(f => igual(f.nombre)));
    const lista = (_destinosCache || []).filter(x => x.nombre && x.activo !== false && !ya.has(igual(x.nombre))).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const d = document.createElement('div');
    d.id = 'elegir-empresa';
    d.style.cssText = 'position:fixed;inset:0;z-index:391;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:12px';
    d.innerHTML = `<div style="background:var(--bg2);border-radius:16px;padding:20px;width:100%;max-width:460px;max-height:92vh;display:flex;flex-direction:column">
      <label for="ee-buscar" style="font-size:17px;font-weight:700">¿Qué otra empresa se visitó?</label>
      <input type="text" id="ee-buscar" placeholder="Buscar por nombre" autocomplete="off" style="width:100%;box-sizing:border-box;margin:12px 0">
      <div data-lista style="overflow-y:auto;flex:1"></div>
      <div style="font-size:12px;color:var(--text2);margin-top:10px">Si no está en la lista, primero hay que cargarla.</div>
      <button type="button" class="btn btn-secondary" data-e="volver" style="width:100%;margin-top:12px">Volver</button></div>`;
    const pintar = () => {
      const q = L.sinAcentos(d.querySelector('#ee-buscar').value);
      d.querySelector('[data-lista]').innerHTML = lista.filter(x => L.sinAcentos(x.nombre).includes(q)).map(x => `<button type="button" data-e="${x.id}" class="btn btn-secondary" style="display:block;width:100%;text-align:left;margin-bottom:6px">${escHtml(x.nombre)}${x.localidad ? `<div style="font-size:12px;color:var(--text2)">${escHtml(x.localidad)}</div>` : ''}</button>`).join('') || '<div style="font-size:13px;color:var(--text2);padding:8px 0">No hay ninguna con ese nombre.</div>';
    };
    d.querySelector('#ee-buscar').oninput = pintar;
    d.onclick = e => {
      const k = e.target.closest('[data-e]')?.dataset.e;
      if (!k) return;
      d.remove();
      const x = lista.find(y => y.id === Number(k));
      listo(x ? { nombre: x.nombre, sector: null, via: false, destino: { cliente_nombre: x.nombre, destino_id: x.id, domicilio: x.domicilio || '', localidad: x.localidad || '' } } : null);
    };
    document.body.appendChild(d);
    pintar();
  }

  raiz.ConstanciasVisita = { ...publico, mostrar };
})(typeof window !== 'undefined' ? window : globalThis);
