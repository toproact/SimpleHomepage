(() => {
  'use strict';

  // ── DOM ──
  const $ = id => document.getElementById(id);
  const clock = $('clock');
  const input = $('searchInput');
  const engineSel = $('engineSelector');
  const engineIcon = $('engineIcon');
  const engineDrop = $('engineDropdown');
  const resultsBox = $('resultsContainer');
  const resultsList = $('resultsList');
  const settingsToggle = $('settingsToggle');
  const settingsPanel = $('settingsPanel');
  const autocompleteToggle = $('autocompleteToggle');
  const historyToggle = $('historyToggle');
  const bookmarkToggle = $('bookmarkToggle');

  // ── State ──
  let activeIndex = -1;
  let currentResults = [];
  let isComposing = false;
  let debounceTimer = null;
  let acAbort = null;

  const ENGINES = {
    google:     { name: 'Google',     icon: 'G',  url: 'https://www.google.com/search?q=' },
    bing:       { name: 'Bing',       icon: 'B',  url: 'https://www.bing.com/search?q=' },
    baidu:      { name: 'Baidu',      icon: '百', url: 'https://www.baidu.com/s?wd=' },
    duckduckgo: { name: 'DuckDuckGo', icon: 'D',  url: 'https://duckduckgo.com/?q=' },
  };

  // ── Storage helpers ──
  function loadSetting(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  }

  function saveSetting(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }

  // ── Init settings ──
  let settings = loadSetting('sh_settings', {
    engine: 'google',
    autocomplete: false,
    history: true,
    bookmarks: true,
  });

  function applySettings() {
    const eng = ENGINES[settings.engine] || ENGINES.google;
    engineIcon.textContent = eng.icon;
    autocompleteToggle.checked = settings.autocomplete;
    historyToggle.checked = settings.history;
    bookmarkToggle.checked = settings.bookmarks;
  }

  function persistSettings() {
    saveSetting('sh_settings', settings);
  }

  applySettings();

  // ── Clock ──
  // function tick() {
  //   const d = new Date();
  //   const hh = String(d.getHours()).padStart(2, '0');
  //   const mm = String(d.getMinutes()).padStart(2, '0');
  //   const ss = String(d.getSeconds()).padStart(2, '0');
  //   clock.textContent = `${hh}:${mm}:${ss}`;
  // }
  // tick();
  // setInterval(tick, 1000);
  function tick() {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    clock.textContent = `${hh}:${mm}`;
  }

  function scheduleTick() {
    tick();

    const now = new Date();
    const msUntilNextMinute =
      (60 - now.getSeconds()) * 1000 - now.getMilliseconds();

    setTimeout(() => {
      tick();
      setInterval(tick, 60 * 1000); // update every minute
    }, msUntilNextMinute);
  }

  scheduleTick();
  

  // ── Focus on load ──
  input.focus();

  // ── Engine selector ──
  engineSel.addEventListener('click', e => {
    e.stopPropagation();
    engineDrop.classList.toggle('hidden');
  });

  engineDrop.addEventListener('click', e => {
    const opt = e.target.closest('.engine-option');
    if (!opt) return;
    settings.engine = opt.dataset.engine;
    applySettings();
    persistSettings();
    engineDrop.classList.add('hidden');
  });

  document.addEventListener('click', () => {
    engineDrop.classList.add('hidden');
    settingsPanel.classList.add('hidden');
  });

  // ── Settings panel ──
  settingsToggle.addEventListener('click', e => {
    e.stopPropagation();
    settingsPanel.classList.toggle('hidden');
  });

  settingsPanel.addEventListener('click', e => e.stopPropagation());

  autocompleteToggle.addEventListener('change', () => {
    settings.autocomplete = autocompleteToggle.checked;
    persistSettings();
    doSearch();
  });

  historyToggle.addEventListener('change', () => {
    settings.history = historyToggle.checked;
    persistSettings();
    doSearch();
  });

  bookmarkToggle.addEventListener('change', () => {
    settings.bookmarks = bookmarkToggle.checked;
    persistSettings();
    doSearch();
  });

  // ── Chinese IME ──
  input.addEventListener('compositionstart', () => { isComposing = true; });
  input.addEventListener('compositionend',   () => { isComposing = false; doSearch(); });

  // ── URL detection ──
  function normalizeInput(raw) {
    // Convert Chinese period to dot
    return raw.replace(/。/g, '.');
  }

  function isURL(text) {
    if (!text) return false;
    text = text.trim();
    // Has protocol
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text)) return true;
    // Looks like domain: has dot, no spaces, reasonable chars
    if (/^[\w.-]+\.[a-zA-Z]{2,}/.test(text) && !/\s/.test(text)) return true;
    // localhost with port
    if (/^localhost(:\d+)?/.test(text)) return true;
    return false;
  }

  function toURL(text) {
    text = normalizeInput(text.trim());
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text)) return text;
    return 'https://' + text;
  }

  // ── Fuzzy match ──
  function fuzzyScore(query, target) {
    if (!query || !target) return -1;
    query = query.toLowerCase();
    target = target.toLowerCase();

    // Exact substring bonus
    const idx = target.indexOf(query);
    if (idx === 0) return 1000;
    if (idx > 0) return 500 + (100 - Math.min(idx, 100));

    // Fuzzy: each char of query must appear in order
    let qi = 0, score = 0, consecutive = 0;
    for (let ti = 0; ti < target.length && qi < query.length; ti++) {
      if (target[ti] === query[qi]) {
        qi++;
        consecutive++;
        score += consecutive * 10;
        // Start-of-word bonus
        if (ti === 0 || /[\s\-_./]/.test(target[ti - 1])) score += 30;
      } else {
        consecutive = 0;
      }
    }
    return qi === query.length ? score : -1;
  }

  // ── History / Bookmark search ──
  function searchHistory(query) {
    return new Promise(resolve => {
      if (!settings.history || !chrome.history) return resolve([]);
      chrome.history.search({ text: query, maxResults: 20, startTime: Date.now() - 90 * 24 * 60 * 60 * 1000 }, items => {
        resolve(items.map(i => ({
          title: i.title || i.url,
          url: i.url,
          type: 'history',
          lastVisit: i.lastVisitTime,
        })));
      });
    });
  }

  function searchBookmarks(query) {
    return new Promise(resolve => {
      if (!settings.bookmarks || !chrome.bookmarks) return resolve([]);
      chrome.bookmarks.search(query, items => {
        resolve(items
          .filter(i => i.url)
          .map(i => ({
            title: i.title || i.url,
            url: i.url,
            type: 'bookmark',
          }))
        );
      });
    });
  }

  // ── Google Autocomplete ──
  function fetchSuggestions(query) {
    return new Promise(resolve => {
      if (!settings.autocomplete) return resolve([]);
      if (acAbort) acAbort.abort();
      acAbort = new AbortController();
      const url = `https://clients1.google.com/complete/search?client=firefox&q=${encodeURIComponent(query)}`;
      fetch(url, { signal: acAbort.signal })
        .then(r => r.json())
        .then(data => {
          const suggestions = (data[1] || []).slice(0, 6).map(s => ({
            title: s,
            url: ENGINES[settings.engine].url + encodeURIComponent(s),
            type: 'suggest',
          }));
          resolve(suggestions);
        })
        .catch(() => resolve([]));
    });
  }

  // ── Render results ──
  function renderResults(results) {
    currentResults = results;
    activeIndex = -1;

    if (!results.length) {
      resultsBox.classList.add('hidden');
      resultsList.innerHTML = '';
      return;
    }

    resultsList.innerHTML = results.map((r, i) => {
      const iconClass = r.type === 'bookmark' ? 'bookmark' : r.type === 'suggest' ? 'suggest' : 'history';
      const iconLetter = r.type === 'bookmark' ? '★' : r.type === 'suggest' ? '↗' : '◷';
      const tag = r.type === 'suggest' ? 'Suggest' : r.type === 'bookmark' ? 'Bookmark' : '';
      return `
        <div class="result-item" data-index="${i}" data-url="${escapeAttr(r.url)}">
          <div class="result-icon ${iconClass}">${iconLetter}</div>
          <div class="result-text">
            <div class="result-title">${escapeHtml(r.title)}</div>
            <div class="result-url">${escapeHtml(r.url)}</div>
          </div>
          ${tag ? `<span class="result-tag">${tag}</span>` : ''}
        </div>`;
    }).join('');

    resultsBox.classList.remove('hidden');
  }

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escapeAttr(s) {
    return s.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ── Main search ──
  async function doSearch() {
    const raw = input.value;
    const query = raw.trim();

    if (!query) {
      resultsBox.classList.add('hidden');
      resultsList.innerHTML = '';
      currentResults = [];
      return;
    }

    const normalized = normalizeInput(query);

    // URL-like: show direct navigation option
    if (isURL(normalized)) {
      const url = toURL(normalized);
      renderResults([{
        title: `Go to ${url}`,
        url: url,
        type: 'history',
      }]);
      return;
    }

    // Parallel search
    const [hist, bmarks, suggestions] = await Promise.all([
      searchHistory(query),
      searchBookmarks(query),
      fetchSuggestions(query),
    ]);

    // Deduplicate by URL
    const seen = new Set();
    const combined = [];
    for (const item of [...hist, ...bmarks, ...suggestions]) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      combined.push(item);
    }

    // Fuzzy score and sort
    const scored = combined
      .map(item => {
        const s1 = fuzzyScore(query, item.title || '');
        const s2 = fuzzyScore(query, item.url || '');
        return { ...item, score: Math.max(s1, s2) };
      })
      .filter(item => item.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);

    renderResults(scored);
  }

  // ── Input events ──
  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(doSearch, 120);
  });

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !isComposing) {
      e.preventDefault();
      clearTimeout(debounceTimer);
      if (acAbort) acAbort.abort();
      if (activeIndex >= 0 && currentResults[activeIndex]) {
        window.location.href = currentResults[activeIndex].url;
      } else if (input.value.trim()) {
        const normalized = normalizeInput(input.value.trim());
        if (isURL(normalized)) {
          window.location.href = toURL(normalized);
        } else {
          window.location.href = ENGINES[settings.engine].url + encodeURIComponent(input.value.trim());
        }
      }
      return;
    }

    if (!currentResults.length) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(activeIndex + 1, currentResults.length - 1);
      updateActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(activeIndex - 1, -1);
      updateActive();
    } else if (e.key === 'Escape') {
      resultsBox.classList.add('hidden');
    }
  });

  function updateActive() {
    resultsList.querySelectorAll('.result-item').forEach((el, i) => {
      el.classList.toggle('active', i === activeIndex);
    });
    // Scroll active into view within the results container
    if (activeIndex >= 0) {
      const activeEl = resultsList.children[activeIndex];
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
    // Update input for suggest items
    if (activeIndex >= 0 && currentResults[activeIndex]) {
      if (currentResults[activeIndex].type === 'suggest') {
        input.value = currentResults[activeIndex].title;
      }
    }
  }

  // Click on result
  resultsList.addEventListener('click', e => {
    const item = e.target.closest('.result-item');
    if (item) {
      window.location.href = item.dataset.url;
    }
  });

  // ── Keep focus ──
  document.addEventListener('click', e => {
    if (!e.target.closest('.settings-panel') && !e.target.closest('.settings-toggle') &&
        !e.target.closest('.engine-dropdown') && !e.target.closest('.engine-selector')) {
      input.focus();
    }
  });

})();
