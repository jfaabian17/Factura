const SUPABASE_URL = 'https://kadvedtfwiguzrbqmfdn.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_YUXJM3EaCWDRVrVRXMdadQ_h8ef_aJO';

const db = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const FUNCIONES_MATH = new Set(['round', 'ceil', 'floor', 'abs', 'sqrt', 'min', 'max']);

let elementosCache = [];
let plantillasCache = [];
let ventanaSeleccionada = null;
let ultimaCotizacion = null;
let itemsFactura = [];
let facturaUid = 1;

// --- Utilidades ---
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 2800);
}

function money(val) {
  return '$' + Math.round(Number(val || 0)).toLocaleString('es-CO');
}

function moneyDec(val) {
  return '$' + Number(val || 0).toLocaleString('es-CO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function hoyISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizarCodigo(texto) {
  return String(texto || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]/g, '');
}

function codigoDe(el) {
  return normalizarCodigo(el.codigo || el.nombre);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizarExpresion(expr, tieneCodigoX) {
  let s = String(expr || '')
    .trim()
    .toLowerCase()
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/(\d),(\d)/g, '$1.$2') // 1,5 -> 1.5
    .replace(/[×·]/g, '*')          // × · -> *
    .replace(/÷/g, '/')             // ÷ -> /
    .replace(/\^/g, '**');          // ^ -> **

  if (!tieneCodigoX) {
    s = s.replace(/([\d)])\s*x\s*(?=[\d(a-z_])/g, '$1*');
    s = s.replace(/\s+x\s+/g, '*');
  }

  // Multiplicación implícita: (a+b)2, 2(a+b), 2div1, div1(a+b), (a+b)div1, div1 200
  s = s.replace(/\)\s*(?=[(\da-z_])/g, ')*');
  s = s.replace(/(?<![a-z0-9_.])(\d+(?:\.\d+)?)\s*(?=[a-z_(])/g, '$1*');
  s = s.replace(/\b([a-z_][a-z0-9_]*)\s*\(/g, (full, word) =>
    FUNCIONES_MATH.has(word) ? `${word}(` : `${word}*(`
  );
  s = s.replace(/\b([a-z_][a-z0-9_]*)\s+(?=[\da-z_])/g, '$1*');

  return s;
}

// Evalúa una sola línea de cálculo (obligatorio 1 material del catálogo)
function evaluarLinea(raw, numLinea, mapaElementos, tieneCodigoX, reservadas, ancho, alto) {
  const expr = normalizarExpresion(raw, tieneCodigoX);
  const palabras = expr.match(/\b[a-z_][a-z0-9_]*\b/g) || [];
  const materialesEnLinea = new Set();

  for (const p of palabras) {
    if (reservadas.has(p)) continue;
    if (mapaElementos.has(p)) {
      materialesEnLinea.add(p);
    } else {
      return { error: `Línea ${numLinea}: "${p}" no existe en tu catálogo de precios.` };
    }
  }

  if (materialesEnLinea.size === 0) {
    return { error: `Línea ${numLinea}: falta un material del catálogo en "${raw}".` };
  }

  if (materialesEnLinea.size > 1) {
    return {
      error: `Línea ${numLinea}: solo se permite 1 material por línea (pusiste: ${[...materialesEnLinea].join(', ')}).`
    };
  }

  const cod = [...materialesEnLinea][0];
  const el = mapaElementos.get(cod);
  const esPorCm = el.longitud_total_cm && Number(el.longitud_total_cm) > 0;
  const valorBase = esPorCm
    ? Number(el.precio) / Number(el.longitud_total_cm)
    : Number(el.precio);

  let fn;
  try {
    fn = new Function(
      'ancho', 'alto', 'round', 'ceil', 'floor', 'abs', 'sqrt', 'min', 'max', cod,
      `return (${expr});`
    );
  } catch {
    return { error: `Línea ${numLinea}: no se pudo leer la operación "${raw}".` };
  }

  const evaluar = valMat =>
    fn(
      Number(ancho), Number(alto),
      Math.round, Math.ceil, Math.floor, Math.abs, Math.sqrt, Math.min, Math.max,
      valMat
    );

  let subtotal, cantidad;
  try {
    subtotal = evaluar(valorBase);
    const cantCalc = evaluar(1) - evaluar(0);
    cantidad = Number.isFinite(cantCalc) ? cantCalc : (valorBase ? subtotal / valorBase : 0);
  } catch {
    return { error: `Línea ${numLinea}: error al calcular "${raw}".` };
  }

  if (typeof subtotal !== 'number' || Number.isNaN(subtotal) || !Number.isFinite(subtotal)) {
    return { error: `Línea ${numLinea}: "${raw}" no devolvió un número válido.` };
  }

  const cm = esPorCm ? cantidad : 0;
  const und = esPorCm
    ? (cantidad > 0 ? Math.ceil(cantidad / Number(el.longitud_total_cm)) : 0)
    : cantidad;

  return {
    item: {
      codigo: cod,
      nombre: el.nombre,
      esPorCm,
      cm,
      und,
      valorBase,
      subtotal
    }
  };
}

// Evalúa un bloque de texto (varias líneas o separadas por ";") y devuelve sus items y total
function evaluarBloque(textoBloque, lineaInicial, mapaElementos, tieneCodigoX, reservadas, ancho, alto) {
  const lineas = String(textoBloque || '').split('\n');
  const items = [];
  let total = 0;

  for (let i = 0; i < lineas.length; i++) {
    const numLinea = lineaInicial + i;
    const partes = lineas[i].split(';');

    for (const parte of partes) {
      const raw = parte.trim();
      if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;

      const res = evaluarLinea(raw, numLinea, mapaElementos, tieneCodigoX, reservadas, ancho, alto);
      if (res.error) return { error: res.error };

      items.push(res.item);
      total += res.item.subtotal;
    }
  }

  return { items, total };
}

// --- MOTOR CON SECCIONES DINÁMICAS: Nombre { calculos } ---
function calcularDesdeTexto(formulaTexto, ancho, alto) {
  const texto = String(formulaTexto || '');
  const mapaElementos = new Map(elementosCache.map(e => [codigoDe(e), e]));
  const tieneCodigoX = mapaElementos.has('x');
  const reservadas = new Set(['ancho', 'alto', ...FUNCIONES_MATH]);

  // Compatibilidad con fórmulas antiguas sin llaves { }
  if (!texto.includes('{') && !texto.includes('}')) {
    const bloque = evaluarBloque(texto, 1, mapaElementos, tieneCodigoX, reservadas, ancho, alto);
    if (bloque.error) return { error: bloque.error };
    if (!bloque.items.length) return { error: 'Escribe al menos una línea con un material.' };
    return {
      secciones: [{ nombre: null, items: bloque.items, total: bloque.total }],
      total: bloque.total
    };
  }

  const secciones = [];
  let totalGeneral = 0;

  let enBloque = false;
  let nombreSeccion = '';
  let buffer = '';
  let lineaActual = 1;
  let lineaInicioBuffer = 1;

  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];

    if (ch === '{') {
      if (enBloque) {
        return { error: `Línea ${lineaActual}: falta cerrar "}" en "${nombreSeccion}" antes de abrir otra sección.` };
      }

      const lineasPrev = buffer.split('\n');
      const noVacias = [];
      for (let j = 0; j < lineasPrev.length; j++) {
        const l = lineasPrev[j].trim();
        if (!l || l.startsWith('#') || l.startsWith('//')) continue;
        noVacias.push({ texto: l, numLinea: lineaInicioBuffer + j });
      }

      if (!noVacias.length) {
        return { error: `Línea ${lineaActual}: escribe un nombre antes de "{" (ej: Marco { ... }).` };
      }

      if (noVacias.length > 1) {
        const sueltas = noVacias.slice(0, -1);
        const itemsSueltos = [];
        let totalSueltos = 0;
        for (const s of sueltas) {
          const res = evaluarLinea(s.texto, s.numLinea, mapaElementos, tieneCodigoX, reservadas, ancho, alto);
          if (res.error) return { error: res.error };
          itemsSueltos.push(res.item);
          totalSueltos += res.item.subtotal;
        }
        secciones.push({ nombre: 'General', items: itemsSueltos, total: totalSueltos });
        totalGeneral += totalSueltos;
      }

      nombreSeccion = noVacias[noVacias.length - 1].texto.replace(/:+$/, '').trim();
      if (!nombreSeccion) {
        return { error: `Línea ${lineaActual}: escribe un nombre válido antes de "{".` };
      }

      enBloque = true;
      buffer = '';
      lineaInicioBuffer = lineaActual;
    } else if (ch === '}') {
      if (!enBloque) {
        return { error: `Línea ${lineaActual}: hay una "}" de más.` };
      }

      const bloque = evaluarBloque(buffer, lineaInicioBuffer, mapaElementos, tieneCodigoX, reservadas, ancho, alto);
      if (bloque.error) return { error: bloque.error };
      if (!bloque.items.length) {
        return { error: `La sección "${nombreSeccion}" está vacía.` };
      }

      secciones.push({
        nombre: nombreSeccion,
        items: bloque.items,
        total: bloque.total
      });
      totalGeneral += bloque.total;

      enBloque = false;
      nombreSeccion = '';
      buffer = '';
      lineaInicioBuffer = lineaActual;
    } else {
      buffer += ch;
      if (ch === '\n') lineaActual++;
    }
  }

  if (enBloque) {
    return { error: `Falta cerrar "}" en la sección "${nombreSeccion}".` };
  }

  const resto = evaluarBloque(buffer, lineaInicioBuffer, mapaElementos, tieneCodigoX, reservadas, ancho, alto);
  if (resto.error) return { error: resto.error };
  if (resto.items.length) {
    secciones.push({ nombre: 'General', items: resto.items, total: resto.total });
    totalGeneral += resto.total;
  }

  if (!secciones.length) {
    return { error: 'Escribe al menos una sección o línea con un material.' };
  }

  return { secciones, total: totalGeneral };
}

