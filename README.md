Redirect-only GitHub Pages branch. Haunted Walk moved to https://chickennuggets.win (Cloudflare Pages, deployed from `main`).
`index.html` and `404.html` forward every old fat-git.github.io/haunted-walk/ URL, keeping path, `?city=` and hash.
`sw.js` unregisters the old PWA service worker and clears its caches. Do not add a CNAME file here. (FAT-207)
