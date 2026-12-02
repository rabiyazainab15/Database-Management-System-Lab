// Builds docs/er-diagram.html from the Mermaid diagrams in docs/database-design.md.
// Run: npm run er   (re-run whenever database-design.md changes)
const fs = require('fs');
const path = require('path');

const docsDir = path.join(__dirname, '..', 'docs');
const md = fs.readFileSync(path.join(docsDir, 'database-design.md'), 'utf8').replace(/\r\n/g, '\n');

// Module summary rows: | A | Users & access | roles, permissions | 3.1 |
const summary = {};
for (const m of md.matchAll(/^\| ([A-H]) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)) {
  summary[m[1]] = {
    title: m[2].trim(),
    tables: m[3].split(',').map((t) => t.trim()),
    srs: m[4].trim(),
  };
}

// Diagrams: "### A. Title" followed by a ```mermaid block
const modules = [];
for (const m of md.matchAll(/^### ([A-H])\. (.+)\n+```mermaid\n([\s\S]*?)```/gm)) {
  const s = summary[m[1]] || { tables: [], srs: '' };
  modules.push({ key: m[1], title: m[2].trim(), tables: s.tables, srs: s.srs, code: m[3] });
}
if (modules.length === 0) throw new Error('No mermaid diagrams found in database-design.md');

const totalTables = modules.reduce((n, m) => n + m.tables.length, 0);
const data = JSON.stringify(modules).replace(/</g, '\\u003c');
const template = fs.readFileSync(path.join(__dirname, 'er-template.html'), 'utf8');
const html = template
  .replace('/*__DATA__*/[]', data)
  .replaceAll('__TOTAL_TABLES__', String(totalTables))
  .replaceAll('__TOTAL_MODULES__', String(modules.length));

fs.writeFileSync(path.join(docsDir, 'er-diagram.html'), html);
console.log(`Wrote docs/er-diagram.html (${modules.length} modules, ${totalTables} tables)`);
