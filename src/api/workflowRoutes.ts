/** M4 endpoints, including both WF-ONBOARD terminal steps. */
import { Router } from 'express';
import * as WorkflowController from '../controllers/WorkflowController';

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
