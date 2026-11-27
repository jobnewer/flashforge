import { useMemo, useState } from 'react';
import { Minus, Plus, ShoppingBag, X } from 'lucide-react';

interface Props {
  name: string;
  accent: string;
  compact?: boolean;
}

const PRODUCTS = [
  { id: 'p1', name: '砾石拼配豆', sub: '黑巧 / 焦糖', price: 68, tint: 'linear-gradient(140deg,#4A3527,#2A1F19)', roast: '中深烘' },
  { id: 'p2', name: '耶加雪菲', sub: '柑橘 / 茉莉', price: 92, tint: 'linear-gradient(140deg,#5A4630,#33291D)', roast: '浅烘' },
  { id: 'p3', name: '哥伦比亚', sub: '坚果 / 红糖', price: 78, tint: 'linear-gradient(140deg,#3E3A2E,#26241C)', roast: '中烘' },
  { id: 'p4', name: '曼特宁', sub: '雪松 / 草本', price: 86, tint: 'linear-gradient(140deg,#37302B,#201C19)', roast: '深烘' },
  { id: 'p5', name: '肯尼亚 AA', sub: '黑加仑 / 番茄', price: 98, tint: 'linear-gradient(140deg,#4B3230,#2B1D1C)', roast: '浅中烘' },
  { id: 'p6', name: '云南保山', sub: '可可 / 麦芽', price: 62, tint: 'linear-gradient(140deg,#3B3A2C,#232319)', roast: '中烘' },
];

const FREE_SHIPPING = 199;
const SHIPPING_FEE = 12;

export default function StorefrontPreview({ name, accent, compact = false }: Props) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [checkedOut, setCheckedOut] = useState(false);

  const lines = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, qty]) => ({ product: PRODUCTS.find((item) => item.id === id)!, qty }))
        .filter((line) => line.product),
    [cart],
  );

  const count = lines.reduce((sum, line) => sum + line.qty, 0);
  const subtotal = lines.reduce((sum, line) => sum + line.product.price * line.qty, 0);
  const shipping = subtotal === 0 || subtotal >= FREE_SHIPPING ? 0 : SHIPPING_FEE;

  function adjust(id: string, delta: number) {
    setCart((prev) => {
      const next = { ...prev };
      const qty = (next[id] ?? 0) + delta;
      if (qty <= 0) delete next[id];
      else next[id] = qty;
      return next;
    });
    setCheckedOut(false);
  }

  return (
    <div className="flex h-full flex-col bg-[#14100D] text-stone-100">
      <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3">
        <div className="flex items-baseline gap-2">
          <span className="text-[15px] font-semibold tracking-tight" style={{ color: accent }}>
            {name}
          </span>
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-stone-500">roastery</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1">
          <ShoppingBag className="h-3 w-3 text-stone-400" strokeWidth={1.8} />
          <span className="font-mono text-[10px] text-stone-300">{count}</span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={compact ? 'grid grid-cols-3 gap-2 p-3' : 'grid grid-cols-2 gap-3 p-4 lg:grid-cols-3'}>
          {PRODUCTS.map((product) => (
            <article
              key={product.id}
              className="group overflow-hidden rounded-lg border border-white/[0.07] bg-white/[0.02]"
            >
              <div className="relative flex items-center justify-center" style={{ background: product.tint }}>
                <div className={compact ? 'h-12 w-full' : 'h-20 w-full'}>
                  <div className="flex h-full items-center justify-center">
                    <div className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black/25">
                      <span className="font-mono text-[8px] tracking-widest text-white/70">BEAN</span>
                    </div>
                  </div>
                </div>
                <span className="absolute right-1.5 top-1.5 rounded-full bg-black/45 px-1.5 py-0.5 font-mono text-[8px] text-white/70">
                  {product.roast}
                </span>
              </div>
              <div className="p-2">
                <p className="truncate text-[11px] font-medium">{product.name}</p>
                <p className="truncate text-[9px] text-stone-500">{product.sub}</p>
                <div className="mt-1.5 flex items-center justify-between">
                  <span className="font-mono text-[10px] text-stone-300">¥{product.price}</span>
                  {cart[product.id] ? (
                    <div className="flex items-center gap-1 rounded-full bg-white/[0.07] px-1">
                      <button
                        type="button"
                        aria-label={`减少 ${product.name}`}
                        onClick={() => adjust(product.id, -1)}
                        className="p-0.5 text-stone-300 hover:text-white"
                      >
                        <Minus className="h-2.5 w-2.5" />
                      </button>
                      <span className="font-mono text-[9px]">{cart[product.id]}</span>
                      <button
                        type="button"
                        aria-label={`增加 ${product.name}`}
                        onClick={() => adjust(product.id, 1)}
                        className="p-0.5 text-stone-300 hover:text-white"
                      >
                        <Plus className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => adjust(product.id, 1)}
                      className="rounded-full px-2 py-0.5 text-[9px] font-medium"
                      style={{ background: accent, color: '#20150C' }}
                    >
                      加入
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>

      <div className="border-t border-white/[0.07] px-4 py-3">
        {lines.length === 0 ? (
          <p className="text-center text-[10px] text-stone-500">购物车是空的 · 满 ¥{FREE_SHIPPING} 免运费</p>
        ) : checkedOut ? (
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-emerald-400">订单已提交 · #{Math.floor(subtotal * 7 + 1200)}</p>
            <button
              type="button"
              onClick={() => {
                setCart({});
                setCheckedOut(false);
              }}
              className="flex items-center gap-1 text-[10px] text-stone-400 hover:text-white"
            >
              <X className="h-3 w-3" /> 继续逛逛
            </button>
          </div>
        ) : (
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[9px] text-stone-500">
                {subtotal >= FREE_SHIPPING ? '已免运费' : `再买 ¥${FREE_SHIPPING - subtotal} 免运费`}
              </p>
              <p className="mt-0.5 font-mono text-[13px] font-medium">
                ¥{subtotal + shipping}
                <span className="ml-1 text-[9px] font-normal text-stone-500">
                  ({count} 件{shipping > 0 ? ` + 运费 ¥${shipping}` : ''})
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCheckedOut(true)}
              className="shrink-0 rounded-md px-3 py-1.5 text-[10px] font-semibold"
              style={{ background: accent, color: '#20150C' }}
            >
              去结算
            </button>
          </div>
        )}
      </div>
    </div>
  );
}