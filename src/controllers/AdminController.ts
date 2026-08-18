/** M7 controller: authentication, user administration and role assignment. */
import type { Request, Response } from 'express';
import * as UserService from '../services/UserService';
import * as PermissionService from '../services/PermissionService';
import { currentUser, issueSession, param } from '../api/session';

export function login(req: Request, res: Response): void {
  const user = UserService.authenticate(String(req.body.username), String(req.body.password));
  res.json({ token: issueSession(user), user: { username: user.username, active_role: user.active_role } });
}

export function listUsers(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'admin:users');
  res.json({ users: UserService.listUsers() });
}

export function assignRole(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'admin:roles');
  const updated = UserService.assignRole(user, param(req, 'id'), String(req.body.role));
  res.json(updated);
}
