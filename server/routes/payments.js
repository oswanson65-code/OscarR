const express = require('express');
const { CONTACT_NAME_SQL } = require('../sql');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'payments',
  fields: ['invoice_id', 'order_id', 'contact_id', 'amount', 'method', 'reference', 'paid_date', 'notes'],
  selectSql: `SELECT payments.*, ${CONTACT_NAME_SQL} AS contact_name
              FROM payments LEFT JOIN contacts ON contacts.id = payments.contact_id`,
  orderBy: 'payments.paid_date DESC',
  hasUpdatedAt: false,
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
