import puppeteer, { type Browser, type Page } from "puppeteer";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { extensionActive } from "./extensions.js";

/**
 * Web-app QR login sessions for social / messaging extensions.
 *
 * The manager lives inside the dedicated background extension service
 * (src/extensionService.ts). Each extension gets its own persistent Chromium
 * profile under .extension-sessions/<key>, so a linked account stays signed in
 * after restarts. Platforms that cannot be linked with a web QR code are
 * marked `webSupported: false` and the UI falls back to API / webhook setup.
 */

export interface WebProvider {
  key: string;
  label: string;
  webSupported: boolean;
  dedicated?: boolean;
  loginUrl: string;
  homeUrl?: string;
  qrClickTexts?: string[];
  qrSelectors?: string[];
  loggedInSelectors?: string[];
  apiFallback: string;
  notes?: string;
}

export const WEB_PROVIDERS: WebProvider[] = [
  {
    key: "whatsapp",
    label: "WhatsApp",
    webSupported: true,
    dedicated: true,
    loginUrl: "https://web.whatsapp.com",
    apiFallback: "Meta WhatsApp Cloud API webhook + token",
    notes: "Uses whatsapp-web.js linked-device QR session in the background extension service.",
  },
  {
    key: "telegram",
    label: "Telegram",
    webSupported: true,
    loginUrl: "https://web.telegram.org/k/",
    homeUrl: "https://web.telegram.org/k/",
    qrClickTexts: ["Log in by QR code", "Log in with QR code", "QR code"],
    qrSelectors: ["canvas", "img", "[class*='qr']", "[class*='Qr']"],
    loggedInSelectors: [
      ".chatlist", ".ChatList", "#LeftColumn", "[class*='chat-list']",
      "[class*='ChatList']", ".sidebar-header", ".chat-list",
    ],
    apiFallback: "Telegram Bot API (@BotFather token)",
    notes: "Links your Telegram account through web.telegram.org QR login.",
  },
  {
    key: "discord",
    label: "Discord",
    webSupported: true,
    loginUrl: "https://discord.com/login",
    homeUrl: "https://discord.com/channels/@me",
    qrClickTexts: ["Log in with QR Code", "Log in with QR code", "QR code"],
    qrSelectors: ["canvas", "img", "[class*='qr']", "[class*='Qr']"],
    loggedInSelectors: [
      "[class*='guilds']", "[class*='sidebar']", "[class*='channels']",
      "[class*='chat']", "[aria-label*='Servers']",
    ],
    apiFallback: "Discord Bot API (Developer Portal bot token)",
    notes: "Links your Discord account through discord.com QR login.",
  },
  {
    key: "threads",
    label: "Threads",
    webSupported: true,
    loginUrl: "https://www.threads.net/login",
    homeUrl: "https://www.threads.net/",
    qrClickTexts: ["Log in with QR code", "Use QR code", "QR code"],
    qrSelectors: ["canvas", "img", "svg", "[class*='qr']", "[class*='Qr']"],
    loggedInSelectors: ["[href='/']", "[aria-label='Home']", "main nav"],
    apiFallback: "Meta Threads API (app ID + access token)",
    notes: "Tries the Threads / Instagram web login QR flow first.",
  },
  {
    key: "x",
    label: "X / Twitter",
    webSupported: true,
    loginUrl: "https://x.com/i/flow/login",
    homeUrl: "https://x.com/home",
    qrClickTexts: ["Sign in with QR code", "Log in with QR code", "QR code"],
    qrSelectors: ["canvas", "img", "svg", "[class*='qr']", "[class*='Qr']"],
    loggedInSelectors: ["[aria-label='Home']", "[data-testid='AppTabBar_Home_Link']", "nav"],
    apiFallback: "X API v2 (OAuth2 client ID or bearer token)",
    notes: "Tries the X web login QR flow first.",
  },
  {
    key: "linkedin",
    label: "LinkedIn",
    webSupported: true,
    loginUrl: "https://www.linkedin.com/login",
    homeUrl: "https://www.linkedin.com/feed/",
    qrClickTexts: ["Sign in with QR code", "Sign in with QR", "QR code"],
    qrSelectors: ["canvas", "img", "svg", "[class*='qr']", "[class*='Qr']"],
    loggedInSelectors: ["[data-test-id='nav-home']", "main", ".global-nav"],
    apiFallback: "LinkedIn API (OAuth2 client ID or access token)",
    notes: "Tries the LinkedIn web login QR flow first.",
  },
  {
    key: "facebook",
    label: "Facebook",
    webSupported: true,
    loginUrl: "https://www.facebook.com/login",
    homeUrl: "https://www.facebook.com/",
    qrClickTexts: ["Log in with QR code", "QR code"],
    qrSelectors: ["canvas", "img", "svg", "[class*='qr']", "[class*='Qr']"],
    loggedInSelectors: ["[aria-label='Facebook']", "[role='navigation']"],
    apiFallback: "Meta Graph API / Facebook Page token",
    notes: "Tries the Facebook web login QR flow first.",
  },
  {
    key: "instagram",
    label: "Instagram",
    webSupported: true,
    loginUrl: "https://www.instagram.com/accounts/login/",
    homeUrl: "https://www.instagram.com/",
    qrClickTexts: ["Log in with QR code", "Use QR code", "QR code"],
    qrSelectors: ["canvas", "img", "svg", "[class*='qr']", "[class*='Qr']"],
    loggedInSelectors: ["[aria-label='Home']", "[href='/']", "main nav"],
    apiFallback: "Instagram Graph API (account ID + access token)",
    notes: "Tries the Instagram web login QR flow first.",
  },
  {
    key: "tiktok",
    label: "TikTok",
    webSupported: true,
    loginUrl: "https://www.tiktok.com/login",
    homeUrl: "https://www.tiktok.com/",
    qrClickTexts: ["Log in with QR code", "Use QR code", "QR code"],
    qrSelectors: ["canvas", "img", "svg", "[class*='qr']", "[class*='Qr']", "[data-e2e*='qr']"],
    loggedInSelectors: ["[data-e2e='profile-icon']", "[data-e2e='upload-icon']", "[aria-label='Profile']"],
    apiFallback: "TikTok Content Posting API access token",
    notes: "TikTok web login shows a QR code by default.",
  },
  {
    key: "slack",
    label: "Slack",
    webSupported: false,
    loginUrl: "https://app.slack.com/signin",
    apiFallback: "Slack incoming webhook URL or bot token",
    notes: "Slack web sign-in is workspace/SSO specific; use the webhook/API fallback.",
  },
  {
    key: "teams",
    label: "Microsoft Teams",
    webSupported: false,
    loginUrl: "https://teams.microsoft.com/",
    apiFallback: "Microsoft Teams incoming webhook or Graph API",
    notes: "Microsoft Teams uses tenant SSO, not scannable QR login; use the webhook/API fallback.",
  },
  {
    key: "make",
    label: "Make.com",
    webSupported: false,
    loginUrl: "https://www.make.com/en/login",
    apiFallback: "Make.com webhook / API key",
    notes: "Automation gateways are connected with API keys and webhooks.",
  },
  {
    key: "n8n",
    label: "n8n",
    webSupported: false,
    loginUrl: "https://n8n.io/",
    apiFallback: "n8n webhook / API key",
    notes: "Automation gateways are connected with API keys and webhooks.",
  },
  {
    key: "zapier",
    label: "Zapier",
    webSupported: false,
    loginUrl: "https://zapier.com/app/login",
    apiFallback: "Zapier webhook / API key",
    notes: "Automation gateways are connected with API keys and webhooks.",
  },
];

