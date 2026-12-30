// ── SECTORES Y LUGARES DE UNA CONSTANCIA (24/12/2026, pedido de Rogelio) ─────
// La empresa visitada va aparte del lugar: una misma constancia puede tener
// sectores de un establecimiento y frentes en la vía pública, con coordenadas.
//   datos.lugares = [{ tipo, nombre, sectores: [], lat, lng, precision, hora, destino_id, base }]
//     tipo 'establecimiento' → nombre = planta o edificio
//     tipo 'via_publica'     → nombre = referencia (esquina, poste, dirección)
//     destino_id → establecimiento elegido del menú (28/12/2026); en la vía pública es
//     el que el sector tiene como base, y base es su nombre.
// Los sectores que se usan se guardan en la empresa para ofrecerlos la próxima vez.
// La parte de arriba no usa la pantalla: la comparte el servidor.
(function (global) {
  'use strict';
  const VIA_PUBLICA = 'Vía pública u otro lugar (se define en la visita)';
  const TITULO = { establecimiento: 'Establecimiento', via_publica: 'Vía pública u otro lugar' };
  const esViaPublica = domicilio => String(domicilio || '').trim().toLowerCase().startsWith('vía pública');
  const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const num = (v, tope) => { const n = v === null || v === '' || v === undefined ? NaN : Number(v); return Number.isFinite(n) && Math.abs(n) <= tope ? n : null; };

  function limpiarSectores(lista, max = 60) {
    const vistos = new Set(), out = [];
    for (const s of Array.isArray(lista) ? lista : []) {
      const t = txt(s, 80);
      if (!t || vistos.has(t.toLowerCase())) continue;
      vistos.add(t.toLowerCase()); out.push(t);
      if (out.length >= max) break;
    }
    return out;
  }
  // ── Móviles: { numero, tipo, equipos: [], sector, destino_id } (28/12/2026) ──
  const TIPOS_MOVIL = ['Camioneta cabina simple', 'Camioneta cabina doble', 'Utilitario', 'Camión', 'Camión grúa', 'Otro'];
  const EQUIPOS_MOVIL = ['Escalera simple con extensible', 'Escalera doble con extensible', 'Hidrogrúa', 'Barquilla', 'Guindola'];
  function limpiarMoviles(lista, max = 20) {
    const vistos = new Set(), out = [];
    for (const m of Array.isArray(lista) ? lista : []) {
      const numero = txt(m?.numero, 30), k = numero.toLowerCase(), id = Number(m?.destino_id);
      if (!numero || vistos.has(k)) continue;
      vistos.add(k);
      out.push({ numero, tipo: txt(m.tipo, 60), equipos: limpiarSectores(m.equipos, 10), sector: txt(m.sector, 80),
        ...(Number.isInteger(id) && id > 0 ? { destino_id: id } : {}), ...(m.visto ? { visto: txt(m.visto, 30) } : {}) });
      if (out.length >= max) break;
    }
    return out;
  }
  const nombreMovil = m => /^\d/.test(m.numero) ? 'Móvil ' + m.numero : m.numero;
  // Lista de móviles de un destino: el último dato cargado reemplaza al anterior.
  function sumarMoviles(actuales, nuevos, cuando) {
    const visto = cuando || new Date().toISOString();
    return limpiarMoviles([...limpiarMoviles(nuevos, 200).map(m => ({ ...m, visto })), ...limpiarMoviles(actuales, 500)], 500);
  }
  // Todos los del cliente; si un número está en dos establecimientos, vale el último.
  const movilesDe = destinos => limpiarMoviles((destinos || []).flatMap(d => limpiarMoviles(d.moviles, 500)).sort((a, b) => String(b.visto || '').localeCompare(String(a.visto || ''))), 500);
  // Para la planilla de vehículos: cada móvil con el renglón de lugar que le toca.
  function movilesConLugar(lugares) {
    return limpiar(lugares).flatMap(l => (l.moviles || []).map(m => ({ etiqueta: nombreMovil(m), lugar: [m.sector || l.sectores[0], nombreDe(l)].filter(Boolean).join(' · ') })));
  }

  function limpiar(lugares) {
    return (Array.isArray(lugares) ? lugares : []).filter(l => l && TITULO[l.tipo]).slice(0, 30).map(l => {
      const lat = num(l.lat, 90), lng = num(l.lng, 180), ok = lat !== null && lng !== null;
      const destino = Number(l.destino_id), propio = Number.isInteger(destino) && destino > 0 ? { destino_id: destino, ...(l.base ? { base: txt(l.base, 200) } : {}) } : {};
      const moviles = l.tipo === 'via_publica' ? limpiarMoviles(l.moviles) : [];
      return { ...propio, ...(moviles.length ? { moviles } : {}), tipo: l.tipo, nombre: txt(l.nombre, 200), sectores: limpiarSectores(l.sectores, 30),
        lat: ok ? lat : null, lng: ok ? lng : null, precision: ok ? num(l.precision, 1e6) : null, hora: ok && l.hora ? txt(l.hora, 40) : null };
    });
  }
  const nombreDe = l => txt(l.nombre, 200) || (l.tipo === 'via_publica' ? 'Vía pública' : '');
  // Un renglón por sector y lugar, para elegir en qué lugar se hace cada chequeo.
  function etiquetas(lugares) {
    const out = [], vistos = new Set();
    for (const l of limpiar(lugares)) for (const s of l.sectores.length ? l.sectores : [null]) {
      const texto = [s, nombreDe(l)].filter(Boolean).join(' · ');
      if (texto && !vistos.has(texto)) { vistos.add(texto); out.push({ texto, sector: s }); }
    }
    return out;
  }
  function resumen(lugares) {
    return limpiar(lugares).map(l => [l.sectores.join(', '), nombreDe(l)].filter(Boolean).join(' · ')).filter(Boolean).join(' / ');
  }
  // Hora argentina en que se tomó la ubicación.
  function horaDe(l) {
    const d = l && l.hora ? new Date(l.hora) : null;
    return d && !isNaN(d) ? d.toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '') : '';
  }
  const mapa = l => `https://www.google.com/maps?q=${l.lat},${l.lng}`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function htmlInforme(lugares) {
    const ls = limpiar(lugares).filter(l => l.nombre || l.sectores.length || l.lat !== null);
    if (!ls.length) return '';
    return `<div style="font-size:11px;font-weight:700;color:#555;text-transform:uppercase;margin:6px 0 4px">Sectores y lugares visitados</div>
      <table><tr><th style="width:28%">Lugar</th><th>Sector</th><th style="width:28%">Ubicación GPS</th><th style="width:17%">Fecha y hora</th></tr>
      ${ls.map(l => `<tr><td style="font-weight:600">${esc(nombreDe(l) || '—')}</td><td>${esc(l.sectores.join(', ') || '—')}${l.base ? `<div style="font-size:10px;color:#666">Base: ${esc(l.base)}</div>` : ''}</td>
        <td style="font-size:10.5px">${l.lat !== null ? `<a href="${esc(mapa(l))}" style="color:#1a6aaa">${l.lat.toFixed(6)}, ${l.lng.toFixed(6)}</a>${l.precision ? ` (±${Math.round(l.precision)} m)` : ''}` : '—'}</td><td style="font-size:10.5px">${esc(horaDe(l) || '—')}</td></tr>${l.moviles ? `<tr><td colspan="4" style="font-size:11px"><b>Móviles:</b> ${l.moviles.map(m => esc(nombreMovil(m) + (m.sector ? ' (' + m.sector + ')' : '') + ([m.tipo, ...m.equipos].some(Boolean) ? ': ' + [m.tipo, ...m.equipos].filter(Boolean).join(', ') : ''))).join(' · ')}</td></tr>` : ''}`).join('')}</table>`;
  }

  // ── Menú de establecimientos de un cliente (28/12/2026) ──
  const sinAcentos = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  // Junta los destinos por cliente del Sistema de Gestión. Solo interesan los
  // clientes con más de un establecimiento, o con sectores ya cargados.
  function agrupar(destinos, establecimientos) {
    const grupos = new Map();
    for (const e of establecimientos || []) {
      const d = (destinos || []).find(x => x.id === e.destino_id);
      if (!d || !e.cliente?.id) continue;
      if (!grupos.has(e.cliente.id)) grupos.set(e.cliente.id, { clienteId: e.cliente.id, nombre: txt(e.cliente.razonSocial, 200), items: [], contactos: [] });
      for (const c of e.contactos || []) grupos.get(e.cliente.id).contactos.push({ id: String(c.id), nombre: c.nombre || '', cargo: c.cargo || '', email: c.email || '', establecimiento: txt(e.nombre, 200) });
      const sectores = limpiarSectores(d.sectores), detalle = d.sectores_detalle || {};
      const calle = new Set(limpiarSectores(detalle.via_publica).map(s => s.toLowerCase()));
      grupos.get(e.cliente.id).items.push({ id: d.id, nombre: d.nombre, corto: txt(e.nombre, 200) || d.nombre, domicilio: d.domicilio || '', localidad: d.localidad || '',
        sectores, afuera: sectores.filter(s => calle.has(s.toLowerCase())), sinPersonal: detalle.sin_personal === true, responsables: detalle.responsables || {} });
    }
    const salida = [...grupos.values()].filter(g => g.items.length > 1 || g.items.some(i => i.sectores.length));
    for (const g of salida) g.items.sort((a, b) => a.corto.localeCompare(b.corto, 'es', { numeric: true }));
    return salida;
  }
  // Responsable de cada sector visitado: un contacto del cliente en el Sistema de Gestión.
  function responsablesDe(grupos, lugares) {
    const out = [], vistos = new Set();
    for (const l of limpiar(lugares)) {
      const g = l.destino_id && (grupos || []).find(x => x.items.some(i => i.id === l.destino_id));
      if (!g) continue;
      const suyo = g.items.find(x => x.id === l.destino_id);
      for (const s of l.sectores) {
        // En un mismo frente puede haber sectores que dependen de otro establecimiento.
        const i = suyo.sectores.includes(s) ? suyo : g.items.find(x => x.sectores.includes(s)) || suyo;
        const k = i.id + '|' + s.toLowerCase();
        if (vistos.has(k)) continue;
        vistos.add(k);
        const c = g.contactos.find(x => x.id === i.responsables[s.toLowerCase()]);
        out.push({ sector: s, nombre: c ? c.nombre : '', emails: c ? c.email.split(/[,;\s]+/).filter(e => e.includes('@')) : [] });
      }
    }
    return out;
  }
  // Un lugar por establecimiento con sus sectores, y uno por cada frente en la calle.
  function desdeMarcas(grupo, marcas) {
    const out = [];
    for (const m of marcas) {
      const i = grupo.items.find(x => x.id === m.id);
      if (!i) continue;
      if (m.tipo === 'calle') { out.push({ tipo: 'via_publica', nombre: '', sectores: [m.sector], lat: null, lng: null, destino_id: i.id, base: i.corto }); continue; }
      let l = out.find(x => x.tipo === 'establecimiento' && x.destino_id === i.id);
      if (!l) out.push(l = { tipo: 'establecimiento', nombre: i.corto, sectores: [], lat: null, lng: null, destino_id: i.id });
      if (m.sector) l.sectores.push(m.sector);
    }
    return out;
  }
  // Suma lugares a los que ya están: el mismo establecimiento no se repite.
  function unir(actuales, nuevos) {
    const out = [...actuales];
    for (const n of nuevos) {
      const l = n.tipo === 'establecimiento' && out.find(x => x.tipo === n.tipo && x.destino_id === n.destino_id);
      if (l) l.sectores = limpiarSectores([...(l.sectores || []), ...n.sectores], 30); else out.push(n);
    }
    return out.slice(0, 30);
  }
  // La visita programada guarda los sectores en el motivo; al abrir la constancia se recuperan.
  const MOTIVO = 'Sectores: ';
  function aDestinos(grupo, lugares) {
    const out = [];
    for (const l of lugares) {
      const i = grupo.items.find(x => x.id === l.destino_id), via = l.tipo === 'via_publica';
      const ya = via && out.find(x => x.id === i.id && x.via);
      if (ya) ya.sectores.push(...l.sectores); else out.push({ id: i.id, via, i, sectores: [...l.sectores] });
    }
    return out.map(({ via, i, sectores }) => ({ cliente_nombre: i.nombre, domicilio: via ? VIA_PUBLICA : [i.domicilio, i.localidad].filter(Boolean).join(', '),
      motivo: sectores.length ? MOTIVO + sectores.join(', ') : '', lat: null, lng: null }));
  }
  function desdeVisita(destinos) {
    const out = [];
    for (const d of destinos || []) {
      const via = esViaPublica(d.domicilio), motivo = String(d.motivo || '');
      const sectores = motivo.startsWith(MOTIVO) ? limpiarSectores(motivo.slice(MOTIVO.length).split(','), 30) : [];
      const propio = d.destino_id ? { destino_id: d.destino_id, ...(via && sectores.length && d.corto ? { base: d.corto } : {}) } : {};
      if (via) for (const s of sectores.length ? sectores : [null]) out.push({ tipo: 'via_publica', nombre: '', sectores: s ? [s] : [], lat: null, lng: null, ...propio });
      else if (sectores.length) out.push({ tipo: 'establecimiento', nombre: d.corto || d.cliente_nombre || '', sectores, lat: null, lng: null, ...propio });
    }
    return out.slice(0, 30);
  }

  // Localidad completa en la constancia (30/12/2026, pedido de Rogelio): «Colon» sale como
  // «Colón, Entre Ríos». Solo las de esta lista; las demás quedan como se escribieron.
  const ENTRE_RIOS = new Map(['Basavilbaso', 'Chajarí', 'Colón', 'Concepción del Uruguay', 'Concordia', 'Crespo', 'Diamante', 'Federación', 'Federal', 'Gualeguay',
    'Gualeguaychú', 'La Paz', 'Los Charrúas', 'Nogoyá', 'Paraná', 'Pedernal', 'Rosario del Tala', 'San José', 'San José de Feliciano', 'San Salvador', 'Santa Ana', 'Sauce', 'Ubajay',
    'Urdinarrain', 'Victoria', 'Villa del Rosario', 'Villa Elisa', 'Villaguay', 'Depto. Colón', 'Depto. Concordia'].map(n => [sinAcentos(n), n]));
  for (const [corto, n] of [['c. del uruguay', 'Concepción del Uruguay'], ['cdu', 'Concepción del Uruguay'], ['feliciano', 'San José de Feliciano']]) ENTRE_RIOS.set(corto, n);
  /** «Ruta 14 km 1, Colon» → «Ruta 14 km 1, Colón, Entre Ríos». */
  function direccionCompleta(dir) {
    const t = String(dir ?? ''), m = t.match(/^(.*(?:,\s*| — ))?([^,]+?)\s*$/), n = m && ENTRE_RIOS.get(sinAcentos(m[2]));
    return n ? (m[1] || '') + n + ', Entre Ríos' : t;
  }
  /** «Empresa — dirección, localidad»: completa la dirección, nunca el nombre. */
  function empresaCompleta(texto) {
    const t = String(texto ?? ''), i = t.indexOf(' — ');
    return i < 0 ? t : t.slice(0, i + 3) + direccionCompleta(t.slice(i + 3));
  }

  const publico = { direccionCompleta, empresaCompleta, TIPOS_MOVIL, EQUIPOS_MOVIL, limpiarMoviles, nombreMovil, sumarMoviles, movilesDe, movilesConLugar, responsablesDe, sinAcentos, agrupar, desdeMarcas, unir, aDestinos, desdeVisita, VIA_PUBLICA, esViaPublica, limpiar, limpiarSectores, etiquetas, resumen, horaDe, htmlInforme };
  if (typeof module !== 'undefined' && module.exports) { module.exports = publico; return; }

  // ── Pantalla (paso 1 de la constancia). Usa CONST_STATE, api y toast de index.html ──
  const lista = () => (CONST_STATE.datos.lugares = CONST_STATE.datos.lugares || []);
  function empresa() {
    const n = String(CONST_STATE.datos.establecimiento_sector || '').split(' — ')[0].trim().toLowerCase();
    return (_destinosCache || []).find(d => d.id === CONST_STATE.destinoId) || (n && (_destinosCache || []).find(d => String(d.nombre || '').trim().toLowerCase() === n)) || null;
  }
  // Establecimiento propio del lugar (elegido del menú) o, si no tiene, la empresa.
  const destinoDe = l => (l.destino_id && (_destinosCache || []).find(d => d.id === Number(l.destino_id))) || null;
  const grupo = () => Establecimientos.grupoDe(CONST_STATE.destinoId) || Establecimientos.grupoDeNombre(CONST_STATE.datos.establecimiento_sector)
    || Establecimientos.grupoDe(lista().find(l => l.destino_id)?.destino_id);
  function opcionesSector(l) {
    // Solo los sectores del establecimiento (o de la base, si es en la calle), sin
    // mezclar los de otros establecimientos del cliente (pedido de Rogelio, 28/12/2026).
    const d = destinoDe(l) || (grupo() && empresa());
    // En la calle, solo los que trabajan afuera: los fijos (almacenes, laboratorio…) no.
    const afuera = l.tipo === 'via_publica' && d ? (grupo()?.items.find(i => i.id === d.id)?.afuera || []) : [];
    if (d) return limpiarSectores([...(afuera.length ? afuera : d.sectores || []), ...(l.sectores || [])]);
    return limpiarSectores([...(empresa()?.sectores || []), ...lista().flatMap(x => x.sectores || []), ...(l.sectores || [])]);
  }
  function repintar() { guardarDatosPasoActual(); renderConstanciaPaso(); guardarConstanciaTrasAccion(); }

  const textoGps = l => `✓ ${l.lat}, ${l.lng}${l.precision ? ` (±${l.precision} m)` : ''}${horaDe(l) ? ' · ' + horaDe(l) : ''}${l.precision > 50 ? ' · ⚠ poco precisa: volvé a tomarla a cielo abierto' : ''}`;

  function html() {
    const ls = lista();
    return `<div class="form-group" id="ci-lugares"><label>Sectores y lugares visitados</label>
      <div style="font-size:12px;color:var(--text2);margin-bottom:8px">Sumá uno por cada establecimiento o frente de trabajo.</div>
      ${grupo() ? '<button type="button" class="btn btn-primary" onclick="Establecimientos.paraConstancia()" style="width:100%;margin-bottom:10px">🏢 Elegir establecimientos y sectores</button>' : ''}
      ${ls.map((l, i) => {
        const via = l.tipo === 'via_publica';
        return `<div data-lugar="${i}" style="background:var(--bg3);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><b style="font-size:13px">${via ? '🛣' : '🏭'} ${TITULO[l.tipo]}</b>${l.base ? `<span style="font-size:12px;color:var(--text2);flex:1;margin-left:8px">base en ${esc(l.base)}</span>` : ''}
            <button type="button" onclick="Lugares.quitar(${i})" title="Quitar" style="background:none;border:none;color:var(--red);font-size:18px;cursor:pointer">✕</button></div>
          <input type="text" value="${esc(l.nombre || '')}" oninput="Lugares.escribir(${i},this.value)" placeholder="${via ? 'Esquina, dirección, poste o referencia' : 'Planta o edificio'}" style="width:100%;box-sizing:border-box;margin-bottom:8px">
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">${opcionesSector(l).map(s => {
            const on = (l.sectores || []).some(x => x.toLowerCase() === s.toLowerCase());
            return `<button type="button" data-s="${esc(s)}" onclick="Lugares.sector(${i},this.dataset.s)" style="border-radius:20px;padding:6px 12px;font-size:13px;cursor:pointer;border:1px solid ${on ? 'var(--accent)' : 'var(--border)'};background:${on ? 'rgba(0,212,255,.25)' : 'transparent'};color:${on ? 'var(--accent)' : 'var(--text2)'}">${on ? '✓ ' : ''}${esc(s)}</button>`; }).join('')}</div>
          <div style="display:flex;gap:8px;margin-bottom:8px"><input type="text" id="ci-sector-nuevo-${i}" onchange="Lugares.sectorNuevo(${i},true)" placeholder="Otro sector (varios: separalos con coma)" style="flex:1;min-width:0"><button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.sectorNuevo(${i})">Agregar</button></div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.gps(${i})">📍 ${l.lat != null ? 'Actualizar ubicación' : 'Tomar ubicación'}</button>
            <span id="ci-lugar-gps-${i}" style="font-size:12px;color:${l.lat != null ? 'var(--green)' : 'var(--text3)'}">${l.lat != null ? textoGps(l) : via ? 'Falta la ubicación' : 'Opcional'}</span></div>${Moviles.html(l, i)}</div>`;
      }).join('')}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.agregar('via_publica')">+ 🛣 Vía pública u otro lugar</button>
      <button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.agregar('establecimiento')">+ 🏭 Establecimiento</button></div></div>`;
  }
  function agregar(tipo) {
    if (lista().length >= 30) return toast('Se pueden cargar hasta 30 lugares', 'info');
    lista().push({ tipo, nombre: '', sectores: [], lat: null, lng: null });
    repintar();
  }
  function sumar(nuevos) {
    guardarDatosPasoActual();
    CONST_STATE.datos.lugares = unir(lista(), nuevos);
    renderConstanciaPaso(); guardarConstanciaTrasAccion();
  }
  function quitar(i) { lista().splice(i, 1); repintar(); }
  function escribir(i, v) { const l = lista()[i]; if (l) l.nombre = v; }
  function sector(i, s) {
    const l = lista()[i]; if (!l) return;
    const k = (l.sectores || []).findIndex(x => x.toLowerCase() === s.toLowerCase());
    if (k >= 0) l.sectores.splice(k, 1);
    else (l.sectores = l.sectores || []).push(s);
    // La base es la del primer sector elegido.
    if (l.tipo === 'via_publica' && l.sectores.length) {
      const b = (grupo()?.items || []).find(x => x.afuera.includes(l.sectores[0]));
      if (b) { l.destino_id = b.id; l.base = b.corto; }
    }
    repintar();
  }
  // callado: al salir del campo sin tocar "Agregar" (por ejemplo, con "Siguiente") no se pierde.
  async function sectorNuevo(i, callado) {
    const l = lista()[i], nuevos = limpiarSectores((document.getElementById('ci-sector-nuevo-' + i)?.value || '').split(','));
    if (!l || !nuevos.length) return;
    l.sectores = limpiarSectores([...(l.sectores || []), ...nuevos], 30);
    const e = destinoDe(l) || empresa();
    if (callado) return guardarConstanciaTrasAccion();
    repintar();
    if (!e) return;
    e.sectores = limpiarSectores([...(e.sectores || []), ...nuevos]);
    try { await ARStorage.set('cache_destinos', _destinosCache); } catch (x) { /* sin almacenamiento */ }
    // Sin señal no se pierde: el sector queda en la constancia y el servidor lo aprende al guardarla.
    try { await api('/constancias/sectores/' + e.id, { method: 'POST', body: JSON.stringify({ sectores: nuevos }) }); } catch (x) { /* idem */ }
  }
  const pedidos = new WeakSet(), enCurso = new WeakSet();
  // En zona rural el GPS arranca con un punto grueso y mejora en unos segundos: se
  // espera el bueno (hasta 40 s) y se queda con el más preciso. No necesita señal.
  function mejorPosicion(avisar) {
    return new Promise((ok, mal) => {
      let mejor = null, listo = false, id = null;
      const fin = err => {
        if (listo) return;
        listo = true; clearTimeout(t);
        if (id !== null) navigator.geolocation.clearWatch(id);
        if (mejor) ok(mejor); else mal(err || new Error('sin ubicación'));
      };
      const t = setTimeout(fin, 40000);
      id = navigator.geolocation.watchPosition(p => {
        if (!mejor || p.coords.accuracy < mejor.coords.accuracy) { mejor = p; avisar(p); }
        if (mejor.coords.accuracy <= 15) fin();
      }, e => { if (e.code === 1) fin(e); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 40000 });
      if (listo) navigator.geolocation.clearWatch(id);
    });
  }
  async function gps(i) {
    const l = lista()[i]; if (!l) return;
    if (enCurso.has(l)) return;
    enCurso.add(l); pedidos.add(l);
    const info = () => document.getElementById('ci-lugar-gps-' + lista().indexOf(l));
    if (info()) info().textContent = 'Buscando ubicación…';
    try {
      const p = await mejorPosicion(q => { if (info()) info().textContent = `Afinando la ubicación… (±${Math.round(q.coords.accuracy)} m)`; });
      Object.assign(l, { lat: Number(p.coords.latitude.toFixed(7)), lng: Number(p.coords.longitude.toFixed(7)), precision: Math.round(p.coords.accuracy), hora: new Date(p.timestamp || Date.now()).toISOString() });
      if (info()) { info().style.color = 'var(--green)'; info().textContent = textoGps(l); }
      guardarConstanciaTrasAccion();
    } catch (e) { if (info()) info().textContent = (l.lat != null ? textoGps(l) + ' · ' : '') + '⚠ No se pudo tomar la ubicación. Revisá que el GPS esté activado y probá a cielo abierto.'; }
    finally { enCurso.delete(l); }
  }
  // Al abrir el paso, toma sola la ubicación de los frentes que no la tienen.
  // Solo el último: los anteriores ya no son donde está el técnico.
  let cargando = false;
  function gpsAutomatico() {
    // Los sectores y establecimientos vienen con la lista de destinos: si no está, se busca.
    if (!Establecimientos.grupos().length && !cargando) {
      cargando = true;
      Establecimientos.cargar().then(() => {
        if ((grupo() || empresa()?.sectores?.length) && document.getElementById('ci-lugares') && !document.getElementById('ci-lugares').contains(document.activeElement)) { guardarDatosPasoActual(); renderConstanciaPaso(); }
      }).catch(() => {}).finally(() => { cargando = false; });
    }
    // Con varios frentes elegidos del menú no se sabe en cuál está: lo toca el técnico.
    const ls = lista(), faltan = ls.filter(x => x.tipo === 'via_publica' && x.lat == null);
    const i = faltan.length === 1 ? ls.indexOf(faltan[0]) : ls.length - 1, l = ls[i];
    if (l && l.destino_id && faltan.length > 1) return;
    if (l && l.tipo === 'via_publica' && l.lat == null && !pedidos.has(l)) gps(i);
  }
  global.Lugares = { ...publico, html, agregar, sumar, quitar, escribir, sector, sectorNuevo, gps, gpsAutomatico };
})(typeof window !== 'undefined' ? window : globalThis);
