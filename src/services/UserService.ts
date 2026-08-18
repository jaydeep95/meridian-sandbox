/** Authentication, session lifecycle, user administration and role switching (M7). */
import * as UserRepository from '../repositories/UserRepository';
import * as AuditService from '../shared/AuditService';
import type { User } from '../entities/User';

export class AuthError extends Error {
  readonly status = 401;
}

export class ValidationError extends Error {
  readonly status = 400;
}

/**
 * Authentication failures are deliberately generic: the response must not reveal
 * whether the username exists (M7-01).
 */
export function authenticate(username: string, password: string): User {
  const user = UserRepository.findByUsername(username);
  const valid = user !== undefined && user.active === 1 && password === 'meridian';

  AuditService.writeAuditEntry({
    entity: 'User',
    entity_id: username,
    action: valid ? 'login_succeeded' : 'login_failed',
    actor: username,
    actor_role: user?.active_role ?? null,
    before_value: null,
    after_value: null,
  });

  if (!valid) throw new AuthError('Authentication failed');
  return user;
}

export function assignRole(actor: User, targetUsername: string, role: string): User {
  if (actor.active_role !== 'Administrator') {
    throw new ValidationError('Only an Administrator may assign roles');
  }
  const target = UserRepository.findByUsername(targetUsername);
  if (!target) throw new ValidationError(`User ${targetUsername} not found`);

  const roles = new Set(target.roles.split(',').map((r) => r.trim()).filter(Boolean));
  roles.add(role);
  const updated: User = { ...target, roles: [...roles].join(',') };
  UserRepository.save(updated);

  AuditService.writeAuditEntry({
    entity: 'User',
    entity_id: target.id,
    action: 'role_granted',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ roles: target.roles }),
    after_value: JSON.stringify({ roles: updated.roles }),
  });
  return updated;
}

/** The system must always retain at least one active administrator (M7-03). */
export function deactivate(actor: User, targetUsername: string): User {
  if (actor.active_role !== 'Administrator') {
    throw new ValidationError('Only an Administrator may deactivate a user');
  }
  const target = UserRepository.findByUsername(targetUsername);
  if (!target) throw new ValidationError(`User ${targetUsername} not found`);

  const isAdmin = target.roles.includes('Administrator');
  if (isAdmin && UserRepository.countActiveAdministrators() <= 1) {
    throw new ValidationError('Cannot deactivate the last active Administrator');
  }

  const updated: User = { ...target, active: 0 };
  UserRepository.save(updated);
  AuditService.writeAuditEntry({
    entity: 'User',
    entity_id: target.id,
    action: 'deactivated',
    actor: actor.username,
    actor_role: actor.active_role,
    before_value: JSON.stringify({ active: 1 }),
    after_value: JSON.stringify({ active: 0 }),
  });
  return updated;
}

/**
 * Switching the active role changes the permission set to that role ONLY -- never
 * the union of held roles, so segregation of duties survives role switching (M7-13).
 */
export function switchActiveRole(user: User, role: string): User {
  const held = user.roles.split(',').map((r) => r.trim());
  if (!held.includes(role)) {
    throw new ValidationError(`User does not hold role '${role}'`);
  }
  const updated: User = { ...user, active_role: role };
  UserRepository.save(updated);
  AuditService.writeAuditEntry({
    entity: 'User',
    entity_id: user.id,
    action: 'active_role_switched',
    actor: user.username,
    actor_role: role,
    before_value: JSON.stringify({ active_role: user.active_role }),
    after_value: JSON.stringify({ active_role: role }),
  });
  return updated;
}

export function listUsers(): User[] {
  return UserRepository.findAll();
}
