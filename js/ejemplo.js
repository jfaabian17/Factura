const SUPABASE_URL = 'https://kadvedtfwiguzrbqmfdn.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_YUXJM3EaCWDRVrVRXMdadQ_h8ef_aJO';

const db = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const FUNCIONES_MATH = new Set(['round', 'ceil', 'floor', 'abs', 'sqrt', 'min', 'max', 'subir10', 'c10']);

// ==========================================
// CONFIGURACIÓN INDEPENDIENTE POR CATEGORÍA
// (Cada categoría tiene sus propios textos, formato y cálculo
// para poder personalizarlas por separado más adelante)
// ==========================================
function formatearNombreBase(nombreBase, colorSel, cp) {
  const base = String(nombreBase || '').trim();
  const palabraPuerta = cp === 1 ? 'puerta' : 'puertas';
  if (/\{tp\}|\{cp\}/i.test(base)) {
    return base
      .replace(/\{tp\}/gi, colorSel)
      .replace(/\{cp\}/gi, String(cp));
  }
  return `${base} ${colorSel} ${cp} ${palabraPuerta}`;
}

const CATEGORIAS = {
  ventanas: {
    id: 'ventanas',
    plural: 'Ventanas',
    singular: 'ventana',
    tituloPaso1: '1. Escoge el tipo de ventana',
    tituloCrear: 'Crear nueva ventana',
    botonGuardar: 'Guardar ventana',
    tituloGuardadas: 'Ventanas guardadas',
    placeholderNombre: 'Ej: ventana 5020',
    labelCp: 'Cantidad de puertas — cp',
    defaultCp: '2',
    formatearNombre(nombreBase, colorSel, cp) {
      return formatearNombreBase(nombreBase, colorSel, cp);
    },
    calcular(formulaTexto, ancho, alto, opciones) {
      return calcularDesdeTexto(formulaTexto, ancho, alto, opciones);
    }
  },
  puertas: {
    id: 'puertas',
    plural: 'Puertas',
    singular: 'puerta',
    tituloPaso1: '1. Escoge el tipo de puerta',
    tituloCrear: 'Crear nueva puerta',
    botonGuardar: 'Guardar puerta',
    tituloGuardadas: 'Puertas guardadas',
    placeholderNombre: 'Ej: puerta aluminio',
    labelCp: 'Cantidad de puertas — cp',
    defaultCp: '2',
    formatearNombre(nombreBase, colorSel, cp) {
      return formatearNombreBase(nombreBase, colorSel, cp);
    },
    calcular(formulaTexto, ancho, alto, opciones) {
      return calcularDesdeTexto(formulaTexto, ancho, alto, opciones);
    }
  },
  divisiones: {
    id: 'divisiones',
    plural: 'Divisiones',
    singular: 'división',
    tituloPaso1: '1. Escoge el tipo de división',
    tituloCrear: 'Crear nueva división',
    botonGuardar: 'Guardar división',
    tituloGuardadas: 'Divisiones guardadas',
    placeholderNombre: 'Ej: división baño',
    labelCp: 'Cantidad de puertas — cp',
    defaultCp: '2',
    formatearNombre(nombreBase, colorSel, cp) {
      return formatearNombreBase(nombreBase, colorSel, cp);
    },
    calcular(formulaTexto, ancho, alto, opciones) {
      return calcularDesdeTexto(formulaTexto, ancho, alto, opciones);
    }
  }
};

function crearEstadoInicialCategoria(catId) {
  return {
    plantilla: null,
    ancho: '',
    alto: '',
    cp: CATEGORIAS[catId].defaultCp,
    color: 'blanco',
    laminaId: '',
    manoObra: '',
    ultimaCotizacion: null
  };
}

const estadoPorCategoria = {
  ventanas: crearEstadoInicialCategoria('ventanas'),
  puertas: crearEstadoInicialCategoria('puertas'),
  divisiones: crearEstadoInicialCategoria('divisiones')
};

let categoriaCotizar = 'ventanas';
let categoriaAdmin = 'ventanas';

let elementosCache = [];
let plantillasCache = [];
let itemsFactura = [];
let facturaUid = 1;

function configCat(catId) {
  return CATEGORIAS[catId] || CATEGORIAS.ventanas;
}

function estadoActual() {
  return estadoPorCategoria[categoriaCotizar];
}

function categoriaDe(plantilla) {
  const c = String(plantilla?.categoria || 'ventanas').trim().toLowerCase();
  return CATEGORIAS[c] ? c : 'ventanas';
}

function plantillasDeCategoria(catId) {
  return plantillasCache.filter(p => categoriaDe(p) === catId);
}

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

