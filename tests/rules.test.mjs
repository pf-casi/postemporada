/**
 * Pruebas de reglas de Firestore (emulador local).
 * No usan secretos ni tocan la base real.
 *
 * Casos:
 *  1.  M17 campo sin rutina             → permitido
 *  2.  M17 campo CON rutina             → rechazado (campo extra no permitido)
 *  3.  M17 gym sin rutina               → permitido
 *  4.  PS campo sin rutina              → permitido
 *  5.  PS gym sin rutina                → permitido
 *  6.  PS gym con rutina                → rechazado (campo extra no permitido)
 *  7.  Registro con campo extra         → rechazado
 *  8.  Leer registros sin usuario       → rechazado
 *  9.  Admin puede borrar un registro   → permitido
 * 10.  PF no puede borrar un registro   → rechazado
 * 11.  Sin usuario no puede borrar      → rechazado
 */

import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import {
  serverTimestamp, setDoc, doc, deleteDoc,
  getDoc, getDocs, updateDoc, collection, query, where, writeBatch,
} from "firebase/firestore";

const __dir = dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(resolve(__dir, "../firestore.rules"), "utf8");

const BASE = {
  semana: 1,
  sesionId: "abc123",
  orden: 1,
  nombre: "Juan",
  apellido: "García",
  email: "juan@ejemplo.com",
};

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "test-casi-rules",
    firestore: {
      rules,
      host: "localhost",
      port: 8080,
    },
  });
});

after(async () => {
  await testEnv.cleanup();
});

function reg(extra = {}) {
  // serverTimestamp() es lo que usa la web app; la regla verifica ts == request.time
  return { ...BASE, ts: serverTimestamp(), ...extra };
}

function col() {
  return testEnv.unauthenticatedContext().firestore().collection("registros");
}

it("1. M17 campo sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "M17", tipo: "campo" })));
});

it("2. M17 campo CON rutina → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "M17", tipo: "campo", rutina: "r1" })));
});

it("3. M17 gym sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "M17", tipo: "gym" })));
});

it("4. PS campo sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "PS", tipo: "campo" })));
});

it("5. PS gym sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "PS", tipo: "gym" })));
});

it("6. PS gym con rutina → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "PS", tipo: "gym", rutina: "rutina-a" })));
});

it("7. Registro con campo extra → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "M17", tipo: "campo", extra: "hack" })));
});

it("8. Leer registros sin usuario → rechazado", async () => {
  const q = testEnv.unauthenticatedContext().firestore().collection("registros");
  await assertFails(q.get());
});

// ── Borrar registros ──────────────────────────────────────────
// Precarga un registro en el emulador (sin reglas) para poder intentar borrarlo.
const REG_ID_DEL = "reg-para-borrar";

before(async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "registros", REG_ID_DEL),
      { ...BASE, categoria: "M17", tipo: "campo", ts: new Date() });
    await setDoc(doc(db, "usuarios", "admin-uid"),
      { activo: true, rol: "admin", categorias: { M17: true } });
    await setDoc(doc(db, "usuarios", "pf-uid"),
      { activo: true, rol: "profe", categorias: { M17: true } });
  });
});

it("9. Admin puede borrar un registro → permitido", async () => {
  const ctx = testEnv.authenticatedContext("admin-uid");
  await assertSucceeds(deleteDoc(doc(ctx.firestore(), "registros", REG_ID_DEL)));
});

it("10. PF no puede borrar un registro → rechazado", async () => {
  // Reinserta el doc para que exista
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "registros", REG_ID_DEL),
      { ...BASE, categoria: "M17", tipo: "campo", ts: new Date() });
  });
  const ctx = testEnv.authenticatedContext("pf-uid");
  await assertFails(deleteDoc(doc(ctx.firestore(), "registros", REG_ID_DEL)));
});

it("11. Sin usuario no puede borrar → rechazado", async () => {
  const ctx = testEnv.unauthenticatedContext();
  await assertFails(deleteDoc(doc(ctx.firestore(), "registros", REG_ID_DEL)));
});