const PROVIDER_MAP = new Map(WEB_PROVIDERS.map((p) => [p.key, p]));

export function getWebProvider(key: string): WebProvider | undefined {
  return PROVIDER_MAP.get(key);
}

type SessionStatus = "disconnected" | "initializing" | "qr_ready" | "connected";

interface SessionState {
  status: SessionStatus;
  qr: string;
  error: string;
  username: string;
  startedAt: string | null;
  browser: Browser | null;
  page: Page | null;
  timer: NodeJS.Timeout | null;
  monitor: NodeJS.Timeout | null;
  generation: number;
  initialUrl: string;
  sawQr: boolean;
  inactivePaused: boolean;
}

export interface WebSessionStatus {
  key: string;
  label: string;
  status: SessionStatus;
  qr: string;
  error: string;
  username: string;
  webSupported: boolean;
  dedicated: boolean;
  loginUrl: string;
  apiFallback: string;
  notes: string;
  mode: "web";
  service: string;
  linked: boolean;
  startedAt: string | null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function profileDir(key: string) {
  return join(process.cwd(), ".extension-sessions", key);
}

function hasProfile(key: string) {
  try {
    return existsSync(join(profileDir(key), "Default"));
  } catch {
    return false;
  }
}

export function createWebQrManager(db?: Db, _config?: Config) {
  const sessions = new Map<string, SessionState>();
  let shuttingDown = false;
  let inactiveTimer: NodeJS.Timeout | null = null;

  function emptyState(): SessionState {
    return {
      status: "disconnected", qr: "", error: "", username: "", startedAt: null,
      browser: null, page: null, timer: null, monitor: null, generation: 0,
      initialUrl: "", sawQr: false, inactivePaused: false,
    };
  }

  function stateOf(key: string) {
    let state = sessions.get(key);
    if (!state) {
      state = emptyState();
      sessions.set(key, state);
    }
    return state;
  }

  function clearTimers(state: SessionState) {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    if (state.monitor) { clearInterval(state.monitor); state.monitor = null; }
  }

  async function setSetting(name: string, value: string) {
    if (!db) return;
    await exec(db,
      "INSERT INTO settings(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
      [name, value]).catch(() => {});
  }

  async function closeBrowser(state: SessionState) {
    const oldBrowser = state.browser;
    state.browser = null;
    state.page = null;
    if (!oldBrowser) return;
    try {
      await Promise.race([
        oldBrowser.close().catch(() => {}),
        sleep(6000),
      ]);
    } catch {
      // ignore browser close failures
    }
  }

  function providerStatus(key: string): WebSessionStatus {
    const provider = getWebProvider(key);
    const state = sessions.get(key) ?? emptyState();
    return {
      key,
      label: provider?.label ?? key,
      status: state.status,
      qr: state.qr,
      error: state.error,
      username: state.username,
      webSupported: Boolean(provider?.webSupported),
      dedicated: Boolean(provider?.dedicated),
      loginUrl: provider?.loginUrl ?? "",
      apiFallback: provider?.apiFallback ?? "API / webhook",
      notes: provider?.notes ?? "Web-app QR login is not available for this platform; use the API fallback.",
      mode: "web",
      service: "extension-service",
      linked: state.status === "connected",
      startedAt: state.startedAt,
    };
  }

  async function elementVisible(page: Page, selector: string): Promise<boolean> {
    try {
      return await page.evaluate((sel) => {
        const els = Array.from(document.querySelectorAll(sel));
        return els.some((node) => {
          const el = node as HTMLElement;
          const r = el.getBoundingClientRect();
          const s = window.getComputedStyle(el);
          return r.width > 20 && r.height > 20 && s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
        });
      }, selector);
    } catch {
      return false;
    }
  }

  async function clickQrButtons(page: Page, provider: WebProvider) {
    const texts = provider.qrClickTexts ?? [];
    if (!texts.length) return;
    try {
      await page.evaluate((labels) => {
        const wanted = labels.map((t) => t.toLowerCase());
        const nodes = Array.from(document.querySelectorAll<HTMLElement>("button, a, [role='button'], div, span"));
        for (const el of nodes) {
          const text = (el.innerText || el.textContent || "").trim().toLowerCase();
          if (!text || text.length > 80) continue;
          if (!wanted.some((w) => text === w || text.includes(w))) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          const clickable = el.closest<HTMLElement>("button, a, [role='button']") ?? el;
          clickable.click();
          return;
        }
      }, texts);
    } catch {
      // button may not exist; QR may already be visible
    }
  }

  /** Find a QR-looking element and return a data URL screenshot of it. */
  async function captureQr(page: Page, provider: WebProvider): Promise<string | null> {
    const selectors = [
      ...(provider.qrSelectors ?? []),
      "canvas", "img", "svg",
      "[class*='qr']", "[class*='Qr']", "[id*='qr']", "[id*='Qr']",
      "[data-testid*='qr']", "[data-e2e*='qr']",
    ];
    const seen = new Set<unknown>();
    for (const selector of selectors) {
      let handles;
      try {
        handles = await page.$$(selector);
      } catch {
        continue;
      }
      for (const handle of handles) {
        if (seen.has(handle)) { await handle.dispose().catch(() => {}); continue; }
        seen.add(handle);
        try {
          const info = await handle.evaluate((node) => {
            const el = node as HTMLElement;
            const r = el.getBoundingClientRect();
            const s = window.getComputedStyle(el);
            const tag = el.tagName.toLowerCase();
            const src = tag === "img" ? (el as HTMLImageElement).src : "";
            const visible = r.width >= 100 && r.height >= 100 && r.width <= 720 && r.height <= 720
              && s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
            const ratio = r.width > 0 && r.height > 0 ? Math.min(r.width, r.height) / Math.max(r.width, r.height) : 0;
            let dataUrl = "";
            if (tag === "canvas" && visible) {
              try { dataUrl = (el as HTMLCanvasElement).toDataURL("image/png"); } catch { /* tainted */ }
            } else if (tag === "img" && visible && src.startsWith("data:image")) {
              dataUrl = src;
            }
            return { visible, ratio, tag, dataUrl, src, w: r.width, h: r.height };
          });
          if (!info.visible) continue;
          if (info.dataUrl && info.dataUrl.length > 100) {
            await handle.dispose().catch(() => {});
            return info.dataUrl;
          }
          // Prefer square-ish elements, but screenshots of any plausible QR element work.
          if (info.ratio >= 0.65) {
            const shot = await handle.screenshot({ type: "png", encoding: "base64" }).catch(() => null);
            await handle.dispose().catch(() => {});
            if (shot && shot.length > 100) return `data:image/png;base64,${shot}`;
            continue;
          }
        } catch {
          // element disappeared while inspecting
        }
        await handle.dispose().catch(() => {});
      }
    }
    return null;
  }

  async function isLoggedIn(page: Page, provider: WebProvider, state: SessionState): Promise<boolean> {
    if (page.isClosed()) return false;
    for (const selector of provider.loggedInSelectors ?? []) {
      if (await elementVisible(page, selector)) return true;
    }
    const url = page.url();
    const initial = state.initialUrl;
    const loginish = /\/login|\/signin|\/accounts\/login|i\/flow\/login/i.test(url);
    if (!loginish && url !== initial && !url.startsWith("about:")) {
      if (state.sawQr) return true;
      // A redirect away from the login page after startup usually means the profile is already signed in.
      if (/login|signin|accounts\/login|i\/flow\/login/i.test(initial)) return true;
    }
    return false;
  }

  async function runSession(key: string, provider: WebProvider) {
    const state = stateOf(key);
    const gen = state.generation;
    state.status = "initializing";
    state.qr = "";
    state.error = "";
    state.username = "";
    state.sawQr = false;
    state.startedAt = new Date().toISOString();

    let browser: Browser | null = null;
    let page: Page | null = null;
    try {
      browser = await puppeteer.launch({
        headless: true,
        userDataDir: profileDir(key),
        defaultViewport: { width: 1280, height: 900 },
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-blink-features=AutomationControlled",
          "--window-size=1280,900",
        ],
      });
      if (state.generation !== gen || shuttingDown) {
        await browser.close().catch(() => {});
        return;
      }
      state.browser = browser;
      page = await browser.newPage();
      state.page = page;
      page.setDefaultTimeout(20_000);
      await page.setUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      ).catch(() => {});

      try {
        await page.goto(provider.loginUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
      } catch {
        // Some SPAs keep loading resources; continue with the loaded DOM.
      }
      if (state.generation !== gen || shuttingDown) return;
      state.initialUrl = page.url();
      await sleep(1500);
      await clickQrButtons(page, provider);

      let lastQr = "";
      let lastQrAt = 0;
      let started = Date.now();
      let clicks = 0;

      state.timer = setInterval(() => {
        void (async () => {
          if (!page || state.generation !== gen || shuttingDown) return;
          try {
            if (page.isClosed()) return;
            if (await isLoggedIn(page, provider, state)) {
              clearTimers(state);
              state.status = "connected";
              state.qr = "";
              state.error = "";
              state.username = await page.title().then((t) => t.replace(/\s*[-|·].*$/, "").slice(0, 80)).catch(() => "");
              await setSetting(`${key}_linked`, "1");
              console.log(`[ext-service] ${provider.label} web session connected`);
              state.monitor = setInterval(() => {
                if (!state.browser || !state.page || state.page.isClosed() || !state.browser.connected) {
                  if (state.status === "connected") {
                    state.status = "disconnected";
                    state.qr = "";
                    console.log(`[ext-service] ${provider.label} web session closed`);
                  }
                  clearTimers(state);
                }
              }, 10_000);
              state.monitor.unref?.();
              return;
            }

            // Retry clicking the QR login tab occasionally (SPA may finish rendering late).
            if (Date.now() - started < 20_000 && clicks < 6 && Date.now() - lastQrAt > 4000) {
              await clickQrButtons(page, provider);
              clicks += 1;
            }

            const qr = await captureQr(page, provider);
            if (qr) {
              state.sawQr = true;
              if (qr !== lastQr) {
                lastQr = qr;
                state.qr = qr;
                state.status = "qr_ready";
                state.error = "";
              }
              lastQrAt = Date.now();
              return;
            }

            if (Date.now() - started > 45_000 && state.status !== "qr_ready") {
              clearTimers(state);
              state.status = "disconnected";
              state.error = `No QR code appeared on ${provider.loginUrl}. ${provider.apiFallback} is available as fallback.`;
              await closeBrowser(state);
              return;
            }
            if (state.status === "qr_ready" && Date.now() - lastQrAt > 90_000) {
              clearTimers(state);
              state.status = "disconnected";
              state.qr = "";
              state.error = "QR code expired. Click Connect with QR to generate a fresh one.";
              await closeBrowser(state);
            }
          } catch {
            // transient DOM errors while the page is loading
          }
        })();
      }, 1200);
      state.timer.unref?.();
    } catch (error) {
      if (state.generation !== gen) return;
      clearTimers(state);
      state.status = "disconnected";
      state.qr = "";
      state.error = error instanceof Error ? error.message : String(error);
      await closeBrowser(state);
      if (page) await page.close().catch(() => {});
      if (browser) await browser.close().catch(() => {});
    }
  }

