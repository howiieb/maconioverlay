export function parseCsv(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  text = text.replace(/^\uFEFF/, '');
  // Spreadsheets in some locales export with semicolons or tabs.
  const head = text.slice(0, text.search(/\r?\n|$/));
  const sep = [',', ';', '\t'].map((c) => [head.split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter((r) => r.some((c) => c.trim()));
}

export const toCsv = (rows) =>
  rows.map((r) => r.map((c) => {
    c = String(c ?? '');
    return /[",;\t\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c;
  }).join(',')).join('\r\n') + '\r\n';
