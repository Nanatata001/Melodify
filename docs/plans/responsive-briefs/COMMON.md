# Rules for every responsive sub-agent (read first)

You are fixing ONE responsive task in the Expo app at `app/`. The lead (Claude) reviews and merges your branch.

## Hard rules
1. Edit ONLY the files listed under "Files you may edit" in your task brief. Read anything, change nothing else.
2. No new packages. Never run `npm install`, `npx expo install`, `git push`, `git checkout`, `git reset`, `git rebase`, `git merge`.
3. Never touch `android/`, `ios/`, `app.json`, `package.json`, `e2e/`, `playwright.config.ts`, or other tests unless your brief lists them.
4. Prefix every shell command with `rtk` to keep output short, e.g. `rtk git diff`, `rtk npx tsc --noEmit`.
5. Do not explore the whole repo. Your brief gives the file:line spots. Read only those files and `app/src/theme/layout.ts`, `app/src/theme/tokens.ts`.
6. Keep all existing Thai UI text and `accessibilityLabel`s. New visible text is Thai, short, plain.
7. No `console.log`. Styles go in `StyleSheet.create` at module scope where practical. Immutable updates only.

## Shared layout API (already merged — use it, do not redefine)
`app/src/theme/layout.ts`:
- `BREAKPOINT = { medium: 600, expanded: 1024 }`, `WindowClass = 'compact' | 'medium' | 'expanded'`
- `RAIL_W = 80`, `SIDEBAR_W = 208`, `MAX_W_READ = 760`, `MAX_W_WORK = 1280`, `SIDE_PANEL_W = 360`
- `LIST_TILE_MIN_W = 340`, `listColumns(contentWidth)` → 1..3
- `MIN_NOTE_W = 32`, `SCORE_MIN_HEIGHT_RATIO = 0.45`, `SHORT_H = 700`, `MAX_FONT_SCALE = 1.6`
`app/src/hooks/use-layout.ts`: `useLayout({ hasNav? })` → `{ width, height, windowClass, isCompact, isMedium, isExpanded, navWidth, contentWidth, isLandscape, isShort, fontScale }`.
Pass `{ hasNav: true }` only from screens under `app/src/app/(tabs)/`.
`app/src/theme/tokens.ts`: `TOUCH = 44` (minimum touch target), spacing `S`, radius `R`, colors `C`, fonts `F`.

Never compare `width >= <number>` in a screen. Use `useLayout()` fields.

## Definition of done
1. `cd app; rtk npx tsc --noEmit` → no errors.
2. `cd app; rtk npx expo lint` → no new errors in your files.
3. `cd app; rtk npx jest` → all pass (run only the tests your brief names if the full run is slow).
4. `rtk git diff --stat` shows only your allowed files.
5. Commit once on your current branch: `git add <your files>` then `git commit -m "fix(responsive): <task id> <short summary>"`.
6. Finish with a 5-line report: what changed, values used, anything you could not do and why.
