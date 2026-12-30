// Firma del cliente a distancia (30/12/2026, pedido de Rogelio): una opción más del paso
// Firmas, para cuando el responsable se fue o está en otro sector. Se le manda un enlace por
// WhatsApp, lee la constancia en su celular y firma, o pide un cambio; la versión corregida la
// ve en el mismo enlace. Sin señal el pedido queda anotado y el enlace se arma al volver.
// Guardado en la tablet: constancia_firma_pedido_<id> (falta armar el enlace) y
// constancia_firma_enlace_<id> (enlace armado, para volver a mandarlo desde este equipo).
window.FirmaRemota = (function () {
  const $ = (i) => document.getElementById(i);
  const AR = { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
  const dia = (f) => new Date(f).toLocaleString('es-AR', AR).replace(',', '');
  const fechaHora = (f) => new Date(f).toLocaleString('es-AR', { ...AR, year: 'numeric' }).replace(',', '');
  const idActual = () => String(CONST_STATE.constanciaId || '');
  const idReal = () => (/^\d+$/.test(idActual()) ? idActual() : null);
  const firmada = () => !!CONST_STATE.firmas?.cliente?.firma_svg;
  const PEDIDO = 'constancia_firma_pedido_', ENLACE = 'constancia_firma_enlace_';
  const empresaDe = (t) => String(t || '').split(' — ')[0];
  const CAJA = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:800;display:flex;align-items:center;justify-content:center;padding:16px';
  const BTN_CERRAR = '<button onclick="FirmaRemota.cerrar()" class="btn btn-secondary" style="width:100%;margin-top:8px">Cerrar</button>';
  let ocupado = false;

  function ventana(html, id = 'modal-firma-remota', zIndex = 800) {
    $(id)?.remove();
    const o = document.createElement('div');
    o.id = id; o.style.cssText = CAJA; o.style.zIndex = zIndex;
    o.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Firma del cliente" style="background:var(--bg);border-radius:12px;padding:20px;max-width:440px;width:100%;max-height:92vh;overflow:auto">${html}</div>`;
    document.body.appendChild(o);
    return o;
  }
  const cerrar = () => $('modal-firma-remota')?.remove();
  const nuevoBoton = (t, fn, clase = 'btn btn-secondary btn-sm') => { const b = document.createElement('button'); b.type = 'button'; b.className = clase; b.textContent = t; b.style.margin = '6px 6px 0 0'; b.onclick = fn; return b; };

  // ── Paso Firmas ──
  /** Va en el recuadro del cliente, a la par de firmar en la tablet. */
  function boton() {
    if (firmada()) return '';
    setTimeout(estado, 0);
    return `<button onclick="FirmaRemota.abrir()" class="btn btn-secondary" style="width:100%;margin-top:8px">📲 Firma a distancia</button>
      <div id="firma-remota-estado" style="font-size:12px;color:var(--text2);margin-top:6px">Si se fue o está en otro sector, le mandás un enlace: la lee y la firma desde su celular.</div>`;
  }

  function linea(texto, alerta, botones = []) {
    const d = $('firma-remota-estado');
    if (!d) return;
    d.style.color = alerta ? '#f5a623' : ''; d.style.whiteSpace = 'pre-line';
    d.textContent = texto;
    if (botones.length) { const x = document.createElement('div'); x.append(...botones); d.append(x); }
  }

  async function estado() {
    const id = idActual();
    const anotado = await ARStorage.get(PEDIDO + id).catch(() => null);
    if (idActual() !== id || firmada()) return;
    if (anotado) {
      linea('📴 Pedido anotado para ' + anotado.nombre + '. Cuando haya señal y cierres esta constancia, el enlace se arma solo y lo ves en Visitas, en «Firmas a distancia».', false,
        [nuevoBoton('Quitar el pedido', async () => { await ARStorage.del(PEDIDO + id); renderConstanciaPaso(); })]);
      if (!idReal()) return;
    }
    if (!idReal() || !navigator.onLine) return;
    let p;
    try { ({ pedido: p } = await api('/firmas-remotas/constancia/' + id)); } catch { return; }
    if (idActual() !== id || firmada()) return;
    CONST_STATE.firmaPedida = p && !p.firmada_en ? (p.cambio_pedido ? 'cambio' : 'esperando') : null;
    actualizarBadgeEstadoConstancia();
    if (!p) return;
    if (p.firmada_en) { // firmó mientras la constancia estaba abierta acá
      try {
        const c = await api('/constancias/' + id), f = c.firmas?.find((x) => x.tipo === 'cliente');
        if (f && idActual() === id && !firmada()) {
          CONST_STATE.firmas.cliente = f; CONST_STATE.estadoConstancia = c.estado;
          actualizarBadgeEstadoConstancia();
          if ($('firma-remota-estado')) renderConstanciaPaso();
          toast('Ya firmó ' + f.nombre_apellido + ' ✓', 'success');
        }
      } catch {}
      return;
    }
    const enlace = await ARStorage.get(ENLACE + id).catch(() => null);
    const anular = nuevoBoton('Anular el pedido', async () => {
      if (!confirm('¿Anular el pedido de firma? El enlace que mandaste deja de servir.')) return;
      try { await api('/firmas-remotas/constancia/' + id, { method: 'DELETE' }); await ARStorage.del(ENLACE + id); toast('Pedido anulado', 'success'); CONST_STATE.firmaPedida = null; renderConstanciaPasos(); renderConstanciaPaso(); } catch (e) { toast(e.message || 'No se pudo anular', 'error'); }
    });
    const mandar = (t) => nuevoBoton(t, nuevaVersion, 'btn btn-primary btn-sm');
    const previo = p.previas.filter((v) => v.cambio_pedido).map((v) => `\n✔ Cambio pedido el ${dia(v.cambio_en)}: «${v.cambio_pedido}»`).join('');
    const pedido = p.cambio_pedido ? `✏ ${p.nombre} pidió un cambio (${dia(p.cambio_en)}):\n«${p.cambio_pedido}»\n` : '';
    if (p.cambio) linea(`${pedido}La constancia cambió desde que la mandaste, así que ${p.nombre} no la puede firmar todavía. Cuando termines, mandale la versión corregida: la ve en el mismo enlace.${previo}`, true, [mandar('Mandar la versión corregida'), anular]);
    else if (p.cambio_pedido) linea(pedido + 'Corregí la constancia y después mandale la versión nueva desde acá.' + previo, true, [anular]);
    else if (p.vencida) linea('El enlace para ' + p.nombre + ' venció sin firmar.' + previo, true, [mandar('Habilitarlo 7 días más'), anular]);
    else linea((p.vista_en ? '👀 ' + p.nombre + ' ya la abrió, falta que firme.' : '⏳ Esperando la firma de ' + p.nombre + ': todavía no la abrió.') + ' Vence el ' + dia(p.vence_en) + '.' + previo, false,
      [...(enlace ? [nuevoBoton('Mandar de nuevo', () => mostrarEnlace(enlace))] : []), anular]);
  }

  // ── Pedir la firma ──
  async function abrir() {
    const f = CONST_STATE.firmas?.cliente || {}, sinSenal = !idReal() || !navigator.onLine;
    ventana(`<div style="font-size:16px;font-weight:700;margin-bottom:6px">Firma a distancia</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px">${sinSenal ? '📴 Ahora no hay señal. Dejá anotado quién firma: cuando vuelva, el enlace se arma solo y te aviso para que lo mandes.' : 'Le llega un enlace para leer la constancia y firmarla, o pedirte un cambio.'}</div>
      ${CONST_STATE.firmaPedida ? '<div style="font-size:13px;color:#f5a623;margin-bottom:12px">Ya hay un enlace mandado. Si creás otro, ese deja de servir. Usalo solo si va a firmar otra persona o si se perdió.</div>' : ''}
      <div id="fr-conocidos" style="display:flex;flex-wrap:wrap;gap:6px"></div>
      <div class="form-group"><label for="fr-nombre">¿Quién firma?</label><input type="text" id="fr-nombre" style="width:100%" maxlength="120" placeholder="Nombre y apellido" value="${escHtml(f.nombre_apellido || '')}"></div>
      <div class="form-group"><label for="fr-cargo">Cargo (si lo sabés)</label><input type="text" id="fr-cargo" style="width:100%" maxlength="120" value="${escHtml(f.cargo || '')}"></div>
      <button id="fr-crear" onclick="FirmaRemota.crear()" class="btn btn-primary" style="width:100%">${sinSenal ? 'Dejar anotado' : 'Crear el enlace'}</button>${BTN_CERRAR}`);
    try { // quienes ya firmaron por esta empresa, para no escribirlos
      const destino = await empresaDeFirma();
      const lista = destino ? ((await ARStorage.get('cache_firmantes')) || await api('/constancias/responsables-destino?destino_id=' + destino)).filter((r) => r.destino_id == destino).slice(0, 4) : [];
      for (const r of lista) $('fr-conocidos')?.append(nuevoBoton(r.nombre_apellido, () => { $('fr-nombre').value = r.nombre_apellido; $('fr-cargo').value = r.cargo || ''; }));
    } catch {}
  }

  // Lo que ve quien firma tiene que ser lo cargado acá: primero se guarda y se comprueba.
  async function subirTodo(id) {
    await guardarConstanciaActual();
    if (await ARStorage.get('constancia_pendiente_sync_' + id)) throw Object.assign(new Error('No se pudo subir la constancia. Probá de nuevo con señal.'), { isNetworkError: true });
    const { tecnico, responsable_exit } = CONST_STATE.firmas || {};
    await enviarFirmasConstancia(id, { tecnico, responsable_exit });
  }

  async function pedir(id, nombre, cargo) {
    const { paginas, numero } = await generarPDFConstancia(true);
    const r = await api('/firmas-remotas/constancia/' + id, { method: 'POST', body: JSON.stringify({ nombre, cargo, paginas }) });
    const url = location.origin + '/firmar.html#' + r.clave, num = r.numero || numero, empresa = empresaDe(CONST_STATE.datos.establecimiento_sector);
    const e = { id, nombre, url, numero: num, empresa, vence: r.vence_en,
      mensaje: `Hola ${nombre.split(' ')[0]}, te paso la constancia de visita ${num} de ${empresa}. Leela y firmala desde el celular en este enlace, o pedime ahí mismo lo que haya que corregir: ${url}\nVence el ${dia(r.vence_en)}. EXIT S.A.` };
    await ARStorage.set(ENLACE + id, e);
    return e;
  }

  async function conBoton(fn, texto) {
    const b = $('fr-crear');
    if (ocupado) return;
    ocupado = true;
    if (b) { b.disabled = true; b.textContent = 'Preparando…'; }
    try { return await fn(); } catch (e) {
      toast(e.message || 'No se pudo crear el enlace', 'error', 5000);
      if ($('fr-crear')) { $('fr-crear').disabled = false; $('fr-crear').textContent = texto; }
    } finally { ocupado = false; }
  }

  async function crear() {
    const nombre = $('fr-nombre').value.replace(/\s+/g, ' ').trim(), cargo = $('fr-cargo').value.trim(), id = idActual();
    if (nombre.length < 3) return toast('Escribí quién firma', 'error');
    const anotar = async () => {
      await guardarConstanciaActual();
      await ARStorage.set(PEDIDO + id, { constanciaId: id, nombre, cargo });
      cerrar(); renderConstanciaPaso(); toast('Anotado ✓ El enlace se arma cuando vuelva la señal', 'success', 5000);
    };
    if (!idReal() || !navigator.onLine) return anotar();
    await conBoton(async () => {
      try {
        await subirTodo(id);
        const e = await pedir(id, nombre, cargo);
        await ARStorage.del(PEDIDO + id);
        if ($('modal-firma-remota')) mostrarEnlace(e);
        renderConstanciaPaso();
      } catch (e) { if (esErrorDeConexion(e)) return anotar(); throw e; }
    }, 'Crear el enlace');
  }

  async function nuevaVersion() {
    const id = idReal();
    if (!id || !navigator.onLine) return toast('Hace falta señal para mandar la versión corregida', 'error');
    toast('Preparando la versión nueva…', 'info');
    await conBoton(async () => {
      await subirTodo(id);
      const { paginas } = await generarPDFConstancia(true);
      const r = await api('/firmas-remotas/constancia/' + id + '/version', { method: 'POST', body: JSON.stringify({ paginas }) });
      const e = await ARStorage.get(ENLACE + id).catch(() => null), empresa = empresaDe(CONST_STATE.datos.establecimiento_sector);
      const nuevo = { ...(e || {}), id, nombre: r.nombre, numero: r.numero, empresa, vence: r.vence_en,
        mensaje: `Hola ${r.nombre.split(' ')[0]}, ya está lista la constancia de visita ${r.numero} de ${empresa}. La ves y la firmás en ${e?.url ? 'este enlace: ' + e.url : 'el mismo enlace que te mandé antes'}\nVence el ${dia(r.vence_en)}. EXIT S.A.` };
      if (e?.url) await ARStorage.set(ENLACE + id, nuevo);
      mostrarEnlace(nuevo); renderConstanciaPaso();
    });
  }

  function mostrarEnlace(e) {
    ventana(`<div style="font-size:16px;font-weight:700;margin-bottom:6px">Listo para mandarle a ${escHtml(e.nombre)}</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px">Mandáselo solo a quien firma: el que tiene el enlace puede ver la constancia y firmarla. Vence el ${dia(e.vence)}.</div>
      <a id="fr-wa" target="_blank" rel="noopener" class="btn btn-primary" style="display:block;text-align:center;text-decoration:none">Mandar por WhatsApp</a>
      <button id="fr-copiar" class="btn btn-secondary" style="width:100%;margin-top:8px">Copiar el mensaje</button>
      <textarea id="fr-texto" aria-label="Mensaje" readonly rows="6" style="width:100%;margin-top:8px;font-size:12px"></textarea>${BTN_CERRAR}`);
    const mandado = async () => { const g = await ARStorage.get(ENLACE + e.id); if (g?.porMandar) { delete g.porMandar; await ARStorage.set(ENLACE + e.id, g); pendientes(); } };
    $('fr-texto').value = e.mensaje;
    $('fr-wa').href = 'https://wa.me/?text=' + encodeURIComponent(e.mensaje);
    $('fr-wa').onclick = () => { mandado(); };
    $('fr-copiar').onclick = async () => { try { await navigator.clipboard.writeText(e.mensaje); toast('Copiado ✓', 'success'); } catch { $('fr-texto').select(); toast('Mantené apretado el texto y tocá Copiar', 'info'); } mandado(); };
  }

  // ── Constancia ya firmada: no se cambia sin volver a pedir la firma ──
  /** aceptar() guarda el cambio y quita la firma; dejar() descarta el cambio. */
  function yaFirmada(quien, aceptar, dejar, numero = '') {
    if ($('modal-ya-firmada')) return;
    const o = ventana(`<div style="font-size:16px;font-weight:700;margin-bottom:8px">🔒 ${numero ? 'La constancia ' + escHtml(numero) : 'Esta constancia'} ya la firmó ${escHtml(quien)}</div>
      <div style="font-size:13.5px;color:var(--text2);margin-bottom:14px">La firma vale para lo que leyó. Si guardás el cambio, esa firma deja de valer y tiene que firmar de nuevo, acá o a distancia. La anterior queda guardada como antecedente.</div>
      <button data-y="no" class="btn btn-primary" style="width:100%">Dejarla como la firmó</button>
      <button data-y="si" class="btn btn-secondary" style="width:100%;margin-top:8px">Guardar el cambio y pedir la firma de nuevo</button>`, 'modal-ya-firmada', 900);
    o.onclick = async (ev) => {
      const r = ev.target.closest('[data-y]')?.dataset.y;
      if (!r) return;
      o.remove();
      try { await (r === 'si' ? aceptar : dejar)(); } catch (e) { toast(e.message || 'No se pudo guardar', 'error', 5000); }
    };
  }
  /** El servidor no aceptó el guardado de la constancia abierta porque está firmada. */
  function cambioRechazado(quien) {
    const id = idActual();
    yaFirmada(quien, async () => {
      CONST_STATE.quitarFirma = true;
      CONST_STATE.firmaCargada = true;
      delete CONST_STATE.firmas.cliente;
      CONST_STATE.estadoConstancia = 'borrador';
      await guardarConstanciaActual();
      CONST_STATE.pasoActual = CONST_PASOS.length - 1;
      renderConstanciaPasos(); renderConstanciaPaso();
      toast('Cambio guardado. Falta pedir la firma de nuevo', 'success', 5000);
    }, async () => {
      await ARStorage.del('constancia_pendiente_sync_' + id);
      if (idActual() === id) cerrarConstancia();
      toast('Quedó como la firmó ' + quien, 'success');
    });
  }

  // ── Lista «Firmas a distancia» en Visitas ──
  let lista = [];
  const SITUACION = { cambio: ['✏ Pidió un cambio', 1], corregida: ['✏ Falta mandarle la versión corregida', 1], vencida: ['⌛ Venció sin firmar', 1], firmada: ['✅ Firmada, falta mandar el PDF', 0], vista: ['👀 La abrió, falta que firme', 0], esperando: ['⏳ Todavía no la abrió', 0], anotada: ['📴 El enlace se arma cuando haya señal', 0], porMandar: ['📲 Enlace listo: falta mandarlo', 1] };

  async function locales() {
    const enlaces = {}, anotados = [];
    for (const k of await ARStorage.keys(ENLACE)) { const e = await ARStorage.get(k); if (e) enlaces[e.id] = e; }
    for (const k of await ARStorage.keys(PEDIDO)) {
      const p = await ARStorage.get(k); if (!p) continue;
      const st = await ARStorage.get('constancia_pendiente_' + p.constanciaId).catch(() => null);
      anotados.push({ id: p.constanciaId, nombre: p.nombre, numero_informe: '', establecimiento_sector: st?.datos?.establecimiento_sector || '', situacion: 'anotada' });
    }
    return { enlaces, anotados };
  }

  /** Aviso arriba de la lista de visitas; al tocarlo se ven todas. */
  async function pendientes() {
    const conts = ['lista-visitas-admin', 'lista-mis-visitas'].map($).filter(Boolean);
    if (!conts.length) return;
    const { enlaces, anotados } = await locales();
    let del = null;
    try { del = await api('/firmas-remotas/pendientes'); await ARStorage.set('cache_firmas_remotas', del); } catch { del = (await ARStorage.get('cache_firmas_remotas').catch(() => null)) || []; }
    lista = [...del.map((x) => ({ ...x, enlace: enlaces[x.id], ...(enlaces[x.id]?.porMandar && x.situacion === 'esperando' && { situacion: 'porMandar' }) })), ...anotados.filter((a) => !del.some((x) => String(x.id) === String(a.id)))];
    const ver = lista.filter((x) => SITUACION[x.situacion]?.[1]).length, firm = lista.filter((x) => x.situacion === 'firmada').length;
    for (const c of conts) {
      let b = c.parentElement.querySelector('[data-firmas-remotas]');
      if (!b) { b = document.createElement('button'); b.type = 'button'; b.dataset.firmasRemotas = '1'; b.onclick = verLista; c.before(b); }
      b.style.cssText = `display:${lista.length ? 'block' : 'none'};width:100%;text-align:left;margin-bottom:10px;padding:12px;border-radius:10px;cursor:pointer;font-family:var(--font);font-size:13.5px;color:var(--text);background:${ver ? 'rgba(255,145,0,.12)' : 'var(--bg3)'};border:1px solid ${ver ? 'var(--orange)' : 'var(--border)'}`;
      b.textContent = `✍ Firmas a distancia: ${lista.length}` + (ver ? ` · ${ver} para atender` : '') + (firm ? ` · ${firm} firmada${firm > 1 ? 's' : ''}` : '');
    }
    if ($('modal-firmas-lista')) verLista();
  }

  function verLista() {
    const o = ventana(`<div style="font-size:16px;font-weight:700;margin-bottom:10px">Firmas a distancia</div>
      ${lista.map((x, i) => `<div style="border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:8px">
        <div style="font-size:14px;font-weight:700">${escHtml(empresaDe(x.establecimiento_sector) || 'Constancia')}</div>
        <div style="font-size:12.5px;color:var(--text2)">${escHtml([x.numero_informe, x.nombre].filter(Boolean).join(' · '))}</div>
        <div style="font-size:13px;margin-top:4px;color:${SITUACION[x.situacion]?.[1] ? '#f5a623' : 'var(--text)'}">${SITUACION[x.situacion]?.[0] || ''}</div>
        ${x.situacion === 'cambio' || (x.situacion === 'corregida' && x.cambio_pedido) ? `<div style="font-size:13px;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere">«${escHtml(x.cambio_pedido)}»</div>` : ''}
        ${x.situacion === 'firmada' && x.email ? `<div style="font-size:12px;color:var(--text2);margin-top:4px">Se manda a ${escHtml(x.email)}</div>` : ''}
        <div style="margin-top:4px">${x.situacion === 'anotada' ? '' : `<button data-a="${i}" class="btn btn-secondary btn-sm">Abrir la constancia</button> `}${x.enlace && ['esperando', 'vista', 'porMandar'].includes(x.situacion) ? `<button data-m="${i}" class="btn btn-primary btn-sm">${x.situacion === 'porMandar' ? 'Mandar el enlace' : 'Mandar de nuevo'}</button>` : ''}</div>
      </div>`).join('') || '<p style="font-size:13px;color:var(--text2)">No hay firmas pendientes.</p>'}
      <button data-c="1" class="btn btn-secondary" style="width:100%">Cerrar</button>`, 'modal-firmas-lista', 380);
    o.onclick = async (ev) => {
      const t = ev.target.closest('button'); if (!t) return;
      if (t.dataset.c) return o.remove();
      if (t.dataset.m) return mostrarEnlace(lista[t.dataset.m].enlace);
      const x = lista[t.dataset.a]; if (!x) return;
      o.remove();
      await abrirConstancia(x.visita_id || null, { espontanea: !x.visita_id, constanciaId: x.id, numeroInforme: x.numero_informe });
      if (idActual() !== String(x.id) || !$('modal-constancia')?.classList.contains('active')) return;
      CONST_STATE.pasoActual = CONST_PASOS.length - 1;
      renderConstanciaPasos(); renderConstanciaPaso();
    };
  }

  // ── En segundo plano, con señal ──
  /** Una constancia hecha sin señal ya tiene su número: el pedido anotado pasa a ella. */
  async function pasarId(viejo, nuevo) {
    const p = await ARStorage.get(PEDIDO + viejo).catch(() => null);
    if (p) { await ARStorage.set(PEDIDO + nuevo, { ...p, constanciaId: String(nuevo) }); await ARStorage.del(PEDIDO + viejo); }
  }

  /** Arma los enlaces anotados sin señal y programa el correo de las que ya firmaron. */
  async function sincronizar() {
    if (window._enviandoProgramadas || !navigator.onLine || $('modal-constancia')?.classList.contains('active')) return;
    let armados = 0;
    for (const k of await ARStorage.keys(PEDIDO)) {
      const p = await ARStorage.get(k).catch(() => null), id = String(p?.constanciaId || '');
      if (!/^\d+$/.test(id) || await ARStorage.get('constancia_pendiente_sync_' + id)) continue;
      try {
        await conConstanciaEnSegundoPlano(id, async (c) => {
          if (!c.firmas?.some((f) => f.tipo === 'cliente' && f.firma_svg)) {
            if (!CONST_STATE.firmas.tecnico?.firma_svg) { // las del asesor, como al abrirla
              const g = await api('/constancias/firma-guardada').catch(() => null), propias = { tecnico: g?.tecnico, responsable_exit: g?.responsable_exit };
              for (const [t, f] of Object.entries(propias)) if (f?.firma_svg) CONST_STATE.firmas[t] = f;
              await enviarFirmasConstancia(id, propias);
            }
            const e = await pedir(id, p.nombre, p.cargo); await ARStorage.set(ENLACE + id, { ...e, porMandar: true }); armados++;
          }
        });
        await ARStorage.del(k);
      } catch (e) {
        if (esErrorDeConexion(e)) return;
        if ([404, 409, 410].includes(e.status)) await ARStorage.del(k); else console.error('[firma a distancia]', k, e);
      }
    }
    if (armados) toast('📲 ' + (armados === 1 ? 'El enlace para firmar ya está listo' : armados + ' enlaces para firmar ya están listos') + ': mandalo desde Visitas, en «Firmas a distancia»', 'success', 9000);
    let del;
    try { del = await api('/firmas-remotas/pendientes'); } catch { return; }
    for (const x of del) if (x.situacion === 'firmada') {
      await ARStorage.del(ENLACE + x.id).catch(() => {});
      // Solo desde el equipo de quien la pidió, para que no salga dos veces.
      if (x.email && x.mia && !(await ARStorage.get('constancia_envio_pendiente_' + x.id)))
        await ARStorage.set('constancia_envio_pendiente_' + x.id, { constanciaId: x.id, destinatarios: [x.email], mensaje: 'Le enviamos la constancia de visita que firmó.', programadoEn: new Date().toISOString(), intentos: 0 });
    }
    pendientes();
  }

  /** Línea que sale debajo de la firma en el PDF. */
  const leyenda = (f) => (f?.a_distancia && f.firmado_en ? `<div style="font-size:10px;color:#666;margin-top:3px">Firmado a distancia el ${fechaHora(f.firmado_en)}</div>` : '');
  return { boton, abrir, crear, cerrar, leyenda, cambioRechazado, yaFirmada, pendientes, pasarId, sincronizar };
})();
