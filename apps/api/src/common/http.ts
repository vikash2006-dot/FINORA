import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

type TrackedRequest = Request & { requestId: string };
const logger = new Logger("HTTP");
export function correlation(
  request: TrackedRequest,
  response: Response,
  next: NextFunction,
) {
  request.requestId = randomUUID();
  response.setHeader("X-Request-ID", request.requestId);
  response.setHeader("Cache-Control", "no-store");
  const start = performance.now();
  response.once("finish", () =>
    logger.log({
      requestId: request.requestId,
      method: request.method,
      status: response.statusCode,
      durationMs: Math.round(performance.now() - start),
    }),
  );
  next();
}

const failures: Record<number, [string, string]> = {
  400: ["VALIDATION_ERROR", "Please check the submitted information."],
  401: ["UNAUTHENTICATED", "Please sign in again."],
  403: [
    "FORBIDDEN",
    "This action requires additional permission or recent sign-in.",
  ],
  404: ["NOT_FOUND", "The requested resource could not be found."],
  409: [
    "CONFLICT",
    "This request conflicts with existing records or a previous submission.",
  ],
  413: [
    "PAYLOAD_TOO_LARGE",
    "The submitted information exceeds the request limit.",
  ],
  429: ["RATE_LIMITED", "Please wait before trying again."],
  503: ["UNAVAILABLE", "This service is temporarily unavailable."],
};

@Catch()
export class HttpErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<TrackedRequest>();
    const response = http.getResponse<Response>();
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : error instanceof SyntaxError
          ? 400
          : typeof error === "object" &&
              error !== null &&
              "status" in error &&
              error.status === 413
            ? 413
            : 500;
    const [code, message] = failures[status] ?? [
      "REQUEST_FAILED",
      "The request could not be completed.",
    ];
    if (status >= 500) logger.error({ requestId: request.requestId, status });
    response.status(status).json({
      success: false,
      error: { code, message },
      requestId: request.requestId,
    });
  }
}