  async function connect(key: string): Promise<WebSessionStatus> {
    const provider = getWebProvider(key);
    if (!provider) {
      const state = stateOf(key);
      state.status = "disconnected";
      state.error = "This extension has no web QR provider.";
      return providerStatus(key);
    }
    if (!provider.webSupported || provider.dedicated) {
      const state = stateOf(key);
      state.status = "disconnected";
      state.error = provider.dedicated
        ? `${provider.label} uses its dedicated QR session route.`
        : `Web-app QR login is not available for ${provider.label}. Use the API / webhook fallback.`;
      return providerStatus(key);
    }
    if (db && !(await extensionActive(db, key))) {
      const state = stateOf(key);
      state.status = "disconnected";
      state.error = `${provider.label} extension is inactive. Enable it in Settings → Integrations.`;
      return providerStatus(key);
    }
    const state = stateOf(key);
    if (state.status === "connected" && state.browser?.connected) return providerStatus(key);
    if (state.status === "initializing" || state.status === "qr_ready") return providerStatus(key);

    clearTimers(state);
    await closeBrowser(state);
    state.generation += 1;
    state.qr = "";
    state.error = "";
    void runSession(key, provider);
    return providerStatus(key);
  }

  async function restart(key: string): Promise<WebSessionStatus> {
    const state = stateOf(key);
    state.generation += 1;
    clearTimers(state);
    await closeBrowser(state);
    state.status = "disconnected";
    state.qr = "";
    state.error = "";
    return connect(key);
  }

