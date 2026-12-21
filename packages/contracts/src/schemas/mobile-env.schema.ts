import { z } from "zod";

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export const mobileEnvSchema = z.object({
  EXPO_PUBLIC_API_URL: z.string().url().refine(isHttpUrl),
  EXPO_PUBLIC_APP_NAME: z.string().trim().min(1).max(100).default("Workspace"),
  EXPO_PUBLIC_EXAMPLE_FEATURES_ENABLED: z
    .preprocess((value) => value === "true" || value === true, z.boolean())
    .default(false),
});

export type MobileEnv = z.infer<typeof mobileEnvSchema>;
