/** M6 controller: dashboard, parameterized report execution and export. */
import type { Request, Response } from 'express';
import * as ReportingService from '../services/ReportingService';
import * as ExportService from '../services/ExportService';
import * as PermissionService from '../services/PermissionService';
import { scopedTeams } from '../rules/TeamScopeRule';
import { currentUser, param } from '../api/session';

export function dashboard(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'dashboard:view');
  const exposure = ReportingService.runReport(user, 'portfolio-exposure');
  const concentration = ReportingService.concentration(user);
  res.json({
    teams: scopedTeams(user),
    exposure_totals: exposure.totals,
    top_groups: concentration.rows.slice(0, 5),
    // Freshness is disclosed so cached figures never masquerade as live (M6-14).
    freshness: { computed_at: exposure.generated_at, cached: false },
  });
}

export function run(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'report:run');
  const report = ReportingService.runReport(user, param(req, 'reportKey'), {
    as_of: req.body?.as_of,
    teams: req.body?.teams,
  });
  res.json(report);
}

export function exportReport(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'report:export');
  const report = ReportingService.runReport(user, param(req, 'reportKey'), {
    as_of: req.body?.as_of,
    teams: req.body?.teams,
  });

  const format = String(req.body?.format ?? 'excel');
  const rendered =
    format === 'pdf'
      ? ExportService.exportPdf(user, report)
      : format === 'powerpoint'
        ? ExportService.exportPowerpoint(user, report)
        : ExportService.exportExcel(user, report);

  res.json({ export: rendered, totals: report.totals });
}

export { exportReport as export };
