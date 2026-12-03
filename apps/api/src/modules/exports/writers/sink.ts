import type { Response } from 'express';
import type { ExportLayout, ExportRow } from '../export.types';

/** What every writer receives: the title, the layout (columns and header block), the rows in chunks, and a hook to run before the file is closed. */
export interface WriteJob {
  title: string;
  layout: ExportLayout;
  rows: AsyncIterable<ExportRow[]>;
  /**
   * Runs once, with the number of rows written, after the last row and before the file is closed (the audit row is written here: an export
   * that cannot be audited is not completed, so a failure aborts the download instead of ending a file that looks whole).
   */
  beforeEnd: (rows: number) => Promise<void>;
}

/** Thrown by a writer when the client has gone away: nothing more to send and nothing to report. */
export class ClientGoneError extends Error {
  constructor() {
    super('The client closed the connection');
  }
}

/** Waits until the response can take more data, or the client is gone. */
export function drained(res: Response): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
  });
}

/** `res.write` with backpressure: resolves when the chunk was accepted; throws ClientGoneError when the client left. */
export async function send(res: Response, data: string | Buffer): Promise<void> {
  if (res.destroyed) throw new ClientGoneError();
  if (!res.write(data)) {
    await drained(res);
    if (res.destroyed) throw new ClientGoneError();
  }
}
