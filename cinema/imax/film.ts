/** A short procedurally drawn feature, authored natively in IMAX 1.43:1. */
export const FILM_W = 1430;
export const FILM_H = 1000;

export function createFilm() {
  const canvas = document.createElement("canvas");
  canvas.width = FILM_W;
  canvas.height = FILM_H;
  const ctx = canvas.getContext("2d")!;
  let seed = 5;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 700 }, () => ({ x: r() * FILM_W, y: r() * FILM_H, s: r() * r() * 2.4 + 0.4, p: r() * 6 }));
  const ridge = (amp: number, base: number) => {
    const pts: number[] = [];
    let v = 0;
    for (let i = 0; i <= 120; i++) {
      v = v * 0.7 + (r() - 0.5) * amp;
      pts.push(base + v);
    }
    return pts;
  };
  const ridges = [ridge(60, 800), ridge(75, 870), ridge(90, 950)];

  function countdown(t: number) {
    ctx.fillStyle = "#b8ab95";
    ctx.fillRect(0, 0, FILM_W, FILM_H);
    const cx = FILM_W / 2;
    const cy = FILM_H / 2;
    ctx.fillStyle = "#8d816e";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 1000, -Math.PI / 2, -Math.PI / 2 + (t % 1) * Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#1b1712";
    ctx.lineWidth = 5;
    for (const rad of [300, 360]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(FILM_W, cy);
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, FILM_H);
    ctx.stroke();
    ctx.fillStyle = "#1b1712";
    ctx.font = "bold 420px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(5 - Math.floor(t)), cx, cy + 20);
  }

  function space(t: number) {
    const g = ctx.createLinearGradient(0, 0, 0, FILM_H);
    g.addColorStop(0, "#02040b");
    g.addColorStop(0.65, "#0a1530");
    g.addColorStop(1, "#1d2440");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, FILM_W, FILM_H);
    ctx.fillStyle = "#fff";
    for (const s of stars) {
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 1.5 + s.p);
      ctx.fillRect((s.x - t * s.s * 3 + FILM_W * 4) % FILM_W, s.y, s.s, s.s);
    }
    ctx.globalAlpha = 1;

    // ringed planet and rising sun
    const px = 930 - t * 3;
    const py = 1120 - Math.min(t, 22) * 14;
    const R = 520;
    const sx = px - 250;
    const sy = py - R + 40 - Math.min(t, 20) * 6;
    const sun = ctx.createRadialGradient(sx, sy, 0, sx, sy, 520);
    sun.addColorStop(0, "rgba(255,245,215,1)");
    sun.addColorStop(0.07, "rgba(255,200,120,0.95)");
    sun.addColorStop(0.3, "rgba(230,110,60,0.28)");
    sun.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, FILM_W, FILM_H);

    const atm = ctx.createRadialGradient(px, py, R * 0.97, px, py, R * 1.13);
    atm.addColorStop(0, "rgba(130,190,255,0.85)");
    atm.addColorStop(1, "rgba(40,90,200,0)");
    ctx.fillStyle = atm;
    ctx.beginPath();
    ctx.arc(px, py, R * 1.13, 0, Math.PI * 2);
    ctx.fill();
    const body = ctx.createRadialGradient(px - 250, py - 470, 20, px, py, R);
    body.addColorStop(0, "#d59a6a");
    body.addColorStop(0.28, "#5a4a63");
    body.addColorStop(0.7, "#101a36");
    body.addColorStop(1, "#060a18");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(px, py, R, 0, Math.PI * 2);
    ctx.fill();

    const colors = ["#1a1c30", "#0e101d", "#05060b"];
    ridges.forEach((pts, i) => {
      ctx.fillStyle = colors[i];
      ctx.beginPath();
      ctx.moveTo(0, FILM_H);
      pts.forEach((y, k) => ctx.lineTo((k / 120) * FILM_W, y));
      ctx.lineTo(FILM_W, FILM_H);
      ctx.fill();
    });

    const a = Math.max(0, Math.min(1, (t - 5) / 3)) * Math.max(0, Math.min(1, (17 - t) / 3));
    if (a > 0) {
      ctx.globalAlpha = a;
      ctx.fillStyle = "#f4ead8";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "300 112px Arial, sans-serif";
      ctx.fillText("B E Y O N D", FILM_W / 2, 250);
      ctx.fillText("S C A L E", FILM_W / 2, 390);
      ctx.globalAlpha = 1;
    }
  }

  return {
    canvas,
    draw(t: number) {
      if (t < 5) countdown(t);
      else space((t - 5) % 40);
    },
  };
}