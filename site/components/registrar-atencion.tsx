"use client";
import { useMemo, useState } from "react";
import QRCode from "qrcode";
import { firmarAtencion, importarPrivada, type Carnet } from "@/lib/carnet";
import { leerLlaveEquipo } from "@/lib/llave-equipo";
import { cruzarAlergias } from "@/lib/seguridad";
import { btn, campo, panel } from "@/components/ui";
import { dateOnly } from "@/components/portal/shared";

const lineas = (t: string) =>
  t
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 8);
const limpio = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/**
 * Registro de la atención en el lector, sin conexión. La receta se cruza en este equipo con las alergias del
 * carné y los exámenes indicados con los ya hechos, y la atención se firma con la llave del médico.
 */
export function RegistrarAtencion({ c }: { c: Carnet }) {
  const llave = useMemo(() => leerLlaveEquipo(), []);
  const [dx, setDx] = useState(""),
    [rx, setRx] = useState(""),
    [ex, setEx] = useState(""),
    [nt, setNt] = useState(""),
    [confirmo, setConfirmo] = useState(false),
    [error, setError] = useState(""),
    [salida, setSalida] = useState<{ codigo: string; qr: string } | null>(null),
    [copiado, setCopiado] = useState(false);

  const recetas = useMemo(() => lineas(rx), [rx]);
  const examenes = useMemo(() => lineas(ex), [ex]);
  const choques = useMemo(
    () => [
      ...new Map(
        cruzarAlergias({
          alergias: c.a.map(([sustancia, reaccion]) => ({ sustancia, reaccion, fuentes: [] })),
          medicamentos: recetas.map((nombre) => ({
            nombre,
            fuentes: [{ clave: "minsa" as const, lugar: "receta", estado: "active" }],
          })),
        }).map((x) => [`${x.alergia}|${x.medicamento}`, x]),
      ).values(),
    ],
    [c.a, recetas],
  );
  const repetidos = useMemo(
    () =>
      examenes.flatMap((e) => {
        const q = limpio(e);
        if (q.length < 4) return [];
        const previo = c.r.find(([, nombre]) => limpio(nombre).includes(q) || q.includes(limpio(nombre)));
        return previo ? [{ pedido: e, previo }] : [];
      }),
    [c.r, examenes],
  );

  const puede = dx.trim().length >= 3 && !!llave && (choques.length === 0 || confirmo);

  const firmar = async () => {
    if (!llave) return;
    setError("");
    try {
      const codigo = await firmarAtencion(
        {
          v: 1,
          i: crypto.randomUUID(),
          k: llave.id,
          m: llave.nombre,
          p: llave.cmp,
          e: llave.establecimiento,
          d: c.d,
          f: new Date().toISOString(),
          dx: dx.trim().slice(0, 300),
          rx: recetas.map((x) => x.slice(0, 120)),
          ex: examenes.map((x) => x.slice(0, 120)),
          nt: nt.trim().slice(0, 500),
        },
        await importarPrivada(llave.privada),
      );
      const qr = await QRCode.toDataURL(codigo, { errorCorrectionLevel: "L", margin: 2, width: 480 });
      setSalida({ codigo, qr });
    } catch {
      setError("No se pudo firmar la atención en este equipo.");
    }
  };
  const copiar = async () => {
    if (!salida) return;
    try {
      await navigator.clipboard.writeText(salida.codigo);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setError("No se pudo copiar el código.");
    }
  };

  return (
    <section className={panel} aria-labelledby="h-registrar">
      <h3 id="h-registrar" className="text-lg font-semibold">
        Registrar la atención de hoy
      </h3>
      <p className="mt-1 text-sm text-muted">
        Se firma en este equipo, sin internet. El paciente se lleva el código y lo importa a su historia cuando tenga conexión.
      </p>

      {!llave && (
        <p role="alert" className="mt-4 rounded-ctl border border-warn-line bg-warn-bg px-4 py-3 text-sm">
          Este equipo aún no puede firmar. Ingrese a Kipu como médico con internet y pulse «Preparar este equipo para atender
          sin internet».
        </p>
      )}

      <div className="mt-4 grid gap-4">
        <label className="grid gap-1.5 text-sm font-medium">
          Diagnóstico o motivo
          <input className={campo} value={dx} maxLength={300} onChange={(e) => setDx(e.target.value)} />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm font-medium">
            Medicamentos a indicar (uno por línea)
            <textarea className={`${campo} py-2`} rows={3} value={rx} onChange={(e) => setRx(e.target.value)} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Exámenes a indicar (uno por línea)
            <textarea className={`${campo} py-2`} rows={3} value={ex} onChange={(e) => setEx(e.target.value)} />
          </label>
        </div>
        <label className="grid gap-1.5 text-sm font-medium">
          Indicaciones
          <textarea className={`${campo} py-2`} rows={2} maxLength={500} value={nt} onChange={(e) => setNt(e.target.value)} />
        </label>
      </div>

      {choques.length > 0 && (
        <div role="alert" className="mt-4 rounded-ctl border-2 border-danger bg-danger-bg px-4 py-3 text-sm text-ink">
          <strong className="text-danger">La receta choca con una alergia del paciente.</strong>
          <ul className="mt-1 list-disc pl-5">
            {choques.map((x) => (
              <li key={`${x.alergia}-${x.medicamento}`}>
                Alergia a {x.alergia} ({x.reaccion}) y usted indica {x.medicamento} · {x.relacion}
              </li>
            ))}
          </ul>
          <label className="mt-2 flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} />
            Revisé esta alerta y decido indicarlo igual.
          </label>
        </div>
      )}
      {repetidos.length > 0 && (
        <div role="status" className="mt-4 rounded-ctl border border-warn-line bg-warn-bg px-4 py-3 text-sm">
          <strong>Examen que el paciente ya tiene en su carné.</strong>
          <ul className="mt-1 list-disc pl-5">
            {repetidos.map((x) => (
              <li key={x.pedido}>
                {x.pedido}: ya figura {x.previo[2]} del {dateOnly(x.previo[3])}. Evalúe si hace falta repetirlo.
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-ctl border border-danger-line bg-danger-bg px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-4">
        <button type="button" className={btn.primary} disabled={!puede} onClick={() => void firmar()}>
          Firmar y generar código
        </button>
      </div>

      {salida && (
        <div className="mt-5 grid items-start gap-4 border-t border-line pt-5 sm:grid-cols-[auto_minmax(0,1fr)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={salida.qr} alt="QR con la atención firmada" width={220} height={220} className="rounded-card border border-line" />
          <div className="grid gap-2 text-sm">
            <p>
              <strong>Atención firmada.</strong> Pida al paciente que escanee este QR o copie el código y lo importe en
              Kipu, en «Importar atención».
            </p>
            <textarea readOnly rows={4} value={salida.codigo} className="rounded-ctl border border-line bg-bg p-3 font-mono text-xs" />
            <div className="flex flex-wrap gap-2">
              <a className={`${btn.primary} ${btn.sm} no-underline`} href={salida.qr} download="atencion-kipu.png">
                Descargar QR
              </a>
              <a
                className={`${btn.ghost} ${btn.sm} no-underline`}
                href={`data:text/plain;charset=utf-8,${encodeURIComponent(salida.codigo)}`}
                download="atencion-kipu.txt"
              >
                Descargar código
              </a>
              <button type="button" className={`${btn.secondary} ${btn.sm}`} onClick={() => void copiar()}>
                {copiado ? "Copiado" : "Copiar código"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
