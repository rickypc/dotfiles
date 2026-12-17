// Node-safe frame helpers: the promptfoo provider loads host-connection under Node, so nothing
// here may import the reader runtime.
const FRAME_HEADER_BYTES = 4;

export const createFrameDecoder = (): ((chunk: Buffer) => readonly unknown[]) => {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    const frames: unknown[] = [];
    while (buffer.length >= FRAME_HEADER_BYTES) {
      const length = buffer.readUInt32BE(0);
      if (buffer.length < FRAME_HEADER_BYTES + length) {
        break;
      }
      frames.push(
        JSON.parse(
          buffer.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + length).toString('utf8'),
        ),
      );
      buffer = buffer.subarray(FRAME_HEADER_BYTES + length);
    }
    return frames;
  };
};

export const encodeFrame = (frame: unknown): Buffer => {
  const payload = Buffer.from(JSON.stringify(frame), 'utf8');
  const header = Buffer.alloc(FRAME_HEADER_BYTES);
  header.writeUInt32BE(payload.length, 0);
  return Buffer.concat([header, payload]);
};
