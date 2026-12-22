# Echo Run

An arcade game where every route you take to an orb comes back as a looping echo you must avoid. This glossary names the game's concepts; `SPEC.md` holds the exact rules.

## Play

**Run**:
One attempt from the first round until the player is caught or runs out of time. A run is fully determined by its seed and its input log.
_Avoid_: Game (except for the `GameState` type), attempt

**Round**:
The stretch of a run spent reaching one orb. It ends when the orb is collected or the round timer runs out.
_Avoid_: Level, stage, wave

**Course**:
The sequence of orb and eraser positions generated in advance from a run's seed.
_Avoid_: Map, layout, level

**Arena**:
The fixed playfield every run shares, the same size on every device, so a Course means the same thing for every player. How it is drawn (scale, orientation) is a display matter and never changes a run.
_Avoid_: World (the code's name for its coordinates), board, map, level

**Arena view**:
How the arena is drawn on the stage (its scale, position, and whether it is turned a quarter clockwise on a portrait phone) and the mapping between arena and stage both ways. Drawing and steering both go through it, so a drag toward something on the screen steers toward it in the arena.
_Avoid_: Camera, viewport, projection

**Screen layout**:
Where the HUD, arena, timer, and steering pad sit on the player's screen, worked out from the screen size, whether it is a touch phone, and the pad side. Purely a display matter: it never changes a run.
_Avoid_: Layout on its own (it reads as the Course)

**Orb**:
The target of a round. Collecting it scores a point and turns the round's route into an echo.
_Avoid_: Coin, pickup, target

**Route**:
The positions the player passes through during one round.
_Avoid_: Path (reserved for an echo's stored positions), trail (the short visual tail behind the player)

**Echo**:
A past route that loops from the start of every round and ends the run on contact. Echo #n comes from the nth orb.
_Avoid_: Ghost, shadow, clone

**Live echo**:
An echo that can currently end the run, as opposed to a **harmless** one: during the grace ticks at the start of a round, or near either end of its loop.
_Avoid_: Active, armed

**Eraser**:
An optional pickup on every fifth round that removes the oldest echo in play.
_Avoid_: Power-up, bomb

**Input log**:
The steering input of every tick of a run, snapped to a fixed grid. Together with the seed it reproduces the run exactly.
_Avoid_: Recording, ghost data, demo

**Steering pad**:
The area beside the arena on a touch phone where the player steers. Touches inside it steer; touches on the arena never do.
_Avoid_: Thumb pad, control pad, joystick (the stick drawn inside the pad)

**Joystick**:
The stick that appears where the player's thumb lands in the steering pad. Its **base** stays where the thumb landed until the thumb lifts; its **knob** follows the thumb up to the rim, and dragging past the rim steers at full speed in that direction.
_Avoid_: Anchor, centre (for the base), stick on its own

**Replay**:
A finished run played back by re-simulating it from its seed and input log.
_Avoid_: Playback, rewind

**Run code**:
A run's seed, daily date, and input log packed into a URL-safe string, with a format version. A **replay link** is the page URL carrying a run code; opening it plays a **shared replay**. A link to today's daily opened before the viewer's counted attempt becomes a **waiting replay** until they play first or choose to watch anyway.
_Avoid_: Replay ID, save code, ghost data

**Pause**:
A run frozen mid-round because the page was hidden or the player asked. A press starts a short countdown before play resumes. Paused ticks are not part of the run.
_Avoid_: Suspend, freeze

## Modes and records

**Session**:
The player's visit from the title screen through any number of runs, death cards, and replays.
_Avoid_: Game, app state

**Title card**:
The card on the title screen: how to play, today's daily status, and the buttons that start a run.
_Avoid_: Intro menu, start screen, intro box

**Death card**:
The summary shown shortly after a run ends: how it ended, the score, and its outcome.
_Avoid_: Game over screen, results screen

**Outcome**:
What a finished run meant for the player's records: a counted attempt (with its share line), a practice run, a new endless best, or none of these.
_Avoid_: Result type, status

**Endless**:
The mode where each run gets a fresh random seed and only the best score is kept.
_Avoid_: Free play, classic

**Daily run**:
A run on the course seeded by the local date, shared by every player that day.
_Avoid_: Daily challenge, seed of the day

**Counted attempt**:
The first daily run of the day: the only one whose result is saved and shared. It is claimed when it starts, so leaving it partway still uses it up.
_Avoid_: Official run, ranked run

**Practice run**:
Any daily run after the counted attempt on the same day. Its result is never saved.
_Avoid_: Retry, unranked run