// --- Navegación ---
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`view-${btn.dataset.view}`).classList.add('active');
  });
});

document.querySelectorAll('.subtab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.subtab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.subview').forEach(v => v.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`subview-${btn.dataset.subview}`).classList.add('active');
  });
});

// --- Carga desde Supabase ---
async function cargarTodo() {
  const [resEl, resPl] = await Promise.all([
    db.from('elementos').select('*').order('id'),
    db.from('plantillas_calculo').select('*').order('id')
  ]);

  if (resEl.error) toast('Error cargando precios: ' + resEl.error.message);
  if (resPl.error) toast('Error cargando ventanas: ' + resPl.error.message);

  elementosCache = resEl.data || [];
  plantillasCache = resPl.data || [];

  if (ventanaSeleccionada) {
    ventanaSeleccionada = plantillasCache.find(p => p.id === ventanaSeleccionada.id) || null;
  }

  renderGridVentanas();
  renderTablaElementos();
  renderTablaPreciosRapidos();
  renderChipsCodigos();
  renderListaVentanasAdmin();
  actualizarPreviewFormula();
  recalcularCotizacion();
  renderListaFactura();
}

// ==========================================
// VISTA 1: COTIZAR (PARA TUS PADRES)
// ==========================================
function renderGridVentanas() {
  const grid = document.getElementById('grid-ventanas');
  if (!plantillasCache.length) {
    grid.innerHTML = '<p class="hint">Aún no hay ventanas creadas. Ve a <strong>Administrar</strong> para crear la primera.</p>';
    document.getElementById('panel-medidas').classList.add('hidden');
    document.getElementById('panel-resultado').classList.add('hidden');
    return;
  }

  grid.innerHTML = plantillasCache
    .map(p => {
      const active = ventanaSeleccionada && ventanaSeleccionada.id === p.id ? 'selected' : '';
      return `<button type="button" class="ventana-btn ${active}" data-ventana-id="${p.id}">${escapeHtml(p.nombre)}</button>`;
    })
    .join('');

  grid.querySelectorAll('[data-ventana-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.ventanaId);
      ventanaSeleccionada = plantillasCache.find(p => p.id === id) || null;
      renderGridVentanas();
      document.getElementById('titulo-ventana-activa').textContent =
        `2. Medidas para ${ventanaSeleccionada.nombre} (en cm)`;
      document.getElementById('panel-medidas').classList.remove('hidden');
      document.getElementById('in-ancho').focus();
      recalcularCotizacion();
    });
  });
}

