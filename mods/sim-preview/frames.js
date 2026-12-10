// Pure logic of the Simulator panel's iPhone frame: no Herdr imports, so it runs under `node --test`.
// The descriptor comes from the stream helper's /grid/api (serve-sim), measured for an iPhone as
// frame {width 454, height 908}, screen {x 26, y 17, width 402, height 874}, screenRadius 61.

const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const finite = (v) => typeof v === "number" && Number.isFinite(v);

// Where the frame image and the stream go in a panel of panelWidth x panelHeight: the whole frame
// fitted with its aspect kept, the stream in the frame's own screen opening.
// Null when the descriptor or the panel has no usable numbers, or when the stream's aspect
// (width / height) is turned the other way from the frame (a rotated device), so the caller
// draws its thin bezel.
export function frameLayout(chrome, panelWidth, panelHeight, aspect) {
  const frame = chrome?.frame, screen = chrome?.screen;
  if (!positive(frame?.width) || !positive(frame?.height)) return null;
  if (positive(aspect) && (aspect > 1) !== (frame.width > frame.height)) return null;
  if (!positive(panelWidth) || !positive(panelHeight)) return null;
  if (!finite(screen?.x) || !finite(screen?.y)) return null;
  if (!positive(screen?.width) || !positive(screen?.height)) return null;
  const scale = Math.min(panelWidth / frame.width, panelHeight / frame.height);
  return {
    scale,
    frame: { x: 0, y: 0, width: frame.width * scale, height: frame.height * scale },
    screen: { x: screen.x * scale, y: screen.y * scale, width: screen.width * scale, height: screen.height * scale },
    // A radius that makes no sense only costs the stream its rounded corners.
    radius: finite(chrome.screenRadius) && chrome.screenRadius >= 0 ? chrome.screenRadius * scale : 0,
  };
}
