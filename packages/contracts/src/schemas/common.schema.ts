import { z } from "zod";

export const EmptyResponseSchema = z.undefined().or(z.null()).or(z.void());
export const EmailInputSchema = z.string().trim().max(255).toLowerCase().email();

export type EmptyResponse = z.infer<typeof EmptyResponseSchema>;
