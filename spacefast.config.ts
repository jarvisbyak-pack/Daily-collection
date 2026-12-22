import { defineConfig } from "spacefast/config";

export default defineConfig({
  name: "AK Pack Fitness Daily Collection",
  build: {
    installCommand: null,
    buildCommand: "npm run build",
    outputDirectory: "dist"
  }
});
