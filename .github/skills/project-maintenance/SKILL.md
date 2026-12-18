---
name: project-maintenance
description: Maintain this project consistently, preserve existing work, record confirmed maintenance habits, and document important changes.
---

# Project Maintenance

Use this skill for maintenance, bug fixes, small features, and documentation updates in this repository.

## Maintenance habits

- Read `MAINTENANCE_LOG.md` before making changes. Treat its confirmed habits as the user's preferences.
- Record only habits the user states or explicitly confirms. Do not turn a one-off implementation choice into a permanent preference.
- When a recurring preference becomes clear, add a short dated entry under “已确认的维护习惯”. If the preference is uncertain or materially changes the approach, ask before recording or acting on it.
- If the user corrects a recorded habit, update the existing entry rather than retaining conflicting guidance.

## Workflow

1. Inspect `git status` and the relevant source and documentation before editing. Preserve existing user changes; do not overwrite or reformat unrelated work.
2. Follow existing project patterns and make the smallest change that addresses the request. This project runs as a static page; use relevant tests under `tests/` with `node --test` without introducing a build setup.
3. Keep directly related documentation consistent. For model-script changes, consult `MODEL_FORMAT.md` and the examples under `models/`; for usage changes, update `README.md`.
4. Validate the requested behavior with the narrowest practical check. For browser behavior, inspect the affected logic and, when available, test in a browser. State clearly when a behavior could not be exercised.
5. Add a dated entry to `MAINTENANCE_LOG.md` for meaningful changes. Summarize what changed, why, and how it was checked; distinguish changes made in the current task from pre-existing workspace changes. Do not log routine reads, unchanged files, or speculative claims.
6. Report the changed files, validation performed, and any remaining limitation.

## Change-log example

```markdown
### 2026-12-16 — Clarify model loading behavior
- **修改：** 更新 `README.md`，说明加载失败时保留已有实例。
- **原因：** 明确错误处理对现有场景的影响。
- **验证：** 检查文件加载失败分支；未进行浏览器交互测试。
```

## Project-specific constraints

- `index.html` loads its local Three.js bundle from `vendor/three-orbit-controls.min.js`. Preserve this relative path and the offline `file://` usage unless the user requests a change.
- Model files are ordinary JavaScript executed with page permissions, not sandboxed. Never describe untrusted model scripts as safe to run.
- Preserve `window.Models` and use `window.PureJS3DGroups.createModel` to return a fresh unmounted Group or Mesh. Keep `MODEL_FORMAT.md`, `EXPORT_USAGE.md` and the [model skill](../purejs3d-models/SKILL.md) consistent when changing the model contract.
