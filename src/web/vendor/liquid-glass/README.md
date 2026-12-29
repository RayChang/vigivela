# Liquid Glass

Files of https://github.com/bilalgursen/liquid-glass (MIT, `LICENSE`), fetched on 2026-12-29 from its registry
(`https://liquidglass.onemorethink.dev`): the tabs, the slider, the dialog, and what these three need. Parts of them come
from other projects under the MIT licence, named with their notices in the files themselves: unzoid/liquid-glass (with
Glass HQ and ktiays; the notice is in `glass-surface.tsx`), 0kzh/glisse (Copyright (c) 2026 Kelvin Zhang),
Glass-HQ/liquid-glass (Copyright (c) 2026 Glass HQ) and iyinchao/liquid-glass-studio (Copyright (c) 2024 Charles Yin);
the text of the licence is the one in `LICENSE`.

They are copied unchanged but for the first line of each, which keeps the compiler of this repository away from them. Do
not edit them: what we need different goes through their props, in `src/web/glass.tsx`, which is the only file that may
import them. If they have to go, that file draws the three controls itself.

They take their behaviour from `@ui-sdk/react` and `@ui-sdk/core` (Apache-2.0) and their style from Tailwind CSS, whose
classes `scripts/build.ts` puts into the stylesheet.
