import { existsSync } from "node:fs";
import puppeteer from "puppeteer";
import pkg from "whatsapp-web.js";
import { describe, expect, it } from "vitest";
import { restoreIsConnected } from "../src/puppeteerCompat.js";

// Needs a browser. It is skipped where Puppeteer's Chrome was not downloaded and none is configured.
const executable = () => { try { return process.env.PUPPETEER_EXECUTABLE_PATH || puppeteer.executablePath(); } catch { return ""; } };
const available = existsSync(String(executable()));

describe.skipIf(!available)("whatsapp-web.js on the installed Puppeteer", () => {
  it("closes the browser on destroy", async () => {
    restoreIsConnected();
    const browser: any = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
    expect(browser.isConnected()).toBe(true);
    const client: any = new pkg.Client({ authStrategy: new pkg.NoAuth() });
    client.pupBrowser = browser;
    await client.destroy();
    expect(browser.isConnected()).toBe(false);
  }, 60_000);
});
