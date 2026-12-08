import { buildVpk, md5 } from "../src/vpk.js";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const hex = (b) => Buffer.from(b).toString("hex");
for (const s of ["", "abc", "x".repeat(1000)])
  if (hex(await md5(new TextEncoder().encode(s))) !== createHash("md5").update(s).digest("hex")) throw new Error("md5 mismatch: " + s.length);

const files = [
  { path: "particles/test/a.vpcf_c", data: new TextEncoder().encode("hello particle") },
  { path: "materials/true_projectiles/true.vmat_c", data: new Uint8Array([1, 2, 3, 4, 5]) },
  { path: "readme.txt", data: new TextEncoder().encode("root file") },
];
const dir = join(tmpdir(), "vpktest"); mkdirSync(dir, { recursive: true });
const vpkPath = join(dir, "pak01_dir.vpk");
writeFileSync(vpkPath, await buildVpk(files));
const py = new URL("../../.venv/bin/python", import.meta.url).pathname;
const out = execFileSync(py, ["-I", "-c", `
import vpk, sys
p = vpk.open(sys.argv[1])
for path in sorted(p): f = p[path]; print(path, f.read().hex(), f.verify())
`, vpkPath]).toString();
console.log(out.trim());
for (const f of files) if (!out.includes(f.path + " " + hex(f.data) + " True")) throw new Error("missing/bad " + f.path);
const s2v = new URL("../../tools/s2v/Source2Viewer-CLI", import.meta.url).pathname;
console.log(execFileSync(s2v, ["-i", vpkPath, "--vpk_list"]).toString().trim());
console.log("vpk ok");
