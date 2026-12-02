const DUBLIN_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Dublin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function formatInDublin(epochMs: number): string {
  const parts = DUBLIN_FORMATTER.formatToParts(new Date(epochMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}:${map.second}`;
}

/**
 * Converts a naive timestamp string ("YYYY-MM-DD HH:mm:ss") in Europe/Dublin
 * to a UTC ISO-8601 string, accounting for GMT (UTC+0) and IST (UTC+1) DST transitions.
 */
export function dublinLocalToUtcIso(localStr: string): string {
  const trimmed = localStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid datetime format: "${localStr}"`);
  }
  const [, y, m, d, hh, mm, ss] = match;
  const targetStr = `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
  const approxUtcMs = Date.UTC(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm),
    Number(ss),
  );

  // Check UTC+0 and UTC+1 (Europe/Dublin offsets)
  for (const offsetHours of [0, 1]) {
    const candidateMs = approxUtcMs - offsetHours * 3600_000;
    if (formatInDublin(candidateMs) === targetStr) {
      return new Date(candidateMs).toISOString();
    }
  }
  return new Date(approxUtcMs).toISOString();
}

export function unixToUtcIso(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    throw new Error(`Invalid unix timestamp: ${unixSeconds}`);
  }
  return new Date(unixSeconds * 1000).toISOString();
}

export function unixToUtcDate(unixSeconds: number): string {
  return unixToUtcIso(unixSeconds).slice(0, 10);
}

export function addUtcDays(yyyyMmDd: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd);
  if (!match) throw new Error(`Invalid YYYY-MM-DD date: "${yyyyMmDd}"`);
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  return new Date(ms).toISOString().slice(0, 10);
}

export function parseDdMmYyyy(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid DD/MM/YYYY date: "${raw}"`);
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: "${raw}"`);
  }
  return dt.toISOString().slice(0, 10);
}


/**
 * Bank value dates. The supplied export uses DD/MM/YYYY (an Irish bank), but other exports use
 * ISO dates or other separators. Day-first is assumed for any non-ISO format, matching the bank's
 * locale; ISO (YYYY-MM-DD) is unambiguous.
 */
export function parseSettlementDate(raw: string): string {
  const trimmed = raw.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(trimmed);
  const dayFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(trimmed);
  let year: number;
  let month: number;
  let day: number;
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (dayFirst) {
    day = Number(dayFirst[1]);
    month = Number(dayFirst[2]);
    year = Number(dayFirst[3]);
  } else {
    throw new Error(`Unrecognised date: "${raw}" (expected DD/MM/YYYY or YYYY-MM-DD)`);
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    throw new Error(`Invalid calendar date: "${raw}"`);
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Order timestamps. Naive timestamps are the application database's local time (Europe/Dublin);
 * timestamps that carry an explicit zone ("Z" or "+01:00") are taken as-is.
 */
export function orderTimestampToUtcIso(raw: string): string {
  const trimmed = raw.trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed) && /^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    if (Number.isNaN(ms)) throw new Error(`Invalid datetime: "${raw}"`);
    return new Date(ms).toISOString();
  }
  let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(trimmed);
  if (m) {
    return dublinLocalToUtcIso(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] ?? '00'}`);
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (m) {
    const pad = (s: string | undefined) => (s ?? '').padStart(2, '0');
    return dublinLocalToUtcIso(`${m[3]}-${pad(m[2])}-${pad(m[1])} ${pad(m[4])}:${m[5]}:${m[6] ?? '00'}`);
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (m) return dublinLocalToUtcIso(`${m[1]}-${m[2]}-${m[3]} 00:00:00`);
  throw new Error(`Invalid datetime format: "${raw}" (expected YYYY-MM-DD HH:mm:ss)`);
}