function recalcularCotizacion() {
  const panelRes = document.getElementById('panel-resultado');
  const contSecciones = document.getElementById('resultado-secciones');
  const btnExcel = document.getElementById('btn-exportar-excel');
  const btnAgregar = document.getElementById('btn-agregar-factura');

  if (!ventanaSeleccionada) {
    ultimaCotizacion = null;
    panelRes.classList.add('hidden');
    return;
  }

  const ancho = Number(document.getElementById('in-ancho').value);
  const alto = Number(document.getElementById('in-alto').value);

  if (!ancho && !alto) {
    ultimaCotizacion = null;
    panelRes.classList.add('hidden');
    return;
  }

  const res = calcularDesdeTexto(ventanaSeleccionada.formula_texto, ancho, alto);

  if (res.error) {
    ultimaCotizacion = null;
    document.getElementById('resultado-total').textContent = 'Error';
    document.getElementById('subtitulo-resultado').textContent = res.error;
    contSecciones.innerHTML = '';
    btnExcel.classList.add('hidden');
    btnAgregar.classList.add('hidden');
    panelRes.classList.remove('hidden');
    return;
  }

  document.getElementById('subtitulo-resultado').textContent =
    `${ventanaSeleccionada.nombre} · ${ancho || 0} cm × ${alto || 0} cm`;
  document.getElementById('resultado-total').textContent = money(res.total);

  const tieneSeccionesNombradas = res.secciones.some(s => s.nombre);

  const htmlSecciones = res.secciones
    .map(sec => {
      const titulo = sec.nombre
        ? `<h3 class="seccion-titulo">Desglose ${escapeHtml(sec.nombre)}</h3>`
        : '';
      const etiquetaTotal = sec.nombre
        ? `Total ${escapeHtml(sec.nombre)}`
        : 'TOTAL';

      const filas = sec.items
        .map(
          it => `
          <tr>
            <td><strong>${escapeHtml(it.nombre)}</strong></td>
            <td>${it.esPorCm ? `${Number(it.cm.toFixed(2))} cm` : '—'}</td>
            <td>${Number(it.und.toFixed(2))} und</td>
            <td><strong>${money(it.subtotal)}</strong></td>
          </tr>`
        )
        .join('');

      return `
        <div class="seccion-resultado">
          ${titulo}
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Material</th>
                  <th>cm usados</th>
                  <th>Unidades</th>
                  <th>Valor</th>
                </tr>
              </thead>
              <tbody>${filas}</tbody>
              <tfoot>
                <tr>
                  <td colspan="3"><strong>${etiquetaTotal}</strong></td>
                  <td><strong>${money(sec.total)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>`;
    })
    .join('');

  const htmlTotalGeneral = tieneSeccionesNombradas
    ? `<div class="total-general-bar"><span>TOTAL</span><strong>${money(res.total)}</strong></div>`
    : '';

  contSecciones.innerHTML = htmlSecciones + htmlTotalGeneral;

  ultimaCotizacion = {
    ventana: ventanaSeleccionada.nombre,
    ancho: ancho || 0,
    alto: alto || 0,
    secciones: res.secciones,
    total: res.total
  };

  btnExcel.classList.remove('hidden');
  btnAgregar.classList.remove('hidden');
  panelRes.classList.remove('hidden');
}

