import { muxAvcToMp4, normalizeAvcSamples } from './mp4Muxer';

function readBoxType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, false);
}

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('mp4Muxer', () => {
  test('packs faststart ftyp + moov + mdat with accurate chunk offsets for AVCC samples', async () => {
    const fakeAvcC = new Uint8Array([1, 0x4d, 0x00, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x4d, 0, 0x28, 1, 0, 2, 0x68, 0xee]);
    const sample1 = new Uint8Array([0, 0, 0, 4, 0x65, 1, 2, 3]);
    const sample2 = new Uint8Array([0, 0, 0, 3, 0x41, 9, 8]);

    const blob = muxAvcToMp4({
      width: 1920,
      height: 1080,
      fps: 30,
      decoderDescription: fakeAvcC,
      samples: [
        { data: sample1, isKeyframe: true },
        { data: sample2, isKeyframe: false }
      ]
    });

    expect(blob.type).toBe('video/mp4');
    const bytes = await blobToBytes(blob);

    // Top-level boxes: ftyp -> moov -> mdat
    const ftypSize = readU32(bytes, 0);
    expect(readBoxType(bytes, 0)).toBe('ftyp');

    const moovOffset = ftypSize;
    const moovSize = readU32(bytes, moovOffset);
    expect(readBoxType(bytes, moovOffset)).toBe('moov');

    const mdatOffset = moovOffset + moovSize;
    const mdatSize = readU32(bytes, mdatOffset);
    expect(readBoxType(bytes, mdatOffset)).toBe('mdat');
    expect(mdatSize).toBe(8 + sample1.byteLength + sample2.byteLength);
    expect(bytes.byteLength).toBe(mdatOffset + mdatSize);

    // Payload inside mdat matches concatenated samples exactly
    expect(Array.from(bytes.slice(mdatOffset + 8, mdatOffset + 8 + sample1.byteLength))).toEqual(Array.from(sample1));
    expect(Array.from(bytes.slice(mdatOffset + 8 + sample1.byteLength))).toEqual(Array.from(sample2));
  });

  test('converts Annex-B bitstream and extracts SPS/PPS when decoderDescription is absent', () => {
    const annexBKeyframe = new Uint8Array([
      0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f, 0xaa, // SPS (type 7)
      0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80,       // PPS (type 8)
      0, 0, 0, 1, 0x65, 0x88, 0x84, 0x21        // IDR slice (type 5, len 4)
    ]);

    const { samples, avcCBytes } = normalizeAvcSamples([{ data: annexBKeyframe, isKeyframe: true }]);
    expect(avcCBytes[0]).toBe(1);
    expect(avcCBytes[1]).toBe(0x42);
    // Converted sample should be 4-byte length prefix (0,0,0,4) + 4 bytes IDR slice
    expect(Array.from(samples[0].data)).toEqual([0, 0, 0, 4, 0x65, 0x88, 0x84, 0x21]);
  });

  test('writes accurate colr full_range_flag (limited by default, full when encoder reports fullRange=true)', async () => {
    const fakeAvcC = new Uint8Array([1, 0x64, 0x00, 0x2a, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x2a, 1, 0, 2, 0x68, 0xee]);
    const sample = new Uint8Array([0, 0, 0, 4, 0x65, 1, 2, 3]);

    const findFourCC = (bytes: Uint8Array, tag: string): number => {
      const t0 = tag.charCodeAt(0);
      const t1 = tag.charCodeAt(1);
      const t2 = tag.charCodeAt(2);
      const t3 = tag.charCodeAt(3);
      for (let i = 0; i <= bytes.byteLength - 4; i += 1) {
        if (bytes[i] === t0 && bytes[i + 1] === t1 && bytes[i + 2] === t2 && bytes[i + 3] === t3) {
          return i;
        }
      }
      return -1;
    };

    const defaultBytes = await blobToBytes(
      muxAvcToMp4({
        width: 1920,
        height: 1080,
        fps: 60,
        decoderDescription: fakeAvcC,
        samples: [{ data: sample, isKeyframe: true, timestampUs: 0 }]
      })
    );
    const colrPos1 = findFourCC(defaultBytes, 'colr');
    expect(colrPos1).toBeGreaterThan(0);
    // colr payload: 'nclx' (4B) + primaries(2B) + transfer(2B) + matrix(2B) + full_range_flag(1B)
    const view1 = new DataView(defaultBytes.buffer, defaultBytes.byteOffset, defaultBytes.byteLength);
    expect(view1.getUint16(colrPos1 + 8, false)).toBe(1); // bt709 primaries
    expect(view1.getUint16(colrPos1 + 10, false)).toBe(1); // bt709 transfer
    expect(view1.getUint16(colrPos1 + 12, false)).toBe(1); // bt709 matrix
    expect(defaultBytes[colrPos1 + 14]).toBe(0x00); // limited range by default
    expect(findFourCC(defaultBytes, 'ctts')).toBe(-1); // no B-frames -> no ctts

    const fullRangeBytes = await blobToBytes(
      muxAvcToMp4({
        width: 1920,
        height: 1080,
        fps: 60,
        decoderDescription: fakeAvcC,
        colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: true },
        samples: [{ data: sample, isKeyframe: true, timestampUs: 0 }]
      })
    );
    const colrPos2 = findFourCC(fullRangeBytes, 'colr');
    expect(colrPos2).toBeGreaterThan(0);
    const view2 = new DataView(fullRangeBytes.buffer, fullRangeBytes.byteOffset, fullRangeBytes.byteLength);
    expect(view2.getUint16(colrPos2 + 8, false)).toBe(1);
    expect(view2.getUint16(colrPos2 + 10, false)).toBe(13); // iec61966-2-1 (sRGB)
    expect(view2.getUint16(colrPos2 + 12, false)).toBe(1);
    expect(fullRangeBytes[colrPos2 + 14]).toBe(0x80); // full range honored
  });

  test('emits version-0 non-negative ctts box when B-frame timestamps are reordered', async () => {
    const fakeAvcC = new Uint8Array([1, 0x64, 0x00, 0x2a, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x2a, 1, 0, 2, 0x68, 0xee]);
    const idr = new Uint8Array([0, 0, 0, 4, 0x65, 1, 2, 3]);
    const delta = new Uint8Array([0, 0, 0, 4, 0x41, 4, 5, 6]);
    // Decode order: I(t=0), P(t=2 frames), B(t=1 frame) at 60fps (sampleDelta = 1500 ticks)
    const frameUs = Math.round(1_000_000 / 60);
    const bytes = await blobToBytes(
      muxAvcToMp4({
        width: 1920,
        height: 1080,
        fps: 60,
        decoderDescription: fakeAvcC,
        samples: [
          { data: idr, isKeyframe: true, timestampUs: 0 },
          { data: delta, isKeyframe: false, timestampUs: frameUs * 2 },
          { data: delta, isKeyframe: false, timestampUs: frameUs }
        ]
      })
    );

    let cttsPos = -1;
    for (let i = 0; i <= bytes.byteLength - 4; i += 1) {
      if (bytes[i] === 0x63 && bytes[i + 1] === 0x74 && bytes[i + 2] === 0x74 && bytes[i + 3] === 0x73) {
        cttsPos = i;
        break;
      }
    }
    expect(cttsPos).toBeGreaterThan(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // version = 0, flags = 0
    expect(view.getUint32(cttsPos + 4, false)).toBe(0);
    const entryCount = view.getUint32(cttsPos + 8, false);
    expect(entryCount).toBe(3);
    // Shifted non-negative offsets: [1500, 3000, 0] -> PTS = [1500, 4500, 3000]
    expect(view.getUint32(cttsPos + 12, false)).toBe(1);
    expect(view.getUint32(cttsPos + 16, false)).toBe(1500);
    expect(view.getUint32(cttsPos + 20, false)).toBe(1);
    expect(view.getUint32(cttsPos + 24, false)).toBe(3000);
    expect(view.getUint32(cttsPos + 28, false)).toBe(1);
    expect(view.getUint32(cttsPos + 32, false)).toBe(0);
  });
});
