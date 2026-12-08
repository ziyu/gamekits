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

// --- Skinned PBR Bipedal Guardian Walker (.glb with 10 joints + 3 animation clips) ---
function makeGuardianTexture(size = 128) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x += 1) {
      const u = x / (size - 1);
      const seam = Math.abs(((u * 6) % 1) - 0.5) > 0.45 || Math.abs(((v * 12) % 1) - 0.5) > 0.46;
      const brushed = Math.sin(u * Math.PI * 24) * 6;
      let r = 205 + brushed;
      let g = 216 + brushed;
      let b = 230 + brushed;

      if (v < 0.25) {
        // Boots & shins: vivid amber-gold armored greaves so leg stride stands out sharply.
        r = 242 + brushed;
        g = 172 + brushed * 0.7;
        b = 54 + brushed * 0.4;
        if (v > 0.19) {
          r = 64;
          g = 78;
          b = 98;
        }
      } else if (v < 0.5) {
        // Thighs & pelvis: deep cobalt titanium with bright cyan trim.
        r = 72 + brushed;
        g = 118 + brushed;
        b = 186 + brushed;
        if (Math.abs(v - 0.38) < 0.03) {
          r = 120;
          g = 236;
          b = 255;
        }
      } else if (v < 0.75) {
        // Torso & arms: luminous pearl-silver armor with neon cyan chest core & coral gauntlet stripe.
        r = 224 + brushed;
        g = 234 + brushed;
        b = 246 + brushed;
        if (v > 0.56 && v < 0.63 && u > 0.32 && u < 0.68) {
          r = 95;
          g = 242;
          b = 255;
        } else if (v > 0.67 && v < 0.73) {
          r = 245;
          g = 112;
          b = 68;
        }
      } else {
        // Head & visor: dark visor band with glowing cyan eye slit & gold crest.
        r = 198 + brushed;
        g = 212 + brushed;
        b = 232 + brushed;
        if (v > 0.82 && v < 0.89) {
          r = 92;
          g = 248;
          b = 255;
        } else if (v > 0.93) {
          r = 246;
          g = 196;
          b = 76;
        }
      }

      if (seam) {
        r *= 0.72;
        g *= 0.74;
        b *= 0.78;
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

function eulerXyzToQuat(rx, ry, rz) {
  const hx = rx * 0.5;
  const hy = ry * 0.5;
  const hz = rz * 0.5;
  const cx = Math.cos(hx);
  const sx = Math.sin(hx);
  const cy = Math.cos(hy);
  const sy = Math.sin(hy);
  const cz = Math.cos(hz);
  const sz = Math.sin(hz);
  // q = qz * qy * qx
  const x = sx * cy * cz - cx * sy * sz;
  const y = cx * sy * cz + sx * cy * sz;
  const z = cx * cy * sz - sx * sy * cz;
  const w = cx * cy * cz + sx * sy * sz;
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

class SkinnedMeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.joints = [];
    this.weights = [];
    this.indices = [];
  }

  addSkinnedQuad(a, b, c, d, uvA, uvB, uvC, uvD, jA, wA, jB, wB, jC, wC, jD, wD) {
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
    this.positions.push(...a, ...b, ...c, ...d);
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uvs.push(...uvA, ...uvB, ...uvC, ...uvD);
    this.joints.push(...jA, ...jB, ...jC, ...jD);
    this.weights.push(...wA, ...wB, ...wC, ...wD);
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addBlendedBox(
    cx,
    yBottom,
    yTop,
    cz,
    hxBottom,
    hzBottom,
    hxTop,
    hzTop,
    vBottom,
    vTop,
    bottomJoint,
    bottomWeight,
    topJoint,
    topWeight
  ) {
    const jBot = [bottomJoint[0], bottomJoint[1], 0, 0];
    const wBot = [bottomWeight[0], bottomWeight[1], 0, 0];
    const jTop = [topJoint[0], topJoint[1], 0, 0];
    const wTop = [topWeight[0], topWeight[1], 0, 0];

    const b00 = [cx - hxBottom, yBottom, cz + hzBottom];
    const b10 = [cx + hxBottom, yBottom, cz + hzBottom];
    const b11 = [cx + hxBottom, yBottom, cz - hzBottom];
    const b01 = [cx - hxBottom, yBottom, cz - hzBottom];

    const t00 = [cx - hxTop, yTop, cz + hzTop];
    const t10 = [cx + hxTop, yTop, cz + hzTop];
    const t11 = [cx + hxTop, yTop, cz - hzTop];
    const t01 = [cx - hxTop, yTop, cz - hzTop];

    // +Z front (CCW outward)
    this.addSkinnedQuad(
      b00,
      b10,
      t10,
      t00,
      [0, vBottom],
      [1, vBottom],
      [1, vTop],
      [0, vTop],
      jBot,
      wBot,
      jBot,
      wBot,
      jTop,
      wTop,
      jTop,
      wTop
    );
    // -Z back
    this.addSkinnedQuad(
      b11,
      b01,
      t01,
      t11,
      [0, vBottom],
      [1, vBottom],
      [1, vTop],
      [0, vTop],
      jBot,
      wBot,
      jBot,
      wBot,
      jTop,
      wTop,
      jTop,
      wTop
    );
    // +X right
    this.addSkinnedQuad(
      b10,
      b11,
      t11,
      t10,
      [0, vBottom],
      [1, vBottom],
      [1, vTop],
      [0, vTop],
      jBot,
      wBot,
      jBot,
      wBot,
      jTop,
      wTop,
      jTop,
      wTop
    );
    // -X left
    this.addSkinnedQuad(
      b01,
      b00,
      t00,
      t01,
      [0, vBottom],
      [1, vBottom],
      [1, vTop],
      [0, vTop],
      jBot,
      wBot,
      jBot,
      wBot,
      jTop,
      wTop,
      jTop,
      wTop
    );
    // +Y top cap
    this.addSkinnedQuad(
      t00,
      t10,
      t11,
      t01,
      [0, vTop],
      [1, vTop],
      [1, vTop],
      [0, vTop],
      jTop,
      wTop,
      jTop,
      wTop,
      jTop,
      wTop,
      jTop,
      wTop
    );
    // -Y bottom cap
    this.addSkinnedQuad(
      b01,
      b11,
      b10,
      b00,
      [0, vBottom],
      [1, vBottom],
      [1, vBottom],
      [0, vBottom],
      jBot,
      wBot,
      jBot,
      wBot,
      jBot,
      wBot,
      jBot,
      wBot
    );
  }

  addRigidBox(cx, yBottom, yTop, cz, hxBottom, hzBottom, hxTop, hzTop, vBottom, vTop, jointIndex) {
    this.addBlendedBox(
      cx,
      yBottom,
      yTop,
      cz,
      hxBottom,
      hzBottom,
      hxTop,
      hzTop,
      vBottom,
      vTop,
      [jointIndex, 0],
      [1, 0],
      [jointIndex, 0],
      [1, 0]
    );
  }
}

function buildGuardianWalker() {
  // 10 real joints:
  // 0: root, 1: pelvis, 2: torso, 3: head,
  // 4: arm_l, 5: arm_r, 6: leg_l, 7: shin_l, 8: leg_r, 9: shin_r
  const jointsDef = [
    { name: "root", parent: -1, translation: [0, 0, 0] },
    { name: "pelvis", parent: 0, translation: [0, 1.55, 0] },
    { name: "torso", parent: 1, translation: [0, 0.5, 0] },
    { name: "head", parent: 2, translation: [0, 1.05, 0] },
    { name: "arm_l", parent: 2, translation: [-0.82, 0.85, 0] },
    { name: "arm_r", parent: 2, translation: [0.82, 0.85, 0] },
    { name: "leg_l", parent: 1, translation: [-0.36, -0.05, 0] },
    { name: "shin_l", parent: 6, translation: [0, -0.75, 0] },
    { name: "leg_r", parent: 1, translation: [0.36, -0.05, 0] },
    { name: "shin_r", parent: 8, translation: [0, -0.75, 0] }
  ];

  // Compute bind-pose world positions for exact inverseBindMatrices.
  const worldPos = [];
  for (let i = 0; i < jointsDef.length; i += 1) {
    const j = jointsDef[i];
    if (j.parent < 0) {
      worldPos.push([...j.translation]);
    } else {
      const p = worldPos[j.parent];
      worldPos.push([p[0] + j.translation[0], p[1] + j.translation[1], p[2] + j.translation[2]]);
    }
  }

  const inverseBindMatrices = new Float32Array(jointsDef.length * 16);
  for (let i = 0; i < jointsDef.length; i += 1) {
    const off = i * 16;
    const wp = worldPos[i];
    // Column-major translation(-wp)
    inverseBindMatrices[off + 0] = 1;
    inverseBindMatrices[off + 5] = 1;
    inverseBindMatrices[off + 10] = 1;
    inverseBindMatrices[off + 12] = -wp[0];
    inverseBindMatrices[off + 13] = -wp[1];
    inverseBindMatrices[off + 14] = -wp[2];
    inverseBindMatrices[off + 15] = 1;
  }

  const m = new SkinnedMeshBuilder();

  // Pelvis armored core (joint 1)
  m.addRigidBox(0, 1.38, 1.88, 0, 0.46, 0.3, 0.52, 0.34, 0.28, 0.48, 1);

  // Waist flexible connector (blended pelvis 1 <-> torso 2)
  m.addBlendedBox(
    0,
    1.86,
    2.18,
    0,
    0.38,
    0.26,
    0.48,
    0.32,
    0.42,
    0.54,
    [1, 2],
    [0.75, 0.25],
    [2, 1],
    [0.85, 0.15]
  );

  // Armored chest & shoulders (joint 2)
  m.addRigidBox(0, 2.15, 3.04, 0, 0.56, 0.36, 0.74, 0.44, 0.52, 0.72, 2);
  // Backpack thruster fin (joint 2)
  m.addRigidBox(0, 2.3, 2.98, -0.48, 0.32, 0.14, 0.42, 0.16, 0.28, 0.46, 2);

  // Head & glowing visor crest (joint 3)
  m.addRigidBox(0, 3.06, 3.58, 0.04, 0.28, 0.28, 0.24, 0.25, 0.77, 0.96, 3);
  // Head crest fin (joint 3)
  m.addRigidBox(0, 3.54, 3.82, 0.0, 0.08, 0.24, 0.05, 0.18, 0.92, 0.99, 3);

  // Left arm (joint 4, shoulder blended with torso 2)
  m.addBlendedBox(
    -0.88,
    2.55,
    3.04,
    0,
    0.22,
    0.22,
    0.28,
    0.26,
    0.52,
    0.66,
    [4, 2],
    [0.9, 0.1],
    [4, 2],
    [0.7, 0.3]
  );
  m.addRigidBox(-0.92, 1.72, 2.58, 0.04, 0.18, 0.18, 0.2, 0.2, 0.64, 0.74, 4);

  // Right arm (joint 5, shoulder blended with torso 2)
  m.addBlendedBox(
    0.88,
    2.55,
    3.04,
    0,
    0.22,
    0.22,
    0.28,
    0.26,
    0.52,
    0.66,
    [5, 2],
    [0.9, 0.1],
    [5, 2],
    [0.7, 0.3]
  );
  m.addRigidBox(0.92, 1.72, 2.58, 0.04, 0.18, 0.18, 0.2, 0.2, 0.64, 0.74, 5);

  // Left thigh (joint 6, hip blended with pelvis 1)
  m.addBlendedBox(
    -0.36,
    0.76,
    1.52,
    0,
    0.2,
    0.22,
    0.24,
    0.25,
    0.27,
    0.46,
    [6, 7],
    [0.85, 0.15],
    [6, 1],
    [0.8, 0.2]
  );
  // Left shin & armored boot (joint 7)
  m.addBlendedBox(
    -0.36,
    0.16,
    0.78,
    0,
    0.18,
    0.2,
    0.22,
    0.22,
    0.04,
    0.23,
    [7, 0],
    [1, 0],
    [7, 6],
    [0.85, 0.15]
  );
  m.addRigidBox(-0.36, 0.0, 0.2, 0.1, 0.22, 0.34, 0.2, 0.28, 0.02, 0.17, 7);

  // Right thigh (joint 8, hip blended with pelvis 1)
  m.addBlendedBox(
    0.36,
    0.76,
    1.52,
    0,
    0.2,
    0.22,
    0.24,
    0.25,
    0.27,
    0.46,
    [8, 9],
    [0.85, 0.15],
    [8, 1],
    [0.8, 0.2]
  );
  // Right shin & armored boot (joint 9)
  m.addBlendedBox(
    0.36,
    0.16,
    0.78,
    0,
    0.18,
    0.2,
    0.22,
    0.22,
    0.04,
    0.23,
    [9, 0],
    [1, 0],
    [9, 8],
    [0.85, 0.15]
  );
  m.addRigidBox(0.36, 0.0, 0.2, 0.1, 0.22, 0.34, 0.2, 0.28, 0.02, 0.17, 9);

  // --- Build 3 real glTF animation clips ---
  const sampleTrack = (durationSec, steps, fn) => {
    const times = new Float32Array(steps + 1);
    const values = [];
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      times[i] = u * durationSec;
      values.push(...fn(u));
    }
    return { times, values: new Float32Array(values) };
  };

  const idleSteps = 16;
  const idleDuration = 2.0;
  const idleChannels = [
    {
      joint: 1,
      path: "translation",
      ...sampleTrack(idleDuration, idleSteps, (u) => [
        0,
        1.55 + 0.07 * Math.sin(u * Math.PI * 2),
        0
      ])
    },
    {
      joint: 2,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, (u) =>
        eulerXyzToQuat(0.05 * Math.sin(u * Math.PI * 2), 0.08 * Math.sin(u * Math.PI * 2), 0)
      )
    },
    {
      joint: 3,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, (u) =>
        eulerXyzToQuat(0.04 * Math.cos(u * Math.PI * 2), 0.28 * Math.sin(u * Math.PI * 2), 0)
      )
    },
    {
      joint: 4,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, (u) =>
        eulerXyzToQuat(0.14 * Math.sin(u * Math.PI * 2), 0, 0.16 + 0.05 * Math.sin(u * Math.PI * 2))
      )
    },
    {
      joint: 5,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, (u) =>
        eulerXyzToQuat(
          -0.14 * Math.sin(u * Math.PI * 2),
          0,
          -0.16 - 0.05 * Math.sin(u * Math.PI * 2)
        )
      )
    },
    {
      joint: 6,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, () => eulerXyzToQuat(-0.06, 0, -0.04))
    },
    {
      joint: 7,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, () => eulerXyzToQuat(0.1, 0, 0))
    },
    {
      joint: 8,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, () => eulerXyzToQuat(-0.06, 0, 0.04))
    },
    {
      joint: 9,
      path: "rotation",
      ...sampleTrack(idleDuration, idleSteps, () => eulerXyzToQuat(0.1, 0, 0))
    }
  ];

  const walkSteps = 16;
  const walkDuration = 1.0;
  const walkChannels = [
    {
      joint: 1,
      path: "translation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return [0, 1.52 + 0.13 * Math.abs(Math.sin(phi)), 0];
      })
    },
    {
      joint: 1,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return eulerXyzToQuat(0, 0.16 * Math.sin(phi), 0.05 * Math.cos(phi));
      })
    },
    {
      joint: 2,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return eulerXyzToQuat(0.12, -0.24 * Math.sin(phi), -0.04 * Math.cos(phi));
      })
    },
    {
      joint: 3,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return eulerXyzToQuat(-0.08, 0.1 * Math.sin(phi), 0);
      })
    },
    {
      joint: 4,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return eulerXyzToQuat(-0.82 * Math.sin(phi), 0, 0.18);
      })
    },
    {
      joint: 5,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return eulerXyzToQuat(0.82 * Math.sin(phi), 0, -0.18);
      })
    },
    {
      joint: 6,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return eulerXyzToQuat(0.84 * Math.sin(phi), 0, 0);
      })
    },
    {
      joint: 7,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        const bend = Math.max(0, -Math.cos(phi)) * 0.98 + 0.08;
        return eulerXyzToQuat(bend, 0, 0);
      })
    },
    {
      joint: 8,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        return eulerXyzToQuat(-0.84 * Math.sin(phi), 0, 0);
      })
    },
    {
      joint: 9,
      path: "rotation",
      ...sampleTrack(walkDuration, walkSteps, (u) => {
        const phi = u * Math.PI * 2;
        const bend = Math.max(0, Math.cos(phi)) * 0.98 + 0.08;
        return eulerXyzToQuat(bend, 0, 0);
      })
    }
  ];

  const saluteSteps = 12;
  const saluteDuration = 0.9;
  const saluteEnvelope = (u) => {
    if (u < 0.25) {
      const k = u / 0.25;
      return k * k * (3 - 2 * k);
    }
    if (u <= 0.72) {
      return 1.0;
    }
    const k = (1 - u) / 0.28;
    return Math.max(0, k * k * (3 - 2 * k));
  };
  const saluteChannels = [
    {
      joint: 1,
      path: "translation",
      ...sampleTrack(saluteDuration, saluteSteps, (u) => [0, 1.55 + 0.08 * saluteEnvelope(u), 0])
    },
    {
      joint: 2,
      path: "rotation",
      ...sampleTrack(saluteDuration, saluteSteps, (u) => {
        const e = saluteEnvelope(u);
        return eulerXyzToQuat(-0.16 * e, -0.22 * e, 0);
      })
    },
    {
      joint: 3,
      path: "rotation",
      ...sampleTrack(saluteDuration, saluteSteps, (u) => {
        const e = saluteEnvelope(u);
        return eulerXyzToQuat(-0.18 * e, 0.16 * e, 0);
      })
    },
    {
      joint: 4,
      path: "rotation",
      ...sampleTrack(saluteDuration, saluteSteps, (u) => {
        const e = saluteEnvelope(u);
        return eulerXyzToQuat(0.32 * e, 0, 0.42 * e + 0.14);
      })
    },
    {
      joint: 5,
      path: "rotation",
      ...sampleTrack(saluteDuration, saluteSteps, (u) => {
        const e = saluteEnvelope(u);
        return eulerXyzToQuat(-2.35 * e, 0, -0.48 * e - 0.14);
      })
    }
  ];

  return {
    mesh: m,
    jointsDef,
    inverseBindMatrices,
    animations: [
      { name: "idle", channels: idleChannels },
      { name: "walk", channels: walkChannels },
      { name: "salute", channels: saluteChannels }
    ]
  };
}

