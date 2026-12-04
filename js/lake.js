/**
 * js/lake.js
 * Чаша горного озера на склоне: поиск площадки, вырезание неровной чаши,
 * расчёт уровня воды, глубины и точки перелива.
 * Вынесено из js/world.js. Экспорт: window.MapWorld.Lake.
 *
 * Использование:
 *   MapWorld.Lake.build(elevation, width, height, noiseLake, {
 *     peakX, peakY, originalPeak
 *   }) → {
 *     centerX, centerY, radius, placement, cut, level,
 *     lakeBasin : Uint8Array, lakeDepth : Float32Array,
 *     lakeSpillPoint : { x, y, elevation }
 *   }
 * Мутирует `elevation` (вырезает чашу) на месте.
 * `elevation` — Float32Array raw 0..1, `noiseLake` — MapWorld.RNG.SimplexNoise.
 */

window.MapWorld = window.MapWorld || {};

(function (MapWorld) {
  'use strict';

  const SEA_LEVEL = 0.30;  // синхронно с MapWorld.World.SEA_LEVEL

  // ---------- Параметры чаши горного озера ----------

  const LAKE_SEARCH_MIN       = 6.0;   // клетки от вершины
  const LAKE_SEARCH_MAX       = 8.5;
  const LAKE_SEARCH_WIDE_MIN  = 4.5;   // страховочный расширенный поиск
  const LAKE_SEARCH_WIDE_MAX  = 11.0;
  const LAKE_RIM_RADIUS       = 4.8;   // радиус чаши (подобран под площадь озера)
  const LAKE_SUMMIT_RADIUS    = 3.0;   // крайний случай: чаша у вершины
  const LAKE_FREEBOARD        = 0.006; // raw, ~10 м ниже кромки
  const LAKE_CENTER_DEPTH     = 0.12;  // raw, ~200 м воды над центром
  const LAKE_MIN_CUT          = 0.18;  // raw
  const LAKE_MAX_CUT          = 0.30;  // raw
  const LAKE_WIDE_MAX_CUT     = 0.34;  // raw, для расширенного поиска
  const LAKE_MIN_AREA         = 14;    // клеток
  const LAKE_MAX_AREA         = 50;
  const LAKE_TARGET_AREA      = 26;
  const LAKE_MIN_DIAMETER     = 4;
  const LAKE_MAX_DIAMETER     = 9;
  const LAKE_WARP_FBM         = 0.55;  // крупный шум границы
  const LAKE_WARP_FINE        = 0.18;  // мелкий шум границы
  const LAKE_BOUND_PAD        = 1.5;   // запас клеток вокруг чаши для заливки

  // ---------- Математические хелперы ----------

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t)  { return a + (b - a) * t; }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // ---------- Хелперы чаши ----------

  /** Билинейная выборка высоты в дробной точке сетки. */
  function bilinearElevation(elevation, width, height, x, y) {
    const xf = clamp(x, 0, width - 1);
    const yf = clamp(y, 0, height - 1);
    const x0 = Math.floor(xf);
    const y0 = Math.floor(yf);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = xf - x0;
    const ty = yf - y0;

    const e00 = elevation[y0 * width + x0];
    const e10 = elevation[y0 * width + x1];
    const e01 = elevation[y1 * width + x0];
    const e11 = elevation[y1 * width + x1];

    return lerp(lerp(e00, e10, tx), lerp(e01, e11, tx), ty);
  }

  /** Профиль чаши: 1 в центре, 0 за пределами радиуса, с неровной кромкой. */
  function lakeProfileAt(noise, cx, cy, radius, x, y) {
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);

    const warp = LAKE_WARP_FBM * MapWorld.RNG.fbm(
      noise, x * 0.55 + 31.7, y * 0.55 - 17.3, 3, 0.5
    ) + LAKE_WARP_FINE * noise.noise2D(
      x * 1.65 + 101.2, y * 1.65 - 53.4
    );

    return smoothstep(radius, 0, dist + warp);
  }

  /** Высота дна после пробного вырезания. */
  function lakeSurfaceAt(elevation, width, height, noise, cx, cy, radius, cut, x, y) {
    const base = bilinearElevation(elevation, width, height, x, y);
    const profile = lakeProfileAt(noise, cx, cy, radius, x, y);
    return Math.max(SEA_LEVEL, base - cut * profile);
  }

  /**
   * Кромка чаши: внешние клетки выреза.
   * Возвращает самую низкую точку (будущий перелив) и перепад кромки.
   */
  function lakeRimStats(elevation, width, height, noise, cx, cy, radius, cut) {
    const pad = radius + LAKE_BOUND_PAD + 0.5;
    const minX = Math.max(0, Math.floor(cx - pad));
    const maxX = Math.min(width - 1, Math.ceil(cx + pad));
    const minY = Math.max(0, Math.floor(cy - pad));
    const maxY = Math.min(height - 1, Math.ceil(cy + pad));

    let minRim = Infinity;
    let maxRim = -Infinity;
    let minRimX = cx;
    let minRimY = cy;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const profile = lakeProfileAt(noise, cx, cy, radius, x, y);
        if (profile <= 0) continue;

        let onRim = x === 0 || x === width - 1 || y === 0 || y === height - 1;

        if (!onRim && x > 0 &&
            lakeProfileAt(noise, cx, cy, radius, x - 1, y) <= 0) onRim = true;
        if (!onRim && x < width - 1 &&
            lakeProfileAt(noise, cx, cy, radius, x + 1, y) <= 0) onRim = true;
        if (!onRim && y > 0 &&
            lakeProfileAt(noise, cx, cy, radius, x, y - 1) <= 0) onRim = true;
        if (!onRim && y < height - 1 &&
            lakeProfileAt(noise, cx, cy, radius, x, y + 1) <= 0) onRim = true;

        if (!onRim) continue;

        const surface = lakeSurfaceAt(
          elevation, width, height, noise, cx, cy, radius, cut, x, y
        );
        if (surface < minRim) {
          minRim = surface;
          minRimX = x;
          minRimY = y;
        }
        if (surface > maxRim) maxRim = surface;
      }
    }

    return {
      min: minRim,
      max: maxRim,
      minX: minRimX,
      minY: minRimY,
      spread: maxRim - minRim
    };
  }

  /** Расстояние до ближайшей воды (океан/мелководье), в клетках. */
  function computeOceanDistance(elevation, width, height) {
    const count = width * height;
    const dist = new Float32Array(count);
    const queue = new Int32Array(count);
    let head = 0;
    let tail = 0;

    for (let i = 0; i < count; i++) {
      if (elevation[i] <= SEA_LEVEL) {
        dist[i] = 0;
        queue[tail++] = i;
      } else {
        dist[i] = Infinity;
      }
    }

    while (head < tail) {
      const i = queue[head++];
      const x = i % width;
      const y = (i / width) | 0;
      const nd = dist[i] + 1;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;

          const ni = ny * width + nx;
          if (nd < dist[ni]) {
            dist[ni] = nd;
            queue[tail++] = ni;
          }
        }
      }
    }

    return dist;
  }

  /** Заливает связную область вокруг центра, где дно ниже уровня. */
  function buildWaterMask(elevation, width, height, noise, cx, cy, radius, cut, level) {
    const count = width * height;
    const startIdx = cy * width + cx;

    if (lakeSurfaceAt(elevation, width, height, noise, cx, cy, radius, cut, cx, cy) >= level) {
      return null;
    }

    const mask = new Uint8Array(count);
    const queue = [startIdx];
    const cells = [{ x: cx, y: cy, idx: startIdx }];
    mask[startIdx] = 1;

    const minX = Math.max(0, Math.floor(cx - radius - LAKE_BOUND_PAD));
    const maxX = Math.min(width - 1, Math.ceil(cx + radius + LAKE_BOUND_PAD));
    const minY = Math.max(0, Math.floor(cy - radius - LAKE_BOUND_PAD));
    const maxY = Math.min(height - 1, Math.ceil(cy + radius + LAKE_BOUND_PAD));

    function visit(nx, ny) {
      const ni = ny * width + nx;
      if (mask[ni]) return;

      const surface = lakeSurfaceAt(
        elevation, width, height, noise, cx, cy, radius, cut, nx, ny
      );
      if (surface >= level) return;

      mask[ni] = 1;
      queue.push(ni);
      cells.push({ x: nx, y: ny, idx: ni });
    }

    let head = 0;
    while (head < queue.length) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx / width) | 0;

      if (x > minX) visit(x - 1, y);
      if (x < maxX) visit(x + 1, y);
      if (y > minY) visit(x, y - 1);
      if (y < maxY) visit(x, y + 1);
    }

    return {
      mask: mask,
      cells: cells,
      area: cells.length,
      diameter: componentDiameter(cells)
    };
  }

  function componentDiameter(cells) {
    let maxD2 = 0;
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i];
      for (let j = i + 1; j < cells.length; j++) {
        const b = cells[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxD2) maxD2 = d2;
      }
    }
    return Math.sqrt(maxD2);
  }

  /** Вершина не должна попадать в воду или примыкать к ней вплотную. */
  function isPeakClear(cells, peakX, peakY) {
    for (let i = 0; i < cells.length; i++) {
      const dx = cells[i].x - peakX;
      const dy = cells[i].y - peakY;
      if (dx * dx + dy * dy <= 2.25) return false;
    }
    return true;
  }

  // ---------- Поиск площадки и построение чаши ----------

  /**
   * Ищет лучшую площадку на склоне, вырезает чашу и считает воду.
   *
   * @param {Float32Array} elevation raw-высоты 0..1, мутируется на месте
   * @param {number} width
   * @param {number} height
   * @param {object} noiseLake MapWorld.RNG.SimplexNoise для неровности кромки
   * @param {{peakX:number, peakY:number, originalPeak:number}} ctx
   *        вершина до вырезания (координаты и высота)
   * @returns {{centerX:number, centerY:number, radius:number, placement:string,
   *           cut:number, level:number, lakeBasin:Uint8Array,
   *           lakeDepth:Float32Array, lakeSpillPoint:{x:number,y:number,elevation:number}}}
   */
  function build(elevation, width, height, noiseLake, ctx) {
    const peakX = ctx.peakX;
    const peakY = ctx.peakY;
    const originalPeak = ctx.originalPeak;
    const N = width * height;

    // --- Поиск площадки на склоне под чашу ---
    const oceanDist = computeOceanDistance(elevation, width, height);

    function evaluateCandidate(candidateX, candidateY, cfg) {
      const radius = cfg.radius || LAKE_RIM_RADIUS;

      if (!cfg.ignoreEdge &&
          (candidateX < 2 || candidateY < 2 ||
           candidateX >= width - 2 || candidateY >= height - 2)) {
        return null;
      }

      const idx = candidateY * width + candidateX;
      const centerElev = elevation[idx];
      if (centerElev < cfg.centerMin) return null;

      if (cfg.requireOceanDistance && oceanDist[idx] < radius + 2) return null;

      let cut = cfg.minCut;
      let rim = null;
      let level = 0;

      // Уровень воды и глубина выемки зависят друг от друга — ищем
      // неподвижную точку за несколько итераций.
      for (let iter = 0; iter < 6; iter++) {
        rim = lakeRimStats(
          elevation, width, height, noiseLake,
          candidateX, candidateY, radius, cut
        );
        if (!isFinite(rim.min)) return null;

        level = rim.min - LAKE_FREEBOARD;

        const centerProfile = Math.max(
          0.5,
          lakeProfileAt(noiseLake, candidateX, candidateY, radius, candidateX, candidateY)
        );
        const required = Math.max(
          cfg.minCut,
          (centerElev - (level - LAKE_CENTER_DEPTH)) / centerProfile
        );

        if (Math.abs(required - cut) < 0.0001) {
          cut = required;
          break;
        }
        cut = required;
      }

      if (!isFinite(cut) || cut > cfg.maxCut) return null;

      // Финальные кромки и уровень при найденной глубине.
      rim = lakeRimStats(
        elevation, width, height, noiseLake,
        candidateX, candidateY, radius, cut
      );
      if (!isFinite(rim.min)) return null;
      level = rim.min - LAKE_FREEBOARD;

      if (level <= SEA_LEVEL + 0.01) return null;

      const trial = buildWaterMask(
        elevation, width, height, noiseLake,
        candidateX, candidateY, radius, cut, level
      );
      if (!trial) return null;
      if (trial.area < cfg.minArea || trial.area > cfg.maxArea) return null;
      if (trial.diameter < cfg.minDiameter || trial.diameter > cfg.maxDiameter) return null;
      if (!cfg.allowPeakInWater && !isPeakClear(trial.cells, peakX, peakY)) return null;

      const dxPeak = candidateX - peakX;
      const dyPeak = candidateY - peakY;
      const distPeak = Math.sqrt(dxPeak * dxPeak + dyPeak * dyPeak);
      const drop = originalPeak - centerElev;
      const rimSpread = rim.spread;

      const rimScore      = 1 - clamp(rimSpread / 0.22, 0, 1);
      const cutScore      = 1 - clamp(cut / cfg.maxCut, 0, 1);
      const areaScore     = 1 - clamp(Math.abs(trial.area - LAKE_TARGET_AREA) / 18, 0, 1);
      const diameterScore = 1 - clamp(Math.abs(trial.diameter - 6) / 3.5, 0, 1);
      const dropScore     = 1 - clamp(Math.abs(drop - 0.09) / 0.12, 0, 1);
      const oceanScore    = clamp(oceanDist[idx] / 30, 0, 1);
      const distanceScore = 1 - clamp(Math.abs(distPeak - 7) / 3, 0, 1);

      const score = 3 * rimScore + 2 * cutScore + 1.5 * areaScore +
                    diameterScore + 1.5 * dropScore + oceanScore + distanceScore;

      return {
        cx: candidateX,
        cy: candidateY,
        radius: radius,
        cut: cut,
        level: level,
        minRim: rim.min,
        maxRim: rim.max,
        rimSpread: rimSpread,
        area: trial.area,
        diameter: trial.diameter,
        score: score,
        placement: cfg.placement
      };
    }

    function findLakeSite() {
      const searches = [
        {
          minDist: LAKE_SEARCH_MIN,
          maxDist: LAKE_SEARCH_MAX,
          centerMin: 0.68,
          minArea: LAKE_MIN_AREA,
          maxArea: LAKE_MAX_AREA,
          minDiameter: LAKE_MIN_DIAMETER,
          maxDiameter: LAKE_MAX_DIAMETER,
          minCut: LAKE_MIN_CUT,
          maxCut: LAKE_MAX_CUT,
          requireOceanDistance: true,
          ignoreEdge: false,
          allowPeakInWater: false,
          placement: 'slope'
        },
        {
          minDist: LAKE_SEARCH_WIDE_MIN,
          maxDist: LAKE_SEARCH_WIDE_MAX,
          centerMin: 0.62,
          minArea: 10,
          maxArea: 70,
          minDiameter: 3,
          maxDiameter: 11,
          minCut: LAKE_MIN_CUT,
          maxCut: LAKE_WIDE_MAX_CUT,
          requireOceanDistance: true,
          ignoreEdge: false,
          allowPeakInWater: false,
          placement: 'slope'
        },
        {
          minDist: 0,
          maxDist: 0,
          centerMin: 0,
          minArea: 1,
          maxArea: 200,
          minDiameter: 0,
          maxDiameter: 20,
          minCut: LAKE_MIN_CUT,
          maxCut: 0.50,
          requireOceanDistance: false,
          ignoreEdge: true,
          allowPeakInWater: true,
          placement: 'summit',
          radius: LAKE_SUMMIT_RADIUS
        }
      ];

      for (let s = 0; s < searches.length; s++) {
        const cfg = searches[s];
        const minD2 = cfg.minDist * cfg.minDist;
        const maxD2 = cfg.maxDist * cfg.maxDist;
        let best = null;

        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const dx = x - peakX;
            const dy = y - peakY;
            const d2 = dx * dx + dy * dy;
            if (d2 < minD2 || d2 > maxD2) continue;

            const candidate = evaluateCandidate(x, y, cfg);
            if (candidate && (!best || candidate.score > best.score)) {
              best = candidate;
            }
          }
        }

        if (best) return best;
      }

      return null;
    }

    let placement = findLakeSite();
    if (!placement) {
      // Крайний страховочный случай: маленькая чаша прямо у вершины.
      placement = {
        cx: peakX,
        cy: peakY,
        radius: LAKE_SUMMIT_RADIUS,
        cut: LAKE_MIN_CUT,
        level: originalPeak - LAKE_MIN_CUT - LAKE_CENTER_DEPTH,
        minRim: originalPeak,
        maxRim: originalPeak,
        rimSpread: 0,
        area: 0,
        diameter: 0,
        score: 0,
        placement: 'summit'
      };
    }

    // --- Вырезаем неровную чашу ---
    const lakeR = placement.radius;
    const cutPad = lakeR + LAKE_BOUND_PAD + 0.5;
    const cutMinX = Math.max(0, Math.floor(placement.cx - cutPad));
    const cutMaxX = Math.min(width - 1, Math.ceil(placement.cx + cutPad));
    const cutMinY = Math.max(0, Math.floor(placement.cy - cutPad));
    const cutMaxY = Math.min(height - 1, Math.ceil(placement.cy + cutPad));

    for (let y = cutMinY; y <= cutMaxY; y++) {
      for (let x = cutMinX; x <= cutMaxX; x++) {
        const dx = x - placement.cx;
        const dy = y - placement.cy;
        if (dx * dx + dy * dy > cutPad * cutPad) continue;

        const profile = lakeProfileAt(
          noiseLake, placement.cx, placement.cy, lakeR, x, y
        );
        if (profile <= 0) continue;

        const i = y * width + x;
        elevation[i] = Math.max(SEA_LEVEL, elevation[i] - placement.cut * profile);
      }
    }

    // --- Уровень воды и точка перелива по фактической кромке ---
    const rim = lakeRimStats(
      elevation, width, height, noiseLake,
      placement.cx, placement.cy, lakeR, 0
    );

    let lakeLevel = rim.min - LAKE_FREEBOARD;
    let fill = buildWaterMask(
      elevation, width, height, noiseLake,
      placement.cx, placement.cy, lakeR, 0, lakeLevel
    );

    if (!fill) {
      lakeLevel = placement.level;
      fill = buildWaterMask(
        elevation, width, height, noiseLake,
        placement.cx, placement.cy, lakeR, 0, lakeLevel
      );
    }

    if (!fill) {
      fill = { cells: [], mask: new Uint8Array(N) };
    }

    // Самая низкая точка кромки — будущий исток реки. Уровень уже ниже
    // неё на LAKE_FREEBOARD, поэтому вода гарантированно не переливается.
    const spillIdx = clamp(rim.minY, 0, height - 1) * width +
                     clamp(rim.minX, 0, width - 1);

    const lakeBasin = new Uint8Array(N);
    const lakeDepth = new Float32Array(N);

    for (let c = 0; c < fill.cells.length; c++) {
      const cell = fill.cells[c];
      const depth = lakeLevel - elevation[cell.idx];
      if (depth <= 0) continue;
      lakeBasin[cell.idx] = 1;
      lakeDepth[cell.idx] = depth;
    }

    const lakeSpillPoint = {
      x: spillIdx % width,
      y: (spillIdx / width) | 0,
      elevation: elevation[spillIdx]
    };

    return {
      centerX: placement.cx,
      centerY: placement.cy,
      radius: placement.radius,
      placement: placement.placement,
      cut: placement.cut,
      level: lakeLevel,
      lakeBasin: lakeBasin,
      lakeDepth: lakeDepth,
      lakeSpillPoint: lakeSpillPoint
    };
  }

  // ---------- Живое озеро: чистые функции уровня воды (без состояния) ----------
  // Статичная чаша (lakeBasin/lakeDepth/lakeLevel) НЕ меняется. Текущая вода —
  // отдельный слой поверх чаши: уровень `waterLevel` (raw-высота поверхности).
  // Объём воды `volume` — сумма (waterLevel − дно) по мокрым клеткам (1 клетка = 1).
  // Мокрая клетка чаши: дно строго ниже текущего уровня. Озеро не биом.

  /** Клетки чаши `{x, y, index}` (статичный слой lakeBasin). */
  function basinCellsOf(world) {
    const cells = [];
    if (!world || !world.lakeBasin) return cells;
    const W = world.width, H = world.height;
    const basin = world.lakeBasin;
    const n = Math.min(basin.length, W * H);
    for (let i = 0; i < n; i++) {
      if (basin[i]) cells.push({ x: i % W, y: (i / W) | 0, index: i });
    }
    return cells;
  }

  /** Дна клеток чаши по возрастанию. */
  function basinBottomsOf(world) {
    const bottoms = [];
    if (!world || !world.lakeBasin || !world.elevation) return bottoms;
    const basin = world.lakeBasin;
    const elev = world.elevation;
    const n = Math.min(basin.length, elev.length);
    for (let i = 0; i < n; i++) {
      if (basin[i]) bottoms.push(elev[i]);
    }
    bottoms.sort(function (a, b) { return a - b; });
    return bottoms;
  }

  /** Минимальное дно чаши (глубочайшая клетка). */
  function minBottomOf(world, bottoms) {
    const list = bottoms || basinBottomsOf(world);
    return list.length ? list[0] : 0;
  }

  /** Верхний предел уровня: raw-высота точки перелива. */
  function spillLimitOf(world) {
    if (world && world.lakeSpillPoint && typeof world.lakeSpillPoint.elevation === 'number') {
      return world.lakeSpillPoint.elevation;
    }
    return Infinity;
  }

  /** Объём воды при уровне `level`: Σ (level − дно) по мокрым клеткам. */
  function volumeFromLevel(world, level, bottoms) {
    const list = bottoms || basinBottomsOf(world);
    let volume = 0;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b < level) volume += level - b;
      else break;   // список по возрастанию
    }
    return volume;
  }

  /**
   * Уровень воды по объёму (обратная к volumeFromLevel).
   * `maxLevel` — верхний зажим (точка перелива); при переполнении — `maxLevel`.
   * При нулевом объёме — минимальное дно чаши (сухо).
   */
  function levelFromVolume(world, volume, maxLevel, bottoms) {
    const list = bottoms || basinBottomsOf(world);
    if (!list.length) return 0;
    const floor = list[0];
    const cap = (typeof maxLevel === 'number' && isFinite(maxLevel)) ? maxLevel : list[list.length - 1];
    let v = volume;
    if (!isFinite(v) || v <= 0) return floor;
    const full = volumeFromLevel(world, cap, list);
    if (v >= full) return cap;
    // Монотонная volumeFromLevel → двоичный поиск уровня.
    let lo = floor, hi = cap;
    for (let iter = 0; iter < 60; iter++) {
      const mid = (lo + hi) / 2;
      if (volumeFromLevel(world, mid, list) < v) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /** Максимальный объём чаши (уровень = точка перелива). */
  function capacityOf(world, bottoms) {
    const cap = spillLimitOf(world);
    return volumeFromLevel(world, isFinite(cap) ? cap : (bottoms && bottoms.length ? bottoms[bottoms.length - 1] : 0), bottoms);
  }

  /** Клетка чаши сейчас под водой? (дно строго ниже уровня) */
  function isWaterAtLevel(world, x, y, level) {
    if (!world || !world.lakeBasin || !world.elevation) return false;
    const X = Math.floor(x), Y = Math.floor(y);
    if (X < 0 || Y < 0 || X >= world.width || Y >= world.height) return false;
    const i = Y * world.width + X;
    if (!world.lakeBasin[i]) return false;
    return world.elevation[i] < level;
  }

  /** Текущая глубина воды в клетке (raw); 0 — если клетка сухая. */
  function depthAtLevel(world, x, y, level) {
    if (!isWaterAtLevel(world, x, y, level)) return 0;
    const i = Math.floor(y) * world.width + Math.floor(x);
    return Math.max(0, level - world.elevation[i]);
  }

  /** Мокрые клетки чаши при уровне `level`: `{x, y, index}`. */
  function waterCellsAtLevel(world, level) {
    const cells = [];
    if (!world || !world.lakeBasin || !world.elevation) return cells;
    const W = world.width, H = world.height;
    const basin = world.lakeBasin, elev = world.elevation;
    const n = Math.min(basin.length, W * H);
    for (let i = 0; i < n; i++) {
      if (basin[i] && elev[i] < level) cells.push({ x: i % W, y: (i / W) | 0, index: i });
    }
    return cells;
  }

  /** Перевод raw-уровня в метры над уровнем моря (как world.getElevationMeters). */
  function levelToMeters(world, rawLevel) {
    const GeoWorld = MapWorld.World || {};
    const SEA = (typeof GeoWorld.SEA_LEVEL === 'number') ? GeoWorld.SEA_LEVEL : SEA_LEVEL;
    const BASE = (typeof GeoWorld.BASE_HEIGHT_M === 'number') ? GeoWorld.BASE_HEIGHT_M : 1;
    const MOUNTAIN = (typeof GeoWorld.MOUNTAIN_HEIGHT_M === 'number') ? GeoWorld.MOUNTAIN_HEIGHT_M : 1200;
    const peak = (world && typeof world.peakElevation === 'number') ? world.peakElevation : 1;
    if (!isFinite(rawLevel) || rawLevel <= SEA) return 0;
    if (peak <= SEA) return 0;
    const t = (rawLevel - SEA) / (peak - SEA);
    return Math.round(BASE + t * (MOUNTAIN - BASE));
  }

  MapWorld.Lake = {
    SEA_LEVEL: SEA_LEVEL,
    LAKE_RIM_RADIUS: LAKE_RIM_RADIUS,
    LAKE_FREEBOARD: LAKE_FREEBOARD,
    LAKE_CENTER_DEPTH: LAKE_CENTER_DEPTH,
    build: build,
    // Живое озеро (чистые функции над статичной чашей):
    basinCellsOf: basinCellsOf,
    basinBottomsOf: basinBottomsOf,
    minBottomOf: minBottomOf,
    spillLimitOf: spillLimitOf,
    volumeFromLevel: volumeFromLevel,
    levelFromVolume: levelFromVolume,
    capacityOf: capacityOf,
    isWaterAtLevel: isWaterAtLevel,
    depthAtLevel: depthAtLevel,
    waterCellsAtLevel: waterCellsAtLevel,
    levelToMeters: levelToMeters
  };

  // Сохраняем обратную совместимость публичного API MapWorld.World.
  if (MapWorld.World) {
    MapWorld.World.LAKE_RIM_RADIUS = LAKE_RIM_RADIUS;
    MapWorld.World.LAKE_FREEBOARD = LAKE_FREEBOARD;
    MapWorld.World.LAKE_CENTER_DEPTH = LAKE_CENTER_DEPTH;
  }
})(window.MapWorld);
