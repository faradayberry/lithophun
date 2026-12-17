// How it works (HW-01 to HW-12): draws the four charts of src/how-it-works.ts on canvases, and writes their key. Each
// drawing is as wide as its cell and two thirds as tall. The charts stand two by two, or one under another where the
// group is narrower than 400 pixels (HW-10); they are drawn again when its width changes. Every color is the style
// sheet's, read as the page shows it now, and the charts are drawn again when the light or dark theme changes (HW-07).
// Nothing here takes the keyboard's focus.

import type { ChartView, HowItWorksView, KeyItem, Mark } from '../src/how-it-works.js';

/** HW-10: the group's width from which its charts stand two by two; there are never four in a row. */
export const TWO_BY_TWO = 400;

/** HW-07: the strip under the tone axis, its gap from the axis and its height, inside a frame of 1 pixel. */
const STRIP_GAP = 4;
const STRIP = 6;
/** HW-07: a dot, 8 pixels across, and the ring round it, 2 pixels wide. */
const DOT = 4;
const RING = 2;
/** The gray dashes of the generic white's line. */
const DASHES = [3, 4];
/** The gap between the y axis's labels and the plot, a little more than a dot's reach (HW-07). */
const LABEL_GAP = 8;
/** A key's sample of a mark (HW-08). */
const SAMPLE = [22, 12] as const;

const $ = (id: string) => document.getElementById(id)!;

/** HW-07: the theme's colors and the hint's color and font, as the page shows them now. */
interface Look {
  hint: string;
  font: string;
  size: number;
  line: string;
  accent: string;
  background: string;
}

function lookNow(): Look {
  const hint = window.getComputedStyle($('hw-text'));
  const group = window.getComputedStyle($('how-it-works'));
  const token = (name: string) => group.getPropertyValue(name).trim();
  return { hint: hint.color, font: `${hint.fontSize} ${hint.fontFamily}`, size: parseFloat(hint.fontSize) || 12, line: token('--line'), accent: token('--accent'), background: token('--panel') };
}

let view: HowItWorksView | null = null;
/** What the charts were last drawn for: their view, the group's width, the theme and the screen's pixels. */
let drawnFor = '';

/**
 * HW-10: once the group shows, and whenever its width changes, the charts are laid out and drawn again. The observer
 * watches the group's title, which is as wide as the group and keeps its height whatever the charts do, so that laying
 * them out never makes it report again within the same frame.
 */
let width = -1;
const resized = new ResizeObserver(() => {
  const w = $('how-it-works').clientWidth;
  if (w === width) return;
  width = w;
  paint();
});

export function initHowItWorks(): void {
  resized.observe($('hw-title'));
  // HW-07: also when the theme changes while the section is open. A browser too old to say so still starts the section.
  const dark = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  if (typeof dark?.addEventListener === 'function') dark.addEventListener('change', () => paint());
}

/** HW-09: the charts for the values the page now accepts; drawn at once if the group shows, else once it does. */
export function showHowItWorks(next: HowItWorksView): void {
  view = next;
  paint();
}

function paint(): void {
  const w = $('how-it-works').clientWidth;
  if (!view || w === 0) return; // the section is closed
  const grid = $('hw-charts');
  const columns = w >= TWO_BY_TWO ? 2 : 1;
  const layout = `hw-grid hw-${columns}`;
  if (grid.className !== layout) grid.className = layout;
  const look = lookNow();
  const key = `${w} ${window.devicePixelRatio} ${JSON.stringify(look)} ${JSON.stringify(view)}`;
  if (key === drawnFor) return;
  drawnFor = key;
  for (const chart of view.charts) {
    const canvas = $(`hw-${chart.id}`) as HTMLCanvasElement;
    draw(canvas, chart, canvas.parentElement!.clientWidth, look);
  }
  writeKey(view.key, look);
}

