# Server handoff

Use [REAL_BUILD_COMMANDS.md](REAL_BUILD_COMMANDS.md) for the current subset-only workflow. This browser now lives in `/root/projects/genome-browser/` and no longer requires installation inside the research checkout.

`/root/projects/kmeromics/` is an external read-only scientific source. `builder/discover_inputs.py --root /root/projects/kmeromics --reference-inventory --output /outside/git/inventory.json` reads source metadata only. Recreate import configuration with `builder/prepare_real.py INVENTORY --root /root/projects/kmeromics --output NEW_CONFIG`. All scripts locate their own code from __file__, not from the research working directory. Generated data belong in `/root/projects/kmeromics-map-releases/`.

Do not execute the retired JSON production workflow or a full build. First run selection, subset measurement, independent validation and optional subset ZIP packaging. Supply the measured report for review of actual sizes and source-weighted projections. No large data or reference files should be committed to either repository.
