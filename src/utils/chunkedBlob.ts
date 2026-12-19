/**
 * Collects a muxer's positioned writes into a Blob without holding the whole video in one
 * ArrayBuffer. Each write becomes its own Blob part (Chrome spills large blobs to disk, so a long
 * 1080p export does not need hundreds of MB of JS heap on a budget phone). Writes that go back and
 * patch earlier bytes (MP4 'mdat' size, WebM header fields) split the affected parts with
 * Blob.slice, which copies nothing.
 */

interface Part {
  pos: number;
  size: number;
  data: Blob | Uint8Array;
}

export class ChunkedBlobBuilder {
  private parts: Part[] = [];
  private end = 0;

  get size() {
    return this.end;
  }

  write(position: number, bytes: Uint8Array) {
    if (bytes.length === 0) return;
    // Copy: the muxer may reuse its buffer after the write resolves.
    const copy = bytes.slice();
    if (position === this.end) {
      this.parts.push({ pos: position, size: copy.length, data: this.wrap(copy) });
      this.end += copy.length;
      return;
    }
    if (position > this.end) {
      // Gap (never expected from a muxer): fill with zeros so offsets stay right.
      this.parts.push({ pos: this.end, size: position - this.end, data: new Uint8Array(position - this.end) });
      this.end = position;
      this.write(position, copy);
      return;
    }
    this.patch(position, copy);
  }

  /** Small writes stay as bytes (cheap to patch); big ones become Blobs right away. */
  private wrap(bytes: Uint8Array): Blob | Uint8Array {
    return bytes.length >= 64 * 1024 ? new Blob([bytes as BlobPart]) : bytes;
  }

  private patch(position: number, bytes: Uint8Array) {
    const writeEnd = position + bytes.length;
    const next: Part[] = [];
    let inserted = false;
    for (const part of this.parts) {
      const partEnd = part.pos + part.size;
      if (partEnd <= position || part.pos >= writeEnd) {
        if (!inserted && part.pos >= writeEnd) {
          next.push({ pos: position, size: bytes.length, data: bytes });
          inserted = true;
        }
        next.push(part);
        continue;
      }
      // Overlap: keep the bits of this part outside [position, writeEnd).
      if (part.pos < position) next.push(this.slicePart(part, part.pos, position));
      if (!inserted) {
        next.push({ pos: position, size: bytes.length, data: bytes });
        inserted = true;
      }
      if (partEnd > writeEnd) next.push(this.slicePart(part, writeEnd, partEnd));
    }
    if (!inserted) next.push({ pos: position, size: bytes.length, data: bytes });
    this.parts = next;
    this.end = Math.max(this.end, writeEnd);
  }

  private slicePart(part: Part, from: number, to: number): Part {
    const a = from - part.pos;
    const b = to - part.pos;
    const data = part.data instanceof Uint8Array ? part.data.subarray(a, b) : part.data.slice(a, b);
    return { pos: from, size: to - from, data };
  }

  toBlob(type: string): Blob {
    return new Blob(
      this.parts.map((p) => p.data as BlobPart),
      { type }
    );
  }

  /** A WritableStream for mediabunny's StreamTarget. */
  writable(): WritableStream<{ type: 'write'; data: Uint8Array; position: number }> {
    return new WritableStream({
      write: (chunk) => {
        this.write(chunk.position, chunk.data);
      },
    });
  }
}
