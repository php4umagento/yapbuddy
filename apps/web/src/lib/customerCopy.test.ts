import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const longDash = /[\u2013\u2014]|&(?:[mn]dash|#821[12]|#x201[34]);/i;

// Inspect literal copy, leaving comments, regular expressions and user input alone.
it("keeps long dashes out of customer-facing copy", () => {
  const violations: string[] = [];
  const files = [
    "apps/core/src/services/onboarding.ts",
    "apps/core/src/voice/agentFiller.ts",
    "CHANGELOG.md",
    "apps/core/src/auth/mail.ts",
    "apps/core/src/auth/mailBrand.ts",
  ];
  for (const folder of ["packages/i18n/src", "apps/web/src", "apps/core/src/jobs"]) {
    for (const name of readdirSync(resolve(root, folder), { recursive: true, encoding: "utf8" })) {
      if (/\.(tsx?|json)$/.test(name) && !name.endsWith(".test.ts")) files.push(folder + "/" + name);
    }
  }
  for (const file of files) {
    const path = resolve(root, file);
    const text = readFileSync(path, "utf8");
    if (!longDash.test(text) && !/\\u201[34]/.test(text)) continue;
    if (!/\.tsx?$/.test(file)) {
      if (longDash.test(file.endsWith(".json") ? JSON.stringify(JSON.parse(text)) : text))
        violations.push(file);
      continue;
    }
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
    function inspect(node: ts.Node) {
      if (
        (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) &&
        longDash.test(node.text)
      ) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        violations.push(`${relative(root, path)}:${line + 1}`);
      }
      ts.forEachChild(node, inspect);
    }
    inspect(source);
  }
  expect(violations).toEqual([]);
});
