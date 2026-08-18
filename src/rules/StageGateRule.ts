/**
 * Evaluates every module-owned gate guarding a workflow stage transition (M4-06).
 *
 * Each gate belongs to the module that owns the rule -- KYC to M1, documents to M3,
 * exposure to M2 -- which is why a change in any of those modules can block M4.
 */
export interface GateResult {
  gate: string;
  module: string;
  satisfied: boolean;
  detail: string;
}

export function evaluateGates(gates: GateResult[]): { passed: boolean; outstanding: GateResult[] } {
  const outstanding = gates.filter((g) => !g.satisfied);
  return { passed: outstanding.length === 0, outstanding };
}

export function outstandingGateItems(gates: GateResult[]): string[] {
  return gates.filter((g) => !g.satisfied).map((g) => `[${g.module}] ${g.gate}: ${g.detail}`);
}

/** Valid forward transitions. A backwards move must be explicit and audited. */
const ORDER = ['Onboarding', 'Underwriting', 'Approval', 'Activation', 'Servicing'];

export function nextStage(current: string): string | null {
  const index = ORDER.indexOf(current);
  return index >= 0 && index < ORDER.length - 1 ? ORDER[index + 1]! : null;
}

export function isForwardTransition(from: string, to: string): boolean {
  return ORDER.indexOf(to) === ORDER.indexOf(from) + 1;
}
