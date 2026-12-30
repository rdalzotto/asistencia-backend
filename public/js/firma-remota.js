// Pedir la firma del cliente a distancia (30/12/2026, pedido de Rogelio): desde el paso
// Firmas se arma un enlace para que el responsable lea la constancia y firme en su celular.
window.FirmaRemota = (function () {
  const $ = (i) => document.getElementById(i);
  const dia = (f) => new Date(f).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const fechaHora = (f) => new Date(f).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '');
  const idReal = () => { const id = String(CONST_STATE.constanciaId || ''); return /^\d+$/.test(id) ? id : null; };
  const firmada = () => !!CONST_STATE.firmas?.cliente?.firma_svg;
  let ocupado = false;

  /** Va debajo de «Firmar ahora», mientras el cliente no haya firmado. */
  function boton() {
    if (firmada()) return '';
    setTimeout(estado, 0);
    return `<button onclick="FirmaRemota.abrir()" class="btn btn-secondary" style="width:100%;margin-top:8px">📲 Pedir la firma a distancia</button>
      <div id="firma-remota-estado" style="font-size:12px;color:var(--text2);margin-top:6px">Si ya se fue, le mandás un enlace y firma desde su celular.</div>`;
  }

  async function estado() {
    const id = idReal();
    if (!id || !navigator.onLine) return;
    let p;
    try { ({ pedido: p } = await api('/firmas-remotas/constancia/' + id)); } catch { return; }
    if (idReal() !== id || !p || firmada()) return;
    if (p.firmada_en) { // firmó mientras la constancia estaba abierta acá
      try {
        const f = (await api('/constancias/' + id)).firmas?.find((x) => x.tipo === 'cliente');
        if (f && idReal() === id && !firmada()) { CONST_STATE.firmas.cliente = f; if ($('firma-remota-estado')) renderConstanciaPaso(); toast('Ya firmó ' + f.nombre_apellido + ' ✓', 'success'); }
      } catch {}
      return;
    }
    const d = $('firma-remota-estado');
    if (!d) return;
    const [t, alerta] = p.cambio ? ['Cambiaste la constancia después de pedir la firma: ese enlace ya no sirve. Pedila de nuevo.', true]
      : p.vencida ? ['El enlace para ' + p.nombre + ' venció sin firmar. Pedila de nuevo.', true]
      : [(p.vista_en ? '👀 ' + p.nombre + ' ya la abrió, falta que firme.' : '⏳ Esperando la firma de ' + p.nombre + ': todavía no abrió el enlace.') + ' Vence el ' + dia(p.vence_en) + '.', false];
    d.style.color = alerta ? '#f5a623' : '';
    d.textContent = t + ' ';
    const b = document.createElement('button');
    b.textContent = 'Anular el pedido'; b.className = 'btn btn-secondary btn-sm'; b.style.marginTop = '6px';
    b.onclick = async () => { try { await api('/firmas-remotas/constancia/' + id, { method: 'DELETE' }); toast('Pedido anulado', 'success'); renderConstanciaPaso(); } catch (e) { toast(e.message || 'No se pudo anular', 'error'); } };
    d.append(document.createElement('br'), b);
  }

  function ventana(html) {
    cerrar();
    const o = document.createElement('div');
    o.id = 'modal-firma-remota';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:800;display:flex;align-items:center;justify-content:center;padding:16px';
    o.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Pedir la firma a distancia" style="background:var(--bg);border-radius:12px;padding:20px;max-width:420px;width:100%;max-height:92vh;overflow:auto">${html}</div>`;
    document.body.appendChild(o);
  }
  const cerrar = () => $('modal-firma-remota')?.remove();
  const BTN_CERRAR = '<button onclick="FirmaRemota.cerrar()" class="btn btn-secondary" style="width:100%;margin-top:8px">Cerrar</button>';

  async function abrir() {
    if (!idReal() || !navigator.onLine) return avisoFijo('📴 Hace falta señal', 'La constancia tiene que estar subida para poder pedir la firma a distancia. Queda guardada: cuando vuelva la señal, abrila de nuevo y pedila.');
    const f = CONST_STATE.firmas?.cliente || {};
    ventana(`<div style="font-size:16px;font-weight:700;margin-bottom:6px">Pedir la firma a distancia</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px">Terminá de cargar la constancia antes de pedirla: si después la cambiás, el enlace deja de servir.</div>
      <div id="fr-conocidos" style="display:flex;flex-wrap:wrap;gap:6px"></div>
      <div class="form-group"><label for="fr-nombre">¿Quién firma?</label><input id="fr-nombre" class="form-control" style="width:100%" maxlength="120" placeholder="Nombre y apellido" value="${escHtml(f.nombre_apellido || '')}"></div>
      <div class="form-group"><label for="fr-cargo">Cargo (si lo sabés)</label><input id="fr-cargo" class="form-control" style="width:100%" maxlength="120" value="${escHtml(f.cargo || '')}"></div>
      <button id="fr-crear" onclick="FirmaRemota.crear()" class="btn btn-primary" style="width:100%">Crear el enlace</button>${BTN_CERRAR}`);
    try { // quienes ya firmaron por esta empresa, para no escribirlos
      const destino = await empresaDeFirma();
      const lista = destino ? ((await ARStorage.get('cache_firmantes')) || await api('/constancias/responsables-destino?destino_id=' + destino)).filter((r) => r.destino_id == destino).slice(0, 4) : [];
      for (const r of lista) {
        const b = document.createElement('button');
        b.className = 'btn btn-secondary btn-sm'; b.style.marginBottom = '8px'; b.textContent = r.nombre_apellido;
        b.onclick = () => { $('fr-nombre').value = r.nombre_apellido; $('fr-cargo').value = r.cargo || ''; };
        $('fr-conocidos')?.append(b);
      }
    } catch {}
  }

  async function crear() {
    const nombre = $('fr-nombre').value.trim(), cargo = $('fr-cargo').value.trim(), id = idReal(), b = $('fr-crear');
    if (nombre.length < 3) return toast('Escribí quién firma', 'error');
    if (ocupado || !id) return;
    ocupado = true; b.disabled = true; b.textContent = 'Preparando…';
    try {
      await guardarConstanciaActual();
      // Si no se pudo guardar, quien firma vería otra cosa que lo cargado acá.
      if (await ARStorage.get('constancia_pendiente_sync_' + id)) throw new Error('No se pudo subir la constancia. Probá de nuevo con señal.');
      const { paginas, numero } = await generarPDFConstancia();
      const r = await api('/firmas-remotas/constancia/' + id, { method: 'POST', body: JSON.stringify({ nombre, cargo, paginas }) });
      const enlace = location.origin + '/firmar.html#' + r.clave;
      const empresa = String(CONST_STATE.datos.establecimiento_sector || '').split(' — ')[0];
      const mensaje = `Hola ${nombre.split(' ')[0]}, te paso la constancia de visita ${r.numero || numero} de ${empresa}. Leela y firmala desde el celular en este enlace: ${enlace}\nSirve una sola vez y vence el ${dia(r.vence_en)}. EXIT S.A.`;
      if (!$('modal-firma-remota')) { renderConstanciaPaso(); return; }
      ventana(`<div style="font-size:16px;font-weight:700;margin-bottom:6px">Enlace listo para ${escHtml(nombre)}</div>
        <div style="font-size:13px;color:var(--text2);margin-bottom:12px">Mandáselo solo a quien firma: el que lo tiene puede ver la constancia y firmarla. Sirve una vez y vence el ${dia(r.vence_en)}. No se vuelve a mostrar: si lo perdés, creás otro.</div>
        <a id="fr-wa" target="_blank" rel="noopener" class="btn btn-primary" style="display:block;text-align:center;text-decoration:none">Mandar por WhatsApp</a>
        <button id="fr-copiar" class="btn btn-secondary" style="width:100%;margin-top:8px">Copiar el mensaje</button>
        <textarea id="fr-texto" readonly class="form-control" rows="6" style="width:100%;margin-top:8px;font-size:12px"></textarea>${BTN_CERRAR}`);
      $('fr-texto').value = mensaje;
      $('fr-wa').href = 'https://wa.me/?text=' + encodeURIComponent(mensaje);
      $('fr-copiar').onclick = async () => { try { await navigator.clipboard.writeText(mensaje); toast('Copiado ✓', 'success'); } catch { $('fr-texto').select(); toast('Mantené apretado el texto y tocá Copiar', 'info'); } };
      renderConstanciaPaso();
    } catch (e) {
      toast(e.message || 'No se pudo crear el enlace', 'error', 5000);
      if ($('fr-crear')) { $('fr-crear').disabled = false; $('fr-crear').textContent = 'Crear el enlace'; }
    } finally { ocupado = false; }
  }

  /** Línea que sale debajo de la firma en el PDF. */
  const leyenda = (f) => (f?.a_distancia && f.firmado_en ? `<div style="font-size:10px;color:#666;margin-top:3px">Firmado a distancia el ${fechaHora(f.firmado_en)}</div>` : '');
  return { boton, abrir, crear, cerrar, leyenda };
})();
