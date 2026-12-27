# HomeDT v2 design spec

Round 1 output, copied from the HomeDT Claude project. From Round 2 on, this repo copy is the source of truth for the iOS and 3D sessions. Mockups: see the Claude Design canvas "HomeDT v2 Design (Round 1)". Where the mockup and this file disagree, this file wins.

Target: iPhone 17 Pro, 402 x 874 pt, iOS 26+, dark only. All sizes in points. Springs are SwiftUI `.spring(response:dampingFraction:)`. Haptics use `.sensoryFeedback`: light, medium, rigid = `.impact(weight:)` / `.impact(flexibility: .rigid)`; success, warning = notification feedback.

**Naming rule (Round 1 review):** no app name appears anywhere in the UI. The app greets the user by their Home Assistant login username: `Welcome, {username}`. Never use the account's display name, first name or last name.

---

## 1. Tokens

### 1.1 Colors

| Token | Hex | Usage |
| --- | --- | --- |
| `canvas` | `#0B0F1A` | App background, 3D scene clear color, fog color |
| `canvasRaised` | `#121829` | Solid fallback for glass (Reduce Transparency), login backdrop |
| `modelFloor` | `#141B2D` | Warehouse floor base color |
| `modelWall` | `#1A2236` | Walls, static props |
| `textPrimary` | `#F4F6FB` | Titles, values, row names |
| `textSecondary` | `#A3ABC2` | Row states, labels, captions (6.9:1 on canvas) |
| `textTertiary` | `#7A83A0` | Placeholders, disabled, timestamps (4.6:1 on canvas) |
| `fill1` | `#FFFFFF` at 6% | Row groups, status cells, inputs on glass |
| `fill2` | `#FFFFFF` at 10% | Pressed rows, chips at rest, slider tracks |
| `stroke` | `#FFFFFF` at 8% | Hairlines, separators (0.5 pt) |
| `strokeStrong` | `#FFFFFF` at 18% | Glass edge in Increase Contrast, focused inputs |
| `accent` | dynamic, default `#A259FF` | Selection, primary buttons, toggles, active tab. Follows the dominant light color (see 1.1.1) |
| `accentSoft` | `accent` at 18% | Selected chip fill, active pin glass tint |
| `accentText` | dynamic, default `#BB8CFF` | Accent used as text or icon on glass (tab bar, profile initial, text buttons). Same hue as `accent`, L 0.75 |
| `good` | `#34D399` | CO under 9 ppm, online, success |
| `warn` | `#FFB020` | CO 9 to 29 ppm, garage moving, hub reconnecting |
| `danger` | `#FF4D5E` | CO 30+ ppm, errors, offline, sign out |
| `dangerText` | `#FF6B78` | Error messages and Sign out label on glass |
| `heat` | `#FF8A3D` | Thermostat heating arc, heat shimmer tint |
| `idleCool` | `#6FA8FF` | Thermostat idle arc start, cold end of temperature gradient |
| `lightWarm` | `#FFC37A` | Color temp warm end (2700 K) |
| `lightCool` | `#D6E6FF` | Color temp cool end (6500 K) |
| `garage` | `#5AC8FA` | Garage door icon tint when closed |
| `moodParty` | `#FF3DA6` | Party card and wave |
| `moodParty2` | `#7A5CFF` | Party second stop |
| `moodMovie` | `#4A5BFF` | Movie |
| `moodFocus` | `#9FD4FF` | Focus |
| `moodNight` | `#FF8A3D` | Night |
| `moodAway` | `#8A93A8` | Away |

Device colors (pin ring, row icon tile, card tint) come from the live device: lights use their current color; non-light devices use: TV/Soundbar `#7C8CFF`, Thermostat `heat` when heating else `idleCool`, Air monitor the current CO level color, Sensor `#5EE6C8`, Camera `#C9D1E6`, Motion `#FFD166`, Garage `warn` while moving, `good` when open, `garage` when closed.

#### 1.1.1 Dynamic accent

- Inputs: every light and LED strip that is on. Weight = brightness (0 to 1).
- Convert each color to OKLCH, take the weighted circular mean of hue.
- Output: `accent` = `oklch(L 0.63, C max(0.14, mean C), H mean)` for fills; `accentText` = same hue at L 0.75 for text and icons. L is fixed so contrast holds whatever the hue.
- Color-temp-only lights count as their temp color with weight x 0.5 (so a white light never washes out a purple strip).
- No lights on, or hub offline: `#A259FF`.
- Recompute on any light state change; animate over 0.8 s ease-in-out. Never change accent while the user is dragging a control.

### 1.2 Type

SF Pro for text, SF Pro Rounded (`.design(.rounded)`) for every number, SF Symbols for icons. Every style maps to a Dynamic Type text style so it scales.

| Token | Size | Weight | Design | Text style | Usage |
| --- | --- | --- | --- | --- | --- |
| `valueHero` | 64 | Semibold | Rounded | largeTitle (scaled) | Thermostat target, CO ppm in Climate |
| `valueLarge` | 44 | Semibold | Rounded | largeTitle | Card hero values (brightness %, temperature) |
| `valueMedium` | 28 | Semibold | Rounded | title | Status strip in half, air stats |
| `valueSmall` | 20 | Semibold | Rounded | title3 | Status strip cells, pill percentages |
| `titleLarge` | 28 | Bold | Default | title | Sheet titles (Devices, Glow, Moods, Climate, Settings) |
| `title` | 22 | Semibold | Default | title2 | Card names, mood names, Login greeting subtitle |
| `headline` | 17 | Semibold | Default | headline | Row names, button labels |
| `body` | 17 | Regular | Default | body | Body copy, input text |
| `subhead` | 15 | Regular | Default | subheadline | Row states, descriptions |
| `zone` | 15 | Semibold | Default | subheadline | Zone headers |
| `footnote` | 13 | Regular | Default | footnote | Notes, timestamps, CO safety note |
| `caption` | 12 | Medium | Default | caption | Strip labels, chip text, pin labels |
| `tabLabel` | 10 | Medium | Default | caption2 | Tab bar labels |

Numbers use `.monospacedDigit()` and `.contentTransition(.numericText())`. Degrees show as `68°` (Fahrenheit, no letter). Percent as `65%`.

### 1.3 Spacing

`s1 4`, `s2 8`, `s3 12`, `s4 16`, `s5 20`, `s6 24`, `s7 32`, `s8 40`. Screen and sheet content margin is `s5` (20). Between row groups `s6`. Inside rows and cells `s3` to `s4`.

### 1.4 Radii

| Token | Value | Usage |
| --- | --- | --- |
| `rPin` | full circle | Pins |
| `rChip` | capsule | Chips, pills, accessory, tab bar, banner |
| `rSmall` | 11 | Row icon tiles, swatches |
| `rCell` | 16 | Status cells, inputs |
| `rGroup` | 22 | Row groups, small cards |
| `rCard` | 28 | Mood cards, camera view, inner cards |
| `rSheet` | 40 | Sheet top corners (and bottom corners when floating) |

All nested corners are concentric: inner radius = outer radius minus inset.

### 1.5 Glass variants

| Variant | SwiftUI | Used on |
| --- | --- | --- |
| `glassSheet` | `.glassEffect(.regular, in: .rect(cornerRadius: 40))` | Sheet |
| `glassBar` | `.regular` (system tab bar and `tabViewBottomAccessory`) | Tab bar, garage accessory |
| `glassControl` | `.regular.interactive()` | Pins, floating buttons, close buttons, chips |
| `glassTinted` | `.regular.tint(accent.opacity(0.35)).interactive()` | Selected pin, primary buttons, active mood |
| `glassAlert` | `.regular.tint(warn or danger .opacity(0.45))` | Alert pins, banners |
| `glassClear` | `.clear.interactive()` | Recenter and layer buttons over the model |

Group adjacent glass in a `GlassEffectContainer(spacing: 16)` so pins and buttons merge and morph. Reduce Transparency: every variant becomes `canvasRaised` at 96% with a 0.5 pt `strokeStrong` edge.

---

## 2. Layout

### 2.1 Screen frame (402 x 874)

| Element | Frame | Notes |
| --- | --- | --- |
| Status bar / safe top | y 0 to 62 | Model draws under it |
| Banner | x 8, y 66, 386 x 52 | Below Dynamic Island |
| Floating buttons | right 16, top 70, 44 x 44, stacked with 8 gap | Recenter, 2D/3D. Hidden when sheet is full |
| Sheet | x 8, w 386, bottom edge y 728 | Heights below |
| Garage accessory | x 20, y 736, 362 x 48 | 8 above tab bar |
| Tab bar | x 20, y 792, 362 x 62 | 20 from screen bottom |
| Safe bottom | 34 | Home indicator under tab bar |

