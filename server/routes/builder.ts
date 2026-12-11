import JSZip from 'jszip';
import esbuild from 'esbuild';
import path from 'node:path';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { builderProjects } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { generateTextUnary } from '../ai/adapters.ts';

const router = Router();

export const ALLOWED_PACKAGES = new Set([
  'react',
  'react-dom',
  'lucide-react',
  'clsx',
  'tailwind-merge',
  'three',
  'recharts',
]);

export type BuilderPreset = 'auto' | 'saas' | 'ecommerce' | 'game2d' | 'threejs' | 'landing';

export interface WorkspaceQualityAudit {
  fileCount: number;
  bundleBytes: number;
  warnings: string[];
  passedChecks: string[];
  repairAttempts: number;
  architecturePreset: BuilderPreset;
  modelUsed: string;
}

export function validateVirtualFilePath(filePath: string): string {
  const normalized = path.posix.normalize(filePath).replace(/^\/+/, '');
  if (!normalized || normalized.startsWith('..') || normalized.includes('/../')) {
    throw new Error(`Invalid workspace file path: ${filePath}`);
  }
  return normalized;
}

export function checkSecretLeakage(files: Record<string, string>): string[] {
  const violations: string[] = [];
  const patterns = [/GEMINI_API_KEY/, /SQL_PASSWORD/, /SQL_ADMIN_PASSWORD/, /AIza[0-9A-Za-z\-_]{20,}/];
  for (const [fname, content] of Object.entries(files)) {
    for (const pat of patterns) {
      if (pat.test(content)) {
        violations.push(`Potential secret reference in ${fname}`);
      }
    }
  }
  return violations;
}

