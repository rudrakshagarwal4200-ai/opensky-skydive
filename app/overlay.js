// Corner shapes follow the system, as in Opensky's other windows.
if (!/Mac/.test(navigator.platform))
  document.documentElement.classList.add("win");
if (navigator.platform.startsWith("Win"))
  document.documentElement.classList.add("windows");
// The full-screen window can be a fraction of a DIP wider than the monitor.
// Position its marks from the native pixel offset when supplied.
function overlayPoint({ x, y }, pixel) {
  if (pixel)
    return { x: pixel.x / devicePixelRatio, y: pixel.y / devicePixelRatio };
  return { x: (x * innerWidth) / 1000, y: (y * innerHeight) / 1000 };
}
const place = (el, left, top, width, height) =>
  Object.assign(el.style, {
    left: left + "px",
    top: top + "px",
    width: width + "px",
    height: height + "px",
  });
function add(action) {
  const el = document.createElement("div");
  el.className = "mark " + action;
  document.body.append(el);
  return el;
}
// A box stands a little outside its target, but never off the screen.
function drawBox(el, x, y, w, h) {
  const edge = 4;
  const left = Math.max(edge, x - 10);
  const top = Math.max(edge, y - 10);
  const right = Math.min(innerWidth - edge, x + w + 10);
  const bottom = Math.min(innerHeight - edge, y + h + 10);
  place(el, left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}
function drawLine(el, x, y, w, h) {
  place(el, x, y, w, h);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.innerHTML = '<line x2="100%" y2="100%"/>';
  el.append(svg);
}
// Opensky's own pointer, the peak of its logo. The tip is the exact place. It
// glides smoothly along a human-like curved Bézier arc from its last remembered
// position (never teleports across clears), tilts gently with motion, and
// ripples right at the tip on click.
let peak;
let rippleLayer;
const pointerReduced = matchMedia("(prefers-reduced-motion: reduce)");
const lastPos = { x: innerWidth * 0.5, y: innerHeight * 0.5, known: false };
const glide = {
  x: lastPos.x,
  y: lastPos.y,
  sx: lastPos.x,
  sy: lastPos.y,
  cx: lastPos.x,
  cy: lastPos.y,
  tx: lastPos.x,
  ty: lastPos.y,
  start: 0,
  duration: 280,
  tilt: 0,
  slow: false,
  raf: 0,
};
function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function renderPointer() {
  if (!peak?.isConnected) return;
  peak.style.transform = `translate3d(${glide.x.toFixed(2)}px, ${glide.y.toFixed(2)}px, 0)`;
  const svg = peak.firstElementChild;
  if (svg) svg.style.setProperty("--pointer-tilt", `${glide.tilt.toFixed(2)}deg`);
}
function stopGlide() {
  if (glide.raf) cancelAnimationFrame(glide.raf);
  glide.raf = 0;
}
function tickGlide(now) {
  if (!peak?.isConnected) {
    stopGlide();
    return;
  }
  const t = Math.min(1, Math.max(0, (now - glide.start) / glide.duration));
  const e = easeInOutCubic(t);
  const inv = 1 - e;
  const prevX = glide.x;
  glide.x = inv * inv * glide.sx + 2 * inv * e * glide.cx + e * e * glide.tx;
  glide.y = inv * inv * glide.sy + 2 * inv * e * glide.cy + e * e * glide.ty;
  lastPos.x = glide.x;
  lastPos.y = glide.y;
  lastPos.known = true;

  // Gentle velocity lean during flight, settling smoothly to 0deg at the tip.
  const vx = glide.x - prevX;
  const targetTilt = t < 0.92 ? Math.max(-7, Math.min(7, vx * 0.45)) : 0;
  glide.tilt += (targetTilt - glide.tilt) * 0.22;

  renderPointer();
  if (t >= 1) {
    glide.x = glide.tx;
    glide.y = glide.ty;
    glide.tilt = 0;
    lastPos.x = glide.tx;
    lastPos.y = glide.ty;
    renderPointer();
    stopGlide();
    return;
  }
  glide.raf = requestAnimationFrame(tickGlide);
}
function ensureRippleLayer() {
  if (rippleLayer?.isConnected) return rippleLayer;
  rippleLayer = document.createElement("div");
  rippleLayer.className = "pointer-ripples";
  document.body.append(rippleLayer);
  return rippleLayer;
}
function movePointer(step, pixel) {
  const { x, y } = overlayPoint(step, pixel);
  glide.slow = !!step.slow;
  if (!peak?.isConnected) {
    peak = document.createElement("div");
    peak.innerHTML =
      '<svg viewBox="12 20 102 80"><path d="M18 87 65 29q4-5 7 1l37 57-38-24z"/></svg>';
    peak.className = "pointer";
    document.body.append(peak);
    // Start smoothly from the last remembered pointer position instead of teleporting.
    glide.x = lastPos.known ? lastPos.x : innerWidth * 0.5;
    glide.y = lastPos.known ? lastPos.y : innerHeight * 0.5;
    glide.tilt = 0;
    renderPointer();
  }
  peak.className = glide.slow ? "pointer slow" : "pointer";
  if (pointerReduced.matches) {
    stopGlide();
    glide.x = glide.tx = lastPos.x = x;
    glide.y = glide.ty = lastPos.y = y;
    lastPos.known = true;
    glide.tilt = 0;
    renderPointer();
    return;
  }
  const dx = x - glide.x;
  const dy = y - glide.y;
  const dist = Math.hypot(dx, dy);
  glide.sx = glide.x;
  glide.sy = glide.y;
  glide.tx = x;
  glide.ty = y;
  // Subtle natural hand arc perpendicular to travel direction.
  const arc = Math.min(48, dist * 0.14) * (dx >= 0 ? -1 : 1);
  const nx = dist > 1 ? -dy / dist : 0;
  const ny = dist > 1 ? dx / dist : 0;
  glide.cx = (glide.sx + x) * 0.5 + nx * arc;
  glide.cy = (glide.sy + y) * 0.5 + ny * arc;
  // Human-like duration scaled smoothly by travel distance.
  const base = glide.slow ? 460 : 210;
  const perPx = glide.slow ? 0.34 : 0.24;
  glide.duration = Math.min(glide.slow ? 780 : 520, Math.max(base, base + dist * perPx));
  glide.start = performance.now();
  if (!glide.raf) glide.raf = requestAnimationFrame(tickGlide);
}
function tapPointer() {
  if (!peak?.isConnected) return;
  peak.classList.remove("tap");
  void peak.offsetWidth;
  peak.classList.add("tap");
  if (pointerReduced.matches) return;
  const ring = document.createElement("div");
  ring.className = "pointer-ripple";
  ring.style.transform = `translate3d(${glide.tx.toFixed(2)}px, ${glide.ty.toFixed(2)}px, 0)`;
  ensureRippleLayer().append(ring);
  ring.addEventListener("animationend", () => ring.remove(), { once: true });
}
sky.on("clear", () => {
  stopGlide();
  // Preserve lastPos so the next appearance glides from where the cursor left off.
  peak = null;
  rippleLayer = null;
  document.body.replaceChildren();
});
sky.on("mark", (s, pixel) => {
  if (s.action === "pointer") return movePointer(s, pixel);
  if (s.action === "tap") return tapPointer();
  if (s.action === "numbers") {
    document.body.replaceChildren();
    for (const { x, y, number } of s.points) {
      const badge = add("number");
      badge.style.left = x + "px";
      badge.style.top = y + "px";
      badge.textContent = String(number);
    }
    return;
  }
  const el = add(s.action);
  const { x, y } = overlayPoint(s, pixel);
  if (s.action === "label") {
    place(el, x, y, 0, 0);
    return placeLabel(el, s, x, y);
  }
  const w = ((s.w || 0) * innerWidth) / 1000;
  const h = ((s.h || 0) * innerHeight) / 1000;
  if (s.action === "line") drawLine(el, x, y, w, h);
  else drawBox(el, x, y, w, h);
  if (s.text) placeCaption(el, s.text);
});
