const ACCENT = '#E9A06B';
const THRESHOLD = 199;
const PRODUCTS = [
  { id: 'p1', name: '砾石拼配豆 250g', tone: '经典拼配 · 中深烘', price: 68, tint: '#4a3427' },
  { id: 'p2', name: '耶加雪菲 浅烘', tone: '花果香 · 水洗', price: 92, tint: '#6a4a30' },
  { id: 'p3', name: '哥伦比亚 中烘', tone: '焦糖坚果 · 日晒', price: 78, tint: '#3d2b20' },
  { id: 'p4', name: '曼特宁 深烘', tone: '醇厚低酸 · 湿刨', price: 84, tint: '#2e211a' },
  { id: 'p5', name: '肯尼亚 AA', tone: '黑加仑 · 明亮酸质', price: 118, tint: '#5c332a' },
  { id: 'p6', name: '低因拼配 250g', tone: '夜间也能喝', price: 72, tint: '#4b3f31' },
];

const cart = {};

function renderProducts() {
  document.getElementById('products').innerHTML = PRODUCTS.map((item) => `
    <article class="card">
      <div class="thumb" style="background:${item.tint}"></div>
      <div class="card-body">
        <strong>${item.name}</strong>
        <p class="tone">${item.tone}</p>
        <div class="price-row"><span class="price">¥${item.price}</span><button class="add" data-id="${item.id}">加入购物车</button></div>
      </div>
    </article>`).join('');
  document.querySelectorAll('.add').forEach((button) => {
    button.addEventListener('click', () => {
      cart[button.dataset.id] = (cart[button.dataset.id] || 0) + 1;
      renderCart();
    });
  });
}

function renderCart() {
  const lines = Object.entries(cart)
    .map(([id, qty]) => ({ product: PRODUCTS.find((p) => p.id === id), qty }))
    .filter((line) => line.qty > 0);
  const subtotal = lines.reduce((sum, line) => sum + line.product.price * line.qty, 0);
  const shipping = subtotal === 0 || subtotal >= THRESHOLD ? 0 : 12;
  document.getElementById('cartCount').textContent = lines.reduce((sum, line) => sum + line.qty, 0);
  document.getElementById('cartLines').innerHTML = lines.length
    ? lines.map((line) => `
        <div class="line">
          <span>${line.product.name}</span>
          <div class="qty"><button data-id="${line.product.id}" data-step="-1">-</button>${line.qty}<button data-id="${line.product.id}" data-step="1">+</button></div>
        </div>`).join('')
    : '<p class="tone">还没有添加商品</p>';
  document.querySelectorAll('.qty button').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.dataset.id;
      cart[id] = Math.max(0, (cart[id] || 0) + Number(button.dataset.step));
      if (cart[id] === 0) delete cart[id];
      renderCart();
    });
  });
  document.getElementById('subtotal').textContent = `¥${subtotal}`;
  document.getElementById('shipping').textContent = shipping === 0 ? '免运费' : `¥${shipping}`;
  document.getElementById('total').textContent = `¥${subtotal + shipping}`;
}

document.getElementById('cartBtn').addEventListener('click', () => {
  document.getElementById('cart').hidden = !document.getElementById('cart').hidden;
});
document.getElementById('closeCart').addEventListener('click', () => {
  document.getElementById('cart').hidden = true;
});
document.getElementById('checkout').addEventListener('click', () => {
  const total = document.getElementById('total').textContent;
  alert(`订单已确认，合计 ${total}。感谢你的购买！`);
});

renderProducts();
renderCart();
