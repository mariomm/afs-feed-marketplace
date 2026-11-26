# AFS Marketplace RSS

Scrapes <https://afs-foiling.com/marketplace> (Europe + US views) and publishes an RSS feed on GitHub Pages.

## Setup
1. Create a GitHub repo and push this folder to `main`.
2. **Settings → Pages → Build and deployment**: Source = *Deploy from a branch*, Branch = `main`, folder = `/docs`.
3. **Settings → Actions → General → Workflow permissions**: *Read and write permissions*.
4. **Actions → Update RSS feed → Run workflow** (first run).
5. Subscribe to `https://<user>.github.io/<repo>/feed.xml`.

## Local run
```bash
npm install
GITHUB_REPOSITORY=<user>/<repo> npm run build
```

## Notes
- The site shows no listing dates, so `pubDate` is the time a listing was first seen (tracked in `data/seen.json`).
- Sold/removed listings drop out of the feed.
- If the site markup changes and nothing parses, the script exits with an error and keeps the previous feed.
- Keep the schedule polite (30 min) and check the site's terms before scraping.