function moneyDec(val, maxDec = 2) {
  return '$' + Number(val || 0).toLocaleString('es-CO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: maxDec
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

function colorDe(el) {
  const c = String(el.color || 'unicolor').trim().toLowerCase();
  if (c === 'blanco' || c === 'negro') return c;
  return 'unicolor';
}

function badgeColorHtml(color) {
  const c = color === 'blanco' || color === 'negro' ? color : 'unicolor';
  const texto = c === 'unicolor' ? 'Unicolor' : c.charAt(0).toUpperCase() + c.slice(1);
  return `<span class="color-badge color-${c}">${texto}</span>`;
}

function modoElemento(el) {
  const u = String(el.unidad || '').trim().toLowerCase();
  if (u === 'cm2' || u.startsWith('cm2 ') || u.includes('cm²')) return 'cm2';
  if (el.longitud_total_cm && Number(el.longitud_total_cm) > 0) return 'cm';
  return 'und';
}

function ordenarElementos(lista) {
  const minIdPorCodigo = new Map();
  for (const el of lista) {
    const cod = codigoDe(el);
    const id = Number(el.id || 0);
    if (!minIdPorCodigo.has(cod) || id < minIdPorCodigo.get(cod)) {
      minIdPorCodigo.set(cod, id);
    }
  }

  const ordenColor = { blanco: 0, negro: 1, unicolor: 2 };

  return [...lista].sort((a, b) => {
    const grpA = minIdPorCodigo.get(codigoDe(a)) ?? 0;
    const grpB = minIdPorCodigo.get(codigoDe(b)) ?? 0;
    if (grpA !== grpB) return grpA - grpB;

    const colA = ordenColor[colorDe(a)] ?? 3;
    const colB = ordenColor[colorDe(b)] ?? 3;
    if (colA !== colB) return colA - colB;

    return Number(a.id || 0) - Number(b.id || 0);
  });
}

function obtenerLaminas() {
  return elementosCache.filter(el => modoElemento(el) === 'cm2');
}

function obtenerLaminaPorId(id) {
  const laminas = obtenerLaminas();
  if (!laminas.length) return null;
  const encontrada = laminas.find(l => String(l.id) === String(id));
  return encontrada || laminas[0];
}

function formulaUsaLam(texto) {
  return /\blam\b/i.test(String(texto || ''));
}

function leerEnteroPuertas(inputId) {
  const raw = document.getElementById(inputId)?.value ?? '';
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

// Redondeo cada 10 cm para materiales cm² / lam
function subir10(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.ceil(Number((n / 10).toFixed(6))) * 10;
}

// Regla para materiales por cm:
// >0 a 40 -> 50 | 41 a 90 -> 100 | 91 a 140 -> 150 | 141 a 190 -> 200 ...
function redondearCm50(cm) {
  const n = Number(cm);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.ceil(Number(((n + 10) / 50).toFixed(6))) * 50;
}

function formatearDimensionesCm2(lados, cm2) {
  if (!cm2 || cm2 <= 0) return '0 cm²';
  if (!lados || lados.length < 2) {
    return `${Number(cm2.toFixed(2))} cm²`;
  }
  if (lados.length === 2) {
    const [l1, l2] = lados;
    const areaBase = l1 * l2;
    const factor = areaBase > 0 ? cm2 / areaBase : 1;
    if (areaBase > 0 && Math.abs(factor - 1) > 0.001) {
      const mult = Number(factor.toFixed(2));
      return `${mult} × (${l1} × ${l2} cm)`;
    }
    return `${l1} × ${l2} cm`;
  }
  if (lados.length % 2 === 0) {
    const pares = [];
    for (let i = 0; i < lados.length; i += 2) {
      pares.push(`${lados[i]} × ${lados[i + 1]} cm`);
    }
    return pares.join(' + ');
  }
  return `${Number(cm2.toFixed(2))} cm²`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getInputsManoObra() {
  return document.querySelectorAll('.in-mano-obra');
}

function setManoObraValor(valor) {
  getInputsManoObra().forEach(inp => {
    if (inp.value !== valor) inp.value = valor;
  });
}

function configurarInputEntero(inputEl, onChange) {
  if (!inputEl) return;
  inputEl.addEventListener('keydown', e => {
    if (['.', ',', 'e', 'E', '+', '-'].includes(e.key)) {
      e.preventDefault();
    }
  });
  inputEl.addEventListener('input', () => {
    const limpio = inputEl.value.replace(/\D/g, '');
    if (inputEl.value !== limpio) inputEl.value = limpio;
    onChange();
  });
  inputEl.addEventListener('blur', () => {
    const n = parseInt(inputEl.value, 10);
    if (!Number.isFinite(n) || n < 1) {
      inputEl.value = '1';
      onChange();
    }
  });
}

// --- Resolución de materiales según color (blanco / negro / unicolor) ---
function agruparElementosPorCodigo() {
  const mapa = new Map();
  for (const el of elementosCache) {
    const cod = codigoDe(el);
    if (!mapa.has(cod)) mapa.set(cod, []);
    mapa.get(cod).push(el);
  }
  return mapa;
}

function resolverElementoPorColor(cod, mapaGrupos, colorSel) {
  const candidatos = mapaGrupos.get(cod) || [];
  if (!candidatos.length) return { el: null, noExiste: true };

  const exacto = candidatos.find(e => colorDe(e) === colorSel);
  if (exacto) return { el: exacto };

  const unicolor = candidatos.find(e => colorDe(e) === 'unicolor');
  if (unicolor) return { el: unicolor };

  const disponibles = [...new Set(candidatos.map(e => colorDe(e)))].join(', ');
  return {
    el: null,
    error: `"${cod}" no tiene precio en color ${colorSel} (solo existe en: ${disponibles}).`
  };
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

// --- Helpers para redondeo cada 10 cm en materiales cm² / lam ---
function tieneParentesisExternos(str) {
  const s = str.trim();
  if (!s.startsWith('(') || !s.endsWith(')')) return false;
  let nivel = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') nivel++;
    else if (s[i] === ')') nivel--;
    if (nivel === 0 && i < s.length - 1) return false;
  }
  return nivel === 0;
}

function splitTopLevelMultiplicacion(expr) {
  const partes = [];
  let actual = '';
  let nivel = 0;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') nivel++;
    else if (ch === ')') nivel = Math.max(0, nivel - 1);

    if (ch === '*' && nivel === 0 && expr[i + 1] !== '*' && expr[i - 1] !== '*') {
      partes.push(actual.trim());
      actual = '';
      continue;
    }
    actual += ch;
  }

  if (actual.trim()) partes.push(actual.trim());
  return partes;
}

function splitTopLevelSumaResta(expr) {
  const terminos = [];
  let actual = '';
  let nivel = 0;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') nivel++;
    else if (ch === ')') nivel = Math.max(0, nivel - 1);

    if ((ch === '+' || ch === '-') && nivel === 0) {
      const prev = actual.trim().slice(-1);
      const esUnario = !prev || '+-*/('.includes(prev);
      if (!esUnario) {
        terminos.push({ texto: actual.trim(), opSiguiente: ch });
        actual = '';
        continue;
      }
    }
    actual += ch;
  }

  if (actual.trim()) {
    terminos.push({ texto: actual.trim(), opSiguiente: '' });
  }
  return terminos;
}

function envolverSubir10(factor) {
  const s = factor.trim();
  return /^(?:subir10|c10)\s*\(/.test(s) ? s : `subir10(${s})`;
}

function redondearFactoresCm2(expr, cod) {
  const factores = splitTopLevelMultiplicacion(expr);
  const indicesOtros = [];

  for (let i = 0; i < factores.length; i++) {
    if (factores[i] !== cod) indicesOtros.push(i);
  }

  if (indicesOtros.length === 1) {
    const idx = indicesOtros[0];
    const f = factores[idx];
    if (tieneParentesisExternos(f)) {
      const inner = f.slice(1, -1).trim();
      const innerTrans = redondearFactoresCm2(inner, cod);
      if (innerTrans !== inner) {
        factores[idx] = `(${innerTrans})`;
      }
    }
    return factores.join(' * ');
  }

  if (indicesOtros.length === 2) {
    const [i1, i2] = indicesOtros;
    const f1 = factores[i1];
    const f2 = factores[i2];
    const esNum = s => /^\d+(?:\.\d+)?$/.test(s.trim());

    if (tieneParentesisExternos(f1) && esNum(f2)) {
      const inner = f1.slice(1, -1).trim();
      if (splitTopLevelMultiplicacion(inner).length >= 2) {
        factores[i1] = `(${redondearFactoresCm2(inner, cod)})`;
        return factores.join(' * ');
      }
    }
    if (tieneParentesisExternos(f2) && esNum(f1)) {
      const inner = f2.slice(1, -1).trim();
      if (splitTopLevelMultiplicacion(inner).length >= 2) {
        factores[i2] = `(${redondearFactoresCm2(inner, cod)})`;
        return factores.join(' * ');
      }
    }

    factores[i1] = envolverSubir10(f1);
    factores[i2] = envolverSubir10(f2);
    return factores.join(' * ');
  }

  if (indicesOtros.length >= 3) {
    const conMedida = indicesOtros.filter(i => /\b(ancho|alto|a|h|w|b)\b/.test(factores[i]));
    if (conMedida.length === 2) {
      conMedida.forEach(i => {
        factores[i] = envolverSubir10(factores[i]);
      });
      return factores.join(' * ');
    }
    if (conMedida.length === 1 && tieneParentesisExternos(factores[conMedida[0]])) {
      const idx = conMedida[0];
      const inner = factores[idx].slice(1, -1).trim();
      factores[idx] = `(${redondearFactoresCm2(inner, cod)})`;
      return factores.join(' * ');
    }
    factores[indicesOtros[0]] = envolverSubir10(factores[indicesOtros[0]]);
    factores[indicesOtros[1]] = envolverSubir10(factores[indicesOtros[1]]);
    return factores.join(' * ');
  }

  return factores.join(' * ');
}

function aplicarRedondeoCm2(expr, cod) {
  const terminos = splitTopLevelSumaResta(expr);
  return terminos
    .map(t => redondearFactoresCm2(t.texto, cod) + (t.opSiguiente ? ` ${t.opSiguiente} ` : ''))
    .join('');
}

// Evalúa multiplicador colocado justo después de "}" (ej: } 3, } cp, } (cp - 1))
function evaluarMultiplicadorBloque(rawMult, numLinea, ctx) {
  const limpio = String(rawMult || '').replace(/^[*×·]\s*/, '').trim();
  if (!limpio) return { valor: 1 };

  const expr = normalizarExpresion(limpio, ctx.tieneCodigoX);
  const palabras = expr.match(/\b[a-z_][a-z0-9_]*\b/g) || [];

  for (const p of palabras) {
    if (!ctx.reservadas.has(p)) {
      return {
        error: `Línea ${numLinea}: multiplicador inválido "${limpio}" después de "}" ("${p}" no es una variable válida; usa números o a, h, cp).`
      };
    }
  }

  const varsBase = {
    h: Number(ctx.alto),
    alto: Number(ctx.alto),
    a: Number(ctx.ancho),
    ancho: Number(ctx.ancho),
    cp: Number(ctx.cp),
    round: Math.round,
    ceil: Math.ceil,
    floor: Math.floor,
    abs: Math.abs,
    sqrt: Math.sqrt,
    min: Math.min,
    max: Math.max,
    subir10,
    c10: subir10
  };
  if (!ctx.mapaGrupos.has('w')) varsBase.w = Number(ctx.ancho);
  if (!ctx.mapaGrupos.has('b')) varsBase.b = Number(ctx.ancho);

  try {
    const fn = new Function(...Object.keys(varsBase), `return (${expr});`);
    const val = fn(...Object.values(varsBase));
    if (typeof val !== 'number' || Number.isNaN(val) || !Number.isFinite(val) || val < 0) {
      return { error: `Línea ${numLinea}: el multiplicador "${limpio}" no devolvió un número válido.` };
    }
    return { valor: val };
  } catch {
    return { error: `Línea ${numLinea}: no se pudo leer el multiplicador "${limpio}" después de "}".` };
  }
}

function resumirItems(items) {
  let total = 0;
  let totalExacto = 0;
  let totalLam = 0;
  let totalLamExacto = 0;

  for (const it of items) {
    total += it.subtotal;
    totalExacto += it.subtotalExacto;
    if (it.codigo === 'lam') {
      totalLam += it.subtotal;
      totalLamExacto += it.subtotalExacto;
    }
  }

  return { total, totalExacto, totalLam, totalLamExacto };
}

function aplicarMultiplicadorBloque(bloque, mult) {
  if (mult === 1) {
    return {
      items: bloque.items,
      ...resumirItems(bloque.items)
    };
  }

  const items = bloque.items.map(it => {
    const subtotalExacto = it.subtotalExacto * mult;

    if (it.modo === 'cm') {
      const cmExacto = it.cmExacto * mult;
      const cm = redondearCm50(cmExacto);
      const subtotal = subtotalExacto + (cm - cmExacto) * it.valorBase;
      const und = cm > 0 && it.baseCm > 0 ? Math.ceil(cm / it.baseCm) : 0;
      return { ...it, cmExacto, cm, und, subtotalExacto, subtotal };
    }
    if (it.modo === 'cm2') {
      return { ...it, cm2: it.cm2 * mult, subtotalExacto, subtotal: it.subtotal * mult };
    }
    return { ...it, und: it.und * mult, subtotalExacto, subtotal: it.subtotal * mult };
  });

  return {
    items,
    ...resumirItems(items)
  };
}

// Evalúa una sola línea de cálculo (obligatorio 1 material del catálogo o "lam")
function evaluarLinea(raw, numLinea, ctx) {
  const expr = normalizarExpresion(raw, ctx.tieneCodigoX);
  const palabras = expr.match(/\b[a-z_][a-z0-9_]*\b/g) || [];
  const materialesEnLinea = new Set();

  for (const p of palabras) {
    if (ctx.reservadas.has(p)) continue;
    if (p === 'lam' || ctx.mapaGrupos.has(p)) {
      materialesEnLinea.add(p);
    } else {
      return { error: `Línea ${numLinea}: "${p}" no existe en tu catálogo de precios.` };
    }
  }

  if (materialesEnLinea.size === 0) {
    return { error: `Línea ${numLinea}: falta un material del catálogo (o "lam") en "${raw}".` };
  }

  if (materialesEnLinea.size > 1) {
    return {
      error: `Línea ${numLinea}: solo se permite 1 material por línea (pusiste: ${[...materialesEnLinea].join(', ')}).`
    };
  }

  const cod = [...materialesEnLinea][0];
  let el;

  if (cod === 'lam') {
    el = ctx.laminaSel || obtenerLaminas()[0] || null;
    if (!el) {
      return {
        error: `Línea ${numLinea}: para usar "lam", primero crea al menos una lámina (cm²) en Administrar → Precios.`
      };
    }
  } else {
    const resuelto = resolverElementoPorColor(cod, ctx.mapaGrupos, ctx.colorSel);
    if (!resuelto.el) {
      return { error: `Línea ${numLinea}: ${resuelto.error || `"${cod}" no existe en tu catálogo.`}` };
    }
    el = resuelto.el;
  }

  const modo = cod === 'lam' ? 'cm2' : modoElemento(el);
  const baseCm = Number(el.longitud_total_cm) || (modo === 'cm2' ? 10000 : 0);

  let valorBase;
  if (modo === 'cm' || modo === 'cm2') {
    valorBase = Number(el.precio) / baseCm;
  } else {
    valorBase = Number(el.precio);
  }

  const exprFinal = modo === 'cm2' ? aplicarRedondeoCm2(expr, cod) : expr;

  const varsBase = {
    h: Number(ctx.alto),
    alto: Number(ctx.alto),
    a: Number(ctx.ancho),
    ancho: Number(ctx.ancho),
    cp: Number(ctx.cp),
    round: Math.round,
    ceil: Math.ceil,
    floor: Math.floor,
    abs: Math.abs,
    sqrt: Math.sqrt,
    min: Math.min,
    max: Math.max
  };
  if (!ctx.mapaGrupos.has('w')) varsBase.w = Number(ctx.ancho);
  if (!ctx.mapaGrupos.has('b')) varsBase.b = Number(ctx.ancho);

  const paramNames = [...Object.keys(varsBase), 'subir10', 'c10', cod];
  const baseValues = Object.values(varsBase);

  let fn;
  try {
    fn = new Function(...paramNames, `return (${exprFinal});`);
  } catch {
    return { error: `Línea ${numLinea}: no se pudo leer la operación "${raw}".` };
  }

  let rastrearLados = false;
  const ladosRedondeados = [];
  const fnSubir10 = val => {
    const r = subir10(val);
    if (rastrearLados) ladosRedondeados.push(r);
    return r;
  };

  const evaluar = (valMat, rastrear = false) => {
    rastrearLados = rastrear;
    return fn(...baseValues, fnSubir10, fnSubir10, valMat);
  };

  let subtotalExacto, cantidad;
  try {
    subtotalExacto = evaluar(valorBase, true);
    const cantCalc = evaluar(1, false) - evaluar(0, false);
    cantidad = Number.isFinite(cantCalc) ? cantCalc : (valorBase ? subtotalExacto / valorBase : 0);
  } catch {
    return { error: `Línea ${numLinea}: error al calcular "${raw}".` };
  }

  if (typeof subtotalExacto !== 'number' || Number.isNaN(subtotalExacto) || !Number.isFinite(subtotalExacto)) {
    return { error: `Línea ${numLinea}: "${raw}" no devolvió un número válido.` };
  }

  const cmExacto = modo === 'cm' ? cantidad : 0;
  const cm = modo === 'cm' ? redondearCm50(cmExacto) : 0;
  const cm2 = modo === 'cm2' ? cantidad : 0;
  const subtotal = modo === 'cm'
    ? subtotalExacto + (cm - cmExacto) * valorBase
    : subtotalExacto;

  const und = modo === 'cm'
    ? (cm > 0 ? Math.ceil(cm / baseCm) : 0)
    : (modo === 'cm2' ? null : cantidad);

  return {
    item: {
      codigo: cod,
      nombre: el.nombre,
      color: colorDe(el),
      modo,
      baseCm,
      esPorCm: modo === 'cm',
      cmExacto,
      cm,
      cm2,
      lados: modo === 'cm2' ? ladosRedondeados : [],
      und,
      valorBase,
      subtotalExacto,
      subtotal
    }
  };
}

// Evalúa un bloque de texto (varias líneas o separadas por ";") y devuelve sus items y totales
function evaluarBloque(textoBloque, lineaInicial, ctx) {
  const lineas = String(textoBloque || '').split('\n');
  const items = [];

  for (let i = 0; i < lineas.length; i++) {
    const numLinea = lineaInicial + i;
    const partes = lineas[i].split(';');

    for (const parte of partes) {
      const raw = parte.trim();
      if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;

      const res = evaluarLinea(raw, numLinea, ctx);
      if (res.error) return { error: res.error };

      items.push(res.item);
    }
  }

  return {
    items,
    ...resumirItems(items)
  };
}

// --- MOTOR CON SECCIONES DINÁMICAS: Nombre { calculos } multiplicador ---
function calcularDesdeTexto(formulaTexto, ancho, alto, opciones = {}) {
  const texto = String(formulaTexto || '');
  const mapaGrupos = agruparElementosPorCodigo();
  const tieneCodigoX = mapaGrupos.has('x');
  const reservadas = new Set(['h', 'a', 'cp', 'alto', 'ancho', ...FUNCIONES_MATH]);
  if (!mapaGrupos.has('w')) reservadas.add('w');
  if (!mapaGrupos.has('b')) reservadas.add('b');

  const ctx = {
    mapaGrupos,
    tieneCodigoX,
    reservadas,
    ancho: Number(ancho || 0),
    alto: Number(alto || 0),
    cp: Math.max(1, parseInt(opciones.cp ?? 1, 10) || 1),
    colorSel: opciones.colorSel === 'negro' ? 'negro' : 'blanco',
    laminaSel: opciones.laminaSel || null
  };

  // Compatibilidad con fórmulas antiguas sin llaves { }
  if (!texto.includes('{') && !texto.includes('}')) {
    const bloque = evaluarBloque(texto, 1, ctx);
    if (bloque.error) return { error: bloque.error };
    if (!bloque.items.length) return { error: 'Escribe al menos una línea con un material.' };
    return {
      secciones: [{
        nombre: null,
        multiplicador: 1,
        items: bloque.items,
        total: bloque.total,
        totalExacto: bloque.totalExacto
      }],
      total: bloque.total,
      totalExacto: bloque.totalExacto,
      totalLam: bloque.totalLam,
      totalSinLam: bloque.total - bloque.totalLam,
      totalSinLamExacto: bloque.totalExacto - bloque.totalLamExacto
    };
  }

  const secciones = [];
  let totalGeneral = 0;
  let totalGeneralExacto = 0;
  let totalGeneralLam = 0;
  let totalGeneralLamExacto = 0;

  const agregarSeccion = (nombre, multiplicador, items, resumen) => {
    secciones.push({
      nombre,
      multiplicador,
      items,
      total: resumen.total,
      totalExacto: resumen.totalExacto
    });
    totalGeneral += resumen.total;
    totalGeneralExacto += resumen.totalExacto;
    totalGeneralLam += resumen.totalLam;
    totalGeneralLamExacto += resumen.totalLamExacto;
  };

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
        for (const s of sueltas) {
          const res = evaluarLinea(s.texto, s.numLinea, ctx);
          if (res.error) return { error: res.error };
          itemsSueltos.push(res.item);
        }
        agregarSeccion('General', 1, itemsSueltos, resumirItems(itemsSueltos));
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

      const bloque = evaluarBloque(buffer, lineaInicioBuffer, ctx);
      if (bloque.error) return { error: bloque.error };
      if (!bloque.items.length) {
        return { error: `La sección "${nombreSeccion}" está vacía.` };
      }

      // Leer multiplicador opcional en la misma línea justo después de "}" (ej: } 3 o } cp)
      let finLinea = i + 1;
      while (
        finLinea < texto.length &&
        texto[finLinea] !== '\n' &&
        texto[finLinea] !== '{' &&
        texto[finLinea] !== '}'
      ) {
        finLinea++;
      }
      const rawMult = texto
        .slice(i + 1, finLinea)
        .replace(/(\/\/|#).*$/, '')
        .trim();
      i = finLinea - 1;

      const resMult = evaluarMultiplicadorBloque(rawMult, lineaActual, ctx);
      if (resMult.error) return { error: resMult.error };

      const bloqueFinal = aplicarMultiplicadorBloque(bloque, resMult.valor);
      agregarSeccion(nombreSeccion, resMult.valor, bloqueFinal.items, bloqueFinal);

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

  const resto = evaluarBloque(buffer, lineaInicioBuffer, ctx);
  if (resto.error) return { error: resto.error };
  if (resto.items.length) {
    agregarSeccion('General', 1, resto.items, resto);
  }

  if (!secciones.length) {
    return { error: 'Escribe al menos una sección o línea con un material.' };
  }

  return {
    secciones,
    total: totalGeneral,
    totalExacto: totalGeneralExacto,
    totalLam: totalGeneralLam,
    totalSinLam: totalGeneral - totalGeneralLam,
    totalSinLamExacto: totalGeneralExacto - totalGeneralLamExacto
  };
}

// --- Navegación principal ---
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

// --- Cambio de categoría en COTIZAR (mantiene estado independiente por categoría) ---
function guardarInputsEnEstado(catId) {
  const est = estadoPorCategoria[catId];
  est.ancho = document.getElementById('in-ancho').value;
  est.alto = document.getElementById('in-alto').value;
  est.cp = document.getElementById('in-puertas').value;
  est.color = document.getElementById('in-color').value || 'blanco';
  est.laminaId = document.getElementById('in-lamina').value || '';
  est.manoObra = document.getElementById('in-mano-obra').value;
}

function restaurarInputsDesdeEstado(catId) {
  const est = estadoPorCategoria[catId];
  const cfg = configCat(catId);

  document.getElementById('titulo-paso-1').textContent = cfg.tituloPaso1;
  document.getElementById('label-in-puertas').textContent = cfg.labelCp;

  document.getElementById('in-ancho').value = est.ancho;
  document.getElementById('in-alto').value = est.alto;
  document.getElementById('in-puertas').value = est.cp || cfg.defaultCp;
  document.getElementById('in-color').value = est.color || 'blanco';
  setManoObraValor(est.manoObra || '');

  const selLam = document.getElementById('in-lamina');
  const laminas = obtenerLaminas();
  if (laminas.length) {
    if (est.laminaId && laminas.some(l => String(l.id) === String(est.laminaId))) {
      selLam.value = String(est.laminaId);
    } else {
      selLam.value = String(laminas[0].id);
      est.laminaId = selLam.value;
    }
  }
}

function cambiarCategoriaCotizar(nuevaCat) {
  if (!CATEGORIAS[nuevaCat]) return;
  guardarInputsEnEstado(categoriaCotizar);
  categoriaCotizar = nuevaCat;

  document.querySelectorAll('#cotizar-cat-tabs .cat-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.cat === categoriaCotizar);
  });

  restaurarInputsDesdeEstado(categoriaCotizar);
  renderGridPlantillas();

  const est = estadoActual();
  if (est.plantilla) {
    document.getElementById('panel-medidas').classList.remove('hidden');
  } else {
    document.getElementById('panel-medidas').classList.add('hidden');
  }

  recalcularCotizacion();
}

document.querySelectorAll('#cotizar-cat-tabs .cat-tab').forEach(btn => {
  btn.addEventListener('click', () => cambiarCategoriaCotizar(btn.dataset.cat));
});

// --- Cambio de categoría en ADMINISTRAR → FÓRMULAS ---
function actualizarTextosAdminCategoria() {
  const cfg = configCat(categoriaAdmin);
  const editando = Boolean(document.getElementById('formula-id').value);

  document.getElementById('titulo-lista-formulas').textContent = `${cfg.tituloGuardadas}`;
  document.getElementById('formula-nombre').placeholder = cfg.placeholderNombre;
  document.getElementById('btn-guardar-formula').textContent = cfg.botonGuardar;

  if (!editando) {
    document.getElementById('titulo-form-formula').textContent = cfg.tituloCrear;
    document.getElementById('formula-categoria').value = categoriaAdmin;
  }
}

function cambiarCategoriaAdmin(nuevaCat) {
  if (!CATEGORIAS[nuevaCat]) return;
  categoriaAdmin = nuevaCat;

  document.querySelectorAll('#admin-cat-tabs .cat-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.adminCat === categoriaAdmin);
  });

  actualizarTextosAdminCategoria();
  renderListaVentanasAdmin();
}

document.querySelectorAll('#admin-cat-tabs .cat-tab').forEach(btn => {
  btn.addEventListener('click', () => cambiarCategoriaAdmin(btn.dataset.adminCat));
});

document.getElementById('formula-categoria').addEventListener('change', e => {
  const cat = e.target.value;
  if (CATEGORIAS[cat] && !document.getElementById('formula-id').value) {
    cambiarCategoriaAdmin(cat);
  }
});

// --- Carga desde Supabase ---
async function cargarTodo() {
  const [resEl, resPl] = await Promise.all([
    db.from('elementos').select('*').order('id'),
    db.from('plantillas_calculo').select('*').order('id')
  ]);

  if (resEl.error) toast('Error cargando precios: ' + resEl.error.message);
  if (resPl.error) toast('Error cargando fórmulas: ' + resPl.error.message);

  elementosCache = ordenarElementos(resEl.data || []);
  plantillasCache = resPl.data || [];

  Object.keys(estadoPorCategoria).forEach(catId => {
    const est = estadoPorCategoria[catId];
    if (est.plantilla) {
      const actualizada = plantillasCache.find(
        p => p.id === est.plantilla.id && categoriaDe(p) === catId
      );
      est.plantilla = actualizada || null;
      if (!est.plantilla) est.ultimaCotizacion = null;
    }
  });

  renderSelectoresLamina();
  restaurarInputsDesdeEstado(categoriaCotizar);
  renderGridPlantillas();
  renderTablaElementos();
  renderTablaPreciosRapidos();
  renderChipsCodigos();
  actualizarTextosAdminCategoria();
  renderListaVentanasAdmin();
  actualizarPreviewFormula();
  recalcularCotizacion();
  renderListaFactura();
}

function renderSelectoresLamina() {
  const laminas = obtenerLaminas();
  const selects = [
    document.getElementById('in-lamina'),
    document.getElementById('test-lamina')
  ].filter(Boolean);

  selects.forEach(sel => {
    const valorPrevio = sel.value;
    if (!laminas.length) {
      sel.innerHTML = '<option value="">Sin láminas creadas (cm²)</option>';
      sel.disabled = true;
      return;
    }

    sel.disabled = false;
    sel.innerHTML = laminas
      .map(l => `<option value="${l.id}">${escapeHtml(l.nombre)} (${money(l.precio)})</option>`)
      .join('');

    if (valorPrevio && laminas.some(l => String(l.id) === String(valorPrevio))) {
      sel.value = valorPrevio;
    } else {
      sel.value = String(laminas[0].id);
    }
  });
}

// ==========================================
// VISTA 1: COTIZAR (VENTANAS / PUERTAS / DIVISIONES)
// ==========================================
function actualizarTituloVentanaActiva() {
  const est = estadoActual();
  if (!est.plantilla) return;
  const cfg = configCat(categoriaCotizar);
  const cp = leerEnteroPuertas('in-puertas');
  const colorSel = document.getElementById('in-color').value || 'blanco';
  const nombreDinamico = cfg.formatearNombre(est.plantilla.nombre, colorSel, cp);
  document.getElementById('titulo-ventana-activa').textContent =
    `2. Medidas para ${nombreDinamico} (en cm)`;
}

function renderGridPlantillas() {
  const grid = document.getElementById('grid-ventanas');
  const cfg = configCat(categoriaCotizar);
  const est = estadoActual();
  const listaCat = plantillasDeCategoria(categoriaCotizar);

  document.getElementById('titulo-paso-1').textContent = cfg.tituloPaso1;

  if (!listaCat.length) {
    grid.innerHTML = `<p class="hint">Aún no hay ${cfg.plural.toLowerCase()} creadas. Ve a <strong>Administrar → Fórmulas</strong> para crear la primera.</p>`;
    document.getElementById('panel-medidas').classList.add('hidden');
    document.getElementById('panel-resultado').classList.add('hidden');
    return;
  }

  grid.innerHTML = listaCat
    .map(p => {
      const active = est.plantilla && est.plantilla.id === p.id ? 'selected' : '';
      return `<button type="button" class="ventana-btn ${active}" data-ventana-id="${p.id}">${escapeHtml(p.nombre)}</button>`;
    })
    .join('');

  grid.querySelectorAll('[data-ventana-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.ventanaId);
      const cambio = !est.plantilla || est.plantilla.id !== id;
      est.plantilla = listaCat.find(p => p.id === id) || null;
      if (cambio) {
        est.manoObra = '';
        setManoObraValor('');
      }
      renderGridPlantillas();
      actualizarTituloVentanaActiva();
      document.getElementById('panel-medidas').classList.remove('hidden');
      document.getElementById('in-ancho').focus();
      recalcularCotizacion();
    });
  });
}

