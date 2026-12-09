import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const assetsDir = resolve(scriptDir, "../assets");

// --- Minimal deterministic PNG encoder (RGBA8) ---
const crcTable = (() => {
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

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

// --- Procedural PBR base-color textures ---
function makeMonumentTexture(size = 128) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x += 1) {
      const u = x / (size - 1);
      const seamX = Math.abs(((u * 8) % 1) - 0.5) > 0.45;
      const seamY = Math.abs(((v * 6) % 1) - 0.5) > 0.46;
      const brushed = Math.sin(u * Math.PI * 32) * 8 + Math.cos(v * Math.PI * 16) * 5;
      const bandGlow = v > 0.52 && v < 0.62 ? 1.0 : 0.0;
      const crownTint = v > 0.72 ? 1.0 : 0.0;

      let r = 178 + brushed;
      let g = 194 + brushed;
      let b = 216 + brushed;

      if (seamX || seamY) {
        r *= 0.68;
        g *= 0.72;
        b *= 0.78;
      }
      if (bandGlow > 0.5) {
        r = 120;
        g = 232;
        b = 255;
      } else if (crownTint > 0.5) {
        r = 245 + brushed * 0.4;
        g = 210 + brushed * 0.4;
        b = 148 + brushed * 0.4;
      }

      const off = (y * size + x) * 4;
      rgba[off] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[off + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[off + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[off + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

function makeDroneTexture(size = 64) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x += 1) {
      const u = x / (size - 1);
      // High-albedo brushed metallic panel so per-instance tinting stays rich and crisp.
      const panelEdge = Math.abs(((u * 4) % 1) - 0.5) > 0.44 || Math.abs(v - 0.5) < 0.04;
      const diag = Math.sin((u + v) * Math.PI * 12) * 10;
      let val = 232 + diag;
      if (panelEdge) {
        val = 152;
      } else if (Math.abs(v - 0.5) < 0.11) {
        val = 252;
      }
      const off = (y * size + x) * 4;
      const c = Math.max(0, Math.min(255, Math.round(val)));
      rgba[off] = c;
      rgba[off + 1] = Math.min(255, c + 4);
      rgba[off + 2] = Math.min(255, c + 8);
      rgba[off + 3] = 255;
    }
  }
  return encodePngRgba(size, size, rgba);
}

// --- Geometry builder (flat-faceted + smooth-ring outward normals) ---
class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.indices = [];
  }

  addTriangle(a, b, c, uvA, uvB, uvC) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let nx = ab[1] * ac[2] - ab[2] * ac[1];
    let ny = ab[2] * ac[0] - ab[0] * ac[2];
    let nz = ab[0] * ac[1] - ab[1] * ac[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    const base = this.positions.length / 3;
    this.positions.push(...a, ...b, ...c);
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uvs.push(...uvA, ...uvB, ...uvC);
    this.indices.push(base, base + 1, base + 2);
  }

  addQuad(a, b, c, d, uvA, uvB, uvC, uvD) {
    this.addTriangle(a, b, c, uvA, uvB, uvC);
    this.addTriangle(a, c, d, uvA, uvC, uvD);
  }

  addFrustum(segments, yBottom, rBottom, yTop, rTop, vBottom, vTop, angleOffset = 0) {
    for (let i = 0; i < segments; i += 1) {
      const a0 = angleOffset + (i / segments) * Math.PI * 2;
      const a1 = angleOffset + ((i + 1) / segments) * Math.PI * 2;
      const u0 = i / segments;
      const u1 = (i + 1) / segments;
      const p00 = [Math.cos(a0) * rBottom, yBottom, Math.sin(a0) * rBottom];
      const p10 = [Math.cos(a1) * rBottom, yBottom, Math.sin(a1) * rBottom];
      const p11 = [Math.cos(a1) * rTop, yTop, Math.sin(a1) * rTop];
      const p01 = [Math.cos(a0) * rTop, yTop, Math.sin(a0) * rTop];
      // Outward CCW winding when looking from outside (+X/+Z)
      this.addQuad(p00, p01, p11, p10, [u0, vBottom], [u0, vTop], [u1, vTop], [u1, vBottom]);
    }
  }

  addCap(segments, y, radius, vCoord, facingUp, angleOffset = 0) {
    const center = [0, y, 0];
    for (let i = 0; i < segments; i += 1) {
      const a0 = angleOffset + (i / segments) * Math.PI * 2;
      const a1 = angleOffset + ((i + 1) / segments) * Math.PI * 2;
      const p0 = [Math.cos(a0) * radius, y, Math.sin(a0) * radius];
      const p1 = [Math.cos(a1) * radius, y, Math.sin(a1) * radius];
      if (facingUp) {
        this.addTriangle(center, p1, p0, [0.5, vCoord], [1, vCoord], [0, vCoord]);
      } else {
        this.addTriangle(center, p0, p1, [0.5, vCoord], [0, vCoord], [1, vCoord]);
      }
    }
  }

  addCone(segments, yBase, radius, yApex, vBase, vApex, apexUp, angleOffset = 0) {
    const apex = [0, yApex, 0];
    for (let i = 0; i < segments; i += 1) {
      const a0 = angleOffset + (i / segments) * Math.PI * 2;
      const a1 = angleOffset + ((i + 1) / segments) * Math.PI * 2;
      const u0 = i / segments;
      const u1 = (i + 1) / segments;
      const p0 = [Math.cos(a0) * radius, yBase, Math.sin(a0) * radius];
      const p1 = [Math.cos(a1) * radius, yBase, Math.sin(a1) * radius];
      if (apexUp) {
        this.addTriangle(p0, apex, p1, [u0, vBase], [(u0 + u1) * 0.5, vApex], [u1, vBase]);
      } else {
        this.addTriangle(p0, p1, apex, [u0, vBase], [u1, vBase], [(u0 + u1) * 0.5, vApex]);
      }
    }
  }
}

