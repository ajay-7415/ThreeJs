# CYBERDRIVE 2099

A 3D arcade racing game for the browser, built with Three.js. You race through a neon city, dodge
traffic, jump gaps in the road and fight bosses. Its shapes, textures, music and sounds are made by
code, so the repository contains no models or audio files.

![A Grand Prix in Neo-Tokyo, with rivals ahead on a wet neon road](docs/images/grand-prix.png)

[![CI](https://github.com/ajay-7415/ThreeJs/actions/workflows/ci.yml/badge.svg)](https://github.com/ajay-7415/ThreeJs/actions/workflows/ci.yml)

## What you can play

| Mode | What it is |
|---|---|
| Grand Prix | 12 cars, 3 laps, championship points |
| Sector Overdrive (endless) | One long road that gets harder, with bosses on the way |
| Boss Gauntlet | Four bosses, one after another |
| Time Trial | You against the clock and a ghost of an earlier run |

There are 8 circuits, each with its own colours, sky and weather, 8 cars and 6 weapons. Some of them
have to be unlocked. There is also a career with licence tests and sponsors, a garage with upgrades,
and a track editor.

| | |
|---|---|
| ![Crimson Forge, a circuit in orange light](docs/images/crimson-forge.png) | ![Jumping a gap in the road in Time Trial](docs/images/gap-jump.png) |
| Crimson Forge | Jumping a gap |

![The main menu with the car on display](docs/images/garage.png)

## Run it

You need Node.js 24 and a browser with WebGL2.

```bash
git clone https://github.com/ajay-7415/ThreeJs.git
cd ThreeJs
npm install
npm run dev        # http://localhost:5173
```

The leaderboard is optional and runs on your own machine: `npm run server`
([how it works](server/README.md)).

## Put it online

`npm run build` writes a static website to `dist/`. It works on any web host, also in a sub-folder.
Without a leaderboard server the game sends no times anywhere and keeps them in the player's browser.

For GitHub Pages, choose **GitHub Actions** as the source under Settings > Pages. Then start the
workflow **Deploy to GitHub Pages** by hand on the Actions page.

The server in this repository only answers pages on your own machine, so it cannot serve a public
site as it is. For another server, set `VITE_LEADERBOARD_URL` to its full `https://` address when
building; the page's security policy then allows that address too.

## Controls

The most important keys can be changed in the settings. The car jumps gaps in the road by itself if it
is fast enough; switch **Auto jump** off to do it yourself.

| Action | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Steer | `A` / `D` or arrows, or the mouse | Left stick | Touch zones |
| Boost | `Space` or `W` | `A` / right trigger | `BOOST` |
| Brake and drift | `Shift` or `S` | Left trigger | |
| Dodge | `Z` while steering | `B` | `DODGE` |
| Jump | `V` | Left bumper | `JUMP` |
| Fire | `X` or left click | Right bumper / `X` | `FIRE` |
| Second weapon / parry | `Q` / `F` | | |
| Choose main weapon / next second weapon | `1` `2` `3` / `4` | | |
| EMP | `E` or right click | `Y` | `EMP` |
| Restart | Hold `Backspace` | Hold `Back` | Pause menu |
| Pause | `Esc` | `Start` | Pause icon |
| Photo mode | `P` | | |

The menus also work with a gamepad: the D-pad or left stick moves, `A` selects and `B` goes back.

## How it works

```mermaid
flowchart LR
  Input[Keyboard, gamepad, touch] --> Step[Fixed steps, 60 per second]
  Step --> Physics[Car physics and race rules]
  Physics --> Draw[Three.js drawing]
  Step --> Tape[Recording of the inputs]
  Tape --> Server[Leaderboard server]
  Server --> Again[Drives the same race again]
  Again --> Board[Stores the time it measured]
```

**The same inputs always give the same race.** Physics runs in fixed steps of 1/60 second, whatever
the screen's frame rate is. A race can therefore be saved as its inputs alone, and a ghost is simply
that recording driven again.

**The leaderboard does not trust the player's time.** The browser sends the recorded inputs. The
server drives them again with the same physics code and stores the time that it measured itself. It
also refuses recordings that are mostly a copy of someone else's run.

**Smooth drawing.** Repeated objects are drawn in batches, objects are reused instead of created
during a race, and a lint rule guards the code that runs every frame. If frames take too long, the
game lowers the picture quality in four steps. All shaders are prepared behind the loading screen,
because preparing them during a race made it stop for a moment.

**The biggest slowdown was not in the 3D scene.** One CSS blend mode on an invisible full-screen
element made the browser mix the whole page again for every frame. Without it, the same race went
from about 30 to 42 frames per second. A simpler race display brought most of the rest.

### Where to look

| Topic | File |
|---|---|
| The race without any graphics, used by game and server | `shared/simCore.js` |
| Recorded inputs | `shared/inputTape.js` |
| Checking a submitted run | `server/replayVerifier.js` |
| Recognising copied runs | `server/tapeCopy.js` |
| Car physics | `src/systems/vehiclePhysics.js` |
| When a jump clears a gap, and the automatic jump | `src/systems/jumpReach.js`, `src/systems/autoJump.js` |
| City, sky and road | `src/track/` |
| Car bodies | `src/entities/vehicles/` |
| Preparing shaders before the race | `src/graphics/shaderPrewarm.js` |
| Picture quality levels | `src/graphics/quality.js` |
| Generated music and sounds | `src/audio/` |

## Tests

```bash
npm run ci         # lint, type check, tests, build and size limit
npm run e2e        # plays the game in a real browser
```

1,110 tests pass (December 2026). GitHub runs lint, the type check, the tests, a dependency audit and
the build on every push to `main`. The browser tests run locally only.

## Measured

| What | Result | How |
|---|---|---|
| JavaScript download | 337 KB compressed | Production build |
| Frame rate | about 60 per second | Short scripted races in Neo-Tokyo and Crimson Forge, 1280 × 720, high quality, on a laptop with Intel UHD graphics. It drops when other programs are busy |

The frame rate depends on your graphics hardware. I have no measurements from phones or gaming PCs.

## Known limits

- The leaderboard server is meant for local use. It has no accounts, so it cannot tell whether a
  person or a program pressed the keys, or which upgrades a player really owns.
- A copied run that was rewritten heavily can still get through.
- Guns and missiles hit traffic, drones and bosses, but not the rival racers. Mines do hit rivals.
- Boss Gauntlet is very hard: four bosses without a shield repair.
- Phone layouts were tested in a desktop browser at phone sizes, not on real phones.

## License

[MIT](LICENSE)