document.getElementById('in-ancho').addEventListener('input', recalcularCotizacion);
document.getElementById('in-alto').addEventListener('input', recalcularCotizacion);

// Exportar una sola cotización rápida a Excel
function exportarCotizacionExcel() {
  if (!ultimaCotizacion) return toast('Primero calcula una cotización');
  if (typeof XLSX === 'undefined') return toast('No se cargó la librería de Excel');

  const { ventana, ancho, alto, secciones, total } = ultimaCotizacion;
  const fecha = hoyISO();

  const filas = [
    ['Cotización', ventana],
    ['Medidas (cm)', `${ancho} × ${alto}`],
    ['Fecha', fecha],
    []
  ];

  const tieneSeccionesNombradas = secciones.some(s => s.nombre);

  for (const sec of secciones) {
    if (sec.nombre) filas.push([`Desglose ${sec.nombre}`]);
    filas.push(['Material', 'cm usados', 'Unidades', 'Valor']);

    for (const it of sec.items) {
      filas.push([
        it.nombre,
        it.esPorCm ? Number(it.cm.toFixed(2)) : '',
        Number(it.und.toFixed(2)),
        Math.round(it.subtotal)
      ]);
    }

    filas.push([sec.nombre ? `Total ${sec.nombre}` : 'TOTAL', '', '', Math.round(sec.total)]);
    filas.push([]);
  }

  if (tieneSeccionesNombradas) {
    filas.push(['TOTAL GENERAL', '', '', Math.round(total)]);
  }

  const hoja = XLSX.utils.aoa_to_sheet(filas);
  hoja['!cols'] = [{ wch: 28 }, { wch: 14 }, { wch: 12 }, { wch: 16 }];

  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Cotizacion');

  const nombreLimpio = normalizarCodigo(ventana) || 'ventana';
  XLSX.writeFile(libro, `cotizacion_${nombreLimpio}_${ancho}x${alto}.xlsx`);
}

document.getElementById('btn-exportar-excel').addEventListener('click', exportarCotizacionExcel);

// ==========================================
// FACTURA MULTI-CÁLCULO + MODAL EMITIR
// ==========================================
function clonarCotizacion(cot) {
  return {
    uid: facturaUid++,
    ventana: cot.ventana,
    ancho: cot.ancho,
    alto: cot.alto,
    total: cot.total,
    secciones: cot.secciones.map(s => ({
      nombre: s.nombre,
      total: s.total,
      items: s.items.map(it => ({ ...it }))
    }))
  };
}

function agregarAFactura() {
  if (!ultimaCotizacion) return toast('Primero calcula una ventana válida');
  itemsFactura.push(clonarCotizacion(ultimaCotizacion));
  renderListaFactura();
  toast(`Agregado a la factura (${itemsFactura.length})`);
}

function renderListaFactura() {
  const ul = document.getElementById('lista-factura-items');
  const contador = document.getElementById('factura-contador');
  const totalEl = document.getElementById('factura-total-acumulado');
  const btnVaciar = document.getElementById('btn-vaciar-factura');

  contador.textContent = itemsFactura.length;

  if (!itemsFactura.length) {
    ul.innerHTML = '<li class="hint">Aún no has agregado cálculos a la factura.</li>';
    totalEl.textContent = '$0';
    btnVaciar.classList.add('hidden');
    return;
  }

  const granTotal = itemsFactura.reduce((acc, item) => acc + item.total, 0);
  totalEl.textContent = money(granTotal);
  btnVaciar.classList.remove('hidden');

  ul.innerHTML = itemsFactura
    .map(
      (item, idx) => `
      <li>
        <div>
          <strong>#${idx + 1} · ${escapeHtml(item.ventana)}</strong>
          <div class="hint">${item.ancho} cm × ${item.alto} cm</div>
        </div>
        <div class="factura-item-derecha">
          <strong>${money(item.total)}</strong>
          <button type="button" class="btn-danger" data-quitar-fac="${item.uid}" title="Quitar">✕</button>
        </div>
      </li>`
    )
    .join('');

  ul.querySelectorAll('[data-quitar-fac]').forEach(btn => {
    btn.addEventListener('click', () => {
      const uid = Number(btn.dataset.quitarFac);
      itemsFactura = itemsFactura.filter(x => x.uid !== uid);
      renderListaFactura();
    });
  });
}

function obtenerItemsParaEmitir() {
  if (itemsFactura.length > 0) return itemsFactura;
  if (ultimaCotizacion) return [clonarCotizacion(ultimaCotizacion)];
  return [];
}

function abrirModalFactura() {
  const lista = obtenerItemsParaEmitir();
  if (!lista.length) {
    return toast('Calcula o agrega al menos una ventana antes de emitir la factura.');
  }

  const total = lista.reduce((acc, it) => acc + it.total, 0);
  const textoCant = lista.length === 1 ? '1 cálculo' : `${lista.length} cálculos`;

  document.getElementById('modal-factura-resumen').textContent =
    `Se incluirán ${textoCant} · Total: ${money(total)}`;
  document.getElementById('fac-fecha').value = hoyISO();
  document.getElementById('modal-factura').classList.remove('hidden');
  document.getElementById('fac-nombre').focus();
}

