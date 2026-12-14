// The three reviewed 12-second cuts share the real R4 lamp coordinates and title font.
// Keep the original cuts editable as pixel art rather than storing every RGB frame.
(function installArrivalPrograms() {
  'use strict';

  const black = '#000000';
  const frameCount = 240;
  const frameMs = 50;
  const stageNames = ['飞机飞越', 'WELCOME TO VICE CITY', 'GTA VI', 'R★'];
  const font = {
    W: '#...#/#...#/#.#.#/#.#.#/.#.#.',
    E: '###/#../##./#../###',
    L: '#../#../#../#../###',
    C: '.##/#../#../#../.##',
    O: '.#./#.#/#.#/#.#/.#.',
    M: '#...#/##.##/#.#.#/#...#/#...#',
    T: '###/.#./.#./.#./.#.',
    V: '#.#/#.#/#.#/#.#/.#.',
    I: '###/.#./.#./.#./###',
    Y: '#.#/#.#/.#./.#./.#.'
  };
  const letterRows = Object.fromEntries(Object.entries(font).map(([letter, shape]) => [letter, shape.split('/')]));
  function grid() {
    return Array(200).fill(black);
  }
  function put(frame, x, y, color) {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && x < 40 && y >= 0 && y < 5) frame[y * 40 + x] = color;
  }
  function stamp(frame, rows, left, top, color) {
    for (let y = 0; y < rows.length; y++) {
      const rowColor = typeof color === 'function' ? color(y) : color;
      for (let x = 0; x < rows[y].length; x++) {
        if (rows[y][x] === '#') put(frame, left + x, top + y, rowColor);
      }
    }
  }
  function layoutText(word, draw) {
    let offset = 0,
      spacing = 0;
    for (const letter of word) {
      if (letter === ' ') {
        spacing = 2;
        continue;
      }
      offset += spacing;
      const rows = letterRows[letter];
      if (draw) draw(rows, offset);
      offset += rows[0].length;
      spacing = 1;
    }
    return offset;
  }
  function width(word) {
    return layoutText(word);
  }
  function text(frame, word, left, top, color) {
    layoutText(word, (rows, x) => stamp(frame, rows, left + x, top, color));
  }
  const clamp = value => Math.max(0, Math.min(1, value));
  const smooth = value => {
    const t = clamp(value);
    return t * t * (3 - 2 * t);
  };
  const rgbByColor = new Map();
  const colorByRgb = new Map();
  function rgb(color) {
    if (!rgbByColor.has(color)) rgbByColor.set(color, parseInt(color.slice(1), 16));
    return rgbByColor.get(color);
  }
  function mix(first, second, fraction) {
    const t = clamp(fraction);
    if (t === 0 || first === second) return first;
    if (t === 1) return second;
    const a = rgb(first),
      b = rgb(second);
    const channel = shift => Math.round((a >> shift & 255) * (1 - t) + (b >> shift & 255) * t);
    const value = channel(16) << 16 | channel(8) << 8 | channel(0);
    if (!colorByRgb.has(value)) colorByRgb.set(value, '#' + value.toString(16).toUpperCase().padStart(6, '0'));
    return colorByRgb.get(value);
  }

  // Use the calibrated emitter within each keycap quad. The space bar has three emitters.
  const points = window.STUDIO_DATA.views['r4-stone-front'].keyZones.map(zone => {
    const [u, v] = zone.lamp_uv;
    const [tl, tr, br, bl] = zone.quad;
    const coordinate = axis => (1 - u) * (1 - v) * tl[axis] + u * (1 - v) * tr[axis] + u * v * br[axis] + (1 - u) * v * bl[axis];
    return {
      index: zone.index,
      x: coordinate(0),
      y: coordinate(1)
    };
  });
  const xs = points.map(p => p.x),
    ys = points.map(p => p.y);
  const minX = Math.min(...xs),
    minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX,
    spanY = Math.max(...ys) - minY;
  const lamps = points.map(p => ({
    index: p.index,
    x: (p.x - minX) / spanX,
    y: (p.y - minY) / spanY
  }));
  function keys(sample) {
    const frame = Array(90).fill(black);
    for (const lamp of lamps) frame[lamp.index] = sample(lamp.x, lamp.y);
    return frame;
  }
  function program(id, styleName, english, description, palette, ends, frames, keyframes) {
    return {
      id,
      name: '飞越 VICE · ' + styleName,
      styleName,
      english,
      description,
      palette,
      frame_count: frameCount,
      speed_ms: frameMs,
      frames,
      keyframes,
      stages: stageNames.map((name, index) => ({
        name,
        end: ends[index]
      }))
    };
  }
  function arrivalBoard() {
    const ivory = '#FFEDC8',
      honey = '#FFB43D',
      brass = '#C97920';
    const reflection = '#865B35',
      cool = '#BCD2D0',
      dimGold = '#754623';
    const light = (color, intensity) => mix(black, color, intensity);
    const bell = (n, spread) => Math.exp(-.5 * (n / spread) ** 2);
    function planeX(tick) {
      // A clear initial silhouette accelerates into the right edge.
      const t = clamp(tick / 42);
      return Math.round(2 + 9 * t + 34 * t * t);
    }
    // Overhead planform. Wing tips sit behind the roots; the shorter tailplanes
    // flank the fuselage. The two pairs remain distinct at five rows.
    const airplane = ['.......###...........', '.##......#####.......', '####################.', '.##......#####.......', '.......###...........'];
    function airplaneFrame(tick) {
      const frame = grid(),
        x = planeX(tick);
      const phase = Math.floor(tick / 4) % 4;
      for (let p = 0; p < 40; p += 6) {
        put(frame, p, 4, light(brass, .22 + .16 * Number((p / 6 + phase) % 4 === 0)));
      }
      stamp(frame, airplane, x, 0, ivory);
      put(frame, x, 2, honey);
      put(frame, x + 7, 0, honey);
      put(frame, x + 7, 4, cool);
      put(frame, x + 17, 2, '#C8B48F');
      return frame;
    }
    function titlePage(str, color) {
      const frame = grid();
      text(frame, str, Math.floor((40 - width(str)) / 2), 0, color);
      return frame;
    }
    const welcome = titlePage('WELCOME TO', ivory),
      city = titlePage('VICE CITY', honey);
    const gta = grid();
    const largeLetters = {
      G: ['.###.', '#....', '#.###', '#...#', '.###.'],
      T: ['#####', '..#..', '..#..', '..#..', '..#..'],
      A: ['.###.', '#...#', '#####', '#...#', '#...#'],
      V: ['#...#', '#...#', '.#.#.', '.#.#.', '..#..'],
      I: ['###', '.#.', '.#.', '.#.', '###']
    };
    for (const [glyph, x, color] of [['G', 4, ivory], ['T', 10, ivory], ['A', 16, ivory], ['V', 25, honey], ['I', 31, honey]]) {
      stamp(gta, largeLetters[glyph], x, 0, color);
    }
    const ticket = grid();
    // The amber block has clipped corners like an issued cardboard ticket.
    for (let y = 0; y < 5; y++) for (let x = 9; x < 30; x++) {
      if ((y === 0 || y === 4) && (x === 9 || x === 29)) continue;
      put(ticket, x, y, honey);
    }
    const italicR = ['..#####.', '..##..##', '.######.', '.##.##..', '##...##.'];
    const star = ['..#..', '#####', '.###.', '.#.#.'];
    stamp(ticket, italicR, 12, 0, black);
    stamp(ticket, star, 22, 1, black);
    const gates = [{
      start: 45,
      length: 16,
      from: 'plane',
      to: 'welcome',
      order: 'forward'
    }, {
      start: 86,
      length: 16,
      from: 'welcome',
      to: 'city',
      order: 'forward'
    }, {
      start: 128,
      length: 16,
      from: 'city',
      to: 'gta',
      order: 'outward'
    }, {
      start: 176,
      length: 16,
      from: 'gta',
      to: 'ticket',
      order: 'inward'
    }, {
      start: 224,
      length: 15,
      from: 'ticket',
      to: 'reset',
      order: 'forward'
    }];
    const firstFrame = airplaneFrame(0);
    const lastFlight = airplaneFrame(44);
    const sheets = {
      plane: lastFlight,
      welcome,
      city,
      gta,
      ticket,
      reset: firstFrame
    };
    function offset(group, direction) {
      if (direction === 'outward') return (Math.abs(group - 4.5) - .5) / 4;
      if (direction === 'inward') return (4.5 - Math.abs(group - 4.5)) / 4;
      return group / 9;
    }
    function tileTime(tick, g, group) {
      const spread = g.length - 7;
      return (tick - g.start - offset(group, g.order) * spread) / 7;
    }
    function pageFlip(tick, g) {
      const start = sheets[g.from],
        end = sheets[g.to],
        frame = grid();
      for (let x = 0; x < 40; x++) {
        const f = tileTime(tick, g, Math.floor(x / 4));
        for (let y = 0; y < 5; y++) {
          const loc = y * 40 + x;
          if (f <= 0 || f >= 1) {
            frame[loc] = (f <= 0 ? start : end)[loc];
            continue;
          }
          // Both halves gather at the horizontal hinge before the new face opens.
          const scale = Math.abs(1 - 2 * f);
          const sourceY = Math.round(2 + (y - 2) / Math.max(.05, scale));
          let mark = black;
          if (sourceY >= 0 && sourceY <= 4) {
            mark = light((f < .5 ? start : end)[sourceY * 40 + x], .25 + .75 * scale);
          }
          if (Math.abs(f - .5) < .10 && y === 2 && x % 4 < 3) mark = brass;
          frame[loc] = mark;
        }
      }
      return frame;
    }
    function stageColor(name, x, y, tick) {
      if (name === 'plane' || name === 'reset') {
        const t = name === 'reset' ? 0 : tick;
        const lane = bell(y - .18, .105) + bell(y - .76, .11);
        const engine = bell(x - (planeX(t) + 9) / 39, .10);
        const markers = .55 + .45 * Math.cos(x * 10 * Math.PI) ** 4;
        const envelope = .74 + .22 * Math.cos(y * 3);
        return mix(light(brass, lane * markers * .73), ivory, engine * envelope * .86);
      }
      if (name === 'welcome') {
        const topLight = bell(y - .18, .20) * (.50 + .35 * bell(x - .41, .26));
        const rim = bell(y - .85, .25) * bell(x - .69, .30);
        return mix(light(dimGold, rim * .75), ivory, topLight);
      }
      if (name === 'city') {
        const left = bell(x - .20, .12),
          right = bell(x - .78, .12);
        return mix(light(reflection, .26), honey, (left + right) * (.32 + .49 * y));
      }
      if (name === 'gta') {
        return mix(light(ivory, bell(x - .30, .15) * (.26 + .60 * (1 - y))), honey, bell(x - .76, .12) * (.35 + .46 * y));
      }
      const medallion = bell(x - .51, .17) * (.40 + .55 * bell(y - .71, .25));
      return light(honey, medallion);
    }
    function keyFlip(tick, g) {
      return keys((x, y) => {
        const f = tileTime(tick, g, Math.min(9, Math.floor(x * 10))) - .13 * y;
        const before = stageColor(g.from, x, y, 44),
          after = stageColor(g.to, x, y, tick);
        const base = mix(before, after, smooth(f));
        const tap = bell(f - .50, .14) * (.86 - .44 * y);
        return mix(base, honey, tap);
      });
    }
    const frames = [],
      keyframes = [];
    for (let tick = 0; tick < frameCount; tick++) {
      const rolling = gates.find(g => tick >= g.start && tick < g.start + g.length);
      if (rolling) {
        frames.push(pageFlip(tick, rolling));
        keyframes.push(keyFlip(tick, rolling));
        continue;
      }
      let face = 'plane';
      for (const gate of gates) if (tick >= gate.start + gate.length) face = gate.to;
      frames.push(face === 'plane' ? airplaneFrame(tick) : sheets[face].slice());
      keyframes.push(keys((x, y) => stageColor(face, x, y, tick)));
    }
    return program("vice-arrival-flapboard", "到港翻牌", "Arrival Board", "复古航站楼翻牌器把飞过的客机接成到港问候、GTA VI 和金底 R★。", ["#FFEDC8", "#FFB43D", "#C97920", "#BCD2D0"], [45, 128, 176, 240], frames, keyframes);
  }
  function wingWipe() {
    const navy = '#13142A',
      rose = '#FC557D',
      peach = '#FFAA78';
    const gold = '#F9AD18',
      ivory = '#FFEDDB',
      silver = '#DEE9F3';
    const progress = (value, from, to) => clamp((value - from) / (to - from));
    const ease = (n, a, b) => smooth(progress(n, a, b));
    const lerp = (a, b, t) => a + (b - a) * t;
    const level = (color, v) => mix(black, color, clamp(v));
    const bell = (distance, spread) => Math.exp(-distance * distance / (2 * spread * spread));
    function layer(out, image, opacity = 1, predicate = () => true) {
      for (let i = 0; i < 200; i++) if (image[i] !== black && predicate(i % 40, Math.floor(i / 40))) {
        out[i] = opacity >= 1 ? image[i] : mix(out[i], image[i], clamp(opacity));
      }
    }
    function frontJet(frame, t) {
      // A head-on airliner. Wing tips pitch up, engines hang below the wing,
      // the vertical stabilizer is cooler than the rounded nose.
      const approach = ease(t, 0, 35);
      const lift = ease(t, 30, 44);
      const half = Math.round(7 + 9 * approach);
      const c = Math.round(18 + 2 * approach + 2 * lift);
      const floor = Math.round(4 * lift);
      function jetDot(x, y, color) {
        put(frame, x + c, y + floor, color);
      }
      const dusk = [navy, '#261429', '#382334'];
      if (t < 34) {
        const runwayFade = 1 - ease(t, 18, 34);
        for (const [x, y] of [[2, 4], [5, 3], [35, 3], [38, 4]]) put(frame, x, y, level(dusk[y - 2], runwayFade));
      }
      const wing = level(silver, .88),
        warm = level(peach, .80);
      jetDot(0, 0, '#7692AF');
      jetDot(0, 1, '#D5D9E7');
      jetDot(-1, 1, '#6D7F93');
      jetDot(1, 1, '#8693A7');
      for (let x = -half; x <= half; x++) {
        const norm = Math.abs(x) / half;
        const y = norm > .83 ? 1 : 2;
        jetDot(x, y, norm > .85 ? warm : wing);
      }
      jetDot(-half, 1, '#FF4549');
      jetDot(half, 1, '#57E2A4');
      for (let x = -1; x <= 1; x++) {
        jetDot(x, 2, ivory);
        jetDot(x, 3, x === 0 ? '#F9DFB5' : '#8892A0');
      }
      jetDot(0, 4, '#A7A5A2');
      const engine = Math.max(3, Math.round(half * .46));
      for (const x of [-engine, engine]) {
        jetDot(x, 3, '#FFB47D');
        if (half >= 10) jetDot(x + Math.sign(x), 3, '#B77766');
      }
    }
    function message(str, y, color, x) {
      const img = grid();
      text(img, str, x === undefined ? Math.floor((40 - width(str)) / 2) : x, y, color);
      return img;
    }
    function colorRows(image, from, to) {
      for (let i = 0; i < 200; i++) if (image[i] !== black) image[i] = mix(from, to, Math.floor(i / 40) / 4);
      return image;
    }
    const welcome = colorRows(message('WELCOME TO', 0, ivory), ivory, '#FAC4B8');
    const city = colorRows(message('VICE CITY', 0, ivory), '#FFD7A7', '#F77999');
    const gtaLetters = [['.####', '##...', '##.##', '##..#', '.####'], ['#####', '..#..', '..#..', '..#..', '..#..'], ['.###.', '#...#', '#####', '#...#', '#...#']];
    function gtaArt(out, t) {
      const open = ease(t, 126, 143);
      const left = Math.round(2 - 21 * (1 - open));
      gtaLetters.forEach((shape, i) => stamp(out, shape, left + i * 6, 0, ivory));
      const vx = 22;
      const tone = y => ['#FFCD82', '#FFA17B', '#FB788B', '#EF5DA2', '#CA4CAA'][y];
      const v = ['##.....##', '##.....##', '.##...##.', '..##.##..', '...###...'];
      const one = ['#####', '..#..', '..#..', '..#..', '#####'];
      stamp(out, v, vx, 0, tone);
      stamp(out, one, vx + 11, 0, tone);
    }
    // The supplied official vector was area-sampled into a square 16×16
    // coverage mask. The native window moves through its unflattened contour.
    const brandMaster = ['00EFFFFFD7000000', '03FFFFFFFF500000', '06FF6227FF700000', '09FF2003FF600000', '0CFF777DFD100000', '1FFFFFFFB1000000', '3FFA77DFF2000000', '7FF4007FF3060000', 'AFF1006FF32E1000', 'DFC0007FF3AF4000', '2210003EFCFFB993', '00000004EFFFFE40', '000000008FFFD100', '00000000DFFFD000', '00000005E719F000', '0000000720006200'].map(row => Array.from(row, d => parseInt(d, 16) / 15));
    function masterWindow(t) {
      const img = grid();
      const rowOffset = 11 * ease(t, 180, 198);
      const upper = Math.floor(rowOffset),
        frac = rowOffset - upper;
      for (let y = 0; y < 5; y++) for (let x = 0; x < 16; x++) {
        const a = brandMaster[upper + y]?.[x] || 0,
          b = brandMaster[upper + y + 1]?.[x] || 0;
        const cov = lerp(a, b, frac);
        if (cov > .035) put(img, 12 + x, y, level(mix('#FFD56B', '#FFAE1D', (upper + y) / 15), cov));
      }
      return img;
    }
    function logoArt() {
      const out = grid();
      const r = ['..######..', '..##...##.', '.#######..', '.##..##...', '##....###.'];
      const star = ['...#...', '#######', '..###..', '.##.##.'];
      stamp(out, r, 11, 0, y => mix('#FFDA78', '#FFAB0C', y / 4));
      stamp(out, star, 21, 1, y => mix('#FFE3A1', '#FFC13D', y / 3));
      return out;
    }
    const logo = logoArt();
    function screen(t) {
      const out = grid();
      if (t < 50) {
        frontJet(out, t);
        if (t >= 36) {
          const edge = -6 + 53 * ease(t, 36, 51);
          for (let y = 0; y < 5; y++) for (let x = 0; x < 40; x++) {
            const d = edge - (x + .8 * (4 - y));
            if (d >= 0) {
              out[y * 40 + x] = welcome[y * 40 + x];
            } else if (d > -2.4) {
              out[y * 40 + x] = level(peach, Math.max(.1, 1 + d / 2.6) * .7);
            }
          }
        }
        return out;
      }
      if (t < 79) {
        layer(out, welcome);
        return out;
      }
      if (t < 90) {
        const dy = Math.round(5 * ease(t, 79, 89));
        for (let y = 0; y < 5; y++) for (let x = 0; x < 40; x++) out[y * 40 + x] = y + dy < 5 ? welcome[(y + dy) * 40 + x] : city[(y + dy - 5) * 40 + x];
        return out;
      }
      if (t < 119) {
        layer(out, city);
        return out;
      }
      if (t < 141) {
        const startX = Math.floor((40 - width('VICE CITY')) / 2);
        const cut = ease(t, 119, 130);
        const offset = Math.round(8 * cut);
        for (let y = 0; y < 5; y++) for (let x = startX + 7; x < 40; x++) {
          const i = y * 40 + x;
          if (city[i] !== black) put(out, x + offset, y, level(city[i], 1 - cut));
        }
        const drift = ease(t, 120, 139);
        const vi = message('VI', 0, ivory, Math.round(lerp(startX, 23, drift)));
        layer(out, colorRows(vi, '#FFD4A0', '#F15F98'), 1 - ease(t, 135, 141));
        if (t >= 126) {
          const lock = grid();
          gtaArt(lock, t);
          layer(out, lock, 1, x => x < 20);
          layer(out, lock, ease(t, 134, 141), x => x >= 20);
        }
        return out;
      }
      if (t < 178) {
        gtaArt(out, t);
        return out;
      }
      if (t < 200) {
        const scan = masterWindow(t);
        if (t < 182) {
          const previous = grid();
          gtaArt(previous, 148);
          const fraction = ease(t, 177, 181);
          for (let i = 0; i < 200; i++) out[i] = mix(previous[i], scan[i], fraction);
        } else layer(out, scan);
        return out;
      }
      if (t < 206) {
        // The star at the foot of the master and the landing mark
        // occupy the same side, so the eye can follow it into the lockup.
        const last = masterWindow(198);
        for (let i = 0; i < 200; i++) out[i] = mix(last[i], logo[i], ease(t, 199, 205));
        return out;
      }
      if (t < 229) {
        layer(out, logo);
        return out;
      }
      const jet = grid();
      frontJet(jet, 0);
      const edge = 45 - 52 * ease(t, 229, 238);
      for (let y = 0; y < 5; y++) for (let x = 0; x < 40; x++) {
        const i = y * 40 + x,
          d = x - .55 * y - edge;
        out[i] = d >= 0 ? jet[i] : logo[i];
        if (t > 229 && t < 238 && Math.abs(d) < .6) out[i] = level('#FC865D', .50);
      }
      return out;
    }
    function keyShot(t, x, y) {
      if (t < 51) {
        const overhead = ease(t, 4, 47),
          band = -.27 + 1.60 * overhead;
        const night = mix('#172842', '#533044', 1 - y);
        const wings = bell(y - band - .08 * Math.abs(x - .5), .15);
        const rim = bell(y - band - .24 * Math.abs(x - .5) + .15, .095);
        return mix(level(night, (.47 + .37 * (1 - y)) * (1 - wings)), '#FFA575', .83 * rim);
      }
      if (t < 119) {
        const field = mix('#D46781', '#6E5289', Math.min(1, y * .9 + x * .16));
        const fall = bell(y - (-.25 + 1.54 * ease(t, 78, 93)), .16);
        const lettering = mix(level(field, .34 + .16 * (1 - y)), '#FFAE80', .67 * fall);
        return t < 58 ? mix(keyShot(50, x, y), lettering, ease(t, 50, 58)) : lettering;
      }
      if (t < 177) {
        const trail = bell(x - (-.15 + 1.38 * ease(t, 119, 147)), .13);
        const cool = level(mix('#BF4C94', '#5C387C', y), .50 + .25 * (1 - y));
        const title = mix(cool, '#FFCB8F', .76 * trail);
        return t < 126 ? mix(keyShot(118, x, y), title, ease(t, 118, 126)) : title;
      }
      const track = ease(t, 179, 199);
      const headX = lerp(.36, .63, track),
        headY = lerp(.16, .68, track);
      const pool = bell(x - headX, .16) * bell(y - headY, .28);
      const old = level(mix('#BF4C94', '#5C387C', y), .50 + .25 * (1 - y));
      if (t === 177) return mix(old, '#FCD892', bell(x - 1.23, .16) * .22);
      const goldField = level(gold, .055 + .30 * bell(x - .44, .24) * (.95 - .55 * y));
      const starField = mix(goldField, '#FFCD65', pool * (.72 - .25 * ease(t, 201, 217)));
      const color = mix(old, starField, ease(t, 177, 185));
      if (t < 229) return color;
      return mix(color, keyShot(0, x, y), ease(t, 229, 238));
    }
    const frames = [],
      keyframes = [];
    for (let f = 0; f < frameCount; f++) {
      frames.push(screen(f));
      keyframes.push(keys((x, y) => keyShot(f, x, y)));
    }
    return program("vice-arrival-wing-wipe", "机翼擦幕", "Wing Wipe", "迎面飞来的机翼渐渐撑满顶屏，浅金翼影越过键区。 机翼斜边擦开 WELCOME TO。字牌向上滚一格接着一格，换成 VICE CITY。 VICE 的 V 与 I 向右移，GTA 从左侧跟入，整组片名停住。 沿原标轮廓从 R 头部向右下星形纵扫，再停在金色 R★ 落款。", ["#DEE9F3", "#FFEDDB", "#FFAA78", "#FC557D", "#F9AD18", "#704282"], [44, 126, 178, 240], frames, keyframes);
  }
  function trailerCut() {
    const ivory = '#FFEAD2',
      peach = '#FF9871',
      pink = '#F04787',
      gold = '#FFB829';
    const ramp = (v, a, b) => clamp((v - a) / (b - a));
    const dim = (c, n) => mix(black, c, n);
    const bell = (v, w) => Math.exp(-(v * v) / (2 * w * w));
    const body = ['........##...........', '.##......####........', '..###################', '.##......####........', '........##...........'];
    const bigG = ['.####', '##...', '##.##', '##..#', '.####'];
    const bigT = ['#####', '..#..', '..#..', '..#..', '..#..'];
    const bigA = ['.###.', '##.##', '#####', '##.##', '##.##'];
    const bigV = ['##...##', '##...##', '.##.##.', '.##.##.', '..###..'];
    const bigI = ['###', '.#.', '.#.', '.#.', '###'];
    const scriptR = ['...#######..', '..##....###.', '..########..', '.##..###....', '###....###..'];
    const star = ['.......', '...#...', '.#####.', '..###..', '.#...#.'];
    const centered = (g, title, color, xOffset = 0) => {
      const x = Math.floor((40 - width(title)) / 2) + xOffset;
      text(g, title, x, 0, color);
    };
    function airplane(g, f) {
      if (f < 40) {
        const dx = f <= 20 ? 6 + 5 * smooth(f / 20) : 11 + 39 * Math.pow(ramp(f, 20, 40), 1.42);
        stamp(g, body, Math.round(dx), 0, ivory);
        put(g, dx + 8, 4, pink);
        put(g, dx + 1, 3, peach);
        put(g, dx + 20, 2, gold);
        put(g, dx + 9, 3, peach);
        put(g, dx + 10, 3, peach);
      }
      if (f >= 31 && f < 54) {
        const p = smooth(ramp(f, 31, 53));
        const edge = -14 + 63 * p;
        for (let y = 0; y < 5; y++) for (let x = 0; x < 40; x++) {
          const behind = edge - (x + y * 1.7);
          if (behind >= 0 && behind < 8) {
            const brightness = behind < 1.5 ? .82 : .39 * (1 - behind / 8);
            put(g, x, y, dim(behind < 1.5 ? peach : pink, brightness));
          }
        }
      }
    }
    function welcome(g, f) {
      if (f < 87) {
        centered(g, 'WELCOME TO', dim(ivory, .50 + .50 * smooth(ramp(f, 54, 59))));
      } else if (f < 93) {
        // The emulsion line crosses the letter strokes once, masking the card change.
        const a = grid(),
          b = grid(),
          edge = (f - 86) * 8.8 - 8;
        centered(a, 'WELCOME TO', ivory);
        centered(b, 'VICE CITY', peach);
        for (let y = 0; y < 5; y++) for (let x = 0; x < 40; x++) {
          const p = x + y * .65 - edge,
            index = y * 40 + x;
          if (p > 1) g[index] = a[index];
          if (p < -1) g[index] = b[index];
          if (Math.abs(p) <= 1 && (p > 0 && a[index] !== black || p <= 0 && b[index] !== black)) g[index] = gold;
        }
      } else {
        const intensity = f < 124 ? 1 : 1 - .87 * smooth(ramp(f, 124, 131));
        centered(g, 'VICE CITY', dim(peach, intensity));
        if (f >= 126) {
          const x = 21 + Math.round(3 * ramp(f, 126, 131));
          for (let y = 0; y < 5; y++) put(g, x + Math.floor(y / 2), y, dim(pink, ramp(f, 126, 131) * .80));
        }
      }
    }
    function gameTitle(g, f) {
      const enter = smooth(ramp(f, 132, 142));
      const exit = smooth(ramp(f, 171, 183));
      const hot = dim(ivory, enter * (1 - exit)),
        rose = dim(pink, .72 + .28 * enter);
      stamp(g, bigG, 3, 0, hot);
      stamp(g, bigT, 9, 0, hot);
      stamp(g, bigA, 15, 0, hot);
      stamp(g, bigV, 22, 0, dim(pink, .72 * (1 - exit) + .28 * enter * (1 - exit)));
      stamp(g, bigI, 31, 0, dim(rose, (.68 + .32 * enter) * (1 - exit)));
      if (f >= 171) {
        for (let y = 0; y < 5; y++) put(g, 22 + Math.round(y * .58), y, mix(pink, gold, exit));
      }
    }
    function signature(g, f) {
      if (f < 190) {
        const j = f - 184;
        for (let y = 0; y < 5; y++) put(g, 22 + Math.round(y * .58) - Math.floor(j * .5), y, dim(gold, 1 - j * .06));
      }
      const rise = .24 + .76 * smooth(ramp(f, 184, 193));
      const out = 1 - smooth(ramp(f, 227, 238));
      stamp(g, scriptR, 11, 0, dim(gold, rise * out));
      const wink = .25 + .75 * smooth(ramp(f, 189, 198));
      stamp(g, star, 23, 0, dim(gold, wink * (1 - smooth(ramp(f, 232, 239)) * .93)));
      if (f >= 235) put(g, 26, 2, dim(gold, .28 + .72 * ramp(f, 235, 239)));
    }
    function spill(x, y, f) {
      if (f < 54) {
        const wake = f < 34 ? .18 + 1.10 * (f / 34) : -.31 + 1.78 * smooth(ramp(f, 31, 53));
        const center = wake - .13 * y;
        const wing = bell(x - center, .092 + .022 * y);
        const stripe = bell(x - (center - .10), .042);
        const v = (wing * .66 + stripe * .16) * (.94 - .30 * y);
        return dim(mix(peach, pink, .42 + .35 * y), v);
      }
      if (f < 132) {
        const p = smooth(ramp(f, 87, 94));
        const a = bell(x - .33, .2),
          b = bell(x - .64, .23);
        const base = (a * (1 - p) + b * p) * (.18 + .24 * (1 - y));
        const edit = bell(f - 90, 2.0) * bell(x - (f - 86) / 8, .16) * .24;
        return dim(mix(ivory, peach, p), base + edit);
      }
      if (f < 184) {
        const p = smooth(ramp(f, 132, 143)),
          drift = smooth(ramp(f, 170, 183));
        const diag = bell(x - (.65 + .12 * (1 - y) - .10 * drift), .105);
        const left = bell(x - .24, .19) * .18 * (1 - drift);
        return dim(x < .43 ? ivory : mix(pink, gold, drift), (.42 + .58 * p) * (left + diag * .60));
      }
      const dot = bell(x - .69, .12) * bell(y - .54, .26);
      const goldLeft = bell(x - (.39 + .10 * (1 - y)), .14) * (.35 + .44 * (1 - y));
      const a = 1 - smooth(ramp(f, 226, 239));
      return dim(gold, a * (goldLeft * .57 + dot * (.25 + .44 * smooth(ramp(f, 188, 199)))));
    }
    const frames = [],
      keyframes = [];
    for (let f = 0; f < frameCount; f++) {
      const g = grid();
      if (f < 54) airplane(g, f);
      else if (f < 132) welcome(g, f);
      else if (f < 184) gameTitle(g, f);
      else signature(g, f);
      const keyFrame = keys((x, y) => spill(x, y, f));
      if (f >= 234) {
        const p = smooth(ramp(f, 233, 239));
        for (let i = 0; i < g.length; i++) {
          const distance = Math.abs(i % 40 - 26);
          const delay = .30 * clamp(distance / 20);
          const reveal = smooth((p - delay) / (1 - delay));
          g[i] = mix(g[i], frames[0][i], reveal);
        }
        for (let i = 0; i < keyFrame.length; i++) keyFrame[i] = mix(keyFrame[i], keyframes[0][i], p);
      }
      frames.push(g);
      keyframes.push(keyFrame);
    }
    return program("vice-arrival-c", "预告片剪辑", "Trailer Cut", "整机追随客机，一道机翼拖进欢迎字幕，霞红 V 被接成金色片尾签名。", ["#FFEAD2", "#FF9871", "#F04787", "#FFB829"], [54, 132, 184, 240], frames, keyframes);
  }
  window.StudioArrivalPrograms = [arrivalBoard(), wingWipe(), trailerCut()];
})();
