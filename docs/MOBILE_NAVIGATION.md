# Touch navigation and zoom-dependent tracks

Canvas uses `touch-action: pan-y`. Single-finger vertical swipes, including those starting directly over density curves, GC plots or structural tracks, remain native document scrolling. The minimap also permits native vertical scrolling and retains tap/click navigation. No single-finger `touchmove` handler cancels scrolling.

The dependency-free `browser/js/interaction.js` controller initially leaves touch navigation undecided. After 8 CSS pixels of movement it locks to the dominant axis. Nearly diagonal movement can wait up to 16 pixels. Vertical movement never changes genome coordinates or calls `preventDefault`. Horizontal movement pans using the viewport at gesture start and captures the pointer only after direction selection. Mouse drag keeps its 3-pixel threshold and immediate capture, with existing wheel zoom, hover and click selection intact.

Two touch pointers start genomic pinch zoom around their midpoint. Only a recognized pan/pinch cancels pointer defaults; a nonpassive `touchmove` guard cancels the default only while an owned two-finger pinch is active. Pinch uses a fresh viewport snapshot when the second finger arrives. Lifting one finger ends navigation until both fingers are lifted, preventing accidental selection or jumps. Three or more pointers suspend navigation. A gesture already locked to vertical scrolling remains page scrolling when another finger arrives. Once the browser takes a native scroll and cancels its pointers, the application does not attempt to reclaim them; a new touch sequence is required to pinch.

`pointercancel`, unexpected `lostpointercapture` and panel disposal clear pointer state and release owned captures. No block is selected after cancellation, pan or pinch. The next gesture starts independently.

At spans greater than 1,000,000 bp, unavailable regional tracks occupy one 36-pixel summary row instead of a separate full-height row per track. Available rows use 65 pixels on desktop and 82 pixels on mobile to place track names above their lanes. Reference sequence joins the summary above 1,000 bp; at finer scales its existing pixel-width requirement still applies. GC and density profiles stay available. Visibility settings and track order are preserved, and eligible tracks restore automatically on zoom. Custom renderers remain available by default; a track may declare `maxSpan` to opt into automatic collapsing. Data formats, classification criteria, coordinate conversion and density calculations are unchanged.

## Validation

```bash
node tests/test_interaction.cjs
node tests/test_mobile_browser.cjs
python3 -m unittest discover -s tests -q
```

The first test needs only Node.js. The second is optional development tooling requiring Playwright and a system Chromium executable (`CHROMIUM_PATH`, default `/usr/bin/chromium`); these are not application dependencies. It serves only local application files and artificial responses on an ephemeral loopback port, closes the server/browser afterward, and does not build or read research datasets.

The headless Chromium integration passed at a 390 × 844 mobile viewport using actual CDP touch input: native vertical document scroll over the plot and GC track, horizontal genomic pan, two-finger pinch, scroll after pinch/cancel, cancellation cleanup and track restoration at the 1 Mb boundary. It also checks mouse hover/selection and a separate 1440 × 1000 desktop mouse drag/wheel session. Deterministic unit checks cover direction thresholds, default prevention, pointer capture/release, lost capture, pinch termination, right-button handling, plugin/GC layout and unchanged visibility settings. The existing 27 Python tests pass. Physical Android/iOS devices and Safari have not been tested in this environment.

No map rebuild or source-data transfer is required for this browser-only change. Static deployment should update all application assets together, including `js/interaction.js`. An already downloaded ZIP embeds the previous application; open the current `browser/index.html` and select the existing map ZIP/folder, or repackage the map with the updated application. Generated map data remain outside Git.
