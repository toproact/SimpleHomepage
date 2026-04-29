# Simple Homepage

A minimal Chrome new tab page extension. Pure black background, just a clock and a search bar.

## Features

- Fuzzy search on browsing history and bookmarks
- Optional Google Autocomplete suggestions (toggle in settings)
- 4 search engines: Google, Bing, Baidu, DuckDuckGo
- URL direct navigation — type `example.com` and go
- Chinese IME friendly — won't trigger search during composition
- Chinese period `。` auto-converts to `.` in URLs
- Auto-focus on search bar when opening new tab

## Install

1. Clone or download this repo
2. Open `chrome://extensions`
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** → select the project folder

## Structure

```
├── manifest.json   # Extension config
├── index.html      # New tab page
├── style.css       # Dark theme styles
└── app.js          # Search, fuzzy match, autocomplete
```

## License

MIT
