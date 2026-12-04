/**
 * tools/validate.js
 * Автоматическая проверка генерации мира на множестве seed.
 *
 * Запуск:
 *   node tools/validate.js
 *   node tools/validate.js --seeds=500
 *
 * Проверяет инварианты MapWorld:
 *   — размеры сетки и диапазоны elevation/biome;
 *   — площадь и поперечник озера;
 *   — вершина находится на суше и вне чаши;
 *   — lakeLevel строго ниже точки перелива;
 *   — чаша построена на склоне (placement === 'slope').
 *
 * Скрипт не требует браузера: модули подключаются с заглушкой `window`.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

global.window = {};

require(path.join(ROOT, 'js', 'rng.js'));
require(path.join(ROOT, 'js', 'lake.js'));
require(path.join(ROOT, 'js', 'world.js'));

const MapWorld = global.window.MapWorld;

function parseSeedsArg() {
  const arg = process.argv.find(function (a) { return a.indexOf('--seeds=') === 0; });
  if (!arg) return 200;
  const n = parseInt(arg.slice('--seeds='.length), 10);
  return isFinite(n) && n > 0 ? n : 200;
}

function lakeDiameter(cells) {
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }
  if (!cells.length) return 0;
  return Math.max(maxX - minX + 1, maxY - minY + 1);
}

function validateWorld(world) {
  const errors = [];
  const W = world.width;
  const H = world.height;
  const N = W * H;

  if (world.elevation.length !== N) errors.push('elevation: неверная длина');
  if (world.biome.length !== N) errors.push('biome: неверная длина');
  if (world.lakeBasin.length !== N) errors.push('lakeBasin: неверная длина');
  if (world.lakeDepth.length !== N) errors.push('lakeDepth: неверная длина');

  for (let i = 0; i < N; i++) {
    const e = world.elevation[i];
    if (!isFinite(e) || e < 0 || e > 1) {
      errors.push('elevation[' + i + '] вне диапазона: ' + e);
      break;
    }
    if (world.biome[i] > 5) {
      errors.push('biome[' + i + '] вне диапазона: ' + world.biome[i]);
      break;
    }
  }

  const cells = [];
  for (let i = 0; i < N; i++) {
    if (world.lakeBasin[i]) cells.push({ x: i % W, y: (i / W) | 0 });
  }
  const area = cells.length;
  const diameter = lakeDiameter(cells);

  if (area < 14 || area > 50) errors.push('площадь озера ' + area + ' вне 14..50');
  if (diameter < 4 || diameter > 9) errors.push('поперечник озера ' + diameter + ' вне 4..9');

  const peakIdx = world.peak.y * W + world.peak.x;
  if (world.lakeBasin[peakIdx]) errors.push('вершина попала в чашу озера');
  if (!(world.peak.elevation > world.seaLevel)) errors.push('вершина не выше уровня моря');
  if (!(world.lakeLevel < world.lakeSpillPoint.elevation)) {
    errors.push('lakeLevel не ниже точки перелива');
  }
  if (world.lakePlacement !== 'slope') {
    errors.push('чаша не на склоне: ' + world.lakePlacement);
  }

  // Статичная вода должна заливать все клетки чаши при lakeLevel.
  const wet = MapWorld.Lake.waterCellsAtLevel(world, world.lakeLevel);
  if (wet.length !== area) {
    errors.push('мокрых клеток ' + wet.length + ', а в чаше ' + area);
  }

  return { errors: errors, area: area, diameter: diameter };
}

function main() {
  const total = parseSeedsArg();
  const started = Date.now();

  let minArea = Infinity, maxArea = -Infinity;
  let minDiameter = Infinity, maxDiameter = -Infinity;
  const failures = [];

  for (let i = 1; i <= total; i++) {
    const seed = 'seed-' + i;
    const world = MapWorld.World.generate(seed, MapWorld.World.DEFAULT_SIZE, MapWorld.World.DEFAULT_SIZE);
    const result = validateWorld(world);

    if (result.area < minArea) minArea = result.area;
    if (result.area > maxArea) maxArea = result.area;
    if (result.diameter < minDiameter) minDiameter = result.diameter;
    if (result.diameter > maxDiameter) maxDiameter = result.diameter;

    if (result.errors.length) {
      failures.push({ seed: seed, errors: result.errors });
      if (failures.length >= 10) break;
    }
  }

  const elapsed = Date.now() - started;

  console.log('MapWorld — проверка генерации');
  console.log('Seed-ов: ' + total + ' · время: ' + elapsed + ' мс');
  console.log('Площадь озера: ' + minArea + '..' + maxArea + ' клеток');
  console.log('Поперечник: ' + minDiameter + '..' + maxDiameter + ' клеток');

  if (failures.length) {
    console.log('\nОШИБКИ:');
    for (let i = 0; i < failures.length; i++) {
      console.log('- ' + failures[i].seed + ': ' + failures[i].errors.join('; '));
    }
    process.exitCode = 1;
    return;
  }

  console.log('Все инварианты выполнены.');
}

main();
