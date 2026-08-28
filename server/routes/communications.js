const express = require('express');
const { CONTACT_NAME_SQL } = require('../sql');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'communications',
  fields: ['contact_id', 'type', 'subject', 'body', 'direction', 'occurred_at', 'created_by'],
  selectSql: `SELECT communications.*, ${CONTACT_NAME_SQL} AS contact_name
              FROM communications LEFT JOIN contacts ON contacts.id = communications.contact_id`,
  orderBy: 'communications.occurred_at DESC',
  hasUpdatedAt: false,
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
