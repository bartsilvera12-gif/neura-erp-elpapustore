/**
 * Envío de facturas electrónicas a la SET al final del día.
 *
 * Las facturas de la caja se generan y firman al cobrar (se imprimen al toque)
 * y quedan en "firmado". Este proceso, que corre solo dentro del servidor:
 *  1. ENVÍA las "firmado" desde la hora de envío (22:00, hora de Paraguay). Las
 *     de días anteriores que hayan quedado sin mandar salen en cuanto corre.
 *     Solo las de los últimos días (la SET pide transmitir dentro de 72 h).
 *  2. CONSULTA el resultado de las "enviado" cada tanto, a cualquier hora.
 * Usa los mismos handlers que los botones de la factura.
 *
 * Variables: SIFEN_ENVIO_DIARIO_HORA (def. 22), SIFEN_ENVIO_DIARIO_DISABLED=1.
 */
import { NextRequest } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-admin";
import { getFacturasServiceClientForEmpresa } from "@/lib/facturacion/facturas-service-client";
import { handleSifenEnviarPost } from "@/lib/sifen/handle-sifen-enviar-post";
import { handleSifenConsultaLotePost } from "@/lib/sifen/handle-sifen-consulta-lote-post";
import type { UsuarioConEmpresa } from "@/lib/middleware/auth";

const LOG = "[sifen-envio-diario]";
const ZONA = "America/Asuncion";
const HORA_ENVIO = (() => {
  const n = Number(process.env.SIFEN_ENVIO_DIARIO_HORA ?? "22");
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : 22;
})();
const DIAS_ATRAS = 3;
/** Una "enviado" se consulta pasado este tiempo desde el envío / última consulta. */
const CONSULTA_MIN = 10;
const MAX_POR_CORRIDA = 300;

type Resumen = { empresas: number; enviadas: number; errores_envio: number; consultadas: number };
type ClienteFacturas = Awaited<ReturnType<typeof getFacturasServiceClientForEmpresa>>;

function req(path: string): NextRequest {
  return new NextRequest(new URL(path, "http://localhost"), { method: "POST" });
}

function authDe(empresaId: string): UsuarioConEmpresa {
  return { empresa_id: empresaId, user: { id: "sifen-envio-diario" } as unknown as User };
}

/** Fecha (YYYY-MM-DD) y hora en Asunción. */
function enAsuncion(d: Date): { fecha: string; hora: number } {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONA,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return { fecha: `${v("year")}-${v("month")}-${v("day")}`, hora: Number(v("hour")) };
}

let corriendo = false;

export async function correrEnvioDiario(): Promise<Resumen> {
  const r: Resumen = { empresas: 0, enviadas: 0, errores_envio: 0, consultadas: 0 };
  if (corriendo) return r;
  corriendo = true;
  try {
    const admin = createServiceRoleClient();
    const { data: cfgs, error } = await admin
      .from("empresa_sifen_config")
      .select("empresa_id")
      .eq("activo", true);
    if (error) {
      console.error(LOG, "config", error.message);
      return r;
    }
    for (const { empresa_id } of (cfgs ?? []) as { empresa_id: string }[]) {
      r.empresas++;
      try {
        await procesarEmpresa(empresa_id, r);
      } catch (e) {
        console.error(LOG, "empresa", empresa_id, e instanceof Error ? e.message : e);
      }
    }
    if (r.enviadas || r.consultadas || r.errores_envio) console.info(LOG, r);
    return r;
  } finally {
    corriendo = false;
  }
}

