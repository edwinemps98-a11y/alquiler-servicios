/* Alquiler y servicios — alquileres y reportes mensuales de agua, luz y gas natural.
   Todo se guarda en este equipo (IndexedDB). Solo si el dueño lo conecta, se comparte con sus otros celulares por medio de su propia hoja de Google. */
'use strict';
const VERSION = '2.12.0';   // al cambiarla, ejecutar apk/proyecto/preparar.py
const NAT = window.Android || null;   // presente solo dentro del APK (ver apk/proyecto)

/* ================= Utilidades ================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const z4 = n => String(n).padStart(4, '0');
const z2 = n => String(n).padStart(2, '0');
const hoy = () => { const d = new Date(); return d.getFullYear() + '-' + z2(d.getMonth() + 1) + '-' + z2(d.getDate()); };
const mesHoy = () => hoy().slice(0, 7);
const masMes = (ym, n) => { const [y, m] = ym.split('-').map(Number), t = y * 12 + m - 1 + n; return Math.floor(t / 12) + '-' + z2(t % 12 + 1); };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
const nMes = ym => MESES[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4);
const May = s => s[0].toUpperCase() + s.slice(1);
const fNum = s => s ? s.split('-').reverse().join('/') : '';
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const suma = a => r2(a.reduce((x, y) => x + y, 0));
const num = (n, d = 2) => n.toLocaleString('en-US', {minimumFractionDigits: d, maximumFractionDigits: d});
const S_ = n => 'S/\u00a0' + num(n);
/* Acepta 1250.50, 1250,50 y 1,250.50. Devuelve NaN si no es un número. */
function leer(v) {
  v = String(v ?? '').replace(/[^\d.,-]/g, '');
  if (v.includes(',') && v.includes('.')) v = v.replace(/,/g, '');
  else if (/^\d{1,3}(,\d{3})+$/.test(v)) v = v.replace(/,/g, '');
  else v = v.replace(',', '.');
  return v === '' ? NaN : r2(Number(v));
}
/* Precio por kWh: hasta 4 decimales; la coma siempre es decimal (0,7985). */
const leerPrecio = v => { v = String(v ?? '').replace(/[^\d.,]/g, '').replace(',', '.'); return v === '' ? NaN : Math.round(Number(v) * 1e4) / 1e4; };
const nk = n => n.toLocaleString('en-US', {maximumFractionDigits: 2}), nPrecio = n => 'S/\u00a0' + n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 4});
/* Se multiplica con enteros para que el redondeo a céntimos sea igual al de una calculadora. */
const costoLuz = (kwh, precio) => Math.round(Math.round(kwh * 100) * Math.round(precio * 1e4) / 1e4) / 100;
const lista = a => a.join(', ').replace(/, ([^,]*)$/, ' y $1');
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2400); }

/* ================= Datos ================= */
const NUEVO = () => ({
  app: 'alquiler-servicios', v: 3,
  unidades: [
    {id: 'dep3', nombre: 'Departamento', piso: 3}, {id: 'mini3', nombre: 'Minidepartamento', piso: 3},
    {id: 'dep2', nombre: 'Departamento', piso: 2}, {id: 'mini2', nombre: 'Minidepartamento', piso: 2},
    {id: 'casa', nombre: 'Casa', piso: 0}],
  contratos: [], servicios: [], pagos: [], cfg: {datosPago: '', respaldo: '', sig: 1},
});
/* servicios: un registro por inquilino y mes {contrato, ym, agua, gas, luz: {ant, act, kwh, precio, monto}, alq: true si se confirmó el alquiler}. null = todavía no se agregó. */
function migrar(x) {
  if (!(x.v >= 2)) {   // antes de la 1.4: el día de pago pasa a ser el del ingreso y la casa solo paga alquiler
    for (const c of x.contratos) {
      if (!c.inicio) c.inicio = c.desde + '-' + z2(Math.min(c.dia, 28));
      if (c.inicio.slice(0, 7) > c.desde) c.inicio = c.desde + c.inicio.slice(7);
      c.dia = +c.inicio.slice(8);
      if (soloAlq(c.unidad)) c.serv = {agua: false, luz: false, gas: false};
      c.salida = c.hasta ? vence(c, masMes(c.hasta, 1)) : '';
    }
    if (x.ejemplo) x.ejemploViejo = true;
    x.v = 2;
  }
  if (x.v === 2) {   // antes de la 2.0: recibos repartidos entre inmuebles. Cada parte pasa al inquilino con el mismo monto
    const m = new Map();
    for (const r of x.recibos) for (const p of r.partes) if (p.contrato) {
      const k = p.contrato + '|' + r.ym, s = m.get(k) || {contrato: p.contrato, ym: r.ym, agua: null, gas: null, luz: null}; m.set(k, s);
      if (r.serv !== 'luz') s[r.serv] = r2((s[r.serv] || 0) + p.monto);
      else { const kwh = r.modo === 'consumo' && Number.isFinite(p.peso) ? p.peso : null; s.luz = {ant: null, act: null, precio: null, kwh: s.luz ? (s.luz.kwh != null && kwh != null ? r2(s.luz.kwh + kwh) : null) : kwh, monto: r2((s.luz?.monto || 0) + p.monto)}; }
    }
    x.servicios = [...m.values()]; x.recibosAntes = x.recibos; delete x.recibos; x.v = 3;
  }
  return x;
}
let D = NUEVO(), N = null, B = null, db = null, cambios = 0;   // N: conexión con Google Sheets; B: últimos datos en común con la hoja; cambios: veces que se guardó
const S = {v: 'inicio', ym: mesHoy(), con: '', uni: '', abiertos: new Set()};   // abiertos: inquilinos desplegados en Reportes
const abrirDB = () => new Promise((ok, mal) => {
  const q = indexedDB.open('alquiler-servicios', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('kv');
  q.onsuccess = () => { db = q.result; ok(); }; q.onerror = () => mal(q.error);
});
const cargar = () => new Promise((ok, mal) => { const v = cambios, t = db.transaction('kv'), q = t.objectStore('kv').get('datos'), n = t.objectStore('kv').get('nube'), b = t.objectStore('kv').get('base'); t.oncomplete = () => { if (v === cambios) { if (q.result) D = migrar(q.result); if (!subiendo) { N = n.result || null; B = b.result || null; } } ok(); }; t.onerror = t.onabort = () => mal(t.error); });
const escribir = () => new Promise((ok, mal) => { cambios++; const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(D, 'datos'); if (N) { N.rev++; t.objectStore('kv').put(N, 'nube'); } t.oncomplete = ok; t.onerror = t.onabort = () => mal(t.error); });
/* Si no se pudo guardar, se vuelve a lo último guardado para no mostrar algo que se perdería. */
async function guardar(msg) {
  try { await escribir(); if (msg) toast(msg); prontoN(1500); } catch (e) { await cargar(); toast('No se pudo guardar. Revisa el espacio libre.'); }
  pintar();
}

/* ================= Cálculos ================= */
const CONC = {alq: 'Alquiler', gar: 'Garantía', agua: 'Agua', luz: 'Luz', gas: 'Gas natural'}, SERV = ['agua', 'luz', 'gas'], ORD = Object.keys(CONC);
const METODOS = ['Efectivo', 'Yape', 'Plin', 'Transferencia', 'Depósito', 'Otro'], MGAR = 'Garantía';   // MGAR: pago hecho con dinero de la garantía
const uni = id => D.unidades.find(u => u.id === id);
const con = id => D.contratos.find(c => c.id === id);
const nUni = u => u.nombre + (u.piso ? ` (${u.piso}.º piso)` : '');
const contratosDe = u => D.contratos.filter(c => c.unidad === u).sort((a, b) => b.desde.localeCompare(a.desde) || b.creado - a.creado);
const enMes = (u, ym) => contratosDe(u).find(c => c.desde <= ym && (!c.hasta || c.hasta >= ym));
const soloAlq = u => u === 'casa';   // en la casa solo se cobra el alquiler
/* Mes de pago = mes en que cae la fecha de pago (el día del ingreso). Se paga el alquiler por adelantado
   y los servicios del mes que terminó; por eso los servicios empiezan un mes después del ingreso y acaban uno después del último alquiler. */
const alIngreso = c => c.inicio.slice(0, 7) === c.desde;
const servEn = (u, ym) => soloAlq(u) ? undefined : contratosDe(u).find(c => (alIngreso(c) ? masMes(c.desde, 1) : c.desde) <= ym && (!c.hasta || ym <= masMes(c.hasta, 1)));
const actual = u => enMes(u, mesHoy()) || contratosDe(u).filter(c => c.desde > mesHoy()).pop();
function renta(c, ym) {
  if (c.ajustes && ym in c.ajustes) return c.ajustes[ym];
  const t = c.tarifas.filter(t => t.desde <= ym).pop() || c.tarifas[0];
  return t.monto;
}
function vence(c, ym) {
  const [y, m] = ym.split('-').map(Number), dia = +c.inicio.slice(8);
  return ym + '-' + z2(Math.min(dia, new Date(y, m, 0).getDate()));
}
/* Último mes de alquiler según la fecha de salida: el último periodo que empezó antes de irse. */
function ultimoMes(c, salida) { const m = salida.slice(0, 7), h = vence(c, m) < salida ? m : masMes(m, -1); return h < c.desde ? c.desde : h; }
/* Periodo mensual que empieza en la fecha de pago de ese mes, p. ej. del 11/02 al 10/03. */
function periodo(c, ym) { const [y, m, d] = vence(c, masMes(ym, 1)).split('-').map(Number), f = new Date(y, m - 1, d - 1); return `del ${fNum(vence(c, ym)).slice(0, 5)} al ${z2(f.getDate())}/${z2(f.getMonth() + 1)}`; }
function txtPeriodo(c, ym, cs) {
  const t = []; if (cs.some(x => x.conc === 'alq')) t.push(`Alquiler ${periodo(c, ym)} (adelantado)`); if (cs.some(x => SERV.includes(x.conc))) t.push(`Servicios ${periodo(c, masMes(ym, -1))}`);
  return t.join('\n');   // una línea por oración
}
const garCargo = c => c.garCobra && alIngreso(c) ? c.garantia || 0 : 0;
/* Garantía: lo recibido, menos lo usado para pagar (pagos con medio MGAR), más lo repuesto (c.garRep). */
const garRecibida = c => c.garCobra && alIngreso(c) ? pagadoEn(c.id, c.desde, 'gar') : c.garantia || 0;
const garUsada = c => suma(D.pagos.filter(p => p.contrato === c.id && p.metodo === MGAR).flatMap(p => p.detalle.map(d => d.monto)));
const garRepuesta = c => suma((c.garRep || []).map(m => m.monto));
const garSaldo = c => r2(garRecibida(c) - garUsada(c) + garRepuesta(c));
const garEnPoder = c => c.garDevuelta ? 0 : garSaldo(c);
const reg = (c, ym) => D.servicios.find(s => s.contrato === c.id && s.ym === ym);
const montoServ = (s, k) => (k === 'luz' ? s?.luz?.monto : s?.[k]) ?? null;
/* Servicios que le tocan ese mes y todavía no se agregan. */
const faltaServ = (c, ym) => servEn(c.unidad, ym) === c ? SERV.filter(k => c.serv[k] && montoServ(reg(c, ym), k) === null) : [];
const nServ = ks => lista(ks.map(k => CONC[k].toLowerCase()));
/* Última lectura del medidor antes de ese mes. El medidor es del inmueble, así que vale la del inquilino anterior. */
const lecturaPrevia = (c, ym) => D.servicios.filter(s => s.ym < ym && s.luz?.act != null && con(s.contrato).unidad === c.unidad).sort((a, b) => b.ym.localeCompare(a.ym))[0];
const precioPrevio = ym => D.servicios.filter(s => s.ym <= ym && s.luz?.precio).sort((a, b) => b.ym.localeCompare(a.ym))[0]?.luz.precio;
/* Todo lo que debe pagar un inquilino hasta el mes indicado, con lo ya pagado y el saldo. */
function cargos(c, lim = mesHoy()) {
  const m = new Map(), pon = (ym, conc, monto) => { const k = ym + '|' + conc, x = m.get(k) || {ym, conc, monto: 0, pagado: 0}; x.monto = r2(x.monto + monto); m.set(k, x); };
  for (let ym = c.desde; ym <= lim && (!c.hasta || ym <= c.hasta); ym = masMes(ym, 1)) pon(ym, 'alq', renta(c, ym));
  if (garCargo(c) && c.desde <= lim) pon(c.desde, 'gar', garCargo(c));
  for (const s of D.servicios) if (s.contrato === c.id && s.ym <= lim) for (const k of SERV) if (montoServ(s, k)) pon(s.ym, k, montoServ(s, k));
  for (const p of D.pagos) if (p.contrato === c.id) for (const d of p.detalle) {
    const k = d.ym + '|' + d.conc; if (d.ym > lim) continue;
    if (!m.has(k)) pon(d.ym, d.conc, 0); const x = m.get(k); x.pagado = r2(x.pagado + d.monto);
  }
  return [...m.values()].filter(x => x.monto || x.pagado).map(x => ({...x, saldo: Math.max(0, r2(x.monto - x.pagado)), demas: Math.max(0, r2(x.pagado - x.monto)), vence: vence(c, x.ym)}))
    .sort((a, b) => a.ym.localeCompare(b.ym) || ORD.indexOf(a.conc) - ORD.indexOf(b.conc));
}
const pendientes = (c, lim) => cargos(c, lim).filter(x => x.saldo > 0);
const deuda = c => suma(pendientes(c).map(x => x.saldo));
const pagadoEn = (cid, ym, conc) => suma(D.pagos.filter(p => p.contrato === cid).flatMap(p => p.detalle).filter(d => d.ym === ym && d.conc === conc).map(d => d.monto));
const estCargo = x => !x.saldo ? 'pagado' : x.vence < hoy() ? 'vencido' : 'pendiente';
const ESTN = {pagado: 'Pagado', vencido: 'Vencido', pendiente: 'Pendiente'};
/* ================= Vistas ================= */
const ICO = {gar: '<path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM9 12l2 2 4-4"/>', alq: '<path d="M4 21V9l8-6 8 6v12zM10 21v-6h4v6"/>', agua: '<path d="M12 3s7 7 7 11.500a7 7 0 0 1-14 0C5 10 12 3 12 3z"/>', luz: '<path d="M13 2L5 14h6l-1 8 9-13h-6z"/>', gas: '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2.500-7C11 8 12 5 12 2z"/>'};
const ic = k => `<svg class="ic ${k}" viewBox="0 0 24 24" aria-hidden="true">${ICO[k]}</svg>`;
const barraMes = () => `<div class="mes"><button data-act="mes" data-n="-1" aria-label="Mes anterior">‹</button><b>${May(nMes(S.ym))}</b><button data-act="mes" data-n="1" aria-label="Mes siguiente">›</button></div>`;

function vInicio() {
  const lim = S.ym > mesHoy() ? S.ym : mesHoy();
  const delMes = D.contratos.flatMap(c => cargos(c, lim)).filter(x => x.ym === S.ym);
  const celda = u => {
    const c = enMes(u.id, S.ym), cab = `<strong>${esc(u.nombre)}</strong>${u.piso ? `<small>${u.piso}.º piso</small>` : ''}`;
    if (!c) return `<button class="celda" data-act="unidad" data-u="${esc(u.id)}">${cab}<b></b><span class="est">Sin inquilino</span></button>`;
    const cs = cargos(c, lim), mes = cs.filter(x => x.ym === S.ym && x.saldo > 0), antes = suma(cs.filter(x => x.ym < S.ym).map(x => x.saldo)), sal = suma(mes.map(x => x.saldo));
    const e = antes || mes.some(x => estCargo(x) === 'vencido') ? 'vencido' : sal ? 'pendiente' : 'pagado';
    return `<button class="celda ${e}" data-act="unidad" data-u="${esc(u.id)}">${cab}<small>${esc(c.nombre)}</small>
      <b>${sal || antes ? S_(r2(sal + antes)) : ''}</b>${antes ? `<small>${S_(antes)} de meses anteriores</small>` : ''}<span class="est ${e}">${ESTN[e]}</span></button>`;
  };
  const pisos = [...new Set(D.unidades.map(u => u.piso))].sort((a, b) => b - a);
  const mostrados = new Set(D.unidades.map(u => enMes(u.id, S.ym)?.id));
  const ex = D.contratos.filter(c => c.hasta && !mostrados.has(c.id) && c.hasta <= mesHoy() && deuda(c) > 0);
  const viejo = !D.ejemplo && D.pagos.length && !(nubeOn() && Date.now() - N.hora < 2592e6) && (!D.cfg.respaldo || (new Date(hoy()) - new Date(D.cfg.respaldo)) / 864e5 > 30);
  return `<h1>Alquiler y servicios</h1>${D.ejemplo ? `<p class="banner">${D.ejemploViejo ? 'Estos datos de ejemplo son de una versión anterior y no siguen las nuevas fechas de pago. Carga el archivo de ejemplo nuevo en Ajustes, o bórralos.' : 'Estás viendo datos de ejemplo.'} <button class="link" data-act="borrar-ejemplo">Borrarlos y empezar con los míos</button></p>` : ''}${barraMes()}
    <div class="tiles"><div class="tile"><span>Cobrado de este mes</span><b>${S_(suma(delMes.map(x => Math.min(x.pagado, x.monto))))}</b></div>
    <div class="tile"><span>Falta cobrar</span><b>${S_(suma(delMes.map(x => x.saldo)))}</b></div></div>
    ${S.nueva ? '<p class="banner">Hay una versión nueva de la app. <button class="link" data-act="aplicar">Actualizar</button></p>' : ''}${avisoNube()}${nubeOn() && N.avisos?.length ? `<div class="banner">${N.avisos.map(a => `<p>${esc(a)}</p>`).join('')}<button class="link" data-act="visto">Entendido</button></div>` : ''}
    ${D.contratos.length ? '' : '<p class="banner">Toca un inmueble para registrar a su inquilino y el monto del alquiler.</p>'}
    <div class="edif">${pisos.map(p => { const us = D.unidades.filter(u => u.piso === p); return `<div class="piso ${us.length < 2 ? 'solo' : ''}">${us.map(celda).join('')}</div>`; }).join('')}</div>
    ${ex.length ? `<h2 class="sec">Otros inquilinos con deuda</h2><div class="card">${ex.map(c => `<button class="fila" data-act="contrato" data-id="${esc(c.id)}"><div>${esc(c.nombre)}<small>${esc(nUni(uni(c.unidad)))}, salió el ${fNum(c.salida)}</small></div><b>${S_(deuda(c))}</b></button>`).join('')}</div>` : ''}
    ${viejo ? `<p class="banner">${D.cfg.respaldo ? 'Hace más de un mes que no guardas una copia de seguridad.' : 'Todavía no tienes una copia de seguridad de tus datos.'} <button class="link" data-act="respaldo">Guardar copia</button></p>` : ''}`;
}

const wa = (tel, txt) => { let n = (tel || '').replace(/\D/g, ''); if (n.length === 9) n = '51' + n; return `https://wa.me/${n}?text=${encodeURIComponent(txt)}`; };
/* Detalle de la deuda: solo los meses con algo por pagar, del más reciente al más antiguo. */
const MAX_MESES = 6;   // los más antiguos se resumen en un solo cuadro
/* n = 0: solo los meses con deuda. n > 0: los últimos n meses, pagados o no; lo que se deba de antes va resumido, para que el total siempre sea la deuda completa. */
const PROX = -1;   // el mes que viene, como cobro por venir y aparte de la deuda
function proximo(c, ym = masMes(mesHoy(), 1)) {
  const xs = cargos(c, ym).filter(x => x.ym === ym);
  return {ym, xs, falta: suma(xs.map(x => x.saldo)), monto: suma(xs.map(x => x.monto)), sin: nServ(faltaServ(c, ym))};
}
/* n también puede ser un mes ('2026-12'): el reporte de ese mes, con lo que deba de los demás resumido aparte. */
function cuenta(c, n = 0) {
  const cs = cargos(c), meses = [...new Set(cs.map(x => x.ym))].reverse().map(ym => { const xs = cs.filter(x => x.ym === ym); return {ym, xs, falta: suma(xs.map(x => x.saldo)), monto: suma(xs.map(x => x.monto))}; });
  const deben = meses.filter(m => m.falta > 0), total = suma(deben.map(m => m.falta));
  if (n.pago) {   // constancia: los meses que cubrió ese pago y, si caben, los demás que debe
    const suyos = [...new Set(n.pago.detalle.map(d => d.ym))].sort().reverse(), otros = deben.map(m => m.ym).filter(ym => !suyos.includes(ym));
    const ver = [...suyos.slice(0, 3), ...(suyos.length + otros.length <= 3 ? otros : [])].sort().reverse();
    return {pago: n.pago, meses: ver.map(ym => proximo(c, ym)), pagados: suyos.filter(ym => !ver.includes(ym)).map(ym => proximo(c, ym)).filter(m => !m.falta), viejos: deben.filter(m => !ver.includes(m.ym)), total};
  }
  if (typeof n === 'string' && n <= mesHoy()) return {rep: n, meses: [proximo(c, n)], pagados: [], viejos: deben.filter(m => m.ym !== n), total};
  if (n === PROX || typeof n === 'string') { const p = proximo(c, n === PROX ? undefined : n); return {prox: p, rep: typeof n === 'string' ? n : '', meses: [p], pagados: [], viejos: deben, total: r2(total + p.falta)}; }
  if (n && n <= 3) return {meses: meses.slice(0, n), pagados: [], viejos: meses.slice(n).filter(m => m.falta > 0), total};
  // desde 4 meses los pagados van en un solo cuadro: una imagen muy larga no se lee en WhatsApp
  const pagados = meses.slice(0, n).filter(m => !m.falta), corte = deben.length > MAX_MESES ? MAX_MESES - 1 : deben.length;
  return {meses: deben.slice(0, corte), pagados, viejos: deben.slice(corte), total};
}
/* Pagos que cubrieron algo de ese mes, por fecha, con lo que tocó a cada concepto. total = el pago completo, que puede incluir otros meses. */
const pagosDe = (c, ym) => D.pagos.filter(p => p.contrato === c.id && p.detalle.some(d => d.ym === ym)).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.n - b.n)
  .map(p => { const det = p.detalle.filter(d => d.ym === ym).sort((a, b) => ORD.indexOf(a.conc) - ORD.indexOf(b.conc)); return {fecha: p.fecha, metodo: p.metodo, det, monto: suma(det.map(d => d.monto)), total: suma(p.detalle.map(d => d.monto))}; });
