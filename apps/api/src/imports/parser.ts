import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { loadEnv } from "../config/env";

export const uploadLimit = 2 * 1024 * 1024;
export const mappingSchema = z.strictObject(
  Object.fromEntries(
    [
      "date",
      "description",
      "debit",
      "credit",
      "amount",
      "direction",
      "balance",
      "reference",
      "currency",
    ].map((key) => [key, z.number().int().min(0).max(59).optional()]),
  ),
);
const decimal = z.string().regex(/^-?\d{1,14}\.\d{2}$/);
const confidence = z.number().int().min(0).max(100).nullable();
export const statementLine = z.object({
  position: z.number().int().positive(),
  date: z.iso.date(),
  description: z.string().min(1).max(400),
  direction: z.enum(["debit", "credit"]),
  amount: decimal,
  balance: decimal.nullable(),
  reference: z.string().max(160).nullable(),
  ocrFields: z
    .record(
      z.enum([
        "date",
        "description",
        "amount",
        "direction",
        "balance",
        "reference",
      ]),
      confidence,
    )
    .optional(),
});
const parsedResult = z.discriminatedUnion("state", [
  z.object({ state: z.literal("failed"), code: z.string().max(40) }),
  z.object({
    state: z.literal("needs_mapping"),
    columns: z.array(z.string()).max(60),
  }),
  z.object({
    state: z.literal("review"),
    columns: z.array(z.string()).max(60),
    rows: z.array(statementLine).min(1).max(1000),
    warnings: z
      .array(z.object({ position: z.number(), code: z.string() }))
      .max(100),
    invalidRows: z.number().int().nonnegative(),
    opening: decimal.nullable(),
    closing: decimal.nullable(),
    parser: z.string().max(40),
    ocrConfidence: confidence.optional(),
    ocrCheckpoints: z
      .partialRecord(z.enum(["opening", "closing"]), confidence)
      .optional(),
  }),
]);
export type SourceLine = z.infer<typeof statementLine>;
export type Mapping = z.infer<typeof mappingSchema>;
export type Parsed = z.infer<typeof parsedResult>;

export function validateUpload(name: string, encoded: string) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0)
    throw new BadRequestException();
  const bytes = Buffer.from(encoded, "base64");
  const format = name.toLowerCase().endsWith(".pdf")
    ? "pdf"
    : name.toLowerCase().endsWith(".csv")
      ? "csv"
      : null;
  if (!format || !bytes.length || bytes.length > uploadLimit)
    throw new BadRequestException();
  const pdf = bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  if (
    (format === "pdf") !== pdf ||
    (!pdf &&
      (bytes.includes(0) ||
        bytes.subarray(0, 512).toString().trimStart().startsWith("<")))
  )
    throw new BadRequestException();
  return {
    bytes,
    format,
    name: name
      .split(/[\\/]/)
      .at(-1)!
      .replace(/[\p{C}]/gu, "")
      .slice(-120),
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}
function key() {
  const config = process.env.FINORA_IMPORT_STORAGE_KEY;
  if (config && /^[a-f0-9]{64}$/i.test(config))
    return Buffer.from(config, "hex");
  const env = loadEnv();
  if (config || env.NODE_ENV === "production" || !env.serviceRoleKey)
    throw new ServiceUnavailableException();
  return createHash("sha256")
    .update("finora statement storage v1\x00")
    .update(env.serviceRoleKey)
    .digest();
}
export function encrypt(bytes: Buffer, owner: string) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(Buffer.from(owner));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]);
}
export function decrypt(value: Uint8Array, owner: string) {
  const bytes = Buffer.from(value),
    decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(owner));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}
function parseResult(chunks: Buffer[]): Parsed {
  try {
    return parsedResult.parse(JSON.parse(Buffer.concat(chunks).toString()));
  } catch {
    return { state: "failed", code: "invalid_worker_result" };
  }
}
function extractRemote(path: string, input: Buffer): Promise<Parsed> {
  return new Promise((done) => {
    const socket = createConnection(path);
    const chunks: Buffer[] = [];
    let length = 0;
    const deadline = setTimeout(
      () => socket.destroy(new Error("timeout")),
      12_000,
    );
    socket.on("connect", () => socket.end(input));
    socket.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > 1024 * 1024) socket.destroy(new Error("output limit"));
      else chunks.push(chunk);
    });
    socket.on("error", () =>
      done({ state: "failed", code: "worker_unavailable" }),
    );
    socket.on("close", () => {
      clearTimeout(deadline);
      done(parseResult(chunks));
    });
  });
}
let active = 0;
export async function extract(
  raw: Buffer,
  options: { format: string; mapping?: Mapping; password?: string },
): Promise<Parsed> {
  if (active >= 2) return { state: "failed", code: "worker_busy" };
  const input = Buffer.concat([
    Buffer.from(
      JSON.stringify({
        ...options,
        ocr: process.env.FINORA_IMPORT_OCR === "1",
      }) + "\n",
    ),
    raw,
  ]);
  const remote = process.env.FINORA_IMPORT_WORKER_SOCKET;
  if (remote) {
    active++;
    try {
      return await extractRemote(remote, input);
    } finally {
      active--;
    }
  }
  if (process.env.NODE_ENV === "production")
    return { state: "failed", code: "worker_unavailable" };
  const location = [
    resolve(process.cwd(), "../../services/ai"),
    resolve(process.cwd(), "services/ai"),
  ].find((path) => existsSync(resolve(path, "app/statement/worker.py")));
  if (!location) return { state: "failed", code: "worker_unavailable" };
  const venv = resolve(location, ".venv/bin/python");
  const python =
    process.env.FINORA_IMPORT_PYTHON || (existsSync(venv) ? venv : "python3");
  active++;
  try {
    return await new Promise<Parsed>((done) => {
      const child = spawn(
        python,
        ["-I", resolve(location, "app/statement/worker.py")],
        {
          cwd: location,
          env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LC_ALL: "C.UTF-8" },
          stdio: ["pipe", "pipe", "ignore"],
          timeout: 12000,
          killSignal: "SIGKILL",
        },
      );
      let length = 0;
      const chunks: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > 1024 * 1024) child.kill("SIGKILL");
        else chunks.push(chunk);
      });
      child.on("error", () =>
        done({ state: "failed", code: "worker_unavailable" }),
      );
      child.on("close", (code) => {
        if (code !== 0 || length > 1024 * 1024) {
          done({ state: "failed", code: "worker_limit" });
          return;
        }
        done(parseResult(chunks));
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  } finally {
    active--;
  }
}
