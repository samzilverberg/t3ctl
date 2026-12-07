import type { Command } from "commander";
import { connect, type GlobalOpts } from "../context.js";
import { api, isListedThread } from "../http.js";
import { resolve } from "node:path";
import { matchProject } from "../ops.js";
import { existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import { withAuthRetry } from "../context.js";
import { buildModelSelection, fetchProviders, parseOptionArgs, resolveModel } from "../models.js";
import { collectOption, OPTION_HELP } from "../args.js";
import { uuid } from "../ids.js";
import { CliError } from "../errors.js";
import { emit, renderTable, short } from "../output.js";

export function registerProjects(program: Command) {
  const projects = program.command("projects").alias("project").description("Read projects");

  projects
    .command("list", { isDefault: true })
    .description("List projects with thread counts, pinned first (archived ones only with --all)")
    .option("-a, --all", "include archived projects", false)
    .action(async (o: { all: boolean }) => {
      const { client, format } = await connect(program.opts<GlobalOpts>());
      const shell = await api.shell(client);
      const counts = new Map<string, number>();
      for (const t of shell.threads.filter(isListedThread)) counts.set(t.projectId, (counts.get(t.projectId) ?? 0) + 1);
      const rank = (p: { pinnedAt?: string | null; archivedAt?: string | null }) => (p.archivedAt ? 2 : p.pinnedAt ? 0 : 1);
      const rows = shell.projects.filter((p) => o.all || !p.archivedAt).map((p) => ({ ...p, threadCount: counts.get(p.id) ?? 0 }))
        .sort((a, b) => rank(a) - rank(b) || (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? ""));
      emit(format, rows, () =>
        renderTable(rows.map((p) => ({ id: short(p.id), title: p.title, threads: p.threadCount, state: p.archivedAt ? "archived" : p.pinnedAt ? "pinned" : "", workspaceRoot: p.workspaceRoot })), ["id", "title", "threads", "state", "workspaceRoot"]));
    });

  projects
    .command("show <ref>")
    .description("Show one project (full JSON). <ref> = id, id prefix, title, or workspace root (e.g. .)")
    .action(async (ref: string) => {
      const { client, format } = await connect(program.opts<GlobalOpts>());
      const shell = await api.shell(client);
      const p = matchProject(shell.projects, ref, { includeArchived: true });
      emit(format, p, () => JSON.stringify(p, null, 2));
    });

  projects
    .command("add <path>")
    .description("Register a directory as a project (POST /api/projects/mutate project.create)")
    .option("-t, --title <title>", "project title (default: directory name)")
    .option("-m, --model <ref>", "default model for new threads in this project")
    .option("-e, --effort <level>", "default effort (with --model)")
    .option("-O, --option <id=value>", `default model option (with --model); ${OPTION_HELP}`, collectOption, [])
    .option("--create-dir", "create the directory if missing", false)
    .action(async (path: string, o: { title?: string; model?: string; effort?: string; option: string[]; createDir: boolean }) => {
      const g = program.opts<GlobalOpts>();
      const ctx = await connect(g, { write: true });
      const workspaceRoot = resolve(path);
      if (!o.createDir && (!existsSync(workspaceRoot) || !statSync(workspaceRoot).isDirectory())) throw new Error(`not a directory: ${workspaceRoot} (use --create-dir)`);
      const shell = await withAuthRetry(ctx, g, api.shell);
      const dup = shell.projects.find((p) => p.workspaceRoot === workspaceRoot);
      if (dup) throw new Error(`already a project: ${dup.title} (${dup.id})`);
      let defaultModelSelection: unknown;
      const options = parseOptionArgs(o.option);
      if ((o.effort || options.length) && !o.model) throw new CliError("invalid_option", "-e/--option need --model here (they set the project's default model)", { option: o.effort ? "effort" : "option" });
      if (o.model) {
        const providers = await fetchProviders(ctx.server, ctx.client.token);
        defaultModelSelection = buildModelSelection(resolveModel(providers, o.model), { effort: o.effort, options });
      }
      const projectId = uuid();
      const title = o.title ?? basename(workspaceRoot);
      const project = await withAuthRetry(ctx, g, (c) => api.mutateProject(c, { type: "project.create", commandId: uuid(), projectId, title, workspaceRoot, ...(o.createDir ? { createWorkspaceRootIfMissing: true } : {}), ...(defaultModelSelection ? { defaultModelSelection } : {}) }));
      emit(ctx.format, project, () => `created project ${project.title} (${project.id}) at ${project.workspaceRoot}`);
    });

  projects
    .command("remove <ref>")
    .description("Remove a project from T3 Code (project.delete). Files on disk are untouched. Refuses if it still has threads unless --force.")
    .option("--force", "delete even if the project has threads", false)
    .action(async (ref: string, o: { force: boolean }) => {
      const g = program.opts<GlobalOpts>();
      const ctx = await connect(g, { write: true });
      const shell = await withAuthRetry(ctx, g, api.shell);
      const p = matchProject(shell.projects, ref, { includeArchived: true });
      const n = shell.threads.filter((t) => t.projectId === p.id).length;
      if (n > 0 && !o.force) throw new Error(`project ${p.title} has ${n} active thread(s); pass --force to delete anyway`);
      await withAuthRetry(ctx, g, (c) => api.mutateProject(c, { type: "project.delete", commandId: uuid(), projectId: p.id, ...(o.force ? { force: true } : {}) }));
      emit(ctx.format, { projectId: p.id, title: p.title }, () => `removed project ${p.title} (${p.id})`);
    });
}