/* Dibuja el detalle como imagen, con un cuadro por mes (WhatsApp no muestra tablas en los mensajes). */
function imgCuenta(c, n = 0) {
  const q = cuenta(c, n), W = 1080, M = 48, P = 32, A = M + P, X = W - M - P, cv = document.createElement('canvas'), g = cv.getContext('2d');
  const TX = '#1b1d33', SUB = '#5b5e78', PRI = '#34397f', SUAVE = '#e6e7f4', LIN = '#dcdde8', MAL = '#b3261e', BIEN = '#1b7a43';
  const f = (t, neg) => { g.font = `${neg ? 700 : 400} ${t}px system-ui, Roboto, "Segoe UI", sans-serif`; };
  const t = (s, x, y, tam, col = TX, neg = false, al = 'left') => { f(tam, neg); g.fillStyle = col; g.textAlign = al; g.fillText(s, x, y); };
  const partir = (s, ancho) => String(s).split('\n').flatMap(l => { const o = ['']; for (let w of l.split(' ')) { while (g.measureText(w).width > ancho) { let k = w.length; while (g.measureText(w.slice(0, k)).width > ancho) k--; if (o[o.length - 1]) o.push(''); o[o.length - 1] = w.slice(0, k); o.push(''); w = w.slice(k); } const u = o[o.length - 1], n = u ? u + ' ' + w : w; if (g.measureText(n).width > ancho) o.push(w); else o[o.length - 1] = n; } return o; });
  const raya = y => { g.fillStyle = LIN; g.fillRect(A, y, X - A, 2); };
  const dibujar = () => {
    let y; g.fillStyle = '#fff'; g.fillRect(0, 0, W, cv.height);
    f(48, true); const nom = partir(c.nombre, W - 2 * M), alto = 168 + nom.length * 58; g.fillStyle = PRI; g.fillRect(0, 0, W, alto);
    t(q.rep ? 'Reporte de ' + nMes(q.rep) : q.prox ? 'Próximo pago' : q.total ? 'Detalle por pagar' : 'Detalle de pagos', M, 70, 34, '#fff'); t('Al ' + fNum(hoy()), W - M, 70, 34, '#fff', false, 'right');
    nom.forEach((l, i) => t(l, M, 136 + i * 58, 48, '#fff', true)); t(nUni(uni(c.unidad)), M, alto - 32, 34, '#fff');
    y = alto + 48;
    // Un cuadro: cabecera, filas y lo que falta
    const cuadro = (tit, der, sub, filas, pie, monto, colPie = MAL, medio) => {
      const y0 = y; g.fillStyle = SUAVE; g.fillRect(M, y, W - 2 * M, 84); t(tit, A, y + 56, 42, PRI, true); if (der) t(der, X, y + 54, 32, TX, true, 'right'); y += 84;
      if (sub) { y += 44; sub.split('\n').forEach(l => { t(l, A, y, 28, SUB); y += 38; }); y -= 24; }
      filas.forEach(([a, nota, b, col]) => { y += 54; t(a, A, y, 38); t(b, X, y, 38, col || TX, !col, 'right'); for (const l of [].concat(nota || [])) { y += 38; const [tx, cl] = [].concat(l); t(tx, A, y, 28, cl || SUB); } y += 22; raya(y); });
      if (medio) medio();
      if (pie) { y += 60; t(pie, A, y, 38, TX, true); t(S_(monto), X, y, 42, colPie, true, 'right'); y += 30; }
      g.strokeStyle = '#b8bace'; g.lineWidth = 3; g.strokeRect(M, y0, W - 2 * M, y - y0); y += 40;
    };
    // Cada mes se lee como una cuenta: conceptos, total, pagos con su fecha y reparto, y lo que falta
    q.meses.forEach(m => {
      const ps = pagosDe(c, m.ym), demas = suma(m.xs.map(x => x.demas));
      const estado = x => !x.saldo ? ['Pagado', BIEN] : x.pagado ? [`Falta ${S_(x.saldo)}`, MAL] : ps.length ? ['Falta pagar', MAL] : null;
      const pagos = () => {
        if (m.falta) { y += 56; t('Total del mes', A, y, 38, TX, true); t(S_(m.monto), X, y, 38, TX, true, 'right'); y += 24; raya(y); }
        y += 54; t(ps.length > 1 ? `Tus ${ps.length} pagos` : 'Tu pago', A, y, 34, PRI, true); y += 4;
        ps.forEach((p, i) => {
          y += 48; t(`${ps.length > 1 ? `${i + 1}. ` : ''}${fNum(p.fecha)} (${p.metodo})`, A, y, 34); t((m.falta ? '− ' : '') + S_(p.monto), X, y, 36, BIEN, true, 'right');
          f(28); partir((p.det.length > 1 || p.total !== p.monto ? 'Para ' : 'Todo para ') + lista(p.det.map(d => `${CONC[d.conc].toLowerCase()} ${p.det.length > 1 ? S_(d.monto) : ''}`.trim())) + (p.total !== p.monto ? `. Es parte de un pago de ${S_(p.total)}` : ''), X - A).forEach(l => { y += 36; t(l, A, y, 28, SUB); });
        });
        if (demas) { y += 48; t('Pagaste de más', A, y, 34); t(S_(demas), X, y, 36, TX, true, 'right'); }
        y += 24; raya(y);
      };
      cuadro(May(nMes(m.ym)), 'Fecha de pago: ' + fNum(vence(c, m.ym)), txtPeriodo(c, m.ym, m.xs) + (m.sin ? `\nAún no incluye ${m.sin}` : ''),
        m.xs.map(x => [CONC[x.conc], [estado(x)].filter(Boolean), S_(x.monto)]),
        (!m.falta ? 'Pagado de ' : q.prox || m.ym > mesHoy() ? 'Por pagar de ' : 'Falta de ') + MESES[+m.ym.slice(5) - 1], m.falta || m.monto, !m.falta ? BIEN : q.prox || m.ym > mesHoy() ? PRI : MAL, ps.length ? pagos : null);
    });
    if (q.viejos.length) cuadro(q.prox ? 'Deuda pendiente' : q.rep || q.pago ? 'Otros meses por pagar' : 'Meses anteriores', '', '', q.viejos.map(m => [May(nMes(m.ym)), m.monto > m.falta ? `Pagaste ${S_(r2(m.monto - m.falta))} de ${S_(m.monto)}` : '', S_(m.falta)]), q.prox ? 'Total pendiente' : 'Falta de estos meses', suma(q.viejos.map(m => m.falta)));
    if (q.pagados.length) cuadro('Meses pagados', '', '', q.pagados.map(m => [May(nMes(m.ym)), '', S_(m.monto), BIEN]), 'Total pagado', suma(q.pagados.map(m => m.monto)), BIEN);
    // Total: lo que falta en todos los cuadros
    const venir = q.prox && q.total && !q.viejos.length, col = venir ? PRI : q.total ? MAL : BIEN;
    g.fillStyle = venir ? SUAVE : q.total ? '#fbe7e5' : '#e2f3e8'; g.fillRect(M, y, W - 2 * M, 132); t(venir ? 'PAGAR EL ' + fNum(vence(c, q.prox.ym)) : q.total ? 'TOTAL POR PAGAR' : 'ESTÁS AL DÍA', A, y + 82, 42, col, true); t(S_(q.total), X, y + 86, 60, col, true, 'right'); y += 132;
    if (D.cfg.datosPago && q.total) { y += 64; t('Cómo pagar', M, y, 36, PRI, true); y += 50; f(36); partir(D.cfg.datosPago, W - 2 * M).forEach(l => { t(l, M, y, 36); y += 48; }); y -= 30; }
    return y + 48;
  };
  cv.width = W; cv.height = 10; cv.height = Math.ceil(dibujar()); dibujar();
  return new Promise((ok, mal) => cv.toBlob(b => b ? ok(b) : mal(new Error('imagen')), 'image/jpeg', .92));
}
async function crearCuenta(c, n) {
  const blob = await imgCuenta(c, n), q = cuenta(c, n), total = q.total, nombre = `${q.pago ? 'Constancia de pago ' + z4(q.pago.n) : q.rep ? 'Reporte de ' + nMes(q.rep) : q.prox ? 'Próximo pago' : total ? 'Detalle por pagar' : 'Detalle de pagos'} ${c.nombre.replace(/[^\p{L}\p{N} ]/gu, '')} ${hoy()}.jpg`;
  const url = URL.createObjectURL(blob); setTimeout(() => URL.revokeObjectURL(url), 60000);
  return {blob, url, nombre, arch: new File([blob], nombre, {type: 'image/jpeg'}),
    corto: `Hola, ${c.nombre}. ${q.rep && !(q.prox && total) ? `Te envío tu reporte de ${nMes(q.rep)}. ${total ? `Total por pagar: ${S_(total)}.` : 'Estás al día.'}` : q.prox && total ? `Te envío el detalle de tu pago de ${nMes(q.prox.ym)}. Fecha de pago: ${fNum(vence(c, q.prox.ym))}. ${q.viejos.length ? `Total por pagar, con lo pendiente: ${S_(total)}.` : `Monto: ${S_(total)}.`}` : total ? `Te envío el detalle de lo que falta pagar al ${fNum(hoy())}. Total por pagar: ${S_(total)}.` : `Te envío el detalle de tus pagos al ${fNum(hoy())}. Estás al día.`}`};
}
async function hCuenta() {
  const c = con(S.con); let f; toast('Creando la imagen…');
  const hay = new Set(cargos(c).map(x => x.ym)).size, debe = deuda(c) > 0, px = proximo(c);
  try { f = await crearCuenta(c, debe ? 0 : hay ? 1 : PROX); } catch (e) { return toast('No se pudo crear la imagen. Inténtalo de nuevo.'); }
  if (S.v !== 'unidad' || S.con !== c.id || !$('#hoja').hidden) return;   // ya se abrió otra cosa
  $('#toast').classList.remove('on'); F = f;
  const puede = NAT || navigator.canShare?.({files: [F.arch]});
  const ops = [...(debe ? [[0, 'Solo los meses que debe']] : []), ...[1, 2, 3, 4, 5, 6, 9, 12].filter(n => n <= hay).map(n => [n, n === 1 ? 'Último mes' : `Últimos ${n} meses`]), ...(px.xs.length ? [[PROX, `Próximo mes (${nMes(px.ym)})`]] : [])];
  hoja(debe ? 'Detalle de la deuda' : 'Detalle de pagos', `<label class="campo"><span>Meses a incluir</span><select id="d-meses" data-calc="meses">${ops.map(([n, t]) => `<option value="${n}">${t}</option>`).join('')}</select></label>
    ${puede ? '<button class="btn pri" data-act="img-enviar">Enviar imagen por WhatsApp</button>' : ''}<button class="btn ${puede ? '' : 'pri'}" data-act="img-guardar">Guardar imagen</button>
    <img class="cuenta" src="${F.url}" alt="${esc(F.corto)}">`);
}
/* Imagen del reporte de un mes, lista para enviar. */
async function enviarReporte(cid, ym) {
  const c = con(cid), v = S.v; let f; toast('Creando la imagen…');
  try { f = await crearCuenta(c, ym); } catch (e) { return toast('No se pudo crear la imagen. Inténtalo de nuevo.'); }
  if (S.v !== v || !$('#hoja').hidden) return;
  $('#toast').classList.remove('on'); F = f;
  const puede = NAT || navigator.canShare?.({files: [F.arch]});
  hoja('Reporte de ' + nMes(ym), `${puede ? '<button class="btn pri" data-act="img-enviar">Enviar imagen por WhatsApp</button>' : ''}<button class="btn ${puede ? '' : 'pri'}" data-act="img-guardar">Guardar imagen</button>
    <img class="cuenta" src="${F.url}" alt="${esc(F.corto)}">`);
}
/* Cambia la imagen al elegir otra cantidad de meses. Los botones esperan a la nueva, para no enviar la anterior. */
async function cambiaMeses() {
  const sel = $('#d-meses'), n = sel.value, bs = $$('#hoja .btn'); bs.forEach(b => b.disabled = true);
  try {
    const f = await crearCuenta(con(S.con), +n);
    if (!sel.isConnected || sel.value !== n) return;   // se cerró o ya eligió otra cantidad
    F = f; const im = $('.cuenta'); im.src = f.url; im.alt = f.corto; bs.forEach(b => b.disabled = false);
  } catch (e) { toast('No se pudo crear la imagen. Inténtalo de nuevo.'); }
}
async function enviarImg() {
  if (NAT) { if (!(await aNativo(F.nombre, 'image/jpeg', F.blob) && NAT.compartir(F.corto))) toast('No se pudo compartir la imagen.'); return; }
  try { await navigator.share({files: [F.arch], text: F.corto}); } catch (e) { if (e.name !== 'AbortError') toast('No se pudo compartir. Usa Guardar imagen.'); }
}
/* Texto que acompaña a la imagen de la constancia. El reparto y el detalle de lo que falta van en la imagen; aquí va solo el total que debe hoy. */
function txtPago(p) {
  const c = con(p.contrato), debe = deuda(c);
  return `Hola, ${c.nombre}. ${p.metodo === MGAR ? 'Confirmo que tu garantía se usó para este pago.' : 'Confirmo que recibí tu pago.'} ✅\n\n*CONSTANCIA DE PAGO N.º ${z4(p.n)}*\nInmueble: ${nUni(uni(c.unidad))}\nFecha: ${fNum(p.fecha)}\nMedio de pago: ${p.metodo}${p.nota ? '\nNota: ' + p.nota : ''}\n*Total pagado: ${S_(suma(p.detalle.map(d => d.monto)))}*\n*${debe > 0 ? `Falta por pagar al ${fNum(hoy())}: ${S_(debe)}` : 'Estás al día: no debes nada.'}*${p.metodo === MGAR ? `\nGarantía que queda: ${S_(garEnPoder(c))}` : ''}`;
}

