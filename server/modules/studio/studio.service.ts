import {
  BadRequestException, ConflictException, Injectable, NotFoundException,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type {
  StudioError, StudioHealthResponse, StudioImagesRequest, StudioJsonObject,
  StudioJsonValue, StudioStartRequest, StudioTaskCredentials,
  StudioTaskResponse, StudioWorkerResponse, StudioRuntimeDiagnostics,
} from '@shared/api.interface';

const MAX_REQUEST_BYTES: number = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES: number = 4 * 1024 * 1024;
const DEFAULT_PROVIDER: string = 'minimax';
const DEFAULT_MODEL: string = 'DeepSeek-Flash';
const TERMINAL_TTL_MS: number = 120_000;

interface PythonRuntime {
  command: string;
  arguments: string[];
  pythonVersion: string;
  pillowVersion: string;
  certificateFile?: string;
}

interface Task {
  owner: string;
  tokenHash: Buffer;
  state: StudioTaskResponse;
  process: ChildProcessWithoutNullStreams | null;
  deadline: ReturnType<typeof setTimeout> | null;
  expiry: ReturnType<typeof setTimeout> | null;
  done: Promise<StudioWorkerResponse>;
  complete: (value: StudioWorkerResponse) => void;
}

class PythonRuntimeFailure extends Error {
  constructor(readonly failureCode: string, readonly exitCode?: number | null) {
    super(failureCode);
  }
}

function isObject(value: unknown): value is StudioJsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function taskError(code: string, message: string): StudioError {
  return { code, message };
}

function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

@Injectable()
export class StudioService implements OnModuleDestroy {
  private readonly tasks: Map<string, Task> = new Map();
  private readonly preparing: Set<string> = new Set();
  private activeCount: number = 0;
  private runtimeTask: Promise<PythonRuntime> | null = null;

  async health(): Promise<StudioHealthResponse> {
    const common: StudioHealthResponse = {
      pythonReady: false,
      configured: Boolean(process.env.MINIMAX_API_KEY?.trim()),
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      taskStorage: 'instance-memory',
      runtimeDiagnostics: this.runtimeDiagnostics(),
    };
    try {
      const runtime: PythonRuntime = await this.runtime();
      return {
        ...common, pythonReady: true,
        pythonVersion: runtime.pythonVersion, pillowVersion: runtime.pillowVersion,
      };
    } catch (error: unknown) {
      return {
        ...common,
        error: taskError('python_unavailable', '测试服务的 Python/Pillow 运行环境尚未就绪。'),
        runtimeDiagnostics: {
          ...this.runtimeDiagnostics(),
          failureCode: error instanceof PythonRuntimeFailure ? error.failureCode : 'PYTHON_CHECK_FAILED',
          ...(error instanceof PythonRuntimeFailure && error.exitCode !== undefined
            ? { exitCode: error.exitCode } : {}),
        },
      };
    }
  }

  private runtimeDiagnostics(): StudioRuntimeDiagnostics {
    return {
      platform: process.platform,
      arch: process.arch,
      packagedPythonExists: existsSync(resolve(__dirname, 'runtime/python/bin/python3')),
      sourcePackagedPythonExists: existsSync(resolve(process.cwd(),
        'server/modules/studio/runtime/python/bin/python3')),
      workerExists: existsSync(resolve(__dirname, 'python/worker.py')),
    };
  }

  protected runtime(): Promise<PythonRuntime> {
    if (this.runtimeTask === null) {
      this.runtimeTask = this.findRuntime().catch((error: unknown) => {
        this.runtimeTask = null;
        throw error;
      });
    }
    return this.runtimeTask;
  }

  private async findRuntime(): Promise<PythonRuntime> {
    const packaged: string = resolve(__dirname, 'runtime/python/bin/python3');
    const sourcePackage: string = resolve(process.cwd(), 'server/modules/studio/runtime/python/bin/python3');
    const command: string = existsSync(packaged) ? packaged : existsSync(sourcePackage) ? sourcePackage : 'python3';
    const certificateFile: string | undefined = command === 'python3' ? undefined
      : resolve(dirname(dirname(command)), 'lib/python3.12/site-packages/certifi/cacert.pem');
    const code: string = [
      'import json,sys,ssl', 'from PIL import Image,ImageCms',
      'assert sys.version_info >= (3,10)',
      'print(json.dumps({"pythonVersion":sys.version.split()[0],"pillowVersion":Image.__version__}))',
    ].join(';');
    return new Promise<PythonRuntime>((accept: (value: PythonRuntime) => void,
      reject: (reason: Error) => void) => {
      const child: ChildProcessWithoutNullStreams = spawn(command, ['-c', code], {
        stdio: 'pipe', env: this.workerEnvironment(certificateFile), shell: false,
      });
      let output: string = '';
      let failed: boolean = false;
      let failureCode: string = 'PYTHON_CHECK_FAILED';
      const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
        failed = true;
        child.kill('SIGKILL');
        reject(new PythonRuntimeFailure('PYTHON_HEALTH_TIMEOUT'));
      }, 5_000);
      child.stdin.end();
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
        if (output.length > 2_048) {
          failed = true;
          failureCode = 'PYTHON_HEALTH_OUTPUT_TOO_LARGE';
          child.kill('SIGKILL');
        }
      });
      child.stderr.resume();
      child.once('error', (error: NodeJS.ErrnoException) => {
        failed = true;
        const allowedCodes: string[] = ['ENOENT', 'EACCES', 'ENOEXEC', 'EAGAIN',
          'ENOMEM', 'EPERM', 'EMFILE', 'ENFILE'];
        failureCode = allowedCodes.includes(error.code ?? '') ? String(error.code) : 'SPAWN_ERROR';
      });
      child.once('close', (exitCode: number | null) => {
        clearTimeout(timer);
        if (failed || exitCode !== 0) {
          reject(new PythonRuntimeFailure(failed ? failureCode : 'PYTHON_HEALTH_EXIT', exitCode));
          return;
        }
        try {
          const value: unknown = JSON.parse(output);
          if (!isObject(value) || typeof value.pythonVersion !== 'string'
            || typeof value.pillowVersion !== 'string') throw new Error('Invalid health check');
          accept({ command, arguments: [], pythonVersion: value.pythonVersion,
            pillowVersion: value.pillowVersion, certificateFile });
        } catch { reject(new PythonRuntimeFailure('PYTHON_HEALTH_PARSE', exitCode)); }
      });
    });
  }

  private workerEnvironment(certificateFile?: string): NodeJS.ProcessEnv {
    const environment: NodeJS.ProcessEnv = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
    delete environment.MINIMAX_API_KEY;
    delete environment.PYTHONHOME;
    delete environment.PYTHONPATH;
    if (certificateFile && existsSync(certificateFile)) environment.SSL_CERT_FILE = certificateFile;
    return environment;
  }

  private owner(userId: string): string {
    if (typeof userId !== 'string' || !userId) throw new UnauthorizedException('请先登录飞书。');
    return userId;
  }

  private validateCredentials(credentials: StudioTaskCredentials): void {
    if (!credentials || !/^[A-Za-z0-9_-]{1,80}$/u.test(credentials.requestId)
      || !/^[A-Za-z0-9_-]{24,160}$/u.test(credentials.cancelToken)) {
      throw new BadRequestException('创作任务凭据无效。');
    }
  }

  private identity(userId: string, requestId: string): string {
    return `${this.owner(userId)}:${requestId}`;
  }

  private lookup(userId: string, credentials: StudioTaskCredentials): Task {
    this.validateCredentials(credentials);
    const task: Task | undefined = this.tasks.get(this.identity(userId, credentials.requestId));
    if (!task || !timingSafeEqual(task.tokenHash, tokenHash(credentials.cancelToken))) {
      throw new NotFoundException('该任务已过期或服务器实例已切换，请重新发起创作。');
    }
    return task;
  }

  async start(userId: string, request: StudioStartRequest): Promise<StudioTaskResponse> {
    this.validateCredentials(request);
    const key: string = this.identity(userId, request.requestId);
    if (this.tasks.has(key) || this.preparing.has(key)) {
      throw new ConflictException('这个任务编号已经使用，请查看原任务。');
    }
    if (!isObject(request.payload)) throw new BadRequestException('创作请求无效。');
    const forbidden: string[] = ['ai', 'apiKey', 'api_key', 'key', 'provider', 'model', 'baseUrl', 'base_url'];
    if (forbidden.some((field: string) => Object.hasOwn(request.payload, field))) {
      throw new BadRequestException('测试版使用服务端默认模型，无需提交模型配置。');
    }
    const payload: StudioJsonObject = { ...request.payload, requestId: request.requestId };
    const task: Task = await this.launch(userId, request, 'generate', payload, 330_000);
    return this.snapshot(task);
  }

  status(userId: string, credentials: StudioTaskCredentials): StudioTaskResponse {
    return this.snapshot(this.lookup(userId, credentials));
  }

  cancel(userId: string, credentials: StudioTaskCredentials): StudioTaskResponse {
    const task: Task = this.lookup(userId, credentials);
    if (task.state.status === 'running') {
      this.finish(task, 'cancelled', {
        error: taskError('ai_cancelled', '本次创作已停止，原版本已保留。'),
      });
    }
    return this.snapshot(task);
  }

  async test(userId: string): Promise<StudioWorkerResponse> {
    const credentials: StudioTaskCredentials = this.internalCredentials();
    const task: Task = await this.launch(userId, credentials, 'test', {}, 60_000);
    return task.done;
  }

  async images(userId: string, request: StudioImagesRequest): Promise<StudioWorkerResponse> {
    const task: Task = await this.launch(userId, this.internalCredentials(), 'images',
      { images: request?.images ?? null }, 30_000);
    return task.done;
  }

  private internalCredentials(): StudioTaskCredentials {
    const nonce: string = randomBytes(32).toString('hex');
    return { requestId: `internal-${nonce.slice(0, 32)}`, cancelToken: nonce };
  }

  private async launch(userId: string, credentials: StudioTaskCredentials,
    operation: 'generate' | 'test' | 'images', payload: StudioJsonObject,
    timeout: number): Promise<Task> {
    const owner: string = this.owner(userId);
    const identity: string = this.identity(owner, credentials.requestId);
    if (this.tasks.has(identity) || this.preparing.has(identity)) {
      throw new ConflictException('这个任务编号已经使用，请查看原任务。');
    }
    if (this.tasks.size + this.preparing.size >= 32) {
      throw new ServiceUnavailableException('临时任务较多，请稍后再试。');
    }
    if (this.activeCount >= 2) throw new ServiceUnavailableException('创作服务正在忙，请稍后再试。');
    if (Buffer.byteLength(JSON.stringify(payload)) > MAX_REQUEST_BYTES) {
      throw new BadRequestException('创作请求超过 8 MB，请减少参考图。');
    }
    const apiKey: string = process.env.MINIMAX_API_KEY?.trim() ?? '';
    if (operation !== 'images' && !apiKey) {
      throw new ServiceUnavailableException('AI 创作需要在服务端配置 MINIMAX_API_KEY。');
    }
    this.activeCount += 1;
    this.preparing.add(identity);
    let runtime: PythonRuntime;
    try { runtime = await this.runtime(); }
    catch {
      this.activeCount -= 1;
      this.preparing.delete(identity);
      throw new ServiceUnavailableException('测试服务的 Python/Pillow 运行环境尚未就绪。');
    }
    let complete: (value: StudioWorkerResponse) => void = () => undefined;
    const done: Promise<StudioWorkerResponse> = new Promise((resolveTask) => { complete = resolveTask; });
    const task: Task = {
      owner, tokenHash: tokenHash(credentials.cancelToken),
      state: { requestId: credentials.requestId, status: 'running' },
      process: null, deadline: null, expiry: null, done, complete,
    };
    this.preparing.delete(identity);
    this.tasks.set(identity, task);
    const workerPath: string = resolve(__dirname, 'python/worker.py');
    const child: ChildProcessWithoutNullStreams = spawn(runtime.command,
      [...runtime.arguments, '-u', workerPath, operation], {
        stdio: 'pipe', env: this.workerEnvironment(runtime.certificateFile), shell: false,
      });
    task.process = child;
    this.attach(task, child);
    task.deadline = setTimeout(() => {
      this.finish(task, 'failed', { error: taskError('ai_timeout', '创作等待超时，请稍后重试。') });
    }, timeout);
    const input: Buffer = Buffer.from(JSON.stringify({
      ...payload, requestId: credentials.requestId,
      ...(operation === 'images' ? {} : {
        ai: { provider: DEFAULT_PROVIDER, baseUrl: 'https://api.minimax.cn/v1',
          model: DEFAULT_MODEL, apiKey },
      }),
    }));
    child.stdin.on('error', () => {
      this.finish(task, 'failed', { error: taskError('worker_input_failed', '创作服务未能接收请求。') });
    });
    child.stdin.end(input, () => { input.fill(0); });
    return task;
  }

  private attach(task: Task, child: ChildProcessWithoutNullStreams): void {
    let buffered: string = '';
    let outputBytes: number = 0;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (task.state.status !== 'running') return;
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > MAX_OUTPUT_BYTES) {
        this.finish(task, 'failed', { error: taskError('web_response_large', '生成结果超过读取上限。') });
        return;
      }
      buffered += chunk;
      let newline: number = buffered.indexOf('\n');
      while (newline >= 0 && task.state.status === 'running') {
        const line: string = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        if (line.trim()) this.record(task, line);
        newline = buffered.indexOf('\n');
      }
      if (task.state.status !== 'running') buffered = '';
    });
    child.stderr.resume();
    child.once('error', () => {
      this.finish(task, 'failed', { error: taskError('worker_unavailable', '创作执行程序不可用。') });
    });
    child.once('close', () => {
      this.activeCount -= 1;
      task.process = null;
      if (task.state.status === 'running') {
        this.finish(task, 'failed', { error: taskError('worker_incomplete', '创作回复中断，请稍后重试。') });
      }
    });
  }

  private record(task: Task, line: string): void {
    try {
      const value: unknown = JSON.parse(line);
      if (!isObject(value)) throw new Error('Invalid worker result');
      if (Object.hasOwn(value, 'result')) {
        this.finish(task, 'completed', { result: value.result });
      } else if (isObject(value.error) && typeof value.error.code === 'string'
        && typeof value.error.message === 'string') {
        this.finish(task, 'failed', {
          error: { code: value.error.code.slice(0, 100), message: value.error.message.slice(0, 600) },
        });
      } else if (value.event === 'progress' && typeof value.stage === 'string'
        && typeof value.message === 'string') {
        task.state.progress = { stage: value.stage.slice(0, 100), message: value.message.slice(0, 600) };
      } else throw new Error('Invalid worker event');
    } catch {
      this.finish(task, 'failed', { error: taskError('worker_invalid', '创作返回格式无效，请稍后重试。') });
    }
  }

  private finish(task: Task, status: 'completed' | 'failed' | 'cancelled',
    outcome: StudioWorkerResponse): void {
    if (task.state.status !== 'running') return;
    if (task.deadline) clearTimeout(task.deadline);
    task.deadline = null;
    task.state = { requestId: task.state.requestId, status, ...outcome };
    task.complete(outcome);
    this.terminate(task);
    task.expiry = setTimeout(() => {
      this.tasks.delete(this.identity(task.owner, task.state.requestId));
    }, TERMINAL_TTL_MS);
    task.expiry.unref();
  }

  private snapshot(task: Task): StudioTaskResponse {
    return structuredClone(task.state);
  }

  private terminate(task: Task): void {
    const child: ChildProcessWithoutNullStreams | null = task.process;
    if (child === null || child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const force: ReturnType<typeof setTimeout> = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, 1_000);
    force.unref();
  }

  onModuleDestroy(): void {
    for (const task of this.tasks.values()) {
      if (task.deadline) clearTimeout(task.deadline);
      if (task.expiry) clearTimeout(task.expiry);
      this.terminate(task);
    }
    this.tasks.clear();
    this.preparing.clear();
  }
}
