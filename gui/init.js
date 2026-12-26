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
    const enabled = Store.SessionValue("enabled", false);
    const changed = ctx.CreateSignal();
    // Latest edit per routed session: the native diff document and the first edited path.
    const edits = new Map();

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

    function show(sessionId, files) {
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
            return;
        }
        let doc;
        try {
            doc = Diff.FromPatch(patches.join("\n"));
        } catch (error) {
            console.warn("Follow Agent: could not show diff", error);
            return;
        }
        clear(sessionId);
        edits.set(sessionId, { doc, path });
        changed.Fire();
        Layout.OpenPanel("edits", { sessionId });
    }

    Server.OnEvent("session.tool.success").Connect((event) => {
        const data = event && event.data;
        if (!data || typeof data.sessionID !== "string") {
            return;
        }
        const session = routedFor(data.sessionID);
        if (!session || !enabled.Get(session.id)) {
            return;
        }
        const files = data.metadata && Array.isArray(data.metadata.files) ? data.metadata.files : [];
        show(session.id, files);
    });

    ctx.Disposing.Connect(() => {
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
                    key: `follow-diff:${state.path}`,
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
