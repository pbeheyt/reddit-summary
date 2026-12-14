const PRIVATE_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.ts.net',
];

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = octets;
  if (a === undefined || b === undefined) {
    return false;
  }
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a >= 224) {
    return true;
  }
  return false;
}

function ipv4FromGroups(high: number, low: number): string {
  return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
}

function parseIpv6Groups(rawHost: string): number[] | null {
  const cleaned = rawHost.replace(/^\[|\]$/g, '').split('%')[0]?.toLowerCase() ?? '';
  if (!cleaned) {
    return null;
  }

  let normalized = cleaned;
  const dottedTail = normalized.match(/:(\d+\.\d+\.\d+\.\d+)$/);
  if (dottedTail?.[1]) {
    const parts = dottedTail[1].split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((parts[0]! << 8) | parts[1]!).toString(16);
    const lo = ((parts[2]! << 8) | parts[3]!).toString(16);
    normalized = `${normalized.slice(0, dottedTail.index)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) {
    return null;
  }

  const parsePart = (part: string): number[] | null => {
    if (!part) {
      return [];
    }
    const tokens = part.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) {
        return null;
      }
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  const left = parsePart(halves[0] ?? '');
  const right = halves.length === 2 ? parsePart(halves[1] ?? '') : [];
  if (!left || !right) {
    return null;
  }

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateIpv6(rawHost: string): boolean {
  const groups = parseIpv6Groups(rawHost);
  if (!groups) {
    return true;
  }

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  const allZeroPrefix = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (allZeroPrefix && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }
  if (allZeroPrefix && g5 === 0xffff) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7));
  }
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7));
  }
  if (g0 === 0x2002) {
    return isPrivateIpv4(ipv4FromGroups(g1, g2));
  }
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) {
    return true;
  }
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }
  return false;
}

function isPrivateOrInternalHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host) {
    return true;
  }
  if (host === 'localhost') {
    return true;
  }
  if (host.includes(':')) {
    return isPrivateIpv6(host);
  }
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }
  if (isPrivateIpv4(host)) {
    return true;
  }
  if (!host.includes('.')) {
    return true;
  }
  return PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function parseHttpUrl(rawUrl: string, baseUrl?: string): URL | null {
  const canParse =
    baseUrl !== undefined ? URL.canParse(rawUrl, baseUrl) : URL.canParse(rawUrl);
  if (!canParse) {
    return null;
  }
  const parsed = baseUrl !== undefined ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  return parsed;
}

export function parseSafePublicHttpUrl(rawUrl: string): URL | null {
  const parsed = parseHttpUrl(rawUrl);
  if (
    !parsed ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    isPrivateOrInternalHost(parsed.hostname)
  ) {
    return null;
  }
  return parsed;
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  return parseSafePublicHttpUrl(rawUrl) !== null;
}