Use the system `TabView` with `.tabViewBottomAccessory` for Garage and `.tabBarMinimizeBehavior(.never)`. The sheet is a custom overlay inside each tab's content (not a system `.sheet`) so the tab bar stays visible.

### 2.2 Sheet heights

| Detent | Visible height | Sheet top y | What shows |
| --- | --- | --- | --- |
| `peek` | 120 | 608 | Grabber, header, tab strip (StatusStrip on Devices) |
| `half` | 393 (45% of 874) | 335 | Header, strip, first rows |
| `full` | 622 | 106 | Header, search (Devices), all content. 44 pt sliver of model between status bar and sheet |
| `card` | per card, see 2.4 | varies | Device card content |

At `peek` and `half` the sheet floats with 8 pt side insets and all four corners rounded. At `full` it keeps the same insets (Find My style) so the model shows around it. Peek grows with Dynamic Type: `peek = max(120, header + strip + 6)`.

Sheet internals: grabber 36 x 5, `textTertiary`, centered, 6 from top. Header row starts at y 14, height 44: title (`titleLarge`) at x 20, profile button 36 x 36 at trailing 16. Strip below header at y 60 (cells 56 high). Content scrolls under the header; header gains a `fill1` backdrop after 4 pt of scroll.

### 2.3 Pins

| Property | Value |
| --- | --- |
| Visual size idle / active / alert | 40 x 40 |
| Visual size selected | 52 x 52 |
| Symbol size | 17 (idle), 22 (selected), weight semibold |
| Hit area | 56 x 56 minimum, centered |
| Stem | 1 pt line, 14 long, `stroke` color, ends in a 6 pt floor dot at the device anchor |
| Label (selected) | capsule glass, 28 high, 12 horizontal padding, 6 below the pin, `caption` |
| Pulse ring | starts at pin size, scales to 1.8x, stroke 2 pt, opacity 0.6 to 0 |
| Overlap rule | Two pins closer than 44 pt on screen merge into a cluster pin with a count; tap zooms the camera until they separate |
| Height above anchor | 0.9 m in world space, then projected; pins never scale with zoom |

### 2.4 Cards

Device cards replace sheet content. Width 386 (sheet width), content margin 20.

| Card | Sheet height | Top y |
| --- | --- | --- |
| LED strip | 520 | 208 |
| Light (color temp) | 430 | 298 |
| Light (brightness only) | 330 | 398 |
| Thermostat | 540 | 188 |
| TV / Soundbar | 340 | 388 |
| Garage | 440 | 288 |
| Camera | 420 | 308 |
| Air monitor | opens Climate tab scrolled to Air |
| Sensor / Motion | 300 | 428 |

Card header: 64 high. Icon tile 44 x 44 (`rSmall` 13) tinted with device color at 22% and symbol in device color; name `title`; state `subhead` `textSecondary`; close button 36 x 36 `glassControl` with `xmark` at trailing 16.

Model framing: the 3D camera frames the selected device in the visible area above the sheet top (y 62 to sheet top), centered horizontally, device occupying about 40% of that height.

---

## 3. Components

### 3.1 Pin

- Body: circle, `glassControl`. Symbol `textPrimary` at 85%.
- States:
  - **idle**: 40 pt, no ring, symbol white 85%.
  - **active** (device on or detected): symbol in device color, pulse ring in device color, period 2.4 s, eased out.
  - **selected**: 52 pt, `glassTinted` with device color instead of accent, label shown (`name, state`), stem 2 pt.
  - **alert**: 40 pt, `glassAlert`, symbol white, ring in `warn` (period 1.6 s) or `danger` (period 0.9 s).
  - **unavailable**: 40 pt, symbol `textTertiary`, small `exclamationmark` badge 14 pt at top right, no ring.
- Symbols: LED strip `light.strip.2`, light `lightbulb.fill`, parking light `light.recessed.fill`, TV `tv.fill`, soundbar `hifispeaker.fill`, garage `door.garage.closed` / `door.garage.open`, thermostat `thermometer.sun.fill` (heating) / `thermometer.medium`, air monitor `aqi.medium`, sensor `humidity.fill`, camera `video.fill`, motion `figure.walk.motion`.
- Tokens: `glassControl`, `glassTinted`, `glassAlert`, device colors, `caption`.

### 3.2 StatusStrip

- Three equal cells in an HStack, spacing 8, inside 20 margins. Cell 110 x 56 (width flexible), `fill1`, `rCell`.
- Cell content: row 1 icon (12 pt) + label (`caption`, `textSecondary`); row 2 value (`valueSmall`) + optional unit (`caption`). Padding 10 horizontal, 8 vertical.
- Cells on Devices: **Air** (value = level word in level color, e.g. "Good"), **Inside** (`71°`, from TV stand sensor), **Garage** (state word, `warn` while moving).
- Tap a cell: Air opens Climate scrolled to air, Inside opens Climate, Garage opens the garage card.
- Other tabs: Glow strip = `4 on` cell + All off + All on buttons; Moods strip = active mood cell; Climate strip = Now, Set to, CO.
- At Dynamic Type xxxLarge and above, cells stack into two rows (2 + 1).

### 3.3 ZoneHeader

- `zone` text, `textSecondary`, left at x 20, 36 high including 12 top padding. Trailing: on-count (`caption`, e.g. "2 on").

### 3.4 DeviceRow

- 60 high, inside a row group (`fill1`, `rGroup`), horizontal padding 14. Separators 0.5 pt `stroke`, inset 64 from the group's left.
- Leading icon tile 36 x 36, `rSmall`: off = `fill2` with symbol `textSecondary`; on = device color at 22% with symbol in device color.
- Name `headline`; state `subhead` `textSecondary`, one line, truncates tail.
- Trailing by device: lights, LEDs, TV, soundbar = `QuickToggle`. Garage = state chip. Thermostat = target value `valueSmall`. Air = level chip. Sensor = `71° 38%`. Camera = 52 x 32 live thumbnail, `rSmall` 8. Motion = state chip ("Clear" or "Motion" in `#FFD166`).
- States: default, pressed (`fill2` background, scale 0.98), unavailable (icon and text `textTertiary`, state "Unavailable", trailing control hidden, row still opens the card), updating (state text cross-fades; no spinner unless the call takes over 1 s, then a 14 pt spinner replaces the trailing control).
- Tap row opens the card. Tap toggle only toggles.

### 3.5 QuickToggle

- System `Toggle` 51 x 31 with `.tint(device color)` for lights and LEDs, `accent` for media. Hit area full trailing 64 x 60.

### 3.6 SearchField (full height only)

- 40 high, `fill1`, `rCell`, magnifier 15 pt `textTertiary`, placeholder "Search devices". Shown under the strip at full; filters rows by name and zone live. Cancel button appears trailing when focused.

### 3.7 DeviceCard (shared frame)

- Header per 2.4. Body sections separated by 24. Section label `caption` uppercase off; use `zone` style in sentence case: "Color", "Brightness", "Effect".
- Footer line `footnote` `textTertiary`: "Updated just now" or "Updated 3 min ago".
- Variants:
  - **LED strip**: power toggle in header (replaces state line toggle), ColorPicker, BrightnessPill, EffectChips.
  - **Light**: big `valueLarge` brightness value, BrightnessPill, ColorTempSlider (man cave only).
  - **Thermostat**: ThermostatDial centered, ModeSwitch (Heat / Off) under it, line "Now 66°, heating" in `subhead`.
  - **TV / Soundbar**: PowerButton 72 x 72 circle beside the now playing block (Input + value, Now playing + value), then Volume: steppers 44 x 44 (`minus`, `plus`) either side of a 238 x 44 volume pill (BrightnessPill style, `speaker.wave.2.fill` leading, value trailing). Soundbar adds a Mute chip under the pill.
  - **Garage**: door illustration 160 x 120 (5 panels that slide up with position) beside Position label, `valueLarge` %, and last change line; GarageSlide 346 x 64 (or Close door button when open); footnote with `faceid` symbol.
  - **Camera**: live view 346 x 195 (16:9), radius 24, "Live" chip top left (red dot 6 pt, black 45% capsule), full screen button 36 x 36 top right; snapshot time when not live. Under it a 56 high `fill1` row for Parking motion (icon, "Last motion 12 min ago", state chip).
  - **Sensor / Motion**: two big values side by side, 24 h sparkline.

### 3.8 BrightnessPill

- Horizontal, 346 x 56, `rChip`, track `fill2`. Fill grows from leading edge in the light's current color (LED) or `lightWarm` to `lightCool` by temp (light). Leading `sun.min.fill` 17 pt, trailing value `valueSmall` (e.g. `65%`). Text on fill switches to `canvas` color when fill luminance > 0.6.
- Drag anywhere on the pill: relative drag, 1% per 3.46 pt. Tap jumps to the tapped position. Min 1% (0% is off; use the toggle).
- States: default, dragging (pill scales to 1.03 height, value turns `textPrimary`), disabled when off (fill hidden, 40% opacity).

