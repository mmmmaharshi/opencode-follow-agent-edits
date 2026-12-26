// Follow Agent: show each file the agent edits as a native diff in the session side panel.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const Store = ctx.GetService("Store");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Layout = ctx.GetService("Layout");
    const Diff = ctx.GetService("Diff");
    const Workspace = ctx.GetService("Workspace");
    const enabled = Store.SessionValue("enabled", false);
    const changed = ctx.CreateSignal();
    // Latest edit per routed session: the native diff document and the first edited path.
    const edits = new Map();
    // File tools whose result carries no patch: snapshot the file before the tool runs.
    const calls = new Map();
    const generations = new Map();
    let generation = 0;

    function clear(sessionId) {
        const state = edits.get(sessionId);
        if (!state) {
            return;
        }
        state.doc.Close();
        edits.delete(sessionId);
    }

    function setEnabled(sessionId, on) {
        if (typeof sessionId !== "string" || sessionId === "") {
            return;
        }
        enabled.Set(sessionId, on);
        if (on) {
            Layout.OpenPanel("edits", { sessionId });
        } else {
            Layout.ClosePanel("edits", { sessionId });
            clear(sessionId);
        }
        changed.Fire();
    }

    // The routed session to follow for `sessionId`: itself, or an ancestor that reaches it
    // (a subagent's edits land in its parent's workspace).
    function routedFor(sessionId) {
        const routed = Sessions.Routed();
        if (!routed) {
            return null;
        }
        if (sessionId === routed.id) {
            return routed;
        }
        let session = Sessions.Get(sessionId);
        for (let i = 0; session && i < 8; i++) {
            if (session.parentId === routed.id) {
                return routed;
            }
            session = session.parentId ? Sessions.Get(session.parentId) : null;
        }
        return null;
    }

    function begin(sessionId) {
        generation += 1;
        generations.set(sessionId, generation);
        return generation;
    }

    function apply(sessionId, doc, path) {
        clear(sessionId);
        edits.set(sessionId, { doc, path });
        changed.Fire();
        Layout.OpenPanel("edits", { sessionId });
    }

    function readFile(path) {
        return new Promise((resolve) => {
            task.spawn(async () => {
                try {
                    const res = await Workspace.ReadFileAsync(path);
                    resolve(res && typeof res.text === "string" ? res.text : null);
                } catch {
                    resolve(null);
                }
            });
        });
    }

    // Turn snapshot diff: map of workspace-relative file path to patch, or null when unavailable.
    function fetchTurnDiff(sessionId) {
        return new Promise((resolve) => {
            task.spawn(async () => {
                try {
                    const res = await Server.RequestAsync(
                        "GET",
                        `/api/session/${Server.EncodeUri(sessionId)}/diff`
                    );
                    const list = res && res.ok && res.json && Array.isArray(res.json.data) ? res.json.data : null;
                    if (!list) {
                        resolve(null);
                        return;
                    }
                    const map = new Map();
                    for (const file of list) {
                        if (file && typeof file.file === "string" && typeof file.patch === "string") {
                            map.set(file.file, file.patch);
                        }
                    }
                    resolve(map);
                } catch {
                    resolve(null);
                }
            });
        });
    }

    function showPatches(sessionId, files) {
        const patches = [];
        let path = "";
        for (const file of files) {
            if (file && typeof file.file === "string" && typeof file.patch === "string" && file.patch.trim() !== "") {
                if (patches.length === 0) {
                    path = file.file;
                }
                patches.push(file.patch);
            }
        }
        if (patches.length === 0) {
            return false;
        }
        let doc;
        try {
            doc = Diff.FromPatch(patches.join("\n"));
        } catch (error) {
            console.warn("Follow Agent: could not show diff", error);
            return false;
        }
        begin(sessionId);
        apply(sessionId, doc, path);
        return true;
    }

    function showFileDiffs(sessionId, files) {
        if (files.length === 0) {
            return false;
        }
        let doc;
        try {
            doc = Diff.FromFiles(files);
        } catch (error) {
            console.warn("Follow Agent: could not show diff", error);
            return false;
        }
        begin(sessionId);
        apply(sessionId, doc, files[0].path);
        return true;
    }

    // Paths a shell command is likely to create, rewrite, or delete: explicit write targets
    // and path-like strings in inline scripts (such as heredoc Python).
    function shellPathCandidates(command) {
        const out = [];
        const seen = new Set();
        const add = (raw) => {
            if (typeof raw !== "string" || out.length >= 64) {
                return;
            }
            let value = raw.trim();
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
        const pathLike = (value) => /[\\/]/.test(value) || /^\.[\w.-]+$/.test(value) || /\.[A-Za-z0-9]{1,10}$/.test(value);
        for (const match of command.matchAll(/(^|[\s;|&(])(?:1?>>?)\s*("([^"]+)"|'([^']+)'|([^\s;|&<>()]+))/g)) {
            add(match[3] || match[4] || match[5]);
        }
        for (const match of command.matchAll(/(?:^|[\s;|&(])tee\s+(?:-a\s+)?("([^"]+)"|'([^']+)'|([^\s;|&<>()]+))/g)) {
            add(match[2] || match[3] || match[4]);
        }
        for (const match of command.matchAll(/(?:^|[\s;|&(])sed\s+-i(?:\.\w+)?\s+(.*)$/gm)) {
            const parts = match[1].trim().split(/\s+/).filter(Boolean);
            if (parts.length > 0) {
                add(parts[parts.length - 1].replace(/^["']|["']$/g, ""));
            }
        }
        for (const match of command.matchAll(/(?:^|[\s;|&(])(?:cp|mv)\s+(?:-[A-Za-z]+\s+)*(.*)$/gm)) {
            const parts = match[1].trim().split(/\s+/).filter(Boolean);
            if (parts.length >= 2) {
                add(parts[parts.length - 1].replace(/^["']|["']$/g, ""));
            }
        }
        for (const match of command.matchAll(/(?:^|[\s;|&(])rm\s+(?:-[A-Za-z]+\s+)*([^;\n|&]+)/g)) {
            for (const token of match[1].match(/"[^"]+"|'[^']+'|[^\s;|&<>()]+/g) || []) {
                add(token.replace(/^["']|["']$/g, ""));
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
            for (const token of match[1].match(/"[^"]+"|'[^']+'|[^\s;|&<>()]+/g) || []) {
                add(token.replace(/^["']|["']$/g, ""));
            }
        }
        return out;
    }

    // Tools without a patch in their result (such as `write`): diff the file against the
    // snapshot read when the tool was called.
    function showFromCall(session, call) {
        const token = begin(session.id);
        task.spawn(async () => {
            let before = await call.before;
            let after = await readFile(call.path);
            if (generations.get(session.id) !== token) {
                return;
            }
            if (after === null && typeof call.content === "string") {
                after = call.content;
            }
            const added = before === null && after !== null;
            const deleted = before !== null && after === null;
            if (added ? after === "" : deleted ? before === "" : after === null || after === before) {
                return;
            }
            const display = Workspace.Relative(call.path, session.directory) || call.path;
            const file = { path: display, before: before === null ? "" : before, after: after === null ? "" : after };
            if (added) {
                file.status = "added";
            } else if (deleted) {
                file.status = "deleted";
            }
            let doc;
            try {
                doc = Diff.FromFiles([file]);
            } catch (error) {
                console.warn("Follow Agent: could not show diff", error);
                return;
            }
            if (generations.get(session.id) !== token) {
                doc.Close();
                return;
            }
            apply(session.id, doc, display);
        });
    }

    // Shell tools carry no file result: diff command candidates before/after, then fall back to
    // the session's turn snapshot diff for files the command text did not name.
    function showFromShell(session, call) {
        const token = begin(session.id);
        task.spawn(async () => {
            const beforeDiff = await call.diff;
            const afterDiff = await fetchTurnDiff(call.sourceSessionId);
            const local = [];
            const seen = new Set();
            for (const candidate of call.files) {
                const before = await candidate.before;
                const after = await readFile(candidate.path);
                if (before === after) {
                    continue;
                }
                const display = Workspace.Relative(candidate.path, session.directory) || candidate.path;
                if (seen.has(display)) {
                    continue;
                }
                seen.add(display);
                const file = { path: display, before: before === null ? "" : before, after: after === null ? "" : after };
                if (before === null) {
                    file.status = "added";
                } else if (after === null) {
                    file.status = "deleted";
                }
                local.push(file);
            }
            if (generations.get(session.id) !== token) {
                return;
            }
            if (local.length > 0) {
                showFileDiffs(session.id, local);
                return;
            }
            if (!afterDiff || afterDiff.size === 0) {
                return;
            }
            const changed = [];
            for (const [file, patch] of afterDiff) {
                if (!beforeDiff || beforeDiff.get(file) !== patch) {
                    changed.push({ file, patch });
                }
            }
            if (changed.length > 0) {
                showPatches(session.id, changed);
            }
        });
    }

    Server.OnEvent("session.tool.called").Connect((event) => {
        const data = event && event.data;
        if (!data || typeof data.id !== "string" || typeof data.sessionID !== "string") {
            return;
        }
        const session = routedFor(data.sessionID);
        if (!session || !enabled.Get(session.id)) {
            return;
        }
        const input = data.input && typeof data.input === "object" ? data.input : {};
        const path = typeof input.path === "string" && input.path !== "" ? input.path : null;
        const content = typeof input.content === "string" ? input.content : null;
        const writes = typeof input.oldString === "string" || typeof input.newString === "string";
        const command = typeof input.command === "string" && input.command !== "" ? input.command : null;
        if (!path && !command) {
            return;
        }
        if (path && (content !== null || writes)) {
            calls.set(data.id, { sessionId: session.id, path, content, before: readFile(path) });
        } else if (command) {
            calls.set(data.id, {
                sessionId: session.id,
                sourceSessionId: data.sessionID,
                command,
                diff: fetchTurnDiff(data.sessionID),
                files: shellPathCandidates(command).map((file) => ({ path: file, before: readFile(file) })),
            });
        } else {
            return;
        }
        while (calls.size > 128) {
            calls.delete(calls.keys().next().value);
        }
    });

    Server.OnEvent("session.tool.success").Connect((event) => {
        const data = event && event.data;
        if (!data || typeof data.sessionID !== "string") {
            return;
        }
        const session = routedFor(data.sessionID);
        if (!session) {
            return;
        }
        const call = typeof data.id === "string" ? calls.get(data.id) : null;
        if (typeof data.id === "string") {
            calls.delete(data.id);
        }
        if (!enabled.Get(session.id)) {
            return;
        }
        const files = data.metadata && Array.isArray(data.metadata.files) ? data.metadata.files : [];
        if (showPatches(session.id, files)) {
            return;
        }
        if (!call || call.sessionId !== session.id) {
            return;
        }
        if (call.command) {
            showFromShell(session, call);
        } else {
            showFromCall(session, call);
        }
    });

    Server.OnEvent("session.tool.failed").Connect((event) => {
        const data = event && event.data;
        if (data && typeof data.id === "string") {
            calls.delete(data.id);
        }
    });

    ctx.Disposing.Connect(() => {
        calls.clear();
        for (const sessionId of [...edits.keys()]) {
            clear(sessionId);
        }
    });

    ctx.AddPanel({
        id: "edits",
        title: I18n.T("panel.title"),
        icon: "review",
        launcher: false,
        render(view, props) {
            const tick = changed.Version();
            const state = edits.get(props.sessionId);
            const docVersion = state ? state.doc.Version() : -1;
            return view.Memo("follow-edits", `${props.sessionId}:${tick}:${docVersion}:${state ? state.path : ""}`, () => {
                if (!state) {
                    return ui.col({ w: "full", h: "full", pad: 16, align: "center", justify: "center" }, [
                        ui.text(I18n.T("panel.waiting"), { size: 13, color: "text-weak", wrap: true }),
                    ]);
                }
                return ui.diffView({
                    diff: state.doc,
                    mode: "unified",
                    expand: true,
                    w: "full",
                    h: "full",
                    grow: 1,
                });
            });
        },
    });

    ctx.AddComposerPill({
        id: "follow",
        order: 20,
        show(props) {
            const on = enabled.Get(props.sessionId);
            return {
                label: I18n.T(on ? "pill.following" : "pill.follow"),
                title: I18n.T(on ? "pill.title.on" : "pill.title.off"),
                icon: "bullseye",
                tone: on ? "accent" : undefined,
            };
        },
        run(props) {
            setEnabled(props.sessionId, !enabled.Get(props.sessionId));
        },
    });

    ctx.AddCommand({
        id: "toggle",
        title: I18n.T("command.toggle"),
        description: I18n.T("command.description"),
        keywords: "follow agent zed edits lines files side panel",
        section: "session",
        requiresSession: true,
        run() {
            const routed = Sessions.Routed();
            if (routed) {
                setEnabled(routed.id, !enabled.Get(routed.id));
            }
            return null;
        },
    });
});
