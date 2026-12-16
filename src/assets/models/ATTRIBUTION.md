# Model sources

## Current workshop and device panorama (V0.55)

MiniMOM builds the vertical machining centre and enclosed turning centre from
project-owned procedural geometry in `src/machines/`. The inspection station,
racks, benches and carts are defined in `src/workshop-equipment.js`. The hall
uses `src/workshop-shell.js`. The dashboard and offline build require no
external mesh, texture service or proprietary machine model.

Local units approximate metres. Y points up, +Z faces the operator. The two
levels of detail share pivots and part anchors. All dimensions, control
panels, operations and paths are illustrative, without calibration to any
physical machine. See [Three.js license](../../../THREE-LICENSE.txt).

## Archived GLB assets used in earlier releases

The following original files and notes remain for provenance. Neither GLB is
referenced by the V0.55 application entry points or bundled in its builds.

### CNC mill
- Grab3D CNC Machine, https://grab3d.com/models/tools/cnc-machine/
- Original GLB: https://grab3d.com/dl/cnc-machine/cnc-machine.glb
- Published license: CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/).
- The original GLB is retained. The previous renderer used an index mapping to extract visually identified table, spindle and tool mesh islands, and animated these parts and the existing door node in the browser.
- The motion is illustrative, with no calibrated machine axes.

### Lathe asset
- Grab3D Lathe Machine, https://grab3d.com/models/tools/lathe-machine/
- Original GLB: https://grab3d.com/dl/lathe-machine/lathe-machine.glb
- Published license: CC0 1.0. The asset is an engine lathe. The previous renderer added an original visual CNC-style enclosure, split a carriage mesh region and animated the existing chuck node for an illustrative turning-center view.
