import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

export const ICON_SIZES = [16, 32, 48, 128];

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (stride + 1);
    raw[rowOffset] = 0; // filter: None
    rgba.copy(raw, rowOffset + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothCoverage(distance, feather) {
  return clamp(0.5 - distance / feather, 0, 1);
}

function sdRoundedBox(x, y, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(x - cx) - (halfW - radius);
  const qy = Math.abs(y - cy) - (halfH - radius);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return out + inside - radius;
}

function sdHorizontalCapsule(x, y, x1, x2, cy, radius) {
  const clampedX = clamp(x, x1, x2);
  return Math.hypot(x - clampedX, y - cy) - radius;
}

function sdCircle(x, y, cx, cy, radius) {
  return Math.hypot(x - cx, y - cy) - radius;
}

function sampleSvgPixel(vx, vy, aaWidth) {
  // Matches public/icons/tubeshelf.svg:
  // <rect x="1" y="1" width="22" height="22" rx="5.5" fill="#FF0000" />
  // <path d="M6 7.5h12M6 12h7.5M6 16.5h10.5" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" />
  // <circle cx="17.5" cy="12" r="2" fill="#FFFFFF" />
  const bgDist = sdRoundedBox(vx, vy, 12, 12, 11, 11, 5.5);
  const bgAlpha = smoothCoverage(bgDist, aaWidth);
  if (bgAlpha <= 0) {
    return [0, 0, 0, 0];
  }

  const line1 = sdHorizontalCapsule(vx, vy, 6, 18, 7.5, 0.9);
  const line2 = sdHorizontalCapsule(vx, vy, 6, 13.5, 12, 0.9);
  const line3 = sdHorizontalCapsule(vx, vy, 6, 16.5, 16.5, 0.9);
  const dot = sdCircle(vx, vy, 17.5, 12, 2.0);
  const fgDist = Math.min(line1, line2, line3, dot);
  const fgAlpha = smoothCoverage(fgDist, aaWidth);

  const r = Math.round(255);
  const g = Math.round(255 * fgAlpha);
  const b = Math.round(255 * fgAlpha);
  const a = Math.round(255 * bgAlpha);
  return [r, g, b, a];
}

export function generateIconPngBuffer(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const subSamples = 4;
  const invSub = 1 / subSamples;
  const viewBoxScale = 24 / size;
  const aaWidth = Math.max(viewBoxScale * 0.65, 0.08);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let sy = 0; sy < subSamples; sy += 1) {
        for (let sx = 0; sx < subSamples; sx += 1) {
          const vx = (px + (sx + 0.5) * invSub) * viewBoxScale;
          const vy = (py + (sy + 0.5) * invSub) * viewBoxScale;
          const [sr, sg, sb, sa] = sampleSvgPixel(vx, vy, aaWidth);
          const weight = sa / 255;
          sumR += sr * weight;
          sumG += sg * weight;
          sumB += sb * weight;
          sumA += sa;
        }
      }

      const sampleCount = subSamples * subSamples;
      const avgA = sumA / sampleCount;
      const idx = (py * size + px) * 4;
      if (avgA <= 0.5) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      } else {
        const totalWeight = avgA * (sampleCount / 255);
        rgba[idx] = clamp(Math.round(sumR / totalWeight), 0, 255);
        rgba[idx + 1] = clamp(Math.round(sumG / totalWeight), 0, 255);
        rgba[idx + 2] = clamp(Math.round(sumB / totalWeight), 0, 255);
        rgba[idx + 3] = clamp(Math.round(avgA), 0, 255);
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

export function writeTubeShelfPngIcons(outputDir) {
  mkdirSync(outputDir, { recursive: true });
  const generated = [];
  for (const size of ICON_SIZES) {
    const filename = `tubeshelf-${size}.png`;
    const filePath = path.join(outputDir, filename);
    writeFileSync(filePath, generateIconPngBuffer(size));
    generated.push(filePath);
  }
  return generated;
}

const isCliEntry =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCliEntry) {
  const iconsDir = path.join(process.cwd(), "public", "icons");
  const written = writeTubeShelfPngIcons(iconsDir);
  for (const filePath of written) {
    process.stdout.write(
      `Generated ${path.relative(process.cwd(), filePath)}\n`,
    );
  }
}
