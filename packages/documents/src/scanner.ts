import { connect } from "node:net";

/**
 * Virus scanning (Prompt 8): every file is scanned before anything reads or shows it. If the
 * scanner cannot be reached, the file waits (fail closed); it is never processed unscanned.
 */
export type ScanResult = { clean: true } | { clean: false; signature: string };

export class ScannerUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScannerUnavailable";
  }
}

export interface VirusScanner {
  readonly name: string;
  scan(bytes: Uint8Array): Promise<ScanResult>;
}

/**
 * ClamAV over the clamd INSTREAM protocol (TCP): "zINSTREAM\0", then chunks of
 * <4-byte big-endian length><data>, then a zero length. The reply is
 * "stream: OK" or "stream: <signature> FOUND".
 */
export function clamavScanner(options: {
  host: string;
  port: number;
  timeoutMs?: number;
}): VirusScanner {
  return {
    name: "clamav",
    scan(bytes) {
      return new Promise<ScanResult>((resolvePromise, reject) => {
        const socket = connect({ host: options.host, port: options.port });
        const chunks: Buffer[] = [];
        let done = false;
        const finish = (fn: () => void) => {
          if (done) return;
          done = true;
          socket.destroy();
          fn();
        };
        socket.setTimeout(options.timeoutMs ?? 60_000, () =>
          finish(() => reject(new ScannerUnavailable("clamd timed out"))),
        );
        socket.on("error", (err) => finish(() => reject(new ScannerUnavailable(err.message))));
        socket.on("data", (d) => chunks.push(d));
        socket.on("end", () => {
          const reply = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
          finish(() => {
            if (/: OK$/.test(reply)) resolvePromise({ clean: true });
            else if (/ FOUND$/.test(reply))
              resolvePromise({
                clean: false,
                signature: reply.replace(/^.*?: /, "").replace(/ FOUND$/, ""),
              });
            else reject(new ScannerUnavailable(`unexpected clamd reply: ${reply.slice(0, 80)}`));
          });
        });
        socket.on("connect", () => {
          socket.write("zINSTREAM\0");
          const size = 64 * 1024;
          for (let i = 0; i < bytes.length; i += size) {
            const part = bytes.subarray(i, i + size);
            const len = Buffer.alloc(4);
            len.writeUInt32BE(part.length);
            socket.write(len);
            socket.write(part);
          }
          socket.write(Buffer.alloc(4));
        });
      });
    },
  };
}

/** The standard EICAR test string (harmless; every scanner reports it as a virus). */
export const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

export interface FakeScanner extends VirusScanner {
  /** Simulate an outage: scans throw ScannerUnavailable. */
  down: boolean;
  scanned: number;
}

/** Development and tests only (refused in production): EICAR is "infected", the rest clean. */
export function fakeScanner(): FakeScanner {
  const s: FakeScanner = {
    name: "fake",
    down: false,
    scanned: 0,
    async scan(bytes) {
      if (s.down) throw new ScannerUnavailable("fake scanner is down");
      s.scanned++;
      const text = Buffer.from(bytes).toString("latin1");
      return text.includes(EICAR)
        ? { clean: false, signature: "Eicar-Test-Signature" }
        : { clean: true };
    },
  };
  return s;
}

export function scannerFromEnv(env: {
  NODE_ENV: string;
  DOCUMENT_SCANNER: "clamav" | "fake";
  CLAMAV_HOST: string;
  CLAMAV_PORT: number;
}): VirusScanner {
  if (env.DOCUMENT_SCANNER === "clamav")
    return clamavScanner({ host: env.CLAMAV_HOST, port: env.CLAMAV_PORT });
  if (env.NODE_ENV === "production")
    throw new Error("the fake virus scanner is not allowed in production");
  return fakeScanner();
}
