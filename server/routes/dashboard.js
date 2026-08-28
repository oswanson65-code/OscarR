const express = require('express');
const db = require('../db');
const dayjs = require('dayjs');
const { CONTACT_NAME_SQL } = require('../sql');

const router = express.Router();

router.get('/', (req, res) => {
  const today = dayjs().format('YYYY-MM-DD');
  const in30 = dayjs().add(30, 'day').format('YYYY-MM-DD');

  const revenue = db.prepare(`SELECT COALESCE(SUM(total), 0) AS total FROM orders WHERE payment_status = 'paid'`).get().total;
  const outstanding = db.prepare(`SELECT COALESCE(SUM(total), 0) AS total FROM orders WHERE payment_status IN ('unpaid', 'partial')`).get().total;
  const openOrders = db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE status IN ('pending', 'processing', 'shipped')`).get().c;
  const pipelineValue = db.prepare(`SELECT COALESCE(SUM(value), 0) AS total FROM deals WHERE stage NOT IN ('won', 'lost')`).get().total;
  const openDeals = db.prepare(`SELECT COUNT(*) AS c FROM deals WHERE stage NOT IN ('won', 'lost')`).get().c;
  const activeCustomers = db.prepare(`SELECT COUNT(*) AS c FROM contacts WHERE kind IN ('customer', 'wholesale', 'distributor') AND status = 'active'`).get().c;

  const lowStock = db.prepare(`
    SELECT products.id, products.name, products.reorder_threshold, COALESCE(SUM(inventory_batches.quantity), 0) AS on_hand
    FROM products
    LEFT JOIN inventory_batches ON inventory_batches.product_id = products.id AND inventory_batches.status = 'in_stock'
    WHERE products.active = 1
    GROUP BY products.id
    HAVING on_hand <= products.reorder_threshold
    ORDER BY on_hand ASC
  `).all();

  const expiringBatches = db.prepare(`
    SELECT inventory_batches.*, products.name AS product_name
    FROM inventory_batches
    LEFT JOIN products ON products.id = inventory_batches.product_id
    WHERE inventory_batches.expiration_date IS NOT NULL
      AND inventory_batches.expiration_date <= ?
      AND inventory_batches.status = 'in_stock'
    ORDER BY inventory_batches.expiration_date ASC
  `).all(in30);

  const expiringDocs = db.prepare(`
    SELECT * FROM compliance_docs
    WHERE expiration_date IS NOT NULL AND expiration_date <= ? AND status != 'expired'
    ORDER BY expiration_date ASC
  `).all(in30);

  const upcomingTasks = db.prepare(`
    SELECT tasks.*, ${CONTACT_NAME_SQL} AS contact_name
    FROM tasks LEFT JOIN contacts ON contacts.id = tasks.contact_id
    WHERE tasks.status NOT IN ('done', 'cancelled') AND (tasks.due_date IS NULL OR tasks.due_date <= ?)
    ORDER BY tasks.due_date ASC
    LIMIT 10
  `).all(in30);

  const recentOrders = db.prepare(`
    SELECT orders.*, ${CONTACT_NAME_SQL} AS contact_name
    FROM orders LEFT JOIN contacts ON contacts.id = orders.contact_id
    ORDER BY orders.created_at DESC LIMIT 8
  `).all();

  const topProducts = db.prepare(`
    SELECT products.name, SUM(order_items.quantity) AS units_sold, SUM(order_items.quantity * order_items.unit_price) AS revenue
    FROM order_items
    JOIN products ON products.id = order_items.product_id
    JOIN orders ON orders.id = order_items.order_id
    WHERE orders.status != 'cancelled'
    GROUP BY products.id
    ORDER BY revenue DESC
    LIMIT 5
  `).all();

  res.json({
    today,
    kpis: { revenue, outstanding, openOrders, pipelineValue, openDeals, activeCustomers },
    lowStock,
    expiringBatches,
    expiringDocs,
    upcomingTasks,
    recentOrders,
    topProducts,
  });
});

module.exports = router;
