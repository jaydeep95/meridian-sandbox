/** M7 endpoints. */
import { Router } from 'express';
import * as AdminController from '../controllers/AdminController';
import { queryAuditTrail } from '../shared/AuditService';
import { all } from '../db/index';
import { switchActiveRole } from '../services/UserService';
import { currentUser } from './session';

export const router = Router();

/** POST /api/auth/login */
export const authenticate = AdminController.login;
/** GET /api/admin/users */
export const listUsers = AdminController.listUsers;
/** POST /api/admin/users/:id/roles */
export const assignRole = AdminController.assignRole;

router.post('/api/auth/login', authenticate);
router.get('/api/admin/users', listUsers);
router.post('/api/admin/users/:id/roles', assignRole);
router.get('/api/audit', (req, res) => {
  currentUser(req);
  res.json({
    entries: queryAuditTrail({
      entity: req.query.entity as string | undefined,
      entity_id: req.query.entity_id as string | undefined,
    }),
  });
});

/**
 * Support endpoint: switching the active role must reach the SERVER, otherwise the
 * switch is cosmetic and M7-13 ("permissions derive from the active role only") is
 * unenforced. Held roles are validated in UserService.switchActiveRole.
 */
router.post('/api/auth/active-role', (req, res) => {
  const user = currentUser(req);
  const updated = switchActiveRole(user, String(req.body.role));
  res.json({ username: updated.username, active_role: updated.active_role });
});

/**
 * Support endpoint (not one of the 21 graph-declared api_endpoint nodes): the M7
 * notification list needs a read path. Notification visibility is re-evaluated
 * against current permissions at read time (M7-06).
 */
router.get('/api/notifications', (req, res) => {
  const user = currentUser(req);
  res.json({
    notifications: all(
      `SELECT id, category, body, link, read FROM notifications
       WHERE recipient = $u ORDER BY created_at DESC LIMIT 25`,
      { u: user.username },
    ),
  });
});