/* Pagos de un inquilino, del más reciente al más antiguo. */
const historial = c => D.pagos.filter(p => p.contrato === c.id).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.n - a.n);
const totPago = p => suma(p.detalle.map(d => d.monto));
function filaPago(p) {
  const de = [...new Set(p.detalle.map(d => d.ym))].sort().map(ym => `${May(nMes(ym))}: ${lista(ORD.filter(k => p.detalle.some(d => d.ym === ym && d.conc === k)).map(k => k === 'gas' ? 'gas' : CONC[k].toLowerCase()))}`);
  return `<button class="fila" data-act="pago" data-id="${esc(p.id)}"><div>${fNum(p.fecha)} (${esc(p.metodo)})${de.map(t => `<small>${t}</small>`).join('')}</div><b>${S_(totPago(p))}</b></button>`;
}
function hPagos() {
  const c = con(S.con), ps = historial(c), anios = [...new Set(ps.map(p => p.fecha.slice(0, 4)))];
  hoja('Historial de pagos', `<p class="ayuda">${esc(c.nombre)}. Toca un pago para ver su constancia, volver a enviarla o eliminarlo.</p>
    ${anios.map(a => { const xs = ps.filter(p => p.fecha.startsWith(a)); return `<div class="card"><h3>${a}</h3>${xs.map(filaPago).join('')}<div class="tmes"><div class="total"><span>Total pagado en ${a}</span><span>${S_(suma(xs.map(totPago)))}</span></div></div></div>`; }).join('')}`);
}

function vUnidad() {
  const u = uni(S.uni), c = S.con ? con(S.con) : null, otros = contratosDe(u.id).filter(x => x !== c);
  let h = `<button class="link" data-act="nav" data-v="inicio">‹ Inicio</button><h1>${esc(nUni(u))}</h1>`;
  if (!c) h += `<p class="vacio">Este inmueble no tiene inquilino.</p><button class="btn pri" data-act="editar-con">Registrar inquilino</button>`;
  else {
    const cs = cargos(c, D.pagos.filter(p => p.contrato === c.id).flatMap(p => p.detalle.map(d => d.ym)).concat(mesHoy()).sort().pop()), d = deuda(c), ps = historial(c);
    const meses = [...new Set(cs.map(x => x.ym))].reverse(), abiertos = meses.slice(0, 3);
    const fPago = x => ps.filter(p => p.detalle.some(d => d.ym === x.ym && d.conc === x.conc)).map(p => p.fecha).sort().pop();
    const fila = x => `<button class="fila" data-act="cargo" data-ym="${esc(x.ym)}" data-c="${esc(x.conc)}">${ic(x.conc)}<div>${CONC[x.conc]}${x.conc === 'luz' && reg(c, x.ym)?.luz?.kwh != null ? `<small>${nk(reg(c, x.ym).luz.kwh)} kWh</small>` : ''}${x.demas ? `<small>Pagó ${S_(x.demas)} de más</small>` : x.pagado && x.saldo ? `<small>Pagó ${S_(x.pagado)}, falta ${S_(x.saldo)}</small>` : x.pagado ? `<small>Pagado el ${fNum(fPago(x))}</small>` : ''}</div><div class="der"><b>${S_(x.monto)}</b><br><span class="est ${estCargo(x)}">${ESTN[estCargo(x)]}</span></div></button>`;
    const bloque = ym => { const xs = cs.filter(x => x.ym === ym); return `<div class="card"><h3>${May(nMes(ym))}<button class="link" data-act="reporte" data-ym="${esc(ym)}">Enviar reporte</button></h3><p class="ayuda lineas"><b>Fecha de pago: ${fNum(vence(c, ym))}</b>\n${txtPeriodo(c, ym, xs)}</p>${xs.map(fila).join('')}${faltaServ(c, ym).length ? `<button class="link" data-act="rep" data-id="${esc(c.id)}" data-ym="${esc(ym)}">Agregar ${nServ(faltaServ(c, ym))}</button>` : ''}${totalMes(xs)}</div>`; };
    const totalMes = xs => { const t = k => suma(xs.map(x => x[k])), falta = t('saldo'), pag = r2(t('monto') - falta); return `<div class="tmes"><div class="total"><span>Total del mes</span><span>${S_(t('monto'))}</span></div>${falta ? `<div class="dato"><span>Pagado</span><b>${S_(pag)}</b></div><div class="dato"><span>Falta</span><b class="falta">${S_(falta)}</b></div>` : ''}</div>`; };
    h += `<div class="card"><h3>${esc(c.nombre)}<button class="link" data-act="editar-con" data-id="${esc(c.id)}">Editar</button></h3>
      <span class="ayuda">Por pagar hasta ${nMes(mesHoy())}</span><div class="deuda">${S_(d)}</div>
      ${c.hasta ? `<p class="ayuda">Fecha de salida: ${fNum(c.salida)}.</p>` : ''}${c.desde > mesHoy() ? `<p class="ayuda">Se cobra desde ${nMes(c.desde)}.</p>` : ''}
      <button class="btn pri" data-act="pagar">Registrar pago</button>
      ${d || cargos(c).length || proximo(c).xs.length ? `<button class="btn" data-act="cobrar">${d ? 'Enviar detalle de la deuda' : 'Enviar detalle de pagos'}</button>` : ''}
      <button class="btn" data-act="garantia">${c.garantia ? c.garDevuelta ? 'Garantía (devuelta)' : `Garantía: tienes ${S_(garEnPoder(c))}` : 'Agregar garantía'}</button>
      <details><summary>Datos del contrato</summary>
      ${[['Alquiler actual', S_(renta(c, mesHoy()))], ['Fecha de pago', `El ${+c.inicio.slice(8)} de cada mes`], ['Teléfono', c.tel], ['DNI', c.dni], ['Ingreso', fNum(c.inicio)], ['Garantía', c.garantia ? S_(c.garantia) + (c.garDevuelta ? ' (devuelta)' : garUsada(c) ? ` (quedan ${S_(garEnPoder(c))})` : '') : ''], ['Servicios que paga', soloAlq(c.unidad) ? 'Solo alquiler' : SERV.filter(s => c.serv[s]).map(s => CONC[s]).join(', ') || 'Ninguno'], ['Nota', c.nota]].filter(x => x[1]).map(([a, b]) => `<div class="dato"><span>${a}</span><b>${esc(b)}</b></div>`).join('')}</details>
      <details data-desp="pagos-${esc(c.id)}" ${S.abiertos.has('pagos-' + c.id) ? 'open' : ''}><summary>Historial de pagos</summary>
      ${ps.slice(0, 5).map(filaPago).join('') || '<p class="vacio">Todavía no hay pagos.</p>'}${ps.length > 5 ? `<button class="btn" data-act="pagos">Ver todos los pagos (${ps.length})</button>` : ''}</details></div>
      <h2 class="sec">Meses</h2>${abiertos.map(bloque).join('') || '<p class="vacio">Todavía no hay cobros.</p>'}
      ${meses.length > 3 ? `<details><summary>Ver meses anteriores (${meses.length - 3})</summary>${meses.slice(3).map(bloque).join('')}</details>` : ''}`;
    if (c.hasta) h += `<button class="btn" data-act="editar-con">Registrar nuevo inquilino</button>`;
  }
  if (otros.length) h += `<h2 class="sec">Otros inquilinos de este inmueble</h2><div class="card">${otros.map(x => `<button class="fila" data-act="contrato" data-id="${esc(x.id)}"><div>${esc(x.nombre)}<small>${fNum(x.inicio)}${x.hasta ? ' al ' + fNum(x.salida) : ' en adelante'}</small></div><b>${deuda(x) ? S_(deuda(x)) : ''}</b></button>`).join('')}</div>`;
  return h;
}

function vReportes() {
  const cs = D.unidades.flatMap(u => contratosDe(u.id).slice().reverse()).map(c => ({c, m: proximo(c, S.ym), falta: [...(faltaAlq(c, S.ym) ? ['alq'] : []), ...faltaServ(c, S.ym)]})).filter(x => x.m.xs.length || x.falta.length);
  const tarjeta = ({c, m, falta}) => {
    const s = reg(c, S.ym), sinAlq = falta.includes('alq'), tot = suma(m.xs.filter(x => !falta.includes(x.conc)).map(x => x.monto)), edita = falta.length || SERV.some(k => montoServ(s, k) !== null) || conRenta(c, S.ym), id = `data-id="${esc(c.id)}" data-ym="${S.ym}"`;
    return `<details class="card desp" data-desp="${esc(c.id)}" ${S.abiertos.has(c.id) ? 'open' : ''}><summary><span class="quien"><b>${esc(c.nombre)}</b><small>${esc(nUni(uni(c.unidad)))}</small><small>Fecha de pago: ${fNum(vence(c, S.ym))}</small></span><span class="der"><b>${S_(tot)}</b><span class="est ${falta.length ? 'pendiente' : 'pagado'}">${falta.length ? 'Por completar' : 'Completo'}</span></span></summary>
      ${ORD.map(k => { const x = m.xs.find(x => x.conc === k), kwh = k === 'luz' ? s?.luz?.kwh : null; return x || falta.includes(k) ? `<div class="dato"><span>${CONC[k]}${kwh != null ? ` (${nk(kwh)} kWh)` : ''}</span>${x && !falta.includes(k) ? `<b>${S_(x.monto)}</b>` : '<b class="porag">Falta agregar</b>'}</div>` : ''; }).join('')}
      <div class="tmes"><div class="total"><span>Total del mes</span><span>${S_(tot)}</span></div></div>
      ${edita ? `<button class="btn ${falta.length ? 'pri' : ''}" data-act="rep" ${id}>${falta.length ? 'Crear reporte' : 'Editar reporte'}</button>` : ''}${m.xs.length && !sinAlq ? `<button class="btn ${falta.length ? '' : 'pri'}" data-act="reporte" ${id}>Enviar reporte</button>` : ''}${s ? `<button class="btn peligro" data-act="borrar-rep" ${id}>Borrar reporte</button>` : ''}
      ${c.serv.luz || s?.luz ? `<button class="link" data-act="luz" data-id="${esc(c.id)}">Historial de luz (kWh)</button>` : ''}</details>`;
  };
  return `<h1>Reportes por inquilino</h1>${barraMes()}<p class="ayuda">Se cobran en la fecha de pago de ${nMes(S.ym)}. Los servicios corresponden al mes que terminó.</p>${cs.map(tarjeta).join('') || `<p class="vacio">${D.contratos.length ? 'No hay inquilinos con cobros este mes.' : 'Registra primero a tus inquilinos en Inicio.'}</p>`}`;
}

/* ----- Resumen: permanencia, puntualidad y consumo de luz de los inquilinos actuales ----- */
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
/* Tiempo entre dos fechas en años y meses completos; en días si no llega al mes. */
function tiempo(a, b) {
  const [y, m, d] = a.split('-').map(Number), [Y, M, H] = b.split('-').map(Number), fin = new Date(Y, M, 0).getDate(), n = (Y - y) * 12 + M - m - (H < Math.min(d, fin) ? 1 : 0);
  return n < 1 ? plural(dias(a, b), 'día', 'días') : [n >= 12 ? plural(Math.floor(n / 12), 'año', 'años') : '', n % 12 ? plural(n % 12, 'mes', 'meses') : ''].filter(Boolean).join(' y ');
}
const TOLERA = 3;   // días de tolerancia después de la fecha de pago
/* Un mes es puntual si todo lo de ese mes quedó pagado hasta TOLERA días después de su fecha de pago. No cuenta los meses que aún están en plazo.
   El atraso se cuenta desde la fecha de pago. */
function puntualidad(c) {
  const q = {bien: 0, tarde: 0, debe: 0, n: 0, atraso: 0}, cs = cargos(c).filter(x => x.monto), ps = historial(c).reverse();
  for (const ym of new Set(cs.map(x => x.ym))) {
    const xs = cs.filter(x => x.ym === ym), f = vence(c, ym), debe = xs.some(x => x.saldo); if (f > hoy() || (debe && dias(f, hoy()) <= TOLERA)) continue;
    q.n++; if (debe) { q.debe++; continue; }
    const fin = xs.map(x => { let t = 0; return ps.find(p => (t = r2(t + suma(p.detalle.filter(d => d.ym === ym && d.conc === x.conc).map(d => d.monto)))) >= x.monto).fecha; }).sort().pop();
    if (dias(f, fin) <= TOLERA) q.bien++; else { q.tarde++; q.atraso += dias(f, fin); }
  }
  return q;
}
function vResumen() {
  const cs = D.contratos.filter(c => c.inicio <= hoy() && !(c.salida && c.salida < hoy())); if (!cs.length) return `<h1>Resumen</h1><p class="vacio">${D.contratos.length ? 'No hay inquilinos viviendo en tus inmuebles.' : 'Registra primero a tus inquilinos en Inicio.'}</p>`;
  const barra = (c, valor, dibujo, nota) => `<div class="hist"><span>${esc(c.nombre)}<small>${esc(nUni(uni(c.unidad)))}</small></span><b>${valor}</b><i aria-hidden="true">${dibujo}</i><small>${nota}</small></div>`;
  const parte = (k, v, max) => v ? `<u class="${k}" style="width:${v / max * 100}%"></u>` : '';
  const est = cs.map(c => ({c, d: dias(c.inicio, hoy())})).sort((a, b) => b.d - a.d), maxD = Math.max(est[0].d, 1);
  const pun = cs.map(c => ({c, ...puntualidad(c)})).sort((a, b) => !a.n - !b.n || b.bien / b.n - a.bien / a.n || b.tarde / b.n - a.tarde / a.n);
  const luz = cs.map(c => { const ls = D.servicios.filter(s => s.contrato === c.id && s.luz?.kwh != null).sort((a, b) => b.luz.kwh - a.luz.kwh || b.ym.localeCompare(a.ym)); return {c, m: ls[0], prom: ls.length && Math.round(suma(ls.map(s => s.luz.kwh)) / ls.length)}; }).filter(x => x.m).sort((a, b) => b.m.luz.kwh - a.m.luz.kwh), maxK = Math.max(luz[0]?.m.luz.kwh || 0, 1);
  return `<h1>Resumen</h1>
    <h2 class="sec">Tiempo de permanencia</h2><div class="card">${est.map(({c, d}) => barra(c, tiempo(c.inicio, hoy()), parte('per', d, maxD), `Desde el ${fNum(c.inicio)}`)).join('')}</div>
    <h2 class="sec">Pago puntual</h2><div class="card"><div class="ley"><span class="bien">A tiempo</span><span class="tarde">Con atraso</span><span class="debe">Sin completar</span></div>
      ${pun.map(({c, bien, tarde, debe, n, atraso}) => barra(c, n ? `${Math.round(bien / n * 100)} %` : 'Sin datos', parte('bien', bien, n) + parte('tarde', tarde, n) + parte('debe', debe, n), n ? `${plural(n, 'cobro mensual', 'cobros mensuales')}: ${lista([bien && `${bien} a tiempo`, tarde && `${tarde} con atraso`, debe && `${debe} sin completar`].filter(Boolean))}.${tarde ? ` Atraso promedio: ${plural(Math.max(1, Math.round(atraso / tarde)), 'día', 'días')}.` : ''}` : 'Todavía no vence ningún mes.')).join('')}
      <p class="ayuda">A tiempo: pagó todo lo del mes, alquiler y servicios, hasta ${TOLERA} días después de su fecha de pago. El atraso se cuenta desde la fecha de pago.</p></div>
    <h2 class="sec">Mayor consumo de luz</h2>${luz.length ? `<div class="card">${luz.map(({c, m, prom}) => barra(c, `${nk(m.luz.kwh)} kWh`, parte('luz', m.luz.kwh, maxK), `${May(nMes(m.ym))}: ${S_(m.luz.monto)}. Promedio: ${nk(prom)} kWh al mes.`)).join('')}<p class="ayuda">El mes en que más consumió cada uno. Cada mes es el del cobro.</p></div>` : '<p class="vacio">Todavía no hay consumos de luz. Agrégalos en Reportes.</p>'}`;
}

