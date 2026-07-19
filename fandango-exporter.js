// Watch Compass — Fandango at Home library exporter
// Run this only while signed in at: https://athome.fandango.com/content/browse/mylibrary
(async () => {
  const WAIT_MS = 900;
  const STABLE_PASSES_TO_FINISH = 8;
  const found = new Map();
  let stablePasses = 0;
  let previousCount = 0;

  const overlay = document.createElement('div');
  overlay.style.cssText = [
    'position:fixed', 'right:20px', 'bottom:20px', 'z-index:2147483647',
    'padding:14px 18px', 'border-radius:12px', 'background:#111827',
    'color:#fff', 'font:600 14px system-ui', 'box-shadow:0 10px 35px #0008'
  ].join(';');
  overlay.textContent = 'Watch Compass: starting…';
  document.body.appendChild(overlay);

  const clean = value => String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/^(watch|play|view|details for|movie details for)\s+/i, '')
    .replace(/\s+(movie details|details)$/i, '')
    .trim();

  const reject = title => !title || title.length < 2 || title.length > 180 ||
    /^(play|watch|details|movies|my library|rent|buy|wishlist|trailer|fandango at home)$/i.test(title);

  function collect() {
    const links = document.querySelectorAll([
      'a[href*="/details/"]',
      'a[href*="/movie/"]',
      'a[href*="/movies/"]',
      '[data-testid*="movie"] a',
      '[class*="movie"] a'
    ].join(','));

    for (const link of links) {
      const image = link.querySelector('img');
      const candidates = [
        link.getAttribute('aria-label'),
        link.getAttribute('title'),
        image?.getAttribute('alt'),
        link.querySelector('[class*="title"]')?.textContent,
        link.textContent
      ].map(clean).filter(Boolean);

      const title = candidates.find(candidate => !reject(candidate));
      if (!title) continue;

      const href = link.href || '';
      const key = title.toLocaleLowerCase();
      if (!found.has(key)) found.set(key, { title, url: href });
    }
  }

  function downloadCsv() {
    const quote = value => `"${String(value || '').replace(/"/g, '""')}"`;
    const rows = [['Title', 'Service', 'URL'], ...[...found.values()]
      .sort((a, b) => a.title.localeCompare(b.title))
      .map(item => [item.title, 'Fandango at Home', item.url])];
    const csv = '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `FandangoLibrary-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  while (stablePasses < STABLE_PASSES_TO_FINISH) {
    collect();
    overlay.textContent = `Watch Compass: found ${found.size} titles…`;

    if (found.size === previousCount) stablePasses++;
    else stablePasses = 0;
    previousCount = found.size;

    window.scrollBy({ top: Math.max(window.innerHeight * 0.82, 650), behavior: 'smooth' });
    await new Promise(resolve => setTimeout(resolve, WAIT_MS));
  }

  collect();
  if (!found.size) {
    overlay.textContent = 'No titles found. Make sure My Library → Movies is visible.';
    overlay.style.background = '#991b1b';
    return;
  }

  downloadCsv();
  overlay.textContent = `Done — downloaded ${found.size} titles.`;
  overlay.style.background = found.size >= 280 ? '#166534' : '#92400e';
  setTimeout(() => overlay.remove(), 12000);
})();
