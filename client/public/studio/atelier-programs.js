(function installAtelierPrograms() {
  'use strict';

  const TAU = 2 * Math.PI;
  const BLACK = '#000000';
  const wave = phase => Math.sin(TAU * phase);
  const swell = phase => (1 + Math.cos(TAU * phase)) / 2;
  const clamp = value => Math.max(0, Math.min(1, value));

  // Soft-edged bands keep sub-pixel motion visible on the five-row display.
  function band(distance, radius) {
    const u = clamp(1 - Math.abs(distance) / radius);
    return u * u * (3 - 2 * u);
  }

  function ink(...colors) {
    const stops = [BLACK, ...colors].map(hex =>
      [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)),
    );
    const shades = Array.from({length: 129}, (_, index) => {
      const position = index * (stops.length - 1) / 128;
      const left = Math.min(Math.floor(position), stops.length - 2);
      const fraction = position - left;
      return '#' + stops[left].map((channel, k) =>
        Math.round(channel + fraction * (stops[left + 1][k] - channel))
          .toString(16).padStart(2, '0').toUpperCase(),
      ).join('');
    });
    return light => shades[Math.round(clamp(light) * 128)];
  }

  function blend(a, b, amount) {
    if (amount <= 0 || a === b) return a;
    if (amount >= 1) return b;
    const valueA = parseInt(a.slice(1), 16), valueB = parseInt(b.slice(1), 16);
    let result = 0;
    for (const shift of [16, 8, 0]) {
      const from = valueA >>> shift & 255, to = valueB >>> shift & 255;
      result |= Math.round(from + (to - from) * amount) << shift;
    }
    return '#' + result.toString(16).padStart(6, '0').toUpperCase();
  }

  // Across a crossing, trade hue over several samples instead of making an
  // LED switch colour on the exact frame when one ribbon overtakes the other.
  const crossover = (a, b) => clamp(.5 + (b - a) / .28);

  const gold = ink('#591722', '#BD482B', '#FA9F3E', '#FFF0AC');
  const lagoon = ink('#17285B', '#086B89', '#31D5B7', '#D3FFE7');
  const violet = ink('#281145', '#60329B', '#AF7DE9', '#FAC9FF');
  const brake = ink('#450D34', '#BA1952', '#FF4D69', '#FFD4A1');
  const electric = ink('#17113D', '#383D9A', '#7479ED', '#C9E8FF');
  const rose = ink('#44173F', '#A62F70', '#F47BA6', '#FFF2D9');

  function moltenHorizon(t) {
    const breath = swell(t - .08);
    const glint = .5 + .42 * wave(t);
    function fold(x) {
      return .44 + .19 * wave(.78 * x - t) + .12 * wave(1.72 * x + t);
    }
    return {
      top(x, y) {
        const offset = y - fold(x);
        const core = band(offset, .29);
        const lip = band(offset - .25 - .055 * wave(x * 1.4 - t), .19);
        const sheen = band(x - glint + offset * .34, .28);
        return gold(.81 * core + lip * (.26 + .30 * breath) + sheen * core * .36);
      },
      key(x, y) {
        const offset = y - fold(x) - .13 * wave(x - t);
        const shoulder = band(offset, .48);
        const sheen = band(x - glint + offset * .37, .28);
        return gold(shoulder * (.34 + .52 * sheen + .16 * breath)
          + .24 * band(offset - .40, .23));
      },
    };
  }

  // A ring starts outside the left edge. A quieter second source answers from
  // the right. Each curved front leaves a wide, dark trough behind it.
  function tidalDispersion(t) {
    const leftY = .58 + .17 * wave(t);
    const rightY = .35 - .11 * wave(t);
    function tide(x, y, spread, lag) {
      const left = Math.hypot(x + .17, (y - leftY) * spread);
      const right = Math.hypot(1.12 - x, (y - rightY) * spread);
      const crest = swell(left * 1.56 - t + lag) ** 4;
      const echo = swell(right * 1.08 - t - .22 + lag) ** 7;
      const brightness = crest * (.73 + .27 * swell(t + x * .44));
      const reflected = echo * .72;
      return blend(lagoon(brightness), violet(reflected), crossover(brightness, reflected));
    }
    return {
      top: (x, y) => tide(x, y, .68, 0),
      key: (x, y) => tide(x, y, .88, .065),
    };
  }

  // Position runs past both ends of the plane before wrapping. The long tail
  // drops entirely out of view, giving each pass a distinct interval of rest.
  function trail(x, y, head, lane, width, length) {
    const behind = head - x;
    const along = behind < 0 ? band(behind, .065) : clamp(1 - behind / length) ** 1.25;
    return along * band(y - lane, width);
  }

  function afterHours(t) {
    const pass = (t + .39) % 1;
    const returnPass = (t + .80) % 1;
    const head = -.26 + 1.95 * pass ** 1.48;
    const headBack = -.32 + 2.02 * returnPass ** 1.24;
    function lanes(x, y, width, separation, delay) {
      const nearLane = .42 + .24 * x;
      const farLane = .18 + .12 * (1 - x);
      const red = Math.max(
        trail(x, y, head - delay, nearLane, width, .52),
        .73 * trail(x, y, head - .065 - delay, nearLane + separation, width, .32),
      );
      const blue = trail(1 - x, y, headBack - delay, farLane, width * 1.1, .55);
      const guide = .13 * band(y - .94 + .13 * x, width) * swell(4 * x + t) ** 2;
      const farLight = Math.max(blue, guide);
      return blend(brake(red), electric(farLight), crossover(red, farLight));
    }
    return {
      top: (x, y) => lanes(x, y, .24, .27, 0),
      key: (x, y) => lanes(x, y, .29, .23, .09),
    };
  }

  // A single beam passes through three glass facets. Each bent ray carries
  // its own travelling highlight and opens from the same moving hinge.
  function prismPulse(t) {
    const hinge = .40 + .065 * wave(t);
    const angle = .31 + .31 * swell(t - .12);
    const beamHeight = .47 + .065 * wave(t + .19);
    function refract(x, y, radius, delay) {
      const depth = x - hinge;
      const center = beamHeight - .17 * depth;
      const flash = swell(t - x + delay) ** 5;
      const incident = gold(band(y - center, radius) * (.50 + .50 * flash));
      if (depth <= 0) return incident;

      const upper = band(y - center + depth * angle, radius);
      const middle = band(y - center, radius * .87);
      const lower = band(y - center - depth * angle * 1.17, radius);
      const light = .58 + .42 * flash;
      const pair = blend(lagoon(upper * light), violet(middle * light), crossover(upper, middle));
      const split = blend(pair, rose(lower * light), crossover(Math.max(upper, middle), lower));
      return blend(incident, split, clamp(depth / .13));
    }
    return {
      top: (x, y) => refract(x, y, .21, 0),
      key: (x, y) => refract(x, y, .25, .15),
    };
  }

  const topPixels = Array.from({length: 200}, (_, index) => ({
    x: (index % 40) / 39,
    y: Math.floor(index / 40) / 4,
  }));

  // Unwireable key positions have no polygon. The three spacebar lamps each
  // have their own physical center and matrix index in the photo calibration.
  const centers = window.STUDIO_DATA.views.front.keyZones.map(({index, quad}) => ({
    index,
    x: quad.reduce((sum, point) => sum + point[0], 0) / quad.length,
    y: quad.reduce((sum, point) => sum + point[1], 0) / quad.length,
  }));
  const xs = centers.map(point => point.x);
  const ys = centers.map(point => point.y);
  const minX = Math.min(...xs), spanX = Math.max(...xs) - minX;
  const minY = Math.min(...ys), spanY = Math.max(...ys) - minY;
  const keys = centers.map(({index, x, y}) => ({
    index,
    x: (x - minX) / spanX,
    y: (y - minY) / spanY,
  }));

  function compose(spec) {
    const {motion, frameCount, stageNames, ...design} = spec;
    const frames = [], keyframes = [], stages = [];
    for (let tick = 0; tick < frameCount; tick++) {
      const phase = tick / frameCount;
      const sample = motion(phase);
      frames.push(topPixels.map(({x, y}) => sample.top(x, y)));
      const row = Array(90).fill(BLACK);
      for (const {index, x, y} of keys) row[index] = sample.key(x, y);
      keyframes.push(row);
      stages.push(stageNames[Math.floor(phase * stageNames.length)]);
    }
    return {...design, frames, keyframes, stages, frame_count: frameCount};
  }

  window.StudioAtelierPrograms = [
    compose({
      id: 'atelier-horizon', name: '熔金地平线', english: 'Molten Horizon',
      description: '琥珀色光带在暗面上折叠，香槟金的高光沿着脊线缓缓滑过。',
      palette: ['#FA9F3E', '#BD482B', '#FFF0AC', '#591722'],
      stageNames: ['金脊展开', '流光偏转', '铜色回落'],
      motion: moltenHorizon, frameCount: 180, speed_ms: 48,
    }),
    compose({
      id: 'atelier-tidal', name: '潮汐色散', english: 'Tidal Dispersion',
      description: '青瓷色的波峰从左侧涌入，另一端的紫色回波穿过水面。',
      palette: ['#31D5B7', '#086B89', '#AF7DE9', '#D3FFE7'],
      stageNames: ['青潮涨起', '双波交会', '紫浪折返'],
      motion: tidalDispersion, frameCount: 192, speed_ms: 45,
    }),
    compose({
      id: 'atelier-afterhours', name: '夜航尾迹', english: 'After Hours',
      description: '两道胭脂红尾迹向右掠过，远处的钴蓝灯带逆向驶来，随后渐暗。',
      palette: ['#FF4D69', '#7479ED', '#FFD4A1', '#450D34'],
      stageNames: ['近道启程', '尾迹拖长', '远道疾行', '夜色收束'],
      motion: afterHours, frameCount: 160, speed_ms: 36,
    }),
    compose({
      id: 'atelier-prism', name: '棱镜脉冲', english: 'Prism Pulse',
      description: '金色细束穿过折点，分成薄荷绿、紫晶和玫瑰红三道光。',
      palette: ['#AF7DE9', '#31D5B7', '#F47BA6', '#FFF0AC'],
      stageNames: ['光束入射', '折点平移', '三色合拢'],
      motion: prismPulse, frameCount: 168, speed_ms: 42,
    }),
  ];
})();
