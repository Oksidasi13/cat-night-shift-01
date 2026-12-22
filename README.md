# Mochi's Night Shift

[![make.fun bounty](https://make.fun/badge/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5.svg)](https://make.fun/bounty/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5)
[![rank](https://make.fun/badge/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5/Oksidasi13/cat-night-shift-01/rank.svg)](https://make.fun/bounty/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5)
[![reward](https://make.fun/badge/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5/Oksidasi13/cat-night-shift-01/reward.svg)](https://make.fun/bounty/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5)

One square 1024×1024 picture for the make.fun bounty
[One Image: A Cat Working the Night Shift at a Convenience Store](https://make.fun/bounty/u-gemsen-one-image-a-cat-working-the-night-shift-at-a-025e94c5).

Mochi the orange tabby is on the 3 a.m. shift: heavy-lidded, coffee in one
paw, the other stretched out to the scanner to beep a tin of tuna — total
$3.33. Uniform vest, MOCHI name tag, a work cap with a "3" badge, the wall
clock on exactly 3:00, a neon OPEN 24H sign in the night window, snack
shelves behind her, and a taped-up note on the counter: NO NAPS ON SHIFT.

## How the picture is made

No image model and no image libraries. `main.ts` (Node 22+, standard library
only) draws the whole scene procedurally into a raw RGB buffer — ellipses,
rounded rectangles, polygons, thick lines/arcs and a hand-built 5×7 bitmap
font — at 2× supersampling, box-downscales to 1024×1024 for smooth edges,
and encodes the PNG by hand (CRC32 + `node:zlib` deflate). The output is
deterministic: identical bytes on every run.

## Run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts   # writes out/entry.png (1024×1024)
```

Without `MAKEFUN_OUTPUT_DIR` it writes to `/output/entry.png`, as the grader
expects.

## License

MIT — see [LICENSE](LICENSE).
