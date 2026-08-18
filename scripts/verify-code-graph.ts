/**
 * Verify the code on disk matches data/git/code_nodes.json.
 *
 * The qa-sandbox contract for Phase 2 is that the emitted code graph describes REAL
 * code: every backend node must exist at its declared path and export its declared
 * symbols. If they drift, the fix is to regenerate the graph from the code (or fix
 * the code) -- never to quietly let the graph lie, because the whole sandbox is
 * validated on the assumption that the graph is true.
 *
 * Frontend nodes (page, ui_component) are reported as pending: they are Phase 3.
 *
 *   pnpm verify:graph
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

interface CodeNode {
  id: string;
  type: string;
  module: string;
  path: string;
  symbol: string;
  exports: string[];
}

interface CodeEdge {
  from: string;
  to: string;
  edge_type: string;
}

const ROOT = process.cwd();
const BACKEND_TYPES = new Set([
  'api_endpoint', 'controller', 'service', 'business_rule',
  'repository', 'db_entity', 'shared_service', 'external_client', 'util',
]);
const FRONTEND_TYPES = new Set(['page', 'ui_component']);

function declaredExports(source: string): Set<string> {
  const found = new Set<string>();

  // export function|const|class|interface|type|enum NAME
  for (const match of source.matchAll(
    /export\s+(?:async\s+)?(?:function|const|let|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g,
  )) {
    found.add(match[1]!);
  }

  // export { a, b as c }
  for (const match of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const clause of match[1]!.split(',')) {
      const parts = clause.trim().split(/\s+as\s+/);
      const name = (parts[1] ?? parts[0] ?? '').trim();
      if (name) found.add(name);
    }
  }

  return found;
}

function main(): void {
  const nodes: CodeNode[] = JSON.parse(
    readFileSync(resolve(ROOT, 'data/git/code_nodes.json'), 'utf8'),
  );
  const edges: CodeEdge[] = JSON.parse(
    readFileSync(resolve(ROOT, 'data/git/code_edges.json'), 'utf8'),
  );

  const errors: string[] = [];
  const pending: string[] = [];
  let verifiedNodes = 0;
  let verifiedExports = 0;

  const sourceCache = new Map<string, string | null>();
  function read(path: string): string | null {
    if (!sourceCache.has(path)) {
      const full = resolve(ROOT, path);
      sourceCache.set(path, existsSync(full) ? readFileSync(full, 'utf8') : null);
    }
    return sourceCache.get(path)!;
  }

  for (const node of nodes) {
    if (FRONTEND_TYPES.has(node.type)) {
      pending.push(`${node.type} ${node.symbol} (${node.path})`);
      continue;
    }
    if (!BACKEND_TYPES.has(node.type)) continue;

    const source = read(node.path);
    if (source === null) {
      errors.push(`MISSING FILE  ${node.path} (declared by ${node.id})`);
      continue;
    }

    const exported = declaredExports(source);
    const missing = node.exports.filter((name) => !exported.has(name));
    if (missing.length > 0) {
      errors.push(
        `MISSING EXPORT  ${node.path} does not export ${missing.join(', ')} (declared by ${node.id})`,
      );
    }
    verifiedNodes += 1;
    verifiedExports += node.exports.length - missing.length;
  }

  // Every edge must join two nodes that exist in the graph.
  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const edge of edges) {
    if (!nodeIds.has(edge.from)) errors.push(`DANGLING EDGE  from ${edge.from}`);
    if (!nodeIds.has(edge.to)) errors.push(`DANGLING EDGE  to ${edge.to}`);
  }

  const byType = new Map<string, number>();
  for (const node of nodes) {
    if (BACKEND_TYPES.has(node.type)) byType.set(node.type, (byType.get(node.type) ?? 0) + 1);
  }

  console.log('='.repeat(68));
  console.log('MERIDIAN -- CODE GRAPH VERIFICATION (Phase 2 backend)');
  console.log('='.repeat(68));
  console.log(`graph nodes total       ${nodes.length}`);
  console.log(`backend nodes verified  ${verifiedNodes}`);
  console.log(`exported symbols found  ${verifiedExports}`);
  console.log(`code edges checked      ${edges.length}`);
  console.log(`frontend nodes pending  ${pending.length} (Phase 3)`);
  console.log('\nbackend nodes by type:');
  for (const [type, count] of [...byType.entries()].sort()) {
    console.log(`  ${type.padEnd(18)}${count}`);
  }

  if (errors.length > 0) {
    console.log(`\nFAILED -- ${errors.length} drift(s) between the graph and the code:`);
    for (const error of errors.slice(0, 40)) console.log(`  - ${error}`);
    process.exit(1);
  }

  console.log('\nPASS -- every backend node in the code graph exists on disk and exports');
  console.log('        the symbols the graph declares. No dangling edges.');
}

main();
