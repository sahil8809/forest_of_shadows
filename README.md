# Forest of Shadows

A first-person 3D survival horror game for the browser, built with Three.js. You fell trees, gather wood, keep the bonfire burning and protect your cabin across seven nights. Three ghosts with their own AI hunt you as the forest gets darker.

Every asset is generated in code: the textures, models, particles, shaders and all the audio (Web Audio). Nothing is loaded from outside except the three.js library, which the build inlines.

## Run it

```bash
npm install
node build.mjs        # writes dist/index.html, a single self-contained file
```

Open `dist/index.html` in a recent desktop Chrome, Edge or Firefox. You need a keyboard and mouse, and headphones help with the 3D audio.

## Controls

| Key | Action |
| --- | --- |
| W A S D | Move |
| Mouse | Look (arrow keys also turn) |
| Left click | Swing the axe (hold to keep swinging) |
| E | Collect a log |
| F | Feed the bonfire (hold to add more) |
| T | Light a torch at the bonfire (costs 1 log, burns 80 s) |
| G | Pour a salt ring ghosts cannot cross (45 s) |
| E (tap / hold) | Open or close the cabin door, barricade it (2 logs), hide under the bed, pick up items |
| Shift | Sprint (uses stamina) |
| C (hold) | Crouch: slow and quiet |
| V | Switch first-person / third-person camera (remembered between sessions) |
| Space | Jump |
| Esc / P | Pause |

## Camera

First person is the default; **V** switches to an over-the-shoulder third-person camera and back (smooth blend).
The third-person camera is pulled in when a tree trunk, wall or the cabin is behind you, never leaves or enters
the cabin through a wall, stays under the roof and above the ground. When it is squeezed against the head the body
is hidden and the first-person axe/torch are shown instead. Hiding under the bed and the death camera always use
first person. Aiming (chopping, picking up, doors) uses a camera at the player's eyes aimed at the crosshair, so it
works the same in both views (`Player.eyeCam`, `PlayerBody.js`).

## Project layout

```
src/
  main.js                 entry point
  Game.js                 state machine and per-frame orchestration
  core/
    Renderer.js           renderer, bloom, final cinematic pass (grain, vignette, aberration, damage, fades)
    Input.js              keyboard and mouse, pointer lock with a fallback
    EventBus.js           pub/sub between systems, UI and audio
    Textures.js           procedural textures plus normal maps
    Materials.js          shared materials, wind-sway and rim-light shader injection
    Particles.js          CPU particle system (sparks, smoke, dust, chips, leaves, mist, motes)
    MathUtil.js           noise, RNG, 2D geometry helpers
  world/
    World.js              builds a level and answers collision and line-of-sight queries
    Terrain.js            heightfield, flat clearing, distant ridges
    TreeFactory.js        pine, dead-tree, bush, grass and rock geometry
    Forest.js             cuttable trees plus instanced background forest
    Cabin.js              destructible cabin (roof panels, railings, glass, lantern, chimney)
    Props.js              grass, rocks, volumetric fog layer, abandoned village
    Sky.js                sky dome shader: gradient, stars, moon, clouds, sun glow
  systems/
    DayNight.js           time of day, lighting keyframes, darkness model, fog, wind
    Bonfire.js            fuel, particle flames, glowing coals, sparks, smoke, flickering shadowed light, safe zone
    FireFX.js             particle flame renderer (flame-tongue atlas, black-body colour ramp) for bonfire and torch
    HauntEvents.js        scripted haunting events: apparitions, gusts, falling trees, knocking, crows, footsteps, lightning, hallucinations
    Pickups.js            journal pages, herbs, oil and salt in the forest; salt rings (Wards)
    Sanity.js             sanity meter, hallucinations, madness
    Progression.js        workbench upgrades and difficulty modes
    Checkpoint.js         midnight and 03:00 checkpoints (snapshot and restore)
    Rain.js               storm rain streaks
    TreeSystem.js         chopping, fall preview, rigid-rod falling physics, crush and house checks
    WoodSystem.js         logs: spawn, drop, targeting, pickup
    Inventory.js          carried wood
    HouseSystem.js        cabin durability
    LevelManager.js       objectives, tutorial, statistics, win and lose rules
    SaveSystem.js         progress and settings (localStorage)
  player/Player.js        first-person controller and axe viewmodel
  ai/
    Ghost.js              shared perception, steering, fading, crushing
    Watcher.js            moves only when unobserved, changes pose between glances
    NightStalker.js       wakes with darkness, circles the light, hunts when the fire dies, burned by firelight
    Lurker.js             hides behind trunks, creeps closer, throws distraction sounds, ambushes from behind
    GhostDirector.js      spawning, fire-out reinforcements, dawn retreat, danger level
    Hollow.js             final-night boss that walks to the fire to smother it
    GhostModels.js        procedural models and rigs
  audio/AudioManager.js   procedural HRTF audio, ambience beds, adaptive tension music
  ui/UI.js                menus, settings, level select, HUD, end screens
  levels/levels.js        the seven nights: environment, fire economy, ghosts, events, objectives, difficulty
  levels/story.js         the fourteen journal pages
  index.html, styles.css  markup and styling (inlined by the build)
```

## Rules of the forest

- A tree falls away from where you stand, nudged by its natural lean. A ground arrow shows the path and turns red if the tree will hit the cabin. Wind can push the fall a little off course in later nights.
- A falling tree that lands on you kills you instantly. One that lands on a ghost drives it back into the forest.
- A tree that hits the cabin damages it and knocks off roof panels, railings, glass and the chimney top.
- The bonfire burns fuel over time. The weaker it is, the darker the forest gets and the bolder the ghosts become. Its light is a safe zone, and the Night Stalker cannot stand strong firelight.
- From Night II onward, standing in the dark while the fire is out slowly drains your health.
- A torch (T at the bonfire) stops the cold-dark drain, burns the Night Stalker and keeps the Lurker from striking.
- Your axe fights back: it staggers the Stalker (three hits banish it) and banishes the Lurker. It does nothing to the Watcher.
- Haunting events keep each night unpredictable. Rotten trees come down toward you on their own, gusts steal fuel, lightning shows figures in the trees, and something knocks on the cabin door from inside.
- Score points for felling, burning, repelling ghosts and close calls. Up to three stars per night: survive; keep the cabin above 60%; keep it above 80% without ever letting the fire die.
- The cabin is walkable. Close and barricade the door, hide under the bed. The Night Stalker will batter the door down if you hide too long, and it raids the empty cabin when you wander far.
- Sanity drains in the dark, near danger and while you stare at the Watcher. Below half you start seeing and hearing things that are not there. At zero your health drains.
- The Lurker sneaks to the fire and smothers it when you stray too far from it.
- Journal pages (two per night) tell the story of Hollowmere. Find them all in the Journal.
- Night VII ends with the Hollow, a giant that only fire can wound.
- Embers (your score) buy workbench upgrades between nights. Difficulty: Easy, Normal, Nightmare.
- The game saves a checkpoint at 00:00 and 03:00; Continue or Retry resumes from it.
- You win a night by reaching dawn with every objective complete.
