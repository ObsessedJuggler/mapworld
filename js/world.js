/**
 * js/world.js
 * Данные сетки мира, генерация рельефа (остров, гора) и классификация биомов.
 * Чаша озера вынесена в `js/lake.js`.
 * Экспорт: window.MapWorld.World.
 *
 * Контракт мира:
 *   { seed, width, height,
 *     elevation : Float32Array   // rawElevation 0..1 после вырезания чаши
 *     biome     : Uint8Array     // 0..5, по исходному рельефу до вырезания
 *     peak      : { x, y, elevation }  // реальная вершина после вырезания чаши
 *     peakElevation : number          // = peak.elevation (для getElevationMeters)
 *     lakeCenter : { x, y }           // центр чаши на склоне
 *     lakeRadius : number             // радиус чаши (~4.8)
 *     lakeLevel : number              // статичный уровень воды озера в raw-высоте
 *     lakeLevelMeters : number        // тот же уровень в метрах
 *     lakeBasin : Uint8Array          // 1 — клетка чаши (вода рисуется отдельным слоем)
 *     lakeDepth : Float32Array        // глубина озера в raw
 *     lakeSpillPoint : { x, y, elevation } // самая низкая точка кромки
 *     lakePlacement : 'slope' | 'summit'   // где построена чаша
 *     seaLevel  : number               // 0.30
 *     getElevation(x,y)         — rawElevation 0..1
 *     getElevationMeters(x,y)   — метры над уровнем моря (0 для воды)
 *     isLakeBasin(x,y)          — клетка входит в озеро
 *     getLakeDepthMeters(x,y)   — глубина озера в метрах
 *     getBiome(x,y), getBiomeLabel(x,y) }
 *
 * Важно: климат, облака, дождь и круговорот воды в MapWorld не переносились.
 * Мир статичен: после генерации `elevation`, `lakeBasin` и `lakeDepth` не меняются.
 */

window.MapWorld = window.MapWorld || {};

