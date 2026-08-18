/** M1 endpoints. Symbols match the api_endpoint nodes in the code graph. */
import { Router } from 'express';
import * as CustomerController from '../controllers/CustomerController';
import { findRelatedParties } from '../repositories/CustomerRepository';
import { currentUser, param } from './session';

export const router = Router();

/** GET /api/customers */
export const listCustomers = CustomerController.list;
/** POST /api/customers */
export const upsertCustomer = CustomerController.upsert;
/** POST /api/customers/:id/parties */
export const addRelatedParty = CustomerController.addParty;

router.get('/api/customers', listCustomers);
router.post('/api/customers', upsertCustomer);
router.post('/api/customers/:id/parties', addRelatedParty);

/**
 * Support endpoint (not a graph-declared api_endpoint node): the M1 detail screen
 * and its related-party graph need a read path for the party list.
 */
router.get('/api/customers/:id/parties', (req, res) => {
  currentUser(req);
  res.json({ parties: findRelatedParties(param(req, 'id')) });
});
