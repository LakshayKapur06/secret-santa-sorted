import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';

const palette: Record<string, string> = {
  B: '#132342', D: '#23477d', L: '#85d1fb', W: '#f2faff', S: '#afdff6',
  R: '#e65b73', C: '#ab345a', P: '#ffc5a9', G: '#54c4a7', E: '#277a77', Y: '#fff0a4',
};

const sprites = {
  gift: [
    '...LL.LL....',
    '..LDLLDL....',
    '...LLLL.....',
    '.CCCCCCCCCC.',
    '.RRRLLLLRRD.',
    '.WWWWWWWWWD.',
    '..CRRLLRCD..',
    '..CRRLLRCD..',
    '..CRRLLRCD..',
    '..CCCCCCCC..',
  ],
  blueGift: [
    '...WW.WW....',
    '..WSWWSW....',
    '...WWWW.....',
    '.DDDDDDDDDD.',
    '.LLLWWLLLLD.',
    '.SSSSSSSSSD.',
    '..DLLWWLDD..',
    '..DLLWWLDD..',
    '..DLLWWLDD..',
    '..DDDDDDDD..',
  ],
  santa: [
    '......RRR....',
    '.....RRRRR...',
    '....CRRRRWW..',
    '...WWWWWWWW..',
    '....PPPPPP...',
    '...PBPBPBW...',
    '....PPPPPWW..',
    '...WWWWWWW...',
    '..CRRWWRRRC..',
    '..PRRWWRRRP..',
    '...BBBBBBB...',
    '...RRYYRRC...',
    '...RRCCRR....',
    '...BB..BB....',
    '..BBB..BBB...',
  ],
  elf: [
    '......Y......',
    '.....GG......',
    '....GGGG.....',
    '...EGGGGE....',
    '...RRRRRR....',
    '..PPPPPPPP...',
    '...BPBPBP....',
    '...PPPPPP....',
    '..EGGRRGGE...',
    '..PEGGGGEP...',
    '...BBBBBB....',
    '...EYYEGE....',
    '...DD.DD.....',
    '..RR..RRR....',
  ],
  snowman: [
    '....DDDDD....',
    '....DDDDD....',
    '..DDDDDDDDD..',
    '...WWWWWW....',
    '..WBWWBWWS...',
    '..WWWYWWWS...',
    '...RRRRRR....',
    '..SWWRWWWS...',
    '.SWWWRWWWWS..',
    '.SWWWDBWWWS..',
    '..SWWWWWSS...',
    '...SSSSSS....',
  ],
  lock: [
    '...LLLL...',
    '..LL..LL..',
    '..L....L..',
    '.WWWWWWWW.',
    '.WWWWWWWW.',
    '.WWBDWWWW.',
    '.WWBDWWWW.',
    '.WWWWWWWW.',
    '..SSSSSS..',
  ],
  swap: [
    '......L...',
    '.......L..',
    '.LLLLLLLL.',
    '.......L..',
    '......L...',
    '...W......',
    '..W.......',
    '.WWWWWWWW.',
    '..W.......',
    '...W......',
  ],
  heart: [
    '..WW..WW..',
    '.WWWWWWWW.',
    '.WWWWWWWL.',
    '.WWWWWWWL.',
    '..WWWWWL..',
    '...WWWL...',
    '....LL....',
  ],
} as const;

type SpriteName = keyof typeof sprites;

function paintSprite(name: SpriteName, paint: (x: number, y: number, color: string) => void) {
  sprites[name].forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = palette[row[x]];
      if (color) paint(x, y, color);
    }
  });
}

export function PixelSprite({ name, scale = 2 }: { name: SpriteName; scale?: number }) {
  const sprite = sprites[name];
  const pixels: string[] = [];
  paintSprite(name, (x, y, color) => pixels.push(`${x * scale}px ${y * scale}px 0 ${color}`));
  const width = Math.max(...sprite.map(row => row.length)) * scale;
  return <span aria-hidden="true" className="pixel-sprite" style={{ width, height: sprite.length * scale }}>
    <span style={{ width: scale, height: scale, boxShadow: pixels.join(',') }} />
  </span>;
}

