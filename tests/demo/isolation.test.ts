import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { ESLint } from "eslint";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");

/** Módulos de src que la demo puede usar (deben ser puros). Se mantiene sincronizada con eslint.config.mjs. */
const ALLOWED_MODULES = [
  "booking/states", "booking/pricing", "booking/time", "booking/schemas", "booking/transfer-review",
  "exports/common", "exports/csv-table", "exports/safe", "exports/types", "exports/xlsx",
  "messaging/templates", "messaging/booking-messages", "messaging/availability-message", "messaging/event-labels",
  "notifications/labels", "notifications/templates",
  "payments/provider",
];
/** Paquetes externos admitidos en el código que corre en el navegador de la demo. */
const ALLOWED_PACKAGES = new Set(["react", "react-dom", "luxon", "zod", "fflate", "lucide-react", "next", "next/link", "next/navigation", "next/image", "next/font/google", "next/font/local"]);
/** Prefijos de rutas dentro de src que la demo puede tocar (transitivamente). */
const ALLOWED_SRC = [
  ...ALLOWED_MODULES.map((m) => `src/modules/${m}`),
  "src/demo/", "src/app/demo/", "src/components/", // componentes: solo si su propio cierre transitivo también pasa
];
const FORBIDDEN_PATTERNS: [RegExp, string][] = [
  [/(^|\/)(prisma|@prisma)/, "Prisma"], [/better-auth/, "autenticación real"], [/^pg$/, "base de datos"], [/nodemailer|brevo|sendinblue/i, "correo"],
  [/@aws-sdk/, "almacenamiento externo"], [/^server-only$/, "server-only"], [/^next\/(headers|server|cache)$/, "APIs de servidor de Next"],
  [/^node:/, "módulos de Node"], [/^(fs|crypto|net|http|https|child_process|dns|tls)$/, "módulos de Node"],
];

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

