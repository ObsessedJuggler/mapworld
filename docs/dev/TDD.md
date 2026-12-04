# MapWorld — Техническая архитектура (TDD)

## 1. Назначение и ограничения

MapWorld — статичный процедурный генератор островов в браузере. Пользователь
задаёт Seed, приложение строит рельеф, биомы и горное озеро и рисует карту
на Canvas 2D.

Ограничения:

- только `file://`: без ES-модулей, сборщиков, CDN и внешних ассетов;
- каждый модуль — IIFE, экспорт в `window.MapWorld.<Module>`;
- порядок подключения: `rng → lake → world → renderer → loader → main`;
- после генерации мир не меняется, RAF-цикл для карты не используется.

Климат, температура, облака, дождь, реки, подземные воды и круговорот воды
в архитектуру не входят. Точка перелива озера сохранена как данные для будущих
этапов, но вода из неё не течёт.

## 2. Поток данных

```
Seed (строка)
  → MapWorld.World.generate(seed, 120, 120)
      → MapWorld.RNG (шум, fbm)
      → рельеф elevation + биомы biome
      → MapWorld.Lake.build(...)  // вырезает чашу, считает воду
      → объект world
  → MapWorld.Renderer.setWorld(world)
      → buildTextures(seed)
      → renderMap(world)          // статичный mapCanvas 960×960
      → renderLakeLayer()         // отдельный lakeCanvas
      → blit()                    // видимый canvas + сетка + компас + флажок
  → MapWorld.Main                // экраны, HUD, инспектор, PNG
```

## 3. Модули

### 3.1 `js/rng.js` — `MapWorld.RNG`

| Метод | Назначение |
|---|---|
| `hashSeed(seed)` | FNV-1a, строка/число → uint32 |
| `mulberry32(seed)` | быстрый детерминированный ГПСЧ |
| `createRng(seed)` | `mulberry32(hashSeed(seed))` |
| `new SimplexNoise(seed)` | 2D-симплекс-шум с перемешанной таблицей |
| `noise.noise2D(x, y)` | значение ≈ `[-1, 1]` |
| `fbm(noise, x, y, octaves, persistence, lacunarity)` | фрактальная сумма октав |

Один и тот же Seed даёт одинаковую «карту шума». Зерно текстур также берётся
из Seed, поэтому весь кадр воспроизводим.

### 3.2 `js/world.js` — `MapWorld.World`

Константы: `DEFAULT_SIZE = 120`, `SEA_LEVEL = 0.30`,
`BIOME_THRESHOLDS = [0.22, 0.30, 0.36, 0.55, 0.72]`,
`BASE_HEIGHT_M = 1`, `MOUNTAIN_HEIGHT_M = 1200`.

`World.generate(seed, width, height) → world`

Алгоритм:

1. Четыре независимых шумовых поля: `::shape`, `::detail`, `::mountain`, `::lake`.
2. Маска острова: искажённый радиус + `smoothstep`; низменность и горный массив.
3. Гарантированная полоса воды по периметру (8 клеток).
4. Вершина до вырезания чаши.
5. Классификация биомов по исходному рельефу.
6. `Lake.build(...)` вырезает чашу и мутирует `elevation`.
7. Вершина после вырезания; перевод raw-высоты в метры.

Объект `world`:

| Поле | Тип | Смысл |
|---|---|---|
| `seed` | string | исходный Seed |
| `width`, `height` | number | 120×120 |
| `elevation` | Float32Array | raw 0..1 после вырезания чаши |
| `biome` | Uint8Array | 0..5 по рельефу до вырезания |
| `peak` | `{x, y, elevation}` | реальная вершина |
| `peakElevation` | number | `peak.elevation` для перевода в метры |
| `lakeCenter` | `{x, y}` | центр чаши |
| `lakeRadius` | number | радиус чаши |
| `lakeLevel` | number | статичный уровень воды (raw) |
| `lakeLevelMeters` | number | уровень воды в метрах |
| `lakeBasin` | Uint8Array | 1 — клетка чаши |
| `lakeDepth` | Float32Array | глубина в raw |
| `lakeSpillPoint` | `{x, y, elevation}` | низшая точка кромки |
| `lakePlacement` | `'slope'` | тип площадки |

| Метод | Возвращает |
|---|---|
| `getElevation(x, y)` | raw 0..1 |
| `getElevationMeters(x, y)` | метры над морем; вода — 0 |
| `isLakeBasin(x, y)` | клетка в чаше |
| `getLakeDepthMeters(x, y)` | глубина в метрах; суша — 0 |
| `getBiome(x, y)` | индекс 0..5 |
| `getBiomeLabel(x, y)` | русское название биома |

Инварианты: `peak` не в чаше; `lakeLevel < lakeSpillPoint.elevation`;
`lakePlacement === 'slope'`.

### 3.3 `js/lake.js` — `MapWorld.Lake`

`Lake.build(elevation, width, height, noiseLake, { peakX, peakY, originalPeak })`

Ищет площадку на склоне в 6–8.5 клетках от вершины, при неудаче расширяет поиск.
Вырезает неровную чашу, считает уровень, глубину и точку перелива.
Мутирует `elevation` на месте.

Возвращает:

```
{ centerX, centerY, radius, placement, cut, level,
  lakeBasin: Uint8Array, lakeDepth: Float32Array,
  lakeSpillPoint: { x, y, elevation } }
```

