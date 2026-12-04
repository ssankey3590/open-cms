// The one headless Chromium the server renders with (PDFs, diagrams), started on first use.
import puppeteer, { type Browser } from 'puppeteer';

let browser: Promise<Browser> | null = null;

export function getBrowser(): Promise<Browser> {
  browser ??= puppeteer.launch({
    // The image installs Chromium (PUPPETEER_EXECUTABLE_PATH); elsewhere use Puppeteer's
    // headless shell (`npx puppeteer browsers install chrome-headless-shell`).
    headless: process.env.PUPPETEER_EXECUTABLE_PATH ? true : 'shell',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  }).then(b => {
    b.on('disconnected', () => { browser = null; });
    return b;
  }, err => {
    browser = null;
    throw err;
  });
  return browser;
}

export async function closeBrowser() {
  const b = browser;
  browser = null;
  await (await b?.catch(() => null))?.close();
}
