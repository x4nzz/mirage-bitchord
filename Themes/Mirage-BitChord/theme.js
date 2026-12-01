/* ============================================================
   Mirage-BitChord - theme runtime
   Builds the BitChord shell on top of Spotify:
     - 232px rail with brand, primary nav and grouped library
     - full Home replacement driven by the platform APIs
     - fullscreen now-playing + lyrics sheet
     - cover tint sampling for the ambient backdrop
     - rAF progress interpolation for the player pill
   ============================================================ */

(function MirageBitChordTheme() {
  "use strict";

  if (window.__mirageBitChordThemeLoaded) return;
  window.__mirageBitChordThemeLoaded = true;

  var VERSION = "2.11.2";
  var ACCENT = "#FA586A";

  /* ============================================================
     Cover tint sampling
     ============================================================ */

  var TINT_VAR = "--mb-cover-tint";
  var CACHE_LIMIT = 64;
  var tintCache = new Map();
  var sampleToken = 0;

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var l = (max + min) / 2;
    var d = max - min;
    var h = 0;
    var s = 0;

    if (d !== 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }

    return [h * 360, s, l];
  }

  function hslToRgb(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    if (s === 0) {
      var v = Math.round(l * 255);
      return [v, v, v];
    }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;

    function channel(t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }

    return [
      Math.round(channel(h + 1 / 3) * 255),
      Math.round(channel(h) * 255),
      Math.round(channel(h - 1 / 3) * 255),
    ];
  }

  /* Keep the hue the artwork chose, then pull saturation and lightness
     into a narrow matte band so nothing lands neon or turns to mud. */
  function matteFromRgb(r, g, b) {
    var hsl = rgbToHsl(r, g, b);
    var sat = clamp(hsl[1], 0.16, 0.38);
    var light = clamp(hsl[2], 0.28, 0.4);
    var out = hslToRgb(hsl[0], sat, light);
    return out[0] + " " + out[1] + " " + out[2];
  }

  function sampleImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = function () {
        try {
          var size = 24;
          var canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          var ctx = canvas.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, size, size);
          var data = ctx.getImageData(0, 0, size, size).data;
          var r = 0;
          var g = 0;
          var b = 0;
          var n = 0;
          for (var i = 0; i < data.length; i += 4) {
            var a = data[i + 3];
            if (a < 128) continue;
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            n += 1;
          }
          if (!n) throw new Error("empty sample");
          resolve(matteFromRgb(Math.round(r / n), Math.round(g / n), Math.round(b / n)));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = function () {
        reject(new Error("image load failed"));
      };
      img.src = url;
    });
  }

  function applyTint(url) {
    if (!url) return;
    if (tintCache.has(url)) {
      document.documentElement.style.setProperty(TINT_VAR, tintCache.get(url));
      return;
    }
    var token = ++sampleToken;
    sampleImage(url)
      .then(function (tint) {
        if (token !== sampleToken) return;
        if (tintCache.size >= CACHE_LIMIT) {
          var oldest = tintCache.keys().next().value;
          tintCache.delete(oldest);
        }
        tintCache.set(url, tint);
        document.documentElement.style.setProperty(TINT_VAR, tint);
      })
      .catch(function () {
        /* unreadable artwork: keep the previous tint */
      });
  }

  /* ============================================================
     DOM helpers
     ============================================================ */

  function el(tag, attrs, kids) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var key in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue;
        var value = attrs[key];
        if (value === null || value === undefined || value === false) continue;
        if (key === "class") node.className = value;
        else if (key === "text") node.textContent = value;
        else if (key === "html") node.innerHTML = value;
        else if (key.indexOf("on") === 0 && typeof value === "function") {
          node.addEventListener(key.slice(2), value);
        } else if (key === "style" && typeof value === "object") {
          for (var prop in value) node.style.setProperty(prop, value[prop]);
        } else {
          node.setAttribute(key, value === true ? "" : value);
        }
      }
    }
    if (kids) {
      for (var i = 0; i < kids.length; i++) {
        var kid = kids[i];
        if (kid === null || kid === undefined || kid === false) continue;
        node.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
      }
    }
    return node;
  }

  function svg(paths, size) {
    var s = size || 18;
    return (
      '<svg viewBox="0 0 24 24" width="' +
      s +
      '" height="' +
      s +
      '" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      paths +
      "</svg>"
    );
  }

  var ICONS = {
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
    home: svg('<path d="M4 10.5 12 4l8 6.5"/><path d="M6.5 9.5V20h11V9.5"/>'),
    new: svg('<path d="M12 5v14M5 12h14"/>'),
    recent: svg('<circle cx="12" cy="12" r="8"/><path d="M12 8v4.5l3 1.8"/>'),
    artists: svg('<circle cx="12" cy="9" r="3.4"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>'),
    albums: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2"/>'),
    songs: svg('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
    sparkle: svg('<path d="M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18l-1.8-5.4L4.7 10.8 10.2 9z"/>'),
    playlist: svg('<path d="M4 7h11M4 12h11M4 17h7"/><path d="M17 12v6.5"/><circle cx="15.5" cy="18.5" r="1.8"/>'),
    heart: svg('<path d="M12 20s-7-4.4-7-9a3.8 3.8 0 0 1 7-2 3.8 3.8 0 0 1 7 2c0 4.6-7 9-7 9z"/>'),
    heartFill: svg('<path d="M12 20s-7-4.4-7-9a3.8 3.8 0 0 1 7-2 3.8 3.8 0 0 1 7 2c0 4.6-7 9-7 9z" fill="currentColor"/>'),
    settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 3v2.2M12 18.8V21M4.6 7.8l1.9 1.1M17.5 15.1l1.9 1.1M4.6 16.2l1.9-1.1M17.5 8.9l1.9-1.1"/>'),
    chevron: svg('<path d="M9 5l7 7-7 7"/>', 16),
    chevronLeft: svg('<path d="M15 5l-7 7 7 7"/>', 16),
    star: svg('<path d="M12 4.2l2.3 4.9 5.2.7-3.8 3.6.9 5.2-4.6-2.5-4.6 2.5.9-5.2-3.8-3.6 5.2-.7z"/>', 18),
    more: svg('<circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none"/>', 18),
    lyrics: svg('<path d="M4 6h16v9a3 3 0 0 1-3 3H9l-5 3z"/><path d="M8 10h8M8 13h5"/>'),
    queue: svg('<path d="M4 6h16M4 12h16M4 18h10"/>'),
    play: svg('<path d="M8 5.5 18 12 8 18.5z" fill="currentColor" stroke="none"/>', 16),
    pause: svg('<path d="M9 5v14M15 5v14" stroke-width="2.6"/>', 16),
    prev: svg('<path d="M18 6v12L9 12z" fill="currentColor" stroke="none"/><path d="M6 6v12"/>', 18),
    next: svg('<path d="M6 6v12l9-6z" fill="currentColor" stroke="none"/><path d="M18 6v12"/>', 18),
    shuffle: svg('<path d="M3 7h4l10 10h4"/><path d="M18 4l3 3-3 3"/><path d="M3 17h4l10-10h4"/><path d="M18 14l3 3-3 3"/>', 18),
    repeat: svg('<path d="M4 12V9a3 3 0 0 1 3-3h13"/><path d="M17 3l3 3-3 3"/><path d="M20 12v3a3 3 0 0 1-3 3H4"/><path d="M7 21l-3-3 3-3"/>', 18),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 18),
    wave: svg('<path d="M3 12h2l2-5 3 12 3-15 3 18 2.5-10H21"/>', 18),
    volume: svg('<path d="M4 10v4h3l4 3.5v-11L7 10z"/><path d="M15 9.5a3.5 3.5 0 0 1 0 5"/>', 16),
  };

  var WAVE_MARK =
    '<svg viewBox="0 0 28 20" width="22" height="16" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M2 10h2.2"/><path d="M7 4.5v11"/><path d="M11 1.8v16.4"/>' +
    '<path d="M15 6.5v7"/><path d="M19 3.5v13"/><path d="M23 7.5v5"/><path d="M26 10h1.5"/>' +
    "</svg>";

  /* Spotify hands back artwork as asset URIs in several shapes.
     Every consumer funnels through here so <img> always gets https. */
  function normalizeImage(url) {
    if (!url) return "";
    if (url.indexOf("spotify:image:") === 0) {
      return "https://i.scdn.co/image/" + url.slice(14);
    }
    if (url.indexOf("spotify:mosaic:") === 0) {
      var parts = url
        .slice(15)
        .split(":")
        .filter(function (part) {
          return Boolean(part);
        });
      if (!parts.length) return "";
      /* mosaic.scdn.co rejects these hashes now; the first tile always
         resolves as a normal image asset. */
      return "https://i.scdn.co/image/" + parts[0];
    }
    if (/^https?:\/\//.test(url)) return url;
    return "";
  }

  /* Spotify returns artwork ascending by width (64, 300, 640). Taking
     index 0 upscales a 64px thumbnail into a 185px card, so pick the
     smallest source that still covers the target box and fall back to the
     largest one when nothing is big enough. */
  var IMAGE_TARGET = 300;

  function firstImage(list, target) {
    if (!list || !list.length) return "";
    var want = target || IMAGE_TARGET;
    var best = "";
    var bestWidth = Infinity;
    var largest = "";
    var largestWidth = -1;

    for (var i = 0; i < list.length; i++) {
      var entry = list[i];
      var url = normalizeImage(entry && entry.url);
      if (!url) continue;
      var width = Number(entry.width) || 0;
      if (width >= want && width < bestWidth) {
        best = url;
        bestWidth = width;
      }
      if (width > largestWidth) {
        largest = url;
        largestWidth = width;
      }
    }

    return best || largest;
  }

  function artistLine(item) {
    var artists = item && item.artists;
    if (artists && artists.length) {
      return artists
        .map(function (a) {
          return a && a.name;
        })
        .filter(Boolean)
        .join(", ");
    }
    if (item && item.album && item.album.artist && item.album.artist.name) {
      return item.album.artist.name;
    }
    return "";
  }

  function toTrack(item) {
    if (!item || !item.uri || item.type === "episode") return null;
    var album = item.album || {};
    var meta = item.metadata || {};
    return {
      uri: item.uri,
      name: item.name || item.title || "",
      explicit: Boolean(
        item.explicit || item.isExplicit || meta.is_explicit === "true" || meta.explicit === "true"
      ),
      image: firstImage(album.images || item.images),
      artist: artistLine(item),
      album: album.name || item.album_name || meta.album_name || "",
      /* LibraryAPI reports { milliseconds }, the web player reports ms as a
         flat number; accept both. */
      duration: Number(
        (item.duration && (item.duration.milliseconds || item.duration.ms)) ||
          item.duration_ms ||
          0
      ),
    };
  }

  function uriToPath(uri) {
    if (!uri || uri.indexOf("spotify:") !== 0) return "";
    var parts = uri.split(":");
    if (parts.length < 3) return "";
    if (parts[1] === "user") return "";
    return "/" + parts[1] + "/" + parts[2];
  }

  /* ============================================================
     State + navigation
     ============================================================ */

  var state = {
    rail: null,
    home: null,
    view: null,
    sheet: null,
    queue: null,
    user: null,
    playlists: [],
    playlistTries: 0,
    sheetOpen: false,
    queueOpen: false,
    routeFrame: 0,
    routeUnlisten: null,
    mainObserver: null,
    searchBar: null,
    searchFocusTimers: [],
    settings: null,
    background: null,
    progressCarrier: null,
    progressStamp: 0,
    lastSecond: -1,
  };

  function history() {
    return (window.Spicetify && Spicetify.Platform && Spicetify.Platform.History) || null;
  }

  function currentPath() {
    try {
      var h = history();
      if (h && h.location && h.location.pathname) return h.location.pathname;
    } catch (err) {
      /* router not ready */
    }
    return "";
  }

  function go(path) {
    try {
      var h = history();
      if (h && typeof h.push === "function") {
        h.push(path);
      } else {
        location.href = path;
      }
    } catch (err) {
      location.href = path;
    }
    scheduleRoute();
    if (path.indexOf("/search") === 0) focusSearchInput();
  }

  /* Focus our own bar. The stock search input is hidden by the theme, so
     there is nothing to poll for. */
  function focusSearchInput() {
    ensureSearchBar();
    var attempt = 0;
    var run = function () {
      var input = state.searchBar && state.searchBar.querySelector(".mb-search-input");
      if (input) {
        input.focus();
        input.select();
        return;
      }
      if (attempt++ > 6) return;
      setTimeout(run, 40);
    };
    run();
    /* Spotify's search page autofocuses its own hidden input on mount. */
    setTimeout(function () {
      if (currentPath().indexOf("/search") !== 0) return;
      var node = state.searchBar && state.searchBar.querySelector(".mb-search-input");
      if (node && document.activeElement !== node) {
        node.focus();
        node.select();
      }
    }, 380);
  }

  function isHome() {
    var path = currentPath();
    return path === "/" || path === "" || path === "/index.html";
  }

  /* ============================================================
     Rail
     ============================================================ */

  var NAV_PRIMARY = [
    { id: "search", label: "Search", icon: ICONS.search, path: "/search" },
    { id: "home", label: "Home", icon: ICONS.home, path: "/" },
    { id: "new", label: "New", icon: ICONS.new, path: "/browse/new-releases" },
  ];

  var NAV_LIBRARY = [
    { label: "Recently Played", icon: ICONS.recent, path: "/recently-played" },
    { label: "Artists", icon: ICONS.artists, path: "/library/artists" },
    { label: "Albums", icon: ICONS.albums, path: "/library/albums" },
    { label: "Songs", icon: ICONS.songs, path: "/library/songs" },
    { label: "Made for You", icon: ICONS.sparkle, path: "/genre/made-for-x-hub" },
  ];

  var NAV_PLAYLISTS = [
    { label: "All Playlists", icon: ICONS.playlist, path: "/library/playlists" },
    { label: "Liked Music", icon: ICONS.heart, path: "/collection/tracks" },
  ];

  var NAV_SPOTIFY = [
    { label: "All Spotify Playlists", icon: ICONS.playlist, path: "/library/playlists" },
    { label: "Liked Songs", icon: ICONS.heart, path: "/collection/tracks", solo: true },
  ];

  function railItem(item, active) {
    return el(
      "button",
      {
        class: "mb-rail-item" + (active ? " is-active" : ""),
        type: "button",
        "aria-label": item.label,
        "data-path": item.path || "",
        "data-solo": item.solo ? "1" : null,
        onclick: function () {
          go(item.path);
        },
      },
      [
        el("span", { class: "mb-rail-icon", html: item.icon || ICONS.playlist }),
        el("span", { class: "mb-rail-label", text: item.label }),
      ]
    );
  }

  function railGroup(title, items) {
    return el("div", { class: "mb-rail-group" }, [
      el("div", { class: "mb-rail-group-title", text: title }),
      el(
        "div",
        { class: "mb-rail-group-items" },
        items.map(function (item) {
          return railItem(item, false);
        })
      ),
    ]);
  }

  function buildRail() {
    var host = document.querySelector(".Root__nav-bar");
    if (!host) return;
    var existing = host.querySelector(".mb-rail");
    if (existing) existing.remove();

    var path = currentPath();
    var brand = el("div", { class: "mb-rail-brand" }, [
      el("span", { class: "mb-rail-mark", html: WAVE_MARK }),
      el("span", { class: "mb-rail-wordmark", text: "BitChord" }),
    ]);

    var primary = el(
      "div",
      { class: "mb-rail-primary" },
      NAV_PRIMARY.map(function (item) {
        var active =
          (item.id === "home" && isHome()) ||
          (item.id === "search" && path.indexOf("/search") === 0) ||
          (item.id === "new" && path.indexOf("/browse") === 0);
        return railItem(item, active);
      })
    );

    var scroll = el("div", { class: "mb-rail-scroll" }, [
      railGroup("Library", NAV_LIBRARY),
      railGroup("Playlists", NAV_PLAYLISTS),
      railGroup("Spotify", NAV_SPOTIFY),
    ]);

    /* BitChord lists the user's own playlists directly under the Spotify
       group ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â no separate heading, no divider. The wrapper is a plain
       item container appended to that group. */
    var dynamicWrap = el("div", { class: "mb-rail-group mb-rail-dynamic" }, [
      el("div", { class: "mb-rail-group-items" }),
    ]);
    scroll.appendChild(dynamicWrap);

    var user = state.user || {};
    var footer = el("div", { class: "mb-rail-footer" }, [
      el("div", { class: "mb-rail-user" }, [
        user.avatar
          ? el("img", { class: "mb-rail-avatar", src: user.avatar, alt: "" })
          : el("div", { class: "mb-rail-avatar mb-rail-avatar-empty" }),
        el("span", { class: "mb-rail-username", text: user.name || "You" }),
      ]),
      el("button", {
        class: "mb-rail-settings",
        type: "button",
        "aria-label": "Settings",
        html: ICONS.settings,
        onclick: function () {
          openSettings();
        },
      }),
    ]);

    var rail = el("div", { class: "mb-rail" }, [brand, primary, scroll, footer]);
    host.appendChild(rail);
    state.rail = rail;
    /* A rebuild is a fresh attempt budget: a rail torn down during a slow
       boot must not inherit the previous run's exhausted retry count. */
    state.playlistTries = 0;

    fillPlaylists(rail);
    syncRailActive(rail);
  }

  function fetchPlaylistList() {
    var platform = window.Spicetify && Spicetify.Platform;
    if (!platform) return Promise.resolve([]);

    var read = function (api, args) {
      if (!api || typeof api.getContents !== "function") return Promise.resolve([]);
      return Promise.resolve(api.getContents(args))
        .then(function (contents) {
          var items = (contents && contents.items) || [];
          return items
            .filter(function (item) {
              return item && item.type === "playlist" && item.name;
            })
            .map(function (item) {
              return { name: item.name, path: uriToPath(item.uri) };
            })
            .filter(function (item) {
              return item.path && item.name.toLowerCase() !== "playlist";
            });
        })
        .catch(function () {
          return [];
        });
    };

    /* RootlistAPI is the canonical rootlist but answers empty for a beat
       after boot; LibraryAPI still has the same playlists, so one is a
       live fallback for the other. */
    return read(platform.RootlistAPI, {}).then(function (items) {
      if (items.length) return items;
      return read(platform.LibraryAPI, {});
    });
  }

  function fillPlaylists(rail) {
    var target = rail.querySelector(".mb-rail-dynamic .mb-rail-group-items");
    if (!target) return;

    var render = function (items) {
      target.textContent = "";
      if (!items || !items.length) {
        target.appendChild(el("div", { class: "mb-rail-empty", text: "No playlists yet" }));
        return;
      }
      items.slice(0, 40).forEach(function (item) {
        target.appendChild(railItem({ label: item.name, icon: ICONS.playlist, path: item.path }, false));
      });
    };

    if (state.playlists.length) {
      render(state.playlists);
      return;
    }

    var attempt = state.playlistTries;
    fetchPlaylistList().then(function (items) {
      if (items.length) {
        state.playlists = items;
        render(items);
        return;
      }
      if (attempt < 6 && target.isConnected) {
        state.playlistTries = attempt + 1;
        setTimeout(function () {
          if (target.isConnected && !state.playlists.length) fillPlaylists(rail);
        }, 700 + attempt * 350);
        return;
      }
      render([]);
    });
  }

  function syncRailActive(rail) {
    if (!rail) return;
    var path = currentPath();
    var home = isHome();
    var items = Array.prototype.slice.call(rail.querySelectorAll(".mb-rail-item"));
    var matches = [];
    items.forEach(function (node) {
      var target = node.getAttribute("data-path") || "";
      var active = false;
      if (target === "/") active = home;
      else if (target === "/search") active = path.indexOf("/search") === 0;
      else if (target === "/browse/new-releases") active = path.indexOf("/browse") === 0;
      else if (target === "/genre/made-for-x-hub") active = path.indexOf("/genre/") === 0;
      else if (target) active = path === target || path.indexOf(target + "/") === 0;
      node.classList.toggle("is-active", active);
      if (active) matches.push(node);
    });

    /* Several rail entries can resolve to the same page (Songs, Liked Music and
       Liked Songs all land on the collection), so a lone canonical entry takes
       the highlight and the duplicates stay quiet. */
    if (matches.length > 1) {
      var solo = matches.filter(function (node) {
        return node.getAttribute("data-solo") === "1";
      });
      if (solo.length) {
        matches.forEach(function (node) {
          if (solo.indexOf(node) === -1) node.classList.remove("is-active");
        });
      }
    }
  }

  /* ============================================================
     Home data
     ============================================================ */

  var recentCache = null;
  var picksCache = null;
  var shelfCache = null;

  function fmtTime(ms) {
    var total = Math.max(0, Math.round((ms || 0) / 1000));
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function fetchRecent() {
    if (recentCache) return Promise.resolve(recentCache);
    var api = window.Spicetify && Spicetify.Platform && Spicetify.Platform.PlayHistoryAPI;
    if (!api || typeof api.getContents !== "function") {
      return Promise.resolve([]);
    }
    return Promise.resolve(api.getContents({ limit: 24 }))
      .then(function (res) {
        var items = (res && res.items) || [];
        var out = [];
        var seen = {};
        for (var i = 0; i < items.length && out.length < 24; i++) {
          var track = toTrack(items[i]);
          if (!track || seen[track.uri]) continue;
          seen[track.uri] = true;
          out.push(track);
        }
        /* A cold client answers empty for a beat; never freeze that in
           the cache or the shelf can never recover. */
        if (out.length) recentCache = out;
        return out;
      })
      .catch(function () {
        return [];
      });
  }

  function fetchPicks(seen) {
    if (picksCache) return Promise.resolve(picksCache);
    var api = window.Spicetify && Spicetify.Platform && Spicetify.Platform.LibraryAPI;
    if (!api || typeof api.getTracks !== "function") {
      return Promise.resolve([]);
    }
    return Promise.resolve(api.getTracks({ limit: 80, offset: 0 }))
      .then(function (res) {
        var items = (res && res.items) || [];
        var out = [];
        for (var i = 0; i < items.length && out.length < 24; i++) {
          var track = toTrack(items[i]);
          if (!track) continue;
          if (seen && seen[track.uri]) continue;
          seen[track.uri] = true;
          out.push(track);
        }
        if (out.length) picksCache = out;
        return out;
      })
      .catch(function () {
        return [];
      });
  }

  function fetchShelves() {
    if (shelfCache) return Promise.resolve(shelfCache);
    var platform = window.Spicetify && Spicetify.Platform;
    if (!platform) return Promise.resolve([]);

    var pick = function (items, out, seen) {
      for (var i = 0; i < items.length && out.length < 14; i++) {
        var item = items[i];
        if (!item || item.type !== "playlist" || !item.name) continue;
        var path = uriToPath(item.uri);
        if (!path || seen[path]) continue;
        seen[path] = true;
        var owner = (item.owner && (item.owner.name || item.owner.username)) || "";
        /* Spotify sometimes returns the base62 account id instead of a
           display name; show a clean label rather than the hash. */
        if (!owner || /^[a-z0-9]{16,}$/.test(owner)) owner = "Playlist";
        out.push({
          uri: item.uri,
          path: path,
          name: item.name,
          subtitle: owner,
          image: firstImage(item.images),
        });
      }
      return out;
    };

    var read = function (api, args, out, seen) {
      if (!api || typeof api.getContents !== "function") return Promise.resolve(out);
      return Promise.resolve(api.getContents(args))
        .then(function (res) {
          return pick((res && res.items) || [], out, seen);
        })
        .catch(function () {
          return out;
        });
    };

    var seen = {};
    return read(platform.RootlistAPI, {}, [], seen).then(function (out) {
      if (out.length) return out;
      return read(platform.LibraryAPI, {}, out, seen);
    }).then(function (out) {
      if (out.length) shelfCache = out;
      return out;
    });
  }

  /* Platform lists answer empty for a beat after boot. Retry on a bounded
     backoff and only settle on the empty state when the data truly never
     arrives. */
  var RETRY_DELAYS = [600, 1400, 2400, 3600];

  function mountWhenReady(mount, fetcher, build, onEmpty) {
    var attempt = 0;
    var run = function () {
      if (!mount.isConnected) return;
      var settle = function (items) {
        if (!mount.isConnected) return;
        if (items && items.length) {
          mount.appendChild(build(items));
          return;
        }
        if (attempt < RETRY_DELAYS.length) {
          setTimeout(run, RETRY_DELAYS[attempt]);
          attempt += 1;
          return;
        }
        onEmpty();
      };
      Promise.resolve(fetcher()).then(settle, function () {
        settle([]);
      });
    };
    run();
  }

  /* ============================================================
     Home view
     ============================================================ */

  function eqBars() {
    return el("span", { class: "mb-eq", "aria-hidden": "true" }, [
      el("i"),
      el("i"),
      el("i"),
    ]);
  }

  function trackRow(track, options) {
    var table = Boolean(options && options.table);
    var art = el("div", { class: "mb-row-art" }, [
      track.image ? el("img", { src: track.image, alt: "", loading: "lazy" }) : null,
      el("span", { class: "mb-row-scrim" }),
      el("span", { class: "mb-row-play", html: ICONS.play }),
      eqBars(),
    ]);

    var title = el("div", { class: "mb-row-title" }, [
      el("span", { class: "mb-row-name", text: track.name }),
      track.explicit ? el("span", { class: "mb-explicit", text: "E" }) : null,
    ]);

    var row = el(
      "button",
      {
        class: "mb-row" + (table ? " is-table" : ""),
        type: "button",
        "data-uri": track.uri,
        onclick: function () {
          try {
            Spicetify.Player.playUri(track.uri);
          } catch (err) {
            /* player not ready */
          }
        },
      },
      table
        ? [
            art,
            title,
            el("span", { class: "mb-row-artist", text: track.artist }),
            el("span", { class: "mb-row-album", text: track.album }),
          ]
        : [
            art,
            el("div", { class: "mb-row-text" }, [
              title,
              el("div", { class: "mb-row-sub", text: track.artist }),
            ]),
          ]
    );

    /* List rows are wide enough for a right-aligned duration; the compact
       four-up grid is not. */
    if (options && options.time && track.duration) {
      row.appendChild(el("span", { class: "mb-row-time", text: fmtTime(track.duration) }));
    }

    return row;
  }

  function shelfCard(item) {
    return el(
      "button",
      {
        class: "mb-card" + (item.round ? " is-round" : ""),
        type: "button",
        "data-path": item.path || "",
        onclick: function () {
          if (item.path) go(item.path);
        },
      },
      [
        el("div", { class: "mb-card-art" }, [
          item.image
            ? el("img", { src: item.image, alt: "", loading: "lazy" })
            : el("span", { class: "mb-card-initial", text: (item.name || "?").slice(0, 1) }),
          el("span", { class: "mb-card-scrim" }),
          el("span", { class: "mb-card-play", html: ICONS.play }),
        ]),
        el("div", { class: "mb-card-title", text: item.name }),
        el("div", { class: "mb-card-sub", text: item.subtitle || "" }),
      ]
    );
  }

  function syncPlayingRows() {
    var track = currentTrack();
    var uri = (track && track.uri) || "";
    var nodes = document.querySelectorAll(".mb-row[data-uri], .mb-card[data-uri]");
    Array.prototype.forEach.call(nodes, function (node) {
      node.classList.toggle("is-playing", Boolean(uri) && node.getAttribute("data-uri") === uri);
    });
  }

  function sectionHead(title, onMore) {
    return el("div", { class: "mb-sec-head" }, [
      el("h2", { class: "mb-sec-title", text: title }),
      el("button", {
        class: "mb-sec-more",
        type: "button",
        "aria-label": "Show all " + title,
        html: ICONS.chevron,
        onclick: onMore || function () {},
      }),
    ]);
  }

  /* Horizontal rails hide their native scrollbar and expose a pair of
     floating chevrons that only appear while the row can move in that
     direction. One helper serves both the 4-up grids and the card shelf. */
  function attachRailNav(wrap, rail, label, step) {
    var prev = el("button", {
      class: "mb-shelf-nav is-prev",
      type: "button",
      "aria-label": "Scroll " + label + " back",
      html: ICONS.chevronLeft || ICONS.chevron,
      onclick: function () {
        rail.scrollBy({ left: -(step || 640), behavior: "smooth" });
      },
    });

    var next = el("button", {
      class: "mb-shelf-nav is-next",
      type: "button",
      "aria-label": "Scroll " + label,
      html: ICONS.chevron,
      onclick: function () {
        rail.scrollBy({ left: step || 640, behavior: "smooth" });
      },
    });

    var sync = function () {
      var max = rail.scrollWidth - rail.clientWidth - 2;
      var x = rail.scrollLeft;
      prev.classList.toggle("is-shown", x > 2);
      next.classList.toggle("is-shown", x < max);
    };
    rail.addEventListener("scroll", sync, { passive: true });
    requestAnimationFrame(sync);
    wrap.appendChild(prev);
    wrap.appendChild(next);
    return sync;
  }

  function compactSection(title, tracks, morePath) {
    var grid = el("div", { class: "mb-grid4" });
    tracks.forEach(function (track) {
      grid.appendChild(trackRow(track));
    });
    var rail = el("div", { class: "mb-rail-mask" }, [grid]);
    var sync = attachRailNav(rail, grid, title, 620);
    return el("section", { class: "mb-section" }, [
      sectionHead(title, function () {
        go(morePath);
      }),
      rail,
    ]);
  }

  function shelfSection(title, items, morePath) {
    var shelf = el("div", { class: "mb-shelf" });
    items.forEach(function (item) {
      shelf.appendChild(shelfCard(item));
    });
    var wrap = el("div", { class: "mb-shelf-wrap" });
    wrap.appendChild(shelf);
    attachRailNav(wrap, shelf, title, 640);
    return el("section", { class: "mb-section" }, [
      sectionHead(title, function () {
        go(morePath);
      }),
      wrap,
    ]);
  }

  function greeting() {
    var hour = new Date().getHours();
    if (hour < 5) return "Good night";
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  }

  function buildHome() {
    var host = document.querySelector(".Root__main-view");
    if (!host) return;
    var existing = host.querySelector(".mb-home");
    if (existing) existing.remove();

    var scroll = el("div", { class: "mb-home-scroll" });
    var root = el("div", { class: "mb-home" }, [scroll]);
    host.appendChild(root);
    state.home = root;

    scroll.appendChild(
      el("div", { class: "mb-home-head" }, [
        el("h1", { class: "mb-home-greeting", text: "Home" }),
      ])
    );

    var recentMount = el("div", { class: "mb-section-mount" });
    var picksMount = el("div", { class: "mb-section-mount" });
    var shelfMount = el("div", { class: "mb-section-mount" });
    scroll.appendChild(recentMount);
    scroll.appendChild(picksMount);
    scroll.appendChild(shelfMount);

    /* Every platform list can answer empty while the client warms up.
       Each mount retries on a bounded backoff and drops itself only when
       the data really never arrives. */
    var seen = {};
    /* Quick picks excludes whatever Recently Played already shows. Both
       shelves mounting at once race that shared set, so the picks mount
       waits for the recent pass to finish populating it. */
    var recentSeeded = fetchRecent()
      .then(function (tracks) {
        tracks.forEach(function (track) {
          if (track && track.uri) seen[track.uri] = true;
        });
      })
      .catch(function () {
        /* an empty recent shelf leaves seen untouched */
      });

    mountWhenReady(recentMount, fetchRecent, function (tracks) {
      return compactSection("Recently Played", tracks, "/recently-played");
    }, function () {
      recentMount.remove();
    });

    recentSeeded.then(function () {
      mountWhenReady(picksMount, function () {
        return fetchPicks(seen);
      }, function (tracks) {
        return compactSection("Quick picks", tracks, "/collection/tracks");
      }, function () {
        picksMount.remove();
      });
    });

    mountWhenReady(shelfMount, fetchShelves, function (items) {
      return shelfSection("Listen again", items, "/collection/playlists");
    }, function () {
      shelfMount.remove();
    });
  }

  function syncHome() {
    var existing = document.querySelector(".mb-home");
    if (isHome()) {
      if (!existing) buildHome();
    } else if (existing) {
      existing.remove();
      state.home = null;
    }
  }

  /* ============================================================
     Library + browse views
     The stock client leaves several rail destinations blank on 1.3.11
     (/recently-played, /browse/new-releases, /library/*). These views
     mount a real BitChord page from the platform APIs so no rail link
     ever lands on an empty canvas.
     ============================================================ */

  var albumsCache = null;

  function fetchAlbums() {
    if (albumsCache) return Promise.resolve(albumsCache);
    var api = window.Spicetify && Spicetify.Platform && Spicetify.Platform.LibraryAPI;
    if (!api || typeof api.getContents !== "function") return Promise.resolve([]);
    return Promise.resolve(api.getContents({ filters: ["albums"], limit: 100 }))
      .then(function (res) {
        var items = (res && res.items) || [];
        var out = [];
        var seen = {};
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          if (!item || !item.uri || seen[item.uri]) continue;
          seen[item.uri] = true;
          out.push({
            uri: item.uri,
            name: item.name || "",
            path: uriToPath(item.uri),
            image: firstImage(item.images),
            artists: (item.artists || []).filter(function (a) {
              return a && a.uri && a.name;
            }),
            subtitle: (item.artists || [])
              .map(function (a) {
                return a && a.name;
              })
              .filter(Boolean)
              .join(", "),
            addedAt: item.addedAt || "",
          });
        }
        /* New Releases is sourced from the saved-album list, so the newest
           save leads. ISO timestamps sort lexicographically. */
        out.sort(function (a, b) {
          return String(b.addedAt).localeCompare(String(a.addedAt));
        });
        if (out.length) albumsCache = out;
        return out;
      })
      .catch(function () {
        return [];
      });
  }

  var likedCache = null;

  function fetchLiked() {
    if (likedCache) return Promise.resolve(likedCache);
    var api = window.Spicetify && Spicetify.Platform && Spicetify.Platform.LibraryAPI;
    if (!api || typeof api.getTracks !== "function") return Promise.resolve([]);
    return Promise.resolve(api.getTracks({ limit: 300, offset: 0 }))
      .then(function (res) {
        var items = (res && res.items) || [];
        var out = [];
        var seen = {};
        for (var i = 0; i < items.length; i++) {
          var track = toTrack(items[i]);
          if (!track || seen[track.uri]) continue;
          seen[track.uri] = true;
          out.push(track);
        }
        if (out.length) likedCache = out;
        return out;
      })
      .catch(function () {
        return [];
      });
  }

  function artistsFromAlbums(albums) {
    var out = [];
    var seen = {};
    albums.forEach(function (album) {
      var list = album.artists || [];
      list.forEach(function (a) {
        if (!a || !a.uri || seen[a.uri]) return;
        seen[a.uri] = true;
        out.push({
          uri: a.uri,
          name: a.name || "",
          path: uriToPath(a.uri),
          image: "",
          round: true,
          subtitle: "Artist",
        });
      });
    });
    return out;
  }

  function cardGrid(items) {
    var grid = el("div", { class: "mb-card-grid" });
    items.forEach(function (item) {
      grid.appendChild(shelfCard(item));
    });
    return grid;
  }

  function trackGrid(tracks) {
    var grid = el("div", { class: "mb-grid4 is-open" });
    tracks.forEach(function (track) {
      grid.appendChild(trackRow(track));
    });
    return grid;
  }

  /* Liked Songs and other long libraries read top-to-bottom, so they use a
     plain vertical list instead of the four-up home grid. */
  function trackList(tracks) {
    var wrap = el("div", { class: "mb-track-list" });
    wrap.appendChild(
      el("div", { class: "mb-list-head" }, [
        el("span", { class: "mb-list-cell", text: "" }),
        el("span", { class: "mb-list-cell", text: "Song" }),
        el("span", { class: "mb-list-cell", text: "Artist" }),
        el("span", { class: "mb-list-cell", text: "Album" }),
        el("span", { class: "mb-list-cell is-time", text: "Time" }),
      ])
    );
    tracks.forEach(function (track) {
      wrap.appendChild(trackRow(track, { time: true, table: true }));
    });
    return wrap;
  }

  /* ---------- Search ---------- */

  /* This build renders search results as one flat row list with no
     grouping. The theme asks the same persisted GraphQL documents for the
     four buckets and lays them out the way BitChord does. */
  function searchTerm() {
    var path = currentPath();
    var prefix = "/search/";
    if (path.indexOf(prefix) !== 0) return "";
    try {
      return decodeURIComponent(path.slice(prefix.length)).replace(/\+/g, " ").trim();
    } catch (err) {
      return "";
    }
  }

  /* Search can be the first request the app makes after a cold start, and
     the session token has not always landed by then. Two short retries cost
     nothing and keep an empty page from flashing. */
  function searchBucket(name, term, limit, attempt) {
    var defs = Spicetify.GraphQL && Spicetify.GraphQL.Definitions;
    if (!defs || !defs[name]) return Promise.resolve(null);
    var tries = attempt || 0;
    return Spicetify.GraphQL.Request(defs[name], { searchTerm: term, limit: limit, offset: 0 })
      .then(function (res) {
        return (res && res.data && res.data.searchV2) || null;
      })
      .catch(function () {
        if (tries >= 2) return null;
        return new Promise(function (resolve) {
          setTimeout(function () {
            resolve(searchBucket(name, term, limit, tries + 1));
          }, 600 * (tries + 1));
        });
      });
  }

  /* Cover sources arrive pre-sorted by size; take the first one big enough
     to fill a card, otherwise the largest that came back. */
  function artUrl(sources) {
    if (!sources || !sources.length) return "";
    var fallback = "";
    for (var i = 0; i < sources.length; i += 1) {
      var source = sources[i];
      if (!source || !source.url) continue;
      if (!fallback) fallback = source.url;
      if (source.width && source.width >= 300) return source.url;
    }
    return fallback;
  }

  /* Tracks arrive wrapped in `{ item: { data } }`; artists, albums and
     playlists arrive as `{ data }` directly. Accept either shape. */
  function searchItem(wrap) {
    if (!wrap) return null;
    if (wrap.item && wrap.item.data) return wrap.item.data;
    if (wrap.item && wrap.item.uri) return wrap.item;
    return wrap.data || null;
  }

  function mapSearchTracks(bucket) {
    var items = (bucket && bucket.tracksV2 && bucket.tracksV2.items) || [];
    var tracks = [];
    items.forEach(function (wrap) {
      var data = searchItem(wrap);
      if (!data || !data.uri) return;
      var names = ((data.artists && data.artists.items) || [])
        .map(function (artist) {
          return artist && artist.profile && artist.profile.name;
        })
        .filter(Boolean);
      tracks.push({
        uri: data.uri,
        name: data.name || "",
        artist: names.join(", "),
        album: (data.albumOfTrack && data.albumOfTrack.name) || "",
        image: artUrl(data.albumOfTrack && data.albumOfTrack.coverArt && data.albumOfTrack.coverArt.sources),
        duration: (data.duration && data.duration.totalMilliseconds) || 0,
      });
    });
    return tracks;
  }

  function mapSearchArtists(bucket) {
    var items = (bucket && bucket.artists && bucket.artists.items) || [];
    var artists = [];
    items.forEach(function (wrap) {
      var data = searchItem(wrap);
      if (!data || !data.uri) return;
      artists.push({
        name: (data.profile && data.profile.name) || "",
        path: uriToPath(data.uri),
        image: artUrl(data.visuals && data.visuals.avatarImage && data.visuals.avatarImage.sources),
        round: true,
        subtitle: "Artist",
      });
    });
    return artists;
  }

  function mapSearchAlbums(bucket) {
    var items = (bucket && bucket.albumsV2 && bucket.albumsV2.items) || [];
    var albums = [];
    items.forEach(function (wrap) {
      var data = searchItem(wrap);
      if (!data || !data.uri) return;
      var first = (data.artists && data.artists.items && data.artists.items[0]) || null;
      albums.push({
        name: data.name || "",
        path: uriToPath(data.uri),
        image: artUrl(data.coverArt && data.coverArt.sources),
        subtitle: (first && first.profile && first.profile.name) || "",
      });
    });
    return albums;
  }

  function mapSearchPlaylists(bucket) {
    var items = (bucket && bucket.playlists && bucket.playlists.items) || [];
    var playlists = [];
    items.forEach(function (wrap) {
      var data = searchItem(wrap);
      if (!data || !data.uri) return;
      playlists.push({
        name: data.name || "",
        path: uriToPath(data.uri),
        image: artUrl(data.images && data.images.items && data.images.items[0] && data.images.items[0].sources),
        subtitle: (data.ownerV2 && data.ownerV2.data && data.ownerV2.data.name) || "",
      });
    });
    return playlists;
  }

  /* BitChord's top result is a wide card: 90px art on the left, two lines
     of type beside it, and a play disc that only shows on hover. */
  function searchCard(entry) {
    return el(
      "button",
      {
        class: "mb-sr-card",
        type: "button",
        onclick: function () {
          if (entry.path) go(entry.path);
        },
      },
      [
        el("span", { class: "mb-sr-card-art" }, [
          entry.image
            ? el("img", { src: entry.image, alt: "", loading: "lazy" })
            : el("span", { class: "mb-card-initial", text: (entry.name || "?").slice(0, 1) }),
        ]),
        el("span", { class: "mb-sr-card-text" }, [
          el("span", { class: "mb-sr-card-title", text: entry.name }),
          el("span", { class: "mb-sr-card-sub", text: entry.subtitle }),
        ]),
        el("span", { class: "mb-sr-card-play", html: ICONS.play }),
      ]
    );
  }

  function artistTile(artist) {
    return el(
      "button",
      {
        class: "mb-sr-artist",
        type: "button",
        onclick: function () {
          if (artist.path) go(artist.path);
        },
      },
      [
        el("span", { class: "mb-sr-artist-art" }, [
          artist.image ? el("img", { src: artist.image, alt: "", loading: "lazy" }) : null,
        ]),
        el("span", { class: "mb-sr-artist-name", text: artist.name }),
      ]
    );
  }

  function searchSection(title, body) {
    return el("section", { class: "mb-sr-sec" }, [
      el("h2", { class: "mb-sr-head", text: title }),
      body,
    ]);
  }

  function renderSearch(mount, term, attempt, carried) {
    var tries = attempt || 0;
    var cache = carried || [null, null, null, null];
    if (tries === 0) mount.appendChild(el("div", { class: "mb-sr-note", text: "Searching\u2026" }));

    Promise.all([
      searchBucket("searchTracks", term, 20),
      searchBucket("searchArtists", term, 12),
      searchBucket("searchAlbums", term, 12),
      searchBucket("searchPlaylists", term, 12),
    ]).then(function (results) {
      if (!mount.isConnected) return;

      var merged = results.map(function (bucket, index) {
        return bucket || cache[index];
      });
      /* A cold session rejects documents for the first few seconds; ask
         again for whatever is still missing before drawing the page. */
      var missing = merged.some(function (bucket) {
        return !bucket;
      });
      if (missing && tries < 4) {
        setTimeout(function () {
          if (mount.isConnected) renderSearch(mount, term, tries + 1, merged);
        }, 1200 * (tries + 1));
        return;
      }

      mount.textContent = "";

      var tracks = mapSearchTracks(merged[0]);
      var artists = mapSearchArtists(merged[1]);
      var albums = mapSearchAlbums(merged[2]);
      var playlists = mapSearchPlaylists(merged[3]);

      var top = [];
      if (tracks[0]) {
        top.push({
          name: tracks[0].name,
          subtitle: "Song \u00b7 " + tracks[0].artist,
          image: tracks[0].image,
          path: uriToPath(tracks[0].uri),
        });
      }
      if (albums[0]) {
        top.push({
          name: albums[0].name,
          subtitle: "Album \u00b7 " + albums[0].subtitle,
          image: albums[0].image,
          path: albums[0].path,
        });
      }
      if (artists[0]) {
        top.push({ name: artists[0].name, subtitle: "Artist", image: artists[0].image, path: artists[0].path });
      }
      if (playlists[0]) {
        top.push({
          name: playlists[0].name,
          subtitle: "Playlist \u00b7 " + playlists[0].subtitle,
          image: playlists[0].image,
          path: playlists[0].path,
        });
      }

      if (top.length) {
        var topGrid = el("div", { class: "mb-sr-top" });
        top.forEach(function (entry) {
          topGrid.appendChild(searchCard(entry));
        });
        mount.appendChild(searchSection("Top Results", topGrid));
      }

      if (artists.length) {
        var artistRow = el("div", { class: "mb-sr-artists" });
        artists.slice(0, 6).forEach(function (artist) {
          artistRow.appendChild(artistTile(artist));
        });
        mount.appendChild(searchSection("Artists", artistRow));
      }

      if (albums.length) {
        mount.appendChild(searchSection("Albums", cardGrid(albums)));
      }

      if (tracks.length) {
        mount.appendChild(searchSection("Songs", trackList(tracks)));
        syncPlayingRows();
      }

      if (playlists.length) {
        mount.appendChild(searchSection("Playlists", cardGrid(playlists)));
      }

      if (!top.length && !artists.length && !albums.length && !tracks.length && !playlists.length) {
        mount.appendChild(el("div", { class: "mb-empty", text: "No results for \u201c" + term + "\u201d." }));
      }
    });
  }

  /* BitChord's artist page is a full-bleed photo with the name and a single
     white disc near its base, then a four-column Top Songs grid. Encore's page
     is a 264px cover plus a "Popular" list and a "You liked" column, so the
     whole view is rebuilt from the artist document instead of restyled. */
  function renderArtist(mount, artistUri, attempt) {
    var tries = attempt || 0;
    var defs = Spicetify.GraphQL && Spicetify.GraphQL.Definitions;

    var load = defs && defs.queryArtistOverview
      ? Spicetify.GraphQL.Request(defs.queryArtistOverview, {
          uri: artistUri,
          locale: "",
          includePrerelease: true,
        }).then(function (res) {
          return (res && res.data && res.data.artistUnion) || null;
        })
      : Promise.resolve(null);

    load
      .then(function (artist) {
        if (!mount.isConnected) return;
        if (!artist && tries < 3) {
          setTimeout(function () {
            if (mount.isConnected) renderArtist(mount, artistUri, tries + 1);
          }, 900 * (tries + 1));
          return;
        }
        if (!artist) {
          mount.appendChild(el("div", { class: "mb-empty", text: "Couldn't load this artist." }));
          return;
        }

        var name = (artist.profile && artist.profile.name) || "";
        var avatarSources = artist.visuals && artist.visuals.avatarImage && artist.visuals.avatarImage.sources;
        var headerSources = artist.headerImage && artist.headerImage.sources;
        var photo = artUrl(headerSources) || artUrl(avatarSources);

        var hero = el("div", { class: "mb-ar-hero" }, [
          photo
            ? el("div", { class: "mb-ar-photo", style: "background-image:url(" + photo + ")" })
            : el("div", { class: "mb-ar-photo" }),
          el("div", { class: "mb-ar-meta" }, [
            el("h1", { class: "mb-ar-name", text: name }),
            el("button", {
              class: "mb-ar-play",
              type: "button",
              title: "Play",
              "aria-label": "Play " + name,
              html: ICONS.play,
              onclick: function () {
                try {
                  Spicetify.Player.playUri(artist.uri);
                } catch (err) {
                  /* player not ready */
                }
              },
            }),
          ]),
        ]);

        var trackItems = (artist.discography && artist.discography.topTracks && artist.discography.topTracks.items) || [];
        var topTracks = [];
        trackItems.forEach(function (wrap) {
          /* Top tracks arrive as `{ track: {...} }`, unlike the search rows
             that `searchItem` unwraps. */
          var data = (wrap && wrap.track) || searchItem(wrap);
          if (!data || !data.uri) return;
          var names = ((data.artists && data.artists.items) || [])
            .map(function (entry) {
              return entry && entry.profile && entry.profile.name;
            })
            .filter(Boolean);
          topTracks.push({
            uri: data.uri,
            name: data.name || "",
            artist: names.join(", "),
            album: (data.albumOfTrack && data.albumOfTrack.name) || "",
            image: artUrl(data.albumOfTrack && data.albumOfTrack.coverArt && data.albumOfTrack.coverArt.sources),
            duration: (data.duration && data.duration.totalMilliseconds) || 0,
            explicit: Boolean(data.contentRating && data.contentRating.label === "EXPLICIT"),
          });
        });

        var body = el("div", { class: "mb-ar-body" });
        body.appendChild(
          el("h2", { class: "mb-ar-head" }, [
            el("span", { text: "Top Songs" }),
            el("span", { class: "mb-ar-chev", html: ICONS.chevron || "" }),
          ])
        );

        if (topTracks.length) {
          var grid = el("div", { class: "mb-ar-top" });
          topTracks.slice(0, 12).forEach(function (track) {
            grid.appendChild(trackRow(track));
          });
          body.appendChild(grid);
        } else {
          body.appendChild(el("div", { class: "mb-empty", text: "No top tracks yet." }));
        }

        mount.textContent = "";
        mount.appendChild(hero);
        mount.appendChild(body);
        syncPlayingRows();
      })
      .catch(function () {
        if (mount.isConnected) {
          mount.appendChild(el("div", { class: "mb-empty", text: "Couldn't load this artist." }));
        }
      });
  }

  var VIEW_ROUTES = {
    "/recently-played": { title: "Recently Played", kind: "recent" },
    "/browse/new-releases": { title: "New Releases", kind: "albums" },
    "/library": { title: "Playlists", kind: "playlists" },
    "/library/albums": { title: "Albums", kind: "albums" },
    "/library/artists": { title: "Artists", kind: "artists" },
    "/library/playlists": { title: "Playlists", kind: "playlists" },
    "/collection/tracks": { title: "Liked Songs", kind: "liked" },
    "/library/songs": { title: "Songs", kind: "liked" },
    "/now-playing": { title: "Now playing", kind: "nowplaying" },
  };

  function collectionSpec() {
    var path = currentPath();
    if (path === "/genre/made-for-x-hub" || path === "/genre/0JQ5DAt0tbjZptfcdMSKl3") {
      return { title: "Made For You", kind: "playlists", key: "made-for" };
    }
    var artistMatch = /^\/artist\/([A-Za-z0-9]+)$/.exec(path);
    if (artistMatch) {
      return {
        title: "",
        kind: "artist",
        key: "artist:" + artistMatch[1],
        uri: "spotify:artist:" + artistMatch[1],
      };
    }
    var spec = VIEW_ROUTES[path];
    if (!spec) {
      var term = searchTerm();
      if (!term) return null;
      return { title: "", kind: "search", key: "search:" + term, query: term };
    }
    return { title: spec.title, kind: spec.kind, key: path };
  }

  function buildCollectionView(spec) {
    var host = document.querySelector(".Root__main-view");
    if (!host) return;
    var existing = host.querySelector(".mb-view");
    if (existing) existing.remove();

    var scroll = el("div", { class: "mb-view-scroll" });
    var root = el("div", { class: "mb-view", "data-key": spec.key }, [scroll]);
    host.appendChild(root);
    state.view = root;

    if (spec.title) {
      scroll.appendChild(
        el("div", { class: "mb-view-head" }, [
          el("h1", { class: "mb-view-title", text: spec.title }),
        ])
      );
    }

    var mount = el("div", { class: "mb-view-body" });
    scroll.appendChild(mount);

    var empty = function (label) {
      mount.textContent = "";
      mount.appendChild(el("div", { class: "mb-empty", text: label }));
    };

    if (spec.kind === "search") {
      mount.classList.add("mb-sr");
      renderSearch(mount, spec.query);
      return;
    }

    if (spec.kind === "artist") {
      mount.classList.add("mb-ar");
      renderArtist(mount, spec.uri);
      return;
    }

    if (spec.kind === "recent") {
      mountWhenReady(mount, fetchRecent, function (tracks) {
        var list = trackList(tracks);
        syncPlayingRows();
        return list;
      }, function () {
        empty("Nothing played yet.");
      });
      return;
    }

    if (spec.kind === "liked") {
      mountWhenReady(mount, fetchLiked, function (tracks) {
        var list = trackList(tracks);
        syncPlayingRows();
        return list;
      }, function () {
        empty("Nothing liked yet.");
      });
      return;
    }

    if (spec.kind === "albums") {
      mountWhenReady(mount, fetchAlbums, cardGrid, function () {
        empty("No albums saved yet.");
      });
      return;
    }

    if (spec.kind === "artists") {
      mountWhenReady(mount, function () {
        return fetchAlbums().then(artistsFromAlbums);
      }, cardGrid, function () {
        empty("No artists saved yet.");
      });
      return;
    }

    if (spec.kind === "nowplaying") {
      var item = (function () {
        try {
          var data = Spicetify.Player.data;
          return data && data.item ? data.item : null;
        } catch (err) {
          return null;
        }
      })();

      if (!item) {
        empty("Nothing playing.");
        return;
      }

      var npTrack = toTrack(item);
      var art = el("div", { class: "mb-np-art" }, [
        npTrack.image ? el("img", { src: npTrack.image, alt: "", loading: "lazy" }) : null,
      ]);
      var meta = el("div", { class: "mb-np-meta" }, [
        el("div", { class: "mb-np-title", text: npTrack.name }),
        el("div", { class: "mb-np-artist", text: npTrack.artist }),
      ]);
      var lyricCol = el("div", { class: "mb-np-lyrics" });

      mount.appendChild(el("div", { class: "mb-np" }, [art, meta, lyricCol]));

      fetchLyrics(item).then(function (lines) {
        lyricCol.textContent = "";
        if (!lines || !lines.length) {
          lyricCol.appendChild(el("div", { class: "mb-empty", text: "No synced lyrics for this one." }));
          return;
        }
        lines.forEach(function (line, index) {
          lyricCol.appendChild(
            el("div", {
              class: "mb-np-line" + (index === 0 ? " is-active" : ""),
              text: line.text,
            })
          );
        });
      });
      return;
    }

    mountWhenReady(mount, fetchShelves, cardGrid, function () {
      empty("No playlists yet.");
    });
  }

  function syncOwnedViews() {
    var home = document.querySelector(".mb-home");
    var view = document.querySelector(".mb-view");
    var spec = collectionSpec();

    if (isHome()) {
      if (view) view.remove();
      state.view = null;
      if (!home) buildHome();
      return;
    }

    if (home) {
      home.remove();
      state.home = null;
    }

    if (!spec) {
      if (view) view.remove();
      state.view = null;
      return;
    }

    if (!view || view.getAttribute("data-key") !== spec.key) {
      buildCollectionView(spec);
    }
  }

  /* ============================================================
     Lyrics
     ============================================================ */

  var LYRIC_CACHE_LIMIT = 80;
  var lyricCache = new Map();
  var lyricPending = new Map();

  function rememberLyrics(key, lines) {
    if (lyricCache.size >= LYRIC_CACHE_LIMIT) {
      var oldest = lyricCache.keys().next().value;
      lyricCache.delete(oldest);
    }
    lyricCache.set(key, lines);
  }

  function cleanTitle(raw) {
    return (raw || "")
      .replace(/\s*[([][^)\]]*(remaster|version|edit|mix|live|feat)[^)\]]*[)\]]/gi, "")
      .replace(/\s*-\s*(remaster(ed)?|radio edit|single version).*$/gi, "")
      .trim();
  }

  function parseLrc(raw) {
    if (!raw) return [];
    var out = [];
    var lines = raw.split(/\r?\n/);
    var stamp = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

    lines.forEach(function (line) {
      var text = line.replace(stamp, "").trim();
      stamp.lastIndex = 0;
      var match;
      while ((match = stamp.exec(line))) {
        var minutes = parseInt(match[1], 10);
        var seconds = parseInt(match[2], 10);
        var frac = match[3] ? parseInt(match[3], 10) : 0;
        if (match[3] && match[3].length === 2) frac *= 10;
        if (!text) continue;
        out.push({ time: minutes * 60 + seconds + frac / 1000, text: text });
      }
    });

    out.sort(function (a, b) {
      return a.time - b.time;
    });
    return out;
  }

  function fetchLyrics(track) {
    if (!track) return Promise.resolve([]);
    var key = track.uri;
    if (lyricCache.has(key)) return Promise.resolve(lyricCache.get(key));
    if (lyricPending.has(key)) return lyricPending.get(key);

    var artist = artistLine(track);
    var title = cleanTitle(track.name);
    var query =
      "https://lrclib.net/api/search?track_name=" +
      encodeURIComponent(title) +
      "&artist_name=" +
      encodeURIComponent(artist);

    var request = fetch(query)
      .then(function (res) {
        return res.json();
      })
      .then(function (list) {
        if (!Array.isArray(list) || !list.length) return [];
        var synced = list.filter(function (item) {
          return item && item.syncedLyrics;
        });
        if (!synced.length) return [];
        return parseLrc(synced[0].syncedLyrics);
      })
      .catch(function () {
        return [];
      })
      .then(function (parsed) {
        lyricPending.delete(key);
        /* A miss is cached too: opening the sheet twice on the same
           instrumental must not hit lrclib twice. */
        rememberLyrics(key, parsed);
        return parsed;
      });

    lyricPending.set(key, request);
    return request;
  }

  /* ============================================================
     Now playing sheet
     ============================================================ */

  function currentTrack() {
    try {
      var data = Spicetify.Player.data;
      return (data && data.item) || null;
    } catch (err) {
      return null;
    }
  }

  function trackArt(track) {
    var images = (track && track.album && track.album.images) || (track && track.images) || [];
    var url = firstImage(images, 640);
    if (url) return url;
    var meta = (track && track.metadata) || {};
    return normalizeImage(meta.image_url || meta.album_image_url || "");
  }

  function buildSheet() {
    if (state.sheet) return state.sheet;

    var art = el("div", { class: "mb-sheet-art" });
    var title = el("div", { class: "mb-sheet-title" });
    var artist = el("div", { class: "mb-sheet-artist" });
    var lyricWrap = el("div", { class: "mb-sheet-lyrics" });
    var backdrop = el("div", { class: "mb-sheet-backdrop" });

    var fill = el("div", { class: "mb-sheet-fill" });
    var bar = el("div", { class: "mb-sheet-bar" }, [fill]);
    bar.addEventListener("click", function (event) {
      var rect = bar.getBoundingClientRect();
      if (!rect.width) return;
      var ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
      try {
        Spicetify.Player.seek(Math.round(ratio * (Spicetify.Player.getDuration() || 0)));
      } catch (err) {
        /* player not ready */
      }
    });

    var timeCur = el("span", { class: "mb-sheet-time", text: "0:00" });
    var timeDur = el("span", { class: "mb-sheet-time", text: "0:00" });

    var playBtn = el("button", {
      class: "mb-sheet-play",
      type: "button",
      "aria-label": "Play",
      html: ICONS.play,
      onclick: function () {
        try {
          Spicetify.Player.togglePlay();
        } catch (err) {
          /* player not ready */
        }
      },
    });

    function transportBtn(label, icon, action) {
      return el("button", {
        class: "mb-sheet-btn",
        type: "button",
        "aria-label": label,
        title: label,
        html: icon,
        onclick: function () {
          try {
            if (typeof Spicetify.Player[action] === "function") Spicetify.Player[action]();
          } catch (err) {
            /* player not ready */
          }
        },
      });
    }

    var shuffleBtn = transportBtn("Shuffle", ICONS.shuffle, "toggleShuffle");
    var repeatBtn = transportBtn("Repeat", ICONS.repeat, "toggleRepeat");

    var controls = el("div", { class: "mb-sheet-controls" }, [
      el("div", { class: "mb-sheet-times" }, [timeCur, bar, timeDur]),
      el("div", { class: "mb-sheet-transport" }, [
        shuffleBtn,
        transportBtn("Previous", ICONS.prev, "back"),
        playBtn,
        transportBtn("Next", ICONS.next, "next"),
        repeatBtn,
      ]),
    ]);

    var close = el("button", {
      class: "mb-sheet-close",
      type: "button",
      "aria-label": "Close now playing",
      html: ICONS.close,
      onclick: function () {
        toggleSheet(false);
      },
    });

    var inner = el("div", { class: "mb-sheet-inner" }, [
      el("div", { class: "mb-sheet-left" }, [art, title, artist, controls]),
      el("div", { class: "mb-sheet-right" }, [lyricWrap]),
    ]);

    var root = el("div", { class: "mb-sheet", "aria-hidden": "true" }, [backdrop, close, inner]);
    root.addEventListener("click", function (event) {
      if (event.target === root) toggleSheet(false);
    });

    document.body.appendChild(root);
    state.sheet = {
      root: root,
      art: art,
      title: title,
      artist: artist,
      lyrics: lyricWrap,
      backdrop: backdrop,
      controls: controls,
      fill: fill,
      timeCur: timeCur,
      timeDur: timeDur,
      playBtn: playBtn,
      shuffleBtn: shuffleBtn,
      repeatBtn: repeatBtn,
      lines: [],
      active: -1,
      token: 0,
    };
    return state.sheet;
  }

  function toggleSheet(open) {
    var sheet = buildSheet();
    state.sheetOpen = open;
    sheet.root.classList.toggle("is-open", open);
    sheet.root.setAttribute("aria-hidden", open ? "false" : "true");
    if (open) renderSheet();
  }

  function renderSheet() {
    var sheet = state.sheet;
    if (!sheet) return;
    var track = currentTrack();
    if (!track) {
      sheet.title.textContent = "Nothing playing";
      sheet.artist.textContent = "";
      sheet.lyrics.textContent = "";
      return;
    }

    var image = trackArt(track);
    if (image) sheet.art.style.backgroundImage = 'url("' + image + '")';
    sheet.title.textContent = track.name || "";
    sheet.artist.textContent = artistLine(track);
    if (image) {
      sheet.backdrop.style.backgroundImage = 'url("' + image + '")';
      applyTint(image);
    }

    var token = (sheet.token = sheet.token + 1);
    sheet.lyrics.textContent = "";
    fetchLyrics(track).then(function (lines) {
      if (!sheet || sheet.token !== token) return;
      sheet.lines = lines;
      sheet.active = -1;
      if (!lines.length) {
        sheet.lyrics.appendChild(
          el("div", { class: "mb-lyric-empty", text: "No synced lyrics for this one." })
        );
        return;
      }
      lines.forEach(function (line, index) {
        var node = el("div", { class: "mb-lyric-line", "data-index": index }, [
          el("span", { class: "mb-lyric-text", text: line.text }),
        ]);
        node.addEventListener("click", function () {
          try {
            Spicetify.Player.seek(Math.round(line.time * 1000));
          } catch (err) {
            /* seek unsupported */
          }
        });
        sheet.lyrics.appendChild(node);
      });
      syncSheet();
    });
  }

  function syncSheet() {
    var sheet = state.sheet;
    if (!sheet || !state.sheetOpen || !sheet.lines.length) return;
    var ms = 0;
    try {
      ms = Spicetify.Player.getProgress() || 0;
    } catch (err) {
      return;
    }
    var seconds = ms / 1000;
    var next = -1;
    for (var i = 0; i < sheet.lines.length; i++) {
      if (sheet.lines[i].time <= seconds) next = i;
      else break;
    }
    if (next === sheet.active) return;
    sheet.active = next;
    var nodes = sheet.lyrics.children;
    for (var j = 0; j < nodes.length; j++) {
      var node = nodes[j];
      if (!node.classList) continue;
      node.classList.toggle("is-active", j === next);
      node.classList.toggle("is-past", j < next);
    }
    var activeNode = nodes[next];
    var box = sheet.lyrics;
    if (!activeNode || !box) return;
    /* scrollIntoView walks every scrollable ancestor, so it also moves the
       page behind the sheet. Center the line inside the lyric box only. */
    var nodeRect = activeNode.getBoundingClientRect();
    var boxRect = box.getBoundingClientRect();
    var target = box.scrollTop + (nodeRect.top - boxRect.top) - (box.clientHeight - nodeRect.height) / 2;
    var max = box.scrollHeight - box.clientHeight;
    if (target < 0) target = 0;
    if (target > max) target = max;
    if (Math.abs(box.scrollTop - target) < 2) return;
    box.scrollTo({ top: target, behavior: "smooth" });
  }

  /* ============================================================
     Queue drawer
     ============================================================ */

  function queueTrack(entry) {
    var ct = entry && entry.contextTrack ? entry.contextTrack : entry;
    if (!ct || !ct.uri) return null;
    var meta = ct.metadata || {};
    return {
      uri: ct.uri,
      name: meta.title || ct.name || "",
      artist: meta.artist_name || "",
      image: normalizeImage(meta.image_url || meta.album_image_url || ""),
      explicit: meta.is_explicit === "true",
    };
  }

  function queueRows() {
    var q = window.Spicetify && Spicetify.Queue;
    if (!q) return [];
    var rows = [];
    var now = queueTrack(q.track);
    if (now) rows.push({ track: now, kind: "now" });
    (q.nextTracks || []).forEach(function (entry) {
      var track = queueTrack(entry);
      if (track) rows.push({ track: track, kind: "next" });
    });
    return rows.slice(0, 60);
  }

  function buildQueue() {
    if (state.queue) return state.queue;
    var list = el("div", { class: "mb-queue-list" });
    var head = el("div", { class: "mb-queue-head" }, [
      el("div", { class: "mb-queue-title", text: "Queue" }),
      el("button", {
        class: "mb-queue-close",
        type: "button",
        "aria-label": "Close queue",
        html: ICONS.close,
        onclick: function () {
          toggleQueue(false);
        },
      }),
    ]);
    var root = el("div", { class: "mb-queue", "aria-hidden": "true" }, [head, list]);
    document.body.appendChild(root);
    state.queue = { root: root, list: list };
    return state.queue;
  }

  function renderQueue() {
    var drawer = buildQueue();
    drawer.list.textContent = "";
    var rows = queueRows();
    if (!rows.length) {
      drawer.list.appendChild(el("div", { class: "mb-queue-empty", text: "Queue is empty." }));
      return;
    }
    rows.forEach(function (row) {
      drawer.list.appendChild(
        el(
          "button",
          {
            class: "mb-queue-row" + (row.kind === "now" ? " is-now" : ""),
            type: "button",
            onclick: function () {
              try {
                Spicetify.Player.playUri(row.track.uri);
              } catch (err) {
                /* player not ready */
              }
            },
          },
          [
            el("div", { class: "mb-queue-art" }, [
              row.track.image ? el("img", { src: row.track.image, alt: "", loading: "lazy" }) : null,
            ]),
            el("div", { class: "mb-queue-text" }, [
              el("div", { class: "mb-queue-name", text: row.track.name }),
              el("div", { class: "mb-queue-sub", text: row.track.artist }),
            ]),
          ]
        )
      );
    });
  }

  function toggleQueue(open) {
    var drawer = buildQueue();
    state.queueOpen = open;
    drawer.root.classList.toggle("is-open", open);
    drawer.root.setAttribute("aria-hidden", open ? "false" : "true");
    if (open) {
      renderQueue();
      toggleSheet(false);
    }
  }

  /* ============================================================
     Progress interpolation
     ============================================================ */

  var lastProgress = 0;
  var lastStamp = 0;

  function tick() {
    if (document.hidden) {
      requestAnimationFrame(tick);
      return;
    }

    var now = performance.now();
    try {
      var playing = Spicetify.Player.isPlaying();
      var reported = Spicetify.Player.getProgress() || 0;
      var duration = Spicetify.Player.getDuration() || 0;

      if (!lastStamp || Math.abs(reported - lastProgress) > 700) {
        lastProgress = reported;
        lastStamp = now;
      } else if (playing) {
        lastProgress = reported;
        lastStamp = now;
      }

      var value = lastProgress;
      if (playing) value += now - lastStamp;
      if (duration > 0) value = Math.min(value, duration);

      var pct = duration > 0 ? (value / duration) * 100 : 0;
      /* 10 Hz is invisible on a 2px bar and keeps the frosted pill from
         repainting every frame; the fill itself is a composited scaleX. */
      if (!state.progressStamp || now - state.progressStamp >= 100) {
        state.progressStamp = now;
        var carrier = state.progressCarrier;
        if (!carrier || !carrier.isConnected) {
          carrier = document.querySelector(
            ".Root__now-playing-bar aside.main-nowPlayingBar-container"
          );
          state.progressCarrier = carrier;
        }
        if (carrier) {
          carrier.style.setProperty("--mb-progress-ratio", (pct / 100).toFixed(4));
        }
      }

      var sheet = state.sheet;
      var second = Math.floor(value / 1000);
      if (sheet && state.sheetOpen && second !== state.lastSecond) {
        state.lastSecond = second;
        sheet.fill.style.width = pct.toFixed(2) + "%";
        sheet.timeCur.textContent = fmtTime(value);
        sheet.timeDur.textContent = fmtTime(duration);
        try {
          if (typeof Spicetify.Player.getShuffle === "function") {
            sheet.shuffleBtn.classList.toggle("is-on", Boolean(Spicetify.Player.getShuffle()));
          }
          if (typeof Spicetify.Player.getRepeat === "function") {
            sheet.repeatBtn.classList.toggle("is-on", Spicetify.Player.getRepeat() !== 0);
          }
        } catch (err) {
          /* state getters unavailable in this build */
        }
        syncSheet();
      }
    } catch (err) {
      /* player not ready */
    }
    requestAnimationFrame(tick);
  }

  /* ============================================================
     Player wiring
     ============================================================ */

  function pillButton(label, icon, onClick) {
    return el("button", {
      class: "mb-pill-btn",
      type: "button",
      "aria-label": label,
      title: label,
      html: icon,
      onclick: onClick,
    });
  }

  function toggleLike() {
    var track = currentTrack();
    var api = window.Spicetify && Spicetify.Platform && Spicetify.Platform.LibraryAPI;
    if (!track || !api) return;
    var uri = track.uri;
    Promise.resolve(api.contains({ uris: [uri] }))
      .then(function (res) {
        var liked = Array.isArray(res) ? res[0] : res && res[0];
        var op = liked ? api.remove : api.add;
        return Promise.resolve(op({ uris: [uri] })).then(function () {
          return liked;
        });
      })
      .then(function (liked) {
        var node = document.querySelector(".Root__now-playing-bar .mb-pill-btn[data-like]");
        if (node) {
          node.classList.toggle("is-liked", !liked);
          node.innerHTML = !liked ? ICONS.heartFill : ICONS.heart;
        }
      })
      .catch(function () {
        /* library write failed: leave the button as it was */
      });
  }

  function findPlayButton(root) {
    /* Newer builds expose a stable test id; older ones only carry the
       player-controls wrapper. Try the id first, then fall back. */
    var direct = root.querySelector('button[data-testid="control-button-playpause"]');
    if (direct) return direct;
    var buttons = root.querySelectorAll(".player-controls__buttons button");
    for (var i = 0; i < buttons.length; i++) {
      var label = buttons[i].getAttribute("aria-label") || "";
      if (label === "Play" || label === "Pause") return buttons[i];
    }
    return null;
  }

  /* Spotify draws its play/pause as a filled disc. The pill wants a crisp
     borderless glyph. The stock button is left intact so React keeps
     ownership of its children; the class drives a CSS mask instead. */
  function paintPlayButton() {
    var root = document.querySelector(".Root__now-playing-bar");
    if (!root) return null;
    var btn = findPlayButton(root);
    if (!btn) return null;
    var playing = false;
    try {
      playing = Spicetify.Player.isPlaying();
    } catch (err) {
      playing = btn.getAttribute("aria-label") === "Pause";
    }
    btn.classList.add("mb-play-btn");
    btn.classList.toggle("is-playing", playing);
    return btn;
  }

  function volumePopover() {
    var wrap = el("div", { class: "mb-volume" });
    var btn = el("button", {
      class: "mb-pill-btn mb-volume-btn",
      type: "button",
      "aria-label": "Volume",
      title: "Volume",
      html: ICONS.volume,
    });
    var pop = el("div", { class: "mb-volume-pop" });
    var range = el("input", {
      class: "mb-volume-range",
      type: "range",
      min: "0",
      max: "1",
      step: "0.01",
      "aria-label": "Volume level",
    });

    var read = function () {
      try {
        var v = Spicetify.Player.getVolume();
        range.value = String(typeof v === "number" ? v : 0.6);
      } catch (err) {
        range.value = "0.6";
      }
    };
    read();

    range.addEventListener("input", function () {
      try {
        Spicetify.Player.setVolume(Number(range.value));
      } catch (err) {
        /* volume api unavailable */
      }
    });

    btn.addEventListener("click", function (event) {
      event.stopPropagation();
      wrap.classList.toggle("is-open");
      read();
    });
    pop.appendChild(range);
    wrap.appendChild(btn);
    wrap.appendChild(pop);
    return wrap;
  }

  function wireProgressScrub(pillBox) {
    var bar = pillBox.querySelector(".mb-progress");
    if (!bar || bar.dataset.mbScrub) return;
    bar.dataset.mbScrub = "1";

    var seek = function (event) {
      var duration = 0;
      try {
        duration = Spicetify.Player.getDuration() || 0;
      } catch (err) {
        duration = 0;
      }
      if (!duration) return;
      var rect = bar.getBoundingClientRect();
      var ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
      try {
        Spicetify.Player.seek(ratio * duration);
      } catch (err) {
        /* seek unavailable */
      }
    };

    bar.addEventListener("pointerdown", function (event) {
      event.preventDefault();
      try {
        bar.setPointerCapture(event.pointerId);
      } catch (err) {
        /* capture unsupported for this pointer */
      }
      bar.dataset.mbDrag = "1";
      seek(event);
    });
    bar.addEventListener("pointermove", function (event) {
      if (bar.dataset.mbDrag !== "1") return;
      seek(event);
    });
    bar.addEventListener("pointerup", function (event) {
      bar.dataset.mbDrag = "0";
      try {
        bar.releasePointerCapture(event.pointerId);
      } catch (err) {
        /* already released */
      }
    });
  }

  function wirePlayer() {
    var bar = document.querySelector(".Root__now-playing-bar");
    if (!bar) return;

    var left = bar.querySelector(".main-nowPlayingBar-left");
    if (left && !left.dataset.mbBound) {
      left.dataset.mbBound = "1";
      left.addEventListener("click", function (event) {
        var target = event.target;
        if (target.closest("button") && !target.closest("[data-testid='now-playing-widget-v2']")) {
          return;
        }
        toggleSheet(true);
      });
    }

    var pillBox = bar.querySelector("aside.main-nowPlayingBar-container");
    if (pillBox && !pillBox.querySelector(".mb-progress")) {
      pillBox.appendChild(el("div", { class: "mb-progress" }));
    }
    if (pillBox) wireProgressScrub(pillBox);

    paintPlayButton();

    var extras = bar.querySelector(".main-nowPlayingBar-extraControls");
    /* React owns this row and will happily swap its children out on a
       track change. Key the guard on the cluster itself, not on a latch,
       so a wiped row is repopulated in the right order. */
    if (extras && !extras.querySelector(".mb-pill-btn[data-like]")) {
      var openMore = function () {
        var menu = Spicetify.Platform && Spicetify.Platform.ContextMenu;
        var track = currentTrack();
        if (menu && typeof menu.show === "function" && track) {
          try {
            menu.show({ uri: track.uri, trigger: "pill-more" });
            return;
          } catch (err) {
            /* context menu api differs per build */
          }
        }
        toggleQueue(!state.queueOpen);
      };

      var openVesper = function () {
        document.dispatchEvent(
          new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true })
        );
      };

      var like = pillButton("Like", ICONS.heart, toggleLike);
      like.setAttribute("data-like", "1");

      var cluster = [
        like,
        pillButton("More options", ICONS.more, openMore),
        pillButton("Lyrics", ICONS.lyrics, function () {
          go("/mirage-lyrics");
        }),
        pillButton("Queue", ICONS.queue, function () {
          toggleQueue(!state.queueOpen);
        }),
        pillButton("Vesper", ICONS.wave, openVesper),
        volumePopover(),
      ];

      /* Prepend in reverse so the visual order matches the cluster. */
      for (var c = cluster.length - 1; c >= 0; c--) {
        extras.insertBefore(cluster[c], extras.firstChild);
      }
    }
  }

  /* ============================================================
     Settings, appearance, custom background
     ============================================================ */

  var SETTINGS_KEY = "mirage:settings";
  var ASSET_DB = "mirage-assets";
  var ASSET_STORE = "files";
  var ASSET_KEY = "background";

  var ACCENT_PRESETS = [
    { id: "coral", label: "Coral", value: "#FA586A" },
    { id: "ice", label: "Ice Blue", value: "#6FB7FF" },
    { id: "emerald", label: "Emerald", value: "#34D399" },
    { id: "violet", label: "Violet", value: "#A78BFA" },
    { id: "amber", label: "Amber", value: "#FBBF24" },
    { id: "mono", label: "Monochrome", value: "#E8E8EC" },
  ];

  var SETTINGS_DEFAULT = {
    accent: "#FA586A",
    bgType: "none",
    bgUrl: "",
    bgOpacity: 0.55,
    bgDim: 0.35,
    bgBlur: 18,
  };

  function loadSettings() {
    var out = Object.assign({}, SETTINGS_DEFAULT);
    try {
      var raw = Spicetify.LocalStorage.get(SETTINGS_KEY);
      if (!raw) return out;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        Object.keys(SETTINGS_DEFAULT).forEach(function (key) {
          if (parsed[key] !== undefined && parsed[key] !== null) out[key] = parsed[key];
        });
      }
    } catch (err) {
      /* corrupted settings fall back to defaults */
    }
    return out;
  }

  function saveSettings() {
    try {
      Spicetify.LocalStorage.set(SETTINGS_KEY, JSON.stringify(settings));
    } catch (err) {
      /* storage disabled: keep the session live */
    }
  }

  var settings = loadSettings();

  function applyAccent(hex) {
    var value = String(hex || "").trim();
    if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) return;
    document.documentElement.style.setProperty("--mirage-accent", value);
    document.documentElement.style.setProperty("--mb-accent", value);
  }

  /* ---------- Background engine ---------- */

  function idbOpen() {
    return new Promise(function (resolve, reject) {
      var request = indexedDB.open(ASSET_DB, 1);
      request.onupgradeneeded = function () {
        if (!request.result.objectStoreNames.contains(ASSET_STORE)) {
          request.result.createObjectStore(ASSET_STORE);
        }
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error);
      };
    });
  }

  function idbPut(key, value) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(ASSET_STORE, "readwrite");
        tx.objectStore(ASSET_STORE).put(value, key);
        tx.oncomplete = function () {
          db.close();
          resolve(true);
        };
        tx.onerror = function () {
          db.close();
          reject(tx.error);
        };
      });
    });
  }

  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(ASSET_STORE, "readonly");
        var request = tx.objectStore(ASSET_STORE).get(key);
        request.onsuccess = function () {
          db.close();
          resolve(request.result || null);
        };
        request.onerror = function () {
          db.close();
          reject(request.error);
        };
      });
    });
  }

  function idbDelete(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(ASSET_STORE, "readwrite");
        tx.objectStore(ASSET_STORE).delete(key);
        tx.oncomplete = function () {
          db.close();
          resolve(true);
        };
        tx.onerror = function () {
          db.close();
          resolve(false);
        };
      });
    });
  }

  var bgObjectUrl = "";

  function bgMount() {
    if (state.background && state.background.parentNode) return state.background;
    var node = el("div", { class: "mb-bg", "aria-hidden": "true" }, [
      el("div", { class: "mb-bg-media" }),
    ]);
    /* First child of body: the shell paints above it in the same stacking
       context without needing a z-index on the app root. */
    document.body.insertBefore(node, document.body.firstChild);
    state.background = node;

    document.addEventListener("visibilitychange", function () {
      var video = node.querySelector("video");
      if (!video) return;
      if (document.hidden) {
        try {
          video.pause();
        } catch (err) {
          /* already paused */
        }
      } else {
        Promise.resolve(video.play()).catch(function () {});
      }
    });

    return node;
  }

  function bgRelease() {
    if (bgObjectUrl) {
      URL.revokeObjectURL(bgObjectUrl);
      bgObjectUrl = "";
    }
  }

  function bgPaint(src, kind) {
    var node = bgMount();
    var media = node.querySelector(".mb-bg-media");
    media.textContent = "";
    node.classList.remove("mb-bg-image", "mb-bg-video");
    node.classList.remove("is-on");
    document.body.classList.remove("mb-has-bg");

    if (!src || settings.bgType === "none") {
      bgStyle();
      return;
    }

    var loadTimer = 0;
    var settled = false;

    var settle = function () {
      if (settled) return;
      settled = true;
      if (loadTimer) clearTimeout(loadTimer);
    };

    var onLoad = function () {
      settle();
      node.classList.add("is-on");
      document.body.classList.add("mb-has-bg");
      bgStyle();
    };

    var onError = function () {
      settle();
      /* Load failed ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â clear the broken media, keep bg off, and fall back to
         stock dark surfaces so the UI never goes fully transparent. */
      media.textContent = "";
      node.classList.remove("mb-bg-image", "mb-bg-video");
      node.classList.remove("is-on");
      document.body.classList.remove("mb-has-bg");
      bgStyle();
    };

    /* Safety timeout: if the media hasn't loaded in 8s, give up and restore
       stock surfaces. Prevents a stuck transparent shell on slow/flaky loads. */
    loadTimer = setTimeout(function () {
      if (!settled) {
        onError();
      }
    }, 8000);

    if (kind === "video") {
      var video = el("video", {
        src: src,
        muted: true,
        loop: true,
        autoplay: true,
        playsinline: true,
        oncanplay: onLoad,
        onerror: onError,
      });
      media.appendChild(video);
      node.classList.add("mb-bg-video");
    } else {
      var img = el("img", { src: src, alt: "", onload: onLoad, onerror: onError });
      media.appendChild(img);
      node.classList.add("mb-bg-image");
    }
  }

  function bgStyle() {
    if (!state.background) return;
    var style = state.background.style;
    style.setProperty("--mb-bg-opacity", String(settings.bgOpacity));
    style.setProperty("--mb-bg-dim", String(settings.bgDim));
    style.setProperty("--mb-bg-blur", settings.bgBlur + "px");
  }

  function bgRestore() {
    bgRelease();
    if (settings.bgType === "none") {
      bgPaint("", "image");
      return;
    }
    if (settings.bgType === "url") {
      bgPaint(settings.bgUrl || "", /\.(mp4|webm|ogv)(\?|$)/i.test(settings.bgUrl || "") ? "video" : "image");
      return;
    }
    idbGet(ASSET_KEY)
      .then(function (blob) {
        if (!blob) return;
        try {
          bgObjectUrl = URL.createObjectURL(blob);
        } catch (err) {
          /* corrupted blob ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â treat as no background */
          return;
        }
        bgPaint(bgObjectUrl, /^video\//.test(blob.type) ? "video" : "image");
      })
      .catch(function () {
        /* private mode blocks indexedDB ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â keep stock surfaces */
      });
  }

  function bgSetUrl(url) {
    settings.bgType = url ? "url" : "none";
    settings.bgUrl = url || "";
    saveSettings();
    bgRestore();
  }

  function bgSetFile(file) {
    if (!file) return;
    idbPut(ASSET_KEY, file)
      .then(function () {
        settings.bgType = "file";
        saveSettings();
        bgRestore();
      })
      .catch(function () {
        /* quota or private mode */
      });
  }

  function bgClear() {
    settings.bgType = "none";
    settings.bgUrl = "";
    saveSettings();
    bgRelease();
    idbDelete(ASSET_KEY).catch(function () {});
    if (state.background) {
      state.background.querySelector(".mb-bg-media").textContent = "";
      state.background.classList.remove("is-on", "mb-bg-image", "mb-bg-video");
    }
    document.body.classList.remove("mb-has-bg");
  }

  /* ---------- Settings modal ---------- */

  function closeSettings() {
    if (!state.settings) return;
    state.settings.remove();
    state.settings = null;
  }

  function openSettings() {
    closeSettings();

    var overlay = el("div", { class: "mb-modal", role: "dialog", "aria-modal": "true" });
    var tab = "appearance";

    var swatches = el("div", { class: "mb-swatches" });
    var hexInput = el("input", {
      class: "mb-input",
      type: "text",
      spellcheck: "false",
      maxlength: "7",
      placeholder: "#FA586A",
    });

    function paintSwatches() {
      swatches.textContent = "";
      ACCENT_PRESETS.forEach(function (preset) {
        var active = String(settings.accent).toLowerCase() === preset.value.toLowerCase();
        swatches.appendChild(
          el("button", {
            class: "mb-swatch" + (active ? " is-active" : ""),
            type: "button",
            title: preset.label,
            "aria-label": preset.label,
            style: { background: preset.value },
            onclick: function () {
              settings.accent = preset.value;
              saveSettings();
              applyAccent(preset.value);
              hexInput.value = preset.value;
              paintSwatches();
            },
          })
        );
      });
    }

    paintSwatches();
    hexInput.value = settings.accent;

    hexInput.addEventListener("input", function () {
      var value = hexInput.value.trim();
      if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) return;
      settings.accent = value;
      saveSettings();
      applyAccent(value);
      paintSwatches();
    });

    var appearancePane = el("div", { class: "mb-pane" }, [
      el("div", { class: "mb-field" }, [
        el("div", { class: "mb-field-label", text: "Accent" }),
        swatches,
        el("div", { class: "mb-note", text: "Sets the progress fill, active rail item, and highlights." }),
      ]),
      el("div", { class: "mb-field" }, [
        el("div", { class: "mb-field-label", text: "Custom hex" }),
        hexInput,
      ]),
    ]);

    var urlInput = el("input", {
      class: "mb-input",
      type: "text",
      spellcheck: "false",
      placeholder: "https://... image, gif, mp4, webm",
    });
    urlInput.value = settings.bgType === "url" ? settings.bgUrl || "" : "";

    var fileStatus = el("div", {
      class: "mb-note",
      text: settings.bgType === "file" ? "Local file loaded." : "No local file loaded.",
    });

    var opacityOut = el("span", { class: "mb-range-out", text: Math.round(settings.bgOpacity * 100) + "%" });
    var dimOut = el("span", { class: "mb-range-out", text: Math.round(settings.bgDim * 100) + "%" });
    var blurOut = el("span", { class: "mb-range-out", text: Math.round(settings.bgBlur) + "px" });

    function slider(min, max, step, value, onInput, out) {
      return el("input", {
        class: "mb-range",
        type: "range",
        min: String(min),
        max: String(max),
        step: String(step),
        value: String(value),
        oninput: function (event) {
          var next = Number(event.target.value);
          onInput(next);
          if (out) out.textContent = String(next) + (max === 100 && step < 1 ? "%" : "");
        },
      });
    }

    var opacityRange = slider(0, 1, 0.01, settings.bgOpacity, function (value) {
      settings.bgOpacity = value;
      opacityOut.textContent = Math.round(value * 100) + "%";
      saveSettings();
      bgStyle();
    }, null);

    var dimRange = slider(0, 1, 0.01, settings.bgDim, function (value) {
      settings.bgDim = value;
      dimOut.textContent = Math.round(value * 100) + "%";
      saveSettings();
      bgStyle();
    }, null);

    var blurRange = slider(0, 60, 1, settings.bgBlur, function (value) {
      settings.bgBlur = value;
      blurOut.textContent = Math.round(value) + "px";
      saveSettings();
      bgStyle();
    }, null);

    var fileInput = el("input", {
      class: "mb-file",
      type: "file",
      accept: "image/*,video/*",
      onchange: function (event) {
        var file = event.target.files && event.target.files[0];
        if (!file) return;
        bgSetFile(file);
        fileStatus.textContent = file.name;
        urlInput.value = "";
      },
    });

    var backgroundPane = el("div", { class: "mb-pane" }, [
      el("div", { class: "mb-field" }, [
        el("div", { class: "mb-field-label", text: "From URL" }),
        urlInput,
        el("button", {
          class: "mb-btn",
          type: "button",
          text: "Apply URL",
          onclick: function () {
            bgSetUrl(urlInput.value.trim());
          },
        }),
      ]),
      el("div", { class: "mb-field" }, [
        el("div", { class: "mb-field-label", text: "From this device" }),
        fileInput,
        fileStatus,
        el("div", { class: "mb-note", text: "Stored in IndexedDB as a blob. Nothing leaves the machine." }),
      ]),
      el("div", { class: "mb-field" }, [
        el("div", { class: "mb-field-label" }, [
          el("span", { text: "Opacity" }),
          opacityOut,
        ]),
        opacityRange,
      ]),
      el("div", { class: "mb-field" }, [
        el("div", { class: "mb-field-label" }, [
          el("span", { text: "Dim" }),
          dimOut,
        ]),
        dimRange,
      ]),
      el("div", { class: "mb-field" }, [
        el("div", { class: "mb-field-label" }, [
          el("span", { text: "Blur" }),
          blurOut,
        ]),
        blurRange,
      ]),
      el("button", {
        class: "mb-btn mb-btn-danger",
        type: "button",
        text: "Remove background",
        onclick: function () {
          bgClear();
          urlInput.value = "";
          fileStatus.textContent = "No local file loaded.";
        },
      }),
    ]);

    var panes = { appearance: appearancePane, background: backgroundPane };

    var tabs = el("div", { class: "mb-tabs" }, [
      el("button", {
        class: "mb-tab is-active",
        type: "button",
        text: "Appearance",
        "data-tab": "appearance",
      }),
      el("button", {
        class: "mb-tab",
        type: "button",
        text: "Background",
        "data-tab": "background",
      }),
    ]);

    var body = el("div", { class: "mb-modal-body" }, [appearancePane]);

    tabs.addEventListener("click", function (event) {
      var button = event.target.closest(".mb-tab");
      if (!button) return;
      tab = button.getAttribute("data-tab");
      Array.prototype.forEach.call(tabs.children, function (node) {
        node.classList.toggle("is-active", node === button);
      });
      body.textContent = "";
      body.appendChild(panes[tab]);
    });

    var card = el("div", { class: "mb-modal-card" }, [
      el("div", { class: "mb-modal-head" }, [
        el("div", { class: "mb-modal-title", text: "Settings" }),
        el("button", {
          class: "mb-modal-close",
          type: "button",
          "aria-label": "Close settings",
          html: ICONS.close,
          onclick: closeSettings,
        }),
      ]),
      tabs,
      body,
    ]);

    overlay.appendChild(card);
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) closeSettings();
    });

    document.body.appendChild(overlay);
    state.settings = overlay;
  }

  /* ---------- Search bar ---------- */

  function searchQueryFromPath() {
    var path = currentPath();
    if (path.indexOf("/search/") !== 0) return "";
    var raw = path.slice("/search/".length);
    try {
      return decodeURIComponent(raw);
    } catch (err) {
      return raw;
    }
  }

  /* Encore grabs focus again while the browse grid paints, so landing on
     /search takes a few short attempts. Any real user input cancels the
     watchdog immediately. */
  function focusSearchField(field) {
    /* One watchdog at a time: a second arm would clear the first set of
       timers and then install an identical pair of listeners over it. */
    if (!field || state.searchFocusTimers.length) return;
    var timers = state.searchFocusTimers;

    var stop = function () {
      timers.forEach(clearTimeout);
      state.searchFocusTimers = [];
      document.removeEventListener("pointerdown", stop, true);
      document.removeEventListener("keydown", stop, true);
    };

    [0, 350, 800, 1500, 2400].forEach(function (delay) {
      timers.push(
        setTimeout(function () {
          if (currentPath() !== "/search" || !field.isConnected) {
            stop();
            return;
          }
          var active = document.activeElement;
          if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
            return;
          }
          if (active && active.closest && active.closest(".mb-search")) return;
          try {
            field.focus({ preventScroll: true });
          } catch (err) {
            /* focus rejected */
          }
        }, delay)
      );
    });

    document.addEventListener("pointerdown", stop, true);
    document.addEventListener("keydown", stop, true);
  }

  function ensureSearchBar() {
    var host = document.querySelector(".Root__main-view");
    var onSearch = currentPath().indexOf("/search") === 0;

    if (!onSearch) {
      var stale = document.querySelector(".mb-search");
      if (stale) stale.remove();
      state.searchBar = null;
      return;
    }
    if (!host) {
      state.searchBar = null;
      return;
    }

    var existing = host.querySelector(".mb-search");
    if (existing) {
      state.searchBar = existing;
      var field = existing.querySelector(".mb-search-input");
      var wanted = searchQueryFromPath();
      if (field && wanted && field !== document.activeElement && field.value !== wanted) {
        field.value = wanted;
      }
      if (!wanted && field && document.activeElement !== field) {
        focusSearchField(field);
      }
      return;
    }

    var input = el("input", {
      class: "mb-search-input",
      type: "search",
      placeholder: "Search songs, artists, albums",
      spellcheck: "false",
      autocomplete: "off",
    });

    var timer = null;
    var commit = function () {
      var query = input.value.trim();
      var target = query ? "/search/" + encodeURIComponent(query) : "/search";
      if (target === currentPath()) return;
      go(target);
    };

    input.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(commit, 240);
    });

    input.addEventListener("keydown", function (event) {
      if (event.key !== "Enter") return;
      event.preventDefault();
      clearTimeout(timer);
      commit();
    });

    var bar = el("div", { class: "mb-search" }, [
      el("span", { class: "mb-search-icon", html: ICONS.search }),
      input,
      el("span", { class: "mb-search-hint", text: "Ctrl K" }),
    ]);

    host.appendChild(bar);
    state.searchBar = bar;

    var query = searchQueryFromPath();
    if (query) input.value = query;

    if (!query) focusSearchField(input);
  }

  /* The stock browse grid mixes podcasts, audiobooks and book genres into
     the music categories. BitChord is a music client, so those tiles are
     dropped instead of being restyled. Runs on route and on the scoped
     main-view observer; the class write is idempotent. */
  var SEARCH_BLOAT = {
    Podcasts: 1,
    Audiobooks: 1,
    "Live Events": 1,
    "Podcast Charts": 1,
    "Podcast New Releases": 1,
    "Mystery & Thriller": 1,
    "Biography & Memoir": 1,
    "Fiction & Literature": 1,
    "Self-Help": 1,
    "Spotify CLASSICS": 0,
  };

  function filterSearch() {
    var path = currentPath();
    if (path.indexOf("/search") !== 0) return;
    var host = document.querySelector(".Root__main-view");
    if (!host) return;
    var landing = path === "/search";

    var links = host.querySelectorAll("a[href]");
    Array.prototype.forEach.call(links, function (node) {
      var label = (node.textContent || "").trim();
      if (SEARCH_BLOAT[label]) {
        var cell = node.parentElement;
        if (cell) cell.classList.add("mb-hidden");
        return;
      }
      /* Only the browse landing is a genre grid; result cards keep their
         own artwork untouched. */
      if (landing && label && label.length < 24 && node.firstElementChild) {
        node.firstElementChild.classList.add("mb-genre-tile");
      }
    });

    Array.prototype.forEach.call(host.querySelectorAll("section"), function (section) {
      var head = section.querySelector("h1, h2, h3");
      var title = head ? (head.textContent || "").trim() : "";
      if (SEARCH_BLOAT[title]) section.classList.add("mb-hidden");
    });

    /* BitChord's landing is one grid of mood tiles under a single
       "Moods & moments" heading; Spotify labels the same grid "Browse
       all" and sizes it as a page title. */
    if (landing) {
      Array.prototype.forEach.call(host.querySelectorAll("h1, h2"), function (node) {
        if ((node.textContent || "").trim() === "Browse all") {
          node.textContent = "Moods & moments";
        }
      });
    }
  }

  /* ---------- Lyrics prefetch ---------- */

  var PREFETCH_LIMIT = 100;
  var PREFETCH_PREFIX = "mly:lyr:";
  var PREFETCH_INDEX = "mly:lyr:index";

  function prefetchLyrics(track) {
    if (!track || !track.uri) return;
    if (track.uri.indexOf("spotify:track:") !== 0) return;

    var key = PREFETCH_PREFIX + track.uri;
    try {
      if (Spicetify.LocalStorage.get(key)) return;
    } catch (err) {
      return;
    }

    var id = track.uri.split(":").pop();
    var url =
      "https://spclient.wg.spotify.com/color-lyrics/v2/track/" +
      id +
      "?format=json&vocalRemoval=false&market=from_token";

    Promise.resolve(Spicetify.CosmosAsync.get(url))
      .then(function (res) {
        var payload = res && res.lyrics;
        if (!payload || !Array.isArray(payload.lines) || !payload.lines.length) return;

        var synced = payload.syncType !== "UNSYNCED";
        var lines = payload.lines
          .map(function (line) {
            return synced
              ? { time: Number(line.startTimeMs) || 0, text: line.words || "", trans: "" }
              : { time: -1, text: line.words || "", trans: "" };
          })
          .filter(function (line) {
            return line.text.length > 0;
          });

        if (!lines.length) return;

        var index = [];
        try {
          var raw = Spicetify.LocalStorage.get(PREFETCH_INDEX);
          var parsed = raw ? JSON.parse(raw) : [];
          if (Array.isArray(parsed)) index = parsed;
        } catch (err) {
          index = [];
        }

        index = index.filter(function (uri) {
          return uri !== track.uri;
        });
        index.push(track.uri);
        while (index.length > PREFETCH_LIMIT) {
          Spicetify.LocalStorage.set(PREFETCH_PREFIX + index.shift(), "");
        }

        Spicetify.LocalStorage.set(key, JSON.stringify({ lines: lines, source: "Spotify", synced: synced }));
        Spicetify.LocalStorage.set(PREFETCH_INDEX, JSON.stringify(index));
      })
      .catch(function () {
        /* provider unavailable: the lyrics view retries on demand */
      });
  }

  function onSongChange() {
    var track = currentTrack();
    if (!track) return;
    var image = trackArt(track);
    if (image) applyTint(image);
    if (state.sheetOpen) renderSheet();
    if (state.queueOpen) renderQueue();
    state.lastSecond = -1;
    syncPlayButton();
    prefetchLyrics(track);
  }

  function syncPlayButton() {
    syncPlayingRows();
    paintPlayButton();
    var sheet = state.sheet;
    if (!sheet || !sheet.playBtn) return;
    var playing = false;
    try {
      playing = Spicetify.Player.isPlaying();
    } catch (err) {
      return;
    }
    sheet.playBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
    sheet.playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    if (sheet.root) sheet.root.classList.toggle("is-paused", !playing);
  }

  /* ============================================================
     Route + lifecycle
     ============================================================ */

  function onRoute() {
    syncOwnedViews();
    document.body.classList.toggle("mb-artist", currentPath().indexOf("/artist/") === 0);
    ensureSearchBar();
    filterSearch();
    /* Encore fills the browse grid after the route callback returns; two
       delayed passes catch the render without an observer on every node. */
    clearTimeout(onRoute.filterTimer);
    onRoute.filterTimer = setTimeout(filterSearch, 600);
    /* Encore can settle the route a beat after History fires, so the
       artist flag gets one confirming pass. */
    clearTimeout(onRoute.artistTimer);
    onRoute.artistTimer = setTimeout(function () {
      document.body.classList.toggle("mb-artist", currentPath().indexOf("/artist/") === 0);
    }, 400);
    var rail = document.querySelector(".Root__nav-bar");
    if (rail && !rail.querySelector(".mb-rail")) buildRail();
    syncRailActive(state.rail);
    wirePlayer();
    refreshUser();
    watchMainView();
    syncPlayingRows();
    if ((state.sheetOpen || state.queueOpen) && !isHome()) {
      toggleSheet(false);
      toggleQueue(false);
    }
  }

  /* History listeners fire before the location object settles, so the route
     work runs one frame later and coalesces multi-push bursts. */
  function scheduleRoute() {
    if (state.routeFrame) return;
    state.routeFrame = requestAnimationFrame(function () {
      state.routeFrame = 0;
      onRoute();
    });
  }

  function wireRouteListener() {
    if (state.routeUnlisten) return true;
    var h = history();
    if (!h || typeof h.listen !== "function") return false;
    state.routeUnlisten = h.listen(function () {
      scheduleRoute();
    });
    return true;
  }

  /* The router only notifies us on navigation. Spotify can still wipe the
     main-view subtree during a re-render, so one observer watches that node's
     direct children while a view we own is mounted, and disconnects otherwise. */
  function watchMainView() {
    if (state.mainObserver) {
      state.mainObserver.disconnect();
      state.mainObserver = null;
    }

    var path = currentPath();
    if (!isHome() && path.indexOf("/search") !== 0) return;

    var host = document.querySelector(".Root__main-view");
    if (!host) return;

    var timer = null;
    state.mainObserver = new MutationObserver(function () {
      if (timer) return;
      timer = setTimeout(function () {
        timer = null;
        syncHome();
        ensureSearchBar();
        var rail = document.querySelector(".Root__nav-bar");
        if (rail && !rail.querySelector(".mb-rail")) buildRail();
      }, 140);
    });
    state.mainObserver.observe(host, { childList: true });
  }

  function readUser() {
    try {
      var data = (Spicetify.Platform && Spicetify.Platform.initialUser) || {};
      var api = Spicetify.Platform && Spicetify.Platform.UserAPI;
      return {
        name: data.displayName || data.username || (api && api.username) || "You",
        avatar: firstImage(data.images) || firstImage(data.avatar) || "",
      };
    } catch (err) {
      return { name: "You", avatar: "" };
    }
  }

  function refreshUser() {
    var next = readUser();
    if (next.name === (state.user && state.user.name) && next.avatar === (state.user && state.user.avatar)) {
      return;
    }
    state.user = next;
    var nameNode = document.querySelector(".mb-rail-username");
    if (nameNode) nameNode.textContent = next.name;
    var avatarNode = document.querySelector(".mb-rail-avatar");
    if (avatarNode) {
      if (next.avatar) {
        var img = document.createElement("img");
        img.className = "mb-rail-avatar";
        img.alt = "";
        img.src = next.avatar;
        avatarNode.replaceWith(img);
      }
    }
  }

  function mountShell() {
    var nav = document.querySelector(".Root__nav-bar");
    var main = document.querySelector(".Root__main-view");

    if (nav) {
      if (!nav.querySelector(".mb-rail")) buildRail();
    }
    if (main) syncHome();
    wirePlayer();

    mountShell.tries = (mountShell.tries || 0) + 1;

    /* Safety net: if the theme shell hasn't mounted after ~30s (200 tries),
       strip the custom background class so stock surfaces become visible again.
       This prevents a permanent black screen if Spicetify fails to inject,
       the DOM structure changes, or IndexedDB blocks the background. */
    if (mountShell.tries === 200) {
      var rail = document.querySelector(".mb-rail");
      var home = document.querySelector(".mb-home");
      var view = document.querySelector(".mb-view");
      if (!rail && !home && !view) {
        document.body.classList.remove("mb-has-bg");
        var bg = document.querySelector(".mb-bg");
        if (bg) bg.classList.remove("is-on");
      }
    }

    if ((!nav || !main) && mountShell.tries < 400) {
      setTimeout(mountShell, 150);
      return;
    }
    onRoute();
  }

  var bootTries = 0;

  function boot() {
    if (!window.Spicetify) {
      if (bootTries++ > 150) return;
      setTimeout(boot, 200);
      return;
    }

    try {
      state.user = readUser();
    } catch (err) {
      state.user = { name: "You", avatar: "" };
    }

    mountShell();
    onSongChange();
    refreshUser();
    applyAccent(settings.accent);
    bgRestore();

    try {
      Spicetify.Player.addEventListener("songchange", onSongChange);
    } catch (err) {
      /* older player api */
    }

    try {
      Spicetify.Player.addEventListener("onplaypause", syncPlayButton);
    } catch (err) {
      /* older player api */
    }

    /* The router attaches History.listen after the theme script runs, so the
       subscription is retried until it exists instead of being silently
       dropped on the first attempt. */
    var routeTries = 0;
    (function waitForRouter() {
      if (wireRouteListener()) return;
      if (routeTries++ > 150) return;
      setTimeout(waitForRouter, 200);
    })();
    window.addEventListener("popstate", scheduleRoute);

    /* mountShell already ran the first route pass; running it again here
       would double every mount on boot. */
    requestAnimationFrame(tick);

    document.addEventListener("keydown", function (event) {
      if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === "k") {
        event.preventDefault();
        if (currentPath().indexOf("/search") === 0) focusSearchInput();
        else go("/search");
        return;
      }
      if (event.key !== "Escape") return;
      if (state.settings) {
        closeSettings();
        return;
      }
      if (state.queueOpen) toggleQueue(false);
      else if (state.sheetOpen) toggleSheet(false);
    });

    window.__mirageTheme = {
      version: VERSION,
      openSheet: function () {
        toggleSheet(true);
      },
      closeSheet: function () {
        toggleSheet(false);
      },
      openQueue: function () {
        toggleQueue(true);
      },
      openSettings: openSettings,
      setAccent: applyAccent,
      rebuild: function () {
        recentCache = null;
        picksCache = null;
        shelfCache = null;
        albumsCache = null;
        likedCache = null;
        lyricCache.clear();
        state.playlists = [];
        state.playlistTries = 0;
        state.progressCarrier = null;
        var stale = document.querySelector(".mb-home");
        if (stale) stale.remove();
        state.home = null;
        buildRail();
        syncHome();
        wirePlayer();
      },
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
