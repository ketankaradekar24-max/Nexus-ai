import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptSecret, decryptSecret } from '../server/utils/crypto.ts';
import {
  assertSafeExternalUrl,
  resolveSafePath,
  sanitizeCsvCell,
} from '../server/utils/security.ts';
import {
  MODEL_REGISTRY,
  estimateCostUsd,
  estimateTokens,
  getModelSpec,
  normalizeLegacyModelId,
} from '../server/ai/registry.ts';
import { cosineSimilarity } from '../server/routes/platformCapabilities.ts';
import { getProviderContextBudget, splitContentMeaningfully } from '../server/ai/contextManager.ts';
import {
  buildPageAwareChunks,
  chunkText,
  detectStructuredTablesInText,
  extractPdfDocument,
  parseCsvRows,
} from '../server/routes/files.ts';
import { buildMessageLineage } from '../server/routes/conversations.ts';
import {
  auditWorkspaceQuality,
  checkSecretLeakage,
  compileVirtualWorkspace,
  validateVirtualFilePath,
} from '../server/routes/builder.ts';
import { classifyDomainReliability } from '../server/routes/research.ts';
import {
  classifyTaskComplexity,
  evaluateMathExpression,
  executeAgentTool,
  selectRelevantMemories,
} from '../server/ai/agentEngine.ts';

test('AES-256-GCM encryptSecret / decryptSecret roundtrip masks key hint', () => {
  const original = 'sk-test-1234567890abcdef';
  const encrypted = encryptSecret(original);
  assert.notEqual(encrypted.encryptedKey, original);
  assert.equal(encrypted.keyHint, 'sk-t...cdef');
  const decrypted = decryptSecret(encrypted);
  assert.equal(decrypted, original);
});

test('resolveSafePath blocks traversal outside confined directory', () => {
  const safe = resolveSafePath('/tmp/subai-storage', 'user-1/file.txt');
  assert.equal(safe, '/tmp/subai-storage/user-1/file.txt');
  assert.throws(() => resolveSafePath('/tmp/subai-storage', '../../etc/passwd'));
});

test('sanitizeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(sanitizeCsvCell('=CMD("calc")'), '"\'=CMD(""calc"")"');
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), '\'+SUM(A1:A2)');
  assert.equal(sanitizeCsvCell('@HYPERLINK("http://x")'), '"\'@HYPERLINK(""http://x"")"');
  assert.equal(sanitizeCsvCell('hello, world'), '"hello, world"');
  assert.equal(sanitizeCsvCell('normal'), 'normal');
});

test('assertSafeExternalUrl blocks loopback, metadata, private IPs, and file://', async () => {
  await assert.rejects(() => assertSafeExternalUrl('http://127.0.0.1:8080/secret'));
  await assert.rejects(() => assertSafeExternalUrl('http://169.254.169.254/latest/meta-data/'));
  await assert.rejects(() => assertSafeExternalUrl('http://10.0.0.5/internal'));
  await assert.rejects(() => assertSafeExternalUrl('http://localhost:3000'));
  await assert.rejects(() => assertSafeExternalUrl('file:///etc/passwd'));
  const valid = await assertSafeExternalUrl('https://1.1.1.1/dns-query');
  assert.equal(valid.hostname, '1.1.1.1');
});

test('parseCsvRows handles quoted fields, escaped quotes, and CRLF', () => {
  const csv = 'name,note\r\n"Ada, Lovelace","She wrote ""first"" code"\r\nBob,Simple';
  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1], ['Ada, Lovelace', 'She wrote "first" code']);
  assert.deepEqual(rows[2], ['Bob', 'Simple']);
});

test('chunkText splits long documents cleanly with overlap', () => {
  const sample = 'A'.repeat(2500);
  const chunks = chunkText(sample, 1000, 200);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 1000);
  assert.equal(chunks[2].length, 900);
});

test('buildMessageLineage traverses branching conversation trees accurately', () => {
  const tree = [
    { id: 1, parentId: null, text: 'u1' },
    { id: 2, parentId: 1, text: 'a1-branchA' },
    { id: 3, parentId: 1, text: 'a1-branchB' },
    { id: 4, parentId: 3, text: 'u2-on-branchB' },
    { id: 5, parentId: 4, text: 'a2-on-branchB' },
  ];
  const branchB = buildMessageLineage(tree, 5);
  assert.deepEqual(
    branchB.map((m) => m.id),
    [1, 3, 4, 5],
  );
  const branchA = buildMessageLineage(tree, 2);
  assert.deepEqual(
    branchA.map((m) => m.id),
    [1, 2],
  );
});

