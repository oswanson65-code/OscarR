const express = require('express');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'products',
  fields: ['sku', 'name', 'category', 'form', 'dosage_mg', 'unit', 'unit_price', 'cost_price', 'ruo_only', 'reorder_threshold', 'description', 'coa_url', 'active'],
  selectSql: 'SELECT * FROM products',
  orderBy: 'name ASC',
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