### 3.9 ColorTempSlider

- 346 x 36, `rChip`, gradient track `lightWarm` to `lightCool`, thumb 30 x 30 white circle with 2 pt `canvas` ring. Labels under ends: "Warm", "Cool" (`caption`). Detents every 500 K (light haptic).

### 3.10 ColorPicker

- Wheel 168 x 168 on the left (hue around, saturation along the radius, full brightness), thumb 32 x 32 with 3 pt white ring filled with the picked color.
- Swatch grid to the right of the wheel, 18 gap: 4 columns x 2 rows, swatches 34 x 34, `rSmall` 10, 8 horizontal and 9 vertical spacing (grid 160 wide, wheel + gap + grid = 346): Purple `#A259FF`, Pink `#FF3DA6`, Red `#FF4D4D`, Amber `#FFB020`, Green `#34D399`, Teal `#2DD4E0`, Blue `#4A6BFF`, Warm white `#FFF4E5`.
- Selected swatch: 2 pt white ring offset 2. Wheel and swatches stay in sync.
- Drag on wheel sends at most every 150 ms; final value on release.

### 3.11 EffectChips

- Horizontal scroll of chips 36 high, `rChip`, padding 14, `caption` 13 pt medium. Default `fill2`; selected `accentSoft` fill + `accent` 1 pt border + text `textPrimary`.
- First chip "Solid" (no effect). Others come from the Home Assistant `effect_list`, shown as returned, in title case.

### 3.12 ThermostatDial

- 260 x 260. 270 degree arc, gap at the bottom. Track 14 pt `fill2`. Range 50° to 85°.
- Progress arc from 50° to target: gradient `idleCool` to `heat`. When idle, arc is `idleCool` at 70%.
- Tick marks every 1°: 1 pt x 6 long `stroke`; every 5°: 1.5 pt x 10 `textTertiary`.
- Current temperature marker: 8 pt dot on the arc in `textPrimary`.
- Knob: 30 x 30 white circle on the arc at target, 3 pt shadow `#000` 40%.
- Center: "Set to" `caption` `textSecondary`, target `valueHero` (`70°`), state line `subhead` ("Heating" in `heat`, "Idle", or "Off").
- Drag along the arc; snaps to whole degrees. Plus and minus buttons 44 x 44 `glassControl` under the dial at left and right for single steps.
- Sends 1.0 s after the last change. While pending, target shows with a 1 pt dashed underline.
- Off mode: arc and knob at 30% opacity, center shows "Off", dial not draggable.

### 3.13 ModeSwitch

- Segmented capsule 200 x 40, `fill1`, two segments "Heat", "Off". Selected segment `glassTinted` with `heat` tint (Heat) or `fill2` (Off).

### 3.14 AirRing

- 180 x 180, at the left of a stats column (16 gap). Ring stroke 14, full circle starting at top.
- Scale: 0 to 50 ppm mapped to 0 to 100% of the ring (capped at 50).
- Track shows the three bands at 18% opacity: 0 to 9 `good`, 9 to 30 `warn`, 30 to 50 `danger`.
- Fill from 0 to current value in the current level color.
- Center: "CO" `caption`, value 56 pt Semibold Rounded (`0`), "ppm" `caption`, level word `headline` in level color ("Good", "Elevated", "Danger").
- Stats column right of the ring: three cells 52 high, 12 gap, `fill1`, `rCell`: "Air quality" score, "CO2" ppm, "Humidity" %.
- KiddeNote under it, always visible: `fill1`, `rCell`, padding 12 x 14, `exclamationmark.triangle` 16 pt `textSecondary` leading, text `footnote` `textSecondary` (copy in section 6). In the elevated or danger state the matching banner carries the action line.

### 3.15 Sparkline

- 346 x 72 inside a `fill1` `rGroup` card with title row ("Temperature, last 24 hours" + current value). Line 2 pt in `#5EE6C8` (humidity) or `heat` (temperature), area fill same color 0% to 18% top to bottom. No axes; min and max labels `caption` `textTertiary` at the right edge. Touch and hold shows a scrubber with value and time.

### 3.16 MoodCard

- 346 x 104, `rCard`, linear gradient of the mood color at 30% to 8% (135 degrees) on the sheet glass, 0.5 pt `stroke` edge. Padding 16. Cards stack with 10 gap.
- Leading symbol circle 52 x 52 filled mood color at 25%, symbol 24 pt in mood color: Party `party.popper.fill`, Movie `film.fill`, Focus `scope`, Night `moon.stars.fill`, Away `figure.walk.departure`.
- Name `title`, description `subhead` `textSecondary`, max 2 lines.
- States: default; pressed (scale 0.97); applying (trailing 18 pt spinner); active (2 pt border in mood color, outer glow mood color 40% blur 24, trailing "On" chip in mood color with `canvas` text); failed (shake, trailing `exclamationmark.triangle.fill` in `warn`).
- Active mood stays active until one of its devices is changed by hand.

### 3.17 GarageAccessory

- 362 x 48 in the system bottom accessory slot. Leading door icon 30 x 30 circle tinted with garage state color at 22%. Text block: state `headline` 15 pt, sub `caption` `textSecondary` ("Garage door" in normal states).
- Trailing per state:
  - **closed**: SlideToOpen track 150 x 36, `fill2`, `rChip`, knob 32 x 32 white with `chevron.right` `canvas`, label "Slide to open" `caption` `textSecondary` centered in remaining track.
  - **opening**: percent `valueSmall` in `warn`; 2 pt progress line along the bottom edge inset 18, `warn`.
  - **open**: "Close" button 84 x 34 `glassTinted` (tint `garage`), `headline` 15.
  - **closing**: percent in `warn` and progress line running back.
  - **confirming**: track tinted `accent` 30%, knob at the end, `faceid` 16 pt + "Face ID" at the start of the track; sub line "Confirm with Face ID" in `accentText`. The system Face ID HUD shows at screen center.
  - **unavailable**: icon `textTertiary`, sub "Unavailable", no trailing control.
- Slide threshold: 85% of track. Tapping the accessory body (not the control) opens the garage card.

### 3.18 GarageSlide (card version)

- 346 x 64, same behavior as SlideToOpen at card scale; knob 56 x 56; label "Slide to open" `headline` `textSecondary`.

### 3.19 Banner

- 386 x 52, `rChip`, `glassAlert`, leading symbol 18 pt, two lines: title `subhead` 15 semibold, detail `footnote` white 80%; optional trailing button "Retry" (13 semibold, white 16% capsule 28 high).
- Variants: offline (`danger` tint, `wifi.exclamationmark`), reconnecting (`warn` tint, spinner), back online (`good` tint, `checkmark.circle.fill`), CO elevated (`warn`, `aqi.high`), CO danger (`danger`, `exclamationmark.triangle.fill`).
- Stays until resolved, except back online (1.5 s).

### 3.20 Buttons

| Button | Size | Style | Use |
| --- | --- | --- | --- |
| Primary | h 52, full width minus 40, `rChip` | `glassTinted` accent, `headline` | Sign in, Verify, Retry |
| Secondary | h 52 | `glassControl`, `headline` | Back, Cancel |
| Destructive | h 52 | `glassControl` with `dangerText` label and leading symbol | Sign out |
| Neutral wide | h 52 | `glassControl`, `headline`, leading symbol | Reset device positions |
| Icon | 44 x 44 (36 x 36 in sheet headers) | `glassControl`, symbol 17 | Close, recenter, plus, minus, full screen |
| Profile | 36 x 36 | circle `accentSoft` fill, first letter of the username (uppercase) `headline` in `accentText` | Sheet header |
| Power | 72 x 72 | circle; off `fill2`, on device color at 30% with symbol in device color | TV, Soundbar |
| Chip | h 36 | `fill2` or `accentSoft` selected | Effects, quick actions |

All buttons: pressed scale 0.96, minimum hit 44 x 44.

### 3.21 Inputs (Login, Settings)

- Field 346 x 56, `fill1`, `rCell`, floating label inside: label `caption` `textSecondary` at top 9, value `body` below. Leading symbol 17 `textTertiary` (`network`, `person.fill`, `lock.fill`).
- Focus: 1 pt `accent` border. Error: 1 pt `danger` border, message under in `footnote` `danger`.
- CodeField: 6 boxes 46 x 56, `rCell`, spacing 8, `valueMedium` digits. Autofill `.oneTimeCode`. Auto-submits on the sixth digit.

