const express = require('express');
const { CONTACT_NAME_SQL } = require('../sql');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'deals',
  fields: ['contact_id', 'title', 'stage', 'value', 'expected_close_date', 'notes'],
  selectSql: `SELECT deals.*, ${CONTACT_NAME_SQL} AS contact_name
              FROM deals LEFT JOIN contacts ON contacts.id = deals.contact_id`,
  orderBy: 'deals.updated_at DESC',
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
