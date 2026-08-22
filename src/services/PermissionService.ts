/**
 * Permission matrix evaluation and administration (M7-04).
 *
 * The matrix is data, not code, so a policy change takes effect on the next request
 * without a deployment. Permissions derive from the ACTIVE role only.
 */
import * as UserRepository from '../repositories/UserRepository';
import * as AuditService from '../shared/AuditService';
import type { User } from '../entities/User';

export class ValidationError extends Error {
  readonly status = 400;
}

/** role -> actions the role may perform. Mutable at runtime via updateMatrix. */
const MATRIX: Record<string, Set<string>> = {
  RelationshipManager: new Set([
    'customer:list', 'customer:create', 'customer:update', 'party:add',
    'facility:list', 'document:list', 'document:upload', 'application:submit',
  ]),
  CreditAnalyst: new Set([
    'customer:list', 'facility:list', 'facility:create', 'document:list',
    'document:upload', 'memo:draft', 'memo:publish', 'covenant:list', 'covenant:test',
    'covenant:define',
  ]),
  Underwriter: new Set([
    'customer:list', 'facility:list', 'document:list', 'memo:publish',
    'approval:decide', 'application:submit',
  ]),
  OperationsOfficer: new Set([
    'customer:list', 'facility:list', 'facility:activate', 'document:list', 'document:upload',
  ]),
  ComplianceOfficer: new Set(['customer:list', 'document:list', 'document:download', 'audit:search']),
  PortfolioManager: new Set([
    'customer:list', 'facility:list', 'report:run', 'report:export', 'covenant:list', 'dashboard:view',
  ]),
  RiskOfficer: new Set([
    'customer:list', 'facility:list', 'approval:decide', 'limit:approve',
    'breach:waive', 'covenant:list', 'report:run',
  ]),
  Administrator: new Set([
    'admin:users', 'admin:roles', 'admin:matrix', 'audit:search', 'customer:list', 'report:run',
  ]),
};

export function evaluate(user: Pick<User, 'active_role'>, action: string): boolean {
  return MATRIX[user.active_role]?.has(action) ?? false;
}

export function assert(user: Pick<User, 'active_role' | 'username'>, action: string): void {
  if (!evaluate(user, action)) {
    const error = new Error(
      `Role '${user.active_role}' may not perform '${action}'`,
    ) as Error & { status: number };
    error.status = 403;
    throw error;
  }
}

/** Changes take effect on the next request, without requiring re-login (M7-04). */
export function updateMatrix(actor: User, role: string, action: string, granted: boolean): void {
  if (actor.active_role !== 'Administrator') {
    throw new ValidationError('Only an Administrator may change the permission matrix');
  }
  const before = MATRIX[role]?.has(action) ?? false;
  MATRIX[role] ??= new Set<string>();
  if (granted) MATRIX[role]!.add(action);
  else MATRIX[role]!.delete(action);

  AuditService.writeAuditEntry({
    entity: 'PermissionMatrix',
    entity_id: `${role}:${action}`,
    action: 'matrix_changed',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ granted: before }),
    after_value: JSON.stringify({ granted }),
  });
}

export function permittedTeams(username: string): string[] {
  return UserRepository.findPermissions(username)?.teams ?? [];
}

export function matrixFor(role: string): string[] {
  return [...(MATRIX[role] ?? new Set<string>())].sort();
}
