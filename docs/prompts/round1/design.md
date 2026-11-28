# Brief: design (Round 1)

Paste this whole file into a new chat in the HomeDT Claude project. You can't see the repo; everything you need is here and in the "HomeDT v2: Redesign plan and session prompts" doc in the project.

## Context

HomeDT is a private iPhone app for one warehouse, used by two people. It controls every smart device through a Home Assistant hub and shows them in a live 3D model of the space. The current app is plain stock SwiftUI and the owner hates it. Your job is the visual and interaction design that the iOS and 3D sessions will build in Round 2. Nobody codes the redesign until your mockups and spec exist, so be specific: sizes, colors, springs, states.

## The space

A long rectangle (placeholder 12 m wide, 18 m deep, 5 m ceiling). Front wall at the bottom of a top-down view, with a roll-up garage door on its left part. Man cave in the front right corner: velvet U couch opening toward the garage door, TV and soundbar on the garage side, a PS5, a speaker on a stand, purple LED strip under the TV stand. Bathroom in the back left corner. Four cars: BMW M5 (white, red calipers) by the garage door, BMW X5 behind it, Porsche Taycan behind the man cave, Lamborghini Revuelto in the back right.

## Devices and what each shows or does

| Device | Kind | Shows | Controls |
| --- | --- | --- | --- |
| TV stand LEDs | LED strip | on/off, color, brightness, effect | toggle, color, brightness, effect picker |
| Man cave light | light | on/off, color temp, brightness | toggle, brightness, warm to cool |
| Parking lights (2) | light | on/off, brightness | toggle, brightness |
| TV | media | on/off, input, what's playing | power, volume |
| Soundbar | media | on/off, volume | power, volume |
| Garage door | cover | closed, opening, open, closing, position % | open (Face ID), close |
| Thermostat (Vine) | climate | current temp, target temp, heating or idle | target temp, mode heat/off |
| Kidde monitor | air | CO ppm, air quality score, CO2 ppm, humidity | none (display only) |
| Temp sensor (TV stand) | sensor | temperature, humidity | none |
| Garage camera | camera | live view or snapshot | open full screen |
| Parking motion | motion | clear or detected, last seen | none |

CO levels: under 9 ppm good (green), 9 to 29 elevated (amber), 30+ danger (red). The Kidde app stays the official alarm; HomeDT says so in the CO card in plain words.

## Layout: Find My, for a building

- The 3D warehouse fills the whole screen behind everything, always. Think Find My's map, but it's a dark, softly lit 3D model.
- Glass pins float above each device in the model (round, SF Symbol inside). States: idle, active (soft pulse ring in the device's color), selected (larger, label shown), alert (amber or red pulse).
- A draggable Liquid Glass sheet sits over the model with three heights: **peek** (about 120 pt: a status strip with air quality, temperature, garage state), **half** (about 45% of the screen), **full** (below the status bar, model still visible as a sliver at the top).
- A tab bar under the sheet switches what the sheet shows: **Devices**, **Glow**, **Moods**, **Climate**. The model reacts to the active tab (see Motion).
- **Garage** is a bottom accessory above the tab bar on every tab: door icon, state text, slide to open, tap to close.
- A profile button in the sheet header opens Settings and the account.

## Screens and states to mock (iPhone 17 Pro, dark)

1. **Devices** at peek, half and full. Half shows rows grouped by zone (Man cave, Parking, Whole warehouse): icon, name, live state, quick toggle where it makes sense. Full adds a search field.
2. **Device card**, opened from a row or a pin, for: LED strip (big color wheel or swatches, brightness pill, effect chips), thermostat (dial), TV/soundbar (power, volume), garage (big slide control, position), camera (live view).
3. **Glow**: every light and strip by zone; all-off and all-on; a scene-like "match the TV" toggle is optional.
4. **Moods**: Party, Movie, Focus, Night, Away as big cards with their own color and a one-line description of what they do. Active mood state.
5. **Climate**: thermostat dial (detents every 1 degree), CO and air ring with the three levels, humidity and temperature history (24 h sparkline), plain-language CO safety note.
6. **Garage accessory**: closed, opening (progress), open, closing, and a Face ID prompt moment.
7. **Pins** in all four states over the 3D view.
8. **Login**: hub address, username, password, two-factor code step, error state, connecting state.
9. **Settings**: account, hub address and connection state, Dev hub toggle (debug only), reset device positions, sign out.
10. **Empty and error states**: hub offline banner, device unavailable row.

Use a dark warehouse render as the background in mockups (a moody 3D interior is fine; it gets replaced by the real model).

## Visual direction

- Native iOS 26+ Liquid Glass for the sheet, tab bar, accessory, pins and floating buttons.
- Dark canvas, deep blue-black, not pure black. Accent color follows the dominant light color in the warehouse (default: the purple of the LED strip).
- SF Pro for text, SF Pro Rounded for numbers, SF Symbols for icons.
- Big, confident type for live values (temperature, CO, brightness).
- No stock Settings-style forms anywhere, including Login and Settings.
- Copy is short and plain. No em dashes.

## Motion to specify

Every animation needs: trigger, what moves, spring (response in seconds, damping fraction), duration if not a spring, haptic (none, light, medium, rigid, success, warning).

At minimum: sheet drag and snap between heights; tab switch (sheet content cross-fade plus model emphasis change); pin tap to card (shared-element morph) while the camera flies to the device; toggle on/off; brightness pill fill; color change ripple; mood card tap (color wave across the model and the screen); garage slide to open and the door state animation; thermostat dial detents; CO level change; hub reconnect banner; Reduce Motion fallbacks.

What the 3D model does per tab: Devices (normal, pins visible), Glow (everything dims except lights and strips), Moods (mood colors play), Climate (heat shimmer and air haze on the floor, pins only on climate devices).

## Deliverables

1. Mockups in Claude Design covering every screen and state above.
2. The full text of `docs/design.md` for Aayush to commit, structured as:
   - Tokens: colors (name, hex, usage), type scale (style, size, weight, design), spacing scale, radii, glass variants.
   - Layout: sheet heights, safe areas, pin size and hit area, card sizes.
   - Components: one section each (Pin, StatusStrip, DeviceRow, DeviceCard variants, BrightnessPill, ColorPicker, ThermostatDial, AirRing, MoodCard, GarageAccessory, Banner, buttons), each with sizes, states and which tokens it uses.
   - Motion table: as above, one row per animation.
   - 3D model behavior: per tab and per action.
   - Copy: every label, button and message, final wording.
   - Accessibility: VoiceOver labels for each control, Dynamic Type behavior, Reduce Motion behavior, contrast notes.

## Done when

- [ ] Every screen and state in the list has a mockup.
- [ ] Every component in the mockups has a section in design.md with numbers.
- [ ] Every animation in the mockups is in the motion table with spring values and haptic.
- [ ] Copy section covers every visible string; no em dashes.
- [ ] The CO card says the Kidde app is the official alarm.

When done, give Aayush the mockup link and the design.md text in one message.
