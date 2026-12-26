/*
 * expressive-media-card
 * Copyright (c) 2026 Paul Owen
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * A "now playing" card for a TV or AV receiver that has other players behind its inputs. It merges
 * the TV (e.g. LG webOS), a Plex player on one of its inputs (e.g. Infuse on an Apple TV), an
 * optional player such as an Apple TV or a Cast box, and an optional TV guide sensor into one view:
 * artwork or a blurred channel logo behind the title, a progress line, transport discs and volume
 * on expressive-slider-card.
 *
 *   type: custom:expressive-media-card
 *   entity: media_player.lg_tv          # the TV or receiver: volume, power state, source, channel
 *   plex: media_player.plex_infuse      # optional Plex player behind `plex_source`
 *   plex_source: Apple TV               # the TV source the Plex player sits behind
 *   player: media_player.apple_tv       # optional player behind an input (Apple TV, Cast box): its titles and transport
 *   player_source: Apple TV             # the TV source the player is on; omit to use it on any source
 *   live_source: Live TV                # the TV source that means broadcast TV
 *   guide: sensor.tv_guide_now          # optional programme on now, as a TVHeadend EPG entry:
 *                                       #   attributes channelName, title, start, stop (epoch seconds)
 *   guide_next: sensor.tv_guide_next    # optional programme after it: attributes title, start
 *   name: TV                            # optional block heading: name, a Channels toggle, and the TV's source
 *   logos: /local/tv-logos/             # folder with channels.json and the channel logos it names; false = none
 *                                       #   also used for a player whose artist is a channel name (YouTube TV)
 *   channels:                           # optional now-and-next list of every channel, opened from the heading
 *     epg: rest_command.tvheadend_epg   # returns TVHeadend /api/epg/events/grid JSON for now to a few hours on
 *     rows: 4                           # rows visible before the list scrolls
 *   backdrop: image.tv_backdrop         # optional wide artwork for the Plex item; the Plex poster otherwise
 *   ratings: /local/ratings/            # folder of age-rating symbols: BBFC_PG.svg, TV-14.svg ...; false = none
 *   volume:                             # merged into the expressive-slider-card config for the TV
 *     max: 25
 *   volume_idle: 10                     # seconds before the volume line gives way to the discs again; 0 = stays open
 *   styles:                             # one block per element, as in expressive-slider-card
 *     title:
 *       size: 14
 *     blur:
 *       blur: 40                        # px
 *       zoom: 3                         # logo size behind, as a multiple of the sharp logo
 *       strength: 50                    # % opacity
 *
 * Elements: heading, name, toggle, settings, source, card, hero, backdrop, logo, tile, badge, title, subtitle, progress, bar,
 * times, controls, disc, power, speaker, volume, channels, channel; in speaker mode also mic, list, item, menu, cover.
 * Properties are CSS names; size, weight and colour are short for font-size, font-weight and color.
 * Bare numbers become px. Each block can also be a list of single properties.
 *
 * A power disc turns the TV off, if the TV supports it.
 * The speaker disc at the right of the controls swaps the discs for the volume line, and back.
 * Tapping a channel tunes the TV to it (switching the TV to `live_source` first if needed).
 * The card hides itself while the TV is off or unavailable.
 *
 * Speaker mode, for a Sonos or Music Assistant player:
 *
 *   type: custom:expressive-media-card
 *   mode: speaker
 *   entity: media_player.kitchen_sonos
 *   name: Kitchen
 *   group:                              # optional rooms offered under "Play on" in the heading
 *     - media_player.dining_room_sonos
 *   queue: true                         # Queue toggle in the heading (Sonos and Music Assistant)
 *   favourites: true                    # Favourites toggle: Sonos favourites, or Music Assistant library favourites
 *   music_assistant_player: media_player.kitchen_ma  # the speaker's Music Assistant player, when entity is the Sonos one:
 *                                       #   its favourites are listed first and played through it, and its queue shows while it plays
 *   music_assistant: 01ABC...           # Music Assistant config entry, if the card can't look it up
 *   music_assistant_url: https://mass.example.com  # Music Assistant over HTTPS, for queue and favourite artwork
 *   favourite_types:                    # Music Assistant favourites to list
 *     - radio
 *     - playlist
 *   mic_mute: switch.kitchen_mic_mute   # optional microphone disc beside the volume disc; the switch is on while muted
 *   settings:                           # optional cog in the heading: an action, or a list of actions run in order
 *     - action: navigate
 *       navigation_path: "#speakers"
 *     - action: fire-dom-event          # e.g. pick a local-conditional-card tab in that pop-up
 *       local_conditional_card: {...}
 *   idle: slim                          # nothing playing: slim = a "Nothing playing" row, hide = hide the card
 */