export function PixelSnow({ count = 34 }: { count?: number }) {
  return <div className="snowfield" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => {
      const flake = index % 5 === 0;
      const style = {
        '--left': ((index * 31 + 7) % 101) + '%',
        '--size': (flake ? 9 + (index % 2) * 2 : 2 + index % 3) + 'px',
        '--drift': (index % 2 ? 1 : -1) * (17 + index % 39) + 'px',
        '--duration': (12 + index % 16) + 's',
        '--delay': -(index * 5 + 3) + 's',
        '--opacity': flake ? .8 : .27 + (index % 5) * .12,
      } as CSSProperties;
      return <span className={'snowflake' + (flake ? ' snow-crystal' : '')} style={style} key={index} />;
    })}
  </div>;
}

const WIDTH = 288;
const HEIGHT = 184;

function drawScene(context: CanvasRenderingContext2D) {
  const rect = (x: number, y: number, width: number, height: number, color: string) => {
    context.fillStyle = color;
    context.fillRect(x, y, width, height);
  };

  const sprite = (name: SpriteName, x: number, y: number, scale = 1) => {
    paintSprite(name, (column, row, color) => rect(x + column * scale, y + row * scale, scale, scale, color));
  };

  const star = (x: number, y: number, color: string) => {
    rect(x - 2, y, 5, 1, color);
    rect(x, y - 2, 1, 5, color);
    rect(x, y, 1, 1, '#fbfdff');
  };

  const tier = (x: number, y: number, spread: number, height: number, color: string, shadow: string) => {
    for (let row = 0; row < height; row += 2) {
      const edge = Math.floor(row * spread / height / 2) * 2;
      rect(x - edge, y + row, edge * 2 + 3, 2, color);
      if (edge > 4) rect(x + 3, y + row, edge, 2, shadow);
    }
  };

  rect(0, 0, WIDTH, HEIGHT, '#101e44');
  rect(0, 89, WIDTH, 45, '#172951');
  for (let index = 0; index < 73; index++) {
    const x = (index * 79 + 17) % WIDTH;
    const y = (index * 37 + 9) % 116;
    if (index % 13 === 0) star(x, y, '#9edcff');
    else rect(x, y, 1, 1, index % 4 === 0 ? '#bdddf6' : '#537ca8');
  }

  // Scanlines keep the moon and its craters on the same integer grid as the sprites.
  for (let row = -20; row <= 20; row++) {
    const edge = Math.floor(Math.sqrt(400 - row * row));
    rect(222 - edge, 35 + row, 2 * edge + 1, 1, row > 11 ? '#acd3ef' : '#e0f6ff');
  }
  rect(214, 22, 9, 3, '#b5ddf1');
  rect(209, 25, 13, 3, '#b5ddf1');
  rect(206, 29, 5, 6, '#c3e9fa');
  rect(224, 38, 10, 3, '#bbdff3');
  rect(227, 41, 6, 3, '#bbdff3');
  rect(235, 27, 4, 4, '#c8e9f7');
  star(182, 21, '#a6d9ff');

  for (const [x, y, width, height] of [[25, 66, 61, 66], [86, 81, 71, 52], [215, 80, 75, 51], [262, 66, 52, 66]]) {
    tier(x, y, width, height, '#223963', '#1c2e57');
    tier(x, y, Math.floor(width * .38), Math.floor(height * .38), '#47709d', '#365782');
  }
  for (const [x, y, width, height] of [[5, 103, 13, 30], [49, 99, 18, 40], [76, 105, 15, 34], [97, 95, 16, 43], [262, 92, 20, 48], [282, 109, 15, 30]]) {
    tier(x, y, Math.floor(width * .55), Math.floor(height * .65), '#245273', '#1b426c');
    tier(x, y + 8, Math.floor(width * .78), Math.floor(height * .66), '#245273', '#1b426c');
    tier(x, y + 16, width, Math.floor(height * .65), '#245273', '#1b426c');
  }

  // Two snow-covered houses sit behind the forest clearing on the left.
  for (const [x, y, width] of [[13, 127, 23], [42, 120, 26]]) {
    rect(x, y, width, 15, '#263650');
    tier(x + Math.floor(width / 2) - 1, y - 15, Math.floor(width / 2) + 3, 17, '#779fc6', '#5c85ae');
    rect(x + 5, y + 4, 4, 5, '#ffe5a0');
    rect(x + width - 9, y + 4, 4, 5, '#e9b98c');
    rect(x + Math.floor(width / 2) - 2, y + 8, 5, 8, '#161f39');
  }

  rect(0, 141, WIDTH, 43, '#426d9a');
  rect(0, 143, 97, 5, '#8db8da');
  rect(44, 140, 136, 8, '#a6cde8');
  rect(126, 142, 162, 6, '#9bc8e7');
  rect(0, 150, WIDTH, 23, '#799fc3');
  rect(0, 155, 153, 7, '#9dc7e4');
  rect(144, 152, 144, 8, '#9dc7e4');
  rect(0, 175, WIDTH, 9, '#648eb8');
  for (const [x, y, width] of [[8, 153, 19], [19, 170, 26], [49, 181, 21], [83, 147, 27], [89, 174, 24], [130, 166, 35], [176, 178, 25], [204, 164, 29], [239, 174, 19], [265, 156, 17]]) {
    rect(x, y, width, 2, '#badcf1');
    rect(x + 3, y + 2, width - 6, 1, '#8bb4d7');
  }

  // Overlapping stepped boughs give the main tree its silhouette.
  rect(155, 135, 13, 20, '#735167');
  rect(164, 137, 5, 18, '#493f5e');
  tier(160, 95, 49, 52, '#2d907f', '#236979');
  tier(160, 76, 39, 48, '#43ae98', '#287e83');
  tier(160, 57, 27, 41, '#55bfa2', '#359888');
  for (const [x, y, width] of [[150, 71, 10], [143, 83, 11], [166, 85, 13], [135, 101, 15], [158, 104, 16], [181, 110, 9], [124, 124, 17], [150, 127, 18], [181, 133, 14]]) {
    rect(x, y, width, 3, '#b1e9e2');
    rect(x + 3, y + 3, width - 3, 2, '#79c8bd');
  }
  for (const [x, y, color] of [[157, 78, '#ffea9a'], [147, 92, '#f08399'], [173, 93, '#e6f8ff'], [140, 108, '#ffea9a'], [160, 113, '#f08399'], [179, 118, '#ffea9a'], [131, 130, '#e6f8ff'], [154, 136, '#ffea9a'], [193, 137, '#f08399'], [169, 82, '#ffea9a']] as const) {
    rect(x, y, 4, 4, color);
    rect(x, y, 2, 2, '#faffff');
  }
  rect(160, 40, 3, 19, '#ffef9d');
  rect(152, 47, 19, 4, '#ffe695');
  rect(155, 44, 13, 10, '#fff1a2');
  rect(158, 45, 7, 7, '#fff9d1');

  rect(73, 157, 31, 3, '#567ba6');
  rect(105, 160, 46, 3, '#567ba6');
  rect(170, 162, 39, 3, '#567ba6');
  rect(216, 157, 29, 3, '#567ba6');
  rect(256, 157, 26, 3, '#567ba6');
  sprite('blueGift', 103, 138, 2);
  sprite('gift', 122, 143, 2);
  sprite('blueGift', 173, 139, 2);
  sprite('gift', 190, 151);
  sprite('santa', 75, 126, 2);
  sprite('elf', 219, 129, 2);
  sprite('snowman', 256, 132, 2);
  sprite('gift', 232, 148);
}

export function WinterScene({ snowfall }: { snowfall: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (context) drawScene(context);
  }, []);
  return <div className="pixel-scene" aria-hidden="true">
    <canvas ref={canvas} className="winter-scene" width={WIDTH} height={HEIGHT} />
    {snowfall && <PixelSnow count={18} />}
  </div>;
}