// ── Roles: entrenador, PF, admin, rol desconocido e inactivo ──
// Los usuarios reales guardan categorias como lista (["M17"]).
async function sembrarRoles() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "usuarios", "ent17-uid"),
      { activo: true, rol: "entrenador", categorias: ["M17"], nombre: "Ent", email: "ent@casi.com" });
    await setDoc(doc(db, "usuarios", "pf17-uid"),
      { activo: true, rol: "profe", categorias: ["M17"], nombre: "Pf", email: "pf@casi.com" });
    await setDoc(doc(db, "usuarios", "adm-uid"),
      { activo: true, rol: "admin", categorias: [], nombre: "Adm", email: "adm@casi.com" });
    await setDoc(doc(db, "usuarios", "raro-uid"),
      { activo: true, rol: "invitado", categorias: ["M17"], nombre: "Raro", email: "raro@casi.com" });
    await setDoc(doc(db, "usuarios", "pf-inactivo-uid"),
      { activo: false, rol: "profe", categorias: ["M17"], nombre: "PfInact", email: "pfi@casi.com" });
    await setDoc(doc(db, "usuarios", "ent-inactivo-uid"),
      { activo: false, rol: "entrenador", categorias: ["M17"], nombre: "EntInact", email: "enti@casi.com" });

    await setDoc(doc(db, "sesiones", "ses-m17"),
      { categoria: "M17", tipo: "campo", semana: 1, orden: 1, eliminado: false, publicado: true, nombre: "S1" });
    await setDoc(doc(db, "sesiones", "ses-m14"),
      { categoria: "M14", tipo: "campo", semana: 1, orden: 1, eliminado: false, publicado: true, nombre: "S1" });
    await setDoc(doc(db, "registros", "reg-m17"),
      { ...BASE, categoria: "M17", tipo: "campo", ts: new Date() });
    await setDoc(doc(db, "registros", "reg-m14"),
      { ...BASE, categoria: "M14", tipo: "campo", ts: new Date() });
    await setDoc(doc(db, "semanas", "M17_1"), { categoria: "M17", n: 1, notaGym: "x" });
    await setDoc(doc(db, "tablas", "M17"), { tablas: [] });
    await setDoc(doc(db, "config", "estado"), { ultimoCambio: new Date() });
    await setDoc(doc(db, "config", "temporada"), { nombre: "T", inicio: "2026-12-14", fin: "2027-02-14" });
  });
}

beforeEach(sembrarRoles);

function dbDe(uid) {
  return testEnv.authenticatedContext(uid).firestore();
}
const regsDe = (db, cat) => getDocs(query(collection(db, "registros"), where("categoria", "==", cat)));
const sesDe = (db, cat) => getDocs(query(collection(db, "sesiones"), where("categoria", "==", cat)));

// Entrenador M17
it("12. Entrenador M17 lee registros de M17 → permitido", async () => {
  await assertSucceeds(regsDe(dbDe("ent17-uid"), "M17"));
  await assertSucceeds(getDoc(doc(dbDe("ent17-uid"), "registros", "reg-m17")));
});

it("13. Entrenador M17 lee sesiones de M17 → permitido", async () => {
  await assertSucceeds(sesDe(dbDe("ent17-uid"), "M17"));
  await assertSucceeds(getDoc(doc(dbDe("ent17-uid"), "sesiones", "ses-m17")));
});

it("14. Entrenador M17 no lee registros ni sesiones de M14 → rechazado", async () => {
  await assertFails(regsDe(dbDe("ent17-uid"), "M14"));
  await assertFails(sesDe(dbDe("ent17-uid"), "M14"));
  await assertFails(getDoc(doc(dbDe("ent17-uid"), "registros", "reg-m14")));
  await assertFails(getDoc(doc(dbDe("ent17-uid"), "sesiones", "ses-m14")));
});

