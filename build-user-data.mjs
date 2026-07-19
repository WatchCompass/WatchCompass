import { readFile, writeFile } from 'node:fs/promises';

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) { row.push(field); field = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some(value => value.trim())) rows.push(row);
  const headers = rows.shift().map(value => value.trim().replace(/^\uFEFF/, ''));
  return rows.map(values => Object.fromEntries(headers.map((header, index) => [header, values[index]?.trim() || ''])));
}

const [netflixPath, fandangoPath, primePath, outputPath = 'user-data.js'] = process.argv.slice(2);
if (!netflixPath || !fandangoPath || !primePath) {
  throw new Error('Expected Netflix, Fandango, and Prime CSV paths.');
}

const [netflix, fandango, prime] = await Promise.all([
  readFile(netflixPath, 'utf8').then(parseCsv),
  readFile(fandangoPath, 'utf8').then(parseCsv),
  readFile(primePath, 'utf8').then(parseCsv)
]);

const data = {
  generated: new Date().toISOString(),
  netflix: netflix.map(row => ({ title: row.Title, date: row.Date })).filter(row => row.title && row.date),
  fandango: fandango.map(row => ({ title: row.Title, service: 'Fandango at Home' })).filter(row => row.title),
  prime: prime.map(row => ({ title: row.Title, service: 'Prime Video' })).filter(row => row.title)
};

await writeFile(outputPath, `window.WATCH_COMPASS_DATA = ${JSON.stringify(data)};\n`, 'utf8');
console.log(JSON.stringify({
  netflix: data.netflix.length,
  fandango: data.fandango.length,
  prime: data.prime.length,
  outputPath
}, null, 2));
