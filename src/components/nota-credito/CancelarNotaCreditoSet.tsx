"use client";

import { useState } from "react";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";
import { fechaPlazoNc, plazoCancelacionNc } from "@/lib/nota-credito/plazo-cancelacion-nc";

/**
 * Cancelar una nota de crédito aprobada ante la SET (evento de cancelación).
 *
 * Solo aparece con la NC aprobada. La SET permite cancelarla hasta 7 días después de aprobada:
 * dentro del plazo muestra hasta cuándo y pide motivo con confirmación en dos pasos; vencido,
 * explica que ya no se puede. Si la SET registra el evento, la NC queda cancelada y la factura
 * recupera su saldo.
 */
export default function CancelarNotaCreditoSet({
  ncId,
  estadoErp,
  estadoSifen,
  aprobadoAt,
  onCancelada,
}: {
  ncId: string;
  estadoErp: string;
  estadoSifen: string;
  aprobadoAt: string | null;
  onCancelada: () => void;
}) {
  const [motivo, setMotivo] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [aviso, setAviso] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  if (estadoErp === "cancelada" || estadoSifen === "cancelado") {
    return (
      <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
        Esta nota de crédito está <strong>cancelada en la SET</strong>.
      </section>
    );
  }
  if (estadoErp !== "aprobada" || estadoSifen !== "aprobado") return null;

  const plazo = plazoCancelacionNc(aprobadoAt);

  if (plazo.vencido) {
    return (
      <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1">
        <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600">Cancelar nota de crédito (SET)</h2>
        <p className="text-xs text-slate-600">
          Ya no se puede cancelar: la SET permite cancelar una nota de crédito hasta 7 días después de aprobada
          {plazo.hasta ? <> (vencía el {fechaPlazoNc(plazo.hasta)})</> : null}.
        </p>
      </section>
    );
  }

  const cancelar = async () => {
    setCancelando(true);
    setAviso(null);
    try {
      const res = await fetchWithSupabaseSession(`/api/notas-credito/${ncId}/sifen/cancelar`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ motivo: motivo.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.success === false) {
        setAviso({ kind: "err", text: body?.error ?? "La SET no registró la cancelación." });
      } else {
        setAviso({ kind: "ok", text: "Nota de crédito cancelada en la SET. La factura recupera su saldo." });
        setMotivo("");
        onCancelada();
      }
    } catch {
      setAviso({ kind: "err", text: "Error de red." });
    } finally {
      setCancelando(false);
      setConfirmando(false);
    }
  };

  return (
    <section className="rounded-xl border border-red-200 bg-red-50/60 p-4 space-y-2">
      <h2 className="text-xs font-bold uppercase tracking-wide text-red-800">Cancelar nota de crédito (SET)</h2>
      <p className="text-[11px] leading-relaxed text-red-700/90">
        Cancela esta nota de crédito ante la SET y devuelve el saldo a la factura. Se puede hasta 7 días después de
        aprobada{plazo.hasta ? <> (hasta el <strong>{fechaPlazoNc(plazo.hasta)}</strong>)</> : null}. Es una acción
        fiscal: no se deshace.
      </p>
      {aviso && (
        <div
          className={`rounded-md border px-3 py-2 text-xs ${
            aviso.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-white text-red-800"
          }`}
        >
          {aviso.text}
        </div>
      )}
      <textarea
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        placeholder="Motivo (obligatorio, mín. 5 caracteres)"
        rows={2}
        className="w-full rounded-md border border-red-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-red-400"
      />
      {!confirmando ? (
        <button
          type="button"
          disabled={cancelando}
          onClick={() => {
            if (motivo.trim().length < 5) {
              setAviso({ kind: "err", text: "Indicá un motivo de al menos 5 caracteres." });
              return;
            }
            setAviso(null);
            setConfirmando(true);
          }}
          className="inline-flex items-center rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
        >
          Cancelar en SET
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="basis-full rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
            <span className="font-semibold">Importante:</span> después de cancelar, la SET{" "}
            <span className="font-semibold">rechaza cualquier nota de crédito nueva sobre esta misma factura</span>{" "}
            (error 2417), porque sigue contando la cancelada. Para poder emitir la nueva hay que pedirle a{" "}
            <span className="font-semibold">soporte de la DNIT</span> que lo habilite, con los datos de la factura y de
            esta nota de crédito.
          </p>
          <span className="text-[11px] font-semibold text-red-800">¿Confirmás? Es una acción fiscal e irreversible.</span>
          <button
            type="button"
            disabled={cancelando}
            onClick={() => void cancelar()}
            className="inline-flex items-center rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {cancelando ? "Cancelando…" : "Sí, cancelar"}
          </button>
          <button
            type="button"
            disabled={cancelando}
            onClick={() => setConfirmando(false)}
            className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            No
          </button>
        </div>
      )}
    </section>
  );
}
