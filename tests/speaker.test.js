const { JSDOM } = require("jsdom");
const fs = require("fs");
const dom = new JSDOM(`<!doctype html><body></body>`, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.eval(`customElements.define("ha-card", class extends HTMLElement {});
customElements.define("ha-icon", class extends HTMLElement { set icon(v){this._i=v} get icon(){return this._i} });
customElements.define("expressive-slider-card", class extends HTMLElement {
  setConfig(c){ this.config = c } set hass(h){ this._hass = h } });`);
w.fetch = () => { throw new Error("speaker mode fetches nothing"); };
const later = (ms = 0) => new Promise((r) => setTimeout(r, ms));
w.eval(fs.readFileSync(`${__dirname}/../expressive-media-card.js`, "utf8"));

const ok = (c, m) => { if (!c) { console.log("FAIL", m); process.exitCode = 1; } else console.log("ok  ", m); };
const SP = "media_player.kitchen", DR = "media_player.dining", BR = "media_player.br3";
const calls = [], ws = [];
const PLAYING = {
  state: "playing",
  attributes: {
    friendly_name: "Kitchen Sonos", supported_features: 16 | 32 | 524288, volume_level: 0.3,
    media_title: "Slow Tide", media_artist: "The Harbour Lights", media_album_name: "Low Season",
    media_duration: 247, media_position: 61, media_position_updated_at: new Date().toISOString(),
    entity_picture: "/api/media_player_proxy/media_player.kitchen?token=a", group_members: [SP],
    source_list: ["Line-in", "Adele Radio", "WFMT"], queue_position: 1,
  },
};
let states, platform, wsReply;
const reset = (p = "sonos") => {
  states = { [SP]: structuredClone(PLAYING), [DR]: { state: "idle", attributes: { friendly_name: "Dining Room" } },
    [BR]: { state: "unavailable", attributes: {} } };
  platform = p;
  calls.length = 0;
  ws.length = 0;
};
const hass = () => ({
  states: { ...states },
  entities: { [SP]: { entity_id: SP, platform, device_id: "dev1" } },
  devices: { dev1: { area_id: "kitchen" } },
  areas: { kitchen: { area_id: "kitchen", name: "Kitchen" } },
  callService: (d, s, data) => calls.push([d, s, data]),
  callWS: (m) => { ws.push(m); return wsReply(m); },
});
const mk = (c) => { const el = w.document.createElement("expressive-media-card"); el.setConfig({ mode: "speaker", entity: SP, ...c }); el.hass = hass(); w.document.body.append(el); return el; };
const $ = (el, s) => el.shadowRoot.querySelector(s);
const $$ = (el, s) => [...el.shadowRoot.querySelectorAll(s)];
const click = (n) => n.dispatchEvent(new w.Event("click", { bubbles: true }));
const last = () => JSON.stringify(calls.at(-1));

(async () => {
  try { w.document.createElement("expressive-media-card").setConfig({ entity: SP, mode: "radio" }); ok(false, "should throw"); }
  catch (e) { ok(/mode/.test(e.message), "rejects an unknown mode"); }

  // playing a track
  reset();
  let c = mk({ name: "Kitchen" });
  ok(!c.hidden, "shown while playing");
  ok($(c, ".title").textContent === "Slow Tide" && $(c, ".sub").textContent === "The Harbour Lights · Low Season", "track title, artist and album");
  ok(!$(c, ".cover").hidden && /token=a/.test($(c, ".cover").style.backgroundImage), "cover art tile");
  ok(/token=a/.test($(c, ".blurred").style.backgroundImage), "cover art blurred behind");
  ok($(c, ".hero").classList.contains("spkmode"), "hero laid out for a speaker");
  ok($(c, ".hero").style.getPropertyValue("--emc-blur") === "6px", "speaker art blurred lightly by default");
  ok($$(c, ".controls .disc").map((b) => b.title).join() === "Previous,Pause,Next", "previous, pause, next");
  click($(c, '.disc[data-n="2"]'));
  ok(last() === JSON.stringify(["media_player", "media_next_track", { entity_id: SP }]), "next goes to the speaker");
  ok(!$(c, ".prog-wrap").hidden && $(c, ".t1").textContent === "4:07", "progress through the track");
  ok($(c, ".pwr").hidden, "no power disc on a speaker");
  ok($(c, ".spk") && $(c, ".volume expressive-slider-card").config.entity === SP, "volume for the speaker");
  ok($(c, ".heading .tog").hidden, "no Channels toggle");

  // live radio: no skip discs, no progress
  states[SP].attributes = { ...states[SP].attributes, media_duration: 0, media_artist: undefined, media_album_name: undefined, media_title: "BBC Radio 2" };
  c.hass = hass();
  ok($$(c, ".controls .disc").map((b) => b.title).join() === "Pause", "radio: pause only");
  ok($(c, ".prog-wrap").hidden && $(c, ".sub").textContent === "Live radio", "radio: no progress, Live radio");

  // grouping
  reset();
  c = mk({ name: "Music", group: [DR, { entity: BR, name: "BR3" }] });
  ok(!$(c, ".grp").hidden && $(c, ".heading .name").hidden, "name opens Play on when grouping is configured");
  ok($(c, ".gname").textContent === "Music", "no count when alone");
  click($(c, ".grp"));
  ok(!$(c, ".menu").hidden && !$(c, ".scrim").hidden, "menu opens");
  const items = $$(c, ".mi");
  ok(items.length === 3 && items[0].disabled && items[0].classList.contains("on"), "own speaker listed, ticked and fixed while alone");
  ok(items[0].querySelector(".mn").textContent === "Kitchen", "own speaker named by its room, not the card heading");
  ok(items[1].querySelector(".mn").textContent === "Dining Room", "room without an area falls back to its friendly name");
  ok(items[2].disabled && items[2].textContent.includes("BR3"), "unavailable room can't be picked; name from config");
  click(items[1]);
  ok(last() === JSON.stringify(["media_player", "join", { entity_id: SP, group_members: [DR] }]), "ticking a room joins it");
  states[SP].attributes.group_members = [SP, DR];
  c.hass = hass();
  ok($(c, ".gname").textContent === "Music +1", "heading counts grouped rooms");
  click($$(c, ".mi")[1]);
  ok(last() === JSON.stringify(["media_player", "unjoin", { entity_id: DR }]), "unticking a room unjoins it");
  ok(!$$(c, ".mi")[0].disabled, "own speaker can be unticked while another room is joined");
  click($$(c, ".mi")[0]);
  ok(last() === JSON.stringify(["media_player", "unjoin", { entity_id: SP }]), "unticking its own speaker leaves the music with the other room");
  states[SP].attributes.group_members = [SP];
  c.hass = hass();
  ok($$(c, ".mi")[0].disabled, "own speaker is fixed again once alone");
  click($(c, ".scrim"));
  ok($(c, ".menu").hidden, "tapping outside closes the menu");
  states[SP].attributes.supported_features = 16 | 32;
  c.hass = hass();
  ok($(c, ".grp").hidden && !$(c, ".heading .name").hidden, "no menu for a player that can't group");

  // Sonos queue
  reset();
  wsReply = (m) => Promise.resolve({ response: { [SP]: [
    { media_title: "Northbound", media_artist: "Ana Ferreira", media_album_name: "Small Hours", media_content_id: "x-1" },
    { media_title: "Slow Tide", media_artist: "The Harbour Lights", media_album_name: "Low Season", media_content_id: "x-2" },
  ] } });
  c = mk({ name: "Kitchen" });
  ok(!$(c, '.tog[data-list="queue"]').hidden && !$(c, '.tog[data-list="favs"]').hidden, "Queue and Favourites toggles");
  click($(c, '.tog[data-list="queue"]'));
  await later();
  ok(ws[0].domain === "sonos" && ws[0].service === "get_queue" && ws[0].target.entity_id === SP && ws[0].return_response, "queue from sonos.get_queue");
  let rows = $$(c, ".channels .ch");
  ok(!$(c, ".channels").hidden && rows.length === 2, "queue rows");
  ok(rows[1].classList.contains("cur") && !rows[0].classList.contains("cur"), "current track ringed from queue_position");
  click(rows[0]);
  ok(last() === JSON.stringify(["sonos", "play_queue", { entity_id: SP, queue_position: 0 }]), "tapping a queued track plays it");
  states[SP].attributes.queue_position = 0;
  states[SP].attributes.media_title = "Northbound";
  c.hass = hass();
  await later();
  ok(ws.length === 2 && $$(c, ".channels .ch")[0].classList.contains("cur"), "queue reloads when the track changes");

  // Sonos favourites
  click($(c, '.tog[data-list="favs"]'));
  rows = $$(c, ".channels .ch");
  ok(rows.length === 2 && rows[0].textContent.includes("Adele Radio"), "Sonos favourites from source_list, without Line-in");
  ok($(c, '.tog[data-list="queue"]').getAttribute("aria-expanded") === "false", "one list open at a time");
  click(rows[1]);
  ok(last() === JSON.stringify(["media_player", "select_source", { entity_id: SP, source: "WFMT" }]), "tapping a favourite selects it");
  click($(c, '.tog[data-list="favs"]'));
  ok($(c, ".channels").hidden, "toggle again closes the list");

  // Music Assistant queue and favourites
  reset("music_assistant");
  wsReply = (m) => {
    if (m.type === "config/entity_registry/get") return Promise.resolve({ config_entry_id: "ENTRY" });
    if (m.service === "get_queue") return Promise.resolve({ response: { [SP]: { current_index: 0, queue_items: [
      { name: "BBC Radio 2", duration: null, media_item: { name: "BBC Radio 2", image: "https://img/r2.png" } },
      { name: "Ana Ferreira - Northbound", duration: 200, media_item: { name: "Northbound", artists: [{ name: "Ana Ferreira" }],
        image: "http://10.0.0.5:8095/imageproxy/abc?size=0" } }] } } });
    return Promise.resolve({ response: { items: m.service_data.media_type === "radio"
      ? [{ name: "BBC Radio 4", media_type: "radio", uri: "library://radio/3", image: "https://img/r4.png" }] : [] } });
  };
  c = mk({ name: "Kitchen", music_assistant_url: "https://mass.example.com" });
  click($(c, '.tog[data-list="queue"]'));
  await later();
  ok(ws[0].service_data.limit === 100, "MA queue asks for its items");
  rows = $$(c, ".channels .ch");
  ok(rows.length === 2 && rows[0].tagName === "DIV" && rows[0].classList.contains("cur"), "MA queue shown, not tappable");
  ok(rows[1].querySelector(".title").textContent === "Northbound" && rows[1].querySelector(".sub").textContent === "Ana Ferreira", "MA queue row: track title, artists below");
  ok(rows[1].querySelector("img.art").getAttribute("src") === "https://mass.example.com/imageproxy/abc?size=80", "MA artwork: small thumbnail from music_assistant_url");
  click($(c, '.tog[data-list="favs"]'));
  await later();
  const lib = ws.filter((m) => m.service === "get_library");
  ok(lib.length === 2 && lib.every((m) => m.service_data.config_entry_id === "ENTRY" && m.service_data.favorite === true), "MA favourites per type, entry from the registry");
  rows = $$(c, ".channels .ch");
  ok(rows.length === 1 && rows[0].querySelector("img.art").getAttribute("src") === "https://img/r4.png", "MA favourite with its image");
  click(rows[0]);
  ok(last() === JSON.stringify(["music_assistant", "play_media", { entity_id: SP, media_id: "library://radio/3", media_type: "radio" }]), "tapping an MA favourite plays it");
  ws.length = 0;
  c = mk({ name: "Kitchen", music_assistant: "GIVEN" });
  click($(c, '.tog[data-list="favs"]'));
  await later();
  ok(!ws.some((m) => m.type === "config/entity_registry/get") && ws.every((m) => m.service_data.config_entry_id === "GIVEN"), "music_assistant config entry used as given");

  // Queue rows Music Assistant sends without artwork (Plex) take their album's
  reset("music_assistant");
  const tr = (name, artist, album, image = null) => ({ name, media_item: { name, image, artists: [{ name: artist }], album: album && { name: album, image: null } } });
  wsReply = (m) => {
    if (m.service === "get_queue") return Promise.resolve({ response: { [SP]: { current_index: 0, queue_items: [
      tr("One", "Ana", "North", "https://img/north.png"), tr("Two", "Ana", "North"),
      tr("Three", "Ben", "Hits"), tr("Four", "Ben", "Hits"), tr("Five", "Cat", "Gone"), tr("Six", "Dan", null)] } } });
    return Promise.resolve({ response: { items: m.service_data.search === "Hits" ? [
      { name: "Hits", image: "https://img/wrong.png", artists: [{ name: "Someone Else" }] },
      { name: "Hits", image: "https://img/hits.png", artists: [{ name: "Ben" }] }] : [] } });
  };
  ws.length = 0;
  c = mk({ name: "Kitchen", music_assistant: "GIVEN" });
  click($(c, '.tog[data-list="queue"]'));
  await later(5);
  const arts = () => $$(c, ".channels .ch").map((r) => r.querySelector("img.art")?.getAttribute("src").split("/").pop() ?? r.querySelector(".num").textContent).join();
  const asked = () => ws.filter((m) => m.service === "get_library").map((m) => m.service_data.search).join();
  ok(arts() === "north.png,north.png,hits.png,hits.png,5,6", "queue artwork from the same album, then the library by artist; numbers when there is none");
  ok(asked() === "Hits,Gone", "library asked once per missing album");
  click($(c, '.tog[data-list="queue"]'));
  click($(c, '.tog[data-list="queue"]'));
  await later(5);
  ok(asked() === "Hits,Gone" && arts().startsWith("north.png,north.png,hits.png"), "album artwork remembered when the queue loads again");

  // Sonos speaker with its Music Assistant player: MA favourites first, Sonos ones after; MA queue while MA plays
  const MA = "media_player.kitchen_ma";
  reset();
  states[MA] = { state: "idle", attributes: { friendly_name: "Kitchen MA" } };
  wsReply = (m) => {
    if (m.type === "config/entity_registry/get") return Promise.resolve({ config_entry_id: m.entity_id === MA ? "MAENTRY" : "X" });
    if (m.service === "get_queue") return Promise.resolve({ response: { [m.target.entity_id]: m.domain === "sonos" ? [{ media_title: "Sonos track" }]
      : { current_index: 0, queue_items: [{ name: "MA track", media_item: {} }] } } });
    return Promise.resolve({ response: { items: m.service_data.media_type === "radio"
      ? [{ name: "KQED", media_type: "radio", uri: "library://radio/9" }] : [] } });
  };
  c = mk({ name: "Kitchen", music_assistant_player: MA });
  click($(c, '.tog[data-list="favs"]'));
  await later();
  ok(ws.filter((m) => m.service === "get_library").every((m) => m.service_data.config_entry_id === "MAENTRY"), "MA entry looked up from the MA player");
  rows = $$(c, ".channels .ch");
  ok(rows.map((r) => r.querySelector(".title").textContent).join() === "KQED,Adele Radio,WFMT", "MA favourites first, then Sonos favourites");
  ok(rows[1].querySelector(".sub").textContent === "Sonos favourite", "Sonos favourites labelled when mixed");
  click(rows[0]);
  ok(last() === JSON.stringify(["music_assistant", "play_media", { entity_id: MA, media_id: "library://radio/9", media_type: "radio" }]), "MA favourite plays through the MA player");
  click(rows[2]);
  ok(last() === JSON.stringify(["media_player", "select_source", { entity_id: SP, source: "WFMT" }]), "Sonos favourite still selected on the speaker");
  click($(c, '.tog[data-list="queue"]'));
  await later();
  ok($$(c, ".channels .ch")[0].textContent.includes("Sonos track"), "Sonos queue while MA is idle (app or AirPlay playing)");
  states[MA] = { state: "playing", attributes: { friendly_name: "Kitchen MA", media_content_id: "library://radio/9" } };
  c.hass = hass();
  await later();
  ok($$(c, ".channels .ch")[0].textContent.includes("MA track"), "MA queue while MA plays");
  click($(c, '.tog[data-list="favs"]'));
  await later();
  ok($$(c, ".channels .ch")[0].classList.contains("cur"), "playing MA favourite ringed");

  // load errors
  reset("music_assistant");
  wsReply = () => Promise.reject(new Error("nope"));
  c = mk({ name: "Kitchen" });
  click($(c, '.tog[data-list="favs"]'));
  await later();
  ok(/Couldn't load the favourites/.test($(c, ".channels").textContent), "favourites error message");

  // other platforms: no lists
  reset("airplay");
  c = mk({ name: "Kitchen" });
  ok($(c, '.tog[data-list="queue"]').hidden && $(c, '.tog[data-list="favs"]').hidden, "no Queue or Favourites for other players");

  // idle
  reset();
  states[SP].state = "idle";
  c = mk({ name: "Kitchen" });
  ok(!c.hidden && $(c, "ha-card").classList.contains("idle"), "idle: slim row by default");
  ok($(c, ".ititle").textContent === "Nothing playing" && $(c, ".isub").textContent === "Resume Slow Tide", "idle: Nothing playing, resume the last item");
  click($(c, '.disc[data-n="0"]'));
  ok(last() === JSON.stringify(["media_player", "media_play", { entity_id: SP }]), "resume plays");
  ok(!$(c, ".heading").hidden, "heading stays, so favourites can start something");
  states[SP].attributes.media_channel = "WFMT";
  c = mk({ name: "Kitchen" });
  ok($(c, ".isub").textContent === "Resume WFMT", "idle after Sonos radio: the station, not the song");
  reset("music_assistant");
  states[SP].state = "idle";
  Object.assign(states[SP].attributes, { media_content_id: "library://radio/1", media_album_name: "Song's album" });
  wsReply = () => Promise.resolve({ response: { [SP]: { current_item: { name: "BBC Radio 2", media_item: { name: "BBC Radio 2" } } } } });
  c = mk({ name: "Kitchen" });
  ok($(c, ".isub").textContent === "Resume radio", "idle after Music Assistant radio: no song while the station loads");
  await later();
  c.hass = hass();
  ok($(c, ".isub").textContent === "Resume BBC Radio 2" && ws.length === 1, "station name from the queue, asked once");
  wsReply = () => Promise.reject(new Error("nope"));
  c = mk({ name: "Kitchen" });
  await later();
  ok($(c, ".isub").textContent === "Resume radio", "station name unavailable: Resume radio");
  c = mk({ name: "Kitchen", idle: "hide" });
  ok(c.hidden, "idle: hide");
  states[SP].state = "unavailable";
  c = mk({ name: "Kitchen" });
  ok(c.hidden, "hidden while unavailable");

  // heading name falls back to the player's name
  reset();
  c = mk({});
  ok(!$(c, ".heading").hidden && $(c, ".heading .name").textContent === "Kitchen Sonos", "heading uses the player's name without name:");

  // settings cog
  reset();
  c = mk({ name: "Kitchen" });
  ok($(c, ".cog").hidden, "no cog without settings:");
  c = mk({ name: "Kitchen", settings: { action: "navigate", navigation_path: "#speakers" } });
  ok(!$(c, ".cog").hidden, "cog with settings:");
  let moved = 0;
  w.addEventListener("location-changed", () => moved++);
  click($(c, ".cog"));
  await later();
  ok(w.location.hash === "#speakers" && moved === 1, "cog navigates");
  w.history.pushState(null, "", "#kitchen");
  const order = [];
  c = mk({ name: "Kitchen", settings: [
    { action: "perform-action", perform_action: "input_select.select_option", target: { entity_id: "input_select.tab" }, data: { option: "Kitchen" } },
    { action: "navigate", navigation_path: "#speakers" }] });
  c.hass = { ...hass(), callService: async (...a) => { order.push(JSON.stringify(a), w.location.hash); throw new Error("nope"); } };
  click($(c, ".cog"));
  await later(5);
  ok(order[0] === JSON.stringify(["input_select", "select_option", { option: "Kitchen" }, { entity_id: "input_select.tab" }]) && order[1] === "#kitchen", "actions run in order");
  ok(w.location.hash === "#speakers", "a failed action doesn't stop the navigation");

  // microphone
  c = mk({ name: "Kitchen" });
  ok($(c, ".mic").hidden, "no microphone without mic_mute:");
  const MIC = "switch.mic";
  c = mk({ name: "Kitchen", mic_mute: MIC });
  ok($(c, ".mic").hidden, "microphone hidden while its switch is missing");
  states[MIC] = { state: "off", attributes: {} };
  c.hass = hass();
  ok(!$(c, ".mic").hidden && !$(c, ".mic").classList.contains("muted") && $(c, ".mic ha-icon").icon === "mdi:microphone", "microphone on");
  click($(c, ".mic"));
  ok(last() === JSON.stringify(["switch", "toggle", { entity_id: MIC }]), "a tap toggles the switch");
  states[MIC] = { state: "on", attributes: {} };
  c.hass = hass();
  ok($(c, ".mic").classList.contains("muted") && $(c, ".mic ha-icon").icon === "mdi:microphone-off", "follows the switch alone");
  states[SP] = { state: "idle", attributes: { friendly_name: "Kitchen Sonos" } };
  c.hass = hass();
  ok(!$(c, ".mic").hidden && !$(c, ".itext").hidden, "still there with nothing playing");
  reset();

  // a dom event after a navigate still reaches a listener that is only added later
  const pick = { action: "fire-dom-event", local_conditional_card: { action: "set", ids: [{ tab: "show" }] } };
  c = mk({ name: "Kitchen", settings: [{ action: "navigate", navigation_path: "#speakers" }, pick] });
  const heard = [];
  click($(c, ".cog"));
  await later(5);
  w.document.addEventListener("ll-custom", (e) => heard.push(e.detail));
  ok(heard.length === 0, "listener added after the first event");
  await later(200);
  ok(heard.length > 0 && heard[0].local_conditional_card.ids[0].tab === "show", "late listener still gets the event");
  w.dispatchEvent(new w.Event("pointerdown"));
  heard.length = 0;
  await later(500);
  ok(heard.length === 0, "a touch ends the repeats");

  for (const el of [...w.document.body.children]) el.remove();
  ok(true, "disconnect without error");
  w.close();
})();
