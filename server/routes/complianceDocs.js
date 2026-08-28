const express = require('express');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'compliance_docs',
  fields: ['related_type', 'related_id', 'doc_type', 'title', 'file_url', 'issued_date', 'expiration_date', 'status', 'notes'],
  selectSql: 'SELECT * FROM compliance_docs',
  orderBy: 'compliance_docs.expiration_date ASC',
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
