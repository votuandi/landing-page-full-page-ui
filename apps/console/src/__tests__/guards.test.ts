import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

test("all console pages, actions and route handlers start with the platform session guard", () => {
  const entries: string[] = [];
  for (const name of readdirSync("src", { recursive: true, encoding: "utf8" })) {
    const path = name.replaceAll("\\", "/");
    if (!/\.[jt]sx?$/.test(path) || path.startsWith("__tests__")) continue;
    const file = ts.createSourceFile(path, readFileSync("src/" + path, "utf8"), ts.ScriptTarget.Latest, true);
    const isPage = /\/page\.[jt]sx?$/.test(path);
    const route = /\/route\.[jt]sx?$/.test(path);
    const directive = (s?: ts.Statement) => !!s && ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === "use server";
    const actions = file.statements.some(directive);
    function scan(node: ts.Node) {
      if (ts.isBlock(node)) assert.ok(!node.statements.some(directive), "Keep actions in dedicated files: " + path);
      ts.forEachChild(node, scan);
    }
    scan(file);
    if (!actions && !route && !isPage) continue;
    for (const node of file.statements) {
      if (ts.isImportDeclaration(node) || !/^export\b/.test(node.getText())) continue;
      if (ts.isVariableStatement(node) && /^export const (dynamic|metadata) = /.test(node.getText())) continue;
      assert.ok(ts.isFunctionDeclaration(node) && node.body, path);
      const key = path + ":" + node.name?.text;
      entries.push(key);
      if (key === "app/api/health/route.ts:GET") continue; // Anonymous Docker liveness probe.
      const modes = new Map([["app/actions.ts:login", "anonymous"], ["app/dang-nhap/page.tsx:Login", "anonymous"],
        ["app/actions.ts:enroll", "pending"], ["app/2fa/page.tsx:Setup", "pending"], ["app/actions.ts:logout", "either"]]);
      const call = modes.has(key) ? 'await requireSession("' + modes.get(key) + '")' : "await requireSession()";
      assert.ok(node.body.statements[0]?.getText().replace(/^const .*? = /, "") === call + ";", key);
      assert.match(file.text, /import \{ requireSession \} from "@\/lib\/session"/, key);
    }
  }
  assert.ok(entries.includes("app/actions.ts:login") && entries.includes("app/super-admin/page.tsx:Admins"));
});
