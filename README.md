# Expressive Media Card

A "now playing" card for a TV that has other players behind its inputs. It shows one view whatever the source:

- **Plex** (for example Infuse on an Apple TV): title, film year or season and episode, the wide backdrop, the age-rating symbol and progress.
- **A player behind an input** (an Apple TV, a Cast box), if you have one: its titles and artwork, plus skip back and forward when it reports a position. Works with an AV receiver as the main entity too.
- **Live TV**: the programme now and next from a guide sensor such as TVHeadend, with the channel logo blurred behind it and progress through the programme.
- **A channel list** (optional): every channel's programme now and next, opened from "Channels" in the card's heading. Tap a channel to tune the TV to it.
- **The TV's own apps**: the app's icon.

A power disc beside the speaker disc turns the TV off, shown only if the TV's `media_player` supports turning off.

Volume uses [expressive-slider-card](https://github.com/drae/expressive-slider-card), which must be loaded too. It stays out of the way: a speaker disc at the right of the controls swaps the discs for a thin volume line, and the discs come back on a second tap or after 10 seconds without use. The card hides itself while the TV is off or unavailable.

It also has a [speaker mode](#speaker-mode) for Sonos and Music Assistant speakers.

It is a single plain JavaScript file with no dependencies.

## Installation

1. Load `expressive-slider-card.js` and `expressive-media-card.js` as dashboard resources of type **JavaScript module**.
2. For channel logos, put the PNGs in a folder under `/config/www` (default `/local/tv-logos/`) with a `channels.json` that lists every TV channel: `{"channels": [{"uuid": "…", "number": 101, "name": "BBC ONE Lon HD", "logo": "….png"}]}`. The names must match the TV's channel names. Channels with `"logo": null` show their number. A logo can be any image, SVG included. Without TVHeadend, list just the channels you want logos for, by the name the TV or the player reports: `uuid` and `number` can be left out.
3. For rating symbols, put the SVGs in a folder under `/config/www` (default `/local/ratings/`), named `BBFC_U.svg`, `BBFC_PG.svg`, `BBFC_12A.svg`, `BBFC_12.svg`, `BBFC_15.svg`, `BBFC_18.svg`, `TV-Y.svg`, `TV-Y7.svg`, `TV-G.svg`, `TV-PG.svg`, `TV-14.svg` and `TV-MA.svg`. Wikipedia has public-domain versions of all of them.

## Example

```yaml
type: custom:expressive-media-card
entity: media_player.lg_webos_tv_oled55c9pla
plex: media_player.plex_infuse_direct_apple_tv
plex_source: Apple TV
guide: sensor.lounge_tv_guide_now
guide_next: sensor.lounge_tv_guide_next
backdrop: image.lounge_tv_backdrop
name: TV
channels:
  epg: rest_command.tvheadend_epg
volume:
  max: 25
```

## Options

| Key | Default | Description |
| --- | --- | --- |
| `entity` | required | The TV's `media_player`: volume, power, source and channel. |
| `plex` | none | A Plex player that sits behind one of the TV's inputs. |
| `plex_source` | `Apple TV` | The TV source the Plex player is behind. |
| `player` | none | A `media_player` behind one of the TV's inputs (Apple TV, Cast box). Used while it is playing or paused. |
| `player_source` | none | The TV source the player is on. Omit to use the player on any source. |
| `live_source` | `Live TV` | The TV source that means broadcast TV. |
| `guide` | none | A sensor for the programme on now. Its attributes follow a TVHeadend EPG entry: `channelName`, `title`, `start`, `stop` (epoch seconds). It's used only when `channelName` matches the TV's channel and the times cover now. For a live TV app on `player`, `title` must match the player's title instead, so a programme watched after it aired still gets its progress. |
| `guide_next` | none | A sensor for the programme after it, with `title` and `start`. On live TV it takes over at its start time if `guide` is up to 3 minutes late to move on. |
| `name` | none | A heading above the card, in the style of a section heading: the name, a **Channels** toggle when `channels` is set, and the TV's current source on the right. |
| `logos` | `/local/tv-logos/` | The folder with `channels.json` and the logos. `false` shows no logos. |
| `channels` | none | The channel list. `epg` is a `rest_command` (or any service that returns a response) giving TVHeadend's `/api/epg/events/grid` JSON from now to a few hours ahead; `rows` (default `4`) is how many rows show before the list scrolls. The guide is fetched only while the list is open, and refreshed every minute. Whether it's open is remembered per device. |
| `backdrop` | none | An `image` entity with wide artwork for the Plex item. Without it the Plex poster is cropped to fit. |
| `ratings` | `/local/ratings/` | The folder of rating symbols. `false` hides the badge. |
| `volume` | | Merged into the slider's config. The defaults hide its header and icon, make its card transparent, draw an 8px track in the slider's own media colour (violet), and make tap and double tap do nothing, so a stray tap can't switch the TV off. |
| `volume_idle` | `10` | Seconds without use before the volume line gives way to the discs again. `0` keeps it open until the speaker disc is tapped. |
| `styles` | | See [Styles](#styles). |

## What shows when

| The TV is on | Title | Second line | Artwork | Controls |
| --- | --- | --- | --- | --- |
| `plex_source`, Plex playing or paused | Film title, or the series | `Film · 2026`, or `S1 E2 · Episode` | Backdrop, else the poster | Play or pause, sent to the TV (HDMI-CEC). With an active player, its transport. |
| `player_source` (or any source), player playing or paused | Its title, or the series, else its app | Its episode, artist or app | Its artwork | Back 10 s and forward 30 s when it reports a position, play or pause |
| The same, with no artwork and an artist that names a channel in `channels.json` (live TV apps such as YouTube TV) | Programme | `Next: Programme · 23:30` while it airs with a matching guide, else the channel name | Channel logo over a blurred, enlarged copy | The player's transport. A progress line for a programme played on demand (it waits during adverts), or live with a matching guide |
| `live_source` with a matching guide | Programme | `Next: Programme · 23:30` | Channel logo over a blurred, enlarged copy | Channel down, channel up |
| `live_source` without one | Channel name | | | Channel down, channel up |
| Any other source | Source name | | The TV's icon for the app, as a tile | Play-pause on the TV |

## Channel list

Tapping a channel calls `media_player.play_media` on the TV with `media_content_type: channel` and the channel's name. If the TV is on another source it is switched to `live_source` first, and the channel is picked 2.5 s later.

A `rest_command` for TVHeadend:

```yaml
rest_command:
  tvheadend_epg:
    url: >-
      https://tvheadend.example/api/epg/events/grid?limit=2000&filter={{
      [{'type': 'numeric', 'field': 'stop', 'comparison': 'gt', 'value': now().timestamp() | int},
       {'type': 'numeric', 'field': 'start', 'comparison': 'lt', 'value': (now().timestamp() | int) + 10800}]
      | to_json | urlencode }}
    method: get
```

## Speaker mode

`mode: speaker` turns the card into a now-playing card for a Sonos or Music Assistant speaker.

```yaml
type: custom:expressive-media-card
mode: speaker
entity: media_player.kitchen_sonos
name: Kitchen
group:
  - media_player.dining_room_sonos
  - entity: media_player.br3_sonos
    name: BR3
```

- **Now playing**: the cover art as a tile, with a blurred copy behind it. Below it are the title, artist and album, progress, and previous / play-pause / next. Live radio has no progress and no skip discs.
- **Play on**: when `group` is set and the speaker can group, its name in the heading opens a list of rooms. Tick a room to join it (`media_player.join`); untick it to let it go (`media_player.unjoin`). To move the music, tick the other room, then untick this speaker: the music carries on there and this card goes idle. This speaker can be unticked only while another room is joined. The heading reads `Kitchen +1` while one other room is joined.
- **Queue**: Sonos lists its queue (`sonos.get_queue`), and tapping a track plays it (`sonos.play_queue`). Music Assistant lists its queue (`music_assistant.get_queue`) for viewing only, because Home Assistant can't jump to a queue item. Tracks it sends without artwork (a queue from Plex) show their album's from the Music Assistant library.
- **Favourites**: Sonos lists its favourites from the speaker's sources (without Line-in and TV); tapping one selects it. Music Assistant lists the library favourites of `favourite_types` (`music_assistant.get_library`), and tapping one calls `music_assistant.play_media`.
- **Idle**: with nothing playing, the card shrinks to a "Nothing playing" row. It keeps a resume disc for the last item (the station, for radio) and the heading with Favourites, so you can start something. With `idle: hide` the card hides instead.

Queue and Favourites appear only for Sonos and Music Assistant players, which the card recognises by the entity's integration.

| Key | Default | Description |
| --- | --- | --- |
| `mode` | `tv` | `speaker` for a speaker. |
| `name` | the player's name | The heading. |
| `group` | none | Rooms offered under **Play on**: entity IDs, or `entity` and `name`. |
| `queue` | `true` | The Queue toggle. |
| `favourites` | `true` | The Favourites toggle. |
| `favourite_types` | `[radio, playlist]` | Music Assistant library types to list as favourites. |
| `music_assistant_player` | none | For a Sonos speaker that Music Assistant also plays to: the speaker's Music Assistant player. Its library favourites come first in Favourites and play through Music Assistant; the Sonos favourites follow. While it plays, Queue shows its queue instead of the Sonos one. The card still follows the Sonos entity, so playback from the Sonos app or AirPlay shows too. |
| `music_assistant` | looked up | The Music Assistant config entry ID. The card reads it from the entity registry if this is not set. |
| `music_assistant_url` | none | Music Assistant's HTTPS address, e.g. `https://mass.example.com`. Queue and favourite artwork is loaded from it as 80px thumbnails. Music Assistant hands out `http://` image links, which a browser blocks on an `https://` dashboard, so without this the rows show numbers instead of artwork there. |
| `rows` | `4` | List rows visible before the list scrolls. |
| `mic_mute` | none | A switch that mutes the speaker's microphone (on = muted). Adds a microphone disc beside the volume disc, red while muted, hidden while the switch is unavailable. |
| `settings` | none | A cog at the right of the heading. An action, or a list of actions run in order: `navigate` (`navigation_path`), `perform-action` (`perform_action`, `data`, `target`) and `fire-dom-event` (after a `navigate` it repeats for 1.5 s, or until a touch, so a pop-up that is still opening gets it). |
| `idle` | `slim` | `slim` or `hide`. |
| `volume`, `volume_idle`, `styles` | | As for a TV. `styles` also takes `mic`, `list`, `item`, `menu` and `cover`; `styles.blur` defaults to blur 6, strength 60 for cover art. |

## Styles

`styles:` takes one block per element: `heading`, `name`, `toggle`, `settings`, `source`, `channels`, `channel`, `card`, `hero`, `backdrop`, `logo`, `tile`, `badge`, `title`, `subtitle`, `progress`, `bar`, `times`, `controls`, `disc`, `power` (the power disc), `speaker` (the volume disc) and `volume`. Properties are CSS names. `size`, `weight` and `colour` are short for `font-size`, `font-weight` and `color`, and bare numbers become px. A block can also be a list of single properties.

`styles.blur` sets the blurred logo instead of a CSS rule:

| Key | Default | Description |
| --- | --- | --- |
| `blur` | `40` | Blur in px. |
| `zoom` | `3` | The blurred logo's size, as a multiple of the sharp one. |
| `strength` | `50` | Opacity in %. |

## Tests

```
npm install
npm test
```

## Licence

BSD 3-Clause. See [LICENSE](LICENSE).

## Theme colour

The "on" colour is `--expressive-on` (default rgb(214, 140, 70)); set `expressive-on` in the theme to change it.