const vAjustes = () => `<h1>Ajustes</h1>
  <div class="card"><h3>Datos para que te paguen</h3><p class="ayuda">Se agregan al final del detalle de deuda que envías. Por ejemplo, tu número de Yape o tu cuenta.</p><textarea id="a-pago" aria-label="Datos para que te paguen">${esc(D.cfg.datosPago)}</textarea><button class="btn" data-act="guardar-pago">Guardar datos</button></div>
  ${vNube()}
  <details class="card desp"><summary><span class="quien"><b>Copia de seguridad</b><small>${D.cfg.respaldo ? 'Última copia: ' + fNum(D.cfg.respaldo) : 'Todavía no has guardado ninguna'}</small></span></summary><p class="ayuda">${nubeOn() ? 'Además del guardado en Google Sheets, puedes guardar tus datos en un archivo.' : 'Los datos están solo en este equipo.'} Guarda una copia cada mes en Drive o en tu computadora.</p>
  <button class="btn pri" data-act="respaldo">Guardar copia</button>${NAT ? '<button class="btn" data-act="enviar-copia">Enviar copia a Drive o WhatsApp</button>' : ''}<button class="btn" data-act="restaurar">Cargar una copia</button><button class="btn" data-act="csv">Exportar pagos a Excel (CSV)</button></details>
  <details class="card desp"><summary><span class="quien"><b>Nombres de los inmuebles</b><small>Toca para cambiarlos</small></span></summary>${D.unidades.map(u => `<label class="campo"><span>${u.piso ? u.piso + '.º piso' : 'Casa'}</span><input data-nom="${esc(u.id)}" value="${esc(u.nombre)}" maxlength="40"></label>`).join('')}<button class="btn" data-act="guardar-nom">Guardar nombres</button></details>
  ${NAT ? `<button class="btn" data-act="${S.nueva ? 'aplicar' : 'buscar-version'}">${S.nueva ? 'Actualizar a la versión nueva' : 'Buscar actualización'}</button>` : ''}
  <p class="ayuda">Versión ${VERSION}</p>`;

