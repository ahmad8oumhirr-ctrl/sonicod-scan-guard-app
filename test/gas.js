// Mini Google Apps Script runtime: runs the real Code.gs behind http://127.0.0.1:8099/exec (tests only).
const fs = require('fs'), http = require('http'), vm = require('vm'), crypto = require('crypto');
const CODE = process.argv[2];
const PORT = Number(process.argv[3] || 8099);
const REDIRECT = process.argv[4] === 'redirect'; // like Apps Script: POST → 302 → GET the answer
const echo = {}; let echoN = 0;
const pad = (n, l = 2) => String(n).padStart(l, '0');
function fmt(d, tz, p) {
  d = new Date(d);
  const m = { yyyy: d.getFullYear(), MM: pad(d.getMonth() + 1), dd: pad(d.getDate()), HH: pad(d.getHours()), mm: pad(d.getMinutes()), ss: pad(d.getSeconds()) };
  return p.replace(/yyyy|MM|dd|HH|mm|ss/g, (k) => m[k]);
}
function mkSheet(ss, name) {
  const data = []; // rows of arrays (1-based via helper)
  let maxCols = 26, maxRows = 1000;
  const sh = {
    _data: data, getName: () => name, getParent: () => ss,
    getLastRow() { for (let r = data.length; r > 0; r--) if ((data[r - 1] || []).some((v) => v !== '' && v != null)) return r; return 0; },
    getLastColumn() { let c = 0; for (const row of data) if (row) for (let i = row.length; i > c; i--) if (row[i - 1] !== '' && row[i - 1] != null) { c = i; break; } return c; },
    getMaxColumns: () => maxCols, getMaxRows: () => maxRows,
    insertColumnsAfter(a, n) { maxCols += n; }, insertRowsAfter(a, n) { maxRows += n; },
    insertRowsBefore(r, n) { for (let i = 0; i < n; i++) data.splice(r - 1, 0, []); maxRows += n; },
    deleteRow(r) { data.splice(r - 1, 1); },
    setFrozenRows() {}, setColumnWidth() {}, hideColumns() {}, autoResizeColumns() {}, setColumnWidths() {},
    getRange(r, c, nr, nc) {
      if (typeof r === 'string') throw new Error('A1 not supported: ' + r);
      nr = nr || 1; nc = nc || 1;
      const get = (i, j) => { const row = data[r - 1 + i]; const v = row ? row[c - 1 + j] : undefined; return v === undefined || v === null ? '' : v; };
      const set = (i, j, v) => { while (data.length < r + i) data.push([]); const row = data[r - 1 + i]; while (row.length < c + j) row.push(''); row[c - 1 + j] = v instanceof Date ? new Date(v) : v; };
      const rg = new Proxy({
        getRow: () => r, getColumn: () => c, getLastRow: () => r + nr - 1, getLastColumn: () => c + nc - 1, getNumRows: () => nr, getNumColumns: () => nc,
        getSheet: () => sh, getValue: () => get(0, 0), getDisplayValue: () => String(get(0, 0)),
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => get(i, j))),
        setValue(v) { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) set(i, j, v); return rg; },
        setValues(vs) { if (vs.length !== nr || vs[0].length !== nc) throw new Error(`setValues size ${vs.length}x${vs[0].length} != ${nr}x${nc}`); vs.forEach((row, i) => row.forEach((v, j) => set(i, j, v))); return rg; },
        clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) set(i, j, ''); return rg; },
        insertCheckboxes() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (get(i, j) === '') set(i, j, false); return rg; }
      }, { get(t, k) { if (k in t) return t[k]; return () => rg; } }); // formatting: no-op, chainable
      return rg;
    }
  };
  return sh;
}
function mkSS() {
  const sheets = {}, named = {};
  const ss = {
    _sheets: sheets, getName: () => 'Test SG', getSpreadsheetTimeZone: () => 'Africa/Casablanca',
    getSheetByName: (n) => sheets[n] || null,
    insertSheet(n) { sheets[n] = mkSheet(ss, n); return sheets[n]; },
    getRangeByName: (n) => named[n] || null, setNamedRange(n, rg) { named[n] = rg; }, getSheets: () => Object.values(sheets)
  };
  return ss;
}
const SS = mkSS();
const inst = SS.insertSheet('Installation');
inst.getRange(3, 2).setValue('k'); SS.setNamedRange('CLE_SECRETE', inst.getRange(3, 2));
inst.getRange(16, 2).setValue('sup'); SS.setNamedRange('CLE_SUPERVISEUR', inst.getRange(16, 2));
const hist = SS.insertSheet('Historique');
hist.getRange(1, 1, 1, 11).setValues([['Date', 'Type', 'Tracking', 'Message', 'Livreur', 'Page', 'City', 'Poste', 'URL', 'ID', 'Impressions']]);
const cache = {};
const ctx = {
  SpreadsheetApp: { getActiveSpreadsheet: () => SS, flush() {} },
  PropertiesService: (() => { const P = {}; const o = { getProperty: (k) => (k in P ? P[k] : null), setProperty(k, v) { P[k] = String(v); return o; }, setProperties(m) { for (const k in m) P[k] = String(m[k]); return o; }, deleteProperty(k) { delete P[k]; return o; }, getProperties: () => Object.assign({}, P) }; return { getScriptProperties: () => o, getDocumentProperties: () => o }; })(),
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put(k, v) { cache[k] = String(v); }, remove(k) { delete cache[k]; } }) },
  Utilities: {
    formatDate: fmt, DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (a, s) => [...crypto.createHash('sha256').update(s).digest()].map((b) => (b > 127 ? b - 256 : b))
  },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType() { return this; }, getContent: () => s }) },
  HtmlService: { createHtmlOutput: (s) => { const o = { getContent: () => s }; return new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => o) }); } },
  Logger: { log: console.log }, console, Date, JSON, Math, String, Number, Array, Object, RegExp, isFinite, parseInt, Error
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(CODE, 'utf8'), ctx, { filename: 'Code.gs' });
const fake = { blq: () => { const sh = SS.getSheetByName('Blocages livreur'); return sh ? sh._data : []; }, sheet: (n) => (SS.getSheetByName(n) || { _data: null })._data, cache };
http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') { res.writeHead(204, Object.assign(cors, { 'Access-Control-Allow-Headers': '*' })); return res.end(); }
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => {
    try {
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/fake/sheet') { res.writeHead(200, cors); return res.end(JSON.stringify(fake.sheet(u.searchParams.get('n')), (k, v) => v)); }
      if (u.pathname === '/fake/eval') { res.writeHead(200, cors); return res.end(JSON.stringify(vm.runInContext(b, ctx) ?? null)); }
      if (u.pathname === '/fake/edit') { // simulate onEdit after a manual change: {n, r, c, v}
        const o = JSON.parse(b); const sh = SS.getSheetByName(o.n); const rg = sh.getRange(o.r, o.c); rg.setValue(o.v);
        ctx.onEdit({ range: rg }); res.writeHead(200, cors); return res.end('{"ok":true}');
      }
      if (u.pathname === '/echo') { const t = echo[u.searchParams.get('id')]; res.writeHead(t ? 200 : 404, cors); return res.end(t || 'gone'); }
      if (REDIRECT && req.method === 'POST' && u.pathname === '/exec') {
        const id = 'e' + (++echoN); echo[id] = ctx.doPost({ postData: { contents: b } }).getContent();
        res.writeHead(302, { Location: '/echo?id=' + id }); return res.end();
      }
      const out = req.method === 'POST' ? ctx.doPost({ postData: { contents: b } }) : ctx.doGet({ parameter: Object.fromEntries(u.searchParams) });
      res.writeHead(200, cors); res.end(out.getContent());
    } catch (e) { res.writeHead(500, cors); res.end(JSON.stringify({ ok: false, error: String(e.stack || e) })); }
  });
}).listen(PORT, '0.0.0.0', () => console.log('gas on', PORT));
