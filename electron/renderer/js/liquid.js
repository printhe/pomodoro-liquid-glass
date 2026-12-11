// Liquid Glass 引擎
// 折射思路参考 rdev/liquid-glass-react (MIT)：用位移图 + SVG feDisplacementMap + 色散。
// 本实现改成「像素空间圆角矩形 SDF」计算折射场，以适配任意尺寸/圆角的元素。
'use strict';

let uid = 0;

function smoothstep(a, b, t) {
  t = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// 圆角矩形有符号距离：内部为负，外部为正
function roundedRectSDF(x, y, halfW, halfH, r) {
  const qx = Math.abs(x) - halfW + r;
  const qy = Math.abs(y) - halfH + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * 生成折射位移图：R=x 位移，G/B=y 位移（以 0.5 为中心编码，配合 feDisplacementMap）
 * 场的设计：沿边缘向内推、越靠近边缘越强、中心完全不动 —— 模拟玻璃边缘的透镜弯折。
 */
function buildDisplacementMap(w, h, radius, band, strength) {
  const cw = Math.max(1, Math.round(w));
  const ch = Math.max(1, Math.round(h));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  const img = ctx.createImageData(cw, ch);
  const data = img.data;

  const halfW = cw / 2;
  const halfH = ch / 2;
  const r = Math.min(radius, Math.min(halfW, halfH));
  const bandPx = Math.max(6, Math.min(band, Math.min(halfW, halfH)));
  const maxScale = 255;

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const px = x + 0.5 - halfW;
      const py = y + 0.5 - halfH;
      const d = roundedRectSDF(px, py, halfW, halfH, r); // <=0 在内部

      let dx = 0;
      let dy = 0;
      if (d < 0) {
        // 距边缘的距离（0 在边缘，向内增大）
        const depth = -d;
        if (depth < bandPx) {
          const g = smoothstep(bandPx, 0, depth); // 边缘 1 → 带外 0
          // 用有限差分求 SDF 梯度当作法线
          const e = 1.0;
          const gx = roundedRectSDF(px + e, py, halfW, halfH, r) - roundedRectSDF(px - e, py, halfW, halfH, r);
          const gy = roundedRectSDF(px, py + e, halfW, halfH, r) - roundedRectSDF(px, py - e, halfW, halfH, r);
          const len = Math.hypot(gx, gy) || 1;
          const nx = gx / len;
          const ny = gy / len;
          // 向内（法线反方向）拉动采样点：边缘被放大、背景被压缩
          const amp = strength * g * g;
          dx = -nx * amp;
          dy = -ny * amp;
        }
      }

      const i = (y * cw + x) * 4;
      data[i] = Math.max(0, Math.min(255, (dx / maxScale + 0.5) * 255));
      data[i + 1] = Math.max(0, Math.min(255, (dy / maxScale + 0.5) * 255));
      data[i + 2] = data[i + 1];
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { url: canvas.toDataURL('image/png'), width: cw, height: ch };
}

function buildFilterSVG(id, mapUrl, w, h, scale, aberration) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  svg.style.pointerEvents = 'none';

  const defs = document.createElementNS(svgNS, 'defs');
  const filter = document.createElementNS(svgNS, 'filter');
  filter.setAttribute('id', id);
  filter.setAttribute('x', '-20%');
  filter.setAttribute('y', '-20%');
  filter.setAttribute('width', '140%');
  filter.setAttribute('height', '140%');
  filter.setAttribute('color-interpolation-filters', 'sRGB');

  const el = (tag, attrs, text) => {
    const node = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, String(v));
    if (text) node.textContent = text;
    return node;
  };

  filter.appendChild(
    el('feImage', {
      x: 0,
      y: 0,
      width: '100%',
      height: '100%',
      result: 'DISPLACEMENT_MAP',
      href: mapUrl,
      preserveAspectRatio: 'none',
    })
  );

  // 边缘强度掩膜：位移图越靠近边缘越亮，借此把色散限制在边缘
  filter.appendChild(
    el('feColorMatrix', {
      in: 'DISPLACEMENT_MAP',
      type: 'matrix',
      values:
        '0.34 0.34 0.34 0 0 ' +
        '0.34 0.34 0.34 0 0 ' +
        '0.34 0.34 0.34 0 0 ' +
        '0 0 0 1 0',
      result: 'EDGE_INTENSITY',
    })
  );
  const edgeMask = el('feComponentTransfer', { in: 'EDGE_INTENSITY', result: 'EDGE_MASK' });
  edgeMask.appendChild(el('feFuncA', { type: 'discrete', tableValues: `0 ${Math.max(0.02, aberration * 0.06)} 1` }));
  filter.appendChild(edgeMask);

  filter.appendChild(el('feOffset', { in: 'SourceGraphic', dx: 0, dy: 0, result: 'CENTER_ORIGINAL' }));

  const channels = [
    { name: 'RED', k: 0, scale: scale, matrix: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0' },
    { name: 'GREEN', k: 0.05, scale: scale * (1 - aberration * 0.05), matrix: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0' },
    { name: 'BLUE', k: 0.1, scale: scale * (1 - aberration * 0.1), matrix: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0' },
  ];

  for (const c of channels) {
    filter.appendChild(
      el('feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'DISPLACEMENT_MAP',
        scale: c.scale.toFixed(3),
        xChannelSelector: 'R',
        yChannelSelector: 'B',
        result: `${c.name}_DISPLACED`,
      })
    );
    filter.appendChild(el('feColorMatrix', { in: `${c.name}_DISPLACED`, type: 'matrix', values: c.matrix, result: `${c.name}_CHANNEL` }));
  }

  filter.appendChild(el('feBlend', { in: 'GREEN_CHANNEL', in2: 'BLUE_CHANNEL', mode: 'screen', result: 'GB_COMBINED' }));
  filter.appendChild(el('feBlend', { in: 'RED_CHANNEL', in2: 'GB_COMBINED', mode: 'screen', result: 'RGB_COMBINED' }));
  filter.appendChild(
    el('feGaussianBlur', { in: 'RGB_COMBINED', stdDeviation: Math.max(0.15, 0.6 - aberration * 0.12), result: 'ABERRATED' })
  );
  filter.appendChild(el('feComposite', { in: 'ABERRATED', in2: 'EDGE_MASK', operator: 'in', result: 'EDGE_ABERRATION' }));

  const inverted = el('feComponentTransfer', { in: 'EDGE_MASK', result: 'INVERTED_MASK' });
  inverted.appendChild(el('feFuncA', { type: 'table', tableValues: '1 0' }));
  filter.appendChild(inverted);
  filter.appendChild(el('feComposite', { in: 'CENTER_ORIGINAL', in2: 'INVERTED_MASK', operator: 'in', result: 'CENTER_CLEAN' }));
  filter.appendChild(el('feComposite', { in: 'EDGE_ABERRATION', in2: 'CENTER_CLEAN', operator: 'over' }));

  defs.appendChild(filter);
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return svg;
}

/**
 * 给元素挂上液态玻璃外观。
 * 结构：element > span.lg-warp(backdrop-filter + 位移滤镜) + span.lg-sheen(高光/内描边)
 * 元素原有子节点保持在最上层。
 */
export function createLiquidGlass(el, options = {}) {
  const opts = Object.assign(
    {
      radius: 16,
      band: 26,
      strength: 34, // 边缘折射位移强度（px）
      scale: null, // 覆盖 feDisplacementMap 的 scale，默认 = strength*2
      blur: 16,
      saturation: 180,
      aberration: 2,
      tint: 'rgba(255,255,255,0.10)',
      sheen: true,
      overLight: false,
    },
    options
  );

  const id = `lg${++uid}`;
  const warp = document.createElement('span');
  warp.className = 'lg-warp';
  const sheen = document.createElement('span');
  sheen.className = 'lg-sheen';
  el.classList.add('lg');
  // 仅当元素本身没有定位时才补 relative，避免破坏 absolute/fixed 布局
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.style.setProperty('--lg-radius', `${opts.radius}px`);
  el.prepend(sheen);
  el.prepend(warp);

  let svg = null;
  let lastKey = '';

  function apply() {
    const rect = el.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const key = `${w}x${h}|${opts.radius}|${opts.band}|${opts.strength}|${opts.scale}|${opts.aberration}`;
    if (key === lastKey) return;
    lastKey = key;

    // 只有折射（strength > 0）才需要生成位移图与 SVG 滤镜；
    // 纯模糊玻璃（图标按钮等小块）直接用 backdrop-filter，省掉每元素的滤镜开销。
    if (svg) {
      svg.remove();
      svg = null;
    }
    if (opts.strength > 0) {
      // 大块元素按半分辨率生成位移图（feImage 会拉伸），显著降低逐像素代价
      const shrink = w * h > 40000 ? 0.5 : 1;
      const map = buildDisplacementMap(w * shrink, h * shrink, opts.radius * shrink, opts.band * shrink, opts.strength * shrink);
      svg = buildFilterSVG(id, map.url, w, h, (opts.scale ?? opts.strength * 2), opts.aberration);
      warp.style.filter = `url(#${id})`;
    } else {
      warp.style.filter = 'none';
    }

    warp.style.backdropFilter = `blur(${opts.blur}px) saturate(${opts.saturation}%)`;
    warp.style.webkitBackdropFilter = `blur(${opts.blur}px) saturate(${opts.saturation}%)`;
    warp.style.background = opts.tint;
  }

  apply();

  let timer = null;
  const ro = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(apply, 90);
  });
  ro.observe(el);

  return {
    refresh: () => {
      lastKey = '';
      apply();
    },
    setOptions: (next) => Object.assign(opts, next),
    destroy: () => {
      ro.disconnect();
      clearTimeout(timer);
      if (svg) svg.remove();
      warp.remove();
      sheen.remove();
    },
  };
}
