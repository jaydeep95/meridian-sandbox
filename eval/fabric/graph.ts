/**
 * The context graph the fabric reasons over.
 *
 * Built from the SOURCE relationship layer plus the code edges -- imperfections
 * and all. A dropped mapping simply has no edge; a wrong mapping has a
 * confident-looking edge pointing at the wrong node. Reasoning past that is the
 * fabric's job.
 */
import type { SourceData } from './load';

export class ContextGraph {
  private readonly out = new Map<string, { to: string; rel: string; confidence: number }[]>();
  private readonly inb = new Map<string, { from: string; rel: string; confidence: number }[]>();

  constructor(private readonly data: SourceData) {
    for (const rel of data.relationships) {
      if (rel.status === 'superseded') continue;
      const outgoing = this.out.get(rel.from) ?? [];
      outgoing.push({ to: rel.to, rel: rel.rel, confidence: rel.confidence });
      this.out.set(rel.from, outgoing);

      const incoming = this.inb.get(rel.to) ?? [];
      incoming.push({ from: rel.from, rel: rel.rel, confidence: rel.confidence });
      this.inb.set(rel.to, incoming);
    }
  }

  outgoing(id: string, rel?: string) {
    return (this.out.get(id) ?? []).filter((edge) => !rel || edge.rel === rel);
  }

  incoming(id: string, rel?: string) {
    return (this.inb.get(id) ?? []).filter((edge) => !rel || edge.rel === rel);
  }

  /** Every node that transitively depends on a code node (reverse code closure). */
  dependentsOf(codeNodeId: string): Set<string> {
    const reverse = new Map<string, string[]>();
    for (const edge of this.data.codeEdges) {
      const list = reverse.get(edge.to) ?? [];
      list.push(edge.from);
      reverse.set(edge.to, list);
    }

    const seen = new Set<string>();
    const frontier = [codeNodeId];
    while (frontier.length > 0) {
      const current = frontier.pop()!;
      for (const dependent of reverse.get(current) ?? []) {
        if (!seen.has(dependent)) {
          seen.add(dependent);
          frontier.push(dependent);
        }
      }
    }
    return seen;
  }

  /** Modules touched by a code-change blast radius. */
  modulesImpactedBy(codeNodeId: string): string[] {
    const byId = new Map(this.data.codeNodes.map((node) => [node.id, node]));
    const modules = new Set<string>();
    for (const id of this.dependentsOf(codeNodeId)) {
      const node = byId.get(id);
      if (node && node.module !== 'shared') modules.add(node.module);
    }
    return [...modules].sort();
  }
}