function buildMonumentMesh() {
  const m = new MeshBuilder();
  const seg = 8;
  const rot = Math.PI / 8;

  // Stepped octagonal pedestal
  m.addCap(seg, 0.0, 2.35, 0.05, false, rot);
  m.addFrustum(seg, 0.0, 2.35, 0.45, 2.15, 0.0, 0.14, rot);
  m.addFrustum(seg, 0.45, 2.15, 0.72, 1.62, 0.14, 0.24, rot);
  m.addCap(seg, 0.72, 1.62, 0.24, true, rot);

  // Fluted metallic obelisk shaft
  m.addFrustum(seg, 0.72, 1.25, 3.65, 0.88, 0.25, 0.55, rot);
  // Luminous collar band
  m.addFrustum(seg, 3.65, 1.05, 4.15, 1.05, 0.54, 0.61, rot);
  m.addCap(seg, 3.65, 1.05, 0.54, false, rot);
  m.addCap(seg, 4.15, 1.05, 0.61, true, rot);

  // Upper tapered neck
  m.addFrustum(seg, 4.15, 0.74, 5.1, 0.42, 0.62, 0.71, rot);
  m.addCap(seg, 5.1, 0.42, 0.71, true, rot);

  // Floating faceted crystal crown (double pyramid + equatorial bevel)
  m.addCone(seg, 6.25, 0.96, 5.32, 0.8, 0.74, false, rot + Math.PI / 8);
  m.addFrustum(seg, 6.25, 0.96, 6.62, 0.96, 0.8, 0.88, rot + Math.PI / 8);
  m.addCone(seg, 6.62, 0.96, 7.9, 0.88, 0.99, true, rot + Math.PI / 8);

  return m;
}

function buildOrbitalDroneMesh() {
  const m = new MeshBuilder();
  const seg = 6; // hexagonal faceted crystal-chevron

  // Lower tapered spike
  m.addCone(seg, -0.18, 0.46, -0.78, 0.25, 0.02, false);
  // Equatorial chamfered metallic collar (widest belt for strong specular highlights)
  m.addFrustum(seg, -0.18, 0.46, 0.0, 0.66, 0.25, 0.46);
  m.addFrustum(seg, 0.0, 0.66, 0.2, 0.46, 0.46, 0.68);
  // Upper faceted crown
  m.addCone(seg, 0.2, 0.46, 0.86, 0.68, 0.98, true);

  return m;
}

// --- Binary glTF 2.0 (.glb) serializer ---
function pad4(buf, padByte = 0) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, padByte)]);
}

function computeMinMax3(arr) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < arr.length; i += 3) {
    for (let c = 0; c < 3; c += 1) {
      const v = arr[i + c];
      if (v < min[c]) min[c] = v;
      if (v > max[c]) max[c] = v;
    }
  }
  return { min, max };
}

