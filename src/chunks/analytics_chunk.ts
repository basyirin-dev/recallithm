// Lazy-loaded Analytics rendering chunk (code-split via bun build --splitting)
import "../../app/public/analytics.js";

export function isAnalyticsLoaded(): boolean {
  return typeof (window as unknown as { RecallithmAnalytics?: unknown }).RecallithmAnalytics === "object";
}
