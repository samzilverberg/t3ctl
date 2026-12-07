---
name: t3ctl
description: Read, create and drive T3 Code sessions from the terminal via the t3ctl CLI. Use when asked to list T3 Code threads/projects, check whether a delegated T3 Code session is running or idle, read a thread's latest messages, search past threads, start a new T3 Code thread for a task (choosing project, model and reasoning effort), send a follow-up, wait for a thread to finish, or schedule a ONE-TIME prompt for later ("in 2 hours", "tomorrow at 9", "on Oct 25 at 07:30", "send later", "remind this thread", "follow up at …") — `t3ctl schedule add --once` creates a T3 Code one-time task (CronCreate / ScheduleWakeup die with the Claude process).
---

# t3ctl — control the running T3 Code app

`t3ctl` (on PATH via `pnpm link --global`) talks to the T3 Code desktop app already running on this Mac.
It never starts a server. Always run with `T3CTL_AGENT=1` and parse JSON; never scrape tables.

```sh
T3CTL_AGENT=1 t3ctl <command>
```

Auth is automatic: the CLI re-pairs itself when its token is missing, expired, revoked, or lacks a scope.
Only if it prints "t3 auth pairing create failed" should you tell the user to check that T3 Code is running.
Needs T3 Code ≥ 0.1.0: `{"error":{"code":"incompatible_server"}}` (exit 7) means the app is too old (or t3ctl is);
report the message to the user and stop.

## Read

| Need | Command → JSON |
|---|---|
| Server / version | `t3ctl env` (require `"supported": true` and `"degraded": false`; on `degraded` you are on the boot-service and the UI will not update live — stop or retry; `t3ctl servers` lists all) |
| Projects | `t3ctl projects` → `[{id,title,workspaceRoot,threadCount}]` |
| Models + allowed efforts | `t3ctl models` → `[{instanceId,model,aliases,effortOption,effort:"low|medium|high*|…",options:{id:values}}]` |
| Active threads | `t3ctl threads` → `[{id,title,status,projectTitle,branch,worktreePath,modelSelection,updatedAt}]` |
| Filter | `t3ctl threads -p mono -s running`; `-a` includes archived |
| Thread + last N messages | `t3ctl threads show <ref> -n 4` → `{status, thread, latestRun, pendingRequests, messages:[{role,text,createdAt}]}` |
| Find by content | `t3ctl threads search "<words>"` → `[{threadId,source,snippet}]` |

`status`: `running`, `idle`, `needs-approval`, `needs-input`, `error`, `interrupted`, `archived`, `new`. With `blockedBy: <childId>` the human is needed by a delegated child, not the thread itself; `threads pending/approve <parent>` reach it.
`<ref>` = full id, id prefix, or exact title (projects also take their workspace path, e.g. `.`). An empty ref is an
error, never "the first one". Prefer full ids in anything you write down.

## Write