test('Builder path validation, secret scanning, and virtual esbuild compilation', async () => {
  assert.equal(validateVirtualFilePath('/src/App.tsx'), 'src/App.tsx');
  assert.throws(() => validateVirtualFilePath('../secret.ts'));

  const leaked = checkSecretLeakage({ 'src/App.tsx': 'const k = process.env.GEMINI_API_KEY;' });
  assert.equal(leaked.length, 1);

  const validBuild = await compileVirtualWorkspace({
    'src/App.tsx': `export default function App() { return <div>Hello SUB AI</div>; }`,
  });
  assert.equal(validBuild.ok, true);
  assert.ok(validBuild.previewHtml.includes('<!doctype html>'));

  const namedExportBuild = await compileVirtualWorkspace({
    'src/App.tsx': `export function App() { return <div>Named Export App</div>; }`,
  });
  assert.equal(namedExportBuild.ok, true, namedExportBuild.logs);

  const mainWithNamedAppBuild = await compileVirtualWorkspace({
    'src/main.tsx': `import { createRoot } from 'react-dom/client';\nimport App from './App.tsx';\ncreateRoot(document.getElementById('root')!).render(<App />);`,
    'src/App.tsx': `export const App = () => <main><h1>Ready</h1></main>;`,
  });
  assert.equal(mainWithNamedAppBuild.ok, true, mainWithNamedAppBuild.logs);

  const invalidBuild = await compileVirtualWorkspace({
    'src/App.tsx': `export default function App() { return <div>Broken`,
  });
  assert.equal(invalidBuild.ok, false);
});

test('Model registry metadata, token estimation, cost math, and domain reliability', () => {
  const hydrogen = getModelSpec('gemini-4-hydrogen');
  assert.ok(hydrogen);
  assert.equal(hydrogen.capabilities.streaming, true);
  assert.equal(hydrogen.capabilities.webGrounding, true);
  assert.ok(MODEL_REGISTRY.length >= 8);
  assert.ok(estimateTokens('Hello world!') >= 3);
  assert.ok(estimateCostUsd('gemini-4-hydrogen', 1_000_000, 1_000_000) > 0);

  assert.equal(classifyDomainReliability('arxiv.org'), 'high');
  assert.equal(classifyDomainReliability('mit.edu'), 'high');
  assert.equal(classifyDomainReliability('reddit.com'), 'unverified');
  assert.equal(classifyDomainReliability('example.com'), 'standard');
});

test('classifyTaskComplexity routes simple, analytical, and multi-step prompts accurately', () => {
  const simple = classifyTaskComplexity({ prompt: 'Hello, what time is it in Tokyo?' });
  assert.equal(simple.complexity, 'simple');
  assert.equal(simple.recommendedThinking, 'low');

  const analytical = classifyTaskComplexity({ prompt: 'Write a SQL query and TypeScript function to paginate orders.' });
  assert.equal(analytical.complexity, 'analytical');
  assert.equal(analytical.recommendedThinking, 'medium');

  const multiStep = classifyTaskComplexity({
    prompt: 'Audit and refactor this authentication architecture step-by-step and compare security trade-offs.',
    agentMode: true,
  });
  assert.equal(multiStep.complexity, 'multi_step');
  assert.equal(multiStep.recommendedThinking, 'high');
});

test('selectRelevantMemories prioritizes project match and lexical relevance within limit', () => {
  const now = new Date().toISOString();
  const memories = [
    { id: 1, content: 'Prefers PostgreSQL with Drizzle ORM', category: 'stack', projectId: 10, updatedAt: now },
    { id: 2, content: 'Uses dark mode UI styling', category: 'preference', projectId: null, updatedAt: now },
    { id: 3, content: 'Allergic to peanuts', category: 'personal', projectId: null, updatedAt: now },
    { id: 4, content: 'PostgreSQL connection pool max 20', category: 'infra', projectId: 10, updatedAt: now },
  ];
  const selected = selectRelevantMemories(memories, 'postgresql drizzle pool', 10, 2);
  assert.equal(selected.length, 2);
  assert.ok(selected.every((m) => m.projectId === 10));
});

test('evaluateMathExpression executes safe arithmetic and blocks code injection', () => {
  const ok = evaluateMathExpression('(148 - 39) + 2 * Math.sqrt(144)');
  assert.equal(ok.ok, true);
  assert.equal(ok.value, '133');

  const blockedProcess = evaluateMathExpression('process.exit(1)');
  assert.equal(blockedProcess.ok, false);

  const blockedGlobal = evaluateMathExpression('globalThis.fetch("https://evil.test")');
  assert.equal(blockedGlobal.ok, false);

  const blockedProto = evaluateMathExpression('({}).constructor.constructor("return 1")()');
  assert.equal(blockedProto.ok, false);
});

