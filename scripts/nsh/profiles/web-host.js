// Page-side registration, not an application renderer or second event loop.
import { registerWebWgpuViewport } from "./web-wgpu-renderer.js";

export function createHost(player) {
  const handleWgpuPost = registerWebWgpuViewport(player);
  return {
    async call(name, args) {
      if (name === "wgpu.texture.decode") {
        const url = args?.url;
        if (typeof url !== "string" || !url.startsWith("data:image/svg+xml,")) {
          throw new Error("Wgpu SVG textures require an inline SVG data URL");
        }
        const image = new Image();
        image.src = url;
        await image.decode();
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, width, height).data;
        let bytes = "";
        for (let offset = 0; offset < pixels.length; offset += 0x8000) {
          bytes += String.fromCharCode(...pixels.subarray(offset, offset + 0x8000));
        }
        return { width, height, rgba: btoa(bytes) };
      }
      throw new Error(`Unsupported viewport host call: ${name}`);
    },
    post: handleWgpuPost
  };
}
