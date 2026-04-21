/* ═══════════════════════════════════════════════════════════
   OMS — WhatsApp Order Parser — Client Logic
   ═══════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  // ══════════════════════════════════════════════════════════
  //  DOM REFERENCES
  // ══════════════════════════════════════════════════════════
  const sidebar        = document.getElementById('sidebar');
  const mobileMenuBtn  = document.getElementById('mobileMenuBtn');
  const navInput       = document.getElementById('navInput');
  const navOrders      = document.getElementById('navOrders');
  const pageInput      = document.getElementById('pageInput');
  const pageOrders     = document.getElementById('pageOrders');
  const dateDisplay    = document.getElementById('dateDisplay');
  const toastContainer = document.getElementById('toastContainer');

  // Input mode
  const inputMode      = document.getElementById('inputMode');
  const previewMode    = document.getElementById('previewMode');
  const waMessage      = document.getElementById('waMessage');
  const btnGenerate    = document.getElementById('btnGenerate');
  const btnClear       = document.getElementById('btnClear');

  // Preview mode
  const warningBox         = document.getElementById('warningBox');
  const customerInfoGrid   = document.getElementById('customerInfoGrid');
  const transactionCards   = document.getElementById('transactionCards');
  const previewItemsBody   = document.getElementById('previewItemsBody');
  const itemCountBadge     = document.getElementById('itemCountBadge');
  const btnEditInput       = document.getElementById('btnEditInput');
  const btnConfirmSave     = document.getElementById('btnConfirmSave');

  // Order list
  const searchInput    = document.getElementById('searchInput');
  const ordersBody     = document.getElementById('ordersBody');
  const emptyState     = document.getElementById('emptyState');
  const ordersTable    = document.getElementById('ordersTable');
  const pagination     = document.getElementById('pagination');

  // Modal
  const detailModal       = document.getElementById('detailModal');
  const modalTitle        = document.getElementById('modalTitle');
  const modalBody         = document.getElementById('modalBody');
  const btnCloseModal     = document.getElementById('btnCloseModal');
  const btnCloseModalFooter = document.getElementById('btnCloseModalFooter');
  const btnDeleteOrder    = document.getElementById('btnDeleteOrder');

  // Export
  const btnExportOrders = document.getElementById('btnExportOrders');
  const btnExportItems  = document.getElementById('btnExportItems');

  // ══════════════════════════════════════════════════════════
  //  STATE
  // ══════════════════════════════════════════════════════════
  let parsedData = null;
  let currentPage = 1;
  let currentSearch = '';
  let currentModalOrderId = null;
  const ITEMS_PER_PAGE = 20;

  // ══════════════════════════════════════════════════════════
  //  INIT
  // ══════════════════════════════════════════════════════════
  dateDisplay.textContent = new Date().toLocaleDateString('id-ID', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });

  // ══════════════════════════════════════════════════════════
  //  NAVIGATION
  // ══════════════════════════════════════════════════════════
  function switchPage(page) {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));

    if (page === 'input') {
      navInput.classList.add('active');
      pageInput.classList.add('active');
    } else {
      navOrders.classList.add('active');
      pageOrders.classList.add('active');
      loadOrders();
    }

    // Close mobile sidebar
    sidebar.classList.remove('open');
  }

  navInput.addEventListener('click', () => switchPage('input'));
  navOrders.addEventListener('click', () => switchPage('orders'));

  // Mobile menu
  mobileMenuBtn.addEventListener('click', () => {
    sidebar.classList.toggle('open');
  });

  // Close sidebar on outside click (mobile)
  document.addEventListener('click', (e) => {
    if (window.innerWidth <= 860 &&
        sidebar.classList.contains('open') &&
        !sidebar.contains(e.target) &&
        e.target !== mobileMenuBtn &&
        !mobileMenuBtn.contains(e.target)) {
      sidebar.classList.remove('open');
    }
  });

  // ══════════════════════════════════════════════════════════
  //  INPUT MODE
  // ══════════════════════════════════════════════════════════

  btnClear.addEventListener('click', () => {
    waMessage.value = '';
    waMessage.focus();
  });

  btnGenerate.addEventListener('click', async () => {
    const message = waMessage.value.trim();
    if (!message) {
      showToast('Please paste a WhatsApp message first.', 'error');
      waMessage.focus();
      return;
    }

    btnGenerate.disabled = true;
    btnGenerate.innerHTML = '<span class="spinner"></span> Parsing...';

    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Parse failed');

      if (data.errors && data.errors.length > 0) {
        showToast(data.errors.join(' '), 'error');
        return;
      }

      parsedData = data;
      showPreview(data);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btnGenerate.disabled = false;
      btnGenerate.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="btn-icon-sm">
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
        </svg>
        Generate Order`;
    }
  });

  // ══════════════════════════════════════════════════════════
  //  PREVIEW MODE
  // ══════════════════════════════════════════════════════════

  function showPreview(data) {
    inputMode.classList.add('hidden');
    previewMode.classList.remove('hidden');

    // Warnings
    if (data.warnings && data.warnings.length > 0) {
      warningBox.classList.remove('hidden');
      warningBox.innerHTML = `
        <strong>⚠ Parsing Warnings:</strong>
        <ul>${data.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`;
    } else {
      warningBox.classList.add('hidden');
    }

    // Customer info
    const c = data.customer;
    customerInfoGrid.innerHTML = `
      ${infoItem('Name', c.customer_name)}
      ${infoItem('Alias', c.customer_alias)}
      ${infoItem('Phone', c.phone_number)}
      ${infoItem('Address', c.address)}
      ${infoItem('District (Kec)', c.district)}
      ${infoItem('City (Kab)', c.city)}
      ${infoItem('Province', c.province)}
    `;

    // Transaction
    const t = data.transaction;
    transactionCards.innerHTML = `
      <div class="tx-card">
        <div class="tx-label">Product Amount</div>
        <div class="tx-value product-amount">${formatIDR(t.total_product_amount)}</div>
      </div>
      <div class="tx-card">
        <div class="tx-label">Shipping Cost</div>
        <div class="tx-value shipping">${formatIDR(t.shipping_cost)}</div>
      </div>
      <div class="tx-card">
        <div class="tx-label">Total Payment</div>
        <div class="tx-value total-payment">${formatIDR(t.total_payment)}</div>
      </div>
      <div class="tx-card">
        <div class="tx-label">Total Revenue</div>
        <div class="tx-value total-revenue">${formatIDR(data.total_revenue || 0)}</div>
      </div>
    `;

    // Items
    const totalQty = data.items.reduce((sum, i) => sum + i.quantity, 0);
    itemCountBadge.textContent = `${data.items.length} products · ${totalQty} total qty`;

    previewItemsBody.innerHTML = data.items.map((item, idx) => `
      <tr>
        <td style="text-align:center; color:var(--text-muted)">${idx + 1}</td>
        <td><span class="brand-pill">${escapeHtml(item.brand)}</span></td>
        <td style="font-weight:600">${escapeHtml(item.product_name)}</td>
        <td style="text-align:center; font-weight:700; color:var(--accent-hi)">${item.quantity}</td>
        <td style="text-align:right; font-size:.85rem">${item.price ? formatIDR(item.price) : '—'}</td>
        <td style="text-align:right; font-weight:600; color:var(--accent-green)">${item.subtotal ? formatIDR(item.subtotal) : '—'}</td>
      </tr>
    `).join('');

    // Scroll top
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function infoItem(label, value) {
    const display = value
      ? `<div class="info-value">${escapeHtml(value)}</div>`
      : `<div class="info-value empty">—</div>`;
    return `<div class="info-item">
      <div class="info-label">${label}</div>
      ${display}
    </div>`;
  }

  // Edit Input
  btnEditInput.addEventListener('click', () => {
    previewMode.classList.add('hidden');
    inputMode.classList.remove('hidden');
    waMessage.focus();
  });

  // Confirm & Save
  btnConfirmSave.addEventListener('click', async () => {
    if (!parsedData) return;

    const btnText = btnConfirmSave.querySelector('.btn-text');
    const btnLoader = btnConfirmSave.querySelector('.btn-loader');
    btnConfirmSave.disabled = true;
    btnText.hidden = true;
    btnLoader.hidden = false;

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: parsedData.customer,
          transaction: parsedData.transaction,
          items: parsedData.items
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');

      showToast(`✅ Order ${data.orderCode} saved! (${data.totalItems} items)`, 'success');

      // Reset
      parsedData = null;
      waMessage.value = '';
      previewMode.classList.add('hidden');
      inputMode.classList.remove('hidden');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btnConfirmSave.disabled = false;
      btnText.hidden = false;
      btnLoader.hidden = true;
    }
  });

  // ══════════════════════════════════════════════════════════
  //  ORDER LIST
  // ══════════════════════════════════════════════════════════

  let searchTimeout;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      currentSearch = searchInput.value.trim();
      currentPage = 1;
      loadOrders();
    }, 350);
  });

  async function loadOrders() {
    try {
      const params = new URLSearchParams({
        page: currentPage,
        limit: ITEMS_PER_PAGE
      });
      if (currentSearch) params.set('search', currentSearch);

      const res = await fetch(`/api/orders?${params}`);
      const data = await res.json();

      if (!data.orders || data.orders.length === 0) {
        ordersBody.innerHTML = '';
        ordersTable.querySelector('thead').style.display = 'none';
        emptyState.classList.remove('hidden');
        pagination.innerHTML = '';
        return;
      }

      ordersTable.querySelector('thead').style.display = '';
      emptyState.classList.add('hidden');

      ordersBody.innerHTML = data.orders.map(o => `
        <tr data-id="${o.id}" onclick="window.__showOrderDetail(${o.id})">
          <td class="order-code-cell">${escapeHtml(o.order_code)}</td>
          <td class="customer-cell">
            ${escapeHtml(o.customer_name)}
            ${o.customer_alias ? `<br><span class="customer-alias">(${escapeHtml(o.customer_alias)})</span>` : ''}
          </td>
          <td style="font-size:.84rem">${escapeHtml(o.phone_number || '—')}</td>
          <td class="items-count-cell">${o.total_items}</td>
          <td class="payment-cell">${formatIDR(o.total_payment)}</td>
          <td class="date-cell">${formatDate(o.created_at)}</td>
          <td></td>
        </tr>
      `).join('');

      // Pagination
      const totalPages = Math.ceil(data.total / ITEMS_PER_PAGE);
      renderPagination(totalPages, data.total);

    } catch (err) {
      ordersBody.innerHTML = '';
      emptyState.classList.remove('hidden');
      emptyState.querySelector('p').textContent = 'Failed to load orders.';
    }
  }

  function renderPagination(totalPages, total) {
    if (totalPages <= 1) {
      pagination.innerHTML = `<span class="page-info">${total} order${total !== 1 ? 's' : ''}</span>`;
      return;
    }

    let html = '';

    // Previous
    if (currentPage > 1) {
      html += `<button class="page-btn" onclick="window.__goPage(${currentPage - 1})">‹</button>`;
    }

    // Page numbers
    const maxVisible = 5;
    let start = Math.max(1, currentPage - Math.floor(maxVisible / 2));
    let end = Math.min(totalPages, start + maxVisible - 1);
    if (end - start < maxVisible - 1) start = Math.max(1, end - maxVisible + 1);

    if (start > 1) {
      html += `<button class="page-btn" onclick="window.__goPage(1)">1</button>`;
      if (start > 2) html += `<span class="page-info">…</span>`;
    }

    for (let i = start; i <= end; i++) {
      html += `<button class="page-btn ${i === currentPage ? 'active' : ''}" onclick="window.__goPage(${i})">${i}</button>`;
    }

    if (end < totalPages) {
      if (end < totalPages - 1) html += `<span class="page-info">…</span>`;
      html += `<button class="page-btn" onclick="window.__goPage(${totalPages})">${totalPages}</button>`;
    }

    // Next
    if (currentPage < totalPages) {
      html += `<button class="page-btn" onclick="window.__goPage(${currentPage + 1})">›</button>`;
    }

    html += `<span class="page-info">${total} total</span>`;
    pagination.innerHTML = html;
  }

  window.__goPage = (page) => {
    currentPage = page;
    loadOrders();
  };

  // ══════════════════════════════════════════════════════════
  //  ORDER DETAIL MODAL
  // ══════════════════════════════════════════════════════════

  window.__showOrderDetail = async (id) => {
    try {
      const res = await fetch(`/api/orders/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');

      currentModalOrderId = id;
      const o = data.order;
      const items = data.items;

      modalTitle.textContent = `Order ${o.order_code}`;

      modalBody.innerHTML = `
        <div class="detail-section">
          <div class="detail-section-title">Customer Information</div>
          <div class="detail-grid">
            ${detailItem('Name', o.customer_name)}
            ${detailItem('Alias', o.customer_alias)}
            ${detailItem('Phone', o.phone_number)}
            ${detailItem('Province', o.province)}
            ${detailItem('City', o.city)}
            ${detailItem('District', o.district)}
            <div class="detail-item" style="grid-column:1/-1">
              <div class="detail-label">Address</div>
              <div class="detail-value">${escapeHtml(o.address || '—')}</div>
            </div>
          </div>
        </div>

        <div class="detail-section">
          <div class="detail-section-title">Transaction</div>
          <div class="detail-grid">
            ${detailItem('Product Amount', formatIDR(o.total_product_amount))}
            ${detailItem('Shipping', formatIDR(o.shipping_cost))}
            ${detailItem('Total Payment', formatIDR(o.total_payment))}
            ${detailItem('Total Items', o.total_items)}
            ${detailItem('Total Revenue', formatIDR(o.total_revenue || 0))}
          </div>
        </div>

        <div class="detail-section">
          <div class="detail-section-title">Order Items (${items.length})</div>
          <div class="items-table-wrap">
            <table class="items-table">
              <thead>
                <tr>
                  <th class="col-num">#</th>
                  <th class="col-brand">Brand</th>
                  <th>Product</th>
                  <th class="col-qty">Qty</th>
                  <th class="col-price">Price</th>
                  <th class="col-subtotal">Subtotal</th>
                </tr>
              </thead>
              <tbody>
                ${items.map((item, idx) => `
                  <tr>
                    <td style="text-align:center;color:var(--text-muted)">${idx + 1}</td>
                    <td><span class="brand-pill">${escapeHtml(item.brand)}</span></td>
                    <td style="font-weight:600">${escapeHtml(item.product_name)}</td>
                    <td style="text-align:center;font-weight:700;color:var(--accent-hi)">${item.quantity}</td>
                    <td style="text-align:right;font-size:.85rem">${item.price ? formatIDR(item.price) : '—'}</td>
                    <td style="text-align:right;font-weight:600;color:var(--accent-green)">${item.subtotal ? formatIDR(item.subtotal) : '—'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div style="font-size:.78rem;color:var(--text-muted);text-align:right;margin-top:8px">
          Created: ${formatDate(o.created_at)}
        </div>
      `;

      detailModal.classList.remove('hidden');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  function detailItem(label, value) {
    return `<div class="detail-item">
      <div class="detail-label">${label}</div>
      <div class="detail-value">${value || '—'}</div>
    </div>`;
  }

  // Close modal
  function closeModal() {
    detailModal.classList.add('hidden');
    currentModalOrderId = null;
  }
  btnCloseModal.addEventListener('click', closeModal);
  btnCloseModalFooter.addEventListener('click', closeModal);
  detailModal.addEventListener('click', (e) => {
    if (e.target === detailModal) closeModal();
  });

  // Delete order
  btnDeleteOrder.addEventListener('click', () => {
    if (!currentModalOrderId) return;
    showConfirm('Are you sure you want to delete this order? This action cannot be undone.', async () => {
      try {
        const res = await fetch(`/api/orders/${currentModalOrderId}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Delete failed');
        showToast('Order deleted.', 'success');
        closeModal();
        loadOrders();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // ══════════════════════════════════════════════════════════
  //  EXPORT / DOWNLOAD CSV
  // ══════════════════════════════════════════════════════════

  const btnExportOrdersInline = document.getElementById('btnExportOrdersInline');
  const btnExportItemsInline  = document.getElementById('btnExportItemsInline');

  // ── Date helpers ─────────────────────────────────────────
  const exportStartDate = document.getElementById('exportStartDate');
  const exportEndDate   = document.getElementById('exportEndDate');

  function getExportUrl(base) {
    const start = exportStartDate.value; // '' or 'YYYY-MM-DD'
    const end   = exportEndDate.value;

    // Validate: end must not be before start
    if (start && end && end < start) {
      showToast('End date cannot be before start date.', 'error');
      return null;
    }

    const params = new URLSearchParams();
    if (start) params.set('start_date', start);
    if (end)   params.set('end_date', end);

    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }

  function getExportFilename(base, ext) {
    const start = exportStartDate.value;
    const end   = exportEndDate.value;
    const s = start || null;
    const e = end   || null;
    const today = new Date().toISOString().slice(0, 10);

    if (!s && !e) return `${base}_${today}.${ext}`;
    if (s && (!e || s === e)) return `${base}_${s}.${ext}`;
    return `${base}_${s}_to_${e}.${ext}`;
  }

  function downloadOrdersCSV() {
    const url = getExportUrl('/export/orders.csv');
    if (!url) return;
    const filename = getExportFilename('orders', 'csv');
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => document.body.removeChild(a), 200);
  }

  function downloadItemsCSV() {
    const url = getExportUrl('/export/items.csv');
    if (!url) return;
    const filename = getExportFilename('order_items', 'csv');
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => document.body.removeChild(a), 200);
  }

  // Sidebar buttons
  btnExportOrders.addEventListener('click', downloadOrdersCSV);
  btnExportItems.addEventListener('click', downloadItemsCSV);

  // Inline buttons on Order List page
  if (btnExportOrdersInline) btnExportOrdersInline.addEventListener('click', downloadOrdersCSV);
  if (btnExportItemsInline)  btnExportItemsInline.addEventListener('click', downloadItemsCSV);

  // ══════════════════════════════════════════════════════════
  //  CONFIRM DIALOG
  // ══════════════════════════════════════════════════════════

  function showConfirm(message, onConfirm) {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog">
        <p>${message}</p>
        <div class="confirm-actions">
          <button class="btn btn-ghost btn-sm" id="confirmCancel">Cancel</button>
          <button class="btn btn-danger btn-sm" id="confirmOk">Delete</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#confirmCancel').addEventListener('click', () => overlay.remove());
    overlay.querySelector('#confirmOk').addEventListener('click', () => {
      overlay.remove();
      onConfirm();
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
  }

  // ══════════════════════════════════════════════════════════
  //  UTILITIES
  // ══════════════════════════════════════════════════════════

  function formatIDR(amount) {
    if (!amount && amount !== 0) return '—';
    return 'Rp ' + Number(amount).toLocaleString('id-ID');
  }

  function formatDate(dateStr) {
    if (!dateStr) return '—';
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString('id-ID', {
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
    } catch {
      return dateStr;
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  function showToast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    toastContainer.appendChild(el);
    setTimeout(() => el.classList.add('hide'), 3500);
    setTimeout(() => el.remove(), 3900);
  }

  // ── Keyboard shortcuts ─────────────────────────────────
  document.addEventListener('keydown', (e) => {
    // Escape to close modal
    if (e.key === 'Escape') {
      if (!detailModal.classList.contains('hidden')) {
        closeModal();
      }
      if (sidebar.classList.contains('open')) {
        sidebar.classList.remove('open');
      }
    }
  });

})();
