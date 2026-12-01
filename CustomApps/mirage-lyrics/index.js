/* ============================================================
   Mirage Lyrics — BitChord / Apple Music style lyrics app
   Providers: LRCLIB → NetEase → Kugou → Spotify color-lyrics.
   Blurred cover mesh, 900ms crossfade, spring-centred active line,
   progressive word fill, click-to-seek.
   ============================================================ */

(function MirageLyricsModule() {
  "use strict";

  var VERSION = "1.0.0";
  var OFFSET_KEY = "mirage-lyrics:offset";
  var PROVIDER_KEY = "mirage-lyrics:provider";
  var MAX_OFFSET = 5000;

  /* ------------------------------------------------------------
     Small utilities
     ------------------------------------------------------------ */

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function storeGet(key, fallback) {
    try {
      var value = Spicetify.LocalStorage.get(key);
      return value === null || value === undefined ? fallback : value;
    } catch (err) {
      return fallback;
    }
  }

  function storeSet(key, value) {
    try {
      Spicetify.LocalStorage.set(key, String(value));
    } catch (err) {
      /* storage unavailable */
    }
  }

  function progressMs() {
    try {
      return Spicetify.Player.getProgress ? Spicetify.Player.getProgress() : 0;
    } catch (err) {
      return 0;
    }
  }

  function decodeBase64Utf8(input) {
    try {
      var binary = atob(input.replace(/\s+/g, ""));
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new TextDecoder("utf-8").decode(bytes);
    } catch (err) {
      try {
        return decodeURIComponent(escape(atob(input)));
      } catch (inner) {
        return "";
      }
    }
  }

  function cleanTitle(title) {
    return String(title || "")
      .replace(/\s*[\(\[][^\)\]]*(feat\.?|ft\.?|with |remaster|version|edit|live|mono|stereo|deluxe)[^\)\]]*[\)\]]/gi, "")
      .replace(/\s+-\s+(remaster(ed)?|live|radio edit|single version|album version).*$/i, "")
      .trim();
  }

  function cleanArtist(artist) {
    return String(artist || "")
      .split(/,|&|feat\.|ft\./i)[0]
      .trim();
  }

  function toImageUrl(raw) {
    if (!raw) return "";
    if (raw.indexOf("spotify:image:") === 0) {
      return "https://i.scdn.co/image/" + raw.slice("spotify:image:".length);
    }
    if (raw.indexOf("spotify:") === 0) return "";
    return raw;
  }

  /* ------------------------------------------------------------
     LRC parsing
     ------------------------------------------------------------ */

  var TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  function tagToMs(minutes, seconds, fraction) {
    var ms = Number(minutes) * 60000 + Number(seconds) * 1000;
    if (fraction) {
      if (fraction.length === 1) ms += Number(fraction) * 100;
      else if (fraction.length === 2) ms += Number(fraction) * 10;
      else ms += Number(fraction);
    }
    return ms;
  }

  function parseLrc(raw, translationRaw) {
    if (!raw) return [];

    var translations = new Map();
    if (translationRaw) {
      for (var line of parseLrc(translationRaw, null)) {
        if (line.text) translations.set(line.time, line.text);
      }
    }

    var out = [];
    var rows = String(raw).split(/\r?\n/);

    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var tags = [];
      TIME_TAG.lastIndex = 0;
      var match;
      while ((match = TIME_TAG.exec(row)) !== null) {
        tags.push(tagToMs(match[1], match[2], match[3]));
      }
      if (!tags.length) continue;

      var text = row.replace(TIME_TAG, "").trim();
      for (var t = 0; t < tags.length; t++) {
        out.push({
          time: tags[t],
          text: text,
          trans: translations.get(tags[t]) || "",
        });
      }
    }

    out.sort(function (a, b) {
      return a.time - b.time;
    });

    var deduped = [];
    for (var k = 0; k < out.length; k++) {
      var prev = deduped[deduped.length - 1];
      if (prev && prev.time === out[k].time && prev.text === out[k].text) continue;
      deduped.push(out[k]);
    }

    return deduped.filter(function (line) {
      return line.text.length > 0;
    });
  }

  function plainLines(raw) {
    return String(raw || "")
      .split(/\r?\n/)
      .map(function (text) {
        return text.trim();
      })
      .filter(Boolean)
      .map(function (text) {
        return { time: -1, text: text, trans: "" };
      });
  }

  function findActiveIndex(lines, ms) {
    var lo = 0;
    var hi = lines.length - 1;
    var answer = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lines[mid].time <= ms) {
        answer = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return answer;
  }

  /* ------------------------------------------------------------
     Providers
     ------------------------------------------------------------ */

  async function cosmosGet(url) {
    return Spicetify.CosmosAsync.get(url);
  }

  async function fromLrclib(track) {
    var title = track.title;
    var artist = track.artist;
    var params = new URLSearchParams({
      track_name: title,
      artist_name: artist,
    });
    if (track.album) params.set("album_name", track.album);
    if (track.durationMs > 0) params.set("duration", String(Math.round(track.durationMs / 1000)));

    try {
      var direct = await cosmosGet("https://lrclib.net/api/get?" + params.toString());
      if (direct && direct.syncedLyrics) {
        return { lines: parseLrc(direct.syncedLyrics), source: "LRCLIB", synced: true };
      }
      if (direct && direct.plainLyrics) {
        return { lines: plainLines(direct.plainLyrics), source: "LRCLIB", synced: false };
      }
    } catch (err) {
      /* 404 is the normal miss */
    }

    var queries = [
      cleanTitle(title) + " " + cleanArtist(artist),
      title + " " + artist,
    ];

    for (var q = 0; q < queries.length; q++) {
      try {
        var list = await cosmosGet("https://lrclib.net/api/search?q=" + encodeURIComponent(queries[q]));
        if (Array.isArray(list)) {
          var synced = list.find(function (item) {
            return item && item.syncedLyrics;
          });
          if (synced) return { lines: parseLrc(synced.syncedLyrics), source: "LRCLIB", synced: true };
          var plain = list.find(function (item) {
            return item && item.plainLyrics;
          });
          if (plain) return { lines: plainLines(plain.plainLyrics), source: "LRCLIB", synced: false };
        }
      } catch (err) {
        /* try the next query */
      }
    }

    return null;
  }

  async function fromNetease(track) {
    var query = encodeURIComponent(cleanTitle(track.title) + " " + cleanArtist(track.artist));
    var songs = [];

    try {
      var cloud = await cosmosGet(
        "https://music.163.com/api/cloudsearch/pc?s=" + query + "&type=1&limit=5&offset=0"
      );
      songs = (cloud && cloud.result && cloud.result.songs) || [];
    } catch (err) {
      songs = [];
    }

    if (!songs.length) {
      try {
        var basic = await cosmosGet(
          "https://music.163.com/api/search/get/web?csrf_token=&s=" + query + "&type=1&offset=0&total=true&limit=5"
        );
        songs = (basic && basic.result && basic.result.songs) || [];
      } catch (err) {
        songs = [];
      }
    }

    if (!songs.length) return null;

    for (var i = 0; i < Math.min(3, songs.length); i++) {
      try {
        var lyric = await cosmosGet(
          "https://music.163.com/api/song/lyric?id=" + songs[i].id + "&lv=1&kv=1&tv=-1"
        );
        var lrc = lyric && lyric.lrc && lyric.lrc.lyric;
        if (!lrc) continue;
        var translation = lyric && lyric.tlyric && lyric.tlyric.lyric;
        var lines = parseLrc(lrc, translation || null);
        if (!lines.length) continue;
        return { lines: lines, source: "NetEase", synced: lines.some(function (l) { return l.time >= 0; }) };
      } catch (err) {
        /* next candidate */
      }
    }

    return null;
  }

  async function fromKugou(track) {
    var keyword = encodeURIComponent(cleanTitle(track.title) + " " + cleanArtist(track.artist));
    var seconds = track.durationMs > 0 ? Math.round(track.durationMs / 1000) : 0;

    try {
      var search = await cosmosGet(
        "https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=" +
          keyword +
          "&duration=" +
          seconds +
          "&hash="
      );
      var candidates = (search && search.candidates) || [];
      if (!candidates.length) return null;

      var candidate = candidates[0];
      var download = await cosmosGet(
        "https://lyrics.kugou.com/download?ver=1&client=pc&id=" +
          encodeURIComponent(candidate.id) +
          "&accesskey=" +
          encodeURIComponent(candidate.accesskey) +
          "&fmt=lrc&charset=utf8"
      );
      if (!download || !download.content) return null;

      var text = decodeBase64Utf8(download.content);
      var lines = parseLrc(text, null);
      if (!lines.length) return null;
      return { lines: lines, source: "Kugou", synced: true };
    } catch (err) {
      return null;
    }
  }

  async function fromSpotify(track) {
    var id = String(track.uri || "").split(":").pop();
    if (!id) return null;
    try {
      var res = await cosmosGet(
        "https://spclient.wg.spotify.com/color-lyrics/v2/track/" +
          id +
          "?format=json&vocalRemoval=false&market=from_token"
      );
      var payload = res && res.lyrics;
      if (!payload || !Array.isArray(payload.lines) || !payload.lines.length) return null;

      if (payload.syncType === "UNSYNCED") {
        return {
          lines: payload.lines.map(function (line) {
            return { time: -1, text: line.words || "", trans: "" };
          }),
          source: "Spotify",
          synced: false,
        };
      }

      var lines = payload.lines
        .map(function (line) {
          return { time: Number(line.startTimeMs) || 0, text: line.words || "", trans: "" };
        })
        .filter(function (line) {
          return line.text.length > 0;
        });

      return { lines: lines, source: "Spotify", synced: true };
    } catch (err) {
      return null;
    }
  }

  var PROVIDERS = [
    { id: "lrclib", label: "LRCLIB", run: fromLrclib },
    { id: "netease", label: "NetEase", run: fromNetease },
    { id: "kugou", label: "Kugou", run: fromKugou },
    { id: "spotify", label: "Spotify", run: fromSpotify },
  ];

  /* LRU, capped at 100 tracks. The theme runtime prefetches on every
     songchange into the same localStorage keys, so opening the view is
     usually a cache hit. */
  var LYR_CACHE_LIMIT = 100;
  var LYR_CACHE_PREFIX = "mly:lyr:";
  var LYR_INDEX_KEY = "mly:lyr:index";
  var lyricsCache = new Map();

  function cacheIndex() {
    try {
      var raw = Spicetify.LocalStorage.get(LYR_INDEX_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (err) {
      return [];
    }
  }

  function persistLyrics(uri, payload) {
    try {
      var index = cacheIndex().filter(function (key) {
        return key !== uri;
      });
      index.push(uri);
      while (index.length > LYR_CACHE_LIMIT) {
        var evicted = index.shift();
        Spicetify.LocalStorage.set(LYR_CACHE_PREFIX + evicted, "");
      }
      Spicetify.LocalStorage.set(LYR_CACHE_PREFIX + uri, JSON.stringify(payload));
      Spicetify.LocalStorage.set(LYR_INDEX_KEY, JSON.stringify(index));
    } catch (err) {
      /* quota or storage disabled */
    }
  }

  function readPersisted(uri) {
    try {
      var raw = Spicetify.LocalStorage.get(LYR_CACHE_PREFIX + uri);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.lines) || !parsed.lines.length) return null;
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        resolve(null);
      }, ms);
      Promise.resolve(promise).then(
        function (value) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      );
    });
  }

  async function fetchLyrics(track, preferred, bypassCache) {
    var order = PROVIDERS.slice();
    if (preferred && preferred !== "auto") {
      var chosen = PROVIDERS.filter(function (p) {
        return p.id === preferred;
      });
      order = chosen.concat(
        PROVIDERS.filter(function (p) {
          return p.id !== preferred;
        })
      );
    }

    var key = track.uri + "|" + (preferred || "auto");
    if (!bypassCache) {
      if (lyricsCache.has(key)) return lyricsCache.get(key);
      if (!preferred || preferred === "auto") {
        var stored = readPersisted(track.uri);
        if (stored) {
          lyricsCache.set(key, stored);
          return stored;
        }
      }
    }

    /* Every provider is queried at once; the slowest one only costs its own
       timeout instead of blocking the ones behind it. */
    var settled = await Promise.all(
      order.map(function (provider) {
        return withTimeout(provider.run(track), 4500);
      })
    );

    var pick = null;
    for (var i = 0; i < settled.length; i++) {
      var result = settled[i];
      if (!result || !result.lines || !result.lines.length) continue;
      if (result.synced) {
        pick = result;
        break;
      }
      if (!pick) pick = result;
    }

    if (lyricsCache.size >= LYR_CACHE_LIMIT) {
      var oldest = lyricsCache.keys().next().value;
      lyricsCache.delete(oldest);
    }
    lyricsCache.set(key, pick);
    if (pick && (!preferred || preferred === "auto")) persistLyrics(track.uri, pick);
    return pick;
  }

  /* ------------------------------------------------------------
     Colours
     ------------------------------------------------------------ */

  function hexToRgb(hex) {
    var clean = String(hex || "").replace("#", "");
    if (clean.length !== 6) return null;
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }

  function sampleImage(url) {
    return new Promise(function (resolve) {
      if (!url) return resolve(null);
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

          var buckets = new Array(12).fill(0);
          var sums = [];
          for (var i = 0; i < 12; i++) sums.push([0, 0, 0, 0]);

          for (var p = 0; p < data.length; p += 4) {
            var r = data[p];
            var g = data[p + 1];
            var b = data[p + 2];
            var max = Math.max(r, g, b);
            var min = Math.min(r, g, b);
            if (max - min < 18) continue;
            var hue;
            if (max === r) hue = ((g - b) / (max - min)) % 6;
            else if (max === g) hue = (b - r) / (max - min) + 2;
            else hue = (r - g) / (max - min) + 4;
            hue = ((hue * 60) + 360) % 360;
            var bucket = Math.floor(hue / 30) % 12;
            var weight = (max - min) / 255 + 0.1;
            buckets[bucket] += weight;
            sums[bucket][0] += r * weight;
            sums[bucket][1] += g * weight;
            sums[bucket][2] += b * weight;
            sums[bucket][3] += weight;
          }

          var ranked = buckets
            .map(function (weight, index) {
              return { index: index, weight: weight };
            })
            .sort(function (a, b) {
              return b.weight - a.weight;
            });

          var colors = [];
          for (var k = 0; k < ranked.length && colors.length < 2; k++) {
            var sum = sums[ranked[k].index];
            if (!sum[3]) continue;
            var rgb = [
              Math.round(sum[0] / sum[3]),
              Math.round(sum[1] / sum[3]),
              Math.round(sum[2] / sum[3]),
            ];
            colors.push(
              "#" +
                rgb
                  .map(function (v) {
                    return clamp(v, 0, 255).toString(16).padStart(2, "0");
                  })
                  .join("")
            );
          }

          resolve(colors.length ? colors : null);
        } catch (err) {
          resolve(null);
        }
      };
      img.onerror = function () {
        resolve(null);
      };
      img.src = url;
    });
  }

  var colorCache = new Map();

  async function trackColors(track) {
    if (!track || !track.uri) return ["#2a2a30", "#17171a"];
    if (colorCache.has(track.uri)) return colorCache.get(track.uri);

    var colors = null;

    try {
      if (typeof Spicetify.colorExtractor === "function") {
        var palette = await Spicetify.colorExtractor(track.uri);
        if (palette) {
          var first =
            palette.VIBRANT ||
            palette.DARK_VIBRANT ||
            palette.MUTED ||
            palette.LIGHT_VIBRANT;
          var second =
            palette.LIGHT_VIBRANT ||
            palette.DESATURATED ||
            palette.DARK_VIBRANT ||
            first;
          var a = first && (first.hex || first);
          var b = second && (second.hex || second);
          if (a && hexToRgb(a)) colors = [a, b && hexToRgb(b) ? b : a];
        }
      }
    } catch (err) {
      colors = null;
    }

    if (!colors) colors = await sampleImage(track.image);
    if (!colors) colors = ["#2a2a30", "#17171a"];

    if (colorCache.size > 40) colorCache.clear();
    colorCache.set(track.uri, colors);
    return colors;
  }

  /* ------------------------------------------------------------
     React app
     ------------------------------------------------------------ */

  function createApp(React) {
    var createElement = React.createElement;

    // React ignores an unknown `text` prop, so map it onto children. Every
    // call site in this app passes label strings that way.
    var h = function (type, props) {
      var hasText =
        props &&
        typeof props === "object" &&
        Object.prototype.hasOwnProperty.call(props, "text");
      if (!hasText) {
        return createElement.apply(null, arguments);
      }

      var rest = {};
      var text = props.text;
      for (var key in props) {
        if (Object.prototype.hasOwnProperty.call(props, key) && key !== "text") {
          rest[key] = props[key];
        }
      }

      var kids = Array.prototype.slice.call(arguments, 2);
      if (kids.length) return createElement.apply(null, [type, rest].concat(kids));
      if (text === undefined || text === null) return createElement(type, rest);
      return createElement(type, rest, text);
    };
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;
    var useMemo = React.useMemo;
    var useCallback = React.useCallback;
    var memo = React.memo;

    function readTrack() {
      var data = Spicetify.Player && Spicetify.Player.data;
      var item = data && data.item;
      if (!item) return null;
      var meta = item.metadata || {};
      var image =
        toImageUrl(meta.image_url) ||
        toImageUrl(meta.image_large_url) ||
        toImageUrl(item.album && item.album.images && item.album.images[0] && item.album.images[0].url);
      return {
        uri: item.uri || "",
        title: meta.title || item.name || "Unknown track",
        artist:
          meta.artist_name ||
          meta.artist ||
          (item.artists || [])
            .map(function (artist) {
              return artist.name;
            })
            .join(", ") ||
          "",
        album: meta.album_title || (item.album && item.album.name) || "",
        canvas: meta["canvas.url"] || "",
        durationMs:
          (item.duration && item.duration.milliseconds) ||
          (Spicetify.Player.getDuration && Spicetify.Player.getDuration()) ||
          0,
        image: image,
      };
    }

    function useTrack() {
      var state = useState(readTrack);
      var track = state[0];
      var setTrack = state[1];

      useEffect(function () {
        var update = function () {
          var next = readTrack();
          setTrack(function (prev) {
            if (!next) return prev;
            if (prev && prev.uri === next.uri && prev.title === next.title) return prev;
            return next;
          });
        };

        update();
        var interval = setInterval(update, 2000);
        var unsubscribe = null;
        try {
          unsubscribe = Spicetify.Player.addEventListener("songchange", update);
        } catch (err) {
          /* poll covers it */
        }

        return function () {
          clearInterval(interval);
          if (typeof unsubscribe === "function") {
            try {
              unsubscribe();
            } catch (err) {
              /* already detached */
            }
          }
        };
      }, []);

      return track;
    }

    function useColors(track) {
      var state = useState(["#2a2a30", "#17171a"]);
      var colors = state[0];
      var setColors = state[1];

      useEffect(
        function () {
          var cancelled = false;
          if (!track) return function () {};
          trackColors(track).then(function (next) {
            if (!cancelled && next) setColors(next);
          });
          return function () {
            cancelled = true;
          };
        },
        [track && track.uri]
      );

      return colors;
    }

    function Backdrop(props) {
      var track = props.track;
      var colors = props.colors;
      var state = useState([]);
      var layers = state[0];
      var setLayers = state[1];

      useEffect(
        function () {
          if (!track) return;
          setLayers(function (prev) {
            if (prev[0] && prev[0].uri === track.uri) {
              if (!colors || prev[0].colors === colors) return prev;
              var copy = prev.slice();
              copy[0] = Object.assign({}, copy[0], { colors: colors });
              return copy;
            }
            return [{ uri: track.uri, image: track.image, colors: colors }]
              .concat(prev.filter(function (layer) {
                return layer.uri !== track.uri;
              }))
              .slice(0, 2);
          });
        },
        [track && track.uri, track && track.image, colors]
      );

      var children = [];

      layers.forEach(function (layer, index) {
        var palette = layer.colors || ["#2a2a30", "#17171a"];
        children.push(
          h("div", {
            key: "img-" + layer.uri,
            className: "mly-backdrop-layer" + (index === 0 ? " mly-current" : ""),
            style: { backgroundImage: 'url("' + layer.image + '")' },
          }),
          h("div", {
            key: "mesh-" + layer.uri,
            className: "mly-mesh" + (index === 0 ? " mly-current" : ""),
            style: {
              backgroundImage:
                "radial-gradient(58% 58% at 22% 18%, " +
                palette[0] +
                "66, transparent 72%), radial-gradient(62% 62% at 78% 82%, " +
                (palette[1] || palette[0]) +
                "4d, transparent 74%)",
            },
          })
        );
      });

      return h(
        "div",
        { className: "mly-backdrop", "aria-hidden": "true" },
        children,
        h("div", { className: "mly-scrim" })
      );
    }

    function WordFill(props) {
      var line = props.line;
      var nextTime = props.nextTime;
      var offset = props.offset;
      var ref = useRef(null);

      /* One rAF writes a CSS variable on this node. No React state, so the
         component renders exactly once per line and the paint stays on the
         compositor. */
      useEffect(function () {
        var node = ref.current;
        if (!node) return;
        var raf = 0;
        var span = Math.max(700, (nextTime > 0 ? nextTime : line.time + 4200) - line.time);
        var last = -1;

        var paint = function () {
          var pct = clamp((progressMs() + offset - line.time) / span, 0, 1);
          if (Math.abs(pct - last) > 0.002) {
            last = pct;
            node.style.setProperty("--mly-fill", (pct * 100).toFixed(1) + "%");
          }
          raf = requestAnimationFrame(paint);
        };

        raf = requestAnimationFrame(paint);
        return function () {
          cancelAnimationFrame(raf);
        };
      }, [line.time, nextTime, offset]);

      return h("span", { className: "mly-line-text mly-fillword", ref: ref }, line.text);
    }

    var LyricLine = memo(
      function LyricLine(props) {
        var line = props.line;
        var index = props.index;
        var active = props.active;
        var distance = props.distance;
        var synced = props.synced;
        var offset = props.offset;
        var nextTime = props.nextTime;
        var onSeek = props.onSeek;

        var abs = Math.abs(distance);
        var style = {
          opacity: active
            ? 1
            : synced
            ? Math.max(0.16, 0.58 - abs * 0.07)
            : 0.82,
          /* translate + scale only: no per-line blur filters, so 40+ lines
             stay on the compositor. */
          transform:
            "translate3d(0," +
            (active ? 0 : Math.min(12, abs * 1.6)) +
            "px,0) scale(" +
            (active ? 1 : Math.max(0.965, 1 - abs * 0.004)) +
            ")",
        };

        var body = active && synced
          ? h(WordFill, { line: line, nextTime: nextTime, offset: offset })
          : h("span", { className: "mly-line-text" }, line.text);

        var content = [body];

        if (line.trans) {
          content.push(h("span", { key: "trans", className: "mly-trans", text: line.trans }));
        }

        return h(
          "div",
          {
            className:
              "mly-line" + (active ? " mly-active" : "") + (synced ? " mly-synced" : ""),
            style: style,
            "data-index": index,
            onClick: function () {
              onSeek(line, index);
            },
            role: synced ? "button" : undefined,
            tabIndex: synced ? 0 : undefined,
            onKeyDown: function (event) {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSeek(line, index);
              }
            },
          },
          content
        );
      },
      function (a, b) {
        return (
          a.line === b.line &&
          a.active === b.active &&
          a.distance === b.distance &&
          a.synced === b.synced &&
          a.offset === b.offset &&
          a.nextTime === b.nextTime
        );
      }
    );

    function Skeleton() {
      return h(
        "div",
        { className: "mly-skeleton" },
        [0, 1, 2, 3, 4, 5].map(function (i) {
          return h("div", {
            key: i,
            className: "mly-skeleton-line",
            style: { width: [72, 54, 64, 46, 68, 40][i] + "%" },
          });
        })
      );
    }

    /* ----- Motion cover -------------------------------------------
       Spotify only exposes a canvas for a minority of releases. Apple
       Music publishes the same square motion loop for most new albums,
       so the resolver walks: track canvas -> cached Apple URL -> iTunes
       search -> Apple album page (read through r.jina.ai, which already
       returns CORS-open HTML) -> ambient <video> manifest. Anything
       that fails leaves the still cover in place. */

    var MOTION_PREFIX = "mly:motion:";
    var MOTION_LIMIT = 120;
    var MOTION_TTL = 7 * 24 * 60 * 60 * 1000;
    var motionMemory = new Map();
    var hlsPromise = null;
    var motionSupport = null;

    /* This Spotify build ships without the H.264 decoder, so every mp4 /
       HLS loop fails at the demuxer even when the manifest is healthy.
       One probe decides whether motion is worth fetching at all. */
    function supportsMotion() {
      if (motionSupport !== null) return motionSupport;
      try {
        var probe = document.createElement("video");
        var element = probe.canPlayType('video/mp4; codecs="avc1.42E01E"');
        var mse =
          window.MediaSource &&
          window.MediaSource.isTypeSupported &&
          window.MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"');
        motionSupport = Boolean(element) || Boolean(mse);
      } catch (err) {
        motionSupport = false;
      }
      return motionSupport;
    }

    function loadHls() {
      if (window.Hls) return Promise.resolve(window.Hls);
      if (hlsPromise) return hlsPromise;
      hlsPromise = new Promise(function (resolve) {
        var script = document.createElement("script");
        script.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js";
        script.async = true;
        script.onload = function () {
          resolve(window.Hls || null);
        };
        script.onerror = function () {
          resolve(null);
        };
        document.head.appendChild(script);
      });
      return hlsPromise;
    }

    function motionKey(track) {
      var artist = String(track.artist || "")
        .split(",")[0]
        .trim()
        .toLowerCase();
      var album = String(track.album || "").trim().toLowerCase();
      if (!album) return "";
      return artist + "|" + album;
    }

    function motionStore(key, entry) {
      var now = Date.now();
      var store = window.localStorage;
      var keys = [];
      for (var i = 0; i < store.length; i++) {
        var name = store.key(i);
        if (!name || name.indexOf(MOTION_PREFIX) !== 0) continue;
        var stamp = 0;
        try {
          stamp = JSON.parse(store.getItem(name)).ts || 0;
        } catch (err) {
          stamp = 0;
        }
        keys.push({ name: name, ts: stamp });
      }
      if (keys.length > MOTION_LIMIT) {
        keys.sort(function (a, b) {
          return a.ts - b.ts;
        });
        var drop = keys.length - MOTION_LIMIT;
        for (var d = 0; d < drop; d++) store.removeItem(keys[d].name);
      }
      if (entry) {
        try {
          store.setItem(MOTION_PREFIX + key, JSON.stringify({ url: entry, ts: now }));
        } catch (err) {
          /* quota or private mode */
        }
      }
    }

    function readMotionCache(key) {
      var hit = motionMemory.get(key);
      if (hit && Date.now() - hit.ts < MOTION_TTL) return hit.url;
      var raw = null;
      try {
        raw = window.localStorage.getItem(MOTION_PREFIX + key);
      } catch (err) {
        raw = null;
      }
      if (!raw) return "";
      try {
        var parsed = JSON.parse(raw);
        if (!parsed || !parsed.url || Date.now() - parsed.ts > MOTION_TTL) return "";
        motionMemory.set(key, parsed);
        return parsed.url;
      } catch (err) {
        return "";
      }
    }

    function manifestFromHtml(html) {
      var at = html.indexOf("ambient-video-player");
      if (at === -1) at = html.indexOf("ambient-video");
      if (at === -1) return "";
      var windowText = html.slice(Math.max(0, at - 400), at + 700);
      var match = windowText.match(/src="(https:[^"]+\.m3u8[^"]*)"/);
      if (!match) return "";
      return match[1].replace(/&amp;/g, "&");
    }

    function resolveMotion(track) {
      var key = motionKey(track);
      if (!key) return Promise.resolve("");

      var cached = readMotionCache(key);
      if (cached) return Promise.resolve(cached);

      var artist = String(track.artist || "")
        .split(",")[0]
        .trim();
      var query = encodeURIComponent(artist + " " + track.album);
      var lookup = "https://itunes.apple.com/search?term=" + query + "&entity=album&limit=6";

      return fetch(lookup)
        .then(function (res) {
          return res.json();
        })
        .then(function (json) {
          var results = (json && json.results) || [];
          if (!results.length) return "";
          var want = String(track.album || "")
            .trim()
            .toLowerCase();
          var pick = null;
          for (var i = 0; i < results.length; i++) {
            var name = String(results[i].collectionName || "")
              .trim()
              .toLowerCase();
            if (name === want) {
              pick = results[i];
              break;
            }
          }
          if (!pick) pick = results[0];
          if (!pick || !pick.collectionViewUrl) return "";

          return fetch("https://r.jina.ai/" + pick.collectionViewUrl, {
            headers: { "x-return-format": "html" },
          })
            .then(function (res) {
              return res.text();
            })
            .then(function (html) {
              var url = manifestFromHtml(html || "");
              if (url) motionStore(key, url);
              return url;
            });
        })
        .catch(function () {
          return "";
        });
    }

    /* Spotify ships an official looping canvas for a lot of releases. It is
       already in the track metadata, so no request is needed; play it over
       the still cover and pause it whenever the window is hidden. */
    function Cover(props) {
      var track = props.track;
      var uri = (track && track.uri) || "";
      var ref = useRef(null);
      var readyState = useState(false);
      var ready = readyState[0];
      var setReady = readyState[1];
      var motionState = useState("");
      var motion = motionState[0];
      var setMotion = motionState[1];
      var pauseState = useState(false);
      var paused = pauseState[0];
      var setPaused = pauseState[1];

      useEffect(
        function () {
          var alive = true;
          setMotion("");
          setReady(false);
          if (!track) return;
          if (track.canvas && supportsMotion()) {
            setMotion(track.canvas);
            return;
          }
          if (!supportsMotion()) return;
          resolveMotion(track).then(function (url) {
            if (!alive || !url) return;
            setMotion(url);
          });
          return function () {
            alive = false;
          };
        },
        [uri]
      );

      useEffect(
        function () {
          var video = ref.current;
          if (!video) return;
          if (!motion) return;
          var hls = null;
          var cancelled = false;

          var play = function () {
            Promise.resolve(video.play()).catch(function () {});
          };
          var onReady = function () {
            if (!cancelled) setReady(true);
          };
          video.addEventListener("canplay", onReady);

          var onVisibility = function () {
            if (document.hidden) {
              try {
                video.pause();
              } catch (err) {
                /* already paused */
              }
            } else {
              play();
            }
          };
          document.addEventListener("visibilitychange", onVisibility);

          var start = function (Hls) {
            if (cancelled) return;
            var nativeHls = video.canPlayType("application/vnd.apple.mpegurl");
            if (!nativeHls && Hls && Hls.isSupported()) {
              hls = new Hls({ maxBufferLength: 10, enableWorker: true });
              hls.on(Hls.Events.ERROR, function (event, data) {
                if (data && data.fatal && hls) {
                  hls.destroy();
                  hls = null;
                }
              });
              hls.loadSource(motion);
              hls.attachMedia(video);
            } else {
              video.src = motion;
              video.load();
              play();
            }
          };

          var width = 0;
          try {
            width = window.innerWidth || 0;
          } catch (err) {
            width = 0;
          }
          if (width > 0 && width < 640) {
            /* small window, keep the still cover */
          } else {
            loadHls().then(start);
          }

          return function () {
            cancelled = true;
            video.removeEventListener("canplay", onReady);
            document.removeEventListener("visibilitychange", onVisibility);
            if (hls) {
              try {
                hls.destroy();
              } catch (err) {
                /* already torn down */
              }
              hls = null;
            }
            try {
              video.pause();
              video.removeAttribute("src");
              video.load();
            } catch (err) {
              /* node already detached */
            }
          };
        },
        [motion]
      );

      useEffect(function () {
        var sync = function () {
          var playing = true;
          try {
            playing = Spicetify.Player.isPlaying();
          } catch (err) {
            playing = true;
          }
          setPaused(!playing);
        };
        sync();
        try {
          Spicetify.Player.addEventListener("onplaypause", sync);
        } catch (err) {
          /* event bus unavailable */
        }
        return function () {
          try {
            Spicetify.Player.removeEventListener("onplaypause", sync);
          } catch (err) {
            /* already gone */
          }
        };
      }, []);

      if (!track) return h("div", { className: "mly-cover mly-cover-empty" });
      if (!track.image) return h("div", { className: "mly-cover mly-cover-empty" });

      return h(
        "div",
        {
          className:
            "mly-cover" +
            (motion ? " mly-cover-motion" : "") +
            (paused ? " mly-cover-paused" : ""),
        },
        h("img", { className: "mly-cover-img", src: track.image, alt: "" }),
        motion
          ? h("video", {
              key: uri + "|" + motion,
              ref: ref,
              className: "mly-cover-video" + (ready ? " mly-cover-video-in" : ""),
              autoPlay: true,
              loop: true,
              muted: true,
              playsInline: true,
              preload: "auto",
            })
          : null
      );
    }

    function Header(props) {
      var track = props.track;
      var lyrics = props.lyrics;
      var provider = props.provider;
      var onProvider = props.onProvider;
      var onRefresh = props.onRefresh;

      var badge = lyrics
        ? lyrics.source + (lyrics.synced ? "" : " · unsynced")
        : "";

      return h(
        "header",
        { className: "mly-header" },
        h(
          "button",
          {
            className: "mly-close",
            type: "button",
            title: "Back",
            "aria-label": "Close lyrics",
            onClick: function () {
              try {
                Spicetify.Platform.History.goBack();
              } catch (err) {
                Spicetify.Platform.History.push("/");
              }
            },
          },
          "←"
        ),
        track && track.image
          ? h(Cover, { track: track })
          : h("div", { className: "mly-cover mly-cover-empty" }),
        h(
          "div",
          { className: "mly-head-text" },
          h("div", { className: "mly-title", text: track ? track.title : "Mirage Lyrics" }),
          h("div", { className: "mly-artist", text: track ? track.artist : "Nothing playing" })
        ),
        h(
          "div",
          { className: "mly-head-actions" },
          badge ? h("span", { className: "mly-badge", text: badge }) : null,
          h(
            "select",
            {
              className: "mly-select",
              value: provider,
              onChange: function (event) {
                onProvider(event.target.value);
              },
              title: "Lyrics provider",
            },
            [
              { id: "auto", label: "Auto" },
              { id: "lrclib", label: "LRCLIB" },
              { id: "netease", label: "NetEase" },
              { id: "kugou", label: "Kugou" },
              { id: "spotify", label: "Spotify" },
            ].map(function (option) {
              return h("option", { key: option.id, value: option.id, text: option.label });
            })
          ),
          h("button", {
            className: "mly-btn",
            type: "button",
            title: "Refetch lyrics",
            text: "↻",
            onClick: onRefresh,
          })
        )
      );
    }

    function PlayerBar(props) {
      var playingState = useState(false);
      var playing = playingState[0];
      var setPlaying = playingState[1];
      var shuffleState = useState(false);
      var shuffle = shuffleState[0];
      var setShuffle = shuffleState[1];
      var repeatState = useState(0);
      var repeat = repeatState[0];
      var setRepeat = repeatState[1];
      var volumeState = useState(1);
      var volume = volumeState[0];
      var setVolume = volumeState[1];

      useEffect(function () {
        var sync = function () {
          try {
            setPlaying(Boolean(Spicetify.Player.isPlaying()));
            if (typeof Spicetify.Player.getShuffle === "function") setShuffle(Boolean(Spicetify.Player.getShuffle()));
            if (typeof Spicetify.Player.getRepeat === "function") setRepeat(Number(Spicetify.Player.getRepeat()) || 0);
            if (typeof Spicetify.Player.getVolume === "function") setVolume(Number(Spicetify.Player.getVolume()) || 0);
          } catch (err) {
            /* player not ready */
          }
        };

        sync();
        var off = [];
        try {
          off.push(Spicetify.Player.addEventListener("onplaypause", sync));
          off.push(Spicetify.Player.addEventListener("songchange", sync));
        } catch (err) {
          /* older event api */
        }
        return function () {
          off.forEach(function (unlisten) {
            try {
              if (typeof unlisten === "function") unlisten();
            } catch (err) {
              /* listener already detached */
            }
          });
        };
      }, []);

      var call = function (fn) {
        try {
          fn();
        } catch (err) {
          /* control unavailable in this build */
        }
      };

      var repeatLabel = repeat === 0 ? "Repeat off" : repeat === 1 ? "Repeat context" : "Repeat track";

      return h(
        "div",
        { className: "mly-player" },
        h("button", {
          className: "mly-pbtn mly-pbtn-toggle" + (shuffle ? " is-on" : ""),
          type: "button",
          title: "Shuffle",
          "aria-label": "Shuffle",
          onClick: function () {
            call(function () {
              Spicetify.Player.toggleShuffle();
            });
          },
          text: "⤨",
        }),
        h("button", {
          className: "mly-pbtn",
          type: "button",
          title: "Previous",
          "aria-label": "Previous",
          onClick: function () {
            call(function () {
              Spicetify.Player.back();
            });
          },
          text: "⏮",
        }),
        h("button", {
          className: "mly-pbtn mly-pbtn-play",
          type: "button",
          title: playing ? "Pause" : "Play",
          "aria-label": playing ? "Pause" : "Play",
          onClick: function () {
            call(function () {
              Spicetify.Player.togglePlay();
            });
          },
          text: playing ? "❚❚" : "▶",
        }),
        h("button", {
          className: "mly-pbtn",
          type: "button",
          title: "Next",
          "aria-label": "Next",
          onClick: function () {
            call(function () {
              Spicetify.Player.next();
            });
          },
          text: "⏭",
        }),
        h("button", {
          className: "mly-pbtn mly-pbtn-toggle" + (repeat ? " is-on" : ""),
          type: "button",
          title: repeatLabel,
          "aria-label": repeatLabel,
          onClick: function () {
            call(function () {
              Spicetify.Player.toggleRepeat();
            });
          },
          text: repeat === 2 ? "↻¹" : "↻",
        }),
        h("div", { className: "mly-pbar-spacer" }),
        h(
          "div",
          { className: "mly-pbar-volume" },
          h("span", { className: "mly-pbar-volicon", text: volume > 0.02 ? "🔊" : "🔇" }),
          h("input", {
            className: "mly-pbar-range",
            type: "range",
            min: "0",
            max: "100",
            step: "1",
            value: String(Math.round(volume * 100)),
            "aria-label": "Volume",
            onChange: function (event) {
              var next = Number(event.target.value) / 100;
              call(function () {
                Spicetify.Player.setVolume(next);
              });
              setVolume(next);
            },
          })
        ),
        h(
          "select",
          {
            className: "mly-pbar-source",
            value: props.provider,
            "aria-label": "Lyrics source",
            onChange: function (event) {
              props.onProvider(event.target.value);
            },
          },
          [
            h("option", { value: "auto", text: "Auto source" }),
            h("option", { value: "lrclib", text: "LRCLIB" }),
            h("option", { value: "netease", text: "NetEase" }),
            h("option", { value: "kugou", text: "Kugou" }),
            h("option", { value: "spotify", text: "Spotify" }),
          ]
        ),
        h("button", {
          className: "mly-pbtn",
          type: "button",
          title: "Queue",
          "aria-label": "Queue",
          onClick: function () {
            if (window.__mirageTheme && typeof window.__mirageTheme.openQueue === "function") {
              window.__mirageTheme.openQueue();
            }
          },
          text: "☰",
        })
      );
    }

    function Footer(props) {
      var offset = props.offset;
      var synced = props.synced;
      var onOffset = props.onOffset;

      return h(
        "footer",
        { className: "mly-footer" },
        h("span", {
          className: "mly-hint",
          text: synced ? "Click a line to seek · [ ] nudge sync" : "Unsynced lyrics",
        }),
        h(
          "div",
          { className: "mly-offset" },
          h("button", {
            className: "mly-btn",
            type: "button",
            text: "−",
            title: "Earlier by 100ms",
            onClick: function () {
              onOffset(-100);
            },
          }),
          h("span", {
            className: "mly-offset-value",
            text: (offset > 0 ? "+" : "") + (offset / 1000).toFixed(1) + "s",
          }),
          h("button", {
            className: "mly-btn",
            type: "button",
            text: "+",
            title: "Later by 100ms",
            onClick: function () {
              onOffset(100);
            },
          })
        ),
        h("span", { className: "mly-wordmark", text: "BITCHORD" })
      );
    }

    function App() {
      var track = useTrack();
      var colors = useColors(track);

      var providerState = useState(function () {
        var stored = storeGet(PROVIDER_KEY, "auto");
        var known = ["auto", "lrclib", "netease", "kugou", "spotify"];
        return known.indexOf(stored) === -1 ? "auto" : stored;
      });
      var provider = providerState[0];
      var setProvider = providerState[1];

      var offsetState = useState(function () {
        var raw = Number(storeGet(OFFSET_KEY, "0"));
        return isFinite(raw) ? clamp(raw, -MAX_OFFSET, MAX_OFFSET) : 0;
      });
      var offset = offsetState[0];
      var setOffset = offsetState[1];

      var lyricsState = useState(null);
      var lyrics = lyricsState[0];
      var setLyrics = lyricsState[1];

      var statusState = useState("idle");
      var status = statusState[0];
      var setStatus = statusState[1];

      var errorState = useState("");
      var error = errorState[0];
      var setError = errorState[1];

      var refreshState = useState(0);
      var refreshTick = refreshState[0];
      var setRefreshTick = refreshState[1];

      var activeState = useState(-1);
      var activeIndex = activeState[0];
      var setActiveIndex = activeState[1];

      var scrollRef = useRef(null);
      var shiftState = useState(0);
      var shift = shiftState[0];
      var setShift = shiftState[1];

      useEffect(
        function () {
          storeSet(PROVIDER_KEY, provider);
        },
        [provider]
      );

      useEffect(
        function () {
          storeSet(OFFSET_KEY, String(offset));
        },
        [offset]
      );

      useEffect(
        function () {
          if (!track || !track.uri) {
            setLyrics(null);
            setStatus("idle");
            return;
          }

          var cancelled = false;
          setStatus("loading");
          setError("");
          setLyrics(null);

          fetchLyrics(track, provider, refreshTick > 0)
            .then(function (result) {
              if (cancelled) return;
              if (result && result.lines.length) {
                setLyrics(result);
                setStatus("ready");
              } else {
                setStatus("empty");
              }
            })
            .catch(function (err) {
              if (cancelled) return;
              setError(String((err && err.message) || err));
              setStatus("error");
            });

          return function () {
            cancelled = true;
          };
        },
        [track && track.uri, provider, refreshTick]
      );

      useEffect(
        function () {
          if (!lyrics || !lyrics.synced) {
            setActiveIndex(-1);
            return;
          }

          var tick = function () {
            var ms = progressMs() + offset;
            var next = findActiveIndex(lyrics.lines, ms);
            setActiveIndex(function (prev) {
              return prev === next ? prev : next;
            });
          };

          tick();
          var id = setInterval(tick, 120);
          return function () {
            clearInterval(id);
          };
        },
        [lyrics, offset]
      );

      useEffect(
        function () {
          var box = scrollRef.current;
          if (!box) return;
          if (!lyrics || activeIndex < 0) {
            setShift(0);
            return;
          }
          var node = box.querySelector('[data-index="' + activeIndex + '"]');
          if (!node) return;
          var target = node.offsetTop - box.clientHeight / 2 + node.offsetHeight / 2;
          setShift(-target);
        },
        [activeIndex, lyrics]
      );

      var onSeek = useCallback(function (line) {
        if (!line || line.time < 0) return;
        var target = Math.max(0, line.time - offset);
        try {
          Spicetify.Player.seek(target);
        } catch (err) {
          /* seek unavailable */
        }
      }, [offset]);

      var changeOffset = useCallback(function (delta) {
        setOffset(function (prev) {
          return clamp(prev + delta, -MAX_OFFSET, MAX_OFFSET);
        });
      }, []);

      useEffect(function () {
        var onKey = function (event) {
          var tag = event.target && event.target.tagName;
          if (tag && /^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
          if (event.key === "[") {
            event.preventDefault();
            changeOffset(-100);
          } else if (event.key === "]") {
            event.preventDefault();
            changeOffset(100);
          }
        };
        document.addEventListener("keydown", onKey);
        return function () {
          document.removeEventListener("keydown", onKey);
        };
      }, [changeOffset]);

      var lines = lyrics ? lyrics.lines : [];

      var listChildren = lines.map(function (line, index) {
        var next = lines[index + 1];
        return h(LyricLine, {
          key: index + "-" + line.time,
          line: line,
          index: index,
          active: index === activeIndex,
          distance: activeIndex < 0 ? 0 : index - activeIndex,
          synced: !!(lyrics && lyrics.synced),
          offset: offset,
          nextTime: next ? next.time : line.time + 4200,
          onSeek: onSeek,
        });
      });

      var body;

      if (!track) {
        body = h("div", { className: "mly-empty" }, "Nothing playing.");
      } else if (status === "loading" || status === "idle") {
        body = h(Skeleton);
      } else if (status === "empty") {
        body = h(
          "div",
          { className: "mly-empty" },
          h("div", { className: "mly-empty-title", text: "No lyrics for this one." }),
          h("div", {
            className: "mly-empty-sub",
            text: "Try another provider from the menu above.",
          })
        );
      } else if (status === "error") {
        body = h(
          "div",
          { className: "mly-empty" },
          h("div", { className: "mly-empty-title", text: "Lyrics provider failed." }),
          h("div", { className: "mly-empty-sub", text: error })
        );
      } else {
        body = h(
          "div",
          { className: "mly-scroll", ref: scrollRef },
          h(
            "div",
            {
              className: "mly-lines",
              style: { transform: "translate3d(0," + shift + "px,0)" },
            },
            listChildren
          )
        );
      }

      return h(
        "div",
        { className: "mly-app" },
        h(Backdrop, { track: track, colors: colors }),
        h(
          "div",
          { className: "mly-content" },
          h(Header, {
            track: track,
            lyrics: lyrics,
            provider: provider,
            onProvider: setProvider,
            onRefresh: function () {
              setRefreshTick(function (value) {
                return value + 1;
              });
            },
          }),
          h("div", { className: "mly-body" }, body),
          h(PlayerBar, {
            provider: provider,
            onProvider: setProvider,
          }),
          h(Footer, {
            offset: offset,
            synced: !!(lyrics && lyrics.synced),
            onOffset: changeOffset,
          })
        )
      );
    }

    return App;
  }

  /* ------------------------------------------------------------
     CSS
     ------------------------------------------------------------ */

  var CSS = `
  .mly-host {
    position: absolute;
    inset: 0;
    z-index: 6;
    overflow: hidden;
    border-radius: inherit;
    contain: layout paint;
  }
  .Root__main-view:has(> .mly-host) { position: relative; }
  .mly-app {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: #0c0c0e;
    color: #fff;
    font-family: "SF Pro Display", "SF Pro Text", "Inter", "Segoe UI", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }

  .mly-backdrop { position: absolute; inset: 0; overflow: hidden; }
  .mly-backdrop-layer {
    position: absolute;
    inset: -12%;
    background-size: cover;
    background-position: center;
    filter: blur(64px) saturate(150%) brightness(0.48);
    transform: scale(1.18);
    opacity: 0;
    transition: opacity 900ms ease;
    will-change: opacity;
  }
  .mly-backdrop-layer.mly-current {
    opacity: 1;
    animation: mly-fade-in 900ms ease both;
  }
  .mly-mesh {
    position: absolute;
    inset: 0;
    opacity: 0;
    mix-blend-mode: screen;
    transition: opacity 900ms ease;
    will-change: opacity;
  }
  .mly-mesh.mly-current {
    opacity: 0.55;
    animation: mly-fade-in 900ms ease both;
  }
  .mly-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(9,9,11,0.42) 0%, rgba(9,9,11,0.62) 42%, rgba(9,9,11,0.86) 100%);
  }
  @keyframes mly-fade-in { from { opacity: 0; } to { opacity: 1; } }

  .mly-content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .mly-header {
    display: flex;
    align-items: center;
    gap: 14px;
    /* Right padding keeps the controls clear of the Windows caption buttons. */
    padding: 20px 172px 14px 24px;
    min-width: 0;
  }
  .mly-close {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    border: 1px solid rgba(255,255,255,0.10);
    background: rgba(255,255,255,0.06);
    color: rgba(255,255,255,0.85);
    font: inherit;
    font-size: 15px;
    line-height: 1;
    cursor: pointer;
    transition: background 160ms ease, transform 160ms cubic-bezier(0.2,0.9,0.25,1.02);
  }
  .mly-close:hover { background: rgba(255,255,255,0.12); transform: scale(1.05); }
  .mly-close:active { transform: scale(0.94); }
  .mly-cover {
    position: relative;
    width: 54px;
    height: 54px;
    border-radius: 8px;
    overflow: hidden;
    flex-shrink: 0;
    box-shadow: 0 8px 24px rgba(0,0,0,0.4);
    background: rgba(255,255,255,0.06);
    transform: scale(1);
    transition: transform 320ms cubic-bezier(0.22,1,0.36,1), box-shadow 320ms ease;
  }
  .mly-cover-paused {
    transform: scale(0.92);
    box-shadow: 0 4px 14px rgba(0,0,0,0.32);
  }
  .mly-cover-img,
  .mly-cover-video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .mly-cover-video {
    opacity: 0;
    transition: opacity 600ms ease;
  }
  .mly-cover-video-in { opacity: 1; }
  .mly-cover-empty {
    border: 1px solid rgba(255,255,255,0.08);
    background: rgba(255,255,255,0.04);
  }
  .mly-head-text { min-width: 0; flex: 1; }
  .mly-title {
    font-size: 16px;
    font-weight: 650;
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mly-artist {
    font-size: 12px;
    color: rgba(255,255,255,0.58);
    margin-top: 3px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mly-head-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .mly-badge {
    font-size: 9.5px;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: rgba(255,255,255,0.62);
    border: 1px solid rgba(255,255,255,0.12);
    padding: 4px 8px;
    border-radius: 999px;
    white-space: nowrap;
  }
  .mly-select {
    appearance: none;
    background: rgba(255,255,255,0.05);
    color: rgba(255,255,255,0.86);
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 8px;
    font: inherit;
    font-size: 11px;
    padding: 6px 9px;
    outline: none;
    cursor: pointer;
  }
  .mly-select option { background: #1a1a1e; color: #fff; }
  .mly-btn {
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    border: 1px solid rgba(255,255,255,0.12);
    background: rgba(255,255,255,0.04);
    color: rgba(255,255,255,0.78);
    font: inherit;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
    transition: background 150ms ease, color 150ms ease, transform 150ms cubic-bezier(0.2,0.9,0.25,1.02);
  }
  .mly-btn:hover { background: rgba(255,255,255,0.10); color: #fff; }
  .mly-btn:active { transform: scale(0.92); }

  .mly-body { position: relative; flex: 1; min-height: 0; }

  .mly-scroll {
    position: absolute;
    inset: 0;
    overflow: hidden;
    contain: layout style paint;
    -webkit-mask-image: linear-gradient(
      to bottom,
      transparent 0,
      #000 11%,
      #000 87%,
      transparent 100%
    );
    mask-image: linear-gradient(
      to bottom,
      transparent 0,
      #000 11%,
      #000 87%,
      transparent 100%
    );
  }
  .mly-lines {
    position: relative;
    padding: 40vh 34px 46vh;
    transition: transform 760ms cubic-bezier(0.22, 1, 0.36, 1);
    will-change: transform;
  }

  .mly-line {
    max-width: 880px;
    margin: 0 auto;
    padding: 11px 6px;
    font-size: clamp(24px, 2.1vw, 30px);
    font-weight: 700;
    line-height: 1.36;
    letter-spacing: -0.022em;
    color: rgba(255,255,255,0.34);
    transform-origin: left center;
    transition: opacity 420ms ease, color 420ms ease,
      transform 520ms cubic-bezier(0.22,1,0.36,1);
    cursor: default;
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }
  .mly-line.mly-synced { cursor: pointer; }
  .mly-line.mly-synced:hover { color: rgba(255,255,255,0.7); }
  .mly-line.mly-active {
    color: #ffffff;
    transform: translateY(-2px);
    text-shadow: 0 2px 24px rgba(0,0,0,0.35);
  }
  .mly-line-text { display: inline; }
  /* One gradient per active line, driven by a CSS variable the rAF writes.
     No per-word nodes, no per-frame React render. */
  .mly-fillword {
    background-image: linear-gradient(
      90deg,
      #ffffff 0%,
      #ffffff var(--mly-fill, 0%),
      rgba(255,255,255,0.38) var(--mly-fill, 0%),
      rgba(255,255,255,0.38) 100%
    );
    -webkit-background-clip: text;
    background-clip: text;
    -webkit-text-fill-color: transparent;
    color: transparent;
    background-repeat: no-repeat;
  }
  .mly-trans {
    display: block;
    font-size: 0.58em;
    font-weight: 500;
    letter-spacing: 0;
    color: rgba(255,255,255,0.42);
    margin-top: 4px;
    -webkit-text-fill-color: currentColor;
  }

  .mly-empty {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    text-align: center;
    color: rgba(255,255,255,0.66);
    font-size: 14px;
    padding: 0 40px;
  }
  .mly-empty-title { font-size: 20px; font-weight: 640; color: #fff; letter-spacing: -0.01em; }
  .mly-empty-sub { font-size: 12.5px; color: rgba(255,255,255,0.48); max-width: 420px; line-height: 1.5; }

  .mly-skeleton {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 18px;
    padding: 0 10%;
  }
  .mly-skeleton-line {
    height: 22px;
    border-radius: 6px;
    background: linear-gradient(90deg, rgba(255,255,255,0.05), rgba(255,255,255,0.12), rgba(255,255,255,0.05));
    background-size: 200% 100%;
    animation: mly-shimmer 1.6s ease-in-out infinite;
  }
  @keyframes mly-shimmer {
    0% { background-position: 140% 0; }
    100% { background-position: -40% 0; }
  }

  .mly-player {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 156px 10px 34px;
    padding: 9px 14px;
    border: 1px solid rgba(255,255,255,0.10);
    border-radius: 14px;
    background: rgba(255,255,255,0.055);
  }
  .mly-pbtn {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: rgba(255,255,255,0.74);
    font: inherit;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
    transition: background 150ms ease, color 150ms ease, transform 150ms cubic-bezier(0.2,0.9,0.25,1.02);
  }
  .mly-pbtn:hover { background: rgba(255,255,255,0.10); color: #fff; transform: scale(1.06); }
  .mly-pbtn:active { transform: scale(0.94); }
  .mly-pbtn.is-on { color: #fff; background: rgba(255,255,255,0.14); }
  .mly-pbtn-play {
    width: 38px;
    height: 38px;
    font-size: 12px;
    color: #fff;
    background: transparent;
    border: 0;
  }
  .mly-pbtn-play:hover { background: rgba(255,255,255,0.12); }
  .mly-pbar-spacer { flex: 1; }
  .mly-pbar-volume { display: flex; align-items: center; gap: 8px; }
  .mly-pbar-volicon { font-size: 11px; opacity: 0.7; }
  .mly-pbar-range { width: 96px; accent-color: #fff; }
  .mly-pbar-source {
    height: 30px;
    padding: 0 8px;
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 8px;
    background: rgba(255,255,255,0.05);
    color: rgba(255,255,255,0.8);
    font: inherit;
    font-size: 11px;
    outline: none;
  }
  .mly-pbar-source option { background: #1a1a1e; color: #fff; }

  .mly-footer {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 34px 16px;
    font-size: 10.5px;
    color: rgba(255,255,255,0.42);
    border-top: 1px solid rgba(255,255,255,0.06);
  }
  .mly-hint { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mly-offset { display: flex; align-items: center; gap: 6px; }
  .mly-offset-value {
    min-width: 44px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: rgba(255,255,255,0.62);
  }
  .mly-wordmark {
    letter-spacing: 0.22em;
    font-size: 9px;
    color: rgba(255,255,255,0.28);
  }
  `;

  /* ------------------------------------------------------------
     Mount
     ------------------------------------------------------------ */

  function injectStyles() {
    if (document.getElementById("mirage-lyrics-styles")) return;
    var style = document.createElement("style");
    style.id = "mirage-lyrics-styles";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function render() {
    var React = window.Spicetify && Spicetify.React;
    var ReactDOM = window.Spicetify && Spicetify.ReactDOM;

    if (!React || !ReactDOM) {
      var retry = setTimeout(render, 400);
      return function () {
        clearTimeout(retry);
      };
    }

    // Spicetify re-invokes render() on every navigation, not only on our own
    // route. Rebuilding the host elsewhere would park the overlay on top of
    // whatever page the user moved to.
    var routePath = "";
    try {
      var hist = Spicetify.Platform && Spicetify.Platform.History;
      routePath = (hist && hist.location && hist.location.pathname) || "";
    } catch (err) {
      routePath = "";
    }

    if (routePath && routePath.indexOf("/mirage-lyrics") === -1) {
      if (typeof window.__mirageLyricsCleanup === "function") {
        window.__mirageLyricsCleanup();
      }
      return function () {};
    }

    if (typeof window.__mirageLyricsCleanup === "function") {
      try {
        window.__mirageLyricsCleanup();
      } catch (err) {
        /* previous instance already gone */
      }
    }

    injectStyles();

    var host = document.querySelector(".Root__main-view");
    if (!host) host = document.querySelector(".main-view-container__scroll-node");
    if (!host) host = document.body;

    var container = document.createElement("div");
    container.className = "mly-host";
    container.id = "mirage-lyrics-root";
    host.appendChild(container);

    var App = createApp(React);
    var element = React.createElement(App);
    var root = null;

    if (typeof ReactDOM.createRoot === "function") {
      root = ReactDOM.createRoot(container);
      root.render(element);
    } else {
      ReactDOM.render(element, container);
    }

    var cleanup = function () {
      if (routeWatcher) {
        clearInterval(routeWatcher);
        routeWatcher = null;
      }
      if (routeUnlisten) {
        try {
          routeUnlisten();
        } catch (err) {
          /* listener already detached */
        }
        routeUnlisten = null;
      }
      try {
        if (root) root.unmount();
        else ReactDOM.unmountComponentAtNode(container);
      } catch (err) {
        /* unmount race */
      }
      if (container.parentNode) container.parentNode.removeChild(container);
      window.__mirageLyricsCleanup = null;
    };

    // The router mounts us on our own route but never unmounts on the way
    // out, so the host would otherwise sit on top of every other page. The
    // history listener alone is not reliable here, so the route is polled as
    // a backstop; either path tears the overlay down exactly once.
    var routeUnlisten = null;
    var routeWatcher = null;

    var currentPath = function () {
      try {
        var history = Spicetify.Platform && Spicetify.Platform.History;
        var loc = history && history.location;
        return (loc && loc.pathname) || "";
      } catch (err) {
        return "";
      }
    };

    try {
      var history = Spicetify.Platform && Spicetify.Platform.History;
      if (history && typeof history.listen === "function") {
        routeUnlisten = history.listen(function (location) {
          var path = (location && location.pathname) || currentPath();
          if (path && path.indexOf("/mirage-lyrics") === -1) cleanup();
        });
      }
    } catch (err) {
      routeUnlisten = null;
    }

    routeWatcher = setInterval(function () {
      var path = currentPath();
      if (path && path.indexOf("/mirage-lyrics") === -1) cleanup();
    }, 300);

    window.__mirageLyricsCleanup = cleanup;
    return cleanup;
  }

  window.MirageLyrics = {
    version: VERSION,
    render: render,
    _internal: {
      parseLrc: parseLrc,
      findActiveIndex: findActiveIndex,
      cleanTitle: cleanTitle,
      decodeBase64Utf8: decodeBase64Utf8,
    },
  };
  window.render = render;
})();