(() => {
  const VERSION = "0.12.0";
  const OFF = new Set(["off", "unavailable", "unknown", "standby"]);
  const ACTIVE = new Set(["playing", "paused"]);
  const BBFC = new Set(["U", "PG", "12A", "12", "15", "18", "R18"]);
  const US_TV = new Set(["TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"]);
  const BLUR_DEFAULTS = { blur: 40, zoom: 3, strength: 50 };
  const SPEAKER_BLUR = { blur: 6, strength: 60 }; // cover art stays recognisable behind the tile
  const LOGO_PX = 56;
  const EPG_REFRESH_MS = 60000;
  const GUIDE_LAG_S = 180; // how long the next programme stands in for a guide that is late to move on
  const LIVE_WINDOW_S = 12 * 3600; // a live TV app reports at least this as the duration of a live channel (13.5 h and up)
  const AD_MAX_S = 120;
  const TUNE_DELAY_MS = 2500; // after switching input to live TV, before picking the channel
  const TURN_OFF = 256; // MediaPlayerEntityFeature.TURN_OFF
  const PREVIOUS = 16, NEXT = 32, GROUPING = 524288; // MediaPlayerEntityFeature
  const GONE = new Set(["unavailable", "unknown"]);
  const NOT_FAVOURITES = new Set(["Line-in", "TV"]); // Sonos inputs listed among its favourites
  const FAV_TTL_MS = 300000;

  const VOLUME_DEFAULTS = {
    icon: false,
    glow: false,
    bubble: "drag",
    tap_action: { action: "none" },
    hold_action: { action: "more-info" },
    double_tap_action: { action: "none" },
    styles: { card: { background: "transparent" }, header: { display: "none" },
      track: { height: 8, radius: 4, "inner-radius": 2, gap: 4 } },
  };

  const TARGETS = {
    heading: ".heading", name: ".heading .name", toggle: ".heading .tog", settings: ".heading .cog", source: ".heading .source",
    channels: ".channels", channel: ".channels .ch", list: ".channels", item: ".channels .ch", menu: ".menu", cover: ".cover",
    card: "ha-card", hero: ".hero", backdrop: ".backdrop", logo: ".logo", tile: ".logo.tile", badge: ".badge",
    title: ".title", subtitle: ".sub", progress: ".progress", bar: ".progress i", times: ".times",
    controls: ".controls", disc: ".disc", power: ".pwr", speaker: ".spk", mic: ".mic", volume: ".volume",
  };
  const ALIASES = { size: "font-size", weight: "font-weight", colour: "color" };
  const UNITLESS = new Set(["font-weight", "opacity", "z-index", "line-height", "flex", "flex-grow", "flex-shrink", "order"]);

  const flat = (b) => (Array.isArray(b) ? Object.assign({}, ...b) : b && typeof b === "object" ? b : {});
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  const merge = (a, b) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b ?? {})) out[k] = isObj(v) && isObj(a?.[k]) ? merge(a[k], v) : v;
    return out;
  };

  const userCss = (styles) =>
    Object.entries(styles ?? {})
      .filter(([el]) => TARGETS[el])
      .map(([el, block]) => {
        if (typeof block === "string") return `${TARGETS[el]} { ${block} }`;
        const decls = Object.entries(flat(block)).map(([k, v]) => {
          const prop = ALIASES[k] ?? k;
          return `${prop}: ${typeof v === "number" && !UNITLESS.has(prop) ? `${v}px` : v};`;
        });
        return decls.length ? `${TARGETS[el]} { ${decls.join(" ")} }` : "";
      })
      .filter(Boolean)
      .join("\n");

  const clock = (s) => {
    const d = new Date(s * 1000);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const duration = (s) => {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(x).padStart(2, "0")}`;
  };
  const picture = (s) => (s && !OFF.has(s.state) ? s.attributes.entity_picture ?? null : null);
  // An image entity keeps the same picture URL when its image changes; its state is the change time.
  const imageUrl = (s) => {
    const u = picture(s);
    return u ? `${u}${u.includes("?") ? "&" : "?"}state=${encodeURIComponent(s.state)}` : null;
  };

  // channels.json (written alongside the logos) lists every TV channel: uuid, number, name, logo file.
  const channelLists = new Map();
  const loadChannels = (folder) => {
    if (!channelLists.has(folder)) {
      channelLists.set(folder, fetch(`${folder}channels.json`, { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : { channels: [] }))
        .then((j) => j.channels ?? [])
        .catch(() => []));
    }
    return channelLists.get(folder);
  };
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const storage = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } },
  };

  // Plex gives "gb/PG"; the symbol files are BBFC_PG.svg and TV-14.svg.
  const ratingKey = (r) => (typeof r === "string" && r ? r.replace(/^[a-z]{2}\//i, "").trim() : null);
  const ratingFile = (r) => (BBFC.has(r) ? `BBFC_${r}.svg` : US_TV.has(r) ? `${r}.svg` : null);

  const plain = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

  // Position of a player now, from its last report.
  const position = (a, playing, now) => {
    if (a.media_position == null) return null;
    const at = Date.parse(a.media_position_updated_at ?? "");
    return a.media_position + (playing && !Number.isNaN(at) ? (now - at) / 1000 : 0);
  };

  const episodeLine = (a) => {
    const se = a.media_season != null && a.media_episode != null ? `S${a.media_season} E${a.media_episode}` : null;
    return [se, a.media_title].filter(Boolean).join(" · ");
  };

  class ExpressiveMediaCard extends HTMLElement {
    setConfig(config) {
      if (!config?.entity) throw new Error("Set entity: to the TV's media_player");
      if (config.entity.split(".")[0] !== "media_player") throw new Error("entity must be a media_player");
      if (config.mode && !["tv", "speaker"].includes(config.mode)) throw new Error("mode must be tv or speaker");
      this._speaker = config.mode === "speaker";
      if (this._speaker) {
        this._config = { queue: true, favourites: true, idle: "slim", favourite_types: ["radio", "playlist"], ...config, logos: false };
        this._config.group = (config.group ?? []).map((g) => (typeof g === "string" ? { entity: g } : g));
        this._channelsCfg = null;
        this._open = false;
        this._sList = null;
        this._volumeConfig = merge(merge(VOLUME_DEFAULTS, { entity: config.entity }), config.volume ?? {});
        this._blur = { ...BLUR_DEFAULTS, ...SPEAKER_BLUR, ...flat(config.styles?.blur) };
        this._key = null;
        if (this.shadowRoot) this._applyConfig();
        return;
      }
      this._config = {
        plex_source: "Apple TV",
        live_source: "Live TV",
        ratings: "/local/ratings/",
        logos: "/local/tv-logos/",
        ...config,
      };
      if (this._config.logos) this._config.logos = this._config.logos.replace(/\/?$/, "/");
      this._channelsCfg = config.channels ? { rows: 4, ...config.channels } : null;
      this._openKey = `expressive-media-card:channels:${config.entity}`;
      this._open = !!this._channelsCfg && storage.get(this._openKey) === "1";
      this._blur = { ...BLUR_DEFAULTS, ...flat(config.styles?.blur) };
      this._volumeConfig = merge(merge(VOLUME_DEFAULTS, { entity: config.entity }), config.volume ?? {});
      this._key = null;
      if (this.shadowRoot) this._applyConfig();
    }

    set hass(hass) {
      this._hass = hass;
      if (!this.shadowRoot) this._build();
      if (this._slider) this._slider.hass = hass;
      this._renderMic();
      this._render();
    }

    _renderMic() {
      const st = this._speaker && this._config.mic_mute ? this._hass?.states[this._config.mic_mute]?.state : undefined;
      const b = this._el.mic, muted = st === "on";
      b.hidden = st !== "on" && st !== "off";
      b.classList.toggle("muted", muted);
      b.setAttribute("aria-pressed", String(muted));
      b.title = muted ? "Microphone muted" : "Microphone on";
      b.firstElementChild.icon = muted ? "mdi:microphone-off" : "mdi:microphone";
    }

    getCardSize() {
      return 4;
    }

    getGridOptions() {
      return { columns: 12, rows: "auto", min_columns: 6 };
    }

    connectedCallback() {
      if (this._model?.progress) this._startTimer();
      if (this._open && this._model) this._startEpg();
    }

    disconnectedCallback() {
      this._stopTimer();
      this._stopEpg();
      clearTimeout(this._tuneTimer);
      if (this._volOpen) this._setVolOpen(false);
      this._setMenu(false);
    }

    _build() {
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `
        <style>${CSS}</style><style id="user"></style>
        <div class="heading" hidden>
          <h4 class="name"></h4>
          <button class="grp" type="button" hidden aria-haspopup="true" aria-expanded="false"><span class="gname"></span><ha-icon icon="mdi:chevron-down"></ha-icon></button>
          <button class="tog" type="button" hidden aria-expanded="false">Channels<ha-icon icon="mdi:chevron-down"></ha-icon></button>
          <button class="tog" data-list="queue" type="button" hidden aria-expanded="false">Queue<ha-icon icon="mdi:chevron-down"></ha-icon></button>
          <button class="tog" data-list="favs" type="button" hidden aria-expanded="false">Favourites<ha-icon icon="mdi:chevron-down"></ha-icon></button>
          <span class="hl"></span>
          <span class="source"></span>
          <button class="cog" type="button" aria-label="Settings" title="Settings" hidden><ha-icon icon="mdi:cog"></ha-icon></button>
          <div class="menu" role="menu" hidden></div>
        </div>
        <button class="scrim" type="button" aria-label="Close" hidden></button>
        <ha-card>
          <div class="hero">
            <div class="backdrop"></div>
            <div class="blurred"></div>
            <div class="logo"></div>
            <img class="badge" alt="" hidden>
            <div class="cover" hidden></div>
            <div class="text">
              <div class="title"></div>
              <div class="sub"></div>
              <div class="prog-wrap">
                <div class="progress"><i></i></div>
                <div class="times"><span class="t0"></span><span class="t1"></span></div>
              </div>
            </div>
          </div>
          <div class="row">
            <div class="itext" hidden><div class="ititle"></div><div class="isub"></div></div>
            <div class="controls"></div>
            <div class="volume"></div>
            <button class="disc mic" type="button" aria-label="Mute microphone" hidden><ha-icon></ha-icon></button>
            <button class="disc pwr" type="button" aria-label="Turn off" title="Turn off" hidden><ha-icon icon="mdi:power"></ha-icon></button>
            <button class="disc spk" type="button" aria-label="Volume" aria-pressed="false"><ha-icon icon="mdi:volume-high"></ha-icon></button>
          </div>
        </ha-card>
        <div class="channels" hidden><div class="list" role="list"></div></div>`;
      const $ = (s) => root.querySelector(s);
      this._el = {
        backdrop: $(".backdrop"), blurred: $(".blurred"), logo: $(".logo"), badge: $(".badge"),
        title: $(".title"), sub: $(".sub"), progWrap: $(".prog-wrap"), bar: $(".progress i"),
        t0: $(".t0"), t1: $(".t1"), controls: $(".controls"), volume: $(".volume"), row: $(".row"), pwr: $(".pwr"), spk: $(".spk"),
        heading: $(".heading"), name: $(".heading .name"), tog: $(".heading .tog"), source: $(".heading .source"), cog: $(".heading .cog"), mic: $(".mic"),
        channels: $(".channels"), list: $(".channels .list"),
        grp: $(".heading .grp"), gname: $(".heading .gname"), menu: $(".menu"), scrim: $(".scrim"),
        qtog: $('.tog[data-list="queue"]'), ftog: $('.tog[data-list="favs"]'), card: $("ha-card"), hero: $(".hero"),
        cover: $(".cover"), itext: $(".itext"), ititle: $(".ititle"), isub: $(".isub"),
      };
      this._el.tog.addEventListener("click", () => this._setOpen(!this._open));
      for (const t of [this._el.qtog, this._el.ftog]) t.addEventListener("click", () => this._setList(this._sList === t.dataset.list ? null : t.dataset.list));
      this._el.cog.addEventListener("click", () => this._runSettings());
      this._el.mic.addEventListener("click", () => this._hass.callService("switch", "toggle", { entity_id: this._config.mic_mute }));
      this._el.grp.addEventListener("click", () => this._setMenu(this._el.menu.hidden));
      this._el.scrim.addEventListener("click", () => this._setMenu(false));
      this._el.menu.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-id]");
        if (b) this._toggleMember(b.dataset.id);
      });
      this._el.list.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-name], button[data-q], button[data-fav]");
        if (!b) return;
        if (b.dataset.name != null) this._tune(b.dataset.name);
        else if (b.dataset.q != null) this._playQueue(Number(b.dataset.q));
        else this._playFavourite(Number(b.dataset.fav));
      });
      this._el.controls.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-n]");
        if (b) this._press(Number(b.dataset.n));
      });
      this._el.pwr.addEventListener("click", () => this._hass.callService("media_player", "turn_off", { entity_id: this._config.entity }));
      this._el.spk.addEventListener("click", () => this._setVolOpen(!this._volOpen));
      // Using the slider keeps it open.
      for (const ev of ["pointerdown", "keydown"]) this._el.volume.addEventListener(ev, () => this._volOpen && this._armVolIdle());
      this._applyConfig();
      this._mountSlider();
    }

    async _runSettings() {
      let navigated = false;
      for (const a of [this._config.settings].flat()) {
        if (a.action === "navigate") {
          history.pushState(null, "", a.navigation_path);
          window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
          navigated = true;
        } else if (a.action === "fire-dom-event") {
          this._fireDom(a, navigated);
        } else if (a.action === "perform-action") {
          const [domain, service] = a.perform_action.split(".");
          // A failed action must not stop the ones after it.
          try { await this._hass.callService(domain, service, a.data ?? {}, a.target); } catch (_) { /* Home Assistant shows the error */ }
        }
      }
    }

    // A pop-up builds its cards after it opens, so after a navigate the event is repeated until they can
    // hear it. A touch ends the repeats, or they would undo a tab picked by hand.
    _fireDom(detail, repeat) {
      const fire = () => document.body.dispatchEvent(new CustomEvent("ll-custom", { detail, bubbles: true, composed: true }));
      fire();
      if (!repeat) return;
      const timers = [100, 300, 600, 1000, 1500].map((ms) => setTimeout(fire, ms));
      window.addEventListener("pointerdown", () => timers.forEach(clearTimeout), { once: true, capture: true });
    }

    _setVolOpen(open) {
      this._volOpen = open;
      this._el.row.classList.toggle("vol", open);
      this._el.spk.setAttribute("aria-pressed", String(open));
      if (open) this._armVolIdle();
      else clearTimeout(this._volTimer);
    }

    _armVolIdle() {
      clearTimeout(this._volTimer);
      const s = Number(this._config.volume_idle ?? 10);
      if (s > 0) this._volTimer = setTimeout(() => this._setVolOpen(false), s * 1000);
    }

    _applyConfig() {
      this.shadowRoot.querySelector("#user").textContent = userCss(this._config.styles);
      const h = this.shadowRoot.querySelector(".hero");
      h.style.setProperty("--emc-blur", `${this._blur.blur}px`);
      h.style.setProperty("--emc-zoom", `${LOGO_PX * this._blur.zoom}px`);
      h.style.setProperty("--emc-strength", this._blur.strength / 100);
      if (this._slider) this._slider.setConfig(this._volumeConfig);
      this._el.heading.hidden = !this._config.name && !this._speaker;
      this._el.name.textContent = this._config.name ?? "";
      this._el.hero.classList.toggle("spkmode", !!this._speaker);
      this._el.tog.hidden = !this._channelsCfg;
      this._el.cog.hidden = !this._speaker || !this._config.settings;
      this._renderMic();
      this._el.qtog.hidden = !this._speaker || !this._config.queue;
      this._el.ftog.hidden = !this._speaker || !this._config.favourites;
      this._favs = null;
      this._maFavs = null;
      this._queue = null;
      this._el.channels.style.setProperty("--emc-rows", this._channelsCfg?.rows ?? this._config.rows ?? 4);
      if (this._config.logos) loadChannels(this._config.logos).then((list) => {
        this._chanList = list;
        this._byName = new Map(list.map((ch) => [ch.name, ch]));
        this._key = null;
        this._render();
        this._paintList();
      });
      this._key = null;
    }

    // The slider is its own card; wait for it if it loads after this one.
    _mountSlider() {
      const make = () => {
        const s = document.createElement("expressive-slider-card");
        s.setConfig(this._volumeConfig);
        if (this._hass) s.hass = this._hass;
        this._el.volume.replaceChildren(s);
        this._slider = s;
      };
      if (customElements.get("expressive-slider-card")) make();
      else customElements.whenDefined("expressive-slider-card").then(make);
    }

    _state(id) {
      return id ? this._hass?.states[id] : undefined;
    }

    // A player's room for the Play on menu: its area (or its device's), else its friendly name.
    _room(id) {
      const h = this._hass, ent = h?.entities?.[id];
      const area = ent?.area_id ?? h?.devices?.[ent?.device_id]?.area_id;
      return h?.areas?.[area]?.name ?? this._state(id)?.attributes.friendly_name ?? id;
    }

    // Everything the card shows, from the TV and whatever sits behind its current input.
    _merge(now) {
      const c = this._config;
      const tv = this._state(c.entity);
      if (!tv || OFF.has(tv.state)) return null;
      const src = tv.attributes.source;
      const plex = this._state(c.plex);
      const atv = this._state(c.player);
      const onPlayer = c.player_source == null || src === c.player_source;
      const atvActive = onPlayer && atv && ACTIVE.has(atv.state);

      if (src === c.plex_source && plex && ACTIVE.has(plex.state)) {
        const a = plex.attributes;
        const playing = plex.state === "playing";
        const show = a.media_content_type === "tvshow" || a.media_content_type === "episode";
        const m = (a.media_title ?? "").match(/^(.*?)\s*\((\d{4})\)$/);
        const title = show ? a.media_series_title ?? a.media_title : m ? m[1] : a.media_title;
        const sub = show ? episodeLine(a) : a.media_content_type === "movie" ? ["Film", m?.[2]].filter(Boolean).join(" · ") : a.media_artist ?? "";
        const backdrop = imageUrl(this._state(c.backdrop));
        const pos = position(a, playing, now);
        return {
          title, sub, rating: ratingKey(a.media_content_rating),
          art: backdrop ? { kind: "backdrop", url: backdrop } : picture(plex) ? { kind: "poster", url: picture(plex) } : null,
          progress: a.media_duration ? { pos, dur: a.media_duration, live: playing } : null,
          controls: atvActive ? this._atvControls(atv) : [this._playPause(playing, plex.state === "paused")],
        };
      }

      if (atvActive) {
        const a = atv.attributes;
        const playing = atv.state === "playing";
        const show = a.media_series_title || a.media_episode != null;
        // A live TV app (e.g. YouTube TV on a Cast box) names the channel as the artist and sends no artwork.
        const chLogo = picture(atv) ? null : this._logo(a.media_artist);
        if (chLogo) {
          const g = a.media_title ? this._guide(a.media_artist, now, a.media_title) : null;
          const demand = a.media_duration < LIVE_WINDOW_S;
          return {
            title: a.media_title || a.media_artist, sub: (!demand && this._next(g)) || (a.media_title ? a.media_artist : ""), rating: null,
            art: { kind: "logo", url: chLogo }, progress: demand ? this._onDemand(atv, now) : this._broadcast(g, now, atv),
            controls: this._atvControls(atv),
          };
        }
        return {
          title: (show ? a.media_series_title || a.media_title : a.media_title) || a.app_name || src,
          sub: show ? episodeLine(a) : a.media_artist || (a.media_title ? a.app_name : "") || "",
          rating: null,
          art: picture(atv) ? { kind: "poster", url: picture(atv) } : null,
          progress: a.media_duration && !(a.media_artist && a.media_duration >= LIVE_WINDOW_S) ? { pos: position(a, playing, now), dur: a.media_duration, live: playing } : null,
          controls: this._atvControls(atv),
        };
      }

      // A receiver reports every input as a "channel"; only a TV's channel means broadcast TV.
      const tuned = tv.attributes.media_content_type === "channel" && tv.attributes.device_class !== "receiver";
      if (src === c.live_source || tuned) {
        const channel = tv.attributes.media_title ?? src;
        const g = this._guide(channel, now);
        const logo = this._logo(channel);
        const chans = [
          { icon: "mdi:chevron-down", label: "Channel down", call: [c.entity, "media_previous_track"] },
          { icon: "mdi:chevron-up", label: "Channel up", call: [c.entity, "media_next_track"] },
        ];
        if (!g) return { title: channel, sub: "", rating: null, art: logo ? { kind: "logo", url: logo } : null, progress: null, controls: chans };
        return {
          title: g.title,
          sub: this._next(g),
          rating: null,
          art: logo ? { kind: "logo", url: logo } : null,
          progress: this._broadcast(g, now),
          controls: chans,
        };
      }

      // A TV app (its icon), or an input with nothing behind it that we can read (the player's app, if it has one open).
      const icon = onPlayer && atv ? null : picture(tv);
      const playing = tv.state === "playing", paused = tv.state === "paused";
      const app = onPlayer && atv && !OFF.has(atv.state) ? atv.attributes.app_name : null;
      return {
        title: app || src || tv.attributes.friendly_name,
        sub: "",
        rating: null,
        art: icon ? { kind: "tile", url: icon } : null,
        progress: null,
        controls: [{ ...this._playPause(playing, paused, true), call: [c.entity, "media_play_pause"] }],
      };
    }

    _logo(channel) {
      const ch = this._byName?.get(channel);
      return ch?.logo && this._config.logos ? `${this._config.logos}${ch.logo}` : null;
    }

    // Now and next from the guide sensors, when they describe the channel on screen and the times fit.
    // A player names its programme, which must match instead: it can be watched after it aired.
    _guide(channel, now, title) {
      const g = this._state(this._config.guide);
      if (!g || OFF.has(g.state)) return null;
      const a = g.attributes;
      const t = now / 1000;
      const airing = a.start <= t && t < a.stop;
      const up = this._state(this._config.guide_next)?.attributes;
      if (!title && a.channelName === channel && up?.title && up.start >= a.stop && up.start <= t && t < a.stop + GUIDE_LAG_S) {
        return { title: up.title, start: up.start, stop: null, airing: true };
      }
      if (a.channelName !== channel || !(title ? a.stop > a.start && plain(a.title) === plain(title) : airing)) return null;
      const next = up && up.start >= a.stop && up.title ? up : null;
      return { title: a.title, start: a.start, stop: a.stop, airing, next: next?.title, nextStart: next?.start };
    }

    _next(g) {
      return g?.airing && g.next ? `Next: ${g.next} · ${clock(g.nextStart)}` : "";
    }

    // A programme played on demand from a live TV app has its own position. Its adverts are reported as short
    // items of the same title, so the bar waits where the programme left off.
    _onDemand(player, now) {
      const a = player.attributes, playing = player.state === "playing";
      if (a.media_duration > AD_MAX_S) {
        this._demand = { title: a.media_title, pos: position(a, playing, now), dur: a.media_duration };
        return { pos: this._demand.pos, dur: a.media_duration, live: playing };
      }
      const held = this._demand;
      return held && held.title === a.media_title && held.pos != null ? { pos: held.pos, dur: held.dur, live: false } : null;
    }

    // Progress through a guide programme. A live TV app's duration is taken as the programme's end on the app's
    // own timeline (not confirmed for long events, whose duration grows in half-hour steps), so what is left of it gives the place in the programme even when it is watched late.
    _broadcast(g, now, player) {
      if (!g) return null;
      if (g.stop == null) return { pos: 0, dur: 0, live: true, clock: [clock(g.start), ""] };
      const dur = g.stop - g.start;
      if (player) {
        const a = player.attributes, playing = player.state === "playing";
        const at = position(a, playing, now);
        const pos = at == null || !(a.media_duration > 0) ? null : dur - (a.media_duration - at);
        if (pos != null && pos >= 0 && pos <= dur) return { pos, dur, live: playing };
        if (!g.airing) return null;
      }
      return { pos: now / 1000 - g.start, dur, live: true, clock: [clock(g.start), clock(g.stop)] };
    }

    // Plex is driven through the TV's remote keys (HDMI-CEC), so pick play or pause from the Plex state.
    _playPause(playing, paused, unknown = false) {
      const tv = this._config.entity;
      if (playing) return { icon: "mdi:pause", label: "Pause", call: [tv, "media_pause"] };
      if (paused) return { icon: "mdi:play", label: "Play", call: [tv, "media_play"] };
      return { icon: unknown ? "mdi:play-pause" : "mdi:play", label: "Play or pause", call: [tv, "media_play"] };
    }

    _atvControls(atv) {
      const id = this._config.player;
      const pos = position(atv.attributes, atv.state === "playing", Date.now());
      const seek = (d) => (pos == null ? null : { media_position: Math.max(0, Math.round(pos + d)) });
      const out = [];
      if (seek(0)) out.push({ icon: "mdi:rewind-10", label: "Back 10 seconds", call: [id, "media_seek", () => seek(-10)] });
      out.push(atv.state === "playing"
        ? { icon: "mdi:pause", label: "Pause", call: [id, "media_pause"] }
        : { icon: "mdi:play", label: "Play", call: [id, "media_play"] });
      if (seek(0)) out.push({ icon: "mdi:fast-forward-30", label: "Forward 30 seconds", call: [id, "media_seek", () => seek(30)] });
      return out;
    }

    _press(n) {
      const c = this._model?.controls[n];
      if (!c) return;
      const [entity_id, service, data] = c.call;
      this._hass.callService("media_player", service, { entity_id, ...(typeof data === "function" ? data() : data ?? {}) });
    }

    _platform() {
      const p = this._hass?.entities?.[this._config.entity]?.platform;
      return p === "sonos" || p === "music_assistant" ? p : null;
    }

    // The radio station a speaker was on, or null for anything else. The title is only the song on air.
    // Sonos gives the station as the channel; for Music Assistant only its queue has the name.
    _station(a) {
      if (a.media_channel) return a.media_channel;
      const uri = a.media_content_id, ma = this._maId();
      if (!ma || !/:\/\/radio\//.test(uri ?? "")) return null;
      if (this._radio?.uri !== uri) {
        const radio = this._radio = { uri, name: "radio" };
        this._respond("music_assistant", "get_queue", {}, ma).then((r) => {
          const item = r?.[ma]?.current_item;
          const name = item?.media_item?.name ?? item?.name;
          if (!name || this._radio !== radio) return;
          radio.name = name;
          this._renderSpeaker();
        }).catch(() => {});
      }
      return this._radio.name;
    }

    // What a speaker shows: its own track, or (idle) a slim "Nothing playing" row.
    _speakerModel(now) {
      const c = this._config;
      const s = this._state(c.entity);
      if (!s || GONE.has(s.state)) return null;
      const a = s.attributes;
      if (!ACTIVE.has(s.state) && s.state !== "buffering") {
        if (c.idle === "hide") return null;
        const resume = s.state !== "off" && (a.media_title || a.media_content_id);
        return {
          idle: true, title: "Nothing playing",
          sub: resume ? `Resume ${this._station(a) ?? a.media_title ?? ""}`.trim() : c.favourites && (this._maId() || this._sonosFavs().length) ? "Pick a favourite" : "",
          art: null, progress: null,
          controls: resume ? [{ icon: "mdi:play", label: "Resume", call: [c.entity, "media_play"] }] : [],
        };
      }
      const playing = s.state === "playing";
      const live = !(a.media_duration > 0);
      const f = a.supported_features ?? 0;
      const controls = [];
      if (!live && f & PREVIOUS) controls.push({ icon: "mdi:skip-previous", label: "Previous", call: [c.entity, "media_previous_track"] });
      controls.push(playing
        ? { icon: "mdi:pause", label: "Pause", call: [c.entity, "media_pause"] }
        : { icon: "mdi:play", label: "Play", call: [c.entity, "media_play"] });
      if (!live && f & NEXT) controls.push({ icon: "mdi:skip-next", label: "Next", call: [c.entity, "media_next_track"] });
      return {
        title: a.media_title ?? a.source ?? a.friendly_name,
        sub: [a.media_artist, a.media_album_name].filter(Boolean).join(" · ") || a.media_channel || (live ? "Live radio" : ""),
        rating: null,
        art: picture(s) ? { kind: "cover", url: picture(s) } : null,
        progress: live ? null : { pos: position(a, playing, now), dur: a.media_duration, live: playing },
        controls,
      };
    }

    _renderSpeaker() {
      const at = Date.now();
      const m = this._speakerModel(at);
      if (m) m.at = at;
      this.toggleAttribute("hidden", !m);
      this.style.display = m ? "" : "none";
      this._model = m;
      if (!m) {
        this._setMenu(false);
        return this._stopTimer();
      }
      const e = this._el, c = this._config;
      const a = this._state(c.entity).attributes;
      const p = this._platform();
      e.qtog.hidden = !c.queue || !(p || this._maId());
      e.ftog.hidden = !c.favourites || !(this._maId() || this._sonosFavs().length);
      e.pwr.hidden = true;
      e.source.textContent = "";
      this._paintGroup();

      const ma = this._state(this._maId());
      const track = JSON.stringify([a.media_content_id, a.media_title, a.queue_position, a.source, ma?.state, ma?.attributes.media_content_id]);
      if (track !== this._track) {
        this._track = track;
        if (this._sList === "queue") this._loadQueue();
        else this._paintSpeakerList();
      }
      const key = JSON.stringify([m.idle, m.title, m.sub, m.art, m.progress?.dur, m.progress?.live,
        m.controls.map((x) => [x.icon, x.label])]);
      if (key !== this._key) {
        this._key = key;
        this._paint(m);
      }
      this._tick();
      if (m.progress?.live) this._startTimer();
      else this._stopTimer();
    }

    _members() {
      const id = this._config.entity;
      return (this._state(id)?.attributes.group_members ?? []).filter((m) => m !== id);
    }

    _paintGroup() {
      const e = this._el, c = this._config;
      const name = c.name ?? this._state(c.entity)?.attributes.friendly_name ?? "";
      const can = c.group.length > 0 && !!((this._state(c.entity)?.attributes.supported_features ?? 0) & GROUPING);
      const n = this._members().length;
      e.grp.hidden = !can;
      e.name.hidden = can;
      e.name.textContent = name;
      e.gname.textContent = n ? `${name} +${n}` : name;
      if (!can) this._setMenu(false);
      else if (!e.menu.hidden) this._paintMenu();
    }

    _setMenu(open) {
      const e = this._el;
      if (!e || e.menu.hidden === !open) return;
      e.menu.hidden = !open;
      e.scrim.hidden = !open;
      e.grp.setAttribute("aria-expanded", String(open));
      if (open) this._paintMenu();
    }

    _paintMenu() {
      const c = this._config;
      const on = new Set(this._members());
      const rows = [{ entity: c.entity }, ...c.group].map((g) => {
        const s = this._state(g.entity);
        const own = g.entity === c.entity;
        const checked = own || on.has(g.entity);
        // Its own speaker can leave only while another room is there to keep the music.
        const off = own ? !on.size : !s || GONE.has(s.state);
        return `<button class="mi${checked ? " on" : ""}" type="button" role="menuitemcheckbox" aria-checked="${checked}" data-id="${esc(g.entity)}"${off ? " disabled" : ""}>
          <span class="box">${checked ? '<ha-icon icon="mdi:check"></ha-icon>' : ""}</span>
          <span class="mn">${esc(g.name ?? this._room(g.entity))}</span>${own ? '<span class="mnote">this speaker</span>' : ""}</button>`;
      });
      this._el.menu.innerHTML = `<div class="mh">Play on</div>${rows.join("")}`;
    }

    _toggleMember(id) {
      // Unticking its own speaker hands the music to the rooms still joined: Sonos and Music Assistant both keep the queue going.
      if (id === this._config.entity || this._members().includes(id)) this._hass.callService("media_player", "unjoin", { entity_id: id });
      else this._hass.callService("media_player", "join", { entity_id: this._config.entity, group_members: [id] });
    }

    _setList(list) {
      this._sList = list;
      this._scrolled = false;
      this._setMenu(false);
      if (list === "queue") this._loadQueue();
      if (list === "favs") this._loadFavs();
      this._paintSpeakerList();
    }

    async _respond(domain, service, data, entity) {
      const r = await this._hass.callWS({ type: "call_service", domain, service, service_data: data,
        ...(entity ? { target: { entity_id: entity } } : {}), return_response: true });
      return r?.response;
    }

    // The Music Assistant player for this speaker: `music_assistant_player`, or the entity itself if it is one.
    // Music Assistant artwork as small thumbnails, from music_assistant_url when set. Without it an
    // http image on an https page is dropped, since the browser blocks it.
    _maArt(u) {
      if (!u) return null;
      let x;
      try { x = new URL(u); } catch (_) { return u; }
      if (x.pathname.startsWith("/imageproxy/")) {
        x.searchParams.set("size", "80");
        if (this._config.music_assistant_url) x = new URL(x.pathname + x.search, this._config.music_assistant_url);
      }
      return x.protocol === "http:" && location.protocol === "https:" ? null : x.href;
    }

    _maId() {
      return this._config.music_assistant_player ?? (this._platform() === "music_assistant" ? this._config.entity : null);
    }

    async _loadQueue() {
      const id = this._config.entity;
      const ma = this._maId();
      const maActive = ma && (ma === id || ACTIVE.has(this._state(ma)?.state));
      try {
        if (this._platform() === "sonos" && !maActive) {
          const r = await this._respond("sonos", "get_queue", {}, id);
          const pos = this._state(id)?.attributes.queue_position;
          this._queue = (r?.[id] ?? []).map((q, n) => ({
            title: q.media_title ?? q.media_content_id, sub: [q.media_artist, q.media_album_name].filter(Boolean).join(" · "),
            cur: n === pos, play: true,
          }));
        } else if (ma) {
          const r = (await this._respond("music_assistant", "get_queue", { limit: 100 }, ma))?.[ma];
          // Music Assistant can't jump to a queue item from Home Assistant, so its rows only show the queue.
          const queue = this._queue = (r?.queue_items ?? []).map((q, n) => ({
            title: q.media_item?.name || q.name, sub: (q.media_item?.artists ?? []).map((x) => x.name).join(", "),
            art: this._maArt(q.media_item?.image ?? q.media_item?.album?.image), dur: q.duration, cur: n === r.current_index, play: false,
            album: q.media_item?.album?.name, artist: q.media_item?.artists?.[0]?.name,
          }));
          this._fillArt(queue, ma);
        }
        this._qError = false;
      } catch (_) {
        this._qError = true;
      }
      this._paintSpeakerList();
    }

    // Music Assistant only sends artwork for queued tracks it has matched to its library, which for a
    // queue from Plex is the current and next one. The others take their album's: from another track of
    // it in the queue, else from the library, asked once per album.
    async _fillArt(queue, ma) {
      const art = this._albumArt ??= new Map();
      const key = (q) => (q.album && q.artist ? `${q.artist}\n${q.album}`.toLowerCase() : null);
      const fill = () => { for (const q of queue) q.art ??= art.get(key(q)) ?? null; };
      for (const q of queue) if (q.art && key(q)) art.set(key(q), q.art);
      fill();
      const missing = [...new Map(queue.filter((q) => !q.art && key(q) && !art.has(key(q))).map((q) => [key(q), q])).values()];
      if (!missing.length) return;
      let entry;
      try { entry = await this._maEntry(ma); } catch (_) { return; }
      const same = (x, y) => x?.toLowerCase() === y.toLowerCase();
      const next = async () => {
        for (let q; this._queue === queue && (q = missing.shift());) {
          try {
            const r = await this._respond("music_assistant", "get_library", { config_entry_id: entry, media_type: "album", search: q.album, limit: 25 });
            const hit = (r?.items ?? []).find((i) => i.image && same(i.name, q.album) && (i.artists ?? []).some((x) => same(x.name, q.artist)));
            art.set(key(q), this._maArt(hit?.image));
          } catch (_) { continue; }
          if (!art.get(key(q)) || this._queue !== queue) continue;
          fill();
          if (this._sList === "queue") this._paintSpeakerList();
        }
      };
      await Promise.all([next(), next(), next(), next()]);
    }

    async _maEntry(ma) {
      return this._config.music_assistant ?? (await this._hass.callWS({ type: "config/entity_registry/get", entity_id: ma })).config_entry_id;
    }

    _sonosFavs() {
      return this._platform() === "sonos"
        ? (this._state(this._config.entity)?.attributes.source_list ?? []).filter((s) => !NOT_FAVOURITES.has(s))
        : [];
    }

    // Music Assistant library favourites first (played through Music Assistant), then Sonos favourites (selected on the speaker).
    async _loadFavs() {
      const c = this._config;
      const ma = this._maId();
      if (ma && !(this._maFavs && Date.now() - this._favsAt < FAV_TTL_MS)) {
        try {
          const entry = await this._maEntry(ma);
          const lists = await Promise.all(c.favourite_types.map((t) =>
            this._respond("music_assistant", "get_library", { config_entry_id: entry, media_type: t, favorite: true, limit: 50 })));
          this._maFavs = lists.flatMap((r) => r?.items ?? []).map((i) => ({
            title: i.name, sub: i.media_type === "radio" ? "Radio" : i.media_type === "playlist" ? "Playlist" : "", art: this._maArt(i.image), uri: i.uri, type: i.media_type,
          }));
          this._favsAt = Date.now();
          this._fError = false;
        } catch (_) {
          this._fError = true;
        }
      }
      const sonos = this._sonosFavs().map((name) => ({ title: name, sub: ma ? "Sonos favourite" : "", source: name }));
      this._favs = this._fError && !sonos.length ? null : [...(this._maFavs ?? []), ...sonos];
      this._paintSpeakerList();
    }

    _playQueue(n) {
      this._hass.callService("sonos", "play_queue", { entity_id: this._config.entity, queue_position: n });
    }

    _playFavourite(n) {
      const f = this._favs?.[n];
      if (!f) return;
      if (f.source) this._hass.callService("media_player", "select_source", { entity_id: this._config.entity, source: f.source });
      else this._hass.callService("music_assistant", "play_media", { entity_id: this._maId(), media_id: f.uri, media_type: f.type });
    }

    _paintSpeakerList() {
      const e = this._el;
      if (!e) return;
      for (const t of [e.qtog, e.ftog]) {
        const on = this._sList === t.dataset.list;
        t.setAttribute("aria-expanded", String(on));
        t.classList.toggle("on", on);
        t.querySelector("ha-icon").setAttribute("icon", on ? "mdi:chevron-up" : "mdi:chevron-down");
      }
      e.channels.hidden = !this._sList;
      if (!this._sList) return;
      const q = this._sList === "queue";
      const items = q ? this._queue : this._favs;
      const what = q ? "queue" : "favourites";
      const a = this._state(this._config.entity)?.attributes ?? {};
      const maA = this._state(this._maId())?.attributes ?? {};
      let html;
      if (!items) html = `<div class="msg">${(q ? this._qError : this._fError) ? `Couldn't load the ${what}.` : "Loading…"}</div>`;
      else if (!items.length) html = `<div class="msg">${q ? "Nothing queued." : "No favourites."}</div>`;
      else html = items.map((it, n) => {
        const cur = q ? it.cur : it.uri ? it.uri === maA.media_content_id : it.source === a.source;
        const art = it.art ? `<img class="cl art" src="${esc(it.art)}" alt="" loading="lazy">` : `<span class="cl num">${q ? n + 1 : ""}</span>`;
        const body = `${art}<span class="ci"><span class="title">${esc(it.title)}</span>${it.sub ? `<span class="sub">${esc(it.sub)}</span>` : ""}</span>${it.dur ? `<span class="dur">${duration(it.dur)}</span>` : ""}`;
        return q && !it.play
          ? `<div class="ch${cur ? " cur" : ""}" role="listitem">${body}</div>`
          : `<button class="ch${cur ? " cur" : ""}" type="button" role="listitem" ${q ? `data-q="${n}"` : `data-fav="${n}"`} aria-label="Play ${esc(it.title)}">${body}</button>`;
      }).join("");
      const top = e.list.scrollTop;
      e.list.innerHTML = html;
      if (!this._scrolled && items?.length) {
        const cur = e.list.querySelector(".ch.cur");
        if (cur) e.list.scrollTop = cur.offsetTop - e.list.offsetTop;
        this._scrolled = true;
      } else e.list.scrollTop = top;
    }

    _render() {
      if (!this._config || !this.shadowRoot) return;
      if (this._speaker) return this._renderSpeaker();
      const at = Date.now();
      const m = this._merge(at);
      if (m) m.at = at;
      this.toggleAttribute("hidden", !m);
      this.style.display = m ? "" : "none";
      this._model = m;
      if (!m) {
        this._stopEpg();
        return this._stopTimer();
      }
      const tv = this._state(this._config.entity).attributes;
      this._el.source.textContent = tv.source ?? "";
      this._el.pwr.hidden = !(tv.supported_features & TURN_OFF);
      const tuned = tv.source === this._config.live_source || (tv.media_content_type === "channel" && tv.device_class !== "receiver") ? tv.media_title : null;
      if (tuned !== this._tuned) {
        this._tuned = tuned;
        this._paintList();
      }
      if (this._open) this._startEpg();

      // Only touch the DOM when something visible changed, so images don't reload on every state update.
      const key = JSON.stringify([m.title, m.sub, m.rating, m.art, m.progress?.dur, m.progress?.live, m.progress?.clock,
        m.controls.map((x) => [x.icon, x.label])]);
      if (key !== this._key) {
        this._key = key;
        this._paint(m);
      }
      this._tick();
      if (m.progress?.live) this._startTimer();
      else this._stopTimer();
    }

    _paint(m) {
      const e = this._el;
      const a = m.art;
      const url = (u) => `url("${u}")`;
      e.backdrop.style.backgroundImage = a && (a.kind === "backdrop" || a.kind === "poster") ? url(a.url) : "";
      e.backdrop.classList.toggle("poster", a?.kind === "poster");
      e.blurred.style.backgroundImage = a && (a.kind === "logo" || a.kind === "tile" || a.kind === "cover") ? url(a.url) : "";
      e.logo.style.backgroundImage = a && (a.kind === "logo" || a.kind === "tile") ? url(a.url) : "";
      e.logo.classList.toggle("tile", a?.kind === "tile");
      e.cover.hidden = !this._speaker;
      e.cover.style.backgroundImage = a?.kind === "cover" ? url(a.url) : "";
      e.card.classList.toggle("idle", !!m.idle);
      e.itext.hidden = !m.idle;
      e.ititle.textContent = m.idle ? m.title : "";
      e.isub.textContent = m.idle ? m.sub : "";
      e.isub.hidden = !(m.idle && m.sub);

      const file = this._config.ratings && m.rating ? ratingFile(m.rating) : null;
      e.badge.hidden = !file;
      if (file) {
        e.badge.src = `${this._config.ratings.replace(/\/?$/, "/")}${file}`;
        e.badge.alt = `Rated ${m.rating}`;
      }

      e.title.textContent = m.title ?? "";
      e.sub.textContent = m.sub ?? "";
      e.sub.hidden = !m.sub;
      e.progWrap.hidden = !m.progress;

      e.controls.replaceChildren(...m.controls.map((c, n) => {
        const b = document.createElement("button");
        b.className = "disc";
        b.type = "button";
        b.dataset.n = n;
        b.setAttribute("aria-label", c.label);
        b.title = c.label;
        const i = document.createElement("ha-icon");
        i.icon = c.icon;
        i.setAttribute("icon", c.icon);
        b.append(i);
        return b;
      }));
    }

    // Progress only: the bar and the two times. A playing item moves on from when it was merged.
    _tick() {
      const p = this._model?.progress;
      if (!p) return;
      const pos = p.pos == null ? null : p.pos + (p.live ? (Date.now() - this._model.at) / 1000 : 0);
      const frac = p.dur > 0 && pos != null ? Math.min(1, Math.max(0, pos / p.dur)) : 0;
      this._el.bar.style.width = `${frac * 100}%`;
      this._el.t0.textContent = p.clock ? p.clock[0] : pos != null ? duration(Math.min(pos, p.dur)) : "";
      this._el.t1.textContent = p.clock ? p.clock[1] : duration(p.dur);
    }

    _setOpen(open) {
      this._open = open;
      storage.set(this._openKey, open ? "1" : "0");
      this._scrolled = false;
      if (open) this._startEpg();
      else this._stopEpg();
      this._paintList();
    }

    // The guide is fetched only while the list is open.
    _startEpg() {
      if (this._epgTimer || !this._channelsCfg?.epg || !this._hass) return;
      const load = () => this._loadEpg();
      load();
      this._epgTimer = setInterval(load, EPG_REFRESH_MS);
    }

    _stopEpg() {
      clearInterval(this._epgTimer);
      this._epgTimer = null;
    }

    async _loadEpg() {
      const [domain, service] = this._channelsCfg.epg.split(".");
      try {
        const r = await this._hass.callWS({ type: "call_service", domain, service, service_data: {}, return_response: true });
        const content = r?.response?.content;
        const entries = (typeof content === "string" ? JSON.parse(content) : content)?.entries;
        if (!Array.isArray(entries)) throw new Error("no entries");
        this._epg = entries;
        this._epgError = false;
      } catch (_) {
        this._epgError = true;
      }
      this._paintList();
    }

    // Now and next for every channel in channels.json order, from the guide entries.
    _rows(now) {
      const t = now / 1000;
      const by = new Map();
      for (const e of this._epg ?? []) {
        if (!by.has(e.channelName)) by.set(e.channelName, []);
        by.get(e.channelName).push(e);
      }
      return (this._chanList ?? []).map((ch) => {
        const ev = (by.get(ch.name) ?? []).sort((a, b) => a.start - b.start);
        const on = ev.find((e) => e.start <= t && t < e.stop);
        const next = on ? ev.find((e) => e.start >= on.stop) : ev.find((e) => e.start > t);
        return { ch, on, next };
      });
    }

    _paintList() {
      const e = this._el;
      if (!e || this._speaker) return;
      e.channels.hidden = !this._open || !this._channelsCfg;
      e.tog.setAttribute("aria-expanded", String(this._open));
      e.tog.querySelector("ha-icon").setAttribute("icon", this._open ? "mdi:chevron-up" : "mdi:chevron-down");
      if (e.channels.hidden) return;
      const now = Date.now();
      const rows = this._rows(now);
      const html = this._epgError && !this._epg ? `<div class="msg">Couldn't load the guide.</div>`
        : rows.map(({ ch, on, next }) => {
          const p = on ? Math.min(1, Math.max(0, (now / 1000 - on.start) / (on.stop - on.start))) : 0;
          const logo = ch.logo && this._config.logos ? `<img class="cl" src="${esc(this._config.logos + ch.logo)}" alt="">` : `<span class="cl num">${esc(ch.number ?? "")}</span>`;
          return `<button class="ch${ch.name === this._tuned ? " cur" : ""}" type="button" role="listitem" data-name="${esc(ch.name)}" aria-label="Watch ${esc(ch.name)}">
            ${logo}<span class="ci"><span class="title">${esc(on?.title ?? ch.name)}</span>
            <span class="sub">${next ? `Next: ${esc(next.title)} · ${clock(next.start)}` : ""}</span>
            ${on ? `<span class="progress"><i style="width:${p * 100}%"></i></span>` : ""}</span></button>`;
        }).join("");
      const top = e.list.scrollTop;
      e.list.innerHTML = html;
      if (!this._scrolled && this._epg) {
        const cur = e.list.querySelector(".ch.cur");
        if (cur) e.list.scrollTop = cur.offsetTop - e.list.offsetTop;
        this._scrolled = true;
      } else e.list.scrollTop = top;
    }

    _tune(name) {
      const c = this._config;
      const play = () => this._hass.callService("media_player", "play_media",
        { entity_id: c.entity, media_content_type: "channel", media_content_id: name });
      clearTimeout(this._tuneTimer);
      if (this._state(c.entity)?.attributes.source !== c.live_source) {
        this._hass.callService("media_player", "select_source", { entity_id: c.entity, source: c.live_source });
        this._tuneTimer = setTimeout(play, TUNE_DELAY_MS);
      } else play();
    }

    _startTimer() {
      if (this._timer) return;
      this._timer = setInterval(() => {
        // A broadcast re-merges so the next programme takes over on time.
        if (this._model?.progress?.clock) this._render();
        else this._tick();
        if (this._open && Date.now() - (this._listAt ?? 0) > 30000) {
          this._listAt = Date.now();
          this._paintList();
        }
      }, 1000);
    }

    _stopTimer() {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  // Secondary text (subtitles, counts, notes): 70% of the text colour; the theme grey is kept for times and empty states.
  const SECONDARY = "color-mix(in srgb, var(--primary-text-color) 70%, transparent)";
  const CSS = `
    /* flow-root stops the heading's -16px collapsing through the block, so it straddles the block's edge */
    :host { display: flow-root; }
    /* margin-bottom matches the space a Bubble section_heading separator leaves (measured: content starts 22px below the edge) */
    .heading { display: flex; align-items: center; height: 32px; margin: -16px 0 6px; min-width: 0; }
    .heading .name { margin: 0 8px 0 0; font-size: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .heading .hl { flex: 1; }
    .heading .source, .heading .tog { font-size: 12px; font-weight: 500; color: ${SECONDARY}; white-space: nowrap; }
    .heading .tog { border: 0; background: none; padding: 0; height: 32px; display: flex; align-items: center; gap: 2px;
                    cursor: pointer; font-family: inherit; --mdc-icon-size: 18px; }
    .heading .tog:focus-visible, .ch:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    .channels { margin-top: 16px; }
    .list { display: grid; gap: 8px; max-height: calc(var(--emc-rows, 4) * 72px - 8px); overflow-y: auto;
            overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--secondary-text-color) transparent; }
    /* Speaker mode: the name opens "Play on", Queue and Favourites sit beside it */
    .heading { position: relative; }
    .heading .grp { border: 0; background: none; padding: 0; height: 32px; display: flex; align-items: center; gap: 2px; margin-right: 16px;
                    cursor: pointer; font: inherit; font-size: 16px; font-weight: 600; color: var(--primary-text-color);
                    min-width: 0; white-space: nowrap; --mdc-icon-size: 18px; }
    .heading .tog[data-list]:not([hidden]) ~ .tog[data-list] { margin-left: 16px; }
    .heading .tog.on { color: var(--primary-text-color); }
    .heading .cog { flex: none; width: 32px; height: 32px; margin-left: 16px; border: 0; border-radius: 50%; padding: 0; display: grid;
      place-items: center; cursor: pointer; background: var(--popupBG, var(--secondary-background-color)); color: var(--primary-text-color); --mdc-icon-size: 18px; }
    .heading .cog[hidden] { display: none; }
    .heading .cog ha-icon { display: flex; opacity: 0.7; }
    .heading .cog:focus-visible, .heading .grp:focus-visible, .mi:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    .menu { position: absolute; z-index: 5; top: 36px; left: -8px; width: 248px; display: grid; gap: 4px; padding: 8px;
            background: var(--popupBG, var(--secondary-background-color)); border-radius: 16px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); }
    .menu .mh { font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: ${SECONDARY}; padding: 4px 8px; }
    .mi { height: 40px; border: 0; border-radius: 12px; padding: 0 8px; display: flex; align-items: center; gap: 8px; background: transparent;
          color: var(--primary-text-color); font: inherit; font-size: 14px; font-weight: 500; text-align: left; cursor: pointer; }
    .mi.on { background: var(--gray100, rgba(127, 127, 127, 0.15)); }
    .mi[disabled] { cursor: default; }
    .mi .box { width: 20px; height: 20px; flex: none; border-radius: 6px; display: grid; place-items: center;
               background: var(--gray100, rgba(127, 127, 127, 0.25)); color: #1a1a1a; --mdc-icon-size: 16px; }
    .mi.on .box { background: var(--expressive-on, rgb(214, 140, 70)); }
    .mi .mn { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .mi .mnote { font-size: 12px; color: ${SECONDARY}; }
    .scrim { position: fixed; inset: 0; z-index: 4; border: 0; padding: 0; background: transparent; cursor: default; }
    .hero.spkmode { flex-direction: row; align-items: flex-end; gap: 16px; }
    .hero.spkmode .text { flex: 1; }
    .hero.spkmode .blurred { inset: -8%; background-size: cover; background-position: center; }
    .cover { position: relative; z-index: 1; width: 88px; height: 88px; flex: none; border-radius: 12px;
             background: var(--gray100, rgba(127, 127, 127, 0.25)) center / cover no-repeat; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35); }
    ha-card.idle { padding-top: 16px; }
    ha-card.idle .hero { display: none; }
    .itext { flex: 1; min-width: 0; }
    .ititle { font-size: 14px; font-weight: 600; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .isub { font-size: 12px; font-weight: 500; color: ${SECONDARY}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ch .cl.art { width: 40px; height: 40px; border-radius: 8px; object-fit: cover; justify-self: center; }
    .ch .dur { font-size: 12px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
    div.ch { cursor: default; }
    .ch { box-sizing: border-box; display: grid; grid-template-columns: 48px minmax(0, 1fr) auto; gap: 12px; align-items: center; width: 100%;
          background: var(--popupBG, var(--secondary-background-color)); border: 0; border-radius: 16px; padding: 8px 12px;
          color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .ch.cur { box-shadow: inset 0 0 0 2px var(--expressive-on, rgb(214, 140, 70)); }
    .ch .cl { width: 48px; height: 32px; object-fit: contain; }
    .ch .num { display: grid; place-items: center; font-size: 12px; font-weight: 600; color: ${SECONDARY}; }
    .ch .ci { display: block; min-width: 0; }
    .ch .title, .ch .sub { display: block; }
    .ch .progress { display: block; margin-top: 8px; }
    .msg { font-size: 12px; color: var(--secondary-text-color); padding: 8px 0; }
    ha-card {
      background: var(--popupBG, var(--secondary-background-color));
      border: none; box-shadow: none; border-radius: 16px; overflow: hidden;
      display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; padding-bottom: 16px;
    }
    .hero {
      position: relative; height: 160px; padding: 0 16px; overflow: hidden;
      display: flex; flex-direction: column; justify-content: flex-end;
    }
    .backdrop, .blurred, .logo { position: absolute; background-repeat: no-repeat; pointer-events: none; }
    .backdrop { inset: 0; background-size: cover; background-position: center; }
    .backdrop.poster { background-position: center 25%; }
    .blurred {
      inset: -25%; background-position: center 40%; background-size: auto var(--emc-zoom);
      filter: blur(var(--emc-blur)) saturate(1.4); opacity: var(--emc-strength);
    }
    .logo { inset: 0; background-position: center 20%; background-size: auto ${LOGO_PX}px; }
    .logo.tile {
      inset: auto; top: 16px; left: calc(50% - 32px); width: 64px; height: 64px;
      border-radius: 16px; background-size: cover; background-position: center;
    }
    .hero::after {
      content: ""; position: absolute; inset: 0; pointer-events: none;
      background: linear-gradient(to bottom, transparent 30%, var(--popupBG, var(--secondary-background-color)) 100%);
    }
    .badge { position: absolute; z-index: 2; top: 16px; right: 16px; height: 32px; width: auto; }
    .text { position: relative; z-index: 1; min-width: 0; }
    .title { font-size: 14px; font-weight: 600; color: var(--primary-text-color);
             white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sub { font-size: 12px; font-weight: 500; color: ${SECONDARY}; margin-top: 2px;
           white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .prog-wrap { margin-top: 8px; }
    .progress { height: 4px; border-radius: 2px; background: var(--gray100, rgba(127, 127, 127, 0.25)); overflow: hidden; }
    .progress i { display: block; height: 100%; width: 0; border-radius: 2px; background: var(--primary-text-color); }
    .times { display: flex; justify-content: space-between; gap: 8px; margin-top: 4px;
             font-size: 12px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
    [hidden] { display: none !important; }
    /* The discs and power, or (after the speaker disc) the volume line; the speaker stays put at the right. */
    .row { display: flex; align-items: center; gap: 16px; padding: 0 16px; min-height: 40px; }
    .controls { display: flex; gap: 8px; flex: none; }
    .row:not(.vol) .volume, .row.vol .controls, .row.vol .pwr, .row.vol .itext, .row.vol .mic, .mic[hidden] { display: none; }
    .disc {
      width: 40px; height: 40px; border-radius: 50%; border: 0; padding: 0; cursor: pointer; flex: none;
      display: grid; place-items: center;
      background: var(--gray100, var(--card-background-color)); color: var(--primary-text-color);
      --mdc-icon-size: 22px; transition: background-color 150ms;
    }
    .pwr, .mic, .spk { margin-left: auto; }
    .row:not(.vol) :is(.pwr, .mic):not([hidden]) ~ .spk { margin-left: -8px; }
    .mic.muted { background: rgb(255, 60, 10); color: #fff; }
    .row.vol .spk { background: var(--expressive-on, rgb(214, 140, 70)); }
    .disc:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    .volume { flex: 1; min-width: 0; }
  `;

  if (!customElements.get("expressive-media-card")) {
    console.info(`%c EXPRESSIVE-MEDIA-CARD %c ${VERSION} `, "background:#c97e0b;color:#fff;font-weight:600", "background:#28282a;color:#fff");
    customElements.define("expressive-media-card", ExpressiveMediaCard);
    window.customCards = window.customCards || [];
    window.customCards.push({
      type: "expressive-media-card",
      name: "Expressive media",
      description: "Now playing for a TV and the players behind its inputs, with volume on expressive-slider-card",
    });
  }
})();