### 3.22 Settings tiles

No grouped form. Content inside the sheet at full:
- Account card 346 x 88, `fill1`, `rGroup`: profile 52 circle (first letter of the username), `{username}` `headline`, "Signed in" `subhead`.
- Hub card 346 x 132: status dot 8 pt (`good` or `danger`), "Connected" / "Offline", hub address `footnote` monospaced, latency `caption`. Button "Change hub" (chip).
- Dev hub tile (debug builds only): 346 x 64, `wrench` symbol in `warn`, title with a "DEBUG" badge (11 pt bold, `warn` on `warn` 16%), description, Toggle.
- Buttons 346 x 52: "Reset device positions" (Neutral wide) and "Sign out" (Destructive).
- Footer: version `caption` `textTertiary`.

### 3.23 Login layout

- Backdrop: the model at default framing with no pins, under a vertical gradient `canvas` 55% to 35% to 85%.
- Greeting at y 118, centered: 64 x 64 tile, radius 20, `accent` 26% with `cube` 32 pt; greeting 34 Bold (`Welcome` on first sign-in, `Welcome, {username}` when a username is remembered on the device); tagline `body` `#C3C9DA`. Gap 10. No app name anywhere on this screen.
- **Username, not a name:** `{username}` is always the Home Assistant login username exactly as typed at sign-in (for example `ash`), never the account's display name, first name or last name. The app stores it on the device with the tokens (not a secret) and clears it on sign out.
- Glass card: x 8, width 386, bottom 26, `rSheet`, padding 24 x 20, 12 gap. Steps: Sign in (title `title`, three Inputs, Primary), Two-factor (back icon button + title, body, CodeField, Primary, text Back button in `accentText`), Connecting (progress ring 56 pt with 4 pt stroke, two lines of text, 200 x 4 progress bar, hub address `footnote`).
- Error: field border `danger`, message under the field in `footnote` `dangerText` with `exclamationmark.triangle.fill` 13 pt.

### 3.24 TabBar

- System tab bar, 4 tabs: Devices `square.grid.2x2.fill`, Glow `lightbulb.led.fill`, Moods `sparkles`, Climate `thermometer.medium`. Selected tint `accent`.

---

## 4. Motion

All values for the default motion setting. Reduce Motion column at the end of the table and in 4.2.

| # | Animation | Trigger | What moves | Spring (response, damping) | Duration if not spring | Haptic |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Sheet drag | Finger drag on grabber, header or content at scroll top | Sheet top follows finger 1:1; past peek or full, rubber band at 0.35x | Interactive (0.18, 0.9) | n/a | none |
| 2 | Sheet snap | Drag release | Sheet to nearest detent from projected position (top + velocity x 0.2) | (0.42, 0.86), initial velocity from gesture | n/a | light, only if detent changed |
| 3 | Model reframe on sheet change | Sheet detent change | 3D camera target offset so model centers in visible area | (0.6, 0.9) camera spring in scene | n/a | none |
| 4 | Tab switch content | Tab tap | Old content fades out and up 6 pt, new fades in from 6 pt below | n/a | out 0.14 s ease-in, in 0.22 s ease-out, 0.05 s overlap | light |
| 5 | Tab switch model emphasis | Tab tap | Scene lighting, desaturation, haze, pin set (see section 5) | n/a | 0.6 s ease-in-out | none |
| 6 | Pin tap to card | Tap pin or row | Pin glass morphs (`matchedGeometryEffect` / glass ID) into the card's icon tile; sheet rises to the card height; card content fades in 0.1 s after start | (0.48, 0.82) | n/a | light |
| 7 | Camera fly to device | Same as 6 | Camera position and target ease to frame the device | n/a | 0.9 s, cubic-bezier(0.32, 0.72, 0, 1) | none |
| 8 | Card dismiss | Close button or swipe down | Reverse morph to pin; sheet back to previous detent; camera back to previous framing | (0.4, 0.9); camera 0.7 s same curve | n/a | none |
| 9 | Pin select / deselect | Select changes | Pin 40 to 52 pt, label scales from 0.8 and fades in | (0.35, 0.7) | n/a | none |
| 10 | Pin active pulse | Device on | Ring scale 1 to 1.8, opacity 0.6 to 0, loop | n/a | 2.4 s ease-out loop | none |
| 11 | Pin alert pulse | CO elevated or danger | Ring loop in `warn` or `danger` | n/a | 1.6 s (warn), 0.9 s (danger) ease-out loop | none |
| 12 | Toggle on / off | Quick toggle or card power | Knob slide; icon tile tint cross-fades; state text rolls; 3D light ramps | Knob (0.3, 0.7); tile 0.2 s | 3D light 0.35 s ease-out on, 0.25 s ease-in off | medium (on), light (off) |
| 13 | Toggle failure | Hub call fails | Toggle springs back, row shakes 3 x 6 pt | Back (0.3, 0.6) | shake 0.36 s | warning |
| 14 | Brightness pill fill | Drag on pill | Fill width follows finger; value rolls (`numericText`) | Interactive (0.15, 1.0) while dragging, settle (0.3, 0.85) on release | n/a | rigid at 1% and 100%; none in between |
| 15 | Brightness in model | Pill change (throttled 150 ms) | Real light intensity | n/a | 0.2 s linear | none |
| 16 | Color change ripple | Swatch tap or wheel release | Circle of the new color expands from touch point across the card at 35% opacity, fades to 0; BrightnessPill fill and pin ring cross-fade to new color | n/a | ripple 0.5 s ease-out; fill 0.3 s | light |
| 17 | Color sweep in model | Same as 16 | LED strip color travels along the strip from the end nearest the camera | n/a | 0.6 s ease-in-out | none |
| 18 | Accent shift | Dominant light color changes | `accent` token across UI | n/a | 0.8 s ease-in-out | none |
| 19 | Color temp detent | ColorTempSlider passes a 500 K step | Thumb | (0.25, 0.8) | n/a | light per detent |
| 20 | Effect chip select | Chip tap | Selected fill and border move to the chip (matched geometry) | (0.3, 0.8) | n/a | light |
| 21 | Mood card press | Touch down | Card scale 0.97 | (0.2, 0.7) | n/a | none |
| 22 | Mood color wave | Mood tap | Radial gradient of mood colors grows from the card center over the whole screen (behind glass) at 40% then fades; card turns active | n/a | 0.9 s ease-in-out, fade 0.4 s | medium on tap, success when Home Assistant confirms |
| 23 | Mood wave in model | Same as 22 | Light color wave travels from the man cave outward across the floor, devices change as it passes them | n/a | 1.2 s ease-in-out | none |
| 24 | Garage slide drag | Drag on knob | Knob follows finger, label fades as knob passes it (opacity = 1 minus progress x 1.5) | Interactive (0.15, 1.0) | n/a | rigid when crossing 85% threshold |
| 25 | Garage slide release short | Release under 85% | Knob returns | (0.4, 0.75) | n/a | none |
| 26 | Garage slide release past threshold | Release over 85% | Knob snaps to end, label becomes "Confirm with Face ID", Face ID sheet appears | (0.35, 0.8) | n/a | none (system Face ID owns feedback) |
| 27 | Face ID success | Auth success | Accessory text rolls to "Opening", progress line appears | n/a | 0.25 s cross-fade | success |
| 28 | Face ID fail or cancel | Auth fail | Knob returns, accessory shakes 3 x 6 pt | Return (0.4, 0.75) | shake 0.36 s | warning |
| 29 | Garage close tap | Tap "Close" | Button presses 0.96, text rolls to "Closing" | (0.25, 0.7) | n/a | medium |
| 30 | Garage progress | Position updates from hub | Progress line and percent interpolate to the reported value | n/a | 1.0 s linear per update | none; success when Open or Closed is reached |
| 31 | Garage door in model | Position updates | Door panels slide up along the track to match position; amber wash on the floor while moving | n/a | 1.0 s linear per update | none |
| 32 | Thermostat dial drag | Drag on dial | Knob follows angle, snaps to whole degrees; target rolls | Snap (0.2, 0.85) | n/a | light per degree detent; rigid at 50° and 85° |
| 33 | Thermostat arc color | Target or heating state changes | Arc gradient and state text | n/a | 0.4 s ease-in-out | none |
| 34 | Mode change | ModeSwitch tap | Selected segment slides (matched geometry), dial dims or brightens | (0.3, 0.8); dim 0.25 s | n/a | light |
| 35 | CO level change | Level crosses a threshold | Ring fill animates to new value and color; number rolls; level word cross-fades; pin goes to alert; banner for warn or danger | Ring (0.6, 0.9) | color 0.6 s ease-in-out | warning when entering amber or red; none when improving |
| 36 | Sparkline appear | Climate tab shows | Line draws left to right (trim 0 to 1) | n/a | 0.6 s ease-out, once per session | none |
| 37 | Hub offline banner | Websocket lost over 3 s | Banner slides down from y 40 and fades in | (0.45, 0.85) | n/a | warning (only if it happens while the app is in use) |
| 38 | Reconnect | Websocket back | Banner tint cross-fades to `good`, text "Back online", then slides up | Out (0.4, 0.9) | tint 0.3 s, hold 1.5 s | success |
| 39 | Login step change | Credentials accepted or Back | Step content slides 40 pt and cross-fades (forward left, back right) | (0.4, 0.88) | n/a | none |
| 40 | Login error | Server rejects | Field border turns `danger`, card shakes 3 x 6 pt | n/a | 0.36 s | warning |
| 41 | Connecting to model | Login success | Greeting text rolls to `Welcome, {username}`; glass card scales to 0.94 and fades; model fades up from `canvas` and camera dollies in 1.5 m | n/a | greeting 0.3 s; card 0.35 s; model 0.8 s ease-out | success |
| 42 | Search reveal | Sheet reaches full | Search field fades in and grows from 0 to 40 high | (0.35, 0.85) | n/a | none |
| 43 | Row state update | Live state change from hub | State text `numericText` roll; icon tile tint cross-fades | n/a | 0.25 s | none |
| 44 | Button press | Touch down on any button or chip | Scale 0.96 | (0.2, 0.7) | n/a | none |