function textoMedidaItem(it) {
  if (it.modo === 'cm') {
    if (it.cmExacto <= 0) return '0 cm';
    return `<strong>${Number(it.cm.toFixed(2))} cm</strong><div class="medida-sub">Exacto: ${Number(it.cmExacto.toFixed(2))} cm</div>`;
  }
  if (it.modo === 'cm2') {
    const dim = formatearDimensionesCm2(it.lados, it.cm2);
    const areaTxt = `${Number(it.cm2.toFixed(2)).toLocaleString('es-CO')} cm²`;
    return dim === `${Number(it.cm2.toFixed(2))} cm²` || dim === '0 cm²'
      ? areaTxt
      : `<strong>${dim}</strong><div class="medida-sub">${areaTxt}</div>`;
  }
  return '—';
}

function textoValorItem(it) {
  if (it.modo === 'cm' && it.cmExacto > 0) {
    return `<strong>${money(it.subtotal)}</strong><div class="medida-sub">Exacto: ${money(it.subtotalExacto)}</div>`;
  }
  return `<strong>${money(it.subtotal)}</strong>`;
}

function textoUnidadItem(it) {
  if (it.modo === 'cm2') return '—';
  return `${Number(it.und.toFixed(2))} und`;
}

function tituloSeccionTexto(sec, prefijo = 'Desglose ') {
  if (!sec.nombre) return '';
  const sufMult = sec.multiplicador && sec.multiplicador !== 1
    ? ` (×${Number(sec.multiplicador.toFixed(2))})`
    : '';
  return `${prefijo}${sec.nombre}${sufMult}`;
}

