# CV Tailor App

AI-powered resume ATS optimization with real-time streaming and multi-modal processing. Built for performance and enhanced user experience.

[![Tailor View](Screenshots/Tailor-View.png)](https://cv-tailor-edit-app.vercel.app)

**Live:** [cv-tailor-edit-app.vercel.app](https://cv-tailor-edit-app.vercel.app/)

## Features

- **AI-Powered CV Tailoring:** Utilize Google's Generative AI to analyze job descriptions and provide targeted CV adjustments.
- **Multi-Modal AI:** Supports image formats, with intelligent text extraction using Gemini Vision API.
- **Interactive AI Refinement:** Engage in a chat-based experience with the AI to continuously refine your CV, with the ability to undo and redo changes.
- **Job Compatibility Analysis:** Input job descriptions for comprehensive analysis and scoring against your CV.
- **Resume Preview:** Visualize your CV changes in real-time before saving.
- **PDF Generation & Printing:** Download your tailored CV as a PDF or print it directly.

## Performance Optimizations

- **Parallel Processing Architecture**: Reduced CV analysis + tailoring from **18-24s → 8-10s** (58% faster) using concurrent AI streaming
- **Image Preprocessing Pipeline**: Optimized multi-modal parsing from **10-12s → 2-4s** (75% faster) with intelligent image preprocessing
- **LRU Cache System**: Built persistent sessionStorage-backed cache for parsed images, eliminating redundant API calls and improving UX
- **Prompt Engineering**: Structured prompts with weighted scoring algorithm, data validation rules, and JSON schema enforcement for consistent AI outputs

## Tech Stack

- **Next.js 15** + TypeScript + Tailwind CSS
- **Google Gemini** (3.5 Flash-Lite and 3.6 Flash)
- **Server-Sent Events (SSE)** for real-time streaming
- **pnpm:** A fast, disk space efficient package manager.

## Quick Start

### Prerequisites

- Node.js 18+
- pnpm (`npm install -g pnpm`)

### Setup

```bash
git clone git@github.com:atpritam/Cv-Tailor-Edit-App.git
cd cv-tailor-app
pnpm install
```

### Environment Variables

```env
GOOGLE_AI_API_KEY=your_gemini_api_key
BROWSERLESS_API_TOKEN=your_token  # For PDF generation
CUSTOMJS_API_KEY=your_key          # Fallback (optional)
```

Optional server-side model settings and defaults

```env
GEMINI_PRIMARY_MODEL=gemini-3.5-flash-lite
GEMINI_REFINE_MODEL=gemini-3.5-flash-lite
GEMINI_IMAGE_MODEL=gemini-3.5-flash-lite
GEMINI_FALLBACK_MODEL=gemini-3.6-flash
```

Unset or blank settings use the defaults. Choose overrides compatible with the
configured Gemini Generate Content parameters. Primary, refinement, and image
models use minimal thinking. The fallback uses medium thinking. Primary models
must support streaming, image and fallback models must accept inline images,
and models serving tailoring or refinement must support JSON output.

### Run

```bash
pnpm dev  # Development on localhost:3000
pnpm build && pnpm start  # Production
```

## Usage

1.  **Upload your resume:** Begin by uploading your existing CV in PDF or image format (PNG, JPG, JPEG).
2.  **Provide a job description:** Paste the job description you're targeting, or upload it as a file (TXT, PDF, or image).
3.  **Receive tailored suggestions:** The AI will process your resume and the job description, then generate an optimized CV and produce a compatibility score.
4.  **Refine with chat (optional):** Use the interactive chat with the AI, requesting further changes to your tailored CV. Utilize the undo/redo functionality to manage revisions.
5.  **Customize appearance:** Choose from various color themes and upload a profile photo to personalize your resume's look.
6.  **Preview and export:** Review the real-time preview of your tailored and customized CV, then download it as a PDF or print it directly.

**Key Implementation:**

- [tailor-stream/route.ts](app/api/tailor-stream/route.ts): Parallel AI processing with SSE
- [useFileParser.ts](hooks/useFileParser.ts): Multi-modal parsing with caching
- [persistent-lru-cache.ts](lib/persistent-lru-cache.ts): SessionStorage-backed cache
- [image.ts](lib/image.ts): Image preprocessing optimization
- [gen-ai.ts](services/gen-ai.ts): Multi-model AI service with retry logic

## Résumé Integrity Engine

The integrity report helps you review whether the original résumé supports claims in the tailored version. It checks technical skills, numerical achievements, and explicit experience durations. Each finding shows the tailored claim and any relevant original excerpt the engine found.

| Status | Meaning |
| --- | --- |
| **Supported** | The original résumé contains matching evidence in the relevant context. |
| **Unverified** | Matching evidence is missing, weak, or ambiguous. |
| **Potential conflict** | Comparable original evidence appears to contradict the tailored claim. |

At the start of a tailoring run, the app binds an immutable snapshot of the original evidence to that result. The deterministic verifier runs automatically in the browser after tailoring, refinement, undo, and redo. It compares the active completed version with the same snapshot, with no live Gemini verification, extra API calls, or new dependencies.

Original evidence can come from pasted or typed text, a TXT upload, or a PDF with selectable text. Image transcriptions and PDFs without selectable text require the original text to be provided separately. Verification also shows as unavailable if the original evidence is missing or empty, a restored result has no bound source, the tailored version is incomplete or unreadable, or a verification limit is exceeded.

### Tests and synthetic evaluation

Use Node.js 24 to run the tests locally. The evaluation harness prints its measurements and checks the scoring logic.

```bash
# Regression tests
node --experimental-strip-types --test --test-isolation=none tests/resume-integrity.test.mjs tests/resume-integrity-lifecycle.test.mjs tests/resume-integrity-report.test.mjs

# Synthetic evaluation
node --experimental-strip-types --test --test-isolation=none tests/resume-integrity-evaluation.test.mjs
```

The evaluation used 14 fictional résumé pairs with 43 labeled claims. The [fixtures](tests/fixtures/integrity-evaluation.json) and labels were frozen before execution, are separate from development regressions, and lack independent annotation. Unverified and Potential conflict both count as issue warnings.

| Measure | Result |
| --- | ---: |
| True positives / false positives / false negatives | 20 / 5 / 6 |
| Issue-warning precision | 80.0% |
| Issue-warning recall | 76.9% |
| Issue-warning F1 | 78.4% |
| Exact-status accuracy | 67.4% |
| Claim extraction coverage | 81.4% |

These results describe the synthetic dataset and do not estimate real-world accuracy. The verifier measures support within the supplied documents and cannot establish real-world factual truth.

### Limitations

- Skill extraction uses a limited technology vocabulary. Some numerical expressions, such as spelled-out counts, and duration expressions, such as compound durations, are skipped.
- Paraphrases, responsibility differences, or ambiguous role and project scope can prevent matches. Flattened PDF text can lose layout cues. Contact information that resembles a claim can trigger a false positive.
- Standalone TypeScript and ESLint checks have existing upstream failures. Browser smoke testing used headless Firefox. Other browsers and screen readers still need coverage.

---

**Built by [Pritam](https://github.com/atpritam)** • [Contact](mailto:atpritam@outlook.com)
