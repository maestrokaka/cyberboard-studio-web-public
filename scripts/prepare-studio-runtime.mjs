import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// These are build dependencies only. Their bytes are verified before extraction.
const dependencies = [
  {
    name: 'python.tar.gz',
    url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261110/'
      + 'cpython-3.12.16%2B20261110-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz',
    sha256: '6a9e62dad033790aef722dbd370e0ce76ce17b73627ba3ae679f537049350b39',
    maxBytes: 35_000_000,
  },
  {
    name: 'pillow-12.3.0-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl',
    url: 'https://files.pythonhosted.org/packages/84/21/'
      + 'a35af28dcc61f37ed850a2d64c65c701321dfbf25085e469d5559360cbbf/'
      + 'pillow-12.3.0-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl',
    sha256: '78cb2c6865a35ab8ff8b75fd122f6033b92a62c82801110e48ddd6c936a45d91',
    maxBytes: 10_000_000,
  },
  {
    name: 'certifi-2026.10.23-py3-none-any.whl',
    url: 'https://files.pythonhosted.org/packages/32/d1/'
      + 'a3652fe2c19134d0d15922177821d863cbd7e842d53a21bbe7e8e3a1b5ac/'
      + 'certifi-2026.10.23-py3-none-any.whl',
    sha256: 'e9b54de76e530bb6cf0ccd036787103acb58fd42ba930ea8bf948ddbaa2f61d1',
    maxBytes: 500_000,
  },
];

async function dependenciesForBuild() {
  let mirror;
  try {
    mirror = JSON.parse(await readFile(new URL('./studio-runtime-downloads.json', import.meta.url), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return dependencies;
    throw new Error('Studio runtime mirror metadata is unreadable');
  }
  if (!Array.isArray(mirror.dependencies)) {
    throw new Error('Studio runtime mirror metadata has no dependency list');
  }
  return dependencies.map((dependency) => {
    const entry = mirror.dependencies.find((item) => item.name === dependency.name);
    if (!entry || entry.sha256 !== dependency.sha256) {
      throw new Error(`Studio runtime mirror digest does not match (${dependency.name})`);
    }
    const url = new URL(entry.url);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.feishucdn.com')) {
      throw new Error(`Studio runtime mirror host is not allowed (${dependency.name})`);
    }
    if (!(Date.parse(entry.expiresAt) > Date.now())) {
      throw new Error(`Studio runtime build mirror expired (${dependency.name}); refresh its signed URL`);
    }
    return { ...dependency, downloadUrl: entry.url };
  });
}

async function downloadVerified(dependency, directory) {
  let response;
  try {
    response = await fetch(dependency.downloadUrl || dependency.url, {
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    // The mirror URL contains a signature, so never include the underlying error URL.
    throw new Error(`Studio runtime network download failed (${dependency.name})`);
  }
  if (!response.ok || !response.body) {
    throw new Error(`Studio runtime download failed (${dependency.name}, HTTP ${response.status})`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > dependency.maxBytes) {
      throw new Error(`Studio runtime download exceeded its limit (${dependency.name})`);
    }
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== dependency.sha256) {
    throw new Error(`Studio runtime checksum mismatch (${dependency.name})`);
  }
  const path = join(directory, dependency.name);
  await writeFile(path, bytes);
  return path;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 2_000_000,
    ...options,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Studio runtime preparation failed (${command}): `
      + `${result.error?.message || result.stderr || 'nonzero exit'}`);
  }
  return result.stdout;
}

async function prepareRuntime() {
  if (process.platform !== 'linux') {
    process.stdout.write('Studio runtime: Linux deployment dependency, skipped for local development.\n');
    return;
  }
  if (process.arch !== 'x64') {
    throw new Error(`Studio portable runtime requires Linux x64, got ${process.arch}`);
  }

  const temporary = await mkdtemp(join(tmpdir(), 'studio-python-build-'));
  try {
    const paths = [];
    for (const dependency of await dependenciesForBuild()) {
      paths.push(await downloadVerified(dependency, temporary));
    }
    const archiveEntries = run('tar', ['-tzf', paths[0]]).trim().split('\n');
    if (archiveEntries.some((entry) => !entry.startsWith('python/')
      || entry.split('/').includes('..'))) {
      throw new Error('Studio Python archive contains an unexpected path');
    }
    run('tar', ['-xzf', paths[0], '-C', temporary]);
    const python = join(temporary, 'python', 'bin', 'python3');
    const environment = {
      ...process.env,
      PYTHONDONTWRITEBYTECODE: '1',
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
      PIP_NO_CACHE_DIR: '1',
    };
    run(python, [
      '-m', 'pip', 'install', '--no-index', '--no-deps', '--no-compile', paths[1], paths[2],
    ], { env: environment });

    const certificate = join(temporary, 'python', 'lib', 'python3.12', 'site-packages',
      'certifi', 'cacert.pem');
    await readFile(certificate);
    const health = run(python, ['-c',
      'import json, ssl, sys, PIL, certifi; '
      + 'ssl.create_default_context(cafile=certifi.where()); '
      + 'print(json.dumps({"python":sys.version.split()[0],"pillow":PIL.__version__,"tls":True}))',
    ], { env: { ...environment, SSL_CERT_FILE: certificate } });

    const runtime = resolve('dist/server/modules/studio/runtime');
    await mkdir(runtime, { recursive: true });
    await cp(join(temporary, 'python'), join(runtime, 'python'), {
      recursive: true,
      verbatimSymlinks: true,
    });
    await writeFile(join(runtime, 'runtime-manifest.json'), JSON.stringify({
      platform: 'linux',
      architecture: 'x64',
      python: '3.12.16',
      pillow: '12.3.0',
      certifi: '2026.10.23',
      dependencies: dependencies.map(({ name, url, sha256 }) => ({ name, url, sha256 })),
    }, null, 2) + '\n');
    process.stdout.write(`Studio portable runtime prepared: ${health.trim()}\n`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

prepareRuntime().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Studio runtime preparation failed'}\n`);
  process.exitCode = 1;
});