it("15. Entrenador M17 no crea, edita ni borra sesiones → rechazado", async () => {
  const db = dbDe("ent17-uid");
  await assertFails(setDoc(doc(db, "sesiones", "ses-nueva"),
    { categoria: "M17", tipo: "campo", semana: 1, orden: 2, eliminado: false }));
  await assertFails(updateDoc(doc(db, "sesiones", "ses-m17"), { nombre: "cambiado" }));
  await assertFails(deleteDoc(doc(db, "sesiones", "ses-m17")));
});

it("16. Entrenador M17 no escribe semanas ni tablas → rechazado", async () => {
  const db = dbDe("ent17-uid");
  await assertFails(setDoc(doc(db, "semanas", "M17_2"), { categoria: "M17", n: 2 }));
  await assertFails(updateDoc(doc(db, "semanas", "M17_1"), { notaGym: "cambiada" }));
  await assertFails(deleteDoc(doc(db, "semanas", "M17_1")));
  await assertFails(setDoc(doc(db, "tablas", "M17"), { tablas: [1] }));
  await assertFails(deleteDoc(doc(db, "tablas", "M17")));
});

it("17. Entrenador M17 no edita ni borra registros de M17 → rechazado", async () => {
  const db = dbDe("ent17-uid");
  await assertFails(updateDoc(doc(db, "registros", "reg-m17"), { nombre: "Otro" }));
  await assertFails(deleteDoc(doc(db, "registros", "reg-m17")));
});

it("18. Entrenador M17 no actualiza config/estado ni config/temporada → rechazado", async () => {
  const db = dbDe("ent17-uid");
  await assertFails(updateDoc(doc(db, "config", "estado"), { ultimoCambio: serverTimestamp() }));
  await assertFails(setDoc(doc(db, "config", "temporada"), { nombre: "Hack" }, { merge: true }));
});

it("19. Entrenador M17 no lee usuarios ajenos ni la colección → rechazado", async () => {
  const db = dbDe("ent17-uid");
  await assertFails(getDocs(collection(db, "usuarios")));
  await assertFails(getDoc(doc(db, "usuarios", "pf17-uid")));
  await assertSucceeds(getDoc(doc(db, "usuarios", "ent17-uid")));
});

it("20. Entrenador M17 no puede cambiarse el rol a sí mismo → rechazado", async () => {
  await assertFails(updateDoc(doc(dbDe("ent17-uid"), "usuarios", "ent17-uid"), { rol: "admin" }));
});

// PF M17
it("21. PF M17 lee y edita sesiones de M17 → permitido", async () => {
  const db = dbDe("pf17-uid");
  await assertSucceeds(sesDe(db, "M17"));
  await assertSucceeds(updateDoc(doc(db, "sesiones", "ses-m17"), { nombre: "cambiado" }));
});

it("22. PF M17 no lee ni edita sesiones de M14 → rechazado", async () => {
  const db = dbDe("pf17-uid");
  await assertFails(sesDe(db, "M14"));
  await assertFails(updateDoc(doc(db, "sesiones", "ses-m14"), { nombre: "cambiado" }));
});

it("23. PF M17 lee registros de M17 y actualiza config/estado → permitido", async () => {
  const db = dbDe("pf17-uid");
  await assertSucceeds(regsDe(db, "M17"));
  await assertSucceeds(updateDoc(doc(db, "config", "estado"), { ultimoCambio: serverTimestamp() }));
});

it("24. PF M17 no borra registros de M17 → rechazado", async () => {
  await assertFails(deleteDoc(doc(dbDe("pf17-uid"), "registros", "reg-m17")));
});

