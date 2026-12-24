// ── SECTORES Y LUGARES DE UNA CONSTANCIA (24/12/2026, pedido de Rogelio) ─────
// La empresa visitada va aparte del lugar: una misma constancia puede tener
// sectores de un establecimiento y frentes en la vía pública, con coordenadas.
//   datos.lugares = [{ tipo, nombre, sectores: [], lat, lng, precision, hora }]
//     tipo 'establecimiento' → nombre = planta o edificio
//     tipo 'via_publica'     → nombre = referencia (esquina, poste, dirección)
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
  function limpiar(lugares) {
    return (Array.isArray(lugares) ? lugares : []).filter(l => l && TITULO[l.tipo]).slice(0, 30).map(l => {
      const lat = num(l.lat, 90), lng = num(l.lng, 180), ok = lat !== null && lng !== null;
      return { tipo: l.tipo, nombre: txt(l.nombre, 200), sectores: limpiarSectores(l.sectores, 30),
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
  const mapa = l => `https://www.google.com/maps?q=${l.lat},${l.lng}`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function htmlInforme(lugares) {
    const ls = limpiar(lugares).filter(l => l.nombre || l.sectores.length || l.lat !== null);
    if (!ls.length) return '';
    return `<div style="font-size:11px;font-weight:700;color:#555;text-transform:uppercase;margin:6px 0 4px">Sectores y lugares visitados</div>
      <table><tr><th style="width:32%">Lugar</th><th>Sector</th><th style="width:30%">Coordenadas</th></tr>
      ${ls.map(l => `<tr><td style="font-weight:600">${esc(nombreDe(l) || '—')}</td><td>${esc(l.sectores.join(', ') || '—')}</td>
        <td style="font-size:10.5px">${l.lat !== null ? `<a href="${esc(mapa(l))}" style="color:#1a6aaa">${l.lat.toFixed(6)}, ${l.lng.toFixed(6)}</a>${l.precision ? ` (±${Math.round(l.precision)} m)` : ''}` : '—'}</td></tr>`).join('')}</table>`;
  }

  const publico = { VIA_PUBLICA, esViaPublica, limpiar, limpiarSectores, etiquetas, resumen, htmlInforme };
  if (typeof module !== 'undefined' && module.exports) { module.exports = publico; return; }

  // ── Pantalla (paso 1 de la constancia). Usa CONST_STATE, api y toast de index.html ──
  const lista = () => (CONST_STATE.datos.lugares = CONST_STATE.datos.lugares || []);
  function empresa() {
    const n = String(CONST_STATE.datos.establecimiento_sector || '').split(' — ')[0].trim().toLowerCase();
    return (_destinosCache || []).find(d => d.id === CONST_STATE.destinoId) || (n && (_destinosCache || []).find(d => String(d.nombre || '').trim().toLowerCase() === n)) || null;
  }
  function opcionesSector(l) {
    return limpiarSectores([...(empresa()?.sectores || []), ...lista().flatMap(x => x.sectores || []), ...(l.sectores || [])]);
  }
  function repintar() { guardarDatosPasoActual(); renderConstanciaPaso(); guardarConstanciaTrasAccion(); }

  function html() {
    const ls = lista();
    return `<div class="form-group" id="ci-lugares"><label>Sectores y lugares visitados</label>
      <div style="font-size:12px;color:var(--text2);margin-bottom:8px">Sumá uno por cada establecimiento o frente de trabajo.</div>
      ${ls.map((l, i) => {
        const via = l.tipo === 'via_publica';
        return `<div data-lugar="${i}" style="background:var(--bg3);border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><b style="font-size:13px">${via ? '🛣' : '🏭'} ${TITULO[l.tipo]}</b>
            <button type="button" onclick="Lugares.quitar(${i})" title="Quitar" style="background:none;border:none;color:var(--red);font-size:18px;cursor:pointer">✕</button></div>
          <input type="text" value="${esc(l.nombre || '')}" oninput="Lugares.escribir(${i},this.value)" placeholder="${via ? 'Esquina, dirección, poste o referencia' : 'Planta o edificio'}" style="width:100%;box-sizing:border-box;margin-bottom:8px">
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">${opcionesSector(l).map(s => {
            const on = (l.sectores || []).some(x => x.toLowerCase() === s.toLowerCase());
            return `<button type="button" data-s="${esc(s)}" onclick="Lugares.sector(${i},this.dataset.s)" style="border-radius:20px;padding:6px 12px;font-size:13px;cursor:pointer;border:1px solid ${on ? 'var(--accent)' : 'var(--border)'};background:${on ? 'rgba(0,212,255,.25)' : 'transparent'};color:${on ? 'var(--accent)' : 'var(--text2)'}">${on ? '✓ ' : ''}${esc(s)}</button>`; }).join('')}</div>
          <div style="display:flex;gap:8px;margin-bottom:8px"><input type="text" id="ci-sector-nuevo-${i}" onchange="Lugares.sectorNuevo(${i},true)" placeholder="Otro sector (varios: separalos con coma)" style="flex:1;min-width:0"><button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.sectorNuevo(${i})">Agregar</button></div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.gps(${i})">📍 ${l.lat != null ? 'Actualizar ubicación' : 'Tomar ubicación'}</button>
            <span id="ci-lugar-gps-${i}" style="font-size:12px;color:${l.lat != null ? 'var(--green)' : 'var(--text3)'}">${l.lat != null ? `✓ ${l.lat}, ${l.lng}${l.precision ? ` (±${l.precision} m)` : ''}` : via ? 'Falta la ubicación' : 'Opcional'}</span></div></div>`;
      }).join('')}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.agregar('via_publica')">+ 🛣 Vía pública u otro lugar</button>
      <button type="button" class="btn btn-secondary btn-sm" onclick="Lugares.agregar('establecimiento')">+ 🏭 Establecimiento</button></div></div>`;
  }
  function agregar(tipo) {
    if (lista().length >= 30) return toast('Se pueden cargar hasta 30 lugares', 'info');
    lista().push({ tipo, nombre: '', sectores: [], lat: null, lng: null });
    repintar();
  }
  function quitar(i) { lista().splice(i, 1); repintar(); }
  function escribir(i, v) { const l = lista()[i]; if (l) l.nombre = v; }
  function sector(i, s) {
    const l = lista()[i]; if (!l) return;
    const k = (l.sectores || []).findIndex(x => x.toLowerCase() === s.toLowerCase());
    if (k >= 0) l.sectores.splice(k, 1); else (l.sectores = l.sectores || []).push(s);
    repintar();
  }
  // callado: al salir del campo sin tocar "Agregar" (por ejemplo, con "Siguiente") no se pierde.
  async function sectorNuevo(i, callado) {
    const l = lista()[i], nuevos = limpiarSectores((document.getElementById('ci-sector-nuevo-' + i)?.value || '').split(','));
    if (!l || !nuevos.length) return;
    l.sectores = limpiarSectores([...(l.sectores || []), ...nuevos], 30);
    const e = empresa();
    if (callado) return guardarConstanciaTrasAccion();
    repintar();
    if (!e) return;
    e.sectores = limpiarSectores([...(e.sectores || []), ...nuevos]);
    try { await ARStorage.set('cache_destinos', _destinosCache); } catch (x) { /* sin almacenamiento */ }
    // Sin señal no se pierde: el sector queda en la constancia y el servidor lo aprende al guardarla.
    try { await api('/constancias/sectores/' + e.id, { method: 'POST', body: JSON.stringify({ sectores: nuevos }) }); } catch (x) { /* idem */ }
  }
  const pedidos = new WeakSet();
  async function gps(i) {
    const l = lista()[i]; if (!l) return;
    pedidos.add(l);
    const info = () => document.getElementById('ci-lugar-gps-' + lista().indexOf(l));
    if (info()) info().textContent = 'Buscando ubicación…';
    try {
      const p = await new Promise((ok, mal) => navigator.geolocation.getCurrentPosition(ok, mal, { timeout: 15000, enableHighAccuracy: true, maximumAge: 0 }));
      Object.assign(l, { lat: Number(p.coords.latitude.toFixed(7)), lng: Number(p.coords.longitude.toFixed(7)), precision: Math.round(p.coords.accuracy), hora: new Date().toISOString() });
      if (info()) { info().style.color = 'var(--green)'; info().textContent = `✓ ${l.lat}, ${l.lng} (±${l.precision} m)`; }
      guardarConstanciaTrasAccion();
    } catch (e) { if (info()) info().textContent = '⚠ No se pudo tomar la ubicación. Revisá que el GPS esté activado.'; }
  }
  // Al abrir el paso, toma sola la ubicación de los frentes que no la tienen.
  // Solo el último: los anteriores ya no son donde está el técnico.
  let cargando = false;
  function gpsAutomatico() {
    // Los sectores de la empresa vienen con la lista de destinos: si no está, se busca.
    if (!(_destinosCache || []).length && !cargando) {
      cargando = true;
      cargarDestinosCache().then(() => {
        if (empresa()?.sectores?.length && document.getElementById('ci-lugares') && !document.getElementById('ci-lugares').contains(document.activeElement)) { guardarDatosPasoActual(); renderConstanciaPaso(); }
      }).catch(() => {}).finally(() => { cargando = false; });
    }
    const ls = lista(), i = ls.length - 1, l = ls[i];
    if (l && l.tipo === 'via_publica' && l.lat == null && !pedidos.has(l)) gps(i);
  }
  global.Lugares = { ...publico, html, agregar, quitar, escribir, sector, sectorNuevo, gps, gpsAutomatico };
})(typeof window !== 'undefined' ? window : globalThis);