function pintar() {
  if (S.v === 'unidad' && S.con && !con(S.con)) S.con = '';
  $('#vista').innerHTML = {inicio: vInicio, unidad: vUnidad, servicios: vReportes, resumen: vResumen, ajustes: vAjustes}[S.v]();
  $$('#nav button').forEach(b => { const on = b.dataset.v === (S.v === 'unidad' ? 'inicio' : S.v); b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
}

/* ================= Hojas (formularios) ================= */
let volver = null;
function hoja(tit, html) {
  if ($('#hoja').hidden) volver = document.activeElement;
  $('#hoja').innerHTML = `<div class="hoja-cont" role="dialog" aria-modal="true" aria-label="${esc(tit)}"><div class="hoja-cab"><h2>${esc(tit)}</h2><button class="cerrar" data-act="cerrar" aria-label="Cerrar">✕</button></div>${html}</div>`;
  $('#hoja').hidden = false; $('.cerrar').focus();
}
let alConfirmar = null;
function cerrar() { $('#hoja').hidden = true; $('#hoja').innerHTML = ''; alConfirmar = null; if (volver?.isConnected) volver.focus(); if (espera) prontoN(400); }
function confirmar(tit, txt, boton, fn) { hoja(tit, `<p>${esc(txt)}</p><div class="btns"><button class="btn" data-act="cerrar">Cancelar</button><button class="btn peligro" data-act="confirmar">${esc(boton)}</button></div>`); alConfirmar = fn; }
const error = m => { const e = $('#err'); e.textContent = m; e.scrollIntoView({block: 'nearest'}); };
const val = id => $('#' + id).value.trim();
const campo = (id, tit, v, attr = '', ay = '') => `<label class="campo"><span>${tit}</span><input id="${id}" value="${esc(v ?? '')}" ${attr}>${ay ? `<small>${ay}</small>` : ''}</label>`;
const DIN = 'inputmode="decimal" autocomplete="off"', pie = '<p id="err" class="error" role="alert"></p>';

/* ----- Inquilino ----- */
let F = {};
function hContrato(id) {
  const c = id ? con(id) : null, casa = soloAlq(S.uni), x = c || {inicio: hoy(), desde: mesHoy(), serv: {agua: true, luz: true, gas: false}}; F = {id};
  hoja(c ? 'Editar inquilino' : 'Nuevo inquilino', `${campo('c-nom', 'Nombre del inquilino', x.nombre, 'maxlength="80"')}
    <div class="dos">${campo('c-tel', 'Teléfono', x.tel, 'inputmode="tel" maxlength="20"')}${campo('c-dni', 'DNI (opcional)', x.dni, 'maxlength="15"')}</div>
    ${campo('c-ini', 'Fecha de ingreso', x.inicio, 'type="date" data-calc="ingreso"', '<span id="c-dia"></span>')}
    <div class="dos">${campo('c-alq', 'Alquiler mensual (S/)', c ? renta(c, mesHoy()) : '', DIN + ' data-calc="alquiler"')}${campo('c-gar', 'Garantía (S/)', x.garantia || '', DIN + ' data-calc="garantia"')}</div>
    ${c ? '' : '<p class="ayuda">La garantía se cobra una sola vez, junto con el primer alquiler. Se propone el mismo monto; puedes cambiarlo.</p>'}
    ${c && !c.garCobra && alIngreso(c) ? '<label class="check"><input type="checkbox" id="c-gcob">Agregar la garantía a los cobros del ingreso</label>' : ''}
    ${c ? campo('c-rige', 'Si cambias el alquiler, rige desde', mesHoy() < c.desde ? c.desde : mesHoy(), 'type="month"', 'Los meses anteriores conservan su monto.') : ''}
    ${campo('c-desde', 'Llevar la cuenta desde', x.desde, 'type="month"', 'Si es nuevo, el mes de su ingreso. Si ya vivía ahí y está al día, el mes actual: no se le cobrarán los meses anteriores ni la garantía.')}
    ${casa ? '<p class="ayuda">En la casa solo se cobra el alquiler.</p>' : `<span class="etq">Servicios que paga</span>${SERV.map(s => `<label class="check"><input type="checkbox" id="c-${s}" ${x.serv[s] ? 'checked' : ''}>${ic(s)}${CONC[s]}${s === 'gas' ? ' (opcional)' : ''}</label>`).join('')}`}
    ${campo('c-nota', 'Nota (opcional)', x.nota, 'maxlength="200"')}
    ${c ? campo('c-salida', 'Fecha de salida', c.salida, 'type="date"', 'Llénala solo cuando se retire. Ya no se le cobrará alquiler, solo los servicios de su último mes.') + `<label class="check"><input type="checkbox" id="c-gdev" ${c.garDevuelta ? 'checked' : ''}>Garantía devuelta o descontada</label>` : ''}
    ${pie}<button class="btn pri" data-act="guardar-con">Guardar</button>${c ? '<button class="btn peligro" data-act="borrar-con">Eliminar inquilino</button>' : ''}`);
  txtDia();
}
const FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
function txtDia() { const f = val('c-ini'); $('#c-dia').textContent = FECHA.test(f) ? `Pagará el ${+f.slice(8)} de cada mes.` : ''; }
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
function guardarContrato() {
  const c = F.id ? con(F.id) : null, nombre = val('c-nom'), alq = leer(val('c-alq')), inicio = val('c-ini'), desde = val('c-desde'), salida = c ? val('c-salida') : '', gar = val('c-gar') ? leer(val('c-gar')) : 0, rige = c ? val('c-rige') : desde;
  if (!nombre) return error('Escribe el nombre del inquilino.');
  if (!(alq > 0)) return error('Escribe el monto del alquiler.');
  if (!FECHA.test(inicio) || inicio < '1980') return error('Elige la fecha de ingreso.');
  if (!YM.test(desde) || desde < '2000-01') return error('Elige desde qué mes llevar la cuenta.');
  if (desde < inicio.slice(0, 7)) return error('No se puede llevar la cuenta desde antes del ingreso.');
  if (salida && (!FECHA.test(salida) || salida <= inicio || salida.slice(0, 7) < desde)) return error('Revisa la fecha de salida: debe ser posterior al ingreso.');
  const hasta = salida ? ultimoMes({inicio, desde}, salida) : '', garCobra = c ? !!(c.garCobra || $('#c-gcob')?.checked) : true;
  if (!(gar >= 0)) return error('Revisa el monto de la garantía.');
  const fin = x => x.hasta || '9999-12';
  const choca = contratosDe(S.uni).find(o => o !== c && desde < fin(o) && o.desde < (hasta || '9999-12') || o !== c && o.desde === desde);
  if (choca) return error(`Se cruza con el contrato de ${choca.nombre}. Indica primero su fecha de salida.`);
  if (c) {
    const fuera = D.pagos.filter(p => p.contrato === c.id).flatMap(p => p.detalle).find(d => d.conc === 'alq' && (d.ym < desde || hasta && d.ym > hasta));
    if (fuera) return error(`Ya hay un pago de alquiler de ${nMes(fuera.ym)}. Ese mes debe quedar dentro del contrato.`);
    const gp = pagadoEn(c.id, c.desde, 'gar'); if (gp && gp > (desde === c.desde ? garCargo({garCobra, inicio, desde, garantia: gar}) : 0)) return error(`Ya pagó ${S_(gp)} de garantía. No puede quedar menor ni cambiar el mes de ingreso.`);
    if (garSaldo({...c, inicio, desde, garantia: gar, garCobra}) < 0) return error(`Ya se usaron ${S_(garUsada(c))} de la garantía. No puede quedar menor.`);
    if (alq !== renta(c, mesHoy()) && !YM.test(rige)) return error('Elige desde qué mes rige el nuevo monto.');
  }
  const x = c || {id: uid(), unidad: S.uni, creado: Date.now(), tarifas: [{desde, monto: alq}], ajustes: {}};
  if (c && alq !== renta(c, mesHoy())) {
    const r = rige < desde ? desde : rige;
    x.tarifas = [...c.tarifas.filter(t => t.desde < r), {desde: r, monto: alq}];
    for (const m of Object.keys(x.ajustes)) if (m >= r) delete x.ajustes[m];
  }
  Object.assign(x, {nombre, tel: val('c-tel'), dni: val('c-dni'), dia: +inicio.slice(8), desde, hasta, salida, inicio, garantia: gar, garCobra, garDevuelta: !!$('#c-gdev')?.checked, nota: val('c-nota'), serv: Object.fromEntries(SERV.map(s => [s, !!$('#c-' + s)?.checked]))});
  if (!c) D.contratos.push(x);
  S.con = x.id; cerrar(); guardar('Inquilino guardado');
}
function borrarContrato() {
  const c = con(F.id);
  if (D.pagos.some(p => p.contrato === c.id) || D.servicios.some(s => s.contrato === c.id)) return error('Tiene pagos o reportes registrados. Si se retiró, llena su fecha de salida.');
  confirmar('Eliminar inquilino', `Se eliminará a ${c.nombre} y sus datos. No se puede deshacer.`, 'Eliminar', () => { D.contratos = D.contratos.filter(x => x !== c); S.con = ''; guardar('Inquilino eliminado'); });
}

/* ----- Monto de un mes ----- */
function hCargo(ym, conc) {
  const ps = D.pagos.filter(p => p.contrato === S.con && p.detalle.some(d => d.ym === ym && d.conc === conc)).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.n - b.n);
  if (!ps.length) return hMonto(ym, conc);
  const hay = conc === 'alq' || conc === 'gar' || montoServ(reg(con(S.con), ym), conc) !== null;
  hoja(`${CONC[conc]} de ${nMes(ym)}`, `<p class="ayuda">Toca un pago para ver su constancia, volver a enviarla o eliminarlo.</p><div class="card">${ps.map(p => `<button class="fila" data-act="pago" data-id="${esc(p.id)}"><div>Pagó el ${fNum(p.fecha)}<small>${esc(p.metodo)}</small></div><b>${S_(suma(p.detalle.filter(d => d.ym === ym && d.conc === conc).map(d => d.monto)))}</b></button>`).join('')}</div>
    ${hay ? `<button class="btn" data-act="monto" data-ym="${esc(ym)}" data-c="${esc(conc)}">${conc === 'alq' ? 'Cambiar el monto de este mes' : conc === 'gar' ? 'Ver datos del inquilino' : 'Editar el reporte'}</button>` : ''}`);
}
function hMonto(ym, conc) {
  if (conc === 'gar') return hContrato(S.con);
  if (conc !== 'alq') return reg(con(S.con), ym) && hReporte(S.con, ym);
  F = {ym}; hoja('Alquiler de ' + nMes(ym), `<p class="ayuda">Cambia el monto solo de este mes, por ejemplo por un descuento.</p>${campo('g-monto', 'Monto (S/)', renta(con(S.con), ym), DIN)}${pie}<button class="btn pri" data-act="guardar-cargo">Guardar</button>`);
}
function guardarCargo() {
  const m = leer(val('g-monto')), c = con(S.con); if (!(m >= 0)) return error('Escribe un monto válido.');
  const p = pagadoEn(c.id, F.ym, 'alq'); if (m < p) return error(`Ya pagó ${S_(p)} de este mes. El monto no puede ser menor.`);
  c.ajustes[F.ym] = m; cerrar(); guardar('Monto actualizado');
}

/* ----- Pago ----- */
/* Se escribe el monto recibido y se reparte solo: del mes más antiguo al más nuevo y, en cada mes, en el orden de ORD (alquiler, agua, luz, gas).
   Lo que sobra pasa a los meses siguientes como adelanto. Debajo se puede corregir a mano. */
function hPago(usar) {
  const c = con(S.con), base = c.desde > mesHoy() ? c.desde : mesHoy(), disp = garEnPoder(c);
  F = {pago: true, usar, disp, base}; mesesPago(base); const debe = suma(F.cs.map(x => x.saldo));
  hoja(usar ? 'Usar la garantía' : 'Registrar pago', `<p class="ayuda">${usar ? `Tienes ${S_(disp)} de garantía de ${esc(c.nombre)}.` : `${esc(c.nombre)} debe ${S_(debe)}.`}</p>
    ${campo('p-monto', usar ? 'Monto a usar (S/)' : 'Monto recibido (S/)', '', DIN + ' class="grande" data-calc="pmonto" placeholder="0.00"')}
    ${debe && (!usar || disp >= debe) ? `<button class="link" data-act="pago-todo">Pagó todo (${S_(debe)})</button>` : ''}
    <p class="ayuda">Se reparte solo, desde el mes más antiguo: alquiler, agua, luz y gas. Puedes corregirlo aquí abajo.</p>
    <div id="p-lineas"></div>
    <div class="total"><span>Total</span><span id="p-tot"></span></div><p class="ayuda" id="p-info" aria-live="polite"></p><p class="ayuda" id="p-gar"></p>
    <div class="dos">${campo('p-fecha', 'Fecha de pago', hoy(), `type="date" max="${hoy()}"`)}<label class="campo"><span>Medio de pago</span><select id="p-met" data-calc="pago">${(usar ? [MGAR] : disp > 0 ? [...METODOS, MGAR] : METODOS).map(m => `<option>${m}</option>`).join('')}</select></label></div>
    ${campo('p-nota', 'Nota (opcional)', '', 'maxlength="120" placeholder="N.º de operación"')}${pie}<button class="btn pri" data-act="guardar-pago-inq">Guardar pago</button>`);
  if (usar && debe) $('#p-monto').value = Math.min(debe, disp).toFixed(2);
  distribuir(); $('#p-monto').focus();
}
const mesesPago = lim => { F.lim = lim; F.cs = pendientes(con(S.con), lim).filter(x => !F.usar || x.conc !== 'gar'); };
const hayMas = () => { const c = con(S.con); return !c.hasta || masMes(F.lim, 1) <= c.hasta; };
function pintaLineas(lin) {
  $('#p-lineas').innerHTML = (F.cs.map((x, i) => { const l = lin[x.ym + '|' + x.conc] || {on: false, m: ''}; return `<div class="linea"><input type="checkbox" id="p-c${i}" data-calc="pcheck" data-i="${i}" ${l.on ? 'checked' : ''}><label for="p-c${i}">${CONC[x.conc]}<small>${May(nMes(x.ym))}, debe ${S_(x.saldo)}</small></label><input id="p-m${i}" data-calc="pago" aria-label="Monto de ${CONC[x.conc]} de ${nMes(x.ym)}" value="${esc(l.m)}" ${DIN}></div>`; }).join('') || '<p class="vacio">No debe nada hasta hoy.</p>')
    + (hayMas() ? `<button class="link" data-act="adelanto">Agregar ${nMes(masMes(F.lim, 1))} (adelanto)</button>` : '');
  calcPago();
}
function distribuir() {
  let resto = leer(val('p-monto')); resto = resto > 0 ? resto : 0;
  mesesPago(F.base); for (let k = 0; k < 12 && suma(F.cs.map(x => x.saldo)) < resto && hayMas(); k++) mesesPago(masMes(F.lim, 1));
  const lin = {}; for (const x of F.cs) { const m = Math.min(x.saldo, resto); if (m > 0) { lin[x.ym + '|' + x.conc] = {on: true, m: m.toFixed(2)}; resto = r2(resto - m); } }
  pintaLineas(lin);
}
/* Lo que falta repartir del monto recibido, o null si no se escribió un monto. */
const sinRepartir = () => { const m = leer(val('p-monto')); return m > 0 ? r2(m - totalPago()) : null; };
const totalPago = () => suma(F.cs.map((x, i) => $('#p-c' + i).checked ? leer(val('p-m' + i)) || 0 : 0));
/* Al marcar un concepto a mano se propone lo que debe, o lo que quede por repartir. */
function marcaPago(i) { const q = sinRepartir(); if ($('#p-c' + i).checked && !val('p-m' + i)) $('#p-m' + i).value = (q > 0 ? Math.min(q, F.cs[i].saldo) : F.cs[i].saldo).toFixed(2); calcPago(); }
function agregaMes() { const lin = leerPago().lin; mesesPago(masMes(F.lim, 1)); pintaLineas(lin); }
const leerPago = () => ({fecha: val('p-fecha'), metodo: val('p-met'), nota: val('p-nota'), lin: Object.fromEntries(F.cs.map((x, i) => [x.ym + '|' + x.conc, {on: $('#p-c' + i).checked, m: val('p-m' + i)}]))});
function calcPago() {
  F.cs.forEach((x, i) => { $('#p-m' + i).disabled = !$('#p-c' + i).checked; });
  const t = totalPago(), q = r2(F.disp - t), sin = sinRepartir(), val_ = i => $('#p-c' + i).checked ? leer(val('p-m' + i)) || 0 : 0;
  const ade = F.cs.map((x, i) => ({ym: x.ym, m: val_(i)})).filter(x => x.ym > F.base && x.m), debe = r2(suma(F.cs.filter(x => x.ym <= F.base).map(x => x.saldo)) - suma(F.cs.map((x, i) => x.ym <= F.base ? val_(i) : 0)));
  $('#p-tot').textContent = S_(t); $('#p-info').classList.toggle('mal', !!sin);
  $('#p-info').textContent = sin > 0 ? `Falta repartir ${S_(sin)}.` : sin < 0 ? `Repartiste ${S_(-sin)} más de lo recibido.` : !t ? '' : [ade.length ? `${S_(suma(ade.map(x => x.m)))} van como adelanto de ${lista([...new Set(ade.map(x => nMes(x.ym)))])}.` : '', debe > 0 ? `Después de este pago deberá ${S_(debe)}.` : 'Con este pago queda al día.'].filter(Boolean).join(' ');
  $('#p-gar').textContent = val('p-met') !== MGAR ? '' : q < 0 ? `La garantía no alcanza: faltan ${S_(-q)}.` : `Quedarán ${S_(q)} de garantía.`;
}
function guardarPago() {
  const v = leerPago(), detalle = [];
  if (val('p-monto') && !(leer(val('p-monto')) > 0)) return error('Revisa el monto recibido.');
  for (const x of F.cs) {
    const l = v.lin[x.ym + '|' + x.conc]; if (!l.on) continue; const m = leer(l.m);
    if (!(m > 0)) return error(`Escribe el monto de ${CONC[x.conc]} de ${nMes(x.ym)} o desmárcalo.`);
    if (m > x.saldo) return error(`${CONC[x.conc]} de ${nMes(x.ym)}: solo debe ${S_(x.saldo)}. Si pagó de más, agrega el mes siguiente como adelanto.`);
    detalle.push({ym: x.ym, conc: x.conc, monto: m});
  }
  if (!detalle.length) return error(sinRepartir() > 0 ? 'Marca a qué concepto va el pago. Si no hay ninguno, el inquilino no debe nada.' : 'Escribe el monto recibido.');
  const sin = sinRepartir(); if (sin) return error(sin > 0 ? `Falta repartir ${S_(sin)} del monto recibido.` : `Repartiste ${S_(-sin)} más de lo recibido. Corrige el monto recibido o los conceptos.`);
  if (v.metodo === MGAR) {
    if (detalle.some(d => d.conc === 'gar')) return error('La garantía no se puede pagar con la misma garantía. Desmárcala.');
    const t = suma(detalle.map(d => d.monto)); if (t > garEnPoder(con(S.con))) return error(`Solo tienes ${S_(garEnPoder(con(S.con)))} de garantía. Baja el monto y registra el resto como otro pago.`);
  }
  if (!v.fecha || v.fecha > hoy()) return error('La fecha de pago no puede ser futura.');
  const p = {id: uid(), n: D.cfg.sig++, contrato: S.con, fecha: v.fecha, metodo: v.metodo, nota: v.nota, detalle};
  D.pagos.push(p); F = {}; cerrar(); guardar('Pago guardado').then(() => { const x = D.pagos.find(x => x.id === p.id); if (x) hConstancia(x); });
}
/* ----- Garantía ----- */
function hGarantia() {
  const c = con(S.con); if (!c.garantia) return hGarMonto();
  const usada = garUsada(c), rep = garRepuesta(c), falta = r2(usada - rep), porPagar = c.garCobra && alIngreso(c) ? Math.max(0, r2(garCargo(c) - garRecibida(c))) : 0;
  const movs = [...D.pagos.filter(p => p.contrato === c.id && p.metodo === MGAR).map(p => ({f: p.fecha, t: 'Se usó para ' + lista([...new Set(p.detalle.map(d => `${CONC[d.conc].toLowerCase()} de ${nMes(d.ym)}`))]), m: -suma(p.detalle.map(d => d.monto)), a: `data-act="pago" data-id="${esc(p.id)}"`})),
    ...(c.garRep || []).map(m => ({f: m.fecha, t: `Repuso (${m.metodo})`, m: m.monto, a: `data-act="borrar-repo" data-id="${esc(m.id)}"`}))].sort((a, b) => b.f.localeCompare(a.f));
  const dato = (a, b) => `<div class="dato"><span>${a}</span><b>${S_(b)}</b></div>`;
  hoja('Garantía', `<p class="ayuda lineas"><b>${esc(c.nombre)}</b>\n${esc(nUni(uni(c.unidad)))}</p>
    <div class="card"><span class="ayuda">${c.garDevuelta ? 'Ya fue devuelta o descontada' : 'Tienes en tu poder'}</span><div class="deuda">${S_(garEnPoder(c))}</div>${dato('Monto acordado', c.garantia)}${porPagar ? dato('Le falta pagar', porPagar) : ''}${usada ? dato('Usada para pagos', usada) : ''}${rep ? dato('Repuesta', rep) : ''}${falta ? dato('Falta reponer', falta) : ''}</div>
    ${falta ? '<p class="ayuda">Lo que falta reponer no se suma a su deuda ni sale en los reportes.</p>' : ''}
    ${garEnPoder(c) > 0 ? '<button class="btn pri" data-act="usar-gar">Usar para pagar la deuda</button>' : ''}${falta && !c.garDevuelta ? '<button class="btn" data-act="reponer">Registrar reposición</button>' : ''}<button class="btn" data-act="gar-monto">Cambiar el monto acordado</button>
    ${movs.length ? `<h2 class="sec">Movimientos</h2><div class="card">${movs.map(x => `<button class="fila" ${x.a}><div>${esc(x.t)}<small>${fNum(x.f)}</small></div><b>${x.m < 0 ? '−' : '+'} ${S_(Math.abs(x.m))}</b></button>`).join('')}</div><p class="ayuda">Toca un movimiento para verlo o eliminarlo.</p>` : ''}`);
}
function hGarMonto() {
  const c = con(S.con);
  hoja('Monto de la garantía', `<p class="ayuda">${c.garCobra && alIngreso(c) ? 'Si lo subes, la diferencia se agrega a su deuda, en el mes de su ingreso.' : 'Escribe el monto que te entregó.'} Para pagar el alquiler con la garantía no cambies este monto: usa el botón «Usar para pagar la deuda».</p>${campo('g-gar', 'Monto acordado (S/)', c.garantia ? c.garantia.toFixed(2) : '', DIN)}${pie}<button class="btn pri" data-act="guardar-gar">Guardar</button>`);
}
function guardarGar() {
  const c = con(S.con), m = leer(val('g-gar')); if (!(m >= 0)) return error('Escribe un monto válido.');
  const n = {...c, garantia: m}, gp = pagadoEn(c.id, c.desde, 'gar');
  if (gp > garCargo(n)) return error(`Ya pagó ${S_(gp)} de garantía. El monto acordado no puede ser menor.`);
  if (garSaldo(n) < 0) return error(`Ya se usaron ${S_(garUsada(c))} de la garantía. El monto no puede ser menor.`);
  c.garantia = m; cerrar(); guardar('Garantía actualizada').then(() => con(S.con)?.garantia && hGarantia());
}
function hReponer() {
  const c = con(S.con), falta = r2(garUsada(c) - garRepuesta(c));
  hoja('Reponer garantía', `<p class="ayuda">Dinero que ${esc(c.nombre)} entrega para completar otra vez su garantía. Faltan ${S_(falta)}.</p>${campo('g-rep', 'Monto (S/)', falta.toFixed(2), DIN)}
    <div class="dos">${campo('g-fecha', 'Fecha', hoy(), `type="date" max="${hoy()}"`)}<label class="campo"><span>Medio de pago</span><select id="g-met">${METODOS.map(m => `<option>${m}</option>`).join('')}</select></label></div>${pie}<button class="btn pri" data-act="guardar-repo">Guardar reposición</button>`);
}
function guardarRepo() {
  const c = con(S.con), m = leer(val('g-rep')), fecha = val('g-fecha'), falta = r2(garUsada(c) - garRepuesta(c));
  if (!(m > 0)) return error('Escribe el monto que repuso.');
  if (m > falta) return error(`Solo falta reponer ${S_(falta)}.`);
  if (!FECHA.test(fecha) || fecha > hoy()) return error('La fecha no puede ser futura.');
  c.garRep = [...(c.garRep || []), {id: uid(), fecha, monto: m, metodo: val('g-met')}]; cerrar(); guardar('Reposición guardada').then(hGarantia);
}
function borrarRepo(id) {
  const c = con(S.con), m = c.garRep.find(m => m.id === id);
  if (r2(garSaldo(c) - m.monto) < 0) return toast('Ese dinero ya se usó. Elimina primero el pago hecho con la garantía.');
  confirmar('Eliminar reposición', `Se eliminará la reposición de ${S_(m.monto)} del ${fNum(m.fecha)}. No se puede deshacer.`, 'Eliminar', () => { c.garRep = c.garRep.filter(x => x !== m); guardar('Reposición eliminada'); });
}
/* No se puede eliminar un pago si la garantía quedaría en negativo o con más dinero del recibido. */
function borrarPago() {
  const p = D.pagos.find(p => p.id === F.pagoId), c = con(p.contrato), t = suma(p.detalle.map(d => d.monto)), g = suma(p.detalle.filter(d => d.conc === 'gar').map(d => d.monto));
  if (g && r2(garSaldo(c) - g) < 0) return toast('Esa garantía ya se usó. Elimina primero el pago hecho con ella.');
  if (p.metodo === MGAR && r2(garUsada(c) - t) < garRepuesta(c)) return toast('Esa garantía ya se repuso. Elimina primero la reposición.');
  confirmar('Eliminar pago', `Se eliminará el pago de ${S_(t)} del ${fNum(p.fecha)} y volverá a figurar como deuda.${p.metodo === MGAR ? ' El dinero vuelve a la garantía.' : ''} No se puede deshacer.`, 'Eliminar', () => { D.pagos = D.pagos.filter(x => x !== p); guardar('Pago eliminado'); });
}
async function hConstancia(p) {
  const c = con(p.contrato), txt = txtPago(p), esta = F = {pagoId: p.id}; let f = null;
  hoja('Constancia de pago', `<div class="const">${esc(txt).replace(/\*([^*\n]+)\*/g, '<b>$1</b>')}</div><div id="k-img"><button class="btn pri" disabled>Creando la imagen…</button></div>
    <button class="btn peligro" data-act="borrar-pago">Eliminar pago</button>`);
  try { f = await crearCuenta(c, {pago: p}); } catch (e) { toast('No se pudo crear la imagen. Puedes enviar solo el texto.'); }
  if (F !== esta || !$('#k-img')) return;   // ya se cerró o se abrió otra cosa
  if (f) Object.assign(F, f, {corto: txt});
  const puede = f && (NAT || navigator.canShare?.({files: [f.arch]}));
  $('#k-img').innerHTML = `${puede ? '<button class="btn pri" data-act="img-enviar">Enviar por WhatsApp</button>' : `<a class="btn pri" target="_blank" rel="noopener" href="${esc(wa(c.tel, txt))}">Enviar texto por WhatsApp</a>`}${f ? `<button class="btn" data-act="img-guardar">Guardar imagen</button><img class="cuenta" src="${f.url}" alt="Detalle de los pagos y de lo que falta pagar">` : ''}`;
}

/* ----- Reporte del mes: agua y gas a mano, luz por lecturas del medidor ----- */
/* En Reportes el alquiler dice «Falta agregar» hasta crear el reporte del mes, pagarlo o fijarle un monto. Los meses pasados ya se cobraron solos.
   Es solo lo que muestra Reportes: la deuda cuenta el alquiler al empezar el mes, con o sin reporte. */
const faltaAlq = (c, ym) => conRenta(c, ym) && ym >= mesHoy() && !reg(c, ym) && !(ym in (c.ajustes || {})) && !pagadoEn(c.id, ym, 'alq');
const conRenta = (c, ym) => c.desde <= ym && (!c.hasta || ym <= c.hasta);
/* El contrato con otro alquiler en ese mes. sigue: también vale para los meses siguientes, hasta el próximo cambio ya registrado. */
function conAlquiler(c, ym, monto, sigue) {
  const x = {...c, ajustes: {...c.ajustes}, tarifas: c.tarifas.map((t, i) => !i && t.desde > c.desde ? {...t, desde: c.desde} : t)};
  if (!sigue) { x.ajustes[ym] = monto; return x; }
  delete x.ajustes[ym]; x.tarifas = [...x.tarifas.filter(t => t.desde !== ym), {desde: ym, monto}].sort((a, b) => a.desde.localeCompare(b.desde)); return x;
}
/* Último monto de agua de ese inquilino antes de ese mes: se propone igual en el reporte nuevo. */
const aguaPrevia = (c, ym) => D.servicios.filter(s => s.contrato === c.id && s.ym < ym && s.agua != null).sort((a, b) => b.ym.localeCompare(a.ym))[0];
function hReporte(cid, ym) {
  const c = con(cid), s = reg(c, ym), falta = faltaServ(c, ym), pide = k => falta.includes(k) || montoServ(s, k) !== null, l = s?.luz, prev = lecturaPrevia(c, ym);
  F = {rep: cid, ym, pide: SERV.filter(pide), alq: conRenta(c, ym) ? renta(c, ym) : null, fijo: suma(cargos(c, ym).filter(x => x.ym === ym && x.conc === 'gar').map(x => x.monto))};
  const mAnt = masMes(ym, -1), igual = F.alq !== null && conRenta(c, mAnt) && renta(c, mAnt) === F.alq;
  const ag = montoServ(s, 'agua') === null ? aguaPrevia(c, ym) : null, ayuda = {agua: ag ? `Es el mismo monto de ${nMes(ag.ym)}. Cámbialo solo si varió.` : '', gas: 'Se escribe a mano cada mes, cuando llega el recibo. Puedes guardar sin el gas y agregarlo después.'};
  const monto = k => pide(k) ? `<div class="card"><h3><span class="tit">${ic(k)}${CONC[k]}</span></h3>${campo('s-' + k, 'Monto (S/)', (montoServ(s, k) ?? (k === 'agua' ? ag?.agua : null))?.toFixed(2), DIN + ' data-calc="reporte"', ayuda[k])}</div>` : '';
  const no = soloAlq(c.unidad) ? [] : SERV.filter(k => !pide(k) && !c.serv[k]);
  hoja('Reporte de ' + nMes(ym), `<p class="ayuda lineas"><b>${esc(c.nombre)}</b>\n${esc(nUni(uni(c.unidad)))}${F.pide.length ? `\nServicios ${periodo(c, masMes(ym, -1))}` : ''}</p>
    ${F.alq !== null ? `<div class="card"><h3><span class="tit">${ic('alq')}Alquiler</span></h3>${campo('s-alq', 'Monto (S/)', F.alq.toFixed(2), DIN + ' data-calc="reporte"', igual ? `Es el mismo monto de ${nMes(mAnt)}. Cámbialo solo si varió.` : 'Es el monto registrado para este mes. Cámbialo solo si varió.')}
      <label class="check" id="s-sigue" hidden><input type="checkbox" id="s-sig" ${ym >= mesHoy() ? 'checked' : ''}>Usar este monto también en los meses siguientes</label></div>` : ''}
    ${monto('agua')}
    ${pide('luz') ? `<div class="card"><h3><span class="tit">${ic('luz')}Luz</span></h3>${l && l.act == null ? `<p class="ayuda">Este mes tiene ${S_(l.monto)}${l.kwh != null ? ` por ${nk(l.kwh)} kWh` : ''}, sin lecturas. Llénalas solo si quieres volver a calcularlo.</p>` : ''}
      <div class="dos">${campo('s-ant', 'Lectura anterior', l ? l.ant : prev?.luz.act, DIN + ' data-calc="reporte"')}${campo('s-act', 'Lectura actual', l?.act, DIN + ' data-calc="reporte"')}</div>
      <p class="ayuda">${prev ? `El medidor quedó en ${nk(prev.luz.act)} en el reporte de ${nMes(prev.ym)}. Si lo cambiaron, escribe la lectura inicial del nuevo.` : 'Es el primer registro de este medidor: escribe la lectura con la que empezó el mes.'}</p>
      ${campo('s-precio', 'Precio por kWh (S/)', l ? l.precio : precioPrevio(ym), DIN + ' data-calc="reporte" placeholder="0.80"')}
      <div class="calc" id="s-luz" aria-live="polite"></div></div>` : ''}
    ${monto('gas')}
    ${no.length ? `<p class="ayuda">No paga ${nServ(no)}. Puedes cambiarlo en Inicio, al editar al inquilino.</p>` : ''}
    ${F.fijo ? `<div class="dato"><span>Garantía</span><b>${S_(F.fijo)}</b></div>` : ''}
    <div class="total"><span>Total del mes</span><span id="s-tot"></span></div>${pie}<button class="btn pri" data-act="guardar-rep">Guardar y ver reporte</button>`);
  calcReporte();
}
/* Lee la luz del formulario: null si no hay lectura actual, o {mal} si falta o no cuadra algo. */
function leerLuz() {
  const l = reg(con(F.rep), F.ym)?.luz, ant = leer(val('s-ant')), act = leer(val('s-act')), precio = leerPrecio(val('s-precio'));
  if (!val('s-act')) return l && l.act == null ? l : null;
  if (!(act >= 0)) return {mal: 'Revisa la lectura actual del medidor.'};
  if (!(ant >= 0)) return {mal: 'Escribe la lectura anterior del medidor.'};
  if (act < ant) return {mal: 'La lectura actual no puede ser menor que la anterior.'};
  if (!(precio > 0)) return {mal: 'Escribe el precio por kWh.'};
  const kwh = r2(act - ant); return {ant, act, kwh, precio, monto: costoLuz(kwh, precio)};
}
function calcReporte() {
  const l = F.pide.includes('luz') ? leerLuz() : null, m = k => F.pide.includes(k) ? leer(val('s-' + k)) || 0 : 0;
  if (F.pide.includes('luz')) $('#s-luz').innerHTML = !l ? 'Escribe la lectura actual para calcular el monto.' : l.mal ? esc(l.mal) : l.act == null ? `<b>${S_(l.monto)}</b>` : `<span>${nk(l.act)} − ${nk(l.ant)} = ${nk(l.kwh)} kWh</span><span>${nk(l.kwh)} kWh × ${nPrecio(l.precio)}</span><b>${S_(l.monto)}</b>`;
  const alq = F.alq !== null ? leer(val('s-alq')) : 0; if (F.alq !== null) $('#s-sigue').hidden = !(alq >= 0) || alq === F.alq;
  $('#s-tot').textContent = S_(suma([F.fijo, alq || 0, m('agua'), m('gas'), l?.monto || 0]));
}
/* Borra el agua, la luz y el gas de ese mes. El alquiler no es parte del reporte: se calcula solo. */
function borrarReporte(cid, ym) {
  const c = con(cid), s = reg(c, ym), ks = SERV.filter(k => montoServ(s, k) !== null), pag = ks.filter(k => pagadoEn(cid, ym, k));
  if (pag.length) return hoja('No se puede borrar', `<p>${esc(c.nombre)} ya pagó ${lista(pag.map(k => `${S_(pagadoEn(cid, ym, k))} de ${CONC[k].toLowerCase()}`))} de ${nMes(ym)}. Si borras el reporte, ese dinero quedaría sin cobro.</p><p class="ayuda">Para corregir un monto usa «Editar reporte». Para borrarlo todo, elimina primero el pago en Inicio, dentro de «Historial de pagos».</p><button class="btn pri" data-act="cerrar">Entendido</button>`);
  const que = ks.map(k => `${CONC[k].toLowerCase()} (${S_(montoServ(s, k))})`), vuelve = conRenta(c, ym) && ym >= mesHoy() && !pagadoEn(cid, ym, 'alq') && !(ym in (c.ajustes || {}));
  confirmar('Borrar reporte', `${que.length ? `Se borrará ${lista(que)} de ${c.nombre} en ${nMes(ym)}${s.luz?.act != null ? ', junto con la lectura del medidor' : ''}.` : `Se borrará el reporte de ${c.nombre} en ${nMes(ym)}.`} ${vuelve ? 'El alquiler volverá a decir «Falta agregar».' : 'El alquiler no cambia.'} No se puede deshacer.`, 'Borrar', () => { D.servicios = D.servicios.filter(x => x !== s); guardar('Reporte borrado'); });
}
function guardarReporte() {
  const c = con(F.rep), ym = F.ym, viejo = reg(c, ym), x = {contrato: c.id, ym, agua: null, gas: null, luz: null};
  for (const k of ['agua', 'gas']) if (F.pide.includes(k) && val('s-' + k)) { x[k] = leer(val('s-' + k)); if (!(x[k] >= 0)) return error(`Revisa el monto de ${CONC[k].toLowerCase()}.`); }
  if (F.pide.includes('luz')) { x.luz = leerLuz(); if (x.luz?.mal) return error(x.luz.mal); }
  for (const k of SERV) { const p = pagadoEn(c.id, ym, k), n = montoServ(x, k); if (p && n !== montoServ(viejo, k) && (n || 0) < p) return error(`Ya pagó ${S_(p)} de ${CONC[k].toLowerCase()}. El monto no puede ser menor; elimina primero ese pago.`); }
  const alq = F.alq !== null ? leer(val('s-alq')) : null, cambia = F.alq !== null && alq !== F.alq, sigue = cambia && $('#s-sig').checked;
  if (F.alq !== null && !(alq >= 0)) return error('Revisa el monto del alquiler.');
  if (sigue && !alq) return error('El alquiler no puede quedar en cero para los meses siguientes. Desmarca esa opción si es solo por este mes.');
  const nuevo = cambia ? conAlquiler(c, ym, alq, sigue) : null;
  if (nuevo) for (const m of [...new Set(D.pagos.filter(p => p.contrato === c.id).flatMap(p => p.detalle).filter(d => d.conc === 'alq' && d.ym >= ym).map(d => d.ym))].sort()) {
    const p = pagadoEn(c.id, m, 'alq'); if (renta(nuevo, m) !== renta(c, m) && renta(nuevo, m) < p) return error(`Ya pagó ${S_(p)} de alquiler de ${nMes(m)}. El monto no puede ser menor.${m > ym ? ' Desmarca «Usar este monto también en los meses siguientes» o elimina primero ese pago.' : ' Elimina primero ese pago.'}`);
  }
  if (SERV.every(k => montoServ(x, k) === null) && !viejo && F.alq === null) return error('Escribe al menos un servicio.');
  const sig = viejo?.luz?.act != null && x.luz?.act !== viejo.luz.act ? D.servicios.filter(s => s.ym > ym && s.luz?.ant === viejo.luz.act && con(s.contrato).unidad === c.unidad).sort((a, b) => a.ym.localeCompare(b.ym))[0] : null;
  if (nuevo) Object.assign(c, {tarifas: nuevo.tarifas, ajustes: nuevo.ajustes});
  D.servicios = D.servicios.filter(s => s !== viejo); if (F.alq !== null) x.alq = true; if (x.alq || SERV.some(k => montoServ(x, k) !== null)) D.servicios.push(x);
  cerrar(); guardar(sig ? '' : 'Reporte guardado').then(() => {
    if (sig) return toast(`Guardado. Revisa ${nMes(sig.ym)}: usa la lectura que cambiaste.`);
    if (reg(c, ym)) enviarReporte(c.id, ym);
  });
}
/* ----- Historial de consumo de luz ----- */
function hLuz(cid) {
  const c = con(cid), ls = D.servicios.filter(s => s.contrato === cid && s.luz).sort((a, b) => b.ym.localeCompare(a.ym)), ks = ls.filter(s => s.luz.kwh != null).map(s => s.luz.kwh), max = Math.max(...ks, 1);
  hoja('Historial de luz', `<p class="ayuda lineas"><b>${esc(c.nombre)}</b>\n${esc(nUni(uni(c.unidad)))}</p>
    ${ks.length ? `<div class="tiles"><div class="tile"><span>Último consumo</span><b>${nk(ks[0])} kWh</b></div><div class="tile"><span>Promedio al mes</span><b>${nk(Math.round(suma(ks) / ks.length))} kWh</b></div></div>` : ''}
    ${ls.length ? `<div class="card">${ls.map(({ym, luz: l}) => `<button class="hist" data-act="rep" data-id="${esc(cid)}" data-ym="${esc(ym)}"><span>${May(nMes(ym))}</span><b>${l.kwh != null ? nk(l.kwh) + ' kWh' : 'Sin kWh'}</b><i><u style="width:${(l.kwh || 0) / max * 100}%"></u></i><small>${l.act != null ? `Lectura ${nk(l.ant)} a ${nk(l.act)}<br>${nPrecio(l.precio)} por kWh` : 'Sin lecturas'}</small><small class="mon">${S_(l.monto)}</small></button>`).join('')}</div><p class="ayuda">Cada mes es el del cobro. Tócalo para corregirlo.</p>` : '<p class="vacio">Todavía no hay consumos registrados. Agrégalos en Reportes.</p>'}`);
}

/* ================= Archivos ================= */
/* Entrega un archivo al APK por trozos en base64. */
async function aNativo(nombre, tipo, txt) {
  const b = new Uint8Array(await new Blob([txt], {type: tipo}).arrayBuffer()); NAT.iniciar(); if (!NAT.archivo(nombre)) return false;
  for (let i = 0; i < b.length; i += 30000) if (!NAT.trozo(btoa(String.fromCharCode(...b.subarray(i, i + 30000))))) return false;
  return true;
}
async function bajar(nombre, tipo, txt) {
  if (NAT) { const ok = await aNativo(nombre, tipo, txt) && NAT.guardar(); toast(ok ? 'Guardado en Descargas, carpeta Alquiler y servicios' : 'No se pudo guardar. Revisa el espacio libre.'); return ok; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], {type: tipo})); a.download = nombre; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); toast('Guardado en Descargas'); return true;
}
async function respaldo() { if (await bajar(`Alquiler y servicios ${hoy()}.json`, 'application/json', JSON.stringify(D))) { D.cfg.respaldo = hoy(); guardar(); } }
async function enviarCopia() { if (await aNativo(`Alquiler y servicios ${hoy()}.json`, 'application/json', JSON.stringify(D)) && NAT.compartir('')) { D.cfg.respaldo = hoy(); guardar(); } else toast('No se pudo enviar la copia.'); }
/* Funciones que llama el APK: botón Atrás y versión nueva descargada. */
function atrasNativo() { if (!$('#hoja').hidden) { cerrar(); return true; } if (S.v !== 'inicio') { ir('inicio'); return true; } return false; }
function libreNativo() { return $('#hoja').hidden && S.v !== 'ajustes'; }
function nuevaNativa() { S.nueva = true; if (libreNativo()) pintar(); else if (S.v === 'ajustes') toast('Hay una versión nueva. Vuelve a Inicio para actualizar.'); }
function valida(x) {
  try {
    const f = v => Number.isFinite(v), us = new Set(x.unidades.map(u => u.id)), cs = new Set(x.contratos.map(c => c.id));
    return x.app === 'alquiler-servicios' && us.size > 0 && x.unidades.every(u => typeof u.nombre === 'string' && Number.isInteger(u.piso)) && Number.isInteger(x.cfg.sig)
      && x.contratos.every(c => us.has(c.unidad) && YM.test(c.desde) && (!c.hasta || YM.test(c.hasta)) && (!c.inicio || FECHA.test(c.inicio)) && (!c.salida || FECHA.test(c.salida)) && (x.v >= 2 ? !!c.inicio && !c.hasta === !c.salida : Number.isInteger(c.dia)) && (!c.garRep || c.garRep.every(m => f(m.monto) && FECHA.test(m.fecha))) && c.serv && c.ajustes && c.tarifas.length && c.tarifas.every(t => f(t.monto) && YM.test(t.desde)))
      && (x.v >= 3 ? new Set(x.servicios.map(s => s.contrato + s.ym)).size === x.servicios.length && x.servicios.every(s => cs.has(s.contrato) && YM.test(s.ym) && [s.agua, s.gas].every(v => v === null || f(v)) && (s.luz === null || f(s.luz.monto) && ['ant', 'act', 'kwh', 'precio'].every(k => s.luz[k] === null || f(s.luz[k])) && (s.luz.act === null || f(s.luz.ant) && f(s.luz.kwh) && f(s.luz.precio)))) : x.recibos.every(r => SERV.includes(r.serv) && YM.test(r.ym) && f(r.total) && r.partes.every(p => us.has(p.unidad) && f(p.monto) && (!p.contrato || cs.has(p.contrato)))))
      && x.pagos.every(p => cs.has(p.contrato) && Number.isInteger(p.n) && /^\d{4}-\d\d-\d\d$/.test(p.fecha) && p.detalle.every(d => CONC[d.conc] && YM.test(d.ym) && f(d.monto)));
  } catch (e) { return false; }
}
async function restaurar(file) {
  let x; try { x = JSON.parse(await file.text()); } catch (e) { x = null; }
  if (!x || !valida(x)) return toast('Ese archivo no es una copia de esta app.');
  if (x.ejemplo && nubeOn()) return toast('Son datos de ejemplo. Para practicar, desconecta primero este equipo de Google Sheets.');
  x = migrar(x);
  confirmar('Cargar copia', `La copia tiene ${x.contratos.length} inquilinos, ${x.servicios.length} reportes y ${x.pagos.length} pagos. Reemplazará todo lo que hay ahora en este equipo${nubeOn() ? ' y en los demás celulares conectados' : ''}.`, 'Reemplazar', () => { D = x; S.v = 'inicio'; S.con = ''; guardar('Copia cargada'); });
}
function csv() {
  const q = v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const fs = D.pagos.slice().sort((a, b) => a.fecha.localeCompare(b.fecha) || a.n - b.n).flatMap(p => { const c = con(p.contrato); return p.detalle.map(d => [q(p.n), q(fNum(p.fecha)), q(nUni(uni(c.unidad))), q(c.nombre), q(CONC[d.conc]), q(nMes(d.ym)), d.monto.toFixed(2), q(p.metodo), q(p.nota)].join('\t')); });
  if (!fs.length) return toast('Todavía no hay pagos para exportar.');
  /* UTF-16 con tabulaciones: Excel separa las columnas y lee las tildes con cualquier configuración regional. */
  const t = '\ufeff' + [['N.º', 'Fecha', 'Inmueble', 'Inquilino', 'Concepto', 'Mes', 'Monto (S/)', 'Medio de pago', 'Nota'].join('\t'), ...fs].join('\r\n');
  const b = new DataView(new ArrayBuffer(t.length * 2)); for (let i = 0; i < t.length; i++) b.setUint16(i * 2, t.charCodeAt(i), true);
  bajar(`Pagos ${hoy()}.csv`, 'text/csv', b.buffer);
}