function writeGlb({ outPath, name, mesh, material, pngBuffer }) {
  const posArr = new Float32Array(mesh.positions);
  const normArr = new Float32Array(mesh.normals);
  const uvArr = new Float32Array(mesh.uvs);
  const idxArr = new Uint16Array(mesh.indices);

  const posBytes = Buffer.from(posArr.buffer, posArr.byteOffset, posArr.byteLength);
  const normBytes = Buffer.from(normArr.buffer, normArr.byteOffset, normArr.byteLength);
  const uvBytes = Buffer.from(uvArr.buffer, uvArr.byteOffset, uvArr.byteLength);
  const idxBytes = Buffer.from(idxArr.buffer, idxArr.byteOffset, idxArr.byteLength);

  const parts = [];
  const bufferViews = [];
  let offset = 0;

  const pushView = (buf, target) => {
    const padded = pad4(buf, 0);
    const view = {
      buffer: 0,
      byteOffset: offset,
      byteLength: buf.length,
      ...(target !== undefined ? { target } : {})
    };
    parts.push(padded);
    offset += padded.length;
    bufferViews.push(view);
    return bufferViews.length - 1;
  };

  const posView = pushView(posBytes, 34962); // ARRAY_BUFFER
  const normView = pushView(normBytes, 34962);
  const uvView = pushView(uvBytes, 34962);
  const idxView = pushView(idxBytes, 34963); // ELEMENT_ARRAY_BUFFER
  const imgView = pushView(pngBuffer, undefined);

  const binChunk = Buffer.concat(parts);
  const vertexCount = mesh.positions.length / 3;
  const { min, max } = computeMinMax3(mesh.positions);

  const gltf = {
    asset: {
      version: "2.0",
      generator: "GameKits Deterministic PBR GLB Generator"
    },
    scene: 0,
    scenes: [{ name: `${name}Scene`, nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    buffers: [{ byteLength: binChunk.length }],
    bufferViews,
    accessors: [
      {
        bufferView: posView,
        componentType: 5126, // FLOAT
        count: vertexCount,
        type: "VEC3",
        min,
        max
      },
      {
        bufferView: normView,
        componentType: 5126,
        count: vertexCount,
        type: "VEC3"
      },
      {
        bufferView: uvView,
        componentType: 5126,
        count: vertexCount,
        type: "VEC2"
      },
      {
        bufferView: idxView,
        componentType: 5123, // UNSIGNED_SHORT
        count: mesh.indices.length,
        type: "SCALAR"
      }
    ],
    samplers: [
      {
        magFilter: 9729, // LINEAR
        minFilter: 9987, // LINEAR_MIPMAP_LINEAR
        wrapS: 10497, // REPEAT
        wrapT: 10497
      }
    ],
    images: [
      {
        name: `${name}BaseColor`,
        bufferView: imgView,
        mimeType: "image/png"
      }
    ],
    textures: [{ sampler: 0, source: 0 }],
    materials: [
      {
        name: `${name}PbrMaterial`,
        pbrMetallicRoughness: {
          baseColorFactor: material.baseColorFactor,
          metallicFactor: material.metallicFactor,
          roughnessFactor: material.roughnessFactor,
          baseColorTexture: { index: 0 }
        },
        emissiveFactor: material.emissiveFactor ?? [0, 0, 0]
      }
    ],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: {
              POSITION: 0,
              NORMAL: 1,
              TEXCOORD_0: 2
            },
            indices: 3,
            material: 0
          }
        ]
      }
    ]
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonChunk = pad4(jsonRaw, 0x20); // space-padded per glTF 2.0 spec

  const totalLength = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  const glb = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, glb);
  console.log(
    `Generated ${outPath}: ${glb.length} bytes (${vertexCount} verts, ${mesh.indices.length / 3} tris, embedded PNG ${pngBuffer.length} bytes)`
  );
}

writeGlb({
  outPath: resolve(assetsDir, "beacon-monument.glb"),
  name: "BeaconMonument",
  mesh: buildMonumentMesh(),
  material: {
    baseColorFactor: [0.92, 0.96, 1.0, 1.0],
    metallicFactor: 0.82,
    roughnessFactor: 0.22,
    emissiveFactor: [0.06, 0.14, 0.2]
  },
  pngBuffer: makeMonumentTexture(128)
});

writeGlb({
  outPath: resolve(assetsDir, "orbital-drone.glb"),
  name: "OrbitalDrone",
  mesh: buildOrbitalDroneMesh(),
  material: {
    baseColorFactor: [1.0, 1.0, 1.0, 1.0],
    metallicFactor: 0.85,
    roughnessFactor: 0.2,
    emissiveFactor: [0.02, 0.03, 0.05]
  },
  pngBuffer: makeDroneTexture(64)
});