### 4.2 Reduce Motion fallbacks

| Animation | With Reduce Motion |
| --- | --- |
| Sheet drag and snap | Still follows finger (direct manipulation); snap uses (0.3, 1.0), no overshoot |
| Tab switch | 0.2 s cross-fade, no offset; model emphasis cross-fades 0.3 s |
| Pin to card, camera flight | Card cross-fades 0.25 s; camera cuts to the new framing behind a 0.25 s dissolve |
| Pulse rings | Static ring at 60% opacity, 1.4x size; alert ring static with alert color |
| Color ripple and sweep | 0.3 s cross-fade |
| Mood wave | Screen wave removed; model and card cross-fade 0.4 s |
| Garage door | Door and progress still update (they carry information) with 0.3 s cross-fades between positions |
| Shakes | Replaced by border flash in `danger` for 0.6 s |
| Heat shimmer, haze drift, mood color drift | Off; haze stays as a static tint |
| Number rolls | Plain cross-fade |
| Haptics | Unchanged |

---

## 5. 3D model behavior

### 5.1 Scene baseline

- Clear color and fog `canvas`; fog starts 25 m, ends 60 m.
- Ambient light 0.15 cool white; one soft key light from front-left above, 0.35, long soft shadows; every real device light is a scene light whose color and intensity mirror Home Assistant.
- Bloom on emissive surfaces (LED strip, TV screen, lights) at threshold 0.8, intensity 0.6.
- Default camera: perspective, FOV 40, looking from the front-left corner above (azimuth 35 degrees from the front wall, elevation 38 degrees), whole warehouse framed in the visible area above the sheet.
- Gestures: one-finger pan, pinch zoom (6 m to 40 m distance), two-finger rotate (azimuth only, elevation clamped 20 to 70 degrees), double tap a zone to frame it. Recenter button returns to default framing (0.9 s camera curve).

### 5.2 Per tab

| Tab | Lighting | Materials | Pins | Extras |
| --- | --- | --- | --- | --- |
| Devices | Baseline | Normal | All devices | None |
| Glow | Ambient and key drop to 35%; device lights unchanged | Non-light surfaces desaturate 60% and darken 30% | Lights and LED strips only | Bloom intensity 0.9; light cones visible |
| Moods | Baseline at 70% | Normal | Hidden | Active mood palette drifts slowly across the space (two colored area lights orbit the man cave, 12 s loop). No active mood: neutral |
| Climate | Baseline at 80% | Normal | Thermostat, air monitor, TV stand sensor only | Air haze: 0.6 m tall volume over the floor tinted by CO level (`good` 6% opacity, `warn` 14%, `danger` 24%); heat shimmer (screen-space distortion) above the heater area while heating |

### 5.3 Per action

| Action | Model response |
| --- | --- |
| Light toggle | Scene light ramps (motion 12); fixture emissive follows |
| Brightness change | Light intensity follows (motion 15) |
| LED color change | Color sweep along strip (motion 17); strip light spill on the floor follows |
| LED effect | Effect simulated on the strip at its real speed (breathe, rainbow scroll); Solid stops it |
| TV on | Screen emissive 0.8 with a slow cool blue gradient; reflects on floor; off = black |
| Soundbar on | Subtle 1 pt emissive line on the bar; nothing else |
| Garage opening or closing | Door panels move to match position (motion 31); daylight wedge spills in proportional to opening |
| Thermostat heating | Heater emits a faint warm glow; shimmer in Climate tab only |
| CO warn or danger | Air haze shows on every tab at Climate strength; air monitor pin alerts |
| Motion detected | Floor ripple ring in `#FFD166` at the parking area, 1.2 s, once |
| Camera selected | Translucent view frustum from the camera pin, 20% white |
| Mood applied | Wave (motion 23) |
| Pin selected | Device gets a 2 pt rim light in its device color; other objects darken 15% |
| Hub offline | Scene desaturates 40%; device lights hold last known state |

---

## 6. Copy

Final wording. Sentence case everywhere. No em dashes. `{}` marks live values.

### 6.1 Global

No app name appears anywhere in the UI: no wordmark, no title, no copy. The app greets the user by their Home Assistant login username, `Welcome, {username}`, never by display name, first name or last name.

| Where | Text |
| --- | --- |
| Tabs | Devices, Glow, Moods, Climate |
| Garage accessory title | Garage |
| Profile button (VoiceOver) | Account and settings |
| Recenter button (VoiceOver) | Recenter view |
| View button (VoiceOver) | Switch to 2D / Switch to 3D |

### 6.2 Devices

| Where | Text |
| --- | --- |
| Sheet title | Devices |
| Strip labels | Air, Inside, Garage |
| Strip values | Good / Elevated / Danger; `{71}°`; Closed / Opening / Open / Closing |
| Zone count | `{2}` on; All off; Last known (hub offline) |
| Zones | Man cave, Parking, Whole warehouse |
| Search placeholder | Search devices |
| Search cancel | Cancel |
| No results | No devices match "{query}" |
| Device names | TV stand LEDs, Man cave light, Parking light 1, Parking light 2, TV, Soundbar, Garage door, Thermostat, Air monitor, TV stand sensor, Garage camera, Parking motion |
| Row states | Off; On, `{80}%`; `{Purple}`, `{65}%`; `{Rainbow}`, `{40}%`; Warm, `{70}%`; Cool, `{70}%`; `{HDMI 1}`; Playing `{title}`; Volume `{32}`; Closed; Open; Opening, `{42}%`; Closing, `{60}%`; `{68}°` now, heating; `{68}°` now, idle; Off; Updated `{2}` min ago (garage, with state chip); CO `{0}` ppm, air good; `{38}%` humidity (sensor, temperature shown trailing); Live; Clear, `{12}` min ago; Motion now; Unavailable |
| Zone assignment | Man cave: TV stand LEDs, Man cave light, TV, Soundbar, TV stand sensor. Parking: Parking light 1, Parking light 2, Garage door, Garage camera, Parking motion. Whole warehouse: Thermostat, Air monitor |

### 6.3 Device cards

| Card | Text |
| --- | --- |
| Shared | Close; Updated just now; Updated `{3}` min ago |
| LED | Color; Brightness; Effect; Solid; swatch names (VoiceOver): Purple, Pink, Red, Amber, Green, Teal, Blue, Warm white |
| Light | Brightness; Warmth; Warm; Cool |
| Thermostat | Set to; Heating; Idle; Off; Now `{66}°`, heating; Heat; Off (mode); Turn to set. Updated just now |
| TV | On, `{HDMI 1}`; Power; Volume; Volume up; Volume down; Input; Now playing; Nothing playing |
| Soundbar | Power; Volume; Mute; Unmute |
| Garage | Garage door; Position; Slide to open; Close door; Last change `{2:14 PM}`; Opening asks for Face ID. Closing does not. |
| Face ID reason | Open the garage door |
| Camera | Live; Snapshot `{2:31 PM}`; Full screen; Camera offline; Parking motion; Last motion `{12}` min ago; Clear |
| Sensor | Temperature; Humidity; Last 24 hours |
| Motion | Clear; Motion detected; Last motion `{12}` min ago |
| Unavailable | This device isn't responding. Check its power and Wi-Fi. |
| Action failed | Couldn't reach `{device}`. Try again. |

