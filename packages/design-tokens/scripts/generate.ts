import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tokensSchema } from "../src/tokens.schema.js";
import { converter, parse } from "culori";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "../..", "..");
const activePath = resolve(__dirname, "../src/presets/active.json");

const args = process.argv.slice(2);
const isCheck = args.includes("--check");

function oklchToHex(oklch: string): string {
  const c = parse(oklch);
  if (!c) return "#000000";
  // culori parse handles "oklch(...)" strings
  const toRgb = converter("rgb");
  const rgb = toRgb(c);
  if (!rgb) return "#000000";
  const toHex = formatHexSafe(rgb);
  return toHex;
}

function formatHexSafe(rgb: any): string {
  const r = Math.round((rgb.r ?? 0) * 255);
  const g = Math.round((rgb.g ?? 0) * 255);
  const b = Math.round((rgb.b ?? 0) * 255);
  const clamp = (n: number) => Math.max(0, Math.min(255, n));
  const toHex = (n: number) => clamp(n).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToOklch(hex: string): string {
  try {
    const c = parse(hex);
    if (!c) return hex;
    const toOklch = converter("oklch");
    const oklch = toOklch(c);
    if (!oklch) return hex;
    const l = oklch.l ?? 0;
    const cVal = oklch.c ?? 0;
    const h = oklch.h ?? 0;
    // Format with limited precision
    return `oklch(${l.toFixed(3)} ${cVal.toFixed(3)} ${h.toFixed(1)})`;
  } catch {
    return hex;
  }
}

function loadTokens() {
  const raw = readFileSync(activePath, "utf-8");
  const json = JSON.parse(raw);
  const parsed = tokensSchema.safeParse(json);
  if (!parsed.success) {
    console.error("Invalid active.json", parsed.error.format());
    process.exit(1);
  }
  checkContrast(parsed.data);
  return parsed.data;
}

function luminance(hex: string): number {
  const c = parse(hex);
  if (!c) return 0;
  const rgb = converter("rgb")(c);
  if (!rgb) return 0;
  const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const r = toLinear(rgb.r ?? 0);
  const g = toLinear(rgb.g ?? 0);
  const b = toLinear(rgb.b ?? 0);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = luminance(hex1);
  const l2 = luminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function checkContrast(
  tokens: NonNullable<ReturnType<typeof tokensSchema.safeParse>>["data"] & any,
) {
  // Check light/dark primary vs foreground — need hex, so convert oklch to hex first
  const pairs: Array<[string, string, string, number]> = [
    ["light primary", tokens.light.primary, tokens.light["primary-foreground"], 4.5],
    ["dark primary", tokens.dark.primary, tokens.dark["primary-foreground"], 4.5],
    ["light foreground/background", tokens.light.foreground, tokens.light.background, 4.5],
    ["dark foreground/background", tokens.dark.foreground, tokens.dark.background, 4.5],
    ["light card/card-foreground", tokens.light["card-foreground"], tokens.light.card, 4.5],
    ["dark card/card-foreground", tokens.dark["card-foreground"], tokens.dark.card, 4.5],
    ["light secondary", tokens.light["secondary-foreground"], tokens.light.secondary, 4.5],
    ["dark secondary", tokens.dark["secondary-foreground"], tokens.dark.secondary, 4.5],
    ["light muted", tokens.light["muted-foreground"], tokens.light.muted, 3.0],
    ["dark muted", tokens.dark["muted-foreground"], tokens.dark.muted, 3.0],
  ];
  for (const [label, a, b, minRatio] of pairs) {
    if (a.includes("/") || b.includes("/")) continue;
    const hexA = a.startsWith("#") ? a : oklchToHex(a);
    const hexB = b.startsWith("#") ? b : oklchToHex(b);
    const ratio = contrastRatio(hexA, hexB);
    if (ratio < minRatio) {
      console.error(
        `Contrast check failed for ${label}: ${hexA} vs ${hexB} ratio ${ratio.toFixed(2)} < ${minRatio}`,
      );
      process.exit(1);
    }
  }
}

function generateWebCss(tokens: NonNullable<ReturnType<typeof loadTokens>>): string {
  const lightEntries = Object.entries(tokens.light);
  const darkEntries = Object.entries(tokens.dark);
  const lightVars = lightEntries.map(([k, v]) => `    --${k}: ${v};`).join("\n");
  const darkVars = darkEntries.map(([k, v]) => `    --${k}: ${v};`).join("\n");
  const fontVars = [
    `    --font-sans: ${tokens.fonts.sans};`,
    `    --font-heading: ${tokens.fonts.heading};`,
    `    --font-mono: ${tokens.fonts.mono};`,
  ].join("\n");
  const shadowVars = [
    `    --shadow-layered: ${tokens.shadows.layered};`,
    `    --shadow-layered-strong: ${tokens.shadows["layered-strong"]};`,
    `    --shadow-modal: ${tokens.shadows.modal};`,
  ].join("\n");

  return `/* GENERATED — do not edit manually — source: packages/design-tokens/src/presets/active.json — run pnpm theme:generate */
:root {
${lightVars}
    --radius: ${tokens.radius};
${fontVars}
${shadowVars}
}

.dark {
${darkVars}
}
`;
}

function toHexMap(obj: Record<string, string>, mode: "light" | "dark"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v.includes("/")) {
      out[k] = mode === "light" ? "#e5e5e5" : k.includes("sidebar") ? "#2a2a2a" : "#262626";
    } else if (v.startsWith("#")) {
      out[k] = v;
    } else {
      out[k] = oklchToHex(v);
    }
  }
  return out;
}

