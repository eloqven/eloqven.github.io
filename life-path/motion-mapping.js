(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionMapping = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const wrap = value => ((value % 360) + 360) % 360;
  const shortest = delta => ((delta + 540) % 360) - 180;
  const axes = ['alpha', 'beta', 'gamma'];
  const curves = ['linear', 'ease-in', 'ease-out', 'smooth'];
  const mappingModes = ['linear', 'boomerang'];
  const PRESET_SCHEMA_VERSION = 1;

  const defaults = Object.freeze({
    alpha: Object.freeze({ min: 0, max: 360, offset: 0, intensity: 100, invert: false, curve: 'linear', mode: 'linear' }),
    beta: Object.freeze({ min: -180, max: 180, offset: 0, intensity: 100, invert: false, curve: 'linear' }),
    gamma: Object.freeze({ min: -90, max: 90, offset: 0, intensity: 100, invert: false, curve: 'linear' })
  });

  function defaultSettings() {
    return Object.fromEntries(axes.map(axis => [axis, { ...defaults[axis] }]));
  }

  // Number(null) and Number('') are 0, which would silently turn a missing value into 0.
  function toNumber(value) {
    if (typeof value === 'string' && value.trim() === '') return null;
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function sanitizeSettings(input) {
    const result = defaultSettings();
    if (!input || typeof input !== 'object') return result;
    for (const axis of axes) {
      const source = input[axis];
      if (!source || typeof source !== 'object') continue;
      const target = result[axis];
      for (const key of ['min', 'max', 'offset', 'intensity']) {
        const value = toNumber(source[key]);
        if (value !== null) target[key] = value;
      }
      if (target.max <= target.min) {
        target.min = defaults[axis].min;
        target.max = defaults[axis].max;
      }
      target.intensity = clamp(target.intensity, 0, 200);
      target.offset = clamp(target.offset, -720, 720);
      target.invert = Boolean(source.invert);
      if (curves.includes(source.curve)) target.curve = source.curve;
      if (mappingModes.includes(source.mode)) target.mode = source.mode;
    }
    return result;
  }

  function applyCurve(value, curve) {
    const sign = Math.sign(value);
    const magnitude = clamp(Math.abs(value), 0, 1);
    if (curve === 'ease-in') return sign * magnitude * magnitude;
    if (curve === 'ease-out') return sign * (1 - (1 - magnitude) * (1 - magnitude));
    if (curve === 'smooth') return sign * magnitude * magnitude * (3 - 2 * magnitude);
    return clamp(value, -1, 1);
  }

  // Position of a sensor value inside the configured range, 0..1.
  // Alpha is circular: the range is an arc and the value is measured around the
  // circle, so 359° -> 0° never jumps. Outside the arc it clamps to the nearest end.
  function axisPosition(axis, rawValue, cfg) {
    const span = cfg.max - cfg.min;
    const adjusted = Number(rawValue) + cfg.offset;
    if (axis !== 'alpha') return clamp((adjusted - cfg.min) / span, 0, 1);
    if (Math.abs(span - 360) <= 0.001) return wrap(adjusted - cfg.min) / 360;
    if (span > 360) return clamp((adjusted - cfg.min) / span, 0, 1);
    const distance = wrap(adjusted - cfg.min);
    if (distance <= span) return distance / span;
    return distance - span < 360 - distance ? 1 : 0;
  }

  function normalizeAxis(axis, rawValue, settings, property) {
    if (!axes.includes(axis) || toNumber(rawValue) === null) return 0;
    const cfg = sanitizeSettings({ [axis]: settings || {} })[axis];
    const span = cfg.max - cfg.min;
    if (!(span > 0)) return 0;
    let position = axisPosition(axis, rawValue, cfg);
    if (cfg.mode === 'boomerang') position = 1 - Math.abs(2 * position - 1);
    let normalized;

    if (axis === 'alpha' && property === 'hue') {
      normalized = shortest(wrap(position * 360) - 38) / 180;
    } else if (axis === 'alpha' && Math.abs(span - 360) <= 0.001) {
      // A full-circle sensor mapped to a scalar uses a periodic response,
      // so equivalent 359° and 0° positions remain adjacent.
      normalized = Math.sin(position * Math.PI * 2);
    } else {
      normalized = position * 2 - 1;
    }

    if (cfg.invert) normalized = -normalized;
    return applyCurve(normalized, cfg.curve) * (cfg.intensity / 100);
  }

  // Apply UI edits to one axis without ever storing an invalid range.
  function updateAxisSettings(current, edits) {
    const candidate = { ...current };
    for (const key of ['min', 'max', 'offset', 'intensity']) {
      const value = toNumber(edits && edits[key]);
      if (value !== null) candidate[key] = value;
    }
    if (edits && 'invert' in edits) candidate.invert = Boolean(edits.invert);
    if (edits && 'curve' in edits) candidate.curve = edits.curve;
    if (edits && 'mode' in edits && mappingModes.includes(edits.mode)) candidate.mode = edits.mode;
    if (!(candidate.max > candidate.min)) return { valid: false, settings: { ...current } };
    return { valid: true, settings: candidate };
  }

  // Chrome/Android fires both deviceorientation (relative alpha) and
  // deviceorientationabsolute (absolute alpha). Mixing them makes alpha jump between
  // two references, so once absolute data has been seen the relative event is ignored.
  function acceptOrientation(state, type, event) {
    if (!event || event.alpha == null || event.beta == null || event.gamma == null) return false;
    if (type === 'deviceorientationabsolute') { state.absolute = true; return true; }
    return !state.absolute;
  }

  // Legacy and custom intensities (percent) are independent. The pre-split key only
  // seeds both; it is never written to again, so one mode cannot leak into the other.
  function loadIntensities(getItem) {
    const read = key => {
      const raw = getItem(key);
      const value = raw === null || raw === undefined ? null : toNumber(raw);
      return value !== null && value >= 0 && value <= 200 ? value : null;
    };
    const seed = read('life-path-color-intensity');
    const legacy = read('life-path-legacy-intensity');
    const custom = read('life-path-custom-intensity');
    return {
      legacy: legacy !== null ? legacy : seed !== null ? seed : 100,
      custom: custom !== null ? custom : seed !== null ? seed : 100
    };
  }

  // Panel swipe gestures must not fire while the user drags a slider/field inside the panel.
  function swipeAction(start, end, width) {
    if (!start || !end || start.interactive) return null;
    const dx = end.x - start.x, dy = end.y - start.y;
    if (!start.fromPanel && start.x > width * 0.72 && dx < -85 && Math.abs(dy) < 65) return 'open';
    if (start.fromPanel && dx > 90 && Math.abs(dy) < 65) return 'close';
    return null;
  }

  function compose(axisList, values, config, globalIntensity = 1) {
    const totals = {};
    if (!values || !config) return totals;
    const global = clamp(Number(globalIntensity) || 0, 0, 2);
    for (const axis of axisList || axes) {
      if (!axes.includes(axis) || config.enabled?.[axis] === false) continue;
      const property = config.mapping?.[axis];
      if (!property || property === 'none') continue;
      const contribution = normalizeAxis(axis, values[axis], config.settings?.[axis], property) * global;
      totals[property] = (totals[property] || 0) + (property === 'hue' ? contribution * 180 : contribution);
    }
    return totals;
  }


  // Percent controls are deliberately unitless. Each effect declares its own
  // native range, so the same 0..100 preset can drive degrees, pixels or factors.
  const effectUnits = Object.freeze({
    hue: { unit: 'deg', min: 0, max: 360 },
    saturation: { unit: '%', min: 0, max: 100 },
    lightness: { unit: '%', min: 0, max: 100 },
    contrast: { unit: 'factor', min: 0, max: 3 },
    brightness: { unit: 'factor', min: 0, max: 3 },
    exposure: { unit: 'factor', min: 0, max: 3 },
    gamma: { unit: 'factor', min: 0.2, max: 2.5 },
    opacity: { unit: '%', min: 0, max: 100 },
    grayscale: { unit: '%', min: 0, max: 100 },
    sepia: { unit: '%', min: 0, max: 100 },
    invert: { unit: '%', min: 0, max: 100 },
    blur: { unit: 'px', min: 0, max: 18 },
    scale: { unit: 'factor', min: 0.5, max: 1.5 },
    rotation: { unit: 'deg', min: -180, max: 180 }
  });

  function mapPercent(position, minPercent, maxPercent, effect) {
    const spec = effectUnits[effect];
    if (!spec) throw new RangeError('Unknown effect: ' + effect);
    const lo = clamp(Number(minPercent), 0, 100);
    const hi = clamp(Number(maxPercent), 0, 100);
    const p = clamp(Number(position), 0, 1);
    const percent = lo + (hi - lo) * p;
    return { value: spec.min + (percent / 100) * (spec.max - spec.min), unit: spec.unit, percent };
  }

  function defaultPreset(name = 'Untitled preset') {
    return {
      schemaVersion: PRESET_SCHEMA_VERSION,
      name: String(name),
      mappingMode: 'linear',
      axes: Object.fromEntries(axes.map(axis => [axis, { enabled: true, ...defaults[axis] }])),
      effects: Object.fromEntries(Object.keys(effectUnits).map(effect => [effect, { min: 0, max: 100 }])),
      assignments: { alpha: 'hue', beta: 'saturation', gamma: 'lightness' },
      globalIntensity: 100
    };
  }

  function validatePreset(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { valid: false, errors: ['Presetul trebuie să fie un obiect JSON.'] };
    const errors = [];
    if (input.schemaVersion !== PRESET_SCHEMA_VERSION) errors.push('Versiune de schemă incompatibilă.');
    if (!mappingModes.includes(input.mappingMode)) errors.push('Mod de mapare necunoscut.');
    if (!input.axes || !input.effects || !input.assignments) errors.push('Lipsesc secțiuni obligatorii: axes, effects sau assignments.');
    for (const effect of Object.keys(input.effects || {})) {
      if (!effectUnits[effect]) errors.push('Efect necunoscut: ' + effect);
      else {
        const range = input.effects[effect];
        if (!range || !Number.isFinite(Number(range.min)) || !Number.isFinite(Number(range.max)) ||
            Number(range.min) < 0 || Number(range.min) > 100 || Number(range.max) < 0 || Number(range.max) > 100) {
          errors.push('Interval procentual invalid pentru ' + effect + '.');
        }
      }
    }
    for (const axis of axes) if (input.axes && !input.axes[axis]) errors.push('Lipsește axa ' + axis + '.');
    return { valid: errors.length === 0, errors };
  }

  function exportPreset(preset) {
    const checked = validatePreset(preset);
    if (!checked.valid) throw new TypeError(checked.errors.join(' '));
    return JSON.stringify(preset, null, 2);
  }

  function importPreset(serialized) {
    let parsed;
    try { parsed = typeof serialized === 'string' ? JSON.parse(serialized) : serialized; }
    catch { return { valid: false, errors: ['Fișierul nu conține JSON valid.'], preset: null }; }
    const checked = validatePreset(parsed);
    return checked.valid ? { ...checked, preset: parsed } : { ...checked, preset: null };
  }

  return { axes, curves, mappingModes, effectUnits, mapPercent, defaultPreset, validatePreset, exportPreset, importPreset, PRESET_SCHEMA_VERSION, defaults, clamp, wrap, shortest, defaultSettings, sanitizeSettings, applyCurve, axisPosition, normalizeAxis, compose, updateAxisSettings, acceptOrientation, loadIntensities, swipeAction };
});