### 6.4 Glow

| Where | Text |
| --- | --- |
| Title | Glow |
| Strip | Lights, `{2}` on; All off; All on |
| Match the TV (optional) | Match the TV; LEDs follow the screen |
| Nothing on | All lights are off |

### 6.5 Moods

| Mood | Description (exact) |
| --- | --- |
| Party | Party LEDs, lights at 60%, soundbar up. |
| Movie | Lights off, LEDs dim purple, TV on. |
| Focus | Cool white at full. LEDs and TV off. |
| Night | Warm lights at 10%. All else off. |
| Away | All off, garage closed, heat to 55°. |

| Where | Text |
| --- | --- |
| Title | Moods |
| Strip | Active mood; None; `{Movie}` (in the mood's color, with its symbol) |
| Active chip | On |
| Applying | Setting `{Movie}` |
| Failed | Couldn't set `{Movie}`. Some devices didn't respond. |
| Away confirm (garage open) | Away will close the garage door. Continue? / Set Away / Cancel |

### 6.6 Climate

| Where | Text |
| --- | --- |
| Title | Climate |
| Strip | Now; Set to; CO |
| Dial | Set to; Heating; Idle; Off; Turn to set |
| Mode | Heat; Off |
| Air section | Air |
| Ring | CO; ppm; Good; Elevated; Danger |
| Stats | Air quality; CO2; Humidity |
| Charts | Temperature, last 24 hours; Humidity, last 24 hours |
| Kidde note (always shown) | The Kidde app and alarm are the official CO alarm. This app shows readings but does not sound an alarm. |
| Elevated note | CO is elevated. Open the garage door and let fresh air in. |
| Danger note | CO is high. Leave the building and call 911. Follow your Kidde alarm. |

### 6.7 Garage accessory

| State | Title | Sub / trailing |
| --- | --- | --- |
| Closed | Closed | Garage door / Slide to open |
| Confirming | Closed | Confirm with Face ID / Face ID |
| Opening | Opening | Garage door / `{42}%` |
| Open | Open | Garage door / Close |
| Closing | Closing | Garage door / `{60}%` |
| Unavailable | Garage door | Unavailable / none |
| Face ID failed | Closed | Face ID didn't match / Slide to open |

### 6.8 Login

| Where | Text |
| --- | --- |
| Greeting (first sign-in) | Welcome |
| Greeting (username remembered) | Welcome, `{username}` |
| Tagline | Your warehouse, live. |
| Card title | Sign in |
| Fields | Hub address; Username; Password |
| Hub placeholder | home.example.com |
| Button | Sign in |
| Show password (VoiceOver) | Show password / Hide password |
| 2FA title | Enter your code |
| 2FA body | Open your authenticator app and enter the 6-digit code for Home Assistant. |
| 2FA buttons | Verify; Back |
| Connecting | Welcome, `{username}`; Loading your warehouse |
| Error: address | Can't reach the hub. Check the address and try again. |
| Error: credentials | Wrong username or password. |
| Error: code | That code didn't work. Try the next one. |
| Error: generic | Something went wrong. Try again. |

### 6.9 Settings

| Where | Text |
| --- | --- |
| Title | Settings |
| Account | `{username}`; Signed in |
| Hub | Hub; Connected; Offline; `{12}` ms; Change hub |
| Dev hub badge | DEBUG |
| Dev hub (debug only) | Dev hub; Use the local test hub instead of the warehouse |
| Reset | Reset device positions |
| Reset confirm | Reset all pins to their default spots? / Reset / Cancel |
| Sign out | Sign out |
| Sign out confirm | Sign out of `{username}`? / Sign out / Cancel |
| Footer | Version `{2.0}` (`{12}`) |

### 6.10 Banners and errors

| Where | Text |
| --- | --- |
| Offline | Hub offline / Showing last known states. / Retry |
| Reconnecting | Reconnecting |
| Back online | Back online |
| CO elevated banner | CO is elevated: `{14}` ppm / Open the garage door and let fresh air in. |
| CO danger banner | CO is high: `{42}` ppm / Leave the building and call 911. |
| Row unavailable | Unavailable |

---

## 7. Accessibility

### 7.1 VoiceOver

| Control | Label | Value | Hint / actions |
| --- | --- | --- | --- |
| Pin | `{device name}` | `{state}` | "Double tap to open." Pins are exposed as a list ordered by zone, then name |
| Cluster pin | `{n}` devices | names joined | "Double tap to zoom in." |
| 3D model | Warehouse model | none | Not a single element; pins are its children. Adjustable action off |
| Recenter | Recenter view | | |
| 2D / 3D | Switch to 2D / Switch to 3D | | Top-down orthographic view; same pins |
| Status cell | Air / Inside / Garage | `{Good}`, `{71 degrees}`, `{Closed}` | "Double tap for details." |
| Device row | `{name}` | `{state}` | Custom action "Turn on" / "Turn off" when it has a toggle |
| Quick toggle | `{name}` | On / Off | |
| Brightness pill | Brightness | `{65} percent` | Adjustable, step 10% |
| Color temp slider | Warmth | `{Warm, 2700 kelvin}` | Adjustable, step 500 K |
| Color wheel | Color | `{nearest swatch name}` | Adjustable cycles swatches |
| Swatch | `{Purple}` | Selected / none | |
| Effect chip | `{Rainbow}` effect | Selected / none | |
| Thermostat dial | Target temperature | `{70 degrees}, {heating}` | Adjustable, step 1° |
| Plus / minus | Raise temperature / Lower temperature | | |
| Mode switch | Thermostat mode | Heat / Off | |
| Air ring | Carbon monoxide | `{0} parts per million, {good}` | |
| Kidde note | read as text | | |
| Sparkline | `{Temperature}`, last 24 hours | "Low {64}, high {72}, now {71}" | Audio graph via `accessibilityChartDescriptor` |
| Mood card | `{Party}` | `{description}`; "Active" when on | "Double tap to set." |
| Garage accessory | Garage door | `{Closed}` / `{Opening, 42 percent}` | Closed: custom action "Open" (runs Face ID). Open: custom action "Close". Slide is not required with VoiceOver |
| Garage slide | Open garage door | | "Double tap to confirm with Face ID." |
| TV power | Power | On / Off | |
| Volume | Volume | `{32}` | Adjustable, step 2 |
| Camera view | Garage camera, live | | "Double tap for full screen." |
| Banner | full text | | Announced with `.announcement` when it appears; CO danger uses high priority |
| Login greeting | Welcome / Welcome, `{username}` | | Header trait |
| Login fields | Hub address / Username / Password | | Errors read after the field label |
| Code field | Two-factor code | `{n} of 6 digits` | One element, not six |
| Profile | Account and settings | | |
| Close (cards) | Close | | Also `accessibilityAction(.escape)` |

### 7.2 Dynamic Type

- Supported through AX3; AX4 and AX5 clamp at AX3 for `valueHero` and `valueLarge` only.
- Sheet `peek` grows to fit its content; `half` stays 45% and content scrolls.
- StatusStrip: 3 cells in a row up to xLarge; 2 + 1 from xxLarge.
- DeviceRow: height grows; state wraps to 2 lines from xxLarge; trailing control moves under the text from AX1.
- MoodCard: description unlimited lines from AX1; card height grows.
- GarageAccessory: from AX1 the sub text hides and the slide becomes a "Open" button (Face ID still required).
- Pins and tab bar use fixed sizes; tab bar labels follow system behavior. Large Content Viewer on pins, tab items and accessory.

### 7.3 Reduce Motion

See 4.2. Read `accessibilityReduceMotion` in SwiftUI and the same flag in the 3D layer.

### 7.4 Contrast and color

- Text on glass is measured against the darkest likely backdrop (`canvas`) and against a lit LED area (`#A259FF` at 40% under glass). `textPrimary` and `textSecondary` pass 4.5:1 on both; `textTertiary` is only for non-essential text.
- `accent` lightness is fixed (L 0.68) so accent text on `canvas` stays at least 4.5:1 whatever color it follows.
- State colors never carry meaning alone: CO level always shows the word (Good, Elevated, Danger); garage always shows the state text; pins alert with ring plus color.
- `good`, `warn`, `danger` differ in lightness as well as hue.
- Increase Contrast: glass edges get `strokeStrong`, `textSecondary` becomes `#C3C9DA`, separators double to 1 pt.
- Reduce Transparency: glass becomes `canvasRaised` (see 1.5).
- Bold Text respected in every style.

---

## 8. Open points for Round 2

- Device positions in the model are placeholders until the 3D session measures the real space; pins read positions from config, so "Reset device positions" restores config values.
- "Match the TV" in Glow depends on whether the TV exposes picture colors to Home Assistant; ship hidden if not.
- Garage has no stop control in this round. If the door reports `stop` support, add a "Stop" button in the moving states.
- The mockups still show the old "HomeDT" wordmark on Login and the footer; this file wins. Round 2 builds the greeting and naming rule above.
- Bridge 1.2 (Round 2 lead): the app sends `viewport` insets for motion 3 and card framing, `prefs.reduceMotion` for 7.3, and `status` for the offline look; the twin sends `shown` so the app can hold a native loading state until the first frame.

---

## 9. Play, previews and easter eggs (Round 3)

Added after Aayush tried the Round 2 build. Goal: the model feels like a premium toy you want to touch, and the sheet and the model feel like one surface. Everything here follows Reduce Motion (simplified versions noted) and **never changes a real device**: play and easter eggs are visual only.

### 9.1 Model on top

- The model always lives in the band above the sheet (bridge `viewport`). The app launches at `peek`, so the warehouse sits in the upper two thirds of the screen, never behind glass.
- Cars park nose out, facing the garage door.

### 9.2 Sheet drives zoom

- While the sheet is dragged, the app sends `viewport` with `interactive: true` every frame. The model rescales and recenters with the sheet top 1:1, so dragging up shrinks the model into the top band and dragging down grows it.
- Pulling below `peek` (rubber band) zooms the model in up to 1.15x around its center, like pulling a photo.
- On release the sheet snaps (motion 2) and the model settles with spring (0.6, 0.9) (motion 3).
- Reduce Motion: the model follows the drag but settles with (0.3, 1.0), no overshoot.

### 9.3 Play gestures

In the band above the sheet, on empty model space (pins and the sheet keep their own touches):

| Gesture | Result | Feel |
| --- | --- | --- |
| One-finger drag, `dragMode` pan (default) | Pan across the floor: the floor point under the finger sticks to it. Also in the 2D view | Momentum after release, decays over about 0.6 s; soft resistance at the edges, springs back |
| One-finger drag, `dragMode` orbit | Turn (azimuth) and tilt (elevation 20 to 70 degrees). Turns around the building from a default framing, around the middle of the visible band after a pan or zoom | Momentum; light haptic every 90 degrees; rubber band at the ends |
| Pinch | Zoom toward the point between the fingers, 2.5 m to the diorama threshold (9.6) | Momentum; rubber band past the limits; rigid haptic once at each limit |
| Two-finger twist | Turn around the point between the fingers | Momentum; light haptic every 90 degrees |
| Two fingers sideways | Pan | As one-finger pan |
| Two fingers up or down together | Tilt, elevation 20 to 70 degrees. Nothing else moves until the fingers lift. In the 2D view: pan, no tilt | Momentum; rubber band at the ends |
| Double tap on a zone | Frame that zone (0.9 s camera curve) | light haptic |
| Double tap on empty floor | Back to the tab's default framing | light haptic |

- The app picks the one-finger drag with `dragMode`; two-finger gestures work the same in both modes.
- Pan bounds: the point in the middle of the visible band stays within a meter of the building. Zoomed out, the range shrinks to 60%, so the building never leaves the screen.
- Tilt starts only when both fingers move the same way, up or down, by a similar amount with their distance unchanged (about 6 pt). A pinch, twist or sideways move rules it out until the fingers lift.
- Mouse (desktop preview): left drag follows `dragMode`, right drag or shift+drag does the other one, the wheel zooms toward the cursor.
- Recenter (floating button) shows only while the twin reports `cameraMoved: true`, fading in and out over 0.2 s.
- Parallax: while the app is active and Reduce Motion is off, the camera shifts up to ±2 degrees with the phone's tilt (`tilt`), eased over 0.3 s. It never moves anchors more than 6 pt, so pins stay put.

### 9.4 Tabs move the camera

Each tab glides the camera (0.9 s, cubic-bezier(0.32, 0.72, 0, 1)) at the same time as its look from 5.2:

| Tab | Camera |
| --- | --- |
| Devices | Overview (whole building) |
| Glow | Man cave: couch, TV stand strip and string lights fill the band |
| Moods | Overview pulled back 10%, slow drift of ±8 degrees azimuth on a 12 s loop |
| Climate | Thermostat and air monitor area, with enough floor to show the haze |

If the user moved the camera on a tab, switching away and back returns to that tab's default.

### 9.5 Live previews

While a control is being dragged, the model shows the result before Home Assistant confirms it (`preview`), then hands over to the real state.

| Control | Preview in the model |
| --- | --- |
| Garage slide (accessory or card) | Door lifts up to 15% following the knob; light from outside leaks under it. Release short: door drops back with a small bounce. Past the threshold and confirmed: the real position takes over |
| Brightness pill | Light intensity follows the finger (no 150 ms throttle in the model) |
| Color wheel, swatches | Strip color follows the thumb; the sweep (motion 17) plays on release |
| Warmth slider | Color temperature follows the thumb |
| Thermostat dial | Heater glow and, in Climate, the shimmer strength follow the target |
| TV and soundbar volume | Soundbar line pulses at the new level |

If the call fails, the preview clears and the model returns to the last real state with motion 13's timing.

### 9.6 Easter eggs

None of these appear in any menu. All are visual only, all respect Reduce Motion, and each sends `egg` when it starts and ends.

| Egg | Trigger | What happens | Haptic | Reduce Motion |
| --- | --- | --- | --- | --- |
| **Car rev** (`car_rev`) | Tap the same car 3 times within 1.2 s | Headlights flash twice, the body squats 2 degrees and rebounds on a spring, taillights glow, a puff of exhaust at the rear. Each car has a flavor: Revuelto adds an orange flame flicker, the Taycan is silent with a blue light sweep along its light bar, the BMWs get a double flash. 3 s cooldown per car | `heavy` x3, 90 ms apart (Taycan: `soft` x2) | Lights flash only |
| **Comfy couch** (`comfy_couch`) | Long press 0.6 s on the couch | Cushions bounce one after another (60 ms stagger, spring (0.35, 0.5)), string lights twinkle in a wave, plants wiggle, a few warm sparkles drift up | `soft` | String lights twinkle only |
| **Shake for party** (`party`) | Shake the phone | A disco ball lowers from the ceiling over the man cave (1.2 s), spins and throws moving light spots across walls, floor and car paint; model lights and the strip run a rainbow chase for 8 s; the ball rises. Shake again to end early | `success` on start | Ball appears and disappears with a fade; spots don't move |
| **Toy diorama** (`diorama`) | Pinch out past the overview and hold for 0.5 s | The building lifts off the canvas like a toy: a soft contact shadow appears under it, the background gets a subtle tilt-shift blur, and the model floats and tilts up to ±8 degrees with the phone (`want` tilt). Tap anywhere or pinch in to drop it back with a bounce | `light` on lift, `rigid` on landing | Lifts without float or tilt |

### 9.7 Premium motion pass

- Every camera move eases in and out (no linear starts); flights add a slight overshoot-free settle.
- Lights never pop: on/off ramps from motion 12 apply to bloom and floor pools too.
- The login hand-off (motion 41) becomes one continuous shot: the camera starts high and wide behind the glass card and dollies down into the Devices framing as the card fades.
- Pins appear with a staggered pop (30 ms apart, spring (0.35, 0.6)) the first time the model shows, and whenever the tab's pin set changes.
- Sheet glass picks up a faint tint of the dominant light color in the model (accent at 6%) so the menu feels lit by the room.

---

## 10. Garage safety (Round 4)

Aayush's rule: **the garage opens only when you're at the warehouse.** Closing always works from anywhere. Opening from far away is an emergency action with extra steps. Each layer below is enforced on its own, so one failure doesn't open the door.

### 10.1 Layers

| # | Layer | Where | Rule |
| --- | --- | --- | --- |
| 1 | Near only | App | Open works only with a fresh GPS fix (taken in the last 30 s, accuracy 100 m or better) inside the warehouse zone. The app decides **before** you touch the slide (10.6), so opening never waits on location. The zone (center and radius, default 150 m) is read from Home Assistant's `zone.warehouse`; it is never stored in git or in the app bundle |
| 2 | Hub check | Home Assistant | The app never calls `cover.open_cover`. It calls `script.homedt_garage_open` with its fix. The script opens only if the fix is inside `zone.warehouse` and the caller's phone tracker (this app's own registration with Home Assistant) hasn't reported a spot more than 1 km away in the last 10 minutes |
| 3 | Face ID | App | Every open, near or remote |
| 4 | Locked door to the hub | Network | No open router ports. Remote access only through a Cloudflare tunnel; Cloudflare Access lets through only requests carrying the app's service token (stored in the Keychain at sign-in, never in git). Home Assistant has two-factor on every account and bans an IP after 5 failed logins |
| 5 | Watchdog | Home Assistant | If the door opens without a fresh approval from layer 2 (wall button, another app or anything else), or stays open while nobody's phone is in the zone, both phones get an alert with a Close action |

