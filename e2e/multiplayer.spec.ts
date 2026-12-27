import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';

const SCREENSHOT_DIR =
  '/home/starnex/.gemini/antigravity/brain/c43cb35b-1e72-4cbc-922f-1335986f9ac4/scratch/phase3';
const CHROME_PATH = '/home/starnex/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome';
const BASE_URL = 'http://127.0.0.1:4173';

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function launchIndependentBrowser(): Promise<Browser> {
  return chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
    ],
  });
}

interface RingDebug {
  x: number;
  y: number;
  z: number;
  placedPeg: number;
}

interface OnlineDebug {
  roomCode: string;
  phase: string;
  localPlaced: number;
  opponentPlaced: number;
  winnerSessionId: string;
  winReason: string;
  sessionId: string;
  rttMs: number;
  localRings: RingDebug[];
  opponentRings: RingDebug[];
}

interface SoloDebug {
  phase: string;
  placedCount: number;
  elapsedMs: number;
  rings: RingDebug[];
}

function trackErrors(page: Page, label: string, ignoreExpected404 = false): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`[${label} pageerror] ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (txt.includes('fonts.googleapis') || txt.includes('fonts.gstatic')) return;
      if (ignoreExpected404 && txt.includes('404 (Not Found)')) return;
      errors.push(`[${label} console.error] ${txt}`);
    }
  });
  return errors;
}

async function getOnlineDebug(page: Page): Promise<OnlineDebug> {
  return page.evaluate(() =>
    (window as unknown as { __WATERFUL_DEBUG__: { online: () => OnlineDebug } }).__WATERFUL_DEBUG__.online()
  );
}

async function getSoloDebug(page: Page): Promise<SoloDebug> {
  return page.evaluate(() =>
    (window as unknown as { __WATERFUL_DEBUG__: { solo: () => SoloDebug } }).__WATERFUL_DEBUG__.solo()
  );
}

test.describe('Project Waterful Phase 3 — Visual QA, Audio, Solo & 2-Browser Multiplayer', () => {
  test('Solo & Visual QA: menu desktop/mobile, audio persistence, macro close-up, jets, placement, victory & best time', async () => {
    test.setTimeout(240_000);
    const browser = await launchIndependentBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: BASE_URL });
    const page = await ctx.newPage();
    const errs = trackErrors(page, 'SoloQA');

    try {
      // 1. Main menu desktop
      await page.goto('/');
      await page.waitForSelector('#btn-solo');
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-menu-desktop.png') });

      // Test Audio Settings modal & persistence
      await page.click('#btn-audio-settings');
      await page.waitForSelector('#audio-settings-modal');
      await page.fill('#range-master', '62');
      await page.locator('#range-master').dispatchEvent('input');
      await page.fill('#range-amb', '30');
      await page.locator('#range-amb').dispatchEvent('input');
      await page.click('#audio-done');
      await page.waitForSelector('#audio-settings-modal', { state: 'detached' });

      const savedAudio = await page.evaluate(() =>
        (
          window as unknown as {
            __WATERFUL_DEBUG__: {
              audioSettings: () => { masterVolume: number; ambienceVolume: number };
            };
          }
        ).__WATERFUL_DEBUG__.audioSettings()
      );
      expect(savedAudio.masterVolume).toBeCloseTo(0.62, 2);
      expect(savedAudio.ambienceVolume).toBeCloseTo(0.3, 2);

      // 2. Main menu mobile portrait
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-menu-mobile.png') });

      // Restore desktop for crisp Solo & macro product captures
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.click('#btn-solo');
      await page.waitForSelector('#game-hud-root');

      await expect
        .poll(async () => (await getSoloDebug(page))?.phase, { timeout: 12_000 })
        .toBe('playing');

      // 3. Solo gameplay idle shot
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-solo-gameplay.png') });

      // 5. Water jet activation (hold both pumps until simulation advances >= 500ms)
      const start = await getSoloDebug(page);
      await page.keyboard.down('a');
      await page.keyboard.down('d');
      await expect
        .poll(async () => (await getSoloDebug(page)).elapsedMs, { timeout: 60_000 })
        .toBeGreaterThanOrEqual(start.elapsedMs + 500);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-water-jet-activation.png') });
      await page.keyboard.up('a');
      await page.keyboard.up('d');

      const afterJet = await getSoloDebug(page);
      const maxLift = Math.max(...afterJet.rings.map((r, i) => r.y - start.rings[i].y));
      expect(maxLift).toBeGreaterThan(0.35);

      // 6. Real physical ring placement onto peg 0 + sparkle burst + updated HUD pip
      await page.evaluate(() => {
        const d = (
          window as unknown as {
            __WATERFUL_DEBUG__: {
              soloDropRing: (r: number, p: 0 | 1) => void;
              soloStep: (n: number) => void;
            };
          }
        ).__WATERFUL_DEBUG__;
        d.soloDropRing(0, 0);
        d.soloStep(220);
      });
      await page.waitForTimeout(150);
      const afterPlace1 = await getSoloDebug(page);
      expect(afterPlace1.placedCount).toBeGreaterThanOrEqual(1);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-ring-placement.png') });

      // 4. Macro close-up of water, caustics, lathe pegs, and glossy rings
      await page.evaluate(() => {
        const d = (
          window as unknown as {
            __WATERFUL_DEBUG__: { setCloseup: (on: boolean) => void; soloDropRing: (r: number, p: 0 | 1) => void; soloStep: (n: number) => void };
          }
        ).__WATERFUL_DEBUG__;
        d.soloDropRing(1, 1);
        d.soloStep(200);
        d.setCloseup(true);
      });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-closeup-water-rings.png') });
      await page.evaluate(() =>
        (window as unknown as { __WATERFUL_DEBUG__: { setCloseup: (on: boolean) => void } }).__WATERFUL_DEBUG__.setCloseup(false)
      );

      // 7. Complete all unplaced rings -> non-blocking Victory card + confetti celebration + best time saved!
      await page.evaluate(() => {
        const d = (
          window as unknown as {
            __WATERFUL_DEBUG__: {
              solo: () => { rings: Array<{ placedPeg: number }> };
              soloDropRing: (r: number, p: 0 | 1) => void;
              soloStep: (n: number) => void;
            };
          }
        ).__WATERFUL_DEBUG__;
        for (let attempt = 0; attempt < 2; attempt++) {
          const snap = d.solo();
          for (let i = 0; i < 6; i++) {
            if (snap.rings[i].placedPeg >= 0) continue;
            // Alternate pegs, keeping each peg balanced (<= 3 rings per peg)
            const cur = d.solo();
            const c0 = cur.rings.filter((r) => r.placedPeg === 0).length;
            const c1 = cur.rings.filter((r) => r.placedPeg === 1).length;
            const peg: 0 | 1 = c0 <= c1 ? 0 : 1;
            d.soloDropRing(i, peg);
            d.soloStep(260);
          }
        }
      });
      await page.waitForSelector('#results-modal');
      await page.waitForTimeout(800);
      const finalSolo = await getSoloDebug(page);
      expect(finalSolo.phase).toBe('finished');
      expect(finalSolo.placedCount).toBe(6);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-victory.png'), animations: 'disabled' });

      // Return to menu and confirm best time persisted in UI and localStorage
      await page.click('#res-exit');
      await page.waitForSelector('#menu-best-badge');
      await page.reload();
      await page.waitForSelector('#menu-best-badge');
      const reloadedAudio = await page.evaluate(() =>
        (window as unknown as { __WATERFUL_DEBUG__: { audioSettings: () => { masterVolume: number } } }).__WATERFUL_DEBUG__.audioSettings()
      );
      expect(reloadedAudio.masterVolume).toBeCloseTo(0.62, 2);

      // Pause & restart sanity check
      await page.click('#btn-solo');
      await page.waitForSelector('#hud-action');
      await page.click('#hud-action');
      await page.waitForSelector('#pause-modal');
      await page.click('#pause-restart');
      await page.waitForSelector('#pause-modal', { state: 'detached' });

      expect(errs).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test('Full Private Match: invite link, lobby, desktop 1v1, independent physics, forfeit result & rematch', async () => {
    test.setTimeout(240_000);
    const browserA = await launchIndependentBrowser();
    const browserB = await launchIndependentBrowser();

    const ctxA = await browserA.newContext({ viewport: { width: 1280, height: 800 }, baseURL: BASE_URL });
    const ctxB = await browserB.newContext({ viewport: { width: 1280, height: 800 }, baseURL: BASE_URL });

    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const errsA = trackErrors(pageA, 'A');
    const errsB = trackErrors(pageB, 'B');

    try {
      await pageA.goto('/');
      await pageA.fill('#input-nickname', 'NairobiAce');
      await pageA.click('#btn-online');
      await pageA.click('#btn-create-private');
      await pageA.waitForSelector('#lobby-room-code');
      const code = (await pageA.textContent('#lobby-room-code'))?.trim() || '';
      expect(code).toMatch(/^[A-Z2-9]{6}$/);

      // Player B opens shareable invite link
      await pageB.goto(`/play/${code}`);
      await pageB.fill('#hub-nickname', 'TokyoToss');
      await pageB.click('#btn-join-code');

      await pageA.waitForSelector('text=TokyoToss');
      await pageB.waitForSelector('text=NairobiAce');
      await pageA.waitForTimeout(400);
      await pageA.screenshot({ path: path.join(SCREENSHOT_DIR, '08-multiplayer-lobby.png') });

      // Full-room validation via API
      const fullRes = await fetch(`http://127.0.0.1:2567/api/rooms/${code}`);
      const fullData = (await fullRes.json()) as { full: boolean; joinable: boolean };
      expect(fullData.full).toBe(true);
      expect(fullData.joinable).toBe(false);

      // Ready gate
      await pageA.click('#btn-ready');
      await pageA.waitForTimeout(400);
      expect((await getOnlineDebug(pageA)).phase).toBe('lobby');
      await pageB.click('#btn-ready');

      await expect.poll(async () => (await getOnlineDebug(pageA)).phase, { timeout: 15_000 }).toBe('playing');
      await expect.poll(async () => (await getOnlineDebug(pageB)).phase, { timeout: 15_000 }).toBe('playing');

      const startA = await getOnlineDebug(pageA);
      const startB = await getOnlineDebug(pageB);

      // Player A pumps; Player B remains untouched
      await pageA.keyboard.down('a');
      await pageA.keyboard.down('d');
      await pageA.waitForTimeout(900);
      await pageA.screenshot({ path: path.join(SCREENSHOT_DIR, '09-desktop-multiplayer.png') });
      await pageA.keyboard.up('a');
      await pageA.keyboard.up('d');
      await pageA.waitForTimeout(250);

      const afterA = await getOnlineDebug(pageA);
      const afterB = await getOnlineDebug(pageB);
      expect(Math.max(...afterA.localRings.map((r, i) => r.y - startA.localRings[i].y))).toBeGreaterThan(0.45);
      expect(Math.max(...afterB.localRings.map((r, i) => r.y - startB.localRings[i].y))).toBeLessThan(0.15);

      // Player B pumps independently
      const beforeBPump = await getOnlineDebug(pageB);
      await pageB.keyboard.down('ArrowLeft');
      await pageB.keyboard.down('ArrowRight');
      await pageB.waitForTimeout(900);
      await pageB.keyboard.up('ArrowLeft');
      await pageB.keyboard.up('ArrowRight');
      await pageB.waitForTimeout(250);
      const afterBPump = await getOnlineDebug(pageB);
      expect(Math.max(...afterBPump.localRings.map((r, i) => r.y - beforeBPump.localRings[i].y))).toBeGreaterThan(0.45);

      // Forfeit (with confirmation modal) -> identical winner & rematch
      await pageB.click('#hud-action');
      await pageB.waitForSelector('#forfeit-confirm-modal');
      await pageB.click('#confirm-forfeit');
      await pageA.waitForSelector('#results-modal');
      await pageB.waitForSelector('#results-modal');
      const finalA = await getOnlineDebug(pageA);
      const finalB = await getOnlineDebug(pageB);
      expect(finalA.winnerSessionId).toBe(finalA.sessionId);
      expect(finalB.winnerSessionId).toBe(finalA.sessionId);

      await pageA.click('#res-primary');
      await pageB.click('#res-primary');
      await expect.poll(async () => (await getOnlineDebug(pageA)).phase, { timeout: 15_000 }).toBe('playing');
      await expect.poll(async () => (await getOnlineDebug(pageB)).phase, { timeout: 15_000 }).toBe('playing');

      expect(errsA).toEqual([]);
      expect(errsB).toEqual([]);
    } finally {
      await browserA.close();
      await browserB.close();
    }
  });

  test('Quick Match, Mobile Portrait (390x844) & Landscape (844x390), Invalid Code & Disconnect Grace Window', async () => {
    test.setTimeout(300_000);
    const browserA = await launchIndependentBrowser();
    const browserB = await launchIndependentBrowser();

    const ctxA = await browserA.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, baseURL: BASE_URL });
    const ctxB = await browserB.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, baseURL: BASE_URL });

    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const errsA = trackErrors(pageA, 'MobileA', true);
    const errsB = trackErrors(pageB, 'MobileB');

    try {
      await pageA.goto('/', { waitUntil: 'domcontentloaded' });
      await pageA.click('#btn-online');
      await pageA.fill('#input-room-code', 'ZZZZZZ');
      await pageA.click('#btn-join-code');
      await pageA.waitForSelector('.error-banner');
      expect((await pageA.textContent('.error-banner'))?.toLowerCase()).toMatch(/not found|expired/);

      await pageA.fill('#hub-nickname', 'PhoneA');
      await pageA.click('#btn-quick-match');
      await pageA.waitForSelector('#lobby-room-code');

      await pageB.goto('/', { waitUntil: 'domcontentloaded' });
      await pageB.click('#btn-online');
      await pageB.fill('#hub-nickname', 'PhoneB');
      await pageB.click('#btn-quick-match');
      await pageB.waitForSelector('#lobby-room-code');

      expect((await pageA.textContent('#lobby-room-code'))?.trim()).toBe(
        (await pageB.textContent('#lobby-room-code'))?.trim()
      );

      await pageA.click('#btn-ready');
      await pageB.click('#btn-ready');
      await expect.poll(async () => (await getOnlineDebug(pageA)).phase, { timeout: 20_000 }).toBe('playing');

      // 10. Mobile multiplayer portrait screenshot
      await pageA.waitForTimeout(550);
      await pageA.screenshot({
        path: path.join(SCREENSHOT_DIR, '10-mobile-multiplayer-portrait.png'),
        timeout: 60_000,
        animations: 'disabled',
      });

      // 11. Mobile multiplayer landscape screenshot (844x390)
      await pageA.setViewportSize({ width: 844, height: 390 });
      await pageA.waitForTimeout(700);
      await pageA.screenshot({
        path: path.join(SCREENSHOT_DIR, '11-mobile-multiplayer-landscape.png'),
        timeout: 60_000,
        animations: 'disabled',
      });

      // Disconnect grace window test
      await pageB.route('**/*', (route) => route.abort());
      await ctxB.setOffline(true);
      await pageB.close();
      await expect.poll(async () => (await getOnlineDebug(pageA)).phase, { timeout: 5000 }).toBe('playing');
      await pageA.waitForSelector('#hud-notice:not(.hide)', { timeout: 15_000 });
      expect((await pageA.textContent('#hud-notice'))?.toLowerCase()).toContain('disconnected');
      expect((await getOnlineDebug(pageA)).phase).toBe('playing');

      expect(errsA).toEqual([]);
      expect(errsB).toEqual([]);
    } finally {
      await browserA.close();
      await browserB.close();
    }
  });
});
