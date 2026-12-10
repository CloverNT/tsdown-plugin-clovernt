import fs from "node:fs";
import path from "node:path";

/** Module format a JS entry may be declared as. */
export type ManifestModuleFormat = "esm" | "cjs";

/**
 * The generated `clover.json`. Entry paths come from the build options, so they cannot drift
 * from what is written; every other field is passed through untouched.
 */
export interface PluginManifest {
    name: string;
    type: "js";
    version?: string;
    author?: string;
    description?: string;
    format: ManifestModuleFormat;
    entry?: string;
    preloadEntry?: string;
    rendererEntry?: string;
    [key: string]: unknown;
}

/** Keys the preset derives from the build options. */
export const RESERVED_MANIFEST_KEYS = [
    "name",
    "type",
    "format",
    "entry",
    "preloadEntry",
    "rendererEntry",
] as const;

/** `major.minor.patch`; the host rejects suffixes such as `-beta`. */
const VERSION = /^\d+\.\d+\.\d+$/u;

/** Rejects extra manifest fields that would contradict the generated ones. */
export function assertManifestFields(extra: Record<string, unknown> | undefined): void {
    if (extra === undefined) {
        return;
    }
    for (const key of RESERVED_MANIFEST_KEYS) {
        if (key in extra) {
            throw new Error(`[CloverNT] manifest.${key} is derived from the build options; set the top-level option instead.`);
        }
    }
}

/** Validates the fields the host is strict about before anything is built. */
export function assertManifestValues(manifest: PluginManifest): void {
    if (manifest.name === "") {
        throw new Error("[CloverNT] name must not be empty.");
    }
    if (manifest.version !== undefined && !VERSION.test(manifest.version)) {
        throw new Error(`[CloverNT] version "${manifest.version}" must be major.minor.patch.`);
    }
}

/** Writes the manifest next to the built entries; the directory is created on demand. */
export function writeManifest(file: string, manifest: PluginManifest): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 4)}\n`);
}
