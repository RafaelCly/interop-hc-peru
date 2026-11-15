/* Pruebas del servidor del portal, sin levantar el frontend. Uso: npm run test:v2 */
const ts = require("typescript");
const fs = require("fs");
const path = require("path");
const os = require("os");
const Module = require("module");
const assert = require("node:assert/strict");
const root = __dirname;
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request === "server-only" || request === "next/headers")
    return path.resolve(root, "tests-server-only.cjs");
  if (request.startsWith("@/")) request = path.resolve(root, request.substring(2));
  return originalResolve.call(this, request, parent, ...rest);
};
require.extensions[".ts"] = function (mod, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  mod._compile(js, filename);
};

// Las pruebas usan una carpeta de estado temporal, sin tocar la de desarrollo.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "interop-hc-peru-test-"));
process.env.DEMO_STATE_DIR = home;
function limpiar() {
  try {
    fs.rmSync(home, { recursive: true, force: true });
  } catch {
    /* la carpeta es temporal; si no se puede borrar ahora, el sistema la recogerá */
  }
}

async function probar() {
  const a = require("./lib/server/auth.ts");
  const off = require("./lib/server/atencion-offline.ts");
  const k = require("./lib/carnet.ts");

  const s = await a.readState();
  const doc = s.users.find((u) => u.id === "medico-1");
  const doc2 = s.users.find((u) => u.id === "medico-2");
  const p1 = s.users.find((u) => u.dni === "90000001");
  const p2 = s.users.find((u) => u.dni === "90000002");

  const atencion = (medico, dni, extra = {}) => ({
    v: 1, i: "atn-" + Math.random().toString(36).slice(2), k: medico.id, m: medico.nombre, p: medico.cmp ?? "",
    e: medico.establecimiento ?? "", d: dni, f: new Date().toISOString(), dx: "Faringitis aguda",
    rx: ["Paracetamol 500 mg"], ex: ["Hemograma"], nt: "Reposo e hidratación", ...extra,
  });

  // 1. Sin llave registrada no se acepta nada
  const llaveAjena = await k.generarClaves();
  const codigoSinRegistro = await k.firmarAtencion(atencion(doc, "90000001"), await k.importarPrivada(llaveAjena.privada));
  await assert.rejects(() => off.revisarAtencion(p1, codigoSinRegistro), /no está registrada/);

  // 2. El médico prepara su equipo con conexión y firma sin conexión
  await assert.rejects(() => off.prepararLlaveMedico(p1), /Sin permiso/);
  const equipo = await off.prepararLlaveMedico(doc);
  assert.equal(equipo.id, "medico-1");
  const priv = await k.importarPrivada(equipo.privada);
  const a1 = atencion(doc, "90000001");
  const codigo = await k.firmarAtencion(a1, priv);
  assert.ok(codigo.startsWith("ATN1.") && codigo.length < 2500);

  // 3. El paciente correcto ve la vista previa; nada se guarda todavía
  const vista = await off.revisarAtencion(p1, codigo);
  assert.equal(vista.diagnostico, "Faringitis aguda");
  assert.equal((await off.atencionesDe(p1.id)).length, 0);

  // 4. Otro paciente la rechaza; un contenido alterado se rechaza; una llave de otro médico se rechaza
  await assert.rejects(() => off.revisarAtencion(p2, codigo), /otro paciente/);
  const partes = codigo.split(".");
  const alterada = [partes[0], partes[1].slice(0, -2) + (partes[1].endsWith("AA") ? "BB" : "AA"), partes[2]].join(".");
  await assert.rejects(() => off.revisarAtencion(p1, alterada));
  const otro = await off.prepararLlaveMedico(doc2);
  const suplantada = await k.firmarAtencion(atencion(doc, "90000001"), await k.importarPrivada(otro.privada));
  await assert.rejects(() => off.revisarAtencion(p1, suplantada), /no coincide/);
  await assert.rejects(() => off.revisarAtencion(p1, "ATN1.xx.yy"));
  await assert.rejects(() => off.revisarAtencion(p1, "x".repeat(7000)));

  // 5. Confirmación: se guarda una vez; repetir el código no duplica
  await off.confirmarAtencion(p1, codigo);
  const lista = await off.atencionesDe(p1.id);
  assert.equal(lista.length, 1);
  assert.equal(lista[0].medico, doc.nombre);
  assert.ok(!("patientId" in lista[0]));
  await assert.rejects(() => off.confirmarAtencion(p1, codigo), /ya está en tu historia/);
  assert.equal((await off.atencionesDe(p1.id)).length, 1);
  assert.equal((await off.atencionesDe(p2.id)).length, 0);

  // 6. Fecha futura no válida
  const futura = await k.firmarAtencion(atencion(doc, "90000001", { f: new Date(Date.now() + 5 * 86400000).toISOString() }), priv);
  await assert.rejects(() => off.revisarAtencion(p1, futura), /fecha/);

  // 7. Queda en la actividad del paciente
  const st = await a.readState();
  assert.ok(st.eventos.some((e) => e.accion === "atencion_importada" && e.patientId === p1.id));
  console.log("OK sin conexión: llave del médico, firma, vista previa, rechazo de alterada/ajena/otro paciente/duplicada, confirmación.");
}

probar()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(limpiar);
