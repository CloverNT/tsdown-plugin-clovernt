import type { Logger } from "./logger.ts";
import process from "node:process";

/** Window merging the rebuilds of one edit into one reload request. */
const FLUSH_MS = 100;
/** Remote debug endpoint used when the plugin config does not set one. */
const DEFAULT_DEBUG_URL = "ws://127.0.0.1:19850";
/** Upper bound on connecting and waiting for the `plugins.reload` response. */
const RPC_TIMEOUT_MS = 5_000;
/** Environment variable overriding `RemoteDebugOptions.url`. */
const ENV_DEBUG_URL = "CLOVERNT_DEBUG_URL";
/** Environment variable overriding `RemoteDebugOptions.token`. */
const ENV_DEBUG_TOKEN = "CLOVERNT_DEBUG_TOKEN";

/**
 * Remote debug connection used to reload the plugin after a rebuild.
 * Docs: CloverNT → 开发者选项 → 远程调试, protocol `plugins.reload`.
 */
export interface RemoteDebugOptions {
    /**
     * WebSocket endpoint of the remote debug service.
     * Overridden by `CLOVERNT_DEBUG_URL`.
     * @default "ws://127.0.0.1:19850"
     */
    url?: string;
    /**
     * Access token from `remote-debug.json`; hot reload is disabled when omitted.
     * Overridden by `CLOVERNT_DEBUG_TOKEN`.
     */
    token?: string;
}

/**
 * Reads an environment variable, treating an empty value as unset so a bare
 * `CLOVERNT_DEBUG_TOKEN=` does not enable a token-less connection.
 */
function envValue(name: string): string | undefined {
    const value = process.env[name];
    return value === undefined || value === ""
        ? undefined
        : value;
}

/**
 * Applies the environment overrides on top of the configured options. The environment wins
 * so CI and local shells can supply a current token without editing `tsdown.config.ts`.
 */
export function resolveRemoteDebug(remoteDebug: RemoteDebugOptions | undefined): RemoteDebugOptions | undefined {
    const url = envValue(ENV_DEBUG_URL) ?? remoteDebug?.url;
    const token = envValue(ENV_DEBUG_TOKEN) ?? remoteDebug?.token;
    if (url === undefined && token === undefined) {
        return undefined;
    }
    return { url, token };
}

export interface ReloadOptions {
    /** Connection copied from CloverNT's remote debug settings. */
    remoteDebug: RemoteDebugOptions | undefined;
    /** Value of the `name` parameter; matches the manifest plugin name. */
    plugin: string;
    logger: Logger;
    /**
     * Shared across the per-config hooks so the warning is printed once.
     * @default { warned: false }
     */
    state?: ReloadState;
}

/** Mutable flags shared by every hook of one preset instance. */
export interface ReloadState {
    warned: boolean;
    /** Pending debounce timer; one edit that rebuilds several entries must send once. */
    flush?: ReturnType<typeof setTimeout>;
}

/** Matches the `onSuccess` argument tsdown passes after a build. */
export interface BuildResult { watch?: boolean | string | string[] }

function endpointOf(remoteDebug: RemoteDebugOptions): string | undefined {
    if (remoteDebug.token === undefined || remoteDebug.token.length === 0) {
        return undefined;
    }
    let endpoint: URL;
    try {
        endpoint = new URL(remoteDebug.url ?? DEFAULT_DEBUG_URL);
    }
    catch {
        return undefined;
    }
    endpoint.searchParams.set("token", remoteDebug.token);
    return endpoint.toString();
}

function reloadError(result: Record<string, unknown>): string | undefined {
    if (result.ok !== false) {
        return undefined;
    }
    return typeof result.error === "string" && result.error.length > 0
        ? result.error
        : "the host did not reload the plugin";
}

/**
 * Calls the documented `plugins.reload` JSON-RPC method and waits for its response.
 * The token goes in the query string, which the remote debug service accepts for CLI clients.
 */
async function requestReload(endpoint: string, plugin: string, logger: Logger): Promise<void> {
    await new Promise<void>((resolve) => {
        const socket = new WebSocket(endpoint);
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (message?: string): void => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            if (message !== undefined) {
                logger.warn(message);
            }
            resolve();
        };
        timer = setTimeout(() => {
            socket.close();
            finish(`hot reload timed out after ${RPC_TIMEOUT_MS}ms; reload the plugin manually.`);
        }, RPC_TIMEOUT_MS);

        socket.addEventListener("open", () => {
            socket.send(JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "plugins.reload",
                params: { name: plugin },
            }));
        });
        socket.addEventListener("message", (event) => {
            let payload: unknown;
            try {
                payload = JSON.parse(String(event.data));
            }
            catch {
                return;
            }
            if (typeof payload !== "object" || payload === null) {
                return;
            }
            const message = payload as { id?: unknown; error?: { message?: unknown }; result?: Record<string, unknown> };
            if (message.id !== 1) {
                return;
            }
            if (message.error !== undefined) {
                const detail = typeof message.error.message === "string"
                    ? message.error.message
                    : JSON.stringify(message.error);
                finish(`hot reload failed: ${detail}`);
            }
            else if (message.result !== undefined) {
                const failure = reloadError(message.result);
                finish(failure === undefined
                    ? undefined
                    : `hot reload failed: ${failure}`);
            }
            socket.close();
        });
        socket.addEventListener("close", () => finish());
        socket.addEventListener("error", () => finish("hot reload failed: cannot reach the remote debug service. Is remote debugging enabled and the token current?"));
    });
}

/**
 * Builds the `onSuccess` hook that asks CloverNT to reload the plugin after a rebuild.
 * The initial build has nothing to reload, and one edit that rebuilds both entries is
 * merged into a single request.
 *
 * One hook per tsdown config: each config's first success is its own initial build.
 */
export function createReloadHook({ remoteDebug, plugin, logger, state = { warned: false } }: ReloadOptions): (config: BuildResult) => void {
    let initialBuild = true;
    const resolved = resolveRemoteDebug(remoteDebug);
    const endpoint = resolved === undefined
        ? undefined
        : endpointOf(resolved);

    async function notify(): Promise<void> {
        if (endpoint === undefined) {
            return;
        }
        try {
            await requestReload(endpoint, plugin, logger);
        }
        catch {
            // A malformed or unreachable endpoint must not kill the watcher.
        }
    }

    return (config) => {
        // A one-shot build has nothing to reload and no receiver to warn about.
        if (config.watch === undefined || config.watch === false) {
            return;
        }
        if (initialBuild) {
            initialBuild = false;
            if (endpoint === undefined && !state.warned) {
                state.warned = true;
                logger.warn("Hot reload is unavailable: set remoteDebug.token in tsdown.config.ts or the CLOVERNT_DEBUG_TOKEN environment variable (from CloverNT → 开发者选项 → 远程调试). Changes are rebuilt, but you must reload the plugin manually.");
            }
            return;
        }
        if (endpoint === undefined || state.flush !== undefined) {
            return;
        }
        state.flush = setTimeout(() => {
            state.flush = undefined;
            void notify();
        }, FLUSH_MS);
    };
}