async function procesarEmpresa(empresaId: string, r: Resumen) {
  const supabase = await getFacturasServiceClientForEmpresa(empresaId);
  const auth = authDe(empresaId);
  const ahora = new Date();
  const hoy = enAsuncion(ahora);
  const desde = new Date(ahora.getTime() - DIAS_ATRAS * 86_400_000).toISOString();

  // 1) Enviar las firmadas: las de hoy desde la hora de envío; las de días
  //    anteriores a cualquier hora.
  const { data: firmadas } = await supabase
    .from("factura_electronica")
    .select("factura_id, created_at")
    .eq("empresa_id", empresaId)
    .eq("estado_sifen", "firmado")
    .not("xml_firmado_path", "is", null)
    .gte("created_at", desde)
    .order("created_at", { ascending: true })
    .limit(MAX_POR_CORRIDA);
  for (const row of (firmadas ?? []) as { factura_id: string; created_at: string }[]) {
    const esDeHoy = enAsuncion(new Date(row.created_at)).fecha === hoy.fecha;
    if (esDeHoy && hoy.hora < HORA_ENVIO) continue;
    try {
      const res = await handleSifenEnviarPost(
        req(`/api/facturas/${row.factura_id}/sifen/enviar`),
        Promise.resolve({ id: row.factura_id }),
        auth,
        supabase,
        { soloAmbienteTest: false }
      );
      if (res.ok) r.enviadas++;
      else r.errores_envio++;
    } catch (e) {
      r.errores_envio++;
      console.error(LOG, "enviar", row.factura_id, e instanceof Error ? e.message : e);
    }
    await tocar(supabase, empresaId, row.factura_id);
  }

  // 2) Consultar el resultado de las enviadas.
  const { data: enviadas } = await supabase
    .from("factura_electronica")
    .select("factura_id")
    .eq("empresa_id", empresaId)
    .eq("estado_sifen", "enviado")
    .not("sifen_d_prot_cons_lote", "is", null)
    .gte("created_at", new Date(ahora.getTime() - (DIAS_ATRAS + 4) * 86_400_000).toISOString())
    .lt("updated_at", new Date(ahora.getTime() - CONSULTA_MIN * 60_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(MAX_POR_CORRIDA);
  for (const row of (enviadas ?? []) as { factura_id: string }[]) {
    try {
      await handleSifenConsultaLotePost(
        req(`/api/facturas/${row.factura_id}/sifen/consulta-lote`),
        Promise.resolve({ id: row.factura_id }),
        auth,
        supabase,
        { soloAmbienteTest: false }
      );
      r.consultadas++;
    } catch (e) {
      console.error(LOG, "consultar", row.factura_id, e instanceof Error ? e.message : e);
    }
    await tocar(supabase, empresaId, row.factura_id);
  }
}

/** Corre el reloj de la consulta para no volver a preguntar en cada vuelta. */
async function tocar(supabase: ClienteFacturas, empresaId: string, facturaId: string) {
  try {
    await supabase
      .from("factura_electronica")
      .update({ updated_at: new Date().toISOString() })
      .eq("empresa_id", empresaId)
      .eq("factura_id", facturaId)
      .eq("estado_sifen", "enviado");
  } catch {
    /* no crítico */
  }
}

// ---------------------------------------------------------------- reloj en el proceso
const CLAVE = "__neura_SIFEN_ENVIO_DIARIO__";
const CADA_MS = 5 * 60_000;

/** Arranca el reloj (una vez por proceso). Desactivable con SIFEN_ENVIO_DIARIO_DISABLED=1. */
export function iniciarEnvioDiarioSifen() {
  const g = globalThis as unknown as Record<string, boolean | undefined>;
  if (g[CLAVE]) return;
  g[CLAVE] = true;
  if (process.env.SIFEN_ENVIO_DIARIO_DISABLED === "1") {
    console.info(LOG, "deshabilitado por SIFEN_ENVIO_DIARIO_DISABLED=1");
    return;
  }
  const vuelta = () => {
    correrEnvioDiario()
      .catch((e) => console.error(LOG, "vuelta", e instanceof Error ? e.message : e))
      .finally(() => setTimeout(vuelta, CADA_MS).unref?.());
  };
  // Primera vuelta al minuto de arrancar (deja terminar el deploy).
  setTimeout(vuelta, 60_000).unref?.();
}
