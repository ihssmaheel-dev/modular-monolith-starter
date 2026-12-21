import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { ZodType } from "zod";
import type { ApiClientOptions, ApiResponse } from "./types";
import {
  createIdempotencyKey,
  getAuthorizationHeader,
  getTransferHeaders,
  readCookie,
  throwIfAborted,
} from "./utils";
import { createRefreshCoordinator } from "./auth/refresh-coordinator";
import {
  createAuthClient,
  createFilesClient,
  createNotesClient,
  createNotificationsClient,
  createPrivacyClient,
  createTelemetryClient,
  createTenancyClient,
  createUsersClient,
} from "./subclients";
import { createOrpcClient } from "./orpc";
import { invalidResponseError, parseError } from "./response";
import { captureRequestScope, discardSupersededResponse } from "./auth/request-scope";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createApiClient(baseUrl: string, options: ApiClientOptions = {}) {
  const coordinator = createRefreshCoordinator(baseUrl, options);

  const authenticatedFetch = async <T>(
    path: string,
    init: RequestInit = {},
    schema?: ZodType<T>,
  ): Promise<ApiResponse<T>> => {
    const isCurrentScope = captureRequestScope(options);
    const method = (init.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "accept-language": options.getLocale?.() ?? "en",
      ...((init.headers as Record<string, string>) ?? {}),
    };

    const auth = getAuthorizationHeader(options);
    if (auth && !headers.authorization) headers.authorization = auth;

    const tenantId = options.getTenantId?.();
    if (tenantId && !headers["x-tenant-id"]) headers["x-tenant-id"] = tenantId;

    if (MUTATING_METHODS.has(method) && !headers["idempotency-key"]) {
      headers["idempotency-key"] = createIdempotencyKey();
    }
    if (MUTATING_METHODS.has(method) && !headers["x-xsrf-token"]) {
      const csrf = readCookie("XSRF-TOKEN");
      if (csrf) headers["x-xsrf-token"] = csrf;
    }

    const url = `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
    let res = await fetch(url, { ...init, headers, credentials: "include" });
    throwIfAborted(init.signal);
    if (!isCurrentScope()) res = await discardSupersededResponse(res);

    const normalizedPath = path.replace(/^\/+/, "");
    const canRefresh =
      normalizedPath === "auth/me" ||
      (!normalizedPath.startsWith("auth/") && !normalizedPath.startsWith("telemetry/"));
    if (
      res.status === 401 &&
      canRefresh &&
      isCurrentScope() &&
      !(init.body instanceof ReadableStream)
    ) {
      const outcome = await coordinator.refresh();
      throwIfAborted(init.signal);
      if (!isCurrentScope()) {
        res = await discardSupersededResponse(res);
        return { status: 401, body: null as T, error: parseError(null, res.headers, 401) };
      }
      if (outcome.kind !== "refreshed") {
        if (outcome.kind === "invalid_session" || outcome.kind === "unsupported") {
          await coordinator.handleFailure();
        }
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        return {
          status: res.status,
          body: body as T,
          error: parseError(body, res.headers, res.status),
        };
      }

      const accessToken = outcome.response?.accessToken ?? options.getAccessToken?.();
      if (accessToken) headers.authorization = `Bearer ${accessToken}`;
      if (MUTATING_METHODS.has(method)) {
        const csrf = readCookie("XSRF-TOKEN");
        if (csrf) headers["x-xsrf-token"] = csrf;
      }
      await res.body?.cancel();
      res = await fetch(url, { ...init, headers, credentials: "include" });
      throwIfAborted(init.signal);
      if (!isCurrentScope()) res = await discardSupersededResponse(res);
    }

    let body: unknown = null;
    if (res.status !== 204) {
      try {
        body = await res.json();
      } catch {
        body = null;
      }
    }

    if (res.ok && res.status !== 204 && schema) {
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        const reqId = res.headers.get("x-request-id") ?? "client";
        return {
          status: 502,
          body: null as T,
          error: invalidResponseError(reqId),
        };
      }
      body = parsed.data;
    }

    return {
      status: res.status,
      body: body as T,
      ...(res.ok ? {} : { error: parseError(body, res.headers, res.status) }),
    };
  };

  const orpcClient = createOrpcClient(baseUrl, options, coordinator);
  const orpc = createTanstackQueryUtils(orpcClient);

  return {
    auth: createAuthClient(authenticatedFetch, orpcClient),
    files: createFilesClient(authenticatedFetch, orpcClient),
    notes: createNotesClient(authenticatedFetch, orpcClient),
    privacy: createPrivacyClient(authenticatedFetch, orpcClient),
    notifications: createNotificationsClient(authenticatedFetch, orpcClient),
    telemetry: createTelemetryClient(authenticatedFetch),
    tenancy: createTenancyClient(authenticatedFetch, orpcClient, options.getTenantId),
    users: createUsersClient(authenticatedFetch, orpcClient),
    orpc,
    client: orpcClient,
    getTransferHeaders: (isMutating?: boolean) => getTransferHeaders(options, isMutating),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
export * from "./types";
export * from "./utils";
export * from "./auth/refresh-coordinator";
export * from "./subclients";
export { createOrpcClient } from "./orpc";
export { createTanstackQueryUtils };
