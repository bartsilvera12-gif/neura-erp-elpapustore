import type { AppSupabaseClient } from "@/lib/supabase/schema";
import type { AmbienteSifen } from "@/lib/sifen/types";
import { downloadSifenCertificadoObject } from "@/lib/sifen/sifen-certificados-storage";
import { decryptSecret } from "@/lib/sifen/security";
import { enviarEventoCancelacionSifen } from "@/lib/sifen/evento-cancelacion";

export type CancelacionFacturaSet =
  | {
      ok: true;
      dCodRes: string | null;
      dMsgRes: string | null;
      dFecProc: string | null;
      httpStatus: number;
      yaEstabaCancelado: boolean;
    }
  | { ok: false; mensaje: string; dCodRes?: string | null; dMsgRes?: string | null; httpStatus?: number };

/**
 * Manda a la SET el evento de cancelación (siRecepEvento) de una factura por su CDC,
 * con el certificado de la empresa. `ok` solo si la SET la registró (0600) o ya
 * estaba cancelada (4003). Sin esto la cancelación quedaba solo en el ERP y la
 * factura seguía vigente en la SET.
 */
export async function enviarCancelacionFacturaSet(
  supabase: AppSupabaseClient,
  empresaId: string,
  cdcRaw: unknown,
  motivo: string
): Promise<CancelacionFacturaSet> {
  const cdc = String(cdcRaw ?? "").trim();
  if (!/^\d{44}$/.test(cdc)) {
    return { ok: false, mensaje: "La factura no tiene CDC aprobado por la SET; no hay nada que cancelar allá." };
  }
  const { data: cfg, error } = await supabase
    .from("empresa_sifen_config")
    .select("ambiente, certificado_path, certificado_password_encrypted")
    .eq("empresa_id", empresaId)
    .maybeSingle();
  if (error) return { ok: false, mensaje: error.message };
  const row = (cfg ?? {}) as {
    ambiente?: string | null;
    certificado_path?: string | null;
    certificado_password_encrypted?: unknown;
  };
  const ambiente: AmbienteSifen =
    String(row.ambiente ?? "").trim().toLowerCase() === "produccion" ? "produccion" : "test";
  const certPath = String(row.certificado_path ?? "").trim();
  if (!certPath) return { ok: false, mensaje: "No hay certificado .p12 en la configuración SIFEN." };
  if (row.certificado_password_encrypted == null) {
    return { ok: false, mensaje: "Falta la contraseña del certificado en la configuración SIFEN." };
  }
  let password: string;
  try {
    password = decryptSecret(String(row.certificado_password_encrypted));
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : "No se pudo descifrar la contraseña del certificado." };
  }
  const p12 = await downloadSifenCertificadoObject(supabase, certPath);
  if (!p12.ok) return { ok: false, mensaje: `No se pudo descargar el certificado .p12: ${p12.message}` };

  try {
    const r = await enviarEventoCancelacionSifen({
      ambiente,
      cdc,
      motivo,
      certificadoP12: p12.data,
      certificadoPassword: password,
    });
    if (r.cancelado) {
      return {
        ok: true,
        dCodRes: r.dCodRes,
        dMsgRes: r.dMsgRes,
        dFecProc: r.dFecProc,
        httpStatus: r.httpStatus,
        yaEstabaCancelado: r.yaEstabaCancelado,
      };
    }
    const msg = r.soapFault
      ? "La SET devolvió un error técnico (SOAP fault)."
      : `La SET rechazó la cancelación${r.dCodRes ? ` (${r.dCodRes})` : ""}: ${r.dMsgRes ?? "sin detalle"}`;
    return { ok: false, mensaje: msg, dCodRes: r.dCodRes, dMsgRes: r.dMsgRes, httpStatus: r.httpStatus };
  } catch (e) {
    return { ok: false, mensaje: `No se pudo comunicar con la SET: ${e instanceof Error ? e.message : String(e)}` };
  }
}
