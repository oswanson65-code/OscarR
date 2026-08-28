const express = require('express');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'inventory_batches',
  fields: [
    'product_id', 'supplier_id', 'lot_number', 'quantity', 'cost_per_unit',
    'received_date', 'expiration_date', 'storage_location', 'storage_temp',
    'coa_file', 'status', 'notes',
  ],
  selectSql: `SELECT inventory_batches.*, products.name AS product_name, suppliers.name AS supplier_name
              FROM inventory_batches
              LEFT JOIN products ON products.id = inventory_batches.product_id
              LEFT JOIN suppliers ON suppliers.id = inventory_batches.supplier_id`,
  orderBy: 'inventory_batches.expiration_date ASC',
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
