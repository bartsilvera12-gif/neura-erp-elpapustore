/**
 * Plazo para cancelar una nota de crédito ante la SET.
 *
 * La DNIT permite cancelar una NC hasta 168 horas (7 días) después de que la SET la aprobó.
 * Es distinto del de las facturas (48 h): por eso no se usa `sifen_plazo_cancelacion_horas`,
 * que es el de las facturas. Pasado el plazo la SET rechaza el evento; acá se corta antes para
 * no mandar algo que va a volver rechazado y para que la pantalla diga hasta cuándo se puede.
 */
export const PLAZO_CANCELACION_NC_HORAS = 168;

export type PlazoCancelacionNc = {
  /** true si ya pasaron los 7 días desde la aprobación. */
  vencido: boolean;
  /** Último momento en que se puede cancelar (ISO). null si no se sabe cuándo se aprobó. */
  hasta: string | null;
};

export function plazoCancelacionNc(aprobadoAt: unknown, nowMs: number = Date.now()): PlazoCancelacionNc {
  const t = typeof aprobadoAt === "string" && aprobadoAt.trim() ? Date.parse(aprobadoAt) : NaN;
  // Sin fecha de aprobación no se bloquea: decide la SET.
  if (!Number.isFinite(t)) return { vencido: false, hasta: null };
  const limite = t + PLAZO_CANCELACION_NC_HORAS * 60 * 60 * 1000;
  return { vencido: nowMs > limite, hasta: new Date(limite).toISOString() };
}

/** Fecha y hora de Paraguay, corta (ej. "24/12/26, 10:30"). */
export function fechaPlazoNc(iso: string): string {
  return new Date(iso).toLocaleString("es-PY", {
    timeZone: "America/Asuncion",
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function mensajePlazoVencidoNc(hastaIso: string): string {
  return (
    "Venció el plazo para cancelar esta nota de crédito: la SET permite cancelarla hasta 7 días " +
    `después de aprobada (vencía el ${fechaPlazoNc(hastaIso)}).`
  );
}
