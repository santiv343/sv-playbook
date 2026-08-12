import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.join(root, "plan-manifest.json");
const statusPath = path.join(root, "STATUS.md");
const contractPath = path.resolve(
  root,
  "../../specs/architecture-2026-07-23/implementation-contract.md",
);
const write = process.argv.includes("--write");
const errors = [];

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const contract = fs.readFileSync(contractPath, "utf8");
const packageById = new Map();
const acceptanceOwner = new Map();
const coverageByRequirement = new Map();
const coveragePairs = new Set();

function normalize(value) {
  return value.replace(/\r\n/g, "\n");
}

function extract(text, pattern, label, file) {
  const value = text.match(pattern)?.[1]?.trim();
  if (!value) errors.push(`${file}: missing ${label}`);
  return value ?? "";
}

function expandAcceptanceSpec(packageId, spec) {
  const result = [];
  for (const part of spec.split(",")) {
    const range = part.match(/^AC(\d+)\.\.AC(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (end < start) {
        errors.push(`${packageId}: descending coverage range ${part}`);
        continue;
      }
      for (let number = start; number <= end; number += 1) {
        result.push(`${packageId}-AC${number}`);
      }
      continue;
    }
    const single = part.match(/^AC(\d+)$/);
    if (!single) {
      errors.push(`${packageId}: invalid coverage token ${part}`);
      continue;
    }
    result.push(`${packageId}-AC${single[1]}`);
  }
  return result;
}

for (const entry of manifest.packages) {
  if (packageById.has(entry.id)) errors.push(`${entry.id}: duplicate manifest ID`);
  const filePath = path.join(root, entry.file);
  if (!fs.existsSync(filePath)) {
    errors.push(`${entry.id}: missing ${entry.file}`);
    continue;
  }

  const text = fs.readFileSync(filePath, "utf8");
  const id = extract(text, /^# (PKG-\d+)/m, "package ID", entry.file);
  const title = extract(text, /^# PKG-\d+ — (.+)$/m, "title", entry.file);
  const type = extract(text, /^\*\*Type:\*\* (.+)$/m, "type", entry.file);
  const outcome = extract(
    text,
    /^\*\*Outcome:\*\* ([\s\S]+?)\n\n## What to build/m,
    "outcome",
    entry.file,
  ).replace(/\s+/g, " ");
  const blockedText = extract(
    text,
    /^\*\*Blocked by:\*\* (.+)$/m,
    "Blocked by",
    entry.file,
  );
  const blockedBy = [...blockedText.matchAll(/PKG-\d+/g)].map(
    (match) => match[0],
  );
  if (id !== entry.id) errors.push(`${entry.file}: ID ${id} != ${entry.id}`);
  if (JSON.stringify(blockedBy) !== JSON.stringify(entry.blockedBy)) {
    errors.push(
      `${entry.id}: package blockers ${JSON.stringify(blockedBy)} != manifest ${JSON.stringify(entry.blockedBy)}`,
    );
  }

  const acceptances = [
    ...text.matchAll(/`(PKG-\d+-AC\d+)`/g),
  ].map((match) => match[1]);
  for (const acceptance of acceptances) {
    if (!acceptance.startsWith(`${entry.id}-`)) {
      errors.push(`${entry.file}: foreign acceptance ${acceptance}`);
    }
    if (acceptanceOwner.has(acceptance)) {
      errors.push(`${acceptance}: appears in multiple package files`);
    }
    acceptanceOwner.set(acceptance, entry.id);
  }

  const coverageBlock = extract(
    text,
    /^\*\*Coverage source:\*\* ([\s\S]+?)\n\*\*Outcome:/m,
    "Coverage source",
    entry.file,
  );
  for (const match of coverageBlock.matchAll(/`(REQ-\d+)=(AC[^`]*)`/g)) {
    const requirement = match[1];
    for (const acceptance of expandAcceptanceSpec(entry.id, match[2])) {
      const pair = `${requirement}:${acceptance}`;
      if (coveragePairs.has(pair)) errors.push(`duplicate coverage pair ${pair}`);
      coveragePairs.add(pair);
      if (!coverageByRequirement.has(requirement)) {
        coverageByRequirement.set(requirement, []);
      }
      coverageByRequirement.get(requirement).push(acceptance);
    }
  }

  packageById.set(entry.id, { ...entry, title, type, outcome, acceptances });
}

for (const entry of manifest.packages) {
  for (const blocker of entry.blockedBy) {
    const dependency = packageById.get(blocker);
    if (!dependency) {
      errors.push(`${entry.id}: unknown blocker ${blocker}`);
      continue;
    }
    if (dependency.wave >= entry.wave) {
      errors.push(`${entry.id}: blocker ${blocker} is not in an earlier wave`);
    }
  }
}

const visiting = new Set();
const visited = new Set();
function visit(id, trail = []) {
  if (visiting.has(id)) {
    errors.push(`dependency cycle: ${[...trail, id].join(" -> ")}`);
    return;
  }
  if (visited.has(id)) return;
  visiting.add(id);
  for (const blocker of packageById.get(id)?.blockedBy ?? []) {
    visit(blocker, [...trail, id]);
  }
  visiting.delete(id);
  visited.add(id);
}
for (const id of packageById.keys()) visit(id);

const requirementRows = [
  ...contract.matchAll(/^\| `(REQ-\d+)` \| (.+) \|$/gm),
].map((match) => ({ id: match[1], text: match[2] }));
const requirementIds = new Set(requirementRows.map(({ id }) => id));

for (const [requirement, acceptances] of coverageByRequirement) {
  if (!requirementIds.has(requirement)) {
    errors.push(`${requirement}: coverage references unknown requirement`);
  }
  for (const acceptance of acceptances) {
    if (!acceptanceOwner.has(acceptance)) {
      errors.push(`${requirement}: unknown acceptance ${acceptance}`);
    }
  }
}
for (const { id } of requirementRows) {
  if (!coverageByRequirement.has(id)) errors.push(`${id}: no acceptance coverage`);
}
for (const acceptance of acceptanceOwner.keys()) {
  if (![...coveragePairs].some((pair) => pair.endsWith(`:${acceptance}`))) {
    errors.push(`${acceptance}: not mapped to any requirement`);
  }
}

const status = fs.readFileSync(statusPath, "utf8");
const statusPackages = [
  ...status.matchAll(/^\| `(PKG-\d+)` \|/gm),
].map((match) => match[1]);
const manifestPackages = manifest.packages.map(({ id }) => id);
if (JSON.stringify(statusPackages) !== JSON.stringify(manifestPackages)) {
  errors.push("STATUS.md package rows/order drift from plan-manifest.json");
}

const waves = new Map();
for (const entry of manifest.packages) {
  if (!waves.has(entry.wave)) waves.set(entry.wave, []);
  waves.get(entry.wave).push(entry.id);
}

const planLines = [
  "# Target v2 — generated execution plan",
  "",
  "<!-- GENERATED by generate-plan.mjs from plan-manifest.json and PKG files. -->",
  "",
  "El grafo canónico vive en [plan-manifest.json](plan-manifest.json).",
  "",
  "## Waves",
  "",
  "| Wave | Packages | Parallel |",
  "|---:|---|---|",
  ...[...waves.entries()]
    .sort(([left], [right]) => left - right)
    .map(
      ([wave, ids]) =>
        `| ${wave} | ${ids.map((id) => `\`${id}\``).join(", ")} | ${ids.length > 1 ? "sí" : "no"} |`,
    ),
  "",
  "## Packages and blockers",
  "",
  "| Package | Wave | Blocked by | Type | Outcome |",
  "|---|---:|---|---|---|",
  ...manifest.packages.map((entry) => {
    const pkg = packageById.get(entry.id);
    const blockers = entry.blockedBy.length
      ? entry.blockedBy.map((id) => `\`${id}\``).join(", ")
      : "—";
    return `| [${entry.id}](${entry.file}) | ${entry.wave} | ${blockers} | ${pkg.type} | ${pkg.outcome} |`;
  }),
  "",
  "## Slice gates",
  "",
  "- S0: `PKG-029`.",
  "- S1: `PKG-109`.",
  "- S2: `PKG-209`.",
  "- S3: `PKG-309`; no continuar si falla complexity gate.",
  "- S4/final: `PKG-409`.",
  "",
].join("\n");