(function (MapWorld) {
  'use strict';

  const DEFAULT_SIZE = 120;

  // Биомы снизу вверх. Два водных: Океан и Мелководье.
  const BIOME_THRESHOLDS = [0.22, 0.30, 0.36, 0.55, 0.72];
  const BIOME_NAMES      = ['Океан', 'Мелководье', 'Пляж', 'Трава', 'Лес', 'Скала'];
  const BIOME_KEYS       = ['ocean', 'shallow', 'beach', 'grass', 'forest', 'rock'];

  const SEA_LEVEL          = 0.30;    // выше — суша
  const BASE_HEIGHT_M      = 1;       // пляж у кромки
  const MOUNTAIN_HEIGHT_M  = 1200;    // вершина

  // ---------- Математические хелперы ----------

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t)  { return a + (b - a) * t; }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // ---------- Классификация биомов ----------

  function getBiomeIndex(elev) {
    if (elev < BIOME_THRESHOLDS[0]) return 0;  // Океан
    if (elev < BIOME_THRESHOLDS[1]) return 1;  // Мелководье
    if (elev < BIOME_THRESHOLDS[2]) return 2;  // Пляж
    if (elev < BIOME_THRESHOLDS[3]) return 3;  // Трава
    if (elev < BIOME_THRESHOLDS[4]) return 4;  // Лес
    return 5;                                   // Скала
  }

  // ---------- Поиск вершины ----------

  function findPeakCell(elevation, count) {
    let idx = 0;
    let value = -1;
    for (let i = 0; i < count; i++) {
      if (elevation[i] > value) {
        value = elevation[i];
        idx = i;
      }
    }
    return { idx: idx, value: value };
  }

  // ---------- Основная генерация ----------

  /**
   * Генерирует статичный мир по seed.
   * Алгоритм и константы при переносе не менялись: одинаковый seed даёт тот же остров.
   *
   * @param {string|number} seed
   * @param {number} width
   * @param {number} height
   * @returns {object} world
   */
  function generate(seed, width, height) {
    width  = width  || DEFAULT_SIZE;
    height = height || DEFAULT_SIZE;

    const RNG = MapWorld.RNG;
    const noiseShape    = new RNG.SimplexNoise(seed + '::shape');
    const noiseDetail   = new RNG.SimplexNoise(seed + '::detail');
    const noiseMountain = new RNG.SimplexNoise(seed + '::mountain');
    const noiseLake     = new RNG.SimplexNoise(seed + '::lake');

    const N = width * height;
    const elevation = new Float32Array(N);

    const cx = (width  - 1) / 2;
    const cy = (height - 1) / 2;
    const normScale = 2 / Math.min(width, height);

    // --- 1. Формирование рельефа: остров + гора + хребты ---
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const nx = (x - cx) * normScale;
        const ny = (y - cy) * normScale;

        const shapeN  = RNG.fbm(noiseShape,  nx * 1.4, ny * 1.4, 4, 0.55);
        const detailN = RNG.fbm(noiseDetail, nx * 4.0, ny * 4.0, 4, 0.50);

        const warpedRadius = Math.sqrt(nx * nx + ny * ny)
                           + shapeN * 0.28
                           + detailN * 0.06;

        const landMask = smoothstep(0.92, 0.30, warpedRadius);

        const lowlandBase = landMask * (0.40 + 0.10 * (detailN * 0.5 + 0.5));

        const massifN      = RNG.fbm(noiseShape, nx * 1.1 + 7.3, ny * 1.1 + 2.1, 3, 0.5);
        const massifRadius = Math.sqrt(nx * nx + ny * ny) + massifN * 0.16;

        let peakMask = smoothstep(0.62, 0.02, massifRadius);
        peakMask = Math.pow(peakMask, 1.35);

        const ridgeRaw = RNG.fbm(noiseMountain, nx * 5.2 + 50, ny * 5.2 + 50, 5, 0.55);
        const ridge    = Math.pow(1 - Math.abs(ridgeRaw), 1.4);

        const mountainElev = peakMask * (0.86 + 0.14 * ridge);

        let elev = Math.max(lowlandBase, mountainElev);
        elevation[y * width + x] = clamp(elev, 0, 1);
      }
    }

    // --- 2. Гарантированная полоса воды по периметру ---
    const borderFade = 8;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dEdge = Math.min(x, y, width - 1 - x, height - 1 - y);
        if (dEdge < borderFade) {
          const t = dEdge / borderFade;
          const cap = lerp(0.05, 0.30, t * t);
          const i = y * width + x;
          if (elevation[i] > cap) elevation[i] = cap;
        }
      }
    }

    // --- 3. Настоящая вершина — до вырезания чаши ---
    const summit = findPeakCell(elevation, N);
    const peakX = summit.idx % width;
    const peakY = (summit.idx / width) | 0;
    const originalPeak = summit.value;

    // --- 4. Биомы классифицируются по исходному рельефу ---
    const biome = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      biome[i] = getBiomeIndex(elevation[i]);
    }

    // --- 5. Чаша горного озера на склоне (поиск, вырезание, статичная вода) ---
    const lake = MapWorld.Lake.build(elevation, width, height, noiseLake, {
      peakX: peakX,
      peakY: peakY,
      originalPeak: originalPeak
    });

    // --- 6. Реальная вершина после вырезания чаши ---
    const actualSummit = findPeakCell(elevation, N);
    const actualPeakX = actualSummit.idx % width;
    const actualPeakY = (actualSummit.idx / width) | 0;
    const actualPeak = actualSummit.value;

    function toMeters(raw) {
      if (raw <= SEA_LEVEL) return 0;
      if (actualPeak <= SEA_LEVEL) return 0;
      const t = (raw - SEA_LEVEL) / (actualPeak - SEA_LEVEL);
      return Math.round(BASE_HEIGHT_M + t * (MOUNTAIN_HEIGHT_M - BASE_HEIGHT_M));
    }

    // --- 7. Объект мира с удобным API ---
    const world = {
      seed: seed,
      width: width,
      height: height,
      elevation: elevation,
      biome: biome,
      peak: { x: actualPeakX, y: actualPeakY, elevation: actualPeak },
      peakElevation: actualPeak,
      seaLevel: SEA_LEVEL,
      lakeCenter: { x: lake.centerX, y: lake.centerY },
      lakeRadius: lake.radius,
      lakeLevel: lake.level,
      lakeLevelMeters: toMeters(lake.level),
      lakeBasin: lake.lakeBasin,
      lakeDepth: lake.lakeDepth,
      lakeSpillPoint: lake.lakeSpillPoint,
      lakePlacement: lake.placement,

      getElevation: function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return 0;
        return elevation[y * width + x];
      },

      /**
       * Высота над уровнем моря в метрах.
       * Вода (elev ≤ 0.30) — строго 0 м.
       * Суша: линейно от 1 м на кромке пляжа до 1200 м на actualPeak.
       * Для клеток озера возвращается высота сухого дна; поверхность воды — `lakeLevelMeters`.
       */
      getElevationMeters: function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return 0;
        return toMeters(elevation[y * width + x]);
      },

      isLakeBasin: function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return false;
        return lake.lakeBasin[y * width + x] === 1;
      },

      /** Глубина озера в метрах; на суше — 0. */
      getLakeDepthMeters: function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return 0;
        const i = y * width + x;
        if (!lake.lakeBasin[i]) return 0;

        const span = actualPeak - SEA_LEVEL;
        if (span <= 0) return 0;

        const meters = Math.round((lake.lakeDepth[i] / span) * (MOUNTAIN_HEIGHT_M - BASE_HEIGHT_M));
        return meters > 0 ? meters : 1;
      },

      getBiome: function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return 0;
        return biome[y * width + x];
      },

      getBiomeLabel: function (x, y) {
        return BIOME_NAMES[this.getBiome(x, y)];
      }
    };

    return world;
  }

  MapWorld.World = {
    DEFAULT_SIZE: DEFAULT_SIZE,
    BIOME_THRESHOLDS: BIOME_THRESHOLDS,
    BIOME_NAMES: BIOME_NAMES,
    BIOME_KEYS: BIOME_KEYS,
    SEA_LEVEL: SEA_LEVEL,
    BASE_HEIGHT_M: BASE_HEIGHT_M,
    MOUNTAIN_HEIGHT_M: MOUNTAIN_HEIGHT_M,
    generate: generate,
    getBiomeIndex: getBiomeIndex,
    clamp: clamp,
    smoothstep: smoothstep,
    lerp: lerp
  };
})(window.MapWorld);
