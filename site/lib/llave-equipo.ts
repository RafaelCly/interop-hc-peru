// Llave de firma del médico guardada en este equipo, para registrar atenciones sin conexión.
export const LLAVE_EQUIPO = "hcp-llave-medico";

export interface LlaveEquipo {
  id: string;
  privada: JsonWebKey;
  nombre: string;
  cmp: string;
  establecimiento: string;
  guardada: string;
}

export function leerLlaveEquipo(): LlaveEquipo | null {
  try {
    const t = localStorage.getItem(LLAVE_EQUIPO);
    return t ? (JSON.parse(t) as LlaveEquipo) : null;
  } catch {
    return null;
  }
}