  async function disconnect(key: string): Promise<WebSessionStatus> {
    const state = stateOf(key);
    state.generation += 1;
    clearTimers(state);
    await closeBrowser(state);
    state.status = "disconnected";
    state.qr = "";
    state.error = "";
    state.username = "";
    state.startedAt = null;
    await setSetting(`${key}_linked`, "0");
    // Remove the persistent browser profile so the next link starts clean.
    const dir = profileDir(key);
    const remove = (left = 2) => {
      try { rmSync(dir, { recursive: true, force: true }); }
      catch { if (left > 0) setTimeout(() => remove(left - 1), 1200).unref?.(); }
    };
    remove();
    return providerStatus(key);
  }

  async function checkInactive() {
    if (!db || shuttingDown) return;
    for (const provider of WEB_PROVIDERS) {
      if (!provider.webSupported || provider.dedicated) continue;
      const state = sessions.get(provider.key);
      if (!state) continue;
      try {
        const active = await extensionActive(db, provider.key).catch(() => true);
        if (!active) {
          if (state.status !== "disconnected" || state.browser) {
            state.generation += 1;
            clearTimers(state);
            await closeBrowser(state);
            state.status = "disconnected";
            state.qr = "";
            state.username = "";
            state.startedAt = null;
            console.log(`[ext-service] ${provider.label} extension disabled; closing web session.`);
          }
          state.inactivePaused = true;
          state.error = `${provider.label} extension is inactive. Enable it in Settings → Integrations.`;
        } else if (state.inactivePaused) {
          state.inactivePaused = false;
          if (state.status === "disconnected" && state.error.includes("inactive")) state.error = "";
          const [linked] = await rows<{ value: string }>(db,
            "SELECT value FROM settings WHERE name=?", [`${provider.key}_linked`]);
          if (linked?.value === "1" && hasProfile(provider.key) && state.status === "disconnected") {
            console.log(`[ext-service] ${provider.label} extension enabled; restoring web session…`);
            state.generation += 1;
            void runSession(provider.key, provider);
          }
        }
      } catch {
        // ignore transient database errors while polling
      }
    }
  }

