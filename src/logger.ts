import process from "node:process";
import { styleText } from "node:util";

const PREFIX = "[CloverNT]";

export interface Logger {
    info: (message: string) => void;
    success: (message: string) => void;
    warn: (message: string) => void;
    error: (message: string) => void;
}

/** Prefixes one line with the plugin namespace, keeping the level color. */
function line(message: string, color: Parameters<typeof styleText>[0]): string {
    return `${styleText(color, PREFIX)} ${message}`;
}

/** Default logger: every message from the preset goes through this one shape. */
export const logger: Logger = {
    info(message) {
        process.stdout.write(`${line(message, "gray")}\n`);
    },
    success(message) {
        process.stdout.write(`${line(message, "green")}\n`);
    },
    warn(message) {
        process.stderr.write(`${line(message, "yellow")}\n`);
    },
    error(message) {
        process.stderr.write(`${line(message, "red")}\n`);
    },
};

/**
 * Creates a logger with the same prefix but its own sink.
 * @example
 * const log = createLogger((level, text) => process.stderr.write(`${level} ${text}\n`));
 */
export function createLogger(
    write: (level: keyof Logger, message: string) => void,
): Logger {
    return {
        info: message => write("info", line(message, "gray")),
        success: message => write("success", line(message, "green")),
        warn: message => write("warn", line(message, "yellow")),
        error: message => write("error", line(message, "red")),
    };
}