/* ================= Guardado en Google Sheets =================
   Los celulares conectados a la misma hoja (servidor-google-sheets/Codigo.gs) comparten los datos. Lo que se edite a mano en la hoja no cambia la app.
   N se guarda aparte de D para que la clave no vaya en las copias. rev: cambios hechos; subida: último cambio que llegó a la hoja. */
const nubeOn = () => !!(N && N.url), nubeVa = () => !NAT || !!NAT.nube;   // los APK anteriores al 2.11 no dejan conectarse a Google
const hayDatos = () => D.contratos.length > 0 || !!B, nubePend = () => N.rev !== N.subida && hayDatos();
const subible = () => !D.ejemplo && D.contratos.length > 0;
const guardarN = () => new Promise((ok, mal) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(N, 'nube'); t.oncomplete = ok; t.onerror = t.onabort = () => mal(t.error); });
async function pedir(url, clave, x) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 60000); let txt;
  try { txt = await (await fetch(url, {method: 'POST', body: JSON.stringify({clave, ...x}), signal: c.signal})).text(); }
  catch (e) { throw Object.assign(new Error('No se pudo conectar con la hoja. Revisa tu internet.'), {red: true}); } finally { clearTimeout(t); }
  let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('La dirección no responde como se espera. Revisa que esté completa y que el acceso sea «Cualquier persona».'); }
  if (!j.ok) throw Object.assign(new Error(j.error || 'La hoja de Google respondió con un error.'), {codigo: j.codigo});
  return j;
}
const txtDatos = x => `${plural(x.contratos.length, 'inquilino', 'inquilinos')}, ${plural(x.servicios.length, 'reporte', 'reportes')} y ${plural(x.pagos.length, 'pago', 'pagos')}`;
/* Tablas de la hoja. Tipos: t texto, f fecha, M mes, m dinero, n número. Fechas y meses van como número de día de Sheets, que no depende de la zona horaria. */
function tablas() {
  const dia = f => { if (!f) return ''; const [y, m, d] = f.split('-').map(Number); return Date.UTC(y, m - 1, d || 1) / 864e5 + 25569; };
  const cs = D.contratos.slice().sort((a, b) => D.unidades.indexOf(uni(a.unidad)) - D.unidades.indexOf(uni(b.unidad)) || a.desde.localeCompare(b.desde)), quien = c => [nUni(uni(c.unidad)), c.nombre];
  const lim = [mesHoy(), ...D.servicios.map(s => s.ym), ...D.pagos.flatMap(p => p.detalle.map(d => d.ym))].sort().pop();
  const meses = cs.flatMap(c => {
    const m = new Map(); for (const x of cargos(c, lim)) m.set(x.ym, [...(m.get(x.ym) || []), x]);
    return [...m].filter(([ym, xs]) => ym <= mesHoy() || xs.some(x => x.pagado) || reg(c, ym)).map(([ym, xs]) => {
      const falta = suma(xs.map(x => x.saldo));
      return [dia(ym), dia(vence(c, ym)), ...quien(c), ...ORD.map(k => xs.find(x => x.conc === k)?.monto ?? ''), suma(xs.map(x => x.monto)), suma(xs.map(x => x.pagado)), falta, ESTN[!falta ? 'pagado' : vence(c, ym) < hoy() ? 'vencido' : 'pendiente']];
    });
  }).sort((a, b) => b[0] - a[0]);
  return [
    {nombre: 'Inquilinos', cols: [['Inmueble', 't'], ['Inquilino', 't'], ['Teléfono', 't'], ['DNI', 't'], ['Ingreso', 'f'], ['Salida', 'f'], ['Alquiler (S/)', 'm'], ['Garantía en tu poder (S/)', 'm'], ['Deuda (S/)', 'm'], ['Nota', 't']],
      filas: cs.map(c => [...quien(c), c.tel || '', c.dni || '', dia(c.inicio), dia(c.salida), renta(c, c.hasta && c.hasta < mesHoy() ? c.hasta : mesHoy()), garEnPoder(c), deuda(c), c.nota || ''])},
    {nombre: 'Meses', cols: [['Mes', 'M'], ['Fecha de pago', 'f'], ['Inmueble', 't'], ['Inquilino', 't'], ...ORD.map(k => [CONC[k] + ' (S/)', 'm']), ['Total (S/)', 'm'], ['Pagado (S/)', 'm'], ['Falta (S/)', 'm'], ['Estado', 't']], filas: meses},
    {nombre: 'Pagos', cols: [['N.º', 'n'], ['Fecha', 'f'], ['Inmueble', 't'], ['Inquilino', 't'], ['Concepto', 't'], ['Mes', 'M'], ['Monto (S/)', 'm'], ['Medio de pago', 't'], ['Nota', 't']],
      filas: D.pagos.slice().sort((a, b) => b.fecha.localeCompare(a.fecha) || b.n - a.n).flatMap(p => p.detalle.map(d => [p.n, dia(p.fecha), ...quien(con(p.contrato)), CONC[d.conc], dia(d.ym), d.monto, p.metodo, p.nota || '']))},
    {nombre: 'Luz', cols: [['Mes', 'M'], ['Inmueble', 't'], ['Inquilino', 't'], ['Lectura anterior', 'n'], ['Lectura actual', 'n'], ['Consumo (kWh)', 'n'], ['Precio por kWh (S/)', 'n'], ['Monto (S/)', 'm']],
      filas: D.servicios.filter(s => s.luz).sort((a, b) => b.ym.localeCompare(a.ym)).map(s => [dia(s.ym), ...quien(con(s.contrato)), s.luz.ant ?? '', s.luz.act ?? '', s.luz.kwh ?? '', s.luz.precio ?? '', s.luz.monto])},
  ];
}
/* ----- Unión de cambios de varios celulares -----
   Se comparan tres versiones: b (lo último que este equipo y la hoja tuvieron en común), l (este equipo) y r (la hoja).
   Lo que cambió en un solo lado se conserva; si ambos cambiaron el mismo dato, queda el de este equipo, que es el último en enviarse. */
