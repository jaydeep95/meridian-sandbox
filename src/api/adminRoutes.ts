/** M7 endpoints. */
import { Router } from 'express';
import * as AdminController from '../controllers/AdminController';
import { queryAuditTrail } from '../shared/AuditService';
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
