/** M3 endpoints. */
import { Router } from 'express';
import * as DocumentController from '../controllers/DocumentController';
import { findMemo } from '../repositories/DocumentRepository';
import { saveDraft, renderToPdf } from '../services/CreditMemoService';
import { currentUser, param } from './session';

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

/**
 * Support endpoints (not graph-declared api_endpoint nodes): the M3 memo editor
 * needs read, draft-save and render paths alongside the declared publish endpoint.
 */
router.get('/api/facilities/:id/memo', (req, res) => {
  currentUser(req);
  res.json({ memo: findMemo(param(req, 'id')) ?? null });
});

router.post('/api/facilities/:id/memo', (req, res) => {
  const user = currentUser(req);
  const memo = saveDraft(
    user,
    param(req, 'id'),
    String(req.body.borrower_id ?? 'B-001'),
    String(req.body.body ?? ''),
  );
  res.json(memo);
});

router.get('/api/facilities/:id/memo/render', (req, res) => {
  const user = currentUser(req);
  res.json({ render: renderToPdf(user, param(req, 'id')) });
});
