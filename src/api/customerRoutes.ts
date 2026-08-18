/** M1 endpoints. Symbols match the api_endpoint nodes in the code graph. */
import { Router } from 'express';
import * as CustomerController from '../controllers/CustomerController';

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
