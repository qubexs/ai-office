import * as puppeteer from "puppeteer";

/**
 * whatsapp-web.js still calls browser.isConnected(), which Puppeteer 25 removed in favour of the
 * `connected` property. Without this, destroy() leaves Chromium running and logout() throws.
 * Delete this file once whatsapp-web.js supports Puppeteer 25 itself.
 */
export function restoreIsConnected(): void {
  const prototype = (puppeteer as any).Browser?.prototype;
  if (!prototype) throw new Error("puppeteer no longer exports Browser: recheck whatsapp-web.js compatibility");
  prototype.isConnected ??= function (this: { connected: boolean }) { return this.connected; };
}
