const SUPABASE_URL = 'https://kadvedtfwiguzrbqmfdn.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_YUXJM3EaCWDRVrVRXMdadQ_h8ef_aJO';

const db = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const FUNCIONES_MATH = new Set(['round', 'ceil', 'floor', 'abs', 'sqrt', 'min', 'max']);

let elementosCache = [];
let plantillasCache = [];
let ventanaSeleccionada = null;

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

  // Si no existe un material llamado exactamente "x", usar "x" como multiplicación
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

// --- CALCULADORA LIBRE (OBLIGATORIO 1 MATERIAL POR LÍNEA) ---
function calcularDesdeTexto(formulaTexto, ancho, alto) {
  const lineas = String(formulaTexto || '').split('\n');
  const items = [];
  let total = 0;

  const mapaElementos = new Map(elementosCache.map(e => [codigoDe(e), e]));
  const tieneCodigoX = mapaElementos.has('x');
  const reservadas = new Set(['ancho', 'alto', ...FUNCIONES_MATH]);

  for (let i = 0; i < lineas.length; i++) {
    const raw = lineas[i].trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;

    const expr = normalizarExpresion(raw, tieneCodigoX);

    const palabras = expr.match(/\b[a-z_][a-z0-9_]*\b/g) || [];
    const materialesEnLinea = new Set();

    for (const p of palabras) {
      if (reservadas.has(p)) continue;
      if (mapaElementos.has(p)) {
        materialesEnLinea.add(p);
      } else {
        return { error: `Línea ${i + 1}: "${p}" no existe en tu catálogo de precios.` };
      }
    }

    if (materialesEnLinea.size === 0) {
      return {
        error: `Línea ${i + 1}: falta un material del catálogo en "${raw}".`
      };
    }

    if (materialesEnLinea.size > 1) {
      return {
        error: `Línea ${i + 1}: solo se permite 1 material por línea (pusiste: ${[...materialesEnLinea].join(', ')}).`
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
      return { error: `Línea ${i + 1}: no se pudo leer la operación "${raw}".` };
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
      return { error: `Línea ${i + 1}: error al calcular "${raw}".` };
    }

    if (typeof subtotal !== 'number' || Number.isNaN(subtotal) || !Number.isFinite(subtotal)) {
      return { error: `Línea ${i + 1}: "${raw}" no devolvió un número válido.` };
    }

    const cm = esPorCm ? cantidad : 0;
    // Por cm: cantidad_usada / longitud_del_tramo redondeado hacia arriba (0.1 -> 1, 1.4 -> 2)
    // Por unidad: exactamente el número de unidades de la operación
    const und = esPorCm
      ? (cantidad > 0 ? Math.ceil(cantidad / Number(el.longitud_total_cm)) : 0)
      : cantidad;

    total += subtotal;

    items.push({
      codigo: cod,
      nombre: el.nombre,
      esPorCm,
      cm,
      und,
      valorBase,
      subtotal
    });
  }

  if (items.length === 0) {
    return { error: 'Escribe al menos una línea con un material.' };
  }

  return { items, total };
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
  renderChipsCodigos();
  renderListaVentanasAdmin();
  actualizarPreviewFormula();
  recalcularCotizacion();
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
  if (!ventanaSeleccionada) {
    panelRes.classList.add('hidden');
    return;
  }

  const ancho = Number(document.getElementById('in-ancho').value);
  const alto = Number(document.getElementById('in-alto').value);

  if (!ancho && !alto) {
    panelRes.classList.add('hidden');
    return;
  }

  const res = calcularDesdeTexto(ventanaSeleccionada.formula_texto, ancho, alto);
  const tbody = document.getElementById('tabla-resultado');
  const tfoot = document.getElementById('tabla-resultado-total');

  if (res.error) {
    document.getElementById('resultado-total').textContent = 'Error';
    document.getElementById('subtitulo-resultado').textContent = res.error;
    tbody.innerHTML = '';
    tfoot.innerHTML = '';
    panelRes.classList.remove('hidden');
    return;
  }

  document.getElementById('subtitulo-resultado').textContent =
    `${ventanaSeleccionada.nombre} · ${ancho || 0} cm × ${alto || 0} cm`;
  document.getElementById('resultado-total').textContent = money(res.total);

  tbody.innerHTML = res.items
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

  tfoot.innerHTML = `
    <tr>
      <td colspan="3"><strong>TOTAL</strong></td>
      <td><strong>${money(res.total)}</strong></td>
    </tr>`;

  panelRes.classList.remove('hidden');
}

document.getElementById('in-ancho').addEventListener('input', recalcularCotizacion);
document.getElementById('in-alto').addEventListener('input', recalcularCotizacion);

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
      const prefijo = ta.value && !ta.value.endsWith('\n') ? '\n' : '';
      ta.value += `${prefijo}${chip.dataset.insert} * `;
      ta.focus();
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

  const filas = res.items
    .map(it => {
      const detalleCant = it.esPorCm
        ? `${Number(it.cm.toFixed(2))} cm (${it.und} und)`
        : `${Number(it.und.toFixed(2))} und`;
      return `<div><code>${it.codigo}</code> (${escapeHtml(it.nombre)}): <strong>${detalleCant}</strong> → <strong>${money(it.subtotal)}</strong></div>`;
    })
    .join('');

  salida.innerHTML = `
    ${filas}
    <div style="margin-top:0.6rem;padding-top:0.5rem;border-top:1px solid #e5e7eb;">
      <strong>Total dinero: ${money(res.total)}</strong>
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

  // Validar antes de guardar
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
          <div class="hint">${escapeHtml((p.formula_texto || '').replace(/\n/g, ' · '))}</div>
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
  document.getElementById('el-iva').value = '0';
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
    precio_vta_sin_iva: Number(document.getElementById('el-precio').value),
    vlr_iva_unitario: Number(document.getElementById('el-iva').value),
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
      document.getElementById('el-precio').value = el.precio_vta_sin_iva;
      document.getElementById('el-iva').value = el.vlr_iva_unitario;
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