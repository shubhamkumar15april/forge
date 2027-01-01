import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // The student app is a plain Vite app: there is no next/image in it.
  { files: ["student-app/**"], rules: { "@next/next/no-img-element": "off" } },
  globalIgnores(["public/app/**", "android/**", "android-web/**", "student-app/src/sw.template.js", ".next*/**", ".open-next/**", ".wrangler/**", "out/**", "build/**", "next-env.d.ts", "public/sw.js", "playwright-report/**", "test-results/**"]),
]);

export default eslintConfig;
