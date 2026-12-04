/**
 * js/loader.js
 * Спокойная процедурная сцена на мини-холсте экрана загрузки (280×160):
 * ясное небо с мягким солнцем, оливковый склон с серой скалой,
 * вода в нижней трети и лёгкая рябь. Без облаков и дождя.
 *
 * Экспорт: window.MapWorld.Loader.
 */

window.MapWorld = window.MapWorld || {};

(function (MapWorld) {
  'use strict';

  let canvas = null;
  let ctx = null;
  let rafId = null;
  let startTime = 0;

  // Доли раскладки.
  const LAND_START_X_RATIO = 0.48;
  const SEA_TOP_RATIO      = 0.68;

  const geo = {};

  function computeGeometry() {
    const W = canvas.width;
    const H = canvas.height;
    geo.W = W;
    geo.H = H;
    geo.xStart = W * LAND_START_X_RATIO;
    geo.seaTop = H * SEA_TOP_RATIO;
  }

  /** Y-координата поверхности суши при данном x. */
  function landSurfaceY(x) {
    if (x < geo.xStart) return null;
    const p = (x - geo.xStart) / (geo.W - geo.xStart);
    let y = geo.seaTop - p * p * (geo.seaTop + 70);
    y += Math.sin(p * 5 + 0.6) * 4 * (1 - p * 0.5)
       + Math.sin(p * 12 + 2.0) * 2 * (1 - p)
       + Math.sin(p * 3 + 1.5) * 3 * (1 - p);
    return y;
  }

  // ---------- Сцена ----------

  function drawScene(now) {
    const t = (now - startTime) / 1000;

    drawSky();
    drawSun();
    drawMountain();
    drawWater(t);
  }

  function drawSky() {
    const W = geo.W, H = geo.H;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0.00, '#223448');
    sky.addColorStop(0.55, '#405f77');
    sky.addColorStop(1.00, '#8fa7ad');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
  }

  /** Мягкое солнце у горизонта: тёплое пятно без резкого диска. */
  function drawSun() {
    const W = geo.W;
    const sx = W * 0.22;
    const sy = geo.seaTop - 24;

    const glow = ctx.createRadialGradient(sx, sy, 1, sx, sy, 46);
    glow.addColorStop(0.00, 'rgba(255, 238, 190, 0.90)');
    glow.addColorStop(0.18, 'rgba(255, 224, 160, 0.55)');
    glow.addColorStop(0.55, 'rgba(255, 210, 140, 0.16)');
    glow.addColorStop(1.00, 'rgba(255, 210, 140, 0.00)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, geo.H);

    ctx.fillStyle = 'rgba(255, 244, 210, 0.92)';
    ctx.beginPath();
    ctx.arc(sx, sy, 6.5, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Массивный склон: оливковый холм → серая скала. */
  function drawMountain() {
    const W = geo.W, H = geo.H;
    const xStart = geo.xStart;
    const seaTop = geo.seaTop;

    const landGrad = ctx.createLinearGradient(xStart, seaTop, W + 30, -40);
    landGrad.addColorStop(0.00, '#5a6048');
    landGrad.addColorStop(0.28, '#4f5541');
    landGrad.addColorStop(0.52, '#5a5f54');
    landGrad.addColorStop(0.75, '#6e7278');
    landGrad.addColorStop(1.00, '#868a90');

    ctx.beginPath();
    ctx.moveTo(xStart, H + 2);
    ctx.lineTo(xStart, seaTop);
    for (let x = xStart; x <= W; x += 2) {
      ctx.lineTo(x, landSurfaceY(x));
    }
    ctx.lineTo(W, H + 2);
    ctx.closePath();
    ctx.fillStyle = landGrad;
    ctx.fill();

    // Мягкая тень по правому склону для объёма.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(xStart, H + 2);
    ctx.lineTo(xStart, seaTop);
    for (let x = xStart; x <= W; x += 2) {
      ctx.lineTo(x, landSurfaceY(x));
    }
    ctx.lineTo(W, H + 2);
    ctx.closePath();
    ctx.clip();

    const shadeGrad = ctx.createLinearGradient(W, 0, xStart, H);
    shadeGrad.addColorStop(0, 'rgba(0, 0, 0, 0.18)');
    shadeGrad.addColorStop(0.6, 'rgba(0, 0, 0, 0.00)');
    ctx.fillStyle = shadeGrad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  /** Вода во всю ширину с лёгкой рябью и дорожкой света от солнца. */
  function drawWater(t) {
    const W = geo.W, H = geo.H, seaTop = geo.seaTop;

    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let wx = 0; wx <= W; wx += 2) {
      const wy = seaTop
             + Math.sin(wx * 0.07 + t * 1.5) * 1.3
             + Math.sin(wx * 0.18 + t * 1.1) * 0.6;
      ctx.lineTo(wx, wy);
    }
    ctx.lineTo(W, H);
    ctx.closePath();

    const waterGrad = ctx.createLinearGradient(0, seaTop, 0, H);
    waterGrad.addColorStop(0, '#526b7c');
    waterGrad.addColorStop(1, '#2f4353');
    ctx.fillStyle = waterGrad;
    ctx.fill();

    // Дорожка света от солнца.
    const sunX = W * 0.22;
    const sunGrad = ctx.createLinearGradient(sunX - 20, seaTop, sunX + 20, H);
    sunGrad.addColorStop(0, 'rgba(255, 232, 180, 0.22)');
    sunGrad.addColorStop(1, 'rgba(255, 232, 180, 0.00)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(sunX - 24, seaTop, 48, H - seaTop);

    ctx.strokeStyle = 'rgba(190, 205, 220, 0.10)';
    ctx.lineWidth = 1;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      for (let rx = 0; rx <= W; rx += 4) {
        const ry = seaTop + 9 + k * 11
               + Math.sin(rx * 0.08 + t * 0.9 + k * 0.7) * 1.1;
        if (rx === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
      }
      ctx.stroke();
    }
  }

  // ---------- Жизненный цикл ----------

  function loop(now) {
    drawScene(now);
    rafId = requestAnimationFrame(loop);
  }

  function start(c) {
    canvas = c;
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    computeGeometry();
    startTime = performance.now();
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  MapWorld.Loader = {
    start: start,
    stop: stop
  };
})(window.MapWorld);
