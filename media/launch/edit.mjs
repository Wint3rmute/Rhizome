// Film real pointer gestures in the Modeling editor. Each yield lets screens.mjs
// advance the browser clock and photograph exactly one frame.
export async function* editDrone(page, framesOf) {
  const box = async (name) => {
    const node = page.locator(
      `[data-testid="diagram-node"][data-node-id="mission/drone/${name}"]`,
    );
    const bounds = await node.getByTestId("diagram-node-box").boundingBox();
    if (!bounds) throw new Error(`Missing drone component: ${name}`);
    return bounds;
  };

  // Browser screenshots omit the OS pointer. Keep the arrow's tip on the
  // Playwright mouse and show a small halo while the button is down.
  const cursor = await page.evaluateHandle(() => {
    const el = document.createElement("div");
    el.style.cssText =
      "position:fixed;z-index:9999;pointer-events:none;left:-1px;top:-1px;width:2px;height:2px;border-radius:50%;opacity:0";
    el.innerHTML = `<svg width="54" height="54" viewBox="0 0 24 24"
      style="position:absolute;left:-8px;top:-3.5px;filter:drop-shadow(0 2px 3px #0005)">
      <path d="M4 2 L4 19 L8.5 14.8 L11.6 21.5 L14.4 20.3 L11.4 13.7 L17.5 13.7 Z"
        fill="#111" stroke="white" stroke-width="1.4" stroke-linejoin="round"/>
    </svg>`;
    document.body.append(el);
    return el;
  });

  async function* glide(from, to, seconds, { held = false, fade } = {}) {
    const duration = framesOf(seconds);
    const arc = from === to ? 0 : held ? 10 : 24;
    for (let i = 1; i <= duration; i++) {
      const t = (1 - Math.cos((Math.PI * i) / duration)) / 2;
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t - arc * Math.sin(Math.PI * t);
      await page.mouse.move(x, y);
      const opacity =
        fade === "in" ? Math.min(1, i / 6) : fade === "out" ? 1 - t : 1;
      await cursor.evaluate(
        (el, { x, y, held, opacity }) => {
          el.style.transform = `translate(${x}px,${y}px) scale(${held ? 0.88 : 1})`;
          el.style.opacity = String(opacity);
          el.style.boxShadow = held ? "0 0 0 30px #2563eb40" : "none";
        },
        { x, y, held, opacity },
      );
      yield;
    }
  }

  const battery = await box("battery");
  let at = { x: battery.x - 180, y: battery.y + 20 };
  for (const name of ["gps-rcvr", "radio-rx"]) {
    const node = await box(name);
    const grab = {
      x: node.x + node.width * 0.32,
      y: node.y + node.height * 0.4,
    };
    const drop = { x: grab.x + battery.x - node.x, y: grab.y };
    yield* glide(at, grab, 0.45, {
      fade: name === "gps-rcvr" ? "in" : undefined,
    });
    await page.mouse.down();
    yield* glide(grab, drop, 0.8, { held: true });
    await page.mouse.up();
    yield* glide(drop, drop, 0.15);
    if (Math.abs((await box(name)).x - battery.x) > 3)
      throw new Error(`Drag did not align ${name} with the battery`);
    at = drop;
  }
  yield* glide(at, { x: at.x - 130, y: at.y + 60 }, 0.35, { fade: "out" });
  await cursor.evaluate((el) => el.remove());
}
