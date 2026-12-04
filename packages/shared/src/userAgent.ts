// A readable name for the browser and system in a User-Agent header, for the list of
// places someone is signed in ("Chrome on Windows"). Best effort: browsers can send anything.

export interface UserAgentInfo {
  browser: string | null;
  os: string | null;
  label: string;
}

// Order matters: most browsers also name the ones they're built on (Edge says Chrome and
// Safari, Chrome says Safari).
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\b(?:OPR|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\//, 'Firefox'],
  [/\b(?:HeadlessChrome|Chrome|Chromium|CriOS)\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
  [/\bLinux\b/, 'Linux'],
];

export function describeUserAgent(userAgent: string | null | undefined): UserAgentInfo {
  const ua = userAgent ?? '';
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? null;
  // Programs other than browsers (curl/8.5.0, python-requests/2.32): their own name.
  const program = !/^Mozilla\//.test(ua) ? ua.match(/^([A-Za-z][\w.-]*)\//)?.[1] ?? null : null;
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? program;
  const label = browser && os ? `${browser} on ${os}` : browser ?? (os ? `Unknown browser on ${os}` : 'Unknown device');
  return { browser, os, label };
}
