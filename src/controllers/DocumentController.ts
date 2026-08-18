/** M3 controller: document library, upload and credit-memo publication. */
import type { Request, Response } from 'express';
import * as DocumentRepository from '../repositories/DocumentRepository';
import * as DocumentService from '../services/DocumentService';
import * as CreditMemoService from '../services/CreditMemoService';
import * as PermissionService from '../services/PermissionService';
import { currentUser, param } from '../api/session';

export function list(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'document:list');
  const documents = DocumentRepository.findScoped(user, param(req, 'id'), {
    doc_type: req.query.doc_type as string | undefined,
    latestOnly: req.query.latest === 'true',
  });
  res.json({ count: documents.length, documents });
}

export function upload(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'document:upload');
  const document = DocumentService.upload(
    user,
    { ...req.body, borrower_id: param(req, 'id') },
    Number(req.body.size_bytes ?? 1024),
  );
  res.status(201).json(document);
}

export function publish(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'memo:publish');
  const memo = CreditMemoService.publish(user, param(req, 'id'));
  res.json(memo);
}
