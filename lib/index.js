/**
 * @alex-dsh-plugin/open-in-vscode — node half.
 *
 * Two surfaces:
 *  1. Reroute every native path-open gesture to VSCode by wrapping the
 *     Session controller's `openPath` seam. Every open funnels through this
 *     instance property (`session.openWorkspacePath` calls it live), so the
 *     wrapper takes effect process-wide, exactly as the retired apiProxy
 *     `host.openPath` did. Failures fall back to the original native opener,
 *     so a missing VSCode never breaks opening.
 *  2. A trust-fenced RPC channel (`/vscode-open`) the browser half calls for
 *     the sidebar workspace-menu entry. Same native fallback: the menu opens
 *     in VSCode when available, otherwise the system default app.
 *
 * VSCode's own window management provides "focus the window that already
 * has the folder": `code <folder>` reuses it, otherwise opens a new window.
 * @module @alex-dsh-plugin/open-in-vscode
 */
import { spawn } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { homedir } from "node:os";

/** Generic RPC channel the browser half calls (loopback-only). */
const RPC_CHANNEL = "/vscode-open";
/** `code` hands off to a running instance and exits; this bound is defensive. */
const OPEN_TIMEOUT_MS = 15000;

//#region config
/**
 * Normalize the row config. No schema dependency: validate by hand.
 * @param config - raw cordis row config.
 * @returns normalized options.
 */
function readConfig(config) {
	const c = config ?? {};
	if (c.command !== void 0 && (typeof c.command !== "string" || c.command.trim() === "")) throw new Error("@alex-dsh-plugin/open-in-vscode: config.command must be a non-empty string");
	return {
		command: c.command,
		rerouteOpenPath: c.rerouteOpenPath !== false
	};
}
//#endregion

//#region VSCode CLI resolution
/**
 * Find a `code` executable on PATH, skipping shims that belong to other
 * editors (e.g. Cursor installs its own `code`). A shim whose real path
 * lives inside some `.app` bundle that is NOT Visual Studio Code is not the
 * editor this plugin promises.
 * @returns the PATH hit, or null.
 */
function probePathCode() {
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		if (dir === "") continue;
		const candidate = join(dir, process.platform === "win32" ? "code.cmd" : "code");
		if (!existsSync(candidate)) continue;
		try {
			const real = realpathSync(candidate);
			if (/\.app[\\/]/.test(real) && !/Visual Studio Code[^\0]*?\.app[\\/]/i.test(real)) continue;
		} catch {
			/* keep the candidate when realpath fails */
		}
		return candidate;
	}
	return null;
}

/**
 * Resolve the VSCode CLI once per process: explicit config first, then the
 * standard macOS app-bundle CLIs, then a PATH `code` filtered against other
 * editors' shims.
 * @param configured - config.command override.
 * @returns the executable path, or null when VSCode cannot be found.
 */
function resolveCodeCommand(configured) {
	if (configured !== void 0) return configured;
	if (process.platform === "darwin") {
		for (const candidate of [
			"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
			join(homedir(), "Applications/Visual Studio Code.app/Contents/Resources/app/bin/code")
		]) {
			if (existsSync(candidate)) return candidate;
		}
	}
	return probePathCode();
}
//#endregion

//#region target handling
/**
 * Split a `path:line[:column]` suffix when the literal path does not exist
 * but the stripped one does — the shape chat text and tool locations use to
 * point into a file.
 * @param target - the path as received.
 * @returns the existing path plus optional 1-based position.
 */
function splitPositionSuffix(target) {
	if (existsSync(target)) return { path: target };
	const match = /^(.+):(\d+)(?::(\d+))?$/.exec(target);
	if (match !== null && existsSync(match[1])) return {
		path: match[1],
		line: Number(match[2]),
		column: match[3] === void 0 ? void 0 : Number(match[3])
	};
	return { path: target };
}

/**
 * Longest registered-workspace root containing the target (path-segment
 * boundary, so `/a/proj2` does not match root `/a/proj`).
 * @param workspaces - workspaceRegistry.list() snapshot.
 * @param absTarget - absolute target path.
 * @returns the containing workspace root, or undefined.
 */
function findProjectRoot(workspaces, absTarget) {
	let best;
	for (const workspace of workspaces) {
		const root = workspace.path;
		if (typeof root !== "string") continue;
		if (absTarget !== root && !absTarget.startsWith(root.endsWith("/") ? root : `${root}/`)) continue;
		if (best === void 0 || root.length > best.length) best = root;
	}
	return best;
}

/**
 * Spawn the editor and wait for the hand-off (bounded). Array argv only —
 * no shell, no injection surface.
 * @param command - executable.
 * @param args - argv.
 * @param signal - caller lifetime.
 */
