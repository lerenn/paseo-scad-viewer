import { promises as fs } from "node:fs";
import { resolveInside } from "./paths";

export interface ScadParam {
  name: string;
  /** The default, as an OpenSCAD literal. */
  value: string;
  options: { label: string; value: string }[];
}

/**
 * Customizer variables with a choice list, like `part = "lid"; // [lid, side, floor]`. Only the
 * top of the file counts (before the first module or function), as in OpenSCAD's customizer.
 */
export function parseParams(source: string): ScadParam[] {
  const params: ScadParam[] = [];
  for (const line of source.split("\n")) {
    if (/^\s*(module|function)\b/.test(line)) break;
    const match = /^([A-Za-z_]\w*)\s*=\s*([^;]+);\s*\/\/\s*\[(.*)\]\s*$/.exec(line);
    if (!match) continue;
    const [, name, rawDefault, list] = match as unknown as [string, string, string, string];
    const quoted = rawDefault.trim().startsWith('"');
    const items = list.split(",").map((item) => item.trim()).filter(Boolean);
    if (items.length < 2 || (items.length === 1 && items[0]!.includes(":"))) continue;
    // `[min:max]` and `[min:step:max]` are sliders, not choices.
    if (items.length === 1) continue;
    const options = items.map((item) => {
      const [rawValue = "", ...labelParts] = item.split(":");
      const unquoted = rawValue.trim().replace(/^"(.*)"$/, "$1");
      return { label: (labelParts.join(":").trim() || unquoted), value: quoted ? JSON.stringify(unquoted) : unquoted };
    });
    params.push({ name, value: rawDefault.trim(), options });
  }
  return params;
}

export async function readParams(root: string, input: string): Promise<ScadParam[]> {
  return parseParams(await fs.readFile(await resolveInside(root, input), "utf8"));
}

/** Keep only overrides that name a known choice parameter with one of its listed values. */
export function validateOverrides(params: ScadParam[], overrides: Record<string, string> | undefined): Record<string, string> {
  const valid: Record<string, string> = {};
  for (const [name, value] of Object.entries(overrides ?? {})) {
    const param = params.find((candidate) => candidate.name === name);
    if (param && param.options.some((option) => option.value === value)) valid[name] = value;
  }
  return valid;
}
