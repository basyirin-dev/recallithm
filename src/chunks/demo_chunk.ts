// Lazy-loaded Synthetic Demo dataset chunk (code-split via bun build --splitting)
import "../../app/public/demo_data.js";

export function isDemoLoaded(): boolean {
  return typeof (window as unknown as { RecallithmDemo?: unknown }).RecallithmDemo === "object";
}
