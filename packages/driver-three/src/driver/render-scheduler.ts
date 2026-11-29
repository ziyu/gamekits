/** Rendering has no private clock: the host chooses the presentation boundary. */
export function createThreeRenderScheduler(options: {
  mode: "immediate" | "manual";
  render(): void;
}) {
  let depth = 0;
  let dirty = false;
  let flushing = false;

  function flush(): void {
    if (!dirty || depth > 0 || flushing) return;
    dirty = false;
    flushing = true;
    try {
      options.render();
    } catch (error) {
      dirty = true;
      throw error;
    } finally {
      flushing = false;
    }
  }

  return {
    request() {
      dirty = true;
      if (options.mode === "immediate") flush();
    },
    flush,
    batch<T>(callback: () => T): T {
      depth += 1;
      let value: T;
      try {
        value = callback();
      } catch (error) {
        depth -= 1;
        try {
          if (options.mode === "immediate") flush();
        } catch (renderError) {
          throw new AggregateError(
            [error, renderError],
            "Three presentation batch and render both failed",
            { cause: error }
          );
        }
        throw error;
      }
      depth -= 1;
      if (options.mode === "immediate") flush();
      return value;
    }
  };
}
