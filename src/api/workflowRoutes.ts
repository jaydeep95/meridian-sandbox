/** M4 endpoints, including both WF-ONBOARD terminal steps. */
import { Router } from 'express';
import * as WorkflowController from '../controllers/WorkflowController';
import { findById } from '../repositories/ApprovalRepository';
import { currentUser, param } from './session';

export const router = Router();

/** POST /api/applications/:id/submit */
export const submitApplication = WorkflowController.submit;
/** POST /api/approvals/:id/decision */
export const decideApproval = WorkflowController.decide;
/** POST /api/facilities/:id/activate */
export const activateFacility = WorkflowController.activate;

router.post('/api/applications/:id/submit', submitApplication);
router.post('/api/approvals/:id/decision', decideApproval);
router.post('/api/facilities/:id/activate', activateFacility);
router.get('/api/approvals', WorkflowController.queue);

/**
 * Support endpoint (not a graph-declared api_endpoint node): the onboarding wizard
 * needs to read the application's current stage and status.
 */
router.get('/api/applications/:id', (req, res) => {
  currentUser(req);
  const application = findById(param(req, 'id'));
  if (!application) {
    res.status(404).json({ error: 'Application not found' });
    return;
  }
  res.json({ application });
});
