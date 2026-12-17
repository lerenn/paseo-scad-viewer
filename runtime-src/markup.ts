const colors = {
  Red: "#e32242", Orange: "#ff851b", Yellow: "#ffdf20", Green: "#10b981",
  Blue: "#2563eb", Purple: "#9333ea", Black: "#15171b", White: "#ffffff",
};

type Point = [number, number];

// Freeze a rendered frame so camera damping and panel resizing can't move the
// model under a stroke. Both layers share the same intrinsic pixel dimensions.
export function createMarkup(root: HTMLElement, capture: () => HTMLCanvasElement, exit: () => void, share: (choose: boolean) => void) {
  const snapshot = document.createElement("canvas");
  const ink = document.createElement("canvas");
  const pen = ink.getContext("2d")!;
  const strokes: { points: Point[]; color: string }[] = [];
  let color = colors.Red;
  const palette = document.createElement("div");
  palette.setAttribute("role", "group");
  palette.setAttribute("aria-label", "Drawing tools");
  palette.style.cssText = "position:absolute;box-sizing:border-box;top:12px;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 24px);z-index:1";
  const style = document.createElement("style");
  style.textContent = `
    .tools {
      display:flex; flex-wrap:wrap; align-items:center; justify-content:center;
      gap:6px; padding:6px; border-radius:14px; background:Canvas; color:CanvasText;
      box-shadow:0 3px 14px #0003,0 0 0 1px #8885;
    }
    .tools div { display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:2px }
    .tools button {
      font:600 12px system-ui; color:inherit; border:0; background:transparent;
      cursor:pointer; padding:0 8px; height:30px; border-radius:8px;
    }
    .tools button:hover { background:#8883 }
    .tools .share { background:#285bd4; color:white }
    .tools .share:hover { background:#204bb0 }
    .tools button:disabled { opacity:.4; cursor:default }
    .tools .swatch { padding:3px; width:30px; border-radius:50% }
    .tools .swatch[aria-pressed=true] { box-shadow:inset 0 0 0 2px currentColor }
    .tools .swatch::before {
      content:""; display:block; margin:2px; height:20px; border-radius:50%;
      background:var(--ink); box-shadow:inset 0 0 0 1px #8886;
    }
  `;
  palette.className = "tools";
  const swatches = document.createElement("div");
  const actions = document.createElement("div");
  palette.append(style, swatches, actions);

  function button(group: HTMLElement, label: string, run: () => void) {
    const item = document.createElement("button");
    item.textContent = label;
    item.onclick = run;
    group.appendChild(item);
    return item;
  }
  for (const [name, value] of Object.entries(colors)) {
    const item = button(swatches, "", () => {
      color = value;
      for (const sibling of swatches.children) sibling.setAttribute("aria-pressed", String(sibling === item));
    });
    item.title = name;
    item.className = "swatch";
    item.style.setProperty("--ink", value);
    item.setAttribute("aria-label", name);
    item.setAttribute("aria-pressed", String(value === color));
  }
  const undo = button(actions, "Undo", () => {
    pointer = null;
    strokes.pop();
    redraw();
  });
  const reset = button(actions, "Clear", clear);
  button(actions, "Exit drawing", exit).title = "Discard marks and return to the live view";
  const sharing = document.createElement("div");
  palette.appendChild(sharing);
  const send = button(sharing, "Share to conversation", () => share(false));
  send.className = "share";
  const choose = button(sharing, "▾", () => share(true));
  choose.hidden = true;
  choose.title = "Choose conversation";
  choose.setAttribute("aria-label", choose.title);
  const move = button(actions, "↓", () => {
    const down = palette.style.top !== "auto";
    palette.style.top = down ? "auto" : "12px";
    palette.style.bottom = down ? "12px" : "auto";
    move.textContent = down ? "↑" : "↓";
  });
  move.title = "Move drawing tools to opposite edge";
  move.setAttribute("aria-label", move.title);
  let pointer: number | null = null;
  let width = 3;

  function redraw() {
    undo.disabled = reset.disabled = !strokes.length;
    pen.clearRect(0, 0, ink.width, ink.height);
    pen.lineCap = pen.lineJoin = "round";
    for (const { points, color } of strokes) {
      pen.beginPath();
      pen.moveTo(...points[0]);
      for (const point of points) pen.lineTo(...point);
      pen.strokeStyle = color === colors.White || color === colors.Yellow ? "#24262a" : "white";
      pen.lineWidth = width * 1.6;
      pen.stroke();
      pen.strokeStyle = color;
      pen.lineWidth = width;
      pen.stroke();
    }
  }

  function extend(event: PointerEvent) {
    if (pointer !== event.pointerId) return;
    const rect = ink.getBoundingClientRect();
    strokes[strokes.length - 1].points.push([
      (event.clientX - rect.left) * ink.width / rect.width,
      (event.clientY - rect.top) * ink.height / rect.height,
    ]);
    redraw();
  }
  ink.onpointerdown = event => {
    if (pointer !== null || event.button !== 0) return;
    ink.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    strokes.push({ points: [], color });
    extend(event);
  };
  ink.onpointermove = extend;
  ink.onpointerup = extend;
  ink.onlostpointercapture = event => {
    if (pointer === event.pointerId) pointer = null;
  };

  function clear() {
    pointer = null;
    strokes.length = 0;
    redraw();
  }

  return {
    shareState(busy: boolean, multiple: boolean) {
      send.disabled = choose.disabled = busy;
      send.textContent = busy ? "Saving…" : "Share to conversation";
      choose.hidden = !multiple;
    },
    start(dark: boolean) {
      const source = capture();
      width = 3 * source.width / source.clientWidth;
      for (const layer of [snapshot, ink]) {
        layer.width = source.width;
        layer.height = source.height;
        layer.style.cssText = "position:absolute;inset:0;margin:auto;touch-action:none;cursor:crosshair";
        root.appendChild(layer);
      }
      snapshot.getContext("2d")!.drawImage(source, 0, 0);
      palette.style.colorScheme = dark ? "dark" : "light";
      root.appendChild(palette);
      redraw();
      this.resize();
    },
    resize() {
      if (!ink.isConnected) return;
      const scale = Math.min(root.clientWidth / ink.width, root.clientHeight / ink.height);
      for (const layer of [snapshot, ink]) {
        layer.style.width = ink.width * scale + "px";
        layer.style.height = ink.height * scale + "px";
      }
    },
    stop() {
      clear();
      palette.remove();
      ink.remove();
      snapshot.remove();
      snapshot.width = ink.width = 0;
    },
    exportPng() {
      const image = ink.isConnected ? snapshot : capture();
      const output = document.createElement("canvas");
      output.width = image.width;
      output.height = image.height;
      const context = output.getContext("2d")!;
      context.drawImage(image, 0, 0);
      if (ink.isConnected) context.drawImage(ink, 0, 0);
      return output.toDataURL("image/png");
    },
  };
}
