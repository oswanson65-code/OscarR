const express = require('express');
const { CONTACT_NAME_SQL } = require('../sql');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'invoices',
  fields: ['invoice_number', 'order_id', 'contact_id', 'issue_date', 'due_date', 'status', 'amount', 'notes'],
  selectSql: `SELECT invoices.*, ${CONTACT_NAME_SQL} AS contact_name, orders.order_number
              FROM invoices
              LEFT JOIN contacts ON contacts.id = invoices.contact_id
              LEFT JOIN orders ON orders.id = invoices.order_id`,
  orderBy: 'invoices.due_date ASC',
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
