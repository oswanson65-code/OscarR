const path = require('path');
const express = require('express');
const cors = require('cors');

require('./db'); // ensures schema is created before routes attach

const app = express();
app.use(cors());
app.use(express.json());

app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/deals', require('./routes/deals'));
app.use('/api/products', require('./routes/products'));
app.use('/api/suppliers', require('./routes/suppliers'));
app.use('/api/batches', require('./routes/batches'));
app.use('/api/purchase-orders', require('./routes/purchaseOrders'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/invoices', require('./routes/invoices'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/communications', require('./routes/communications'));
app.use('/api/compliance-docs', require('./routes/complianceDocs'));
app.use('/api/users', require('./routes/users'));
app.use('/api/dashboard', require('./routes/dashboard'));

app.use(express.static(path.join(__dirname, '..', 'public')));

// SPA fallback: any non-API GET serves the app shell so client-side routing works.
app.use((req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Peptide CRM running at http://localhost:${PORT}`);
});
