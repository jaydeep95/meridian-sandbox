# Changing code for Impact Analysis

How to put a code change in front of Impact Analysis, and what the screen does
with it.

Impact Analysis reads **git at request time**. There is no ingested change state
and nothing to resync: whatever the repository says when the page loads is what
the change list shows. That is why applying or reverting a change is visible on
a reload rather than after a rebuild step.

There are three ways to get a change in front of it, in increasing order of
ceremony.

---

## 1. Edit the file directly — no commit needed

This is the shortest path, and the one to use when you want to change something
live and analyse it immediately.

1. Open a file the graph knows about. The clearest one is:

   ```
   src/shared/ExposureCalcService.ts
   ```

2. Make the edit. For example, on line 13:

   ```ts
   // before
   const EXPOSURE_STATES = ['Active', 'Suspended'];

   // after
   const EXPOSURE_STATES = ['Active'];
   ```

3. Save the file.

4. Reload **QA Console → Impact Analysis**.

   The list now leads with an entry marked `UNCOMMITTED`:

   ```
   UNCOMMITTED   Uncommitted working-tree changes (1 file)
   ```

5. The **Change — before and after** block shows your edit, before on the left
   and after on the right, read straight from `git diff`.

6. Click **Analyze Impact**.

To undo it, revert the file in your editor or run `git checkout --
src/shared/ExposureCalcService.ts`. The uncommitted entry disappears on the next
reload, because there is nothing left to report.

### Which files can be analysed

The traversal seeds from **code nodes**, and a file becomes a code node by
matching a `path` in `data/git/code_nodes.json`. Everything under `src/` that the
generator indexed qualifies — 99 files across the seven modules.

Editing a file outside that set is not silently dropped. The change still
appears, with an explicit note:

> None of this commit's files correspond to a node in the graph, so there is
> nothing to traverse from.

That is the honest answer: the map cannot analyse what it does not know about,
and saying so beats drawing an impact map built from nothing.

### Choosing a file worth changing

Blast radius is the point of the exercise, so pick a file that actually has one.

| File | Reach | Defect history |
|---|---|---|
| `src/shared/ExposureCalcService.ts` | 33 code nodes across M2, M4, M5, M6 | 5 defects (DEF-001, -007, -010, -018, -021) |
| `src/shared/AuditService.ts` | 57 code nodes | none |

`ExposureCalcService` is the better target despite the smaller reach: the QA
assessment's historical indicator has real rows to point at. `AuditService`
reaches further but has no defect history, so that section comes back empty.

---

## 2. Commit the change

A commit gets a proper entry: its own SHA, author, timestamp and message.

```bash
git add src/shared/ExposureCalcService.ts
git commit -m "exclude Suspended facilities from group exposure (PBI-017)"
```

Reload Impact Analysis. The commit is at the top of the list and already
selected.

**Name the work item in the message.** Any `PBI-nnn`, `DEF-nnn`, `TC-nnn` or
`PW-nnn` in the subject or body is picked up and shown under *Linked work
items*, which is what ties the change back to the requirement it came from.

To undo:

```bash
git revert --no-edit HEAD
```

The revert is a separate entry with the before and after the other way round, so
the two are told apart at a glance rather than both reading as
`ExposureCalcService.ts`.

---

## 3. The scripted change

`scripts/change/apply-change.ps1` and `revert-change.ps1` (with `.sh` equivalents)
do option 2 for you against `ExposureCalcService.ts`. Use them when you want the
same change every time without editing anything by hand.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\change\apply-change.ps1
powershell -ExecutionPolicy Bypass -File scripts\change\revert-change.ps1
```

They refuse to run twice in the same direction and say so, rather than producing
an empty commit.

---

## What the screen does with it

1. **Seeds.** Changed file paths are matched to code nodes by `path`. Those node
   ids are what the traversal starts from.
2. **Traversal.** Everything that transitively points *at* those nodes, graded
   by how it was reached: `direct` for a recorded edge chain, then `strong`,
   `medium` and `low` for inferred hops.
3. **Unaffected nodes are still drawn**, faintly. "What can I safely skip" is
   the question a regression budget turns on, and a map that only shows hits
   cannot answer it.
4. **QA assessment.** Affected stories, tests and automation, plus the defect
   history recorded against the changed components.

---

## Troubleshooting

**The change list is empty.**
The reasoning service is not running. Start it:

```bash
python reasoning_server.py --default-mode direct
```

**My edit does not appear.**
Check `git status` shows the file as modified. Untracked files (`??`) are
deliberately excluded — a brand-new file has no code node to seed from yet.

**The before/after block says "No line changes to show".**
That is a real state, not a failure: a merge commit, or a tree with nothing
modified. It is reported rather than hidden.

**The map is empty after analysing.**
The changed files have no code nodes. See *Which files can be analysed* above.
