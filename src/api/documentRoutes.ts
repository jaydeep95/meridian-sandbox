/** M3 endpoints. */
import { Router } from 'express';
import * as DocumentController from '../controllers/DocumentController';

export const router = Router();

/** GET /api/customers/:id/documents */
export const listDocuments = DocumentController.list;
/** POST /api/customers/:id/documents */
export const uploadDocument = DocumentController.upload;
/** POST /api/facilities/:id/memo/publish */
export const publishMemo = DocumentController.publish;

router.get('/api/customers/:id/documents', listDocuments);
router.post('/api/customers/:id/documents', uploadDocument);
router.post('/api/facilities/:id/memo/publish', publishMemo);
