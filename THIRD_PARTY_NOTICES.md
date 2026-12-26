# Third-party notices

Podo Social contains code adapted from the projects below. Packages from npm carry their own licences in
`node_modules`.

## OpenReply

- Project: https://github.com/diwenne/openreply
- Commit: 553bd17c48b1b58d145ad4091377ae1c38e4f320
- License: MIT, Copyright (c) 2026 Anish Raj, Copyright (c) 2026 Diwen Huang
- Used in: `src/modules/social/server/inbox/inbox-auto.match.ts`. Matching keywords without Latin accents and treating the letter O and the digit 0 as the same follow the project's keyword matcher; the code is our own.

```text
MIT License

Copyright (c) 2026 Anish Raj
Copyright (c) 2026 Diwen Huang

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## OpenBrand

- Project: https://github.com/tight-studio/openbrand
- Version: commit `a21d34fadc3dcf15271d71fdb3f7d95baf7578d8`, file `src/scraper.ts`
- Adapted in:
  - `src/modules/social/server/ai/brand-research.site.ts` (logo pictures on a page, brand name, similar colours)
  - `src/modules/social/server/ai/brand-research.assets.ts` (main colours of a logo, manifest colour)

```text
MIT License

Copyright (c) 2025 OpenBrand Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Meta Ads Analyzer

- Project: https://github.com/mathiaschu/meta-ads-analyzer
- Commit: 66b4bfedd50f1b8c7be5559de006aee84e1ef71b
- License: MIT, Copyright (c) 2026 Mathias Chu
- Used in: `src/modules/social/server/ads/ad-advice.ts` and `src/modules/social/server/ads/ad-advice.service.ts`. The rules for changes against the week before, learning limited and the breakdown effect follow the project's reference texts; the code and wording are our own.

```text
MIT License

Copyright (c) 2026 Mathias Chu

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## social-media-agent

- Project: https://github.com/langchain-ai/social-media-agent
- Commit: c04b0f0d309d07dd40afafd52fd1323771bafe70
- Copyright (c) 2024 LangChain
- Used from it: the idea and part of the wording of the reflection prompts (`src/agents/reflection/prompts.ts` and `src/agents/reflection/index.ts`)
- Our files: `src/modules/social/server/ai/writing-rules.prompt.ts` (the adapted prompt), `src/modules/social/server/ai/writing-rules.learn.ts`

```
MIT License

Copyright (c) 2024 LangChain

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Open Pomelli

- Project: https://github.com/SamurAIGPT/open-pomelli
- Commit: b7145eb05431d87cbcecefc030560555d6c747c7
- Copyright (c) 2024 Marketing Agent Contributors
- Used from it: the campaign goals, the shape of a theme (title, message, hook, call to action) and part of the wording of the prompt (`src/lib/campaign-generator.ts`)
- Our files: `src/modules/social/server/ai/campaign-theme.prompt.ts` (the adapted prompt), `src/modules/social/config/campaign-themes.ts` (the goals)

```
MIT License

Copyright (c) 2024 Marketing Agent Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
