import type { Regla } from './model';

type Schedule = Pick<Regla, 'frecuencia' | 'fechaInicio' | 'fechaFin' | 'diaEjecucion'>;

const toDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function fechasProgramadas(schedule: Schedule, hasta: string): string[] {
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

  for (let indice = 0; indice < 5000; indice++) {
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

// Cuota redondeada hacia abajo a céntimos: la última cuota absorbe la diferencia y la suma es exactamente el total.
export function cuotaHaciaAbajo(total: number, cuotas: number): number {
  return Math.floor(total * 100 / cuotas + 1e-9) / 100;
}
