import * as THREE from "three";

function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}

function finish(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function grain(ctx: CanvasRenderingContext2D, w: number, h: number, amp: number, r: () => number) {
  const img = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * amp;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

/** Soft blotches that wrap seamlessly. */
function blotches(
  ctx: CanvasRenderingContext2D,
  size: number,
  count: number,
  radius: [number, number],
  colors: string[],
  r: () => number,
  stretch = 1,
) {
  for (let i = 0; i < count; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = radius[0] + r() * (radius[1] - radius[0]);
    const col = colors[Math.floor(r() * colors.length)];
    for (const dx of [-size, 0, size])
      for (const dy of [-size, 0, size]) {
        ctx.save();
        ctx.translate(x + dx, y + dy);
        ctx.scale(stretch, 1);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
        g.addColorStop(0, col);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(-rad, -rad, rad * 2, rad * 2);
        ctx.restore();
      }
  }
}

/** Weathered board-formed acoustic plaster used on the walls. */
export function wallTexture() {
  const s = 512;
  const [c, ctx] = canvas(s, s);
  const r = rng(7);
  ctx.fillStyle = "#80796f";
  ctx.fillRect(0, 0, s, s);
  blotches(ctx, s, 140, [10, 90], ["rgba(32,28,24,0.10)", "rgba(175,168,155,0.06)"], r);
  blotches(ctx, s, 160, [3, 12], ["rgba(26,23,20,0.10)", "rgba(180,172,160,0.06)"], r, 5);
  for (let y = 0; y < s; y += 2) {
    ctx.fillStyle = `rgba(${r() > 0.5 ? "235,232,225" : "0,0,0"},${r() * 0.05})`;
    ctx.fillRect(0, y, s, 1 + r() * 2);
  }
  grain(ctx, s, s, 22, r);
  return finish(c);
}

export function carpetTexture() {
  const s = 512;
  const [c, ctx] = canvas(s, s);
  const r = rng(11);
  ctx.fillStyle = "#57565c";
  ctx.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 4)
    for (let x = 0; x < s; x += 4) {
      const v = r();
      ctx.fillStyle =
        v > 0.93 ? "#8b8a94" : v > 0.75 ? "#6a6870" : v < 0.2 ? "#3c3b42" : "#55545b";
      ctx.fillRect(x + ((y / 4) % 2) * 2, y, 3, 3);
    }
  blotches(ctx, s, 40, [30, 100], ["rgba(0,0,0,0.14)", "rgba(150,140,130,0.06)"], r);
  grain(ctx, s, s, 30, r);
  return finish(c);
}

export function leatherTexture() {
  const s = 256;
  const [c, ctx] = canvas(s, s);
  const r = rng(23);
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, s, s);
  blotches(ctx, s, 900, [2, 5], ["rgba(255,255,255,0.25)", "rgba(0,0,0,0.3)"], r);
  grain(ctx, s, s, 25, r);
  const t = finish(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export function glowTexture() {
  const [c, ctx] = canvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.45)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return finish(c);
}

export function exitTexture() {
  const [c, ctx] = canvas(256, 96);
  ctx.fillStyle = "#0c7a52";
  ctx.fillRect(0, 0, 256, 96);
  ctx.fillStyle = "#d8ffee";
  ctx.font = "bold 58px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("EXIT →", 128, 52);
  return finish(c);
}

export function textTexture(text: string, color: string, w = 512, h = 128, font = 72) {
  const [c, ctx] = canvas(w, h);
  ctx.fillStyle = color;
  ctx.font = `bold ${font}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2);
  return finish(c);
}