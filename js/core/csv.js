// HA.csv — RFC 4180 parser (quotes, "" escapes, commas and newlines inside quotes, CRLF, BOM).
//   HA.csv.parseRows(text) -> [[field]]
//   HA.csv.parse(text, {keepEmpty?:false}) -> [{header: value}]   (rows with all fields empty are skipped)
(function () {
  const HA = window.HA = window.HA || {};

  function parseRows(text) {
    if (!text) return [];
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const rows = [];
    let row = [];
    let i = 0;
    const n = text.length;
    while (i < n) {
      let field;
      if (text.charCodeAt(i) === 34) { // quoted
        i++;
        let start = i, parts = null;
        for (;;) {
          const q = text.indexOf('"', i);
          if (q < 0) { // unterminated quote: take the rest
            field = (parts ? parts.join('') : '') + text.slice(start);
            i = n;
            break;
          }
          if (text.charCodeAt(q + 1) === 34) { // escaped quote
            (parts = parts || []).push(text.slice(start, q + 1));
            i = start = q + 2;
            continue;
          }
          field = (parts ? parts.join('') : '') + text.slice(start, q);
          i = q + 1;
          // tolerate junk between closing quote and delimiter
          while (i < n) {
            const c = text.charCodeAt(i);
            if (c === 44 || c === 10 || c === 13) break;
            field += text[i]; i++;
          }
          break;
        }
      } else {
        let j = i;
        while (j < n) {
          const c = text.charCodeAt(j);
          if (c === 44 || c === 10 || c === 13) break;
          j++;
        }
        field = text.slice(i, j);
        i = j;
      }
      row.push(field);
      if (i >= n) { rows.push(row); row = null; break; }
      const c = text.charCodeAt(i);
      if (c === 44) { i++; if (i >= n) { row.push(''); rows.push(row); row = null; } continue; }
      // newline
      if (c === 13 && text.charCodeAt(i + 1) === 10) i += 2; else i++;
      rows.push(row);
      row = [];
      if (i >= n) { row = null; }
    }
    if (row && row.length) rows.push(row);
    return rows;
  }

  function parse(text, opts) {
    const keepEmpty = opts && opts.keepEmpty;
    const rows = parseRows(text);
    if (!rows.length) return [];
    const header = rows[0].map((h) => h.trim());
    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const cells = rows[r];
      let any = false;
      for (let k = 0; k < cells.length; k++) if (cells[k] !== '') { any = true; break; }
      if (!any && !keepEmpty) continue;
      const o = {};
      for (let k = 0; k < header.length; k++) o[header[k]] = cells[k] === undefined ? '' : cells[k];
      out.push(o);
    }
    return out;
  }

  HA.csv = { parse, parseRows };
})();
