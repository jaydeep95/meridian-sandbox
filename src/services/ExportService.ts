/**
 * Report export in three formats with self-describing parameter headers (M6-04).
 *
 * The header records the parameters and run timestamp so the exported file can be
 * reconciled against the on-screen figures it came from.
 */
import * as AuditService from '../shared/AuditService';
import { renderExcel, renderPdf, renderPowerpoint } from '../external/DocRenderClient';
import type { RenderedDocument } from '../external/DocRenderClient';
import type { ReportResult } from './ReportingService';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

/** Reports beyond this many rows must be narrowed rather than silently truncated. */
const EXPORT_ROW_LIMIT = 5000;

function header(report: ReportResult): string {
  return [
    `Report: ${report.report_key}`,
    `Generated: ${report.generated_at}`,
    `Parameters: ${JSON.stringify(report.parameters)}`,
    `Totals: ${JSON.stringify(report.totals)}`,
  ].join('\n');
}

function body(report: ReportResult): string {
  if (report.rows.length > EXPORT_ROW_LIMIT) {
    throw new ValidationError(
      `Report returns ${report.rows.length} rows, above the ${EXPORT_ROW_LIMIT} export limit; narrow the parameters`,
    );
  }
  return `${header(report)}\n\n${report.rows.map((r) => JSON.stringify(r)).join('\n')}`;
}

function record(actor: User, report: ReportResult, rendered: RenderedDocument): RenderedDocument {
  AuditService.writeAuditEntry({
    entity: 'Report',
    entity_id: report.report_key,
    action: 'exported',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: null,
    after_value: JSON.stringify({ format: rendered.format, bytes: rendered.bytes }),
  });
  return rendered;
}

export function exportPdf(actor: User, report: ReportResult): RenderedDocument {
  return record(actor, report, renderPdf(report.report_key, body(report)));
}

export function exportExcel(actor: User, report: ReportResult): RenderedDocument {
  return record(actor, report, renderExcel(report.report_key, body(report)));
}

export function exportPowerpoint(actor: User, report: ReportResult): RenderedDocument {
  return record(actor, report, renderPowerpoint(report.report_key, body(report)));
}

export { EXPORT_ROW_LIMIT };
