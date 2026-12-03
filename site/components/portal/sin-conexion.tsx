"use client";
import { useRef, useState, useSyncExternalStore } from "react";
import jsQR from "jsqr";
import { Camera, WifiSlash } from "@phosphor-icons/react";
import type { AtencionSinConexion } from "@/lib/tipos";
import { LLAVE_EQUIPO, type LlaveEquipo } from "@/lib/llave-equipo";
import { btn, panel } from "@/components/ui";
import { fetchPortal, ErrorBlock, dateTime } from "./shared";

// ---------- Médico: preparar el equipo para firmar sin conexión ----------

function suscribir(aviso: () => void) {
  window.addEventListener("storage", aviso);
  window.addEventListener("hcp-llave-cambio", aviso);
  return () => {
    window.removeEventListener("storage", aviso);
    window.removeEventListener("hcp-llave-cambio", aviso);
  };
}
const leerTexto = () => {
  try {
    return localStorage.getItem(LLAVE_EQUIPO);
  } catch {
    return null;
  }
};

export function PrepararEquipo({ medicoId }: { medicoId: string }) {
  const texto = useSyncExternalStore(suscribir, leerTexto, () => null);
  const [error, setError] = useState(""),
    [cargando, setCargando] = useState(false);
  let llave: LlaveEquipo | null = null;
  try {
    llave = texto ? (JSON.parse(texto) as LlaveEquipo) : null;
  } catch {
    llave = null;
  }
  const preparada = !!llave && llave.id === medicoId;
  const preparar = async () => {
    setError("");
    setCargando(true);
    try {
      const r = (await fetchPortal("llave-medico", "POST", {})) as Omit<LlaveEquipo, "guardada">;
      localStorage.setItem(LLAVE_EQUIPO, JSON.stringify({ ...r, guardada: new Date().toISOString() }));
      window.dispatchEvent(new Event("hcp-llave-cambio"));
    } catch (e) {
      setError((e as Error).message || "No se pudo preparar este equipo.");
    } finally {
      setCargando(false);
    }
  };
  return (
    <section className={panel} aria-labelledby="h-equipo">
      <h2 id="h-equipo" className="flex items-center gap-2 text-[1.05rem] font-semibold">
        <WifiSlash size={19} className="text-accent" aria-hidden /> Atender sin internet
      </h2>
      <p className="mt-1 text-[0.9rem] text-muted">
        Con conexión, prepare este equipo una vez. Después podrá registrar atenciones en el lector sin internet; el paciente
        las importa a su historia cuando tenga conexión.
      </p>
      {preparada && llave && (
        <p className="mt-3 text-[0.86rem] text-ok">Equipo preparado el {dateTime(llave.guardada)}.</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={`${preparada ? btn.ghost : btn.primary} ${btn.sm} !whitespace-normal text-center`} onClick={() => void preparar()} disabled={cargando}>
          {preparada ? "Volver a preparar" : "Preparar este equipo para atender sin internet"}
        </button>
        <a href="/leer" className={`${btn.ghost} ${btn.sm} no-underline`}>
          Abrir el lector
        </a>
      </div>
      {error && (
        <div className="mt-3">
          <ErrorBlock mensaje={error} />
        </div>
      )}
    </section>
  );
}

// ---------- Paciente: importar una atención firmada ----------

const dia = (iso: string) => dateTime(iso);

export function ImportarAtencion({
  atenciones,
  alCambiar,
}: {
  atenciones: AtencionSinConexion[];
  alCambiar: () => Promise<void>;
}) {
  const [codigo, setCodigo] = useState(""),
    [vista, setVista] = useState<Omit<AtencionSinConexion, "importada"> | null>(null),
    [error, setError] = useState(""),
    [ok, setOk] = useState(""),
    [ocupado, setOcupado] = useState(false);
  const lienzo = useRef<HTMLCanvasElement>(null);

  const revisar = async (texto: string) => {
    setError("");
    setOk("");
    setVista(null);
    setOcupado(true);
    try {
      const r = (await fetchPortal("revisar-atencion", "POST", { codigo: texto.trim() })) as {
        atencion: Omit<AtencionSinConexion, "importada">;
      };
      setCodigo(texto.trim());
      setVista(r.atencion);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  const foto = async (archivo?: File) => {
    if (!archivo || !lienzo.current) return;
    setError("");
    const bmp = await createImageBitmap(archivo);
    const escala = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    lienzo.current.width = Math.round(bmp.width * escala);
    lienzo.current.height = Math.round(bmp.height * escala);
    const ctx = lienzo.current.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(bmp, 0, 0, lienzo.current.width, lienzo.current.height);
    const img = ctx.getImageData(0, 0, lienzo.current.width, lienzo.current.height);
    const dato = jsQR(img.data, img.width, img.height)?.data;
    if (dato) await revisar(dato);
    else setError("No se encontró un QR en la foto. Acerque el código y evite reflejos.");
  };
  const confirmar = async () => {
    setOcupado(true);
    setError("");
    try {
      const r = (await fetchPortal("confirmar-atencion", "POST", { codigo })) as { mensaje: string };
      setOk(r.mensaje);
      setVista(null);
      setCodigo("");
      await alCambiar();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-2">
      <section className={panel}>
        <h2 className="text-[1.05rem] font-semibold">Importar la atención</h2>
        <p className="mt-1 text-[0.9rem] text-muted">
          Si el médico te atendió sin internet, te dio un código firmado. Pégalo o fotografía su QR. Kipu comprueba la
          firma y tú decides si se agrega.
        </p>
        <label className="mt-4 grid gap-1.5 text-sm font-medium">
          Código de la atención
          <textarea
            rows={3}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            className="rounded-ctl border border-line bg-bg p-3 font-mono text-xs"
            placeholder="ATN1…"
          />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className={btn.primary}
            disabled={ocupado || !codigo.trim()}
            onClick={() => void revisar(codigo)}
          >
            Comprobar firma
          </button>
          <label className={`${btn.ghost} cursor-pointer`}>
            <Camera size={18} aria-hidden /> Foto del QR
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => void foto(e.target.files?.[0])} />
          </label>
        </div>
        <canvas ref={lienzo} className="hidden" />
        {error && (
          <div className="mt-3">
            <ErrorBlock mensaje={error} />
          </div>
        )}
        {ok && (
          <p role="status" className="mt-3 rounded-ctl border border-ok bg-ok-bg px-4 py-3 text-sm">
            {ok}
          </p>
        )}
        {vista && (
          <div className="mt-4 rounded-card border-2 border-ok bg-ok-bg p-4 text-sm">
            <p>
              <strong>Firma válida.</strong> Esto se agregaría a tu historia:
            </p>
            <dl className="mt-2 grid gap-1">
              <div>
                <dt className="inline font-semibold">Médico: </dt>
                <dd className="inline">
                  {vista.medico} · {vista.cmp} · {vista.establecimiento}
                </dd>
              </div>
              <div>
                <dt className="inline font-semibold">Fecha: </dt>
                <dd className="inline">{dia(vista.fecha)}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Diagnóstico: </dt>
                <dd className="inline">{vista.diagnostico}</dd>
              </div>
              {vista.medicamentos.length > 0 && (
                <div>
                  <dt className="inline font-semibold">Medicamentos: </dt>
                  <dd className="inline">{vista.medicamentos.join(" · ")}</dd>
                </div>
              )}
              {vista.examenes.length > 0 && (
                <div>
                  <dt className="inline font-semibold">Exámenes: </dt>
                  <dd className="inline">{vista.examenes.join(" · ")}</dd>
                </div>
              )}
              {vista.indicaciones && (
                <div>
                  <dt className="inline font-semibold">Indicaciones: </dt>
                  <dd className="inline">{vista.indicaciones}</dd>
                </div>
              )}
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={btn.primary} disabled={ocupado} onClick={() => void confirmar()}>
                Sí, agregar a mi historia
              </button>
              <button
                type="button"
                className={btn.ghost}
                onClick={() => {
                  setVista(null);
                  setCodigo("");
                }}
              >
                No agregar
              </button>
            </div>
          </div>
        )}
      </section>
      <section className={panel}>
        <h2 className="text-[1.05rem] font-semibold">Atenciones importadas</h2>
        <AtencionesSinConexion lista={atenciones} vacio="Aún no importaste ninguna." />
      </section>
    </div>
  );
}

// ---------- Lista (paciente y médico, dentro de la historia) ----------

export function AtencionesSinConexion({ lista, vacio }: { lista: AtencionSinConexion[]; vacio?: string }) {
  if (!lista.length) return vacio ? <p className="mt-2 text-sm text-muted">{vacio}</p> : null;
  return (
    <ul className="mt-3 grid gap-3">
      {lista.map((a) => (
        <li key={a.id} className="rounded-card border border-line p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{a.diagnostico}</strong>
            <span className="rounded-full bg-ok-bg px-2.5 py-0.5 text-xs font-semibold text-ok">Firmada por el médico</span>
          </div>
          <p className="mt-1 text-muted">
            {dateTime(a.fecha)} · {a.medico} ({a.cmp}) · {a.establecimiento}
          </p>
          {a.medicamentos.length > 0 && <p className="mt-1">Medicamentos: {a.medicamentos.join(" · ")}</p>}
          {a.examenes.length > 0 && <p>Exámenes indicados: {a.examenes.join(" · ")}</p>}
          {a.indicaciones && <p>Indicaciones: {a.indicaciones}</p>}
          <p className="mt-1 text-xs text-muted">Registrada sin conexión; importada el {dateTime(a.importada)}.</p>
        </li>
      ))}
    </ul>
  );
}