function cerrarModalFactura() {
  document.getElementById('modal-factura').classList.add('hidden');
}

function leerDatosClienteModal() {
  const form = document.getElementById('form-emitir-factura');
  if (!form.reportValidity()) return null;

  const nombre = document.getElementById('fac-nombre').value.trim();
  const cc = document.getElementById('fac-cc').value.trim();
  const fecha = document.getElementById('fac-fecha').value || hoyISO();

  if (!nombre || !cc) {
    toast('Completa el nombre y la C.C.');
    return null;
  }

  return { nombre, cc, fecha };
}

function exportarFacturaExcel(datosCliente, lista) {
  if (typeof XLSX === 'undefined') return toast('No se cargó la librería de Excel');

  const granTotal = lista.reduce((acc, item) => acc + item.total, 0);
  const filas = [
    ['FACTURA'],
    ['Cliente', datosCliente.nombre],
    ['C.C. / NIT', datosCliente.cc],
    ['Fecha', datosCliente.fecha],
    [],
    ['RESUMEN DE CÁLCULOS'],
    ['#', 'Ventana / Cálculo', 'Medidas (cm)', 'Subtotal']
  ];

  lista.forEach((item, idx) => {
    filas.push([idx + 1, item.ventana, `${item.ancho} × ${item.alto}`, Math.round(item.total)]);
  });

  filas.push(['', '', 'TOTAL FACTURA', Math.round(granTotal)]);
  filas.push([]);
  filas.push(['DESGLOSE DE MATERIALES']);
  filas.push([]);

  lista.forEach((item, idx) => {
    filas.push([`#${idx + 1} · ${item.ventana} (${item.ancho} × ${item.alto} cm)`]);
    const tieneSecciones = item.secciones.some(s => s.nombre);

    for (const sec of item.secciones) {
      if (sec.nombre) filas.push([`Desglose ${sec.nombre}`]);
      filas.push(['Material', 'cm usados', 'Unidades', 'Valor']);

      for (const mat of sec.items) {
        filas.push([
          mat.nombre,
          mat.esPorCm ? Number(mat.cm.toFixed(2)) : '',
          Number(mat.und.toFixed(2)),
          Math.round(mat.subtotal)
        ]);
      }

      filas.push([
        sec.nombre ? `Total ${sec.nombre}` : `Subtotal #${idx + 1}`,
        '',
        '',
        Math.round(sec.total)
      ]);
    }

    if (tieneSecciones) {
      filas.push([`Subtotal #${idx + 1} (${item.ventana})`, '', '', Math.round(item.total)]);
    }
    filas.push([]);
  });

  filas.push(['TOTAL FACTURA', '', '', Math.round(granTotal)]);

  const hoja = XLSX.utils.aoa_to_sheet(filas);
  hoja['!cols'] = [{ wch: 30 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];

  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Factura');

  const clienteLimpio = normalizarCodigo(datosCliente.nombre) || 'cliente';
  XLSX.writeFile(libro, `factura_${clienteLimpio}_${datosCliente.fecha}.xlsx`);
  toast('Factura descargada en Excel');
}

function imprimirFactura(datosCliente, lista) {
  const granTotal = lista.reduce((acc, item) => acc + item.total, 0);
  const cont = document.getElementById('factura-imprimible');

  const resumenFilas = lista
    .map(
      (item, idx) => `
      <tr>
        <td>#${idx + 1}</td>
        <td><strong>${escapeHtml(item.ventana)}</strong></td>
        <td>${item.ancho} × ${item.alto} cm</td>
        <td><strong>${money(item.total)}</strong></td>
      </tr>`
    )
    .join('');

  const detalleHtml = lista
    .map((item, idx) => {
      const seccionesHtml = item.secciones
        .map(sec => {
          const filas = sec.items
            .map(
              mat => `
              <tr>
                <td>${escapeHtml(mat.nombre)}</td>
                <td>${mat.esPorCm ? `${Number(mat.cm.toFixed(2))} cm` : '—'}</td>
                <td>${Number(mat.und.toFixed(2))} und</td>
                <td>${money(mat.subtotal)}</td>
              </tr>`
            )
            .join('');

          return `
            ${sec.nombre ? `<h4>Desglose ${escapeHtml(sec.nombre)}</h4>` : ''}
            <table>
              <thead>
                <tr>
                  <th>Material</th>
                  <th>cm usados</th>
                  <th>Unidades</th>
                  <th>Valor</th>
                </tr>
              </thead>
              <tbody>${filas}</tbody>
              <tfoot>
                <tr>
                  <td colspan="3"><strong>${sec.nombre ? `Total ${escapeHtml(sec.nombre)}` : `Subtotal #${idx + 1}`}</strong></td>
                  <td><strong>${money(sec.total)}</strong></td>
                </tr>
              </tfoot>
            </table>`;
        })
        .join('');

      return `
        <div class="print-bloque">
          <h3>#${idx + 1} · ${escapeHtml(item.ventana)} (${item.ancho} × ${item.alto} cm) — ${money(item.total)}</h3>
          ${seccionesHtml}
        </div>`;
    })
    .join('');

  cont.innerHTML = `
    <div class="print-header">
      <div>
        <h1>FACTURA</h1>
        <div class="print-meta">
          <p><strong>Cliente:</strong> ${escapeHtml(datosCliente.nombre)}</p>
          <p><strong>C.C. / NIT:</strong> ${escapeHtml(datosCliente.cc)}</p>
        </div>
      </div>
      <div class="print-meta" style="text-align: right;">
        <p><strong>Fecha:</strong> ${escapeHtml(datosCliente.fecha)}</p>
        <p><strong>Ítems:</strong> ${lista.length}</p>
      </div>
    </div>

    <div class="print-bloque">
      <h3>Resumen</h3>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Cálculo</th>
            <th>Medidas</th>
            <th>Subtotal</th>
          </tr>
        </thead>
        <tbody>${resumenFilas}</tbody>
      </table>
    </div>

    ${detalleHtml}

    <div class="print-total-final">
      <span>TOTAL FACTURA</span>
      <span>${money(granTotal)}</span>
    </div>
  `;

  window.print();
}

document.getElementById('btn-agregar-factura').addEventListener('click', agregarAFactura);

document.getElementById('btn-vaciar-factura').addEventListener('click', () => {
  itemsFactura = [];
  renderListaFactura();
  toast('Lista de factura vaciada');
});

document.getElementById('btn-emitir-factura').addEventListener('click', abrirModalFactura);
document.getElementById('btn-cerrar-modal').addEventListener('click', cerrarModalFactura);
document.getElementById('btn-cancelar-modal').addEventListener('click', cerrarModalFactura);

document.getElementById('modal-factura').addEventListener('click', e => {
  if (e.target.id === 'modal-factura') cerrarModalFactura();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') cerrarModalFactura();
});

document.getElementById('form-emitir-factura').addEventListener('submit', e => {
  e.preventDefault();
  const datos = leerDatosClienteModal();
  if (!datos) return;
  const lista = obtenerItemsParaEmitir();
  if (!lista.length) return toast('No hay cálculos para facturar');

  exportarFacturaExcel(datos, lista);
  cerrarModalFactura();
});

document.getElementById('btn-imprimir-factura').addEventListener('click', () => {
  const datos = leerDatosClienteModal();
  if (!datos) return;
  const lista = obtenerItemsParaEmitir();
  if (!lista.length) return toast('No hay cálculos para facturar');

  cerrarModalFactura();
  imprimirFactura(datos, lista);
});

function enviarFacturaWhatsApp(datosCliente, lista) {
  const granTotal = lista.reduce((acc, item) => acc + item.total, 0);
  const telLimpio = (document.getElementById('fac-telefono')?.value || '').replace(/\D/g, '');
  const numero = telLimpio.length === 10 ? `57${telLimpio}` : telLimpio;

  const lineas = [
    '*FACTURA*',
    `*Cliente:* ${datosCliente.nombre}`,
    `*C.C. / NIT:* ${datosCliente.cc}`,
    `*Fecha:* ${datosCliente.fecha}`,
    '',
    '*Detalle:*'
  ];

  lista.forEach((item, idx) => {
    lineas.push(`${idx + 1}. *${item.ventana}* (${item.ancho} × ${item.alto} cm) — ${money(item.total)}`);
  });

  lineas.push('');
  lineas.push(`*TOTAL: ${money(granTotal)}*`);

  const texto = encodeURIComponent(lineas.join('\n'));
  const url = numero
    ? `https://wa.me/${numero}?text=${texto}`
    : `https://wa.me/?text=${texto}`;

  window.open(url, '_blank');
}

document.getElementById('btn-whatsapp-factura').addEventListener('click', () => {
  const datos = leerDatosClienteModal();
  if (!datos) return;
  const lista = obtenerItemsParaEmitir();
  if (!lista.length) return toast('No hay cálculos para facturar');

  enviarFacturaWhatsApp(datos, lista);
  cerrarModalFactura();
});

// ==========================================
// VISTA RÁPIDA: PRECIOS ($)
// ==========================================
async function guardarPrecioRapido(id, inputEl, btnEl) {
  const valorTexto = inputEl.value.trim();
  const nuevoPrecio = Number(valorTexto);

  if (valorTexto === '' || Number.isNaN(nuevoPrecio) || nuevoPrecio < 0) {
    return toast('Ingresa un precio válido');
  }

  btnEl.disabled = true;
  const { error } = await db
    .from('elementos')
    .update({ precio: nuevoPrecio })
    .eq('id', id);
  btnEl.disabled = false;

  if (error) return toast('Error actualizando precio: ' + error.message);

  toast('Precio actualizado');
  await cargarTodo();
}

function renderTablaPreciosRapidos() {
  const tbody = document.getElementById('tabla-precios-rapidos');
  if (!tbody) return;

  if (!elementosCache.length) {
    tbody.innerHTML = '<tr><td colspan="2" class="hint">No hay materiales todavía.</td></tr>';
    return;
  }

  tbody.innerHTML = elementosCache
    .map(
      el => `
      <tr>
        <td><strong>${escapeHtml(el.nombre)}</strong></td>
        <td>
          <div class="precio-rapido-edit">
            <input type="number" step="0.01" min="0" value="${Number(el.precio || 0)}" data-precio-input="${el.id}" />
            <button type="button" class="btn-small" data-guardar-precio="${el.id}">Guardar</button>
          </div>
        </td>
      </tr>`
    )
    .join('');

  tbody.querySelectorAll('[data-guardar-precio]').forEach(btn => {
    const id = Number(btn.dataset.guardarPrecio);
    const input = tbody.querySelector(`[data-precio-input="${id}"]`);

    btn.addEventListener('click', () => guardarPrecioRapido(id, input, btn));
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        guardarPrecioRapido(id, input, btn);
      }
    });
  });
}

// ==========================================
// VISTA 2A: FÓRMULAS / VENTANAS (ADMIN)
// ==========================================
function renderChipsCodigos() {
  const cont = document.getElementById('chips-codigos');
  if (!elementosCache.length) {
    cont.innerHTML = '<span class="hint">Primero agrega materiales en la pestaña "Precios".</span>';
    return;
  }

  cont.innerHTML = elementosCache
    .map(el => {
      const cod = codigoDe(el);
      const tipo = el.longitud_total_cm ? 'cm' : 'und';
      return `<button type="button" class="chip" data-insert="${cod}">${cod} (${escapeHtml(el.nombre)} · ${tipo})</button>`;
    })
    .join('');

  cont.querySelectorAll('[data-insert]').forEach(chip => {
    chip.addEventListener('click', () => {
      const ta = document.getElementById('formula-texto');
      const insertar = `${chip.dataset.insert} * `;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + insertar + ta.value.slice(end);
      ta.focus();
      ta.setSelectionRange(start + insertar.length, start + insertar.length);
      actualizarPreviewFormula();
    });
  });
}

function actualizarPreviewFormula() {
  const texto = document.getElementById('formula-texto').value;
  const ancho = Number(document.getElementById('test-ancho').value || 0);
  const alto = Number(document.getElementById('test-alto').value || 0);
  const salida = document.getElementById('preview-salida');

  if (!texto.trim()) {
    salida.innerHTML = '<span class="hint">Escribe tu fórmula para ver el cálculo en vivo.</span>';
    return;
  }

  const res = calcularDesdeTexto(texto, ancho, alto);
  if (res.error) {
    salida.innerHTML = `<div class="error-text">${escapeHtml(res.error)}</div>`;
    return;
  }

  const bloquesHtml = res.secciones
    .map(sec => {
      const filas = sec.items
        .map(it => {
          const detalleCant = it.esPorCm
            ? `${Number(it.cm.toFixed(2))} cm (${it.und} und)`
            : `${Number(it.und.toFixed(2))} und`;
          return `<div><code>${it.codigo}</code> (${escapeHtml(it.nombre)}): <strong>${detalleCant}</strong> → <strong>${money(it.subtotal)}</strong></div>`;
        })
        .join('');

      if (!sec.nombre) return `<div class="preview-seccion">${filas}</div>`;

      return `
        <div class="preview-seccion">
          <div class="preview-seccion-titulo">Desglose ${escapeHtml(sec.nombre)}</div>
          ${filas}
          <div class="preview-seccion-total">Total ${escapeHtml(sec.nombre)}: ${money(sec.total)}</div>
        </div>`;
    })
    .join('');

  salida.innerHTML = `
    ${bloquesHtml}
    <div style="margin-top:0.6rem;padding-top:0.5rem;border-top:1px solid #e5e7eb;">
      <strong>TOTAL: ${money(res.total)}</strong>
    </div>`;
}

document.getElementById('formula-texto').addEventListener('input', actualizarPreviewFormula);
document.getElementById('test-ancho').addEventListener('input', actualizarPreviewFormula);
document.getElementById('test-alto').addEventListener('input', actualizarPreviewFormula);

function limpiarFormFormula() {
  document.getElementById('formula-id').value = '';
  document.getElementById('form-formula').reset();
  document.getElementById('titulo-form-formula').textContent = 'Crear nueva ventana';
  actualizarPreviewFormula();
}

document.getElementById('btn-limpiar-formula').addEventListener('click', limpiarFormFormula);

document.getElementById('form-formula').addEventListener('submit', async e => {
  e.preventDefault();
  const id = document.getElementById('formula-id').value;
  const nombre = document.getElementById('formula-nombre').value.trim();
  const formula_texto = document.getElementById('formula-texto').value.trim();

  const prueba = calcularDesdeTexto(formula_texto, 100, 100);
  if (prueba.error) return toast(prueba.error);

  const payload = { nombre, formula_texto };
  const query = id
    ? db.from('plantillas_calculo').update(payload).eq('id', Number(id))
    : db.from('plantillas_calculo').insert(payload);

  const { error } = await query;
  if (error) return toast('Error guardando ventana: ' + error.message);

  toast(id ? 'Ventana actualizada' : 'Ventana creada');
  limpiarFormFormula();
  await cargarTodo();
});

function renderListaVentanasAdmin() {
  const ul = document.getElementById('lista-ventanas-admin');
  if (!plantillasCache.length) {
    ul.innerHTML = '<li class="hint">No hay ventanas guardadas todavía.</li>';
    return;
  }

  ul.innerHTML = plantillasCache
    .map(
      p => `
      <li>
        <div>
          <strong>${escapeHtml(p.nombre)}</strong>
          <div class="hint">${escapeHtml((p.formula_texto || '').replace(/\s+/g, ' ').trim())}</div>
        </div>
        <div>
          <button type="button" class="btn-small" data-edit-p="${p.id}">Editar</button>
          <button type="button" class="btn-danger" data-del-p="${p.id}">Eliminar</button>
        </div>
      </li>`
    )
    .join('');

  ul.querySelectorAll('[data-edit-p]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = plantillasCache.find(x => x.id === Number(btn.dataset.editP));
      if (!p) return;
      document.getElementById('formula-id').value = p.id;
      document.getElementById('formula-nombre').value = p.nombre;
      document.getElementById('formula-texto').value = p.formula_texto || '';
      document.getElementById('titulo-form-formula').textContent = `Editando: ${p.nombre}`;
      actualizarPreviewFormula();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  ul.querySelectorAll('[data-del-p]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const { error } = await db.from('plantillas_calculo').delete().eq('id', Number(btn.dataset.delP));
      if (error) return toast('Error: ' + error.message);
      if (ventanaSeleccionada?.id === Number(btn.dataset.delP)) ventanaSeleccionada = null;
      toast('Ventana eliminada');
      await cargarTodo();
    });
  });
}

