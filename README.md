# CoilCard Studio

Design, preview and export an 85.6 x 54 mm NFC PCB business card. Static files only, no backend.

## Run

    python3 -m http.server 8000      # inside this folder, then open http://localhost:8000

Opening index.html directly from disk will not work (browsers block ES modules on file://).
Any static host works, including GitHub Pages. An internet connection is needed for the CDN
libraries (three 0.187.0, jszip 3.10.1, qrcode-generator 1.4.4, opentype.js 1.3.4).

## Where this differs from the original spec

| Spec | Built | Why |
|---|---|---|
| 6-turn coil, ~2.65 uH | 7 turns | 6 turns calculates to ~2.05 uH. 7 gives ~2.5-2.6 uH. |
| NTAG213/215 in SOT-23 / UDFN-6 | NTAG213F, HXSON4 (LCSC C2654853) | NXP does not make those packages. No F-version of NTAG215 exists. |
| Red or emerald LED | Red only | A ~3 V green LED is unlikely to light from the harvested voltage. |
| Bottom-layer-only coil | Two vias and one short top-layer bridge | A spiral's inner end cannot get out on one layer. |
| 33 mm square keep-out | Hexagon and square | The coil is 36.4 mm corner to corner. |
| RF slots or window | Window | Patterns are removed around coil, circuit, holes, QR and bare windows. |

Coordinates are millimetres as seen from the side you are editing, origin top-left.
Extra export files: bottom paste layer, FAB_NOTES.txt, upload-ready Gerber ZIP.

## Tested, and not tested

Tested in headless Chromium: 2D editor, drag, undo, reload restore, SVG upload, rule check,
ZIP export. The exported Gerbers were re-read by a separate script: circuit connectivity is
correct and the starter QR decodes. QR and font libraries were replaced by test stand-ins.

NOT tested:
- 3D viewport against the real Three.js (only a stand-in).
- The real qrcode-generator and opentype.js libraries.
- Opening the files in KiCad or EasyEDA, or uploading to a fab.
- Any physical board. Antenna tuning and LED behaviour are calculations.

## Before ordering

Order 5 boards, not 50. Check U1/D1/LED1 rotation in the fab's placement preview, compare the
U1 footprint with NXP drawing SOT1312, and measure read range with and without D1/LED1 fitted.
C1 is an empty pad for tuning.

## Layout

    js/state.js       scene graph, autosave        js/board.js      geometry shared by views and exports
    js/rf-macro.js    locked coil and circuit      js/drc.js        design rules
    js/canvas2d.js    2D editor                    js/viewer3d.js   3D preview
    js/shapes.js      text, QR, SVG, patterns      js/exporters/    Gerber, KiCad/EasyEDA, assembly
    tests/inductance.mjs   node tests/inductance.mjs  (independent coil calculation)
