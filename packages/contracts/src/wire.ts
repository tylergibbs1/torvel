import { z } from "zod";
import { ErrorInfo } from "./errors.ts";

/** WebSocket subprotocol spoken by the local server. */
export const WS_PROTOCOL = "torvel.v1";
/** Browsers cannot set headers on WebSockets, so the token rides as a second subprotocol. */
export const WS_BEARER_PREFIX = "bearer.";

export const RequestId = z.union([z.string().min(1).max(64), z.number().int()]);
export type RequestId = z.infer<typeof RequestId>;

/** One command call, over HTTP `POST /rpc` or the WebSocket. */
export const RequestEnvelope = z
  .object({
    id: RequestId,
    command: z.string().min(1).max(64),
    input: z.unknown().optional(),
    /**
     * Optional confirmation of who the caller is. The server derives the actor
     * from the bearer token (GUI token: `gui`; agent token: `mcp:<name>`) and
     * refuses a request whose claim differs.
     */
    actor: z.string().max(80).optional(),
    /**
     * Human-presence proof for a privileged GUI command (approvals, agent
     * tokens), minted by the desktop main process after OS authentication.
     */
    presence: z.string().max(2048).optional(),
  })
  .strict();
export type RequestEnvelope = z.infer<typeof RequestEnvelope>;

export const ResponseEnvelope = z.discriminatedUnion("ok", [
  z.object({ id: RequestId.nullable(), ok: z.literal(true), output: z.unknown() }).strict(),
  z.object({ id: RequestId.nullable(), ok: z.literal(false), error: ErrorInfo }).strict(),
]);
export type ResponseEnvelope = z.infer<typeof ResponseEnvelope>;

/** Server → client WebSocket frames: command responses and pushed session events. */
export const ServerFrame = z.discriminatedUnion("type", [
  z.object({ type: z.literal("response"), response: ResponseEnvelope }).strict(),
  z
    .object({
      type: z.literal("event"),
      event: z.looseObject({ type: z.string() }),
    })
    .strict(),
]);
export type ServerFrame = z.infer<typeof ServerFrame>;

/** First stdout line printed by the server once it is listening. */
export const ServerReady = z
  .object({ port: z.number().int().positive(), token: z.string().min(32) })
  .strict();
export type ServerReady = z.infer<typeof ServerReady>;
