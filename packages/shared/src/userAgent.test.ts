import { describe, expect, it } from 'vitest';
import { describeUserAgent } from './userAgent';

const UA = {
  chromeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  firefoxMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  safariIpad: 'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
  chromeIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsungAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  operaWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0',
  chromeOs: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  headless: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
};

describe('describeUserAgent', () => {
  it.each([
    [UA.chromeWindows, 'Chrome', 'Windows'],
    [UA.edgeWindows, 'Edge', 'Windows'],
    [UA.firefoxLinux, 'Firefox', 'Linux'],
    [UA.firefoxMac, 'Firefox', 'macOS'],
    [UA.safariMac, 'Safari', 'macOS'],
    [UA.safariIphone, 'Safari', 'iPhone'],
    [UA.safariIpad, 'Safari', 'iPad'],
    [UA.chromeIphone, 'Chrome', 'iPhone'],
    [UA.chromeAndroid, 'Chrome', 'Android'],
    [UA.samsungAndroid, 'Samsung Internet', 'Android'],
    [UA.operaWindows, 'Opera', 'Windows'],
    [UA.chromeOs, 'Chrome', 'ChromeOS'],
    [UA.headless, 'Chrome', 'Linux'],
  ])('names the browser and system of %s', (ua, browser, os) => {
    expect(describeUserAgent(ua)).toEqual({ browser, os, label: `${browser} on ${os}` });
  });

  it('names other programs by their name', () => {
    expect(describeUserAgent('curl/8.5.0')).toEqual({ browser: 'curl', os: null, label: 'curl' });
    expect(describeUserAgent('python-requests/2.32.3')).toEqual({ browser: 'python-requests', os: null, label: 'python-requests' });
  });

  it('says so when it can tell only the system', () => {
    expect(describeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) SomethingNew')).toEqual({ browser: null, os: 'Windows', label: 'Unknown browser on Windows' });
  });

  it('falls back to "Unknown device" for an empty or unreadable user agent', () => {
    expect(describeUserAgent('')).toEqual({ browser: null, os: null, label: 'Unknown device' });
    expect(describeUserAgent(undefined)).toEqual({ browser: null, os: null, label: 'Unknown device' });
    expect(describeUserAgent('!!!')).toEqual({ browser: null, os: null, label: 'Unknown device' });
  });
});
