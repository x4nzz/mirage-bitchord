/* ============================================================
   Mirage-BitChord — theme runtime
   Samples the current cover, clamps the result to a matte range,
   and exposes it to user.css as `--mb-cover-tint` ("r g b").
   Never neon, never muddy: saturation and lightness are bounded.
   ============================================================ */

(function MirageBitChordTheme() {
  "use strict";

  if (window.__mirageBitChordThemeLoaded) return;
  window.__mirageBitChordThemeLoaded = true;

  var TINT_VAR = "--mb-cover-tint";
  var ALPHA_VAR = "--mb-tint-alpha";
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
    h = ((h % 360) + 360) % 360 / 360;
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

  /* The clamp is the whole personality of the tint: keep the hue the
     artwork chose, then pull saturation and lightness into a narrow,
     matte band so nothing ever lands neon or turns to mud. */
  function matteFromRgb(r, g, b) {
    var hsl = rgbToHsl(r, g, b);
    var hue = hsl[0];
    var sat = clamp(hsl[1], 0.18, 0.42);
    var light = clamp(hsl[2], 0.30, 0.42);
    var out = hslToRgb(hue, sat, light);
    return out[0] + " " + out[1] + " " + out[2];
  }

  function toImageUrl(raw) {
    if (!raw) return null;
    if (raw.indexOf("spotify:image:") === 0) {
      return "https://i.scdn.co/image/" + raw.slice("spotify:image:".length);
    }
    if (raw.indexOf("spotify:") === 0) return null;
    return raw;
  }

  function currentCoverUrl() {
    var data = window.Spicetify && Spicetify.Player && Spicetify.Player.data;
    if (!data || !data.item) return null;
    var item = data.item;
    var meta = item.metadata || {};
    return (
      toImageUrl(meta.image_url) ||
      toImageUrl(meta.image_large_url) ||
      toImageUrl(item.album && item.album.images && item.album.images[0] && item.album.images[0].url) ||
      null
    );
  }

  /* Dominant hue by weighted histogram. Saturated pixels vote louder;
     near-greyscale pixels still count, just quietly. */
  function sampleImage(url) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";

      img.onload = function () {
        try {
          var size = 32;
          var canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          var ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return resolve(null);
          ctx.drawImage(img, 0, 0, size, size);
          var data = ctx.getImageData(0, 0, size, size).data;

          var buckets = new Array(24).fill(0);
          var sums = new Array(24);
          for (var i = 0; i < 24; i++) sums[i] = [0, 0, 0, 0];

          for (var p = 0; p < data.length; p += 4) {
            if (data[p + 3] < 200) continue;
            var r = data[p];
            var g = data[p + 1];
            var b = data[p + 2];
            var hsl = rgbToHsl(r, g, b);
            if (hsl[2] < 0.04 || hsl[2] > 0.96) continue;
            var bucket = Math.floor(hsl[0] / 15) % 24;
            var weight = 0.15 + hsl[1] * (1 - Math.abs(hsl[2] - 0.5) * 1.2);
            buckets[bucket] += weight;
            sums[bucket][0] += r * weight;
            sums[bucket][1] += g * weight;
            sums[bucket][2] += b * weight;
            sums[bucket][3] += weight;
          }

          var best = -1;
          var bestWeight = 0;
          for (var k = 0; k < buckets.length; k++) {
            if (buckets[k] > bestWeight) {
              bestWeight = buckets[k];
              best = k;
            }
          }

          if (best < 0 || sums[best][3] === 0) return resolve(null);
          var sum = sums[best];
          resolve(
            matteFromRgb(
              Math.round(sum[0] / sum[3]),
              Math.round(sum[1] / sum[3]),
              Math.round(sum[2] / sum[3])
            )
          );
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

  function colorExtractorFallback(uri) {
    if (!window.Spicetify || typeof Spicetify.colorExtractor !== "function") {
      return Promise.resolve(null);
    }
    return Promise.resolve(Spicetify.colorExtractor(uri))
      .then(function (palette) {
        if (!palette) return null;
        var pick =
          palette.VIBRANT ||
          palette.DARK_VIBRANT ||
          palette.LIGHT_VIBRANT ||
          palette.MUTED ||
          null;
        var hex = pick && (pick.hex || pick);
        if (!hex || typeof hex !== "string") return null;
        var clean = hex.replace("#", "");
        if (clean.length !== 6) return null;
        return matteFromRgb(
          parseInt(clean.slice(0, 2), 16),
          parseInt(clean.slice(2, 4), 16),
          parseInt(clean.slice(4, 6), 16)
        );
      })
      .catch(function () {
        return null;
      });
  }

  function cacheTint(url, tint) {
    if (tintCache.size >= CACHE_LIMIT) {
      var oldest = tintCache.keys().next();
      if (!oldest.done) tintCache.delete(oldest.value);
    }
    tintCache.set(url, tint);
  }

  function applyTint(tint) {
    if (!tint) return;
    document.documentElement.style.setProperty(TINT_VAR, tint);
    document.documentElement.style.setProperty(ALPHA_VAR, "0.16");
  }

  function refresh() {
    var url = currentCoverUrl();
    if (!url) return;

    var token = ++sampleToken;
    var cached = tintCache.get(url);
    if (cached) {
      applyTint(cached);
      return;
    }

    var uri =
      (window.Spicetify &&
        Spicetify.Player &&
        Spicetify.Player.data &&
        Spicetify.Player.data.item &&
        Spicetify.Player.data.item.uri) ||
      null;

    sampleImage(url).then(function (tint) {
      if (token !== sampleToken) return;
      if (tint) {
        cacheTint(url, tint);
        applyTint(tint);
        return;
      }
      colorExtractorFallback(uri).then(function (fallback) {
        if (token !== sampleToken || !fallback) return;
        cacheTint(url, fallback);
        applyTint(fallback);
      });
    });
  }

  function scheduleRefresh() {
    refresh();
    /* Artwork often lands a beat after the metadata does. */
    setTimeout(refresh, 350);
    setTimeout(refresh, 1200);
  }

  function boot() {
    document.body.classList.add("mirage-bitchord");

    if (!window.Spicetify || !Spicetify.Player) {
      setTimeout(boot, 500);
      return;
    }

    scheduleRefresh();

    try {
      Spicetify.Player.addEventListener("songchange", scheduleRefresh);
    } catch (err) {
      /* Player not ready; the poll below keeps the tint honest. */
    }

    var lastUrl = null;
    setInterval(function () {
      var url = currentCoverUrl();
      if (url && url !== lastUrl) {
        lastUrl = url;
        refresh();
      }
    }, 4000);

    window.MirageBitChord = {
      refresh: scheduleRefresh,
      version: "1.0.0",
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
