// Server half: attach file patches to shell tool results so the GUI follows shell edits
// through the same metadata.files path as edit/write tools.

import { Plugin } from "@opencode/plugin";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { createFileDiff, resolveCandidate, shellPathCandidates } from "./shell-diff.js";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES = 64;

async function readSnapshot(abs) {
    try {
        const info = await stat(abs);
        if (!info.isFile() || info.size > MAX_FILE_BYTES) {
            return { ok: false };
        }
        const data = await readFile(abs);
        if (data.includes(0)) {
            return { ok: false };
        }
        return { ok: true, text: data.toString("utf8") };
    } catch (error) {
        if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
            return { ok: true, text: null };
        }
        return { ok: false };
    }
}

function workspaceBase(root, workdir) {
    const base = path.resolve(root, typeof workdir === "string" && workdir !== "" ? workdir : ".");
    const rel = path.relative(root, base);
    if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
        return null;
    }
    return base;
}

export default Plugin.define({
    id: "opencode-follow-agent-edits",
    async setup(ctx) {
        const root = ctx.location.directory;
        const calls = new Map();

        await ctx.tool.hook("execute.before", async (event) => {
            if (event.tool !== "shell") {
                return;
            }
            const input = event.input && typeof event.input === "object" ? event.input : {};
            const command = typeof input.command === "string" ? input.command : "";
            if (command === "") {
                return;
            }
            const base = workspaceBase(root, input.workdir);
            if (!base) {
                return;
            }
            const candidates = [];
            const seen = new Set();
            for (const raw of shellPathCandidates(command)) {
                const resolved = resolveCandidate(root, base, raw);
                if (!resolved || seen.has(resolved.abs)) {
                    continue;
                }
                seen.add(resolved.abs);
                candidates.push(resolved);
                if (candidates.length >= MAX_FILES) {
                    break;
                }
            }
            if (candidates.length === 0) {
                return;
            }
            const snapshots = await Promise.all(
                candidates.map(async (candidate) => ({ ...candidate, snapshot: await readSnapshot(candidate.abs) }))
            );
            calls.set(event.id, snapshots);
            while (calls.size > 128) {
                calls.delete(calls.keys().next().value);
            }
        });

        await ctx.tool.hook("execute.after", async (event) => {
            const snapshots = calls.get(event.id);
            if (!snapshots) {
                return;
            }
            calls.delete(event.id);
            if (event.status !== "completed" || !event.result) {
                return;
            }
            const files = [];
            for (const candidate of snapshots) {
                if (!candidate.snapshot.ok) {
                    continue;
                }
                const after = await readSnapshot(candidate.abs);
                if (!after.ok) {
                    continue;
                }
                const diff = createFileDiff(candidate.rel, candidate.snapshot.text, after.text);
                if (diff) {
                    files.push(diff);
                }
            }
            if (files.length === 0) {
                return;
            }
            const metadata = event.result.metadata && typeof event.result.metadata === "object" ? event.result.metadata : {};
            event.result = {
                ...event.result,
                metadata: { ...metadata, files },
            };
        });

        return () => {
            calls.clear();
        };
    },
});
