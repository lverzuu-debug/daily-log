# Daily Log

A private tracker that runs entirely on the phone. No accounts, no server, no tracking.
Your logs are never part of this repository.

## Read the code in this order

| File | What it does |
|---|---|
| `model.js` | What a "day" is, the default tags, tag matching |
| `analysis.js` | All the statistics, as pure functions |
| `tests.mjs`, `fake.js` | Proof the statistics behave, using planted patterns |
| `health.js` | Reading Apple's Health export on the phone |
| `db.js`, `store.js` | Saving to IndexedDB, and the in-memory copy |
| `ui.js`, `forms.js`, `screens.js`, `insights.js`, `settings.js` | The screens |
| `app.js`, `sw.js`, `worker.js` | Start-up, offline support, the background thread |

## Key decisions

- **No framework or build step.** The files you read are the files that run.
- **A day runs 04:00 to 04:00,** and only counts after its evening check-in. Missing is not zero.
- **Three scores:** discomfort, constipation and loose poos. Without the third, a food that sets
  off loose ones would look like it helps constipation.
- **Permutation test.** Shuffle which days had a food (within each week) and see how often
  luck makes a gap as big. No assumption that scores are bell-shaped.
- **Benjamini-Hochberg correction,** because testing dozens of things invents links.
- **Web Worker** (`compute.js`, `worker.js`) for slow jobs, so the screen never freezes.
- **Apple Health by export file.** Apple only lets native apps read HealthKit, so this is a one-way copy.
- **Content Security Policy** in `index.html` blocks requests to any other website.

## Bring in Apple Health data

A web app can't read Apple Health directly, so this is a one-way copy from Apple's export.

1. Health app > your picture (top right) > **Export All Health Data** > Save to Files.
2. In Daily Log: Settings > Apple Health > **Choose Health export**, then pick `export.zip`.

It brings in weight, sleep and workouts from 1 January 2026 (you can change the date). Anything you typed yourself is left alone, and importing again adds only what is new. Imported days count towards the 42 only once they have an evening check-in.

## Run on a laptop

    python3 -m http.server 8000      # then open http://localhost:8000
    node --test tests.mjs            # the tests
    node rates.mjs                   # detection and false-alarm rates (a few minutes)

## Changing the app

After editing any file, change `VERSION` in `sw.js` (for example to `daily-log-v4`), then upload.
Open the app twice on the phone to pick up the new copy. Your logs stay where they are.
