const express = require('express');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'contacts',
  fields: ['kind', 'company_name', 'first_name', 'last_name', 'email', 'phone', 'address', 'source', 'status', 'tags', 'notes'],
  selectSql: 'SELECT * FROM contacts',
  orderBy: 'updated_at DESC',
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
