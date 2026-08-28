const express = require('express');
const { CONTACT_NAME_SQL } = require('../sql');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'tasks',
  fields: ['title', 'description', 'due_date', 'priority', 'status', 'related_type', 'related_id', 'contact_id', 'assigned_to'],
  selectSql: `SELECT tasks.*, ${CONTACT_NAME_SQL} AS contact_name
              FROM tasks LEFT JOIN contacts ON contacts.id = tasks.contact_id`,
  orderBy: "CASE tasks.status WHEN 'done' THEN 1 ELSE 0 END, tasks.due_date ASC",
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
