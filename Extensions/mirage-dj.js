/* ============================================================
   Mirage DJ — AI DJ console for Spotify
   Topbar trigger + Ctrl/Cmd+J. BYO OpenAI-compatible endpoint.
   Optional TTS through ElevenLabs or the system voice.
   Reads the live player, recent history and the current page,
   then drives search / queue / skip / volume through Spicetify.
   ============================================================ */

(function MirageDJ() {
  "use strict";

  const VERSION = "1.0.0";
  const CFG_KEY = "mirage-dj:config";
  const HISTORY_LIMIT = 24;
  const MAX_TOOL_ROUNDS = 4;

  if (window.__mirageDJ && typeof window.__mirageDJ.destroy === "function") {
    window.__mirageDJ.destroy();
  }

  /* ------------------------------------------------------------
     Config
     ------------------------------------------------------------ */

  const DEFAULT_CONFIG = {
    provider: "auto",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "gpt-4o-mini",
    advanced: false,
    temperature: 0.9,
    persona:
      "Vesper, a late-night radio DJ with a warm, unhurried voice. You know the catalogue deeply and you never oversell a track.",
    ttsProvider: "off", // off | browser | elevenlabs
    elevenKey: "",
    elevenVoice: "21m00Tcm4TlvDq8ikWAM",
    duckLevel: 0.22,
  };

  /* Key shapes are stable enough to route on before a single request goes
     out. Detection runs on paste and on blur; the manual dropdown only
     overrides it when the listener opens Advanced. */
  const PROVIDERS = {
    anthropic: {
      label: "Anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-4-5",
      fallbackModel: "claude-3-5-sonnet",
      modelsPath: "/models",
      auth: "x-api-key",
    },
    openai: {
      label: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4.1-mini",
      fallbackModel: "gpt-4o-mini",
      modelsPath: "/models",
      auth: "bearer",
    },
    google: {
      label: "Google Gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: "gemini-2.5-flash",
      fallbackModel: "gemini-2.0-flash",
      modelsPath: "/models",
      auth: "bearer",
    },
    groq: {
      label: "Groq",
      baseUrl: "https://api.groq.com/openai/v1",
      model: "llama-3.3-70b-versatile",
      fallbackModel: "llama-3.1-8b-instant",
      modelsPath: "/models",
      auth: "bearer",
    },
    openrouter: {
      label: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "anthropic/claude-3.5-sonnet",
      fallbackModel: "openai/gpt-4o-mini",
      modelsPath: "/models",
      auth: "bearer",
    },
    xai: {
      label: "xAI",
      baseUrl: "https://api.x.ai/v1",
      model: "grok-3-mini",
      fallbackModel: "grok-2-1212",
      modelsPath: "/models",
      auth: "bearer",
    },
    ollama: {
      label: "Ollama / LM Studio",
      baseUrl: "http://localhost:11434/v1",
      model: "llama3.1",
      fallbackModel: "",
      modelsPath: "/models",
      auth: "bearer",
    },
  };

  function providerMeta(id) {
    return PROVIDERS[id] || null;
  }

  function detectProvider(rawKey, rawBase) {
    const key = String(rawKey || "").trim();
    const base = String(rawBase || "").trim().toLowerCase();
    if (/^(https?:\/\/)?(127\.0\.0\.1|localhost|0\.0\.0\.0)/.test(base)) {
      return /1234/.test(base) ? "ollama" : "ollama";
    }
    if (key.startsWith("sk-ant-")) return "anthropic";
    if (key.startsWith("AIza")) return "google";
    if (key.startsWith("gsk_")) return "groq";
    if (key.startsWith("sk-or-v1-")) return "openrouter";
    if (key.startsWith("xai-")) return "xai";
    if (key.startsWith("sk-proj-")) return "openai";
    if (key.startsWith("sk-")) return "openai";
    if (!key && /localhost|127\.0\.0\.1/.test(base)) return "ollama";
    return "";
  }

  /* Ask the provider what it actually serves so a stale default model never
     reaches the request layer. Falls back silently — the picked default is
     good enough on its own. */
  async function verifyModels(providerId, key) {
    const meta = providerMeta(providerId);
    if (!meta) return null;
    const base = String(meta.baseUrl).replace(/\/+$/, "");
    const url = base + meta.modelsPath;
    const headers = { "Content-Type": "application/json" };
    if (meta.auth === "x-api-key") {
      headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers.Authorization = "Bearer " + key;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) return null;
      const json = await res.json();
      const list = (json && (json.data || json.models)) || [];
      const ids = list
        .map((item) => item && (item.id || item.name))
        .filter(Boolean)
        .map((id) => String(id).replace(/^models\//, ""));
      return ids.length ? ids : null;
    } catch (err) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function pickModel(providerId, available) {
    const meta = providerMeta(providerId);
    if (!meta) return "";
    if (Array.isArray(available) && available.length) {
      if (available.indexOf(meta.model) !== -1) return meta.model;
      if (meta.fallbackModel && available.indexOf(meta.fallbackModel) !== -1) {
        return meta.fallbackModel;
      }
      const preferred = available.find((id) => !/embed|whisper|tts|audio|image/.test(id));
      if (preferred) return preferred;
    }
    return meta.model;
  }

  let config = loadConfig();

  function loadConfig() {
    try {
      const raw = Spicetify.LocalStorage.get(CFG_KEY);
      if (!raw) return Object.assign({}, DEFAULT_CONFIG);
      const parsed = JSON.parse(raw);
      return Object.assign({}, DEFAULT_CONFIG, parsed && typeof parsed === "object" ? parsed : {});
    } catch (err) {
      return Object.assign({}, DEFAULT_CONFIG);
    }
  }

  function saveConfig() {
    try {
      Spicetify.LocalStorage.set(CFG_KEY, JSON.stringify(config));
    } catch (err) {
      console.warn("[Vesper] config save failed", err);
    }
  }

  function hasKey() {
    /* A local server needs no credential; every hosted provider does. */
    if (activeProvider() === "ollama") return true;
    return typeof config.apiKey === "string" && config.apiKey.trim().length > 8;
  }

  /* ------------------------------------------------------------
     Player helpers
     ------------------------------------------------------------ */

  function getVolume() {
    try {
      const v = Spicetify.Player.getVolume ? Spicetify.Player.getVolume() : null;
      if (typeof v === "number" && isFinite(v)) return v > 1 ? v / 100 : v;
    } catch (err) {
      /* fall through to player data */
    }
    const data = Spicetify.Player.data;
    const raw = data && typeof data.volume === "number" ? data.volume : 1;
    return raw > 1 ? raw / 100 : raw;
  }

  function setVolume(value) {
    const clamped = Math.min(1, Math.max(0, value));
    try {
      Spicetify.Player.setVolume(clamped);
    } catch (err) {
      console.warn("[Vesper] volume set failed", err);
    }
  }

  function currentTrack() {
    const data = Spicetify.Player.data;
    const item = data && data.item;
    if (!item) return null;
    const meta = item.metadata || {};
    const artists =
      meta.artist_name ||
      meta.artist ||
      (item.artists && item.artists.map((a) => a.name).join(", ")) ||
      "Unknown artist";
    return {
      uri: item.uri,
      title: meta.title || item.name || "Unknown track",
      artist: artists,
      album: meta.album_title || (item.album && item.album.name) || "",
      durationMs:
        (item.duration && item.duration.milliseconds) ||
        (Spicetify.Player.getDuration && Spicetify.Player.getDuration()) ||
        0,
    };
  }

  function progressMs() {
    try {
      return Spicetify.Player.getProgress ? Spicetify.Player.getProgress() : 0;
    } catch (err) {
      return 0;
    }
  }

  function isPlaying() {
    try {
      return Spicetify.Player.isPlaying ? Spicetify.Player.isPlaying() : false;
    } catch (err) {
      return false;
    }
  }

  const recentTracks = [];

  function rememberTrack(track) {
    if (!track || !track.uri) return;
    if (recentTracks.length && recentTracks[0].uri === track.uri) return;
    recentTracks.unshift({
      uri: track.uri,
      title: track.title,
      artist: track.artist,
      at: Date.now(),
    });
    if (recentTracks.length > HISTORY_LIMIT) recentTracks.length = HISTORY_LIMIT;
  }

  function seedHistory() {
    const seed = currentTrack();
    if (seed) rememberTrack(seed);

    const prev = (Spicetify.Queue && Spicetify.Queue.prevTracks) || [];
    for (let i = prev.length - 1; i >= 0 && recentTracks.length < 6; i--) {
      const entry = prev[i];
      const meta = (entry && (entry.contextTrack || entry).metadata) || {};
      rememberTrack({
        uri: (entry && (entry.contextTrack || entry).uri) || meta.uri,
        title: meta.title || meta.name,
        artist: meta.artist_name || meta.artist,
      });
    }
  }

  function upcomingTracks(limit) {
    const next = (Spicetify.Queue && Spicetify.Queue.nextTracks) || [];
    return next.slice(0, limit).map((entry) => {
      const meta = (entry && (entry.contextTrack || entry).metadata) || {};
      return {
        uri: (entry && (entry.contextTrack || entry).uri) || meta.uri,
        title: meta.title || meta.name || "",
        artist: meta.artist_name || meta.artist || "",
      };
    });
  }

  function pageContext() {
    const loc = (Spicetify.Platform && Spicetify.Platform.History && Spicetify.Platform.History.location) || window.location;
    return {
      path: loc.pathname || "/",
      search: loc.search || "",
    };
  }

  /* ------------------------------------------------------------
     Spotify actions
     ------------------------------------------------------------ */

  function assertTrackUri(uri) {
    if (typeof uri !== "string" || uri.indexOf("spotify:track:") !== 0) {
      throw new Error("Not a Spotify track URI: " + String(uri).slice(0, 80));
    }
    return uri;
  }

  async function searchTracks(query, limit) {
    const size = Math.min(20, Math.max(1, Number(limit) || 8));
    const url =
      "https://api.spotify.com/v1/search?q=" +
      encodeURIComponent(query) +
      "&type=track&limit=" +
      size;
    const res = await Spicetify.CosmosAsync.get(url);
    const items = (res && res.tracks && res.tracks.items) || [];
    return items.map((t) => ({
      uri: t.uri,
      title: t.name,
      artist: (t.artists || []).map((a) => a.name).join(", "),
      album: t.album && t.album.name,
      durationMs: t.duration_ms,
      explicit: !!t.explicit,
    }));
  }

  async function queueUris(uris) {
    const queued = [];
    for (const raw of uris || []) {
      let uri;
      try {
        uri = assertTrackUri(raw);
      } catch (err) {
        continue;
      }
      try {
        await Promise.resolve(Spicetify.addToQueue([{ uri }]));
        queued.push(uri);
      } catch (err) {
        try {
          await Spicetify.Platform.PlayerAPI.addToQueue([{ uri }]);
          queued.push(uri);
        } catch (inner) {
          console.warn("[Vesper] queue failed", uri, inner);
        }
      }
    }
    return queued;
  }

  function playUri(uri) {
    assertTrackUri(uri);
    if (typeof Spicetify.Player.playUri === "function") {
      Spicetify.Player.playUri(uri);
      return;
    }
    Spicetify.Platform.PlayerAPI.play({ uri });
  }

  function skip(direction) {
    if (direction === "previous") {
      Spicetify.Player.back();
    } else {
      Spicetify.Player.next();
    }
  }

  /* ------------------------------------------------------------
     LLM plumbing
     ------------------------------------------------------------ */

  const TOOLS = [
    {
      type: "function",
      function: {
        name: "search_tracks",
        description: "Search the Spotify catalogue for tracks. Always search before queueing anything.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search terms, e.g. 'sade no ordinary love'." },
            limit: { type: "integer", minimum: 1, maximum: 20, default: 8 },
          },
          required: ["query"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "queue_tracks",
        description: "Append tracks to the playback queue, in order. Use URIs returned by search_tracks.",
        parameters: {
          type: "object",
          properties: {
            uris: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 20 },
          },
          required: ["uris"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "play_track",
        description: "Start a specific track immediately.",
        parameters: {
          type: "object",
          properties: { uri: { type: "string" } },
          required: ["uri"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "skip_track",
        description: "Skip to the next track, or go back to the previous one.",
        parameters: {
          type: "object",
          properties: { direction: { type: "string", enum: ["next", "previous"] } },
          required: ["direction"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "set_volume",
        description: "Set Spotify volume as a percentage between 0 and 100.",
        parameters: {
          type: "object",
          properties: { percent: { type: "number", minimum: 0, maximum: 100 } },
          required: ["percent"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "read_history",
        description: "Read the recently played tracks and the upcoming queue.",
        parameters: {
          type: "object",
          properties: { limit: { type: "integer", minimum: 1, maximum: 24, default: 10 } },
        },
      },
    },
  ];

  function buildSystemPrompt() {
    const now = currentTrack();
    const context = {
      now: now
        ? Object.assign({}, now, {
            progressMs: progressMs(),
            playing: isPlaying(),
          })
        : null,
      recent: recentTracks.slice(0, 10),
      upcoming: upcomingTracks(5),
      page: pageContext(),
      localTime: new Date().toISOString(),
      volume: Math.round(getVolume() * 100),
    };

    return [
      "You are " + (config.persona || DEFAULT_CONFIG.persona) + ".",
      "You are running inside the listener's Spotify client as an AI DJ.",
      "",
      "Rules:",
      "- Never invent track URIs. Search first, then queue the exact URIs returned.",
      "- Queue between 3 and 8 tracks unless the listener asks for a different number.",
      "- Respect the current mood and tempo; build a set, not a shuffle.",
      "- Do not repeat anything in the recent list.",
      "- Spoken lines must be under 55 words, natural, and specific to the set.",
      "- Use the tools for every action. Never claim an action you did not call.",
      "- If the request is ambiguous, pick the most musical interpretation and go.",
      "",
      "Listener context:",
      JSON.stringify(context),
    ].join("\n");
  }

  function activeProvider() {
    const forced = config.provider && config.provider !== "auto" ? config.provider : "";
    if (forced && providerMeta(forced)) return forced;
    return detectProvider(config.apiKey, config.baseUrl) || "openai";
  }

  async function anthropicCompletion(messages, model) {
    const base = String(config.baseUrl || PROVIDERS.anthropic.baseUrl).replace(/\/+$/, "");
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    const turns = messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: String(m.content || "") }));

    const res = await fetch(base + "/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": String(config.apiKey || "").trim(),
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: system || undefined,
        messages: turns,
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const error = new Error("API " + res.status + ": " + text.slice(0, 400));
      error.status = res.status;
      error.body = text;
      throw error;
    }

    const json = await res.json();
    const text = (json.content || [])
      .filter((part) => part && part.type === "text")
      .map((part) => part.text)
      .join("")
      .trim();

    return { choices: [{ message: { role: "assistant", content: text } }] };
  }

  async function chatCompletion(messages, withTools) {
    const provider = activeProvider();
    if (provider === "anthropic") {
      /* Anthropic's native API is not OpenAI-shaped; it takes the JSON
         plan path instead of tool calls. */
      return anthropicCompletion(messages, config.model || PROVIDERS.anthropic.model);
    }

    const base = String(config.baseUrl || DEFAULT_CONFIG.baseUrl).replace(/\/+$/, "");
    const endpoint = base + "/chat/completions";
    const body = {
      model: config.model,
      messages,
      temperature: Number(config.temperature) || 0.9,
    };
    if (withTools) {
      body.tools = TOOLS;
      body.tool_choice = "auto";
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + String(config.apiKey || "").trim(),
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const error = new Error("API " + res.status + ": " + text.slice(0, 400));
      error.status = res.status;
      error.body = text;
      throw error;
    }

    return res.json();
  }

  function supportsToolError(err) {
    if (!err || !err.body) return false;
    const body = err.body.toLowerCase();
    return (
      body.indexOf("tool") !== -1 ||
      body.indexOf("function") !== -1 ||
      body.indexOf("unsupported") !== -1
    );
  }

  function extractPlan(text) {
    if (!text) return null;
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      const parsed = JSON.parse(match[0]);
      if (parsed && typeof parsed === "object") return parsed;
    } catch (err) {
      return null;
    }
    return null;
  }

  async function runPlan(plan) {
    const notes = [];
    if (plan && Array.isArray(plan.search)) {
      for (const query of plan.search.slice(0, 4)) {
        try {
          const results = await searchTracks(String(query), 5);
          notes.push({ search: query, results });
        } catch (err) {
          notes.push({ search: query, error: String(err.message || err) });
        }
      }
    }
    if (plan && Array.isArray(plan.queue) && plan.queue.length) {
      const queued = await queueUris(plan.queue);
      notes.push({ queued });
    }
    if (plan && plan.skip) {
      skip("next");
      notes.push({ skipped: true });
    }
    return notes;
  }

  async function executeToolCall(call) {
    const name = call.function && call.function.name;
    let args = {};
    try {
      args = JSON.parse((call.function && call.function.arguments) || "{}");
    } catch (err) {
      args = {};
    }

    switch (name) {
      case "search_tracks": {
        const results = await searchTracks(String(args.query || ""), args.limit);
        return { results: results.slice(0, 12) };
      }
      case "queue_tracks": {
        const queued = await queueUris(args.uris || []);
        return { queued: queued.length, uris: queued };
      }
      case "play_track": {
        playUri(args.uri);
        return { playing: args.uri };
      }
      case "skip_track": {
        skip(args.direction === "previous" ? "previous" : "next");
        return { skipped: args.direction || "next" };
      }
      case "set_volume": {
        const percent = Math.min(100, Math.max(0, Number(args.percent) || 0));
        setVolume(percent / 100);
        return { volume: percent };
      }
      case "read_history": {
        const limit = Math.min(HISTORY_LIMIT, Math.max(1, Number(args.limit) || 10));
        return { recent: recentTracks.slice(0, limit), upcoming: upcomingTracks(5) };
      }
      default:
        return { error: "Unknown tool: " + name };
    }
  }

  async function runTurn(userText) {
    if (!hasKey()) {
      openSettings();
      throw new Error("Add an API key first.");
    }

    const messages = [
      { role: "system", content: buildSystemPrompt() },
      { role: "user", content: userText },
    ];

    let useTools = true;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let response;
      try {
        response = await chatCompletion(messages, useTools);
      } catch (err) {
        if (useTools && supportsToolError(err)) {
          useTools = false;
          messages.push({
            role: "system",
            content:
              'Tools are unavailable. Reply with one JSON object only: {"say":"...","search":["query"],"queue":["spotify:track:..."],"skip":false}',
          });
          continue;
        }
        throw err;
      }

      const message = response && response.choices && response.choices[0] && response.choices[0].message;
      if (!message) throw new Error("Empty response from the model.");

      if (useTools && Array.isArray(message.tool_calls) && message.tool_calls.length) {
        messages.push(message);
        for (const call of message.tool_calls) {
          let result;
          try {
            result = await executeToolCall(call);
          } catch (err) {
            result = { error: String(err.message || err) };
          }
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result).slice(0, 6000),
          });
        }
        continue;
      }

      const text = (message.content || "").trim();
      if (!useTools) {
        const plan = extractPlan(text);
        if (plan) {
          const notes = await runPlan(plan);
          messages.push({ role: "assistant", content: text });
          messages.push({ role: "system", content: "Executed: " + JSON.stringify(notes).slice(0, 2000) });
          if (plan.say) {
            appendMessage("dj", String(plan.say));
            speak(String(plan.say));
          }
          return;
        }
      }

      if (text) {
        appendMessage("dj", text);
        speak(text);
      }
      return;
    }

    appendMessage("system", "Stopped after " + MAX_TOOL_ROUNDS + " tool rounds.");
  }

  /* ------------------------------------------------------------
     TTS + ducking
     ------------------------------------------------------------ */

  let savedVolume = null;
  let rampTimer = null;
  let audioEl = null;

  function rampTo(target, durationMs) {
    if (rampTimer) clearInterval(rampTimer);
    const from = getVolume();
    const start = performance.now();
    rampTimer = setInterval(() => {
      const k = Math.min(1, (performance.now() - start) / durationMs);
      setVolume(from + (target - from) * k);
      if (k >= 1) {
        clearInterval(rampTimer);
        rampTimer = null;
      }
    }, 30);
  }

  function duck() {
    if (savedVolume !== null) return;
    savedVolume = getVolume();
    rampTo(savedVolume * Math.min(1, Math.max(0.05, Number(config.duckLevel) || 0.22)), 380);
  }

  function unduck() {
    if (savedVolume === null) return;
    const restore = savedVolume;
    savedVolume = null;
    rampTo(restore, 620);
  }

  function stopSpeech() {
    if (audioEl) {
      try {
        audioEl.pause();
        if (audioEl.src) URL.revokeObjectURL(audioEl.src);
      } catch (err) {
        /* already stopped */
      }
      audioEl = null;
    }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    unduck();
  }

  async function speak(text) {
    if (!text || config.ttsProvider === "off") return;
    stopSpeech();

    if (config.ttsProvider === "browser") {
      if (!window.speechSynthesis) return;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.02;
      utterance.pitch = 0.95;
      utterance.onstart = duck;
      utterance.onend = unduck;
      utterance.onerror = unduck;
      window.speechSynthesis.speak(utterance);
      return;
    }

    if (config.ttsProvider !== "elevenlabs") return;
    if (!config.elevenKey) {
      appendMessage("system", "ElevenLabs key missing — falling back to the system voice.");
      config.ttsProvider = "browser";
      speak(text);
      return;
    }

    const voice = encodeURIComponent(config.elevenVoice || DEFAULT_CONFIG.elevenVoice);
    const url =
      "https://api.elevenlabs.io/v1/text-to-speech/" + voice + "?output_format=mp3_44100_128";

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "xi-api-key": config.elevenKey.trim(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_turbo_v2_5",
          voice_settings: { stability: 0.42, similarity_boost: 0.78, style: 0.35 },
        }),
      });

      if (!res.ok) throw new Error("ElevenLabs " + res.status);

      const blob = await res.blob();
      const audio = new Audio(URL.createObjectURL(blob));
      audioEl = audio;
      audio.onplay = duck;
      audio.onended = () => {
        unduck();
        URL.revokeObjectURL(audio.src);
      };
      audio.onerror = unduck;
      await audio.play();
    } catch (err) {
      appendMessage("system", "Voice failed: " + String(err.message || err));
      unduck();
    }
  }

  /* ------------------------------------------------------------
     UI
     ------------------------------------------------------------ */

  const CSS = `
  .mbdj-overlay {
    position: fixed; inset: 0; z-index: 2147483000;
    display: none; align-items: center; justify-content: center;
    background: rgba(8, 8, 10, 0.55);
    -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
    opacity: 0; transition: opacity 180ms ease;
    font-family: "SF Pro Text", "Inter", "Segoe UI", system-ui, sans-serif;
  }
  .mbdj-overlay.mbdj-open { display: flex; opacity: 1; }

  .mbdj-panel {
    width: min(620px, calc(100vw - 48px));
    max-height: min(78vh, 760px);
    display: flex; flex-direction: column;
    border-radius: 20px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(26, 26, 30, 0.86);
    -webkit-backdrop-filter: blur(30px) saturate(170%);
    backdrop-filter: blur(30px) saturate(170%);
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255,255,255,0.06);
    color: #fff; overflow: hidden;
    /* Keep clear of the Windows caption buttons overlay. */
    margin: 24px 12px 12px;
    transform: translateY(10px) scale(0.99);
    transition: transform 220ms cubic-bezier(0.2, 0.9, 0.25, 1.02);
  }
  .mbdj-overlay.mbdj-open .mbdj-panel { transform: translateY(0) scale(1); }

  .mbdj-head {
    display: flex; align-items: center; gap: 10px;
    padding: 16px 18px 12px; border-bottom: 1px solid rgba(255,255,255,0.07);
  }
  .mbdj-mark {
    width: 30px; height: 30px; border-radius: 9px;
    background: linear-gradient(145deg, #f6f6f8, #9a9aa2);
    color: #101012; display: flex; align-items: center; justify-content: center;
    font-weight: 800; font-size: 13px; letter-spacing: -0.04em; flex-shrink: 0;
  }
  .mbdj-title { font-size: 14px; font-weight: 650; letter-spacing: 0.01em; }
  .mbdj-sub { font-size: 11px; color: #9a9aa2; margin-top: 1px; }
  .mbdj-spacer { flex: 1; }
  .mbdj-icon-btn {
    width: 30px; height: 30px; border-radius: 8px; border: 1px solid transparent;
    background: transparent; color: #b3b3b3; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: background 140ms ease, color 140ms ease;
  }
  .mbdj-icon-btn:hover { background: rgba(255,255,255,0.07); color: #fff; }
  .mbdj-dot {
    width: 7px; height: 7px; border-radius: 50%; background: #6b6b72; flex-shrink: 0;
    transition: background 200ms ease, box-shadow 200ms ease;
  }
  .mbdj-dot.mbdj-busy { background: #fff; box-shadow: 0 0 0 4px rgba(255,255,255,0.10); animation: mbdj-pulse 1.4s ease-in-out infinite; }
  @keyframes mbdj-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }

  .mbdj-now {
    display: flex; align-items: center; gap: 10px;
    padding: 10px 18px; border-bottom: 1px solid rgba(255,255,255,0.06);
    font-size: 11.5px; color: #b3b3b3; min-width: 0;
  }
  .mbdj-now img { width: 30px; height: 30px; border-radius: 5px; object-fit: cover; flex-shrink: 0; }
  .mbdj-now-text { min-width: 0; overflow: hidden; }
  .mbdj-now-title { color: #fff; font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mbdj-now-artist { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }

  .mbdj-log {
    flex: 1; overflow-y: auto; padding: 14px 18px 6px;
    display: flex; flex-direction: column; gap: 9px;
    scrollbar-width: thin;
  }
  .mbdj-log::-webkit-scrollbar { width: 6px; }
  .mbdj-log::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 3px; }

  .mbdj-msg { max-width: 88%; font-size: 12.5px; line-height: 1.5; padding: 9px 12px; border-radius: 12px; white-space: pre-wrap; word-wrap: break-word; }
  .mbdj-msg.mbdj-user { align-self: flex-end; background: rgba(255,255,255,0.12); color: #fff; border-bottom-right-radius: 4px; }
  .mbdj-msg.mbdj-dj { align-self: flex-start; background: rgba(255,255,255,0.045); color: #e8e8ea; border-bottom-left-radius: 4px; }
  .mbdj-msg.mbdj-system { align-self: center; background: transparent; color: #7c7c84; font-size: 11px; text-align: center; }
  .mbdj-msg.mbdj-error { align-self: center; background: rgba(224,69,95,0.14); color: #ff9aa8; font-size: 11.5px; }

  .mbdj-chips { display: flex; gap: 6px; padding: 10px 18px 0; flex-wrap: wrap; }
  .mbdj-chip {
    border: 1px solid rgba(255,255,255,0.10); background: rgba(255,255,255,0.03);
    color: #cfcfd4; font-size: 11px; padding: 5px 10px; border-radius: 999px;
    cursor: pointer; transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
  }
  .mbdj-chip:hover { background: rgba(255,255,255,0.08); border-color: rgba(255,255,255,0.2); color: #fff; }

  .mbdj-compose { display: flex; gap: 8px; padding: 12px 18px 16px; }
  .mbdj-input {
    flex: 1; min-height: 42px; max-height: 120px; resize: none;
    border-radius: 11px; border: 1px solid rgba(255,255,255,0.12);
    background: rgba(0,0,0,0.25); color: #fff; font: inherit; font-size: 12.5px;
    padding: 11px 12px; outline: none; line-height: 1.45;
  }
  .mbdj-input::placeholder { color: #6f6f77; }
  .mbdj-input:focus { border-color: rgba(255,255,255,0.28); }
  .mbdj-send {
    width: 42px; border-radius: 11px; border: 1px solid rgba(255,255,255,0.14);
    background: #f4f4f6; color: #101012; cursor: pointer; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    transition: transform 150ms cubic-bezier(0.2,0.9,0.25,1.02), background 150ms ease;
  }
  .mbdj-send:hover { transform: scale(1.04); }
  .mbdj-send:active { transform: scale(0.95); }
  .mbdj-send:disabled { opacity: 0.4; cursor: default; transform: none; }

  .mbdj-settings { display: none; flex: 1; min-height: 0; padding: 14px 18px 18px; overflow-y: auto; }
  .mbdj-settings.mbdj-show { display: block; }
  .mbdj-field { margin-bottom: 12px; }
  .mbdj-label { display: block; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.08em; color: #8b8b93; margin-bottom: 5px; }
  .mbdj-text, .mbdj-select {
    width: 100%; box-sizing: border-box; border-radius: 9px;
    border: 1px solid rgba(255,255,255,0.12); background: rgba(0,0,0,0.25);
    color: #fff; font: inherit; font-size: 12px; padding: 9px 10px; outline: none;
  }
  .mbdj-text:focus, .mbdj-select:focus { border-color: rgba(255,255,255,0.28); }
  .mbdj-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .mbdj-note { font-size: 10.5px; color: #7c7c84; line-height: 1.45; margin-top: 2px; }
  .mbdj-detect {
    margin-top: 7px; padding: 7px 9px; border-radius: 8px;
    border: 1px dashed rgba(255,255,255,0.14);
    font-size: 11px; color: #8b8b93; line-height: 1.4;
  }
  .mbdj-detect-ok {
    border-style: solid; border-color: rgba(250,36,60,0.4);
    color: #f6d9dd; background: rgba(250,36,60,0.10);
  }
  .mbdj-adv-toggle {
    width: 100%; margin: 2px 0 10px; padding: 7px; border-radius: 8px;
    border: 1px solid rgba(255,255,255,0.10); background: transparent;
    color: #9a9aa2; font: inherit; font-size: 11px; cursor: pointer;
    transition: color 140ms ease, border-color 140ms ease;
  }
  .mbdj-adv-toggle:hover { color: #fff; border-color: rgba(255,255,255,0.22); }
  .mbdj-adv-box { display: none; padding: 12px; margin-bottom: 12px; border-radius: 10px; background: rgba(0,0,0,0.22); }
  .mbdj-adv-box.mbdj-show { display: block; }
  .mbdj-save {
    width: 100%; margin-top: 4px; padding: 10px; border-radius: 9px;
    border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.10);
    color: #fff; font: inherit; font-size: 12px; cursor: pointer;
  }
  .mbdj-save:hover { background: rgba(255,255,255,0.16); }
  .mbdj-fallback-btn {
    position: relative; width: 30px; height: 30px; border-radius: 50%;
    border: 1px solid rgba(255,255,255,0.12); background: transparent;
    color: #b3b3b3; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
    margin: 0 4px;
  }
  .mbdj-fallback-btn:hover { color: #fff; background: rgba(255,255,255,0.06); }
  `;

  const ICON_MIC =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-5 9a1 1 0 1 0-2 0 7 7 0 0 0 6 6.93V21H8.5a1 1 0 1 0 0 2h7a1 1 0 1 0 0-2H14v-2.07A7 7 0 0 0 20 12a1 1 0 1 0-2 0 5 5 0 0 1-10 0Z"/></svg>';
  const ICON_CLOSE =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const ICON_GEAR =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 8.5A3.5 3.5 0 1 0 12 15.5 3.5 3.5 0 0 0 12 8.5Zm9.1 4.9-.02-.9.02-.9-2.1-.36a7.2 7.2 0 0 0-.62-1.5l1.24-1.73-1.27-1.27-1.73 1.24a7.2 7.2 0 0 0-1.5-.62L14.76 3.5h-1.8l-.36 2.1a7.2 7.2 0 0 0-1.5.62L9.37 4.98 8.1 6.25l1.24 1.73a7.2 7.2 0 0 0-.62 1.5l-2.1.36v1.8l2.1.36c.13.53.34 1.03.62 1.5L8.1 15.23l1.27 1.27 1.73-1.24c.47.28.97.49 1.5.62l.36 2.1h1.8l.36-2.1c.53-.13 1.03-.34 1.5-.62l1.73 1.24 1.27-1.27-1.24-1.73c.28-.47.49-.97.62-1.5l2.1-.36Z"/></svg>';
  const ICON_SEND =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6l.02 6.53L15 12 3.42 13.87Z"/></svg>';

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        if (key === "class") node.className = attrs[key];
        else if (key === "text") node.textContent = attrs[key];
        else if (key === "html") node.innerHTML = attrs[key];
        else if (key.indexOf("on") === 0 && typeof attrs[key] === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), attrs[key]);
        } else if (key === "style" && typeof attrs[key] === "object") {
          Object.assign(node.style, attrs[key]);
        } else if (attrs[key] !== null && attrs[key] !== undefined) {
          node.setAttribute(key, attrs[key]);
        }
      }
    }
    for (const child of children || []) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  let overlay = null;
  let panel = null;
  let logEl = null;
  let inputEl = null;
  let sendBtn = null;
  let nowTitleEl = null;
  let nowArtistEl = null;
  let nowImgEl = null;
  let dotEl = null;
  let settingsEl = null;
  let composeEl = null;
  let chipsEl = null;
  let busy = false;
  let fallbackButton = null;

  function injectStyles() {
    if (document.getElementById("mirage-dj-styles")) return;
    const style = document.createElement("style");
    style.id = "mirage-dj-styles";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function appendMessage(role, text) {
    if (!logEl) return;
    const node = el("div", {
      class:
        "mbdj-msg " +
        (role === "user"
          ? "mbdj-user"
          : role === "dj"
          ? "mbdj-dj"
          : role === "error"
          ? "mbdj-error"
          : "mbdj-system"),
      text,
    });
    logEl.appendChild(node);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function setBusy(value) {
    busy = value;
    if (dotEl) dotEl.classList.toggle("mbdj-busy", value);
    if (sendBtn) sendBtn.disabled = value;
  }

  function refreshNowPlaying() {
    if (!nowTitleEl) return;
    const track = currentTrack();
    const data = Spicetify.Player.data;
    const image =
      data &&
      data.item &&
      data.item.metadata &&
      (data.item.metadata.image_url || data.item.metadata.image_small_url);
    if (track) {
      nowTitleEl.textContent = track.title;
      nowArtistEl.textContent = track.artist;
    } else {
      nowTitleEl.textContent = "Nothing playing";
      nowArtistEl.textContent = "Queue something to start";
    }
    if (nowImgEl) {
      if (image) {
        const url = image.indexOf("spotify:image:") === 0
          ? "https://i.scdn.co/image/" + image.slice("spotify:image:".length)
          : image;
        nowImgEl.src = url;
        nowImgEl.style.display = "";
      } else {
        nowImgEl.removeAttribute("src");
        nowImgEl.style.display = "none";
      }
    }
  }

  async function submit(text) {
    const value = String(text || "").trim();
    if (!value || busy) return;
    if (!hasKey()) {
      appendMessage("system", "Add an OpenAI-compatible API key in settings first.");
      openSettings();
      return;
    }
    appendMessage("user", value);
    if (inputEl) {
      inputEl.value = "";
      inputEl.style.height = "auto";
    }
    setBusy(true);
    try {
      await runTurn(value);
    } catch (err) {
      appendMessage("error", String((err && err.message) || err));
    } finally {
      setBusy(false);
      refreshNowPlaying();
    }
  }

  function openSettings() {
    if (!settingsEl) return;
    settingsEl.classList.add("mbdj-show");
    if (composeEl) composeEl.style.display = "none";
    if (chipsEl) chipsEl.style.display = "none";
    if (logEl) logEl.style.display = "none";
  }

  function closeSettings() {
    if (!settingsEl) return;
    settingsEl.classList.remove("mbdj-show");
    if (composeEl) composeEl.style.display = "";
    if (chipsEl) chipsEl.style.display = "";
    if (logEl) logEl.style.display = "";
  }

  function bindSettings() {
    const get = (id) => settingsEl.querySelector("#" + id);

    const detectEl = get("mbdj-detect");
    const keyInput = get("mbdj-key");
    const baseInput = get("mbdj-base");
    const modelInput = get("mbdj-model");
    const providerSelect = get("mbdj-provider");
    const advBox = get("mbdj-advanced-box");
    const advToggle = get("mbdj-advanced-toggle");
    const temp = get("mbdj-temp");
    const duck = get("mbdj-duck");
    const tts = get("mbdj-tts");
    const persona = get("mbdj-persona");
    const elevenKey = get("mbdj-eleven-key");
    const elevenVoice = get("mbdj-eleven-voice");

    const paintAdvanced = () => {
      if (advBox) advBox.classList.toggle("mbdj-show", Boolean(config.advanced));
      if (advToggle) advToggle.textContent = config.advanced ? "Hide advanced" : "Advanced";
    };

    const paintDetect = (text, tone) => {
      if (!detectEl) return;
      detectEl.textContent = text;
      detectEl.className = "mbdj-detect" + (tone ? " mbdj-detect-" + tone : "");
    };

    const syncFields = () => {
      if (keyInput) keyInput.value = config.apiKey || "";
      if (baseInput) baseInput.value = config.baseUrl || "";
      if (modelInput) modelInput.value = config.model || "";
      if (providerSelect) providerSelect.value = config.provider || "auto";
      if (temp) temp.value = String(config.temperature);
      if (duck) duck.value = String(config.duckLevel);
      if (tts) tts.value = config.ttsProvider;
      if (persona) persona.value = config.persona || "";
      if (elevenKey) elevenKey.value = config.elevenKey || "";
      if (elevenVoice) elevenVoice.value = config.elevenVoice || "";
      paintAdvanced();
    };

    let detectToken = 0;

    const runDetect = async (verify) => {
      const token = ++detectToken;
      const detected = detectProvider(config.apiKey, config.baseUrl);
      const id =
        config.provider && config.provider !== "auto" && providerMeta(config.provider)
          ? config.provider
          : detected;
      const meta = providerMeta(id);

      if (!meta) {
        paintDetect(
          config.apiKey ? "Key not recognised — open Advanced to set the endpoint." : "No key yet.",
          ""
        );
        return;
      }

      config.baseUrl = meta.baseUrl;
      /* A different provider means the previous model id belongs to someone
         else's catalogue; adopt that provider's default until Advanced says
         otherwise. */
      if (config.resolvedProvider !== id) {
        config.resolvedProvider = id;
        config.model = meta.model;
        if (modelInput) modelInput.value = meta.model;
        saveConfig();
      } else if (!config.model) {
        config.model = meta.model;
      }
      syncFields();
      paintDetect(meta.label + " · " + config.model, "ok");

      if (!verify || !config.apiKey) return;
      const models = await verifyModels(id, config.apiKey);
      if (token !== detectToken || !models) return;
      const chosen = pickModel(id, models);
      if (chosen && chosen !== config.model) {
        config.model = chosen;
        if (modelInput) modelInput.value = chosen;
        saveConfig();
      }
      paintDetect(meta.label + " · " + config.model + " · verified", "ok");
    };

    if (keyInput) {
      let keyTimer = null;
      keyInput.addEventListener("input", () => {
        config.apiKey = keyInput.value.trim();
        clearTimeout(keyTimer);
        keyTimer = setTimeout(() => {
          runDetect(false);
          saveConfig();
        }, 320);
      });
      keyInput.addEventListener("blur", () => {
        config.apiKey = keyInput.value.trim();
        runDetect(true);
        saveConfig();
      });
    }

    if (baseInput) {
      baseInput.addEventListener("input", () => {
        config.baseUrl = baseInput.value.trim();
      });
      baseInput.addEventListener("blur", () => {
        config.baseUrl = baseInput.value.trim();
        runDetect(Boolean(config.apiKey));
        saveConfig();
      });
    }

    if (modelInput) {
      modelInput.addEventListener("input", () => {
        config.model = modelInput.value.trim();
        saveConfig();
      });
    }

    if (providerSelect) {
      providerSelect.addEventListener("change", () => {
        config.provider = providerSelect.value;
        const meta = providerMeta(config.provider);
        if (meta) {
          config.baseUrl = meta.baseUrl;
          config.model = meta.model;
        }
        syncFields();
        runDetect(Boolean(config.apiKey));
        saveConfig();
      });
    }

    if (advToggle) {
      advToggle.addEventListener("click", () => {
        config.advanced = !config.advanced;
        paintAdvanced();
        saveConfig();
      });
    }

    if (temp) {
      temp.addEventListener("input", () => {
        config.temperature = Number(temp.value) || DEFAULT_CONFIG.temperature;
      });
    }

    if (duck) {
      duck.addEventListener("input", () => {
        config.duckLevel = Number(duck.value) || DEFAULT_CONFIG.duckLevel;
      });
    }

    if (tts) {
      tts.addEventListener("change", () => {
        config.ttsProvider = tts.value;
      });
    }

    if (persona) {
      persona.addEventListener("input", () => {
        config.persona = persona.value;
      });
    }

    if (elevenKey) {
      elevenKey.addEventListener("input", () => {
        config.elevenKey = elevenKey.value;
      });
    }

    if (elevenVoice) {
      elevenVoice.addEventListener("input", () => {
        config.elevenVoice = elevenVoice.value;
      });
    }

    const save = get("mbdj-save");
    if (save) {
      save.addEventListener("click", () => {
        saveConfig();
        closeSettings();
        appendMessage("system", "Settings saved.");
        try {
          Spicetify.showNotification("Vesper settings saved");
        } catch (err) {
          /* notification unavailable */
        }
      });
    }

    syncFields();
    if (config.apiKey) runDetect(false);
  }

  function buildPanel() {
    overlay = el("div", { class: "mbdj-overlay" });

    const head = el("div", { class: "mbdj-head" }, [
      el("div", { class: "mbdj-mark", text: "V" }),
      el("div", {}, [
        el("div", { class: "mbdj-title", text: "Vesper" }),
        el("div", { class: "mbdj-sub", text: "AI DJ · Ctrl+J" }),
      ]),
      el("div", { class: "mbdj-spacer" }),
      (dotEl = el("div", { class: "mbdj-dot" })),
      (function () {
        const gear = el("button", {
          class: "mbdj-icon-btn",
          type: "button",
          title: "Settings",
          html: ICON_GEAR,
          onclick: () => {
            if (settingsEl && settingsEl.classList.contains("mbdj-show")) closeSettings();
            else openSettings();
          },
        });
        return gear;
      })(),
      el("button", {
        class: "mbdj-icon-btn",
        type: "button",
        title: "Close",
        html: ICON_CLOSE,
        onclick: close,
      }),
    ]);

    const now = el("div", { class: "mbdj-now" }, [
      (nowImgEl = el("img", { alt: "" })),
      el("div", { class: "mbdj-now-text" }, [
        (nowTitleEl = el("div", { class: "mbdj-now-title", text: "Nothing playing" })),
        (nowArtistEl = el("div", { class: "mbdj-now-artist", text: "" })),
      ]),
    ]);

    logEl = el("div", { class: "mbdj-log" });
    logEl.appendChild(
      el("div", {
        class: "mbdj-msg mbdj-system",
        text: "Vesper is on the air. Ask for a mood, a decade, a segue, or a whole set.",
      })
    );

    chipsEl = el("div", { class: "mbdj-chips" }, [
      el("button", {
        class: "mbdj-chip",
        type: "button",
        text: "Keep this vibe · 5 tracks",
        onclick: () => submit("Keep this exact vibe going. Queue 5 tracks that flow out of what is playing now."),
      }),
      el("button", {
        class: "mbdj-chip",
        type: "button",
        text: "Late-night set",
        onclick: () => submit("Build a 6 track late-night set: slow, spacious, after-midnight. Queue it."),
      }),
      el("button", {
        class: "mbdj-chip",
        type: "button",
        text: "Something new",
        onclick: () => submit("Queue 5 tracks from artists I have not played recently. Keep the energy where it is."),
      }),
      el("button", {
        class: "mbdj-chip",
        type: "button",
        text: "Why this track?",
        onclick: () => submit("Talk about the track that is playing now: what makes it work, and what should follow it."),
      }),
    ]);

    inputEl = el("textarea", {
      class: "mbdj-input",
      placeholder: "Ask Vesper — a mood, a decade, a whole set (Ctrl+Enter)",
      rows: "1",
    });
    inputEl.addEventListener("input", () => {
      inputEl.style.height = "auto";
      inputEl.style.height = Math.min(120, inputEl.scrollHeight) + "px";
    });
    inputEl.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        submit(inputEl.value);
      }
    });

    sendBtn = el("button", {
      class: "mbdj-send",
      type: "button",
      title: "Send",
      html: ICON_SEND,
      onclick: () => submit(inputEl.value),
    });

    composeEl = el("div", { class: "mbdj-compose" }, [inputEl, sendBtn]);

    settingsEl = el("div", { class: "mbdj-settings" }, [
      el("div", { class: "mbdj-field" }, [
        el("label", { class: "mbdj-label", text: "API key" }),
        el("input", {
          id: "mbdj-key",
          class: "mbdj-text",
          type: "password",
          spellcheck: "false",
          placeholder: "sk-…  ·  sk-ant-…  ·  AIza…  ·  gsk_…  ·  xai-…",
        }),
        el("div", { class: "mbdj-note", text: "Paste any provider key — Vesper detects it and picks a model." }),
        el("div", { id: "mbdj-detect", class: "mbdj-detect", text: "No key yet." }),
      ]),
      el("button", {
        id: "mbdj-advanced-toggle",
        class: "mbdj-adv-toggle",
        type: "button",
        text: "Advanced",
      }),
      el("div", { id: "mbdj-advanced-box", class: "mbdj-adv-box" }, [
        el("div", { class: "mbdj-field" }, [
          el("label", { class: "mbdj-label", text: "Provider" }),
          el(
            "select",
            { id: "mbdj-provider", class: "mbdj-select" },
            [{ id: "auto", label: "Auto-detect" }]
              .concat(
                Object.keys(PROVIDERS).map((id) => ({ id, label: PROVIDERS[id].label }))
              )
              .map((option) => el("option", { value: option.id, text: option.label }))
          ),
        ]),
        el("div", { class: "mbdj-field" }, [
          el("label", { class: "mbdj-label", text: "API base URL" }),
          el("input", {
            id: "mbdj-base",
            class: "mbdj-text",
            type: "text",
            spellcheck: "false",
            placeholder: "https://api.openai.com/v1",
          }),
        ]),
        el("div", { class: "mbdj-field" }, [
          el("label", { class: "mbdj-label", text: "Model" }),
          el("input", { id: "mbdj-model", class: "mbdj-text", type: "text", spellcheck: "false" }),
        ]),
      ]),
      el("div", { class: "mbdj-field" }, [
        el("label", { class: "mbdj-label", text: "Temperature" }),
        el("input", { id: "mbdj-temp", class: "mbdj-text", type: "number", min: "0", max: "2", step: "0.1" }),
      ]),
      el("div", { class: "mbdj-field" }, [
        el("label", { class: "mbdj-label", text: "DJ persona" }),
        el("textarea", { id: "mbdj-persona", class: "mbdj-text", rows: "3" }),
      ]),
      el("div", { class: "mbdj-field" }, [
        el("label", { class: "mbdj-label", text: "Voice" }),
        el("select", { id: "mbdj-tts", class: "mbdj-select" }, [
          el("option", { value: "off", text: "Off" }),
          el("option", { value: "browser", text: "System voice" }),
          el("option", { value: "elevenlabs", text: "ElevenLabs" }),
        ]),
      ]),
      el("div", { class: "mbdj-row2" }, [
        el("div", { class: "mbdj-field" }, [
          el("label", { class: "mbdj-label", text: "ElevenLabs key" }),
          el("input", { id: "mbdj-eleven-key", class: "mbdj-text", type: "password", spellcheck: "false" }),
        ]),
        el("div", { class: "mbdj-field" }, [
          el("label", { class: "mbdj-label", text: "Voice ID" }),
          el("input", { id: "mbdj-eleven-voice", class: "mbdj-text", type: "text", spellcheck: "false" }),
        ]),
      ]),
      el("div", { class: "mbdj-field" }, [
        el("label", { class: "mbdj-label", text: "Duck level while speaking" }),
        el("input", { id: "mbdj-duck", class: "mbdj-text", type: "number", min: "0.05", max: "1", step: "0.05" }),
        el("div", { class: "mbdj-note", text: "0.22 keeps the music at 22% under the voice, then restores it." }),
      ]),
      el("button", { id: "mbdj-save", class: "mbdj-save", type: "button", text: "Save settings" }),
    ]);

    panel = el("div", { class: "mbdj-panel" }, [head, now, logEl, chipsEl, composeEl, settingsEl]);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    overlay.addEventListener("mousedown", (event) => {
      if (event.target === overlay) close();
    });

    bindSettings();
    refreshNowPlaying();
  }

  function open() {
    if (!overlay) buildPanel();
    overlay.classList.add("mbdj-open");
    refreshNowPlaying();
    setTimeout(() => {
      if (inputEl) inputEl.focus();
    }, 60);
  }

  function close() {
    if (!overlay) return;
    overlay.classList.remove("mbdj-open");
    stopSpeech();
  }

  function toggle() {
    if (!overlay) buildPanel();
    if (overlay.classList.contains("mbdj-open")) close();
    else open();
  }

  function injectFallbackButton() {
    const host =
      document.querySelector(".main-nowPlayingBar-extraControls") ||
      document.querySelector(".main-nowPlayingBar-right");
    if (!host) return false;

    fallbackButton = el("button", {
      class: "mbdj-fallback-btn",
      type: "button",
      title: "Vesper (Ctrl+J)",
      html: ICON_MIC,
      onclick: toggle,
    });
    host.insertBefore(fallbackButton, host.firstChild);
    return true;
  }

  function registerTrigger() {
    /* The Mirage theme owns the pill trigger; the topbar button is only a
       fallback for a stock Spotify shell. */
    try {
      if (Spicetify.Topbar && typeof Spicetify.Topbar.Button === "function") {
        Spicetify.Topbar.Button("Vesper", ICON_MIC, toggle, false);
      }
    } catch (err) {
      console.warn("[Vesper] topbar registration failed", err);
    }
  }

  /* ------------------------------------------------------------
     Wiring + teardown
     ------------------------------------------------------------ */

  const keyHandler = (event) => {
    const key = event.key ? event.key.toLowerCase() : "";
    if ((event.ctrlKey || event.metaKey) && key === "j") {
      event.preventDefault();
      toggle();
    } else if (key === "escape" && overlay && overlay.classList.contains("mbdj-open")) {
      close();
    }
  };

  let historyUnlisten = null;
  let playerUnlisten = null;

  function boot() {
    injectStyles();
    seedHistory();

    try {
      playerUnlisten = Spicetify.Player.addEventListener("songchange", () => {
        rememberTrack(currentTrack());
        refreshNowPlaying();
      });
    } catch (err) {
      console.warn("[Vesper] player listener failed", err);
    }

    try {
      if (Spicetify.Platform && Spicetify.Platform.History && typeof Spicetify.Platform.History.listen === "function") {
        historyUnlisten = Spicetify.Platform.History.listen(() => {
          /* Page changes alter what "this playlist" means; the next
             prompt picks the new context up automatically. */
          refreshNowPlaying();
        });
      }
    } catch (err) {
      /* history listener is optional */
    }

    document.addEventListener("keydown", keyHandler, true);
    registerTrigger();

    const timer = setInterval(() => {
      if (document.hidden) return;
      if (overlay && overlay.classList.contains("mbdj-open")) refreshNowPlaying();
    }, 5000);

    window.__mirageDJ = {
      version: VERSION,
      open,
      close,
      toggle,
      destroy() {
        document.removeEventListener("keydown", keyHandler, true);
        clearInterval(timer);
        stopSpeech();
        if (historyUnlisten) {
          try {
            historyUnlisten();
          } catch (err) {
            /* already detached */
          }
          historyUnlisten = null;
        }
        if (typeof playerUnlisten === "function") {
          try {
            playerUnlisten();
          } catch (err) {
            /* already detached */
          }
          playerUnlisten = null;
        }
        if (fallbackButton && fallbackButton.parentNode) fallbackButton.parentNode.removeChild(fallbackButton);
        fallbackButton = null;
        if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
        overlay = null;
        panel = null;
        logEl = null;
        inputEl = null;
        settingsEl = null;
        const style = document.getElementById("mirage-dj-styles");
        if (style) style.remove();
        if (window.__mirageDJ === api) window.__mirageDJ = null;
      },
      config: () => Object.assign({}, config),
    };

    var api = window.__mirageDJ;
    console.log("[Vesper] v" + VERSION + " ready — Ctrl+J");
  }

  if (!window.Spicetify || !Spicetify.Player) {
    setTimeout(boot, 700);
  } else {
    boot();
  }
})();
