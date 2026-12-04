/**
 * js/rng.js
 * Детерминированный генератор случайных чисел по Seed и 2D-шум (Симплекс).
 * Экспортирует всё в общее пространство имён window.MapWorld.RNG.
 */

// Инициализация общего пространства имён (без ES-модулей)
window.MapWorld = window.MapWorld || {};

(function (MapWorld) {
  'use strict';

  /**
   * Хэширует произвольный seed (строку или число) в 32-битное целое без знака.
   * Используется алгоритм FNV-1a — быстрый и достаточно «размешивающий».
   */
  function hashSeed(seed) {
    var str = String(seed == null ? '' : seed);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /**
   * PRNG mulberry32 — быстрый детерминированный генератор по 32-битному seed.
   * Возвращает функцию без аргументов, дающую псевдослучайное число в [0, 1).
   */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Создаёт функцию-генератор случайных чисел по произвольному seed.
   */
  function createRng(seed) {
    return mulberry32(hashSeed(seed));
  }

  // ---------------------------------------------------------------------------
  //  Симплекс-шум 2D (Stefan Gustavson, адаптировано под seed)
  // ---------------------------------------------------------------------------

  // Константы перехода «квадрат ↔ равносторонний треугольник»
  var F2 = 0.5 * (Math.sqrt(3) - 1);
  var G2 = (3 - Math.sqrt(3)) / 6;

  // 8 направлений градиента для 2D
  var GRAD2 = [
    [ 1,  1], [-1,  1], [ 1, -1], [-1, -1],
    [ 1,  0], [-1,  0], [ 0,  1], [ 0, -1]
  ];

  /**
   * Конструктор шумовой функции с собственным перемешанным permutation-массивом.
   * Один и тот же seed всегда даёт одинаковую «карту шума».
   */
  function SimplexNoise(seed) {
    var rand = createRng(seed);

    // 1. Прямая перестановка 0..255
    var p = new Uint8Array(256);
    for (var i = 0; i < 256; i++) p[i] = i;

    // 2. Перемешивание Фишера–Йетса (детерминированное по seed)
    for (var k = 255; k > 0; k--) {
      var j = Math.floor(rand() * (k + 1));
      var tmp = p[k]; p[k] = p[j]; p[j] = tmp;
    }

    // 3. Дублируем таблицу для удобных сдвигов без модуло
    var perm = new Uint8Array(512);
    var permMod8 = new Uint8Array(512);
    for (var m = 0; m < 512; m++) {
      perm[m] = p[m & 255];
      permMod8[m] = perm[m] % 8;
    }

    this.perm = perm;
    this.permMod8 = permMod8;
  }

  /**
   * 2D-симплекс-шум. Возвращает значение примерно в диапазоне [-1, 1].
   */
  SimplexNoise.prototype.noise2D = function (xin, yin) {
    var perm = this.perm;
    var permMod8 = this.permMod8;

    // 1. Наклоняем координаты и находим ячейку
    var s = (xin + yin) * F2;
    var i = Math.floor(xin + s);
    var j = Math.floor(yin + s);
    var t = (i + j) * G2;
    var X0 = i - t;
    var Y0 = j - t;
    var x0 = xin - X0;
    var y0 = yin - Y0;

    // 2. Определяем, в каком треугольнике ячейки лежит точка
    var i1, j1;
    if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }

    // 3. Смещения для второй и третьей вершин треугольника
    var x1 = x0 - i1 + G2;
    var y1 = y0 - j1 + G2;
    var x2 = x0 - 1 + 2 * G2;
    var y2 = y0 - 1 + 2 * G2;

    // 4. Хэш-координаты вершины
    var ii = i & 255;
    var jj = j & 255;

    // 5. Вклад каждой из трёх вершин (с затуханием t^4)
    var n0 = 0, n1 = 0, n2 = 0;

    var t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      var g0 = GRAD2[permMod8[ii + perm[jj]]];
      t0 *= t0;
      n0 = t0 * t0 * (g0[0] * x0 + g0[1] * y0);
    }
    var t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      var g1 = GRAD2[permMod8[ii + i1 + perm[jj + j1]]];
      t1 *= t1;
      n1 = t1 * t1 * (g1[0] * x1 + g1[1] * y1);
    }
    var t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      var g2 = GRAD2[permMod8[ii + 1 + perm[jj + 1]]];
      t2 *= t2;
      n2 = t2 * t2 * (g2[0] * x2 + g2[1] * y2);
    }

    // Нормировочный коэффициент ~70 даёт результат около [-1, 1]
    return 70 * (n0 + n1 + n2);
  };

  /**
   * Фрактальный шум (fBm) — сумма нескольких октав симплекс-шума.
   * Возвращает нормированное значение примерно в [-1, 1].
   *
   * @param {SimplexNoise} noise  — экземпляр шума
   * @param {number} x, y         — координаты
   * @param {number} octaves      — число октав (по умолчанию 4)
   * @param {number} persistence  — затухание амплитуды (по умолчанию 0.5)
   * @param {number} lacunarity   — рост частоты (по умолчанию 2.0)
   */
  function fbm(noise, x, y, octaves, persistence, lacunarity) {
    octaves = octaves || 4;
    persistence = (persistence == null) ? 0.5 : persistence;
    lacunarity = (lacunarity == null) ? 2.0 : lacunarity;

    var amp = 1;
    var freq = 1;
    var sum = 0;
    var norm = 0;

    for (var o = 0; o < octaves; o++) {
      sum += amp * noise.noise2D(x * freq, y * freq);
      norm += amp;
      amp *= persistence;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  // Экспорт в общее пространство имён
  MapWorld.RNG = {
    hashSeed: hashSeed,
    mulberry32: mulberry32,
    createRng: createRng,
    SimplexNoise: SimplexNoise,
    fbm: fbm
  };
})(window.MapWorld);