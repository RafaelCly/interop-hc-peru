import "server-only";
import { generarClaves, importarPublica, leerAtencion, type AtencionFirmada } from "@/lib/carnet";
import type { AtencionSinConexion } from "@/lib/tipos";
import { addEvent, readState, writeState, type DemoUser, type State } from "./auth";

/**
 * El médico prepara su equipo con conexión: Kipu crea un par de llaves, guarda la pública junto a su registro y
 * entrega la privada una sola vez, que el equipo conserva para firmar atenciones sin internet.
 * En un despliegue real, esta llave se emitiría solo tras comprobar al médico contra el CMP.
 */
export async function prepararLlaveMedico(medico: DemoUser) {
  if (medico.role !== "medico") throw Error("Sin permiso");
  const s = await readState();
  const par = await generarClaves();
  s.llavesMedico = { ...(s.llavesMedico ?? {}), [medico.id]: { publica: par.publica, creada: new Date().toISOString() } };
  addEvent(s, medico.id, "llave_medico", "Preparó su equipo para registrar atenciones sin conexión", undefined);
  await writeState(s);
  return {
    id: medico.id,
    privada: par.privada,
    nombre: medico.nombre,
    cmp: medico.cmp ?? "",
    establecimiento: medico.establecimiento ?? "",
  };
}

async function comprobar(s: State, paciente: DemoUser, codigo: string): Promise<AtencionFirmada> {
  if (paciente.role !== "paciente" || !paciente.dni) throw Error("Sin permiso");
  const r = await leerAtencion(codigo, async (k) => {
    const llave = s.llavesMedico?.[k];
    return llave ? importarPublica(llave.publica) : null;
  });
  if (!r.ok) throw Error(r.error);
  const a = r.atencion;
  if (a.d !== paciente.dni) throw Error("Esta atención corresponde a otro paciente.");
  const f = Date.parse(a.f);
  if (!Number.isFinite(f) || f > Date.now() + 86_400_000) throw Error("La fecha de la atención no es válida.");
  if ((s.atencionesOffline ?? []).some((x) => x.id === a.i)) throw Error("Esta atención ya está en tu historia.");
  return a;
}

const vista = (a: AtencionFirmada): Omit<AtencionSinConexion, "importada"> => ({
  id: a.i,
  fecha: a.f,
  medico: a.m,
  cmp: a.p,
  establecimiento: a.e,
  diagnostico: a.dx.slice(0, 300),
  medicamentos: a.rx.slice(0, 10).map((x) => x.slice(0, 120)),
  examenes: a.ex.slice(0, 10).map((x) => x.slice(0, 120)),
  indicaciones: a.nt.slice(0, 500),
});

/** Comprueba la firma y muestra qué se agregaría. No guarda nada: eso lo decide el paciente. */
export async function revisarAtencion(paciente: DemoUser, codigo: string) {
  const s = await readState();
  return vista(await comprobar(s, paciente, codigo));
}

export async function confirmarAtencion(paciente: DemoUser, codigo: string): Promise<string> {
  const s = await readState();
  const a = await comprobar(s, paciente, codigo);
  s.atencionesOffline = [
    { ...vista(a), importada: new Date().toISOString(), patientId: paciente.id },
    ...(s.atencionesOffline ?? []),
  ].slice(0, 500);
  addEvent(
    s,
    paciente.id,
    "atencion_importada",
    `Importó una atención de ${a.m} (${a.e}) registrada sin conexión`,
    paciente.id,
  );
  await writeState(s);
  return `Atención de ${a.m} guardada en tu historia.`;
}

export async function atencionesDe(patientId: string): Promise<AtencionSinConexion[]> {
  const s = await readState();
  return (s.atencionesOffline ?? [])
    .filter((a) => a.patientId === patientId)
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .map((a) => {
      const copia: AtencionSinConexion & { patientId?: string } = { ...a };
      delete copia.patientId;
      return copia;
    });
}
