const express = require('express');
const { buildCrud } = require('../helpers');

const router = express.Router();

const crud = buildCrud({
  table: 'users',
  fields: ['name', 'email', 'role'],
  selectSql: 'SELECT * FROM users',
  orderBy: 'name ASC',
  hasUpdatedAt: false,
});

router.get('/', crud.list);
router.get('/:id', crud.get);
router.post('/', crud.create);
router.put('/:id', crud.update);
router.delete('/:id', crud.remove);

module.exports = router;
