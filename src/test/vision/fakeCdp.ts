// A scripted CDP connection for the `screen` unit tests: answers per method (browser level) and per target
// session, records every call, and records attach / detach / close.
import type { CdpLike, SessionLike } from '../../vision/screenCdp';

export type Handler = (params: Record<string, unknown> | undefined) => unknown | Promise<unknown>;

export interface RecordedCall {
  /** `browser` or the target id of the session. */
  target: string;
  method: string;
  params: Record<string, unknown> | undefined;
}

export class FakeCdp implements CdpLike {
  calls: RecordedCall[] = [];
  attached: string[] = [];
  detached: string[] = [];
  closed = false;
  private readonly browserHandlers = new Map<string, Handler>();
  private readonly targetHandlers = new Map<string, Map<string, Handler>>();

  on(method: string, handler: Handler): this {
    this.browserHandlers.set(method, handler);
    return this;
  }

  onTarget(targetId: string, method: string, handler: Handler): this {
    const map = this.targetHandlers.get(targetId) ?? new Map<string, Handler>();
    map.set(method, handler);
    this.targetHandlers.set(targetId, map);
    return this;
  }

  callsOf(method: string, target?: string): RecordedCall[] {
    return this.calls.filter((call) => call.method === method && (target === undefined || call.target === target));
  }

  async send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ target: 'browser', method, params });
    const handler = this.browserHandlers.get(method);
    if (!handler) {
      throw new Error(`FakeCdp: no browser handler for ${method}`);
    }
    return handler(params);
  }

  async attach(targetId: string): Promise<SessionLike> {
    this.attached.push(targetId);
    return {
      send: async (method, params) => {
        this.calls.push({ target: targetId, method, params });
        const handler = this.targetHandlers.get(targetId)?.get(method) ?? this.targetHandlers.get('*')?.get(method);
        if (!handler) {
          throw new Error(`FakeCdp: no handler for ${method} on ${targetId}`);
        }
        return handler(params);
      },
      detach: async () => {
        this.detached.push(targetId);
      },
    };
  }

  close(): void {
    this.closed = true;
  }
}

/** A bare PNG header (signature + IHDR) of the given size, padded to `totalBytes`. */
export function pngBytes(width: number, height: number, totalBytes = 64): Buffer {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'ascii');
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.alloc(Math.max(0, totalBytes - header.length))]);
}

/** A JPEG prefix (SOI, an APP0 segment, SOF0) of the given size, padded to `totalBytes`. */
export function jpegBytes(width: number, height: number, totalBytes = 64): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.concat([Buffer.from([0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14)]);
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  const head = Buffer.concat([soi, app0, sof]);
  return Buffer.concat([head, Buffer.alloc(Math.max(0, totalBytes - head.length))]);
}
