# Echo Run Spec

## Arena

- Fixed world of 1000 × 700 units, letterboxed to fit the screen. The size is fixed so daily runs match on every device.
- Simulation runs at a fixed 60 ticks per second. The player moves at 380 units/s and is clamped to the arena.

## Rounds

- Round 1 starts in the center. Each later round starts where the previous orb was collected.
- Each round has one orb. The player has 7 seconds (420 ticks) to touch it, or the run ends with "Out of time".
- Orb positions are generated in advance from the run's seed: each orb is 240–620 units from its round's start and at least 50 units from every wall.

## Echoes

- Collecting the orb turns the route recorded that round into echo #n, where n is the orb count.
- All echoes restart their routes at the beginning of each round and loop for as long as the round lasts.
- An echo is harmless for the first 40 ticks of every round and for 8 ticks at each end of its loop, where it jumps back to its start. Harmless echoes are drawn as dashed outlines.
- Touching a live echo ends the run ("Caught by echo #n"). Collision uses the sum of the radii minus 5 units of forgiveness.

## Eraser

- Every 5th round (rounds 5, 10, 15, …) also has an eraser, placed 160–420 units from the round start and at least 150 units from the orb.
- Touching it removes the oldest echo still in play. It is optional and disappears once used or when the round ends.

## Modes

- **Endless:** random seed each run. Best score is saved locally.
- **Daily:** the seed comes from the local date (`YYYY-MM-DD`), so everyone gets the same course. Only the first daily run each day is saved and produces a share line such as `Echo Run 2026-10-02 · 14 orbs · 2 erased · caught by #9`. Later daily runs that day are practice.
- The first daily run counts from the moment it starts. Closing or reloading the page partway still uses it up, and saves the orbs reached so far with the ending "left mid-run".

## Pause

- A run pauses when the page is hidden or loses focus, or when the player presses Escape or P. Nothing moves while paused.
- A tap, Space, Enter, or Escape starts a 3-2-1 countdown (40 ticks a step) and play resumes when it ends. The steering pad shows the joystick during the countdown so the player can place their thumb.
- Paused ticks are not part of the run: they add nothing to the input log or the round timer.

## Replay

- After a run, "Watch replay" plays every round back at 3× speed by re-simulating the run from its seed and input log, showing echoes joining and being erased in order, and highlighting the echo that ended the run. Tap, Space, or Escape skips it.
- Steering input is snapped to steps of 1/127 per axis, in play and in replay, so a run's input log reproduces it exactly.
- The death card offers a replay link: the page URL with `#run=<code>`, where the code packs a format version, the seed, the daily date (if any), a checksum, and the input log, compressed as each tick's change in steering. Opening it plays the run back the same way, labelled "Shared replay", then shows the title card. Watching never touches the viewer's own records.
- A link to today's daily, opened before the viewer has used today's counted attempt, does not play straight away: the title card asks them to play first, with a "Watch anyway" button. The replay stays waiting, offered on the title and death cards, until it is watched or the page is reloaded. A code from another version, with a date that doesn't match its seed, or otherwise malformed is ignored.
