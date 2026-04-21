const express = require('express');
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');

// ── App Setup ────────────────────────────────────────────────
const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'oms.db');

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── Database Setup ───────────────────────────────────────────
let db;

async function initDB() {
  // locateFile ensures sql.js finds its .wasm binary on cloud platforms
  const SQL = await initSqlJs({
    locateFile: file => `${__dirname}/node_modules/sql.js/dist/${file}`
  });

  // Load existing database or create new
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA foreign_keys = ON');

  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code           TEXT    NOT NULL UNIQUE,
      customer_name        TEXT    NOT NULL,
      customer_alias       TEXT,
      phone_number         TEXT,
      address              TEXT,
      district             TEXT,
      city                 TEXT,
      province             TEXT,
      total_product_amount INTEGER DEFAULT 0,
      shipping_cost        INTEGER DEFAULT 0,
      total_payment        INTEGER DEFAULT 0,
      total_items          INTEGER DEFAULT 0,
      created_at           TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS order_items (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id     INTEGER NOT NULL,
      brand        TEXT    NOT NULL DEFAULT 'Unknown',
      product_name TEXT    NOT NULL,
      quantity     INTEGER NOT NULL DEFAULT 1,
      price        INTEGER NOT NULL DEFAULT 0,
      subtotal     INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    )
  `);

  // ── Migrations (backward compatible) ──────────────────────
  // Add price/subtotal columns to order_items if missing
  try {
    db.run('ALTER TABLE order_items ADD COLUMN price INTEGER NOT NULL DEFAULT 0');
  } catch (e) { /* column already exists */ }
  try {
    db.run('ALTER TABLE order_items ADD COLUMN subtotal INTEGER NOT NULL DEFAULT 0');
  } catch (e) { /* column already exists */ }
  // Add total_revenue column to orders if missing
  try {
    db.run('ALTER TABLE orders ADD COLUMN total_revenue INTEGER NOT NULL DEFAULT 0');
  } catch (e) { /* column already exists */ }

  saveDB();
  console.log('📦 Database initialized.');
}

// Persist database to file
function saveDB() {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(DB_PATH, buffer);
}

// Helper: run query and get all results as array of objects
function dbAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

// Helper: run query and get first result as object
function dbGet(sql, params = []) {
  const results = dbAll(sql, params);
  return results.length > 0 ? results[0] : null;
}

// Helper: run a write query
function dbRun(sql, params = []) {
  db.run(sql, params);
}

// ── Helper: Generate Order Code ──────────────────────────────
function generateOrderCode() {
  const now = new Date();
  const datePart = now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0');

  const prefix = `ORD-${datePart}-`;
  const row = dbGet(`SELECT COUNT(*) as cnt FROM orders WHERE order_code LIKE ?`, [prefix + '%']);
  const seq = (row ? row.cnt : 0) + 1;
  return prefix + String(seq).padStart(4, '0');
}

// ── WhatsApp Message Parser ──────────────────────────────────
function parseWhatsAppMessage(rawText) {
  const warnings = [];
  const errors = [];

  // Normalize text
  let text = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const lines = text.split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);

  // ── Customer Parsing ─────────────────────────────────────
  let customer_name = '';
  let customer_alias = '';
  let phone_number = '';
  let address = '';
  let district = '';
  let city = '';
  let province = '';

  // Transaction
  let total_product_amount = 0;
  let shipping_cost = 0;
  let total_payment = 0;

  // Products
  const items = [];
  let currentBrand = '';

  // Helper: parse Indonesian number format (5.001.900 → 5001900)
  function parseIDNumber(str) {
    if (!str) return 0;
    let cleaned = str.replace(/\./g, '');
    cleaned = cleaned.replace(/,/g, '.');
    const num = parseInt(cleaned, 10);
    return isNaN(num) ? 0 : num;
  }

  // Helper: extract value after colon
  function extractValue(line) {
    const idx = line.indexOf(':');
    if (idx === -1) return line.trim();
    return line.substring(idx + 1).trim();
  }

  // Helper: check if line matches a key (case-insensitive)
  function matchesKey(line, keys) {
    const lower = line.toLowerCase().replace(/\s+/g, ' ').trim();
    for (const key of keys) {
      if (lower.startsWith(key.toLowerCase())) return true;
    }
    return false;
  }

  let inProductSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase().replace(/\s+/g, ' ').trim();

    // ── Customer Name ────────────────────────────────────
    if (matchesKey(line, ['nama :', 'nama:', 'nama  :'])) {
      const val = extractValue(line);
      const aliasMatch = val.match(/\(([^)]+)\)/);
      if (aliasMatch) {
        customer_alias = aliasMatch[1].trim();
        customer_name = val.replace(/\([^)]*\)/, '').trim();
      } else {
        customer_name = val;
      }
      continue;
    }

    // ── Phone ────────────────────────────────────────────
    if (matchesKey(line, ['no hp :', 'no hp:', 'nohp:', 'no hp  :', 'no. hp:', 'no.hp:', 'telepon:', 'telp:', 'hp:', 'no telp:', 'whatsapp:', 'wa:'])) {
      phone_number = extractValue(line).replace(/[^0-9+\-]/g, '');
      continue;
    }

    // ── Address ──────────────────────────────────────────
    if (matchesKey(line, ['alamat :', 'alamat:', 'alamat  :'])) {
      address = extractValue(line);
      continue;
    }

    // ── District (Kec) ───────────────────────────────────
    if (matchesKey(line, ['kec:', 'kec :', 'kecamatan:', 'kecamatan :'])) {
      district = extractValue(line);
      continue;
    }

    // ── City (Kab) ───────────────────────────────────────
    if (matchesKey(line, ['kab:', 'kab :', 'kabupaten:', 'kabupaten :', 'kota:', 'kota :'])) {
      city = extractValue(line);
      continue;
    }

    // ── Province ─────────────────────────────────────────
    if (matchesKey(line, ['propinsi:', 'propinsi :', 'provinsi:', 'provinsi :', 'prov:', 'prov :'])) {
      province = extractValue(line);
      continue;
    }

    // ── Total Product Amount ─────────────────────────────
    if (matchesKey(line, ['total bayar produk :', 'total bayar produk:', 'total produk:', 'total produk :', 'total bayar:'])) {
      total_product_amount = parseIDNumber(extractValue(line));
      continue;
    }

    // ── Shipping Cost ────────────────────────────────────
    if (matchesKey(line, ['ongkir :', 'ongkir:', 'ongkos kirim:', 'ongkos kirim :'])) {
      shipping_cost = parseIDNumber(extractValue(line));
      continue;
    }

    // ── Total Payment ────────────────────────────────────
    if (matchesKey(line, ['transfer:', 'transfer :', 'total transfer:', 'total transfer :', 'total bayar :', 'total:'])) {
      if (lower.includes('produk')) continue;
      total_payment = parseIDNumber(extractValue(line));
      continue;
    }

    // ── Brand Detection ──────────────────────────────────
    if (matchesKey(line, ['brand:', 'brand :', 'merek:', 'merek :'])) {
      currentBrand = extractValue(line);
      inProductSection = true;
      continue;
    }

    // ── Product Parsing ──────────────────────────────────
    if (inProductSection || (i > 3 && !matchesKey(line, ['nama', 'alamat', 'kec', 'kab', 'propinsi', 'provinsi', 'no hp', 'total', 'ongkir', 'transfer', 'brand']))) {
      const product = parseProductLine(line);
      if (product) {
        product.brand = currentBrand || 'Unknown';
        items.push(product);
        inProductSection = true;
      } else if (inProductSection) {
        warnings.push(`Could not parse product line: "${line}"`);
      }
    }
  }

  // Validation
  if (!customer_name) {
    errors.push('Customer name is required (Nama field not found).');
  }
  if (items.length === 0) {
    errors.push('At least 1 product item is required.');
  }

  const total_items = items.reduce((sum, item) => sum + item.quantity, 0);
  const total_revenue = items.reduce((sum, item) => sum + (item.subtotal || 0), 0);

  return {
    customer: { customer_name, customer_alias, phone_number, address, district, city, province },
    transaction: { total_product_amount, shipping_cost, total_payment },
    items,
    total_items,
    total_revenue,
    warnings,
    errors
  };
}

// ── Product Line Parser ──────────────────────────────────────
function parseProductLine(line) {
  if (!line || line.length < 2) return null;

  const lower = line.toLowerCase();
  if (lower.startsWith('nama') || lower.startsWith('alamat') ||
      lower.startsWith('kec') || lower.startsWith('kab') ||
      lower.startsWith('prop') || lower.startsWith('prov') ||
      lower.startsWith('no ') || lower.startsWith('total') ||
      lower.startsWith('ongkir') || lower.startsWith('transfer') ||
      lower.startsWith('brand') || lower.startsWith('merek')) {
    return null;
  }

  // Helper: clean price string (38.500 → 38500, 50000 → 50000)
  function cleanPrice(str) {
    if (!str) return 0;
    const cleaned = str.replace(/\./g, '').replace(/,/g, '').trim();
    const num = parseInt(cleaned, 10);
    return isNaN(num) ? 0 : num;
  }

  // Pattern 1A: "Product Name x Quantity x Price" (NEW — with price)
  const xPricePattern = /^(.+?)\s*[xX×]\s*(\d+)\s*[xX×]\s*([\d\.]+)\s*$/;
  let match = line.match(xPricePattern);
  if (match) {
    const productName = match[1].trim();
    const quantity = parseInt(match[2], 10);
    const price = cleanPrice(match[3]);
    if (productName && quantity > 0) {
      return { product_name: productName, quantity, price, subtotal: quantity * price };
    }
  }

  // Pattern 1B: "Product Name x Quantity" (without price)
  const xPattern = /^(.+?)\s*[xX×]\s*(\d+)\s*$/;
  match = line.match(xPattern);
  if (match) {
    const productName = match[1].trim();
    const quantity = parseInt(match[2], 10);
    if (productName && quantity > 0) {
      return { product_name: productName, quantity, price: 0, subtotal: 0 };
    }
  }

  // Pattern 2: "Quantity pcs/buah Product Name"
  const pcsPattern = /^(\d+)\s*(?:pcs|buah|pc|bh|btl|botol|box|bks|bungkus|tube|sachet|sct)\s+(.+)$/i;
  match = line.match(pcsPattern);
  if (match) {
    const quantity = parseInt(match[1], 10);
    const productName = match[2].trim();
    if (productName && quantity > 0) {
      return { product_name: productName, quantity, price: 0, subtotal: 0 };
    }
  }

  // Pattern 3: "Quantity Product Name" (number at start)
  const numFirstPattern = /^(\d+)\s+(.+)$/;
  match = line.match(numFirstPattern);
  if (match) {
    const quantity = parseInt(match[1], 10);
    const productName = match[2].trim();
    if (productName && quantity > 0 && quantity < 10000) {
      return { product_name: productName, quantity, price: 0, subtotal: 0 };
    }
  }

  return null;
}

// ══════════════════════════════════════════════════════════════
//  API ROUTES
// ══════════════════════════════════════════════════════════════

// ── Parse WhatsApp Message (Preview) ─────────────────────────
app.post('/api/parse', (req, res) => {
  try {
    const { message } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }
    const parsed = parseWhatsAppMessage(message);
    res.json(parsed);
  } catch (err) {
    console.error('Parse error:', err);
    res.status(500).json({ error: 'Failed to parse message.' });
  }
});

// ── Save Order (Confirm) ────────────────────────────────────
app.post('/api/orders', (req, res) => {
  try {
    const { customer, transaction, items } = req.body;

    if (!customer || !customer.customer_name || !customer.customer_name.trim()) {
      return res.status(400).json({ error: 'Customer name is required.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'At least one product item is required.' });
    }

    for (const item of items) {
      if (!item.product_name || !item.product_name.trim()) {
        return res.status(400).json({ error: 'Each item must have a product name.' });
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        return res.status(400).json({ error: `Invalid quantity for "${item.product_name}".` });
      }
    }

    const orderCode = generateOrderCode();
    const totalItems = items.reduce((sum, i) => sum + i.quantity, 0);

    // Begin transaction
    dbRun('BEGIN TRANSACTION');

    try {
      const totalRevenue = items.reduce((sum, i) => sum + (i.subtotal || 0), 0);

      dbRun(`
        INSERT INTO orders (order_code, customer_name, customer_alias, phone_number,
          address, district, city, province,
          total_product_amount, shipping_cost, total_payment, total_items, total_revenue)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        orderCode,
        customer.customer_name.trim(),
        customer.customer_alias || null,
        customer.phone_number || null,
        customer.address || null,
        customer.district || null,
        customer.city || null,
        customer.province || null,
        transaction?.total_product_amount || 0,
        transaction?.shipping_cost || 0,
        transaction?.total_payment || 0,
        totalItems,
        totalRevenue
      ]);

      const orderRow = dbGet('SELECT last_insert_rowid() as id');
      const orderId = orderRow.id;

      for (const item of items) {
        dbRun(`
          INSERT INTO order_items (order_id, brand, product_name, quantity, price, subtotal)
          VALUES (?, ?, ?, ?, ?, ?)
        `, [
          orderId,
          item.brand || 'Unknown',
          item.product_name.trim(),
          item.quantity,
          item.price || 0,
          item.subtotal || 0
        ]);
      }

      dbRun('COMMIT');
      saveDB();

      res.status(201).json({
        message: 'Order saved successfully!',
        orderId,
        orderCode,
        totalItems,
        totalRevenue
      });
    } catch (innerErr) {
      dbRun('ROLLBACK');
      throw innerErr;
    }
  } catch (err) {
    console.error('Error creating order:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// ── List Orders (with search) ────────────────────────────────
app.get('/api/orders', (req, res) => {
  try {
    const { search, page = 1, limit = 50 } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * parseInt(limit);

    let query = `
      SELECT id, order_code, customer_name, customer_alias, phone_number,
             address, district, city, province,
             total_product_amount, shipping_cost, total_payment, total_items,
             total_revenue, created_at
      FROM orders
    `;
    let countQuery = 'SELECT COUNT(*) as total FROM orders';
    const params = [];
    const countParams = [];

    if (search && search.trim()) {
      const searchTerm = `%${search.trim()}%`;
      const whereClause = ` WHERE customer_name LIKE ? OR order_code LIKE ? OR customer_alias LIKE ? OR phone_number LIKE ?`;
      query += whereClause;
      countQuery += whereClause;
      params.push(searchTerm, searchTerm, searchTerm, searchTerm);
      countParams.push(searchTerm, searchTerm, searchTerm, searchTerm);
    }

    query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), offset);

    const orders = dbAll(query, params);
    const totalRow = dbGet(countQuery, countParams);

    res.json({ orders, total: totalRow ? totalRow.total : 0, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error('Error fetching orders:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// ── Get Order Detail ─────────────────────────────────────────
app.get('/api/orders/:id', (req, res) => {
  try {
    const order = dbGet('SELECT * FROM orders WHERE id = ?', [parseInt(req.params.id)]);
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    const items = dbAll('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [parseInt(req.params.id)]);
    res.json({ order, items });
  } catch (err) {
    console.error('Error fetching order detail:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// ── Delete Order ─────────────────────────────────────────────
app.delete('/api/orders/:id', (req, res) => {
  try {
    // Delete items first (foreign key)
    dbRun('DELETE FROM order_items WHERE order_id = ?', [parseInt(req.params.id)]);
    dbRun('DELETE FROM orders WHERE id = ?', [parseInt(req.params.id)]);
    saveDB();
    res.json({ message: 'Order deleted successfully.' });
  } catch (err) {
    console.error('Error deleting order:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// ── Export Orders CSV ────────────────────────────────────────
function handleExportOrders(req, res) {
  try {
    // ── Date filter logic ────────────────────────────────
    let { start_date, end_date } = req.query;

    // Default to today if neither date is provided
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    if (!start_date && !end_date) {
      start_date = today;
      end_date   = today;
    } else if (start_date && !end_date) {
      end_date = start_date; // single-day filter
    } else if (!start_date && end_date) {
      start_date = end_date; // single-day filter
    }

    const rows = dbAll(`
      SELECT id, order_code, customer_name, customer_alias, phone_number,
             address, district, city, province,
             total_product_amount, shipping_cost, total_payment, total_items,
             total_revenue, created_at
      FROM orders
      WHERE DATE(created_at) BETWEEN ? AND ?
      ORDER BY id DESC
    `, [start_date, end_date]);

    const BOM = '\uFEFF';
    const header = 'Order Code,Customer Name,Alias,Phone,Address,District,City,Province,Product Amount,Shipping,Total Payment,Total Items,Total Revenue,Date';

    const csvRows = rows.map(r => {
      return [
        r.order_code,
        `"${(r.customer_name || '').replace(/"/g, '""')}"`,
        `"${(r.customer_alias || '').replace(/"/g, '""')}"`,
        r.phone_number || '',
        `"${(r.address || '').replace(/"/g, '""')}"`,
        `"${(r.district || '').replace(/"/g, '""')}"`,
        `"${(r.city || '').replace(/"/g, '""')}"`,
        `"${(r.province || '').replace(/"/g, '""')}"`,
        r.total_product_amount,
        r.shipping_cost,
        r.total_payment,
        r.total_items,
        r.total_revenue || 0,
        r.created_at
      ].join(',');
    });

    const label = start_date === end_date ? start_date : `${start_date}_to_${end_date}`;
    const filename = `orders_${label}.csv`;

    const csv = csvRows.length > 0
      ? BOM + header + '\n' + csvRows.join('\n')
      : BOM + header + '\n';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(csv);
  } catch (err) {
    console.error('Export orders error:', err);
    res.status(500).json({ error: 'Failed to export orders. Please try again later.' });
  }
}
app.get('/export/orders', handleExportOrders);
app.get('/export/orders.csv', handleExportOrders);
app.get('/api/export/orders', handleExportOrders);

// ── Export Order Items CSV ───────────────────────────────────
function handleExportItems(req, res) {
  try {
    // ── Date filter logic ────────────────────────────────
    let { start_date, end_date } = req.query;

    const today = new Date().toISOString().slice(0, 10);
    if (!start_date && !end_date) {
      start_date = today;
      end_date   = today;
    } else if (start_date && !end_date) {
      end_date = start_date;
    } else if (!start_date && end_date) {
      start_date = end_date;
    }

    const rows = dbAll(`
      SELECT o.order_code, o.customer_name,
             oi.brand, oi.product_name, oi.quantity, oi.price, oi.subtotal, oi.created_at
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE DATE(o.created_at) BETWEEN ? AND ?
      ORDER BY o.id DESC, oi.id
    `, [start_date, end_date]);

    const BOM = '\uFEFF';
    const header = 'Order Code,Customer Name,Brand,Product Name,Quantity,Price,Subtotal,Date';

    const csvRows = rows.map(r => {
      return [
        r.order_code,
        `"${(r.customer_name || '').replace(/"/g, '""')}"`,
        `"${(r.brand || '').replace(/"/g, '""')}"`,
        `"${(r.product_name || '').replace(/"/g, '""')}"`,
        r.quantity,
        r.price || 0,
        r.subtotal || 0,
        r.created_at
      ].join(',');
    });

    const label = start_date === end_date ? start_date : `${start_date}_to_${end_date}`;
    const filename = `order_items_${label}.csv`;

    const csv = csvRows.length > 0
      ? BOM + header + '\n' + csvRows.join('\n')
      : BOM + header + '\n';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(csv);
  } catch (err) {
    console.error('Export items error:', err);
    res.status(500).json({ error: 'Failed to export order items. Please try again later.' });
  }
}
app.get('/export/items', handleExportItems);
app.get('/export/items.csv', handleExportItems);
app.get('/api/export/items', handleExportItems);

// ── Production error middleware ──────────────────────────────
// Must have 4 params so Express treats it as an error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// ── 404 fallback ─────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

// ── Process-level safety nets ────────────────────────────────
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  process.exit(1);
});

// ── Start Server ─────────────────────────────────────────────
initDB().then(() => {
  // Bind 0.0.0.0 so the server is reachable on cloud platforms
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅  OMS running on port ${PORT}`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});