  if (db) {
    inactiveTimer = setInterval(() => { void checkInactive(); }, 2500);
    inactiveTimer.unref?.();
  }

  async function autoReconnect() {
    if (!db || shuttingDown) return;
    for (const provider of WEB_PROVIDERS) {
      if (!provider.webSupported || provider.dedicated) continue;
      try {
        const [linked] = await rows<{ value: string }>(db,
          "SELECT value FROM settings WHERE name=?", [`${provider.key}_linked`]);
        if (linked?.value !== "1") continue;
        if (!hasProfile(provider.key)) continue;
        if (!(await extensionActive(db, provider.key))) continue;
        console.log(`[ext-service] restoring ${provider.label} web session…`);
        const state = stateOf(provider.key);
        state.generation += 1;
        void runSession(provider.key, provider);
        await sleep(250);
      } catch {
        // ignore one provider failing during startup
      }
    }
  }

  async function shutdown() {
    shuttingDown = true;
    if (inactiveTimer) { clearInterval(inactiveTimer); inactiveTimer = null; }
    for (const [key, state] of sessions) {
      state.generation += 1;
      clearTimers(state);
      await closeBrowser(state).catch(() => {});
      state.status = "disconnected";
      state.qr = "";
      sessions.set(key, state);
    }
  }

  function listProviders() {
    return WEB_PROVIDERS.map((p) => ({
      ...providerStatus(p.key),
      notes: p.notes ?? "",
    }));
  }

  return {
    connect,
    restart,
    disconnect,
    status: (key: string) => providerStatus(key),
    listProviders,
    autoReconnect,
    shutdown,
  };
}

export type WebQrManager = ReturnType<typeof createWebQrManager>;
