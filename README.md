# Speedball 2 player

A web page that plays the Amiga version of Speedball 2: Brutal Deluxe on iPhone and iPad, full screen, with touch controls.

**The game is not included.** Choose your own disk (`.adf`, or a `.zip` that holds one). It stays on your device.

## Graphics

| Mode | Picture | Motion |
|---|---|---|
| Classic | the Amiga's pixels and colours | 25 redraws a second, as made |
| HD | edges smoothed at 4 times the size (xBR) | up to 60 a second |
| Enhanced | HD with richer colours, floodlights, shadows and glow | up to 60 a second |

`motion.js` makes the pictures between the game's own. The game works out positions two redraws before it shows them, so the places it uses are the game's own, and there is no added delay. Tried with the versions marked `cr CSL`, `cr DC` and `cr`.

`help.js` is Ball help: in a match it reads where the ball is and picks the one of the game's eight directions, next to the thumb's, that reaches it. In your own half it heads for where an opponent can be cut off from your goal, and as Fire is pressed it turns a throw towards a team mate or the goal if one is right beside the thumb's direction. It can also run to the ball while the thumb is off the stick. Set it under Pause.

## Run it locally

    python3 -m http.server 8000

## Licences

- `ejs/`: [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) 4.2.3, GPL-3.0
- `core/`: [PUAE](https://github.com/EmulatorJS/libretro-uae), GPL-2.0, rebuilt as described in [amiga-pocket-player](https://github.com/asifsatt/amiga-pocket-player)
- `screen.js`: from [xenon2-ios-web](https://github.com/asifsatt/xenon2-ios-web), GPL-3.0
- Everything else: GPL-3.0

Speedball 2 belongs to its owners. This project is not connected with them.