// ==========================================
// VISTA 2B: PRECIOS / MATERIALES (ADMIN)
// ==========================================
function toggleCampoLongitud() {
  const modo = document.getElementById('el-modo').value;
  const wrap = document.getElementById('wrap-longitud');
  const inp = document.getElementById('el-longitud');
  if (modo === 'cm') {
    wrap.classList.remove('hidden');
    inp.required = true;
    if (!inp.value) inp.value = 600;
  } else {
    wrap.classList.add('hidden');
    inp.required = false;
    inp.value = '';
  }
}

document.getElementById('el-modo').addEventListener('change', toggleCampoLongitud);

function limpiarFormElemento() {
  document.getElementById('el-id').value = '';
  document.getElementById('form-elemento').reset();
  document.getElementById('el-modo').value = 'cm';
  document.getElementById('el-longitud').value = '600';
  document.getElementById('titulo-form-el').textContent = 'Agregar material';
  toggleCampoLongitud();
}

document.getElementById('btn-limpiar-el').addEventListener('click', limpiarFormElemento);

document.getElementById('form-elemento').addEventListener('submit', async e => {
  e.preventDefault();
  const id = document.getElementById('el-id').value;
  const modo = document.getElementById('el-modo').value;
  const codigo = normalizarCodigo(document.getElementById('el-codigo').value);
  if (!codigo) return toast('El código solo puede tener letras y números.');

  const payload = {
    codigo,
    nombre: document.getElementById('el-nombre').value.trim(),
    precio: Number(document.getElementById('el-precio').value),
    unidad: modo === 'cm' ? `tramo ${document.getElementById('el-longitud').value}cm` : 'und',
    longitud_total_cm: modo === 'cm' ? Number(document.getElementById('el-longitud').value) : null
  };

  const query = id
    ? db.from('elementos').update(payload).eq('id', Number(id))
    : db.from('elementos').insert(payload);

  const { error } = await query;
  if (error) return toast('Error guardando material: ' + error.message);

  toast(id ? 'Precio actualizado' : 'Material guardado');
  limpiarFormElemento();
  await cargarTodo();
});

