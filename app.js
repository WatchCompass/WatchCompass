const fileInput = document.querySelector('#fileInput');
const dropZone = document.querySelector('#dropZone');
const importPanel = document.querySelector('#importPanel');
const dashboard = document.querySelector('#dashboard');
const importError = document.querySelector('#importError');

let currentAnalysis;
let recommendationIndex = 0;
let ownedLibrary = [];
let primeWatchHistory = [];
const ownedByService = { fandango: [] };
function readSessionValue(key) {
  try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
}
function writeSessionValue(key, value) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch { /* Some file:// browser modes disable session storage. */ }
}
let tmdbToken = readSessionValue('watchCompassTmdbToken');
let tmdbSearchTimer;
let tmdbSearchRequest = 0;

function parseCsvMatrix(text) {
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
  return { headers, rows };
}

function parseCsv(text) {
  const { headers, rows } = parseCsvMatrix(text);
  const titleIndex = headers.findIndex(header => header.toLowerCase() === 'title');
  const dateIndex = headers.findIndex(header => header.toLowerCase() === 'date');
  if (titleIndex < 0 || dateIndex < 0) throw new Error('This does not look like a Netflix viewing-history CSV. Expected Title and Date columns.');
  return rows.map(values => ({ title: values[titleIndex]?.trim(), date: parseNetflixDate(values[dateIndex]) }))
    .filter(item => item.title && item.date && !Number.isNaN(item.date.valueOf()));
}

function parseOwnedLibraryCsv(text, expectedService) {
  const { headers, rows } = parseCsvMatrix(text);
  const titleIndex = headers.findIndex(header => header.toLowerCase() === 'title');
  const serviceIndex = headers.findIndex(header => header.toLowerCase() === 'service');
  const urlIndex = headers.findIndex(header => header.toLowerCase() === 'url');
  if (titleIndex < 0 || serviceIndex < 0) throw new Error('Expected a library CSV with Title and Service columns.');
  const titles = rows.map(values => ({
    title: values[titleIndex]?.trim(),
    service: values[serviceIndex]?.trim(),
    url: urlIndex >= 0 ? values[urlIndex]?.trim() : ''
  })).filter(item => item.title && expectedService.test(item.service));
  return [...new Map(titles.map(item => [normalizeTitle(item.title), item])).values()];
}