test('executeAgentTool validates evaluate_math and verify_js_ts_syntax tools', async () => {
  const mathRes = await executeAgentTool({
    userId: 1,
    name: 'evaluate_math',
    args: { expression: 'Math.pow(2, 10) - 24' },
  });
  assert.equal(mathRes.ok, true);
  assert.equal(mathRes.result, '1000');

  const validTs = await executeAgentTool({
    userId: 1,
    name: 'verify_js_ts_syntax',
    args: { code: 'export const sum = (a: number, b: number): number => a + b;', loader: 'ts' },
  });
  assert.equal(validTs.ok, true);

  const invalidTs = await executeAgentTool({
    userId: 1,
    name: 'verify_js_ts_syntax',
    args: { code: 'export const broken = (a: number => {', loader: 'ts' },
  });
  assert.equal(invalidTs.ok, false);
});

test('Context Overflow Manager splits long inputs along semantic sections without losing content', () => {
  const budget = getProviderContextBudget('gpt-4o');
  assert.equal(budget.contextWindow, 128000);
  assert.ok(budget.safeInputTokens < budget.contextWindow);

  const doc = Array.from({ length: 12 }, (_, i) => `## Chapter ${i + 1}\n` + 'word '.repeat(500)).join('\n\n');
  const sections = splitContentMeaningfully(doc, 4000);
  assert.ok(sections.length >= 4);
  assert.ok(sections.every((s) => s.length <= 4000));
  assert.ok(sections.join('\n\n').length >= doc.length * 0.95);
});

test('PDF intelligence detects Markdown tables, preserves [Page N] chunks, and flags missing OCR key honestly', async () => {
  const pageText = 'Summary\n\n| Metric | Q1 | Q2 |\n| --- | --- | --- |\n| ARR | 100 | 140 |';
  const tables = detectStructuredTablesInText(pageText);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].rows.length, 2);

  const chunks = buildPageAwareChunks([
    { pageNumber: 1, text: pageText, tablesDetected: 1 },
    { pageNumber: 2, text: 'Appendix notes.', tablesDetected: 0 },
  ]);
  assert.ok(chunks[0].startsWith('[Page 1]'));
  assert.ok(chunks[1].startsWith('[Page 2]'));

  await assert.rejects(() => extractPdfDocument(Buffer.from('CORRUPT-PDF-DATA', 'utf8')));
});

test('Builder auditWorkspaceQuality flags missing SEO/accessibility tags and injects runtime error bridge', async () => {
  const issues = auditWorkspaceQuality({
    'index.html': '<html><body><img src="pic.png" /></body></html>',
    'src/App.tsx': 'export default function App() { return <div>Hi</div>; }',
  });
  assert.ok(issues.some((i) => i.includes('<title>')));
  assert.ok(issues.some((i) => i.includes('viewport')));
  assert.ok(issues.some((i) => i.includes('alt')));

  const built = await compileVirtualWorkspace({
    'index.html': '<!doctype html><html><head><title>App</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Demo"></head><body><main><div id="root"></div></main></body></html>',
    'src/App.tsx': 'export default function App() { return <main><h1>Ready</h1></main>; }',
  });
  assert.equal(built.ok, true);
  assert.ok(built.previewHtml.includes('nexus-builder-runtime-error'));
  assert.ok(built.previewHtml.includes('nexus-builder-console'));
});

test('Updated model registry normalization, Three.js/Recharts builder importmap, and cosineSimilarity', async () => {
  assert.equal(normalizeLegacyModelId('gemini-3.1-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeLegacyModelId('gemini-nano-banana-2.1'), 'gemini-nano-banana-3');
  assert.ok(getModelSpec('gemini-decision-1'));
  assert.ok(getModelSpec('gemini-embedding-2'));
  assert.ok(getModelSpec('gemini-nano-banana-3'));

  const threeBuild = await compileVirtualWorkspace({
    'src/App.tsx': `import * as THREE from 'three';\nimport { OrbitControls } from 'three/addons/controls/OrbitControls.js';\nimport { AreaChart, Area, ResponsiveContainer } from 'recharts';\nexport default function App() { const v = new THREE.Vector3(1, 2, 3); void OrbitControls; void AreaChart; void Area; void ResponsiveContainer; return <main>{v.x}</main>; }`,
  });
  assert.equal(threeBuild.ok, true, threeBuild.logs);
  assert.ok(threeBuild.previewHtml.includes('"three":'));
  assert.ok(threeBuild.previewHtml.includes('"recharts":'));

  assert.equal(cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.ok(cosineSimilarity([1, 2, 3], [2, 4, 6]) > 0.999);
});
