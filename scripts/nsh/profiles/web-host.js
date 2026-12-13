// Page-side registration, not an application renderer or second event loop.
import { registerWebWgpuViewport } from "./web-wgpu-renderer.js";

export function createHost(player) {
  const handleWgpuPost = registerWebWgpuViewport(player);
  const programs = new Map(),
    slots = new Map();
  player.registerComponent("gamekits.viewport", () => {
    const element = document.createElement("canvas");
    element.setAttribute("aria-hidden", "true");
    let id,
      dead = false,
      device,
      draw;
    const pose = new Float32Array(4);
    const resize = new ResizeObserver(() => draw?.());
    resize.observe(element);
    const submit = (angle, flags) => {
      pose[0] = angle;
      pose[2] = flags & 1;
      pose[3] = (flags >> 1) & 1;
      draw?.();
    };
    async function prepare({ shader, vertices }) {
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) throw new Error("No WebGPU adapter");
      const d = await adapter.requestDevice();
      if (dead) {
        d.destroy();
        return;
      }
      device = d;
      const context = element.getContext("webgpu"),
        format = navigator.gpu.getPreferredCanvasFormat();
      context.configure({ device: d, format, alphaMode: "premultiplied" });
      const module = d.createShaderModule({ code: shader });
      const pipeline = await d.createRenderPipelineAsync({
        layout: "auto",
        vertex: { module, entryPoint: "vs" },
        primitive: { cullMode: "back" },
        fragment: {
          module,
          entryPoint: "fs",
          targets: [
            {
              format,
              blend: {
                color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
                alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
              }
            }
          ]
        }
      });
      if (dead) return;
      const tile = d.createTexture({
        size: [2, 2],
        format: "r8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
      });
      d.queue.writeTexture(
        { texture: tile },
        new Uint8Array([255, 0, 0, 255]),
        { bytesPerRow: 2 },
        [2, 2]
      );
      const buffer = d.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      });
      const group = d.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: tile.createView() }
        ]
      });
      element.dataset.gpu = format;
      console.info("GameKits GPU", format, adapter.info?.architecture, adapter.info?.description);
      draw = () => {
        const w = Math.round(element.clientWidth * devicePixelRatio),
          h = Math.round(element.clientHeight * devicePixelRatio);
        if (!w || !h || dead) return;
        if (element.width !== w) element.width = w;
        if (element.height !== h) element.height = h;
        pose[1] = h / w;
        d.queue.writeBuffer(buffer, 0, pose);
        const cmd = d.createCommandEncoder(),
          pass = cmd.beginRenderPass({
            colorAttachments: [
              {
                view: context.getCurrentTexture().createView(),
                loadOp: "clear",
                storeOp: "store",
                clearValue: [0.045, 0.11, 0.15, 1]
              }
            ]
          });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(vertices);
        pass.end();
        d.queue.submit([cmd.finish()]);
      };
      draw();
    }
    const start = (program) => {
      void prepare(program).catch((e) => {
        element.dataset.gpuError = String(e);
        console.error("GameKits GPU", e);
      });
    };
    function destroy() {
      if (dead) return;
      dead = true;
      resize.disconnect();
      slots.delete(id);
      programs.delete(id);
      device?.destroy();
      console.info("gamekits.viewport closed", id, slots.size);
    }
    return {
      element,
      setProp(name, value) {
        if (name !== "slot") return;
        id = value;
        slots.set(id, { submit, start, destroy });
        const program = programs.get(id);
        if (program) start(program);
      },
      destroy
    };
  });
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
    post(name, msg) {
      if (handleWgpuPost(name, msg)) return;
      const slot = slots.get(msg.slot);
      if (name === "viewport.open") {
        programs.set(msg.slot, msg);
        slot?.start(msg);
      } else if (name === "viewport.frame") slot?.submit(msg.angle, msg.flags);
      else if (name === "viewport.close") {
        slot?.destroy();
        programs.delete(msg.slot);
      }
    }
  };
}
