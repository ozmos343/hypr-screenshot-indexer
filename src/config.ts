/**
 * config.ts — paths, API key resolution, and model selection.
 *
 * Model selection has no hardcoded names (see model_negotiation.ts for
 * the full rationale). SCREENSHOT_MODEL is an explicit operator pin,
 * used verbatim. Unset, the model is negotiated at call time: cheapest
 * advertised Gemini model clearing the vision capability floor below.
 * The old env-fallback default named a model the provider retired,
 * which is the failure this replaces.
 *
 * `config.model` holds the pin or the last negotiated model ("" before
 * first resolution when unpinned). Callers must go through
 * resolveModel() rather than reading config.model directly, so an
 * unresolved "" can never reach a request URL.
 */
import * as path from "path";
import * as os from "os";
import * as fs from "fs";
import {
  negotiateModel,
  DEFAULT_CACHE_TTL_MS,
  type CapabilityFloor,
} from "./model_negotiation";

export interface ScreenshotConfig {
  apiKey: string;
  /** Explicit pin or last negotiated model id; "" until resolved. */
  model: string;
  screenshotsDir: string;
  clipDir: string;
  fullDir: string;
  dataDir: string;
  dbPath: string;
  jsonlPath: string;
  /** Disk cache for the advertised models list. */
  modelCacheFile: string;
  modelCacheTtlMs: number;
}

const HOME = os.homedir();
const CONFIG_DIR = path.join(HOME, ".config/hypr/screenshot-indexer");
const ENV_FILE = path.join(CONFIG_DIR, ".env");

/**
 * Capability floor for what vision.ts actually sends: up to two inline
 * PNGs (crop + fullscreen context) plus a system instruction, with a
 * JSON reply carrying slug/summary/OCR text/tags. Hence the image
 * modality hint and an output floor that leaves room for OCR text.
 */
export const MODEL_FLOOR: CapabilityFloor = {
  minInputTokens: 32768,
  minOutputTokens: 2048,
  modalityHint: "image",
  purpose: "screenshot vision analysis",
};

const PIN_HINT = "set SCREENSHOT_MODEL=<model-id>";

function resolveApiKey(): string {
  if (fs.existsSync(ENV_FILE)) {
    const content = fs.readFileSync(ENV_FILE, "utf-8");
    const m = content.match(/^\s*GEMINI_API_KEY\s*=\s*["']?([^"'\r\n]+)["']?/m);
    if (m && m[1] && !m[1].startsWith("your_")) {
      return m[1].trim();
    }
  }
  if (process.env.SCREENSHOT_GEMINI_API_KEY) {
    return process.env.SCREENSHOT_GEMINI_API_KEY.trim();
  }
  if (process.env.GEMINI_API_KEY) {
    return process.env.GEMINI_API_KEY.trim();
  }
  throw new Error("GEMINI_API_KEY not configured in ~/.config/hypr/screenshot-indexer/.env");
}

function resolveCacheTtlMs(): number {
  const raw = process.env.SCREENSHOT_MODEL_CACHE_TTL_MS;
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_CACHE_TTL_MS;
}

const ssBaseDir = process.env.SCREENSHOTS_DIR || path.join(HOME, "ss");
const dataDir = process.env.SCREENSHOTS_DATA_DIR || path.join(HOME, ".local/share/screenshots");

export const config: ScreenshotConfig = {
  apiKey: "", // lazily resolved
  model: process.env.SCREENSHOT_MODEL?.trim() || "",
  screenshotsDir: ssBaseDir,
  clipDir: path.join(ssBaseDir, "clip"),
  fullDir: path.join(ssBaseDir, "full"),
  dataDir: dataDir,
  dbPath: path.join(dataDir, "screenshots.db"),
  jsonlPath: path.join(dataDir, "index.jsonl"),
  modelCacheFile:
    process.env.SCREENSHOT_MODEL_CACHE || path.join(CONFIG_DIR, "models-cache.json"),
  modelCacheTtlMs: resolveCacheTtlMs(),
};

export function getApiKey(): string {
  if (!config.apiKey) {
    config.apiKey = resolveApiKey();
  }
  return config.apiKey;
}

/**
 * Resolve the model to call: SCREENSHOT_MODEL pin verbatim, else the
 * cheapest negotiated model clearing the vision floor. Throws a clear
 * error (naming the pin) when negotiation cannot produce a model;
 * never falls back to an invented name. The worker's existing error
 * path saves the screenshot unindexed, so a negotiation failure loses
 * the indexing, not the capture.
 */
export async function resolveModel(apiKey: string = getApiKey()): Promise<string> {
  const pinned = process.env.SCREENSHOT_MODEL?.trim();
  if (pinned) {
    config.model = pinned;
    return pinned;
  }
  const { model } = await negotiateModel({
    apiKey,
    floor: MODEL_FLOOR,
    cacheFile: config.modelCacheFile,
    cacheTtlMs: config.modelCacheTtlMs,
    pinHint: PIN_HINT,
  });
  config.model = model.id;
  return model.id;
}