function generateEmailTs(tokens: NonNullable<ReturnType<typeof loadTokens>>): string {
  // Email clients (Outlook/older Gmail) do not support CSS oklch() colors:
  // emit static sRGB hex values while deriving primary from active.json brand.
  const brandPrimaryHex = tokens.brand.purple.startsWith("#")
    ? tokens.brand.purple
    : oklchToHex(tokens.brand.purple);
  const emailLight = {
    ...toHexMap(tokens.light as Record<string, string>, "light"),
    primary: brandPrimaryHex,
    ring: brandPrimaryHex,
    "sidebar-primary": brandPrimaryHex,
    "sidebar-ring": brandPrimaryHex,
  };
  const emailDark = {
    ...toHexMap(tokens.dark as Record<string, string>, "dark"),
    primary: brandPrimaryHex,
    ring: brandPrimaryHex,
    "sidebar-primary": brandPrimaryHex,
    "sidebar-ring": brandPrimaryHex,
  };

  // Keep email's previous chart/accent mapping but from active
  const shadows = tokens.shadows;
  const fonts = tokens.fonts;
  const brand = tokens.brand;

  return `// GENERATED — do not edit manually — source: packages/design-tokens/src/presets/active.json — run pnpm theme:generate
export const emailTokens = {
  light: {
${Object.entries(emailLight)
  .map(([k, v]) => `    "${k}": "${v}",`)
  .join("\n")}
    "accent-purple": "${brand.purple}",
    "accent-pink": "${brand.pink}",
    "accent-blue": "${brand.blue}",
    "accent-orange": "${brand.orange}",
    "accent-green": "${brand.green}",
    info: "${brand.info}",
    warning: "${brand.warning}",
    success: "${brand.success}",
  },
  dark: {
${Object.entries(emailDark)
  .map(([k, v]) => `    "${k}": "${v}",`)
  .join("\n")}
    "accent-purple": "${brand.purple}",
    "accent-pink": "${brand.pink}",
    "accent-blue": "${brand.blue}",
    "accent-orange": "${brand.orange}",
    "accent-green": "${brand.green}",
    info: "${brand.info}",
    warning: "${brand.warning}",
    success: "${brand.success}",
  },
  radius: "${tokens.radius}",
  fonts: {
    sans: "${fonts.sans}",
    heading: "${fonts.heading}",
    mono: "${fonts.mono}",
  },
  shadows: {
    layered: "${shadows.layered}",
    "layered-strong": "${shadows["layered-strong"]}",
    modal: "${shadows.modal}",
  },
  brand: {
    purple: "${brand.purple}",
    pink: "${brand.pink}",
    blue: "${brand.blue}",
    orange: "${brand.orange}",
    green: "${brand.green}",
    info: "${brand.info}",
    warning: "${brand.warning}",
    success: "${brand.success}",
  },
} as const;

export type EmailTokens = typeof emailTokens;
`;
}

function generateMobileTokens(tokens: NonNullable<ReturnType<typeof loadTokens>>): string {
  const lightHex = toHexMap(tokens.light as Record<string, string>, "light");
  const darkHex = toHexMap(tokens.dark as Record<string, string>, "dark");

  return `// GENERATED — do not edit manually — source: packages/design-tokens/src/presets/active.json — run pnpm theme:generate
export const mobileTokens = {
  light: ${JSON.stringify(lightHex, null, 2)},
  dark: ${JSON.stringify(darkHex, null, 2)},
  radius: "${tokens.radius}",
  fonts: ${JSON.stringify(tokens.fonts, null, 2)},
  shadows: ${JSON.stringify(tokens.shadows, null, 2)},
  brand: ${JSON.stringify(tokens.brand, null, 2)},
} as const;

export type MobileTokens = typeof mobileTokens;
export const lightHex = mobileTokens.light;
export const darkHex = mobileTokens.dark;
`;
}