| Need | Command |
|---|---|
| New thread | `t3ctl threads new -p <project> -m <model> -e <effort> -t "<title>" "<prompt>"` → `{threadId, url, env, branch}` |
| …and block until first turn ends | add `--wait --timeout 1800` → `{…, wait:{status,reason,lastAssistantText}}` |
| Follow-up | `t3ctl threads send <ref> "<prompt>" [--wait]` (refused while running: add `--queue` to run after, `--steer` to inject) |
| Follow-up in a fresh session (like `/clear` in the composer) | `t3ctl threads send <ref> --fresh "<prompt>"` (T3 Code 0.1.9+; same thread, new provider session without the earlier context; exit 7 on older servers) |
| Block on a running thread | `t3ctl threads wait <ref> --timeout 1800` (exit 0 idle · 2 needs-human · 3 error · 4 timeout) |
| What is it blocked on | `t3ctl threads pending <ref>` → `{approvals:[{requestId,requestKind,detail,reason,options,supportsFeedback}], userInputs:[{requestId,questions:[{id,question,options:[{label}]}]}], children:[{threadId,title,approvals,userInputs}]}` (a delegated child's requests, when `status` came with `blockedBy`) |
| Approve / decline | `t3ctl threads approve <ref> -d accept` (or `decline`, `acceptForSession`, `acceptAlways`; `-r <requestId>` to pick one, a child's too; `--feedback "<why>"` where `supportsFeedback`, typically with `decline`) |
| Answer questions | `t3ctl threads respond <ref> --answer <questionId>=<option label> …` |
| Hide until later (visibility only) | `t3ctl threads snooze <ref> -u "tomorrow 09:00"` / `t3ctl threads unsnooze <ref>` |
| Several threads at once (2-5) | `t3ctl threads new -p <project> -m <model> -e <effort> --batch - <<< '["<prompt 1>", {"prompt": "<prompt 2>", "title": "<title>"}]'` → `[{threadId,…}, …]` |
| Create without starting | `t3ctl threads new -p <project> --draft -t "<title>" [--snooze 2h]` |
| Done for now / tidy | `t3ctl threads settle <ref>` (keeps it, leaves inbox), `t3ctl threads archive <ref>`, `t3ctl threads interrupt <ref>` (also stops its delegated tasks; `--keep-tasks` to keep them, `--force` for a run that ignores Stop) |
| Register a repo | `t3ctl projects add <path> [-m model -e effort]` |
| **One-time** prompt later ("in 2h", "tomorrow 09:00", a date) | `t3ctl schedule add --once "<when>" --thread <ref> "<prompt>"` (or `-p <project>` for a new thread) → `{id, schedule:{type:"once",runAt}, nextRunAt}`; `<when>` = `30m`/`2h`, `17:30`, `"tomorrow 09:00"`, ISO. A T3 Code one-time task (needs T3 Code ≥ 0.1.7), queued if the thread is busy; the MCP `schedule_task` tool with a `once` schedule is equivalent. Not `CronCreate`/`ScheduleWakeup` (die with the Claude process). |
| Recurring task (T3 Code scheduler) | `t3ctl schedule add --at HH:MM [--days mon-fri] \| --every 2h \| --cron "0 9 * * 1-5" -p <project> [-m model -e effort -t title] "<prompt>"` → `{id, schedule, nextRunAt}`; a new thread per run. Same objects as the MCP `schedule_task` tools; either is fine. |
| Recurring follow-up into one thread | `t3ctl schedule add --every 1h --thread <ref> "<prompt>"` |
| See / change / cancel | `t3ctl schedule` → `{tasks:[…]}` · `schedule update\|enable\|disable\|run\|remove <ref>` (`update --once <when>` moves a one-time task) |

Long prompts: `printf '%s' "$PROMPT" | t3ctl threads new -p mono -m opus -e high -`  (`-` = read the prompt from stdin).

Errors: any failure exits non-zero and prints `{"error":{"code","message",…}}` on stdout (e.g. `thread_not_found`,
`project_not_found`, `model_unknown`, `invalid_option`, `usage`). Read `code`, not the text.

## Choosing project, model, effort

- Project: match the task's repo (`t3ctl projects` → `workspaceRoot`). Never guess; ask if no project matches.
- Model refs: `opus`, `sonnet`, `fable`, `haiku` are the server's own aliases, so they mean the same as in the app
  (the current generation; `t3ctl models` shows where each points). Config `modelAliases` override them. Older
  versions by name: `opus-4.8`, `"fable 5.1"`, `"sonnet 4.6"`. Codex: `codex/<model>` (see `t3ctl models`).
- Effort: `-e` works for Claude (`effort`) and Codex (`reasoningEffort`). Other model options by raw id:
  `-O serviceTier=priority`, `-O ultracode=true` (repeatable; on `threads new|send`, `schedule add|update`, batch
  items as `"options": {"id": value}`). Don't combine `-e` with `-O effort=…`.
- Model/effort policy unless the task note says otherwise (`t3-model:` / `t3-effort:` frontmatter):
  chores, formatting, docs → `sonnet -e low`; code changes with tests → `opus -e high`;
  research, design, ambiguous scope → `fable -e xhigh`.
- Worktree is the default env for git projects; pass `--env local` only when the task must touch the main checkout.

## Rules

- `needs-approval` / `needs-input`: run `threads pending` and show the user exactly what is being asked. Only
  approve yourself when the user has pre-authorised that class of action for the task; otherwise report and stop.
- Never `interrupt`/`archive` a thread you did not create unless the user names it explicitly.
- Do not send a message to a `running` thread; `wait` first.
- Each `threads new` (without `--draft`) starts a paid agent turn. One thread per task; use `send` for follow-ups.
- `threads new` exits 6 with `{"error":{"code":"duplicate_thread","duplicate":{threadId,title,secondsAgo}}}` when a
  very similar thread was just created in the project. That usually means you (or a repeated user message) already
  started this task: check that thread (`threads show <threadId> -n 1`) and use it. Only if a second thread is
  really wanted and the task is different, create the related threads together with `--batch` (2-5 items), or
  retry after `retryAfterSec`. Prompts from one template ("PR #123" / "PR #124") also count as alike. `rate_limited` (also exit 6) means 5+ threads were created in the project in the
  last minute: stop and check for a loop. Need several threads for one request? Use one `--batch` call.
- Snooze hides a thread; it does not delay or schedule work. For "do X once at <time>" use `schedule add --once`
  (if the server is older than 0.1.7 it exits 7 `incompatible_server`: tell the user to update T3 Code). The
  one-time prompt must be self-contained: the thread may have compacted by then. Recurring
  schedules are the server's too: interval / fixed daily time (+weekdays, server-local time) / webhook; a cron the
  server cannot express exits with `cron_not_expressible`; the server skips an occurrence while the task's
  previous run is still active. Never emulate a one-shot with an interval task plus a delete, or with a
  weekday-limited fixed time: both fire on the wrong days.
- Omitting `-m` uses config `defaults.model` if set, else the project default, else the server default.

## Optional: driving t3ctl from a task tracker

t3ctl does not know about any notes app or tracker. If the user runs tasks from one (Obsidian, a markdown
planner, an issue tracker), the pairing is a convention you keep in that tool:

- Store the thread id on the task (e.g. frontmatter/field `t3-thread: <uuid>`, plus `t3-status`, `t3-updated`).
  `threads new` prints the id as JSON; for scheduled tasks the thread id exists only after a run
  (`schedule show <ref>`: `threadId`).
- Delegate: `t3ctl threads new -p <project> -m <model> -e <effort> -t "<task title>" "<prompt incl. task
  reference + deliverable>"`, then record the id and `t3-status: running` right away.
- Sync loop: `t3ctl threads -i id1,id2,…` for all tracked ids → surface `needs-human` first, then `idle`
  (`t3ctl threads show <id> -n 1`), then `running`; update status fields.
- Close: mark the task done, `t3ctl threads archive <id>`. Archive only threads the tracker references.
- Reverse lookup when an id was lost: `t3ctl threads search "<task title>"`.
