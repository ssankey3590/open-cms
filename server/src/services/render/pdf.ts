// HTML → PDF, and SVG → PNG (Word needs a bitmap of the context diagram), with
// headless Chromium. Templates are written by users, so pages run with JavaScript
// off and every network request blocked (no SSRF): the HTML from renderHtml() is
// self-contained, with the diagram inline.
import type { Page } from 'puppeteer';
import { closeBrowser, getBrowser } from './browser';
import { escapeHtml, type DocumentIR } from '@opencms/shared';

export { closeBrowser };

async function withPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const page = await (await getBrowser()).newPage();
  try {
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = req.url();
      if (url.startsWith('data:') || url === 'about:blank') void req.continue();
      else void req.abort('blockedbyclient');
    });
    return await fn(page);
  } finally {
    await page.close();
  }
}

// Header/footer: left and right text; {{$page}} becomes the page number.
function band(parts: { left: string; right: string }, font: string): string {
  const cell = (s: string) => escapeHtml(s).replace(/\{\{\s*\$page\s*\}\}/g, '<span class="pageNumber"></span>');
  if (!parts.left && !parts.right) return '<span></span>';
  return `<div style="font-family:${font};font-size:8pt;color:#555;width:100%;padding:0 15mm;display:flex;justify-content:space-between;">` +
    `<span>${cell(parts.left)}</span><span>${cell(parts.right)}</span></div>`;
}

export async function htmlToPdf(html: string, doc: DocumentIR): Promise<Buffer> {
  const font = doc.theme.bodyFont === 'Verdana' ? 'Verdana, sans-serif' : 'Arial, sans-serif';
  const m = doc.page.margins;
  return withPage(async page => {
    await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
    const pdf = await page.pdf({
      format: doc.page.size === 'Letter' ? 'letter' : 'a4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: band(doc.page.header, font),
      footerTemplate: band(doc.page.footer, font),
      margin: { top: `${m.top}mm`, right: `${m.right}mm`, bottom: `${m.bottom}mm`, left: `${m.left}mm` },
      timeout: 60_000,
    });
    return Buffer.from(pdf);
  });
}

export async function svgToPng(svg: string, width: number, height: number): Promise<Buffer> {
  return withPage(async page => {
    await page.setViewport({ width, height, deviceScaleFactor: 2 });
    await page.setContent(`<!DOCTYPE html><html><body style="margin:0">${svg}</body></html>`, { waitUntil: 'load', timeout: 30_000 });
    return Buffer.from(await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height } }));
  });
}