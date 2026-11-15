import { NextRequest, NextResponse } from "next/server";
import {
  authenticate,
  setSession,
  endSession,
  session,
  publicUser,
  readState,
  requestAccess,
  decide,
  userRequests,
  userEvents,
  registerAccess,
  registrarDescarga,
  hasPermission,
  accesoEmergencia,
  checkOrigin,
  agendaMedico,
  abrirAtencion,
  enviarSms,
  verificarSms,
  consultasPaciente,
  cambiarAccesoPorAtencion,
} from "@/lib/server/auth";
import { clinicalSummary, catalogoExamenes } from "@/lib/server/clinical";
import { ErrorAlmacen } from "@/lib/server/almacen";
import { emitirCarnet } from "@/lib/server/carnet-servidor";
import { prepararLlaveMedico, revisarAtencion, confirmarAtencion, atencionesDe } from "@/lib/server/atencion-offline";
import { historiaPdf } from "@/lib/server/historia-pdf";
import { digitalizarResultado, confirmarLectura, descartarLectura, borrarAportado, aportadosDe } from "@/lib/server/digitalizar";
import type { Clave } from "@/lib/data";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const response = (value: unknown, status = 200) =>
  NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
const denied = () => response({ error: "No autorizado." }, 401);
const forbidden = () => response({ error: "Acceso no permitido." }, 403);
const bad = (message: string) => response({ error: message }, 400);
const getAction = async (c: { params: Promise<{ accion: string }> }) => (await c.params).accion;
type Contexto = { params: Promise<{ accion: string }> };
const sinAlmacen = (e: unknown) => {
  if (e instanceof ErrorAlmacen) return response({ error: e.message }, 503);
  throw e;
};
export async function GET(req: NextRequest, c: Contexto) {
  return manejarGet(req, c).catch(sinAlmacen);
}
export async function POST(req: NextRequest, c: Contexto) {
  return manejarPost(req, c).catch(sinAlmacen);
}
async function manejarGet(req: NextRequest, c: Contexto) {
  const action = await getAction(c);
  const u = await session();
  if (!u) return denied();
  if (action === "me") return response({ user: publicUser(u) });
  if (action === "solicitudes") return response({ solicitudes: await userRequests(u) });
  if (action === "auditoria") return response({ eventos: await userEvents(u) });
  if (action === "agenda") {
    if (u.role !== "medico") return forbidden();
    return response({ citas: await agendaMedico(u) });
  }
  if (action === "consultas") {
    if (u.role !== "paciente") return forbidden();
    return response(await consultasPaciente(u));
  }
  if (action === "catalogo") return response({ examenes: catalogoExamenes() });
  if (action === "historial") {
    const dni = u.role === "paciente" ? u.dni : req.nextUrl.searchParams.get("dni");
    if (!dni || !/^[0-9]{8}$/.test(dni)) return bad("Ingresa un DNI de ocho dígitos.");
    const s = await readState();
    const p = s.users.find((x) => x.role === "paciente" && x.dni === dni);
    if (!p) return response({ error: "Paciente no disponible." }, 404);
    const autorizado = (u.role === "paciente" && u.id === p.id) || hasPermission(s, u, dni);
    if (!autorizado) {
      await registerAccess(u, p.id, false);
      return forbidden();
    }
    const omitir = req.nextUrl.searchParams.get("omitir");
    const fuente: Clave | undefined = ["minsa", "essalud", "clinica"].includes(omitir ?? "")
      ? (omitir as Clave)
      : undefined;
    const resumen = clinicalSummary(dni, fuente);
    if (!resumen) return response({ error: "No se encontró la historia del paciente." }, 404);
    resumen.aportados = await aportadosDe(p.id);
    resumen.sinConexion = await atencionesDe(p.id);
    await registerAccess(u, p.id, true);
    return response({ resumen });
  }
  if (action === "historia-pdf") {
    const dni = u.role === "paciente" ? u.dni : req.nextUrl.searchParams.get("dni");
    if (!dni || !/^[0-9]{8}$/.test(dni)) return bad("Ingresa un DNI de ocho dígitos.");
    const s = await readState();
    const p = s.users.find((x) => x.role === "paciente" && x.dni === dni);
    if (!p) return response({ error: "Paciente no disponible." }, 404);
    const autorizado = (u.role === "paciente" && u.id === p.id) || hasPermission(s, u, dni);
    if (!autorizado) {
      await registerAccess(u, p.id, false);
      return forbidden();
    }
    const resumen = clinicalSummary(dni);
    if (!resumen) return response({ error: "No se encontró la historia del paciente." }, 404);
    resumen.aportados = await aportadosDe(p.id);
    resumen.sinConexion = await atencionesDe(p.id);
    const { bytes, nombre } = await historiaPdf(resumen, {
      nombre: u.nombre,
      rol: u.role,
      cmp: u.cmp,
      establecimiento: u.establecimiento,
    });
    await registrarDescarga(u, p.id);
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${nombre}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return response({ error: "No encontrado." }, 404);
}
async function manejarPost(req: NextRequest, c: Contexto) {
  if (!checkOrigin(req)) return forbidden();
  const action = await getAction(c);
  const body = await req.json().catch(() => null);
  if (action === "login") {
    if (
      !body ||
      typeof body.correo !== "string" ||
      typeof body.password !== "string" ||
      body.correo.length > 150 ||
      body.password.length > 128 ||
      !["medico", "paciente"].includes(body.perfil) ||
      typeof body.documento !== "string" ||
      body.documento.length > 24
    )
      return bad("Credenciales inválidas.");
    const result = await authenticate(body.correo, body.password, body.perfil, body.documento);
    if (!result.token) return response({ error: result.error }, 401);
    await setSession(result.token);
    return response({ user: result.user });
  }
  if (action === "logout") {
    await endSession();
    return response({ ok: true });
  }
  const u = await session();
  if (!u) return denied();
  try {
    if (action === "solicitar") {
      if (u.role !== "medico") return forbidden();
      if (
        !body ||
        typeof body.dni !== "string" ||
        !/^[0-9]{8}$/.test(body.dni) ||
        typeof body.finalidad !== "string" ||
        body.finalidad.trim().length < 10 ||
        body.finalidad.length > 300
      )
        return bad("Ingrese DNI y motivo de consulta (mínimo 10 caracteres).");
      return response({ mensaje: await requestAccess(u, body.dni, body.finalidad.trim()) });
    }
    if (action === "decidir") {
      if (u.role !== "paciente") return forbidden();
      if (
        !body ||
        typeof body.id !== "string" ||
        !["aprobar", "rechazar", "revocar"].includes(body.accion) ||
        ![1, 24, 168].includes(Number(body.horas ?? 24))
      )
        return bad("Decisión incorrecta.");
      await decide(u, body.id, body.accion, Number(body.horas ?? 24));
      return response({ ok: true });
    }
    if (action === "abrir-atencion") {
      if (u.role !== "medico") return forbidden();
      if (!body || typeof body.cita !== "string" || body.cita.length > 80) return bad("Cita no indicada.");
      return response(await abrirAtencion(u, body.cita));
    }
    if (action === "enviar-sms") {
      if (u.role !== "medico") return forbidden();
      if (!body || typeof body.dni !== "string" || !/^[0-9]{8}$/.test(body.dni)) return bad("Ingresa un DNI de ocho dígitos.");
      return response(await enviarSms(u, body.dni));
    }
    if (action === "verificar-sms") {
      if (u.role !== "medico") return forbidden();
      if (
        !body ||
        typeof body.dni !== "string" ||
        !/^[0-9]{8}$/.test(body.dni) ||
        typeof body.codigo !== "string" ||
        body.codigo.length > 12
      )
        return bad("Ingresa el código de seis dígitos.");
      return response(await verificarSms(u, body.dni, body.codigo));
    }
    if (action === "acceso-atencion") {
      if (u.role !== "paciente") return forbidden();
      if (!body || typeof body.activo !== "boolean") return bad("Valor incorrecto.");
      await cambiarAccesoPorAtencion(u, body.activo);
      return response({ ok: true });
    }
    if (action === "emergencia") {
      if (u.role !== "medico") return forbidden();
      if (
        !body ||
        typeof body.dni !== "string" ||
        !/^[0-9]{8}$/.test(body.dni) ||
        typeof body.motivo !== "string" ||
        body.motivo.trim().length < 15 ||
        body.motivo.length > 300
      )
        return bad("Ingrese el DNI y el motivo de la emergencia (mínimo 15 caracteres).");
      return response(await accesoEmergencia(u, body.dni, body.motivo.trim()));
    }
    if (action === "llave-medico") {
      if (u.role !== "medico") return forbidden();
      return response(await prepararLlaveMedico(u));
    }
    if (action === "revisar-atencion") {
      if (u.role !== "paciente") return forbidden();
      if (!body || typeof body.codigo !== "string" || body.codigo.length > 6000) return bad("Pegue el código de la atención.");
      return response({ atencion: await revisarAtencion(u, body.codigo) });
    }
    if (action === "confirmar-atencion") {
      if (u.role !== "paciente") return forbidden();
      if (!body || typeof body.codigo !== "string" || body.codigo.length > 6000) return bad("Pegue el código de la atención.");
      return response({ mensaje: await confirmarAtencion(u, body.codigo) });
    }
    if (action === "carnet") {
      if (u.role !== "paciente") return forbidden();
      return response(await emitirCarnet(u));
    }
    if (action === "digitalizar") {
      if (u.role !== "paciente") return forbidden();
      if (!body || typeof body.imagen !== "string" || typeof body.tipo !== "string")
        return bad("Adjunte la foto del resultado.");
      return response(await digitalizarResultado(u, body.imagen, body.tipo));
    }
    if (action === "confirmar-lectura") {
      if (u.role !== "paciente") return forbidden();
      if (!body || typeof body.id !== "string" || body.id.length > 80) return bad("Lectura no indicada.");
      const quitar = Array.isArray(body.quitar) ? (body.quitar as unknown[]).filter((x): x is number => Number.isInteger(x)).slice(0, 15) : [];
      const n = await confirmarLectura(u, body.id, quitar);
      return response({ mensaje: `${n} resultado(s) guardados en tu historia como aportados por ti.` });
    }
    if (action === "descartar-lectura") {
      if (u.role !== "paciente") return forbidden();
      if (!body || typeof body.id !== "string" || body.id.length > 80) return bad("Lectura no indicada.");
      await descartarLectura(u, body.id);
      return response({ mensaje: "Lectura descartada. Puedes tomar otra foto con mejor luz." });
    }
    if (action === "borrar-aportado") {
      if (u.role !== "paciente") return forbidden();
      if (!body || typeof body.id !== "string" || body.id.length > 40) return bad("Resultado no indicado.");
      await borrarAportado(u, body.id);
      return response({ ok: true });
    }
    return response({ error: "No encontrado." }, 404);
  } catch (e) {
    if (e instanceof ErrorAlmacen) throw e;
    return bad((e as Error).message);
  }
}
