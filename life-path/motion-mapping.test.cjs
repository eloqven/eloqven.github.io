'use strict';
const assert = require('node:assert/strict');
const Motion = require('./motion-mapping.js');

const config = () => ({
  enabled: { alpha: true, beta: true, gamma: true },
  mapping: { alpha: 'hue', beta: 'saturation', gamma: 'lightness' },
  settings: Motion.defaultSettings()
});

{
  const c = config();
  const a359 = Motion.compose(['alpha'], { alpha: 359 }, c, 1).hue;
  const a000 = Motion.compose(['alpha'], { alpha: 0 }, c, 1).hue;
  assert.ok(Math.abs(a359 - a000) < 2, 'Alpha hue must wrap continuously across 359° → 0°');
}
{
  const c = config();
  c.settings.alpha.intensity = 0;
  assert.equal(Motion.compose(['alpha'], { alpha: 210 }, c, 1).hue, 0, 'per-axis intensity 0 must disable contribution');
  c.settings.alpha.intensity = 100;
  assert.equal(Motion.compose(['alpha'], { alpha: 210 }, c, 0).hue, 0, 'global intensity 0 must disable contribution');
}
{
  const c = config();
  c.mapping.alpha = 'saturation';
  const at359 = Motion.compose(['alpha'], { alpha: 359 }, c, 1).saturation;
  const at000 = Motion.compose(['alpha'], { alpha: 0 }, c, 1).saturation;
  assert.ok(Math.abs(at359 - at000) < 0.02, 'Alpha scalar mapping must also wrap continuously');
}
{
  const c = config();
  c.mapping.alpha = 'contrast';
  c.mapping.beta = 'contrast';
  c.mapping.gamma = 'contrast';
  const totals = Motion.compose(['alpha', 'beta', 'gamma'], { alpha: 90, beta: 180, gamma: 90 }, c, 1);
  assert.equal(totals.contrast, 3, 'all three axes mapped to one property must add their contributions');
}
{
  const c = config();
  c.enabled.alpha = false;
  c.enabled.beta = false;
  c.enabled.gamma = false;
  c.mapping.alpha = c.mapping.beta = c.mapping.gamma = 'contrast';
  assert.deepEqual(Motion.compose(['alpha', 'beta', 'gamma'], { alpha: 90, beta: 180, gamma: 90 }, c, 1), {}, 'all axes may be disabled without a residual effect');
}
{
  const c = config();
  c.enabled.beta = false;
  c.mapping.beta = 'brightness';
  assert.equal(Motion.compose(['beta'], { beta: 180 }, c, 1).brightness, undefined, 'disabled axes must not contribute');
}
{
  const c = config();
  c.mapping.beta = 'contrast';
  c.settings.beta.invert = true;
  assert.equal(Motion.compose(['beta'], { beta: 180 }, c, 1).contrast, -1, 'invert must reverse the response');
}
{
  const c = config();
  c.mapping.beta = 'contrast';
  c.settings.beta.curve = 'ease-in';
  assert.equal(Motion.compose(['beta'], { beta: 0 }, c, 1).contrast, 0, 'curve must preserve neutral input');
  assert.equal(Motion.applyCurve(0.5, 'ease-in'), 0.25);
}
{
  const c = config();
  c.mapping.beta = 'contrast';
  c.settings.beta.offset = 90;
  assert.equal(Motion.compose(['beta'], { beta: -90 }, c, 1).contrast, 0, 'offset must shift the sensor response');
}
{
  const c = config();
  c.mapping.beta = 'contrast';
  c.settings.beta.intensity = 50;
  assert.equal(Motion.compose(['beta'], { beta: 180 }, c, 1).contrast, 0.5, 'per-axis intensity must scale independently');
}
{
  const invalid = Motion.sanitizeSettings({ beta: { min: 10, max: 10, intensity: 999 } });
  assert.equal(invalid.beta.min, -180, 'invalid ranges must fall back to defaults');
  assert.equal(invalid.beta.max, 180);
  assert.equal(invalid.beta.intensity, 200, 'intensity must clamp to 200%');
}
{
  // Alpha stays continuous across 359° → 0° for non-default ranges/offsets too.
  const c = config();
  c.settings.alpha.max = 180;
  const a359 = Motion.compose(['alpha'], { alpha: 359 }, c, 1).hue;
  const a000 = Motion.compose(['alpha'], { alpha: 0 }, c, 1).hue;
  assert.ok(Math.abs(a359 - a000) < 5, 'partial alpha arc must not jump across 359° → 0°');
  c.mapping.alpha = 'contrast';
  const s359 = Motion.compose(['alpha'], { alpha: 359 }, c, 1).contrast;
  const s000 = Motion.compose(['alpha'], { alpha: 0 }, c, 1).contrast;
  assert.ok(Math.abs(s359 - s000) < 0.05, 'partial alpha arc scalar must not jump across 359° → 0°');
  assert.equal(Motion.axisPosition('alpha', 10, { min: 300, max: 400, offset: 0 }), 70 / 100, 'arc crossing 0° contains 10°');
  assert.equal(Motion.axisPosition('alpha', 100, { min: 300, max: 400, offset: 0 }), 1, 'outside the arc clamps to the nearest end');
  for (const offset of [0, 30, -45, 200]) {
    const o = config();
    o.settings.alpha.offset = offset;
    const hi = Motion.compose(['alpha'], { alpha: 359.9 }, o, 1).hue;
    const lo = Motion.compose(['alpha'], { alpha: 0 }, o, 1).hue;
    assert.ok(Math.abs(hi - lo) < 1, 'alpha seam continuous with offset ' + offset);
  }
}
{
  // Missing/null/blank stored values must not become 0.
  const s = Motion.sanitizeSettings({ beta: { min: null, max: '', offset: null, intensity: true } });
  assert.equal(s.beta.min, -180);
  assert.equal(s.beta.max, 180);
  assert.equal(s.beta.offset, 0);
  assert.equal(s.beta.intensity, 100);
}
{
  const current = Motion.defaultSettings().beta;
  const bad = Motion.updateAxisSettings(current, { min: '50', max: '10' });
  assert.equal(bad.valid, false, 'min >= max is rejected');
  assert.equal(bad.settings.min, -180, 'rejected edit leaves the previous settings');
  assert.equal(current.min, -180, 'input settings are not mutated');
  const blank = Motion.updateAxisSettings(current, { min: '', max: '90', invert: true, curve: 'smooth' });
  assert.deepEqual([blank.valid, blank.settings.min, blank.settings.max, blank.settings.invert, blank.settings.curve], [true, -180, 90, true, 'smooth']);
}
{
  const state = { absolute: false };
  const ev = alpha => ({ alpha, beta: 1, gamma: 2 });
  assert.equal(Motion.acceptOrientation(state, 'deviceorientation', ev(10)), true, 'relative accepted until absolute is seen');
  assert.equal(Motion.acceptOrientation(state, 'deviceorientationabsolute', ev(null)), false, 'null absolute event is ignored and does not lock the source');
  assert.equal(Motion.acceptOrientation(state, 'deviceorientation', ev(10)), true);
  assert.equal(Motion.acceptOrientation(state, 'deviceorientationabsolute', ev(200)), true);
  assert.equal(Motion.acceptOrientation(state, 'deviceorientation', ev(10)), false, 'relative ignored once absolute data flows');
  assert.equal(Motion.acceptOrientation(state, 'deviceorientationabsolute', ev(201)), true);
}
{
  const store = values => key => (key in values ? values[key] : null);
  assert.deepEqual(Motion.loadIntensities(store({})), { legacy: 100, custom: 100 });
  assert.deepEqual(Motion.loadIntensities(store({ 'life-path-color-intensity': '150' })), { legacy: 150, custom: 150 }, 'old key seeds both modes');
  assert.deepEqual(Motion.loadIntensities(store({ 'life-path-color-intensity': '150', 'life-path-custom-intensity': '40' })), { legacy: 150, custom: 40 }, 'custom change must not leak into legacy');
  assert.deepEqual(Motion.loadIntensities(store({ 'life-path-legacy-intensity': '0', 'life-path-custom-intensity': '999' })), { legacy: 0, custom: 100 }, 'zero is valid, out-of-range ignored');
}
{
  const drag = { x: 100, y: 100, fromPanel: true, interactive: true };
  assert.equal(Motion.swipeAction(drag, { x: 260, y: 100 }, 400), null, 'dragging a slider in the panel must not close it');
  assert.equal(Motion.swipeAction({ x: 100, y: 100, fromPanel: true, interactive: false }, { x: 260, y: 100 }, 400), 'close');
  assert.equal(Motion.swipeAction({ x: 380, y: 100, fromPanel: false, interactive: false }, { x: 250, y: 100 }, 400), 'open');
  assert.equal(Motion.swipeAction({ x: 380, y: 100, fromPanel: false, interactive: false }, { x: 250, y: 300 }, 400), null);
}

