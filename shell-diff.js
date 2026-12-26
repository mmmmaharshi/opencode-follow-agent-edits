// Shell-command path extraction and unified-diff helpers for the server plugin.

import path from "node:path";
import { formatPatch, structuredPatch } from "diff";

function pathLike(value) {
    return /\//.test(value) || /^\.[\w.-]+$/.test(value) || /\.[A-Za-z0-9]{1,10}$/.test(value);
}

// Paths a shell command is likely to create, rewrite, or delete: explicit write targets and
// path-like strings in inline scripts (such as heredoc Python).
export function shellPathCandidates(command) {
    const out = [];
    const seen = new Set();
    const add = (raw) => {
        if (typeof raw !== "string" || out.length >= 64) {
            return;
        }
        const value = raw.trim();
        if (
            value.length < 2 ||
            value.startsWith("&") ||
            value.startsWith("/dev/") ||
            value.startsWith("$") ||
            value.startsWith("-") ||
            value.startsWith("~") ||
            /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
        ) {
            return;
        }
        if (!seen.has(value)) {
            seen.add(value);
            out.push(value);
        }
    };
    const tokens = (text) =>
        (text.match(/"[^"]+"|'[^']+'|[^\s;|&<>()]+/g) || []).map((token) => token.replace(/^["']|["']$/g, ""));
    for (const match of command.matchAll(/(^|[\s;|&(])(?:[12]?>>?)\s*("([^"]+)"|'([^']+)'|([^\s;|&<>()]+))/g)) {
        add(match[3] || match[4] || match[5]);
    }
    for (const match of command.matchAll(/(?:^|[\s;|&(])tee\s+(?:-a\s+)?("([^"]+)"|'([^']+)'|([^\s;|&<>()]+))/g)) {
        add(match[2] || match[3] || match[4]);
    }
    for (const match of command.matchAll(/(?:^|[\s;|&(])sed\s+-i(?:\.\w+)?\s+([^;\n|&]+)/g)) {
        const parts = tokens(match[1]);
        if (parts.length > 0) {
            add(parts[parts.length - 1]);
        }
    }
    for (const match of command.matchAll(/(?:^|[\s;|&(])(?:cp|mv)\s+(?:-[A-Za-z]+\s+)*([^;\n|&]+)/g)) {
        const parts = tokens(match[1]);
        if (parts.length >= 2) {
            add(parts[parts.length - 1]);
        }
    }
    for (const match of command.matchAll(/(?:^|[\s;|&(])rm\s+(?:-[A-Za-z]+\s+)*([^;\n|&]+)/g)) {
        for (const token of tokens(match[1])) {
            add(token);
        }
    }
    for (const match of command.matchAll(/\b(?:open|Path|pathlib\.Path)\(\s*["']([^"']+)["']/g)) {
        add(match[1]);
    }
    for (const match of command.matchAll(/(["'`])([^"'`\n]+)\1/g)) {
        if (pathLike(match[2])) {
            add(match[2]);
        }
    }
    for (const match of command.matchAll(/(?:^|[\s;|&(])(?:touch|truncate\s+-s\s*\d+|mkdir)\s+([^;\n|&]+)/g)) {
        for (const token of tokens(match[1])) {
            add(token);
        }
    }
    return out;
}

export function resolveCandidate(root, base, raw) {
    const abs = path.resolve(base, raw);
    const rel = path.relative(root, abs);
    if (rel === "" || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
        return null;
    }
    return { abs, rel: rel.split(path.sep).join("/") };
}

function whole(file, before, after, status) {
    const header = `Index: ${file}\n${"=".repeat(67)}\n--- ${file}\n+++ ${file}\n`;
    const added = before === "";
    const text = added ? after : before;
    if (text === "") {
        return { file, patch: header, status, additions: 0, deletions: 0 };
    }
    const sign = added ? "+" : "-";
    const ended = text.endsWith("\n");
    const body = ended ? text.slice(0, -1) : text;
    let count = 1;
    for (let index = body.indexOf("\n"); index !== -1; index = body.indexOf("\n", index + 1)) {
        count++;
    }
    const range = added ? `@@ -0,0 +1,${count} @@` : `@@ -1,${count} +0,0 @@`;
    return {
        file,
        patch: `${header}${range}\n${sign}${body.replaceAll("\n", "\n" + sign)}\n${ended ? "" : "\\ No newline at end of file\n"}`,
        status,
        additions: added ? count : 0,
        deletions: added ? 0 : count,
    };
}

// Create a FileDiff.Info-shaped patch from before/after text. Null means the file was absent.
export function createFileDiff(file, before, after) {
    if (before === null && after === null) {
        return null;
    }
    if (before === null) {
        return whole(file, "", after, "added");
    }
    if (after === null) {
        return whole(file, before, "", "deleted");
    }
    if (before === after) {
        return null;
    }
    if (before === "" || after === "") {
        return whole(file, before, after, "modified");
    }
    const patch = structuredPatch(file, file, before, after);
    let additions = 0;
    let deletions = 0;
    for (const hunk of patch.hunks) {
        for (const line of hunk.lines) {
            if (line[0] === "+") {
                additions++;
            } else if (line[0] === "-") {
                deletions++;
            }
        }
    }
    return { file, patch: formatPatch(patch), status: "modified", additions, deletions };
}