function generateTailwindTokens(tokens: NonNullable<ReturnType<typeof loadTokens>>): string {
  const lightHex = toHexMap(tokens.light as Record<string, string>, "light");
  const darkHex = toHexMap(tokens.dark as Record<string, string>, "dark");
  // Tailwind needs flat color map for NativeWind; we expose light as primary, dark via separate key
  return `// GENERATED — do not edit manually — source: packages/design-tokens/src/presets/active.json — run pnpm theme:generate
module.exports = {
  light: ${JSON.stringify(lightHex, null, 2)},
  dark: ${JSON.stringify(darkHex, null, 2)},
  brand: ${JSON.stringify(tokens.brand, null, 2)},
  radius: "${tokens.radius}",
};
`;
}

function ensureDir(p: string) {
  mkdirSync(dirname(p), { recursive: true });
}

function main() {
  const tokens = loadTokens();

  const webCss = generateWebCss(tokens);
  const emailTs = generateEmailTs(tokens);
  const mobileTs = generateMobileTokens(tokens);
  const tailwindTokens = generateTailwindTokens(tokens);

  const webPath = resolve(root, "packages/ui/src/styles/tokens.generated.css");
  const emailPath = resolve(root, "packages/email/src/styles/tokens.ts");
  const mobilePath = resolve(root, "apps/mobile/src/theme/tokens.generated.ts");
  const tailwindPath = resolve(root, "apps/mobile/src/theme/tailwind.tokens.generated.js");
  const appJsonPath = resolve(root, "apps/mobile/app.json");

  if (isCheck) {
    let ok = true;
    // Also ensure app.json splash sync
    const appJsonExpectedBg = oklchToHex(tokens.light.background);
    const checks: Array<[string, string]> = [
      [webPath, webCss],
      [emailPath, emailTs],
      [mobilePath, mobileTs],
      [tailwindPath, tailwindTokens],
    ];
    for (const [p, expected] of checks) {
      if (!existsSync(p)) {
        console.error(`Missing generated file: ${p}`);
        ok = false;
        continue;
      }
      const actual = readFileSync(p, "utf-8");
      if (actual !== expected) {
        console.error(`Out of date: ${p} — run pnpm theme:generate`);
        ok = false;
      }
    }
    // Check app.json splash sync
    try {
      const appJson = JSON.parse(readFileSync(appJsonPath, "utf-8"));
      const expectedBg = oklchToHex(tokens.light.background);
      if (
        appJson.expo?.splash?.backgroundColor !== expectedBg ||
        appJson.expo?.android?.adaptiveIcon?.backgroundColor !== expectedBg
      ) {
        console.error(
          `Out of date: ${appJsonPath} splash backgroundColor — run pnpm theme:generate`,
        );
        ok = false;
      }
    } catch (error) {
      console.error(`Failed to verify ${appJsonPath}:`, error);
      ok = false;
    }
    if (!ok) process.exit(1);
    console.log("All generated tokens up to date.");
    return;
  }

  ensureDir(webPath);
  ensureDir(emailPath);
  ensureDir(mobilePath);
  ensureDir(tailwindPath);
  writeFileSync(webPath, webCss);
  writeFileSync(emailPath, emailTs);
  writeFileSync(mobilePath, mobileTs);
  writeFileSync(tailwindPath, tailwindTokens);
  // Sync app.json splash background to light background
  try {
    const appJsonRaw = readFileSync(appJsonPath, "utf-8");
    const appJson = JSON.parse(appJsonRaw);
    const bg = oklchToHex(tokens.light.background);
    if (appJson.expo?.splash) appJson.expo.splash.backgroundColor = bg;
    if (appJson.expo?.android?.adaptiveIcon) appJson.expo.android.adaptiveIcon.backgroundColor = bg;
    writeFileSync(appJsonPath, JSON.stringify(appJson, null, 2) + "\n");
  } catch (error) {
    console.error(`Failed to update ${appJsonPath}:`, error);
    process.exit(1);
  }
  console.log(`Generated:
  - ${webPath}
  - ${emailPath}
  - ${mobilePath}
  - ${tailwindPath}
  - ${appJsonPath} (splash sync)`);
}

main();
