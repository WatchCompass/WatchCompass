// Watch Compass — Prime Video watch-history exporter
// Run from Prime Video's Account & Settings → Watch history page.
(async () => {
  const WAIT_MS = 1000;
  const STABLE_PASSES_TO_FINISH = 10;
  const found = new Map();
  let stablePasses = 0;
  let previousCount = 0;

  const overlay = document.createElement('div');
  overlay.style.cssText = [
    'position:fixed', 'right:20px', 'bottom:20px', 'z-index:2147483647',
    'padding:14px 18px', 'border-radius:12px', 'background:#0f172a',
    'color:#fff', 'font:600 14px system-ui', 'box-shadow:0 10px 35px #0008'
  ].join(';');
  overlay.textContent = 'Watch Compass: starting Prime Video scan…';
  document.body.appendChild(overlay);

  const clean = value => String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/^(watch|play|view|details for|prime video:)\s+/i, '')
    .replace(/\s+(movie details|details|on prime video)$/i, '')
    .trim();

  const reject = title => !title || title.length < 2 || title.length > 180 ||
    /^(play|watch|details|home|store|live tv|categories|my stuff|purchases|rentals|movies|tv shows|prime|prime video|watchlist)$/i.test(title) ||
    /^(included with prime|customers also watched|recommended|top movies)/i.test(title);

  function collect() {
    const links = document.querySelectorAll([
      'a[href*="/detail/"]',
      'a[href*="/gp/video/detail/"]',
      'a[href*="/dp/"]'
    ].join(','));

    for (const link of links) {
      const image = link.querySelector('img');
      const labelledBy = link.getAttribute('aria-labelledby');
      const labelledText = labelledBy
        ? labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ')
        : '';
      const candidates = [
        link.getAttribute('aria-label'),
        link.getAttribute('title'),
        image?.getAttribute('alt'),
        labelledText,
        link.querySelector('h2,h3,[class*="title"],[data-testid*="title"]')?.textContent,
        link.textContent
      ].map(clean).filter(Boolean);

      const title = candidates.find(candidate => !reject(candidate));
      if (!title) continue;

      const url = link.href || '';
      const key = title.toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!found.has(key)) found.set(key, { title, url });
    }
  }

  function downloadCsv() {
    const quote = value => `"${String(value || '').replace(/"/g, '""')}"`;
    const rows = [['Title', 'Service', 'URL'], ...[...found.values()]
      .sort((a, b) => a.title.localeCompare(b.title))
      .map(item => [item.title, 'Prime Video', item.url])];
    const csv = '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `PrimeVideoLibrary-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    const objectUrl = link.href;
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  while (stablePasses < STABLE_PASSES_TO_FINISH) {
    collect();
    overlay.textContent = `Watch Compass: found ${found.size} Prime titles…`;
    if (found.size === previousCount) stablePasses++;
    else stablePasses = 0;
    previousCount = found.size;

    window.scrollBy({ top: Math.max(window.innerHeight * 0.82, 650), behavior: 'smooth' });
    await new Promise(resolve => setTimeout(resolve, WAIT_MS));
  }

  collect();
  if (!found.size) {
    overlay.textContent = 'No titles found. Open Account & Settings → Watch history, then retry.';
    overlay.style.background = '#991b1b';
    return;
  }

  downloadCsv();
  overlay.textContent = `Done — downloaded ${found.size} Prime Video titles.`;
  overlay.style.background = '#166534';
  setTimeout(() => overlay.remove(), 12000);
})();