function recalcularCotizacion() {
  const est = estadoActual();
  const cfg = configCat(categoriaCotizar);
  const panelRes = document.getElementById('panel-resultado');
  const contSecciones = document.getElementById('resultado-secciones');
  const boxManoObraTop = document.getElementById('box-mano-obra-top');
  const boxManoObra = document.getElementById('box-mano-obra');
  const btnsExcel = document.querySelectorAll('.btn-accion-excel');
  const btnsAgregar = document.querySelectorAll('.btn-accion-agregar');

  guardarInputsEnEstado(categoriaCotizar);

  if (!est.plantilla) {
    est.ultimaCotizacion = null;
    panelRes.classList.add('hidden');
    return;
  }

  actualizarTituloVentanaActiva();

  const ancho = Number(document.getElementById('in-ancho').value);
  const alto = Number(document.getElementById('in-alto').value);

  if (!ancho && !alto) {
    est.ultimaCotizacion = null;
    panelRes.classList.add('hidden');
    return;
  }

  const cp = leerEnteroPuertas('in-puertas');
  const colorSel = document.getElementById('in-color').value || 'blanco';
  const laminaSel = obtenerLaminaPorId(document.getElementById('in-lamina')?.value);
  const usaLam = formulaUsaLam(est.plantilla.formula_texto);
  const nombreDinamico = cfg.formatearNombre(est.plantilla.nombre, colorSel, cp);

  const res = cfg.calcular(est.plantilla.formula_texto, ancho, alto, {
    cp,
    colorSel,
    laminaSel
  });

  if (res.error) {
    est.ultimaCotizacion = null;
    document.getElementById('resultado-total').textContent = 'Error';
    document.getElementById('resultado-total-exacto').textContent = '';
    document.getElementById('resultado-total-sin-lam').textContent = '';
    document.getElementById('subtitulo-resultado').textContent = res.error;
    contSecciones.innerHTML = '';
    boxManoObraTop.classList.add('hidden');
    boxManoObra.classList.add('hidden');
    btnsExcel.forEach(b => b.classList.add('hidden'));
    btnsAgregar.forEach(b => b.classList.add('hidden'));
    panelRes.classList.remove('hidden');
    return;
  }

  const manoObraRaw = Number(document.getElementById('in-mano-obra').value || 0);
  const manoObra = Number.isFinite(manoObraRaw) && manoObraRaw > 0 ? manoObraRaw : 0;

  const totalMateriales = res.total;
  const totalMaterialesExacto = res.totalExacto;
  const totalMaterialesSinLam = res.totalSinLam;
  const totalMaterialesSinLamExacto = res.totalSinLamExacto;

  const totalVenta = totalMateriales + manoObra;
  const totalVentaExacto = totalMaterialesExacto + manoObra;
  const totalVentaSinLam = totalMaterialesSinLam + manoObra;
  const totalVentaSinLamExacto = totalMaterialesSinLamExacto + manoObra;

  const laminaNombre = usaLam && laminaSel ? laminaSel.nombre : '';

  document.getElementById('subtitulo-resultado').textContent =
    `${nombreDinamico}${laminaNombre ? ` · ${laminaNombre}` : ''} · ${ancho || 0} cm × ${alto || 0} cm`;

  document.getElementById('resultado-total').textContent = money(totalVenta);
  document.getElementById('resultado-total-exacto').textContent = `Exacto: ${money(totalVentaExacto)}`;
  document.getElementById('resultado-total-sin-lam').textContent =
    `Sin lam: ${money(totalVentaSinLam)} (Exacto: ${money(totalVentaSinLamExacto)})`;

  document.getElementById('resultado-total-venta').textContent = money(totalVenta);
  document.getElementById('resultado-total-venta-exacto').textContent = `Exacto: ${money(totalVentaExacto)}`;
  document.getElementById('resultado-total-venta-sin-lam').textContent = money(totalVentaSinLam);
  document.getElementById('resultado-total-venta-sin-lam-exacto').textContent = `Exacto: ${money(totalVentaSinLamExacto)}`;

  const htmlSecciones = res.secciones
    .map(sec => {
      const titulo = sec.nombre
        ? `<h3 class="seccion-titulo">${escapeHtml(tituloSeccionTexto(sec, 'Desglose '))}</h3>`
        : '';
      const etiquetaTotal = sec.nombre
        ? tituloSeccionTexto(sec, 'Total ')
        : 'TOTAL MATERIALES';

      const filas = sec.items
        .map(
          it => `
          <tr>
            <td><strong>${escapeHtml(it.nombre)}</strong></td>
            <td>${textoMedidaItem(it)}</td>
            <td>${textoUnidadItem(it)}</td>
            <td>${textoValorItem(it)}</td>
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
                  <td colspan="3"><strong>${escapeHtml(etiquetaTotal)}</strong></td>
                  <td>
                    <strong>${money(sec.total)}</strong>
                    <div class="medida-sub">Exacto: ${money(sec.totalExacto)}</div>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>`;
    })
    .join('');

  const htmlTotalMateriales = `
    <div class="resumen-totales-grid">
      <div class="total-materiales-card">
        <span class="resumen-card-label">TOTAL MATERIALES (CON LAM)</span>
        <strong class="resumen-card-valor">${money(totalMateriales)}</strong>
        <span class="resumen-card-exacto">Exacto: ${money(totalMaterialesExacto)}</span>
      </div>
      <div class="total-materiales-card">
        <span class="resumen-card-label">TOTAL MATERIALES (SIN LAM)</span>
        <strong class="resumen-card-valor">${money(totalMaterialesSinLam)}</strong>
        <span class="resumen-card-exacto">Exacto: ${money(totalMaterialesSinLamExacto)}</span>
      </div>
    </div>`;

  contSecciones.innerHTML = htmlSecciones + htmlTotalMateriales;

  est.ultimaCotizacion = {
    categoria: categoriaCotizar,
    ventanaBase: est.plantilla.nombre,
    ventana: nombreDinamico,
    colorSel,
    cp,
    laminaNombre,
    ancho: ancho || 0,
    alto: alto || 0,
    secciones: res.secciones,
    totalMateriales,
    totalMaterialesExacto,
    totalMaterialesSinLam,
    totalMaterialesSinLamExacto,
    manoObra,
    total: totalVenta,
    totalExacto: totalVentaExacto,
    totalSinLam: totalVentaSinLam,
    totalSinLamExacto: totalVentaSinLamExacto
  };

  boxManoObraTop.classList.remove('hidden');
  boxManoObra.classList.remove('hidden');
  btnsExcel.forEach(b => b.classList.remove('hidden'));
  btnsAgregar.forEach(b => b.classList.remove('hidden'));
  panelRes.classList.remove('hidden');
}

document.getElementById('in-ancho').addEventListener('input', recalcularCotizacion);
document.getElementById('in-alto').addEventListener('input', recalcularCotizacion);
document.getElementById('in-color').addEventListener('change', recalcularCotizacion);
document.getElementById('in-lamina').addEventListener('change', recalcularCotizacion);
configurarInputEntero(document.getElementById('in-puertas'), recalcularCotizacion);

getInputsManoObra().forEach(inp => {
  inp.addEventListener('input', e => {
    setManoObraValor(e.target.value);
    recalcularCotizacion();
  });
});

// Exportar costos internos (para ustedes) de una cotización a Excel
function exportarCotizacionExcel() {
  const ultima = estadoActual().ultimaCotizacion;
  if (!ultima) return toast('Primero calcula una cotización');
  if (typeof XLSX === 'undefined') return toast('No se cargó la librería de Excel');

  const {
    categoria, ventana, colorSel, cp, laminaNombre, ancho, alto, secciones,
    totalMateriales, totalMaterialesExacto, totalMaterialesSinLam, totalMaterialesSinLamExacto,
    manoObra, total, totalExacto, totalSinLam, totalSinLamExacto
  } = ultima;
  const fecha = hoyISO();

  const filas = [
    ['Control interno de costos', ventana],
    ['Categoría', configCat(categoria).plural],
    ['Color', colorSel],
    ['Puertas', cp],
    ...(laminaNombre ? [['Lámina', laminaNombre]] : []),
    ['Medidas (cm)', `${ancho} × ${alto}`],
    ['Fecha', fecha],
    []
  ];

  for (const sec of secciones) {
    if (sec.nombre) filas.push([tituloSeccionTexto(sec, 'Desglose ')]);
    filas.push(['Material', 'Medida exacta', 'Medida cobrada', 'Unidades', 'Valor exacto', 'Valor cobrado']);

    for (const it of sec.items) {
      let colExacta = '';
      let colCobrada = '';

      if (it.modo === 'cm') {
        colExacta = Number(it.cmExacto.toFixed(2));
        colCobrada = Number(it.cm.toFixed(2));
      } else if (it.modo === 'cm2') {
        colExacta = formatearDimensionesCm2(it.lados, it.cm2);
        colCobrada = colExacta;
      }

      const colUnd = it.modo === 'cm2' ? '—' : Number(it.und.toFixed(2));

      filas.push([
        it.nombre,
        colExacta,
        colCobrada,
        colUnd,
        Math.round(it.subtotalExacto),
        Math.round(it.subtotal)
      ]);
    }

    filas.push([
      sec.nombre ? tituloSeccionTexto(sec, 'Total ') : 'Subtotal',
      '',
      '',
      '',
      Math.round(sec.totalExacto),
      Math.round(sec.total)
    ]);
    filas.push([]);
  }

  filas.push(['TOTAL MATERIALES (con lam)', '', '', '', Math.round(totalMaterialesExacto), Math.round(totalMateriales)]);
  filas.push(['TOTAL MATERIALES (sin lam)', '', '', '', Math.round(totalMaterialesSinLamExacto), Math.round(totalMaterialesSinLam)]);
  filas.push(['Mano de obra', '', '', '', Math.round(manoObra), Math.round(manoObra)]);
  filas.push(['TOTAL VENTA (con lam)', '', '', '', Math.round(totalExacto), Math.round(total)]);
  filas.push(['TOTAL VENTA (sin lam)', '', '', '', Math.round(totalSinLamExacto), Math.round(totalSinLam)]);

  const hoja = XLSX.utils.aoa_to_sheet(filas);
  hoja['!cols'] = [{ wch: 30 }, { wch: 18 }, { wch: 18 }, { wch: 12 }, { wch: 16 }, { wch: 16 }];

  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Costos');

  const nombreLimpio = normalizarCodigo(ventana) || categoria;
  XLSX.writeFile(libro, `costos_${nombreLimpio}_${ancho}x${alto}.xlsx`);
}

document.querySelectorAll('.btn-accion-excel').forEach(btn => {
  btn.addEventListener('click', exportarCotizacionExcel);
});

// ==========================================
// FACTURA MULTI-CÁLCULO + MODAL EMITIR
// (Al cliente solo se le muestra el precio final de venta)
// ==========================================
function descripcionItemFactura(item) {
  return item.laminaNombre ? `${item.ventana} (${item.laminaNombre})` : item.ventana;
}

function clonarCotizacion(cot) {
  return {
    uid: facturaUid++,
    categoria: cot.categoria || 'ventanas',
    ventana: cot.ventana,
    colorSel: cot.colorSel,
    cp: cot.cp,
    laminaNombre: cot.laminaNombre || '',
    ancho: cot.ancho,
    alto: cot.alto,
    totalMateriales: cot.totalMateriales,
    manoObra: cot.manoObra,
    total: cot.total
  };
}

function agregarAFactura() {
  const ultima = estadoActual().ultimaCotizacion;
  if (!ultima) return toast('Primero calcula una cotización válida');
  itemsFactura.push(clonarCotizacion(ultima));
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
          <strong>#${idx + 1} · ${escapeHtml(descripcionItemFactura(item))}</strong>
          <div class="hint">${configCat(item.categoria).plural} · ${item.ancho} cm × ${item.alto} cm</div>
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
  const ultima = estadoActual().ultimaCotizacion;
  if (ultima) return [clonarCotizacion(ultima)];
  return [];
}

function abrirModalFactura() {
  const lista = obtenerItemsParaEmitir();
  if (!lista.length) {
    return toast('Calcula o agrega al menos un ítem antes de emitir la factura.');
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
    ['#', 'Descripción', 'Medidas (cm)', 'Valor']
  ];

  lista.forEach((item, idx) => {
    filas.push([idx + 1, descripcionItemFactura(item), `${item.ancho} × ${item.alto}`, Math.round(item.total)]);
  });

  filas.push([]);
  filas.push(['', '', 'TOTAL FACTURA', Math.round(granTotal)]);

  const hoja = XLSX.utils.aoa_to_sheet(filas);
  hoja['!cols'] = [{ wch: 6 }, { wch: 38 }, { wch: 18 }, { wch: 16 }];

  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Factura');

  const clienteLimpio = normalizarCodigo(datosCliente.nombre) || 'cliente';
  XLSX.writeFile(libro, `factura_${clienteLimpio}_${datosCliente.fecha}.xlsx`);
  toast('Factura descargada en Excel');
}

function imprimirFactura(datosCliente, lista) {
  const granTotal = lista.reduce((acc, item) => acc + item.total, 0);
  const cont = document.getElementById('factura-imprimible');

  const filas = lista
    .map(
      (item, idx) => `
      <tr>
        <td>#${idx + 1}</td>
        <td><strong>${escapeHtml(descripcionItemFactura(item))}</strong></td>
        <td>${item.ancho} × ${item.alto} cm</td>
        <td><strong>${money(item.total)}</strong></td>
      </tr>`
    )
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
      <h3>Detalle</h3>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Descripción</th>
            <th>Medidas</th>
            <th>Valor</th>
          </tr>
        </thead>
        <tbody>${filas}</tbody>
      </table>
    </div>

    <div class="print-total-final">
      <span>TOTAL FACTURA</span>
      <span>${money(granTotal)}</span>
    </div>
  `;

  window.print();
}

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
    lineas.push(`${idx + 1}. *${descripcionItemFactura(item)}* (${item.ancho} × ${item.alto} cm) — ${money(item.total)}`);
  });

  lineas.push('');
  lineas.push(`*TOTAL: ${money(granTotal)}*`);

  const texto = encodeURIComponent(lineas.join('\n'));
  const url = numero
    ? `https://wa.me/${numero}?text=${texto}`
    : `https://wa.me/?text=${texto}`;

  window.open(url, '_blank');
}

document.querySelectorAll('.btn-accion-agregar').forEach(btn => {
  btn.addEventListener('click', agregarAFactura);
});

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
    tbody.innerHTML = '<tr><td colspan="3" class="hint">No hay materiales todavía.</td></tr>';
    return;
  }

  tbody.innerHTML = elementosCache
    .map(
      el => `
      <tr>
        <td><strong>${escapeHtml(el.nombre)}</strong></td>
        <td>${badgeColorHtml(colorDe(el))}</td>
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
// VISTA 2A: FÓRMULAS POR CATEGORÍA (ADMIN)
// ==========================================
function renderChipsCodigos() {
  const cont = document.getElementById('chips-codigos');
  if (!elementosCache.length) {
    cont.innerHTML = '<span class="hint">Primero agrega materiales en la pestaña "Precios".</span>';
    return;
  }

  const chipLam = `<button type="button" class="chip chip-lam" data-insert="lam">lam (Lámina de la lista · cm²)</button>`;
  const grupos = agruparElementosPorCodigo();

  const chipsMateriales = [...grupos.entries()]
    .map(([cod, lista]) => {
      const primero = lista[0];
      const modo = modoElemento(primero);
      const tipo = modo === 'cm2' ? 'cm²' : modo;
      const colores = [...new Set(lista.map(e => colorDe(e)))];
      const detalleColor = colores.length === 1 && colores[0] === 'unicolor'
        ? ''
        : ` · ${colores.join('/')}`;
      return `<button type="button" class="chip" data-insert="${cod}">${cod} (${escapeHtml(primero.nombre)}${detalleColor} · ${tipo})</button>`;
    })
    .join('');

  cont.innerHTML = chipLam + chipsMateriales;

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
  const catSel = document.getElementById('formula-categoria').value || categoriaAdmin;
  const cfg = configCat(catSel);
  const ancho = Number(document.getElementById('test-ancho').value || 0);
  const alto = Number(document.getElementById('test-alto').value || 0);
  const cp = leerEnteroPuertas('test-puertas');
  const colorSel = document.getElementById('test-color')?.value || 'blanco';
  const laminaTest = obtenerLaminaPorId(document.getElementById('test-lamina')?.value);
  const salida = document.getElementById('preview-salida');

  if (!texto.trim()) {
    salida.innerHTML = '<span class="hint">Escribe tu fórmula para ver el cálculo en vivo.</span>';
    return;
  }

  const res = cfg.calcular(texto, ancho, alto, {
    cp,
    colorSel,
    laminaSel: laminaTest
  });
  if (res.error) {
    salida.innerHTML = `<div class="error-text">${escapeHtml(res.error)}</div>`;
    return;
  }

  const bloquesHtml = res.secciones
    .map(sec => {
      const filas = sec.items
        .map(it => {
          let detalleCant;
          let detallePrecio = `<strong>${money(it.subtotal)}</strong>`;

          if (it.modo === 'cm') {
            detalleCant = `${Number(it.cm.toFixed(2))} cm <span class="medida-sub">(exacto: ${Number(it.cmExacto.toFixed(2))} cm)</span> (${it.und} und)`;
            if (it.cmExacto > 0) {
              detallePrecio = `<strong>${money(it.subtotal)}</strong> <span class="medida-sub">(exacto: ${money(it.subtotalExacto)})</span>`;
            }
          } else if (it.modo === 'cm2') {
            const dim = formatearDimensionesCm2(it.lados, it.cm2);
            const areaTxt = `${Number(it.cm2.toFixed(2)).toLocaleString('es-CO')} cm²`;
            detalleCant = dim === '0 cm²' ? areaTxt : `${dim} (${areaTxt})`;
          } else {
            detalleCant = `${Number(it.und.toFixed(2))} und`;
          }
          return `<div><code>${it.codigo}</code> (${escapeHtml(it.nombre)}): <strong>${detalleCant}</strong> → ${detallePrecio}</div>`;
        })
        .join('');

      if (!sec.nombre) return `<div class="preview-seccion">${filas}</div>`;

      return `
        <div class="preview-seccion">
          <div class="preview-seccion-titulo">${escapeHtml(tituloSeccionTexto(sec, 'Desglose '))}</div>
          ${filas}
          <div class="preview-seccion-total">${escapeHtml(tituloSeccionTexto(sec, 'Total '))}: ${money(sec.total)} <span class="medida-sub">(exacto: ${money(sec.totalExacto)})</span></div>
        </div>`;
    })
    .join('');

  salida.innerHTML = `
    ${bloquesHtml}
    <div style="margin-top:0.6rem;padding-top:0.5rem;border-top:1px solid #e5e7eb;">
      <div><strong>TOTAL CON LAM: ${money(res.total)}</strong> <span class="medida-sub">(Exacto: ${money(res.totalExacto)})</span></div>
      <div><strong>TOTAL SIN LAM: ${money(res.totalSinLam)}</strong> <span class="medida-sub">(Exacto: ${money(res.totalSinLamExacto)})</span></div>
    </div>`;
}

document.getElementById('formula-texto').addEventListener('input', actualizarPreviewFormula);
document.getElementById('test-ancho').addEventListener('input', actualizarPreviewFormula);
document.getElementById('test-alto').addEventListener('input', actualizarPreviewFormula);
document.getElementById('test-color').addEventListener('change', actualizarPreviewFormula);
document.getElementById('test-lamina').addEventListener('change', actualizarPreviewFormula);
configurarInputEntero(document.getElementById('test-puertas'), actualizarPreviewFormula);

function limpiarFormFormula() {
  document.getElementById('formula-id').value = '';
  document.getElementById('form-formula').reset();
  document.getElementById('formula-categoria').value = categoriaAdmin;
  actualizarTextosAdminCategoria();
  renderSelectoresLamina();
  actualizarPreviewFormula();
}

document.getElementById('btn-limpiar-formula').addEventListener('click', limpiarFormFormula);

document.getElementById('form-formula').addEventListener('submit', async e => {
  e.preventDefault();
  const id = document.getElementById('formula-id').value;
  const categoria = document.getElementById('formula-categoria').value || 'ventanas';
  const cfg = configCat(categoria);
  const nombre = document.getElementById('formula-nombre').value.trim();
  const formula_texto = document.getElementById('formula-texto').value.trim();
  const cp = leerEnteroPuertas('test-puertas');
  const colorSel = document.getElementById('test-color')?.value || 'blanco';
  const laminaTest = obtenerLaminaPorId(document.getElementById('test-lamina')?.value);

  const prueba = cfg.calcular(formula_texto, 100, 100, {
    cp,
    colorSel,
    laminaSel: laminaTest
  });
  if (prueba.error) return toast(prueba.error);

  const payload = { nombre, formula_texto, categoria };
  const query = id
    ? db.from('plantillas_calculo').update(payload).eq('id', Number(id))
    : db.from('plantillas_calculo').insert(payload);

  const { error } = await query;
  if (error) return toast('Error guardando: ' + error.message);

  toast(id ? `${cfg.singular.charAt(0).toUpperCase() + cfg.singular.slice(1)} actualizada` : `${cfg.singular.charAt(0).toUpperCase() + cfg.singular.slice(1)} creada`);
  categoriaAdmin = categoria;
  document.querySelectorAll('#admin-cat-tabs .cat-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.adminCat === categoriaAdmin);
  });
  limpiarFormFormula();
  await cargarTodo();
});

function renderListaVentanasAdmin() {
  const ul = document.getElementById('lista-ventanas-admin');
  const cfg = configCat(categoriaAdmin);
  const listaCat = plantillasDeCategoria(categoriaAdmin);

  if (!listaCat.length) {
    ul.innerHTML = `<li class="hint">No hay ${cfg.plural.toLowerCase()} guardadas todavía.</li>`;
    return;
  }

  ul.innerHTML = listaCat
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
      document.getElementById('formula-categoria').value = categoriaDe(p);
      document.getElementById('formula-nombre').value = p.nombre;
      document.getElementById('formula-texto').value = p.formula_texto || '';
      document.getElementById('titulo-form-formula').textContent = `Editando: ${p.nombre}`;
      actualizarPreviewFormula();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  ul.querySelectorAll('[data-del-p]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idDel = Number(btn.dataset.delP);
      const { error } = await db.from('plantillas_calculo').delete().eq('id', idDel);
      if (error) return toast('Error: ' + error.message);

      Object.values(estadoPorCategoria).forEach(est => {
        if (est.plantilla?.id === idDel) {
          est.plantilla = null;
          est.ultimaCotizacion = null;
        }
      });

      toast('Eliminada');
      await cargarTodo();
    });
  });
}

// ==========================================
// VISTA 2B: PRECIOS / MATERIALES (ADMIN)
// ==========================================
function toggleCampoLongitud(ajustarDefault = true) {
  const modo = document.getElementById('el-modo').value;
  const wrap = document.getElementById('wrap-longitud');
  const label = document.getElementById('label-longitud');
  const hint = document.getElementById('hint-longitud');
  const inp = document.getElementById('el-longitud');

  if (modo === 'cm') {
    wrap.classList.remove('hidden');
    hint.classList.add('hidden');
    label.textContent = 'Longitud del tramo (en cm)';
    inp.placeholder = 'Ej: 600';
    inp.required = true;
    if (ajustarDefault && (!inp.value || inp.value === '10000')) inp.value = '600';
  } else if (modo === 'cm2') {
    wrap.classList.remove('hidden');
    hint.classList.remove('hidden');
    label.textContent = 'Área base del precio (en cm²)';
    inp.placeholder = 'Ej: 10000';
    inp.required = true;
    if (ajustarDefault && (!inp.value || inp.value === '600')) inp.value = '10000';
  } else {
    wrap.classList.add('hidden');
    hint.classList.add('hidden');
    inp.required = false;
    inp.value = '';
  }
}

document.getElementById('el-modo').addEventListener('change', () => toggleCampoLongitud(true));

function limpiarFormElemento() {
  document.getElementById('el-id').value = '';
  document.getElementById('el-color-actual').value = '';
  document.getElementById('form-elemento').reset();
  document.getElementById('el-tiene-color').value = 'no';
  document.getElementById('el-modo').value = 'cm';
  document.getElementById('el-longitud').value = '600';
  document.getElementById('titulo-form-el').textContent = 'Agregar material';
  toggleCampoLongitud(false);
}

document.getElementById('btn-limpiar-el').addEventListener('click', limpiarFormElemento);

document.getElementById('form-elemento').addEventListener('submit', async e => {
  e.preventDefault();
  const id = document.getElementById('el-id').value;
  const colorActual = document.getElementById('el-color-actual').value || 'unicolor';
  const tieneColor = document.getElementById('el-tiene-color').value === 'si';
  const modo = document.getElementById('el-modo').value;
  const codigo = normalizarCodigo(document.getElementById('el-codigo').value);
  if (!codigo) return toast('El código solo puede tener letras y números.');

  const longitudVal = Number(document.getElementById('el-longitud').value);
  let unidad = 'und';
  let longitud_total_cm = null;

  if (modo === 'cm') {
    unidad = `tramo ${longitudVal}cm`;
    longitud_total_cm = longitudVal;
  } else if (modo === 'cm2') {
    unidad = 'cm2';
    longitud_total_cm = longitudVal || 10000;
  }

  const basePayload = {
    codigo,
    nombre: document.getElementById('el-nombre').value.trim(),
    precio: Number(document.getElementById('el-precio').value),
    unidad,
    longitud_total_cm
  };

  if (!id) {
    const filas = tieneColor
      ? [
          { ...basePayload, color: 'blanco' },
          { ...basePayload, color: 'negro' }
        ]
      : [{ ...basePayload, color: 'unicolor' }];

    const { error } = await db.from('elementos').insert(filas);
    if (error) return toast('Error guardando material: ' + error.message);

    toast(tieneColor ? 'Materiales Blanco y Negro creados' : 'Material unicolor guardado');
    limpiarFormElemento();
    await cargarTodo();
    return;
  }

  if (!tieneColor) {
    const { error } = await db
      .from('elementos')
      .update({ ...basePayload, color: 'unicolor' })
      .eq('id', Number(id));
    if (error) return toast('Error actualizando material: ' + error.message);

    toast('Material actualizado a Unicolor');
    limpiarFormElemento();
    await cargarTodo();
    return;
  }

  const colorEditado = colorActual === 'negro' ? 'negro' : 'blanco';
  const colorGemelo = colorEditado === 'blanco' ? 'negro' : 'blanco';

  const { error: errUpd } = await db
    .from('elementos')
    .update({ ...basePayload, color: colorEditado })
    .eq('id', Number(id));
  if (errUpd) return toast('Error actualizando material: ' + errUpd.message);

  const yaExisteGemelo = elementosCache.some(
    el => el.id !== Number(id) && codigoDe(el) === codigo && colorDe(el) === colorGemelo
  );

  if (!yaExisteGemelo) {
    const { error: errIns } = await db
      .from('elementos')
      .insert({ ...basePayload, color: colorGemelo });
    if (errIns) return toast('Actualizado, pero falló crear el otro color: ' + errIns.message);
    toast(`Actualizado (${colorEditado}) y creado su par (${colorGemelo})`);
  } else {
    toast(`Material (${colorEditado}) actualizado`);
  }

  limpiarFormElemento();
  await cargarTodo();
});

function renderTablaElementos() {
  const tbody = document.getElementById('tabla-elementos');
  tbody.innerHTML = elementosCache
    .map(el => {
      const cod = codigoDe(el);
      const modo = modoElemento(el);
      const color = colorDe(el);
      let baseTexto;

      if (modo === 'cm') {
        baseTexto = `${moneyDec(el.precio / el.longitud_total_cm)} / cm (${el.longitud_total_cm} cm)`;
      } else if (modo === 'cm2') {
        const areaBase = Number(el.longitud_total_cm) || 10000;
        baseTexto = `${moneyDec(el.precio / areaBase, 4)} / cm² (${areaBase} cm²)`;
      } else {
        baseTexto = `${money(el.precio)} / und`;
      }

      return `
        <tr>
          <td><code>${cod}</code></td>
          <td>${escapeHtml(el.nombre)}</td>
          <td>${badgeColorHtml(color)}</td>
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
      const modo = modoElemento(el);
      const color = colorDe(el);
      document.getElementById('el-id').value = el.id;
      document.getElementById('el-color-actual').value = color;
      document.getElementById('el-codigo').value = codigoDe(el);
      document.getElementById('el-nombre').value = el.nombre;
      document.getElementById('el-tiene-color').value = color === 'unicolor' ? 'no' : 'si';
      document.getElementById('el-precio').value = el.precio;
      document.getElementById('el-modo').value = modo;
      document.getElementById('el-longitud').value =
        modo === 'und' ? '' : (el.longitud_total_cm || (modo === 'cm2' ? 10000 : 600));
      const sufColor = color === 'unicolor' ? '' : ` (${color})`;
      document.getElementById('titulo-form-el').textContent = `Editando: ${el.nombre}${sufColor}`;
      toggleCampoLongitud(false);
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
toggleCampoLongitud(false);
cargarTodo();