function writeSkinnedGlb({ outPath, name, model, material, pngBuffer }) {
  const { mesh, jointsDef, inverseBindMatrices, animations } = model;
  const posArr = new Float32Array(mesh.positions);
  const normArr = new Float32Array(mesh.normals);
  const uvArr = new Float32Array(mesh.uvs);
  const jointsArr = new Uint8Array(mesh.joints);
  const weightsArr = new Float32Array(mesh.weights);
  const idxArr = new Uint16Array(mesh.indices);

  const parts = [];
  const bufferViews = [];
  const accessors = [];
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

  const pushTypedAccessor = (typedArray, componentType, type, target, includeMinMax = false) => {
    const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const viewIdx = pushView(bytes, target);
    const comps =
      type === "SCALAR" ? 1 : type === "VEC2" ? 2 : type === "VEC3" ? 3 : type === "VEC4" ? 4 : 16;
    const count = typedArray.length / comps;
    const acc = {
      bufferView: viewIdx,
      componentType,
      count,
      type
    };
    if (includeMinMax && type === "SCALAR") {
      let minV = Infinity;
      let maxV = -Infinity;
      for (let i = 0; i < typedArray.length; i += 1) {
        if (typedArray[i] < minV) minV = typedArray[i];
        if (typedArray[i] > maxV) maxV = typedArray[i];
      }
      acc.min = [minV];
      acc.max = [maxV];
    } else if (includeMinMax && type === "VEC3") {
      const { min, max } = computeMinMax3(typedArray);
      acc.min = min;
      acc.max = max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  };

  const posAcc = pushTypedAccessor(posArr, 5126, "VEC3", 34962, true);
  const normAcc = pushTypedAccessor(normArr, 5126, "VEC3", 34962, false);
  const uvAcc = pushTypedAccessor(uvArr, 5126, "VEC2", 34962, false);
  const jointsAcc = pushTypedAccessor(jointsArr, 5121, "VEC4", 34962, false); // UNSIGNED_BYTE
  const weightsAcc = pushTypedAccessor(weightsArr, 5126, "VEC4", 34962, false);
  const idxAcc = pushTypedAccessor(idxArr, 5123, "SCALAR", 34963, false); // UNSIGNED_SHORT
  const ibmAcc = pushTypedAccessor(inverseBindMatrices, 5126, "MAT4", undefined, false);
  const imgView = pushView(pngBuffer, undefined);

  // Node 0 = skinned mesh node; Nodes 1..=N = joint nodes.
  const nodes = [{ name, mesh: 0, skin: 0 }];
  const jointNodeIndices = [];
  for (let i = 0; i < jointsDef.length; i += 1) {
    jointNodeIndices.push(i + 1);
    nodes.push({
      name: jointsDef[i].name,
      translation: jointsDef[i].translation,
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1]
    });
  }
  for (let i = 0; i < jointsDef.length; i += 1) {
    const parent = jointsDef[i].parent;
    if (parent >= 0) {
      const parentNode = nodes[parent + 1];
      parentNode.children ??= [];
      parentNode.children.push(i + 1);
    }
  }

  const gltfAnimations = animations.map((anim) => {
    const samplers = [];
    const channels = [];
    for (const ch of anim.channels) {
      const inputAcc = pushTypedAccessor(ch.times, 5126, "SCALAR", undefined, true);
      const valType = ch.path === "rotation" ? "VEC4" : "VEC3";
      const outputAcc = pushTypedAccessor(ch.values, 5126, valType, undefined, false);
      const samplerIdx = samplers.length;
      samplers.push({
        input: inputAcc,
        output: outputAcc,
        interpolation: "LINEAR"
      });
      channels.push({
        sampler: samplerIdx,
        target: {
          node: ch.joint + 1,
          path: ch.path
        }
      });
    }
    return {
      name: anim.name,
      samplers,
      channels
    };
  });

  const binChunk = Buffer.concat(parts);
  const vertexCount = mesh.positions.length / 3;

  const gltf = {
    asset: {
      version: "2.0",
      generator: "GameKits Deterministic Skinned PBR GLB Generator"
    },
    scene: 0,
    scenes: [{ name: `${name}Scene`, nodes: [0, 1] }],
    nodes,
    skins: [
      {
        name: `${name}Skeleton`,
        skeleton: 1,
        joints: jointNodeIndices,
        inverseBindMatrices: ibmAcc
      }
    ],
    animations: gltfAnimations,
    buffers: [{ byteLength: binChunk.length }],
    bufferViews,
    accessors,
    samplers: [
      {
        magFilter: 9729,
        minFilter: 9987,
        wrapS: 10497,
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
              POSITION: posAcc,
              NORMAL: normAcc,
              TEXCOORD_0: uvAcc,
              JOINTS_0: jointsAcc,
              WEIGHTS_0: weightsAcc
            },
            indices: idxAcc,
            material: 0
          }
        ]
      }
    ]
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonChunk = pad4(jsonRaw, 0x20);

  const totalLength = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);

  const glb = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, glb);
  console.log(
    `Generated ${outPath}: ${glb.length} bytes (${vertexCount} verts, ${mesh.indices.length / 3} tris, ${jointsDef.length} joints, ${animations.length} clips, embedded PNG ${pngBuffer.length} bytes)`
  );
}

writeSkinnedGlb({
  outPath: resolve(assetsDir, "guardian-walker.glb"),
  name: "GuardianWalker",
  model: buildGuardianWalker(),
  material: {
    baseColorFactor: [1.0, 1.0, 1.0, 1.0],
    metallicFactor: 0.72,
    roughnessFactor: 0.28,
    emissiveFactor: [0.04, 0.08, 0.12]
  },
  pngBuffer: makeGuardianTexture(128)
});
