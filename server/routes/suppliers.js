const express = require('express');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'suppliers',
  fields: ['name', 'contact_name', 'email', 'phone', 'address', 'country', 'rating', 'lead_time_days', 'notes'],
  selectSql: 'SELECT * FROM suppliers',
  orderBy: 'name ASC',
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
