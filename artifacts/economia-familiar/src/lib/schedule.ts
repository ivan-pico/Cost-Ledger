import type { DatosUsuario, Movimiento, Regla } from './model';

type Schedule = Pick<Regla, 'frecuencia' | 'fechaInicio' | 'fechaFin' | 'diaEjecucion'>;

const toDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function fechasProgramadas(schedule: Schedule, hasta: string, maximo = Infinity): string[] {
  const limite = schedule.fechaFin && schedule.fechaFin < hasta ? schedule.fechaFin : hasta;
  if (schedule.fechaInicio > limite) return [];

  const inicio = new Date(`${schedule.fechaInicio}T12:00:00`);
  const fin = new Date(`${limite}T12:00:00`);
  let primera = new Date(inicio);

  if (schedule.frecuencia === 'semanal' && schedule.diaEjecucion !== undefined) {
    const diaSemana = schedule.diaEjecucion % 7;
    primera.setDate(primera.getDate() + (diaSemana - primera.getDay() + 7) % 7);
  }

  const diaMes = schedule.diaEjecucion || inicio.getDate();
  const fechas: string[] = [];

  for (let indice = 0; indice < 5000 && fechas.length < maximo; indice++) {
    const fecha = new Date(primera);

    if (schedule.frecuencia === 'diaria') fecha.setDate(primera.getDate() + indice);
    if (schedule.frecuencia === 'semanal') fecha.setDate(primera.getDate() + indice * 7);
    if (schedule.frecuencia === 'mensual') {
      const mesAcumulado = inicio.getMonth() + indice;
      const anio = inicio.getFullYear() + Math.floor(mesAcumulado / 12);
      const mes = mesAcumulado % 12;
      fecha.setFullYear(anio, mes, Math.min(diaMes, new Date(anio, mes + 1, 0).getDate()));
    }
    if (schedule.frecuencia === 'anual') {
      const anio = inicio.getFullYear() + indice;
      const mes = inicio.getMonth();
      fecha.setFullYear(anio, mes, Math.min(diaMes, new Date(anio, mes + 1, 0).getDate()));
    }

    if (fecha > fin) break;
    if (fecha >= inicio) fechas.push(toDateKey(fecha));
  }

  return fechas;
}

export function redondearCentimos(cantidad: number): number {
  return Math.round((cantidad + Number.EPSILON) * 100) / 100;
}

export const LIMITE_PAGOS = 1200;

const centimos = (cantidad: number) => Math.round(cantidad * 100);

/** Fecha de la programación que originó un movimiento (el usuario puede haber cambiado `fecha`). */
export function fechaOriginal(m: Pick<Movimiento, 'id' | 'fecha' | 'reglaId'>): string {
  const sufijo = m.reglaId && m.id.startsWith(`${m.reglaId}-`) ? m.id.slice(m.reglaId.length + 1) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(sufijo) ? sufijo : m.fecha;
}

export const editadoAMano = (m: Movimiento) => m.updatedAt !== m.createdAt;

export interface PagoPrevisto { dia: string; fecha: string; importe: number; movimiento?: Movimiento }
export interface Plan {
  pagos: PagoPrevisto[];   // registrados y pendientes, por fecha
  sobran: Movimiento[];    // automáticos que ya no caben en el total
  fin?: string;            // sin definir si no se llega a cubrir el total dentro del límite
  exceso: number;          // lo pagado a mano por encima del total
}

/**
 * Reparto de una deuda con importe total y cuota fija (sin intereses).
 * Los movimientos editados a mano cuentan por su importe; los automáticos y las fechas libres reciben
 * la cuota (o el resto) hasta cubrir el total. Las fechas omitidas no se pagan ni se vuelven a usar.
 */
