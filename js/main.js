/**
 * js/main.js
 * Экраны приложения, генерация мира по Seed, HUD, инспектор клетки,
 * PNG-экспорт и сохранение последнего seed. Без RAF-цикла: карта статична.
 *
 * Экспорт: window.MapWorld.Main.
 */

window.MapWorld = window.MapWorld || {};

(function (MapWorld) {
  'use strict';

  const LOADER_MS = 1600;
  const STORAGE_SEED = 'mapworld.lastSeed';

  let canvas = null;
  let world = null;
  let isLoading = false;
  let loadingTimers = [];
  let gameScreenActive = false;

  // ---------- Утилиты ----------

  function fmtCoord(v) { return v > 0 ? '+' + v : String(v); }

  function randomSeedString() {
    const A = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < 8; i++) s += A[Math.floor(Math.random() * A.length)];
    return s;
  }

  function showScreen(name) {
    const screens = document.querySelectorAll('.screen');
    for (let i = 0; i < screens.length; i++) screens[i].classList.remove('active');
    const target = document.getElementById('screen-' + name);
    if (target) target.classList.add('active');
    gameScreenActive = (name === 'game');
  }

  function fitCanvas() {
    if (!canvas) return;
    const pad = 40;
    const size = Math.max(240, Math.min(window.innerWidth - pad, window.innerHeight - pad));
    canvas.width = size;
    canvas.height = size;
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    if (world) MapWorld.Renderer.blit();
  }

  function hideInspector() {
    const el = document.getElementById('inspector');
    if (el) el.classList.add('hidden');
  }

  function saveLastSeed(seed) {
    try { localStorage.setItem(STORAGE_SEED, String(seed)); } catch (e) { /* file:// может запретить */ }
  }

  function loadLastSeed() {
    try { return localStorage.getItem(STORAGE_SEED); } catch (e) { return null; }
  }

  function updateSeedBadge() {
    const el = document.getElementById('seedBadge');
    if (el) el.textContent = world ? 'seed: ' + world.seed : 'seed: —';
  }

  function updateWorldStats() {
    const el = document.getElementById('worldStats');
    if (!el) return;
    if (!world) { el.textContent = '—'; return; }

    let lakeArea = 0;
    for (let i = 0; i < world.lakeBasin.length; i++) {
      if (world.lakeBasin[i]) lakeArea++;
    }
    const peakM = world.getElevationMeters(world.peak.x, world.peak.y);
    el.textContent = 'Вершина ' + peakM + ' м · Озеро ' + lakeArea + ' кл.';
  }

  // ---------- Инспектор ----------

  function fillInspector(gx, gy) {
    const cxOff = Math.floor(world.width / 2);
    const cyOff = Math.floor(world.height / 2);
    const dispX = gx - cxOff;
    const dispY = cyOff - gy;

    // Озеро статично: все клетки чаши залиты до world.lakeLevel.
    const inBasin = world.isLakeBasin(gx, gy);
    const elevM = inBasin ? world.lakeLevelMeters : world.getElevationMeters(gx, gy);
    const depthM = inBasin ? world.getLakeDepthMeters(gx, gy) : 0;

    document.getElementById('inspXY').textContent    = '(' + fmtCoord(dispX) + ', ' + fmtCoord(dispY) + ')';
    document.getElementById('inspElev').textContent  = elevM + ' м';
    document.getElementById('inspDepth').textContent = inBasin ? depthM + ' м' : '—';
    document.getElementById('inspBiome').textContent = world.getBiomeLabel(gx, gy);

    const el = document.getElementById('inspector');
    if (el) el.classList.remove('hidden');
  }

  function onMouseMove(e) {
    if (!world) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    if (mx < 0 || my < 0 || mx >= rect.width || my >= rect.height) {
      hideInspector();
      return;
    }
    const gx = Math.floor(mx / rect.width * world.width);
    const gy = Math.floor(my / rect.height * world.height);
    if (gx < 0 || gy < 0 || gx >= world.width || gy >= world.height) {
      hideInspector();
      return;
    }
    fillInspector(gx, gy);
  }

  // ---------- PNG-экспорт ----------

  function exportPng() {
    if (!world || !canvas) return;
    const safeSeed = String(world.seed).replace(/[^\w.-]+/g, '_').slice(0, 48) || 'island';
    const link = document.createElement('a');
    link.download = 'mapworld-' + safeSeed + '.png';
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // ---------- Поток экранов ----------

  function createWorld(seed) {
    if (isLoading) return;
    isLoading = true;
    saveLastSeed(seed);
    hideInspector();

    const loaderCanvas = document.getElementById('loaderCanvas');
    showScreen('loading');
    MapWorld.Loader.start(loaderCanvas);
    updateSeedBadge();

    loadingTimers.push(setTimeout(function () {
      try {
        world = MapWorld.World.generate(String(seed), MapWorld.World.DEFAULT_SIZE, MapWorld.World.DEFAULT_SIZE);
        MapWorld.Renderer.setWorld(world);
        updateWorldStats();
      } catch (err) {
        console.error('MapWorld: не удалось сгенерировать мир', err);
        world = null;
      }
    }, 60));

    loadingTimers.push(setTimeout(function () {
      MapWorld.Loader.stop();
      loadingTimers = [];
      if (!world) {
        isLoading = false;
        showScreen('menu');
        return;
      }
      updateSeedBadge();
      showScreen('game');
      fitCanvas();
      isLoading = false;
    }, LOADER_MS));
  }

  function backToMenu() {
    MapWorld.Loader.stop();
    for (let i = 0; i < loadingTimers.length; i++) clearTimeout(loadingTimers[i]);
    loadingTimers = [];
    isLoading = false;
    hideInspector();
    showScreen('menu');
  }

  // ---------- События ----------

  function bindEvents() {
    const createBtn  = document.getElementById('createWorldBtn');
    const randomBtn  = document.getElementById('randomSeedBtn');
    const seedInput  = document.getElementById('seedInput');
    const backBtn    = document.getElementById('backToMenuBtn');
    const gridToggle = document.getElementById('gridToggle');
    const peakToggle = document.getElementById('peakToggle');
    const exportBtn  = document.getElementById('exportPngBtn');

    createBtn.addEventListener('click', function () {
      const s = (seedInput.value || '').trim() || 'mapworld';
      createWorld(s);
    });
    randomBtn.addEventListener('click', function () {
      seedInput.value = randomSeedString();
    });
    seedInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        const s = (seedInput.value || '').trim() || 'mapworld';
        createWorld(s);
      }
    });
    backBtn.addEventListener('click', backToMenu);
    gridToggle.addEventListener('change', function () {
      MapWorld.Renderer.setGridVisible(gridToggle.checked);
    });
    peakToggle.addEventListener('change', function () {
      MapWorld.Renderer.setPeakVisible(peakToggle.checked);
    });
    exportBtn.addEventListener('click', exportPng);

    canvas.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('mouseleave', hideInspector);

    window.addEventListener('resize', function () {
      if (gameScreenActive) fitCanvas();
    });
  }

  // ---------- Старт ----------

  function start() {
    canvas = document.getElementById('worldCanvas');
    MapWorld.Renderer.init(canvas);

    const gridToggle = document.getElementById('gridToggle');
    MapWorld.Renderer.setGridVisible(gridToggle ? gridToggle.checked : true);

    const peakToggle = document.getElementById('peakToggle');
    MapWorld.Renderer.setPeakVisible(peakToggle ? peakToggle.checked : false);

    const seedInput = document.getElementById('seedInput');
    const saved = loadLastSeed();
    if (seedInput && saved) seedInput.value = saved;

    bindEvents();
    showScreen('menu');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  MapWorld.Main = {
    getWorld: () => world
  };
})(window.MapWorld);