function run(command, args, signal) {
	return new Promise((resolvePromise, reject) => {
		let child;
		try {
			child = spawn(command, args, { stdio: "ignore", signal });
		} catch (error) {
			reject(error);
			return;
		}
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`@alex-dsh-plugin/open-in-vscode: editor command timed out: ${command}`));
		}, OPEN_TIMEOUT_MS);
		child.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on("exit", (code) => {
			clearTimeout(timer);
			if (code === 0) resolvePromise();
			else reject(new Error(`@alex-dsh-plugin/open-in-vscode: editor exited with code ${String(code)}: ${command}`));
		});
	});
}

/**
 * Open one target in VSCode. Directories open (or focus) as a project
 * window; files open inside their containing workspace's window, with
 * `--goto` positioning when the target carried `:line[:column]`.
 * @param target - absolute path, optionally with :line[:column].
 * @param options.command - resolved VSCode CLI.
 * @param options.workspaces - workspaceRegistry.list() snapshot.
 * @param options.signal - caller lifetime.
 */
async function openInVscode(target, options) {
	const { path, line, column } = splitPositionSuffix(target);
	const args = [];
	if (existsSync(path) && statSync(path).isDirectory()) {
		args.push(path);
	} else {
		const root = findProjectRoot(options.workspaces, path);
		if (root !== void 0) args.push(root);
		if (line !== void 0) args.push("--goto", `${path}:${String(line)}${column === void 0 ? "" : `:${String(column)}`}`);
		else args.push(path);
	}
	await run(options.command, args, options.signal);
}
//#endregion

//#region plugin
/** Services this host half waits for before activating. */
const inject = ["connection", "workspaceRegistry", "sessionController"];

/**
 * Host plugin body.
 * @param ctx - host cordis context.
 * @param rawConfig - cordis row config.
 */
function apply(ctx, rawConfig) {
	const config = readConfig(rawConfig);
	/** Lazily resolved CLI; null means "probed, not found" (probe once). */
	let command;
	const requireCommand = () => {
		if (command === void 0) command = resolveCodeCommand(config.command);
		if (command === null) throw new Error("@alex-dsh-plugin/open-in-vscode: VSCode CLI not found (set the row's config.command to the editor's `code` executable)");
		return command;
	};
	const workspaces = () => ctx.workspaceRegistry.list();
	/** The Session controller's opener seam; patched for F2, always native. */
	const session = ctx.sessionController;
	const nativeOpen = session.openPath;

	/**
	 * Open one path in VSCode, falling back to the captured native opener when
	 * the editor is missing or the hand-off fails. Shared by F1 and F2 so both
	 * surfaces degrade identically.
	 * @param path - absolute target path.
	 * @param signal - caller lifetime.
	 */
	const openWithFallback = async (path, signal) => {
		try {
			await openInVscode(path, { command: requireCommand(), workspaces: workspaces(), signal });
		} catch (error) {
			ctx.logger.warn(`@alex-dsh-plugin/open-in-vscode: VSCode open failed, falling back to the native opener: ${error instanceof Error ? error.message : String(error)}`);
			await nativeOpen(path, signal);
		}
	};

	// F1: explicit workspace opens from the sidebar menu. Connection applies
	// the Host/Origin fence and browser authentication to every physical
	// route, so this channel inherits the same trust tier as the openPath
	// surface it mirrors.
	ctx.connection.rpc.handle(RPC_CHANNEL, async (endpoint, payload, signal) => {
		if (endpoint !== "open") return { ok: false, error: { code: "vscode-open/unknown-endpoint", message: `unknown endpoint ${JSON.stringify(endpoint)}`, details: {} } };
		const path = payload?.path;
		if (typeof path !== "string" || !isAbsolute(path)) return { ok: false, error: { code: "vscode-open/bad-path", message: "payload.path must be an absolute path", details: {} } };
		try {
			await openWithFallback(path, signal);
		} catch (error) {
			return { ok: false, error: { code: "vscode-open/open-failed", message: error instanceof Error ? error.message : String(error), details: {} } };
		}
		return { ok: true, value: { opened: true } };
	});

	// F2: reroute every native path-open gesture to VSCode. The Session
	// controller reads `this.openPath` at dispatch time and the injected
	// instance IS the one the gateway dispatches to, so replacing the property
	// takes effect process-wide.
	if (config.rerouteOpenPath) {
		session.openPath = (path, signal) => openWithFallback(path, signal);
		ctx.effect(() => () => {
			session.openPath = nativeOpen;
		}, "@alex-dsh-plugin/open-in-vscode: restore sessionController.openPath");
	}
}

export { apply, inject };