export function auditWorkspaceQuality(files: Record<string, string>): string[] {
  const diagnostics: string[] = [];
  const indexHtml = files['index.html'] || '';
  if (indexHtml) {
    if (!/<title>[^<]+<\/title>/i.test(indexHtml)) {
      diagnostics.push('SEO check: index.html is missing a descriptive <title> tag.');
    }
    if (!/name=["']viewport["']/i.test(indexHtml)) {
      diagnostics.push('Responsiveness check: index.html is missing <meta name="viewport">.');
    }
    if (!/name=["']description["']/i.test(indexHtml)) {
      diagnostics.push('SEO check: index.html is missing <meta name="description">.');
    }
  }
  const combinedSource = Object.entries(files)
    .filter(([k]) => /\.(tsx|jsx|html)$/i.test(k))
    .map(([, v]) => v)
    .join('\n');
  if (combinedSource) {
    if (!/<(main|header|nav|section|canvas)\b/i.test(combinedSource)) {
      diagnostics.push('Semantic HTML check: consider adding <main>, <header>, <nav>, or <canvas> landmarks.');
    }
    if (/<img\b(?![^>]*\balt=)[^>]*>/i.test(combinedSource)) {
      diagnostics.push('Accessibility check: at least one <img> tag is missing an alt attribute.');
    }
  }
  if (Object.keys(files).length < 4 && (files['src/App.tsx'] || files['index.tsx'])) {
    diagnostics.push('Modularity check: consider splitting components and data into dedicated files under src/.');
  }
  return diagnostics;
}

function isExternalCdnImport(importPath: string): boolean {
  if (
    importPath === 'react' ||
    importPath === 'react-dom' ||
    importPath === 'react-dom/client' ||
    importPath === 'react/jsx-runtime' ||
    importPath === 'lucide-react' ||
    importPath === 'three' ||
    importPath.startsWith('three/addons/') ||
    importPath.startsWith('three/examples/jsm/') ||
    importPath === 'recharts' ||
    importPath === 'clsx' ||
    importPath === 'tailwind-merge'
  ) {
    return true;
  }
  return false;
}

function extractHeadExtras(indexHtml: string): { title: string; fontLinks: string } {
  const titleMatch = indexHtml.match(/<title>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]?.trim() || 'NEXUS App Preview';
  const fontLinks = (indexHtml.match(/<link[^>]+href=["']https:\/\/fonts\.(googleapis|gstatic)\.com[^"']*["'][^>]*>/gi) || [])
    .join('\n  ');
  return { title, fontLinks };
}

export async function compileVirtualWorkspace(files: Record<string, string>): Promise<{
  ok: boolean;
  logs: string;
  previewHtml: string;
  warnings: string[];
  bundleBytes: number;
}> {
  const secretViolations = checkSecretLeakage(files);
  const warnings = [...secretViolations, ...auditWorkspaceQuality(files)];
  if (secretViolations.length > 0) {
    return {
      ok: false,
      logs: `Security check blocked build:\n${secretViolations.join('\n')}`,
      previewHtml: '',
      warnings,
      bundleBytes: 0,
    };
  }

  if (files['package.json']) {
    try {
      const pkg = JSON.parse(files['package.json']);
      const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
      for (const dep of deps) {
        if (!ALLOWED_PACKAGES.has(dep) && !dep.startsWith('@types/')) {
          warnings.push(`Package "${dep}" is outside the sandbox CDN allowlist and will be externalized.`);
        }
      }
    } catch {
      return {
        ok: false,
        logs: 'Syntax error in package.json: invalid JSON.',
        previewHtml: '',
        warnings,
        bundleBytes: 0,
      };
    }
  }

  const entryCandidate =
    files['src/main.tsx']
      ? 'src/main.tsx'
      : files['src/App.tsx']
        ? 'src/App.tsx'
        : files['index.tsx']
          ? 'index.tsx'
          : null;

  if (!entryCandidate) {
    const html = files['index.html'] || '<!doctype html><html><body><h1>Empty Project</h1></body></html>';
    const css = files['styles.css'] || files['style.css'] || '';
    const js = files['app.js'] || files['main.js'] || '';
    const combined = html
      .replace('</head>', `<style>${css}</style></head>`)
      .replace('</body>', `<script type="module">${js}</script></body>`);
    return {
      ok: true,
      logs: 'Static HTML/CSS/JS bundle verified.',
      previewHtml: combined,
      warnings,
      bundleBytes: Buffer.byteLength(combined, 'utf8'),
    };
  }

  const ensureDefaultExport = (source: string): string => {
    if (
      /\bexport\s+default\b/.test(source) ||
      /\bexport\s*\{[^}]*\bas\s+default\b/.test(source)
    ) {
      return source;
    }
    if (
      /\b(?:export\s+(?:async\s+)?)?(?:function|const|let|var|class)\s+App\b/.test(source) ||
      /\bexport\s*\{[^}]*\bApp\b/.test(source)
    ) {
      return `${source}\nexport default App;\n`;
    }
    const namedComponentMatch = source.match(
      /\bexport\s+(?:async\s+)?(?:function|const|class)\s+([A-Z][A-Za-z0-9_]*)\b/,
    );
    if (namedComponentMatch?.[1]) {
      return `${source}\nexport default ${namedComponentMatch[1]};\n`;
    }
    return source;
  };

  const normalizedFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    const cleanPath = validateVirtualFilePath(k);
    normalizedFiles[cleanPath] =
      cleanPath === 'src/App.tsx' || cleanPath === 'index.tsx'
        ? ensureDefaultExport(v)
        : v;
  }

  const virtualEntry = '__virtual_entry__.tsx';
  if (!normalizedFiles['src/main.tsx'] && normalizedFiles['src/App.tsx']) {
    normalizedFiles[virtualEntry] = `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import App from './src/App.tsx';
      const el = document.getElementById('root');
      if (el) createRoot(el).render(<App />);
    `;
  } else {
    normalizedFiles[virtualEntry] = normalizedFiles[entryCandidate];
  }

  const virtualPlugin: esbuild.Plugin = {
    name: 'nexus-ai-virtual-fs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path === virtualEntry) {
          return { path: virtualEntry, namespace: 'virtual' };
        }
        if (args.path.endsWith('.css')) {
          return { path: args.path, namespace: 'virtual-css' };
        }
        if (isExternalCdnImport(args.path)) {
          return { path: args.path, external: true };
        }
        if (args.path.startsWith('.') || args.path.startsWith('/')) {
          const baseDir =
            args.importer && args.importer !== virtualEntry
              ? path.posix.dirname(args.importer)
              : args.importer === virtualEntry && !normalizedFiles['src/main.tsx']
                ? '.'
                : path.posix.dirname(entryCandidate);
          const candidate = path.posix.normalize(path.posix.join(baseDir, args.path)).replace(/^\/+/, '');
          const exts = ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts'];
          for (const ext of exts) {
            if (normalizedFiles[candidate + ext] !== undefined) {
              return { path: candidate + ext, namespace: 'virtual' };
            }
          }
        }
        return { path: args.path, external: true };
      });

      build.onLoad({ filter: /.*/, namespace: 'virtual-css' }, () => ({
        contents: '',
        loader: 'js',
      }));

      build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => {
        const contents = normalizedFiles[args.path];
        if (contents === undefined) {
          return { errors: [{ text: `File not found in virtual workspace: ${args.path}` }] };
        }
        const ext = path.posix.extname(args.path);
        const loader =
          ext === '.ts' ? 'ts' : ext === '.jsx' ? 'jsx' : ext === '.js' ? 'js' : 'tsx';
        return { contents, loader };
      });
    },
  };

  try {
    const result = await esbuild.build({
      entryPoints: [virtualEntry],
      bundle: true,
      write: false,
      format: 'esm',
      jsx: 'automatic',
      platform: 'browser',
      target: 'es2020',
      plugins: [virtualPlugin],
    });

    const bundledJs = result.outputFiles?.[0]?.text || '';
    const customCss = normalizedFiles['src/index.css'] || normalizedFiles['src/styles.css'] || '';
    const safeCss = customCss.replace(/@import\s+["']tailwindcss["'];?/g, '');
    const headExtras = extractHeadExtras(normalizedFiles['index.html'] || '');

    const previewHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${headExtras.title.replace(/</g, '&lt;')}</title>
  ${headExtras.fontLinks}
  <script src="https://cdn.tailwindcss.com"></script>
  <script type="importmap">
    {
      "imports": {
        "react": "https://esm.sh/react@19.0.0",
        "react-dom": "https://esm.sh/react-dom@19.0.0",
        "react-dom/client": "https://esm.sh/react-dom@19.0.0/client",
        "react/jsx-runtime": "https://esm.sh/react@19.0.0/jsx-runtime",
        "lucide-react": "https://esm.sh/lucide-react@0.475.0?external=react",
        "three": "https://esm.sh/three@0.172.0",
        "three/addons/": "https://esm.sh/three@0.172.0/examples/jsm/",
        "three/examples/jsm/": "https://esm.sh/three@0.172.0/examples/jsm/",
        "recharts": "https://esm.sh/recharts@2.15.0?external=react,react-dom",
        "clsx": "https://esm.sh/clsx@2.1.1",
        "tailwind-merge": "https://esm.sh/tailwind-merge@3.0.2"
      }
    }
  </script>
  <style>${safeCss}</style>
</head>
<body class="bg-slate-950 text-slate-100 antialiased">
  <div id="root"></div>
  <div id="preview-error" style="display:none;padding:16px;background:#450a0a;color:#fecaca;font-family:monospace;font-size:13px;"></div>
  <script>
    (function () {
      const postConsole = (level, args) => {
        try {
          const text = Array.from(args).map((a) => {
            if (typeof a === 'string') return a;
            try { return JSON.stringify(a); } catch { return String(a); }
          }).join(' ');
          window.parent.postMessage({
            type: 'nexus-builder-console',
            level,
            message: text.slice(0, 1000),
            timestamp: new Date().toISOString()
          }, '*');
        } catch {}
      };
      ['log', 'warn', 'error'].forEach((lvl) => {
        const orig = console[lvl].bind(console);
        console[lvl] = (...args) => {
          postConsole(lvl, args);
          orig(...args);
        };
      });
      const reportRuntimeErr = (msg) => {
        const box = document.getElementById('preview-error');
        if (box) { box.style.display = 'block'; box.textContent = 'Runtime error: ' + msg; }
        postConsole('error', [msg]);
        try {
          window.parent.postMessage({ type: 'nexus-builder-runtime-error', message: String(msg || 'Unknown runtime error') }, '*');
        } catch {}
      };
      window.addEventListener('error', (e) => reportRuntimeErr(e.message));
      window.addEventListener('unhandledrejection', (e) => reportRuntimeErr(e.reason && e.reason.message ? e.reason.message : String(e.reason || 'Unhandled promise rejection')));
    })();
  </script>
  <script type="module">
${bundledJs.replaceAll('</script>', '<\\/script>')}
  </script>
</body>
</html>`;

    return {
      ok: true,
      logs: `Build succeeded (${bundledJs.length.toLocaleString()} bytes bundled via isolated esbuild virtual sandbox).`,
      previewHtml,
      warnings,
      bundleBytes: bundledJs.length,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      logs: `Build failed:\n${errMsg}`,
      previewHtml: '',
      warnings,
      bundleBytes: 0,
    };
  }
}

function getPresetDirective(preset: BuilderPreset, userPrompt: string): string {
  const detected: BuilderPreset =
    preset !== 'auto'
      ? preset
      : /\b(3d|three\.?js|webgl|orbit|shader|solar system|planet|terrain|architectural viewer|mesh)\b/i.test(userPrompt)
        ? 'threejs'
        : /\b(game|arcade|platformer|shooter|puzzle|snake|tetris|chess|canvas|sprite|score|leaderboard)\b/i.test(userPrompt)
          ? 'game2d'
          : /\b(shop|store|storefront|ecommerce|e-commerce|cart|checkout|catalog|product listing|sneaker|fashion)\b/i.test(userPrompt)
            ? 'ecommerce'
            : /\b(dashboard|saas|analytics|crm|kanban|admin|metrics|kpi|table|ledger|monitoring)\b/i.test(userPrompt)
              ? 'saas'
              : 'landing';

  const directives: Record<Exclude<BuilderPreset, 'auto'>, string> = {
    saas: `ARCHITECTURE PRESET: PRODUCTION SAAS WORKSPACE
- Build a sharp, authentic SaaS product with a collapsible 240px left sidebar rail, top workspace header, real KPI strip with tabular-nums, and focused multi-view navigation (Overview, Operations Ledger, Analytics, Settings).
- Use crisp neutral surfaces (daylight slate or deep obsidian charcoal), ONE primary accent color, and real interactive Recharts visualizations ('recharts') plus live search, column sorting, filter tabs, and slide-over detail drawer or creation modal.
- Do NOT use generic gradient cards or floating badge clutter.`,
    ecommerce: `ARCHITECTURE PRESET: EDITORIAL E-COMMERCE STOREFRONT
- Build a refined retail storefront with curated brand header, category navigation, live search + price/category filters, responsive product grid with real variant selectors (size/finish), Quick-View modal, persistent Slide-Out Shopping Cart Drawer (add/remove/increment/subtotal/tax), and validated checkout flow with order confirmation state.
- Use crisp editorial typography, generous whitespace, and clear pricing tabular numerals.`,
    game2d: `ARCHITECTURE PRESET: INTERACTIVE 2D CANVAS GAME
- Build a genuinely playable, smooth 60fps HTML5 <canvas> game with a decoupled game engine module ('src/game/engine.ts').
- Implement fixed/clamped delta-time requestAnimationFrame loop (Math.min(dt, 0.05)), DPR-scaled responsive canvas, Start / Pause / Game Over overlays, keyboard (WASD / Arrow keys / Space) + mouse/touch controls, particle effects, score/combo/lives HUD, optional WebAudio synth SFX with mute toggle, and persistent high-score via localStorage.
- The playable canvas MUST fill at least 80% of the viewport cleanly with crisp controls.`,
    threejs: `ARCHITECTURE PRESET: 3D SPATIAL EXPERIENCE (THREE.JS)
- Use 'three' and 'three/addons/controls/OrbitControls.js' plus 'three/addons/environments/RoomEnvironment.js' inside a dedicated 'src/scene/SceneCanvas.tsx' component.
- Configure ACESFilmicToneMapping, PMREMGenerator RoomEnvironment lighting, key directional shadows, composite procedural THREE.Group objects (never bare primitive spheres/cubes alone), ResizeObserver responsive sizing, 'webglcontextlost' safety, and full geometry/material/renderer .dispose() on unmount.
- Keep the 3D viewport >= 85% of screen area with a compact collapsible bottom control dock and zero backdrop-blur over the WebGL canvas.`,
    landing: `ARCHITECTURE PRESET: FLAGSHIP PRODUCT / EDITORIAL WEB APP
- Build a distinctive, asymmetric editorial product site with real typography (Google Fonts <link> in index.html), interactive live product playground/calculator/configurator, smooth section navigation with responsive mobile drawer, and structured multi-file architecture.
- Avoid generic 3-column icon-card filler and rainbow gradients.`,
  };

  return directives[detected];
}

function parseJsonObjectSafe<T>(raw: string): T | null {
  try {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const fb = cleaned.indexOf('{');
    const lb = cleaned.lastIndexOf('}');
    if (fb === -1 || lb <= fb) return null;
    return JSON.parse(cleaned.slice(fb, lb + 1)) as T;
  } catch {
    return null;
  }
}

router.get('/builder', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const list = await db
      .select()
      .from(builderProjects)
      .where(eq(builderProjects.userId, u.id))
      .orderBy(desc(builderProjects.updatedAt))
      .limit(50);
    res.json({ projects: list });
  } catch {
    res.status(500).json({ error: 'Failed to list app builder projects.' });
  }
});

const generateBuilderSchema = z.object({
  prompt: z.string().min(5).max(8000),
  existingProjectId: z.number().int().positive().optional(),
  projectId: z.number().int().positive().nullable().optional(),
  model: z.string().max(120).optional(),
  preset: z.enum(['auto', 'saas', 'ecommerce', 'game2d', 'threejs', 'landing']).optional().default('auto'),
});

router.post('/builder/generate', requireAuth, async (req: AuthRequest, res) => {
  const parsed = generateBuilderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Describe the website or application to build.' });
    return;
  }

  const u = req.dbUser!;
  const modelId = parsed.data.model || 'gemini-4-hydrogen';
  const preset = parsed.data.preset || 'auto';

  try {
    let existingProject = null;
    if (parsed.data.existingProjectId) {
      const rows = await db
        .select()
        .from(builderProjects)
        .where(
          and(
            eq(builderProjects.id, parsed.data.existingProjectId),
            eq(builderProjects.userId, u.id),
          ),
        )
        .limit(1);
      existingProject = rows[0] ?? null;
    }

    const presetDirective = getPresetDirective(preset, parsed.data.prompt);

    // Stage 1: Architectural Blueprint for new projects
    let blueprintSummary = '';
    if (!existingProject) {
      try {
        const planRes = await generateTextUnary({
          userId: u.id,
          modelId: 'gemini-3.5-flash-lite',
          thinkingLevel: 'low',
          feature: 'builder',
          prompt: `Create a concise architectural blueprint JSON for building a standout web application.
${presetDirective}

Return ONLY valid JSON:
{
  "appName": "Short distinctive brand/product name",
  "aesthetic": "Typography pairing, color tokens, surface hierarchy",
  "files": ["package.json", "index.html", "src/index.css", "src/types.ts", "src/data/...", "src/components/...", "src/App.tsx"],
  "keyInteractions": ["3-5 concrete working interactions"]
}

User request: ${parsed.data.prompt}`,
        });
        const bp = parseJsonObjectSafe<Record<string, unknown>>(planRes.text);
        if (bp) {
          blueprintSummary = `\nArchitectural Blueprint to implement:\n${JSON.stringify(bp, null, 2)}`;
        }
      } catch {
        // Proceed smoothly even if blueprint pass encounters a hiccup
      }
    }

    const contextSection = existingProject
      ? `Existing files to modify/extend (preserve working files unless changes are needed):\n${JSON.stringify(existingProject.filesJson, null, 2)}`
      : `Create a complete multi-file React + TypeScript + Tailwind CSS project (aim for 5 to 9 focused, clean modules under src/).${blueprintSummary}`;

    const genPrompt = `You are a Principal Product Engineer & Design Architect building an advanced, genuinely functional, multi-file React + TypeScript + Tailwind CSS application — NOT a generic template or superficial mockup.

${presetDirective}

TECHNICAL SANDBOX RULES:
- Available NPM imports: 'react', 'react-dom/client', 'lucide-react', 'three', 'three/addons/controls/OrbitControls.js', 'three/addons/environments/RoomEnvironment.js', 'recharts', 'clsx', 'tailwind-merge', or relative './' modules you create.
- Always include 'package.json', 'index.html' (with descriptive <title>, <meta name="viewport">, <meta name="description">, and clean Google Fonts links if desired), 'src/index.css', 'src/types.ts', modular domain components under 'src/components/' (or 'src/game/' / 'src/scene/'), and 'src/App.tsx'.
- Always export 'src/App.tsx' as default ('export default function App()'). Ensure every import/export across files matches exact filenames and types.
- Every button, filter, form, modal, drawer, game loop, or 3D control MUST actually work end-to-end with zero dead buttons or "TODO" stubs.
- Use semantic HTML landmarks (<header>, <main>, <nav>, <section>) and alt attributes on any <img>.
- Never hardcode secrets or external API keys.

Return ONLY valid JSON matching:
{
  "name": "Short App Name",
  "planMarkdown": "Clear Markdown architecture summary covering components, state model, and design tokens",
  "files": {
    "package.json": "...",
    "index.html": "...",
    "src/index.css": "...",
    "src/types.ts": "...",
    "src/App.tsx": "...",
    "src/components/...": "..."
  }
}

User request: ${parsed.data.prompt}

${contextSection}`;

    const aiRes = await generateTextUnary({
      userId: u.id,
      modelId,
      feature: 'builder',
      prompt: genPrompt,
    });

    const parsedBundle = parseJsonObjectSafe<{
      name?: string;
      planMarkdown?: string;
      files: Record<string, string>;
    }>(aiRes.text);

    if (!parsedBundle || !parsedBundle.files || Object.keys(parsedBundle.files).length === 0) {
      throw new Error('The AI architect did not return a valid multi-file project JSON payload.');
    }

    const sanitizedFiles: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsedBundle.files)) {
      if (typeof v === 'string') {
        sanitizedFiles[validateVirtualFilePath(k)] = v;
      }
    }

    // Stage 2 Verification: Compile and auto-repair up to 2 times if esbuild detects TS/JSX issues
    let buildResult = await compileVirtualWorkspace(sanitizedFiles);
    let repairAttempts = 0;
    const currentFiles = sanitizedFiles;

    while (!buildResult.ok && repairAttempts < 2) {
      repairAttempts++;
      const repairRes = await generateTextUnary({
        userId: u.id,
        modelId,
        thinkingLevel: 'low',
        feature: 'builder',
        prompt: `Fix these compilation errors in the React/TypeScript project. Return ONLY valid JSON {"files": { ...updated files... }}.\n\nBuild Errors:\n${buildResult.logs}\n\nCurrent Files:\n${JSON.stringify(currentFiles)}`,
      });
      const fixJson = parseJsonObjectSafe<{ files?: Record<string, string> }>(repairRes.text);
      if (fixJson?.files) {
        for (const [k, v] of Object.entries(fixJson.files)) {
          if (typeof v === 'string') {
            currentFiles[validateVirtualFilePath(k)] = v;
          }
        }
        buildResult = await compileVirtualWorkspace(currentFiles);
      } else {
        break;
      }
    }

    const qualityAudit: WorkspaceQualityAudit = {
      fileCount: Object.keys(currentFiles).length,
      bundleBytes: buildResult.bundleBytes,
      warnings: buildResult.warnings,
      passedChecks: [
        buildResult.ok ? 'esbuild TypeScript/JSX bundle passed' : 'esbuild reported errors',
        checkSecretLeakage(currentFiles).length === 0 ? 'Zero secret leaks detected' : 'Secret leak check failed',
        `${Object.keys(currentFiles).length} modular source files`,
      ],
      repairAttempts,
      architecturePreset: preset,
      modelUsed: aiRes.model,
    };

    const checkpoint = {
      id: `cp-${Date.now()}`,
      label: existingProject ? `Update: ${parsed.data.prompt.slice(0, 40)}` : `Initial build (${preset})`,
      createdAt: new Date().toISOString(),
      files: currentFiles,
      buildStatus: buildResult.ok ? 'passed' : 'error',
    };

    if (existingProject) {
      const existingCheckpoints = Array.isArray(existingProject.checkpointsJson)
        ? existingProject.checkpointsJson
        : [];
      const nextCheckpoints = [checkpoint, ...existingCheckpoints].slice(0, 20);
      const [updated] = await db
        .update(builderProjects)
        .set({
          planMarkdown: parsedBundle.planMarkdown || existingProject.planMarkdown,
          filesJson: currentFiles,
          checkpointsJson: nextCheckpoints,
          lastBuildStatus: buildResult.ok ? 'passed' : 'error',
          lastBuildLogs: buildResult.logs,
          updatedAt: new Date(),
        })
        .where(eq(builderProjects.id, existingProject.id))
        .returning();

      res.json({
        project: updated,
        previewHtml: buildResult.previewHtml,
        warnings: buildResult.warnings,
        qualityAudit,
      });
      return;
    }

    const [created] = await db
      .insert(builderProjects)
      .values({
        userId: u.id,
        projectId: parsed.data.projectId ?? null,
        name: parsedBundle.name || parsed.data.prompt.slice(0, 48),
        description: parsed.data.prompt.slice(0, 500),
        stack: preset === 'threejs' ? 'react-threejs-tailwind' : preset === 'game2d' ? 'react-canvas-game' : 'react-ts-tailwind',
        planMarkdown: parsedBundle.planMarkdown || '',
        filesJson: currentFiles,
        checkpointsJson: [checkpoint],
        lastBuildStatus: buildResult.ok ? 'passed' : 'error',
        lastBuildLogs: buildResult.logs,
      })
      .returning();

    res.status(201).json({
      project: created,
      previewHtml: buildResult.previewHtml,
      warnings: buildResult.warnings,
      qualityAudit,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Website generation failed.',
    });
  }
});

router.post('/builder/:id/compile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    const [proj] = await db
      .select()
      .from(builderProjects)
      .where(and(eq(builderProjects.id, id), eq(builderProjects.userId, u.id)))
      .limit(1);
    if (!proj) {
      res.status(404).json({ error: 'Builder project not found.' });
      return;
    }

    const incomingFiles = req.body?.files as Record<string, string> | undefined;
    const filesToBuild: Record<string, string> = {};
    const source = incomingFiles || proj.filesJson;
    for (const [k, v] of Object.entries(source)) {
      if (typeof v === 'string') {
        filesToBuild[validateVirtualFilePath(k)] = v;
      }
    }

    const buildResult = await compileVirtualWorkspace(filesToBuild);
    const [updated] = await db
      .update(builderProjects)
      .set({
        filesJson: filesToBuild,
        lastBuildStatus: buildResult.ok ? 'passed' : 'error',
        lastBuildLogs: buildResult.logs,
        updatedAt: new Date(),
      })
      .where(eq(builderProjects.id, id))
      .returning();

    res.json({
      project: updated,
      previewHtml: buildResult.previewHtml,
      warnings: buildResult.warnings,
      qualityAudit: {
        fileCount: Object.keys(filesToBuild).length,
        bundleBytes: buildResult.bundleBytes,
        warnings: buildResult.warnings,
        passedChecks: [
          buildResult.ok ? 'esbuild TypeScript/JSX bundle passed' : 'esbuild reported errors',
          `${Object.keys(filesToBuild).length} modular source files`,
        ],
        repairAttempts: 0,
        architecturePreset: 'auto',
        modelUsed: 'manual-compile',
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Build verification failed.',
    });
  }
});

router.post('/builder/:id/rollback', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    const checkpointId = String(req.body?.checkpointId || '');
    const [proj] = await db
      .select()
      .from(builderProjects)
      .where(and(eq(builderProjects.id, id), eq(builderProjects.userId, u.id)))
      .limit(1);
    if (!proj) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const checkpoints = (proj.checkpointsJson as Array<{ id: string; files: Record<string, string> }>) || [];
    const target = checkpoints.find((c) => c.id === checkpointId);
    if (!target) {
      res.status(404).json({ error: 'Checkpoint not found.' });
      return;
    }
    const buildResult = await compileVirtualWorkspace(target.files);
    const [updated] = await db
      .update(builderProjects)
      .set({
        filesJson: target.files,
        lastBuildStatus: buildResult.ok ? 'passed' : 'error',
        lastBuildLogs: `Rolled back to checkpoint ${checkpointId}.\n${buildResult.logs}`,
        updatedAt: new Date(),
      })
      .where(eq(builderProjects.id, id))
      .returning();
    res.json({ project: updated, previewHtml: buildResult.previewHtml });
  } catch {
    res.status(500).json({ error: 'Rollback failed.' });
  }
});

router.get('/builder/:id/download', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    const [proj] = await db
      .select()
      .from(builderProjects)
      .where(and(eq(builderProjects.id, id), eq(builderProjects.userId, u.id)))
      .limit(1);
    if (!proj) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="nexus-ai-app-${proj.id}.zip"`);
    const zip = new JSZip();
    for (const [fname, content] of Object.entries(proj.filesJson || {})) {
      zip.file(validateVirtualFilePath(fname), content);
    }
    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.send(zipBuffer);
  } catch {
    if (!res.headersSent) {
      res.status(500).json({ error: 'ZIP export failed.' });
    }
  }
});

router.delete('/builder/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    await db
      .delete(builderProjects)
      .where(and(eq(builderProjects.id, id), eq(builderProjects.userId, u.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete project.' });
  }
});

export default router;
