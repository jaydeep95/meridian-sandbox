/** M1 controller: asserts permissions, then delegates to CustomerService/KycService. */
import type { Request, Response } from 'express';
import * as CustomerRepository from '../repositories/CustomerRepository';
import * as CustomerService from '../services/CustomerService';
import * as KycService from '../services/KycService';
import * as PermissionService from '../services/PermissionService';
import { currentUser, param } from '../api/session';

export function list(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'customer:list');
  const borrowers = CustomerRepository.findScoped(user, {
    status: req.query.status as string | undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    offset: req.query.offset ? Number(req.query.offset) : undefined,
  });
  res.json({ count: borrowers.length, borrowers });
}

export function upsert(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'customer:create');
  const existing = req.body.id ? CustomerRepository.findById(user, req.body.id) : undefined;
  const borrower = existing
    ? CustomerService.updateBorrower(user, existing, req.body)
    : CustomerService.createBorrower(user, req.body);
  res.status(existing ? 200 : 201).json(borrower);
}

export function addParty(req: Request, res: Response): void {
  const user = currentUser(req);
  PermissionService.assert(user, 'party:add');
  const party = CustomerService.addRelatedParty(user, { ...req.body, borrower_id: param(req, 'id') });
  const kyc = KycService.evaluateCompleteness(param(req, 'id'));
  res.status(201).json({ party, kyc });
}
