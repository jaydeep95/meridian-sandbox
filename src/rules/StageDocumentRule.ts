/** Mandatory document types per loan stage; only latest unexpired versions count (M3-03). */
import type { Document } from '../entities/Document';

const MANDATORY: Record<string, string[]> = {
  Onboarding: ['KYC Identification', 'Board Resolution'],
  Underwriting: ['Financial Statement', 'Tax Return'],
  Approval: ['Credit Memo'],
  Activation: ['Loan Agreement'],
  Servicing: [],
};

export function mandatoryTypesForStage(stage: string): string[] {
  return MANDATORY[stage] ?? [];
}

export function checklistCompleteness(
  stage: string,
  documents: Document[],
  today = new Date().toISOString().slice(0, 10),
): { complete: boolean; outstanding: string[]; pct: number } {
  const required = mandatoryTypesForStage(stage);
  if (required.length === 0) return { complete: true, outstanding: [], pct: 100 };

  const satisfied = new Set(
    documents
      .filter((d) => d.superseded === 0)
      .filter((d) => d.expiry_date === null || d.expiry_date >= today)
      .map((d) => d.doc_type),
  );

  const outstanding = required.filter((type) => !satisfied.has(type));
  return {
    complete: outstanding.length === 0,
    outstanding,
    pct: Math.round(((required.length - outstanding.length) / required.length) * 100),
  };
}