### 10.2 Remote open (emergency)

- Off the zone, the accessory and the garage card show **Get closer to open** instead of the slide. A small **Remote open** button sits under it.
- Remote open asks for Face ID, then shows a sheet: what will happen, a field where you type `OPEN`, and the button **Open remotely**.
- It calls `script.homedt_garage_remote_open`. Home Assistant notifies every phone ("Garage opened remotely by {name}", the person's display name), and closes the door again after 5 minutes unless someone in the zone taps **Keep open**. A 30 s warning notification comes before the auto-close.
- Remote open is logged in Home Assistant's logbook with the person's name.

### 10.3 Location

- This app is the only app on the phone. No Home Assistant companion app.
- At sign-in the app registers itself with Home Assistant as a mobile device (Home Assistant's `mobile_app` API), which gives each phone a tracker and a notify service.
- **Location:** a fresh fix at the moment you open (when in use). With **Always** permission, the app also watches one region, the warehouse zone, and reports only arriving and leaving. No continuous tracking, no location history in the app.
- **Push notifications:** the app registers for Apple push (needs the paid Apple developer account) and gives Home Assistant its push token. A small push relay on the hub holds the Apple key and delivers the alerts. Notification actions (Close, Keep open) run in the app without opening it.
- If location permission is off: the slide is replaced by **Turn on location to open**, which opens Settings. Without Always permission everything still works; the watchdog just can't tell whether anyone is in the zone, so it alerts on every open.

### 10.4 Copy

| Where | Text |
| --- | --- |
| Accessory, away | Garage door / Get closer to open |
| Accessory, checking (rare: no fix yet) | Finding you |
| Away button | Remote open |
| Remote sheet title | Open from here? |
| Remote sheet body | You're not at the warehouse. The door will open, everyone gets a notification, and it closes again in 5 minutes unless someone there keeps it open. |
| Remote field | Type OPEN to confirm |
| Remote button | Open remotely |
| Hub refused | The hub couldn't confirm you're at the warehouse. Try again closer to the door. |
| No permission | Turn on location to open |
| Notification, remote | Garage opened remotely by {name} (the person's Home Assistant display name) |
| Notification, warning | Garage closes in 30 seconds / Keep open |
| Notification, watchdog | Garage opened and nobody is there / Close |
| Notification, other source | Garage opened from the wall button or another app |

### 10.5 Motion

| Animation | Trigger | Detail |
| --- | --- | --- |
| Checking (rare) | Slide released past 85% with no fresh fix | Knob holds at the end with a small spinner while a fix arrives (2 s max), then Face ID. Normally skipped |
| Away state | Fix outside the zone | Slide cross-fades to the away text over 0.25 s; warning haptic once |
| Remote sheet | Remote open tapped | Standard sheet with spring (0.42, 0.86); the field shakes on a wrong word |
| Auto-close countdown | Remote open running | Accessory shows a 5:00 countdown ring in `warn` |

### 10.6 Fast open: decide before the tap

The garage must feel instant. Location is settled before the button is ever touched:

- **App open:** location updates run while the app is in the foreground (best accuracy, 10 m distance filter), so there is always a fix less than 30 s old. The accessory already shows the slide (near) or the away state (far) the moment the app appears.
- **Launch:** if the warehouse region monitor says you're inside, the slide shows at once, before the first fix arrives.
- **Slide starts:** if the cached fix is older than 20 s, a refresh starts while your finger is still moving, so it's ready on release.
- **Release:** Face ID, then one call to `script.homedt_garage_open` with the cached fix. The hub script checks with templates only (no waits) and opens.
- **Budget:** release to the door command reaching Home Assistant in **1.5 s or less** on the phone, Face ID included; the hub script in **100 ms or less**.
- Location updates stop when the app goes to the background (only the region monitor stays).

---

## 11. People and avatars (Round 6)

The warehouse is Sid's, and he and Aayush are both admins. Each has their own Home Assistant account (Sid's username is `sid`) and an avatar that lives in the 3D model. The people, their spots and activities are in `contracts/people.json`; the app and the twin talk about them with bridge 1.4.

### 11.1 Look

- **Toy brick figures:** our own take on a building-toy figure: blocky cylinder head with a printed face (eyes, smile, glasses and beard printed on), squared torso with printed clothes, simple claw hands, block legs that swing from the hips, glossy plastic look. Inspired by, not a copy of, any brand: own proportions, no logos or brand text. Clean and charming at phone size. (Sims-like bodies and storybook figures were tried on 2026-12-02 and dropped.)
- **Aayush:** wavy dark hair swept up, thick dark glasses, short beard, grey quarter-zip over a white tee, dark trousers, silver watch, and his laptop covered in colourful stickers.
- **Sid:** curly dark hair, slim, black zip jacket over a dark maroon shirt, dark jeans, thin silver chain. A work variant for car jobs: sleeves pushed up, a shop rag in the back pocket, a wrench.
- Reference photos stay on the Mac in a gitignored folder and are never committed or shipped.
- **Marker:** a small soft disc on the floor under each avatar in their marker color (Aayush `#A259FF`, Sid `#5AC8FA`), and a name tag that appears when the avatar is selected.
- **Emote bubble:** a small rounded bubble above the head with one SF Symbol-like glyph for the current activity (laptop, gamecontroller, wrench, tv, music.note, zzz, heart when both are together). Fades in for 3 s on every activity change, then stays as a small dot.

### 11.2 Presence

- **At the warehouse** (person entity state is the warehouse zone): the avatar is full color and active.
- **Away:** the avatar sits **faded** (40% opacity, desaturated) at their home spot (Aayush the couch corner, Sid the workbench desk) with an "Away" bubble. No activities.
- **Arriving:** the avatar fades up at the garage door, waves, and walks to their first activity. **Leaving:** waves at the door and fades to their home spot as away.
- **Ghost mode** (per person, in Settings): the avatar shows as away to everyone, whatever the location.
- Only "here or not" is shared, never a location.

### 11.3 Activities (the brain)

Each present avatar picks an activity from `people.json` about every 4 to 10 minutes, or when something changes. Inputs: who is here, their override, devices, moods, time.

| Situation | Behavior |
| --- | --- |
| Override set (long-press) | Stays on that activity until changed or they leave |
| PS5 on (`media_player.ps5` not off) | Whoever is here plays on the couch; the bubble shows the game title when known; both together if both are here |
| TV on, PS5 off | Watching TV on the couch |
| Party mood | Dancing |
| Garage opens | Whoever is nearest walks toward the door and waves |
| After 1 AM local time | Napping on the couch |
| Otherwise, Aayush | Mostly coding on the couch with the sticker laptop; sometimes working at the desk; chilling |
| Otherwise, Sid | Mostly fixing a car (a random bay, under it on a creeper or at a wheel), at the parts bench, being handy (walking to a light or the door with a tool), chilling, gaming |
| Both here | Higher chance of doing things together: both on the couch, gaming together, one fixing a car while the other watches |

Walking uses a simple path graph between spots, at a relaxed pace, around cars and furniture.

### 11.4 Animations

Idle (with small weight shifts), walk, sit, type on laptop, gamepad, watch (lean back), creeper under a car, wrench at a wheel, sort parts at the bench, carry a tool, wave, dance, nap, chat gesture. Smooth blends between them. Reduce Motion: no walking (fade between spots), idle loops kept subtle.

### 11.5 In the app

- **Here now strip** at the top of the Devices sheet (and on the peek strip when someone is here): small round avatar faces with a green dot when present, faded when away.
- **Tap an avatar** (in 3D or in the strip): a person card with their face, name, status ("Fixing the M5 · here since 2:14 PM" or "Away"), and, on your own card, the activity picker.
- **Long-press your own avatar:** the activity picker (Automatic, Coding, Working, Gaming, Watching TV, Fixing car, Chilling); it writes the person's `activity_entity` so both phones agree. You can't set someone else's.
- **Settings:** Ghost mode toggle for yourself.
- Copy: "Here now", "Away", "Automatic", "Ghost mode", "Only you can change what you're doing."

### 11.6 Other updates in this round

- **Layout:** both BMWs move about 1 m back from the door. A tool cabinet, the parts table turned desk and a second tool cabinet line the right wall behind the Lamborghini, the last one against the back wall. A PS5 sits on the TV stand.
- **PS5** as a device (`ps5`, kind `game_console`): a row and a read-only card (On / Off, the game playing).
- **App icon:** see the ios-people brief.
- **Place devices:** Settings gets Place devices (edit mode) so pins can be moved to where devices really are.