const clon = x => JSON.parse(JSON.stringify(x));
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
const igual = (a, b) => a === b || canon(a) === canon(b);
const esObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const idServ = s => s.contrato + '|' + s.ym, LISTAS = {unidades: x => x.id, contratos: x => x.id, servicios: idServ, pagos: x => x.id};
const mismosDatos = (a, b) => { const o = x => ({...x, ...Object.fromEntries(Object.entries(LISTAS).map(([k, f]) => [k, x[k].slice().sort((p, q) => f(p) < f(q) ? -1 : 1)]))}); return igual(o(a), o(b)); };
function tres(b, l, r) {
  if (igual(l, r) || igual(l, b)) return r; if (igual(r, b)) return l; if (!esObj(l) || !esObj(r)) return l;
  const x = {}; for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) { const v = tres(b?.[k], l[k], r[k]); if (v !== undefined) x[k] = v; } return x;
}
function unirLista(b, l, r, clave, une = tres) {
  const m = a => new Map((a || []).map(x => [clave(x), x])), B = m(b), L = m(l), R = m(r), res = [];
  for (const k of new Set([...R.keys(), ...L.keys()])) {
    const x = B.get(k), p = L.get(k), q = R.get(k);
    if (p && q) res.push(une(x, p, q)); else if (!x || !igual(x, p || q)) res.push(p || q);   // eliminado en un lado: solo se conserva si el otro lo modificó
  }
  return res;
}
const FECHAS = ['inicio', 'desde', 'dia', 'hasta', 'salida', 'garCobra'];   // dependen entre sí: van juntas
function unirContrato(b, l, r) {
  const x = {...tres(b, l, r)}, f = o => canon(FECHAS.map(k => o?.[k] ?? null)), de = f(l) !== f(b) ? l : r;
  for (const k of FECHAS) if (de[k] === undefined) delete x[k]; else x[k] = de[k];
  const ts = unirLista(b?.tarifas, l.tarifas, r.tarifas, t => t.desde).sort((p, q) => p.desde.localeCompare(q.desde)); x.tarifas = ts.length ? ts : l.tarifas;
  if (l.garRep || r.garRep) x.garRep = unirLista(b?.garRep, l.garRep, r.garRep, g => g.id);
  return x;
}
const unirServ = (b, l, r) => { b ||= {agua: null, gas: null, luz: null}; return {...tres(b, l, r), luz: igual(l.luz, b.luz) ? r.luz : l.luz}; };   // null = sin agregar; la lectura y su monto van juntos
/* Si un lado eliminó un inquilino o un reporte y el otro le registró algo, no se elimina. */
function revivir(b, x, y) {
  const de = (d, id) => canon([d.contratos.find(c => c.id === id), d.servicios.filter(s => s.contrato === id).sort((p, q) => p.ym < q.ym ? -1 : 1), d.pagos.filter(p => p.contrato === id).sort((p, q) => p.id < q.id ? -1 : 1)]);
  for (const c of b.contratos) if (!x.contratos.some(o => o.id === c.id) && y.contratos.some(o => o.id === c.id) && de(b, c.id) !== de(y, c.id)) {
    x.contratos.push(c); for (const k of ['servicios', 'pagos']) x[k].push(...b[k].filter(o => o.contrato === c.id && !x[k].some(p => LISTAS[k](p) === LISTAS[k](o))));
  }
  const viejos = new Set(b.pagos.map(p => p.id)), pagados = new Set(y.pagos.filter(p => !viejos.has(p.id)).flatMap(p => p.detalle.filter(d => SERV.includes(d.conc)).map(d => p.contrato + '|' + d.ym)));
  for (const s of b.servicios) if (pagados.has(idServ(s)) && !x.servicios.some(o => idServ(o) === idServ(s))) x.servicios.push(s);
}
function unir(b, l, r) {
  b = clon(b); l = clon(l); r = clon(r); revivir(b, l, r); revivir(b, r, l);
  const x = {...tres(b, l, r)}, avisos = [], ids = a => new Set(a.map(p => p.id)), enB = ids(b.pagos), enR = ids(r.pagos);
  const mios = l.pagos.filter(p => !enB.has(p.id) && !enR.has(p.id)), suyos = r.pagos.filter(p => !enB.has(p.id) && !l.pagos.some(o => o.id === p.id)), usados = new Set(r.pagos.map(p => p.n));
  const nom = id => (l.contratos.find(c => c.id === id) || r.contratos.find(c => c.id === id))?.nombre;
  let sig = Math.max(l.cfg.sig, r.cfg.sig, ...[...l.pagos, ...r.pagos].map(p => p.n + 1));
  for (const p of mios.sort((p, q) => p.n - q.n)) if (usados.has(p.n)) { avisos.push(`La constancia N.º ${z4(p.n)} de ${nom(p.contrato)} ahora es la N.º ${z4(sig)}, porque otro celular usó ese número. Si ya la enviaste, vuelve a enviarla.`); p.n = sig++; }
  x.unidades = unirLista(b.unidades, l.unidades, r.unidades, LISTAS.unidades); x.contratos = unirLista(b.contratos, l.contratos, r.contratos, LISTAS.contratos, unirContrato);
  x.servicios = unirLista(b.servicios, l.servicios, r.servicios, idServ, unirServ); x.pagos = unirLista(b.pagos, l.pagos, r.pagos, LISTAS.pagos);
  x.cfg = {...tres(b.cfg, l.cfg, r.cfg), sig, respaldo: [l.cfg.respaldo || '', r.cfg.respaldo || ''].sort()[1]};
  const rep = new Set();
  for (const p of mios) if (suyos.some(o => o.contrato === p.contrato && o.fecha === p.fecha && totPago(o) === totPago(p))) { rep.add(p.contrato); avisos.push(`Hay dos pagos de ${S_(totPago(p))} de ${nom(p.contrato)} del ${fNum(p.fecha)}, registrados en distintos celulares. Si es el mismo pago, elimina uno.`); }
  const con_ = (d, f) => { const o = D; D = d; try { return f(); } finally { D = o; } };
  const lim = d => { const h = [mesHoy(), ...d.pagos.flatMap(p => p.detalle.map(k => k.ym))].sort().pop(); return con_(d, () => new Map(d.contratos.map(c => [c.id, suma(cargos(c, h).map(y => y.demas))]))); };
  const dx = lim(x), dl = lim(l), dr = lim(r);
  for (const [id, v] of dx) if (!rep.has(id) && v > Math.max(dl.get(id) || 0, dr.get(id) || 0)) avisos.push(`${nom(id)} tiene ${S_(v)} pagados de más al juntar lo registrado en distintos celulares. Revisa su historial de pagos.`);
  const cruces = d => d.contratos.flatMap((c, i) => d.contratos.slice(i + 1).filter(o => o.unidad === c.unidad && (c.desde === o.desde || c.desde < (o.hasta || '9999-12') && o.desde < (c.hasta || '9999-12'))).map(o => [c, o])), k = ([c, o]) => [c.id, o.id].sort().join();
  const ya = new Set([...cruces(l), ...cruces(r)].map(k));
  for (const z of cruces(x)) if (!ya.has(k(z))) avisos.push(`En ${con_(x, () => nUni(uni(z[0].unidad)))} quedaron dos inquilinos a la vez: ${z[0].nombre} y ${z[1].nombre}. Elimina el repetido o indica la salida de uno.`);
  return {x, avisos};
}

