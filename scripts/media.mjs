// Generate original, redistributable test media. Requires ffmpeg with libx264 and AAC.
import { mkdir, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
const dir = 'examples/media/'
await mkdir(dir, { recursive: true })
const ffmpeg = (args, input) => {
  const child = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { input })
  if (child.error || child.status !== 0) throw child.error ?? new Error(child.stderr.toString())
}
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * Math.min(1, Math.max(0, t)))
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
const { cos, sin, abs, pow } = Math
const palettes = [
  [
    '839fb8',
    'f6bd99',
    'ffdfae',
    'f7f1c3',
    'b98e81',
    '9e787b',
    '6a6574',
    '425569',
    '234653',
    '14333d',
    '121e29',
    'e68f6c',
    '628fa6',
  ],
  [
    '255e7a',
    '7eafbb',
    'deead2',
    'ffdb99',
    '85aab3',
    '65959f',
    '487c8a',
    '306572',
    '224755',
    '173341',
    '122635',
    'efc47a',
    '8ec6be',
  ],
  [
    '766c9d',
    'ef9d91',
    'ffd4a4',
    'ffeccd',
    'c57f82',
    '976181',
    '744c70',
    '563e64',
    '40385a',
    '302c53',
    '251d40',
    'ffa882',
    'a87692',
  ],
].map((p) => p.map(rgb))

function poster(n) {
  const w = 1160,
    h = 550,
    pixels = Buffer.alloc(w * h * 3)
  const c = palettes[n],
    sun = [0.67, 0.34, 0.52][n],
    seed = n * 2.9
  let state = 423432
  const rnd = () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
  // A family of ink horizons with deterministic layered grain.
  const wave = (x, k) =>
    0.052 * sin(14 * x + 2.4 * k) +
    0.026 * sin(23 * x + k + seed) +
    0.008 * sin(57 * x + 3 * k) +
    0.004 * cos(110 * x + seed) +
    0.002 * sin(320 * x + seed * k)
  const ridges = Array.from({ length: 7 }, (_, k) =>
    Array.from({ length: w }, (_, i) => {
      const x = i / w,
        v = 0.49 + k * 0.067 - (0.27 + 0.12 * k) * abs(x - (0.55 + 0.09 * sin(1.5 * k + seed))) + wave(x, k)
      const trees = k < 3 ? 0 : pow(rnd(), 3) * (0.005 + (k - 3) * 0.012)
      return v - trees + 0.002 * rnd()
    }),
  )
  for (let j = 0; j < h; j++) {
    const y = j / h
    const ripple = 0.026 * sin(y * 350 + seed) + 0.008 * rnd()
    for (let i = 0; i < w; i++) {
      const x = i / w,
        dx = ((x - sun) * w) / h,
        dy = y - 0.298
      let col = y < 0.38 ? mix(c[0], c[1], pow(y / 0.38, 0.84)) : mix(c[1], c[2], (y - 0.38) * 3.6)
      const d = Math.sqrt(dx * dx + dy * dy)
      col = mix(col, c[3], 0.2 * Math.exp(-d * 5))
      if (d < 0.128) col = c[3]
      if (
        y > 0.12 &&
        y < 0.34 &&
        sin(130 * y + 2 * sin(x * 7) + 0.4 * cos(16 * x)) > 0.9 + abs(x - 0.29) * 0.24
      )
        col = mix(col, c[2], 0.31)
      if (y > 0.64) {
        col = mix(c[2], c[12], 0.23 + 2.5 * (y - 0.64) + 0.08 * sin(600 * y + 18 * x))
        if (abs(dx + ripple) < 0.02 + 0.13 * (y - 0.64) + rnd() * 0.025 && cos(y * 448 + x * 10) > 0.12)
          col = mix(col, c[3], 0.9)
      }
      for (let k = 0; k < 7; k++) {
        const ridge = ridges[k][i]
        const foot = 0.53 + 0.039 * k + 0.019 * sin(x * 11 + seed + k)
        const bank = (y - 0.63) * 0.7 + 0.018 * sin(y * 100 + seed)
        if (
          y > ridge &&
          ((k < 3 && y < foot) ||
            (k >= 3 && (y < foot || abs(x - 0.55 + 0.1 * sin(5 * y + seed)) > 0.22 + bank)))
        ) {
          col = mix(c[4 + k], c[3], 0.11 * Math.max(0, 1 - (foot - y) * 11))
        }
      }
      const grain = (rnd() + rnd() + rnd() - 1.5) * 8
      const at = (j * w + i) * 3
      for (let q = 0; q < 3; q++) pixels[at + q] = Math.min(255, Math.max(0, Math.round(col[q] + grain)))
    }
  }
  ffmpeg(
    [
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      w + 'x' + h,
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-q:v',
      '2',
      dir + ['dawn', 'lake', 'dusk'][n] + '.jpg',
    ],
    pixels,
  )
}
for (let i = 0; i < 3; i++) poster(i)
const rate = 16000,
  length = rate * 60,
  pcm = Buffer.alloc(length * 2)
const notes = [220, 329.63, 440, 293.66, 261.63, 392, 329.63, 246.94]
for (let i = 0; i < length; i++) {
  const time = i / rate,
    t = time % 1.5,
    f = notes[Math.floor(time / 1.5) % notes.length]
  const phase = 2 * Math.PI * f * t
  const envelope = Math.min(1, t * 12) * Math.exp(-t * 2.9) * Math.min(1, (1.5 - t) * 10)
  pcm.writeInt16LE(
    Math.round(4500 * envelope * (sin(phase) + 0.34 * sin(phase * 2) + 0.2 * sin(phase * 0.5))),
    i * 2,
  )
}
ffmpeg(['-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0', '-b:a', '40k', dir + 'tone.mp3'], pcm)
ffmpeg([
  '-loop',
  '1',
  '-framerate',
  '8',
  '-i',
  dir + 'lake.jpg',
  '-i',
  dir + 'tone.mp3',
  '-t',
  '60',
  '-vf',
  "scale=820:390,crop=768:360:'26+24*sin(t*0.14)':15,drawbox=x=0:y=355:w=iw:h=5:c=white@0.65:t=fill",
  '-c:v',
  'libx264',
  '-threads',
  '2',
  '-preset',
  'fast',
  '-pix_fmt',
  'yuv420p',
  '-crf',
  '27',
  '-c:a',
  'aac',
  '-b:a',
  '36k',
  '-movflags',
  '+faststart',
  dir + 'pan.mp4',
])
await writeFile(dir + 'cues.csv', 'start_s,end_s,label\n0,12,Intro\n12,18,Theme\n18,60,Coda\n')
