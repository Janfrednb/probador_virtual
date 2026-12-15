import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  // @pv/shared se publica como fuente TS: se empaqueta dentro del build
  noExternal: ["@pv/shared"],
});
