import type { NextFunction, Request, RequestHandler, Response } from "express";
import { parseCookie } from "cookie";
import type { Logger } from "@eigen/shared/node";
import { multipartAccessors } from "./multipart.ts";
import { Reply } from "./reply.ts";
import type { ApiRequest } from "./types.ts";

const kReply = Symbol("eigen.reply");

/** The reply object of this request (made by `prepareRequest`). */
export function replyOf(req: Request | ApiRequest): Reply {
  const reply = (req as unknown as { [kReply]?: Reply })[kReply];
  if (!reply) throw new Error("prepareRequest middleware not installed");
  return reply;
}

/**
 * First middleware: gives the request what handlers expect (id, logger, cookies, uploads,
 * defaults for the signed-in person) and creates its reply. Logs the request and its end.
 */
export function prepareRequest(logger: Logger, genReqId: (req: Request) => string): RequestHandler {
  return (expressReq: Request, res: Response, next: NextFunction) => {
    const req = expressReq as unknown as ApiRequest & Record<symbol, unknown>;
    const id = genReqId(expressReq);
    const reply = new Reply(res, expressReq.method);
    req[kReply] = reply;
    Object.defineProperty(req, "id", { value: id, writable: true, configurable: true });
    req.log = logger.child({ requestId: id });
    req.raw = expressReq;
    req.cookies = expressReq.headers.cookie ? parseCookie(expressReq.headers.cookie) : {};
    req.locale = "en";
    req.traceId = "";
    req.startMs = Date.now();
    req.auth = null;
    req.authProblem = null;
    req.routeOptions = { url: undefined };
    const multipart = multipartAccessors(expressReq);
    req.file = multipart.file;
    req.parts = multipart.parts;
    // Express 5 strips nothing from req.url at the top level, so this is the path as received.
    req.log.info(
      {
        req: {
          method: expressReq.method,
          url: expressReq.originalUrl,
          host: expressReq.headers.host,
          remoteAddress: expressReq.ip,
          remotePort: expressReq.socket?.remotePort,
        },
      },
      "incoming request",
    );
    res.on("finish", () => {
      req.log.info(
        { res: { statusCode: res.statusCode }, responseTime: Date.now() - req.startMs },
        "request completed",
      );
    });
    next();
  };
}