export function planificarPagos(regla: Regla, movimientos: Movimiento[]): Plan {
  const propios = movimientos
    .filter(m => m.reglaId === regla.id)
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id));
  const cuota = centimos(regla.importe);
  let resto = centimos(regla.importeTotal ?? 0) - centimos(regla.yaPagado ?? 0);
  const pagos: PagoPrevisto[] = [];
  const sobran: Movimiento[] = [];

  for (const m of propios.filter(editadoAMano)) {
    resto -= centimos(m.importe);
    pagos.push({ dia: fechaOriginal(m), fecha: m.fecha, importe: m.importe, movimiento: m });
  }
  const exceso = Math.max(0, -resto) / 100;

  const repartir = (dia: string, fecha: string, movimiento?: Movimiento) => {
    const importe = Math.min(cuota, resto);
    resto -= importe;
    pagos.push({ dia, fecha, importe: importe / 100, movimiento });
  };
  // Primero los ya registrados: en una deuda pausada puede haber fechas anteriores sin movimiento.
  for (const m of propios.filter(m => !editadoAMano(m))) {
    if (resto > 0) repartir(fechaOriginal(m), m.fecha, m);
    else sobran.push(m);
  }

  if (resto > 0 && cuota > 0) {
    const ocupadas = new Set([...(regla.omitidas ?? []), ...propios.flatMap(m => [m.fecha, fechaOriginal(m)])]);
    const necesarias = Math.min(5000, Math.ceil(resto / cuota) + ocupadas.size);
    for (const dia of fechasProgramadas({ ...regla, fechaFin: undefined }, '9999-12-31', necesarias)) {
      if (resto <= 0) break;
      if (!ocupadas.has(dia)) repartir(dia, dia);
    }
  }

  pagos.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const ultima = pagos.at(-1)?.fecha;
  // La fecha final nunca puede quedar antes de la inicial (validación de copias).
  const fin = resto > 0 ? undefined : ultima && ultima > regla.fechaInicio ? ultima : regla.fechaInicio;
  return { pagos, sobran, fin, exceso };
}

/**
 * Registra los movimientos vencidos hasta `hasta` y, en las deudas con cuota fija, ajusta los automáticos
 * y la fecha final. Devuelve el mismo objeto si no hay nada que cambiar.
 */
export function generarPendientes(data: DatosUsuario, hasta: string): DatosUsuario {
  let movimientos = data.movimientos;
  let reglas = data.reglas;
  const ahora = new Date().toISOString();
  const nuevo = (regla: Regla, dia: string, importe: number): Movimiento => ({
    id: `${regla.id}-${dia}`, tipo: regla.tipo, importe, fecha: dia, categoriaId: regla.categoriaId,
    nota: regla.nota || regla.descripcion, origen: 'recurrente', reglaId: regla.id, createdAt: ahora, updatedAt: ahora,
  });
  const ids = new Set(movimientos.map(m => m.id));
  const altas: Movimiento[] = [];

  for (const regla of data.reglas) {
    if (regla.cuotaFija && regla.importeTotal !== undefined) {
      const plan = planificarPagos(regla, movimientos);
      const importes = new Map(plan.pagos.flatMap(p =>
        p.movimiento && p.movimiento.importe !== p.importe ? [[p.movimiento.id, p.importe] as const] : []));
      if (importes.size || plan.sobran.length) {
        const fuera = new Set(plan.sobran.map(m => m.id));
        // No se toca `updatedAt`: siguen siendo movimientos automáticos.
        movimientos = movimientos
          .filter(m => !fuera.has(m.id))
          .map(m => importes.has(m.id) ? { ...m, importe: importes.get(m.id)! } : m);
      }
      if (regla.activa) {
        for (const p of plan.pagos) {
          if (!p.movimiento && p.dia <= hasta && !ids.has(`${regla.id}-${p.dia}`)) altas.push(nuevo(regla, p.dia, p.importe));
        }
      }
      if (plan.fin && plan.fin !== regla.fechaFin) {
        reglas = reglas.map(r => r.id === regla.id ? { ...r, fechaFin: plan.fin } : r);
      }
      continue;
    }

    if (!regla.activa) continue;
    // Deudas anteriores a la cuota fija: la última cuota del plazo absorbe la diferencia.
    const plazo = regla.fechaFin ? fechasProgramadas(regla, regla.fechaFin) : [];
    const registradas = new Set(movimientos.filter(m => m.reglaId === regla.id).map(m => m.fecha));
    for (const dia of fechasProgramadas(regla, hasta)) {
      if (registradas.has(dia) || ids.has(`${regla.id}-${dia}`) || regla.omitidas?.includes(dia)) continue;
      const ultima = Boolean(regla.importeTotal && regla.fechaFin && dia === plazo.at(-1));
      const importe = ultima ? redondearCentimos(regla.importeTotal! - regla.importe * (plazo.length - 1)) : regla.importe;
      altas.push(nuevo(regla, dia, Math.max(0.01, importe)));
    }
  }

  if (altas.length) movimientos = [...movimientos, ...altas];
  return movimientos === data.movimientos && reglas === data.reglas ? data : { ...data, movimientos, reglas };
}
