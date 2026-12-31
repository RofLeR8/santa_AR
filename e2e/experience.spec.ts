import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = resolve('e2e/screenshots');
mkdirSync(SHOTS, { recursive: true });

/** Short, deterministic phase durations injected through the app's test hook. */
const SHORT_TIMINGS = {
  beardMs: 1900,
  giftsMs: 1400,
  snowMs: 1000,
  lookMs: 1100,
  startledMs: 900,
  castMs: 2600,
};

/** Horizontal drag across the canvas to pan the fallback/demo camera. */
async function dragLook(page: Page, fromX: number, toX: number): Promise<void> {
  await page.mouse.move(fromX, 420);
  await page.mouse.down();
  await page.mouse.move(toX, 420, { steps: 8 });
  await page.mouse.up();
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: resolve(SHOTS, name) });
}

async function useTimings(page: Page, timings: typeof SHORT_TIMINGS = SHORT_TIMINGS): Promise<void> {
  await page.addInitScript((value) => {
    window.__SANTA_AR_TIMINGS__ = value;
  }, timings);
}

/** Runs the shared placement → observation → finale flow from the scanning hint. */
async function playRound(page: Page, prefix: string, captureScreenshots: boolean): Promise<void> {
  const scanHint = page.getByTestId('scan-hint');
  await expect(scanHint).toBeVisible();
  // The default virtual pitch always produces a valid floor hit at ~4.9 m.
  await expect(scanHint).toContainText('Коснись экрана, чтобы поставить Деда Мороза');
  if (captureScreenshots) {
    await page.waitForTimeout(400);
    await shot(page, `${prefix}-scan.png`);
  }

  const canvas = page.locator('.ar-canvas');
  await canvas.click({ position: { x: 195, y: 420 } });

  const tuning = page.getByTestId('tuning-panel');
  await expect(tuning).toBeVisible();
  await expect(page.locator('.experience')).toHaveAttribute('data-phase', 'tuning');
  await expect(page.getByRole('heading', { name: 'Дед Мороз на месте' })).toBeVisible();

  const heightValue = page.getByTestId('height-value');
  await expect(heightValue).toHaveText('1,80 м');

  // Height controls are clamped to the physical 1.70–1.90 m range.
  await page.getByTestId('height-plus').click();
  await expect(heightValue).toHaveText('1,85 м');
  await page.getByTestId('height-plus').click();
  await expect(heightValue).toHaveText('1,90 м');
  await expect(page.getByTestId('height-plus')).toBeDisabled();
  await page.getByTestId('height-minus').click();
  await page.getByTestId('height-minus').click();
  await page.getByTestId('height-minus').click();
  await page.getByTestId('height-minus').click();
  await expect(heightValue).toHaveText('1,70 м');
  await expect(page.getByTestId('height-minus')).toBeDisabled();
  await page.getByTestId('height-plus').click();
  await expect(heightValue).toHaveText('1,75 м');

  // Rotation controls stay available and never throw.
  await page.getByTestId('rotate-left').click();
  await page.getByTestId('rotate-right').click();
  await page.getByTestId('rotate-right').click();

  if (captureScreenshots) {
    await page.waitForTimeout(700);
    await shot(page, `${prefix}-tuning.png`);
  }

  // Reposition mode: the tip is shown until the user taps a new floor spot.
  await page.getByTestId('move-toggle').click();
  const moveTip = page.getByTestId('move-tip');
  await expect(moveTip).toBeVisible();
  await expect(moveTip).toContainText('Коснись пола в новом месте');
  await expect(page.getByTestId('move-toggle')).toHaveAttribute('aria-pressed', 'true');
  if (captureScreenshots) {
    await page.waitForTimeout(300);
    await shot(page, `${prefix}-move.png`);
  }
  await canvas.click({ position: { x: 195, y: 300 } });
  await expect(moveTip).toBeHidden();
  await expect(page.getByTestId('move-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(tuning).toBeVisible();
  await expect(heightValue).toHaveText('1,75 м');

  // Observation game rule: Santa keeps doing his activities while the camera
  // is not in his field of view and never vanishes on a timer.
  await page.getByTestId('start-observation').click();
  const hud = page.getByTestId('observation-hud');
  await expect(hud).toBeVisible();
  const activity = page.getByTestId('observation-activity');
  await expect(activity).toHaveAttribute('data-activity', 'beard');
  await expect(activity).toContainText('Задумчиво почёсывает бороду');
  await expect(activity).toContainText('Дед Мороз занят');
  if (captureScreenshots) {
    await page.waitForTimeout(900);
    await shot(page, `${prefix}-observe.png`);
  }

  // Pan the camera away before his first glance so he cannot see it.
  await dragLook(page, 330, 60);
  const experience = page.locator('.experience');

  // His glance sweeps the room, but the camera is outside his cone of view.
  await expect(activity).toHaveAttribute('data-activity', 'look', { timeout: 10_000 });
  await expect(activity).toContainText('Осматривает комнату');
  await expect(activity).toContainText('Тише! Он поднял взгляд — не попадись ему на глаза.');
  if (captureScreenshots) {
    await shot(page, `${prefix}-observe-look.png`);
  }

  // He moves on to laying out gifts, still completely unaware of the viewer.
  await expect(activity).toHaveAttribute('data-activity', 'gifts', { timeout: 10_000 });
  await expect(activity).toContainText('Достаёт подарки из мешка');
  await page.waitForTimeout(450);
  await expect(experience).toHaveAttribute('data-phase', 'observing');
  await expect(page.getByTestId('noticed-caption')).toHaveCount(0);

  // Aim the camera back at Santa while he is busy with the gifts: he still
  // does not notice until his next look-up beat.
  await dragLook(page, 60, 330);
  await page.waitForTimeout(350);
  await expect(experience).toHaveAttribute('data-phase', 'observing');

  // Startled beat.
  const noticed = page.getByTestId('noticed-caption');
  await expect(noticed).toBeVisible({ timeout: 25_000 });
  await expect(noticed).toContainText('Он тебя заметил!');
  await expect(page.locator('.experience')).toHaveAttribute('data-phase', 'noticed');
  if (captureScreenshots) {
    await page.waitForTimeout(260);
    await shot(page, `${prefix}-noticed.png`);
  }

  // Snow-vortex spell: he notices the camera, conjures a vortex and vanishes in it.
  const casting = page.getByTestId('casting-caption');
  await expect(casting).toBeVisible({ timeout: 20_000 });
  await expect(casting).toContainText('Он щёлкает пальцами — снежный вихрь закручивается!');
  await expect(casting).toContainText('Смотри — он вот-вот растворится в нём!');
  await expect(page.locator('.experience')).toHaveAttribute('data-phase', 'casting');
  if (captureScreenshots) {
    // Mid-spell: the vortex column is built up and Santa is already levitating.
    await page.waitForTimeout(1900);
    await shot(page, `${prefix}-casting.png`);
  }

  // Finale.
  const finale = page.getByTestId('finale');
  await expect(finale).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('heading', { name: 'Снежное волшебство!' })).toBeVisible();
  await expect(finale).toContainText('растворился в снежном вихре');
  await expect(page.getByTestId('restart')).toBeVisible();
  await expect(page.getByTestId('share')).toBeVisible();
  await expect(page.getByTestId('to-home')).toBeVisible();
  if (captureScreenshots) {
    await page.waitForTimeout(700);
    await shot(page, `${prefix}-finale.png`);
  }
}

test.describe('Santa AR Experience', () => {
  test('landing page shows the Russian hero copy and routes both ways', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page).toHaveTitle(/Santa AR Experience/);

    // Required hero copy.
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Он уже');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('совсем рядом');
    await expect(
      page.getByText('Говорят, сегодня ночью он заглянет к тебе в гости...'),
    ).toBeVisible();
    const cta = page.getByRole('button', { name: 'Поймать Деда Мороза' });
    await expect(cta).toBeVisible();
    await expect(page.getByRole('button', { name: /Посмотреть демо/ })).toBeVisible();

    // Hero cutout is a local asset and actually decodes.
    const hero = page.locator('.home__hero-img');
    await expect(hero).toHaveAttribute('src', '/images/santa-hero.webp');
    await expect.poll(async () => hero.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

    // Web fonts (Cyrillic subsets) are applied to the title.
    await expect
      .poll(async () => page.evaluate(async () => {
        await document.fonts.ready;
        return document.fonts.check('600 48px "Cormorant Garamond"', 'Он уже');
      }))
      .toBe(true);

    await page.waitForTimeout(700);
    await shot(page, '01-home.png');

    // CTA → camera experience (fake media device is auto-granted in tests).
    await cta.click();
    await expect(page).toHaveURL(/\/experience$/);
    const intro = page.getByTestId('intro-overlay');
    await expect(intro).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Дед Мороз где-то рядом' })).toBeVisible();
    await expect(intro).toContainText('Найди свободное место в комнате и наведи туда камеру');
    await expect(intro).toContainText('Коснись экрана — и он появится');
    await expect(page.locator('.topbar__pill')).toContainText(/камера/i);
    // Camera preview layer is live behind the transparent WebGL canvas.
    await expect
      .poll(async () => page.locator('video.ar-video').evaluate((video: HTMLVideoElement) => video.videoWidth))
      .toBeGreaterThan(0);
    await page.waitForTimeout(500);
    await shot(page, '02-camera-intro.png');

    // Topbar back button returns to the landing page via history.
    await page.locator('.topbar').getByRole('button', { name: 'На главную' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('совсем рядом');

    // Demo link uses the same history-based back navigation.
    await page.getByRole('button', { name: /Посмотреть демо/ }).click();
    await expect(page).toHaveURL(/\/experience\?mode=demo$/);
    await expect(page.getByTestId('intro-overlay')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.topbar__pill')).toContainText(/демо-режим/i);
    await page.locator('.topbar').getByRole('button', { name: 'На главную' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('intro-overlay')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('demo mode: full cinematic flow from placement to finale', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await useTimings(page);

    // Share fallbacks are stubbed so the test is deterministic on headless Linux.
    await page.addInitScript(() => {
      const state = { copied: [] as string[], shared: null as null | Record<string, unknown> };
      (window as unknown as { __shareTest: typeof state }).__shareTest = state;
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            state.copied.push(text);
          },
        },
        configurable: true,
      });
    });

    await page.goto('/experience?mode=demo');
    // Loading overlay is replaced by onboarding once the model is ready.
    const intro = page.getByTestId('intro-overlay');
    await expect(intro).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.topbar__pill')).toContainText(/демо-режим/i);
    await expect(page.locator('.demo-room')).toBeVisible();
    // Required preparation instruction copy.
    await expect(intro).toContainText('Найди свободное место в комнате и наведи туда камеру');
    await expect(intro).toContainText('Коснись экрана — и он появится');
    await expect(intro).toContainText('растворится в снежном вихре, оставив подарок');
    await page.waitForTimeout(700);
    await shot(page, '03-demo-intro.png');

    await page.getByTestId('intro-begin').click();
    await playRound(page, '04-demo', true);

    // Share: clipboard fallback first…
    const shareTest = () =>
      page.evaluate(() => (window as unknown as {
        __shareTest: { copied: string[]; shared: null | Record<string, unknown> };
      }).__shareTest);

    await page.getByTestId('share').click();
    const toast = page.getByTestId('toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('Ссылка скопирована');
    let state = await shareTest();
    expect(state.copied).toHaveLength(1);
    expect(state.copied[0]).toContain('поймал Деда Мороза');
    expect(state.copied[0]).toContain(`${new URL(page.url()).origin}/`);

    // …then the native Web Share API when the browser provides it.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', {
        value: async (data: Record<string, unknown>) => {
          (window as unknown as { __shareTest: { shared: unknown } }).__shareTest.shared = data;
        },
        configurable: true,
      });
    });
    await page.getByTestId('share').click();
    await expect.poll(async () => (await shareTest()).shared).not.toBeNull();
    state = await shareTest();
    expect(state.shared).toMatchObject({
      title: 'Santa AR Experience',
      url: `${new URL(page.url()).origin}/`,
    });
    expect(String(state.shared?.text)).toContain('поймал Деда Мороза');
    expect(state.copied).toHaveLength(1);

    // "Catch again" resets the world back to floor scanning.
    await page.getByTestId('restart').click();
    await expect(page.getByTestId('scan-hint')).toBeVisible();
    await expect(page.getByTestId('finale')).toHaveCount(0);
    await expect(page.locator('.experience')).toHaveAttribute('data-phase', 'scanning');
    await page.waitForTimeout(300);
    await shot(page, '05-demo-restarted.png');

    // A second round can be placed again; the chosen height is remembered.
    await page.locator('.ar-canvas').click({ position: { x: 195, y: 420 } });
    await expect(page.getByTestId('tuning-panel')).toBeVisible();
    await expect(page.getByTestId('height-value')).toHaveText('1,75 м');

    // Leaving via the topbar replaces the deep link with the landing page.
    await page.locator('.topbar').getByRole('button', { name: 'На главную' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Он уже');

    expect(pageErrors).toEqual([]);
  });

  test('camera fallback: fake camera feed drives the whole experience', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await useTimings(page);

    await page.goto('/experience?mode=fallback');
    const intro = page.getByTestId('intro-overlay');
    await expect(intro).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.topbar__pill')).toContainText(/камера/i);
    await expect(intro).toContainText('Найди свободное место в комнате и наведи туда камеру');

    // Live camera preview underneath a transparent WebGL layer.
    const video = page.locator('video.ar-video');
    await expect(video).toBeVisible();
    await expect
      .poll(async () => video.evaluate((element: HTMLVideoElement) => ({
        width: element.videoWidth,
        paused: element.paused,
      })))
      .toMatchObject({ paused: false });
    await expect
      .poll(async () => video.evaluate((element: HTMLVideoElement) => element.videoWidth))
      .toBeGreaterThan(0);
    const layers = await page.evaluate(() => {
      const host = document.querySelector('.ar-engine-host') as HTMLElement;
      const canvas = document.querySelector('.ar-canvas') as HTMLElement;
      const root = document.querySelector('.experience') as HTMLElement;
      const demo = document.querySelector('.demo-room');
      return {
        hostZ: Number(getComputedStyle(host).zIndex),
        rootZ: Number(getComputedStyle(root).zIndex),
        hostPointerEvents: getComputedStyle(host).pointerEvents,
        canvasPointerEvents: getComputedStyle(canvas).pointerEvents,
        canvasInHost: host.contains(canvas),
        canvasInRoot: root.contains(canvas),
        hasDemoRoom: demo !== null,
      };
    });
    expect(layers).toEqual({
      hostZ: 2,
      rootZ: 10,
      hostPointerEvents: 'none',
      canvasPointerEvents: 'auto',
      canvasInHost: true,
      canvasInRoot: false,
      hasDemoRoom: false,
    });
    await page.waitForTimeout(500);
    await shot(page, '06-camera-intro.png');

    await page.getByTestId('intro-begin').click();
    await playRound(page, '07-camera', true);

    await page.getByTestId('to-home').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('совсем рядом');

    expect(pageErrors).toEqual([]);
  });

  test('denied camera permission shows clear recovery instructions and a demo escape hatch', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.addInitScript(() => {
      const deny = () =>
        Promise.reject(new DOMException('Permission denied by user', 'NotAllowedError'));
      const mediaDevices = navigator.mediaDevices;
      if (mediaDevices) {
        Object.defineProperty(mediaDevices, 'getUserMedia', { value: deny, configurable: true });
      } else {
        Object.defineProperty(navigator, 'mediaDevices', {
          value: { getUserMedia: deny },
          configurable: true,
        });
      }
    });

    await page.goto('/experience?mode=fallback');
    const errorPanel = page.getByTestId('error-panel');
    await expect(errorPanel).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Нужен доступ к камере' })).toBeVisible();
    await expect(errorPanel).toContainText('Без камеры Дед Мороз не увидит твою комнату');
    await expect(errorPanel).toContainText('Нажми на значок замка или камеры рядом с адресной строкой');
    await expect(errorPanel).toContainText('На iPhone: «Настройки» → Safari → Камера → «Разрешить»');
    await expect(page.getByTestId('retry')).toBeVisible();
    // The topbar and intro are hidden while an error is on screen.
    await expect(page.locator('.topbar')).toHaveCount(0);
    await expect(page.getByTestId('intro-overlay')).toHaveCount(0);
    // No camera stream should be left playing.
    await expect
      .poll(async () => page.locator('video.ar-video').evaluate((video: HTMLVideoElement) => ({
        src: video.srcObject === null,
        paused: video.paused,
      })))
      .toEqual({ src: true, paused: true });
    await page.waitForTimeout(500);
    await shot(page, '08-camera-denied.png');

    // Retry reloads and hits the same deterministic denial again.
    await page.getByTestId('retry').click();
    await expect(errorPanel).toBeVisible({ timeout: 60_000 });

    // The demo escape hatch opens the illustrated experience instead.
    await page.getByTestId('error-demo').click();
    await expect(page).toHaveURL(/\/experience\?mode=demo$/);
    await expect(page.getByTestId('intro-overlay')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.topbar__pill')).toContainText(/демо-режим/i);

    // Deep-linked exit replaces the URL with the landing page.
    await page.locator('.topbar').getByRole('button', { name: 'На главную' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('совсем рядом');

    expect(pageErrors).toEqual([]);
  });

  test('static shell assets are served', async ({ request }) => {
    for (const asset of [
      '/manifest.webmanifest',
      '/robots.txt',
      '/icons/favicon.svg',
      '/icons/apple-touch-icon.png',
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/icon-maskable-512.png',
      '/images/santa-hero.webp',
      '/models/santa.glb',
      '/og-image.jpg',
    ]) {
      const response = await request.get(asset);
      expect(response.status(), asset).toBe(200);
      expect((await response.body()).byteLength, asset).toBeGreaterThan(100);
    }
    // SPA deep-link serves the app shell.
    const deepLink = await request.get('/experience?mode=demo');
    expect(deepLink.status()).toBe(200);
    expect(await deepLink.text()).toContain('<div id="root"></div>');
    // Sanity: screenshot directory exists for inspection.
    expect(existsSync(SHOTS)).toBe(true);
  });
});