/** Sizes a canvas for this many CSS pixels at the screen's own pixels, and gives its context in CSS pixels. */
function context(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** A 1-pixel line falls on whole pixels when it runs half way between them. */
const crisp = (x: number) => Math.round(x) + 0.5;

/** HW-04 to HW-06: a line in the accent color, 2 pixels wide, or in gray, 1.5 pixels wide, dashed for the generic white; with round ends. */
function lineStyle(ctx: CanvasRenderingContext2D, mark: Mark, look: Look): void {
  ctx.strokeStyle = mark === 'use' ? look.accent : look.hint;
  ctx.lineWidth = mark === 'use' ? 2 : 1.5;
  ctx.setLineDash(mark === 'compare' ? DASHES : []);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

/** HW-07: a dot in the accent color, with its ring in the background color. */
function dot(ctx: CanvasRenderingContext2D, x: number, y: number, look: Look): void {
  for (const [r, color] of [[DOT + RING, look.background], [DOT, look.accent]] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  }
}

/** One drawing: its gridlines and labels, its columns or lines and dots, and under the tone axis the strip from black to white. */
function draw(canvas: HTMLCanvasElement, chart: ChartView, w: number, look: Look): void {
  const h = (2 * w) / 3;
  canvas.setAttribute('aria-label', chart.says);
  const ctx = context(canvas, w, h);
  if (!ctx) return;
  ctx.font = look.font;
  const wide = (text: string) => ctx.measureText(text).width;
  const { x: ax, y: ay } = chart;
  // Room for the y axis's labels and title on the left and its title above; under the x axis its strip or its labels.
  const left = Math.ceil(Math.max(0, ...ay.labels.map(wide), wide(ay.title))) + LABEL_GAP + 1;
  const right = ax.title ? Math.ceil(wide(ax.title)) + 10 : 8;
  const top = look.size + 10;
  const bottom = ax.tone ? STRIP_GAP + STRIP + 2 + look.size + 4 : look.size + 6;
  const x0 = left;
  const x1 = w - right;
  const y0 = top;
  const y1 = h - bottom;
  const sx = (x: number) => x0 + ((x - ax.lo) / (ax.hi - ax.lo)) * (x1 - x0);
  const sy = (y: number) => y1 - ((y - ay.lo) / (ay.hi - ay.lo)) * (y1 - y0);
  // HW-07: faint gridlines at the labels, then the labels and the axes' titles.
  ctx.strokeStyle = look.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const tick of ay.ticks) {
    ctx.moveTo(x0, crisp(sy(tick)));
    ctx.lineTo(x1, crisp(sy(tick)));
  }
  for (const tick of ax.ticks) {
    ctx.moveTo(crisp(sx(tick)), y0);
    ctx.lineTo(crisp(sx(tick)), y1);
  }
  ctx.stroke();
  ctx.fillStyle = look.hint;
  ctx.textAlign = 'right';
  ay.ticks.forEach((tick, k) => ctx.fillText(ay.labels[k], x0 - LABEL_GAP, sy(tick) + look.size / 3));
  ctx.fillText(ay.title, x0 - LABEL_GAP, look.size - 1);
  ctx.textAlign = 'center';
  ax.ticks.forEach((tick, k) => ctx.fillText(ax.labels[k], sx(tick), y1 + look.size + 2));
  ctx.textAlign = 'left';
  if (ax.title) ctx.fillText(ax.title, x1 + 8, y1 + look.size + 2);
  // HW-03: the 32 columns side by side, as one shape, so that no seam shows between them; gray, the hint's color at half strength.
  if (chart.columns.length > 0) {
    const n = chart.columns.length;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(sx(0), sy(0));
    chart.columns.forEach((share, k) => {
      ctx.lineTo(sx(k / n), sy(share));
      ctx.lineTo(sx((k + 1) / n), sy(share));
    });
    ctx.lineTo(sx(1), sy(0));
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  // HW-04 to HW-06: the lines, the one in use last, so on top; HW-05: the dots over them.
  for (const line of chart.lines) {
    lineStyle(ctx, line.mark, look);
    ctx.beginPath();
    line.points.forEach(([x, y], k) => (k === 0 ? ctx.moveTo(sx(x), sy(y)) : ctx.lineTo(sx(x), sy(y))));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const [x, y] of chart.dots) dot(ctx, sx(x), sy(y), look);
  // HW-07: under the tone axis, the sRGB grays from black to white in a frame, with "black" and "white" under its ends.
  if (ax.tone) {
    const top = Math.round(y1) + STRIP_GAP;
    const grays = ctx.createLinearGradient(x0, 0, x1, 0);
    grays.addColorStop(0, '#000');
    grays.addColorStop(1, '#fff');
    ctx.fillStyle = grays;
    ctx.fillRect(x0, top, x1 - x0, STRIP);
    ctx.strokeStyle = look.hint;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 - 0.5, top - 0.5, x1 - x0 + 1, STRIP + 1);
    ctx.fillStyle = look.hint;
    ctx.fillText('black', x0, top + STRIP + 2 + look.size);
    ctx.textAlign = 'right';
    ctx.fillText('white', x1, top + STRIP + 2 + look.size);
  }
}

/** HW-08: the key, each item with a short sample of its mark before its text. */
function writeKey(items: KeyItem[], look: Look): void {
  $('hw-key').replaceChildren(
    ...items.map(({ mark, text }) => {
      const li = document.createElement('li');
      const sample = document.createElement('canvas');
      sample.className = 'hw-sample';
      sample.setAttribute('aria-hidden', 'true');
      const ctx = context(sample, ...SAMPLE);
      if (ctx) {
        if (mark === 'dot') dot(ctx, SAMPLE[0] / 2, SAMPLE[1] / 2, look);
        else {
          lineStyle(ctx, mark, look);
          ctx.beginPath();
          ctx.moveTo(3, SAMPLE[1] / 2);
          ctx.lineTo(SAMPLE[0] - 3, SAMPLE[1] / 2);
          ctx.stroke();
        }
      }
      const span = document.createElement('span');
      span.textContent = text;
      li.append(sample, span);
      return li;
    }),
  );
}
