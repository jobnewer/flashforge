const ACCENT = '#6EA8FE';
const RANGES = [7, 30, 90];
let range = 30;

function buildSeries(days) {
  return Array.from({ length: days }, (_, i) => ({
    revenue: Math.round(5200 + Math.sin(i / 3.1) * 820 + Math.cos(i / 1.7) * 260 + i * 38),
    visits: Math.round(2100 + Math.sin(i / 3.1) * 420 + i * 21),
  }));
}

const CHANNELS = [
  { name: '自然搜索', value: 38, color: ACCENT },
  { name: '直接访问', value: 27, color: '#8B7CF6' },
  { name: '内容推荐', value: 21, color: '#5BC8C4' },
  { name: '付费投放', value: 14, color: '#F0B429' },
];

const ACTIVITY = [
  { text: '企业版年付订单 #4821', meta: '¥38,400', up: true },
  { text: '团队版月付订单 #4820', meta: '¥1,296', up: true },
  { text: '退款处理 #4798', meta: '-¥399', up: false },
  { text: '个人版年付订单 #4797', meta: '¥1,188', up: true },
];

function render() {
  document.getElementById('ranges').innerHTML = RANGES.map(
    (d) => `<button data-days="${d}" class="${d === range ? 'on' : ''}">${d}D</button>`,
  ).join('');
  document.querySelectorAll('#ranges button').forEach((button) => {
    button.addEventListener('click', () => {
      range = Number(button.dataset.days);
      render();
    });
  });

  const series = buildSeries(range);
  const total = series.reduce((sum, item) => sum + item.revenue, 0);
  const visits = series.reduce((sum, item) => sum + item.visits, 0);
  document.getElementById('kpis').innerHTML = `
    <div class="kpi"><span>总收入</span><strong>¥${total.toLocaleString()}</strong></div>
    <div class="kpi"><span>访问量</span><strong>${visits.toLocaleString()}</strong></div>
    <div class="kpi"><span>转化率</span><strong>${((total / visits) * 0.42).toFixed(2)}%</strong></div>`;
  document.getElementById('range-label').textContent = `近 ${range} 天`;

  const peak = Math.max(...series.map((item) => item.revenue));
  document.getElementById('chart').innerHTML = series.map(
    (item, i) => `<i style="height:${24 + (item.revenue / peak) * 76}%" class="${i > series.length - 7 ? 'hot' : ''}"></i>`,
  ).join('');

  document.getElementById('channels').innerHTML = CHANNELS.map((item) => `
    <div class="channel">
      <div><span>${item.name}</span><span>${item.value}%</span></div>
      <div class="bar"><i style="width:${item.value}%;background:${item.color}"></i></div>
    </div>`).join('');

  document.getElementById('activity').innerHTML = ACTIVITY.map((item) => `
    <li><span>${item.text}</span><b class="${item.up ? 'up' : 'down'}">${item.meta}</b></li>`).join('');
}

render();