function renderTablaElementos() {
  const tbody = document.getElementById('tabla-elementos');
  tbody.innerHTML = elementosCache
    .map(el => {
      const cod = codigoDe(el);
      const esPorCm = el.longitud_total_cm && Number(el.longitud_total_cm) > 0;
      const baseTexto = esPorCm
        ? `${moneyDec(el.precio / el.longitud_total_cm)} / cm (${el.longitud_total_cm} cm)`
        : `${money(el.precio)} / und`;

      return `
        <tr>
          <td><code>${cod}</code></td>
          <td>${escapeHtml(el.nombre)}</td>
          <td><strong>${money(el.precio)}</strong></td>
          <td>${baseTexto}</td>
          <td>
            <button type="button" class="btn-small" data-edit-el="${el.id}">Editar</button>
            <button type="button" class="btn-danger" data-del-el="${el.id}">Eliminar</button>
          </td>
        </tr>`;
    })
    .join('');

  tbody.querySelectorAll('[data-edit-el]').forEach(btn => {
    btn.addEventListener('click', () => {
      const el = elementosCache.find(x => x.id === Number(btn.dataset.editEl));
      if (!el) return;
      const esPorCm = el.longitud_total_cm && Number(el.longitud_total_cm) > 0;
      document.getElementById('el-id').value = el.id;
      document.getElementById('el-codigo').value = codigoDe(el);
      document.getElementById('el-nombre').value = el.nombre;
      document.getElementById('el-precio').value = el.precio;
      document.getElementById('el-modo').value = esPorCm ? 'cm' : 'und';
      document.getElementById('el-longitud').value = esPorCm ? el.longitud_total_cm : '';
      document.getElementById('titulo-form-el').textContent = `Editando: ${el.nombre}`;
      toggleCampoLongitud();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  tbody.querySelectorAll('[data-del-el]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const { error } = await db.from('elementos').delete().eq('id', Number(btn.dataset.delEl));
      if (error) return toast('Error: ' + error.message);
      toast('Material eliminado');
      await cargarTodo();
    });
  });
}

// --- Inicio ---
toggleCampoLongitud();
cargarTodo();