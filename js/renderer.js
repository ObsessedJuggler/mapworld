/**
 * js/renderer.js
 * Статичный рендер карты: процедурные текстуры → hillshading → изолинии
 * → отдельный слой воды озера → сетка → суточный tint (опционально)
 * → стороны света → флажок высшей точки.
 *
 * В MapWorld нет облаков, дождя, рек и симуляции: карта рисуется один раз
 * при генерации мира и перерисовывается только при изменении настроек.
 *
 * Экспорт: window.MapWorld.Renderer.
 */

window.MapWorld = window.MapWorld || {};

(function (MapWorld) {
  'use strict';

  const CELL = 8;
  const TEX_SIZE = 128;
  const TAU = Math.PI * 2;

  let canvas    = null;
  let ctx       = null;
  let mapCanvas = null;
  let mapCtx    = null;
  let lakeCanvas = null;   // отдельный слой воды озера
  let lakeCtx    = null;
  let textures  = null;
  let currentWorld = null;
  let showGrid  = true;
  let showPeak  = false;
  let currentTint = null;

  // Детерминированный ГПСЧ для зерна текстур. Мир и текстуры одного seed
  // воспроизводятся полностью, включая мелкую крошку.
  let textureRandom = Math.random;
  function rnd() { return textureRandom(); }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t)  { return a + (b - a) * t; }

  // ---------- Процедурные текстуры ----------

  function makeTexture(drawFn) {
    const c = document.createElement('canvas');
    c.width = TEX_SIZE;
    c.height = TEX_SIZE;
    drawFn(c.getContext('2d'), TEX_SIZE);
    return c;
  }

  function drawOceanTexture(c, S) {
    const grad = c.createLinearGradient(0, 0, 0, S);
    grad.addColorStop(0, '#1c4878');
    grad.addColorStop(1, '#2a6ba0');
    c.fillStyle = grad;
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 28; i++) {
      const y = rnd() * S, x = rnd() * S;
      const len = 12 + rnd() * 46;
      c.strokeStyle = `rgba(180, 220, 255, ${0.06 + rnd() * 0.12})`;
      c.lineWidth = 1;
      c.beginPath();
      for (let k = 0; k <= len; k += 3) {
        const wy = y + Math.sin(k * 0.35) * 2;
        if (k === 0) c.moveTo(x + k, wy); else c.lineTo(x + k, wy);
      }
      c.stroke();
    }
    for (let i = 0; i < 240; i++) {
      c.fillStyle = `rgba(200, 235, 255, ${rnd() * 0.15})`;
      c.fillRect(rnd() * S, rnd() * S, 1, 1);
    }
  }

  function drawShallowTexture(c, S) {
    const grad = c.createLinearGradient(0, 0, S, S);
    grad.addColorStop(0, '#6fb9b5');
    grad.addColorStop(1, '#4a9ca0');
    c.fillStyle = grad;
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 40; i++) {
      const x = rnd() * S, y = rnd() * S;
      const len = 8 + rnd() * 22;
      c.strokeStyle = `rgba(220, 245, 245, ${0.10 + rnd() * 0.15})`;
      c.lineWidth = 1;
      c.beginPath();
      for (let k = 0; k <= len; k += 3) {
        const wy = y + Math.sin(k * 0.40) * 1.5;
        if (k === 0) c.moveTo(x + k, wy); else c.lineTo(x + k, wy);
      }
      c.stroke();
    }
    for (let i = 0; i < 120; i++) {
      c.fillStyle = `rgba(230, 220, 180, ${rnd() * 0.12})`;
      c.fillRect(rnd() * S, rnd() * S, 1, 1);
    }
  }

  function drawBeachTexture(c, S) {
    c.fillStyle = '#cdb878';
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 1600; i++) {
      const dark = rnd() < 0.5;
      c.fillStyle = dark
        ? `rgba(150, 128, 82, ${0.3 + rnd() * 0.4})`
        : `rgba(240, 226, 178, ${0.3 + rnd() * 0.4})`;
      c.fillRect(rnd() * S, rnd() * S, 1, 1);
    }
  }

  function drawGrassTexture(c, S) {
    c.fillStyle = '#5c8e48';
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 600; i++) {
      const x = rnd() * S, y = rnd() * S;
      const h = 2 + rnd() * 4;
      const dark = rnd() < 0.5;
      c.strokeStyle = dark
        ? `rgba(40, 80, 36, ${0.35 + rnd() * 0.3})`
        : `rgba(150, 210, 110, ${0.30 + rnd() * 0.3})`;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (rnd() - 0.5) * 2, y - h);
      c.stroke();
    }
  }

  function drawForestTexture(c, S) {
    c.fillStyle = '#2e4028';
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 70; i++) {
      const x = rnd() * S, y = rnd() * S;
      const r = 3 + rnd() * 5;
      const dark = rnd() < 0.5;
      c.fillStyle = dark
        ? `rgba(20, 30, 20, ${0.5 + rnd() * 0.3})`
        : `rgba(70, 110, 60, ${0.4 + rnd() * 0.3})`;
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
      c.fillStyle = `rgba(120, 170, 90, ${0.2 + rnd() * 0.2})`;
      c.beginPath();
      c.arc(x - r * 0.2, y - r * 0.3, r * 0.5, 0, TAU);
      c.fill();
    }
  }

  function drawRockTexture(c, S) {
    c.fillStyle = '#7a7570';
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 70; i++) {
      c.strokeStyle = `rgba(40, 36, 32, ${0.35 + rnd() * 0.4})`;
      c.lineWidth = 0.7 + rnd() * 0.8;
      c.beginPath();
      let x = rnd() * S, y = rnd() * S;
      c.moveTo(x, y);
      const steps = 3 + Math.floor(rnd() * 4);
      for (let k = 0; k < steps; k++) {
        x += (rnd() - 0.5) * 10;
        y += (rnd() - 0.5) * 10;
        c.lineTo(x, y);
      }
      c.stroke();
    }
    for (let i = 0; i < 40; i++) {
      c.fillStyle = `rgba(180, 175, 168, ${0.1 + rnd() * 0.15})`;
      c.fillRect(rnd() * S, rnd() * S, 3 + rnd() * 8, 2 + rnd() * 5);
    }
  }

  function buildTextures(seed) {
    textureRandom = MapWorld.RNG.createRng(String(seed == null ? 'mapworld' : seed) + '::textures');
    return {
      ocean:   makeTexture(drawOceanTexture),
      shallow: makeTexture(drawShallowTexture),
      beach:   makeTexture(drawBeachTexture),
      grass:   makeTexture(drawGrassTexture),
      forest:  makeTexture(drawForestTexture),
      rock:    makeTexture(drawRockTexture)
    };
  }

  // ---------- Статичный рендер карты ----------

  function renderMap(world) {
    const W = world.width, H = world.height;
    const pxW = W * CELL, pxH = H * CELL;

    if (!mapCanvas) {
      mapCanvas = document.createElement('canvas');
      mapCtx = mapCanvas.getContext('2d');
    }
    if (mapCanvas.width !== pxW || mapCanvas.height !== pxH) {
      mapCanvas.width = pxW;
      mapCanvas.height = pxH;
    }

    const c = mapCtx;
    c.clearRect(0, 0, pxW, pxH);

    const texArr = [
      textures.ocean, textures.shallow, textures.beach,
      textures.grass, textures.forest, textures.rock
    ];
    const TS = TEX_SIZE;

    // 1. Тайлы биомов.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const tex = texArr[world.biome[i]];
        const sx = (x * CELL) % TS;
        const sy = (y * CELL) % TS;
        c.drawImage(tex, sx, sy, CELL, CELL, x * CELL, y * CELL, CELL, CELL);
      }
    }

    // 2. Hillshading: свет с ЮЗ, тени на СВ.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const l = world.elevation[y * W + Math.max(0, x - 1)];
        const r = world.elevation[y * W + Math.min(W - 1, x + 1)];
        const t = world.elevation[Math.max(0, y - 1) * W + x];
        const b = world.elevation[Math.min(H - 1, y + 1) * W + x];
        let shade = 1 + ((r - l) - (b - t)) * 4.5;
        shade = clamp(shade, 0.6, 1.5);
        if (shade < 1) {
          c.fillStyle = `rgba(0, 0, 0, ${(1 - shade) * 0.55})`;
          c.fillRect(x * CELL, y * CELL, CELL, CELL);
        } else if (shade > 1) {
          c.fillStyle = `rgba(255, 245, 225, ${(shade - 1) * 0.45})`;
          c.fillRect(x * CELL, y * CELL, CELL, CELL);
        }
      }
    }

    // 3. Цветовые акценты глубины и скал.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const biome = world.biome[i];
        const elev = world.elevation[i];

        if (biome === 0) {
          const depth = clamp(1 - elev / 0.22, 0, 1);
          if (depth > 0.5) {
            const a = (depth - 0.5) * 1.1;
            c.fillStyle = `rgba(2, 15, 45, ${a})`;
          } else {
            const a = (0.5 - depth) * 0.7;
            c.fillStyle = `rgba(140, 220, 235, ${a})`;
          }
          c.fillRect(x * CELL, y * CELL, CELL, CELL);
        } else if (biome === 1) {
          const t = clamp((elev - 0.22) / 0.08, 0, 1);
          c.fillStyle = `rgba(180, 240, 235, ${t * 0.15})`;
          c.fillRect(x * CELL, y * CELL, CELL, CELL);
        } else if (biome === 5) {
          const h = clamp((elev - 0.72) / 0.28, 0, 1);
          const a = 0.10 + 0.25 * h;
          c.fillStyle = `rgba(30, 25, 20, ${a})`;
          c.fillRect(x * CELL, y * CELL, CELL, CELL);
        }
      }
    }

    // Изолинии рельефа под водой не рисуем; вода — отдельный слой.
    if (showGrid) drawContours(c, world);
  }

  // ---------- Вода горного озера ----------

  // Цвета воды горного озера: мелководье → глубина.
  const LAKE_SHALLOW = { r: 104, g: 184, b: 176 };
  const LAKE_DEEP    = { r: 28,  g: 86,  b: 116 };
  const LAKE_SHORE   = 'rgba(216, 242, 234, 0.55)';  // светлая линия берега
  const LAKE_GLINT   = 'rgba(228, 248, 255, 0.22)';  // тихая поблёска воды

  /**
   * Заливает водой клетки чаши при заданном уровне.
   * По умолчанию используется статичный world.lakeLevel (MapWorld без симуляции).
   * Глубина = уровень − дно; цвет от бирюзового к тёмно-синему.
   */
  function drawLake(targetCtx, world, waterLevel, waterCells) {
    const W = world.width, H = world.height;
    const basin = world.lakeBasin;
    const elev = world.elevation;
    if (!basin || !elev || basin.length !== W * H) return;

    const level = (typeof waterLevel === 'number' && isFinite(waterLevel))
      ? waterLevel
      : world.lakeLevel;

    let cells = waterCells;
    if (!cells) {
      cells = (MapWorld.Lake && typeof MapWorld.Lake.waterCellsAtLevel === 'function')
        ? MapWorld.Lake.waterCellsAtLevel(world, level)
        : [];
    }
    if (cells.length === 0) return;

    // Множество мокрых клеток для береговой линии.
    const wetSet = new Set();
    for (let k = 0; k < cells.length; k++) wetSet.add(cells[k].index);

    function isWater(x, y) {
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      return wetSet.has(y * W + x);
    }

    // Нормировка глубины для цвета.
    let maxDepth = 0;
    for (let k = 0; k < cells.length; k++) {
      const d = level - elev[cells[k].index];
      if (d > maxDepth) maxDepth = d;
    }
    if (maxDepth <= 0) maxDepth = 1;

    targetCtx.save();

    // 1. Заливка воды с градиентом глубины.
    for (let k = 0; k < cells.length; k++) {
      const cell = cells[k];
      const x = cell.x, y = cell.y, i = cell.index;

      const d = clamp((level - elev[i]) / maxDepth, 0, 1);
      const t = d * d * (3 - 2 * d);
      const r = Math.round(lerp(LAKE_SHALLOW.r, LAKE_DEEP.r, t));
      const g = Math.round(lerp(LAKE_SHALLOW.g, LAKE_DEEP.g, t));
      const b = Math.round(lerp(LAKE_SHALLOW.b, LAKE_DEEP.b, t));
      targetCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      targetCtx.fillRect(x * CELL, y * CELL, CELL, CELL);

      // Тихая поблёска воды, детерминированная по клетке.
      const hash = (x * 374761393 + y * 668265263) % 101;
      if (hash < 7 && t < 0.85) {
        targetCtx.fillStyle = LAKE_GLINT;
        targetCtx.fillRect(x * CELL + 2, y * CELL + 2, 2, 1);
      }
    }

    // 2. Светлая линия берега по краям воды.
    targetCtx.strokeStyle = LAKE_SHORE;
    targetCtx.lineWidth = 1;
    for (let k = 0; k < cells.length; k++) {
      const x = cells[k].x, y = cells[k].y;
      const px = x * CELL, py = y * CELL;
      targetCtx.beginPath();
      if (!isWater(x - 1, y)) { targetCtx.moveTo(px + 0.5, py); targetCtx.lineTo(px + 0.5, py + CELL); }
      if (!isWater(x + 1, y)) { targetCtx.moveTo(px + CELL - 0.5, py); targetCtx.lineTo(px + CELL - 0.5, py + CELL); }
      if (!isWater(x, y - 1)) { targetCtx.moveTo(px, py + 0.5); targetCtx.lineTo(px + CELL, py + 0.5); }
      if (!isWater(x, y + 1)) { targetCtx.moveTo(px, py + CELL - 0.5); targetCtx.lineTo(px + CELL, py + CELL - 0.5); }
      targetCtx.stroke();
    }

    targetCtx.restore();
  }

  /** Перерисовать отдельный слой воды озера. */
  function renderLakeLayer() {
    if (!lakeCtx || !lakeCanvas || !currentWorld) return;
    const w = lakeCanvas.width, h = lakeCanvas.height;
    lakeCtx.clearRect(0, 0, w, h);
    drawLake(lakeCtx, currentWorld, currentWorld.lakeLevel);
  }

  function drawContours(c, world) {
    const W = world.width, H = world.height;
    const step = 0.05;
    c.save();
    c.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    c.lineWidth = 1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const e  = world.elevation[y * W + x];
        const ex = world.elevation[y * W + Math.min(W - 1, x + 1)];
        const ey = world.elevation[Math.min(H - 1, y + 1) * W + x];
        if (Math.floor(e / step) !== Math.floor(ex / step)) {
          c.beginPath();
          c.moveTo((x + 1) * CELL + 0.5, y * CELL);
          c.lineTo((x + 1) * CELL + 0.5, (y + 1) * CELL);
          c.stroke();
        }
        if (Math.floor(e / step) !== Math.floor(ey / step)) {
          c.beginPath();
          c.moveTo(x * CELL, (y + 1) * CELL + 0.5);
          c.lineTo((x + 1) * CELL, (y + 1) * CELL + 0.5);
          c.stroke();
        }
      }
    }
    c.restore();
  }

  function drawGrid(c, world) {
    const W = world.width, H = world.height;
    const pxW = W * CELL, pxH = H * CELL;
    c.save();
    c.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    c.lineWidth = 1;
    for (let x = 0; x <= W; x++) {
      c.beginPath();
      c.moveTo(x * CELL + 0.5, 0);
      c.lineTo(x * CELL + 0.5, pxH);
      c.stroke();
    }
    for (let y = 0; y <= H; y++) {
      c.beginPath();
      c.moveTo(0, y * CELL + 0.5);
      c.lineTo(pxW, y * CELL + 0.5);
      c.stroke();
    }
    c.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    for (let x = 0; x <= W; x += 10) {
      c.beginPath();
      c.moveTo(x * CELL + 0.5, 0);
      c.lineTo(x * CELL + 0.5, pxH);
      c.stroke();
    }
    for (let y = 0; y <= H; y += 10) {
      c.beginPath();
      c.moveTo(0, y * CELL + 0.5);
      c.lineTo(pxW, y * CELL + 0.5);
      c.stroke();
    }
    c.restore();
  }

  /**
   * Обозначения сторон света: N — сверху, S — снизу, W — слева, E — справа.
   * Золотые буквы с тёмным контуром, как на компасе.
   */
  function drawCardinals() {
    if (!ctx || !canvas) return;
    const size = canvas.width;
    const font = Math.round(size * 0.03);
    const pad = Math.round(size * 0.022) + Math.round(font / 2);
    const cx = size / 2;
    const cy = size / 2;
    const half = font * 0.65;

    ctx.save();
    ctx.font = '600 ' + font + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, Math.round(font * 0.07));
    ctx.strokeStyle = 'rgba(58, 40, 10, 0.75)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = Math.max(2, Math.round(size * 0.007));

    function drawLetter(text, x, y) {
      const grad = ctx.createLinearGradient(0, y - half, 0, y + half);
      grad.addColorStop(0.00, '#fff4c2');
      grad.addColorStop(0.28, '#f2d878');
      grad.addColorStop(0.50, '#d4af37');
      grad.addColorStop(0.62, '#b8860b');
      grad.addColorStop(0.84, '#8a6216');
      grad.addColorStop(1.00, '#6b4a0e');
      ctx.strokeText(text, x, y);
      ctx.fillStyle = grad;
      ctx.fillText(text, x, y);
    }

    drawLetter('N', cx, pad);
    drawLetter('S', cx, size - pad);
    drawLetter('W', pad, cy);
    drawLetter('E', size - pad, cy);
    ctx.restore();
  }

  /**
   * Флажок на самой высокой точке рельефа (по world.peak)
   * и подпись с высотой в метрах.
   */
  function drawPeakFlag() {
    if (!ctx || !canvas || !currentWorld || !currentWorld.peak) return;
    const peak = currentWorld.peak;
    const scale = canvas.width / currentWorld.width;

    const poleH = Math.max(18, Math.round(scale * 3.0));
    const poleW = Math.max(2, Math.round(scale * 0.30));
    const flagW = Math.round(poleH * 0.85);
    const flagH = Math.round(poleH * 0.48);
    const flagGap = Math.max(1, Math.round(poleH * 0.08));
    const font = Math.max(10, Math.round(scale * 1.6));

    const x = Math.round((peak.x + 0.5) * scale);
    const y = Math.round((peak.y + 0.5) * scale);
    const topY = y - poleH;

    // Если у правого края карты — разворачиваем флажок влево.
    const dir = (x + poleW / 2 + flagW + font * 4 > canvas.width - 4) ? -1 : 1;
    const poleRight = x + dir * poleW / 2;
    const tipX = poleRight + dir * flagW;
    const ctrlX = poleRight + dir * flagW * 0.62;

    const fabricTop = topY + flagGap;
    const fabricBottom = fabricTop + flagH;

    ctx.save();

    // Тень под древком на земле.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(x, y + 1, poleW * 1.4, poleW * 0.8, 0, 0, TAU);
    ctx.fill();

    // Деревянное древко.
    const poleGrad = ctx.createLinearGradient(x - poleW / 2, 0, x + poleW / 2, 0);
    poleGrad.addColorStop(0, '#b07a42');
    poleGrad.addColorStop(0.55, '#7d5027');
    poleGrad.addColorStop(1, '#543216');
    ctx.fillStyle = poleGrad;
    ctx.strokeStyle = 'rgba(42, 24, 10, 0.9)';
    ctx.lineWidth = Math.max(1, Math.round(scale * 0.10));
    ctx.beginPath();
    ctx.rect(x - poleW / 2, topY, poleW, poleH);
    ctx.fill();
    ctx.stroke();

    // Красная ткань с лёгкой волной по правому краю.
    const fabricGrad = ctx.createLinearGradient(poleRight, 0, tipX, 0);
    fabricGrad.addColorStop(0, '#dc4b3c');
    fabricGrad.addColorStop(0.55, '#c03227');
    fabricGrad.addColorStop(1, '#8f241c');
    ctx.fillStyle = fabricGrad;
    ctx.strokeStyle = 'rgba(62, 12, 8, 0.9)';
    ctx.lineWidth = Math.max(1, Math.round(scale * 0.10));
    ctx.beginPath();
    ctx.moveTo(poleRight, fabricTop);
    ctx.lineTo(tipX, fabricTop + flagH * 0.06);
    ctx.quadraticCurveTo(ctrlX, fabricTop + flagH * 0.5,
                         tipX, fabricBottom - flagH * 0.06);
    ctx.lineTo(poleRight, fabricBottom);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Подпись с высотой.
    const labelX = tipX + dir * Math.max(4, Math.round(scale * 0.6));
    const labelY = fabricTop + flagH / 2;
    ctx.font = '600 ' + font + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, sans-serif';
    ctx.textAlign = dir > 0 ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, Math.round(font * 0.22));
    ctx.strokeStyle = 'rgba(20, 14, 10, 0.82)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = Math.max(2, Math.round(scale * 0.7));
    const label = currentWorld.getElevationMeters(peak.x, peak.y) + ' м';
    ctx.strokeText(label, labelX, labelY);
    ctx.fillStyle = '#f3e3c3';
    ctx.fillText(label, labelX, labelY);

    ctx.restore();
  }

  // ---------- Публичный API ----------

  function init(canvasEl) {
    canvas = canvasEl;
    ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    textures = buildTextures('mapworld');
  }

  function setWorld(world) {
    currentWorld = world;
    textures = buildTextures(world.seed);
    // Слой воды озера — отдельный offscreen-буфер того же размера.
    const size = CELL * world.width;
    if (!lakeCanvas) lakeCanvas = document.createElement('canvas');
    lakeCanvas.width = size;
    lakeCanvas.height = CELL * world.height;
    lakeCtx = lakeCanvas.getContext('2d');
    renderMap(world);
    blit();
  }

  function setTimeTint(tint) {
    currentTint = tint;
  }

  /** Карта → вода озера → сетка → tint → компас → флажок вершины. */
  function blit() {
    if (!mapCanvas || !ctx || !canvas || !currentWorld) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(mapCanvas, 0, 0, canvas.width, canvas.height);

    renderLakeLayer();
    if (lakeCanvas) ctx.drawImage(lakeCanvas, 0, 0, canvas.width, canvas.height);

    // Сетка остаётся поверх воды, как и на суше.
    if (showGrid) {
      const pxW = currentWorld.width * CELL, pxH = currentWorld.height * CELL;
      ctx.save();
      ctx.scale(canvas.width / pxW, canvas.height / pxH);
      drawGrid(ctx, currentWorld);
      ctx.restore();
    }

    if (currentTint && currentTint.a > 0.005) {
      ctx.fillStyle = `rgba(${currentTint.r}, ${currentTint.g}, ${currentTint.b}, ${currentTint.a})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (showGrid) drawCardinals();
    if (showPeak) drawPeakFlag();
  }

  function setGridVisible(v) {
    showGrid = !!v;
    if (currentWorld) {
      renderMap(currentWorld);
      blit();
    }
  }

  function setPeakVisible(v) {
    showPeak = !!v;
    if (currentWorld) blit();
  }

  MapWorld.Renderer = {
    CELL,
    init,
    setWorld,
    blit,
    setTimeTint,
    setGridVisible,
    setPeakVisible,
    drawLake,
    getMapCanvas: () => mapCanvas,
    getLakeCanvas: () => lakeCanvas
  };
})(window.MapWorld);
