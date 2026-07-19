# Watch Compass

A local-first viewing-history dashboard that combines Netflix and Prime viewing data with a Fandango at Home owned-movie library, then uses TMDB for search and unseen recommendations.

## Run it

Open `index.html` in a modern browser. The bundled Netflix, Fandango, and Prime data load automatically; no local server is required.

After the Netflix dashboard opens, choose **Add Fandango library** and select the CSV created by `fandango-exporter.js`. Watch Compass will identify owned titles that do not appear in the Netflix history and prioritize them as picks for tonight.

This repository intentionally includes a generated `user-data.js` containing the owner's Netflix, Fandango, and Prime records. It is public repository data. Watch Compass does not copy it into `localStorage` or send it to an application server.

Delete `user-data.js` and remove its script tag from `index.html` if you want to return to manual, browser-memory-only imports.

## Unseen movie recommendations

Watch Compass uses TMDB's `/discover/movie` catalog endpoint. Create a free TMDB account, request an API credential from the API section of account settings, and paste the **API Read Access Token** into the app. The token is stored only in `sessionStorage`, so it disappears when the browser session ends.

Recommendations can be filtered by genre, minimum release year, and minimum rating. Results matching any normalized Netflix, Prime Video, or Fandango title are removed before display.

The main title-search panel also supports **Browse by genre**. It displays TMDB genre results with the same Owned, Watched, and Not watched labels used by title search.

**Based on my history** automatically selects repeat-watched and recent standalone Netflix movies as seeds, matches them to TMDB, combines `/movie/{movie_id}/recommendations` results, and ranks candidates supported by multiple seed movies first. Each result shows the watched titles that influenced it.

This product uses the TMDB API but is not endorsed or certified by TMDB.

## Recommendation modes

- Local rewatch picks based on repeated movies and heavily watched series
- TMDB discovery filtered by genre, release year, and rating
- Personalized unseen recommendations derived from repeat-watched and recent movies

## Export a Fandango at Home library

1. Sign in to Fandango at Home on a desktop browser.
2. Open **My Library → Movies**.
3. Open the browser developer tools (`F12` or `Ctrl+Shift+I`) and choose **Console**.
4. Paste the complete contents of `fandango-exporter.js` and press Enter.
5. Keep the tab active while it scrolls. A `FandangoLibrary-YYYY-MM-DD.csv` file will download when finished.

The helper reads title labels and links rendered in the current page. It does not read or store account credentials.

## Export Prime Video watch history

1. Sign in to Prime Video on a desktop browser.
2. Open **Account & Settings → Watch history**.
3. Open browser developer tools (`F12` or `Ctrl+Shift+I`) and choose **Console**.
4. Paste the complete contents of `prime-video-exporter.js` and press Enter.
5. Keep the tab active while it scrolls. A `PrimeVideoLibrary-YYYY-MM-DD.csv` file will download when finished.

Prime Video currently exposes watch history more reliably than a complete owned-title library. Use **Add Prime watch history** in Watch Compass. These titles are treated as watched—not owned—and are excluded from unwatched Fandango recommendations.