/* ----- Sincronización ----- */
let subiendo = null, relojN = 0, enviando = false, espera = false;   // espera: hay datos nuevos en la hoja, pero se está escribiendo algo
const prontoN = ms => { clearTimeout(relojN); relojN = setTimeout(subir, ms); };
/* No se cambian los datos mientras hay un formulario abierto o algo escrito sin guardar. */
const ocupado = () => !$('#hoja').hidden || $$('#vista input, #vista textarea').some(i => i.type === 'checkbox' ? i.checked !== i.defaultChecked : i.value !== i.defaultValue);
const guardarTodo = () => new Promise((ok, mal) => { cambios++; const t = db.transaction('kv', 'readwrite'), k = t.objectStore('kv'); k.put(D, 'datos'); k.put(N, 'nube'); B ? k.put(B, 'base') : k.delete('base'); t.oncomplete = ok; t.onerror = t.onabort = () => mal(t.error); });
function deHoja(txt) {
  let x; try { x = JSON.parse(txt); } catch (e) { x = null; }
  if (x?.v > NUEVO().v) throw new Error('Otro celular tiene una versión más nueva de la app. Actualiza este: Ajustes, Buscar actualización.');
  if (!x || !valida(x)) throw new Error('Los datos de la hoja no se pueden leer. Recupera una copia.'); return migrar(x);
}
/* Envía los cambios de este equipo y trae los de los demás. Se llama al abrir la app, al volver a ella, después de guardar y cada 30 segundos. */
function subir() {
  if (!db || !nubeOn() || !nubeVa() || D.ejemplo || document.hidden && !nubePend()) return Promise.resolve(false);
  return subiendo ||= (async () => {
    const m = N;
    try {
      for (let i = 0; i < 6; i++) {
        const rev = m.rev; enviando = nubePend() || hayDatos() && m.dia !== hoy(); const txt = enviando ? JSON.stringify(D) : ''; pintaNube();
        let j; try { j = await pedir(m.url, m.clave, {accion: 'sinc', ver: m.ver || 0, dia: hoy(), ...(txt ? {resumen: txtDatos(D), datos: txt, tablas: tablas()} : {})}); }
        catch (e) { if (e.message !== 'Pedido no reconocido.') throw e; return await subirViejo(m, rev, txt); }
        if (N !== m) return false;   // se desconectó o cambió de hoja mientras tanto
        if (!j.datos) {
          Object.assign(m, {ver: j.ver, hora: Date.now(), hoja: j.url, error: '', red: false, viejo: false}); espera = false;
          if (txt) { B = JSON.parse(txt); m.subida = rev; m.dia = hoy(); } else if (!j.ver && hayDatos()) { m.subida = -1; continue; }   // la hoja está vacía
          await guardarTodo(); if (!nubePend()) return true; continue;
        }
        const r = deHoja(j.datos); if (ocupado()) { espera = true; return false; }
        const antes = [D, B, {...m}], u = unir(B || (nubePend() ? NUEVO() : D), D, r); if (!valida(u.x)) throw new Error('No se pudieron juntar los cambios de los celulares.');
        const llego = !mismosDatos(u.x, D); espera = false; D = u.x; B = r;
        Object.assign(m, {ver: j.ver, hoja: j.url, hora: Date.now(), error: '', red: false, viejo: false, avisos: [...(m.avisos || []), ...u.avisos]});
        if (mismosDatos(D, r)) m.subida = m.rev; else if (m.rev === m.subida) m.rev++;
        try { await guardarTodo(); } catch (e) { if (D === u.x) { D = antes[0]; B = antes[1]; Object.assign(m, antes[2]); } throw new Error('No se pudo guardar. Revisa el espacio libre.'); }
        if (!ocupado()) { if (llego || u.avisos.length) pintar(); } if (llego) toast('Se agregaron cambios de otro celular');
        if (!nubePend()) return true;
      }
      return false;
    } catch (e) { if (N === m) { m.error = e.message; m.red = !!e.red; await guardarN().catch(() => {}); } return false; }
    finally { subiendo = null; enviando = false; if (nubeOn() && !N.error && !espera && nubePend()) prontoN(1500); pintaNube(); }
  })();
}
/* La hoja todavía tiene el script anterior, que solo admite un equipo: se sigue guardando como antes. */
async function subirViejo(m, rev, txt) {
  m.viejo = true;
  if (txt) { const j = await pedir(m.url, m.clave, {accion: 'guardar', equipo: m.equipo, dia: hoy(), resumen: txtDatos(D), datos: txt, tablas: tablas()}); if (N !== m) return false; B = JSON.parse(txt); Object.assign(m, {subida: rev, dia: hoy(), hora: Date.now(), hoja: j.url}); }
  Object.assign(m, {error: '', red: false}); await guardarTodo(); return true;
}
setInterval(() => { if (!document.hidden && nubeOn() && !N.viejo) subir(); }, 30000);
const fHora = ms => { const d = new Date(ms); return `${z2(d.getDate())}/${z2(d.getMonth() + 1)}/${d.getFullYear()} a las ${z2(d.getHours())}:${z2(d.getMinutes())}`; };
function estNube() {
  if (!nubeOn()) return ['Sin conectar', ''];
  if (D.ejemplo) return ['Los datos de ejemplo no se envían', '']; if (!D.contratos.length) return ['Conectado. Se guardará al registrar un inquilino', ''];
  const ult = N.hora ? 'Última sincronización: ' + fHora(N.hora) : 'Todavía no se ha sincronizado';
  if (enviando) return ['Guardando…', '']; if (N.error) return [ult, N.red ? nubePend() ? 'Hay cambios sin enviar. Se enviarán solos cuando haya internet.' : 'Sin conexión. Se actualizará sola cuando haya internet.' : N.error];
  return [nubePend() ? 'Hay cambios por enviar' : ult, ''];
}
function pintaNube() { const [a, b] = estNube(); if ($('#n-est')) { $('#n-est').textContent = a; if ($('#n-err')) $('#n-err').textContent = b; } else if (S.v === 'inicio' && $('#hoja').hidden && !$('[data-act="ver-nube"]') !== !avisoNube()) pintar(); }
/* Aviso en Inicio: solo si hay que corregir algo o si lleva más de 2 días sin poder enviar. */
const avisoNube = () => nubeOn() && subible() && N.error && (!N.red || Date.now() - (N.hora || N.desde) > 1728e5) ? `<p class="banner">${N.red ? 'Hace más de 2 días que no se puede guardar en Google Sheets. Revisa tu internet.' : 'No se pudo guardar en Google Sheets. ' + esc(N.error)} <button class="link" data-act="ver-nube">Ver</button></p>` : '';
function vNube() {
  const [a, b] = estNube();
  return `<details class="card desp" data-desp="nube" ${S.abiertos.has('nube') ? 'open' : ''}><summary><span class="quien"><b>Guardado en Google Sheets</b><small id="n-est">${esc(a)}</small></span></summary>${!nubeVa() ? '<p class="ayuda">Para usarlo, instala la versión nueva del APK encima de la actual, sin desinstalarla. Tus datos se conservan.</p>' : nubeOn() ? `<p id="n-err" class="error" role="status">${esc(b)}</p><p class="ayuda">${N.viejo ? 'Tus cambios se guardan en la hoja. Para usar la app en varios celulares, reemplaza el script de la hoja por el nuevo.' : 'Los celulares conectados a esta hoja comparten los mismos datos. Lo que edites a mano en la hoja no cambia la app.'}</p>
    ${N.hoja ? `<a class="btn pri" href="${esc(N.hoja)}" target="_blank" rel="noopener">Abrir mi hoja</a>` : ''}<button class="btn" data-act="subir">Sincronizar ahora</button><button class="btn" data-act="copias-nube">Recuperar una copia</button><button class="btn peligro" data-act="desconectar">Desconectar</button>`
    : `<p class="ayuda">Guarda todo en una hoja de tu cuenta de Google y lo comparte con los demás celulares que conectes. Pega la dirección y la clave del script de esa hoja.</p>${campo('n-url', 'Dirección (termina en /exec)', '', 'inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"')}${campo('n-clave', 'Clave', '', 'autocomplete="off" autocapitalize="off" spellcheck="false"')}<p id="n-err" class="error" role="alert"></p><button class="btn pri" data-act="conectar">Conectar</button>`}</details>`;
}
async function conectar(d, b) {
  const url = val('n-url').split(/[?#]/)[0], clave = val('n-clave'), mal = m => { if ($('#n-err')) $('#n-err').textContent = m; else toast(m); };
  if (!/^https:\/\/script\.google\.com\/(a\/)?macros\/[\w.\/-]+\/exec$/.test(url)) return mal('La dirección debe empezar con https://script.google.com/ y terminar en /exec.');
  if (!clave) return mal('Escribe la clave del script.');
  mal(''); b.disabled = true; b.textContent = 'Conectando…';
  let j, r; try { j = await pedir(url, clave, {accion: 'sinc', ver: -1}); r = j.datos ? deHoja(j.datos) : null; } catch (e) {
    b.disabled = false; b.textContent = 'Conectar';
    return mal(e.red ? 'No se pudo conectar. Revisa tu internet, la dirección y que el acceso del script sea «Cualquier persona».' : e.message === 'Pedido no reconocido.' ? 'El script de la hoja es de una versión anterior. Reemplázalo por el nuevo y publícalo como versión nueva.' : e.message);
  }
  b.disabled = false; b.textContent = 'Conectar';
  const x = {url, clave, equipo: uid(), hoja: j.url, ver: j.ver, rev: 1, subida: 0, desde: Date.now(), dia: '', hora: 0, error: ''};
  if (!r) return usarHoja(x, null, D);
  F = {x, r};
  hoja('La hoja ya tiene datos', `<p>Tiene ${txtDatos(r)}. Último cambio: ${fHora(j.hora)}.</p><button class="btn pri" data-act="usar-hoja">Usar los datos de la hoja</button><p class="ayuda">Este equipo compartirá los mismos datos que los demás celulares conectados.${D.contratos.length ? ` Se reemplaza lo que hay ahora en este equipo (${txtDatos(D)}).` : ''}</p>
    ${subible() ? '<button class="btn" data-act="usar-equipo">Reemplazar la hoja con los datos de este equipo</button><p class="ayuda">Cambiará en la hoja y en todos los celulares conectados. Las copias de días anteriores se conservan.</p>' : ''}`);
}
/* Conecta este equipo: x = conexión, r = datos de la hoja, d = datos con los que se queda. */
async function usarHoja(x, r, d) {
  const antes = [D, N, B]; D = clon(d); N = x; B = r; if (d === r) Object.assign(x, {subida: x.rev, hora: Date.now()});
  try { await guardarTodo(); } catch (e) { [D, N, B] = antes; return toast('No se pudo guardar. Revisa el espacio libre.'); }
  S.abiertos.add('nube'); S.con = ''; if (S.v !== 'ajustes') S.v = 'inicio'; toast('Conectado a tu hoja'); pintar(); subir();
}
async function hCopias(d, b) {
  b.disabled = true; let j; try { j = await pedir(N.url, N.clave, {accion: 'copias'}); } catch (e) { return toast(e.message); } finally { b.disabled = false; }
  if (!j.copias.length) return toast('La hoja todavía no tiene copias.');
  F = {copias: j.copias}; hoja('Recuperar una copia', `<p class="ayuda">Se guarda una copia por cada día con cambios, hasta 30. Elige cuál quieres recuperar.</p><div class="card">${j.copias.map((c, i) => `<button class="fila" data-act="recuperar" data-i="${i}"><div>${fHora(c.hora)}<small>${esc(c.resumen)}</small></div></button>`).join('')}</div>`);
}
async function recuperar(d, b) {
  const c = F.copias[+d.i]; b.disabled = true;
  let x; try { x = JSON.parse((await pedir(N.url, N.clave, {accion: 'leer', dia: c.dia, equipo: c.equipo})).datos); } catch (e) { b.disabled = false; return toast(e.message); }
  if (!valida(x)) { b.disabled = false; return toast('Esa copia no se puede leer.'); } x = migrar(x);
  confirmar('Recuperar copia', `La copia del ${fHora(c.hora)} tiene ${txtDatos(x)}. Reemplazará todo lo que hay ahora en este equipo y en los demás celulares conectados.`, 'Reemplazar', () => { D = x; S.v = 'inicio'; S.con = ''; guardar('Copia recuperada'); });
}

/* ================= Eventos ================= */
const ir = v => { S.v = v; pintar(); scrollTo(0, 0); };
const ACT = {
  nav: d => ir(d.v), mes: d => { S.ym = masMes(S.ym, +d.n); pintar(); },
  unidad: d => { S.uni = d.u; S.con = (enMes(d.u, S.ym) || actual(d.u))?.id || ''; ir('unidad'); },
  contrato: d => { S.con = d.id; S.uni = con(d.id).unidad; ir('unidad'); },
  'editar-con': d => hContrato(d.id), 'guardar-con': guardarContrato, 'borrar-con': borrarContrato,
  cargo: d => hCargo(d.ym, d.c), monto: d => hMonto(d.ym, d.c), 'guardar-cargo': guardarCargo,
  pagar: () => { F = {}; hPago(); }, adelanto: agregaMes, 'pago-todo': () => { $('#p-monto').value = suma(F.cs.filter(x => x.ym <= F.base).map(x => x.saldo)).toFixed(2); distribuir(); }, 'guardar-pago-inq': guardarPago,
  pagos: hPagos, pago: d => { const p = D.pagos.find(p => p.id === d.id); hConstancia(p); },
  'borrar-pago': borrarPago, garantia: hGarantia, 'usar-gar': () => { F = {}; hPago(true); }, 'gar-monto': hGarMonto, 'guardar-gar': guardarGar,
  reponer: hReponer, 'guardar-repo': guardarRepo, 'borrar-repo': d => borrarRepo(d.id),
  cobrar: hCuenta, 'img-enviar': enviarImg, 'img-guardar': () => bajar(F.nombre, 'image/jpeg', F.blob),
  'enviar-copia': enviarCopia, aplicar: () => NAT.aplicar(), 'buscar-version': () => { toast('Buscando…'); NAT.buscarVersion(); },
  reporte: d => enviarReporte(d.id || S.con, d.ym), rep: d => hReporte(d.id, d.ym), 'borrar-rep': d => borrarReporte(d.id, d.ym), 'guardar-rep': guardarReporte, luz: d => hLuz(d.id),
  'borrar-ejemplo': () => confirmar('Borrar datos de ejemplo', 'Se borrarán todos los inquilinos, reportes y pagos de este equipo para que empieces con los tuyos. No se puede deshacer.', 'Borrar todo', () => { D = NUEVO(); S.v = 'inicio'; S.con = ''; guardar('Listo para registrar tus datos'); }),
  cerrar, confirmar: () => { const f = alConfirmar; cerrar(); f && f(); },
  conectar, recuperar, 'copias-nube': hCopias, 'ver-nube': () => { S.abiertos.add('nube'); ir('ajustes'); },
  subir: async () => { if (D.ejemplo) return toast('Los datos de ejemplo no se envían.'); if (await subir()) toast('Todo está al día'); else toast(espera ? 'Guarda primero lo que estás escribiendo.' : N?.error || 'No se pudo sincronizar.'); },
  'usar-hoja': () => { const {x, r} = F, f = () => usarHoja(x, r, r); if (!subible()) { cerrar(); return f(); } confirmar('Usar los datos de la hoja', `Se reemplazará lo que hay en este equipo (${txtDatos(D)}). No se puede deshacer.`, 'Reemplazar', f); },
  'usar-equipo': () => { const {x, r} = F; confirmar('Reemplazar la hoja', `Los demás celulares conectados pasarán a tener los datos de este equipo (${txtDatos(D)}).`, 'Reemplazar', () => usarHoja(x, r, D)); },
  visto: async () => { N.avisos = []; await guardarN().catch(() => {}); pintar(); },
  desconectar: () => confirmar('Desconectar', 'Este equipo dejará de compartir cambios con la hoja y los demás celulares. La hoja y los datos de este equipo se conservan.', 'Desconectar', () => { const antes = [N, B]; N = B = null; clearTimeout(relojN); const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete('nube'); t.objectStore('kv').delete('base'); t.oncomplete = () => { toast('Desconectado'); pintar(); }; t.onabort = () => { [N, B] = antes; toast('No se pudo desconectar.'); }; }),
  respaldo, restaurar: () => $('#f-restaurar').click(), csv,
  'guardar-pago': () => { D.cfg.datosPago = val('a-pago'); guardar('Datos guardados'); },
  'guardar-nom': () => { $$('[data-nom]').forEach(i => { if (i.value.trim()) uni(i.dataset.nom).nombre = i.value.trim(); }); guardar('Nombres guardados'); },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) ACT[b.dataset.act](b.dataset, b); else if (e.target.id === 'hoja' && !$('#hoja input, #hoja select')) cerrar(); });
/* Recuerda qué inquilinos están desplegados al cambiar de mes o guardar. */
document.addEventListener('toggle', e => { const id = e.target.dataset?.desp; if (id && e.target.isConnected) S.abiertos[e.target.open ? 'add' : 'delete'](id); }, true);
document.addEventListener('keydown', e => {
  if ($('#hoja').hidden) return; if (e.key === 'Escape') return cerrar();
  if (e.key === 'Tab') { const f = $$('#hoja button, #hoja a, #hoja input, #hoja select, #hoja summary').filter(x => !x.disabled && x.offsetParent), a = e.shiftKey ? f[0] : f[f.length - 1]; if (document.activeElement === a) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); } }
});
document.addEventListener('input', e => { const k = e.target.dataset.calc; if (k === 'pago') calcPago(); else if (k === 'pmonto') distribuir(); else if (k === 'pcheck') marcaPago(+e.target.dataset.i); else if (k === 'meses') cambiaMeses(); else if (k === 'reporte') calcReporte();
  else if (k === 'garantia') F.gar = true; else if (k === 'alquiler') { if (!F.id && !F.gar) $('#c-gar').value = $('#c-alq').value; }
  else if (k === 'ingreso') { txtDia(); if (!F.id && FECHA.test(val('c-ini'))) { const m = val('c-ini').slice(0, 7); $('#c-desde').value = m > mesHoy() ? m : mesHoy(); } } });
$('#f-restaurar').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) restaurar(f); });
/* Al volver a la app se releen los datos, por si se cambiaron en otra pestaña o cambió el día. */
document.addEventListener('visibilitychange', () => { if (!document.hidden && db && $('#hoja').hidden && S.v !== 'ajustes') cargar().then(pintar).then(() => subir()); else if (db) subir(); });
addEventListener('online', () => subir());

(async () => {
  try { await abrirDB(); await cargar(); pintar(); subir(); if (NAT) NAT.lista(); /* avisa que esta versión abrió bien */ navigator.storage?.persist?.(); }
  catch (e) { console.error(e); $('#vista').innerHTML = '<p class="vacio">No se pudieron abrir los datos en este navegador. Si usas una ventana privada, abre la app en una normal.</p>'; }
  if (!NAT && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
})();