Дополнительные чистые функции (не создают состояние):

| Функция | Назначение |
|---|---|
| `basinCellsOf(world)` | клетки чаши `{x, y, index}` |
| `basinBottomsOf(world)` | дна клеток по возрастанию |
| `volumeFromLevel(world, level)` | объём при уровне |
| `levelFromVolume(world, volume, maxLevel)` | обратная функция |
| `isWaterAtLevel(world, x, y, level)` | мокрая ли клетка |
| `waterCellsAtLevel(world, level)` | мокрые клетки |
| `levelToMeters(world, rawLevel)` | raw → метры |

Рендер использует `waterCellsAtLevel(world, world.lakeLevel)`: озеро всегда
заполнено до статичного уровня.

### 3.4 `js/renderer.js` — статичная карта

`CELL = 8`, `TEX_SIZE = 128`, карта `960×960`.

`buildTextures(seed)` создаёт шесть текстур 128×128 детерминированно:
`ocean`, `shallow`, `beach`, `grass`, `forest`, `rock`.

`renderMap(world)`:

1. Тайлинг биомов: клетка 8×8 берётся из текстуры со смещением `(x*8 % 128, y*8 % 128)`.
2. Hillshading по соседям: `shade = 1 + ((r−l) − (b−t)) * 4.5`, зажим `0.6..1.5`.
   Свет с ЮЗ, тени на СВ.
3. Акценты: глубина океана, мелководье, затемнение скал.
4. Изолинии с шагом `0.05` (если сетка включена).

`drawLake(ctx, world, level, cells)` рисует воду отдельным слоем:
цвет от `rgb(104,184,176)` к `rgb(28,86,116)`, светлый берег и редкие блики.
`renderLakeLayer()` очищает `lakeCanvas` и заливает чашу при `world.lakeLevel`.

### 3.5 `js/renderer.js` — оверлеи и API

`blit()` собирает кадр в видимый canvas:

```
mapCanvas → lakeCanvas → сетка → tint → компас → флажок вершины
```

| API | Назначение |
|---|---|
| `init(canvas)` | контекст и стартовые текстуры |
| `setWorld(world)` | текстуры по Seed, карта, слой озера |
| `blit()` | перерисовать видимый кадр |
| `setGridVisible(bool)` | сетка + изолинии + компас |
| `setPeakVisible(bool)` | флажок и подпись высоты |
| `setTimeTint(tint)` | задел на суточный фильтр; по умолчанию `null` |
| `drawLake(...)` | заливка воды (экспорт для тестов/будущих слоёв) |
| `getMapCanvas()` | offscreen-карта 960×960 |
| `getLakeCanvas()` | offscreen-слой воды |

### 3.6 `js/loader.js` — `MapWorld.Loader`

`start(canvas)` / `stop()` — RAF-анимация только на экране загрузки.
Сцена: небо, солнце, склон, вода и рябь. Без облаков и дождя.
После `stop()` RAF отменяется, CPU не расходуется.

### 3.7 `js/main.js` — `MapWorld.Main`

- `start()` — инициализация Renderer, чтение последнего Seed, экран меню.
- `createWorld(seed)` — генерация через 60 мс, показ карты через `LOADER_MS = 1600`.
- `fillInspector(x, y)` — координаты от центра, высота, глубина, биом.
  Для клетки чаши высота — уровень воды, глубина — `getLakeDepthMeters`.
- `exportPng()` — `canvas.toDataURL('image/png')` и скачивание
  `mapworld-<seed>.png`.
- `localStorage['mapworld.lastSeed']` — последний Seed; ошибки доступа игнорируются.
- `MapWorld.Main.getWorld()` — текущий мир.

### 3.8 `index.html` и `css/style.css`

Три экрана: `#screen-menu`, `#screen-loading`, `#screen-game`.
HUD: `#gamePanel` (назад, сетка, вершина, PNG, Seed), `#legend`,
`#inspector`. Стиль тёмный, панели без скруглений, Canvas вписывается
в окно с отступом 40 px. На экранах уже 760 px легенда скрывается.

## 4. Проверка

`tools/validate.js` подключает `rng.js`, `lake.js`, `world.js` в Node
с заглушкой `global.window = {}` и проверяет на 200 Seed:

- длины и диапазоны `elevation`, `biome`, `lakeBasin`, `lakeDepth`;
- площадь озера `14..50`, поперечник `4..9` клеток;
- вершина на суше и вне чаши;
- `lakeLevel < lakeSpillPoint.elevation`;
- `lakePlacement === 'slope'`;
- число мокрых клеток при `lakeLevel` равно площади чаши.

Запуск: `node tools/validate.js`, `npm run check`,
быстрый вариант — `npm run check:quick` (50 Seed).

## 5. Ошибки и края

- `World.generate` может бросить исключение при повреждённых модулях;
  `main.js` ловит его, пишет в консоль и возвращает в меню.
- `localStorage` под `file://` может быть недоступен — все обращения в `try/catch`.
- Если файл открыт в старом браузере без `Canvas 2D`, приложение не запустится;
  целевые браузеры — актуальные Chrome, Edge, Firefox, Safari.
- PNG-экспорт использует видимый canvas: размер файла равен текущему размеру карты.
