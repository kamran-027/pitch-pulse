import { expect, test } from "bun:test";
import { encodeWav } from "../../shared/wav";

test("encodeWav writes a valid 16-bit mono PCM header and clamps samples", () => {
  const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 24_000);
  const view = new DataView(wav.buffer);
  const ascii = (o: number) => String.fromCharCode(...wav.slice(o, o + 4));

  expect(wav.length).toBe(44 + 8);
  expect(ascii(0)).toBe("RIFF");
  expect(ascii(8)).toBe("WAVE");
  expect(ascii(36)).toBe("data");
  expect(view.getUint32(24, true)).toBe(24_000);
  expect(view.getUint16(34, true)).toBe(16);
  expect([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 32767]);
});