const coverageLines = [
  "# Target v2 — generated requirements coverage",
  "",
  "<!-- GENERATED by generate-plan.mjs from Coverage source metadata in PKG files. -->",
  "",
  "**Authority:** [implementation-contract.md](../../specs/architecture-2026-07-23/implementation-contract.md)",
  "",
  "Una acceptance puede probar más de un requisito. Lo inválido es repetir el",
  "mismo par `requirement + acceptance`, referenciar IDs inexistentes o dejar",
  "una acceptance/requisito sin cobertura.",
  "",
  "| Requirement | Acceptance evidence |",
  "|---|---|",
  ...requirementRows.map(({ id, text }) => {
    const references = (coverageByRequirement.get(id) ?? [])
      .map((acceptance) => `\`${acceptance}\``)
      .join(", ");
    return `| \`${id}\` ${text} | ${references} |`;
  }),
  "",
  "## Coverage gate",
  "",
  "`node generate-plan.mjs --check` falla ante:",
  "",
  "- package, blocker, requirement o acceptance inexistente;",
  "- ciclo o blocker en la misma/later wave;",
  "- par requirement+acceptance duplicado;",
  "- acceptance o requirement sin cobertura;",
  "- drift de `PLAN.md` o `COVERAGE.md` respecto de sus fuentes.",
  "",
].join("\n");

function emit(file, content) {
  const target = path.join(root, file);
  if (write) {
    fs.writeFileSync(target, content, "utf8");
    return;
  }
  if (!fs.existsSync(target) || normalize(fs.readFileSync(target, "utf8")) !== content) {
    errors.push(`${file}: generated output drift; run node generate-plan.mjs --write`);
  }
}

emit("PLAN.md", planLines);
emit("COVERAGE.md", coverageLines);

if (errors.length > 0) {
  for (const error of errors) console.error(`ERROR ${error}`);
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      packages: packageById.size,
      waves: waves.size,
      requirements: requirementRows.length,
      acceptanceIds: acceptanceOwner.size,
      coveragePairs: coveragePairs.size,
      mode: write ? "write" : "check",
    },
    null,
    2,
  ),
);
