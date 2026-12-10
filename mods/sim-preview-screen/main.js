// Modified for brutal-metrics (2026-12-10): copied from over9k-preview-screen; the writer is now sim-preview.
import { View, div } from "gpui-kit";

// Holds the frames the Simulator panel writes (mods/sim-preview): Herdr
// refreshes images in folders that are mods, and a write inside the panel's
// own folder would reload it. It shows nothing.
export default class PreviewScreen extends View {
  render() {
    return div();
  }
}
