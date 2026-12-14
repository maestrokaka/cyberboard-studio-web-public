(function installMiamiPresets(data) {
  'use strict';

  const WIDTH = 40;
  const ROWS = 5;
  const BLACK = '#000000';
  const TAU = 2 * Math.PI;
  const clamp = value => Math.min(1, Math.max(0, value));
  const wave = turns => 0.5 + 0.5 * Math.cos(TAU * turns);
  const shades = new Map();

  function components(color) {
    const value = parseInt(color.slice(1), 16);
    return [value >>> 16, (value >>> 8) & 255, value & 255];
  }

  function hex(red, green, blue) {
    const value = (Math.round(red) << 16) | (Math.round(green) << 8) | Math.round(blue);
    return '#' + value.toString(16).padStart(6, '0').toUpperCase();
  }

  function tint(color, light) {
    if (!shades.has(color)) {
      const [r, g, b] = components(color);
      shades.set(color, Array.from({length: 33}, (_, i) => hex(r * i / 32, g * i / 32, b * i / 32)));
    }
    return shades.get(color)[Math.round(clamp(light) * 32)];
  }

  function blend(a, b, mix) {
    if (mix <= 0 || a === b) return a;
    if (mix >= 1) return b;
    const rgb = components(a);
    const other = components(b);
    return hex(...rgb.map((v, i) => v + (other[i] - v) * mix));
  }

  function pixel(frame, x, y, color) {
    if (x >= 0 && x < WIDTH && y >= 0 && y < ROWS) frame[y * WIDTH + x] = color;
  }

  function stencil(frame, rows, left, top, paint) {
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] !== '.') pixel(frame, left + x, top + y, paint(row[x], x, y));
      }
    });
  }

  // Work in the physical keyboard plane. Matrix indices are not a rectangular
  // 15×6 keyboard: this includes the three spacebar lamps and skips its holes.
  const zones = data.views.front.keyZones.map(({index, quad}) => ({
    index,
    x: quad.reduce((sum, point) => sum + point[0], 0) / quad.length,
    y: quad.reduce((sum, point) => sum + point[1], 0) / quad.length,
  }));
  const xs = zones.map(zone => zone.x);
  const ys = zones.map(zone => zone.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;
  for (const zone of zones) {
    zone.x = (zone.x - left) / width;
    zone.y = (zone.y - top) / height;
  }

  const palm = [
    '..##...##..',
    '##..###..##',
    '#..###.##.#',
    '....##.....',
    '...##......',
  ];
  const distantPalm = ['..#.#..', '####.##', '#..#..#', '...#...'];
  const skyline = [1, 1, 0, 0, 0, 1, 2, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0];

  function sunset(frame, t) {
    const sun = 26 - 6 * t;
    const sunY = 1 + 1.3 * t;
    const sky = ['#39276C', '#8E3180', '#EB525C', '#FF853E'];
    for (let x = 0; x < WIDTH; x++) {
      for (let y = 0; y < 4; y++) {
        const distance = ((x - sun) / 4.6) ** 2 + ((y - sunY) / 2.8) ** 2;
        const glow = 0.28 + 0.59 * Math.max(0, 1 - Math.abs(x - sun) / 27);
        let color = distance <= 1 ? (y < 2 ? '#FFD34A' : '#FF992E') : tint(sky[y], glow);
        if (3 - y < skyline[(x + Math.floor(4 * t)) % skyline.length]) color = '#210F35';
        pixel(frame, x, y, color);
      }
      const glint = Math.max(0, 1 - Math.abs(x - sun) / 7) * wave(x * .145 - 1.5 * t);
      const turquoise = wave(x / 11 + t * 1.5);
      pixel(frame, x, 4, glint > .32 ? tint('#FF9939', glint) : tint('#10E1D5', .08 + .55 * turquoise ** 3));
    }
    stencil(frame, distantPalm, 37 - Math.round(7 * t), 1, () => '#210F32');
    stencil(frame, palm, 7 - Math.round(15 * t), 0, () => BLACK);
  }

  function sunsetKeys(x, y, t) {
    const delta = Math.abs(x - (.68 - .23 * t) - .09 * Math.sin(y * 5 - TAU * t));
    const reflection = clamp(1 - delta / .26);
    if (reflection > .16) return tint(y < .45 ? '#FF713D' : '#FFC32E', reflection * (.58 + .42 * wave(y - t)));
    const tide = wave(x * 1.25 + y * .39 + t * .72);
    return tide < .41 ? BLACK : tint('#00D6BB', .76 * (tide - .36));
  }

  const hotel = [
    '....nnn.......',
    '..nnn.nnn.....',
    '.nn....wnnn...',
    '.n.w.w.w..nn..',
    'nnnnnnnnnnnnnn',
  ];
  const tower = [
    '....h......',
    '...hhh.....',
    '.hhhwhhh...',
    '.h.w.w.hhh.',
    'hhhhhhhhhhh',
  ];
  const marquee = [
    'a.....a.bbb',
    '.a...a...b.',
    '.a...a...b.',
    '..a.a....b.',
    '...a....bbb',
  ];

  function oceanDrive(frame, t) {
    const tube = (tone, x, y, phase) => {
      const traveling = wave(phase + x * .035 + y * .06 - t);
      return tint(tone, .23 + .77 * traveling ** 1.4);
    };
    stencil(frame, hotel, 0, 0, (part, x, y) =>
      part === 'w' ? tube('#FFAD44', x, y, .13) : tube('#19F6E0', x, y, .1));
    stencil(frame, tower, 29, 0, (part, x, y) =>
      part === 'w' ? tube('#FFE08F', x, y, .72) : tube('#FF5284', x, y, .65));
    stencil(frame, marquee, 15, 0, (part, x, y) =>
      tube(part === 'a' ? '#FF57A0' : '#FFA54C', x, y, part === 'a' ? .28 : .45));
    // A small marquee chaser travels between the two facades, below the sign.
    pixel(frame, 13, Math.round(1.5 + 1.5 * Math.sin(t * TAU)), '#FC9245');
    pixel(frame, 27, Math.round(1.5 - 1.5 * Math.sin(t * TAU)), '#4DFBD8');
  }

  function oceanKeys(x, y, t) {
    const suite = Math.min(4, Math.floor(x * 5));
    const section = wave(suite * .19 - t + y * .10);
    const window = wave(y * .85 + x * 2.3 - t);
    if (section < .34 || window < .12) return BLACK;
    const colors = ['#08EDD8', '#13B2EA', '#FF398B', '#FFAA43', '#FC367C'];
    return tint(colors[suite], (.12 + .77 * section) * (.55 + .45 * window));
  }

  function midnight(frame, t) {
    const bend = Math.sin(t * TAU - .6);
    const focus = 20 + 4.8 * bend;
    // Distant buildings stay level while the road's near edges sweep through the bend.
    for (let x = 0; x < WIDTH; x++) {
      const building = skyline[(x + 4) % skyline.length];
      pixel(frame, x, 0, building ? (building > 1 ? '#9654C4' : '#29416C') : BLACK);
    }
    for (let y = 1; y < ROWS; y++) {
      const depth = y / 4;
      const center = focus - bend * 5 * depth;
      const span = 1.5 + 16.4 * depth ** 1.8;
      const dash = wave(1.5 / (depth + .2) - 3 * t);
      for (let x = 0; x < WIDTH; x++) {
        const distance = Math.abs(x - center);
        if (Math.abs(distance - span) < .85 + depth * .38) {
          pixel(frame, x, y, tint(x < center ? '#149BFF' : '#FA2588', .51 + .46 * depth));
        } else if (distance < span) {
          const lane = Math.abs(distance - span * .32);
          if (lane < .7 && dash > .49) pixel(frame, x, y, tint('#4FE0F6', dash * (.45 + .48 * depth)));
          else if (y > 1) pixel(frame, x, y, '#100B24');
        }
      }
    }
    const carX = Math.round(focus - 6.2 + 4.4 * Math.sin(TAU * t + .6));
    const rivalX = Math.round(focus + 4.2 + 2.4 * Math.sin(TAU * t - .6));
    // A rear windscreen, twin brake lights and an asymmetric trailing reflection.
    stencil(frame, ['.cc.', 'r..r'], carX - 2, 2, part => part === 'r' ? '#FF332E' : '#1A72B6');
    pixel(frame, carX - 3, 4, '#8F1736');
    pixel(frame, carX + 2, 4, '#D82345');
    stencil(frame, ['.c.', 'a.a'], rivalX - 1, 1, part => part === 'a' ? '#FFB53C' : '#254FA2');
  }

  function midnightKeys(x, y, t) {
    const center = .5 + .12 * Math.sin(t * TAU) * (1 - y);
    const distance = Math.abs(x - center);
    const shoulder = clamp(1 - Math.abs(distance - (.06 + .35 * y)) / .145);
    const tail = wave(1.13 * y - 2 * t + (x < center ? .2 : 0));
    if (shoulder < .12) {
      // A passing overhead lamp casts a narrow diagonal reflection beyond
      // the road edges. Most of this area stays unlit between passes.
      const passing = clamp((wave(.91 * x + .36 * y - t) - .89) / .11);
      return passing > .08 ? tint('#6079F6', .55 * passing) : BLACK;
    }
    return tint(x < center ? '#127DFF' : '#FF2476', shoulder * (.49 + .51 * tail));
  }

  const alphabet = {
    A: ['010','101','111','101','101'], D: ['110','101','101','101','110'],
    E: ['111','100','110','100','111'], F: ['111','100','110','100','100'],
    G: ['111','100','101','101','111'], H: ['101','101','111','101','101'],
    I: ['111','010','010','010','111'], N: ['1001','1101','1011','1001','1001'],
    O: ['010','101','101','101','010'], R: ['110','101','110','101','101'],
    T: ['111','010','010','010','010'], U: ['101','101','101','101','111'],
    B: ['110','101','110','101','110'], C: ['011','100','100','100','011'],
    J: ['011','001','001','101','010'], K: ['101','101','110','101','101'],
    L: ['100','100','100','100','111'], M: ['10001','11011','10101','10001','10001'],
    P: ['110','101','110','100','100'], Q: ['0110','1001','1001','1011','0111'],
    S: ['011','100','010','001','110'], W: ['10001','10001','10101','11011','10001'],
    X: ['101','101','010','101','101'], Y: ['101','101','010','010','010'],
    Z: ['111','001','010','100','111'], 0: ['111','101','101','101','111'],
    1: ['010','110','010','010','111'], 2: ['110','001','010','100','111'],
    3: ['110','001','010','001','110'], 4: ['101','101','111','001','001'],
    5: ['111','100','110','001','110'], 6: ['011','100','111','101','111'],
    7: ['111','001','010','010','010'], 8: ['111','101','111','101','111'],
    9: ['111','101','111','001','110'],
    V: ['101','101','101','101','010'], ' ': ['0','0','0','0','0'],
  };
  const words = ['GRAND', 'THEFT', 'AUTO VI'];

  function titleFrame(word, palette, shift) {
    const frame = Array(WIDTH * ROWS).fill(BLACK);
    const glyphs = [...word].map(letter => alphabet[letter]);
    const total = glyphs.reduce((n, rows) => n + rows[0].length + 1, -1);
    let x = Math.floor((WIDTH - total) / 2) + shift;
    for (const glyph of glyphs) {
      for (let y = 0; y < ROWS; y++) {
        for (let col = 0; col < glyph[y].length; col++) {
          if (glyph[y][col] === '1') pixel(frame, x + col, y, palette[y === 4 ? 1 : 0]);
        }
      }
      x += glyph[0].length + 1;
    }
    for (const edge of [0, 1, 38, 39]) {
      pixel(frame, edge, 2, tint(palette[1], edge === 0 || edge === 39 ? .55 : .24));
    }
    return frame;
  }

  function create(spec) {
    const frames = [];
    const keyframes = [];
    const stages = [];
    const frameCount = spec.sceneLength + 3 * spec.cardLength;
    const titleCards = words.map(word => [0, 1, 2, 3].map(shift => titleFrame(word, spec.titles, shift)));
    for (let i = 0; i < frameCount; i++) {
      const t = i / spec.sceneLength;
      const screen = Array(WIDTH * ROWS).fill(BLACK);
      const keys = Array(90).fill(BLACK);
      const phase = i / frameCount;
      // Continue keyboard movement under the titles; its time parameter is fully periodic.
      const keyT = spec === sunsetSpec ? wave(phase + .5) : phase;
      for (const zone of zones) keys[zone.index] = spec.keys(zone.x, zone.y, keyT);
      if (i < spec.sceneLength) {
        spec.paint(screen, t);
        stages.push(spec.scenes[Math.min(2, Math.floor(3 * t))]);
      } else {
        const elapsed = i - spec.sceneLength;
        const card = Math.floor(elapsed / spec.cardLength);
        const position = elapsed % spec.cardLength;
        const enter = clamp((position + 1) / 5);
        const shift = Math.round(3 * (1 - enter));
        const caption = titleCards[card][shift];
        const exit = clamp((spec.cardLength - 1 - position) / (card === 2 ? 7 : 4));
        if (card === 0 && enter < 1) spec.paint(screen, 1);
        if (card === 2 && exit < 1) spec.paint(screen, 0);
        for (let n = 0; n < screen.length; n++) screen[n] = blend(screen[n], caption[n], Math.min(enter, exit));
        stages.push(words[card]);
      }
      frames.push(screen);
      keyframes.push(keys);
    }
    return {
      id: spec.id, name: spec.name, description: spec.description,
      speed_ms: spec.speed, frame_count: frameCount, palette: spec.palette,
      tagline: spec.scenes.join(' → '), frames, keyframes, stages,
    };
  }

  // Garage signatures use the same five-row type as the built-in end titles.
  window.StudioMiamiTitles = Object.freeze({
    frame: (text, palette) => titleFrame(text, palette, 0),
  });

  const sunsetSpec = {
    id: 'gta-vi-sunset', name: 'GTA VI · 落日海岸',
    description: '落日映在海面上，近处的棕榈从远岸天际线前掠过，金色反光掠过键盘。片尾依次亮起 GRAND、THEFT、AUTO VI。',
    palette: ['#FFD34A', '#FF713D', '#8E3180', '#00D6BB'],
    titles: ['#FFD34A', '#FF713D'], speed: 50, sceneLength: 128, cardLength: 29,
    scenes: ['斜阳入海', '棕影掠岸', '潮面余辉'], paint: sunset, keys: sunsetKeys,
  };
  const oceanSpec = {
    id: 'gta-vi-ocean-drive', name: 'GTA VI · 海洋大道',
    description: '装饰艺术酒店的阶梯檐口、竖向灯塔与中央 VI 招牌依次通电。橱窗灯在键盘上接力，片尾显示 GRAND THEFT AUTO VI。',
    palette: ['#19F6E0', '#FF57A0', '#FFA54C', '#13B2EA'],
    titles: ['#19F6E0', '#FF57A0'], speed: 45, sceneLength: 138, cardLength: 32,
    scenes: ['海蓝檐线', 'VI 灯牌', '粉霞窗影'], paint: oceanDrive, keys: oceanKeys,
  };
  const midnightSpec = {
    id: 'gta-vi-midnight', name: 'GTA VI · 午夜追缉',
    description: '双车驶过弯道，红色尾灯、双侧路肩与冰蓝虚线向前展开。尾迹延伸到键盘两侧，片尾显示 GRAND THEFT AUTO VI。',
    palette: ['#149BFF', '#FA2588', '#FF332E', '#FFB53C'],
    titles: ['#4FE0F6', '#FF2476'], speed: 40, sceneLength: 136, cardLength: 37,
    scenes: ['驶入高架', '双车过弯', '尾灯追迹'], paint: midnight, keys: midnightKeys,
  };

  const editions = [sunsetSpec, oceanSpec, midnightSpec];
  const retired = new Set([
    ...editions.map(spec => spec.id),
    'neon-rift', 'data-storm', 'redline-rush',
    'kaka-rossonero-22', 'kaka-breakaway', 'candidate-kaka-san-siro',
  ]);
  const previous = data.designs.filter(design => retired.has(design.id));
  const previousIds = new Set(previous.map(design => design.id));
  // Older workspaces can still reference their original slot art by ID.
  data.legacyDesigns = [...(data.legacyDesigns || []), ...previous,
    ...editions.filter(spec => !previousIds.has(spec.id)).map(create)];
  data.designs = data.designs.filter(design => !retired.has(design.id));
  data.retiredPresetIds = retired;
  Object.assign(data.presetPreviews, {
    'gta-vi-sunset': 32,
    'gta-vi-ocean-drive': 41,
    'gta-vi-midnight': 47,
  });
})(window.STUDIO_DATA);
