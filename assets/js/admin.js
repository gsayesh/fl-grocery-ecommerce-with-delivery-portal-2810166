/* Notun Haat — admin panel: dashboard, orders and rider assignment, products and stock, riders and cash settlement. */
(async function () {
  'use strict';
  const { $, $$, esc, money, clock, ago, weekday, icon, statusBadge, methodChip, payBadge, thumb, toast, bars, METHOD } = UI;
  await Api.ready;
  const NAV = [['dashboard', 'Dashboard', 'chart'], ['orders', 'Orders', 'list'], ['products', 'Products', 'box'], ['riders', 'Riders & payouts', 'bike']];
  let view = (location.hash || '#dashboard').slice(1), tab = 'all', D = { orders: [], products: [], riders: [], summary: null, categories: [] }, openPicker = null, sel = null;
  const initials = n => n.split(' ').map(w => w[0]).join('').slice(0, 2);
  const head = (title, sub, right) => '<header><div><h1>' + title + '</h1><p>' + sub + '</p></div><div class="who">' + (right || '') + '<span class="live"><i></i>' + (Api.mode === 'remote' ? 'Live · PHP API' : 'Live · demo data') + '</span><span class="av" style="width:38px;height:38px;font-size:13px">SA</span></div></header>';
  $('#extStore').insertAdjacentHTML('afterbegin', icon('store')); $('#extRider').insertAdjacentHTML('afterbegin', icon('bike'));

  /* rider picker: same zone first, then by how many orders each rider already carries */
  function picker(o) {
    const off = r => r.availability === 'offline';
    const list = D.riders.slice().sort((a, b) => off(a) - off(b) || (b.zone === o.address.area) - (a.zone === o.address.area) || a.active - b.active);
    return '<div class="picker" role="menu"><h5>Assign ' + o.code + ' · ' + esc(o.address.area) + '</h5>' + list.map(r => {
      const off = r.availability === 'offline', same = r.zone === o.address.area;
      return '<button class="pick" data-assign="' + o.code + '" data-rider="' + r.id + '"' + (off ? ' disabled' : '') + '><span class="av">' + initials(r.name) + '</span><span><span class="t">' + esc(r.name) + '</span><br><span class="s">' + esc(r.vehicle) + ' · ' + esc(r.zone) + ' · ' + r.active + ' active</span></span>' +
        '<span class="z ' + (off ? 'off' : same ? '' : 'busy') + '">' + (off ? 'Offline' : same ? 'Same zone' : 'Other zone') + '</span></button>'; }).join('') + '</div>';
  }
  const assignCell = o => (['placed', 'assigned'].includes(o.status)
    ? '<div class="assign' + (openPicker === o.code ? ' open' : '') + '"><button class="btn sm ' + (o.rider ? 'ghost' : '') + '" data-pick="' + o.code + '">' + (o.rider ? esc(o.rider.name) + ' · change' : icon('bike', 16) + 'Assign rider') + '</button>' + (openPicker === o.code ? picker(o) : '') + '</div>'
    : o.rider ? '<span class="strong">' + esc(o.rider.name) + '</span>' : '<span class="muted">—</span>');

  /* ───── views ───── */
  const V = {
    dashboard() {
      const s = D.summary, wait = D.orders.filter(o => o.status === 'placed'), mix = s.by_method, tot = Object.values(mix).reduce((a, b) => a + b, 0) || 1;
      const col = { bkash: '#c2185b', nagad: '#e8590c', card: '#2b6cb0', cod: '#8b7d75' };
      return head('Good afternoon', 'Here is what is happening in the store today.') +
        '<div class="kpis"><div class="kpi hot"><div class="l">Waiting for a rider' + icon('bolt') + '</div><div class="v">' + s.today.to_assign + '</div><div class="d">Assign them from the list below</div></div>' +
        '<div class="kpi"><div class="l">Orders today' + icon('bag') + '</div><div class="v">' + s.today.orders + '</div><div class="d">' + s.today.delivered + ' delivered so far</div></div>' +
        '<div class="kpi"><div class="l">Revenue today' + icon('chart') + '</div><div class="v">' + money(s.today.revenue) + '</div><div class="d">Online and cash on delivery</div></div>' +
        '<div class="kpi"><div class="l">COD cash with riders' + icon('cash') + '</div><div class="v">' + money(s.cod_unsettled) + '</div><div class="d">To be handed in and settled</div></div></div>' +
        '<div class="cols"><div><div class="box"><h2>Sales, last 7 days<span>' + money(s.sales_7d.reduce((a, d) => a + d.revenue, 0)) + ' total</span></h2>' + bars(s.sales_7d.map((d, i) => ({ label: i === 6 ? 'Today' : weekday(d.date), value: d.revenue })), { label: 'Sales per day' }) + '</div>' +
        '<div class="box"><h2>Needs a rider<a href="#orders">All orders</a></h2>' + (wait.length ? wait.map(o => '<div class="item"><div class="grow"><div class="t">' + o.code + ' · ' + esc(o.customer.name) + '</div><div class="s">' + esc(o.address.area) + ' · ' + esc(o.slot) + ' · ' + money(o.total) + ' · ' + METHOD[o.payment.method][0] + '</div></div>' + assignCell(o) + '</div>').join('') : '<p class="muted small">Every order has a rider. Nice.</p>') + '</div></div>' +
        '<div><div class="box"><h2>How customers paid<span>7 days</span></h2><div class="mix">' + Object.keys(mix).map(k => '<i style="width:' + (mix[k] / tot * 100) + '%;background:' + col[k] + '"></i>').join('') + '</div><div class="legend">' + Object.keys(mix).map(k => '<div><span><i style="background:' + col[k] + '"></i>' + METHOD[k][0] + '</span><b>' + mix[k] + (mix[k] === 1 ? ' order' : ' orders') + '</b></div>').join('') + '</div></div>' +
        '<div class="box"><h2>Low stock<a href="#products">Products</a></h2>' + (s.low_stock.map(p => '<div class="item">' + thumb(p) + '<div class="grow"><div class="t">' + esc(p.name) + '</div><div class="s">' + esc(p.unit) + ' · ' + money(p.price) + '</div></div><span class="stock low">' + p.stock + ' left</span></div>').join('') || '<p class="muted small">All shelves are full.</p>') + '</div>' +
        '<div class="box"><h2>Riders<a href="#riders">Payouts</a></h2>' + D.riders.map(r => '<div class="item"><span class="av" style="width:36px;height:36px;font-size:13px">' + initials(r.name) + '</span><div class="grow"><div class="t">' + esc(r.name) + '</div><div class="s">' + esc(r.zone) + ' · ' + r.delivered_today + ' delivered today</div></div>' + avail(r) + '</div>').join('') + '</div></div></div>';
    },
    orders() {
      const groups = { all: () => true, new: o => o.status === 'placed', assigned: o => ['assigned', 'accepted'].includes(o.status), moving: o => ['picked_up', 'on_the_way'].includes(o.status), delivered: o => o.status === 'delivered', cancelled: o => o.status === 'cancelled' };
      const labels = { all: 'All', new: 'New', assigned: 'Rider assigned', moving: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled' };
      return head('Orders', 'Every customer order, its payment and its rider.') +
        '<div class="tabs">' + Object.keys(groups).map(k => '<button class="' + (tab === k ? 'on' : '') + '" data-tab="' + k + '">' + labels[k] + '<em>' + D.orders.filter(groups[k]).length + '</em></button>').join('') + '</div>' +
        '<div class="box tablebox"><table class="table"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th class="r">Total</th><th>Payment</th><th>Status</th><th>Rider</th></tr></thead><tbody>' +
        D.orders.filter(groups[tab]).map(o => '<tr data-order="' + o.code + '" class="' + (sel === o.code ? 'sel' : '') + '"><td><div class="t">' + o.code + '</div><div class="s">' + ago(o.created_at) + '</div></td><td><div class="t">' + esc(o.customer.name) + '</div><div class="s">' + esc(o.address.area) + ' · ' + esc(o.slot) + '</div></td>' +
          '<td><div class="row" style="gap:4px">' + o.items.slice(0, 3).map(i => thumb(i)).join('') + (o.items.length > 3 ? '<span class="s" style="margin-left:4px">+' + (o.items.length - 3) + '</span>' : '') + '</div></td><td class="r t">' + money(o.total) + '</td>' +
          '<td>' + methodChip(o.payment.method) + '<div>' + payBadge(o.payment) + '</div></td><td>' + statusBadge(o.status) + '</td><td data-stop>' + assignCell(o) + '</td></tr>').join('') + '</tbody></table></div>';
    },
    products() {
      const cname = id => (D.categories.find(c => c.id === id) || {}).name || id;
      return head('Products', D.products.length + ' products · ' + D.products.filter(p => p.stock <= 6).length + ' running low', '<button class="btn sm" data-edit="new">' + icon('plus', 16) + 'Add product</button>') +
        '<div class="box tablebox"><table class="table"><thead><tr><th>Product</th><th>Category</th><th>Unit</th><th class="r">Price</th><th class="r">Stock</th><th>On sale</th><th></th></tr></thead><tbody>' +
        D.products.map(p => '<tr data-edit="' + p.id + '"><td><div class="row">' + thumb(p) + '<div><div class="t">' + esc(p.name) + '</div><div class="s">' + esc(p.bn || '') + ' · ' + esc(p.sku) + '</div></div></div></td><td>' + esc(cname(p.cat)) + '</td><td>' + esc(p.unit) + '</td><td class="r t">' + money(p.price) + '</td>' +
          '<td class="r"><span class="stock' + (p.stock <= 6 ? ' low' : '') + '">' + p.stock + '</span></td><td data-stop><button class="switch' + (p.active ? ' on' : '') + '" data-toggle="' + p.id + '" aria-label="On sale" aria-pressed="' + !!p.active + '"></button></td><td class="r"><span class="iconbtn" style="display:inline-grid">' + icon('edit', 18) + '</span></td></tr>').join('') + '</tbody></table></div>';
    },
    riders() {
      return head('Riders & payouts', 'Availability, zones, earnings and cash collected on delivery.') + '<div class="riders">' + D.riders.map(r => '<div class="box rcard"><div class="row"><span class="av">' + initials(r.name) + '</span><div class="grow"><div class="strong" style="font-size:16px">' + esc(r.name) + '</div><div class="small muted">' + esc(r.vehicle) + ' · ' + esc(r.zone) + '<br>' + esc(r.phone) + '</div></div>' + avail(r) + '</div>' +
        '<div class="top3"><div><b>' + r.delivered_today + '</b><span>Done today</span></div><div><b>' + money(r.earned_week) + '</b><span>Earned, 7 days</span></div><div><b>' + r.active + '</b><span>Active now</span></div></div>' +
        '<div class="row between" style="padding:12px 14px;border-radius:12px;background:' + (r.cash_in_hand ? 'var(--turmeric-soft)' : 'var(--leaf-soft)') + '"><div><div class="small" style="color:var(--ink-2)">COD cash in hand</div><div class="strong" style="font-size:20px">' + money(r.cash_in_hand) + '</div></div>' + (r.cash_in_hand ? '<button class="btn sm dark" data-settle="' + r.id + '" data-amount="' + r.cash_in_hand + '">Mark settled</button>' : '<span class="pay pay-ok">All settled</span>') + '</div></div>').join('') + '</div>' +
        '<div class="box tablebox"><table class="table"><thead><tr><th>Payout</th><th>Rider</th><th>Date</th><th class="r">Amount</th><th>Status</th></tr></thead><tbody>' + D.riders.flatMap(r => r.payouts.map(p => '<tr style="cursor:default"><td class="t">' + esc(p.ref) + '</td><td>' + esc(r.name) + '</td><td>' + new Date(p.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + '</td><td class="r t">' + money(p.amount) + '</td><td><span class="badge st-done"><i></i>Paid</span></td></tr>')).join('') + '</tbody></table></div>';
    },
  };
  const avail = r => '<span class="badge ' + ({ available: 'st-done', on_delivery: 'st-moving', offline: 'st-off' })[r.availability] + '"><i></i>' + ({ available: 'Available', on_delivery: 'On delivery', offline: 'Offline' })[r.availability] + '</span>';

  /* ───── drawers ───── */
  const drawer = $('#drawer'), scrim = $('#scrim');
  const openDrawer = html => { drawer.innerHTML = html; drawer.classList.add('open'); scrim.classList.add('open'); };
  const closeDrawer = () => { drawer.classList.remove('open'); scrim.classList.remove('open'); sel = null; $$('tr.sel').forEach(t => t.classList.remove('sel')); };
  scrim.addEventListener('click', closeDrawer);
  function orderDrawer(code) {
    const o = D.orders.find(x => x.code === code); if (!o) return; sel = code;
    const names = { placed: 'Order placed', assigned: 'Rider assigned', accepted: 'Rider accepted', picked_up: 'Picked up', on_the_way: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled' };
    openDrawer('<header><h2>' + o.code + '</h2><div class="row">' + statusBadge(o.status) + '<button class="iconbtn" data-close aria-label="Close">' + icon('x') + '</button></div></header><div class="body">' +
      '<dl class="dl"><dt>Customer</dt><dd>' + esc(o.customer.name) + ' · ' + esc(o.customer.phone) + '</dd><dt>Address</dt><dd>' + esc(o.address.line) + ', ' + esc(o.address.area) + (o.address.note ? '<br><span class="muted small">' + esc(o.address.note) + '</span>' : '') + '</dd><dt>Slot</dt><dd>' + esc(o.slot) + '</dd><dt>Payment</dt><dd>' + methodChip(o.payment.method) + ' · ' + payBadge(o.payment) + (o.payment.txn ? '<br><span class="muted small">Txn ' + esc(o.payment.txn) + '</span>' : '') + '</dd><dt>Rider</dt><dd>' + (o.rider ? esc(o.rider.name) + ' · ' + esc(o.rider.vehicle) : '<span class="muted">Not assigned yet</span>') + '</dd></dl>' +
      '<div class="sep"></div><div class="h5">Items</div>' + o.items.map(i => '<div class="line">' + thumb(i) + '<div class="grow"><h4>' + esc(i.name) + '</h4><div class="small muted">' + i.qty + ' × ' + esc(i.unit) + '</div></div><span class="strong">' + money(i.price * i.qty) + '</span></div>').join('') +
      '<div class="sum" style="margin-top:14px"><div><span>Subtotal</span><span>' + money(o.subtotal) + '</span></div><div><span>Delivery</span><span>' + (o.delivery_fee ? money(o.delivery_fee) : 'Free') + '</span></div><div class="tot"><span>Total</span><span>' + money(o.total) + '</span></div></div>' +
      '<div class="sep"></div><div class="h5">Timeline</div><ul class="track">' + o.timeline.map((t, i) => '<li class="' + (i === o.timeline.length - 1 ? 'now' : 'done') + '"><span class="dot">' + icon('check', 13) + '</span><span>' + names[t.status] + '</span><span class="small muted">' + clock(t.at) + '</span></li>').join('') + '</ul></div>' +
      (['placed', 'assigned'].includes(o.status) ? '<footer><div class="h5">' + (o.rider ? 'Change rider' : 'Assign a rider') + '</div><div style="position:relative">' + picker(o).replace('class="picker"', 'class="picker" style="display:block;position:static;width:auto;box-shadow:inset 0 0 0 1px var(--line)"') + '</div><button class="btn ghost block sm" style="margin-top:10px" data-cancel="' + o.code + '">Cancel order and restore stock</button></footer>' : ''));
  }
  function productDrawer(id) {
    sel = null; $$('tr.sel').forEach(t => t.classList.remove('sel'));
    const p = D.products.find(x => x.id === +id) || { name: '', bn: '', cat: 'vegetables', unit: '', price: '', stock: '', tag: '', img: 'assets/products/tomato.webp', active: 1 };
    openDrawer('<header><h2>' + (p.id ? 'Edit product' : 'Add product') + '</h2><button class="iconbtn" data-close aria-label="Close">' + icon('x') + '</button></header><form class="body form" id="pform">' +
      '<div class="imgprev">' + thumb(p) + '<label class="field grow"><span>Photo (path or URL)</span><input class="input" name="img" value="' + esc(p.img) + '"></label></div>' +
      '<div class="two"><label class="field"><span>Name</span><input class="input" name="name" value="' + esc(p.name) + '" required></label><label class="field"><span>Bangla name</span><input class="input" name="bn" value="' + esc(p.bn || '') + '"></label></div>' +
      '<div class="two"><label class="field"><span>Category</span><select class="input" name="cat">' + D.categories.map(c => '<option value="' + c.id + '"' + (c.id === p.cat ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select></label><label class="field"><span>Unit</span><input class="input" name="unit" value="' + esc(p.unit) + '" placeholder="1 kg"></label></div>' +
      '<div class="two"><label class="field"><span>Price (৳)</span><input class="input" name="price" type="number" min="1" value="' + esc(p.price) + '" required></label><label class="field"><span>Stock</span><input class="input" name="stock" type="number" min="0" value="' + esc(p.stock) + '"></label></div>' +
      '<label class="field"><span>Label on the card (optional)</span><input class="input" name="tag" value="' + esc(p.tag || '') + '" placeholder="Fresh today"></label>' +
      '<div class="row" style="margin-top:6px"><button class="btn grow">Save product</button>' + (p.id ? '<button type="button" class="btn ghost" data-del="' + p.id + '">' + icon('trash', 17) + 'Delete</button>' : '') + '</div></form>');
    $('#pform').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, body = { id: p.id, active: p.active };
      ['img', 'name', 'bn', 'cat', 'unit', 'price', 'stock', 'tag'].forEach(k => { body[k] = f.elements[k].value; }); body.price = +body.price; body.stock = +body.stock;
      try { await Api.saveProduct(body); toast('Saved. The store shows it right away.'); closeDrawer(); await load(); } catch (err) { toast(err.message, 'err'); }
    });
  }

  /* ───── events ───── */
  document.addEventListener('click', async e => {
    const t = s => e.target.closest(s);
    try {
      if (t('[data-close]')) return closeDrawer();
      if (t('[data-assign]')) { const b = t('[data-assign]'), r = await Api.assign({ code: b.dataset.assign, rider_id: +b.dataset.rider }); openPicker = null; toast(r.order.code + ' assigned to ' + r.order.rider.name); await load(); if (sel) orderDrawer(sel); return; }
      if (t('[data-pick]')) { openPicker = openPicker === t('[data-pick]').dataset.pick ? null : t('[data-pick]').dataset.pick; return render(); }
      if (t('[data-cancel]')) { await Api.cancel({ code: t('[data-cancel]').dataset.cancel }); toast('Order cancelled, stock restored'); closeDrawer(); return load(); }
      if (t('[data-settle]')) { const b = t('[data-settle]'); await Api.settle({ rider_id: +b.dataset.settle, amount: +b.dataset.amount }); toast(money(b.dataset.amount) + ' marked as settled'); return load(); }
      if (t('[data-toggle]')) { const p = D.products.find(x => x.id === +t('[data-toggle]').dataset.toggle); await Api.saveProduct({ id: p.id, name: p.name, price: p.price, active: !p.active }); toast(p.name + (p.active ? ' hidden from the store' : ' is on sale again')); return load(); }
      if (t('[data-del]')) { await Api.deleteProduct({ id: +t('[data-del]').dataset.del }); toast('Product deleted'); closeDrawer(); return load(); }
      if (t('[data-tab]')) { tab = t('[data-tab]').dataset.tab; return render(); }
      if (t('[data-stop]')) return;
      if (t('[data-edit]')) return productDrawer(t('[data-edit]').dataset.edit);
      if (t('[data-order]')) { orderDrawer(t('[data-order]').dataset.order); $$('tr[data-order]').forEach(r => r.classList.toggle('sel', r.dataset.order === sel)); return; }
      if (openPicker) { openPicker = null; render(); }
    } catch (err) { toast(err.message, 'err'); }
  });
  addEventListener('hashchange', () => { view = (location.hash || '#dashboard').slice(1); openPicker = null; closeDrawer(); render(); scrollTo(0, 0); });

  function render() {
    if (!V[view]) view = 'dashboard';
    $('#nav').innerHTML = NAV.map(n => '<a href="#' + n[0] + '" class="' + (view === n[0] ? 'on' : '') + '">' + icon(n[2]) + n[1] + (n[0] === 'orders' && D.summary && D.summary.today.to_assign ? '<em>' + D.summary.today.to_assign + '</em>' : '') + '</a>').join('');
    if (D.summary) $('#main').innerHTML = V[view]();
  }
  async function load() {
    const [s, o, p, r, c] = await Promise.all([Api.summary(), Api.adminOrders(), Api.products(), Api.riders(), Api.catalog()]);
    D = { summary: s, orders: o.orders, products: p.products, riders: r.riders, categories: c.categories }; render();
  }
  Api.onChange(() => { if (!drawer.classList.contains('open') || sel) load().then(() => { if (sel && drawer.classList.contains('open')) orderDrawer(sel); }); });
  await load();
  window.Admin = { orderDrawer, productDrawer, load };
})();
