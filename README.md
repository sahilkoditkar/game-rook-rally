# Rook Rally

A 3D rally time trial for the browser, on phones and laptops. It is plain
JavaScript with [three.js](https://threejs.org). There are no image, model or
sound files: every road, car, tree, note and noise is made by code when the
game runs. The only bundled extras are three.js and one typeface.

## Play

```bash
npm start
```

Then open <http://localhost:8080>. There is nothing to install or build. The
game is made of ES modules, so it needs a web server (any will do) rather than
opening `index.html` straight from disk.

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Steer | A D or ← → | Left stick | Left pad, slide |
| Throttle | W or ↑ | Right trigger | Held for you, or Gas |
| Brake, reverse | S or ↓ | Left trigger | Brake |
| Handbrake | Space | A | Drift |
| Reset (+2 s) | R | Y | Reset |
| Camera | C | | Settings |

**Stage** is one road against the clock: about a minute for the first in each
region, three to four for the others. The **rally** under each region's stages
is all three on one clock. **Drift** is the same 15 stages scored on sliding,
with medals of its own. **Multiplayer** is two drivers on a split screen,
racing one stage or a whole rally, or drifting: W A S D and Space against the
arrow keys and right Shift, or half a phone each. In a rally duel the lowest
combined time wins, and a car not home 30 seconds after the first is given a
time at least 30 seconds behind it. Playing online is not built yet, and the
menu says so.

A gate counts if any part of the car passes between its posts. A missed gate
costs 5 seconds and a reset costs 2.

In Drift, a slide pays for every new metre of road, more at a bigger angle and
a higher speed. Start another within 4 seconds and it counts double, then
triple, up to five times. Straighten up for longer and the chain is banked.
Crash, leave the road or reset and it is lost. Finishing inside the time limit
adds 50 points a second.

## How it fits together

| File | What it does |
|---|---|
| `js/main.js` | Screens, main loop, fixed 120 Hz physics, drawing |
| `js/track.js` | The 15 stages, road shapes, hills, jumps, gates |
| `js/car.js` | How the Rook drives, tuning levels, the autopilot |
| `js/rules.js` | Clock, gates, penalties, the off-course watchdog |
| `js/drift.js` | Drift points, chains, the time bonus and medal scores |
| `js/notes.js` | Pace notes, read from the shape of the road |
| `js/progress.js`, `js/economy.js` | Par, medals, saving, credits, garage |
| `js/board.js` | The shared leaderboard: times, drift scores and rallies |
| `js/rally.js` | Three stages on one clock, and who is ahead in a rally duel |
| `js/ghost.js` | Recording and replaying your best run |
| `js/assist.js`, `js/tutorial.js` | Auto accelerate, first-race tips |
| `js/scenery.js`, `js/props.js`, `js/shapes.js` | Turns a stage into land, road, sea and roadside things |
| `js/materials.js`, `js/foliage.js`, `js/sky.js` | What it is made of: ground painted on the graphics chip, trees and grass, clouds and mountains |
| `js/carmodel.js`, `js/effects.js` | The car, its crew, paint and dirt; dust, tyre marks, snow and embers |
| `js/gfx.js`, `js/post.js` | How it is lit and filmed: one sun, fog, glow, corner shading, motion blur, film colour |
| `js/audio.js` | Everything you hear, music included |
| `js/input.js`, `js/hud.js`, `js/ui.js`, `js/camera.js`, `js/quality.js` | Controls, screens, cameras, automatic graphics level |

Par times are not typed in anywhere. The autopilot drives each stage in the
standard car when it is first opened, and medals are set from its time. The
physics must therefore stay deterministic: use `makeRng`, never `Math.random`,
in anything that can change a time, and leave tuning level 0 at exactly 1.
Drift medal scores are worked out from the shape of the road and par, in
`driftTargets`. If you change a stage's road, raise its `road` number in `js/track.js`, so that
old times and ghosts are not compared with the new one.

The graphics have four levels, set out in `js/quality.js`. On Automatic the
game starts at High (Medium on phones), steps down when frames take too long
and tries again when there is room. `js/gfx.js` rewrites parts of three.js's
own shaders by name, so check it first after updating three.js.

## Working on it

```bash
npm test
```

```bash
npm run stages
```

The first checks that every stage can be driven cleanly, along with the rules,
ghosts, notes and garage. The second prints each stage's length, par, corners
and jump distances, which is the quickest way to see what a change did.

```bash
npm run drift
```

This sends four drivers down every stage and prints what each scores against
the medals: one who races and never slides, a beginner, and two who hold
slides. Use it when changing the scoring in `js/drift.js`.

```bash
npm run handling
```

This one drives circles, slides and handbrake turns on a flat pad and prints
turn-in time, cornering force, slide angles and recovery. Use it when tuning
`js/car.js`: the car has four sprung wheels, weight that moves between the
axles and tyres that grip best when they slip a little. The arcade helping
hands on top of that are marked "Help" in the code.