function normalizeTitle(title) {
  return String(title || '').toLocaleLowerCase()
    .replace(/\(\d{4}\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isGenericEpisodeLabel(title) {
  return /^[\s:;,.–—-]*(?:episode|chapter|part)\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i
    .test(String(title || '').trim());
}

function buildSearchIndex() {
  const index = new Map();
  const add = (title, source) => {
    const displayTitle = String(title || '').trim();
    const key = normalizeTitle(displayTitle);
    if (!key) return;
    if (!index.has(key)) index.set(key, { title: displayTitle, key, netflix: false, prime: false, owned: false });
    const entry = index.get(key);
    entry[source] = true;
    if (displayTitle.length < entry.title.length) entry.title = displayTitle;
  };

  for (const item of currentAnalysis?.items || []) add(baseSeries(item.title) || item.title, 'netflix');
  for (const item of primeWatchHistory) add(item.title, 'prime');
  for (const item of ownedLibrary) add(item.title, 'owned');
  return [...index.values()];
}

function searchLibrary(query) {
  clearTimeout(tmdbSearchTimer);
  const requestId = ++tmdbSearchRequest;
  const normalized = normalizeTitle(query);
  const results = document.querySelector('#searchResults');
  if (!normalized) {
    results.innerHTML = '<p class="search-empty">Start typing a title to search Netflix, Prime Video, and Fandango.</p>';
    document.querySelector('#searchSummary').textContent = `${(currentAnalysis?.items.length || 0) + primeWatchHistory.length + ownedLibrary.length} records ready`;
    return;
  }

  const terms = normalized.split(/\s+/);
  const matches = buildSearchIndex()
    .filter(item => terms.every(term => item.key.includes(term)))
    .sort((a, b) => {
      const aStarts = a.key.startsWith(normalized) ? 0 : 1;
      const bStarts = b.key.startsWith(normalized) ? 0 : 1;
      return aStarts - bStarts || a.key.length - b.key.length || a.title.localeCompare(b.title);
    })
    .slice(0, 30);

  document.querySelector('#searchSummary').textContent = matches.length ? `${matches.length}${matches.length === 30 ? '+' : ''} matches` : 'No matches';
  results.innerHTML = matches.length ? matches.map(item => `
    <div class="search-result">
      <strong>${escapeHtml(item.title)}</strong>
      <div class="result-badges">
        ${item.owned ? '<span class="result-badge owned">Owned · Fandango</span>' : ''}
        ${item.netflix ? '<span class="result-badge netflix">Watched · Netflix</span>' : ''}
        ${item.prime ? '<span class="result-badge prime">Watched · Prime</span>' : ''}
      </div>
    </div>`).join('') : '<p class="search-empty">No matching title appears in your loaded history or owned library.</p>';

  if (tmdbToken && normalized.length >= 2) {
    tmdbSearchTimer = setTimeout(() => appendTmdbSearch(query, matches, requestId), 350);
  }
}

async function appendTmdbSearch(query, localMatches, requestId) {
  const results = document.querySelector('#searchResults');
  const loading = document.createElement('p');
  loading.className = 'search-empty tmdb-search-loading';
  loading.textContent = 'Checking TMDB for additional movies…';
  results.appendChild(loading);
  try {
    const response = await tmdbFetch('/search/movie', {
      query, language: 'en-US', region: 'US', include_adult: 'false', page: 1
    });
    if (requestId !== tmdbSearchRequest) return;
    loading.remove();
    const localIndex = new Map(buildSearchIndex().map(item => [item.key, item]));
    const alreadyRendered = new Set(localMatches.map(item => item.key));
    const movies = (response.results || [])
      .filter(movie => movie.title && !alreadyRendered.has(normalizeTitle(movie.title)))
      .filter((movie, index, all) => all.findIndex(other => other.id === movie.id) === index)
      .slice(0, Math.max(0, 20 - localMatches.length));

    if (!localMatches.length) results.innerHTML = '';
    for (const movie of movies) {
      const known = localIndex.get(normalizeTitle(movie.title));
      const year = movie.release_date?.slice(0, 4) || '';
      results.insertAdjacentHTML('beforeend', `
        <div class="search-result">
          <div class="search-title-line"><strong>${escapeHtml(movie.title)}</strong>${year ? `<small>${year}</small>` : ''}</div>
          <div class="result-badges">
            ${known?.owned ? '<span class="result-badge owned">Owned · Fandango</span>' : ''}
            ${known?.netflix ? '<span class="result-badge netflix">Watched · Netflix</span>' : ''}
            ${known?.prime ? '<span class="result-badge prime">Watched · Prime</span>' : ''}
            ${!known ? '<span class="result-badge unseen">Not watched</span>' : ''}
            <span class="result-badge tmdb">TMDB</span>
          </div>
        </div>`);
    }

    const total = localMatches.length + movies.length;
    document.querySelector('#searchSummary').textContent = total ? `${total}${total >= 20 ? '+' : ''} matches` : 'No matches';
    if (!total) results.innerHTML = '<p class="search-empty">No matching title was found locally or on TMDB.</p>';
  } catch (error) {
    if (requestId !== tmdbSearchRequest) return;
    loading.textContent = `TMDB search unavailable: ${error.message}`;
  }
}

async function searchByGenre() {
  const genreId = document.querySelector('#searchGenreFilter').value;
  const results = document.querySelector('#searchResults');
  if (!tmdbToken) {
    results.innerHTML = '<p class="error">Connect TMDB in the Unseen movie discovery section first.</p>';
    return;
  }
  if (!genreId) {
    results.innerHTML = '<p class="search-empty">Choose a genre first.</p>';
    return;
  }

  clearTimeout(tmdbSearchTimer);
  ++tmdbSearchRequest;
  document.querySelector('#librarySearch').value = '';
  results.innerHTML = '<p class="search-empty">Searching the TMDB genre catalog…</p>';
  document.querySelector('#searchSummary').textContent = 'Searching…';
  try {
    const pages = await Promise.all([1, 2].map(page => tmdbFetch('/discover/movie', {
      language: 'en-US', region: 'US', include_adult: 'false', include_video: 'false',
      with_genres: genreId, sort_by: 'popularity.desc', 'vote_count.gte': '50', page
    })));
    const movies = pages.flatMap(page => page.results || [])
      .filter((movie, index, all) => movie.title && all.findIndex(other => other.id === movie.id) === index)
      .slice(0, 30);
    renderGenreSearchResults(movies);
  } catch (error) {
    results.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
    document.querySelector('#searchSummary').textContent = 'Search failed';
  }
}

function renderGenreSearchResults(movies) {
  const localIndex = new Map(buildSearchIndex().map(item => [item.key, item]));
  const results = document.querySelector('#searchResults');
  results.innerHTML = movies.map(movie => {
    const known = localIndex.get(normalizeTitle(movie.title));
    const year = movie.release_date?.slice(0, 4) || '';
    return `<div class="search-result">
      <div class="search-title-line"><strong>${escapeHtml(movie.title)}</strong>${year ? `<small>${year}</small>` : ''}</div>
      <div class="result-badges">
        ${known?.owned ? '<span class="result-badge owned">Owned · Fandango</span>' : ''}
        ${known?.netflix ? '<span class="result-badge netflix">Watched · Netflix</span>' : ''}
        ${known?.prime ? '<span class="result-badge prime">Watched · Prime</span>' : ''}
        ${!known ? '<span class="result-badge unseen">Not watched</span>' : ''}
        <span class="result-badge tmdb">TMDB</span>
      </div>
    </div>`;
  }).join('') || '<p class="search-empty">No movies were found for that genre.</p>';
  document.querySelector('#searchSummary').textContent = movies.length ? `${movies.length}${movies.length === 30 ? '+' : ''} genre matches` : 'No matches';
}

async function tmdbFetch(path, params = {}) {
  if (!tmdbToken) throw new Error('Enter your TMDB API Read Access Token first.');
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== '' && value !== undefined && value !== null) url.searchParams.set(key, value);
  });
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${tmdbToken}`, accept: 'application/json' }
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('TMDB rejected that token. Use the API Read Access Token, not your account password.');
    throw new Error(`TMDB request failed (${response.status}).`);
  }
  return response.json();
}

async function connectTmdb() {
  const error = document.querySelector('#tmdbError');
  error.textContent = '';
  const entered = document.querySelector('#tmdbToken').value.trim();
  if (entered) tmdbToken = entered.replace(/^Bearer\s+/i, '');
  try {
    const genres = await tmdbFetch('/genre/movie/list', { language: 'en-US' });
    writeSessionValue('watchCompassTmdbToken', tmdbToken);
    const select = document.querySelector('#genreFilter');
    const genreOptions = genres.genres
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(genre => `<option value="${genre.id}">${escapeHtml(genre.name)}</option>`).join('');
    select.innerHTML = '<option value="">Any genre</option>' + genreOptions;
    document.querySelector('#searchGenreFilter').innerHTML = '<option value="">Choose a genre</option>' + genreOptions;
    document.querySelector('#tmdbSetup').hidden = true;
    document.querySelector('#recommendationControls').hidden = false;
    document.querySelector('#tmdbStatus').textContent = 'TMDB connected';
    findRecommendations();
  } catch (caught) {
    tmdbToken = '';
    writeSessionValue('watchCompassTmdbToken', '');
    error.textContent = caught.message;
  }
}

async function findRecommendations() {
  const container = document.querySelector('#movieRecommendations');
  const button = document.querySelector('#findRecommendations');
  container.innerHTML = '<p class="search-empty">Searching TMDB and removing movies already in your records…</p>';
  button.disabled = true;
  try {
    const baseParams = {
      language: 'en-US', region: 'US', include_adult: 'false', include_video: 'false',
      sort_by: 'vote_average.desc', 'vote_count.gte': '250',
      'vote_average.gte': document.querySelector('#ratingFilter').value,
      'primary_release_date.gte': document.querySelector('#yearFilter').value ? `${document.querySelector('#yearFilter').value}-01-01` : '',
      with_genres: document.querySelector('#genreFilter').value
    };
    const pages = await Promise.all([1, 2, 3, 4, 5].map(page => tmdbFetch('/discover/movie', { ...baseParams, page })));
    const known = new Set(buildSearchIndex().map(item => item.key));
    const unseen = pages.flatMap(page => page.results || [])
      .filter(movie => movie.title && !known.has(normalizeTitle(movie.title)))
      .filter((movie, index, all) => all.findIndex(other => other.id === movie.id) === index)
      .sort((a, b) => (b.vote_average * Math.log10(b.vote_count + 1)) - (a.vote_average * Math.log10(a.vote_count + 1)))
      .slice(0, 20);
    renderMovieRecommendations(unseen);
  } catch (error) {
    container.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  } finally {
    button.disabled = false;
  }
}

function selectRecommendationSeeds() {
  const movies = new Map();
  for (const item of currentAnalysis?.sorted || []) {
    if (baseSeries(item.title) || isGenericEpisodeLabel(item.title)) continue;
    const key = normalizeTitle(item.title);
    if (!key) continue;
    if (!movies.has(key)) movies.set(key, { title: item.title, count: 0, latest: item.date });
    const movie = movies.get(key);
    movie.count++;
    if (item.date > movie.latest) movie.latest = item.date;
  }

  const repeated = [...movies.values()]
    .filter(movie => movie.count > 1)
    .sort((a, b) => b.count - a.count || b.latest - a.latest);
  const recent = [...movies.values()].sort((a, b) => b.latest - a.latest);
  const selected = [];
  const seen = new Set();
  for (const movie of [...repeated.slice(0, 5), ...recent]) {
    const key = normalizeTitle(movie.title);
    if (seen.has(key)) continue;
    selected.push(movie);
    seen.add(key);
    if (selected.length === 8) break;
  }
  return selected;
}

async function findPersonalizedRecommendations() {
  const container = document.querySelector('#movieRecommendations');
  const button = document.querySelector('#personalizedRecommendations');
  const note = document.querySelector('#personalizationNote');
  const seeds = selectRecommendationSeeds();
  if (!seeds.length) {
    container.innerHTML = '<p class="search-empty">No standalone seed movies could be identified in the Netflix history.</p>';
    return;
  }

  button.disabled = true;
  note.hidden = false;
  note.textContent = `Finding connections from: ${seeds.map(seed => seed.title).join(' · ')}`;
  container.innerHTML = '<p class="search-empty">Matching your watched movies and combining personalized recommendations…</p>';
  try {
    const matchedSeeds = (await Promise.all(seeds.map(async seed => {
      try {
        const result = await tmdbFetch('/search/movie', { query: seed.title, language: 'en-US', region: 'US', include_adult: 'false' });
        const exact = result.results?.find(movie => normalizeTitle(movie.title) === normalizeTitle(seed.title));
        const match = exact || result.results?.[0];
        return match ? { ...seed, tmdbId: match.id } : null;
      } catch { return null; }
    }))).filter(Boolean);

    if (!matchedSeeds.length) throw new Error('TMDB could not match the seed movies from your history.');
    const recommendationSets = await Promise.all(matchedSeeds.map(async seed => {
      try {
        const response = await tmdbFetch(`/movie/${seed.tmdbId}/recommendations`, { language: 'en-US', page: 1 });
        return { seed, movies: response.results || [] };
      } catch { return { seed, movies: [] }; }
    }));

    const known = new Set(buildSearchIndex().map(item => item.key));
    const candidates = new Map();
    for (const { seed, movies: recommendations } of recommendationSets) {
      const seedWeight = 1 + Math.log2(seed.count + 1);
      for (const movie of recommendations) {
        if (!movie.title || movie.adult || known.has(normalizeTitle(movie.title)) || movie.vote_count < 25) continue;
        if (!candidates.has(movie.id)) candidates.set(movie.id, { ...movie, score: 0, basedOn: new Set() });
        const candidate = candidates.get(movie.id);
        candidate.score += seedWeight * (0.5 + movie.vote_average / 10) * Math.log10(movie.vote_count + 10);
        candidate.basedOn.add(seed.title);
      }
    }

    const ranked = [...candidates.values()]
      .sort((a, b) => b.basedOn.size - a.basedOn.size || b.score - a.score)
      .slice(0, 20)
      .map(movie => ({ ...movie, basedOn: [...movie.basedOn].slice(0, 3) }));
    renderMovieRecommendations(ranked);
    note.textContent = `${matchedSeeds.length} watched movies matched on TMDB. Movies supported by multiple seeds rank first.`;
  } catch (error) {
    container.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  } finally {
    button.disabled = false;
  }
}

function renderMovieRecommendations(movies) {
  const container = document.querySelector('#movieRecommendations');
  if (!movies.length) {
    container.innerHTML = '<p class="search-empty">No unseen movies matched those filters. Try a different genre, year, or rating.</p>';
    return;
  }
  container.innerHTML = movies.map(movie => {
    const year = movie.release_date?.slice(0, 4) || '—';
    const poster = movie.poster_path
      ? `<img class="movie-poster" src="https://image.tmdb.org/t/p/w342${movie.poster_path}" alt="Poster for ${escapeHtml(movie.title)}" loading="lazy">`
      : `<div class="movie-poster poster-placeholder">${escapeHtml(movie.title)}</div>`;
    return `<article class="movie-card">
      ${poster}
      <div class="movie-copy">
        <h4>${escapeHtml(movie.title)}</h4>
        <div class="movie-meta"><span>${year}</span><span>★ ${Number(movie.vote_average).toFixed(1)}</span></div>
        <p class="movie-overview">${escapeHtml(movie.overview || 'No summary available.')}</p>
        ${movie.basedOn?.length ? `<p class="movie-because">Because you watched ${movie.basedOn.map(escapeHtml).join(' + ')}</p>` : ''}
      </div>
    </article>`;
  }).join('');
}

function parseNetflixDate(value) {
  const match = String(value || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!match) return new Date(value);
  let year = Number(match[3]);
  if (year < 100) year += year >= 70 ? 1900 : 2000;
  return new Date(year, Number(match[1]) - 1, Number(match[2]));
}

function baseSeries(title) {
  const seasonMarker = title.match(/^(.+?):\s+(?:Season|Series|Limited Series|Book|Part)\s+[^:]+:/i);
  if (seasonMarker) return seasonMarker[1].trim();
  const episodeMarker = title.match(/^(.+?):\s+(?:Episode|Chapter)\s+\d+/i);
  return episodeMarker ? episodeMarker[1].trim() : null;
}

function analyze(items) {
  const years = new Map(), series = new Map(), titles = new Map(), days = new Set();
  for (const item of items) {
    const year = item.date.getFullYear();
    years.set(year, (years.get(year) || 0) + 1);
    days.add(item.date.toISOString().slice(0, 10));
    titles.set(item.title, (titles.get(item.title) || 0) + 1);
    const show = baseSeries(item.title);
    if (show) series.set(show, (series.get(show) || 0) + 1);
  }
  const sorted = [...items].sort((a, b) => b.date - a.date);
  const topSeries = [...series].sort((a, b) => b[1] - a[1]).slice(0, 7);
  const movieRewatches = [...titles]
    .filter(([title, count]) => !baseSeries(title) && count > 1)
    .sort((a, b) => b[1] - a[1]).slice(0, 20);
  const watchedNames = new Set([
    ...sorted.map(item => normalizeTitle(baseSeries(item.title) || item.title)),
    ...primeWatchHistory.map(item => normalizeTitle(item.title))
  ]);
  const unwatchedOwned = ownedLibrary.filter(item => !watchedNames.has(normalizeTitle(item.title)));
  const recommendations = [
    ...shuffle(unwatchedOwned).map(item => ({
      title: item.title,
      reason: `You own this on ${item.service}, and it does not appear in your Netflix or Prime viewing history.`
    })),
    ...movieRewatches.map(([title, count]) => ({ title, reason: `You returned to this ${count} times. That makes it a strong comfort-watch candidate.` })),
    ...topSeries.map(([title, count]) => ({ title, reason: `${count} episodes in your history suggest this world knows how to hold your attention.` }))
  ];
  return { items, years, series, titles, days, sorted, topSeries, recommendations };
}

function shuffle(items) {
  return items.map(item => ({ item, sort: Math.random() })).sort((a, b) => a.sort - b.sort).map(entry => entry.item);
}

function render(analysis) {
  currentAnalysis = analysis;
  recommendationIndex = 0;
  const format = new Intl.NumberFormat();
  const earliest = analysis.sorted.at(-1).date;
  const latest = analysis.sorted[0].date;
  const episodeCount = [...analysis.series.values()].reduce((sum, count) => sum + count, 0);
  document.querySelector('#totalPlays').textContent = format.format(analysis.items.length);
  document.querySelector('#uniqueTitles').textContent = format.format(analysis.titles.size);
  document.querySelector('#episodeCount').textContent = format.format(episodeCount);
  document.querySelector('#activeDays').textContent = format.format(analysis.days.size);
  document.querySelector('#ownedMovies').textContent = format.format(ownedLibrary.length);
  document.querySelector('#primeWatched').textContent = format.format(primeWatchHistory.length);
  document.querySelector('#dateRange').textContent = `${earliest.toLocaleDateString()} – ${latest.toLocaleDateString()}`;
  renderYears(analysis.years);
  renderSeries(analysis.topSeries);
  renderRecent(analysis.sorted);
  renderRecommendation();
  importPanel.hidden = true;
  dashboard.hidden = false;
}

function renderYears(years) {
  const entries = [...years].sort((a, b) => a[0] - b[0]);
  const max = Math.max(...entries.map(([, count]) => count));
  const peak = entries.reduce((best, item) => item[1] > best[1] ? item : best, entries[0]);
  document.querySelector('#peakYear').textContent = `Peak: ${peak[0]}`;
  document.querySelector('#yearChart').innerHTML = entries.map(([year, count]) => `
    <div class="bar-column" title="${year}: ${count} plays">
      <span>${count}</span><div class="bar" style="height:${Math.max(3, count / max * 150)}px"></div><small>${year}</small>
    </div>`).join('');
}

function renderSeries(series) {
  document.querySelector('#topSeries').innerHTML = series.length
    ? series.map(([title, count]) => `<li><strong>${escapeHtml(title)}</strong><span>${count} eps</span></li>`).join('')
    : '<li><strong>No episodic titles detected</strong></li>';
}

function renderRecent(sorted) {
  const seen = new Set();
  const recent = sorted.filter(item => {
    const title = baseSeries(item.title) || item.title;
    if (seen.has(title)) return false;
    seen.add(title); item.displayTitle = title; return true;
  }).slice(0, 14);
  document.querySelector('#recentTitles').innerHTML = recent.map(item => `<span class="title-chip">${escapeHtml(item.displayTitle)}</span>`).join('');
}

function renderRecommendation() {
  const picks = currentAnalysis.recommendations;
  const pick = picks[recommendationIndex % picks.length];
  document.querySelector('#pickTitle').textContent = pick?.title || 'Import more services for stronger picks';
  document.querySelector('#pickReason').textContent = pick?.reason || 'Your history has no repeated titles yet, so Prime and Vudu data will add useful signals.';
}

function escapeHtml(value) {
  return value.replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

async function loadFile(file) {
  importError.textContent = '';
  if (!file || !file.name.toLowerCase().endsWith('.csv')) { importError.textContent = 'Please choose a CSV file.'; return; }
  try {
    const items = parseCsv(await file.text());
    if (!items.length) throw new Error('No valid viewing-history rows were found.');
    render(analyze(items));
  } catch (error) { importError.textContent = error.message; }
}

async function loadOwnedFile(file, key, servicePattern, buttonId, label) {
  if (!file) return;
  try {
    const items = parseOwnedLibraryCsv(await file.text(), servicePattern);
    if (!items.length) throw new Error(`No ${label} titles were found.`);
    ownedByService[key] = items;
    ownedLibrary = [...ownedByService.fandango];
    document.querySelector(buttonId).textContent = `${items.length} ${label} movies loaded`;
    if (currentAnalysis) render(analyze(currentAnalysis.items));
  } catch (error) {
    window.alert(error.message);
  }
}

async function loadPrimeWatchHistory(file) {
  if (!file) return;
  try {
    const items = parseOwnedLibraryCsv(await file.text(), /prime video/i);
    if (!items.length) throw new Error('No Prime Video watch-history titles were found.');
    primeWatchHistory = items;
    document.querySelector('#primeButtonText').textContent = `${items.length} Prime watched titles loaded`;
    if (currentAnalysis) render(analyze(currentAnalysis.items));
  } catch (error) {
    window.alert(error.message);
  }
}

fileInput.addEventListener('change', event => loadFile(event.target.files[0]));
document.querySelector('#fandangoInput').addEventListener('change', event =>
  loadOwnedFile(event.target.files[0], 'fandango', /fandango/i, '#fandangoButtonText', 'Fandango'));
document.querySelector('#primeInput').addEventListener('change', event => loadPrimeWatchHistory(event.target.files[0]));
dropZone.addEventListener('dragover', event => { event.preventDefault(); dropZone.classList.add('dragging'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragging'));
dropZone.addEventListener('drop', event => { event.preventDefault(); dropZone.classList.remove('dragging'); loadFile(event.dataTransfer.files[0]); });
document.querySelector('#anotherPick').addEventListener('click', () => { recommendationIndex++; renderRecommendation(); });
document.querySelector('#replaceFile').addEventListener('click', () => { dashboard.hidden = true; importPanel.hidden = false; fileInput.value = ''; });
document.querySelector('#librarySearch').addEventListener('input', event => searchLibrary(event.target.value));
document.querySelector('#searchGenreButton').addEventListener('click', searchByGenre);
document.querySelector('#connectTmdb').addEventListener('click', connectTmdb);
document.querySelector('#findRecommendations').addEventListener('click', findRecommendations);
document.querySelector('#personalizedRecommendations').addEventListener('click', findPersonalizedRecommendations);

function loadBundledData() {
  const data = window.WATCH_COMPASS_DATA;
  if (!data?.netflix?.length) return;
  ownedByService.fandango = data.fandango || [];
  ownedLibrary = [...ownedByService.fandango];
  primeWatchHistory = data.prime || [];
  document.querySelector('#fandangoButtonText').textContent = `${ownedLibrary.length} Fandango movies loaded`;
  document.querySelector('#primeButtonText').textContent = `${primeWatchHistory.length} Prime watched titles loaded`;
  const netflixItems = data.netflix.map(item => ({ title: item.title, date: parseNetflixDate(item.date) }))
    .filter(item => item.title && item.date && !Number.isNaN(item.date.valueOf()));
  render(analyze(netflixItems));
}

loadBundledData();

if (tmdbToken) connectTmdb();