// Admin
it("25. Admin lee y edita todo lo de antes → permitido", async () => {
  const db = dbDe("adm-uid");
  await assertSucceeds(regsDe(db, "M14"));
  await assertSucceeds(sesDe(db, "M14"));
  await assertSucceeds(updateDoc(doc(db, "sesiones", "ses-m14"), { nombre: "cambiado" }));
  await assertSucceeds(setDoc(doc(db, "semanas", "M14_1"), { categoria: "M14", n: 1 }));
  await assertSucceeds(setDoc(doc(db, "tablas", "M14"), { tablas: [] }));
  await assertSucceeds(updateDoc(doc(db, "config", "estado"), { ultimoCambio: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(db, "config", "temporada"), { nombre: "T2" }, { merge: true }));
  await assertSucceeds(getDocs(collection(db, "usuarios")));
  await assertSucceeds(updateDoc(doc(db, "usuarios", "ent17-uid"), { rol: "profe" }));
  await assertSucceeds(deleteDoc(doc(db, "registros", "reg-m14")));
});

// Rol desconocido e inactivos
it("26. Usuario con rol desconocido no lee nada → rechazado", async () => {
  const db = dbDe("raro-uid");
  await assertFails(regsDe(db, "M17"));
  await assertFails(sesDe(db, "M17"));
  await assertFails(getDoc(doc(db, "semanas", "M17_1")));
  await assertFails(getDoc(doc(db, "tablas", "M17")));
  await assertFails(getDocs(collection(db, "usuarios")));
  await assertFails(updateDoc(doc(db, "config", "estado"), { ultimoCambio: serverTimestamp() }));
});

it("27. Usuarios inactivos (PF y entrenador) no leen nada → rechazado", async () => {
  for (const uid of ["pf-inactivo-uid", "ent-inactivo-uid"]) {
    const db = dbDe(uid);
    await assertFails(regsDe(db, "M17"));
    await assertFails(sesDe(db, "M17"));
    await assertFails(getDoc(doc(db, "config", "temporada")));
  }
});

// ── Borrado solo admin y publicación con lote ─────────────────
it("28. PF M17 no borra tablas ni semanas de su categoría → rechazado", async () => {
  const db = dbDe("pf17-uid");
  await assertFails(deleteDoc(doc(db, "tablas", "M17")));
  await assertFails(deleteDoc(doc(db, "semanas", "M17_1")));
});

it("29. PF M17 crea y edita tablas y semanas de M17 → permitido", async () => {
  const db = dbDe("pf17-uid");
  await assertSucceeds(updateDoc(doc(db, "tablas", "M17"), { tablas: [1] }));
  await assertSucceeds(updateDoc(doc(db, "semanas", "M17_1"), { notaGym: "cambiada" }));
  await assertSucceeds(setDoc(doc(db, "semanas", "M17_40"), { categoria: "M17", n: 40 }));
  // La tabla se identifica por categoría: se quita para probar la creación
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await deleteDoc(doc(ctx.firestore(), "tablas", "M17"));
  });
  await assertSucceeds(setDoc(doc(db, "tablas", "M17"), { tablas: [] }));
});

// Deja 10 versiones previas en ses-m17
async function sembrarVersiones() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (let i = 1; i <= 10; i++) {
      await setDoc(doc(db, "sesiones", "ses-m17", "versiones", "v" + i),
        { categoria: "M17", nombre: "V" + i, guardadoEn: new Date(2026, 0, i) });
    }
  });
}

it("30. PF M17 no borra versiones ni sesiones → rechazado", async () => {
  await sembrarVersiones();
  const db = dbDe("pf17-uid");
  await assertFails(deleteDoc(doc(db, "sesiones", "ses-m17", "versiones", "v1")));
  await assertFails(deleteDoc(doc(db, "sesiones", "ses-m17")));
});

it("31. PF M17 publica con lote habiendo 10 o más versiones → permitido", async () => {
  await sembrarVersiones();
  const db = dbDe("pf17-uid");
  const ref = doc(db, "sesiones", "ses-m17");
  const lote = writeBatch(db);
  lote.set(doc(collection(ref, "versiones")),
    { categoria: "M17", nombre: "S1", guardadoEn: serverTimestamp(), guardadoPor: "pf17-uid" });
  lote.update(ref, {
    nombre: "S1 nueva", publicado: true, borrador: null,
    actualizado: serverTimestamp(), actualizadoPor: "pf17-uid",
  });
  await assertSucceeds(lote.commit());
});

it("32. Admin borra tablas y semanas → permitido", async () => {
  const db = dbDe("adm-uid");
  await assertSucceeds(deleteDoc(doc(db, "tablas", "M17")));
  await assertSucceeds(deleteDoc(doc(db, "semanas", "M17_1")));
});