const fs = require('node:fs');
const html = fs.readFileSync(require('node:path').join(__dirname, 'index.html'), 'utf8');
const inlineScripts = html.split('<script').slice(1).map(chunk => {
  const close = chunk.indexOf('>');
  return { attributes: chunk.slice(0, close), body: chunk.slice(close + 1, chunk.indexOf('</script>')) };
}).filter(script => !script.attributes.includes('src=') && script.body.trim());
assert.ok(html.indexOf('<script src="motion-mapping.js"></script>') < html.indexOf('const MotionMapping = window.MotionMapping'), 'mapping helper must load before the sensor controller');
const ids = html.split('id="').slice(1).map(part => part.split('"')[0]);
const duplicateIds = ids.filter((value, index) => ids.indexOf(value) !== index);
assert.deepEqual([...new Set(duplicateIds)], [], 'HTML element IDs must remain unique');
for (const {body} of inlineScripts) new Function(body);
console.log('motion-mapping tests: passed; inline script syntax: passed');

{
  const c = config();
  c.mapping.alpha = 'contrast';
  c.settings.alpha.mode = 'boomerang';
  const at0 = Motion.normalizeAxis('alpha', 0, c.settings.alpha, 'contrast');
  const at180 = Motion.normalizeAxis('alpha', 180, c.settings.alpha, 'contrast');
  const at360 = Motion.normalizeAxis('alpha', 360, c.settings.alpha, 'contrast');
  assert.equal(at0, -1, 'boomerang starts at minimum');
  assert.equal(at180, 1, 'boomerang peaks at 180 degrees');
  assert.equal(at360, -1, 'boomerang returns to the same minimum');
  assert.ok(Math.abs(Motion.normalizeAxis('alpha', 90, c.settings.alpha, 'contrast')) < 1e-12);
  assert.ok(Math.abs(Motion.normalizeAxis('alpha', 270, c.settings.alpha, 'contrast')) < 1e-12);
}
{
  const blur = Motion.mapPercent(0.5, 20, 80, 'blur');
  assert.deepEqual(blur, { value: 9, unit: 'px', percent: 50 });
  const hue = Motion.mapPercent(1, 10, 90, 'hue');
  assert.deepEqual(hue, { value: 324, unit: 'deg', percent: 90 });
}
{
  const preset = Motion.defaultPreset('Real user case');
  preset.mappingMode = 'boomerang';
  preset.effects.blur = { min: 12, max: 75 };
  const encoded = Motion.exportPreset(preset);
  const decoded = Motion.importPreset(encoded);
  assert.equal(decoded.valid, true);
  assert.equal(decoded.preset.effects.blur.max, 75);
  assert.equal(decoded.preset.mappingMode, 'boomerang');
  assert.equal(Motion.importPreset('{broken').valid, false);
  preset.effects.blur.max = 140;
  assert.equal(Motion.validatePreset(preset).valid, false, 'out-of-range percentages are rejected');
}
