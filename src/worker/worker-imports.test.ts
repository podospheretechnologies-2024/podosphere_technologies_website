import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const SRC = path.resolve(import.meta.dirname, '..');

function resolveModule(from: string, name: string): string | null {
  const base = name.startsWith('@/')
    ? path.join(SRC, name.slice(2))
    : name.startsWith('.')
      ? path.resolve(path.dirname(from), name)
      : null;
  if (!base) return null;
  const files = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end);
  return files.find((file) => /\.tsx?$/.test(file) && existsSync(file)) ?? null;
}

/** Modules a file loads when it runs; `import type` and type-only names load nothing. */
function importsOf(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  return source.statements.flatMap((node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const named = clause?.namedBindings;
      const onlyTypes =
        clause?.phaseModifier === ts.SyntaxKind.TypeKeyword ||
        (clause && !clause.name && named && ts.isNamedImports(named)
          ? named.elements.length > 0 && named.elements.every((element) => element.isTypeOnly)
          : false);
      return onlyTypes ? [] : [(node.moduleSpecifier as ts.StringLiteral).text];
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
      return [(node.moduleSpecifier as ts.StringLiteral).text];
    }
    return [];
  });
}

// The worker runs outside Next.js, where the icon library stops the whole process at start.
it('the background worker does not load the icon library', () => {
  const entry = path.join(SRC, 'worker/index.ts');
  const loadedBy = new Map<string, string | null>([[entry, null]]);
  const found: string[] = [];
  // A Map keeps growing while it is walked, so this visits every reachable file once.
  for (const file of loadedBy.keys()) {
    for (const name of importsOf(file)) {
      if (name === 'lucide-react' || name.startsWith('lucide-react/')) {
        const chain: string[] = [];
        for (let at: string | null = file; at; at = loadedBy.get(at) ?? null) {
          chain.unshift(path.relative(SRC, at));
        }
        found.push(chain.join(' > '));
      }
      const next = resolveModule(file, name);
      if (next && !loadedBy.has(next)) loadedBy.set(next, file);
    }
  }
  expect(loadedBy.size).toBeGreaterThan(100);
  expect(found).toEqual([]);
});