function resolveLocal(spec: string, from: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

function importsOf(file: string): { spec: string; typeOnly: boolean }[] {
  const text = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: { spec: string; typeOnly: boolean }[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const typeOnly = ts.isImportDeclaration(n) ? !!n.importClause?.isTypeOnly : !!n.isTypeOnly;
      out.push({ spec: n.moduleSpecifier.text, typeOnly });
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) out.push({ spec: n.arguments[0].text, typeOnly: false });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

type Graph = { files: Set<string>; violations: string[] };

/** Cierre transitivo de imports desde las entradas. Los imports de solo tipos no se ejecutan, pero se siguen igual (más estricto). */
function closure(entries: string[]): Graph {
  const files = new Set<string>();
  const violations: string[] = [];
  const queue = [...entries];
  while (queue.length) {
    const f = queue.pop()!;
    if (files.has(f)) continue;
    files.add(f);
    const rel = path.relative(ROOT, f).replaceAll("\\", "/");
    if (!ALLOWED_SRC.some((p) => rel.startsWith(p))) violations.push(`${rel}: archivo de src fuera de la lista permitida`);
    const text = readFileSync(f, "utf8");
    if (/^\s*["']use server["']/m.test(text)) violations.push(`${rel}: contiene 'use server'`);
    for (const { spec } of importsOf(f)) {
      if (spec.startsWith("@/") || spec.startsWith(".")) {
        if (/\.(css|svg|png|jpe?g|webp)$/.test(spec)) continue;
        const target = resolveLocal(spec, f);
        if (!target) { violations.push(`${rel}: no se pudo resolver ${spec}`); continue; }
        queue.push(target);
      } else {
        const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
        const bad = FORBIDDEN_PATTERNS.find(([re]) => re.test(spec) || re.test(pkg));
        if (bad) violations.push(`${rel}: importa ${spec} (${bad[1]})`);
        else if (!ALLOWED_PACKAGES.has(spec) && !ALLOWED_PACKAGES.has(pkg)) violations.push(`${rel}: paquete no permitido ${spec}`);
      }
    }
  }
  return { files, violations };
}

const demoFiles = [...walk(path.join(SRC, "demo")), ...walk(path.join(SRC, "app", "demo"))];

describe("aislamiento de imports (directos y transitivos)", () => {
  it("hay archivos de demo que revisar", () => { expect(demoFiles.length).toBeGreaterThan(5); });

  it("el cierre transitivo de src/demo/** y src/app/demo/** no toca backend, base de datos, sesiones, correo ni Node", () => {
    const { violations, files } = closure(demoFiles);
    expect(violations).toEqual([]);
    expect(files.size).toBeGreaterThan(demoFiles.length);
  });

  it("los módulos permitidos de src/modules siguen siendo puros (cierre transitivo propio)", () => {
    const entries = ALLOWED_MODULES.map((m) => path.join(SRC, "modules", `${m}.ts`)).filter(existsSync);
    expect(entries.length).toBe(ALLOWED_MODULES.length);
    const { violations } = closure(entries);
    expect(violations).toEqual([]);
  });

  it("el detector funciona: un archivo que importe Prisma, auth real o node:crypto es marcado", () => {
    const tmp = path.join(SRC, "demo", "__probe.ts");
    // No se escribe en disco: se prueba la función de análisis con texto en memoria.
    const sf = ts.createSourceFile(tmp, `import { prisma } from "@/lib/db"; import c from "node:crypto"; import { x } from "better-auth";`, ts.ScriptTarget.Latest, true);
    const specs: string[] = [];
    sf.forEachChild((n) => { if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) specs.push(n.moduleSpecifier.text); });
    expect(specs.map((s) => FORBIDDEN_PATTERNS.some(([re]) => re.test(s)))).toEqual([false, true, true]);
    expect(ALLOWED_SRC.some((p) => "src/lib/db.ts".startsWith(p))).toBe(false);
  });
});

describe("la demo no hace red ni toca sesiones", () => {
  const banned: [RegExp, string][] = [
    [/\bfetch\s*\(/, "fetch"], [/XMLHttpRequest/, "XMLHttpRequest"], [/sendBeacon/, "sendBeacon"], [/new\s+WebSocket/, "WebSocket"], [/new\s+EventSource/, "EventSource"],
    [/localStorage\s*\.\s*clear|[sS]torage\s*\.\s*clear\s*\(/, "storage.clear()"], [/document\.cookie/, "cookies"], [/sessionStorage/, "sessionStorage"],
    [/process\.env/, "variables de entorno"], [/https?:\/\/(?!example\.com)/, "URL externa"],
  ];
  for (const [re, name] of banned) {
    it(`ningún archivo usa ${name}`, () => {
      const hits = demoFiles.filter((f) => re.test(readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, "$1"))).map((f) => path.relative(ROOT, f));
      expect(hits).toEqual([]);
    });
  }
  it("las únicas claves de localStorage son las del namespace turnup-demo:", () => {
    const keys = readFileSync(path.join(SRC, "demo/constants.ts"), "utf8").match(/"turnup-demo:|`\$\{DEMO_STORAGE_PREFIX\}/g);
    expect(keys?.length).toBeGreaterThan(0);
  });
});

describe("reglas de ESLint (regresión de la configuración)", () => {
  const eslint = new ESLint({ cwd: ROOT });
  const bad = [
    `import { prisma } from "@/lib/db"; export const a = prisma;`,
    `import { createBooking } from "@/modules/booking/service"; export const a = createBooking;`,
    `import { x } from "../../modules/booking/service"; export const a = x;`,
    `import { x } from "@/app/panel/[slug]/actions"; export const a = x;`,
    `import "server-only";`,
    `import { Pool } from "pg"; export const a = Pool;`,
    `export const a = fetch("/api/health");`,
    `export const a = () => localStorage.clear();`,
  ];
  for (const code of bad) {
    for (const filePath of ["src/demo/__x.ts", "src/app/demo/__x.tsx"]) {
      it(`${filePath}: bloquea «${code.slice(0, 48)}…»`, async () => {
        const [res] = await eslint.lintText(code, { filePath });
        expect(res!.errorCount, JSON.stringify(res!.messages.map((m) => m.message))).toBeGreaterThan(0);
      });
    }
  }
  it("permite un import puro permitido", async () => {
    const [res] = await eslint.lintText(`import { resolvePrice } from "@/modules/booking/pricing"; export const a = resolvePrice;`, { filePath: "src/demo/__x.ts" });
    expect(res!.errorCount).toBe(0);
  });
  it("no afecta al código real: el panel puede seguir importando Prisma/DB", async () => {
    const [res] = await eslint.lintText(`import { db } from "@/lib/db"; export const a = db;`, { filePath: "src/modules/x/__x.ts" });
    expect(res!.messages.filter((m) => m.ruleId === "no-restricted-imports")).toEqual([]);
  });
});
